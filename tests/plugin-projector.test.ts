import test from 'node:test';
import assert from 'node:assert/strict';
import { createLunarRuntime } from '@lunarstitch/plugin-dsh';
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
