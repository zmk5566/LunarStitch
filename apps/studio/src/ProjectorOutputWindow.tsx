import { useEffect, useRef, useState } from 'react';
import {
  createDefaultCalibration,
  createDefaultNestState,
  type ProjectorCalibration,
  type ProjectorNestState,
  type ProjectorPiecePlacement,
  type ProjectorScarMarker,
} from '@lunarstitch/plugin-projector';
import {
  PROJECTOR_BROADCAST_CHANNEL,
  type ProjectorSceneSnapshot,
  type ProjectorSyncMessage,
} from './projector-sync.ts';
import { ProjectorStage } from './ProjectorStage.tsx';

/**
 * Dedicated borderless Dual-Screen Projector Output Window (`?view=projector`).
 * Drag this lightweight window onto your external projector / 2nd display and press `F`
 * for Fullscreen: any 2D Draft, parameter, or material edit in the main Studio window
 * streams instantaneously over BroadcastChannel onto your cutting table at 1:1 scale!
 */
export function ProjectorOutputWindow() {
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
    createDefaultCalibration(),
  );
  const [nest, setNest] = useState<ProjectorNestState>(() => createDefaultNestState());
  const [mode, setMode] = useState<'calibrate' | 'project'>('project');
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
    document.title = 'LunarStitch — Cutting-Table Projector Output';
    const onResize = () => setVp({ width: window.innerWidth, height: window.innerHeight });
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    window.addEventListener('resize', onResize);
    document.addEventListener('fullscreenchange', onFs);
    return () => {
      window.removeEventListener('resize', onResize);
      document.removeEventListener('fullscreenchange', onFs);
    };
  }, []);

  // Keep Screen Wake Lock active while this projector output window is open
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

  // Auto-hide top floating pill after 2.6s so zero UI light spills onto fabric/leather
  useEffect(() => {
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
  }, []);

  // Bi-directional BroadcastChannel sync with main Studio window
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel(PROJECTOR_BROADCAST_CHANNEL);
    channelRef.current = ch;

    const sendPong = () => {
      const msg: ProjectorSyncMessage = {
        type: 'pong',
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
        setNest(msg.nest);
        setMode(msg.mode);
      } else if (msg.type === 'ping') {
        sendPong();
      }
    };

    ch.postMessage({ type: 'request-sync' } satisfies ProjectorSyncMessage);
    sendPong();
    const heartbeat = window.setInterval(sendPong, 2500);

    return () => {
      window.clearInterval(heartbeat);
      ch.close();
      channelRef.current = null;
    };
  }, []);

  const toggleFullscreen = () => {
    const el = rootRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void el.requestFullscreen?.().catch(() => {});
    }
  };

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if ((ev.key === 'f' || ev.key === 'F') && !ev.metaKey && !ev.ctrlKey) {
        ev.preventDefault();
        toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const pushCalibration = (next: ProjectorCalibration) => {
    setCalibration(next);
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

  const pushMode = (nextMode: 'calibrate' | 'project') => {
    setMode(nextMode);
    channelRef.current?.postMessage({
      type: 'update-mode',
      mode: nextMode,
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

  return (
    <div ref={rootRef} className="projector-output-root" data-projector-output-window="true">
      <div className={`projector-floating-hud ${hudVisible ? '' : 'hidden'}`}>
        <span className="projector-live-dot" />
        <span className="projector-floating-meta">
          {scene.projectLabel} · {vp.width}×{vp.height}
          {wakeLockActive ? ' · Wake' : ''}
        </span>
        <button
          type="button"
          className={`projector-tool-btn ${mode === 'calibrate' ? 'active' : ''}`}
          onClick={() => pushMode(mode === 'calibrate' ? 'project' : 'calibrate')}
        >
          {mode === 'calibrate' ? 'Done Calibrating' : 'Calibrate 4-Pt'}
        </button>
        <button type="button" className="projector-tool-btn primary" onClick={toggleFullscreen}>
          {isFullscreen ? 'Exit Fullscreen' : 'Fullscreen (F)'}
        </button>
      </div>

      <ProjectorStage
        scene={scene}
        calibration={calibration}
        nest={nest}
        mode={mode}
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
      />
    </div>
  );
}
