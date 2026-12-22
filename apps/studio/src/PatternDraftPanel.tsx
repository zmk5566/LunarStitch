import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CompiledPanel, LunarIr, Point2D } from '@lunarstitch/core';
import {
  cloneDraftOverrides,
  setAnchorNodePosition,
  setDartGeometryEdit,
  setSegmentHandlePosition,
  type DraftAnchorNode,
  type DraftCurveSegment,
  type PanelDraftContour,
  type PatternDraftOverrides,
  type SeamWalkAudit,
} from '@lunarstitch/plugin-pattern-editor';

interface PatternDraftPanelProps {
  ir: LunarIr | null;
  svgText: string;
  panelNames: string[];
  activePanelName: string | null;
  allContours: Record<string, PanelDraftContour>;
  allBaseContours: Record<string, PanelDraftContour>;
  baseContour: PanelDraftContour | null;
  activeContour: PanelDraftContour | null;
  overrides: PatternDraftOverrides;
  seamWalk: SeamWalkAudit | null;
  show3DPreview: boolean;
  onSelectPanel: (panelName: string) => void;
  onUpdateOverrides: (
    next: PatternDraftOverrides,
    options: { commit: boolean; label: string },
  ) => void;
  onResetPanel: (panelName: string) => void;
  onToggle3DPreview: () => void;
  onCloseDraft: () => void;
}

type DragTarget =
  | { kind: 'node'; nodeId: string; label: string }
  | { kind: 'handle'; segmentId: string; slot: 'c1' | 'c2'; label: string }
  | { kind: 'dart_apex'; dartName: string }
  | { kind: 'dart_width'; dartName: string; sign: 1 | -1 }
  | { kind: 'pan'; startClientX: number; startClientY: number; startCx: number; startCy: number };

interface Bounds2D {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function humanize(raw: string): string {
  return raw
    .split('_')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function cubicMidpointAndNormal(
  p0: Point2D,
  c1: Point2D,
  c2: Point2D,
  p3: Point2D,
  curved: boolean,
): { mid: Point2D; outwardNormal: Point2D } {
  if (!curved) {
    const mid = { x: (p0.x + p3.x) * 0.5, y: (p0.y + p3.y) * 0.5 };
    const dx = p3.x - p0.x;
    const dy = p3.y - p0.y;
    const len = Math.hypot(dx, dy) || 1;
    // CCW contour outward normal = (dy, -dx) / len
    return { mid, outwardNormal: { x: dy / len, y: -dx / len } };
  }
  const t = 0.5;
  const u = 0.5;
  const mid = {
    x: u * u * u * p0.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p3.y,
  };
  const tx = 3 * u * u * (c1.x - p0.x) + 6 * u * t * (c2.x - c1.x) + 3 * t * t * (p3.x - c2.x);
  const ty = 3 * u * u * (c1.y - p0.y) + 6 * u * t * (c2.y - c1.y) + 3 * t * t * (p3.y - c2.y);
  const len = Math.hypot(tx, ty) || 1;
  return { mid, outwardNormal: { x: ty / len, y: -tx / len } };
}

function computePanelLocalBounds(contour: PanelDraftContour): Bounds2D {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of contour.nodes) {
    if (n.x < minX) minX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.x > maxX) maxX = n.x;
    if (n.y > maxY) maxY = n.y;
  }
  for (const seg of contour.segments) {
    if (seg.curved) {
      for (const cp of [seg.c1, seg.c2]) {
        if (cp.x < minX) minX = cp.x;
        if (cp.y < minY) minY = cp.y;
        if (cp.x > maxX) maxX = cp.x;
        if (cp.y > maxY) maxY = cp.y;
      }
    }
  }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 300, maxY: 400 };
  return { minX, minY, maxX, maxY };
}

function computeContourWorldBounds(contour: PanelDraftContour): Bounds2D {
  const b = computePanelLocalBounds(contour);
  const sa = Math.max(0, contour.seamAllowanceMm);
  return {
    minX: contour.originX + b.minX - sa,
    minY: contour.originY + b.minY - sa,
    maxX: contour.originX + b.maxX + sa,
    maxY: contour.originY + b.maxY + sa,
  };
}

function computeSheetBounds(contours: PanelDraftContour[]): Bounds2D | null {
  if (contours.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const c of contours) {
    const b = computeContourWorldBounds(c);
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY };
}

function buildSegmentPathD(
  seg: DraftCurveSegment,
  nodeMap: Map<string, DraftAnchorNode>,
): string | null {
  const s = nodeMap.get(seg.startNodeId);
  const e = nodeMap.get(seg.endNodeId);
  if (!s || !e) return null;
  return seg.curved
    ? `M ${s.x.toFixed(2)} ${(-s.y).toFixed(2)} C ${seg.c1.x.toFixed(2)} ${(-seg.c1.y).toFixed(2)}, ${seg.c2.x.toFixed(2)} ${(-seg.c2.y).toFixed(2)}, ${e.x.toFixed(2)} ${(-e.y).toFixed(2)}`
    : `M ${s.x.toFixed(2)} ${(-s.y).toFixed(2)} L ${e.x.toFixed(2)} ${(-e.y).toFixed(2)}`;
}

function buildNetContourPathD(contour: PanelDraftContour): string {
  if (contour.segments.length === 0) return '';
  const nMap = new Map(contour.nodes.map((n) => [n.id, n]));
  const parts: string[] = [];
  contour.segments.forEach((seg, idx) => {
    const s = nMap.get(seg.startNodeId);
    const e = nMap.get(seg.endNodeId);
    if (!s || !e) return;
    if (idx === 0) parts.push(`M ${s.x.toFixed(2)} ${(-s.y).toFixed(2)}`);
    if (seg.curved) {
      parts.push(
        `C ${seg.c1.x.toFixed(2)} ${(-seg.c1.y).toFixed(2)}, ${seg.c2.x.toFixed(2)} ${(-seg.c2.y).toFixed(2)}, ${e.x.toFixed(2)} ${(-e.y).toFixed(2)}`,
      );
    } else {
      parts.push(`L ${e.x.toFixed(2)} ${(-e.y).toFixed(2)}`);
    }
  });
  parts.push('Z');
  return parts.join(' ');
}

function buildCutOutlinePathD(
  panel: CompiledPanel | undefined,
  contour: PanelDraftContour,
): string | null {
  if (!panel || contour.seamAllowanceMm <= 0 || panel.outline.length < 3) return null;
  const ox = contour.originX;
  const oy = contour.originY;
  return (
    panel.outline
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${(pt.x - ox).toFixed(2)} ${(-(pt.y - oy)).toFixed(2)}`)
      .join(' ') + ' Z'
  );
}

function seamStatusColor(status: 'matched' | 'ease' | 'mismatch'): string {
  if (status === 'matched') return '#10b981';
  if (status === 'ease') return '#f59e0b';
  return '#ef4444';
}

function segmentMatchesEdgeName(
  contour: PanelDraftContour,
  seg: DraftCurveSegment,
  edgeName: string,
): boolean {
  if (seg.edgeName === edgeName || seg.aliases.includes(edgeName)) return true;
  return contour.compositeEdges.some(
    (comp) => comp.name === edgeName && comp.segmentIds.includes(seg.id),
  );
}

const DRAFT_SKIP_SVG_LAYERS = new Set(['CUT', 'SEW_LINE', 'DART']);

/**
 * Extracts all non-contour craft, stitch, fold, grainline, notch, hardware, closure, and
 * ornament registration `<g>` layers from the authoritative compiled 2D `svgText`, aligned
 * 1:1 with Draft Sheet global mm coordinates (`translate(0, -(maxY + margin))`).
 */
function extractCraftOverlayFromSvg(
  svgText: string,
): { offsetY: number; innerSvg: string; layerIds: string[] } | null {
  if (!svgText || typeof DOMParser === 'undefined') return null;
  try {
    const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
    const root = doc.documentElement;
    if (!root || root.nodeName.toLowerCase() !== 'svg') return null;
    const maxY = Number(root.getAttribute('data-bounds-max-y'));
    const margin = Number(root.getAttribute('data-margin') ?? '10');
    if (!Number.isFinite(maxY) || !Number.isFinite(margin)) return null;

    const serializer = new XMLSerializer();
    const parts: string[] = [];
    const layerIds: string[] = [];
    for (const child of Array.from(root.children)) {
      if (child.tagName.toLowerCase() !== 'g') continue;
      const layerId = child.getAttribute('id') ?? '';
      if (!layerId || DRAFT_SKIP_SVG_LAYERS.has(layerId)) continue;

      const clone = child.cloneNode(true) as Element;
      clone.setAttribute('id', `draft-craft-${layerId}`);
      clone.setAttribute('data-draft-craft-layer', layerId);
      // Ensure hairline fabrication strokes (0.22–0.35mm) stay crisp and readable on the drafting mat
      const rawSw = Number(clone.getAttribute('stroke-width'));
      if (Number.isFinite(rawSw) && rawSw > 0 && rawSw < 0.9) {
        clone.setAttribute('stroke-width', Math.max(0.85, rawSw * 2.25).toFixed(2));
      }
      // Namespace child IDs so they never collide with PatternView2D or other DOM elements
      for (const el of Array.from(clone.querySelectorAll('[id]'))) {
        el.setAttribute('id', `draft-craft-${el.getAttribute('id')}`);
      }
      for (const el of Array.from(clone.querySelectorAll('[stroke-width]'))) {
        const esw = Number(el.getAttribute('stroke-width'));
        if (Number.isFinite(esw) && esw > 0 && esw < 0.9) {
          el.setAttribute('stroke-width', Math.max(0.85, esw * 2.25).toFixed(2));
        }
      }
      parts.push(serializer.serializeToString(clone));
      layerIds.push(layerId);
    }
    if (parts.length === 0) return null;
    return { offsetY: -(maxY + margin), innerSvg: parts.join('\n'), layerIds };
  } catch {
    return null;
  }
}

/**
 * Unified 2D Pattern Drafting Sheet powered by `@lunarstitch/plugin-pattern-editor`.
 * Displays ALL pattern pieces together on one continuous millimeter drafting table
 * (matching the 2D Pattern layout 1:1 as an interactive view toggle): click any piece
 * directly on the paper to sculpt its anchor points, cubic Bézier curve handles, and
 * darts while inspecting cross-piece Walk-Seam partner edges live.
 */
export function PatternDraftPanel({
  ir,
  svgText,
  panelNames,
  activePanelName,
  allContours,
  allBaseContours,
  baseContour,
  activeContour,
  overrides,
  seamWalk,
  show3DPreview,
  onSelectPanel,
  onUpdateOverrides,
  onResetPanel,
  onToggle3DPreview,
  onCloseDraft,
}: PatternDraftPanelProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState({ width: 720, height: 520 });
  const [camera, setCamera] = useState({ cx: 200, cy: 200, zoom: 0.85 });
  const [mirrorSymmetry, setMirrorSymmetry] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [showSA, setShowSA] = useState(true);
  const [showCraftMarks, setShowCraftMarks] = useState(true);
  const [showLengths, setShowLengths] = useState(true);
  const [showAllHandles, setShowAllHandles] = useState(true);
  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredSegmentId, setHoveredSegmentId] = useState<string | null>(null);
  const [hoveredSiblingPanel, setHoveredSiblingPanel] = useState<string | null>(null);
  const [hoveredSeamName, setHoveredSeamName] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const partnerPanelName = activeContour?.mirrorPartnerPanel ?? null;
  const partnerBaseContour = partnerPanelName ? (allBaseContours[partnerPanelName] ?? null) : null;
  const partnerEditableContour = partnerPanelName ? (allContours[partnerPanelName] ?? null) : null;
  const hasMirrorCapability = Boolean(activeContour?.symmetric || partnerBaseContour);
  const effMirror = mirrorSymmetry && hasMirrorCapability;

  const cameraRef = useRef(camera);
  cameraRef.current = camera;
  const stageSizeRef = useRef(stageSize);
  stageSizeRef.current = stageSize;

  const activeOriginRef = useRef({
    x: activeContour?.originX ?? 0,
    y: activeContour?.originY ?? 0,
  });
  activeOriginRef.current = {
    x: activeContour?.originX ?? 0,
    y: activeContour?.originY ?? 0,
  };

  // Ordered list of all contours on the unified drafting sheet (siblings first, active on top!)
  const orderedContours = useMemo(() => {
    const list: PanelDraftContour[] = [];
    for (const pName of panelNames) {
      const c = allContours[pName];
      if (c) list.push(c);
    }
    if (activeContour && !list.some((c) => c.panelName === activeContour.panelName)) {
      list.push(activeContour);
    }
    return list;
  }, [panelNames, allContours, activeContour]);

  const siblingContours = useMemo(
    () => orderedContours.filter((c) => c.panelName !== activeContour?.panelName),
    [orderedContours, activeContour],
  );

  // Measure drafting canvas container and refine initial sheet fit once real pixel dimensions arrive
  const hasMeasuredRef = useRef(false);
  const orderedContoursRef = useRef(orderedContours);
  orderedContoursRef.current = orderedContours;

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 20 && rect.height > 20) {
        const wasMeasured = hasMeasuredRef.current;
        stageSizeRef.current = { width: rect.width, height: rect.height };
        setStageSize({ width: rect.width, height: rect.height });
        if (!wasMeasured && orderedContoursRef.current.length > 0) {
          hasMeasuredRef.current = true;
          const b = computeSheetBounds(orderedContoursRef.current);
          if (b) {
            const spanW = Math.max(80, b.maxX - b.minX + 96);
            const spanH = Math.max(80, b.maxY - b.minY + 96);
            const zoom = Math.max(
              0.18,
              Math.min(4.0, Math.min(rect.width / spanW, rect.height / spanH) * 0.92),
            );
            setCamera({
              cx: (b.minX + b.maxX) * 0.5,
              cy: (b.minY + b.maxY) * 0.5,
              zoom,
            });
          }
        }
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fitToBounds = useCallback((bounds: Bounds2D | null, padMm: number) => {
    if (!bounds) return;
    const spanW = Math.max(80, bounds.maxX - bounds.minX + padMm * 2);
    const spanH = Math.max(80, bounds.maxY - bounds.minY + padMm * 2);
    const { width, height } = stageSizeRef.current;
    const zoom = Math.max(0.18, Math.min(4.0, Math.min(width / spanW, height / spanH) * 0.92));
    setCamera({
      cx: (bounds.minX + bounds.maxX) * 0.5,
      cy: (bounds.minY + bounds.maxY) * 0.5,
      zoom,
    });
  }, []);

  const fitToSheet = useCallback(
    (contours: PanelDraftContour[]) => {
      const bounds = computeSheetBounds(contours);
      fitToBounds(bounds, 48);
    },
    [fitToBounds],
  );

  const fitToActivePiece = useCallback(
    (contour: PanelDraftContour | null) => {
      if (!contour) return;
      fitToBounds(computeContourWorldBounds(contour), Math.max(40, contour.seamAllowanceMm + 30));
    },
    [fitToBounds],
  );

  // Auto-fit entire big sheet ONLY when project changes (or first entering Draft);
  // switching active piece on the sheet keeps the camera calm without jarring jumps!
  const lastFittedProjectRef = useRef<string>('');
  useEffect(() => {
    if (!ir || orderedContours.length === 0) return;
    const projectKey = `${ir.project.name}:${panelNames.join(',')}`;
    if (lastFittedProjectRef.current !== projectKey) {
      lastFittedProjectRef.current = projectKey;
      setSelectedNodeId(null);
      setSelectedSegmentId(null);
      setStatusMessage(null);
      fitToSheet(orderedContours);
    }
  }, [ir, panelNames, orderedContours, fitToSheet]);

  // Clear per-piece node/segment selection when switching active piece on the sheet
  const prevActivePanelRef = useRef<string | null>(activePanelName);
  useEffect(() => {
    if (prevActivePanelRef.current !== activePanelName) {
      prevActivePanelRef.current = activePanelName;
      setSelectedNodeId(null);
      setHoveredNodeId(null);
      setSelectedSegmentId(null);
      setHoveredSegmentId(null);
      setStatusMessage(null);
    }
  }, [activePanelName]);

  const panel = activePanelName && ir ? ir.panels[activePanelName] : null;
  const nodeMap = useMemo(
    () => new Map((activeContour?.nodes ?? []).map((n) => [n.id, n])),
    [activeContour],
  );

  // Convert client pointer -> global sheet mm coordinates (Y upward)
  const clientToWorldMm = useCallback((clientX: number, clientY: number): Point2D => {
    const el = stageRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const { cx, cy, zoom } = cameraRef.current;
    const x = cx + (sx - rect.width * 0.5) / zoom;
    const y = cy - (sy - rect.height * 0.5) / zoom;
    return { x, y };
  }, []);

  // Convert client pointer -> active panel-local mm coordinates (Y upward)
  const clientToLocalMm = useCallback(
    (clientX: number, clientY: number): Point2D => {
      const world = clientToWorldMm(clientX, clientY);
      return {
        x: world.x - activeOriginRef.current.x,
        y: world.y - activeOriginRef.current.y,
      };
    },
    [clientToWorldMm],
  );

  // SVG viewBox mapped directly from global sheet camera { cx, cy, zoom } where SVG Y = -worldY
  const viewBox = useMemo(() => {
    const vw = stageSize.width / camera.zoom;
    const vh = stageSize.height / camera.zoom;
    const minX = camera.cx - vw * 0.5;
    const minY = -camera.cy - vh * 0.5;
    return { minX, minY, width: vw, height: vh };
  }, [stageSize, camera]);

  const invZoom = 1 / Math.max(0.18, camera.zoom);

  // Start interactive drag for anchor nodes, cubic Bézier handles, dart apex/width, or canvas pan
  const startDrag = useCallback(
    (e: React.PointerEvent, target: DragTarget) => {
      if (e.button !== 0 && target.kind !== 'pan') return;
      e.preventDefault();
      e.stopPropagation();

      if (target.kind === 'pan') {
        const startClientX = e.clientX;
        const startClientY = e.clientY;
        const startCx = cameraRef.current.cx;
        const startCy = cameraRef.current.cy;
        const prevCursor = document.body.style.cursor;
        document.body.style.cursor = 'grabbing';

        const onMove = (ev: PointerEvent) => {
          const z = cameraRef.current.zoom;
          setCamera((prev) => ({
            ...prev,
            cx: startCx - (ev.clientX - startClientX) / z,
            cy: startCy + (ev.clientY - startClientY) / z,
          }));
        };
        const onUp = () => {
          document.body.style.cursor = prevCursor;
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
        return;
      }

      if (!baseContour || !activeContour) return;
      const startOverrides = cloneDraftOverrides(overrides);
      const startNode =
        target.kind === 'node' ? activeContour.nodes.find((n) => n.id === target.nodeId) : null;
      const startDart =
        target.kind === 'dart_apex' || target.kind === 'dart_width'
          ? activeContour.darts.find((d) => d.name === target.dartName)
          : null;

      if (target.kind === 'node') setSelectedNodeId(target.nodeId);
      if (target.kind === 'handle') setSelectedSegmentId(target.segmentId);

      let latestOverrides = startOverrides;
      let latestLabel = `Draft ${humanize(activeContour.panelName)}`;
      let didMutate = false;
      let lastEmit = 0;

      const prevCursor = document.body.style.cursor;
      const prevSelect = document.body.style.userSelect;
      document.body.style.cursor = 'crosshair';
      document.body.style.userSelect = 'none';

      const computeNext = (
        ev: PointerEvent,
      ): { next: PatternDraftOverrides; label: string; status: string } | null => {
        const cur = clientToLocalMm(ev.clientX, ev.clientY);
        const effMirrorDrag = mirrorSymmetry && Boolean(activeContour.symmetric || partnerBaseContour);
        const mirrorSuffix =
          effMirrorDrag && partnerBaseContour
            ? ` · ⇄ mirrored on ${humanize(partnerBaseContour.panelName)}`
            : effMirrorDrag && activeContour.symmetric
              ? ' · ⇄ mirrored L/R'
              : hasMirrorCapability
                ? ' · Split (independent)'
                : '';

        if (target.kind === 'node' && startNode) {
          let nx = cur.x;
          let ny = cur.y;
          if (ev.shiftKey) {
            if (Math.abs(cur.x - startNode.x) >= Math.abs(cur.y - startNode.y)) ny = startNode.y;
            else nx = startNode.x;
          }
          const next = setAnchorNodePosition(
            baseContour,
            startOverrides,
            target.nodeId,
            nx,
            ny,
            effMirrorDrag,
            partnerBaseContour,
          );
          const dx = nx - startNode.baseX;
          const dy = ny - startNode.baseY;
          return {
            next,
            label: `Draft ${humanize(activeContour.panelName)}: ${target.label}`,
            status: `${target.label} · Δx ${dx >= 0 ? '+' : ''}${dx.toFixed(1)}mm, Δy ${dy >= 0 ? '+' : ''}${dy.toFixed(1)}mm${mirrorSuffix}`,
          };
        }

        if (target.kind === 'handle') {
          const next = setSegmentHandlePosition(
            baseContour,
            startOverrides,
            target.segmentId,
            target.slot,
            cur.x,
            cur.y,
            effMirrorDrag,
            partnerBaseContour,
          );
          return {
            next,
            label: `Draft ${humanize(activeContour.panelName)}: ${target.label} curve`,
            status: `${target.label} Bézier ${target.slot.toUpperCase()} (${cur.x.toFixed(0)}, ${cur.y.toFixed(0)})mm${mirrorSuffix}`,
          };
        }

        if (target.kind === 'dart_apex' && startDart) {
          const next = setDartGeometryEdit(
            baseContour,
            startOverrides,
            target.dartName,
            { targetApexX: cur.x, targetApexY: cur.y },
            effMirrorDrag,
          );
          const len = Math.hypot(cur.x - startDart.baseX, cur.y - startDart.baseY);
          return {
            next,
            label: `Draft ${humanize(activeContour.panelName)}: Dart ${humanize(target.dartName)}`,
            status: `Dart ${humanize(target.dartName)} apex · length ${len.toFixed(1)}mm`,
          };
        }

        if (target.kind === 'dart_width' && startDart) {
          const perpX = -Math.sin(startDart.angleRad);
          const perpY = Math.cos(startDart.angleRad);
          const relX = cur.x - startDart.baseX;
          const relY = cur.y - startDart.baseY;
          const halfDist = Math.abs(relX * perpX + relY * perpY);
          const nextWidth = Math.max(6, Math.min(72, halfDist * 2));
          const next = setDartGeometryEdit(
            baseContour,
            startOverrides,
            target.dartName,
            { targetWidthMm: nextWidth },
            effMirrorDrag,
          );
          return {
            next,
            label: `Draft ${humanize(activeContour.panelName)}: Dart width ${nextWidth.toFixed(0)}mm`,
            status: `Dart ${humanize(target.dartName)} intake · ${nextWidth.toFixed(1)}mm`,
          };
        }

        return null;
      };

      const onMove = (ev: PointerEvent) => {
        const res = computeNext(ev);
        if (!res) return;
        latestOverrides = res.next;
        latestLabel = res.label;
        didMutate = true;
        setStatusMessage(res.status);
        const now = performance.now();
        if (now - lastEmit >= 55) {
          lastEmit = now;
          onUpdateOverrides(latestOverrides, { commit: false, label: latestLabel });
        }
      };

      const onUp = () => {
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevSelect;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        if (didMutate) {
          onUpdateOverrides(latestOverrides, { commit: true, label: latestLabel });
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [
      baseContour,
      activeContour,
      partnerBaseContour,
      hasMirrorCapability,
      overrides,
      clientToLocalMm,
      mirrorSymmetry,
      onUpdateOverrides,
    ],
  );

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const before = clientToWorldMm(e.clientX, e.clientY);
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    setCamera((prev) => {
      const nextZoom = Math.max(0.18, Math.min(6.0, prev.zoom * factor));
      const nextCx = before.x - (sx - rect.width * 0.5) / nextZoom;
      const nextCy = before.y + (sy - rect.height * 0.5) / nextZoom;
      return { cx: nextCx, cy: nextCy, zoom: nextZoom };
    });
  };

  // Straighten or toggle curve on the selected segment
  const handleToggleSelectedSegmentCurve = () => {
    if (!baseContour || !activeContour || !selectedSegmentId) return;
    const seg = activeContour.segments.find((s) => s.id === selectedSegmentId);
    const baseSeg = baseContour.segments.find((s) => s.id === selectedSegmentId);
    if (!seg || !baseSeg) return;
    const start = nodeMap.get(seg.startNodeId);
    const end = nodeMap.get(seg.endNodeId);
    if (!start || !end) return;

    const next = cloneDraftOverrides(overrides);
    if (!next.panels[activeContour.panelName]) {
      next.panels[activeContour.panelName] = {
        panelName: activeContour.panelName,
        nodes: {},
        segments: {},
        darts: {},
      };
    }
    const wantStraight = seg.curved;
    const applyToggleTo = (
      targetBase: PanelDraftContour,
      targetEditable: PanelDraftContour,
      segId: string,
    ) => {
      const tSeg = targetEditable.segments.find((s) => s.id === segId);
      const tBaseSeg = targetBase.segments.find((s) => s.id === segId);
      if (!tSeg || !tBaseSeg) return;
      const tStart = targetEditable.nodes.find((n) => n.id === tSeg.startNodeId);
      const tEnd = targetEditable.nodes.find((n) => n.id === tSeg.endNodeId);
      if (!tStart || !tEnd) return;
      if (!next.panels[targetEditable.panelName]) {
        next.panels[targetEditable.panelName] = {
          panelName: targetEditable.panelName,
          nodes: {},
          segments: {},
          darts: {},
        };
      }
      const tpOv = next.panels[targetEditable.panelName];
      const tStartOv = tpOv.nodes[tSeg.startNodeId] ?? { dx: 0, dy: 0 };
      const tEndOv = tpOv.nodes[tSeg.endNodeId] ?? { dx: 0, dy: 0 };
      const tC1: Point2D = {
        x: tStart.x + (tEnd.x - tStart.x) / 3,
        y: tStart.y + (tEnd.y - tStart.y) / 3,
      };
      const tC2: Point2D = {
        x: tStart.x + ((tEnd.x - tStart.x) * 2) / 3,
        y: tStart.y + ((tEnd.y - tStart.y) * 2) / 3,
      };
      if (!wantStraight) {
        const dx = tEnd.x - tStart.x;
        const dy = tEnd.y - tStart.y;
        const len = Math.hypot(dx, dy) || 1;
        const bow = Math.min(22, len * 0.1);
        tC1.x += (dy / len) * bow;
        tC1.y += (-dx / len) * bow;
        tC2.x += (dy / len) * bow;
        tC2.y += (-dx / len) * bow;
      }
      tpOv.segments[tSeg.id] = {
        dc1x: Math.round((tC1.x - (tBaseSeg.baseC1.x + tStartOv.dx)) * 100) / 100,
        dc1y: Math.round((tC1.y - (tBaseSeg.baseC1.y + tStartOv.dy)) * 100) / 100,
        dc2x: Math.round((tC2.x - (tBaseSeg.baseC2.x + tEndOv.dx)) * 100) / 100,
        dc2y: Math.round((tC2.y - (tBaseSeg.baseC2.y + tEndOv.dy)) * 100) / 100,
        curved: !wantStraight,
      };
    };

    applyToggleTo(baseContour, activeContour, seg.id);
    if (effMirror && activeContour.symmetric && seg.mirrorSegmentId && seg.mirrorSegmentId !== seg.id) {
      applyToggleTo(baseContour, activeContour, seg.mirrorSegmentId);
    }
    if (effMirror && partnerBaseContour && partnerEditableContour && seg.crossMirrorSegmentId) {
      applyToggleTo(partnerBaseContour, partnerEditableContour, seg.crossMirrorSegmentId);
    }

    onUpdateOverrides(next, {
      commit: true,
      label: `Draft ${humanize(activeContour.panelName)}: ${wantStraight ? 'Straighten' : 'Curve'} ${seg.label}`,
    });
  };

  // Seams touching this active panel for live Walk-Seam readout & cross-piece edge highlighting
  const panelSeams = useMemo(() => {
    if (!seamWalk || !activePanelName) return [];
    return seamWalk.seams.filter(
      (s) => s.panelA === activePanelName || s.panelB === activePanelName,
    );
  }, [seamWalk, activePanelName]);

  // Resolve currently highlighted seam (either hovered Walk Seam chip or hovered edge belonging to a seam)
  const highlightedSeam = useMemo(() => {
    if (!seamWalk) return null;
    if (hoveredSeamName) {
      return seamWalk.seams.find((s) => s.seamName === hoveredSeamName) ?? null;
    }
    if (hoveredSegmentId && activeContour) {
      const seg = activeContour.segments.find((s) => s.id === hoveredSegmentId);
      if (seg) {
        return (
          panelSeams.find(
            (s) =>
              (s.panelA === activeContour.panelName &&
                segmentMatchesEdgeName(activeContour, seg, s.edgeA)) ||
              (s.panelB === activeContour.panelName &&
                segmentMatchesEdgeName(activeContour, seg, s.edgeB)),
          ) ?? null
        );
      }
    }
    return null;
  }, [seamWalk, hoveredSeamName, hoveredSegmentId, activeContour, panelSeams]);

  const craftOverlay = useMemo(() => extractCraftOverlayFromSvg(svgText), [svgText]);

  const cutOutlinePathD = useMemo(() => {
    if (!panel || !activeContour || !showSA) return null;
    return buildCutOutlinePathD(panel, activeContour);
  }, [panel, activeContour, showSA]);

  const netContourPathD = useMemo(
    () => (activeContour ? buildNetContourPathD(activeContour) : ''),
    [activeContour],
  );

  const selectedSegment: DraftCurveSegment | null =
    activeContour?.segments.find((s) => s.id === selectedSegmentId) ?? null;

  const renderPanelFoldLine = (p: CompiledPanel | undefined, contour: PanelDraftContour) => {
    const foldPts = p?.namedEdges?.fold_line;
    if (!foldPts || foldPts.length < 2) return null;
    const ox = contour.originX;
    const oy = contour.originY;
    const d = foldPts
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${(pt.x - ox).toFixed(2)} ${(-(pt.y - oy)).toFixed(2)}`)
      .join(' ');
    return (
      <path
        d={d}
        fill="none"
        stroke="#2563eb"
        strokeWidth={1.3 * invZoom}
        strokeDasharray={`${6 * invZoom} ${4 * invZoom}`}
        strokeOpacity={0.75}
        pointerEvents="none"
      />
    );
  };

  return (
    <div className="draft-panel">
      {/* Top solid drafting toolbar */}
      <div className="draft-toolbar">
        <div className="draft-toolbar-group">
          <span className="draft-plugin-badge" title="Unified 2D Pattern Drafting Sheet">
            ✎ Draft Sheet
          </span>
          <div
            className="draft-piece-tabs"
            role="tablist"
            aria-label="Select active pattern piece on drafting sheet"
          >
            {panelNames.map((pName) => {
              const active = pName === activePanelName;
              const mod = Boolean(
                overrides.panels[pName] &&
                  (Object.keys(overrides.panels[pName].nodes).length > 0 ||
                    Object.keys(overrides.panels[pName].segments).length > 0 ||
                    Object.keys(overrides.panels[pName].darts).length > 0),
              );
              return (
                <button
                  key={pName}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`draft-piece-tab ${active ? 'active' : ''}`}
                  onClick={() => onSelectPanel(pName)}
                  onDoubleClick={() => fitToActivePiece(allContours[pName] ?? null)}
                  title={`Click to edit ${humanize(pName)} on sheet · Double-click to zoom in`}
                >
                  <span>{humanize(pName)}</span>
                  {mod && <span className="draft-piece-dot" aria-label="Modified" />}
                </button>
              );
            })}
          </div>
        </div>

        <div className="draft-toolbar-group">
          {hasMirrorCapability && (
            <button
              type="button"
              data-draft-mirror-toggle="true"
              className={`draft-tool-btn ${mirrorSymmetry ? 'active' : ''}`}
              onClick={() => {
                setMirrorSymmetry((v) => {
                  const nextVal = !v;
                  setStatusMessage(
                    nextVal
                      ? partnerPanelName
                        ? `Mirror ON · Edits sync symmetrically with ${humanize(partnerPanelName)}`
                        : 'Mirror ON · Left/right edits sync symmetrically across centerline'
                      : 'Split Mode · Editing this piece independently (asymmetric)',
                  );
                  return nextVal;
                });
              }}
              title={
                mirrorSymmetry
                  ? partnerPanelName
                    ? `Mirror ON: vertex & curve edits sync with ${humanize(partnerPanelName)} · Click to switch to Split (independent) mode`
                    : 'Mirror ON: left/right edits sync across centerline · Click to switch to Split (independent) mode'
                  : partnerPanelName
                    ? `Split Mode (editing independently) · Click to re-link symmetric mirroring with ${humanize(partnerPanelName)}`
                    : 'Split Mode (editing independently) · Click to re-enable left/right symmetric mirroring'
              }
            >
              {mirrorSymmetry
                ? partnerPanelName
                  ? `⇄ Mirror · ${humanize(partnerPanelName)}`
                  : '⇄ Mirror'
                : '⇄ Split'}
            </button>
          )}
          <button
            type="button"
            className={`draft-tool-btn ${showAllHandles ? 'active' : ''}`}
            onClick={() => setShowAllHandles((v) => !v)}
            title="Show cubic Bézier tangent handles on all curved edges"
          >
            Curves
          </button>
          <button
            type="button"
            className={`draft-tool-btn ${showSA ? 'active' : ''}`}
            onClick={() => setShowSA((v) => !v)}
            title="Show seam allowance outer cut line"
          >
            SA
          </button>
          <button
            type="button"
            className={`draft-tool-btn ${showCraftMarks ? 'active' : ''}`}
            onClick={() => setShowCraftMarks((v) => !v)}
            title="Show stitch lines, edge finishes, grainlines, notches, hardware, clasps & ornament mounting marks"
          >
            Marks
          </button>
          <button
            type="button"
            className={`draft-tool-btn ${showLengths ? 'active' : ''}`}
            onClick={() => setShowLengths((v) => !v)}
            title="Show millimeter edge lengths"
          >
            mm
          </button>
          <button
            type="button"
            className={`draft-tool-btn ${showGrid ? 'active' : ''}`}
            onClick={() => setShowGrid((v) => !v)}
            title="Toggle 10mm / 50mm drafting grid"
          >
            Grid
          </button>

          <div className="draft-zoom-group">
            <button
              type="button"
              className="draft-tool-btn"
              onClick={() => setCamera((c) => ({ ...c, zoom: Math.max(0.18, c.zoom * 0.82) }))}
              title="Zoom out"
              aria-label="Zoom out"
            >
              −
            </button>
            <button
              type="button"
              className="draft-tool-btn"
              onClick={() => fitToSheet(orderedContours)}
              title="Fit all pattern pieces on the drafting sheet"
            >
              Fit All
            </button>
            {activeContour && orderedContours.length > 1 && (
              <button
                type="button"
                className="draft-tool-btn"
                onClick={() => fitToActivePiece(activeContour)}
                title={`Zoom closely into ${humanize(activeContour.panelName)}`}
              >
                Focus
              </button>
            )}
            <button
              type="button"
              className="draft-tool-btn"
              onClick={() => setCamera((c) => ({ ...c, zoom: Math.min(6.0, c.zoom * 1.22) }))}
              title="Zoom in"
              aria-label="Zoom in"
            >
              +
            </button>
          </div>

          {activeContour?.modified && activePanelName && (
            <button
              type="button"
              className="draft-tool-btn danger-subtle"
              onClick={() => onResetPanel(activePanelName)}
              title="Reset this piece back to its parametric base shape"
            >
              Reset Piece
            </button>
          )}

          <button
            type="button"
            className={`draft-tool-btn ${show3DPreview ? 'active' : ''}`}
            onClick={onToggle3DPreview}
            title="Show live 3D garment/bag preview alongside the drafting sheet"
          >
            Live 3D
          </button>

          <button
            type="button"
            className="draft-tool-btn"
            onClick={onCloseDraft}
            title="Return to 3D + 2D Studio view"
          >
            Done
          </button>
        </div>
      </div>

      {/* Main Unified Vector Drafting Sheet (ALL pattern pieces on one continuous mm paper!) */}
      <div
        ref={stageRef}
        className="draft-canvas-stage"
        onWheel={handleWheel}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget || (e.target as Element).getAttribute('data-draft-bg') === 'true') {
            setSelectedNodeId(null);
            setSelectedSegmentId(null);
            startDrag(e, {
              kind: 'pan',
              startClientX: e.clientX,
              startClientY: e.clientY,
              startCx: camera.cx,
              startCy: camera.cy,
            });
          }
        }}
      >
        {orderedContours.length > 0 ? (
          <svg
            className="draft-svg"
            viewBox={`${viewBox.minX.toFixed(2)} ${viewBox.minY.toFixed(2)} ${viewBox.width.toFixed(2)} ${viewBox.height.toFixed(2)}`}
            preserveAspectRatio="xMidYMid meet"
            aria-label={`Unified 2D Pattern Draft Sheet (${orderedContours.length} pieces)`}
          >
            <defs>
              <pattern id="draft-grid-10" width="10" height="10" patternUnits="userSpaceOnUse">
                <path
                  d="M 10 0 L 0 0 0 10"
                  fill="none"
                  stroke="#e9e2d4"
                  strokeWidth={0.8 * invZoom}
                />
              </pattern>
              <pattern id="draft-grid-50" width="50" height="50" patternUnits="userSpaceOnUse">
                <rect width="50" height="50" fill="url(#draft-grid-10)" />
                <path
                  d="M 50 0 L 0 0 0 50"
                  fill="none"
                  stroke="#d9cfbc"
                  strokeWidth={1.15 * invZoom}
                />
              </pattern>
            </defs>

            {/* Continuous full-sheet drafting paper & millimeter grid */}
            <rect
              data-draft-bg="true"
              x={viewBox.minX - 4000}
              y={viewBox.minY - 4000}
              width={viewBox.width + 8000}
              height={viewBox.height + 8000}
              fill={showGrid ? 'url(#draft-grid-50)' : '#faf6ef'}
            />

            {/* 1. Sibling Pattern Pieces laid out at their exact global sheet positions (click any to edit!) */}
            {siblingContours.map((sib) => {
              const sibPanel = ir?.panels[sib.panelName];
              const sibCutD = showSA ? buildCutOutlinePathD(sibPanel, sib) : null;
              const sibNetD = buildNetContourPathD(sib);
              const sibBounds = computePanelLocalBounds(sib);
              const sibMidX = (sibBounds.minX + sibBounds.maxX) * 0.5;
              const sibMidY = (sibBounds.minY + sibBounds.maxY) * 0.5;
              const isHoverSib = hoveredSiblingPanel === sib.panelName;
              const isMirrorPartnerSib = Boolean(effMirror && partnerPanelName === sib.panelName);
              const sibNodeMap = new Map(sib.nodes.map((n) => [n.id, n]));
              const focusedNode = hoveredNodeId
                ? (nodeMap.get(hoveredNodeId) ?? null)
                : selectedNodeId
                  ? (nodeMap.get(selectedNodeId) ?? null)
                  : null;
              const activeCrossMirrorNodeId =
                isMirrorPartnerSib && focusedNode?.crossMirrorNodeId
                  ? focusedNode.crossMirrorNodeId
                  : null;

              // Check if highlighted Walk-Seam targets an edge on this sibling piece!
              const partnerEdgeName =
                highlightedSeam && highlightedSeam.panelA === sib.panelName
                  ? highlightedSeam.edgeA
                  : highlightedSeam && highlightedSeam.panelB === sib.panelName
                    ? highlightedSeam.edgeB
                    : null;
              const partnerColor = highlightedSeam ? seamStatusColor(highlightedSeam.status) : null;

              return (
                <g
                  key={sib.panelName}
                  data-draft-sibling={sib.panelName}
                  data-draft-mirror-partner={isMirrorPartnerSib ? 'true' : undefined}
                  transform={`translate(${sib.originX.toFixed(2)}, ${(-sib.originY).toFixed(2)})`}
                  style={{ cursor: 'pointer' }}
                  onMouseEnter={() => setHoveredSiblingPanel(sib.panelName)}
                  onMouseLeave={() =>
                    setHoveredSiblingPanel((cur) => (cur === sib.panelName ? null : cur))
                  }
                  onPointerDown={(ev) => {
                    if (ev.button !== 0) return;
                    ev.stopPropagation();
                    onSelectPanel(sib.panelName);
                  }}
                >
                  <title>
                    {isMirrorPartnerSib
                      ? `Mirror-linked with ${humanize(activeContour?.panelName ?? '')} · Click to edit ${humanize(sib.panelName)}`
                      : `Click to edit ${humanize(sib.panelName)} on this sheet`}
                  </title>

                  {/* Seam allowance outer cut contour */}
                  {sibCutD && (
                    <path
                      d={sibCutD}
                      fill="rgba(255, 255, 255, 0.36)"
                      stroke={isMirrorPartnerSib ? '#d97706' : '#94a3b8'}
                      strokeOpacity={isMirrorPartnerSib ? 0.65 : 1}
                      strokeWidth={1.0 * invZoom}
                      strokeDasharray={`${5 * invZoom} ${3.5 * invZoom}`}
                    />
                  )}

                  {/* Net sew contour */}
                  <path
                    d={sibNetD}
                    fill={
                      isHoverSib
                        ? 'rgba(2, 132, 199, 0.08)'
                        : isMirrorPartnerSib
                          ? 'rgba(245, 158, 11, 0.07)'
                          : 'rgba(255, 255, 255, 0.68)'
                    }
                    stroke={isHoverSib ? '#0284c7' : isMirrorPartnerSib ? '#d97706' : '#64748b'}
                    strokeWidth={(isHoverSib ? 1.85 : isMirrorPartnerSib ? 1.7 : 1.35) * invZoom}
                    strokeLinejoin="round"
                  />

                  {/* Subtle hollow amber mirror-point markers on the linked partner piece */}
                  {isMirrorPartnerSib &&
                    sib.nodes.map((mn) => {
                      const isFocusedTwin = activeCrossMirrorNodeId === mn.id;
                      const rSq = (isFocusedTwin ? 5.2 : 3.4) * invZoom;
                      return (
                        <g key={`mirror-sib-${mn.id}`} pointerEvents="none">
                          {isFocusedTwin && (
                            <circle
                              cx={mn.x}
                              cy={-mn.y}
                              r={10.5 * invZoom}
                              fill="rgba(245, 158, 11, 0.18)"
                              stroke="#f59e0b"
                              strokeWidth={1.6 * invZoom}
                              strokeDasharray={`${3 * invZoom} ${2.5 * invZoom}`}
                            />
                          )}
                          <rect
                            x={mn.x - rSq}
                            y={-mn.y - rSq}
                            width={rSq * 2}
                            height={rSq * 2}
                            rx={1.2 * invZoom}
                            fill={isFocusedTwin ? '#f59e0b' : '#fffbeb'}
                            stroke="#d97706"
                            strokeWidth={(isFocusedTwin ? 1.8 : 1.25) * invZoom}
                          />
                        </g>
                      );
                    })}

                  {/* Diagonal fold guide fallback when Marks overlay is hidden */}
                  {!showCraftMarks && renderPanelFoldLine(sibPanel, sib)}

                  {/* Subtle sibling darts */}
                  {sib.darts.map((dart) => {
                    const perpX = -Math.sin(dart.angleRad);
                    const perpY = Math.cos(dart.angleRad);
                    const halfW = dart.widthMm * 0.5;
                    const legLx = dart.baseX + perpX * halfW;
                    const legLy = dart.baseY + perpY * halfW;
                    const legRx = dart.baseX - perpX * halfW;
                    const legRy = dart.baseY - perpY * halfW;
                    return (
                      <path
                        key={dart.name}
                        d={`M ${legLx.toFixed(2)} ${(-legLy).toFixed(2)} L ${dart.apexX.toFixed(2)} ${(-dart.apexY).toFixed(2)} L ${legRx.toFixed(2)} ${(-legRy).toFixed(2)}`}
                        fill="rgba(192, 38, 211, 0.06)"
                        stroke="rgba(192, 38, 211, 0.45)"
                        strokeWidth={1.2 * invZoom}
                        pointerEvents="none"
                      />
                    );
                  })}

                  {/* Cross-piece Walk-Seam partner edge highlight! */}
                  {partnerEdgeName &&
                    partnerColor &&
                    sib.segments
                      .filter((seg) => segmentMatchesEdgeName(sib, seg, partnerEdgeName))
                      .map((seg) => {
                        const segD = buildSegmentPathD(seg, sibNodeMap);
                        if (!segD) return null;
                        return (
                          <path
                            key={`partner-${seg.id}`}
                            d={segD}
                            fill="none"
                            stroke={partnerColor}
                            strokeWidth={3.4 * invZoom}
                            strokeLinecap="round"
                            pointerEvents="none"
                          />
                        );
                      })}

                  {/* Centered piece label */}
                  <text
                    x={sibMidX}
                    y={-sibMidY}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={11 * invZoom}
                    fontWeight={isHoverSib || isMirrorPartnerSib ? 700 : 600}
                    fill={isHoverSib ? '#0369a1' : isMirrorPartnerSib ? '#b45309' : '#64748b'}
                    pointerEvents="none"
                  >
                    {isMirrorPartnerSib ? `⇄ ${humanize(sib.panelName)}` : humanize(sib.panelName)}
                    {sib.modified ? ' •' : ''}
                  </text>
                </g>
              );
            })}

            {/* 2. Active Editable Pattern Piece rendered ON TOP at its exact global sheet position */}
            {activeContour && (
              <g
                data-draft-active-piece={activeContour.panelName}
                transform={`translate(${activeContour.originX.toFixed(2)}, ${(-activeContour.originY).toFixed(2)})`}
              >
                {/* Subtle symmetry centerline guide on symmetric pieces */}
                {activeContour.symmetric &&
                  (() => {
                    const b = computePanelLocalBounds(activeContour);
                    const midX = (b.minX + b.maxX) * 0.5;
                    return (
                      <line
                        x1={midX}
                        y1={-(b.maxY + 20)}
                        x2={midX}
                        y2={-(b.minY - 20)}
                        stroke="rgba(180, 83, 9, 0.25)"
                        strokeWidth={1 * invZoom}
                        strokeDasharray={`${5 * invZoom} ${4 * invZoom}`}
                        pointerEvents="none"
                      />
                    );
                  })()}

                {/* Outer cut contour (seam allowance) */}
                {cutOutlinePathD && (
                  <path
                    d={cutOutlinePathD}
                    fill="rgba(255, 255, 255, 0.58)"
                    stroke="#64748b"
                    strokeWidth={1.2 * invZoom}
                    strokeDasharray={`${5 * invZoom} ${3.5 * invZoom}`}
                    pointerEvents="none"
                  />
                )}

                {/* Net sew interior fill */}
                <path
                  d={netContourPathD}
                  fill="rgba(216, 164, 99, 0.13)"
                  stroke="none"
                  pointerEvents="none"
                />

                {/* Diagonal fold guide fallback when Marks overlay is hidden */}
                {!showCraftMarks && renderPanelFoldLine(panel ?? undefined, activeContour)}

                {/* Authoritative 2D stitch lines, edge finishes, grainlines, notches, hardware, clasps & ornament marks */}
                {showCraftMarks && craftOverlay && (
                  <g
                    data-draft-craft-marks="true"
                    transform={`translate(${(-activeContour.originX).toFixed(2)}, ${(activeContour.originY + craftOverlay.offsetY).toFixed(2)})`}
                    pointerEvents="none"
                    opacity={0.92}
                    dangerouslySetInnerHTML={{ __html: craftOverlay.innerSvg }}
                  />
                )}

                {/* Subtle active piece title watermark centered inside piece */}
                {(() => {
                  const b = computePanelLocalBounds(activeContour);
                  if (b.maxY - b.minY < 32) return null;
                  return (
                    <text
                      x={(b.minX + b.maxX) * 0.5}
                      y={-((b.minY + b.maxY) * 0.5)}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize={11.5 * invZoom}
                      fontWeight={700}
                      fill="rgba(120, 53, 15, 0.34)"
                      pointerEvents="none"
                    >
                      {humanize(activeContour.panelName)}
                    </text>
                  );
                })()}

                {/* Clickable & hoverable individual Bézier / line edges */}
                {activeContour.segments.map((seg) => {
                  const s = nodeMap.get(seg.startNodeId);
                  const e = nodeMap.get(seg.endNodeId);
                  const d = buildSegmentPathD(seg, nodeMap);
                  if (!s || !e || !d) return null;
                  const isSelected = selectedSegmentId === seg.id;
                  const isHovered = hoveredSegmentId === seg.id;
                  const isWalkHighlighted =
                    Boolean(highlightedSeam) &&
                    ((highlightedSeam!.panelA === activeContour.panelName &&
                      segmentMatchesEdgeName(activeContour, seg, highlightedSeam!.edgeA)) ||
                      (highlightedSeam!.panelB === activeContour.panelName &&
                        segmentMatchesEdgeName(activeContour, seg, highlightedSeam!.edgeB)));
                  const { mid, outwardNormal } = cubicMidpointAndNormal(
                    s,
                    seg.c1,
                    seg.c2,
                    e,
                    seg.curved,
                  );
                  const labelDist = (showSA ? activeContour.seamAllowanceMm : 0) + 15 * invZoom;

                  const strokeColor = isWalkHighlighted
                    ? seamStatusColor(highlightedSeam!.status)
                    : isSelected
                      ? '#d97706'
                      : isHovered
                        ? '#0284c7'
                        : '#0f172a';

                  return (
                    <g key={seg.id}>
                      {/* Wide transparent hit area for clicking edges */}
                      <path
                        data-draft-edge={seg.id}
                        d={d}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={14 * invZoom}
                        style={{ cursor: 'pointer' }}
                        onMouseEnter={() => setHoveredSegmentId(seg.id)}
                        onMouseLeave={() =>
                          setHoveredSegmentId((cur) => (cur === seg.id ? null : cur))
                        }
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setSelectedSegmentId(seg.id);
                          setStatusMessage(
                            `${seg.label} · ${seg.lengthMm.toFixed(1)}mm${seg.curved ? ' (Bézier curve)' : ' (Straight — drag ○ handles to curve)'}`,
                          );
                        }}
                      />
                      {/* Visible edge stroke */}
                      <path
                        d={d}
                        fill="none"
                        stroke={strokeColor}
                        strokeWidth={
                          (isWalkHighlighted ? 3.2 : isSelected || isHovered ? 2.5 : 1.75) * invZoom
                        }
                        strokeLinecap="round"
                        pointerEvents="none"
                      />
                      {/* Millimeter length badge */}
                      {showLengths && seg.lengthMm >= 18 && (
                        <text
                          x={mid.x + outwardNormal.x * labelDist}
                          y={-(mid.y + outwardNormal.y * labelDist)}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fontSize={10.5 * invZoom}
                          fontFamily="var(--mono)"
                          fontWeight={isSelected || isWalkHighlighted ? 700 : 500}
                          fill={
                            isWalkHighlighted
                              ? seamStatusColor(highlightedSeam!.status)
                              : isSelected
                                ? '#b45309'
                                : '#475569'
                          }
                          pointerEvents="none"
                        >
                          {seg.lengthMm.toFixed(0)}mm
                        </text>
                      )}
                    </g>
                  );
                })}

                {/* Editable Darts (V-legs + draggable magenta apex & width handles) */}
                {activeContour.darts.map((dart) => {
                  const perpX = -Math.sin(dart.angleRad);
                  const perpY = Math.cos(dart.angleRad);
                  const halfW = dart.widthMm * 0.5;
                  const legLx = dart.baseX + perpX * halfW;
                  const legLy = dart.baseY + perpY * halfW;
                  const legRx = dart.baseX - perpX * halfW;
                  const legRy = dart.baseY - perpY * halfW;
                  const apexR = 6.2 * invZoom;
                  const legR = 4.6 * invZoom;

                  return (
                    <g key={dart.name} data-draft-dart={dart.name}>
                      <line
                        x1={dart.baseX}
                        y1={-dart.baseY}
                        x2={dart.apexX}
                        y2={-dart.apexY}
                        stroke="#c026d3"
                        strokeWidth={1.1 * invZoom}
                        strokeDasharray={`${4 * invZoom} ${3 * invZoom}`}
                        pointerEvents="none"
                      />
                      <path
                        d={`M ${legLx.toFixed(2)} ${(-legLy).toFixed(2)} L ${dart.apexX.toFixed(2)} ${(-dart.apexY).toFixed(2)} L ${legRx.toFixed(2)} ${(-legRy).toFixed(2)}`}
                        fill="rgba(192, 38, 211, 0.10)"
                        stroke="#c026d3"
                        strokeWidth={1.8 * invZoom}
                        pointerEvents="none"
                      />
                      <circle
                        data-draft-dart-width={`${dart.name}:left`}
                        cx={legLx}
                        cy={-legLy}
                        r={legR}
                        fill="#ffffff"
                        stroke="#c026d3"
                        strokeWidth={1.6 * invZoom}
                        style={{ cursor: 'ew-resize' }}
                        onPointerDown={(e) =>
                          startDrag(e, { kind: 'dart_width', dartName: dart.name, sign: 1 })
                        }
                      >
                        <title>
                          Drag to widen/narrow dart {dart.name} ({dart.widthMm.toFixed(1)}mm)
                        </title>
                      </circle>
                      <circle
                        data-draft-dart-width={`${dart.name}:right`}
                        cx={legRx}
                        cy={-legRy}
                        r={legR}
                        fill="#ffffff"
                        stroke="#c026d3"
                        strokeWidth={1.6 * invZoom}
                        style={{ cursor: 'ew-resize' }}
                        onPointerDown={(e) =>
                          startDrag(e, { kind: 'dart_width', dartName: dart.name, sign: -1 })
                        }
                      >
                        <title>
                          Drag to widen/narrow dart {dart.name} ({dart.widthMm.toFixed(1)}mm)
                        </title>
                      </circle>
                      <polygon
                        data-draft-dart-apex={dart.name}
                        points={`${dart.apexX},${-dart.apexY - apexR} ${dart.apexX + apexR},${-dart.apexY} ${dart.apexX},${-dart.apexY + apexR} ${dart.apexX - apexR},${-dart.apexY}`}
                        fill="#d946ef"
                        stroke="#ffffff"
                        strokeWidth={1.5 * invZoom}
                        style={{ cursor: 'move' }}
                        onPointerDown={(e) =>
                          startDrag(e, { kind: 'dart_apex', dartName: dart.name })
                        }
                      >
                        <title>
                          Drag dart apex {dart.name} (length {dart.lengthMm.toFixed(0)}mm)
                        </title>
                      </polygon>
                    </g>
                  );
                })}

                {/* Cubic Bézier Tangent Arms & Draggable Curve Handles (○) */}
                {activeContour.segments.map((seg) => {
                  const showForThis =
                    selectedSegmentId === seg.id || (showAllHandles && seg.curved);
                  if (!showForThis) return null;
                  const s = nodeMap.get(seg.startNodeId);
                  const e = nodeMap.get(seg.endNodeId);
                  if (!s || !e) return null;
                  const hr = 4.8 * invZoom;
                  const hitR = 11 * invZoom;

                  return (
                    <g key={`bez-${seg.id}`} data-draft-bezier={seg.id}>
                      <line
                        x1={s.x}
                        y1={-s.y}
                        x2={seg.c1.x}
                        y2={-seg.c1.y}
                        stroke="#0284c7"
                        strokeWidth={1.15 * invZoom}
                        strokeOpacity={0.75}
                        pointerEvents="none"
                      />
                      <line
                        x1={e.x}
                        y1={-e.y}
                        x2={seg.c2.x}
                        y2={-seg.c2.y}
                        stroke="#0284c7"
                        strokeWidth={1.15 * invZoom}
                        strokeOpacity={0.75}
                        pointerEvents="none"
                      />
                      <g
                        data-draft-handle={`${seg.id}:c1`}
                        style={{ cursor: 'grab' }}
                        onPointerDown={(ev) =>
                          startDrag(ev, {
                            kind: 'handle',
                            segmentId: seg.id,
                            slot: 'c1',
                            label: seg.label,
                          })
                        }
                      >
                        <title>Drag Bézier handle C1 for {seg.label}</title>
                        <circle cx={seg.c1.x} cy={-seg.c1.y} r={hitR} fill="transparent" />
                        <circle
                          cx={seg.c1.x}
                          cy={-seg.c1.y}
                          r={hr}
                          fill="#ffffff"
                          stroke="#0284c7"
                          strokeWidth={1.7 * invZoom}
                        />
                      </g>
                      <g
                        data-draft-handle={`${seg.id}:c2`}
                        style={{ cursor: 'grab' }}
                        onPointerDown={(ev) =>
                          startDrag(ev, {
                            kind: 'handle',
                            segmentId: seg.id,
                            slot: 'c2',
                            label: seg.label,
                          })
                        }
                      >
                        <title>Drag Bézier handle C2 for {seg.label}</title>
                        <circle cx={seg.c2.x} cy={-seg.c2.y} r={hitR} fill="transparent" />
                        <circle
                          cx={seg.c2.x}
                          cy={-seg.c2.y}
                          r={hr}
                          fill="#ffffff"
                          stroke="#0284c7"
                          strokeWidth={1.7 * invZoom}
                        />
                      </g>
                    </g>
                  );
                })}

                {/* Draggable Anchor Vertices (□) + Intra-Panel Mirror Halo */}
                {(() => {
                  const focusedNode = hoveredNodeId
                    ? (nodeMap.get(hoveredNodeId) ?? null)
                    : selectedNodeId
                      ? (nodeMap.get(selectedNodeId) ?? null)
                      : null;
                  const intraMirrorId =
                    effMirror &&
                    activeContour.symmetric &&
                    focusedNode?.mirrorNodeId &&
                    focusedNode.mirrorNodeId !== focusedNode.id
                      ? focusedNode.mirrorNodeId
                      : null;
                  const intraMirrorNode = intraMirrorId ? (nodeMap.get(intraMirrorId) ?? null) : null;

                  return (
                    <>
                      {focusedNode && intraMirrorNode && (
                        <line
                          x1={focusedNode.x}
                          y1={-focusedNode.y}
                          x2={intraMirrorNode.x}
                          y2={-intraMirrorNode.y}
                          stroke="#f59e0b"
                          strokeWidth={1.3 * invZoom}
                          strokeDasharray={`${4 * invZoom} ${3 * invZoom}`}
                          strokeOpacity={0.75}
                          pointerEvents="none"
                        />
                      )}
                      {activeContour.nodes.map((node) => {
                        const isSelected = selectedNodeId === node.id;
                        const isHovered = hoveredNodeId === node.id;
                        const isIntraMirrorTwin = intraMirrorId === node.id;
                        const half = (isSelected || isHovered ? 5.8 : 4.8) * invZoom;
                        const hitHalf = 11 * invZoom;
                        return (
                          <g
                            key={node.id}
                            data-draft-node={node.id}
                            style={{ cursor: 'move' }}
                            onMouseEnter={() => setHoveredNodeId(node.id)}
                            onMouseLeave={() =>
                              setHoveredNodeId((cur) => (cur === node.id ? null : cur))
                            }
                            onPointerDown={(ev) =>
                              startDrag(ev, { kind: 'node', nodeId: node.id, label: node.label })
                            }
                          >
                            <title>
                              {node.label} ({node.x.toFixed(1)}, {node.y.toFixed(1)}mm) — Drag to
                              move point (hold Shift to lock axis
                              {effMirror && partnerPanelName
                                ? ` · ⇄ mirrored with ${humanize(partnerPanelName)}`
                                : effMirror && activeContour.symmetric
                                  ? ' · ⇄ mirrored L/R'
                                  : ''}
                              )
                            </title>
                            {isIntraMirrorTwin && (
                              <circle
                                cx={node.x}
                                cy={-node.y}
                                r={10.5 * invZoom}
                                fill="rgba(245, 158, 11, 0.16)"
                                stroke="#f59e0b"
                                strokeWidth={1.6 * invZoom}
                                strokeDasharray={`${3 * invZoom} ${2.5 * invZoom}`}
                                pointerEvents="none"
                              />
                            )}
                            <rect
                              x={node.x - hitHalf}
                              y={-node.y - hitHalf}
                              width={hitHalf * 2}
                              height={hitHalf * 2}
                              fill="transparent"
                            />
                            <rect
                              x={node.x - half}
                              y={-node.y - half}
                              width={half * 2}
                              height={half * 2}
                              rx={1.5 * invZoom}
                              fill={
                                isSelected || isIntraMirrorTwin
                                  ? '#f59e0b'
                                  : isHovered
                                    ? '#fef3c7'
                                    : '#ffffff'
                              }
                              stroke={isSelected || isHovered ? '#78350f' : '#b45309'}
                              strokeWidth={1.8 * invZoom}
                            />
                          </g>
                        );
                      })}
                    </>
                  );
                })()}
              </g>
            )}

            {/* 3. Live Cross-Panel Mirror Tether connecting active vertex <-> mirrored partner vertex */}
            {effMirror &&
              activeContour &&
              partnerEditableContour &&
              (() => {
                const focusedNode = hoveredNodeId
                  ? (nodeMap.get(hoveredNodeId) ?? null)
                  : selectedNodeId
                    ? (nodeMap.get(selectedNodeId) ?? null)
                    : null;
                if (!focusedNode?.crossMirrorNodeId) return null;
                const partnerNode = partnerEditableContour.nodes.find(
                  (n) => n.id === focusedNode.crossMirrorNodeId,
                );
                if (!partnerNode) return null;
                const ax = activeContour.originX + focusedNode.x;
                const ay = -(activeContour.originY + focusedNode.y);
                const bx = partnerEditableContour.originX + partnerNode.x;
                const by = -(partnerEditableContour.originY + partnerNode.y);
                const mx = (ax + bx) * 0.5;
                const my = (ay + by) * 0.5;
                return (
                  <g data-draft-mirror-tether="true" pointerEvents="none">
                    <line
                      x1={ax}
                      y1={ay}
                      x2={bx}
                      y2={by}
                      stroke="#f59e0b"
                      strokeWidth={1.6 * invZoom}
                      strokeDasharray={`${5 * invZoom} ${3.5 * invZoom}`}
                      strokeOpacity={0.85}
                    />
                    <circle
                      cx={mx}
                      cy={my}
                      r={9.5 * invZoom}
                      fill="#fffbeb"
                      stroke="#d97706"
                      strokeWidth={1.3 * invZoom}
                    />
                    <text
                      x={mx}
                      y={my}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize={10 * invZoom}
                      fontWeight={700}
                      fill="#b45309"
                    >
                      ⇄
                    </text>
                  </g>
                );
              })()}
          </svg>
        ) : (
          <div className="draft-empty">Select a pattern piece to start drafting.</div>
        )}
      </div>

      {/* Bottom Solid Status + Walk-Seam Differential Inspector */}
      <div className="draft-footer">
        <div className="draft-status-row">
          <span className="draft-status-text">
            {statusMessage ??
              'All pieces shown on one drafting sheet · Click any piece to edit □ points, ○ Bézier curves & ◆ darts · Scroll to zoom'}
          </span>
          {selectedSegment && (
            <button
              type="button"
              className="draft-mini-btn"
              onClick={handleToggleSelectedSegmentCurve}
              title={
                selectedSegment.curved
                  ? 'Convert selected curve back to a straight edge'
                  : 'Convert straight edge into an editable Bézier curve'
              }
            >
              {selectedSegment.curved ? 'Straighten Edge' : 'Curve Edge'}
            </button>
          )}
        </div>

        {panelSeams.length > 0 && (
          <div className="walk-seam-strip" role="region" aria-label="Walk Seam length check">
            <span className="walk-seam-title">Walk Seam</span>
            <div className="walk-seam-chips">
              {panelSeams.map((s) => {
                const isPanelA = s.panelA === activePanelName;
                const myEdge = isPanelA ? s.edgeA : s.edgeB;
                const partnerPanel = isPanelA ? s.panelB : s.panelA;
                const myLen = isPanelA ? s.lengthAMm : s.lengthBMm;
                const partnerLen = isPanelA ? s.lengthBMm : s.lengthAMm;
                const relDelta = Math.round((myLen - partnerLen) * 10) / 10;
                const deltaStr =
                  Math.abs(relDelta) < 0.2
                    ? '0.0mm'
                    : `${relDelta > 0 ? '+' : ''}${relDelta.toFixed(1)}mm`;
                return (
                  <div
                    key={s.seamName}
                    className={`walk-seam-chip status-${s.status}`}
                    style={{ cursor: 'pointer' }}
                    onMouseEnter={() => setHoveredSeamName(s.seamName)}
                    onMouseLeave={() =>
                      setHoveredSeamName((cur) => (cur === s.seamName ? null : cur))
                    }
                    onClick={() => {
                      if (partnerPanel !== activePanelName) onSelectPanel(partnerPanel);
                    }}
                    title={`${s.panelA}.${s.edgeA} (${s.lengthAMm}mm) ↔ ${s.panelB}.${s.edgeB} (${s.lengthBMm}mm) · Hover to highlight both edges · Click to jump to ${humanize(partnerPanel)}`}
                  >
                    <span className="walk-seam-name">
                      {humanize(myEdge)} ↔ {humanize(partnerPanel)}
                    </span>
                    <span className="walk-seam-metric">
                      {myLen.toFixed(1)} / {partnerLen.toFixed(1)}mm
                    </span>
                    <span className={`walk-seam-badge ${s.status}`}>
                      {s.status === 'matched'
                        ? 'Matched'
                        : s.status === 'ease'
                          ? `${deltaStr} Ease`
                          : `${deltaStr} Diff`}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
