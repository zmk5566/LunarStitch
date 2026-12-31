import { Context, type Fiber } from '@deepseek-ai/cordis';
import * as corePlugin from '@lunarstitch/core';
import type { LunarService } from '@lunarstitch/core';
import * as apparelPlugin from '@lunarstitch/plugin-apparel';
import * as dslLunarPlugin from '@lunarstitch/plugin-dsl-lunar';
import * as embellishmentPlugin from '@lunarstitch/plugin-embellishment';
import type { EmbellishmentService } from '@lunarstitch/plugin-embellishment';
import * as fabricationPlugin from '@lunarstitch/plugin-fabrication';
import type { FabricationService } from '@lunarstitch/plugin-fabrication';
import * as leatherPlugin from '@lunarstitch/plugin-leather';
import * as mannequinPlugin from '@lunarstitch/plugin-mannequin';
import type { MannequinService } from '@lunarstitch/plugin-mannequin';
import * as mesherPlugin from '@lunarstitch/plugin-mesher';
import type { MesherService } from '@lunarstitch/plugin-mesher';
import * as patternEditorPlugin from '@lunarstitch/plugin-pattern-editor';
import type { PatternEditorService } from '@lunarstitch/plugin-pattern-editor';
import * as physicsPlugin from '@lunarstitch/plugin-physics';
import type { PhysicsService } from '@lunarstitch/plugin-physics';
import * as projectorPlugin from '@lunarstitch/plugin-projector';
import type { ProjectorService } from '@lunarstitch/plugin-projector';
import * as vfsPlugin from '@lunarstitch/vfs';
import type { VfsService } from '@lunarstitch/vfs';

export interface LunarPluginFlags {
  leather?: boolean;
  apparel?: boolean;
  mesher?: boolean;
  mannequin?: boolean;
  fabrication?: boolean;
  physics?: boolean;
  patternEditor?: boolean;
  embellishment?: boolean;
  projector?: boolean;
}

export interface CreateLunarRuntimeOptions {
  initialFiles?: Record<string, string | Uint8Array>;
  entryPath?: string;
  autoCompile?: boolean;
  plugins?: LunarPluginFlags;
}

export interface LunarRuntimeHandle {
  ctx: Context;
  readonly ready: Promise<void>;
  readonly vfs: VfsService;
  readonly lunar: LunarService;
  readonly mesher: MesherService | undefined;
  readonly mannequin: MannequinService | undefined;
  readonly fabrication: FabricationService | undefined;
  readonly physics: PhysicsService | undefined;
  readonly patternEditor: PatternEditorService | undefined;
  readonly embellishment: EmbellishmentService | undefined;
  readonly projector: ProjectorService | undefined;
  forks: Record<string, Fiber>;
  togglePlugin(pluginId: keyof LunarPluginFlags, enabled: boolean): Promise<boolean>;
  isPluginEnabled(pluginId: keyof LunarPluginFlags): boolean;
  dispose(): Promise<void>;
}

const OPTIONAL_PLUGINS = {
  leather: leatherPlugin,
  apparel: apparelPlugin,
  mesher: mesherPlugin,
  mannequin: mannequinPlugin,
  fabrication: fabricationPlugin,
  physics: physicsPlugin,
  patternEditor: patternEditorPlugin,
  embellishment: embellishmentPlugin,
  projector: projectorPlugin,
} as const;

/**
 * Bootstraps a complete, browser- and Node-compatible Cordis runtime with VFS
 * and the requested LunarStitch domain plugins.
 *
 * Every optional domain plugin is mounted as an independent Cordis fiber so it
 * can be dynamically enabled/disabled at runtime with automatic effect reversal.
 */
export function createLunarRuntime(options: CreateLunarRuntimeOptions = {}): LunarRuntimeHandle {
  const ctx = new Context();
  const flags: Required<LunarPluginFlags> = {
    leather: options.plugins?.leather ?? true,
    apparel: options.plugins?.apparel ?? true,
    mesher: options.plugins?.mesher ?? true,
    mannequin: options.plugins?.mannequin ?? true,
    fabrication: options.plugins?.fabrication ?? true,
    physics: options.plugins?.physics ?? true,
    patternEditor: options.plugins?.patternEditor ?? true,
    embellishment: options.plugins?.embellishment ?? true,
    projector: options.plugins?.projector ?? true,
  };

  const forks: Record<string, Fiber> = {};

  let initialized = false;
  const togglePlugin = async (
    pluginId: keyof LunarPluginFlags,
    enabled: boolean,
  ): Promise<boolean> => {
    const runToggle = async (): Promise<boolean> => {
      const existing = forks[pluginId];
      if (enabled && !existing) {
        const fiber = ctx.plugin(OPTIONAL_PLUGINS[pluginId]);
        forks[pluginId] = fiber;
        await fiber;
        return true;
      }
      if (!enabled && existing) {
        delete forks[pluginId];
        await existing.dispose();
        return false;
      }
      return Boolean(forks[pluginId]);
    };
    const vfs = initialized ? ctx.get('vfs') : undefined;
    return vfs ? await vfs.runExclusiveCommit(runToggle) : await runToggle();
  };

  const ready = (async () => {
    forks.vfs = await ctx.plugin(vfsPlugin, { initialFiles: options.initialFiles });
    forks.core = await ctx.plugin(corePlugin);
    forks.dslLunar = await ctx.plugin(dslLunarPlugin, {
      entryPath: options.entryPath ?? '/src/project.lunar',
      autoCompile: options.autoCompile ?? true,
    });
    for (const key of Object.keys(OPTIONAL_PLUGINS) as Array<keyof LunarPluginFlags>) {
      if (flags[key]) {
        await togglePlugin(key, true);
      }
    }
    initialized = true;
  })();

  return {
    ctx,
    ready,
    get vfs(): VfsService {
      const s = ctx.get('vfs');
      if (!s) throw new Error('VfsService is not active');
      return s;
    },
    get lunar(): LunarService {
      const s = ctx.get('lunar');
      if (!s) throw new Error('LunarService is not active');
      return s;
    },
    get mesher(): MesherService | undefined {
      return ctx.get('mesher');
    },
    get mannequin(): MannequinService | undefined {
      return ctx.get('mannequin');
    },
    get fabrication(): FabricationService | undefined {
      return ctx.get('fabrication');
    },
    get physics(): PhysicsService | undefined {
      return ctx.get('physics');
    },
    get patternEditor(): PatternEditorService | undefined {
      return ctx.get('patternEditor');
    },
    get embellishment(): EmbellishmentService | undefined {
      return ctx.get('embellishment');
    },
    get projector(): ProjectorService | undefined {
      return ctx.get('projector');
    },
    forks,
    togglePlugin,
    isPluginEnabled: (id) => Boolean(forks[id]),
    async dispose() {
      await ready;
      for (const fork of Object.values(forks).reverse()) {
        await fork.dispose();
      }
    },
  };
}
