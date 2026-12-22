import {
  boundsOfPointSets,
  pointAtDistance,
  polylineMetrics,
  type CompiledPanel,
  type CompiledPath,
  type CompiledSeam,
  type CompiledSupportForm,
  type LunarIr,
  type PanelMesh3D,
  type SimMesh2D,
} from '@lunarstitch/core';
import { buildSurfaceAttachedPanelMesh } from './placement.ts';

type Vec3 = [number, number, number];
type PanelPointMapper = (lxMm: number, lyMm: number) => Vec3;

interface PlanarFrame {
  origin: Vec3; // world position of panel local (0, 0) in meters
  uAxis: Vec3; // unit +localX direction
  vAxis: Vec3; // unit +localY direction
  normal: Vec3; // unit outward normal
  mapper: PanelPointMapper;
}

interface SeamLink {
  seam: CompiledSeam;
  panelA: string;
  panelB: string;
  pathA: CompiledPath;
  pathB: CompiledPath;
}

function add3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function sub3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function scale3(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function norm3(a: Vec3): Vec3 {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

function makePlanarFrame(origin: Vec3, uAxis: Vec3, vAxis: Vec3, normalOverride?: Vec3): PlanarFrame {
  const u = norm3(uAxis);
  const v = norm3(vAxis);
  const normal = normalOverride ? norm3(normalOverride) : norm3(cross3(u, v));
  return {
    origin,
    uAxis: u,
    vAxis: v,
    normal,
    mapper: (lxMm, lyMm) => [
      origin[0] + u[0] * lxMm * 0.001 + v[0] * lyMm * 0.001,
      origin[1] + u[1] * lxMm * 0.001 + v[1] * lyMm * 0.001,
      origin[2] + u[2] * lxMm * 0.001 + v[2] * lyMm * 0.001,
    ],
  };
}

function localPathMidpoint(path: CompiledPath, panel: CompiledPanel): { x: number; y: number } {
  if (path.points.length === 0) return { x: panel.width / 2, y: panel.height / 2 };
  const metrics = polylineMetrics(path.points);
  const mid = pointAtDistance(metrics, metrics.length * 0.5);
  return { x: mid.x - panel.x, y: mid.y - panel.y };
}

function isInteriorLikeLayer(layer: string): boolean {
  return /lining|interior|pocket|padding|backing|inner/i.test(layer);
}

export type StrapPosture = 'hang' | 'rest';

/** Vertical clearance (meters) lifting a hanging bag cleanly above the tabletop so the strap carries full load. */
export const HANG_SUSPENSION_LIFT_M = 0.068;

export interface DetectedBagStrap {
  panelName: string;
  anchorLocalMm?: { x: number; y: number };
  fixtureName?: string;
  fixtureEnabled: boolean;
}

/**
 * Generically detects carry-strap panels in a leather bag IR (zero hardcoded panel names):
 * matches panels referenced by a `material_hook` fixture OR high-aspect-ratio (`>= 4.5`)
 * `load_path` / two-anchor strip panels.
 */
export function detectBagStraps(ir: LunarIr): DetectedBagStrap[] {
  const panels = Object.values(ir.panels);
  const seams = Object.values(ir.seams);
  const fixtureByPanel = new Map<
    string,
    { fixtureName: string; enabled: boolean; anchorLocalMm?: { x: number; y: number } }
  >();

  for (const fix of Object.values(ir.fixtures)) {
    if (fix.kind !== 'material_hook') continue;
    const anchor = fix.anchor ? ir.anchors[fix.anchor] : undefined;
    const pName = anchor?.panel ?? fix.panel;
    if (!pName || !ir.panels[pName]) continue;
    fixtureByPanel.set(pName, {
      fixtureName: fix.name,
      enabled: fix.enabled,
      ...(anchor ? { anchorLocalMm: { x: anchor.x, y: anchor.y } } : {}),
    });
  }

  const incidentByPanel = new Map<string, Set<string>>();
  for (const seam of seams) {
    const pA = ir.paths[seam.pathA]?.panel;
    const pB = ir.paths[seam.pathB]?.panel;
    if (!pA || !pB || pA === pB) continue;
    if (!incidentByPanel.has(pA)) incidentByPanel.set(pA, new Set());
    if (!incidentByPanel.has(pB)) incidentByPanel.set(pB, new Set());
    incidentByPanel.get(pA)!.add(pB);
    incidentByPanel.get(pB)!.add(pA);
  }

  const out: DetectedBagStrap[] = [];
  for (const panel of panels) {
    const aspect =
      Math.max(panel.width, panel.height) / Math.max(1, Math.min(panel.width, panel.height));
    const fix = fixtureByPanel.get(panel.name);
    const neighborCount = incidentByPanel.get(panel.name)?.size ?? 0;
    const isStrapLike =
      Boolean(fix) ||
      (aspect >= 4.5 && (panel.layer === 'load_path' || (neighborCount >= 2 && !isInteriorLikeLayer(panel.layer))));
    if (!isStrapLike) continue;
    // Exclude structural U-gussets attached via inset_open_perimeter
    const isPerimeterGusset = seams.some((s) => {
      const pa = ir.paths[s.pathA];
      const pb = ir.paths[s.pathB];
      if (!pa || !pb) return false;
      return (
        (pa.panel === panel.name && pb.kind === 'inset_open_perimeter') ||
        (pb.panel === panel.name && pa.kind === 'inset_open_perimeter')
      );
    });
    if (isPerimeterGusset && !fix) continue;

    out.push({
      panelName: panel.name,
      ...(fix?.anchorLocalMm ? { anchorLocalMm: fix.anchorLocalMm } : {}),
      ...(fix ? { fixtureName: fix.fixtureName } : {}),
      fixtureEnabled: fix?.enabled ?? false,
    });
  }
  return out;
}

/**
 * Computes an isometric hanging strap curve (taut rounded-V over a studio hook/rod)
 * whose 3D arc length equals `strapLenM`, eliminating parabolic slack sag in Hang mode.
 */
function buildIsometricArchMapper(
  panel: CompiledPanel,
  anchorA: Vec3,
  anchorB: Vec3,
  liftDir: Vec3 = [0, 1, 0],
): PanelPointMapper {
  const alongX = panel.width >= panel.height;
  const strapLenM = (alongX ? panel.width : panel.height) * 0.001;
  const strapWidthM = (alongX ? panel.height : panel.width) * 0.001;

  const chord = sub3(anchorB, anchorA);
  const chordLen = Math.hypot(chord[0], chord[1], chord[2]);
  const lift = norm3(liftDir);

  // Smooth C-infinity rounded-V profile: nearly straight taut legs with a ~22mm rounded hook apex
  const hookEps = 0.014;
  const normDenom = Math.sqrt(1 + hookEps) - Math.sqrt(hookEps);
  const archProfile = (t: number): number => {
    const u = 2 * t - 1;
    return (Math.sqrt(1 + hookEps) - Math.sqrt(u * u + hookEps)) / normDenom;
  };

  // Binary search arch apex height H so 3D arc length matches strapLenM
  const evalArchLen = (H: number): number => {
    const N = 64;
    let total = 0;
    let prev = anchorA;
    for (let i = 1; i <= N; i += 1) {
      const t = i / N;
      const h = archProfile(t) * H;
      const cur: Vec3 = [
        anchorA[0] + chord[0] * t + lift[0] * h,
        anchorA[1] + chord[1] * t + lift[1] * h,
        anchorA[2] + chord[2] * t + lift[2] * h,
      ];
      total += Math.hypot(cur[0] - prev[0], cur[1] - prev[1], cur[2] - prev[2]);
      prev = cur;
    }
    return total;
  };

  let lo = 0.02;
  let hi = Math.max(0.05, strapLenM * 0.55);
  if (strapLenM > chordLen + 0.005) {
    for (let iter = 0; iter < 20; iter += 1) {
      const mid = (lo + hi) * 0.5;
      if (evalArchLen(mid) < strapLenM) lo = mid;
      else hi = mid;
    }
  }
  const H = strapLenM > chordLen + 0.005 ? (lo + hi) * 0.5 : 0.03;

  // Build arc-length lookup table for exact isometric mapping
  const SAMPLES = 96;
  const pts: Vec3[] = [];
  const cumS: number[] = [0];
  for (let i = 0; i <= SAMPLES; i += 1) {
    const t = i / SAMPLES;
    const h = archProfile(t) * H;
    const p: Vec3 = [
      anchorA[0] + chord[0] * t + lift[0] * h,
      anchorA[1] + chord[1] * t + lift[1] * h,
      anchorA[2] + chord[2] * t + lift[2] * h,
    ];
    pts.push(p);
    if (i > 0) {
      const prev = pts[i - 1];
      cumS.push(cumS[i - 1] + Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]));
    }
  }
  const totalArc = Math.max(1e-6, cumS[SAMPLES]);

  // Perpendicular ribbon width direction (orthogonal to both chord and lift)
  let widthDir = cross3(chord, lift);
  if (Math.hypot(widthDir[0], widthDir[1], widthDir[2]) < 1e-5) {
    widthDir = [0, 0, 1];
  } else {
    widthDir = norm3(widthDir);
  }

  return (lxMm: number, lyMm: number): Vec3 => {
    const uAlong = alongX ? lxMm / Math.max(1, panel.width) : lyMm / Math.max(1, panel.height);
    const vAcross = alongX
      ? lyMm / Math.max(1, panel.height) - 0.5
      : lxMm / Math.max(1, panel.width) - 0.5;
    const targetS = Math.max(0, Math.min(1, uAlong)) * totalArc;

    // Locate segment in arc-length table
    let idx = 0;
    while (idx < SAMPLES - 1 && cumS[idx + 1] < targetS) idx += 1;
    const segLen = Math.max(1e-9, cumS[idx + 1] - cumS[idx]);
    const f = Math.max(0, Math.min(1, (targetS - cumS[idx]) / segLen));
    const p0 = pts[idx];
    const p1 = pts[idx + 1];
    const center: Vec3 = [
      p0[0] + (p1[0] - p0[0]) * f,
      p0[1] + (p1[1] - p0[1]) * f,
      p0[2] + (p1[2] - p0[2]) * f,
    ];
    const offset = vAcross * strapWidthM;
    return [
      center[0] + widthDir[0] * offset,
      center[1] + widthDir[1] * offset,
      center[2] + widthDir[2] * offset,
    ];
  };
}

function smoothstep01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * Computes an isometric resting strap curve that gently leaves both bag anchor
 * points, clears the rear wall (`backWallZ`), and lays naturally flat on the
 * studio tabletop (`y ≈ 0.012 m`) behind the bag without crashing onto the flap.
 */
function buildRestingStrapMapper(
  panel: CompiledPanel,
  anchorA: Vec3,
  anchorB: Vec3,
  backWallZ: number,
): PanelPointMapper {
  const alongX = panel.width >= panel.height;
  const strapLenM = (alongX ? panel.width : panel.height) * 0.001;
  const strapWidthM = (alongX ? panel.height : panel.width) * 0.001;
  const yTable = 0.006;
  const backClearZ = Math.min(backWallZ, anchorA[2], anchorB[2]) - 0.022;

  const evalCurvePoint = (t: number, H: number): Vec3 => {
    // Drop rapidly downward onto the tabletop near both anchors so the strap rests with zero backward tug on the bag!
    const sDown = smoothstep01(t / 0.14) * smoothstep01((1 - t) / 0.14);
    const sBack = smoothstep01(t / 0.24) * smoothstep01((1 - t) / 0.24);
    const xLine = (1 - t) * anchorA[0] + t * anchorB[0];
    const yLine = (1 - t) * anchorA[1] + t * anchorB[1];
    const zLine = (1 - t) * anchorA[2] + t * anchorB[2];

    const flareSign = anchorB[0] >= anchorA[0] ? -1 : 1;
    const xFlare = flareSign * 0.024 * Math.sin(2 * Math.PI * t);
    const x = xLine + xFlare;
    const y = yLine * (1 - sDown) + yTable * sDown;
    const z = zLine * (1 - sBack) + backClearZ * sBack - H * Math.pow(Math.sin(Math.PI * t), 1.15);
    return [x, y, z];
  };

  const evalCurveLen = (H: number): number => {
    const N = 64;
    let total = 0;
    let prev = evalCurvePoint(0, H);
    for (let i = 1; i <= N; i += 1) {
      const cur = evalCurvePoint(i / N, H);
      total += Math.hypot(cur[0] - prev[0], cur[1] - prev[1], cur[2] - prev[2]);
      prev = cur;
    }
    return total;
  };

  let lo = 0.03;
  let hi = Math.max(0.12, strapLenM * 0.65);
  if (evalCurveLen(lo) < strapLenM) {
    for (let iter = 0; iter < 20; iter += 1) {
      const mid = (lo + hi) * 0.5;
      if (evalCurveLen(mid) < strapLenM) lo = mid;
      else hi = mid;
    }
  }
  const H = (lo + hi) * 0.5;

  const SAMPLES = 96;
  const pts: Vec3[] = [];
  const widthDirs: Vec3[] = [];
  const cumS: number[] = [0];
  for (let i = 0; i <= SAMPLES; i += 1) {
    const p = evalCurvePoint(i / SAMPLES, H);
    pts.push(p);
    if (i > 0) {
      const prev = pts[i - 1];
      cumS.push(cumS[i - 1] + Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]));
    }
  }
  const totalArc = Math.max(1e-6, cumS[SAMPLES]);

  for (let i = 0; i <= SAMPLES; i += 1) {
    const pPrev = pts[Math.max(0, i - 1)];
    const pNext = pts[Math.min(SAMPLES, i + 1)];
    const tang = norm3(sub3(pNext, pPrev));
    // Lay strap flat on its broad face across the tabletop: cross([0,1,0], tangent)
    const wRaw = cross3([0, 1, 0], tang);
    const wLen = Math.hypot(wRaw[0], wRaw[1], wRaw[2]);
    widthDirs.push(wLen > 0.15 ? scale3(wRaw, 1 / wLen) : [0, 0, -1]);
  }

  return (lxMm: number, lyMm: number): Vec3 => {
    const uAlong = alongX ? lxMm / Math.max(1, panel.width) : lyMm / Math.max(1, panel.height);
    const vAcross = alongX
      ? lyMm / Math.max(1, panel.height) - 0.5
      : lxMm / Math.max(1, panel.width) - 0.5;
    const targetS = Math.max(0, Math.min(1, uAlong)) * totalArc;

    let idx = 0;
    while (idx < SAMPLES - 1 && cumS[idx + 1] < targetS) idx += 1;
    const segLen = Math.max(1e-9, cumS[idx + 1] - cumS[idx]);
    const f = Math.max(0, Math.min(1, (targetS - cumS[idx]) / segLen));
    const p0 = pts[idx];
    const p1 = pts[idx + 1];
    const w0 = widthDirs[idx];
    const w1 = widthDirs[idx + 1];
    const center: Vec3 = [
      p0[0] + (p1[0] - p0[0]) * f,
      p0[1] + (p1[1] - p0[1]) * f,
      p0[2] + (p1[2] - p0[2]) * f,
    ];
    const wDir = norm3([
      w0[0] + (w1[0] - w0[0]) * f,
      w0[1] + (w1[1] - w0[1]) * f,
      w0[2] + (w1[2] - w0[2]) * f,
    ]);
    const offset = vAcross * strapWidthM;
    return [
      center[0] + wDir[0] * offset,
      Math.max(0.005, center[1] + wDir[1] * offset),
      center[2] + wDir[2] * offset,
    ];
  };
}

/**
 * Builds an isometric curved flap mapper that starts aligned at the back-wall
 * hinge (`hingeStartY`), climbs smoothly up to `bagTopY`, rolls 180 deg over the
 * bag's top opening (`startZ -> endZ`), and drapes down the front face with exact
 * preserved arc length.
 */
function buildOverTopFlapMapper(
  panel: CompiledPanel,
  hingeStartY: number,
  bagTopY: number,
  backTopZ: number,
  frontTopZ: number,
  attachAtBottomOfFlap: boolean,
  flapAttachOffsetMm: number,
  frontClearanceM = 0.008,
): PanelPointMapper {
  const dirZ = frontTopZ >= backTopZ ? 1 : -1;
  const backRollZ = backTopZ - dirZ * 0.0035;
  const frontRollZ = frontTopZ + dirZ * frontClearanceM;
  const depth = Math.max(0.025, Math.abs(frontRollZ - backRollZ));
  // Realistic flat-top satchel fold with crisp 8.5 mm rounded front & back shoulders
  // (avoids an oversized semicircular balloon eating excess flap length before front closure!)
  const rShoulder = Math.min(0.0085, depth * 0.32);
  const flatSpan = Math.max(0, depth - 2 * rShoulder);
  const quarterArc = Math.PI * 0.5 * rShoulder;
  const topRouteLen = 2 * quarterArc + flatSpan;
  const backCenterZ = backRollZ + dirZ * rShoulder;
  const frontCenterZ = frontRollZ - dirZ * rShoulder;
  const halfW = panel.width * 0.5 * 0.001;
  const climbLen = Math.max(0, bagTopY - hingeStartY);
  const attachOffsetM = flapAttachOffsetMm * 0.001;

  return (lxMm: number, lyMm: number): Vec3 => {
    const wx = lxMm * 0.001 - halfW;
    // Distance along flap measured from its attachment hinge line (can be slightly negative on the lower seam allowance)
    const sRaw = (attachAtBottomOfFlap ? lyMm : panel.height - lyMm) * 0.001;
    const sFromHinge = sRaw - attachOffsetM;
    if (sFromHinge <= climbLen) {
      return [wx, hingeStartY + sFromHinge, backRollZ];
    }
    const sTop = sFromHinge - climbLen;
    if (sTop <= quarterArc) {
      const th = (sTop / Math.max(1e-6, quarterArc)) * (Math.PI * 0.5);
      return [wx, bagTopY + rShoulder * Math.sin(th), backCenterZ - dirZ * rShoulder * Math.cos(th)];
    }
    if (sTop <= quarterArc + flatSpan) {
      const u = sTop - quarterArc;
      return [wx, bagTopY + rShoulder, backCenterZ + dirZ * u];
    }
    if (sTop <= topRouteLen) {
      const th = ((sTop - quarterArc - flatSpan) / Math.max(1e-6, quarterArc)) * (Math.PI * 0.5);
      return [wx, bagTopY + rShoulder * Math.cos(th), frontCenterZ + dirZ * rShoulder * Math.sin(th)];
    }
    const drop = sTop - topRouteLen;
    return [wx, bagTopY - drop, frontRollZ];
  };
}

/**
 * Wraps a long U-gusset strip isometrically along a face panel's `inset_open_perimeter`
 * path (e.g. top-left -> down -> bottom -> up -> top-right), spanning `z in [-depth/2, +depth/2]`.
 */
function buildUGussetMapper(
  gussetPanel: CompiledPanel,
  facePanel: CompiledPanel,
  facePerimeterPath: CompiledPath,
  faceFrame: PlanarFrame,
  frontZ: number,
  backZ: number,
): PanelPointMapper {
  const alongX = gussetPanel.width >= gussetPanel.height;
  const stripLenMm = alongX ? gussetPanel.width : gussetPanel.height;
  const stripWidthMm = alongX ? gussetPanel.height : gussetPanel.width;
  const metrics = polylineMetrics(facePerimeterPath.points);
  const depthM = Math.abs(frontZ - backZ);
  const zCenter = (frontZ + backZ) * 0.5;

  return (lxMm: number, lyMm: number): Vec3 => {
    const u = Math.max(0, Math.min(1, (alongX ? lxMm : lyMm) / Math.max(1, stripLenMm)));
    const v = (alongX ? lyMm : lxMm) / Math.max(1, stripWidthMm) - 0.5;
    const pt2d = pointAtDistance(metrics, u * metrics.length);
    const localX = pt2d.x - facePanel.x;
    const localY = pt2d.y - facePanel.y;
    const onFace = faceFrame.mapper(localX, localY);
    return [onFace[0], onFace[1], zCenter + v * depthM];
  };
}

function buildPanelMeshFromMapper(
  panel: CompiledPanel,
  simMesh: SimMesh2D | null,
  mapper: PanelPointMapper,
): PanelMesh3D {
  const poly = panel.sewOutline ?? panel.outline;
  const b = boundsOfPointSets([poly]);
  const w = Math.max(1e-3, b.maxX - b.minX);
  const h = Math.max(1e-3, b.maxY - b.minY);

  let panelCoordsMm: number[];
  let indices: number[];
  let mesherId: string;
  let dartSlits = simMesh?.dartSlits;

  if (simMesh && simMesh.indices.length > 0) {
    panelCoordsMm = [...simMesh.panelCoordsMm];
    indices = [...simMesh.indices];
    mesherId = simMesh.mesherId;
  } else {
    // Clean grid fallback when plugin-mesher is disabled
    const cols = 16;
    const rows = 16;
    panelCoordsMm = [];
    indices = [];
    for (let r = 0; r <= rows; r += 1) {
      const ly = (r / rows) * panel.height;
      for (let c = 0; c <= cols; c += 1) {
        const lx = (c / cols) * panel.width;
        panelCoordsMm.push(lx, ly);
      }
    }
    const stride = cols + 1;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const a = r * stride + c;
        const bIdx = a + 1;
        const cIdx = a + stride;
        const d = cIdx + 1;
        indices.push(a, bIdx, d, a, d, cIdx);
      }
    }
    mesherId = 'scanline-fallback';
  }

  const vCount = Math.floor(panelCoordsMm.length / 2);
  const positions = new Array<number>(vCount * 3);
  const uvs = new Array<number>(vCount * 2);
  let sx = 0;
  let sy = 0;
  let sz = 0;

  for (let i = 0; i < vCount; i += 1) {
    const lx = panelCoordsMm[i * 2];
    const ly = panelCoordsMm[i * 2 + 1];
    const [wx, wy, wz] = mapper(lx, ly);
    positions[i * 3] = wx;
    positions[i * 3 + 1] = wy;
    positions[i * 3 + 2] = wz;
    uvs[i * 2] = Math.max(0, Math.min(1, (panel.x + lx - b.minX) / w));
    uvs[i * 2 + 1] = Math.max(0, Math.min(1, (panel.y + ly - b.minY) / h));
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
    indices,
    uvs,
    panelCoordsMm,
    center: { x: sx / denom, y: sy / denom, z: sz / denom },
    mesherId,
    ...(dartSlits ? { dartSlits } : {}),
  };
}

/**
 * Generic, zero-hardcode Stage A 3D Folding Arrangement Strategy driven purely
 * by the compiled seam-adjacency graph, panel shapes, overlays, and optional
 * support forms (bag payloads / STL inserts).
 *
 * Handles:
 *  - 2-panel envelopes (with or without inner rounded-box / STL payload)
 *  - Multi-panel 4-wall boxes & tapered totes (base panel BFS + trapezoid taper tilt)
 *  - U-gusset satchels (two face panels + isometric U-perimeter gusset wrap)
 *  - Top-hinged flaps, overlays/pockets/padding, and isometric arched carry straps
 */
export function buildSeamGraphFoldedMeshes(
  ir: LunarIr,
  simMeshes?: Record<string, SimMesh2D> | null,
  supportForms: CompiledSupportForm[] = [],
  options: { strapPosture?: StrapPosture } = {},
): PanelMesh3D[] | null {
  const strapPosture: StrapPosture = options.strapPosture ?? 'rest';
  const panels = Object.values(ir.panels);
  const seams = Object.values(ir.seams);
  if (panels.length < 2 || seams.length === 0) return null;

  const links: SeamLink[] = [];
  for (const seam of seams) {
    const pathA = ir.paths[seam.pathA];
    const pathB = ir.paths[seam.pathB];
    if (!pathA || !pathB || pathA.panel === pathB.panel) continue;
    links.push({ seam, panelA: pathA.panel, panelB: pathB.panel, pathA, pathB });
  }
  if (links.length === 0) return null;

  const frames = new Map<string, PlanarFrame>();
  const mappers = new Map<string, PanelPointMapper>();

  const primaryForm = supportForms[0] ?? null;
  const wallGapM = 0.0025; // clean 2.5 mm initial separation to avoid corner overlap

  // ---------------------------------------------------------------------------
  // Topology 1: 2-Panel Envelope (e.g. laptop sleeve / pouch)
  // ---------------------------------------------------------------------------
  if (panels.length === 2) {
    const [p0, p1] = panels;
    const thickM =
      ((ir.materials[p0.material]?.thickness ?? 1.8) + (ir.materials[p1.material]?.thickness ?? 1.8)) *
      0.0005;
    const formDepthM = primaryForm ? primaryForm.dimensionsMm.depth * 0.001 : 0;
    const halfGapM =
      formDepthM > 0
        ? formDepthM * 0.5 + thickM + 0.003
        : Math.max(0.008, thickM + 0.006);

    const f0 = makePlanarFrame(
      [-p0.width * 0.0005, 0.002, halfGapM],
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    );
    const f1 = makePlanarFrame(
      [-p1.width * 0.0005, 0.002, -halfGapM],
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, -1],
    );
    frames.set(p0.name, f0);
    frames.set(p1.name, f1);
    mappers.set(p0.name, f0.mapper);
    mappers.set(p1.name, f1.mapper);
    return panels.map((p) => buildPanelMeshFromMapper(p, simMeshes?.[p.name] ?? null, mappers.get(p.name)!));
  }

  // ---------------------------------------------------------------------------
  // Topology 2: Detect 4-Wall Base Panel (connected to >= 3 walls via corner/turned_inside line seams)
  // ---------------------------------------------------------------------------
  const structuralLinks = links.filter(
    (l) =>
      (l.seam.construction === 'corner' || l.seam.construction === 'turned_inside') &&
      l.pathA.kind !== 'inset_open_perimeter' &&
      l.pathB.kind !== 'inset_open_perimeter',
  );
  const degreeByPanel = new Map<string, Set<string>>();
  for (const l of structuralLinks) {
    if (!degreeByPanel.has(l.panelA)) degreeByPanel.set(l.panelA, new Set());
    if (!degreeByPanel.has(l.panelB)) degreeByPanel.set(l.panelB, new Set());
    degreeByPanel.get(l.panelA)!.add(l.panelB);
    degreeByPanel.get(l.panelB)!.add(l.panelA);
  }

  // Pick panel with highest structural neighbor degree (tie-break: smaller height = floor/base)
  let basePanel: CompiledPanel | null = null;
  let bestScore = -1;
  for (const panel of panels) {
    const deg = degreeByPanel.get(panel.name)?.size ?? 0;
    if (deg < 3) continue;
    // Prefer rectangular base panels that connect on >= 3 distinct sides
    const score = deg * 1000 - panel.height;
    if (score > bestScore) {
      bestScore = score;
      basePanel = panel;
    }
  }

  // Bag envelope summary used later by flaps & straps
  let bagTopY = 0;
  let bagFrontTopZ = 0.04;
  let bagBackTopZ = -0.04;

  if (basePanel) {
    // 1. Inspect wall links attached to basePanel first so we can auto-orient any top-hinged flap
    //    host wall to `-Z` (back) and the flap-draped front face to `+Z` (camera front)!
    const baseHalfW = basePanel.width * 0.0005;
    const baseHalfD = basePanel.height * 0.0005;

    const wallEntries: Array<{
      panel: CompiledPanel;
      side: 'front' | 'back' | 'left' | 'right';
      wallPath: CompiledPath;
      basePath: CompiledPath;
    }> = [];

    for (const l of structuralLinks) {
      if (l.panelA !== basePanel.name && l.panelB !== basePanel.name) continue;
      const basePath = l.panelA === basePanel.name ? l.pathA : l.pathB;
      const wallName = l.panelA === basePanel.name ? l.panelB : l.panelA;
      const wallPath = l.panelA === basePanel.name ? l.pathB : l.pathA;
      const wallPanel = ir.panels[wallName];
      if (!wallPanel || wallEntries.some((w) => w.panel.name === wallName)) continue;

      const mid = localPathMidpoint(basePath, basePanel);
      const nx = (mid.x - basePanel.width * 0.5) / Math.max(1, basePanel.width * 0.5);
      const ny = (mid.y - basePanel.height * 0.5) / Math.max(1, basePanel.height * 0.5);
      let side: 'front' | 'back' | 'left' | 'right';
      if (Math.abs(ny) >= Math.abs(nx)) {
        side = ny <= 0 ? 'front' : 'back';
      } else {
        side = nx <= 0 ? 'left' : 'right';
      }
      wallEntries.push({ panel: wallPanel, side, wallPath, basePath });
    }

    const hasTopFlapHinge = (wallPanel: CompiledPanel): boolean =>
      links.some((l) => {
        if (l.seam.construction !== 'lap') return false;
        const isA = l.panelA === wallPanel.name;
        const isB = l.panelB === wallPanel.name;
        if (!isA && !isB) return false;
        const other = ir.panels[isA ? l.panelB : l.panelA];
        if (!other || isInteriorLikeLayer(other.layer)) return false;
        const asp =
          Math.max(other.width, other.height) / Math.max(1, Math.min(other.width, other.height));
        if (asp >= 4.5) return false;
        const myPath = isA ? l.pathA : l.pathB;
        const mid = localPathMidpoint(myPath, wallPanel);
        return mid.y > wallPanel.height * 0.62;
      });

    const frontWall = wallEntries.find((w) => w.side === 'front');
    const backWall = wallEntries.find((w) => w.side === 'back');
    const flipFrontBack =
      Boolean(frontWall && hasTopFlapHinge(frontWall.panel)) &&
      !Boolean(backWall && hasTopFlapHinge(backWall.panel));

    if (flipFrontBack) {
      for (const w of wallEntries) {
        if (w.side === 'front') w.side = 'back';
        else if (w.side === 'back') w.side = 'front';
      }
    }

    // Place base panel flat on tabletop (y = 0.002m), matching front (+Z) and back (-Z)
    const baseFrame = flipFrontBack
      ? makePlanarFrame([-baseHalfW, 0.002, -baseHalfD], [1, 0, 0], [0, 0, 1], [0, 1, 0])
      : makePlanarFrame([-baseHalfW, 0.002, baseHalfD], [1, 0, 0], [0, 0, -1], [0, 1, 0]);
    frames.set(basePanel.name, baseFrame);
    mappers.set(basePanel.name, baseFrame.mapper);

    // 2. Derive front/back inward tilt angle directly from left/right trapezoid topWidth or accordion pleat span
    let frontBackTiltRad = 0;
    let wallHeightM = 0.2;
    let topHalfD = baseHalfD;
    for (const entry of wallEntries) {
      if (entry.side === 'left' || entry.side === 'right') {
        wallHeightM = entry.panel.height * 0.001;
        if (entry.panel.topWidth !== undefined && entry.panel.topWidth < entry.panel.width) {
          const deltaD = (entry.panel.width - entry.panel.topWidth) * 0.5 * 0.001;
          frontBackTiltRad = Math.atan2(deltaD, Math.max(0.05, wallHeightM));
          topHalfD = entry.panel.topWidth * 0.0005;
        } else if (entry.panel.gussetFold?.kind === 'accordion') {
          const halfW = entry.panel.width * 0.0005;
          const pleatM = Math.min(entry.panel.gussetFold.pleatDepthMm * 0.001, halfW * 0.48);
          const projHalfZ = Math.sqrt(Math.max(1e-6, halfW * halfW - pleatM * pleatM));
          const deltaD = Math.max(0, halfW - projHalfZ);
          frontBackTiltRad = Math.atan2(deltaD, Math.max(0.05, wallHeightM));
          topHalfD = projHalfZ;
        }
      }
    }

    const cosT = Math.cos(frontBackTiltRad);
    const sinT = Math.sin(frontBackTiltRad);
    const sideStartZ = flipFrontBack ? -baseHalfD : baseHalfD;
    const sideUAxis: Vec3 = flipFrontBack ? [0, 0, 1] : [0, 0, -1];

    for (const entry of wallEntries) {
      const p = entry.panel;
      const hw = p.width * 0.0005;
      let frame: PlanarFrame;
      if (entry.side === 'front') {
        frame = makePlanarFrame(
          [-hw, 0.002 + wallGapM, baseHalfD + wallGapM],
          [1, 0, 0],
          [0, cosT, -sinT],
          [0, sinT, cosT],
        );
        bagTopY = Math.max(bagTopY, 0.002 + p.height * 0.001 * cosT);
        bagFrontTopZ = baseHalfD + wallGapM - p.height * 0.001 * sinT;
      } else if (entry.side === 'back') {
        frame = makePlanarFrame(
          [-hw, 0.002 + wallGapM, -(baseHalfD + wallGapM)],
          [1, 0, 0],
          [0, cosT, sinT],
          [0, sinT, -cosT],
        );
        bagTopY = Math.max(bagTopY, 0.002 + p.height * 0.001 * cosT);
        bagBackTopZ = -(baseHalfD + wallGapM) + p.height * 0.001 * sinT;
      } else if (entry.side === 'left') {
        frame = makePlanarFrame(
          [-(baseHalfW + wallGapM), 0.002 + wallGapM, sideStartZ],
          sideUAxis,
          [0, 1, 0],
          [-1, 0, 0],
        );
      } else {
        frame = makePlanarFrame(
          [baseHalfW + wallGapM, 0.002 + wallGapM, sideStartZ],
          sideUAxis,
          [0, 1, 0],
          [1, 0, 0],
        );
      }
      frames.set(p.name, frame);
      if ((entry.side === 'left' || entry.side === 'right') && p.gussetFold?.kind === 'accordion') {
        // Isometric inward V-pleated accordion side gusset: stitched flat along base (ly=0),
        // folding smoothly inward along the center valley crease (u=0.5) as ly rises!
        const outwardX = entry.side === 'left' ? -1 : 1;
        const xWall = outwardX * (baseHalfW + wallGapM);
        const yBase = 0.002 + wallGapM;
        const halfW = p.width * 0.0005;
        const maxPleatM = Math.min(p.gussetFold.pleatDepthMm * 0.001, halfW * 0.48);
        const uDirZ = sideUAxis[2]; // -1 or +1
        const pHeightMm = Math.max(1, p.height);
        const pWidthMm = Math.max(1, p.width);
        mappers.set(p.name, (lxMm, lyMm) => {
          const u = Math.max(0, Math.min(1, lxMm / pWidthMm));
          const v = Math.max(0, Math.min(1, lyMm / pHeightMm));
          // Smooth ramp from 0 at base seam to full inward V-pleat depth on upper gusset
          const ramp = v < 0.42 ? (v / 0.42) * (v / 0.42) * (3 - 2 * (v / 0.42)) : 1;
          const pleatD = maxPleatM * ramp;
          // Exact isometric half-span projection in Z so V-fold preserves true 2D leather arc length
          const projHalfZ = Math.sqrt(Math.max(1e-6, halfW * halfW - pleatD * pleatD));
          const s = (u - 0.5) * 2; // [-1 .. +1]
          const z = uDirZ * (s * projHalfZ);
          const vShape = 1 - Math.abs(s); // 0 at front/back stitched edges, 1 at center valley fold
          const x = xWall - outwardX * (vShape * pleatD);
          const y = yBase + lyMm * 0.001;
          return [x, y, z];
        });
      } else {
        mappers.set(p.name, frame.mapper);
      }
    }

    if (wallEntries.every((w) => w.side !== 'front')) bagFrontTopZ = topHalfD;
    if (wallEntries.every((w) => w.side !== 'back')) bagBackTopZ = -topHalfD;
    if (bagTopY <= 0.01) bagTopY = 0.2;
  } else {
    // -------------------------------------------------------------------------
    // Topology 3: U-Gusset Satchel (2 face panels joined via inset_open_perimeter to a long gusset strip)
    // -------------------------------------------------------------------------
    const perimLinks = links.filter(
      (l) => l.pathA.kind === 'inset_open_perimeter' || l.pathB.kind === 'inset_open_perimeter',
    );
    const gussetCandidates = new Map<string, SeamLink[]>();
    for (const l of perimLinks) {
      const stripName =
        l.pathA.kind === 'inset_open_perimeter' && l.pathB.kind !== 'inset_open_perimeter'
          ? l.panelB
          : l.pathB.kind === 'inset_open_perimeter' && l.pathA.kind !== 'inset_open_perimeter'
            ? l.panelA
            : null;
      if (!stripName) continue;
      const list = gussetCandidates.get(stripName) ?? [];
      list.push(l);
      gussetCandidates.set(stripName, list);
    }

    let uGussetPanel: CompiledPanel | null = null;
    let uGussetLinks: SeamLink[] = [];
    for (const [name, list] of gussetCandidates.entries()) {
      if (list.length >= 2) {
        uGussetPanel = ir.panels[name] ?? null;
        uGussetLinks = list;
        break;
      }
    }

    if (!uGussetPanel || uGussetLinks.length < 2) {
      return null; // Unrecognized topology -> fall back cleanly to flat tabletop
    }

    let gussetDepthM = Math.min(uGussetPanel.width, uGussetPanel.height) * 0.001;
    // Prefer the true finished depth between the two paired stitch rails on the gusset strip
    // (excludes outer seam allowances so Stage A starts at true finished bag depth instead of shrinking 15mm!)
    const rail0 =
      uGussetLinks[0].panelA === uGussetPanel.name
        ? uGussetLinks[0].pathA
        : uGussetLinks[0].pathB;
    const rail1 =
      uGussetLinks[1].panelA === uGussetPanel.name
        ? uGussetLinks[1].pathA
        : uGussetLinks[1].pathB;
    const midR0 = localPathMidpoint(rail0, uGussetPanel);
    const midR1 = localPathMidpoint(rail1, uGussetPanel);
    const railSepM = Math.hypot(midR0.x - midR1.x, midR0.y - midR1.y) * 0.001;
    if (railSepM > 0.012 && railSepM < gussetDepthM) {
      gussetDepthM = railSepM;
    }
    const halfD = gussetDepthM * 0.5;
    const faceLinks = uGussetLinks.slice(0, 2);
    const face0Name =
      faceLinks[0].panelA === uGussetPanel.name ? faceLinks[0].panelB : faceLinks[0].panelA;
    const face1Name =
      faceLinks[1].panelA === uGussetPanel.name ? faceLinks[1].panelB : faceLinks[1].panelA;
    const face0 = ir.panels[face0Name];
    const face1 = ir.panels[face1Name];
    const face0Perim =
      faceLinks[0].panelA === face0Name ? faceLinks[0].pathA : faceLinks[0].pathB;

    const f0 = makePlanarFrame(
      [-face0.width * 0.0005, 0.004, halfD + wallGapM],
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    );
    const f1 = makePlanarFrame(
      [-face1.width * 0.0005, 0.004, -(halfD + wallGapM)],
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, -1],
    );
    frames.set(face0.name, f0);
    frames.set(face1.name, f1);
    mappers.set(face0.name, f0.mapper);
    mappers.set(face1.name, f1.mapper);

    const gussetMapper = buildUGussetMapper(
      uGussetPanel,
      face0,
      face0Perim,
      f0,
      halfD,
      -halfD,
    );
    mappers.set(uGussetPanel.name, gussetMapper);

    bagTopY = 0.004 + Math.max(face0.height, face1.height) * 0.001;
    bagFrontTopZ = halfD + wallGapM;
    bagBackTopZ = -(halfD + wallGapM);
  }

  // ---------------------------------------------------------------------------
  // Stage 2: Place All Remaining Panels (Overlays, Flaps, Interior Pockets, Arched Straps)
  // ---------------------------------------------------------------------------
  const overlaysByPanel = new Map<string, string>();
  for (const ov of Object.values(ir.overlays)) {
    overlaysByPanel.set(ov.panel, ov.overPanel);
  }

  // Run multi-pass BFS placement so dependent layers (e.g. backing -> gusset -> pocket -> pad) resolve cleanly
  const layerDepth = new Map<string, number>();
  for (const placedName of mappers.keys()) layerDepth.set(placedName, 0);

  for (let pass = 0; pass < 6; pass += 1) {
    let progressed = false;

    for (const panel of panels) {
      if (mappers.has(panel.name)) continue;

      const aspect = Math.max(panel.width, panel.height) / Math.max(1, Math.min(panel.width, panel.height));
      const incident = links.filter((l) => l.panelA === panel.name || l.panelB === panel.name);
      const placedNeighbors = incident
        .map((l) => {
          const other = l.panelA === panel.name ? l.panelB : l.panelA;
          const otherPath = l.panelA === panel.name ? l.pathB : l.pathA;
          const myPath = l.panelA === panel.name ? l.pathA : l.pathB;
          return { link: l, other, otherPath, myPath };
        })
        .filter((n) => mappers.has(n.other));

      // Rule A: Long Arched Carry Strap (high aspect ratio + attached to 2 placed anchor points or load_path layer)
      if (aspect >= 4.5 && (panel.layer === 'load_path' || placedNeighbors.length >= 2)) {
        const alongX = panel.width >= panel.height;
        const strapSpan = Math.max(1, alongX ? panel.width : panel.height);
        // Cluster incident seams by strap material-space end (u in [0, 1]) so each strap end
        // maps to its OWN authored bag attachment (never crossing left/right ends!).
        const anchorClusters: Array<{ sumPt: Vec3; sumU: number; count: number }> = [];
        for (const n of placedNeighbors) {
          const otherPanel = ir.panels[n.other];
          const midOther = localPathMidpoint(n.otherPath, otherPanel);
          let pt3 = mappers.get(n.other)!(midOther.x, midOther.y);
          // Offset exterior lap-sewn strap anchor slightly outside its host wall normal so the
          // strap ribbon's transverse width never clips an interior shaping form at Stage A!
          const hostFrame = frames.get(n.other);
          const hostDRing = Object.values(ir.hardware ?? {}).find(
            (h) => h.panel === n.other && h.kind === 'd_ring',
          );
          if (hostFrame) {
            // If anchored via an exterior D-ring hardware loop, lift cleanly to the brass D-ring arch!
            pt3 = add3(pt3, scale3(hostFrame.normal, hostDRing ? 0.011 : 0.006));
            if (hostDRing) pt3 = add3(pt3, [0, 0.006, 0]);
          }
          const midMine = localPathMidpoint(n.myPath, panel);
          const uMine = (alongX ? midMine.x : midMine.y) / strapSpan;

          const existing = anchorClusters.find((c) => Math.abs(c.sumU / c.count - uMine) < 0.25);
          if (existing) {
            existing.sumPt = add3(existing.sumPt, pt3);
            existing.sumU += uMine;
            existing.count += 1;
          } else {
            anchorClusters.push({ sumPt: pt3, sumU: uMine, count: 1 });
          }
        }

        if (anchorClusters.length >= 2) {
          // Order strictly by strap material coordinate u (0 -> 1) so u=0 lands on its true seam end!
          anchorClusters.sort((a, b) => a.sumU / a.count - b.sumU / b.count);
          const first = anchorClusters[0];
          const last = anchorClusters[anchorClusters.length - 1];
          const a0 = scale3(first.sumPt, 1 / first.count);
          const a1 = scale3(last.sumPt, 1 / last.count);
          mappers.set(
            panel.name,
            strapPosture === 'hang'
              ? buildIsometricArchMapper(panel, a0, a1, [0, 1, 0])
              : buildRestingStrapMapper(panel, a0, a1, bagBackTopZ),
          );
          layerDepth.set(panel.name, 1);
          progressed = true;
          continue;
        }
      }

      // Rule B: Explicit Overlay Declaration (`front_drape over front`)
      const overlayHost = overlaysByPanel.get(panel.name);
      if (overlayHost && frames.has(overlayHost)) {
        const hf = frames.get(overlayHost)!;
        const hp = ir.panels[overlayHost];
        const step = 0.008;
        const dxCenter = (hp.width - panel.width) * 0.5 * 0.001;
        const dyCenter = (hp.height - panel.height) * 0.5 * 0.001;
        const nextOrigin = add3(
          add3(hf.origin, add3(scale3(hf.uAxis, dxCenter), scale3(hf.vAxis, dyCenter))),
          scale3(hf.normal, step),
        );
        const nf = makePlanarFrame(nextOrigin, hf.uAxis, hf.vAxis, hf.normal);
        frames.set(panel.name, nf);
        mappers.set(panel.name, nf.mapper);
        layerDepth.set(panel.name, (layerDepth.get(overlayHost) ?? 0) + 1);
        progressed = true;
        continue;
      }

      // Rule C2: Horizontal Top Zipper Gusset Strip (corner/turned seam at top of front/back wall + zipper seam)
      const hasZipperSeam = incident.some((l) => l.seam.type === 'zipper');
      const topStripAnchor = hasZipperSeam
        ? placedNeighbors.find((n) => {
            const hostFrame = frames.get(n.other);
            const hostPanel = ir.panels[n.other];
            if (!hostFrame || !hostPanel) return false;
            const hostMid = localPathMidpoint(n.otherPath, hostPanel);
            return (
              Math.abs(hostFrame.normal[2]) > 0.7 &&
              hostMid.y > hostPanel.height * 0.75 &&
              n.link.seam.type !== 'zipper'
            );
          })
        : undefined;
      if (topStripAnchor) {
        const hostFrame = frames.get(topStripAnchor.other)!;
        const hostPanel = ir.panels[topStripAnchor.other];
        const myMid = localPathMidpoint(topStripAnchor.myPath, panel);
        const attachAtBottom = myMid.y < panel.height * 0.5;
        const hostIsFront = hostFrame.normal[2] > 0;
        const startZ = hostIsFront ? bagFrontTopZ : bagBackTopZ;
        const inwardZ = hostIsFront ? -1 : 1;
        const topY = bagTopY + 0.002;
        const stripOriginZ = attachAtBottom ? startZ : startZ + inwardZ * panel.height * 0.001;
        const vAxisZ = attachAtBottom ? inwardZ : -inwardZ;
        const nf = makePlanarFrame(
          [-panel.width * 0.0005, topY, stripOriginZ],
          [1, 0, 0],
          [0, 0, vAxisZ],
          [0, 1, 0],
        );
        frames.set(panel.name, nf);
        mappers.set(panel.name, nf.mapper);
        layerDepth.set(panel.name, 1);
        progressed = true;
        continue;
      }

      // Rule C: Top-Hinged Flap (lap seam attached near top edge of an exterior back wall)
      const flapAnchor = placedNeighbors.find((n) => {
        if (isInteriorLikeLayer(panel.layer) || aspect >= 4.5) return false;
        const hostFrame = frames.get(n.other);
        const hostPanel = ir.panels[n.other];
        if (!hostFrame || !hostPanel) return false;
        const hostMid = localPathMidpoint(n.otherPath, hostPanel);
        return (
          n.link.seam.construction === 'lap' &&
          hostMid.y > hostPanel.height * 0.62 &&
          Math.abs(hostFrame.normal[2]) > 0.7
        );
      });
      if (flapAnchor) {
        const hostFrame = frames.get(flapAnchor.other)!;
        const hostPanel = ir.panels[flapAnchor.other];
        const myMid = localPathMidpoint(flapAnchor.myPath, panel);
        const hostMid = localPathMidpoint(flapAnchor.otherPath, hostPanel);
        const hostAnchor3d = hostFrame.mapper(hostMid.x, hostMid.y);
        const attachAtBottom = myMid.y < panel.height * 0.5;
        const flapAttachOffsetMm = attachAtBottom ? myMid.y : panel.height - myMid.y;
        const hostIsBack = hostFrame.normal[2] < 0;
        const startZ = hostIsBack ? bagBackTopZ : bagFrontTopZ;
        const endZ = hostIsBack ? bagFrontTopZ : bagBackTopZ;
        const hingeStartY = Math.min(bagTopY, hostAnchor3d[1]);
        const rollTopY = bagTopY + 0.003;
        // If this flap carries a separate interior facing layer (e.g. `flap_facing`), give extra outer
        // clearance outside the front wall so the facing sits strictly IN FRONT of the bag front wall!
        const hasInnerFacing = incident.some((l) => {
          const otherName = l.panelA === panel.name ? l.panelB : l.panelA;
          const otherPanel = ir.panels[otherName];
          return Boolean(
            otherPanel && otherName !== flapAnchor.other && isInteriorLikeLayer(otherPanel.layer),
          );
        });
        const frontClearanceM = hasInnerFacing ? 0.0095 : 0.006;
        const dirZ = endZ >= startZ ? 1 : -1;
        const backRollZ = startZ - dirZ * 0.0035;
        const frontRollZ = endZ + dirZ * frontClearanceM;
        const depth = Math.max(0.025, Math.abs(frontRollZ - backRollZ));
        const rShoulder = Math.min(0.0085, depth * 0.32);
        // Position shoulder center so the flat top of the flap clears the bag top opening by +3mm
        const shoulderCenterY = Math.max(hingeStartY + 0.004, bagTopY - rShoulder + 0.003);
        const mapper = buildOverTopFlapMapper(
          panel,
          hingeStartY,
          shoulderCenterY,
          startZ,
          endZ,
          attachAtBottom,
          flapAttachOffsetMm,
          frontClearanceM,
        );
        mappers.set(panel.name, mapper);
        // Record exact front-draped planar frame matching buildOverTopFlapMapper's downward front drop
        // so interior facings (e.g. `flap_facing`) align right-side-up with zero seam inversion!
        const topRouteLen = Math.max(0, depth - 2 * rShoulder) + Math.PI * rShoulder;
        const climbLen = Math.max(0, shoulderCenterY - hingeStartY);
        const zFront = frontRollZ;
        const frontDropOriginY = shoulderCenterY + climbLen + topRouteLen + flapAttachOffsetMm * 0.001;
        frames.set(
          panel.name,
          attachAtBottom
            ? makePlanarFrame(
                [-panel.width * 0.0005, frontDropOriginY, zFront],
                [1, 0, 0],
                [0, -1, 0],
                [0, 0, dirZ],
              )
            : makePlanarFrame(
                [-panel.width * 0.0005, frontDropOriginY - panel.height * 0.001, zFront],
                [1, 0, 0],
                [0, 1, 0],
                [0, 0, dirZ],
              ),
        );
        layerDepth.set(panel.name, 1);
        progressed = true;
        continue;
      }

      // Rule D: Pocket U-Gusset (long strip attached to a placed interior pocket/backing via inset_open_perimeter)
      const perimNeighbor = placedNeighbors.find(
        (n) => aspect >= 4.5 && n.otherPath.kind === 'inset_open_perimeter' && frames.has(n.other),
      );
      if (perimNeighbor) {
        const hostFrame = frames.get(perimNeighbor.other)!;
        const hostPanel = ir.panels[perimNeighbor.other];
        const stripW = Math.min(panel.width, panel.height) * 0.001;
        const inwardZ = hostFrame.normal[2] < 0 ? 1 : -1;
        const hostZ = hostFrame.origin[2];
        mappers.set(
          panel.name,
          buildUGussetMapper(
            panel,
            hostPanel,
            perimNeighbor.otherPath,
            hostFrame,
            hostZ + inwardZ * 0.004,
            hostZ + inwardZ * (0.004 + stripW),
          ),
        );
        layerDepth.set(panel.name, (layerDepth.get(perimNeighbor.other) ?? 0) + 1);
        progressed = true;
        continue;
      }

      // Rule E: General Lap / Interior Layer Stacking against first placed planar host
      // Aligns the two panels directly by their connecting seam midpoint so facings & hanging
      // pockets land with ~0mm initial seam offset!
      const hostLink = placedNeighbors.find((n) => frames.has(n.other));
      if (hostLink) {
        const hf = frames.get(hostLink.other)!;
        const hp = ir.panels[hostLink.other];
        const depthIdx = (layerDepth.get(hostLink.other) ?? 0) + 1;
        const sign = isInteriorLikeLayer(panel.layer) ? -1 : 1;
        // Direct lap-sewn facing against a flap or wall stays tight (4.5mm), preventing inner facings
        // from overshooting inward through an underlying bag wall!
        const offsetM =
          hostLink.link.seam.construction === 'lap'
            ? sign * 0.0045
            : sign * (0.006 + (depthIdx - 1) * 0.004);
        const hostMid = localPathMidpoint(hostLink.otherPath, hp);
        const myMid = localPathMidpoint(hostLink.myPath, panel);
        const dxAlign = (hostMid.x - myMid.x) * 0.001;
        const dyAlign = (hostMid.y - myMid.y) * 0.001;
        const nextOrigin = add3(
          add3(hf.origin, add3(scale3(hf.uAxis, dxAlign), scale3(hf.vAxis, dyAlign))),
          scale3(hf.normal, offsetM),
        );
        const nf = makePlanarFrame(nextOrigin, hf.uAxis, hf.vAxis, hf.normal);
        frames.set(panel.name, nf);
        mappers.set(panel.name, nf.mapper);
        layerDepth.set(panel.name, depthIdx);
        progressed = true;
      }
    }

    if (!progressed) break;
  }

  // Place any unlinked orphan panel (e.g. unsewn internal foam pad `laptop_pad` with no explicit seam)
  // cleanly centered between parallel same-part pocket walls, or parallel inside its same-part host
  let orphanIdx = 0;
  for (const panel of panels) {
    if (mappers.has(panel.name)) continue;
    const samePartHosts = panels.filter(
      (other) => other.name !== panel.name && other.part === panel.part && frames.has(other.name),
    );
    if (samePartHosts.length >= 2) {
      const h0 = frames.get(samePartHosts[0].name)!;
      const h1 = frames.get(samePartHosts[1].name)!;
      const p0 = samePartHosts[0];
      const dxCenter = (p0.width - panel.width) * 0.5 * 0.001;
      const dyCenter = (p0.height - panel.height) * 0.5 * 0.001;
      const midOrigin: Vec3 = [
        0.5 * (h0.origin[0] + h1.origin[0]),
        0.5 * (h0.origin[1] + h1.origin[1]),
        0.5 * (h0.origin[2] + h1.origin[2]),
      ];
      const nextOrigin = add3(midOrigin, add3(scale3(h0.uAxis, dxCenter), scale3(h0.vAxis, dyCenter)));
      const nf = makePlanarFrame(nextOrigin, h0.uAxis, h0.vAxis, h0.normal);
      frames.set(panel.name, nf);
      mappers.set(panel.name, nf.mapper);
    } else if (samePartHosts.length === 1) {
      const samePartHost = samePartHosts[0];
      const hf = frames.get(samePartHost.name)!;
      const dxCenter = (samePartHost.width - panel.width) * 0.5 * 0.001;
      const dyCenter = (samePartHost.height - panel.height) * 0.5 * 0.001;
      const nextOrigin = add3(
        add3(hf.origin, add3(scale3(hf.uAxis, dxCenter), scale3(hf.vAxis, dyCenter))),
        scale3(hf.normal, -0.006),
      );
      const nf = makePlanarFrame(nextOrigin, hf.uAxis, hf.vAxis, hf.normal);
      frames.set(panel.name, nf);
      mappers.set(panel.name, nf.mapper);
    } else {
      const offsetX = 0.28 + orphanIdx * 0.14;
      orphanIdx += 1;
      const nf = makePlanarFrame([offsetX, 0.008, 0], [1, 0, 0], [0, 0, -1], [0, 1, 0]);
      frames.set(panel.name, nf);
      mappers.set(panel.name, nf.mapper);
    }
  }

  const meshByPanel = new Map<string, PanelMesh3D>();
  for (const panel of panels) {
    if (!panel.surfaceAttachment) {
      meshByPanel.set(
        panel.name,
        buildPanelMeshFromMapper(panel, simMeshes?.[panel.name] ?? null, mappers.get(panel.name)!),
      );
    }
  }
  const attachedPanels = panels.filter((p) => Boolean(p.surfaceAttachment));
  let attGuard = attachedPanels.length + 2;
  while (attachedPanels.some((p) => !meshByPanel.has(p.name)) && attGuard-- > 0) {
    let progressed = false;
    for (const panel of attachedPanels) {
      if (meshByPanel.has(panel.name)) continue;
      const hostName = panel.surfaceAttachment!.hostPanel;
      const hostMesh = meshByPanel.get(hostName);
      if (!hostMesh) continue;
      const hostFrame = frames.get(hostName);
      const hintNormal: Vec3 = hostFrame ? hostFrame.normal : [0, 0, 1];
      meshByPanel.set(
        panel.name,
        buildSurfaceAttachedPanelMesh(
          panel,
          hostMesh,
          simMeshes?.[panel.name] ?? null,
          () => hintNormal,
        ),
      );
      progressed = true;
    }
    if (!progressed) break;
  }
  const meshes = panels.map(
    (panel) =>
      meshByPanel.get(panel.name) ??
      buildPanelMeshFromMapper(panel, simMeshes?.[panel.name] ?? null, mappers.get(panel.name)!),
  );

  // In `hang` posture, lift the entire bag + strap cleanly above the studio tabletop (28 mm)
  // so gravity hangs freely from the shoulder strap without snagging/tripping on the floor!
  if (strapPosture === 'hang' && detectBagStraps(ir).length > 0) {
    for (const pm of meshes) {
      for (let i = 1; i < pm.positions.length; i += 3) {
        pm.positions[i] += HANG_SUSPENSION_LIFT_M;
      }
      pm.center = {
        x: pm.center.x,
        y: pm.center.y + HANG_SUSPENSION_LIFT_M,
        z: pm.center.z,
      };
    }
  }

  return meshes;
}
