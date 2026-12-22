import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createLunarRuntime, forkMaterialForPanelIfShared, patchLunarBlockProperty } from '@lunarstitch/plugin-dsh';
import { detectStudioHostMode, subscribeDshHostBridge } from '../apps/studio/src/host-mode.ts';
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
  createEmptyDraftOverrides,
  type PatternDraftOverrides,
} from '@lunarstitch/plugin-pattern-editor';
import {
  parseProjectBundle,
  serializeProjectBundle,
} from '../apps/studio/src/project-bundle.ts';
import {
  detectInitialLocale,
  formatLocalizedRelativeTime,
  formatLocalizedRetention,
  LOCALE_OPTIONS,
  STUDIO_STRINGS,
  type StudioLocale,
} from '../apps/studio/src/i18n.ts';
import {
  createEmptyGuestWorkspaceIndex,
  deleteGuestProjectPayload,
  encodeSvgPreviewDataUrl,
  formatRelativeTime,
  formatRetentionCountdown,
  GUEST_PROJECT_SCHEMA,
  GUEST_RETENTION_MS,
  GUEST_WORKSPACE_SCHEMA,
  hashTemplateSource,
  loadAndPruneGuestWorkspace,
  parseGuestWorkspaceIndex,
  pruneExpiredGuestProjects,
  readGuestProjectPayload,
  saveGuestWorkspaceIndex,
  styleBlueprintSvgForPreview,
  writeGuestProjectPayload,
  type GuestProjectPayload,
  type GuestWorkspaceIndex,
} from '../apps/studio/src/workspace-projects.ts';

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

test('subscribeDshHostBridge handles dsh:host-ready handshake and bi-directional lunarstitch:command postMessage round-trip', async () => {
  const prevWin = (globalThis as Record<string, unknown>).window;
  const listeners = new Map<string, Set<(ev: MessageEvent) => void>>();
  const postedToParent: unknown[] = [];
  const fakeParent = {
    postMessage(payload: unknown) {
      postedToParent.push(payload);
    },
  };
  const fakeWin: Record<string, unknown> = {
    parent: fakeParent,
    addEventListener(type: string, fn: (ev: MessageEvent) => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: (ev: MessageEvent) => void) {
      listeners.get(type)?.delete(fn);
    },
  };
  (globalThis as Record<string, unknown>).window = fakeWin;

  try {
    let hostDetected = false;
    const executed: unknown[] = [];
    const dispose = subscribeDshHostBridge({
      onHostDetected: () => {
        hostDetected = true;
      },
      onCommand: async (cmd) => {
        executed.push(cmd);
        return { focused: cmd.focusPiece ?? null };
      },
      getState: () => ({ project: 'Test Satchel', projectorOpen: true }),
    });

    // 1. Announced studio-ready to parent iframe
    assert.equal(postedToParent.length, 1);
    assert.equal((postedToParent[0] as { type: string }).type, 'lunarstitch:studio-ready');

    const dispatchMsg = (data: unknown) => {
      for (const fn of listeners.get('message') ?? []) {
        fn({ data, origin: 'http://127.0.0.1:5178', source: fakeParent } as unknown as MessageEvent);
      }
    };

    // 2. Host handshake switches mode
    dispatchMsg({ type: 'dsh:host-ready' });
    assert.equal(hostDetected, true);

    // 3. Incoming command executes and replies with command-result
    dispatchMsg({
      type: 'lunarstitch:command',
      id: 'cmd-42',
      command: { action: 'configure_projector', focusPiece: 'flap' },
    });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(executed.length, 1);
    const reply = postedToParent.find(
      (m) => (m as { type?: string; id?: string }).type === 'lunarstitch:command-result',
    ) as { id: string; ok: boolean; result: { focused: string } };
    assert.ok(reply);
    assert.equal(reply.id, 'cmd-42');
    assert.equal(reply.ok, true);
    assert.equal(reply.result.focused, 'flap');

    // 4. Direct same-origin window bridge works too
    const bridge = fakeWin.__LUNARSTITCH_STUDIO_BRIDGE__ as {
      executeTool: (c: { action: string; focusPiece: string }) => Promise<{ focused: string }>;
      getState: () => { project: string };
    };
    assert.equal(bridge.getState().project, 'Test Satchel');
    const directRes = await bridge.executeTool({ action: 'configure_projector', focusPiece: 'strap' });
    assert.equal(directRes.focused, 'strap');

    dispose();
    assert.equal(fakeWin.__LUNARSTITCH_STUDIO_BRIDGE__, undefined);
  } finally {
    if (prevWin === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = prevWin;
  }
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

test('StudioHistory tracks non-destructive PatternDraftOverrides cleanly across undo/redo', () => {
  const hist = new StudioHistory();
  const baseOv = createEmptyDraftOverrides();
  const editedOv: PatternDraftOverrides = {
    schemaVersion: 'lunarstitch.pattern-draft/1',
    panels: {
      front_bodice: {
        panelName: 'front_bodice',
        nodes: { n3: { dx: 8, dy: -4 } },
        segments: {
          neckline: { dc1x: 0, dc1y: -25, dc2x: 0, dc2y: -25, curved: true },
        },
        darts: {},
      },
    },
  };
  const s0: StudioSnapshot = {
    source: 'v0',
    mannequinPreset: null,
    mannequinMeasurements: {},
    armDisplayMode: 'off',
    patternDraftOverrides: baseOv,
  };
  const s1: StudioSnapshot = {
    ...s0,
    patternDraftOverrides: editedOv,
  };

  assert.equal(hist.push(s0, s1, 'Draft Front Bodice: Neckline curve', 'user'), true);
  assert.equal(hist.canUndo(), true);
  const undone = hist.undo();
  assert.equal(Object.keys(undone!.snapshot.patternDraftOverrides!.panels).length, 0);
  const redone = hist.redo();
  assert.equal(
    redone!.snapshot.patternDraftOverrides!.panels.front_bodice.segments.neckline.dc1y,
    -25,
  );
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
  const petsMatches = examplesSrc.match(/domain:\s*'pets'/g) ?? [];
  assert.equal(descMatches.length, 14, 'All 14 studio examples should have a description');
  assert.equal(craftMatches.length, 14, 'All 14 studio examples should have a craftNote');
  assert.equal(petsMatches.length, 2, 'Both canine examples should be categorized under Pets');
});

test('Project bundle round-trips .lunar source, mannequin overrides, arms, and Draft overrides losslessly', () => {
  const draftOv: PatternDraftOverrides = {
    schemaVersion: 'lunarstitch.pattern-draft/1',
    panels: {
      front_bodice: {
        panelName: 'front_bodice',
        nodes: { n2: { dx: 10, dy: 15 } },
        segments: { neckline: { dc1x: 0, dc1y: -30, dc2x: 0, dc2y: -30, curved: true } },
        darts: { front_waist_left: { dBaseX: 0, dBaseY: 0, dApexX: 0, dApexY: 20, dWidthMm: 6 } },
      },
    },
  };
  const json = serializeProjectBundle({
    exampleId: 'tailored-bodice',
    projectLabel: 'Tailored Linen Bodice Block',
    source: 'lunarstitch 0.2;\nproject "Test" { units mm; }\n',
    mannequinPreset: 'female-l',
    mannequinMeasurements: { bust: 980, waist: 760 },
    armDisplayMode: 'half',
    patternDraftOverrides: draftOv,
  });

  const parsed = parseProjectBundle(json);
  assert.equal(parsed.exampleId, 'tailored-bodice');
  assert.equal(parsed.mannequinPreset, 'female-l');
  assert.equal(parsed.mannequinMeasurements.bust, 980);
  assert.equal(parsed.armDisplayMode, 'half');
  assert.equal(parsed.patternDraftOverrides.panels.front_bodice.segments.neckline.dc1y, -30);

  assert.throws(() => parseProjectBundle('not json'), /Invalid project file/);
  assert.throws(() => parseProjectBundle('{"schemaVersion":"wrong"}'), /Unsupported project bundle/);
});

test('Studio DSH server plugin defines 31 valid tools and assistant middleware serves live status & config', async () => {
  const { buildStudioTools, allowsStudioCommand } = await import(
    '../apps/studio/server/lunar-studio-plugin/index.mjs'
  );
  const { lunarAssistantPlugin } = await import('../apps/studio/server/assistant.mjs');
  const http = await import('node:http');

  const tools = buildStudioTools();
  assert.equal(tools.length, 31);
  assert.equal(allowsStudioCommand('write_lunar_project'), true);
  assert.equal(allowsStudioCommand('attach_patch'), true);
  assert.equal(allowsStudioCommand('edit_draft_curve'), true);
  assert.equal(allowsStudioCommand('place_ornament'), true);
  assert.equal(allowsStudioCommand('inspect_projector'), true);
  assert.equal(allowsStudioCommand('configure_projector'), true);
  assert.equal(allowsStudioCommand('arrange_projector_piece'), true);
  assert.equal(allowsStudioCommand('manage_projector_scars'), true);
  assert.equal(allowsStudioCommand('inspect_studio'), true);
  assert.equal(allowsStudioCommand('rm_rf_host'), false);

  const plugin = lunarAssistantPlugin({}, { serverDir: path.resolve(process.cwd(), 'apps/studio/server') });
  let middlewareFn: ((req: unknown, res: unknown, next: () => void) => void) | null = null;
  const server = http.createServer((req, res) => {
    if (middlewareFn) {
      middlewareFn(req, res, () => {
        res.writeHead(404);
        res.end();
      });
    }
  });
  plugin.configureServer({
    httpServer: server,
    middlewares: {
      use(fn: (req: unknown, res: unknown, next: () => void) => void) {
        middlewareFn = fn;
      },
    },
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const statusRes = await fetch(`${baseUrl}/api/assistant/status`);
    assert.equal(statusRes.status, 200);
    const status = (await statusRes.json()) as {
      ok: boolean;
      configured: boolean;
      token: string;
      toolCount: number;
    };
    assert.equal(status.ok, true);
    assert.equal(status.configured, false);
    assert.equal(status.toolCount, 31);
    assert.ok(status.token.length >= 32);

    // Reject missing token
    const badRes = await fetch(`${baseUrl}/api/assistant/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'deepseek-chat' }),
    });
    assert.equal(badRes.status, 403);

    // Accept valid token + custom Anthropic-compatible baseUrl
    const okRes = await fetch(`${baseUrl}/api/assistant/config`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-lunar-token': status.token,
      },
      body: JSON.stringify({
        apiKey: 'sk-test-session',
        model: 'claude-sonnet-4-20250514',
        baseUrl: 'https://api.anthropic.com',
      }),
    });
    assert.equal(okRes.status, 200);
    const updated = (await okRes.json()) as { configured: boolean; model: string; baseUrl: string };
    assert.equal(updated.configured, true);
    assert.equal(updated.model, 'claude-sonnet-4-20250514');
    assert.equal(updated.baseUrl, 'https://api.anthropic.com');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Invite-code HttpOnly cookie auth, server key lock, daily quota, and full-site gate protect public VPS hosting', async () => {
  const { lunarAssistantPlugin } = await import('../apps/studio/server/assistant.mjs');
  const http = await import('node:http');

  // 1. Test AI-gated mode (`LUNAR_ACCESS_MODE=ai`) with server-managed API key & daily turn limit
  const aiPlugin = lunarAssistantPlugin(
    {
      LUNAR_NETWORK: '1',
      DEEPSEEK_API_KEY: 'sk-server-managed-secret',
      LUNARSTITCH_MODEL: 'deepseek-flash',
      LUNAR_ACCESS_CODE: 'kr-2026,advisor-2026',
      LUNAR_ACCESS_MODE: 'ai',
      LUNAR_MAX_TURNS_PER_DAY: '2',
    },
    { serverDir: path.resolve(process.cwd(), 'apps/studio/server') },
  );
  let mwAi: ((req: unknown, res: unknown, next: () => void) => void) | null = null;
  const srvAi = http.createServer((req, res) => {
    mwAi?.(req, res, () => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html>studio-app</html>');
    });
  });
  aiPlugin.configureServer({
    httpServer: srvAi,
    middlewares: { use: (fn: (req: unknown, res: unknown, next: () => void) => void) => { mwAi = fn; } },
  });
  await new Promise<void>((resolve) => srvAi.listen(0, '127.0.0.1', () => resolve()));
  const aiAddr = srvAi.address() as { port: number };
  const aiBase = `http://127.0.0.1:${aiAddr.port}`;

  try {
    // Public visitor can load 2D/3D app HTML in `ai` mode
    const homeRes = await fetch(`${aiBase}/`);
    assert.equal(homeRes.status, 200);

    // Unauthenticated /status NEVER leaks token or configured status
    const lockedStatus = (await (await fetch(`${aiBase}/api/assistant/status`)).json()) as {
      accessRequired: boolean;
      authorized: boolean;
      configured: boolean;
      token: string;
      serverManagedKey: boolean;
    };
    assert.equal(lockedStatus.accessRequired, true);
    assert.equal(lockedStatus.authorized, false);
    assert.equal(lockedStatus.configured, false);
    assert.equal(lockedStatus.token, '');
    assert.equal(lockedStatus.serverManagedKey, true);

    // Unauthenticated POST /turn is rejected with 401
    const unauthTurn = await fetch(`${aiBase}/api/assistant/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: '00000000-0000-4000-8000-000000000001', text: 'hi' }),
    });
    assert.equal(unauthTurn.status, 401);

    // Magic invite link (`/?invite=kr-2026`) redirects to `/` and mints HttpOnly SameSite=Lax cookie
    const magicRes = await fetch(`${aiBase}/?invite=kr-2026&view=split`, { redirect: 'manual' });
    assert.equal(magicRes.status, 302);
    assert.equal(magicRes.headers.get('location'), '/?view=split');
    const setCookie = magicRes.headers.get('set-cookie') ?? '';
    assert.ok(setCookie.includes('lunar_access=') && setCookie.includes('HttpOnly') && setCookie.includes('SameSite=Lax'));
    const cookiePair = setCookie.split(';')[0];

    // Authenticated /status with cookie unlocks token + shows serverManagedKey & quota
    const unlockedStatus = (await (
      await fetch(`${aiBase}/api/assistant/status`, { headers: { Cookie: cookiePair } })
    ).json()) as {
      authorized: boolean;
      configured: boolean;
      token: string;
      remainingTurnsToday: number;
      maxTurnsPerDay: number;
    };
    assert.equal(unlockedStatus.authorized, true);
    assert.equal(unlockedStatus.configured, true);
    assert.ok(unlockedStatus.token.length >= 32);
    assert.equal(unlockedStatus.remainingTurnsToday, 2);
    assert.equal(unlockedStatus.maxTurnsPerDay, 2);

    // Server-managed API key & baseUrl CANNOT be overwritten from browser (blocks SSRF key theft!)
    const hijackRes = await fetch(`${aiBase}/api/assistant/config`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookiePair,
        'x-lunar-token': unlockedStatus.token,
      },
      body: JSON.stringify({ baseUrl: 'https://evil.example/steal' }),
    });
    assert.equal(hijackRes.status, 403);

    // Wrong invite code rejected on /unlock (403); valid second code accepted (200 + cookie)
    const badUnlock = await fetch(`${aiBase}/api/assistant/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'wrong-code' }),
    });
    assert.equal(badUnlock.status, 403);

    const goodUnlock = await fetch(`${aiBase}/api/assistant/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'advisor-2026' }),
    });
    assert.equal(goodUnlock.status, 200);
    assert.ok((goodUnlock.headers.get('set-cookie') ?? '').includes('lunar_access='));
  } finally {
    await new Promise<void>((resolve) => srvAi.close(() => resolve()));
  }

  // 2. Test full-site invite gate (`LUNAR_ACCESS_MODE=site`)
  const sitePlugin = lunarAssistantPlugin(
    {
      LUNAR_NETWORK: '1',
      DEEPSEEK_API_KEY: 'sk-server-managed-secret',
      LUNAR_ACCESS_CODE: 'private-team',
      LUNAR_ACCESS_MODE: 'site',
    },
    { serverDir: path.resolve(process.cwd(), 'apps/studio/server') },
  );
  let mwSite: ((req: unknown, res: unknown, next: () => void) => void) | null = null;
  const srvSite = http.createServer((req, res) => {
    mwSite?.(req, res, () => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html>studio-app-unlocked</html>');
    });
  });
  sitePlugin.configureServer({
    httpServer: srvSite,
    middlewares: { use: (fn: (req: unknown, res: unknown, next: () => void) => void) => { mwSite = fn; } },
  });
  await new Promise<void>((resolve) => srvSite.listen(0, '127.0.0.1', () => resolve()));
  const siteAddr = srvSite.address() as { port: number };
  const siteBase = `http://127.0.0.1:${siteAddr.port}`;

  try {
    // Unauthenticated GET / gets 401 Invite Gate HTML
    const blocked = await fetch(`${siteBase}/`);
    assert.equal(blocked.status, 401);
    const gateHtml = await blocked.text();
    assert.ok(gateHtml.includes('Private Preview Access'));

    // Magic link mints cookie, subsequent GET / passes through to Studio HTML!
    const redir = await fetch(`${siteBase}/?invite=private-team`, { redirect: 'manual' });
    assert.equal(redir.status, 302);
    const cookie = (redir.headers.get('set-cookie') ?? '').split(';')[0];
    const allowed = await fetch(`${siteBase}/`, { headers: { Cookie: cookie } });
    assert.equal(allowed.status, 200);
    assert.ok((await allowed.text()).includes('studio-app-unlocked'));
  } finally {
    await new Promise<void>((resolve) => srvSite.close(() => resolve()));
  }
});

test('Guest workspace 120h retention pruner, countdown formatter, and OPFS-style VFS round-trip work cleanly', async () => {
  const now = 1_750_000_000_000;
  const hourMs = 60 * 60 * 1000;

  // Deterministic template hash changes when canonical source changes
  const h1 = hashTemplateSource('project "A" {}');
  const h2 = hashTemplateSource('project "A" {}');
  const h3 = hashTemplateSource('project "B" {}');
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);

  const sampleIndex: GuestWorkspaceIndex = {
    schemaVersion: GUEST_WORKSPACE_SCHEMA,
    autoClean120h: true,
    projects: [
      {
        id: 'fresh_1',
        name: 'Shiba Bandana Copy',
        domain: 'pets',
        sourceTemplateId: 'atelier-shiba-bandana',
        sourceTemplateHash: h1,
        createdAt: now - 10 * hourMs,
        updatedAt: now - 10 * hourMs,
        lastOpenedAt: now - 2 * hourMs,
      },
      {
        id: 'expired_unpinned',
        name: 'Old Unpinned Draft',
        domain: 'apparel',
        sourceTemplateId: 'tailored-bodice',
        sourceTemplateHash: h1,
        createdAt: now - 150 * hourMs,
        updatedAt: now - 140 * hourMs,
        lastOpenedAt: now - 125 * hourMs,
        pinned: false,
      },
      {
        id: 'old_pinned',
        name: 'Pinned Studio Tote',
        domain: 'leather',
        sourceTemplateId: 'lunar-mini-satchel-220',
        sourceTemplateHash: h1,
        createdAt: now - 200 * hourMs,
        updatedAt: now - 190 * hourMs,
        lastOpenedAt: now - 180 * hourMs,
        pinned: true,
      },
    ],
  };

  // Auto-clean ON expires ONLY unpinned items older than 120h
  const pruned = pruneExpiredGuestProjects(sampleIndex, now);
  assert.deepEqual(pruned.expiredIds, ['expired_unpinned']);
  assert.deepEqual(
    pruned.nextIndex.projects.map((p) => p.id),
    ['fresh_1', 'old_pinned'],
  );

  // Auto-clean OFF preserves all Guest projects regardless of age
  const preserved = pruneExpiredGuestProjects({ ...sampleIndex, autoClean120h: false }, now);
  assert.deepEqual(preserved.expiredIds, []);
  assert.equal(preserved.nextIndex.projects.length, 3);

  // Retention countdown labels & urgency flags
  const freshLabel = formatRetentionCountdown(now - 2 * hourMs, true, false, now);
  assert.equal(freshLabel.isUrgent, false);
  assert.match(freshLabel.label, /4d 22h left/);

  const urgentLabel = formatRetentionCountdown(now - (GUEST_RETENTION_MS - 12 * hourMs), true, false, now);
  assert.equal(urgentLabel.isUrgent, true);
  assert.match(urgentLabel.label, /12h left · Export/);

  const pinnedLabel = formatRetentionCountdown(now - 500 * hourMs, true, true, now);
  assert.equal(pinnedLabel.label, 'Kept locally');
  assert.equal(pinnedLabel.isUrgent, false);

  assert.equal(formatRelativeTime(now - 20_000, now), 'Just now');
  assert.equal(formatRelativeTime(now - 3 * hourMs, now), '3h ago');

  // Parse malformed JSON gracefully to default empty index
  const fallback = parseGuestWorkspaceIndex('{bad json');
  assert.deepEqual(fallback, createEmptyGuestWorkspaceIndex(true));

  // Full VFS persistence & startup auto-prune round-trip
  const runtime = createLunarRuntime({ initialFiles: {}, autoCompile: false });
  await runtime.ready;
  await saveGuestWorkspaceIndex(runtime.vfs, sampleIndex);

  const mkPayload = (id: string, name: string): GuestProjectPayload => ({
    schemaVersion: GUEST_PROJECT_SCHEMA,
    id,
    name,
    domain: 'pets',
    sourceTemplateId: 'atelier-shiba-bandana',
    sourceTemplateHash: h1,
    source: 'lunarstitch 0.2;\nproject "Bandana" { units mm; }\n',
    mannequinPreset: 'shiba-inu',
    mannequinMeasurements: { chest: 420 },
    armDisplayMode: 'off',
    patternDraftOverrides: createEmptyDraftOverrides(),
    embellishments: {
      schemaVersion: 'lunarstitch.embellishments/1',
      placements: [],
      customAssets: {},
    },
    thumbnailDataUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
    thumbnail2dDataUrl: 'data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3C%2Fsvg%3E',
  });

  await writeGuestProjectPayload(runtime.vfs, mkPayload('fresh_1', 'Shiba Bandana Copy'));
  await writeGuestProjectPayload(runtime.vfs, mkPayload('expired_unpinned', 'Old Unpinned Draft'));
  await writeGuestProjectPayload(runtime.vfs, mkPayload('old_pinned', 'Pinned Studio Tote'));

  const loaded = await loadAndPruneGuestWorkspace(runtime.vfs, now);
  assert.deepEqual(loaded.expiredIds, ['expired_unpinned']);
  assert.equal(loaded.index.projects.length, 2);

  // Expired item payload was deleted from VFS; active & pinned payloads remain intact
  assert.equal(await readGuestProjectPayload(runtime.vfs, 'expired_unpinned'), null);
  const restoredFresh = await readGuestProjectPayload(runtime.vfs, 'fresh_1');
  assert.equal(restoredFresh?.name, 'Shiba Bandana Copy');
  assert.equal(restoredFresh?.mannequinPreset, 'shiba-inu');
  assert.equal(restoredFresh?.mannequinMeasurements.chest, 420);
  assert.match(restoredFresh?.thumbnailDataUrl ?? '', /^data:image\/webp;base64,/);
  assert.match(restoredFresh?.thumbnail2dDataUrl ?? '', /^data:image\/svg\+xml;/);

  // Blueprint SVG auto-preview styling & encoding helpers
  const samplePatternSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><g id="CUT"><path d="M 0 0 L 200 0 L 200 100 L 0 100 Z"/></g></svg>';
  const styledSvg = styleBlueprintSvgForPreview(samplePatternSvg);
  assert.ok(styledSvg && styledSvg.includes('#f8f4ec') && styledSvg.includes('ls-grid'));
  const encoded2d = encodeSvgPreviewDataUrl(samplePatternSvg);
  assert.match(encoded2d ?? '', /^data:image\/svg\+xml;charset=utf-8,/);
  // Empty canvas SVG with no paths returns null/undefined so blank fallback stays clean
  assert.equal(styleBlueprintSvgForPreview('<svg viewBox="0 0 100 100"></svg>'), null);
  assert.equal(encodeSvgPreviewDataUrl('<svg viewBox="0 0 100 100"></svg>'), undefined);

  // Project bundle preserves optional 3D & 2D thumbnails across serialize/parse
  const bundledJson = serializeProjectBundle({
    exampleId: 'wide-leg-trousers',
    projectLabel: 'Saved Patchwork Trousers',
    source: 'lunarstitch 0.2;\nproject "Trousers" { units mm; }\n',
    mannequinPreset: null,
    mannequinMeasurements: {},
    armDisplayMode: 'off',
    legDisplayMode: 'half',
    patternDraftOverrides: createEmptyDraftOverrides(),
    thumbnailDataUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
    thumbnail2dDataUrl: encoded2d,
  });
  const parsedBundle = parseProjectBundle(bundledJson);
  assert.match(parsedBundle.thumbnailDataUrl ?? '', /^data:image\/webp;base64,/);
  assert.equal(parsedBundle.thumbnail2dDataUrl, encoded2d);

  await deleteGuestProjectPayload(runtime.vfs, 'fresh_1');
  assert.equal(await readGuestProjectPayload(runtime.vfs, 'fresh_1'), null);

  await runtime.dispose();

  // Verify every Starter Example has both a 3D studio render and a 2D pattern blueprint SVG
  const previewDir = path.resolve(process.cwd(), 'apps/studio/public/previews');
  const expectedSlugs = [
    'bodice',
    'short-sleeve-top',
    'mens-work-shirt',
    'layered-ensemble',
    'dis-vest',
    'capelet',
    'skirt',
    'wide-leg-trousers',
    'blank',
    'shiba-bandana',
    'shiba-dog-coat',
    'sleeve',
    'mini',
    'accordion-zip-bag',
  ];
  for (const slug of expectedSlugs) {
    assert.ok(
      fs.statSync(path.join(previewDir, `${slug}-3d.webp`)).size > 1024,
      `Missing or empty 3D preview for ${slug}`,
    );
    assert.ok(
      fs.statSync(path.join(previewDir, `${slug}-2d.svg`)).size > 512,
      `Missing or empty 2D blueprint SVG for ${slug}`,
    );
  }
});

test('Studio i18n supports EN / ZH / KO / MS locale auto-detection and complete localized strings', () => {
  assert.deepEqual(
    LOCALE_OPTIONS.map((o) => o.code),
    ['en', 'zh', 'ko', 'ms'],
  );

  // Navigator language auto-detection & stored override priority
  assert.equal(detectInitialLocale({ stored: null, navigatorLanguage: 'zh-CN' }), 'zh');
  assert.equal(detectInitialLocale({ stored: null, navigatorLanguage: 'zh-TW' }), 'zh');
  assert.equal(detectInitialLocale({ stored: null, navigatorLanguage: 'ko-KR' }), 'ko');
  assert.equal(detectInitialLocale({ stored: null, navigatorLanguage: 'ms-MY' }), 'ms');
  assert.equal(detectInitialLocale({ stored: null, navigatorLanguage: 'id-ID' }), 'ms');
  assert.equal(detectInitialLocale({ stored: null, navigatorLanguage: 'en-US' }), 'en');
  assert.equal(detectInitialLocale({ stored: null, navigatorLanguage: 'fr-FR' }), 'en');
  assert.equal(detectInitialLocale({ stored: 'ko', navigatorLanguage: 'zh-CN' }), 'ko');

  const now = 1_750_000_000_000;
  const hourMs = 60 * 60 * 1000;
  const locales: StudioLocale[] = ['en', 'zh', 'ko', 'ms'];
  for (const loc of locales) {
    const s = STUDIO_STRINGS[loc];
    assert.ok(s.header.viewDraft.length > 0, `${loc}: viewDraft non-empty`);
    assert.ok(s.header.viewProject.length > 0, `${loc}: viewProject non-empty`);
    assert.ok(s.projector.badge.length > 0, `${loc}: projector badge non-empty`);
    assert.ok(s.projector.openPopout.length > 0, `${loc}: projector popout non-empty`);
    assert.ok(s.projector.calibrateMat.length > 0, `${loc}: projector calibrateMat non-empty`);
    assert.ok(s.onboarding.slide1.title.length > 0, `${loc}: slide1 title non-empty`);
    assert.ok(s.onboarding.slide2.card1Title.length > 0, `${loc}: slide2 card1 non-empty`);
    assert.ok(s.onboarding.slide3.card3Title.length > 0, `${loc}: slide3 card3 non-empty`);
    assert.ok(s.resume.prompt('Demo').includes('Demo'), `${loc}: resume prompt interpolates name`);
    assert.ok(s.home.clearGuestData(3).includes('3'), `${loc}: clearGuestData interpolates count`);
    assert.ok(formatLocalizedRelativeTime(now - 2 * hourMs, loc, now).length > 0);
    const urgent = formatLocalizedRetention(now - 110 * hourMs, true, false, loc, now);
    assert.equal(urgent.isUrgent, true);
    assert.ok(urgent.label.length > 0);
    const pinned = formatLocalizedRetention(now - 400 * hourMs, true, true, loc, now);
    assert.equal(pinned.isUrgent, false);
    assert.equal(pinned.label, s.home.keptLocally);
  }
});
