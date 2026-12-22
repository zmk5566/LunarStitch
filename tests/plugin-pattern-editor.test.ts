import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { polylineMetrics } from '@lunarstitch/core';
import { createLunarRuntime, patchLunarParam } from '@lunarstitch/plugin-dsh';
import {
  setAnchorNodePosition,
  setDartGeometryEdit,
  setSegmentHandlePosition,
} from '@lunarstitch/plugin-pattern-editor';

test('plugin-pattern-editor extracts points/Bézier curves/darts, applies symmetric overrides, tracks Walk Seam, and hot-unloads cleanly', async () => {
  const bodiceSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'examples/apparel/tailored-bodice-block.lunar'),
    'utf8',
  );
  const runtime = createLunarRuntime({
    initialFiles: { '/src/project.lunar': bodiceSrc },
    autoCompile: false,
  });
  await runtime.ready;
  const baseRes = await runtime.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(baseRes.ok, true);
  assert.ok(runtime.patternEditor, 'PatternEditorService should be active');

  // Verify VFS /draft mount exposes all 3 virtual documents
  assert.equal(await runtime.vfs.exists('/draft/editable-contours.json'), true);
  assert.equal(await runtime.vfs.exists('/draft/overrides.json'), true);
  assert.equal(await runtime.vfs.exists('/draft/seam-walk.json'), true);

  const baseContour = runtime.patternEditor.getBaseContour('front_bodice')!;
  assert.equal(baseContour.symmetric, true);
  assert.equal(baseContour.nodes.length, 8);
  assert.equal(baseContour.segments.length, 8);
  assert.equal(baseContour.darts.length, 2);

  const origNeckLen = polylineMetrics(baseRes.ir!.panels.front_bodice.namedEdges!.neckline).length;
  const origSideLen = polylineMetrics(baseRes.ir!.panels.front_bodice.namedEdges!.side_right).length;
  const baseSeamWalk = runtime.patternEditor.getSeamWalkAudit()!;
  assert.ok(baseSeamWalk.totalSeams >= 4);
  assert.equal(baseSeamWalk.mismatchCount, 0);

  // 1. Deepen neckline via Cubic Bézier C1 handle with Mirror L/R ON -> both handles mirror symmetrically
  const neckSeg = baseContour.segments.find((s) => s.id === 'neckline')!;
  let ov = setSegmentHandlePosition(
    baseContour,
    runtime.patternEditor.getOverrides(),
    'neckline',
    'c1',
    neckSeg.c1.x,
    neckSeg.c1.y - 45,
    true,
  );
  assert.equal(ov.panels.front_bodice.segments.neckline.dc1y, -45);
  assert.equal(ov.panels.front_bodice.segments.neckline.dc2y, -45);

  // 2. Raise Underarm Right node (n2) by +25mm symmetrically -> lengthens both side seams & flags Walk Seam delta!
  const underarmR = baseContour.nodes.find((n) => n.id === 'n2')!;
  ov = setAnchorNodePosition(baseContour, ov, 'n2', underarmR.x + 12, underarmR.y + 25, true);
  assert.equal(ov.panels.front_bodice.nodes.n2.dx, 12);
  assert.equal(ov.panels.front_bodice.nodes.n7.dx, -12); // mirrored Underarm Left!

  // 3. Edit dart apex & width on front_waist_left -> mirrors front_waist_right automatically
  const leftDart = baseContour.darts.find((d) => d.name === 'front_waist_left')!;
  ov = setDartGeometryEdit(
    baseContour,
    ov,
    'front_waist_left',
    { targetApexY: leftDart.apexY + 20, targetWidthMm: leftDart.widthMm + 8 },
    true,
  );

  runtime.patternEditor.setOverrides(ov);
  const editedRes = await runtime.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(editedRes.ok, true);

  const newNeckLen = polylineMetrics(editedRes.ir!.panels.front_bodice.namedEdges!.neckline).length;
  const newSideLen = polylineMetrics(editedRes.ir!.panels.front_bodice.namedEdges!.side_right).length;
  assert.ok(newNeckLen > origNeckLen + 15, `Neckline should lengthen after deep Bézier pull (${origNeckLen} -> ${newNeckLen})`);
  assert.ok(newSideLen > origSideLen + 15, `Side seam should lengthen after moving underarm up (${origSideLen} -> ${newSideLen})`);

  // Walk Seam audit immediately detects the side-seam delta against back_bodice!
  const editedWalk = runtime.patternEditor.getSeamWalkAudit()!;
  assert.ok(editedWalk.maxAbsDeltaMm > 15, `Expected Walk Seam delta > 15mm, got ${editedWalk.maxAbsDeltaMm}`);

  // 3D CDT mesh + 3D mannequin wrap compile cleanly on the hand-drafted curves & darts
  const meshes = runtime.mesher!.getActiveMeshes();
  assert.ok(meshes.front_bodice.indices.length > 30);
  const panelMeshes3D = runtime.mannequin!.getPanelMeshes();
  assert.ok(panelMeshes3D.some((p) => p.panelName === 'front_bodice'));

  // 4. Non-destructive composition: parametric bust_ease edit preserves the hand-sculpted neckline delta!
  const widerSrc = patchLunarParam(bodiceSrc, 'bust_ease', '88mm');
  await runtime.vfs.writeText('/src/project.lunar', widerSrc);
  const composedRes = await runtime.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(composedRes.ok, true);
  assert.ok(
    composedRes.ir!.panels.front_bodice.width > editedRes.ir!.panels.front_bodice.width + 10,
    'Parametric bust_ease should compose cleanly with non-destructive draft overrides',
  );
  assert.equal(runtime.patternEditor.hasOverrides('front_bodice'), true);

  // 5. Cordis hot-unload cleanly removes /draft VFS mount and restores pure parametric compilation
  await runtime.togglePlugin('patternEditor', false);
  assert.equal(runtime.patternEditor, undefined);
  assert.equal(await runtime.vfs.exists('/draft/overrides.json'), false);

  await runtime.vfs.writeText('/src/project.lunar', bodiceSrc);
  const unloadedRes = await runtime.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(unloadedRes.ok, true);
  const restoredNeckLen = polylineMetrics(unloadedRes.ir!.panels.front_bodice.namedEdges!.neckline).length;
  assert.ok(
    Math.abs(restoredNeckLen - origNeckLen) < 0.2,
    `Unloading plugin-pattern-editor should restore pure base neckline (${origNeckLen} vs ${restoredNeckLen})`,
  );

  await runtime.dispose();
});

test('plugin-pattern-editor extracts & reshapes skirt, sleeve, work-shirt, and leather satchel contours cleanly', async () => {
  const cases = [
    { file: 'examples/apparel/a-line-skirt.lunar', panel: 'skirt_front', edge: 'hem', minNodes: 4 },
    { file: 'examples/apparel/mens-short-sleeve-work-shirt.lunar', panel: 'sleeve_left', edge: 'cap_right', minNodes: 5 },
    { file: 'examples/apparel/mens-short-sleeve-work-shirt.lunar', panel: 'front_left', edge: 'neckline', minNodes: 6 },
    { file: 'examples/leather/lunar-mini-satchel-220.lunar', panel: 'flap', edge: 'top', minNodes: 4 },
    { file: 'examples/leather/lunar-accordion-zip-bag.lunar', panel: 'front_wall', edge: 'top', minNodes: 4 },
  ];

  for (const c of cases) {
    const src = fs.readFileSync(path.resolve(process.cwd(), c.file), 'utf8');
    const runtime = createLunarRuntime({
      initialFiles: { '/src/project.lunar': src },
      autoCompile: false,
    });
    await runtime.ready;
    const before = await runtime.lunar.compileFromVfs('/src/project.lunar');
    assert.equal(before.ok, true);

    const contour = runtime.patternEditor!.getBaseContour(c.panel)!;
    assert.ok(contour, `${c.file}:${c.panel} should yield a valid draft contour`);
    assert.ok(contour.nodes.length >= c.minNodes);

    const seg = contour.segments.find((s) => s.id === c.edge)!;
    assert.ok(seg, `${c.file}:${c.panel} should include segment '${c.edge}'`);

    // Pull segment C1 handle outward by 22mm and verify clean compilation + SVG export
    const ov = setSegmentHandlePosition(
      contour,
      runtime.patternEditor!.getOverrides(),
      c.edge,
      'c1',
      seg.c1.x,
      seg.c1.y + 22,
      contour.symmetric,
    );
    runtime.patternEditor!.setOverrides(ov);
    const after = await runtime.lunar.compileFromVfs('/src/project.lunar');
    assert.equal(after.ok, true, `${c.file} should compile cleanly after curve draft edit`);
    assert.equal(await runtime.vfs.exists('/out/project.svg'), true);

    await runtime.dispose();
  }
});

test('Draft curve and dart edits propagate into exported SVG/DXF and are callable via plugin-dsh tools', async () => {
  const bodiceSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'examples/apparel/tailored-bodice-block.lunar'),
    'utf8',
  );
  const { buildLunarTools, GuardedProposalManager } = await import('@lunarstitch/plugin-dsh');
  const runtime = createLunarRuntime({
    initialFiles: { '/src/project.lunar': bodiceSrc },
    autoCompile: false,
  });
  await runtime.ready;
  await runtime.lunar.compileFromVfs('/src/project.lunar');

  const svgBefore = await runtime.vfs.readText('/out/project.svg');
  const dxfBefore = await runtime.vfs.readText('/out/project.dxf');

  const proposals = new GuardedProposalManager(runtime.ctx);
  const tools = buildLunarTools(runtime.ctx, proposals);
  const byName = new Map(tools.map((t) => [t.name, t]));
  assert.ok(byName.has('lunar_inspect_draft'));
  assert.ok(byName.has('lunar_edit_draft_curve'));
  assert.ok(byName.has('lunar_edit_draft_dart'));
  assert.ok(byName.has('lunar_reset_draft'));

  const inspectRes = (await byName.get('lunar_inspect_draft')!.execute({
    panel: 'front_bodice',
  })) as { contours: Record<string, { nodes: unknown[] }> };
  assert.equal(inspectRes.contours.front_bodice.nodes.length, 8);

  const curveRes = (await byName.get('lunar_edit_draft_curve')!.execute({
    panel: 'front_bodice',
    segmentId: 'neckline',
    slot: 'c1',
    dxMm: 0,
    dyMm: -40,
    mirror: true,
  })) as { ok: boolean };
  assert.equal(curveRes.ok, true);

  const dartRes = (await byName.get('lunar_edit_draft_dart')!.execute({
    panel: 'front_bodice',
    dartName: 'front_waist_left',
    dApexYMm: 18,
    widthMm: 32,
    mirror: true,
  })) as { ok: boolean };
  assert.equal(dartRes.ok, true);

  // Fabrication SVG & DXF outputs MUST reflect the sculpted curve & dart!
  const svgAfter = await runtime.vfs.readText('/out/project.svg');
  const dxfAfter = await runtime.vfs.readText('/out/project.dxf');
  assert.notEqual(svgAfter, svgBefore, 'Exported SVG should reflect Draft curve & dart edits');
  assert.notEqual(dxfAfter, dxfBefore, 'Exported DXF should reflect Draft curve & dart edits');

  const resetRes = (await byName.get('lunar_reset_draft')!.execute({})) as { ok: boolean };
  assert.equal(resetRes.ok, true);
  assert.equal(runtime.patternEditor!.hasOverrides(), false);

  await runtime.dispose();
});

test('plugin-pattern-editor supports semantic trouser/waistband/pocket contours and Mirror vs Split cross-panel editing', async () => {
  const trousersSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'examples/apparel/wide-leg-trousers.lunar'),
    'utf8',
  );
  const runtime = createLunarRuntime({
    initialFiles: { '/src/project.lunar': trousersSrc },
    autoCompile: false,
  });
  await runtime.ready;
  const baseRes = await runtime.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(baseRes.ok, true);

  const flBase = runtime.patternEditor!.getBaseContour('front_left')!;
  const frBase = runtime.patternEditor!.getBaseContour('front_right')!;
  const blBase = runtime.patternEditor!.getBaseContour('back_left')!;
  const brBase = runtime.patternEditor!.getBaseContour('back_right')!;
  const wbBase = runtime.patternEditor!.getBaseContour('waistband')!;
  const pktBase = runtime.patternEditor!.getBaseContour('hip_pocket')!;

  // 1. Semantic trouser, waistband, and pocket contours with exact cross-panel pairing
  assert.equal(flBase.nodes.length, 6);
  assert.equal(frBase.nodes.length, 6);
  assert.equal(flBase.mirrorPartnerPanel, 'front_right');
  assert.equal(frBase.mirrorPartnerPanel, 'front_left');
  assert.equal(blBase.mirrorPartnerPanel, 'back_right');
  assert.equal(brBase.mirrorPartnerPanel, 'back_left');
  assert.equal(wbBase.symmetric, true);
  assert.equal(wbBase.nodes.length, 7);
  assert.equal(pktBase.symmetric, true);
  assert.ok(pktBase.segments.some((s) => s.id === 'corner_bl') && pktBase.segments.some((s) => s.id === 'top'));

  // 2. Mirror ON: pulling front_left Hem Out outward (+25mm, +15mm) mirrors front_right Hem Out (-25mm, +15mm)
  const flHemOut = flBase.nodes.find((n) => n.label === 'Hem Out')!;
  assert.ok(flHemOut.crossMirrorNodeId, 'Hem Out should have a cross-panel mirror node id');
  const frHemOutMirrorId = flHemOut.crossMirrorNodeId!;
  const frHemOutBase = frBase.nodes.find((n) => n.id === frHemOutMirrorId)!;
  assert.equal(frHemOutBase.label, 'Hem Out');

  let ov = setAnchorNodePosition(
    flBase,
    runtime.patternEditor!.getOverrides(),
    flHemOut.id,
    flHemOut.baseX + 25,
    flHemOut.baseY + 15,
    true,
    frBase,
  );
  assert.equal(ov.panels.front_left.nodes[flHemOut.id].dx, 25);
  assert.equal(ov.panels.front_left.nodes[flHemOut.id].dy, 15);
  assert.equal(ov.panels.front_right.nodes[frHemOutMirrorId].dx, -25);
  assert.equal(ov.panels.front_right.nodes[frHemOutMirrorId].dy, 15);

  // Mirror ON Bézier curve sculpting on front_left outseam_lower mirrors front_right outseam_lower (c1 <-> c2 with -dx)
  const flOutLower = flBase.segments.find((s) => s.id === 'outseam_lower')!;
  assert.equal(flOutLower.crossMirrorSegmentId, 'outseam_lower');
  ov = setSegmentHandlePosition(
    flBase,
    ov,
    'outseam_lower',
    'c1',
    flOutLower.baseC1.x + 25 + 18,
    flOutLower.baseC1.y + 15,
    true,
    frBase,
  );
  assert.equal(ov.panels.front_left.segments.outseam_lower.dc1x, 18);
  assert.equal(ov.panels.front_right.segments.outseam_lower.dc2x, -18);

  runtime.patternEditor!.setOverrides(ov);
  const mirroredRes = await runtime.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(mirroredRes.ok, true);
  assert.ok(
    Math.abs(mirroredRes.ir!.panels.front_left.width - mirroredRes.ir!.panels.front_right.width) < 0.5,
    'Mirrored front_left and front_right widths should stay matched',
  );

  // 3. Split Mode (mirror=false): editing front_left Hem Out independently creates asymmetric leg without touching front_right!
  const splitOv = setAnchorNodePosition(
    flBase,
    runtime.patternEditor!.getOverrides(),
    flHemOut.id,
    flHemOut.baseX + 60,
    flHemOut.baseY + 40,
    false,
    frBase,
  );
  assert.equal(splitOv.panels.front_left.nodes[flHemOut.id].dx, 60);
  assert.equal(splitOv.panels.front_left.nodes[flHemOut.id].dy, 40);
  // front_right retains its prior (-25, +15) delta untouched!
  assert.equal(splitOv.panels.front_right.nodes[frHemOutMirrorId].dx, -25);
  assert.equal(splitOv.panels.front_right.nodes[frHemOutMirrorId].dy, 15);

  // 4. Pocket Draft edit keeps host `attach_guide` path synchronized cleanly
  const pktTopRight = pktBase.nodes.find((n) => n.label === 'Top Right')!;
  const pktOv = setAnchorNodePosition(
    pktBase,
    splitOv,
    pktTopRight.id,
    pktTopRight.baseX + 12,
    pktTopRight.baseY + 14,
    true,
  );
  runtime.patternEditor!.setOverrides(pktOv);
  const splitRes = await runtime.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(splitRes.ok, true);
  assert.ok(splitRes.ir!.panels.front_left.width > splitRes.ir!.panels.front_right.width + 20);
  assert.ok(splitRes.ir!.paths.__attach_host_hip_pocket_bottom_curve.points.length >= 4);

  await runtime.dispose();
});

