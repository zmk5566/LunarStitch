import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CUTTING_MAT_PRESETS,
  type ProjectorCalibration,
  type ProjectorContrastTheme,
  type ProjectorNestState,
  type ProjectorPiecePlacement,
  type ProjectorScarMarker,
} from '@lunarstitch/plugin-projector';
import { STUDIO_STRINGS, type StudioLocale } from './i18n.ts';
import type { ProjectorSceneSnapshot } from './projector-sync.ts';
import { ProjectorStage } from './ProjectorStage.tsx';

export interface ProjectorExternalWindowsInfo {
  outputConnected: boolean;
  outputViewport: { width: number; height: number } | null;
  calibrateConnected: boolean;
}

interface ProjectorPanelProps {
  scene: ProjectorSceneSnapshot;
  calibration: ProjectorCalibration;
  nest: ProjectorNestState;
  locale: StudioLocale;
  expanded: boolean;
  externalWindowInfo: ProjectorExternalWindowsInfo;
  onChangeCalibration: (next: ProjectorCalibration) => void;
  onResetCalibration: (presetId?: string) => void;
  onChangeNest: (next: ProjectorNestState) => void;
  onAutoNest: () => void;
  onOpenCalibrateWindow: () => void;
  onOpenOutputWindow: () => void;
  onToggleExpanded: () => void;
  onClose: () => void;
}

const LAYER_LABELS: Record<string, string> = {
  CUT: 'Cut Lines (CUT)',
  SEW_LINE: 'Stitch Line (SEW)',
  SEAM_ALLOWANCE: 'Seam Allowance',
  STITCH_MARK: 'Topstitch / Marks',
  EDGE_FINISH: 'Edge Finish / Hem',
  PUNCH: 'Pricking Holes (PUNCH)',
  FOLD_LINES: 'Fold Lines',
  DART: 'Darts',
  ZIPPER: 'Zipper Track',
  HARDWARE: 'Hardware / Clasps',
  EMBELLISH: '3D Ornament Marks',
  GRAINLINE: 'Grainline Arrow',
  NOTCH: 'Notches',
};

/**
 * Dockable Cutting-Table Projector Control & Live Flat Overview Panel.
 * Lives cleanly alongside `Material / Details` and the center `3D + 2D` / `Draft` canvas:
 * - Main screen ALWAYS stays a crisp, comfortable flat millimeter overview & control deck
 * - Dedicated `Calibrate ⌖` popup calibrates 4 corners onto your physical table and can close cleanly
 * - Dedicated `Output ↗` popup streams 1:1 warped patterns live as you edit Draft, params, or scars
 */
export function ProjectorPanel({
  scene,
  calibration,
  nest,
  locale,
  expanded,
  externalWindowInfo,
  onChangeCalibration,
  onResetCalibration,
  onChangeNest,
  onAutoNest,
  onOpenCalibrateWindow,
  onOpenOutputWindow,
  onToggleExpanded,
  onClose,
}: ProjectorPanelProps) {
  const t = STUDIO_STRINGS[locale];
  const rootRef = useRef<HTMLDivElement | null>(null);
  const layersMenuRef = useRef<HTMLDivElement | null>(null);

  const [scarToolActive, setScarToolActive] = useState(false);
  const [selectedPanel, setSelectedPanel] = useState<string | null>(null);
  const [selectedScarId, setSelectedScarId] = useState<string | null>(null);
  const [layersOpen, setLayersOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const [singleScreenCalibrate, setSingleScreenCalibrate] = useState(false);

  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  useEffect(() => {
    const onFsChange = () => {
      const fs = document.fullscreenElement === rootRef.current;
      setIsFullscreen(fs);
      if (!fs) setSingleScreenCalibrate(false);
      setHudVisible(true);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Screen Wake Lock when using single-screen fullscreen fallback
  useEffect(() => {
    if (!isFullscreen) {
      void wakeLockRef.current?.release().catch(() => {});
      wakeLockRef.current = null;
      return;
    }
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    void nav.wakeLock
      ?.request('screen')
      .then((sentinel) => {
        wakeLockRef.current = sentinel;
      })
      .catch(() => {});
    return () => {
      void wakeLockRef.current?.release().catch(() => {});
      wakeLockRef.current = null;
    };
  }, [isFullscreen]);

  // Auto-hide fullscreen floating HUD after 2.6s when projecting
  useEffect(() => {
    if (!isFullscreen || singleScreenCalibrate) {
      setHudVisible(true);
      return;
    }
    let timer = window.setTimeout(() => setHudVisible(false), 2600);
    const onActivity = () => {
      setHudVisible(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setHudVisible(false), 2600);
    };
    window.addEventListener('pointermove', onActivity);
    window.addEventListener('keydown', onActivity);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointermove', onActivity);
      window.removeEventListener('keydown', onActivity);
    };
  }, [isFullscreen, singleScreenCalibrate]);

  // Close layers popover on outside click
  useEffect(() => {
    if (!layersOpen) return;
    const onDown = (ev: MouseEvent) => {
      if (layersMenuRef.current && !layersMenuRef.current.contains(ev.target as Node)) {
        setLayersOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [layersOpen]);

  const toggleFullscreen = () => {
    const el = rootRef.current;
    if (!el) return;
    if (document.fullscreenElement === el) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void el.requestFullscreen?.().catch(() => {});
    }
  };

  // Delete selected scar with Delete/Backspace
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (
        document.activeElement &&
        ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)
      ) {
        return;
      }
      if ((ev.key === 'Delete' || ev.key === 'Backspace') && selectedScarId) {
        ev.preventDefault();
        onChangeNest({
          ...nest,
          scars: nest.scars.filter((s) => s.id !== selectedScarId),
        });
        setSelectedScarId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedScarId, nest, onChangeNest]);

  const handleUpdatePiece = (panelName: string, patch: Partial<ProjectorPiecePlacement>) => {
    const prev = nest.pieces[panelName] ?? {
      xMm: calibration.matWidthMm * 0.5,
      yMm: calibration.matHeightMm * 0.5,
      rotationDeg: 0,
      mirrorX: false,
      mirrorY: false,
      hidden: false,
    };
    onChangeNest({
      ...nest,
      pieces: {
        ...nest.pieces,
        [panelName]: { ...prev, ...patch },
      },
    });
  };

  const handleAddScar = (xMm: number, yMm: number) => {
    const scar: ProjectorScarMarker = {
      id: `scar_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      xMm: Number(xMm.toFixed(1)),
      yMm: Number(yMm.toFixed(1)),
      radiusMm: 28,
    };
    onChangeNest({
      ...nest,
      scars: [...nest.scars, scar],
    });
    setSelectedScarId(scar.id);
    setSelectedPanel(null);
  };

  const handleUpdateScar = (id: string, patch: Partial<Omit<ProjectorScarMarker, 'id'>>) => {
    onChangeNest({
      ...nest,
      scars: nest.scars.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    });
  };

  const handleRemoveScar = (id: string) => {
    onChangeNest({
      ...nest,
      scars: nest.scars.filter((s) => s.id !== id),
    });
    if (selectedScarId === id) setSelectedScarId(null);
  };

  const focusedPanel = nest.focusedPanel ?? null;
  const panXMm = nest.panXMm ?? 0;
  const panYMm = nest.panYMm ?? 0;
  const activeFocusedGeom = useMemo(
    () => (focusedPanel ? scene.pieces.find((p) => p.panelName === focusedPanel) ?? null : null),
    [focusedPanel, scene.pieces],
  );

  const setFocusedPieceView = (panelName: string | null) => {
    onChangeNest({
      ...nest,
      focusedPanel: panelName,
      panXMm: 0,
      panYMm: 0,
    });
    if (panelName) {
      setSelectedPanel(panelName);
      setSelectedScarId(null);
    }
  };

  const stepFocusedPiece = (dir: -1 | 1) => {
    if (scene.pieces.length === 0) return;
    const names = scene.pieces.map((p) => p.panelName);
    if (!focusedPanel) {
      setFocusedPieceView(dir > 0 ? names[0] : names[names.length - 1]);
      return;
    }
    const idx = names.indexOf(focusedPanel);
    if (idx < 0) {
      setFocusedPieceView(names[0]);
      return;
    }
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= names.length) {
      setFocusedPieceView(null);
    } else {
      setFocusedPieceView(names[nextIdx]);
    }
  };

  const handleChangePan = (nextX: number, nextY: number) => {
    onChangeNest({
      ...nest,
      panXMm: Number(nextX.toFixed(1)),
      panYMm: Number(nextY.toFixed(1)),
    });
  };

  const selectedPieceGeom = useMemo(
    () => (selectedPanel ? scene.pieces.find((p) => p.panelName === selectedPanel) ?? null : null),
    [selectedPanel, scene.pieces],
  );
  const selectedPlacement = selectedPanel ? nest.pieces[selectedPanel] ?? null : null;
  const selectedScar = selectedScarId
    ? nest.scars.find((s) => s.id === selectedScarId) ?? null
    : null;

  const hiddenCount = useMemo(
    () => scene.pieces.filter((p) => nest.pieces[p.panelName]?.hidden).length,
    [scene.pieces, nest.pieces],
  );

  const rotateStep = nest.grainLock ? 90 : 15;
  const displayUnit = calibration.unit;
  const displayW =
    displayUnit === 'in'
      ? Number((calibration.matWidthMm / 25.4).toFixed(2))
      : Math.round(calibration.matWidthMm);
  const displayH =
    displayUnit === 'in'
      ? Number((calibration.matHeightMm / 25.4).toFixed(2))
      : Math.round(calibration.matHeightMm);

  const isCalibrated = calibration.calibratedAt !== null;

  return (
    <div
      ref={rootRef}
      className={`projector-panel ${expanded ? 'is-expanded' : 'is-docked'}`}
      data-projector-panel="true"
    >
      {!isFullscreen && (
        <>
          {/* Compact Panel Header: Status + Decoupled Calibrate & Output Pop-Out Launchers */}
          <div className="projector-dock-header">
            <div className="projector-dock-title-group">
              <span className="projector-badge">⌖ {t.projector.badge}</span>
              {externalWindowInfo.outputConnected ? (
                <span className="projector-status-pill live" data-proj-status="output-live">
                  <span className="projector-live-dot" />
                  {externalWindowInfo.outputViewport
                    ? `${externalWindowInfo.outputViewport.width}×${externalWindowInfo.outputViewport.height}`
                    : t.projector.popoutConnected}
                </span>
              ) : externalWindowInfo.calibrateConnected ? (
                <span className="projector-status-pill calibrating" data-proj-status="calibrating">
                  <span className="projector-live-dot amber" />
                  {t.projector.calibrateMat}
                </span>
              ) : isCalibrated ? (
                <span className="projector-status-pill calibrated" title="4-point calibration saved locally">
                  ✓ 1:1
                </span>
              ) : null}
            </div>

            <div className="projector-dock-actions">
              <button
                type="button"
                className={`projector-tool-btn ${externalWindowInfo.calibrateConnected ? 'active' : ''}`}
                data-proj-open-calibrate="true"
                onClick={onOpenCalibrateWindow}
                title="Open dedicated 4-Point Calibration window on your projector (closes cleanly once saved)"
              >
                ⌖ {t.projector.calibrateMat}
              </button>
              <button
                type="button"
                className={`projector-tool-btn ${externalWindowInfo.outputConnected ? 'active' : 'primary'}`}
                data-proj-popout="true"
                onClick={onOpenOutputWindow}
                title="Open borderless 1:1 Projector Output window (stays synced live as you edit Draft & 3D)"
              >
                {externalWindowInfo.outputConnected && <span className="projector-live-dot" />}
                {externalWindowInfo.outputConnected ? t.projector.popoutConnected : t.projector.openPopout}
              </button>
              <button
                type="button"
                className="icon-btn"
                data-proj-expand="true"
                onClick={onToggleExpanded}
                title={expanded ? 'Dock Projector panel beside Material' : 'Expand Projector overview'}
                aria-label={expanded ? 'Restore docked panel' : 'Expand panel'}
              >
                {expanded ? '⤡' : '⤢'}
              </button>
              <button
                type="button"
                className="icon-btn"
                data-proj-close="true"
                onClick={onClose}
                title="Close Projector panel (external projector output keeps syncing live)"
                aria-label="Close Projector panel"
              >
                ×
              </button>
            </div>
          </div>

          {/* Always-Visible Reference Mat Size Strip (A1/A2/A3/A4/Imperial + Custom W×H) */}
          <div className="projector-mat-bar" data-proj-mat-bar="true">
            <select
              className="projector-select projector-mat-select"
              aria-label="Reference cutting mat size preset"
              value={calibration.presetId}
              onChange={(e) => {
                const preset = CUTTING_MAT_PRESETS.find((p) => p.id === e.target.value);
                if (!preset) return;
                onChangeCalibration({
                  ...calibration,
                  presetId: preset.id,
                  matWidthMm: preset.widthMm,
                  matHeightMm: preset.heightMm,
                  unit: preset.defaultUnit,
                });
              }}
            >
              {CUTTING_MAT_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
              {!CUTTING_MAT_PRESETS.some((p) => p.id === calibration.presetId) && (
                <option value={calibration.presetId}>Custom Mat</option>
              )}
            </select>

            <div className="projector-mat-dims">
              <label className="projector-slider-group">
                <span>W</span>
                <input
                  type="number"
                  className="projector-num-input"
                  data-proj-mat-w="true"
                  min={50}
                  max={3000}
                  step={displayUnit === 'in' ? 0.5 : 10}
                  value={displayW}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (!Number.isFinite(val) || val <= 0) return;
                    const mm = displayUnit === 'in' ? val * 25.4 : val;
                    onChangeCalibration({
                      ...calibration,
                      presetId: 'custom',
                      matWidthMm: Math.max(80, Math.min(3000, mm)),
                    });
                  }}
                />
              </label>
              <label className="projector-slider-group">
                <span>H</span>
                <input
                  type="number"
                  className="projector-num-input"
                  data-proj-mat-h="true"
                  min={50}
                  max={3000}
                  step={displayUnit === 'in' ? 0.5 : 10}
                  value={displayH}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (!Number.isFinite(val) || val <= 0) return;
                    const mm = displayUnit === 'in' ? val * 25.4 : val;
                    onChangeCalibration({
                      ...calibration,
                      presetId: 'custom',
                      matHeightMm: Math.max(80, Math.min(3000, mm)),
                    });
                  }}
                />
              </label>
              <div className="segmented-control">
                <button
                  type="button"
                  className={calibration.unit === 'mm' ? 'active' : ''}
                  onClick={() => onChangeCalibration({ ...calibration, unit: 'mm' })}
                >
                  mm
                </button>
                <button
                  type="button"
                  className={calibration.unit === 'in' ? 'active' : ''}
                  onClick={() => onChangeCalibration({ ...calibration, unit: 'in' })}
                >
                  in
                </button>
              </div>
            </div>
          </div>

          {/* 1-Click Piece View Switcher (All / Solo Piece Centering / Prev-Next / Oversized Pan) */}
          {scene.pieces.length > 0 && (
            <div className="projector-piece-strip" data-proj-piece-strip="true">
              <button
                type="button"
                className="projector-step-btn"
                data-proj-prev-piece="true"
                onClick={() => stepFocusedPiece(-1)}
                title="Previous piece view"
              >
                ‹
              </button>
              <div className="projector-piece-pills" role="tablist" aria-label="Projector piece view">
                <button
                  type="button"
                  data-proj-focus="all"
                  className={`projector-piece-pill ${!focusedPanel ? 'active' : ''}`}
                  onClick={() => setFocusedPieceView(null)}
                  title="Project all nested pieces together"
                >
                  All ({scene.pieces.length - hiddenCount})
                </button>
                {scene.pieces.map((piece) => {
                  const active = focusedPanel === piece.panelName;
                  return (
                    <button
                      key={piece.panelName}
                      type="button"
                      data-proj-focus={piece.panelName}
                      className={`projector-piece-pill ${active ? 'active' : ''}`}
                      onClick={() => setFocusedPieceView(piece.panelName)}
                      title={`Solo center ${piece.label} (${piece.widthMm}×${piece.heightMm}mm) on cutting mat`}
                    >
                      {piece.label}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className="projector-step-btn"
                data-proj-next-piece="true"
                onClick={() => stepFocusedPiece(1)}
                title="Next piece view"
              >
                ›
              </button>
            </div>
          )}

          {/* Oversized Piece / Mat Pan Step Controls (shown when panned or piece exceeds mat) */}
          {(panXMm !== 0 ||
            panYMm !== 0 ||
            (activeFocusedGeom &&
              (activeFocusedGeom.widthMm > calibration.matWidthMm ||
                activeFocusedGeom.heightMm > calibration.matHeightMm))) && (
            <div className="projector-pan-bar" data-proj-pan-bar="true">
              <span className="projector-footer-hint">
                Shift View: ({Math.round(panXMm)}, {Math.round(panYMm)} mm)
              </span>
              <div className="projector-toolbar-group">
                <button
                  type="button"
                  className="projector-tool-btn"
                  onClick={() => handleChangePan(panXMm + 100, panYMm)}
                  title="Shift projected pattern right +100mm (cut left section)"
                >
                  ← 100mm
                </button>
                <button
                  type="button"
                  className="projector-tool-btn"
                  onClick={() => handleChangePan(panXMm - 100, panYMm)}
                  title="Shift projected pattern left -100mm (cut right section)"
                >
                  100mm →
                </button>
                <button
                  type="button"
                  className="projector-tool-btn"
                  onClick={() => handleChangePan(panXMm, panYMm + 100)}
                  title="Shift projected pattern down +100mm"
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="projector-tool-btn"
                  onClick={() => handleChangePan(panXMm, panYMm - 100)}
                  title="Shift projected pattern up -100mm"
                >
                  ↓
                </button>
                {(panXMm !== 0 || panYMm !== 0) && (
                  <button
                    type="button"
                    className="projector-tool-btn active"
                    onClick={() => handleChangePan(0, 0)}
                  >
                    Center
                  </button>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* Fullscreen Single-Screen Fallback Floating Pill */}
      {isFullscreen && (
        <div className={`projector-floating-hud ${hudVisible ? '' : 'hidden'}`}>
          <span className="projector-floating-meta">
            {scene.projectLabel} · {Math.round(calibration.matWidthMm)}×
            {Math.round(calibration.matHeightMm)}mm
          </span>
          <button
            type="button"
            className={`projector-tool-btn ${singleScreenCalibrate ? 'active' : ''}`}
            onClick={() => setSingleScreenCalibrate((v) => !v)}
          >
            {singleScreenCalibrate ? t.projector.finishCalibrate : t.projector.calibrateMat}
          </button>
          {singleScreenCalibrate && (
            <button
              type="button"
              className="projector-tool-btn"
              onClick={() => onResetCalibration(calibration.presetId)}
            >
              {t.projector.resetCorners}
            </button>
          )}
          <button
            type="button"
            className="projector-tool-btn"
            onClick={() =>
              onChangeNest({
                ...nest,
                theme: nest.theme === 'dark-fabric' ? 'light-fabric' : 'dark-fabric',
              })
            }
          >
            {nest.theme === 'dark-fabric' ? t.projector.themeLight : t.projector.themeDark}
          </button>
          <button type="button" className="projector-tool-btn primary" onClick={toggleFullscreen}>
            {t.projector.exitFullscreen} (Esc)
          </button>
        </div>
      )}

      {/* Live Flat Millimeter Cutting-Mat Overview (Never warps on laptop unless single-screen Fullscreen) */}
      <ProjectorStage
        scene={scene}
        calibration={calibration}
        nest={nest}
        mode={isFullscreen && singleScreenCalibrate ? 'calibrate' : 'project'}
        warped={isFullscreen}
        scarPlacementTool={scarToolActive}
        selectedPanel={selectedPanel}
        selectedScarId={selectedScarId}
        onSelectPanel={setSelectedPanel}
        onSelectScar={setSelectedScarId}
        onChangeCalibration={onChangeCalibration}
        onUpdatePiece={handleUpdatePiece}
        onAddScar={handleAddScar}
        onUpdateScar={handleUpdateScar}
        onChangePan={handleChangePan}
      />

      {/* Compact Control Deck below the Overview */}
      {!isFullscreen && (
        <div className="projector-control-deck">
          {/* Display Theme + Stroke Thickness + Single-Screen Fullscreen */}
          <div className="projector-deck-row">
            <div className="segmented-control" role="group" aria-label="Projection contrast theme">
              {(
                [
                  ['dark-fabric', t.projector.themeDark],
                  ['light-fabric', t.projector.themeLight],
                  ['blueprint-cyan', t.projector.themeBlueprint],
                ] as Array<[ProjectorContrastTheme, string]>
              ).map(([themeKey, label]) => (
                <button
                  key={themeKey}
                  type="button"
                  className={nest.theme === themeKey ? 'active' : ''}
                  onClick={() => onChangeNest({ ...nest, theme: themeKey })}
                >
                  {label}
                </button>
              ))}
            </div>

            <label className="projector-slider-group" title="Projected line thickness">
              <span>{t.projector.lineWidth}</span>
              <input
                type="range"
                min={1}
                max={6}
                step={0.2}
                value={nest.lineWidthPx}
                onChange={(e) =>
                  onChangeNest({ ...nest, lineWidthPx: Number(e.target.value) })
                }
              />
              <span>{nest.lineWidthPx.toFixed(1)}px</span>
            </label>

            <button
              type="button"
              className="projector-tool-btn"
              onClick={toggleFullscreen}
              title="Single-screen fallback: project fullscreen directly from this display"
            >
              ⛶
            </button>
          </div>

          {/* Nesting, Scar Marking & Craft Layer Controls */}
          <div className="projector-deck-row">
            <button
              type="button"
              className={`projector-tool-btn ${nest.showRulerGrid ? 'active' : ''}`}
              onClick={() => onChangeNest({ ...nest, showRulerGrid: !nest.showRulerGrid })}
            >
              {t.projector.rulerGrid}
            </button>

            <button
              type="button"
              className={`projector-tool-btn ${nest.seamMatchColors ? 'active' : ''}`}
              onClick={() =>
                onChangeNest({ ...nest, seamMatchColors: !nest.seamMatchColors })
              }
            >
              {t.projector.seamMatch}
            </button>

            <button
              type="button"
              className={`projector-tool-btn ${nest.grainLock ? 'active' : ''}`}
              onClick={() => onChangeNest({ ...nest, grainLock: !nest.grainLock })}
              title="Lock rotation to 90° grain steps; unlock for 15° / free-angle leather nesting"
            >
              {t.projector.grainLock}
            </button>

            <button
              type="button"
              data-proj-scar-tool="true"
              className={`projector-tool-btn ${scarToolActive ? 'scar-active' : ''}`}
              onClick={() => setScarToolActive((v) => !v)}
              title="Click on the cutting mat overview to place a leather scar or defect avoidance circle"
            >
              ⊘ {t.projector.markScar}
              {nest.scars.length > 0 ? ` (${nest.scars.length})` : ''}
            </button>

            <button type="button" className="projector-tool-btn" onClick={onAutoNest}>
              ⊞ {t.projector.autoNest}
            </button>

            <div className="popover-anchor" ref={layersMenuRef}>
              <button
                type="button"
                className={`projector-tool-btn ${layersOpen ? 'active' : ''}`}
                onClick={() => setLayersOpen((v) => !v)}
              >
                {t.projector.layersBtn} ▴
              </button>
              {layersOpen && (
                <div className="projector-layers-popover drop-up" role="menu">
                  <div className="projector-layers-heading">Craft Layers</div>
                  {(scene.availableLayers.length > 0
                    ? scene.availableLayers
                    : ['CUT', 'SEW_LINE', 'PUNCH', 'HARDWARE', 'GRAINLINE', 'NOTCH']
                  ).map((layerName) => {
                    const checked = nest.visibleLayers[layerName] !== false;
                    return (
                      <label key={layerName} className="projector-layer-check">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            onChangeNest({
                              ...nest,
                              visibleLayers: {
                                ...nest.visibleLayers,
                                [layerName]: !checked,
                              },
                            })
                          }
                        />
                        <span>{LAYER_LABELS[layerName] ?? layerName}</span>
                      </label>
                    );
                  })}

                  {scene.pieces.length > 0 && (
                    <>
                      <div className="dropdown-divider" />
                      <div className="projector-layers-heading">
                        Pieces ({scene.pieces.length - hiddenCount}/{scene.pieces.length})
                      </div>
                      {scene.pieces.map((piece) => {
                        const isHidden = Boolean(nest.pieces[piece.panelName]?.hidden);
                        return (
                          <label key={piece.panelName} className="projector-layer-check">
                            <input
                              type="checkbox"
                              checked={!isHidden}
                              onChange={() =>
                                handleUpdatePiece(piece.panelName, { hidden: !isHidden })
                              }
                            />
                            <span>{piece.label}</span>
                          </label>
                        );
                      })}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Contextual Selection Footer (Piece Transform / Scar Radius / Status) */}
          <div className="projector-footer">
            {selectedPieceGeom && selectedPlacement ? (
              <>
                <div className="projector-toolbar-group">
                  <strong>{selectedPieceGeom.label}</strong>
                  <span className="projector-footer-hint">
                    {selectedPieceGeom.widthMm}×{selectedPieceGeom.heightMm}mm ·{' '}
                    {Math.round(selectedPlacement.rotationDeg)}°
                    {selectedPlacement.mirrorX ? ' · FlipH' : ''}
                    {selectedPlacement.mirrorY ? ' · FlipV' : ''}
                  </span>
                </div>
                <div className="projector-toolbar-group">
                  <button
                    type="button"
                    className="projector-tool-btn"
                    onClick={() =>
                      handleUpdatePiece(selectedPieceGeom.panelName, {
                        rotationDeg: (selectedPlacement.rotationDeg - rotateStep + 360) % 360,
                      })
                    }
                  >
                    ⟲ -{rotateStep}°
                  </button>
                  <button
                    type="button"
                    className="projector-tool-btn"
                    onClick={() =>
                      handleUpdatePiece(selectedPieceGeom.panelName, {
                        rotationDeg: (selectedPlacement.rotationDeg + rotateStep) % 360,
                      })
                    }
                  >
                    ⟳ +{rotateStep}°
                  </button>
                  {!nest.grainLock && (
                    <label className="projector-slider-group">
                      <input
                        type="range"
                        min={0}
                        max={359}
                        value={Math.round(selectedPlacement.rotationDeg)}
                        onChange={(e) =>
                          handleUpdatePiece(selectedPieceGeom.panelName, {
                            rotationDeg: Number(e.target.value),
                          })
                        }
                      />
                    </label>
                  )}
                  <button
                    type="button"
                    className={`projector-tool-btn ${selectedPlacement.mirrorX ? 'active' : ''}`}
                    onClick={() =>
                      handleUpdatePiece(selectedPieceGeom.panelName, {
                        mirrorX: !selectedPlacement.mirrorX,
                      })
                    }
                  >
                    ⇄ {t.projector.flipH}
                  </button>
                  <button
                    type="button"
                    className={`projector-tool-btn ${selectedPlacement.mirrorY ? 'active' : ''}`}
                    onClick={() =>
                      handleUpdatePiece(selectedPieceGeom.panelName, {
                        mirrorY: !selectedPlacement.mirrorY,
                      })
                    }
                  >
                    ⇅ {t.projector.flipV}
                  </button>
                  <button
                    type="button"
                    className="projector-tool-btn"
                    onClick={() => {
                      handleUpdatePiece(selectedPieceGeom.panelName, { hidden: true });
                      setSelectedPanel(null);
                    }}
                  >
                    {t.projector.hidePiece}
                  </button>
                </div>
              </>
            ) : selectedScar ? (
              <>
                <div className="projector-toolbar-group">
                  <strong style={{ color: '#fca5a5' }}>
                    ⊘ {selectedScar.label || 'Hide Scar'}
                  </strong>
                  <span className="projector-footer-hint">
                    ({selectedScar.xMm}, {selectedScar.yMm}mm) · ø
                    {Math.round(selectedScar.radiusMm * 2)}mm
                  </span>
                </div>
                <div className="projector-toolbar-group">
                  <label className="projector-slider-group">
                    <span>{t.projector.scarRadius}</span>
                    <input
                      type="range"
                      min={10}
                      max={140}
                      step={2}
                      value={selectedScar.radiusMm}
                      onChange={(e) =>
                        handleUpdateScar(selectedScar.id, { radiusMm: Number(e.target.value) })
                      }
                    />
                  </label>
                  <button
                    type="button"
                    className="projector-tool-btn scar-active"
                    onClick={() => handleRemoveScar(selectedScar.id)}
                  >
                    ✕ {t.projector.removeScar}
                  </button>
                </div>
              </>
            ) : (
              <>
                <span className="projector-footer-hint">
                  {scarToolActive ? t.projector.scarPlaceHint : t.projector.nestHint}
                </span>
                <div className="projector-toolbar-group">
                  {hiddenCount > 0 && (
                    <button
                      type="button"
                      className="projector-tool-btn"
                      onClick={() => {
                        const restored: Record<string, ProjectorPiecePlacement> = {};
                        for (const [k, v] of Object.entries(nest.pieces)) {
                          restored[k] = { ...v, hidden: false };
                        }
                        onChangeNest({ ...nest, pieces: restored });
                      }}
                    >
                      Show All (+{hiddenCount})
                    </button>
                  )}
                  <span className="projector-footer-hint">
                    {displayW} × {displayH} {displayUnit}
                  </span>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
