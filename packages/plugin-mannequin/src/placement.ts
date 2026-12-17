import {
  boundsOfPointSets,
  type CompiledPanel,
  type LunarIr,
  type PanelMesh3D,
  type Point2D,
  type SimMesh2D,
} from '@lunarstitch/core';
import { enforceMannequinClearance } from './collision.ts';
import {
  sampleMannequinRingPoint,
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
      const offsetM = bp.offsetMm * 0.001;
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

      if (isSleeve) {
        const isLeft = bp.side === 'left' || bp.zone.includes('left');
        const shoulder = isLeft ? mannequin.landmarks.shoulder_l.position : mannequin.landmarks.shoulder_r.position;
        const sign = isLeft ? 1 : -1;
        const armRadius = Math.max(0.05, widthM / (2 * Math.PI));
        const raw = buildMesh(32, 20, (u, v) => {
          const angle = (u - 0.5) * Math.PI * 1.92;
          const along = (1 - v) * heightM;
          const r = armRadius * (0.72 + 0.28 * v) + offsetM;
          const droopX = shoulder.x + sign * (0.045 + along * 0.28);
          const droopY = shoulder.y - 0.02 - along * 0.94;
          return [
            droopX + sign * Math.cos(angle) * r * 0.35,
            droopY + Math.cos(angle) * r * 0.22,
            shoulder.z + Math.sin(angle) * r,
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
        const raw = buildMesh(44, 24, (_u, v, pxMm) => {
          const y = yBottom + v * heightM;
          const slice = sliceAtY(slices, Math.max(yHip - 0.14, y));
          // Smooth monotone skirt half-width across hem -> hip -> waist (immune to curved hem/waist smile dips!)
          const smoothHalfW =
            v <= hipV
              ? panelHalfW + (halfHipMm - panelHalfW) * smoothstep(v / hipV)
              : halfHipMm + (halfWaistMm - halfHipMm) * smoothstep((v - hipV) / (1 - hipV));
          const normX = Math.max(-1, Math.min(1, (pxMm - panelCenterX) / Math.max(1e-3, smoothHalfW)));
          const flareRatio = Math.max(0, (smoothHalfW - halfWaistMm) * 0.001);
          const skirtFlare = Math.max(0, (1 - v) * 0.045 + flareRatio * 0.35);
          // Turning the back panel 180° around Y: centerTheta + normX * maxSideRad maps
          // back.left (normX = -1) -> +X (meeting front.right!) and back.right -> -X (meeting front.left!)
          const theta = centerTheta + normX * maxSideRad;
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
      const armholeV = 0.54;
      const bodiceTopY = yNeckBase + 0.008;
      const torsoSpanY = Math.max(0.25, bodiceTopY - yWaist);
      const sideHalfRad = Math.PI / 2;

      const meta = (panel.metadata ?? {}) as Record<string, number | undefined>;
      const halfNeckMm = (meta.neckWidth ?? panel.width * 0.34) / 2;
      const halfShoulderMm = (meta.shoulderWidth ?? panel.width * 0.88) / 2;
      const shoulderDropMm = panel.height * 0.085;
      const yTopMm = b.maxY;

      const shoulderSlice = sliceAtY(slices, yShoulder);
      const shoulderHalfM = shoulderSlice.rx;
      const collarRadiusX = neckHalfWidth + offsetM * 1.1;

      const raw = buildMesh(56, 28, (_u, v, pxMm, pyMm, rowSpan) => {
        const rowHalfW = Math.max(1e-3, (rowSpan.xMax - rowSpan.xMin) / 2);
        const dxMm = pxMm - panelCenterX;
        const absDxMm = Math.abs(dxMm);
        const signX = dxMm >= 0 ? 1 : -1;
        // Back panel is turned 180° around Y (right-side-out facing -Z), so 2D left (-X) maps
        // to world +X (meeting front's 2D right side_right & shoulder_right cleanly!).
        const worldSignX = isBack ? -signX : signX;
        const yRaw = yWaist + v * torsoSpanY;

        // Base cylindrical wrap from waist through bust/underarm
        const normX =
          v <= armholeV
            ? Math.max(-1, Math.min(1, dxMm / rowHalfW))
            : Math.max(-1, Math.min(1, dxMm / panelHalfW));
        const theta = centerTheta + normX * sideHalfRad;
        const baseSliceY = Math.max(yWaist - 0.01, Math.min(yShoulder, yRaw));
        const baseSlice = sliceAtY(slices, baseSliceY);
        let [wx, _sy, wz] = sampleOffsetMannequinPoint(baseSlice, theta, offsetM);
        let wy = yRaw;

        if (v > armholeV) {
          // Exact 2D sloped shoulder-line height at absDxMm (continuous flat yTopMm inside neck opening)
          const shoulderT = Math.max(
            0,
            Math.min(1, (absDxMm - halfNeckMm) / Math.max(1, halfShoulderMm - halfNeckMm)),
          );
          const yShoulderLineMm = yTopMm - shoulderT * shoulderDropMm;
          const distBelowShoulderMm = Math.max(0, yShoulderLineMm - pyMm);

          // Near-isometric piecewise-linear coronal x mapping (slope ~1.0x across both neck & shoulder,
          // no zero-derivative pinch at absDxMm === halfNeckMm!)
          const targetAbsX =
            absDxMm <= halfNeckMm
              ? (absDxMm / Math.max(1, halfNeckMm)) * collarRadiusX
              : collarRadiusX + shoulderT * (shoulderHalfM + offsetM * 0.6 - collarRadiusX);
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
