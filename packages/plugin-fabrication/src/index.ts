import { Context, Service } from '@deepseek-ai/cordis';
import '@lunarstitch/core';
import { VirtualComputedMount } from '@lunarstitch/vfs';
import { importDxfToLunar, type DxfImportOptions, type DxfImportSummary } from './dxf-importer.ts';
import {
  createFabricationBundle,
  exportLayeredDxf,
  exportLayeredSvg,
  type FabricationBundle,
} from './exporters.ts';
import { exportTiledPdf, type TiledPdfExportOptions, type TiledPdfResult } from './pdf-exporter.ts';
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
        if (Object.keys(ir.panels).length === 0) {
          return {
            'README.txt': 'Blank project: no pattern panels authored yet.\n',
            'project.svg':
              '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 400" width="600mm" height="400mm" data-bounds-max-y="390" data-margin="10"></svg>\n',
            'bom.json': JSON.stringify(ir.bom, null, 2) + '\n',
          };
        }
        const contributors = ctx.lunar.listExportLayers();
        const files: Record<string, string | Uint8Array> = {
          'project.svg': exportLayeredSvg(ir, contributors),
          'project.dxf': exportLayeredDxf(ir, contributors),
          'project-a4.pdf': exportTiledPdf(ir, contributors, { paper: 'a4' }).bytes,
          'project-a0.pdf': exportTiledPdf(ir, contributors, { paper: 'a0' }).bytes,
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
    if (
      Object.keys(ir.panels).length === 0 &&
      !options?.material &&
      !options?.partNames &&
      !options?.panelNames
    ) {
      return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 400" width="600mm" height="400mm" data-bounds-max-y="390" data-margin="10"></svg>\n';
    }
    return exportLayeredSvg(ir, this.ctx.lunar.listExportLayers(), options);
  }

  exportDxf(options?: ScopeOptions): string {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) throw new Error('No compiled IR available for DXF export');
    return exportLayeredDxf(ir, this.ctx.lunar.listExportLayers(), options);
  }

  exportPdf(options?: TiledPdfExportOptions): TiledPdfResult {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) throw new Error('No compiled IR available for PDF export');
    return exportTiledPdf(ir, this.ctx.lunar.listExportLayers(), options);
  }

  importDxf(dxfText: string, options?: DxfImportOptions): DxfImportSummary {
    return importDxfToLunar(dxfText, options);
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
export * from './pdf-exporter.ts';
export * from './dxf-importer.ts';
