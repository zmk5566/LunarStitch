import {
  pointAtDistance,
  polylineMetrics,
  type CompiledPath,
  type SampledPathPoint,
  type ThreadEstimate,
} from '@lunarstitch/core';

export interface LeatherHoleTool {
  name: string;
  shape: 'round' | 'slot';
  width: number;
  height: number;
  angle: number;
  operation: 'punch' | 'mark' | 'cut';
  teeth: number;
}

export interface PlannedHole {
  id: string;
  panel: string;
  path: string;
  index: number;
  x: number;
  y: number;
  tangent: number;
  angle: number;
  shape: 'round' | 'slot';
  width: number;
  height: number;
}

export interface PairedHolePlan {
  tool: string;
  operation: 'punch' | 'mark' | 'cut';
  teeth: number;
  countPerPanel: number;
  totalHoleCount: number;
  pitchA: number;
  pitchB: number;
  targetPitch: number;
  pitchMode: 'fit' | 'exact';
  requestedEndMargin: number;
  endMarginA: number;
  endMarginB: number;
  pairingStrain: number;
  withinTolerance: boolean;
  pathLengthA: number;
  pathLengthB: number;
  holesA: PlannedHole[];
  holesB: PlannedHole[];
  pairs: Array<{ index: number; a: string; b: string }>;
  strikeEstimatePerPanel: {
    fullStrikes: number;
    cleanupHoles: number;
    assumption: string;
  };
}

export function planPairedHoles({
  pathA,
  pathB,
  pitch,
  endMargin,
  holeTool,
  pitchTolerance = 0.2,
  pitchMode = 'fit',
}: {
  pathA: CompiledPath;
  pathB: CompiledPath;
  pitch: number;
  endMargin: number;
  holeTool: LeatherHoleTool;
  pitchTolerance?: number;
  pitchMode?: 'fit' | 'exact';
}): PairedHolePlan {
  const metricsA = polylineMetrics(pathA.points);
  const metricsB = polylineMetrics(pathB.points);
  const usableA = metricsA.length - endMargin * 2;
  const usableB = metricsB.length - endMargin * 2;
  if (usableA <= 0 || usableB <= 0) {
    throw new Error('End margins consume the entire seam path');
  }

  const best =
    pitchMode === 'exact'
      ? exactPitchPlan({ lengthA: metricsA.length, lengthB: metricsB.length, usableA, usableB, pitch, endMargin })
      : fittedPitchPlan({ usableA, usableB, pitch, endMargin });

  const holesA: PlannedHole[] = [];
  const holesB: PlannedHole[] = [];
  for (let index = 0; index <= best.intervals; index += 1) {
    holesA.push(
      makeHole(
        pointAtDistance(metricsA, best.endMarginA + index * best.pitchA),
        pathA,
        index,
        holeTool,
      ),
    );
    holesB.push(
      makeHole(
        pointAtDistance(metricsB, best.endMarginB + index * best.pitchB),
        pathB,
        index,
        holeTool,
      ),
    );
  }

  return {
    tool: holeTool.name,
    operation: holeTool.operation,
    teeth: holeTool.teeth,
    countPerPanel: best.intervals + 1,
    totalHoleCount: (best.intervals + 1) * 2,
    pitchA: best.pitchA,
    pitchB: best.pitchB,
    targetPitch: pitch,
    pitchMode,
    requestedEndMargin: endMargin,
    endMarginA: best.endMarginA,
    endMarginB: best.endMarginB,
    pairingStrain: best.pairingStrain,
    withinTolerance:
      Math.abs(best.pitchA - pitch) / pitch <= pitchTolerance &&
      Math.abs(best.pitchB - pitch) / pitch <= pitchTolerance,
    pathLengthA: metricsA.length,
    pathLengthB: metricsB.length,
    holesA,
    holesB,
    pairs: holesA.map((hole, index) => ({ index, a: hole.id, b: holesB[index].id })),
    strikeEstimatePerPanel: estimateToolStrikes(best.intervals + 1, holeTool.teeth),
  };
}

function fittedPitchPlan({
  usableA,
  usableB,
  pitch,
  endMargin,
}: {
  usableA: number;
  usableB: number;
  pitch: number;
  endMargin: number;
}) {
  const idealIntervals = Math.max(1, Math.round((usableA + usableB) / 2 / pitch));
  let best: {
    intervals: number;
    pitchA: number;
    pitchB: number;
    pairingStrain: number;
    score: number;
    endMarginA: number;
    endMarginB: number;
  } | null = null;
  for (
    let intervals = Math.max(1, idealIntervals - 4);
    intervals <= idealIntervals + 4;
    intervals += 1
  ) {
    const pitchA = usableA / intervals;
    const pitchB = usableB / intervals;
    const targetError = Math.abs(pitchA - pitch) / pitch + Math.abs(pitchB - pitch) / pitch;
    const pairingStrain = Math.abs(pitchA - pitchB) / ((pitchA + pitchB) / 2);
    const score = targetError + pairingStrain * 2;
    if (!best || score < best.score) {
      best = {
        intervals,
        pitchA,
        pitchB,
        pairingStrain,
        score,
        endMarginA: endMargin,
        endMarginB: endMargin,
      };
    }
  }
  return best!;
}

function exactPitchPlan({
  lengthA,
  lengthB,
  usableA,
  usableB,
  pitch,
  endMargin,
}: {
  lengthA: number;
  lengthB: number;
  usableA: number;
  usableB: number;
  pitch: number;
  endMargin: number;
}) {
  const intervals = Math.min(
    Math.floor((usableA + Number.EPSILON) / pitch),
    Math.floor((usableB + Number.EPSILON) / pitch),
  );
  if (intervals < 1) {
    throw new Error(`Exact pitch ${pitch} does not fit both seam paths with end margin ${endMargin}`);
  }
  return {
    intervals,
    pitchA: pitch,
    pitchB: pitch,
    pairingStrain: 0,
    score: 0,
    endMarginA: (lengthA - intervals * pitch) / 2,
    endMarginB: (lengthB - intervals * pitch) / 2,
  };
}

export function estimateToolStrikes(holeCount: number, teeth: number) {
  if (holeCount <= 0) return { fullStrikes: 0, cleanupHoles: 0, assumption: 'one-tooth overlap' };
  if (teeth <= 1) return { fullStrikes: holeCount, cleanupHoles: 0, assumption: 'single-tooth tool' };
  if (holeCount < teeth) return { fullStrikes: 0, cleanupHoles: holeCount, assumption: 'one-tooth overlap' };
  const newPerStrike = teeth - 1;
  const remaining = holeCount - teeth;
  const additional = Math.floor(remaining / newPerStrike);
  const covered = teeth + additional * newPerStrike;
  return {
    fullStrikes: 1 + additional,
    cleanupHoles: holeCount - covered,
    assumption: 'one-tooth overlap',
  };
}

function makeHole(
  point: SampledPathPoint,
  path: CompiledPath,
  index: number,
  tool: LeatherHoleTool,
): PlannedHole {
  return {
    id: `${path.name}:hole:${index}`,
    panel: path.panel,
    path: path.name,
    index,
    x: point.x,
    y: point.y,
    tangent: point.tangent,
    angle: point.tangent + tool.angle,
    shape: tool.shape,
    width: tool.width,
    height: tool.height,
  };
}

export function estimateSaddleThread({
  plan,
  assembledThickness,
  threadDiameter,
  tailEach,
}: {
  plan: PairedHolePlan;
  assembledThickness: number;
  threadDiameter: number;
  tailEach: number;
}): ThreadEstimate {
  const meanSurfaceLength = (plan.pathLengthA + plan.pathLengthB) / 2;
  const surfaceRuns = meanSurfaceLength * 2;
  const throughLayers = plan.countPerPanel * assembledThickness * 2;
  const bendAllowance = plan.countPerPanel * Math.PI * threadDiameter;
  return {
    count: 1,
    length: surfaceRuns + throughLayers + bendAllowance + tailEach * 2,
    components: { surfaceRuns, throughLayers, bendAllowance, tails: tailEach * 2 },
    method: 'geometric saddle-stitch estimate',
  };
}
