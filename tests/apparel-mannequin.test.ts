import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { buildPhysicalMaterialUvs, resolvePanelAppearance } from '@lunarstitch/core';
import { createLunarRuntime } from '@lunarstitch/plugin-dsh';
import {
  map2dAuthoredPointToLinkedSurface,
  map3dTriangleHitToLinkedSurface,
} from '../apps/studio/src/surface-correspondence.ts';

const APPAREL_DIR = resolve(import.meta.dirname, '../examples/apparel');

test('plugin-apparel + plugin-mannequin compile tailored bodice with curved slopers, darts, notches, and 3D wrap', async () => {
  const source = await readFile(resolve(APPAREL_DIR, 'tailored-bodice-block.lunar'), 'utf8');
  // Explicitly verify apparel works even with plugin-leather DISABLED!
  const rt = createLunarRuntime({
    initialFiles: { '/src/project.lunar': source },
    autoCompile: false,
    plugins: { leather: false, apparel: true, mannequin: true, fabrication: true, physics: true },
  });
  await rt.ready;

  const res = await rt.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(res.ok, true, `bodice failed: ${JSON.stringify(res.diagnostics)}`);
  assert.ok(res.ir);
  assert.equal(res.ir.bom.holesTotal, 0);
  assert.ok(res.ir.project.domains.includes('apparel'));
  assert.ok(res.ir.project.domains.includes('mannequin'));

  // Panels carry both outer cut outline and inner sewOutline (seam allowance)
  const front = res.ir.panels.front_bodice;
  assert.ok(front.sewOutline && front.sewOutline.length > 20);
  assert.ok(front.outline.length > 20);
  assert.equal(front.seamAllowanceMm, 12);

  // Parametric mannequin mesh, landmarks, and collider proxy
  const mannequin = rt.mannequin?.getPrimaryMannequin();
  assert.ok(mannequin);
  assert.equal(mannequin.measurementsMm.bust, 900);
  assert.ok(mannequin.mesh.positions.length > 3000);
  assert.ok(mannequin.landmarks.cf_bust);
  assert.ok(mannequin.landmarks.cf_waist);
  assert.ok(mannequin.colliderProxy.slices.length > 20);

  // 3D curved wrap panel meshes around mannequin — mathematically collision-free!
  const meshes = rt.mannequin?.getPanelMeshes() ?? [];
  assert.equal(meshes.length, 2);
  assert.ok(meshes[0].indices.length > 100);
  for (const pm of meshes) {
    assert.equal(pm.panelCoordsMm.length, (pm.positions.length / 3) * 2);
  }

  const audit = rt.mannequin?.getCollisionAudit();
  assert.ok(audit);
  assert.equal(audit.collisionFree, true, `bodice collision audit failed: ${JSON.stringify(audit)}`);
  assert.equal(audit.totalPenetratingVertices, 0);
  assert.equal(audit.totalIntersectingTriangles, 0);
  assert.ok(audit.minClearanceMm > 0);

  const vfsAudit = await rt.vfs.readJson<{ collisionFree: boolean }>('/scene/collision-audit.json');
  assert.equal(vfsAudit.collisionFree, true);

  // Strain & Fit Audits in VFS + regression guard on kinematic pre-wrap distortion
  const strainAudit = await rt.vfs.readJson<{
    mode: string;
    globalMaxStretch: number;
    globalMeanStretch: number;
    panels: Array<{
      panelName: string;
      maxPrincipalStretch: number;
      p95PrincipalStretch: number;
    }>;
  }>('/scene/strain-audit.json');
  assert.equal(strainAudit.mode, 'pre-wrap-non-physical');
  assert.equal(strainAudit.panels.length, 2);
  assert.ok(
    strainAudit.globalMaxStretch < 5.5,
    `expected smooth pre-wrap max stretch < 5.5x, got ${strainAudit.globalMaxStretch}x`,
  );
  for (const p of strainAudit.panels) {
    assert.ok(
      p.p95PrincipalStretch < 2.2,
      `expected ${p.panelName} p95 stretch < 2.2x, got ${p.p95PrincipalStretch}x`,
    );
  }
  assert.ok(strainAudit.globalMeanStretch > 0.9 && strainAudit.globalMeanStretch < 1.35);

  const fitAudit = await rt.vfs.readJson<{
    measurements: Array<{
      zone: string;
      dartIntakeMm: number;
      easeMm: number;
      status: string;
    }>;
  }>('/scene/fit-audit.json');
  const bustFit = fitAudit.measurements.find((m) => m.zone === 'bust');
  const waistFit = fitAudit.measurements.find((m) => m.zone === 'waist');
  assert.ok(bustFit && waistFit);
  assert.equal(bustFit.easeMm, 36);
  assert.equal(waistFit.dartIntakeMm, 92);
  assert.equal(waistFit.easeMm, 26);
  assert.equal(waistFit.status, 'positive-ease');

  // 3D <-> Material correspondence & physical-mm UV grain rotation
  const appearance = resolvePanelAppearance(res.ir, 'front_bodice');
  assert.equal(appearance.material, 'linen_shell');
  assert.equal(appearance.surface?.ref, 'procedural.linen-weave@1');
  const uv0 = buildPhysicalMaterialUvs([24, 0, 0, 24], {
    grainAngleRad: 0,
    textureScaleMm: 24,
  });
  const uv90 = buildPhysicalMaterialUvs([24, 0, 0, 24], {
    grainAngleRad: Math.PI / 2,
    textureScaleMm: 24,
  });
  assert.ok(Math.abs(uv0[0] - 1) < 1e-6 && Math.abs(uv0[1]) < 1e-6);
  assert.ok(Math.abs(uv90[0]) < 1e-6 && Math.abs(uv90[1] - -1) < 1e-6);
  assert.ok(Math.abs(uv90[2] - 1) < 1e-6 && Math.abs(uv90[3]) < 1e-6);

  // Bidirectional 3D <-> 2D point-to-point hover correspondence round-trip (< 0.1 mm)
  const frontMesh = meshes.find((m) => m.panelName === 'front_bodice')!;
  const strainFields = rt.mannequin!.getStrainFields();
  const triIdx = Math.floor(frontMesh.indices.length / 6) * 3;
  const i0 = frontMesh.indices[triIdx];
  const i1 = frontMesh.indices[triIdx + 1];
  const i2 = frontMesh.indices[triIdx + 2];
  const centroid3d: [number, number, number] = [
    (frontMesh.positions[i0 * 3] + frontMesh.positions[i1 * 3] + frontMesh.positions[i2 * 3]) / 3,
    (frontMesh.positions[i0 * 3 + 1] +
      frontMesh.positions[i1 * 3 + 1] +
      frontMesh.positions[i2 * 3 + 1]) /
      3,
    (frontMesh.positions[i0 * 3 + 2] +
      frontMesh.positions[i1 * 3 + 2] +
      frontMesh.positions[i2 * 3 + 2]) /
      3,
  ];
  const from3d = map3dTriangleHitToLinkedSurface(
    res.ir,
    frontMesh,
    [i0, i1, i2],
    centroid3d,
    strainFields.front_bodice,
  );
  assert.ok(from3d);
  assert.equal(from3d.panelName, 'front_bodice');
  assert.equal(from3d.materialName, 'linen_shell');
  assert.ok(from3d.stretchMax > 0.5);

  const backTo3d = map2dAuthoredPointToLinkedSurface(
    res.ir,
    meshes,
    strainFields,
    from3d.authoredXMm,
    from3d.authoredYMm,
    'front_bodice',
  );
  assert.ok(backTo3d);
  assert.equal(backTo3d.panelName, 'front_bodice');
  const dist3dMm =
    Math.hypot(
      backTo3d.worldPos[0] - centroid3d[0],
      backTo3d.worldPos[1] - centroid3d[1],
      backTo3d.worldPos[2] - centroid3d[2],
    ) * 1000;
  assert.ok(dist3dMm < 0.1, `expected 3D<->2D round-trip error < 0.1mm, got ${dist3dMm}mm`);

  // Virtual `/scene` & `/out` VFS views
  const landmarks = await rt.vfs.readJson<Record<string, unknown>>(
    '/scene/mannequins/dress_form.landmarks.json',
  );
  assert.ok('cf_neck' in landmarks);
  assert.ok('shoulder_l' in landmarks);

  const svg = await rt.vfs.readText('/out/project.svg');
  assert.match(svg, /id="CUT"/);
  assert.match(svg, /id="SEW_LINE"/);
  assert.match(svg, /id="DART"/);
  assert.match(svg, /id="NOTCH"/);
  assert.match(svg, /id="GRAINLINE"/);
  assert.doesNotMatch(svg, /id="PUNCH"/);

  await rt.dispose();
});

test('plugin-apparel + plugin-mannequin compile A-line skirt and support external VFS mannequin GLB references', async () => {
  const source = await readFile(resolve(APPAREL_DIR, 'a-line-skirt.lunar'), 'utf8');
  const rt = createLunarRuntime({
    initialFiles: {
      '/src/project.lunar': source.replace(
        'hip = hip_circ;',
        'hip = hip_circ;\n    source = "/assets/mannequins/custom-smpl.glb";\n    landmarks = "/assets/mannequins/custom-smpl.landmarks.json";',
      ),
    },
    autoCompile: false,
  });
  await rt.ready;

  const res = await rt.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(res.ok, true, `skirt failed: ${JSON.stringify(res.diagnostics)}`);
  const form = rt.mannequin?.getPrimaryMannequin();
  assert.ok(form);
  assert.equal(form.sourceMode, 'external-vfs');
  assert.equal(form.externalAsset?.vfsPath, '/assets/mannequins/custom-smpl.glb');
  assert.equal(form.externalAsset?.format, 'glb');

  const skirtAudit = rt.mannequin?.getCollisionAudit();
  assert.ok(skirtAudit);
  assert.equal(skirtAudit.collisionFree, true, `skirt collision audit failed: ${JSON.stringify(skirtAudit)}`);
  assert.equal(skirtAudit.totalPenetratingVertices, 0);
  assert.equal(skirtAudit.totalIntersectingTriangles, 0);

  await rt.dispose();
});
