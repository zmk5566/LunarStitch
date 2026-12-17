import { Context, Service } from '@deepseek-ai/cordis';
import type {
  PanelMesh3D,
  PhysicsSolverPlugin,
  Point3D,
  SceneSeamAudit,
  SolverStatus,
} from '@lunarstitch/core';
import {
  auditMannequinCollisions,
  computePanelStrainFields,
  type PanelStrainField,
  type SceneCollisionAudit,
  type SceneStrainAudit,
} from '@lunarstitch/plugin-mannequin';
import { VirtualComputedMount } from '@lunarstitch/vfs';
import {
  UnifiedXpbdThinShellSolver,
  type SolverStepTelemetry,
  type XpbdSolverOptions,
} from './xpbd-solver.ts';

declare module '@deepseek-ai/cordis' {
  interface Context {
    physics: PhysicsService;
  }
}

export type PhysicsSimulationMode = 'pre-wrap' | 'interactive' | 'pro';

export interface PhysicsFrameSnapshot {
  mode: PhysicsSimulationMode;
  tick: number;
  simTimeSeconds: number;
  stitchProgress: number;
  kineticEnergyJ: number;
  maxVelocityMs: number;
  activeContacts: number;
  stepComputeMs: number;
  panelMeshes: PanelMesh3D[];
  strainFields: Record<string, PanelStrainField>;
  strainAudit: SceneStrainAudit;
  seamGapSummary: {
    meanGapMm: number;
    maxGapMm: number;
    perSeam: Array<{ seamName: string; meanGapMm: number; maxGapMm: number }>;
  };
  dartGapSummary: {
    dartCount: number;
    meanGapMm: number;
    maxGapMm: number;
  };
  collisionAudit: SceneCollisionAudit | null;
}

export interface PhysicsColliderProxy {
  kind: 'plane' | 'cylinder' | 'box' | 'mannequin_slices' | 'triangle_mesh';
  id: string;
  bounds: { min: Point3D; max: Point3D };
  payload: unknown;
}

/**
 * Unified Dual-Mode Thin-Shell Physics Service (`ctx.physics`).
 *
 * Consumes canonical `SolverIR` + analytical mannequin / support-form SDFs from
 * `ctx.mannequin` (Stage A) and runs zero-hardcode continuum thin-shell physics
 * (Stage B), mounting honest simulated telemetry & audits at `/physics/**` in VFS
 * without mutating authoritative 2D patterns (`/out/**`) or Stage A `/scene/**`.
 */
export class PhysicsService extends Service {
  static inject = ['vfs', 'lunar'];

  readonly status: SolverStatus = {
    solverId: 'lunarstitch-xpbd-shell@1',
    ready: true,
    mode: 'dynamic',
    note: 'Unified Continuum Thin-Shell Solver (Orthotropic Baraff-Witkin Membrane + Grinspun Dihedral Bending + Dart/Seam Zippers + Analytical SDF Friction).',
  };

  private solver: UnifiedXpbdThinShellSolver | null = null;
  private basePanelMeshes: PanelMesh3D[] = [];
  private boundSignature = '';
  private simMode: PhysicsSimulationMode = 'pre-wrap';
  private lastSnapshot: PhysicsFrameSnapshot | null = null;

  constructor(ctx: Context) {
    super(ctx, 'physics');

    const plugin: PhysicsSolverPlugin = {
      id: this.status.solverId,
      label: 'Unified Continuum Thin-Shell Solver (Interactive XPBD)',
      status: this.status,
      step: (dtSeconds) => {
        this.step(dtSeconds);
      },
    };
    ctx.lunar.registerSolver(plugin, ctx);

    // Mount `/physics` virtual telemetry directory (cleanly separated from Stage A `/scene`)
    ctx.vfs.mount(
      '/physics',
      new VirtualComputedMount(() => {
        const snap = this.lastSnapshot;
        const files: Record<string, string> = {
          'status.json':
            JSON.stringify(
              {
                ...this.status,
                activeMode: this.simMode,
                initialized: Boolean(this.solver),
                tick: snap?.tick ?? 0,
              },
              null,
              2,
            ) + '\n',
        };
        if (snap) {
          files['telemetry.json'] =
            JSON.stringify(
              {
                mode: snap.mode,
                tick: snap.tick,
                simTimeSeconds: snap.simTimeSeconds,
                stitchProgress: snap.stitchProgress,
                kineticEnergyJ: snap.kineticEnergyJ,
                maxVelocityMs: snap.maxVelocityMs,
                activeContacts: snap.activeContacts,
                stepComputeMs: snap.stepComputeMs,
                dartGaps: snap.dartGapSummary,
                seamGaps: snap.seamGapSummary,
              },
              null,
              2,
            ) + '\n';
          files['strain-audit.json'] = JSON.stringify(snap.strainAudit, null, 2) + '\n';
          files['seam-audit.json'] =
            JSON.stringify(
              {
                schemaVersion: 'lunarstitch.seam-audit/1',
                arrangementMode: 'physical-drape',
                totalSeams: snap.seamGapSummary.perSeam.length,
                globalMeanGapMm: snap.seamGapSummary.meanGapMm,
                globalMaxGapMm: snap.seamGapSummary.maxGapMm,
                seams: snap.seamGapSummary.perSeam,
              },
              null,
              2,
            ) + '\n';
          if (snap.collisionAudit) {
            files['collision-audit.json'] = JSON.stringify(snap.collisionAudit, null, 2) + '\n';
          }
        }
        return files;
      }),
      ctx,
    );
  }

  getMode(): PhysicsSimulationMode {
    return this.simMode;
  }

  setMode(mode: PhysicsSimulationMode): void {
    this.simMode = mode;
    if (mode === 'pre-wrap') {
      this.reset();
    }
  }

  /**
   * Initializes (or re-initializes if scene/IR/mesher/forms changed) the solver
   * directly from the active `SolverIR` and Stage A colliders.
   */
  initializeFromScene(options: XpbdSolverOptions = {}): PhysicsFrameSnapshot | null {
    const mannequinSvc = this.ctx.get('mannequin');
    const ir = this.ctx.lunar.getActiveIr();
    if (!mannequinSvc || !ir) {
      this.solver = null;
      this.lastSnapshot = null;
      return null;
    }

    const baseMeshes = mannequinSvc.getPanelMeshes();
    const solverIr = mannequinSvc.getSolverIr();
    if (!solverIr || baseMeshes.length === 0) {
      this.solver = null;
      this.lastSnapshot = null;
      return null;
    }

    const mannequins = Object.values(mannequinSvc.getMannequins());
    const supportForms = mannequinSvc.getActiveSupportForms();
    const sig =
      `${ir.project.name}:${solverIr.arrangementMode}:${solverIr.totalVertices}:${solverIr.totalTriangles}:` +
      `${solverIr.totalDartSlits}:${solverIr.totalSeamZippers}:${supportForms.map((f) => f.name).join(',')}`;

    this.basePanelMeshes = baseMeshes;
    this.boundSignature = sig;
    this.solver = new UnifiedXpbdThinShellSolver(solverIr, mannequins, supportForms, options);
    if (this.simMode === 'pre-wrap') {
      this.simMode = 'interactive';
    }
    this.lastSnapshot = this.buildSnapshot(this.solver.getTelemetry(), false);
    return this.lastSnapshot;
  }

  private ensureInitialized(): UnifiedXpbdThinShellSolver | null {
    const mannequinSvc = this.ctx.get('mannequin');
    const ir = this.ctx.lunar.getActiveIr();
    if (!mannequinSvc || !ir) return null;
    const solverIr = mannequinSvc.getSolverIr();
    if (!solverIr) return null;
    const supportForms = mannequinSvc.getActiveSupportForms();
    const sig =
      `${ir.project.name}:${solverIr.arrangementMode}:${solverIr.totalVertices}:${solverIr.totalTriangles}:` +
      `${solverIr.totalDartSlits}:${solverIr.totalSeamZippers}:${supportForms.map((f) => f.name).join(',')}`;

    if (!this.solver || this.boundSignature !== sig) {
      this.initializeFromScene();
    }
    return this.solver;
  }

  step(dtSeconds = 1 / 60, computeFullCollisionAudit = false): PhysicsFrameSnapshot | null {
    const solver = this.ensureInitialized();
    if (!solver) return null;
    const telemetry = solver.step(dtSeconds);
    this.lastSnapshot = this.buildSnapshot(telemetry, computeFullCollisionAudit);
    return this.lastSnapshot;
  }

  /**
   * Advances `frameCount` frames deterministically (ideal for headless tests,
   * Pro convergence previews, and DSH Agent evaluation).
   */
  stepMany(frameCount: number, dtSeconds = 1 / 60): PhysicsFrameSnapshot | null {
    const solver = this.ensureInitialized();
    if (!solver) return null;
    let telemetry = solver.getTelemetry();
    for (let i = 0; i < frameCount; i += 1) {
      telemetry = solver.step(dtSeconds);
    }
    this.lastSnapshot = this.buildSnapshot(telemetry, true);
    return this.lastSnapshot;
  }

  reset(): void {
    this.solver?.reset();
    this.solver = null;
    this.boundSignature = '';
    this.lastSnapshot = null;
  }

  beginGrab(panelName: string, localVertexIdx: number, target: [number, number, number]): void {
    this.solver?.beginGrab(panelName, localVertexIdx, target);
  }

  moveGrab(target: [number, number, number]): void {
    this.solver?.moveGrab(target);
  }

  endGrab(): void {
    this.solver?.endGrab();
  }

  getLastSnapshot(): PhysicsFrameSnapshot | null {
    return this.lastSnapshot;
  }

  private buildSnapshot(
    telemetry: SolverStepTelemetry,
    computeFullCollisionAudit: boolean,
  ): PhysicsFrameSnapshot {
    const solver = this.solver!;
    const panelMeshes = solver.exportPanelMeshes(this.basePanelMeshes);
    const { fields, audit } = computePanelStrainFields(panelMeshes);
    const dynamicStrainAudit: SceneStrainAudit = {
      ...audit,
      note: `Live simulated principal stretches (tick ${telemetry.tick}, t=${telemetry.simTimeSeconds.toFixed(2)}s, stitch=${Math.round(telemetry.stitchProgress * 100)}%).`,
    };

    let collisionAudit: SceneCollisionAudit | null = this.lastSnapshot?.collisionAudit ?? null;
    if (computeFullCollisionAudit || telemetry.tick % 10 === 0) {
      const mannequin = this.ctx.get('mannequin')?.getPrimaryMannequin() ?? null;
      if (mannequin) {
        collisionAudit = auditMannequinCollisions(mannequin, panelMeshes);
      }
    }

    return {
      mode: this.simMode,
      tick: telemetry.tick,
      simTimeSeconds: telemetry.simTimeSeconds,
      stitchProgress: telemetry.stitchProgress,
      kineticEnergyJ: telemetry.kineticEnergyJ,
      maxVelocityMs: telemetry.maxVelocityMs,
      activeContacts: telemetry.activeContacts,
      stepComputeMs: telemetry.stepComputeMs,
      panelMeshes,
      strainFields: fields,
      strainAudit: dynamicStrainAudit,
      seamGapSummary: solver.evaluateCurrentSeamGaps(),
      dartGapSummary: solver.evaluateCurrentDartGaps(),
      collisionAudit,
    };
  }
}

export type PhysicsSolverStubService = PhysicsService;

export const name = 'lunarstitch-physics';
export const inject = ['vfs', 'lunar'] as const;

export function apply(ctx: Context): void {
  new PhysicsService(ctx);
}

export * from './contact.ts';
export * from './xpbd-solver.ts';
export type { SceneSeamAudit };
