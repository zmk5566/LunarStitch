import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createLunarRuntime } from '@lunarstitch/plugin-dsh';
import { detectStudioHostMode } from '../apps/studio/src/host-mode.ts';
import { isDesignerPatternParam } from '../apps/studio/src/atelier-presets.ts';
import {
  clampNumber,
  DEFAULT_WORKSPACE_LAYOUT,
  LAYOUT_LIMITS,
} from '../apps/studio/src/workspace-layout.ts';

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
