import { useEffect, useMemo, useRef, useState } from 'react';
import {
  applyHomography,
  cornersNormToPx,
  evaluateCalibration,
  type Point2D,
  type ProjectorCalibration,
  type ProjectorNestState,
  type ProjectorPiecePlacement,
  type ProjectorScarMarker,
} from '@lunarstitch/plugin-projector';
import type { ProjectorPieceGeometry, ProjectorSceneSnapshot } from './projector-sync.ts';
import './projector.css';

interface ProjectorStageProps {
  scene: ProjectorSceneSnapshot;
  calibration: ProjectorCalibration;
  nest: ProjectorNestState;
  mode: 'calibrate' | 'project';
  /** When true, applies exact 4-point CSS matrix3d homography; when false, fits flat cutting mat cleanly on laptop. */
  warped: boolean;
  scarPlacementTool: boolean;
  selectedPanel: string | null;
  selectedScarId: string | null;
  onSelectPanel: (panelName: string | null) => void;
  onSelectScar: (scarId: string | null) => void;
  onChangeCalibration: (next: ProjectorCalibration) => void;
  onUpdatePiece: (panelName: string, patch: Partial<ProjectorPiecePlacement>) => void;
  onAddScar: (xMm: number, yMm: number) => void;
  onUpdateScar: (id: string, patch: Partial<Omit<ProjectorScarMarker, 'id'>>) => void;
  onChangePan?: (panXMm: number, panYMm: number) => void;
}

const CORNER_LABELS = ['TL', 'TR', 'BR', 'BL'] as const;

function pieceOverlapsScar(
  piece: ProjectorPieceGeometry,
  placement: ProjectorPiecePlacement,
  scar: ProjectorScarMarker,
): boolean {
  const rad = (placement.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = scar.xMm - placement.xMm;
  const dy = scar.yMm - placement.yMm;
  // Inverse of SVG `translate(xMm, yMm) rotate(rotationDeg)` into piece-local unrotated mm frame
  const localX = dx * cos + dy * sin;
  const localY = -dx * sin + dy * cos;
  const qx = Math.max(0, Math.abs(localX) - piece.widthMm * 0.5);
  const qy = Math.max(0, Math.abs(localY) - piece.heightMm * 0.5);
  return Math.hypot(qx, qy) < scar.radiusMm;
}

/**
 * Shared 1:1 physical cutting-table projection stage.
 * - Uses GPU CSS `matrix3d(...)` from exact 4-point DLT homography for razor-sharp vectors.
 * - Maps pointer coordinates through inverse homography H^-1 so dragging pieces & scar markers
 *   works directly inside the perspective-warped projected light!
 */
export function ProjectorStage({
  scene,
  calibration,
  nest,
  mode,
  warped,
  scarPlacementTool,
  selectedPanel,
  selectedScarId,
  onSelectPanel,
  onSelectScar,
  onChangeCalibration,
  onUpdatePiece,
  onAddScar,
  onUpdateScar,
  onChangePan,
}: ProjectorStageProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState({ width: 960, height: 600 });
  const [selectedCornerIdx, setSelectedCornerIdx] = useState<number>(0);

  const dragRef = useRef<
    | { kind: 'corner'; idx: number }
    | { kind: 'piece'; panelName: string; startMat: Point2D; origX: number; origY: number }
    | { kind: 'scar'; scarId: string; startMat: Point2D; origX: number; origY: number }
    | { kind: 'pan'; startMat: Point2D; origPanX: number; origPanY: number }
    | null
  >(null);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const sync = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 10 && rect.height > 10) {
        setStageSize({ width: rect.width, height: rect.height });
      }
    };
    sync();
    const obs = new ResizeObserver(sync);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const matW = calibration.matWidthMm;
  const matH = calibration.matHeightMm;
  const effectiveWarped = mode === 'calibrate' || warped;

  // Flat-mat laptop authoring transform (uniform isotropic fit with comfortable breathing margin)
  const flatTransform = useMemo(() => {
    const pad = 28;
    const availW = Math.max(80, stageSize.width - pad * 2);
    const availH = Math.max(80, stageSize.height - pad * 2);
    const scale = Math.min(availW / matW, availH / matH);
    const offsetX = (stageSize.width - matW * scale) * 0.5;
    const offsetY = (stageSize.height - matH * scale) * 0.5;
    return { scale, offsetX, offsetY };
  }, [stageSize.width, stageSize.height, matW, matH]);

  const cornersPx = useMemo(
    () => cornersNormToPx(calibration.cornersNorm, stageSize.width, stageSize.height),
    [calibration.cornersNorm, stageSize.width, stageSize.height],
  );

  const homographyEval = useMemo(
    () => evaluateCalibration(matW, matH, cornersPx),
    [matW, matH, cornersPx],
  );

  // Convert viewport client coordinates -> physical cutting-mat millimeters (works in BOTH warped & flat modes!)
  const clientToMatMm = (clientX: number, clientY: number): Point2D | null => {
    const el = stageRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;
    if (!effectiveWarped) {
      return {
        x: (lx - flatTransform.offsetX) / flatTransform.scale,
        y: (ly - flatTransform.offsetY) / flatTransform.scale,
      };
    }
    if (!homographyEval.inverse) return null;
    return applyHomography(homographyEval.inverse, { x: lx, y: ly });
  };

  // Keyboard 0.5px / 1px / 10px precision nudging for active calibration corner
  useEffect(() => {
    if (mode !== 'calibrate') return;
    const onKey = (ev: KeyboardEvent) => {
      if (
        document.activeElement &&
        ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)
      ) {
        return;
      }
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(ev.key)) return;
      ev.preventDefault();
      const stepPx = ev.shiftKey ? 10 : ev.altKey ? 0.5 : 1;
      const dx = ev.key === 'ArrowLeft' ? -stepPx : ev.key === 'ArrowRight' ? stepPx : 0;
      const dy = ev.key === 'ArrowUp' ? -stepPx : ev.key === 'ArrowDown' ? stepPx : 0;
      const nextCorners = calibration.cornersNorm.map((c, idx) => {
        if (idx !== selectedCornerIdx) return c;
        return {
          x: Math.min(0.995, Math.max(0.005, c.x + dx / Math.max(1, stageSize.width))),
          y: Math.min(0.995, Math.max(0.005, c.y + dy / Math.max(1, stageSize.height))),
        };
      }) as [Point2D, Point2D, Point2D, Point2D];

      onChangeCalibration({
        ...calibration,
        cornersNorm: nextCorners,
        calibratedViewport: {
          width: Math.round(stageSize.width),
          height: Math.round(stageSize.height),
        },
        calibratedAt: Date.now(),
      });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, selectedCornerIdx, calibration, stageSize, onChangeCalibration]);

  // Global pointer move / up handler for smooth dragging
  useEffect(() => {
    const onMove = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const el = stageRef.current;
      if (!el) return;

      if (drag.kind === 'corner') {
        const rect = el.getBoundingClientRect();
        const nx = Math.min(0.995, Math.max(0.005, (ev.clientX - rect.left) / Math.max(1, rect.width)));
        const ny = Math.min(0.995, Math.max(0.005, (ev.clientY - rect.top) / Math.max(1, rect.height)));
        const nextCorners = calibration.cornersNorm.map((c, idx) =>
          idx === drag.idx ? { x: nx, y: ny } : c,
        ) as [Point2D, Point2D, Point2D, Point2D];
        onChangeCalibration({
          ...calibration,
          cornersNorm: nextCorners,
          calibratedViewport: {
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          },
          calibratedAt: Date.now(),
        });
        return;
      }

      const matPt = clientToMatMm(ev.clientX, ev.clientY);
      if (!matPt) return;

      if (drag.kind === 'piece') {
        const dx = matPt.x - drag.startMat.x;
        const dy = matPt.y - drag.startMat.y;
        onUpdatePiece(drag.panelName, {
          xMm: Number((drag.origX + dx).toFixed(1)),
          yMm: Number((drag.origY + dy).toFixed(1)),
        });
      } else if (drag.kind === 'scar') {
        const dx = matPt.x - drag.startMat.x;
        const dy = matPt.y - drag.startMat.y;
        onUpdateScar(drag.scarId, {
          xMm: Number((drag.origX + dx).toFixed(1)),
          yMm: Number((drag.origY + dy).toFixed(1)),
        });
      } else if (drag.kind === 'pan' && onChangePan) {
        const dx = matPt.x - drag.startMat.x;
        const dy = matPt.y - drag.startMat.y;
        onChangePan(
          Number((drag.origPanX + dx).toFixed(1)),
          Number((drag.origPanY + dy).toFixed(1)),
        );
      }
    };

    const onUp = () => {
      dragRef.current = null;
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  });

  const gridMajorStep = calibration.unit === 'in' ? 25.4 : 50;
  const gridMinorStep = calibration.unit === 'in' ? 12.7 : 10;
  const isLight = nest.theme === 'light-fabric';
  const gridMajorColor =
    mode === 'calibrate'
      ? isLight
        ? 'rgba(217, 119, 6, 0.72)'
        : 'rgba(251, 191, 36, 0.72)'
      : isLight
        ? 'rgba(15, 23, 42, 0.14)'
        : 'rgba(255, 255, 255, 0.14)';
  const gridMinorColor =
    mode === 'calibrate'
      ? isLight
        ? 'rgba(15, 23, 42, 0.24)'
        : 'rgba(255, 255, 255, 0.22)'
      : isLight
        ? 'rgba(15, 23, 42, 0.06)'
        : 'rgba(255, 255, 255, 0.05)';
  const borderColor =
    mode === 'calibrate'
      ? '#34d399'
      : isLight
        ? 'rgba(15, 23, 42, 0.35)'
        : 'rgba(216, 164, 99, 0.45)';

  const surfaceTransform = effectiveWarped
    ? (homographyEval.cssMatrix3d ?? 'none')
    : `translate(${flatTransform.offsetX}px, ${flatTransform.offsetY}px) scale(${flatTransform.scale})`;

  const focusedPanel = nest.focusedPanel ?? null;
  const panXMm = nest.panXMm ?? 0;
  const panYMm = nest.panYMm ?? 0;

  // Effective on-mat piece coordinates (respecting Solo Piece Focus + Mat Pan offset)
  const visibleRenderedPieces = useMemo(() => {
    return scene.pieces
      .filter((piece) => {
        if (focusedPanel) return piece.panelName === focusedPanel;
        return !nest.pieces[piece.panelName]?.hidden;
      })
      .map((piece) => {
        const base = nest.pieces[piece.panelName] ?? {
          xMm: matW * 0.5,
          yMm: matH * 0.5,
          rotationDeg: 0,
          mirrorX: false,
          mirrorY: false,
          hidden: false,
        };
        const renderPlacement: ProjectorPiecePlacement = focusedPanel
          ? {
              ...base,
              xMm: Number((matW * 0.5 + panXMm).toFixed(1)),
              yMm: Number((matH * 0.5 + panYMm).toFixed(1)),
              hidden: false,
            }
          : {
              ...base,
              xMm: Number((base.xMm + panXMm).toFixed(1)),
              yMm: Number((base.yMm + panYMm).toFixed(1)),
            };
        return { piece, base, renderPlacement };
      });
  }, [scene.pieces, nest.pieces, focusedPanel, matW, matH, panXMm, panYMm]);

  // Track which scars overlap any visible pattern piece for live Hide-Aware warnings
  const overlappingScarIds = useMemo(() => {
    const set = new Set<string>();
    for (const scar of nest.scars) {
      for (const { piece, renderPlacement } of visibleRenderedPieces) {
        if (pieceOverlapsScar(piece, renderPlacement, scar)) {
          set.add(scar.id);
          break;
        }
      }
    }
    return set;
  }, [nest.scars, visibleRenderedPieces]);

  const layerOrder = [
    'SEW_LINE',
    'SEAM_ALLOWANCE',
    'GRAINLINE',
    'STITCH_MARK',
    'EDGE_FINISH',
    'FOLD_LINES',
    'DART',
    'PUNCH',
    'ZIPPER',
    'HARDWARE',
    'EMBELLISH',
    'NOTCH',
    'CUT',
  ];

  return (
    <div
      ref={stageRef}
      className={`projector-stage theme-${nest.theme} ${scarPlacementTool && mode === 'project' ? 'cursor-scar' : ''}`}
      style={{ ['--proj-line-w' as string]: `${nest.lineWidthPx}px` }}
      onPointerDown={(e) => {
        if (mode !== 'project') return;
        const target = e.target as Element;
        if (target.closest('.proj-piece-group') || target.closest('.proj-scar-group')) return;
        if (scarPlacementTool) {
          const pt = clientToMatMm(e.clientX, e.clientY);
          if (pt && pt.x >= 0 && pt.x <= matW && pt.y >= 0 && pt.y <= matH) {
            onAddScar(pt.x, pt.y);
          }
          return;
        }
        onSelectPanel(null);
        onSelectScar(null);
        if (onChangePan) {
          const pt = clientToMatMm(e.clientX, e.clientY);
          if (pt) {
            dragRef.current = {
              kind: 'pan',
              startMat: pt,
              origPanX: panXMm,
              origPanY: panYMm,
            };
          }
        }
      }}
    >
      {effectiveWarped && !homographyEval.quality.valid && (
        <div className="proj-cal-warning">
          Calibration corners must form a non-crossing convex quad — drag corners outward or Reset.
        </div>
      )}

      {/* GPU matrix3d Warped (or Flat Laptop) 1:1 Physical Millimeter Surface */}
      <div
        className="projector-mat-surface"
        style={{
          width: `${matW}px`,
          height: `${matH}px`,
          transform: surfaceTransform,
        }}
      >
        <svg
          className="projector-mat-svg"
          width={matW}
          height={matH}
          viewBox={`0 0 ${matW} ${matH}`}
        >
          <defs>
            <pattern
              id="proj-minor-grid"
              width={gridMinorStep}
              height={gridMinorStep}
              patternUnits="userSpaceOnUse"
            >
              <path
                d={`M ${gridMinorStep} 0 L 0 0 0 ${gridMinorStep}`}
                fill="none"
                stroke={gridMinorColor}
                strokeWidth="0.7"
              />
            </pattern>
            <pattern
              id="proj-major-grid"
              width={gridMajorStep}
              height={gridMajorStep}
              patternUnits="userSpaceOnUse"
            >
              <path
                d={`M ${gridMajorStep} 0 L 0 0 0 ${gridMajorStep}`}
                fill="none"
                stroke={gridMajorColor}
                strokeWidth={mode === 'calibrate' ? '1.3' : '0.9'}
              />
            </pattern>
          </defs>

          {/* Cutting Mat Grid (always visible in Calibrate mode; toggleable in Project mode) */}
          {(mode === 'calibrate' || nest.showRulerGrid) && (
            <g className="proj-grid-group" pointerEvents="none">
              <rect x={0} y={0} width={matW} height={matH} fill="url(#proj-minor-grid)" />
              <rect x={0} y={0} width={matW} height={matH} fill="url(#proj-major-grid)" />
            </g>
          )}

          {/* Mat Outer Physical Boundary Frame */}
          <rect
            x={0}
            y={0}
            width={matW}
            height={matH}
            fill="none"
            stroke={borderColor}
            strokeWidth={mode === 'calibrate' ? 2.5 : 1.5}
            strokeDasharray={mode === 'calibrate' ? undefined : '10 6'}
            pointerEvents="none"
          />

          {/* 1:1 Physical Steel-Ruler Verification Bars during Calibration */}
          {mode === 'calibrate' && (
            <g pointerEvents="none">
              {/* Center target crosshair */}
              <line
                x1={matW * 0.5 - 24}
                y1={matH * 0.5}
                x2={matW * 0.5 + 24}
                y2={matH * 0.5}
                stroke="#34d399"
                strokeWidth="2"
              />
              <line
                x1={matW * 0.5}
                y1={matH * 0.5 - 24}
                x2={matW * 0.5}
                y2={matH * 0.5 + 24}
                stroke="#34d399"
                strokeWidth="2"
              />
              {/* 100mm (or 4") bold ruler check square near top-left */}
              {(() => {
                const checkLen = calibration.unit === 'in' ? 101.6 : 100;
                const checkLabel = calibration.unit === 'in' ? '4" × 4" (101.6mm)' : '100 × 100 mm';
                const ox = Math.min(50, matW * 0.12);
                const oy = Math.min(50, matH * 0.14);
                return (
                  <g>
                    <rect
                      x={ox}
                      y={oy}
                      width={Math.min(checkLen, matW - ox * 2)}
                      height={Math.min(checkLen, matH - oy * 2)}
                      fill="rgba(52, 211, 153, 0.08)"
                      stroke="#34d399"
                      strokeWidth="2.2"
                    />
                    <text
                      x={ox + 6}
                      y={oy + 18}
                      fill="#34d399"
                      fontSize="13"
                      fontWeight="700"
                      fontFamily="ui-monospace, Menlo, monospace"
                    >
                      {checkLabel}
                    </text>
                  </g>
                );
              })()}
              <text
                x={matW * 0.5}
                y={matH - 12}
                textAnchor="middle"
                fill="#fbbf24"
                fontSize="13"
                fontWeight="700"
                fontFamily="ui-monospace, Menlo, monospace"
              >
                {calibration.unit === 'in'
                  ? `${(matW / 25.4).toFixed(1)}" × ${(matH / 25.4).toFixed(1)}"`
                  : `${Math.round(matW)} × ${Math.round(matH)} mm`}
              </text>
            </g>
          )}

          {/* Hide-Aware Leather Scar / Defect Avoidance Markers */}
          {mode === 'project' &&
            nest.scars.map((scar, idx) => {
              const isSel = selectedScarId === scar.id;
              const overlaps = overlappingScarIds.has(scar.id);
              return (
                <g
                  key={scar.id}
                  data-proj-scar={scar.id}
                  className={`proj-scar-group ${isSel ? 'selected' : ''} ${overlaps ? 'overlap' : ''}`}
                  transform={`translate(${scar.xMm}, ${scar.yMm})`}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    const matPt = clientToMatMm(e.clientX, e.clientY);
                    if (!matPt) return;
                    onSelectScar(scar.id);
                    onSelectPanel(null);
                    dragRef.current = {
                      kind: 'scar',
                      scarId: scar.id,
                      startMat: matPt,
                      origX: scar.xMm,
                      origY: scar.yMm,
                    };
                  }}
                >
                  <circle cx={0} cy={0} r={scar.radiusMm} className="proj-scar-circle" />
                  <line
                    x1={-scar.radiusMm * 0.55}
                    y1={-scar.radiusMm * 0.55}
                    x2={scar.radiusMm * 0.55}
                    y2={scar.radiusMm * 0.55}
                    stroke={overlaps ? '#ef4444' : '#f87171'}
                    strokeWidth="1.5"
                    opacity="0.7"
                  />
                  <line
                    x1={scar.radiusMm * 0.55}
                    y1={-scar.radiusMm * 0.55}
                    x2={-scar.radiusMm * 0.55}
                    y2={scar.radiusMm * 0.55}
                    stroke={overlaps ? '#ef4444' : '#f87171'}
                    strokeWidth="1.5"
                    opacity="0.7"
                  />
                  <text x={0} y={-scar.radiusMm - 5} textAnchor="middle" className="proj-scar-label">
                    {scar.label || `SCAR ${idx + 1}`}
                    {overlaps ? ' !' : ''}
                  </text>
                </g>
              );
            })}

          {/* Individual Authoritative Pattern Pieces */}
          <g opacity={mode === 'calibrate' ? 0.24 : 1} pointerEvents={mode === 'calibrate' ? 'none' : 'auto'}>
            {visibleRenderedPieces.map(({ piece, base, renderPlacement: pl }) => {
              const isSel = selectedPanel === piece.panelName;

              return (
                <g
                  key={piece.panelName}
                  data-proj-piece={piece.panelName}
                  className={`proj-piece-group ${isSel ? 'selected' : ''}`}
                  transform={`translate(${pl.xMm}, ${pl.yMm}) rotate(${pl.rotationDeg}) scale(${pl.mirrorX ? -1 : 1}, ${pl.mirrorY ? -1 : 1})`}
                  onPointerDown={(e) => {
                    if (mode !== 'project' || scarPlacementTool) return;
                    e.stopPropagation();
                    const matPt = clientToMatMm(e.clientX, e.clientY);
                    if (!matPt) return;
                    onSelectPanel(piece.panelName);
                    onSelectScar(null);
                    if (focusedPanel && onChangePan) {
                      dragRef.current = {
                        kind: 'pan',
                        startMat: matPt,
                        origPanX: panXMm,
                        origPanY: panYMm,
                      };
                    } else {
                      dragRef.current = {
                        kind: 'piece',
                        panelName: piece.panelName,
                        startMat: matPt,
                        origX: base.xMm,
                        origY: base.yMm,
                      };
                    }
                  }}
                >
                  {/* Subtle interior fill for easy grabbing inside the piece */}
                  <path d={piece.outlinePathD} className="proj-piece-hit" />

                  {/* All enabled craft layers aligned 1:1 to panel origin */}
                  <g transform={`translate(${-piece.originSvgX}, ${-piece.originSvgY})`}>
                    {layerOrder.map((layerId) => {
                      const markup = piece.layers[layerId];
                      if (!markup) return null;
                      if (nest.visibleLayers[layerId] === false) return null;
                      return (
                        <g
                          key={layerId}
                          className={`proj-layer-${layerId}`}
                          dangerouslySetInnerHTML={{ __html: markup }}
                        />
                      );
                    })}
                    {/* Any custom plugin layer not in default order */}
                    {Object.entries(piece.layers).map(([layerId, markup]) => {
                      if (layerOrder.includes(layerId)) return null;
                      if (nest.visibleLayers[layerId] === false) return null;
                      return (
                        <g
                          key={layerId}
                          className={`proj-layer-${layerId}`}
                          dangerouslySetInnerHTML={{ __html: markup }}
                        />
                      );
                    })}
                  </g>

                  {/* Optional Paired Color-Coded Seam Match Highlights */}
                  {nest.seamMatchColors &&
                    piece.seamEdges.map((edge, i) => (
                      <path
                        key={`${edge.seamName}-${i}`}
                        d={edge.pathD}
                        stroke={edge.color}
                        className="proj-seam-match"
                      />
                    ))}

                  {/* Piece Name Label (un-mirrored so mirrored pieces stay readable!) */}
                  <text
                    x={0}
                    y={4}
                    textAnchor="middle"
                    transform={`scale(${pl.mirrorX ? -1 : 1}, ${pl.mirrorY ? -1 : 1})`}
                    className="proj-piece-label"
                  >
                    {piece.label}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
      </div>

      {/* Crisp Raw-Pixel 4-Point Calibration Corner Handles */}
      {mode === 'calibrate' && (
        <div className="proj-corner-overlay">
          {cornersPx.map((pt, idx) => (
            <button
              key={CORNER_LABELS[idx]}
              type="button"
              data-cal-corner={CORNER_LABELS[idx]}
              className={`proj-corner-handle ${selectedCornerIdx === idx ? 'selected' : ''}`}
              style={{ left: `${pt.x}px`, top: `${pt.y}px` }}
              onPointerDown={(e) => {
                e.stopPropagation();
                setSelectedCornerIdx(idx);
                dragRef.current = { kind: 'corner', idx };
              }}
              onClick={(e) => {
                e.stopPropagation();
                setSelectedCornerIdx(idx);
              }}
              title={`Drag ${CORNER_LABELS[idx]} corner onto your physical cutting mat corner (or nudge with arrow keys)`}
            >
              {CORNER_LABELS[idx]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
