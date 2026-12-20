import type { CompiledSupportForm, PanelMesh3D, SolverIR } from '@lunarstitch/core';
import type { CompiledMannequin } from '@lunarstitch/plugin-mannequin';
import {
  UnifiedAvbdThinShellSolver,
  type AvbdSolverOptions,
  type ProSolveReport,
  type SolverStepTelemetry,
} from './avbd-solver.ts';
import type {
  AvbdWorkerFramePayload,
  AvbdWorkerRequest,
  AvbdWorkerResponse,
} from './avbd-worker.ts';

export interface WorkerLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((ev: { data: AvbdWorkerResponse }) => void) | null;
  onerror: ((ev: { message?: string }) => void) | null;
}

export interface ProProgressUpdate {
  frameIndex: number;
  maxFrames: number;
  frame: AvbdWorkerFramePayload;
}

/**
 * Off-main-thread AVBD physics client using a dedicated module Web Worker with
 * zero-copy Transferable `Float32Array` vertex frames, with transparent inline
 * fallback when running in Node / headless test environments.
 */
export class AvbdWorkerClient {
  private worker: WorkerLike | null = null;
  private inlineSolver: UnifiedAvbdThinShellSolver | null = null;
  private inlineProCancel = false;
  private nextId = 1;
  private readonly pending = new Map<
    number,
    {
      resolve: (value: unknown) => void;
      reject: (reason: unknown) => void;
      onProgress?: (u: ProProgressUpdate) => void;
    }
  >();

  constructor(options: { workerFactory?: () => WorkerLike; preferWorker?: boolean } = {}) {
    const preferWorker = options.preferWorker ?? true;
    if (options.workerFactory) {
      this.attachWorker(options.workerFactory());
    } else if (preferWorker && typeof Worker !== 'undefined') {
      try {
        const w = new Worker(new URL('./avbd-worker.ts', import.meta.url), {
          type: 'module',
        }) as unknown as WorkerLike;
        this.attachWorker(w);
      } catch {
        this.worker = null;
      }
    }
  }

  private attachWorker(w: WorkerLike): void {
    this.worker = w;
    w.onmessage = (ev) => {
      const msg = ev.data;
      if (msg.type === 'proProgress') {
        const entry = this.pending.get(msg.id);
        entry?.onProgress?.({
          frameIndex: msg.frameIndex,
          maxFrames: msg.maxFrames,
          frame: msg.frame,
        });
        return;
      }
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      if (msg.type === 'error') {
        entry.reject(new Error(msg.message));
      } else if (msg.type === 'frame') {
        entry.resolve(msg.frame);
      } else if (msg.type === 'proDone') {
        entry.resolve({
          cancelled: msg.cancelled,
          report: msg.report,
          frame: msg.frame,
        });
      }
    };
    w.onerror = (ev) => {
      const err = new Error(ev.message || 'AVBD physics worker crashed');
      for (const [, p] of this.pending) p.reject(err);
      this.pending.clear();
    };
  }

  isOffThread(): boolean {
    return this.worker !== null;
  }

  private packInline(tel?: SolverStepTelemetry): AvbdWorkerFramePayload {
    const s = this.inlineSolver!;
    return {
      positions: s.exportFlatPositionsFloat32(),
      telemetry: tel ?? s.getTelemetry(),
      supportFormPoses: s.getSupportFormPoses(),
      closureStates: s.getClosureStates(),
      routedStraps: s.getRoutedStraps(),
      seamGapSummary: s.evaluateCurrentSeamGaps(),
      dartGapSummary: s.evaluateCurrentDartGaps(),
    };
  }

  private callWorker<T>(
    req: AvbdWorkerRequest,
    onProgress?: (u: ProProgressUpdate) => void,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (!this.worker || !('id' in req)) {
        reject(new Error('Worker transport unavailable'));
        return;
      }
      this.pending.set(req.id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        onProgress,
      });
      this.worker.postMessage(req);
    });
  }

  async init(
    solverIr: SolverIR,
    mannequins: CompiledMannequin[],
    supportForms: CompiledSupportForm[] = [],
    options: AvbdSolverOptions = {},
  ): Promise<AvbdWorkerFramePayload> {
    if (this.worker) {
      const id = this.nextId++;
      return this.callWorker<AvbdWorkerFramePayload>({
        type: 'init',
        id,
        solverIr,
        mannequins,
        supportForms,
        options,
      });
    }
    this.inlineSolver = new UnifiedAvbdThinShellSolver(solverIr, mannequins, supportForms, options);
    return this.packInline();
  }

  async step(dtSeconds = 1 / 60): Promise<AvbdWorkerFramePayload> {
    if (this.worker) {
      const id = this.nextId++;
      return this.callWorker<AvbdWorkerFramePayload>({ type: 'step', id, dtSeconds });
    }
    if (!this.inlineSolver) throw new Error('AvbdWorkerClient not initialized');
    const tel = this.inlineSolver.step(dtSeconds);
    return this.packInline(tel);
  }

  async solvePro(
    options: {
      maxFrames?: number;
      maxVelocityMs?: number;
      kineticEnergyJ?: number;
      progressEvery?: number;
      warmStart?: boolean;
    } = {},
    onProgress?: (u: ProProgressUpdate) => void,
  ): Promise<{ cancelled: boolean; report: ProSolveReport; frame: AvbdWorkerFramePayload }> {
    if (this.worker) {
      const id = this.nextId++;
      return this.callWorker({
        type: 'solvePro',
        id,
        maxFrames: options.maxFrames ?? 240,
        maxVelocityMs: options.maxVelocityMs ?? 0.02,
        kineticEnergyJ: options.kineticEnergyJ ?? 5e-5,
        progressEvery: options.progressEvery ?? 6,
        ...(options.warmStart ? { warmStart: true } : {}),
      }, onProgress);
    }
    if (!this.inlineSolver) throw new Error('AvbdWorkerClient not initialized');
    this.inlineProCancel = false;
    const maxFrames = options.maxFrames ?? 240;
    const progressEvery = options.progressEvery ?? 6;
    const report = this.inlineSolver.solveToEquilibrium({
      maxFrames,
      maxVelocityMs: options.maxVelocityMs ?? 0.02,
      kineticEnergyJ: options.kineticEnergyJ ?? 5e-5,
      onProgress: (frameIndex, maxF, tel) => {
        if (onProgress && (frameIndex === 1 || frameIndex % progressEvery === 0 || frameIndex === maxF)) {
          onProgress({ frameIndex, maxFrames: maxF, frame: this.packInline(tel) });
        }
      },
    });
    return {
      cancelled: this.inlineProCancel,
      report,
      frame: this.packInline(this.inlineSolver.getTelemetry()),
    };
  }

  cancelPro(): void {
    this.inlineProCancel = true;
    this.worker?.postMessage({ type: 'cancelPro' } satisfies AvbdWorkerRequest);
  }

  async beginGrab(
    panelName: string,
    localVertexIdx: number,
    target: [number, number, number],
  ): Promise<AvbdWorkerFramePayload> {
    if (this.worker) {
      const id = this.nextId++;
      return this.callWorker<AvbdWorkerFramePayload>({
        type: 'beginGrab',
        id,
        panelName,
        localVertexIdx,
        target,
      });
    }
    if (!this.inlineSolver) throw new Error('AvbdWorkerClient not initialized');
    this.inlineSolver.beginGrab(panelName, localVertexIdx, target);
    return this.packInline();
  }

  moveGrab(target: [number, number, number]): void {
    if (this.worker) {
      this.worker.postMessage({ type: 'moveGrab', target } satisfies AvbdWorkerRequest);
      return;
    }
    this.inlineSolver?.moveGrab(target);
  }

  endGrab(): void {
    if (this.worker) {
      this.worker.postMessage({ type: 'endGrab' } satisfies AvbdWorkerRequest);
      return;
    }
    this.inlineSolver?.endGrab();
  }

  async hydrate(
    panelMeshes: PanelMesh3D[],
    simTimeSeconds = 1.0,
  ): Promise<AvbdWorkerFramePayload> {
    if (this.worker) {
      const id = this.nextId++;
      return this.callWorker<AvbdWorkerFramePayload>({
        type: 'hydrate',
        id,
        panelMeshes,
        simTimeSeconds,
      });
    }
    if (!this.inlineSolver) throw new Error('AvbdWorkerClient not initialized');
    this.inlineSolver.hydrateFromPanelMeshes(panelMeshes, simTimeSeconds);
    return this.packInline();
  }

  async setAllClosuresEngaged(engaged: boolean): Promise<AvbdWorkerFramePayload> {
    if (this.worker) {
      const id = this.nextId++;
      return this.callWorker<AvbdWorkerFramePayload>({
        type: 'setAllClosuresEngaged',
        id,
        engaged,
      });
    }
    if (!this.inlineSolver) throw new Error('AvbdWorkerClient not initialized');
    this.inlineSolver.setAllClosuresEngaged(engaged);
    return this.packInline();
  }

  async setClosureEngaged(
    closureName: string,
    engaged: boolean,
  ): Promise<AvbdWorkerFramePayload> {
    if (this.worker) {
      const id = this.nextId++;
      return this.callWorker<AvbdWorkerFramePayload>({
        type: 'setClosureEngaged',
        id,
        closureName,
        engaged,
      });
    }
    if (!this.inlineSolver) throw new Error('AvbdWorkerClient not initialized');
    this.inlineSolver.setClosureEngaged(closureName, engaged);
    return this.packInline();
  }

  async setClosureAdjustment(
    closureName: string,
    offsetMm: number,
    stackThicknessMm?: number,
  ): Promise<AvbdWorkerFramePayload> {
    if (this.worker) {
      const id = this.nextId++;
      return this.callWorker<AvbdWorkerFramePayload>({
        type: 'setClosureAdjustment',
        id,
        closureName,
        offsetMm,
        ...(stackThicknessMm !== undefined ? { stackThicknessMm } : {}),
      });
    }
    if (!this.inlineSolver) throw new Error('AvbdWorkerClient not initialized');
    this.inlineSolver.setClosureAdjustment(closureName, offsetMm, stackThicknessMm);
    return this.packInline();
  }

  async reset(): Promise<AvbdWorkerFramePayload> {
    if (this.worker) {
      const id = this.nextId++;
      return this.callWorker<AvbdWorkerFramePayload>({ type: 'reset', id });
    }
    if (!this.inlineSolver) throw new Error('AvbdWorkerClient not initialized');
    this.inlineSolver.reset();
    return this.packInline();
  }

  dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.inlineSolver = null;
    for (const [, p] of this.pending) {
      p.reject(new Error('AvbdWorkerClient disposed'));
    }
    this.pending.clear();
  }
}
