import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { Context, Service } from '@deepseek-ai/cordis';
import * as dshPlugin from '@lunarstitch/plugin-dsh';
import { createLunarRuntime, GuardedProposalManager } from '@lunarstitch/plugin-dsh';

class MockDshToolsService extends Service {
  readonly registered: Array<{ name: string; execute: (args: Record<string, unknown>) => Promise<string> }> =
    [];

  constructor(ctx: Context) {
    super(ctx, 'tools');
  }

  register(tool: { name: string; execute: (args: Record<string, unknown>) => Promise<string> }) {
    this.registered.push(tool);
    return () => {
      const idx = this.registered.indexOf(tool);
      if (idx !== -1) this.registered.splice(idx, 1);
    };
  }
}

class MockDshSystemPromptService extends Service {
  readonly sections: Array<{ name: string; text: string | ((ctx: unknown) => string) }> = [];
  readonly contexts: Array<{ name: string; text: string | ((ctx: unknown) => string) }> = [];

  constructor(ctx: Context) {
    super(ctx, 'systemPrompt');
  }

  section(entry: { name: string; text: string | ((ctx: unknown) => string) }) {
    this.sections.push(entry);
    return () => {
      const idx = this.sections.indexOf(entry);
      if (idx !== -1) this.sections.splice(idx, 1);
    };
  }

  context(entry: { name: string; text: string | ((ctx: unknown) => string) }) {
    this.contexts.push(entry);
    return () => {
      const idx = this.contexts.indexOf(entry);
      if (idx !== -1) this.contexts.splice(idx, 1);
    };
  }
}

test('plugin-dsh loads directly into a Cordis/DSH host and registers VFS-backed tools', async () => {
  const bodiceSource = await readFile(
    resolve(import.meta.dirname, '../examples/apparel/tailored-bodice-block.lunar'),
    'utf8',
  );

  const host = new Context();
  await host.plugin(MockDshToolsService);
  await host.plugin(MockDshSystemPromptService);
  const dshFork = await host.plugin(dshPlugin, {
    initialFiles: { '/src/project.lunar': bodiceSource },
  });

  const toolsService = host.get('tools') as MockDshToolsService;
  const promptService = host.get('systemPrompt') as MockDshSystemPromptService;
  assert.equal(promptService.sections.some((s) => s.name === 'lunarstitch:atelier-guide'), true);
  assert.equal(promptService.contexts.some((c) => c.name === 'lunarstitch:workspace-state'), true);

  const toolNames = toolsService.registered.map((t) => t.name).sort();
  assert.deepEqual(toolNames, [
    'lunar_apply_proposal',
    'lunar_arrange_projector_piece',
    'lunar_auto_optimize',
    'lunar_configure_projector',
    'lunar_diagnose_fit',
    'lunar_discard_proposal',
    'lunar_edit_draft_curve',
    'lunar_edit_draft_dart',
    'lunar_edit_draft_node',
    'lunar_evaluate_proposal',
    'lunar_export_fabrication',
    'lunar_grade_audit',
    'lunar_inspect_capabilities',
    'lunar_inspect_draft',
    'lunar_inspect_mannequin',
    'lunar_inspect_projector',
    'lunar_list_ornaments',
    'lunar_load_project',
    'lunar_manage_projector_scars',
    'lunar_patch_param',
    'lunar_place_ornament',
    'lunar_propose_edit',
    'lunar_remove_ornament',
    'lunar_render_views',
    'lunar_reset_draft',
    'lunar_set_mannequin',
    'lunar_set_material',
    'lunar_simulate',
    'lunar_update_ornament',
    'lunar_vfs_list',
    'lunar_vfs_read',
    'lunar_write_project',
  ]);

  await host.get('lunar')!.compileFromVfs('/src/project.lunar');

  const capsTool = toolsService.registered.find((t) => t.name === 'lunar_inspect_capabilities')!;
  const caps = JSON.parse(await capsTool.execute({}));
  assert.ok(caps.capabilities.shapes.includes('bodice_front'));
  assert.ok(caps.capabilities.seamTypes.includes('saddle'));
  assert.equal(caps.capabilities.solvers[0].mode, 'dynamic');

  const mannequinTool = toolsService.registered.find((t) => t.name === 'lunar_inspect_mannequin')!;
  const mData = JSON.parse(await mannequinTool.execute({}));
  assert.equal(mData.mannequins.length, 1);
  assert.equal(mData.mannequins[0].name, 'dress_form');

  // Execute closed-loop DSH `lunar_simulate` tool in Pro equilibrium mode
  const simTool = toolsService.registered.find((t) => t.name === 'lunar_simulate')!;
  const simRes = JSON.parse(await simTool.execute({ mode: 'pro', maxFrames: 90, exportBridgeJob: true }));
  assert.equal(simRes.mode, 'pro');
  assert.equal(simRes.converged, true);
  assert.ok(simRes.dartGapSummary.meanGapMm < 0.5);
  assert.ok(simRes.seamGapSummary.meanGapMm < 0.8);
  assert.equal(simRes.proBridgeJob.protocol, 'lunarstitch.pro-bridge@1');

  // Verify dynamic systemPrompt workspace context updates with active project & projector focus
  const ctxEntry = promptService.contexts.find((c) => c.name === 'lunarstitch:workspace-state')!;
  const initialCtxText = typeof ctxEntry.text === 'function' ? ctxEntry.text({}) : ctxEntry.text;
  assert.match(initialCtxText, /Tailored Linen Bodice Block|front_bodice/);

  // Test end-to-end headless DSH lifecycle: set mannequin, set material, load satchel, switch projector focus, export to disk
  const setManTool = toolsService.registered.find((t) => t.name === 'lunar_set_mannequin')!;
  const manRes = JSON.parse(await setManTool.execute({ preset: 'female-l' }));
  assert.equal(manRes.preset, 'female-l');

  const setMatTool = toolsService.registered.find((t) => t.name === 'lunar_set_material')!;
  const matRes = JSON.parse(await setMatTool.execute({ panel: 'front_bodice', baseColorHex: '#355E3B' }));
  assert.equal(matRes.ok, true);

  const proposeTool = toolsService.registered.find((t) => t.name === 'lunar_propose_edit')!;
  const applyTool = toolsService.registered.find((t) => t.name === 'lunar_apply_proposal')!;
  const prop = JSON.parse(
    await proposeTool.execute({
      summary: 'Test ease bump',
      search: 'param bust_ease = 48mm;',
      replace: 'param bust_ease = 56mm;',
    }),
  );
  const applied = JSON.parse(await applyTool.execute({ proposalId: prop.id }));
  assert.equal(applied.ok, true);

  const loadTool = toolsService.registered.find((t) => t.name === 'lunar_load_project')!;
  const loaded = JSON.parse(await loadTool.execute({ exampleId: 'lunar-mini-satchel-220' }));
  assert.equal(loaded.ok, true);
  assert.ok(loaded.panels.includes('flap'));

  const cfgProjTool = toolsService.registered.find((t) => t.name === 'lunar_configure_projector')!;
  const focused = JSON.parse(await cfgProjTool.execute({ focusPiece: 'flap', panXMm: 45 }));
  assert.equal(focused.nest.focusedPanel, 'flap');
  assert.equal(focused.nest.panXMm, 45);
  const ctxAfterFocus = typeof ctxEntry.text === 'function' ? ctxEntry.text({}) : ctxEntry.text;
  assert.match(ctxAfterFocus, /solo piece "flap"/);

  const outDir = await mkdtemp(join(tmpdir(), 'lunarstitch-dsh-export-'));
  try {
    const exportTool = toolsService.registered.find((t) => t.name === 'lunar_export_fabrication')!;
    const exported = JSON.parse(
      await exportTool.execute({ outDir, formats: ['svg', 'dxf', 'pdf-a4', 'bom'] }),
    );
    assert.equal(exported.ok, true);
    assert.equal(exported.files.length, 4);
    assert.ok((await stat(join(outDir, 'project.svg'))).size > 200);
    assert.ok((await stat(join(outDir, 'project-a4.pdf'))).size > 500);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }

  // Unloading the DSH plugin cleanly deregisters tools AND systemPrompt sections/contexts
  await dshFork.dispose();
  assert.equal(toolsService.registered.length, 0);
  assert.equal(promptService.sections.length, 0);
  assert.equal(promptService.contexts.length, 0);
});

test('GuardedProposalManager isolates bad edits and commits valid VFS overlays on explicit Apply', async () => {
  const sleeveSource = await readFile(
    resolve(import.meta.dirname, '../examples/leather/macbook-13-sleeve.lunar'),
    'utf8',
  );
  const rt = createLunarRuntime({
    initialFiles: { '/src/project.lunar': sleeveSource },
    autoCompile: false,
  });
  await rt.ready;
  await rt.lunar.compileFromVfs('/src/project.lunar');
  const manager = new GuardedProposalManager(rt.ctx);

  // Invalid candidate fails compilation and is discarded without mutating live VFS
  const bad = await manager.propose({
    summary: 'Break syntax',
    search: 'param ease = 7mm;',
    replace: 'param ease = 7lightyears;',
  });
  assert.equal(bad.compile.ok, false);
  assert.equal(bad.status, 'discarded');
  assert.match(await rt.vfs.readText('/src/project.lunar'), /param ease = 7mm;/);

  // Valid candidate compiles in isolation, waits for human Apply
  const good = await manager.propose({
    summary: 'Increase ease to 12mm',
    search: 'param ease = 7mm;',
    replace: 'param ease = 12mm;',
  });
  assert.equal(good.compile.ok, true);
  assert.equal(good.status, 'pending');
  assert.ok(good.compile.cutAreaMm2 > (rt.lunar.getActiveIr()?.bom.cutAreaMm2 ?? 0));
  // Live VFS is STILL untouched before Apply
  assert.match(await rt.vfs.readText('/src/project.lunar'), /param ease = 7mm;/);

  // Explicit human Apply commits the VFS overlay and updates live IR
  await manager.apply(good.id);
  assert.match(await rt.vfs.readText('/src/project.lunar'), /param ease = 12mm;/);
  assert.equal(rt.lunar.getActiveIr()?.parameters.ease.value, 12);

  await rt.dispose();
});

test('Cybernetic DSH loop: diagnose fit -> semantic param patch with What-If physics -> multi-view SVG -> ASTM grading & leather sweep', async () => {
  const bodiceSource = await readFile(
    resolve(import.meta.dirname, '../examples/apparel/tailored-bodice-block.lunar'),
    'utf8',
  );

  const host = new Context();
  await host.plugin(MockDshToolsService);
  const dshFork = await host.plugin(dshPlugin, {
    initialFiles: { '/src/project.lunar': bodiceSource },
  });
  await host.get('lunar')!.compileFromVfs('/src/project.lunar');

  const tools = host.get('tools') as MockDshToolsService;
  const runTool = async (name: string, args: Record<string, unknown> = {}) => {
    const t = tools.registered.find((x) => x.name === name);
    assert.ok(t, `Missing tool '${name}'`);
    return JSON.parse(await t.execute(args));
  };

  // 1. Cybernetic Fit Diagnosis (auto-settles Pro equilibrium, maps hotspots to landmarks & editable levers)
  const diag = await runTool('lunar_diagnose_fit', { ensureSimulated: true, maxFrames: 85 });
  assert.equal(diag.schemaVersion, 'lunarstitch.fit-diagnosis/1');
  assert.equal(diag.sourceState, 'physics-settled');
  assert.ok(diag.fitScore >= 60 && diag.fitScore <= 100);
  assert.equal(diag.metrics.penetratingVertices, 0);
  assert.ok(diag.editableParams.some((p: { name: string }) => p.name === 'bust_ease'));
  const diagFile = await runTool('lunar_vfs_read', { path: '/cybernetic/fit-diagnosis.json' });
  assert.match(diagFile.content, /lunarstitch\.fit-diagnosis\/1/);

  // 2. Semantic Param Patch + Sandboxed What-If Pro AVBD Evaluation (MUST NOT mutate live /src!)
  const patched = await runTool('lunar_patch_param', {
    paramName: 'bust_ease',
    value: '68mm',
    evaluatePhysics: true,
    maxFrames: 75,
  });
  assert.equal(patched.status, 'pending');
  assert.equal(patched.compile.ok, true);
  assert.ok(patched.physicsEvaluation, 'expected inline What-If physics evaluation');
  assert.ok(patched.physicsEvaluation.deltaFromBaseline, 'expected Before -> After baseline delta');
  assert.equal(patched.physicsEvaluation.metrics.penetratingVertices, 0);
  assert.ok(patched.physicsEvaluation.deltaFromBaseline.bomAreaDeltaMm2 > 0);
  // Confirm live /src/project.lunar is STILL untouched (48mm)
  const liveSrc = await runTool('lunar_vfs_read', { path: '/src/project.lunar' });
  assert.match(liveSrc.content, /param bust_ease = 48mm;/);

  // 3. Standalone lunar_evaluate_proposal on a compile-only proposal
  const prop2 = await runTool('lunar_patch_param', {
    blockType: 'panel',
    blockName: 'front_bodice',
    propertyName: 'body_offset',
    value: '18mm',
    evaluatePhysics: false,
  });
  assert.equal(prop2.status, 'pending');
  assert.equal(prop2.physicsEvaluation, undefined);
  const eval2 = await runTool('lunar_evaluate_proposal', {
    proposalId: prop2.id,
    maxFrames: 75,
  });
  assert.equal(eval2.schemaVersion, 'lunarstitch.what-if-eval/1');
  assert.equal(eval2.metrics.penetratingVertices, 0);
  assert.ok(eval2.deltaFromBaseline);

  // 4. Multi-view visual feedback renderer (headless 3D shaded strain SVG + 2D pattern + VFS persistence)
  const viewsRes = await runTool('lunar_render_views', {
    views: ['3/4', 'front', 'side', '2d-pattern'],
    mode: 'strain',
    includeContent: true,
  });
  assert.equal(viewsRes.schemaVersion, 'lunarstitch.views/1');
  assert.equal(viewsRes.renderer, 'headless-3d-svg');
  assert.equal(viewsRes.views.length, 4);
  for (const v of viewsRes.views) {
    assert.match(v.content, /<svg\b/);
    assert.ok(v.byteLength > 500);
  }
  const vfsView = await runTool('lunar_vfs_read', { path: '/cybernetic/views/3-4-strain.svg' });
  assert.match(vfsView.content, /<polygon\b/);

  // 5. Multi-size ASTM Grading Audit (S / M / L)
  const gradeRes = await runTool('lunar_grade_audit', {
    sizes: ['female-s', 'female-m', 'female-l'],
    gradingStrategy: 'grade',
    maxFrames: 70,
  });
  assert.equal(gradeRes.schemaVersion, 'lunarstitch.grade-audit/1');
  assert.equal(gradeRes.auditKind, 'apparel-size-grade');
  assert.equal(gradeRes.totalVariants, 3);
  for (const v of gradeRes.variants) {
    assert.equal(v.compileOk, true);
    assert.equal(v.penetratingVertices, 0);
  }
  const gradeFile = await runTool('lunar_vfs_read', { path: '/cybernetic/grade-audit.json' });
  assert.match(gradeFile.content, /female-l/);

  // 5b. Autonomous Multi-Round Cybernetic Optimizer (`lunar_auto_optimize`) + DIS Decision Trace
  const optRes = await runTool('lunar_auto_optimize', {
    targetFitScore: 84,
    maxRounds: 2,
    maxFramesPerEval: 65,
  });
  assert.equal(optRes.optimization.schemaVersion, 'lunarstitch.auto-optimize/1');
  assert.equal(optRes.optimization.improved, true);
  assert.ok(optRes.optimization.finalFitScore > optRes.optimization.baselineFitScore + 5);
  assert.ok(optRes.proposal && optRes.proposal.status === 'pending');
  assert.equal(optRes.proposal.physicsEvaluation.metrics.penetratingVertices, 0);
  const traceFile = await runTool('lunar_vfs_read', { path: '/cybernetic/decision-trace.json' });
  assert.match(traceFile.content, /lunarstitch\.decision-trace\/1/);
  assert.match(traceFile.content, /auto_optimize/);

  // 6. Leather parametric sweep via lunar_grade_audit (dual-domain proof!)
  const sleeveSource = await readFile(
    resolve(import.meta.dirname, '../examples/leather/macbook-13-sleeve.lunar'),
    'utf8',
  );
  await host.get('vfs')!.writeText('/src/project.lunar', sleeveSource);
  await host.get('lunar')!.compileFromVfs('/src/project.lunar');
  const sweepRes = await runTool('lunar_grade_audit', {
    paramSweep: { param: 'ease', values: ['6mm', '10mm'] },
    maxFrames: 60,
  });
  assert.equal(sweepRes.auditKind, 'param-sweep');
  assert.equal(sweepRes.totalVariants, 2);
  assert.equal(sweepRes.allPassed, true);

  await dshFork.dispose();
});

test('First-class hardware is strictly single-source-of-truth across .lunar IR, BOM, 2D SVG, and R12 DXF', async () => {
  // 1. Pattern WITHOUT hardware blocks -> ZERO hardware in IR, BOM, SVG, or DXF
  const bodiceSrc = await readFile(
    resolve(import.meta.dirname, '../examples/apparel/tailored-bodice-block.lunar'),
    'utf8',
  );
  const rt1 = createLunarRuntime({
    initialFiles: { '/src/project.lunar': bodiceSrc },
    autoCompile: false,
  });
  await rt1.ready;
  const c1 = await rt1.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(c1.ok, true);
  assert.equal(Object.keys(c1.ir!.hardware).length, 0);
  assert.equal(c1.ir!.bom.hardwareTotal, 0);
  const svg1 = await rt1.vfs.readText('/out/project.svg');
  const dxf1 = await rt1.vfs.readText('/out/project.dxf');
  assert.doesNotMatch(svg1, /id="HARDWARE"/);
  assert.doesNotMatch(dxf1, /\nHARDWARE\n/);
  await rt1.dispose();

  // 2. Pattern WITH explicit hardware blocks (A-Line Denim Skirt: side-waist tack button + buttonhole + bar-tacks)
  const skirtSrc = await readFile(
    resolve(import.meta.dirname, '../examples/apparel/a-line-skirt.lunar'),
    'utf8',
  );
  const rt2 = createLunarRuntime({
    initialFiles: { '/src/project.lunar': skirtSrc },
    autoCompile: false,
  });
  await rt2.ready;
  const c2 = await rt2.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(c2.ok, true);
  assert.equal(Object.keys(c2.ir!.hardware).length, 4);
  assert.equal(c2.ir!.bom.hardwareTotal, 4);
  assert.equal(c2.ir!.hardware.side_waist_button.kind, 'tack_button');
  assert.equal(c2.ir!.hardware.side_waist_button.diameterMm, 17);
  assert.equal(c2.ir!.hardware.side_waist_buttonhole.kind, 'buttonhole');
  assert.equal(c2.ir!.hardware.side_zip_stop.kind, 'bartack');

  const svg2 = await rt2.vfs.readText('/out/project.svg');
  const dxf2 = await rt2.vfs.readText('/out/project.dxf');
  assert.match(svg2, /id="HARDWARE"/);
  assert.match(svg2, /id="hw-outer-side_waist_button"/);
  assert.match(svg2, /id="hw-rim-side_waist_button"/);
  assert.match(svg2, /id="hw-bh-slit-side_waist_buttonhole"/);
  assert.match(svg2, /id="hw-bt-spine-side_zip_stop"/);
  assert.match(dxf2, /\nHARDWARE\n/);
  await rt2.dispose();

  // 3. Leather project WITH explicit brass double-cap rivets
  const sleeveSrc = await readFile(
    resolve(import.meta.dirname, '../examples/leather/macbook-13-sleeve.lunar'),
    'utf8',
  );
  const sleeveWithRivet = sleeveSrc.replace(
    /}\s*$/,
    `
  hardware corner_rivet_l {
    kind = rivet;
    panel = front;
    x = 18mm;
    y = 210mm;
    diameter = 9mm;
    hole_diameter = 3mm;
    finish = antique_brass;
    both_faces = true;
  }
}
`,
  );
  const rt3 = createLunarRuntime({
    initialFiles: { '/src/project.lunar': sleeveWithRivet },
    autoCompile: false,
  });
  await rt3.ready;
  const c3 = await rt3.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(c3.ok, true);
  assert.equal(c3.ir!.bom.hardwareTotal, 1);
  assert.equal(c3.ir!.hardware.corner_rivet_l.kind, 'rivet');
  assert.equal(c3.ir!.hardware.corner_rivet_l.holeDiameterMm, 3);
  const svg3 = await rt3.vfs.readText('/out/project.svg');
  assert.match(svg3, /id="hw-outer-corner_rivet_l"/);
  await rt3.dispose();
});
