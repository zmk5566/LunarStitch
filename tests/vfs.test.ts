import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Context } from '@deepseek-ai/cordis';
import * as vfsPlugin from '@lunarstitch/vfs';
import { MemoryMount, VirtualComputedMount } from '@lunarstitch/vfs';
import { NodeFsMount } from '../packages/vfs/src/node-mount.ts';

test('VFS supports virtual mounts, read-only guards, and Cordis effect unmount', async () => {
  const ctx = new Context();
  await ctx.plugin(vfsPlugin, {
    initialFiles: {
      '/src/hello.txt': 'hello world',
    },
  });
  const vfs = ctx.get('vfs')!;

  assert.equal(await vfs.readText('/src/hello.txt'), 'hello world');
  assert.equal(vfs.isReadOnlyPath('/src/hello.txt'), false);

  let counter = 1;
  const child = await ctx.inject(['vfs'], (subCtx) => {
    subCtx.vfs.mount(
      '/virtual',
      new VirtualComputedMount(() => ({
        'state.json': JSON.stringify({ counter }),
      })),
      subCtx,
    );
  });

  assert.equal(vfs.isReadOnlyPath('/virtual/state.json'), true);
  assert.deepEqual(await vfs.readJson('/virtual/state.json'), { counter: 1 });
  counter = 2;
  assert.deepEqual(await vfs.readJson('/virtual/state.json'), { counter: 2 });

  await assert.rejects(() => vfs.writeText('/virtual/state.json', '{}'), /EROFS/);

  // Disposing the Cordis plugin fork cleanly unmounts `/virtual`
  await child.dispose();
  assert.equal(await vfs.exists('/virtual/state.json'), false);
});

test('VFS Copy-on-Write Overlay isolates edits, produces unified diffs, and rejects stale commits', async () => {
  const ctx = new Context();
  await ctx.plugin(vfsPlugin, {
    initialFiles: {
      '/src/project.lunar': 'line1\nparam w = 100mm;\nline3\n',
    },
  });

  const vfs = ctx.get('vfs')!;
  const branchA = vfs.fork('agent-a');
  const branchB = vfs.fork('agent-b');

  await branchA.writeText('/src/project.lunar', 'line1\nparam w = 120mm;\nline3\n');
  // Parent remains untouched until explicit commit
  assert.equal(await vfs.readText('/src/project.lunar'), 'line1\nparam w = 100mm;\nline3\n');

  const diff = await branchA.diff();
  assert.equal(diff.length, 1);
  assert.equal(diff[0].status, 'modified');
  assert.match(diff[0].unifiedDiff ?? '', /-param w = 100mm;/);
  assert.match(diff[0].unifiedDiff ?? '', /\+param w = 120mm;/);

  await branchA.commit();
  assert.equal(await vfs.readText('/src/project.lunar'), 'line1\nparam w = 120mm;\nline3\n');

  // branchB now has a stale baseRevision and must fail commit
  await branchB.writeText('/src/project.lunar', 'line1\nparam w = 999mm;\nline3\n');
  assert.equal(branchB.isStale(), true);
  await assert.rejects(() => branchB.commit(), /Stale VFS overlay/);
  branchB.discard();
});

test('VFS NodeFsMount and DSH ctx.fs adapter interoperate cleanly', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lunarstitch-vfs-'));
  try {
    await writeFile(join(dir, 'sample.txt'), 'from-disk', 'utf8');
    const ctx = new Context();
    await ctx.plugin(vfsPlugin);
    const vfs = ctx.get('vfs')!;
    vfs.mount('/host', new NodeFsMount(dir), ctx);

    const dshFs = vfs.toDshFsAdapter();
    assert.equal(await dshFs.readFile('/host/sample.txt'), 'from-disk');
    await dshFs.patchText('/host/sample.txt', 'disk', 'vfs');
    assert.equal(await dshFs.readFile('/host/sample.txt'), 'from-vfs');

    const rootMount = vfs.mount('/mem', new MemoryMount({ 'a.txt': 'ok' }), ctx);
    assert.equal(await dshFs.exists('/mem/a.txt'), true);
    rootMount();
    assert.equal(await dshFs.exists('/mem/a.txt'), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
