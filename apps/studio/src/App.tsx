import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  resolvePanelAppearance,
  type ClosureKind,
  type CompileResult,
  type LunarCapabilitiesSnapshot,
} from '@lunarstitch/core';
import {
  createLunarRuntime,
  extractEditableParams,
  GuardedProposalManager,
  type CyberneticFitDiagnosis,
  type GradeAuditReport,
  type GuardedProposal,
  type LunarPluginFlags,
  type MultiViewRenderBundle,
  type SuggestedControlLever,
} from '@lunarstitch/plugin-dsh';
import {
  BUILTIN_ORNAMENT_CATALOG,
  cloneEmbellishmentState,
  createEmptyEmbellishmentState,
  embellishmentStatesEqual,
  getBuiltinCatalogEntry,
  type BuiltinOrnamentId,
  type EmbellishmentPlacement,
  type EmbellishmentState,
  type OrnamentFinish,
  type OrnamentGeometryData,
  type OrnamentMountKind,
} from '@lunarstitch/plugin-embellishment';
import {
  MANNEQUIN_PRESETS,
  type BagArrangementPreference,
  type MannequinArmMode,
  type MannequinLegMode,
  type MannequinMeasurementsMm,
  type StrapPosture,
  type SupportFormMode,
} from '@lunarstitch/plugin-mannequin';
import type { MesherConfig } from '@lunarstitch/plugin-mesher';
import {
  createEmptyDraftOverrides,
  hasAnyDraftOverrides,
  setAnchorNodePosition,
  setDartGeometryEdit,
  setSegmentHandlePosition,
  type PanelDraftContour,
  type PatternDraftOverrides,
} from '@lunarstitch/plugin-pattern-editor';
import {
  computeAutoNestLayout,
  computeOrientedRectScarAvoidanceShift,
  createDefaultCalibration,
  createDefaultNestState,
  CUTTING_MAT_PRESETS,
  doesOrientedRectOverlapCircle,
  parseProjectorCalibration,
  parseProjectorNestState,
  PROJECTOR_CALIBRATION_VFS_PATH,
  type ProjectorCalibration,
  type ProjectorContrastTheme,
  type ProjectorNestState,
} from '@lunarstitch/plugin-projector';
import {
  AvbdWorkerClient,
  type PhysicsFrameSnapshot,
  type ProBridgeResultPayload,
  type SolverMode,
} from '@lunarstitch/plugin-physics';
import {
  createBrowserOpfsMount,
  type BrowserOpfsMount,
  type PersistentBackendKind,
  type VfsStat,
} from '@lunarstitch/vfs';
import { STUDIO_EXAMPLES } from './examples.ts';
import {
  APPAREL_COLOR_SWATCHES,
  APPAREL_MATERIAL_PRESETS,
  computeParamSliderBounds,
  findMatchingMaterialPreset,
  isDesignerPatternParam,
  isParamReferencedInSource,
  LEATHER_COLOR_SWATCHES,
  LEATHER_MATERIAL_PRESETS,
  type AtelierMaterialPreset,
} from './atelier-presets.ts';
import { CoDesignerChat } from './CoDesignerChat.tsx';
import { ColorWheelPicker } from './ColorWheelPicker.tsx';
import { ManifestDiffBlock } from './ManifestDiffBlock.tsx';
import { OrnamentsPanel, type OrnamentBrushTarget } from './OrnamentsPanel.tsx';
import type { DshStudioCommand } from './dsh-bridge-client.ts';
import {
  StudioHistory,
  type HistoryOrigin,
  type StudioSnapshot,
} from './edit-history.ts';
import {
  detectStudioHostMode,
  notifyDshHostState,
  subscribeDshHostBridge,
  type StudioHostMode,
} from './host-mode.ts';
import { HomeLauncherModal, type HomeLauncherMode } from './HomeLauncherModal.tsx';
import {
  detectInitialLocale,
  loadHasCompletedOnboarding,
  loadLastGuestProjectId,
  LOCALE_OPTIONS,
  markOnboardingCompleted,
  saveLastGuestProjectId,
  saveStudioLocale,
  STUDIO_STRINGS,
  type StudioLocale,
} from './i18n.ts';
import { ResumeSessionPrompt } from './ResumeSessionPrompt.tsx';
import {
  createEmptyGuestWorkspaceIndex,
  deleteGuestProjectPayload,
  encodeSvgPreviewDataUrl,
  GUEST_PROJECT_SCHEMA,
  hashTemplateSource,
  loadAndPruneGuestWorkspace,
  makeGuestProjectId,
  readGuestProjectPayload,
  saveGuestWorkspaceIndex,
  writeGuestProjectPayload,
  type GuestProjectDomain,
  type GuestProjectPayload,
  type GuestProjectSummary,
  type GuestWorkspaceIndex,
} from './workspace-projects.ts';
import { PatternDraftPanel } from './PatternDraftPanel.tsx';
import { PatternView2D } from './PatternView2D.tsx';
import {
  extractProjectorSceneSnapshot,
  PROJECTOR_BROADCAST_CHANNEL,
  PROJECTOR_CALIBRATION_STORAGE_KEY,
  type ProjectorSyncMessage,
} from './projector-sync.ts';
import {
  ProjectorPanel,
  type ProjectorExternalWindowsInfo,
} from './ProjectorPanel.tsx';
import {
  parseProjectBundle,
  serializeProjectBundle,
} from './project-bundle.ts';
import {
  forkMaterialForPanelIfShared,
  linearRgbToHex,
  patchLunarBlockProperty,
} from './source-patcher.ts';
import type { LinkedSurfacePoint } from './surface-correspondence.ts';
import { Viewport3D } from './Viewport3D.tsx';
import {
  clampNumber,
  DEFAULT_WORKSPACE_LAYOUT,
  LAYOUT_LIMITS,
  loadWorkspaceLayout,
  saveWorkspaceLayout,
  startPaneResizeDrag,
  type CenterViewMode,
  type WorkspaceLayoutState,
} from './workspace-layout.ts';

type SidebarTab = 'vfs' | 'materials' | 'plugins' | 'overlay';
type CalmSidebarTab = 'material' | 'body' | 'details';

export interface AppProps {
  hostMode?: StudioHostMode;
}

function humanizeIdentifier(raw: string): string {
  return raw
    .split('_')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

const PLUGIN_CATALOG: Array<{
  id: keyof LunarPluginFlags;
  title: string;
  desc: string;
}> = [
  {
    id: 'leather',
    title: '@lunarstitch/plugin-leather',
    desc: 'Leather profiles (soft/medium/firm), Poly Haven surfaces, hole tools, saddle seams, PUNCH layer.',
  },
  {
    id: 'apparel',
    title: '@lunarstitch/plugin-apparel',
    desc: 'Curved garment slopers (bodice/skirt/sleeve), darts, notches, grainlines, seam allowance, woven/knit fabrics.',
  },
  {
    id: 'mesher',
    title: '@lunarstitch/plugin-mesher',
    desc: 'Standalone 2D Constrained Delaunay Triangulation (isotropic hex Steiner grid, physical dart V-slits, hinges, /mesher mount).',
  },
  {
    id: 'mannequin',
    title: '@lunarstitch/plugin-mannequin',
    desc: 'Parametric dressform mesh, ASTM size presets, anatomical landmarks, 3D wrap placement, strain/fit audits, /scene mount.',
  },
  {
    id: 'fabrication',
    title: '@lunarstitch/plugin-fabrication',
    desc: 'Layered SVG, R12 DXF, BOM, and per-material job bundle mounted at /out.',
  },
  {
    id: 'physics',
    title: '@lunarstitch/plugin-physics',
    desc: 'Unified SIGGRAPH AVBD thin-shell solver (Interactive 60fps + Pro deterministic equilibrium + Warp/C-IPC bridge, /physics mount).',
  },
  {
    id: 'projector',
    title: '@lunarstitch/plugin-projector',
    desc: 'Paperless 1:1 cutting-table projector: 4-point homography calibration, per-piece nesting, hide-aware scar markers & dual-screen sync (/projector mount).',
  },
  {
    id: 'patternEditor',
    title: '@lunarstitch/plugin-pattern-editor',
    desc: 'Dedicated 2D Point + Cubic Bézier + Dart drafting table, non-destructive geometric overrides, Walk-Seam length audit, /draft VFS mount.',
  },
  {
    id: 'embellishment',
    title: '@lunarstitch/plugin-embellishment',
    desc: 'Surface-anchored 3D ornaments, built-in LunarStitch badge & sculpted flowers, user .STL upload/export, 2D EMBELLISH registration marks, and AVBD weight coupling.',
  },
];

function defaultEmbellishmentStateForExample(projId: string): EmbellishmentState {
  const ex = STUDIO_EXAMPLES.find((e) => e.id === projId);
  if (!ex?.defaultOrnaments || ex.defaultOrnaments.length === 0) {
    return createEmptyEmbellishmentState();
  }
  return cloneEmbellishmentState({
    schemaVersion: 'lunarstitch.embellishments/1',
    placements: ex.defaultOrnaments,
    customAssets: {},
  });
}

function captureCompressedGuestThumbnail(rawDataUrl: string | null): Promise<string | undefined> {
  if (!rawDataUrl || typeof document === 'undefined') return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const targetW = Math.min(800, img.naturalWidth || 800);
        const scale = targetW / Math.max(1, img.naturalWidth || targetW);
        const targetH = Math.max(1, Math.round((img.naturalHeight || 500) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx2d = canvas.getContext('2d');
        if (!ctx2d) {
          resolve(undefined);
          return;
        }
        ctx2d.fillStyle = '#12161f';
        ctx2d.fillRect(0, 0, targetW, targetH);
        ctx2d.drawImage(img, 0, 0, targetW, targetH);
        const webp = canvas.toDataURL('image/webp', 0.84);
        resolve(webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', 0.84));
      } catch {
        resolve(undefined);
      }
    };
    img.onerror = () => resolve(undefined);
    img.src = rawDataUrl;
  });
}

function slugifyFilename(label: string): string {
  const cleaned = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'lunarstitch-project';
}

function makeUniqueGuestName(baseName: string, existing: GuestProjectSummary[]): string {
  const taken = new Set(existing.map((p) => p.name.trim().toLowerCase()));
  const trimmed = baseName.trim() || 'Untitled Project';
  if (!taken.has(trimmed.toLowerCase())) return trimmed;
  let n = 2;
  while (taken.has(`${trimmed} ${n}`.toLowerCase())) {
    n += 1;
  }
  return `${trimmed} ${n}`;
}

export function App({ hostMode: explicitHostMode }: AppProps = {}) {
  const [hostMode, setHostMode] = useState<StudioHostMode>(() =>
    detectStudioHostMode({ explicit: explicitHostMode }),
  );
  const [locale, setLocale] = useState<StudioLocale>(() => detectInitialLocale());
  const t = STUDIO_STRINGS[locale];
  const [localeMenuOpen, setLocaleMenuOpen] = useState(false);
  const localeMenuRef = useRef<HTMLDivElement | null>(null);
  const [homeMode, setHomeMode] = useState<HomeLauncherMode>(() =>
    loadHasCompletedOnboarding() ? 'projects' : 'onboarding',
  );
  const [homeOpen, setHomeOpen] = useState<boolean>(
    () =>
      detectStudioHostMode({ explicit: explicitHostMode }) === 'standalone' &&
      !loadHasCompletedOnboarding(),
  );
  const [resumePromptProjectId, setResumePromptProjectId] = useState<string | null>(null);
  const [assistantConfigured, setAssistantConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    if (!homeOpen || homeMode !== 'onboarding') return;
    let cancelled = false;
    void fetch('/api/assistant/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { configured?: boolean } | null) => {
        if (!cancelled && data && typeof data.configured === 'boolean') {
          setAssistantConfigured(data.configured);
        }
      })
      .catch(() => {
        if (!cancelled) setAssistantConfigured(false);
      });
    return () => {
      cancelled = true;
    };
  }, [homeOpen, homeMode]);

  const handleChangeLocale = useCallback((nextLocale: StudioLocale) => {
    setLocale(nextLocale);
    saveStudioLocale(nextLocale);
    setLocaleMenuOpen(false);
  }, []);

  const handleCompleteOnboarding = useCallback(() => {
    markOnboardingCompleted();
    setHomeMode('projects');
  }, []);
  const [layout, setLayout] = useState<WorkspaceLayoutState>(() => loadWorkspaceLayout());
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 768px)').matches : false,
  );
  const [mobileSheet, setMobileSheet] = useState<'none' | 'design' | 'ai'>('none');
  const [mobileAiExpanded, setMobileAiExpanded] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const mobileMoreRef = useRef<HTMLDivElement | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const infoMenuRef = useRef<HTMLDivElement | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyMenuRef = useRef<HTMLDivElement | null>(null);
  const historyRef = useRef<StudioHistory>(
    new StudioHistory({ maxEntries: 80, coalesceWindowMs: 1100 }),
  );
  const [historyRev, setHistoryRev] = useState(0);
  const [draftRev, setDraftRev] = useState(0);
  const [draftShow3D, setDraftShow3D] = useState(true);
  const [ornamentRev, setOrnamentRev] = useState(0);
  const [selectedOrnamentId, setSelectedOrnamentId] = useState<string | null>(null);
  const [selectedClosureName, setSelectedClosureName] = useState<string | null>(null);
  const [pinOrnamentTarget, setPinOrnamentTarget] = useState<OrnamentBrushTarget | null>(null);
  const draftBaselineRef = useRef<StudioSnapshot | null>(null);
  const draftSeqRef = useRef(0);
  const centerStageRef = useRef<HTMLElement | null>(null);
  const capture3DRef = useRef<(() => string | null) | null>(null);
  const lastCaptured3DThumbRef = useRef<string | undefined>(undefined);
  const thumbRefreshTimerRef = useRef<number | null>(null);
  const wasPhysicsActiveRef = useRef(false);

  const updateLayout = useCallback((patch: Partial<WorkspaceLayoutState>) => {
    setLayout((prev) => {
      const next = { ...prev, ...patch };
      saveWorkspaceLayout(next);
      return next;
    });
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 768px)');
    const sync = () => setIsMobileViewport(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (!mobileMoreOpen) return;
    const onDown = (ev: MouseEvent) => {
      if (mobileMoreRef.current && !mobileMoreRef.current.contains(ev.target as Node)) {
        setMobileMoreOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [mobileMoreOpen]);

  useEffect(() => {
    if (!localeMenuOpen) return;
    const onDown = (ev: MouseEvent) => {
      if (localeMenuRef.current && !localeMenuRef.current.contains(ev.target as Node)) {
        setLocaleMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [localeMenuOpen]);

  const executeDshToolRef = useRef<(command: DshStudioCommand) => Promise<unknown>>(async () => ({
    ok: false,
    error: 'Studio runtime is still initializing.',
  }));
  const studioHostStateRef = useRef<() => Record<string, unknown>>(() => ({}));

  useEffect(() => {
    if (explicitHostMode) {
      setHostMode(explicitHostMode);
      if (explicitHostMode === 'dsh-plugin') {
        setHomeOpen(false);
        setResumePromptProjectId(null);
      }
    }
    return subscribeDshHostBridge({
      onHostDetected: () => {
        if (!explicitHostMode) {
          setHostMode('dsh-plugin');
          setHomeOpen(false);
          setResumePromptProjectId(null);
        }
      },
      onCommand: (cmd) => executeDshToolRef.current(cmd),
      getState: () => studioHostStateRef.current(),
    });
  }, [explicitHostMode]);

  useEffect(() => {
    if (!exportMenuOpen && !infoOpen && !historyOpen && !pinOrnamentTarget) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (exportMenuOpen && exportMenuRef.current && !exportMenuRef.current.contains(target)) {
        setExportMenuOpen(false);
      }
      if (infoOpen && infoMenuRef.current && !infoMenuRef.current.contains(target)) {
        setInfoOpen(false);
      }
      if (historyOpen && historyMenuRef.current && !historyMenuRef.current.contains(target)) {
        setHistoryOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExportMenuOpen(false);
        setInfoOpen(false);
        setHistoryOpen(false);
        setPinOrnamentTarget(null);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [exportMenuOpen, infoOpen, historyOpen, pinOrnamentTarget]);

  const [exampleId, setExampleId] = useState(STUDIO_EXAMPLES[0].id);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('materials');
  const [calmTab, setCalmTab] = useState<CalmSidebarTab>('material');
  const [materialCategory, setMaterialCategory] = useState<'apparel' | 'leather'>('apparel');
  const [materialScope, setMaterialScope] = useState<'panel' | 'shared'>('shared');
  const [keepMaterialColor, setKeepMaterialColor] = useState(false);
  const [armDisplayMode, setArmDisplayMode] = useState<MannequinArmMode>('off');
  const armDisplayModeRef = useRef<MannequinArmMode>(armDisplayMode);
  armDisplayModeRef.current = armDisplayMode;
  const [legDisplayMode, setLegDisplayMode] = useState<MannequinLegMode>('off');
  const legDisplayModeRef = useRef<MannequinLegMode>(legDisplayMode);
  legDisplayModeRef.current = legDisplayMode;
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [selectedVfsPath, setSelectedVfsPath] = useState('/src/project.lunar');
  const selectedVfsPathRef = useRef(selectedVfsPath);
  selectedVfsPathRef.current = selectedVfsPath;
  const [selectedPanel, setSelectedPanel] = useState<string | null>(null);
  const [activeDesignMaterial, setActiveDesignMaterial] = useState<string | null>(null);
  const [hoveredSurface, setHoveredSurface] = useState<LinkedSurfacePoint | null>(null);
  const [hoveredSidebarPanel, setHoveredSidebarPanel] = useState<string | null>(null);

  const [vfsFiles, setVfsFiles] = useState<VfsStat[]>([]);
  const [viewerContent, setViewerContent] = useState('');
  const [viewerReadOnly, setViewerReadOnly] = useState(false);
  const [compileResult, setCompileResult] = useState<CompileResult | null>(null);
  const [svgText, setSvgText] = useState('');
  const svgTextRef = useRef(svgText);
  svgTextRef.current = svgText;
  const [capabilities, setCapabilities] = useState<LunarCapabilitiesSnapshot | null>(null);
  const [pluginState, setPluginState] = useState<Record<keyof LunarPluginFlags, boolean>>({
    leather: true,
    apparel: true,
    mesher: true,
    mannequin: true,
    fabrication: true,
    physics: true,
    patternEditor: true,
    embellishment: true,
    projector: true,
  });
  const [projectorCalibration, setProjectorCalibration] = useState<ProjectorCalibration>(() => {
    try {
      const cached = window.localStorage.getItem(PROJECTOR_CALIBRATION_STORAGE_KEY);
      if (cached) return parseProjectorCalibration(cached);
    } catch {
      // Ignore storage access errors
    }
    return createDefaultCalibration();
  });
  const projectorCalibrationRef = useRef(projectorCalibration);
  projectorCalibrationRef.current = projectorCalibration;
  const [projectorNest, setProjectorNest] = useState<ProjectorNestState>(() =>
    createDefaultNestState(),
  );
  const projectorNestRef = useRef(projectorNest);
  projectorNestRef.current = projectorNest;
  const [projectorRev, setProjectorRev] = useState(0);
  const [projectorPopoutInfo, setProjectorPopoutInfo] = useState<ProjectorExternalWindowsInfo>({
    outputConnected: false,
    outputViewport: null,
    calibrateConnected: false,
  });
  const projectorPopoutInfoRef = useRef(projectorPopoutInfo);
  projectorPopoutInfoRef.current = projectorPopoutInfo;
  const projectorChannelRef = useRef<BroadcastChannel | null>(null);
  const projectorOutputWinRef = useRef<Window | null>(null);
  const projectorCalibrateWinRef = useRef<Window | null>(null);
  const projectorLastOutputPongRef = useRef<number>(0);
  const projectorLastCalibratePongRef = useRef<number>(0);
  const [mesherRev, setMesherRev] = useState(0);
  const [sceneRev, setSceneRev] = useState(0);
  const [solverMode, setSolverMode] = useState<SolverMode>('interactive');
  const [simRunning, setSimRunning] = useState(false);
  const [proSolving, setProSolving] = useState(false);
  const [proRunNonce, setProRunNonce] = useState(0);
  const proWorkerReadySigRef = useRef<string>('');
  const proWarmStartRef = useRef<boolean>(false);
  const pendingProClosuresRef = useRef<
    Array<{
      name: string;
      engaged: boolean;
      activeOffsetMm?: number;
      stackThicknessMm?: number;
      adjustRangeMm?: number;
    }>
  >([]);
  const pendingMeshResumeRef = useRef<'interactive' | 'pro' | null>(null);
  const [proProgress, setProProgress] = useState<{
    frame: number;
    maxFrames: number;
    percent: number;
    phase: string;
    maxVelocityMs: number;
    seamMeanMm: number;
    kineticEnergyJ: number;
  } | null>(null);
  const [grabMode, setGrabMode] = useState(false);
  const [physicsSnapshot, setPhysicsSnapshot] = useState<PhysicsFrameSnapshot | null>(null);

  // Guarded Overlay & Cybernetic Feedback Loop state
  const [proposals, setProposals] = useState<GuardedProposal[]>([]);
  const [searchText, setSearchText] = useState('param bust_ease = 48mm;');
  const [replaceText, setReplaceText] = useState('param bust_ease = 68mm;');
  const [proposalError, setProposalError] = useState<string | null>(null);
  const [cyberBusy, setCyberBusy] = useState<string | null>(null);
  const [fitDiagnosis, setFitDiagnosis] = useState<CyberneticFitDiagnosis | null>(null);
  const [gradeReport, setGradeReport] = useState<GradeAuditReport | null>(null);
  const [renderedViews, setRenderedViews] = useState<MultiViewRenderBundle | null>(null);
  const [activeSourceText, setActiveSourceText] = useState(STUDIO_EXAMPLES[0].source);
  const activeSourceTextRef = useRef(activeSourceText);
  activeSourceTextRef.current = activeSourceText;
  const [sliderDrafts, setSliderDrafts] = useState<Record<string, number>>({});
  // OPFS persistent Guest workspace + External Pro Bridge + Worker telemetry state
  const [opfsBackend, setOpfsBackend] = useState<PersistentBackendKind | null>(null);
  const [guestIndex, setGuestIndex] = useState<GuestWorkspaceIndex>(() =>
    createEmptyGuestWorkspaceIndex(true),
  );
  const guestIndexRef = useRef(guestIndex);
  guestIndexRef.current = guestIndex;
  const [activeGuestProjectId, setActiveGuestProjectId] = useState<string | null>(null);
  const activeGuestProjectIdRef = useRef<string | null>(null);
  activeGuestProjectIdRef.current = activeGuestProjectId;
  const [templateModified, setTemplateModified] = useState(false);
  const [expiredNoticeCount, setExpiredNoticeCount] = useState(0);
  const skipNextDefaultArmResetRef = useRef(false);
  const guestPersistEpochRef = useRef(0);
  const guestPersistQueueRef = useRef<Promise<void>>(Promise.resolve());
  const opfsMountRef = useRef<BrowserOpfsMount | null>(null);
  const workerClientRef = useRef<AvbdWorkerClient | null>(null);
  const [workerOffThread, setWorkerOffThread] = useState(false);
  const [proBridgeUrl, setProBridgeUrl] = useState('http://127.0.0.1:8765/solve');
  const [proBridgeBusy, setProBridgeBusy] = useState(false);
  const [proBridgeResult, setProBridgeResult] = useState<ProBridgeResultPayload | null>(null);
  const [proBridgeError, setProBridgeError] = useState<string | null>(null);
  const dxfInputRef = useRef<HTMLInputElement | null>(null);
  const projectBundleInputRef = useRef<HTMLInputElement | null>(null);
  const arrangementInputRef = useRef<HTMLInputElement | null>(null);

  const runtime = useMemo(
    () =>
      createLunarRuntime({
        initialFiles: { '/src/project.lunar': STUDIO_EXAMPLES[0].source },
        autoCompile: false,
      }),
    [],
  );
  const proposalManager = useMemo(() => new GuardedProposalManager(runtime.ctx), [runtime]);

  const refreshAll = useCallback(
    async (pathToInspect?: string) => {
      await runtime.ready;
      proposalManager.ensureCyberneticMount();
      const targetPath = pathToInspect ?? selectedVfsPathRef.current;
      const compiled = await runtime.lunar.compileFromVfs('/src/project.lunar');
      setCompileResult(compiled);
      setCapabilities(runtime.lunar.listCapabilities());
      setVfsFiles(await runtime.vfs.walk('/'));

      if (await runtime.vfs.exists('/out/project.svg')) {
        setSvgText(await runtime.vfs.readText('/out/project.svg'));
      } else {
        setSvgText('');
      }

      const readablePath = (await runtime.vfs.exists(targetPath))
        ? targetPath
        : '/src/project.lunar';
      setSelectedVfsPath(readablePath);
      setViewerReadOnly(runtime.vfs.isReadOnlyPath(readablePath));
      const readContent = await runtime.vfs.readText(readablePath);
      setViewerContent(readContent);
      if (await runtime.vfs.exists('/src/project.lunar')) {
        setActiveSourceText(await runtime.vfs.readText('/src/project.lunar'));
        setSliderDrafts({});
      }
      setProposals(proposalManager.list());
    },
    [runtime, proposalManager],
  );

  useEffect(() => {
    const client = new AvbdWorkerClient({ preferWorker: true });
    workerClientRef.current = client;
    setWorkerOffThread(client.isOffThread());
    return () => {
      client.dispose();
      workerClientRef.current = null;
    };
  }, []);

  useEffect(() => {
    let disposed = false;
    void (async () => {
      await runtime.ready;
      const opfs = await createBrowserOpfsMount({ namespace: 'lunarstitch-studio-v2' });
      if (disposed) return;
      opfsMountRef.current = opfs;
      runtime.vfs.mount('/workspace', opfs);
      setOpfsBackend(opfs.getBackendKind());

      // Load and prune Guest local workspace (120h inactivity auto-clean for unpinned items).
      // Official Starter Examples always load fresh from canonical source so repo updates
      // are never shadowed by stale browser cache.
      try {
        const { index, expiredIds } = await loadAndPruneGuestWorkspace(runtime.vfs);
        if (!disposed) {
          guestIndexRef.current = index;
          setGuestIndex(index);
          if (expiredIds.length > 0) {
            setExpiredNoticeCount(expiredIds.length);
          }
          // Returning standalone users with saved Guest work get a calm, non-blocking resume prompt
          if (
            detectStudioHostMode({ explicit: explicitHostMode }) === 'standalone' &&
            loadHasCompletedOnboarding() &&
            index.projects.length > 0
          ) {
            const lastId = loadLastGuestProjectId();
            const preferred =
              (lastId && index.projects.find((p) => p.id === lastId)) || index.projects[0];
            if (preferred) {
              setResumePromptProjectId(preferred.id);
            }
          }
        }
      } catch {
        // Fallback silently to empty Guest index
      }

      runtime.patternEditor?.clearAllOverrides();
      setDraftRev((r) => r + 1);
      // Restore shared physical projector calibration from Browser OPFS (reused across all projects)
      try {
        if (await runtime.vfs.exists(PROJECTOR_CALIBRATION_VFS_PATH)) {
          const loadedCal = parseProjectorCalibration(
            await runtime.vfs.readText(PROJECTOR_CALIBRATION_VFS_PATH),
          );
          if (!disposed) {
            runtime.projector?.setCalibration(loadedCal);
            setProjectorCalibration(loadedCal);
            try {
              window.localStorage.setItem(
                PROJECTOR_CALIBRATION_STORAGE_KEY,
                JSON.stringify(loadedCal),
              );
            } catch {
              // Ignore storage quota errors
            }
          }
        } else {
          // Ensure Cordis service matches any localStorage cached calibration
          runtime.projector?.setCalibration(projectorCalibrationRef.current);
        }
      } catch {
        // Ignore malformed calibration JSON
      }
      const defaultEmb0 = defaultEmbellishmentStateForExample(STUDIO_EXAMPLES[0].id);
      runtime.embellishment?.setState(defaultEmb0);
      setOrnamentRev((r) => r + 1);
      setTemplateModified(false);
      await runtime.vfs.writeText('/src/project.lunar', STUDIO_EXAMPLES[0].source);
      await refreshAll('/src/project.lunar');
    })();
    return () => {
      disposed = true;
    };
  }, [runtime, refreshAll]);

  const captureLatest3DThumbnail = useCallback(async (): Promise<string | undefined> => {
    const raw = capture3DRef.current?.() ?? null;
    if (raw) {
      const compressed = await captureCompressedGuestThumbnail(raw);
      if (compressed) {
        lastCaptured3DThumbRef.current = compressed;
        return compressed;
      }
    }
    return lastCaptured3DThumbRef.current;
  }, []);

  const captureLatest2DThumbnail = useCallback(async (): Promise<string | undefined> => {
    try {
      let rawSvg = svgTextRef.current;
      if (await runtime.vfs.exists('/out/project.svg')) {
        rawSvg = await runtime.vfs.readText('/out/project.svg');
      }
      return encodeSvgPreviewDataUrl(rawSvg);
    } catch {
      return encodeSvgPreviewDataUrl(svgTextRef.current);
    }
  }, [runtime]);

  const refreshActiveGuestThumbnail = useCallback(async () => {
    const guestId = activeGuestProjectIdRef.current;
    if (!guestId || !opfsMountRef.current) return;
    const myEpoch = guestPersistEpochRef.current;
    const [thumb3d, thumb2d] = await Promise.all([
      captureLatest3DThumbnail(),
      captureLatest2DThumbnail(),
    ]);
    if (!thumb3d && !thumb2d) return;
    if (guestPersistEpochRef.current !== myEpoch || activeGuestProjectIdRef.current !== guestId) {
      return;
    }
    const task = guestPersistQueueRef.current.then(async () => {
      if (guestPersistEpochRef.current !== myEpoch || activeGuestProjectIdRef.current !== guestId) {
        return;
      }
      const existing = guestIndexRef.current.projects.find((p) => p.id === guestId);
      if (!existing) return;
      const nextThumb3d = thumb3d ?? existing.thumbnailDataUrl;
      const nextThumb2d = thumb2d ?? existing.thumbnail2dDataUrl;
      const nextIndex: GuestWorkspaceIndex = {
        ...guestIndexRef.current,
        projects: guestIndexRef.current.projects.map((p) =>
          p.id === guestId
            ? { ...p, thumbnailDataUrl: nextThumb3d, thumbnail2dDataUrl: nextThumb2d }
            : p,
        ),
      };
      guestIndexRef.current = nextIndex;
      setGuestIndex(nextIndex);
      try {
        await saveGuestWorkspaceIndex(runtime.vfs, nextIndex);
        const payload = await readGuestProjectPayload(runtime.vfs, guestId);
        if (
          payload &&
          guestPersistEpochRef.current === myEpoch &&
          activeGuestProjectIdRef.current === guestId
        ) {
          await writeGuestProjectPayload(runtime.vfs, {
            ...payload,
            thumbnailDataUrl: nextThumb3d,
            thumbnail2dDataUrl: nextThumb2d,
          });
        }
      } catch {
        // Ignore transient thumbnail refresh errors
      }
    });
    guestPersistQueueRef.current = task.catch(() => {});
    await task;
  }, [runtime, captureLatest3DThumbnail, captureLatest2DThumbnail]);

  const scheduleGuestThumbnailRefresh = useCallback(
    (delayMs = 420) => {
      if (typeof window === 'undefined') return;
      const expectedGuestId = activeGuestProjectIdRef.current;
      if (!expectedGuestId) return;
      if (thumbRefreshTimerRef.current !== null) {
        window.clearTimeout(thumbRefreshTimerRef.current);
      }
      thumbRefreshTimerRef.current = window.setTimeout(() => {
        thumbRefreshTimerRef.current = null;
        if (activeGuestProjectIdRef.current !== expectedGuestId) return;
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            if (activeGuestProjectIdRef.current === expectedGuestId) {
              void refreshActiveGuestThumbnail();
            }
          });
        });
      }, delayMs);
    },
    [refreshActiveGuestThumbnail],
  );

  useEffect(() => {
    return () => {
      if (thumbRefreshTimerRef.current !== null) {
        window.clearTimeout(thumbRefreshTimerRef.current);
        thumbRefreshTimerRef.current = null;
      }
    };
  }, []);

  const persistActiveGuestState = useCallback(
    async (overrides?: {
      source?: string;
      patternDraftOverrides?: PatternDraftOverrides;
      embellishments?: EmbellishmentState;
      projectorNest?: ProjectorNestState;
      mannequinPreset?: string | null;
      mannequinMeasurements?: Partial<MannequinMeasurementsMm>;
      armDisplayMode?: MannequinArmMode;
      legDisplayMode?: MannequinLegMode;
    }) => {
      const guestId = activeGuestProjectIdRef.current;
      if (!guestId) {
        // Official Starter Examples are read-only templates: edits stay in memory until saved as a Guest copy.
        setTemplateModified(true);
        setResumePromptProjectId(null);
        return;
      }
      if (!opfsMountRef.current) return;
      if (thumbRefreshTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(thumbRefreshTimerRef.current);
        thumbRefreshTimerRef.current = null;
      }
      const myEpoch = ++guestPersistEpochRef.current;
      const existingAtStart = guestIndexRef.current.projects.find((p) => p.id === guestId);
      if (!existingAtStart) return;

      const rawMeas =
        overrides?.mannequinMeasurements ??
        (runtime.mannequin?.getMeasurementOverrides() ?? {});
      const cleanMeas: Record<string, number> = {};
      for (const [k, v] of Object.entries(rawMeas)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          cleanMeas[k] = v;
        }
      }
      const capturedSource = overrides?.source ?? activeSourceTextRef.current;
      const capturedPreset =
        overrides && 'mannequinPreset' in overrides
          ? (overrides.mannequinPreset ?? null)
          : (runtime.mannequin?.getPresetOverride() ?? null);
      const capturedArmMode = overrides?.armDisplayMode ?? armDisplayModeRef.current;
      const capturedLegMode = overrides?.legDisplayMode ?? legDisplayModeRef.current;
      const capturedDraftOverrides = structuredClone(
        overrides?.patternDraftOverrides ??
          (runtime.patternEditor?.getOverrides() ?? createEmptyDraftOverrides()),
      );
      const capturedEmbellishments = structuredClone(
        overrides?.embellishments ??
          (runtime.embellishment?.getState() ?? createEmptyEmbellishmentState()),
      );
      const capturedProjectorNest = structuredClone(
        overrides?.projectorNest ?? projectorNestRef.current,
      );

      const [freshThumb, freshThumb2d] = await Promise.all([
        captureLatest3DThumbnail(),
        captureLatest2DThumbnail(),
      ]);
      // Drop stale async saves immediately if a newer mutation or Undo/Redo already superseded us!
      if (guestPersistEpochRef.current !== myEpoch || activeGuestProjectIdRef.current !== guestId) {
        return;
      }

      const writeTask = guestPersistQueueRef.current.then(async () => {
        if (guestPersistEpochRef.current !== myEpoch || activeGuestProjectIdRef.current !== guestId) {
          return;
        }
        const existing = guestIndexRef.current.projects.find((p) => p.id === guestId);
        if (!existing) return;
        const nextThumb = freshThumb ?? existing.thumbnailDataUrl;
        const nextThumb2d = freshThumb2d ?? existing.thumbnail2dDataUrl;

        const payload: GuestProjectPayload = {
          schemaVersion: GUEST_PROJECT_SCHEMA,
          id: existing.id,
          name: existing.name,
          domain: existing.domain,
          sourceTemplateId: existing.sourceTemplateId,
          sourceTemplateHash: existing.sourceTemplateHash,
          source: capturedSource,
          mannequinPreset: capturedPreset,
          mannequinMeasurements: cleanMeas,
          armDisplayMode: capturedArmMode,
          legDisplayMode: capturedLegMode,
          patternDraftOverrides: capturedDraftOverrides,
          embellishments: capturedEmbellishments,
          projectorNest: capturedProjectorNest,
          thumbnailDataUrl: nextThumb,
          thumbnail2dDataUrl: nextThumb2d,
        };

        try {
          await writeGuestProjectPayload(runtime.vfs, payload);
          if (await runtime.vfs.exists('/cybernetic/decision-trace.json')) {
            const traceJson = await runtime.vfs.readText('/cybernetic/decision-trace.json');
            await runtime.vfs.writeText(`/workspace/traces/${existing.id}-trace.json`, traceJson);
          }
          if (guestPersistEpochRef.current !== myEpoch || activeGuestProjectIdRef.current !== guestId) {
            return;
          }
          const now = Date.now();
          const nextProjects = guestIndexRef.current.projects
            .map((p) =>
              p.id === existing.id
                ? {
                    ...p,
                    updatedAt: now,
                    lastOpenedAt: now,
                    thumbnailDataUrl: nextThumb,
                    thumbnail2dDataUrl: nextThumb2d,
                  }
                : p,
            )
            .sort((a, b) => b.updatedAt - a.updatedAt);
          const nextIndex: GuestWorkspaceIndex = {
            ...guestIndexRef.current,
            projects: nextProjects,
          };
          guestIndexRef.current = nextIndex;
          setGuestIndex(nextIndex);
          await saveGuestWorkspaceIndex(runtime.vfs, nextIndex);
          // Re-capture cleanly once Three.js finishes uploading & rendering the updated meshes
          scheduleGuestThumbnailRefresh(420);
        } catch {
          // Ignore transient storage errors
        }
      });
      guestPersistQueueRef.current = writeTask.catch(() => {});
      await writeTask;
    },
    [runtime, captureLatest3DThumbnail, captureLatest2DThumbnail, scheduleGuestThumbnailRefresh],
  );

  const persistActiveProjectToOpfs = useCallback(
    async (_projId: string, sourceText: string) => {
      await persistActiveGuestState({ source: sourceText });
    },
    [persistActiveGuestState],
  );

  const persistDraftOverridesToOpfs = useCallback(
    async (_projId: string, overrides: PatternDraftOverrides) => {
      await persistActiveGuestState({ patternDraftOverrides: overrides });
    },
    [persistActiveGuestState],
  );

  const persistEmbellishmentsToOpfs = useCallback(
    async (_projId: string, embState: EmbellishmentState) => {
      await persistActiveGuestState({ embellishments: embState });
    },
    [persistActiveGuestState],
  );

  const stopAndResetPhysics = useCallback(() => {
    workerClientRef.current?.cancelPro();
    proWorkerReadySigRef.current = '';
    proWarmStartRef.current = false;
    pendingProClosuresRef.current = [];
    setSimRunning(false);
    setProSolving(false);
    setProProgress(null);
    setGrabMode(false);
    runtime.physics?.reset();
    setPhysicsSnapshot(null);
  }, [runtime]);

  const captureSnapshot = useCallback(
    (override?: Partial<StudioSnapshot>): StudioSnapshot => ({
      source: override?.source ?? activeSourceTextRef.current,
      mannequinPreset:
        override && 'mannequinPreset' in override
          ? (override.mannequinPreset ?? null)
          : (runtime.mannequin?.getPresetOverride() ?? null),
      mannequinMeasurements:
        override?.mannequinMeasurements ??
        (runtime.mannequin?.getMeasurementOverrides() ?? {}),
      armDisplayMode: override?.armDisplayMode ?? armDisplayModeRef.current,
      legDisplayMode: override?.legDisplayMode ?? legDisplayModeRef.current,
      patternDraftOverrides:
        override?.patternDraftOverrides ??
        (runtime.patternEditor?.getOverrides() ?? createEmptyDraftOverrides()),
      embellishments:
        override?.embellishments ??
        (runtime.embellishment?.getState() ?? createEmptyEmbellishmentState()),
      projectorNest:
        override?.projectorNest ?? structuredClone(projectorNestRef.current),
    }),
    [runtime],
  );

  const recordHistory = useCallback(
    (
      before: StudioSnapshot,
      after: StudioSnapshot,
      label: string,
      origin: HistoryOrigin = 'user',
      coalesceKey?: string,
    ) => {
      if (historyRef.current.push(before, after, label, origin, coalesceKey)) {
        setHistoryRev((r) => r + 1);
      }
    },
    [],
  );

  const restoreSnapshot = useCallback(
    async (snap: StudioSnapshot) => {
      await runtime.ready;
      stopAndResetPhysics();
      draftBaselineRef.current = null;
      const nextDraft = snap.patternDraftOverrides ?? createEmptyDraftOverrides();
      const nextEmb = snap.embellishments ?? createEmptyEmbellishmentState();
      const nextLeg = snap.legDisplayMode ?? 'off';
      const clonedNest = snap.projectorNest ? structuredClone(snap.projectorNest) : undefined;
      let persistPromise: Promise<void> = Promise.resolve();

      // Linearize VFS write, live state restoration, and Guest persistence epoch stamping
      // atomically inside `runExclusiveCommit` so concurrent Undo + Material/Apply edits can
      // NEVER assign an older Undo snapshot a newer OPFS persistence epoch!
      await runtime.vfs.runExclusiveCommit(async () => {
        await runtime.vfs.writeText('/src/project.lunar', snap.source);
        await runtime.lunar.compileFromVfs('/src/project.lunar');
        setActiveSourceText(snap.source);
        activeSourceTextRef.current = snap.source;
        runtime.mannequin?.setPresetOverride(snap.mannequinPreset);
        runtime.mannequin?.resetMeasurementOverrides();
        if (Object.keys(snap.mannequinMeasurements).length > 0) {
          runtime.mannequin?.setMeasurementOverrides(snap.mannequinMeasurements);
        }
        runtime.patternEditor?.setOverrides(nextDraft);
        setDraftRev((r) => r + 1);
        runtime.embellishment?.setState(nextEmb);
        setOrnamentRev((r) => r + 1);
        setSelectedOrnamentId((cur) =>
          cur && nextEmb.placements.some((p) => p.id === cur) ? cur : null,
        );
        setArmDisplayMode(snap.armDisplayMode);
        armDisplayModeRef.current = snap.armDisplayMode;
        setLegDisplayMode(nextLeg);
        legDisplayModeRef.current = nextLeg;
        if (clonedNest) {
          setProjectorNest(clonedNest);
          projectorNestRef.current = clonedNest;
          runtime.projector?.setNestState(clonedNest);
          setProjectorRev((r) => r + 1);
        }
        // Stamp guestPersistEpochRef synchronously INSIDE the VFS lock before releasing!
        persistPromise = persistActiveGuestState({
          source: snap.source,
          mannequinPreset: snap.mannequinPreset,
          mannequinMeasurements: snap.mannequinMeasurements,
          armDisplayMode: snap.armDisplayMode,
          legDisplayMode: nextLeg,
          patternDraftOverrides: nextDraft,
          embellishments: nextEmb,
          ...(clonedNest ? { projectorNest: clonedNest } : {}),
        });
      });

      setSceneRev((r) => r + 1);
      await persistPromise;
      await refreshAll('/src/project.lunar');
      setHistoryRev((r) => r + 1);
    },
    [
      runtime,
      stopAndResetPhysics,
      persistActiveGuestState,
      refreshAll,
    ],
  );

  const handleUndo = useCallback(async () => {
    if (proSolving) return;
    const res = historyRef.current.undo();
    if (!res) return;
    await restoreSnapshot(res.snapshot);
  }, [proSolving, restoreSnapshot]);

  const handleRedo = useCallback(async () => {
    if (proSolving) return;
    const res = historyRef.current.redo();
    if (!res) return;
    await restoreSnapshot(res.snapshot);
  }, [proSolving, restoreSnapshot]);

  const handleJumpToHistory = useCallback(
    async (targetCursor: number) => {
      if (proSolving) return;
      const snap = historyRef.current.jumpTo(targetCursor);
      if (!snap) return;
      setHistoryOpen(false);
      await restoreSnapshot(snap);
    },
    [proSolving, restoreSnapshot],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          target.isContentEditable ||
          (tag === 'INPUT' &&
            (target as HTMLInputElement).type !== 'range' &&
            (target as HTMLInputElement).type !== 'checkbox' &&
            (target as HTMLInputElement).type !== 'button')
        ) {
          return;
        }
      }
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        if (historyRef.current.canUndo()) {
          e.preventDefault();
          void handleUndo();
        }
      } else if ((key === 'z' && e.shiftKey) || (key === 'y' && !e.shiftKey)) {
        if (historyRef.current.canRedo()) {
          e.preventDefault();
          void handleRedo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo]);

  const handleChangeArmDisplayMode = useCallback(
    (nextMode: MannequinArmMode) => {
      if (nextMode === armDisplayModeRef.current) return;
      const before = captureSnapshot();
      setArmDisplayMode(nextMode);
      const after = captureSnapshot({ armDisplayMode: nextMode });
      const modeLabel =
        nextMode === 'off' ? 'No Arms' : nextMode === 'half' ? 'Half Arms' : 'Full Arms';
      recordHistory(before, after, `Arms → ${modeLabel}`, 'user');
      void persistActiveGuestState({ armDisplayMode: nextMode });
    },
    [captureSnapshot, recordHistory, persistActiveGuestState],
  );

  const handleChangeLegDisplayMode = useCallback(
    (nextMode: MannequinLegMode) => {
      const normalized: MannequinLegMode = nextMode === 'off' ? 'off' : 'half';
      if (normalized === legDisplayModeRef.current) return;
      const before = captureSnapshot();
      setLegDisplayMode(normalized);
      const after = captureSnapshot({ legDisplayMode: normalized });
      const modeLabel = normalized === 'off' ? 'No Legs' : 'Couture Legs';
      recordHistory(before, after, `Legs → ${modeLabel}`, 'user');
      void persistActiveGuestState({ legDisplayMode: normalized });
    },
    [captureSnapshot, recordHistory, persistActiveGuestState],
  );

  const handleUpdateDraftOverrides = useCallback(
    async (
      nextOverrides: PatternDraftOverrides,
      options: { commit: boolean; label: string },
    ) => {
      if (!runtime.patternEditor) return;
      if (!draftBaselineRef.current) {
        draftBaselineRef.current = captureSnapshot();
      }
      const baseline = draftBaselineRef.current;
      const seq = ++draftSeqRef.current;

      runtime.patternEditor.setOverrides(nextOverrides);
      setDraftRev((r) => r + 1);

      await runtime.ready;
      if (seq !== draftSeqRef.current && !options.commit) return;

      stopAndResetPhysics();
      const compiled = await runtime.lunar.compileFromVfs('/src/project.lunar');
      if (seq !== draftSeqRef.current && !options.commit) return;

      setCompileResult(compiled);
      setSceneRev((r) => r + 1);
      if (await runtime.vfs.exists('/out/project.svg')) {
        setSvgText(await runtime.vfs.readText('/out/project.svg'));
      }

      if (options.commit) {
        draftBaselineRef.current = null;
        await persistDraftOverridesToOpfs(exampleId, nextOverrides);
        setVfsFiles(await runtime.vfs.walk('/'));
        if (await runtime.vfs.exists(selectedVfsPathRef.current)) {
          setViewerContent(await runtime.vfs.readText(selectedVfsPathRef.current));
        }
        const after = captureSnapshot({ patternDraftOverrides: nextOverrides });
        recordHistory(baseline, after, options.label, 'user');
      }
    },
    [
      runtime,
      captureSnapshot,
      stopAndResetPhysics,
      persistDraftOverridesToOpfs,
      exampleId,
      recordHistory,
    ],
  );

  const handleResetDraftPanel = useCallback(
    async (panelName: string) => {
      if (!runtime.patternEditor?.hasOverrides(panelName)) return;
      const before = captureSnapshot();
      runtime.patternEditor.clearPanelOverride(panelName);
      await persistDraftOverridesToOpfs(exampleId, runtime.patternEditor.getOverrides());
      setDraftRev((r) => r + 1);
      stopAndResetPhysics();
      await refreshAll('/src/project.lunar');
      setSceneRev((r) => r + 1);
      recordHistory(
        before,
        captureSnapshot(),
        `Reset Draft: ${humanizeIdentifier(panelName)}`,
        'user',
      );
    },
    [
      runtime,
      captureSnapshot,
      persistDraftOverridesToOpfs,
      exampleId,
      stopAndResetPhysics,
      refreshAll,
      recordHistory,
    ],
  );

  // 60fps interactive AVBD animation loop OR off-main-thread Web Worker Pro equilibrium solve
  useEffect(() => {
    if (!simRunning && !proSolving) return;
    let rafId = 0;
    let timerId = 0;
    let cancelled = false;

    if (proSolving) {
      const isWarmStart = proWarmStartRef.current;
      const maxProFrames = isWarmStart ? 150 : 240;
      let peakPercent = 2;
      const client = workerClientRef.current;
      const svc = runtime.physics;
      const initBundle = svc?.getWorkerInitBundle() ?? null;

      if (client && client.isOffThread() && svc && initBundle) {
        const bundleSig =
          `${initBundle.solverIr.totalVertices}:${initBundle.solverIr.totalTriangles}:` +
          `${initBundle.solverIr.totalSeamZippers}:${initBundle.solverIr.arrangementMode}:` +
          `${initBundle.pointMasses.length}`;
        const canReuseWorker = isWarmStart && proWorkerReadySigRef.current === bundleSig;
        const prevSnapBeforeWarm = isWarmStart ? svc.getLastSnapshot() : null;
        const targetClosures =
          pendingProClosuresRef.current.length > 0
            ? pendingProClosuresRef.current
            : (svc.getLastSnapshot()?.closureStates ?? []);

        void (async () => {
          try {
            if (!canReuseWorker) {
              await client.init(
                initBundle.solverIr,
                initBundle.mannequins,
                initBundle.supportForms,
                { mode: 'pro', pointMasses: initBundle.pointMasses },
              );
              if (isWarmStart && prevSnapBeforeWarm) {
                await client.hydrate(
                  prevSnapBeforeWarm.panelMeshes,
                  Math.max(1.0, prevSnapBeforeWarm.simTimeSeconds),
                );
              }
              proWorkerReadySigRef.current = bundleSig;
            }
            // Synchronize BOTH individual engaged state AND length/shank offsets into the Pro worker!
            for (const st of targetClosures) {
              await client.setClosureEngaged(st.name, st.engaged);
              if ((st.adjustRangeMm ?? 0) > 1e-3 || st.stackThicknessMm !== undefined) {
                await client.setClosureAdjustment(
                  st.name,
                  st.activeOffsetMm ?? 0,
                  st.stackThicknessMm,
                );
              }
            }
            if (cancelled) return;
            const res = await client.solvePro(
              {
                maxFrames: maxProFrames,
                maxVelocityMs: 0.025,
                kineticEnergyJ: 8e-5,
                progressEvery: isWarmStart ? 4 : 6,
                warmStart: isWarmStart,
              },
              (upd) => {
                if (cancelled) return;
                const snap = svc.ingestWorkerFrame(upd.frame, {
                  mode: 'pro',
                  computeCollisionAudit: false,
                  workerOffThread: true,
                });
                if (!snap) return;
                setPhysicsSnapshot(snap);
                let rawPct: number;
                let phase: string;
                if (!isWarmStart && snap.stitchProgress < 0.99) {
                  phase = 'Worker: Stitching darts & seams…';
                  rawPct = 3 + snap.stitchProgress * 42;
                } else {
                  phase = isWarmStart
                    ? 'Worker: Re-settling clasp equilibrium…'
                    : 'Worker: Converging quasi-static equilibrium…';
                  const frameFrac = Math.min(1, upd.frameIndex / maxProFrames);
                  const vClamped = Math.max(0.02, Math.min(0.6, snap.maxVelocityMs));
                  const velFrac =
                    (Math.log(0.6) - Math.log(vClamped)) / (Math.log(0.6) - Math.log(0.02));
                  rawPct = isWarmStart
                    ? 12 + 87 * Math.max(frameFrac, Math.max(0, Math.min(1, velFrac)))
                    : 45 + 54 * Math.max(frameFrac, Math.max(0, Math.min(1, velFrac)));
                }
                peakPercent = Math.min(99, Math.max(peakPercent, Math.round(rawPct)));
                setProProgress({
                  frame: upd.frameIndex,
                  maxFrames: maxProFrames,
                  percent: peakPercent,
                  phase,
                  maxVelocityMs: snap.maxVelocityMs,
                  seamMeanMm: snap.seamGapSummary.meanGapMm,
                  kineticEnergyJ: snap.kineticEnergyJ,
                });
              },
            );
            if (cancelled) return;
            const finalSnap = svc.ingestWorkerFrame(res.frame, {
              mode: 'pro',
              computeCollisionAudit: true,
              proReport: res.report,
              workerOffThread: true,
            });
            if (finalSnap) {
              setPhysicsSnapshot(finalSnap);
              setProProgress({
                frame: finalSnap.tick,
                maxFrames: maxProFrames,
                percent: 100,
                phase: res.report.converged ? 'Worker equilibrium converged' : 'Worker solve complete',
                maxVelocityMs: finalSnap.maxVelocityMs,
                seamMeanMm: finalSnap.seamGapSummary.meanGapMm,
                kineticEnergyJ: finalSnap.kineticEnergyJ,
              });
            }
            void runtime.vfs.walk('/').then(setVfsFiles);
            timerId = window.setTimeout(() => {
              if (!cancelled) {
                setProSolving(false);
                setProProgress(null);
              }
            }, 120);
          } catch {
            if (!cancelled) {
              setProSolving(false);
              setProProgress(null);
            }
          }
        })();
        return () => {
          cancelled = true;
          client.cancelPro();
          if (timerId) window.clearTimeout(timerId);
        };
      }

      const tickPro = () => {
        if (cancelled) return;
        const svc = runtime.physics;
        if (!svc) {
          setProSolving(false);
          setProProgress(null);
          return;
        }
        const curTick = svc.getLastSnapshot()?.tick ?? 0;
        const isLast = curTick + 1 >= maxProFrames;
        const snap = svc.step(1 / 60, isLast || (curTick + 1) % 10 === 0);
        if (snap) {
          setPhysicsSnapshot(snap);
          // Smooth, strictly monotonic progress combining stitch closure (0..45%) and equilibrium velocity decay (45..99%)
          let rawPct: number;
          let phase: string;
          if (snap.stitchProgress < 0.99) {
            phase = 'Stitching darts & seams…';
            rawPct = 3 + snap.stitchProgress * 42;
          } else {
            phase = 'Converging quasi-static equilibrium…';
            const frameFrac = Math.min(1, snap.tick / maxProFrames);
            const vClamped = Math.max(0.02, Math.min(0.6, snap.maxVelocityMs));
            const velFrac =
              (Math.log(0.6) - Math.log(vClamped)) / (Math.log(0.6) - Math.log(0.02));
            rawPct = 45 + 54 * Math.max(frameFrac, Math.max(0, Math.min(1, velFrac)));
          }
          peakPercent = snap.converged || snap.tick >= maxProFrames
            ? 100
            : Math.min(99, Math.max(peakPercent, Math.round(rawPct)));
          setProProgress({
            frame: snap.tick,
            maxFrames: maxProFrames,
            percent: peakPercent,
            phase: snap.converged ? 'Equilibrium converged' : phase,
            maxVelocityMs: snap.maxVelocityMs,
            seamMeanMm: snap.seamGapSummary.meanGapMm,
            kineticEnergyJ: snap.kineticEnergyJ,
          });
        }
        if (!snap || snap.converged || snap.tick >= maxProFrames) {
          if (snap && !snap.collisionAudit) {
            const finalSnap = svc.step(1 / 60, true);
            if (finalSnap) setPhysicsSnapshot(finalSnap);
          }
          void runtime.vfs.walk('/').then(setVfsFiles);
          // Brief 120ms beat at 100% so user clearly sees completion before unlocking interaction
          timerId = window.setTimeout(() => {
            if (!cancelled) {
              setProSolving(false);
              setProProgress(null);
            }
          }, 120);
          return;
        }
        // Yield cleanly to browser paint + Cancel button click handling before next Pro frame
        rafId = requestAnimationFrame(tickPro);
      };
      rafId = requestAnimationFrame(tickPro);
      return () => {
        cancelled = true;
        cancelAnimationFrame(rafId);
        if (timerId) window.clearTimeout(timerId);
      };
    }

    const tick = () => {
      if (cancelled) return;
      const snap = runtime.physics?.step(1 / 60);
      if (snap) setPhysicsSnapshot(snap);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [simRunning, proSolving, proRunNonce, runtime]);

  // Automatically capture a fresh draped 3D preview whenever Live or Studio Drape finishes on a Guest project
  useEffect(() => {
    const active = simRunning || proSolving;
    if (wasPhysicsActiveRef.current && !active && activeGuestProjectIdRef.current) {
      scheduleGuestThumbnailRefresh(240);
    }
    wasPhysicsActiveRef.current = active;
  }, [simRunning, proSolving, scheduleGuestThumbnailRefresh]);

  const handleChangeSolverMode = useCallback(
    (nextMode: SolverMode) => {
      if (proSolving || nextMode === solverMode) return;
      const savedClosures = runtime.physics?.getLastSnapshot()?.closureStates ?? [];
      proWorkerReadySigRef.current = '';
      proWarmStartRef.current = false;
      pendingProClosuresRef.current = savedClosures.map((st) => ({
        name: st.name,
        engaged: st.engaged,
        activeOffsetMm: st.activeOffsetMm,
        stackThicknessMm: st.stackThicknessMm,
        adjustRangeMm: st.adjustRangeMm,
      }));
      setSimRunning(false);
      setProSolving(false);
      setProProgress(null);
      setGrabMode(false);
      setSolverMode(nextMode);
      runtime.physics?.setMode(nextMode);
      runtime.physics?.reset();
      setPhysicsSnapshot(null);
    },
    [proSolving, solverMode, runtime],
  );

  const handleCancelProSolve = useCallback(() => {
    workerClientRef.current?.cancelPro();
    setProSolving(false);
    setProProgress(null);
    void runtime.vfs.walk('/').then(setVfsFiles);
  }, [runtime]);

  const startProSolve = useCallback(
    (options?: {
      warmStart?: boolean;
      closureOverrides?: Array<{
        name: string;
        engaged: boolean;
        activeOffsetMm?: number;
        stackThicknessMm?: number;
        adjustRangeMm?: number;
      }>;
    }) => {
      if (!runtime.physics) return;
      const existingSnap = runtime.physics.getLastSnapshot();
      const preservedClosures =
        options?.closureOverrides ??
        existingSnap?.closureStates ??
        pendingProClosuresRef.current;
      pendingProClosuresRef.current = preservedClosures.map((st) => ({
        name: st.name,
        engaged: st.engaged,
        activeOffsetMm: st.activeOffsetMm,
        stackThicknessMm: st.stackThicknessMm,
        adjustRangeMm: st.adjustRangeMm,
      }));
      const canWarm = Boolean(options?.warmStart && existingSnap);
      proWarmStartRef.current = canWarm;

      setSimRunning(false);
      setGrabMode(false);
      setSolverMode('pro');
      runtime.physics.setMode('pro');

      let baseSnap = existingSnap;
      if (!canWarm) {
        baseSnap = runtime.physics.initializeFromScene({ mode: 'pro' });
        for (const st of pendingProClosuresRef.current) {
          runtime.physics.setClosureEngaged(st.name, st.engaged);
          if ((st.adjustRangeMm ?? 0) > 1e-3 || st.stackThicknessMm !== undefined) {
            baseSnap = runtime.physics.setClosureAdjustment(
              st.name,
              st.activeOffsetMm ?? 0,
              st.stackThicknessMm,
            );
          }
        }
        if (baseSnap) setPhysicsSnapshot(baseSnap);
      } else if (!workerClientRef.current?.isOffThread()) {
        // Inline main-thread warm-start fallback
        for (const st of pendingProClosuresRef.current) {
          runtime.physics.setClosureEngaged(st.name, st.engaged);
          if ((st.adjustRangeMm ?? 0) > 1e-3 || st.stackThicknessMm !== undefined) {
            baseSnap = runtime.physics.setClosureAdjustment(
              st.name,
              st.activeOffsetMm ?? 0,
              st.stackThicknessMm,
            );
          }
        }
        if (baseSnap) setPhysicsSnapshot(baseSnap);
      }

      setProProgress({
        frame: 0,
        maxFrames: canWarm ? 150 : 240,
        percent: canWarm ? 10 : 2,
        phase: canWarm
          ? 'Re-settling clasp equilibrium…'
          : 'Initializing AVBD 3×3 Hessian solver…',
        maxVelocityMs: baseSnap?.maxVelocityMs ?? 0,
        seamMeanMm: baseSnap?.seamGapSummary.meanGapMm ?? 0,
        kineticEnergyJ: baseSnap?.kineticEnergyJ ?? 0,
      });
      setProSolving(true);
      setProRunNonce((n) => n + 1);
    },
    [runtime],
  );

  const handleToggleSimRunning = useCallback(() => {
    if (!runtime.physics) return;
    if (solverMode === 'pro') {
      if (proSolving) {
        handleCancelProSolve();
        return;
      }
      startProSolve();
      return;
    }

    setSimRunning((prev) => {
      const next = !prev;
      if (next && !runtime.physics?.getLastSnapshot()) {
        const initSnap = runtime.physics?.initializeFromScene({ mode: 'interactive' });
        if (initSnap) setPhysicsSnapshot(initSnap);
      }
      return next;
    });
  }, [runtime, solverMode, proSolving, handleCancelProSolve, startProSolve]);

  const handleResetSim = useCallback(() => {
    stopAndResetPhysics();
    void (async () => {
      setVfsFiles(await runtime.vfs.walk('/'));
    })();
  }, [stopAndResetPhysics, runtime]);

  const handleToggleGrabMode = useCallback(() => {
    setGrabMode((v) => !v);
  }, []);

  const handleBeginGrab = useCallback(
    (panelName: string, localVertexIdx: number, target: [number, number, number]) => {
      runtime.physics?.beginGrab(panelName, localVertexIdx, target);
      if (!simRunning) setSimRunning(true);
    },
    [runtime, simRunning],
  );

  const handleMoveGrab = useCallback(
    (target: [number, number, number]) => {
      runtime.physics?.moveGrab(target);
    },
    [runtime],
  );

  const handleEndGrab = useCallback(() => {
    runtime.physics?.endGrab();
  }, [runtime]);

  const handleOpenOfficialExample = async (
    nextId: string,
    opts?: { keepHomeOpen?: boolean },
  ) => {
    const example = STUDIO_EXAMPLES.find((e) => e.id === nextId);
    if (!example) return;
    if (activeGuestProjectIdRef.current) {
      await refreshActiveGuestThumbnail();
    }
    lastCaptured3DThumbRef.current = undefined;
    stopAndResetPhysics();
    historyRef.current.reset();
    draftBaselineRef.current = null;
    runtime.patternEditor?.clearAllOverrides();
    setDraftRev((r) => r + 1);
    const defaultEmb = defaultEmbellishmentStateForExample(nextId);
    runtime.embellishment?.setState(defaultEmb);
    setOrnamentRev((r) => r + 1);
    setSelectedOrnamentId(null);
    setPinOrnamentTarget(null);
    setHistoryRev((r) => r + 1);
    setInfoOpen(false);
    setHistoryOpen(false);
    proposalManager.resetForProjectSwitch();
    setProposals([]);
    runtime.mannequin?.clearCustomStlForm();
    runtime.mannequin?.setExternalArrangement(null);
    runtime.mannequin?.resetPresetOverride();
    runtime.mannequin?.resetMeasurementOverrides();
    runtime.mannequin?.resetStrapPostureAuto();
    runtime.mannequin?.resetSupportFormModeAuto();

    guestPersistEpochRef.current += 1;
    activeGuestProjectIdRef.current = null;
    setActiveGuestProjectId(null);
    setTemplateModified(false);
    setResumePromptProjectId(null);
    if (!opts?.keepHomeOpen) setHomeOpen(false);
    setExampleId(nextId);
    setSelectedPanel(null);
    setHoveredSurface(null);
    setHoveredSidebarPanel(null);
    setFitDiagnosis(null);
    setGradeReport(null);
    setRenderedViews(null);
    setProBridgeResult(null);
    setProBridgeError(null);

    const sourceToLoad = example.source;
    await runtime.vfs.runExclusiveCommit(async () => {
      proposalManager.resetForProjectSwitch();
      await runtime.vfs.writeText('/src/project.lunar', sourceToLoad);
    });
    setActiveSourceText(sourceToLoad);
    const firstParam = sourceToLoad.split('\n').find((line) => line.trim().startsWith('param '));
    if (firstParam) {
      setSearchText(firstParam.trim());
      setReplaceText(firstParam.trim());
    }
    setSceneRev((r) => r + 1);
    await refreshAll('/src/project.lunar');
    // Leather bags default to deterministic Pro equilibrium solving on switch
    if (example.domain === 'leather') {
      startProSolve();
    }
  };

  const handleOpenGuestProject = async (projectId: string) => {
    setProposalError(null);
    if (activeGuestProjectIdRef.current && activeGuestProjectIdRef.current !== projectId) {
      await refreshActiveGuestThumbnail();
    }
    lastCaptured3DThumbRef.current = undefined;
    const payload = await readGuestProjectPayload(runtime.vfs, projectId);
    if (!payload) {
      setProposalError('Saved Guest project could not be loaded from browser storage.');
      return;
    }

    stopAndResetPhysics();
    historyRef.current.reset();
    draftBaselineRef.current = null;
    proposalManager.resetForProjectSwitch();
    setProposals([]);
    runtime.mannequin?.clearCustomStlForm();
    runtime.mannequin?.setExternalArrangement(null);
    runtime.mannequin?.resetPresetOverride();
    runtime.mannequin?.resetMeasurementOverrides();
    runtime.mannequin?.resetStrapPostureAuto();
    runtime.mannequin?.resetSupportFormModeAuto();

    const matchedEx = payload.sourceTemplateId
      ? STUDIO_EXAMPLES.find((e) => e.id === payload.sourceTemplateId)
      : undefined;
    skipNextDefaultArmResetRef.current = true;
    activeGuestProjectIdRef.current = payload.id;
    setActiveGuestProjectId(payload.id);
    saveLastGuestProjectId(payload.id);
    setTemplateModified(false);
    setResumePromptProjectId(null);
    setHomeOpen(false);
    setExampleId(matchedEx ? matchedEx.id : STUDIO_EXAMPLES[0].id);
    setSelectedPanel(null);
    setHoveredSurface(null);
    setHoveredSidebarPanel(null);
    setFitDiagnosis(null);
    setGradeReport(null);
    setRenderedViews(null);
    setProBridgeResult(null);
    setProBridgeError(null);
    setInfoOpen(false);
    setHistoryOpen(false);

    guestPersistEpochRef.current += 1;
    await runtime.vfs.runExclusiveCommit(async () => {
      proposalManager.resetForProjectSwitch();
      await runtime.vfs.writeText('/src/project.lunar', payload.source);
    });
    setActiveSourceText(payload.source);
    runtime.mannequin?.setPresetOverride(payload.mannequinPreset);
    if (Object.keys(payload.mannequinMeasurements).length > 0) {
      runtime.mannequin?.setMeasurementOverrides(
        payload.mannequinMeasurements as Partial<MannequinMeasurementsMm>,
      );
    }
    setArmDisplayMode(payload.armDisplayMode);
    setLegDisplayMode(payload.legDisplayMode ?? 'off');
    runtime.patternEditor?.setOverrides(payload.patternDraftOverrides);
    setDraftRev((r) => r + 1);
    runtime.embellishment?.setState(payload.embellishments);
    setOrnamentRev((r) => r + 1);
    if (payload.projectorNest) {
      const restoredNest = parseProjectorNestState(JSON.stringify(payload.projectorNest));
      runtime.projector?.setNestState(restoredNest);
      setProjectorNest(restoredNest);
      setProjectorRev((r) => r + 1);
    }
    setSelectedOrnamentId(payload.embellishments.placements[0]?.id ?? null);
    setPinOrnamentTarget(null);
    setHistoryRev((r) => r + 1);

    const firstParam = payload.source.split('\n').find((line) => line.trim().startsWith('param '));
    if (firstParam) {
      setSearchText(firstParam.trim());
      setReplaceText(firstParam.trim());
    }
    setSceneRev((r) => r + 1);
    await refreshAll('/src/project.lunar');

    // Touch lastOpenedAt so the 120h inactivity timer resets cleanly
    if (opfsMountRef.current) {
      const now = Date.now();
      const nextIndex: GuestWorkspaceIndex = {
        ...guestIndexRef.current,
        projects: guestIndexRef.current.projects.map((p) =>
          p.id === payload.id ? { ...p, lastOpenedAt: now } : p,
        ),
      };
      guestIndexRef.current = nextIndex;
      setGuestIndex(nextIndex);
      try {
        await saveGuestWorkspaceIndex(runtime.vfs, nextIndex);
      } catch {
        // Ignore transient write errors
      }
    }

    if (payload.domain === 'leather') {
      startProSolve();
    }
    // Auto-capture a real 3D + 2D preview if this Guest project doesn't have one yet
    // (e.g. brand-new copy, DXF import, or older .lunarproj bundle).
    if (!payload.thumbnailDataUrl || !payload.thumbnail2dDataUrl) {
      scheduleGuestThumbnailRefresh(600);
    }
  };

  const handleProjectSelectChange = (rawValue: string) => {
    if (rawValue.startsWith('guest:')) {
      void handleOpenGuestProject(rawValue.slice('guest:'.length));
    } else {
      void handleOpenOfficialExample(rawValue);
    }
  };

  const createGuestProjectRecord = async (input: {
    name: string;
    domain: GuestProjectDomain;
    sourceTemplateId: string | null;
    sourceTemplateHash: string | null;
    source: string;
    mannequinPreset: string | null;
    mannequinMeasurements: Partial<MannequinMeasurementsMm>;
    armDisplayMode: MannequinArmMode;
    legDisplayMode?: MannequinLegMode;
    patternDraftOverrides: PatternDraftOverrides;
    embellishments: EmbellishmentState;
    projectorNest?: ProjectorNestState;
    thumbnailDataUrl?: string;
    thumbnail2dDataUrl?: string;
  }): Promise<GuestProjectSummary> => {
    const now = Date.now();
    const id = makeGuestProjectId(now);
    const uniqueName = makeUniqueGuestName(input.name, guestIndexRef.current.projects);
    const cleanMeas: Record<string, number> = {};
    for (const [k, v] of Object.entries(input.mannequinMeasurements)) {
      if (typeof v === 'number' && Number.isFinite(v)) cleanMeas[k] = v;
    }

    const summary: GuestProjectSummary = {
      id,
      name: uniqueName,
      domain: input.domain,
      sourceTemplateId: input.sourceTemplateId,
      sourceTemplateHash: input.sourceTemplateHash,
      createdAt: now,
      updatedAt: now,
      lastOpenedAt: now,
      pinned: false,
      thumbnailDataUrl: input.thumbnailDataUrl,
      thumbnail2dDataUrl: input.thumbnail2dDataUrl,
    };
    const payload: GuestProjectPayload = {
      schemaVersion: GUEST_PROJECT_SCHEMA,
      id,
      name: uniqueName,
      domain: input.domain,
      sourceTemplateId: input.sourceTemplateId,
      sourceTemplateHash: input.sourceTemplateHash,
      source: input.source,
      mannequinPreset: input.mannequinPreset,
      mannequinMeasurements: cleanMeas,
      armDisplayMode: input.armDisplayMode,
      legDisplayMode: input.legDisplayMode ?? 'off',
      patternDraftOverrides: input.patternDraftOverrides,
      embellishments: input.embellishments,
      ...(input.projectorNest ? { projectorNest: input.projectorNest } : {}),
      thumbnailDataUrl: input.thumbnailDataUrl,
      thumbnail2dDataUrl: input.thumbnail2dDataUrl,
    };

    if (opfsMountRef.current) {
      await writeGuestProjectPayload(runtime.vfs, payload);
    }
    const nextIndex: GuestWorkspaceIndex = {
      ...guestIndexRef.current,
      projects: [summary, ...guestIndexRef.current.projects],
    };
    guestIndexRef.current = nextIndex;
    setGuestIndex(nextIndex);
    if (opfsMountRef.current) {
      await saveGuestWorkspaceIndex(runtime.vfs, nextIndex);
    }
    return summary;
  };

  const handleSaveCurrentToGuest = async () => {
    const ex = STUDIO_EXAMPLES.find((e) => e.id === exampleId) ?? STUDIO_EXAMPLES[0];
    const snap = captureSnapshot();
    const [thumb, thumb2d] = await Promise.all([
      captureLatest3DThumbnail(),
      captureLatest2DThumbnail(),
    ]);
    const summary = await createGuestProjectRecord({
      name: `${ex.label} (Copy)`,
      domain: ex.domain,
      sourceTemplateId: ex.id,
      sourceTemplateHash: hashTemplateSource(ex.source),
      source: snap.source,
      mannequinPreset: snap.mannequinPreset,
      mannequinMeasurements: snap.mannequinMeasurements,
      armDisplayMode: snap.armDisplayMode,
      legDisplayMode: snap.legDisplayMode ?? 'off',
      patternDraftOverrides: snap.patternDraftOverrides ?? createEmptyDraftOverrides(),
      embellishments: snap.embellishments ?? createEmptyEmbellishmentState(),
      projectorNest: projectorNestRef.current,
      thumbnailDataUrl: thumb,
      thumbnail2dDataUrl: thumb2d,
    });
    activeGuestProjectIdRef.current = summary.id;
    setActiveGuestProjectId(summary.id);
    saveLastGuestProjectId(summary.id);
    setTemplateModified(false);
    setResumePromptProjectId(null);
    setHomeOpen(false);
    if (!thumb || !thumb2d) {
      scheduleGuestThumbnailRefresh(350);
    }
  };

  const handleStartCopyFromExample = async (exId: string) => {
    const ex = STUDIO_EXAMPLES.find((e) => e.id === exId);
    if (!ex) return;
    const summary = await createGuestProjectRecord({
      name: `${ex.label} (Copy)`,
      domain: ex.domain,
      sourceTemplateId: ex.id,
      sourceTemplateHash: hashTemplateSource(ex.source),
      source: ex.source,
      mannequinPreset: null,
      mannequinMeasurements: {},
      armDisplayMode: 'off',
      patternDraftOverrides: createEmptyDraftOverrides(),
      embellishments: defaultEmbellishmentStateForExample(ex.id),
    });
    await handleOpenGuestProject(summary.id);
  };

  const handleResetTemplate = async () => {
    const example = STUDIO_EXAMPLES.find((e) => e.id === exampleId);
    if (!example) return;
    await handleOpenOfficialExample(example.id);
  };

  const handleRenameGuestProject = async (projectId: string, nextName: string) => {
    const trimmed = nextName.trim();
    if (!trimmed) return;
    const now = Date.now();
    const nextIndex: GuestWorkspaceIndex = {
      ...guestIndexRef.current,
      projects: guestIndexRef.current.projects.map((p) =>
        p.id === projectId ? { ...p, name: trimmed, updatedAt: now } : p,
      ),
    };
    guestIndexRef.current = nextIndex;
    setGuestIndex(nextIndex);
    if (opfsMountRef.current) {
      await saveGuestWorkspaceIndex(runtime.vfs, nextIndex);
      const existingPayload = await readGuestProjectPayload(runtime.vfs, projectId);
      if (existingPayload) {
        await writeGuestProjectPayload(runtime.vfs, { ...existingPayload, name: trimmed });
      }
    }
  };

  const handleDuplicateGuestProject = async (projectId: string) => {
    const payload = await readGuestProjectPayload(runtime.vfs, projectId);
    if (!payload) return;
    await createGuestProjectRecord({
      name: `${payload.name} (Copy)`,
      domain: payload.domain,
      sourceTemplateId: payload.sourceTemplateId,
      sourceTemplateHash: payload.sourceTemplateHash,
      source: payload.source,
      mannequinPreset: payload.mannequinPreset,
      mannequinMeasurements: payload.mannequinMeasurements as Partial<MannequinMeasurementsMm>,
      armDisplayMode: payload.armDisplayMode,
      legDisplayMode: payload.legDisplayMode ?? 'off',
      patternDraftOverrides: payload.patternDraftOverrides,
      embellishments: payload.embellishments,
      thumbnailDataUrl: payload.thumbnailDataUrl,
      thumbnail2dDataUrl: payload.thumbnail2dDataUrl,
    });
  };

  const handleTogglePinGuestProject = async (projectId: string) => {
    const nextIndex: GuestWorkspaceIndex = {
      ...guestIndexRef.current,
      projects: guestIndexRef.current.projects.map((p) =>
        p.id === projectId ? { ...p, pinned: !p.pinned } : p,
      ),
    };
    guestIndexRef.current = nextIndex;
    setGuestIndex(nextIndex);
    if (opfsMountRef.current) {
      await saveGuestWorkspaceIndex(runtime.vfs, nextIndex);
    }
  };

  const handleToggleAutoClean120h = async () => {
    const nextIndex: GuestWorkspaceIndex = {
      ...guestIndexRef.current,
      autoClean120h: !guestIndexRef.current.autoClean120h,
    };
    guestIndexRef.current = nextIndex;
    setGuestIndex(nextIndex);
    if (opfsMountRef.current) {
      await saveGuestWorkspaceIndex(runtime.vfs, nextIndex);
    }
  };

  const handleDeleteGuestProject = async (projectId: string) => {
    const target = guestIndexRef.current.projects.find((p) => p.id === projectId);
    if (opfsMountRef.current) {
      await deleteGuestProjectPayload(runtime.vfs, projectId);
    }
    const nextIndex: GuestWorkspaceIndex = {
      ...guestIndexRef.current,
      projects: guestIndexRef.current.projects.filter((p) => p.id !== projectId),
    };
    guestIndexRef.current = nextIndex;
    setGuestIndex(nextIndex);
    if (opfsMountRef.current) {
      await saveGuestWorkspaceIndex(runtime.vfs, nextIndex);
    }
    if (activeGuestProjectIdRef.current === projectId) {
      saveLastGuestProjectId(nextIndex.projects[0]?.id ?? null);
      const fallbackId = target?.sourceTemplateId ?? exampleId;
      await handleOpenOfficialExample(fallbackId, { keepHomeOpen: true });
    } else if (loadLastGuestProjectId() === projectId) {
      saveLastGuestProjectId(nextIndex.projects[0]?.id ?? null);
    }
    if (resumePromptProjectId === projectId) {
      setResumePromptProjectId(null);
    }
  };

  const handleClearAllGuestProjects = async () => {
    const ids = guestIndexRef.current.projects.map((p) => p.id);
    if (opfsMountRef.current) {
      for (const id of ids) {
        await deleteGuestProjectPayload(runtime.vfs, id);
      }
    }
    const nextIndex: GuestWorkspaceIndex = {
      ...guestIndexRef.current,
      projects: [],
    };
    guestIndexRef.current = nextIndex;
    setGuestIndex(nextIndex);
    saveLastGuestProjectId(null);
    setResumePromptProjectId(null);
    if (opfsMountRef.current) {
      await saveGuestWorkspaceIndex(runtime.vfs, nextIndex);
    }
    if (activeGuestProjectIdRef.current !== null) {
      await handleOpenOfficialExample(exampleId, { keepHomeOpen: true });
    }
  };

  const triggerProjectBundleDownload = useCallback(
    (bundleInput: Parameters<typeof serializeProjectBundle>[0], fileStem: string) => {
      const json = serializeProjectBundle(bundleInput);
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${slugifyFilename(fileStem)}.lunarproj`;
      link.click();
      URL.revokeObjectURL(url);
    },
    [],
  );

  const handleSaveProjectBundle = useCallback(() => {
    void (async () => {
      const snap = captureSnapshot();
      const activeGuest = activeGuestProjectIdRef.current
        ? guestIndexRef.current.projects.find((p) => p.id === activeGuestProjectIdRef.current)
        : null;
      const ex = STUDIO_EXAMPLES.find((e) => e.id === exampleId);
      const label = activeGuest?.name ?? ex?.label ?? exampleId;
      const [thumb3d, thumb2d] = await Promise.all([
        captureLatest3DThumbnail(),
        captureLatest2DThumbnail(),
      ]);
      const nextThumb3d = thumb3d ?? activeGuest?.thumbnailDataUrl;
      const nextThumb2d = thumb2d ?? activeGuest?.thumbnail2dDataUrl;
      triggerProjectBundleDownload(
        {
          exampleId: activeGuest?.sourceTemplateId ?? exampleId,
          projectLabel: label,
          source: snap.source,
          mannequinPreset: snap.mannequinPreset,
          mannequinMeasurements: snap.mannequinMeasurements,
          armDisplayMode: snap.armDisplayMode,
          legDisplayMode: snap.legDisplayMode ?? 'off',
          patternDraftOverrides: snap.patternDraftOverrides ?? createEmptyDraftOverrides(),
          embellishments: snap.embellishments ?? createEmptyEmbellishmentState(),
          projectorNest: projectorNestRef.current,
          ...(nextThumb3d ? { thumbnailDataUrl: nextThumb3d } : {}),
          ...(nextThumb2d ? { thumbnail2dDataUrl: nextThumb2d } : {}),
        },
        label,
      );
    })();
  }, [
    captureSnapshot,
    captureLatest3DThumbnail,
    captureLatest2DThumbnail,
    exampleId,
    triggerProjectBundleDownload,
  ]);

  const handleExportGuestProject = async (projectId: string) => {
    if (projectId === activeGuestProjectIdRef.current) {
      handleSaveProjectBundle();
      return;
    }
    const payload = await readGuestProjectPayload(runtime.vfs, projectId);
    if (!payload) return;
    triggerProjectBundleDownload(
      {
        exampleId: payload.sourceTemplateId ?? 'custom',
        projectLabel: payload.name,
        source: payload.source,
        mannequinPreset: payload.mannequinPreset,
        mannequinMeasurements: payload.mannequinMeasurements as Partial<MannequinMeasurementsMm>,
        armDisplayMode: payload.armDisplayMode,
        legDisplayMode: payload.legDisplayMode ?? 'off',
        patternDraftOverrides: payload.patternDraftOverrides,
        embellishments: payload.embellishments,
        ...(payload.projectorNest ? { projectorNest: payload.projectorNest } : {}),
        ...(payload.thumbnailDataUrl ? { thumbnailDataUrl: payload.thumbnailDataUrl } : {}),
        ...(payload.thumbnail2dDataUrl ? { thumbnail2dDataUrl: payload.thumbnail2dDataUrl } : {}),
      },
      payload.name,
    );
  };

  const handleOpenProjectBundle = async (file: File) => {
    setProposalError(null);
    try {
      const raw = await file.text();
      const bundle = parseProjectBundle(raw);
      const matchedEx = STUDIO_EXAMPLES.find((e) => e.id === bundle.exampleId);
      const domain: GuestProjectDomain = matchedEx?.domain ?? 'apparel';
      const fallbackName = file.name.replace(/\.(lunarproj|lunarstitch\.json|json)$/i, '');
      const summary = await createGuestProjectRecord({
        name: bundle.projectLabel || fallbackName || 'Imported Project',
        domain,
        sourceTemplateId: matchedEx?.id ?? null,
        sourceTemplateHash: matchedEx ? hashTemplateSource(matchedEx.source) : null,
        source: bundle.source,
        mannequinPreset: bundle.mannequinPreset,
        mannequinMeasurements: bundle.mannequinMeasurements,
        armDisplayMode: bundle.armDisplayMode,
        legDisplayMode: bundle.legDisplayMode ?? 'off',
        patternDraftOverrides: bundle.patternDraftOverrides,
        embellishments: bundle.embellishments ?? createEmptyEmbellishmentState(),
        ...(bundle.projectorNest ? { projectorNest: bundle.projectorNest } : {}),
        thumbnailDataUrl: bundle.thumbnailDataUrl,
        thumbnail2dDataUrl: bundle.thumbnail2dDataUrl,
      });
      await handleOpenGuestProject(summary.id);
    } catch (error) {
      setProposalError(error instanceof Error ? error.message : String(error));
    }
  };

  const handleImportDxfFile = async (file: File) => {
    setProposalError(null);
    try {
      const dxfText = await file.text();
      if (!runtime.fabrication) throw new Error('Fabrication plugin is disabled.');
      const baseName = file.name.replace(/\.dxf$/i, '') || 'Imported DXF';
      const imported = runtime.fabrication.importDxf(dxfText, {
        projectName: baseName,
      });
      const summary = await createGuestProjectRecord({
        name: baseName,
        domain: 'apparel',
        sourceTemplateId: null,
        sourceTemplateHash: null,
        source: imported.lunarSource,
        mannequinPreset: null,
        mannequinMeasurements: {},
        armDisplayMode: 'off',
        patternDraftOverrides: createEmptyDraftOverrides(),
        embellishments: createEmptyEmbellishmentState(),
      });
      await handleOpenGuestProject(summary.id);
    } catch (error) {
      setProposalError(error instanceof Error ? error.message : String(error));
    }
  };

  const handleImportArrangementFile = async (file: File) => {
    setProposalError(null);
    try {
      const text = await file.text();
      runtime.mannequin?.loadArrangementJson(text);
      stopAndResetPhysics();
      setSceneRev((r) => r + 1);
      await refreshAll();
    } catch (error) {
      setProposalError(error instanceof Error ? error.message : String(error));
    }
  };

  const handleRunProBridgeHttp = async () => {
    if (!runtime.physics) return;
    setProBridgeBusy(true);
    setProBridgeError(null);
    try {
      const { snapshot, payload } = await runtime.physics.solveViaProBridgeHttp(proBridgeUrl);
      setPhysicsSnapshot(snapshot);
      setProBridgeResult(payload);
      setVfsFiles(await runtime.vfs.walk('/'));
    } catch (error) {
      setProBridgeError(error instanceof Error ? error.message : String(error));
    } finally {
      setProBridgeBusy(false);
    }
  };

  const handleEditorChange = async (nextSource: string) => {
    const before = captureSnapshot();
    setViewerContent(nextSource);
    setActiveSourceText(nextSource);
    await runtime.vfs.writeText('/src/project.lunar', nextSource);
    await persistActiveProjectToOpfs(exampleId, nextSource);
    const compiled = await runtime.lunar.compileFromVfs('/src/project.lunar');
    setCompileResult(compiled);
    setVfsFiles(await runtime.vfs.walk('/'));
    if (await runtime.vfs.exists('/out/project.svg')) {
      setSvgText(await runtime.vfs.readText('/out/project.svg'));
    }
    recordHistory(
      before,
      captureSnapshot({ source: nextSource }),
      'Edit .lunar source',
      'user',
      'editor-source',
    );
  };

  const handlePatchLunarProperties = useCallback(
    async (
      blockType: 'material' | 'panel' | 'closure' | 'form',
      blockName: string,
      patches: Array<{ prop: string; value: string | null }>,
      meta?: { label?: string; origin?: HistoryOrigin; coalesceKey?: string },
    ) => {
      await runtime.ready;
      const prevSource = await runtime.vfs.readText('/src/project.lunar');
      const before = captureSnapshot({ source: prevSource });
      let nextSource = prevSource;
      for (const patch of patches) {
        nextSource = patchLunarBlockProperty(
          nextSource,
          blockType,
          blockName,
          patch.prop,
          patch.value,
        );
      }
      await runtime.vfs.writeText('/src/project.lunar', nextSource);
      setActiveSourceText(nextSource);
      await persistActiveProjectToOpfs(exampleId, nextSource);
      const compiled = await runtime.lunar.compileFromVfs('/src/project.lunar');
      setCompileResult(compiled);
      setVfsFiles(await runtime.vfs.walk('/'));
      if (await runtime.vfs.exists('/out/project.svg')) {
        setSvgText(await runtime.vfs.readText('/out/project.svg'));
      }
      if (await runtime.vfs.exists(selectedVfsPath)) {
        setViewerContent(await runtime.vfs.readText(selectedVfsPath));
      }
      const defaultLabel =
        patches.length === 1
          ? `${humanizeIdentifier(blockName)}: ${humanizeIdentifier(patches[0].prop)}`
          : `Update ${humanizeIdentifier(blockName)}`;
      recordHistory(
        before,
        captureSnapshot({ source: nextSource }),
        meta?.label ?? defaultLabel,
        meta?.origin ?? 'user',
        meta?.coalesceKey,
      );
    },
    [
      runtime,
      captureSnapshot,
      selectedVfsPath,
      persistActiveProjectToOpfs,
      exampleId,
      recordHistory,
    ],
  );

  const handleSelectVfsFile = async (path: string) => {
    setSelectedVfsPath(path);
    setViewerReadOnly(runtime.vfs.isReadOnlyPath(path));
    setViewerContent(await runtime.vfs.readText(path));
    setInspectorOpen(true);
  };

  const handleTogglePlugin = async (id: keyof LunarPluginFlags) => {
    stopAndResetPhysics();
    const nextEnabled = !pluginState[id];
    await runtime.togglePlugin(id, nextEnabled);
    setPluginState((prev) => ({ ...prev, [id]: nextEnabled }));
    if (id === 'patternEditor' && !nextEnabled && layout.centerView === 'draft') {
      updateLayout({ centerView: 'split' });
    }
    if (id === 'projector' && !nextEnabled && layout.projectorOpen) {
      updateLayout({ projectorOpen: false, projectorExpanded: false });
    }
    if (id === 'embellishment' && !nextEnabled) {
      setPinOrnamentTarget(null);
      setSelectedOrnamentId(null);
    }
    setMesherRev((r) => r + 1);
    setDraftRev((r) => r + 1);
    setOrnamentRev((r) => r + 1);
    await refreshAll();
  };

  const refreshOrnamentVfsAndSvg = useCallback(async () => {
    setOrnamentRev((r) => r + 1);
    if (await runtime.vfs.exists('/out/project.svg')) {
      setSvgText(await runtime.vfs.readText('/out/project.svg'));
    }
    setVfsFiles(await runtime.vfs.walk('/'));
  }, [runtime]);

  const computeDefaultOrnamentSpot = useCallback(
    (panelOverride?: string | null): { panel: string; localXMm: number; localYMm: number } | null => {
      const activeIr = runtime.lunar.getActiveIr();
      if (!activeIr) return null;
      const names = Object.keys(activeIr.panels);
      if (names.length === 0) return null;
      const chosen =
        (panelOverride && activeIr.panels[panelOverride] ? panelOverride : null) ||
        (selectedPanel && activeIr.panels[selectedPanel] ? selectedPanel : null) ||
        names.find(
          (n) =>
            n === 'front_bodice' ||
            n === 'front_left' ||
            n === 'coat_body' ||
            n === 'flap' ||
            n === 'front',
        ) ||
        names[0];
      const p = activeIr.panels[chosen];
      // Default to tailored left-chest badge position on full front bodices, left shoulder flank on dog coats, or center on flaps
      const xFrac =
        chosen === 'front_bodice'
          ? 0.66
          : chosen === 'front_left'
            ? 0.56
            : chosen === 'coat_body'
              ? 0.27
              : 0.5;
      const yFrac =
        chosen === 'front_bodice' || chosen === 'front_left' || chosen === 'coat_body'
          ? 0.72
          : 0.52;
      return {
        panel: chosen,
        localXMm: Number((p.width * xFrac).toFixed(1)),
        localYMm: Number((p.height * yFrac).toFixed(1)),
      };
    },
    [runtime, selectedPanel],
  );

  const handlePlaceOrnamentAt = useCallback(
    async (
      target: OrnamentBrushTarget,
      panelName: string,
      localXMm: number,
      localYMm: number,
      origin: HistoryOrigin = 'user',
    ) => {
      const emb = runtime.embellishment;
      if (!emb) return;
      const before = captureSnapshot();
      const placement = emb.addPlacement({
        panel: panelName,
        kind: target.kind,
        ...(target.kind === 'builtin'
          ? { presetId: target.presetId }
          : { assetId: target.assetId }),
        localXMm,
        localYMm,
      });
      const nextState = emb.getState();
      setSelectedOrnamentId(placement.id);
      setPinOrnamentTarget(null);
      await persistEmbellishmentsToOpfs(exampleId, nextState);
      await refreshOrnamentVfsAndSvg();
      recordHistory(
        before,
        captureSnapshot({ embellishments: nextState }),
        `Pin ${placement.name} on ${humanizeIdentifier(panelName)}`,
        origin,
      );
    },
    [
      runtime,
      captureSnapshot,
      persistEmbellishmentsToOpfs,
      exampleId,
      refreshOrnamentVfsAndSvg,
      recordHistory,
    ],
  );

  const handleQuickPlaceOrnament = useCallback(
    (target: OrnamentBrushTarget) => {
      const spot = computeDefaultOrnamentSpot();
      if (!spot) return;
      void handlePlaceOrnamentAt(target, spot.panel, spot.localXMm, spot.localYMm, 'user');
    },
    [computeDefaultOrnamentSpot, handlePlaceOrnamentAt],
  );

  const handlePinOrnamentSurface = useCallback(
    (panelName: string, localXMm: number, localYMm: number) => {
      if (!pinOrnamentTarget) return;
      void handlePlaceOrnamentAt(pinOrnamentTarget, panelName, localXMm, localYMm, 'user');
    },
    [pinOrnamentTarget, handlePlaceOrnamentAt],
  );

  const handleUploadOrnamentStl = useCallback(
    async (file: File) => {
      const emb = runtime.embellishment;
      if (!emb) return;
      setProposalError(null);
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const before = captureSnapshot();
        const asset = emb.registerCustomStl(file.name, bytes);
        const spot = computeDefaultOrnamentSpot();
        let label = `Upload STL Ornament: ${asset.name}`;
        if (spot) {
          const placement = emb.addPlacement({
            panel: spot.panel,
            kind: 'stl',
            assetId: asset.id,
            localXMm: spot.localXMm,
            localYMm: spot.localYMm,
          });
          setSelectedOrnamentId(placement.id);
          label = `Pin STL ${asset.name} on ${humanizeIdentifier(spot.panel)}`;
        }
        const nextState = emb.getState();
        await persistEmbellishmentsToOpfs(exampleId, nextState);
        await refreshOrnamentVfsAndSvg();
        recordHistory(before, captureSnapshot({ embellishments: nextState }), label, 'user');
      } catch (error) {
        setProposalError(error instanceof Error ? error.message : String(error));
      }
    },
    [
      runtime,
      captureSnapshot,
      computeDefaultOrnamentSpot,
      persistEmbellishmentsToOpfs,
      exampleId,
      refreshOrnamentVfsAndSvg,
      recordHistory,
    ],
  );

  const handleUpdateOrnament = useCallback(
    (
      id: string,
      patch: Partial<Omit<EmbellishmentPlacement, 'id'>>,
      label: string,
      coalesceKey?: string,
    ) => {
      const emb = runtime.embellishment;
      if (!emb) return;
      const before = captureSnapshot();
      const updated = emb.updatePlacement(id, patch);
      if (!updated) return;
      const nextState = emb.getState();
      recordHistory(
        before,
        captureSnapshot({ embellishments: nextState }),
        label,
        'user',
        coalesceKey,
      );
      void persistEmbellishmentsToOpfs(exampleId, nextState);
      void refreshOrnamentVfsAndSvg();
    },
    [
      runtime,
      captureSnapshot,
      recordHistory,
      persistEmbellishmentsToOpfs,
      exampleId,
      refreshOrnamentVfsAndSvg,
    ],
  );

  const handleRemoveOrnament = useCallback(
    (id: string) => {
      const emb = runtime.embellishment;
      if (!emb) return;
      const existing = emb.getPlacement(id);
      if (!existing) return;
      const before = captureSnapshot();
      emb.removePlacement(id);
      const nextState = emb.getState();
      if (selectedOrnamentId === id) setSelectedOrnamentId(null);
      recordHistory(
        before,
        captureSnapshot({ embellishments: nextState }),
        `Remove ${existing.name}`,
        'user',
      );
      void persistEmbellishmentsToOpfs(exampleId, nextState);
      void refreshOrnamentVfsAndSvg();
    },
    [
      runtime,
      captureSnapshot,
      selectedOrnamentId,
      recordHistory,
      persistEmbellishmentsToOpfs,
      exampleId,
      refreshOrnamentVfsAndSvg,
    ],
  );

  const handleExportOrnamentStl = useCallback(
    (id: string) => {
      const exported = runtime.embellishment?.exportPlacementStl(id);
      if (!exported) return;
      const copy = new Uint8Array(exported.bytes.byteLength);
      copy.set(exported.bytes);
      const blob = new Blob([copy], { type: 'model/stl' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = exported.fileName;
      link.click();
      URL.revokeObjectURL(url);
    },
    [runtime],
  );

  const handleChangeMannequinPreset = useCallback(
    (preset: string) => {
      const before = captureSnapshot();
      stopAndResetPhysics();
      runtime.mannequin?.setPresetOverride(preset);
      setSceneRev((r) => r + 1);
      const after = captureSnapshot();
      const presetLabel =
        MANNEQUIN_PRESETS[preset]?.label.replace(/^ASTM /, '') ?? preset.toUpperCase();
      recordHistory(before, after, `Body Form → ${presetLabel}`, 'user');
      void persistActiveGuestState({ mannequinPreset: preset });
      void (async () => {
        setVfsFiles(await runtime.vfs.walk('/'));
      })();
    },
    [runtime, stopAndResetPhysics, captureSnapshot, recordHistory, persistActiveGuestState],
  );

  const handleResetMannequinPreset = useCallback(() => {
    if (!runtime.mannequin?.hasCustomBodyOverrides()) return;
    const before = captureSnapshot();
    stopAndResetPhysics();
    runtime.mannequin?.resetPresetOverride();
    runtime.mannequin?.resetMeasurementOverrides();
    setSceneRev((r) => r + 1);
    recordHistory(before, captureSnapshot(), 'Reset Body Form', 'user');
    void persistActiveGuestState({ mannequinPreset: null, mannequinMeasurements: {} });
    void (async () => {
      setVfsFiles(await runtime.vfs.walk('/'));
    })();
  }, [runtime, stopAndResetPhysics, captureSnapshot, recordHistory, persistActiveGuestState]);

  const handleChangeMannequinMeasurements = useCallback(
    (patch: Partial<MannequinMeasurementsMm>) => {
      const before = captureSnapshot();
      stopAndResetPhysics();
      runtime.mannequin?.setMeasurementOverrides(patch);
      setSceneRev((r) => r + 1);
      const entries = Object.entries(patch) as Array<[string, number | undefined]>;
      const first = entries[0];
      const label = first && typeof first[1] === 'number'
        ? `Body ${humanizeIdentifier(first[0])} → ${(first[1] / 10).toFixed(1)}cm`
        : 'Adjust Body Measurements';
      recordHistory(
        before,
        captureSnapshot(),
        label,
        'user',
        `body-meas:${entries.map(([k]) => k).join(',')}`,
      );
      void persistActiveGuestState({
        mannequinMeasurements: runtime.mannequin?.getMeasurementOverrides() ?? patch,
      });
      void (async () => {
        setVfsFiles(await runtime.vfs.walk('/'));
      })();
    },
    [runtime, stopAndResetPhysics, captureSnapshot, recordHistory, persistActiveGuestState],
  );

  const handleGradePatternToBody = useCallback(async () => {
    const activeBody = runtime.mannequin?.getPrimaryMannequin();
    if (!activeBody) return;
    await runtime.ready;
    const prevSource = await runtime.vfs.readText('/src/project.lunar');
    const before = captureSnapshot({ source: prevSource });
    let nextSource = prevSource;
    const m = activeBody.measurementsMm;
    const mapping: Array<[string, number]> = [
      ['bust_circ', Math.round(m.bust)],
      ['chest_circ', Math.round(m.bust)],
      ['waist_circ', Math.round(m.waist)],
      ['hip_circ', Math.round(m.hip)],
      ['torso_len', Math.round(m.torsoLength)],
      ['shoulder_width', Math.round(m.shoulderWidth)],
    ];
    let changed = false;
    for (const [paramName, targetMm] of mapping) {
      const re = new RegExp(`(^|\\n)(\\s*param\\s+${paramName}\\s*=\\s*)([^;\\n]+)(;)`);
      if (re.test(nextSource)) {
        nextSource = nextSource.replace(re, `$1$2${targetMm}mm$4`);
        changed = true;
      }
    }
    if (!changed) return;
    stopAndResetPhysics();
    await runtime.vfs.writeText('/src/project.lunar', nextSource);
    await persistActiveProjectToOpfs(exampleId, nextSource);
    await refreshAll('/src/project.lunar');
    recordHistory(
      before,
      captureSnapshot({ source: nextSource }),
      `Grade Pattern → ${activeBody.preset.toUpperCase()}`,
      'user',
    );
  }, [
    runtime,
    captureSnapshot,
    stopAndResetPhysics,
    persistActiveProjectToOpfs,
    exampleId,
    refreshAll,
    recordHistory,
  ]);

  const handlePatchActiveMaterial = useCallback(
    async (
      materialName: string,
      patches: Array<{ prop: string; value: string | null }>,
      isolatePanelName?: string | null,
      meta?: { label?: string; coalesceKey?: string; origin?: HistoryOrigin; expectedProjectEpoch?: number },
    ) => {
      await runtime.ready;
      let prevSource = '';
      let nextSource = '';
      let targetMatName = materialName;
      let forkedMat = false;
      let persistPromise: Promise<void> = Promise.resolve();
      const compiled = await runtime.vfs.runExclusiveCommit(async () => {
        if (
          meta?.expectedProjectEpoch !== undefined &&
          proposalManager.getProjectEpoch() !== meta.expectedProjectEpoch
        ) {
          throw new Error('EPERM: Queued material mutation aborted because the active project switched.');
        }
        prevSource = await runtime.vfs.readText('/src/project.lunar');
        nextSource = prevSource;
        const curIr = runtime.lunar.getActiveIr();

        if (isolatePanelName && curIr?.panels[isolatePanelName]) {
          const res = forkMaterialForPanelIfShared(nextSource, curIr, isolatePanelName);
          nextSource = res.source;
          targetMatName = res.materialName;
          forkedMat = res.forked;
        }

        for (const patch of patches) {
          nextSource = patchLunarBlockProperty(
            nextSource,
            'material',
            targetMatName,
            patch.prop,
            patch.value,
          );
        }
        await runtime.vfs.writeText('/src/project.lunar', nextSource);
        const compiledResult = await runtime.lunar.compileFromVfs('/src/project.lunar');
        const targetDisplay = isolatePanelName
          ? humanizeIdentifier(isolatePanelName)
          : humanizeIdentifier(targetMatName);
        const fallbackLabel =
          patches.length === 1
            ? `${targetDisplay}: ${humanizeIdentifier(patches[0].prop)}`
            : `Material: ${targetDisplay}`;
        // Linearize activeSource, Undo/Redo history, and Guest persist epoch SYNCHRONOUSLY inside the commit lock!
        setActiveSourceText(nextSource);
        activeSourceTextRef.current = nextSource;
        recordHistory(
          captureSnapshot({ source: prevSource }),
          captureSnapshot({ source: nextSource }),
          meta?.label ?? fallbackLabel,
          meta?.origin ?? 'user',
          meta?.coalesceKey,
        );
        persistPromise = persistActiveProjectToOpfs(exampleId, nextSource);
        return compiledResult;
      });
      if (forkedMat) {
        setActiveDesignMaterial(targetMatName);
      }
      await persistPromise;
      setCompileResult(compiled);
      setVfsFiles(await runtime.vfs.walk('/'));
      if (await runtime.vfs.exists('/out/project.svg')) {
        setSvgText(await runtime.vfs.readText('/out/project.svg'));
      }
      if (await runtime.vfs.exists(selectedVfsPath)) {
        setViewerContent(await runtime.vfs.readText(selectedVfsPath));
      }
    },
    [
      runtime,
      captureSnapshot,
      selectedVfsPath,
      persistActiveProjectToOpfs,
      exampleId,
      recordHistory,
    ],
  );

  const handleApplyMaterialPreset = useCallback(
    async (
      materialName: string,
      preset: AtelierMaterialPreset,
      applySwatchColor: boolean,
      isolatePanelName?: string | null,
      origin: HistoryOrigin = 'user',
    ) => {
      const patches: Array<{ prop: string; value: string | null }> = [
        { prop: 'profile', value: `"${preset.profileRef}"` },
        { prop: 'surface', value: `"${preset.surfaceRef}"` },
        { prop: 'roughness', value: `${preset.roughnessPct}%` },
        { prop: 'clearcoat', value: `${preset.clearcoatPct}%` },
        // Clear stale inline mechanical/texture overrides so the selected preset's real thickness,
        // weight, drape stiffness, and surface scale take full effect!
        { prop: 'thickness', value: null },
        { prop: 'areal_density', value: null },
        { prop: 'working_strain_x', value: null },
        { prop: 'working_strain_y', value: null },
        { prop: 'shear', value: null },
        { prop: 'bend', value: null },
        { prop: 'friction', value: null },
        { prop: 'temper', value: null },
        { prop: 'normal_strength', value: null },
        { prop: 'texture_scale', value: null },
      ];
      if (applySwatchColor) {
        patches.push({ prop: 'base_color', value: `"${preset.swatchHex}"` });
      }
      const targetDisplay = isolatePanelName ? `${humanizeIdentifier(isolatePanelName)} → ` : '';
      await handlePatchActiveMaterial(materialName, patches, isolatePanelName, {
        label: `Material: ${targetDisplay}${preset.label}`,
        origin,
      });
    },
    [handlePatchActiveMaterial],
  );

  const handleSelectPanelInteractive = useCallback(
    (panelName: string | null) => {
      setSelectedPanel(panelName);
      if (panelName && compileResult?.ok && compileResult.ir?.panels[panelName]) {
        const panelMatName = compileResult.ir.panels[panelName].material;
        setActiveDesignMaterial(panelMatName);
        setMaterialScope('panel');
        const panelMat = compileResult.ir.materials[panelMatName];
        if (panelMat) {
          const matched = findMatchingMaterialPreset(
            panelMat.profileRef,
            panelMat.appearance.surface?.ref ?? 'scalar-only@1',
          );
          if (matched) setMaterialCategory(matched.domain);
        }
      } else {
        setMaterialScope('shared');
      }
    },
    [compileResult],
  );

  const handleChangeBagArrangement = useCallback(
    (mode: BagArrangementPreference) => {
      stopAndResetPhysics();
      runtime.mannequin?.setBagArrangement(mode);
      setSceneRev((r) => r + 1);
      void (async () => {
        setVfsFiles(await runtime.vfs.walk('/'));
      })();
    },
    [runtime, stopAndResetPhysics],
  );

  const handleChangeStrapPosture = useCallback(
    (posture: StrapPosture) => {
      stopAndResetPhysics();
      runtime.mannequin?.setStrapPosture(posture);
      setSceneRev((r) => r + 1);
      void (async () => {
        setVfsFiles(await runtime.vfs.walk('/'));
      })();
    },
    [runtime, stopAndResetPhysics],
  );

  const handleChangeSupportFormMode = useCallback(
    (mode: SupportFormMode) => {
      stopAndResetPhysics();
      runtime.mannequin?.setSupportFormMode(mode);
      setSceneRev((r) => r + 1);
      void (async () => {
        setVfsFiles(await runtime.vfs.walk('/'));
      })();
    },
    [runtime, stopAndResetPhysics],
  );

  const handleToggleClosures = useCallback(() => {
    const svc = runtime.physics;
    if (!svc) return;
    let snap = svc.getLastSnapshot();
    const states = snap?.closureStates ?? [];
    const anyEngaged = states.length > 0 ? states.some((c) => c.engaged) : true;
    const nextEngaged = !anyEngaged;

    if (solverMode === 'pro') {
      if (!snap) {
        snap = svc.initializeFromScene({ mode: 'pro' });
      }
      const preview = svc.previewClosureState({ kind: 'engageAll', engaged: nextEngaged });
      if (preview) setPhysicsSnapshot(preview);
      startProSolve({
        warmStart: Boolean(snap),
        closureOverrides: preview?.closureStates,
      });
      return;
    }

    if (!snap) {
      setSolverMode('interactive');
      svc.setMode('interactive');
      snap = svc.initializeFromScene({ mode: 'interactive' });
      if (snap) setPhysicsSnapshot(snap);
    }
    const nextSnap = svc.setAllClosuresEngaged(nextEngaged);
    if (nextSnap) setPhysicsSnapshot(nextSnap);
    if (!simRunning) setSimRunning(true);
  }, [runtime, simRunning, solverMode, startProSolve]);

  const handleToggleClosureEngaged = useCallback(
    (closureName: string, engaged: boolean) => {
      const svc = runtime.physics;
      if (!svc) return;
      let snap = svc.getLastSnapshot();

      if (solverMode === 'pro') {
        if (!snap) {
          snap = svc.initializeFromScene({ mode: 'pro' });
        }
        const preview = svc.previewClosureState({ kind: 'engage', closureName, engaged });
        if (preview) setPhysicsSnapshot(preview);
        startProSolve({
          warmStart: Boolean(snap),
          closureOverrides: preview?.closureStates,
        });
        return;
      }

      if (!snap) {
        setSolverMode('interactive');
        svc.setMode('interactive');
        snap = svc.initializeFromScene({ mode: 'interactive' });
        if (snap) setPhysicsSnapshot(snap);
      }
      const nextSnap = svc.setClosureEngaged(closureName, engaged);
      if (nextSnap) setPhysicsSnapshot(nextSnap);
      if (!simRunning) setSimRunning(true);
    },
    [runtime, simRunning, solverMode, startProSolve],
  );

  const handleAdjustClosure = useCallback(
    (closureName: string, offsetMm: number, stackThicknessMm?: number, commit = true) => {
      const svc = runtime.physics;
      if (!svc) return;
      let snap = svc.getLastSnapshot();

      if (solverMode === 'pro') {
        if (!snap) {
          snap = svc.initializeFromScene({ mode: 'pro' });
        }
        const preview = svc.previewClosureState({
          kind: 'adjust',
          closureName,
          offsetMm,
          stackThicknessMm,
        });
        if (preview) setPhysicsSnapshot(preview);
        if (commit) {
          startProSolve({
            warmStart: Boolean(snap),
            closureOverrides: preview?.closureStates,
          });
        }
        return;
      }

      if (!snap) {
        setSolverMode('interactive');
        svc.setMode('interactive');
        snap = svc.initializeFromScene({ mode: 'interactive' });
        if (snap) setPhysicsSnapshot(snap);
      }
      const nextSnap = svc.setClosureAdjustment(closureName, offsetMm, stackThicknessMm);
      if (nextSnap) setPhysicsSnapshot(nextSnap);
      if (!simRunning) setSimRunning(true);
    },
    [runtime, simRunning, solverMode, startProSolve],
  );

  const handleSaveClosureAdjustmentsToPattern = useCallback(async () => {
    const curIr = compileResult?.ok ? compileResult.ir : null;
    const states = physicsSnapshot?.closureStates ?? [];
    if (!curIr || states.length === 0) return;
    await runtime.ready;
    const prevSource = await runtime.vfs.readText('/src/project.lunar');
    const before = captureSnapshot({ source: prevSource });
    let nextSource = prevSource;
    let changed = false;
    for (const st of states) {
      const cl = curIr.closures?.[st.name];
      if (!cl) continue;
      const liveOff = st.activeOffsetMm ?? cl.activeOffsetMm ?? 0;
      const liveStack = st.stackThicknessMm ?? cl.stackThicknessMm;
      if (Math.abs(liveOff - (cl.activeOffsetMm ?? 0)) > 0.25) {
        const rounded = Math.round(liveOff * 2) / 2;
        nextSource = patchLunarBlockProperty(
          nextSource,
          'closure',
          st.name,
          'active_offset',
          `${rounded}mm`,
        );
        changed = true;
      }
      if (Math.abs(liveStack - cl.stackThicknessMm) > 0.1) {
        const roundedStack = Math.round(liveStack * 10) / 10;
        nextSource = patchLunarBlockProperty(
          nextSource,
          'closure',
          st.name,
          'stack_thickness',
          `${roundedStack}mm`,
        );
        changed = true;
      }
    }
    if (!changed) return;
    await runtime.vfs.writeText('/src/project.lunar', nextSource);
    setActiveSourceText(nextSource);
    await persistActiveProjectToOpfs(exampleId, nextSource);
    const compiled = await runtime.lunar.compileFromVfs('/src/project.lunar');
    setCompileResult(compiled);
    setVfsFiles(await runtime.vfs.walk('/'));
    if (await runtime.vfs.exists('/out/project.svg')) {
      setSvgText(await runtime.vfs.readText('/out/project.svg'));
    }
    if (await runtime.vfs.exists(selectedVfsPath)) {
      setViewerContent(await runtime.vfs.readText(selectedVfsPath));
    }
    recordHistory(
      before,
      captureSnapshot({ source: nextSource }),
      'Save Closure Fit to Pattern',
      'user',
    );
  }, [
    compileResult,
    physicsSnapshot,
    runtime,
    captureSnapshot,
    persistActiveProjectToOpfs,
    exampleId,
    selectedVfsPath,
    recordHistory,
  ]);

  const handleSwitchAllClosureKind = useCallback(
    async (nextKind: ClosureKind) => {
      const curIr = compileResult?.ok ? compileResult.ir : null;
      if (!curIr) return;
      const closureNames = Object.keys(curIr.closures ?? {});
      if (closureNames.length === 0) return;
      stopAndResetPhysics();
      await runtime.ready;
      const prevSource = await runtime.vfs.readText('/src/project.lunar');
      const before = captureSnapshot({ source: prevSource });
      let nextSource = prevSource;
      const nextDia =
        nextKind === 'tri_glide'
          ? '46mm'
          : nextKind === 'tuck_lock'
            ? '22mm'
            : nextKind === 'turn_lock'
              ? '20mm'
              : nextKind === 'tack_button'
                ? '12.5mm'
                : '14mm';
      const nextForce =
        nextKind === 'tri_glide'
          ? '65N'
          : nextKind === 'magnetic_snap'
            ? '12N'
            : nextKind === 'tack_button'
              ? '26N'
              : '45N';
      const hasFlapFacingParam =
        Boolean(curIr.panels.flap_facing) &&
        /\bparam\s+flap_facing_closure_y\b/.test(nextSource);
      const hasFlapClosureParam =
        Boolean(curIr.panels.flap) && /\bparam\s+flap_closure_y\b/.test(nextSource);

      for (const cName of closureNames) {
        nextSource = patchLunarBlockProperty(nextSource, 'closure', cName, 'kind', nextKind);
        nextSource = patchLunarBlockProperty(nextSource, 'closure', cName, 'diameter', nextDia);
        nextSource = patchLunarBlockProperty(nextSource, 'closure', cName, 'holding_force', nextForce);
        if (nextKind === 'magnetic_snap' && hasFlapFacingParam) {
          nextSource = patchLunarBlockProperty(nextSource, 'closure', cName, 'panel_a', 'flap_facing');
          nextSource = patchLunarBlockProperty(nextSource, 'closure', cName, 'y_a', 'flap_facing_closure_y');
        } else if (nextKind !== 'magnetic_snap' && hasFlapClosureParam) {
          nextSource = patchLunarBlockProperty(nextSource, 'closure', cName, 'panel_a', 'flap');
          nextSource = patchLunarBlockProperty(nextSource, 'closure', cName, 'y_a', 'flap_closure_y');
        }
      }
      await runtime.vfs.writeText('/src/project.lunar', nextSource);
      setActiveSourceText(nextSource);
      await persistActiveProjectToOpfs(exampleId, nextSource);
      const compiled = await runtime.lunar.compileFromVfs('/src/project.lunar');
      setCompileResult(compiled);
      setVfsFiles(await runtime.vfs.walk('/'));
      if (await runtime.vfs.exists('/out/project.svg')) {
        setSvgText(await runtime.vfs.readText('/out/project.svg'));
      }
      if (await runtime.vfs.exists(selectedVfsPath)) {
        setViewerContent(await runtime.vfs.readText(selectedVfsPath));
      }
      recordHistory(
        before,
        captureSnapshot({ source: nextSource }),
        `Clasp → ${humanizeIdentifier(nextKind)}`,
        'user',
      );
    },
    [
      compileResult,
      runtime,
      captureSnapshot,
      persistActiveProjectToOpfs,
      exampleId,
      selectedVfsPath,
      stopAndResetPhysics,
      recordHistory,
    ],
  );

  const handleLoadStlFile = useCallback(
    (file: File) => {
      stopAndResetPhysics();
      void (async () => {
        const buf = new Uint8Array(await file.arrayBuffer());
        await runtime.vfs.writeBytes(`/assets/${file.name}`, buf);
        runtime.mannequin?.loadCustomStlForm(buf, file.name);
        setSceneRev((r) => r + 1);
        setVfsFiles(await runtime.vfs.walk('/'));
      })();
    },
    [runtime, stopAndResetPhysics],
  );
  const handleUpdateMesherConfig = useCallback(
    (patch: Partial<MesherConfig>) => {
      const resumeMode: 'interactive' | 'pro' | null =
        solverMode === 'pro'
          ? physicsSnapshot || proSolving
            ? 'pro'
            : null
          : simRunning
            ? 'interactive'
            : null;
      const savedClosures = runtime.physics?.getLastSnapshot()?.closureStates ?? [];
      stopAndResetPhysics();
      pendingProClosuresRef.current = savedClosures.map((st) => ({
        name: st.name,
        engaged: st.engaged,
        activeOffsetMm: st.activeOffsetMm,
        stackThicknessMm: st.stackThicknessMm,
        adjustRangeMm: st.adjustRangeMm,
      }));
      pendingMeshResumeRef.current = resumeMode;
      runtime.mesher?.setConfig(patch);
      setMesherRev((r) => r + 1);
      void (async () => {
        setVfsFiles(await runtime.vfs.walk('/'));
        if (selectedVfsPath.startsWith('/mesher') || selectedVfsPath.startsWith('/scene')) {
          if (await runtime.vfs.exists(selectedVfsPath)) {
            setViewerContent(await runtime.vfs.readText(selectedVfsPath));
          }
        }
      })();
    },
    [runtime, selectedVfsPath, solverMode, physicsSnapshot, proSolving, simRunning, stopAndResetPhysics],
  );

  // Seamlessly resume Live or re-run Settle right after the CDT mesher finishes re-slicing!
  useEffect(() => {
    const resume = pendingMeshResumeRef.current;
    if (!resume || mesherRev === 0) return;
    pendingMeshResumeRef.current = null;
    if (resume === 'pro') {
      startProSolve({
        warmStart: false,
        closureOverrides: pendingProClosuresRef.current,
      });
    } else if (runtime.physics) {
      runtime.physics.setMode('interactive');
      let snap = runtime.physics.initializeFromScene({ mode: 'interactive' });
      for (const st of pendingProClosuresRef.current) {
        runtime.physics.setClosureEngaged(st.name, st.engaged);
        if ((st.adjustRangeMm ?? 0) > 1e-3 || st.stackThicknessMm !== undefined) {
          snap = runtime.physics.setClosureAdjustment(
            st.name,
            st.activeOffsetMm ?? 0,
            st.stackThicknessMm,
          );
        }
      }
      if (snap) setPhysicsSnapshot(snap);
      setSimRunning(true);
    }
  }, [mesherRev, runtime, startProSolve]);

  const handleDownloadVfsFile = async (vfsPath: string, filename: string) => {
    if (!(await runtime.vfs.exists(vfsPath))) return;
    const stat = await runtime.vfs.stat(vfsPath);
    const bytes = await runtime.vfs.readBytes(vfsPath);
    const blob = new Blob([new Uint8Array(bytes)], {
      type: stat?.mediaType ?? 'application/octet-stream',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleProposeOverlayEdit = async (evaluatePhysics = false) => {
    setProposalError(null);
    if (evaluatePhysics) setCyberBusy('Running sandboxed What-If Pro AVBD…');
    try {
      await new Promise((r) => setTimeout(r, 10));
      await proposalManager.propose({
        path: '/src/project.lunar',
        summary: `Replace '${searchText}'`,
        search: searchText,
        replace: replaceText,
        evaluatePhysics,
        maxFrames: 95,
      });
      setProposals([...proposalManager.list()]);
      setVfsFiles(await runtime.vfs.walk('/'));
    } catch (error) {
      setProposalError(error instanceof Error ? error.message : String(error));
    } finally {
      setCyberBusy(null);
    }
  };

  const handleDiagnoseFit = async (): Promise<CyberneticFitDiagnosis | null> => {
    setProposalError(null);
    setCyberBusy('Diagnosing physical fit & landmarks…');
    try {
      await new Promise((r) => setTimeout(r, 10));
      const diag = await proposalManager.diagnoseActiveFit({
        ensureSimulated: !physicsSnapshot,
        maxFrames: 110,
      });
      const latestSnap = runtime.physics?.getLastSnapshot();
      if (latestSnap && !physicsSnapshot) setPhysicsSnapshot(latestSnap);
      setFitDiagnosis(diag);
      setVfsFiles(await runtime.vfs.walk('/'));
      return diag;
    } catch (error) {
      setProposalError(error instanceof Error ? error.message : String(error));
      return null;
    } finally {
      setCyberBusy(null);
    }
  };

  const handleTestLeverInSandbox = async (lever: SuggestedControlLever) => {
    setProposalError(null);
    setCyberBusy(`Testing ${lever.paramName ?? lever.propertyName} = ${lever.suggestedValue} in sandbox…`);
    try {
      await new Promise((r) => setTimeout(r, 10));
      await proposalManager.proposeParamPatch({
        paramName: lever.targetKind === 'param' ? lever.paramName : undefined,
        blockType: lever.targetKind === 'block_property' ? lever.blockType : undefined,
        blockName: lever.targetKind === 'block_property' ? lever.blockName : undefined,
        propertyName: lever.targetKind === 'block_property' ? lever.propertyName : undefined,
        value: lever.suggestedValue,
        summary: lever.reason,
        evaluatePhysics: true,
        maxFrames: 95,
      });
      setProposals([...proposalManager.list()]);
      setVfsFiles(await runtime.vfs.walk('/'));
    } catch (error) {
      setProposalError(error instanceof Error ? error.message : String(error));
    } finally {
      setCyberBusy(null);
    }
  };

  const handleEvaluateProposal = async (id: string) => {
    setProposalError(null);
    setCyberBusy(`Evaluating ${id} in Pro AVBD sandbox…`);
    try {
      await new Promise((r) => setTimeout(r, 10));
      await proposalManager.evaluatePhysics(id, { maxFrames: 95 });
      setProposals([...proposalManager.list()]);
      setVfsFiles(await runtime.vfs.walk('/'));
    } catch (error) {
      setProposalError(error instanceof Error ? error.message : String(error));
    } finally {
      setCyberBusy(null);
    }
  };

  const handleRunGradeAudit = async () => {
    setProposalError(null);
    setCyberBusy('Running multi-size ASTM grading audit…');
    try {
      await new Promise((r) => setTimeout(r, 10));
      const hasMannequin = Boolean(runtime.mannequin?.getPrimaryMannequin());
      let report: GradeAuditReport;
      if (hasMannequin) {
        report = await proposalManager.runGradeAudit({
          sizes: ['female-s', 'female-m', 'female-l'],
          gradingStrategy: 'grade',
          maxFrames: 85,
        });
      } else {
        const firstParam = fitDiagnosis?.editableParams.find((p) => p.valueMmOrScalar !== null);
        if (!firstParam || firstParam.valueMmOrScalar === null) {
          throw new Error('Run Diagnose Fit first or add numeric params for parametric sweep.');
        }
        const unit = firstParam.unit ?? '';
        const base = firstParam.valueMmOrScalar;
        report = await proposalManager.runGradeAudit({
          paramSweep: {
            param: firstParam.name,
            values: [`${Math.max(1, base - 4)}${unit}`, `${base}${unit}`, `${base + 4}${unit}`],
          },
          maxFrames: 85,
        });
      }
      setGradeReport(report);
      setVfsFiles(await runtime.vfs.walk('/'));
    } catch (error) {
      setProposalError(error instanceof Error ? error.message : String(error));
    } finally {
      setCyberBusy(null);
    }
  };

  const handleAutoOptimize = async (): Promise<GuardedProposal | null> => {
    setProposalError(null);
    setCyberBusy('Auto-Refining fit in isolated Pro AVBD sandbox…');
    try {
      await new Promise((r) => setTimeout(r, 15));
      const { optimization, proposal } = await proposalManager.autoOptimize({
        targetFitScore: 86,
        maxRounds: 2,
        maxFramesPerEval: 68,
        allowBlockProps: true,
        actor: 'designer',
      });
      setFitDiagnosis(optimization.finalEvaluation.diagnosis);
      setProposals([...proposalManager.list()]);
      setVfsFiles(await runtime.vfs.walk('/'));
      return proposal;
    } catch (error) {
      setProposalError(error instanceof Error ? error.message : String(error));
      return null;
    } finally {
      setCyberBusy(null);
    }
  };

  const handleTestSliderParam = async (
    paramName: string,
    nextValue: string,
    label: string,
    evaluatePhysics = true,
  ): Promise<GuardedProposal | null> => {
    setProposalError(null);
    const summaryText = label.includes('→') ? label : `Adjust ${label} → ${nextValue}`;
    setCyberBusy(`Testing ${summaryText} in sandbox…`);
    try {
      await new Promise((r) => setTimeout(r, 15));
      const prop = await proposalManager.proposeParamPatch({
        paramName,
        value: nextValue,
        summary: summaryText,
        evaluatePhysics,
        maxFrames: 85,
      });
      setProposals([...proposalManager.list()]);
      setVfsFiles(await runtime.vfs.walk('/'));
      return prop;
    } catch (error) {
      setProposalError(error instanceof Error ? error.message : String(error));
      return null;
    } finally {
      setCyberBusy(null);
    }
  };

  const handleDirectPatchParam = useCallback(
    async (
      paramName: string,
      nextValue: string,
      origin: HistoryOrigin = 'user',
      expectedProjectEpoch?: number,
    ) => {
      await runtime.ready;
      let changed = false;
      let persistPromise: Promise<void> = Promise.resolve();
      await runtime.vfs.runExclusiveCommit(async () => {
        if (
          expectedProjectEpoch !== undefined &&
          proposalManager.getProjectEpoch() !== expectedProjectEpoch
        ) {
          throw new Error('EPERM: Queued parameter mutation aborted because the active project switched.');
        }
        const curSource = await runtime.vfs.readText('/src/project.lunar');
        const escaped = paramName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(`(^|\\n)(\\s*param\\s+${escaped}\\s*=\\s*)([^;\\n]+)(;)`);
        if (!regex.test(curSource)) return;
        const nextSource = curSource.replace(regex, `$1$2${nextValue}$4`);
        await runtime.vfs.writeText('/src/project.lunar', nextSource);
        await runtime.lunar.compileFromVfs('/src/project.lunar');
        changed = true;
        setActiveSourceText(nextSource);
        activeSourceTextRef.current = nextSource;
        recordHistory(
          captureSnapshot({ source: curSource }),
          captureSnapshot({ source: nextSource }),
          `${humanizeIdentifier(paramName)} → ${nextValue}`,
          origin,
          `param:${paramName}`,
        );
        persistPromise = persistActiveProjectToOpfs(exampleId, nextSource);
      });
      if (!changed) return;
      stopAndResetPhysics();
      await persistPromise;
      await refreshAll('/src/project.lunar');
    },
    [
      runtime,
      captureSnapshot,
      stopAndResetPhysics,
      persistActiveProjectToOpfs,
      exampleId,
      refreshAll,
      recordHistory,
    ],
  );

  const handleRenderMultiViews = async () => {
    setProposalError(null);
    setCyberBusy('Rendering 4-view strain SVGs to /cybernetic/views…');
    try {
      await new Promise((r) => setTimeout(r, 10));
      const bundle = await proposalManager.renderViews({
        views: ['3/4', 'front', 'side', 'back'],
        mode: 'strain',
        annotateHotspots: true,
      });
      setRenderedViews(bundle);
      setVfsFiles(await runtime.vfs.walk('/'));
    } catch (error) {
      setProposalError(error instanceof Error ? error.message : String(error));
    } finally {
      setCyberBusy(null);
    }
  };

  const handleApplyProposal = async (
    id: string,
    actor: 'designer' | 'agent' = 'designer',
  ): Promise<{ ok: boolean; error?: string }> => {
    setProposalError(null);
    try {
      const targetProp = proposals.find((p) => p.id === id);
      const approvalToken =
        actor === 'designer' && proposalManager.isHumanApprovalTokenRequired()
          ? proposalManager.issueHumanApprovalToken(id)
          : undefined;
      let persistPromise: Promise<void> = Promise.resolve();
      await proposalManager.apply(id, {
        actor,
        approvalToken,
        onCommitted: ({ before, after }) => {
          // Record history and stamp Guest persistence epoch synchronously in exact commit lock order!
          setActiveSourceText(after);
          activeSourceTextRef.current = after;
          recordHistory(
            captureSnapshot({ source: before }),
            captureSnapshot({ source: after }),
            targetProp?.summary ? targetProp.summary : 'Apply Co-Designer Proposal',
            actor === 'agent' ? 'assistant' : 'user',
          );
          persistPromise = persistActiveProjectToOpfs(exampleId, after);
        },
      });
      stopAndResetPhysics();
      setFitDiagnosis(null);
      await persistPromise;
      await refreshAll('/src/project.lunar');
      return { ok: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setProposalError(message);
      return { ok: false, error: message };
    }
  };

  const handleDiscardProposal = (id: string) => {
    proposalManager.discard(id);
    setProposals([...proposalManager.list()]);
  };

  /**
   * Executes live DeepSeek Harness (DSH) native tool commands directly against the
   * active LunarStitch Studio engine (VFS, params, materials, mannequin, Pattern Draft,
   * physics, views, and StudioHistory with origin:'assistant').
   */
  const handleExecuteDshTool = async (command: DshStudioCommand): Promise<unknown> => {
    await runtime.ready;
    const activeIr = runtime.lunar.getActiveIr();
    const action = command.action;

    const STRICT_DIRECT_MUTATION_ACTIONS = new Set([
      'patch_param',
      'grade_pattern_to_body',
      'set_material_preset',
      'set_material_color',
      'patch_material_property',
      'attach_patch',
      'write_lunar_project',
      'set_hardware',
      'edit_draft_node',
      'edit_draft_curve',
      'edit_draft_dart',
      'reset_draft',
      'undo_edit',
      'redo_edit',
      'set_mannequin',
      'place_ornament',
      'update_ornament',
      'remove_ornament',
      'configure_projector',
      'arrange_projector_piece',
      'manage_projector_scars',
    ]);
    const cmdProjectEpoch = proposalManager.getProjectEpoch();
    if (
      STRICT_DIRECT_MUTATION_ACTIONS.has(action) &&
      proposalManager.isHumanApprovalTokenRequired() &&
      !proposalManager.consumeHostDirectWriteToken(
        (command as { hostApprovalToken?: unknown }).hostApprovalToken,
      )
    ) {
      throw new Error(
        `EPERM: Direct assistant mutation '${action}' requires a host-issued approval token while strict approval gating is enabled. Stage a Guarded Proposal instead.`,
      );
    }

    if (action === 'inspect_studio') {
      const src = await runtime.vfs.readText('/src/project.lunar');
      const body = runtime.mannequin?.getPrimaryMannequin() ?? null;
      const fit = runtime.mannequin?.getFitAudit() ?? null;
      const strain = physicsSnapshot?.strainAudit ?? runtime.mannequin?.getStrainAudit() ?? null;
      const walk = runtime.patternEditor?.getSeamWalkAudit() ?? null;
      return {
        exampleId,
        projectName: activeIr?.project.name ?? null,
        activeView: layout.centerView,
        selectedPanel,
        panels: activeIr
          ? Object.values(activeIr.panels).map((p) => ({
              name: p.name,
              shape: p.shape,
              material: p.material,
              widthMm: Number(p.width.toFixed(1)),
              heightMm: Number(p.height.toFixed(1)),
              hasDraftOverrides: runtime.patternEditor?.hasOverrides(p.name) ?? false,
              mirrorPartnerPanel:
                runtime.patternEditor?.getBaseContour(p.name)?.mirrorPartnerPanel ?? null,
              attachedTo: p.surfaceAttachment
                ? {
                    hostPanel: p.surfaceAttachment.hostPanel,
                    xMm: p.surfaceAttachment.xMm,
                    yMm: p.surfaceAttachment.yMm,
                    side: p.surfaceAttachment.side,
                    mode: p.surfaceAttachment.mode,
                    clearanceMm: p.surfaceAttachment.clearanceMm,
                    edges: p.surfaceAttachment.edges,
                  }
                : null,
            }))
          : [],
        materials: activeIr
          ? Object.values(activeIr.materials).map((m) => ({
              name: m.name,
              profileRef: m.profileRef,
              colorHex: linearRgbToHex(m.appearance.baseColorFactor),
              roughnessPct: Math.round(m.appearance.roughnessFactor * 100),
              thicknessMm: m.thickness,
            }))
          : [],
        editableParams: extractEditableParams(src, activeIr).map((p) => ({
          name: p.name,
          rawExpr: p.rawExpr,
          value: p.valueMmOrScalar,
          unit: p.unit,
        })),
        mannequin: body
          ? {
              preset: body.preset,
              measurementsMm: body.measurementsMm,
              arms: armDisplayModeRef.current,
              legs: legDisplayModeRef.current,
              hasCustomOverrides: runtime.mannequin?.hasCustomBodyOverrides() ?? false,
            }
          : null,
        closures: activeIr
          ? Object.values(activeIr.closures ?? {}).map((c) => ({
              name: c.name,
              kind: c.kind,
              initiallyClosed: c.initiallyClosed,
            }))
          : [],
        fitSummary: fit
          ? {
              note: fit.note,
              measurements: fit.measurements.map((z) => ({
                zone: z.zone,
                easeMm: z.easeMm,
                status: z.status,
              })),
            }
          : null,
        peakStretchRatio: strain?.globalMaxStretch ?? null,
        seamWalkSummary: walk
          ? {
              totalSeams: walk.totalSeams,
              matchedCount: walk.matchedCount,
              easeCount: walk.easeCount,
              mismatchCount: walk.mismatchCount,
              maxAbsDeltaMm: walk.maxAbsDeltaMm,
            }
          : null,
        pendingProposals: proposalManager
          .list()
          .filter((p) => p.status === 'pending')
          .map((p) => ({ id: p.id, summary: p.summary })),
        history: {
          canUndo: historyRef.current.canUndo(),
          canRedo: historyRef.current.canRedo(),
          steps: historyRef.current.getEntries().length,
          cursor: historyRef.current.getCursor(),
        },
      };
    }

    if (action === 'inspect_draft') {
      const editor = runtime.patternEditor;
      if (!editor) throw new Error('Pattern Editor plugin is currently disabled.');
      const panelArg =
        typeof command.panel === 'string' && command.panel.trim() ? command.panel.trim() : null;
      return {
        contours: panelArg
          ? { [panelArg]: editor.getEditableContour(panelArg) }
          : editor.getAllEditableContours(),
        seamWalk: editor.getSeamWalkAudit(),
        hasOverrides: editor.hasOverrides(panelArg ?? undefined),
      };
    }

    if (action === 'read_vfs_file') {
      const p = String(command.path ?? '');
      if (!p.startsWith('/')) throw new Error('VFS path must start with /.');
      if (!(await runtime.vfs.exists(p))) throw new Error(`VFS path '${p}' does not exist.`);
      const text = await runtime.vfs.readText(p);
      return {
        path: p,
        truncated: text.length > 16000,
        content: text.slice(0, 16000),
      };
    }

    if (action === 'diagnose_fit') {
      const diag = await handleDiagnoseFit();
      if (!diag) throw new Error('Fit diagnosis failed.');
      return {
        fitScore: diag.fitScore,
        verdict: diag.verdict,
        peakStretchRatio: diag.metrics.globalMaxStretch,
        hotspots: diag.hotspots,
        suggestedLevers: diag.suggestedLevers.slice(0, 6),
        summary: diag.summary,
      };
    }

    if (action === 'propose_param_patch') {
      const paramName = String(command.paramName ?? '').trim();
      const value = String(command.value ?? '').trim();
      const summary =
        typeof command.summary === 'string' && command.summary.trim()
          ? command.summary.trim()
          : `Adjust ${humanizeIdentifier(paramName)} → ${value}`;
      const evalPhys = command.evaluatePhysics !== false;
      const prop = await handleTestSliderParam(paramName, value, summary, evalPhys);
      if (!prop) throw new Error(`Failed to propose ${paramName} = ${value}`);
      return {
        proposalId: prop.id,
        status: prop.status,
        summary: prop.summary,
        compileOk: prop.compile.ok,
        verdict: prop.physicsEvaluation?.deltaFromBaseline?.verdict ?? null,
        physicsSummary: prop.physicsEvaluation?.deltaFromBaseline?.summary ?? null,
        candidateReadyForCut: prop.candidateManifest?.readyForCut ?? null,
        manifestDiff: prop.manifestDiff ?? null,
      };
    }

    if (action === 'patch_param') {
      const paramName = String(command.paramName ?? '').trim();
      const value = String(command.value ?? '').trim();
      await handleDirectPatchParam(paramName, value, 'assistant', cmdProjectEpoch);
      return { ok: true, paramName, value };
    }

    if (action === 'auto_refine_fit') {
      const prop = await handleAutoOptimize();
      if (!prop) throw new Error('Auto-refine fit did not produce a proposal.');
      return {
        proposalId: prop.id,
        status: prop.status,
        summary: prop.summary,
        verdict: prop.physicsEvaluation?.deltaFromBaseline?.verdict ?? null,
        physicsSummary: prop.physicsEvaluation?.deltaFromBaseline?.summary ?? null,
        candidateReadyForCut: prop.candidateManifest?.readyForCut ?? null,
        manifestDiff: prop.manifestDiff ?? null,
      };
    }

    if (action === 'apply_proposal') {
      const pid = String(command.proposalId ?? '').trim();
      const res = await handleApplyProposal(pid, 'agent');
      if (!res.ok) {
        throw new Error(res.error || `Failed to apply proposal '${pid}'.`);
      }
      return { ok: true, appliedProposalId: pid };
    }

    if (action === 'grade_pattern_to_body') {
      await handleGradePatternToBody();
      return { ok: true, gradedToPreset: runtime.mannequin?.getPrimaryMannequin()?.preset ?? null };
    }

    if (
      action === 'edit_draft_node' ||
      action === 'edit_draft_curve' ||
      action === 'edit_draft_dart' ||
      action === 'reset_draft'
    ) {
      const editor = runtime.patternEditor;
      if (!editor) throw new Error('Pattern Editor plugin is disabled.');
      const before = captureSnapshot();
      let label = 'AI Draft Edit';
      let panel = typeof command.panel === 'string' && command.panel.trim() ? command.panel.trim() : '';

      if (action === 'reset_draft') {
        if (panel) {
          editor.clearPanelOverride(panel);
          label = `AI Reset Draft: ${humanizeIdentifier(panel)}`;
        } else {
          editor.clearAllOverrides();
          label = 'AI Reset All Drafts';
        }
      } else {
        const base = editor.getBaseContour(panel);
        const cur = editor.getEditableContour(panel);
        if (!base || !cur) throw new Error(`Unknown draft panel '${panel}'.`);
        const mirror = command.mirror !== false;
        const partnerBase = base.mirrorPartnerPanel
          ? editor.getBaseContour(base.mirrorPartnerPanel)
          : null;

        if (action === 'edit_draft_node') {
          const nodeId = String(command.nodeId ?? '');
          const node = cur.nodes.find((n) => n.id === nodeId);
          if (!node) throw new Error(`Unknown node '${nodeId}' on '${panel}'.`);
          const dx = typeof command.dxMm === 'number' ? command.dxMm : 0;
          const dy = typeof command.dyMm === 'number' ? command.dyMm : 0;
          const next = setAnchorNodePosition(
            base,
            editor.getOverrides(),
            nodeId,
            node.x + dx,
            node.y + dy,
            mirror,
            partnerBase,
          );
          editor.setOverrides(next);
          label = `AI Draft ${humanizeIdentifier(panel)}: ${node.label}`;
        } else if (action === 'edit_draft_curve') {
          const segId = String(command.segmentId ?? '');
          const seg = cur.segments.find((s) => s.id === segId);
          if (!seg) throw new Error(`Unknown segment '${segId}' on '${panel}'.`);
          const dx = typeof command.dxMm === 'number' ? command.dxMm : 0;
          const dy = typeof command.dyMm === 'number' ? command.dyMm : 0;
          const slotRaw = String(command.slot ?? 'c1');
          let next = editor.getOverrides();
          if (slotRaw === 'both') {
            next = setSegmentHandlePosition(base, next, segId, 'c1', seg.c1.x + dx, seg.c1.y + dy, mirror, partnerBase);
            next = setSegmentHandlePosition(base, next, segId, 'c2', seg.c2.x - dx, seg.c2.y + dy, mirror, partnerBase);
          } else {
            const slot: 'c1' | 'c2' = slotRaw === 'c2' ? 'c2' : 'c1';
            const pt = slot === 'c2' ? seg.c2 : seg.c1;
            next = setSegmentHandlePosition(base, next, segId, slot, pt.x + dx, pt.y + dy, mirror, partnerBase);
          }
          editor.setOverrides(next);
          label = `AI Draft ${humanizeIdentifier(panel)}: ${seg.label} curve`;
        } else if (action === 'edit_draft_dart') {
          const dartName = String(command.dartName ?? '');
          const dart = cur.darts.find((d) => d.name === dartName);
          if (!dart) throw new Error(`Unknown dart '${dartName}' on '${panel}'.`);
          const next = setDartGeometryEdit(
            base,
            editor.getOverrides(),
            dartName,
            {
              ...(typeof command.dApexXMm === 'number' ? { targetApexX: dart.apexX + command.dApexXMm } : {}),
              ...(typeof command.dApexYMm === 'number' ? { targetApexY: dart.apexY + command.dApexYMm } : {}),
              ...(typeof command.widthMm === 'number' ? { targetWidthMm: command.widthMm } : {}),
            },
            mirror,
          );
          editor.setOverrides(next);
          label = `AI Draft ${humanizeIdentifier(panel)}: Dart ${humanizeIdentifier(dartName)}`;
        }
      }

      const nextOv = editor.getOverrides();
      setDraftRev((r) => r + 1);
      stopAndResetPhysics();
      await persistDraftOverridesToOpfs(exampleId, nextOv);
      await refreshAll('/src/project.lunar');
      setSceneRev((r) => r + 1);
      recordHistory(before, captureSnapshot({ patternDraftOverrides: nextOv }), label, 'assistant');
      if (panel) setSelectedPanel(panel);
      return {
        ok: true,
        panel: panel || 'all',
        contour: panel ? editor.getEditableContour(panel) : null,
        seamWalk: editor.getSeamWalkAudit(),
      };
    }

    if (action === 'set_material_preset') {
      const presetId = String(command.presetId ?? '');
      const allPresets = [...APPAREL_MATERIAL_PRESETS, ...LEATHER_MATERIAL_PRESETS];
      const preset = allPresets.find((p) => p.id === presetId);
      if (!preset) throw new Error(`Unknown material preset '${presetId}'.`);
      const panelArg =
        typeof command.panel === 'string' && command.panel.trim() ? command.panel.trim() : null;
      const targetMat =
        (panelArg && activeIr?.panels[panelArg]?.material) ||
        (activeIr ? Object.keys(activeIr.materials)[0] : null);
      if (!targetMat) throw new Error('No material available in active project.');
      await handleApplyMaterialPreset(
        targetMat,
        preset,
        command.keepColor !== true,
        panelArg,
        'assistant',
      );
      return { ok: true, preset: preset.label, panel: panelArg ?? 'shared' };
    }

    if (action === 'set_material_color') {
      const hex = String(command.hex ?? '').trim();
      if (!/^#[0-9a-fA-F]{6}$/.test(hex)) {
        throw new Error(`Invalid hex color '${hex}'. Expected #RRGGBB.`);
      }
      const panelArg =
        typeof command.panel === 'string' && command.panel.trim() ? command.panel.trim() : null;
      const matArg =
        typeof command.material === 'string' && command.material.trim()
          ? command.material.trim()
          : null;
      const targetMat =
        (panelArg && activeIr?.panels[panelArg]?.material) ||
        (matArg && activeIr?.materials[matArg] ? matArg : null) ||
        (activeIr ? Object.keys(activeIr.materials)[0] : null);
      if (!targetMat) throw new Error('No material available in active project.');
      await handlePatchActiveMaterial(
        targetMat,
        [{ prop: 'base_color', value: `"${hex.toUpperCase()}"` }],
        panelArg,
        { label: `AI Color → ${hex.toUpperCase()}`, origin: 'assistant', expectedProjectEpoch: cmdProjectEpoch },
      );
      return { ok: true, hex: hex.toUpperCase(), panel: panelArg ?? 'shared', material: targetMat };
    }

    if (action === 'patch_material_property') {
      const prop = String(command.prop ?? '').trim();
      const val = String(command.value ?? '').trim();
      const panelArg =
        typeof command.panel === 'string' && command.panel.trim() ? command.panel.trim() : null;
      const matArg =
        typeof command.material === 'string' && command.material.trim()
          ? command.material.trim()
          : null;
      const targetMat =
        (panelArg && activeIr?.panels[panelArg]?.material) ||
        (matArg && activeIr?.materials[matArg] ? matArg : null) ||
        (activeIr ? Object.keys(activeIr.materials)[0] : null);
      if (!targetMat) throw new Error('No material available.');
      await handlePatchActiveMaterial(targetMat, [{ prop, value: val }], panelArg, {
        label: `AI Material: ${humanizeIdentifier(prop)} → ${val}`,
        origin: 'assistant',
        expectedProjectEpoch: cmdProjectEpoch,
      });
      return { ok: true, prop, value: val, panel: panelArg ?? 'shared' };
    }

    if (action === 'set_mannequin') {
      if (!runtime.mannequin?.getPrimaryMannequin()) {
        throw new Error('This leathercraft project does not use an apparel mannequin.');
      }
      const before = captureSnapshot();
      stopAndResetPhysics();
      if (typeof command.preset === 'string' && MANNEQUIN_PRESETS[command.preset]) {
        runtime.mannequin.setPresetOverride(command.preset);
      }
      const measPatch: Partial<MannequinMeasurementsMm> = {};
      if (typeof command.bustMm === 'number') measPatch.bust = command.bustMm;
      if (typeof command.waistMm === 'number') measPatch.waist = command.waistMm;
      if (typeof command.hipMm === 'number') measPatch.hip = command.hipMm;
      if (typeof command.shoulderWidthMm === 'number') measPatch.shoulderWidth = command.shoulderWidthMm;
      if (typeof command.heightMm === 'number') measPatch.height = command.heightMm;
      if (Object.keys(measPatch).length > 0) {
        runtime.mannequin.setMeasurementOverrides(measPatch);
      }
      let nextArms = armDisplayModeRef.current;
      if (command.arms === 'off' || command.arms === 'half' || command.arms === 'full') {
        nextArms = command.arms;
        setArmDisplayMode(nextArms);
      }
      let nextLegs = legDisplayModeRef.current;
      if (command.legs === 'off') {
        nextLegs = 'off';
        setLegDisplayMode(nextLegs);
      } else if (command.legs === 'half' || command.legs === 'full' || command.legs === 'trouser') {
        nextLegs = 'half';
        setLegDisplayMode(nextLegs);
      }
      setSceneRev((r) => r + 1);
      recordHistory(
        before,
        captureSnapshot({ armDisplayMode: nextArms, legDisplayMode: nextLegs }),
        `AI Body Form → ${runtime.mannequin.getPrimaryMannequin()?.preset.toUpperCase() ?? 'Custom'}`,
        'assistant',
      );
      const updatedBody = runtime.mannequin.getPrimaryMannequin();
      return {
        ok: true,
        preset: updatedBody?.preset ?? null,
        measurementsMm: updatedBody?.measurementsMm ?? null,
        arms: nextArms,
        legs: nextLegs,
        fitAudit: runtime.mannequin.getFitAudit(),
      };
    }

    if (action === 'attach_patch') {
      const op = String(command.op ?? '').trim().toLowerCase();
      const rawName = String(command.name ?? '').trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(rawName)) {
        throw new Error(`Invalid patch panel name '${rawName}' (use snake_case identifier).`);
      }
      const before = captureSnapshot();
      const src = await runtime.vfs.readText('/src/project.lunar');

      const findBlockRange = (
        text: string,
        keyword: string,
        blockName: string,
      ): { start: number; end: number } | null => {
        const re = new RegExp(`\\b${keyword}\\s+${blockName}\\s*\\{`, 'g');
        const m = re.exec(text);
        if (!m) return null;
        let depth = 0;
        let idx = m.index + m[0].length - 1;
        while (idx < text.length) {
          const ch = text[idx];
          if (ch === '{') depth += 1;
          else if (ch === '}') {
            depth -= 1;
            if (depth === 0) {
              let start = m.index;
              while (start > 0 && (text[start - 1] === ' ' || text[start - 1] === '\t')) start -= 1;
              let end = idx + 1;
              while (end < text.length && (text[end] === '\r' || text[end] === '\n')) end += 1;
              return { start, end };
            }
          }
          idx += 1;
        }
        return null;
      };

      let nextSrc = src;
      let label = `AI Patch: ${humanizeIdentifier(rawName)}`;

      if (op === 'remove') {
        const range = findBlockRange(nextSrc, 'panel', rawName);
        if (!range) throw new Error(`Panel '${rawName}' not found in /src/project.lunar.`);
        nextSrc = nextSrc.slice(0, range.start) + nextSrc.slice(range.end);
        label = `AI Remove Patch: ${humanizeIdentifier(rawName)}`;
      } else if (op === 'add' || op === 'update') {
        const existingPanel = activeIr?.panels[rawName];
        const existingAtt = existingPanel?.surfaceAttachment;
        const hostName =
          typeof command.hostPanel === 'string' && command.hostPanel.trim()
            ? command.hostPanel.trim()
            : existingAtt?.hostPanel ?? '';
        const host = activeIr?.panels[hostName];
        if (!host) {
          throw new Error(`attach_patch requires a valid hostPanel (got '${hostName}').`);
        }

        const shape =
          command.shape === 'pocket_bag' || command.shape === 'rounded_rect' || command.shape === 'rect'
            ? command.shape
            : existingPanel?.shape === 'pocket_bag' ||
                existingPanel?.shape === 'rounded_rect' ||
                existingPanel?.shape === 'rect'
              ? existingPanel.shape
              : 'pocket_bag';
        const widthMm =
          typeof command.widthMm === 'number' && Number.isFinite(command.widthMm)
            ? Math.max(40, Math.min(320, command.widthMm))
            : existingPanel?.width ?? 124;
        const heightMm =
          typeof command.heightMm === 'number' && Number.isFinite(command.heightMm)
            ? Math.max(40, Math.min(360, command.heightMm))
            : existingPanel?.height ?? 142;
        const cornerRadiusMm =
          typeof command.cornerRadiusMm === 'number' && Number.isFinite(command.cornerRadiusMm)
            ? Math.max(0, Math.min(60, command.cornerRadiusMm))
            : shape === 'pocket_bag'
              ? 14
              : shape === 'rounded_rect'
                ? 10
                : 0;
        const attachXMm =
          typeof command.attachXMm === 'number' && Number.isFinite(command.attachXMm)
            ? command.attachXMm
            : existingAtt?.xMm ?? Number((host.width * 0.5).toFixed(1));
        const attachYMm =
          typeof command.attachYMm === 'number' && Number.isFinite(command.attachYMm)
            ? command.attachYMm
            : existingAtt?.yMm ??
              Number((host.height * (shape === 'pocket_bag' ? 0.72 : 0.45)).toFixed(1));
        const attachSide =
          command.attachSide === 'inner' || command.attachSide === 'outer'
            ? command.attachSide
            : existingAtt?.side ?? 'outer';
        const attachMode =
          command.attachMode === 'bonded' || command.attachMode === 'drape'
            ? command.attachMode
            : existingAtt?.mode ?? (shape === 'pocket_bag' ? 'drape' : 'bonded');
        const clearanceMm =
          typeof command.clearanceMm === 'number' && Number.isFinite(command.clearanceMm)
            ? Math.max(1.4, Math.min(6.0, command.clearanceMm))
            : existingAtt?.clearanceMm ?? (attachMode === 'bonded' ? 2.6 : undefined);
        const rawEdges = Array.isArray(command.attachEdges)
          ? command.attachEdges.map((e) => String(e).trim()).filter(Boolean)
          : existingAtt?.edges ??
            (shape === 'pocket_bag'
              ? ['side_left', 'bottom_curve', 'side_right']
              : attachMode === 'bonded'
                ? ['left', 'bottom', 'right', 'top']
                : ['left', 'bottom', 'right']);

        const partName =
          existingPanel?.part ?? host.part ?? Object.keys(activeIr?.parts ?? {})[0] ?? 'shell';
        const firstThread =
          existingAtt?.thread ?? Object.keys(activeIr?.threads ?? {})[0] ?? undefined;
        let matName = existingPanel?.material ?? host.material;

        // Optional dedicated contrast material when colorHex is provided
        const colorHex =
          typeof command.colorHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(command.colorHex.trim())
            ? command.colorHex.trim().toUpperCase()
            : null;
        if (colorHex) {
          const patchMatName = `${rawName}_mat`;
          const hostMat = activeIr?.materials[host.material];
          const profileRef = hostMat?.profileRef ?? 'fabric.linen-medium@1';
          const matBlock = `  material ${patchMatName} {\n    profile = "${profileRef}";\n    base_color = "${colorHex}";\n  }\n\n`;
          const existingMatRange = findBlockRange(nextSrc, 'material', patchMatName);
          if (existingMatRange) {
            nextSrc =
              nextSrc.slice(0, existingMatRange.start) +
              matBlock +
              nextSrc.slice(existingMatRange.end);
          } else {
            const firstPanelIdx = nextSrc.search(/\bpanel\s+[A-Za-z_]/);
            const insertMatAt = firstPanelIdx >= 0 ? firstPanelIdx : nextSrc.lastIndexOf('}');
            nextSrc = nextSrc.slice(0, insertMatAt) + matBlock + nextSrc.slice(insertMatAt);
          }
          matName = patchMatName;
        }

        // Compute clean non-overlapping 2D cutting-sheet coordinates above existing panels
        let sheetMaxY = 0;
        let sheetNextX = 20;
        for (const p of Object.values(activeIr?.panels ?? {})) {
          if (p.name === rawName) continue;
          const topY = p.y + p.height + (p.seamAllowanceMm ?? 10);
          if (topY > sheetMaxY) sheetMaxY = topY;
          if (p.surfaceAttachment) {
            sheetNextX = Math.max(sheetNextX, p.x + p.width + 60);
          }
        }
        const originXMm = existingPanel ? Math.round(existingPanel.x) : Math.round(sheetNextX);
        const originYMm = existingPanel ? Math.round(existingPanel.y) : Math.round(sheetMaxY + 45);

        const dimLine =
          shape === 'pocket_bag'
            ? `    width = ${widthMm.toFixed(1)}mm;\n    depth = ${heightMm.toFixed(1)}mm;\n    corner_radius = ${cornerRadiusMm.toFixed(1)}mm;`
            : shape === 'rounded_rect'
              ? `    width = ${widthMm.toFixed(1)}mm;\n    height = ${heightMm.toFixed(1)}mm;\n    corner_radius = ${cornerRadiusMm.toFixed(1)}mm;`
              : `    width = ${widthMm.toFixed(1)}mm;\n    height = ${heightMm.toFixed(1)}mm;`;

        const panelBlock = [
          `  panel ${rawName} {`,
          `    shape = ${shape};`,
          `    part = ${partName};`,
          `    material = ${matName};`,
          dimLine,
          `    seam_allowance = ${shape === 'pocket_bag' ? 10 : 8}mm;`,
          `    origin_x = ${originXMm}mm;`,
          `    origin_y = ${originYMm}mm;`,
          `    attach_to = ${host.name};`,
          `    attach_x = ${attachXMm.toFixed(1)}mm;`,
          `    attach_y = ${attachYMm.toFixed(1)}mm;`,
          `    attach_side = ${attachSide};`,
          `    attach_mode = ${attachMode};`,
          ...(clearanceMm !== undefined ? [`    attach_clearance = ${clearanceMm.toFixed(1)}mm;`] : []),
          ...(rawEdges.length > 0 ? [`    attach_edges = [${rawEdges.join(', ')}];`] : []),
          ...(firstThread ? [`    attach_thread = ${firstThread};`, `    attach_pitch = 2.6mm;`] : []),
          `  }\n\n`,
        ].join('\n');

        const existingRange = findBlockRange(nextSrc, 'panel', rawName);
        if (existingRange) {
          nextSrc = nextSrc.slice(0, existingRange.start) + panelBlock + nextSrc.slice(existingRange.end);
          label = `AI Update Patch: ${humanizeIdentifier(rawName)}`;
        } else {
          const insertAt = nextSrc.lastIndexOf('}');
          if (insertAt < 0) throw new Error('Malformed project.lunar missing closing brace.');
          nextSrc = nextSrc.slice(0, insertAt) + '\n' + panelBlock + nextSrc.slice(insertAt);
          label = `AI Add Patch: ${humanizeIdentifier(rawName)} on ${humanizeIdentifier(host.name)}`;
        }
      } else {
        throw new Error(`Unsupported attach_patch op '${op}' (use add, update, or remove).`);
      }

      stopAndResetPhysics();
      await runtime.vfs.writeText('/src/project.lunar', nextSrc);
      const compiled = await runtime.lunar.compileFromVfs('/src/project.lunar');
      if (!compiled.ok || !compiled.ir) {
        await runtime.vfs.writeText('/src/project.lunar', before.source);
        await runtime.lunar.compileFromVfs('/src/project.lunar');
        return {
          ok: false,
          error: 'attach_patch compilation failed; previous project preserved.',
          diagnostics: compiled.diagnostics,
        };
      }
      setActiveSourceText(nextSrc);
      await persistActiveProjectToOpfs(exampleId, nextSrc);
      await refreshAll('/src/project.lunar');
      recordHistory(before, captureSnapshot({ source: nextSrc }), label, 'assistant');
      const attachedPanel = compiled.ir.panels[rawName];
      return {
        ok: true,
        op,
        panel: rawName,
        panelCount: Object.keys(compiled.ir.panels).length,
        surfaceAttachment: attachedPanel?.surfaceAttachment ?? null,
      };
    }

    if (action === 'write_lunar_project') {
      const nextSource = typeof command.source === 'string' ? command.source.trim() : '';
      const projectLabel =
        typeof command.projectLabel === 'string' && command.projectLabel.trim()
          ? command.projectLabel.trim()
          : 'AI Authored Design';
      if (!nextSource) {
        throw new Error('write_lunar_project requires non-empty .lunar DSL source.');
      }
      const before = captureSnapshot();
      stopAndResetPhysics();
      await runtime.vfs.writeText('/src/project.lunar', nextSource + '\n');
      const compiled = await runtime.lunar.compileFromVfs('/src/project.lunar');
      if (!compiled.ok || !compiled.ir) {
        // Atomic rollback so failed AI drafts never corrupt the designer's live canvas
        await runtime.vfs.writeText('/src/project.lunar', before.source);
        await runtime.lunar.compileFromVfs('/src/project.lunar');
        return {
          ok: false,
          error: 'Compilation failed — inspect diagnostics, fix the .lunar source, and retry write_lunar_project.',
          diagnostics: compiled.diagnostics,
        };
      }

      // Clear stale overrides/ornaments from the previous workspace so the new project loads cleanly
      runtime.mannequin?.setPresetOverride(null);
      runtime.mannequin?.resetMeasurementOverrides();
      const emptyDraft = createEmptyDraftOverrides();
      const emptyEmb = createEmptyEmbellishmentState();
      runtime.patternEditor?.setOverrides(emptyDraft);
      setDraftRev((r) => r + 1);
      runtime.embellishment?.setState(emptyEmb);
      setOrnamentRev((r) => r + 1);
      setSelectedOrnamentId(null);
      setPinOrnamentTarget(null);
      setSelectedPanel(null);
      setSelectedClosureName(null);
      setActiveSourceText(nextSource + '\n');

      const compiledBody = runtime.mannequin?.getPrimaryMannequin();
      const nextArms: MannequinArmMode =
        command.arms === 'off' || command.arms === 'half' || command.arms === 'full'
          ? command.arms
          : (compiledBody?.defaultArmMode ?? 'off');
      const nextLegs: MannequinLegMode =
        command.legs === 'off'
          ? 'off'
          : command.legs === 'half' || command.legs === 'full' || command.legs === 'trouser'
            ? 'half'
            : (compiledBody?.defaultLegMode ?? 'off');
      skipNextDefaultArmResetRef.current = true;
      setArmDisplayMode(nextArms);
      setLegDisplayMode(nextLegs);

      const newPanels = Object.values(compiled.ir.panels);
      if (runtime.projector && newPanels.length > 0) {
        runtime.projector.resetNestForPieces(
          newPanels.map((p) => ({
            panelName: p.name,
            widthMm: Math.max(20, p.width),
            heightMm: Math.max(20, p.height),
          })),
        );
        setProjectorNest(runtime.projector.getNestState());
        setProjectorRev((r) => r + 1);
      }

      if (layout.centerView === 'draft') {
        updateLayout({ centerView: 'split' });
      }
      setSceneRev((r) => r + 1);
      await refreshAll('/src/project.lunar');

      const after = captureSnapshot({
        source: nextSource + '\n',
        mannequinPreset: null,
        mannequinMeasurements: {},
        armDisplayMode: nextArms,
        legDisplayMode: nextLegs,
        patternDraftOverrides: emptyDraft,
        embellishments: emptyEmb,
      });
      recordHistory(before, after, `AI Created Project: ${projectLabel}`, 'assistant');
      void persistActiveGuestState({
        source: nextSource + '\n',
        mannequinPreset: null,
        mannequinMeasurements: {},
        armDisplayMode: nextArms,
        legDisplayMode: nextLegs,
        patternDraftOverrides: emptyDraft,
        embellishments: emptyEmb,
      });

      const simChoice =
        command.simulate === 'none' || command.simulate === 'pro' ? command.simulate : 'live';
      if (newPanels.length > 0 && simChoice === 'live') {
        setSolverMode('interactive');
        runtime.physics?.setMode('interactive');
        const snap = runtime.physics?.initializeFromScene({ mode: 'interactive' });
        if (snap) setPhysicsSnapshot(snap);
        setSimRunning(true);
      } else if (newPanels.length > 0 && simChoice === 'pro') {
        startProSolve();
      }

      const seamAudit = runtime.mannequin?.getSeamAudit();
      const collisionAudit = runtime.mannequin?.getCollisionAudit();
      return {
        ok: true,
        projectName: compiled.ir.project.name || projectLabel,
        panelCount: newPanels.length,
        panels: newPanels.map((p) => ({
          name: p.name,
          shape: p.shape,
          widthMm: Number(p.width.toFixed(1)),
          heightMm: Number(p.height.toFixed(1)),
          bodyZone: p.bodyPlacement?.zone ?? null,
        })),
        seamCount: Object.keys(compiled.ir.seams).length,
        mannequin: compiledBody
          ? { preset: compiledBody.preset, arms: nextArms, legs: nextLegs }
          : null,
        collisionFree: collisionAudit?.collisionFree ?? true,
        maxSeamGapMm: seamAudit?.globalMaxGapMm ?? 0,
        fitAudit: runtime.mannequin?.getFitAudit() ?? null,
        diagnostics: compiled.diagnostics,
        simulated: newPanels.length > 0 ? simChoice : 'none',
      };
    }

    if (action === 'set_hardware') {
      if (command.closureKind === 'magnetic_snap' || command.closureKind === 'tuck_lock') {
        await handleSwitchAllClosureKind(command.closureKind);
      }
      if (command.toggleClosures === true) {
        handleToggleClosures();
      }
      return { ok: true };
    }

    if (action === 'set_studio_view') {
      if (
        command.view === 'split' ||
        command.view === '3d' ||
        command.view === '2d' ||
        (command.view === 'draft' && pluginState.patternEditor)
      ) {
        updateLayout({ centerView: command.view });
      }
      if (typeof command.projectorPanel === 'boolean' && pluginState.projector) {
        updateLayout({
          projectorOpen: command.projectorPanel,
          ...(command.projectorPanel ? {} : { projectorExpanded: false }),
        });
      }
      if (typeof command.selectPanel === 'string' && activeIr?.panels[command.selectPanel]) {
        handleSelectPanelInteractive(command.selectPanel);
      }
      if (command.simulate === 'live') {
        setSolverMode('interactive');
        runtime.physics?.setMode('interactive');
        if (!runtime.physics?.getLastSnapshot()) {
          const snap = runtime.physics?.initializeFromScene({ mode: 'interactive' });
          if (snap) setPhysicsSnapshot(snap);
        }
        setSimRunning(true);
      } else if (command.simulate === 'pro') {
        startProSolve();
      } else if (command.simulate === 'reset') {
        handleResetSim();
      }
      return {
        ok: true,
        view: command.view ?? layout.centerView,
        projectorPanel:
          typeof command.projectorPanel === 'boolean'
            ? command.projectorPanel
            : layout.projectorOpen,
        selectedPanel: command.selectPanel ?? selectedPanel,
      };
    }

    if (action === 'list_ornaments') {
      const emb = runtime.embellishment;
      if (!emb) throw new Error('Embellishment plugin is currently disabled.');
      return {
        catalog: BUILTIN_ORNAMENT_CATALOG,
        placements: emb.listPlacements(),
        customAssets: emb.listCustomAssets().map((a) => ({
          id: a.id,
          name: a.name,
          fileName: a.fileName,
          triangleCount: a.triangleCount,
        })),
      };
    }

    if (action === 'place_ornament') {
      const emb = runtime.embellishment;
      if (!emb) throw new Error('Embellishment plugin is currently disabled.');
      const panelArg = String(command.panel ?? '').trim();
      const spot = computeDefaultOrnamentSpot(panelArg || null);
      if (!spot) throw new Error('No compiled panels available for placing ornaments.');
      if (panelArg && activeIr && !activeIr.panels[panelArg]) {
        throw new Error(
          `Unknown panel '${panelArg}'. Available panels: ${Object.keys(activeIr.panels).join(', ')}`,
        );
      }
      const before = captureSnapshot();
      const assetId =
        typeof command.assetId === 'string' && command.assetId.trim()
          ? command.assetId.trim()
          : undefined;
      const presetId = (
        typeof command.presetId === 'string' && command.presetId.trim()
          ? command.presetId.trim()
          : 'sculpted_rosette'
      ) as BuiltinOrnamentId;
      const placement = emb.addPlacement({
        panel: panelArg || spot.panel,
        kind: assetId ? 'stl' : 'builtin',
        ...(assetId ? { assetId } : { presetId }),
        name: typeof command.name === 'string' ? command.name : undefined,
        localXMm: typeof command.localXMm === 'number' ? command.localXMm : spot.localXMm,
        localYMm: typeof command.localYMm === 'number' ? command.localYMm : spot.localYMm,
        sizeMm: typeof command.sizeMm === 'number' ? command.sizeMm : undefined,
        rotationDeg: typeof command.rotationDeg === 'number' ? command.rotationDeg : undefined,
        finish: typeof command.finish === 'string' ? (command.finish as OrnamentFinish) : undefined,
        colorHex: typeof command.colorHex === 'string' ? command.colorHex : undefined,
        massGrams: typeof command.massGrams === 'number' ? command.massGrams : undefined,
        mountKind:
          typeof command.mountKind === 'string' ? (command.mountKind as OrnamentMountKind) : undefined,
        presetParams:
          typeof command.petals === 'number' ||
          typeof command.layers === 'number' ||
          typeof command.bloom === 'number'
            ? {
                ...(typeof command.petals === 'number' ? { petals: command.petals } : {}),
                ...(typeof command.layers === 'number' ? { layers: command.layers } : {}),
                ...(typeof command.bloom === 'number' ? { bloom: command.bloom } : {}),
              }
            : undefined,
      });
      const nextState = emb.getState();
      setSelectedOrnamentId(placement.id);
      await persistEmbellishmentsToOpfs(exampleId, nextState);
      await refreshOrnamentVfsAndSvg();
      recordHistory(
        before,
        captureSnapshot({ embellishments: nextState }),
        `AI Pin ${placement.name} on ${humanizeIdentifier(placement.panel)}`,
        'assistant',
      );
      return { ok: true, placement };
    }

    if (action === 'update_ornament') {
      const emb = runtime.embellishment;
      if (!emb) throw new Error('Embellishment plugin is currently disabled.');
      const id = String(command.id ?? '').trim();
      const before = captureSnapshot();
      const updated = emb.updatePlacement(id, {
        ...(typeof command.panel === 'string' ? { panel: command.panel } : {}),
        ...(typeof command.localXMm === 'number' ? { localXMm: command.localXMm } : {}),
        ...(typeof command.localYMm === 'number' ? { localYMm: command.localYMm } : {}),
        ...(typeof command.sizeMm === 'number' ? { sizeMm: command.sizeMm } : {}),
        ...(typeof command.rotationDeg === 'number' ? { rotationDeg: command.rotationDeg } : {}),
        ...(typeof command.finish === 'string' ? { finish: command.finish as OrnamentFinish } : {}),
        ...(typeof command.colorHex === 'string' ? { colorHex: command.colorHex } : {}),
        ...(typeof command.massGrams === 'number' ? { massGrams: command.massGrams } : {}),
        ...(typeof command.mountKind === 'string'
          ? { mountKind: command.mountKind as OrnamentMountKind }
          : {}),
        ...(typeof command.petals === 'number' ||
        typeof command.layers === 'number' ||
        typeof command.bloom === 'number'
          ? {
              presetParams: {
                ...(typeof command.petals === 'number' ? { petals: command.petals } : {}),
                ...(typeof command.layers === 'number' ? { layers: command.layers } : {}),
                ...(typeof command.bloom === 'number' ? { bloom: command.bloom } : {}),
              },
            }
          : {}),
      });
      if (!updated) throw new Error(`Unknown ornament placement '${id}'.`);
      const nextState = emb.getState();
      await persistEmbellishmentsToOpfs(exampleId, nextState);
      await refreshOrnamentVfsAndSvg();
      recordHistory(
        before,
        captureSnapshot({ embellishments: nextState }),
        `AI Update ${updated.name}`,
        'assistant',
      );
      return { ok: true, placement: updated };
    }

    if (action === 'remove_ornament') {
      const emb = runtime.embellishment;
      if (!emb) throw new Error('Embellishment plugin is currently disabled.');
      const before = captureSnapshot();
      if (command.clearAll === true) {
        emb.clearPlacements();
        setSelectedOrnamentId(null);
      } else {
        const id = String(command.id ?? '').trim();
        if (!emb.removePlacement(id)) throw new Error(`Unknown ornament placement '${id}'.`);
        if (selectedOrnamentId === id) setSelectedOrnamentId(null);
      }
      const nextState = emb.getState();
      await persistEmbellishmentsToOpfs(exampleId, nextState);
      await refreshOrnamentVfsAndSvg();
      recordHistory(
        before,
        captureSnapshot({ embellishments: nextState }),
        command.clearAll === true ? 'AI Clear Ornaments' : 'AI Remove Ornament',
        'assistant',
      );
      return { ok: true, remaining: nextState.placements.length };
    }

    if (action === 'inspect_projector') {
      const proj = runtime.projector;
      if (!proj) throw new Error('Projector plugin is currently disabled.');
      const cal = projectorCalibrationRef.current;
      const nest = projectorNestRef.current;
      const refVp = cal.calibratedViewport ?? { width: 1920, height: 1080 };
      const evalRes = proj.evaluateForViewport(refVp.width, refVp.height);
      const piecesSummary = projectorScene.pieces.map((p) => {
        const pl = nest.pieces[p.panelName] ?? null;
        const overlappingScars =
          pl && !pl.hidden
            ? nest.scars
                .filter((sc) =>
                  doesOrientedRectOverlapCircle(
                    p.widthMm,
                    p.heightMm,
                    pl.xMm,
                    pl.yMm,
                    pl.rotationDeg,
                    sc.xMm,
                    sc.yMm,
                    sc.radiusMm,
                  ),
                )
                .map((sc) => sc.id)
            : [];
        return {
          panelName: p.panelName,
          label: p.label,
          widthMm: p.widthMm,
          heightMm: p.heightMm,
          placement: pl,
          overlappingScars,
        };
      });
      return {
        panelOpen: layout.projectorOpen,
        panelExpanded: layout.projectorExpanded,
        externalWindows: projectorPopoutInfoRef.current,
        calibration: {
          presetId: cal.presetId,
          matWidthMm: cal.matWidthMm,
          matHeightMm: cal.matHeightMm,
          unit: cal.unit,
          calibratedAt: cal.calibratedAt,
          valid: evalRes.quality.valid,
        },
        display: {
          focusedPanel: nest.focusedPanel ?? null,
          panXMm: nest.panXMm ?? 0,
          panYMm: nest.panYMm ?? 0,
          theme: nest.theme,
          lineWidthPx: nest.lineWidthPx,
          showRulerGrid: nest.showRulerGrid,
          seamMatchColors: nest.seamMatchColors,
          grainLock: nest.grainLock,
          visibleLayers: nest.visibleLayers,
        },
        scars: nest.scars,
        pieces: piecesSummary,
      };
    }

    if (action === 'configure_projector') {
      if (!runtime.projector) throw new Error('Projector plugin is currently disabled.');
      const nextCal: ProjectorCalibration = structuredClone(projectorCalibrationRef.current);
      let calChanged = false;
      if (typeof command.presetId === 'string') {
        const preset = CUTTING_MAT_PRESETS.find((p) => p.id === command.presetId);
        if (preset) {
          nextCal.presetId = preset.id;
          nextCal.matWidthMm = preset.widthMm;
          nextCal.matHeightMm = preset.heightMm;
          nextCal.unit = preset.defaultUnit;
          calChanged = true;
        }
      }
      if (typeof command.matWidthMm === 'number' && Number.isFinite(command.matWidthMm)) {
        nextCal.matWidthMm = Math.max(80, Math.min(3000, command.matWidthMm));
        nextCal.presetId = 'custom';
        calChanged = true;
      }
      if (typeof command.matHeightMm === 'number' && Number.isFinite(command.matHeightMm)) {
        nextCal.matHeightMm = Math.max(80, Math.min(3000, command.matHeightMm));
        nextCal.presetId = 'custom';
        calChanged = true;
      }
      if (command.unit === 'mm' || command.unit === 'in') {
        nextCal.unit = command.unit;
        calChanged = true;
      }
      if (calChanged) {
        handleChangeProjectorCalibration(nextCal);
      }

      const nextNest: ProjectorNestState = structuredClone(projectorNestRef.current);
      let nestChanged = false;
      const availablePanelNames = projectorScene.pieces.map((p) => p.panelName);
      if (typeof command.focusPiece === 'string') {
        const target = command.focusPiece.trim();
        nextNest.focusedPanel = !target || target.toLowerCase() === 'all' ? null : target;
        nextNest.panXMm = 0;
        nextNest.panYMm = 0;
        nestChanged = true;
      } else if (command.stepPiece === 'next' || command.stepPiece === 'prev') {
        const dir = command.stepPiece === 'next' ? 1 : -1;
        if (availablePanelNames.length > 0) {
          const cur = nextNest.focusedPanel ?? null;
          if (!cur) {
            nextNest.focusedPanel =
              dir > 0 ? availablePanelNames[0] : availablePanelNames[availablePanelNames.length - 1];
          } else {
            const idx = availablePanelNames.indexOf(cur);
            const nextIdx = idx + dir;
            nextNest.focusedPanel =
              nextIdx < 0 || nextIdx >= availablePanelNames.length
                ? null
                : availablePanelNames[nextIdx];
          }
          nextNest.panXMm = 0;
          nextNest.panYMm = 0;
          nestChanged = true;
        }
      }
      if (typeof command.panXMm === 'number' && Number.isFinite(command.panXMm)) {
        nextNest.panXMm = Number(command.panXMm.toFixed(1));
        nestChanged = true;
      }
      if (typeof command.panYMm === 'number' && Number.isFinite(command.panYMm)) {
        nextNest.panYMm = Number(command.panYMm.toFixed(1));
        nestChanged = true;
      }
      if (
        command.theme === 'dark-fabric' ||
        command.theme === 'light-fabric' ||
        command.theme === 'blueprint-cyan'
      ) {
        nextNest.theme = command.theme as ProjectorContrastTheme;
        nestChanged = true;
      }
      if (typeof command.lineWidthPx === 'number' && Number.isFinite(command.lineWidthPx)) {
        nextNest.lineWidthPx = Math.max(1, Math.min(6, command.lineWidthPx));
        nestChanged = true;
      }
      if (typeof command.showRulerGrid === 'boolean') {
        nextNest.showRulerGrid = command.showRulerGrid;
        nestChanged = true;
      }
      if (typeof command.seamMatchColors === 'boolean') {
        nextNest.seamMatchColors = command.seamMatchColors;
        nestChanged = true;
      }
      if (typeof command.grainLock === 'boolean') {
        nextNest.grainLock = command.grainLock;
        nestChanged = true;
      }
      if (command.layerToggles && typeof command.layerToggles === 'object') {
        for (const [k, v] of Object.entries(command.layerToggles as Record<string, unknown>)) {
          if (typeof v === 'boolean') {
            nextNest.visibleLayers[k] = v;
            nestChanged = true;
          }
        }
      }
      if (nestChanged) {
        handleChangeProjectorNest(nextNest);
      }
      if (typeof command.openPanel === 'boolean') {
        updateLayout({
          projectorOpen: command.openPanel,
          ...(command.openPanel ? {} : { projectorExpanded: false }),
        });
      }
      return {
        ok: true,
        calibration: calChanged ? nextCal : projectorCalibrationRef.current,
        display: {
          focusedPanel: nextNest.focusedPanel ?? null,
          panXMm: nextNest.panXMm ?? 0,
          panYMm: nextNest.panYMm ?? 0,
          theme: nextNest.theme,
          lineWidthPx: nextNest.lineWidthPx,
          showRulerGrid: nextNest.showRulerGrid,
          seamMatchColors: nextNest.seamMatchColors,
          grainLock: nextNest.grainLock,
        },
        panelOpen:
          typeof command.openPanel === 'boolean' ? command.openPanel : layout.projectorOpen,
      };
    }

    if (action === 'arrange_projector_piece') {
      if (!runtime.projector) throw new Error('Projector plugin is currently disabled.');
      const cal = projectorCalibrationRef.current;
      const nextNest: ProjectorNestState = structuredClone(projectorNestRef.current);

      if (command.autoNest === true) {
        nextNest.pieces = computeAutoNestLayout(
          projectorScene.pieces.map((p) => ({
            panelName: p.panelName,
            widthMm: p.widthMm,
            heightMm: p.heightMm,
          })),
          cal.matWidthMm,
          cal.matHeightMm,
        );
      }

      if (typeof command.panel === 'string' && command.panel.trim()) {
        const panel = command.panel.trim();
        const prev = nextNest.pieces[panel] ?? {
          xMm: cal.matWidthMm * 0.5,
          yMm: cal.matHeightMm * 0.5,
          rotationDeg: 0,
          mirrorX: false,
          mirrorY: false,
          hidden: false,
        };
        nextNest.pieces[panel] = {
          ...prev,
          ...(typeof command.xMm === 'number'
            ? { xMm: Number(command.xMm.toFixed(1)) }
            : typeof command.dxMm === 'number'
              ? { xMm: Number((prev.xMm + command.dxMm).toFixed(1)) }
              : {}),
          ...(typeof command.yMm === 'number'
            ? { yMm: Number(command.yMm.toFixed(1)) }
            : typeof command.dyMm === 'number'
              ? { yMm: Number((prev.yMm + command.dyMm).toFixed(1)) }
              : {}),
          ...(typeof command.rotationDeg === 'number'
            ? { rotationDeg: ((command.rotationDeg % 360) + 360) % 360 }
            : {}),
          ...(typeof command.mirrorX === 'boolean' ? { mirrorX: command.mirrorX } : {}),
          ...(typeof command.mirrorY === 'boolean' ? { mirrorY: command.mirrorY } : {}),
          ...(typeof command.hidden === 'boolean' ? { hidden: command.hidden } : {}),
        };
      }

      const shiftedPanels: string[] = [];
      if (command.avoidScars === true && nextNest.scars.length > 0) {
        for (const piece of projectorScene.pieces) {
          const pl = nextNest.pieces[piece.panelName];
          if (!pl || pl.hidden) continue;
          let moved = false;
          for (const scar of nextNest.scars) {
            const shifted = computeOrientedRectScarAvoidanceShift(
              piece.widthMm,
              piece.heightMm,
              pl.xMm,
              pl.yMm,
              pl.rotationDeg,
              scar,
              cal.matWidthMm,
              cal.matHeightMm,
            );
            if (shifted) {
              pl.xMm = shifted.xMm;
              pl.yMm = shifted.yMm;
              moved = true;
            }
          }
          if (moved) shiftedPanels.push(piece.panelName);
        }
      }

      handleChangeProjectorNest(nextNest);
      return {
        ok: true,
        autoNested: command.autoNest === true,
        shiftedToAvoidScars: shiftedPanels,
        panel: typeof command.panel === 'string' ? command.panel : undefined,
        placement:
          typeof command.panel === 'string' ? nextNest.pieces[command.panel.trim()] : undefined,
      };
    }

    if (action === 'manage_projector_scars') {
      if (!runtime.projector) throw new Error('Projector plugin is currently disabled.');
      const op = String(command.op ?? '').trim();
      const nextNest: ProjectorNestState = structuredClone(projectorNestRef.current);
      if (op === 'clear') {
        nextNest.scars = [];
      } else if (op === 'add') {
        const scar = {
          id: `scar_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          xMm: Number((typeof command.xMm === 'number' ? command.xMm : 150).toFixed(1)),
          yMm: Number((typeof command.yMm === 'number' ? command.yMm : 150).toFixed(1)),
          radiusMm: Math.max(8, Math.min(250, typeof command.radiusMm === 'number' ? command.radiusMm : 28)),
          ...(typeof command.label === 'string' ? { label: command.label } : {}),
        };
        nextNest.scars = [...nextNest.scars, scar];
      } else if (op === 'update') {
        const id = String(command.id ?? '').trim();
        if (!id) throw new Error('Scar id is required for update.');
        nextNest.scars = nextNest.scars.map((s) =>
          s.id === id
            ? {
                ...s,
                ...(typeof command.xMm === 'number' ? { xMm: Number(command.xMm.toFixed(1)) } : {}),
                ...(typeof command.yMm === 'number' ? { yMm: Number(command.yMm.toFixed(1)) } : {}),
                ...(typeof command.radiusMm === 'number'
                  ? { radiusMm: Math.max(8, Math.min(250, command.radiusMm)) }
                  : {}),
                ...(typeof command.label === 'string' ? { label: command.label } : {}),
              }
            : s,
        );
      } else if (op === 'remove') {
        const id = String(command.id ?? '').trim();
        if (!id) throw new Error('Scar id is required for remove.');
        nextNest.scars = nextNest.scars.filter((s) => s.id !== id);
      } else {
        throw new Error(`Unsupported scar op '${op}'.`);
      }
      handleChangeProjectorNest(nextNest);
      return { ok: true, scars: nextNest.scars };
    }

    if (action === 'undo_edit') {
      if (!historyRef.current.canUndo()) return { ok: false, message: 'Nothing to undo.' };
      await handleUndo();
      return {
        ok: true,
        cursor: historyRef.current.getCursor(),
        steps: historyRef.current.getEntries().length,
      };
    }

    if (action === 'redo_edit') {
      if (!historyRef.current.canRedo()) return { ok: false, message: 'Nothing to redo.' };
      await handleRedo();
      return {
        ok: true,
        cursor: historyRef.current.getCursor(),
        steps: historyRef.current.getEntries().length,
      };
    }

    throw new Error(`Unsupported DSH studio command '${action}'.`);
  };

  const ir = compileResult?.ok ? compileResult.ir : null;
  void mesherRev;
  void sceneRev;
  const mannequin = runtime.mannequin?.getPrimaryMannequin() ?? null;
  const defaultMannequinPreset = runtime.mannequin?.getDefaultPreset() ?? null;
  const supportForms = runtime.mannequin?.getActiveSupportForms() ?? [];
  const allSupportForms = runtime.mannequin?.getCompiledSupportForms() ?? [];
  const supportFormMode = runtime.mannequin?.getSupportFormMode() ?? 'off';
  const compiledClosures = ir ? Object.values(ir.closures ?? {}) : [];
  const liveClosureStates = physicsSnapshot?.closureStates ?? null;
  const closuresTotalCount = compiledClosures.length;
  const closuresEngagedCount = liveClosureStates
    ? liveClosureStates.filter((c) => c.engaged).length
    : compiledClosures.filter((c) => c.initiallyClosed).length;
  const arrangementMode = runtime.mannequin?.getArrangementMode() ?? 'flat-sheet';
  const bagArrangement = runtime.mannequin?.getBagArrangement() ?? '3d';
  const hasBagStrap = runtime.mannequin?.hasBagStrap() ?? false;
  const strapPosture = runtime.mannequin?.getStrapPosture() ?? 'rest';
  const stageAPanelMeshes = runtime.mannequin?.getPanelMeshes() ?? [];
  const panelMeshes = physicsSnapshot ? physicsSnapshot.panelMeshes : stageAPanelMeshes;
  const collisionAudit =
    physicsSnapshot?.collisionAudit ?? runtime.mannequin?.getCollisionAudit() ?? null;
  const strainFields = physicsSnapshot
    ? physicsSnapshot.strainFields
    : (runtime.mannequin?.getStrainFields() ?? {});
  const strainAudit = physicsSnapshot
    ? physicsSnapshot.strainAudit
    : (runtime.mannequin?.getStrainAudit() ?? null);
  const fitAudit = runtime.mannequin?.getFitAudit() ?? null;
  const stageASeamAudit = runtime.mannequin?.getSeamAudit() ?? null;
  const seamAudit = physicsSnapshot
    ? {
        schemaVersion: 'lunarstitch.seam-audit/1' as const,
        arrangementMode,
        totalSeams: physicsSnapshot.seamGapSummary.perSeam.length,
        globalMeanGapMm: physicsSnapshot.seamGapSummary.meanGapMm,
        globalMaxGapMm: physicsSnapshot.seamGapSummary.maxGapMm,
        seams: physicsSnapshot.seamGapSummary.perSeam.map((s) => ({
          seamName: s.seamName,
          panelA: '',
          panelB: '',
          construction: 'simulated',
          pairCount: 0,
          meanGapMm: s.meanGapMm,
          maxGapMm: s.maxGapMm,
          minGapMm: 0,
        })),
      }
    : stageASeamAudit;
  const meshQuality = runtime.mesher?.getQualityAudit() ?? null;
  const mesherConfig = runtime.mesher?.getConfig() ?? null;
  const activeVfs = runtime.ctx.get('vfs');

  const panelNames = ir ? Object.keys(ir.panels) : [];
  const materialNames = ir ? Object.keys(ir.materials) : [];
  const hoveredPanel = hoveredSurface?.panelName ?? hoveredSidebarPanel;
  const hoveredMaterialName =
    hoveredSurface?.materialName ??
    (hoveredSidebarPanel && ir?.panels[hoveredSidebarPanel]?.material) ??
    null;
  const activePanelName =
    selectedPanel && ir?.panels[selectedPanel] ? selectedPanel : (panelNames[0] ?? null);
  void draftRev;
  const patternEditorActive = Boolean(pluginState.patternEditor && runtime.patternEditor);
  const draftOverrides =
    runtime.patternEditor?.getOverrides() ?? createEmptyDraftOverrides();
  const hasDraftEdits = hasAnyDraftOverrides(draftOverrides);
  const draftAllContours = useMemo(() => {
    void draftRev;
    if (!patternEditorActive || !runtime.patternEditor || !ir) return {} as Record<string, PanelDraftContour>;
    const out: Record<string, PanelDraftContour> = {};
    for (const pName of Object.keys(ir.panels)) {
      const c = runtime.patternEditor.getEditableContour(pName);
      if (c) out[pName] = c;
    }
    return out;
  }, [patternEditorActive, runtime, ir, draftRev]);
  const draftAllBaseContours = useMemo(() => {
    void draftRev;
    if (!patternEditorActive || !runtime.patternEditor || !ir) return {} as Record<string, PanelDraftContour>;
    return runtime.patternEditor.getAllBaseContours();
  }, [patternEditorActive, runtime, ir, draftRev]);
  const draftBaseContour =
    (activePanelName ? draftAllBaseContours[activePanelName] : null) ??
    (patternEditorActive && activePanelName
      ? (runtime.patternEditor?.getBaseContour(activePanelName) ?? null)
      : null);
  const draftActiveContour =
    (activePanelName ? draftAllContours[activePanelName] : null) ??
    (patternEditorActive && activePanelName
      ? (runtime.patternEditor?.getEditableContour(activePanelName) ?? null)
      : null);
  const seamWalkAudit = patternEditorActive
    ? (runtime.patternEditor?.getSeamWalkAudit() ?? null)
    : null;
  const embellishmentActive = Boolean(pluginState.embellishment && runtime.embellishment);
  const projectorActive = Boolean(pluginState.projector && runtime.projector);
  const currentExample = useMemo(
    () => STUDIO_EXAMPLES.find((e) => e.id === exampleId) ?? STUDIO_EXAMPLES[0],
    [exampleId],
  );
  const activeGuestProject = useMemo(
    () =>
      activeGuestProjectId
        ? (guestIndex.projects.find((p) => p.id === activeGuestProjectId) ?? null)
        : null,
    [activeGuestProjectId, guestIndex.projects],
  );
  const activeProjectTitle = activeGuestProject?.name ?? currentExample.label;
  const projectorScene = useMemo(
    () => extractProjectorSceneSnapshot(ir, svgText, activeProjectTitle, projectorRev + draftRev + ornamentRev),
    [ir, svgText, activeProjectTitle, projectorRev, draftRev, ornamentRev],
  );

  // Auto-nest whenever a project's panel list changes (e.g. switching projects or adding panels)
  const projectorPanelSig = useMemo(
    () => projectorScene.pieces.map((p) => p.panelName).join('|'),
    [projectorScene.pieces],
  );
  useEffect(() => {
    if (!projectorActive || projectorScene.pieces.length === 0) return;
    setProjectorNest((prev) => {
      const hasAll = projectorScene.pieces.every((p) => Boolean(prev.pieces[p.panelName]));
      if (hasAll && Object.keys(prev.pieces).length === projectorScene.pieces.length) return prev;
      const nextPieces = computeAutoNestLayout(
        projectorScene.pieces.map((p) => ({
          panelName: p.panelName,
          widthMm: p.widthMm,
          heightMm: p.heightMm,
        })),
        projectorCalibration.matWidthMm,
        projectorCalibration.matHeightMm,
      );
      const next: ProjectorNestState = {
        ...prev,
        pieces: nextPieces,
        scars: [],
        focusedPanel: null,
        panXMm: 0,
        panYMm: 0,
      };
      runtime.projector?.setNestState(next);
      return next;
    });
  }, [projectorActive, projectorPanelSig]);

  // Keep external DSH iframe / webview bridge synced with latest live executor & Studio state
  executeDshToolRef.current = handleExecuteDshTool;
  studioHostStateRef.current = () => ({
    hostMode,
    project: activeProjectTitle,
    exampleId,
    centerView: layout.centerView,
    projectorOpen: layout.projectorOpen,
    projectorFocusedPanel: projectorNest.focusedPanel ?? null,
    projectorOutputConnected: projectorPopoutInfo.outputConnected,
    panelCount: panelNames.length,
    selectedPanel,
  });
  useEffect(() => {
    notifyDshHostState(studioHostStateRef.current());
  }, [
    hostMode,
    activeProjectTitle,
    exampleId,
    layout.centerView,
    layout.projectorOpen,
    projectorNest.focusedPanel,
    projectorPopoutInfo.outputConnected,
    panelNames.length,
    selectedPanel,
  ]);

  const handleChangeProjectorCalibration = useCallback(
    (nextCal: ProjectorCalibration) => {
      setProjectorCalibration(nextCal);
      projectorCalibrationRef.current = nextCal;
      runtime.projector?.setCalibration(nextCal);
      setProjectorRev((r) => r + 1);
      try {
        window.localStorage.setItem(PROJECTOR_CALIBRATION_STORAGE_KEY, JSON.stringify(nextCal));
      } catch {
        // Ignore storage quota errors
      }
      if (opfsMountRef.current) {
        void runtime.vfs
          .writeText(PROJECTOR_CALIBRATION_VFS_PATH, JSON.stringify(nextCal, null, 2))
          .catch(() => {});
      }
    },
    [runtime],
  );

  const handleResetProjectorCalibration = useCallback(
    (presetId?: string) => {
      const resetCal = runtime.projector?.resetCalibration(presetId) ?? createDefaultCalibration(presetId);
      handleChangeProjectorCalibration(resetCal);
    },
    [runtime, handleChangeProjectorCalibration],
  );

  const handleChangeProjectorNest = useCallback(
    (
      nextNest: ProjectorNestState,
      historyOpts?: {
        label?: string;
        origin?: HistoryOrigin;
        coalesceKey?: string;
        skipHistory?: boolean;
      },
    ) => {
      const prevNest = structuredClone(projectorNestRef.current);
      setProjectorNest(nextNest);
      projectorNestRef.current = nextNest;
      runtime.projector?.setNestState(nextNest);
      setProjectorRev((r) => r + 1);
      if (!historyOpts?.skipHistory) {
        recordHistory(
          captureSnapshot({ projectorNest: prevNest }),
          captureSnapshot({ projectorNest: structuredClone(nextNest) }),
          historyOpts?.label ?? 'Adjust Projector Layout',
          historyOpts?.origin ?? 'user',
          historyOpts?.coalesceKey ?? 'projector:nest',
        );
      }
      if (activeGuestProjectIdRef.current) {
        void persistActiveGuestState({ projectorNest: nextNest });
      }
    },
    [runtime, persistActiveGuestState, recordHistory, captureSnapshot],
  );

  const handleAutoNestProjector = useCallback(() => {
    const nextPieces = computeAutoNestLayout(
      projectorScene.pieces.map((p) => ({
        panelName: p.panelName,
        widthMm: p.widthMm,
        heightMm: p.heightMm,
      })),
      projectorCalibration.matWidthMm,
      projectorCalibration.matHeightMm,
    );
    handleChangeProjectorNest({ ...projectorNest, pieces: nextPieces });
  }, [
    projectorScene.pieces,
    projectorCalibration.matWidthMm,
    projectorCalibration.matHeightMm,
    projectorNest,
    handleChangeProjectorNest,
  ]);

  const handleOpenProjectorOutput = useCallback(() => {
    const existing = projectorOutputWinRef.current;
    if (existing && !existing.closed) {
      existing.focus();
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.set('view', 'projector');
    url.searchParams.delete('mode');
    const win = window.open(
      url.toString(),
      'lunarstitch-projector-output',
      'popup=yes,width=1280,height=760,menubar=no,toolbar=no,location=no,status=no',
    );
    if (win) {
      projectorOutputWinRef.current = win;
    }
  }, []);

  const handleOpenProjectorCalibrate = useCallback(() => {
    const existing = projectorCalibrateWinRef.current;
    if (existing && !existing.closed) {
      existing.focus();
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.set('view', 'projector');
    url.searchParams.set('mode', 'calibrate');
    const win = window.open(
      url.toString(),
      'lunarstitch-projector-calibrate',
      'popup=yes,width=1280,height=760,menubar=no,toolbar=no,location=no,status=no',
    );
    if (win) {
      projectorCalibrateWinRef.current = win;
    }
  }, []);

  // Broadcast live 2D/3D/Draft edits & nesting changes to decoupled Calibrate / Output windows
  const projectorSyncPayloadRef = useRef({
    scene: projectorScene,
    calibration: projectorCalibration,
    nest: projectorNest,
  });
  projectorSyncPayloadRef.current = {
    scene: projectorScene,
    calibration: projectorCalibration,
    nest: projectorNest,
  };

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel(PROJECTOR_BROADCAST_CHANNEL);
    projectorChannelRef.current = ch;

    const sendSync = () => {
      const cur = projectorSyncPayloadRef.current;
      ch.postMessage({
        type: 'sync-state',
        scene: cur.scene,
        calibration: cur.calibration,
        nest: cur.nest,
      } satisfies ProjectorSyncMessage);
    };

    ch.onmessage = (ev: MessageEvent<ProjectorSyncMessage>) => {
      const msg = ev.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'request-sync') {
        sendSync();
      } else if (msg.type === 'pong') {
        const now = Date.now();
        if (msg.role === 'calibrate') {
          projectorLastCalibratePongRef.current = now;
          setProjectorPopoutInfo((prev) => ({ ...prev, calibrateConnected: true }));
        } else {
          projectorLastOutputPongRef.current = now;
          setProjectorPopoutInfo((prev) => ({
            ...prev,
            outputConnected: true,
            outputViewport: msg.viewport,
          }));
        }
      } else if (msg.type === 'window-closed') {
        if (msg.role === 'calibrate') {
          projectorLastCalibratePongRef.current = 0;
          setProjectorPopoutInfo((prev) => ({ ...prev, calibrateConnected: false }));
        } else {
          projectorLastOutputPongRef.current = 0;
          setProjectorPopoutInfo((prev) => ({
            ...prev,
            outputConnected: false,
            outputViewport: null,
          }));
        }
      } else if (msg.type === 'update-calibration') {
        handleChangeProjectorCalibration(msg.calibration);
      } else if (msg.type === 'update-nest') {
        handleChangeProjectorNest(msg.nest);
      }
    };

    const monitor = window.setInterval(() => {
      const now = Date.now();
      if (projectorLastOutputPongRef.current > 0 && now - projectorLastOutputPongRef.current > 6000) {
        projectorLastOutputPongRef.current = 0;
        setProjectorPopoutInfo((prev) => ({
          ...prev,
          outputConnected: false,
          outputViewport: null,
        }));
      }
      if (
        projectorLastCalibratePongRef.current > 0 &&
        now - projectorLastCalibratePongRef.current > 6000
      ) {
        projectorLastCalibratePongRef.current = 0;
        setProjectorPopoutInfo((prev) => ({ ...prev, calibrateConnected: false }));
      }
      ch.postMessage({ type: 'ping' } satisfies ProjectorSyncMessage);
    }, 3000);

    return () => {
      window.clearInterval(monitor);
      ch.close();
      projectorChannelRef.current = null;
    };
  }, [handleChangeProjectorCalibration, handleChangeProjectorNest]);

  useEffect(() => {
    projectorChannelRef.current?.postMessage({
      type: 'sync-state',
      scene: projectorScene,
      calibration: projectorCalibration,
      nest: projectorNest,
    } satisfies ProjectorSyncMessage);
  }, [projectorScene, projectorCalibration, projectorNest]);
  const ornamentPlacements = useMemo(
    () => (embellishmentActive ? (runtime.embellishment?.listPlacements() ?? []) : []),
    [embellishmentActive, runtime, ornamentRev],
  );
  const ornamentCustomAssets = useMemo(
    () => (embellishmentActive ? (runtime.embellishment?.listCustomAssets() ?? []) : []),
    [embellishmentActive, runtime, ornamentRev],
  );
  const renderedOrnaments = useMemo(() => {
    if (!embellishmentActive || !runtime.embellishment) return [];
    const out: Array<{ placement: EmbellishmentPlacement; geometry: OrnamentGeometryData }> = [];
    for (const placement of ornamentPlacements) {
      const geometry = runtime.embellishment.resolveGeometry(placement);
      if (geometry) out.push({ placement, geometry });
    }
    return out;
  }, [embellishmentActive, runtime, ornamentPlacements]);
  const pinOrnamentLabel = useMemo(() => {
    if (!pinOrnamentTarget) return 'Ornament';
    if (pinOrnamentTarget.kind === 'builtin') {
      return getBuiltinCatalogEntry(pinOrnamentTarget.presetId).name;
    }
    return (
      ornamentCustomAssets.find((a) => a.id === pinOrnamentTarget.assetId)?.name ??
      'Custom STL Ornament'
    );
  }, [pinOrnamentTarget, ornamentCustomAssets]);
  const activePanelAppearance =
    ir && activePanelName ? resolvePanelAppearance(ir, activePanelName) : null;
  const activePanelStrain = activePanelName ? strainFields[activePanelName] : undefined;
  const designerNumericParams = useMemo(
    () =>
      extractEditableParams(activeSourceText, ir).filter(
        (p) =>
          p.valueMmOrScalar !== null &&
          isDesignerPatternParam(p.name) &&
          isParamReferencedInSource(activeSourceText, p.name),
      ),
    [activeSourceText, ir],
  );
  const canGradePatternToBody = useMemo(
    () =>
      /\bparam\s+(bust_circ|chest_circ|waist_circ|hip_circ|torso_len)\b/.test(activeSourceText),
    [activeSourceText],
  );
  const hasCustomBodyOverrides = runtime.mannequin?.hasCustomBodyOverrides() ?? false;
  const focusedMaterialName =
    activeDesignMaterial && ir?.materials[activeDesignMaterial]
      ? activeDesignMaterial
      : (materialNames[0] ?? null);

  const defaultArmMode = mannequin?.defaultArmMode ?? 'off';
  const defaultLegMode = mannequin?.defaultLegMode ?? 'off';
  useEffect(() => {
    if (skipNextDefaultArmResetRef.current) {
      skipNextDefaultArmResetRef.current = false;
      return;
    }
    setArmDisplayMode(defaultArmMode);
    setLegDisplayMode(defaultLegMode);
  }, [exampleId, defaultArmMode, defaultLegMode]);

  useEffect(() => {
    setMaterialCategory(currentExample.domain === 'leather' ? 'leather' : 'apparel');
    setMaterialScope('shared');
    setActiveDesignMaterial(null);
    if (currentExample.domain === 'leather' && calmTab === 'body') {
      setCalmTab('material');
    }
  }, [exampleId, currentExample.domain]);

  const techMode = layout.techMode;
  const showBuiltInChat = hostMode === 'standalone';
  const showRightChat = showBuiltInChat && layout.rightOpen;
  const showInspector = techMode && inspectorOpen;
  const effectiveSplitDirection = isMobileViewport ? 'vertical' : layout.splitDirection;
  const renderLeftPane = isMobileViewport ? mobileSheet === 'design' : layout.leftOpen;
  const renderRightChat = isMobileViewport
    ? showBuiltInChat && mobileSheet === 'ai'
    : showRightChat;
  const mobileHalfSheetOpen =
    isMobileViewport &&
    (mobileSheet === 'design' || (mobileSheet === 'ai' && !mobileAiExpanded));

  void historyRev;
  const historyEntries = historyRef.current.getEntries();
  const historyCursor = historyRef.current.getCursor();
  const canUndo = historyRef.current.canUndo();
  const canRedo = historyRef.current.canRedo();
  const undoLabel = historyRef.current.getUndoLabel();
  const redoLabel = historyRef.current.getRedoLabel();

  const setCenterView = (view: CenterViewMode) => {
    if (view === '2d' && capture3DRef.current) {
      void captureLatest3DThumbnail();
    }
    updateLayout({ centerView: view });
  };

  const handleToggleTechMode = () => {
    const next = !techMode;
    updateLayout({ techMode: next });
    if (!next) {
      setInspectorOpen(false);
    }
  };

  const handleStartLeftResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const startWidth = layout.leftWidth;
    startPaneResizeDrag(e, {
      axis: 'x',
      onMove: (delta) => {
        updateLayout({
          leftWidth: clampNumber(startWidth + delta, LAYOUT_LIMITS.leftMin, LAYOUT_LIMITS.leftMax),
        });
      },
    });
  };

  const handleStartProjectorResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const startWidth = layout.projectorWidth;
    startPaneResizeDrag(e, {
      axis: 'x',
      onMove: (delta) => {
        updateLayout({
          projectorWidth: clampNumber(
            startWidth + delta,
            LAYOUT_LIMITS.projectorMin,
            LAYOUT_LIMITS.projectorMax,
          ),
        });
      },
    });
  };

  const handleStartRightResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const startWidth = layout.rightWidth;
    startPaneResizeDrag(e, {
      axis: 'x',
      onMove: (delta) => {
        updateLayout({
          rightWidth: clampNumber(
            startWidth - delta,
            LAYOUT_LIMITS.rightMin,
            LAYOUT_LIMITS.rightMax,
          ),
        });
      },
    });
  };

  const handleStartInspectorResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const startWidth = layout.inspectorWidth;
    startPaneResizeDrag(e, {
      axis: 'x',
      onMove: (delta) => {
        updateLayout({
          inspectorWidth: clampNumber(
            startWidth - delta,
            LAYOUT_LIMITS.inspectorMin,
            LAYOUT_LIMITS.inspectorMax,
          ),
        });
      },
    });
  };

  const handleStartCenterSplitResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const container = centerStageRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const isVert = effectiveSplitDirection === 'vertical';
    const total = isVert ? rect.height : rect.width;
    if (total <= 0) return;
    const startRatio = layout.splitRatio;
    startPaneResizeDrag(e, {
      axis: isVert ? 'y' : 'x',
      onMove: (delta) => {
        updateLayout({
          splitRatio: clampNumber(
            startRatio + delta / total,
            LAYOUT_LIMITS.splitMin,
            LAYOUT_LIMITS.splitMax,
          ),
        });
      },
    });
  };

  return (
    <div
      className={`studio-shell ${proSolving ? 'solving-locked' : ''} ${techMode ? 'mode-tech' : 'mode-calm'} ${isMobileViewport ? 'is-mobile' : ''} ${mobileHalfSheetOpen ? 'mobile-has-half-sheet' : ''}`}
      data-host-mode={hostMode}
    >
      <header className="studio-header">
        <div className="header-left">
          <button
            type="button"
            className={`icon-toggle-btn desktop-only-control ${layout.leftOpen ? 'active' : ''}`}
            onClick={() => updateLayout({ leftOpen: !layout.leftOpen })}
            title={layout.leftOpen ? 'Collapse Design panel' : 'Expand Design panel'}
            aria-label={layout.leftOpen ? 'Collapse Design panel' : 'Expand Design panel'}
          >
            ◧
          </button>

          <button
            type="button"
            className="brand brand-home-btn"
            onClick={() => {
              void (async () => {
                setInfoOpen(false);
                setHistoryOpen(false);
                setExportMenuOpen(false);
                setLocaleMenuOpen(false);
                setResumePromptProjectId(null);
                await refreshActiveGuestThumbnail();
                setHomeMode('projects');
                setHomeOpen(true);
              })();
            }}
            title={t.header.homeTooltip}
            aria-label={t.header.homeTooltip}
          >
            <span className="brand-home-icon" aria-hidden="true">
              ⌂
            </span>
            <span>LunarStitch</span>
            {techMode && <span className="brand-badge">v2 · Cordis + VFS</span>}
            {techMode && hostMode === 'dsh-plugin' && (
              <span className="brand-badge">DSH Plugin</span>
            )}
          </button>

          <select
            className="project-select"
            aria-label="Select project or starter example"
            value={activeGuestProjectId ? `guest:${activeGuestProjectId}` : exampleId}
            onChange={(e) => handleProjectSelectChange(e.target.value)}
          >
            {guestIndex.projects.length > 0 && (
              <optgroup label={t.header.myProjectsGroup}>
                {guestIndex.projects.map((proj) => (
                  <option key={proj.id} value={`guest:${proj.id}`}>
                    {proj.name}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label={t.domains.apparel}>
              {STUDIO_EXAMPLES.filter((e) => e.domain === 'apparel').map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.id === 'blank' &&
                  !activeGuestProjectId &&
                  exampleId === 'blank' &&
                  ir?.project.name &&
                  ir.project.name !== 'Blank Studio'
                    ? `✦ ${ir.project.name}`
                    : ex.label}
                </option>
              ))}
            </optgroup>
            <optgroup label={t.domains.pets}>
              {STUDIO_EXAMPLES.filter((e) => e.domain === 'pets').map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.label}
                </option>
              ))}
            </optgroup>
            <optgroup label={t.domains.leather}>
              {STUDIO_EXAMPLES.filter((e) => e.domain === 'leather').map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.label}
                </option>
              ))}
            </optgroup>
          </select>

          <div className="popover-anchor" ref={infoMenuRef}>
            <button
              type="button"
              className={`icon-toggle-btn project-info-btn ${infoOpen ? 'active' : ''}`}
              onClick={() => {
                setInfoOpen((v) => !v);
                setHistoryOpen(false);
                setExportMenuOpen(false);
                setLocaleMenuOpen(false);
              }}
              aria-expanded={infoOpen}
              aria-label="Project overview and craft notes"
              title="About this pattern & craft notes"
            >
              ⓘ
            </button>
            {infoOpen && (
              <div className="project-info-popover" role="dialog" aria-label="Project overview">
                <div className="project-info-head">
                  <strong>{activeGuestProject ? activeGuestProject.name : currentExample.label}</strong>
                  <span className="project-domain-pill">
                    {activeGuestProject
                      ? 'Guest Project'
                      : currentExample.domain === 'leather'
                        ? 'Leathercraft'
                        : currentExample.domain === 'pets'
                          ? 'Pets'
                          : 'Apparel'}
                  </span>
                </div>
                <p className="project-info-desc">
                  {activeGuestProject
                    ? `Local Guest copy saved in browser OPFS${
                        activeGuestProject.sourceTemplateId
                          ? ` · based on ${currentExample.label}`
                          : ''
                      }. Export .lunarproj anytime for a permanent file.`
                    : currentExample.description}
                </p>
                {ir && (
                  <div className="project-info-stats">
                    <span>{panelNames.length} pieces</span>
                    <span>·</span>
                    <span>{Object.keys(ir.seams).length} seams</span>
                    <span>·</span>
                    <span>{(ir.bom.cutAreaMm2 / 1e6).toFixed(2)} m² cut area</span>
                  </div>
                )}
                <ul className="project-info-highlights">
                  {currentExample.highlights.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
                <div className="project-info-craft">
                  <span className="project-info-craft-label">Atelier Note</span>
                  <p>{currentExample.craftNote}</p>
                </div>
              </div>
            )}
          </div>

          <div className="undo-redo-group popover-anchor" ref={historyMenuRef}>
            <button
              type="button"
              className="icon-toggle-btn"
              disabled={!canUndo || proSolving}
              onClick={() => void handleUndo()}
              title={undoLabel ? `Undo: ${undoLabel} (⌘Z)` : 'Nothing to undo (⌘Z)'}
              aria-label={undoLabel ? `Undo ${undoLabel}` : 'Undo'}
            >
              ↩
            </button>
            <button
              type="button"
              className="icon-toggle-btn"
              disabled={!canRedo || proSolving}
              onClick={() => void handleRedo()}
              title={redoLabel ? `Redo: ${redoLabel} (⇧⌘Z)` : 'Nothing to redo (⇧⌘Z)'}
              aria-label={redoLabel ? `Redo ${redoLabel}` : 'Redo'}
            >
              ↪
            </button>
            <button
              type="button"
              className={`history-trigger-btn ${historyOpen ? 'active' : ''}`}
              onClick={() => {
                setHistoryOpen((v) => !v);
                setInfoOpen(false);
                setExportMenuOpen(false);
                setLocaleMenuOpen(false);
              }}
              aria-expanded={historyOpen}
              aria-label="Edit history"
              title="View edit history and jump to earlier states"
            >
              {t.header.history}
              {historyEntries.length > 0 && (
                <span className="history-count-pill">
                  {historyCursor}/{historyEntries.length}
                </span>
              )}
            </button>

            {historyOpen && (
              <div className="history-popover" role="dialog" aria-label="Edit history timeline">
                <div className="history-popover-head">
                  <strong>Edit History</strong>
                  <span className="vfs-meta">⌘Z · ⇧⌘Z</span>
                </div>
                {historyEntries.length === 0 ? (
                  <p className="history-empty">
                    No edits yet. Changes to materials, colors, body form, Pattern Draft curves &amp;
                    darts, or Co-Designer proposals appear here.
                  </p>
                ) : (
                  <div className="history-list">
                    <button
                      type="button"
                      className={`history-item ${historyCursor === 0 ? 'active' : ''}`}
                      onClick={() => void handleJumpToHistory(0)}
                    >
                      <span className="history-dot" />
                      <span className="history-label">Original</span>
                      <span className="history-origin-pill base">Base</span>
                    </button>
                    {historyEntries.map((entry, idx) => {
                      const stepPos = idx + 1;
                      const isCurrent = historyCursor === stepPos;
                      const isFuture = stepPos > historyCursor;
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          className={`history-item ${isCurrent ? 'active' : ''} ${isFuture ? 'future' : ''}`}
                          onClick={() => void handleJumpToHistory(stepPos)}
                          title={`Jump to step ${stepPos}: ${entry.label}`}
                        >
                          <span className="history-dot" />
                          <span className="history-label">{entry.label}</span>
                          <span className={`history-origin-pill ${entry.origin}`}>
                            {entry.origin === 'assistant' ? 'AI' : 'You'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {compileResult && !compileResult.ok && (
            <button
              type="button"
              className="status-pill err"
              onClick={() => {
                updateLayout({ techMode: true });
                setInspectorOpen(true);
              }}
              title="Pattern compile error — click to inspect"
            >
              Error
            </button>
          )}

          {techMode && compileResult?.ok && ir && (
            <span
              className="status-pill ok header-tech-pill"
              title={`${panelNames.length} panels · ${Object.keys(ir.seams).length} seams · ${(ir.bom.cutAreaMm2 / 1e6).toFixed(3)} m²`}
            >
              OK · {panelNames.length}p · {Object.keys(ir.seams).length}s ·{' '}
              {(ir.bom.cutAreaMm2 / 1e6).toFixed(2)}m²
            </span>
          )}
        </div>

        <div className="header-center" role="group" aria-label="Workspace view layout">
          <div className="segmented-control view-switcher">
            <button
              type="button"
              className={layout.centerView === 'split' ? 'active' : ''}
              onClick={() => setCenterView('split')}
              title="Show 3D drape and 2D pattern together"
            >
              {t.header.viewSplit}
            </button>
            <button
              type="button"
              className={layout.centerView === '3d' ? 'active' : ''}
              onClick={() => setCenterView('3d')}
              title="Focus on 3D view only"
            >
              {t.header.view3d}
            </button>
            <button
              type="button"
              className={layout.centerView === '2d' ? 'active' : ''}
              onClick={() => setCenterView('2d')}
              title="Focus on 2D pattern inspection view"
            >
              {t.header.view2d}
            </button>
            {patternEditorActive && (
              <button
                type="button"
                className={layout.centerView === 'draft' ? 'active' : ''}
                onClick={() => setCenterView('draft')}
                title="Open dedicated 2D Pattern Drafting Table plugin (points, Bézier curves, darts & walk seam)"
              >
                {t.header.viewDraft}
                {hasDraftEdits ? ' •' : ''}
              </button>
            )}
          </div>
          {projectorActive && (
            <button
              type="button"
              data-toggle-projector-panel="true"
              className={`projector-header-toggle ${layout.projectorOpen ? 'active' : ''}`}
              onClick={() =>
                updateLayout({
                  projectorOpen: !layout.projectorOpen,
                  ...(layout.projectorOpen ? { projectorExpanded: false } : {}),
                })
              }
              title="Toggle Cutting-Table Projector control & live overview panel (docked beside Material while you edit Draft or 3D)"
            >
              {projectorPopoutInfo.outputConnected && <span className="projector-live-dot" />}
              ⌖ {t.header.viewProject}
            </button>
          )}
          {layout.centerView === 'split' && (
            <button
              type="button"
              className="icon-toggle-btn"
              onClick={() =>
                updateLayout({
                  splitDirection:
                    layout.splitDirection === 'vertical' ? 'horizontal' : 'vertical',
                })
              }
              title={
                layout.splitDirection === 'vertical'
                  ? 'Switch to side-by-side split (3D left · 2D right)'
                  : 'Switch to stacked split (3D top · 2D bottom)'
              }
              aria-label="Toggle split orientation"
            >
              {layout.splitDirection === 'vertical' ? '⇄' : '⇅'}
            </button>
          )}
        </div>

        <div className="header-controls">
          <div className="header-session-status">
            {activeGuestProject ? (
              <span
                className="header-session-pill guest"
                title="Auto-saved in local browser Guest workspace (open Home to pin or export .lunarproj)"
              >
                {t.header.guestSavedPill}
              </span>
            ) : templateModified ? (
              <>
                <span
                  className="header-session-pill modified"
                  title="In-memory edits on a read-only Starter Example — save a Guest copy or reset anytime"
                >
                  {t.header.modifiedPill}
                </span>
                <button
                  type="button"
                  className="header-save-copy-btn"
                  onClick={() => void handleSaveCurrentToGuest()}
                  title="Save your edits into My Projects (Guest local workspace)"
                >
                  {t.header.saveCopy}
                </button>
                <button
                  type="button"
                  className="header-reset-btn"
                  onClick={() => void handleResetTemplate()}
                  title="Discard temporary edits and restore the fresh Starter Example"
                >
                  {t.header.reset}
                </button>
              </>
            ) : (
              <span
                className="header-session-pill template"
                title="Read-only Starter Example — experiment freely; official templates never get overwritten"
              >
                {t.header.templatePill}
              </span>
            )}
          </div>

          <input
            ref={dxfInputRef}
            type="file"
            accept=".dxf"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportDxfFile(f);
              e.target.value = '';
            }}
          />
          <input
            ref={projectBundleInputRef}
            type="file"
            accept=".json,.lunarproj,.lunarstitch.json"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleOpenProjectBundle(f);
              e.target.value = '';
            }}
          />

          <div className="popover-anchor" ref={exportMenuRef}>
            <button
              type="button"
              className={exportMenuOpen ? 'primary' : ''}
              onClick={() => {
                setExportMenuOpen((v) => !v);
                setLocaleMenuOpen(false);
                setInfoOpen(false);
                setHistoryOpen(false);
              }}
              aria-expanded={exportMenuOpen}
              data-header-export-trigger="true"
            >
              {t.header.exportBtn}
            </button>
            {exportMenuOpen && (
              <div className="dropdown-menu align-right">
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setExportMenuOpen(false);
                    void handleDownloadVfsFile('/out/project-a4.pdf', `${exampleId}-a4-1to1.pdf`);
                  }}
                >
                  <span>{t.header.exportA4}</span>
                  <span className="vfs-meta">Home</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setExportMenuOpen(false);
                    void handleDownloadVfsFile('/out/project-a0.pdf', `${exampleId}-a0-1to1.pdf`);
                  }}
                >
                  <span>{t.header.exportA0}</span>
                  <span className="vfs-meta">Shop</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setExportMenuOpen(false);
                    void handleDownloadVfsFile('/out/project.svg', `${exampleId}.svg`);
                  }}
                >
                  <span>{t.header.exportSvg}</span>
                  <span className="vfs-meta">Laser</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setExportMenuOpen(false);
                    void handleDownloadVfsFile('/out/project.dxf', `${exampleId}.dxf`);
                  }}
                >
                  <span>{t.header.exportDxf}</span>
                  <span className="vfs-meta">AAMA</span>
                </button>
                <div className="dropdown-divider" />
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setExportMenuOpen(false);
                    handleSaveProjectBundle();
                  }}
                >
                  <span>{t.header.exportSaveBundle}</span>
                  <span className="vfs-meta">Bundle</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setExportMenuOpen(false);
                    projectBundleInputRef.current?.click();
                  }}
                >
                  <span>{t.header.exportOpenBundle}</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setExportMenuOpen(false);
                    dxfInputRef.current?.click();
                  }}
                >
                  <span>{t.header.exportImportDxf}</span>
                </button>
                {activeGuestProjectId === null && templateModified && (
                  <button
                    type="button"
                    className="dropdown-item danger-text"
                    onClick={() => {
                      setExportMenuOpen(false);
                      void handleResetTemplate();
                    }}
                  >
                    <span>{t.header.exportResetTemplate}</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Compact 4-Language Picker & Interactive Guide Replay */}
          <div className="popover-anchor" ref={localeMenuRef}>
            <button
              type="button"
              className={`header-locale-btn ${localeMenuOpen ? 'active' : ''}`}
              onClick={() => {
                setLocaleMenuOpen((v) => !v);
                setExportMenuOpen(false);
                setInfoOpen(false);
                setHistoryOpen(false);
              }}
              aria-expanded={localeMenuOpen}
              aria-label={t.header.languageTooltip}
              title={t.header.languageTooltip}
              data-header-locale-trigger="true"
            >
              {LOCALE_OPTIONS.find((o) => o.code === locale)?.shortLabel ?? 'EN'} ▾
            </button>
            {localeMenuOpen && (
              <div className="dropdown-menu align-right locale-menu" role="menu">
                {LOCALE_OPTIONS.map((opt) => (
                  <button
                    key={opt.code}
                    type="button"
                    role="menuitemradio"
                    aria-checked={locale === opt.code}
                    className="dropdown-item"
                    onClick={() => handleChangeLocale(opt.code)}
                  >
                    <span>{opt.nativeName}</span>
                    <span className="vfs-meta">{locale === opt.code ? '✓' : opt.shortLabel}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            className="icon-toggle-btn"
            onClick={() => {
              setInfoOpen(false);
              setHistoryOpen(false);
              setExportMenuOpen(false);
              setLocaleMenuOpen(false);
              setResumePromptProjectId(null);
              setHomeMode('onboarding');
              setHomeOpen(true);
            }}
            title={t.header.guideTooltip}
            aria-label={t.header.guideTooltip}
            data-header-guide-btn="true"
          >
            ?
          </button>

          {techMode && opfsBackend && (
            <span
              className="status-pill ok"
              title={`Browser persistent VFS mounted at /workspace (${opfsBackend}) · ${guestIndex.projects.length} Guest project(s)`}
            >
              {activeGuestProjectId
                ? `${opfsBackend.toUpperCase()} · Guest`
                : opfsBackend.toUpperCase()}
            </span>
          )}

          {techMode && (
            <button
              type="button"
              className={inspectorOpen ? 'primary' : ''}
              onClick={() => setInspectorOpen((v) => !v)}
              title="Toggle source code and VFS JSON inspector"
            >
              {inspectorOpen ? 'Hide Source' : 'Source'}
            </button>
          )}

          <button
            type="button"
            className={`tech-toggle-btn ${techMode ? 'active' : ''}`}
            onClick={handleToggleTechMode}
            title={
              techMode
                ? 'Return to calm Designer view'
                : 'Enable Tech Mode (VFS, Plugins, Source Code & Physics Telemetry)'
            }
          >
            {techMode ? `${t.header.techBtn}: On` : t.header.techBtn}
          </button>

          {showBuiltInChat && (
            <button
              type="button"
              className={`chat-toggle-btn desktop-only-control ${layout.rightOpen ? 'active' : ''}`}
              onClick={() => updateLayout({ rightOpen: !layout.rightOpen })}
              title={
                layout.rightOpen ? 'Collapse Co-Designer chat panel' : 'Open Co-Designer chat panel'
              }
            >
              ✦ {t.header.coDesignerBtn}
            </button>
          )}

          {/* Mobile-only compact ⋯ overflow menu */}
          <div className="popover-anchor mobile-only-control" ref={mobileMoreRef}>
            <button
              type="button"
              className={`icon-toggle-btn mobile-more-btn ${mobileMoreOpen ? 'active' : ''}`}
              onClick={() => {
                setMobileMoreOpen((v) => !v);
                setExportMenuOpen(false);
                setLocaleMenuOpen(false);
                setHistoryOpen(false);
                setInfoOpen(false);
              }}
              aria-expanded={mobileMoreOpen}
              aria-label={t.mobile.moreLabel}
              title={t.mobile.moreLabel}
              data-mobile-more-trigger="true"
            >
              ⋯
            </button>
            {mobileMoreOpen && (
              <div className="dropdown-menu align-right mobile-more-menu" role="menu">
                <div className="mobile-more-section-label">{t.mobile.toolsSection}</div>
                {patternEditorActive && (
                  <button
                    type="button"
                    className="dropdown-item"
                    onClick={() => {
                      setMobileMoreOpen(false);
                      setMobileSheet('none');
                      setCenterView(layout.centerView === 'draft' ? 'split' : 'draft');
                    }}
                  >
                    <span>
                      {layout.centerView === 'draft' ? t.header.viewSplit : t.header.viewDraft}
                    </span>
                    <span className="vfs-meta">{hasDraftEdits ? 'Edited' : '2D'}</span>
                  </button>
                )}
                {projectorActive && (
                  <button
                    type="button"
                    className="dropdown-item"
                    onClick={() => {
                      setMobileMoreOpen(false);
                      setMobileSheet('none');
                      updateLayout({
                        projectorOpen: !layout.projectorOpen,
                        projectorExpanded: !layout.projectorOpen,
                      });
                    }}
                  >
                    <span>⌖ {t.header.viewProject}</span>
                    <span className="vfs-meta">{layout.projectorOpen ? 'On' : '1:1'}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="dropdown-item"
                  disabled={!canRedo || proSolving}
                  onClick={() => {
                    setMobileMoreOpen(false);
                    void handleRedo();
                  }}
                >
                  <span>↪ Redo</span>
                  <span className="vfs-meta">{historyEntries.length > 0 ? `${historyCursor}/${historyEntries.length}` : ''}</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    setHomeMode('onboarding');
                    setHomeOpen(true);
                  }}
                >
                  <span>? {t.header.guideLabel}</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    handleToggleTechMode();
                  }}
                >
                  <span>{t.header.techBtn}</span>
                  <span className="vfs-meta">{techMode ? 'On' : 'Off'}</span>
                </button>

                <div className="dropdown-divider" />
                <div className="mobile-more-section-label">{t.mobile.exportSection}</div>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    void handleDownloadVfsFile('/out/project-a4.pdf', `${exampleId}-a4-1to1.pdf`);
                  }}
                >
                  <span>{t.header.exportA4}</span>
                  <span className="vfs-meta">PDF</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    void handleDownloadVfsFile('/out/project.svg', `${exampleId}.svg`);
                  }}
                >
                  <span>{t.header.exportSvg}</span>
                  <span className="vfs-meta">SVG</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    void handleDownloadVfsFile('/out/project.dxf', `${exampleId}.dxf`);
                  }}
                >
                  <span>{t.header.exportDxf}</span>
                  <span className="vfs-meta">DXF</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    handleSaveProjectBundle();
                  }}
                >
                  <span>{t.header.exportSaveBundle}</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    projectBundleInputRef.current?.click();
                  }}
                >
                  <span>{t.header.exportOpenBundle}</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    dxfInputRef.current?.click();
                  }}
                >
                  <span>{t.header.exportImportDxf}</span>
                </button>
                {activeGuestProjectId === null && templateModified && (
                  <button
                    type="button"
                    className="dropdown-item danger-text"
                    onClick={() => {
                      setMobileMoreOpen(false);
                      void handleResetTemplate();
                    }}
                  >
                    <span>{t.header.exportResetTemplate}</span>
                  </button>
                )}

                <div className="dropdown-divider" />
                <div className="mobile-more-section-label">{t.mobile.languageSection}</div>
                <div className="mobile-more-locales">
                  {LOCALE_OPTIONS.map((opt) => (
                    <button
                      key={opt.code}
                      type="button"
                      className={locale === opt.code ? 'active' : ''}
                      onClick={() => {
                        handleChangeLocale(opt.code);
                        setMobileMoreOpen(false);
                      }}
                    >
                      {opt.shortLabel}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="studio-body">
        {renderLeftPane && (
          <>
            <aside
              className={`sidebar ${isMobileViewport ? 'mobile-sheet' : ''}`}
              style={isMobileViewport ? undefined : { width: layout.leftWidth }}
            >
              {isMobileViewport && (
                <div className="mobile-sheet-bar">
                  <span className="mobile-sheet-grip" aria-hidden="true" />
                  <div className="mobile-sheet-bar-row">
                    <strong>{t.mobile.tabDesign}</strong>
                    <button
                      type="button"
                      className="mobile-sheet-action-btn"
                      onClick={() => setMobileSheet('none')}
                      aria-label={t.mobile.closeSheet}
                    >
                      ✕
                    </button>
                  </div>
                </div>
              )}
              {techMode ? (
                <div className="sidebar-tabs-bar">
                  <div className="tabs">
                    <button
                      className={`tab ${sidebarTab === 'materials' ? 'active' : ''}`}
                      onClick={() => setSidebarTab('materials')}
                    >
                      Materials
                    </button>
                    <button
                      className={`tab ${sidebarTab === 'vfs' ? 'active' : ''}`}
                      onClick={() => setSidebarTab('vfs')}
                    >
                      VFS ({vfsFiles.length})
                    </button>
                    <button
                      className={`tab ${sidebarTab === 'plugins' ? 'active' : ''}`}
                      onClick={() => setSidebarTab('plugins')}
                    >
                      Plugins
                    </button>
                    <button
                      className={`tab ${sidebarTab === 'overlay' ? 'active' : ''}`}
                      onClick={() => setSidebarTab('overlay')}
                      title="Zero-code Design Assist, Auto-Refine Fit & Guarded Sandbox"
                    >
                      Assist
                    </button>
                  </div>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => updateLayout({ leftOpen: false })}
                    title="Collapse left panel"
                    aria-label="Collapse left panel"
                  >
                    ‹
                  </button>
                </div>
              ) : (
                <div className="sidebar-tabs-bar">
                  <div className="tabs" role="tablist" aria-label="Design tools">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={calmTab === 'material'}
                      className={`tab ${calmTab === 'material' ? 'active' : ''}`}
                      onClick={() => setCalmTab('material')}
                    >
                      {t.tabs.material}
                    </button>
                    {mannequin && (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={calmTab === 'body'}
                        className={`tab ${calmTab === 'body' ? 'active' : ''}`}
                        onClick={() => setCalmTab('body')}
                      >
                        {t.tabs.body}
                      </button>
                    )}
                    <button
                      type="button"
                      role="tab"
                      aria-selected={calmTab === 'details'}
                      className={`tab ${calmTab === 'details' ? 'active' : ''}`}
                      onClick={() => setCalmTab('details')}
                    >
                      {t.tabs.details}
                    </button>
                  </div>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => updateLayout({ leftOpen: false })}
                    title="Collapse Design panel"
                    aria-label="Collapse Design panel"
                  >
                    ‹
                  </button>
                </div>
              )}

              <div className="panel-scroll">
                {/* ============ CALM TAB 1: MATERIAL & COLOR ============ */}
                {!techMode && calmTab === 'material' && ir && focusedMaterialName && ir.materials[focusedMaterialName] && (() => {
                  const selectedPanelObj = selectedPanel ? ir.panels[selectedPanel] : null;
                  const mName =
                    selectedPanelObj && ir.materials[selectedPanelObj.material]
                      ? selectedPanelObj.material
                      : focusedMaterialName;
                  const mat = ir.materials[mName];
                  const sharers = panelNames.filter((p) => ir.panels[p].material === mName);
                  const isolateTarget =
                    materialScope === 'panel' && selectedPanelObj ? selectedPanelObj.name : null;
                  const hex = linearRgbToHex(mat.appearance.baseColorFactor);
                  const grainDeg = Math.round((mat.fabrication.grainAngleRad * 180) / Math.PI);
                  const roughPct = Math.round(mat.appearance.roughnessFactor * 100);
                  const clearcoatPct = Math.round(
                    (mat.appearance.clearcoat?.clearcoatFactor ?? 0) * 100,
                  );
                  const currentSurfaceRef = mat.appearance.surface?.ref ?? 'scalar-only@1';
                  const matchedPreset = findMatchingMaterialPreset(mat.profileRef, currentSurfaceRef);
                  const presets =
                    materialCategory === 'leather'
                      ? LEATHER_MATERIAL_PRESETS
                      : APPAREL_MATERIAL_PRESETS;
                  const swatches =
                    materialCategory === 'leather'
                      ? LEATHER_COLOR_SWATCHES
                      : APPAREL_COLOR_SWATCHES;
                  const gsm =
                    mat.arealDensity !== null && mat.arealDensity > 0
                      ? `${Math.round(mat.arealDensity * 1000)}g`
                      : null;
                  const activeTitle = matchedPreset ? matchedPreset.label : humanizeIdentifier(mName);

                  return (
                    <div className="calm-sidebar-stack">
                      {/* Target Scope Bar: makes single-piece vs shared-material crystal clear! */}
                      {selectedPanelObj ? (
                        <div className="calm-section">
                          <div className="calm-section-head">
                            <span>Applying To</span>
                            <button
                              type="button"
                              className="scope-clear-btn"
                              onClick={() => handleSelectPanelInteractive(null)}
                              title="Clear piece selection to edit all pieces together"
                            >
                              Clear
                            </button>
                          </div>
                          <div className="scope-toggle-row" role="group" aria-label="Material edit scope">
                            <button
                              type="button"
                              className={`scope-btn ${materialScope === 'panel' ? 'active' : ''}`}
                              onClick={() => setMaterialScope('panel')}
                              title={`Edit only ${humanizeIdentifier(selectedPanelObj.name)} (automatically separates from other pieces)`}
                            >
                              Only {humanizeIdentifier(selectedPanelObj.name)}
                            </button>
                            {sharers.length > 1 && (
                              <button
                                type="button"
                                className={`scope-btn ${materialScope === 'shared' ? 'active' : ''}`}
                                onClick={() => setMaterialScope('shared')}
                                title={`Edit all ${sharers.length} pieces currently sharing this material (${sharers.map(humanizeIdentifier).join(', ')})`}
                              >
                                Shared ({sharers.length})
                              </button>
                            )}
                          </div>
                          <div className="mat-active-banner">
                            <span className="swatch-dot" style={{ background: hex }} />
                            <strong>{activeTitle}</strong>
                            <span className="mat-active-spec">
                              {mat.thickness.toFixed(2)}mm{gsm ? ` · ${gsm}` : ''}
                            </span>
                          </div>
                        </div>
                      ) : materialNames.length > 1 ? (
                        <div className="calm-section">
                          <div className="calm-section-head">
                            <span>Part Material</span>
                            <span className="calm-summary-meta">
                              {sharers.length} {sharers.length === 1 ? 'piece' : 'pieces'}
                            </span>
                          </div>
                          <div className="calm-mat-tabs" role="tablist" aria-label="Select part material">
                            {materialNames.map((name) => {
                              const mHex = linearRgbToHex(
                                ir.materials[name].appearance.baseColorFactor,
                              );
                              const active = name === mName;
                              const count = panelNames.filter((p) => ir.panels[p].material === name).length;
                              if (count === 0) return null;
                              return (
                                <button
                                  key={name}
                                  type="button"
                                  role="tab"
                                  aria-selected={active}
                                  className={`calm-mat-tab ${active ? 'active' : ''}`}
                                  onClick={() => {
                                    setActiveDesignMaterial(name);
                                    const target = ir.materials[name];
                                    const match = findMatchingMaterialPreset(
                                      target.profileRef,
                                      target.appearance.surface?.ref ?? 'scalar-only@1',
                                    );
                                    if (match) setMaterialCategory(match.domain);
                                  }}
                                >
                                  <span
                                    className="swatch-dot"
                                    style={{ background: mHex, width: 9, height: 9 }}
                                  />
                                  <span>{humanizeIdentifier(name)}</span>
                                  <span className="calm-mat-count">{count}</span>
                                </button>
                              );
                            })}
                          </div>
                          <div className="mat-active-banner">
                            <span className="swatch-dot" style={{ background: hex }} />
                            <strong>{activeTitle}</strong>
                            <span className="mat-active-spec">
                              {mat.thickness.toFixed(2)}mm{gsm ? ` · ${gsm}` : ''}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div className="calm-section">
                          <div className="mat-active-banner" title="Click any piece in 3D or 2D to style just that single piece">
                            <span className="swatch-dot" style={{ background: hex }} />
                            <strong>{activeTitle}</strong>
                            <span className="mat-active-spec">
                              All {panelNames.length} · {mat.thickness.toFixed(2)}mm{gsm ? ` · ${gsm}` : ''}
                            </span>
                          </div>
                        </div>
                      )}

                      {/* Material Library Picker (Fabrics | Leather) */}
                      <section className="calm-section">
                        <div className="calm-section-head">
                          <div className="segmented-control" role="group" aria-label="Material library category">
                            <button
                              type="button"
                              className={materialCategory === 'apparel' ? 'active' : ''}
                              onClick={() => setMaterialCategory('apparel')}
                            >
                              Fabrics
                              {matchedPreset?.domain === 'apparel' && materialCategory !== 'apparel'
                                ? ' •'
                                : ''}
                            </button>
                            <button
                              type="button"
                              className={materialCategory === 'leather' ? 'active' : ''}
                              onClick={() => setMaterialCategory('leather')}
                            >
                              Leather
                              {matchedPreset?.domain === 'leather' && materialCategory !== 'leather'
                                ? ' •'
                                : ''}
                            </button>
                          </div>
                          <button
                            type="button"
                            className={`keep-color-btn ${keepMaterialColor ? 'active' : ''}`}
                            onClick={() => setKeepMaterialColor((v) => !v)}
                            title={
                              keepMaterialColor
                                ? 'Locked: switching fabric/leather keeps your current color'
                                : 'Unlocked: clicking a material also applies its signature color'
                            }
                          >
                            {keepMaterialColor ? '🔒 Keep Color' : 'Auto Color'}
                          </button>
                        </div>

                        <div className="material-preset-grid" role="group" aria-label="Choose material preset">
                          {presets.map((preset) => {
                            const isActive =
                              mat.profileRef === preset.profileRef &&
                              currentSurfaceRef === preset.surfaceRef;
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                className={`material-preset-btn ${isActive ? 'active' : ''}`}
                                onClick={() =>
                                  void handleApplyMaterialPreset(
                                    mName,
                                    preset,
                                    !keepMaterialColor,
                                    isolateTarget,
                                  )
                                }
                                title={`Apply ${preset.label} (${preset.feel})`}
                              >
                                <span
                                  className={`mat-tex-swatch tex-${preset.textureClass}`}
                                  style={{ backgroundColor: preset.swatchHex }}
                                  aria-hidden="true"
                                />
                                <span className="material-preset-text">
                                  <strong>{preset.label}</strong>
                                  <small>{preset.feel}</small>
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </section>

                      {/* Color Wheel + Atelier Swatches */}
                      <section className="calm-section">
                        <div className="calm-section-head">
                          <span>Color</span>
                        </div>
                        <ColorWheelPicker
                          value={hex}
                          swatches={swatches}
                          ariaLabel={`${humanizeIdentifier(mName)} color wheel`}
                          onChange={(nextHex) =>
                            void handlePatchActiveMaterial(
                              mName,
                              [{ prop: 'base_color', value: `"${nextHex}"` }],
                              isolateTarget,
                              {
                                label: `Color → ${nextHex.toUpperCase()}`,
                                coalesceKey: `mat-color:${isolateTarget ?? mName}`,
                              },
                            )
                          }
                        />
                      </section>

                      {/* Surface Finish & Grain */}
                      <section className="calm-section">
                        <div className="calm-card">
                          <div className="control-stack">
                            <div className="control-row">
                              <label>Finish</label>
                              <span className="vfs-meta">
                                {roughPct > 75 ? 'Matte' : roughPct > 45 ? 'Satin' : 'Glossy'}
                              </span>
                            </div>
                            <input
                              type="range"
                              min={15}
                              max={100}
                              step={1}
                              aria-label={`${mName} finish`}
                              value={roughPct}
                              onChange={(e) =>
                                void handlePatchActiveMaterial(
                                  mName,
                                  [{ prop: 'roughness', value: `${e.target.value}%` }],
                                  isolateTarget,
                                  {
                                    label: `Finish → ${e.target.value}%`,
                                    coalesceKey: `mat-rough:${isolateTarget ?? mName}`,
                                  },
                                )
                              }
                            />
                          </div>

                          <div className="quick-angle-row">
                            {[
                              { label: 'Straight', deg: 0 },
                              { label: 'Bias 45°', deg: 45 },
                              { label: 'Cross', deg: 90 },
                            ].map((preset) => (
                              <button
                                key={preset.deg}
                                type="button"
                                className={grainDeg === preset.deg ? 'active' : ''}
                                onClick={() =>
                                  void handlePatchActiveMaterial(
                                    mName,
                                    [{ prop: 'grain_angle', value: `${preset.deg}deg` }],
                                    isolateTarget,
                                    { label: `Grain → ${preset.label}` },
                                  )
                                }
                              >
                                {preset.label}
                              </button>
                            ))}
                          </div>

                          {(materialCategory === 'leather' || clearcoatPct > 0) && (
                            <div className="control-stack">
                              <div className="control-row">
                                <label>Sheen / Topcoat</label>
                                <span className="mono-val">{clearcoatPct}%</span>
                              </div>
                              <input
                                type="range"
                                min={0}
                                max={60}
                                step={1}
                                aria-label={`${mName} topcoat sheen`}
                                value={clearcoatPct}
                                onChange={(e) =>
                                  void handlePatchActiveMaterial(
                                    mName,
                                    [{ prop: 'clearcoat', value: `${e.target.value}%` }],
                                    isolateTarget,
                                    {
                                      label: `Topcoat → ${e.target.value}%`,
                                      coalesceKey: `mat-coat:${isolateTarget ?? mName}`,
                                    },
                                  )
                                }
                              />
                            </div>
                          )}
                        </div>
                      </section>
                    </div>
                  );
                })()}

                {/* ============ CALM TAB 2: BODY FORM (Apparel Only) ============ */}
                {!techMode && calmTab === 'body' && mannequin && (() => {
                  const isCanine = mannequin.species === 'canine';
                  const curGender: 'female' | 'male' = mannequin.preset.startsWith('male-')
                    ? 'male'
                    : 'female';
                  const curSize = mannequin.preset.replace(/^(female|male|dog)-/, '');
                  const sizePresets = Object.entries(MANNEQUIN_PRESETS).filter(([id]) =>
                    isCanine ? id.startsWith('dog-') : id.startsWith(`${curGender}-`),
                  );
                  const m = mannequin.measurementsMm;
                  const bodySliders: Array<{
                    key: keyof MannequinMeasurementsMm;
                    label: string;
                    minMm: number;
                    maxMm: number;
                  }> = isCanine
                    ? [
                        { key: 'bust', label: 'Chest Girth', minMm: 300, maxMm: 820 },
                        { key: 'waist', label: 'Belly Waist', minMm: 240, maxMm: 680 },
                        { key: 'neck', label: 'Neck', minMm: 200, maxMm: 520 },
                        { key: 'torsoLength', label: 'Back Length', minMm: 240, maxMm: 620 },
                        { key: 'height', label: 'Withers Height', minMm: 220, maxMm: 620 },
                      ]
                    : [
                        {
                          key: 'bust',
                          label: curGender === 'male' ? 'Chest' : 'Bust',
                          minMm: 740,
                          maxMm: 1180,
                        },
                        { key: 'waist', label: 'Waist', minMm: 560, maxMm: 1020 },
                        { key: 'hip', label: 'Hip', minMm: 800, maxMm: 1220 },
                        { key: 'shoulderWidth', label: 'Shoulder', minMm: 340, maxMm: 520 },
                        { key: 'height', label: 'Height', minMm: 1520, maxMm: 1940 },
                      ];

                  return (
                    <div className="calm-sidebar-stack">
                      <section className="calm-section">
                        <div className="calm-section-head">
                          <span>{isCanine ? 'Canine Studio Form' : 'Dressform'}</span>
                          <span className="calm-summary-meta">
                            {isCanine
                              ? `Shiba ${curSize.toUpperCase()}`
                              : `${curGender === 'male' ? 'Male' : 'Female'} ${curSize.toUpperCase()}`}
                            {hasCustomBodyOverrides ? ' · Custom' : ''}
                          </span>
                        </div>
                        <div className="calm-card">
                          {!isCanine && (
                            <div className="control-row">
                              <label>Form</label>
                              <div className="segmented-control">
                                <button
                                  type="button"
                                  className={curGender === 'female' ? 'active' : ''}
                                  onClick={() => {
                                    const cand = `female-${curSize}`;
                                    handleChangeMannequinPreset(
                                      MANNEQUIN_PRESETS[cand] ? cand : 'female-m',
                                    );
                                  }}
                                >
                                  Female
                                </button>
                                <button
                                  type="button"
                                  className={curGender === 'male' ? 'active' : ''}
                                  onClick={() => {
                                    const cand = `male-${curSize}`;
                                    handleChangeMannequinPreset(
                                      MANNEQUIN_PRESETS[cand] ? cand : 'male-m',
                                    );
                                  }}
                                >
                                  Male
                                </button>
                              </div>
                            </div>
                          )}

                          <div className="control-row">
                            <label htmlFor="calm-body-size">Size Preset</label>
                            <select
                              id="calm-body-size"
                              value={mannequin.preset}
                              onChange={(e) => handleChangeMannequinPreset(e.target.value)}
                            >
                              {sizePresets.map(([id, p]) => (
                                <option key={id} value={id}>
                                  {p.label.replace(/^(ASTM (Female|Male) Size |(Canine|Shiba Inu) Form )/, '')}
                                </option>
                              ))}
                            </select>
                          </div>

                          {!isCanine && (
                            <>
                              <div className="control-row">
                                <label>Arms</label>
                                <div className="segmented-control">
                                  <button
                                    type="button"
                                    className={armDisplayMode === 'off' ? 'active' : ''}
                                    onClick={() => handleChangeArmDisplayMode('off')}
                                  >
                                    None
                                  </button>
                                  <button
                                    type="button"
                                    className={armDisplayMode === 'half' ? 'active' : ''}
                                    onClick={() => handleChangeArmDisplayMode('half')}
                                  >
                                    Half
                                  </button>
                                  <button
                                    type="button"
                                    className={armDisplayMode === 'full' ? 'active' : ''}
                                    onClick={() => handleChangeArmDisplayMode('full')}
                                  >
                                    Full
                                  </button>
                                </div>
                              </div>
                              <div className="control-row">
                                <label>Legs</label>
                                <div className="segmented-control">
                                  <button
                                    type="button"
                                    className={legDisplayMode === 'off' ? 'active' : ''}
                                    onClick={() => handleChangeLegDisplayMode('off')}
                                  >
                                    None
                                  </button>
                                  <button
                                    type="button"
                                    className={legDisplayMode !== 'off' ? 'active' : ''}
                                    onClick={() => handleChangeLegDisplayMode('half')}
                                  >
                                    Couture
                                  </button>
                                </div>
                              </div>
                            </>
                          )}
                        </div>
                      </section>

                      <section className="calm-section">
                        <div className="calm-section-head">
                          <span>Measurements</span>
                        </div>
                        <div className="calm-card">
                          {bodySliders.map((sl) => (
                            <div key={sl.key} className="calm-slider-row">
                              <div className="control-row">
                                <label>{sl.label}</label>
                                <span className="mono-val">{(m[sl.key] / 10).toFixed(1)} cm</span>
                              </div>
                              <input
                                type="range"
                                min={sl.minMm}
                                max={sl.maxMm}
                                step={5}
                                aria-label={`Body ${sl.label}`}
                                value={Math.round(m[sl.key])}
                                onChange={(e) =>
                                  handleChangeMannequinMeasurements({
                                    [sl.key]: Number(e.target.value),
                                  })
                                }
                              />
                            </div>
                          ))}

                          <p className="calm-body-note">
                            Resizing the body tests fit — your pattern stays at its true size until
                            you grade it.
                          </p>

                          <div className="calm-body-actions">
                            {canGradePatternToBody && (
                              <button
                                type="button"
                                className="primary"
                                style={{ flex: 1 }}
                                onClick={() => void handleGradePatternToBody()}
                                title="Explicitly resize the 2D pattern parameters to match this body form while preserving ease"
                              >
                                Grade Pattern to Body
                              </button>
                            )}
                            {hasCustomBodyOverrides && (
                              <button
                                type="button"
                                onClick={handleResetMannequinPreset}
                                title="Reset body back to pattern default"
                              >
                                Reset
                              </button>
                            )}
                          </div>
                        </div>
                      </section>
                    </div>
                  );
                })()}

                {/* ============ CALM TAB 3: DETAILS (Craft, Pieces & Tweaks) ============ */}
                {!techMode && calmTab === 'details' && ir && (
                  <div className="calm-sidebar-stack">
                    {(compiledClosures.length > 0 ||
                      (!mannequin && (hasBagStrap || allSupportForms.length > 0))) && (() => {
                      const isButtonPlacket = compiledClosures.some((c) => c.kind === 'button');
                      const isTriGlide = compiledClosures.some((c) => c.kind === 'tri_glide');
                      const isTackButton = compiledClosures.some((c) => c.kind === 'tack_button');
                      const adjustableClosures = compiledClosures.filter(
                        (c) => (c.adjustRangeMm ?? 0) > 1e-3,
                      );
                      const hasUnsavedClosureAdjust = adjustableClosures.some((cl) => {
                        const live = liveClosureStates?.find((s) => s.name === cl.name);
                        if (!live) return false;
                        const liveOff = live.activeOffsetMm ?? cl.activeOffsetMm ?? 0;
                        const liveStack = live.stackThicknessMm ?? cl.stackThicknessMm;
                        return (
                          Math.abs(liveOff - (cl.activeOffsetMm ?? 0)) > 0.35 ||
                          Math.abs(liveStack - cl.stackThicknessMm) > 0.15
                        );
                      });
                      return (
                        <section className="calm-section">
                          <div className="calm-section-head">
                            <span>Craft &amp; Hardware</span>
                            {compiledClosures.length > 0 && (
                              <span className="calm-badge-soft">
                                {isButtonPlacket
                                  ? closuresEngagedCount > 0
                                    ? 'Buttoned'
                                    : 'Open'
                                  : isTriGlide || isTackButton
                                    ? closuresEngagedCount > 0
                                      ? 'Fastened'
                                      : 'Open'
                                    : closuresEngagedCount > 0
                                      ? 'Closed'
                                      : 'Open'}
                              </span>
                            )}
                          </div>
                          <div className="calm-card">
                            {compiledClosures.length > 0 && !isButtonPlacket && (
                              <div className="control-row">
                                <label htmlFor="calm-closure-select">Clasp Style</label>
                                <select
                                  id="calm-closure-select"
                                  value={compiledClosures[0].kind}
                                  onChange={(e) =>
                                    void handleSwitchAllClosureKind(e.target.value as ClosureKind)
                                  }
                                >
                                  <option value="tri_glide">Tri-Glide Slider</option>
                                  <option value="tack_button">Metal Tack Button</option>
                                  <option value="magnetic_snap">Hidden Magnetic</option>
                                  <option value="tuck_lock">Brass Tuck-Lock</option>
                                </select>
                              </div>
                            )}
                            {compiledClosures.length > 0 && (
                              <button
                                type="button"
                                className={closuresEngagedCount > 0 ? '' : 'primary'}
                                style={{ width: '100%' }}
                                onClick={handleToggleClosures}
                              >
                                {isButtonPlacket
                                  ? closuresEngagedCount > 0
                                    ? 'Unbutton Front Placket'
                                    : 'Button Up Front Placket'
                                  : isTriGlide
                                    ? closuresEngagedCount > 0
                                      ? 'Release Tri-Glide Straps'
                                      : 'Fasten Tri-Glide Straps'
                                    : isTackButton
                                      ? closuresEngagedCount > 0
                                        ? 'Unfasten Tack Buttons'
                                        : 'Fasten Tack Buttons'
                                      : closuresEngagedCount > 0
                                        ? 'Open Clasp'
                                        : 'Close Clasp'}
                              </button>
                            )}
                            {adjustableClosures.length > 0 && (
                              <div
                                style={{
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: 10,
                                  paddingTop: 6,
                                  borderTop: '1px solid var(--border-subtle)',
                                }}
                              >
                                {adjustableClosures.map((cl) => {
                                  const live = liveClosureStates?.find((s) => s.name === cl.name);
                                  const range = cl.adjustRangeMm ?? 0;
                                  const halfRange = range * 0.5;
                                  const isStepless = cl.kind === 'tri_glide';
                                  const slotCount = isStepless
                                    ? 3
                                    : Math.max(2, Math.min(7, cl.slots ?? 3));
                                  const curOff = live?.activeOffsetMm ?? cl.activeOffsetMm ?? 0;
                                  const curStack = live?.stackThicknessMm ?? cl.stackThicknessMm;
                                  const baseLen = live?.baseWorkingLengthMm ?? cl.baseWorkingLengthMm;
                                  const effLen =
                                    baseLen !== undefined ? baseLen + curOff : undefined;
                                  const slotOffsets = Array.from(
                                    { length: slotCount },
                                    (_, i) =>
                                      Math.round(
                                        (-halfRange + (i / (slotCount - 1)) * range) * 10,
                                      ) / 10,
                                  );
                                  const slotLabel = (idx: number): string => {
                                    if (slotCount === 3) {
                                      return idx === 0 ? 'Tight' : idx === 1 ? 'Standard' : 'Loose';
                                    }
                                    return `Hole ${idx + 1}`;
                                  };
                                  return (
                                    <div
                                      key={cl.name}
                                      style={{ display: 'flex', flexDirection: 'column', gap: 5 }}
                                    >
                                      <div
                                        style={{
                                          display: 'flex',
                                          justifyContent: 'space-between',
                                          alignItems: 'center',
                                          fontSize: 11.5,
                                        }}
                                      >
                                        <span style={{ fontWeight: 600 }}>
                                          {humanizeIdentifier(cl.name)}
                                        </span>
                                        <span
                                          style={{
                                            fontFamily: 'var(--mono)',
                                            fontSize: 11,
                                            color: 'var(--muted)',
                                          }}
                                        >
                                          {effLen !== undefined
                                            ? `${effLen.toFixed(0)}mm`
                                            : `${curOff > 0 ? `+${curOff.toFixed(1)}` : curOff.toFixed(1)}mm`}
                                          {effLen !== undefined && Math.abs(curOff) >= 0.4
                                            ? ` (${curOff > 0 ? '+' : ''}${curOff.toFixed(0)})`
                                            : ''}
                                          {live && live.engaged
                                            ? ` · ${live.tensionN.toFixed(1)}N`
                                            : ''}
                                        </span>
                                      </div>
                                      <div className="segmented-control">
                                        {slotOffsets.map((off, idx) => (
                                          <button
                                            key={`${cl.name}-slot-${idx}`}
                                            type="button"
                                            className={Math.abs(curOff - off) < 1.2 ? 'active' : ''}
                                            onClick={() => handleAdjustClosure(cl.name, off)}
                                            title={`Set ${humanizeIdentifier(cl.name)} to ${slotLabel(idx)} (${off > 0 ? '+' : ''}${off}mm)`}
                                          >
                                            {slotLabel(idx)}
                                          </button>
                                        ))}
                                      </div>
                                      <div className="control-stack">
                                        <input
                                          type="range"
                                          aria-label={`${humanizeIdentifier(cl.name)} effective strap length`}
                                          min={-halfRange}
                                          max={halfRange}
                                          step={0.5}
                                          value={curOff}
                                          onChange={(e) =>
                                            handleAdjustClosure(
                                              cl.name,
                                              Number(e.target.value),
                                              undefined,
                                              false,
                                            )
                                          }
                                          onPointerUp={(e) =>
                                            handleAdjustClosure(
                                              cl.name,
                                              Number((e.currentTarget as HTMLInputElement).value),
                                              undefined,
                                              true,
                                            )
                                          }
                                          onKeyUp={(e) =>
                                            handleAdjustClosure(
                                              cl.name,
                                              Number((e.currentTarget as HTMLInputElement).value),
                                              undefined,
                                              true,
                                            )
                                          }
                                          style={{ width: '100%', minWidth: 0 }}
                                        />
                                      </div>
                                      {isStepless && cl.tailAllowanceMm !== undefined && (
                                        <div
                                          style={{
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            fontSize: 10.5,
                                            color: 'var(--muted)',
                                          }}
                                        >
                                          <span>Range ±{halfRange.toFixed(0)}mm</span>
                                          <span>2D Tail +{cl.tailAllowanceMm.toFixed(0)}mm</span>
                                        </div>
                                      )}
                                      {cl.kind === 'tack_button' && (
                                        <div
                                          className="control-stack"
                                          style={{
                                            display: 'flex',
                                            flexDirection: 'row',
                                            alignItems: 'center',
                                            gap: 8,
                                            fontSize: 11,
                                            color: 'var(--muted)',
                                          }}
                                        >
                                          <span style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>
                                            Shank {curStack.toFixed(1)}mm
                                          </span>
                                          <input
                                            type="range"
                                            aria-label={`${humanizeIdentifier(cl.name)} shank height`}
                                            min={2.0}
                                            max={6.0}
                                            step={0.2}
                                            value={curStack}
                                            onChange={(e) =>
                                              handleAdjustClosure(
                                                cl.name,
                                                curOff,
                                                Number(e.target.value),
                                              )
                                            }
                                            style={{ flex: 1, minWidth: 0, width: '100%' }}
                                          />
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                                {hasUnsavedClosureAdjust && (
                                  <button
                                    type="button"
                                    style={{ width: '100%', fontSize: 11.5 }}
                                    onClick={() => void handleSaveClosureAdjustmentsToPattern()}
                                  >
                                    Save Adjusted Length to 2D Pattern
                                  </button>
                                )}
                              </div>
                            )}
                            {!mannequin && hasBagStrap && (
                              <div className="control-row">
                                <label>Strap Display</label>
                                <div className="segmented-control">
                                  <button
                                    type="button"
                                    className={strapPosture === 'rest' ? 'active' : ''}
                                    onClick={() => handleChangeStrapPosture('rest')}
                                  >
                                    Rest
                                  </button>
                                  <button
                                    type="button"
                                    className={strapPosture === 'hang' ? 'active' : ''}
                                    onClick={() => handleChangeStrapPosture('hang')}
                                  >
                                    Hang
                                  </button>
                                </div>
                              </div>
                            )}
                            {!mannequin && allSupportForms.length > 0 && (
                              <div className="control-row">
                                <label>Inner Stuffing</label>
                                <div className="segmented-control">
                                  <button
                                    type="button"
                                    className={supportFormMode === 'dynamic' ? 'active' : ''}
                                    onClick={() => handleChangeSupportFormMode('dynamic')}
                                  >
                                    Dynamic
                                  </button>
                                  <button
                                    type="button"
                                    className={supportFormMode === 'static' ? 'active' : ''}
                                    onClick={() => handleChangeSupportFormMode('static')}
                                  >
                                    Fixed
                                  </button>
                                  <button
                                    type="button"
                                    className={supportFormMode === 'off' ? 'active' : ''}
                                    onClick={() => handleChangeSupportFormMode('off')}
                                  >
                                    Empty
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        </section>
                      );
                    })()}

                    <OrnamentsPanel
                      enabled={embellishmentActive}
                      ir={ir}
                      placements={ornamentPlacements}
                      customAssets={ornamentCustomAssets}
                      selectedOrnamentId={selectedOrnamentId}
                      pinModeTarget={pinOrnamentTarget}
                      onStartPinMode={setPinOrnamentTarget}
                      onQuickPlace={handleQuickPlaceOrnament}
                      onUploadStl={(f) => void handleUploadOrnamentStl(f)}
                      onSelectOrnament={setSelectedOrnamentId}
                      onUpdateOrnament={handleUpdateOrnament}
                      onRemoveOrnament={handleRemoveOrnament}
                      onExportStl={handleExportOrnamentStl}
                    />

                    <section className="calm-section">
                      <div className="calm-section-head">
                        <span>Pattern Pieces ({panelNames.length})</span>
                      </div>
                      <div className="calm-piece-pills">
                        {panelNames.map((pName) => {
                          const desc = resolvePanelAppearance(ir, pName);
                          const hex = linearRgbToHex(desc.baseColorFactor);
                          const isActive = activePanelName === pName;
                          const isHovered = hoveredPanel === pName;
                          return (
                            <button
                              key={pName}
                              type="button"
                              className={`calm-piece-pill ${isActive ? 'selected' : ''} ${isHovered ? 'hovered' : ''}`}
                              onClick={() => handleSelectPanelInteractive(pName)}
                              onMouseEnter={() => setHoveredSidebarPanel(pName)}
                              onMouseLeave={() => setHoveredSidebarPanel(null)}
                            >
                              <span
                                className="swatch-dot"
                                style={{ background: hex, width: 9, height: 9 }}
                              />
                              <span>{humanizeIdentifier(pName)}</span>
                            </button>
                          );
                        })}
                      </div>

                      {activePanelAppearance && (materialNames.length > 1 || !mannequin) && (
                        <div className="calm-card" style={{ marginTop: 6 }}>
                          <div className="control-row">
                            <label htmlFor="calm-piece-mat">
                              {humanizeIdentifier(activePanelAppearance.panel)}
                            </label>
                            <select
                              id="calm-piece-mat"
                              value={activePanelAppearance.material}
                              onChange={(e) =>
                                void handlePatchLunarProperties(
                                  'panel',
                                  activePanelAppearance.panel,
                                  [{ prop: 'material', value: e.target.value }],
                                )
                              }
                            >
                              {materialNames.map((mName) => (
                                <option key={mName} value={mName}>
                                  {humanizeIdentifier(mName)}
                                </option>
                              ))}
                            </select>
                          </div>
                          {!mannequin && (
                            <div className="control-row" style={{ marginTop: 6 }}>
                              <label htmlFor="calm-piece-reinf">Stiffener</label>
                              <select
                                id="calm-piece-reinf"
                                value={
                                  ir.panels[activePanelAppearance.panel]?.reinforcement?.kind ??
                                  'none'
                                }
                                onChange={(e) => {
                                  stopAndResetPhysics();
                                  const val = e.target.value;
                                  void handlePatchLunarProperties(
                                    'panel',
                                    activePanelAppearance.panel,
                                    [{ prop: 'reinforcement', value: val === 'none' ? null : val }],
                                  );
                                }}
                              >
                                <option value="none">None (Soft)</option>
                                <option value="salpa">Salpa 0.8mm</option>
                                <option value="bontex">Bontex 1.2mm</option>
                                <option value="texon">Texon 1.0mm</option>
                                <option value="eva">EVA Foam 2.0mm</option>
                              </select>
                            </div>
                          )}
                        </div>
                      )}
                    </section>

                    {designerNumericParams.length > 0 && (
                      <section className="calm-section">
                        <div className="calm-section-head">
                          <span>Pattern Tweaks</span>
                        </div>
                        <div className="calm-card">
                          {designerNumericParams.slice(0, 6).map((p) => {
                            const baseVal = p.valueMmOrScalar ?? 0;
                            const curVal = sliderDrafts[p.name] ?? baseVal;
                            const { min: minV, max: maxV, step } = computeParamSliderBounds(
                              p.name,
                              baseVal,
                            );
                            const unit = p.unit ?? '';
                            const dirty = Math.abs(curVal - baseVal) > 1e-4;
                            const label = humanizeIdentifier(p.name);
                            return (
                              <div key={p.name} className="calm-slider-row">
                                <div className="control-row">
                                  <label>{label}</label>
                                  <span
                                    className="mono-val"
                                    style={{ color: dirty ? 'var(--accent)' : 'var(--muted)' }}
                                  >
                                    {curVal}
                                    {unit}
                                  </span>
                                </div>
                                <div className="calm-slider-track-row">
                                  <input
                                    type="range"
                                    min={minV}
                                    max={maxV}
                                    step={step}
                                    aria-label={label}
                                    value={curVal}
                                    onChange={(e) =>
                                      setSliderDrafts((prev) => ({
                                        ...prev,
                                        [p.name]: Number(e.target.value),
                                      }))
                                    }
                                  />
                                  {dirty && (
                                    <button
                                      type="button"
                                      className="primary calm-apply-mini"
                                      onClick={() =>
                                        void handleDirectPatchParam(p.name, `${curVal}${unit}`)
                                      }
                                    >
                                      Apply
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    )}
                  </div>
                )}

                {techMode && sidebarTab === 'vfs' && (
              <>
                <div className="section-label">
                  Active Mounts ({activeVfs?.revision ?? 'booting'})
                </div>
                {(activeVfs?.listMounts() ?? []).map((m) => (
                  <div key={m.prefix} className="vfs-item" style={{ cursor: 'default' }}>
                    <span>{m.prefix}</span>
                    <span className="vfs-meta">
                      {m.kind} {m.readonly ? 'RO' : 'RW'}
                    </span>
                  </div>
                ))}

                <div className="section-label">Mounted Files</div>
                {vfsFiles.map((file) => (
                  <div
                    key={file.path}
                    className={`vfs-item ${selectedVfsPath === file.path ? 'selected' : ''}`}
                    onClick={() => void handleSelectVfsFile(file.path)}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{file.path}</span>
                    <span className="vfs-meta">
                      {file.size > 1024 ? `${(file.size / 1024).toFixed(1)}k` : `${file.size}B`}
                    </span>
                  </div>
                ))}
              </>
            )}

                {techMode && sidebarTab === 'materials' && ir && (
              <>
                <div className="section-label">Cut Panels ↔ 3D Material Map</div>
                <div className="panel-chip-list">
                  {panelNames.map((pName) => {
                    const desc = resolvePanelAppearance(ir, pName);
                    const hex = linearRgbToHex(desc.baseColorFactor);
                    const isActive = activePanelName === pName;
                    const isHovered = hoveredPanel === pName;
                    return (
                      <button
                        key={pName}
                        className={`panel-map-chip ${isActive ? 'selected' : ''} ${isHovered ? 'hovered' : ''}`}
                        onClick={() => setSelectedPanel(pName)}
                        onMouseEnter={() => setHoveredSidebarPanel(pName)}
                        onMouseLeave={() => setHoveredSidebarPanel(null)}
                        title={`${pName} → ${desc.material} (${desc.surface?.ref ?? 'scalar-only@1'})`}
                      >
                        <span className="swatch-dot" style={{ background: hex }} />
                        <span className="panel-map-name">{pName}</span>
                        <span className="panel-map-mat">{desc.material}</span>
                      </button>
                    );
                  })}
                </div>

                {activePanelAppearance && (
                  <div className="plugin-card" style={{ marginTop: 8 }}>
                    <div className="plugin-card-head">
                      <strong style={{ fontFamily: 'var(--mono)', fontSize: 11.5 }}>
                        Panel: {activePanelAppearance.panel}
                      </strong>
                      <span className="status-pill">{activePanelAppearance.family}</span>
                    </div>

                    <div className="control-row" style={{ marginTop: 8 }}>
                      <label htmlFor="panel-mat-select">Assigned Material</label>
                      <select
                        id="panel-mat-select"
                        value={activePanelAppearance.material}
                        onChange={(e) =>
                          void handlePatchLunarProperties('panel', activePanelAppearance.panel, [
                            { prop: 'material', value: e.target.value },
                          ])
                        }
                      >
                        {materialNames.map((mName) => (
                          <option key={mName} value={mName}>
                            {mName}
                          </option>
                        ))}
                      </select>
                    </div>

                    {!mannequin && (
                      <div className="control-row" style={{ marginTop: 6 }}>
                        <label htmlFor="panel-reinf-select">Reinforcement</label>
                        <select
                          id="panel-reinf-select"
                          value={ir.panels[activePanelAppearance.panel]?.reinforcement?.kind ?? 'none'}
                          onChange={(e) => {
                            stopAndResetPhysics();
                            const val = e.target.value;
                            void handlePatchLunarProperties('panel', activePanelAppearance.panel, [
                              { prop: 'reinforcement', value: val === 'none' ? null : val },
                            ]);
                          }}
                        >
                          <option value="none">None (Unreinforced)</option>
                          <option value="salpa">Salpa 0.8mm (Bonded leather)</option>
                          <option value="bontex">Bontex 1.2mm (Bag board)</option>
                          <option value="texon">Texon 1.0mm (Luggage board)</option>
                          <option value="eva">EVA 2.0mm (Foam padding)</option>
                        </select>
                      </div>
                    )}

                    <div className="kv-grid">
                      <span>Part / Layer</span>
                      <span>
                        {activePanelAppearance.part} · {activePanelAppearance.layer}
                      </span>
                      <span>Profile</span>
                      <span>{activePanelAppearance.profileRef}</span>
                      <span>Surface</span>
                      <span>{activePanelAppearance.surface?.ref ?? 'scalar-only@1'}</span>
                      <span>Snapshot</span>
                      <span title={activePanelAppearance.snapshotHash}>
                        {activePanelAppearance.snapshotHash.slice(0, 12)}
                      </span>
                      <span>Thickness / GSM</span>
                      <span>
                        {activePanelAppearance.thicknessMm.toFixed(2)}mm
                        {activePanelAppearance.arealDensityKgM2 !== null
                          ? ` · ${Math.round(activePanelAppearance.arealDensityKgM2 * 1000)} gsm`
                          : ''}
                      </span>
                      {activePanelStrain && (
                        <>
                          <span>Pre-Wrap Strain</span>
                          <span>
                            max {activePanelStrain.maxPrincipalStretch.toFixed(2)}× · 3D/2D{' '}
                            {activePanelStrain.areaRatio3dTo2d.toFixed(2)}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                )}

                {compiledClosures.length > 0 && (() => {
                  const isButtonPlacket = compiledClosures.some((c) => c.kind === 'button');
                  const isTriGlide = compiledClosures.some((c) => c.kind === 'tri_glide');
                  const isTackButton = compiledClosures.some((c) => c.kind === 'tack_button');
                  const adjustableClosures = compiledClosures.filter(
                    (c) => (c.adjustRangeMm ?? 0) > 1e-3,
                  );
                  return (
                    <div className="plugin-card" style={{ marginTop: 8 }}>
                      <div className="plugin-card-head">
                        <strong style={{ fontFamily: 'var(--mono)', fontSize: 11.5 }}>
                          {isButtonPlacket
                            ? 'Button Placket'
                            : isTriGlide
                              ? 'Tri-Glide Sliders'
                              : isTackButton
                                ? 'Metal Tack Buttons'
                                : 'Closures'}{' '}
                          ({closuresEngagedCount}/{closuresTotalCount})
                        </strong>
                        <span className="status-pill ok">
                          {isButtonPlacket
                            ? closuresEngagedCount > 0
                              ? 'Buttoned'
                              : 'Unbuttoned'
                            : isTriGlide || isTackButton
                              ? closuresEngagedCount > 0
                                ? 'Fastened'
                                : 'Open'
                              : closuresEngagedCount > 0
                                ? 'Latched'
                                : 'Open'}
                        </span>
                      </div>
                      {!isButtonPlacket ? (
                        <div className="control-row" style={{ marginTop: 8 }}>
                          <label htmlFor="closure-kind-select">Clasp Hardware</label>
                          <select
                            id="closure-kind-select"
                            value={compiledClosures[0].kind}
                            onChange={(e) =>
                              void handleSwitchAllClosureKind(e.target.value as ClosureKind)
                            }
                          >
                            <option value="tri_glide">Tri-Glide Slider (日字调长扣 · 46mm)</option>
                            <option value="tack_button">Metal Tack Button (圆帽铆钉扣 · 12.5mm)</option>
                            <option value="magnetic_snap">Magnetic Disc (Hidden Flat · 14mm)</option>
                            <option value="tuck_lock">Tuck-Lock (Mechanical Brass · 22mm)</option>
                          </select>
                        </div>
                      ) : (
                        <div className="kv-grid" style={{ marginTop: 6 }}>
                          <span>Fastener Craft</span>
                          <span>
                            4-Hole Button ({compiledClosures[0].diameterMm}mm) + Keyhole Slit (
                            {compiledClosures[0].holeDiameterMm}mm)
                          </span>
                        </div>
                      )}
                      {adjustableClosures.length > 0 && (
                        <div
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 8,
                            marginTop: 8,
                            paddingTop: 6,
                            borderTop: '1px solid var(--border-subtle)',
                          }}
                        >
                          {adjustableClosures.map((cl) => {
                            const live = liveClosureStates?.find((s) => s.name === cl.name);
                            const range = cl.adjustRangeMm ?? 0;
                            const halfRange = range * 0.5;
                            const curOff = live?.activeOffsetMm ?? cl.activeOffsetMm ?? 0;
                            const curStack = live?.stackThicknessMm ?? cl.stackThicknessMm;
                            const effLen =
                              live?.effectiveLengthMm ??
                              (cl.baseWorkingLengthMm !== undefined
                                ? cl.baseWorkingLengthMm + curOff
                                : undefined);
                            return (
                              <div
                                key={`tech-${cl.name}`}
                                style={{ display: 'flex', flexDirection: 'column', gap: 4 }}
                              >
                                <div
                                  style={{
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    fontFamily: 'var(--mono)',
                                    fontSize: 10.5,
                                  }}
                                >
                                  <span>{cl.name}</span>
                                  <span>
                                    {effLen !== undefined
                                      ? `len ${effLen.toFixed(0)}mm (${curOff >= 0 ? '+' : ''}${curOff.toFixed(1)})`
                                      : `off ${curOff > 0 ? `+${curOff.toFixed(1)}` : curOff.toFixed(1)}mm · shank ${curStack.toFixed(1)}mm`}
                                  </span>
                                </div>
                                <div className="control-stack">
                                  <input
                                    type="range"
                                    min={-halfRange}
                                    max={halfRange}
                                    step={0.5}
                                    value={curOff}
                                    onChange={(e) =>
                                      handleAdjustClosure(
                                        cl.name,
                                        Number(e.target.value),
                                        undefined,
                                        false,
                                      )
                                    }
                                    onPointerUp={(e) =>
                                      handleAdjustClosure(
                                        cl.name,
                                        Number((e.currentTarget as HTMLInputElement).value),
                                        undefined,
                                        true,
                                      )
                                    }
                                    onKeyUp={(e) =>
                                      handleAdjustClosure(
                                        cl.name,
                                        Number((e.currentTarget as HTMLInputElement).value),
                                        undefined,
                                        true,
                                      )
                                    }
                                    style={{ width: '100%', minWidth: 0 }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                      <div className="kv-grid" style={{ marginTop: 6 }}>
                        {compiledClosures.map((cl) => {
                          const live = liveClosureStates?.find((s) => s.name === cl.name);
                          const engaged = live ? live.engaged : cl.initiallyClosed;
                          return (
                            <div key={cl.name} style={{ display: 'contents' }}>
                              <span>{cl.name}</span>
                              <span>
                                {cl.kind === 'button' ||
                                cl.kind === 'tack_button' ||
                                cl.kind === 'tri_glide'
                                  ? engaged
                                    ? `${
                                        cl.kind === 'tri_glide'
                                          ? 'Tri-Glide'
                                          : cl.kind === 'tack_button'
                                            ? 'Tack'
                                            : 'Buttoned'
                                      }${live ? ` · ${live.gapMm.toFixed(1)}mm · ${live.tensionN.toFixed(1)}N` : ''}`
                                    : `Open${live ? ` · ${live.gapMm.toFixed(1)}mm` : ''}`
                                  : `${engaged ? 'Closed' : 'Open'}${live ? ` · ${live.gapMm.toFixed(1)}mm` : ''} · ${
                                      cl.kind === 'magnetic_snap'
                                        ? `${cl.holdingForceN}N mag`
                                        : 'Mechanical'
                                    }`}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}

                <OrnamentsPanel
                  enabled={embellishmentActive}
                  ir={ir}
                  placements={ornamentPlacements}
                  customAssets={ornamentCustomAssets}
                  selectedOrnamentId={selectedOrnamentId}
                  pinModeTarget={pinOrnamentTarget}
                  onStartPinMode={setPinOrnamentTarget}
                  onQuickPlace={handleQuickPlaceOrnament}
                  onUploadStl={(f) => void handleUploadOrnamentStl(f)}
                  onSelectOrnament={setSelectedOrnamentId}
                  onUpdateOrnament={handleUpdateOrnament}
                  onRemoveOrnament={handleRemoveOrnament}
                  onExportStl={handleExportOrnamentStl}
                />

                <div className="section-label">Materials ({materialNames.length})</div>
                {materialNames.map((mName) => {
                  const mat = ir.materials[mName];
                  const hex = linearRgbToHex(mat.appearance.baseColorFactor);
                  const grainDeg = Math.round((mat.fabrication.grainAngleRad * 180) / Math.PI);
                  const roughPct = Math.round(mat.appearance.roughnessFactor * 100);
                  const clearcoatPct = Math.round(
                    (mat.appearance.clearcoat?.clearcoatFactor ?? 0) * 100,
                  );
                  const currentSurfaceRef = mat.appearance.surface?.ref ?? 'scalar-only@1';
                  const normalPct = Math.round(
                    (mat.appearance.surface?.normalStrength ?? 0) * 100,
                  );
                  const tileScaleMm = Math.round(
                    mat.appearance.surface?.textureScaleMm ??
                      mat.appearance.surface?.physicalTileMm?.width ??
                      200,
                  );

                  return (
                    <div
                      key={mName}
                      className={`plugin-card material-card ${hoveredMaterialName === mName ? 'hovered' : ''}`}
                    >
                      <div className="plugin-card-head">
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <span className="swatch-dot" style={{ background: hex }} />
                          <strong style={{ fontFamily: 'var(--mono)', fontSize: 12 }}>
                            {mName}
                          </strong>
                        </span>
                        <span className="vfs-meta">{mat.profileRef}</span>
                      </div>

                      <div className="control-row">
                        <label>Base Color</label>
                        <div className="color-input-wrap">
                          <input
                            type="color"
                            aria-label={`${mName} base color`}
                            value={hex}
                            onChange={(e) =>
                              void handlePatchLunarProperties('material', mName, [
                                { prop: 'base_color', value: `"${e.target.value.toUpperCase()}"` },
                              ])
                            }
                          />
                          <span className="mono-val">{hex}</span>
                        </div>
                      </div>

                      <div className="control-row">
                        <label>Surface Map</label>
                        <select
                          aria-label={`${mName} surface map`}
                          value={currentSurfaceRef}
                          onChange={(e) =>
                            void handlePatchLunarProperties('material', mName, [
                              { prop: 'surface', value: `"${e.target.value}"` },
                              { prop: 'texture_scale', value: null },
                            ])
                          }
                        >
                          {(capabilities?.surfaces ?? []).map((s) => (
                            <option key={s.ref} value={s.ref}>
                              {s.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="control-stack">
                        <div className="control-row">
                          <label>Grain Angle</label>
                          <span className="mono-val">{grainDeg}°</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={180}
                          step={5}
                          aria-label={`${mName} grain angle`}
                          value={((grainDeg % 180) + 180) % 180}
                          onChange={(e) =>
                            void handlePatchLunarProperties('material', mName, [
                              { prop: 'grain_angle', value: `${e.target.value}deg` },
                            ])
                          }
                        />
                        <div className="quick-angle-row">
                          {[
                            { label: '0° Warp', deg: 0 },
                            { label: '45° Bias', deg: 45 },
                            { label: '90° Weft', deg: 90 },
                          ].map((preset) => (
                            <button
                              key={preset.deg}
                              className={grainDeg === preset.deg ? 'active' : ''}
                              onClick={() =>
                                void handlePatchLunarProperties('material', mName, [
                                  { prop: 'grain_angle', value: `${preset.deg}deg` },
                                ])
                              }
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="control-stack">
                        <div className="control-row">
                          <label>Roughness</label>
                          <span className="mono-val">{roughPct}%</span>
                        </div>
                        <input
                          type="range"
                          min={10}
                          max={100}
                          step={1}
                          aria-label={`${mName} roughness`}
                          value={roughPct}
                          onChange={(e) =>
                            void handlePatchLunarProperties('material', mName, [
                              { prop: 'roughness', value: `${e.target.value}%` },
                            ])
                          }
                        />
                      </div>

                      {mat.appearance.surface && (
                        <>
                          <div className="control-stack">
                            <div className="control-row">
                              <label>Normal Strength</label>
                              <span className="mono-val">{normalPct}%</span>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={100}
                              step={5}
                              aria-label={`${mName} normal strength`}
                              value={normalPct}
                              onChange={(e) =>
                                void handlePatchLunarProperties('material', mName, [
                                  { prop: 'normal_strength', value: `${e.target.value}%` },
                                ])
                              }
                            />
                          </div>

                          <div className="control-row">
                            <label>Tile Scale (mm)</label>
                            <input
                              type="number"
                              min={6}
                              max={800}
                              step={2}
                              style={{ width: 82 }}
                              aria-label={`${mName} texture scale`}
                              value={tileScaleMm}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                if (Number.isFinite(val) && val >= 4) {
                                  void handlePatchLunarProperties('material', mName, [
                                    { prop: 'texture_scale', value: `${Math.round(val)}mm` },
                                  ]);
                                }
                              }}
                            />
                          </div>
                        </>
                      )}

                      <div className="control-stack">
                        <div className="control-row">
                          <label>Clearcoat</label>
                          <span className="mono-val">{clearcoatPct}%</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={60}
                          step={1}
                          aria-label={`${mName} clearcoat`}
                          value={clearcoatPct}
                          onChange={(e) =>
                            void handlePatchLunarProperties('material', mName, [
                              { prop: 'clearcoat', value: `${e.target.value}%` },
                            ])
                          }
                        />
                      </div>
                    </div>
                  );
                })}

                {fitAudit && fitAudit.measurements.length > 0 && (
                  <div className="plugin-card">
                    <div className="plugin-card-head">
                      <strong>2D Fit &amp; Ease Audit</strong>
                      <button
                        style={{ padding: '2px 6px', fontSize: 10.5 }}
                        onClick={() => void handleSelectVfsFile('/scene/fit-audit.json')}
                      >
                        JSON
                      </button>
                    </div>
                    <div className="fit-table">
                      {fitAudit.measurements.map((m) => (
                        <div key={m.zone} className="fit-row">
                          <span className="fit-zone">{m.zone}</span>
                          <span className="mono-val">
                            {m.garmentNetMm.toFixed(0)} / {m.mannequinMm.toFixed(0)}mm
                            {m.dartIntakeMm > 0 ? ` (-${m.dartIntakeMm.toFixed(0)} dart)` : ''}
                          </span>
                          <span
                            className={`status-pill ${
                              m.status === 'negative-ease-tight' ? 'err' : 'ok'
                            }`}
                          >
                            {m.easeMm >= 0 ? `+${m.easeMm.toFixed(0)}` : m.easeMm.toFixed(0)}mm
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {seamAudit && seamAudit.totalSeams > 0 && (
                  <div className="plugin-card">
                    <div className="plugin-card-head">
                      <strong>3D Seam Residual Audit</strong>
                      <button
                        style={{ padding: '2px 6px', fontSize: 10.5 }}
                        onClick={() => void handleSelectVfsFile('/scene/seam-audit.json')}
                      >
                        JSON
                      </button>
                    </div>
                    <div className="kv-grid">
                      <span>Seams Tracked</span>
                      <span>{seamAudit.totalSeams}</span>
                      <span>Mean 3D Gap</span>
                      <span>{seamAudit.globalMeanGapMm.toFixed(1)} mm</span>
                      <span>Max 3D Gap</span>
                      <span>{seamAudit.globalMaxGapMm.toFixed(1)} mm</span>
                    </div>
                  </div>
                )}

                {strainAudit && (
                  <div className="plugin-card">
                    <div className="plugin-card-head">
                      <strong>Pre-Wrap Strain Audit</strong>
                      <button
                        style={{ padding: '2px 6px', fontSize: 10.5 }}
                        onClick={() => void handleSelectVfsFile('/scene/strain-audit.json')}
                      >
                        JSON
                      </button>
                    </div>
                    <div className="kv-grid">
                      <span>Max Principal σ₁</span>
                      <span>{strainAudit.globalMaxStretch.toFixed(2)}×</span>
                      <span>Mean Principal σ₁</span>
                      <span>{strainAudit.globalMeanStretch.toFixed(2)}×</span>
                      <span>Area &gt;15% Strain</span>
                      <span>{Math.round(strainAudit.globalFractionOver15Pct * 100)}%</span>
                    </div>
                  </div>
                )}
              </>
            )}

                {techMode && sidebarTab === 'plugins' && (
              <>
                <div className="section-label">Cordis Hot-Pluggable Extensions</div>
                {PLUGIN_CATALOG.map((item) => (
                  <div key={item.id} className="plugin-card">
                    <div className="plugin-card-head">
                      <strong style={{ fontFamily: 'var(--mono)', fontSize: 11.5 }}>
                        {item.title}
                      </strong>
                      <button
                        className={pluginState[item.id] ? 'primary' : ''}
                        style={{ padding: '2px 8px', fontSize: 11 }}
                        onClick={() => void handleTogglePlugin(item.id)}
                      >
                        {pluginState[item.id] ? 'Active' : 'Off'}
                      </button>
                    </div>
                    <p>{item.desc}</p>
                  </div>
                ))}

                {capabilities && (
                  <div className="plugin-card">
                    <strong>Live Service Capabilities</strong>
                    <div className="kv-grid">
                      <span>Shapes</span>
                      <span>{capabilities.shapes.length}</span>
                      <span>Materials</span>
                      <span>{capabilities.materialProfiles.length}</span>
                      <span>PBR Surfaces</span>
                      <span>{capabilities.surfaces.length}</span>
                      <span>Seam Planners</span>
                      <span>{capabilities.seamTypes.length}</span>
                      <span>Custom Blocks</span>
                      <span>{capabilities.customBlocks.map((b) => b.type).join(', ') || 'none'}</span>
                      <span>Export Layers</span>
                      <span>
                        {capabilities.exportContributors.map((e) => e.id).join(', ') || 'none'}
                      </span>
                      <span>2D Meshers</span>
                      <span>{capabilities.meshers.map((m) => m.id).join(', ') || 'fallback'}</span>
                      <span>Worker Physics</span>
                      <span>{workerOffThread ? 'Web Worker (Off-Thread)' : 'Main Thread Fallback'}</span>
                      <span>Persistent VFS</span>
                      <span>{opfsBackend ? `/workspace (${opfsBackend})` : 'Initializing…'}</span>
                    </div>
                  </div>
                )}

                {capabilities && (
                  <div className="plugin-card">
                    <div className="plugin-card-head">
                      <strong>Arrangement Strategies ({capabilities.arrangementStrategies.length})</strong>
                      <span className="status-pill ok">
                        {runtime.mannequin?.getActiveArrangementStrategyId() ?? 'none'}
                      </span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6, fontSize: 11, fontFamily: 'var(--mono)' }}>
                      {capabilities.arrangementStrategies.map((st) => {
                        const active = runtime.mannequin?.getActiveArrangementStrategyId() === st.id;
                        return (
                          <div
                            key={st.id}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              color: active ? 'var(--accent)' : 'var(--muted)',
                            }}
                          >
                            <span>{active ? '● ' : '○ '}{st.id}</span>
                            <span>p={st.priority}</span>
                          </div>
                        );
                      })}
                    </div>
                    <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                      <button
                        style={{ flex: 1, fontSize: 11 }}
                        onClick={() => void handleDownloadVfsFile('/scene/arrangement.json', `${exampleId}-arrangement.json`)}
                      >
                        Export arrangement.json
                      </button>
                      <button
                        style={{ flex: 1, fontSize: 11 }}
                        onClick={() => arrangementInputRef.current?.click()}
                      >
                        Import JSON
                      </button>
                      <input
                        ref={arrangementInputRef}
                        type="file"
                        accept=".json"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleImportArrangementFile(f);
                          e.target.value = '';
                        }}
                      />
                    </div>
                  </div>
                )}

                <div className="plugin-card">
                  <div className="plugin-card-head">
                    <strong>External Pro Bridge (HTTP)</strong>
                    <span className="vfs-meta">pro-bridge@1</span>
                  </div>
                  <p style={{ marginBottom: 6 }}>
                    Dispatch <code>/scene/solver-ir.json</code> to Python Warp / DiffCloth server (
                    <code>backends/pro-bridge-python/server.py</code>) for external solve &amp; gradients.
                  </p>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      value={proBridgeUrl}
                      onChange={(e) => setProBridgeUrl(e.target.value)}
                      style={{ flex: 1, fontSize: 11, fontFamily: 'var(--mono)' }}
                      aria-label="Pro Bridge HTTP endpoint"
                    />
                    <button
                      className="primary"
                      disabled={proBridgeBusy}
                      style={{ fontSize: 11 }}
                      onClick={() => void handleRunProBridgeHttp()}
                    >
                      {proBridgeBusy ? 'Solving…' : 'Run'}
                    </button>
                  </div>
                  {proBridgeError && (
                    <p className="diag-err" style={{ fontFamily: 'var(--mono)', fontSize: 10.5, marginTop: 6 }}>
                      {proBridgeError}
                    </p>
                  )}
                  {proBridgeResult && (
                    <div className="kv-grid" style={{ marginTop: 6 }}>
                      <span>Backend</span>
                      <span>{proBridgeResult.backend} ({proBridgeResult.backendVersion})</span>
                      <span>Iterations</span>
                      <span>{proBridgeResult.iterations} · {proBridgeResult.wallTimeMs}ms</span>
                      {proBridgeResult.parameterGradients &&
                        Object.entries(proBridgeResult.parameterGradients).map(([k, v]) => (
                          <div key={k} style={{ display: 'contents' }}>
                            <span>{k}</span>
                            <span>{Number(v).toFixed(4)}</span>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              </>
            )}

                {techMode && sidebarTab === 'overlay' && (() => {
              const numericParams = extractEditableParams(activeSourceText, ir).filter(
                (p) => p.valueMmOrScalar !== null && p.name !== 'panel_gap',
              );
              const friendlyLabel = (name: string) =>
                name
                  .split('_')
                  .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
                  .join(' ');
              const decisionCount = proposalManager.artifacts.decisionTrace.length;

              return (
              <>
                <div className="section-label">Design Assist · Cybernetic Sandbox</div>
                <p style={{ color: 'var(--muted)', fontSize: 11.5, marginTop: 0, marginBottom: 8 }}>
                  Explore fit &amp; proportion refinements safely in an isolated physics sandbox.
                  Your live pattern never changes until you click <strong>Apply to Pattern</strong>.
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                  <button
                    className="primary"
                    style={{ flex: '1 1 100%' }}
                    disabled={Boolean(cyberBusy)}
                    onClick={() => void handleAutoOptimize()}
                  >
                    ✨ Auto-Refine Fit in Sandbox
                  </button>
                  <button
                    style={{ flex: 1 }}
                    disabled={Boolean(cyberBusy)}
                    onClick={() => void handleDiagnoseFit()}
                  >
                    Diagnose Fit
                  </button>
                  <button
                    style={{ flex: 1 }}
                    disabled={Boolean(cyberBusy)}
                    onClick={() => void handleRunGradeAudit()}
                  >
                    {mannequin ? 'Grade S/M/L' : 'Param Sweep'}
                  </button>
                  <button
                    style={{ flex: 1 }}
                    disabled={Boolean(cyberBusy)}
                    onClick={() => void handleRenderMultiViews()}
                  >
                    4-View Map
                  </button>
                </div>
                {cyberBusy && (
                  <p style={{ color: 'var(--accent)', fontFamily: 'var(--mono)', fontSize: 11, marginTop: 0 }}>
                    ⟳ {cyberBusy}
                  </p>
                )}
                {proposalError && (
                  <p className="diag-err" style={{ fontFamily: 'var(--mono)', fontSize: 11 }}>
                    {proposalError}
                  </p>
                )}

                {fitDiagnosis && (
                  <div className="plugin-card" style={{ marginBottom: 8 }}>
                    <div className="plugin-card-head">
                      <strong>Fit Diagnosis</strong>
                      <span
                        className={`status-pill ${
                          fitDiagnosis.verdict === 'optimal' || fitDiagnosis.verdict === 'acceptable'
                            ? 'ok'
                            : 'err'
                        }`}
                      >
                        {fitDiagnosis.fitScore}/100 · {fitDiagnosis.verdict}
                      </span>
                    </div>
                    <p style={{ marginBottom: 6 }}>{fitDiagnosis.summary}</p>
                    {fitDiagnosis.hotspots.slice(0, 3).map((hs) => (
                      <div
                        key={hs.id}
                        style={{
                          fontSize: 11,
                          fontFamily: 'var(--mono)',
                          color: hs.severity === 'critical' ? '#f87171' : '#fbbf24',
                          marginBottom: 4,
                        }}
                      >
                        • [{hs.id}] {hs.summary}
                      </div>
                    ))}
                    {fitDiagnosis.suggestedLevers.slice(0, 2).map((lever, idx) => (
                      <button
                        key={idx}
                        disabled={Boolean(cyberBusy)}
                        style={{ width: '100%', marginTop: 4, fontSize: 11 }}
                        onClick={() => void handleTestLeverInSandbox(lever)}
                      >
                        Test Fix in Sandbox: {friendlyLabel(lever.paramName ?? lever.propertyName ?? '')} →{' '}
                        {lever.suggestedValue}
                      </button>
                    ))}
                  </div>
                )}

                {numericParams.length > 0 && (
                  <div className="plugin-card" style={{ marginBottom: 8 }}>
                    <div className="plugin-card-head">
                      <strong>Quick Pattern Adjustments</strong>
                      <span className="vfs-meta">Zero-Code</span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 7, marginTop: 4 }}>
                      {numericParams.slice(0, 4).map((p) => {
                        const baseVal = p.valueMmOrScalar ?? 0;
                        const curVal = sliderDrafts[p.name] ?? baseVal;
                        const { min: minV, max: maxV, step } = computeParamSliderBounds(
                          p.name,
                          baseVal,
                        );
                        const unit = p.unit ?? '';
                        const dirty = Math.abs(curVal - baseVal) > 1e-4;
                        return (
                          <div key={p.name} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5 }}>
                              <span>{friendlyLabel(p.name)}</span>
                              <span style={{ fontFamily: 'var(--mono)', color: dirty ? 'var(--accent)' : 'var(--muted)' }}>
                                {curVal}
                                {unit}
                              </span>
                            </div>
                            <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                              <input
                                type="range"
                                min={minV}
                                max={maxV}
                                step={step}
                                value={curVal}
                                onChange={(e) =>
                                  setSliderDrafts((prev) => ({
                                    ...prev,
                                    [p.name]: Number(e.target.value),
                                  }))
                                }
                                style={{ flex: 1 }}
                              />
                              {dirty && (
                                <button
                                  className="primary"
                                  disabled={Boolean(cyberBusy)}
                                  style={{ padding: '2px 7px', fontSize: 10.5 }}
                                  onClick={() =>
                                    void handleTestSliderParam(
                                      p.name,
                                      `${curVal}${unit}`,
                                      friendlyLabel(p.name),
                                    )
                                  }
                                >
                                  Test
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {gradeReport && (
                  <div className="plugin-card" style={{ marginBottom: 8 }}>
                    <div className="plugin-card-head">
                      <strong>Grading Matrix ({gradeReport.passedVariants}/{gradeReport.totalVariants})</strong>
                      <button
                        style={{ padding: '1px 6px', fontSize: 10 }}
                        onClick={() => void handleSelectVfsFile('/cybernetic/grade-audit.json')}
                      >
                        JSON
                      </button>
                    </div>
                    <div className="kv-grid">
                      {gradeReport.variants.map((v) => (
                        <div key={v.label} style={{ display: 'contents' }}>
                          <span>{v.label}</span>
                          <span style={{ color: v.pass ? '#4ade80' : '#f87171' }}>
                            {v.fitScore}/100 · σ₁ {v.globalMaxStretch.toFixed(2)}× · C:{v.penetratingVertices}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {renderedViews && (
                  <div className="plugin-card" style={{ marginBottom: 8 }}>
                    <div className="plugin-card-head">
                      <strong>4-View Strain Gallery</strong>
                      <span className="vfs-meta">{renderedViews.mode}</span>
                    </div>
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '1fr 1fr',
                        gap: 6,
                        marginTop: 6,
                      }}
                    >
                      {renderedViews.views.map((v) => (
                        <button
                          key={v.vfsPath}
                          style={{
                            padding: 3,
                            background: '#11141a',
                            border: '1px solid var(--border)',
                            borderRadius: 6,
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            gap: 3,
                          }}
                          title={`Open ${v.vfsPath}`}
                          onClick={() => void handleSelectVfsFile(v.vfsPath)}
                        >
                          {v.format === 'svg' && (
                            <img
                              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(v.content)}`}
                              alt={`${v.view} strain preview`}
                              style={{ width: '100%', height: 92, objectFit: 'contain', borderRadius: 4 }}
                            />
                          )}
                          <span style={{ fontSize: 10, fontFamily: 'var(--mono)', color: 'var(--muted)' }}>
                            {v.view.toUpperCase()}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="section-label">
                  Sandbox Proposals ({proposals.length})
                </div>
                {proposals.length === 0 && (
                  <p style={{ color: 'var(--muted)', fontSize: 11.5, marginTop: 0 }}>
                    Click <strong>✨ Auto-Refine Fit</strong> or drag any pattern slider above to
                    preview physics-verified improvements here.
                  </p>
                )}
                {proposals
                  .slice()
                  .reverse()
                  .map((p) => {
                    const verdict = p.physicsEvaluation?.deltaFromBaseline?.verdict;
                    return (
                      <div key={p.id} className="plugin-card">
                        <div className="plugin-card-head">
                          <strong style={{ fontFamily: 'var(--mono)' }}>{p.id}</strong>
                          <span
                            className={`status-pill ${
                              p.status === 'applied' || verdict === 'improved'
                                ? 'ok'
                                : verdict === 'regressed'
                                  ? 'err'
                                  : ''
                            }`}
                          >
                            {p.status === 'pending' && verdict
                              ? verdict === 'improved'
                                ? 'Improved ✓'
                                : verdict === 'regressed'
                                  ? 'Regressed ✗'
                                  : 'Neutral'
                              : p.status}
                          </span>
                        </div>
                        <p style={{ marginBottom: 6 }}>
                          {p.summary} ·{' '}
                          {p.compile.ok
                            ? `Area ${(p.compile.cutAreaMm2 / 1e6).toFixed(3)} m²`
                            : 'Compile failed'}
                        </p>
                        {p.physicsEvaluation && (
                          <div
                            style={{
                              fontSize: 11,
                              fontFamily: 'var(--mono)',
                              padding: '6px 8px',
                              borderRadius: 6,
                              marginBottom: 6,
                              background: 'rgba(15, 23, 42, 0.72)',
                              border: `1px solid ${
                                verdict === 'improved'
                                  ? '#22c55e'
                                  : verdict === 'regressed'
                                    ? '#ef4444'
                                    : '#475569'
                              }`,
                            }}
                          >
                            <div>
                              <strong>What-If Physics:</strong>{' '}
                              {p.physicsEvaluation.deltaFromBaseline?.summary ??
                                `Fit Score ${p.physicsEvaluation.fitScore}/100`}
                            </div>
                            {p.physicsEvaluation.visualDiff && (
                              <div
                                style={{
                                  display: 'grid',
                                  gridTemplateColumns: '1fr 1fr',
                                  gap: 6,
                                  marginTop: 6,
                                }}
                              >
                                <div style={{ textAlign: 'center' }}>
                                  <img
                                    src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(p.physicsEvaluation.visualDiff.beforeSvg)}`}
                                    alt="Before strain preview"
                                    style={{ width: '100%', height: 96, objectFit: 'contain', borderRadius: 4, background: '#0b0e14' }}
                                  />
                                  <div style={{ fontSize: 10, color: 'var(--muted)' }}>BEFORE</div>
                                </div>
                                <div style={{ textAlign: 'center' }}>
                                  <img
                                    src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(p.physicsEvaluation.visualDiff.afterSvg)}`}
                                    alt="After strain preview"
                                    style={{ width: '100%', height: 96, objectFit: 'contain', borderRadius: 4, background: '#0b0e14' }}
                                  />
                                  <div style={{ fontSize: 10, color: '#4ade80' }}>AFTER</div>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                        {p.optimizationRounds && p.optimizationRounds.length > 0 && (
                          <details style={{ marginBottom: 6, fontSize: 11 }}>
                            <summary style={{ cursor: 'pointer', color: 'var(--accent)' }}>
                              Optimization Rationale ({p.optimizationRounds.length} rounds)
                            </summary>
                            <div style={{ marginTop: 4, display: 'flex', flexDirection: 'column', gap: 4 }}>
                              {p.optimizationRounds.map((r) => (
                                <div key={r.round} style={{ fontFamily: 'var(--mono)', color: 'var(--muted)' }}>
                                  R{r.round}: {r.rationale}
                                </div>
                              ))}
                            </div>
                          </details>
                        )}
                        {p.manifestDiff && (
                          <ManifestDiffBlock
                            diff={p.manifestDiff}
                            candidateManifest={p.candidateManifest}
                          />
                        )}
                        {p.diff[0]?.unifiedDiff && (
                          <details style={{ marginBottom: 6, fontSize: 11 }}>
                            <summary style={{ cursor: 'pointer', color: 'var(--muted)' }}>
                              Inspect Pattern Diff
                            </summary>
                            <div className="diff-block" style={{ marginTop: 4 }}>
                              {p.diff[0].unifiedDiff}
                            </div>
                          </details>
                        )}
                        {p.status === 'pending' && (
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            {!p.physicsEvaluation && (
                              <button
                                disabled={Boolean(cyberBusy)}
                                onClick={() => void handleEvaluateProposal(p.id)}
                              >
                                What-If Physics
                              </button>
                            )}
                            <button
                              className="primary"
                              style={{ flex: 1 }}
                              onClick={() => void handleApplyProposal(p.id)}
                            >
                              Apply to Pattern
                            </button>
                            <button
                              className="danger"
                              onClick={() => handleDiscardProposal(p.id)}
                            >
                              Keep Original
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginTop: 10,
                    paddingTop: 8,
                    borderTop: '1px solid var(--border)',
                    fontSize: 11,
                    color: 'var(--muted)',
                  }}
                >
                  <span>Reflective Decision Log ({decisionCount})</span>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      style={{ padding: '2px 7px', fontSize: 10.5 }}
                      onClick={() => void handleSelectVfsFile('/cybernetic/decision-trace.json')}
                    >
                      View
                    </button>
                    <button
                      style={{ padding: '2px 7px', fontSize: 10.5 }}
                      onClick={() =>
                        void handleDownloadVfsFile(
                          '/cybernetic/decision-trace.json',
                          `${exampleId}-decision-trace.json`,
                        )
                      }
                    >
                      Download JSON
                    </button>
                  </div>
                </div>

                <details style={{ marginTop: 8 }}>
                  <summary style={{ cursor: 'pointer', fontSize: 11, color: 'var(--muted)' }}>
                    Advanced: Raw Source Patch (VFS CoW Overlay)
                  </summary>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                    <input
                      value={searchText}
                      onChange={(e) => setSearchText(e.target.value)}
                      placeholder="Exact search string in /src/project.lunar"
                    />
                    <input
                      value={replaceText}
                      onChange={(e) => setReplaceText(e.target.value)}
                      placeholder="Replacement text"
                    />
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        className="primary"
                        style={{ flex: 1 }}
                        disabled={Boolean(cyberBusy)}
                        onClick={() => void handleProposeOverlayEdit(true)}
                      >
                        Propose + What-If
                      </button>
                      <button
                        disabled={Boolean(cyberBusy)}
                        onClick={() => void handleProposeOverlayEdit(false)}
                      >
                        Compile Only
                      </button>
                    </div>
                  </div>
                </details>
              </>
              );
            })()}
              </div>
            </aside>
            <div
              className="resize-handle vertical"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize left sidebar"
              title="Drag to resize · Double-click to reset"
              onPointerDown={handleStartLeftResize}
              onDoubleClick={() => updateLayout({ leftWidth: DEFAULT_WORKSPACE_LAYOUT.leftWidth })}
            />
          </>
        )}

        {layout.projectorOpen && projectorActive && (
          <>
            <aside
              className={`projector-dock-aside ${layout.projectorExpanded ? 'is-expanded' : ''}`}
              style={layout.projectorExpanded ? undefined : { width: layout.projectorWidth }}
              data-projector-dock="true"
            >
              <ProjectorPanel
                scene={projectorScene}
                calibration={projectorCalibration}
                nest={projectorNest}
                locale={locale}
                expanded={layout.projectorExpanded}
                externalWindowInfo={projectorPopoutInfo}
                onChangeCalibration={handleChangeProjectorCalibration}
                onResetCalibration={handleResetProjectorCalibration}
                onChangeNest={handleChangeProjectorNest}
                onAutoNest={handleAutoNestProjector}
                onOpenCalibrateWindow={handleOpenProjectorCalibrate}
                onOpenOutputWindow={handleOpenProjectorOutput}
                onToggleExpanded={() =>
                  updateLayout({ projectorExpanded: !layout.projectorExpanded })
                }
                onClose={() =>
                  updateLayout({ projectorOpen: false, projectorExpanded: false })
                }
              />
            </aside>
            {!layout.projectorExpanded && (
              <div
                className="resize-handle vertical"
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize projector panel"
                title="Drag to resize Projector panel · Double-click to reset"
                onPointerDown={handleStartProjectorResize}
                onDoubleClick={() =>
                  updateLayout({ projectorWidth: DEFAULT_WORKSPACE_LAYOUT.projectorWidth })
                }
              />
            )}
          </>
        )}

        {!(layout.projectorOpen && layout.projectorExpanded && projectorActive) && (
        <main
          ref={centerStageRef}
          className={`center-stage ${
            layout.centerView === 'draft'
              ? `${isMobileViewport ? 'split-vertical' : 'split-horizontal'} view-draft`
              : `split-${effectiveSplitDirection} view-${layout.centerView}`
          }`}
        >
          {layout.centerView === 'draft' && patternEditorActive ? (
            <>
              <div
                className="center-pane-slot"
                style={draftShow3D ? { flex: '0.62 1 0%' } : { flex: '1 1 0%' }}
              >
                <PatternDraftPanel
                  ir={ir}
                  svgText={svgText}
                  panelNames={panelNames}
                  activePanelName={activePanelName}
                  allContours={draftAllContours}
                  allBaseContours={draftAllBaseContours}
                  baseContour={draftBaseContour}
                  activeContour={draftActiveContour}
                  overrides={draftOverrides}
                  seamWalk={seamWalkAudit}
                  show3DPreview={draftShow3D}
                  onSelectPanel={(pName) => handleSelectPanelInteractive(pName)}
                  onUpdateOverrides={(nextOv, opts) => {
                    void handleUpdateDraftOverrides(nextOv, opts);
                  }}
                  onResetPanel={(pName) => {
                    void handleResetDraftPanel(pName);
                  }}
                  onToggle3DPreview={() => setDraftShow3D((v) => !v)}
                  onCloseDraft={() => setCenterView('split')}
                />
              </div>
              {draftShow3D && (
                <div className="center-pane-slot draft-3d-companion" style={{ flex: '0.38 1 0%' }}>
                  <Viewport3D
                    ir={ir}
                    projectKey={exampleId}
                    mannequin={mannequin}
                    defaultMannequinPreset={defaultMannequinPreset}
                    supportForms={supportForms}
                    hasAnySupportForms={allSupportForms.length > 0}
                    supportFormMode={supportFormMode}
                    hasClosures={closuresTotalCount > 0}
                    closuresEngagedCount={closuresEngagedCount}
                    closuresTotalCount={closuresTotalCount}
                    arrangementMode={arrangementMode}
                    bagArrangement={bagArrangement}
                    hasBagStrap={hasBagStrap}
                    strapPosture={strapPosture}
                    panelMeshes={panelMeshes}
                    collisionAudit={collisionAudit}
                    fitAudit={fitAudit}
                    strainFields={strainFields}
                    strainAudit={strainAudit}
                    hasCustomBodyOverrides={hasCustomBodyOverrides}
                    seamAudit={seamAudit}
                    meshQuality={meshQuality}
                    mesherConfig={mesherConfig}
                    physicsActive={Boolean(physicsSnapshot)}
                    solverMode={solverMode}
                    simRunning={simRunning || proSolving}
                    proSolving={proSolving}
                    proProgress={proProgress}
                    physicsSnapshot={physicsSnapshot}
                    grabMode={grabMode}
                    selectedPanel={selectedPanel}
                    hoveredPanel={hoveredPanel}
                    hoveredSurface={hoveredSurface}
                    onSelectPanel={handleSelectPanelInteractive}
                    onHoverSurface={setHoveredSurface}
                    onUpdateMesherConfig={handleUpdateMesherConfig}
                    onChangeMannequinPreset={handleChangeMannequinPreset}
                    onResetMannequinPreset={handleResetMannequinPreset}
                    onChangeBagArrangement={handleChangeBagArrangement}
                    onChangeStrapPosture={handleChangeStrapPosture}
                    onChangeSupportFormMode={handleChangeSupportFormMode}
                    onToggleClosures={handleToggleClosures}
                    onLoadStlFile={handleLoadStlFile}
                    onChangeSolverMode={handleChangeSolverMode}
                    onToggleSimRunning={handleToggleSimRunning}
                    onCancelProSolve={handleCancelProSolve}
                    onResetSim={handleResetSim}
                    onToggleGrabMode={handleToggleGrabMode}
                    onBeginGrab={handleBeginGrab}
                    onMoveGrab={handleMoveGrab}
                    onEndGrab={handleEndGrab}
                    techMode={techMode}
                    armDisplayMode={armDisplayMode}
                    onChangeArmDisplayMode={handleChangeArmDisplayMode}
                    legDisplayMode={legDisplayMode}
                    onChangeLegDisplayMode={handleChangeLegDisplayMode}
                    captureSnapshotRef={capture3DRef}
                    isMaximized={false}
                    onToggleMaximize={() => setCenterView('3d')}
                    onCollapsePane={() => {
                      if (capture3DRef.current) void captureLatest3DThumbnail();
                      setDraftShow3D(false);
                    }}
                    ornaments={renderedOrnaments}
                    selectedOrnamentId={selectedOrnamentId}
                    pinOrnamentMode={pinOrnamentTarget !== null}
                    pinOrnamentLabel={pinOrnamentLabel}
                    onPinOrnamentSurface={handlePinOrnamentSurface}
                    onCancelPinOrnament={() => setPinOrnamentTarget(null)}
                    onSelectOrnament={setSelectedOrnamentId}
                    selectedClosureName={selectedClosureName}
                    onSelectClosure={setSelectedClosureName}
                    onAdjustClosure={handleAdjustClosure}
                    onToggleClosureEngaged={handleToggleClosureEngaged}
                    onSaveClosureAdjustments={() => void handleSaveClosureAdjustmentsToPattern()}
                  />
                </div>
              )}
            </>
          ) : (
            <>
              {layout.centerView !== '2d' && (
                <div
                  className="center-pane-slot"
                  style={
                    layout.centerView === 'split'
                      ? { flex: `${layout.splitRatio} 1 0%` }
                      : { flex: '1 1 0%' }
                  }
                >
                  <Viewport3D
                    ir={ir}
                    projectKey={exampleId}
                    mannequin={mannequin}
                    defaultMannequinPreset={defaultMannequinPreset}
                    supportForms={supportForms}
                    hasAnySupportForms={allSupportForms.length > 0}
                    supportFormMode={supportFormMode}
                    hasClosures={closuresTotalCount > 0}
                    closuresEngagedCount={closuresEngagedCount}
                    closuresTotalCount={closuresTotalCount}
                    arrangementMode={arrangementMode}
                    bagArrangement={bagArrangement}
                    hasBagStrap={hasBagStrap}
                    strapPosture={strapPosture}
                    panelMeshes={panelMeshes}
                    collisionAudit={collisionAudit}
                    fitAudit={fitAudit}
                    strainFields={strainFields}
                    strainAudit={strainAudit}
                    hasCustomBodyOverrides={hasCustomBodyOverrides}
                    seamAudit={seamAudit}
                    meshQuality={meshQuality}
                    mesherConfig={mesherConfig}
                    physicsActive={Boolean(physicsSnapshot)}
                    solverMode={solverMode}
                    simRunning={simRunning || proSolving}
                    proSolving={proSolving}
                    proProgress={proProgress}
                    physicsSnapshot={physicsSnapshot}
                    grabMode={grabMode}
                    selectedPanel={selectedPanel}
                    hoveredPanel={hoveredPanel}
                    hoveredSurface={hoveredSurface}
                    onSelectPanel={handleSelectPanelInteractive}
                    onHoverSurface={setHoveredSurface}
                    onUpdateMesherConfig={handleUpdateMesherConfig}
                    onChangeMannequinPreset={handleChangeMannequinPreset}
                    onResetMannequinPreset={handleResetMannequinPreset}
                    onChangeBagArrangement={handleChangeBagArrangement}
                    onChangeStrapPosture={handleChangeStrapPosture}
                    onChangeSupportFormMode={handleChangeSupportFormMode}
                    onToggleClosures={handleToggleClosures}
                    onLoadStlFile={handleLoadStlFile}
                    onChangeSolverMode={handleChangeSolverMode}
                    onToggleSimRunning={handleToggleSimRunning}
                    onCancelProSolve={handleCancelProSolve}
                    onResetSim={handleResetSim}
                    onToggleGrabMode={handleToggleGrabMode}
                    onBeginGrab={handleBeginGrab}
                    onMoveGrab={handleMoveGrab}
                    onEndGrab={handleEndGrab}
                    techMode={techMode}
                    armDisplayMode={armDisplayMode}
                    onChangeArmDisplayMode={handleChangeArmDisplayMode}
                    legDisplayMode={legDisplayMode}
                    onChangeLegDisplayMode={handleChangeLegDisplayMode}
                    captureSnapshotRef={capture3DRef}
                    isMaximized={layout.centerView === '3d'}
                    onToggleMaximize={() =>
                      setCenterView(layout.centerView === '3d' ? 'split' : '3d')
                    }
                    onCollapsePane={() => setCenterView('2d')}
                    ornaments={renderedOrnaments}
                    selectedOrnamentId={selectedOrnamentId}
                    pinOrnamentMode={pinOrnamentTarget !== null}
                    pinOrnamentLabel={pinOrnamentLabel}
                    onPinOrnamentSurface={handlePinOrnamentSurface}
                    onCancelPinOrnament={() => setPinOrnamentTarget(null)}
                    onSelectOrnament={setSelectedOrnamentId}
                    selectedClosureName={selectedClosureName}
                    onSelectClosure={setSelectedClosureName}
                    onAdjustClosure={handleAdjustClosure}
                    onToggleClosureEngaged={handleToggleClosureEngaged}
                    onSaveClosureAdjustments={() => void handleSaveClosureAdjustmentsToPattern()}
                  />
                </div>
              )}

              {layout.centerView === 'split' && (
                <div
                  className={`resize-handle ${effectiveSplitDirection === 'vertical' ? 'horizontal' : 'vertical'}`}
                  role="separator"
                  aria-orientation={effectiveSplitDirection === 'vertical' ? 'horizontal' : 'vertical'}
                  aria-label="Resize 3D and 2D viewports"
                  title="Drag to resize · Double-click to reset"
                  onPointerDown={handleStartCenterSplitResize}
                  onDoubleClick={() =>
                    updateLayout({ splitRatio: DEFAULT_WORKSPACE_LAYOUT.splitRatio })
                  }
                />
              )}

              {layout.centerView !== '3d' && (
                <div
                  className="center-pane-slot"
                  style={
                    layout.centerView === 'split'
                      ? { flex: `${1 - layout.splitRatio} 1 0%` }
                      : { flex: '1 1 0%' }
                  }
                >
                  <PatternView2D
                    svgText={svgText}
                    ir={ir}
                    panelMeshes={panelMeshes}
                    strainFields={strainFields}
                    selectedPanel={selectedPanel}
                    hoveredPanel={hoveredPanel}
                    hoveredSurface={hoveredSurface}
                    onSelectPanel={handleSelectPanelInteractive}
                    onHoverSurface={setHoveredSurface}
                    onOpenDraftEditor={
                      patternEditorActive ? () => setCenterView('draft') : undefined
                    }
                    hasDraftEdits={hasDraftEdits}
                    techMode={techMode}
                    isMaximized={layout.centerView === '2d'}
                    onToggleMaximize={() =>
                      setCenterView(layout.centerView === '2d' ? 'split' : '2d')
                    }
                    onCollapsePane={() => setCenterView('3d')}
                  />
                </div>
              )}
            </>
          )}
        </main>
        )}

        {showInspector && (
          <>
            <div
              className="resize-handle vertical"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize source inspector"
              title="Drag to resize · Double-click to reset"
              onPointerDown={handleStartInspectorResize}
              onDoubleClick={() =>
                updateLayout({ inspectorWidth: DEFAULT_WORKSPACE_LAYOUT.inspectorWidth })
              }
            />
            <section className="inspector" style={{ width: layout.inspectorWidth }}>
              <div
                className="tabs"
                style={{ justifyContent: 'space-between', alignItems: 'center', padding: '7px 10px' }}
              >
                <span
                  style={{
                    fontFamily: 'var(--mono)',
                    fontSize: 11.5,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {selectedVfsPath}
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                  <span className="status-pill">
                    {viewerReadOnly ? 'Virtual · Read-Only' : 'Editable'}
                  </span>
                  <button
                    aria-label="Close source inspector"
                    onClick={() => setInspectorOpen(false)}
                    style={{ padding: '2px 7px', lineHeight: 1.2 }}
                  >
                    ×
                  </button>
                </div>
              </div>

              {!viewerReadOnly && selectedVfsPath === '/src/project.lunar' ? (
                <textarea
                  className="code-editor"
                  spellCheck={false}
                  value={viewerContent}
                  onChange={(e) => void handleEditorChange(e.target.value)}
                />
              ) : (
                <pre className="readonly-pre">{viewerContent}</pre>
              )}

              {compileResult && compileResult.diagnostics.length > 0 && (
                <div className="diag-box">
                  {compileResult.diagnostics.map((d, idx) => (
                    <div key={idx} className={d.severity === 'error' ? 'diag-err' : 'diag-warn'}>
                      [{d.severity.toUpperCase()}] {d.message}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}

        {renderRightChat && (
          <>
            {!isMobileViewport && (
              <div
                className="resize-handle vertical"
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize Co-Designer panel"
                title="Drag to resize · Double-click to reset"
                onPointerDown={handleStartRightResize}
                onDoubleClick={() =>
                  updateLayout({ rightWidth: DEFAULT_WORKSPACE_LAYOUT.rightWidth })
                }
              />
            )}
            <div
              className={`chat-pane-slot ${isMobileViewport ? `mobile-sheet ${mobileAiExpanded ? 'is-expanded' : ''}` : ''}`}
              style={isMobileViewport ? undefined : { width: layout.rightWidth }}
            >
              {isMobileViewport && (
                <div className="mobile-sheet-bar">
                  <span className="mobile-sheet-grip" aria-hidden="true" />
                  <div className="mobile-sheet-bar-row">
                    <strong>✦ {t.header.coDesignerBtn}</strong>
                    <div className="mobile-sheet-bar-actions">
                      <button
                        type="button"
                        className="mobile-sheet-action-btn"
                        onClick={() => setMobileAiExpanded((v) => !v)}
                        data-mobile-ai-expand="true"
                      >
                        {mobileAiExpanded ? `⤡ ${t.mobile.halfSheet}` : `⤢ ${t.mobile.expandSheet}`}
                      </button>
                      <button
                        type="button"
                        className="mobile-sheet-action-btn"
                        onClick={() => {
                          setMobileSheet('none');
                          setMobileAiExpanded(false);
                        }}
                        aria-label={t.mobile.closeSheet}
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                </div>
              )}
              <CoDesignerChat
                projectLabel={currentExample.label}
                exampleId={exampleId}
                ir={ir}
                activeSourceText={activeSourceText}
                mannequin={mannequin}
                fitAudit={fitAudit}
                strainAudit={strainAudit}
                closuresTotalCount={closuresTotalCount}
                closuresEngagedCount={closuresEngagedCount}
                proposals={proposals}
                cyberBusy={cyberBusy}
                onCapture3D={() => capture3DRef.current?.() ?? null}
                onCollapse={() => {
                  if (isMobileViewport) {
                    setMobileSheet('none');
                    setMobileAiExpanded(false);
                  } else {
                    updateLayout({ rightOpen: false });
                  }
                }}
                onDiagnoseFit={handleDiagnoseFit}
                onAutoOptimize={handleAutoOptimize}
                onProposeParamPatch={(paramName, nextValue, summary, evaluatePhysics) =>
                  handleTestSliderParam(paramName, nextValue, summary, evaluatePhysics)
                }
                onApplyProposal={async (id) => {
                  await handleApplyProposal(id, 'designer');
                }}
                onDiscardProposal={handleDiscardProposal}
                onPatchMaterial={(materialName, prop, value) =>
                  handlePatchLunarProperties(
                    'material',
                    materialName,
                    [{ prop, value }],
                    {
                      label: `AI Material: ${humanizeIdentifier(prop)}`,
                      origin: 'assistant',
                    },
                  )
                }
                onToggleClosures={handleToggleClosures}
                onChangeMannequinPreset={handleChangeMannequinPreset}
                onImportDxfFile={handleImportDxfFile}
                onLoadStlFile={handleLoadStlFile}
                onUploadOrnamentStl={(f) => void handleUploadOrnamentStl(f)}
                activeView={layout.centerView}
                selectedPanel={selectedPanel}
                onExecuteDshTool={handleExecuteDshTool}
              />
            </div>
          </>
        )}
      </div>

      {/* Portrait Mobile Bottom 5-Tab Navigation Bar */}
      <nav className="mobile-bottom-nav" aria-label="Studio workspace navigation">
        <button
          type="button"
          data-mobile-tab="split"
          className={`mobile-nav-tab ${mobileSheet === 'none' && layout.centerView === 'split' ? 'active' : ''}`}
          onClick={() => {
            setMobileSheet('none');
            setMobileAiExpanded(false);
            if (layout.projectorOpen) updateLayout({ projectorOpen: false, projectorExpanded: false });
            setCenterView('split');
          }}
        >
          <span className="mobile-nav-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
              <rect x="2.2" y="2.2" width="13.6" height="6" rx="1.4" stroke="currentColor" strokeWidth="1.4" />
              <rect x="2.2" y="10.2" width="13.6" height="5.6" rx="1.4" stroke="currentColor" strokeWidth="1.4" />
            </svg>
          </span>
          <span className="mobile-nav-label">{t.mobile.tabOverview}</span>
        </button>

        <button
          type="button"
          data-mobile-tab="3d"
          className={`mobile-nav-tab ${mobileSheet === 'none' && layout.centerView === '3d' ? 'active' : ''}`}
          onClick={() => {
            setMobileSheet('none');
            setMobileAiExpanded(false);
            if (layout.projectorOpen) updateLayout({ projectorOpen: false, projectorExpanded: false });
            setCenterView('3d');
          }}
        >
          <span className="mobile-nav-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
              <path d="M9 2.2L15 5.6V12.4L9 15.8L3 12.4V5.6L9 2.2Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
              <path d="M3 5.6L9 9L15 5.6M9 9V15.8" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
            </svg>
          </span>
          <span className="mobile-nav-label">{t.mobile.tab3d}</span>
        </button>

        <button
          type="button"
          data-mobile-tab="2d"
          className={`mobile-nav-tab ${mobileSheet === 'none' && (layout.centerView === '2d' || layout.centerView === 'draft') ? 'active' : ''}`}
          onClick={() => {
            setMobileSheet('none');
            setMobileAiExpanded(false);
            if (layout.projectorOpen) updateLayout({ projectorOpen: false, projectorExpanded: false });
            setCenterView(layout.centerView === 'draft' ? '2d' : '2d');
          }}
        >
          <span className="mobile-nav-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
              <path d="M3.5 3.2H11.5L14.5 6.2V14.8H3.5V3.2Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
              <path d="M6.2 8.2H11.8M6.2 11.4H10.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
            </svg>
          </span>
          <span className="mobile-nav-label">{t.mobile.tab2d}</span>
        </button>

        <button
          type="button"
          data-mobile-tab="design"
          className={`mobile-nav-tab ${mobileSheet === 'design' ? 'active' : ''}`}
          onClick={() => {
            setMobileAiExpanded(false);
            setMobileSheet((prev) => (prev === 'design' ? 'none' : 'design'));
          }}
        >
          <span className="mobile-nav-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
              <path d="M3 5.2H15M3 9H15M3 12.8H15" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
              <circle cx="6.5" cy="5.2" r="1.7" fill="var(--surface)" stroke="currentColor" strokeWidth="1.4" />
              <circle cx="11.8" cy="9" r="1.7" fill="var(--surface)" stroke="currentColor" strokeWidth="1.4" />
              <circle cx="8" cy="12.8" r="1.7" fill="var(--surface)" stroke="currentColor" strokeWidth="1.4" />
            </svg>
          </span>
          <span className="mobile-nav-label">{t.mobile.tabDesign}</span>
        </button>

        {showBuiltInChat && (
          <button
            type="button"
            data-mobile-tab="ai"
            className={`mobile-nav-tab ${mobileSheet === 'ai' ? 'active' : ''}`}
            onClick={() => {
              setMobileSheet((prev) => {
                if (prev === 'ai') {
                  setMobileAiExpanded(false);
                  return 'none';
                }
                return 'ai';
              });
            }}
          >
            <span className="mobile-nav-icon" aria-hidden="true">
              ✦
            </span>
            <span className="mobile-nav-label">{t.mobile.tabAi}</span>
          </button>
        )}
      </nav>

      <HomeLauncherModal
        open={homeOpen}
        mode={homeMode}
        locale={locale}
        examples={STUDIO_EXAMPLES}
        guestIndex={guestIndex}
        activeExampleId={exampleId}
        activeGuestProjectId={activeGuestProjectId}
        templateModified={templateModified}
        expiredNoticeCount={expiredNoticeCount}
        assistantConfigured={assistantConfigured}
        onChangeLocale={handleChangeLocale}
        onChangeMode={setHomeMode}
        onCompleteOnboarding={handleCompleteOnboarding}
        onClose={() => setHomeOpen(false)}
        onOpenExample={(id) => void handleOpenOfficialExample(id)}
        onStartCopyFromExample={(id) => void handleStartCopyFromExample(id)}
        onOpenGuestProject={(id) => void handleOpenGuestProject(id)}
        onSaveCurrentToGuest={() => void handleSaveCurrentToGuest()}
        onRenameGuestProject={(id, name) => void handleRenameGuestProject(id, name)}
        onDuplicateGuestProject={(id) => void handleDuplicateGuestProject(id)}
        onTogglePinGuestProject={(id) => void handleTogglePinGuestProject(id)}
        onExportGuestProject={(id) => void handleExportGuestProject(id)}
        onDeleteGuestProject={(id) => void handleDeleteGuestProject(id)}
        onClearAllGuestProjects={() => void handleClearAllGuestProjects()}
        onToggleAutoClean120h={() => void handleToggleAutoClean120h()}
        onImportProjectFile={() => projectBundleInputRef.current?.click()}
        onImportDxfFile={() => dxfInputRef.current?.click()}
      />

      {!homeOpen && resumePromptProjectId && (
        <ResumeSessionPrompt
          project={
            guestIndex.projects.find((p) => p.id === resumePromptProjectId) ?? null
          }
          autoClean120h={guestIndex.autoClean120h}
          locale={locale}
          onContinue={(id) => void handleOpenGuestProject(id)}
          onStartFresh={() => setResumePromptProjectId(null)}
          onBrowseAll={() => {
            setResumePromptProjectId(null);
            setHomeMode('projects');
            setHomeOpen(true);
          }}
        />
      )}
    </div>
  );
}
