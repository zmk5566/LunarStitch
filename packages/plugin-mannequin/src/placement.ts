import {
  boundsOfPointSets,
  type CompiledPanel,
  type LunarIr,
  type PanelMesh3D,
  type Point2D,
  type SimMesh2D,
} from '@lunarstitch/core';
import { enforceMannequinClearance } from './collision.ts';
import { evaluateMannequinSdf } from './sdf.ts';
import { interpolateCanineSlice, sampleCanineRingPoint } from './canine.ts';
import {
  sampleMannequinRingPoint,
  type CanineColliderSlice,
  type CompiledMannequin,
  type MannequinColliderSlice,
} from './parametric.ts';

function sliceAtY(slices: MannequinColliderSlice[], y: number): MannequinColliderSlice {
  if (slices.length === 0) {
    return {
      y,
      rx: 0.16,
      rzFront: 0.12,
      rzBack: 0.12,
      zOffset: 0,
      bustMound: 0,
      bustSpacing: 0.09,
      superExp: 2.2,
    };
  }
  if (y <= slices[0].y) return slices[0];
  const last = slices[slices.length - 1];
  if (y >= last.y) return last;
  for (let i = 0; i < slices.length - 1; i += 1) {
    const a = slices[i];
    const b = slices[i + 1];
    if (y >= a.y && y <= b.y) {
      const t = (y - a.y) / Math.max(1e-6, b.y - a.y);
      return {
        y,
        rx: a.rx + (b.rx - a.rx) * t,
        rzFront: a.rzFront + (b.rzFront - a.rzFront) * t,
        rzBack: a.rzBack + (b.rzBack - a.rzBack) * t,
        zOffset: a.zOffset + (b.zOffset - a.zOffset) * t,
        bustMound: a.bustMound + (b.bustMound - a.bustMound) * t,
        bustSpacing: a.bustSpacing + (b.bustSpacing - a.bustSpacing) * t,
        superExp: a.superExp + (b.superExp - a.superExp) * t,
      };
    }
  }
  return last;
}

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

interface HorizontalInterval {
  x0: number;
  x1: number;
}

/**
 * Intersects horizontal scanline `y` with a closed simple polygon, returning
 * sorted solid x-intervals whose endpoints sit EXACTLY on the smooth contour.
 */
function scanlineIntervals(poly: Point2D[], y: number): HorizontalInterval[] {
  const xs: number[] = [];
  const n = poly.length;
  for (let i = 0; i < n; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) {
      const t = (y - a.y) / (b.y - a.y);
      xs.push(a.x + t * (b.x - a.x));
    }
  }
  xs.sort((u, v) => u - v);
  const intervals: HorizontalInterval[] = [];
  for (let i = 0; i + 1 < xs.length; i += 2) {
    if (xs[i + 1] - xs[i] > 1e-4) {
      intervals.push({ x0: xs[i], x1: xs[i + 1] });
    }
  }
  return intervals;
}

/**
 * Finds the exact vertical intersection `y` in `[yMin, yMax]` where vertical
 * line `X = x` crosses the polygon boundary (used to cleanly fill the curved
 * bottom of a concave neckline or dipped skirt waist with zero diagonal chords).
 */
function verticalBoundaryY(poly: Point2D[], x: number, yLow: number, yHigh: number): number {
  let best = yLow;
  const n = poly.length;
  for (let i = 0; i < n; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    if ((a.x <= x && b.x > x) || (b.x <= x && a.x > x) || Math.abs(a.x - x) < 1e-6) {
      const denom = b.x - a.x;
      if (Math.abs(denom) < 1e-9) continue;
      const t = (x - a.x) / denom;
      if (t < -1e-6 || t > 1 + 1e-6) continue;
      const y = a.y + t * (b.y - a.y);
      if (y >= yLow - 1e-3 && y <= yHigh + 1e-3) {
        best = Math.max(best, Math.min(yHigh, Math.max(yLow, y)));
      }
    }
  }
  return best;
}

/**
 * Builds a boundary-exact, smooth-edged 3D surface mesh for any simple (convex
 * OR concave) 2D pattern panel by stitching exact horizontal scanline strips.
 *
 * When a concave cutout (neckline or dipped skirt waist) splits 1 row into 2,
 * each branch only connects to its exact matching x-interval, while the curved
 * bottom lip of the U-cutout is stitched directly to `verticalBoundaryY(x)` —
 * completely eliminating long diagonal chords that could cut through the body.
 */
function buildScanlinePanelMesh(
  panel: CompiledPanel,
  rows: number,
  colsPerInterval: number,
  mapPoint: (
    u: number,
    v: number,
    pxMm: number,
    pyMm: number,
    rowSpan: { xMin: number; xMax: number; intervalCount: number },
  ) => [number, number, number],
): PanelMesh3D {
  const poly = panel.sewOutline ?? panel.outline;
  const b = boundsOfPointSets([poly]);
  const w = Math.max(1e-3, b.maxX - b.minX);
  const h = Math.max(1e-3, b.maxY - b.minY);

  const eps = Math.min(0.25, h * 0.001);
  const rowYs: number[] = [];
  for (let r = 0; r <= rows; r += 1) {
    const t = r / rows;
    rowYs.push(b.minY + eps + t * (h - eps * 2));
  }
  const rowIntervals = rowYs.map((y) => scanlineIntervals(poly, y));

  const positions: number[] = [];
  const uvs: number[] = [];
  const panelCoordsMm: number[] = [];
  const indices: number[] = [];

  const emitGeneralStrip = (
    lowSpan: { xMin: number; xMax: number; intervalCount: number },
    highSpan: { xMin: number; xMax: number; intervalCount: number },
    cols: number,
    sampleLow: (f: number) => Point2D,
    sampleHigh: (f: number) => Point2D,
  ) => {
    const baseVertex = positions.length / 3;
    for (let c = 0; c <= cols; c += 1) {
      const f = c / cols;
      const pL = sampleLow(f);
      const pH = sampleHigh(f);
      const uL = (pL.x - b.minX) / w;
      const vL = (pL.y - b.minY) / h;
      const uH = (pH.x - b.minX) / w;
      const vH = (pH.y - b.minY) / h;

      const [lx, ly, lz] = mapPoint(uL, vL, pL.x, pL.y, lowSpan);
      positions.push(lx, ly, lz);
      uvs.push(uL, vL);
      panelCoordsMm.push(pL.x - panel.x, pL.y - panel.y);

      const [hx, hy, hz] = mapPoint(uH, vH, pH.x, pH.y, highSpan);
      positions.push(hx, hy, hz);
      uvs.push(uH, vH);
      panelCoordsMm.push(pH.x - panel.x, pH.y - panel.y);
    }

    for (let c = 0; c < cols; c += 1) {
      const a = baseVertex + c * 2;
      const bIdx = a + 1;
      const cIdx = a + 2;
      const d = a + 3;
      indices.push(a, cIdx, d, a, d, bIdx);
    }
  };

  const emitQuadStrip = (
    yLow: number,
    lowInt: HorizontalInterval,
    lowSpan: { xMin: number; xMax: number; intervalCount: number },
    yHigh: number,
    highInt: HorizontalInterval,
    highSpan: { xMin: number; xMax: number; intervalCount: number },
    cols = colsPerInterval,
  ) => {
    emitGeneralStrip(
      lowSpan,
      highSpan,
      cols,
      (f) => ({ x: lowInt.x0 + f * (lowInt.x1 - lowInt.x0), y: yLow }),
      (f) => ({ x: highInt.x0 + f * (highInt.x1 - highInt.x0), y: yHigh }),
    );
  };

  for (let r = 0; r < rows; r += 1) {
    const lows = rowIntervals[r];
    const highs = rowIntervals[r + 1];
    if (lows.length === 0 || highs.length === 0) continue;

    const lowSpan = {
      xMin: lows[0].x0,
      xMax: lows[lows.length - 1].x1,
      intervalCount: lows.length,
    };
    const highSpan = {
      xMin: highs[0].x0,
      xMax: highs[highs.length - 1].x1,
      intervalCount: highs.length,
    };

    if (lows.length === highs.length) {
      for (let k = 0; k < lows.length; k += 1) {
        emitQuadStrip(rowYs[r], lows[k], lowSpan, rowYs[r + 1], highs[k], highSpan);
      }
    } else if (lows.length === 1 && highs.length === 2) {
      // Exact concave U-split (e.g. bodice neckline or dipped skirt waist):
      // 1. Left branch connects strictly under highs[0]
      // 2. Right branch connects strictly under highs[1]
      // 3. Center curved lip between highs[0].x1 and highs[1].x0 connects up to exact verticalBoundaryY(x)
      const low = lows[0];
      const leftCut = Math.max(low.x0 + 1e-3, Math.min(low.x1 - 1e-3, highs[0].x1));
      const rightCut = Math.max(leftCut, Math.min(low.x1 - 1e-3, highs[1].x0));
      emitQuadStrip(rowYs[r], { x0: low.x0, x1: leftCut }, lowSpan, rowYs[r + 1], highs[0], highSpan, 12);
      emitQuadStrip(rowYs[r], { x0: rightCut, x1: low.x1 }, lowSpan, rowYs[r + 1], highs[1], highSpan, 12);
      if (rightCut - leftCut > 1e-2) {
        emitGeneralStrip(
          lowSpan,
          lowSpan,
          12,
          (f) => ({ x: leftCut + f * (rightCut - leftCut), y: rowYs[r] }),
          (f) => {
            const x = leftCut + f * (rightCut - leftCut);
            return { x, y: verticalBoundaryY(poly, x, rowYs[r], rowYs[r + 1]) };
          },
        );
      }
    } else if (lows.length === 2 && highs.length === 1) {
      const high = highs[0];
      const leftCut = Math.max(high.x0 + 1e-3, Math.min(high.x1 - 1e-3, lows[0].x1));
      const rightCut = Math.max(leftCut, Math.min(high.x1 - 1e-3, lows[1].x0));
      emitQuadStrip(rowYs[r], lows[0], lowSpan, rowYs[r + 1], { x0: high.x0, x1: leftCut }, highSpan, 12);
      emitQuadStrip(rowYs[r], lows[1], lowSpan, rowYs[r + 1], { x0: rightCut, x1: high.x1 }, highSpan, 12);
    } else {
      for (const low of lows) {
        for (const high of highs) {
          const ov0 = Math.max(low.x0, high.x0);
          const ov1 = Math.min(low.x1, high.x1);
          if (ov1 - ov0 > 1e-3) {
            emitQuadStrip(rowYs[r], { x0: ov0, x1: ov1 }, lowSpan, rowYs[r + 1], { x0: ov0, x1: ov1 }, highSpan, 10);
          }
        }
      }
    }
  }

  let sx = 0;
  let sy = 0;
  let sz = 0;
  const count = positions.length / 3 || 1;
  for (let i = 0; i < positions.length; i += 3) {
    sx += positions[i];
    sy += positions[i + 1];
    sz += positions[i + 2];
  }

  return {
    panelName: panel.name,
    partName: panel.part,
    materialName: panel.material,
    positions,
    indices,
    uvs,
    panelCoordsMm,
    center: { x: sx / count, y: sy / count, z: sz / count },
    mesherId: 'scanline-fallback',
  };
}

/**
 * Embeds a 2D CDT `SimMesh2D` (from `@lunarstitch/plugin-mesher`) into 3D using
 * the exact same Stage A surface map while preserving physical dart V-slits,
 * isotropic triangle connectivity, and authoritative `panelCoordsMm`.
 */
function embedSimMesh2D(
  panel: CompiledPanel,
  simMesh: SimMesh2D,
  mapPoint: (
    u: number,
    v: number,
    pxMm: number,
    pyMm: number,
    rowSpan: { xMin: number; xMax: number; intervalCount: number },
  ) => [number, number, number],
): PanelMesh3D {
  const poly = panel.sewOutline ?? panel.outline;
  const b = boundsOfPointSets([poly]);
  const w = Math.max(1e-3, b.maxX - b.minX);
  const h = Math.max(1e-3, b.maxY - b.minY);
  const eps = Math.min(0.25, h * 0.001);

  const spanCache = new Map<number, { xMin: number; xMax: number; intervalCount: number }>();
  const rowSpanAtY = (pyMm: number) => {
    const clampedY = Math.max(b.minY + eps, Math.min(b.maxY - eps, pyMm));
    const key = Math.round(clampedY * 4);
    const cached = spanCache.get(key);
    if (cached) return cached;
    const ints = scanlineIntervals(poly, clampedY);
    const span =
      ints.length > 0
        ? {
            xMin: ints[0].x0,
            xMax: ints[ints.length - 1].x1,
            intervalCount: ints.length,
          }
        : { xMin: b.minX, xMax: b.maxX, intervalCount: 1 };
    spanCache.set(key, span);
    return span;
  };

  const vCount = Math.floor(simMesh.panelCoordsMm.length / 2);
  const positions = new Array<number>(vCount * 3);
  const uvs = new Array<number>(vCount * 2);
  let sx = 0;
  let sy = 0;
  let sz = 0;

  for (let i = 0; i < vCount; i += 1) {
    const lx = simMesh.panelCoordsMm[i * 2];
    const ly = simMesh.panelCoordsMm[i * 2 + 1];
    const pxMm = panel.x + lx;
    const pyMm = panel.y + ly;
    const u = Math.max(0, Math.min(1, (pxMm - b.minX) / w));
    const v = Math.max(0, Math.min(1, (pyMm - b.minY) / h));
    const [wx, wy, wz] = mapPoint(u, v, pxMm, pyMm, rowSpanAtY(pyMm));
    positions[i * 3] = wx;
    positions[i * 3 + 1] = wy;
    positions[i * 3 + 2] = wz;
    uvs[i * 2] = u;
    uvs[i * 2 + 1] = v;
    sx += wx;
    sy += wy;
    sz += wz;
  }

  const denom = vCount || 1;
  return {
    panelName: panel.name,
    partName: panel.part,
    materialName: panel.material,
    positions,
    indices: [...simMesh.indices],
    uvs,
    panelCoordsMm: [...simMesh.panelCoordsMm],
    center: { x: sx / denom, y: sy / denom, z: sz / denom },
    mesherId: simMesh.mesherId,
    dartSlits: simMesh.dartSlits,
  };
}

function sampleOffsetMannequinPoint(
  slice: MannequinColliderSlice,
  theta: number,
  outM: number,
): [number, number, number] {
  const surface = sampleMannequinRingPoint(slice, theta);
  const dTheta = 0.02;
  const pPrev = sampleMannequinRingPoint(slice, theta - dTheta);
  const pNext = sampleMannequinRingPoint(slice, theta + dTheta);
  const tx = pNext.x - pPrev.x;
  const tz = pNext.z - pPrev.z;
  const nLen = Math.hypot(tx, tz) || 1;
  let nx = -tz / nLen;
  let nz = tx / nLen;
  if (nx * surface.x + nz * (surface.z - slice.zOffset) < 0) {
    nx = -nx;
    nz = -nz;
  }
  return [surface.x + nx * outM, surface.y, surface.z + nz * outM];
}

/**
 * Computes the physical half-circumference (meters) of the front (isBack=false)
 * or back (isBack=true) half of a mannequin slice at the given radial offset.
 */
function halfSlicePerimeterM(
  slice: MannequinColliderSlice,
  isBack: boolean,
  offsetM: number,
): number {
  const centerTheta = isBack ? Math.PI : 0;
  const steps = 12;
  let total = 0;
  let prev = sampleOffsetMannequinPoint(slice, centerTheta - Math.PI / 2, offsetM);
  for (let i = 1; i <= steps; i += 1) {
    const theta = centerTheta - Math.PI / 2 + (i / steps) * Math.PI;
    const cur = sampleOffsetMannequinPoint(slice, theta, offsetM);
    total += Math.hypot(cur[0] - prev[0], cur[2] - prev[2]);
    prev = cur;
  }
  return Math.max(0.08, total);
}

/**
 * Estimates total horizontal dart cutout width (mm) intersecting horizontal row `pyMm`
 * on a panel so un-stitched 2D dart width does not count as false excess ease.
 */
function panelDartWidthAtY(
  ir: LunarIr,
  panelName: string,
  pyMm: number,
): number {
  const darts = Object.values(
    (ir.extensions.apparel?.darts as
      | Record<string, { panel: string; base: Point2D; apex: Point2D; widthMm: number }>
      | undefined) ?? {},
  );
  let total = 0;
  for (const d of darts) {
    if (d.panel !== panelName) continue;
    const y0 = d.base.y;
    const y1 = d.apex.y;
    const lo = Math.min(y0, y1);
    const hi = Math.max(y0, y1);
    if (pyMm < lo || pyMm > hi) continue;
    const span = Math.max(1e-3, Math.abs(y1 - y0));
    const tFromApex = Math.max(0, Math.min(1, Math.abs(pyMm - y1) / span));
    total += d.widthMm * tFromApex;
  }
  return total;
}

/**
 * Locates the exact containing (or nearest clamped) triangle & barycentric weights
 * for a 2D host-local coordinate `(hxMm, hyMm)` in `hostMesh.panelCoordsMm`.
 */
export function findClosestHostBarycentric2D(
  hostMesh: PanelMesh3D,
  hxMm: number,
  hyMm: number,
): { tri: number; bary: [number, number, number] } {
  const coords = hostMesh.panelCoordsMm;
  const indices = hostMesh.indices;
  const triCount = Math.floor(indices.length / 3);
  let bestTri = 0;
  let bestW0 = 1 / 3;
  let bestW1 = 1 / 3;
  let bestW2 = 1 / 3;
  let bestDistSq = Number.POSITIVE_INFINITY;

  for (let t = 0; t < triCount; t += 1) {
    const i0 = indices[t * 3];
    const i1 = indices[t * 3 + 1];
    const i2 = indices[t * 3 + 2];
    const x0 = coords[i0 * 2];
    const y0 = coords[i0 * 2 + 1];
    const x1 = coords[i1 * 2];
    const y1 = coords[i1 * 2 + 1];
    const x2 = coords[i2 * 2];
    const y2 = coords[i2 * 2 + 1];

    const v0x = x1 - x0;
    const v0y = y1 - y0;
    const v1x = x2 - x0;
    const v1y = y2 - y0;
    const v2x = hxMm - x0;
    const v2y = hyMm - y0;
    const d00 = v0x * v0x + v0y * v0y;
    const d01 = v0x * v1x + v0y * v1y;
    const d11 = v1x * v1x + v1y * v1y;
    const denom = d00 * d11 - d01 * d01;
    if (Math.abs(denom) < 1e-10) continue;

    const d20 = v2x * v0x + v2y * v0y;
    const d21 = v2x * v1x + v2y * v1y;
    const b1 = (d11 * d20 - d01 * d21) / denom;
    const b2 = (d00 * d21 - d01 * d20) / denom;
    const b0 = 1 - b1 - b2;

    if (b0 >= -1e-4 && b1 >= -1e-4 && b2 >= -1e-4) {
      const c0 = Math.max(0, b0);
      const c1 = Math.max(0, b1);
      const c2 = Math.max(0, b2);
      const s = c0 + c1 + c2 || 1;
      return { tri: t, bary: [c0 / s, c1 / s, c2 / s] };
    }

    const c0 = Math.max(0, b0);
    const c1 = Math.max(0, b1);
    const c2 = Math.max(0, b2);
    const s = c0 + c1 + c2 || 1;
    const nb0 = c0 / s;
    const nb1 = c1 / s;
    const nb2 = c2 / s;
    const px = nb0 * x0 + nb1 * x1 + nb2 * x2;
    const py = nb0 * y0 + nb1 * y1 + nb2 * y2;
    const d2 = (hxMm - px) * (hxMm - px) + (hyMm - py) * (hyMm - py);
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestTri = t;
      bestW0 = nb0;
      bestW1 = nb1;
      bestW2 = nb2;
    }
  }
  return { tri: bestTri, bary: [bestW0, bestW1, bestW2] };
}

/**
 * Projects a surface-mounted patch panel (`attach_to = <host_panel>`) barycentrically onto
 * the host panel's already-wrapped 3D mesh, offsetting cleanly along the host's true outward
 * unit normal (`+clearanceM` for `outer`, `-clearanceM` for `inner`) -> 0.00 mm Stage A misalignment!
 */
export function buildSurfaceAttachedPanelMesh(
  patchPanel: CompiledPanel,
  hostMesh: PanelMesh3D,
  simMesh: SimMesh2D | null,
  getOutwardHint: (cx: number, cy: number, cz: number) => [number, number, number],
): PanelMesh3D {
  const att = patchPanel.surfaceAttachment!;
  const patchBounds = boundsOfPointSets([patchPanel.sewOutline ?? patchPanel.outline]);
  const pCx = (patchBounds.minX + patchBounds.maxX) * 0.5;
  const pCy = (patchBounds.minY + patchBounds.maxY) * 0.5;
  const rotRad = ((att.rotationDeg ?? 0) * Math.PI) / 180;
  const cosR = Math.cos(rotRad);
  const sinR = Math.sin(rotRad);
  const sideSign = att.side === 'inner' ? -1 : 1;
  const clearanceM = att.clearanceMm * 0.001;

  // Compute smooth area-weighted per-vertex outward unit normals on `hostMesh`
  const hPos = hostMesh.positions;
  const hIdx = hostMesh.indices;
  const hVCount = Math.floor(hPos.length / 3);
  const hNorm = new Float64Array(hVCount * 3);
  for (let t = 0; t + 2 < hIdx.length; t += 3) {
    const i0 = hIdx[t];
    const i1 = hIdx[t + 1];
    const i2 = hIdx[t + 2];
    const a0 = i0 * 3;
    const a1 = i1 * 3;
    const a2 = i2 * 3;
    const e1x = hPos[a1] - hPos[a0];
    const e1y = hPos[a1 + 1] - hPos[a0 + 1];
    const e1z = hPos[a1 + 2] - hPos[a0 + 2];
    const e2x = hPos[a2] - hPos[a0];
    const e2y = hPos[a2 + 1] - hPos[a0 + 1];
    const e2z = hPos[a2 + 2] - hPos[a0 + 2];
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const cx = (hPos[a0] + hPos[a1] + hPos[a2]) / 3;
    const cy = (hPos[a0 + 1] + hPos[a1 + 1] + hPos[a2 + 1]) / 3;
    const cz = (hPos[a0 + 2] + hPos[a1 + 2] + hPos[a2 + 2]) / 3;
    const [hx, hy, hz] = getOutwardHint(cx, cy, cz);
    if (nx * hx + ny * hy + nz * hz < 0) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    hNorm[a0] += nx;
    hNorm[a0 + 1] += ny;
    hNorm[a0 + 2] += nz;
    hNorm[a1] += nx;
    hNorm[a1 + 1] += ny;
    hNorm[a1 + 2] += nz;
    hNorm[a2] += nx;
    hNorm[a2 + 1] += ny;
    hNorm[a2 + 2] += nz;
  }
  for (let v = 0; v < hVCount; v += 1) {
    const v3 = v * 3;
    const len = Math.hypot(hNorm[v3], hNorm[v3 + 1], hNorm[v3 + 2]);
    if (len > 1e-10) {
      hNorm[v3] /= len;
      hNorm[v3 + 1] /= len;
      hNorm[v3 + 2] /= len;
    } else {
      const [hx, hy, hz] = getOutwardHint(hPos[v3], hPos[v3 + 1], hPos[v3 + 2]);
      const hl = Math.hypot(hx, hy, hz) || 1;
      hNorm[v3] = hx / hl;
      hNorm[v3 + 1] = hy / hl;
      hNorm[v3 + 2] = hz / hl;
    }
  }

  const mapPoint = (
    _u: number,
    _v: number,
    pxMm: number,
    pyMm: number,
  ): [number, number, number] => {
    const dx = pxMm - pCx;
    const dy = pyMm - pCy;
    const hxLocal = att.xMm + dx * cosR - dy * sinR;
    const hyLocal = att.yMm + dx * sinR + dy * cosR;
    const { tri, bary } = findClosestHostBarycentric2D(hostMesh, hxLocal, hyLocal);
    const i0 = hIdx[tri * 3] * 3;
    const i1 = hIdx[tri * 3 + 1] * 3;
    const i2 = hIdx[tri * 3 + 2] * 3;
    const [w0, w1, w2] = bary;

    const bx = w0 * hPos[i0] + w1 * hPos[i1] + w2 * hPos[i2];
    const by = w0 * hPos[i0 + 1] + w1 * hPos[i1 + 1] + w2 * hPos[i2 + 1];
    const bz = w0 * hPos[i0 + 2] + w1 * hPos[i1 + 2] + w2 * hPos[i2 + 2];

    let nx = w0 * hNorm[i0] + w1 * hNorm[i1] + w2 * hNorm[i2];
    let ny = w0 * hNorm[i0 + 1] + w1 * hNorm[i1 + 1] + w2 * hNorm[i2 + 1];
    let nz = w0 * hNorm[i0 + 2] + w1 * hNorm[i1 + 2] + w2 * hNorm[i2 + 2];
    const nLen = Math.hypot(nx, ny, nz) || 1;
    nx = (nx / nLen) * sideSign;
    ny = (ny / nLen) * sideSign;
    nz = (nz / nLen) * sideSign;

    return [bx + nx * clearanceM, by + ny * clearanceM, bz + nz * clearanceM];
  };

  return simMesh && simMesh.indices.length > 0
    ? embedSimMesh2D(patchPanel, simMesh, mapPoint)
    : buildScanlinePanelMesh(patchPanel, 18, 16, mapPoint);
}

/**
 * Generates collision-free, boundary-exact static 3D preview meshes for every
 * panel in the compiled IR.
 */
export function buildScenePanelMeshes(
  ir: LunarIr,
  mannequins: Record<string, CompiledMannequin>,
  simMeshes?: Record<string, SimMesh2D> | null,
): PanelMesh3D[] {
  const defaultMannequin = Object.values(mannequins)[0] ?? null;
  const panels = Object.values(ir.panels);
  if (panels.length === 0) return [];
  const allBounds = boundsOfPointSets(panels.map((p) => p.outline));
  const sheetCenterX = (allBounds.minX + allBounds.maxX) / 2;
  const sheetCenterY = (allBounds.minY + allBounds.maxY) / 2;

  const meshByPanel = new Map<string, PanelMesh3D>();
  const buildPrimaryPanelMesh = (panel: CompiledPanel): PanelMesh3D => {
    const simMesh = simMeshes?.[panel.name] ?? null;
    const buildMesh = (
      rows: number,
      cols: number,
      mapPoint: (
        u: number,
        v: number,
        pxMm: number,
        pyMm: number,
        rowSpan: { xMin: number; xMax: number; intervalCount: number },
      ) => [number, number, number],
    ): PanelMesh3D =>
      simMesh && simMesh.indices.length > 0
        ? embedSimMesh2D(panel, simMesh, mapPoint)
        : buildScanlinePanelMesh(panel, rows, cols, mapPoint);

    const bp = panel.bodyPlacement;
    const mannequin = bp?.mannequin ? mannequins[bp.mannequin] ?? defaultMannequin : defaultMannequin;

    if (bp && mannequin) {
      const layerOrder = bp.layerOrder ?? 0;
      const offsetM =
        layerOrder > 0
          ? Math.max(bp.offsetMm * 0.001, 0.012 + layerOrder * 0.014)
          : bp.offsetMm * 0.001;
      const minClearanceM = Math.max(0.006, offsetM * 0.55);
      const poly = panel.sewOutline ?? panel.outline;
      const b = boundsOfPointSets([poly]);
      const panelCenterX = (b.minX + b.maxX) / 2;
      const panelHalfW = Math.max(1e-3, (b.maxX - b.minX) / 2);
      const heightM = (b.maxY - b.minY) * 0.001;
      const widthM = (b.maxX - b.minX) * 0.001;

      const slices = mannequin.colliderProxy.slices;
      const yWaist = mannequin.landmarks.cf_waist.position.y;
      const yShoulder = mannequin.landmarks.shoulder_l.position.y;
      const yNeckBase = mannequin.landmarks.cf_neck.position.y;
      const yHip = mannequin.landmarks.cf_hip.position.y;
      const neckSlice = sliceAtY(slices, yNeckBase);
      const neckHalfWidth = neckSlice.rx;

      const isBack = bp.zone.includes('back');
      const isSkirt = bp.zone.includes('skirt');
      const isSleeve = bp.zone.includes('sleeve');
      const isWaistband = bp.zone === 'waistband' || panel.shape === 'waistband';
      const isPocket = bp.zone.startsWith('pocket') || panel.shape === 'pocket_bag';
      const isTrouser =
        bp.zone.includes('trouser') ||
        bp.zone.includes('pant') ||
        panel.shape === 'trouser_front' ||
        panel.shape === 'trouser_back';

      // Dedicated quadruped canine garment placement (`dog_back`, `dog_collar`, `dog_belly_strap`, `dog_chest_strap`)
      if (
        mannequin.species === 'canine' &&
        mannequin.colliderProxy.canineSlices &&
        mannequin.colliderProxy.canineSlices.length > 0
      ) {
        const cSlices = mannequin.colliderProxy.canineSlices;
        const zTailBase = mannequin.landmarks.tail_base?.position.z ?? cSlices[0].z + 0.03;
        const zWithers = mannequin.landmarks.withers?.position.z ?? cSlices[cSlices.length - 1].z - 0.03;
        const zChest = mannequin.landmarks.cf_bust?.position.z ?? (zTailBase + zWithers) * 0.55;
        const backSpanM = Math.max(0.15, zWithers - zTailBase);
        const neckCap = mannequin.colliderProxy.canineCapsules?.[0];

        const sampleCanineOffset = (
          slice: CanineColliderSlice,
          theta: number,
          offM: number,
        ): [number, number, number] => {
          const p = sampleCanineRingPoint(slice, theta);
          const eps = 0.015;
          const pA = sampleCanineRingPoint(slice, theta - eps);
          const pB = sampleCanineRingPoint(slice, theta + eps);
          const tx = pB.x - pA.x;
          const ty = pB.y - pA.y;
          // Outward perpendicular in XY cross-section
          let nx = ty;
          let ny = -tx;
          if (nx * p.x + ny * (p.y - slice.yCenter) < 0) {
            nx = -nx;
            ny = -ny;
          }
          const len = Math.hypot(nx, ny) || 1;
          return [p.x + (nx / len) * offM, p.y + (ny / len) * offM, slice.z];
        };

        // Maps physical arc length `sM` from top spine (theta = 0) down either flank (`dir = ±1`)
        const thetaForCanineArc = (
          slice: CanineColliderSlice,
          arcM: number,
          dir: 1 | -1,
          offM: number,
        ): number => {
          const target = Math.max(0, arcM);
          if (target < 1e-6) return 0;
          const steps = 28;
          const maxAngle = Math.PI * 0.94;
          let acc = 0;
          let prev = sampleCanineOffset(slice, 0, offM);
          for (let i = 1; i <= steps; i += 1) {
            const th = dir * (i / steps) * maxAngle;
            const cur = sampleCanineOffset(slice, th, offM);
            const seg = Math.hypot(cur[0] - prev[0], cur[1] - prev[1]);
            if (acc + seg >= target) {
              const frac = (target - acc) / Math.max(1e-8, seg);
              const prevTh = dir * ((i - 1) / steps) * maxAngle;
              return prevTh + (th - prevTh) * frac;
            }
            acc += seg;
            prev = cur;
          }
          return dir * maxAngle;
        };

        // Advances `theta` in the `+` direction (left flank -> belly bottom PI -> right flank 2*PI - th)
        // by exact isometric arc length `arcM` along `slice` at radial offset `offM`.
        const thetaAdvanceCanineArc = (
          slice: CanineColliderSlice,
          startTheta: number,
          arcM: number,
          offM: number,
        ): number => {
          const target = Math.max(0, arcM);
          if (target < 1e-6) return startTheta;
          const steps = 64;
          const maxDelta = Math.PI * 1.65;
          let acc = 0;
          let prev = sampleCanineOffset(slice, startTheta, offM);
          for (let i = 1; i <= steps; i += 1) {
            const th = startTheta + (i / steps) * maxDelta;
            const cur = sampleCanineOffset(slice, th, offM);
            const seg = Math.hypot(cur[0] - prev[0], cur[1] - prev[1]);
            if (acc + seg >= target) {
              const frac = (target - acc) / Math.max(1e-8, seg);
              const prevTh = startTheta + ((i - 1) / steps) * maxDelta;
              return prevTh + (th - prevTh) * frac;
            }
            acc += seg;
            prev = cur;
          }
          return startTheta + maxDelta;
        };

        const coatPanel = Object.values(ir.panels).find((p) => p.shape === 'dog_coat_back');
        const coatBounds = coatPanel ? boundsOfPointSets([coatPanel.sewOutline ?? coatPanel.outline]) : null;
        const panelSewBounds = boundsOfPointSets([panel.sewOutline ?? panel.outline]);
        const coatMinY = coatBounds ? coatBounds.minY : 0;
        const coatMeta = (coatPanel?.metadata ?? {}) as Record<string, number | undefined>;
        const coatBodyHeightMm =
          coatMeta.bodyHeight ?? (coatBounds ? coatBounds.maxY - coatBounds.minY : backSpanM * 1000);
        const coatNeckTopY = coatMinY + coatBodyHeightMm;
        const coatCenterX = coatBounds ? (coatBounds.minX + coatBounds.maxX) * 0.5 : 0;
        const coatHeightM = coatBodyHeightMm * 0.001;
        const coatHalfWM = coatBounds ? (coatBounds.maxX - coatBounds.minX) * 0.0005 : 0.178;
        const coatOffM = (coatPanel?.bodyPlacement?.offsetMm ?? 10) * 0.001;
        const coatStrapCenterY = coatMeta.strapCenterY ?? coatHeightM * 560;
        const hasCoatFrontWrap = (coatMeta.frontWrapLen ?? 0) > 10;
        const coatShoulderYAbs = coatMinY + (coatMeta.shoulderY ?? coatBodyHeightMm - 18);
        // Coat front cradles cleanly around the neck-withers junction outside the wooden neck column
        // so the neckline & turn-down collar lay 1.00x isometrically with zero V-groove compression!
        const zBackFront = zWithers - 0.008;
        const zBackRear = zBackFront - coatHeightM;
        const zBellyExact = zBackRear + (coatStrapCenterY - coatMinY) * 0.001;
        const zSafeMax = zWithers - 0.006;
        const zSafeMin = cSlices[0].z + 0.018;
        const zBrisketApex = cSlices[cSlices.length - 1].z;
        const withersYRef = mannequin.landmarks.withers?.position.y ?? 0.395;

        const mapTorsoOnly = (
          pxCoatMm: number,
          pyCoatMm: number,
          extraOffM = 0,
        ): [number, number, number] => {
          const z = zBackRear + (pyCoatMm - coatMinY) * 0.001;
          const clampedZ = Math.max(zSafeMin, Math.min(zSafeMax, z));
          const sl = interpolateCanineSlice(cSlices, clampedZ);
          const dxMm = pxCoatMm - coatCenterX;
          const dir: 1 | -1 = dxMm <= 0 ? 1 : -1;
          const effOff = coatOffM + extraOffM;
          const theta = thetaForCanineArc(sl, Math.abs(dxMm) * 0.001, dir, effOff);
          const [wx, wy] = sampleCanineOffset(sl, theta, effOff);
          return [wx, wy, z];
        };

        // Helper: march exact isometric arc length `sM` along horizontal brisket ellipse `[dir*rx*cos(a), z0+rz*sin(a)]`
        const marchFrontWrapEllipse = (
          dir: 1 | -1,
          rx: number,
          z0: number,
          rz: number,
          sM: number,
        ): { x: number; z: number; angle: number } => {
          const segs = 56;
          const maxAng = Math.PI;
          let acc = 0;
          let prevX = dir * rx;
          let prevZ = z0;
          for (let i = 1; i <= segs; i += 1) {
            const a = (i / segs) * maxAng;
            const cx = dir * rx * Math.cos(a);
            const cz = z0 + rz * Math.sin(a);
            const seg = Math.hypot(cx - prevX, cz - prevZ);
            if (acc + seg >= sM) {
              const f = (sM - acc) / Math.max(1e-8, seg);
              const prevA = ((i - 1) / segs) * maxAng;
              return {
                x: prevX + (cx - prevX) * f,
                z: prevZ + (cz - prevZ) * f,
                angle: prevA + (a - prevA) * f,
              };
            }
            acc += seg;
            prevX = cx;
            prevZ = cz;
          }
          // Continue smoothly backward along the opposite shoulder flank if arc length exceeds half-ellipse!
          const extra = Math.max(0, sM - acc);
          return { x: prevX, z: prevZ - extra, angle: maxAng };
        };

        const mapCoatBackPoint = (
          pxCoatMm: number,
          pyCoatMm: number,
          extraOffM = 0,
        ): [number, number, number] => {
          if (!hasCoatFrontWrap || pyCoatMm <= coatShoulderYAbs) {
            return mapTorsoOnly(pxCoatMm, pyCoatMm, extraOffM);
          }
          // Integrated Barbour front chest wrap lobes: sweep isometrically forward from the shoulders
          // around the Shiba's front neck & sternum, with left lobe overlapping cleanly +4.5mm over right!
          const dxMm = pxCoatMm - coatCenterX;
          const dir: 1 | -1 = dxMm <= 0 ? 1 : -1;
          const base = mapTorsoOnly(pxCoatMm, coatShoulderYAbs, extraOffM);
          const rx = Math.max(0.044, Math.abs(base[0]));
          const yBase = base[1];
          const z0 = base[2];
          // Match the Shiba's real throat-to-brisket slope snugly (242mm lower brisket -> 229mm throat hollow)
          const yNorm = Math.max(0, Math.min(1, (yBase - (withersYRef - 0.13)) / 0.08));
          const zFrontPeak = zBrisketApex + coatOffM - 0.004 - yNorm * 0.014;
          const rz = Math.max(0.032, zFrontPeak - z0);
          const fwdM = (pyCoatMm - coatShoulderYAbs) * 0.001;
          const res = marchFrontWrapEllipse(dir, rx, z0, rz, fwdM);
          // Smoothly lift left front chest lobe (+3.5mm) outside right lobe at center-front overlap!
          const overlapT = Math.max(0, Math.min(1, (res.angle - Math.PI * 0.25) / (Math.PI * 0.25)));
          const layerLift = dir > 0 ? overlapT * 0.0035 : 0;
          const nxOut = dir * Math.cos(res.angle);
          const nzOut = Math.sin(res.angle);
          const nLen = Math.hypot(nxOut, nzOut) || 1;
          // Seat front chest strap squarely across the upper white brisket (never floating up in front of the neck!)
          const chestDropY = -0.014 * Math.sin(Math.min(res.angle, Math.PI * 0.5));
          return [
            res.x + (nxOut / nLen) * layerLift,
            yBase + chestDropY,
            res.z + (nzOut / nLen) * layerLift,
          ];
        };

        if (bp.zone === 'dog_collar') {
          // Tailored Savile-Row / Barbour turned-down shawl collar anchored point-by-point onto
          // `coat_body.neck` (0.00mm seam gap!) and mapped 1.00x isometrically along concentric
          // neck-outward rays onto `coat_body`'s upper back & shoulders with a smooth soft roll
          // (ZERO sharp tent peak, ZERO bowstring tension, ZERO sawtooth folding!).
          const collarMeta = (panel.metadata ?? {}) as Record<string, number | undefined>;
          const collarHalfNeckMm = (collarMeta.neckSpan ?? (panelSewBounds.maxX - panelSewBounds.minX) * 0.8) * 0.5;
          const collarOuterFlareMm = collarMeta.outerFlare ?? 28;
          const coatHalfNeckMm = (coatMeta.neckWidth ?? 160) * 0.5;
          const coatNeckDropMm = coatMeta.neckDrop ?? 34;

          // Normalize `coat_body.neck` left -> right so `uFrac` in [0, 1] maps 1:1 to `collar.neck_seam`!
          const coatNeckEdgeRaw = coatPanel?.namedEdges?.neck ?? [];
          const coatNeckEdge =
            coatNeckEdgeRaw.length >= 2 &&
            coatNeckEdgeRaw[0].x > coatNeckEdgeRaw[coatNeckEdgeRaw.length - 1].x
              ? [...coatNeckEdgeRaw].reverse()
              : coatNeckEdgeRaw;
          const samplePolylineAt = (
            pts: readonly Point2D[],
            uFrac: number,
          ): { x: number; y: number } => {
            const idxF = Math.max(0, Math.min(1, uFrac)) * (pts.length - 1);
            const i0 = Math.floor(idxF);
            const i1 = Math.min(pts.length - 1, i0 + 1);
            const t = idxF - i0;
            return {
              x: pts[i0].x + (pts[i1].x - pts[i0].x) * t,
              y: pts[i0].y + (pts[i1].y - pts[i0].y) * t,
            };
          };
          const sampleCoatNeckAt = (uFrac: number): { x: number; y: number; nx: number; ny: number } => {
            const uClamped = Math.max(0, Math.min(1, uFrac));
            if (coatNeckEdge.length >= 2) {
              const p = samplePolylineAt(coatNeckEdge, uClamped);
              const eps = 0.025;
              const pPrev = samplePolylineAt(coatNeckEdge, Math.max(0, uClamped - eps));
              const pNext = samplePolylineAt(coatNeckEdge, Math.min(1, uClamped + eps));
              const tx = pNext.x - pPrev.x;
              const ty = pNext.y - pPrev.y;
              const tl = Math.hypot(tx, ty) || 1;
              // Since `coatNeckEdge` runs left -> right (`tx > 0`), `(ty/tl, -tx/tl)` points into `coat_body` (`-Y` & radially outward!)
              return { x: p.x, y: p.y, nx: ty / tl, ny: -tx / tl };
            }
            const sN = uClamped * 2 - 1;
            return {
              x: coatCenterX + sN * coatHalfNeckMm,
              y: coatNeckTopY - 4 * uClamped * (1 - uClamped) * coatNeckDropMm,
              nx: 0,
              ny: -1,
            };
          };

          // Normalize `collar.neck_seam` and `collar.outer_edge` left -> right so any 2D point
          // `(pxMm, pyMm)` inverts cleanly onto the bijective concentric ruled patch `(u, v)`!
          const neckRaw = panel.namedEdges?.neck_seam ?? [];
          const outerRaw = panel.namedEdges?.outer_edge ?? panel.namedEdges?.top ?? [];
          const collarNeckLR =
            neckRaw.length >= 2 && neckRaw[0].x > neckRaw[neckRaw.length - 1].x
              ? [...neckRaw].reverse()
              : neckRaw;
          const collarOuterLR =
            outerRaw.length >= 2 && outerRaw[0].x > outerRaw[outerRaw.length - 1].x
              ? [...outerRaw].reverse()
              : outerRaw;

          // Pre-sample 33 ruling rays from `neck_seam(u)` to `outer_edge(u)` for exact (u, v) inversion
          const nRays = 32;
          const rayNeck: Point2D[] = [];
          const rayOuter: Point2D[] = [];
          for (let k = 0; k <= nRays; k += 1) {
            const uf = k / nRays;
            rayNeck.push(
              collarNeckLR.length >= 2
                ? samplePolylineAt(collarNeckLR, uf)
                : { x: panelCenterX + (uf * 2 - 1) * collarHalfNeckMm, y: panelSewBounds.minY },
            );
            rayOuter.push(
              collarOuterLR.length >= 2
                ? samplePolylineAt(collarOuterLR, uf)
                : {
                    x: panelCenterX + (uf * 2 - 1) * (collarHalfNeckMm + collarOuterFlareMm),
                    y: panelSewBounds.maxY,
                  },
            );
          }

          const invertCollarUV = (pxMm: number, pyMm: number): { u: number; v: number; sMm: number } => {
            let bestU = 0.5;
            let bestV = 0;
            let bestDistSq = Number.POSITIVE_INFINITY;
            // Search coarse rays then refine smoothly with golden-section / parabolic interpolation
            let bestK = 0;
            for (let k = 0; k <= nRays; k += 1) {
              const ax = rayNeck[k].x;
              const ay = rayNeck[k].y;
              const bx = rayOuter[k].x;
              const by = rayOuter[k].y;
              const dx = bx - ax;
              const dy = by - ay;
              const lenSq = Math.max(1e-6, dx * dx + dy * dy);
              const t = Math.max(0, Math.min(1, ((pxMm - ax) * dx + (pyMm - ay) * dy) / lenSq));
              const qx = ax + dx * t;
              const qy = ay + dy * t;
              const dSq = (pxMm - qx) * (pxMm - qx) + (pyMm - qy) * (pyMm - qy);
              if (dSq < bestDistSq) {
                bestDistSq = dSq;
                bestK = k;
                bestU = k / nRays;
                bestV = t;
              }
            }
            // Sub-ray linear refinement over [bestK-1, bestK+1] for C1-smooth (u, v)
            const uLo = Math.max(0, (bestK - 1) / nRays);
            const uHi = Math.min(1, (bestK + 1) / nRays);
            for (let s = 0; s <= 12; s += 1) {
              const uf = uLo + ((uHi - uLo) * s) / 12;
              const pN =
                collarNeckLR.length >= 2
                  ? samplePolylineAt(collarNeckLR, uf)
                  : { x: panelCenterX + (uf * 2 - 1) * collarHalfNeckMm, y: panelSewBounds.minY };
              const pO =
                collarOuterLR.length >= 2
                  ? samplePolylineAt(collarOuterLR, uf)
                  : {
                      x: panelCenterX + (uf * 2 - 1) * (collarHalfNeckMm + collarOuterFlareMm),
                      y: panelSewBounds.maxY,
                    };
              const dx = pO.x - pN.x;
              const dy = pO.y - pN.y;
              const lenSq = Math.max(1e-6, dx * dx + dy * dy);
              const t = Math.max(0, Math.min(1, ((pxMm - pN.x) * dx + (pyMm - pN.y) * dy) / lenSq));
              const qx = pN.x + dx * t;
              const qy = pN.y + dy * t;
              const dSq = (pxMm - qx) * (pxMm - qx) + (pyMm - qy) * (pyMm - qy);
              if (dSq < bestDistSq) {
                bestDistSq = dSq;
                bestU = uf;
                bestV = t;
              }
            }
            const pN =
              collarNeckLR.length >= 2
                ? samplePolylineAt(collarNeckLR, bestU)
                : { x: panelCenterX + (bestU * 2 - 1) * collarHalfNeckMm, y: panelSewBounds.minY };
            return {
              u: bestU,
              v: bestV,
              sMm: Math.hypot(pxMm - pN.x, pyMm - pN.y),
            };
          };

          // Compute exact radial flare blend matching the 2D collar's `outerFlare` vs `coat_body.neck` normal
          const flareRatio = Math.max(0, Math.min(1, collarOuterFlareMm / Math.max(20, 32)));

          const raw = buildMesh(22, 34, (_u, _v, pxMm, pyMm) => {
            const { u: uCol, v: vCol, sMm } = invertCollarUV(pxMm, pyMm);
            const neckAnchor = sampleCoatNeckAt(uCol);
            // Blend direction between perpendicular outward normal of `coat_body.neck` and straight-back `(0, -1)`
            // so the 3D turned-down leaf matches the 2D concentric collar arc length 1.00x isometrically!
            const rawDx = neckAnchor.nx * flareRatio;
            const rawDy = neckAnchor.ny * flareRatio + -1 * (1 - flareRatio);
            const dirLen = Math.hypot(rawDx, rawDy) || 1;
            const dirX = rawDx / dirLen;
            const dirY = rawDy / dirLen;

            // Gentle C1 soft-roll lift from `0mm` at `neck_seam` (`v=0`) to `+5.5mm` over the coat back
            // (smooth ~18° roll with ZERO sharp tent spike so the collar settles flat & lush!)
            const rollT = Math.max(0, Math.min(1, vCol / 0.35));
            const rollSmooth = rollT * rollT * (3 - 2 * rollT);
            const leafOffM = rollSmooth * 0.0058 - Math.max(0, vCol - 0.35) * 0.0014;

            // Exact arc-length projection onto `coat_body`'s curved back surface:
            // reduce planar march slightly during the initial soft roll so total 3D hypotenuse === `sMm`!
            const rollLiftM = leafOffM;
            const planarMm = Math.sqrt(Math.max(0, sMm * sMm - (rollLiftM * 1000) * (rollLiftM * 1000)));
            const coatTargetX = neckAnchor.x + dirX * planarMm;
            const coatTargetY = neckAnchor.y + dirY * planarMm;
            return mapCoatBackPoint(coatTargetX, coatTargetY, leafOffM);
          });

          // Project seam edge at `coat_body`'s exact clearance (0.00mm match with `coat_body.neck` even when `layer_order = 1`!)
          // and loft collar leaf smoothly +4.5mm further outside BOTH the neck capsule & `coat_body`!
          const coatMinClearanceM = Math.max(0.006, coatOffM * 0.55);
          const baseCleared = enforceMannequinClearance(mannequin, raw, coatMinClearanceM);
          const leafCleared = enforceMannequinClearance(mannequin, raw, coatMinClearanceM + 0.0045);
          const mergedPos = [...baseCleared.positions];
          const coords = baseCleared.panelCoordsMm;
          for (let vi = 0; vi * 2 + 1 < coords.length; vi += 1) {
            const px = panel.x + coords[vi * 2];
            const py = panel.y + coords[vi * 2 + 1];
            const { v: vL } = invertCollarUV(px, py);
            const blend = Math.max(0, Math.min(1, vL / 0.28));
            const smooth = blend * blend * (3 - 2 * blend);
            const i3 = vi * 3;
            mergedPos[i3] = baseCleared.positions[i3] + (leafCleared.positions[i3] - baseCleared.positions[i3]) * smooth;
            mergedPos[i3 + 1] = baseCleared.positions[i3 + 1] + (leafCleared.positions[i3 + 1] - baseCleared.positions[i3 + 1]) * smooth;
            mergedPos[i3 + 2] = baseCleared.positions[i3 + 2] + (leafCleared.positions[i3 + 2] - baseCleared.positions[i3 + 2]) * smooth;
          }
          return { ...baseCleared, positions: mergedPos };
        }

        if (bp.zone === 'dog_neck_cord' || bp.zone === 'dog_bandana_square') {
          // Exact cylindrical collar frame around the Shiba Inu's sculpted wooden neck (`canineCapsules[0]`)
          // so the neck cord wraps cleanly 360° around the lower neck and the diagonal-folded square bandana
          // hangs smoothly straight down the cream-white front brisket with zero leg or torso interference!
          const nStart = neckCap?.start ?? { x: 0, y: 0.345, z: zWithers - 0.01 };
          const nEnd = neckCap?.end ?? { x: 0, y: 0.443, z: zWithers + 0.036 };
          const nStartR = neckCap?.startRadius ?? 0.051;
          const nEndR = neckCap?.endRadius ?? 0.044;
          const tCollar = 0.20; // natural collar-base saddle right above withers (zero gravity slide in Live!)
          const cxN = nStart.x + (nEnd.x - nStart.x) * tCollar;
          const cyN = nStart.y + (nEnd.y - nStart.y) * tCollar;
          const czN = nStart.z + (nEnd.z - nStart.z) * tCollar;
          const rCol = nStartR + (nEndR - nStartR) * tCollar;
          const rCord = rCol + 0.0026; // exact snug equilibrium circumference matching neck collider with 0 drift!

          let ux = nEnd.x - nStart.x;
          let uy = nEnd.y - nStart.y;
          let uz = nEnd.z - nStart.z;
          const uLen = Math.hypot(ux, uy, uz) || 1;
          ux /= uLen;
          uy /= uLen;
          uz /= uLen;
          // Lateral axis eSide = (+1, 0, 0), forward throat axis eFwd = eSide x u = (0, -uz, +uy)
          let fx = 0;
          let fy = -uz;
          let fz = uy;
          const fLen = Math.hypot(fx, fy, fz) || 1;
          fx /= fLen;
          fy /= fLen;
          fz /= fLen;

          // Locate `neck_cord` panel in IR to share exact `attachStart`, `attachLen`, `cordWidth` 1:1
          const cordPanel =
            bp.zone === 'dog_neck_cord'
              ? panel
              : Object.values(ir.panels).find(
                  (p) => p.shape === 'dog_neck_cord' || p.bodyPlacement?.zone === 'dog_neck_cord',
                );
          const cordMeta = (cordPanel?.metadata ?? {}) as Record<string, number | undefined>;
          const cordSew = cordPanel ? boundsOfPointSets([cordPanel.sewOutline ?? cordPanel.outline]) : panelSewBounds;
          const cordMinX = cordSew.minX;
          const cordMinY = cordSew.minY;
          const cordW = cordMeta.cordWidth ?? Math.max(12, cordSew.maxY - cordSew.minY);
          const attachStartMm = cordMeta.attachStart ?? 64;
          const attachLenMm = cordMeta.attachLen ?? 215;
          const attachMidMm = attachStartMm + attachLenMm * 0.5;
          const fullCircMm = Math.PI * 2 * rCord * 1000;

          const mapNeckCordLocal = (localXMm: number, localYMm: number, extraRadialM = 0): [number, number, number] => {
            // `angle = 0` is dead front of throat (+eFwd); `-` wraps Shiba's right (-X) to nape; `+` wraps left (+X) to nape
            const dxFromFrontMm = localXMm - attachMidMm;
            const angle = (dxFromFrontMm * 0.001) / rCord;
            // Keep both left and right neck arcs 100% symmetric; only step the tiny free tail past the clasp outward!
            const overlapStartMm = attachMidMm + fullCircMm * 0.485;
            const overlapBlend = Math.max(0, Math.min(1, (localXMm - overlapStartMm) / 18));
            const r = rCord + extraRadialM + overlapBlend * 0.0026;
            const axialM = (localYMm - cordW * 0.5) * 0.001;
            const ca = Math.cos(angle);
            const sa = Math.sin(angle);
            return [
              cxN + sa * r + ux * axialM,
              cyN + ca * fy * r + uy * axialM,
              czN + ca * fz * r + uz * axialM,
            ];
          };

          if (bp.zone === 'dog_neck_cord') {
            const raw = buildMesh(36, 6, (_u, _v, pxMm, pyMm) =>
              mapNeckCordLocal(pxMm - cordMinX, pyMm - cordMinY, 0),
            );
            return enforceMannequinClearance(mannequin, raw, minClearanceM);
          }

          // `dog_bandana_square`: real L x L square folded cleanly 180° along diagonal `(0, L) -> (L, 0)`!
          // Front/outer ply (`px + py < L`) rides +2.0mm outside inner ply (`px + py > L`) with 0.0mm fold seam!
          const sqSize = Math.max(80, panelSewBounds.maxX - panelSewBounds.minX);
          const diagLenMm = sqSize * Math.SQRT2;
          const zBrisketFront = cSlices[cSlices.length - 1].z;
          const raw = buildMesh(12, 12, (_u, _v, pxMm, pyMm) => {
            const lx = pxMm - panelSewBounds.minX;
            const ly = pyMm - panelSewBounds.minY;
            // Along diagonal fold `(0, L) -> (L, 0)` in [0, diagLenMm]
            const sFoldMm = (lx + (sqSize - ly)) / Math.SQRT2;
            const uFold = Math.max(0, Math.min(1, sFoldMm / diagLenMm));
            // Signed perpendicular drop from diagonal: > 0 outer ply (tip at 0,0), < 0 inner ply (tip at L,L)
            const dSignedMm = (sqSize - lx - ly) / Math.SQRT2;
            const isOuter = dSignedMm >= 0;
            const dropMm = Math.abs(dSignedMm);
            const dropM = dropMm * 0.001;
            const maxDropAtU = Math.min(sFoldMm, Math.max(0, diagLenMm - sFoldMm));
            const edgeTaper =
              maxDropAtU > 1e-3 ? Math.sin(Math.min(1, dropMm / maxDropAtU) * Math.PI) : 0;

            // Exact anchor on bottom rim of `neck_cord.bandana_attach` (0.00mm seam gap!)
            const cordXMm = attachStartMm + uFold * attachLenMm;
            const pFold = mapNeckCordLocal(cordXMm, 0, 0);
            const angle = ((cordXMm - attachMidMm) * 0.001) / rCord;
            const sa = Math.sin(angle);
            const ca = Math.cos(angle);
            const frontWeight = Math.max(0, ca);

            // Hang gracefully down across the Shiba's convex cream-white front brisket
            const y = pFold[1] - dropM * 0.94;
            // Smoothly follow the convex chest bulge forward at mid-drop, then drape softly downward
            const dropFrac = Math.min(1, dropM / Math.max(0.05, (sqSize / Math.SQRT2) * 0.001));
            const chestBulgeZ = Math.max(0, zBrisketFront + 0.011 - pFold[2]) * Math.sin(dropFrac * Math.PI * 0.72) * frontWeight;
            const sideFlareX = sa * dropM * 0.14;
            // Plush 2-ply pillow separation on outer ply (0mm at fold, +0.6mm at sewn edges, +2.0mm in center!)
            const plyLiftM = isOuter ? (dropM > 0.0005 ? 0.0006 + 0.0014 * edgeTaper : 0) : 0;
            const outNx = sa;
            const outNz = ca;
            const outL = Math.hypot(outNx, outNz) || 1;

            return [
              pFold[0] + sideFlareX + (outNx / outL) * plyLiftM,
              y,
              pFold[2] + chestBulgeZ + (outNz / outL) * plyLiftM,
            ];
          });
          return enforceMannequinClearance(mannequin, raw, minClearanceM);
        }

        if (bp.zone === 'dog_belly_strap') {
          // Isometric under-belly girth strap anchored at 0.0mm on `coat_body.strap_left`,
          // marching exact 2D arc length around the lower ribcage and stepping +4mm cleanly OUTSIDE
          // `coat_body`'s right flank to meet `belly_clasp` with ZERO slack and ZERO droop!
          const sewMidY = (panelSewBounds.minY + panelSewBounds.maxY) * 0.5;
          const raw = buildMesh(14, 34, (_u, _v, pxMm, pyMm) => {
            const z = zBellyExact + (pyMm - sewMidY) * 0.001;
            const clampedZ = Math.max(zSafeMin, Math.min(zSafeMax, z));
            const sl = interpolateCanineSlice(cSlices, clampedZ);
            const coatFlankTh = thetaForCanineArc(sl, coatHalfWM, 1, coatOffM);
            const arcM = Math.max(0, (pxMm - panelSewBounds.minX) * 0.001);
            const sweepTh = thetaAdvanceCanineArc(sl, coatFlankTh, arcM, coatOffM);
            // Smoothly step outside `coat_body` on the right-flank clasp overlap zone
            const rightFlankEdgeTh = Math.PI * 2 - coatFlankTh;
            const overlapBlend = Math.max(0, Math.min(1, (sweepTh - (rightFlankEdgeTh - 0.22)) / 0.22));
            const bellyOff = coatOffM + overlapBlend * 0.0045;
            const [wx, wy] = sampleCanineOffset(sl, sweepTh, bellyOff);
            return [wx, wy, z];
          });
          return enforceMannequinClearance(mannequin, raw, minClearanceM);
        }

        if (bp.zone === 'dog_chest_strap') {
          // Zero-twist horizontal brisket chest strap sewn cleanly at 0.0mm to `coat_body.chest_left` (vertical in 3D!),
          // arcing snugly across the Shiba's slim front sternum and laying flat +4.0mm OUTSIDE
          // `coat_body`'s solid right front shoulder onto `chest_clasp`!
          const chestTabY = coatMeta.chestTabY ?? (coatHeightM * 1000 - 16);
          const chestTabW = coatMeta.chestTabHeight ?? 26;
          const frontHalfMm = (coatMeta.frontShoulderWidth ?? coatHalfWM * 1800) * 0.5;
          const zBrisketPeak = cSlices[cSlices.length - 1].z + 0.0038;
          // Exact sew-outline `left` edge vertical span matches `chestTabW` 1:1!
          const leftEdgePts = panel.namedEdges?.left;
          const yEdgeMin =
            leftEdgePts && leftEdgePts.length >= 2
              ? Math.min(leftEdgePts[0].y, leftEdgePts[leftEdgePts.length - 1].y)
              : panelSewBounds.minY;
          const yEdgeMax =
            leftEdgePts && leftEdgePts.length >= 2
              ? Math.max(leftEdgePts[0].y, leftEdgePts[leftEdgePts.length - 1].y)
              : panelSewBounds.maxY;

          // Helper: sample exact point along horizontal half-ellipse brisket bridge at height `y`
          const sampleBrisketArc = (
            rx: number,
            zFront: number,
            rz: number,
            sM: number,
          ): { x: number; z: number; overflowM: number } => {
            const segs = 36;
            let acc = 0;
            let prevX = rx;
            let prevZ = zFront;
            for (let i = 1; i <= segs; i += 1) {
              const a = (i / segs) * Math.PI;
              const cx = rx * Math.cos(a);
              const cz = zFront + rz * Math.sin(a);
              const seg = Math.hypot(cx - prevX, cz - prevZ);
              if (acc + seg >= sM) {
                const f = (sM - acc) / Math.max(1e-8, seg);
                return { x: prevX + (cx - prevX) * f, z: prevZ + (cz - prevZ) * f, overflowM: 0 };
              }
              acc += seg;
              prevX = cx;
              prevZ = cz;
            }
            return { x: -rx, z: zFront, overflowM: Math.max(0, sM - acc) };
          };

          const raw = buildMesh(12, 26, (_u, _v, pxMm, pyMm) => {
            // vFrac: 0 (bottom of left edge -> pFrontTopL) .. 1 (top of left edge -> pChestTopL), 1:1 with `chest_left`!
            const vFrac = (pyMm - yEdgeMin) / Math.max(1, yEdgeMax - yEdgeMin);
            const dxCoatL = -frontHalfMm + vFrac * chestTabW;
            const pLeft = mapCoatBackPoint(coatCenterX + dxCoatL, coatMinY + chestTabY, 0);
            const rx = Math.max(0.044, pLeft[0]);
            const zFront = pLeft[2];
            const rz = Math.max(0.036, zBrisketPeak - zFront);
            const sM = Math.max(0, (pxMm - panelSewBounds.minX) * 0.001);
            const res = sampleBrisketArc(rx, zFront, rz, sM);
            if (res.overflowM <= 1e-6) {
              return [res.x, pLeft[1], res.z];
            }
            // Smoothly wrap overlap tab flat onto outer surface of `coat_body`'s right front shoulder!
            const ovPt = mapCoatBackPoint(
              coatCenterX - dxCoatL,
              coatMinY + chestTabY - res.overflowM * 1000,
              0.0045,
            );
            return ovPt;
          });
          return enforceMannequinClearance(mannequin, raw, minClearanceM);
        }

        // Default canine zone (`dog_back`): draped saddle coat mapped isometrically by true cross-section arc length!
        const raw = buildMesh(48, 36, (_u, _v, pxMm, pyMm) => mapCoatBackPoint(pxMm, pyMm, 0));
        return enforceMannequinClearance(mannequin, raw, minClearanceM);
      }

      if (isSleeve) {
        const isLeft = bp.side === 'left' || bp.zone.includes('left');
        const sign = isLeft ? 1 : -1;
        const arm = mannequin.colliderProxy.arms?.find((a) => a.side === (isLeft ? 'left' : 'right'));
        const shoulder = isLeft ? mannequin.landmarks.shoulder_l.position : mannequin.landmarks.shoulder_r.position;
        const armStart = arm
          ? arm.start
          : { x: shoulder.x - sign * 0.008, y: shoulder.y - 0.032, z: shoulder.z };
        const armEnd = arm
          ? arm.end
          : { x: armStart.x + sign * 0.13, y: armStart.y - 0.41, z: armStart.z + 0.024 };
        const rStart = arm ? arm.startRadius : 0.045;
        const rEnd = arm ? arm.endRadius : 0.032;

        const bax = armEnd.x - armStart.x;
        const bay = armEnd.y - armStart.y;
        const baz = armEnd.z - armStart.z;
        const armLen = Math.hypot(bax, bay, baz) || 0.42;
        const ax = bax / armLen;
        const ay = bay / armLen;
        const az = baz / armLen;

        // Orthonormal cylinder frame around the arm axis:
        // eFront points toward +Z (chest front), eTop points upward-outward over the deltoid shoulder cap!
        const fDot = az;
        const fx0 = -fDot * ax;
        const fy0 = -fDot * ay;
        const fz0 = 1 - fDot * az;
        const fLen = Math.hypot(fx0, fy0, fz0) || 1;
        const eFx = fx0 / fLen;
        const eFy = fy0 / fLen;
        const eFz = fz0 / fLen;

        let eTx = eFy * az - eFz * ay;
        let eTy = eFz * ax - eFx * az;
        let eTz = eFx * ay - eFy * ax;
        if (eTy < 0) {
          eTx = -eTx;
          eTy = -eTy;
          eTz = -eTz;
        }
        const tLen = Math.hypot(eTx, eTy, eTz) || 1;
        eTx /= tLen;
        eTy /= tLen;
        eTz /= tLen;

        const meta = (panel.metadata ?? {}) as Record<string, number | undefined>;
        const capHeightMm = meta.capHeight ?? Math.min(panel.height * 0.42, 138);
        const yCrownMm = b.maxY;
        const yBicepMm = yCrownMm - capHeightMm;
        const cuffHalfM = ((meta.cuffWidth ?? panel.width * 0.78) * 0.5) * 0.001;
        const bicepHalfM = panelHalfW * 0.001;

        const raw = buildMesh(36, 24, (_u, v, pxMm, pyMm) => {
          const dxMm = pxMm - panelCenterX;
          // Axial coordinate along the arm: crown (pyMm = yCrownMm) sits right at shoulder acromion (s = -0.024m),
          // bicep line sits at s = capHeight - 0.024m, cuff descends cleanly down the arm!
          const sCrown = -0.022;
          const sAlong = sCrown + (yCrownMm - pyMm) * 0.001;
          const tArm = Math.max(0, Math.min(1, sAlong / armLen));
          const armR = rStart + (rEnd - rStart) * tArm;

          // Match sleeve circumference along shaft (tapers smoothly from bicep to cuff)
          const shaftFrac = Math.max(0, Math.min(1, (pyMm - b.minY) / Math.max(1, yBicepMm - b.minY)));
          const localHalfCircM = cuffHalfM + (bicepHalfM - cuffHalfM) * shaftFrac;
          const sleeveR = Math.max(armR + offsetM, localHalfCircM / Math.PI);

          // Wrap circumferentially around the arm cylinder:
          // phi = 0 -> top of shoulder (+eTop); phi = +PI/2 -> front (+eFront); phi = -PI/2 -> back (-eFront);
          // phi = +-PI -> underarm pit (-eTop) where underarm_left & underarm_right meet!
          // On Left arm (+X): 2D +dx (cap_right) faces +Z front -> meets front_bodice.armhole_right!
          // On Right arm (-X): 2D -dx (cap_left) faces +Z front -> meets front_bodice.armhole_left!
          const xFrac = Math.max(-1, Math.min(1, dxMm / Math.max(1e-3, panelHalfW)));
          const phi = sign * xFrac * Math.PI * 0.96;

          const cosP = Math.cos(phi);
          const sinP = Math.sin(phi);
          // Slight inward tuck at sleeve crown so cap edge hugs the bodice armhole cleanly
          const capT = Math.max(0, Math.min(1, (pyMm - yBicepMm) / Math.max(1, capHeightMm)));
          const crownSlideM = -0.014 * smoothstep(capT) * Math.max(0, cosP);

          const cx = armStart.x + ax * (sAlong + crownSlideM);
          const cy = armStart.y + ay * (sAlong + crownSlideM);
          const cz = armStart.z + az * (sAlong + crownSlideM);
          return [
            cx + (eTx * cosP + eFx * sinP) * sleeveR,
            cy + (eTy * cosP + eFy * sinP) * sleeveR,
            cz + (eTz * cosP + eFz * sinP) * sleeveR,
          ];
        });
        return enforceMannequinClearance(mannequin, raw, minClearanceM);
      }

      if (isWaistband) {
        // 360° anatomical waistband centered at Center Front (u=0.5 -> theta=0) with ends meeting at CB (theta=+-PI)
        const yBottom = yWaist - 0.014;
        const raw = buildMesh(10, 48, (_u, _v, pxMm, pyMm) => {
          const uBand = Math.max(0, Math.min(1, (pxMm - b.minX) / Math.max(1e-3, b.maxX - b.minX)));
          const theta = (uBand - 0.5) * Math.PI * 2;
          const y = yBottom + (pyMm - b.minY) * 0.001;
          const slice = sliceAtY(slices, Math.max(yHip, Math.min(yShoulder, y)));
          const bodyCircM =
            halfSlicePerimeterM(slice, false, offsetM) + halfSlicePerimeterM(slice, true, offsetM);
          const extraRadialM =
            widthM > bodyCircM ? Math.min(0.03, (widthM - bodyCircM) / (Math.PI * 2)) : 0;
          const [wx, _sy, wz] = sampleOffsetMannequinPoint(slice, theta, offsetM + extraRadialM);
          return [wx, y, wz];
        });
        return enforceMannequinClearance(mannequin, raw, minClearanceM);
      }

      if (isPocket) {
        // Patch / hip pocket nested cleanly outside the front or back trouser hip shell
        const pocketIsBack = bp.zone.includes('back');
        const pocketIsLeft = bp.side === 'left' || bp.zone.includes('left');
        const sign = pocketIsLeft ? 1 : -1;
        const pocketTopY = yWaist - 0.078;
        const pocketCenterTheta = pocketIsBack
          ? Math.PI - sign * 0.88
          : sign * 0.92;
        const pocketOffM = Math.max(offsetM + 0.008, 0.022);
        const raw = buildMesh(18, 16, (_u, _v, pxMm, pyMm) => {
          const y = pocketTopY - (b.maxY - pyMm) * 0.001;
          const slice = sliceAtY(slices, Math.max(slices[0]?.y ?? yHip - 0.07, y));
          const halfArcM = halfSlicePerimeterM(slice, pocketIsBack, pocketOffM);
          const dxM = (pxMm - panelCenterX) * 0.001;
          const dTheta = (dxM / Math.max(0.18, halfArcM)) * Math.PI;
          const theta = pocketCenterTheta + (pocketIsBack ? -dTheta : dTheta);
          const [wx, _sy, wz] = sampleOffsetMannequinPoint(slice, theta, pocketOffM);
          return [wx, y, wz];
        });
        return enforceMannequinClearance(mannequin, raw, minClearanceM);
      }

      if (isTrouser) {
        // Smooth C1-continuous bifurcated trouser wrap:
        // - Uses exact named edge boundaries (`outseam` vs `inseam`/`crotch`) to compute transverse `s in [0,1]`
        //   so sloped front/back waistlines NEVER collapse scanline spans at the waist corners!
        // - Above crotch: pelvis quadrant (front/back × left/right) matching waistband at ~0-10mm gap
        // - Below crotch: elliptical leg semi-cylinder sharing exact common `rX` at inseam/outseam (0mm gap!)
        //   while blooming each panel's full wide-leg ease into `rZ` and keeping >=7mm clearance from x=0!
        const meta = (panel.metadata ?? {}) as Record<string, unknown>;
        const trouserIsBack = isBack || panel.shape === 'trouser_back';
        const trouserIsLeft =
          bp.side === 'left' ||
          bp.zone.includes('left') ||
          meta.side === 'left' ||
          (!bp.zone.includes('right') && meta.side !== 'right');
        const sign = trouserIsLeft ? 1 : -1;
        const inOnLeft =
          typeof meta.inOnLeft === 'boolean'
            ? meta.inOnLeft
            : (!trouserIsBack && trouserIsLeft) || (trouserIsBack && !trouserIsLeft);

        const yWaistTop = yWaist - 0.014;
        const yCrotchMan = mannequin.landmarks.cf_crotch?.position.y ?? (yHip - 0.072);
        const yKneeMan =
          (trouserIsLeft
            ? mannequin.landmarks.knee_l?.position.y
            : mannequin.landmarks.knee_r?.position.y) ?? (yCrotchMan - 0.34);
        const yAnkleMan =
          (trouserIsLeft
            ? mannequin.landmarks.ankle_l?.position.y
            : mannequin.landmarks.ankle_r?.position.y) ?? 0.092;

        const sideCaps = (mannequin.colliderProxy.legs ?? []).filter(
          (c) => c.side === (trouserIsLeft ? 'left' : 'right'),
        );
        const fallbackHipX = sliceAtY(slices, yHip).rx * 0.535;
        const sampleLegAxis = (y: number): { cx: number; cz: number; r: number } => {
          if (sideCaps.length > 0) {
            for (const cap of sideCaps) {
              if (y <= cap.start.y && y >= cap.end.y) {
                const t = Math.max(
                  0,
                  Math.min(1, (cap.start.y - y) / Math.max(1e-4, cap.start.y - cap.end.y)),
                );
                return {
                  cx: cap.start.x + (cap.end.x - cap.start.x) * t,
                  cz: cap.start.z + (cap.end.z - cap.start.z) * t,
                  r: cap.startRadius + (cap.endRadius - cap.startRadius) * t,
                };
              }
            }
            const first = sideCaps[0];
            if (y > first.start.y) {
              return { cx: first.start.x, cz: first.start.z, r: first.startRadius };
            }
            const last = sideCaps[sideCaps.length - 1];
            return { cx: last.end.x, cz: last.end.z, r: last.endRadius };
          }
          const frac = Math.max(0, Math.min(1, (yCrotchMan - y) / Math.max(0.2, yCrotchMan - yAnkleMan)));
          return {
            cx: sign * (fallbackHipX * (1 - frac * 0.04)),
            cz: -0.012,
            r: 0.078 - frac * 0.041,
          };
        };

        const inseamMm =
          typeof meta.inseamMm === 'number' ? meta.inseamMm : panel.height * 0.72;
        const riseMm =
          typeof meta.riseMm === 'number' ? meta.riseMm : panel.height - inseamMm;
        const waistOutYAbsMm =
          b.minY + (typeof meta.waistOutYLocalMm === 'number' ? meta.waistOutYLocalMm : inseamMm + riseMm);

        // Extract exact monotone inner (inseam + crotch) and outer (outseam) edge polylines
        // so `xIn(pyMm)` and `xOut(pyMm)` stay 100% smooth right up to the curved/sloped waist corners!
        const sampleEdgeXAtY = (pts: readonly Point2D[] | undefined, targetY: number, fallbackX: number): number => {
          if (!pts || pts.length < 2) return fallbackX;
          let minPt = pts[0];
          let maxPt = pts[0];
          for (let i = 0; i < pts.length; i += 1) {
            if (pts[i].y < minPt.y) minPt = pts[i];
            if (pts[i].y > maxPt.y) maxPt = pts[i];
          }
          if (targetY <= minPt.y) return minPt.x;
          if (targetY >= maxPt.y) return maxPt.x;
          for (let i = 0; i < pts.length - 1; i += 1) {
            const a = pts[i];
            const bPt = pts[i + 1];
            if ((a.y <= targetY && bPt.y >= targetY) || (bPt.y <= targetY && a.y >= targetY)) {
              const dy = bPt.y - a.y;
              if (Math.abs(dy) < 1e-6) return (a.x + bPt.x) * 0.5;
              const t = (targetY - a.y) / dy;
              return a.x + (bPt.x - a.x) * t;
            }
          }
          return fallbackX;
        };

        const outseamPts = panel.namedEdges?.outseam;
        const inseamPts = panel.namedEdges?.inseam;
        const waistPts = panel.namedEdges?.waist;
        const crotchPts = panel.namedEdges?.crotch ?? panel.namedEdges?.crotch_front ?? panel.namedEdges?.crotch_back;
        const crotchJoinYAbsMm =
          b.minY + (typeof meta.crotchTipYLocalMm === 'number' ? meta.crotchTipYLocalMm : inseamMm);

        // Sample the actual 2D waist curve Y at transverse `s in [0,1]` so front waist dip & back waist rise
        // align flush to the waistband bottom (`yWaistTop`) with zero horizontal hairline slit!
        let waistInYAbsMm = waistOutYAbsMm;
        if (waistPts && waistPts.length >= 2) {
          const p0 = waistPts[0];
          const pN = waistPts[waistPts.length - 1];
          const xOutTop = sampleEdgeXAtY(outseamPts, waistOutYAbsMm, inOnLeft ? b.maxX : b.minX);
          waistInYAbsMm = Math.abs(p0.x - xOutTop) > Math.abs(pN.x - xOutTop) ? p0.y : pN.y;
        }

        const raw = buildMesh(56, 26, (_u, _v, pxMm, pyMm, rowSpan) => {
          const xOut = sampleEdgeXAtY(outseamPts, pyMm, inOnLeft ? rowSpan.xMax : rowSpan.xMin);
          const xIn =
            pyMm <= crotchJoinYAbsMm
              ? sampleEdgeXAtY(inseamPts, pyMm, inOnLeft ? rowSpan.xMin : rowSpan.xMax)
              : sampleEdgeXAtY(crotchPts, pyMm, inOnLeft ? rowSpan.xMin : rowSpan.xMax);
          const spanSigned = xOut - xIn;
          const spanAbs = Math.max(1e-3, Math.abs(spanSigned));
          // Normalized transverse coord: s = 0 at inner edge (crotch / inseam), s = 1 at outer outseam
          const s = Math.max(0, Math.min(1, (pxMm - xIn) / (spanSigned || 1e-3)));
          const rowWM = spanAbs * 0.001;
          // Smoothly align sloped waist corners to `yWaistTop` near the waist without disturbing lower leg length
          const localTopYAbsMm = waistInYAbsMm + (waistOutYAbsMm - waistInYAbsMm) * s;
          const waistAlignShiftMm =
            (waistOutYAbsMm - localTopYAbsMm) *
            smoothstep((pyMm - crotchJoinYAbsMm) / Math.max(40, waistOutYAbsMm - crotchJoinYAbsMm));
          const y = yWaistTop - (waistOutYAbsMm - (pyMm + waistAlignShiftMm)) * 0.001;

          // 1. Upper pelvis quadrant wrap (above crotch -> matches waistband 0..PI/2 cleanly!)
          const pelvisSlice = sliceAtY(slices, Math.max(slices[0]?.y ?? yCrotchMan, Math.min(yWaist + 0.04, y)));
          const hipSlice = sliceAtY(slices, yHip);
          const quadArcM = halfSlicePerimeterM(pelvisSlice, trouserIsBack, offsetM) * 0.5;
          // Fade pelvis ease to 0 near waist so trouser waist meets waistband at identical radius,
          // and keep pelvis ease modest so wide crotch forks drape smoothly down instead of ballooning sideways!
          const waistFade = 1 - smoothstep((y - (yHip + 0.06)) / Math.max(0.08, yWaistTop - (yHip + 0.06)));
          const pelvisEaseM =
            (rowWM > quadArcM * 1.02
              ? Math.min(0.022, ((rowWM - quadArcM * 1.02) / (Math.PI * 0.5)) * 0.42)
              : 0) * waistFade;
          const thetaPelvis = trouserIsBack
            ? Math.PI - sign * s * (Math.PI / 2)
            : sign * s * (Math.PI / 2);
          const [wxPelvis, _py, wzPelvis] = sampleOffsetMannequinPoint(
            pelvisSlice,
            thetaPelvis,
            offsetM + pelvisEaseM,
          );

          // 2. Lower bifurcated leg semi-ellipse wrap (below crotch):
          //    Span from inner crotch clearance (`innerX = 8mm`) seamlessly out to the plumb hip outseam
          //    (`outerX ≈ hipSlice.rx + offsetM + 14mm`) so wide-leg trousers hang straight down from the hip
          //    with ZERO hip-to-thigh inward step or horizontal shelf crease!
          const leg = sampleLegAxis(y);
          const kneeFrac = Math.max(0, Math.min(1, (yCrotchMan - y) / Math.max(0.15, yCrotchMan - yKneeMan)));
          const innerX = Math.max(0.008, Math.abs(leg.cx) - (leg.r + offsetM + 0.022));
          const minOuterForLeg = Math.abs(leg.cx) + leg.r + offsetM + 0.014;
          const plumbHipOuterX = hipSlice.rx + offsetM + 0.015 + kneeFrac * 0.004;
          const outerX = Math.max(minOuterForLeg, plumbHipOuterX);
          const legMidX = sign * (innerX + outerX) * 0.5;
          const rX = (outerX - innerX) * 0.5;
          const rZ = Math.max(
            leg.r + offsetM + 0.014,
            Math.min(0.155, (2 * rowWM) / Math.PI - rX),
          );
          const alpha = (1 - s) * Math.PI; // s=0 (inseam) -> PI, s=0.5 (crease) -> PI/2, s=1 (outseam) -> 0
          const wxLeg = legMidX + sign * rX * Math.cos(alpha);
          const wzLeg = leg.cz + (trouserIsBack ? -1 : 1) * rZ * Math.sin(alpha);

          // 3. Smooth C1 blend from bifurcated leg cylinder below crotch into pelvis quadrant above crotch,
          //    centered on the garment's ACTUAL drafted crotch height (`yCrotchCloth`) so relaxed/dropped rises
          //    drape softly below the body crotch with ZERO upward tension or tight crotch wedgie!
          const yCrotchCloth = Math.min(
            yCrotchMan - 0.008,
            yWaistTop - (waistOutYAbsMm - crotchJoinYAbsMm) * 0.001,
          );
          const baseBlend = smoothstep((y - (yCrotchCloth - 0.015)) / 0.112);
          const forkZeroMask =
            pyMm <= crotchJoinYAbsMm + 6
              ? smoothstep(s / 0.22) * smoothstep((pyMm - (crotchJoinYAbsMm - 16)) / 22)
              : 1;
          const blend = baseBlend * forkZeroMask;
          const crotchTipPin =
            (1 - smoothstep(s / 0.14)) *
            Math.exp(-Math.pow((y - (yCrotchCloth - 0.004)) / 0.030, 2));
          const wxRaw = wxLeg * (1 - blend) + wxPelvis * blend;
          const wx = wxRaw * (1 - crotchTipPin * 0.85);
          const wz = wzLeg * (1 - blend) + wzPelvis * blend;
          return [wx, y, wz];
        });

        return enforceMannequinClearance(mannequin, raw, minClearanceM);
      }

      const centerTheta = isBack ? Math.PI : 0;

      if (isSkirt) {
        const yBottom = yWaist - heightM;
        const maxSideRad = Math.PI / 2;
        const meta = (panel.metadata ?? {}) as Record<string, number | undefined>;
        const halfWaistMm = (meta.waistWidth ?? panel.width * 0.62) / 2;
        const halfHipMm = (meta.hipWidth ?? Math.max(halfWaistMm * 2.48, panel.width * 0.82)) / 2;
        const hipV = Math.max(0.15, Math.min(0.85, 1 - 195 / Math.max(250, panel.height)));
        const raw = buildMesh(44, 24, (_u, v, pxMm, pyMm) => {
          const y = yBottom + v * heightM;
          const slice = sliceAtY(slices, Math.max(yHip - 0.14, y));
          // Smooth monotone skirt half-width across hem -> hip -> waist (immune to curved hem/waist smile dips!)
          const smoothHalfW =
            v <= hipV
              ? panelHalfW + (halfHipMm - panelHalfW) * smoothstep(v / hipV)
              : halfHipMm + (halfWaistMm - halfHipMm) * smoothstep((v - hipV) / (1 - hipV));
          const dartIntakeMm = panelDartWidthAtY(ir, panel.name, pyMm);
          const panelArcM = Math.max(0.05, (smoothHalfW * 2 - dartIntakeMm) * 0.001);
          const bodyHalfCircM = halfSlicePerimeterM(slice, isBack, offsetM);
          const coverage = panelArcM / bodyHalfCircM;
          const effectiveHalfRad =
            coverage < 0.97 ? maxSideRad * Math.max(0.35, coverage) : maxSideRad;
          const extraEaseRadialM =
            coverage > 1.03
              ? Math.min(0.085, ((panelArcM - bodyHalfCircM * 1.03) / Math.PI) * 0.72)
              : 0;

          const normX = Math.max(-1, Math.min(1, (pxMm - panelCenterX) / Math.max(1e-3, smoothHalfW)));
          const flareRatio = Math.max(0, (smoothHalfW - halfWaistMm) * 0.001);
          const skirtFlare = Math.max(0, (1 - v) * 0.045 + flareRatio * 0.35 + extraEaseRadialM);
          // Turning the back panel 180° around Y: centerTheta + normX * effectiveHalfRad maps
          // back.left (normX = -1) -> +X (meeting front.right!) and back.right -> -X (meeting front.left!)
          const theta = centerTheta + normX * effectiveHalfRad;
          const [wx, _sy, wz] = sampleOffsetMannequinPoint(slice, theta, offsetM + skirtFlare);
          return [wx, y, wz];
        });
        return enforceMannequinClearance(mannequin, raw, minClearanceM);
      }

      // Bodice wrap with a SINGLE C1-continuous surface map (ZERO if/else discontinuity
      // at `absDxMm === halfNeckMm`, eliminating neck-side edge stretching):
      //   phi(x, y) = (PI / 2) * approachTop(x, y) * collarLat(x)
      // - At Center Front / Back (absDxMm = 0): collarLat = 0 -> phi = 0 (stays on chest/back wall)
      // - Along curved neckline (0 -> halfNeckMm): phi glides smoothly 0 -> PI/2 around circular collar
      // - Along entire sloped shoulder seam (halfNeckMm -> halfShoulderMm, distBelowShoulder = 0):
      //   collarLat = 1 & approachTop = 1 -> phi = PI/2 everywhere, meeting flush at shoulderRidgeZ!
      const meta = (panel.metadata ?? {}) as Record<string, unknown>;
      const splitSide =
        meta.splitSide === 'left' || meta.splitSide === 'right' ? meta.splitSide : undefined;
      const placketOverlapMm =
        typeof meta.placketOverlapMm === 'number' ? meta.placketOverlapMm : 0;
      const bodiceTopY = yNeckBase + 0.008;
      // Preserve true physical 2D garment vertical length across mannequin sizes!
      // (~28mm goes into arching over the neck/shoulder dome, independent of mannequin torso length)
      const effectiveSpanY = Math.max(0.18, heightM - 0.028);
      const armholeDepthMm =
        (typeof meta.armholeDepth === 'number' ? meta.armholeDepth : undefined) ??
        panel.height * 0.46;
      const armholeV = Math.max(0.38, Math.min(0.62, 1 - armholeDepthMm / Math.max(1, panel.height)));
      const sideHalfRad = Math.PI / 2;

      const metaNeckW = typeof meta.neckWidth === 'number' ? meta.neckWidth : undefined;
      const metaShoulderW = typeof meta.shoulderWidth === 'number' ? meta.shoulderWidth : undefined;
      const halfNeckMm = splitSide
        ? (metaNeckW ?? panel.width * 0.31)
        : (metaNeckW ?? panel.width * 0.34) / 2;
      const halfShoulderMm = splitSide
        ? (metaShoulderW ?? panel.width * 0.86)
        : (metaShoulderW ?? panel.width * 0.88) / 2;
      const shoulderDropMm = panel.height * 0.085;
      const yTopMm = b.maxY;

      // Center-front x anchor in 2D pattern coordinates:
      // - Full bodice: midpoint of panel bounding box
      // - Split left front (2D right half, wearer's left): CF sits inset `placketOverlapMm` from b.minX
      // - Split right front (2D left half, wearer's right): CF sits inset `placketOverlapMm` from b.maxX
      // So both front halves cleanly cross x=0 by `placketOverlapMm`, forming a real double-layer button placket!
      const cfX =
        splitSide === 'left'
          ? b.minX + placketOverlapMm
          : splitSide === 'right'
            ? b.maxX - placketOverlapMm
            : panelCenterX;
      const fullHalfWMm =
        splitSide === 'left'
          ? Math.max(1e-3, b.maxX - cfX)
          : splitSide === 'right'
            ? Math.max(1e-3, cfX - b.minX)
            : panelHalfW;

      const shoulderSlice = sliceAtY(slices, yShoulder);
      const bodyShoulderHalfM = shoulderSlice.rx;
      // Preserve honest garment shoulder half-width rather than rubber-banding to arbitrary mannequin size
      // (clamped softly so very small collars still clear the neck cylinder cleanly)
      const panelShoulderHalfM = halfShoulderMm * 0.001;
      const collarRadiusX = Math.max(neckHalfWidth + offsetM * 0.85, halfNeckMm * 0.001);
      const effectiveShoulderHalfM = Math.max(
        collarRadiusX + 0.04,
        Math.min(bodyShoulderHalfM + 0.055, panelShoulderHalfM + offsetM * 0.45),
      );

      const raw = buildMesh(56, 28, (_u, v, pxMm, pyMm, rowSpan) => {
        const rowHalfW =
          splitSide === 'left'
            ? Math.max(1e-3, rowSpan.xMax - cfX)
            : splitSide === 'right'
              ? Math.max(1e-3, cfX - rowSpan.xMin)
              : Math.max(1e-3, (rowSpan.xMax - rowSpan.xMin) / 2);
        const dxMm = pxMm - cfX;
        const absDxMm = Math.abs(dxMm);
        const signX = dxMm >= 0 ? 1 : -1;
        // Back panel is turned 180° around Y (right-side-out facing -Z), so 2D left (-X) maps
        // to world +X (meeting front's 2D right side_right & shoulder_right cleanly!).
        const worldSignX = isBack ? -signX : signX;
        const yRaw = bodiceTopY - (1 - v) * effectiveSpanY;

        // Honest physical-arc cylindrical wrap:
        // - If the garment pattern is narrower than the mannequin half-circumference (e.g. M garment on XL body),
        //   wrap only to its real physical arc (`effectiveHalfRad < PI/2`), showing an honest gap at the side seams!
        // - If the garment pattern is wider than the mannequin (e.g. M garment on XS body, or roomy ease),
        //   bloom the excess circumference radially outward so it hangs visibly loose instead of shrinking like spandex!
        const baseSliceY = Math.max(yWaist - 0.08, Math.min(yShoulder, yRaw));
        const baseSlice = sliceAtY(slices, baseSliceY);
        const bodyHalfCircM = halfSlicePerimeterM(baseSlice, isBack, offsetM);
        const dartIntakeMm = panelDartWidthAtY(ir, panel.name, pyMm);
        const activeRowHalfW = v <= armholeV ? rowHalfW : fullHalfWMm;
        const netPanelArcM = splitSide
          ? Math.max(0.04, (activeRowHalfW - dartIntakeMm) * 0.001)
          : Math.max(0.08, (activeRowHalfW * 2 - dartIntakeMm) * 0.001);
        const targetBodyArcM = splitSide ? bodyHalfCircM * 0.5 : bodyHalfCircM;
        const coverage = netPanelArcM / Math.max(0.05, targetBodyArcM);
        // Allow up to ~3% natural pre-wrap snap tolerance on matching size so exact-fit side seams still meet cleanly
        const effectiveHalfRad =
          coverage < 0.97 ? sideHalfRad * Math.max(0.35, coverage) : sideHalfRad;
        // Extra radial stand-off for roomy / oversized garments (tapers to 0 near shoulder ridge)
        const shoulderPinFade = 1 - smoothstep((v - armholeV) / Math.max(0.15, 1 - armholeV));
        const excessArcM = Math.max(0, netPanelArcM - targetBodyArcM * 1.03);
        const radialEaseM =
          Math.min(0.055, (excessArcM / (splitSide ? Math.PI * 0.5 : Math.PI)) * 0.78) *
          shoulderPinFade;

        const normX = Math.max(-1, Math.min(1, dxMm / activeRowHalfW));
        const theta = centerTheta + normX * effectiveHalfRad;
        let [wx, _sy, wz] = sampleOffsetMannequinPoint(baseSlice, theta, offsetM + radialEaseM);
        let wy = yRaw;

        if (v > armholeV) {
          // Exact 2D sloped shoulder-line height at absDxMm (continuous flat yTopMm inside neck opening)
          const shoulderT = Math.max(
            0,
            Math.min(1, (absDxMm - halfNeckMm) / Math.max(1, halfShoulderMm - halfNeckMm)),
          );
          const yShoulderLineMm = yTopMm - shoulderT * shoulderDropMm;
          const distBelowShoulderMm = Math.max(0, yShoulderLineMm - pyMm);

          // Near-isometric piecewise-linear coronal x mapping preserving garment shoulder width
          const targetAbsX =
            absDxMm <= halfNeckMm
              ? (absDxMm / Math.max(1, halfNeckMm)) * collarRadiusX
              : collarRadiusX + shoulderT * (effectiveShoulderHalfM - collarRadiusX);
          const coronalX = worldSignX * targetAbsX;
          const coronalBlend = smoothstep((v - (armholeV + 0.06)) / (1 - (armholeV + 0.06)));
          wx = wx * (1 - coronalBlend) + coronalX * coronalBlend;

          // Compute smooth front/back wall depth on the mannequin surface at (wx, yRaw)
          // Clamp slice lookup below yNeckBase so neck tapering doesn't cause a sudden wall cliff
          const wallSliceY = Math.min(yNeckBase, Math.max(yWaist, yRaw));
          const wallSlice = sliceAtY(slices, wallSliceY);
          const xFrac = Math.min(0.992, Math.abs(wx) / Math.max(1e-4, wallSlice.rx + offsetM));
          const p = wallSlice.superExp || 2.0;
          const zFrac = Math.pow(Math.max(0, 1 - Math.pow(xFrac, p)), 1 / p);
          const wallRz = (isBack ? wallSlice.rzBack : wallSlice.rzFront) + offsetM;
          const surfaceZ = wallSlice.zOffset + (isBack ? -1 : 1) * wallRz * zFrac;
          const wallZ = wz * (1 - coronalBlend) + surfaceZ * coronalBlend;

          // Unified C1 arching angle phi over an arc-length-matched 120 mm shoulder dome
          const collarLat = smoothstep(absDxMm / Math.max(1, halfNeckMm));
          const uTop = Math.max(0, Math.min(1, 1 - distBelowShoulderMm / 120));
          const approachTop = smoothstep(uTop);
          const phi = (Math.PI / 2) * approachTop * collarLat;

          const shoulderRidgeZ = shoulderSlice.zOffset;
          wz = shoulderRidgeZ + (wallZ - shoulderRidgeZ) * Math.cos(phi);

          // Smooth vertical dome height following the mannequin's neck-to-shoulder slope
          const capHeightY =
            yNeckBase + 0.01 - smoothstep(shoulderT) * (yNeckBase - yShoulder + 0.004);
          const archLift = approachTop * collarLat;
          wy = wy * (1 - archLift) + (capHeightY + offsetM * 1.0) * archLift;
        }

        return [wx, wy, wz];
      });

      // Guarantee mathematically zero vertex penetration against the exact mannequin mesh
      return enforceMannequinClearance(mannequin, raw, minClearanceM);
    }

    // Flat sheet tabletop preview for non-mannequin projects (e.g. leathercraft)
    return buildMesh(20, 20, (_u, _v, pxMm, pyMm) => {
      const wx = (pxMm - sheetCenterX) * 0.001;
      const wz = -(pyMm - sheetCenterY) * 0.001;
      const wy = 0.015 + (panel.layer === 'lining' ? 0.004 : 0);
      return [wx, wy, wz];
    });
  };

  // Pass 1: Build all primary (non-attached) panels first
  for (const panel of panels) {
    if (!panel.surfaceAttachment) {
      meshByPanel.set(panel.name, buildPrimaryPanelMesh(panel));
    }
  }

  // Pass 2: Project `attach_to` surface-mounted panels in topological dependency order onto their host 3D surface!
  const pendingAttached = panels.filter((p) => Boolean(p.surfaceAttachment));
  let guard = pendingAttached.length + 2;
  while (pendingAttached.some((p) => !meshByPanel.has(p.name)) && guard-- > 0) {
    let progressed = false;
    for (const panel of pendingAttached) {
      if (meshByPanel.has(panel.name)) continue;
      const att = panel.surfaceAttachment!;
      const hostMesh = meshByPanel.get(att.hostPanel);
      if (!hostMesh) continue;
      const hostPanel = ir.panels[att.hostPanel];
      const hostMannequin = hostPanel?.bodyPlacement?.mannequin
        ? mannequins[hostPanel.bodyPlacement.mannequin] ?? defaultMannequin
        : defaultMannequin;
      const getOutwardHint = hostMannequin
        ? (cx: number, cy: number, cz: number): [number, number, number] => {
            const n = evaluateMannequinSdf(hostMannequin, cx, cy, cz).normal;
            // Guard against ellipse polar-angle sign flip very close to the body surface
            if (hostMannequin.species !== 'canine') {
              const centerZ =
                (hostMannequin.colliderProxy.bounds.min.z + hostMannequin.colliderProxy.bounds.max.z) * 0.5;
              if (n[0] * cx + n[2] * (cz - centerZ) < 0) {
                return [-n[0], -n[1], -n[2]];
              }
            }
            return n;
          }
        : (): [number, number, number] => [0, 1, 0];
      meshByPanel.set(
        panel.name,
        buildSurfaceAttachedPanelMesh(panel, hostMesh, simMeshes?.[panel.name] ?? null, getOutwardHint),
      );
      progressed = true;
    }
    if (!progressed) break;
  }

  // Safety fallback if any attached panel's host was missing
  for (const panel of panels) {
    if (!meshByPanel.has(panel.name)) {
      meshByPanel.set(panel.name, buildPrimaryPanelMesh(panel));
    }
  }

  return panels.map((p) => meshByPanel.get(p.name)!);
}

export type { Point2D };
