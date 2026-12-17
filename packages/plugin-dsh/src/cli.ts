import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { createLunarRuntime } from './runtime.ts';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const command = args[0] ?? 'help';

  if (command === 'capabilities') {
    const rt = createLunarRuntime();
    await rt.ready;
    console.log(JSON.stringify(rt.lunar.listCapabilities(), null, 2));
    await rt.dispose();
    return;
  }

  if (command === 'compile' || command === 'vfs-tree') {
    const inputPath = args[1];
    if (!inputPath) {
      throw new Error(`Usage: lunarstitch ${command} <file.lunar> [--out <dir>]`);
    }
    const source = await readFile(resolve(inputPath), 'utf8');
    const rt = createLunarRuntime({
      initialFiles: { '/src/project.lunar': source },
      autoCompile: false,
    });
    await rt.ready;
    const compiled = await rt.lunar.compileFromVfs('/src/project.lunar');
    if (!compiled.ok || !compiled.ir) {
      console.error('Compilation failed:', JSON.stringify(compiled.diagnostics, null, 2));
      process.exitCode = 1;
      await rt.dispose();
      return;
    }

    if (command === 'vfs-tree') {
      const files = await rt.vfs.walk('/');
      console.log(
        JSON.stringify(
          {
            project: compiled.ir.project,
            mounts: rt.vfs.listMounts(),
            files: files.map((f) => ({ path: f.path, size: f.size, readonly: f.readonly, mount: f.mount })),
          },
          null,
          2,
        ),
      );
      await rt.dispose();
      return;
    }

    const outFlagIdx = args.indexOf('--out');
    if (outFlagIdx !== -1 && args[outFlagIdx + 1]) {
      const outDir = resolve(args[outFlagIdx + 1]);
      const outFiles = await rt.vfs.walk('/out');
      for (const file of outFiles) {
        const rel = file.path.replace(/^\/out\//, '');
        const dest = resolve(outDir, rel);
        await mkdir(dirname(dest), { recursive: true });
        await writeFile(dest, await rt.vfs.readBytes(file.path));
      }
      console.log(`Exported ${outFiles.length} fabrication files from VFS /out -> ${outDir}`);
    } else {
      console.log(
        JSON.stringify(
          {
            project: compiled.ir.project,
            panels: Object.keys(compiled.ir.panels),
            seams: Object.keys(compiled.ir.seams),
            cutAreaMm2: Math.round(compiled.ir.bom.cutAreaMm2),
            holesTotal: compiled.ir.bom.holesTotal,
          },
          null,
          2,
        ),
      );
    }
    await rt.dispose();
    return;
  }

  console.log(
    [
      'LunarStitch v2 CLI (Cordis + VFS + DSH)',
      'Commands:',
      '  capabilities                   List active Cordis plugin capabilities',
      '  compile <file.lunar> [--out d] Compile .lunar and optionally flush VFS /out to disk',
      '  vfs-tree <file.lunar>          Inspect the full live VFS mount tree for a project',
    ].join('\n'),
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
