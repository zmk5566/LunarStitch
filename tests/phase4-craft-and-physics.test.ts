import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { createLunarRuntime } from '@lunarstitch/plugin-dsh';
import {
  evaluateMannequinSdf,
  generateParametricMannequin,
  MANNEQUIN_PRESETS,
} from '@lunarstitch/plugin-mannequin';

const ROOT_DIR = resolve(import.meta.dirname, '..');
const APPAREL_DIR = resolve(ROOT_DIR, 'examples/apparel');
const LEATHER_DIR = resolve(ROOT_DIR, 'examples/leather');

test('Phase 4.1: Set-in sleeves with tapered mannequin arm colliders & sleeve-cap ease solve cleanly', async () => {
  const src = await readFile(resolve(APPAREL_DIR, 'tailored-short-sleeve-top.lunar'), 'utf8');
  const rt = createLunarRuntime({
    initialFiles: { '/src/project.lunar': src },
    autoCompile: false,
  });
  await rt.ready;

  const res = await rt.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(res.ok, true, `Compile failed: ${JSON.stringify(res.diagnostics)}`);

  // Mannequin arms enabled + exact tapered-capsule SDF
  const mannequin = rt.mannequin!.getPrimaryMannequin()!;
  assert.equal(mannequin.colliderProxy.arms?.length, 2, 'Mannequin with arms=true must build 2 arm capsules');
  const leftArm = mannequin.colliderProxy.arms![0];
  const armMid = {
    x: 0.5 * (leftArm.start.x + leftArm.end.x),
    y: 0.5 * (leftArm.start.y + leftArm.end.y),
    z: 0.5 * (leftArm.start.z + leftArm.end.z),
  };
  const insideArm = evaluateMannequinSdf(mannequin, armMid.x, armMid.y, armMid.z);
  assert.ok(insideArm.distanceM < -0.02, `Center of arm capsule must be inside SDF (got ${insideArm.distanceM})`);

  // Verify authentic sleeve-cap ease (~6% - 16%) on all 4 armhole seams
  for (const seamName of [
    'left_armhole_front',
    'left_armhole_back',
    'right_armhole_front',
    'right_armhole_back',
  ]) {
    const seam = res.ir!.seams[seamName];
    assert.ok(seam, `Missing armhole seam ${seamName}`);
    const easePct = Number(seam.plan.easePercent);
    assert.ok(easePct >= 5 && easePct <= 18, `${seamName} ease ${easePct}% out of tailored range`);
    assert.equal(seam.withinTolerance, true);
  }

  // Stage A & Post-Pro equilibrium collision-free + tight armhole & underarm closure
  const stageAColl = rt.mannequin!.getCollisionAudit()!;
  assert.equal(stageAColl.collisionFree, true, 'Set-in sleeve Stage A must be collision-free');

  const { report, snapshot } = rt.physics!.solveProEquilibrium({
    maxFrames: 240,
    maxVelocityMs: 0.025,
  })!;
  assert.equal(report.converged, true, `Set-in sleeve Pro must converge (maxV=${report.finalMaxVelocityMs})`);
  assert.equal(snapshot.collisionAudit?.collisionFree, true, 'Post-Pro sleeved top must remain collision-free');
  assert.ok(
    snapshot.seamGapSummary.meanGapMm < 0.35,
    `Expected tight post-Pro sleeve seams (<0.35mm), got ${snapshot.seamGapSummary.meanGapMm}mm`,
  );

  // 2D fabrication layers include SEW_LINE, EDGE_FINISH, NOTCH, DART
  const svg = await rt.vfs.readText('/out/project.svg');
  assert.ok(svg.includes('id="SEW_LINE"'));
  assert.ok(svg.includes('id="EDGE_FINISH"'));
  assert.ok(svg.includes('id="NOTCH"'));
  assert.ok(svg.includes('id="DART"'));

  await rt.dispose();
});

test('Phase 4.2: Multi-layer garment stacking solves sequentially with strict outer-over-inner separation', async () => {
  const src = await readFile(resolve(APPAREL_DIR, 'layered-shirt-vest-ensemble.lunar'), 'utf8');
  const rt = createLunarRuntime({
    initialFiles: { '/src/project.lunar': src },
    autoCompile: false,
  });
  await rt.ready;

  const res = await rt.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(res.ok, true, `Compile failed: ${JSON.stringify(res.diagnostics)}`);
  assert.equal(res.ir!.panels.shirt_front.bodyPlacement?.layerOrder ?? 0, 0);
  assert.equal(res.ir!.panels.vest_front.bodyPlacement?.layerOrder, 1);
  assert.equal(res.ir!.panels.vest_front.edgeFinish?.kind, 'bias_bound');

  const stageAColl = rt.mannequin!.getCollisionAudit()!;
  assert.equal(stageAColl.collisionFree, true, 'Layered ensemble Stage A must be collision-free');

  const { report, snapshot } = rt.physics!.solveProEquilibrium({ maxFrames: 240 })!;
  assert.equal(report.converged, true, `Layered ensemble Pro must converge (maxV=${report.finalMaxVelocityMs})`);
  assert.equal(snapshot.collisionAudit?.collisionFree, true, 'Layered ensemble post-Pro must be collision-free');
  assert.ok(snapshot.seamGapSummary.maxGapMm < 0.25);
  assert.equal(snapshot.dartGapSummary.maxGapMm, 0);

  // Verify Layer 1 (vest) stays strictly outside Layer 0 (shirt) on both front & back
  const byName = Object.fromEntries(snapshot.panelMeshes.map((m) => [m.panelName, m]));
  const meanRadiusMm = (pm: (typeof snapshot.panelMeshes)[number]) => {
    let sum = 0;
    const n = pm.positions.length / 3;
    for (let i = 0; i < n; i += 1) {
      sum += Math.hypot(pm.positions[i * 3], pm.positions[i * 3 + 2]);
    }
    return (sum / n) * 1000;
  };
  assert.ok(
    meanRadiusMm(byName.vest_front) > meanRadiusMm(byName.shirt_front) + 5,
    'Outer vest_front must stay radially outside inner shirt_front',
  );
  assert.ok(
    meanRadiusMm(byName.vest_back) > meanRadiusMm(byName.shirt_back) + 5,
    'Outer vest_back must stay radially outside inner shirt_back',
  );

  const svg = await rt.vfs.readText('/out/project.svg');
  assert.ok(svg.includes('data-edge-finish="bias_bound"'));
  assert.ok(svg.includes('data-edge-finish="turned_hem"'));

  await rt.dispose();
});

test('Phase 4.3: Accordion gussets, #5 brass zipper gusset strip, and twin D-ring force anchors solve cleanly', async () => {
  const src = await readFile(resolve(LEATHER_DIR, 'lunar-accordion-zip-bag.lunar'), 'utf8');
  const rt = createLunarRuntime({
    initialFiles: { '/src/project.lunar': src },
    autoCompile: false,
  });
  await rt.ready;

  const res = await rt.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(res.ok, true, `Compile failed: ${JSON.stringify(res.diagnostics)}`);
  assert.equal(res.ir!.panels.left_gusset.gussetFold?.kind, 'accordion');
  assert.equal(res.ir!.seams.top_brass_zipper.type, 'zipper');
  assert.equal(res.ir!.hardware.d_ring_left.kind, 'd_ring');
  assert.equal(res.ir!.hardware.d_ring_right.kind, 'd_ring');

  // Verify authoritative 2D SVG, R12 DXF, and 1:1 PDF emit FOLD, ZIPPER, HARDWARE, and PUNCH
  const svg = await rt.vfs.readText('/out/project.svg');
  const dxf = await rt.vfs.readText('/out/project.dxf');
  const pdf = new TextDecoder().decode(await rt.vfs.readBytes('/out/project-a4.pdf'));
  assert.ok(svg.includes('id="FOLD"'), 'SVG must include FOLD accordion crease layer');
  assert.ok(svg.includes('id="ZIPPER"'), 'SVG must include ZIPPER metal teeth/slider layer');
  assert.ok(svg.includes('id="HARDWARE"'), 'SVG must include HARDWARE D-ring & rivet symbols');
  assert.ok(svg.includes('id="PUNCH"'), 'SVG must include PUNCH saddle holes');
  assert.ok(dxf.includes('\nFOLD\n') && dxf.includes('\nZIPPER\n'), 'DXF must include FOLD & ZIPPER layers');
  assert.ok(pdf.includes('0.49 0.23 0.93 RG') && pdf.includes('0.71 0.33 0.04 RG'), 'PDF must stroke FOLD & ZIPPER');

  // Verify Stage A folding & Pro equilibrium with Hang posture + 520g dynamic payload
  assert.equal(rt.mannequin!.getActiveArrangementStrategyId(), 'seam-graph-bag-fold@1');
  assert.equal(rt.mannequin!.getCollisionAudit()?.collisionFree, true);

  const { report, snapshot } = rt.physics!.solveProEquilibrium({ maxFrames: 240 })!;
  assert.equal(report.converged, true, `Camera bag Pro must converge (maxV=${report.finalMaxVelocityMs})`);
  assert.equal(snapshot.collisionAudit?.collisionFree, true, 'Camera bag post-Pro must clear 520g payload');

  // Verify accordion V-pleat retains real inward fold depth (> 12mm) and #5 zipper holds ~5mm gauge
  const lg = snapshot.panelMeshes.find((m) => m.panelName === 'left_gusset')!;
  let minX = Infinity;
  let maxX = -Infinity;
  for (let i = 0; i < lg.positions.length; i += 3) {
    if (lg.positions[i] < minX) minX = lg.positions[i];
    if (lg.positions[i] > maxX) maxX = lg.positions[i];
  }
  const pleatDepthMm = (maxX - minX) * 1000;
  assert.ok(pleatDepthMm >= 12, `Accordion gusset must hold crisp inward pleat depth (got ${pleatDepthMm.toFixed(1)}mm)`);

  const zipMetric = snapshot.seamGapSummary.perSeam.find((s) => s.seamName === 'top_brass_zipper')!;
  assert.ok(
    zipMetric.meanGapMm >= 2.5 && zipMetric.meanGapMm <= 7.0,
    `Top #5 zipper track should hold tight interlocking gauge (got ${zipMetric.meanGapMm}mm)`,
  );

  await rt.dispose();
});

test('Atelier sculpted Half/Full arm visuals and ASTM Male S-XL presets with live override', async () => {
  // 1. Verify full ASTM Male S-XL preset catalog & masculine anatomical proportions vs Female M
  for (const id of ['male-s', 'male-m', 'male-l', 'male-xl']) {
    assert.ok(MANNEQUIN_PRESETS[id], `Missing ASTM male preset ${id}`);
  }
  const femaleM = generateParametricMannequin({ name: 'f', preset: 'female-m', arms: true });
  const maleM = generateParametricMannequin({ name: 'm', preset: 'male-m', arms: true });

  assert.ok(
    maleM.landmarks.shoulder_l.position.x > femaleM.landmarks.shoulder_l.position.x + 0.02,
    'Male M shoulders must be anatomically broader than Female M',
  );
  assert.ok(
    maleM.landmarks.cf_bust.position.y - maleM.landmarks.cf_waist.position.y >
      femaleM.landmarks.cf_bust.position.y - femaleM.landmarks.cf_waist.position.y + 0.04,
    'Male M pectoral chest line must sit anatomically higher above waist than Female M bust',
  );
  const maleMaxBustMound = Math.max(...maleM.colliderProxy.slices.map((s) => s.bustMound));
  const femaleMaxBustMound = Math.max(...femaleM.colliderProxy.slices.map((s) => s.bustMound));
  assert.ok(
    maleMaxBustMound < femaleMaxBustMound * 0.4,
    `Male M chest must have flatter pectoral profile (${maleMaxBustMound} vs ${femaleMaxBustMound})`,
  );

  // 2. Verify pure sleeveless torso shell + always-on sculpted Half & Full+WoodHand arm visuals
  assert.equal(
    maleM.mesh.torsoIndexCount,
    maleM.mesh.indices.length,
    'mannequin.mesh must remain strictly the pure sleeveless torso shell',
  );
  assert.equal(maleM.defaultArmMode, 'half');
  const sleevelessF = generateParametricMannequin({ name: 'fs', preset: 'female-m', arms: false });
  assert.equal(sleevelessF.defaultArmMode, 'off');
  assert.equal(sleevelessF.colliderProxy.arms, undefined);
  assert.ok(
    sleevelessF.armVisuals.fullWoodHands.indices.length > 2000,
    'Sleeveless dress forms must still expose visual arms & Stockman wood hands for preview',
  );

  assert.ok(maleM.armVisuals, 'Mannequin with arms=true must expose sculpted armVisuals');
  assert.ok(maleM.armVisuals.halfLinen.indices.length > 500);
  assert.ok(maleM.armVisuals.halfEndCaps.indices.length > 100);
  assert.ok(maleM.armVisuals.fullLinen.indices.length > maleM.armVisuals.halfLinen.indices.length);
  assert.ok(maleM.armVisuals.fullEndCaps.indices.length > 100);
  assert.ok(maleM.armVisuals.fullWoodHands.indices.length > 2000, 'Full arm must include Stockman sculpted wood hands');
  assert.ok(maleM.armVisuals.halfTapes.length >= 4);
  assert.ok(maleM.armVisuals.fullTapes.length >= 4);

  // Full draping arm must exhibit natural forward elbow flexion (+Z forward reach at wrist vs shoulder)
  const fullPos = maleM.armVisuals.fullLinen.positions;
  let maxArmZ = -Infinity;
  for (let i = 0; i < fullPos.length; i += 3) {
    if (fullPos[i + 2] > maxArmZ) maxArmZ = fullPos[i + 2];
  }
  assert.ok(
    maxArmZ > maleM.colliderProxy.arms![0].start.z + 0.08,
    `Full draping arm should flex naturally forward at elbow (maxArmZ=${maxArmZ.toFixed(3)})`,
  );

  // 3. Verify live MannequinService.setPresetOverride('male-m') preserves arms & stays collision-free
  const src = await readFile(resolve(APPAREL_DIR, 'tailored-short-sleeve-top.lunar'), 'utf8');
  const rt = createLunarRuntime({
    initialFiles: { '/src/project.lunar': src },
    autoCompile: false,
  });
  await rt.ready;
  await rt.lunar.compileFromVfs('/src/project.lunar');

  assert.equal(rt.mannequin!.getDefaultPreset(), 'female-m');
  assert.equal(rt.mannequin!.getPrimaryMannequin()!.preset, 'female-m');
  rt.mannequin!.setPresetOverride('male-m');
  const switched = rt.mannequin!.getPrimaryMannequin()!;
  assert.equal(switched.preset, 'male-m');
  assert.equal(switched.colliderProxy.arms?.length, 2, 'Live preset override must preserve arms=true');
  assert.ok(switched.armVisuals, 'Overridden male form must retain sculpted armVisuals');
  assert.equal(
    rt.mannequin!.getCollisionAudit()?.collisionFree,
    true,
    'Stage A wrap after live Male M preset switch must remain collision-free',
  );

  rt.mannequin!.resetPresetOverride();
  assert.equal(rt.mannequin!.getPrimaryMannequin()!.preset, 'female-m');

  await rt.dispose();
});

test("Dedicated Menswear Showcase: Men's Short-Sleeve Work Shirt compiles and solves cleanly on Male M", async () => {
  const src = await readFile(resolve(APPAREL_DIR, 'mens-short-sleeve-work-shirt.lunar'), 'utf8');
  const rt = createLunarRuntime({
    initialFiles: { '/src/project.lunar': src },
    autoCompile: false,
  });
  await rt.ready;

  const res = await rt.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(res.ok, true, `Compile failed: ${JSON.stringify(res.diagnostics)}`);
  assert.equal(res.diagnostics.length, 0, `Unexpected diagnostics: ${JSON.stringify(res.diagnostics)}`);

  const mannequin = rt.mannequin!.getPrimaryMannequin()!;
  assert.equal(mannequin.preset, 'male-m');
  assert.equal(mannequin.defaultArmMode, 'half');
  assert.equal(rt.mannequin!.getDefaultPreset(), 'male-m');
  assert.equal(mannequin.colliderProxy.arms?.length, 2);

  // Verify 5-panel split-front overlapping-placket construction + 5 first-class button closures (no sewn CF seam!)
  assert.equal(Object.keys(res.ir!.panels).length, 5, 'Button-front work shirt must have 5 cut panels (split left/right fronts + back + 2 sleeves)');
  assert.equal(res.ir!.panels.front_right.shape, 'bodice_front_right');
  assert.equal(res.ir!.panels.front_left.shape, 'bodice_front_left');
  assert.equal(res.ir!.panels.front_left.metadata?.placketOverlapMm, 16);
  assert.equal(res.ir!.panels.front_right.metadata?.placketOverlapMm, 16);
  assert.equal(res.ir!.seams.center_front_placket, undefined, 'Button-front placket must be genuinely open & fastened by button closures, not sewn shut');

  const btnClosures = Object.values(res.ir!.closures).filter((c) => c.kind === 'button');
  assert.equal(btnClosures.length, 5, 'Must compile 5 first-class paired button closures');
  const hwList = Object.values(res.ir!.hardware);
  assert.equal(hwList.filter((h) => h.kind === 'bartack').length, 4);
  assert.equal(res.ir!.seams.side_right_body.type, 'flat_felled');

  assert.equal(rt.mannequin!.getCollisionAudit()?.collisionFree, true, 'Work shirt Stage A must be collision-free');

  const { report, snapshot } = rt.physics!.solveProEquilibrium({
    maxFrames: 240,
    maxVelocityMs: 0.025,
  })!;
  assert.equal(report.converged, true, `Work shirt Pro must converge (maxV=${report.finalMaxVelocityMs})`);
  assert.equal(snapshot.collisionAudit?.collisionFree, true, 'Post-Pro work shirt must be collision-free');
  assert.ok(snapshot.seamGapSummary.meanGapMm < 0.25);
  assert.equal(snapshot.closureStates?.length, 5);
  assert.ok(
    snapshot.closureStates!.every((c) => c.engaged && c.gapMm < 6.0),
    `All 5 shirt buttons must stay cleanly buttoned through overlapping placket (${JSON.stringify(snapshot.closureStates)})`,
  );

  // Verify live unbuttoning releases all 5 buttons and visibly parts the placket
  const opened0 = rt.physics!.setAllClosuresEngaged(false)!;
  assert.ok(opened0.closureStates!.every((c) => !c.engaged), 'Unbuttoning must disengage all 5 buttons');
  let openSnap = opened0;
  for (let f = 0; f < 25; f += 1) {
    openSnap = rt.physics!.step()!;
  }
  assert.ok(openSnap.closureStates!.every((c) => !c.engaged), 'Buttons must remain unbuttoned while stepping');
  const maxOpenGapMm = Math.max(...openSnap.closureStates!.map((c) => c.gapMm));
  assert.ok(maxOpenGapMm > 8.0, `Unbuttoned placket should visibly part open (maxOpenGapMm=${maxOpenGapMm})`);

  const svg = await rt.vfs.readText('/out/project.svg');
  const dxf = await rt.vfs.readText('/out/project.dxf');
  assert.ok(svg.includes('data-closure-kind="button"') && svg.includes('id="HARDWARE"') && svg.includes('id="EDGE_FINISH"'));
  assert.ok(dxf.includes('\nHARDWARE\n'));

  await rt.dispose();
});
