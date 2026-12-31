import { Service, type Context } from '@deepseek-ai/cordis';
import type {
  PanelMesh3D,
  PhysicsSolverPlugin,
  SceneSeamAudit,
  SolverStatus,
} from '@lunarstitch/core';
import {
  auditMannequinCollisions,
  auditSupportFormCollisions,
  computePanelStrainFields,
  type PanelStrainField,
  type SceneCollisionAudit,
  type SceneStrainAudit,
} from '@lunarstitch/plugin-mannequin';
import { VirtualComputedMount } from '@lunarstitch/vfs';
import {
  UnifiedAvbdThinShellSolver,
  type AvbdSolverOptions,
  type ClosureLiveState,
  type DynamicSupportBodyPose,
  type LumpedPointMass,
  type ProSolveReport,
  type RoutedStrapSnapshot,
  type SolverMode,
  type SolverStepTelemetry,
} from './avbd-solver.ts';
import {
  buildProBridgeJobManifest,
  dispatchProBridgeHttp,
  validateProBridgeResult,
  type ProBridgeJobManifest,
  type ProBridgeResultPayload,
} from './pro-bridge.ts';
import type { AvbdWorkerFramePayload } from './avbd-worker.ts';

export type PhysicsSimulationMode = 'pre-wrap' | 'interactive' | 'pro';

export interface PhysicsFrameSnapshot {
  mode: PhysicsSimulationMode;
  solverId: 'avbd-thin-shell@1' | string;
  tick: number;
  simTimeSeconds: number;
  stitchProgress: number;
  kineticEnergyJ: number;
  potentialEnergyJ: number;
  maxVelocityMs: number;
  rmsVelocityMs: number;
  activeContacts: number;
  stepComputeMs: number;
  iterationsPerFrame: number;
  converged: boolean;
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
  /** Live 6-DOF poses for dynamic rigid payloads (and rest poses for static forms). */
  supportFormPoses?: DynamicSupportBodyPose[];
  /** Live engaged/open state & tension of first-class bag closures. */
  closureStates?: ClosureLiveState[];
  /** Live Closure-Routed EOL Sliding Ribbon centerlines & normals for tri_glide straps. */
  routedStraps?: RoutedStrapSnapshot[];
  proReport?: ProSolveReport | null;
  externalBackend?: string | null;
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    physics: PhysicsService;
  }
}

export class PhysicsService extends Service {
  static inject = ['vfs', 'lunar'] as const;

  readonly status: SolverStatus = {
    solverId: 'avbd-thin-shell@1',
    ready: true,
    mode: 'dynamic',
    note: 'SIGGRAPH 2024/2025 Unified AVBD Thin-Shell Solver (Interactive 60fps + Pro Quasi-Static Equilibrium + Warp/C-IPC Pro Bridge).',
  };

  private solver: UnifiedAvbdThinShellSolver | null = null;
  private basePanelMeshes: PanelMesh3D[] = [];
  private boundSignature = '';
  private simMode: PhysicsSimulationMode = 'pre-wrap';
  private activeSolverMode: SolverMode = 'interactive';
  private solverNeedsWorkerHydrate = false;
  private lastSnapshot: PhysicsFrameSnapshot | null = null;
  private lastProReport: ProSolveReport | null = null;
  private lastExternalResult: ProBridgeResultPayload | null = null;

  constructor(ctx: Context) {
    super(ctx, 'physics');

    const plugin: PhysicsSolverPlugin = {
      id: this.status.solverId,
      label: 'Unified Continuum AVBD Thin-Shell Solver (Interactive 60fps + Pro Equilibrium + Bridge)',
      status: this.status,
      step: (dtSeconds) => {
        this.step(dtSeconds);
      },
    };
    ctx.lunar.registerSolver(plugin, ctx);

    const physicsMount = new VirtualComputedMount(() => {
      const raw = this.buildVfsEntries();
      const files: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw)) {
        files[k] = JSON.stringify(v, null, 2) + '\n';
      }
      return files;
    });
    ctx.vfs.mount('/physics', physicsMount, ctx);

    // Automatically invalidate cached solver when a project recompiles
    ctx.on('lunar/compiled', () => {
      this.solver = null;
      this.boundSignature = '';
      this.lastSnapshot = null;
      this.lastProReport = null;
      this.lastExternalResult = null;
      if (this.simMode !== 'pre-wrap') {
        this.simMode = 'pre-wrap';
      }
    });
  }

  private buildVfsEntries(): Record<string, unknown> {
    const ir = this.ctx.lunar.getActiveIr();
    const mannequinSvc = this.ctx.get('mannequin');
    const solverIr = mannequinSvc?.getSolverIr() ?? null;
    const snap = this.lastSnapshot;

    const entries: Record<string, unknown> = {
      'status.json': {
        solverId: snap?.solverId ?? 'avbd-thin-shell@1',
        status: 'ready',
        mode: this.simMode,
        solverProfile: this.activeSolverMode,
        project: ir?.project.name ?? null,
        initialized: Boolean(this.solver),
        capabilities: {
          interactiveAvbd: true,
          proQuasiStaticEquilibrium: true,
          proBridgeProtocol: 'lunarstitch.pro-bridge@1',
          orthotropicMembrane: true,
          bergouQuadraticBending: true,
          rayleighStrainRateDamping: true,
          dartZippers: true,
          barycentricSeamZippers: true,
          truePolarMannequinSdf: true,
          stlSupportFormSdf: true,
          smoothCoulombFriction: true,
          interactiveMouseGrab: true,
        },
        solverIrSummary: solverIr
          ? {
              arrangementMode: solverIr.arrangementMode,
              totalVertices: solverIr.totalVertices,
              totalTriangles: solverIr.totalTriangles,
              totalHinges: solverIr.totalHinges,
              totalDartSlits: solverIr.totalDartSlits,
              totalSeamZippers: solverIr.totalSeamZippers,
            }
          : null,
      },
      'telemetry.json': snap
        ? {
            mode: snap.mode,
            solverId: snap.solverId,
            tick: snap.tick,
            simTimeSeconds: snap.simTimeSeconds,
            stitchProgress: snap.stitchProgress,
            kineticEnergyJ: snap.kineticEnergyJ,
            potentialEnergyJ: snap.potentialEnergyJ,
            maxVelocityMs: snap.maxVelocityMs,
            rmsVelocityMs: snap.rmsVelocityMs,
            activeContacts: snap.activeContacts,
            stepComputeMs: snap.stepComputeMs,
            iterationsPerFrame: snap.iterationsPerFrame,
            converged: snap.converged,
            seamGapSummary: snap.seamGapSummary,
            dartGapSummary: snap.dartGapSummary,
          }
        : {
            mode: this.simMode,
            tick: 0,
            note: 'Idle in kinematic pre-wrap mode. Run Simulate (Interactive) or Solve Pro to start AVBD physics.',
          },
    };

    if (this.lastProReport) {
      entries['pro-report.json'] = this.lastProReport;
    }

    if (ir && solverIr && mannequinSvc) {
      entries['pro-bridge/job.json'] = buildProBridgeJobManifest(
        ir.project.name,
        solverIr,
        Object.values(mannequinSvc.getMannequins()),
        mannequinSvc.getActiveSupportForms(),
        false,
      );
    }

    if (this.lastExternalResult) {
      entries['pro-bridge/result.json'] = {
        protocol: this.lastExternalResult.protocol,
        backend: this.lastExternalResult.backend,
        backendVersion: this.lastExternalResult.backendVersion ?? null,
        converged: this.lastExternalResult.converged,
        iterations: this.lastExternalResult.iterations,
        wallTimeMs: this.lastExternalResult.wallTimeMs,
        finalEnergyJ: this.lastExternalResult.finalEnergyJ ?? null,
        finalMaxVelocityMs: this.lastExternalResult.finalMaxVelocityMs ?? null,
        panelNames: Object.keys(this.lastExternalResult.positionsByPanel),
        parameterGradients: this.lastExternalResult.parameterGradients ?? null,
        notes: this.lastExternalResult.notes ?? null,
      };
    }

    if (snap) {
      entries['strain-audit.json'] = snap.strainAudit;
      entries['seam-audit.json'] = snap.seamGapSummary;
      if (snap.collisionAudit) {
        entries['collision-audit.json'] = snap.collisionAudit;
      }
    }

    return entries;
  }

  getMode(): PhysicsSimulationMode {
    return this.simMode;
  }

  getSolverProfile(): SolverMode {
    return this.activeSolverMode;
  }

  setMode(mode: PhysicsSimulationMode): void {
    this.simMode = mode;
    if (mode === 'interactive' || mode === 'pro') {
      if (this.activeSolverMode !== mode) {
        this.activeSolverMode = mode;
        // Re-bind solver cleanly with the requested mode's iteration/damping profile
        this.solver = null;
        this.boundSignature = '';
      }
    }
  }

  private getOrnamentMassContext(): { pointMasses: LumpedPointMass[]; sig: string } {
    const svc = this.ctx.get('embellishment' as never) as
      | { getPhysicsPointMasses?: () => LumpedPointMass[]; getPhysicsSignature?: () => string }
      | undefined;
    if (!svc || typeof svc.getPhysicsPointMasses !== 'function') {
      return { pointMasses: [], sig: '' };
    }
    return {
      pointMasses: svc.getPhysicsPointMasses(),
      sig: typeof svc.getPhysicsSignature === 'function' ? svc.getPhysicsSignature() : '',
    };
  }

  /**
   * Initializes (or re-initializes if scene/IR/mesher/forms/mode changed) the AVBD solver
   * directly from the active `SolverIR` and Stage A colliders.
   */
  private computeSceneSignature(mode: SolverMode): string | null {
    const mannequinSvc = this.ctx.get('mannequin');
    const ir = this.ctx.lunar.getActiveIr();
    if (!mannequinSvc || !ir) return null;
    const solverIr = mannequinSvc.getSolverIr();
    if (!solverIr) return null;
    const supportForms = mannequinSvc.getActiveSupportForms();
    const ornamentMass = this.getOrnamentMassContext();
    const pinnedCount = (solverIr.pinnedVertices ?? []).reduce((s, g) => s + g.localVertexIndices.length, 0);
    const closureSig = (solverIr.closures ?? [])
      .map((c) => `${c.closureName}:${c.kind}:${c.initiallyClosed}`)
      .join(',');
    const mannequinSig = mannequinSvc.getStateSignature?.() ?? String(mannequinSvc.getStateVersion?.() ?? 0);
    const mesherSvc = this.ctx.get('mesher' as never) as
      | { getStateSignature?: () => string; getStateVersion?: () => number }
      | undefined;
    const mesherSig = mesherSvc?.getStateSignature?.() ?? String(mesherSvc?.getStateVersion?.() ?? 0);
    return (
      `${mode}:${ir.project.name}:${mannequinSig}:${mesherSig}:${solverIr.arrangementMode}:` +
      `${solverIr.strapPosture ?? 'none'}:${pinnedCount}:${solverIr.totalVertices}:${solverIr.totalTriangles}:` +
      `${solverIr.totalDartSlits}:${solverIr.totalSeamZippers}:${closureSig}:` +
      `${supportForms.map((f) => `${f.name}:${f.dynamics ?? 'static'}:${f.massKg ?? 0}`).join(',')}:` +
      `${ornamentMass.sig}`
    );
  }

  initializeFromScene(options: AvbdSolverOptions = {}): PhysicsFrameSnapshot | null {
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

    const mode: SolverMode = options.mode ?? this.activeSolverMode;
    this.activeSolverMode = mode;

    const mannequins = Object.values(mannequinSvc.getMannequins());
    const supportForms = mannequinSvc.getActiveSupportForms();
    const ornamentMass = this.getOrnamentMassContext();
    const pointMasses = options.pointMasses ?? ornamentMass.pointMasses;
    const sig = this.computeSceneSignature(mode) ?? '';

    this.basePanelMeshes = baseMeshes;
    this.boundSignature = sig;
    this.lastProReport = null;
    this.lastExternalResult = null;
    this.solver = new UnifiedAvbdThinShellSolver(solverIr, mannequins, supportForms, {
      ...options,
      mode,
      pointMasses,
    });
    this.solverNeedsWorkerHydrate = false;
    this.simMode = mode;
    this.lastSnapshot = this.buildSnapshot(this.solver.getTelemetry(), false);
    return this.lastSnapshot;
  }

  private ensureInitialized(modeOverride?: SolverMode): UnifiedAvbdThinShellSolver | null {
    const mode: SolverMode = modeOverride ?? this.activeSolverMode;
    const sig = this.computeSceneSignature(mode);
    if (!sig) return null;

    if (!this.solver || this.boundSignature !== sig) {
      this.initializeFromScene({ mode });
    }
    return this.solver;
  }

  private syncMainSolverFromWorkerIfNeeded(): void {
    if (!this.solverNeedsWorkerHydrate) return;
    const prevSnap = this.lastSnapshot;
    this.solverNeedsWorkerHydrate = false;
    if (!prevSnap) return;
    const solver = this.ensureInitialized(this.activeSolverMode);
    if (!solver) return;
    solver.hydrateFromPanelMeshes(prevSnap.panelMeshes, Math.max(1.0, prevSnap.simTimeSeconds));
    for (const st of prevSnap.closureStates ?? []) {
      solver.setClosureEngaged(st.name, st.engaged);
      if ((st.adjustRangeMm ?? 0) > 1e-3 || st.stackThicknessMm !== undefined) {
        solver.setClosureAdjustment(st.name, st.activeOffsetMm ?? 0, st.stackThicknessMm);
      }
    }
  }

  step(dtSeconds = 1 / 60, computeFullCollisionAudit = false): PhysicsFrameSnapshot | null {
    this.syncMainSolverFromWorkerIfNeeded();
    const solver = this.ensureInitialized();
    if (!solver) return null;
    const telemetry = solver.step(dtSeconds);
    this.lastSnapshot = this.buildSnapshot(telemetry, computeFullCollisionAudit);
    return this.lastSnapshot;
  }

  /**
   * Advances `frameCount` frames deterministically in the active solver mode.
   */
  stepMany(frameCount: number, dtSeconds = 1 / 60, modeOverride?: SolverMode): PhysicsFrameSnapshot | null {
    const solver = this.ensureInitialized(modeOverride);
    if (!solver) return null;
    let telemetry = solver.getTelemetry();
    for (let i = 0; i < frameCount; i += 1) {
      telemetry = solver.step(dtSeconds);
    }
    this.lastSnapshot = this.buildSnapshot(telemetry, true);
    return this.lastSnapshot;
  }

  /**
   * Runs Pro Mode deterministic quasi-static equilibrium convergence from rest
   * until `maxVelocityMs <= threshold && kineticEnergyJ <= threshold` (or `maxFrames`).
   */
  solveProEquilibrium(
    options: {
      maxFrames?: number;
      maxVelocityMs?: number;
      kineticEnergyJ?: number;
      onProgress?: (frame: number, maxFrames: number, telemetry: SolverStepTelemetry) => void;
    } = {},
  ): { snapshot: PhysicsFrameSnapshot; report: ProSolveReport } | null {
    this.initializeFromScene({ mode: 'pro' });
    const solver = this.solver;
    if (!solver) return null;
    const report = solver.solveToEquilibrium(options);
    this.lastProReport = report;
    const snapshot = this.buildSnapshot(solver.getTelemetry(), true);
    this.lastSnapshot = snapshot;
    return { snapshot, report };
  }

  /**
   * Exports a Pro Bridge job manifest (optionally including full inline SolverIR)
   * for external Python/C++ research backends (NVIDIA Warp, C-IPC/uIPC, DiffCloth).
   */
  exportProBridgeJob(includeInlineIr = true): ProBridgeJobManifest | null {
    const mannequinSvc = this.ctx.get('mannequin');
    const ir = this.ctx.lunar.getActiveIr();
    const solverIr = mannequinSvc?.getSolverIr();
    if (!mannequinSvc || !ir || !solverIr) return null;
    return buildProBridgeJobManifest(
      ir.project.name,
      solverIr,
      Object.values(mannequinSvc.getMannequins()),
      mannequinSvc.getActiveSupportForms(),
      includeInlineIr,
    );
  }

  /**
   * Imports externally solved 3D vertex positions from a Pro Bridge backend, validates
   * topology/finiteness against active SolverIR, updates live meshes, and recomputes all audits.
   */
  importProBridgeResult(payload: ProBridgeResultPayload): PhysicsFrameSnapshot {
    const solver = this.ensureInitialized('pro');
    if (!solver) {
      throw new Error('Cannot import pro-bridge result: no active compiled scene.');
    }
    const check = validateProBridgeResult(solver.solverIr, payload);
    if (!check.ok) {
      throw new Error(check.error);
    }
    solver.loadExternalPositions(payload.positionsByPanel);
    this.lastExternalResult = payload;
    this.simMode = 'pro';
    const syntheticTel: SolverStepTelemetry = {
      mode: 'pro',
      tick: payload.iterations,
      simTimeSeconds: solver.getTelemetry().simTimeSeconds,
      stitchProgress: 1,
      kineticEnergyJ: 0,
      potentialEnergyJ: payload.finalEnergyJ ?? 0,
      maxVelocityMs: payload.finalMaxVelocityMs ?? 0,
      rmsVelocityMs: 0,
      activeContacts: 0,
      stepComputeMs: payload.wallTimeMs,
      iterationsPerFrame: payload.iterations,
      converged: payload.converged,
    };
    const snapshot = this.buildSnapshot(syntheticTel, true, `pro-bridge:${payload.backend}`);
    this.lastSnapshot = snapshot;
    return snapshot;
  }

  /**
   * Dispatches the active scene's SolverIR to an external HTTP research solver endpoint
   * and imports the converged 3D state back into LunarStitch.
   */
  async solveViaExternalBridge(endpointUrl: string): Promise<PhysicsFrameSnapshot> {
    const { snapshot } = await this.solveViaProBridgeHttp(endpointUrl);
    return snapshot;
  }

  /**
   * Dispatches inline SolverIR to an external `lunarstitch.pro-bridge@1` HTTP backend
   * and returns both the imported `PhysicsFrameSnapshot` and raw `ProBridgeResultPayload`
   * (including differentiable `parameterGradients`).
   */
  async solveViaProBridgeHttp(
    endpointUrl: string,
  ): Promise<{ snapshot: PhysicsFrameSnapshot; payload: ProBridgeResultPayload }> {
    const manifest = this.exportProBridgeJob(true);
    const solverIr = this.ctx.get('mannequin')?.getSolverIr();
    if (!manifest || !solverIr) {
      throw new Error('No active SolverIR available for external Pro Bridge dispatch.');
    }
    const payload = await dispatchProBridgeHttp(endpointUrl, manifest, solverIr);
    const snapshot = this.importProBridgeResult(payload);
    return { snapshot, payload };
  }

  reset(): void {
    this.solver?.reset();
    this.solver = null;
    this.solverNeedsWorkerHydrate = false;
    this.boundSignature = '';
    this.lastSnapshot = null;
    this.lastProReport = null;
    this.lastExternalResult = null;
    this.simMode = 'pre-wrap';
  }

  beginGrab(panelName: string, localVertexIdx: number, target: [number, number, number]): void {
    this.syncMainSolverFromWorkerIfNeeded();
    this.solver?.beginGrab(panelName, localVertexIdx, target);
  }

  moveGrab(target: [number, number, number]): void {
    this.solver?.moveGrab(target);
  }

  endGrab(): void {
    this.solver?.endGrab();
  }

  setAllClosuresEngaged(engaged: boolean): PhysicsFrameSnapshot | null {
    this.syncMainSolverFromWorkerIfNeeded();
    const prevSnap = this.lastSnapshot;
    if (!this.solver) {
      this.activeSolverMode = 'interactive';
      this.simMode = 'interactive';
      this.initializeFromScene({ mode: 'interactive' });
      const hydratedSolver = this.solver as UnifiedAvbdThinShellSolver | null;
      if (hydratedSolver && prevSnap) {
        hydratedSolver.hydrateFromPanelMeshes(prevSnap.panelMeshes, Math.max(1.0, prevSnap.simTimeSeconds));
      }
    }
    const solver = this.solver;
    if (!solver) return null;
    solver.setAllClosuresEngaged(engaged);
    this.lastSnapshot = this.buildSnapshot(solver.getTelemetry(), false);
    return this.lastSnapshot;
  }

  setClosureEngaged(closureName: string, engaged: boolean): PhysicsFrameSnapshot | null {
    this.syncMainSolverFromWorkerIfNeeded();
    const prevSnap = this.lastSnapshot;
    if (!this.solver) {
      this.activeSolverMode = 'interactive';
      this.simMode = 'interactive';
      this.initializeFromScene({ mode: 'interactive' });
      const hydratedSolver = this.solver as UnifiedAvbdThinShellSolver | null;
      if (hydratedSolver && prevSnap) {
        hydratedSolver.hydrateFromPanelMeshes(prevSnap.panelMeshes, Math.max(1.0, prevSnap.simTimeSeconds));
      }
    }
    const solver = this.solver;
    if (!solver) return null;
    solver.setClosureEngaged(closureName, engaged);
    this.lastSnapshot = this.buildSnapshot(solver.getTelemetry(), false);
    return this.lastSnapshot;
  }

  setClosureAdjustment(
    closureName: string,
    offsetMm: number,
    stackThicknessMm?: number,
  ): PhysicsFrameSnapshot | null {
    this.syncMainSolverFromWorkerIfNeeded();
    const prevSnap = this.lastSnapshot;
    if (!this.solver) {
      this.activeSolverMode = 'interactive';
      this.simMode = 'interactive';
      this.initializeFromScene({ mode: 'interactive' });
      const hydratedSolver = this.solver as UnifiedAvbdThinShellSolver | null;
      if (hydratedSolver && prevSnap) {
        hydratedSolver.hydrateFromPanelMeshes(prevSnap.panelMeshes, Math.max(1.0, prevSnap.simTimeSeconds));
      }
    }
    const solver = this.solver;
    if (!solver) return null;
    solver.setClosureAdjustment(closureName, offsetMm, stackThicknessMm);
    this.lastSnapshot = this.buildSnapshot(solver.getTelemetry(), false);
    return this.lastSnapshot;
  }

  /**
   * Lightweight non-stepping closure state preview on the active snapshot (60fps slider drag in Settle/Pro mode
   * without resetting draped meshes or booting the user back to Interactive mode).
   */
  previewClosureState(
    patch:
      | { kind: 'adjust'; closureName: string; offsetMm: number; stackThicknessMm?: number }
      | { kind: 'engage'; closureName: string; engaged: boolean }
      | { kind: 'engageAll'; engaged: boolean },
  ): PhysicsFrameSnapshot | null {
    const snap = this.lastSnapshot;
    if (!snap || !snap.closureStates) return snap;
    const nextClosures = snap.closureStates.map((st) => {
      if (patch.kind === 'engageAll') {
        return { ...st, engaged: patch.engaged };
      }
      if (st.name !== patch.closureName) return st;
      if (patch.kind === 'engage') {
        return { ...st, engaged: patch.engaged };
      }
      const range = st.adjustRangeMm ?? 0;
      const halfRange = range * 0.5;
      const clampedOff = range > 1e-3 ? Math.max(-halfRange, Math.min(halfRange, patch.offsetMm)) : 0;
      const effLen =
        st.baseWorkingLengthMm !== undefined ? st.baseWorkingLengthMm + clampedOff : st.effectiveLengthMm;
      const tailLen =
        st.cutLengthMm !== undefined && effLen !== undefined
          ? Math.max(0, st.cutLengthMm - effLen)
          : st.tailLengthMm;
      return {
        ...st,
        activeOffsetMm: clampedOff,
        ...(effLen !== undefined ? { effectiveLengthMm: effLen } : {}),
        ...(tailLen !== undefined ? { tailLengthMm: tailLen } : {}),
        ...(patch.stackThicknessMm !== undefined ? { stackThicknessMm: patch.stackThicknessMm } : {}),
      };
    });
    const nextRoutedStraps = snap.routedStraps?.map((rs) => {
      if (patch.kind === 'adjust' && rs.closureName === patch.closureName) {
        const matchState = nextClosures.find((c) => c.name === rs.closureName);
        if (matchState?.effectiveLengthMm !== undefined && rs.engaged) {
          return { ...rs, workingLengthM: matchState.effectiveLengthMm * 0.001 };
        }
      }
      return rs;
    });
    const updated: PhysicsFrameSnapshot = {
      ...snap,
      closureStates: nextClosures,
      ...(nextRoutedStraps ? { routedStraps: nextRoutedStraps } : {}),
    };
    this.lastSnapshot = updated;
    return updated;
  }

  getClosureStates(): ClosureLiveState[] {
    return this.solver?.getClosureStates() ?? [];
  }

  getLastSnapshot(): PhysicsFrameSnapshot | null {
    if (!this.lastSnapshot) return null;
    const currentSig = this.computeSceneSignature(this.activeSolverMode);
    if (!currentSig || this.boundSignature !== currentSig) {
      return null;
    }
    return this.lastSnapshot;
  }

  getLastProReport(): ProSolveReport | null {
    return this.lastProReport;
  }

  getTotalClothMassKg(): number {
    return this.solver?.getTotalMassKg() ?? 0;
  }

  /**
   * Returns the serializable SolverIR + Mannequin + base PanelMesh3D bundle needed
   * to initialize an off-main-thread `AvbdWorkerClient`.
   */
  getWorkerInitBundle(): {
    solverIr: import('@lunarstitch/core').SolverIR;
    mannequins: import('@lunarstitch/plugin-mannequin').CompiledMannequin[];
    supportForms: import('@lunarstitch/core').CompiledSupportForm[];
    basePanelMeshes: PanelMesh3D[];
    pointMasses: LumpedPointMass[];
  } | null {
    const mannequinSvc = this.ctx.get('mannequin');
    const solverIr = mannequinSvc?.getSolverIr() ?? null;
    if (!mannequinSvc || !solverIr) return null;
    const basePanelMeshes = mannequinSvc.getPanelMeshes();
    this.basePanelMeshes = basePanelMeshes;
    return {
      solverIr,
      mannequins: Object.values(mannequinSvc.getMannequins()),
      supportForms: mannequinSvc.getActiveSupportForms(),
      basePanelMeshes,
      pointMasses: this.getOrnamentMassContext().pointMasses,
    };
  }

  /**
   * Hydrates a full `PhysicsFrameSnapshot` (with strain & optional collision audits)
   * from a zero-copy Transferable `AvbdWorkerFramePayload` returned by `AvbdWorkerClient`.
   */
  ingestWorkerFrame(
    frame: AvbdWorkerFramePayload,
    options: {
      mode: PhysicsSimulationMode;
      computeCollisionAudit?: boolean;
      proReport?: ProSolveReport | null;
      workerOffThread?: boolean;
    },
  ): PhysicsFrameSnapshot | null {
    const mannequinSvc = this.ctx.get('mannequin');
    const solverIr = mannequinSvc?.getSolverIr() ?? null;
    if (!mannequinSvc || !solverIr) return null;
    if (this.basePanelMeshes.length === 0) {
      this.basePanelMeshes = mannequinSvc.getPanelMeshes();
    }
    this.simMode = options.mode;
    this.activeSolverMode = options.mode === 'pro' ? 'pro' : 'interactive';
    this.solverNeedsWorkerHydrate = true;
    if (options.proReport !== undefined) {
      this.lastProReport = options.proReport;
    }

    const byName = new Map(this.basePanelMeshes.map((m) => [m.panelName, m]));
    const panelMeshes: PanelMesh3D[] = [];
    for (const spec of solverIr.panels) {
      const base = byName.get(spec.panelName);
      if (!base) continue;
      const positions = new Array<number>(spec.vertexCount * 3);
      let sx = 0;
      let sy = 0;
      let sz = 0;
      for (let i = 0; i < spec.vertexCount; i += 1) {
        const src3 = (spec.vertexOffset + i) * 3;
        const x = frame.positions[src3];
        const y = frame.positions[src3 + 1];
        const z = frame.positions[src3 + 2];
        positions[i * 3] = x;
        positions[i * 3 + 1] = y;
        positions[i * 3 + 2] = z;
        sx += x;
        sy += y;
        sz += z;
      }
      const denom = spec.vertexCount || 1;
      panelMeshes.push({
        ...base,
        positions,
        center: { x: sx / denom, y: sy / denom, z: sz / denom },
      });
    }

    const { fields, audit } = computePanelStrainFields(panelMeshes);
    const tel = frame.telemetry;
    const dynamicStrainAudit: SceneStrainAudit = {
      ...audit,
      note:
        options.mode === 'pro'
          ? `Pro AVBD Worker equilibrium (tick ${tel.tick}, converged=${tel.converged}, maxV=${tel.maxVelocityMs}m/s).`
          : `Interactive AVBD Worker (tick ${tel.tick}, t=${tel.simTimeSeconds.toFixed(2)}s, stitch=${Math.round(tel.stitchProgress * 100)}%).`,
    };

    let collisionAudit: SceneCollisionAudit | null = this.lastSnapshot?.collisionAudit ?? null;
    if (options.computeCollisionAudit || tel.tick % 10 === 0) {
      const mannequin = mannequinSvc.getPrimaryMannequin();
      if (mannequin) {
        collisionAudit = auditMannequinCollisions(mannequin, panelMeshes);
      } else {
        const forms = mannequinSvc.getActiveSupportForms();
        if (forms.length > 0 && mannequinSvc.getArrangementMode() === 'seam-graph-fold') {
          collisionAudit = auditSupportFormCollisions(forms, panelMeshes, frame.supportFormPoses);
        }
      }
    }

    const snapshot: PhysicsFrameSnapshot = {
      mode: options.mode,
      solverId: options.workerOffThread ? 'avbd-thin-shell@1:worker' : 'avbd-thin-shell@1',
      tick: tel.tick,
      simTimeSeconds: tel.simTimeSeconds,
      stitchProgress: tel.stitchProgress,
      kineticEnergyJ: tel.kineticEnergyJ,
      potentialEnergyJ: tel.potentialEnergyJ,
      maxVelocityMs: tel.maxVelocityMs,
      rmsVelocityMs: tel.rmsVelocityMs,
      activeContacts: tel.activeContacts,
      stepComputeMs: tel.stepComputeMs,
      iterationsPerFrame: tel.iterationsPerFrame,
      converged: tel.converged,
      panelMeshes,
      strainFields: fields,
      strainAudit: dynamicStrainAudit,
      seamGapSummary: frame.seamGapSummary,
      dartGapSummary: frame.dartGapSummary,
      collisionAudit,
      supportFormPoses: frame.supportFormPoses,
      closureStates: frame.closureStates,
      routedStraps: frame.routedStraps,
      proReport: this.lastProReport,
      externalBackend: this.lastExternalResult?.backend ?? null,
    };
    this.lastSnapshot = snapshot;
    return snapshot;
  }

  private buildSnapshot(
    telemetry: SolverStepTelemetry,
    computeFullCollisionAudit: boolean,
    solverIdOverride?: string,
  ): PhysicsFrameSnapshot {
    const solver = this.solver!;
    const panelMeshes = solver.exportPanelMeshes(this.basePanelMeshes);
    const { fields, audit } = computePanelStrainFields(panelMeshes);
    const dynamicStrainAudit: SceneStrainAudit = {
      ...audit,
      note:
        this.simMode === 'pro'
          ? `Pro AVBD quasi-static principal stretches (tick ${telemetry.tick}, converged=${telemetry.converged}, maxV=${telemetry.maxVelocityMs}m/s).`
          : `Interactive AVBD principal stretches (tick ${telemetry.tick}, t=${telemetry.simTimeSeconds.toFixed(2)}s, stitch=${Math.round(telemetry.stitchProgress * 100)}%).`,
    };

    const supportFormPoses = solver.getSupportFormPoses();
    const closureStates = solver.getClosureStates();
    const routedStraps = solver.getRoutedStraps();

    let collisionAudit: SceneCollisionAudit | null = this.lastSnapshot?.collisionAudit ?? null;
    if (computeFullCollisionAudit || telemetry.tick % 10 === 0) {
      const mannequinSvc = this.ctx.get('mannequin');
      const mannequin = mannequinSvc?.getPrimaryMannequin() ?? null;
      if (mannequin) {
        collisionAudit = auditMannequinCollisions(mannequin, panelMeshes);
      } else if (mannequinSvc) {
        const forms = mannequinSvc.getActiveSupportForms();
        if (forms.length > 0 && mannequinSvc.getArrangementMode() === 'seam-graph-fold') {
          collisionAudit = auditSupportFormCollisions(forms, panelMeshes, supportFormPoses);
        }
      }
    }

    return {
      mode: this.simMode,
      solverId: solverIdOverride ?? 'avbd-thin-shell@1',
      tick: telemetry.tick,
      simTimeSeconds: telemetry.simTimeSeconds,
      stitchProgress: telemetry.stitchProgress,
      kineticEnergyJ: telemetry.kineticEnergyJ,
      potentialEnergyJ: telemetry.potentialEnergyJ,
      maxVelocityMs: telemetry.maxVelocityMs,
      rmsVelocityMs: telemetry.rmsVelocityMs,
      activeContacts: telemetry.activeContacts,
      stepComputeMs: telemetry.stepComputeMs,
      iterationsPerFrame: telemetry.iterationsPerFrame,
      converged: telemetry.converged,
      panelMeshes,
      strainFields: fields,
      strainAudit: dynamicStrainAudit,
      seamGapSummary: solver.evaluateCurrentSeamGaps(),
      dartGapSummary: solver.evaluateCurrentDartGaps(),
      collisionAudit,
      supportFormPoses,
      closureStates,
      routedStraps,
      proReport: this.lastProReport,
      externalBackend: this.lastExternalResult?.backend ?? null,
    };
  }
}

export type PhysicsSolverStubService = PhysicsService;

export const name = 'lunarstitch-physics';
export const inject = ['vfs', 'lunar'] as const;

export function apply(ctx: Context): void {
  new PhysicsService(ctx);
}

export type { SceneSeamAudit };

export {
  UnifiedAvbdThinShellSolver,
  type AvbdSolverOptions,
  type ClosureLiveState,
  type DynamicSupportBodyPose,
  type ProSolveReport,
  type RoutedStrapSnapshot,
  type SolverMode,
  type SolverStepTelemetry,
} from './avbd-solver.ts';

export {
  buildProBridgeJobManifest,
  dispatchProBridgeHttp,
  validateProBridgeResult,
  type ExternalResearchBackend,
  type ProBridgeJobManifest,
  type ProBridgeResultPayload,
} from './pro-bridge.ts';

export {
  AvbdWorkerClient,
  type ProProgressUpdate,
  type WorkerLike,
} from './worker-client.ts';

export type {
  AvbdWorkerFramePayload,
  AvbdWorkerRequest,
  AvbdWorkerResponse,
} from './avbd-worker.ts';

export {
  buildFastMannequinCollider,
  buildFastSupportFormCollider,
  closestPointOnTriangle3D,
  SpatialHashContact,
  TriangleSpatialHash,
  type ClosestTriPointOut,
  type ContactQueryResult as ColliderQueryResult,
  type FastCollider,
  type VertexTriangleContact,
} from './contact.ts';
