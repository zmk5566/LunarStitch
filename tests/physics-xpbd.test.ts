import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { createLunarRuntime } from '@lunarstitch/plugin-dsh';

const APPAREL_DIR = resolve(import.meta.dirname, '../examples/apparel');
const LEATHER_DIR = resolve(import.meta.dirname, '../examples/leather');

test('plugin-physics Interactive XPBD relaxes bodice pre-wrap strain, closes 4 darts & 4 seams, and stays collision-free', async () => {
  const source = await readFile(resolve(APPAREL_DIR, 'tailored-bodice-block.lunar'), 'utf8');
  const rt = createLunarRuntime({
    initialFiles: { '/src/project.lunar': source },
    autoCompile: false,
  });
  await rt.ready;
  const compiled = await rt.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(compiled.ok, true);

  const preStrain = rt.mannequin!.getStrainAudit()!;
  const snap = rt.physics!.stepMany(100, 1 / 60)!;
  assert.ok(snap);
  assert.equal(snap.tick, 100);
  assert.equal(snap.stitchProgress, 1);

  // Strain relaxes substantially relative to kinematic pre-wrap
  assert.ok(
    snap.strainAudit.globalMeanStretch < preStrain.globalMeanStretch - 0.12,
    `expected physical drape mean strain < pre-wrap (${snap.strainAudit.globalMeanStretch} vs ${preStrain.globalMeanStretch})`,
  );
  assert.ok(snap.strainAudit.globalMeanStretch < 1.07);
  assert.ok(snap.strainAudit.globalFractionOver15Pct < 0.12);

  // All 4 waist darts zip shut (< 0.8 mm!) and all 4 shoulder/side seams hold tight (< 1.5 mm!)
  assert.equal(snap.dartGapSummary.dartCount, 4);
  assert.ok(
    snap.dartGapSummary.meanGapMm < 0.8,
    `expected closed dart mean gap < 0.8mm, got ${snap.dartGapSummary.meanGapMm}mm`,
  );
  assert.ok(
    snap.seamGapSummary.meanGapMm < 1.5,
    `expected stitched bodice seam gap < 1.5mm, got ${snap.seamGapSummary.meanGapMm}mm`,
  );

  // Stays draped on the mannequin with zero penetrating vertices
  assert.ok(snap.collisionAudit);
  assert.equal(snap.collisionAudit.collisionFree, true);
  assert.equal(snap.collisionAudit.totalPenetratingVertices, 0);
  let minY = Infinity;
  for (const pm of snap.panelMeshes) {
    for (let i = 1; i < pm.positions.length; i += 3) {
      if (pm.positions[i] < minY) minY = pm.positions[i];
    }
  }
  assert.ok(minY > 1.05, `bodice should remain draped on torso, got minY=${minY}`);

  // VFS /physics telemetry mount
  const statusJson = await rt.vfs.readJson<{ ready: boolean; tick: number }>('/physics/status.json');
  assert.equal(statusJson.ready, true);
  assert.equal(statusJson.tick, 100);
  const physSeamJson = await rt.vfs.readJson<{ globalMeanGapMm: number }>('/physics/seam-audit.json');
  assert.ok(physSeamJson.globalMeanGapMm < 2.5);

  await rt.dispose();
});

test('plugin-physics Interactive XPBD stitches MacBook sleeve around payload and stands 6-panel Tapered Tote upright', async () => {
  // 1. MacBook 13 Leather Sleeve with rounded-box payload SDF
  const sleeveSrc = await readFile(resolve(LEATHER_DIR, 'macbook-13-sleeve.lunar'), 'utf8');
  const rtSleeve = createLunarRuntime({
    initialFiles: { '/src/project.lunar': sleeveSrc },
    autoCompile: false,
  });
  await rtSleeve.ready;
  await rtSleeve.lunar.compileFromVfs('/src/project.lunar');
  const sleeveSnap = rtSleeve.physics!.stepMany(100, 1 / 60)!;
  assert.ok(
    sleeveSnap.seamGapSummary.meanGapMm < 1.5,
    `sleeve seam gap should close < 1.5mm, got ${sleeveSnap.seamGapSummary.meanGapMm}mm`,
  );
  assert.ok(sleeveSnap.strainAudit.globalMeanStretch < 1.05);
  assert.ok(sleeveSnap.maxVelocityMs < 0.08, `sleeve should settle calmly, got maxV=${sleeveSnap.maxVelocityMs}`);
  await rtSleeve.dispose();

  // 2. Tapered Leather Tote (6 panels, 10 seams, ZERO STL mold — pure dihedral bending keeps bag upright!)
  const toteSrc = await readFile(resolve(LEATHER_DIR, 'tapered-tote-bag.lunar'), 'utf8');
  const rtTote = createLunarRuntime({
    initialFiles: { '/src/project.lunar': toteSrc },
    autoCompile: false,
  });
  await rtTote.ready;
  await rtTote.lunar.compileFromVfs('/src/project.lunar');
  const toteSnap = rtTote.physics!.stepMany(100, 1 / 60)!;
  assert.ok(
    toteSnap.seamGapSummary.meanGapMm < 1.0,
    `tote 10 seams should close < 1.0mm, got ${toteSnap.seamGapSummary.meanGapMm}mm`,
  );
  assert.ok(toteSnap.strainAudit.globalMeanStretch < 1.02);
  let maxY = -Infinity;
  let minY = Infinity;
  for (const pm of toteSnap.panelMeshes) {
    for (let i = 1; i < pm.positions.length; i += 3) {
      if (pm.positions[i] > maxY) maxY = pm.positions[i];
      if (pm.positions[i] < minY) minY = pm.positions[i];
    }
  }
  assert.ok(minY >= 0, `tote must rest on tabletop >= 0, got ${minY}`);
  assert.ok(maxY > 0.195, `tote should stand upright (~210mm), got ${maxY}`);
  assert.ok(toteSnap.maxVelocityMs < 0.18, `tote should settle calmly, got maxV=${toteSnap.maxVelocityMs}`);
  await rtTote.dispose();
});
