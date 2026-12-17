import { polygonArea, type Point2D } from '@lunarstitch/core';

export interface PanelDartInput {
  name: string;
  panel: string;
  base: Point2D;
  apex: Point2D;
  legLeft: Point2D;
  legRight: Point2D;
  widthMm: number;
  lengthMm: number;
}

export interface BoundaryDartCutResult {
  /** Simple CCW closed 2D boundary polygon in panel-local mm with dart V-slits spliced in. */
  boundary: Point2D[];
  /** Vertex indices that must never be moved or collapsed (dart vertices, sharp corners). */
  lockedIndices: Set<number>;
  /** Exact 1:1 matched vertex bindings along each cut dart's left & right legs (apex -> mouth). */
  dartSlits: Array<{
    dartName: string;
    panelName: string;
    apexVertex: number;
    leftLegVertices: number[];
    rightLegVertices: number[];
    widthMm: number;
    lengthMm: number;
  }>;
}

interface PerimeterHit {
  edgeIndex: number;
  t: number; // in [0, 1] along edge edgeIndex -> (edgeIndex + 1) % n
  point: Point2D;
  perimeterS: number; // cumulative arc length from vertex 0
}

interface DartSplicePlan {
  dart: PanelDartInput;
  startS: number;
  endS: number;
  startPoint: Point2D;
  endPoint: Point2D;
  apexLocal: Point2D;
  /** True if startPoint corresponds to legLeft (so entry leg is left, exit leg is right). */
  startIsLeft: boolean;
}

function dist(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function ensureCcw(poly: Point2D[]): Point2D[] {
  const cleaned: Point2D[] = [];
  for (const pt of poly) {
    const prev = cleaned[cleaned.length - 1];
    if (!prev || dist(prev, pt) > 1e-4) {
      cleaned.push({ x: pt.x, y: pt.y });
    }
  }
  if (cleaned.length > 1 && dist(cleaned[0], cleaned[cleaned.length - 1]) <= 1e-4) {
    cleaned.pop();
  }
  if (cleaned.length >= 3 && polygonArea(cleaned) < 0) {
    cleaned.reverse();
  }
  return cleaned;
}

function cumulativeArcLengths(poly: Point2D[]): { cumS: number[]; totalLength: number } {
  const n = poly.length;
  const cumS = new Array<number>(n + 1);
  cumS[0] = 0;
  for (let i = 0; i < n; i += 1) {
    cumS[i + 1] = cumS[i] + dist(poly[i], poly[(i + 1) % n]);
  }
  return { cumS, totalLength: cumS[n] };
}

/**
 * Intersects ray `origin + u * (target - origin)` (u in [0.2, 1.5]) with closed
 * polygon `poly`, picking the hit closest to `target` (u ≈ 1).
 */
function intersectLegRayWithBoundary(
  poly: Point2D[],
  cumS: number[],
  origin: Point2D,
  target: Point2D,
): PerimeterHit | null {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  let bestHit: PerimeterHit | null = null;
  let bestErr = Number.POSITIVE_INFINITY;

  const n = poly.length;
  for (let i = 0; i < n; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const denom = dx * ey - dy * ex;
    if (Math.abs(denom) < 1e-10) continue;

    const qx = a.x - origin.x;
    const qy = a.y - origin.y;
    const u = (qx * ey - qy * ex) / denom;
    const t = (qx * dy - qy * dx) / denom;
    if (u < 0.25 || u > 1.45 || t < -1e-4 || t > 1 + 1e-4) continue;

    const tc = Math.max(0, Math.min(1, t));
    const err = Math.abs(u - 1);
    if (err < bestErr) {
      bestErr = err;
      const segLen = cumS[i + 1] - cumS[i];
      bestHit = {
        edgeIndex: i,
        t: tc,
        point: { x: a.x + tc * ex, y: a.y + tc * ey },
        perimeterS: cumS[i] + tc * segLen,
      };
    }
  }

  return bestHit;
}

function samplePointAtPerimeter(poly: Point2D[], cumS: number[], totalLength: number, s: number): Point2D {
  const wrapped = ((s % totalLength) + totalLength) % totalLength;
  const n = poly.length;
  for (let i = 0; i < n; i += 1) {
    if (wrapped <= cumS[i + 1] + 1e-7 || i === n - 1) {
      const len = Math.max(1e-9, cumS[i + 1] - cumS[i]);
      const t = Math.max(0, Math.min(1, (wrapped - cumS[i]) / len));
      const a = poly[i];
      const b = poly[(i + 1) % n];
      return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
    }
  }
  return { ...poly[0] };
}

/**
 * Collects polygon vertices strictly along the CCW perimeter arc `(s0, s1)`
 * (handling wrap-around if `s1 < s0`) and resamples long segments to `maxEdgeMm`.
 */
function collectResampledBoundaryArc(
  poly: Point2D[],
  cumS: number[],
  totalLength: number,
  s0: number,
  p0: Point2D,
  s1: number,
  p1: Point2D,
  maxEdgeMm: number,
  minEdgeMm: number,
): Point2D[] {
  const raw: Point2D[] = [p0];
  const n = poly.length;

  const pushIfDistinct = (pt: Point2D) => {
    const prev = raw[raw.length - 1];
    if (!prev || dist(prev, pt) > minEdgeMm * 0.25) {
      raw.push(pt);
    }
  };

  if (s1 >= s0) {
    for (let i = 0; i < n; i += 1) {
      if (cumS[i] > s0 + 1e-4 && cumS[i] < s1 - 1e-4) {
        pushIfDistinct(poly[i]);
      }
    }
  } else {
    for (let i = 0; i < n; i += 1) {
      if (cumS[i] > s0 + 1e-4) pushIfDistinct(poly[i]);
    }
    for (let i = 0; i < n; i += 1) {
      if (cumS[i] < s1 - 1e-4) pushIfDistinct(poly[i]);
    }
  }
  pushIfDistinct(p1);
  if (raw.length >= 2) {
    raw[raw.length - 1] = p1;
  }

  return resampleOpenPolyline(raw, maxEdgeMm, minEdgeMm);
}

function resampleOpenPolyline(points: Point2D[], maxEdgeMm: number, minEdgeMm: number): Point2D[] {
  if (points.length <= 1) return points;

  // 1. Filter out tiny interior steps along near-straight curves while preserving corners (> 16 deg)
  const simplified: Point2D[] = [points[0]];
  for (let i = 1; i < points.length - 1; i += 1) {
    const prev = simplified[simplified.length - 1];
    const curr = points[i];
    const next = points[i + 1];
    const dPrev = dist(prev, curr);
    const dNext = dist(curr, next);
    if (dPrev < minEdgeMm) {
      const v1x = curr.x - prev.x;
      const v1y = curr.y - prev.y;
      const v2x = next.x - curr.x;
      const v2y = next.y - curr.y;
      const l1 = Math.hypot(v1x, v1y) || 1;
      const l2 = Math.hypot(v2x, v2y) || 1;
      const cosA = (v1x * v2x + v1y * v2y) / (l1 * l2);
      // Drop micro-vertex on smooth curves; keep genuine sharp corners
      if (cosA > Math.cos((18 * Math.PI) / 180) && dPrev + dNext <= maxEdgeMm * 1.15) {
        continue;
      }
    }
    simplified.push(curr);
  }
  const last = points[points.length - 1];
  if (simplified.length > 1 && dist(simplified[simplified.length - 1], last) < minEdgeMm * 0.4) {
    simplified[simplified.length - 1] = last;
  } else {
    simplified.push(last);
  }

  // 2. Subdivide every segment longer than maxEdgeMm evenly
  const out: Point2D[] = [simplified[0]];
  for (let i = 0; i < simplified.length - 1; i += 1) {
    const a = simplified[i];
    const b = simplified[i + 1];
    const len = dist(a, b);
    const steps = Math.max(1, Math.ceil(len / maxEdgeMm));
    for (let k = 1; k <= steps; k += 1) {
      const f = k / steps;
      out.push({ x: a.x + f * (b.x - a.x), y: a.y + f * (b.y - a.y) });
    }
  }
  return out;
}

/**
 * Splices physical V-shaped dart cutouts into a panel's local CCW boundary
 * polygon and resamples the remaining outer contour to `targetSpacingMm`.
 *
 * The resulting polygon remains strictly simple (no self-intersecting zero-width
 * slits) while exposing exact 1:1 matched vertices along both legs of every dart
 * for Phase 2 physics dart-closure constraints.
 */
export function buildDartCutBoundary(
  localContour: Point2D[],
  panelOrigin: Point2D,
  darts: PanelDartInput[],
  targetSpacingMm: number,
  cutDarts = true,
): BoundaryDartCutResult {
  const poly = ensureCcw(localContour);
  const { cumS, totalLength } = cumulativeArcLengths(poly);
  const minEdgeMm = Math.max(2.5, targetSpacingMm * 0.32);

  const plans: DartSplicePlan[] = [];
  if (cutDarts && darts.length > 0) {
    for (const dart of darts) {
      const apexLocal: Point2D = {
        x: dart.apex.x - panelOrigin.x,
        y: dart.apex.y - panelOrigin.y,
      };
      const legLeftLocal: Point2D = {
        x: dart.legLeft.x - panelOrigin.x,
        y: dart.legLeft.y - panelOrigin.y,
      };
      const legRightLocal: Point2D = {
        x: dart.legRight.x - panelOrigin.x,
        y: dart.legRight.y - panelOrigin.y,
      };

      const hitL = intersectLegRayWithBoundary(poly, cumS, apexLocal, legLeftLocal);
      const hitR = intersectLegRayWithBoundary(poly, cumS, apexLocal, legRightLocal);
      if (!hitL || !hitR) continue;

      const forwardDist = (hitR.perimeterS - hitL.perimeterS + totalLength) % totalLength;
      const backwardDist = (hitL.perimeterS - hitR.perimeterS + totalLength) % totalLength;
      if (Math.min(forwardDist, backwardDist) < 1e-2) continue;

      if (forwardDist <= backwardDist) {
        plans.push({
          dart,
          startS: hitL.perimeterS,
          endS: hitR.perimeterS,
          startPoint: hitL.point,
          endPoint: hitR.point,
          apexLocal,
          startIsLeft: true,
        });
      } else {
        plans.push({
          dart,
          startS: hitR.perimeterS,
          endS: hitL.perimeterS,
          startPoint: hitR.point,
          endPoint: hitL.point,
          apexLocal,
          startIsLeft: false,
        });
      }
    }
  }

  // No valid edge darts to cut -> resample closed contour cleanly
  if (plans.length === 0) {
    const startPt = samplePointAtPerimeter(poly, cumS, totalLength, 0);
    const closedChain = [...poly, startPt];
    const resampled = resampleOpenPolyline(closedChain, targetSpacingMm, minEdgeMm);
    if (resampled.length > 1 && dist(resampled[0], resampled[resampled.length - 1]) < 1e-4) {
      resampled.pop();
    }
    return {
      boundary: resampled,
      lockedIndices: new Set(resampled.map((_, idx) => idx)),
      dartSlits: [],
    };
  }

  // Filter out any overlapping dart mouths and sort in CCW perimeter order
  plans.sort((a, b) => a.startS - b.startS);
  const nonOverlapping: DartSplicePlan[] = [];
  for (const plan of plans) {
    if (plan.endS < plan.startS) continue; // skip wrap-crossing edge case if any
    const prev = nonOverlapping[nonOverlapping.length - 1];
    if (prev && plan.startS <= prev.endS + 1e-2) continue;
    nonOverlapping.push(plan);
  }

  if (nonOverlapping.length === 0) {
    const closedChain = [...poly, poly[0]];
    const resampled = resampleOpenPolyline(closedChain, targetSpacingMm, minEdgeMm);
    if (resampled.length > 1 && dist(resampled[0], resampled[resampled.length - 1]) < 1e-4) {
      resampled.pop();
    }
    return {
      boundary: resampled,
      lockedIndices: new Set(resampled.map((_, idx) => idx)),
      dartSlits: [],
    };
  }

  const boundary: Point2D[] = [];
  const dartSlits: BoundaryDartCutResult['dartSlits'] = [];

  const pushVertex = (pt: Point2D): number => {
    const idx = boundary.length;
    boundary.push(pt);
    return idx;
  };

  for (let p = 0; p < nonOverlapping.length; p += 1) {
    const curr = nonOverlapping[p];
    const next = nonOverlapping[(p + 1) % nonOverlapping.length];

    // 1. Emit matched dart V-slit: startPoint -> apex -> endPoint
    const legLen = Math.max(
      dist(curr.startPoint, curr.apexLocal),
      dist(curr.apexLocal, curr.endPoint),
    );
    const legSteps = Math.max(2, Math.ceil(legLen / targetSpacingMm));

    // Entry leg (mouth -> apex): push mouth point if not already emitted by previous arc
    const entryIndices: number[] = [];
    if (boundary.length === 0 || dist(boundary[boundary.length - 1], curr.startPoint) > 1e-4) {
      entryIndices.push(pushVertex(curr.startPoint));
    } else {
      entryIndices.push(boundary.length - 1);
    }
    for (let k = 1; k < legSteps; k += 1) {
      const f = k / legSteps;
      entryIndices.push(
        pushVertex({
          x: curr.startPoint.x + f * (curr.apexLocal.x - curr.startPoint.x),
          y: curr.startPoint.y + f * (curr.apexLocal.y - curr.startPoint.y),
        }),
      );
    }
    const apexVertex = pushVertex(curr.apexLocal);

    // Exit leg (apex -> mouth)
    const exitIndices: number[] = [];
    for (let k = 1; k <= legSteps; k += 1) {
      const f = k / legSteps;
      exitIndices.push(
        pushVertex({
          x: curr.apexLocal.x + f * (curr.endPoint.x - curr.apexLocal.x),
          y: curr.apexLocal.y + f * (curr.endPoint.y - curr.apexLocal.y),
        }),
      );
    }

    // Order both legs from apex -> mouth (1:1 matched distance from apex!)
    const entryFromApex = [...entryIndices].reverse();
    const exitFromApex = exitIndices;
    dartSlits.push({
      dartName: curr.dart.name,
      panelName: curr.dart.panel,
      apexVertex,
      leftLegVertices: curr.startIsLeft ? entryFromApex : exitFromApex,
      rightLegVertices: curr.startIsLeft ? exitFromApex : entryFromApex,
      widthMm: curr.dart.widthMm,
      lengthMm: curr.dart.lengthMm,
    });

    // 2. Emit boundary arc from curr.endPoint -> next.startPoint
    const arcPts = collectResampledBoundaryArc(
      poly,
      cumS,
      totalLength,
      curr.endS,
      curr.endPoint,
      next.startS,
      next.startPoint,
      targetSpacingMm,
      minEdgeMm,
    );
    // Skip first point (equals curr.endPoint already emitted); skip last point on final arc (equals boundary[0])
    const endIdx = p === nonOverlapping.length - 1 ? arcPts.length - 1 : arcPts.length;
    for (let i = 1; i < endIdx; i += 1) {
      pushVertex(arcPts[i]);
    }
  }

  return {
    boundary,
    lockedIndices: new Set(boundary.map((_, idx) => idx)),
    dartSlits,
  };
}
