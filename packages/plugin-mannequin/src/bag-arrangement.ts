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

/**
 * Computes an isometric parabolic arch over chord `A -> B` whose 3D arc length
 * equals `targetLengthM` (so straps drape naturally with ~1.00x rest length).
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

  // Binary search arch apex height H so parabolic arc length matches strapLenM
  const evalArchLen = (H: number): number => {
    const N = 48;
    let total = 0;
    let prev = anchorA;
    for (let i = 1; i <= N; i += 1) {
      const t = i / N;
      const h = 4 * t * (1 - t) * H;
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
    for (let iter = 0; iter < 18; iter += 1) {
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
    const h = 4 * t * (1 - t) * H;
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

/**
 * Builds an isometric curved flap mapper that starts attached along a wall's top
 * edge, rolls smoothly over the bag's top opening (depth `topDepthM`), and drapes
 * down the front face with exact preserved arc length.
 */
function buildOverTopFlapMapper(
  panel: CompiledPanel,
  hingeTopY: number,
  backTopZ: number,
  frontTopZ: number,
  attachAtBottomOfFlap: boolean,
): PanelPointMapper {
  const depth = Math.max(0.025, Math.abs(frontTopZ - backTopZ) + 0.012);
  const radius = depth / 2;
  const arcLen = Math.PI * radius; // smooth 180-deg semi-cylindrical roll over top opening
  const zMid = (backTopZ + frontTopZ) * 0.5;
  const dirZ = frontTopZ >= backTopZ ? 1 : -1;
  const halfW = panel.width * 0.5 * 0.001;

  return (lxMm: number, lyMm: number): Vec3 => {
    const wx = lxMm * 0.001 - halfW;
    // Distance along flap measured from its attachment hinge edge
    const s = (attachAtBottomOfFlap ? lyMm : panel.height - lyMm) * 0.001;
    if (s <= arcLen) {
      const theta = (s / Math.max(1e-6, arcLen)) * Math.PI; // 0 at back -> PI at front
      const wy = hingeTopY + radius * Math.sin(theta);
      const wz = zMid - dirZ * radius * Math.cos(theta);
      return [wx, wy, wz];
    }
    const drop = s - arcLen;
    return [wx, hingeTopY - drop, zMid + dirZ * radius];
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
): PanelMesh3D[] | null {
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
  let bagTopY = 0.2;
  let bagFrontTopZ = 0.04;
  let bagBackTopZ = -0.04;

  if (basePanel) {
    // 1. Place base panel flat on tabletop (y = 0.002m), +u = +X, +v = -Z (so local y=0 -> front +Z)
    const baseHalfW = basePanel.width * 0.0005;
    const baseHalfD = basePanel.height * 0.0005;
    const baseFrame = makePlanarFrame(
      [-baseHalfW, 0.002, baseHalfD],
      [1, 0, 0],
      [0, 0, -1],
      [0, 1, 0],
    );
    frames.set(basePanel.name, baseFrame);
    mappers.set(basePanel.name, baseFrame.mapper);

    // 2. Inspect wall links attached to basePanel & detect trapezoid taper tilt angle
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
      if (!wallPanel || frames.has(wallName)) continue;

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

    // Derive front/back inward tilt angle directly from left/right trapezoid topWidth vs bottom width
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
        }
      }
    }

    const cosT = Math.cos(frontBackTiltRad);
    const sinT = Math.sin(frontBackTiltRad);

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
        // Left side spans from front (+baseHalfD) to back (-baseHalfD)
        frame = makePlanarFrame(
          [-(baseHalfW + wallGapM), 0.002 + wallGapM, baseHalfD],
          [0, 0, -1],
          [0, 1, 0],
          [-1, 0, 0],
        );
      } else {
        // Right side spans from front (+baseHalfD) to back (-baseHalfD)
        frame = makePlanarFrame(
          [baseHalfW + wallGapM, 0.002 + wallGapM, baseHalfD],
          [0, 0, -1],
          [0, 1, 0],
          [1, 0, 0],
        );
      }
      frames.set(p.name, frame);
      mappers.set(p.name, frame.mapper);
    }

    if (wallEntries.every((w) => w.side !== 'front')) bagFrontTopZ = topHalfD;
    if (wallEntries.every((w) => w.side !== 'back')) bagBackTopZ = -topHalfD;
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

    const gussetDepthM = Math.min(uGussetPanel.width, uGussetPanel.height) * 0.001;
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
        const distinctAnchors: Vec3[] = [];
        const seenPanels = new Set<string>();
        for (const n of placedNeighbors) {
          if (seenPanels.has(n.other) && distinctAnchors.length < 2) {
            // Allow same panel if left/right ends differ significantly in X
            const otherPanel = ir.panels[n.other];
            const mid = localPathMidpoint(n.otherPath, otherPanel);
            const pt3 = mappers.get(n.other)!(mid.x, mid.y);
            if (
              distinctAnchors.every(
                (a) => Math.hypot(pt3[0] - a[0], pt3[1] - a[1], pt3[2] - a[2]) > 0.06,
              )
            ) {
              distinctAnchors.push(pt3);
            }
            continue;
          }
          seenPanels.add(n.other);
          const otherPanel = ir.panels[n.other];
          const mid = localPathMidpoint(n.otherPath, otherPanel);
          distinctAnchors.push(mappers.get(n.other)!(mid.x, mid.y));
        }

        if (distinctAnchors.length >= 2) {
          // Order left-to-right for clean arching
          const [a0, a1] =
            distinctAnchors[0][0] <= distinctAnchors[1][0]
              ? [distinctAnchors[0], distinctAnchors[1]]
              : [distinctAnchors[1], distinctAnchors[0]];
          mappers.set(panel.name, buildIsometricArchMapper(panel, a0, a1, [0, 1, 0]));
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
        const myMid = localPathMidpoint(flapAnchor.myPath, panel);
        const attachAtBottom = myMid.y < panel.height * 0.5;
        const hostIsBack = hostFrame.normal[2] < 0;
        const startZ = hostIsBack ? bagBackTopZ : bagFrontTopZ;
        const endZ = hostIsBack ? bagFrontTopZ : bagBackTopZ;
        const mapper = buildOverTopFlapMapper(panel, bagTopY + 0.003, startZ, endZ, attachAtBottom);
        mappers.set(panel.name, mapper);
        // Also record approximate front-draped frame so flap_facing can layer cleanly beneath it
        const depth = Math.abs(endZ - startZ) + 0.012;
        const zFront = (startZ + endZ) * 0.5 + (endZ >= startZ ? depth * 0.5 : -depth * 0.5);
        frames.set(
          panel.name,
          makePlanarFrame(
            [-panel.width * 0.0005, bagTopY - panel.height * 0.0007, zFront],
            [1, 0, 0],
            [0, 1, 0],
            [0, 0, endZ >= startZ ? 1 : -1],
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
      const hostLink = placedNeighbors.find((n) => frames.has(n.other));
      if (hostLink) {
        const hf = frames.get(hostLink.other)!;
        const hp = ir.panels[hostLink.other];
        const depthIdx = (layerDepth.get(hostLink.other) ?? 0) + 1;
        const sign = isInteriorLikeLayer(panel.layer) ? -1 : 1;
        const offsetM = sign * (0.008 + (depthIdx - 1) * 0.006);
        const dxCenter = (hp.width - panel.width) * 0.5 * 0.001;
        const dyCenter = (hp.height - panel.height) * 0.5 * 0.001;
        const nextOrigin = add3(
          add3(hf.origin, add3(scale3(hf.uAxis, dxCenter), scale3(hf.vAxis, dyCenter))),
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
  // cleanly parallel inside the nearest same-part or back panel, or gently beside the bag on table
  let orphanIdx = 0;
  for (const panel of panels) {
    if (mappers.has(panel.name)) continue;
    const samePartHost = panels.find(
      (other) => other.name !== panel.name && other.part === panel.part && frames.has(other.name),
    );
    if (samePartHost) {
      const hf = frames.get(samePartHost.name)!;
      const dxCenter = (samePartHost.width - panel.width) * 0.5 * 0.001;
      const dyCenter = (samePartHost.height - panel.height) * 0.5 * 0.001;
      const nextOrigin = add3(
        add3(hf.origin, add3(scale3(hf.uAxis, dxCenter), scale3(hf.vAxis, dyCenter))),
        scale3(hf.normal, -0.012),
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

  return panels.map((panel) =>
    buildPanelMeshFromMapper(panel, simMeshes?.[panel.name] ?? null, mappers.get(panel.name)!),
  );
}
