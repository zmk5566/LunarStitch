import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { createLunarRuntime } from '@lunarstitch/plugin-dsh';
import { startDshBridgeServer } from '@lunarstitch/plugin-dsh/bridge';
import { importDxfToLunar } from '@lunarstitch/plugin-fabrication';
import { AvbdWorkerClient } from '@lunarstitch/plugin-physics';
import {
  BrowserOpfsMount,
  type OpfsDirectoryHandleLike,
  type OpfsFileHandleLike,
} from '@lunarstitch/vfs';

const ROOT_DIR = resolve(import.meta.dirname, '..');
const APPAREL_DIR = resolve(ROOT_DIR, 'examples/apparel');
const LEATHER_DIR = resolve(ROOT_DIR, 'examples/leather');

/** Deterministic in-memory OPFS handle implementation matching the Browser OPFS spec. */
function createMockOpfsRoot(name = 'lunarstitch-test'): OpfsDirectoryHandleLike {
  const dirs = new Map<string, OpfsDirectoryHandleLike>();
  const files = new Map<string, { data: Uint8Array; lastModified: number }>();

  const makeFileHandle = (fname: string): OpfsFileHandleLike => ({
    kind: 'file',
    name: fname,
    async getFile() {
      const rec = files.get(fname);
      if (!rec) throw new Error(`ENOENT ${fname}`);
      return {
        size: rec.data.byteLength,
        lastModified: rec.lastModified,
        async arrayBuffer() {
          return rec.data.slice().buffer;
        },
      };
    },
    async createWritable() {
      const chunks: Uint8Array[] = [];
      return {
        async write(data) {
          if (typeof data === 'string') {
            chunks.push(new TextEncoder().encode(data));
          } else if (data instanceof ArrayBuffer) {
            chunks.push(new Uint8Array(data));
          } else {
            chunks.push(new Uint8Array(data));
          }
        },
        async close() {
          const total = chunks.reduce((a, b) => a + b.byteLength, 0);
          const merged = new Uint8Array(total);
          let off = 0;
          for (const c of chunks) {
            merged.set(c, off);
            off += c.byteLength;
          }
          files.set(fname, { data: merged, lastModified: Date.now() });
        },
      };
    },
  });

  const dirHandle: OpfsDirectoryHandleLike = {
    kind: 'directory',
    name,
    async getDirectoryHandle(child, opts) {
      let existing = dirs.get(child);
      if (!existing) {
        if (!opts?.create) throw new Error(`ENOENT dir ${child}`);
        existing = createMockOpfsRoot(child);
        dirs.set(child, existing);
      }
      return existing;
    },
    async getFileHandle(child, opts) {
      if (!files.has(child)) {
        if (!opts?.create) throw new Error(`ENOENT file ${child}`);
        files.set(child, { data: new Uint8Array(0), lastModified: Date.now() });
      }
      return makeFileHandle(child);
    },
    async removeEntry(child) {
      dirs.delete(child);
      files.delete(child);
    },
    async *entries() {
      for (const [k, d] of dirs.entries()) yield [k, d];
      for (const k of files.keys()) yield [k, makeFileHandle(k)];
    },
  };
  return dirHandle;
}

test('BrowserOpfsMount persists nested VFS files and decision traces across reload', async () => {
  const opfsRoot = createMockOpfsRoot();
  const rt1 = createLunarRuntime({ autoCompile: false });
  await rt1.ready;
  const mount1 = new BrowserOpfsMount({ rootHandle: opfsRoot, allowLocalStorageFallback: false });
  await mount1.hydrate();
  assert.equal(mount1.getBackendKind(), 'opfs');
  rt1.vfs.mount('/workspace', mount1);

  await rt1.vfs.writeText('/workspace/projects/dis-vest.lunar', 'lunarstitch 0.2;\nproject "Saved" {}\n');
  await rt1.vfs.writeText('/workspace/traces/dis-vest.json', JSON.stringify({ rounds: 2 }));
  await rt1.dispose();

  // Simulate full browser reload with a brand-new runtime & mount bound to the same OPFS root
  const rt2 = createLunarRuntime({ autoCompile: false });
  await rt2.ready;
  const mount2 = new BrowserOpfsMount({ rootHandle: opfsRoot, allowLocalStorageFallback: false });
  await mount2.hydrate();
  rt2.vfs.mount('/workspace', mount2);

  assert.equal(await rt2.vfs.exists('/workspace/projects/dis-vest.lunar'), true);
  const restored = await rt2.vfs.readText('/workspace/projects/dis-vest.lunar');
  assert.ok(restored.includes('project "Saved"'));
  const trace = await rt2.vfs.readJson<{ rounds: number }>('/workspace/traces/dis-vest.json');
  assert.equal(trace.rounds, 2);

  await rt2.vfs.delete('/workspace/traces/dis-vest.json');
  assert.equal(await rt2.vfs.exists('/workspace/traces/dis-vest.json'), false);
  await mount2.clear();
  assert.equal(mount2.getFileCount(), 0);
  await rt2.dispose();
});

test('1:1 tiled PDF vector export (A4/A0 + 50mm calibration square) and AAMA/R12 DXF import round-trip', async () => {
  const satchelSrc = await readFile(resolve(LEATHER_DIR, 'lunar-mini-satchel-220.lunar'), 'utf8');
  const rt = createLunarRuntime({
    initialFiles: { '/src/project.lunar': satchelSrc },
    autoCompile: false,
  });
  await rt.ready;
  const compiled = await rt.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(compiled.ok, true);

  // 1. Verify VFS mounted A4 & A0 1:1 PDFs
  const pdfA4Bytes = await rt.vfs.readBytes('/out/project-a4.pdf');
  const pdfA0Bytes = await rt.vfs.readBytes('/out/project-a0.pdf');
  const pdfA4Text = new TextDecoder().decode(pdfA4Bytes);
  assert.ok(pdfA4Text.startsWith('%PDF-1.4'), 'PDF must start with %PDF-1.4 header');
  assert.ok(pdfA4Text.includes('SCALE TEST: 50 x 50 mm'), 'Tile R1C1 must include 50x50mm scale calibration square');
  assert.ok(pdfA4Text.includes('xref') && pdfA4Text.includes('%%EOF'), 'PDF must include valid xref and EOF');

  const pdfA4Meta = rt.fabrication!.exportPdf({ paper: 'a4' });
  const pdfA0Meta = rt.fabrication!.exportPdf({ paper: 'a0' });
  assert.ok(pdfA4Meta.pageCount >= 4, `Satchel A4 tiled PDF should span multiple pages (got ${pdfA4Meta.pageCount})`);
  assert.ok(pdfA0Meta.pageCount <= pdfA4Meta.pageCount, 'A0 format should require fewer or equal tiles than A4');
  assert.ok(pdfA0Bytes.byteLength > 500);

  // 2. Round-trip exported R12 DXF back into compilable `.lunar` source
  const exportedDxf = await rt.vfs.readText('/out/project.dxf');
  const roundTrip = importDxfToLunar(exportedDxf, {
    projectName: 'Roundtrip Satchel',
    domain: 'leather',
  });
  assert.equal(roundTrip.panelCount, 6, 'DXF importer should recover all 6 satchel panels');

  // 3. Synthetic AAMA/ASTM numeric-layer DXF (layer 1 boundary, layer 14 sew line, layer 13 drill)
  const aamaDxf = [
    '0', 'SECTION', '2', 'ENTITIES',
    '0', 'LWPOLYLINE', '8', '1', '70', '1',
    '10', '0', '20', '0',
    '10', '180', '20', '0',
    '10', '160', '20', '240',
    '10', '20', '20', '240',
    '0', 'LINE', '8', '14', '10', '25', '20', '20', '11', '155', '21', '20',
    '0', 'CIRCLE', '8', '13', '10', '90', '20', '200', '40', '4',
    '0', 'ENDSEC', '0', 'EOF',
  ].join('\n');
  const aamaImport = importDxfToLunar(aamaDxf, { projectName: 'AAMA Bib Block', domain: 'apparel' });
  assert.equal(aamaImport.panelCount, 1);
  assert.equal(aamaImport.stitchPathCount, 1);
  assert.equal(aamaImport.drillHoleCount, 1);

  await rt.vfs.writeText('/src/project.lunar', aamaImport.lunarSource);
  const recompiled = await rt.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(recompiled.ok, true, 'Imported AAMA DXF .lunar must compile cleanly through shape = polygon');
  assert.equal(Object.keys(recompiled.ir!.panels).length, 1);
  assert.equal(Object.keys(recompiled.ir!.hardware).length, 1);
  const rawSvg = await rt.vfs.readText('/out/project.svg');
  assert.equal(
    rawSvg.includes('id="EDGE_FINISH"'),
    false,
    'Raw polygon without edge_finish must NOT emit EDGE_FINISH (strict single source of truth)',
  );
  await rt.dispose();
});

test('Cordis ArrangementStrategy registry, /scene/arrangement.json override, and Draped Collar Capelet demo', async () => {
  const capeletSrc = await readFile(resolve(APPAREL_DIR, 'draped-collar-capelet.lunar'), 'utf8');
  const rt = createLunarRuntime({
    initialFiles: { '/src/project.lunar': capeletSrc },
    autoCompile: false,
  });
  await rt.ready;
  const compiled = await rt.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(compiled.ok, true);

  // Verify polygon seam_allowance & authoritative rolled_hem edge_finish across IR, SVG, DXF, and 1:1 PDF
  const frontPanel = compiled.ir!.panels.capelet_front;
  assert.equal(frontPanel.seamAllowanceMm, 10);
  assert.ok(frontPanel.sewOutline && frontPanel.sewOutline.length >= 20, 'polygon with seam_allowance must emit sewOutline');
  assert.equal(frontPanel.edgeFinish?.kind, 'rolled_hem');
  assert.equal(frontPanel.edgeFinish?.insetMm, 6);

  const capeSvg = await rt.vfs.readText('/out/project.svg');
  const capeDxf = await rt.vfs.readText('/out/project.dxf');
  const capePdf = new TextDecoder().decode(await rt.vfs.readBytes('/out/project-a4.pdf'));
  assert.ok(capeSvg.includes('id="SEW_LINE"'), 'Capelet SVG must include SEW_LINE seam-allowance contour');
  assert.ok(capeSvg.includes('id="EDGE_FINISH"'), 'Capelet SVG must include EDGE_FINISH rolled-hem layer');
  assert.ok(capeSvg.includes('data-edge-finish="rolled_hem"'), 'EDGE_FINISH elements must carry rolled_hem metadata');
  assert.ok(capeDxf.includes('\nSEW_LINE\n'), 'Capelet R12 DXF must include SEW_LINE layer');
  assert.ok(capeDxf.includes('\nEDGE_FINISH\n'), 'Capelet R12 DXF must include EDGE_FINISH layer');
  assert.ok(capePdf.includes('0.75 0.07 0.24 RG'), 'Capelet 1:1 PDF must stroke EDGE_FINISH layer');

  // Built-in strategies registered via Cordis capabilities
  const caps = rt.lunar.listCapabilities();
  assert.ok(caps.arrangementStrategies.some((s) => s.id === 'capelet-shoulder-drape@1'));
  assert.ok(caps.arrangementStrategies.some((s) => s.id === 'mannequin-wrap@1'));
  assert.ok(caps.arrangementStrategies.some((s) => s.id === 'seam-graph-bag-fold@1'));

  assert.equal(rt.mannequin?.getActiveArrangementStrategyId(), 'capelet-shoulder-drape@1');
  const stageAColl = rt.mannequin?.getCollisionAudit();
  assert.equal(stageAColl?.collisionFree, true, 'Capelet Stage A arrangement must be collision-free');

  // Verify /scene/arrangement.json snapshot + external override
  const arrJson = await rt.vfs.readText('/scene/arrangement.json');
  const parsed = JSON.parse(arrJson);
  assert.equal(parsed.schemaVersion, 'lunarstitch.arrangement/1');
  assert.equal(parsed.strategyId, 'capelet-shoulder-drape@1');

  rt.mannequin?.loadArrangementJson(
    JSON.stringify({
      schemaVersion: 'lunarstitch.arrangement/1',
      strategyId: 'custom-imported@1',
      arrangementMode: 'flat-sheet',
      panels: {
        capelet_front: { positionM: [-0.3, 0.25, 0], rotationDeg: [0, 0, 0] },
        capelet_back: { positionM: [0.3, 0.25, 0], rotationDeg: [0, 180, 0] },
      },
    }),
  );
  assert.equal(rt.mannequin?.getActiveArrangementStrategyId(), 'custom-imported@1');
  const customMeshes = rt.mannequin!.getPanelMeshes();
  const frontC = customMeshes.find((m) => m.panelName === 'capelet_front')!;
  assert.ok(Math.abs(frontC.center.x - -0.3) < 0.02);

  // Test reversible dynamic custom strategy registration via Cordis
  rt.mannequin?.setExternalArrangement(null);
  const disposeCustom = rt.lunar.registerArrangementStrategy({
    id: 'test-priority-override@1',
    label: 'Test Priority Strategy',
    domain: 'test',
    priority: 99,
    matches: () => true,
    arrange: (arg) => {
      const base = rt.lunar.getArrangementStrategy('flat-tabletop@1')!.arrange(arg);
      return base;
    },
  });
  assert.equal(rt.mannequin?.getActiveArrangementStrategyId(), 'test-priority-override@1');
  disposeCustom();
  assert.equal(rt.mannequin?.getActiveArrangementStrategyId(), 'capelet-shoulder-drape@1');
  await rt.dispose();
});

test('AvbdWorkerClient protocol & PhysicsService.ingestWorkerFrame solve cleanly', async () => {
  const capeletSrc = await readFile(resolve(APPAREL_DIR, 'draped-collar-capelet.lunar'), 'utf8');
  const rt = createLunarRuntime({
    initialFiles: { '/src/project.lunar': capeletSrc },
    autoCompile: false,
  });
  await rt.ready;
  await rt.lunar.compileFromVfs('/src/project.lunar');

  const bundle = rt.physics!.getWorkerInitBundle()!;
  assert.ok(bundle);
  const client = new AvbdWorkerClient({ preferWorker: false });
  const initFrame = await client.init(
    bundle.solverIr,
    bundle.mannequins,
    bundle.supportForms,
    { mode: 'pro' },
  );
  assert.ok(initFrame.positions instanceof Float32Array);
  assert.equal(initFrame.positions.length, bundle.solverIr.totalVertices * 3);

  let progressTicks = 0;
  const res = await client.solvePro({ maxFrames: 45, progressEvery: 10 }, () => {
    progressTicks += 1;
  });
  assert.ok(progressTicks >= 3, 'solvePro must emit streaming progress callbacks');
  assert.equal(res.cancelled, false);
  const snap = rt.physics!.ingestWorkerFrame(res.frame, {
    mode: 'pro',
    computeCollisionAudit: true,
    proReport: res.report,
    workerOffThread: true,
  })!;
  assert.equal(snap.solverId, 'avbd-thin-shell@1:worker');
  assert.equal(snap.collisionAudit?.collisionFree, true);
  assert.ok(snap.seamGapSummary.meanGapMm < 0.5);
  client.dispose();
  await rt.dispose();
});

test('External Python pro-bridge@1 reference backend solves SolverIR and returns parameterGradients', async () => {
  const vestSrc = await readFile(resolve(APPAREL_DIR, 'dis-fit-study-vest.lunar'), 'utf8');
  const rt = createLunarRuntime({
    initialFiles: { '/src/project.lunar': vestSrc },
    autoCompile: false,
  });
  await rt.ready;
  const compiled = await rt.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(compiled.ok, true);

  const serverScript = resolve(ROOT_DIR, 'backends/pro-bridge-python/server.py');
  const proc = spawn('python3', [serverScript, '--host', '127.0.0.1', '--port', '0'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    const baseUrl = await new Promise<string>((resolveUrl, rejectUrl) => {
      let buf = '';
      const timer = setTimeout(() => rejectUrl(new Error('Python pro-bridge server start timeout')), 10000);
      proc.stdout.on('data', (chunk: Buffer) => {
        buf += chunk.toString('utf8');
        const m = buf.match(/PRO_BRIDGE_READY\s+(http:\/\/[^\s]+)/);
        if (m) {
          clearTimeout(timer);
          resolveUrl(m[1]);
        }
      });
      proc.on('exit', (code) => {
        clearTimeout(timer);
        rejectUrl(new Error(`Python pro-bridge exited prematurely with code ${code}`));
      });
    });

    const health = (await (await fetch(`${baseUrl}/health`)).json()) as { ok: boolean; protocol: string };
    assert.equal(health.ok, true);
    assert.equal(health.protocol, 'lunarstitch.pro-bridge@1');

    const { snapshot, payload } = await rt.physics!.solveViaProBridgeHttp(`${baseUrl}/solve`);
    assert.equal(payload.protocol, 'lunarstitch.pro-bridge@1');
    assert.equal(payload.converged, true);
    assert.ok(payload.iterations >= 1);
    assert.ok(payload.parameterGradients, 'Backend must return differentiable parameterGradients');
    assert.ok(Number.isFinite(payload.parameterGradients.dEnergy_dRestScale));
    assert.ok(Number.isFinite(payload.parameterGradients.dEnergy_dWarpStiffness));
    assert.ok(snapshot.solverId.startsWith('pro-bridge:'));
  } finally {
    proc.kill('SIGTERM');
    await rt.dispose();
  }
});

test('Live DSH HTTP Bridge and DIS Fit-Study Vest (Diagnose -> Auto-Refine -> Before/After Visual Diff -> Trace)', async () => {
  const vestSrc = await readFile(resolve(APPAREL_DIR, 'dis-fit-study-vest.lunar'), 'utf8');
  const rt = createLunarRuntime({
    initialFiles: { '/src/project.lunar': vestSrc },
    autoCompile: false,
  });
  await rt.ready;
  const compiled = await rt.lunar.compileFromVfs('/src/project.lunar');
  assert.equal(compiled.ok, true);

  const bridge = await startDshBridgeServer(rt, { host: '127.0.0.1', port: 0 });
  try {
    // 1. Health & tool discovery over HTTP
    const health = (await (await fetch(`${bridge.url}/health`)).json()) as {
      ok: boolean;
      toolCount: number;
      project: string;
    };
    assert.equal(health.ok, true);
    assert.equal(health.project, 'Tailored Studio Waistcoat');
    assert.ok(health.toolCount >= 10);

    const toolList = (await (await fetch(`${bridge.url}/tools`)).json()) as {
      tools: Array<{ name: string }>;
    };
    assert.ok(toolList.tools.some((t) => t.name === 'lunar_diagnose_fit'));
    assert.ok(toolList.tools.some((t) => t.name === 'lunar_auto_optimize'));

    // 2. Run lunar_diagnose_fit live over HTTP
    const diagRes = (await (
      await fetch(`${bridge.url}/tools/lunar_diagnose_fit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ensureSimulated: true, maxFrames: 60 }),
      })
    ).json()) as { ok: boolean; result: { fitScore: number; hotspots: unknown[] } };
    assert.equal(diagRes.ok, true);
    assert.ok(diagRes.result.fitScore >= 0 && diagRes.result.fitScore <= 100);

    // 3. Run lunar_auto_optimize and verify Before -> After Visual Diff SVGs on Guarded Proposal
    const optRes = (await (
      await fetch(`${bridge.url}/tools/lunar_auto_optimize`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ targetFitScore: 88, maxRounds: 2, maxFramesPerEval: 55 }),
      })
    ).json()) as {
      ok: boolean;
      result: {
        proposal: { id: string } | null;
        optimization: { baselineFitScore: number; finalFitScore: number };
      };
    };
    assert.equal(optRes.ok, true);
    assert.ok(
      optRes.result.optimization.finalFitScore >= optRes.result.optimization.baselineFitScore,
      `Auto-refine must not regress Fit Score (${optRes.result.optimization.baselineFitScore} -> ${optRes.result.optimization.finalFitScore})`,
    );

    const pending = bridge.proposals.list().find((p) => p.physicsEvaluation?.visualDiff);
    assert.ok(pending?.physicsEvaluation?.visualDiff, 'Evaluated proposal must include Before/After visualDiff SVGs');
    assert.ok(pending.physicsEvaluation.visualDiff.beforeSvg.includes('<svg'));
    assert.ok(pending.physicsEvaluation.visualDiff.afterSvg.includes('<svg'));

    // 4. Direct Plan-9 VFS HTTP read of decision trace & 1:1 PDF
    const traceResp = await fetch(`${bridge.url}/vfs/cybernetic/decision-trace.json`);
    assert.equal(traceResp.status, 200);
    const traceJson = (await traceResp.json()) as {
      schemaVersion: string;
      totalEvents: number;
      events: Array<{ action: string }>;
    };
    assert.equal(traceJson.schemaVersion, 'lunarstitch.decision-trace/1');
    assert.ok(
      Array.isArray(traceJson.events) && traceJson.events.length >= 2,
      'Decision trace must record diagnose + optimization actions',
    );

    const pdfResp = await fetch(`${bridge.url}/vfs/out/project-a4.pdf`);
    assert.equal(pdfResp.status, 200);
    assert.equal(pdfResp.headers.get('content-type'), 'application/pdf');
    const pdfBuf = new Uint8Array(await pdfResp.arrayBuffer());
    assert.ok(new TextDecoder().decode(pdfBuf.slice(0, 8)).startsWith('%PDF-1.4'));
  } finally {
    await bridge.close();
    await rt.dispose();
  }
});
