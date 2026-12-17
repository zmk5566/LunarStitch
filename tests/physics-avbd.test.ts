import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { createLunarRuntime } from '@lunarstitch/plugin-dsh';

const APPAREL_DIR = resolve(import.meta.dirname, '../examples/apparel');
const LEATHER_DIR = resolve(import.meta.dirname, '../examples/leather');

test('plugin-physics AVBD Interactive relaxes bodice strain with ZERO jitter, closes 4 darts & 4 seams, and stays collision-free', async () => {
  const src = await readFile(resolve(APPAREL_DIR, 'tailored-bodice-block.lunar'), 'utf8');
  const rt = createLunarRuntime({
    initialFiles: { '/src/project.lunar': src },
    autoCompile: false,
  });
  await rt.ready;

  const compiled = await rt.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(compiled.ok, true);
  const preStrain = rt.mannequin?.getStrainAudit();
  assert.ok(preStrain);

  const snap = rt.physics?.stepMany(120, 1 / 60, 'interactive');
  assert.ok(snap);
  assert.equal(snap.solverId, 'avbd-thin-shell@1');
  assert.equal(snap.stitchProgress, 1);

  // Zero-jitter physical stability (was 3.2 m/s ringing in naive XPBD; AVBD settles < 0.05 m/s!)
  assert.ok(
    snap.maxVelocityMs < 0.05,
    `expected zero-jitter settled maxVelocityMs < 0.05 m/s, got ${snap.maxVelocityMs}`,
  );
  assert.ok(
    snap.kineticEnergyJ < 1e-5,
    `expected low kinetic energy < 1e-5 J, got ${snap.kineticEnergyJ}`,
  );

  // Strain relaxes substantially relative to kinematic pre-wrap
  assert.ok(
    snap.strainAudit.globalMeanStretch < preStrain.globalMeanStretch - 0.06,
    `expected physical drape mean strain < pre-wrap (${snap.strainAudit.globalMeanStretch} vs ${preStrain.globalMeanStretch})`,
  );
  assert.ok(snap.strainAudit.globalMeanStretch < 1.11);

  // All 4 waist darts zip shut (< 0.5 mm) and all 4 shoulder/side seams hold tight (< 0.8 mm)
  assert.equal(snap.dartGapSummary.dartCount, 4);
  assert.ok(
    snap.dartGapSummary.meanGapMm < 0.5,
    `expected closed dart mean gap < 0.5mm, got ${snap.dartGapSummary.meanGapMm}mm`,
  );
  assert.ok(
    snap.seamGapSummary.meanGapMm < 0.8,
    `expected stitched bodice seam gap < 0.8mm, got ${snap.seamGapSummary.meanGapMm}mm`,
  );

  // Stays draped on the mannequin with zero penetrating vertices & zero intersecting triangles
  assert.ok(snap.collisionAudit);
  assert.equal(snap.collisionAudit.totalPenetratingVertices, 0);
  assert.equal(snap.collisionAudit.collisionFree, true);

  // /physics VFS mount exposes AVBD status, telemetry, audits & pro-bridge manifest
  const status = await rt.vfs.readJson<{
    solverId: string;
    capabilities: { interactiveAvbd: boolean; proQuasiStaticEquilibrium: boolean };
  }>('/physics/status.json');
  assert.equal(status.solverId, 'avbd-thin-shell@1');
  assert.equal(status.capabilities.interactiveAvbd, true);
  assert.equal(status.capabilities.proQuasiStaticEquilibrium, true);

  const telemetry = await rt.vfs.readJson<{ maxVelocityMs: number; tick: number }>(
    '/physics/telemetry.json',
  );
  assert.equal(telemetry.tick, 120);
  assert.ok(telemetry.maxVelocityMs < 0.05);

  await rt.dispose();
});

test('plugin-physics Pro mode reaches deterministic equilibrium and supports pro-bridge external solver round-trip', async () => {
  const bodiceSrc = await readFile(resolve(APPAREL_DIR, 'tailored-bodice-block.lunar'), 'utf8');
  const rt = createLunarRuntime({
    initialFiles: { '/src/project.lunar': bodiceSrc },
    autoCompile: false,
  });
  await rt.ready;
  await rt.lunar.compileFromVfs('/src/project.lunar');

  const proRes = rt.physics?.solveProEquilibrium({ maxFrames: 100 });
  assert.ok(proRes);
  const { snapshot, report } = proRes;
  assert.equal(report.converged, true);
  assert.ok(report.framesExecuted <= 100);
  assert.ok(snapshot.maxVelocityMs < 0.025);
  assert.ok(snapshot.strainAudit.globalMeanStretch < 1.07);
  assert.ok(snapshot.strainAudit.globalFractionOver15Pct < 0.06);
  assert.ok(snapshot.dartGapSummary.meanGapMm < 0.25);
  assert.ok(snapshot.seamGapSummary.meanGapMm < 0.35);
  assert.equal(snapshot.collisionAudit?.collisionFree, true);

  // /physics/pro-report.json & /physics/pro-bridge/job.json are mounted cleanly
  const reportJson = await rt.vfs.readJson<{ converged: boolean; solverId: string }>(
    '/physics/pro-report.json',
  );
  assert.equal(reportJson.converged, true);
  assert.equal(reportJson.solverId, 'avbd-thin-shell@1');

  const jobJson = await rt.vfs.readJson<{
    protocol: string;
    solverIrVfsPath: string;
    recommendedBackends: string[];
  }>('/physics/pro-bridge/job.json');
  assert.equal(jobJson.protocol, 'lunarstitch.pro-bridge@1');
  assert.equal(jobJson.solverIrVfsPath, '/scene/solver-ir.json');
  assert.ok(jobJson.recommendedBackends.includes('warp'));
  assert.ok(jobJson.recommendedBackends.includes('c-ipc'));

  // External pro-bridge import round-trip validates positions & updates VFS result
  const positionsByPanel: Record<string, number[]> = {};
  for (const pm of snapshot.panelMeshes) {
    positionsByPanel[pm.panelName] = [...pm.positions];
  }
  const imported = rt.physics!.importProBridgeResult({
    protocol: 'lunarstitch.pro-bridge@1',
    backend: 'warp',
    backendVersion: '1.5.0',
    projectName: 'Tailored Linen Bodice Block',
    converged: true,
    iterations: 64,
    wallTimeMs: 42.5,
    finalEnergyJ: snapshot.potentialEnergyJ,
    finalMaxVelocityMs: 0.001,
    positionsByPanel,
  });
  assert.equal(imported.solverId, 'pro-bridge:warp');
  assert.equal(imported.externalBackend, 'warp');
  assert.equal(imported.collisionAudit?.collisionFree, true);

  const resultJson = await rt.vfs.readJson<{ backend: string; converged: boolean }>(
    '/physics/pro-bridge/result.json',
  );
  assert.equal(resultJson.backend, 'warp');
  assert.equal(resultJson.converged, true);

  // Reject malformed external payload
  assert.throws(() =>
    rt.physics!.importProBridgeResult({
      protocol: 'lunarstitch.pro-bridge@1',
      backend: 'c-ipc',
      projectName: 'Tailored Linen Bodice Block',
      converged: true,
      iterations: 10,
      wallTimeMs: 5,
      positionsByPanel: { front_bodice: [0, 1, 2] },
    }),
  );

  await rt.dispose();
});

test('plugin-physics AVBD stitches MacBook sleeve around payload and stands 6-panel Tapered Tote upright', async () => {
  // 1. MacBook 13 Leather Sleeve with brushed-metal payload SupportForm
  const sleeveSrc = await readFile(resolve(LEATHER_DIR, 'macbook-13-sleeve.lunar'), 'utf8');
  const rt1 = createLunarRuntime({
    initialFiles: { '/src/project.lunar': sleeveSrc },
    autoCompile: false,
  });
  await rt1.ready;
  await rt1.lunar.compileFromVfs('/src/project.lunar');

  const preSeamGap = rt1.mannequin?.getSeamAudit()?.globalMeanGapMm ?? 0;
  assert.ok(preSeamGap > 15, `expected open pre-wrap sleeve gap > 15mm, got ${preSeamGap}mm`);

  const proSleeve = rt1.physics?.solveProEquilibrium({ maxFrames: 90 });
  assert.ok(proSleeve);
  assert.equal(proSleeve.report.converged, true);
  assert.ok(
    proSleeve.snapshot.seamGapSummary.meanGapMm < 0.8,
    `expected stitched sleeve seam gap < 0.8mm, got ${proSleeve.snapshot.seamGapSummary.meanGapMm}mm`,
  );
  assert.ok(proSleeve.snapshot.strainAudit.globalMeanStretch < 1.05);
  assert.ok(proSleeve.snapshot.maxVelocityMs < 0.025);
  await rt1.dispose();

  // 2. 6-panel Tapered Leather Tote standing upright under gravity via Bergou t^3 bending
  const toteSrc = await readFile(resolve(LEATHER_DIR, 'tapered-tote-bag.lunar'), 'utf8');
  const rt2 = createLunarRuntime({
    initialFiles: { '/src/project.lunar': toteSrc },
    autoCompile: false,
  });
  await rt2.ready;
  await rt2.lunar.compileFromVfs('/src/project.lunar');

  const toteSnap = rt2.physics?.stepMany(120, 1 / 60, 'interactive');
  assert.ok(toteSnap);
  assert.ok(
    toteSnap.seamGapSummary.meanGapMm < 1.0,
    `expected stitched tote seam gap < 1.0mm, got ${toteSnap.seamGapSummary.meanGapMm}mm`,
  );
  assert.ok(toteSnap.maxVelocityMs < 0.12);

  let minY = Infinity;
  let maxY = -Infinity;
  for (const pm of toteSnap.panelMeshes) {
    for (let i = 1; i < pm.positions.length; i += 3) {
      if (pm.positions[i] < minY) minY = pm.positions[i];
      if (pm.positions[i] > maxY) maxY = pm.positions[i];
    }
  }
  assert.ok(minY >= -0.002, `tote should rest cleanly on ground plane, got minY=${minY}`);
  assert.ok(maxY > 0.16, `veg-tan leather tote walls should stand upright (>0.16m), got maxY=${maxY}`);
  await rt2.dispose();
});
