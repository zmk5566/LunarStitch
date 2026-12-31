import type { Point2D, QuadPoints } from './homography.ts';

export const PROJECTOR_CALIBRATION_SCHEMA = 'lunarstitch.projector-calibration/1' as const;
export const PROJECTOR_NEST_SCHEMA = 'lunarstitch.projector-nest/1' as const;
export const PROJECTOR_CALIBRATION_VFS_PATH = '/workspace/projector/calibration.json';

export type ProjectorUnit = 'mm' | 'in';
export type ProjectorContrastTheme = 'dark-fabric' | 'light-fabric' | 'blueprint-cyan';

export interface CuttingMatPreset {
  id: string;
  label: string;
  widthMm: number;
  heightMm: number;
  defaultUnit: ProjectorUnit;
}

export const CUTTING_MAT_PRESETS: CuttingMatPreset[] = [
  { id: 'a1-metric', label: 'A1 Mat (900 × 600 mm)', widthMm: 900, heightMm: 600, defaultUnit: 'mm' },
  { id: 'a2-metric', label: 'A2 Mat (600 × 450 mm)', widthMm: 600, heightMm: 450, defaultUnit: 'mm' },
  { id: 'a3-metric', label: 'A3 Mat (450 × 300 mm)', widthMm: 450, heightMm: 300, defaultUnit: 'mm' },
  { id: 'us-24x36', label: '36" × 24" Mat (Imperial)', widthMm: 914.4, heightMm: 609.6, defaultUnit: 'in' },
  { id: 'us-18x24', label: '24" × 18" Mat (Imperial)', widthMm: 609.6, heightMm: 457.2, defaultUnit: 'in' },
  { id: 'a4-desk', label: 'A4 Test Sheet (297 × 210 mm)', widthMm: 297, heightMm: 210, defaultUnit: 'mm' },
];

export interface ProjectorCalibration {
  schemaVersion: typeof PROJECTOR_CALIBRATION_SCHEMA;
  presetId: string;
  matWidthMm: number;
  matHeightMm: number;
  unit: ProjectorUnit;
  /** Normalized 4-point corners [TL, TR, BR, BL] in [0..1] of projector viewport dimensions. */
  cornersNorm: [Point2D, Point2D, Point2D, Point2D];
  calibratedViewport: { width: number; height: number } | null;
  calibratedAt: number | null;
}

export interface ProjectorPiecePlacement {
  xMm: number;
  yMm: number;
  rotationDeg: number;
  mirrorX: boolean;
  mirrorY: boolean;
  hidden: boolean;
}

export interface ProjectorScarMarker {
  id: string;
  xMm: number;
  yMm: number;
  radiusMm: number;
  label?: string;
}

export interface ProjectorNestState {
  schemaVersion: typeof PROJECTOR_NEST_SCHEMA;
  pieces: Record<string, ProjectorPiecePlacement>;
  scars: ProjectorScarMarker[];
  /** When set to a panel name, projects ONLY that piece centered on the mat (null = All Pieces). */
  focusedPanel?: string | null;
  /** Viewport millimeter pan offset for shifting oversized pieces across smaller cutting mats. */
  panXMm?: number;
  panYMm?: number;
  theme: ProjectorContrastTheme;
  lineWidthPx: number;
  showRulerGrid: boolean;
  seamMatchColors: boolean;
  grainLock: boolean;
  visibleLayers: Record<string, boolean>;
}

export const DEFAULT_PROJECTOR_LAYERS: Record<string, boolean> = {
  CUT: true,
  SEW_LINE: true,
  STITCH_MARK: true,
  EDGE_FINISH: true,
  FOLD_LINES: true,
  ZIPPER: true,
  PUNCH: true,
  DART: true,
  NOTCH: true,
  GRAINLINE: true,
  HARDWARE: true,
  EMBELLISH: true,
};

export function createDefaultCalibration(presetId = 'a2-metric'): ProjectorCalibration {
  const preset = CUTTING_MAT_PRESETS.find((p) => p.id === presetId) ?? CUTTING_MAT_PRESETS[1];
  return {
    schemaVersion: PROJECTOR_CALIBRATION_SCHEMA,
    presetId: preset.id,
    matWidthMm: preset.widthMm,
    matHeightMm: preset.heightMm,
    unit: preset.defaultUnit,
    cornersNorm: [
      { x: 0.14, y: 0.12 },
      { x: 0.86, y: 0.12 },
      { x: 0.86, y: 0.88 },
      { x: 0.14, y: 0.88 },
    ],
    calibratedViewport: null,
    calibratedAt: null,
  };
}

export function createDefaultNestState(): ProjectorNestState {
  return {
    schemaVersion: PROJECTOR_NEST_SCHEMA,
    pieces: {},
    scars: [],
    focusedPanel: null,
    panXMm: 0,
    panYMm: 0,
    theme: 'dark-fabric',
    lineWidthPx: 2.2,
    showRulerGrid: true,
    seamMatchColors: true,
    grainLock: true,
    visibleLayers: { ...DEFAULT_PROJECTOR_LAYERS },
  };
}

export function cornersNormToPx(
  cornersNorm: QuadPoints,
  viewportWidth: number,
  viewportHeight: number,
): [Point2D, Point2D, Point2D, Point2D] {
  return [
    { x: cornersNorm[0].x * viewportWidth, y: cornersNorm[0].y * viewportHeight },
    { x: cornersNorm[1].x * viewportWidth, y: cornersNorm[1].y * viewportHeight },
    { x: cornersNorm[2].x * viewportWidth, y: cornersNorm[2].y * viewportHeight },
    { x: cornersNorm[3].x * viewportWidth, y: cornersNorm[3].y * viewportHeight },
  ];
}

export function parseProjectorCalibration(raw: string): ProjectorCalibration {
  try {
    const parsed = JSON.parse(raw) as Partial<ProjectorCalibration>;
    if (
      parsed &&
      parsed.schemaVersion === PROJECTOR_CALIBRATION_SCHEMA &&
      typeof parsed.matWidthMm === 'number' &&
      parsed.matWidthMm > 20 &&
      typeof parsed.matHeightMm === 'number' &&
      parsed.matHeightMm > 20 &&
      Array.isArray(parsed.cornersNorm) &&
      parsed.cornersNorm.length === 4 &&
      parsed.cornersNorm.every(
        (c) =>
          c &&
          typeof c.x === 'number' &&
          Number.isFinite(c.x) &&
          typeof c.y === 'number' &&
          Number.isFinite(c.y),
      )
    ) {
      return {
        schemaVersion: PROJECTOR_CALIBRATION_SCHEMA,
        presetId: typeof parsed.presetId === 'string' ? parsed.presetId : 'custom',
        matWidthMm: parsed.matWidthMm,
        matHeightMm: parsed.matHeightMm,
        unit: parsed.unit === 'in' ? 'in' : 'mm',
        cornersNorm: [
          { x: parsed.cornersNorm[0].x, y: parsed.cornersNorm[0].y },
          { x: parsed.cornersNorm[1].x, y: parsed.cornersNorm[1].y },
          { x: parsed.cornersNorm[2].x, y: parsed.cornersNorm[2].y },
          { x: parsed.cornersNorm[3].x, y: parsed.cornersNorm[3].y },
        ],
        calibratedViewport:
          parsed.calibratedViewport &&
          typeof parsed.calibratedViewport.width === 'number' &&
          typeof parsed.calibratedViewport.height === 'number'
            ? {
                width: parsed.calibratedViewport.width,
                height: parsed.calibratedViewport.height,
              }
            : null,
        calibratedAt: typeof parsed.calibratedAt === 'number' ? parsed.calibratedAt : null,
      };
    }
  } catch {
    // Fallback to clean default calibration
  }
  return createDefaultCalibration();
}

export function parseProjectorNestState(raw: string): ProjectorNestState {
  const def = createDefaultNestState();
  try {
    const parsed = JSON.parse(raw) as Partial<ProjectorNestState>;
    if (parsed && parsed.schemaVersion === PROJECTOR_NEST_SCHEMA) {
      return {
        schemaVersion: PROJECTOR_NEST_SCHEMA,
        pieces: parsed.pieces && typeof parsed.pieces === 'object' ? parsed.pieces : {},
        scars: Array.isArray(parsed.scars)
          ? parsed.scars.filter(
              (s): s is ProjectorScarMarker =>
                Boolean(
                  s &&
                    typeof s.id === 'string' &&
                    typeof s.xMm === 'number' &&
                    typeof s.yMm === 'number' &&
                    typeof s.radiusMm === 'number',
                ),
            )
          : [],
        focusedPanel:
          typeof parsed.focusedPanel === 'string' && parsed.focusedPanel.trim()
            ? parsed.focusedPanel.trim()
            : null,
        panXMm:
          typeof parsed.panXMm === 'number' && Number.isFinite(parsed.panXMm)
            ? Number(parsed.panXMm.toFixed(1))
            : 0,
        panYMm:
          typeof parsed.panYMm === 'number' && Number.isFinite(parsed.panYMm)
            ? Number(parsed.panYMm.toFixed(1))
            : 0,
        theme:
          parsed.theme === 'light-fabric' || parsed.theme === 'blueprint-cyan'
            ? parsed.theme
            : 'dark-fabric',
        lineWidthPx:
          typeof parsed.lineWidthPx === 'number' && Number.isFinite(parsed.lineWidthPx)
            ? Math.min(6, Math.max(0.8, parsed.lineWidthPx))
            : def.lineWidthPx,
        showRulerGrid: parsed.showRulerGrid !== false,
        seamMatchColors: parsed.seamMatchColors !== false,
        grainLock: parsed.grainLock !== false,
        visibleLayers: {
          ...DEFAULT_PROJECTOR_LAYERS,
          ...(parsed.visibleLayers && typeof parsed.visibleLayers === 'object'
            ? parsed.visibleLayers
            : {}),
        },
      };
    }
  } catch {
    // Fallback cleanly
  }
  return def;
}

/**
 * Deterministic shelf-packing auto-nester placing all pattern pieces neatly inside
 * the physical cutting mat in true millimeters (with clean clearance margins).
 */
export function computeAutoNestLayout(
  pieces: Array<{ panelName: string; widthMm: number; heightMm: number }>,
  matWidthMm: number,
  matHeightMm: number,
  gapMm = 20,
): Record<string, ProjectorPiecePlacement> {
  const sorted = [...pieces].sort((a, b) => b.heightMm - a.heightMm || b.widthMm - a.widthMm);
  const out: Record<string, ProjectorPiecePlacement> = {};
  const margin = Math.max(16, Math.min(28, matWidthMm * 0.035));
  const usableW = Math.max(120, matWidthMm - margin * 2);

  let curX = margin;
  let curY = margin;
  let shelfH = 0;

  for (const piece of sorted) {
    const w = Math.max(12, piece.widthMm);
    const h = Math.max(12, piece.heightMm);
    if (curX > margin && curX - margin + w > usableW) {
      curX = margin;
      curY += shelfH + gapMm;
      shelfH = 0;
    }
    out[piece.panelName] = {
      xMm: Number((curX + w * 0.5).toFixed(1)),
      yMm: Number((curY + h * 0.5).toFixed(1)),
      rotationDeg: 0,
      mirrorX: false,
      mirrorY: false,
      hidden: false,
    };
    curX += w + gapMm;
    if (h > shelfH) shelfH = h;
  }

  // Center the packed block gently inside the mat when it fits cleanly within matHeightMm
  const totalUsedH = curY + shelfH + margin;
  if (totalUsedH < matHeightMm) {
    const shiftY = (matHeightMm - totalUsedH) * 0.5;
    for (const placement of Object.values(out)) {
      placement.yMm = Number((placement.yMm + shiftY).toFixed(1));
    }
  }

  return out;
}

/**
 * Exact Euclidean distance (mm) from a cutting-mat point to an oriented pattern-piece
 * bounding rectangle centered at (centerXMm, centerYMm) and rotated by SVG `rotationDeg`.
 * Returns 0 when the point lies inside or on the boundary of the rotated rectangle.
 */
export function distanceOrientedRectToPoint(
  widthMm: number,
  heightMm: number,
  centerXMm: number,
  centerYMm: number,
  rotationDeg: number,
  pointXMm: number,
  pointYMm: number,
): number {
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = pointXMm - centerXMm;
  const dy = pointYMm - centerYMm;
  // Inverse of SVG `translate(centerXMm, centerYMm) rotate(rotationDeg)`
  const localX = dx * cos + dy * sin;
  const localY = -dx * sin + dy * cos;
  const qx = Math.max(0, Math.abs(localX) - widthMm * 0.5);
  const qy = Math.max(0, Math.abs(localY) - heightMm * 0.5);
  return Math.hypot(qx, qy);
}

/**
 * Exact oriented-rectangle vs circle overlap check in physical cutting-mat millimetres.
 * Prevents axis-aligned bounding-box inflation false positives on rotated slender pieces.
 */
export function doesOrientedRectOverlapCircle(
  widthMm: number,
  heightMm: number,
  centerXMm: number,
  centerYMm: number,
  rotationDeg: number,
  circleXMm: number,
  circleYMm: number,
  radiusMm: number,
  extraMarginMm = 0,
): boolean {
  return (
    distanceOrientedRectToPoint(
      widthMm,
      heightMm,
      centerXMm,
      centerYMm,
      rotationDeg,
      circleXMm,
      circleYMm,
    ) <
    radiusMm + extraMarginMm
  );
}

/**
 * Computes a minimal cutting-mat shift (xMm, yMm) that moves an oriented pattern piece
 * clear of a circular scar marker by `clearanceMm` when within `triggerMarginMm`.
 * Returns null if the piece is already clear of the scar.
 */
export function computeOrientedRectScarAvoidanceShift(
  widthMm: number,
  heightMm: number,
  centerXMm: number,
  centerYMm: number,
  rotationDeg: number,
  scar: Pick<ProjectorScarMarker, 'xMm' | 'yMm' | 'radiusMm'>,
  matWidthMm: number,
  matHeightMm: number,
  triggerMarginMm = 8,
  clearanceMm = 14,
): { xMm: number; yMm: number } | null {
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = scar.xMm - centerXMm;
  const dy = scar.yMm - centerYMm;
  const localX = dx * cos + dy * sin;
  const localY = -dx * sin + dy * cos;
  const halfW = widthMm * 0.5;
  const halfH = heightMm * 0.5;
  const clampedX = Math.max(-halfW, Math.min(halfW, localX));
  const clampedY = Math.max(-halfH, Math.min(halfH, localY));
  const vx = localX - clampedX;
  const vy = localY - clampedY;
  const dist = Math.hypot(vx, vy);

  if (dist >= scar.radiusMm + triggerMarginMm) {
    return null;
  }

  const candidatesLocal: Array<{ lx: number; ly: number }> = [];
  if (dist > 1e-6) {
    const needed = scar.radiusMm + clearanceMm - dist;
    const alt = dist + scar.radiusMm + clearanceMm + Math.min(widthMm, heightMm);
    candidatesLocal.push(
      { lx: (-vx / dist) * needed, ly: (-vy / dist) * needed },
      { lx: (vx / dist) * alt, ly: (vy / dist) * alt },
    );
  } else {
    const signX = localX >= 0 ? -1 : 1;
    const signY = localY >= 0 ? -1 : 1;
    const shiftXPrimary = halfW - Math.abs(localX) + scar.radiusMm + clearanceMm;
    const shiftYPrimary = halfH - Math.abs(localY) + scar.radiusMm + clearanceMm;
    const shiftXAlt = halfW + Math.abs(localX) + scar.radiusMm + clearanceMm;
    const shiftYAlt = halfH + Math.abs(localY) + scar.radiusMm + clearanceMm;
    const ranked = [
      { lx: signX * shiftXPrimary, ly: 0, mag: shiftXPrimary },
      { lx: 0, ly: signY * shiftYPrimary, mag: shiftYPrimary },
      { lx: -signX * shiftXAlt, ly: 0, mag: shiftXAlt },
      { lx: 0, ly: -signY * shiftYAlt, mag: shiftYAlt },
    ].sort((a, b) => a.mag - b.mag);
    for (const r of ranked) {
      candidatesLocal.push({ lx: r.lx, ly: r.ly });
    }
  }

  const hwAabb = (widthMm * Math.abs(cos) + heightMm * Math.abs(sin)) * 0.5;
  const hhAabb = (widthMm * Math.abs(sin) + heightMm * Math.abs(cos)) * 0.5;
  const pad = 8;

  const toWorld = (lx: number, ly: number) => ({
    xMm: Number((centerXMm + lx * cos - ly * sin).toFixed(1)),
    yMm: Number((centerYMm + lx * sin + ly * cos).toFixed(1)),
  });

  for (const cand of candidatesLocal) {
    const pos = toWorld(cand.lx, cand.ly);
    if (
      pos.xMm - hwAabb >= pad &&
      pos.xMm + hwAabb <= matWidthMm - pad &&
      pos.yMm - hhAabb >= pad &&
      pos.yMm + hhAabb <= matHeightMm - pad
    ) {
      return pos;
    }
  }

  for (const cand of candidatesLocal) {
    const pos = toWorld(cand.lx, cand.ly);
    if (
      pos.xMm >= pad &&
      pos.xMm <= matWidthMm - pad &&
      pos.yMm >= pad &&
      pos.yMm <= matHeightMm - pad
    ) {
      return pos;
    }
  }

  const primary = toWorld(candidatesLocal[0].lx, candidatesLocal[0].ly);
  return {
    xMm: Number(Math.max(pad, Math.min(matWidthMm - pad, primary.xMm)).toFixed(1)),
    yMm: Number(Math.max(pad, Math.min(matHeightMm - pad, primary.yMm)).toFixed(1)),
  };
}

/**
 * Exact closed-form test for whether a `pieceW x pieceH` rectangle can fit inside a
 * `matW x matH` cutting mat at ANY rotation angle (including square-vs-narrow-mat cases
 * such as 700x700 mm on a 900x600 mm mat).
 */
export function canRectFitInMat(
  pieceW: number,
  pieceH: number,
  matW: number,
  matH: number,
): boolean {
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
