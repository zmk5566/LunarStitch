import { Context, Service } from '@deepseek-ai/cordis';
import { hashCanonicalJson } from '@lunarstitch/core';
import { VirtualComputedMount } from '@lunarstitch/vfs';
import {
  evaluateCalibration,
  type CalibrationQuality,
  type HomographyMatrix3x3,
} from './homography.ts';
import {
  computeAutoNestLayout,
  cornersNormToPx,
  createDefaultCalibration,
  createDefaultNestState,
  type ProjectorCalibration,
  type ProjectorNestState,
  type ProjectorPiecePlacement,
  type ProjectorScarMarker,
} from './model.ts';

declare module '@deepseek-ai/cordis' {
  interface Context {
    projector: ProjectorService;
  }
}

/**
 * First-class Cordis plugin service (`ctx.projector`) for paperless cutting-table projection:
 * 1. Exact 4-point planar homography calibration (mat mm -> projector pixels + inverse H^-1)
 * 2. Non-destructive per-piece light-table nesting & leather hide-aware scar avoidance markers
 * 3. Read-only virtual VFS mount at `/projector/**` (auto-unmounts cleanly on hot-unload)
 */
let nextProjectorInstanceId = 0;

export class ProjectorService extends Service {
  static inject = ['vfs', 'lunar'];

  private readonly instanceId = ++nextProjectorInstanceId;
  private calibration: ProjectorCalibration = createDefaultCalibration();
  private nest: ProjectorNestState = createDefaultNestState();
  private stateVersion = 0;

  constructor(ctx: Context) {
    super(ctx, 'projector');

    const mount = new VirtualComputedMount(() => this.buildVirtualFiles());
    ctx.vfs.mount('/projector', mount, ctx);
  }

  getStateVersion(): number {
    return this.stateVersion;
  }

  getStateSignature(): string {
    return `proj${this.instanceId}:v${this.stateVersion}:${hashCanonicalJson({
      calibration: this.calibration,
      nest: this.nest,
    }).slice(0, 16)}`;
  }

  getCalibration(): ProjectorCalibration {
    return structuredClone(this.calibration);
  }

  setCalibration(next: ProjectorCalibration): void {
    this.calibration = structuredClone(next);
    this.stateVersion += 1;
  }

  resetCalibration(presetId?: string): ProjectorCalibration {
    this.calibration = createDefaultCalibration(presetId ?? this.calibration.presetId);
    this.stateVersion += 1;
    return this.getCalibration();
  }

  getNestState(): ProjectorNestState {
    return structuredClone(this.nest);
  }

  setNestState(next: ProjectorNestState): void {
    this.nest = structuredClone(next);
    this.stateVersion += 1;
  }

  resetNestForPieces(
    pieces: Array<{ panelName: string; widthMm: number; heightMm: number }>,
  ): ProjectorNestState {
    this.nest = {
      ...this.nest,
      pieces: computeAutoNestLayout(
        pieces,
        this.calibration.matWidthMm,
        this.calibration.matHeightMm,
      ),
    };
    this.stateVersion += 1;
    return this.getNestState();
  }

  updatePiecePlacement(panelName: string, patch: Partial<ProjectorPiecePlacement>): void {
    const prev = this.nest.pieces[panelName] ?? {
      xMm: this.calibration.matWidthMm * 0.5,
      yMm: this.calibration.matHeightMm * 0.5,
      rotationDeg: 0,
      mirrorX: false,
      mirrorY: false,
      hidden: false,
    };
    this.nest = {
      ...this.nest,
      pieces: {
        ...this.nest.pieces,
        [panelName]: { ...prev, ...patch },
      },
    };
    this.stateVersion += 1;
  }

  addScarMarker(xMm: number, yMm: number, radiusMm = 28, label?: string): ProjectorScarMarker {
    const marker: ProjectorScarMarker = {
      id: `scar_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      xMm: Number(xMm.toFixed(1)),
      yMm: Number(yMm.toFixed(1)),
      radiusMm: Math.max(8, Math.min(250, radiusMm)),
      label,
    };
    this.nest = {
      ...this.nest,
      scars: [...this.nest.scars, marker],
    };
    this.stateVersion += 1;
    return marker;
  }

  updateScarMarker(id: string, patch: Partial<Omit<ProjectorScarMarker, 'id'>>): void {
    this.nest = {
      ...this.nest,
      scars: this.nest.scars.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    };
    this.stateVersion += 1;
  }

  removeScarMarker(id: string): void {
    this.nest = {
      ...this.nest,
      scars: this.nest.scars.filter((s) => s.id !== id),
    };
    this.stateVersion += 1;
  }

  evaluateForViewport(
    viewportWidth: number,
    viewportHeight: number,
  ): {
    homography: HomographyMatrix3x3 | null;
    inverse: HomographyMatrix3x3 | null;
    cssMatrix3d: string | null;
    quality: CalibrationQuality;
  } {
    const dst = cornersNormToPx(this.calibration.cornersNorm, viewportWidth, viewportHeight);
    return evaluateCalibration(this.calibration.matWidthMm, this.calibration.matHeightMm, dst);
  }

  private buildVirtualFiles(): Record<string, string> {
    const refVp = this.calibration.calibratedViewport ?? { width: 1920, height: 1080 };
    const evalRes = this.evaluateForViewport(refVp.width, refVp.height);
    return {
      '/calibration.json': JSON.stringify(this.calibration, null, 2) + '\n',
      '/nest.json': JSON.stringify(this.nest, null, 2) + '\n',
      '/homography.json':
        JSON.stringify(
          {
            viewport: refVp,
            valid: evalRes.quality.valid,
            isConvex: evalRes.quality.isConvex,
            maxReprojErrorPx: evalRes.quality.maxReprojErrorPx,
            matrix3x3: evalRes.homography,
            inverse3x3: evalRes.inverse,
            cssMatrix3d: evalRes.cssMatrix3d,
          },
          null,
          2,
        ) + '\n',
    };
  }
}

export const name = 'lunarstitch-projector';
export const inject = ['vfs', 'lunar'] as const;

export function apply(ctx: Context): void {
  ctx.plugin(ProjectorService);
}

export * from './homography.ts';
export * from './model.ts';
