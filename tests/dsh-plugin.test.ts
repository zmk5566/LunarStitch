import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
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

test('plugin-dsh loads directly into a Cordis/DSH host and registers VFS-backed tools', async () => {
  const bodiceSource = await readFile(
    resolve(import.meta.dirname, '../examples/apparel/tailored-bodice-block.lunar'),
    'utf8',
  );

  const host = new Context();
  await host.plugin(MockDshToolsService);
  const dshFork = await host.plugin(dshPlugin, {
    initialFiles: { '/src/project.lunar': bodiceSource },
  });

  const toolsService = host.get('tools') as MockDshToolsService;
  const toolNames = toolsService.registered.map((t) => t.name).sort();
  assert.deepEqual(toolNames, [
    'lunar_inspect_capabilities',
    'lunar_inspect_mannequin',
    'lunar_propose_edit',
    'lunar_simulate',
    'lunar_vfs_list',
    'lunar_vfs_read',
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

  // Unloading the DSH plugin cleanly deregisters tools
  await dshFork.dispose();
  assert.equal(toolsService.registered.length, 0);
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
