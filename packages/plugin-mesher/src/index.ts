import { Context, Service } from '@deepseek-ai/cordis';
import {
  boundsOfPointSets,
  type CompiledPanel,
  type LunarIr,
  type PanelMesh2DQuality,
  type PanelMesherOptions,
  type PanelMesherPlugin,
  type SimMesh2D,
} from '@lunarstitch/core';
import { VirtualComputedMount } from '@lunarstitch/vfs';
import { triangulateConstrained2D } from './cdt.ts';
import { buildDartCutBoundary, type PanelDartInput } from './dart-cutter.ts';
import {
  bindPanelSeamChains,
  evaluateMesh2DQuality,
  extractDihedralHinges,
} from './topology.ts';

declare module '@deepseek-ai/cordis' {
  interface Context {
    mesher: MesherService;
  }
}

export interface SceneMeshQualityAudit {
  schemaVersion: 'lunarstitch.mesh-quality/1';
  mesherId: string;
  targetSpacingMm: number;
  cutDarts: boolean;
  totalVertices: number;
  totalTriangles: number;
  totalDartSlits: number;
  totalHinges: number;
  globalMinAngleDeg: number;
  globalMaxAspectRatio: number;
  panels: PanelMesh2DQuality[];
}

export interface MesherConfig {
  targetSpacingMm: number;
  cutDarts: boolean;
  smoothingPasses: number;
}

const DEFAULT_CONFIG: MesherConfig = {
  targetSpacingMm: 22,
  cutDarts: true,
  smoothingPasses: 2,
};

function extractDartsForPanel(ir: LunarIr, panelName: string): PanelDartInput[] {
  const apparelExt = ir.extensions.apparel as
    | { darts?: Record<string, PanelDartInput> }
    | undefined;
  const darts = apparelExt?.darts ?? {};
  return Object.values(darts).filter((d) => d.panel === panelName);
}

/**
 * Generates an isotropic 2D Constrained Delaunay Triangulation (`SimMesh2D`) for
 * a single compiled panel, including physical V-slit dart cutouts, dihedral hinge
 * adjacency, and arc-length seam chain bindings.
 */
export function meshPanelCdt2D(
  ir: LunarIr,
  panel: CompiledPanel,
  options: PanelMesherOptions = {},
): SimMesh2D {
  const baseSpacing = options.targetSpacingMm ?? DEFAULT_CONFIG.targetSpacingMm;
  const cutDarts = options.cutDarts ?? DEFAULT_CONFIG.cutDarts;
  const smoothingPasses = options.smoothingPasses ?? DEFAULT_CONFIG.smoothingPasses;

  const contour = panel.sewOutline ?? panel.outline;
  const localContour = contour.map((pt) => ({
    x: pt.x - panel.x,
    y: pt.y - panel.y,
  }));

  // Clamp spacing gracefully on narrow straps/gussets so width always spans >= 2 triangles
  const b = boundsOfPointSets([localContour]);
  const minDim = Math.min(b.maxX - b.minX, b.maxY - b.minY);
  const effectiveSpacing = Math.max(
    5,
    Math.min(baseSpacing, Math.max(8, minDim * 0.48)),
  );

  // Exact anti-diagonal mirror-symmetric grid for folded-square bandanas (`dog_bandana_square`):
  // guarantees vertices sit strictly ON the diagonal fold line `x + y = L` and every outer triangle vertex `(i, j)`
  // has an exact 1-to-1 mirror twin `(K - j, K - i)` on the inner ply (0 sawtooth fold artifacts, 0 z-fighting!).
  if (panel.shape === 'dog_bandana_square') {
    const size = Math.max(b.maxX - b.minX, b.maxY - b.minY);
    const kDivs = Math.max(8, Math.min(20, Math.round(size / effectiveSpacing)));
    const panelCoordsMm: number[] = [];
    for (let j = 0; j <= kDivs; j += 1) {
      const py = b.minY + (j / kDivs) * (b.maxY - b.minY);
      for (let i = 0; i <= kDivs; i += 1) {
        const px = b.minX + (i / kDivs) * (b.maxX - b.minX);
        panelCoordsMm.push(px, py);
      }
    }
    const indices: number[] = [];
    const stride = kDivs + 1;
    for (let j = 0; j < kDivs; j += 1) {
      for (let i = 0; i < kDivs; i += 1) {
        const v00 = j * stride + i;
        const v10 = v00 + 1;
        const v01 = (j + 1) * stride + i;
        const v11 = v01 + 1;
        if (i + j === kDivs - 1) {
          // Fold-strip cells split along anti-diagonal `v01 -> v10` strictly ON the diagonal fold line `x + y = L`!
          indices.push(v00, v10, v01, v10, v11, v01);
        } else {
          // Interior cells split along vertical-drape diagonal `v00 -> v11` (exact mirror symmetry under `(i,j)<->(K-j,K-i)`)
          // giving continuous vertical membrane ribs that NEVER accordion-fold horizontally in Live mode!
          indices.push(v00, v10, v11, v00, v11, v01);
        }
      }
    }
    const hinges = extractDihedralHinges(panelCoordsMm, indices);
    const seamChains = bindPanelSeamChains(
      panel,
      Object.values(ir.paths),
      panelCoordsMm,
      indices,
      effectiveSpacing,
    );
    const quality = evaluateMesh2DQuality({
      panelName: panel.name,
      mesherId: 'cdt-2d',
      targetSpacingMm: effectiveSpacing,
      panelCoordsMm,
      indices,
      dartSlitCount: 0,
      constrainedEdgeCount: kDivs * 5,
      hingeCount: hinges.length,
    });
    return {
      panelName: panel.name,
      partName: panel.part,
      materialName: panel.material,
      mesherId: 'cdt-2d',
      targetSpacingMm: effectiveSpacing,
      panelCoordsMm,
      indices,
      dartSlits: [],
      seamChains,
      hinges,
      quality,
    };
  }

  const panelDarts = extractDartsForPanel(ir, panel.name);
  const { boundary, dartSlits } = buildDartCutBoundary(
    localContour,
    { x: panel.x, y: panel.y },
    panelDarts,
    effectiveSpacing,
    cutDarts,
  );

  const cdt = triangulateConstrained2D(boundary, {
    targetSpacingMm: effectiveSpacing,
    smoothingPasses,
  });

  const panelCoordsMm: number[] = [];
  for (const pt of cdt.points) {
    panelCoordsMm.push(pt.x, pt.y);
  }

  const hinges = extractDihedralHinges(panelCoordsMm, cdt.indices);
  const seamChains = bindPanelSeamChains(
    panel,
    Object.values(ir.paths),
    panelCoordsMm,
    cdt.indices,
    effectiveSpacing,
  );

  const quality = evaluateMesh2DQuality({
    panelName: panel.name,
    mesherId: 'cdt-2d',
    targetSpacingMm: effectiveSpacing,
    panelCoordsMm,
    indices: cdt.indices,
    dartSlitCount: dartSlits.length,
    constrainedEdgeCount: cdt.constrainedEdgeCount,
    hingeCount: hinges.length,
  });

  return {
    panelName: panel.name,
    partName: panel.part,
    materialName: panel.material,
    mesherId: 'cdt-2d',
    targetSpacingMm: effectiveSpacing,
    panelCoordsMm,
    indices: cdt.indices,
    dartSlits,
    seamChains,
    hinges,
    quality,
  };
}

/**
 * Standalone Cordis 2D Constrained Delaunay Mesher Service (`ctx.mesher`).
 *
 * Registers itself as a hot-pluggable `PanelMesherPlugin` in `ctx.lunar` and
 * mounts `/mesher` in VFS exposing live mesh quality audits and per-panel
 * topology summaries.
 */
let nextMesherInstanceId = 0;

export class MesherService extends Service {
  static inject = ['vfs', 'lunar'];

  private readonly instanceId = ++nextMesherInstanceId;
  private stateVersion = 0;
  private config: MesherConfig;
  private hasUserSpacingOverride = false;
  private cachedIr: LunarIr | null = null;
  private cachedConfigKey = '';
  private cachedMeshes: Record<string, SimMesh2D> = {};

  constructor(ctx: Context, initialConfig: Partial<MesherConfig> = {}) {
    super(ctx, 'mesher');
    this.config = { ...DEFAULT_CONFIG, ...initialConfig };

    const plugin: PanelMesherPlugin = {
      id: 'cdt-2d',
      label: '2D Constrained Delaunay Triangulation (Isotropic + Dart Slits)',
      meshIr: (ir, overrides) => this.meshIr(ir, overrides),
    };
    ctx.lunar.registerMesher(plugin, ctx);

    ctx.vfs.mount(
      '/mesher',
      new VirtualComputedMount(() => {
        const ir = ctx.lunar.getActiveIr();
        const files: Record<string, string> = {
          'config.json':
            JSON.stringify(
              {
                mesherId: 'cdt-2d',
                ...this.config,
              },
              null,
              2,
            ) + '\n',
        };
        if (!ir) return files;

        const meshes = this.getActiveMeshes();
        const audit = this.getQualityAudit();
        if (audit) {
          files['quality.json'] = JSON.stringify(audit, null, 2) + '\n';
        }
        for (const [panelName, mesh] of Object.entries(meshes)) {
          files[`panels/${panelName}.json`] =
            JSON.stringify(
              {
                panelName: mesh.panelName,
                partName: mesh.partName,
                materialName: mesh.materialName,
                mesherId: mesh.mesherId,
                quality: mesh.quality,
                dartSlits: mesh.dartSlits,
                seamChains: mesh.seamChains.map((c) => ({
                  pathName: c.pathName,
                  lengthMm: c.lengthMm,
                  sampleCount: c.samples.length,
                })),
              },
              null,
              2,
            ) + '\n';
        }
        return files;
      }),
      ctx,
    );
  }

  getStateVersion(): number {
    return this.stateVersion;
  }

  getStateSignature(): string {
    return (
      `mesh${this.instanceId}:v${this.stateVersion}:` +
      `${this.hasUserSpacingOverride ? 1 : 0}:${this.config.targetSpacingMm}:` +
      `${this.config.cutDarts ? 1 : 0}:${this.config.smoothingPasses}`
    );
  }

  getConfig(): MesherConfig {
    return { ...this.config };
  }

  setConfig(patch: Partial<MesherConfig>): MesherConfig {
    if (patch.targetSpacingMm !== undefined) {
      this.hasUserSpacingOverride = true;
    }
    this.config = {
      targetSpacingMm:
        patch.targetSpacingMm !== undefined
          ? Math.max(8, Math.min(60, patch.targetSpacingMm))
          : this.config.targetSpacingMm,
      cutDarts: patch.cutDarts !== undefined ? Boolean(patch.cutDarts) : this.config.cutDarts,
      smoothingPasses:
        patch.smoothingPasses !== undefined
          ? Math.max(0, Math.min(6, Math.round(patch.smoothingPasses)))
          : this.config.smoothingPasses,
    };
    this.stateVersion += 1;
    this.cachedIr = null;
    this.cachedMeshes = {};
    return this.getConfig();
  }

  private resolveEffectiveSpacing(ir: LunarIr, overrideSpacing?: number): number {
    if (overrideSpacing !== undefined) return overrideSpacing;
    if (this.hasUserSpacingOverride) return this.config.targetSpacingMm;
    const simSpacing = (
      ir.simulation as { physicsCage?: { targetSpacingMm?: number | null } } | null
    )?.physicsCage?.targetSpacingMm;
    return simSpacing ?? this.config.targetSpacingMm;
  }

  meshIr(ir: LunarIr, overrides: PanelMesherOptions = {}): Record<string, SimMesh2D> {
    const effective: MesherConfig = {
      targetSpacingMm: this.resolveEffectiveSpacing(ir, overrides.targetSpacingMm),
      cutDarts: overrides.cutDarts ?? this.config.cutDarts,
      smoothingPasses: overrides.smoothingPasses ?? this.config.smoothingPasses,
    };
    const key = `${effective.targetSpacingMm}:${effective.cutDarts}:${effective.smoothingPasses}`;

    if (this.cachedIr === ir && this.cachedConfigKey === key) {
      return this.cachedMeshes;
    }

    const out: Record<string, SimMesh2D> = {};
    for (const panel of Object.values(ir.panels)) {
      out[panel.name] = meshPanelCdt2D(ir, panel, effective);
    }
    this.cachedIr = ir;
    this.cachedConfigKey = key;
    this.cachedMeshes = out;
    return out;
  }

  getActiveMeshes(): Record<string, SimMesh2D> {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) return {};
    return this.meshIr(ir);
  }

  getQualityAudit(): SceneMeshQualityAudit | null {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) return null;
    const meshes = Object.values(this.meshIr(ir));
    const panels = meshes.map((m) => m.quality);
    const totalVertices = panels.reduce((s, p) => s + p.vertexCount, 0);
    const totalTriangles = panels.reduce((s, p) => s + p.triangleCount, 0);
    const totalDartSlits = panels.reduce((s, p) => s + p.dartSlitCount, 0);
    const totalHinges = panels.reduce((s, p) => s + p.hingeCount, 0);
    const globalMinAngleDeg =
      panels.length > 0 ? Math.min(...panels.map((p) => p.minAngleDeg)) : 0;
    const globalMaxAspectRatio =
      panels.length > 0 ? Math.max(...panels.map((p) => p.maxAspectRatio)) : 1;

    return {
      schemaVersion: 'lunarstitch.mesh-quality/1',
      mesherId: 'cdt-2d',
      targetSpacingMm: this.resolveEffectiveSpacing(ir),
      cutDarts: this.config.cutDarts,
      totalVertices,
      totalTriangles,
      totalDartSlits,
      totalHinges,
      globalMinAngleDeg: Number(globalMinAngleDeg.toFixed(2)),
      globalMaxAspectRatio: Number(globalMaxAspectRatio.toFixed(2)),
      panels,
    };
  }
}

export const name = 'lunarstitch-mesher';
export const inject = ['vfs', 'lunar'] as const;

export function apply(ctx: Context, config: Partial<MesherConfig> = {}): void {
  new MesherService(ctx, config);
}

export * from './cdt.ts';
export * from './dart-cutter.ts';
export * from './topology.ts';
