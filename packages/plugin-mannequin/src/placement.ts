import {
  boundsOfPointSets,
  type CompiledPanel,
  type LunarIr,
  type PanelMesh3D,
  type Point2D,
  type SimMesh2D,
} from '@lunarstitch/core';
import { enforceMannequinClearance } from './collision.ts';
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
  const allBounds = boundsOfPointSets(panels.map((p) => p.outline));
  const sheetCenterX = (allBounds.minX + allBounds.maxX) / 2;
  const sheetCenterY = (allBounds.minY + allBounds.maxY) / 2;

  return panels.map((panel) => {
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

        const coatPanel = Object.values(ir.panels).find((p) => p.shape === 'dog_coat_back');
        const coatBounds = coatPanel ? boundsOfPointSets([coatPanel.sewOutline ?? coatPanel.outline]) : null;
        const coatHeightM = coatBounds ? (coatBounds.maxY - coatBounds.minY) * 0.001 : backSpanM;
        const coatHalfWM = coatBounds ? (coatBounds.maxX - coatBounds.minX) * 0.0005 : 0.195;
        const coatMeta = (coatPanel?.metadata ?? {}) as Record<string, number | undefined>;
        const coatStrapYFrac = coatMeta.strapCenterY && coatPanel ? coatMeta.strapCenterY / coatPanel.height : 0.56;
        // Coat front sits right at the neck-withers junction so front neckline cradles cleanly around the neck root!
        const zBackFront = zWithers + 0.004;
        const zBackRear = zBackFront - coatHeightM;
        const zBellyExact = zBackRear + coatHeightM * coatStrapYFrac;

        if (bp.zone === 'dog_collar') {
          // Wrap turn-down atelier collar around the angled Shiba neck capsule (`neckCap`),
          // anchored seamlessly at `coat_body.neck` height along the withers/neck root!
          const nStart = neckCap?.start ?? { x: 0, y: mannequin.landmarks.withers.position.y - 0.04, z: zWithers };
          const nEnd = neckCap?.end ?? { x: 0, y: nStart.y + 0.11, z: nStart.z + 0.08 };
          const nax = nEnd.x - nStart.x;
          const nay = nEnd.y - nStart.y;
          const naz = nEnd.z - nStart.z;
          const nLen = Math.hypot(nax, nay, naz) || 0.12;
          const ax = nax / nLen;
          const ay = nay / nLen;
          const az = naz / nLen;
          const eLeft: [number, number, number] = [1, 0, 0];
          let bx = ay * eLeft[2] - az * eLeft[1];
          let by = az * eLeft[0] - ax * eLeft[2];
          let bz = ax * eLeft[1] - ay * eLeft[0];
          if (by < 0) {
            bx = -bx;
            by = -by;
            bz = -bz;
          }
          const bLen = Math.hypot(bx, by, bz) || 1;
          bx /= bLen;
          by /= bLen;
          bz /= bLen;

          const rNeckBase = (neckCap?.startRadius ?? 0.056) + offsetM * 1.15;
          const rNeckTop = (neckCap?.endRadius ?? 0.048) + offsetM * 1.15;
          const collarDepthM = heightM;

          const raw = buildMesh(22, 32, (_u, v, pxMm) => {
            const dxM = (pxMm - panelCenterX) * 0.001;
            const phi = Math.max(-Math.PI * 0.78, Math.min(Math.PI * 0.78, -dxM / Math.max(0.045, rNeckBase)));
            const cp = Math.cos(phi);
            const sp = Math.sin(phi);

            // Smoothly rise along the angled Shiba neck (38%), then roll cleanly outward & back like a trench collar!
            const standFrac = 0.38;
            let axialS: number;
            let radialR: number;
            if (v <= standFrac) {
              const tStand = v / standFrac;
              axialS = 0.006 + tStand * collarDepthM * standFrac;
              radialR = rNeckBase + (rNeckTop - rNeckBase) * (tStand * 0.3) + 0.005 * tStand;
            } else {
              const tFold = (v - standFrac) / (1 - standFrac);
              const foldAng = tFold * Math.PI * 0.65;
              const standTopS = 0.006 + collarDepthM * standFrac;
              const foldSpan = collarDepthM * (1 - standFrac);
              axialS = standTopS + Math.sin(foldAng) * 0.012 - (1 - Math.cos(foldAng)) * foldSpan * 0.42;
              radialR = rNeckBase + 0.008 + Math.sin(foldAng * 0.85) * (foldSpan * 0.62 + 0.012);
            }

            const cx = nStart.x + ax * axialS;
            const cy = nStart.y + ay * axialS;
            const cz = nStart.z + az * axialS;
            const dirX = bx * cp + eLeft[0] * sp;
            const dirY = by * cp + eLeft[1] * sp;
            const dirZ = bz * cp + eLeft[2] * sp;
            return [cx + dirX * radialR, cy + dirY * radialR, cz + dirZ * radialR];
          });
          return enforceMannequinClearance(mannequin, raw, minClearanceM);
        }

        if (bp.zone === 'dog_belly_strap') {
          // Under-belly girth strap aligned directly to `coat_body.strap_left` at `zBellyExact`!
          const bellyOff = offsetM + 0.004;
          const slBellyRef = interpolateCanineSlice(cSlices, zBellyExact);
          const coatFlankTh = thetaForCanineArc(slBellyRef, coatHalfWM, 1, offsetM);
          const raw = buildMesh(14, 34, (u, v, _pxMm, pyMm) => {
            const z = zBellyExact + (pyMm - (b.minY + b.maxY) * 0.5) * 0.001;
            const sl = interpolateCanineSlice(cSlices, z);
            // Sweep cleanly from coat's left flank edge (+coatFlankTh) under belly (PI) up onto right flank!
            const startTh = Math.max(Math.PI * 0.55, coatFlankTh - 0.04);
            const endTh = Math.PI * 2 - Math.max(Math.PI * 0.48, coatFlankTh - 0.18);
            const sweepTh = startTh + u * (endTh - startTh);
            const [wx, wy, wz] = sampleCanineOffset(sl, sweepTh, bellyOff);
            void v;
            return [wx, wy, wz];
          });
          return enforceMannequinClearance(mannequin, raw, minClearanceM);
        }

        if (bp.zone === 'dog_chest_strap') {
          // Front brisket strap hugging smoothly across the Shiba's rounded front chest!
          const zChestTab = zBackFront - 0.052;
          const slTab = interpolateCanineSlice(cSlices, zChestTab);
          const frontHalfM = (coatMeta.frontShoulderWidth ?? coatHalfWM * 1800) * 0.0005;
          const tabTh = thetaForCanineArc(slTab, frontHalfM, 1, offsetM);
          const [tabX, tabY] = sampleCanineOffset(slTab, tabTh, offsetM);
          const zBrisket = cSlices[cSlices.length - 1].z;
          const rX = Math.max(slTab.rx + offsetM + 0.002, Math.abs(tabX));
          const rZ = Math.max(0.036, zBrisket - zChestTab + offsetM * 0.6);
          const raw = buildMesh(12, 22, (u, v, _pxMm, pyMm) => {
            // u: 0 (left chest tab +X) -> 1 (right chest tab -X) curving smoothly across front brisket (+Z)
            const ang = (0.5 - u) * Math.PI * 0.86;
            const wx = Math.sin(ang) * rX;
            const wz = zChestTab + Math.cos(ang) * rZ;
            const wy = tabY + (pyMm - (b.minY + b.maxY) * 0.5) * 0.001;
            void v;
            return [wx, wy, wz];
          });
          return enforceMannequinClearance(mannequin, raw, minClearanceM);
        }

        // Default canine zone (`dog_back`): draped saddle coat mapped isometrically by true cross-section arc length!
        const zSafeMax = zWithers - 0.008;
        const zSafeMin = cSlices[0].z + 0.018;
        const raw = buildMesh(48, 36, (_u, v, pxMm, pyMm) => {
          const z = zBackRear + (pyMm - b.minY) * 0.001;
          const clampedZ = Math.max(zSafeMin, Math.min(zSafeMax, z));
          const sl = interpolateCanineSlice(cSlices, clampedZ);
          const dxMm = pxMm - panelCenterX;
          const dir: 1 | -1 = dxMm <= 0 ? 1 : -1;
          const theta = thetaForCanineArc(sl, Math.abs(dxMm) * 0.001, dir, offsetM);
          const [wx, wy] = sampleCanineOffset(sl, theta, offsetM);
          void v;
          return [wx, wy, z];
        });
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
  });
}

export type { Point2D };
