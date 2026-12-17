import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { resolveMaterialTintGain, resolvePanelAppearance } from '@lunarstitch/core';
import { createLunarRuntime } from '@lunarstitch/plugin-dsh';
import { patchLunarBlockProperty } from '../apps/studio/src/source-patcher.ts';

const EXAMPLES_DIR = resolve(import.meta.dirname, '../examples/leather');

const LEGACY_LEATHER_CASES = [
  { file: 'macbook-13-sleeve.lunar', expectedPanels: 2, expectedHoles: 400 },
  { file: 'tapered-tote-bag.lunar', expectedPanels: 6, expectedHoles: 748 },
  { file: 'draped-tote-bag.lunar', expectedPanels: 7, minHoles: 500 },
  { file: 'lunar-courier-13.lunar', expectedPanels: 11, minHoles: 800 },
  { file: 'lunar-mini-satchel-220.lunar', expectedPanels: 6, minHoles: 400 },
];

test('plugin-leather compiles all 5 legacy v1 .lunar leather projects cleanly through VFS', async () => {
  for (const spec of LEGACY_LEATHER_CASES) {
    const source = await readFile(resolve(EXAMPLES_DIR, spec.file), 'utf8');
    const rt = createLunarRuntime({
      initialFiles: { '/src/project.lunar': source },
      autoCompile: false,
    });
    await rt.ready;

    const res = await rt.lunar.compileFromVfs('/src/project.lunar');
    assert.equal(res.ok, true, `${spec.file} failed: ${JSON.stringify(res.diagnostics)}`);
    assert.ok(res.ir);
    assert.equal(Object.keys(res.ir.panels).length, spec.expectedPanels, `${spec.file} panel count`);
    if (spec.expectedHoles !== undefined) {
      assert.equal(res.ir.bom.holesTotal, spec.expectedHoles, `${spec.file} hole count`);
    }
    if (spec.minHoles !== undefined) {
      assert.ok(res.ir.bom.holesTotal >= spec.minHoles, `${spec.file} min holes`);
    }

    // Verify virtual /compiled and /out mounts materialize exact artifacts
    const svg = await rt.vfs.readText('/out/project.svg');
    assert.match(svg, /id="CUT"/);
    assert.match(svg, /id="STITCH_MARK"/);
    assert.match(svg, /id="PUNCH"/);

    const dxf = await rt.vfs.readText('/out/project.dxf');
    assert.match(dxf, /PUNCH/);

    const manifest = await rt.vfs.readJson<{ materials: Array<{ files: Record<string, string> }> }>(
      '/out/fabrication/manifest.json',
    );
    assert.ok(manifest.materials.length >= 1);
    const firstJobHolesPath = `/out/fabrication/${manifest.materials[0].files['holes.json']}`;
    const holesJson = await rt.vfs.readJson<{ holeCount: number }>(firstJobHolesPath);
    assert.ok(holesJson.holeCount > 0);

    await rt.dispose();
  }
});

test('Cordis hot-unload cleanly removes leather plugin capabilities and restores on reload', async () => {
  const source = await readFile(resolve(EXAMPLES_DIR, 'macbook-13-sleeve.lunar'), 'utf8');
  const rt = createLunarRuntime({
    initialFiles: { '/src/project.lunar': source },
    autoCompile: false,
  });
  await rt.ready;

  assert.ok(rt.lunar.listCapabilities().seamTypes.includes('saddle'));

  // Unload plugin-leather: core has zero leather hardcoding so leather .lunar now fails cleanly
  await rt.togglePlugin('leather', false);
  assert.equal(rt.lunar.listCapabilities().seamTypes.includes('saddle'), false);
  const failed = await rt.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(failed.ok, false);
  assert.match(failed.diagnostics[0].message, /Unknown block type 'hole'|Unknown material profile/);

  // Re-enable plugin-leather: compiles again immediately
  await rt.togglePlugin('leather', true);
  const restored = await rt.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(restored.ok, true);
  assert.equal(restored.ir?.bom.holesTotal, 400);

  // Verify 3D <-> Material PBR surface resolution and tint gain neutralization
  const appearance = resolvePanelAppearance(restored.ir!, 'front');
  assert.equal(appearance.material, 'veg_tan');
  assert.equal(appearance.surface?.ref, 'polyhaven.brown-leather@1');
  const gain = resolveMaterialTintGain(appearance.baseColorFactor, appearance.surface);
  for (let c = 0; c < 3; c += 1) {
    const recovered = gain[c] * appearance.surface!.albedoReferenceFactor[c];
    assert.ok(Math.abs(recovered - appearance.baseColorFactor[c]) < 1e-6);
  }

  // Verify Studio live source patching updates grain_angle, base_color, and scalar-only surface cleanly
  let patched = patchLunarBlockProperty(source, 'material', 'veg_tan', 'grain_angle', '45deg');
  patched = patchLunarBlockProperty(patched, 'material', 'veg_tan', 'base_color', '"#3A5F4B"');
  patched = patchLunarBlockProperty(patched, 'material', 'veg_tan', 'surface', '"scalar-only@1"');
  await rt.vfs.writeText('/src/project.lunar', patched);
  const recompiled = await rt.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(recompiled.ok, true, `patched leather failed: ${JSON.stringify(recompiled.diagnostics)}`);
  const updated = resolvePanelAppearance(recompiled.ir!, 'front');
  assert.equal(updated.surface, null);
  assert.ok(Math.abs(updated.grainAngleRad - Math.PI / 4) < 1e-6);

  await rt.dispose();
});
