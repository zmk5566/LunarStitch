import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLunarTools, createLunarRuntime, GuardedProposalManager } from '@lunarstitch/plugin-dsh';
import {
  parseProjectBundle,
  serializeProjectBundle,
} from '../apps/studio/src/project-bundle.ts';
import { createEmptyDraftOverrides } from '@lunarstitch/plugin-pattern-editor';
import {
  applyHomography,
  computeAutoNestLayout,
  computeQuadArea,
  cornersNormToPx,
  createDefaultCalibration,
  createDefaultNestState,
  CUTTING_MAT_PRESETS,
  evaluateCalibration,
  homographyToCssMatrix3d,
  invertHomography,
  isConvexQuad,
  matRectCorners,
  parseProjectorCalibration,
  parseProjectorNestState,
  PROJECTOR_CALIBRATION_SCHEMA,
  PROJECTOR_NEST_SCHEMA,
  solveHomography,
  type Point2D,
  type QuadPoints,
} from '@lunarstitch/plugin-projector';
import fs from 'node:fs';
import path from 'node:path';

test('solveHomography + invertHomography round-trip accurately on scaled and strongly keystone-warped quads', () => {
  const src = matRectCorners(600, 450);

  // Case 1: Axis-aligned scaled & offset mat
  const dstRect: QuadPoints = [
    { x: 160, y: 90 },
    { x: 1360, y: 90 },
    { x: 1360, y: 990 },
    { x: 160, y: 990 },
  ];
  const hRect = solveHomography(src, dstRect);
  assert.ok(hRect, 'Expected valid homography for axis-aligned mat');
  const invRect = invertHomography(hRect);
  assert.ok(invRect, 'Expected valid inverse homography');

  const centerScreen = applyHomography(hRect, { x: 300, y: 225 });
  assert.ok(Math.abs(centerScreen.x - 760) < 1e-6);
  assert.ok(Math.abs(centerScreen.y - 540) < 1e-6);

  // Case 2: Strong ceiling/table tilt trapezoid (keystone perspective)
  const dstKeystone: QuadPoints = [
    { x: 240, y: 80 },
    { x: 1620, y: 135 },
    { x: 1790, y: 960 },
    { x: 110, y: 910 },
  ];
  const evalRes = evaluateCalibration(600, 450, dstKeystone);
  assert.equal(evalRes.quality.valid, true);
  assert.equal(evalRes.quality.isConvex, true);
  assert.ok(evalRes.quality.maxReprojErrorPx < 1e-6);
  assert.ok(evalRes.homography && evalRes.inverse && evalRes.cssMatrix3d);

  // Check arbitrary interior cutting-table millimeter points round-trip cleanly through H and H^-1
  const probePoints: Point2D[] = [
    { x: 0, y: 0 },
    { x: 600, y: 0 },
    { x: 600, y: 450 },
    { x: 0, y: 450 },
    { x: 100, y: 100 },
    { x: 312.5, y: 247.25 },
    { x: 540, y: 390 },
  ];
  for (const pt of probePoints) {
    const px = applyHomography(evalRes.homography, pt);
    const back = applyHomography(evalRes.inverse, px);
    assert.ok(
      Math.hypot(back.x - pt.x, back.y - pt.y) < 1e-5,
      `Round-trip error too large for (${pt.x}, ${pt.y}) -> (${back.x}, ${back.y})`,
    );
  }

  // Verify CSS matrix3d column-major entry layout matches H row-major entries
  const css = homographyToCssMatrix3d(evalRes.homography);
  assert.match(css, /^matrix3d\(/);
  const nums = css
    .slice('matrix3d('.length, -1)
    .split(',')
    .map((s) => Number(s.trim()));
  assert.equal(nums.length, 16);
  const [m00, m01, m02, m10, m11, m12, m20, m21, m22] = evalRes.homography;
  assert.ok(Math.abs(nums[0] - m00) < 1e-8);
  assert.ok(Math.abs(nums[1] - m10) < 1e-8);
  assert.equal(nums[2], 0);
  assert.ok(Math.abs(nums[3] - m20) < 1e-8);
  assert.ok(Math.abs(nums[4] - m01) < 1e-8);
  assert.ok(Math.abs(nums[5] - m11) < 1e-8);
  assert.ok(Math.abs(nums[7] - m21) < 1e-8);
  assert.equal(nums[10], 1);
  assert.ok(Math.abs(nums[12] - m02) < 1e-8);
  assert.ok(Math.abs(nums[13] - m12) < 1e-8);
  assert.ok(Math.abs(nums[15] - m22) < 1e-8);
});

test('isConvexQuad and evaluateCalibration reject bow-tie crossed, concave, and degenerate quads', () => {
  // Self-intersecting bow-tie quad
  const bowtie: QuadPoints = [
    { x: 100, y: 100 },
    { x: 800, y: 600 },
    { x: 800, y: 100 },
    { x: 100, y: 600 },
  ];
  assert.equal(isConvexQuad(bowtie), false);
  assert.equal(solveHomography(matRectCorners(600, 450), bowtie), null);
  assert.equal(evaluateCalibration(600, 450, bowtie).quality.valid, false);

  // Concave dart-shaped quad
  const concave: QuadPoints = [
    { x: 100, y: 100 },
    { x: 900, y: 100 },
    { x: 400, y: 300 },
    { x: 100, y: 900 },
  ];
  assert.equal(isConvexQuad(concave), false);
  assert.equal(evaluateCalibration(600, 450, concave).quality.isConvex, false);

  // Tiny degenerate quad (< 400 px^2)
  const tiny: QuadPoints = [
    { x: 100, y: 100 },
    { x: 105, y: 100 },
    { x: 105, y: 105 },
    { x: 100, y: 105 },
  ];
  assert.equal(computeQuadArea(tiny), 25);
  assert.equal(evaluateCalibration(600, 450, tiny).quality.valid, false);
});

test('computeAutoNestLayout and calibration/nest JSON parsers preserve safe bounds', () => {
  assert.ok(CUTTING_MAT_PRESETS.some((p) => p.id === 'a1-metric'));
  assert.ok(CUTTING_MAT_PRESETS.some((p) => p.id === 'a4-desk'));

  const layout = computeAutoNestLayout(
    [
      { panelName: 'front', widthMm: 220, heightMm: 180 },
      { panelName: 'back', widthMm: 220, heightMm: 180 },
      { panelName: 'gusset', widthMm: 520, heightMm: 75 },
      { panelName: 'flap', widthMm: 210, heightMm: 140 },
    ],
    900,
    600,
  );
  assert.equal(Object.keys(layout).length, 4);
  for (const placement of Object.values(layout)) {
    assert.ok(Number.isFinite(placement.xMm) && placement.xMm > 0);
    assert.ok(Number.isFinite(placement.yMm) && placement.yMm > 0);
    assert.equal(placement.rotationDeg, 0);
    assert.equal(placement.hidden, false);
  }

  // Round-trip calibration & fallback on bad JSON
  const cal = createDefaultCalibration('a1-metric');
  cal.cornersNorm[0] = { x: 0.18, y: 0.15 };
  cal.calibratedViewport = { width: 1920, height: 1080 };
  const parsedCal = parseProjectorCalibration(JSON.stringify(cal));
  assert.equal(parsedCal.schemaVersion, PROJECTOR_CALIBRATION_SCHEMA);
  assert.equal(parsedCal.matWidthMm, 900);
  assert.equal(parsedCal.cornersNorm[0].x, 0.18);
  assert.equal(parsedCal.calibratedViewport?.width, 1920);
  assert.equal(parseProjectorCalibration('{bad').presetId, 'a2-metric');

  const pxCorners = cornersNormToPx(parsedCal.cornersNorm, 1920, 1080);
  assert.equal(pxCorners[0].x, 0.18 * 1920);

  // Round-trip nest state with scars & fallback on bad JSON
  const nest = createDefaultNestState();
  nest.theme = 'blueprint-cyan';
  nest.lineWidthPx = 3.5;
  nest.scars.push({ id: 'scar_1', xMm: 200, yMm: 140, radiusMm: 35, label: 'Hide Scar 1' });
  const parsedNest = parseProjectorNestState(JSON.stringify(nest));
  assert.equal(parsedNest.schemaVersion, PROJECTOR_NEST_SCHEMA);
  assert.equal(parsedNest.theme, 'blueprint-cyan');
  assert.equal(parsedNest.lineWidthPx, 3.5);
  assert.equal(parsedNest.scars.length, 1);
  assert.equal(parseProjectorNestState('not-json').theme, 'dark-fabric');
});

test('ProjectorService mounts /projector/** in VFS, tracks scars & calibration, and hot-unloads cleanly', async () => {
  const satchelSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'examples/leather/lunar-mini-satchel-220.lunar'),
    'utf8',
  );
  const runtime = createLunarRuntime({
    initialFiles: { '/src/project.lunar': satchelSrc },
    autoCompile: false,
  });
  await runtime.ready;

  assert.ok(runtime.projector, 'Projector plugin should be mounted by default');
  assert.equal(await runtime.vfs.exists('/projector/calibration.json'), true);
  assert.equal(await runtime.vfs.exists('/projector/nest.json'), true);
  assert.equal(await runtime.vfs.exists('/projector/homography.json'), true);

  const compiled = await runtime.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(compiled.ok, true);
  assert.ok(compiled.ir);

  // Convert compiled leather satchel panel extents into physical millimeter sizes for auto-nesting
  const piecesMm = Object.entries(compiled.ir.panels).map(([panelName, panel]) => ({
    panelName,
    widthMm: Math.max(20, (panel.width ?? 0.12) * 1000),
    heightMm: Math.max(20, (panel.height ?? 0.12) * 1000),
  }));
  assert.ok(piecesMm.length >= 4, 'Expected leather satchel panels in compiled IR');
  assert.equal(await runtime.vfs.exists('/out/project.svg'), true, 'Expected SVG export alongside projector service');

  // Exercise ProjectorService nesting & scar marker CRUD
  const autoNested = runtime.projector.resetNestForPieces(piecesMm);
  assert.equal(Object.keys(autoNested.pieces).length, piecesMm.length);

  const scar = runtime.projector.addScarMarker(180, 145, 32, 'Brand Mark');
  runtime.projector.updateScarMarker(scar.id, { radiusMm: 44 });
  const nestJson = JSON.parse(await runtime.vfs.readText('/projector/nest.json')) as {
    scars: Array<{ id: string; radiusMm: number }>;
  };
  assert.equal(nestJson.scars.length, 1);
  assert.equal(nestJson.scars[0].radiusMm, 44);

  const homoJson = JSON.parse(await runtime.vfs.readText('/projector/homography.json')) as {
    valid: boolean;
    cssMatrix3d: string;
  };
  assert.equal(homoJson.valid, true);
  assert.match(homoJson.cssMatrix3d, /^matrix3d\(/);

  runtime.projector.removeScarMarker(scar.id);
  assert.equal(runtime.projector.getNestState().scars.length, 0);

  // Hot-unload projector plugin -> /projector virtual mount disappears cleanly
  await runtime.togglePlugin('projector', false);
  assert.equal(runtime.projector, undefined);
  assert.equal(await runtime.vfs.exists('/projector/calibration.json'), false);

  // Re-enable projector plugin cleanly
  await runtime.togglePlugin('projector', true);
  assert.ok(runtime.projector);
  assert.equal(await runtime.vfs.exists('/projector/calibration.json'), true);

  await runtime.dispose();
});

test('DSH-native projector tools inspect, configure, arrange pieces, manage scars, and round-trip in .lunarproj bundles', async () => {
  const satchelSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'examples/leather/lunar-mini-satchel-220.lunar'),
    'utf8',
  );
  const runtime = createLunarRuntime({
    initialFiles: { '/src/project.lunar': satchelSrc },
    autoCompile: false,
  });
  await runtime.ready;
  await runtime.lunar.compileFromVfs('/src/project.lunar');

  const proposals = new GuardedProposalManager(runtime.ctx);
  const tools = new Map(buildLunarTools(runtime.ctx, proposals).map((t) => [t.name, t]));
  assert.ok(tools.has('lunar_inspect_projector'));
  assert.ok(tools.has('lunar_configure_projector'));
  assert.ok(tools.has('lunar_arrange_projector_piece'));
  assert.ok(tools.has('lunar_manage_projector_scars'));

  // 1. Configure mat to A1 + blueprint + 3.4px + hide SEW_LINE + solo focusPiece & pan
  await tools.get('lunar_configure_projector')!.execute({
    presetId: 'a1-metric',
    theme: 'blueprint-cyan',
    lineWidthPx: 3.4,
    focusPiece: 'flap',
    panXMm: 80,
    panYMm: -20,
    layerToggles: { SEW_LINE: false, PUNCH: true },
  });
  const stepped = (await tools.get('lunar_configure_projector')!.execute({
    stepPiece: 'next',
  })) as { nest: { focusedPanel: string | null; panXMm: number } };
  assert.notEqual(stepped.nest.focusedPanel, 'flap');
  assert.equal(stepped.nest.panXMm, 0);
  await tools.get('lunar_configure_projector')!.execute({ focusPiece: 'all' });

  // 2. Auto-nest and move `flap` directly onto (200, 180)
  await tools.get('lunar_arrange_projector_piece')!.execute({ autoNest: true });
  await tools.get('lunar_arrange_projector_piece')!.execute({
    panel: 'flap',
    xMm: 200,
    yMm: 180,
    rotationDeg: 90,
    mirrorX: true,
  });

  // 3. Drop a leather scar right on (205, 185) and verify inspect reports overlap!
  const scarRes = (await tools.get('lunar_manage_projector_scars')!.execute({
    op: 'add',
    xMm: 205,
    yMm: 185,
    radiusMm: 35,
    label: 'Brand Mark',
  })) as { ok: boolean; scar: { id: string } };
  assert.equal(scarRes.ok, true);

  const inspected = (await tools.get('lunar_inspect_projector')!.execute({})) as {
    calibration: { presetId: string; matWidthMm: number; valid: boolean };
    display: { theme: string; lineWidthPx: number; visibleLayers: Record<string, boolean> };
    scars: Array<{ id: string; label?: string }>;
    pieces: Array<{ panelName: string; overlappingScars: string[] }>;
  };
  assert.equal(inspected.calibration.presetId, 'a1-metric');
  assert.equal(inspected.calibration.matWidthMm, 900);
  assert.equal(inspected.calibration.valid, true);
  assert.equal(inspected.display.theme, 'blueprint-cyan');
  assert.equal(inspected.display.lineWidthPx, 3.4);
  assert.equal(inspected.display.visibleLayers.SEW_LINE, false);
  assert.equal(inspected.scars.length, 1);
  const flapInfo = inspected.pieces.find((p) => p.panelName === 'flap');
  assert.ok(flapInfo && flapInfo.overlappingScars.includes(scarRes.scar.id));

  // 4. Verify projectorNest round-trips cleanly inside .lunarproj project bundles
  const nestSnapshot = runtime.projector!.getNestState();
  const bundleJson = serializeProjectBundle({
    exampleId: 'lunar-mini-satchel-220',
    projectLabel: 'Satchel with Scar Map',
    source: satchelSrc,
    mannequinPreset: null,
    mannequinMeasurements: {},
    armDisplayMode: 'off',
    patternDraftOverrides: createEmptyDraftOverrides(),
    projectorNest: nestSnapshot,
  });
  const parsed = parseProjectBundle(bundleJson);
  assert.equal(parsed.projectorNest?.theme, 'blueprint-cyan');
  assert.equal(parsed.projectorNest?.pieces.flap?.rotationDeg, 90);
  assert.equal(parsed.projectorNest?.pieces.flap?.mirrorX, true);
  assert.equal(parsed.projectorNest?.scars.length, 1);

  await runtime.dispose();
});
