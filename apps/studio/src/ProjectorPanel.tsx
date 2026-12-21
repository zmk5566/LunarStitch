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

interface ProjectorPanelProps {
  scene: ProjectorSceneSnapshot;
  calibration: ProjectorCalibration;
  nest: ProjectorNestState;
  mode: 'calibrate' | 'project';
  locale: StudioLocale;
  externalWindowInfo: { connected: boolean; viewport: { width: number; height: number } | null };
  onChangeMode: (mode: 'calibrate' | 'project') => void;
  onChangeCalibration: (next: ProjectorCalibration) => void;
  onResetCalibration: (presetId?: string) => void;
  onChangeNest: (next: ProjectorNestState) => void;
  onAutoNest: () => void;
  onOpenPopoutWindow: () => void;
  onExit: () => void;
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
 * Paperless Cutting-Table Projector Workspace (`Project` view inside Studio):
 * - 4-point cutting-mat homography calibration (saved across projects in OPFS)
 * - Per-piece drag / rotate / mirror / hide nesting + Hide-Aware Leather Scar Markers
 * - One-click Fullscreen (`F`) with Wake Lock + Dual-Screen Pop-Out Projector Window
 */
export function ProjectorPanel({
  scene,
  calibration,
  nest,
  mode,
  locale,
  externalWindowInfo,
  onChangeMode,
  onChangeCalibration,
  onResetCalibration,
  onChangeNest,
  onAutoNest,
  onOpenPopoutWindow,
  onExit,
}: ProjectorPanelProps) {
  const t = STUDIO_STRINGS[locale];
  const rootRef = useRef<HTMLDivElement | null>(null);
  const layersMenuRef = useRef<HTMLDivElement | null>(null);

  const [warpedPreview, setWarpedPreview] = useState(false);
  const [scarToolActive, setScarToolActive] = useState(false);
  const [selectedPanel, setSelectedPanel] = useState<string | null>(null);
  const [selectedScarId, setSelectedScarId] = useState<string | null>(null);
  const [layersOpen, setLayersOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);

  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  useEffect(() => {
    const onFsChange = () => {
      const fs = document.fullscreenElement === rootRef.current;
      setIsFullscreen(fs);
      setHudVisible(true);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Acquire Screen Wake Lock while projecting in fullscreen so screen never sleeps mid-cut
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

  // Auto-hide floating HUD in fullscreen after 2.6s of pointer stillness
  useEffect(() => {
    if (!isFullscreen) {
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
  }, [isFullscreen]);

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

  // Keyboard shortcuts: F = Fullscreen, Delete/Backspace = delete selected scar
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (
        document.activeElement &&
        ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)
      ) {
        return;
      }
      if ((ev.key === 'f' || ev.key === 'F') && !ev.metaKey && !ev.ctrlKey) {
        ev.preventDefault();
        toggleFullscreen();
      } else if ((ev.key === 'Delete' || ev.key === 'Backspace') && selectedScarId) {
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

  return (
    <div ref={rootRef} className="projector-panel" data-projector-panel="true">
      {/* Top Toolbar (auto-hidden during fullscreen unless hovered) */}
      {!isFullscreen && (
        <>
          <div className="projector-toolbar">
            <div className="projector-toolbar-group">
              <span className="projector-badge">⌖ {t.projector.badge}</span>
              <div className="segmented-control">
                <button
                  type="button"
                  data-proj-mode="calibrate"
                  className={mode === 'calibrate' ? 'active' : ''}
                  onClick={() => {
                    onChangeMode('calibrate');
                    setScarToolActive(false);
                  }}
                >
                  {t.projector.calibrateMat}
                </button>
                <button
                  type="button"
                  data-proj-mode="project"
                  className={mode === 'project' ? 'active' : ''}
                  onClick={() => onChangeMode('project')}
                >
                  {t.projector.projectNest}
                </button>
              </div>

              {mode === 'project' && (
                <div className="segmented-control">
                  <button
                    type="button"
                    className={!warpedPreview ? 'active' : ''}
                    onClick={() => setWarpedPreview(false)}
                    title="Flat millimeter mat for easy piece dragging on laptop"
                  >
                    {t.projector.flatMat}
                  </button>
                  <button
                    type="button"
                    className={warpedPreview ? 'active' : ''}
                    onClick={() => setWarpedPreview(true)}
                    title="Preview calibrated 4-point perspective warp directly here"
                  >
                    {t.projector.calibratedWarp}
                  </button>
                </div>
              )}
            </div>

            <div className="projector-toolbar-group">
              <button
                type="button"
                className={`projector-tool-btn ${externalWindowInfo.connected ? 'active' : ''}`}
                data-proj-popout="true"
                onClick={onOpenPopoutWindow}
                title="Open a clean borderless Projector Window to drag onto your 2nd display / projector"
              >
                {externalWindowInfo.connected && <span className="projector-live-dot" />}
                {externalWindowInfo.connected
                  ? t.projector.popoutConnected
                  : t.projector.openPopout}
              </button>
              <button
                type="button"
                className="projector-tool-btn primary"
                onClick={toggleFullscreen}
                title="Project fullscreen on this display (F)"
              >
                ⛶ {t.projector.fullscreen}
              </button>
              <button type="button" className="projector-tool-btn" onClick={onExit}>
                {t.projector.done}
              </button>
            </div>
          </div>

          {/* Contextual Second Toolbar: Calibration vs Nesting Controls */}
          {mode === 'calibrate' ? (
            <div className="projector-subbar">
              <div className="projector-toolbar-group">
                <select
                  className="projector-select"
                  aria-label="Cutting mat size preset"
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

                <label className="projector-slider-group">
                  <span>W</span>
                  <input
                    type="number"
                    className="projector-num-input"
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

              <div className="projector-toolbar-group">
                <span className="projector-footer-hint">{t.projector.calibrateHint}</span>
                <button
                  type="button"
                  className="projector-tool-btn"
                  onClick={() => onResetCalibration(calibration.presetId)}
                >
                  {t.projector.resetCorners}
                </button>
                <button
                  type="button"
                  className="projector-tool-btn primary"
                  onClick={() => onChangeMode('project')}
                >
                  {t.projector.finishCalibrate}
                </button>
              </div>
            </div>
          ) : (
            <div className="projector-subbar">
              <div className="projector-toolbar-group">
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
                  title="Lock rotation to 90° warp/weft grain steps; unlock for free-angle leather nesting"
                >
                  {t.projector.grainLock}
                </button>
              </div>

              <div className="projector-toolbar-group">
                <button
                  type="button"
                  data-proj-scar-tool="true"
                  className={`projector-tool-btn ${scarToolActive ? 'scar-active' : ''}`}
                  onClick={() => setScarToolActive((v) => !v)}
                  title="Click on the leather hide/cutting mat to place a scar or defect avoidance circle"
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
                    {t.projector.layersBtn}
                    {hiddenCount > 0 ? ` (${hiddenCount} hidden)` : ''}
                  </button>
                  {layersOpen && (
                    <div className="dropdown-menu align-right projector-layers-menu">
                      {scene.availableLayers.map((layerId) => (
                        <label key={layerId} className="projector-layer-check">
                          <span>{LAYER_LABELS[layerId] ?? layerId}</span>
                          <input
                            type="checkbox"
                            checked={nest.visibleLayers[layerId] !== false}
                            onChange={(e) =>
                              onChangeNest({
                                ...nest,
                                visibleLayers: {
                                  ...nest.visibleLayers,
                                  [layerId]: e.target.checked,
                                },
                              })
                            }
                          />
                        </label>
                      ))}
                      {scene.pieces.length > 0 && (
                        <>
                          <div className="dropdown-divider" />
                          {scene.pieces.map((p) => {
                            const isHidden = Boolean(nest.pieces[p.panelName]?.hidden);
                            return (
                              <label key={p.panelName} className="projector-layer-check">
                                <span>{p.label}</span>
                                <input
                                  type="checkbox"
                                  checked={!isHidden}
                                  onChange={(e) =>
                                    handleUpdatePiece(p.panelName, { hidden: !e.target.checked })
                                  }
                                />
                              </label>
                            );
                          })}
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* Floating Auto-Hiding Pill During Fullscreen */}
      {isFullscreen && (
        <div className={`projector-floating-hud ${hudVisible ? '' : 'hidden'}`}>
          <button
            type="button"
            className={`projector-tool-btn ${mode === 'calibrate' ? 'active' : ''}`}
            onClick={() => onChangeMode(mode === 'calibrate' ? 'project' : 'calibrate')}
          >
            {mode === 'calibrate' ? t.projector.finishCalibrate : t.projector.calibrateMat}
          </button>
          <button
            type="button"
            className={`projector-tool-btn ${nest.showRulerGrid ? 'active' : ''}`}
            onClick={() => onChangeNest({ ...nest, showRulerGrid: !nest.showRulerGrid })}
          >
            {t.projector.rulerGrid}
          </button>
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

      {/* Core 1:1 GPU-Warped / Flat Mat Interactive Projection Canvas */}
      <ProjectorStage
        scene={scene}
        calibration={calibration}
        nest={nest}
        mode={mode}
        warped={isFullscreen || warpedPreview}
        scarPlacementTool={scarToolActive}
        selectedPanel={selectedPanel}
        selectedScarId={selectedScarId}
        onSelectPanel={setSelectedPanel}
        onSelectScar={setSelectedScarId}
        onChangeCalibration={onChangeCalibration}
        onUpdatePiece={handleUpdatePiece}
        onAddScar={handleAddScar}
        onUpdateScar={handleUpdateScar}
      />

      {/* Contextual Bottom Bar (Selected Piece / Scar Controls) */}
      {!isFullscreen && (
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
                <strong>{t.projector.scarSelected}</strong>
                <span className="projector-footer-hint">
                  ({selectedScar.xMm}mm, {selectedScar.yMm}mm) · ⌀{Math.round(selectedScar.radiusMm * 2)}mm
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
                  <span>{Math.round(selectedScar.radiusMm)}mm</span>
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
              <span className="projector-footer-hint">
                {calibration.unit === 'in'
                  ? `${(calibration.matWidthMm / 25.4).toFixed(1)}" × ${(calibration.matHeightMm / 25.4).toFixed(1)}"`
                  : `${Math.round(calibration.matWidthMm)} × ${Math.round(calibration.matHeightMm)} mm`}
                {externalWindowInfo.connected && externalWindowInfo.viewport
                  ? ` · 2nd Screen ${externalWindowInfo.viewport.width}×${externalWindowInfo.viewport.height}`
                  : ''}
              </span>
            </>
          )}
        </div>
      )}
    </div>
  );
}
