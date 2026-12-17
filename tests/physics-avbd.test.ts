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

test('plugin-physics AVBD stitches MacBook sleeve around payload and simulates multi-panel leather satchel', async () => {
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

  // 2. 6-panel Lunar Mini Satchel stitches cleanly and rests on ground plane without NaN or explosion
  const satchelSrc = await readFile(resolve(LEATHER_DIR, 'lunar-mini-satchel-220.lunar'), 'utf8');
  const rt2 = createLunarRuntime({
    initialFiles: { '/src/project.lunar': satchelSrc },
    autoCompile: false,
  });
  await rt2.ready;
  await rt2.lunar.compileFromVfs('/src/project.lunar');

  const satchelSnap = rt2.physics?.stepMany(120, 1 / 60, 'interactive');
  assert.ok(satchelSnap);
  assert.ok(
    satchelSnap.seamGapSummary.meanGapMm < 2.5,
    `expected stitched satchel seam gap < 2.5mm, got ${satchelSnap.seamGapSummary.meanGapMm}mm`,
  );
  assert.ok(satchelSnap.maxVelocityMs < 0.25);

  let minY = Infinity;
  for (const pm of satchelSnap.panelMeshes) {
    for (let i = 1; i < pm.positions.length; i += 3) {
      if (pm.positions[i] < minY) minY = pm.positions[i];
    }
  }
  assert.ok(minY >= -0.002, `satchel should rest cleanly on ground plane, got minY=${minY}`);
  await rt2.dispose();
});

test('structured leather bags stay upright via reinforcements, corner fold springs, support forms, and Hang/Rest strap posture', async () => {
  const maxYOf = (meshes: Array<{ panelName: string; positions: number[] }>, name: string): number => {
    const m = meshes.find((p) => p.panelName === name);
    assert.ok(m, `missing panel ${name}`);
    let mx = -Infinity;
    for (let i = 1; i < m.positions.length; i += 3) {
      if (m.positions[i] > mx) mx = m.positions[i];
    }
    return mx * 1000;
  };

  // 1. Lunar Courier 13: bontex bottom + salpa walls + courier_payload form + strap rivets + Rest/Hang posture
  const courierSrc = await readFile(resolve(LEATHER_DIR, 'lunar-courier-13.lunar'), 'utf8');
  const rtC = createLunarRuntime({
    initialFiles: { '/src/project.lunar': courierSrc },
    autoCompile: false,
  });
  await rtC.ready;
  const compiledC = await rtC.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(compiledC.ok, true);
  assert.ok(compiledC.ir);
  assert.equal(compiledC.ir.panels.bottom.reinforcement?.kind, 'bontex');
  assert.equal(compiledC.ir.panels.front.reinforcement?.kind, 'salpa');
  assert.equal(compiledC.ir.panels.flap.reinforcement, undefined);
  assert.equal(compiledC.ir.bom.reinforcements.length, 2);
  assert.ok(compiledC.ir.bom.reinforcementAreaMm2 > 0);
  assert.equal(compiledC.ir.bom.hardwareTotal, 2);

  // Default posture follows fixture enabled=false -> 'rest' (strap lays behind bag, no pins)
  assert.equal(rtC.mannequin?.hasBagStrap(), true);
  assert.equal(rtC.mannequin?.getStrapPosture(), 'rest');
  const colC = rtC.mannequin?.getCollisionAudit();
  assert.ok(colC?.collisionFree, `Courier 13 Stage-A form should be collision-free, got ${colC?.totalPenetratingVertices}`);
  const solverIrRest = rtC.mannequin?.getSolverIr();
  assert.equal(solverIrRest?.strapPosture, 'rest');
  assert.equal(solverIrRest?.pinnedVertices, undefined);

  const restA = rtC.mannequin!.getPanelMeshes();
  assert.ok(maxYOf(restA, 'strap') < 280, `Rest strap should stay near bag height, got ${maxYOf(restA, 'strap')}mm`);

  // Form: IN + Rest retains > 90% wall height with 0 post-solve form collisions (vertices & triangles!)
  const proCIn = rtC.physics?.solveProEquilibrium({ maxFrames: 120 });
  assert.ok(proCIn);
  const ratioIn = maxYOf(proCIn.snapshot.panelMeshes, 'front') / maxYOf(restA, 'front');
  assert.ok(ratioIn > 0.9, `Courier Form:IN should retain > 90% front height, got ${(ratioIn * 100).toFixed(1)}%`);
  assert.ok(proCIn.snapshot.seamGapSummary.meanGapMm < 1.0);
  assert.equal(proCIn.snapshot.collisionAudit?.collisionFree, true);
  assert.equal(proCIn.snapshot.collisionAudit?.totalIntersectingTriangles, 0);

  // Form: OUT (empty!) still retains > 84% wall height via bontex/salpa + corner fold springs
  rtC.mannequin?.setSupportFormsEnabled(false);
  const proCOut = rtC.physics?.solveProEquilibrium({ maxFrames: 120 });
  assert.ok(proCOut);
  const ratioOut = maxYOf(proCOut.snapshot.panelMeshes, 'front') / maxYOf(restA, 'front');
  assert.ok(ratioOut > 0.84, `Courier empty Form:OUT should retain > 84% front height, got ${(ratioOut * 100).toFixed(1)}%`);

  // Switching to Hang posture arches strap upward & emits pinned apex vertices
  rtC.mannequin?.setSupportFormsEnabled(true);
  rtC.mannequin?.setStrapPosture('hang');
  const solverIrHang = rtC.mannequin?.getSolverIr();
  assert.equal(solverIrHang?.strapPosture, 'hang');
  assert.ok((solverIrHang?.pinnedVertices?.[0]?.localVertexIndices.length ?? 0) >= 3);
  await rtC.dispose();

  // 2. Lunar Mini Satchel 220: salpa walls + satchel_insert form + Hang default (fixture enabled=true)
  const satchelSrc = await readFile(resolve(LEATHER_DIR, 'lunar-mini-satchel-220.lunar'), 'utf8');
  const rtS = createLunarRuntime({
    initialFiles: { '/src/project.lunar': satchelSrc },
    autoCompile: false,
  });
  await rtS.ready;
  const compiledS = await rtS.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(compiledS.ok, true);
  assert.equal(compiledS.ir?.bom.reinforcements.length, 1);
  assert.equal(compiledS.ir?.bom.hardwareTotal, 2);
  assert.equal(rtS.mannequin?.getStrapPosture(), 'hang');
  assert.equal(rtS.mannequin?.getCollisionAudit()?.collisionFree, true);

  const stageAS = rtS.mannequin!.getPanelMeshes();
  // Stage-A strap seams must be cleanly aligned (no 200mm crossed strap ends!)
  // and flap_facing must start strictly IN FRONT of front wall (zero Stage-A layer overlap!)
  const stageASeamMax = rtS.mannequin?.getSeamAudit()?.globalMaxGapMm ?? 999;
  assert.ok(stageASeamMax < 45, `Mini Satchel Stage-A max seam gap should be < 45mm, got ${stageASeamMax}mm`);
  const frontA = stageAS.find((p) => p.panelName === 'front')!;
  const facingA = stageAS.find((p) => p.panelName === 'flap_facing')!;
  let frontMaxZ = -Infinity;
  for (let i = 2; i < frontA.positions.length; i += 3) frontMaxZ = Math.max(frontMaxZ, frontA.positions[i]);
  let facingMinZ = Infinity;
  for (let i = 2; i < facingA.positions.length; i += 3) facingMinZ = Math.min(facingMinZ, facingA.positions[i]);
  assert.ok(
    facingMinZ > frontMaxZ + 0.003,
    `flap_facing should start strictly outside front wall (${(facingMinZ * 1000).toFixed(1)}mm > ${(frontMaxZ * 1000).toFixed(1)}mm)`,
  );

  // Form: IN + Rest retains > 92% front height with 0 vertex & 0 triangle form collisions
  rtS.mannequin?.setStrapPosture('rest');
  const proSRest = rtS.physics?.solveProEquilibrium({ maxFrames: 140 });
  assert.ok(proSRest);
  assert.equal(proSRest.snapshot.collisionAudit?.collisionFree, true);
  assert.equal(proSRest.snapshot.collisionAudit?.totalIntersectingTriangles, 0);
  const satRatio = maxYOf(proSRest.snapshot.panelMeshes, 'front') / maxYOf(stageAS, 'front');
  assert.ok(satRatio > 0.92, `Mini Satchel should retain > 92% front height, got ${(satRatio * 100).toFixed(1)}%`);

  // User CDT 2D Mesher spacing override must override .lunar simulation.physics_spacing!
  const baseTris = rtS.mesher?.getQualityAudit()?.totalTriangles ?? 0;
  rtS.mesher?.setConfig({ targetSpacingMm: 14 });
  const fineAudit = rtS.mesher?.getQualityAudit();
  assert.equal(fineAudit?.targetSpacingMm, 14);
  assert.ok(
    (fineAudit?.totalTriangles ?? 0) > baseTris * 1.4,
    `CDT slider override to 14mm must refine Mini Satchel mesh (${fineAudit?.totalTriangles} > ${baseTris} * 1.4)`,
  );
  rtS.mesher?.setConfig({ targetSpacingMm: 20 });

  // Form: OUT + Hang (empty!) still retains > 90% front wall height!
  rtS.mannequin?.setSupportFormsEnabled(false);
  rtS.mannequin?.setStrapPosture('hang');
  const proSEmpty = rtS.physics?.solveProEquilibrium({ maxFrames: 120 });
  assert.ok(proSEmpty);
  const satEmptyRatio = maxYOf(proSEmpty.snapshot.panelMeshes, 'front') / maxYOf(stageAS, 'front');
  assert.ok(satEmptyRatio > 0.9, `Mini Satchel empty Hang should retain > 90% front height, got ${(satEmptyRatio * 100).toFixed(1)}%`);
  await rtS.dispose();

  // 3. Single Source of Truth check: MacBook Sleeve without reinforcement emits 0 BOM reinforcements
  const sleeveSrc = await readFile(resolve(LEATHER_DIR, 'macbook-13-sleeve.lunar'), 'utf8');
  const rtM = createLunarRuntime({
    initialFiles: { '/src/project.lunar': sleeveSrc },
    autoCompile: false,
  });
  await rtM.ready;
  const compiledM = await rtM.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(compiledM.ir?.bom.reinforcements.length, 0);
  assert.equal(rtM.mannequin?.hasBagStrap(), false);
  await rtM.dispose();
});
