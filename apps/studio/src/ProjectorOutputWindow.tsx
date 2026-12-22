import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createDefaultCalibration,
  createDefaultNestState,
  CUTTING_MAT_PRESETS,
  parseProjectorCalibration,
  type ProjectorCalibration,
  type ProjectorNestState,
  type ProjectorPiecePlacement,
  type ProjectorScarMarker,
} from '@lunarstitch/plugin-projector';
import {
  PROJECTOR_BROADCAST_CHANNEL,
  PROJECTOR_CALIBRATION_STORAGE_KEY,
  type ProjectorSceneSnapshot,
  type ProjectorSyncMessage,
  type ProjectorWindowRole,
} from './projector-sync.ts';
import { ProjectorStage } from './ProjectorStage.tsx';

function loadCachedCalibration(): ProjectorCalibration {
  try {
    const raw = window.localStorage.getItem(PROJECTOR_CALIBRATION_STORAGE_KEY);
    if (raw) return parseProjectorCalibration(raw);
  } catch {
    // Ignore storage access errors
  }
  return createDefaultCalibration();
}

function saveCachedCalibration(cal: ProjectorCalibration): void {
  try {
    window.localStorage.setItem(PROJECTOR_CALIBRATION_STORAGE_KEY, JSON.stringify(cal));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Decoupled Physical Projector Window (`?view=projector` or `?view=projector&mode=calibrate`).
 *
 * - Maintains its OWN independent display mode (`output` vs `calibrate`) completely decoupled
 *   from whatever view (`Draft`, `3D + 2D`, `3D`, `2D`) or panel state is open in Studio!
 * - In dedicated `mode=calibrate` role: shows inline reference mat size (`A1/A2/A4/W×H mm/in`),
 *   `Reset Corners`, `100×100mm` ruler check square, and `Save & Close` — closing persists
 *   calibration permanently in OPFS + localStorage and updates any open Output window live.
 * - In `output` role: pure `#000` borderless 1:1 warped cutting-table display with Screen Wake Lock
 *   and auto-hiding HUD; streams Draft/param/scar edits from Studio instantaneously.
 */
export function ProjectorOutputWindow() {
  const initialRole = useMemo<ProjectorWindowRole>(() => {
    if (typeof window === 'undefined') return 'output';
    const params = new URLSearchParams(window.location.search);
    return params.get('mode') === 'calibrate' ? 'calibrate' : 'output';
  }, []);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  const [scene, setScene] = useState<ProjectorSceneSnapshot>({
    projectLabel: 'Waiting for LunarStitch Studio…',
    revision: 0,
    pieces: [],
    availableLayers: [],
  });
  const [calibration, setCalibration] = useState<ProjectorCalibration>(() =>
    loadCachedCalibration(),
  );
  const [nest, setNest] = useState<ProjectorNestState>(() => createDefaultNestState());
  const [localMode, setLocalMode] = useState<'calibrate' | 'project'>(
    initialRole === 'calibrate' ? 'calibrate' : 'project',
  );
  const [selectedPanel, setSelectedPanel] = useState<string | null>(null);
  const [selectedScarId, setSelectedScarId] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [vp, setVp] = useState({
    width: typeof window !== 'undefined' ? window.innerWidth : 1920,
    height: typeof window !== 'undefined' ? window.innerHeight : 1080,
  });

  useEffect(() => {
    document.title =
      initialRole === 'calibrate'
        ? 'LunarStitch — 4-Point Projector Calibration'
        : 'LunarStitch — 1:1 Cutting-Table Projector Output';
    const onResize = () => setVp({ width: window.innerWidth, height: window.innerHeight });
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    window.addEventListener('resize', onResize);
    document.addEventListener('fullscreenchange', onFs);
    return () => {
      window.removeEventListener('resize', onResize);
      document.removeEventListener('fullscreenchange', onFs);
    };
  }, [initialRole]);

  // Keep Screen Wake Lock active so screen never sleeps mid-calibration or mid-cut
  useEffect(() => {
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    const acquire = () => {
      void nav.wakeLock
        ?.request('screen')
        .then((sentinel) => {
          wakeLockRef.current = sentinel;
          setWakeLockActive(true);
        })
        .catch(() => setWakeLockActive(false));
    };
    acquire();
    const onVis = () => {
      if (document.visibilityState === 'visible') acquire();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      void wakeLockRef.current?.release().catch(() => {});
    };
  }, []);

  // Auto-hide HUD in projection mode; keep visible during calibration
  useEffect(() => {
    if (localMode === 'calibrate') {
      setHudVisible(true);
      return;
    }
    let timer = window.setTimeout(() => setHudVisible(false), 3000);
    const wake = () => {
      setHudVisible(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setHudVisible(false), 2600);
    };
    window.addEventListener('pointermove', wake);
    window.addEventListener('keydown', wake);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointermove', wake);
      window.removeEventListener('keydown', wake);
    };
  }, [localMode]);

  // Decoupled bi-directional BroadcastChannel sync (Studio NEVER overrides our localMode)
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel(PROJECTOR_BROADCAST_CHANNEL);
    channelRef.current = ch;

    const sendPong = () => {
      const msg: ProjectorSyncMessage = {
        type: 'pong',
        role: initialRole,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        fullscreen: Boolean(document.fullscreenElement),
      };
      ch.postMessage(msg);
    };

    ch.onmessage = (ev: MessageEvent<ProjectorSyncMessage>) => {
      const msg = ev.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'sync-state') {
        setScene(msg.scene);
        setCalibration(msg.calibration);
        saveCachedCalibration(msg.calibration);
        setNest(msg.nest);
      } else if (msg.type === 'update-calibration') {
        setCalibration(msg.calibration);
        saveCachedCalibration(msg.calibration);
      } else if (msg.type === 'update-nest') {
        setNest(msg.nest);
      } else if (msg.type === 'ping') {
        sendPong();
      }
    };

    ch.postMessage({ type: 'request-sync' } satisfies ProjectorSyncMessage);
    sendPong();
    const heartbeat = window.setInterval(sendPong, 2500);

    const onUnload = () => {
      try {
        ch.postMessage({ type: 'window-closed', role: initialRole } satisfies ProjectorSyncMessage);
      } catch {
        // Ignore teardown errors
      }
    };
    window.addEventListener('beforeunload', onUnload);

    return () => {
      window.removeEventListener('beforeunload', onUnload);
      window.clearInterval(heartbeat);
      onUnload();
      ch.close();
      channelRef.current = null;
    };
  }, [initialRole]);

  const toggleFullscreen = () => {
    const el = rootRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void el.requestFullscreen?.().catch(() => {});
    }
  };

  const stepFocusedPiece = (dir: -1 | 1) => {
    if (scene.pieces.length === 0) return;
    const names = scene.pieces.map((p) => p.panelName);
    const cur = nest.focusedPanel ?? null;
    let nextPanel: string | null;
    if (!cur) {
      nextPanel = dir > 0 ? names[0] : names[names.length - 1];
    } else {
      const idx = names.indexOf(cur);
      const nextIdx = idx + dir;
      nextPanel = nextIdx < 0 || nextIdx >= names.length ? null : names[nextIdx];
    }
    pushNest({ ...nest, focusedPanel: nextPanel, panXMm: 0, panYMm: 0 });
  };

  const handleChangePan = (nextX: number, nextY: number) => {
    pushNest({
      ...nest,
      panXMm: Number(nextX.toFixed(1)),
      panYMm: Number(nextY.toFixed(1)),
    });
  };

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
      } else if (localMode === 'project' && (ev.key === '[' || ev.key === 'PageUp')) {
        ev.preventDefault();
        stepFocusedPiece(-1);
      } else if (localMode === 'project' && (ev.key === ']' || ev.key === 'PageDown')) {
        ev.preventDefault();
        stepFocusedPiece(1);
      } else if (localMode === 'project' && ev.key === '0') {
        ev.preventDefault();
        pushNest({ ...nest, focusedPanel: null, panXMm: 0, panYMm: 0 });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [localMode, nest, scene.pieces]);

  const pushCalibration = (next: ProjectorCalibration) => {
    setCalibration(next);
    saveCachedCalibration(next);
    channelRef.current?.postMessage({
      type: 'update-calibration',
      calibration: next,
    } satisfies ProjectorSyncMessage);
  };

  const pushNest = (next: ProjectorNestState) => {
    setNest(next);
    channelRef.current?.postMessage({
      type: 'update-nest',
      nest: next,
    } satisfies ProjectorSyncMessage);
  };

  const handleUpdatePiece = (panelName: string, patch: Partial<ProjectorPiecePlacement>) => {
    const prev = nest.pieces[panelName] ?? {
      xMm: calibration.matWidthMm * 0.5,
      yMm: calibration.matHeightMm * 0.5,
      rotationDeg: 0,
      mirrorX: false,
      mirrorY: false,
      hidden: false,
    };
    pushNest({
      ...nest,
      pieces: { ...nest.pieces, [panelName]: { ...prev, ...patch } },
    });
  };

  const handleAddScar = (xMm: number, yMm: number) => {
    const scar: ProjectorScarMarker = {
      id: `scar_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      xMm: Number(xMm.toFixed(1)),
      yMm: Number(yMm.toFixed(1)),
      radiusMm: 28,
    };
    pushNest({ ...nest, scars: [...nest.scars, scar] });
  };

  const handleUpdateScar = (id: string, patch: Partial<Omit<ProjectorScarMarker, 'id'>>) => {
    pushNest({
      ...nest,
      scars: nest.scars.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    });
  };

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
    <div
      ref={rootRef}
      className="projector-output-root"
      data-projector-output-window="true"
      data-projector-window-role={initialRole}
      data-projector-local-mode={localMode}
    >
      {localMode === 'calibrate' ? (
        <>
          <div className="projector-floating-hud calibrate-hud">
            <span className="projector-badge">⌖ 4-Pt Calibration</span>

            <select
              className="projector-select"
              aria-label="Cutting mat size preset"
              value={calibration.presetId}
              onChange={(e) => {
                const preset = CUTTING_MAT_PRESETS.find((p) => p.id === e.target.value);
                if (!preset) return;
                pushCalibration({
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
                  pushCalibration({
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
                  pushCalibration({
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
                onClick={() => pushCalibration({ ...calibration, unit: 'mm' })}
              >
                mm
              </button>
              <button
                type="button"
                className={calibration.unit === 'in' ? 'active' : ''}
                onClick={() => pushCalibration({ ...calibration, unit: 'in' })}
              >
                in
              </button>
            </div>

            <button
              type="button"
              className="projector-tool-btn"
              onClick={() => pushCalibration(createDefaultCalibration(calibration.presetId))}
            >
              Reset
            </button>

            <button type="button" className="projector-tool-btn" onClick={toggleFullscreen}>
              {isFullscreen ? 'Exit FS' : 'Fullscreen (F)'}
            </button>

            {initialRole === 'calibrate' ? (
              <>
                <button
                  type="button"
                  className="projector-tool-btn"
                  onClick={() => setLocalMode('project')}
                >
                  Preview 1:1
                </button>
                <button
                  type="button"
                  className="projector-tool-btn primary"
                  data-proj-save-close="true"
                  onClick={() => {
                    pushCalibration({ ...calibration, calibratedAt: Date.now() });
                    window.close();
                  }}
                >
                  ✓ Save & Close
                </button>
              </>
            ) : (
              <button
                type="button"
                className="projector-tool-btn primary"
                onClick={() => setLocalMode('project')}
              >
                ✓ Done Calibrating
              </button>
            )}
          </div>

          <div className="projector-calibrate-tip-pill">
            Drag TL / TR / BR / BL onto mat corners · Arrows 1px · Shift 10px · Alt 0.5px · Check 100×100mm square
          </div>
        </>
      ) : (
        <div className={`projector-floating-hud ${hudVisible ? '' : 'hidden'}`}>
          <span className="projector-live-dot" />
          <span className="projector-floating-meta">
            {scene.projectLabel} · {vp.width}×{vp.height}
            {wakeLockActive ? ' · Wake' : ''}
          </span>
          {scene.pieces.length > 0 && (
            <div className="projector-hud-piece-nav">
              <button
                type="button"
                className="projector-tool-btn"
                data-out-prev-piece="true"
                onClick={() => stepFocusedPiece(-1)}
                title="Previous piece ([)"
              >
                ‹
              </button>
              <button
                type="button"
                className={`projector-tool-btn ${nest.focusedPanel ? 'active' : ''}`}
                data-out-piece-label="true"
                onClick={() => pushNest({ ...nest, focusedPanel: null, panXMm: 0, panYMm: 0 })}
                title="Click to return to All Pieces (0)"
              >
                {nest.focusedPanel
                  ? (scene.pieces.find((p) => p.panelName === nest.focusedPanel)?.label ??
                    nest.focusedPanel)
                  : `All (${scene.pieces.length})`}
              </button>
              <button
                type="button"
                className="projector-tool-btn"
                data-out-next-piece="true"
                onClick={() => stepFocusedPiece(1)}
                title="Next piece (])"
              >
                ›
              </button>
            </div>
          )}
          <button
            type="button"
            className="projector-tool-btn"
            onClick={() => setLocalMode('calibrate')}
          >
            Calibrate 4-Pt
          </button>
          <button type="button" className="projector-tool-btn primary" onClick={toggleFullscreen}>
            {isFullscreen ? 'Exit Fullscreen' : 'Fullscreen (F)'}
          </button>
        </div>
      )}

      <ProjectorStage
        scene={scene}
        calibration={calibration}
        nest={nest}
        mode={localMode}
        warped={true}
        scarPlacementTool={false}
        selectedPanel={selectedPanel}
        selectedScarId={selectedScarId}
        onSelectPanel={setSelectedPanel}
        onSelectScar={setSelectedScarId}
        onChangeCalibration={pushCalibration}
        onUpdatePiece={handleUpdatePiece}
        onAddScar={handleAddScar}
        onUpdateScar={handleUpdateScar}
        onChangePan={handleChangePan}
      />
    </div>
  );
}
