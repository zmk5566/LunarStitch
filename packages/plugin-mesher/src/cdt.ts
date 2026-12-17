import type { Point2D } from '@lunarstitch/core';

export interface CdtResult {
  points: Point2D[];
  /** Flat CCW triangle indices `[i0, i1, i2, ...]`. */
  indices: number[];
  constrainedEdgeCount: number;
}

interface Tri {
  a: number;
  b: number;
  c: number;
}

function edgeKey(u: number, v: number): string {
  return u < v ? `${u}:${v}` : `${v}:${u}`;
}

function orient2d(a: Point2D, b: Point2D, c: Point2D): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

/**
 * Positive iff `d` lies strictly inside the circumcircle of CCW triangle `(a, b, c)`.
 */
function inCircle(a: Point2D, b: Point2D, c: Point2D, d: Point2D): number {
  const ax = a.x - d.x;
  const ay = a.y - d.y;
  const bx = b.x - d.x;
  const by = b.y - d.y;
  const cx = c.x - d.x;
  const cy = c.y - d.y;
  const a2 = ax * ax + ay * ay;
  const b2 = bx * bx + by * by;
  const c2 = cx * cx + cy * cy;
  return (
    a2 * (bx * cy - by * cx) -
    b2 * (ax * cy - ay * cx) +
    c2 * (ax * by - ay * bx)
  );
}

function segmentsProperlyIntersect(
  p1: Point2D,
  p2: Point2D,
  q1: Point2D,
  q2: Point2D,
  eps = 1e-10,
): boolean {
  const o1 = orient2d(p1, p2, q1);
  const o2 = orient2d(p1, p2, q2);
  const o3 = orient2d(q1, q2, p1);
  const o4 = orient2d(q1, q2, p2);
  return (
    ((o1 > eps && o2 < -eps) || (o1 < -eps && o2 > eps)) &&
    ((o3 > eps && o4 < -eps) || (o3 < -eps && o4 > eps))
  );
}

function pointOnOpenSegment(p: Point2D, a: Point2D, b: Point2D, eps = 1e-7): boolean {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby;
  if (lenSq < 1e-16) return false;
  const cross = Math.abs((p.x - a.x) * aby - (p.y - a.y) * abx);
  if (cross / Math.sqrt(lenSq) > eps) return false;
  const dot = (p.x - a.x) * abx + (p.y - a.y) * aby;
  return dot > eps * Math.sqrt(lenSq) && dot < lenSq - eps * Math.sqrt(lenSq);
}

function pointToSegmentDistSq(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) {
    return (p.x - a.x) * (p.x - a.x) + (p.y - a.y) * (p.y - a.y);
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const px = a.x + t * dx;
  const py = a.y + t * dy;
  return (p.x - px) * (p.x - px) + (p.y - py) * (p.y - py);
}

export function pointInSimplePolygon(pt: Point2D, poly: Point2D[]): boolean {
  let inside = false;
  const n = poly.length;
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersects =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function minDistanceToBoundarySq(pt: Point2D, poly: Point2D[]): number {
  let best = Number.POSITIVE_INFINITY;
  const n = poly.length;
  for (let i = 0; i < n; i += 1) {
    const d2 = pointToSegmentDistSq(pt, poly[i], poly[(i + 1) % n]);
    if (d2 < best) best = d2;
  }
  return best;
}

function minTriangleAngleRad(a: Point2D, b: Point2D, c: Point2D): number {
  const ab = Math.hypot(b.x - a.x, b.y - a.y);
  const bc = Math.hypot(c.x - b.x, c.y - b.y);
  const ca = Math.hypot(a.x - c.x, a.y - c.y);
  if (ab < 1e-9 || bc < 1e-9 || ca < 1e-9) return 0;
  const clamp = (v: number) => Math.max(-1, Math.min(1, v));
  const angA = Math.acos(clamp((ab * ab + ca * ca - bc * bc) / (2 * ab * ca)));
  const angB = Math.acos(clamp((ab * ab + bc * bc - ca * ca) / (2 * ab * bc)));
  const angC = Math.PI - angA - angB;
  return Math.min(angA, angB, angC);
}

/**
 * Generates an isotropic hexagonal/equilateral lattice of interior Steiner points
 * strictly inside `domainPoly` with clearance `>= clearanceRatio * spacingMm`
 * from all boundary and dart-slit edges.
 */
function generateHexInteriorPoints(
  domainPoly: Point2D[],
  spacingMm: number,
  clearanceRatio = 0.56,
): Point2D[] {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const pt of domainPoly) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }

  const dx = spacingMm;
  const dy = spacingMm * (Math.sqrt(3) / 2);
  const minClearSq = (spacingMm * clearanceRatio) ** 2;
  const out: Point2D[] = [];

  let row = 0;
  for (let y = minY + dy * 0.6; y <= maxY - dy * 0.4; y += dy, row += 1) {
    const xStart = minX + (row % 2 === 1 ? dx * 0.5 : 0);
    for (let x = xStart; x <= maxX; x += dx) {
      const candidate = { x, y };
      if (!pointInSimplePolygon(candidate, domainPoly)) continue;
      if (minDistanceToBoundarySq(candidate, domainPoly) < minClearSq) continue;
      out.push(candidate);
    }
  }
  return out;
}

/**
 * Bowyer-Watson unconstrained Delaunay triangulation on normalized `[0, 1]^2` points.
 */
function bowyerWatson(normPts: Point2D[]): Tri[] {
  const n = normPts.length;
  // Large super-triangle cleanly enclosing [0, 1]^2
  const s0 = n;
  const s1 = n + 1;
  const s2 = n + 2;
  const allPts: Point2D[] = [
    ...normPts,
    { x: -10, y: -10 },
    { x: 20, y: -10 },
    { x: 0.5, y: 20 },
  ];

  let tris: Tri[] = [{ a: s0, b: s1, c: s2 }];

  for (let pIdx = 0; pIdx < n; pIdx += 1) {
    const p = allPts[pIdx];
    const bad: Tri[] = [];
    const good: Tri[] = [];

    for (const t of tris) {
      if (inCircle(allPts[t.a], allPts[t.b], allPts[t.c], p) > 1e-12) {
        bad.push(t);
      } else {
        good.push(t);
      }
    }

    // Collect directed boundary edges of the polygonal cavity (edges appearing once)
    const edgeCounts = new Map<string, { u: number; v: number; count: number }>();
    const addEdge = (u: number, v: number) => {
      const k = edgeKey(u, v);
      const entry = edgeCounts.get(k);
      if (entry) {
        entry.count += 1;
      } else {
        edgeCounts.set(k, { u, v, count: 1 });
      }
    };
    for (const t of bad) {
      addEdge(t.a, t.b);
      addEdge(t.b, t.c);
      addEdge(t.c, t.a);
    }

    for (const { u, v, count } of edgeCounts.values()) {
      if (count !== 1) continue;
      const area2 = orient2d(allPts[u], allPts[v], p);
      if (area2 > 1e-14) {
        good.push({ a: u, b: v, c: pIdx });
      } else if (area2 < -1e-14) {
        good.push({ a: v, b: u, c: pIdx });
      }
    }

    tris = good;
  }

  // Strip super-triangle vertices
  return tris.filter((t) => t.a < n && t.b < n && t.c < n);
}

function oppositeVertex(t: Tri, u: number, v: number): number {
  if (t.a !== u && t.a !== v) return t.a;
  if (t.b !== u && t.b !== v) return t.b;
  return t.c;
}

function buildEdgeMap(tris: Tri[]): Map<string, number[]> {
  const map = new Map<string, number[]>();
  const add = (u: number, v: number, ti: number) => {
    const k = edgeKey(u, v);
    const list = map.get(k);
    if (list) list.push(ti);
    else map.set(k, [ti]);
  };
  for (let i = 0; i < tris.length; i += 1) {
    const t = tris[i];
    add(t.a, t.b, i);
    add(t.b, t.c, i);
    add(t.c, t.a, i);
  }
  return map;
}

function makeCcwTri(pts: Point2D[], a: number, b: number, c: number): Tri {
  return orient2d(pts[a], pts[b], pts[c]) >= 0 ? { a, b, c } : { a, b: c, c: b };
}

/**
 * Sloan's Constrained Edge Recovery via Lawson diagonal flips on normalized points.
 */
function enforceConstrainedEdges(
  normPts: Point2D[],
  tris: Tri[],
  requiredSegments: Array<[number, number]>,
): Set<string> {
  // Expand any segment that passes strictly through an existing vertex into sub-segments
  const expanded: Array<[number, number]> = [];
  const splitSegment = (u: number, v: number, depth = 0) => {
    if (u === v) return;
    if (depth > 8) {
      expanded.push([u, v]);
      return;
    }
    const pu = normPts[u];
    const pv = normPts[v];
    let splitVertex = -1;
    let bestT = 2;
    for (let i = 0; i < normPts.length; i += 1) {
      if (i === u || i === v) continue;
      if (pointOnOpenSegment(normPts[i], pu, pv, 1e-7)) {
        const t = Math.hypot(normPts[i].x - pu.x, normPts[i].y - pu.y);
        if (t < bestT) {
          bestT = t;
          splitVertex = i;
        }
      }
    }
    if (splitVertex >= 0) {
      splitSegment(u, splitVertex, depth + 1);
      splitSegment(splitVertex, v, depth + 1);
    } else {
      expanded.push([u, v]);
    }
  };
  for (const [u, v] of requiredSegments) splitSegment(u, v);

  const constrainedSet = new Set<string>(expanded.map(([u, v]) => edgeKey(u, v)));
  let edgeMap = buildEdgeMap(tris);

  const flipEdge = (u: number, v: number): [number, number] | null => {
    const key = edgeKey(u, v);
    const pair = edgeMap.get(key);
    if (!pair || pair.length !== 2) return null;
    const [t0Idx, t1Idx] = pair;
    const t0 = tris[t0Idx];
    const t1 = tris[t1Idx];
    const c = oppositeVertex(t0, u, v);
    const d = oppositeVertex(t1, u, v);
    if (c === d) return null;

    // Require strict convexity of quad (u, c, v, d)
    if (!segmentsProperlyIntersect(normPts[u], normPts[v], normPts[c], normPts[d], 1e-11)) {
      return null;
    }

    const nt0 = makeCcwTri(normPts, c, d, u);
    const nt1 = makeCcwTri(normPts, c, d, v);
    if (
      orient2d(normPts[nt0.a], normPts[nt0.b], normPts[nt0.c]) <= 1e-14 ||
      orient2d(normPts[nt1.a], normPts[nt1.b], normPts[nt1.c]) <= 1e-14
    ) {
      return null;
    }

    // Update edgeMap incrementally
    const removeTri = (tri: Tri, idx: number) => {
      for (const [ea, eb] of [
        [tri.a, tri.b],
        [tri.b, tri.c],
        [tri.c, tri.a],
      ]) {
        const k = edgeKey(ea, eb);
        const list = edgeMap.get(k);
        if (list) {
          const next = list.filter((x) => x !== idx);
          if (next.length === 0) edgeMap.delete(k);
          else edgeMap.set(k, next);
        }
      }
    };
    const addTri = (tri: Tri, idx: number) => {
      for (const [ea, eb] of [
        [tri.a, tri.b],
        [tri.b, tri.c],
        [tri.c, tri.a],
      ]) {
        const k = edgeKey(ea, eb);
        const list = edgeMap.get(k);
        if (list) list.push(idx);
        else edgeMap.set(k, [idx]);
      }
    };

    removeTri(t0, t0Idx);
    removeTri(t1, t1Idx);
    tris[t0Idx] = nt0;
    tris[t1Idx] = nt1;
    addTri(nt0, t0Idx);
    addTri(nt1, t1Idx);
    return [c, d];
  };

  for (const [u, v] of expanded) {
    const targetKey = edgeKey(u, v);
    if (edgeMap.has(targetKey)) continue;

    // Collect all existing edges that strictly intersect segment (u, v)
    const intersecting: Array<[number, number]> = [];
    const seen = new Set<string>();
    for (const t of tris) {
      for (const [ea, eb] of [
        [t.a, t.b],
        [t.b, t.c],
        [t.c, t.a],
      ]) {
        if (ea === u || ea === v || eb === u || eb === v) continue;
        const k = edgeKey(ea, eb);
        if (seen.has(k)) continue;
        seen.add(k);
        if (segmentsProperlyIntersect(normPts[u], normPts[v], normPts[ea], normPts[eb], 1e-11)) {
          intersecting.push([ea, eb]);
        }
      }
    }

    const newEdges: Array<[number, number]> = [];
    let guard = Math.max(64, intersecting.length * 16);
    while (intersecting.length > 0 && guard > 0) {
      guard -= 1;
      const [ea, eb] = intersecting.shift()!;
      const k = edgeKey(ea, eb);
      if (!edgeMap.has(k)) continue;
      if (constrainedSet.has(k)) continue;

      const flipped = flipEdge(ea, eb);
      if (!flipped) {
        intersecting.push([ea, eb]);
        continue;
      }
      const [fc, fd] = flipped;
      if (
        fc !== u &&
        fc !== v &&
        fd !== u &&
        fd !== v &&
        segmentsProperlyIntersect(normPts[u], normPts[v], normPts[fc], normPts[fd], 1e-11)
      ) {
        intersecting.push([fc, fd]);
      } else {
        newEdges.push([fc, fd]);
      }
    }

    // Restore Delaunay optimality on newly created non-constrained diagonals
    let swapPass = 0;
    while (swapPass < 8) {
      let swapped = false;
      for (let i = 0; i < newEdges.length; i += 1) {
        const [a, b] = newEdges[i];
        const k = edgeKey(a, b);
        if (k === targetKey || constrainedSet.has(k)) continue;
        const pair = edgeMap.get(k);
        if (!pair || pair.length !== 2) continue;
        const t0 = tris[pair[0]];
        const t1 = tris[pair[1]];
        const c = oppositeVertex(t0, a, b);
        const d = oppositeVertex(t1, a, b);
        if (inCircle(normPts[t0.a], normPts[t0.b], normPts[t0.c], normPts[d]) > 1e-12) {
          const flipped = flipEdge(a, b);
          if (flipped) {
            newEdges[i] = flipped;
            swapped = true;
          }
        }
      }
      if (!swapped) break;
      swapPass += 1;
    }
  }

  return constrainedSet;
}

/**
 * Runs interior-only quality-guarded Laplacian smoothing followed by a constrained
 * Delaunay edge-flip polish pass. Boundary & dart vertices are NEVER moved.
 */
function smoothAndPolish(
  pts: Point2D[],
  tris: Tri[],
  boundaryCount: number,
  constrainedSet: Set<string>,
  passes: number,
): void {
  if (passes <= 0 || tris.length === 0) return;

  for (let pass = 0; pass < passes; pass += 1) {
    // Build vertex -> incident triangles & 1-ring neighbors
    const incTris: number[][] = Array.from({ length: pts.length }, () => []);
    const neighbors: Set<number>[] = Array.from({ length: pts.length }, () => new Set());
    for (let ti = 0; ti < tris.length; ti += 1) {
      const t = tris[ti];
      incTris[t.a].push(ti);
      incTris[t.b].push(ti);
      incTris[t.c].push(ti);
      neighbors[t.a].add(t.b);
      neighbors[t.a].add(t.c);
      neighbors[t.b].add(t.a);
      neighbors[t.b].add(t.c);
      neighbors[t.c].add(t.a);
      neighbors[t.c].add(t.b);
    }

    for (let v = boundaryCount; v < pts.length; v += 1) {
      const ring = neighbors[v];
      if (ring.size < 3) continue;
      let sx = 0;
      let sy = 0;
      for (const nb of ring) {
        sx += pts[nb].x;
        sy += pts[nb].y;
      }
      const cand: Point2D = {
        x: pts[v].x * 0.35 + (sx / ring.size) * 0.65,
        y: pts[v].y * 0.35 + (sy / ring.size) * 0.65,
      };

      const oldPt = pts[v];
      let oldMinAng = Math.PI;
      for (const ti of incTris[v]) {
        const t = tris[ti];
        const ang = minTriangleAngleRad(pts[t.a], pts[t.b], pts[t.c]);
        if (ang < oldMinAng) oldMinAng = ang;
      }

      pts[v] = cand;
      let valid = true;
      let newMinAng = Math.PI;
      for (const ti of incTris[v]) {
        const t = tris[ti];
        if (orient2d(pts[t.a], pts[t.b], pts[t.c]) <= 1e-6) {
          valid = false;
          break;
        }
        const ang = minTriangleAngleRad(pts[t.a], pts[t.b], pts[t.c]);
        if (ang < newMinAng) newMinAng = ang;
      }

      if (!valid || newMinAng < oldMinAng - 1e-4) {
        pts[v] = oldPt;
      }
    }

    // One pass of constrained Delaunay flips after moving interior vertices
    const edgeMap = buildEdgeMap(tris);
    for (const [k, pair] of edgeMap.entries()) {
      if (pair.length !== 2 || constrainedSet.has(k)) continue;
      const [uStr, vStr] = k.split(':');
      const u = Number(uStr);
      const v = Number(vStr);
      const t0 = tris[pair[0]];
      const t1 = tris[pair[1]];
      if (!t0 || !t1) continue;
      const c = oppositeVertex(t0, u, v);
      const d = oppositeVertex(t1, u, v);
      if (c === d) continue;
      if (!segmentsProperlyIntersect(pts[u], pts[v], pts[c], pts[d], 1e-9)) continue;

      const curMin = Math.min(
        minTriangleAngleRad(pts[t0.a], pts[t0.b], pts[t0.c]),
        minTriangleAngleRad(pts[t1.a], pts[t1.b], pts[t1.c]),
      );
      const nt0 = makeCcwTri(pts, c, d, u);
      const nt1 = makeCcwTri(pts, c, d, v);
      const nextMin = Math.min(
        minTriangleAngleRad(pts[nt0.a], pts[nt0.b], pts[nt0.c]),
        minTriangleAngleRad(pts[nt1.a], pts[nt1.b], pts[nt1.c]),
      );
      if (nextMin > curMin + 1e-4) {
        tris[pair[0]] = nt0;
        tris[pair[1]] = nt1;
      }
    }
  }
}

/**
 * Generates an isotropic 2D Constrained Delaunay Triangulation of a simple CCW
 * polygon (including arbitrary concave cutouts and spliced dart V-slits).
 */
export function triangulateConstrained2D(
  domainPoly: Point2D[],
  options: {
    targetSpacingMm: number;
    smoothingPasses?: number;
  },
): CdtResult {
  const boundaryCount = domainPoly.length;
  if (boundaryCount < 3) {
    return { points: [...domainPoly], indices: [], constrainedEdgeCount: 0 };
  }

  // 1. Generate equilateral hex interior Steiner points
  const interiorPts = generateHexInteriorPoints(domainPoly, options.targetSpacingMm);
  const points: Point2D[] = [...domainPoly.map((p) => ({ x: p.x, y: p.y })), ...interiorPts];

  // 2. Normalize all coordinates to [0, 1] for numerically stable predicates
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const pt of points) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }
  const scale = Math.max(1e-3, maxX - minX, maxY - minY);
  const normPts = points.map((p) => ({
    x: (p.x - minX) / scale,
    y: (p.y - minY) / scale,
  }));

  // 3. Unconstrained Bowyer-Watson Delaunay triangulation
  const tris = bowyerWatson(normPts);

  // 4. Sloan constrained edge recovery for all outer + dart-slit boundary edges
  const boundarySegments: Array<[number, number]> = [];
  for (let i = 0; i < boundaryCount; i += 1) {
    boundarySegments.push([i, (i + 1) % boundaryCount]);
  }
  const constrainedSet = enforceConstrainedEdges(normPts, tris, boundarySegments);

  // 5. Clip away exterior triangles (concave armholes, necklines, and cut-open dart V-wedges!)
  const interiorTris = tris.filter((t) => {
    const a = points[t.a];
    const b = points[t.b];
    const c = points[t.c];
    if (orient2d(a, b, c) <= 1e-6) return false;
    const centroid = { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3 };
    return pointInSimplePolygon(centroid, domainPoly);
  });

  // 6. Interior-only quality-guarded Laplacian smoothing & Delaunay polish
  smoothAndPolish(points, interiorTris, boundaryCount, constrainedSet, options.smoothingPasses ?? 2);

  // 7. Compact output (drop any unused interior points if any)
  const indices: number[] = [];
  for (const t of interiorTris) {
    if (orient2d(points[t.a], points[t.b], points[t.c]) > 1e-6) {
      indices.push(t.a, t.b, t.c);
    }
  }

  return {
    points,
    indices,
    constrainedEdgeCount: constrainedSet.size,
  };
}
