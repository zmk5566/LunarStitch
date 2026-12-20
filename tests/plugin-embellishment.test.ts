import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { Context, Service } from '@deepseek-ai/cordis';
import * as dshPlugin from '@lunarstitch/plugin-dsh';
import { createLunarRuntime } from '@lunarstitch/plugin-dsh';
import {
  BUILTIN_ORNAMENT_CATALOG,
  evaluateSurfaceFrame,
  findBarycentricAttachment,
  generateBuiltinOrnament,
  parseStlToNormalizedGeometry,
  serializeGeometryToBinaryStl,
  type BuiltinOrnamentId,
} from '@lunarstitch/plugin-embellishment';
import { StudioHistory, type StudioSnapshot } from '../apps/studio/src/edit-history.ts';
import { parseProjectBundle, serializeProjectBundle } from '../apps/studio/src/project-bundle.ts';
import { allowsStudioCommand, buildStudioTools } from '../apps/studio/server/lunar-studio-plugin/index.mjs';

test('procedural ornament library builds valid, finite, z=0 aligned meshes for all 4 presets', () => {
  assert.equal(BUILTIN_ORNAMENT_CATALOG.length, 4);

  for (const entry of BUILTIN_ORNAMENT_CATALOG) {
    const geo = generateBuiltinOrnament(entry.id as BuiltinOrnamentId);
    assert.ok(geo.triangleCount >= 120, `${entry.id} should have rich sculpted geometry`);
    assert.equal(geo.positions.length, geo.triangleCount * 9);
    assert.equal(geo.normals.length, geo.triangleCount * 9);

    let minZ = Number.POSITIVE_INFINITY;
    let maxZ = Number.NEGATIVE_INFINITY;
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;

    for (let i = 0; i < geo.positions.length; i += 3) {
      const x = geo.positions[i];
      const y = geo.positions[i + 1];
      const z = geo.positions[i + 2];
      assert.ok(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z));
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }

    // Back plane flush at z=0, max XY span normalized to 1.0
    assert.ok(Math.abs(minZ) < 1e-4, `${entry.id} minZ=${minZ} should be 0`);
    assert.ok(maxZ > 0.05, `${entry.id} should have real 3D relief depth`);
    const maxFaceSpan = Math.max(maxX - minX, maxY - minY);
    assert.ok(Math.abs(maxFaceSpan - 1.0) < 1e-3, `${entry.id} face span=${maxFaceSpan} should be 1.0`);
  }

  // Parametric rosette customization changes mesh complexity cleanly
  const rSmall = generateBuiltinOrnament('sculpted_rosette', { petals: 5, layers: 2, bloom: 0.45 });
  const rLush = generateBuiltinOrnament('sculpted_rosette', { petals: 11, layers: 4, bloom: 0.92 });
  assert.ok(rLush.triangleCount > rSmall.triangleCount);
});

test('Binary & ASCII STL export and import round-trip preserves dimensions and flush z=0 alignment', () => {
  const seal = generateBuiltinOrnament('seal_charm');
  const binStl = serializeGeometryToBinaryStl(seal, 40, 'Atelier Wax Seal');
  assert.equal(binStl.byteLength, 84 + seal.triangleCount * 50);

  const reparsed = parseStlToNormalizedGeometry(binStl, 'seal-40mm.stl');
  assert.equal(reparsed.triangleCount, seal.triangleCount);
  assert.ok(Math.abs(reparsed.normalizedBounds.width - seal.normalizedBounds.width) < 1e-3);
  assert.ok(Math.abs(reparsed.normalizedBounds.depth - seal.normalizedBounds.depth) < 1e-3);

  // ASCII STL pyramid test
  const asciiStl = `solid test_charm
  facet normal 0 0 -1
    outer loop
      vertex 0 0 10
      vertex 20 0 10
      vertex 10 20 10
    endloop
  endfacet
  facet normal 0 -0.5 0.866
    outer loop
      vertex 0 0 10
      vertex 10 10 18
      vertex 20 0 10
    endloop
  endfacet
endsolid test_charm
`;
  const parsedAscii = parseStlToNormalizedGeometry(new TextEncoder().encode(asciiStl), 'charm.stl');
  assert.equal(parsedAscii.triangleCount, 2);
  let minZ = Number.POSITIVE_INFINITY;
  for (let i = 2; i < parsedAscii.positions.length; i += 3) {
    if (parsedAscii.positions[i] < minZ) minZ = parsedAscii.positions[i];
  }
  assert.ok(Math.abs(minZ) < 1e-5, 'ASCII STL back face should align cleanly to z=0');
});

test('barycentric surface anchoring, AVBD physical mass coupling, 2D EMBELLISH export, and VFS hot-unload', async () => {
  const bodiceSource = await readFile(
    resolve(import.meta.dirname, '../examples/apparel/tailored-bodice-block.lunar'),
    'utf8',
  );
  const rt = createLunarRuntime({
    initialFiles: { '/src/project.lunar': bodiceSource },
    autoCompile: false,
  });
  await rt.ready;
  const compiled = await rt.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(compiled.ok, true);

  const emb = rt.embellishment!;
  const physics = rt.physics!;
  const mannequinSvc = rt.mannequin!;
  assert.ok(emb, 'EmbellishmentService should be active');

  // Baseline cloth total mass before pinning any ornaments
  physics.initializeFromScene({ mode: 'pro' });
  const baseMassKg = physics.getTotalClothMassKg();
  assert.ok(baseMassKg > 0.01);

  const ir = rt.lunar.getActiveIr()!;
  const frontPanel = ir.panels.front_bodice;
  assert.ok(frontPanel);

  // Pin a 35g brass Wax Seal Brooch on left chest + a 6g rosette near shoulder
  const badge = emb.addPlacement({
    panel: 'front_bodice',
    presetId: 'seal_charm',
    localXMm: frontPanel.width * 0.66,
    localYMm: frontPanel.height * 0.72,
    sizeMm: 38,
    massGrams: 35,
    mountKind: 'pin',
  });
  const rosette = emb.addPlacement({
    panel: 'front_bodice',
    presetId: 'sculpted_rosette',
    localXMm: frontPanel.width * 0.34,
    localYMm: frontPanel.height * 0.78,
    sizeMm: 44,
    massGrams: 6,
    mountKind: 'sew',
    presetParams: { petals: 8, layers: 3, bloom: 0.8 },
  });

  // Verify 2D SVG & DXF contain EMBELLISH registration marks for both ornaments
  const svg = await rt.vfs.readText('/out/project.svg');
  assert.ok(svg.includes('id="EMBELLISH"'), 'SVG should contain EMBELLISH registration layer');
  assert.ok(svg.includes(`data-ornament="${badge.id}"`));
  assert.ok(svg.includes(`data-ornament="${rosette.id}"`));
  const dxf = await rt.vfs.readText('/out/project.dxf');
  assert.ok(dxf.includes('EMBELLISH'), 'DXF should contain EMBELLISH layer');

  // Verify VFS /ornaments mount exposes placements.json, library.json, and printable binary STL
  const ornEntries = await rt.vfs.list('/ornaments');
  assert.ok(ornEntries.some((e) => e.name === 'placements.json'));
  assert.ok(ornEntries.some((e) => e.name === 'library.json'));
  const badgeStlBytes = await rt.vfs.readBytes(`/ornaments/stl/${badge.id}.stl`);
  assert.ok(badgeStlBytes.byteLength > 1000, 'VFS should expose printable binary STL for badge');

  // Verify AVBD solver couples the exact 35g + 6g = 41g physical ornament mass and converges stably!
  const solved = physics.solveProEquilibrium({ maxFrames: 90 });
  assert.ok(solved);
  assert.equal(solved.report.converged, true);
  const loadedMassKg = physics.getTotalClothMassKg();
  const deltaMassKg = loadedMassKg - baseMassKg;
  assert.ok(
    Math.abs(deltaMassKg - 0.041) < 1e-4,
    `Expected +0.041kg lumped ornament mass, got +${deltaMassKg.toFixed(6)}kg`,
  );

  // Verify barycentric frame on solved 3D cloth mesh is orthonormal and faces outward away from torso
  const solvedFront = solved.snapshot.panelMeshes.find((m) => m.panelName === 'front_bodice')!;
  const att = findBarycentricAttachment(solvedFront, badge.localXMm, badge.localYMm)!;
  assert.ok(att);
  assert.ok(att.distMm < 1.0);
  const primaryMan = mannequinSvc.getPrimaryMannequin()!;
  const manCenterZ =
    (primaryMan.colliderProxy.bounds.min.z + primaryMan.colliderProxy.bounds.max.z) * 0.5;
  const frame = evaluateSurfaceFrame(solvedFront, att, {
    outwardRef: { kind: 'cylindrical-torso', centerZ: manCenterZ },
    liftMm: badge.liftMm,
  });
  const dotOut = frame.normal[0] * frame.origin[0] + frame.normal[2] * (frame.origin[2] - manCenterZ);
  assert.ok(dotOut > 0, 'Ornament normal must face outward away from torso');
  const dotUV =
    frame.tangentU[0] * frame.bitangentV[0] +
    frame.tangentU[1] * frame.bitangentV[1] +
    frame.tangentU[2] * frame.bitangentV[2];
  assert.ok(Math.abs(dotUV) < 1e-5, 'Surface frame tangentU and bitangentV must be orthogonal');

  // Verify Cordis hot-unload cleanly removes /ornaments mount & EMBELLISH export layer
  await rt.togglePlugin('embellishment', false);
  assert.equal(rt.embellishment, undefined);
  assert.equal(await rt.vfs.exists('/ornaments/placements.json'), false);
  const svgAfterUnload = await rt.vfs.readText('/out/project.svg');
  assert.equal(svgAfterUnload.includes('id="EMBELLISH"'), false);

  await rt.dispose();
});

test('DSH tools, Studio DSH server tool schemas, StudioHistory Undo/Redo, and project bundle preserve ornaments', async () => {
  // 1. Validate all 25 Studio DSH tools compile cleanly under strict @deepseek-ai/dsh-tools schema
  const studioTools = buildStudioTools();
  assert.equal(studioTools.length, 25);
  assert.equal(allowsStudioCommand('list_ornaments'), true);
  assert.equal(allowsStudioCommand('place_ornament'), true);
  assert.equal(allowsStudioCommand('update_ornament'), true);
  assert.equal(allowsStudioCommand('remove_ornament'), true);

  // 2. Headless plugin-dsh ornament tools execute cleanly end-to-end
  const bodiceSource = await readFile(
    resolve(import.meta.dirname, '../examples/apparel/tailored-bodice-block.lunar'),
    'utf8',
  );
  class MockTools extends Service {
    readonly registered: Array<{ name: string; execute: (args: Record<string, unknown>) => Promise<string> }> = [];
    constructor(ctx: Context) {
      super(ctx, 'tools');
    }
    register(tool: { name: string; execute: (args: Record<string, unknown>) => Promise<string> }) {
      this.registered.push(tool);
      return () => {};
    }
  }
  const host = new Context();
  await host.plugin(MockTools);
  const fork = await host.plugin(dshPlugin, {
    initialFiles: { '/src/project.lunar': bodiceSource },
  });
  await host.get('lunar')!.compileFromVfs('/src/project.lunar');
  const tools = (host.get('tools') as MockTools).registered;
  const placeTool = tools.find((t) => t.name === 'lunar_place_ornament')!;
  const updateTool = tools.find((t) => t.name === 'lunar_update_ornament')!;
  const listTool = tools.find((t) => t.name === 'lunar_list_ornaments')!;
  const removeTool = tools.find((t) => t.name === 'lunar_remove_ornament')!;

  const placed = JSON.parse(
    await placeTool.execute({
      panel: 'front_bodice',
      presetId: 'sculpted_rosette',
      sizeMm: 50,
      petals: 9,
      layers: 3,
      colorHex: '#d9777f',
    }),
  );
  assert.equal(placed.ok, true);
  assert.equal(placed.placement.presetId, 'sculpted_rosette');
  assert.equal(placed.placement.presetParams.petals, 9);

  const updated = JSON.parse(
    await updateTool.execute({ id: placed.placement.id, sizeMm: 58, rotationDeg: 25 }),
  );
  assert.equal(updated.placement.sizeMm, 58);
  assert.equal(updated.placement.rotationDeg, 25);

  const listed = JSON.parse(await listTool.execute({}));
  assert.equal(listed.placements.length, 1);

  // 3. Project bundle & StudioHistory round-trip preserve ornaments & custom STL assets
  const embSvc = host.get('embellishment')!;
  const stlBytes = serializeGeometryToBinaryStl(generateBuiltinOrnament('seal_charm'), 30, 'Seal');
  const custom = embSvc.registerCustomStl('my-seal.stl', stlBytes);
  embSvc.addPlacement({ panel: 'front_bodice', kind: 'stl', assetId: custom.id, localXMm: 90, localYMm: 140 });
  const stateWithTwo = embSvc.getState();

  const bundleJson = serializeProjectBundle({
    exampleId: 'tailored-bodice-block',
    projectLabel: 'Tailored Linen Bodice Block',
    source: bodiceSource,
    mannequinPreset: 'female-m',
    mannequinMeasurements: {},
    armDisplayMode: 'off',
    patternDraftOverrides: { schemaVersion: 'lunarstitch.pattern-draft/1', panels: {} },
    embellishments: stateWithTwo,
  });
  const parsedBundle = parseProjectBundle(bundleJson);
  assert.equal(parsedBundle.embellishments?.placements.length, 2);
  assert.ok(parsedBundle.embellishments?.customAssets[custom.id]);

  const history = new StudioHistory();
  const snapA: StudioSnapshot = {
    source: bodiceSource,
    mannequinPreset: null,
    mannequinMeasurements: {},
    armDisplayMode: 'off',
    embellishments: { schemaVersion: 'lunarstitch.embellishments/1', placements: [], customAssets: {} },
  };
  const snapB: StudioSnapshot = {
    ...snapA,
    embellishments: stateWithTwo,
  };
  assert.equal(history.push(snapA, snapB, 'Pin ornaments', 'user'), true);
  const undone = history.undo();
  assert.equal(undone?.snapshot.embellishments?.placements.length, 0);
  const redone = history.redo();
  assert.equal(redone?.snapshot.embellishments?.placements.length, 2);

  const removed = JSON.parse(await removeTool.execute({ clearAll: true }));
  assert.equal(removed.remaining, 0);

  await fork.dispose();
});

test('Atelier Shiba Dog Coat compiles cleanly on parametric canine Shiba Inu form with 0 collisions and converged AVBD physics', async () => {
  const dogCoatSource = await readFile(
    resolve(import.meta.dirname, '../examples/apparel/atelier-shiba-dog-coat.lunar'),
    'utf8',
  );
  const rt = createLunarRuntime({
    initialFiles: { '/src/project.lunar': dogCoatSource },
    autoCompile: false,
  });
  await rt.ready;
  const compiled = await rt.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(compiled.ok, true);
  assert.equal(compiled.diagnostics.length, 0);

  const man = rt.mannequin!.getPrimaryMannequin()!;
  assert.equal(man.species, 'canine');
  assert.equal(man.preset, 'dog-m');
  assert.ok((man.accentVisuals?.woodMesh.indices.length ?? 0) > 1000);
  assert.ok((man.colliderProxy.canineSlices?.length ?? 0) >= 40);

  // Pin Shiba Inu Atelier Badge onto left upper flank of coat_body
  const badge = rt.embellishment!.addPlacement({
    panel: 'coat_body',
    presetId: 'shiba_badge',
    localXMm: 98,
    localYMm: 266,
    sizeMm: 30,
    rotationDeg: -90,
    massGrams: 14,
  });

  // Verify stepless cast-brass tri_glide strap sliders & 2D cut/tail-allowance exports
  const ir = compiled.ir!;
  assert.equal(ir.closures.chest_clasp?.kind, 'tri_glide');
  assert.equal(ir.closures.chest_clasp?.hardwareWidthMm, 46);
  assert.equal(ir.closures.chest_clasp?.adjustRangeMm, 88);
  assert.equal(ir.closures.chest_clasp?.tailAllowanceMm, 18);
  assert.equal(ir.closures.belly_clasp?.kind, 'tri_glide');
  assert.equal(ir.closures.belly_clasp?.hardwareWidthMm, 46);
  assert.equal(ir.closures.belly_clasp?.adjustRangeMm, 120);
  assert.equal(ir.closures.belly_clasp?.tailAllowanceMm, 20);

  const svgText = await rt.vfs.readText('/out/project.svg');
  assert.ok(svgText.includes('data-closure-kind="tri_glide"'), '2D SVG should emit tri_glide closure marks');
  assert.ok(svgText.includes('cl-tg-frame-belly_clasp-a'), '2D SVG should draw rectangular tri-glide frame');
  assert.ok(svgText.includes('cl-tg-slot0-belly_clasp-a'), '2D SVG should draw tri-glide slot 0');
  assert.ok(svgText.includes('cl-tg-slot1-belly_clasp-a'), '2D SVG should draw tri-glide slot 1');
  assert.ok(svgText.includes('cl-tg-track-belly_clasp-a'), '2D SVG should draw adjustment travel track');
  assert.ok(svgText.includes('cl-tg-fold-belly_clasp-a'), '2D SVG should mark 2D fold-return tail allowance');
  assert.ok(svgText.includes('cl-tg-keeper-loop-belly_clasp-b'), '2D SVG should mark sewn belt-keeper loop on panel B');
  const dxfText = await rt.vfs.readText('/out/project.dxf');
  assert.ok(dxfText.includes('\nHARDWARE\n'), '2D DXF should emit HARDWARE layer for tri_glide');

  const solved = rt.physics!.solveProEquilibrium({ maxFrames: 180 })!;
  assert.equal(solved.report.converged, true);
  assert.ok(
    solved.snapshot.seamGapSummary.meanGapMm <= 0.15,
    `expected tight post-Pro dog coat seams (<=0.15mm), got ${solved.snapshot.seamGapSummary.meanGapMm}mm`,
  );
  assert.equal(solved.snapshot.collisionAudit?.totalPenetratingVertices, 0);

  // Guard against turn-down collar forward-buckling / sawtooth fold along center-back
  const collarMesh = solved.snapshot.panelMeshes.find((p) => p.panelName === 'collar');
  const collarIr = ir.panels.collar;
  assert.ok(collarMesh && collarIr);
  const collarCenterX =
    (Math.min(...(collarIr.sewOutline ?? collarIr.outline).map((p) => p.x)) +
      Math.max(...(collarIr.sewOutline ?? collarIr.outline).map((p) => p.x))) *
    0.5;
  const collarMidRows: Array<{ ly: number; z: number }> = [];
  for (let i = 0; i * 2 + 1 < collarMesh.panelCoordsMm.length; i += 1) {
    const px = collarIr.x + collarMesh.panelCoordsMm[i * 2];
    const py = collarMesh.panelCoordsMm[i * 2 + 1];
    if (Math.abs(px - collarCenterX) < 12) {
      collarMidRows.push({ ly: py, z: collarMesh.positions[i * 3 + 2] });
    }
  }
  collarMidRows.sort((a, b) => a.ly - b.ly);
  assert.ok(collarMidRows.length >= 3);
  for (let k = 1; k < collarMidRows.length; k += 1) {
    const fwdFlipMm = (collarMidRows[k].z - collarMidRows[k - 1].z) * 1000;
    assert.ok(
      fwdFlipMm < 1.5,
      `turn-down collar buckled forward (+${fwdFlipMm.toFixed(2)}mm) along center-back`,
    );
  }

  // Verify live stepless effective working length adjustment in-place without resetting draped cloth
  rt.physics!.setMode('interactive');
  rt.physics!.initializeFromScene({ mode: 'interactive' });
  rt.physics!.stepMany(55);
  const tightSnap = rt.physics!.setClosureAdjustment('belly_clasp', -60)!;
  const tightBelly = tightSnap.closureStates?.find((c) => c.name === 'belly_clasp');
  assert.equal(tightBelly?.activeOffsetMm, -60);
  assert.equal(tightBelly?.effectiveLengthMm, 180);
  assert.equal(tightBelly?.cutLengthMm, 320);
  assert.equal(tightBelly?.tailLengthMm, 140);
  assert.equal((tightBelly?.effectiveLengthMm ?? 0) + (tightBelly?.tailLengthMm ?? 0), tightBelly?.cutLengthMm);
  const afterTight = rt.physics!.stepMany(70)!;
  const tightTension = afterTight.closureStates?.find((c) => c.name === 'belly_clasp')?.tensionN ?? 0;

  const looseSnap = rt.physics!.setClosureAdjustment('belly_clasp', +60)!;
  const looseBelly = looseSnap.closureStates?.find((c) => c.name === 'belly_clasp');
  assert.equal(looseBelly?.effectiveLengthMm, 300);
  assert.equal(looseBelly?.tailLengthMm, 20);
  const afterLoose = rt.physics!.stepMany(70)!;
  const looseTension = afterLoose.closureStates?.find((c) => c.name === 'belly_clasp')?.tensionN ?? 0;
  assert.ok(
    tightTension > looseTension,
    `Tight (-60mm, 180mm) belt tension (${tightTension.toFixed(2)}N) should exceed Loose (+60mm, 300mm) (${looseTension.toFixed(2)}N)`,
  );

  // Verify independent single-buckle release/fasten (`setClosureEngaged`) leaves sibling buckle engaged
  const relChest = rt.physics!.setClosureEngaged('chest_clasp', false)!;
  assert.equal(relChest.closureStates?.find((c) => c.name === 'chest_clasp')?.engaged, false);
  assert.equal(relChest.closureStates?.find((c) => c.name === 'belly_clasp')?.engaged, true);
  rt.physics!.setClosureEngaged('chest_clasp', true);

  // Verify standalone `tack_button` closure kind remains independently supported alongside `tri_glide`
  const tackSource = dogCoatSource.replace(
    /kind = tri_glide;/g,
    'kind = tack_button;\n    slots = 3;\n    stack_thickness = 3.2mm;',
  );
  await rt.vfs.writeText('/src/tack-check.lunar', tackSource);
  const tackCompiled = await rt.lunar.compileFromVfs('/src/tack-check.lunar');
  assert.equal(tackCompiled.ok, true);
  assert.equal(tackCompiled.ir?.closures.belly_clasp?.kind, 'tack_button');
  assert.equal(tackCompiled.ir?.closures.belly_clasp?.slots, 3);
  const tackSvg = await rt.vfs.readText('/out/project.svg');
  assert.ok(tackSvg.includes('cl-bh-slit-belly_clasp-a-0') && tackSvg.includes('cl-tb-outer-belly_clasp-b'));

  // Verify badge normal points strictly outward away from Shiba spine (+X flank)
  const solvedCoat = solved.snapshot.panelMeshes.find((m) => m.panelName === 'coat_body')!;
  const att = findBarycentricAttachment(solvedCoat, badge.localXMm, badge.localYMm)!;
  const midTorsoY = man.landmarks.cf_bust.position.y;
  const frame = evaluateSurfaceFrame(solvedCoat, att, {
    outwardRef: { kind: 'cylindrical-spine', centerY: midTorsoY },
    rotationDeg: badge.rotationDeg,
  });
  const dotOut = frame.normal[0] * frame.origin[0] + frame.normal[1] * (frame.origin[1] - midTorsoY);
  assert.ok(dotOut > 0, 'Shiba badge normal must face strictly outward away from dog spine');
  // At rotationDeg = -90 on left flank, local +Y (bitangentV) should point upward (+Y) so Shiba ears face up!
  assert.ok(frame.bitangentV[1] > 0.7, `Shiba badge ears should point upward (+Y), got bitangentV=${frame.bitangentV}`);

  await rt.dispose();
});
