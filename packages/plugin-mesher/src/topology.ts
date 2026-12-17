import {
  pointAtDistance,
  polylineMetrics,
  type BoundaryPathSample,
  type CompiledPanel,
  type CompiledPath,
  type DihedralHinge,
  type PanelMesh2DQuality,
  type SeamChainBinding,
} from '@lunarstitch/core';

function edgeKey(u: number, v: number): string {
  return u < v ? `${u}:${v}` : `${v}:${u}`;
}

/**
 * Extracts all interior edge hinges (shared by exactly 2 triangles) for
 * Grinspun Discrete Shells dihedral bending in Phase 2 physics solvers.
 */
export function extractDihedralHinges(
  panelCoordsMm: readonly number[],
  indices: readonly number[],
): DihedralHinge[] {
  const edgeToTris = new Map<
    string,
    Array<{ tri: number; opp: number; u: number; v: number }>
  >();

  const triCount = Math.floor(indices.length / 3);
  for (let t = 0; t < triCount; t += 1) {
    const i0 = indices[t * 3];
    const i1 = indices[t * 3 + 1];
    const i2 = indices[t * 3 + 2];
    const triEdges: Array<[number, number, number]> = [
      [i0, i1, i2],
      [i1, i2, i0],
      [i2, i0, i1],
    ];
    for (const [a, b, opp] of triEdges) {
      const k = edgeKey(a, b);
      const u = Math.min(a, b);
      const v = Math.max(a, b);
      const list = edgeToTris.get(k);
      if (list) list.push({ tri: t, opp, u, v });
      else edgeToTris.set(k, [{ tri: t, opp, u, v }]);
    }
  }

  const hinges: DihedralHinge[] = [];
  for (const entries of edgeToTris.values()) {
    if (entries.length !== 2) continue;
    const [eA, eB] = entries;
    const u = eA.u;
    const v = eA.v;
    const edgeLengthMm = Math.hypot(
      panelCoordsMm[v * 2] - panelCoordsMm[u * 2],
      panelCoordsMm[v * 2 + 1] - panelCoordsMm[u * 2 + 1],
    );
    hinges.push({
      edge: [u, v],
      opposite: [eA.opp, eB.opp],
      triangles: [eA.tri, eB.tri],
      edgeLengthMm: Number(edgeLengthMm.toFixed(4)),
      restAngleRad: 0,
      isCrease: false,
    });
  }

  return hinges;
}

function locatePointInMesh2D(
  panelCoordsMm: readonly number[],
  indices: readonly number[],
  lx: number,
  ly: number,
): { triangleIndex: number; barycentric: [number, number, number] } | null {
  const triCount = Math.floor(indices.length / 3);
  let bestFallbackTri = -1;
  let bestFallbackBary: [number, number, number] = [1 / 3, 1 / 3, 1 / 3];
  let bestDistSq = Number.POSITIVE_INFINITY;

  for (let t = 0; t < triCount; t += 1) {
    const i0 = indices[t * 3];
    const i1 = indices[t * 3 + 1];
    const i2 = indices[t * 3 + 2];
    const ax = panelCoordsMm[i0 * 2];
    const ay = panelCoordsMm[i0 * 2 + 1];
    const bx = panelCoordsMm[i1 * 2];
    const by = panelCoordsMm[i1 * 2 + 1];
    const cx = panelCoordsMm[i2 * 2];
    const cy = panelCoordsMm[i2 * 2 + 1];

    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(det) < 1e-9) continue;
    const w0 = ((by - cy) * (lx - cx) + (cx - bx) * (ly - cy)) / det;
    const w1 = ((cy - ay) * (lx - cx) + (ax - cx) * (ly - cy)) / det;
    const w2 = 1 - w0 - w1;
    if (w0 >= -1e-4 && w1 >= -1e-4 && w2 >= -1e-4) {
      const c0 = Math.max(0, w0);
      const c1 = Math.max(0, w1);
      const c2 = Math.max(0, w2);
      const sum = c0 + c1 + c2 || 1;
      return {
        triangleIndex: t,
        barycentric: [c0 / sum, c1 / sum, c2 / sum],
      };
    }

    // Track nearest triangle centroid / clamped barycentric for boundary seam paths
    const mx = (ax + bx + cx) / 3;
    const my = (ay + by + cy) / 3;
    const d2 = (lx - mx) * (lx - mx) + (ly - my) * (ly - my);
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestFallbackTri = t;
      const c0 = Math.max(0, w0);
      const c1 = Math.max(0, w1);
      const c2 = Math.max(0, w2);
      const sum = c0 + c1 + c2;
      bestFallbackBary = sum > 1e-9 ? [c0 / sum, c1 / sum, c2 / sum] : [1 / 3, 1 / 3, 1 / 3];
    }
  }

  if (bestFallbackTri >= 0) {
    return {
      triangleIndex: bestFallbackTri,
      barycentric: bestFallbackBary,
    };
  }
  return null;
}

/**
 * Samples every compiled path on `panel` by normalized arc-length parameter `s`
 * and binds each sample to its containing 2D CDT triangle via barycentric weights.
 */
export function bindPanelSeamChains(
  panel: CompiledPanel,
  paths: CompiledPath[],
  panelCoordsMm: readonly number[],
  indices: readonly number[],
  targetSpacingMm: number,
): SeamChainBinding[] {
  const chains: SeamChainBinding[] = [];
  for (const path of paths) {
    if (path.panel !== panel.name || path.points.length < 2) continue;
    const metrics = polylineMetrics(path.points);
    if (metrics.length < 1e-3) continue;
    const steps = Math.max(4, Math.ceil(metrics.length / targetSpacingMm));
    const samples: BoundaryPathSample[] = [];

    for (let k = 0; k <= steps; k += 1) {
      const s = k / steps;
      const pt = pointAtDistance(metrics, s * metrics.length);
      const lx = pt.x - panel.x;
      const ly = pt.y - panel.y;
      const located = locatePointInMesh2D(panelCoordsMm, indices, lx, ly);
      if (!located) continue;
      samples.push({
        s: Number(s.toFixed(5)),
        triangleIndex: located.triangleIndex,
        barycentric: [
          Number(located.barycentric[0].toFixed(5)),
          Number(located.barycentric[1].toFixed(5)),
          Number(located.barycentric[2].toFixed(5)),
        ],
        localMm: [Number(lx.toFixed(3)), Number(ly.toFixed(3))],
      });
    }

    chains.push({
      pathName: path.name,
      panelName: panel.name,
      lengthMm: Number(metrics.length.toFixed(3)),
      samples,
    });
  }
  return chains;
}

/**
 * Computes rigorous geometric mesh-quality metrics for `/mesher/quality.json`.
 */
export function evaluateMesh2DQuality(params: {
  panelName: string;
  mesherId: string;
  targetSpacingMm: number;
  panelCoordsMm: readonly number[];
  indices: readonly number[];
  dartSlitCount: number;
  constrainedEdgeCount: number;
  hingeCount: number;
}): PanelMesh2DQuality {
  const { panelCoordsMm, indices } = params;
  const vertexCount = Math.floor(panelCoordsMm.length / 2);
  const triCount = Math.floor(indices.length / 3);
  const allMinAnglesDeg: number[] = [];
  let maxAspect = 1;
  let totalArea = 0;
  let edgeLenSum = 0;
  let edgeLenCount = 0;

  const clamp = (v: number) => Math.max(-1, Math.min(1, v));
  const radToDeg = 180 / Math.PI;

  for (let t = 0; t < triCount; t += 1) {
    const i0 = indices[t * 3];
    const i1 = indices[t * 3 + 1];
    const i2 = indices[t * 3 + 2];
    const ax = panelCoordsMm[i0 * 2];
    const ay = panelCoordsMm[i0 * 2 + 1];
    const bx = panelCoordsMm[i1 * 2];
    const by = panelCoordsMm[i1 * 2 + 1];
    const cx = panelCoordsMm[i2 * 2];
    const cy = panelCoordsMm[i2 * 2 + 1];

    const ab = Math.hypot(bx - ax, by - ay);
    const bc = Math.hypot(cx - bx, cy - by);
    const ca = Math.hypot(ax - cx, ay - cy);
    const area = Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) * 0.5;
    totalArea += area;
    edgeLenSum += ab + bc + ca;
    edgeLenCount += 3;

    if (ab > 1e-9 && bc > 1e-9 && ca > 1e-9) {
      const angA = Math.acos(clamp((ab * ab + ca * ca - bc * bc) / (2 * ab * ca)));
      const angB = Math.acos(clamp((ab * ab + bc * bc - ca * ca) / (2 * ab * bc)));
      const angC = Math.PI - angA - angB;
      allMinAnglesDeg.push(Math.min(angA, angB, angC) * radToDeg);

      const longest = Math.max(ab, bc, ca);
      const semiP = (ab + bc + ca) * 0.5;
      const inRadius = area / Math.max(1e-9, semiP);
      const aspect = longest / Math.max(1e-9, 2 * Math.sqrt(3) * inRadius);
      if (aspect > maxAspect) maxAspect = aspect;
    }
  }

  allMinAnglesDeg.sort((u, v) => u - v);
  const minAngleDeg = allMinAnglesDeg.length > 0 ? allMinAnglesDeg[0] : 0;
  const p05AngleDeg =
    allMinAnglesDeg.length > 0
      ? allMinAnglesDeg[Math.min(allMinAnglesDeg.length - 1, Math.floor(allMinAnglesDeg.length * 0.05))]
      : 0;

  return {
    panelName: params.panelName,
    mesherId: params.mesherId,
    targetSpacingMm: Number(params.targetSpacingMm.toFixed(2)),
    vertexCount,
    triangleCount: triCount,
    minAngleDeg: Number(minAngleDeg.toFixed(2)),
    p05AngleDeg: Number(p05AngleDeg.toFixed(2)),
    maxAspectRatio: Number(maxAspect.toFixed(2)),
    meanEdgeLengthMm: Number((edgeLenCount > 0 ? edgeLenSum / edgeLenCount : 0).toFixed(2)),
    area2dMm2: Number(totalArea.toFixed(1)),
    dartSlitCount: params.dartSlitCount,
    constrainedEdgeCount: params.constrainedEdgeCount,
    hingeCount: params.hingeCount,
  };
}
