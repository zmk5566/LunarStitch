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

  // 1. Lunar Mini Satchel 220: salpa walls + satchel_insert form + strap rivets + Hang/Rest posture
  const satchelSrc = await readFile(resolve(LEATHER_DIR, 'lunar-mini-satchel-220.lunar'), 'utf8');
  const rtS = createLunarRuntime({
    initialFiles: { '/src/project.lunar': satchelSrc },
    autoCompile: false,
  });
  await rtS.ready;
  const compiledS = await rtS.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(compiledS.ok, true);
  assert.ok(compiledS.ir);
  assert.equal(compiledS.ir.panels.front.reinforcement?.kind, 'salpa');
  assert.equal(compiledS.ir.panels.u_gusset.reinforcement?.kind, 'salpa');
  assert.equal(compiledS.ir.panels.flap.reinforcement, undefined);
  assert.equal(compiledS.ir.bom.reinforcements.length, 1);
  assert.ok(compiledS.ir.bom.reinforcementAreaMm2 > 0);
  assert.equal(compiledS.ir.bom.hardwareTotal, 2);

  // Default posture follows fixture enabled=true -> 'hang' (emits pinned apex vertices)
  assert.equal(rtS.mannequin?.hasBagStrap(), true);
  assert.equal(rtS.mannequin?.getStrapPosture(), 'hang');
  assert.equal(rtS.mannequin?.getCollisionAudit()?.collisionFree, true);
  const solverIrHang = rtS.mannequin?.getSolverIr();
  assert.equal(solverIrHang?.strapPosture, 'hang');
  assert.ok((solverIrHang?.pinnedVertices?.[0]?.localVertexIndices.length ?? 0) >= 3);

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

  // Form: Static + Rest lays strap behind bag (no pins) & retains > 90% front height with 0/0 collisions
  rtS.mannequin?.setStrapPosture('rest');
  rtS.mannequin?.setSupportFormMode('static');
  const solverIrRest = rtS.mannequin?.getSolverIr();
  assert.equal(solverIrRest?.strapPosture, 'rest');
  assert.equal(solverIrRest?.pinnedVertices, undefined);
  const restAS = rtS.mannequin!.getPanelMeshes();
  assert.ok(maxYOf(restAS, 'strap') < 180, `Rest strap should stay near bag height, got ${maxYOf(restAS, 'strap')}mm`);

  const proSRest = rtS.physics?.solveProEquilibrium({ maxFrames: 140 });
  assert.ok(proSRest);
  assert.equal(proSRest.snapshot.collisionAudit?.collisionFree, true);
  assert.equal(proSRest.snapshot.collisionAudit?.totalIntersectingTriangles, 0);
  const satRatio = maxYOf(proSRest.snapshot.panelMeshes, 'front') / maxYOf(restAS, 'front');
  assert.ok(satRatio > 0.9, `Mini Satchel Rest+Static should retain > 90% front height, got ${(satRatio * 100).toFixed(1)}%`);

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

  // Form: OUT + Hang (empty!) hangs suspended cleanly above tabletop & retains > 90% panel height span!
  const spanYOf = (meshes: Array<{ panelName: string; positions: number[] }>, name: string): number => {
    const m = meshes.find((p) => p.panelName === name)!;
    let mn = Infinity;
    let mx = -Infinity;
    for (let i = 1; i < m.positions.length; i += 3) {
      if (m.positions[i] < mn) mn = m.positions[i];
      if (m.positions[i] > mx) mx = m.positions[i];
    }
    return (mx - mn) * 1000;
  };
  rtS.mannequin?.setSupportFormsEnabled(false);
  rtS.mannequin?.setStrapPosture('hang');
  const proSEmpty = rtS.physics?.solveProEquilibrium({ maxFrames: 120 });
  assert.ok(proSEmpty);
  const satEmptyRatio =
    spanYOf(proSEmpty.snapshot.panelMeshes, 'front') / spanYOf(stageAS, 'front');
  assert.ok(
    satEmptyRatio > 0.9,
    `Mini Satchel empty Hang should retain > 90% front span, got ${(satEmptyRatio * 100).toFixed(1)}%`,
  );
  await rtS.dispose();

  // 2. Single Source of Truth check: MacBook Sleeve without reinforcement emits 0 BOM reinforcements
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

test('6-DOF dynamic payload coupling and first-class closures (magnetic_snap default + mechanical tuck_lock craft)', async () => {
  const satchelSrc = await readFile(resolve(LEATHER_DIR, 'lunar-mini-satchel-220.lunar'), 'utf8');
  const rt = createLunarRuntime({
    initialFiles: { '/src/project.lunar': satchelSrc },
    autoCompile: false,
  });
  await rt.ready;
  const compiled = await rt.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(compiled.ok, true);
  assert.ok(compiled.ir);

  // 1. Single Source of Truth: Mini Satchel defaults to hidden single centered flat `magnetic_snap` on `flap_facing` <-> `front`
  assert.equal(compiled.ir.bom.closuresTotal, 1);
  assert.equal(compiled.ir.closures.clasp_center.kind, 'magnetic_snap');
  assert.equal(compiled.ir.closures.clasp_center.panelA, 'flap_facing');
  assert.equal(compiled.ir.closures.clasp_center.holdingForceN, 12);
  const svgMag = await rt.vfs.readText('/out/project.svg');
  const dxfMag = await rt.vfs.readText('/out/project.dxf');
  assert.ok(svgMag.includes('data-closure="clasp_center"'), 'SVG must include magnetic_snap closure marks');
  assert.ok(svgMag.includes('cl-disc-clasp_center-a'), 'SVG must include magnetic_snap disc & prong slits on flap_facing');
  assert.ok(dxfMag.includes('HARDWARE'), 'DXF must export closure hardware layer');

  // 2. Dynamic 6-DOF payload moves under gravity with suspended bag in Pro & Interactive (0/0 collisions, stays suspended!)
  assert.equal(rt.mannequin?.getSupportFormMode(), 'dynamic');
  const initSnap = rt.physics?.initializeFromScene({ mode: 'pro' });
  const initBodyY = initSnap?.supportFormPoses?.[0]?.position[1] ?? 0;
  const pro = rt.physics?.solveProEquilibrium({ maxFrames: 240 });
  assert.ok(pro);
  assert.equal(pro.report.converged, true, 'Pro Hang+Dynamic satchel should converge cleanly');
  assert.equal(pro.snapshot.collisionAudit?.collisionFree, true);
  assert.equal(pro.snapshot.collisionAudit?.totalIntersectingTriangles, 0);
  const settledPose = pro.snapshot.supportFormPoses?.[0];
  assert.ok(settledPose?.isDynamic, 'satchel_insert must run as a 6-DOF dynamic rigid body');
  assert.ok(
    settledPose.position[1] < initBodyY - 0.01 && settledPose.position[1] > 0.08,
    `dynamic payload should settle under gravity inside suspended bag (init=${(initBodyY * 1000).toFixed(1)}mm, settled=${(settledPose.position[1] * 1000).toFixed(1)}mm)`,
  );
  assert.equal(pro.snapshot.closureStates?.every((c) => c.engaged), true);

  // 3. Long-duration Interactive (300 frames = 5s) keeps suspended Hang bag + dynamic payload aloft (no collapse!)
  rt.physics?.setMode('interactive');
  rt.physics?.initializeFromScene({ mode: 'interactive' });
  let snap = rt.physics!.stepMany(300, 1 / 60, 'interactive')!;
  const frontMesh = snap.panelMeshes.find((p) => p.panelName === 'front')!;
  let minFrontY = Infinity;
  let maxFrontY = -Infinity;
  for (let i = 1; i < frontMesh.positions.length; i += 3) {
    if (frontMesh.positions[i] < minFrontY) minFrontY = frontMesh.positions[i];
    if (frontMesh.positions[i] > maxFrontY) maxFrontY = frontMesh.positions[i];
  }
  assert.ok(
    minFrontY > 0.02 && maxFrontY - minFrontY > 0.135,
    `Interactive Hang+Dynamic satchel must remain cleanly suspended & upright at 5s (Y=[${(minFrontY * 1000).toFixed(1)}..${(maxFrontY * 1000).toFixed(1)}]mm)`,
  );
  assert.equal(snap.collisionAudit?.collisionFree, true);

  // 4. Interactive Grab pull-open unlatches magnetic_snap (> 12N) and dragging back near front auto-snaps it shut!
  const sir = rt.mannequin!.getSolverIr()!;
  const cl0 = sir.closures![0];
  const evalBary = (m: { positions: number[]; indices: number[] }, tri: number, b: [number, number, number]) => {
    const i0 = m.indices[tri * 3] * 3;
    const i1 = m.indices[tri * 3 + 1] * 3;
    const i2 = m.indices[tri * 3 + 2] * 3;
    return [
      b[0] * m.positions[i0] + b[1] * m.positions[i1] + b[2] * m.positions[i2],
      b[0] * m.positions[i0 + 1] + b[1] * m.positions[i1 + 1] + b[2] * m.positions[i2 + 1],
      b[0] * m.positions[i0 + 2] + b[1] * m.positions[i1 + 2] + b[2] * m.positions[i2 + 2],
    ] as [number, number, number];
  };
  const facingM = snap.panelMeshes.find((p) => p.panelName === cl0.panelA)!;
  const vClaspA = facingM.indices[cl0.triA * 3];
  const pA0 = evalBary(facingM, cl0.triA, cl0.baryA);

  rt.physics?.beginGrab(cl0.panelA, vClaspA, [pA0[0], pA0[1] + 0.03, pA0[2] + 0.11]);
  for (let f = 0; f < 35; f += 1) snap = rt.physics!.step(1 / 60, false)!;
  assert.equal(
    snap.closureStates?.find((c) => c.name === 'clasp_center')?.engaged,
    false,
    'pulling flap outward past holding_force must pop magnetic_snap clasp_center open',
  );

  for (let f = 0; f < 45; f += 1) {
    const fM = snap.panelMeshes.find((p) => p.panelName === 'front')!;
    const pB = evalBary(fM, cl0.triB, cl0.baryB);
    rt.physics?.moveGrab([pB[0], pB[1], pB[2] + 0.005]);
    snap = rt.physics!.step(1 / 60, false)!;
  }
  rt.physics?.endGrab();
  for (let f = 0; f < 25; f += 1) snap = rt.physics!.step(1 / 60, false)!;
  assert.equal(
    snap.closureStates?.find((c) => c.name === 'clasp_center')?.engaged,
    true,
    'dragging flap back near front stud must auto-snap magnetic_snap clasp_center shut and hold after release',
  );

  // 5. Mechanical `tuck_lock` craft is fully preserved across IR, BOM, 2D SVG/DXF, AND stays strictly mechanical (no magnetic pull-break!)
  const tuckSrc = satchelSrc
    .replace(/kind = magnetic_snap;/g, 'kind = tuck_lock;')
    .replace(/panel_a = flap_facing;/g, 'panel_a = flap;')
    .replace(/y_a = flap_facing_closure_y;/g, 'y_a = flap_closure_y;')
    .replace(/diameter = 14mm;/g, 'diameter = 22mm;')
    .replace(/holding_force = 12N;/g, 'holding_force = 45N;');
  await rt.vfs.writeText('/src/project.lunar', tuckSrc);
  const compiledTuck = await rt.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(compiledTuck.ok, true);
  assert.equal(compiledTuck.ir?.closures.clasp_center.kind, 'tuck_lock');
  assert.equal(compiledTuck.ir?.bom.closures[0].kind, 'tuck_lock');
  const svgTuck = await rt.vfs.readText('/out/project.svg');
  assert.ok(svgTuck.includes('cl-tuck-plate-clasp_center-a'), 'SVG must emit tuck_lock plate marks');
  assert.ok(svgTuck.includes('cl-tuck-box-clasp_center-b'), 'SVG must emit tuck_lock catch box marks');

  // Verify tuck_lock stays mechanically locked even when dragged outward (only toggles via explicit setAllClosuresEngaged)
  rt.physics?.setMode('interactive');
  rt.physics?.initializeFromScene({ mode: 'interactive' });
  let tuckSnap = rt.physics!.stepMany(70, 1 / 60, 'interactive')!;
  const tuckSir = rt.mannequin!.getSolverIr()!;
  const tuckCl0 = tuckSir.closures![0];
  const tuckFlapM = tuckSnap.panelMeshes.find((p) => p.panelName === 'flap')!;
  const tuckV = tuckFlapM.indices[tuckCl0.triA * 3];
  const tuckP0 = evalBary(tuckFlapM, tuckCl0.triA, tuckCl0.baryA);
  rt.physics?.beginGrab('flap', tuckV, [tuckP0[0], tuckP0[1] + 0.03, tuckP0[2] + 0.11]);
  for (let f = 0; f < 30; f += 1) tuckSnap = rt.physics!.step(1 / 60, false)!;
  rt.physics?.endGrab();
  assert.equal(
    tuckSnap.closureStates?.find((c) => c.name === 'clasp_center')?.engaged,
    true,
    'mechanical tuck_lock must stay locked under Grab drag (never pull-break like magnetic_snap)',
  );

  await rt.dispose();
});
