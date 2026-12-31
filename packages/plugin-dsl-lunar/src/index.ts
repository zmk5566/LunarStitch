import type { Context } from '@deepseek-ai/cordis';
import '@lunarstitch/core';
import { VirtualComputedMount } from '@lunarstitch/vfs';
import { compileLunarSource } from './compiler.ts';

export const name = 'lunarstitch-dsl-lunar';
export const inject = ['vfs', 'lunar'] as const;

export interface DslLunarConfig {
  entryPath?: string;
  autoCompile?: boolean;
}

export function apply(ctx: Context, config: DslLunarConfig = {}): void {
  const entryPath = config.entryPath ?? '/src/project.lunar';
  ctx.lunar.setActiveSourcePath(entryPath);
  ctx.lunar.registerCompiler('lunar', compileLunarSource, ctx);

  // Mount `/compiled` as a reactive read-only virtual view over the latest IR.
  ctx.vfs.mount(
    '/compiled',
    new VirtualComputedMount(() => {
      const result = ctx.lunar.getLastCompileResult();
      const files: Record<string, string> = {
        'capabilities.json': JSON.stringify(ctx.lunar.listCapabilities(), null, 2) + '\n',
        'status.json':
          JSON.stringify(
            {
              ok: result?.ok ?? false,
              sourcePath: result?.sourcePath ?? ctx.lunar.getActiveSourcePath(),
              sourceHash: result?.sourceHash ?? null,
              diagnosticCount: result?.diagnostics.length ?? 0,
            },
            null,
            2,
          ) + '\n',
        'diagnostics.json': JSON.stringify(result?.diagnostics ?? [], null, 2) + '\n',
      };
      if (result?.ok && result.ir) {
        files['ir.json'] =
          JSON.stringify(
            result.ir,
            (key, value) => {
              if (
                key === 'mesh' &&
                value &&
                typeof value === 'object' &&
                Array.isArray((value as { positions?: unknown }).positions)
              ) {
                const m = value as { positions: number[]; indices: number[] };
                return {
                  omittedFromIrJson: true,
                  vertexCount: m.positions.length / 3,
                  triangleCount: m.indices.length / 3,
                };
              }
              return value;
            },
            2,
          ) + '\n';
        files['bom.json'] = JSON.stringify(result.ir.bom, null, 2) + '\n';
        for (const [panelName, panel] of Object.entries(result.ir.panels)) {
          files[`panels/${panelName}.json`] = JSON.stringify(panel, null, 2) + '\n';
        }
        for (const [seamName, seam] of Object.entries(result.ir.seams)) {
          files[`seams/${seamName}.json`] = JSON.stringify(seam, null, 2) + '\n';
        }
      }
      return files;
    }),
    ctx,
  );

  if (config.autoCompile !== false) {
    ctx.vfs.watch(
      '/src',
      (event) => {
        if (event.type !== 'write' && event.type !== 'commit') return;
        // Exclusive commit transactions compile explicitly with their own pre-publish guards;
        // never let the background watcher race ahead and publish rejected intermediate writes!
        if (ctx.vfs.isInExclusiveCommit()) return;
        const active = ctx.lunar.getActiveSourcePath();
        if (event.path === active || event.path === '/src') {
          void ctx.lunar.compileFromVfs(active).catch(() => {});
        }
      },
      ctx,
    );
  }
}

export * from './parser.ts';
export * from './compiler.ts';
