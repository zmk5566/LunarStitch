import {
  boundsOfPointSets,
  dedupeAdjacent,
  distance2D,
  offsetPolygon,
  pointAtDistance,
  polygonArea,
  polylineMetrics,
  sampleCubicBezier,
  type CompiledPanel,
  type LunarIr,
  type Point2D,
} from '@lunarstitch/core';

export interface DraftAnchorNode {
  id: string;
  label: string;
  /** Panel-local coordinates (mm, Y upward). */
  x: number;
  y: number;
  /** Base parametric local coordinates before user delta override. */
  baseX: number;
  baseY: number;
  /** Paired opposite node id for horizontal L/R symmetry (or own id for centerline nodes). */
  mirrorNodeId?: string;
  /** Paired opposite node id on `mirrorPartnerPanel` for cross-panel L/R mirror editing. */
  crossMirrorNodeId?: string;
}

export interface DraftCurveSegment {
  id: string;
  edgeName: string;
  aliases: string[];
  label: string;
  startNodeId: string;
  endNodeId: string;
  /** Whether this edge is curved (either originally or bent by user handles). */
  curved: boolean;
  /** Cubic Bézier control handles in panel-local mm. */
  c1: Point2D;
  c2: Point2D;
  /** Base parametric handles before user delta override. */
  baseC1: Point2D;
  baseC2: Point2D;
  sampleSteps: number;
  /** Arc length in mm of the current sampled segment. */
  lengthMm: number;
  /** Paired opposite segment id for horizontal L/R symmetry (or own id for self-symmetric edges). */
  mirrorSegmentId?: string;
  /** Paired opposite segment id on `mirrorPartnerPanel` for cross-panel L/R mirror editing. */
  crossMirrorSegmentId?: string;
}

export interface DraftDartModel {
  name: string;
  panel: string;
  /** Panel-local coordinates (mm). */
  baseX: number;
  baseY: number;
  apexX: number;
  apexY: number;
  widthMm: number;
  lengthMm: number;
  angleRad: number;
  /** Mirror-paired dart on the same panel (e.g. front_waist_left <-> front_waist_right). */
  mirrorDartName?: string;
}

export interface PanelDraftContour {
  panelName: string;
  shape: string;
  originX: number;
  originY: number;
  seamAllowanceMm: number;
  symmetric: boolean;
  /** Paired horizontal-mirror panel name on the same drafting sheet (e.g. front_left <-> front_right). */
  mirrorPartnerPanel?: string;
  nodes: DraftAnchorNode[];
  segments: DraftCurveSegment[];
  compositeEdges: Array<{ name: string; segmentIds: string[] }>;
  darts: DraftDartModel[];
  modified: boolean;
}

export interface NodeDeltaOverride {
  dx: number;
  dy: number;
}

export interface SegmentHandleDeltaOverride {
  dc1x: number;
  dc1y: number;
  dc2x: number;
  dc2y: number;
  curved?: boolean;
}

export interface DartDeltaOverride {
  dBaseX: number;
  dBaseY: number;
  dApexX: number;
  dApexY: number;
  dWidthMm: number;
}

export interface PanelGeometryOverride {
  panelName: string;
  nodes: Record<string, NodeDeltaOverride>;
  segments: Record<string, SegmentHandleDeltaOverride>;
  darts: Record<string, DartDeltaOverride>;
}

export interface PatternDraftOverrides {
  schemaVersion: 'lunarstitch.pattern-draft/1';
  panels: Record<string, PanelGeometryOverride>;
}

export function createEmptyDraftOverrides(): PatternDraftOverrides {
  return {
    schemaVersion: 'lunarstitch.pattern-draft/1',
    panels: {},
  };
}

export function cloneDraftOverrides(ov: PatternDraftOverrides): PatternDraftOverrides {
  return structuredClone(ov);
}

export function draftOverridesEqual(a: PatternDraftOverrides, b: PatternDraftOverrides): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function hasAnyDraftOverrides(ov: PatternDraftOverrides, panelName?: string): boolean {
  if (panelName) {
    const p = ov.panels[panelName];
    if (!p) return false;
    return (
      Object.keys(p.nodes).length > 0 ||
      Object.keys(p.segments).length > 0 ||
      Object.keys(p.darts).length > 0
    );
  }
  return Object.keys(ov.panels).some((k) => hasAnyDraftOverrides(ov, k));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function isZeroDelta(dx: number, dy: number): boolean {
  return Math.abs(dx) < 0.05 && Math.abs(dy) < 0.05;
}

function pointLineDistance(p: Point2D, a: Point2D, b: Point2D): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const len = Math.hypot(vx, vy);
  if (len < 1e-6) return distance2D(p, a);
  return Math.abs(vy * p.x - vx * p.y + b.x * a.y - b.y * a.x) / len;
}

/**
 * Exact chord-length least-squares cubic Bézier fitter with fixed endpoints p0, p3.
 * Recovers cubic Bézier slopers to sub-0.05mm precision while returning clean 1/3 - 2/3
 * straight handles for linear segments.
 */
export function fitCubicBezier(points: Point2D[]): {
  c1: Point2D;
  c2: Point2D;
  curved: boolean;
} {
  const n = points.length;
  const p0 = points[0];
  const p3 = points[n - 1];
  const straightC1: Point2D = {
    x: p0.x + (p3.x - p0.x) / 3,
    y: p0.y + (p3.y - p0.y) / 3,
  };
  const straightC2: Point2D = {
    x: p0.x + ((p3.x - p0.x) * 2) / 3,
    y: p0.y + ((p3.y - p0.y) * 2) / 3,
  };
  if (n <= 2) {
    return { c1: straightC1, c2: straightC2, curved: false };
  }

  let maxDev = 0;
  for (let i = 1; i < n - 1; i += 1) {
    const dev = pointLineDistance(points[i], p0, p3);
    if (dev > maxDev) maxDev = dev;
  }
  if (maxDev < 0.25) {
    return { c1: straightC1, c2: straightC2, curved: false };
  }

  // Chord-length parameterization
  const cum = [0];
  for (let i = 1; i < n; i += 1) {
    cum.push(cum[i - 1] + distance2D(points[i - 1], points[i]));
  }
  const totalLen = cum[n - 1];
  if (totalLen < 1e-5) {
    return { c1: straightC1, c2: straightC2, curved: false };
  }

  let a11 = 0;
  let a12 = 0;
  let a22 = 0;
  let bx1 = 0;
  let by1 = 0;
  let bx2 = 0;
  let by2 = 0;

  for (let i = 1; i < n - 1; i += 1) {
    const t = cum[i] / totalLen;
    const u = 1 - t;
    const b0 = u * u * u;
    const b1 = 3 * u * u * t;
    const b2 = 3 * u * t * t;
    const b3 = t * t * t;

    const rx = points[i].x - b0 * p0.x - b3 * p3.x;
    const ry = points[i].y - b0 * p0.y - b3 * p3.y;

    a11 += b1 * b1;
    a12 += b1 * b2;
    a22 += b2 * b2;
    bx1 += b1 * rx;
    by1 += b1 * ry;
    bx2 += b2 * rx;
    by2 += b2 * ry;
  }

  const det = a11 * a22 - a12 * a12;
  if (Math.abs(det) < 1e-9) {
    // 3-point curve fallback: place both handles symmetrically near the midpoint offset
    const mid = points[Math.floor(n / 2)];
    const offX = (mid.x - 0.5 * (p0.x + p3.x)) * (4 / 3);
    const offY = (mid.y - 0.5 * (p0.y + p3.y)) * (4 / 3);
    return {
      c1: { x: straightC1.x + offX, y: straightC1.y + offY },
      c2: { x: straightC2.x + offX, y: straightC2.y + offY },
      curved: true,
    };
  }

  const c1: Point2D = {
    x: (a22 * bx1 - a12 * bx2) / det,
    y: (a22 * by1 - a12 * by2) / det,
  };
  const c2: Point2D = {
    x: (a11 * bx2 - a12 * bx1) / det,
    y: (a11 * by2 - a12 * by1) / det,
  };

  // Sanity guard against unstable overshoot on sparse polylines
  const maxSpan = totalLen * 2.2;
  if (distance2D(p0, c1) > maxSpan || distance2D(p3, c2) > maxSpan) {
    return { c1: straightC1, c2: straightC2, curved: false };
  }

  return { c1, c2, curved: true };
}

interface RawSegmentSpec {
  id: string;
  edgeName: string;
  aliases: string[];
  label: string;
  startLabel: string;
  points: Point2D[]; // sheet-space polyline
  sampleSteps: number;
  mirrorSegmentId?: string;
}

interface CompiledDartLike {
  name: string;
  panel: string;
  base: Point2D;
  apex: Point2D;
  legLeft: Point2D;
  legRight: Point2D;
  widthMm: number;
  lengthMm: number;
  angleRad: number;
}

function getPanelDarts(ir: LunarIr, panelName: string): CompiledDartLike[] {
  const apparelExt = ir.extensions.apparel as
    | { darts?: Record<string, CompiledDartLike> }
    | undefined;
  return Object.values(apparelExt?.darts ?? {}).filter((d) => d.panel === panelName);
}

function extractRawSegmentsForPanel(panel: CompiledPanel): {
  symmetric: boolean;
  segments: RawSegmentSpec[];
  mirrorNodeIndexMap: Map<number, number>;
  compositeEdges: Array<{ name: string; segmentIds: string[] }>;
} | null {
  const ne = panel.namedEdges ?? {};
  const mirrorMap = new Map<number, number>();
  const pair = (a: number, b: number) => {
    mirrorMap.set(a, b);
    mirrorMap.set(b, a);
  };

  if (panel.shape === 'bodice_front' || panel.shape === 'bodice_back') {
    const keys = [
      'hem',
      'side_right',
      'armhole_right',
      'shoulder_right',
      'neckline',
      'shoulder_left',
      'armhole_left',
      'side_left',
    ];
    if (keys.every((k) => ne[k] && ne[k].length >= 2)) {
      pair(0, 1); // Waist L <-> Waist R
      pair(7, 2); // Underarm L <-> Underarm R
      pair(6, 3); // Shoulder L <-> Shoulder R
      pair(5, 4); // Neck L <-> Neck R
      return {
        symmetric: true,
        mirrorNodeIndexMap: mirrorMap,
        compositeEdges: [],
        segments: [
          { id: 'hem', edgeName: 'hem', aliases: ['waist'], label: 'Waist / Hem', startLabel: 'Waist Left', points: ne.hem, sampleSteps: 12, mirrorSegmentId: 'hem' },
          { id: 'side_right', edgeName: 'side_right', aliases: [], label: 'Side Right', startLabel: 'Waist Right', points: ne.side_right, sampleSteps: 12, mirrorSegmentId: 'side_left' },
          { id: 'armhole_right', edgeName: 'armhole_right', aliases: [], label: 'Armhole Right', startLabel: 'Underarm Right', points: ne.armhole_right, sampleSteps: 16, mirrorSegmentId: 'armhole_left' },
          { id: 'shoulder_right', edgeName: 'shoulder_right', aliases: [], label: 'Shoulder Right', startLabel: 'Shoulder Tip R', points: ne.shoulder_right, sampleSteps: 8, mirrorSegmentId: 'shoulder_left' },
          { id: 'neckline', edgeName: 'neckline', aliases: [], label: 'Neckline', startLabel: 'Neck Right', points: ne.neckline, sampleSteps: 16, mirrorSegmentId: 'neckline' },
          { id: 'shoulder_left', edgeName: 'shoulder_left', aliases: [], label: 'Shoulder Left', startLabel: 'Neck Left', points: ne.shoulder_left, sampleSteps: 8, mirrorSegmentId: 'shoulder_right' },
          { id: 'armhole_left', edgeName: 'armhole_left', aliases: [], label: 'Armhole Left', startLabel: 'Shoulder Tip L', points: ne.armhole_left, sampleSteps: 16, mirrorSegmentId: 'armhole_right' },
          { id: 'side_left', edgeName: 'side_left', aliases: [], label: 'Side Left', startLabel: 'Underarm Left', points: ne.side_left, sampleSteps: 12, mirrorSegmentId: 'side_right' },
        ],
      };
    }
  }

  if (panel.shape === 'bodice_front_left') {
    const keys = ['hem', 'side_right', 'armhole_right', 'shoulder_right', 'neckline', 'center_front'];
    if (keys.every((k) => ne[k] && ne[k].length >= 2)) {
      return {
        symmetric: false,
        mirrorNodeIndexMap: mirrorMap,
        compositeEdges: [],
        segments: [
          { id: 'hem', edgeName: 'hem', aliases: ['waist'], label: 'Hem', startLabel: 'Hem CF', points: ne.hem, sampleSteps: 12 },
          { id: 'side_right', edgeName: 'side_right', aliases: ['side'], label: 'Side Seam', startLabel: 'Hem Side', points: ne.side_right, sampleSteps: 12 },
          { id: 'armhole_right', edgeName: 'armhole_right', aliases: ['armhole'], label: 'Armhole', startLabel: 'Underarm', points: ne.armhole_right, sampleSteps: 16 },
          { id: 'shoulder_right', edgeName: 'shoulder_right', aliases: ['shoulder'], label: 'Shoulder', startLabel: 'Shoulder Tip', points: ne.shoulder_right, sampleSteps: 8 },
          { id: 'neckline', edgeName: 'neckline', aliases: [], label: 'Neckline', startLabel: 'Neck HPS', points: ne.neckline, sampleSteps: 14 },
          { id: 'center_front', edgeName: 'center_front', aliases: [], label: 'Center Front', startLabel: 'Neck CF', points: ne.center_front, sampleSteps: 8 },
        ],
      };
    }
  }

  if (panel.shape === 'bodice_front_right') {
    const keys = ['hem', 'center_front', 'neckline', 'shoulder_left', 'armhole_left', 'side_left'];
    if (keys.every((k) => ne[k] && ne[k].length >= 2)) {
      return {
        symmetric: false,
        mirrorNodeIndexMap: mirrorMap,
        compositeEdges: [],
        segments: [
          { id: 'hem', edgeName: 'hem', aliases: ['waist'], label: 'Hem', startLabel: 'Hem Side', points: ne.hem, sampleSteps: 12 },
          { id: 'center_front', edgeName: 'center_front', aliases: [], label: 'Center Front', startLabel: 'Hem CF', points: ne.center_front, sampleSteps: 8 },
          { id: 'neckline', edgeName: 'neckline', aliases: [], label: 'Neckline', startLabel: 'Neck CF', points: ne.neckline, sampleSteps: 14 },
          { id: 'shoulder_left', edgeName: 'shoulder_left', aliases: ['shoulder'], label: 'Shoulder', startLabel: 'Neck HPS', points: ne.shoulder_left, sampleSteps: 8 },
          { id: 'armhole_left', edgeName: 'armhole_left', aliases: ['armhole'], label: 'Armhole', startLabel: 'Shoulder Tip', points: ne.armhole_left, sampleSteps: 16 },
          { id: 'side_left', edgeName: 'side_left', aliases: ['side'], label: 'Side Seam', startLabel: 'Underarm', points: ne.side_left, sampleSteps: 12 },
        ],
      };
    }
  }

  if (panel.shape === 'skirt_panel') {
    const keys = ['hem', 'side_right', 'waist', 'side_left'];
    if (keys.every((k) => ne[k] && ne[k].length >= 2)) {
      pair(0, 1);
      pair(3, 2);
      return {
        symmetric: true,
        mirrorNodeIndexMap: mirrorMap,
        compositeEdges: [],
        segments: [
          { id: 'hem', edgeName: 'hem', aliases: [], label: 'Hem Sweep', startLabel: 'Hem Left', points: ne.hem, sampleSteps: 16, mirrorSegmentId: 'hem' },
          { id: 'side_right', edgeName: 'side_right', aliases: [], label: 'Side Right', startLabel: 'Hem Right', points: ne.side_right, sampleSteps: 14, mirrorSegmentId: 'side_left' },
          { id: 'waist', edgeName: 'waist', aliases: [], label: 'Waistband', startLabel: 'Waist Right', points: ne.waist, sampleSteps: 16, mirrorSegmentId: 'waist' },
          { id: 'side_left', edgeName: 'side_left', aliases: [], label: 'Side Left', startLabel: 'Waist Left', points: ne.side_left, sampleSteps: 14, mirrorSegmentId: 'side_right' },
        ],
      };
    }
  }

  if (panel.shape === 'sleeve_panel') {
    const keys = ['cuff', 'underarm_right', 'cap_right', 'cap_left', 'underarm_left'];
    if (keys.every((k) => ne[k] && ne[k].length >= 2)) {
      pair(0, 1); // Cuff L <-> Cuff R
      pair(4, 2); // Bicep L <-> Bicep R
      pair(3, 3); // Cap Crown sits on centerline
      return {
        symmetric: true,
        mirrorNodeIndexMap: mirrorMap,
        compositeEdges: [{ name: 'sleeve_cap', segmentIds: ['cap_right', 'cap_left'] }],
        segments: [
          { id: 'cuff', edgeName: 'cuff', aliases: [], label: 'Cuff', startLabel: 'Cuff Left', points: ne.cuff, sampleSteps: 10, mirrorSegmentId: 'cuff' },
          { id: 'underarm_right', edgeName: 'underarm_right', aliases: [], label: 'Underarm Right', startLabel: 'Cuff Right', points: ne.underarm_right, sampleSteps: 10, mirrorSegmentId: 'underarm_left' },
          { id: 'cap_right', edgeName: 'cap_right', aliases: [], label: 'Cap Right', startLabel: 'Bicep Right', points: ne.cap_right, sampleSteps: 14, mirrorSegmentId: 'cap_left' },
          { id: 'cap_left', edgeName: 'cap_left', aliases: [], label: 'Cap Left', startLabel: 'Cap Crown', points: ne.cap_left, sampleSteps: 14, mirrorSegmentId: 'cap_right' },
          { id: 'underarm_left', edgeName: 'underarm_left', aliases: [], label: 'Underarm Left', startLabel: 'Bicep Left', points: ne.underarm_left, sampleSteps: 10, mirrorSegmentId: 'underarm_right' },
        ],
      };
    }
  }

  if (panel.shape === 'trouser_front' || panel.shape === 'trouser_back') {
    const req = ['hem', 'outseam', 'waist', 'crotch', 'inseam'];
    if (req.every((k) => ne[k] && ne[k].length >= 2)) {
      const isBack = panel.shape === 'trouser_back';
      const crotchAlias = isBack ? 'crotch_back' : 'crotch_front';
      const hem = ne.hem;
      const outseam = ne.outseam;
      const waist = ne.waist;
      const crotch = ne.crotch;
      const inseam = ne.inseam;

      // Determine CCW winding orientation directly from edge endpoints (robust even without metadata)
      const inOnLeft =
        distance2D(hem[hem.length - 1], outseam[0]) <= distance2D(hem[hem.length - 1], inseam[0]);

      // Split the composite outseam cleanly at the anatomical Hip Side vertex for authentic tailoring control
      const inseamMm = Number(panel.metadata?.inseamMm ?? panel.height * 0.68);
      const riseMm = Number(panel.metadata?.riseMm ?? panel.height * 0.3);
      const targetHipY = panel.y + inseamMm + Math.min(riseMm * 0.36, 86);
      let splitIdx = inOnLeft ? 12 : 10;
      if (outseam.length !== 23) {
        let bestIdx = Math.max(1, Math.min(outseam.length - 2, Math.floor(outseam.length * 0.55)));
        let bestDy = Infinity;
        for (let i = 1; i < outseam.length - 1; i += 1) {
          const dy = Math.abs(outseam[i].y - targetHipY);
          if (dy < bestDy) {
            bestDy = dy;
            bestIdx = i;
          }
        }
        splitIdx = bestIdx;
      }

      const canSplitOutseam = outseam.length >= 4 && splitIdx >= 1 && splitIdx <= outseam.length - 2;

      if (inOnLeft) {
        const segs: RawSegmentSpec[] = [
          { id: 'hem', edgeName: 'hem', aliases: [], label: 'Hem', startLabel: 'Hem In', points: hem, sampleSteps: 10 },
        ];
        if (canSplitOutseam) {
          segs.push(
            {
              id: 'outseam_lower',
              edgeName: 'outseam_lower',
              aliases: [],
              label: 'Outseam Lower',
              startLabel: 'Hem Out',
              points: outseam.slice(0, splitIdx + 1),
              sampleSteps: 12,
            },
            {
              id: 'outseam_upper',
              edgeName: 'outseam_upper',
              aliases: [],
              label: 'Outseam Hip',
              startLabel: 'Hip Side',
              points: outseam.slice(splitIdx),
              sampleSteps: 10,
            },
          );
        } else {
          segs.push({
            id: 'outseam',
            edgeName: 'outseam',
            aliases: [],
            label: 'Outseam',
            startLabel: 'Hem Out',
            points: outseam,
            sampleSteps: 18,
          });
        }
        segs.push(
          { id: 'waist', edgeName: 'waist', aliases: [], label: 'Waist', startLabel: 'Waist Side', points: waist, sampleSteps: 10 },
          {
            id: 'crotch',
            edgeName: 'crotch',
            aliases: [crotchAlias],
            label: isBack ? 'Back Rise' : 'Front Rise',
            startLabel: 'Waist Center',
            points: crotch,
            sampleSteps: 16,
          },
          { id: 'inseam', edgeName: 'inseam', aliases: [], label: 'Inseam', startLabel: 'Crotch Point', points: inseam, sampleSteps: 14 },
        );
        return {
          symmetric: false,
          mirrorNodeIndexMap: mirrorMap,
          compositeEdges: canSplitOutseam
            ? [{ name: 'outseam', segmentIds: ['outseam_lower', 'outseam_upper'] }]
            : [],
          segments: segs,
        };
      }

      // Mirrored CCW winding (`!inOnLeft`: front_right / back_left)
      const segs: RawSegmentSpec[] = [
        { id: 'hem', edgeName: 'hem', aliases: [], label: 'Hem', startLabel: 'Hem Out', points: hem, sampleSteps: 10 },
        { id: 'inseam', edgeName: 'inseam', aliases: [], label: 'Inseam', startLabel: 'Hem In', points: inseam, sampleSteps: 14 },
        {
          id: 'crotch',
          edgeName: 'crotch',
          aliases: [crotchAlias],
          label: isBack ? 'Back Rise' : 'Front Rise',
          startLabel: 'Crotch Point',
          points: crotch,
          sampleSteps: 16,
        },
        { id: 'waist', edgeName: 'waist', aliases: [], label: 'Waist', startLabel: 'Waist Center', points: waist, sampleSteps: 10 },
      ];
      if (canSplitOutseam) {
        segs.push(
          {
            id: 'outseam_upper',
            edgeName: 'outseam_upper',
            aliases: [],
            label: 'Outseam Hip',
            startLabel: 'Waist Side',
            points: outseam.slice(0, splitIdx + 1),
            sampleSteps: 10,
          },
          {
            id: 'outseam_lower',
            edgeName: 'outseam_lower',
            aliases: [],
            label: 'Outseam Lower',
            startLabel: 'Hip Side',
            points: outseam.slice(splitIdx),
            sampleSteps: 12,
          },
        );
      } else {
        segs.push({
          id: 'outseam',
          edgeName: 'outseam',
          aliases: [],
          label: 'Outseam',
          startLabel: 'Waist Side',
          points: outseam,
          sampleSteps: 18,
        });
      }
      return {
        symmetric: false,
        mirrorNodeIndexMap: mirrorMap,
        compositeEdges: canSplitOutseam
          ? [{ name: 'outseam', segmentIds: ['outseam_upper', 'outseam_lower'] }]
          : [],
        segments: segs,
      };
    }
  }

  if (panel.shape === 'waistband') {
    const keys = [
      'bottom_back_right',
      'bottom_front_right',
      'bottom_front_left',
      'bottom_back_left',
      'right',
      'top',
      'left',
    ];
    if (keys.every((k) => ne[k] && ne[k].length >= 2)) {
      pair(0, 4); // Bottom Left <-> Bottom Right
      pair(1, 3); // Side Seam R <-> Side Seam L
      pair(2, 2); // Center Front on centerline
      pair(6, 5); // Top Left <-> Top Right
      return {
        symmetric: true,
        mirrorNodeIndexMap: mirrorMap,
        compositeEdges: [
          {
            name: 'bottom',
            segmentIds: [
              'bottom_back_right',
              'bottom_front_right',
              'bottom_front_left',
              'bottom_back_left',
            ],
          },
        ],
        segments: [
          { id: 'bottom_back_right', edgeName: 'bottom_back_right', aliases: [], label: 'Waist Back R', startLabel: 'CB Right', points: ne.bottom_back_right, sampleSteps: 8, mirrorSegmentId: 'bottom_back_left' },
          { id: 'bottom_front_right', edgeName: 'bottom_front_right', aliases: [], label: 'Waist Front R', startLabel: 'Side Seam R', points: ne.bottom_front_right, sampleSteps: 8, mirrorSegmentId: 'bottom_front_left' },
          { id: 'bottom_front_left', edgeName: 'bottom_front_left', aliases: [], label: 'Waist Front L', startLabel: 'Center Front', points: ne.bottom_front_left, sampleSteps: 8, mirrorSegmentId: 'bottom_front_right' },
          { id: 'bottom_back_left', edgeName: 'bottom_back_left', aliases: [], label: 'Waist Back L', startLabel: 'Side Seam L', points: ne.bottom_back_left, sampleSteps: 8, mirrorSegmentId: 'bottom_back_right' },
          { id: 'right', edgeName: 'right', aliases: [], label: 'End Right', startLabel: 'CB Left', points: ne.right, sampleSteps: 6, mirrorSegmentId: 'left' },
          { id: 'top', edgeName: 'top', aliases: [], label: 'Top Fold', startLabel: 'Top Right', points: ne.top, sampleSteps: 12, mirrorSegmentId: 'top' },
          { id: 'left', edgeName: 'left', aliases: [], label: 'End Left', startLabel: 'Top Left', points: ne.left, sampleSteps: 6, mirrorSegmentId: 'right' },
        ],
      };
    }
  }

  if (panel.shape === 'pocket_bag') {
    const req = ['bottom_curve', 'side_right', 'top', 'side_left'];
    if (req.every((k) => ne[k] && ne[k].length >= 2)) {
      const bc = ne.bottom_curve;
      let minY = Infinity;
      for (const p of bc) {
        if (p.y < minY) minY = p.y;
      }
      let iBL = -1;
      let iBR = -1;
      for (let i = 0; i < bc.length; i += 1) {
        if (bc[i].y <= minY + 0.08) {
          if (iBL < 0) iBL = i;
          iBR = i;
        }
      }

      const segs: RawSegmentSpec[] = [];
      const bottomIds: string[] = [];
      if (iBL > 0 && iBR < bc.length - 1) {
        const hasFlat = distance2D(bc[iBL], bc[iBR]) > 0.5;
        segs.push({
          id: 'corner_bl',
          edgeName: 'corner_bl',
          aliases: [],
          label: 'Bottom Curve L',
          startLabel: 'Left Lower',
          points: bc.slice(0, iBL + 1),
          sampleSteps: 10,
          mirrorSegmentId: 'corner_br',
        });
        bottomIds.push('corner_bl');
        if (hasFlat) {
          segs.push({
            id: 'bottom_flat',
            edgeName: 'bottom_flat',
            aliases: [],
            label: 'Bottom Edge',
            startLabel: 'Bottom Left',
            points: [bc[iBL], bc[iBR]],
            sampleSteps: 8,
            mirrorSegmentId: 'bottom_flat',
          });
          bottomIds.push('bottom_flat');
        }
        segs.push({
          id: 'corner_br',
          edgeName: 'corner_br',
          aliases: [],
          label: 'Bottom Curve R',
          startLabel: hasFlat ? 'Bottom Right' : 'Bottom Center',
          points: bc.slice(iBR),
          sampleSteps: 10,
          mirrorSegmentId: 'corner_bl',
        });
        bottomIds.push('corner_br');
      } else {
        segs.push({
          id: 'bottom_curve',
          edgeName: 'bottom_curve',
          aliases: [],
          label: 'Bottom Curve',
          startLabel: 'Bottom Left',
          points: bc,
          sampleSteps: 16,
          mirrorSegmentId: 'bottom_curve',
        });
        bottomIds.push('bottom_curve');
      }

      segs.push(
        { id: 'side_right', edgeName: 'side_right', aliases: [], label: 'Side Right', startLabel: 'Right Lower', points: ne.side_right, sampleSteps: 10, mirrorSegmentId: 'side_left' },
        { id: 'top', edgeName: 'top', aliases: [], label: 'Pocket Opening', startLabel: 'Top Right', points: ne.top, sampleSteps: 10, mirrorSegmentId: 'top' },
        { id: 'side_left', edgeName: 'side_left', aliases: [], label: 'Side Left', startLabel: 'Top Left', points: ne.side_left, sampleSteps: 10, mirrorSegmentId: 'side_right' },
      );

      const cx = panel.x + panel.width / 2;
      for (let i = 0; i < segs.length; i += 1) {
        const pi = segs[i].points[0];
        let bestJ = i;
        let bestDist = Infinity;
        for (let j = 0; j < segs.length; j += 1) {
          const pj = segs[j].points[0];
          const d = Math.hypot((cx - (pi.x - cx)) - pj.x, pi.y - pj.y);
          if (d < bestDist) {
            bestDist = d;
            bestJ = j;
          }
        }
        if (bestDist < 2.5) pair(i, bestJ);
      }

      return {
        symmetric: true,
        mirrorNodeIndexMap: mirrorMap,
        compositeEdges: [
          { name: 'bottom_curve', segmentIds: bottomIds },
          { name: 'curve', segmentIds: bottomIds },
          { name: 'outer_stitch', segmentIds: ['side_left', ...bottomIds, 'side_right'] },
        ],
        segments: segs,
      };
    }
  }

  if (panel.shape === 'rect' || panel.shape === 'trapezoid') {
    const keys = ['bottom', 'right', 'top', 'left'];
    if (keys.every((k) => ne[k] && ne[k].length >= 2)) {
      pair(0, 1);
      pair(3, 2);
      return {
        symmetric: true,
        mirrorNodeIndexMap: mirrorMap,
        compositeEdges: [],
        segments: [
          { id: 'bottom', edgeName: 'bottom', aliases: [], label: 'Bottom Edge', startLabel: 'Bottom Left', points: ne.bottom, sampleSteps: 10, mirrorSegmentId: 'bottom' },
          { id: 'right', edgeName: 'right', aliases: [], label: 'Right Edge', startLabel: 'Bottom Right', points: ne.right, sampleSteps: 10, mirrorSegmentId: 'left' },
          { id: 'top', edgeName: 'top', aliases: [], label: 'Top Edge', startLabel: 'Top Right', points: ne.top, sampleSteps: 10, mirrorSegmentId: 'top' },
          { id: 'left', edgeName: 'left', aliases: [], label: 'Left Edge', startLabel: 'Top Left', points: ne.left, sampleSteps: 10, mirrorSegmentId: 'right' },
        ],
      };
    }
  }

  if (panel.shape === 'rounded_rect' || panel.shape === 'dog_neck_cord') {
    const bot = ne.bottom;
    const right = ne.right;
    const top = ne.top;
    const left = ne.left;
    if (bot && right && top && left && bot.length >= 2 && right.length >= 2 && top.length >= 2 && left.length >= 2) {
      // Extract 4 straight spans + 4 smooth corner arcs in guaranteed CCW order regardless of sloper edge orientation
      const botCCW = bot[0].x <= bot[bot.length - 1].x ? [bot[0], bot[bot.length - 1]] : [bot[bot.length - 1], bot[0]];
      const rightCCW = right[0].y <= right[right.length - 1].y ? [right[0], right[right.length - 1]] : [right[right.length - 1], right[0]];
      const topCCW = top[0].x >= top[top.length - 1].x ? [top[0], top[top.length - 1]] : [top[top.length - 1], top[0]];
      const leftCCW = left[0].y >= left[left.length - 1].y ? [left[0], left[left.length - 1]] : [left[left.length - 1], left[0]];

      // Sample arc helper between two corner tangents using quarter-circle kappa = 0.5523
      const cornerArc = (p0: Point2D, p3: Point2D, cornerX: number, cornerY: number): Point2D[] => {
        const k = 0.55228475;
        return sampleCubicBezier(
          {
            p0,
            c1: { x: p0.x + (cornerX - p0.x) * k, y: p0.y + (cornerY - p0.y) * k },
            c2: { x: p3.x + (cornerX - p3.x) * k, y: p3.y + (cornerY - p3.y) * k },
            p3,
          },
          8,
        );
      };

      const hasBottomRadius = distance2D(botCCW[1], rightCCW[0]) > 0.5;
      const hasTopRadius = distance2D(rightCCW[1], topCCW[0]) > 0.5;

      if (hasBottomRadius || hasTopRadius) {
        const segs: RawSegmentSpec[] = [];
        const addSeg = (s: RawSegmentSpec) => segs.push(s);
        // Always include all 4 straight edges; insert corner arcs where radius > 0.5mm
        addSeg({
          id: 'bottom',
          edgeName: 'bottom',
          aliases: [],
          label: 'Bottom Edge',
          startLabel: 'Bottom Left',
          points: botCCW,
          sampleSteps: 10,
          mirrorSegmentId: 'bottom',
        });
        if (hasBottomRadius) {
          addSeg({
            id: 'corner_br',
            edgeName: 'corner_br',
            aliases: [],
            label: 'Corner Bottom-R',
            startLabel: 'Bottom Right',
            points: cornerArc(botCCW[1], rightCCW[0], panel.x + panel.width, panel.y),
            sampleSteps: 8,
            mirrorSegmentId: 'corner_bl',
          });
        }
        addSeg({
          id: 'right',
          edgeName: 'right',
          aliases: [],
          label: 'Right Edge',
          startLabel: hasBottomRadius ? 'Right Bottom' : 'Bottom Right',
          points: rightCCW,
          sampleSteps: 10,
          mirrorSegmentId: 'left',
        });
        if (hasTopRadius) {
          addSeg({
            id: 'corner_tr',
            edgeName: 'corner_tr',
            aliases: [],
            label: 'Corner Top-R',
            startLabel: 'Right Top',
            points: cornerArc(rightCCW[1], topCCW[0], panel.x + panel.width, panel.y + panel.height),
            sampleSteps: 8,
            mirrorSegmentId: 'corner_tl',
          });
        }
        addSeg({
          id: 'top',
          edgeName: 'top',
          aliases: [],
          label: 'Top Edge',
          startLabel: hasTopRadius ? 'Top Right' : 'Top Right',
          points: topCCW,
          sampleSteps: 10,
          mirrorSegmentId: 'top',
        });
        if (hasTopRadius) {
          addSeg({
            id: 'corner_tl',
            edgeName: 'corner_tl',
            aliases: [],
            label: 'Corner Top-L',
            startLabel: 'Top Left',
            points: cornerArc(topCCW[1], leftCCW[0], panel.x, panel.y + panel.height),
            sampleSteps: 8,
            mirrorSegmentId: 'corner_tr',
          });
        }
        addSeg({
          id: 'left',
          edgeName: 'left',
          aliases: [],
          label: 'Left Edge',
          startLabel: hasTopRadius ? 'Left Top' : 'Top Left',
          points: leftCCW,
          sampleSteps: 10,
          mirrorSegmentId: 'right',
        });
        if (hasBottomRadius) {
          addSeg({
            id: 'corner_bl',
            edgeName: 'corner_bl',
            aliases: [],
            label: 'Corner Bottom-L',
            startLabel: 'Left Bottom',
            points: cornerArc(leftCCW[1], botCCW[0], panel.x, panel.y),
            sampleSteps: 8,
            mirrorSegmentId: 'corner_br',
          });
        }

        // Compute horizontal mirror pairs by matching opposite X around panel center
        const cx = panel.x + panel.width / 2;
        for (let i = 0; i < segs.length; i += 1) {
          const pi = segs[i].points[0];
          let bestJ = i;
          let bestDist = Infinity;
          for (let j = 0; j < segs.length; j += 1) {
            const pj = segs[j].points[0];
            const d = Math.hypot((cx - (pi.x - cx)) - pj.x, pi.y - pj.y);
            if (d < bestDist) {
              bestDist = d;
              bestJ = j;
            }
          }
          if (bestDist < 2) pair(i, bestJ);
        }

        return {
          symmetric: true,
          mirrorNodeIndexMap: mirrorMap,
          compositeEdges: [],
          segments: segs,
        };
      }

      // Zero-radius rounded_rect -> clean 4-edge rect
      pair(0, 1);
      pair(3, 2);
      return {
        symmetric: true,
        mirrorNodeIndexMap: mirrorMap,
        compositeEdges: [],
        segments: [
          { id: 'bottom', edgeName: 'bottom', aliases: [], label: 'Bottom Edge', startLabel: 'Bottom Left', points: botCCW, sampleSteps: 10, mirrorSegmentId: 'bottom' },
          { id: 'right', edgeName: 'right', aliases: [], label: 'Right Edge', startLabel: 'Bottom Right', points: rightCCW, sampleSteps: 10, mirrorSegmentId: 'left' },
          { id: 'top', edgeName: 'top', aliases: [], label: 'Top Edge', startLabel: 'Top Right', points: topCCW, sampleSteps: 10, mirrorSegmentId: 'top' },
          { id: 'left', edgeName: 'left', aliases: [], label: 'Left Edge', startLabel: 'Top Left', points: leftCCW, sampleSteps: 10, mirrorSegmentId: 'right' },
        ],
      };
    }
  }

  // Generic polygon fallback (e.g. Draped Circular Capelet or imported DXF polygons)
  const poly = panel.sewOutline ?? panel.outline;
  if (poly.length < 3) return null;
  const maxAnchors = Math.min(8, poly.length);
  const anchorIndices: number[] = [];
  if (poly.length <= 8) {
    for (let i = 0; i < poly.length; i += 1) anchorIndices.push(i);
  } else {
    // Pick up to 8 evenly spaced corner anchors around the polygon perimeter
    for (let k = 0; k < maxAnchors; k += 1) {
      anchorIndices.push(Math.round((k * poly.length) / maxAnchors) % poly.length);
    }
  }

  const segs: RawSegmentSpec[] = [];
  for (let k = 0; k < anchorIndices.length; k += 1) {
    const iStart = anchorIndices[k];
    const iEnd = anchorIndices[(k + 1) % anchorIndices.length];
    const pts: Point2D[] = [];
    let idx = iStart;
    while (true) {
      pts.push(poly[idx]);
      if (idx === iEnd) break;
      idx = (idx + 1) % poly.length;
      if (pts.length > poly.length + 1) break;
    }
    segs.push({
      id: `edge_${k}`,
      edgeName: `edge_${k}`,
      aliases: [],
      label: `Edge ${k + 1}`,
      startLabel: `Point ${k + 1}`,
      points: pts,
      sampleSteps: 12,
    });
  }

  return {
    symmetric: false,
    mirrorNodeIndexMap: mirrorMap,
    compositeEdges: [],
    segments: segs,
  };
}

/**
 * Extracts a clean, editable Point + Cubic Bézier + Dart drafting contour for a panel,
 * optionally applying existing non-destructive user delta overrides on top.
 */
export function extractPanelDraftContour(
  ir: LunarIr,
  panelName: string,
  panelOverride?: PanelGeometryOverride | null,
): PanelDraftContour | null {
  const panel = ir.panels[panelName];
  if (!panel) return null;

  const raw = extractRawSegmentsForPanel(panel);
  if (!raw || raw.segments.length === 0) return null;

  const ox = panel.x;
  const oy = panel.y;

  // Build anchor nodes in CCW order (node i = start of segment i)
  const nodes: DraftAnchorNode[] = raw.segments.map((seg, idx) => {
    const p = seg.points[0];
    const baseX = p.x - ox;
    const baseY = p.y - oy;
    const id = `n${idx}`;
    const ov = panelOverride?.nodes[id];
    const mirrorIdx = raw.mirrorNodeIndexMap.get(idx);
    return {
      id,
      label: seg.startLabel,
      baseX: round2(baseX),
      baseY: round2(baseY),
      x: round2(baseX + (ov?.dx ?? 0)),
      y: round2(baseY + (ov?.dy ?? 0)),
      ...(mirrorIdx !== undefined ? { mirrorNodeId: `n${mirrorIdx}` } : {}),
    };
  });

  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  // Build cubic Bézier segments with fitted base handles + user handle deltas
  const segments: DraftCurveSegment[] = raw.segments.map((seg, idx) => {
    const startNodeId = `n${idx}`;
    const endNodeId = `n${(idx + 1) % nodes.length}`;
    const localPts = seg.points.map((p) => ({ x: p.x - ox, y: p.y - oy }));
    const fitted = fitCubicBezier(localPts);

    const startNode = nodeById.get(startNodeId)!;
    const endNode = nodeById.get(endNodeId)!;
    // Move tangent handles with their adjacent anchor displacements so moving a vertex preserves curve smoothness!
    const dStartX = startNode.x - startNode.baseX;
    const dStartY = startNode.y - startNode.baseY;
    const dEndX = endNode.x - endNode.baseX;
    const dEndY = endNode.y - endNode.baseY;

    const ov = panelOverride?.segments[seg.id];
    const c1: Point2D = {
      x: round2(fitted.c1.x + dStartX + (ov?.dc1x ?? 0)),
      y: round2(fitted.c1.y + dStartY + (ov?.dc1y ?? 0)),
    };
    const c2: Point2D = {
      x: round2(fitted.c2.x + dEndX + (ov?.dc2x ?? 0)),
      y: round2(fitted.c2.y + dEndY + (ov?.dc2y ?? 0)),
    };
    const curved = ov?.curved ?? fitted.curved;

    const sampled = sampleDraftSegment(startNode, endNode, c1, c2, curved, seg.sampleSteps);
    const lengthMm = round2(polylineMetrics(sampled).length);

    return {
      id: seg.id,
      edgeName: seg.edgeName,
      aliases: seg.aliases,
      label: seg.label,
      startNodeId,
      endNodeId,
      curved,
      c1,
      c2,
      baseC1: { x: round2(fitted.c1.x), y: round2(fitted.c1.y) },
      baseC2: { x: round2(fitted.c2.x), y: round2(fitted.c2.y) },
      sampleSteps: seg.sampleSteps,
      lengthMm,
      ...(seg.mirrorSegmentId ? { mirrorSegmentId: seg.mirrorSegmentId } : {}),
    };
  });

  // Extract editable darts on this panel and detect L/R symmetric dart pairs
  const rawDarts = getPanelDarts(ir, panelName);
  const darts: DraftDartModel[] = rawDarts.map((d) => {
    const ov = panelOverride?.darts[d.name];
    const baseX = round2(d.base.x - ox + (ov?.dBaseX ?? 0));
    const baseY = round2(d.base.y - oy + (ov?.dBaseY ?? 0));
    const apexX = round2(d.apex.x - ox + (ov?.dApexX ?? 0));
    const apexY = round2(d.apex.y - oy + (ov?.dApexY ?? 0));
    const widthMm = round2(Math.max(4, Math.min(80, d.widthMm + (ov?.dWidthMm ?? 0))));
    const dx = apexX - baseX;
    const dy = apexY - baseY;
    return {
      name: d.name,
      panel: d.panel,
      baseX,
      baseY,
      apexX,
      apexY,
      widthMm,
      lengthMm: round2(Math.hypot(dx, dy)),
      angleRad: Math.atan2(dy, dx),
    };
  });

  // Pair *_left <-> *_right darts on symmetric panels
  if (raw.symmetric && darts.length >= 2) {
    for (const d of darts) {
      if (d.name.endsWith('_left')) {
        const mate = darts.find((o) => o.name === d.name.replace(/_left$/, '_right'));
        if (mate) {
          d.mirrorDartName = mate.name;
          mate.mirrorDartName = d.name;
        }
      }
    }
  }

  const modified = Boolean(
    panelOverride &&
      (Object.keys(panelOverride.nodes).length > 0 ||
        Object.keys(panelOverride.segments).length > 0 ||
        Object.keys(panelOverride.darts).length > 0),
  );

  return {
    panelName: panel.name,
    shape: panel.shape,
    originX: ox,
    originY: oy,
    seamAllowanceMm: panel.seamAllowanceMm ?? 0,
    symmetric: raw.symmetric,
    nodes,
    segments,
    compositeEdges: raw.compositeEdges,
    darts,
    modified,
  };
}

export function sampleDraftSegment(
  start: Point2D,
  end: Point2D,
  c1: Point2D,
  c2: Point2D,
  curved: boolean,
  steps = 12,
): Point2D[] {
  if (!curved) {
    return [
      { x: start.x, y: start.y },
      { x: end.x, y: end.y },
    ];
  }
  return sampleCubicBezier({ p0: start, c1, c2, p3: end }, steps);
}

function ensurePanelOverride(
  ov: PatternDraftOverrides,
  panelName: string,
): PanelGeometryOverride {
  if (!ov.panels[panelName]) {
    ov.panels[panelName] = { panelName, nodes: {}, segments: {}, darts: {} };
  }
  return ov.panels[panelName];
}

function prunePanelOverride(ov: PatternDraftOverrides, panelName: string): void {
  const p = ov.panels[panelName];
  if (!p) return;
  if (
    Object.keys(p.nodes).length === 0 &&
    Object.keys(p.segments).length === 0 &&
    Object.keys(p.darts).length === 0
  ) {
    delete ov.panels[panelName];
  }
}

/**
 * Automatically pairs horizontally mirrored sibling panels (e.g. `front_left <-> front_right`,
 * `back_left <-> back_right`, `bodice_front_left <-> bodice_front_right`, `sleeve_left <-> sleeve_right`)
 * and annotates every anchor node and segment with its exact cross-panel mirror mate.
 */
export function attachCrossPanelMirrors(
  contoursByPanel: Map<string, PanelDraftContour>,
  ir: LunarIr,
): void {
  const panelNames = Array.from(contoursByPanel.keys());
  const paired = new Set<string>();

  const swapLeftRightName = (name: string): string | null => {
    if (/(^|_)left(_|$)/.test(name)) {
      return name.replace(/(^|_)left(_|$)/, '$1right$2');
    }
    if (/(^|_)right(_|$)/.test(name)) {
      return name.replace(/(^|_)right(_|$)/, '$1left$2');
    }
    return null;
  };

  const shapesCompatible = (sA: string, sB: string): boolean => {
    if (sA === sB) return true;
    if (
      (sA === 'bodice_front_left' && sB === 'bodice_front_right') ||
      (sA === 'bodice_front_right' && sB === 'bodice_front_left')
    ) {
      return true;
    }
    return false;
  };

  const tryLinkPair = (nameA: string, nameB: string): boolean => {
    if (nameA === nameB || paired.has(nameA) || paired.has(nameB)) return false;
    const cA = contoursByPanel.get(nameA);
    const cB = contoursByPanel.get(nameB);
    if (!cA || !cB) return false;
    if (cA.nodes.length === 0 || cA.nodes.length !== cB.nodes.length) return false;

    const span = (nodes: DraftAnchorNode[]) => {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const n of nodes) {
        if (n.baseX < minX) minX = n.baseX;
        if (n.baseX > maxX) maxX = n.baseX;
        if (n.baseY < minY) minY = n.baseY;
        if (n.baseY > maxY) maxY = n.baseY;
      }
      return { minX, maxX, minY, maxY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
    };

    const sA = span(cA.nodes);
    const sB = span(cB.nodes);
    if (Math.abs(sA.w - sB.w) > Math.max(25, sA.w * 0.12)) return false;
    if (Math.abs(sA.h - sB.h) > Math.max(25, sA.h * 0.12)) return false;

    const tol = Math.max(12, Math.max(sA.w, sA.h) * 0.045);
    const aToB = new Map<string, string>();
    const bToA = new Map<string, string>();
    const usedB = new Set<string>();

    for (const nA of cA.nodes) {
      const targetBX = sB.minX + (sA.w - (nA.baseX - sA.minX)) * (sB.w / sA.w);
      const targetBY = sB.minY + (nA.baseY - sA.minY) * (sB.h / sA.h);
      let best: DraftAnchorNode | null = null;
      let bestDist = Infinity;
      for (const nB of cB.nodes) {
        if (usedB.has(nB.id)) continue;
        const d = Math.hypot(nB.baseX - targetBX, nB.baseY - targetBY);
        if (d < bestDist) {
          bestDist = d;
          best = nB;
        }
      }
      if (!best || bestDist > tol) return false;
      usedB.add(best.id);
      aToB.set(nA.id, best.id);
      bToA.set(best.id, nA.id);
    }

    // Complete 1-to-1 mirrored vertex bijection confirmed!
    cA.mirrorPartnerPanel = cB.panelName;
    cB.mirrorPartnerPanel = cA.panelName;
    for (const nA of cA.nodes) {
      nA.crossMirrorNodeId = aToB.get(nA.id);
    }
    for (const nB of cB.nodes) {
      nB.crossMirrorNodeId = bToA.get(nB.id);
    }

    // Match segments under horizontal reflection (reverses CCW orientation: start <-> end)
    for (const segA of cA.segments) {
      const mStart = aToB.get(segA.startNodeId);
      const mEnd = aToB.get(segA.endNodeId);
      if (!mStart || !mEnd) continue;
      const segB = cB.segments.find(
        (s) => s.startNodeId === mEnd && s.endNodeId === mStart,
      );
      if (segB) {
        segA.crossMirrorSegmentId = segB.id;
        segB.crossMirrorSegmentId = segA.id;
      }
    }

    paired.add(nameA);
    paired.add(nameB);
    return true;
  };

  // Pass 1: Explicit left/right name swaps with compatible shapes
  for (const nameA of panelNames) {
    if (paired.has(nameA)) continue;
    const pA = ir.panels[nameA];
    if (!pA) continue;
    const swapped = swapLeftRightName(nameA);
    if (swapped && ir.panels[swapped] && shapesCompatible(pA.shape, ir.panels[swapped].shape)) {
      tryLinkPair(nameA, swapped);
    }
  }

  // Pass 2: Explicit opposite-side pairs for split bodices & trousers (even with custom names)
  for (let i = 0; i < panelNames.length; i += 1) {
    const nameA = panelNames[i];
    if (paired.has(nameA)) continue;
    const pA = ir.panels[nameA];
    if (!pA) continue;
    for (let j = i + 1; j < panelNames.length; j += 1) {
      const nameB = panelNames[j];
      if (paired.has(nameB)) continue;
      const pB = ir.panels[nameB];
      if (!pB) continue;
      const isSplitBodicePair =
        (pA.shape === 'bodice_front_left' && pB.shape === 'bodice_front_right') ||
        (pA.shape === 'bodice_front_right' && pB.shape === 'bodice_front_left');
      const isOppositeTrouserPair =
        (pA.shape === 'trouser_front' || pA.shape === 'trouser_back') &&
        pA.shape === pB.shape &&
        ((pA.metadata?.side === 'left' && pB.metadata?.side === 'right') ||
          (pA.metadata?.side === 'right' && pB.metadata?.side === 'left'));
      if (isSplitBodicePair || isOppositeTrouserPair) {
        if (tryLinkPair(nameA, nameB)) break;
      }
    }
  }
}

/**
 * Pure helper: updates an anchor vertex delta (optionally mirroring across intra-panel
 * AND/OR cross-panel L/R symmetry when `mirrorSymmetry` is enabled).
 */
export function setAnchorNodePosition(
  baseContour: PanelDraftContour,
  overrides: PatternDraftOverrides,
  nodeId: string,
  targetLocalX: number,
  targetLocalY: number,
  mirrorSymmetry: boolean,
  partnerBaseContour?: PanelDraftContour | null,
): PatternDraftOverrides {
  const next = cloneDraftOverrides(overrides);
  const node = baseContour.nodes.find((n) => n.id === nodeId);
  if (!node) return next;

  const panelOv = ensurePanelOverride(next, baseContour.panelName);
  const isCenterMirror = mirrorSymmetry && baseContour.symmetric && node.mirrorNodeId === node.id;
  const dx = isCenterMirror ? 0 : round2(targetLocalX - node.baseX);
  const dy = round2(targetLocalY - node.baseY);

  if (isZeroDelta(dx, dy)) delete panelOv.nodes[nodeId];
  else panelOv.nodes[nodeId] = { dx, dy };

  if (mirrorSymmetry && baseContour.symmetric && node.mirrorNodeId && node.mirrorNodeId !== node.id) {
    const mdx = round2(-dx);
    if (isZeroDelta(mdx, dy)) delete panelOv.nodes[node.mirrorNodeId];
    else panelOv.nodes[node.mirrorNodeId] = { dx: mdx, dy };
  }

  // Cross-panel horizontal mirror sync (e.g. front_left <-> front_right, sleeve_left <-> sleeve_right)
  if (mirrorSymmetry && partnerBaseContour && node.crossMirrorNodeId) {
    const partnerOv = ensurePanelOverride(next, partnerBaseContour.panelName);
    const cdx = round2(-dx);
    if (isZeroDelta(cdx, dy)) delete partnerOv.nodes[node.crossMirrorNodeId];
    else partnerOv.nodes[node.crossMirrorNodeId] = { dx: cdx, dy };

    // If the active piece is ALSO internally symmetric (e.g. sleeve_left <-> sleeve_right),
    // mirror the intra-panel mate onto the partner panel as well so both pieces stay identical!
    if (baseContour.symmetric && node.mirrorNodeId && node.mirrorNodeId !== node.id) {
      const intraMate = baseContour.nodes.find((n) => n.id === node.mirrorNodeId);
      if (intraMate?.crossMirrorNodeId && intraMate.crossMirrorNodeId !== node.crossMirrorNodeId) {
        if (isZeroDelta(dx, dy)) delete partnerOv.nodes[intraMate.crossMirrorNodeId];
        else partnerOv.nodes[intraMate.crossMirrorNodeId] = { dx, dy };
      }
    }
    prunePanelOverride(next, partnerBaseContour.panelName);
  }

  prunePanelOverride(next, baseContour.panelName);
  return next;
}

/**
 * Pure helper: updates a cubic Bézier tangent handle (`c1` or `c2`) on a segment,
 * automatically marking straight edges as curved and optionally mirroring across
 * intra-panel and/or cross-panel L/R symmetry.
 */
export function setSegmentHandlePosition(
  baseContour: PanelDraftContour,
  overrides: PatternDraftOverrides,
  segmentId: string,
  handleSlot: 'c1' | 'c2',
  targetLocalX: number,
  targetLocalY: number,
  mirrorSymmetry: boolean,
  partnerBaseContour?: PanelDraftContour | null,
): PatternDraftOverrides {
  const next = cloneDraftOverrides(overrides);
  const seg = baseContour.segments.find((s) => s.id === segmentId);
  if (!seg) return next;

  const panelOv = ensurePanelOverride(next, baseContour.panelName);
  const startNode = baseContour.nodes.find((n) => n.id === seg.startNodeId)!;
  const endNode = baseContour.nodes.find((n) => n.id === seg.endNodeId)!;
  const startOv = panelOv.nodes[startNode.id] ?? { dx: 0, dy: 0 };
  const endOv = panelOv.nodes[endNode.id] ?? { dx: 0, dy: 0 };

  const prevSeg = panelOv.segments[segmentId] ?? {
    dc1x: 0,
    dc1y: 0,
    dc2x: 0,
    dc2y: 0,
    curved: seg.curved,
  };

  let dValX = 0;
  let dValY = 0;
  if (handleSlot === 'c1') {
    dValX = round2(targetLocalX - (seg.baseC1.x + startOv.dx));
    dValY = round2(targetLocalY - (seg.baseC1.y + startOv.dy));
    prevSeg.dc1x = dValX;
    prevSeg.dc1y = dValY;
  } else {
    dValX = round2(targetLocalX - (seg.baseC2.x + endOv.dx));
    dValY = round2(targetLocalY - (seg.baseC2.y + endOv.dy));
    prevSeg.dc2x = dValX;
    prevSeg.dc2y = dValY;
  }
  prevSeg.curved = true;
  panelOv.segments[segmentId] = prevSeg;

  if (mirrorSymmetry && baseContour.symmetric && seg.mirrorSegmentId) {
    const mirrorId = seg.mirrorSegmentId;
    if (mirrorId === segmentId) {
      // Self-symmetric edge (neckline, hem, waist, cuff, top, bottom): c1 <-> c2 with (-dx, +dy)
      if (handleSlot === 'c1') {
        prevSeg.dc2x = round2(-dValX);
        prevSeg.dc2y = dValY;
      } else {
        prevSeg.dc1x = round2(-dValX);
        prevSeg.dc1y = dValY;
      }
      panelOv.segments[segmentId] = prevSeg;
    } else {
      const mate = baseContour.segments.find((s) => s.id === mirrorId);
      if (mate) {
        const mateOv = panelOv.segments[mirrorId] ?? {
          dc1x: 0,
          dc1y: 0,
          dc2x: 0,
          dc2y: 0,
          curved: mate.curved,
        };
        // Reversed CCW pairing: side_right.c1 <-> side_left.c2 and side_right.c2 <-> side_left.c1
        if (handleSlot === 'c1') {
          mateOv.dc2x = round2(-dValX);
          mateOv.dc2y = dValY;
        } else {
          mateOv.dc1x = round2(-dValX);
          mateOv.dc1y = dValY;
        }
        mateOv.curved = true;
        panelOv.segments[mirrorId] = mateOv;
      }
    }
  }

  // Cross-panel horizontal mirror sync (reversed CCW direction: c1 <-> c2 with (-dx, +dy))
  if (mirrorSymmetry && partnerBaseContour && seg.crossMirrorSegmentId) {
    const partnerOv = ensurePanelOverride(next, partnerBaseContour.panelName);
    const pSeg = partnerBaseContour.segments.find((s) => s.id === seg.crossMirrorSegmentId);
    if (pSeg) {
      const pSegOv = partnerOv.segments[pSeg.id] ?? {
        dc1x: 0,
        dc1y: 0,
        dc2x: 0,
        dc2y: 0,
        curved: pSeg.curved,
      };
      if (handleSlot === 'c1') {
        pSegOv.dc2x = round2(-dValX);
        pSegOv.dc2y = dValY;
      } else {
        pSegOv.dc1x = round2(-dValX);
        pSegOv.dc1y = dValY;
      }
      // If active segment is also self-symmetric (e.g. cuff on sleeve_left <-> sleeve_right), mirror both slots
      if (baseContour.symmetric && seg.mirrorSegmentId === segmentId) {
        if (handleSlot === 'c1') {
          pSegOv.dc1x = dValX;
          pSegOv.dc1y = dValY;
        } else {
          pSegOv.dc2x = dValX;
          pSegOv.dc2y = dValY;
        }
      }
      pSegOv.curved = true;
      partnerOv.segments[pSeg.id] = pSegOv;
    }

    if (baseContour.symmetric && seg.mirrorSegmentId && seg.mirrorSegmentId !== segmentId) {
      const intraMate = baseContour.segments.find((s) => s.id === seg.mirrorSegmentId);
      const pIntra = intraMate?.crossMirrorSegmentId
        ? partnerBaseContour.segments.find((s) => s.id === intraMate.crossMirrorSegmentId)
        : undefined;
      if (pIntra && pIntra.id !== seg.crossMirrorSegmentId) {
        const pIntraOv = partnerOv.segments[pIntra.id] ?? {
          dc1x: 0,
          dc1y: 0,
          dc2x: 0,
          dc2y: 0,
          curved: pIntra.curved,
        };
        if (handleSlot === 'c1') {
          pIntraOv.dc1x = dValX;
          pIntraOv.dc1y = dValY;
        } else {
          pIntraOv.dc2x = dValX;
          pIntraOv.dc2y = dValY;
        }
        pIntraOv.curved = true;
        partnerOv.segments[pIntra.id] = pIntraOv;
      }
    }

    prunePanelOverride(next, partnerBaseContour.panelName);
  }

  prunePanelOverride(next, baseContour.panelName);
  return next;
}

/**
 * Pure helper: updates a dart's apex position or intake width, optionally mirroring L/R paired darts.
 */
export function setDartGeometryEdit(
  baseContour: PanelDraftContour,
  overrides: PatternDraftOverrides,
  dartName: string,
  edit: {
    targetApexX?: number;
    targetApexY?: number;
    targetBaseX?: number;
    targetBaseY?: number;
    targetWidthMm?: number;
  },
  mirrorSymmetry: boolean,
): PatternDraftOverrides {
  const next = cloneDraftOverrides(overrides);
  const dart = baseContour.darts.find((d) => d.name === dartName);
  if (!dart) return next;

  const panelOv = ensurePanelOverride(next, baseContour.panelName);
  const prev = panelOv.darts[dartName] ?? {
    dBaseX: 0,
    dBaseY: 0,
    dApexX: 0,
    dApexY: 0,
    dWidthMm: 0,
  };

  // Compute deltas relative to current base dart (since baseContour passed here is the un-overridden base!)
  const dBaseX = edit.targetBaseX !== undefined ? round2(edit.targetBaseX - dart.baseX) : prev.dBaseX;
  const dBaseY = edit.targetBaseY !== undefined ? round2(edit.targetBaseY - dart.baseY) : prev.dBaseY;
  const dApexX = edit.targetApexX !== undefined ? round2(edit.targetApexX - dart.apexX) : prev.dApexX;
  const dApexY = edit.targetApexY !== undefined ? round2(edit.targetApexY - dart.apexY) : prev.dApexY;
  const dWidthMm =
    edit.targetWidthMm !== undefined
      ? round2(Math.max(4, Math.min(80, edit.targetWidthMm)) - dart.widthMm)
      : prev.dWidthMm;

  panelOv.darts[dartName] = { dBaseX, dBaseY, dApexX, dApexY, dWidthMm };

  if (mirrorSymmetry && baseContour.symmetric && dart.mirrorDartName) {
    panelOv.darts[dart.mirrorDartName] = {
      dBaseX: round2(-dBaseX),
      dBaseY,
      dApexX: round2(-dApexX),
      dApexY,
      dWidthMm,
    };
  }

  prunePanelOverride(next, baseContour.panelName);
  return next;
}

/**
 * Applies all active non-destructive Draft overrides directly into a compiled `LunarIr`
 * BEFORE `'lunar/compiled'` fires — so CDT meshing, 3D drape, physics, SVG, DXF, and PDF
 * all stay 100% single-source-of-truth synchronized with your hand-drafted curves & darts.
 */
export function applyDraftOverridesToIr(ir: LunarIr, overrides: PatternDraftOverrides): void {
  const panelNames = Object.keys(overrides.panels);
  if (panelNames.length === 0) return;

  let anyApplied = false;

  for (const panelName of panelNames) {
    const panel = ir.panels[panelName];
    const panelOv = overrides.panels[panelName];
    if (!panel || !panelOv) continue;
    if (!hasAnyDraftOverrides(overrides, panelName)) continue;

    const contour = extractPanelDraftContour(ir, panelName, panelOv);
    if (!contour) continue;
    anyApplied = true;

    const nodeMap = new Map(contour.nodes.map((n) => [n.id, n]));
    const ox = contour.originX;
    const oy = contour.originY;

    // 1. Resample all segments into sheet coordinates & update namedEdges
    const sampledById = new Map<string, Point2D[]>();
    const newNamedEdges: Record<string, Point2D[]> = { ...(panel.namedEdges ?? {}) };

    for (const seg of contour.segments) {
      const start = nodeMap.get(seg.startNodeId)!;
      const end = nodeMap.get(seg.endNodeId)!;
      const localPts = sampleDraftSegment(
        start,
        end,
        seg.c1,
        seg.c2,
        seg.curved,
        seg.sampleSteps,
      );
      const sheetPts = localPts.map((p) => ({ x: p.x + ox, y: p.y + oy }));
      sampledById.set(seg.id, sheetPts);
      newNamedEdges[seg.edgeName] = sheetPts;
      for (const alias of seg.aliases) {
        newNamedEdges[alias] = sheetPts;
      }
    }

    for (const comp of contour.compositeEdges) {
      const merged: Point2D[] = [];
      for (let i = 0; i < comp.segmentIds.length; i += 1) {
        const pts = sampledById.get(comp.segmentIds[i]);
        if (!pts) continue;
        if (i === 0) merged.push(...pts);
        else merged.push(...pts.slice(1));
      }
      if (merged.length >= 2) {
        newNamedEdges[comp.name] = dedupeAdjacent(merged);
      }
    }

    // 2. Assemble closed CCW sew/cut outline while tracking semantic edge ownership per vertex
    const rawLoop: Point2D[] = [];
    const rawEdgeOwners: string[] = [];
    for (let i = 0; i < contour.segments.length; i += 1) {
      const seg = contour.segments[i];
      const pts = sampledById.get(seg.id) ?? [];
      if (pts.length < 2) continue;
      // Each segment contributes vertices pts[0 .. pts.length - 2] whose outgoing edge belongs to seg.edgeName
      for (let j = 0; j < pts.length - 1; j += 1) {
        const pt = pts[j];
        if (rawLoop.length === 0 || distance2D(rawLoop[rawLoop.length - 1], pt) > 1e-6) {
          rawLoop.push(pt);
          rawEdgeOwners.push(seg.edgeName);
        }
      }
    }
    if (rawLoop.length > 2 && distance2D(rawLoop[0], rawLoop[rawLoop.length - 1]) <= 1e-6) {
      rawLoop.pop();
      rawEdgeOwners.pop();
    }
    const cleanLoop = rawLoop;
    if (cleanLoop.length < 3) continue;

    panel.namedEdges = newNamedEdges;
    if (panel.seamAllowanceMm && panel.seamAllowanceMm > 0) {
      panel.sewOutline = cleanLoop;
      panel.outline = offsetPolygon(cleanLoop, panel.seamAllowanceMm);
    } else {
      panel.outline = cleanLoop;
      if (panel.sewOutline) panel.sewOutline = cleanLoop;
    }

    const origPanelHeight = panel.height;
    const b = boundsOfPointSets([panel.sewOutline ?? panel.outline]);
    panel.width = Math.max(1, round2(b.maxX - b.minX));
    panel.height = Math.max(1, round2(b.maxY - b.minY));
    panel.area = polygonArea(panel.outline);

    // 3. Re-sync every path referencing this panel's named edges (preserving original direction!)
    for (const pathObj of Object.values(ir.paths)) {
      if (pathObj.panel !== panelName) continue;
      if (pathObj.edge && newNamedEdges[pathObj.edge] && newNamedEdges[pathObj.edge].length >= 2) {
        const cand = newNamedEdges[pathObj.edge];
        const oldPts = pathObj.points;
        let reversed = false;
        if (oldPts.length >= 2) {
          const sameDir =
            distance2D(oldPts[0], cand[0]) +
            distance2D(oldPts[oldPts.length - 1], cand[cand.length - 1]);
          const flipDir =
            distance2D(oldPts[0], cand[cand.length - 1]) +
            distance2D(oldPts[oldPts.length - 1], cand[0]);
          reversed = flipDir < sameDir;
        }
        pathObj.points = reversed
          ? [...cand].reverse().map((p) => ({ ...p }))
          : cand.map((p) => ({ ...p }));
      } else if (pathObj.kind === 'inset_open_perimeter' && pathObj.inset && pathObj.inset > 0) {
        // Semantically exclude the open-mouth edge (`top` for `max_y`, `bottom` for `min_y`)
        // using segment ownership recorded from `contour.segments`, so tilting or curving mouth
        // vertices NEVER causes stitch holes to bridge across the bag opening.
        const openSide = String(pathObj.metadata?.openSide ?? 'max_y');
        const openEdgeName = openSide === 'min_y' ? 'bottom' : 'top';
        const netOffsetMm = (panel.seamAllowanceMm ?? 0) - pathObj.inset;
        const n = cleanLoop.length;

        // Compute 1-to-1 vertex-indexed inset polygon directly against `cleanLoop`
        // (preserving exact vertex index correspondence with `rawEdgeOwners`).
        let signedArea2 = 0;
        for (let i = 0; i < n; i += 1) {
          const a = cleanLoop[i];
          const b = cleanLoop[(i + 1) % n];
          signedArea2 += a.x * b.y - b.x * a.y;
        }
        const ccwSign = signedArea2 >= 0 ? 1 : -1;
        const insetVerts: Point2D[] = [];
        for (let i = 0; i < n; i += 1) {
          const prev = cleanLoop[(i - 1 + n) % n];
          const curr = cleanLoop[i];
          const next = cleanLoop[(i + 1) % n];
          const e1x = curr.x - prev.x;
          const e1y = curr.y - prev.y;
          const l1 = Math.hypot(e1x, e1y) || 1;
          const e2x = next.x - curr.x;
          const e2y = next.y - curr.y;
          const l2 = Math.hypot(e2x, e2y) || 1;
          const n1x = (ccwSign * e1y) / l1;
          const n1y = (-ccwSign * e1x) / l1;
          const n2x = (ccwSign * e2y) / l2;
          const n2y = (-ccwSign * e2x) / l2;
          let bx = n1x + n2x;
          let by = n1y + n2y;
          const bl = Math.hypot(bx, by);
          if (bl < 1e-6) {
            insetVerts.push({ x: curr.x + n1x * netOffsetMm, y: curr.y + n1y * netOffsetMm });
          } else {
            bx /= bl;
            by /= bl;
            const dot = Math.max(0.35, bx * n1x + by * n1y);
            const scale = Math.min(2.5, 1 / dot) * netOffsetMm;
            insetVerts.push({ x: curr.x + bx * scale, y: curr.y + by * scale });
          }
        }

        const isSemanticOpenEdge = (i: number): boolean => rawEdgeOwners[i] === openEdgeName;
        let openStart = -1;
        for (let i = 0; i < n; i += 1) {
          if (isSemanticOpenEdge(i)) {
            openStart = i;
            break;
          }
        }
        // Fallback for non-standard contours without named top/bottom edge: pick edge with extreme average Y
        if (openStart < 0) {
          let bestVal = openSide === 'min_y' ? Infinity : -Infinity;
          for (let i = 0; i < n; i += 1) {
            const avgY = 0.5 * (insetVerts[i].y + insetVerts[(i + 1) % n].y);
            if (openSide === 'min_y' ? avgY < bestVal : avgY > bestVal) {
              bestVal = avgY;
              openStart = i;
            }
          }
        }

        let openChain: Point2D[] = [];
        if (openStart >= 0) {
          const hasSemantic = isSemanticOpenEdge(openStart);
          let runStart = openStart;
          let runEnd = openStart;
          if (hasSemantic) {
            while (
              isSemanticOpenEdge((runStart - 1 + n) % n) &&
              (runStart - 1 + n) % n !== openStart
            ) {
              runStart = (runStart - 1 + n) % n;
            }
            while (
              isSemanticOpenEdge((runEnd + 1) % n) &&
              (runEnd + 1) % n !== runStart
            ) {
              runEnd = (runEnd + 1) % n;
            }
          }
          const chainStartVertex = (runEnd + 1) % n;
          const chainEndVertex = runStart;
          let cur = chainStartVertex;
          openChain.push({ ...insetVerts[cur] });
          let guard = 0;
          while (cur !== chainEndVertex && guard < n) {
            cur = (cur + 1) % n;
            openChain.push({ ...insetVerts[cur] });
            guard += 1;
          }
        }

        openChain = dedupeAdjacent(openChain);
        // Clip openChain cleanly against explicit `regionMinY` / `regionMaxY` bounds (e.g. flap facing setback)
        // so dragging panel corners outside the facing region NEVER spills stitch holes below/above the region!
        const clipPolylineY = (pts: Point2D[], boundY: number, keepAbove: boolean): Point2D[] => {
          if (pts.length < 2) return pts;
          const inside = (y: number) => (keepAbove ? y >= boundY - 1e-6 : y <= boundY + 1e-6);
          const out: Point2D[] = [];
          for (let i = 0; i < pts.length - 1; i += 1) {
            const a = pts[i];
            const b = pts[i + 1];
            const inA = inside(a.y);
            const inB = inside(b.y);
            if (inA && out.length === 0) out.push({ ...a });
            if (inA && inB) {
              out.push({ ...b });
            } else if (inA && !inB) {
              const t = (boundY - a.y) / (b.y - a.y);
              out.push({ x: a.x + (b.x - a.x) * t, y: boundY });
            } else if (!inA && inB) {
              const t = (boundY - a.y) / (b.y - a.y);
              const cross = { x: a.x + (b.x - a.x) * t, y: boundY };
              if (out.length === 0 || distance2D(out[out.length - 1], cross) > 1e-6) {
                out.push(cross);
              }
              out.push({ ...b });
            }
          }
          return dedupeAdjacent(out);
        };
        const hasExplicitMinY = pathObj.metadata?.hasExplicitRegionMinY === true;
        const hasExplicitMaxY = pathObj.metadata?.hasExplicitRegionMaxY === true;
        const basePanelH =
          typeof pathObj.metadata?.basePanelHeight === 'number'
            ? pathObj.metadata.basePanelHeight
            : origPanelHeight;
        const rawRegMinY = Number(pathObj.metadata?.regionMinY ?? 0);
        const rawRegMaxY =
          pathObj.metadata?.regionMaxY !== undefined ? Number(pathObj.metadata.regionMaxY) : null;
        if (Number.isFinite(rawRegMinY) && (hasExplicitMinY || rawRegMinY > 1e-6)) {
          openChain = clipPolylineY(openChain, oy + rawRegMinY + pathObj.inset, true);
        }
        if (
          rawRegMaxY !== null &&
          Number.isFinite(rawRegMaxY) &&
          (hasExplicitMaxY || rawRegMaxY < basePanelH - 1e-6)
        ) {
          openChain = clipPolylineY(openChain, oy + rawRegMaxY - pathObj.inset, false);
        }

        if (openChain.length >= 2) {
          const oldPts = pathObj.points;
          if (oldPts.length >= 2) {
            const sameDir =
              distance2D(oldPts[0], openChain[0]) +
              distance2D(oldPts[oldPts.length - 1], openChain[openChain.length - 1]);
            const flipDir =
              distance2D(oldPts[0], openChain[openChain.length - 1]) +
              distance2D(oldPts[oldPts.length - 1], openChain[0]);
            if (flipDir < sameDir) {
              openChain = [...openChain].reverse();
            }
          }
          pathObj.points = openChain;
        }
      }
    }

    // 3b. Re-sync auto-synthesized `attach_guide` stitch marks on host panels when an attached patch/pocket is drafted!
    if (panel.surfaceAttachment) {
      const att = panel.surfaceAttachment;
      const host = ir.panels[att.hostPanel];
      if (host) {
        const patchBounds = boundsOfPointSets([panel.sewOutline ?? panel.outline]);
        const pCx = (patchBounds.minX + patchBounds.maxX) * 0.5;
        const pCy = (patchBounds.minY + patchBounds.maxY) * 0.5;
        const hostOriginX = host.x + att.xMm;
        const hostOriginY = host.y + att.yMm;
        const rotRad = ((att.rotationDeg ?? 0) * Math.PI) / 180;
        const cosR = Math.cos(rotRad);
        const sinR = Math.sin(rotRad);
        for (const pathObj of Object.values(ir.paths)) {
          if (pathObj.kind !== 'attach_guide' || pathObj.metadata?.attachedPanel !== panelName) continue;
          const edgeName = String(pathObj.metadata?.attachedEdge ?? '');
          const edgePts = newNamedEdges[edgeName];
          if (!edgePts || edgePts.length < 2) continue;
          pathObj.points = edgePts.map((pt) => {
            const dx = pt.x - pCx;
            const dy = pt.y - pCy;
            return {
              x: Number((hostOriginX + dx * cosR - dy * sinR).toFixed(3)),
              y: Number((hostOriginY + dx * sinR + dy * cosR).toFixed(3)),
            };
          });
        }
      }
    }

    // 4. Re-sync edited darts on this panel
    const apparelExt = ir.extensions.apparel as
      | {
          darts?: Record<string, CompiledDartLike>;
          notches?: Record<
            string,
            {
              name: string;
              panel: string;
              edge?: string;
              fraction?: number;
              distanceMm?: number;
              point: Point2D;
              inwardTip: Point2D;
              depthMm: number;
              tangentRad: number;
            }
          >;
        }
      | undefined;

    if (apparelExt?.darts && Object.keys(panelOv.darts).length > 0) {
      for (const editedDart of contour.darts) {
        const target = apparelExt.darts[editedDart.name];
        if (!target) continue;
        const base: Point2D = { x: ox + editedDart.baseX, y: oy + editedDart.baseY };
        const apex: Point2D = { x: ox + editedDart.apexX, y: oy + editedDart.apexY };
        const dx = apex.x - base.x;
        const dy = apex.y - base.y;
        const len = Math.max(10, Math.hypot(dx, dy));
        const angle = Math.atan2(dy, dx);
        const perpX = -Math.sin(angle);
        const perpY = Math.cos(angle);
        target.base = base;
        target.apex = apex;
        target.widthMm = editedDart.widthMm;
        target.lengthMm = len;
        target.angleRad = angle;
        target.legLeft = {
          x: base.x + perpX * (editedDart.widthMm / 2),
          y: base.y + perpY * (editedDart.widthMm / 2),
        };
        target.legRight = {
          x: base.x - perpX * (editedDart.widthMm / 2),
          y: base.y - perpY * (editedDart.widthMm / 2),
        };
      }
    }

    // 5. Re-sync notches sitting on edited edges:
    // Preserve semantic `fraction` (e.g. 50% midpoint) or explicit `distanceMm` from the compiled notch;
    // fall back to continuous polyline projection only when neither is recorded.
    if (apparelExt?.notches) {
      for (const notch of Object.values(apparelExt.notches)) {
        if (notch.panel !== panelName || !notch.edge) continue;
        const edgePts = newNamedEdges[notch.edge];
        if (!edgePts || edgePts.length < 2) continue;
        const metrics = polylineMetrics(edgePts);
        let bestStation: number;
        if (typeof notch.fraction === 'number' && Number.isFinite(notch.fraction)) {
          bestStation = Math.max(0, Math.min(metrics.length, notch.fraction * metrics.length));
        } else if (typeof notch.distanceMm === 'number' && Number.isFinite(notch.distanceMm)) {
          bestStation = Math.max(0, Math.min(metrics.length, notch.distanceMm));
        } else {
          let bestDist = Infinity;
          bestStation = metrics.length * 0.5;
          for (let i = 0; i < edgePts.length - 1; i += 1) {
            const a = edgePts[i];
            const b = edgePts[i + 1];
            const abx = b.x - a.x;
            const aby = b.y - a.y;
            const segLenSq = abx * abx + aby * aby;
            const t =
              segLenSq > 1e-9
                ? Math.max(0, Math.min(1, ((notch.point.x - a.x) * abx + (notch.point.y - a.y) * aby) / segLenSq))
                : 0;
            const projX = a.x + abx * t;
            const projY = a.y + aby * t;
            const d = Math.hypot(notch.point.x - projX, notch.point.y - projY);
            if (d < bestDist) {
              bestDist = d;
              bestStation = metrics.cumulative[i] + Math.sqrt(segLenSq) * t;
            }
          }
        }
        const sampled = pointAtDistance(metrics, bestStation);
        const nx = -Math.sin(sampled.tangent);
        const ny = Math.cos(sampled.tangent);
        notch.point = { x: sampled.x, y: sampled.y };
        notch.inwardTip = {
          x: sampled.x + nx * notch.depthMm,
          y: sampled.y + ny * notch.depthMm,
        };
        notch.tangentRad = sampled.tangent;
      }
    }
  }

  // 6. Recompute total BOM cut area & seam tolerance metadata
  if (anyApplied) {
    let totalCutArea = 0;
    for (const p of Object.values(ir.panels)) {
      totalCutArea += p.area;
    }
    ir.bom.cutAreaMm2 = totalCutArea;
  }
}
