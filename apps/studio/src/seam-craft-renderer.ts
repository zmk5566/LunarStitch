import * as THREE from 'three';
import {
  extractOpenBoundaryChains,
  offsetOpenChainInward,
  resolvePanelAppearance,
  signedPolygonArea,
  type CompiledPanel,
  type CompiledSeam,
  type LunarIr,
  type PanelMesh3D,
  type Point2D,
} from '@lunarstitch/core';

export interface BoundSurfacePoint {
  panelName: string;
  triV0: number;
  triV1: number;
  triV2: number;
  b0: number;
  b1: number;
  b2: number;
}

export interface BoundStitchInstance {
  panelName: string;
  start: BoundSurfacePoint;
  end: BoundSurfacePoint;
  /** Diameter of thread in meters (slightly boosted for crisp viewport legibility). */
  radiusM: number;
  /** Surface normal lift in meters (e.g. half leather thickness for double-sided saddle stitch). */
  normalOffsetM: number;
  /** Whether to mirror the stitch on the opposite face too (authentic saddle stitch passes through both faces). */
  bothFaces: boolean;
  /** Slant angle (radians) in tangent plane (e.g. +14 deg European slanted saddle stitch). */
  slantRad: number;
  colorHex: number;
  kind: 'saddle' | 'topstitch' | 'plain' | 'dart' | 'hem' | 'backtack' | 'bartack';
  /** Optional explicit normal orientation sign (+1 or -1) for exterior closure reinforcement stitches. */
  normalSign?: 1 | -1;
}

export interface BoundPunchInstance {
  panelName: string;
  point: BoundSurfacePoint;
  tangentPt: BoundSurfacePoint;
  radiusM: number;
  normalOffsetM: number;
  bothFaces: boolean;
}

export interface BoundHardwareInstance {
  panelName: string;
  point: BoundSurfacePoint;
  tangentPt: BoundSurfacePoint;
  radiusM: number;
  heightM: number;
  normalOffsetM: number;
  bothFaces: boolean;
  colorHex: number;
  kind: 'rivet' | 'stud' | 'tack_button' | 'grommet' | 'd_ring';
}

export interface BoundZipperTrack {
  seamName: string;
  panelA: string;
  panelB: string;
  pairsA: BoundSurfacePoint[];
  pairsB: BoundSurfacePoint[];
  gaugeM: number;
  sliderFraction: number;
  colorHex: number;
}

export interface PanelSeamCreaseProfile {
  /** Per-vertex smooth proximity weight in [0, 1] (1 right at seam/dart/crease edge). */
  weights: Float32Array;
  /** Per-vertex micro-AO multiplier in [0.78, 1.0] (RGB vertex color factor). */
  aoColors: Float32Array;
  /** Per-vertex cumulative arc length (mm) along nearest craft line for L3 puckering/dimpling. */
  arcLengthMm: Float32Array;
  /** Per-vertex feature kind: 0 = stitched seam/dart, 1 = leather edge crease groove, 2 = apparel hem fold. */
  featureKind: Uint8Array;
  /** Per-vertex 2D unit direction (dx, dy) toward nearest seam/dart edge, mapped onto 3D tangent frame. */
  dir2dX: Float32Array;
  dir2dY: Float32Array;
  /** Precomputed tangent-frame reference triangle vertex pair per vertex for O(1) 3D crease tilting. */
  refTriV0: Int32Array;
  refTriV1: Int32Array;
  refTriV2: Int32Array;
  /** Precomputed 2D inverse basis (a,b,c,d) mapping 2D dir -> linear combo of (v1-v0, v2-v0). */
  refWeight1: Float32Array;
  refWeight2: Float32Array;
  creaseStrength: number;
  isLeather: boolean;
  isDenim: boolean;
  puckerPitchMm: number;
  puckerAmplitude: number;
}

export interface LeatherEdgeRimSpec {
  panelName: string;
  /** Ordered boundary edges [vA0, vB0, vA1, vB1, ...] belonging to outer cut contour. */
  boundaryEdges: Int32Array;
  thicknessM: number;
  edgeColorHex: number;
}

export interface BiasBindingStation {
  outer: BoundSurfacePoint;
  inner: BoundSurfacePoint;
  outerXMm: number;
  outerYMm: number;
}

export interface BiasBindingStripSpec {
  panelName: string;
  /** Disjoint open-edge chains along which double-fold bias tape wraps both faces & encloses the cut lip. */
  chains: BiasBindingStation[][];
  colorHex: number;
  /** Half-thickness (m) on each face of the host fabric (~0.95mm plush woven cotton binding). */
  halfThicknessM: number;
  /** True when the source 2D boundary chain walks CCW around the panel interior. */
  ccw: boolean;
}

export interface SeamBridgeSpec {
  seamName: string;
  panelA: string;
  panelB: string;
  pairsA: BoundSurfacePoint[];
  pairsB: BoundSurfacePoint[];
  colorHex: number;
  isLeather: boolean;
}

export interface BoundClosureTrackSample {
  offsetMm: number;
  point: BoundSurfacePoint;
  tangent: BoundSurfacePoint;
}

export interface BoundTriGlideSpineSample {
  sMm: number;
  point: BoundSurfacePoint;
}

export interface BoundClosureVisual {
  name: string;
  kind: 'magnetic_snap' | 'tuck_lock' | 'turn_lock' | 'button' | 'tack_button' | 'tri_glide';
  panelA: string;
  pointA: BoundSurfacePoint;
  tangentA: BoundSurfacePoint;
  panelB: string;
  pointB: BoundSurfacePoint;
  tangentB: BoundSurfacePoint;
  radiusM: number;
  /** Cross-strap hardware width in meters (for rectangular `tri_glide` frames). */
  widthM?: number;
  /** Along-strap hardware length in meters (for rectangular `tri_glide` frames). */
  lengthM?: number;
  normalOffsetAM: number;
  normalOffsetBM: number;
  /** Outward sign (+1 or -1) aligning side A's base normal toward the exterior (+Z away from B). */
  signA: number;
  /** Outward sign (+1 or -1) aligning side B's base normal toward A. */
  signB: number;
  colorHex: number;
  initiallyClosed: boolean;
  /** Total adjustment span (mm) for multi-slot / live-adjustable closures. */
  adjustRangeMm?: number;
  /** Number of discrete keyhole buttonhole slots along the adjustment axis (0 = stepless slide). */
  slots?: number;
  /** Initial offset along the adjustment axis (mm). */
  activeOffsetMm?: number;
  /** Initial hardware stack / shank thickness (mm). */
  stackThicknessMm?: number;
  /** Pre-bound dense samples along `panelA`'s adjustment track for smooth 0-alloc 60fps live sliding. */
  trackSamplesA?: BoundClosureTrackSample[];
  /** Pre-bound discrete keyhole slot centers on `panelA` so all spare slots display dark slits. */
  slotPointsA?: BoundClosureTrackSample[];
  /** Panel-local 2D coordinates & axis metadata for analytic tail clipping & length conservation. */
  localXA?: number;
  localYA?: number;
  localXB?: number;
  localYB?: number;
  adjustAxisAngleRad?: number;
  baseWorkingLengthMm?: number;
  cutLengthMm?: number;
  /** Pre-bound 2D->3D barycentric surface spine along `panelB`'s exterior for zero-clip conformal `tri_glide` tails! */
  tailSpineB?: BoundTriGlideSpineSample[];
  /** Pre-bound surface frame on `panelB` for the sewn fabric belt-keeper loop (Part B, `s = +44mm`). */
  beltLoopAnchorB?: BoundClosureTrackSample;
  /** Physical UV repeat tile size (mm) from `panelA`'s PBR surface so webbing weave matches cloth 1:1. */
  textureScaleMmA?: number;
  /** Exact 2D unit direction along `panelB` matching `panelA`'s strap travel direction. */
  tailDirBX?: number;
  tailDirBY?: number;
  /** 8 perimeter surface probes on `panelB` around the brass frame footprint for Curvature Sagitta Auto-Lift. */
  buckleProbesB?: BoundSurfacePoint[];
  /** Optional contrast double-fold bias binding metadata copied from `panelA` for unified EOL ribbon rails. */
  bindingColorHexA?: number;
  bindingWidthMmA?: number;
}

export interface RoutedStrapVisualData {
  closureName: string;
  panelA: string;
  panelB: string;
  engaged: boolean;
  replacesPanelA: boolean;
  replacedLobe2D?: {
    rootXMm: number;
    rootYMm: number;
    axisX: number;
    axisY: number;
    halfWidthMm: number;
    minSMm: number;
  };
  widthM: number;
  halfThicknessM: number;
  workingLengthM: number;
  cutLengthM: number;
  stationCount: number;
  centerPositions: number[];
  outwardNormals: number[];
}

export interface CompiledCraftVisuals {
  stitches: BoundStitchInstance[];
  punches: BoundPunchInstance[];
  hardware: BoundHardwareInstance[];
  tackButtons: BoundHardwareInstance[];
  grommets: BoundHardwareInstance[];
  dRings: BoundHardwareInstance[];
  zipperTracks: BoundZipperTrack[];
  closures: BoundClosureVisual[];
  /** Total GPU instances needed for stitches (counting bothFaces as 2). */
  totalStitchInstances: number;
  totalPunchInstances: number;
  totalHardwareInstances: number;
  totalTackButtonInstances: number;
  totalGrommetInstances: number;
  totalDRingInstances: number;
  totalZipperToothInstances: number;
  totalZipperSliderInstances: number;
  creasesByPanel: Map<string, PanelSeamCreaseProfile>;
  leatherRims: LeatherEdgeRimSpec[];
  biasBindings: BiasBindingStripSpec[];
  seamBridges: SeamBridgeSpec[];
}

/**
 * Finds the exact (or closest clamped) triangle and barycentric weights for a 2D point
 * `(px, py)` in `pm.panelCoordsMm`. Runs once on topology rebuild.
 */
function bindPoint2DToMesh(pm: PanelMesh3D, px: number, py: number): BoundSurfacePoint | null {
  const coords = pm.panelCoordsMm;
  const idx = pm.indices;
  const triCount = idx.length / 3;
  if (triCount === 0 || coords.length === 0) return null;

  let bestTri = -1;
  let bestB0 = 1;
  let bestB1 = 0;
  let bestB2 = 0;
  let bestDistSq = Number.POSITIVE_INFINITY;

  for (let t = 0; t < triCount; t += 1) {
    const v0 = idx[t * 3];
    const v1 = idx[t * 3 + 1];
    const v2 = idx[t * 3 + 2];
    const x0 = coords[v0 * 2];
    const y0 = coords[v0 * 2 + 1];
    const x1 = coords[v1 * 2];
    const y1 = coords[v1 * 2 + 1];
    const x2 = coords[v2 * 2];
    const y2 = coords[v2 * 2 + 1];

    // Quick AABB reject when we already have an exact hit or tight candidate
    const minX = Math.min(x0, x1, x2);
    const maxX = Math.max(x0, x1, x2);
    const minY = Math.min(y0, y1, y2);
    const maxY = Math.max(y0, y1, y2);
    const dxBox = px < minX ? minX - px : px > maxX ? px - maxX : 0;
    const dyBox = py < minY ? minY - py : py > maxY ? py - maxY : 0;
    if (dxBox * dxBox + dyBox * dyBox > bestDistSq) continue;

    const d00 = (x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0);
    const d01 = (x1 - x0) * (x2 - x0) + (y1 - y0) * (y2 - y0);
    const d11 = (x2 - x0) * (x2 - x0) + (y2 - y0) * (y2 - y0);
    const d20 = (px - x0) * (x1 - x0) + (py - y0) * (y1 - y0);
    const d21 = (px - x0) * (x2 - x0) + (py - y0) * (y2 - y0);
    const denom = d00 * d11 - d01 * d01;
    if (Math.abs(denom) < 1e-10) continue;

    const b1 = (d11 * d20 - d01 * d21) / denom;
    const b2 = (d00 * d21 - d01 * d20) / denom;
    const b0 = 1 - b1 - b2;

    if (b0 >= -1e-4 && b1 >= -1e-4 && b2 >= -1e-4) {
      const c0 = Math.max(0, b0);
      const c1 = Math.max(0, b1);
      const c2 = Math.max(0, b2);
      const s = c0 + c1 + c2 || 1;
      return {
        panelName: pm.panelName,
        triV0: v0,
        triV1: v1,
        triV2: v2,
        b0: c0 / s,
        b1: c1 / s,
        b2: c2 / s,
      };
    }

    // Clamped projection onto triangle for boundary points slightly outside due to inset rounding
    const c0 = Math.max(0, b0);
    const c1 = Math.max(0, b1);
    const c2 = Math.max(0, b2);
    const s = c0 + c1 + c2 || 1;
    const nb0 = c0 / s;
    const nb1 = c1 / s;
    const nb2 = c2 / s;
    const cx = nb0 * x0 + nb1 * x1 + nb2 * x2;
    const cy = nb0 * y0 + nb1 * y1 + nb2 * y2;
    const d2 = (px - cx) * (px - cx) + (py - cy) * (py - cy);
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestTri = t;
      bestB0 = nb0;
      bestB1 = nb1;
      bestB2 = nb2;
    }
  }

  if (bestTri < 0 || bestDistSq > 144) return null; // > 12mm away -> skip
  return {
    panelName: pm.panelName,
    triV0: idx[bestTri * 3],
    triV1: idx[bestTri * 3 + 1],
    triV2: idx[bestTri * 3 + 2],
    b0: bestB0,
    b1: bestB1,
    b2: bestB2,
  };
}

/**
 * Resamples a 2D polyline uniformly at `pitchMm` spacing, trimming `marginMm` from ends.
 */
function resamplePolylineMm(pts: Point2D[], pitchMm: number, marginMm: number): Point2D[] {
  if (pts.length < 2) return [];
  const cum: number[] = [0];
  for (let i = 1; i < pts.length; i += 1) {
    cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  }
  const totalLen = cum[cum.length - 1];
  if (totalLen < pitchMm * 1.2) return [];

  const effMargin = Math.min(marginMm, totalLen * 0.12);
  const usable = Math.max(pitchMm, totalLen - 2 * effMargin);
  const steps = Math.max(2, Math.round(usable / pitchMm));
  const stepLen = usable / steps;

  const out: Point2D[] = [];
  let seg = 0;
  for (let k = 0; k <= steps; k += 1) {
    const s = effMargin + k * stepLen;
    while (seg + 1 < cum.length - 1 && cum[seg + 1] < s) seg += 1;
    const segLen = Math.max(1e-6, cum[seg + 1] - cum[seg]);
    const t = Math.max(0, Math.min(1, (s - cum[seg]) / segLen));
    out.push({
      x: pts[seg].x + (pts[seg + 1].x - pts[seg].x) * t,
      y: pts[seg].y + (pts[seg + 1].y - pts[seg].y) * t,
    });
  }
  return out;
}

/**
 * Offsets a 2D polyline inward toward the panel centroid by `insetMm` (used to place
 * topstitch rows & plain-seam stitch lines slightly inside raw cut/sew edges).
 */
function offsetPolylineInward(pts: Point2D[], localOutline: Point2D[], insetMm: number): Point2D[] {
  if (insetMm <= 1e-4 || pts.length < 2) return pts;
  const poly = localOutline;
  let cx = 0;
  let cy = 0;
  for (const p of poly) {
    cx += p.x;
    cy += p.y;
  }
  cx /= Math.max(1, poly.length);
  cy /= Math.max(1, poly.length);

  return pts.map((p, i) => {
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const tLen = Math.hypot(tx, ty) || 1;
    // Candidate perpendicular normal
    let nx = -ty / tLen;
    let ny = tx / tLen;
    // Orient toward panel interior
    if (nx * (cx - p.x) + ny * (cy - p.y) < 0) {
      nx = -nx;
      ny = -ny;
    }
    return { x: p.x + nx * insetMm, y: p.y + ny * insetMm };
  });
}

function toPanelLocalPoints(pts: Point2D[], panel: CompiledPanel): Point2D[] {
  if (panel.x === 0 && panel.y === 0) return pts;
  return pts.map((p) => ({ x: p.x - panel.x, y: p.y - panel.y }));
}

function pickCraftThreadColorHex(
  seam: CompiledSeam,
  baseRgb: [number, number, number, number],
  isLeather: boolean,
  isDenim: boolean,
): number {
  const [r, g, b] = baseRgb;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (isLeather) {
    // Classic waxed linen ecru/cream cord on dark veg-tan leather; deep espresso cord on pale natural leather
    return lum < 0.35 ? 0xe7d3b0 : 0x4c301c;
  }
  if (isDenim) {
    // Iconic golden-copper denim topstitching
    return 0xd9963c;
  }
  // Refined tailored tonal contrast on linen / cotton / wool / silk
  const c = new THREE.Color().setRGB(r, g, b);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  const nextL = lum > 0.35 ? Math.max(0.08, hsl.l - 0.16) : Math.min(0.88, hsl.l + 0.22);
  c.setHSL(hsl.h, Math.min(1, hsl.s * 0.9), nextL);
  return c.getHex();
}

function pickBurnishedEdgeColorHex(baseRgb: [number, number, number, number]): number {
  const c = new THREE.Color().setRGB(
    Math.max(0.02, baseRgb[0] * 0.34),
    Math.max(0.015, baseRgb[1] * 0.3),
    Math.max(0.01, baseRgb[2] * 0.28),
  );
  return c.getHex();
}

function pointToSegment2D(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { distSq: number; cx: number; cy: number; t: number; segLen: number } {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  let t = lenSq > 1e-10 ? ((px - ax) * abx + (py - ay) * aby) / lenSq : 0;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  return {
    distSq: (px - cx) * (px - cx) + (py - cy) * (py - cy),
    cx,
    cy,
    t,
    segLen: Math.sqrt(lenSq),
  };
}

interface TaggedCraftLine {
  pts: Point2D[];
  /** 0 = stitched seam/dart, 1 = leather hot edge-crease groove, 2 = apparel hem turn-up fold. */
  kind: 0 | 1 | 2;
  influenceMm: number;
  aoStrength: number;
}

/**
 * Computes per-vertex L2+L3 seam/dart/crease/hem proximity, micro-AO vertex colors,
 * cumulative arc lengths for seam puckering & stitch-tension dimpling, and 2D->3D tangent basis.
 */
function buildPanelCreaseProfile(
  pm: PanelMesh3D,
  panel: CompiledPanel,
  seamPolylinesMm: Point2D[][],
  openBoundaryChainsMm: Point2D[][],
  isLeather: boolean,
  isDenim: boolean,
): PanelSeamCreaseProfile {
  const vCount = pm.positions.length / 3;
  const coords = pm.panelCoordsMm;
  const weights = new Float32Array(vCount);
  const aoColors = new Float32Array(vCount * 3);
  const arcLengthMm = new Float32Array(vCount);
  const featureKind = new Uint8Array(vCount);
  const dir2dX = new Float32Array(vCount);
  const dir2dY = new Float32Array(vCount);
  const refTriV0 = new Int32Array(vCount).fill(-1);
  const refTriV1 = new Int32Array(vCount);
  const refTriV2 = new Int32Array(vCount);
  const refWeight1 = new Float32Array(vCount);
  const refWeight2 = new Float32Array(vCount);

  const seamInfluence = isLeather ? 9 : 12;
  const seamAo = isLeather ? 0.13 : 0.09;
  const allLines: TaggedCraftLine[] = [];

  for (const pts of seamPolylinesMm) {
    allLines.push({ pts, kind: 0, influenceMm: seamInfluence, aoStrength: seamAo });
  }
  if (pm.dartSlits) {
    for (const slit of pm.dartSlits) {
      const makeLeg = (verts: number[]) =>
        [slit.apexVertex, ...verts]
          .filter((v) => v * 2 + 1 < coords.length)
          .map((v) => ({ x: coords[v * 2], y: coords[v * 2 + 1] }));
      allLines.push({ pts: makeLeg(slit.leftLegVertices), kind: 0, influenceMm: 11, aoStrength: 0.09 });
      allLines.push({ pts: makeLeg(slit.rightLegVertices), kind: 0, influenceMm: 11, aoStrength: 0.09 });
    }
  }

  // L3 Leather Hand-Creased Edge Groove (French fileteuse line inset 2.3mm around entire cut perimeter!)
  const localOutline = toPanelLocalPoints(panel.outline, panel);
  const localSewOutline = toPanelLocalPoints(panel.sewOutline ?? panel.outline, panel);
  if (isLeather && localOutline.length >= 3) {
    const closedOutline = [...localOutline, localOutline[0]];
    const edgeCrease = offsetPolylineInward(closedOutline, localOutline, 2.3);
    allLines.push({ pts: edgeCrease, kind: 1, influenceMm: 3.4, aoStrength: 0.16 });
  }
  if (panel.gussetFold?.kind === 'accordion') {
    const cx = panel.width * 0.5;
    allLines.push({
      pts: [
        { x: cx, y: 2 },
        { x: cx, y: Math.max(4, panel.height - 2) },
      ],
      kind: 1,
      influenceMm: 9.0,
      aoStrength: 0.22,
    });
  }

  // L3 Apparel Pressed Hem / Opening Turn-Up Fold Line (inset 11mm along unstitched edges)
  if (!isLeather && openBoundaryChainsMm.length > 0) {
    for (const chain of openBoundaryChainsMm) {
      const hemFold = offsetPolylineInward(chain, localSewOutline, 11.0);
      allLines.push({ pts: hemFold, kind: 2, influenceMm: 7.5, aoStrength: 0.065 });
    }
  }

  const creaseStrength = isLeather ? 0.23 : 0.18;
  const puckerPitchMm = isLeather ? 3.85 : isDenim ? 24 : 17;
  const puckerAmplitude = isLeather ? 0.095 : isDenim ? 0.055 : 0.088;

  for (let v = 0; v < vCount; v += 1) {
    const px = coords[v * 2] ?? 0;
    const py = coords[v * 2 + 1] ?? 0;
    let bestWeight = 0;
    let bestAoDrop = 0;
    let nearX = px;
    let nearY = py;
    let bestArcS = 0;
    let bestKind: 0 | 1 | 2 = 0;

    for (const line of allLines) {
      const infSq = line.influenceMm * line.influenceMm;
      let cumS = 0;
      for (let i = 0; i + 1 < line.pts.length; i += 1) {
        const res = pointToSegment2D(
          px,
          py,
          line.pts[i].x,
          line.pts[i].y,
          line.pts[i + 1].x,
          line.pts[i + 1].y,
        );
        if (res.distSq < infSq) {
          const d = Math.sqrt(res.distSq);
          const t = 1 - d / line.influenceMm;
          const w = t * t;
          if (w > bestWeight) {
            bestWeight = w;
            bestAoDrop = line.aoStrength * w;
            nearX = res.cx;
            nearY = res.cy;
            bestArcS = cumS + res.t * res.segLen;
            bestKind = line.kind;
          }
        }
        cumS += res.segLen;
      }
    }

    if (bestWeight > 1e-4) {
      weights[v] = bestWeight;
      arcLengthMm[v] = bestArcS;
      featureKind[v] = bestKind;
      const dx = nearX - px;
      const dy = nearY - py;
      const dLen = Math.hypot(dx, dy);
      if (dLen > 1e-4) {
        dir2dX[v] = dx / dLen;
        dir2dY[v] = dy / dLen;
      }
      // Subtle warm burnished AO darkening in crease / groove / hem valley
      const ao = 1 - bestAoDrop;
      aoColors[v * 3] = ao;
      aoColors[v * 3 + 1] = ao * (bestKind === 1 ? 0.965 : 0.992);
      aoColors[v * 3 + 2] = ao * (bestKind === 1 ? 0.935 : 0.985);
    } else {
      aoColors[v * 3] = 1;
      aoColors[v * 3 + 1] = 1;
      aoColors[v * 3 + 2] = 1;
    }
  }

  // Bind one non-degenerate incident triangle per weighted vertex to map 2D crease dir -> 3D tangent in O(1)
  const idx = pm.indices;
  for (let t = 0; t < idx.length; t += 3) {
    const i0 = idx[t];
    const i1 = idx[t + 1];
    const i2 = idx[t + 2];
    const x0 = coords[i0 * 2];
    const y0 = coords[i0 * 2 + 1];
    const ux = coords[i1 * 2] - x0;
    const uy = coords[i1 * 2 + 1] - y0;
    const vx = coords[i2 * 2] - x0;
    const vy = coords[i2 * 2 + 1] - y0;
    const det = ux * vy - uy * vx;
    if (Math.abs(det) < 1e-6) continue;
    const invDet = 1 / det;

    for (const v of [i0, i1, i2]) {
      if (weights[v] <= 1e-4 || refTriV0[v] !== -1) continue;
      let dx = dir2dX[v];
      let dy = dir2dY[v];
      if (dx === 0 && dy === 0) {
        const cx = (x0 + coords[i1 * 2] + coords[i2 * 2]) / 3;
        const cy = (y0 + coords[i1 * 2 + 1] + coords[i2 * 2 + 1]) / 3;
        const ox = coords[v * 2] - cx;
        const oy = coords[v * 2 + 1] - cy;
        const oLen = Math.hypot(ox, oy) || 1;
        dx = ox / oLen;
        dy = oy / oLen;
      }
      refTriV0[v] = i0;
      refTriV1[v] = i1;
      refTriV2[v] = i2;
      refWeight1[v] = (dx * vy - dy * vx) * invDet;
      refWeight2[v] = (ux * dy - uy * dx) * invDet;
    }
  }

  return {
    weights,
    aoColors,
    arcLengthMm,
    featureKind,
    dir2dX,
    dir2dY,
    refTriV0,
    refTriV1,
    refTriV2,
    refWeight1,
    refWeight2,
    creaseStrength,
    isLeather,
    isDenim,
    puckerPitchMm,
    puckerAmplitude,
  };
}

/**
 * Extracts boundary edges (edges belonging to exactly one triangle) for building
 * a real physical thickness burnished leather edge rim.
 */
function extractBoundaryEdges(indices: number[]): Int32Array {
  const edgeMap = new Map<string, { a: number; b: number; count: number }>();
  for (let t = 0; t < indices.length; t += 3) {
    const tri = [indices[t], indices[t + 1], indices[t + 2]];
    for (let k = 0; k < 3; k += 1) {
      const a = tri[k];
      const b = tri[(k + 1) % 3];
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      const existing = edgeMap.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        edgeMap.set(key, { a, b, count: 1 });
      }
    }
  }
  const out: number[] = [];
  for (const e of edgeMap.values()) {
    if (e.count === 1) {
      out.push(e.a, e.b);
    }
  }
  return new Int32Array(out);
}

/**
 * Compiles all Layer 1 (3D barycentric stitches + pricking-iron punch holes) and
 * Layer 2 (seam crease profiles + true-thickness burnished leather edge rims) directly
 * from `LunarIr` and `PanelMesh3D[]` with zero hardcoded project names.
 */
export function compileCraftVisuals(
  ir: LunarIr | null,
  panelMeshes: PanelMesh3D[],
): CompiledCraftVisuals {
  const stitches: BoundStitchInstance[] = [];
  const punches: BoundPunchInstance[] = [];
  const hardware: BoundHardwareInstance[] = [];
  const tackButtons: BoundHardwareInstance[] = [];
  const grommets: BoundHardwareInstance[] = [];
  const dRings: BoundHardwareInstance[] = [];
  const zipperTracks: BoundZipperTrack[] = [];
  const closures: BoundClosureVisual[] = [];
  const creasesByPanel = new Map<string, PanelSeamCreaseProfile>();
  const leatherRims: LeatherEdgeRimSpec[] = [];
  const biasBindings: BiasBindingStripSpec[] = [];
  const seamBridges: SeamBridgeSpec[] = [];

  if (!ir || panelMeshes.length === 0) {
    return {
      stitches,
      punches,
      hardware,
      tackButtons,
      grommets,
      dRings,
      zipperTracks,
      closures,
      totalStitchInstances: 0,
      totalPunchInstances: 0,
      totalHardwareInstances: 0,
      totalTackButtonInstances: 0,
      totalGrommetInstances: 0,
      totalDRingInstances: 0,
      totalZipperToothInstances: 0,
      totalZipperSliderInstances: 0,
      creasesByPanel,
      leatherRims,
      biasBindings,
      seamBridges,
    };
  }

  const meshByPanel = new Map(panelMeshes.map((m) => [m.panelName, m]));
  const seamLinesByPanel = new Map<string, Point2D[][]>();
  for (const pm of panelMeshes) seamLinesByPanel.set(pm.panelName, []);

  // 1. Compile all IR seams into barycentric-bound 3D stitches (and pricking punches for leather)
  for (const seam of Object.values(ir.seams)) {
    const pathA = ir.paths[seam.pathA];
    const pathB = ir.paths[seam.pathB];
    const thread = seam.thread ? ir.threads[seam.thread] : null;
    const isLeatherSeam =
      seam.craftDomain === 'leather' || seam.type === 'saddle' || seam.type === 'box';
    const rawPitch = Number(
      (seam.plan as Record<string, unknown>)?.effectivePitchMm ??
        (seam.plan as Record<string, unknown>)?.pitchMm ??
        (isLeatherSeam ? 3.85 : 3.2),
    );
    const pitchMm = Math.max(2.6, Math.min(7.5, Number.isFinite(rawPitch) ? rawPitch : 3.6));
    const endMarginMm = isLeatherSeam ? 3.5 : 3.0;
    const threadDiaMm = thread?.diameter ?? (isLeatherSeam ? 0.8 : 0.3);

    const processPath = (path: typeof pathA | undefined) => {
      if (!path || path.points.length < 2) return;
      const panel = ir.panels[path.panel];
      const pm = meshByPanel.get(path.panel);
      if (!panel || !pm) return;

      const localPathPts = toPanelLocalPoints(path.points, panel);
      const localSewPoly = toPanelLocalPoints(panel.sewOutline ?? panel.outline, panel);
      seamLinesByPanel.get(path.panel)?.push(localPathPts);

      const mat = ir.materials[panel.material];
      const appearance = resolvePanelAppearance(ir, panel.name);
      const isLeather =
        isLeatherSeam || (mat?.profileRef ?? '').startsWith('leather.') || (mat?.thickness ?? 0) >= 1.1;
      const isDenim =
        !isLeather &&
        ((mat?.profileRef ?? '').includes('denim') ||
          (mat?.name ?? '').toLowerCase().includes('denim'));

      const threadHex = pickCraftThreadColorHex(
        seam,
        appearance.baseColorFactor,
        isLeather,
        isDenim,
      );
      const halfThickM = ((mat?.thickness ?? (isLeather ? 1.8 : 0.45)) * 0.001) * 0.5;

      // Determine stitch row offsets inward from the path (leather paths are already inset; zipper tape stitches sit 3.2mm inward)
      const rowOffsetsMm: number[] =
        seam.type === 'zipper'
          ? [3.2]
          : isLeather
            ? [0]
            : isDenim || seam.type === 'french' || seam.type === 'flat_felled'
              ? [2.4, 6.2] // Classic twin-needle topstitching!
              : [1.8];

      // Visual thread radius in meters (slightly boosted for legibility at 1.2m studio camera distance)
      const radiusM = isLeather
        ? Math.max(0.00075, threadDiaMm * 0.001 * 0.95)
        : isDenim
          ? Math.max(0.00055, threadDiaMm * 0.001 * 1.45)
          : Math.max(0.00042, threadDiaMm * 0.001 * 1.35);

      const normalOffsetM = isLeather ? halfThickM + radiusM * 0.08 : 0.00032;
      const slantRad = isLeather ? (14 * Math.PI) / 180 : 0;

      for (const rowOffMm of rowOffsetsMm) {
        const shifted = offsetPolylineInward(localPathPts, localSewPoly, rowOffMm);
        const samples = resamplePolylineMm(shifted, pitchMm, endMarginMm);
        if (samples.length < 2) continue;

        const boundPts = samples.map((pt) => bindPoint2DToMesh(pm, pt.x, pt.y));
        for (let k = 0; k < boundPts.length - 1; k += 1) {
          const a = boundPts[k];
          const b = boundPts[k + 1];
          if (!a || !b) continue;
          stitches.push({
            panelName: panel.name,
            start: a,
            end: b,
            radiusM,
            normalOffsetM,
            bothFaces: isLeather,
            slantRad,
            colorHex: threadHex,
            kind: isLeather ? 'saddle' : isDenim || seam.type === 'french' ? 'topstitch' : 'plain',
          });

          // L4 Authentic Leather Saddle-Stitch Backtack Reinforcement (first 2 & last 2 stitches double-locked!)
          if (
            isLeather &&
            boundPts.length >= 6 &&
            (k <= 1 || k >= boundPts.length - 3)
          ) {
            stitches.push({
              panelName: panel.name,
              start: a,
              end: b,
              radiusM: radiusM * 1.18,
              normalOffsetM: normalOffsetM + radiusM * 0.24,
              bothFaces: true,
              slantRad: slantRad * 0.7,
              colorHex: threadHex,
              kind: 'backtack',
            });
          }
        }

        // Leather French pricking-iron punch holes at each stitch puncture
        if (isLeather && seam.type !== 'zipper') {
          for (let k = 0; k < boundPts.length; k += 1) {
            const p = boundPts[k];
            const tanPt = boundPts[k + 1] ?? boundPts[k - 1];
            if (!p || !tanPt) continue;
            punches.push({
              panelName: panel.name,
              point: p,
              tangentPt: tanPt,
              radiusM: Math.max(0.0007, radiusM * 0.92),
              normalOffsetM: halfThickM + 0.00008,
              bothFaces: true,
            });
          }
        }
      }
    };

    // For first-class `attach_to` lap seams (`pathB.kind === 'attach_guide'`), render exterior
    // topstitching cleanly on the visible outer patch (`pathA`) only — avoid duplicate ghost stitches on the host!
    const isAttachGuideLap = seam.construction === 'lap' && pathB?.kind === 'attach_guide';
    processPath(pathA);
    if (!isAttachGuideLap) {
      processPath(pathB);
    }

    // Compile first-class 3D metal zipper teeth + fabric zipper tape bridge + slider for `seam.type === 'zipper'`
    if (seam.type === 'zipper' && pathA && pathB && pathA.points.length >= 2 && pathB.points.length >= 2) {
      const pmA = meshByPanel.get(pathA.panel);
      const pmB = meshByPanel.get(pathB.panel);
      const panA = ir.panels[pathA.panel];
      const panB = ir.panels[pathB.panel];
      if (pmA && pmB && panA && panB) {
        const plan = seam.plan as Record<string, number | string | undefined>;
        const gaugeMm = Number(plan.gaugeMm ?? 5);
        const teethPitchMm = Math.max(2.6, Number(plan.teethPitchMm ?? 3.1));
        const sliderFraction = Number(plan.sliderFraction ?? 0.72);
        const finishHexStr = String(plan.finishHex ?? '#C59A4B');
        const finishHex = Number.parseInt(finishHexStr.replace('#', ''), 16) || 0xc59a4b;

        const localA = toPanelLocalPoints(pathA.points, panA);
        const localB = toPanelLocalPoints(pathB.points, panB);
        const lenMm = Math.hypot(
          localA[localA.length - 1].x - localA[0].x,
          localA[localA.length - 1].y - localA[0].y,
        );
        const toothCount = Math.max(8, Math.min(120, Math.round(lenMm / teethPitchMm)));
        const resA = resamplePolylineExactCount(localA, toothCount);
        const resB = resamplePolylineExactCount(localB, toothCount);
        const boundA = resA.map((pt) => bindPoint2DToMesh(pmA, pt.x, pt.y));
        const boundB = resB.map((pt) => bindPoint2DToMesh(pmB, pt.x, pt.y));
        if (boundA.every(Boolean) && boundB.every(Boolean)) {
          const validA = boundA as BoundSurfacePoint[];
          let validB = boundB as BoundSurfacePoint[];
          const dSame = dist3dBound(validA[0], pmA.positions, validB[0], pmB.positions);
          const dFlip = dist3dBound(
            validA[0],
            pmA.positions,
            validB[validB.length - 1],
            pmB.positions,
          );
          if (dFlip < dSame) validB = [...validB].reverse();

          zipperTracks.push({
            seamName: seam.name,
            panelA: pathA.panel,
            panelB: pathB.panel,
            pairsA: validA,
            pairsB: validB,
            gaugeM: gaugeMm * 0.001,
            sliderFraction,
            colorHex: finishHex,
          });
          // Recessed dark woven zipper tape backing right underneath the interlocking brass teeth
          seamBridges.push({
            seamName: seam.name,
            panelA: pathA.panel,
            panelB: pathB.panel,
            pairsA: validA,
            pairsB: validB,
            colorHex: 0x241914,
            isLeather: true,
          });
        }
      }
    }

    // Compile watertight Seam Valley Bridge Strip for stitched butt apparel seams (skip lap / patch-pocket seams!)
    if (
      !isLeatherSeam &&
      seam.construction !== 'lap' &&
      pathA &&
      pathB &&
      pathA.points.length >= 2 &&
      pathB.points.length >= 2
    ) {
      const pmA = meshByPanel.get(pathA.panel);
      const pmB = meshByPanel.get(pathB.panel);
      const panA = ir.panels[pathA.panel];
      const panB = ir.panels[pathB.panel];
      if (pmA && pmB && panA && panB) {
        const localA = toPanelLocalPoints(pathA.points, panA);
        const localB = toPanelLocalPoints(pathB.points, panB);
        const samplesA = resamplePolylineMm(localA, 8.0, 0);
        const samplesB = resamplePolylineMm(localB, 8.0, 0);
        const count = Math.min(samplesA.length, samplesB.length);
        if (count >= 2) {
          const resA = resamplePolylineExactCount(localA, count);
          const resB = resamplePolylineExactCount(localB, count);
          const boundA = resA.map((pt) => bindPoint2DToMesh(pmA, pt.x, pt.y));
          const boundB = resB.map((pt) => bindPoint2DToMesh(pmB, pt.x, pt.y));
          if (boundA.every(Boolean) && boundB.every(Boolean)) {
            const validA = boundA as BoundSurfacePoint[];
            let validB = boundB as BoundSurfacePoint[];
            const dSame = dist3dBound(validA[0], pmA.positions, validB[0], pmB.positions);
            const dFlip = dist3dBound(
              validA[0],
              pmA.positions,
              validB[validB.length - 1],
              pmB.positions,
            );
            if (dFlip < dSame) validB = [...validB].reverse();

            const app = resolvePanelAppearance(ir, panA.name);
            const [r, g, b] = app.baseColorFactor;
            const bridgeColor = new THREE.Color().setRGB(r * 0.72, g * 0.72, b * 0.74).getHex();
            seamBridges.push({
              seamName: seam.name,
              panelA: pathA.panel,
              panelB: pathB.panel,
              pairsA: validA,
              pairsB: validB,
              colorHex: bridgeColor,
              isLeather: false,
            });
          }
        }
      }
    }
  }

  // 2b. STRICTLY Authoritative Hardware & Reinforcements from `ir.hardware`!
  // Single Source of Truth: hardware ONLY renders in 3D when explicitly authored in `.lunar`
  // (matching 2D SVG/DXF HARDWARE layer & BOM 1:1 with zero implicit/phantom hardware!).
  for (const hw of Object.values(ir.hardware ?? {})) {
    const panel = ir.panels[hw.panel];
    const pm = meshByPanel.get(hw.panel);
    if (!panel || !pm) continue;
    const mat = ir.materials[panel.material];
    const isLeather = (mat?.profileRef ?? '').startsWith('leather.') || (mat?.thickness ?? 0) >= 1.1;
    const halfThickM = ((mat?.thickness ?? (isLeather ? 1.8 : 0.45)) * 0.001) * 0.5;
    const colorNum = new THREE.Color(hw.colorHex).getHex();

    if (hw.kind === 'buttonhole') {
      // Stitched keyhole buttonhole perimeter loop (parallel lip stitches + circular keyhole eye + tail bar-tack)
      const halfL = hw.lengthMm * 0.5;
      const lipOffset = Math.max(1.3, hw.diameterMm * 0.32);
      const ux = Math.cos(hw.angleRad);
      const uy = Math.sin(hw.angleRad);
      const px = -uy;
      const py = ux;
      const segs = Math.max(6, Math.round(hw.lengthMm / 2.2));
      const nOff = isLeather ? halfThickM + 0.0003 : 0.00046;
      // Top & bottom satin lip rails
      for (const side of [-1, 1]) {
        for (let k = 0; k < segs; k += 1) {
          const s0 = -halfL + (k / segs) * hw.lengthMm;
          const s1 = -halfL + ((k + 1) / segs) * hw.lengthMm;
          const a = bindPoint2DToMesh(pm, hw.localX + ux * s0 + px * (lipOffset * side), hw.localY + uy * s0 + py * (lipOffset * side));
          const b = bindPoint2DToMesh(pm, hw.localX + ux * s1 + px * (lipOffset * side), hw.localY + uy * s1 + py * (lipOffset * side));
          if (a && b) {
            stitches.push({
              panelName: panel.name,
              start: a,
              end: b,
              radiusM: 0.00056,
              normalOffsetM: nOff,
              bothFaces: hw.bothFaces,
              slantRad: 0,
              colorHex: colorNum,
              kind: 'bartack',
            });
          }
        }
      }
      // Tail bar-tack & front keyhole cap
      for (const endSign of [-1, 1]) {
        const ex = hw.localX + ux * (halfL * endSign);
        const ey = hw.localY + uy * (halfL * endSign);
        const a = bindPoint2DToMesh(pm, ex - px * lipOffset, ey - py * lipOffset);
        const b = bindPoint2DToMesh(pm, ex + px * lipOffset, ey + py * lipOffset);
        if (a && b) {
          stitches.push({
            panelName: panel.name,
            start: a,
            end: b,
            radiusM: 0.00062,
            normalOffsetM: nOff + 0.00008,
            bothFaces: hw.bothFaces,
            slantRad: 0,
            colorHex: colorNum,
            kind: 'bartack',
          });
        }
      }
    } else if (hw.kind === 'bartack') {
      const halfW = Math.max(1.2, hw.diameterMm * 0.5);
      const ux = Math.cos(hw.angleRad);
      const uy = Math.sin(hw.angleRad);
      const px = -uy;
      const py = ux;
      const numBars = Math.max(4, Math.min(8, Math.round(hw.lengthMm / 1.4)));
      for (let b = 0; b < numBars; b += 1) {
        const frac = numBars > 1 ? b / (numBars - 1) - 0.5 : 0;
        const cx = hw.localX + ux * (frac * hw.lengthMm);
        const cy = hw.localY + uy * (frac * hw.lengthMm);
        const bStart = bindPoint2DToMesh(pm, cx - px * halfW, cy - py * halfW);
        const bEnd = bindPoint2DToMesh(pm, cx + px * halfW, cy + py * halfW);
        if (bStart && bEnd) {
          stitches.push({
            panelName: panel.name,
            start: bStart,
            end: bEnd,
            radiusM: 0.00058,
            normalOffsetM: isLeather ? halfThickM + 0.0003 : 0.00048,
            bothFaces: hw.bothFaces,
            slantRad: 0,
            colorHex: colorNum,
            kind: 'bartack',
          });
        }
      }
    } else {
      const rPt = bindPoint2DToMesh(pm, hw.localX, hw.localY);
      const tanX = hw.localX + Math.cos(hw.angleRad) * 4;
      const tanY = hw.localY + Math.sin(hw.angleRad) * 4;
      const rTan = bindPoint2DToMesh(pm, tanX, tanY) ?? bindPoint2DToMesh(pm, hw.localX + 3, hw.localY);
      if (rPt && rTan) {
        const radiusM = Math.max(0.0025, hw.diameterMm * 0.5 * 0.001);
        const inst: BoundHardwareInstance = {
          panelName: panel.name,
          point: rPt,
          tangentPt: rTan,
          radiusM,
          heightM:
            hw.kind === 'd_ring'
              ? Math.max(0.0044, radiusM * 0.42)
              : hw.kind === 'tack_button'
                ? Math.max(0.0034, radiusM * 0.45)
                : hw.kind === 'grommet'
                  ? Math.max(0.0016, radiusM * 0.28)
                  : Math.max(0.0018, radiusM * 0.58),
          normalOffsetM:
            hw.kind === 'd_ring'
              ? halfThickM + 0.0036
              : isLeather
                ? halfThickM + 0.00022
                : 0.00055,
          bothFaces: hw.bothFaces,
          colorHex: colorNum,
          kind:
            hw.kind === 'd_ring'
              ? 'd_ring'
              : hw.kind === 'tack_button'
                ? 'tack_button'
                : hw.kind === 'grommet'
                  ? 'grommet'
                  : hw.kind === 'stud'
                    ? 'stud'
                    : 'rivet',
        };
        if (hw.kind === 'd_ring') dRings.push(inst);
        else if (hw.kind === 'tack_button') tackButtons.push(inst);
        else if (hw.kind === 'grommet') grommets.push(inst);
        else hardware.push(inst);
      }
    }
  }

  // 1c. First-class paired closures (`turn_lock` / `tuck_lock` / `magnetic_snap` / `button` / `tack_button` / `tri_glide`) bound to BOTH panels
  for (const cl of Object.values(ir.closures ?? {})) {
      const pmA = meshByPanel.get(cl.panelA);
      const pmB = meshByPanel.get(cl.panelB);
      const panelA = ir.panels[cl.panelA];
      const panelB = ir.panels[cl.panelB];
      if (!pmA || !pmB || !panelA || !panelB) continue;

      const adjustRangeMm = Math.max(0, cl.adjustRangeMm ?? 0);
      const halfAdjustMm = adjustRangeMm * 0.5;
      const slotCount =
        cl.kind === 'tri_glide'
          ? 0
          : adjustRangeMm > 1e-3
            ? Math.max(1, Math.min(7, cl.slots ?? 3))
            : 1;
      const axisAngle = cl.adjustAxisAngleRad ?? cl.angleRad;
      const axX = Math.cos(axisAngle);
      const axY = Math.sin(axisAngle);
      const initOffsetMm = Math.max(
        -halfAdjustMm,
        Math.min(halfAdjustMm, cl.activeOffsetMm ?? 0),
      );

      // For `tri_glide`, align local +X along the strap travel axis so +Z spans across the full strap width!
      const tangentAngle = cl.kind === 'tri_glide' ? axisAngle : cl.angleRad;
      const ca = Math.cos(tangentAngle);
      const sa = Math.sin(tangentAngle);
      const bindSlotSample = (offsetMm: number): BoundClosureTrackSample | null => {
        const lx = cl.localXA + axX * offsetMm;
        const ly = cl.localYA + axY * offsetMm;
        const pt = bindPoint2DToMesh(pmA, lx, ly);
        if (!pt) return null;
        const tan =
          bindPoint2DToMesh(pmA, lx + ca * 3.5, ly + sa * 3.5) ??
          bindPoint2DToMesh(pmA, lx + ca * 1.5, ly + sa * 1.5) ??
          bindPoint2DToMesh(pmA, lx - ca * 3.5, ly - sa * 3.5) ??
          pt;
        return { offsetMm, point: pt, tangent: tan };
      };

      const initSampleA = bindSlotSample(initOffsetMm);
      const ptB = bindPoint2DToMesh(pmB, cl.localXB, cl.localYB);
      if (!initSampleA || !ptB) continue;
      const ptA = initSampleA.point;
      const tanA = initSampleA.tangent;

      const tanB =
        bindPoint2DToMesh(pmB, cl.localXB + ca * 4.0, cl.localYB + sa * 4.0) ??
        bindPoint2DToMesh(pmB, cl.localXB - ca * 4.0, cl.localYB - sa * 4.0) ??
        ptB;

      // Pre-bind discrete keyhole slots and dense track samples for live 60fps length sliding
      const slotOffsets: number[] = [];
      if (adjustRangeMm > 1e-3 && slotCount > 1) {
        for (let s = 0; s < slotCount; s += 1) {
          slotOffsets.push(-halfAdjustMm + (s / (slotCount - 1)) * adjustRangeMm);
        }
      } else {
        slotOffsets.push(initOffsetMm);
      }

      const slotPointsA: BoundClosureTrackSample[] = [];
      let trackSamplesA: BoundClosureTrackSample[] | undefined;
      if (adjustRangeMm > 1e-3) {
        for (const off of slotOffsets) {
          const sample = bindSlotSample(off);
          if (sample) slotPointsA.push(sample);
        }
        const offsetSet = new Set<number>(slotOffsets.map((o) => Math.round(o * 100) / 100));
        // For `tri_glide`, extend track samples 24mm backward past `-halfAdjustMm` so the incoming
        // strap bridge always anchors smoothly inside solid unmasked `panelA` cloth even at max Tight!
        const minTrackOff = cl.kind === 'tri_glide' ? -halfAdjustMm - 24 : -halfAdjustMm;
        const trackSpanMm = halfAdjustMm - minTrackOff;
        const denseSteps = Math.max(8, Math.ceil(trackSpanMm / 2.0));
        for (let k = 0; k <= denseSteps; k += 1) {
          const off = minTrackOff + (k / denseSteps) * trackSpanMm;
          offsetSet.add(Math.round(off * 100) / 100);
        }
        offsetSet.add(Math.round(initOffsetMm * 100) / 100);
        const sortedOffsets = [...offsetSet].sort((a, b) => a - b);
        trackSamplesA = [];
        for (const off of sortedOffsets) {
          const sample = bindSlotSample(off);
          if (sample) trackSamplesA.push(sample);
        }
      }

      // Determine Stage-A outward normal orientation so B's outward face points toward A,
      // and A's outward face points away from B (exterior of flap!)
      const evalStageAPt = (pm: PanelMesh3D, bp: BoundSurfacePoint): THREE.Vector3 =>
        new THREE.Vector3(
          bp.b0 * pm.positions[bp.triV0 * 3] +
            bp.b1 * pm.positions[bp.triV1 * 3] +
            bp.b2 * pm.positions[bp.triV2 * 3],
          bp.b0 * pm.positions[bp.triV0 * 3 + 1] +
            bp.b1 * pm.positions[bp.triV1 * 3 + 1] +
            bp.b2 * pm.positions[bp.triV2 * 3 + 1],
          bp.b0 * pm.positions[bp.triV0 * 3 + 2] +
            bp.b1 * pm.positions[bp.triV1 * 3 + 2] +
            bp.b2 * pm.positions[bp.triV2 * 3 + 2],
        );
      const evalStageANorm = (pm: PanelMesh3D, bp: BoundSurfacePoint): THREE.Vector3 => {
        const i0 = bp.triV0 * 3, i1 = bp.triV1 * 3, i2 = bp.triV2 * 3;
        const a = new THREE.Vector3(pm.positions[i0], pm.positions[i0 + 1], pm.positions[i0 + 2]);
        const b = new THREE.Vector3(pm.positions[i1], pm.positions[i1 + 1], pm.positions[i1 + 2]);
        const c = new THREE.Vector3(pm.positions[i2], pm.positions[i2 + 1], pm.positions[i2 + 2]);
        return b.sub(a).cross(c.sub(a)).normalize();
      };
      const wA = evalStageAPt(pmA, ptA);
      const wB = evalStageAPt(pmB, ptB);
      const nA = evalStageANorm(pmA, ptA);
      const nB = evalStageANorm(pmB, ptB);
      const bToA = wA.clone().sub(wB);
      // For `tri_glide` sliders on draped garments where Stage-A `wA` and `wB` may sit >15mm apart tangentially,
      // orient `signB` strictly outward away from `pmB`'s 3D volume centroid so it NEVER flips inward!
      let signB: 1 | -1 = nB.dot(bToA) >= 0 ? 1 : -1;
      let signA: 1 | -1 = nA.dot(bToA) >= 0 ? 1 : -1;
      if (cl.kind === 'tri_glide' && pmB.positions.length >= 9) {
        let cx = 0;
        let cy = 0;
        let cz = 0;
        const nVerts = pmB.positions.length / 3;
        for (let vi = 0; vi < nVerts; vi += 1) {
          cx += pmB.positions[vi * 3];
          cy += pmB.positions[vi * 3 + 1];
          cz += pmB.positions[vi * 3 + 2];
        }
        cx /= nVerts;
        cy /= nVerts;
        cz /= nVerts;
        const radialB = new THREE.Vector3(wB.x - cx, wB.y - cy, wB.z - cz);
        if (radialB.lengthSq() > 1e-6) {
          signB = nB.dot(radialB) >= 0 ? 1 : -1;
        }
        const radialA = new THREE.Vector3(wA.x - cx, wA.y - cy, wA.z - cz);
        if (radialA.lengthSq() > 1e-6) {
          signA = nA.dot(radialA) >= 0 ? 1 : -1;
        }
      }

      const matA = ir.materials[panelA.material];
      const matB = ir.materials[panelB.material];
      const appA = resolvePanelAppearance(ir, panelA.name);
      const textureScaleMmA = appA?.surface?.textureScaleMm ?? 20;
      const halfA = Math.max(0.0006, ((matA?.thickness ?? 1.3) * 0.5) * 0.001);
      const halfB = Math.max(0.0006, ((matB?.thickness ?? 1.3) * 0.5) * 0.001);
      const colorNum = Number.parseInt(cl.colorHex.replace('#', ''), 16) || 0xdcb360;

      // For `tri_glide` closures: auto-detect exact 2D travel direction `(tailDirBX, tailDirBY)` on `panelB`
      // matching `panelA`'s 3D strap direction, pre-bind conformal barycentric surface spine along `panelB`,
      // and compile 3D Part-A (4-edge Box-X Anchor Tab) + Part-B (Belt-Keeper Loop Bar-Tack) stitches!
      let tailDirBX: number | undefined;
      let tailDirBY: number | undefined;
      let tailSpineB: BoundTriGlideSpineSample[] | undefined;
      let beltLoopAnchorB: BoundClosureTrackSample | undefined;
      let buckleProbesB: BoundSurfacePoint[] | undefined;
      let bindingColorHexA: number | undefined;
      let bindingWidthMmA: number | undefined;
      if (cl.kind === 'tri_glide') {
        if (panelA.edgeFinish?.kind === 'bias_bound') {
          const bindColor = panelA.edgeFinish.color ?? '#C9AE84';
          bindingColorHexA = Number.parseInt(bindColor.replace('#', ''), 16) || 0xc9ae84;
          bindingWidthMmA = panelA.edgeFinish.widthMm ?? 9;
        }
        const wTanA = evalStageAPt(pmA, tanA);
        const dirA3D = wTanA.sub(wA);
        if (dirA3D.lengthSq() > 1e-10) dirA3D.normalize();

        const epsMm = 4.0;
        const bpXPlus = bindPoint2DToMesh(pmB, cl.localXB + epsMm, cl.localYB);
        const bpXMinus = bindPoint2DToMesh(pmB, cl.localXB - epsMm, cl.localYB);
        const bpYPlus = bindPoint2DToMesh(pmB, cl.localXB, cl.localYB + epsMm);
        const bpYMinus = bindPoint2DToMesh(pmB, cl.localXB, cl.localYB - epsMm);
        const dPdx =
          bpXPlus && bpXMinus
            ? evalStageAPt(pmB, bpXPlus).sub(evalStageAPt(pmB, bpXMinus)).multiplyScalar(1 / (2 * epsMm))
            : bpXPlus
              ? evalStageAPt(pmB, bpXPlus).sub(wB).multiplyScalar(1 / epsMm)
              : bpXMinus
                ? wB.clone().sub(evalStageAPt(pmB, bpXMinus)).multiplyScalar(1 / epsMm)
                : new THREE.Vector3();
        const dPdy =
          bpYPlus && bpYMinus
            ? evalStageAPt(pmB, bpYPlus).sub(evalStageAPt(pmB, bpYMinus)).multiplyScalar(1 / (2 * epsMm))
            : bpYPlus
              ? evalStageAPt(pmB, bpYPlus).sub(wB).multiplyScalar(1 / epsMm)
              : bpYMinus
                ? wB.clone().sub(evalStageAPt(pmB, bpYMinus)).multiplyScalar(1 / epsMm)
                : new THREE.Vector3();

        let bx = dirA3D.dot(dPdx);
        let by = dirA3D.dot(dPdy);
        const bLen = Math.hypot(bx, by);
        if (bLen > 1e-6) {
          bx /= bLen;
          by /= bLen;
        } else {
          bx = -axX;
          by = -axY;
        }
        if (Math.abs(bx) > 0.978) {
          bx = Math.sign(bx);
          by = 0;
        } else if (Math.abs(by) > 0.978) {
          bx = 0;
          by = Math.sign(by);
        }
        tailDirBX = bx;
        tailDirBY = by;

        // Pre-bind dense 4mm barycentric spine along `panelB`'s exterior from s = -14mm to +172mm!
        const spine: BoundTriGlideSpineSample[] = [];
        for (let sMm = -14; sMm <= 172; sMm += 4) {
          const sx = cl.localXB + bx * sMm;
          const sy = cl.localYB + by * sMm;
          const bp = bindPoint2DToMesh(pmB, sx, sy);
          if (bp) {
            spine.push({ sMm, point: bp });
          } else if (sMm > 12) {
            break;
          }
        }
        if (spine.length >= 2) {
          tailSpineB = spine;
        }

        // Bind Part-B sewn fabric belt-keeper loop frame proportionally past the buckle (`20..29mm`)!
        const keeperDistMm = Math.round(Math.max(20, Math.min(29, (cl.hardwareLengthMm ?? 24) * 1.25)));
        const kx = cl.localXB + bx * keeperDistMm;
        const ky = cl.localYB + by * keeperDistMm;
        const kPt = bindPoint2DToMesh(pmB, kx, ky);
        const kTan =
          bindPoint2DToMesh(pmB, kx + bx * 4.0, ky + by * 4.0) ??
          bindPoint2DToMesh(pmB, kx + bx * 2.0, ky + by * 2.0);
        if (kPt && kTan) {
          beltLoopAnchorB = { offsetMm: keeperDistMm, point: kPt, tangent: kTan };
        }

        // Helper to emit crisp 3D reinforcement stitch lines directly on `panelB`'s exterior!
        const btx = -by;
        const bty = bx;
        const stitchHex = 0xcbb98c; // warm tailored Barbour-style contrast reinforcement thread
        const emitReinforceLine = (
          s0: number,
          lat0: number,
          s1: number,
          lat1: number,
          liftM: number,
          pitchMm = 3.0,
          radM = 0.0005,
        ) => {
          const segDist = Math.hypot(s1 - s0, lat1 - lat0);
          const steps = Math.max(2, Math.round(segDist / pitchMm));
          for (let k = 0; k < steps; k += 1) {
            const f0 = k / steps;
            const f1 = (k + 1) / steps;
            const p0x = cl.localXB + bx * (s0 + (s1 - s0) * f0) + btx * (lat0 + (lat1 - lat0) * f0);
            const p0y = cl.localYB + by * (s0 + (s1 - s0) * f0) + bty * (lat0 + (lat1 - lat0) * f0);
            const p1x = cl.localXB + bx * (s0 + (s1 - s0) * f1) + btx * (lat0 + (lat1 - lat0) * f1);
            const p1y = cl.localYB + by * (s0 + (s1 - s0) * f1) + bty * (lat0 + (lat1 - lat0) * f1);
            const a = bindPoint2DToMesh(pmB, p0x, p0y);
            const b = bindPoint2DToMesh(pmB, p1x, p1y);
            if (a && b) {
              stitches.push({
                panelName: panelB.name,
                start: a,
                end: b,
                radiusM: radM,
                normalOffsetM: liftM,
                bothFaces: false,
                slantRad: 0,
                colorHex: stitchHex,
                kind: 'bartack',
                normalSign: signB,
              });
            }
          }
        };

        // Part A: Four-edge Box-X Anchor Tab stitching (`四边缝 + 交叉加固缝`) framing the brass buckle on `panelB`!
        const halfLMm = Math.max(6, (cl.hardwareLengthMm ?? 26) * 0.5);
        const halfWMm = Math.max(9, (cl.hardwareWidthMm ?? cl.diameterMm ?? 46) * 0.5);
        // Bind 8 perimeter surface probes covering the rigid brass `日` frame corners & mid-bars for Curvature Sagitta Auto-Lift!
        const probes: BoundSurfacePoint[] = [];
        const probeOffsets: Array<[number, number]> = [
          [-halfLMm, -halfWMm],
          [halfLMm, -halfWMm],
          [halfLMm, halfWMm],
          [-halfLMm, halfWMm],
          [-halfLMm, 0],
          [halfLMm, 0],
          [0, -halfWMm],
          [0, halfWMm],
        ];
        for (const [ps, pl] of probeOffsets) {
          const pr = bindPoint2DToMesh(pmB, cl.localXB + bx * ps + btx * pl, cl.localYB + by * ps + bty * pl);
          if (pr) probes.push(pr);
        }
        if (probes.length > 0) buckleProbesB = probes;
        const padHalfL = halfLMm * 1.12;
        const padHalfW = halfWMm * 0.88;
        const padLiftM = 0.00126; // sits cleanly right atop the 1.13mm sewn Anchor Tab pad!
        emitReinforceLine(-padHalfL, -padHalfW, padHalfL, -padHalfW, padLiftM, 2.8, 0.00050);
        emitReinforceLine(padHalfL, -padHalfW, padHalfL, padHalfW, padLiftM, 2.8, 0.00050);
        emitReinforceLine(padHalfL, padHalfW, -padHalfL, padHalfW, padLiftM, 2.8, 0.00050);
        emitReinforceLine(-padHalfL, padHalfW, -padHalfL, -padHalfW, padLiftM, 2.8, 0.00050);
        emitReinforceLine(-padHalfL + 1.5, -padHalfW + 1.5, padHalfL - 1.5, padHalfW - 1.5, padLiftM, 3.2, 0.00046);
        emitReinforceLine(-padHalfL + 1.5, padHalfW - 1.5, padHalfL - 1.5, -padHalfW + 1.5, padLiftM, 3.2, 0.00046);

        // Part B: Sewn fabric Belt-Keeper Loop bar-tack stitches at both anchored feet (`s = +44mm`)!
        if (beltLoopAnchorB) {
          const loopFootLat = halfWMm * 0.90;
          const loopHalfLen = 5.4;
          const loopFootLiftM = 0.00132;
          for (const latSide of [-1, 1]) {
            emitReinforceLine(
              keeperDistMm - loopHalfLen,
              latSide * loopFootLat,
              keeperDistMm + loopHalfLen,
              latSide * loopFootLat,
              loopFootLiftM,
              2.2,
              0.00055,
            );
          }
        }
      }

      closures.push({
        name: cl.name,
        kind: cl.kind,
        panelA: cl.panelA,
        pointA: ptA,
        tangentA: tanA,
        panelB: cl.panelB,
        pointB: ptB,
        tangentB: tanB,
        radiusM: Math.max(0.005, cl.diameterMm * 0.5 * 0.001),
        ...(cl.hardwareWidthMm !== undefined
          ? { widthM: Math.max(0.014, cl.hardwareWidthMm * 0.001) }
          : {}),
        ...(cl.hardwareLengthMm !== undefined
          ? { lengthM: Math.max(0.012, cl.hardwareLengthMm * 0.001) }
          : {}),
        normalOffsetAM: halfA + 0.00025,
        normalOffsetBM: halfB + 0.00025,
        signA,
        signB,
        colorHex: colorNum,
        initiallyClosed: cl.initiallyClosed,
        ...(adjustRangeMm > 1e-3 ? { adjustRangeMm, slots: slotCount, trackSamplesA, slotPointsA } : {}),
        activeOffsetMm: initOffsetMm,
        stackThicknessMm: cl.stackThicknessMm,
        localXA: cl.localXA,
        localYA: cl.localYA,
        localXB: cl.localXB,
        localYB: cl.localYB,
        adjustAxisAngleRad: axisAngle,
        ...(cl.baseWorkingLengthMm !== undefined ? { baseWorkingLengthMm: cl.baseWorkingLengthMm } : {}),
        ...(cl.cutLengthMm !== undefined ? { cutLengthMm: cl.cutLengthMm } : {}),
        ...(tailSpineB ? { tailSpineB } : {}),
        ...(beltLoopAnchorB ? { beltLoopAnchorB } : {}),
        ...(tailDirBX !== undefined ? { tailDirBX, tailDirBY } : {}),
        ...(buckleProbesB ? { buckleProbesB } : {}),
        ...(bindingColorHexA !== undefined ? { bindingColorHexA, bindingWidthMmA } : {}),
        textureScaleMmA,
      });

      // For garment button & metal tack_button closures, compile authentic stitched keyhole
      // buttonhole perimeters for EVERY slot along the adjustment track on `panelA`!
      if (cl.kind === 'button' || cl.kind === 'tack_button') {
        const bhLen = Math.max(cl.diameterMm + 3.5, cl.holeDiameterMm);
        const halfL = bhLen * 0.5;
        const lipOffset = Math.max(1.4, cl.diameterMm * 0.14);
        const ux = Math.cos(cl.angleRad);
        const uy = Math.sin(cl.angleRad);
        const px = -uy;
        const py = ux;
        const segs = Math.max(6, Math.round(bhLen / 2.2));
        const nOff = 0.00048;
        const threadHex = cl.kind === 'tack_button' ? 0xd4a44a : 0xd9a441;
        const bothSides = cl.kind === 'tack_button';
        for (const slotOff of slotOffsets) {
          const cx = cl.localXA + axX * slotOff;
          const cy = cl.localYA + axY * slotOff;
          for (const side of [-1, 1]) {
            for (let k = 0; k < segs; k += 1) {
              const s0 = -halfL + (k / segs) * bhLen;
              const s1 = -halfL + ((k + 1) / segs) * bhLen;
              const a = bindPoint2DToMesh(
                pmA,
                cx + ux * s0 + px * (lipOffset * side),
                cy + uy * s0 + py * (lipOffset * side),
              );
              const b = bindPoint2DToMesh(
                pmA,
                cx + ux * s1 + px * (lipOffset * side),
                cy + uy * s1 + py * (lipOffset * side),
              );
              if (a && b) {
                stitches.push({
                  panelName: panelA.name,
                  start: a,
                  end: b,
                  radiusM: cl.kind === 'tack_button' ? 0.00058 : 0.00054,
                  normalOffsetM: nOff,
                  bothFaces: bothSides,
                  slantRad: 0,
                  colorHex: threadHex,
                  kind: 'bartack',
                });
              }
            }
          }
          for (const endSign of [-1, 1]) {
            const ex = cx + ux * (halfL * endSign);
            const ey = cy + uy * (halfL * endSign);
            const a = bindPoint2DToMesh(pmA, ex - px * lipOffset, ey - py * lipOffset);
            const b = bindPoint2DToMesh(pmA, ex + px * lipOffset, ey + py * lipOffset);
            if (a && b) {
              stitches.push({
                panelName: panelA.name,
                start: a,
                end: b,
                radiusM: cl.kind === 'tack_button' ? 0.00064 : 0.0006,
                normalOffsetM: nOff + 0.00008,
                bothFaces: bothSides,
                slantRad: 0,
                colorHex: threadHex,
                kind: 'bartack',
              });
            }
          }
        }
      }
    }

  // 2. Compile delicate tailored dart stitching along every cut-open & zipped dart slit
  for (const pm of panelMeshes) {
    const panel = ir.panels[pm.panelName];
    if (!panel || !pm.dartSlits || pm.dartSlits.length === 0) continue;
    const mat = ir.materials[panel.material];
    const appearance = resolvePanelAppearance(ir, panel.name);
    const isDenim =
      (mat?.profileRef ?? '').includes('denim') || (mat?.name ?? '').toLowerCase().includes('denim');
    const c = new THREE.Color().setRGB(
      appearance.baseColorFactor[0],
      appearance.baseColorFactor[1],
      appearance.baseColorFactor[2],
    );
    const hsl = { h: 0, s: 0, l: 0 };
    c.getHSL(hsl);
    c.setHSL(hsl.h, hsl.s * 0.9, Math.max(0.08, hsl.l - 0.14));
    const dartThreadHex = isDenim ? 0xd9963c : c.getHex();

    for (const slit of pm.dartSlits) {
      // Stitch along the left leg slightly inward from the fold so once closed it reads as a crisp tailored dart seam
      const legVerts = [slit.apexVertex, ...slit.leftLegVertices];
      const legPts: Point2D[] = legVerts
        .filter((v) => v * 2 + 1 < pm.panelCoordsMm.length)
        .map((v) => ({ x: pm.panelCoordsMm[v * 2], y: pm.panelCoordsMm[v * 2 + 1] }));
      const samples = resamplePolylineMm(legPts, 3.4, 2.0);
      const boundPts = samples.map((pt) => bindPoint2DToMesh(pm, pt.x, pt.y));
      for (let k = 0; k < boundPts.length - 1; k += 1) {
        const a = boundPts[k];
        const b = boundPts[k + 1];
        if (!a || !b) continue;
        stitches.push({
          panelName: panel.name,
          start: a,
          end: b,
          radiusM: isDenim ? 0.0005 : 0.00038,
          normalOffsetM: 0.00035,
          bothFaces: false,
          slantRad: 0,
          colorHex: dartThreadHex,
          kind: 'dart',
        });
      }
    }
  }

  // 3. Build Layer 2+3 seam crease / puckering / leather edge-groove / apparel hem folds & rims
  for (const pm of panelMeshes) {
    const panel = ir.panels[pm.panelName];
    if (!panel) continue;
    const mat = ir.materials[panel.material];
    const appearance = resolvePanelAppearance(ir, panel.name);
    const isLeather = (mat?.profileRef ?? '').startsWith('leather.') || (mat?.thickness ?? 0) >= 1.1;
    const isDenim =
      !isLeather &&
      ((mat?.profileRef ?? '').includes('denim') ||
        (mat?.name ?? '').toLowerCase().includes('denim'));

    const lines = seamLinesByPanel.get(pm.panelName) ?? [];
    const localSewPoly = toPanelLocalPoints(panel.sewOutline ?? panel.outline, panel);
    // Strict 1:1 Single Source of Truth: only render 3D edge-finish hem/binding stitches &
    // fold creases when the panel explicitly declares `edge_finish` in `.lunar` (matching 2D `EDGE_FINISH`).
    const edgeFinish = !isLeather ? panel.edgeFinish : undefined;
    const openChains = edgeFinish
      ? extractOpenBoundaryChains(localSewPoly, lines, 5, 30)
      : [];

    // L3 Finished Apparel Edge-Finish Stitching (`rolled_hem`, `turned_hem`, `bias_bound`, `overlock_hem`)
    if (edgeFinish && openChains.length > 0) {
      const isBiasBound = edgeFinish.kind === 'bias_bound';
      const parsedBindColor =
        isBiasBound && edgeFinish.color
          ? Number.parseInt(edgeFinish.color.replace(/^#/, ''), 16)
          : Number.NaN;
      const bindColorHex = Number.isFinite(parsedBindColor)
        ? parsedBindColor
        : 0xc9ae84;
      const hemThreadHex = isBiasBound
        ? (() => {
            const br = ((bindColorHex >> 16) & 255) / 255;
            const bg = ((bindColorHex >> 8) & 255) / 255;
            const bb = (bindColorHex & 255) / 255;
            const luma = 0.299 * br + 0.587 * bg + 0.114 * bb;
            // Subtle heritage topstitch slightly darker than light tan binding, or warm cream on dark binding
            return luma > 0.52 ? 0x6f5a3e : 0xe9dec9;
          })()
        : isDenim
          ? 0xd9963c
          : pickCraftThreadColorHex(
              { name: 'hem', type: 'plain', pathA: '', pathB: '', construction: 'seam', craftDomain: 'apparel', plan: {} } as CompiledSeam,
              appearance.baseColorFactor,
              false,
              false,
            );
      const hemRadiusM = isDenim
        ? 0.00052
        : edgeFinish.kind === 'rolled_hem'
          ? 0.00038
          : isBiasBound
            ? 0.00036
            : 0.00040;
      const pitchMm = Math.max(2.6, Math.min(5.5, edgeFinish.pitchMm));
      // For double-fold bias binding, run a single crisp industrial edge-stitch just inside the inner fold edge
      // (`insetMm`) riding cleanly on TOP of the 0.95mm binding wrap on both faces!
      const rowInsets = isBiasBound
        ? [Math.min(edgeFinish.insetMm, Math.max(2.5, edgeFinish.widthMm - 1.4))]
        : [edgeFinish.insetMm];
      const endTrim = Math.min(3, edgeFinish.insetMm * 0.45);
      const bindChains: BiasBindingStation[][] = [];
      const polyCcw = signedPolygonArea(localSewPoly) >= 0;
      const inwardSign = polyCcw ? 1 : -1;

      for (const chain of openChains) {
        if (isBiasBound && chain.length >= 2) {
          // Resample densely (~5mm) for buttery-smooth curved necklines & rounded rump hems
          const outerSamples = resamplePolylineMm(chain, 5.0, 0);
          const nS = outerSamples.length;
          if (nS >= 2) {
            const isClosedLoop =
              nS >= 4 &&
              Math.hypot(
                outerSamples[0].x - outerSamples[nS - 1].x,
                outerSamples[0].y - outerSamples[nS - 1].y,
              ) < 1.2;
            const effN = isClosedLoop ? nS - 1 : nS;
            const stations: BiasBindingStation[] = [];
            const bindW = Math.max(4, Math.min(18, edgeFinish.widthMm));
            const edgeN = (a: Point2D, b: Point2D): Point2D => {
              const dx = b.x - a.x;
              const dy = b.y - a.y;
              const l = Math.hypot(dx, dy) || 1;
              return { x: (-inwardSign * dy) / l, y: (inwardSign * dx) / l };
            };
            for (let i = 0; i < effN; i += 1) {
              const curr = outerSamples[i];
              const hasPrev = isClosedLoop || i > 0;
              const hasNext = isClosedLoop || i < effN - 1;
              const n1 = hasPrev ? edgeN(outerSamples[(i - 1 + effN) % effN], curr) : null;
              const n2 = hasNext ? edgeN(curr, outerSamples[(i + 1) % effN]) : null;
              let inX = curr.x;
              let inY = curr.y;
              if (n1 && n2) {
                let bx = n1.x + n2.x;
                let by = n1.y + n2.y;
                const bl = Math.hypot(bx, by);
                if (bl < 1e-6) {
                  inX = curr.x + n1.x * bindW;
                  inY = curr.y + n1.y * bindW;
                } else {
                  bx /= bl;
                  by /= bl;
                  const dot = Math.max(0.55, bx * n1.x + by * n1.y);
                  const scale = Math.min(1.35, 1 / dot) * bindW;
                  inX = curr.x + bx * scale;
                  inY = curr.y + by * scale;
                }
              } else {
                const no = n2 ?? n1 ?? { x: 0, y: 0 };
                inX = curr.x + no.x * bindW;
                inY = curr.y + no.y * bindW;
              }
              const bOut = bindPoint2DToMesh(pm, curr.x, curr.y);
              const bIn = bindPoint2DToMesh(pm, inX, inY);
              if (bOut && bIn) {
                stations.push({ outer: bOut, inner: bIn, outerXMm: curr.x, outerYMm: curr.y });
              }
            }
            if (isClosedLoop && stations.length >= 3) {
              stations.push(stations[0]);
            }
            if (stations.length >= 2) {
              bindChains.push(stations);
            }
          }
        }

        for (const insetMm of rowInsets) {
          const insetHem = offsetOpenChainInward(chain, localSewPoly, insetMm, endTrim);
          const samples = resamplePolylineMm(insetHem, pitchMm, 2.5);
          if (samples.length < 3) continue;
          const boundPts = samples.map((pt) => bindPoint2DToMesh(pm, pt.x, pt.y));
          for (let k = 0; k < boundPts.length - 1; k += 1) {
            const a = boundPts[k];
            const b = boundPts[k + 1];
            if (!a || !b) continue;
            stitches.push({
              panelName: panel.name,
              start: a,
              end: b,
              radiusM: hemRadiusM,
              normalOffsetM: isBiasBound ? 0.00112 : 0.00034,
              bothFaces: isBiasBound,
              slantRad: 0,
              colorHex: hemThreadHex,
              kind: 'hem',
            });
          }
        }
      }

      if (isBiasBound && bindChains.length > 0) {
        biasBindings.push({
          panelName: panel.name,
          chains: bindChains,
          colorHex: bindColorHex,
          halfThicknessM: 0.00092,
          ccw: polyCcw,
        });
      }
    }

    if (lines.length > 0 || openChains.length > 0 || isLeather || (pm.dartSlits && pm.dartSlits.length > 0)) {
      creasesByPanel.set(
        pm.panelName,
        buildPanelCreaseProfile(pm, panel, lines, openChains, isLeather, isDenim),
      );
    }

    if (isLeather && pm.indices.length > 0) {
      const thicknessM = Math.max(0.0012, (mat?.thickness ?? 1.8) * 0.001);
      leatherRims.push({
        panelName: pm.panelName,
        boundaryEdges: extractBoundaryEdges(pm.indices),
        thicknessM,
        edgeColorHex: pickBurnishedEdgeColorHex(appearance.baseColorFactor),
      });
    }
  }

  let totalStitchInstances = 0;
  for (const s of stitches) totalStitchInstances += s.bothFaces ? 2 : 1;
  let totalPunchInstances = 0;
  for (const p of punches) totalPunchInstances += p.bothFaces ? 2 : 1;
  let totalHardwareInstances = 0;
  for (const h of hardware) totalHardwareInstances += h.bothFaces ? 2 : 1;
  let totalTackButtonInstances = 0;
  for (const tb of tackButtons) totalTackButtonInstances += tb.bothFaces ? 2 : 1;
  let totalGrommetInstances = 0;
  for (const gr of grommets) totalGrommetInstances += gr.bothFaces ? 2 : 1;
  let totalDRingInstances = 0;
  for (const dr of dRings) totalDRingInstances += dr.bothFaces ? 2 : 1;
  let totalZipperToothInstances = 0;
  for (const zt of zipperTracks) totalZipperToothInstances += zt.pairsA.length;
  const totalZipperSliderInstances = zipperTracks.length;

  return {
    stitches,
    punches,
    hardware,
    tackButtons,
    grommets,
    dRings,
    zipperTracks,
    closures,
    totalStitchInstances,
    totalPunchInstances,
    totalHardwareInstances,
    totalTackButtonInstances,
    totalGrommetInstances,
    totalDRingInstances,
    totalZipperToothInstances,
    totalZipperSliderInstances,
    creasesByPanel,
    leatherRims,
    biasBindings,
    seamBridges,
  };
}

function resamplePolylineExactCount(pts: Point2D[], count: number): Point2D[] {
  const cum: number[] = [0];
  for (let i = 1; i < pts.length; i += 1) {
    cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  }
  const total = cum[cum.length - 1];
  const out: Point2D[] = [];
  let seg = 0;
  for (let k = 0; k < count; k += 1) {
    const s = count > 1 ? (k / (count - 1)) * total : 0;
    while (seg + 1 < cum.length - 1 && cum[seg + 1] < s) seg += 1;
    const len = Math.max(1e-6, cum[seg + 1] - cum[seg]);
    const t = Math.max(0, Math.min(1, (s - cum[seg]) / len));
    out.push({
      x: pts[seg].x + (pts[seg + 1].x - pts[seg].x) * t,
      y: pts[seg].y + (pts[seg + 1].y - pts[seg].y) * t,
    });
  }
  return out;
}

function dist3dBound(
  a: BoundSurfacePoint,
  posA: number[] | Float32Array,
  b: BoundSurfacePoint,
  posB: number[] | Float32Array,
): number {
  const ax =
    a.b0 * posA[a.triV0 * 3] + a.b1 * posA[a.triV1 * 3] + a.b2 * posA[a.triV2 * 3];
  const ay =
    a.b0 * posA[a.triV0 * 3 + 1] + a.b1 * posA[a.triV1 * 3 + 1] + a.b2 * posA[a.triV2 * 3 + 1];
  const az =
    a.b0 * posA[a.triV0 * 3 + 2] + a.b1 * posA[a.triV1 * 3 + 2] + a.b2 * posA[a.triV2 * 3 + 2];
  const bx =
    b.b0 * posB[b.triV0 * 3] + b.b1 * posB[b.triV1 * 3] + b.b2 * posB[b.triV2 * 3];
  const by =
    b.b0 * posB[b.triV0 * 3 + 1] + b.b1 * posB[b.triV1 * 3 + 1] + b.b2 * posB[b.triV2 * 3 + 1];
  const bz =
    b.b0 * posB[b.triV0 * 3 + 2] + b.b1 * posB[b.triV1 * 3 + 2] + b.b2 * posB[b.triV2 * 3 + 2];
  return Math.hypot(ax - bx, ay - by, az - bz);
}

/**
 * Visually welds physically-closed dart leg vertex pairs (< 2.5mm gap when stitchProgress >= 0.9)
 * directly in the display position buffer so zero bright mannequin skin pixels can bleed through
 * a closed dark-fabric dart at any zoom level. Does NOT alter solver state.
 */
export function weldClosedDartDisplayPositions(
  pm: PanelMesh3D,
  displayPositions: Float32Array,
  stitchProgress: number,
): void {
  if (stitchProgress < 0.9 || !pm.dartSlits || pm.dartSlits.length === 0) return;
  const maxWeldDistSq = 0.0025 * 0.0025; // only weld darts that physically closed < 2.5 mm!
  for (const slit of pm.dartSlits) {
    const count = Math.min(slit.leftLegVertices.length, slit.rightLegVertices.length);
    for (let k = 0; k < count; k += 1) {
      const l3 = slit.leftLegVertices[k] * 3;
      const r3 = slit.rightLegVertices[k] * 3;
      if (l3 + 2 >= displayPositions.length || r3 + 2 >= displayPositions.length) continue;
      const dx = displayPositions[r3] - displayPositions[l3];
      const dy = displayPositions[r3 + 1] - displayPositions[l3 + 1];
      const dz = displayPositions[r3 + 2] - displayPositions[l3 + 2];
      if (dx * dx + dy * dy + dz * dz <= maxWeldDistSq) {
        const mx = 0.5 * (displayPositions[l3] + displayPositions[r3]);
        const my = 0.5 * (displayPositions[l3 + 1] + displayPositions[r3 + 1]);
        const mz = 0.5 * (displayPositions[l3 + 2] + displayPositions[r3 + 2]);
        displayPositions[l3] = mx;
        displayPositions[l3 + 1] = my;
        displayPositions[l3 + 2] = mz;
        displayPositions[r3] = mx;
        displayPositions[r3 + 1] = my;
        displayPositions[r3 + 2] = mz;
      }
    }
  }
}

export function createSeamBridgeGeometry(spec: SeamBridgeSpec): THREE.BufferGeometry {
  const segCount = Math.max(0, spec.pairsA.length - 1);
  const positions = new Float32Array(segCount * 4 * 3);
  const normals = new Float32Array(segCount * 4 * 3);
  const indices = new Uint32Array(segCount * 6);
  for (let s = 0; s < segCount; s += 1) {
    const v = s * 4;
    const i = s * 6;
    indices[i] = v;
    indices[i + 1] = v + 1;
    indices[i + 2] = v + 2;
    indices[i + 3] = v + 1;
    indices[i + 4] = v + 3;
    indices[i + 5] = v + 2;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

/**
 * Updates a stitched apparel seam-valley bridge ribbon in-place at 60fps.
 * Only renders when physically stitched (`stitchProgress >= 0.88`) and local pair gap < 6 mm,
 * sealing sub-pixel raster cracks between non-conforming panel boundaries with authentic seam-valley shading.
 */
export function updateSeamBridgeGeometry(
  geo: THREE.BufferGeometry,
  spec: SeamBridgeSpec,
  panelMeshesByName: Map<string, PanelMesh3D>,
  normalsByPanel: Map<string, Float32Array>,
  mannequinCenterZ: number | null,
  stitchProgress: number,
): void {
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
  const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
  if (!posAttr || !normAttr) return;
  const outP = posAttr.array as Float32Array;
  const outN = normAttr.array as Float32Array;

  const pmA = panelMeshesByName.get(spec.panelA);
  const pmB = panelMeshesByName.get(spec.panelB);
  const normA = normalsByPanel.get(spec.panelA);
  const normB = normalsByPanel.get(spec.panelB);
  if (!pmA || !pmB || !normA || !normB || (!spec.isLeather && stitchProgress < 0.88)) {
    outP.fill(0);
    posAttr.needsUpdate = true;
    return;
  }

  const segCount = spec.pairsA.length - 1;
  const _a0 = new THREE.Vector3();
  const _b0 = new THREE.Vector3();
  const _a1 = new THREE.Vector3();
  const _b1 = new THREE.Vector3();
  const _na0 = new THREE.Vector3();
  const _nb0 = new THREE.Vector3();
  const _na1 = new THREE.Vector3();
  const _nb1 = new THREE.Vector3();
  const _nAvg = new THREE.Vector3();
  const _span = new THREE.Vector3();

  // Slight 0.9mm wing overlap onto both panels + -0.15mm recess hides sub-pixel gaps cleanly without z-fighting
  const overlapM = 0.0009;
  const recessM = -0.00018;

  for (let s = 0; s < segCount; s += 1) {
    evalBoundPoint(spec.pairsA[s], pmA.positions, normA, _a0, _na0);
    evalBoundPoint(spec.pairsB[s], pmB.positions, normB, _b0, _nb0);
    evalBoundPoint(spec.pairsA[s + 1], pmA.positions, normA, _a1, _na1);
    evalBoundPoint(spec.pairsB[s + 1], pmB.positions, normB, _b1, _nb1);

    const base = s * 12;
    const maxBridgeGap = spec.isLeather ? 0.015 : 0.006;
    if (_a0.distanceTo(_b0) > maxBridgeGap || _a1.distanceTo(_b1) > maxBridgeGap) {
      for (let k = 0; k < 12; k += 1) outP[base + k] = 0;
      continue;
    }

    _nAvg.copy(_na0).add(_nb0).add(_na1).add(_nb1);
    if (_nAvg.lengthSq() < 1e-10) _nAvg.set(0, 1, 0);
    else _nAvg.normalize();
    if (mannequinCenterZ !== null) {
      const mx = 0.5 * (_a0.x + _b0.x);
      const mz = 0.5 * (_a0.z + _b0.z);
      if (_nAvg.x * mx + _nAvg.z * (mz - mannequinCenterZ) < 0) _nAvg.negate();
    }

    // Widen segment slightly across seam direction so triangles tuck cleanly under both stitched edges
    const widen = (pA: THREE.Vector3, pB: THREE.Vector3, outBase: number) => {
      _span.copy(pB).sub(pA);
      const len = _span.length();
      if (len > 1e-6) {
        _span.multiplyScalar(overlapM / len);
      } else {
        // Already flush: build perpendicular ribbon width along tangent x normal
        _span.copy(_a1).sub(_a0).cross(_nAvg);
        const wLen = _span.length();
        if (wLen > 1e-6) _span.multiplyScalar(overlapM / wLen);
        else _span.set(0, 0, 0);
      }
      outP[outBase] = pA.x - _span.x + _nAvg.x * recessM;
      outP[outBase + 1] = pA.y - _span.y + _nAvg.y * recessM;
      outP[outBase + 2] = pA.z - _span.z + _nAvg.z * recessM;
      outP[outBase + 3] = pB.x + _span.x + _nAvg.x * recessM;
      outP[outBase + 4] = pB.y + _span.y + _nAvg.y * recessM;
      outP[outBase + 5] = pB.z + _span.z + _nAvg.z * recessM;
    };

    widen(_a0, _b0, base);
    widen(_a1, _b1, base + 6);

    for (let k = 0; k < 4; k += 1) {
      outN[base + k * 3] = _nAvg.x;
      outN[base + k * 3 + 1] = _nAvg.y;
      outN[base + k * 3 + 2] = _nAvg.z;
    }
  }

  posAttr.needsUpdate = true;
  normAttr.needsUpdate = true;
  geo.computeBoundingSphere();
}

/**
 * Applies Layer 2+3 seam/dart crease, leather hand-creased edge groove, apparel hem turn-up fold,
 * AND periodic seam puckering / stitch-tension dimpling directly onto `normals` in-place at 60fps.
 */
export function applySeamCreaseNormals(
  positions: number[] | Float32Array,
  normals: Float32Array,
  profile: PanelSeamCreaseProfile | undefined,
): void {
  if (!profile) return;
  const vCount = profile.weights.length;
  const baseStrength = profile.creaseStrength;
  const twoPiOverPitch = (Math.PI * 2) / Math.max(1, profile.puckerPitchMm);
  const puckerAmp = profile.puckerAmplitude;
  const isLeather = profile.isLeather;

  for (let v = 0; v < vCount; v += 1) {
    const w = profile.weights[v];
    if (w <= 1e-4) continue;
    const i0 = profile.refTriV0[v];
    if (i0 < 0) continue;
    const i1 = profile.refTriV1[v];
    const i2 = profile.refTriV2[v];
    const rw1 = profile.refWeight1[v];
    const rw2 = profile.refWeight2[v];

    // Map 2D perpendicular crease direction into current deformed 3D triangle tangent vector
    const e1x = positions[i1 * 3] - positions[i0 * 3];
    const e1y = positions[i1 * 3 + 1] - positions[i0 * 3 + 1];
    const e1z = positions[i1 * 3 + 2] - positions[i0 * 3 + 2];
    const e2x = positions[i2 * 3] - positions[i0 * 3];
    const e2y = positions[i2 * 3 + 1] - positions[i0 * 3 + 1];
    const e2z = positions[i2 * 3 + 2] - positions[i0 * 3 + 2];

    let tx = rw1 * e1x + rw2 * e2x;
    let ty = rw1 * e1y + rw2 * e2y;
    let tz = rw1 * e1z + rw2 * e2z;
    const tLen = Math.hypot(tx, ty, tz);
    if (tLen < 1e-8) continue;
    tx /= tLen;
    ty /= tLen;
    tz /= tLen;

    const v3 = v * 3;
    const onx = normals[v3];
    const ony = normals[v3 + 1];
    const onz = normals[v3 + 2];
    const kind = profile.featureKind[v];
    const kindScale = kind === 1 ? 1.25 : kind === 2 ? 0.68 : 1.0;

    let tilt = baseStrength * kindScale * w;
    let alongTilt = 0;

    // L3 Seam Puckering (apparel waves along seam tangent) vs Leather Stitch-Tension Dimpling
    if (kind === 0) {
      const phase = profile.arcLengthMm[v] * twoPiOverPitch;
      if (isLeather) {
        tilt += puckerAmp * (0.5 + 0.5 * Math.cos(phase)) * w;
      } else {
        alongTilt = puckerAmp * Math.sin(phase) * w * (1 - 0.35 * w);
      }
    }

    // Along-seam tangent = normalize(normal x perpDir)
    let nx = onx + tx * tilt;
    let ny = ony + ty * tilt;
    let nz = onz + tz * tilt;
    if (alongTilt !== 0) {
      const ax = ony * tz - onz * ty;
      const ay = onz * tx - onx * tz;
      const az = onx * ty - ony * tx;
      nx += ax * alongTilt;
      ny += ay * alongTilt;
      nz += az * alongTilt;
    }

    const nLen = Math.hypot(nx, ny, nz) || 1;
    normals[v3] = nx / nLen;
    normals[v3 + 1] = ny / nLen;
    normals[v3 + 2] = nz / nLen;
  }
}

/**
 * Builds a custom arched 3D thread stitch capsule spanning Z in [-0.5, +0.5],
 * arching smoothly above +Y at midpoint and dipping into the needle holes at both ends,
 * with cylindrical (u, v) UVs for L4 3-ply twisted/waxed thread micro-shading!
 */
export function createArchedStitchGeometry(): THREE.BufferGeometry {
  const segsAlong = 6;
  const radialSegs = 8;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segsAlong; i += 1) {
    const t = i / segsAlong; // 0..1
    const z = t - 0.5;
    const archY = Math.sin(t * Math.PI) * 1.1 - 0.45;
    const rScale = 0.68 + 0.32 * Math.sin(t * Math.PI);
    for (let j = 0; j <= radialSegs; j += 1) {
      const u = j / radialSegs;
      const ang = u * Math.PI * 2;
      const cx = Math.cos(ang);
      const cy = Math.sin(ang);
      positions.push(cx * rScale, archY + cy * rScale, z);
      normals.push(cx, cy, 0);
      uvs.push(u, t);
    }
  }

  const stride = radialSegs + 1;
  for (let i = 0; i < segsAlong; i += 1) {
    for (let j = 0; j < radialSegs; j += 1) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * L4 Procedural 3-ply twisted/waxed thread normal & roughness maps for macro stitch realism.
 */
export function createTwistedThreadTextures(): {
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} | null {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const nCanvas = document.createElement('canvas');
  nCanvas.width = size;
  nCanvas.height = size;
  const nCtx = nCanvas.getContext('2d');
  const rCanvas = document.createElement('canvas');
  rCanvas.width = size;
  rCanvas.height = size;
  const rCtx = rCanvas.getContext('2d');
  if (!nCtx || !rCtx) return null;

  const nImg = nCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const twoPi = Math.PI * 2;

  for (let y = 0; y < size; y += 1) {
    const v = y / size;
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      // 3-ply helical twist + fine filament micro-striations
      const phase = twoPi * (3 * u + 4.5 * v);
      const micro = twoPi * (15 * u + 22.5 * v);
      const dHdu = 3 * Math.cos(phase) * 0.42 + 0.08 * Math.cos(micro);
      const dHdv = 4.5 * Math.cos(phase) * 0.42 + 0.12 * Math.cos(micro);
      const nx = -dHdu;
      const ny = -dHdv;
      const nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      const idx = (y * size + x) * 4;
      nImg.data[idx] = Math.round(((nx / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round(((nz / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;

      // Grooves between plies are matte/darker; ply crowns catch waxy sheen
      const crown = 0.5 + 0.5 * Math.sin(phase);
      const roughByte = Math.round((0.76 - 0.34 * crown) * 255);
      rImg.data[idx] = roughByte;
      rImg.data[idx + 1] = roughByte;
      rImg.data[idx + 2] = roughByte;
      rImg.data[idx + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const normalMap = new THREE.CanvasTexture(nCanvas);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.needsUpdate = true;

  return { normalMap, roughnessMap };
}

/**
 * L4 Authentic 2-part craft rivet geometry (flat outer burr washer + bevelled dome cap + center pin dimple).
 * Profile ordered STRICTLY bottom-to-top (y = 0 -> y = 1) so THREE.LatheGeometry normals face OUTWARD!
 * Normalized to outer radius = 1 in XZ and height = 1 along +Y.
 */
export function createCraftRivetGeometry(): THREE.BufferGeometry {
  const profile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.98, 0.0),
    new THREE.Vector2(1.0, 0.14),
    new THREE.Vector2(0.94, 0.3),
    new THREE.Vector2(0.68, 0.36),
    new THREE.Vector2(0.62, 0.68),
    new THREE.Vector2(0.46, 0.88),
    new THREE.Vector2(0.24, 0.94),
    new THREE.Vector2(0.14, 0.78),
    new THREE.Vector2(0.0, 0.76),
  ];
  const geo = new THREE.LatheGeometry(profile, 24);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a small recessed slanted oval slit for leather French pricking-iron punch marks.
 */
export function createPrickingPunchGeometry(): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(0.55, 0.55, 0.35, 8);
  // Elongate along slanted chisel axis (1.6 : 0.65 oval slit)
  geo.scale(0.65, 1.0, 1.55);
  return geo;
}

/**
 * Creates a reusable BufferGeometry for a panel's true-thickness burnished leather edge rim
 * (each boundary edge becomes 1 crisp quad = 2 triangles spanning -t/2 to +t/2 along vertex normals).
 */
export function createLeatherEdgeRimGeometry(spec: LeatherEdgeRimSpec): THREE.BufferGeometry {
  const edgeCount = spec.boundaryEdges.length / 2;
  const positions = new Float32Array(edgeCount * 4 * 3);
  const normals = new Float32Array(edgeCount * 4 * 3);
  const indices = new Uint32Array(edgeCount * 6);
  for (let e = 0; e < edgeCount; e += 1) {
    const vBase = e * 4;
    const iBase = e * 6;
    indices[iBase] = vBase;
    indices[iBase + 1] = vBase + 1;
    indices[iBase + 2] = vBase + 2;
    indices[iBase + 3] = vBase + 1;
    indices[iBase + 4] = vBase + 3;
    indices[iBase + 5] = vBase + 2;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

/**
 * Updates a leather panel's burnished edge rim BufferGeometry in-place at 60fps from live positions & normals.
 */
export function updateLeatherEdgeRimGeometry(
  geo: THREE.BufferGeometry,
  spec: LeatherEdgeRimSpec,
  positions: number[] | Float32Array,
  normals: Float32Array,
): void {
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
  const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
  if (!posAttr || !normAttr) return;
  const outP = posAttr.array as Float32Array;
  const outN = normAttr.array as Float32Array;
  const halfT = spec.thicknessM * 0.5;
  const edges = spec.boundaryEdges;
  const edgeCount = edges.length / 2;

  for (let e = 0; e < edgeCount; e += 1) {
    const a = edges[e * 2] * 3;
    const b = edges[e * 2 + 1] * 3;
    const ax = positions[a];
    const ay = positions[a + 1];
    const az = positions[a + 2];
    const bx = positions[b];
    const by = positions[b + 1];
    const bz = positions[b + 2];

    const anx = normals[a];
    const any = normals[a + 1];
    const anz = normals[a + 2];
    const bnx = normals[b];
    const bny = normals[b + 1];
    const bnz = normals[b + 2];

    // 4 quad corners: a+, b+, a-, b-
    const pBase = e * 12;
    outP[pBase] = ax + anx * halfT;
    outP[pBase + 1] = ay + any * halfT;
    outP[pBase + 2] = az + anz * halfT;

    outP[pBase + 3] = bx + bnx * halfT;
    outP[pBase + 4] = by + bny * halfT;
    outP[pBase + 5] = bz + bnz * halfT;

    outP[pBase + 6] = ax - anx * halfT;
    outP[pBase + 7] = ay - any * halfT;
    outP[pBase + 8] = az - anz * halfT;

    outP[pBase + 9] = bx - bnx * halfT;
    outP[pBase + 10] = by - bny * halfT;
    outP[pBase + 11] = bz - bnz * halfT;

    // Edge outward normal = normalize(edgeDir x avgSurfNormal)
    const ex = bx - ax;
    const ey = by - ay;
    const ez = bz - az;
    const snx = anx + bnx;
    const sny = any + bny;
    const snz = anz + bnz;
    let onx = ey * snz - ez * sny;
    let ony = ez * snx - ex * snz;
    let onz = ex * sny - ey * snx;
    const oLen = Math.hypot(onx, ony, onz) || 1;
    onx /= oLen;
    ony /= oLen;
    onz /= oLen;

    for (let k = 0; k < 4; k += 1) {
      outN[pBase + k * 3] = onx;
      outN[pBase + k * 3 + 1] = ony;
      outN[pBase + k * 3 + 2] = onz;
    }
  }

  posAttr.needsUpdate = true;
  normAttr.needsUpdate = true;
  geo.computeBoundingSphere();
}

const _p0 = new THREE.Vector3();
const _p1 = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _n = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _side = new THREE.Vector3();
const _basis = new THREE.Matrix4();
const _mat = new THREE.Matrix4();
const _scale = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _color = new THREE.Color();

function evalBoundPoint(
  bp: BoundSurfacePoint,
  positions: number[] | Float32Array,
  normals: Float32Array,
  outPos: THREE.Vector3,
  outNorm: THREE.Vector3,
): void {
  const i0 = bp.triV0 * 3;
  const i1 = bp.triV1 * 3;
  const i2 = bp.triV2 * 3;
  outPos.set(
    bp.b0 * positions[i0] + bp.b1 * positions[i1] + bp.b2 * positions[i2],
    bp.b0 * positions[i0 + 1] + bp.b1 * positions[i1 + 1] + bp.b2 * positions[i2 + 1],
    bp.b0 * positions[i0 + 2] + bp.b1 * positions[i1 + 2] + bp.b2 * positions[i2 + 2],
  );
  outNorm
    .set(
      bp.b0 * normals[i0] + bp.b1 * normals[i1] + bp.b2 * normals[i2],
      bp.b0 * normals[i0 + 1] + bp.b1 * normals[i1 + 1] + bp.b2 * normals[i2 + 1],
      bp.b0 * normals[i0 + 2] + bp.b1 * normals[i1 + 2] + bp.b2 * normals[i2 + 2],
    )
    .normalize();
}

/**
 * Creates a reusable BufferGeometry for a panel's 3D double-fold wrapped contrast bias binding tape.
 * Each station emits a 5-point C-wrap cross-section:
 *   0: front inner fold edge -> 1: front outer bevel -> 2: rounded raw-edge lip ->
 *   3: back outer bevel -> 4: back inner fold edge
 * Completely encloses the raw fabric edge on both faces with zero extra physics particles or repel!
 */
export function createBiasBindingGeometry(spec: BiasBindingStripSpec): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalSegs = 0;
  for (const chain of spec.chains) {
    if (chain.length < 2) continue;
    totalVerts += chain.length * 5;
    totalSegs += chain.length - 1;
  }
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const indices = new Uint32Array(totalSegs * 4 * 6);

  let vOffset = 0;
  let iPtr = 0;
  for (const chain of spec.chains) {
    if (chain.length < 2) continue;
    for (let s = 0; s < chain.length - 1; s += 1) {
      const aBase = vOffset + s * 5;
      const bBase = vOffset + (s + 1) * 5;
      for (let strip = 0; strip < 4; strip += 1) {
        const a0 = aBase + strip;
        const a1 = aBase + strip + 1;
        const b0 = bBase + strip;
        const b1 = bBase + strip + 1;
        if (spec.ccw) {
          indices[iPtr++] = a0;
          indices[iPtr++] = a1;
          indices[iPtr++] = b0;
          indices[iPtr++] = a1;
          indices[iPtr++] = b1;
          indices[iPtr++] = b0;
        } else {
          indices[iPtr++] = a0;
          indices[iPtr++] = b0;
          indices[iPtr++] = a1;
          indices[iPtr++] = a1;
          indices[iPtr++] = b0;
          indices[iPtr++] = b1;
        }
      }
    }
    vOffset += chain.length * 5;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

const _bbOutPos = new THREE.Vector3();
const _bbOutNorm = new THREE.Vector3();
const _bbInPos = new THREE.Vector3();
const _bbInNorm = new THREE.Vector3();

/**
 * Updates a panel's 3D double-fold wrapped bias binding BufferGeometry in-place at 60fps
 * directly from live deformed cloth positions & normals, cleanly masking segments past engaged `tri_glide` sliders!
 */
export function updateBiasBindingGeometry(
  geo: THREE.BufferGeometry,
  spec: BiasBindingStripSpec,
  positions: number[] | Float32Array,
  normals: Float32Array,
  closures?: BoundClosureVisual[],
  liveStateByName?: Map<string, LiveClosureVisualState>,
  routedStraps?: RoutedStrapVisualData[],
): void {
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
  const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const idxAttr = geo.getIndex();
  if (!posAttr || !normAttr || !idxAttr) return;
  const outP = posAttr.array as Float32Array;
  const outN = normAttr.array as Float32Array;
  const outI = idxAttr.array as Uint32Array;
  const halfT = spec.halfThicknessM;

  const activeTriGlides = closures
    ? closures.filter((c) => {
        if (c.kind !== 'tri_glide' || c.panelA !== spec.panelName) return false;
        const live = liveStateByName?.get(c.name);
        return live ? live.engaged : c.initiallyClosed;
      })
    : [];

  let vOffset = 0;
  let iPtr = 0;
  for (const chain of spec.chains) {
    if (chain.length < 2) continue;
    for (let s = 0; s < chain.length; s += 1) {
      const st = chain[s];
      evalBoundPoint(st.outer, positions, normals, _bbOutPos, _bbOutNorm);
      evalBoundPoint(st.inner, positions, normals, _bbInPos, _bbInNorm);

      // Compute outward tangent direction across the raw cut edge (`outer - inner`, orthogonal to surface normal)
      const ox = _bbOutPos.x;
      const oy = _bbOutPos.y;
      const oz = _bbOutPos.z;
      const ix = _bbInPos.x;
      const iy = _bbInPos.y;
      const iz = _bbInPos.z;
      const onx = _bbOutNorm.x;
      const ony = _bbOutNorm.y;
      const onz = _bbOutNorm.z;
      const inx = _bbInNorm.x;
      const iny = _bbInNorm.y;
      const inz = _bbInNorm.z;

      let ex = ox - ix;
      let ey = oy - iy;
      let ez = oz - iz;
      const dotN = ex * onx + ey * ony + ez * onz;
      ex -= dotN * onx;
      ey -= dotN * ony;
      ez -= dotN * onz;
      const eLen = Math.hypot(ex, ey, ez);
      if (eLen > 1e-6) {
        ex /= eLen;
        ey /= eLen;
        ez /= eLen;
      } else {
        ex = 0;
        ey = 0;
        ez = 0;
      }

      const lipOut = halfT * 1.15;
      const bevOut = halfT * 0.45;
      const pBase = (vOffset + s * 5) * 3;

      // 0: front inner edge
      outP[pBase] = ix + inx * halfT;
      outP[pBase + 1] = iy + iny * halfT;
      outP[pBase + 2] = iz + inz * halfT;
      outN[pBase] = inx;
      outN[pBase + 1] = iny;
      outN[pBase + 2] = inz;

      // 1: front outer bevel
      outP[pBase + 3] = ox + onx * halfT + ex * bevOut;
      outP[pBase + 4] = oy + ony * halfT + ey * bevOut;
      outP[pBase + 5] = oz + onz * halfT + ez * bevOut;
      const fn1x = onx + ex * 0.35;
      const fn1y = ony + ey * 0.35;
      const fn1z = onz + ez * 0.35;
      const fn1l = Math.hypot(fn1x, fn1y, fn1z) || 1;
      outN[pBase + 3] = fn1x / fn1l;
      outN[pBase + 4] = fn1y / fn1l;
      outN[pBase + 5] = fn1z / fn1l;

      // 2: rounded outer raw-edge lip
      outP[pBase + 6] = ox + ex * lipOut;
      outP[pBase + 7] = oy + ey * lipOut;
      outP[pBase + 8] = oz + ez * lipOut;
      outN[pBase + 6] = eLen > 1e-6 ? ex : onx;
      outN[pBase + 7] = eLen > 1e-6 ? ey : ony;
      outN[pBase + 8] = eLen > 1e-6 ? ez : onz;

      // 3: back outer bevel
      outP[pBase + 9] = ox - onx * halfT + ex * bevOut;
      outP[pBase + 10] = oy - ony * halfT + ey * bevOut;
      outP[pBase + 11] = oz - onz * halfT + ez * bevOut;
      const bn1x = -onx + ex * 0.35;
      const bn1y = -ony + ey * 0.35;
      const bn1z = -onz + ez * 0.35;
      const bn1l = Math.hypot(bn1x, bn1y, bn1z) || 1;
      outN[pBase + 9] = bn1x / bn1l;
      outN[pBase + 10] = bn1y / bn1l;
      outN[pBase + 11] = bn1z / bn1l;

      // 4: back inner edge
      outP[pBase + 12] = ix - inx * halfT;
      outP[pBase + 13] = iy - iny * halfT;
      outP[pBase + 14] = iz - inz * halfT;
      outN[pBase + 12] = -inx;
      outN[pBase + 13] = -iny;
      outN[pBase + 14] = -inz;
    }

    // Update segment indices (degenerating any segment inside an engaged `tri_glide` masked tail!)
    for (let s = 0; s < chain.length - 1; s += 1) {
      const aBase = vOffset + s * 5;
      const bBase = vOffset + (s + 1) * 5;
      const hidden =
        (activeTriGlides.length > 0 || (routedStraps && routedStraps.length > 0)) &&
        isPoint2DInMaskedTriGlideTail(
          spec.panelName,
          (chain[s].outerXMm + chain[s + 1].outerXMm) * 0.5,
          (chain[s].outerYMm + chain[s + 1].outerYMm) * 0.5,
          activeTriGlides,
          liveStateByName,
          true,
          routedStraps,
        );
      // Self-orienting 3D triangle winding per segment: compare `(p1 - p0) x (p0_next - p0)` against
      // the front face outward normal `outN[a0]` so `gl_FrontFacing` ALWAYS matches `outN` on every
      // panel regardless of 2D contour winding or 3D placement handedness!
      const pA0 = aBase * 3;
      const pA1 = (aBase + 1) * 3;
      const pB0 = bBase * 3;
      const u1x = outP[pA1] - outP[pA0];
      const u1y = outP[pA1 + 1] - outP[pA0 + 1];
      const u1z = outP[pA1 + 2] - outP[pA0 + 2];
      const u2x = outP[pB0] - outP[pA0];
      const u2y = outP[pB0 + 1] - outP[pA0 + 1];
      const u2z = outP[pB0 + 2] - outP[pA0 + 2];
      const cx = u1y * u2z - u1z * u2y;
      const cy = u1z * u2x - u1x * u2z;
      const cz = u1x * u2y - u1y * u2x;
      const forwardWinding = cx * outN[pA0] + cy * outN[pA0 + 1] + cz * outN[pA0 + 2] >= 0;

      for (let strip = 0; strip < 4; strip += 1) {
        const a0 = aBase + strip;
        const a1 = aBase + strip + 1;
        const b0 = bBase + strip;
        const b1 = bBase + strip + 1;
        if (hidden) {
          outI[iPtr++] = a0;
          outI[iPtr++] = a0;
          outI[iPtr++] = a0;
          outI[iPtr++] = a0;
          outI[iPtr++] = a0;
          outI[iPtr++] = a0;
        } else if (forwardWinding) {
          outI[iPtr++] = a0;
          outI[iPtr++] = a1;
          outI[iPtr++] = b0;
          outI[iPtr++] = a1;
          outI[iPtr++] = b1;
          outI[iPtr++] = b0;
        } else {
          outI[iPtr++] = a0;
          outI[iPtr++] = b0;
          outI[iPtr++] = a1;
          outI[iPtr++] = a1;
          outI[iPtr++] = b0;
          outI[iPtr++] = b1;
        }
      }
    }
    vOffset += chain.length * 5;
  }

  posAttr.needsUpdate = true;
  normAttr.needsUpdate = true;
  idxAttr.needsUpdate = true;
  geo.computeBoundingSphere();
}

/**
 * L4 Sculpted Jeans Tack Button (工字扣/铆钉扣): short shank stem + wide coin-bevelled bezel +
 * recessed dish + inner embossed collar ring + raised center rivet boss.
 * Ordered strictly bottom-to-top for outward normals! Normalized: radius=1 in XZ, height=1 in +Y.
 */
export function createTackButtonGeometry(): THREE.BufferGeometry {
  const profile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.24, 0.0),
    new THREE.Vector2(0.26, 0.24),
    new THREE.Vector2(0.92, 0.34),
    new THREE.Vector2(1.0, 0.56),
    new THREE.Vector2(0.98, 0.86),
    new THREE.Vector2(0.88, 1.0),
    new THREE.Vector2(0.74, 0.94),
    new THREE.Vector2(0.68, 0.72),
    new THREE.Vector2(0.38, 0.72),
    new THREE.Vector2(0.32, 0.92),
    new THREE.Vector2(0.18, 0.95),
    new THREE.Vector2(0.0, 0.88),
  ];
  const geo = new THREE.LatheGeometry(profile, 32);
  geo.computeVertexNormals();
  return geo;
}

/**
 * L4 Hollow Metal Grommet / Eyelet Ring (鸡眼/气眼环): true hollow ring with rolled flange!
 */
export function createGrommetGeometry(): THREE.BufferGeometry {
  const geo = new THREE.TorusGeometry(0.76, 0.24, 12, 28);
  geo.rotateX(Math.PI / 2);
  geo.translate(0, 0.24, 0);
  geo.scale(1, 1.6, 1);
  return geo;
}

/**
 * L4 Authentic Satchel Turn-Lock Escutcheon Bezel (旋锁盖板):
 * Beveled rounded-stadium antique-brass frame with true hollow keyhole cutout in the center!
 * Normalized: half-width = 1.0 along X, half-height = 0.68 along Z, sits on Y = 0..0.28 along +Y.
 */
export function createTurnLockBezelGeometry(): THREE.BufferGeometry {
  const roundedRectShape = (rx: number, ry: number, cr: number): THREE.Shape => {
    const s = new THREE.Shape();
    const r = Math.min(cr, rx * 0.95, ry * 0.95);
    s.moveTo(-rx + r, -ry);
    s.lineTo(rx - r, -ry);
    s.quadraticCurveTo(rx, -ry, rx, -ry + r);
    s.lineTo(rx, ry - r);
    s.quadraticCurveTo(rx, ry, rx - r, ry);
    s.lineTo(-rx + r, ry);
    s.quadraticCurveTo(-rx, ry, -rx, ry - r);
    s.lineTo(-rx, -ry + r);
    s.quadraticCurveTo(-rx, -ry, -rx + r, -ry);
    return s;
  };
  const outer = roundedRectShape(1.0, 0.68, 0.36);
  const hole = new THREE.Path();
  const hx = 0.44;
  const hy = 0.26;
  const hr = 0.16;
  hole.moveTo(-hx + hr, -hy);
  hole.lineTo(hx - hr, -hy);
  hole.quadraticCurveTo(hx, -hy, hx, -hy + hr);
  hole.lineTo(hx, hy - hr);
  hole.quadraticCurveTo(hx, hy, hx - hr, hy);
  hole.lineTo(-hx + hr, hy);
  hole.quadraticCurveTo(-hx, hy, -hx, hy - hr);
  hole.lineTo(-hx, -hy + hr);
  hole.quadraticCurveTo(-hx, -hy, -hx + hr, -hy);
  outer.holes.push(hole);

  const geo = new THREE.ExtrudeGeometry(outer, {
    depth: 0.18,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.05,
    bevelSegments: 3,
    curveSegments: 16,
  });
  // ExtrudeGeometry extrudes along +Z; rotate so base sits on XZ plane and extrudes along +Y!
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, 0.06, 0);
  geo.computeVertexNormals();
  return geo;
}

/**
 * L4 Turn-Lock Rotating Thumb-Turn Latch Bar (旋锁锁舌):
 * Crisp oblong thumb-turn bar protruding along +Y with rounded ends; rotates 90 deg between
 * Locked (crossed over bezel) and Open (aligned with keyhole slot)!
 */
export function createTurnLockLatchGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const rx = 0.56;
  const ry = 0.16;
  const r = 0.14;
  s.moveTo(-rx + r, -ry);
  s.lineTo(rx - r, -ry);
  s.quadraticCurveTo(rx, -ry, rx, -ry + r);
  s.lineTo(rx, ry - r);
  s.quadraticCurveTo(rx, ry, rx - r, ry);
  s.lineTo(-rx + r, ry);
  s.quadraticCurveTo(-rx, ry, -rx, ry - r);
  s.lineTo(-rx, -ry + r);
  s.quadraticCurveTo(-rx, -ry, -rx + r, -ry);

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.36,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.04,
    bevelSegments: 2,
    curveSegments: 12,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, 0.22, 0);
  geo.computeVertexNormals();
  return geo;
}

/**
 * L4 Authentic Satchel Tuck-Lock Upper Flap Plate + Spring Tongue (插扣公扣插舌):
 * Rectangular beveled brass flap plate with a tapered downward-protruding insertion tongue!
 */
export function createTuckLockTongueGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  // Upper mounting plate (x in [-0.88, 0.88], y in [-0.15, 0.72]) + tapered tongue down to y = -1.05
  s.moveTo(-0.88, 0.72);
  s.lineTo(0.88, 0.72);
  s.lineTo(0.88, -0.15);
  s.lineTo(0.42, -0.15);
  s.lineTo(0.32, -1.05);
  s.lineTo(-0.32, -1.05);
  s.lineTo(-0.42, -0.15);
  s.lineTo(-0.88, -0.15);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.2,
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.04,
    bevelSegments: 2,
    curveSegments: 8,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, 0.05, 0);
  geo.computeVertexNormals();
  return geo;
}

/**
 * L4 Authentic Satchel Tuck-Lock Lower Catch Box (插扣母扣锁盒):
 * Beveled rectangular brass housing with recessed top tongue receiver & rounded bottom release tab!
 */
export function createTuckLockBoxGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const rx = 0.92;
  const ryTop = 0.52;
  const ryBot = -1.02;
  const r = 0.16;
  s.moveTo(-rx + r, ryBot);
  s.lineTo(rx - r, ryBot);
  s.quadraticCurveTo(rx, ryBot, rx, ryBot + r);
  s.lineTo(rx, ryTop - r);
  s.quadraticCurveTo(rx, ryTop, rx - r, ryTop);
  s.lineTo(-rx + r, ryTop);
  s.quadraticCurveTo(-rx, ryTop, -rx, ryTop - r);
  s.lineTo(-rx, ryBot + r);
  s.quadraticCurveTo(-rx, ryBot, -rx + r, ryBot);

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.34,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.05,
    bevelSegments: 3,
    curveSegments: 10,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, 0.06, 0);
  geo.computeVertexNormals();
  return geo;
}

/**
 * L4 Ultra-Thin Flat Magnetic Disc — Mating Wafer (超薄平圆磁吸片 — 前片平片):
 * Minimalist beveled flat circular disc (~1.1mm slim) sitting flush on `front`,
 * with ZERO protruding nipple/post!
 */
export function createMagneticSnapStudGeometry(): THREE.BufferGeometry {
  const profile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(1.0, 0.0),
    new THREE.Vector2(1.0, 0.09),
    new THREE.Vector2(0.92, 0.155),
    new THREE.Vector2(0.66, 0.16),
    new THREE.Vector2(0.62, 0.148),
    new THREE.Vector2(0.0, 0.152),
  ];
  const geo = new THREE.LatheGeometry(profile, 28);
  geo.computeVertexNormals();
  return geo;
}

/**
 * L4 Ultra-Thin Flat Magnetic Disc — Interior Flap Wafer (超薄平圆磁吸片 — 包盖内衬平片):
 * Minimalist beveled flat circular wafer (~1.1mm slim) sitting flush on the inner face of
 * `flap_facing`, leaving the exterior flap 100% smooth unpunched leather!
 */
export function createMagneticSnapSocketGeometry(): THREE.BufferGeometry {
  const profile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(1.0, 0.0),
    new THREE.Vector2(1.0, 0.09),
    new THREE.Vector2(0.92, 0.155),
    new THREE.Vector2(0.58, 0.155),
    new THREE.Vector2(0.54, 0.125),
    new THREE.Vector2(0.0, 0.125),
  ];
  const geo = new THREE.LatheGeometry(profile, 28);
  geo.computeVertexNormals();
  return geo;
}

/**
 * L4 Authentic 4-Hole Dish-Rimmed Workwear Shirt Button (normalized unit radius in XZ, +Y outward).
 * Raised bevel outer rim + concave inner dish + central cross-thread boss for crisp close-up craft!
 */
export function createShirtButtonGeometry(): THREE.BufferGeometry {
  const profile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.92, 0.0),
    new THREE.Vector2(1.0, 0.09),
    new THREE.Vector2(1.0, 0.24),
    new THREE.Vector2(0.88, 0.34),
    new THREE.Vector2(0.72, 0.34),
    new THREE.Vector2(0.62, 0.21),
    new THREE.Vector2(0.28, 0.21),
    new THREE.Vector2(0.22, 0.29),
    new THREE.Vector2(0.0, 0.3),
  ];
  const geo = new THREE.LatheGeometry(profile, 28);
  geo.computeVertexNormals();
  return geo;
}

/**
 * L4 Dark Recessed Keyhole Buttonhole Opening Slit (oriented along +X tangent of `panelA`).
 */
export function createButtonholeSlitGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const halfL = 1.15;
  const r = 0.14;
  s.absarc(-halfL + r, 0, r, Math.PI * 0.5, Math.PI * 1.5, false);
  s.absarc(halfL - r, 0, r * 1.25, -Math.PI * 0.5, Math.PI * 0.5, false);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.06,
    bevelEnabled: false,
    curveSegments: 10,
  });
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * L4 Cast-Brass Tri-Glide Strap Adjuster Frame (日字调长滑扣):
 * Sculpted rounded rectangular frame with TWO real hollow webbing slots divided by a solid
 * center crossbar (`日` profile), hugging the full width of the strap!
 * Normalized: X in [-1, 1] (along strap length), Z in [-1, 1] (across strap width), Y in [-0.14, +0.92] (+Y outward).
 */
export function createTriGlideFrameGeometry(): THREE.BufferGeometry {
  const roundedRect = (rx: number, ry: number, cr: number): THREE.Shape => {
    const s = new THREE.Shape();
    const r = Math.min(cr, rx * 0.9, ry * 0.9);
    s.moveTo(-rx + r, -ry);
    s.lineTo(rx - r, -ry);
    s.quadraticCurveTo(rx, -ry, rx, -ry + r);
    s.lineTo(rx, ry - r);
    s.quadraticCurveTo(rx, ry, rx - r, ry);
    s.lineTo(-rx + r, ry);
    s.quadraticCurveTo(-rx, ry, -rx, ry - r);
    s.lineTo(-rx, -ry + r);
    s.quadraticCurveTo(-rx, -ry, -rx + r, -ry);
    return s;
  };
  const slotPath = (x0: number, x1: number, ry: number, cr: number): THREE.Path => {
    const p = new THREE.Path();
    const r = Math.min(cr, (x1 - x0) * 0.45, ry * 0.45);
    p.moveTo(x0 + r, -ry);
    p.lineTo(x1 - r, -ry);
    p.quadraticCurveTo(x1, -ry, x1, -ry + r);
    p.lineTo(x1, ry - r);
    p.quadraticCurveTo(x1, ry, x1 - r, ry);
    p.lineTo(x0 + r, ry);
    p.quadraticCurveTo(x0, ry, x0, ry - r);
    p.lineTo(x0, -ry + r);
    p.quadraticCurveTo(x0, -ry, x0 + r, -ry);
    return p;
  };

  const outer = roundedRect(1.0, 1.0, 0.22);
  // Two crisp hollow webbing slots flanking the solid center crossbar (x in [-0.15, +0.15])
  outer.holes.push(slotPath(-0.72, -0.15, 0.835, 0.085));
  outer.holes.push(slotPath(0.15, 0.72, 0.835, 0.085));

  const geo = new THREE.ExtrudeGeometry(outer, {
    depth: 0.36,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.035,
    bevelSegments: 3,
    curveSegments: 14,
  });
  // ExtrudeGeometry extrudes along +Z from XY plane -> rotate -90deg around X so
  // Shape X stays X (along strap), Shape Y maps to -Z (across strap), extrusion maps to +Y (outward normal)!
  geo.rotateX(-Math.PI / 2);
  // Position brass casting in Y in [0.26, 0.78] so strap glides cleanly UNDER rear/front bars & OVER center bar!
  geo.translate(0, 0.34, 0);
  geo.computeVertexNormals();
  return geo;
}

/**
 * L4 Part A — Four-Edge Stitched Fabric Anchor Pad (四边加固缝扣耳底座):
 * Slim rounded-rectangle woven mounting pad sewn flush onto `panelB`'s exterior under/framing the brass `日` frame.
 * Normalized: X in [-1, 1] (along strap), Y in [0, 1] (outward thickness), Z in [-1, 1] (across strap width).
 */
export function createStitchedAnchorPadGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const rx = 1.0;
  const ry = 1.0;
  const r = 0.14;
  s.moveTo(-rx + r, -ry);
  s.lineTo(rx - r, -ry);
  s.quadraticCurveTo(rx, -ry, rx, -ry + r);
  s.lineTo(rx, ry - r);
  s.quadraticCurveTo(rx, ry, rx - r, ry);
  s.lineTo(-rx + r, ry);
  s.quadraticCurveTo(-rx, ry, -rx, ry - r);
  s.lineTo(-rx, -ry + r);
  s.quadraticCurveTo(-rx, -ry, -rx + r, -ry);

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.72,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.03,
    bevelSegments: 2,
    curveSegments: 8,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, 0.14, 0);
  geo.computeVertexNormals();
  return geo;
}

/**
 * L4 Part B — Sewn Fabric Belt-Keeper Loop (衣身外侧缝制织带限位布袢):
 * Tailored arched fabric tunnel sewn flat onto `panelB`'s exterior at both left & right bar-tacked feet (`|z| in [0.85, 1.0]`),
 * rising cleanly in the center (`y_inner = 0.72..1.00`) so the surface-conformal strap tail glides effortlessly INSIDE!
 * Normalized: X in [-0.5, +0.5] (band length along strap), Y in [0, 1] (outward arch height), Z in [-1, 1] (across strap).
 */
export function createStitchedBeltLoopGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  // Outer top contour left -> right (shape.x = across strap [-1, 1], shape.y = outward height [0, 1])
  s.moveTo(-1.0, 0.0);
  s.lineTo(-1.0, 0.25);
  s.lineTo(-0.86, 0.25);
  s.quadraticCurveTo(-0.82, 0.98, -0.74, 1.0);
  s.lineTo(0.74, 1.0);
  s.quadraticCurveTo(0.82, 0.98, 0.86, 0.25);
  s.lineTo(1.0, 0.25);
  s.lineTo(1.0, 0.0);
  // Inner tunnel underside right -> left
  s.lineTo(0.85, 0.0);
  s.quadraticCurveTo(0.81, 0.70, 0.73, 0.72);
  s.lineTo(-0.73, 0.72);
  s.quadraticCurveTo(-0.81, 0.70, -0.85, 0.0);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.86,
    bevelEnabled: true,
    bevelThickness: 0.07,
    bevelSize: 0.02,
    bevelSegments: 2,
    curveSegments: 10,
  });
  geo.translate(0, 0, -0.43);
  geo.rotateY(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * L4 Matching Cast-Brass Hollow-Tunnel Strap Keeper Loop (织带金属限位环):
 * Authentic YZ-ring extruded along X so the woven strap slides cleanly INSIDE the hollow
 * rectangular brass tunnel with ZERO metal-fabric intersection even in extreme close-ups!
 * Normalized: X in [-0.36, +0.36] (collar length along strap), Y in [0, 1] (outward height), Z in [-1, 1] (across strap width).
 */
export function createTriGlideKeeperGeometry(): THREE.BufferGeometry {
  // Draw YZ cross-section in Shape XY where shape.x = Z (across strap [-1, 1]) and shape.y = Y (height [0, 1])
  const outer = new THREE.Shape();
  const rw = 1.0;
  const hBot = 0.0;
  const hTop = 1.0;
  const r = 0.14;
  outer.moveTo(-rw + r, hBot);
  outer.lineTo(rw - r, hBot);
  outer.quadraticCurveTo(rw, hBot, rw, hBot + r);
  outer.lineTo(rw, hTop - r);
  outer.quadraticCurveTo(rw, hTop, rw - r, hTop);
  outer.lineTo(-rw + r, hTop);
  outer.quadraticCurveTo(-rw, hTop, -rw, hTop - r);
  outer.lineTo(-rw, hBot + r);
  outer.quadraticCurveTo(-rw, hBot, -rw + r, hBot);

  // Generous hollow inner tunnel for the flat olive twill strap to glide through cleanly!
  const hole = new THREE.Path();
  const hw = 0.87;
  const tBot = 0.18;
  const tTop = 0.74;
  const hr = 0.07;
  hole.moveTo(-hw + hr, tBot);
  hole.lineTo(hw - hr, tBot);
  hole.quadraticCurveTo(hw, tBot, hw, tBot + hr);
  hole.lineTo(hw, tTop - hr);
  hole.quadraticCurveTo(hw, tTop, hw - hr, tTop);
  hole.lineTo(-hw + hr, tTop);
  hole.quadraticCurveTo(-hw, tTop, -hw, tTop - hr);
  hole.lineTo(-hw, tBot + hr);
  hole.quadraticCurveTo(-hw, tBot, -hw + hr, tBot);
  outer.holes.push(hole);

  const geo = new THREE.ExtrudeGeometry(outer, {
    depth: 0.56,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.025,
    bevelSegments: 2,
    curveSegments: 10,
  });
  // ExtrudeGeometry extrudes along +Z from XY (shape.x -> X, shape.y -> Y, depth -> Z).
  // Center extrusion around Z=0, then rotate +90deg around Y so:
  //   depth (Z) -> +X (along strap), shape.x (X) -> -Z (across strap), shape.y (Y) -> +Y (outward height)!
  geo.translate(0, 0, -0.28);
  geo.rotateY(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * L4 Sculpted Antique-Brass Webbing End-Cap / Strap Tip Clamp (扁平织带金属包头 / 绳头):
 * Beveled metallic U-channel crimp cap sheathing the free end of a flat woven strap.
 * Normalized: X in [-0.35, +0.65] (along strap tip), Y in [-0.5, +0.5] (thickness), Z in [-1, +1] (across strap width).
 */
export function createStrapTipClampGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const x0 = -0.35;
  const x1 = 0.65;
  const ry = 1.0;
  const r = 0.14;
  s.moveTo(x0, -ry);
  s.lineTo(x1 - r, -ry);
  s.quadraticCurveTo(x1, -ry, x1, -ry + r);
  s.lineTo(x1, ry - r);
  s.quadraticCurveTo(x1, ry, x1 - r, ry);
  s.lineTo(x0, ry);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.64,
    bevelEnabled: true,
    bevelThickness: 0.18,
    bevelSize: 0.04,
    bevelSegments: 2,
    curveSegments: 10,
  });
  geo.rotateX(-Math.PI / 2);
  // Center thickness around Y = 0 (spans [-0.5, +0.5]) so it wraps symmetrically over top & bottom of the webbing tip!
  geo.translate(0, -0.32, 0);
  geo.computeVertexNormals();
  return geo;
}

const TRIGLIDE_WEBBING_SEGS = 52;
const UNIFIED_STRAP_SEGS = 84;

/**
 * L4 Continuous Closure-Routed EOL Sliding Ribbon Geometry (`Zone 1 + Zone 2 + Zone 3` in ONE unbroken mesh):
 * Replaces coarse triangle-masked strap cloth with a single 84-segment thick woven strap from the sewn root seam
 * around the body (strictly outside host hems) -> S-woven through the cast-brass `日` frame -> through the sewn
 * Belt-Keeper Loop -> straight into the antique-brass strap tip clamp!
 */
export function createUnifiedRoutedStrapGeometry(): THREE.BufferGeometry {
  const nStations = UNIFIED_STRAP_SEGS + 1;
  const positions = new Float32Array(nStations * 4 * 3);
  const uvs = new Float32Array(nStations * 4 * 2);
  const indices: number[] = [];
  for (let i = 0; i < UNIFIED_STRAP_SEGS; i += 1) {
    const a = i * 4;
    const b = (i + 1) * 4;
    indices.push(a + 0, b + 1, b + 0, a + 0, a + 1, b + 1);
    indices.push(a + 3, b + 3, b + 2, a + 3, b + 2, a + 2);
    indices.push(a + 3, a + 0, b + 0, a + 3, b + 0, b + 3);
    indices.push(a + 1, b + 2, b + 1, a + 1, a + 2, b + 2);
  }
  const last = UNIFIED_STRAP_SEGS * 4;
  indices.push(last + 0, last + 1, last + 2, last + 0, last + 2, last + 3);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Twin continuous 5-point C-wrap double-fold contrast bias binding rails hugging BOTH `-Z` and `+Z` edges
 * of a Closure-Routed EOL Sliding Ribbon from root seam all the way to the antique-brass strap tip clamp!
 */
export function createUnifiedRibbonBindingGeometry(): THREE.BufferGeometry {
  const nStations = UNIFIED_STRAP_SEGS + 1;
  const vertsPerRail = nStations * 5;
  const positions = new Float32Array(vertsPerRail * 2 * 3);
  const indices: number[] = [];
  for (let rail = 0; rail < 2; rail += 1) {
    const railOff = rail * vertsPerRail;
    for (let i = 0; i < UNIFIED_STRAP_SEGS; i += 1) {
      const a = railOff + i * 5;
      const b = railOff + (i + 1) * 5;
      for (let k = 0; k < 4; k += 1) {
        if (rail === 0) {
          // -Z rail: (+X) x (dir_k) points strictly outward across top, lip, and bottom!
          indices.push(a + k, b + k, a + k + 1, b + k, b + k + 1, a + k + 1);
        } else {
          // +Z rail: (dir_k) x (+X) points strictly outward across top, lip, and bottom!
          indices.push(a + k, a + k + 1, b + k, b + k, a + k + 1, b + k + 1);
        }
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  return geo;
}

function sampleRoutedStrapCatmullRom(
  rs: RoutedStrapVisualData,
  u: number,
  outPos: THREE.Vector3,
  outNorm: THREE.Vector3,
): void {
  const N = rs.stationCount;
  const pos = rs.centerPositions;
  const nrm = rs.outwardNormals;
  if (N <= 1) {
    outPos.set(pos[0] ?? 0, pos[1] ?? 0, pos[2] ?? 0);
    outNorm.set(nrm[0] ?? 0, nrm[1] ?? 1, nrm[2] ?? 0);
    return;
  }
  const f = Math.max(0, Math.min(1, u)) * (N - 1);
  const i1 = Math.min(N - 2, Math.floor(f));
  const i0 = Math.max(0, i1 - 1);
  const i2 = Math.min(N - 1, i1 + 1);
  const i3 = Math.min(N - 1, i1 + 2);
  const t = f - i1;
  const t2 = t * t;
  const t3 = t2 * t;
  // Standard centripetal-like Catmull-Rom spline weights
  const w0 = -0.5 * t3 + t2 - 0.5 * t;
  const w1 = 1.5 * t3 - 2.5 * t2 + 1.0;
  const w2 = -1.5 * t3 + 2.0 * t2 + 0.5 * t;
  const w3 = 0.5 * t3 - 0.5 * t2;
  const p0 = i0 * 3, p1 = i1 * 3, p2 = i2 * 3, p3 = i3 * 3;
  outPos.set(
    w0 * pos[p0] + w1 * pos[p1] + w2 * pos[p2] + w3 * pos[p3],
    w0 * pos[p0 + 1] + w1 * pos[p1 + 1] + w2 * pos[p2 + 1] + w3 * pos[p3 + 1],
    w0 * pos[p0 + 2] + w1 * pos[p1 + 2] + w2 * pos[p2 + 2] + w3 * pos[p3 + 2],
  );
  outNorm.set(
    nrm[p1] + (nrm[p2] - nrm[p1]) * t,
    nrm[p1 + 1] + (nrm[p2 + 1] - nrm[p1 + 1]) * t,
    nrm[p1 + 2] + (nrm[p2 + 2] - nrm[p1 + 2]) * t,
  );
  if (outNorm.lengthSq() > 1e-10) outNorm.normalize();
  else outNorm.set(0, 1, 0);
}

/**
 * Updates the unified 84-segment Closure-Routed EOL Sliding Ribbon (and optional twin contrast double-fold
 * bias binding rails) IN WORLD SPACE at 60fps:
 *  - Engaged: Zone 1 (0..32) Catmull-Rom physical strap riding strictly outside host hems ->
 *             Zone 2 (32..48) collision-free S-weave through lifted cast-brass `日` frame ->
 *             Zone 3 (48..84) live surface-conformal tail gliding inside Belt-Keeper Loop to brass tip clamp!
 *  - Released: All 84 segments follow the full dangling cut-length ribbon under gravity with brass tip clamp!
 */
function updateUnifiedRoutedStrapAndBinding(
  strapGeo: THREE.BufferGeometry,
  bindingGeo: THREE.BufferGeometry | undefined,
  rs: RoutedStrapVisualData,
  frameOrigin: THREE.Vector3,
  frameX: THREE.Vector3,
  frameY: THREE.Vector3,
  frameZ: THREE.Vector3,
  halfLenM: number,
  strapHalfWidM: number,
  frameThickM: number,
  tailLenM: number,
  sagLiftM: number,
  spineB: BoundTriGlideSpineSample[] | undefined,
  positionsB: number[] | Float32Array,
  normsB: Float32Array,
  signB: number,
  texScaleM = 0.018,
  bindingWidthMm = 9,
): { endPos: THREE.Vector3; endTan: THREE.Vector3; endNorm: THREE.Vector3; endZ: THREE.Vector3 } {
  const posAttr = strapGeo.getAttribute('position') as THREE.BufferAttribute;
  const uvAttr = strapGeo.getAttribute('uv') as THREE.BufferAttribute;
  const posArr = posAttr.array as Float32Array;
  const uvArr = uvAttr.array as Float32Array;

  const ribbonHalfT = 0.00060;
  const nStations = UNIFIED_STRAP_SEGS + 1;
  const centers: THREE.Vector3[] = new Array(nStations);
  const normals: THREE.Vector3[] = new Array(nStations);
  const inBuckleZone = new Uint8Array(nStations);

  if (rs.engaged && spineB && spineB.length >= 2) {
    const sZone1 = 32; // stations 0..32: root seam -> outside host hem -> rear brass slot entry
    const sWrap = 16;  // stations 32..48: UNDER rear bar -> OVER center crossbar -> UNDER front bar
    const sTailStart = sZone1 + sWrap; // station 48
    const sTail = UNIFIED_STRAP_SEGS - sTailStart; // stations 48..84: surface-conformal tail

    const yEntry = 0.00064;
    const yCrown = frameThickM * 0.78 + ribbonHalfT + 0.00010;
    const yExit = 0.00072;
    const xEntry = -halfLenM * 1.16;
    const xExit = halfLenM * 1.12;
    const slotEntryPt = frameOrigin
      .clone()
      .addScaledVector(frameX, xEntry)
      .addScaledVector(frameY, yEntry);

    // Zone 1: Smooth Catmull-Rom physical strap with G1 blend into the exact lifted rear brass slot!
    const blendStart = sZone1 - 5;
    for (let i = 0; i <= sZone1; i += 1) {
      const u = i / sZone1;
      const p = new THREE.Vector3();
      const n = new THREE.Vector3();
      sampleRoutedStrapCatmullRom(rs, u, p, n);
      if (i >= blendStart) {
        const alpha = (i - blendStart) / (sZone1 - blendStart);
        const sm = alpha * alpha * (3 - 2 * alpha);
        // Project smoothly onto the incoming entry tangent approaching `slotEntryPt`
        const leadDist = (1 - alpha) * 0.018;
        const entryApproach = slotEntryPt.clone().addScaledVector(frameX, -leadDist);
        p.lerp(entryApproach, sm);
        n.lerp(frameY, sm).normalize();
      }
      centers[i] = p;
      normals[i] = n;
    }

    // Zone 2: Collision-free S-weave inside the curvature-lifted cast-brass `日` frame
    for (let i = 1; i <= sWrap; i += 1) {
      const u = i / sWrap;
      const x = xEntry + (xExit - xEntry) * u;
      const sArch = Math.max(0, Math.min(1, (u - 0.18) / 0.64));
      const arch = sArch > 0 && sArch < 1 ? Math.pow(Math.sin(sArch * Math.PI), 0.58) : 0;
      const baseY = yEntry + (yExit - yEntry) * u;
      const y = baseY + (yCrown - baseY) * arch;
      centers[sZone1 + i] = frameOrigin
        .clone()
        .addScaledVector(frameX, x)
        .addScaledVector(frameY, y);
      normals[sZone1 + i] = frameY.clone();
      inBuckleZone[sZone1 + i] = 1;
    }
    inBuckleZone[sZone1] = 1;

    // Zone 3: Real-time surface-conformal tail gliding through Belt-Keeper Loop to brass tip clamp!
    const effTailM = Math.max(0.012, tailLenM);
    const startSMm = xExit * 1000;
    const baseTailHoverM = 0.00205;
    const surfP = new THREE.Vector3();
    const surfN = new THREE.Vector3();
    for (let k = 1; k <= sTail; k += 1) {
      const f = k / sTail;
      const sDistM = f * effTailM;
      const sMm = startSMm + sDistM * 1000;
      sampleTriGlideSpineB(spineB, sMm, positionsB, normsB, signB, surfP, surfN);
      // Smoothly taper any local buckle sagitta lift back to exact 2.05mm before the Belt-Keeper Loop (+29mm)
      const liftDecay = Math.max(0, 1 - sDistM / 0.020);
      const hoverM = baseTailHoverM + sagLiftM * liftDecay * 0.85;
      const conformalPt = surfP.clone().addScaledVector(surfN, hoverM);
      if (k <= 4) {
        const alpha = k / 4;
        const linearExit = frameOrigin
          .clone()
          .addScaledVector(frameX, xExit + sDistM)
          .addScaledVector(frameY, yExit);
        conformalPt.lerpVectors(linearExit, conformalPt, alpha);
        surfN.lerpVectors(frameY, surfN, alpha).normalize();
      }
      centers[sTailStart + k] = conformalPt;
      normals[sTailStart + k] = surfN.clone();
    }
  } else {
    // Released / unbuckled: entire 84-segment cut-length strap hangs naturally under gravity!
    for (let i = 0; i < nStations; i += 1) {
      const u = i / UNIFIED_STRAP_SEGS;
      const p = new THREE.Vector3();
      const n = new THREE.Vector3();
      sampleRoutedStrapCatmullRom(rs, u, p, n);
      centers[i] = p;
      normals[i] = n;
    }
  }

  let accLen = 0;
  let prevZ = frameZ.clone();
  const endTan = new THREE.Vector3();
  const endNorm = new THREE.Vector3();
  const endZ = new THREE.Vector3();

  const bindAttr = bindingGeo ? (bindingGeo.getAttribute('position') as THREE.BufferAttribute) : null;
  const bindArr = bindAttr ? (bindAttr.array as Float32Array) : null;
  const vertsPerRail = nStations * 5;
  const railWidthM = Math.max(0.0028, Math.min(strapHalfWidM * 0.42, (bindingWidthMm * 0.44) * 0.001));
  const railLipM = 0.00042;

  for (let i = 0; i < nStations; i += 1) {
    const prev = Math.max(0, i - 1);
    const next = Math.min(nStations - 1, i + 1);
    if (i > 0) accLen += centers[i].distanceTo(centers[i - 1]);

    const tan = centers[next].clone().sub(centers[prev]);
    if (tan.lengthSq() < 1e-12) tan.copy(frameX);
    else tan.normalize();

    const norm = normals[i].clone();
    norm.addScaledVector(tan, -norm.dot(tan));
    if (norm.lengthSq() < 1e-10) norm.copy(frameY);
    else norm.normalize();

    const zDir = new THREE.Vector3().crossVectors(tan, norm);
    if (zDir.lengthSq() < 1e-10) zDir.copy(prevZ);
    else zDir.normalize();
    if (zDir.dot(prevZ) < 0) zDir.negate();
    prevZ = zDir;

    const c = centers[i];
    const topX = c.x + norm.x * ribbonHalfT;
    const topY = c.y + norm.y * ribbonHalfT;
    const topZ = c.z + norm.z * ribbonHalfT;
    const botX = c.x - norm.x * ribbonHalfT;
    const botY = c.y - norm.y * ribbonHalfT;
    const botZ = c.z - norm.z * ribbonHalfT;
    const wx = zDir.x * strapHalfWidM;
    const wy = zDir.y * strapHalfWidM;
    const wz = zDir.z * strapHalfWidM;

    const baseP = i * 12;
    posArr[baseP + 0] = topX - wx;
    posArr[baseP + 1] = topY - wy;
    posArr[baseP + 2] = topZ - wz;
    posArr[baseP + 3] = topX + wx;
    posArr[baseP + 4] = topY + wy;
    posArr[baseP + 5] = topZ + wz;
    posArr[baseP + 6] = botX + wx;
    posArr[baseP + 7] = botY + wy;
    posArr[baseP + 8] = botZ + wz;
    posArr[baseP + 9] = botX - wx;
    posArr[baseP + 10] = botY - wy;
    posArr[baseP + 11] = botZ - wz;

    // 1:1 woven twill UV mapping flowing continuously from root seam through brass buckle into tail!
    const tileM = Math.max(0.008, texScaleM);
    const uTex = accLen / tileM;
    const vTex = (strapHalfWidM * 2) / tileM;
    const baseUv = i * 8;
    uvArr[baseUv + 0] = uTex;
    uvArr[baseUv + 1] = 0;
    uvArr[baseUv + 2] = uTex;
    uvArr[baseUv + 3] = vTex;
    uvArr[baseUv + 4] = uTex;
    uvArr[baseUv + 5] = vTex;
    uvArr[baseUv + 6] = uTex;
    uvArr[baseUv + 7] = 0;

    // Update twin 5-point C-wrap contrast bias binding rails hugging BOTH -Z and +Z strap edges!
    if (bindArr) {
      // Slightly slimmer thickness inside tight brass buckle bars (0.72mm) vs plush 0.88mm on free strap & tail
      const railHalfT = inBuckleZone[i] ? 0.00072 : 0.00088;
      const inDist = Math.max(0.002, strapHalfWidM - railWidthM);
      for (let rail = 0; rail < 2; rail += 1) {
        const edgeSign = rail === 0 ? -1 : 1;
        const ex = zDir.x * edgeSign;
        const ey = zDir.y * edgeSign;
        const ez = zDir.z * edgeSign;
        const inX = c.x + ex * inDist;
        const inY = c.y + ey * inDist;
        const inZ = c.z + ez * inDist;
        const outX = c.x + ex * strapHalfWidM;
        const outY = c.y + ey * strapHalfWidM;
        const outZ = c.z + ez * strapHalfWidM;
        const lipX = outX + ex * railLipM;
        const lipY = outY + ey * railLipM;
        const lipZ = outZ + ez * railLipM;
        const nxT = norm.x * railHalfT;
        const nyT = norm.y * railHalfT;
        const nzT = norm.z * railHalfT;

        const bBase = (rail * vertsPerRail + i * 5) * 3;
        // p0: top-inner
        bindArr[bBase + 0] = inX + nxT;
        bindArr[bBase + 1] = inY + nyT;
        bindArr[bBase + 2] = inZ + nzT;
        // p1: top-outer
        bindArr[bBase + 3] = outX + nxT;
        bindArr[bBase + 4] = outY + nyT;
        bindArr[bBase + 5] = outZ + nzT;
        // p2: rounded outer cut-lip
        bindArr[bBase + 6] = lipX;
        bindArr[bBase + 7] = lipY;
        bindArr[bBase + 8] = lipZ;
        // p3: bot-outer
        bindArr[bBase + 9] = outX - nxT;
        bindArr[bBase + 10] = outY - nyT;
        bindArr[bBase + 11] = outZ - nzT;
        // p4: bot-inner
        bindArr[bBase + 12] = inX - nxT;
        bindArr[bBase + 13] = inY - nyT;
        bindArr[bBase + 14] = inZ - nzT;
      }
    }

    if (i === nStations - 1) {
      endTan.copy(tan);
      endNorm.copy(norm);
      endZ.copy(zDir);
    }
  }

  posAttr.needsUpdate = true;
  uvAttr.needsUpdate = true;
  strapGeo.computeVertexNormals();
  strapGeo.computeBoundingSphere();

  if (bindingGeo && bindAttr) {
    bindAttr.needsUpdate = true;
    bindingGeo.computeVertexNormals();
    bindingGeo.computeBoundingSphere();
  }

  return {
    endPos: centers[nStations - 1],
    endTan,
    endNorm,
    endZ,
  };
}

/**
 * L4 Analytic Hybrid-Threaded Webbing Ribbon Geometry for `tri_glide` sliders:
 * Solid 3D thick strap ribbon (`TRIGLIDE_WEBBING_SEGS` lengthwise stations, top + bottom + 2 side edges + tip cap)
 * updated in-place at 60fps in the buckle's local frame (X = along strap, Y = outward normal, Z = across strap).
 */
export function createTriGlideWebbingGeometry(): THREE.BufferGeometry {
  const nStations = TRIGLIDE_WEBBING_SEGS + 1;
  // 4 vertices per station: 0=topLeft, 1=topRight, 2=botRight, 3=botLeft (duplicate faces for crisp shading)
  const positions = new Float32Array(nStations * 4 * 3);
  const uvs = new Float32Array(nStations * 4 * 2);
  const indices: number[] = [];
  for (let i = 0; i < TRIGLIDE_WEBBING_SEGS; i += 1) {
    const a = i * 4;
    const b = (i + 1) * 4;
    // Outward-facing CCW winding so normals face +Y (top), -Y (bottom), -Z (left), +Z (right)!
    // Top face (0=-Z, 1=+Z): (+Z) x (+X) = +Y outward!
    indices.push(a + 0, b + 1, b + 0, a + 0, a + 1, b + 1);
    // Bottom face (3=-Z, 2=+Z): (+X) x (+Z) = -Y outward!
    indices.push(a + 3, b + 3, b + 2, a + 3, b + 2, a + 2);
    // Left side edge (3=bot-Z, 0=top-Z): (+X) x (+Y) = -Z outward!
    indices.push(a + 3, a + 0, b + 0, a + 3, b + 0, b + 3);
    // Right side edge (1=top+Z, 2=bot+Z): (+Y) x (+X) = +Z outward!
    indices.push(a + 1, b + 2, b + 1, a + 1, a + 2, b + 2);
  }
  // End cap at final station (+X outward!)
  const last = TRIGLIDE_WEBBING_SEGS * 4;
  indices.push(last + 0, last + 1, last + 2, last + 0, last + 2, last + 3);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Updates a `tri_glide` analytic webbing ribbon geometry in-place to follow the exact physical
 * S-weave path (rear entry -> Slot 1 -> OVER center brass crossbar -> Slot 2 -> Keeper Loop ->
 * body-hugging curved tail of exact conserved length `tailLenM`).
 * Returns the local `(endX, endY, endPitchRad)` of the free strap tip for mounting the brass tip clamp!
 */
export function updateTriGlideWebbingGeometry(
  geo: THREE.BufferGeometry,
  halfLenM: number,
  strapHalfWidM: number,
  frameThickM: number,
  tailLenM: number,
  curveRadiusM = 0.095,
  texScaleM = 0.018,
): { endX: number; endY: number; endPitchRad: number; keeperX: number; keeperY: number; keeperPitchRad: number } {
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  const uvAttr = geo.getAttribute('uv') as THREE.BufferAttribute;
  const posArr = posAttr.array as Float32Array;
  const uvArr = uvAttr.array as Float32Array;

  const ribbonHalfT = 0.00062; // crisp 1.24mm woven twill/webbing strap thickness
  const nStations = TRIGLIDE_WEBBING_SEGS + 1;
  const sWrapSegs = 16; // stations 0..16 cover S-weave inside the brass frame [-1.1*halfLenM .. +1.1*halfLenM]
  const sTailSegs = TRIGLIDE_WEBBING_SEGS - sWrapSegs; // stations 16..42 cover curved tail [0 .. tailLenM]

  const xs = new Float64Array(nStations);
  const ys = new Float64Array(nStations);

  // 1. Collision-free analytic S-weave: UNDER rear brass bar -> OVER center crossbar -> UNDER front brass bar!
  //    (Brass frame sits in Y = [0.26, 0.78] * frameThickM = [1.14mm, 3.43mm])
  const yEntry = 0.00045; // top = 1.07mm < 1.14mm (cleanly UNDER rear brass bar!)
  const yCrown = frameThickM * 0.78 + ribbonHalfT + 0.00008; // bot = 3.51mm > 3.43mm (cleanly OVER center bar!)
  const yExit = 0.00048; // top = 1.10mm < 1.14mm (cleanly UNDER front brass bar & into hollow keeper!)
  for (let i = 0; i <= sWrapSegs; i += 1) {
    const u = i / sWrapSegs; // 0 -> -1.10*halfLenM, 0.5 -> center crossbar (x=0), 1 -> +1.10*halfLenM
    const x = (-1.1 + 2.2 * u) * halfLenM;
    // Flat under outer rear/front bars (u <= 0.18 or u >= 0.82), smooth broad arch over center crossbar!
    const s = Math.max(0, Math.min(1, (u - 0.18) / 0.64));
    const arch = s > 0 && s < 1 ? Math.pow(Math.sin(s * Math.PI), 0.58) : 0;
    const baseY = yEntry + (yExit - yEntry) * u;
    const y = baseY + (yCrown - baseY) * arch;
    xs[i] = x;
    ys[i] = y;
  }

  // 2. Smooth body-hugging curved tail of exact conserved length `tailLenM`
  const xStart = xs[sWrapSegs];
  const yStart = ys[sWrapSegs];
  const R = Math.max(0.055, curveRadiusM);
  const effTailM = Math.max(0.012, tailLenM);
  for (let k = 1; k <= sTailSegs; k += 1) {
    const f = k / sTailSegs;
    const s = f * effTailM;
    const th = s / R;
    xs[sWrapSegs + k] = xStart + R * Math.sin(th);
    // Gentle lift near keeper followed by smooth anatomical curve hugging the torso!
    ys[sWrapSegs + k] = yStart - R * (1 - Math.cos(th)) + 0.0004 * Math.sin(Math.min(Math.PI, f * Math.PI));
  }

  let accLen = 0;
  for (let i = 0; i < nStations; i += 1) {
    const prev = Math.max(0, i - 1);
    const next = Math.min(nStations - 1, i + 1);
    if (i > 0) accLen += Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]);
    let tx = xs[next] - xs[prev];
    let ty = ys[next] - ys[prev];
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl;
    ty /= tl;
    // Outward normal in XY plane (+Y side of ribbon)
    const nx = -ty;
    const ny = tx;

    const topX = xs[i] + nx * ribbonHalfT;
    const topY = ys[i] + ny * ribbonHalfT;
    const botX = xs[i] - nx * ribbonHalfT;
    const botY = ys[i] - ny * ribbonHalfT;

    const baseP = i * 12;
    // 0: topLeft (-Z)
    posArr[baseP + 0] = topX;
    posArr[baseP + 1] = topY;
    posArr[baseP + 2] = -strapHalfWidM;
    // 1: topRight (+Z)
    posArr[baseP + 3] = topX;
    posArr[baseP + 4] = topY;
    posArr[baseP + 5] = strapHalfWidM;
    // 2: botRight (+Z)
    posArr[baseP + 6] = botX;
    posArr[baseP + 7] = botY;
    posArr[baseP + 8] = strapHalfWidM;
    // 3: botLeft (-Z)
    posArr[baseP + 9] = botX;
    posArr[baseP + 10] = botY;
    posArr[baseP + 11] = -strapHalfWidM;

    const tileM = Math.max(0.008, texScaleM);
    const uTex = accLen / tileM;
    const vTex = (strapHalfWidM * 2) / tileM;
    const baseUv = i * 8;
    uvArr[baseUv + 0] = uTex;
    uvArr[baseUv + 1] = 0;
    uvArr[baseUv + 2] = uTex;
    uvArr[baseUv + 3] = vTex;
    uvArr[baseUv + 4] = uTex;
    uvArr[baseUv + 5] = vTex;
    uvArr[baseUv + 6] = uTex;
    uvArr[baseUv + 7] = 0;
  }

  posAttr.needsUpdate = true;
  uvAttr.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  // Compute keeper station cleanly near start of tail (7mm past front brass bar)
  const keeperDist = Math.min(effTailM * 0.48, 0.0085);
  const keeperTh = keeperDist / R;
  const endTh = effTailM / R;

  return {
    endX: xs[nStations - 1],
    endY: ys[nStations - 1],
    endPitchRad: -endTh,
    keeperX: xStart + R * Math.sin(keeperTh),
    keeperY: yStart - R * (1 - Math.cos(keeperTh)),
    keeperPitchRad: -keeperTh,
  };
}

/**
 * Evaluates a pre-bound `panelB` barycentric surface spine at arc distance `sMm`,
 * returning world-space position & strictly outward unit normal on `panelB`'s live deformed 3D mesh!
 */
function sampleTriGlideSpineB(
  spine: BoundTriGlideSpineSample[],
  sMm: number,
  positionsB: number[] | Float32Array,
  normsB: Float32Array,
  signB: number,
  outPos: THREE.Vector3,
  outNorm: THREE.Vector3,
): boolean {
  const n = spine.length;
  if (n === 0) return false;
  if (sMm <= spine[0].sMm) {
    evalBoundPoint(spine[0].point, positionsB, normsB, outPos, outNorm);
    outNorm.multiplyScalar(signB).normalize();
    return true;
  }
  const last = spine[n - 1];
  if (sMm >= last.sMm) {
    // Beyond end of `panelB`: extrapolate tangentially along last segment with gentle anatomical wrap
    const prev = spine[Math.max(0, n - 2)];
    const p0 = new THREE.Vector3();
    const n0 = new THREE.Vector3();
    const p1 = new THREE.Vector3();
    const n1 = new THREE.Vector3();
    evalBoundPoint(prev.point, positionsB, normsB, p0, n0);
    evalBoundPoint(last.point, positionsB, normsB, p1, n1);
    n1.multiplyScalar(signB).normalize();
    const tan = p1.clone().sub(p0);
    tan.addScaledVector(n1, -tan.dot(n1));
    if (tan.lengthSq() > 1e-10) tan.normalize();
    else tan.set(1, 0, 0);
    const extraM = (sMm - last.sMm) * 0.001;
    const R = 0.072;
    const th = extraM / R;
    outPos
      .copy(p1)
      .addScaledVector(tan, R * Math.sin(th))
      .addScaledVector(n1, -R * (1 - Math.cos(th)));
    outNorm
      .copy(n1)
      .multiplyScalar(Math.cos(th))
      .addScaledVector(tan, Math.sin(th))
      .normalize();
    return true;
  }
  let hi = 1;
  while (hi < n - 1 && spine[hi].sMm < sMm) hi += 1;
  const a = spine[hi - 1];
  const b = spine[hi];
  const f = Math.max(0, Math.min(1, (sMm - a.sMm) / Math.max(1e-6, b.sMm - a.sMm)));
  const p0 = new THREE.Vector3();
  const n0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const n1 = new THREE.Vector3();
  evalBoundPoint(a.point, positionsB, normsB, p0, n0);
  evalBoundPoint(b.point, positionsB, normsB, p1, n1);
  outPos.copy(p0).lerp(p1, f);
  outNorm.copy(n0).lerp(n1, f).multiplyScalar(signB).normalize();
  return true;
}

/**
 * Updates a `tri_glide` analytic webbing ribbon geometry IN WORLD SPACE so:
 *  - Stations 0..16 weave collision-free through the exterior-mounted cast-brass `日` frame
 *    (UNDER rear bar -> OVER center crossbar -> UNDER front bar), and
 *  - Stations 16..48 conform point-by-point `+2.05mm` OUTSIDE `panelB`'s REAL LIVE DEFORMED 3D MESH,
 *    gliding dead-center inside the sewn fabric Belt-Keeper Loop (`Part B`) with ZERO clipping and ZERO floating fins!
 */
function updateTriGlideWebbingSurfaceConformal(
  geo: THREE.BufferGeometry,
  frameOrigin: THREE.Vector3,
  frameX: THREE.Vector3,
  frameY: THREE.Vector3,
  frameZ: THREE.Vector3,
  halfLenM: number,
  strapHalfWidM: number,
  frameThickM: number,
  tailLenM: number,
  spineB: BoundTriGlideSpineSample[],
  positionsB: number[] | Float32Array,
  normsB: Float32Array,
  signB: number,
  incomingEntryPos?: THREE.Vector3,
  incomingEntryNorm?: THREE.Vector3,
  texScaleM = 0.018,
  sagLiftM = 0,
): { endPos: THREE.Vector3; endTan: THREE.Vector3; endNorm: THREE.Vector3; endZ: THREE.Vector3 } {
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  const uvAttr = geo.getAttribute('uv') as THREE.BufferAttribute;
  const posArr = posAttr.array as Float32Array;
  const uvArr = uvAttr.array as Float32Array;

  const ribbonHalfT = 0.00060; // crisp 1.20mm woven twill/webbing strap thickness
  const nStations = TRIGLIDE_WEBBING_SEGS + 1;
  const sBridgeSegs = 4; // stations 0..4 seamlessly bridge solid unmasked `panelA` cloth into the rear brass bar!
  const sWrapSegs = 16;  // stations 4..20 weave UNDER rear bar -> OVER center crossbar -> UNDER front bar
  const sTailStart = sBridgeSegs + sWrapSegs; // station 20
  const sTailSegs = TRIGLIDE_WEBBING_SEGS - sTailStart; // stations 20..52 march along `panelB`'s live surface
  const tailHoverM = 0.00205; // strictly +2.05mm outside `panelB`'s live surface (bottom +1.45mm, top +2.65mm < 3.31mm loop!)

  const centers: THREE.Vector3[] = new Array(nStations);
  const normals: THREE.Vector3[] = new Array(nStations);

  // 1. Collision-free S-weave inside the brass `日` frame (anchored cleanly above `panelB`'s Box-X pad)
  const yEntry = 0.00062; // top = 1.22mm < 1.34mm rear brass bar bottom!
  const yCrown = frameThickM * 0.78 + ribbonHalfT + 0.00010; // bot > 3.74mm center brass bar top!
  const yExit = 0.00072; // matches `tailHoverM` above `panelB` smoothly (`1.25 + 0.72 = 1.97mm`)!
  const xEntry = -halfLenM * 1.18;
  const xExit = halfLenM * 1.12;
  const slotEntryPt = frameOrigin
    .clone()
    .addScaledVector(frameX, xEntry)
    .addScaledVector(frameY, yEntry);

  // 0. Zero-gap incoming cloth-to-buckle bridge (eliminates coarse-mesh masking gap even under heavy tension!)
  const bridgeStartPt = incomingEntryPos
    ? incomingEntryPos.clone().addScaledVector(incomingEntryNorm ?? frameY, 0.00065)
    : frameOrigin
        .clone()
        .addScaledVector(frameX, xEntry - 0.016)
        .addScaledVector(frameY, yEntry * 0.5);
  const bridgeStartNorm = (incomingEntryNorm ?? frameY).clone().normalize();
  for (let i = 0; i < sBridgeSegs; i += 1) {
    const t = i / sBridgeSegs;
    const smoothT = t * t * (3 - 2 * t);
    centers[i] = new THREE.Vector3().lerpVectors(bridgeStartPt, slotEntryPt, t);
    normals[i] = new THREE.Vector3().lerpVectors(bridgeStartNorm, frameY, smoothT).normalize();
  }

  for (let i = 0; i <= sWrapSegs; i += 1) {
    const u = i / sWrapSegs;
    const x = xEntry + (xExit - xEntry) * u;
    const sArch = Math.max(0, Math.min(1, (u - 0.18) / 0.64));
    const arch = sArch > 0 && sArch < 1 ? Math.pow(Math.sin(sArch * Math.PI), 0.58) : 0;
    const baseY = yEntry + (yExit - yEntry) * u;
    const y = baseY + (yCrown - baseY) * arch;
    centers[sBridgeSegs + i] = frameOrigin
      .clone()
      .addScaledVector(frameX, x)
      .addScaledVector(frameY, y);
    normals[sBridgeSegs + i] = frameY.clone();
  }

  // 2. Real-time surface-conformal tail marching along `panelB`'s live deformed 3D mesh!
  const effTailM = Math.max(0.012, tailLenM);
  const startSMm = xExit * 1000;
  const surfP = new THREE.Vector3();
  const surfN = new THREE.Vector3();
  for (let k = 1; k <= sTailSegs; k += 1) {
    const f = k / sTailSegs;
    const sDistM = f * effTailM;
    const sMm = startSMm + sDistM * 1000;
    sampleTriGlideSpineB(spineB, sMm, positionsB, normsB, signB, surfP, surfN);
    const liftDecay = Math.max(0, 1 - sDistM / 0.026);
    const conformalPt = surfP.clone().addScaledVector(surfN, tailHoverM + sagLiftM * liftDecay * 0.85);
    // Smooth C1 blend over first 3 stations past the front brass bar
    if (k <= 3) {
      const alpha = k / 3;
      const linearExit = frameOrigin
        .clone()
        .addScaledVector(frameX, xExit + sDistM)
        .addScaledVector(frameY, yExit);
      conformalPt.lerpVectors(linearExit, conformalPt, alpha);
      surfN.lerpVectors(frameY, surfN, alpha).normalize();
    }
    centers[sTailStart + k] = conformalPt;
    normals[sTailStart + k] = surfN.clone();
  }

  let accLen = 0;
  let prevZ = frameZ.clone();
  const endTan = new THREE.Vector3();
  const endNorm = new THREE.Vector3();
  const endZ = new THREE.Vector3();

  for (let i = 0; i < nStations; i += 1) {
    const prev = Math.max(0, i - 1);
    const next = Math.min(nStations - 1, i + 1);
    if (i > 0) accLen += centers[i].distanceTo(centers[i - 1]);

    const tan = centers[next].clone().sub(centers[prev]);
    if (tan.lengthSq() < 1e-12) tan.copy(frameX);
    else tan.normalize();

    const norm = normals[i].clone();
    norm.addScaledVector(tan, -norm.dot(tan));
    if (norm.lengthSq() < 1e-10) norm.copy(frameY);
    else norm.normalize();

    const zDir = new THREE.Vector3().crossVectors(tan, norm);
    if (zDir.lengthSq() < 1e-10) zDir.copy(prevZ);
    else zDir.normalize();
    if (zDir.dot(prevZ) < 0) zDir.negate();
    prevZ = zDir;

    const c = centers[i];
    const topX = c.x + norm.x * ribbonHalfT;
    const topY = c.y + norm.y * ribbonHalfT;
    const topZ = c.z + norm.z * ribbonHalfT;
    const botX = c.x - norm.x * ribbonHalfT;
    const botY = c.y - norm.y * ribbonHalfT;
    const botZ = c.z - norm.z * ribbonHalfT;
    const wx = zDir.x * strapHalfWidM;
    const wy = zDir.y * strapHalfWidM;
    const wz = zDir.z * strapHalfWidM;

    const baseP = i * 12;
    // 0: topLeft (-Z)
    posArr[baseP + 0] = topX - wx;
    posArr[baseP + 1] = topY - wy;
    posArr[baseP + 2] = topZ - wz;
    // 1: topRight (+Z)
    posArr[baseP + 3] = topX + wx;
    posArr[baseP + 4] = topY + wy;
    posArr[baseP + 5] = topZ + wz;
    // 2: botRight (+Z)
    posArr[baseP + 6] = botX + wx;
    posArr[baseP + 7] = botY + wy;
    posArr[baseP + 8] = botZ + wz;
    // 3: botLeft (-Z)
    posArr[baseP + 9] = botX - wx;
    posArr[baseP + 10] = botY - wy;
    posArr[baseP + 11] = botZ - wz;

    const tileM = Math.max(0.008, texScaleM);
    const uTex = accLen / tileM;
    const vTex = (strapHalfWidM * 2) / tileM;
    const baseUv = i * 8;
    uvArr[baseUv + 0] = uTex;
    uvArr[baseUv + 1] = 0;
    uvArr[baseUv + 2] = uTex;
    uvArr[baseUv + 3] = vTex;
    uvArr[baseUv + 4] = uTex;
    uvArr[baseUv + 5] = vTex;
    uvArr[baseUv + 6] = uTex;
    uvArr[baseUv + 7] = 0;

    if (i === nStations - 1) {
      endTan.copy(tan);
      endNorm.copy(norm);
      endZ.copy(zDir);
    }
  }

  posAttr.needsUpdate = true;
  uvAttr.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  return {
    endPos: centers[nStations - 1],
    endTan,
    endNorm,
    endZ,
  };
}

/**
 * Tests whether a 2D panel-local point `(xMm, yMm)` lies inside the masked crossed/tail zone
 * of any currently engaged `tri_glide` closure (shared by both cloth triangle masking AND 3D stitch masking
 * so zero orphaned hem stitches ever float in mid-air past a buckle!).
 */
function isPoint2DInMaskedTriGlideTail(
  panelName: string,
  xMm: number,
  yMm: number,
  activeTriGlides: BoundClosureVisual[],
  liveStateByName?: Map<string, LiveClosureVisualState>,
  forStitches = false,
  routedStraps?: RoutedStrapVisualData[],
): boolean {
  // First: mask any integral cantilevered strap lobe superseded by a unified Closure-Routed EOL Sliding Ribbon
  if (routedStraps && routedStraps.length > 0) {
    for (const rs of routedStraps) {
      const lobe = rs.replacedLobe2D;
      if (!lobe || rs.panelA !== panelName) continue;
      const dx = xMm - lobe.rootXMm;
      const dy = yMm - lobe.rootYMm;
      const along = dx * lobe.axisX + dy * lobe.axisY;
      const across = Math.abs(dx * -lobe.axisY + dy * lobe.axisX);
      const cutS = forStitches ? lobe.minSMm - 3.5 : lobe.minSMm;
      if (along > cutS && across <= lobe.halfWidthMm) {
        return true;
      }
    }
  }
  for (const cl of activeTriGlides) {
    if (cl.localXA === undefined || cl.localYA === undefined) continue;
    const axisAng = cl.adjustAxisAngleRad ?? 0;
    const ax = Math.cos(axisAng);
    const ay = Math.sin(axisAng);
    const tx = -ay;
    const ty = ax;
    const halfBand = Math.max(14, ((cl.widthM ?? cl.radiusM * 2) * 1000) * 0.72);
    const activeOff = liveStateByName?.get(cl.name)?.activeOffsetMm ?? cl.activeOffsetMm ?? 0;

    if (cl.panelA === panelName) {
      const dx = xMm - cl.localXA;
      const dy = yMm - cl.localYA;
      const along = dx * ax + dy * ay;
      const across = Math.abs(dx * tx + dy * ty);
      // Keep incoming `panelA` cloth reaching cleanly into the buckle entry (`+4.5mm`) so coarse Std (22mm)
      // meshes never tear open a hole behind the brass frame; stop hem stitches/binding cleanly at entry (`-4mm`).
      const cutThreshold = forStitches ? activeOff - 4.0 : activeOff + 4.5;
      if (along > cutThreshold && across <= halfBand) {
        return true;
      }
    }
    if (
      cl.panelA === cl.panelB &&
      cl.panelB === panelName &&
      cl.localXB !== undefined &&
      cl.localYB !== undefined
    ) {
      // Only mask unused excess tip on separate parallel tabs (e.g. chest_clasp);
      // NEVER mask the front collar of a collinear single-loop strap (e.g. neck_cord)!
      const isSeparateParallelTab =
        Math.abs((cl.localXA - cl.localXB) * tx + (cl.localYA - cl.localYB) * ty) > halfBand;
      if (isSeparateParallelTab) {
        const dxB = xMm - cl.localXB;
        const dyB = yMm - cl.localYB;
        const alongB = dxB * ax + dyB * ay;
        const acrossB = Math.abs(dxB * tx + dyB * ty);
        // Preserve live lobe-B fabric beneath the 4-edge Box-X Anchor Tab (`<= 12mm`), mask excess tip beyond it!
        const cutThresholdB = forStitches ? 8.5 : 12.0;
        if (alongB > cutThresholdB && acrossB <= halfBand) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Builds a masked triangle index array for a cloth panel that cleanly hides excess crossed/tail
 * triangles past any currently engaged `tri_glide` buckle (replaced seamlessly by the analytic
 * S-threaded webbing + conserved-length tail + brass tip clamp!). Restores all triangles when open.
 */
export function computeMaskedPanelIndicesForClosures(
  pm: PanelMesh3D,
  closures: BoundClosureVisual[],
  liveStateByName?: Map<string, LiveClosureVisualState>,
  routedStraps?: RoutedStrapVisualData[],
): Uint32Array | null {
  const activeTriGlides = closures.filter((cl) => {
    if (cl.kind !== 'tri_glide') return false;
    if (cl.panelA !== pm.panelName && cl.panelB !== pm.panelName) return false;
    const engaged = liveStateByName?.get(cl.name)?.engaged ?? cl.initiallyClosed;
    return engaged;
  });
  const hasRoutedLobe = Boolean(routedStraps?.some((rs) => rs.panelA === pm.panelName && rs.replacedLobe2D));
  if (activeTriGlides.length === 0 && !hasRoutedLobe) return null;

  const src = pm.indices;
  const out = new Uint32Array(src.length);
  const coords = pm.panelCoordsMm;

  for (let i = 0; i < src.length; i += 3) {
    const v0 = src[i];
    const v1 = src[i + 1];
    const v2 = src[i + 2];
    const cx = (coords[v0 * 2] + coords[v1 * 2] + coords[v2 * 2]) / 3;
    const cy = (coords[v0 * 2 + 1] + coords[v1 * 2 + 1] + coords[v2 * 2 + 1]) / 3;
    const hidden = isPoint2DInMaskedTriGlideTail(
      pm.panelName,
      cx,
      cy,
      activeTriGlides,
      liveStateByName,
      false,
      routedStraps,
    );

    if (hidden) {
      out[i] = v0;
      out[i + 1] = v0;
      out[i + 2] = v0;
    } else {
      out[i] = v0;
      out[i + 1] = v1;
      out[i + 2] = v2;
    }
  }
  return out;
}

/**
 * L4 Wrapped-Thread Button Shank Neck anchoring a fastened button down through the buttonhole slit.
 */
export function createButtonShankGeometry(): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(0.24, 0.28, 0.42, 12);
  geo.translate(0, 0.21, 0);
  return geo;
}

export interface ClosureMeshEntry {
  spec: BoundClosureVisual;
  partA: THREE.Mesh;
  partB: THREE.Mesh;
  latchMesh?: THREE.Mesh;
  /** Part A: 4-edge Box-X stitched fabric anchor tab sewn directly onto `panelB`'s exterior. */
  anchorTabMesh?: THREE.Mesh;
  /** Analytic S-threaded webbing ribbon + surface-conformal conserved-length tail mesh for `tri_glide` sliders. */
  webbingMesh?: THREE.Mesh;
  /** Unified 84-segment Closure-Routed EOL Sliding Ribbon mesh (`Zone 1 + Zone 2 + Zone 3`) for dedicated strap panels. */
  unifiedRibbonMesh?: THREE.Mesh;
  /** Twin continuous 5-point C-wrap contrast bias binding rails hugging BOTH edges of `unifiedRibbonMesh`. */
  ribbonBindingMesh?: THREE.Mesh;
  /** Sculpted antique-brass webbing end-cap / strap tip clamp (金属包头/绳头) at the tail tip. */
  tipClampMesh?: THREE.Mesh;
  /** Invisible generous raycast target box enabling effortless 3D click selection of the buckle. */
  hitMesh?: THREE.Mesh;
  /** Additional dark keyhole slit meshes for multi-slot adjustable closures (`slots > 1`). */
  extraSlitMeshes?: THREE.Mesh[];
}

export interface LiveClosureVisualState {
  engaged: boolean;
  activeOffsetMm?: number;
  stackThicknessMm?: number;
}

/**
 * Updates all 3D closure hardware meshes (`turn_lock` bezel + rotating latch bar; `tuck_lock`;
 * `magnetic_snap` stud + socket; `button` & live-adjustable `tack_button` with multi-slot keyholes)
 * in-place at 60fps from live deformed panel positions, normals, and engaged/offset state!
 */
export function updateClosureVisualMeshes(
  entries: ClosureMeshEntry[],
  panelMeshesByName: Map<string, PanelMesh3D>,
  normalsByPanel: Map<string, Float32Array>,
  engagedByName: Map<string, boolean>,
  liveStateByName?: Map<string, LiveClosureVisualState>,
  routedStrapsByClosure?: Map<string, RoutedStrapVisualData>,
): void {
  const _nA = new THREE.Vector3();
  const _nB = new THREE.Vector3();
  const _tA = new THREE.Vector3();
  const _tB = new THREE.Vector3();
  const _posA = new THREE.Vector3();
  const _posB = new THREE.Vector3();
  const _posA2 = new THREE.Vector3();
  const _nA2 = new THREE.Vector3();
  const _tA2 = new THREE.Vector3();
  const _slotPos = new THREE.Vector3();
  const _slotNorm = new THREE.Vector3();
  const _slotTan = new THREE.Vector3();
  const _xAxis = new THREE.Vector3();
  const _zAxis = new THREE.Vector3();
  const _rot = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _qSpin = new THREE.Quaternion();
  const _yAxis = new THREE.Vector3(0, 1, 0);

  const evalTrackSampleAt = (
    samples: BoundClosureTrackSample[],
    offsetMm: number,
    positions: number[] | Float32Array,
    norms: Float32Array,
    outPos: THREE.Vector3,
    outNorm: THREE.Vector3,
    outTan: THREE.Vector3,
  ): void => {
    const n = samples.length;
    if (n === 1 || offsetMm <= samples[0].offsetMm) {
      evalBoundPoint(samples[0].point, positions, norms, outPos, outNorm);
      evalBoundPoint(samples[0].tangent, positions, norms, outTan, _p1);
      return;
    }
    if (offsetMm >= samples[n - 1].offsetMm) {
      evalBoundPoint(samples[n - 1].point, positions, norms, outPos, outNorm);
      evalBoundPoint(samples[n - 1].tangent, positions, norms, outTan, _p1);
      return;
    }
    let hi = 1;
    while (hi < n - 1 && samples[hi].offsetMm < offsetMm) hi += 1;
    const s0 = samples[hi - 1];
    const s1 = samples[hi];
    const span = Math.max(1e-6, s1.offsetMm - s0.offsetMm);
    const t = Math.max(0, Math.min(1, (offsetMm - s0.offsetMm) / span));
    evalBoundPoint(s0.point, positions, norms, outPos, outNorm);
    evalBoundPoint(s0.tangent, positions, norms, outTan, _p1);
    evalBoundPoint(s1.point, positions, norms, _posA2, _nA2);
    evalBoundPoint(s1.tangent, positions, norms, _tA2, _p1);
    outPos.lerp(_posA2, t);
    outNorm.lerp(_nA2, t).normalize();
    outTan.lerp(_tA2, t);
  };

  const orientOnSurface = (
    mesh: THREE.Mesh,
    pos: THREE.Vector3,
    norm: THREE.Vector3,
    tanPt: THREE.Vector3,
    normalOffsetM: number,
    scaleX: number,
    scaleY: number,
    spinRad = 0,
    scaleZ = scaleX,
  ) => {
    _xAxis.copy(tanPt).sub(pos);
    if (_xAxis.lengthSq() < 1e-10) _xAxis.set(1, 0, 0);
    else _xAxis.normalize();
    _xAxis.addScaledVector(norm, -_xAxis.dot(norm));
    if (_xAxis.lengthSq() < 1e-8) _xAxis.set(1, 0, 0);
    else _xAxis.normalize();
    _zAxis.crossVectors(_xAxis, norm).normalize();

    _rot.set(
      _xAxis.x, norm.x, _zAxis.x, 0,
      _xAxis.y, norm.y, _zAxis.y, 0,
      _xAxis.z, norm.z, _zAxis.z, 0,
      0, 0, 0, 1,
    );
    _q.setFromRotationMatrix(_rot);
    if (Math.abs(spinRad) > 1e-4) {
      _qSpin.setFromAxisAngle(_yAxis, spinRad);
      _q.multiply(_qSpin);
    }
    mesh.position.set(
      pos.x + norm.x * normalOffsetM,
      pos.y + norm.y * normalOffsetM,
      pos.z + norm.z * normalOffsetM,
    );
    mesh.quaternion.copy(_q);
    mesh.scale.set(scaleX, scaleY, scaleZ);
  };

  for (const entry of entries) {
    const {
      spec,
      partA,
      partB,
      latchMesh,
      anchorTabMesh,
      webbingMesh,
      unifiedRibbonMesh,
      ribbonBindingMesh,
      tipClampMesh,
      hitMesh,
      extraSlitMeshes,
    } = entry;
    const pmA = panelMeshesByName.get(spec.panelA);
    const pmB = panelMeshesByName.get(spec.panelB);
    const normsA = normalsByPanel.get(spec.panelA);
    const normsB = normalsByPanel.get(spec.panelB);
    if (!pmA || !pmB || !normsA || !normsB) continue;

    const liveState = liveStateByName?.get(spec.name);
    const activeOffsetMm = liveState?.activeOffsetMm ?? spec.activeOffsetMm ?? 0;
    const stackThicknessMm = liveState?.stackThicknessMm ?? spec.stackThicknessMm ?? 3.0;

    if (spec.trackSamplesA && spec.trackSamplesA.length > 0) {
      evalTrackSampleAt(spec.trackSamplesA, activeOffsetMm, pmA.positions, normsA, _posA, _nA, _tA);
    } else {
      evalBoundPoint(spec.pointA, pmA.positions, normsA, _posA, _nA);
      evalBoundPoint(spec.tangentA, pmA.positions, normsA, _tA, _p1);
    }
    evalBoundPoint(spec.pointB, pmB.positions, normsB, _posB, _nB);
    evalBoundPoint(spec.tangentB, pmB.positions, normsB, _tB, _p1);
    _nA.multiplyScalar(spec.signA);
    _nB.multiplyScalar(spec.signB);

    const engaged = liveState?.engaged ?? engagedByName.get(spec.name) ?? spec.initiallyClosed;
    const r = spec.radiusM;

    if (spec.kind === 'tri_glide') {
      // Authentic A + B Cast-Brass Tri-Glide Craft + Surface-Conformal Tail:
      // - `anchorTabMesh` (Part A): 4-edge Box-X stitched fabric pad sewn flush onto `panelB`'s exterior
      // - `partA`: cast-brass `日` frame anchored cleanly ON TOP of `panelB`'s Box-X pad (0 clipping!)
      // - `partB` (Part B): sewn fabric Belt-Keeper Loop permanently bar-tacked onto `panelB` at s = +44mm
      // - `webbingMesh`: world-space S-weave through brass frame + 100% live surface-conformal tail hugging `panelB`!
      // - `tipClampMesh`: sculpted antique-brass metal strap tip clamp (金属绳头) flush on exact tail end!
      const halfLenM = (spec.lengthM ?? 0.026) * 0.5;
      const hwWidthM = spec.widthM ?? r * 2;
      const strapHalfWidM = hwWidthM * 0.41;
      const halfWidM = (hwWidthM + Math.min(0.0065, hwWidthM * 0.16)) * 0.5;
      const frameThickM = Math.max(0.0032, Math.min(0.0048, hwWidthM * 0.145));
      const padBaseLiftM = 0.00018;
      const frameBaseLiftM = 0.00125;

      // Align buckle +X strictly along `panelB`'s true 3D tail-receiving direction (`tailSpineB`)
      // and average `panelB`'s surface normal over [-8mm, 0mm, +8mm] so the rigid brass frame sits flush!
      const buckleTanB = _tB.clone();
      if (spec.tailSpineB && spec.tailSpineB.length >= 2) {
        const sAhead = new THREE.Vector3();
        const nAhead = new THREE.Vector3();
        const sBehind = new THREE.Vector3();
        const nBehind = new THREE.Vector3();
        const hasAhead = sampleTriGlideSpineB(spec.tailSpineB, 8.0, pmB.positions, normsB, spec.signB, sAhead, nAhead);
        const hasBehind = sampleTriGlideSpineB(spec.tailSpineB, -8.0, pmB.positions, normsB, spec.signB, sBehind, nBehind);
        if (hasAhead) {
          buckleTanB.copy(sAhead);
          _nB.add(nAhead);
        }
        if (hasBehind) {
          _nB.add(nBehind);
        }
        if (_nB.lengthSq() > 1e-10) _nB.normalize();
      }

      // Curvature Sagitta Auto-Lift: sample all 8 perimeter probes under the rigid `26×46mm` brass frame
      // so zero metal corners EVER sink into curved/wrinkled host cloth on ANY `tri_glide` buckle!
      let maxProtrusionM = 0;
      if (spec.buckleProbesB && spec.buckleProbesB.length > 0) {
        for (const pr of spec.buckleProbesB) {
          evalBoundPoint(pr, pmB.positions, normsB, _slotPos, _slotNorm);
          const proj = _slotPos.sub(_posB).dot(_nB);
          if (proj > maxProtrusionM) maxProtrusionM = proj;
        }
      }
      const sagLiftM = Math.min(0.0055, maxProtrusionM + 0.00055);
      const effPadLiftM = padBaseLiftM + sagLiftM * 0.42;
      const effFrameLiftM = frameBaseLiftM + sagLiftM;

      // Part A: Mount 4-edge Box-X stitched fabric Anchor Tab permanently flush on `panelB`'s exterior!
      if (anchorTabMesh) {
        anchorTabMesh.visible = true;
        orientOnSurface(
          anchorTabMesh,
          _posB,
          _nB,
          buckleTanB,
          effPadLiftM,
          halfLenM * 1.24,
          0.00095,
          0,
          halfWidM * 0.94,
        );
      }

      // Mount cast-brass `日` Tri-Glide cleanly ON TOP of `panelB`'s stitched Box-X anchor pad + sagitta lift!
      orientOnSurface(
        partA,
        _posB,
        _nB,
        buckleTanB,
        effFrameLiftM,
        halfLenM,
        frameThickM,
        0,
        halfWidM,
      );
      const frameOrigin = partA.position;
      const frameQuat = partA.quaternion;
      const frameX = _xAxis.clone();
      const frameY = _nB.clone();
      const frameZ = _zAxis.clone();

      // Part B: Mount sewn fabric Belt-Keeper Loop permanently onto `panelB` past the buckle!
      if (spec.beltLoopAnchorB) {
        evalBoundPoint(spec.beltLoopAnchorB.point, pmB.positions, normsB, _slotPos, _slotNorm);
        evalBoundPoint(spec.beltLoopAnchorB.tangent, pmB.positions, normsB, _slotTan, _p1);
        _slotNorm.multiplyScalar(spec.signB).normalize();
        const keeperBandWidthM = Math.max(0.0075, Math.min(0.011, hwWidthM * 0.34));
        const keeperBandHeightM = Math.max(0.0036, Math.min(0.0046, frameThickM * 0.96));
        partB.visible = true;
        orientOnSurface(
          partB,
          _slotPos,
          _slotNorm,
          _slotTan,
          0.00012,
          keeperBandWidthM,
          keeperBandHeightM,
          0,
          halfWidM * 0.92,
        );
      } else {
        partB.visible = false;
      }

      if (hitMesh) {
        hitMesh.position.copy(frameOrigin).addScaledVector(frameY, frameThickM * 0.5);
        hitMesh.quaternion.copy(frameQuat);
        hitMesh.scale.set(halfLenM * 3.4, Math.max(0.015, frameThickM * 3.2), halfWidM * 2.4);
      }

      const routedStrap = routedStrapsByClosure?.get(spec.name);
      if (routedStrap && (routedStrap.replacesPanelA || routedStrap.replacedLobe2D) && unifiedRibbonMesh) {
        // Unified Closure-Routed EOL Sliding Ribbon path (both engaged AND released!)
        if (webbingMesh) webbingMesh.visible = false;
        unifiedRibbonMesh.visible = true;
        if (ribbonBindingMesh) ribbonBindingMesh.visible = true;

        const baseLenMm = spec.baseWorkingLengthMm ?? 120;
        const cutLenMm = spec.cutLengthMm ?? (baseLenMm + (spec.adjustRangeMm ?? 32) * 0.5 + 18);
        const effWorkingMm = baseLenMm + activeOffsetMm;
        const conservedTailM = Math.max(0.014, (cutLenMm - effWorkingMm - 3.0) * 0.001);

        const endFrame = updateUnifiedRoutedStrapAndBinding(
          unifiedRibbonMesh.geometry,
          ribbonBindingMesh?.geometry,
          { ...routedStrap, engaged },
          frameOrigin,
          frameX,
          frameY,
          frameZ,
          halfLenM,
          strapHalfWidM,
          frameThickM,
          conservedTailM,
          sagLiftM,
          spec.tailSpineB,
          pmB.positions,
          normsB,
          spec.signB,
          (spec.textureScaleMmA ?? 18) * 0.001,
          spec.bindingWidthMmA ?? 9,
        );
        unifiedRibbonMesh.position.set(0, 0, 0);
        unifiedRibbonMesh.quaternion.set(0, 0, 0, 1);
        unifiedRibbonMesh.scale.set(1, 1, 1);
        if (ribbonBindingMesh) {
          ribbonBindingMesh.position.set(0, 0, 0);
          ribbonBindingMesh.quaternion.set(0, 0, 0, 1);
          ribbonBindingMesh.scale.set(1, 1, 1);
        }

        if (tipClampMesh) {
          tipClampMesh.visible = true;
          _rot.set(
            endFrame.endTan.x, endFrame.endNorm.x, endFrame.endZ.x, 0,
            endFrame.endTan.y, endFrame.endNorm.y, endFrame.endZ.y, 0,
            endFrame.endTan.z, endFrame.endNorm.z, endFrame.endZ.z, 0,
            0, 0, 0, 1,
          );
          tipClampMesh.position.copy(endFrame.endPos);
          tipClampMesh.quaternion.setFromRotationMatrix(_rot);
          tipClampMesh.scale.set(0.0095, 0.0029, strapHalfWidM * 1.04);
        }
        continue;
      }

      if (unifiedRibbonMesh) unifiedRibbonMesh.visible = false;
      if (ribbonBindingMesh) ribbonBindingMesh.visible = false;

      if (engaged) {
        // Material conservation: L_tail = L_cut - (L_base + activeOffsetMm)
        const baseLenMm = spec.baseWorkingLengthMm ?? 120;
        const cutLenMm = spec.cutLengthMm ?? (baseLenMm + (spec.adjustRangeMm ?? 32) * 0.5 + 18);
        const effWorkingMm = baseLenMm + activeOffsetMm;
        const conservedTailM = Math.max(0.014, (cutLenMm - effWorkingMm - 3.0) * 0.001);

        if (webbingMesh && spec.tailSpineB && spec.tailSpineB.length >= 2) {
          webbingMesh.visible = true;
          // Sample solid unmasked incoming strap cloth `18mm` upstream on `panelA` for a 0mm-gap bridge!
          let entryPosA: THREE.Vector3 | undefined;
          let entryNormA: THREE.Vector3 | undefined;
          if (spec.trackSamplesA && spec.trackSamplesA.length >= 2) {
            const pEntry = new THREE.Vector3();
            const nEntry = new THREE.Vector3();
            const tEntry = new THREE.Vector3();
            evalTrackSampleAt(spec.trackSamplesA, activeOffsetMm - 18, pmA.positions, normsA, pEntry, nEntry, tEntry);
            nEntry.multiplyScalar(spec.signA).normalize();
            // Only bridge from `panelA` when physically close (< 65mm) so crazy broken topology never stretches across screen
            if (pEntry.distanceTo(frameOrigin) < 0.065) {
              entryPosA = pEntry;
              entryNormA = nEntry;
            }
          }
          const endFrame = updateTriGlideWebbingSurfaceConformal(
            webbingMesh.geometry,
            frameOrigin,
            frameX,
            frameY,
            frameZ,
            halfLenM,
            strapHalfWidM,
            frameThickM,
            conservedTailM,
            spec.tailSpineB,
            pmB.positions,
            normsB,
            spec.signB,
            entryPosA,
            entryNormA,
            (spec.textureScaleMmA ?? 18) * 0.001,
            sagLiftM,
          );
          // Surface-conformal webbing vertices are written directly in world space!
          webbingMesh.position.set(0, 0, 0);
          webbingMesh.quaternion.set(0, 0, 0, 1);
          webbingMesh.scale.set(1, 1, 1);

          // Mount sculpted antique-brass Metal Strap Tip Clamp (金属绳头/包头) flush onto conformal tail end!
          if (tipClampMesh) {
            tipClampMesh.visible = true;
            _rot.set(
              endFrame.endTan.x, endFrame.endNorm.x, endFrame.endZ.x, 0,
              endFrame.endTan.y, endFrame.endNorm.y, endFrame.endZ.y, 0,
              endFrame.endTan.z, endFrame.endNorm.z, endFrame.endZ.z, 0,
              0, 0, 0, 1,
            );
            tipClampMesh.position.copy(endFrame.endPos);
            tipClampMesh.quaternion.setFromRotationMatrix(_rot);
            tipClampMesh.scale.set(
              Math.max(0.006, Math.min(0.0095, halfLenM * 0.78)),
              Math.max(0.0022, Math.min(0.0029, frameThickM * 0.62)),
              strapHalfWidM * 1.04,
            );
          }
        } else if (webbingMesh) {
          // Analytic fallback when no `panelB` spine is available
          webbingMesh.visible = true;
          const tailMeta = updateTriGlideWebbingGeometry(
            webbingMesh.geometry,
            halfLenM,
            strapHalfWidM,
            frameThickM,
            conservedTailM,
            0.072,
            (spec.textureScaleMmA ?? 18) * 0.001,
          );
          webbingMesh.position.copy(frameOrigin);
          webbingMesh.quaternion.copy(frameQuat);
          webbingMesh.scale.set(1, 1, 1);
          if (tipClampMesh) {
            tipClampMesh.visible = true;
            const tipLocal = new THREE.Vector3(tailMeta.endX, tailMeta.endY, 0).applyQuaternion(frameQuat);
            tipClampMesh.position.copy(frameOrigin).add(tipLocal);
            const tipPitchQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), tailMeta.endPitchRad);
            tipClampMesh.quaternion.copy(frameQuat).multiply(tipPitchQ);
            tipClampMesh.scale.set(0.0095, 0.0029, strapHalfWidM * 1.04);
          }
        }
      } else {
        // When released/open: raw cloth strap drapes freely under gravity; hide analytic tail & tip clamp,
        // while sewn Box-X Anchor Tab, cast-brass Tri-Glide, and sewn Belt-Keeper Loop stay mounted on `panelB`!
        if (webbingMesh) webbingMesh.visible = false;
        if (tipClampMesh) tipClampMesh.visible = false;
      }
      continue;
    }

    if (hitMesh) {
      hitMesh.position.copy(engaged ? _posA : _posB);
      hitMesh.scale.set(Math.max(0.024, r * 3.2), 0.016, Math.max(0.024, r * 3.2));
    }

    if (spec.kind === 'button' || spec.kind === 'tack_button') {
      // Position dark keyhole buttonhole slit(s) firmly on every slot of `panelA`:
      const slotsA = spec.slotPointsA;
      if (slotsA && slotsA.length > 0) {
        evalBoundPoint(slotsA[0].point, pmA.positions, normsA, _slotPos, _slotNorm);
        evalBoundPoint(slotsA[0].tangent, pmA.positions, normsA, _slotTan, _p1);
        _slotNorm.multiplyScalar(spec.signA);
        orientOnSurface(partA, _slotPos, _slotNorm, _slotTan, spec.normalOffsetAM + 0.00014, r, r, 0);
        if (extraSlitMeshes) {
          for (let s = 1; s < slotsA.length && s - 1 < extraSlitMeshes.length; s += 1) {
            evalBoundPoint(slotsA[s].point, pmA.positions, normsA, _slotPos, _slotNorm);
            evalBoundPoint(slotsA[s].tangent, pmA.positions, normsA, _slotTan, _p1);
            _slotNorm.multiplyScalar(spec.signA);
            orientOnSurface(
              extraSlitMeshes[s - 1],
              _slotPos,
              _slotNorm,
              _slotTan,
              spec.normalOffsetAM + 0.00014,
              r,
              r,
              0,
            );
          }
        }
      } else {
        orientOnSurface(partA, _posA, _nA, _tA, spec.normalOffsetAM + 0.00012, r, r, 0);
      }

      if (spec.kind === 'tack_button') {
        // Authentic exposed Metal Tack Button (工字扣):
        // Sculpted antique-brass coin-bevelled cap + built-in shank passing proudly through the active
        // keyhole buttonhole on `panelA` when fastened (sliding cleanly along the multi-slot track!).
        const shankScale = Math.max(0.65, Math.min(2.0, stackThicknessMm / 3.0));
        const capH = r * 0.72;
        if (engaged) {
          const liftM = spec.normalOffsetAM + Math.max(0.0006, (stackThicknessMm - 2.2) * 0.00035);
          orientOnSurface(partB, _posA, _nA, _tA, liftM, r, capH, 0);
          if (latchMesh) {
            latchMesh.visible = true;
            orientOnSurface(
              latchMesh,
              _posA,
              _nA,
              _tA,
              spec.normalOffsetAM + 0.00005,
              r * 0.92,
              r * shankScale,
              0,
            );
          }
        } else {
          // Retracts cleanly onto its riveted home stud on `panelB`, exposing all empty keyhole slots on `panelA`!
          orientOnSurface(partB, _posB, _nB, _tB, spec.normalOffsetBM + 0.00035, r, capH, 0);
          if (latchMesh) {
            latchMesh.visible = false;
          }
        }
      } else {
        // Authentic "扣上" (4-hole shirt button-through-buttonhole) craft
        if (engaged) {
          orientOnSurface(partB, _posA, _nA, _tA, spec.normalOffsetAM + 0.0009, r, r, 0);
          if (latchMesh) {
            latchMesh.visible = true;
            orientOnSurface(latchMesh, _posA, _nA, _tA, spec.normalOffsetAM + 0.00005, r, r, 0);
          }
        } else {
          orientOnSurface(partB, _posB, _nB, _tB, spec.normalOffsetBM + 0.0004, r, r, 0);
          if (latchMesh) {
            latchMesh.visible = false;
          }
        }
      }
    } else if (spec.kind === 'tuck_lock') {
      // Tuck-lock (插扣): rectangular brass upper flap plate + spring tongue on exterior of panelA (`flap`),
      // and lower brass catch housing on exterior of panelB (`front`)!
      orientOnSurface(partA, _posA, _nA, _tA, spec.normalOffsetAM, r, r * 0.85, 0);
      orientOnSurface(partB, _posB, _nB, _tB, spec.normalOffsetBM, r, r * 0.95, 0);
    } else if (spec.kind === 'turn_lock') {
      // Side A: beveled oval brass escutcheon bezel mounted visibly on flap EXTERIOR
      orientOnSurface(partA, _posA, _nA, _tA, spec.normalOffsetAM, r, r, 0);
      // Side B: brass pedestal plate on front exterior
      orientOnSurface(partB, _posB, _nB, _tB, spec.normalOffsetBM, r * 0.72, r * 0.55, 0);
      // Rotating thumb-turn latch bar: sits through the bezel (locked at 90 deg!) when engaged,
      // or stays upright (0 deg aligned with keyhole!) on front pedestal when open!
      if (latchMesh) {
        if (engaged) {
          orientOnSurface(
            latchMesh,
            _posA,
            _nA,
            _tA,
            spec.normalOffsetAM + r * 0.06,
            r * 0.92,
            r * 0.92,
            Math.PI * 0.5,
          );
        } else {
          orientOnSurface(
            latchMesh,
            _posB,
            _nB,
            _tB,
            spec.normalOffsetBM + r * 0.16,
            r * 0.85,
            r * 0.85,
            0,
          );
        }
      }
    } else {
      // Hidden ultra-thin flat magnetic wafer (超薄平圆磁吸片): sits flush on inner face of `flap_facing`
      // (-nA facing toward `front`) and flush on outer face of `front` (+nB). Outer flap stays 100% clean leather!
      const innerNormalA = _nA.clone().negate();
      orientOnSurface(partA, _posA, innerNormalA, _tA, Math.max(0.0005, spec.normalOffsetAM - 0.00018), r, r, 0);
      orientOnSurface(partB, _posB, _nB, _tB, Math.max(0.0005, spec.normalOffsetBM - 0.00018), r, r, 0);
    }
  }
}

/**
 * Updates all 3D InstancedMesh stitches, punches & hardware (rivets, tack buttons, grommets)
 * in-place at 60fps directly from live deformed panel positions and normals.
 */
export function updateCraftInstancedMeshes(
  craft: CompiledCraftVisuals,
  stitchInstMesh: THREE.InstancedMesh | null,
  punchInstMesh: THREE.InstancedMesh | null,
  hardwareInstMesh: THREE.InstancedMesh | null,
  tackButtonInstMesh: THREE.InstancedMesh | null,
  grommetInstMesh: THREE.InstancedMesh | null,
  panelMeshesByName: Map<string, PanelMesh3D>,
  normalsByPanel: Map<string, Float32Array>,
  mannequinCenterZ: number | null,
  writeColors = false,
  liveClosureStateByName?: Map<string, LiveClosureVisualState>,
  replacedPanels?: Set<string>,
  routedStraps?: RoutedStrapVisualData[],
): void {
  if (stitchInstMesh && craft.totalStitchInstances > 0) {
    let idx = 0;
    const _n0 = new THREE.Vector3();
    const _n1 = new THREE.Vector3();
    const activeTriGlides = craft.closures.filter(
      (c) =>
        c.kind === 'tri_glide' &&
        (liveClosureStateByName?.get(c.name)?.engaged ?? c.initiallyClosed),
    );

    const evalBound2D = (bp: BoundSurfacePoint, coords: number[] | Float32Array): [number, number] => [
      bp.b0 * coords[bp.triV0 * 2] + bp.b1 * coords[bp.triV1 * 2] + bp.b2 * coords[bp.triV2 * 2],
      bp.b0 * coords[bp.triV0 * 2 + 1] + bp.b1 * coords[bp.triV1 * 2 + 1] + bp.b2 * coords[bp.triV2 * 2 + 1],
    ];

    for (let sIdx = 0; sIdx < craft.stitches.length; sIdx += 1) {
      const s = craft.stitches[sIdx];
      const pm = panelMeshesByName.get(s.panelName);
      const norms = normalsByPanel.get(s.panelName);
      if (!pm || !norms) continue;

      // Hide coarse panelA stitches whenever a unified Closure-Routed EOL Sliding Ribbon replaces `panelA`,
      // OR mask stitches located on the hidden cloth tail past an engaged same-panel `tri_glide`!
      const isReplacedPanel = s.kind !== 'bartack' && Boolean(replacedPanels?.has(s.panelName));
      if (isReplacedPanel) {
        _mat.makeScale(0, 0, 0);
        stitchInstMesh.setMatrixAt(idx, _mat);
        if (writeColors) {
          _color.setHex(s.colorHex);
          stitchInstMesh.setColorAt(idx, _color);
        }
        idx += 1;
        if (s.bothFaces) {
          stitchInstMesh.setMatrixAt(idx, _mat);
          if (writeColors) {
            _color.setHex(s.colorHex);
            stitchInstMesh.setColorAt(idx, _color);
          }
          idx += 1;
        }
        continue;
      }
      if (s.kind !== 'bartack' && (activeTriGlides.length > 0 || (routedStraps && routedStraps.length > 0)) && pm.panelCoordsMm.length > 0) {
        const [sx2, sy2] = evalBound2D(s.start, pm.panelCoordsMm);
        const [ex2, ey2] = evalBound2D(s.end, pm.panelCoordsMm);
        if (
          isPoint2DInMaskedTriGlideTail(s.panelName, sx2, sy2, activeTriGlides, liveClosureStateByName, true, routedStraps) ||
          isPoint2DInMaskedTriGlideTail(s.panelName, ex2, ey2, activeTriGlides, liveClosureStateByName, true, routedStraps)
        ) {
          _mat.makeScale(0, 0, 0);
          stitchInstMesh.setMatrixAt(idx, _mat);
          if (writeColors) {
            _color.setHex(s.colorHex);
            stitchInstMesh.setColorAt(idx, _color);
          }
          idx += 1;
          if (s.bothFaces) {
            stitchInstMesh.setMatrixAt(idx, _mat);
            if (writeColors) {
              _color.setHex(s.colorHex);
              stitchInstMesh.setColorAt(idx, _color);
            }
            idx += 1;
          }
          continue;
        }
      }

      evalBoundPoint(s.start, pm.positions, norms, _p0, _n0);
      evalBoundPoint(s.end, pm.positions, norms, _p1, _n1);
      _n.copy(_n0).add(_n1);
      if (_n.lengthSq() < 1e-10) _n.set(0, 1, 0);
      else _n.normalize();
      if (s.normalSign !== undefined) {
        _n.multiplyScalar(s.normalSign);
      }

      _mid.copy(_p0).add(_p1).multiplyScalar(0.5);

      // For apparel wrapped on a mannequin, guarantee stitch normal points OUTWARD away from torso spine!
      if (s.normalSign === undefined && !s.bothFaces && mannequinCenterZ !== null) {
        const dotOut = _n.x * _mid.x + _n.z * (_mid.z - mannequinCenterZ);
        if (dotOut < 0) _n.negate();
      }

      _dir.copy(_p1).sub(_p0);
      const segLen = _dir.length();
      if (segLen < 1e-5) {
        _scale.set(0, 0, 0);
        _mat.makeScale(0, 0, 0);
        stitchInstMesh.setMatrixAt(idx++, _mat);
        if (s.bothFaces) stitchInstMesh.setMatrixAt(idx++, _mat);
        continue;
      }
      _dir.multiplyScalar(1 / segLen);
      // Orthogonalize tangent against surface normal
      _dir.addScaledVector(_n, -_dir.dot(_n)).normalize();
      _side.crossVectors(_n, _dir).normalize();

      // Apply authentic slanted saddle stitch angle (14 deg) in tangent plane
      if (s.slantRad !== 0) {
        const cosA = Math.cos(s.slantRad);
        const sinA = Math.sin(s.slantRad);
        const dx = _dir.x * cosA + _side.x * sinA;
        const dy = _dir.y * cosA + _side.y * sinA;
        const dz = _dir.z * cosA + _side.z * sinA;
        _dir.set(dx, dy, dz).normalize();
        _side.crossVectors(_n, _dir).normalize();
      }

      // Stitch dash fills ~84% of pitch (leaves crisp natural stitch separation!)
      const dashLen = segLen * (s.kind === 'saddle' ? 0.92 : 0.8);
      const writeFace = (faceSign: number) => {
        const fnX = _n.x * faceSign;
        const fnY = _n.y * faceSign;
        const fnZ = _n.z * faceSign;
        const sx = _side.x * faceSign;
        const sy = _side.y * faceSign;
        const sz = _side.z * faceSign;

        _basis.set(
          sx, fnX, _dir.x, 0,
          sy, fnY, _dir.y, 0,
          sz, fnZ, _dir.z, 0,
          0, 0, 0, 1,
        );
        _quat.setFromRotationMatrix(_basis);
        _scale.set(s.radiusM, s.radiusM, dashLen);
        _mat.compose(
          _p0.set(
            _mid.x + fnX * s.normalOffsetM,
            _mid.y + fnY * s.normalOffsetM,
            _mid.z + fnZ * s.normalOffsetM,
          ),
          _quat,
          _scale,
        );
        stitchInstMesh.setMatrixAt(idx, _mat);
        if (writeColors) {
          _color.setHex(s.colorHex);
          stitchInstMesh.setColorAt(idx, _color);
        }
        idx += 1;
      };

      writeFace(1);
      if (s.bothFaces) {
        writeFace(-1);
      }
    }
    stitchInstMesh.instanceMatrix.needsUpdate = true;
    if (writeColors && stitchInstMesh.instanceColor) {
      stitchInstMesh.instanceColor.needsUpdate = true;
    }
  }

  if (punchInstMesh && craft.totalPunchInstances > 0) {
    let idx = 0;
    const _n0 = new THREE.Vector3();
    const _n1 = new THREE.Vector3();

    for (let pIdx = 0; pIdx < craft.punches.length; pIdx += 1) {
      const p = craft.punches[pIdx];
      const pm = panelMeshesByName.get(p.panelName);
      const norms = normalsByPanel.get(p.panelName);
      if (!pm || !norms) continue;

      evalBoundPoint(p.point, pm.positions, norms, _p0, _n0);
      evalBoundPoint(p.tangentPt, pm.positions, norms, _p1, _n1);
      _dir.copy(_p1).sub(_p0);
      if (_dir.lengthSq() < 1e-10) _dir.set(1, 0, 0);
      else _dir.normalize();
      _dir.addScaledVector(_n0, -_dir.dot(_n0)).normalize();
      _side.crossVectors(_n0, _dir).normalize();

      // Rotate chisel slit 32 deg relative to stitch path (authentic French iron angle!)
      const ang = (32 * Math.PI) / 180;
      const cosA = Math.cos(ang);
      const sinA = Math.sin(ang);
      const dx = _dir.x * cosA + _side.x * sinA;
      const dy = _dir.y * cosA + _side.y * sinA;
      const dz = _dir.z * cosA + _side.z * sinA;
      _dir.set(dx, dy, dz).normalize();
      _side.crossVectors(_n0, _dir).normalize();

      const writePunch = (faceSign: number) => {
        const fnX = _n0.x * faceSign;
        const fnY = _n0.y * faceSign;
        const fnZ = _n0.z * faceSign;
        _basis.set(
          _side.x * faceSign, fnX, _dir.x, 0,
          _side.y * faceSign, fnY, _dir.y, 0,
          _side.z * faceSign, fnZ, _dir.z, 0,
          0, 0, 0, 1,
        );
        _quat.setFromRotationMatrix(_basis);
        _scale.set(p.radiusM, p.radiusM, p.radiusM);
        _mat.compose(
          _mid.set(
            _p0.x + fnX * p.normalOffsetM,
            _p0.y + fnY * p.normalOffsetM,
            _p0.z + fnZ * p.normalOffsetM,
          ),
          _quat,
          _scale,
        );
        punchInstMesh.setMatrixAt(idx, _mat);
        idx += 1;
      };

      writePunch(1);
      if (p.bothFaces) writePunch(-1);
    }
    punchInstMesh.instanceMatrix.needsUpdate = true;
  }

  const updateHardwarePool = (
    items: BoundHardwareInstance[],
    instMesh: THREE.InstancedMesh | null,
    totalCount: number,
  ) => {
    if (!instMesh || totalCount <= 0) return;
    let idx = 0;
    const _n0 = new THREE.Vector3();
    const _n1 = new THREE.Vector3();

    for (let hIdx = 0; hIdx < items.length; hIdx += 1) {
      const hw = items[hIdx];
      const pm = panelMeshesByName.get(hw.panelName);
      const norms = normalsByPanel.get(hw.panelName);
      if (!pm || !norms) continue;

      evalBoundPoint(hw.point, pm.positions, norms, _p0, _n0);
      evalBoundPoint(hw.tangentPt, pm.positions, norms, _p1, _n1);
      if (!hw.bothFaces) {
        if (mannequinCenterZ !== null) {
          if (_n0.x * _p0.x + _n0.z * (_p0.z - mannequinCenterZ) < 0) _n0.negate();
        } else if (hw.kind === 'd_ring') {
          // Orient exterior bag gusset D-rings strictly outward away from bag center (0, y, 0)
          if (_n0.x * _p0.x + _n0.z * _p0.z < 0) _n0.negate();
        }
      }
      _dir.copy(_p1).sub(_p0);
      if (_dir.lengthSq() < 1e-10) _dir.set(1, 0, 0);
      else _dir.normalize();
      _dir.addScaledVector(_n0, -_dir.dot(_n0)).normalize();
      _side.crossVectors(_n0, _dir).normalize();

      const writeHardware = (faceSign: number) => {
        const fnX = _n0.x * faceSign;
        const fnY = _n0.y * faceSign;
        const fnZ = _n0.z * faceSign;
        _basis.set(
          _side.x * faceSign, fnX, _dir.x, 0,
          _side.y * faceSign, fnY, _dir.y, 0,
          _side.z * faceSign, fnZ, _dir.z, 0,
          0, 0, 0, 1,
        );
        _quat.setFromRotationMatrix(_basis);
        _scale.set(hw.radiusM, hw.heightM, hw.radiusM);
        _mat.compose(
          _mid.set(
            _p0.x + fnX * hw.normalOffsetM,
            _p0.y + fnY * hw.normalOffsetM,
            _p0.z + fnZ * hw.normalOffsetM,
          ),
          _quat,
          _scale,
        );
        instMesh.setMatrixAt(idx, _mat);
        if (writeColors) {
          _color.setHex(hw.colorHex);
          instMesh.setColorAt(idx, _color);
        }
        idx += 1;
      };

      writeHardware(1);
      if (hw.bothFaces) writeHardware(-1);
    }
    instMesh.instanceMatrix.needsUpdate = true;
    if (writeColors && instMesh.instanceColor) {
      instMesh.instanceColor.needsUpdate = true;
    }
  };

  updateHardwarePool(craft.hardware, hardwareInstMesh, craft.totalHardwareInstances);
  updateHardwarePool(craft.tackButtons, tackButtonInstMesh, craft.totalTackButtonInstances);
  updateHardwarePool(craft.grommets, grommetInstMesh, craft.totalGrommetInstances);
}

/**
 * L4 Authentic Cast-Brass Leathercraft D-Ring Geometry (normalized to radius=1 in X/Z, height=1 in +Y).
 * Flat bottom mounting crossbar at z = 0, curved semicircular brass arch rising into +Z (toward strap!).
 */
export function createDRingGeometry(): THREE.BufferGeometry {
  const outer = new THREE.Shape();
  outer.moveTo(-1.0, -0.15);
  outer.lineTo(1.0, -0.15);
  outer.absarc(0, 0.05, 1.0, 0, Math.PI, false);
  outer.closePath();

  const inner = new THREE.Path();
  inner.moveTo(-0.68, 0.14);
  inner.lineTo(0.68, 0.14);
  inner.absarc(0, 0.14, 0.68, 0, Math.PI, false);
  inner.closePath();
  outer.holes.push(inner);

  const geo = new THREE.ExtrudeGeometry(outer, {
    depth: 0.68,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.09,
    bevelSegments: 3,
    curveSegments: 16,
  });
  // Extrude is in XY with depth along +Z -> rotate +90deg around X so D-arch points into +Z and thickness is +Y!
  geo.rotateX(Math.PI / 2);
  geo.translate(0, 0.82, 0);
  geo.computeVertexNormals();
  return geo;
}

/**
 * L4 Authentic #5 Metal Zipper Tooth Block (YKK Excella beveled rectangular brass element).
 */
export function createZipperToothGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const rx = 0.5;
  const ry = 0.5;
  const r = 0.16;
  s.moveTo(-rx + r, -ry);
  s.lineTo(rx - r, -ry);
  s.quadraticCurveTo(rx, -ry, rx, -ry + r);
  s.lineTo(rx, ry - r);
  s.quadraticCurveTo(rx, ry, rx - r, ry);
  s.lineTo(-rx + r, ry);
  s.quadraticCurveTo(-rx, ry, -rx, ry - r);
  s.lineTo(-rx, -ry + r);
  s.quadraticCurveTo(-rx, -ry, -rx + r, -ry);

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.72,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.1,
    bevelSegments: 2,
    curveSegments: 6,
  });
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * L4 Authentic Cast-Metal Zipper Slider Body + Raised Pull-Tab (normalized unit size).
 */
export function createZipperSliderGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  // Tapered slider crown + extended rounded pull-tab along +Z
  s.moveTo(-0.55, -0.72);
  s.lineTo(0.55, -0.72);
  s.lineTo(0.46, 0.45);
  s.lineTo(0.32, 0.55);
  s.lineTo(0.36, 1.85);
  s.quadraticCurveTo(0.36, 2.25, 0, 2.25);
  s.quadraticCurveTo(-0.36, 2.25, -0.36, 1.85);
  s.lineTo(-0.32, 0.55);
  s.lineTo(-0.46, 0.45);
  s.closePath();

  const pullHole = new THREE.Path();
  pullHole.absarc(0, 1.72, 0.15, 0, Math.PI * 2, true);
  s.holes.push(pullHole);

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.44,
    bevelEnabled: true,
    bevelThickness: 0.1,
    bevelSize: 0.06,
    bevelSegments: 2,
    curveSegments: 10,
  });
  geo.rotateX(Math.PI / 2);
  geo.translate(0, 0.54, 0);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Updates 3D D-ring hardware anchors, interlocking metallic zipper teeth, and zipper slider pullers at 60fps.
 */
export function updateDRingAndZipperMeshes(
  craft: CompiledCraftVisuals,
  dRingInstMesh: THREE.InstancedMesh | null,
  zipperToothInstMesh: THREE.InstancedMesh | null,
  zipperSliderInstMesh: THREE.InstancedMesh | null,
  panelMeshesByName: Map<string, PanelMesh3D>,
  normalsByPanel: Map<string, Float32Array>,
  writeColors = false,
): void {
  const _n0 = new THREE.Vector3();
  const _n1 = new THREE.Vector3();
  const _a = new THREE.Vector3();
  const _b = new THREE.Vector3();
  const _span = new THREE.Vector3();

  // 1. D-Ring force anchors on side gussets
  if (dRingInstMesh && craft.totalDRingInstances > 0) {
    let idx = 0;
    for (const hw of craft.dRings) {
      const pm = panelMeshesByName.get(hw.panelName);
      const norms = normalsByPanel.get(hw.panelName);
      if (!pm || !norms) continue;
      evalBoundPoint(hw.point, pm.positions, norms, _p0, _n0);
      evalBoundPoint(hw.tangentPt, pm.positions, norms, _p1, _n1);
      if (_n0.x * _p0.x + _n0.z * _p0.z < 0) _n0.negate();
      _dir.copy(_p1).sub(_p0);
      if (_dir.lengthSq() < 1e-10) _dir.set(0, 1, 0);
      else _dir.normalize();
      _dir.addScaledVector(_n0, -_dir.dot(_n0)).normalize();
      _side.crossVectors(_n0, _dir).normalize();

      _basis.set(
        _side.x, _n0.x, _dir.x, 0,
        _side.y, _n0.y, _dir.y, 0,
        _side.z, _n0.z, _dir.z, 0,
        0, 0, 0, 1,
      );
      _quat.setFromRotationMatrix(_basis);
      _scale.set(hw.radiusM, hw.heightM, hw.radiusM);
      _mat.compose(
        _mid.set(
          _p0.x + _n0.x * hw.normalOffsetM,
          _p0.y + _n0.y * hw.normalOffsetM,
          _p0.z + _n0.z * hw.normalOffsetM,
        ),
        _quat,
        _scale,
      );
      dRingInstMesh.setMatrixAt(idx, _mat);
      if (writeColors) {
        _color.setHex(hw.colorHex);
        dRingInstMesh.setColorAt(idx, _color);
      }
      idx += 1;
    }
    dRingInstMesh.instanceMatrix.needsUpdate = true;
    if (writeColors && dRingInstMesh.instanceColor) dRingInstMesh.instanceColor.needsUpdate = true;
  }

  // 2. Interlocking metal zipper teeth & sculpted zipper slider pullers
  if (
    (zipperToothInstMesh && craft.totalZipperToothInstances > 0) ||
    (zipperSliderInstMesh && craft.totalZipperSliderInstances > 0)
  ) {
    let tIdx = 0;
    let sIdx = 0;
    for (const track of craft.zipperTracks) {
      const pmA = panelMeshesByName.get(track.panelA);
      const pmB = panelMeshesByName.get(track.panelB);
      const normA = normalsByPanel.get(track.panelA);
      const normB = normalsByPanel.get(track.panelB);
      if (!pmA || !pmB || !normA || !normB) continue;

      const count = track.pairsA.length;
      const sliderK = Math.max(1, Math.min(count - 2, Math.round((count - 1) * track.sliderFraction)));
      for (let k = 0; k < count; k += 1) {
        evalBoundPoint(track.pairsA[k], pmA.positions, normA, _a, _n0);
        evalBoundPoint(track.pairsB[k], pmB.positions, normB, _b, _n1);
        const kNext = Math.min(count - 1, k + 1);
        const kPrev = Math.max(0, k - 1);
        evalBoundPoint(track.pairsA[kPrev], pmA.positions, normA, _p0, _n1);
        evalBoundPoint(track.pairsA[kNext], pmA.positions, normA, _p1, _n1);

        _dir.copy(_p1).sub(_p0);
        if (_dir.lengthSq() < 1e-10) _dir.set(1, 0, 0);
        else _dir.normalize();

        _span.copy(_b).sub(_a);
        const gapM = _span.length();
        // Orient zipper normal upward (+Y for top zipper deck)
        _n0.add(_n1);
        if (_n0.y < 0) _n0.negate();
        if (_n0.lengthSq() < 1e-8) _n0.set(0, 1, 0);
        else _n0.normalize();
        _dir.addScaledVector(_n0, -_dir.dot(_n0)).normalize();
        _side.crossVectors(_n0, _dir).normalize();

        _mid.copy(_a).add(_b).multiplyScalar(0.5);
        // Alternating left/right stagger creates authentic interlocking metal teeth look
        const stagger = ((k & 1) === 0 ? 1 : -1) * Math.min(0.0012, gapM * 0.16);
        const toothW = Math.max(track.gaugeM * 0.72, Math.min(track.gaugeM * 1.18, gapM * 0.88));
        const toothL = Math.max(0.0016, track.gaugeM * 0.38);
        const toothH = Math.max(0.0018, track.gaugeM * 0.42);

        if (zipperToothInstMesh) {
          _basis.set(
            _side.x, _n0.x, _dir.x, 0,
            _side.y, _n0.y, _dir.y, 0,
            _side.z, _n0.z, _dir.z, 0,
            0, 0, 0, 1,
          );
          _quat.setFromRotationMatrix(_basis);
          _scale.set(toothW, toothH, toothL);
          _mat.compose(
            _p0.set(
              _mid.x + _side.x * stagger + _n0.x * 0.0005,
              _mid.y + _side.y * stagger + _n0.y * 0.0005,
              _mid.z + _side.z * stagger + _n0.z * 0.0005,
            ),
            _quat,
            _scale,
          );
          zipperToothInstMesh.setMatrixAt(tIdx, _mat);
          if (writeColors) {
            _color.setHex(track.colorHex);
            zipperToothInstMesh.setColorAt(tIdx, _color);
          }
          tIdx += 1;
        }

        if (zipperSliderInstMesh && k === sliderK) {
          _basis.set(
            _side.x, _n0.x, _dir.x, 0,
            _side.y, _n0.y, _dir.y, 0,
            _side.z, _n0.z, _dir.z, 0,
            0, 0, 0, 1,
          );
          _quat.setFromRotationMatrix(_basis);
          const sW = track.gaugeM * 2.05;
          const sH = track.gaugeM * 1.05;
          const sL = track.gaugeM * 2.2;
          _scale.set(sW, sH, sL);
          _mat.compose(
            _p0.set(
              _mid.x + _n0.x * 0.0012,
              _mid.y + _n0.y * 0.0012,
              _mid.z + _n0.z * 0.0012,
            ),
            _quat,
            _scale,
          );
          zipperSliderInstMesh.setMatrixAt(sIdx, _mat);
          if (writeColors) {
            _color.setHex(track.colorHex);
            zipperSliderInstMesh.setColorAt(sIdx, _color);
          }
          sIdx += 1;
        }
      }
    }
    if (zipperToothInstMesh) {
      zipperToothInstMesh.instanceMatrix.needsUpdate = true;
      if (writeColors && zipperToothInstMesh.instanceColor) {
        zipperToothInstMesh.instanceColor.needsUpdate = true;
      }
    }
    if (zipperSliderInstMesh) {
      zipperSliderInstMesh.instanceMatrix.needsUpdate = true;
      if (writeColors && zipperSliderInstMesh.instanceColor) {
        zipperSliderInstMesh.instanceColor.needsUpdate = true;
      }
    }
  }
}
