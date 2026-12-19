import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createLunarRuntime, forkMaterialForPanelIfShared, patchLunarBlockProperty } from '@lunarstitch/plugin-dsh';
import { detectStudioHostMode } from '../apps/studio/src/host-mode.ts';
import {
  computeParamSliderBounds,
  findMatchingMaterialPreset,
  isDesignerPatternParam,
  isParamReferencedInSource,
} from '../apps/studio/src/atelier-presets.ts';
import {
  clampNumber,
  DEFAULT_WORKSPACE_LAYOUT,
  LAYOUT_LIMITS,
} from '../apps/studio/src/workspace-layout.ts';
import { StudioHistory, type StudioSnapshot } from '../apps/studio/src/edit-history.ts';
import {
  applyPattern2DHandleValue,
  computePattern2DHandles,
} from '../apps/studio/src/pattern-2d-handles.ts';

test('detectStudioHostMode selects standalone vs dsh-plugin across URL, iframe, and global signals', () => {
  // Default desktop browser standalone session
  assert.equal(
    detectStudioHostMode({ search: '', isIframe: false, globalDshFlag: false }),
    'standalone',
  );

  // Explicit URL query signals for DeepSeek Harness embedding
  assert.equal(
    detectStudioHostMode({ search: '?host=dsh', isIframe: false, globalDshFlag: false }),
    'dsh-plugin',
  );
  assert.equal(
    detectStudioHostMode({ search: '?embed=dsh', isIframe: false, globalDshFlag: false }),
    'dsh-plugin',
  );
  assert.equal(
    detectStudioHostMode({ search: '?mode=plugin', isIframe: false, globalDshFlag: false }),
    'dsh-plugin',
  );
  assert.equal(
    detectStudioHostMode({ search: '?chat=off', isIframe: false, globalDshFlag: false }),
    'dsh-plugin',
  );

  // Automatic iframe and global runtime flag detection
  assert.equal(
    detectStudioHostMode({ search: '', isIframe: true, globalDshFlag: false }),
    'dsh-plugin',
  );
  assert.equal(
    detectStudioHostMode({ search: '', isIframe: false, globalDshFlag: true }),
    'dsh-plugin',
  );

  // Explicit chat=on or host=standalone overrides iframe embedding when requested
  assert.equal(
    detectStudioHostMode({ search: '?chat=on', isIframe: true, globalDshFlag: true }),
    'standalone',
  );
  assert.equal(
    detectStudioHostMode({
      explicit: 'dsh-plugin',
      search: '?chat=on',
      isIframe: false,
      globalDshFlag: false,
    }),
    'dsh-plugin',
  );
});

test('workspace layout defaults start calm and clamp pane dimensions safely', () => {
  assert.equal(DEFAULT_WORKSPACE_LAYOUT.techMode, false);
  assert.equal(DEFAULT_WORKSPACE_LAYOUT.centerView, 'split');
  assert.equal(DEFAULT_WORKSPACE_LAYOUT.leftOpen, true);
  assert.equal(DEFAULT_WORKSPACE_LAYOUT.rightOpen, true);

  assert.equal(clampNumber(100, LAYOUT_LIMITS.leftMin, LAYOUT_LIMITS.leftMax), LAYOUT_LIMITS.leftMin);
  assert.equal(clampNumber(999, LAYOUT_LIMITS.rightMin, LAYOUT_LIMITS.rightMax), LAYOUT_LIMITS.rightMax);
  assert.equal(clampNumber(0.55, LAYOUT_LIMITS.splitMin, LAYOUT_LIMITS.splitMax), 0.55);
  assert.equal(clampNumber(Number.NaN, 200, 400), 200);
});

test('isDesignerPatternParam filters out mannequin body measurements and internal drafting helpers', () => {
  assert.equal(isDesignerPatternParam('bust_ease'), true);
  assert.equal(isDesignerPatternParam('shirt_drop'), true);
  assert.equal(isDesignerPatternParam('sleeve_length'), true);
  assert.equal(isDesignerPatternParam('finished_width'), true);

  assert.equal(isDesignerPatternParam('bust_circ'), false);
  assert.equal(isDesignerPatternParam('waist_circ'), false);
  assert.equal(isDesignerPatternParam('torso_len'), false);
  assert.equal(isDesignerPatternParam('bust_arc_ease'), false);
  assert.equal(isDesignerPatternParam('panel_gap'), false);
});

test('resizing mannequin body preserves true 2D garment dimensions and shows honest fit mismatch in 3D pre-wrap', async () => {
  const bodiceSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'examples/apparel/tailored-bodice-block.lunar'),
    'utf8',
  );
  const runtime = createLunarRuntime({
    initialFiles: { '/src/project.lunar': bodiceSrc },
    autoCompile: false,
  });
  await runtime.ready;
  const compiledM = await runtime.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(compiledM.ok, true);
  const patternWidthM = compiledM.ir!.panels.front_bodice.width;

  const seamAuditM = runtime.mannequin!.getSeamAudit()!;
  const frontMeshM = runtime.mannequin!.getPanelMeshes().find((p) => p.panelName === 'front_bodice')!;
  const spanY = (positions: number[]) => {
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 1; i < positions.length; i += 3) {
      if (positions[i] < minY) minY = positions[i];
      if (positions[i] > maxY) maxY = positions[i];
    }
    return maxY - minY;
  };
  const heightM = spanY(frontMeshM.positions);

  // Switch mannequin to XL — 2D pattern stays identical, vertical length stays true,
  // and side seams honestly open because an M bodice cannot wrap all the way around XL!
  runtime.mannequin!.setPresetOverride('female-xl');
  const frontMeshXL = runtime.mannequin!.getPanelMeshes().find((p) => p.panelName === 'front_bodice')!;
  const seamAuditXL = runtime.mannequin!.getSeamAudit()!;
  const heightXL = spanY(frontMeshXL.positions);

  assert.equal(runtime.lunar.getActiveIr()!.panels.front_bodice.width, patternWidthM);
  assert.ok(
    Math.abs(heightXL - heightM) < 0.015,
    `Garment height should stay physically invariant across M (${heightM.toFixed(3)}m) and XL (${heightXL.toFixed(3)}m)`,
  );
  assert.ok(
    seamAuditXL.globalMeanGapMm > seamAuditM.globalMeanGapMm + 15,
    `Putting M bodice on XL mannequin should reveal an honest side-seam gap (M=${seamAuditM.globalMeanGapMm.toFixed(1)}mm vs XL=${seamAuditXL.globalMeanGapMm.toFixed(1)}mm)`,
  );

  // Custom mannequin measurement override works cleanly without mutating the 2D pattern
  runtime.mannequin!.setPresetOverride('female-m');
  runtime.mannequin!.setMeasurementOverrides({ bust: 1020 });
  const customBody = runtime.mannequin!.getPrimaryMannequin()!;
  assert.equal(customBody.measurementsMm.bust, 1020);
  assert.equal(runtime.mannequin!.hasCustomBodyOverrides(), true);
  assert.equal(runtime.lunar.getActiveIr()!.panels.front_bodice.width, patternWidthM);

  await runtime.dispose();
});

test('forkMaterialForPanelIfShared isolates single-panel edits without changing sibling panels across garments and leather', async () => {
  const cases = [
    { file: 'examples/apparel/tailored-bodice-block.lunar', target: 'front_bodice', sibling: 'back_bodice' },
    { file: 'examples/apparel/tailored-short-sleeve-top.lunar', target: 'sleeve_left', sibling: 'front_bodice' },
    { file: 'examples/apparel/mens-short-sleeve-work-shirt.lunar', target: 'front_left', sibling: 'front_right' },
    { file: 'examples/apparel/layered-shirt-vest-ensemble.lunar', target: 'vest_front', sibling: 'vest_back' },
    { file: 'examples/apparel/a-line-skirt.lunar', target: 'skirt_front', sibling: 'skirt_back' },
    { file: 'examples/apparel/draped-collar-capelet.lunar', target: 'capelet_front', sibling: 'capelet_back' },
    { file: 'examples/leather/macbook-13-sleeve.lunar', target: 'front', sibling: 'back' },
    { file: 'examples/leather/lunar-mini-satchel-220.lunar', target: 'flap', sibling: 'front' },
    { file: 'examples/leather/lunar-accordion-zip-bag.lunar', target: 'front_wall', sibling: 'back_wall' },
  ];

  for (const c of cases) {
    const src = fs.readFileSync(path.resolve(process.cwd(), c.file), 'utf8');
    const runtime = createLunarRuntime({
      initialFiles: { '/src/project.lunar': src },
      autoCompile: false,
    });
    await runtime.ready;
    const before = await runtime.lunar.compileFromVfs('/src/project.lunar');
    assert.equal(before.ok, true, `${c.file} should compile initially`);
    const origMat = before.ir!.panels[c.target].material;
    assert.equal(before.ir!.panels[c.sibling].material, origMat);

    // Fork ONLY the selected panel's material and tint it terracotta
    const forked = forkMaterialForPanelIfShared(src, before.ir!, c.target);
    assert.equal(forked.forked, true, `${c.file}:${c.target} should fork from shared material`);
    assert.notEqual(forked.materialName, origMat);

    const patched = patchLunarBlockProperty(
      forked.source,
      'material',
      forked.materialName,
      'base_color',
      '"#A5553C"',
    );
    await runtime.vfs.writeText('/src/project.lunar', patched);
    const after = await runtime.lunar.compileFromVfs('/src/project.lunar');
    assert.equal(after.ok, true, `${c.file} should compile cleanly after per-panel material fork`);

    assert.equal(after.ir!.panels[c.target].material, forked.materialName);
    assert.equal(after.ir!.panels[c.sibling].material, origMat, `${c.sibling} must stay untouched`);

    // Second edit on the already-isolated panel must NOT fork again
    const second = forkMaterialForPanelIfShared(patched, after.ir!, c.target);
    assert.equal(second.forked, false);
    assert.equal(second.materialName, forked.materialName);

    await runtime.dispose();
  }
});

test('negative ease slider bounds, unused param filtering, and material preset matching work across garments', () => {
  // DIS Fit-Study Studio Vest has bust_ease = -24mm (previously caused min=1 > max=-31!)
  const negBounds = computeParamSliderBounds('bust_ease', -24);
  assert.ok(negBounds.min < -24 && negBounds.max > 50, `Expected valid range around -24, got ${JSON.stringify(negBounds)}`);

  // Draped Circular Capelet declares unused constant params that should not show dead sliders
  const capeSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'examples/apparel/draped-collar-capelet.lunar'),
    'utf8',
  );
  assert.equal(isParamReferencedInSource(capeSrc, 'cape_neck_radius'), false);
  assert.equal(isParamReferencedInSource(capeSrc, 'seam_allowance'), true);

  // Material preset lookup identifies Leather Suede accurately regardless of block identifier
  const suede = findMatchingMaterialPreset('leather.soft@1', 'scalar-only@1');
  assert.equal(suede?.label, 'Suede');
  assert.equal(suede?.domain, 'leather');
});

test('StudioHistory supports undo, redo, branch truncation, rapid coalescing, and timeline jumpTo', () => {
  const hist = new StudioHistory({ maxEntries: 10, coalesceWindowMs: 500 });
  const snap = (source: string, preset: string | null = null): StudioSnapshot => ({
    source,
    mannequinPreset: preset,
    mannequinMeasurements: {},
    armDisplayMode: 'off',
  });

  const s0 = snap('v0');
  const s1 = snap('v1');
  const s2 = snap('v2', 'female-l');
  const s3 = snap('v3', 'female-l');

  assert.equal(hist.canUndo(), false);
  assert.equal(hist.canRedo(), false);

  // No-op push is ignored
  assert.equal(hist.push(s0, snap('v0'), 'No-op', 'user', undefined, 1000), false);

  assert.equal(hist.push(s0, s1, 'Color → #A05030', 'user', 'mat-color:shell', 1000), true);
  assert.equal(hist.getEntries().length, 1);

  // Rapid continuous drag with same coalesceKey merges into the single entry
  assert.equal(hist.push(s1, s2, 'Color → #B06040', 'user', 'mat-color:shell', 1200), true);
  assert.equal(hist.getEntries().length, 1);
  assert.equal(hist.getUndoLabel(), 'Color → #B06040');

  // Later edit outside coalesce window pushes a separate assistant step
  assert.equal(hist.push(s2, s3, 'AI Ease Refinement', 'assistant', undefined, 2500), true);
  assert.equal(hist.getEntries().length, 2);
  assert.equal(hist.getCursor(), 2);

  // Undo twice back to original
  const u1 = hist.undo();
  assert.equal(u1?.snapshot.source, 'v2');
  assert.equal(hist.canRedo(), true);
  assert.equal(hist.getRedoLabel(), 'AI Ease Refinement');

  const u2 = hist.undo();
  assert.equal(u2?.snapshot.source, 'v0');
  assert.equal(u2?.snapshot.mannequinPreset, null);
  assert.equal(hist.canUndo(), false);

  // Jump directly to step 2
  const j2 = hist.jumpTo(2);
  assert.equal(j2?.source, 'v3');
  assert.equal(hist.getCursor(), 2);

  // Undo to step 1 and branch with a new edit -> truncates old redo tail
  hist.undo();
  const sBranch = snap('v-branch', 'female-l');
  hist.push(s2, sBranch, '2D Bust Ease → 68mm', 'user', undefined, 4000);
  assert.equal(hist.getEntries().length, 2);
  assert.equal(hist.canRedo(), false);
  assert.equal(hist.getUndoLabel(), '2D Bust Ease → 68mm');

  // Jump back to Original (cursor 0)
  const j0 = hist.jumpTo(0);
  assert.equal(j0?.source, 'v0');
  assert.equal(hist.getCursor(), 0);
  assert.equal(hist.canRedo(), true);
});

test('computePattern2DHandles and applyPattern2DHandleValue reshape apparel and leather patterns cleanly', async () => {
  const cases: Array<{
    file: string;
    panel: string;
    expectedLabels: string[];
    dragLabel: string;
    deltaMm: number;
    checkDim: 'width' | 'height' | 'source';
  }> = [
    {
      file: 'examples/apparel/tailored-bodice-block.lunar',
      panel: 'front_bodice',
      expectedLabels: ['Bust Ease', 'Garment Length', 'Neckline Drop'],
      dragLabel: 'Bust Ease',
      deltaMm: 24,
      checkDim: 'width',
    },
    {
      file: 'examples/apparel/mens-short-sleeve-work-shirt.lunar',
      panel: 'front_left',
      expectedLabels: ['Chest Ease', 'Shirt Length'],
      dragLabel: 'Shirt Length',
      deltaMm: 30,
      checkDim: 'height',
    },
    {
      file: 'examples/apparel/mens-short-sleeve-work-shirt.lunar',
      panel: 'sleeve_left',
      expectedLabels: ['Sleeve Width', 'Cuff Width', 'Sleeve Length'],
      dragLabel: 'Sleeve Length',
      deltaMm: 40,
      checkDim: 'height',
    },
    {
      file: 'examples/apparel/a-line-skirt.lunar',
      panel: 'skirt_front',
      expectedLabels: ['Hem Sweep', 'Skirt Length'],
      dragLabel: 'Skirt Length',
      deltaMm: 60,
      checkDim: 'height',
    },
    {
      file: 'examples/apparel/dis-fit-study-vest.lunar',
      panel: 'front_bodice',
      expectedLabels: ['Bust Ease', 'Garment Length', 'Neckline Drop'],
      dragLabel: 'Bust Ease',
      deltaMm: 36,
      checkDim: 'width',
    },
    {
      file: 'examples/leather/lunar-mini-satchel-220.lunar',
      panel: 'front',
      expectedLabels: ['Bag Width', 'Bag Height'],
      dragLabel: 'Bag Width',
      deltaMm: 24,
      checkDim: 'width',
    },
  ];

  for (const c of cases) {
    const src = fs.readFileSync(path.resolve(process.cwd(), c.file), 'utf8');
    const runtime = createLunarRuntime({
      initialFiles: { '/src/project.lunar': src },
      autoCompile: false,
    });
    await runtime.ready;
    const before = await runtime.lunar.compileFromVfs('/src/project.lunar');
    assert.equal(before.ok, true, `${c.file} should compile`);

    const handles = computePattern2DHandles(before.ir!, src, c.panel);
    const labels = handles.map((h) => h.label);
    for (const expected of c.expectedLabels) {
      assert.ok(
        labels.includes(expected),
        `${c.file}:${c.panel} expected handle "${expected}", got [${labels.join(', ')}]`,
      );
    }

    const targetHandle = handles.find((h) => h.label === c.dragLabel)!;
    const nextVal = targetHandle.currentValueMm + c.deltaMm;
    const patched = applyPattern2DHandleValue(src, targetHandle, nextVal);
    assert.notEqual(patched, src, `${c.file}:${c.dragLabel} should modify .lunar source`);

    await runtime.vfs.writeText('/src/project.lunar', patched);
    const after = await runtime.lunar.compileFromVfs('/src/project.lunar');
    assert.equal(after.ok, true, `${c.file} should compile cleanly after dragging ${c.dragLabel}`);

    if (c.checkDim === 'width') {
      assert.ok(
        after.ir!.panels[c.panel].width > before.ir!.panels[c.panel].width + 2,
        `${c.file}:${c.panel} width should increase after +${c.deltaMm}mm drag on ${c.dragLabel}`,
      );
    } else if (c.checkDim === 'height') {
      assert.ok(
        after.ir!.panels[c.panel].height > before.ir!.panels[c.panel].height + 5,
        `${c.file}:${c.panel} height should increase after +${c.deltaMm}mm drag on ${c.dragLabel}`,
      );
    }

    await runtime.dispose();
  }
});

test('Tailored Studio Waistcoat rename and designer descriptions exist for all studio examples', () => {
  const vestSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'examples/apparel/dis-fit-study-vest.lunar'),
    'utf8',
  );
  assert.ok(vestSrc.includes('project "Tailored Studio Waistcoat"'));
  assert.equal(vestSrc.includes('DIS Fit-Study Studio Vest'), false);

  const examplesSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'apps/studio/src/examples.ts'),
    'utf8',
  );
  assert.ok(examplesSrc.includes("label: 'Tailored Studio Waistcoat'"));
  assert.equal(examplesSrc.includes('DIS Fit-Study Studio Vest'), false);
  const descMatches = examplesSrc.match(/^\s+description:\s*\n?\s*'/gm) ?? [];
  const craftMatches = examplesSrc.match(/^\s+craftNote:\s*\n?\s*'/gm) ?? [];
  assert.equal(descMatches.length, 10, 'All 10 studio examples should have a description');
  assert.equal(craftMatches.length, 10, 'All 10 studio examples should have a craftNote');
});
