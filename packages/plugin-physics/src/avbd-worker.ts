import type { CompiledSupportForm, PanelMesh3D, SolverIR } from '@lunarstitch/core';
import type { CompiledMannequin } from '@lunarstitch/plugin-mannequin';
import {
  UnifiedAvbdThinShellSolver,
  type AvbdSolverOptions,
  type ClosureLiveState,
  type DynamicSupportBodyPose,
  type ProSolveReport,
  type RoutedStrapSnapshot,
  type SolverStepTelemetry,
} from './avbd-solver.ts';

export type AvbdWorkerRequest =
  | {
      type: 'init';
      id: number;
      solverIr: SolverIR;
      mannequins: CompiledMannequin[];
      supportForms: CompiledSupportForm[];
      options: AvbdSolverOptions;
    }
  | { type: 'step'; id: number; dtSeconds?: number }
  | {
      type: 'solvePro';
      id: number;
      maxFrames?: number;
      maxVelocityMs?: number;
      kineticEnergyJ?: number;
      progressEvery?: number;
      warmStart?: boolean;
    }
  | { type: 'cancelPro' }
  | {
      type: 'hydrate';
      id: number;
      panelMeshes: PanelMesh3D[];
      simTimeSeconds: number;
    }
  | {
      type: 'beginGrab';
      id: number;
      panelName: string;
      localVertexIdx: number;
      target: [number, number, number];
    }
  | { type: 'moveGrab'; target: [number, number, number] }
  | { type: 'endGrab' }
  | { type: 'setAllClosuresEngaged'; id: number; engaged: boolean }
  | {
      type: 'setClosureEngaged';
      id: number;
      closureName: string;
      engaged: boolean;
    }
  | {
      type: 'setClosureAdjustment';
      id: number;
      closureName: string;
      offsetMm: number;
      stackThicknessMm?: number;
    }
  | { type: 'reset'; id: number };

export interface AvbdWorkerFramePayload {
  positions: Float32Array;
  telemetry: SolverStepTelemetry;
  supportFormPoses: DynamicSupportBodyPose[];
  closureStates: ClosureLiveState[];
  routedStraps: RoutedStrapSnapshot[];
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
}

export type AvbdWorkerResponse =
  | { type: 'frame'; id: number; frame: AvbdWorkerFramePayload }
  | {
      type: 'proProgress';
      id: number;
      frameIndex: number;
      maxFrames: number;
      frame: AvbdWorkerFramePayload;
    }
  | {
      type: 'proDone';
      id: number;
      cancelled: boolean;
      report: ProSolveReport;
      frame: AvbdWorkerFramePayload;
    }
  | { type: 'error'; id: number; message: string };

let solver: UnifiedAvbdThinShellSolver | null = null;
let proCancelRequested = false;

function packFrame(s: UnifiedAvbdThinShellSolver, tel?: SolverStepTelemetry): AvbdWorkerFramePayload {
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

function postTransfer(msg: AvbdWorkerResponse): void {
  const selfScope = globalThis as unknown as {
    postMessage: (m: unknown, transfer?: Transferable[]) => void;
  };
  if (msg.type === 'frame' || msg.type === 'proProgress' || msg.type === 'proDone') {
    selfScope.postMessage(msg, [msg.frame.positions.buffer]);
  } else {
    selfScope.postMessage(msg);
  }
}

async function runChunkedProSolve(
  id: number,
  maxFrames: number,
  maxVThresh: number,
  keThresh: number,
  progressEvery: number,
  warmStart = false,
): Promise<void> {
  if (!solver) {
    postTransfer({ type: 'error', id, message: 'AVBD worker solver is not initialized.' });
    return;
  }
  proCancelRequested = false;
  if (!warmStart) {
    solver.reset();
  }
  const t0 = performance.now();
  const history: ProSolveReport['history'] = [];
  let tel = solver.getTelemetry();
  let converged = false;
  let stableStreak = 0;
  let frame = 0;
  const minFramesBeforeConverge = warmStart ? 18 : 15;

  while (frame < maxFrames) {
    if (proCancelRequested) break;
    const batchEnd = Math.min(maxFrames, frame + Math.max(1, progressEvery));
    for (; frame < batchEnd; frame += 1) {
      if (proCancelRequested) break;
      tel = solver.step(1 / 60);
      const fNum = frame + 1;
      if (fNum === 1 || fNum % 10 === 0 || fNum === maxFrames) {
        history.push({
          frame: fNum,
          stitchProgress: Number(tel.stitchProgress.toFixed(3)),
          kineticEnergyJ: tel.kineticEnergyJ,
          potentialEnergyJ: tel.potentialEnergyJ,
          maxVelocityMs: tel.maxVelocityMs,
        });
      }
      const peakQuiet = tel.maxVelocityMs <= maxVThresh && tel.kineticEnergyJ <= keThresh;
      const globalQuiet =
        tel.rmsVelocityMs <= maxVThresh * 0.2 &&
        tel.kineticEnergyJ <= keThresh * 0.05 &&
        tel.maxVelocityMs <= maxVThresh * 1.6;
      if (
        fNum >= minFramesBeforeConverge &&
        tel.stitchProgress >= 0.999 &&
        tel.simTimeSeconds >= 0.25 &&
        (peakQuiet || globalQuiet)
      ) {
        stableStreak += 1;
        if (stableStreak >= 6) {
          converged = true;
          frame += 1;
          break;
        }
      } else {
        stableStreak = 0;
      }
    }

    if (converged || frame >= maxFrames || proCancelRequested) {
      break;
    }

    // Stream live progress frame (zero-copy Transferable) and yield briefly to allow cancelPro delivery
    postTransfer({
      type: 'proProgress',
      id,
      frameIndex: frame,
      maxFrames,
      frame: packFrame(solver, tel),
    });
    await new Promise((r) => setTimeout(r, 0));
  }

  const finalTel: SolverStepTelemetry = { ...tel, converged };
  const report: ProSolveReport = {
    solverId: 'avbd-thin-shell@1',
    mode: 'pro',
    converged,
    framesExecuted: frame,
    totalVbdIterations: frame * finalTel.iterationsPerFrame,
    wallTimeMs: Number((performance.now() - t0).toFixed(1)),
    finalSimTimeSeconds: finalTel.simTimeSeconds,
    finalKineticEnergyJ: finalTel.kineticEnergyJ,
    finalPotentialEnergyJ: finalTel.potentialEnergyJ,
    finalMaxVelocityMs: finalTel.maxVelocityMs,
    finalRmsVelocityMs: finalTel.rmsVelocityMs,
    convergenceThresholds: {
      maxVelocityMs: maxVThresh,
      kineticEnergyJ: keThresh,
    },
    history,
  };

  postTransfer({
    type: 'proDone',
    id,
    cancelled: proCancelRequested,
    report,
    frame: packFrame(solver, finalTel),
  });
}

const workerScope = globalThis as unknown as {
  onmessage: ((ev: { data: AvbdWorkerRequest }) => void) | null;
};

if (typeof workerScope !== 'undefined' && typeof (globalThis as { postMessage?: unknown }).postMessage === 'function') {
  workerScope.onmessage = (ev: { data: AvbdWorkerRequest }) => {
    const msg = ev.data;
    try {
      if (msg.type === 'cancelPro') {
        proCancelRequested = true;
        return;
      }
      if (msg.type === 'moveGrab') {
        solver?.moveGrab(msg.target);
        return;
      }
      if (msg.type === 'endGrab') {
        solver?.endGrab();
        return;
      }
      if (msg.type === 'init') {
        proCancelRequested = true;
        solver = new UnifiedAvbdThinShellSolver(
          msg.solverIr,
          msg.mannequins,
          msg.supportForms,
          msg.options,
        );
        postTransfer({ type: 'frame', id: msg.id, frame: packFrame(solver) });
        return;
      }
      if (!solver) {
        postTransfer({ type: 'error', id: msg.id, message: 'AVBD worker solver is not initialized.' });
        return;
      }
      if (msg.type === 'step') {
        const tel = solver.step(msg.dtSeconds ?? 1 / 60);
        postTransfer({ type: 'frame', id: msg.id, frame: packFrame(solver, tel) });
        return;
      }
      if (msg.type === 'hydrate') {
        solver.hydrateFromPanelMeshes(msg.panelMeshes, msg.simTimeSeconds);
        postTransfer({ type: 'frame', id: msg.id, frame: packFrame(solver) });
        return;
      }
      if (msg.type === 'beginGrab') {
        solver.beginGrab(msg.panelName, msg.localVertexIdx, msg.target);
        postTransfer({ type: 'frame', id: msg.id, frame: packFrame(solver) });
        return;
      }
      if (msg.type === 'setAllClosuresEngaged') {
        solver.setAllClosuresEngaged(msg.engaged);
        postTransfer({ type: 'frame', id: msg.id, frame: packFrame(solver) });
        return;
      }
      if (msg.type === 'setClosureEngaged') {
        solver.setClosureEngaged(msg.closureName, msg.engaged);
        postTransfer({ type: 'frame', id: msg.id, frame: packFrame(solver) });
        return;
      }
      if (msg.type === 'setClosureAdjustment') {
        solver.setClosureAdjustment(msg.closureName, msg.offsetMm, msg.stackThicknessMm);
        postTransfer({ type: 'frame', id: msg.id, frame: packFrame(solver) });
        return;
      }
      if (msg.type === 'reset') {
        proCancelRequested = true;
        solver.reset();
        postTransfer({ type: 'frame', id: msg.id, frame: packFrame(solver) });
        return;
      }
      if (msg.type === 'solvePro') {
        void runChunkedProSolve(
          msg.id,
          msg.maxFrames ?? 240,
          msg.maxVelocityMs ?? 0.02,
          msg.kineticEnergyJ ?? 5e-5,
          msg.progressEvery ?? 6,
          Boolean(msg.warmStart),
        );
      }
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      if ('id' in msg) {
        postTransfer({ type: 'error', id: msg.id, message: errMsg });
      }
    }
  };
}
