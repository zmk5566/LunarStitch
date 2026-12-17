import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { createLunarRuntime } from '@lunarstitch/plugin-dsh';
import {
  evaluateMannequinSdf,
  evaluateSupportFormSdf,
  parseStlForm,
} from '@lunarstitch/plugin-mannequin';

const APPAREL_DIR = resolve(import.meta.dirname, '../examples/apparel');
const LEATHER_DIR = resolve(import.meta.dirname, '../examples/leather');

function makeAsciiCubeStl(sizeMm: number): Uint8Array {
  const s = sizeMm;
  const faces: Array<[[number, number, number], [number, number, number], [number, number, number]]> = [
    [[0, 0, s], [s, 0, s], [s, s, s]],
    [[0, 0, s], [s, s, s], [0, s, s]],
    [[s, 0, 0], [0, 0, 0], [0, s, 0]],
    [[s, 0, 0], [0, s, 0], [s, s, 0]],
    [[s, 0, s], [s, 0, 0], [s, s, 0]],
    [[s, 0, s], [s, s, 0], [s, s, s]],
    [[0, 0, 0], [0, 0, s], [0, s, s]],
    [[0, 0, 0], [0, s, s], [0, s, 0]],
    [[0, s, s], [s, s, s], [s, s, 0]],
    [[0, s, s], [s, s, 0], [0, s, 0]],
    [[0, 0, 0], [s, 0, 0], [s, 0, s]],
    [[0, 0, 0], [s, 0, s], [0, 0, s]],
  ];
  const lines = ['solid cube'];
  for (const [a, b, c] of faces) {
    lines.push('  facet normal 0 0 0');
    lines.push('    outer loop');
    lines.push(`      vertex ${a[0]} ${a[1]} ${a[2]}`);
    lines.push(`      vertex ${b[0]} ${b[1]} ${b[2]}`);
    lines.push(`      vertex ${c[0]} ${c[1]} ${c[2]}`);
    lines.push('    endloop');
    lines.push('  endfacet');
  }
  lines.push('endsolid cube\n');
  return new TextEncoder().encode(lines.join('\n'));
}

function makeBinaryTriangleStl(): Uint8Array {
  const buf = new ArrayBuffer(84 + 50);
  const view = new DataView(buf);
  view.setUint32(80, 1, true);
  const verts = [0, 0, 0, 100, 0, 0, 0, 100, 0];
  for (let i = 0; i < 9; i += 1) {
    view.setFloat32(84 + 12 + i * 4, verts[i], true);
  }
  return new Uint8Array(buf);
}

test('analytical mannequin SDF, SolverIR, and SeamAudit validate on tailored bodice', async () => {
  const source = await readFile(resolve(APPAREL_DIR, 'tailored-bodice-block.lunar'), 'utf8');
  const rt = createLunarRuntime({
    initialFiles: { '/src/project.lunar': source },
    autoCompile: false,
  });
  await rt.ready;
  const res = await rt.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(res.ok, true);

  const mannequin = rt.mannequin!.getPrimaryMannequin()!;
  const cfBust = mannequin.landmarks.cf_bust.position;

  // Interior center point -> negative signed distance
  const inside = evaluateMannequinSdf(mannequin, 0, cfBust.y, 0);
  assert.ok(inside.distanceM < -0.05, `expected interior < -50mm, got ${inside.distanceM}`);

  // Surface landmark -> near zero distance & +Z outward normal
  const onSurface = evaluateMannequinSdf(mannequin, cfBust.x, cfBust.y, cfBust.z);
  assert.ok(Math.abs(onSurface.distanceM) < 0.004, `expected near-zero surface SDF, got ${onSurface.distanceM}`);
  assert.ok(onSurface.normal[2] > 0.85, `expected +Z outward normal at cf_bust, got ${onSurface.normal}`);

  // Exterior point 50mm in front of bust -> +50mm signed distance
  const outside = evaluateMannequinSdf(mannequin, cfBust.x, cfBust.y, cfBust.z + 0.05);
  assert.ok(
    Math.abs(outside.distanceM - 0.05) < 0.008,
    `expected ~50mm exterior SDF, got ${(outside.distanceM * 1000).toFixed(2)}mm`,
  );

  // Canonical SolverIR & SeamAudit mounted in VFS
  const solverIr = await rt.vfs.readJson<{
    schemaVersion: string;
    totalDartSlits: number;
    totalHinges: number;
    totalSeamZippers: number;
    arrangementMode: string;
  }>('/scene/solver-ir.json');
  assert.equal(solverIr.schemaVersion, 'lunarstitch.solver-ir/1');
  assert.equal(solverIr.arrangementMode, 'mannequin-wrap');
  assert.equal(solverIr.totalDartSlits, 4);
  assert.ok(solverIr.totalHinges > 2000);
  assert.equal(solverIr.totalSeamZippers, 4);

  const seamAudit = await rt.vfs.readJson<{
    totalSeams: number;
    globalMeanGapMm: number;
  }>('/scene/seam-audit.json');
  assert.equal(seamAudit.totalSeams, 4);
  assert.ok(seamAudit.globalMeanGapMm >= 0 && seamAudit.globalMeanGapMm < 80);

  await rt.dispose();
});

test('generic SeamGraphFoldStrategy folds all 5 leather bags into isometric 3D with optional payload & STL support forms', async () => {
  const cases = [
    'macbook-13-sleeve.lunar',
    'tapered-tote-bag.lunar',
    'draped-tote-bag.lunar',
    'lunar-courier-13.lunar',
    'lunar-mini-satchel-220.lunar',
  ];

  for (const file of cases) {
    const source = await readFile(resolve(LEATHER_DIR, file), 'utf8');
    const rt = createLunarRuntime({
      initialFiles: { '/src/project.lunar': source },
      autoCompile: false,
    });
    await rt.ready;
    const res = await rt.lunar.compileFromVfs('/src/project.lunar');
    assert.equal(res.ok, true, `${file} failed`);

    assert.equal(rt.mannequin!.getArrangementMode(), 'seam-graph-fold', `${file} should fold in 3D`);
    const meshes = rt.mannequin!.getPanelMeshes();
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const pm of meshes) {
      for (let i = 0; i < pm.positions.length; i += 3) {
        if (pm.positions[i + 1] < minY) minY = pm.positions[i + 1];
        if (pm.positions[i + 1] > maxY) maxY = pm.positions[i + 1];
        if (pm.positions[i + 2] < minZ) minZ = pm.positions[i + 2];
        if (pm.positions[i + 2] > maxZ) maxZ = pm.positions[i + 2];
      }
    }
    assert.ok(maxY - minY > 0.14, `${file} 3D height too flat: ${maxY - minY}`);
    assert.ok(maxZ - minZ > 0.015, `${file} 3D depth too flat: ${maxZ - minZ}`);

    // Stage A folded leather panels should remain near-isometric (~1.00x)
    const strain = rt.mannequin!.getStrainAudit()!;
    assert.ok(
      strain.globalMeanStretch < 1.08,
      `${file} folded mean stretch too high: ${strain.globalMeanStretch}`,
    );

    const solverIr = await rt.vfs.readJson<{ totalSeamZippers: number; arrangementMode: string }>(
      '/scene/solver-ir.json',
    );
    assert.equal(solverIr.arrangementMode, 'seam-graph-fold');
    assert.ok(solverIr.totalSeamZippers >= 1);

    if (file === 'macbook-13-sleeve.lunar') {
      // Sleeve ships with parametric MacBook 13 payload form -> Collision: 0 against rounded-box SDF
      const forms = rt.mannequin!.getActiveSupportForms();
      assert.equal(forms.length, 1);
      assert.equal(forms[0].name, 'macbook_13');
      const coll = rt.mannequin!.getCollisionAudit()!;
      assert.equal(coll.collisionFree, true);
      assert.ok(coll.minClearanceMm > 0);

      // Removing payload works cleanly
      rt.mannequin!.setSupportFormsEnabled(false);
      assert.equal(rt.mannequin!.getActiveSupportForms().length, 0);

      // Switching to flat sheet works cleanly
      rt.mannequin!.setBagArrangement('flat');
      assert.equal(rt.mannequin!.getArrangementMode(), 'flat-sheet');
    }

    await rt.dispose();
  }

  // Verify ASCII & Binary STL parsers and STL SDF query
  const asciiCube = parseStlForm(makeAsciiCubeStl(80), { name: 'test_cube', baseY: 0.01 });
  assert.equal(asciiCube.kind, 'stl_mesh');
  assert.equal(asciiCube.dimensionsMm.width, 80);
  const cubeInside = evaluateSupportFormSdf(asciiCube, 0, 0.05, 0);
  assert.ok(cubeInside.distanceM < 0, `expected inside STL cube < 0, got ${cubeInside.distanceM}`);
  const cubeOutside = evaluateSupportFormSdf(asciiCube, 0.1, 0.05, 0);
  assert.ok(cubeOutside.distanceM > 0.05, `expected outside STL cube > 50mm, got ${cubeOutside.distanceM}`);

  const binTri = parseStlForm(makeBinaryTriangleStl(), { name: 'bin_tri' });
  assert.equal(binTri.collider.kind, 'stl-mesh');
  assert.equal(binTri.collider.triangleCount, 1);
});
