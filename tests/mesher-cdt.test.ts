import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { createLunarRuntime } from '@lunarstitch/plugin-dsh';
import { pointInSimplePolygon } from '@lunarstitch/plugin-mesher';

const APPAREL_DIR = resolve(import.meta.dirname, '../examples/apparel');
const LEATHER_DIR = resolve(import.meta.dirname, '../examples/leather');

test('plugin-mesher produces isotropic 2D CDT with physical dart V-slits, hinges, seam bindings, and /mesher VFS mount', async () => {
  const source = await readFile(resolve(APPAREL_DIR, 'tailored-bodice-block.lunar'), 'utf8');
  const rt = createLunarRuntime({
    initialFiles: { '/src/project.lunar': source },
    autoCompile: false,
  });
  await rt.ready;

  const res = await rt.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(res.ok, true);
  assert.ok(rt.mesher);

  const meshes = rt.mesher.getActiveMeshes();
  assert.equal(Object.keys(meshes).length, 2);

  for (const [panelName, mesh] of Object.entries(meshes)) {
    assert.equal(mesh.mesherId, 'cdt-2d');
    assert.ok(mesh.quality.triangleCount > 400, `${panelName} tri count`);
    assert.ok(mesh.quality.minAngleDeg >= 18, `${panelName} min angle ${mesh.quality.minAngleDeg}`);
    assert.ok(mesh.quality.maxAspectRatio < 3.0, `${panelName} max aspect ${mesh.quality.maxAspectRatio}`);
    assert.ok(mesh.hinges.length > 500, `${panelName} dihedral hinges`);
    assert.equal(mesh.dartSlits.length, 2, `${panelName} should cut 2 waist dart slits`);

    for (const slit of mesh.dartSlits) {
      assert.equal(slit.leftLegVertices.length, slit.rightLegVertices.length);
      assert.ok(slit.leftLegVertices.length >= 2);
      // Verify the V-wedge interior is genuinely empty (no triangle centroid inside the dart wedge)
      const apex = {
        x: mesh.panelCoordsMm[slit.apexVertex * 2],
        y: mesh.panelCoordsMm[slit.apexVertex * 2 + 1],
      };
      const leftMouth = slit.leftLegVertices[slit.leftLegVertices.length - 1];
      const rightMouth = slit.rightLegVertices[slit.rightLegVertices.length - 1];
      const dartTri = [
        apex,
        { x: mesh.panelCoordsMm[leftMouth * 2], y: mesh.panelCoordsMm[leftMouth * 2 + 1] },
        { x: mesh.panelCoordsMm[rightMouth * 2], y: mesh.panelCoordsMm[rightMouth * 2 + 1] },
      ];
      for (let t = 0; t < mesh.indices.length; t += 3) {
        const i0 = mesh.indices[t];
        const i1 = mesh.indices[t + 1];
        const i2 = mesh.indices[t + 2];
        const cx =
          (mesh.panelCoordsMm[i0 * 2] + mesh.panelCoordsMm[i1 * 2] + mesh.panelCoordsMm[i2 * 2]) / 3;
        const cy =
          (mesh.panelCoordsMm[i0 * 2 + 1] +
            mesh.panelCoordsMm[i1 * 2 + 1] +
            mesh.panelCoordsMm[i2 * 2 + 1]) /
          3;
        assert.equal(
          pointInSimplePolygon({ x: cx, y: cy }, dartTri),
          false,
          `${panelName} has triangle inside cut-open dart '${slit.dartName}'`,
        );
      }
    }

    assert.ok(mesh.seamChains.length >= 2);
    for (const chain of mesh.seamChains) {
      assert.ok(chain.samples.length >= 5);
      for (const sample of chain.samples) {
        const sum = sample.barycentric[0] + sample.barycentric[1] + sample.barycentric[2];
        assert.ok(Math.abs(sum - 1) < 1e-3);
      }
    }
  }

  // VFS /mesher mount exposes quality & panel summaries
  const qualityJson = await rt.vfs.readJson<{
    mesherId: string;
    totalDartSlits: number;
    totalTriangles: number;
  }>('/mesher/quality.json');
  assert.equal(qualityJson.mesherId, 'cdt-2d');
  assert.equal(qualityJson.totalDartSlits, 4);
  assert.ok(qualityJson.totalTriangles > 1000);

  // Embedded 3D wrap remains collision-free and lowers pre-wrap peak strain
  const coll = rt.mannequin?.getCollisionAudit();
  assert.equal(coll?.collisionFree, true);
  const strain = rt.mannequin?.getStrainAudit();
  assert.ok(strain && strain.globalMaxStretch < 3.2);

  await rt.dispose();
});

test('plugin-mesher handles curved skirt waist darts, leather straps, and hot-unloads cleanly', async () => {
  const skirtSource = await readFile(resolve(APPAREL_DIR, 'a-line-skirt.lunar'), 'utf8');
  const rt = createLunarRuntime({
    initialFiles: { '/src/project.lunar': skirtSource },
    autoCompile: false,
  });
  await rt.ready;

  const skirtRes = await rt.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(skirtRes.ok, true);
  assert.equal(rt.mesher?.getQualityAudit()?.totalDartSlits, 2);
  assert.equal(rt.mannequin?.getCollisionAudit()?.collisionFree, true);
  assert.ok((rt.mannequin?.getStrainAudit()?.globalMaxStretch ?? 99) < 2.2);

  // Leather multi-panel bag including narrow strap
  const satchelSource = await readFile(resolve(LEATHER_DIR, 'lunar-mini-satchel-220.lunar'), 'utf8');
  await rt.vfs.writeText('/src/project.lunar', satchelSource);
  const satchelRes = await rt.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(satchelRes.ok, true);
  const satchelQuality = rt.mesher?.getQualityAudit();
  assert.ok(satchelQuality && satchelQuality.panels.length === 6);
  for (const pq of satchelQuality.panels) {
    assert.ok(pq.triangleCount >= 30, `leather panel ${pq.panelName} tri count`);
    assert.ok(pq.hingeCount >= 30, `leather panel ${pq.panelName} hinge count`);
  }

  // Hot-unload plugin-mesher via Cordis: /mesher unmounts and mannequin falls back to scanline
  await rt.togglePlugin('mesher', false);
  assert.equal(rt.lunar.getMesher(), undefined);
  assert.equal(await rt.vfs.exists('/mesher/quality.json'), false);
  const fallbackMeshes = rt.mannequin?.getPanelMeshes() ?? [];
  assert.ok(fallbackMeshes.length === 6);
  assert.equal(fallbackMeshes[0].mesherId, 'scanline-fallback');

  // Hot-reload plugin-mesher: /mesher and cdt-2d immediately return
  await rt.togglePlugin('mesher', true);
  assert.equal(rt.lunar.getMesher()?.id, 'cdt-2d');
  assert.equal(await rt.vfs.exists('/mesher/quality.json'), true);
  assert.equal(rt.mannequin?.getPanelMeshes()[0].mesherId, 'cdt-2d');

  await rt.dispose();
});
