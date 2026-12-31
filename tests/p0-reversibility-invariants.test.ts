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
  await toolsS.get('lunar_arrange_projector_piece')!.execute({ panel: 'flap', xMm: 500, yMm: 500, rotationDeg: 0 });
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
