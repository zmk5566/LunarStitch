import { Context, Service } from '@deepseek-ai/cordis';
import {
  boundsOfPointSets,
  hashCanonicalJson,
  type LunarIr,
  type Point2D,
} from '@lunarstitch/core';
import { VirtualComputedMount } from '@lunarstitch/vfs';
import { importDxfToLunar, type DxfImportOptions, type DxfImportSummary } from './dxf-importer.ts';
import {
  createFabricationBundle,
  exportLayeredDxf,
  exportLayeredSvg,
  type FabricationBundle,
} from './exporters.ts';
import { exportTiledPdf, type TiledPdfExportOptions, type TiledPdfResult } from './pdf-exporter.ts';
import type { ScopeOptions } from './scope.ts';

export interface FabricationManifestPanelEntry {
  panelName: string;
  material: string;
  seamAllowanceMm: number;
  nominalMm: { width: number; height: number };
  sewMm: { width: number; height: number };
  cutMm: { width: number; height: number };
  areaMm2: number;
}

export interface FabricationManifestClosureEntry {
  name: string;
  kind: string;
  panelA: string;
  panelB: string;
  diameterMm: number;
  prongSpacingMm: number;
  slitLengthMm: number;
  angleRad: number;
}

export interface FabricationManifestSeamEntry {
  name: string;
  type: string;
  withinTolerance: boolean;
  holeCount: number;
  holesOutsideCutCount: number;
  holesOnOpenMouthCount: number;
  pathLengthAMm: number | null;
  pathLengthBMm: number | null;
}

export interface FabricationManifest {
  schemaVersion: 'lunarstitch.fabrication-manifest/1';
  projectName: string;
  isCandidate?: boolean;
  dependencyState: {
    vfsRevision: string;
    sourceHash: string | null;
    liveSourceHash: string | null;
    sourceSynced: boolean;
    draftStateVersion: number;
    hasDraftOverrides: boolean;
    projectorStateVersion: number;
    activeDomains: string[];
  };
  panels: FabricationManifestPanelEntry[];
  closures: FabricationManifestClosureEntry[];
  seams: FabricationManifestSeamEntry[];
  projector: {
    available: boolean;
    physicallyCalibrated: boolean;
    homographyValid: boolean;
    calibratedAt: number | null;
    matWidthMm: number | null;
    matHeightMm: number | null;
    focusedPanel: string | null;
    panXMm: number;
    panYMm: number;
    infeasiblePanels: string[];
    outOfBoundsPanels: string[];
    overlappingPiecePairs: Array<{ panelA: string; panelB: string }>;
    overlappingScarPairs: Array<{ panelName: string; scarId: string }>;
  };
  readyForCut: boolean;
  blockers: string[];
}

export interface FabricationManifestDiff {
  readyForCutBefore: boolean;
  readyForCutAfter: boolean;
  newBlockers: string[];
  resolvedBlockers: string[];
  panelCutDeltas: Array<{
    panelName: string;
    beforeCutMm: { width: number; height: number } | null;
    afterCutMm: { width: number; height: number } | null;
  }>;
  seamChanges: Array<{
    seamName: string;
    toleranceBefore: boolean | null;
    toleranceAfter: boolean | null;
    holeCountBefore: number | null;
    holeCountAfter: number | null;
  }>;
}

function pointInPolygon(pt: Point2D, poly: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distancePointToPolyline(pt: Point2D, poly: Point2D[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length - 1; i += 1) {
    const a = poly[i];
    const b = poly[i + 1];
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const lenSq = abx * abx + aby * aby;
    const t = lenSq > 1e-9 ? Math.max(0, Math.min(1, ((pt.x - a.x) * abx + (pt.y - a.y) * aby) / lenSq)) : 0;
    const d = Math.hypot(pt.x - (a.x + abx * t), pt.y - (a.y + aby * t));
    if (d < best) best = d;
  }
  return best;
}

function obbOverlapsCircle(
  widthMm: number,
  heightMm: number,
  cx: number,
  cy: number,
  rotDeg: number,
  sx: number,
  sy: number,
  radiusMm: number,
): boolean {
  const rad = (rotDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = sx - cx;
  const dy = sy - cy;
  const lx = dx * cos + dy * sin;
  const ly = -dx * sin + dy * cos;
  const qx = Math.max(0, Math.abs(lx) - widthMm * 0.5);
  const qy = Math.max(0, Math.abs(ly) - heightMm * 0.5);
  return Math.hypot(qx, qy) < radiusMm;
}

/** Exact 2D Separating Axis Theorem (SAT) overlap test between two oriented rectangles. */
function obbOverlapsObb(
  a: { cx: number; cy: number; w: number; h: number; rotDeg: number },
  b: { cx: number; cy: number; w: number; h: number; rotDeg: number },
  eps = 0.25,
): boolean {
  const corners = (r: { cx: number; cy: number; w: number; h: number; rotDeg: number }) => {
    const rad = (r.rotDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const hw = Math.max(0, r.w * 0.5 - eps);
    const hh = Math.max(0, r.h * 0.5 - eps);
    return {
      axes: [
        { x: cos, y: sin },
        { x: -sin, y: cos },
      ],
      pts: [
        { x: r.cx - hw * cos + hh * sin, y: r.cy - hw * sin - hh * cos },
        { x: r.cx + hw * cos + hh * sin, y: r.cy + hw * sin - hh * cos },
        { x: r.cx + hw * cos - hh * sin, y: r.cy + hw * sin + hh * cos },
        { x: r.cx - hw * cos - hh * sin, y: r.cy - hw * sin + hh * cos },
      ],
    };
  };
  const ca = corners(a);
  const cb = corners(b);
  for (const axis of [...ca.axes, ...cb.axes]) {
    let minA = Infinity;
    let maxA = -Infinity;
    for (const p of ca.pts) {
      const proj = p.x * axis.x + p.y * axis.y;
      if (proj < minA) minA = proj;
      if (proj > maxA) maxA = proj;
    }
    let minB = Infinity;
    let maxB = -Infinity;
    for (const p of cb.pts) {
      const proj = p.x * axis.x + p.y * axis.y;
      if (proj < minB) minB = proj;
      if (proj > maxB) maxB = proj;
    }
    if (maxA <= minB || maxB <= minA) return false;
  }
  return true;
}

/** Exact closed-form test for whether a pieceW x pieceH rectangle fits in matW x matH at ANY angle. */
function canRectFitInMat(pieceW: number, pieceH: number, matW: number, matH: number): boolean {
  const a = Math.max(pieceW, pieceH);
  const b = Math.min(pieceW, pieceH);
  const W = Math.max(matW, matH);
  const H = Math.min(matW, matH);
  if (a <= W + 1e-6 && b <= H + 1e-6) return true;
  if (b > H + 1e-6) return false;
  if (a > Math.hypot(W, H) + 1e-6) return false;
  const lhs = Math.pow((W + H) / (a + b), 2) + Math.pow((W - H) / Math.max(1e-6, a - b), 2);
  return lhs >= 2 - 1e-6;
}

export function buildFabricationManifest(
  ctx: Context,
  ir: LunarIr,
  options: { candidateSourceHash?: string; isCandidate?: boolean } = {},
): FabricationManifest {
  const vfs = ctx.get('vfs');
  const lunar = ctx.get('lunar');
  const vfsRevision = vfs?.revision ?? 'rev-0';
  const lastCompile = lunar?.getLastCompileResult() ?? null;
  const activeSourcePath = lunar?.getActiveSourcePath() || '/src/project.lunar';
  const cachedLiveSource = vfs?.getCachedText(activeSourcePath) ?? null;
  const liveSourceHash = cachedLiveSource !== null ? hashCanonicalJson(cachedLiveSource) : null;
  const compiledSourceHash = options.candidateSourceHash ?? lastCompile?.sourceHash ?? null;
  const sourceSynced =
    options.isCandidate === true
      ? true
      : liveSourceHash === null || compiledSourceHash === null
        ? true
        : liveSourceHash === compiledSourceHash;

  const caps = lunar?.listCapabilities() ?? {
    customBlocks: [],
    exportContributors: [],
    compilers: [],
  };
  const activeDomains = Array.from(
    new Set([
      ...caps.customBlocks.map((b) => b.domain),
      ...caps.exportContributors.map((c) => c.domain),
      ...caps.compilers,
    ]),
  ).sort();

  const patternEditor = (ctx as unknown as {
    get: (k: string) =>
      | { getStateVersion?: () => number; hasOverrides?: () => boolean }
      | undefined;
  }).get('patternEditor');
  const projector = (ctx as unknown as {
    get: (k: string) =>
      | {
          getStateVersion?: () => number;
          getCalibration?: () => {
            matWidthMm: number;
            matHeightMm: number;
            calibratedAt: number | null;
            calibratedViewport: { width: number; height: number } | null;
          };
          evaluateForViewport?: (
            w: number,
            h: number,
          ) => { quality: { valid: boolean } };
          getNestState?: () => {
            focusedPanel?: string | null;
            panXMm?: number;
            panYMm?: number;
            pieces: Record<
              string,
              { xMm: number; yMm: number; rotationDeg: number; hidden: boolean }
            >;
            scars: Array<{ id: string; xMm: number; yMm: number; radiusMm: number }>;
          };
        }
      | undefined;
  }).get('projector');

  const panels: FabricationManifestPanelEntry[] = [];
  const cutSizeByPanel = new Map<string, { width: number; height: number }>();

  for (const [panelName, p] of Object.entries(ir.panels)) {
    const cutBounds = p.outline.length > 0 ? boundsOfPointSets([p.outline]) : null;
    const sewPts = p.sewOutline && p.sewOutline.length > 0 ? p.sewOutline : p.outline;
    const sewBounds = sewPts.length > 0 ? boundsOfPointSets([sewPts]) : null;
    const cutW = cutBounds ? Number((cutBounds.maxX - cutBounds.minX).toFixed(4)) : Number(p.width.toFixed(4));
    const cutH = cutBounds ? Number((cutBounds.maxY - cutBounds.minY).toFixed(4)) : Number(p.height.toFixed(4));
    const sewW = sewBounds ? Number((sewBounds.maxX - sewBounds.minX).toFixed(4)) : Number(p.width.toFixed(4));
    const sewH = sewBounds ? Number((sewBounds.maxY - sewBounds.minY).toFixed(4)) : Number(p.height.toFixed(4));
    cutSizeByPanel.set(panelName, { width: cutW, height: cutH });
    panels.push({
      panelName,
      material: p.material,
      seamAllowanceMm: p.seamAllowanceMm ?? 0,
      nominalMm: { width: Number(p.width.toFixed(4)), height: Number(p.height.toFixed(4)) },
      sewMm: { width: sewW, height: sewH },
      cutMm: { width: cutW, height: cutH },
      areaMm2: Number(p.area.toFixed(2)),
    });
  }

  const closures: FabricationManifestClosureEntry[] = Object.values(ir.closures ?? {}).map((cl) => ({
    name: cl.name,
    kind: cl.kind,
    panelA: cl.panelA,
    panelB: cl.panelB,
    diameterMm: cl.diameterMm,
    prongSpacingMm: cl.prongSpacingMm,
    slitLengthMm: 3.2,
    angleRad: cl.angleRad,
  }));

  const blockers: string[] = [];
  if (!sourceSynced) {
    blockers.push('source:uncompiled_mismatch');
  }

  const seams: FabricationManifestSeamEntry[] = [];
  for (const seam of Object.values(ir.seams)) {
    const plan = seam.plan as {
      totalHoleCount?: number;
      countPerPanel?: number;
      pathLengthA?: number;
      pathLengthB?: number;
      holesA?: Array<{ x: number; y: number; panel: string; path?: string }>;
      holesB?: Array<{ x: number; y: number; panel: string; path?: string }>;
    };
    const allHoles = [...(plan?.holesA ?? []), ...(plan?.holesB ?? [])];
    let holesOutsideCutCount = 0;
    let holesOnOpenMouthCount = 0;
    for (const h of allHoles) {
      const panel = ir.panels[h.panel];
      if (panel && panel.outline.length >= 3 && !pointInPolygon(h, panel.outline)) {
        holesOutsideCutCount += 1;
      }
      // Guard against stitch holes bridging across an open mouth of an `inset_open_perimeter` path
      const srcPath = h.path ? ir.paths[h.path] : undefined;
      if (srcPath?.kind === 'inset_open_perimeter' && srcPath.inset && panel?.namedEdges) {
        const openSide = String(srcPath.metadata?.openSide ?? 'max_y');
        const openEdgePts = panel.namedEdges[openSide === 'min_y' ? 'bottom' : 'top'];
        if (openEdgePts && openEdgePts.length >= 2) {
          // A legitimate open-mouth endpoint starts ~inset from the mouth; holes running ALONG the mouth sit ~inset
          // away from the open edge across its interior span (strictly away from both left/right side edges).
          const dMouth = distancePointToPolyline(h, openEdgePts);
          const leftEdge = panel.namedEdges.left;
          const rightEdge = panel.namedEdges.right;
          const dLeft = leftEdge && leftEdge.length >= 2 ? distancePointToPolyline(h, leftEdge) : Infinity;
          const dRight = rightEdge && rightEdge.length >= 2 ? distancePointToPolyline(h, rightEdge) : Infinity;
          const minSideDist = Math.min(dLeft, dRight);
          if (dMouth <= srcPath.inset * 1.35 && minSideDist > srcPath.inset * 1.8) {
            holesOnOpenMouthCount += 1;
          }
        }
      }
    }
    if (!seam.withinTolerance) {
      blockers.push(`seam:${seam.name}:out_of_tolerance`);
    }
    if (holesOutsideCutCount > 0) {
      blockers.push(`seam:${seam.name}:holes_outside_cut(${holesOutsideCutCount})`);
    }
    if (holesOnOpenMouthCount > 0) {
      blockers.push(`seam:${seam.name}:holes_on_open_mouth(${holesOnOpenMouthCount})`);
    }
    seams.push({
      name: seam.name,
      type: seam.type,
      withinTolerance: seam.withinTolerance,
      holeCount: typeof plan?.totalHoleCount === 'number' ? plan.totalHoleCount : allHoles.length,
      holesOutsideCutCount,
      holesOnOpenMouthCount,
      pathLengthAMm: typeof plan?.pathLengthA === 'number' ? Number(plan.pathLengthA.toFixed(3)) : null,
      pathLengthBMm: typeof plan?.pathLengthB === 'number' ? Number(plan.pathLengthB.toFixed(3)) : null,
    });
  }

  let projInfo: FabricationManifest['projector'] = {
    available: false,
    physicallyCalibrated: false,
    homographyValid: false,
    calibratedAt: null,
    matWidthMm: null,
    matHeightMm: null,
    focusedPanel: null,
    panXMm: 0,
    panYMm: 0,
    infeasiblePanels: [],
    outOfBoundsPanels: [],
    overlappingPiecePairs: [],
    overlappingScarPairs: [],
  };

  if (projector?.getCalibration && projector?.getNestState) {
    const cal = projector.getCalibration();
    const nest = projector.getNestState();
    const refVp = cal.calibratedViewport ?? { width: 1920, height: 1080 };
    const homographyValid = projector.evaluateForViewport
      ? projector.evaluateForViewport(refVp.width, refVp.height).quality.valid
      : true;
    const focusedPanel = nest.focusedPanel ?? null;
    const panXMm = nest.panXMm ?? 0;
    const panYMm = nest.panYMm ?? 0;

    const infeasiblePanels: string[] = [];
    const outOfBoundsPanels: string[] = [];
    const overlappingPiecePairs: Array<{ panelA: string; panelB: string }> = [];
    const overlappingScarPairs: Array<{ panelName: string; scarId: string }> = [];

    const visibleBoxes: Array<{
      panelName: string;
      cx: number;
      cy: number;
      w: number;
      h: number;
      rotDeg: number;
    }> = [];

    for (const [panelName, cutSize] of cutSizeByPanel.entries()) {
      if (!canRectFitInMat(cutSize.width, cutSize.height, cal.matWidthMm, cal.matHeightMm)) {
        infeasiblePanels.push(panelName);
      }
      const basePl = nest.pieces[panelName];
      if (focusedPanel) {
        if (panelName !== focusedPanel) continue;
      } else if (!basePl || basePl.hidden) {
        continue;
      }
      // Compute actual rendered placement matching ProjectorStage.tsx (Solo focus + Pan offset!)
      const cx = focusedPanel
        ? cal.matWidthMm * 0.5 + panXMm
        : (basePl?.xMm ?? cal.matWidthMm * 0.5) + panXMm;
      const cy = focusedPanel
        ? cal.matHeightMm * 0.5 + panYMm
        : (basePl?.yMm ?? cal.matHeightMm * 0.5) + panYMm;
      const rotDeg = basePl?.rotationDeg ?? 0;

      visibleBoxes.push({
        panelName,
        cx,
        cy,
        w: cutSize.width,
        h: cutSize.height,
        rotDeg,
      });

      const rad = (rotDeg * Math.PI) / 180;
      const hw = (cutSize.width * Math.abs(Math.cos(rad)) + cutSize.height * Math.abs(Math.sin(rad))) * 0.5;
      const hh = (cutSize.width * Math.abs(Math.sin(rad)) + cutSize.height * Math.abs(Math.cos(rad))) * 0.5;
      if (
        cx - hw < -0.5 ||
        cx + hw > cal.matWidthMm + 0.5 ||
        cy - hh < -0.5 ||
        cy + hh > cal.matHeightMm + 0.5
      ) {
        outOfBoundsPanels.push(panelName);
      }
      for (const sc of nest.scars) {
        if (obbOverlapsCircle(cutSize.width, cutSize.height, cx, cy, rotDeg, sc.xMm, sc.yMm, sc.radiusMm)) {
          overlappingScarPairs.push({ panelName, scarId: sc.id });
        }
      }
    }

    // Check pairwise piece-to-piece OBB overlap on the cutting mat
    for (let i = 0; i < visibleBoxes.length; i += 1) {
      for (let j = i + 1; j < visibleBoxes.length; j += 1) {
        if (obbOverlapsObb(visibleBoxes[i], visibleBoxes[j])) {
          overlappingPiecePairs.push({
            panelA: visibleBoxes[i].panelName,
            panelB: visibleBoxes[j].panelName,
          });
        }
      }
    }

    const physicallyCalibrated = typeof cal.calibratedAt === 'number' && cal.calibratedAt > 0;
    if (!physicallyCalibrated) {
      blockers.push('projector:uncalibrated');
    }
    if (!homographyValid) {
      blockers.push('projector:invalid_homography');
    }
    for (const name of infeasiblePanels) {
      blockers.push(`projector:infeasible:${name}`);
    }
    for (const name of outOfBoundsPanels) {
      blockers.push(`projector:out_of_bounds:${name}`);
    }
    for (const pair of overlappingPiecePairs) {
      blockers.push(`projector:piece_overlap:${pair.panelA}:${pair.panelB}`);
    }
    for (const pair of overlappingScarPairs) {
      blockers.push(`projector:scar_overlap:${pair.panelName}:${pair.scarId}`);
    }

    projInfo = {
      available: true,
      physicallyCalibrated,
      homographyValid,
      calibratedAt: cal.calibratedAt,
      matWidthMm: cal.matWidthMm,
      matHeightMm: cal.matHeightMm,
      focusedPanel,
      panXMm,
      panYMm,
      infeasiblePanels,
      outOfBoundsPanels,
      overlappingPiecePairs,
      overlappingScarPairs,
    };
  }

  return {
    schemaVersion: 'lunarstitch.fabrication-manifest/1',
    projectName: ir.project.name,
    ...(options.isCandidate ? { isCandidate: true } : {}),
    dependencyState: {
      vfsRevision,
      sourceHash: compiledSourceHash,
      liveSourceHash,
      sourceSynced,
      draftStateVersion: patternEditor?.getStateVersion?.() ?? 0,
      hasDraftOverrides: patternEditor?.hasOverrides?.() ?? false,
      projectorStateVersion: projector?.getStateVersion?.() ?? 0,
      activeDomains,
    },
    panels,
    closures,
    seams,
    projector: projInfo,
    readyForCut: blockers.length === 0,
    blockers,
  };
}

export function buildCandidateFabricationManifest(
  ctx: Context,
  candidateIr: LunarIr,
  candidateSourceHash: string,
): FabricationManifest {
  return buildFabricationManifest(ctx, candidateIr, {
    candidateSourceHash,
    isCandidate: true,
  });
}

export function compareFabricationManifests(
  before: FabricationManifest,
  after: FabricationManifest,
): FabricationManifestDiff {
  const beforeBlockers = new Set(before.blockers);
  const afterBlockers = new Set(after.blockers);
  const newBlockers = after.blockers.filter((b) => !beforeBlockers.has(b));
  const resolvedBlockers = before.blockers.filter((b) => !afterBlockers.has(b));

  const beforePanels = new Map(before.panels.map((p) => [p.panelName, p]));
  const afterPanels = new Map(after.panels.map((p) => [p.panelName, p]));
  const allPanelNames = Array.from(new Set([...beforePanels.keys(), ...afterPanels.keys()])).sort();
  const panelCutDeltas: FabricationManifestDiff['panelCutDeltas'] = [];
  for (const name of allPanelNames) {
    const bp = beforePanels.get(name) ?? null;
    const ap = afterPanels.get(name) ?? null;
    if (
      !bp ||
      !ap ||
      Math.abs(bp.cutMm.width - ap.cutMm.width) > 0.01 ||
      Math.abs(bp.cutMm.height - ap.cutMm.height) > 0.01
    ) {
      panelCutDeltas.push({
        panelName: name,
        beforeCutMm: bp ? bp.cutMm : null,
        afterCutMm: ap ? ap.cutMm : null,
      });
    }
  }

  const beforeSeams = new Map(before.seams.map((s) => [s.name, s]));
  const afterSeams = new Map(after.seams.map((s) => [s.name, s]));
  const allSeamNames = Array.from(new Set([...beforeSeams.keys(), ...afterSeams.keys()])).sort();
  const seamChanges: FabricationManifestDiff['seamChanges'] = [];
  for (const name of allSeamNames) {
    const bs = beforeSeams.get(name) ?? null;
    const as = afterSeams.get(name) ?? null;
    if (
      !bs ||
      !as ||
      bs.withinTolerance !== as.withinTolerance ||
      bs.holeCount !== as.holeCount
    ) {
      seamChanges.push({
        seamName: name,
        toleranceBefore: bs ? bs.withinTolerance : null,
        toleranceAfter: as ? as.withinTolerance : null,
        holeCountBefore: bs ? bs.holeCount : null,
        holeCountAfter: as ? as.holeCount : null,
      });
    }
  }

  return {
    readyForCutBefore: before.readyForCut,
    readyForCutAfter: after.readyForCut,
    newBlockers,
    resolvedBlockers,
    panelCutDeltas,
    seamChanges,
  };
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    fabrication: FabricationService;
  }
}

export class FabricationService extends Service {
  static inject = ['vfs', 'lunar'];

  constructor(ctx: Context) {
    super(ctx, 'fabrication');

    // Mount `/out` as a reactive read-only virtual fabrication directory.
    ctx.vfs.mount(
      '/out',
      new VirtualComputedMount(() => {
        const ir = ctx.lunar.getActiveIr();
        if (!ir) {
          return {
            'README.txt': 'No compiled LunarStitch project is active. Write /src/project.lunar to generate outputs.\n',
          };
        }
        if (Object.keys(ir.panels).length === 0) {
          return {
            'README.txt': 'Blank project: no pattern panels authored yet.\n',
            'project.svg':
              '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 400" width="600mm" height="400mm" data-bounds-max-y="390" data-margin="10"></svg>\n',
            'bom.json': JSON.stringify(ir.bom, null, 2) + '\n',
            'fabrication-manifest.json': JSON.stringify(buildFabricationManifest(ctx, ir), null, 2) + '\n',
          };
        }
        const contributors = ctx.lunar.listExportLayers();
        const files: Record<string, string | Uint8Array> = {
          'project.svg': exportLayeredSvg(ir, contributors),
          'project.dxf': exportLayeredDxf(ir, contributors),
          'project-a4.pdf': exportTiledPdf(ir, contributors, { paper: 'a4' }).bytes,
          'project-a0.pdf': exportTiledPdf(ir, contributors, { paper: 'a0' }).bytes,
          'bom.json': JSON.stringify(ir.bom, null, 2) + '\n',
          'fabrication-manifest.json': JSON.stringify(buildFabricationManifest(ctx, ir), null, 2) + '\n',
        };
        const bundle = createFabricationBundle(ir, contributors);
        for (const [relPath, content] of Object.entries(bundle.files)) {
          files[`fabrication/${relPath}`] = content;
        }
        return files;
      }),
      ctx,
    );
  }

  getManifest(): FabricationManifest | null {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) return null;
    return buildFabricationManifest(this.ctx, ir);
  }

  exportSvg(options?: ScopeOptions & { margin?: number }): string {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) throw new Error('No compiled IR available for SVG export');
    if (
      Object.keys(ir.panels).length === 0 &&
      !options?.material &&
      !options?.partNames &&
      !options?.panelNames
    ) {
      return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 400" width="600mm" height="400mm" data-bounds-max-y="390" data-margin="10"></svg>\n';
    }
    return exportLayeredSvg(ir, this.ctx.lunar.listExportLayers(), options);
  }

  exportDxf(options?: ScopeOptions): string {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) throw new Error('No compiled IR available for DXF export');
    return exportLayeredDxf(ir, this.ctx.lunar.listExportLayers(), options);
  }

  exportPdf(options?: TiledPdfExportOptions): TiledPdfResult {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) throw new Error('No compiled IR available for PDF export');
    return exportTiledPdf(ir, this.ctx.lunar.listExportLayers(), options);
  }

  importDxf(dxfText: string, options?: DxfImportOptions): DxfImportSummary {
    return importDxfToLunar(dxfText, options);
  }

  createBundle(options?: { margin?: number; coordinateMode?: 'preserve' | 'local' }): FabricationBundle {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) throw new Error('No compiled IR available for fabrication bundle');
    return createFabricationBundle(ir, this.ctx.lunar.listExportLayers(), options);
  }
}

export const name = 'lunarstitch-fabrication';
export const inject = ['vfs', 'lunar'] as const;

export function apply(ctx: Context): void {
  new FabricationService(ctx);
}

export * from './scope.ts';
export * from './exporters.ts';
export * from './pdf-exporter.ts';
export * from './dxf-importer.ts';
