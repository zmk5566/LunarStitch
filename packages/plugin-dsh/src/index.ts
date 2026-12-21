import type { Context } from '@deepseek-ai/cordis';
import * as corePlugin from '@lunarstitch/core';
import * as apparelPlugin from '@lunarstitch/plugin-apparel';
import * as dslLunarPlugin from '@lunarstitch/plugin-dsl-lunar';
import * as embellishmentPlugin from '@lunarstitch/plugin-embellishment';
import * as fabricationPlugin from '@lunarstitch/plugin-fabrication';
import * as leatherPlugin from '@lunarstitch/plugin-leather';
import * as mannequinPlugin from '@lunarstitch/plugin-mannequin';
import * as mesherPlugin from '@lunarstitch/plugin-mesher';
import * as patternEditorPlugin from '@lunarstitch/plugin-pattern-editor';
import * as physicsPlugin from '@lunarstitch/plugin-physics';
import * as projectorPlugin from '@lunarstitch/plugin-projector';
import * as vfsPlugin from '@lunarstitch/vfs';
import { buildLunarTools, GuardedProposalManager, type LunarToolSpec } from './tools.ts';

/**
 * Direct DeepSeek Harness (`dsh`) + Cordis plugin entry point.
 *
 * Usage inside `dsh` via `lunarstitch.patch.yml` (same pattern as ShallowGroove):
 *   - insert:
 *       - id: lunarstitch-dsh
 *         name: "@lunarstitch/plugin-dsh"
 *
 * When loaded into a `dsh` host context that provides `ctx.tools`, this plugin:
 *   1. Mounts `ctx.vfs`, `ctx.lunar`, DSL, leather, apparel, mannequin,
 *      fabrication, and physics-stub plugins onto the shared Cordis context if
 *      not already provided.
 *   2. Registers all VFS-backed Guarded Agent tools onto `ctx.tools`.
 */
export const name = 'lunarstitch-dsh';

export interface DshToolsServiceLike {
  register(tool: unknown): (() => void) | void;
}

export interface LunarDshConfig {
  entryPath?: string;
  initialFiles?: Record<string, string | Uint8Array>;
}

export async function apply(ctx: Context, config: LunarDshConfig = {}): Promise<void> {
  // Ensure the full LunarStitch Cordis plugin graph is active in this host context.
  if (!ctx.get('vfs')) {
    await ctx.plugin(vfsPlugin, { initialFiles: config.initialFiles });
  }
  if (!ctx.get('lunar')) {
    await ctx.plugin(corePlugin);
    await ctx.plugin(dslLunarPlugin, { entryPath: config.entryPath ?? '/src/project.lunar' });
    await ctx.plugin(leatherPlugin);
    await ctx.plugin(apparelPlugin);
    await ctx.plugin(mesherPlugin);
    await ctx.plugin(mannequinPlugin);
    await ctx.plugin(fabricationPlugin);
    await ctx.plugin(patternEditorPlugin);
    await ctx.plugin(embellishmentPlugin);
    await ctx.plugin(projectorPlugin);
    await ctx.plugin(physicsPlugin);
  }

  const proposals = new GuardedProposalManager(ctx);
  const tools = buildLunarTools(ctx, proposals);
  const hostTools = ctx.get('tools') as DshToolsServiceLike | undefined;
  if (!hostTools || typeof hostTools.register !== 'function') {
    return;
  }

  // Prefer official `@deepseek-ai/dsh-tools` defineTool when running inside `dsh`.
  let defineToolFn: ((spec: Record<string, unknown>) => unknown) | null = null;
  try {
    const dshToolsSpecifier: string = '@deepseek-ai/dsh-tools';
    const mod = (await import(/* @vite-ignore */ dshToolsSpecifier)) as {
      defineTool?: (spec: Record<string, unknown>) => unknown;
    };
    if (typeof mod.defineTool === 'function') {
      defineToolFn = mod.defineTool;
    }
  } catch {
    defineToolFn = null;
  }

  for (const spec of tools) {
    const wrapped = wrapForDsh(spec, defineToolFn);
    const disposer = hostTools.register(wrapped);
    if (typeof disposer === 'function') {
      ctx.effect(() => disposer);
    }
  }
}

function wrapForDsh(
  spec: LunarToolSpec,
  defineToolFn: ((def: Record<string, unknown>) => unknown) | null,
): unknown {
  const def = {
    name: spec.name,
    description: spec.description,
    parameters: spec.parameters,
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: string) => [{ type: 'text', text: value }],
    },
    async execute(args: Record<string, unknown>) {
      const result = await spec.execute(args ?? {});
      return JSON.stringify(result, null, 2);
    },
  };
  return defineToolFn ? defineToolFn(def) : def;
}

export * from './runtime.ts';
export * from './tools.ts';
export * from './cybernetic.ts';
export * from './source-patcher.ts';
