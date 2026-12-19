import { useEffect, useMemo, useRef, useState } from 'react';
import type { LunarIr, PanelMesh3D } from '@lunarstitch/core';
import type { PanelStrainField } from '@lunarstitch/plugin-mannequin';
import {
  computePattern2DHandles,
  type Pattern2DHandle,
} from './pattern-2d-handles.ts';
import {
  authoredToSvgPoint,
  map2dAuthoredPointToLinkedSurface,
  strainColorHex,
  svgToAuthoredPoint,
  type LinkedSurfacePoint,
  type SvgCoordinateTransform,
} from './surface-correspondence.ts';

interface PatternView2DProps {
  svgText: string;
  activeSourceText?: string;
  ir: LunarIr | null;
  panelMeshes: PanelMesh3D[];
  strainFields: Record<string, PanelStrainField>;
  selectedPanel: string | null;
  hoveredPanel: string | null;
  hoveredSurface: LinkedSurfacePoint | null;
  onSelectPanel: (panelName: string | null) => void;
  onHoverSurface: (surface: LinkedSurfacePoint | null) => void;
  onApply2DHandleEdit?: (
    handle: Pattern2DHandle,
    nextValueMm: number,
    options: { commit: boolean },
  ) => void;
  techMode?: boolean;
  isMaximized?: boolean;
  onToggleMaximize?: () => void;
  onCollapsePane?: () => void;
}

const LAYER_IDS = [
  'CUT',
  'SEW_LINE',
  'STITCH_MARK',
  'EDGE_FINISH',
  'FOLD',
  'ZIPPER',
  'PUNCH',
  'DART',
  'NOTCH',
  'GRAINLINE',
  'HARDWARE',
];
const LAYER_SWATCH: Record<string, string> = {
  CUT: '#cbd5e1',
  SEW_LINE: '#0ea5e9',
  STITCH_MARK: '#3b82f6',
  EDGE_FINISH: '#f43f5e',
  FOLD: '#a855f7',
  ZIPPER: '#d97706',
  PUNCH: '#dc2626',
  DART: '#d946ef',
  NOTCH: '#f97316',
  GRAINLINE: '#14b8a6',
  HARDWARE: '#d97706',
};
const SVG_NS = 'http://www.w3.org/2000/svg';

function readSvgTransform(svg: SVGSVGElement): SvgCoordinateTransform | null {
  const maxY = Number(svg.getAttribute('data-bounds-max-y'));
  const margin = Number(svg.getAttribute('data-margin') ?? '10');
  if (Number.isFinite(maxY) && Number.isFinite(margin)) {
    return { maxY, margin };
  }
  const vb = svg.viewBox.baseVal;
  if (vb && vb.height > 0) {
    return { maxY: vb.height - 10, margin: 10 };
  }
  return null;
}

function ensureLinkedMarker(svg: SVGSVGElement): SVGGElement {
  let g = svg.querySelector<SVGGElement>('#lunar-linked-marker');
  if (g) return g;

  const vbW = svg.viewBox.baseVal?.width || 800;
  const r = Math.max(3, vbW * 0.01);
  const arm = r * 2.15;

  g = document.createElementNS(SVG_NS, 'g');
  g.setAttribute('id', 'lunar-linked-marker');
  g.setAttribute('pointer-events', 'none');
  g.setAttribute('visibility', 'hidden');

  const halo = document.createElementNS(SVG_NS, 'circle');
  halo.setAttribute('cx', '0');
  halo.setAttribute('cy', '0');
  halo.setAttribute('r', String(r * 1.45));
  halo.setAttribute('fill', 'rgba(56, 189, 248, 0.22)');
  halo.setAttribute('stroke', '#ffffff');
  halo.setAttribute('stroke-width', '3');
  halo.setAttribute('vector-effect', 'non-scaling-stroke');
  g.appendChild(halo);

  const ring = document.createElementNS(SVG_NS, 'circle');
  ring.setAttribute('data-role', 'ring');
  ring.setAttribute('cx', '0');
  ring.setAttribute('cy', '0');
  ring.setAttribute('r', String(r));
  ring.setAttribute('fill', 'none');
  ring.setAttribute('stroke', '#0284c7');
  ring.setAttribute('stroke-width', '2');
  ring.setAttribute('vector-effect', 'non-scaling-stroke');
  g.appendChild(ring);

  const crossH = document.createElementNS(SVG_NS, 'line');
  crossH.setAttribute('x1', String(-arm));
  crossH.setAttribute('y1', '0');
  crossH.setAttribute('x2', String(arm));
  crossH.setAttribute('y2', '0');
  crossH.setAttribute('stroke', '#0284c7');
  crossH.setAttribute('stroke-width', '1.4');
  crossH.setAttribute('vector-effect', 'non-scaling-stroke');
  g.appendChild(crossH);

  const crossV = document.createElementNS(SVG_NS, 'line');
  crossV.setAttribute('x1', '0');
  crossV.setAttribute('y1', String(-arm));
  crossV.setAttribute('x2', '0');
  crossV.setAttribute('y2', String(arm));
  crossV.setAttribute('stroke', '#0284c7');
  crossV.setAttribute('stroke-width', '1.4');
  crossV.setAttribute('vector-effect', 'non-scaling-stroke');
  g.appendChild(crossV);

  const dot = document.createElementNS(SVG_NS, 'circle');
  dot.setAttribute('data-role', 'dot');
  dot.setAttribute('cx', '0');
  dot.setAttribute('cy', '0');
  dot.setAttribute('r', String(r * 0.42));
  dot.setAttribute('fill', '#38bdf8');
  dot.setAttribute('stroke', '#0f172a');
  dot.setAttribute('stroke-width', '1');
  dot.setAttribute('vector-effect', 'non-scaling-stroke');
  g.appendChild(dot);

  svg.appendChild(g);
  return g;
}

const LAYER_FRIENDLY: Record<string, string> = {
  CUT: 'Cut Lines',
  SEW_LINE: 'Seam Lines',
  STITCH_MARK: 'Topstitch',
  EDGE_FINISH: 'Edge Finish',
  FOLD: 'Fold Lines',
  ZIPPER: 'Zipper',
  PUNCH: 'Stitch Holes',
  DART: 'Darts',
  NOTCH: 'Notches',
  GRAINLINE: 'Grainline',
  HARDWARE: 'Hardware',
};

export function PatternView2D({
  svgText,
  activeSourceText = '',
  ir,
  panelMeshes,
  strainFields,
  selectedPanel,
  hoveredPanel,
  hoveredSurface,
  onSelectPanel,
  onHoverSurface,
  onApply2DHandleEdit,
  techMode = false,
  isMaximized = false,
  onToggleMaximize,
  onCollapsePane,
}: PatternView2DProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [hiddenLayers, setHiddenLayers] = useState<Set<string>>(() => new Set());
  const [layersPopoverOpen, setLayersPopoverOpen] = useState(false);
  const [edit2DEnabled, setEdit2DEnabled] = useState(true);
  const [hoveredHandle, setHoveredHandle] = useState<Pattern2DHandle | null>(null);
  const [stageSizeRev, setStageSizeRev] = useState(0);
  const [dragState, setDragState] = useState<{
    handle: Pattern2DHandle;
    liveValueMm: number;
    deltaMm: number;
  } | null>(null);
  const draggingHandleRef = useRef(false);
  const suppressNextClickRef = useRef(false);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      setStageSizeRev((v) => v + 1);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const activeHandles = useMemo(
    () =>
      edit2DEnabled && onApply2DHandleEdit
        ? computePattern2DHandles(ir, activeSourceText, selectedPanel)
        : [],
    [edit2DEnabled, onApply2DHandleEdit, ir, activeSourceText, selectedPanel],
  );
  const handlesByIdRef = useRef<Map<string, Pattern2DHandle>>(new Map());
  handlesByIdRef.current = new Map(activeHandles.map((h) => [h.id, h]));

  const presentLayers = useMemo(
    () => LAYER_IDS.filter((id) => svgText.includes(`id="${id}"`)),
    [svgText],
  );

  // Only depends on svgText & hiddenLayers so DOM is NEVER torn down during 60fps hover!
  const styledSvg = useMemo(() => {
    if (!svgText) return '';
    const rules: string[] = [
      `g#SEW_LINE, g#STITCH_MARK, g#EDGE_FINISH, g#FOLD, g#ZIPPER, g#DART, g#NOTCH, g#GRAINLINE, g#PUNCH, g#HARDWARE { pointer-events: none; }`,
      `g#CUT path[data-selected="true"] { stroke: #d97706 !important; stroke-width: 2.2 !important; fill: rgba(217, 119, 6, 0.16) !important; }`,
      `g#CUT path[data-hovered="true"] { stroke: #0284c7 !important; stroke-width: 2.2 !important; fill: rgba(56, 189, 248, 0.16) !important; }`,
    ];
    for (const layerId of hiddenLayers) {
      rules.push(`g#${layerId} { display: none; }`);
    }
    const styleBlock = `<style>${rules.join(' ')}</style>`;
    return svgText.replace('</desc>', `</desc>\n  ${styleBlock}`);
  }, [svgText, hiddenLayers]);

  // Mount raw SVG markup only when styledSvg actually changes
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    stage.innerHTML = styledSvg;
  }, [styledSvg]);

  // Imperative 60fps update for linked 2D crosshair marker & panel hover/selection attributes
  useEffect(() => {
    const stage = stageRef.current;
    const svg = stage?.querySelector<SVGSVGElement>('svg');
    if (!svg) return;

    const activeHoverPanel = hoveredSurface?.panelName ?? hoveredPanel;
    const cutPaths = svg.querySelectorAll<SVGPathElement>('g#CUT path[data-panel]');
    for (const el of cutPaths) {
      const pName = el.getAttribute('data-panel');
      if (pName === selectedPanel) el.setAttribute('data-selected', 'true');
      else el.removeAttribute('data-selected');
      if (pName === activeHoverPanel) el.setAttribute('data-hovered', 'true');
      else el.removeAttribute('data-hovered');
    }

    const marker = ensureLinkedMarker(svg);
    if (!hoveredSurface) {
      marker.setAttribute('visibility', 'hidden');
      return;
    }

    const transform = readSvgTransform(svg);
    if (!transform) {
      marker.setAttribute('visibility', 'hidden');
      return;
    }

    const pt = authoredToSvgPoint(
      hoveredSurface.authoredXMm,
      hoveredSurface.authoredYMm,
      transform,
    );
    marker.setAttribute('transform', `translate(${pt.x.toFixed(2)} ${pt.y.toFixed(2)})`);
    const dot = marker.querySelector<SVGCircleElement>('[data-role="dot"]');
    const ring = marker.querySelector<SVGCircleElement>('[data-role="ring"]');
    const col = strainColorHex(hoveredSurface.stretchMax, hoveredSurface.stretchMin);
    if (dot) dot.setAttribute('fill', col);
    if (ring) ring.setAttribute('stroke', col);
    marker.setAttribute('visibility', 'visible');
  }, [styledSvg, selectedPanel, hoveredPanel, hoveredSurface]);

  // Render interactive Layer-1 semantic 2D drag handles right onto the selected piece!
  useEffect(() => {
    const stage = stageRef.current;
    const svg = stage?.querySelector<SVGSVGElement>('svg');
    if (!svg) return;

    const existing = svg.querySelector('#lunar-2d-handles');
    if (existing) existing.remove();
    const existingGuide = svg.querySelector('#lunar-2d-guide');
    if (existingGuide) existingGuide.remove();

    if (activeHandles.length === 0) return;
    const transform = readSvgTransform(svg);
    if (!transform) return;

    // Keep handles a crisp, legible ~9px screen radius regardless of split height or zoom
    const ctm = svg.getScreenCTM();
    const pxPerSvg = ctm ? Math.hypot(ctm.a, ctm.b) : 0;
    const vbW = svg.viewBox.baseVal?.width || 800;
    const r =
      pxPerSvg > 0.02
        ? Math.max(8, Math.min(46, 9.2 / pxPerSvg))
        : Math.max(10, Math.min(28, vbW * 0.022));

    // Live dashed guide line when hovering or actively dragging a handle
    const guideGroup = document.createElementNS(SVG_NS, 'g');
    guideGroup.setAttribute('id', 'lunar-2d-guide');
    guideGroup.setAttribute('pointer-events', 'none');
    const focusedHandle = dragState?.handle ?? hoveredHandle;
    if (focusedHandle) {
      const activeMatch = activeHandles.find((h) => h.id === focusedHandle.id);
      if (activeMatch) {
        const p1 =
          activeMatch.axis === 'x'
            ? authoredToSvgPoint(activeMatch.guideAxisValueMm, activeMatch.guideSpanMinMm, transform)
            : authoredToSvgPoint(activeMatch.guideSpanMinMm, activeMatch.guideAxisValueMm, transform);
        const p2 =
          activeMatch.axis === 'x'
            ? authoredToSvgPoint(activeMatch.guideAxisValueMm, activeMatch.guideSpanMaxMm, transform)
            : authoredToSvgPoint(activeMatch.guideSpanMaxMm, activeMatch.guideAxisValueMm, transform);
        const guideLine = document.createElementNS(SVG_NS, 'line');
        guideLine.setAttribute('x1', p1.x.toFixed(2));
        guideLine.setAttribute('y1', p1.y.toFixed(2));
        guideLine.setAttribute('x2', p2.x.toFixed(2));
        guideLine.setAttribute('y2', p2.y.toFixed(2));
        guideLine.setAttribute('stroke', '#d97706');
        guideLine.setAttribute('stroke-width', '1.6');
        guideLine.setAttribute('stroke-dasharray', '5 4');
        guideLine.setAttribute('vector-effect', 'non-scaling-stroke');
        guideGroup.appendChild(guideLine);
      }
    }
    svg.appendChild(guideGroup);

    const handlesGroup = document.createElementNS(SVG_NS, 'g');
    handlesGroup.setAttribute('id', 'lunar-2d-handles');

    for (const h of activeHandles) {
      const pt = authoredToSvgPoint(h.authoredXMm, h.authoredYMm, transform);
      const isDraggingThis = dragState?.handle.id === h.id;
      const isHoveredThis = hoveredHandle?.id === h.id;
      const g = document.createElementNS(SVG_NS, 'g');
      g.setAttribute('data-handle-id', h.id);
      g.setAttribute('transform', `translate(${pt.x.toFixed(2)} ${pt.y.toFixed(2)})`);
      g.style.cursor = h.axis === 'x' ? 'ew-resize' : 'ns-resize';

      const title = document.createElementNS(SVG_NS, 'title');
      title.textContent = `Drag to adjust ${h.label} (${Math.round(h.currentValueMm)}mm)`;
      g.appendChild(title);

      // Generous invisible pointer hit target
      const hit = document.createElementNS(SVG_NS, 'circle');
      hit.setAttribute('cx', '0');
      hit.setAttribute('cy', '0');
      hit.setAttribute('r', String(r * 1.55));
      hit.setAttribute('fill', 'transparent');
      g.appendChild(hit);

      // Crisp white + warm-gold outer halo for high contrast on cream paper
      const halo = document.createElementNS(SVG_NS, 'circle');
      halo.setAttribute('cx', '0');
      halo.setAttribute('cy', '0');
      halo.setAttribute('r', String(isDraggingThis ? r * 1.32 : isHoveredThis ? r * 1.24 : r * 1.14));
      halo.setAttribute(
        'fill',
        isDraggingThis
          ? 'rgba(245, 158, 11, 0.34)'
          : isHoveredThis
            ? 'rgba(216, 164, 99, 0.34)'
            : 'rgba(255, 255, 255, 0.92)',
      );
      halo.setAttribute('stroke', '#ffffff');
      halo.setAttribute('stroke-width', '2');
      halo.setAttribute('vector-effect', 'non-scaling-stroke');
      g.appendChild(halo);

      // Warm brass grip disc
      const disc = document.createElementNS(SVG_NS, 'circle');
      disc.setAttribute('cx', '0');
      disc.setAttribute('cy', '0');
      disc.setAttribute('r', String(r * 0.92));
      disc.setAttribute('fill', isDraggingThis ? '#f59e0b' : isHoveredThis ? '#eab354' : '#d8a463');
      disc.setAttribute('stroke', '#7c4a12');
      disc.setAttribute('stroke-width', '1.4');
      disc.setAttribute('vector-effect', 'non-scaling-stroke');
      g.appendChild(disc);

      // Crisp directional bar/chevron cue (↔ or ↕)
      const arrow = document.createElementNS(SVG_NS, 'path');
      const a = r * 0.48;
      const tip = r * 0.23;
      const d =
        h.axis === 'x'
          ? `M ${(-a).toFixed(2)} 0 L ${a.toFixed(2)} 0 M ${(-a + tip).toFixed(2)} ${(-tip).toFixed(2)} L ${(-a).toFixed(2)} 0 L ${(-a + tip).toFixed(2)} ${tip.toFixed(2)} M ${(a - tip).toFixed(2)} ${(-tip).toFixed(2)} L ${a.toFixed(2)} 0 L ${(a - tip).toFixed(2)} ${tip.toFixed(2)}`
          : `M 0 ${(-a).toFixed(2)} L 0 ${a.toFixed(2)} M ${(-tip).toFixed(2)} ${(-a + tip).toFixed(2)} L 0 ${(-a).toFixed(2)} L ${tip.toFixed(2)} ${(-a + tip).toFixed(2)} M ${(-tip).toFixed(2)} ${(a - tip).toFixed(2)} L 0 ${a.toFixed(2)} L ${tip.toFixed(2)} ${(a - tip).toFixed(2)}`;
      arrow.setAttribute('d', d);
      arrow.setAttribute('fill', 'none');
      arrow.setAttribute('stroke', '#1f170c');
      arrow.setAttribute('stroke-width', '1.4');
      arrow.setAttribute('stroke-linecap', 'round');
      arrow.setAttribute('stroke-linejoin', 'round');
      arrow.setAttribute('vector-effect', 'non-scaling-stroke');
      g.appendChild(arrow);

      handlesGroup.appendChild(g);
    }

    svg.appendChild(handlesGroup);
  }, [styledSvg, activeHandles, dragState, hoveredHandle, stageSizeRev]);

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !onApply2DHandleEdit) return;
    const target = e.target as Element | null;
    const handleEl = target?.closest('[data-handle-id]');
    if (!handleEl) return;

    const handleId = handleEl.getAttribute('data-handle-id');
    const handle = handleId ? handlesByIdRef.current.get(handleId) : undefined;
    const svg = stageRef.current?.querySelector<SVGSVGElement>('svg');
    if (!handle || !svg) return;

    const startCtm = svg.getScreenCTM();
    const startTransform = readSvgTransform(svg);
    if (!startCtm || !startTransform) return;
    const startCtmInv = startCtm.inverse();

    e.preventDefault();
    e.stopPropagation();

    // Freeze startCtmInv + startTransform for the entire drag gesture so SVG viewBox
    // auto-fitting during live recompiles never creates feedback jitter.
    const toAuthored = (clientX: number, clientY: number) => {
      const pt = svg.createSVGPoint();
      pt.x = clientX;
      pt.y = clientY;
      const svgPt = pt.matrixTransform(startCtmInv);
      return svgToAuthoredPoint(svgPt.x, svgPt.y, startTransform);
    };

    const startAuthored = toAuthored(e.clientX, e.clientY);
    const baseVal = handle.currentValueMm;
    let latestVal = baseVal;
    let lastEmitAt = 0;
    let didEmitLive = false;

    draggingHandleRef.current = true;
    suppressNextClickRef.current = true;
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = handle.axis === 'x' ? 'ew-resize' : 'ns-resize';
    document.body.style.userSelect = 'none';

    setDragState({ handle, liveValueMm: Math.round(baseVal), deltaMm: 0 });

    const onMove = (ev: PointerEvent) => {
      const curAuthored = toAuthored(ev.clientX, ev.clientY);
      const rawDelta =
        handle.axis === 'x'
          ? curAuthored.x - startAuthored.x
          : curAuthored.y - startAuthored.y;
      const nextVal = Math.round(
        Math.max(
          handle.minMm,
          Math.min(handle.maxMm, baseVal + rawDelta * handle.deltaScale),
        ),
      );
      if (nextVal === latestVal) return;
      latestVal = nextVal;
      setDragState({
        handle,
        liveValueMm: nextVal,
        deltaMm: Math.round(nextVal - baseVal),
      });

      const now = performance.now();
      if (now - lastEmitAt >= 90) {
        lastEmitAt = now;
        didEmitLive = true;
        onApply2DHandleEdit(handle, nextVal, { commit: false });
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      draggingHandleRef.current = false;
      setDragState(null);
      if (latestVal !== baseVal || didEmitLive) {
        onApply2DHandleEdit(handle, latestVal, { commit: true });
      }
      window.setTimeout(() => {
        suppressNextClickRef.current = false;
      }, 40);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const toggleLayer = (layerId: string) => {
    setHiddenLayers((prev) => {
      const next = new Set(prev);
      if (next.has(layerId)) next.delete(layerId);
      else next.add(layerId);
      return next;
    });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingHandleRef.current) return;
    const targetEl = e.target as Element | null;
    const handleId = targetEl?.closest('[data-handle-id]')?.getAttribute('data-handle-id') ?? null;
    const matchedHandle = handleId ? (handlesByIdRef.current.get(handleId) ?? null) : null;
    if (matchedHandle?.id !== hoveredHandle?.id) {
      setHoveredHandle(matchedHandle);
    }
    if (matchedHandle) {
      onHoverSurface(null);
      return;
    }

    const svg = stageRef.current?.querySelector<SVGSVGElement>('svg');
    if (!svg || !ir) return;
    const ctm = svg.getScreenCTM();
    const transform = readSvgTransform(svg);
    if (!ctm || !transform) return;

    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const svgPt = pt.matrixTransform(ctm.inverse());
    const authored = svgToAuthoredPoint(svgPt.x, svgPt.y, transform);

    const preferredPanel = targetEl?.closest('[data-panel]')?.getAttribute('data-panel') ?? null;

    const linked = map2dAuthoredPointToLinkedSurface(
      ir,
      panelMeshes,
      strainFields,
      authored.x,
      authored.y,
      preferredPanel,
    );
    onHoverSurface(linked);
  };

  const activeLabelPanel = hoveredSurface?.panelName ?? hoveredPanel ?? selectedPanel;
  const displayPanelLabel = (raw: string) =>
    techMode
      ? raw
      : raw
          .split('_')
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
          .join(' ');

  return (
    <div className="viewport-pane pattern-pane">
      {/* Solid docked top bar — never overlaps the 2D pattern sheet */}
      <div className="viewport-bar top">
        <div className="viewport-bar-group">
          <div className="bar-chip">
            <strong>{techMode ? '2D Pattern (mm)' : '2D Pattern'}</strong>
            {dragState ? (
              <span className="mono-val" style={{ color: 'var(--accent)', fontWeight: 600 }}>
                {dragState.handle.label}: {dragState.liveValueMm}mm (
                {dragState.deltaMm >= 0 ? `+${dragState.deltaMm}` : dragState.deltaMm}mm)
              </span>
            ) : hoveredHandle ? (
              <span style={{ color: 'var(--accent)' }}>
                Drag {hoveredHandle.label} ({Math.round(hoveredHandle.currentValueMm)}mm)
              </span>
            ) : hoveredSurface ? (
              techMode ? (
                <span className="mono-val" style={{ color: '#38bdf8' }}>
                  {hoveredSurface.panelName} · ({hoveredSurface.localXMm.toFixed(0)},{' '}
                  {hoveredSurface.localYMm.toFixed(0)})mm · σ₁ {hoveredSurface.stretchMax.toFixed(2)}×
                </span>
              ) : (
                <span style={{ color: '#38bdf8' }}>{displayPanelLabel(hoveredSurface.panelName)}</span>
              )
            ) : activeLabelPanel ? (
              <span>{displayPanelLabel(activeLabelPanel)}</span>
            ) : null}
          </div>
          {!dragState && edit2DEnabled && activeHandles.length > 0 && (
            <span className="pattern-edit-hint">Drag gold handles to reshape</span>
          )}
        </div>
        <div className="viewport-bar-group">
          {onApply2DHandleEdit && (
            <button
              type="button"
              className={edit2DEnabled ? 'primary' : ''}
              onClick={() => setEdit2DEnabled((v) => !v)}
              style={{ padding: '4px 9px', fontSize: 11 }}
              title={
                edit2DEnabled
                  ? 'Direct 2D edit handles visible on selected piece — click to hide'
                  : 'Show direct 2D edit handles on selected piece'
              }
            >
              ✎ Edit 2D
            </button>
          )}
          {techMode ? (
            presentLayers.map((id) => {
              const hidden = hiddenLayers.has(id);
              return (
                <button
                  key={id}
                  onClick={() => toggleLayer(id)}
                  style={{
                    opacity: hidden ? 0.45 : 1,
                    padding: '3px 7px',
                    fontSize: 10.5,
                    fontFamily: 'var(--mono)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                  }}
                >
                  <span
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: '50%',
                      background: LAYER_SWATCH[id] ?? '#94a3b8',
                      display: 'inline-block',
                    }}
                  />
                  {id}
                </button>
              );
            })
          ) : (
            <div className="popover-anchor">
              <button
                type="button"
                className={layersPopoverOpen ? 'primary' : ''}
                onClick={() => setLayersPopoverOpen((v) => !v)}
                style={{ padding: '4px 9px', fontSize: 11 }}
              >
                Layers{hiddenLayers.size > 0 ? ` (${presentLayers.length - hiddenLayers.size}/${presentLayers.length})` : ''} ▾
              </button>
              {layersPopoverOpen && (
                <div className="dropdown-menu align-right layers-popover">
                  {presentLayers.map((id) => {
                    const hidden = hiddenLayers.has(id);
                    return (
                      <button
                        key={id}
                        type="button"
                        className="dropdown-item"
                        style={{ opacity: hidden ? 0.45 : 1 }}
                        onClick={() => toggleLayer(id)}
                      >
                        <span
                          className="swatch-dot"
                          style={{
                            width: 8,
                            height: 8,
                            background: LAYER_SWATCH[id] ?? '#94a3b8',
                          }}
                        />
                        <span style={{ flex: 1, textAlign: 'left' }}>
                          {LAYER_FRIENDLY[id] ?? id}
                        </span>
                        <span className="vfs-meta">{hidden ? 'Off' : 'On'}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {(onToggleMaximize || onCollapsePane) && (
            <div className="pane-win-controls" role="group" aria-label="2D pane window controls">
              {onToggleMaximize && (
                <button
                  type="button"
                  className="pane-win-btn"
                  onClick={onToggleMaximize}
                  title={isMaximized ? 'Restore split 3D + 2D view' : 'Expand 2D pattern'}
                  aria-label={isMaximized ? 'Restore 3D + 2D split view' : 'Expand 2D pattern'}
                >
                  {isMaximized ? '⤡' : '⤢'}
                </button>
              )}
              {onCollapsePane && !isMaximized && (
                <button
                  type="button"
                  className="pane-win-btn"
                  onClick={onCollapsePane}
                  title="Collapse 2D pattern (show 3D view only)"
                  aria-label="Collapse 2D pattern"
                >
                  –
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      <div
        ref={stageRef}
        className="svg-stage"
        onPointerDown={handleStagePointerDown}
        onPointerMove={handlePointerMove}
        onPointerLeave={() => {
          setHoveredHandle(null);
          onHoverSurface(null);
        }}
        onClick={(e) => {
          if (suppressNextClickRef.current) return;
          const target = e.target as Element | null;
          if (target?.closest('[data-handle-id]')) return;
          const panel = target?.closest('[data-panel]')?.getAttribute('data-panel');
          if (panel) onSelectPanel(panel);
          else onSelectPanel(null);
        }}
      />
    </div>
  );
}
