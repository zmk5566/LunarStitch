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
 * Usage inside `dsh` via `lunarstitch.patch.yml`:
 *   dsh headless --patch packages/plugin-dsh/lunarstitch.patch.yml "Inspect the active bodice and optimize bust ease"
 *   dsh tui      --patch packages/plugin-dsh/lunarstitch.patch.yml
 *
 * When loaded into a `dsh` host context:
 *   1. Waits cleanly for optional `tools` and `systemPrompt` host services via Cordis `inject`.
 *   2. Mounts the full LunarStitch VFS + domain plugin graph (DSL, leather, apparel, mesher,
 *      mannequin, fabrication, pattern-editor, embellishment, projector, AVBD physics).
 *   3. Optionally loads `config.projectFile` (or `config.defaultExample`) into `/src/project.lunar`
 *      and compiles it so the agent immediately has live 2D/3D/projector state on Turn 1.
 *   4. Registers LunarStitch's atelier system-prompt section and live workspace context snapshot
 *      onto `ctx.systemPrompt` (when provided by `dsh`).
 *   5. Registers all 32 VFS-backed Guarded Agent tools onto `ctx.tools` via `@deepseek-ai/dsh-tools`.
 */
export const name = 'lunarstitch-dsh';

export interface DshToolsServiceLike {
  register(tool: unknown): (() => void) | void;
}

export interface DshSystemPromptServiceLike {
  section(section: {
    name: string;
    order: number;
    text: string | ((ctx: unknown) => string);
    interpolate?: boolean;
  }): (() => void) | void;
  context(context: {
    name: string;
    order: number;
    text: string | ((ctx: unknown) => string);
    interpolate?: boolean;
  }): (() => void) | void;
}

export interface LunarDshConfig {
  entryPath?: string;
  initialFiles?: Record<string, string | Uint8Array>;
  /** Optional local `.lunar` file path (resolved relative to process.cwd()) loaded on boot in Node hosts. */
  projectFile?: string;
  /** Optional built-in example relative path (e.g. "examples/apparel/tailored-short-sleeve-top.lunar") loaded when no initialFiles/projectFile are given. */
  defaultExample?: string;
}

const LUNAR_DSH_PROMPT_SECTION = `## LunarStitch Soft-Structure Authoring & Fabrication Plugin

You have direct access to the **LunarStitch** parametric patternmaking, 3D cloth/leather physics, surface embellishment, and 1:1 cutting-table projector engine through \`lunar_*\` tools and a Plan-9 Virtual File System (\`/src\`, \`/compiled\`, \`/draft\`, \`/mesher\`, \`/physics\`, \`/ornaments\`, \`/projector\`, \`/out\`, \`/cybernetic\`).

Workflow discipline:
- Start from a loaded project: if \`/src/project.lunar\` is empty, call \`lunar_load_project\` with a local \`.lunar\` file path or built-in example ID.
- Before editing 2D Draft nodes, Bézier curves, or darts, ALWAYS call \`lunar_inspect_draft\` first to get exact \`nodeId\`, \`segmentId\`, and \`dartName\` IDs, and check the returned Walk-Seam summary for length mismatches.
- For exploratory fit tuning, use \`lunar_diagnose_fit\`, \`lunar_propose_edit\` / \`lunar_patch_param\` (with \`evaluatePhysics: true\`), or \`lunar_auto_optimize\`, then commit approved sandbox proposals with \`lunar_apply_proposal\`.
- Use \`lunar_inspect_projector\`, \`lunar_configure_projector\` (including \`focusPiece\` to switch solo piece views and \`panXMm\`/\`panYMm\` to shift oversized pieces), \`lunar_arrange_projector_piece\`, and \`lunar_manage_projector_scars\` to prepare paperless 1:1 cutting-table layouts.
- When ready for physical cutting or sewing, call \`lunar_export_fabrication\` to write cut-ready 1:1 A4/A0 PDFs, layered SVG, AAMA/R12 DXF, and BOM JSON to disk.`;

function buildLiveWorkspaceContextText(ctx: Context, proposals: GuardedProposalManager): string {
  const lunar = ctx.get('lunar');
  const ir = lunar?.getActiveIr();
  if (!ir) {
    return 'LunarStitch workspace: no project loaded yet. Call `lunar_load_project` to open a local `.lunar` file or a built-in apparel/pets/leather example.';
  }
  const panelNames = Object.keys(ir.panels);
  const mannequin = ctx.get('mannequin')?.getPrimaryMannequin();
  const seamWalk = ctx.get('patternEditor')?.getSeamWalkAudit();
  const proj = ctx.get('projector');
  const cal = proj?.getCalibration();
  const nest = proj?.getNestState();
  const pendingCount = proposals.list().filter((p) => p.status === 'pending').length;

  const lines: string[] = [
    `LunarStitch active project: "${ir.project.name}" (${panelNames.length} panels: ${panelNames.join(', ')})`,
  ];
  if (mannequin) {
    lines.push(
      `Mannequin: ${mannequin.preset} (bust ${mannequin.measurementsMm.bust}mm, waist ${mannequin.measurementsMm.waist}mm, hip ${mannequin.measurementsMm.hip}mm)`,
    );
  }
  if (seamWalk && seamWalk.mismatchCount > 0) {
    lines.push(
      `Walk-Seam warning: ${seamWalk.mismatchCount} seam(s) mismatched (max delta ${seamWalk.maxAbsDeltaMm.toFixed(1)}mm)`,
    );
  }
  if (cal && nest) {
    const focusDesc = nest.focusedPanel ? `solo piece "${nest.focusedPanel}"` : 'all pieces';
    lines.push(
      `Cutting-Table Projector: ${cal.presetId} (${Math.round(cal.matWidthMm)}×${Math.round(cal.matHeightMm)}mm, view=${focusDesc}, scars=${nest.scars.length}, theme=${nest.theme})`,
    );
  }
  if (pendingCount > 0) {
    lines.push(`Guarded sandbox: ${pendingCount} pending proposal(s) awaiting lunar_apply_proposal or lunar_discard_proposal.`);
  }
  return lines.join('\n');
}

async function maybeLoadInitialProjectFromDisk(
  ctx: Context,
  entryPath: string,
  config: LunarDshConfig,
): Promise<void> {
  if (config.initialFiles && Object.keys(config.initialFiles).length > 0) return;
  const candidate = config.projectFile || config.defaultExample;
  if (!candidate || typeof process === 'undefined' || !process.versions?.node) return;
  try {
    const fsSpec: string = 'node:fs/promises';
    const pathSpec: string = 'node:path';
    const urlSpec: string = 'node:url';
    const fsMod = (await import(/* @vite-ignore */ fsSpec)) as typeof import('node:fs/promises');
    const pathMod = (await import(/* @vite-ignore */ pathSpec)) as typeof import('node:path');
    const urlMod = (await import(/* @vite-ignore */ urlSpec)) as typeof import('node:url');
    const pkgDir = pathMod.dirname(urlMod.fileURLToPath(import.meta.url));
    const repoRoot = pathMod.resolve(pkgDir, '../../..');
    const resolved = pathMod.isAbsolute(candidate)
      ? candidate
      : (await fsMod
          .access(pathMod.resolve(process.cwd(), candidate))
          .then(() => pathMod.resolve(process.cwd(), candidate))
          .catch(() => pathMod.resolve(repoRoot, candidate)));
    const source = await fsMod.readFile(resolved, 'utf8');
    if (source.trim()) {
      await ctx.get('vfs')?.writeText(entryPath, source);
      const compiled = await ctx.get('lunar')?.compileFromVfs(entryPath);
      if (compiled?.ok && compiled.ir && ctx.get('projector')) {
        const pieces = Object.entries(compiled.ir.panels).map(([panelName, p]) => {
          const b = p.outline && p.outline.length > 0 ? corePlugin.boundsOfPointSets([p.outline]) : null;
          return {
            panelName,
            widthMm: Math.max(12, b ? b.maxX - b.minX : (p.width ?? 120)),
            heightMm: Math.max(12, b ? b.maxY - b.minY : (p.height ?? 120)),
          };
        });
        ctx.get('projector')?.resetNestForPieces(pieces);
      }
    }
  } catch {
    // Silent fallback when configured file is absent; agent can call lunar_load_project.
  }
}

export async function apply(ctx: Context, config: LunarDshConfig = {}): Promise<void> {
  const entryPath = config.entryPath ?? '/src/project.lunar';

  // Ensure the full LunarStitch Cordis plugin graph is active in this host context.
  if (!ctx.get('vfs')) {
    await ctx.plugin(vfsPlugin, { initialFiles: config.initialFiles });
  }
  if (!ctx.get('lunar')) {
    await ctx.plugin(corePlugin);
    await ctx.plugin(dslLunarPlugin, { entryPath });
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

  await maybeLoadInitialProjectFromDisk(ctx, entryPath, config);

  const proposals = new GuardedProposalManager(ctx);
  const tools = buildLunarTools(ctx, proposals);

  // Register atelier workflow guide & live dynamic context whenever DSH `systemPrompt` is available
  ctx.inject(['systemPrompt' as never], (promptCtx) => {
    const hostSystemPrompt = promptCtx.get('systemPrompt') as DshSystemPromptServiceLike | undefined;
    if (!hostSystemPrompt || typeof hostSystemPrompt.section !== 'function') return;
    const disposeSection = hostSystemPrompt.section({
      name: 'lunarstitch:atelier-guide',
      order: 2500,
      interpolate: false,
      text: LUNAR_DSH_PROMPT_SECTION,
    });
    if (typeof disposeSection === 'function') {
      promptCtx.effect(() => disposeSection);
    }
    if (typeof hostSystemPrompt.context === 'function') {
      const disposeContext = hostSystemPrompt.context({
        name: 'lunarstitch:workspace-state',
        order: 220,
        interpolate: false,
        text: () => buildLiveWorkspaceContextText(ctx, proposals),
      });
      if (typeof disposeContext === 'function') {
        promptCtx.effect(() => disposeContext);
      }
    }
  });

  // Register all 32 VFS-backed Guarded Agent tools whenever DSH `tools` is available (order-independent!)
  const toolsFiber = ctx.inject(['tools' as never], async (toolsCtx) => {
    const hostTools = toolsCtx.get('tools') as DshToolsServiceLike | undefined;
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
        toolsCtx.effect(() => disposer);
      }
    }
  });
  if (ctx.get('tools')) {
    await toolsFiber;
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
