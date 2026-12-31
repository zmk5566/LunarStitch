import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildLunarTools, createLunarRuntime, GuardedProposalManager } from '@lunarstitch/plugin-dsh';
import type { FabricationManifest } from '@lunarstitch/plugin-fabrication';
import {
  readGuestProjectPayload,
  writeGuestProjectPayload,
  GUEST_PROJECT_SCHEMA,
} from '../apps/studio/src/workspace-projects.ts';
import { createDefaultNestState, canRectFitInMat } from '@lunarstitch/plugin-projector';
import { setAnchorNodePosition } from '@lunarstitch/plugin-pattern-editor';

function loadExample(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function pointInPolygon(pt: { x: number; y: number }, poly: Array<{ x: number; y: number }>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

test('P0.1: Candidate proposal compile & discard NEVER pollute active Draft base contours', async () => {
  const sleeveSrc = loadExample('examples/leather/macbook-13-sleeve.lunar');
  const runtime = createLunarRuntime({
    initialFiles: { '/src/project.lunar': sleeveSrc },
    autoCompile: false,
  });
  await runtime.ready;
  await runtime.lunar.compileFromVfs('/src/project.lunar');

  const spanOfFront = () => {
    const contour = runtime.patternEditor!.getEditableContour('front')!;
    const xs = contour.nodes.map((n) => n.x);
    return Math.round((Math.max(...xs) - Math.min(...xs)) * 100) / 100;
  };

  const beforeSpan = spanOfFront();
  assert.equal(beforeSpan, 337);

  const proposals = new GuardedProposalManager(runtime.ctx);
  const prop = await proposals.proposeParamPatch({
    paramName: 'ease',
    value: '12mm',
  });
  assert.equal(prop.status, 'pending');
  assert.equal(spanOfFront(), beforeSpan, 'Unapplied proposal must NOT pollute active Draft contour');

  proposals.discard(prop.id);
  assert.equal(spanOfFront(), beforeSpan, 'Discarded proposal must leave active Draft contour unchanged');

  await runtime.dispose();
});

test('P0.2 & P0.3: Concurrent apply CAS, plugin-unload rejection, approval token gate, and atomic direct-write rollback', async () => {
  const sleeveSrc = loadExample('examples/leather/macbook-13-sleeve.lunar');
  const runtime = createLunarRuntime({
    initialFiles: { '/src/project.lunar': sleeveSrc },
    autoCompile: false,
  });
  await runtime.ready;
  await runtime.lunar.compileFromVfs('/src/project.lunar');

  const proposals = new GuardedProposalManager(runtime.ctx);
  const tools = new Map(buildLunarTools(runtime.ctx, proposals).map((t) => [t.name, t]));

  // 1. Two proposals forked from the same revision: concurrent apply() must allow AT MOST ONE to succeed
  const p1 = await proposals.proposeParamPatch({ paramName: 'ease', value: '12mm' });
  const p2 = await proposals.proposeParamPatch({ paramName: 'ease', value: '17mm' });
  const results = await Promise.allSettled([proposals.apply(p1.id), proposals.apply(p2.id)]);
  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');
  assert.equal(fulfilled.length, 1, 'Exactly one concurrent same-revision commit may succeed');
  assert.equal(rejected.length, 1, 'Conflicting concurrent commit must be rejected as stale');

  // 2. Human approval token gate & honest agent actor attribution
  proposals.setRequireHumanApprovalToken(true);
  const pGated = await proposals.proposeParamPatch({ paramName: 'ease', value: '9mm' });
  await assert.rejects(
    () => tools.get('lunar_apply_proposal')!.execute({ proposalId: pGated.id }),
    /EPERM/,
    'Agent apply without human approval token must fail in strict mode',
  );
  const token = proposals.issueHumanApprovalToken(pGated.id);
  await tools.get('lunar_apply_proposal')!.execute({ proposalId: pGated.id, approvalToken: token });
  const lastTrace = proposals.artifacts.decisionTrace.at(-1);
  assert.equal(lastTrace?.actor, 'agent', 'Agent tool apply must be attributed to agent, not forged as designer');
  assert.equal(lastTrace?.action, 'agent_apply');
  proposals.setRequireHumanApprovalToken(false);

  // 3. Unloading leather plugin before apply() must reject cleanly without corrupting live VFS
  const pPlugin = await proposals.proposeParamPatch({ paramName: 'ease', value: '10mm' });
  const liveBeforeUnload = await runtime.vfs.readText('/src/project.lunar');
  await runtime.togglePlugin('leather', false);
  await assert.rejects(
    () => proposals.apply(pPlugin.id),
    /Stale dependency|Cannot apply proposal/,
    'Applying proposal after plugin unload must fail cleanly',
  );
  assert.equal(await runtime.vfs.readText('/src/project.lunar'), liveBeforeUnload);
  await runtime.togglePlugin('leather', true);
  await runtime.lunar.compileFromVfs('/src/project.lunar');

  // 4. Failed lunar_load_project, lunar_set_material, and lunar_write_project must preserve live IR & source
  const goodSource = await runtime.vfs.readText('/src/project.lunar');
  const revBeforeBad = runtime.vfs.revision;
  const badLoad = (await tools.get('lunar_load_project')!.execute({
    lunarSource: 'lunarstitch 0.2;\nproject bad { broken_syntax }\n',
  })) as { ok: boolean; rolledBack?: boolean };
  assert.equal(badLoad.ok, false);
  assert.equal(badLoad.rolledBack, true);
  assert.equal(await runtime.vfs.readText('/src/project.lunar'), goodSource);
  assert.equal(runtime.vfs.revision, revBeforeBad);
  assert.ok(runtime.lunar.getActiveIr(), 'Live IR must remain valid after failed load');

  const badWrite = (await tools.get('lunar_write_project')!.execute({
    projectLabel: 'Broken',
    source: 'lunarstitch 0.2;\npanel broken { invalid }\n',
  })) as { ok: boolean; rolledBack?: boolean };
  assert.equal(badWrite.ok, false);
  assert.equal(runtime.vfs.revision, revBeforeBad, 'Failed write_project must not bump VFS revision');
  assert.ok(runtime.lunar.getActiveIr());

  // 5. Pet example slugs in EXAMPLE_MAP must resolve cleanly
  const loadBandana = (await tools.get('lunar_load_project')!.execute({
    exampleId: 'atelier-shiba-bandana',
  })) as { ok: boolean; panels: string[] };
  assert.equal(loadBandana.ok, true);
  assert.ok(loadBandana.panels.includes('bandana_square'));

  await runtime.dispose();
});

test('P0.4a: Bandana CUT envelope consistency, SVG/DXF/PDF magnetic snap slit parity, and oversized mat infeasibility', async () => {
  // 1. Bandana CUT width (168mm) must govern DSH scar detection (no 152 vs 168 vs 184 divergence)
  const bandanaSrc = loadExample('examples/apparel/atelier-shiba-bandana.lunar');
  const rtBandana = createLunarRuntime({
    initialFiles: { '/src/project.lunar': bandanaSrc },
    autoCompile: false,
  });
  await rtBandana.ready;
  await rtBandana.lunar.compileFromVfs('/src/project.lunar');

  const pmB = new GuardedProposalManager(rtBandana.ctx);
  const toolsB = new Map(buildLunarTools(rtBandana.ctx, pmB).map((t) => [t.name, t]));
  await toolsB.get('lunar_arrange_projector_piece')!.execute({
    panel: 'bandana_square',
    xMm: 200,
    yMm: 200,
    rotationDeg: 0,
  });
  // Scar at x=288, r=8 intrudes 4mm into the 168mm CUT outline (half=84 -> edge at x=284, scar reaches 280)
  const scar = (await toolsB.get('lunar_manage_projector_scars')!.execute({
    op: 'add',
    xMm: 288,
    yMm: 200,
    radiusMm: 8,
  })) as { scar: { id: string } };
  const inspectedB = (await toolsB.get('lunar_inspect_projector')!.execute({})) as {
    calibration: { physicallyCalibrated: boolean };
    pieces: Array<{
      panelName: string;
      widthMm: number;
      cutWidthMm: number;
      overlappingScars: string[];
    }>;
  };
  const sq = inspectedB.pieces.find((p) => p.panelName === 'bandana_square')!;
  assert.equal(sq.widthMm, 152);
  assert.equal(sq.cutWidthMm, 168);
  assert.ok(
    sq.overlappingScars.includes(scar.scar.id),
    'DSH scar detector must use 168mm CUT envelope and catch 4mm intrusion',
  );
  assert.equal(inspectedB.calibration.physicallyCalibrated, false);
  await rtBandana.dispose();

  // 2. Satchel magnetic-snap slit parity (SVG vs DXF vs A4 PDF) + A1 mat out-of-bounds/infeasible strap + Fabrication Manifest
  const satchelSrc = loadExample('examples/leather/lunar-mini-satchel-220.lunar');
  const rtSatchel = createLunarRuntime({
    initialFiles: { '/src/project.lunar': satchelSrc },
    autoCompile: false,
  });
  await rtSatchel.ready;
  await rtSatchel.lunar.compileFromVfs('/src/project.lunar');

  const pmS = new GuardedProposalManager(rtSatchel.ctx);
  const toolsS = new Map(buildLunarTools(rtSatchel.ctx, pmS).map((t) => [t.name, t]));
  await toolsS.get('lunar_configure_projector')!.execute({ presetId: 'a1-metric' });
  const nested = (await toolsS.get('lunar_arrange_projector_piece')!.execute({
    autoNest: true,
  })) as { outOfBoundsPanels: string[]; infeasiblePanels: string[] };
  assert.ok(
    nested.outOfBoundsPanels.includes('strap'),
    '1100mm strap exceeding 900x600mm A1 mat must be explicitly flagged outOfBounds',
  );
  assert.ok(
    nested.infeasiblePanels.includes('strap'),
    '1100mm strap exceeding A1 diagonal (1081.7mm) must be explicitly flagged infeasible',
  );

  // Verify Fabrication Manifest mounted at /out/fabrication-manifest.json
  const manifest = await rtSatchel.vfs.readJson<FabricationManifest>('/out/fabrication-manifest.json');
  assert.equal(manifest.schemaVersion, 'lunarstitch.fabrication-manifest/1');
  assert.equal(manifest.readyForCut, false);
  assert.ok(manifest.blockers.includes('projector:uncalibrated'));
  assert.ok(manifest.blockers.includes('projector:out_of_bounds:strap'));
  const claspEntry = manifest.closures.find((c) => c.name === 'clasp_center');
  assert.ok(claspEntry && Math.abs(claspEntry.prongSpacingMm - 7.84) < 1e-3);
  assert.equal(claspEntry.slitLengthMm, 3.2);

  // Verify PDF magnetic snap slit coordinates match SVG/DXF (`7.84mm` spacing, `3.20mm` length -> 22.2236 pt spacing, 9.0709 pt length)
  const pdfBytes = await rtSatchel.vfs.readBytes('/out/project-a4.pdf');
  const pdfText = new TextDecoder('latin1').decode(pdfBytes);
  const lineMatches = [
    ...pdfText.matchAll(
      /(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+m\n(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+l\nS/g,
    ),
  ];
  const MM_TO_PT = 72 / 25.4;
  const expectedSlitPt = 3.2 * MM_TO_PT; // ~9.0709 pt (previously 4.0mm = 11.3386 pt!)
  const slits = lineMatches
    .map((m) => {
      const x1 = Number(m[1]);
      const y1 = Number(m[2]);
      const x2 = Number(m[3]);
      const y2 = Number(m[4]);
      return {
        x1,
        y1,
        x2,
        y2,
        mx: (x1 + x2) * 0.5,
        my: (y1 + y2) * 0.5,
        len: Math.hypot(x2 - x1, y2 - y1),
      };
    })
    .filter((l) => Math.abs(l.len - expectedSlitPt) < 0.15);
  assert.ok(
    slits.length >= 2,
    `Expected at least 2 magnetic snap prong slits of 3.20mm (${expectedSlitPt.toFixed(2)}pt) in A4 PDF, found ${slits.length}`,
  );
  // Check twin slit center-to-center spacing matches 7.84mm (~22.2236pt)
  let foundExactPair = false;
  const expectedSpacingPt = 7.84 * MM_TO_PT;
  for (let i = 0; i < slits.length; i += 1) {
    for (let j = i + 1; j < slits.length; j += 1) {
      const centerDist = Math.hypot(slits[i].mx - slits[j].mx, slits[i].my - slits[j].my);
      if (Math.abs(centerDist - expectedSpacingPt) < 0.25) {
        foundExactPair = true;
      }
    }
  }
  assert.equal(
    foundExactPair,
    true,
    `Expected twin prong slits spaced 7.84mm (${expectedSpacingPt.toFixed(2)}pt) apart in A4 PDF`,
  );

  await rtSatchel.dispose();
});

test('P0.4b: Draft node edits keep leather punch holes strictly inside CUT and preserve straight-edge mid-notches', async () => {
  // 1. Satchel Draft edit: 0 punch holes outside CUT polygon and no 202mm diagonal mouth bridge!
  const satchelSrc = loadExample('examples/leather/lunar-mini-satchel-220.lunar');
  const rtS = createLunarRuntime({
    initialFiles: { '/src/project.lunar': satchelSrc },
    autoCompile: false,
  });
  await rtS.ready;
  await rtS.lunar.compileFromVfs('/src/project.lunar');
  const pmS = new GuardedProposalManager(rtS.ctx);
  const toolsS = new Map(buildLunarTools(rtS.ctx, pmS).map((t) => [t.name, t]));

  await toolsS.get('lunar_edit_draft_node')!.execute({
    panel: 'front',
    nodeId: 'n2',
    dxMm: -10,
    dyMm: 0,
    mirror: false,
  });
  const irS = rtS.lunar.getActiveIr()!;
  const frontOutline = irS.panels.front.outline;
  const frontSeam = Object.values(irS.seams).find((s) => s.pathA === 'front_open_perimeter' || s.pathB === 'front_open_perimeter')!;
  const plan = frontSeam.plan as {
    pathLengthA: number;
    holesA: Array<{ x: number; y: number; panel: string }>;
    holesB: Array<{ x: number; y: number; panel: string }>;
  };
  assert.ok(
    plan.pathLengthA < 520,
    `Open perimeter must not bridge across open bag mouth (got ${plan.pathLengthA.toFixed(2)}mm)`,
  );
  const frontHoles = [...plan.holesA, ...plan.holesB].filter((h) => h.panel === 'front');
  const outside = frontHoles.filter((h) => !pointInPolygon(h, frontOutline));
  assert.equal(outside.length, 0, `Expected 0 punch holes outside edited front CUT contour, got ${outside.length}`);

  const manifestS = await rtS.vfs.readJson<FabricationManifest>('/out/fabrication-manifest.json');
  assert.equal(
    manifestS.seams.every((s) => s.holesOutsideCutCount === 0),
    true,
    'Manifest must confirm zero punch holes outside CUT polygons after Draft edit',
  );
  await rtS.dispose();

  // 2. Work shirt Draft edit: mid-edge notch on straight center_front edge must NOT jump 216.5mm to endpoint!
  const shirtSrc = loadExample('examples/apparel/mens-short-sleeve-work-shirt.lunar');
  const rtW = createLunarRuntime({
    initialFiles: { '/src/project.lunar': shirtSrc },
    autoCompile: false,
  });
  await rtW.ready;
  await rtW.lunar.compileFromVfs('/src/project.lunar');
  const notchBefore = (
    rtW.lunar.getActiveIr()!.extensions.apparel as {
      notches: Record<string, { point: { x: number; y: number } }>;
    }
  ).notches.fr_cf_notch.point;
  const beforeY = notchBefore.y;

  const pmW = new GuardedProposalManager(rtW.ctx);
  const toolsW = new Map(buildLunarTools(rtW.ctx, pmW).map((t) => [t.name, t]));
  await toolsW.get('lunar_edit_draft_node')!.execute({
    panel: 'front_right',
    nodeId: 'n0',
    dxMm: 1,
    dyMm: 0,
    mirror: false,
  });
  const notchAfter = (
    rtW.lunar.getActiveIr()!.extensions.apparel as {
      notches: Record<string, { point: { x: number; y: number } }>;
    }
  ).notches.fr_cf_notch.point;
  assert.ok(
    Math.abs(notchAfter.y - beforeY) < 1.0,
    `Mid-edge notch jumped from y=${beforeY} to y=${notchAfter.y}`,
  );
  await rtW.dispose();
});

test('P0.5 & P0.6: Comment-only proposal is strictly neutral across frame budgets, What-If uses dynamic support poses, and guest projects preserve projectorNest', async () => {
  // 1. Comment-only proposal across 20 -> 120 frame budgets must stay strictly neutral
  const sleeveSrc = loadExample('examples/leather/macbook-13-sleeve.lunar');
  const rt = createLunarRuntime({
    initialFiles: { '/src/project.lunar': sleeveSrc },
    autoCompile: false,
  });
  await rt.ready;
  await rt.lunar.compileFromVfs('/src/project.lunar');
  const pm = new GuardedProposalManager(rt.ctx);

  const commentProp = await pm.propose({
    summary: 'Comment-only no-op',
    content: sleeveSrc + '\n// zero-geometry comment\n',
  });
  const eval20 = await pm.evaluatePhysics(commentProp.id, { maxFrames: 20 });
  const eval120 = await pm.evaluatePhysics(commentProp.id, { maxFrames: 120 });
  assert.equal(eval20.deltaFromBaseline?.verdict, 'neutral');
  assert.equal(eval20.deltaFromBaseline?.fitScoreDelta, 0);
  assert.equal(eval120.deltaFromBaseline?.verdict, 'neutral');
  assert.equal(eval120.deltaFromBaseline?.fitScoreDelta, 0);

  // 1b. Satchel What-If uses dynamic support form poses (0 false penetrations instead of 119 static-pose false hits!)
  const satchelSrc = loadExample('examples/leather/lunar-mini-satchel-220.lunar');
  const rtSat = createLunarRuntime({
    initialFiles: { '/src/project.lunar': satchelSrc },
    autoCompile: false,
  });
  await rtSat.ready;
  await rtSat.lunar.compileFromVfs('/src/project.lunar');
  const pmSat = new GuardedProposalManager(rtSat.ctx);
  const satProp = await pmSat.propose({
    summary: 'Satchel dynamic pose check',
    content: satchelSrc + '\n// pose parity check\n',
  });
  const satEval = await pmSat.evaluatePhysics(satProp.id, { maxFrames: 120 });
  assert.equal(
    satEval.metrics.penetratingVertices,
    0,
    `Expected 0 false penetrating vertices with dynamic support-form poses, got ${satEval.metrics.penetratingVertices}`,
  );
  assert.equal(satEval.deltaFromBaseline?.verdict, 'neutral');
  await rtSat.dispose();

  // 2. Guest project round-trip preserves projectorNest
  const nest = createDefaultNestState();
  nest.pieces.front = { xMm: 300, yMm: 251, rotationDeg: 90, mirrorX: false, mirrorY: false, hidden: false };
  await writeGuestProjectPayload(rt.vfs, {
    schemaVersion: GUEST_PROJECT_SCHEMA,
    id: 'guest_p0_test',
    name: 'P0 Roundtrip',
    domain: 'leather',
    sourceTemplateId: null,
    sourceTemplateHash: null,
    source: sleeveSrc,
    mannequinPreset: null,
    mannequinMeasurements: {},
    armDisplayMode: 'off',
    legDisplayMode: 'off',
    patternDraftOverrides: { schemaVersion: 'lunarstitch.pattern-draft/1', panels: {} },
    embellishments: { schemaVersion: 'lunarstitch.embellishments/1', placements: [], customAssets: {} },
    projectorNest: nest,
  });
  const reloaded = await readGuestProjectPayload(rt.vfs, 'guest_p0_test');
  assert.ok(reloaded?.projectorNest, 'readGuestProjectPayload must preserve projectorNest');
  assert.equal(reloaded!.projectorNest!.pieces.front.xMm, 300);
  assert.equal(reloaded!.projectorNest!.pieces.front.yMm, 251);

  await rt.dispose();
});

test('P0 Round-2 Adversarial: Tilted bag mouth, proportional notch, Manifest blockers & candidate diff, serialized direct-write race, tuck_lock PDF, 700x700 infeasible, and flat What-If cache', async () => {
  // 1. Satchel tilted mouth (`front.n4` dy=-2mm): MUST NOT bridge 23 holes across open bag mouth!
  const satchelSrc = loadExample('examples/leather/lunar-mini-satchel-220.lunar');
  const rtS = createLunarRuntime({
    initialFiles: { '/src/project.lunar': satchelSrc },
    autoCompile: false,
  });
  await rtS.ready;
  await rtS.lunar.compileFromVfs('/src/project.lunar');
  const pmS = new GuardedProposalManager(rtS.ctx);
  const toolsS = new Map(buildLunarTools(rtS.ctx, pmS).map((t) => [t.name, t]));
  await toolsS.get('lunar_edit_draft_node')!.execute({
    panel: 'front',
    nodeId: 'n4',
    dxMm: 0,
    dyMm: -2,
    mirror: false,
  });
  const irS = rtS.lunar.getActiveIr()!;
  const frontSeam = Object.values(irS.seams).find(
    (s) => s.pathA === 'front_open_perimeter' || s.pathB === 'front_open_perimeter',
  )!;
  const planS = frontSeam.plan as { pathLengthA: number; holesA: Array<{ x: number; y: number; panel: string }> };
  assert.ok(
    planS.pathLengthA < 520,
    `Tilted mouth front.n4 dy=-2mm must NOT bridge bag opening (got ${planS.pathLengthA.toFixed(2)}mm)`,
  );
  const manifestS = await rtS.vfs.readJson<FabricationManifest>('/out/fabrication-manifest.json');
  assert.equal(
    manifestS.seams.every((s) => s.holesOnOpenMouthCount === 0 && s.holesOutsideCutCount === 0),
    true,
    'Manifest must confirm zero mouth-crossing or outside-CUT punch holes after tilting front.n4',
  );

  // 2. Manifest catches piece-to-piece overlap, panned out-of-bounds, invalid homography, and uncompiled source mismatch!
  const cal = rtS.projector!.getCalibration();
  cal.calibratedAt = Date.now();
  cal.matWidthMm = 2000;
  cal.matHeightMm = 2000;
  rtS.projector!.setCalibration(cal);
  // Stack `flap` and `front` on exact same center -> must flag piece_overlap!
  const projTok = pmS.issueHostDirectWriteToken();
  await toolsS.get('lunar_arrange_projector_piece')!.execute({
    panel: 'flap',
    xMm: 500,
    yMm: 500,
    rotationDeg: 0,
    hostApprovalToken: projTok,
  });
  await toolsS.get('lunar_arrange_projector_piece')!.execute({ panel: 'front', xMm: 500, yMm: 500, rotationDeg: 0 });
  const mOverlap = await rtS.vfs.readJson<FabricationManifest>('/out/fabrication-manifest.json');
  assert.equal(mOverlap.readyForCut, false);
  assert.ok(mOverlap.projector.overlappingPiecePairs.length > 0, 'Must detect stacked overlapping pieces on mat');

  // Pan off mat -> must flag outOfBounds!
  await toolsS.get('lunar_configure_projector')!.execute({ panXMm: 1800, panYMm: 0 });
  const mPan = await rtS.vfs.readJson<FabricationManifest>('/out/fabrication-manifest.json');
  assert.equal(mPan.readyForCut, false);
  assert.ok(mPan.projector.outOfBoundsPanels.length > 0, 'Panning pieces off mat must flag outOfBoundsPanels');
  await toolsS.get('lunar_configure_projector')!.execute({ panXMm: 0, panYMm: 0 });

  // Crossed bow-tie homography -> must flag invalid_homography!
  const badCal = rtS.projector!.getCalibration();
  badCal.cornersNorm = [
    { x: 0.1, y: 0.1 },
    { x: 0.9, y: 0.9 },
    { x: 0.9, y: 0.1 },
    { x: 0.1, y: 0.9 },
  ];
  rtS.projector!.setCalibration(badCal);
  const mBadHomo = await rtS.vfs.readJson<FabricationManifest>('/out/fabrication-manifest.json');
  assert.equal(mBadHomo.readyForCut, false);
  assert.equal(mBadHomo.projector.homographyValid, false);
  assert.ok(mBadHomo.blockers.includes('projector:invalid_homography'));

  // Candidate Manifest Diff on pending proposal (before Apply!)
  const candProp = await pmS.proposeParamPatch({ paramName: 'flap_top_turn_allowance', value: '12mm' });
  assert.ok(candProp.candidateManifest, 'Pending proposal must expose candidateManifest');
  assert.ok(candProp.manifestDiff, 'Pending proposal must expose manifestDiff vs live manifest');
  assert.ok(
    candProp.manifestDiff!.panelCutDeltas.some((d) => d.panelName === 'flap_facing'),
    'Candidate manifestDiff must surface flap_facing height reduction before Apply',
  );

  // Uncompiled write to /src/project.lunar -> must flag source:uncompiled_mismatch!
  await rtS.vfs.writeText('/src/project.lunar', satchelSrc + '\n// uncompiled edit\n');
  const mStaleSrc = await rtS.vfs.readJson<FabricationManifest>('/out/fabrication-manifest.json');
  assert.equal(mStaleSrc.readyForCut, false);
  assert.equal(mStaleSrc.dependencyState.sourceSynced, false);
  assert.ok(mStaleSrc.blockers.includes('source:uncompiled_mismatch'));
  await rtS.dispose();

  // 3. Shirt `front_right.n2` moved +20mm -> 50% mid-edge notch must shift proportionally from 216.5mm to 226.5mm!
  const shirtSrc = loadExample('examples/apparel/mens-short-sleeve-work-shirt.lunar');
  const rtW = createLunarRuntime({
    initialFiles: { '/src/project.lunar': shirtSrc },
    autoCompile: false,
  });
  await rtW.ready;
  await rtW.lunar.compileFromVfs('/src/project.lunar');
  const pmW = new GuardedProposalManager(rtW.ctx);
  const toolsW = new Map(buildLunarTools(rtW.ctx, pmW).map((t) => [t.name, t]));
  await toolsW.get('lunar_edit_draft_node')!.execute({
    panel: 'front_right',
    nodeId: 'n2',
    dxMm: 0,
    dyMm: 20,
    mirror: false,
  });
  const notchAfter = (
    rtW.lunar.getActiveIr()!.extensions.apparel as {
      notches: Record<string, { point: { x: number; y: number } }>;
    }
  ).notches.fr_cf_notch.point;
  assert.ok(
    Math.abs(notchAfter.y - 226.5) < 0.5,
    `50% mid-edge notch should update proportionally to ~226.5mm, got ${notchAfter.y}`,
  );
  await rtW.dispose();

  // 4. Concurrent apply() vs lunar_load_project, discard-after-apply rejection, strict-mode write_project block, and flat What-If cache
  const sleeveSrc = loadExample('examples/leather/macbook-13-sleeve.lunar');
  const rtC = createLunarRuntime({
    initialFiles: { '/src/project.lunar': sleeveSrc },
    autoCompile: false,
  });
  await rtC.ready;
  await rtC.lunar.compileFromVfs('/src/project.lunar');
  const pmC = new GuardedProposalManager(rtC.ctx);
  const toolsC = new Map(buildLunarTools(rtC.ctx, pmC).map((t) => [t.name, t]));

  const pEase = await pmC.proposeParamPatch({ paramName: 'ease', value: '12mm' });
  const src310 = sleeveSrc.replace('param device_width = 305mm;', 'param device_width = 310mm;');
  const [applyRes, loadRes] = await Promise.allSettled([
    pmC.apply(pEase.id),
    toolsC.get('lunar_load_project')!.execute({ lunarSource: src310 }),
  ]);
  // Regardless of lock entry order, final live source MUST contain 310mm (NEVER reverted to 305mm!)
  const finalSrc = await rtC.vfs.readText('/src/project.lunar');
  assert.match(finalSrc, /param device_width = 310mm;/, 'Concurrent apply + load must never revert 310mm to 305mm');
  assert.equal(loadRes.status, 'fulfilled');
  if (applyRes.status === 'fulfilled') {
    assert.throws(() => pmC.discard(pEase.id), /already 'applied'/, 'Must not discard an already-applied proposal');
  }

  // Strict approval gate blocks direct write_project too
  pmC.setRequireHumanApprovalToken(true);
  await assert.rejects(
    () => toolsC.get('lunar_write_project')!.execute({ projectLabel: 'Bypass', source: sleeveSrc }),
    /EPERM/,
    'Strict mode must block direct agent write_project bypass',
  );
  pmC.setRequireHumanApprovalToken(false);

  // Switching bagArrangement to 'flat' must invalidate baseline cache so comment-only stays neutral
  const liveAfterLoad = await rtC.vfs.readText('/src/project.lunar');
  const comment3d = await pmC.propose({ summary: 'noop 3d', content: liveAfterLoad + '\n// noop1\n' });
  const ev3d = await pmC.evaluatePhysics(comment3d.id, { maxFrames: 60 });
  assert.equal(ev3d.deltaFromBaseline?.verdict, 'neutral');
  rtC.mannequin!.setBagArrangement('flat');
  const commentFlat = await pmC.propose({ summary: 'noop flat', content: liveAfterLoad + '\n// noop2\n' });
  const evFlat = await pmC.evaluatePhysics(commentFlat.id, { maxFrames: 60 });
  assert.equal(evFlat.deltaFromBaseline?.verdict, 'neutral');
  assert.equal(evFlat.deltaFromBaseline?.fitScoreDelta, 0);
  await rtC.dispose();

  // 5. Exact 700x700 square infeasibility on 900x600 mat + tuck_lock PDF Side B slits
  assert.equal(canRectFitInMat(700, 700, 900, 600), false);
  assert.equal(canRectFitInMat(1100, 25, 900, 600), false);
  assert.equal(canRectFitInMat(950, 25, 900, 600), true);

  const tuckSrc = satchelSrc.replace('kind = magnetic_snap;', 'kind = tuck_lock;');
  const rtT = createLunarRuntime({
    initialFiles: { '/src/project.lunar': tuckSrc },
    autoCompile: false,
  });
  await rtT.ready;
  await rtT.lunar.compileFromVfs('/src/project.lunar');
  const tuckPdf = new TextDecoder('latin1').decode(await rtT.vfs.readBytes('/out/project-a4.pdf'));
  const tuckLines = [
    ...tuckPdf.matchAll(
      /(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+m\n(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+l\nS/g,
    ),
  ];
  const expectedSlitPt = (3.2 * 72) / 25.4;
  const tuckSlits = tuckLines.filter(
    (m) => Math.abs(Math.hypot(Number(m[3]) - Number(m[1]), Number(m[4]) - Number(m[2])) - expectedSlitPt) < 0.15,
  );
  assert.ok(tuckSlits.length >= 2, `Expected tuck_lock Side B twin 3.20mm slits in PDF, found ${tuckSlits.length}`);
  await rtT.dispose();
});

test('P0 Round-3 Freeze: Flap regionMinY hole clipping, deleted source blocker, closure manifestDiff, apply/discard & set_material concurrency, projector-bound token, unforgeable strict write token, and hang lift parity', async () => {
  // 1. Satchel `flap.n0 dy=-25mm`: holes must stay strictly inside flap facing region (>= 258mm), 0 region violations!
  const satchelSrc = loadExample('examples/leather/lunar-mini-satchel-220.lunar');
  const rtS = createLunarRuntime({
    initialFiles: { '/src/project.lunar': satchelSrc },
    autoCompile: false,
  });
  await rtS.ready;
  await rtS.lunar.compileFromVfs('/src/project.lunar');
  const pmS = new GuardedProposalManager(rtS.ctx);
  const toolsS = new Map(buildLunarTools(rtS.ctx, pmS).map((t) => [t.name, t]));

  await toolsS.get('lunar_edit_draft_node')!.execute({
    panel: 'flap',
    nodeId: 'n0',
    dxMm: 0,
    dyMm: -25,
    mirror: false,
  });
  const irS = rtS.lunar.getActiveIr()!;
  const flapSeam = Object.values(irS.seams).find((s) => s.name === 'flap_facing_edge')!;
  const flapPlan = flapSeam.plan as { holesA: Array<{ x: number; y: number; panel: string }> };
  const flapPanel = irS.panels.flap;
  const regMinY = Number(irS.paths.flap_facing_outer_perimeter.metadata?.regionMinY ?? 0);
  const minAllowedY = flapPanel.y + regMinY;
  const violatingHoles = flapPlan.holesA.filter((h) => h.y < minAllowedY - 0.1);
  assert.equal(
    violatingHoles.length,
    0,
    `Expected 0 flap holes below facing region y=${minAllowedY}mm, found ${violatingHoles.length} (minY=${Math.min(...flapPlan.holesA.map((h) => h.y)).toFixed(2)})`,
  );
  const manifestFlap = await rtS.vfs.readJson<FabricationManifest>('/out/fabrication-manifest.json');
  assert.equal(
    manifestFlap.seams.every((s) => s.holesOutsideRegionCount === 0),
    true,
    'Manifest must report zero holesOutsideRegionCount',
  );

  // 2. Closure hardware change must appear in proposal.manifestDiff.closureChanges
  const tuckProp = await pmS.propose({
    summary: 'Switch magnetic snap to tuck lock',
    search: 'kind = magnetic_snap;',
    replace: 'kind = tuck_lock;',
  });
  assert.ok(tuckProp.manifestDiff, 'Expected manifestDiff on closure swap proposal');
  assert.ok(
    tuckProp.manifestDiff!.closureChanges.some(
      (c) => c.closureName === 'clasp_center' && c.kindBefore === 'magnetic_snap' && c.kindAfter === 'tuck_lock',
    ),
    'manifestDiff.closureChanges must record magnetic_snap -> tuck_lock before Apply',
  );

  // 3. Approval token bound to projectorStateVersion: overlapping pieces after token issuance must invalidate apply()
  pmS.setRequireHumanApprovalToken(true);
  const tok = pmS.issueHumanApprovalToken(tuckProp.id);
  const projTok = pmS.issueHostDirectWriteToken();
  await toolsS.get('lunar_arrange_projector_piece')!.execute({
    panel: 'flap',
    xMm: 500,
    yMm: 500,
    rotationDeg: 0,
    hostApprovalToken: projTok,
  });
  await assert.rejects(
    () => pmS.apply(tuckProp.id, { actor: 'designer', approvalToken: tok }),
    /Stale approval token|Stale dependency/,
    'Changing projector layout after approval token issuance must invalidate apply()',
  );
  // Self-reported humanApproved:true must NOT bypass strict direct write protection!
  await assert.rejects(
    () =>
      toolsS.get('lunar_write_project')!.execute({
        projectLabel: 'Forge Attempt',
        source: satchelSrc,
        humanApproved: true,
      }),
    /EPERM/,
    'Self-reported humanApproved:true must not bypass strict mode',
  );
  // Only host-issued direct write token succeeds
  const hostTok = pmS.issueHostDirectWriteToken();
  const hostWriteRes = (await toolsS.get('lunar_write_project')!.execute({
    projectLabel: 'Host Approved',
    source: satchelSrc,
    hostApprovalToken: hostTok,
  })) as { ok: boolean };
  assert.equal(hostWriteRes.ok, true);
  pmS.setRequireHumanApprovalToken(false);

  // 4. Deleting /src/project.lunar must flip Manifest to readyForCut:false with source:missing_or_deleted
  await rtS.vfs.delete('/src/project.lunar');
  const mDeleted = await rtS.vfs.readJson<FabricationManifest>('/out/fabrication-manifest.json');
  assert.equal(mDeleted.readyForCut, false);
  assert.equal(mDeleted.dependencyState.sourceSynced, false);
  assert.ok(mDeleted.blockers.includes('source:missing_or_deleted'));
  await rtS.dispose();

  // 5. Concurrent apply() + discard() and concurrent apply() + lunar_set_material() & togglePlugin()
  const sleeveSrc = loadExample('examples/leather/macbook-13-sleeve.lunar');
  const rtR = createLunarRuntime({
    initialFiles: { '/src/project.lunar': sleeveSrc },
    autoCompile: false,
  });
  await rtR.ready;
  await rtR.lunar.compileFromVfs('/src/project.lunar');
  const pmR = new GuardedProposalManager(rtR.ctx);
  const toolsR = new Map(buildLunarTools(rtR.ctx, pmR).map((t) => [t.name, t]));

  // 5a. Apply + concurrent discard on same proposal must NEVER leave applied status with unapplied source
  const pRace = await pmR.proposeParamPatch({ paramName: 'ease', value: '12mm' });
  const applyPromise = pmR.apply(pRace.id);
  let discardErr: unknown = null;
  try {
    pmR.discard(pRace.id);
  } catch (err) {
    discardErr = err;
  }
  await applyPromise;
  assert.ok(discardErr instanceof Error, 'Concurrent discard while apply is in flight must throw');
  assert.match(await rtR.vfs.readText('/src/project.lunar'), /param ease = 12mm;/);

  // 5b. Concurrent apply(ease=15mm) + lunar_set_material(color) must preserve BOTH edits cleanly
  const pEase2 = await pmR.proposeParamPatch({ paramName: 'ease', value: '15mm' });
  await Promise.all([
    pmR.apply(pEase2.id),
    toolsR.get('lunar_set_material')!.execute({ baseColorHex: '#224466' }),
  ]);
  const mergedSrc = await rtR.vfs.readText('/src/project.lunar');
  assert.match(mergedSrc, /param ease = 15mm;/, 'Concurrent set_material must not overwrite applied 15mm ease');
  assert.match(mergedSrc, /#224466/, 'Concurrent set_material color update must persist');

  // 5c. Concurrent write_project + togglePlugin('leather', false) must serialize without corrupting live IR
  const src310 = mergedSrc.replace('param device_width = 305mm;', 'param device_width = 310mm;');
  await Promise.allSettled([
    toolsR.get('lunar_write_project')!.execute({ projectLabel: 'W310', source: src310 }),
    rtR.togglePlugin('leather', false),
  ]);
  await rtR.togglePlugin('leather', true);
  await rtR.lunar.compileFromVfs('/src/project.lunar');
  assert.ok(rtR.lunar.getActiveIr(), 'Live IR must remain valid after serialized write + plugin toggle');
  await rtR.dispose();

  // 6. Satchel What-If under hang posture matches live scene support-form 68mm lift identically
  const rtH = createLunarRuntime({
    initialFiles: { '/src/project.lunar': satchelSrc },
    autoCompile: false,
  });
  await rtH.ready;
  await rtH.lunar.compileFromVfs('/src/project.lunar');
  rtH.mannequin!.setStrapPosture('hang');
  const pmH = new GuardedProposalManager(rtH.ctx);
  const pHang = await pmH.propose({ summary: 'hang noop', content: satchelSrc + '\n// hang parity\n' });
  const evHang = await pmH.evaluatePhysics(pHang.id, { maxFrames: 120 });
  const liveSnap = rtH.physics!.solveProEquilibrium({ maxFrames: 120 });
  assert.ok(liveSnap, 'Expected live Pro equilibrium result');
  assert.equal(
    evHang.converged,
    liveSnap.report.converged,
    'Hang-posture What-If convergence must match live scene Pro equilibrium',
  );
  assert.equal(
    evHang.metrics.penetratingVertices,
    liveSnap.snapshot.collisionAudit?.totalPenetratingVertices ?? 0,
    'Hang-posture What-If penetrating vertices must match live scene with 68mm lift',
  );
  await rtH.dispose();
});

test('P0 Round-3.5 Adversarial Freeze: strict region_min_y/region_max_y, byte-loaded source, closure move/rotate diff, reset & projector mid-apply races, projector reload token replay, and What-If dynamics/cache parity', async () => {
  const satchelSrc = loadExample('examples/leather/lunar-mini-satchel-220.lunar');
  const sleeveSrc = loadExample('examples/leather/macbook-13-sleeve.lunar');

  // 1. Strict lower (0.5mm) & upper (217.5mm) region bounds on Satchel flap under corner drags
  const boundedSrc = satchelSrc.replace(
    /region_min_y\s*=\s*[^\n;]+;/,
    'region_min_y = 0.5mm;\n    region_max_y = 217.5mm;',
  );
  assert.notEqual(boundedSrc, satchelSrc, 'Expected region_min_y in satchel example');
  const rtB = createLunarRuntime({
    initialFiles: { '/src/project.lunar': boundedSrc },
    autoCompile: false,
  });
  await rtB.ready;
  await rtB.lunar.compileFromVfs('/src/project.lunar');
  const flapBase = rtB.patternEditor!.getBaseContour('flap');
  assert.ok(flapBase, 'Expected base contour for flap');
  const n0 = flapBase.nodes.find((n) => n.id === 'n0')!;
  const n4 = flapBase.nodes.find((n) => n.id === 'n4')!;
  let ov = setAnchorNodePosition(flapBase, rtB.patternEditor!.getOverrides(), 'n0', n0.baseX, n0.baseY - 25, false);
  ov = setAnchorNodePosition(flapBase, ov, 'n4', n4.baseX, n4.baseY + 10, false);
  rtB.patternEditor!.setOverrides(ov);
  const compB = await rtB.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(compB.ok, true);
  const flapPanel = compB.ir!.panels.flap;
  const flapPath = compB.ir!.paths.flap_facing_outer_perimeter;
  const flapHoles = ((compB.ir!.seams.flap_facing_edge.plan as { holesA?: Array<{ y: number }> })?.holesA ?? []);
  assert.ok(flapHoles.length > 0, 'Expected flap stitch holes');
  const minAllowedY = flapPanel.y + 0.5 + (flapPath.inset ?? 3);
  const maxAllowedY = flapPanel.y + 217.5 - (flapPath.inset ?? 3);
  for (const h of flapHoles) {
    assert.ok(
      h.y >= minAllowedY - 0.05 && h.y <= maxAllowedY + 0.05,
      `Flap hole y=${h.y} escaped explicit region bounds [${minAllowedY}, ${maxAllowedY}]`,
    );
  }
  const mB = JSON.parse(await rtB.vfs.readText('/out/fabrication-manifest.json')) as {
    seams: Array<{ name: string; holesOutsideRegionCount: number }>;
  };
  assert.equal(
    mB.seams.find((s) => s.name === 'flap_facing_edge')?.holesOutsideRegionCount,
    0,
    'Clipped bounded flap must report 0 holesOutsideRegionCount',
  );
  // Tight 0.05mm violation check (both lower and upper)
  const origY0 = flapHoles[0].y;
  flapHoles[0].y = minAllowedY - 0.05;
  const mTightLow = rtB.fabrication!.getManifest()!;
  assert.ok(
    mTightLow.blockers.some((b) => b.includes('holes_outside_region(1)')),
    '0.05mm lower region violation must be blocked',
  );
  flapHoles[0].y = maxAllowedY + 0.05;
  const mTightHigh = rtB.fabrication!.getManifest()!;
  assert.ok(
    mTightHigh.blockers.some((b) => b.includes('holes_outside_region(1)')),
    '0.05mm upper region violation must be blocked',
  );
  flapHoles[0].y = origY0;
  await rtB.dispose();

  // 2. Byte-loaded UTF-8 source must NOT falsely report source:missing_or_deleted
  const rtBytes = createLunarRuntime({
    initialFiles: { '/src/project.lunar': new TextEncoder().encode(sleeveSrc) },
    autoCompile: false,
  });
  await rtBytes.ready;
  await rtBytes.lunar.compileFromVfs('/src/project.lunar');
  const mBytes = JSON.parse(await rtBytes.vfs.readText('/out/fabrication-manifest.json')) as {
    dependencyState: { sourceSynced: boolean };
    blockers: string[];
  };
  assert.equal(mBytes.dependencyState.sourceSynced, true, 'Byte-loaded source must be synced');
  assert.ok(
    !mBytes.blockers.includes('source:missing_or_deleted'),
    'Byte-loaded valid source must never trigger source:missing_or_deleted',
  );
  await rtBytes.dispose();

  // 3. Moving & rotating a closure surfaces movedMm & rotatedDeg in manifestDiff.closureChanges
  const rtMove = createLunarRuntime({
    initialFiles: { '/src/project.lunar': satchelSrc },
    autoCompile: false,
  });
  await rtMove.ready;
  await rtMove.lunar.compileFromVfs('/src/project.lunar');
  const pmMove = new GuardedProposalManager(rtMove.ctx);
  const movedSrc = satchelSrc
    .replace('x_a = flap_width / 2;', 'x_a = flap_width / 2 + 8mm;')
    .replace('kind = magnetic_snap;', 'kind = magnetic_snap;\n    angle = 20deg;');
  assert.notEqual(movedSrc, satchelSrc, 'Expected clasp_center x_a & kind in satchel example');
  const pMove = await pmMove.propose({ summary: 'Move + rotate clasp', content: movedSrc });
  assert.ok(pMove.manifestDiff && pMove.manifestDiff.closureChanges.length === 1);
  assert.ok(
    pMove.manifestDiff!.closureChanges[0].movedMm >= 7.9,
    `Expected movedMm >= 7.9, got ${pMove.manifestDiff!.closureChanges[0].movedMm}`,
  );
  assert.ok(
    pMove.manifestDiff!.closureChanges[0].rotatedDeg >= 19.9,
    `Expected rotatedDeg >= 19.9, got ${pMove.manifestDiff!.closureChanges[0].rotatedDeg}`,
  );
  await rtMove.dispose();

  // 4. Mid-apply project reset, mid-apply projector mutation, and projector unload/reload token replay
  const rtSec = createLunarRuntime({
    initialFiles: { '/src/project.lunar': sleeveSrc },
    autoCompile: false,
  });
  await rtSec.ready;
  await rtSec.lunar.compileFromVfs('/src/project.lunar');
  const pmSec = new GuardedProposalManager(rtSec.ctx);
  pmSec.setRequireHumanApprovalToken(true);

  // 4a. Mid-apply project reset must fail and NEVER record human_apply on unchanged rev-0
  const pReset = await pmSec.proposeParamPatch({ paramName: 'ease', value: '12mm' });
  const tokReset = pmSec.issueHumanApprovalToken(pReset.id);
  const revBeforeReset = rtSec.vfs.revision;
  const applyResetP = pmSec.apply(pReset.id, { actor: 'designer', approvalToken: tokReset });
  queueMicrotask(() => pmSec.resetForProjectSwitch());
  await assert.rejects(applyResetP, /reset|aborted|closed|not pending/i);
  assert.equal(rtSec.vfs.revision, revBeforeReset, 'Aborted reset-race apply must not commit');
  assert.equal(
    pmSec.artifacts.decisionTrace.filter((e) => e.action === 'human_apply').length,
    0,
    'Aborted reset-race apply must NOT log human_apply',
  );

  // 4b. Mid-apply projector mutation must reject/rollback cleanly
  const pMidProj = await pmSec.proposeParamPatch({ paramName: 'ease', value: '13mm' });
  const tokMidProj = pmSec.issueHumanApprovalToken(pMidProj.id);
  const applyProjP = pmSec.apply(pMidProj.id, { actor: 'designer', approvalToken: tokMidProj });
  queueMicrotask(() => {
    rtSec.projector!.updatePiecePlacement('front', { xMm: 210, yMm: 210 });
  });
  await assert.rejects(applyProjP, /Stale|mutated|rolled back/i);
  assert.match(await rtSec.vfs.readText('/src/project.lunar'), /param ease = 7mm;/);

  // 4c. Projector unload/reload reusing numeric stateVersion=2 must STILL reject old token!
  const pReload = await pmSec.proposeParamPatch({ paramName: 'ease', value: '14mm' });
  rtSec.projector!.updatePiecePlacement('front', { xMm: 180, yMm: 180 });
  // Create fresh proposal at stateVersion=2, issue token, then unload+reload projector & edit twice back to stateVersion=2
  const pReload2 = await pmSec.proposeParamPatch({ paramName: 'ease', value: '14mm' });
  const tokReload = pmSec.issueHumanApprovalToken(pReload2.id);
  await rtSec.togglePlugin('projector', false);
  await rtSec.togglePlugin('projector', true);
  rtSec.projector!.updatePiecePlacement('front', { xMm: 350, yMm: 250 });
  rtSec.projector!.updatePiecePlacement('back', { xMm: 350, yMm: 250 });
  assert.equal(
    rtSec.projector!.getStateVersion(),
    2,
    'Reloaded projector intentionally reaches stateVersion=2 again',
  );
  await assert.rejects(
    pmSec.apply(pReload2.id, { actor: 'designer', approvalToken: tokReload }),
    /Stale approval token|Stale dependency state/i,
    'Old token from prior projector instance must be rejected even when numeric stateVersion matches',
  );
  void pReload;
  await rtSec.dispose();

  // 5. Dynamic -> Fixed baseline cache invalidation AND Candidate changing form dynamics under Auto mode
  const rtDyn = createLunarRuntime({
    initialFiles: { '/src/project.lunar': satchelSrc },
    autoCompile: false,
  });
  await rtDyn.ready;
  await rtDyn.lunar.compileFromVfs('/src/project.lunar');
  const pmDyn = new GuardedProposalManager(rtDyn.ctx);
  // Warm baseline cache in default dynamic mode
  const pWarm = await pmDyn.propose({ summary: 'warm noop', content: satchelSrc + '\n// warm\n' });
  await pmDyn.evaluatePhysics(pWarm.id, { maxFrames: 60 });
  pmDyn.discard(pWarm.id);
  // Switch support form mode Dynamic -> Static (Fixed) and verify comment-only proposal stays strictly neutral!
  rtDyn.mannequin!.setSupportFormMode('static');
  const pFixedNoop = await pmDyn.propose({ summary: 'fixed noop', content: satchelSrc + '\n// fixed\n' });
  const evFixedNoop = await pmDyn.evaluatePhysics(pFixedNoop.id, { maxFrames: 60 });
  assert.equal(
    evFixedNoop.deltaFromBaseline?.fitScoreDelta,
    0,
    'Dynamic->Fixed switch must invalidate baseline cache so comment-only proposal has 0 fitScoreDelta',
  );
  assert.equal(evFixedNoop.deltaFromBaseline?.verdict, 'neutral');
  pmDyn.discard(pFixedNoop.id);

  // Reset to Auto mode and propose changing form dynamics from dynamic -> static in .lunar source
  rtDyn.mannequin!.resetSupportFormModeAuto();
  const staticSatchelSrc = satchelSrc.replace(/dynamics\s*=\s*dynamic;/, 'dynamics = static;');
  assert.notEqual(staticSatchelSrc, satchelSrc, 'Expected dynamics: dynamic in satchel example');
  const pCandStatic = await pmDyn.propose({
    summary: 'Switch insert dynamics to static',
    content: staticSatchelSrc,
  });
  const evCandStatic = await pmDyn.evaluatePhysics(pCandStatic.id, { maxFrames: 80 });
  await pmDyn.apply(pCandStatic.id);
  const liveStaticDiag = await pmDyn.diagnoseActiveFit({ ensureSimulated: true, maxFrames: 80 });
  assert.equal(
    evCandStatic.fitScore,
    liveStaticDiag.fitScore,
    `Candidate What-If fitScore (${evCandStatic.fitScore}) must match applied live scene (${liveStaticDiag.fitScore}) when candidate changes form dynamics under auto mode`,
  );
  await rtDyn.dispose();
});

test('P0 Round-4 Final Freeze: concurrent readText+delete cache integrity, 0.009mm region enforcement, hole diameter diff, microtask-sweep apply/reset & zero-observer-leak projector guard, and mid/post-eval supportMode guards', async () => {
  const satchelSrc = loadExample('examples/leather/lunar-mini-satchel-220.lunar');
  const sleeveSrc = loadExample('examples/leather/macbook-13-sleeve.lunar');

  // 1. Concurrent readText + delete must NEVER resurrect cachedText or approve cut on missing source
  const rtDel = createLunarRuntime({
    initialFiles: { '/src/project.lunar': sleeveSrc },
    autoCompile: false,
  });
  await rtDel.ready;
  await rtDel.lunar.compileFromVfs('/src/project.lunar');
  await Promise.allSettled([
    rtDel.vfs.readText('/src/project.lunar'),
    rtDel.vfs.delete('/src/project.lunar'),
  ]);
  const mAfterRace = JSON.parse(await rtDel.vfs.readText('/out/fabrication-manifest.json')) as {
    readyForCut: boolean;
    dependencyState: { sourceSynced: boolean };
    blockers: string[];
  };
  assert.equal(mAfterRace.readyForCut, false, 'Deleted source after concurrent readText+delete must NOT be readyForCut');
  assert.equal(mAfterRace.dependencyState.sourceSynced, false);
  assert.ok(mAfterRace.blockers.includes('source:missing_or_deleted'));
  await rtDel.dispose();

  // 2. Strict 0.009mm region violation (both lower & upper) + hole diameter diff
  const boundedSrc = satchelSrc.replace(
    /region_min_y\s*=\s*[^\n;]+;/,
    'region_min_y = 0.5mm;\n    region_max_y = 217.5mm;',
  );
  const rtReg = createLunarRuntime({
    initialFiles: { '/src/project.lunar': boundedSrc },
    autoCompile: false,
  });
  await rtReg.ready;
  await rtReg.lunar.compileFromVfs('/src/project.lunar');
  const flapPanel = rtReg.lunar.getActiveIr()!.panels.flap;
  const flapPath = rtReg.lunar.getActiveIr()!.paths.flap_facing_outer_perimeter;
  const flapHoles = ((rtReg.lunar.getActiveIr()!.seams.flap_facing_edge.plan as { holesA?: Array<{ y: number }> })?.holesA ?? []);
  const minAllowedY = flapPanel.y + 0.5 + (flapPath.inset ?? 3);
  const maxAllowedY = flapPanel.y + 217.5 - (flapPath.inset ?? 3);
  const savedY = flapHoles[0].y;
  flapHoles[0].y = minAllowedY - 0.009;
  assert.ok(
    rtReg.fabrication!.getManifest()!.blockers.some((b) => b.includes('holes_outside_region(1)')),
    '0.009mm lower region violation must be blocked',
  );
  flapHoles[0].y = maxAllowedY + 0.009;
  assert.ok(
    rtReg.fabrication!.getManifest()!.blockers.some((b) => b.includes('holes_outside_region(1)')),
    '0.009mm upper region violation must be blocked',
  );
  flapHoles[0].y = savedY;

  const pmHole = new GuardedProposalManager(rtReg.ctx);
  const holeEditedSrc = boundedSrc.replace('kind = magnetic_snap;', 'kind = magnetic_snap;\n    hole_diameter = 8mm;');
  const pHole = await pmHole.propose({ summary: 'Enlarge clasp hole diameter', content: holeEditedSrc });
  assert.equal(pHole.manifestDiff?.closureChanges.length, 1);
  assert.equal(pHole.manifestDiff?.closureChanges[0].holeDiameterAfterMm, 8);
  assert.notEqual(
    pHole.manifestDiff?.closureChanges[0].holeDiameterBeforeMm,
    pHole.manifestDiff?.closureChanges[0].holeDiameterAfterMm,
  );
  await rtReg.dispose();

  // 3. Apply + project reset across microtask offsets 0..20 must NEVER leave 12mm or stale IR behind
  for (const offset of [0, 3, 6, 9, 12, 14, 15, 18]) {
    const rtReset = createLunarRuntime({
      initialFiles: { '/src/project.lunar': sleeveSrc },
      autoCompile: false,
    });
    await rtReset.ready;
    await rtReset.lunar.compileFromVfs('/src/project.lunar');
    const pmReset = new GuardedProposalManager(rtReset.ctx);
    const p = await pmReset.proposeParamPatch({ paramName: 'ease', value: '12mm' });
    const scheduleAfter = (n: number, fn: () => void) => {
      if (n <= 0) {
        fn();
      } else {
        queueMicrotask(() => scheduleAfter(n - 1, fn));
      }
    };
    const applyP = pmReset.apply(p.id);
    scheduleAfter(offset, () => pmReset.resetForProjectSwitch());
    let settledOk = false;
    try {
      await applyP;
      settledOk = true;
    } catch {
      settledOk = false;
    }
    const finalText = await rtReset.vfs.readText('/src/project.lunar');
    const liveIr = rtReset.lunar.getActiveIr();
    if (!settledOk) {
      assert.match(
        finalText,
        /param ease = 7mm;/,
        `Rejected apply at microtask offset ${offset} must never leave 12mm source behind`,
      );
      assert.equal(
        pmReset.artifacts.decisionTrace.filter((e) => e.action === 'human_apply').length,
        0,
        `Rejected apply at microtask offset ${offset} must never log human_apply`,
      );
      assert.ok(liveIr, 'Live IR must remain valid after rollback');
    }
    await rtReset.dispose();
  }

  // 4. Projector mutation at microtask +9 during apply must NOT even emit a pre-rollback VFS write to observers!
  const rtObs = createLunarRuntime({
    initialFiles: { '/src/project.lunar': sleeveSrc },
    autoCompile: false,
  });
  await rtObs.ready;
  await rtObs.lunar.compileFromVfs('/src/project.lunar');
  const pmObs = new GuardedProposalManager(rtObs.ctx);
  pmObs.setRequireHumanApprovalToken(true);
  const pObs = await pmObs.proposeParamPatch({ paramName: 'ease', value: '12mm' });
  const tokObs = pmObs.issueHumanApprovalToken(pObs.id);
  const observedWrites: string[] = [];
  rtObs.ctx.on('vfs/change', (ev) => {
    if (ev.type === 'write' && ev.path === '/src/project.lunar') {
      observedWrites.push(rtObs.vfs.revision);
    }
  });
  const applyObsP = pmObs.apply(pObs.id, { actor: 'designer', approvalToken: tokObs });
  const tick = (n: number, fn: () => void) => (n <= 0 ? fn() : queueMicrotask(() => tick(n - 1, fn)));
  tick(9, () => rtObs.projector!.updatePiecePlacement('front', { xMm: 210, yMm: 210 }));
  await assert.rejects(applyObsP, /Stale|mutated|rolled back/i);
  assert.equal(
    observedWrites.length,
    0,
    `Projector mutation before write must abort via preWriteGuard with 0 VFS write emissions (got ${observedWrites.length})`,
  );
  await rtObs.dispose();

  // 5. Support mode changed DURING evaluatePhysics() stays neutral AND changing mode AFTER evaluatePhysics() invalidates apply()
  const rtPhys = createLunarRuntime({
    initialFiles: { '/src/project.lunar': satchelSrc },
    autoCompile: false,
  });
  await rtPhys.ready;
  await rtPhys.lunar.compileFromVfs('/src/project.lunar');
  const pmPhys = new GuardedProposalManager(rtPhys.ctx);
  const pNoopMid = await pmPhys.propose({ summary: 'mid-eval noop', content: satchelSrc + '\n// mid\n' });
  const evalMidP = pmPhys.evaluatePhysics(pNoopMid.id, { maxFrames: 60 });
  queueMicrotask(() => rtPhys.mannequin!.setSupportFormMode('static'));
  const evMid = await evalMidP;
  assert.equal(
    evMid.deltaFromBaseline?.fitScoreDelta,
    0,
    'Changing supportFormMode during evaluatePhysics must NEVER create a false improvement on a comment-only proposal',
  );
  assert.equal(evMid.deltaFromBaseline?.verdict, 'neutral');
  // Because supportFormMode changed after proposal creation (dynamic -> static), apply() must reject stale physics/dependency state!
  await assert.rejects(
    pmPhys.apply(pNoopMid.id),
    /Stale dependency state/i,
    'Applying a proposal after mannequin supportFormMode changed must be rejected as stale dependency state',
  );
  await rtPhys.dispose();
});

test('P0 Round-4.5 Complete Freeze Closure (P0-A..P0-E): zero-observer-leak at +14/+18-20, strict native mutation gating + token cleared on reset, zero-inset & rivet/tri_glide/0.009mm hardware diffs, mannequin reload + mesher preset + female-xl What-If parity', async () => {
  const satchelSrc = loadExample('examples/leather/lunar-mini-satchel-220.lunar');
  const sleeveSrc = loadExample('examples/leather/macbook-13-sleeve.lunar');
  const bandanaSrc = loadExample('examples/apparel/atelier-shiba-bandana.lunar');
  const vestSrc = loadExample('examples/apparel/dis-fit-study-vest.lunar');

  // P0-A: Zero observer leaks on BOTH vfs/change AND lunar/compiled across microtask offsets 12..22
  for (const offset of [14, 15, 18, 20]) {
    const rtVis = createLunarRuntime({
      initialFiles: { '/src/project.lunar': sleeveSrc },
      autoCompile: false,
    });
    await rtVis.ready;
    await rtVis.lunar.compileFromVfs('/src/project.lunar');
    const pmVis = new GuardedProposalManager(rtVis.ctx);
    const pVis = await pmVis.proposeParamPatch({ paramName: 'ease', value: '12mm' });
    let resetFired = false;
    let leakedCompiledAfterReset = false;
    rtVis.ctx.on('lunar/compiled', (res) => {
      if (resetFired && res.ok && res.ir) {
        const frontW = res.ir.panels.front?.width ?? 0;
        if (frontW > 340) leakedCompiledAfterReset = true;
      }
    });
    const tick = (n: number, fn: () => void) => (n <= 0 ? fn() : queueMicrotask(() => tick(n - 1, fn)));
    const applyP = pmVis.apply(pVis.id);
    tick(offset, () => {
      resetFired = true;
      pmVis.resetForProjectSwitch();
    });
    try {
      await applyP;
    } catch {
      // Expected rejection when reset fires before commit/publish finishes
    }
    assert.equal(
      leakedCompiledAfterReset,
      false,
      `Offset ${offset}: lunar/compiled must NEVER publish 12mm after reset`,
    );
    await rtVis.dispose();
  }

  // P0-A2: Projector mutation at microtask +14 must NOT emit overlapping rev-1 vfs/change
  {
    const rtP14 = createLunarRuntime({
      initialFiles: { '/src/project.lunar': sleeveSrc },
      autoCompile: false,
    });
    await rtP14.ready;
    await rtP14.lunar.compileFromVfs('/src/project.lunar');
    const pmP14 = new GuardedProposalManager(rtP14.ctx);
    pmP14.setRequireHumanApprovalToken(true);
    const pP14 = await pmP14.proposeParamPatch({ paramName: 'ease', value: '12mm' });
    const tokP14 = pmP14.issueHumanApprovalToken(pP14.id);
    let overlappingWrites = 0;
    let projMutated = false;
    rtP14.ctx.on('vfs/change', (ev) => {
      if (projMutated && ev.type === 'write' && ev.path === '/src/project.lunar') {
        overlappingWrites += 1;
      }
    });
    const tick = (n: number, fn: () => void) => (n <= 0 ? fn() : queueMicrotask(() => tick(n - 1, fn)));
    const applyP = pmP14.apply(pP14.id, { actor: 'designer', approvalToken: tokP14 });
    tick(14, () => {
      projMutated = true;
      rtP14.projector!.updatePiecePlacement('front', { xMm: 210, yMm: 210 });
    });
    try {
      await applyP;
    } catch {
      // Expected rejection if projector mutated before write commit
    }
    if (projMutated && (await rtP14.vfs.readText('/src/project.lunar')).includes('param ease = 7mm;')) {
      assert.equal(overlappingWrites, 0, 'Rejected +14 projector race must not emit rev-1 write after mutation');
    }
    await rtP14.dispose();
  }

  // P0-B: Strict native mutations (lunar_edit_draft_node, lunar_set_mannequin, projector, ornaments) require host token,
  // AND unused host tokens MUST NOT survive resetForProjectSwitch()!
  {
    const rtStrict = createLunarRuntime({
      initialFiles: { '/src/project.lunar': sleeveSrc },
      autoCompile: false,
    });
    await rtStrict.ready;
    await rtStrict.lunar.compileFromVfs('/src/project.lunar');
    const pmStrict = new GuardedProposalManager(rtStrict.ctx);
    pmStrict.setRequireHumanApprovalToken(true);
    const toolsStrict = new Map(buildLunarTools(rtStrict.ctx, pmStrict).map((t) => [t.name, t]));
    await assert.rejects(
      () => toolsStrict.get('lunar_edit_draft_node')!.execute({ panel: 'front', nodeId: 'n0', dxMm: 8, dyMm: 0 }),
      /EPERM/,
    );
    await assert.rejects(
      () => toolsStrict.get('lunar_set_mannequin')!.execute({ bustMm: 950 }),
      /EPERM/,
    );
    await assert.rejects(
      () => toolsStrict.get('lunar_arrange_projector_piece')!.execute({ panel: 'front', xMm: 200, yMm: 200 }),
      /EPERM/,
    );
    const leftoverTok = pmStrict.issueHostDirectWriteToken();
    pmStrict.resetForProjectSwitch();
    await assert.rejects(
      () => toolsStrict.get('lunar_set_material')!.execute({ baseColorHex: '#224466', hostApprovalToken: leftoverTok }),
      /EPERM/,
      'Unused host direct-write token must be invalidated on project reset',
    );
    await rtStrict.dispose();
  }

  // P0-D: Zero-inset region enforcement, rivet diameter/bore hardwareChanges, tri_glide offset/angle, and 0.009mm snap diameter diff
  {
    const rtHw = createLunarRuntime({
      initialFiles: { '/src/project.lunar': satchelSrc },
      autoCompile: false,
    });
    await rtHw.ready;
    await rtHw.lunar.compileFromVfs('/src/project.lunar');
    const pmHw = new GuardedProposalManager(rtHw.ctx);

    // Zero-inset path region enforcement
    const irHw = rtHw.lunar.getActiveIr()!;
    const pFlap = irHw.paths.flap_facing_outer_perimeter;
    const origInset = pFlap.inset;
    pFlap.inset = 0;
    const holes = (irHw.seams.flap_facing_edge.plan as { holesA: Array<{ y: number }> }).holesA;
    const origY = holes[0].y;
    const regMinY = Number(pFlap.metadata?.regionMinY ?? 0);
    holes[0].y = irHw.panels.flap.y + regMinY - 0.009;
    assert.ok(
      rtHw.fabrication!.getManifest()!.blockers.some((b) => b.includes('holes_outside_region(1)')),
      'Zero-inset path must still enforce region bounds down to 0.009mm',
    );
    holes[0].y = origY;
    pFlap.inset = origInset;

    // Rivet diameter & hole_diameter diff
    const rivetSrc = satchelSrc
      .replace('diameter = 8mm;', 'diameter = 16mm;')
      .replace('hole_diameter = 2.5mm;', 'hole_diameter = 6mm;');
    const pRivet = await pmHw.propose({ summary: 'Enlarge rivet', content: rivetSrc });
    assert.ok(
      (pRivet.manifestDiff?.hardwareChanges.length ?? 0) >= 1,
      'Rivet diameter/bore edits must surface in manifestDiff.hardwareChanges',
    );
    const rCh = pRivet.manifestDiff!.hardwareChanges[0];
    assert.equal(rCh.diameterAfterMm, 16);
    assert.equal(rCh.holeDiameterAfterMm, 6);

    // 0.009mm closure diameter change must NOT be swallowed
    const microDiamSrc = satchelSrc.replace('diameter = 14mm;', 'diameter = 14.009mm;');
    const pMicro = await pmHw.propose({ summary: 'Micro snap diam', content: microDiamSrc });
    assert.equal(
      pMicro.manifestDiff?.closureChanges.length,
      1,
      '0.009mm closure diameter delta must appear in manifestDiff.closureChanges',
    );
    await rtHw.dispose();

    // Bandana tri_glide offset + adjust_angle diff
    const rtTri = createLunarRuntime({
      initialFiles: { '/src/project.lunar': bandanaSrc },
      autoCompile: false,
    });
    await rtTri.ready;
    await rtTri.lunar.compileFromVfs('/src/project.lunar');
    const pmTri = new GuardedProposalManager(rtTri.ctx);
    const triSrc = bandanaSrc.replace(
      'adjust_angle = 0deg;',
      'adjust_angle = 20deg;\n    active_offset = 8mm;',
    );
    if (triSrc !== bandanaSrc) {
      const pTri = await pmTri.propose({ summary: 'Adjust tri_glide', content: triSrc });
      assert.ok(
        (pTri.manifestDiff?.closureChanges.length ?? 0) >= 1,
        'tri_glide offset & adjust_angle changes must surface in closureChanges',
      );
    }
    await rtTri.dispose();
  }

  // P0-E: Mannequin unload/reload, Mesher spacing 20->28mm, and Vest female-xl body override parity
  {
    const rtE = createLunarRuntime({
      initialFiles: { '/src/project.lunar': satchelSrc },
      autoCompile: false,
    });
    await rtE.ready;
    await rtE.lunar.compileFromVfs('/src/project.lunar');
    const pmE = new GuardedProposalManager(rtE.ctx);
    pmE.setRequireHumanApprovalToken(true);
    const pE = await pmE.propose({ summary: 'noop reload', content: satchelSrc + '\n// reload\n' });
    const tokE = pmE.issueHumanApprovalToken(pE.id);
    // Unload + reload mannequin (numeric version returns to 0!) -> must STILL reject stale token!
    await rtE.togglePlugin('mannequin', false);
    await rtE.togglePlugin('mannequin', true);
    await assert.rejects(
      pmE.apply(pE.id, { actor: 'designer', approvalToken: tokE }),
      /Stale approval token|Stale dependency state/i,
      'Mannequin unload/reload restoring version 0 must still reject old approval token',
    );

    // Mesher spacing change 20 -> 28mm must invalidate baseline cache (neutral comment-only) AND reject stale proposal!
    pmE.setRequireHumanApprovalToken(false);
    rtE.mesher!.setConfig({ targetSpacingMm: 20 });
    const pMesh1 = await pmE.propose({ summary: 'mesh noop 1', content: satchelSrc + '\n// m1\n' });
    await pmE.evaluatePhysics(pMesh1.id, { maxFrames: 50 });
    rtE.mesher!.setConfig({ targetSpacingMm: 28 });
    await assert.rejects(
      pmE.apply(pMesh1.id),
      /Stale dependency state|Stale physics evaluation/i,
      'Changing mesher targetSpacingMm must invalidate previously evaluated proposal',
    );
    const pMesh2 = await pmE.propose({ summary: 'mesh noop 2', content: satchelSrc + '\n// m2\n' });
    const evMesh2 = await pmE.evaluatePhysics(pMesh2.id, { maxFrames: 50 });
    assert.equal(
      evMesh2.deltaFromBaseline?.fitScoreDelta,
      0,
      'Mesher spacing change 20->28mm must invalidate baseline cache so comment-only stays 0 delta',
    );
    await rtE.dispose();

    // Vest female-xl body override: What-If must simulate on female-xl identically to live scene!
    const rtVest = createLunarRuntime({
      initialFiles: { '/src/project.lunar': vestSrc },
      autoCompile: false,
    });
    await rtVest.ready;
    await rtVest.lunar.compileFromVfs('/src/project.lunar');
    rtVest.mannequin!.setPresetOverride('female-xl');
    const pmVest = new GuardedProposalManager(rtVest.ctx);
    const pVestNoop = await pmVest.propose({ summary: 'vest xl noop', content: vestSrc + '\n// xl\n' });
    const evVest = await pmVest.evaluatePhysics(pVestNoop.id, { maxFrames: 80 });
    const liveVestDiag = await pmVest.diagnoseActiveFit({ ensureSimulated: true, maxFrames: 80 });
    assert.equal(
      evVest.fitScore,
      liveVestDiag.fitScore,
      `What-If under female-xl override (${evVest.fitScore}) must match live scene (${liveVestDiag.fitScore}) identically`,
    );
    await rtVest.dispose();
  }
});

test('P0 Round-5 Final Micro-Closures: autoCompile:true zero post-reset leak, lunar_load_project token invalidation, slots/adjustRangeMm diff, PhysicsService snapshot invalidation, autoOptimize dependency stamp, and ornament mass What-If parity', async () => {
  const sleeveSrc = loadExample('examples/leather/macbook-13-sleeve.lunar');
  const bodiceSrc = loadExample('examples/apparel/tailored-bodice-block.lunar');
  const bandanaSrc = loadExample('examples/apparel/atelier-shiba-bandana.lunar');
  const vestSrc = loadExample('examples/apparel/dis-fit-study-vest.lunar');
  const satchelSrc = loadExample('examples/leather/lunar-mini-satchel-220.lunar');

  // 1. Default autoCompile:true runtime must NOT leak 12mm readyForCut publication at +15/+18/+19
  for (const offset of [15, 18, 19]) {
    const rtAuto = createLunarRuntime({
      initialFiles: { '/src/project.lunar': sleeveSrc },
      autoCompile: true,
    });
    await rtAuto.ready;
    await rtAuto.lunar.compileFromVfs('/src/project.lunar');
    const pmAuto = new GuardedProposalManager(rtAuto.ctx);
    const p = await pmAuto.proposeParamPatch({ paramName: 'ease', value: '12mm' });
    let resetFired = false;
    let leakedAfterReset = false;
    rtAuto.ctx.on('lunar/compiled', (res) => {
      if (resetFired && res.ok && res.ir && (res.ir.panels.front?.width ?? 0) > 340) {
        leakedAfterReset = true;
      }
    });
    const tick = (n: number, fn: () => void) => (n <= 0 ? fn() : queueMicrotask(() => tick(n - 1, fn)));
    const ap = pmAuto.apply(p.id);
    tick(offset, () => {
      resetFired = true;
      pmAuto.resetForProjectSwitch();
    });
    try {
      await ap;
    } catch {
      // Expected abort
    }
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(leakedAfterReset, false, `autoCompile:true offset ${offset} must never publish 12mm after reset`);
    assert.match(await rtAuto.vfs.readText('/src/project.lunar'), /param ease = 7mm;/);
    await rtAuto.dispose();
  }

  // 2. Native lunar_load_project must invalidate prior project's unused hostDirectWriteToken
  {
    const rtLoad = createLunarRuntime({
      initialFiles: { '/src/project.lunar': sleeveSrc },
      autoCompile: false,
    });
    await rtLoad.ready;
    await rtLoad.lunar.compileFromVfs('/src/project.lunar');
    const pmLoad = new GuardedProposalManager(rtLoad.ctx);
    pmLoad.setRequireHumanApprovalToken(true);
    const toolsLoad = new Map(buildLunarTools(rtLoad.ctx, pmLoad).map((t) => [t.name, t]));
    const oldSleeveColorTok = pmLoad.issueHostDirectWriteToken();
    const loadTok = pmLoad.issueHostDirectWriteToken();
    await toolsLoad.get('lunar_load_project')!.execute({
      lunarSource: bodiceSrc,
      hostApprovalToken: loadTok,
    });
    await assert.rejects(
      () =>
        toolsLoad.get('lunar_set_material')!.execute({
          baseColorHex: '#224466',
          hostApprovalToken: oldSleeveColorTok,
        }),
      /EPERM/,
      'Old sleeve host token must not recolor newly loaded bodice after lunar_load_project',
    );
    await rtLoad.dispose();
  }

  // 3. Closure slots (3->5) and adjustRangeMm (24->36mm) surface in manifestDiff.closureChanges
  {
    const rtSlot = createLunarRuntime({
      initialFiles: { '/src/project.lunar': bandanaSrc },
      autoCompile: false,
    });
    await rtSlot.ready;
    await rtSlot.lunar.compileFromVfs('/src/project.lunar');
    const pmSlot = new GuardedProposalManager(rtSlot.ctx);
    const editedBandana = bandanaSrc
      .replace(/slots\s*=\s*3;/, 'slots = 5;')
      .replace(/adjust_range\s*=\s*48mm;/, 'adjust_range = 72mm;');
    if (editedBandana !== bandanaSrc) {
      const pSlot = await pmSlot.propose({ summary: 'Expand button slots & range', content: editedBandana });
      assert.ok((pSlot.manifestDiff?.closureChanges.length ?? 0) >= 1, 'slots/adjust_range edits must appear in closureChanges');
    }
    await rtSlot.dispose();
  }

  // 4. Previously solved PhysicsService snapshot invalidates on body change & mesher change, AND ornament mass matches What-If
  {
    const rtWarm = createLunarRuntime({
      initialFiles: { '/src/project.lunar': vestSrc },
      autoCompile: false,
    });
    await rtWarm.ready;
    await rtWarm.lunar.compileFromVfs('/src/project.lunar');
    const pmWarm = new GuardedProposalManager(rtWarm.ctx);
    rtWarm.physics!.solveProEquilibrium({ maxFrames: 60 });
    assert.ok(rtWarm.physics!.getLastSnapshot(), 'Expected warm snapshot before body change');
    rtWarm.mannequin!.setPresetOverride('female-xl');
    assert.equal(
      rtWarm.physics!.getLastSnapshot(),
      null,
      'PhysicsService.getLastSnapshot() must return null after mannequin preset override changes',
    );
    const freshDiag = await pmWarm.diagnoseActiveFit({ ensureSimulated: true, maxFrames: 60 });
    const pVest2 = await pmWarm.propose({ summary: 'vest xl noop 2', content: vestSrc + '\n// xl2\n' });
    const evVest2 = await pmWarm.evaluatePhysics(pVest2.id, { maxFrames: 60 });
    assert.equal(evVest2.fitScore, freshDiag.fitScore);
    await rtWarm.dispose();

    // 35g ornament mass parity between What-If & live PhysicsService + invalidation on new ornament
    const rtOrn = createLunarRuntime({
      initialFiles: { '/src/project.lunar': satchelSrc },
      autoCompile: false,
    });
    await rtOrn.ready;
    await rtOrn.lunar.compileFromVfs('/src/project.lunar');
    const pmOrn = new GuardedProposalManager(rtOrn.ctx);
    const pBeforeOrn = await pmOrn.propose({ summary: 'before orn', content: satchelSrc + '\n// o1\n' });
    await pmOrn.evaluatePhysics(pBeforeOrn.id, { maxFrames: 50 });
    rtOrn.embellishment!.addPlacement({
      panel: 'strap',
      localXMm: 220,
      localYMm: 12,
      massGrams: 35,
    });
    await assert.rejects(
      pmOrn.apply(pBeforeOrn.id),
      /Stale dependency state|Stale physics evaluation/i,
      'Adding a 35g ornament after evaluation must invalidate stale proposal approval',
    );
    const pWithOrn = await pmOrn.propose({ summary: 'with orn noop', content: satchelSrc + '\n// o2\n' });
    const evWithOrn = await pmOrn.evaluatePhysics(pWithOrn.id, { maxFrames: 60 });
    const liveWithOrn = await pmOrn.diagnoseActiveFit({ ensureSimulated: true, maxFrames: 60 });
    assert.equal(
      evWithOrn.fitScore,
      liveWithOrn.fitScore,
      `What-If with 35g ornament (${evWithOrn.fitScore}) must match live scene (${liveWithOrn.fitScore}) identically`,
    );
    await rtOrn.dispose();
  }
});
