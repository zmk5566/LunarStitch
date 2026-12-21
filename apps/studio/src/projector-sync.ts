import type { LunarIr } from '@lunarstitch/core';
import type {
  ProjectorCalibration,
  ProjectorNestState,
} from '@lunarstitch/plugin-projector';

export const PROJECTOR_BROADCAST_CHANNEL = 'lunarstitch-projector-sync';
export const PROJECTOR_CALIBRATION_STORAGE_KEY = 'lunarstitch.projector.calibration.v1';

export interface ProjectorSeamEdge {
  seamName: string;
  pathD: string;
  color: string;
}

export interface ProjectorPieceGeometry {
  panelName: string;
  label: string;
  materialName: string;
  widthMm: number;
  heightMm: number;
  /** Center of this panel in source SVG coordinates so `translate(-originSvgX, -originSvgY)` centers it at (0,0). */
  originSvgX: number;
  originSvgY: number;
  /** Outer cut/seam path in local centered mm coords for hit-testing & subtle fill. */
  outlinePathD: string;
  /** Per-layer SVG elements (in source SVG coordinates, rendered inside `translate(-originSvgX, -originSvgY)`). */
  layers: Record<string, string>;
  /** Matched seam edges on this panel with paired high-contrast colors. */
  seamEdges: ProjectorSeamEdge[];
}

export interface ProjectorSceneSnapshot {
  projectLabel: string;
  revision: number;
  pieces: ProjectorPieceGeometry[];
  availableLayers: string[];
}

export type ProjectorWindowRole = 'output' | 'calibrate';

export type ProjectorSyncMessage =
  | { type: 'request-sync' }
  | {
      type: 'sync-state';
      scene: ProjectorSceneSnapshot;
      calibration: ProjectorCalibration;
      nest: ProjectorNestState;
    }
  | { type: 'update-calibration'; calibration: ProjectorCalibration }
  | { type: 'update-nest'; nest: ProjectorNestState }
  | { type: 'ping' }
  | {
      type: 'pong';
      role: ProjectorWindowRole;
      viewport: { width: number; height: number };
      fullscreen: boolean;
    }
  | { type: 'window-closed'; role: ProjectorWindowRole };

const SEAM_MATCH_PALETTE = [
  '#38bdf8', // sky cyan
  '#f472b6', // rose magenta
  '#4ade80', // neon emerald
  '#fbbf24', // luminous amber
  '#c084fc', // violet
  '#fb923c', // warm coral
  '#2dd4bf', // teal
  '#f87171', // crimson
  '#a3e635', // lime
  '#60a5fa', // cobalt
];

function humanizePanelName(name: string): string {
  return name
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function firstCoordFromSvgElement(el: Element): { x: number; y: number } | null {
  const tag = el.tagName.toLowerCase();
  if (tag === 'circle') {
    const cx = Number(el.getAttribute('cx'));
    const cy = Number(el.getAttribute('cy'));
    if (Number.isFinite(cx) && Number.isFinite(cy)) return { x: cx, y: cy };
  }
  if (tag === 'line') {
    const x1 = Number(el.getAttribute('x1'));
    const y1 = Number(el.getAttribute('y1'));
    if (Number.isFinite(x1) && Number.isFinite(y1)) return { x: x1, y: y1 };
  }
  if (tag === 'text') {
    const x = Number(el.getAttribute('x'));
    const y = Number(el.getAttribute('y'));
    if (Number.isFinite(x) && Number.isFinite(y)) return { x, y };
  }
  const d = el.getAttribute('d');
  if (d) {
    const m = /[ML]\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)/i.exec(d);
    if (m) {
      const x = Number(m[1]);
      const y = Number(m[2]);
      if (Number.isFinite(x) && Number.isFinite(y)) return { x, y };
    }
  }
  return null;
}

/**
 * Extracts authoritative per-piece millimeter SVG geometry and craft layers from
 * the compiled IR and `/out/project.svg` so each piece can be independently moved,
 * rotated, mirrored, hidden, and projected 1:1 on a physical cutting table.
 */
export function extractProjectorSceneSnapshot(
  ir: LunarIr | null,
  svgText: string,
  projectLabel: string,
  revision = 1,
): ProjectorSceneSnapshot {
  if (!ir || !svgText || typeof DOMParser === 'undefined') {
    return { projectLabel, revision, pieces: [], availableLayers: [] };
  }

  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
  } catch {
    return { projectLabel, revision, pieces: [], availableLayers: [] };
  }

  const root = doc.documentElement;
  if (!root || root.nodeName.toLowerCase() !== 'svg') {
    return { projectLabel, revision, pieces: [], availableLayers: [] };
  }

  const maxY = Number(root.getAttribute('data-bounds-max-y'));
  const margin = Number(root.getAttribute('data-margin') ?? '10');
  if (!Number.isFinite(maxY) || !Number.isFinite(margin)) {
    return { projectLabel, revision, pieces: [], availableLayers: [] };
  }

  const transformY = (y: number) => maxY + margin - y;

  interface PanelBox {
    panelName: string;
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    cx: number;
    cy: number;
    widthMm: number;
    heightMm: number;
    outlinePathD: string;
    layerBuckets: Record<string, string[]>;
  }

  const panelBoxes = new Map<string, PanelBox>();
  const panelNames = Object.keys(ir.panels);

  for (const panelName of panelNames) {
    const panel = ir.panels[panelName];
    const pts = panel.outline ?? [];
    if (pts.length === 0) continue;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxYBox = -Infinity;
    for (const pt of pts) {
      const sx = pt.x;
      const sy = transformY(pt.y);
      if (sx < minX) minX = sx;
      if (sx > maxX) maxX = sx;
      if (sy < minY) minY = sy;
      if (sy > maxYBox) maxYBox = sy;
    }
    const sa = Math.max(0, panel.seamAllowanceMm ?? 0);
    const padMinX = minX - sa;
    const padMaxX = maxX + sa;
    const padMinY = minY - sa;
    const padMaxY = maxYBox + sa;
    const cx = (padMinX + padMaxX) * 0.5;
    const cy = (padMinY + padMaxY) * 0.5;
    const outlinePathD =
      pts
        .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${(pt.x - cx).toFixed(2)} ${(transformY(pt.y) - cy).toFixed(2)}`)
        .join(' ') + ' Z';

    panelBoxes.set(panelName, {
      panelName,
      minX: padMinX,
      minY: padMinY,
      maxX: padMaxX,
      maxY: padMaxY,
      cx,
      cy,
      widthMm: Math.max(10, padMaxX - padMinX),
      heightMm: Math.max(10, padMaxY - padMinY),
      outlinePathD,
      layerBuckets: {},
    });
  }

  const serializer = new XMLSerializer();
  const availableSet = new Set<string>();

  const findNearestPanel = (pt: { x: number; y: number }): PanelBox | null => {
    let best: PanelBox | null = null;
    let bestDist = Infinity;
    for (const box of panelBoxes.values()) {
      const pad = 16;
      if (
        pt.x >= box.minX - pad &&
        pt.x <= box.maxX + pad &&
        pt.y >= box.minY - pad &&
        pt.y <= box.maxY + pad
      ) {
        const d = Math.hypot(pt.x - box.cx, pt.y - box.cy);
        if (d < bestDist) {
          bestDist = d;
          best = box;
        }
      }
    }
    return best;
  };

  for (const group of Array.from(root.children)) {
    if (group.tagName.toLowerCase() !== 'g') continue;
    const layerId = group.getAttribute('id') || 'OTHER';
    const children = Array.from(group.children);
    if (children.length === 0) continue;

    for (const el of children) {
      if (el.tagName.toLowerCase() === 'text') continue;
      const explicitPanel = el.getAttribute('data-panel');
      let targetBox = explicitPanel ? (panelBoxes.get(explicitPanel) ?? null) : null;
      if (!targetBox) {
        const pt = firstCoordFromSvgElement(el);
        if (pt) targetBox = findNearestPanel(pt);
      }
      if (!targetBox) continue;

      const clone = el.cloneNode(true) as Element;
      // Strip hardcoded stroke/fill so Projector contrast themes control visual legibility cleanly
      clone.removeAttribute('stroke');
      clone.removeAttribute('stroke-width');
      clone.removeAttribute('fill');
      const serialized = serializer.serializeToString(clone).replace(/ xmlns="[^"]*"/g, '');
      if (!targetBox.layerBuckets[layerId]) targetBox.layerBuckets[layerId] = [];
      targetBox.layerBuckets[layerId].push(serialized);
      availableSet.add(layerId);
    }
  }

  // Build paired color-coded Seam Match edges per panel from authoritative `ir.seams` + `ir.paths`
  const seamEdgesByPanel = new Map<string, ProjectorSeamEdge[]>();
  const seamEntries = Object.entries(ir.seams);
  seamEntries.forEach(([seamName, seam], idx) => {
    const color = SEAM_MATCH_PALETTE[idx % SEAM_MATCH_PALETTE.length];
    for (const pathName of [seam.pathA, seam.pathB]) {
      const p = ir.paths[pathName];
      if (!p || !p.points || p.points.length < 2) continue;
      const box = panelBoxes.get(p.panel);
      if (!box) continue;
      const pathD = p.points
        .map(
          (pt, i) =>
            `${i === 0 ? 'M' : 'L'} ${(pt.x - box.cx).toFixed(2)} ${(transformY(pt.y) - box.cy).toFixed(2)}`,
        )
        .join(' ');
      if (!seamEdgesByPanel.has(p.panel)) seamEdgesByPanel.set(p.panel, []);
      seamEdgesByPanel.get(p.panel)!.push({ seamName, pathD, color });
    }
  });

  const pieces: ProjectorPieceGeometry[] = [];
  for (const box of panelBoxes.values()) {
    const panel = ir.panels[box.panelName];
    const layers: Record<string, string> = {};
    for (const [lid, arr] of Object.entries(box.layerBuckets)) {
      layers[lid] = arr.join('\n');
    }
    pieces.push({
      panelName: box.panelName,
      label: humanizePanelName(box.panelName),
      materialName: panel?.material ?? '',
      widthMm: Number(box.widthMm.toFixed(1)),
      heightMm: Number(box.heightMm.toFixed(1)),
      originSvgX: Number(box.cx.toFixed(2)),
      originSvgY: Number(box.cy.toFixed(2)),
      outlinePathD: box.outlinePathD,
      layers,
      seamEdges: seamEdgesByPanel.get(box.panelName) ?? [],
    });
  }

  return {
    projectLabel,
    revision,
    pieces,
    availableLayers: Array.from(availableSet),
  };
}
