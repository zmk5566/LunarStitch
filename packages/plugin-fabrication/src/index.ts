import { Context, Service } from '@deepseek-ai/cordis';
import '@lunarstitch/core';
import { VirtualComputedMount } from '@lunarstitch/vfs';
import {
  createFabricationBundle,
  exportLayeredDxf,
  exportLayeredSvg,
  type FabricationBundle,
} from './exporters.ts';
import type { ScopeOptions } from './scope.ts';

declare module '@deepseek-ai/cordis' {
  interface Context {
    fabrication: FabricationService;
  }
}

export class FabricationService extends Service {
  static inject = ['vfs', 'lunar'];

  constructor(ctx: Context) {
    super(ctx, 'fabrication');

    // Mount `/out` as a reactive read-only virtual fabrication directory.
    ctx.vfs.mount(
      '/out',
      new VirtualComputedMount(() => {
        const ir = ctx.lunar.getActiveIr();
        if (!ir) {
          return {
            'README.txt': 'No compiled LunarStitch project is active. Write /src/project.lunar to generate outputs.\n',
          };
        }
        const contributors = ctx.lunar.listExportLayers();
        const files: Record<string, string> = {
          'project.svg': exportLayeredSvg(ir, contributors),
          'project.dxf': exportLayeredDxf(ir, contributors),
          'bom.json': JSON.stringify(ir.bom, null, 2) + '\n',
        };
        const bundle = createFabricationBundle(ir, contributors);
        for (const [relPath, content] of Object.entries(bundle.files)) {
          files[`fabrication/${relPath}`] = content;
        }
        return files;
      }),
      ctx,
    );
  }

  exportSvg(options?: ScopeOptions & { margin?: number }): string {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) throw new Error('No compiled IR available for SVG export');
    return exportLayeredSvg(ir, this.ctx.lunar.listExportLayers(), options);
  }

  exportDxf(options?: ScopeOptions): string {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) throw new Error('No compiled IR available for DXF export');
    return exportLayeredDxf(ir, this.ctx.lunar.listExportLayers(), options);
  }

  createBundle(options?: { margin?: number; coordinateMode?: 'preserve' | 'local' }): FabricationBundle {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) throw new Error('No compiled IR available for fabrication bundle');
    return createFabricationBundle(ir, this.ctx.lunar.listExportLayers(), options);
  }
}

export const name = 'lunarstitch-fabrication';
export const inject = ['vfs', 'lunar'] as const;

export function apply(ctx: Context): void {
  new FabricationService(ctx);
}

export * from './scope.ts';
export * from './exporters.ts';
