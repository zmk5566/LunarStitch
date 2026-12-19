import { polylineMetrics, type LunarIr } from '@lunarstitch/core';

export type SeamWalkStatus = 'matched' | 'ease' | 'mismatch';

export interface SeamWalkEntry {
  seamName: string;
  seamType: string;
  panelA: string;
  edgeA: string;
  lengthAMm: number;
  panelB: string;
  edgeB: string;
  lengthBMm: number;
  /** Signed difference `lengthAMm - lengthBMm` in mm. */
  deltaMm: number;
  absDeltaMm: number;
  status: SeamWalkStatus;
}

export interface SeamWalkAudit {
  schemaVersion: 'lunarstitch.seam-walk/1';
  totalSeams: number;
  matchedCount: number;
  easeCount: number;
  mismatchCount: number;
  maxAbsDeltaMm: number;
  seams: SeamWalkEntry[];
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * Evaluates physical Walk-Seam length matching across every seam in the compiled IR.
 * Used live in the 2D Pattern Drafting Table so designers immediately see when reshaping
 * a curve creates excess ease or a seam mismatch against its partner piece.
 */
export function computeSeamWalkAudit(ir: LunarIr): SeamWalkAudit {
  const seams: SeamWalkEntry[] = [];
  let matchedCount = 0;
  let easeCount = 0;
  let mismatchCount = 0;
  let maxAbsDeltaMm = 0;

  for (const seam of Object.values(ir.seams)) {
    const pathA = ir.paths[seam.pathA];
    const pathB = ir.paths[seam.pathB];
    if (!pathA || !pathB || pathA.points.length < 2 || pathB.points.length < 2) continue;

    const lenA = polylineMetrics(pathA.points).length;
    const lenB = polylineMetrics(pathB.points).length;
    const delta = lenA - lenB;
    const absDelta = Math.abs(delta);
    if (absDelta > maxAbsDeltaMm) maxAbsDeltaMm = absDelta;

    let status: SeamWalkStatus;
    if (absDelta <= 3.0) {
      status = 'matched';
      matchedCount += 1;
    } else if (absDelta <= 22.0) {
      status = 'ease';
      easeCount += 1;
    } else {
      status = 'mismatch';
      mismatchCount += 1;
    }

    seams.push({
      seamName: seam.name,
      seamType: seam.type,
      panelA: pathA.panel,
      edgeA: pathA.edge ?? pathA.name,
      lengthAMm: round1(lenA),
      panelB: pathB.panel,
      edgeB: pathB.edge ?? pathB.name,
      lengthBMm: round1(lenB),
      deltaMm: round1(delta),
      absDeltaMm: round1(absDelta),
      status,
    });
  }

  return {
    schemaVersion: 'lunarstitch.seam-walk/1',
    totalSeams: seams.length,
    matchedCount,
    easeCount,
    mismatchCount,
    maxAbsDeltaMm: round1(maxAbsDeltaMm),
    seams,
  };
}
