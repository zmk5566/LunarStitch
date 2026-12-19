import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LunarIr, Point2D } from '@lunarstitch/core';
import {
  cloneDraftOverrides,
  setAnchorNodePosition,
  setDartGeometryEdit,
  setSegmentHandlePosition,
  type DraftCurveSegment,
  type PanelDraftContour,
  type PatternDraftOverrides,
  type SeamWalkAudit,
} from '@lunarstitch/plugin-pattern-editor';

interface PatternDraftPanelProps {
  ir: LunarIr | null;
  panelNames: string[];
  activePanelName: string | null;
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

function computePanelBounds(contour: PanelDraftContour): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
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

/**
 * Dedicated 2D Pattern Drafting Table powered by `@lunarstitch/plugin-pattern-editor`.
 * Supports true point-based + cubic Bézier curve handle sculpting, dart apex/intake
 * editing, horizontal L/R mirror symmetry, zoom/pan mm drafting mat, and live Walk-Seam
 * length differential feedback.
 */
export function PatternDraftPanel({
  ir,
  panelNames,
  activePanelName,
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
  const [camera, setCamera] = useState({ cx: 200, cy: 200, zoom: 1.0 });
  const [mirrorSymmetry, setMirrorSymmetry] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [showSA, setShowSA] = useState(true);
  const [showLengths, setShowLengths] = useState(true);
  const [showAllHandles, setShowAllHandles] = useState(true);
  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredSegmentId, setHoveredSegmentId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const cameraRef = useRef(camera);
  cameraRef.current = camera;
  const stageSizeRef = useRef(stageSize);
  stageSizeRef.current = stageSize;

  // Measure drafting canvas container
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 20 && rect.height > 20) {
        setStageSize({ width: rect.width, height: rect.height });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fitToContour = useCallback(
    (contour: PanelDraftContour | null) => {
      if (!contour) return;
      const b = computePanelBounds(contour);
      const pad = Math.max(45, contour.seamAllowanceMm + 35);
      const spanW = Math.max(80, b.maxX - b.minX + pad * 2);
      const spanH = Math.max(80, b.maxY - b.minY + pad * 2);
      const { width, height } = stageSizeRef.current;
      const zoom = Math.max(0.25, Math.min(4.0, Math.min(width / spanW, height / spanH) * 0.92));
      setCamera({
        cx: (b.minX + b.maxX) * 0.5,
        cy: (b.minY + b.maxY) * 0.5,
        zoom,
      });
    },
    [],
  );

  // Auto-fit when switching active panel or project
  const lastFittedKeyRef = useRef<string>('');
  useEffect(() => {
    if (!activeContour || !ir) return;
    const key = `${ir.project}:${activeContour.panelName}`;
    if (lastFittedKeyRef.current !== key) {
      lastFittedKeyRef.current = key;
      setSelectedNodeId(null);
      setSelectedSegmentId(null);
      setStatusMessage(null);
      fitToContour(activeContour);
    }
  }, [activeContour, ir, fitToContour]);

  const panel = activePanelName && ir ? ir.panels[activePanelName] : null;
  const nodeMap = useMemo(
    () => new Map((activeContour?.nodes ?? []).map((n) => [n.id, n])),
    [activeContour],
  );

  // Convert client pointer coordinates -> panel-local mm coordinates (Y upward)
  const clientToLocalMm = useCallback((clientX: number, clientY: number): Point2D => {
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

  // SVG viewBox mapped directly from camera { cx, cy, zoom } where SVG Y = -localY
  const viewBox = useMemo(() => {
    const vw = stageSize.width / camera.zoom;
    const vh = stageSize.height / camera.zoom;
    const minX = camera.cx - vw * 0.5;
    const minY = -camera.cy - vh * 0.5;
    return { minX, minY, width: vw, height: vh };
  }, [stageSize, camera]);

  const invZoom = 1 / Math.max(0.2, camera.zoom);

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
      const startLocal = clientToLocalMm(e.clientX, e.clientY);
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

      const computeNext = (ev: PointerEvent): { next: PatternDraftOverrides; label: string; status: string } | null => {
        const cur = clientToLocalMm(ev.clientX, ev.clientY);
        const effMirror = mirrorSymmetry && activeContour.symmetric;

        if (target.kind === 'node' && startNode) {
          let nx = cur.x;
          let ny = cur.y;
          if (ev.shiftKey) {
            if (Math.abs(cur.x - startNode.x) >= Math.abs(cur.y - startNode.y)) ny = startNode.y;
            else nx = startNode.x;
          }
          const next = setAnchorNodePosition(baseContour, startOverrides, target.nodeId, nx, ny, effMirror);
          const dx = nx - startNode.baseX;
          const dy = ny - startNode.baseY;
          return {
            next,
            label: `Draft ${humanize(activeContour.panelName)}: ${target.label}`,
            status: `${target.label} · Δx ${dx >= 0 ? '+' : ''}${dx.toFixed(1)}mm, Δy ${dy >= 0 ? '+' : ''}${dy.toFixed(1)}mm`,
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
            effMirror,
          );
          return {
            next,
            label: `Draft ${humanize(activeContour.panelName)}: ${target.label} curve`,
            status: `${target.label} Bézier ${target.slot.toUpperCase()} (${cur.x.toFixed(0)}, ${cur.y.toFixed(0)})mm`,
          };
        }

        if (target.kind === 'dart_apex' && startDart) {
          const next = setDartGeometryEdit(
            baseContour,
            startOverrides,
            target.dartName,
            { targetApexX: cur.x, targetApexY: cur.y },
            effMirror,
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
            effMirror,
          );
          return {
            next,
            label: `Draft ${humanize(activeContour.panelName)}: Dart width ${nextWidth.toFixed(0)}mm`,
            status: `Dart ${humanize(target.dartName)} intake · ${nextWidth.toFixed(1)}mm`,
          };
        }

        void startLocal;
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
    [baseContour, activeContour, overrides, clientToLocalMm, mirrorSymmetry, onUpdateOverrides],
  );

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const before = clientToLocalMm(e.clientX, e.clientY);
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    setCamera((prev) => {
      const nextZoom = Math.max(0.22, Math.min(6.0, prev.zoom * factor));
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
    const pOv = next.panels[activeContour.panelName];
    const startOv = pOv.nodes[seg.startNodeId] ?? { dx: 0, dy: 0 };
    const endOv = pOv.nodes[seg.endNodeId] ?? { dx: 0, dy: 0 };

    // Set straight 1/3 - 2/3 handles (or slight outward bow if already straight)
    const wantStraight = seg.curved;
    const tC1: Point2D = {
      x: start.x + (end.x - start.x) / 3,
      y: start.y + (end.y - start.y) / 3,
    };
    const tC2: Point2D = {
      x: start.x + ((end.x - start.x) * 2) / 3,
      y: start.y + ((end.y - start.y) * 2) / 3,
    };
    if (!wantStraight) {
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const len = Math.hypot(dx, dy) || 1;
      const bow = Math.min(22, len * 0.1);
      tC1.x += (dy / len) * bow;
      tC1.y += (-dx / len) * bow;
      tC2.x += (dy / len) * bow;
      tC2.y += (-dx / len) * bow;
    }

    pOv.segments[seg.id] = {
      dc1x: Math.round((tC1.x - (baseSeg.baseC1.x + startOv.dx)) * 100) / 100,
      dc1y: Math.round((tC1.y - (baseSeg.baseC1.y + startOv.dy)) * 100) / 100,
      dc2x: Math.round((tC2.x - (baseSeg.baseC2.x + endOv.dx)) * 100) / 100,
      dc2y: Math.round((tC2.y - (baseSeg.baseC2.y + endOv.dy)) * 100) / 100,
      curved: !wantStraight,
    };

    onUpdateOverrides(next, {
      commit: true,
      label: `Draft ${humanize(activeContour.panelName)}: ${wantStraight ? 'Straighten' : 'Curve'} ${seg.label}`,
    });
  };

  // Seams touching this active panel for live Walk-Seam readout
  const panelSeams = useMemo(() => {
    if (!seamWalk || !activePanelName) return [];
    return seamWalk.seams.filter(
      (s) => s.panelA === activePanelName || s.panelB === activePanelName,
    );
  }, [seamWalk, activePanelName]);

  // Build seam-allowance outer cut polygon path in local drafting coords (svgY = -localY)
  const cutOutlinePathD = useMemo(() => {
    if (!panel || !activeContour || !showSA || activeContour.seamAllowanceMm <= 0) return null;
    const ox = activeContour.originX;
    const oy = activeContour.originY;
    if (panel.outline.length < 3) return null;
    return (
      panel.outline
        .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${(pt.x - ox).toFixed(2)} ${(-(pt.y - oy)).toFixed(2)}`)
        .join(' ') + ' Z'
    );
  }, [panel, activeContour, showSA]);

  // Build filled net contour path
  const netContourPathD = useMemo(() => {
    if (!activeContour || activeContour.segments.length === 0) return '';
    const parts: string[] = [];
    activeContour.segments.forEach((seg, idx) => {
      const s = nodeMap.get(seg.startNodeId);
      const e = nodeMap.get(seg.endNodeId);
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
  }, [activeContour, nodeMap]);

  const selectedSegment: DraftCurveSegment | null =
    activeContour?.segments.find((s) => s.id === selectedSegmentId) ?? null;

  return (
    <div className="draft-panel">
      {/* Top solid drafting toolbar */}
      <div className="draft-toolbar">
        <div className="draft-toolbar-group">
          <span className="draft-plugin-badge" title="Powered by @lunarstitch/plugin-pattern-editor">
            ✎ Pattern Draft
          </span>
          <div className="draft-piece-tabs" role="tablist" aria-label="Select pattern piece to draft">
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
                >
                  <span>{humanize(pName)}</span>
                  {mod && <span className="draft-piece-dot" aria-label="Modified" />}
                </button>
              );
            })}
          </div>
        </div>

        <div className="draft-toolbar-group">
          {activeContour?.symmetric && (
            <button
              type="button"
              className={`draft-tool-btn ${mirrorSymmetry ? 'active' : ''}`}
              onClick={() => setMirrorSymmetry((v) => !v)}
              title="Mirror left/right edits symmetrically across centerline"
            >
              ⇄ Mirror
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
              onClick={() => setCamera((c) => ({ ...c, zoom: Math.max(0.22, c.zoom * 0.82) }))}
              title="Zoom out"
              aria-label="Zoom out"
            >
              −
            </button>
            <button
              type="button"
              className="draft-tool-btn"
              onClick={() => fitToContour(activeContour)}
              title="Fit piece to drafting table"
            >
              Fit
            </button>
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
            title="Show live 3D garment/bag preview alongside the drafting table"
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

      {/* Main Vector Drafting Mat */}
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
        {activeContour ? (
          <svg
            className="draft-svg"
            viewBox={`${viewBox.minX.toFixed(2)} ${viewBox.minY.toFixed(2)} ${viewBox.width.toFixed(2)} ${viewBox.height.toFixed(2)}`}
            preserveAspectRatio="xMidYMid meet"
            aria-label={`2D Pattern Draft Canvas for ${activeContour.panelName}`}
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

            {/* Full-viewport drafting paper & millimeter grid */}
            <rect
              data-draft-bg="true"
              x={viewBox.minX - 2000}
              y={viewBox.minY - 2000}
              width={viewBox.width + 4000}
              height={viewBox.height + 4000}
              fill={showGrid ? 'url(#draft-grid-50)' : '#faf6ef'}
            />

            {/* Subtle symmetry centerline guide on symmetric pieces */}
            {activeContour.symmetric && (() => {
              const b = computePanelBounds(activeContour);
              const midX = (b.minX + b.maxX) * 0.5;
              return (
                <line
                  x1={midX}
                  y1={-(b.maxY + 24)}
                  x2={midX}
                  y2={-(b.minY - 24)}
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
                fill="rgba(255, 255, 255, 0.52)"
                stroke="#64748b"
                strokeWidth={1.2 * invZoom}
                strokeDasharray={`${5 * invZoom} ${3.5 * invZoom}`}
                pointerEvents="none"
              />
            )}

            {/* Net sew interior fill */}
            <path
              d={netContourPathD}
              fill="rgba(216, 164, 99, 0.10)"
              stroke="none"
              pointerEvents="none"
            />

            {/* Clickable & hoverable individual Bézier / line edges */}
            {activeContour.segments.map((seg) => {
              const s = nodeMap.get(seg.startNodeId);
              const e = nodeMap.get(seg.endNodeId);
              if (!s || !e) return null;
              const d = seg.curved
                ? `M ${s.x.toFixed(2)} ${(-s.y).toFixed(2)} C ${seg.c1.x.toFixed(2)} ${(-seg.c1.y).toFixed(2)}, ${seg.c2.x.toFixed(2)} ${(-seg.c2.y).toFixed(2)}, ${e.x.toFixed(2)} ${(-e.y).toFixed(2)}`
                : `M ${s.x.toFixed(2)} ${(-s.y).toFixed(2)} L ${e.x.toFixed(2)} ${(-e.y).toFixed(2)}`;
              const isSelected = selectedSegmentId === seg.id;
              const isHovered = hoveredSegmentId === seg.id;
              const { mid, outwardNormal } = cubicMidpointAndNormal(s, seg.c1, seg.c2, e, seg.curved);
              const labelDist = (showSA ? activeContour.seamAllowanceMm : 0) + 15 * invZoom;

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
                    onMouseLeave={() => setHoveredSegmentId((cur) => (cur === seg.id ? null : cur))}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      setSelectedSegmentId(seg.id);
                      setStatusMessage(`${seg.label} · ${seg.lengthMm.toFixed(1)}mm${seg.curved ? ' (Bézier curve)' : ' (Straight — drag ○ handles to curve)'}`);
                    }}
                  />
                  {/* Visible edge stroke */}
                  <path
                    d={d}
                    fill="none"
                    stroke={isSelected ? '#d97706' : isHovered ? '#0284c7' : '#0f172a'}
                    strokeWidth={(isSelected || isHovered ? 2.5 : 1.75) * invZoom}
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
                      fontWeight={isSelected ? 700 : 500}
                      fill={isSelected ? '#b45309' : '#475569'}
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
                  {/* Dart fold centerline */}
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
                  {/* Dart stitching legs */}
                  <path
                    d={`M ${legLx.toFixed(2)} ${(-legLy).toFixed(2)} L ${dart.apexX.toFixed(2)} ${(-dart.apexY).toFixed(2)} L ${legRx.toFixed(2)} ${(-legRy).toFixed(2)}`}
                    fill="rgba(192, 38, 211, 0.10)"
                    stroke="#c026d3"
                    strokeWidth={1.8 * invZoom}
                    pointerEvents="none"
                  />
                  {/* Left/Right intake width handles */}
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
                    <title>Drag to widen/narrow dart {dart.name} ({dart.widthMm.toFixed(1)}mm)</title>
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
                    <title>Drag to widen/narrow dart {dart.name} ({dart.widthMm.toFixed(1)}mm)</title>
                  </circle>
                  {/* Draggable Dart Apex Diamond */}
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
                    <title>Drag dart apex {dart.name} (length {dart.lengthMm.toFixed(0)}mm)</title>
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
                  {/* Handle C1 */}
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
                  {/* Handle C2 */}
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

            {/* Draggable Anchor Vertices (□) */}
            {activeContour.nodes.map((node) => {
              const isSelected = selectedNodeId === node.id;
              const half = (isSelected ? 5.8 : 4.8) * invZoom;
              const hitHalf = 11 * invZoom;
              return (
                <g
                  key={node.id}
                  data-draft-node={node.id}
                  style={{ cursor: 'move' }}
                  onPointerDown={(ev) =>
                    startDrag(ev, { kind: 'node', nodeId: node.id, label: node.label })
                  }
                >
                  <title>
                    {node.label} ({node.x.toFixed(1)}, {node.y.toFixed(1)}mm) — Drag to move point
                    (hold Shift to lock axis)
                  </title>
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
                    fill={isSelected ? '#f59e0b' : '#ffffff'}
                    stroke={isSelected ? '#78350f' : '#b45309'}
                    strokeWidth={1.8 * invZoom}
                  />
                </g>
              );
            })}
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
              'Drag □ points, ○ Bézier curve handles, or ◆ dart apex · Click any edge to inspect/curve · Scroll to zoom'}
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
                    title={`${s.panelA}.${s.edgeA} (${s.lengthAMm}mm) ↔ ${s.panelB}.${s.edgeB} (${s.lengthBMm}mm)`}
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
