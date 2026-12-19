import { boundsOfPointSets, type LunarIr } from '@lunarstitch/core';
import {
  extractEditableParams,
  extractNumericBlockProperties,
  patchLunarBlockProperty,
  patchLunarParam,
} from './source-patcher.ts';

export type HandleAxis = 'x' | 'y';

export interface Pattern2DHandle {
  id: string;
  panelName: string;
  label: string;
  axis: HandleAxis;
  /** Position in authored 2D millimeter coordinates (Y increases upward). */
  authoredXMm: number;
  authoredYMm: number;
  /** Direction multiplier mapping authored Δmm -> parameter Δmm (e.g. -1 for dragging hem downward, *2 for symmetric width). */
  deltaScale: number;
  targetKind: 'param' | 'panel_prop';
  targetName: string;
  currentValueMm: number;
  minMm: number;
  maxMm: number;
  /** Line segment (in authored mm) showing the edge being dragged for crisp live preview. */
  guideAxisValueMm: number;
  guideSpanMinMm: number;
  guideSpanMaxMm: number;
}

/**
 * Extracts raw expression text of a specific property inside `panel <panelName> { ... }`
 * so 2D handles know which `.lunar` `param` drives that panel edge.
 */
function readPanelPropertyExpr(
  source: string,
  panelName: string,
  propName: string,
): string | null {
  const escapedPanel = panelName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const header = new RegExp(`\\bpanel\\s+${escapedPanel}\\s*\\{`).exec(source);
  if (!header) return null;
  const openIdx = header.index + header[0].length - 1;
  let depth = 0;
  let closeIdx = -1;
  for (let i = openIdx; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        closeIdx = i;
        break;
      }
    }
  }
  if (closeIdx === -1) return null;
  const body = source.slice(openIdx + 1, closeIdx);
  const escapedProp = propName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`(?:^|\\n)[ \\t]*${escapedProp}\\s*=\\s*([^;\\n]+);`).exec(body);
  return m ? m[1].trim() : null;
}

function extractParamExprMap(source: string): Map<string, string> {
  const map = new Map<string, string>();
  const re = /(?:^|\n)[ \t]*param[ \t]+([a-zA-Z_][a-zA-Z0-9_]*)[ \t]*=[ \t]*([^;\n]+);/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    map.set(m[1], m[2].trim());
  }
  return map;
}

function exprReferencesParam(
  expr: string | null,
  paramName: string,
  paramExprs?: Map<string, string>,
  depth = 3,
): boolean {
  if (!expr) return false;
  const escaped = paramName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(`\\b${escaped}\\b`).test(expr)) return true;
  if (!paramExprs || depth <= 0) return false;
  const ids = expr.match(/\b[a-zA-Z_][a-zA-Z0-9_]*\b/g);
  if (!ids) return false;
  for (const id of ids) {
    const sub = paramExprs.get(id);
    if (sub && exprReferencesParam(sub, paramName, paramExprs, depth - 1)) {
      return true;
    }
  }
  return false;
}

function rightEdgeXAtY(
  poly: ReadonlyArray<{ x: number; y: number }>,
  y: number,
  fallbackX: number,
): number {
  let maxX = -Infinity;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if ((a.y <= y && b.y >= y) || (b.y <= y && a.y >= y)) {
      const dy = b.y - a.y;
      if (Math.abs(dy) < 1e-6) {
        maxX = Math.max(maxX, a.x, b.x);
      } else {
        const t = (y - a.y) / dy;
        maxX = Math.max(maxX, a.x + t * (b.x - a.x));
      }
    }
  }
  return Number.isFinite(maxX) ? maxX : fallbackX;
}

/**
 * Computes semantic Layer-1 2D direct-manipulation handles for the currently selected panel.
 * Dragging any handle edits the underlying parametric `.lunar` variable or literal panel
 * dimension while preserving seam bindings, darts, notches, and 3D body placement.
 */
export function computePattern2DHandles(
  ir: LunarIr | null,
  source: string,
  panelName: string | null,
): Pattern2DHandle[] {
  if (!ir || !panelName) return [];
  const panel = ir.panels[panelName];
  if (!panel) return [];
  // Fixed hardcoded polygons (like circular capelet) don't expose parametric rect/sloper handles yet
  if (panel.shape === 'polygon') return [];

  const poly = panel.sewOutline ?? panel.outline;
  if (poly.length < 3) return [];
  const b = boundsOfPointSets([poly]);
  const midX = (b.minX + b.maxX) * 0.5;
  const midY = (b.minY + b.maxY) * 0.5;

  const editableParams = new Map(
    extractEditableParams(source, ir)
      .filter((p) => p.valueMmOrScalar !== null)
      .map((p) => [p.name, p]),
  );
  const paramExprs = extractParamExprMap(source);
  const literalProps = extractNumericBlockProperties(source, 'panel', panelName);
  const widthExpr = readPanelPropertyExpr(source, panelName, 'width');
  const heightExpr = readPanelPropertyExpr(source, panelName, 'height');
  const cuffExpr = readPanelPropertyExpr(source, panelName, 'cuff_width');
  const refs = (expr: string | null, name: string) =>
    exprReferencesParam(expr, name, paramExprs);

  const handles: Pattern2DHandle[] = [];

  // 1. Horizontal Width / Ease Handle (Right Edge Midpoint snapped onto actual contour)
  const addWidthParamHandle = (
    paramName: string,
    label: string,
    deltaScale: number,
    minMm: number,
    maxMm: number,
    yPos = midY,
  ) => {
    const p = editableParams.get(paramName);
    if (!p || p.valueMmOrScalar === null) return false;
    const edgeX = rightEdgeXAtY(poly, yPos, b.maxX);
    handles.push({
      id: `${panelName}:width`,
      panelName,
      label,
      axis: 'x',
      authoredXMm: edgeX,
      authoredYMm: yPos,
      deltaScale,
      targetKind: 'param',
      targetName: paramName,
      currentValueMm: p.valueMmOrScalar,
      minMm,
      maxMm,
      guideAxisValueMm: edgeX,
      guideSpanMinMm: b.minY,
      guideSpanMaxMm: b.maxY,
    });
    return true;
  };

  if (
    panel.shape === 'bodice_front' ||
    panel.shape === 'bodice_back' ||
    panel.shape === 'bodice_front_left' ||
    panel.shape === 'bodice_front_right'
  ) {
    const isSplit = panel.shape === 'bodice_front_left' || panel.shape === 'bodice_front_right';
    const sideScale = isSplit ? 4 : 2;
    const added =
      (refs(widthExpr, 'bust_ease') &&
        addWidthParamHandle('bust_ease', 'Bust Ease', sideScale, -40, 220)) ||
      (refs(widthExpr, 'chest_ease') &&
        addWidthParamHandle('chest_ease', 'Chest Ease', sideScale, -30, 240));
    if (!added && literalProps.width) {
      handles.push({
        id: `${panelName}:width`,
        panelName,
        label: 'Panel Width',
        axis: 'x',
        authoredXMm: b.maxX,
        authoredYMm: midY,
        deltaScale: 1,
        targetKind: 'panel_prop',
        targetName: 'width',
        currentValueMm: literalProps.width.value,
        minMm: Math.max(120, Math.round(literalProps.width.value * 0.65)),
        maxMm: Math.round(literalProps.width.value * 1.5),
        guideAxisValueMm: b.maxX,
        guideSpanMinMm: b.minY,
        guideSpanMaxMm: b.maxY,
      });
    }
  } else if (panel.shape === 'skirt_panel') {
    const flareY = b.minY + (b.maxY - b.minY) * 0.22;
    const added =
      refs(widthExpr, 'hem_sweep') &&
      addWidthParamHandle('hem_sweep', 'Hem Sweep', 4, 820, 2200, flareY);
    if (!added && literalProps.width) {
      const flareX = rightEdgeXAtY(poly, flareY, b.maxX);
      handles.push({
        id: `${panelName}:width`,
        panelName,
        label: 'Hem Width',
        axis: 'x',
        authoredXMm: flareX,
        authoredYMm: flareY,
        deltaScale: 2,
        targetKind: 'panel_prop',
        targetName: 'width',
        currentValueMm: literalProps.width.value,
        minMm: 360,
        maxMm: 1100,
        guideAxisValueMm: flareX,
        guideSpanMinMm: b.minY,
        guideSpanMaxMm: b.maxY,
      });
    }
  } else if (panel.shape === 'sleeve_panel') {
    if (refs(widthExpr, 'sleeve_bicep')) {
      addWidthParamHandle('sleeve_bicep', 'Sleeve Width', 2, 240, 520);
    }
    if (refs(cuffExpr, 'sleeve_cuff')) {
      const p = editableParams.get('sleeve_cuff');
      if (p && p.valueMmOrScalar !== null) {
        handles.push({
          id: `${panelName}:cuff`,
          panelName,
          label: 'Cuff Width',
          axis: 'x',
          authoredXMm: midX + p.valueMmOrScalar * 0.5,
          authoredYMm: b.minY,
          deltaScale: 2,
          targetKind: 'param',
          targetName: 'sleeve_cuff',
          currentValueMm: p.valueMmOrScalar,
          minMm: 180,
          maxMm: 460,
          guideAxisValueMm: midX + p.valueMmOrScalar * 0.5,
          guideSpanMinMm: b.minY,
          guideSpanMaxMm: b.minY + (b.maxY - b.minY) * 0.45,
        });
      }
    }
  } else {
    // Leather panels (rect / rounded_rect / flap)
    const added =
      (refs(widthExpr, 'finished_width') &&
        addWidthParamHandle('finished_width', 'Bag Width', 1, 140, 380)) ||
      (refs(widthExpr, 'bag_w') &&
        addWidthParamHandle('bag_w', 'Bag Width', 1, 140, 380)) ||
      (refs(widthExpr, 'finished_depth') &&
        addWidthParamHandle('finished_depth', 'Bag Depth', 1, 24, 130)) ||
      (refs(widthExpr, 'bag_d') &&
        addWidthParamHandle('bag_d', 'Bag Depth', 1, 30, 140)) ||
      (refs(widthExpr, 'device_width') &&
        addWidthParamHandle('device_width', 'Sleeve Width', 1, 180, 440)) ||
      (refs(widthExpr, 'strap_width') &&
        addWidthParamHandle('strap_width', 'Strap Width', 1, 14, 48)) ||
      (refs(widthExpr, 'strap_w') &&
        addWidthParamHandle('strap_w', 'Strap Width', 1, 14, 48));
    if (!added && literalProps.width) {
      handles.push({
        id: `${panelName}:width`,
        panelName,
        label: 'Width',
        axis: 'x',
        authoredXMm: b.maxX,
        authoredYMm: midY,
        deltaScale: 1,
        targetKind: 'panel_prop',
        targetName: 'width',
        currentValueMm: literalProps.width.value,
        minMm: Math.max(20, Math.round(literalProps.width.value * 0.6)),
        maxMm: Math.round(literalProps.width.value * 1.6),
        guideAxisValueMm: b.maxX,
        guideSpanMinMm: b.minY,
        guideSpanMaxMm: b.maxY,
      });
    }
  }

  // 2. Vertical Length / Height Handle (Bottom Hem Midpoint — dragging DOWN lengthens!)
  const addLengthParamHandle = (
    paramName: string,
    label: string,
    yPos: number,
    deltaScale: number,
    minMm: number,
    maxMm: number,
  ) => {
    const p = editableParams.get(paramName);
    if (!p || p.valueMmOrScalar === null) return false;
    handles.push({
      id: `${panelName}:length`,
      panelName,
      label,
      axis: 'y',
      authoredXMm: midX,
      authoredYMm: yPos,
      deltaScale,
      targetKind: 'param',
      targetName: paramName,
      currentValueMm: p.valueMmOrScalar,
      minMm,
      maxMm,
      guideAxisValueMm: yPos,
      guideSpanMinMm: b.minX,
      guideSpanMaxMm: b.maxX,
    });
    return true;
  };

  if (
    panel.shape === 'bodice_front' ||
    panel.shape === 'bodice_back' ||
    panel.shape === 'bodice_front_left' ||
    panel.shape === 'bodice_front_right'
  ) {
    // Dragging hem downward reduces authored Y (Δy < 0), so deltaScale = -1 increases length!
    const added =
      (refs(heightExpr, 'shirt_drop') &&
        addLengthParamHandle('shirt_drop', 'Shirt Length', b.minY, -1, -40, 180)) ||
      (refs(heightExpr, 'torso_len') &&
        addLengthParamHandle('torso_len', 'Garment Length', b.minY, -1, 310, 620));
    if (!added && literalProps.height) {
      handles.push({
        id: `${panelName}:length`,
        panelName,
        label: 'Garment Length',
        axis: 'y',
        authoredXMm: midX,
        authoredYMm: b.minY,
        deltaScale: -1,
        targetKind: 'panel_prop',
        targetName: 'height',
        currentValueMm: literalProps.height.value,
        minMm: Math.max(200, Math.round(literalProps.height.value * 0.65)),
        maxMm: Math.round(literalProps.height.value * 1.45),
        guideAxisValueMm: b.minY,
        guideSpanMinMm: b.minX,
        guideSpanMaxMm: b.maxX,
      });
    }

    // 3. Neckline Depth Handle (center of scooped neckline, dragging DOWN deepens neck drop!)
    if (literalProps.neck_drop && (panel.shape === 'bodice_front' || panel.shape === 'bodice_back')) {
      const neckY = b.maxY - literalProps.neck_drop.value;
      handles.push({
        id: `${panelName}:neck_drop`,
        panelName,
        label: 'Neckline Drop',
        axis: 'y',
        authoredXMm: midX,
        authoredYMm: neckY,
        deltaScale: -1,
        targetKind: 'panel_prop',
        targetName: 'neck_drop',
        currentValueMm: literalProps.neck_drop.value,
        minMm: 16,
        maxMm: Math.min(200, Math.round((b.maxY - b.minY) * 0.44)),
        guideAxisValueMm: neckY,
        guideSpanMinMm: midX - (b.maxX - b.minX) * 0.24,
        guideSpanMaxMm: midX + (b.maxX - b.minX) * 0.24,
      });
    }
  } else if (panel.shape === 'skirt_panel') {
    const added =
      refs(heightExpr, 'skirt_length') &&
      addLengthParamHandle('skirt_length', 'Skirt Length', b.minY, -1, 320, 920);
    if (!added && literalProps.height) {
      handles.push({
        id: `${panelName}:length`,
        panelName,
        label: 'Skirt Length',
        axis: 'y',
        authoredXMm: midX,
        authoredYMm: b.minY,
        deltaScale: -1,
        targetKind: 'panel_prop',
        targetName: 'height',
        currentValueMm: literalProps.height.value,
        minMm: 320,
        maxMm: 920,
        guideAxisValueMm: b.minY,
        guideSpanMinMm: b.minX,
        guideSpanMaxMm: b.maxX,
      });
    }
  } else if (panel.shape === 'sleeve_panel') {
    const added =
      refs(heightExpr, 'sleeve_length') &&
      addLengthParamHandle('sleeve_length', 'Sleeve Length', b.minY, -1, 160, 620);
    if (!added && literalProps.height) {
      handles.push({
        id: `${panelName}:length`,
        panelName,
        label: 'Sleeve Length',
        axis: 'y',
        authoredXMm: midX,
        authoredYMm: b.minY,
        deltaScale: -1,
        targetKind: 'panel_prop',
        targetName: 'height',
        currentValueMm: literalProps.height.value,
        minMm: 160,
        maxMm: 620,
        guideAxisValueMm: b.minY,
        guideSpanMinMm: b.minX,
        guideSpanMaxMm: b.maxX,
      });
    }
  } else {
    // Leather panel height (top edge midpoint — dragging UP increases height!)
    const added =
      (refs(heightExpr, 'flap_height') &&
        addLengthParamHandle('flap_height', 'Flap Length', b.maxY, 1, 150, 310)) ||
      (refs(heightExpr, 'finished_height') &&
        addLengthParamHandle('finished_height', 'Bag Height', b.maxY, 1, 100, 300)) ||
      (refs(heightExpr, 'bag_h') &&
        addLengthParamHandle('bag_h', 'Bag Height', b.maxY, 1, 100, 300)) ||
      (refs(heightExpr, 'bag_d') &&
        addLengthParamHandle('bag_d', 'Bag Depth', b.maxY, 1, 30, 140)) ||
      (refs(heightExpr, 'device_height') &&
        addLengthParamHandle('device_height', 'Sleeve Height', b.maxY, 1, 140, 340)) ||
      (refs(heightExpr, 'strap_length') &&
        addLengthParamHandle('strap_length', 'Strap Length', b.maxY, 1, 550, 1450)) ||
      (refs(heightExpr, 'strap_len') &&
        addLengthParamHandle('strap_len', 'Strap Length', b.maxY, 1, 550, 1450));
    if (!added && literalProps.height) {
      handles.push({
        id: `${panelName}:length`,
        panelName,
        label: 'Height',
        axis: 'y',
        authoredXMm: midX,
        authoredYMm: b.maxY,
        deltaScale: 1,
        targetKind: 'panel_prop',
        targetName: 'height',
        currentValueMm: literalProps.height.value,
        minMm: Math.max(20, Math.round(literalProps.height.value * 0.6)),
        maxMm: Math.round(literalProps.height.value * 1.6),
        guideAxisValueMm: b.maxY,
        guideSpanMinMm: b.minX,
        guideSpanMaxMm: b.maxX,
      });
    }
  }

  return handles;
}

/**
 * Applies a 2D handle drag value cleanly back into `.lunar` source text.
 */
export function applyPattern2DHandleValue(
  source: string,
  handle: Pattern2DHandle,
  nextValueMm: number,
): string {
  const clamped = Math.round(Math.max(handle.minMm, Math.min(handle.maxMm, nextValueMm)));
  const formatted = `${clamped}mm`;
  if (handle.targetKind === 'param') {
    return patchLunarParam(source, handle.targetName, formatted);
  }
  return patchLunarBlockProperty(source, 'panel', handle.panelName, handle.targetName, formatted);
}
