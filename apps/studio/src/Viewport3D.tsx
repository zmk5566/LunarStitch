import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  buildPhysicalMaterialUvs,
  resolveMaterialTintGain,
  resolvePanelAppearance,
  type CompiledSupportForm,
  type LunarIr,
  type PanelMesh3D,
  type SceneSeamAudit,
} from '@lunarstitch/core';
import type {
  EmbellishmentPlacement,
  EvaluateSurfaceFrameOptions,
  OrnamentGeometryData,
} from '@lunarstitch/plugin-embellishment';
import {
  MANNEQUIN_PRESETS,
  type BagArrangementPreference,
  type CompiledMannequin,
  type MannequinArmMode,
  type MannequinLegMode,
  type MannequinMeshData,
  type PanelStrainField,
  type SceneCollisionAudit,
  type SceneFitAudit,
  type SceneStrainAudit,
  type StrapPosture,
  type SupportFormMode,
} from '@lunarstitch/plugin-mannequin';
import type { MesherConfig, SceneMeshQualityAudit } from '@lunarstitch/plugin-mesher';
import type { PhysicsFrameSnapshot, SolverMode } from '@lunarstitch/plugin-physics';
import {
  buildOrnamentMeshEntry,
  updateOrnamentTransform,
  type RenderedOrnamentEntry,
} from './ornament-renderer.ts';
import { linearRgbToHex } from './source-patcher.ts';
import {
  applySeamCreaseNormals,
  compileCraftVisuals,
  computeMaskedPanelIndicesForClosures,
  createArchedStitchGeometry,
  createBiasBindingGeometry,
  createButtonholeSlitGeometry,
  createButtonShankGeometry,
  createCraftRivetGeometry,
  createDRingGeometry,
  createGrommetGeometry,
  createLeatherEdgeRimGeometry,
  createMagneticSnapSocketGeometry,
  createMagneticSnapStudGeometry,
  createPrickingPunchGeometry,
  createSeamBridgeGeometry,
  createShirtButtonGeometry,
  createStitchedAnchorPadGeometry,
  createStitchedBeltLoopGeometry,
  createStrapTipClampGeometry,
  createTackButtonGeometry,
  createTriGlideFrameGeometry,
  createTriGlideWebbingGeometry,
  createUnifiedRibbonBindingGeometry,
  createUnifiedRoutedStrapGeometry,
  createTuckLockBoxGeometry,
  createTuckLockTongueGeometry,
  createTurnLockBezelGeometry,
  createTurnLockLatchGeometry,
  createTwistedThreadTextures,
  createZipperSliderGeometry,
  createZipperToothGeometry,
  updateBiasBindingGeometry,
  updateClosureVisualMeshes,
  updateCraftInstancedMeshes,
  updateDRingAndZipperMeshes,
  updateLeatherEdgeRimGeometry,
  updateSeamBridgeGeometry,
  weldClosedDartDisplayPositions,
  type BiasBindingStripSpec,
  type ClosureMeshEntry,
  type CompiledCraftVisuals,
  type LeatherEdgeRimSpec,
  type RoutedStrapVisualData,
  type SeamBridgeSpec,
} from './seam-craft-renderer.ts';
import {
  map3dTriangleHitToLinkedSurface,
  strainColorHex,
  type LinkedSurfacePoint,
} from './surface-correspondence.ts';
import { StudioSurfaceTextureLibrary } from './surface-textures.ts';

export type ViewportDisplayMode = 'material' | 'strain' | 'mesh';
type CameraPreset = '3/4' | 'front' | 'side' | 'back' | 'top';

export interface ProSolveProgress {
  frame: number;
  maxFrames: number;
  percent: number;
  phase: string;
  maxVelocityMs: number;
  seamMeanMm: number;
  kineticEnergyJ: number;
}

interface Viewport3DProps {
  ir: LunarIr | null;
  projectKey: string;
  mannequin: CompiledMannequin | null;
  defaultMannequinPreset: string | null;
  supportForms: CompiledSupportForm[];
  hasAnySupportForms: boolean;
  supportFormMode: SupportFormMode;
  hasClosures: boolean;
  closuresEngagedCount: number;
  closuresTotalCount: number;
  arrangementMode: 'mannequin-wrap' | 'seam-graph-fold' | 'flat-sheet';
  bagArrangement: BagArrangementPreference;
  hasBagStrap: boolean;
  strapPosture: StrapPosture;
  panelMeshes: PanelMesh3D[];
  collisionAudit: SceneCollisionAudit | null;
  fitAudit?: SceneFitAudit | null;
  strainFields: Record<string, PanelStrainField>;
  strainAudit: SceneStrainAudit | null;
  hasCustomBodyOverrides?: boolean;
  seamAudit: SceneSeamAudit | null;
  meshQuality: SceneMeshQualityAudit | null;
  mesherConfig: MesherConfig | null;
  physicsActive: boolean;
  solverMode: SolverMode;
  simRunning: boolean;
  proSolving: boolean;
  proProgress: ProSolveProgress | null;
  physicsSnapshot: PhysicsFrameSnapshot | null;
  grabMode: boolean;
  selectedPanel: string | null;
  hoveredPanel: string | null;
  hoveredSurface: LinkedSurfacePoint | null;
  onSelectPanel: (panelName: string | null) => void;
  onHoverSurface: (surface: LinkedSurfacePoint | null) => void;
  onUpdateMesherConfig: (patch: Partial<MesherConfig>) => void;
  onChangeMannequinPreset: (preset: string) => void;
  onResetMannequinPreset: () => void;
  onChangeBagArrangement: (mode: BagArrangementPreference) => void;
  onChangeStrapPosture: (posture: StrapPosture) => void;
  onChangeSupportFormMode: (mode: SupportFormMode) => void;
  onToggleClosures: () => void;
  onLoadStlFile: (file: File) => void;
  onChangeSolverMode: (mode: SolverMode) => void;
  onToggleSimRunning: () => void;
  onCancelProSolve: () => void;
  onResetSim: () => void;
  onToggleGrabMode: () => void;
  onBeginGrab: (panelName: string, localVertexIdx: number, target: [number, number, number]) => void;
  onMoveGrab: (target: [number, number, number]) => void;
  onEndGrab: () => void;
  techMode?: boolean;
  armDisplayMode?: MannequinArmMode;
  onChangeArmDisplayMode?: (mode: MannequinArmMode) => void;
  legDisplayMode?: MannequinLegMode;
  onChangeLegDisplayMode?: (mode: MannequinLegMode) => void;
  captureSnapshotRef?: MutableRefObject<(() => string | null) | null>;
  isMaximized?: boolean;
  onToggleMaximize?: () => void;
  onCollapsePane?: () => void;
  ornaments?: Array<{ placement: EmbellishmentPlacement; geometry: OrnamentGeometryData }>;
  selectedOrnamentId?: string | null;
  pinOrnamentMode?: boolean;
  pinOrnamentLabel?: string;
  onPinOrnamentSurface?: (panelName: string, localXMm: number, localYMm: number) => void;
  onCancelPinOrnament?: () => void;
  onSelectOrnament?: (id: string | null) => void;
  selectedClosureName?: string | null;
  onSelectClosure?: (closureName: string | null) => void;
  onAdjustClosure?: (
    closureName: string,
    offsetMm: number,
    stackThicknessMm?: number,
    commit?: boolean,
  ) => void;
  onToggleClosureEngaged?: (closureName: string, engaged: boolean) => void;
  onSaveClosureAdjustments?: () => void;
}

const STRAIN_STOPS = {
  compressDeep: new THREE.Color('#2563eb'),
  compressMild: new THREE.Color('#38bdf8'),
  isometric: new THREE.Color('#22c55e'),
  stretchMild: new THREE.Color('#eab308'),
  stretchHigh: new THREE.Color('#f97316'),
  stretchSevere: new THREE.Color('#dc2626'),
};

const UP_AXIS = new THREE.Vector3(0, 1, 0);

function computeStrainVertexColors(
  vertexCount: number,
  field: PanelStrainField | undefined,
): Float32Array {
  const colors = new Float32Array(vertexCount * 3);
  const c = new THREE.Color();

  for (let i = 0; i < vertexCount; i += 1) {
    const sMax = field?.vertexMaxStretch[i] ?? 1;
    const sMin = field?.vertexMinStretch[i] ?? 1;
    const stretchExcess = Math.max(0, sMax - 1);
    const compressExcess = Math.max(0, 1 - sMin);

    if (compressExcess > stretchExcess && sMin < 0.96) {
      if (sMin >= 0.82) {
        const t = (0.96 - sMin) / 0.14;
        c.copy(STRAIN_STOPS.isometric).lerp(STRAIN_STOPS.compressMild, Math.min(1, Math.max(0, t)));
      } else {
        const t = (0.82 - sMin) / 0.22;
        c.copy(STRAIN_STOPS.compressMild).lerp(
          STRAIN_STOPS.compressDeep,
          Math.min(1, Math.max(0, t)),
        );
      }
    } else if (sMax <= 1.03) {
      c.copy(STRAIN_STOPS.isometric);
    } else if (sMax <= 1.25) {
      const t = (sMax - 1.03) / 0.22;
      c.copy(STRAIN_STOPS.isometric).lerp(STRAIN_STOPS.stretchMild, t);
    } else if (sMax <= 1.65) {
      const t = (sMax - 1.25) / 0.4;
      c.copy(STRAIN_STOPS.stretchMild).lerp(STRAIN_STOPS.stretchHigh, t);
    } else {
      const t = Math.min(1, (sMax - 1.65) / 0.65);
      c.copy(STRAIN_STOPS.stretchHigh).lerp(STRAIN_STOPS.stretchSevere, t);
    }

    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  return colors;
}

function computeSmoothNormals(positions: number[], indices: number[]): Float32Array {
  const accum = new Map<string, [number, number, number]>();
  const keyOf = (i: number) =>
    `${Math.round(positions[i] * 2000)},${Math.round(positions[i + 1] * 2000)},${Math.round(positions[i + 2] * 2000)}`;

  for (let t = 0; t < indices.length; t += 3) {
    const i0 = indices[t] * 3;
    const i1 = indices[t + 1] * 3;
    const i2 = indices[t + 2] * 3;
    const ax = positions[i1] - positions[i0];
    const ay = positions[i1 + 1] - positions[i0 + 1];
    const az = positions[i1 + 2] - positions[i0 + 2];
    const bx = positions[i2] - positions[i0];
    const by = positions[i2 + 1] - positions[i0 + 1];
    const bz = positions[i2 + 2] - positions[i0 + 2];
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    for (const idx of [i0, i1, i2]) {
      const k = keyOf(idx);
      const cur = accum.get(k);
      if (cur) {
        cur[0] += nx;
        cur[1] += ny;
        cur[2] += nz;
      } else {
        accum.set(k, [nx, ny, nz]);
      }
    }
  }

  const normals = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const v = accum.get(keyOf(i)) ?? [0, 1, 0];
    const len = Math.hypot(v[0], v[1], v[2]) || 1;
    normals[i] = v[0] / len;
    normals[i + 1] = v[1] / len;
    normals[i + 2] = v[2] / len;
  }
  return normals;
}

function createLinkedSurfaceMarker(): {
  group: THREE.Group;
  dotMat: THREE.MeshBasicMaterial;
  ringMat: THREE.MeshBasicMaterial;
} {
  const group = new THREE.Group();
  group.visible = false;
  group.renderOrder = 999;

  const dotGeo = new THREE.SphereGeometry(0.0085, 16, 16);
  const dotMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    depthTest: false,
    transparent: true,
    opacity: 0.98,
  });
  const dot = new THREE.Mesh(dotGeo, dotMat);
  dot.renderOrder = 1001;
  group.add(dot);

  const haloGeo = new THREE.RingGeometry(0.012, 0.0185, 32);
  haloGeo.rotateX(-Math.PI / 2);
  const haloMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    side: THREE.DoubleSide,
    depthTest: false,
    transparent: true,
    opacity: 0.92,
  });
  const halo = new THREE.Mesh(haloGeo, haloMat);
  halo.renderOrder = 1000;
  group.add(halo);

  const ringGeo = new THREE.RingGeometry(0.0185, 0.0235, 32);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    side: THREE.DoubleSide,
    depthTest: false,
    transparent: true,
    opacity: 0.95,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.renderOrder = 1001;
  group.add(ring);

  return { group, dotMat, ringMat };
}

export function Viewport3D({
  ir,
  projectKey,
  mannequin,
  defaultMannequinPreset,
  supportForms,
  hasAnySupportForms,
  supportFormMode,
  hasClosures,
  closuresEngagedCount,
  closuresTotalCount,
  arrangementMode,
  bagArrangement,
  hasBagStrap,
  strapPosture,
  panelMeshes,
  collisionAudit,
  fitAudit = null,
  strainFields,
  strainAudit,
  hasCustomBodyOverrides = false,
  seamAudit,
  meshQuality,
  mesherConfig,
  physicsActive,
  solverMode,
  simRunning,
  proSolving,
  proProgress,
  physicsSnapshot,
  grabMode,
  selectedPanel,
  hoveredPanel,
  hoveredSurface,
  onSelectPanel,
  onHoverSurface,
  onUpdateMesherConfig,
  onChangeMannequinPreset,
  onResetMannequinPreset,
  onChangeBagArrangement,
  onChangeStrapPosture,
  onChangeSupportFormMode,
  onToggleClosures,
  onLoadStlFile,
  onChangeSolverMode,
  onToggleSimRunning,
  onCancelProSolve,
  onResetSim,
  onToggleGrabMode,
  onBeginGrab,
  onMoveGrab,
  onEndGrab,
  techMode = false,
  armDisplayMode: controlledArmMode,
  onChangeArmDisplayMode,
  legDisplayMode: controlledLegMode,
  onChangeLegDisplayMode,
  captureSnapshotRef,
  isMaximized = false,
  onToggleMaximize,
  onCollapsePane,
  ornaments = [],
  selectedOrnamentId = null,
  pinOrnamentMode = false,
  pinOrnamentLabel = 'Ornament',
  onPinOrnamentSurface,
  onCancelPinOrnament,
  onSelectOrnament,
  selectedClosureName = null,
  onSelectClosure,
  onAdjustClosure,
  onToggleClosureEngaged,
  onSaveClosureAdjustments,
}: Viewport3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stlInputRef = useRef<HTMLInputElement | null>(null);
  const [showLandmarks, setShowLandmarks] = useState(true);
  const [showStitches, setShowStitches] = useState(true);
  const [hoveredClosureName, setHoveredClosureName] = useState<string | null>(null);
  const [internalArmMode, setInternalArmMode] = useState<MannequinArmMode>(
    mannequin?.defaultArmMode ?? 'off',
  );
  const armDisplayMode = controlledArmMode ?? internalArmMode;
  const setArmDisplayMode = useCallback(
    (next: MannequinArmMode) => {
      if (onChangeArmDisplayMode) onChangeArmDisplayMode(next);
      else setInternalArmMode(next);
    },
    [onChangeArmDisplayMode],
  );
  const [internalLegMode, setInternalLegMode] = useState<MannequinLegMode>(
    mannequin?.defaultLegMode ?? 'off',
  );
  const legDisplayMode = controlledLegMode ?? internalLegMode;
  const setLegDisplayMode = useCallback(
    (next: MannequinLegMode) => {
      if (onChangeLegDisplayMode) onChangeLegDisplayMode(next);
      else setInternalLegMode(next);
    },
    [onChangeLegDisplayMode],
  );
  const [displayMode, setDisplayMode] = useState<ViewportDisplayMode>('material');
  const [pbrSurfaceSummary, setPbrSurfaceSummary] = useState<string>('Scalar');

  const sceneRef = useRef<THREE.Scene | null>(null);
  const contentGroupRef = useRef<THREE.Group | null>(null);
  const torsoOnlyMeshRef = useRef<THREE.Mesh | null>(null);
  const halfArmsGroupRef = useRef<THREE.Group | null>(null);
  const fullArmsGroupRef = useRef<THREE.Group | null>(null);
  const halfLegsGroupRef = useRef<THREE.Group | null>(null);
  const fullLegsGroupRef = useRef<THREE.Group | null>(null);
  const centerStandGroupRef = useRef<THREE.Group | null>(null);
  const halfLegStandGroupRef = useRef<THREE.Group | null>(null);
  const fullLegPlinthRef = useRef<THREE.Group | null>(null);
  const classicFinialGroupRef = useRef<THREE.Group | null>(null);
  const coutureFinialGroupRef = useRef<THREE.Group | null>(null);
  const classicRingsGroupRef = useRef<THREE.Group | null>(null);
  const armDisplayModeRef = useRef<MannequinArmMode>(armDisplayMode);
  armDisplayModeRef.current = armDisplayMode;
  const legDisplayModeRef = useRef<MannequinLegMode>(legDisplayMode);
  legDisplayModeRef.current = legDisplayMode;

  // Automatically align arm & leg display mode to each project's `.lunar`-declared default when switching projects
  const defaultArmMode = mannequin?.defaultArmMode ?? 'off';
  const defaultLegMode = mannequin?.defaultLegMode ?? 'off';
  useEffect(() => {
    if (!onChangeArmDisplayMode) {
      setInternalArmMode(defaultArmMode);
    }
  }, [projectKey, defaultArmMode, onChangeArmDisplayMode]);
  useEffect(() => {
    if (!onChangeLegDisplayMode) {
      setInternalLegMode(defaultLegMode);
    }
  }, [projectKey, defaultLegMode, onChangeLegDisplayMode]);

  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const textureLibRef = useRef<StudioSurfaceTextureLibrary | null>(null);
  const panelObjectMapRef = useRef<Map<string, THREE.Mesh>>(new Map());
  const panelWireMapRef = useRef<Map<string, THREE.Mesh>>(new Map());
  const panelDartLinesRef = useRef<Map<string, THREE.LineSegments>>(new Map());
  const panelMeshDataMapRef = useRef<Map<string, PanelMesh3D>>(new Map());
  const craftDataRef = useRef<CompiledCraftVisuals | null>(null);
  const stitchMeshRef = useRef<THREE.InstancedMesh | null>(null);
  const punchMeshRef = useRef<THREE.InstancedMesh | null>(null);
  const hardwareMeshRef = useRef<THREE.InstancedMesh | null>(null);
  const tackButtonMeshRef = useRef<THREE.InstancedMesh | null>(null);
  const grommetMeshRef = useRef<THREE.InstancedMesh | null>(null);
  const dRingMeshRef = useRef<THREE.InstancedMesh | null>(null);
  const zipperToothMeshRef = useRef<THREE.InstancedMesh | null>(null);
  const zipperSliderMeshRef = useRef<THREE.InstancedMesh | null>(null);
  const threadTexRef = useRef<{
    normalMap: THREE.CanvasTexture;
    roughnessMap: THREE.CanvasTexture;
  } | null>(null);
  const leatherBackShellMapRef = useRef<Map<string, { mesh: THREE.Mesh; thicknessM: number }>>(new Map());
  const leatherRimMapRef = useRef<Map<string, { mesh: THREE.Mesh; spec: LeatherEdgeRimSpec }>>(new Map());
  const biasBindingMapRef = useRef<Map<string, { mesh: THREE.Mesh; spec: BiasBindingStripSpec }>>(new Map());
  const seamBridgeListRef = useRef<Array<{ mesh: THREE.Mesh; spec: SeamBridgeSpec }>>([]);
  const supportFormMeshMapRef = useRef<
    Map<string, { mesh: THREE.Mesh; restCenter: [number, number, number] }>
  >(new Map());
  const closureMeshListRef = useRef<ClosureMeshEntry[]>([]);
  const closureMaskSigRef = useRef<string>('');
  const hoveredClosureRef = useRef<string | null>(null);
  const ornamentGroupRef = useRef<THREE.Group | null>(null);
  const ornamentMeshMapRef = useRef<Map<string, RenderedOrnamentEntry>>(new Map());
  const baseNormalsCacheRef = useRef<Map<string, Float32Array>>(new Map());
  const linkedMarkerRef = useRef<ReturnType<typeof createLinkedSurfaceMarker> | null>(null);
  const lastCameraKeyRef = useRef<string | null>(null);

  const latestRef = useRef({
    ir,
    strainFields,
    grabMode,
    physicsActive,
    pinOrnamentMode,
    onSelectPanel,
    onHoverSurface,
    onBeginGrab,
    onMoveGrab,
    onEndGrab,
    onPinOrnamentSurface,
    onSelectOrnament,
    onSelectClosure,
  });
  latestRef.current = {
    ir,
    strainFields,
    grabMode,
    physicsActive,
    pinOrnamentMode,
    onSelectPanel,
    onHoverSurface,
    onBeginGrab,
    onMoveGrab,
    onEndGrab,
    onPinOrnamentSurface,
    onSelectOrnament,
    onSelectClosure,
  };

  useEffect(() => {
    if (controlsRef.current) {
      controlsRef.current.enabled = !proSolving;
    }
  }, [proSolving]);

  const applyCameraPreset = useCallback(
    (preset: CameraPreset) => {
      const camera = cameraRef.current;
      const controls = controlsRef.current;
      if (!camera || !controls) return;

      if (mannequin) {
        if (mannequin.species === 'canine') {
          const bMin = mannequin.colliderProxy.bounds.min;
          const bMax = mannequin.colliderProxy.bounds.max;
          const height = Math.max(0.36, bMax.y - bMin.y);
          const lengthZ = Math.max(0.45, bMax.z - bMin.z);
          const midY = bMin.y + height * 0.50;
          const midZ = (bMin.z + bMax.z) * 0.5;
          const span = Math.max(0.42, Math.hypot(bMax.x - bMin.x, height, lengthZ));
          const frontBackClear = Math.max(height, lengthZ * 0.72) * 1.75;
          controls.target.set(0, midY, midZ);
          if (preset === 'front') {
            camera.position.set(0, midY + height * 0.14, bMax.z + frontBackClear);
          } else if (preset === 'side') {
            camera.position.set(span * 1.42, midY + height * 0.08, midZ);
          } else if (preset === 'back') {
            camera.position.set(0, midY + height * 0.16, bMin.z - frontBackClear);
          } else if (preset === 'top') {
            camera.position.set(0, midY + span * 1.38, midZ + 0.04);
          } else {
            // Gallery-framed left-front 3/4 view showing Shiba face, ears, curled tail, collar & flank badge
            camera.position.set(span * 1.02, midY + span * 0.36, midZ + span * 0.98);
          }
        } else {
          const activeLegMode: MannequinLegMode =
            legDisplayModeRef.current !== 'off'
              ? 'half'
              : mannequin.defaultLegMode !== 'off'
                ? 'half'
                : 'off';
          const isCoutureLegs = activeLegMode !== 'off';
          // Detect whether draped panels extend below mid-thigh (e.g. full-length trousers) so camera frames head-to-hem
          let garmentMinY = Number.POSITIVE_INFINITY;
          for (const pm of latestMeshesRef.current.panelMeshes) {
            for (let i = 1; i < pm.positions.length; i += 3) {
              if (pm.positions[i] < garmentMinY) garmentMinY = pm.positions[i];
            }
          }
          const hasFullLengthGarment = Number.isFinite(garmentMinY) && garmentMinY < 0.42;
          const yMin =
            isCoutureLegs && hasFullLengthGarment
              ? 0.02
              : isCoutureLegs
                ? 0.34
                : mannequin.colliderProxy.bounds.min.y;
          const yMax = mannequin.colliderProxy.bounds.max.y + (isCoutureLegs ? 0.10 : 0.04);
          const spanY = Math.max(0.75, yMax - yMin);
          const midY = (yMin + yMax) / 2;
          const targetY =
            isCoutureLegs && hasFullLengthGarment
              ? midY + 0.01
              : isCoutureLegs
                ? midY + 0.03
                : midY + 0.04;
          const distScale =
            isCoutureLegs && hasFullLengthGarment
              ? Math.max(1.70, spanY * 1.48)
              : isCoutureLegs
                ? Math.max(1.56, spanY * 1.45)
                : 1.35;
          controls.target.set(0, targetY, 0);
          if (preset === 'front') {
            camera.position.set(0, targetY + 0.03, distScale);
          } else if (preset === 'side') {
            camera.position.set(distScale, targetY + 0.03, 0.02);
          } else if (preset === 'back') {
            camera.position.set(0, targetY + 0.03, -distScale);
          } else if (preset === 'top') {
            camera.position.set(0, targetY + (hasFullLengthGarment ? 1.65 : 1.15), 0.14);
          } else {
            camera.position.set(
              isCoutureLegs ? distScale * 0.50 : 0.76,
              targetY + (hasFullLengthGarment ? 0.15 : 0.12),
              isCoutureLegs ? distScale * 0.96 : 1.38,
            );
          }
        }
      } else if (arrangementMode === 'seam-graph-fold') {
        // Compute tight bounding sphere around folded 3D bag + forms
        let minX = Number.POSITIVE_INFINITY;
        let minY = Number.POSITIVE_INFINITY;
        let minZ = Number.POSITIVE_INFINITY;
        let maxX = Number.NEGATIVE_INFINITY;
        let maxY = Number.NEGATIVE_INFINITY;
        let maxZ = Number.NEGATIVE_INFINITY;
        for (const pm of latestMeshesRef.current.panelMeshes) {
          for (let i = 0; i < pm.positions.length; i += 3) {
            const x = pm.positions[i];
            const y = pm.positions[i + 1];
            const z = pm.positions[i + 2];
            if (x < minX) minX = x;
            if (y < minY) minY = y;
            if (z < minZ) minZ = z;
            if (x > maxX) maxX = x;
            if (y > maxY) maxY = y;
            if (z > maxZ) maxZ = z;
          }
        }
        const cx = Number.isFinite(minX) ? (minX + maxX) * 0.5 : 0;
        const cy = Number.isFinite(minY) ? (minY + maxY) * 0.5 : 0.14;
        const cz = Number.isFinite(minZ) ? (minZ + maxZ) * 0.5 : 0;
        const span = Number.isFinite(minX)
          ? Math.max(maxX - minX, maxY - minY, maxZ - minZ, 0.25)
          : 0.35;
        const dist = span * 1.95;

        controls.target.set(cx, cy, cz);
        if (preset === 'front') {
          camera.position.set(cx, cy + span * 0.12, cz + dist);
        } else if (preset === 'side') {
          camera.position.set(cx + dist, cy + span * 0.12, cz + 0.01);
        } else if (preset === 'back') {
          camera.position.set(cx, cy + span * 0.12, cz - dist);
        } else if (preset === 'top') {
          camera.position.set(cx, cy + dist * 1.1, cz + 0.08);
        } else {
          camera.position.set(cx + dist * 0.68, cy + dist * 0.42, cz + dist * 0.82);
        }
      } else {
        controls.target.set(0, 0.01, 0);
        if (preset === 'top') {
          camera.position.set(0, 1.05, 0.05);
        } else if (preset === 'front') {
          camera.position.set(0, 0.55, 0.85);
        } else if (preset === 'side') {
          camera.position.set(0.95, 0.48, 0.02);
        } else if (preset === 'back') {
          camera.position.set(0, 0.55, -0.85);
        } else {
          camera.position.set(0.32, 0.82, 0.68);
        }
      }
      const prevDamp = controls.enableDamping;
      controls.enableDamping = false;
      controls.update();
      controls.enableDamping = prevDamp;
    },
    [mannequin, arrangementMode],
  );

  // Initialize Three.js renderer, linked 3D reticle marker, and pointer listeners once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x11141a);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(
      40,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.01,
      20,
    );
    camera.position.set(0.75, 1.32, 1.35);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    container.appendChild(renderer.domElement);

    const textureLib = new StudioSurfaceTextureLibrary(
      Math.min(8, renderer.capabilities.getMaxAnisotropy()),
    );
    textureLibRef.current = textureLib;
    threadTexRef.current = createTwistedThreadTextures();

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(0, 1.05, 0);
    controlsRef.current = controls;

    // Three-point atelier lighting tuned for normal-mapped fabrics & leather clearcoat
    scene.add(new THREE.HemisphereLight(0xf6f2ea, 0x262c38, 0.88));
    const keyLight = new THREE.DirectionalLight(0xfff5e6, 1.65);
    keyLight.position.set(2.2, 3.4, 2.6);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xa8c5f0, 0.72);
    fillLight.position.set(-2.4, 1.8, -1.8);
    scene.add(fillLight);
    const rimLight = new THREE.DirectionalLight(0xffe7c4, 0.45);
    rimLight.position.set(-0.6, 2.6, -2.8);
    scene.add(rimLight);

    const grid = new THREE.GridHelper(3, 30, 0x384152, 0x202530);
    scene.add(grid);

    const contentGroup = new THREE.Group();
    scene.add(contentGroup);
    contentGroupRef.current = contentGroup;

    const ornamentGroup = new THREE.Group();
    scene.add(ornamentGroup);
    ornamentGroupRef.current = ornamentGroup;

    // Permanent 3D linked hover reticle (never rebuilt on mousemove)
    const linkedMarker = createLinkedSurfaceMarker();
    scene.add(linkedMarker.group);
    linkedMarkerRef.current = linkedMarker;

    // Raycaster for live 3D <-> 2D point-to-point hover, click selection, and interactive 3D Grab
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const dragPlane = new THREE.Plane();
    const dragPoint = new THREE.Vector3();
    let downX = 0;
    let downY = 0;
    let isPointerDown = false;
    let isGrabbing = false;
    let lastHoverPanel: string | null = null;

    const castToPanels = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const meshes = [...panelObjectMapRef.current.values()];
      return raycaster.intersectObjects(meshes, false);
    };

    const onPointerDown = (e: PointerEvent) => {
      isPointerDown = true;
      downX = e.clientX;
      downY = e.clientY;

      if (latestRef.current.grabMode && latestRef.current.physicsActive && e.button === 0) {
        const hits = castToPanels(e);
        if (hits.length > 0 && hits[0].face) {
          const hit = hits[0];
          const panelName = String(hit.object.userData.panelName ?? '');
          const pm = panelMeshDataMapRef.current.get(panelName);
          if (pm) {
            // Find closest triangle corner vertex for grab anchor
            const f = hit.face!;
            const cand = [f.a, f.b, f.c];
            let bestV = f.a;
            let bestD2 = Number.POSITIVE_INFINITY;
            for (const vi of cand) {
              const d2 =
                (pm.positions[vi * 3] - hit.point.x) ** 2 +
                (pm.positions[vi * 3 + 1] - hit.point.y) ** 2 +
                (pm.positions[vi * 3 + 2] - hit.point.z) ** 2;
              if (d2 < bestD2) {
                bestD2 = d2;
                bestV = vi;
              }
            }
            const camDir = new THREE.Vector3();
            camera.getWorldDirection(camDir);
            dragPlane.setFromNormalAndCoplanarPoint(camDir.negate(), hit.point);
            isGrabbing = true;
            controls.enabled = false;
            renderer.domElement.style.cursor = 'grabbing';
            latestRef.current.onBeginGrab(panelName, bestV, [
              hit.point.x,
              hit.point.y,
              hit.point.z,
            ]);
          }
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (isGrabbing) {
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        if (raycaster.ray.intersectPlane(dragPlane, dragPoint)) {
          latestRef.current.onMoveGrab([dragPoint.x, dragPoint.y, dragPoint.z]);
        }
        return;
      }
      if (isPointerDown) return;
      const { ir: currentIr, strainFields: currentStrain, onHoverSurface: emitHover } =
        latestRef.current;
      if (!currentIr) return;

      // Check direct 3D hover on clickable closures (Tri-Glide sliders, tack buttons, clasps) first!
      if (closureMeshListRef.current.length > 0 && !latestRef.current.pinOrnamentMode) {
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        const closureTargets: THREE.Object3D[] = [];
        for (const entry of closureMeshListRef.current) {
          if (entry.hitMesh) closureTargets.push(entry.hitMesh);
          closureTargets.push(entry.partA, entry.partB);
          if (entry.tipClampMesh && entry.tipClampMesh.visible) closureTargets.push(entry.tipClampMesh);
        }
        const clHits = raycaster.intersectObjects(closureTargets, false);
        if (clHits.length > 0) {
          const hitName = String(clHits[0].object.userData.closureName ?? '');
          if (hitName) {
            renderer.domElement.style.cursor = 'pointer';
            if (hoveredClosureRef.current !== hitName) {
              hoveredClosureRef.current = hitName;
              setHoveredClosureName(hitName);
            }
            if (lastHoverPanel !== null) {
              lastHoverPanel = null;
              emitHover(null);
            }
            return;
          }
        }
      }
      if (hoveredClosureRef.current !== null) {
        hoveredClosureRef.current = null;
        setHoveredClosureName(null);
      }

      const hits = castToPanels(e);
      if (hits.length > 0 && hits[0].face) {
        const hit = hits[0];
        const face = hit.face!;
        const panelName = String(hit.object.userData.panelName ?? '');
        const pm = panelMeshDataMapRef.current.get(panelName);
        if (pm) {
          const linked = map3dTriangleHitToLinkedSurface(
            currentIr,
            pm,
            [face.a, face.b, face.c],
            [hit.point.x, hit.point.y, hit.point.z],
            currentStrain[panelName],
          );
          if (linked) {
            renderer.domElement.style.cursor = latestRef.current.grabMode ? 'grab' : 'crosshair';
            lastHoverPanel = panelName;
            emitHover(linked);
            return;
          }
        }
      }

      if (lastHoverPanel !== null) {
        lastHoverPanel = null;
        renderer.domElement.style.cursor = 'grab';
        emitHover(null);
      }
    };

    const finishGrab = () => {
      if (!isGrabbing) return;
      isGrabbing = false;
      controls.enabled = true;
      renderer.domElement.style.cursor = 'grab';
      latestRef.current.onEndGrab();
    };

    const onPointerLeave = () => {
      isPointerDown = false;
      finishGrab();
      if (hoveredClosureRef.current !== null) {
        hoveredClosureRef.current = null;
        setHoveredClosureName(null);
      }
      if (lastHoverPanel !== null) {
        lastHoverPanel = null;
        renderer.domElement.style.cursor = 'grab';
        latestRef.current.onHoverSurface(null);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      isPointerDown = false;
      if (isGrabbing) {
        finishGrab();
        return;
      }
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;

      if (latestRef.current.pinOrnamentMode) {
        const hits = castToPanels(e);
        if (hits.length > 0 && hits[0].face && latestRef.current.ir) {
          const hit = hits[0];
          const face = hit.face!;
          const panelName = String(hit.object.userData.panelName ?? '');
          const pm = panelMeshDataMapRef.current.get(panelName);
          if (pm) {
            const linked = map3dTriangleHitToLinkedSurface(
              latestRef.current.ir,
              pm,
              [face.a, face.b, face.c],
              [hit.point.x, hit.point.y, hit.point.z],
              latestRef.current.strainFields[panelName],
            );
            if (linked) {
              latestRef.current.onPinOrnamentSurface?.(
                linked.panelName,
                linked.localXMm,
                linked.localYMm,
              );
              return;
            }
          }
        }
        return;
      }

      // Check direct click on a 3D closure buckle (Tri-Glide / Tack Button / Clasp) first!
      if (closureMeshListRef.current.length > 0) {
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        const closureTargets: THREE.Object3D[] = [];
        for (const entry of closureMeshListRef.current) {
          if (entry.hitMesh) closureTargets.push(entry.hitMesh);
          closureTargets.push(entry.partA, entry.partB);
          if (entry.tipClampMesh && entry.tipClampMesh.visible) closureTargets.push(entry.tipClampMesh);
        }
        const clHits = raycaster.intersectObjects(closureTargets, false);
        if (clHits.length > 0) {
          const hitName = String(clHits[0].object.userData.closureName ?? '');
          if (hitName) {
            latestRef.current.onSelectClosure?.(hitName);
            return;
          }
        }
      }

      // Check direct click on a 3D ornament mesh
      if (ornamentMeshMapRef.current.size > 0) {
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        const ornMeshes = [...ornamentMeshMapRef.current.values()].map((entry) => entry.mesh);
        const ornHits = raycaster.intersectObjects(ornMeshes, false);
        if (ornHits.length > 0) {
          const ornId = String(ornHits[0].object.userData.ornamentId ?? '');
          const panelName = String(ornHits[0].object.userData.panelName ?? '');
          if (ornId) {
            latestRef.current.onSelectOrnament?.(ornId);
            if (panelName) latestRef.current.onSelectPanel(panelName);
            return;
          }
        }
      }

      const hits = castToPanels(e);
      if (hits.length > 0) {
        const panelName = String(hits[0].object.userData.panelName ?? '');
        latestRef.current.onSelectPanel(panelName || null);
      } else {
        latestRef.current.onSelectClosure?.(null);
      }
    };

    renderer.domElement.style.cursor = 'grab';
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    let frameId = 0;
    const animate = () => {
      frameId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    if (captureSnapshotRef) {
      captureSnapshotRef.current = () => {
        try {
          controls.update();
          renderer.render(scene, camera);
          return renderer.domElement.toDataURL('image/png');
        } catch {
          return null;
        }
      };
    }

    const resizeObserver = new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    return () => {
      if (captureSnapshotRef) {
        captureSnapshotRef.current = null;
      }
      cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      linkedMarker.group.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
        const m = (obj as THREE.Mesh).material;
        if (Array.isArray(m)) m.forEach((x) => x.dispose());
        else if (m) m.dispose();
      });
      void textureLib.dispose();
      textureLibRef.current = null;
      if (threadTexRef.current) {
        threadTexRef.current.normalMap.dispose();
        threadTexRef.current.roughnessMap.dispose();
        threadTexRef.current = null;
      }
      renderer.dispose();
      container.removeChild(renderer.domElement);
    };
  }, []);

  const topologyKey = panelMeshes
    .map(
      (m) =>
        `${m.panelName}:${m.positions.length}:${m.indices.length}:${m.mesherId ?? ''}:${m.dartSlits?.length ?? 0}`,
    )
    .join('|');
  const materialKey = ir
    ? [
        ...Object.values(ir.materials).map((m) => `${m.name}:${m.snapshotHash}`),
        ...Object.values(ir.panels).map((p) => `${p.name}=${p.material}`),
      ].join('|')
    : '';
  const supportFormsKey = supportForms
    .map(
      (f) =>
        `${f.name}:${f.kind}:${f.dynamics ?? 'static'}:${f.collider.bounds.min.y.toFixed(4)}:${f.mesh.positions.length}`,
    )
    .join('|');
  const closuresKey = ir
    ? Object.values(ir.closures ?? {})
        .map((c) => `${c.name}:${c.kind}:${c.diameterMm}:${c.colorHex}:${c.localXA}:${c.localYA}`)
        .join('|')
    : '';
  const latestMeshesRef = useRef({ panelMeshes, strainFields, supportForms });
  latestMeshesRef.current = { panelMeshes, strainFields, supportForms };

  // Rebuild scene geometry ONLY when topology, materials, mannequin, forms, or displayMode change
  // (NEVER on per-frame physics ticks — those update GPU buffers in-place at 60fps below!)
  useEffect(() => {
    const group = contentGroupRef.current;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    const textureLib = textureLibRef.current;
    if (!group || !camera || !controls) return;
    const {
      panelMeshes: currentMeshes,
      strainFields: currentStrain,
      supportForms: currentSupportForms,
    } = latestMeshesRef.current;

    let cancelled = false;

    while (group.children.length > 0) {
      const child = group.children.pop()!;
      group.remove(child);
      child.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
        const mat = (obj as THREE.Mesh).material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
    }
    panelObjectMapRef.current.clear();
    panelWireMapRef.current.clear();
    panelDartLinesRef.current.clear();
    panelMeshDataMapRef.current.clear();
    leatherBackShellMapRef.current.clear();
    leatherRimMapRef.current.clear();
    biasBindingMapRef.current.clear();
    seamBridgeListRef.current = [];
    supportFormMeshMapRef.current.clear();
    closureMeshListRef.current = [];
    closureMaskSigRef.current = '';
    stitchMeshRef.current = null;
    punchMeshRef.current = null;
    hardwareMeshRef.current = null;
    tackButtonMeshRef.current = null;
    grommetMeshRef.current = null;
    dRingMeshRef.current = null;
    zipperToothMeshRef.current = null;
    zipperSliderMeshRef.current = null;
    craftDataRef.current = null;
    torsoOnlyMeshRef.current = null;
    halfArmsGroupRef.current = null;
    fullArmsGroupRef.current = null;
    halfLegsGroupRef.current = null;
    fullLegsGroupRef.current = null;
    centerStandGroupRef.current = null;
    halfLegStandGroupRef.current = null;
    fullLegPlinthRef.current = null;
    classicFinialGroupRef.current = null;
    coutureFinialGroupRef.current = null;
    classicRingsGroupRef.current = null;

    // 1. Render parametric mannequin (dressmaker form + optional sculpted atelier arms + stand + tailoring tapes + landmarks)
    if (mannequin) {
      const makeMannequinGeo = (data: MannequinMeshData) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(data.positions, 3));
        g.setAttribute('normal', new THREE.Float32BufferAttribute(data.normals, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(data.uvs, 2));
        g.setIndex(data.indices);
        return g;
      };

      const isCanine = mannequin.species === 'canine';
      const formMat = new THREE.MeshStandardMaterial({
        color:
          displayMode === 'strain'
            ? isCanine
              ? 0x64748b
              : 0x6b7280
            : isCanine
              ? 0xb88c5c
              : 0xd9cbb8,
        roughness: isCanine ? 0.44 : 0.9,
        metalness: isCanine ? 0.06 : 0.02,
      });
      const torsoMesh = new THREE.Mesh(makeMannequinGeo(mannequin.mesh), formMat);
      torsoMesh.visible = !mannequin.legVisuals || legDisplayModeRef.current === 'off';
      torsoOnlyMeshRef.current = torsoMesh;
      group.add(torsoMesh);

      if (mannequin.armVisuals) {
        const endCapMat = new THREE.MeshStandardMaterial({
          color: displayMode === 'strain' ? 0x4b5563 : 0x6b472a,
          roughness: 0.36,
          metalness: 0.26,
        });
        const woodHandMat = new THREE.MeshStandardMaterial({
          color: displayMode === 'strain' ? 0x56606e : 0xb08659,
          roughness: 0.44,
          metalness: 0.06,
        });
        const armTapeMat = new THREE.LineBasicMaterial({ color: 0xd8a463 });

        const buildArmLayer = (
          linen: MannequinMeshData,
          caps: MannequinMeshData,
          tapes: Array<Array<{ x: number; y: number; z: number }>>,
          woodHands?: MannequinMeshData,
        ) => {
          const layer = new THREE.Group();
          if (linen.indices.length > 0) {
            layer.add(new THREE.Mesh(makeMannequinGeo(linen), formMat));
          }
          if (caps.indices.length > 0) {
            layer.add(new THREE.Mesh(makeMannequinGeo(caps), endCapMat));
          }
          if (woodHands && woodHands.indices.length > 0) {
            layer.add(new THREE.Mesh(makeMannequinGeo(woodHands), woodHandMat));
          }
          for (const tapePts of tapes) {
            if (tapePts.length < 2) continue;
            const lineGeo = new THREE.BufferGeometry().setFromPoints(
              tapePts.map((p) => new THREE.Vector3(p.x, p.y, p.z)),
            );
            layer.add(new THREE.Line(lineGeo, armTapeMat));
          }
          return layer;
        };

        const halfLayer = buildArmLayer(
          mannequin.armVisuals.halfLinen,
          mannequin.armVisuals.halfEndCaps,
          mannequin.armVisuals.halfTapes,
        );
        halfLayer.visible = armDisplayModeRef.current === 'half';
        halfArmsGroupRef.current = halfLayer;
        group.add(halfLayer);

        const fullLayer = buildArmLayer(
          mannequin.armVisuals.fullLinen,
          mannequin.armVisuals.fullEndCaps,
          mannequin.armVisuals.fullTapes,
          mannequin.armVisuals.fullWoodHands,
        );
        fullLayer.visible = armDisplayModeRef.current === 'full';
        fullArmsGroupRef.current = fullLayer;
        group.add(fullLayer);
      }

      if (mannequin.legVisuals) {
        // Flush oatmeal-linen upholstered underside cap for Couture Half-Leg form (matches SHANMU 84 cleanly)
        const coutureCapMat = new THREE.MeshStandardMaterial({
          color: displayMode === 'strain' ? 0x56606e : 0xc6b8a4,
          roughness: 0.88,
          metalness: 0.02,
        });
        // Signature SHANMU haute-couture terracotta-crimson tailoring tape (razor-thin & subtle on linen)
        const coutureTapeMat = new THREE.LineBasicMaterial({
          color: displayMode === 'strain' ? 0x94a3b8 : 0x9b3e38,
          transparent: true,
          opacity: displayMode === 'strain' ? 0.35 : 0.66,
        });

        const halfLegLayer = new THREE.Group();
        if (mannequin.legVisuals.halfBodyLinen.indices.length > 0) {
          halfLegLayer.add(new THREE.Mesh(makeMannequinGeo(mannequin.legVisuals.halfBodyLinen), formMat));
        }
        if (mannequin.legVisuals.halfEndCaps.indices.length > 0) {
          halfLegLayer.add(new THREE.Mesh(makeMannequinGeo(mannequin.legVisuals.halfEndCaps), coutureCapMat));
        }
        for (const tapePts of mannequin.legVisuals.halfTapes) {
          if (tapePts.length < 2) continue;
          const lineGeo = new THREE.BufferGeometry().setFromPoints(
            tapePts.map((p) => new THREE.Vector3(p.x, p.y, p.z)),
          );
          halfLegLayer.add(new THREE.Line(lineGeo, coutureTapeMat));
        }
        halfLegLayer.visible = legDisplayModeRef.current !== 'off';
        halfLegsGroupRef.current = halfLegLayer;
        group.add(halfLegLayer);
      }

      if (mannequin.accentVisuals) {
        const woodMat = new THREE.MeshStandardMaterial({
          color: displayMode === 'strain' ? 0x64748b : 0xb88c5c,
          roughness: 0.44,
          metalness: 0.06,
        });
        const darkWoodMat = new THREE.MeshStandardMaterial({
          color: displayMode === 'strain' ? 0x334155 : 0x3f2a1d,
          roughness: 0.36,
          metalness: 0.12,
        });
        if (mannequin.accentVisuals.woodMesh.indices.length > 0) {
          group.add(new THREE.Mesh(makeMannequinGeo(mannequin.accentVisuals.woodMesh), woodMat));
        }
        if (mannequin.accentVisuals.darkWoodMesh.indices.length > 0) {
          group.add(
            new THREE.Mesh(makeMannequinGeo(mannequin.accentVisuals.darkWoodMesh), darkWoodMat),
          );
        }
      }

      if (mannequin.species === 'canine') {
        // Minimal museum-grade low plinth directly beneath the Shiba's 4 wooden paws
        const bMin = mannequin.colliderProxy.bounds.min;
        const bMax = mannequin.colliderProxy.bounds.max;
        const plinthR = Math.max(0.24, (bMax.z - bMin.z) * 0.52);
        const plinthGeo = new THREE.CylinderGeometry(plinthR, plinthR + 0.012, 0.014, 40);
        const plinthMat = new THREE.MeshStandardMaterial({
          color: 0x343a46,
          metalness: 0.35,
          roughness: 0.55,
        });
        const plinth = new THREE.Mesh(plinthGeo, plinthMat);
        plinth.position.set(0, -0.007, (bMin.z + bMax.z) * 0.5);
        group.add(plinth);
      } else {
        const slices = mannequin.colliderProxy.slices;
        const minY = slices[0]?.y ?? mannequin.colliderProxy.bounds.min.y;
        const topSlice = slices[slices.length - 1];
        const maxY = topSlice?.y ?? mannequin.colliderProxy.bounds.max.y;
        const isCoutureLegs = Boolean(mannequin.legVisuals) && legDisplayModeRef.current !== 'off';
        const poleMat = new THREE.MeshStandardMaterial({
          color: 0x3b404c,
          metalness: 0.7,
          roughness: 0.35,
        });
        const chromeMat = new THREE.MeshStandardMaterial({
          color: 0xf0f3f8,
          metalness: 0.46,
          roughness: 0.16,
        });
        const brushedSteelMat = new THREE.MeshStandardMaterial({
          color: 0xdbe0e8,
          metalness: 0.36,
          roughness: 0.28,
        });
        const darkGasketMat = new THREE.MeshStandardMaterial({
          color: 0x252830,
          metalness: 0.2,
          roughness: 0.65,
        });
        const brassMat = new THREE.MeshStandardMaterial({
          color: 0xb88b4a,
          metalness: 0.68,
          roughness: 0.28,
        });

        // 1. Classic center dress-form pole (visible when legs === 'off')
        const centerStand = new THREE.Group();
        const poleGeo = new THREE.CylinderGeometry(0.014, 0.016, minY, 16);
        const pole = new THREE.Mesh(poleGeo, poleMat);
        pole.position.set(0, minY / 2, -0.005);
        centerStand.add(pole);

        const baseGeo = new THREE.CylinderGeometry(0.18, 0.2, 0.02, 24);
        const baseMesh = new THREE.Mesh(baseGeo, poleMat);
        baseMesh.position.set(0, 0.01, -0.005);
        centerStand.add(baseMesh);
        centerStand.visible = !isCoutureLegs;
        centerStandGroupRef.current = centerStand;
        group.add(centerStand);

        // 2. Authentic SHANMU 84 Offset Single-Thigh Couture Stand:
        //    Straight brushed-steel stanchion entering wearer's LEFT thigh bottom (+X) with machined
        //    stainless socket collar + brass locking thumbscrew, leaving crotch & right leg 100% open!
        const halfLegStand = new THREE.Group();
        const attach = mannequin.legVisuals?.halfStandAttach ?? {
          x: 0.087,
          y: Math.max(0.56, minY - 0.15),
          z: -0.006,
        };
        const baseTopY = 0.018;
        const collarH = 0.036;
        const collarCenterY = attach.y - collarH * 0.5 + 0.002;
        const poleTopY = attach.y - collarH + 0.004;
        const poleH = Math.max(0.1, poleTopY - baseTopY);

        // Centered studio pedestal base plate
        const coutureBase = new THREE.Mesh(new THREE.CylinderGeometry(0.185, 0.205, baseTopY, 32), poleMat);
        coutureBase.position.set(0, baseTopY * 0.5, attach.z);
        halfLegStand.add(coutureBase);

        // Low machined floor bridge bar connecting pedestal center (0) -> offset left-thigh stanchion (+x)
        const bridgeY = baseTopY + 0.006;
        const centerHub = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.024, 0.014, 20), poleMat);
        centerHub.position.set(0, bridgeY, attach.z);
        halfLegStand.add(centerHub);

        const offsetHub = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.022, 0.016, 20), poleMat);
        offsetHub.position.set(attach.x, bridgeY + 0.001, attach.z);
        halfLegStand.add(offsetHub);

        const bridgeBar = new THREE.Mesh(
          new THREE.BoxGeometry(Math.abs(attach.x), 0.011, 0.026),
          poleMat,
        );
        bridgeBar.position.set(attach.x * 0.5, bridgeY, attach.z);
        halfLegStand.add(bridgeBar);

        // Straight dark-steel stanchion rising vertically inside wearer's left trouser leg
        const offsetPole = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.012, poleH, 20), poleMat);
        offsetPole.position.set(attach.x, baseTopY + poleH * 0.5, attach.z);
        halfLegStand.add(offsetPole);

        // Brushed stainless-steel socket collar tucked right beneath the left thigh cut plane
        const socketCollar = new THREE.Mesh(
          new THREE.CylinderGeometry(0.0175, 0.0165, collarH, 24),
          brushedSteelMat,
        );
        socketCollar.position.set(attach.x, collarCenterY, attach.z);
        halfLegStand.add(socketCollar);

        // Iconic SHANMU turned brass locking thumbscrew on the outer right (+X) of the socket collar
        const screwPin = new THREE.Mesh(new THREE.CylinderGeometry(0.0032, 0.0032, 0.017, 12), brassMat);
        screwPin.rotation.z = Math.PI * 0.5;
        screwPin.position.set(attach.x + 0.022, collarCenterY - 0.003, attach.z);
        halfLegStand.add(screwPin);

        const screwHead = new THREE.Mesh(new THREE.CylinderGeometry(0.0082, 0.0082, 0.0065, 18), brassMat);
        screwHead.rotation.z = Math.PI * 0.5;
        screwHead.position.set(attach.x + 0.031, collarCenterY - 0.003, attach.z);
        halfLegStand.add(screwHead);

        halfLegStand.visible = isCoutureLegs;
        halfLegStandGroupRef.current = halfLegStand;
        group.add(halfLegStand);

        // 3. Classic warm-brass neck finial (preserved 100% untouched for No Legs classic form)
        const classicFinialGroup = new THREE.Group();
        const finialGeo = new THREE.SphereGeometry(0.032, 18, 12);
        const finial = new THREE.Mesh(finialGeo, brassMat);
        finial.position.set(0, maxY + 0.026, -0.005);
        classicFinialGroup.add(finial);
        classicFinialGroup.visible = !isCoutureLegs;
        classicFinialGroupRef.current = classicFinialGroup;
        group.add(classicFinialGroup);

        // 4. Authentic SHANMU 84 brushed stainless neck collar + polished chrome ball finial (for Couture Legs)
        const coutureFinialGroup = new THREE.Group();
        const neckR = Math.max(0.044, Math.min(0.062, topSlice?.rx ?? 0.052));
        const neckZ = topSlice?.zOffset ?? -0.004;
        const gasketRing = new THREE.Mesh(
          new THREE.CylinderGeometry(neckR * 1.025, neckR * 1.03, 0.003, 32),
          darkGasketMat,
        );
        gasketRing.position.set(0, maxY - 0.001, neckZ);
        coutureFinialGroup.add(gasketRing);

        const steelCollar = new THREE.Mesh(
          new THREE.CylinderGeometry(neckR * 0.99, neckR * 1.015, 0.022, 32),
          brushedSteelMat,
        );
        steelCollar.position.set(0, maxY + 0.011, neckZ);
        coutureFinialGroup.add(steelCollar);

        const finialStem = new THREE.Mesh(
          new THREE.CylinderGeometry(0.009, 0.012, 0.014, 20),
          chromeMat,
        );
        finialStem.position.set(0, maxY + 0.027, neckZ);
        coutureFinialGroup.add(finialStem);

        const chromeBall = new THREE.Mesh(new THREE.SphereGeometry(0.021, 24, 16), chromeMat);
        chromeBall.position.set(0, maxY + 0.049, neckZ);
        coutureFinialGroup.add(chromeBall);

        coutureFinialGroup.visible = isCoutureLegs;
        coutureFinialGroupRef.current = coutureFinialGroup;
        group.add(coutureFinialGroup);
      }

      // Show classic gold tailoring rings (waist/hip/neck) on the classic torso (`No Legs`);
      // hide them when SHANMU Couture Legs is active so its fine crimson tapes stay uncluttered.
      if (mannequin.species !== 'canine' || (techMode && showLandmarks)) {
        const ringsGroup = new THREE.Group();
        for (const [ringKey, ringPts] of Object.entries(mannequin.measurementRings)) {
          if (ringKey === 'bust' && !(techMode && showLandmarks)) continue;
          const lineGeo = new THREE.BufferGeometry().setFromPoints(
            ringPts.map((p) => new THREE.Vector3(p.x, p.y, p.z)),
          );
          const lineMat = new THREE.LineBasicMaterial({
            color: 0xd8a463,
            transparent: true,
            opacity: 0.68,
          });
          ringsGroup.add(new THREE.Line(lineGeo, lineMat));
        }
        ringsGroup.visible =
          mannequin.species === 'canine' ||
          !mannequin.legVisuals ||
          legDisplayModeRef.current === 'off';
        classicRingsGroupRef.current = ringsGroup;
        group.add(ringsGroup);
      }

      if (techMode && showLandmarks) {
        const lmGeo = new THREE.SphereGeometry(0.007, 10, 10);
        const lmMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
        for (const lm of Object.values(mannequin.landmarks)) {
          const pin = new THREE.Mesh(lmGeo, lmMat);
          pin.position.set(lm.position.x, lm.position.y, lm.position.z);
          group.add(pin);
        }
      }
    }

    // 1b. Render unified Support Forms (6-DOF dynamic payloads & static shaping lasts / .STL inserts)
    //     Recentered around restCenter so live 60fps rigid-body position + quaternion updates are O(1)!
    if (arrangementMode !== 'flat-sheet' && currentSupportForms.length > 0) {
      for (const form of currentSupportForms) {
        const fc = form.collider;
        const restCenter: [number, number, number] =
          fc.kind === 'rounded-box-sdf' || fc.kind === 'tapered-box-sdf'
            ? [fc.center[0], fc.center[1], fc.center[2]]
            : [
                0.5 * (fc.bounds.min.x + fc.bounds.max.x),
                0.5 * (fc.bounds.min.y + fc.bounds.max.y),
                0.5 * (fc.bounds.min.z + fc.bounds.max.z),
              ];
        const centeredPos = new Float32Array(form.mesh.positions.length);
        for (let i = 0; i < form.mesh.positions.length; i += 3) {
          centeredPos[i] = form.mesh.positions[i] - restCenter[0];
          centeredPos[i + 1] = form.mesh.positions[i + 1] - restCenter[1];
          centeredPos[i + 2] = form.mesh.positions[i + 2] - restCenter[2];
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(centeredPos, 3));
        geo.setAttribute('normal', new THREE.Float32BufferAttribute(form.mesh.normals, 3));
        geo.setIndex(form.mesh.indices);

        const isDynamic = form.dynamics === 'dynamic';
        const isMetalPayload = form.kind === 'rounded_box' && !isDynamic;
        const formMat = new THREE.MeshStandardMaterial({
          color: isDynamic ? 0xc2b29b : isMetalPayload ? 0xb8c3cf : 0xcbbba4,
          metalness: isMetalPayload ? 0.55 : isDynamic ? 0.14 : 0.12,
          roughness: isMetalPayload ? 0.28 : isDynamic ? 0.64 : 0.72,
          transparent: displayMode === 'mesh',
          opacity: displayMode === 'mesh' ? 0.55 : 1,
        });
        const formMesh = new THREE.Mesh(geo, formMat);
        formMesh.position.set(restCenter[0], restCenter[1], restCenter[2]);
        group.add(formMesh);
        supportFormMeshMapRef.current.set(form.name, { mesh: formMesh, restCenter });
      }
    }

    // 2. Render 3D panel meshes with physical-mm UVs + PBR material correspondence,
    //    Layer 1 3D barycentric stitches & punch marks, and Layer 2 seam creases + solid leather edges!
    const activeSurfaces = new Set<string>();
    const pendingTextures: Array<Promise<void>> = [];
    const panelFabricClones = new Map<string, THREE.MeshPhysicalMaterial[]>();
    const loadedPanelSurface = new Map<
      string,
      {
        tint: [number, number, number];
        map: THREE.Texture | null;
        normalMap: THREE.Texture | null;
        normalStrength: number;
        roughnessMap: THREE.Texture | null;
      }
    >();
    const applySurfaceToClone = (
      cloneMat: THREE.MeshPhysicalMaterial,
      surf: {
        tint: [number, number, number];
        map: THREE.Texture | null;
        normalMap: THREE.Texture | null;
        normalStrength: number;
        roughnessMap: THREE.Texture | null;
      },
    ) => {
      cloneMat.color.setRGB(surf.tint[0], surf.tint[1], surf.tint[2]);
      cloneMat.map = surf.map;
      cloneMat.normalMap = surf.normalMap;
      if (surf.normalMap) cloneMat.normalScale.set(surf.normalStrength, surf.normalStrength);
      cloneMat.roughnessMap = surf.roughnessMap;
      // Procedural strap/pad/loop meshes do not carry `uv1`; clear `aoMap` so they match sunlit cloth 1:1!
      cloneMat.aoMap = null;
      cloneMat.metalnessMap = null;
      cloneMat.needsUpdate = true;
    };
    const enableCraft = displayMode === 'material' && showStitches;
    const craft = enableCraft ? compileCraftVisuals(ir, currentMeshes) : null;
    craftDataRef.current = craft;
    const rimByPanel = new Map<string, LeatherEdgeRimSpec>();
    if (craft) {
      for (const r of craft.leatherRims) rimByPanel.set(r.panelName, r);
    }
    const baseNormalsByPanel = new Map<string, Float32Array>();

    for (const pm of currentMeshes) {
      if (pm.indices.length === 0) continue;
      const geo = new THREE.BufferGeometry();
      const baseNormals = computeSmoothNormals(pm.positions, pm.indices);
      baseNormalsByPanel.set(pm.panelName, baseNormals);
      baseNormalsCacheRef.current.set(pm.panelName, baseNormals);

      const creaseProfile = craft?.creasesByPanel.get(pm.panelName);
      const rimSpec = rimByPanel.get(pm.panelName);
      const useSolidLeatherShell = Boolean(enableCraft && rimSpec);

      // Copy & apply Layer 2 crease normals onto display normals (keep unperturbed baseNormals for solid thickness & stitch lift)
      const displayNormals = new Float32Array(baseNormals);
      if (enableCraft && creaseProfile) {
        applySeamCreaseNormals(pm.positions, displayNormals, creaseProfile);
      }

      if (useSolidLeatherShell && rimSpec) {
        const halfT = rimSpec.thicknessM * 0.5;
        const frontPos = new Float32Array(pm.positions.length);
        for (let i = 0; i < pm.positions.length; i += 1) {
          frontPos[i] = pm.positions[i] + baseNormals[i] * halfT;
        }
        geo.setAttribute('position', new THREE.BufferAttribute(frontPos, 3));
      } else {
        const dispPos = new Float32Array(pm.positions);
        if (enableCraft && physicsSnapshot) {
          weldClosedDartDisplayPositions(pm, dispPos, physicsSnapshot.stitchProgress);
        }
        geo.setAttribute('position', new THREE.BufferAttribute(dispPos, 3));
      }
      geo.setAttribute('normal', new THREE.BufferAttribute(displayNormals, 3));
      geo.setIndex(pm.indices);

      const appearance =
        ir && ir.panels[pm.panelName] ? resolvePanelAppearance(ir, pm.panelName) : null;

      const physicalUvs =
        pm.panelCoordsMm.length === (pm.positions.length / 3) * 2
          ? buildPhysicalMaterialUvs(pm.panelCoordsMm, {
              grainAngleRad: appearance?.grainAngleRad ?? 0,
              textureScaleMm: appearance?.surface?.textureScaleMm ?? 200,
            })
          : new Float32Array(pm.uvs);
      geo.setAttribute('uv', new THREE.BufferAttribute(physicalUvs, 2));
      geo.setAttribute('uv1', new THREE.BufferAttribute(physicalUvs, 2));

      let mat: THREE.Material;

      if (displayMode === 'strain') {
        const vertexCount = pm.positions.length / 3;
        const colors = computeStrainVertexColors(vertexCount, currentStrain[pm.panelName]);
        geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        mat = new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.72,
          metalness: 0.02,
          side: THREE.DoubleSide,
        });
      } else if (displayMode === 'mesh') {
        const col = new THREE.Color();
        if (appearance) {
          col.setRGB(
            appearance.baseColorFactor[0],
            appearance.baseColorFactor[1],
            appearance.baseColorFactor[2],
          );
        } else {
          col.setHex(0xc8b89e);
        }
        mat = new THREE.MeshStandardMaterial({
          color: col,
          roughness: 0.82,
          metalness: 0.04,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.42,
          polygonOffset: true,
          polygonOffsetFactor: 1,
          polygonOffsetUnits: 1,
        });

        // Crisp triangle wireframe overlay sharing the same BufferGeometry (auto-updates in-place!)
        const wireMat = new THREE.MeshBasicMaterial({
          color: 0xe2e8f0,
          wireframe: true,
          transparent: true,
          opacity: 0.72,
        });
        const wireOverlay = new THREE.Mesh(geo, wireMat);
        wireOverlay.renderOrder = 5;
        group.add(wireOverlay);
        panelWireMapRef.current.set(pm.panelName, wireOverlay);

        // Highlight physical dart V-slit leg edges in bright magenta
        if (pm.dartSlits && pm.dartSlits.length > 0) {
          const slitPositions: number[] = [];
          const pushChain = (apex: number, chain: number[]) => {
            const full = [apex, ...chain];
            for (let k = 0; k < full.length - 1; k += 1) {
              const a = full[k] * 3;
              const b = full[k + 1] * 3;
              if (a + 2 < pm.positions.length && b + 2 < pm.positions.length) {
                slitPositions.push(
                  pm.positions[a],
                  pm.positions[a + 1],
                  pm.positions[a + 2],
                  pm.positions[b],
                  pm.positions[b + 1],
                  pm.positions[b + 2],
                );
              }
            }
          };
          for (const slit of pm.dartSlits) {
            pushChain(slit.apexVertex, slit.leftLegVertices);
            pushChain(slit.apexVertex, slit.rightLegVertices);
          }
          if (slitPositions.length > 0) {
            const slitGeo = new THREE.BufferGeometry();
            slitGeo.setAttribute('position', new THREE.Float32BufferAttribute(slitPositions, 3));
            const slitMat = new THREE.LineBasicMaterial({
              color: 0xe879f9,
              depthTest: false,
            });
            const slitLines = new THREE.LineSegments(slitGeo, slitMat);
            slitLines.renderOrder = 20;
            group.add(slitLines);
            panelDartLinesRef.current.set(pm.panelName, slitLines);
          }
        }
      } else {
        const [r, g, b, a] = appearance?.baseColorFactor ?? [0.65, 0.58, 0.48, 1];
        if (enableCraft && creaseProfile) {
          geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(creaseProfile.aoColors), 3));
        }
        const panelLayerOrder = ir?.panels[pm.panelName]?.bodyPlacement?.layerOrder ?? 0;
        const physMat = new THREE.MeshPhysicalMaterial({
          roughness: appearance?.roughnessFactor ?? 0.78,
          metalness: appearance?.metallicFactor ?? 0,
          clearcoat: appearance?.clearcoatFactor ?? 0,
          clearcoatRoughness: appearance?.clearcoatRoughnessFactor ?? 0.6,
          vertexColors: Boolean(enableCraft && creaseProfile),
          side: useSolidLeatherShell ? THREE.FrontSide : THREE.DoubleSide,
          transparent: a < 1,
          opacity: a,
          polygonOffset: panelLayerOrder > 0,
          polygonOffsetFactor: panelLayerOrder > 0 ? -1.5 * panelLayerOrder : 0,
          polygonOffsetUnits: panelLayerOrder > 0 ? -2 * panelLayerOrder : 0,
        });
        physMat.color.setRGB(r, g, b);
        physMat.aoMapIntensity = 0.55;
        physMat.userData = {
          panel: pm.panelName,
          material: appearance?.material ?? pm.materialName,
          profileRef: appearance?.profileRef ?? null,
          snapshotHash: appearance?.snapshotHash ?? null,
          surfaceRef: appearance?.surface?.ref ?? null,
        };

        const surface = appearance?.surface ?? null;
        if (surface && surface.mode === 'pbr-texture-set' && textureLib) {
          activeSurfaces.add(surface.label || surface.ref);
          const loadTask = textureLib.load(surface.ref).then((loaded) => {
            if (cancelled || !loaded) return;
            const [tr, tg, tb] = resolveMaterialTintGain([r, g, b, a], surface);
            physMat.color.setRGB(tr, tg, tb);
            physMat.map = loaded.map;
            physMat.normalMap = loaded.normalMap;
            physMat.normalScale.set(surface.normalStrength, surface.normalStrength);
            if (loaded.armMap) {
              physMat.roughnessMap = loaded.armMap;
              physMat.metalnessMap = loaded.armMap;
              physMat.aoMap = loaded.armMap;
            } else if (loaded.roughnessMap) {
              physMat.roughnessMap = loaded.roughnessMap;
            }
            physMat.needsUpdate = true;

            // Propagate exact sunlit PBR fabric color & weave to cloned Tri-Glide pads, keeper loops & webbing tails!
            const loadedInfo = {
              tint: [tr, tg, tb] as [number, number, number],
              map: loaded.map ?? null,
              normalMap: loaded.normalMap ?? null,
              normalStrength: surface.normalStrength,
              roughnessMap: loaded.roughnessMap ?? null,
            };
            loadedPanelSurface.set(pm.panelName, loadedInfo);
            const clones = panelFabricClones.get(pm.panelName);
            if (clones) {
              for (const cm of clones) applySurfaceToClone(cm, loadedInfo);
            }
          });
          pendingTextures.push(loadTask);
        }

        mat = physMat;

        // Layer 2: True-thickness solid leather inner suede shell (-t/2) + burnished edge paint rim
        if (useSolidLeatherShell && rimSpec) {
          const halfT = rimSpec.thicknessM * 0.5;
          const backGeo = new THREE.BufferGeometry();
          const backPos = new Float32Array(pm.positions.length);
          for (let i = 0; i < pm.positions.length; i += 1) {
            backPos[i] = pm.positions[i] - baseNormals[i] * halfT;
          }
          backGeo.setAttribute('position', new THREE.BufferAttribute(backPos, 3));
          backGeo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(baseNormals), 3));
          backGeo.setAttribute('uv', new THREE.BufferAttribute(physicalUvs, 2));
          backGeo.setIndex(pm.indices);

          const suedeMat = new THREE.MeshStandardMaterial({
            roughness: 0.94,
            metalness: 0.0,
            side: THREE.BackSide,
          });
          suedeMat.color.setRGB(r * 0.72, g * 0.68, b * 0.64);
          const backMesh = new THREE.Mesh(backGeo, suedeMat);
          group.add(backMesh);
          leatherBackShellMapRef.current.set(pm.panelName, {
            mesh: backMesh,
            thicknessM: rimSpec.thicknessM,
          });

          const rimGeo = createLeatherEdgeRimGeometry(rimSpec);
          updateLeatherEdgeRimGeometry(rimGeo, rimSpec, pm.positions, baseNormals);
          const rimMat = new THREE.MeshPhysicalMaterial({
            color: rimSpec.edgeColorHex,
            roughness: 0.34,
            metalness: 0.04,
            clearcoat: 0.45,
            clearcoatRoughness: 0.24,
            side: THREE.DoubleSide,
          });
          const rimMesh = new THREE.Mesh(rimGeo, rimMat);
          group.add(rimMesh);
          leatherRimMapRef.current.set(pm.panelName, { mesh: rimMesh, spec: rimSpec });
        }
      }

      const mesh = new THREE.Mesh(geo, mat);
      mesh.userData.panelName = pm.panelName;
      mesh.userData.materialName = pm.materialName;
      group.add(mesh);
      panelObjectMapRef.current.set(pm.panelName, mesh);
      panelMeshDataMapRef.current.set(pm.panelName, pm);
    }

    // Layer 1 + Layer 4: Single-draw-call 3D InstancedMesh twisted stitches (waxed saddle + backtacks /
    //   denim twin topstitch + bar-tacks / tailored plain, darts & hem topstitch) + French pricking punches
    //   + antique brass/copper craft rivets bound strictly to live mesh barycentric coordinates!
    if (
      craft &&
      (craft.totalStitchInstances > 0 ||
        craft.totalHardwareInstances > 0 ||
        craft.totalTackButtonInstances > 0 ||
        craft.totalGrommetInstances > 0 ||
        craft.closures.length > 0 ||
        craft.biasBindings.length > 0)
    ) {
      let stitchInst: THREE.InstancedMesh | null = null;
      if (craft.totalStitchInstances > 0) {
        const stitchGeo = createArchedStitchGeometry();
        const threadTex = threadTexRef.current;
        const stitchMat = new THREE.MeshPhysicalMaterial({
          color: 0xffffff,
          roughness: 0.62,
          metalness: 0.04,
          clearcoat: 0.24,
          clearcoatRoughness: 0.35,
          ...(threadTex
            ? {
                normalMap: threadTex.normalMap,
                normalScale: new THREE.Vector2(0.85, 0.85),
                roughnessMap: threadTex.roughnessMap,
              }
            : {}),
        });
        stitchInst = new THREE.InstancedMesh(stitchGeo, stitchMat, craft.totalStitchInstances);
        stitchInst.frustumCulled = false;
        stitchInst.renderOrder = 10;
        group.add(stitchInst);
        stitchMeshRef.current = stitchInst;
      }

      let punchInst: THREE.InstancedMesh | null = null;
      if (craft.totalPunchInstances > 0) {
        const punchGeo = createPrickingPunchGeometry();
        const punchMat = new THREE.MeshStandardMaterial({
          color: 0x160e08,
          roughness: 0.96,
          metalness: 0.0,
        });
        punchInst = new THREE.InstancedMesh(punchGeo, punchMat, craft.totalPunchInstances);
        punchInst.frustumCulled = false;
        punchInst.renderOrder = 9;
        group.add(punchInst);
        punchMeshRef.current = punchInst;
      }

      const makeMetalMat = () =>
        new THREE.MeshPhysicalMaterial({
          color: 0xffffff,
          metalness: 0.48,
          roughness: 0.3,
          clearcoat: 0.45,
          clearcoatRoughness: 0.18,
        });

      let hardwareInst: THREE.InstancedMesh | null = null;
      if (craft.totalHardwareInstances > 0) {
        const rivetGeo = createCraftRivetGeometry();
        hardwareInst = new THREE.InstancedMesh(rivetGeo, makeMetalMat(), craft.totalHardwareInstances);
        hardwareInst.frustumCulled = false;
        hardwareInst.renderOrder = 11;
        group.add(hardwareInst);
        hardwareMeshRef.current = hardwareInst;
      }

      let tackButtonInst: THREE.InstancedMesh | null = null;
      if (craft.totalTackButtonInstances > 0) {
        const btnGeo = createTackButtonGeometry();
        tackButtonInst = new THREE.InstancedMesh(btnGeo, makeMetalMat(), craft.totalTackButtonInstances);
        tackButtonInst.frustumCulled = false;
        tackButtonInst.renderOrder = 11;
        group.add(tackButtonInst);
        tackButtonMeshRef.current = tackButtonInst;
      }

      let grommetInst: THREE.InstancedMesh | null = null;
      if (craft.totalGrommetInstances > 0) {
        const gromGeo = createGrommetGeometry();
        grommetInst = new THREE.InstancedMesh(gromGeo, makeMetalMat(), craft.totalGrommetInstances);
        grommetInst.frustumCulled = false;
        grommetInst.renderOrder = 11;
        group.add(grommetInst);
        grommetMeshRef.current = grommetInst;
      }

      let dRingInst: THREE.InstancedMesh | null = null;
      if (craft.totalDRingInstances > 0) {
        const drGeo = createDRingGeometry();
        dRingInst = new THREE.InstancedMesh(drGeo, makeMetalMat(), craft.totalDRingInstances);
        dRingInst.frustumCulled = false;
        dRingInst.renderOrder = 12;
        group.add(dRingInst);
        dRingMeshRef.current = dRingInst;
      }

      let zipperToothInst: THREE.InstancedMesh | null = null;
      if (craft.totalZipperToothInstances > 0) {
        const ztGeo = createZipperToothGeometry();
        zipperToothInst = new THREE.InstancedMesh(ztGeo, makeMetalMat(), craft.totalZipperToothInstances);
        zipperToothInst.frustumCulled = false;
        zipperToothInst.renderOrder = 11;
        group.add(zipperToothInst);
        zipperToothMeshRef.current = zipperToothInst;
      }

      let zipperSliderInst: THREE.InstancedMesh | null = null;
      if (craft.totalZipperSliderInstances > 0) {
        const zsGeo = createZipperSliderGeometry();
        zipperSliderInst = new THREE.InstancedMesh(zsGeo, makeMetalMat(), craft.totalZipperSliderInstances);
        zipperSliderInst.frustumCulled = false;
        zipperSliderInst.renderOrder = 13;
        group.add(zipperSliderInst);
        zipperSliderMeshRef.current = zipperSliderInst;
      }

      const initLiveStateMap = new Map(
        (physicsSnapshot?.closureStates ?? []).map((s) => [s.name, s]),
      );

      // Layer 4b: First-class paired closures (`turn_lock`, `tuck_lock`, `magnetic_snap`,
      //           `button`, `tack_button`, and stepless `tri_glide` sliders)!
      if (craft.closures.length > 0) {
        const engagedMap = new Map<string, boolean>(
          (physicsSnapshot?.closureStates ?? []).map((s) => [s.name, s.engaged]),
        );
        const liveStateMap = initLiveStateMap;
        for (const cl of craft.closures) {
          const hitGeo = new THREE.BoxGeometry(1, 1, 1);
          const hitMat = new THREE.MeshBasicMaterial({
            transparent: true,
            opacity: 0,
            depthWrite: false,
            colorWrite: false,
          });
          const hitMesh = new THREE.Mesh(hitGeo, hitMat);
          hitMesh.userData.closureName = cl.name;
          hitMesh.renderOrder = 20;
          group.add(hitMesh);

          if (cl.kind === 'tri_glide') {
            const brassMat = new THREE.MeshPhysicalMaterial({
              color: cl.colorHex,
              metalness: 0.84,
              roughness: 0.22,
              clearcoat: 0.65,
              clearcoatRoughness: 0.14,
            });
            const cloneFabricMat = (panelName: string): THREE.Material => {
              const srcMesh = panelObjectMapRef.current.get(panelName);
              const mat = srcMesh?.material
                ? (Array.isArray(srcMesh.material)
                    ? srcMesh.material[0].clone()
                    : srcMesh.material.clone())
                : new THREE.MeshPhysicalMaterial({
                    color: 0x4b6052,
                    roughness: 0.85,
                    metalness: 0.0,
                  });
              if ('side' in mat) (mat as THREE.Material).side = THREE.DoubleSide;
              // Cloned panel material may carry seam-AO `vertexColors: true` or `aoMap` (requires `uv1`);
              // strip both and subscribe to async PBR twill texture loads so strap fabrics match sunlit cloth 1:1!
              if (mat instanceof THREE.MeshPhysicalMaterial) {
                mat.vertexColors = false;
                mat.aoMap = null;
                mat.metalnessMap = null;
                const list = panelFabricClones.get(panelName) ?? [];
                list.push(mat);
                panelFabricClones.set(panelName, list);
                const readySurf = loadedPanelSurface.get(panelName);
                if (readySurf) applySurfaceToClone(mat, readySurf);
              } else if ('vertexColors' in mat) {
                (mat as THREE.MeshStandardMaterial).vertexColors = false;
              }
              return mat;
            };

            // Part A: 4-edge Box-X stitched fabric Anchor Tab sewn onto `panelB`'s exterior
            const anchorTabMesh = new THREE.Mesh(
              createStitchedAnchorPadGeometry(),
              cloneFabricMat(cl.panelB),
            );
            anchorTabMesh.renderOrder = 11;
            anchorTabMesh.userData.closureName = cl.name;

            // Cast-brass `日` Tri-Glide frame mounted cleanly atop `panelB`'s Box-X Anchor Tab
            const frameMesh = new THREE.Mesh(createTriGlideFrameGeometry(), brassMat);
            frameMesh.renderOrder = 13;
            frameMesh.userData.closureName = cl.name;

            // Part B: Sewn olive-twill fabric Belt-Keeper Loop bar-tacked onto `panelB` (+44mm)
            const beltLoopMesh = new THREE.Mesh(
              createStitchedBeltLoopGeometry(),
              cloneFabricMat(cl.panelB),
            );
            beltLoopMesh.renderOrder = 13;
            beltLoopMesh.userData.closureName = cl.name;

            // Sculpted antique-brass Metal Strap Tip Clamp (金属绳头/包头)
            const tipClampMesh = new THREE.Mesh(createStrapTipClampGeometry(), brassMat.clone());
            tipClampMesh.renderOrder = 13;
            tipClampMesh.userData.closureName = cl.name;

            // Surface-conformal S-threaded webbing + curved tail sharing `panelA`'s exact PBR fabric material!
            const webbingMesh = new THREE.Mesh(
              createTriGlideWebbingGeometry(),
              cloneFabricMat(cl.panelA),
            );
            webbingMesh.frustumCulled = false;
            webbingMesh.renderOrder = 12;
            webbingMesh.userData.closureName = cl.name;

            // Build the unified 84-segment Closure-Routed EOL Sliding Ribbon (+ optional twin contrast double-fold
            // bias binding rails) for ALL `tri_glide` sliders (both dedicated strap panels AND integral strap lobes)!
            const unifiedRibbonMesh = new THREE.Mesh(
              createUnifiedRoutedStrapGeometry(),
              cloneFabricMat(cl.panelA),
            );
            unifiedRibbonMesh.frustumCulled = false;
            unifiedRibbonMesh.renderOrder = 12;
            unifiedRibbonMesh.visible = false;
            unifiedRibbonMesh.userData.closureName = cl.name;
            unifiedRibbonMesh.userData.panelName = cl.panelA;
            group.add(unifiedRibbonMesh);

            let ribbonBindingMesh: THREE.Mesh | undefined;
            if (cl.bindingColorHexA !== undefined) {
              const rbMat = new THREE.MeshPhysicalMaterial({
                color: cl.bindingColorHexA,
                roughness: 0.88,
                metalness: 0.0,
                sheen: 0.25,
                sheenRoughness: 0.85,
                side: THREE.DoubleSide,
                polygonOffset: true,
                polygonOffsetFactor: -1,
                polygonOffsetUnits: -1,
              });
              ribbonBindingMesh = new THREE.Mesh(createUnifiedRibbonBindingGeometry(), rbMat);
              ribbonBindingMesh.frustumCulled = false;
              ribbonBindingMesh.renderOrder = 12;
              ribbonBindingMesh.visible = false;
              ribbonBindingMesh.userData.closureName = cl.name;
              group.add(ribbonBindingMesh);
            }

            group.add(anchorTabMesh, frameMesh, beltLoopMesh, webbingMesh, tipClampMesh);
            closureMeshListRef.current.push({
              spec: cl,
              partA: frameMesh,
              partB: beltLoopMesh,
              anchorTabMesh,
              webbingMesh,
              unifiedRibbonMesh,
              ...(ribbonBindingMesh ? { ribbonBindingMesh } : {}),
              tipClampMesh,
              hitMesh,
            });
            continue;
          }
          if (cl.kind === 'button' || cl.kind === 'tack_button') {
            const isTack = cl.kind === 'tack_button';
            const slitMat = new THREE.MeshStandardMaterial({
              color: 0x1b2018,
              roughness: 0.94,
              metalness: 0.02,
            });
            const btnMat = new THREE.MeshPhysicalMaterial({
              color: cl.colorHex,
              metalness: isTack ? 0.78 : 0.56,
              roughness: isTack ? 0.24 : 0.3,
              clearcoat: isTack ? 0.62 : 0.48,
              clearcoatRoughness: isTack ? 0.14 : 0.18,
            });
            const shankMat = new THREE.MeshStandardMaterial({
              color: isTack ? cl.colorHex : 0x3b3124,
              roughness: isTack ? 0.32 : 0.85,
              metalness: isTack ? 0.72 : 0.05,
            });
            const slitGeo = createButtonholeSlitGeometry();
            const slitMesh = new THREE.Mesh(slitGeo, slitMat);
            slitMesh.renderOrder = 11;
            slitMesh.userData.closureName = cl.name;
            const extraSlitMeshes: THREE.Mesh[] = [];
            const slotCount = cl.slotPointsA?.length ?? 1;
            for (let s = 1; s < slotCount; s += 1) {
              const extra = new THREE.Mesh(slitGeo, slitMat);
              extra.renderOrder = 11;
              extra.userData.closureName = cl.name;
              group.add(extra);
              extraSlitMeshes.push(extra);
            }
            const buttonMesh = new THREE.Mesh(
              isTack ? createTackButtonGeometry() : createShirtButtonGeometry(),
              btnMat,
            );
            buttonMesh.renderOrder = 13;
            buttonMesh.userData.closureName = cl.name;
            const shankMesh = new THREE.Mesh(createButtonShankGeometry(), shankMat);
            shankMesh.renderOrder = 12;
            shankMesh.userData.closureName = cl.name;
            group.add(slitMesh, buttonMesh, shankMesh);
            closureMeshListRef.current.push({
              spec: cl,
              partA: slitMesh,
              partB: buttonMesh,
              latchMesh: shankMesh,
              hitMesh,
              ...(extraSlitMeshes.length > 0 ? { extraSlitMeshes } : {}),
            });
            continue;
          }
          const matA = new THREE.MeshPhysicalMaterial({
            color: cl.colorHex,
            metalness: 0.62,
            roughness: 0.26,
            clearcoat: 0.52,
            clearcoatRoughness: 0.16,
          });
          const matB = matA.clone();
          if (cl.kind === 'tuck_lock') {
            const tongueMesh = new THREE.Mesh(createTuckLockTongueGeometry(), matA);
            tongueMesh.renderOrder = 12;
            tongueMesh.userData.closureName = cl.name;
            const boxMesh = new THREE.Mesh(createTuckLockBoxGeometry(), matB);
            boxMesh.renderOrder = 11;
            boxMesh.userData.closureName = cl.name;
            group.add(tongueMesh, boxMesh);
            closureMeshListRef.current.push({
              spec: cl,
              partA: tongueMesh,
              partB: boxMesh,
              hitMesh,
            });
          } else if (cl.kind === 'turn_lock') {
            const bezelMesh = new THREE.Mesh(createTurnLockBezelGeometry(), matA);
            bezelMesh.renderOrder = 12;
            bezelMesh.userData.closureName = cl.name;
            const postMesh = new THREE.Mesh(createCraftRivetGeometry(), matB);
            postMesh.renderOrder = 11;
            postMesh.userData.closureName = cl.name;
            const latchMesh = new THREE.Mesh(createTurnLockLatchGeometry(), matA.clone());
            latchMesh.renderOrder = 13;
            latchMesh.userData.closureName = cl.name;
            group.add(bezelMesh, postMesh, latchMesh);
            closureMeshListRef.current.push({
              spec: cl,
              partA: bezelMesh,
              partB: postMesh,
              latchMesh,
              hitMesh,
            });
          } else {
            const socketMesh = new THREE.Mesh(createMagneticSnapSocketGeometry(), matA);
            socketMesh.renderOrder = 11;
            socketMesh.userData.closureName = cl.name;
            const studMesh = new THREE.Mesh(createMagneticSnapStudGeometry(), matB);
            studMesh.renderOrder = 11;
            studMesh.userData.closureName = cl.name;
            group.add(socketMesh, studMesh);
            closureMeshListRef.current.push({
              spec: cl,
              partA: socketMesh,
              partB: studMesh,
              hitMesh,
            });
          }
        }
        const initRoutedMap = new Map<string, RoutedStrapVisualData>(
          (physicsSnapshot?.routedStraps ?? []).map((rs) => [rs.closureName, rs]),
        );
        const initReplacedPanelsBuild = new Set<string>(
          (physicsSnapshot?.routedStraps ?? []).filter((rs) => rs.replacesPanelA).map((rs) => rs.panelA),
        );
        updateClosureVisualMeshes(
          closureMeshListRef.current,
          panelMeshDataMapRef.current,
          baseNormalsByPanel,
          engagedMap,
          liveStateMap,
          initRoutedMap,
        );
        for (const [pName, pMesh] of panelObjectMapRef.current.entries()) {
          pMesh.visible = !initReplacedPanelsBuild.has(pName);
        }
        // Apply hybrid cloth-tail & routed-lobe index masking for `tri_glide` sliders!
        const initRoutedList = physicsSnapshot?.routedStraps ?? [];
        const initMaskSig =
          craft.closures
            .filter((c) => c.kind === 'tri_glide')
            .map((c) => {
              const st = liveStateMap.get(c.name);
              return `${c.name}:${st?.engaged ?? c.initiallyClosed}:${(st?.activeOffsetMm ?? c.activeOffsetMm ?? 0).toFixed(1)}`;
            })
            .join('|') + `::r${initRoutedList.length}`;
        closureMaskSigRef.current = initMaskSig;
        if (initMaskSig) {
          for (const pm of currentMeshes) {
            const masked = computeMaskedPanelIndicesForClosures(pm, craft.closures, liveStateMap, initRoutedList);
            const mesh = panelObjectMapRef.current.get(pm.panelName);
            if (mesh && masked) {
              mesh.geometry.setIndex(new THREE.BufferAttribute(masked, 1));
            }
          }
        }
      }

      const manCenterZ =
        mannequin && mannequin.species !== 'canine'
          ? (mannequin.colliderProxy.bounds.min.z + mannequin.colliderProxy.bounds.max.z) * 0.5
          : null;
      const initReplacedPanels = new Set<string>(
        (physicsSnapshot?.routedStraps ?? []).filter((rs) => rs.replacesPanelA).map((rs) => rs.panelA),
      );
      updateCraftInstancedMeshes(
        craft,
        stitchInst,
        punchInst,
        hardwareInst,
        tackButtonInst,
        grommetInst,
        panelMeshDataMapRef.current,
        baseNormalsByPanel,
        manCenterZ,
        true,
        initLiveStateMap,
        initReplacedPanels,
        physicsSnapshot?.routedStraps,
      );
      updateDRingAndZipperMeshes(
        craft,
        dRingInst,
        zipperToothInst,
        zipperSliderInst,
        panelMeshDataMapRef.current,
        baseNormalsByPanel,
        true,
      );

      // Layer 2c: True 3D Double-Fold Wrapped Contrast Bias Binding Tape (`edge_finish = bias_bound`)
      for (const bbSpec of craft.biasBindings) {
        const pm = panelMeshDataMapRef.current.get(bbSpec.panelName);
        const bNorm = baseNormalsByPanel.get(bbSpec.panelName);
        if (!pm || !bNorm) continue;
        const bbGeo = createBiasBindingGeometry(bbSpec);
        updateBiasBindingGeometry(
          bbGeo,
          bbSpec,
          pm.positions,
          bNorm,
          craft.closures,
          initLiveStateMap,
          physicsSnapshot?.routedStraps,
        );
        const bbMat = new THREE.MeshPhysicalMaterial({
          color: bbSpec.colorHex,
          roughness: 0.88,
          metalness: 0.0,
          sheen: 0.25,
          sheenRoughness: 0.85,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        const bbMesh = new THREE.Mesh(bbGeo, bbMat);
        bbMesh.userData.panelName = bbSpec.panelName;
        bbMesh.visible = !initReplacedPanels.has(bbSpec.panelName);
        group.add(bbMesh);
        biasBindingMapRef.current.set(bbSpec.panelName, { mesh: bbMesh, spec: bbSpec });
      }

      // Layer 2b: Watertight Seam-Valley Bridge Ribbons (eliminate sub-pixel mannequin bleed on stitched seams)
      const curStitchProg = physicsSnapshot?.stitchProgress ?? 0;
      for (const bridgeSpec of craft.seamBridges) {
        const bGeo = createSeamBridgeGeometry(bridgeSpec);
        updateSeamBridgeGeometry(
          bGeo,
          bridgeSpec,
          panelMeshDataMapRef.current,
          baseNormalsByPanel,
          manCenterZ,
          curStitchProg,
        );
        const bMat = new THREE.MeshStandardMaterial({
          color: bridgeSpec.colorHex,
          roughness: 0.9,
          metalness: 0.0,
          side: THREE.DoubleSide,
        });
        const bMesh = new THREE.Mesh(bGeo, bMat);
        bMesh.frustumCulled = false;
        bMesh.renderOrder = 4;
        group.add(bMesh);
        seamBridgeListRef.current.push({ mesh: bMesh, spec: bridgeSpec });
      }
    }

    const nextSummary =
      displayMode !== 'material'
        ? displayMode === 'strain'
          ? 'Strain Map'
          : 'Wireframe'
        : activeSurfaces.size > 0
          ? (() => {
              const names = [...activeSurfaces];
              void Promise.allSettled(pendingTextures);
              return names.length === 1 ? `PBR: ${names[0]}` : `PBR: ${names.length} maps`;
            })()
          : 'PBR: Scalar';
    setPbrSurfaceSummary((prev) => (prev === nextSummary ? prev : nextSummary));

    const cameraKey = `${projectKey}:${mannequin?.species ?? 'none'}:${mannequin?.preset ?? 'none'}:${mannequin?.defaultLegMode ?? 'off'}:${arrangementMode}:${hasBagStrap ? strapPosture : 'none'}`;
    if (lastCameraKeyRef.current !== cameraKey) {
      lastCameraKeyRef.current = cameraKey;
      applyCameraPreset('3/4');
    }

    return () => {
      cancelled = true;
    };
  }, [
    ir,
    projectKey,
    mannequin,
    supportFormsKey,
    closuresKey,
    arrangementMode,
    hasBagStrap,
    strapPosture,
    topologyKey,
    materialKey,
    showLandmarks,
    showStitches,
    techMode,
    displayMode,
    applyCameraPreset,
  ]);

  // Instant 0ms visual toggle between Half / Full / Hidden atelier arms & Trouser legs without interrupting cloth physics
  useEffect(() => {
    if (halfArmsGroupRef.current) halfArmsGroupRef.current.visible = armDisplayMode === 'half';
    if (fullArmsGroupRef.current) fullArmsGroupRef.current.visible = armDisplayMode === 'full';
  }, [armDisplayMode]);

  useEffect(() => {
    const isCouture = legDisplayMode !== 'off';
    if (torsoOnlyMeshRef.current && halfLegsGroupRef.current) {
      torsoOnlyMeshRef.current.visible = !isCouture;
    }
    if (halfLegsGroupRef.current) halfLegsGroupRef.current.visible = isCouture;
    if (centerStandGroupRef.current) centerStandGroupRef.current.visible = !isCouture;
    if (halfLegStandGroupRef.current) halfLegStandGroupRef.current.visible = isCouture;
    if (classicFinialGroupRef.current) classicFinialGroupRef.current.visible = !isCouture;
    if (coutureFinialGroupRef.current) coutureFinialGroupRef.current.visible = isCouture;
    if (classicRingsGroupRef.current && mannequin?.species !== 'canine' && mannequin?.legVisuals) {
      classicRingsGroupRef.current.visible = !isCouture;
    }
  }, [legDisplayMode, mannequin]);

  // Zero-allocation 60fps in-place GPU vertex, normal, crease, solid leather rim, 3D stitch & strain updater!
  useEffect(() => {
    const craft = craftDataRef.current;
    const baseNormalsByPanel = new Map<string, Float32Array>();

    for (const pm of panelMeshes) {
      panelMeshDataMapRef.current.set(pm.panelName, pm);
      const mesh = panelObjectMapRef.current.get(pm.panelName);
      if (!mesh) continue;
      const geo = mesh.geometry;
      const posAttr = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
      if (!posAttr || posAttr.array.length !== pm.positions.length) continue;

      const baseNormals = computeSmoothNormals(pm.positions, pm.indices);
      baseNormalsByPanel.set(pm.panelName, baseNormals);
      baseNormalsCacheRef.current.set(pm.panelName, baseNormals);

      const backEntry = leatherBackShellMapRef.current.get(pm.panelName);
      const rimEntry = leatherRimMapRef.current.get(pm.panelName);
      const posOut = posAttr.array as Float32Array;

      if (backEntry) {
        const halfT = backEntry.thicknessM * 0.5;
        for (let i = 0; i < pm.positions.length; i += 1) {
          posOut[i] = pm.positions[i] + baseNormals[i] * halfT;
        }
        const backPosAttr = backEntry.mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
        const backNormAttr = backEntry.mesh.geometry.getAttribute('normal') as THREE.BufferAttribute | undefined;
        if (backPosAttr && backPosAttr.array.length === pm.positions.length) {
          const backOut = backPosAttr.array as Float32Array;
          for (let i = 0; i < pm.positions.length; i += 1) {
            backOut[i] = pm.positions[i] - baseNormals[i] * halfT;
          }
          backPosAttr.needsUpdate = true;
          backEntry.mesh.geometry.computeBoundingSphere();
        }
        if (backNormAttr && backNormAttr.array.length === baseNormals.length) {
          (backNormAttr.array as Float32Array).set(baseNormals);
          backNormAttr.needsUpdate = true;
        }
      } else {
        posOut.set(pm.positions);
        if (craft && displayMode === 'material' && showStitches && physicsSnapshot) {
          weldClosedDartDisplayPositions(pm, posOut, physicsSnapshot.stitchProgress);
        }
      }
      posAttr.needsUpdate = true;

      if (rimEntry) {
        updateLeatherEdgeRimGeometry(rimEntry.mesh.geometry, rimEntry.spec, pm.positions, baseNormals);
      }

      const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
      if (normAttr && normAttr.array.length === pm.positions.length) {
        const displayNormals = new Float32Array(baseNormals);
        if (craft && displayMode === 'material') {
          applySeamCreaseNormals(pm.positions, displayNormals, craft.creasesByPanel.get(pm.panelName));
        }
        (normAttr.array as Float32Array).set(displayNormals);
        normAttr.needsUpdate = true;
      }

      if (displayMode === 'strain') {
        const colAttr = geo.getAttribute('color') as THREE.BufferAttribute | undefined;
        if (colAttr) {
          const colors = computeStrainVertexColors(
            pm.positions.length / 3,
            strainFields[pm.panelName],
          );
          (colAttr.array as Float32Array).set(colors);
          colAttr.needsUpdate = true;
        }
      }

      const slitLines = panelDartLinesRef.current.get(pm.panelName);
      if (slitLines && pm.dartSlits && pm.dartSlits.length > 0) {
        const slitAttr = slitLines.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
        if (slitAttr) {
          const arr = slitAttr.array as Float32Array;
          let ptr = 0;
          const writeChain = (apex: number, chain: number[]) => {
            const full = [apex, ...chain];
            for (let k = 0; k < full.length - 1; k += 1) {
              const a = full[k] * 3;
              const b = full[k + 1] * 3;
              if (ptr + 5 < arr.length && a + 2 < pm.positions.length && b + 2 < pm.positions.length) {
                arr[ptr++] = pm.positions[a];
                arr[ptr++] = pm.positions[a + 1];
                arr[ptr++] = pm.positions[a + 2];
                arr[ptr++] = pm.positions[b];
                arr[ptr++] = pm.positions[b + 1];
                arr[ptr++] = pm.positions[b + 2];
              }
            }
          };
          for (const slit of pm.dartSlits) {
            writeChain(slit.apexVertex, slit.leftLegVertices);
            writeChain(slit.apexVertex, slit.rightLegVertices);
          }
          slitAttr.needsUpdate = true;
        }
      }

      geo.computeBoundingSphere();
    }

    // Update all 3D barycentric stitches, closures & unified EOL ribbons in-place at 60fps!
    const routedMap = new Map<string, RoutedStrapVisualData>(
      (physicsSnapshot?.routedStraps ?? []).map((rs) => [rs.closureName, rs]),
    );
    const activeReplacedPanels = new Set<string>(
      displayMode === 'material' && showStitches
        ? (physicsSnapshot?.routedStraps ?? []).filter((rs) => rs.replacesPanelA).map((rs) => rs.panelA)
        : [],
    );
    for (const [pName, pMesh] of panelObjectMapRef.current.entries()) {
      pMesh.visible = !activeReplacedPanels.has(pName);
    }

    if (craft && displayMode === 'material' && showStitches) {
      const manCenterZ =
        mannequin && mannequin.species !== 'canine'
          ? (mannequin.colliderProxy.bounds.min.z + mannequin.colliderProxy.bounds.max.z) * 0.5
          : null;
      const liveStateMap = new Map(
        (physicsSnapshot?.closureStates ?? []).map((s) => [s.name, s]),
      );
      updateCraftInstancedMeshes(
        craft,
        stitchMeshRef.current,
        punchMeshRef.current,
        hardwareMeshRef.current,
        tackButtonMeshRef.current,
        grommetMeshRef.current,
        panelMeshDataMapRef.current,
        baseNormalsByPanel,
        manCenterZ,
        false,
        liveStateMap,
        activeReplacedPanels,
        physicsSnapshot?.routedStraps,
      );
      updateDRingAndZipperMeshes(
        craft,
        dRingMeshRef.current,
        zipperToothMeshRef.current,
        zipperSliderMeshRef.current,
        panelMeshDataMapRef.current,
        baseNormalsByPanel,
        false,
      );
      const stitchProg = physicsSnapshot?.stitchProgress ?? 0;
      for (const entry of seamBridgeListRef.current) {
        updateSeamBridgeGeometry(
          entry.mesh.geometry,
          entry.spec,
          panelMeshDataMapRef.current,
          baseNormalsByPanel,
          manCenterZ,
          stitchProg,
        );
      }
      if (closureMeshListRef.current.length > 0) {
        const engagedMap = new Map<string, boolean>(
          (physicsSnapshot?.closureStates ?? []).map((s) => [s.name, s.engaged]),
        );
        updateClosureVisualMeshes(
          closureMeshListRef.current,
          panelMeshDataMapRef.current,
          baseNormalsByPanel,
          engagedMap,
          liveStateMap,
          routedMap,
        );
        const liveRoutedList = physicsSnapshot?.routedStraps ?? [];
        const nextMaskSig =
          craft.closures
            .filter((c) => c.kind === 'tri_glide')
            .map((c) => {
              const st = liveStateMap.get(c.name);
              return `${c.name}:${st?.engaged ?? c.initiallyClosed}:${(st?.activeOffsetMm ?? c.activeOffsetMm ?? 0).toFixed(1)}`;
            })
            .join('|') + `::r${liveRoutedList.length}`;
        if (nextMaskSig !== closureMaskSigRef.current) {
          closureMaskSigRef.current = nextMaskSig;
          for (const pm of panelMeshes) {
            const mesh = panelObjectMapRef.current.get(pm.panelName);
            if (!mesh) continue;
            const masked = computeMaskedPanelIndicesForClosures(pm, craft.closures, liveStateMap, liveRoutedList);
            if (masked) {
              mesh.geometry.setIndex(new THREE.BufferAttribute(masked, 1));
            } else {
              mesh.geometry.setIndex(pm.indices);
            }
          }
        }
      }

      // Update 3D double-fold contrast bias binding ribbons smoothly at 60fps alongside cloth & Tri-Glide sliders
      if (biasBindingMapRef.current.size > 0) {
        for (const [panelName, bbEntry] of biasBindingMapRef.current.entries()) {
          if (activeReplacedPanels.has(panelName)) {
            bbEntry.mesh.visible = false;
            continue;
          }
          bbEntry.mesh.visible = true;
          const pm = panelMeshDataMapRef.current.get(panelName);
          const bNorm = baseNormalsByPanel.get(panelName);
          if (!pm || !bNorm) continue;
          updateBiasBindingGeometry(
            bbEntry.mesh.geometry,
            bbEntry.spec,
            pm.positions,
            bNorm,
            craft.closures,
            liveStateMap,
            physicsSnapshot?.routedStraps,
          );
        }
      }
    }

    // Update 6-DOF dynamic rigid payload meshes smoothly at 60fps!
    if (supportFormMeshMapRef.current.size > 0) {
      const poseByName = new Map(
        (physicsSnapshot?.supportFormPoses ?? []).map((p) => [p.name, p]),
      );
      for (const [formName, entry] of supportFormMeshMapRef.current.entries()) {
        const pose = poseByName.get(formName);
        if (pose) {
          entry.mesh.position.set(pose.position[0], pose.position[1], pose.position[2]);
          entry.mesh.quaternion.set(
            pose.quaternion[0],
            pose.quaternion[1],
            pose.quaternion[2],
            pose.quaternion[3],
          );
        } else {
          entry.mesh.position.set(entry.restCenter[0], entry.restCenter[1], entry.restCenter[2]);
          entry.mesh.quaternion.set(0, 0, 0, 1);
        }
      }
    }

    // Update all surface-anchored 3D ornaments smoothly at 60fps as cloth & leather deform!
    if (ornamentMeshMapRef.current.size > 0) {
      let outwardRef: EvaluateSurfaceFrameOptions['outwardRef'];
      if (mannequin) {
        if (mannequin.species === 'canine') {
          const midTorsoY =
            mannequin.landmarks.cf_bust?.position.y ??
            (mannequin.colliderProxy.bounds.min.y + mannequin.colliderProxy.bounds.max.y) * 0.55;
          const midTorsoZ =
            mannequin.landmarks.cf_bust && mannequin.landmarks.cb_waist
              ? (mannequin.landmarks.cf_bust.position.z + mannequin.landmarks.cb_waist.position.z) * 0.5
              : (mannequin.colliderProxy.bounds.min.z + mannequin.colliderProxy.bounds.max.z) * 0.5;
          outwardRef = { kind: 'radial-point', point: [0, midTorsoY, midTorsoZ] };
        } else {
          outwardRef = {
            kind: 'cylindrical-torso',
            centerZ:
              (mannequin.colliderProxy.bounds.min.z + mannequin.colliderProxy.bounds.max.z) * 0.5,
          };
        }
      } else if (arrangementMode === 'seam-graph-fold') {
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let cnt = 0;
        for (const pm of panelMeshes) {
          for (let i = 0; i < pm.positions.length; i += 3) {
            sx += pm.positions[i];
            sy += pm.positions[i + 1];
            sz += pm.positions[i + 2];
            cnt += 1;
          }
        }
        if (cnt > 0) {
          outwardRef = { kind: 'radial-point', point: [sx / cnt, sy / cnt, sz / cnt] };
        }
      }
      for (const entry of ornamentMeshMapRef.current.values()) {
        const pm = panelMeshDataMapRef.current.get(entry.placement.panel);
        const leatherBack = leatherBackShellMapRef.current.get(entry.placement.panel);
        const halfLeatherMm = leatherBack ? leatherBack.thicknessM * 500 : 0;
        updateOrnamentTransform(
          entry,
          pm,
          baseNormalsByPanel.get(entry.placement.panel) ??
            baseNormalsCacheRef.current.get(entry.placement.panel),
          outwardRef,
          halfLeatherMm,
        );
      }
    }
  }, [panelMeshes, strainFields, displayMode, showStitches, mannequin, physicsSnapshot, arrangementMode]);

  // Apply warm brass emissive highlight to hovered or selected 3D closure hardware!
  useEffect(() => {
    for (const entry of closureMeshListRef.current) {
      const isSelected = selectedClosureName === entry.spec.name;
      const isHovered = hoveredClosureName === entry.spec.name;
      // On `tri_glide`, `partB` is a sewn fabric belt-keeper loop (synced with `panelB`), so highlight only brass hardware!
      const meshes = (
        entry.spec.kind === 'tri_glide'
          ? [entry.partA, entry.tipClampMesh]
          : [entry.partA, entry.partB, entry.tipClampMesh]
      ).filter((m): m is THREE.Mesh => Boolean(m));
      for (const m of meshes) {
        const mat = m.material as THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial | undefined;
        if (mat && 'emissive' in mat && mat.emissive) {
          if (isSelected) {
            mat.emissive.setHex(0x8c5a12);
            mat.emissiveIntensity = 0.65;
          } else if (isHovered) {
            mat.emissive.setHex(0x633f0d);
            mat.emissiveIntensity = 0.42;
          } else {
            mat.emissive.setHex(0x000000);
            mat.emissiveIntensity = 0;
          }
        }
      }
    }
  }, [selectedClosureName, hoveredClosureName, physicsSnapshot]);

  // Rebuild lightweight 3D ornament meshes ONLY when placements, geometry, or topology change
  // (never resets camera or rebuilds the garment/mannequin scene!)
  useEffect(() => {
    const oGroup = ornamentGroupRef.current;
    if (!oGroup) return;

    while (oGroup.children.length > 0) {
      const child = oGroup.children.pop()!;
      oGroup.remove(child);
      child.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
        const mat = (obj as THREE.Mesh).material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
    }
    ornamentMeshMapRef.current.clear();

    if (ornaments.length === 0) return;

    let outwardRef: EvaluateSurfaceFrameOptions['outwardRef'];
    if (mannequin) {
      if (mannequin.species === 'canine') {
        const midTorsoY =
          mannequin.landmarks.cf_bust?.position.y ??
          (mannequin.colliderProxy.bounds.min.y + mannequin.colliderProxy.bounds.max.y) * 0.55;
        const midTorsoZ =
          mannequin.landmarks.cf_bust && mannequin.landmarks.cb_waist
            ? (mannequin.landmarks.cf_bust.position.z + mannequin.landmarks.cb_waist.position.z) * 0.5
            : (mannequin.colliderProxy.bounds.min.z + mannequin.colliderProxy.bounds.max.z) * 0.5;
        outwardRef = { kind: 'radial-point', point: [0, midTorsoY, midTorsoZ] };
      } else {
        outwardRef = {
          kind: 'cylindrical-torso',
          centerZ:
            (mannequin.colliderProxy.bounds.min.z + mannequin.colliderProxy.bounds.max.z) * 0.5,
        };
      }
    } else if (arrangementMode === 'seam-graph-fold') {
      let sx = 0;
      let sy = 0;
      let sz = 0;
      let cnt = 0;
      for (const pm of latestMeshesRef.current.panelMeshes) {
        for (let i = 0; i < pm.positions.length; i += 3) {
          sx += pm.positions[i];
          sy += pm.positions[i + 1];
          sz += pm.positions[i + 2];
          cnt += 1;
        }
      }
      if (cnt > 0) {
        outwardRef = { kind: 'radial-point', point: [sx / cnt, sy / cnt, sz / cnt] };
      }
    }

    for (const item of ornaments) {
      const pm = panelMeshDataMapRef.current.get(item.placement.panel);
      const entry = buildOrnamentMeshEntry(
        item.placement,
        item.geometry,
        pm,
        item.placement.id === selectedOrnamentId,
      );
      const leatherBack = leatherBackShellMapRef.current.get(item.placement.panel);
      const halfLeatherMm = leatherBack ? leatherBack.thicknessM * 500 : 0;
      let smoothNorms = baseNormalsCacheRef.current.get(item.placement.panel);
      if (!smoothNorms && pm) {
        smoothNorms = computeSmoothNormals(pm.positions, pm.indices);
        baseNormalsCacheRef.current.set(item.placement.panel, smoothNorms);
      }
      updateOrnamentTransform(entry, pm, smoothNorms, outwardRef, halfLeatherMm);
      oGroup.add(entry.group);
      ornamentMeshMapRef.current.set(item.placement.id, entry);
    }
  }, [ornaments, selectedOrnamentId, topologyKey, mannequin, arrangementMode]);

  // Lightweight 60fps imperative update for linked 3D surface reticle & hover/selection highlight
  useEffect(() => {
    const marker = linkedMarkerRef.current;
    if (marker) {
      if (hoveredSurface) {
        const [wx, wy, wz] = hoveredSurface.worldPos;
        const normal = new THREE.Vector3(
          hoveredSurface.worldNormal[0],
          hoveredSurface.worldNormal[1],
          hoveredSurface.worldNormal[2],
        );
        if (normal.lengthSq() < 1e-6) normal.set(0, 1, 0);
        else normal.normalize();

        // Offset slightly along camera-facing normal so reticle sits cleanly on surface
        const camera = cameraRef.current;
        if (camera) {
          const toCam = new THREE.Vector3()
            .subVectors(camera.position, new THREE.Vector3(wx, wy, wz))
            .normalize();
          if (normal.dot(toCam) < 0) normal.negate();
        }

        marker.group.position.set(
          wx + normal.x * 0.004,
          wy + normal.y * 0.004,
          wz + normal.z * 0.004,
        );
        marker.group.quaternion.setFromUnitVectors(UP_AXIS, normal);

        const colHex =
          displayMode === 'strain'
            ? strainColorHex(hoveredSurface.stretchMax, hoveredSurface.stretchMin)
            : '#38bdf8';
        marker.dotMat.color.set(colHex);
        marker.ringMat.color.set(colHex);
        marker.group.visible = true;
      } else {
        marker.group.visible = false;
      }
    }

    const activeHover = hoveredSurface?.panelName ?? hoveredPanel;
    for (const [panelName, mesh] of panelObjectMapRef.current.entries()) {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (!mat || !mat.emissive) continue;
      const isHovered = activeHover === panelName;
      const isSelected = selectedPanel === panelName;
      if (isHovered) {
        mat.emissive.setHex(0x38bdf8);
        mat.emissiveIntensity = displayMode === 'strain' ? 0.14 : 0.24;
      } else if (isSelected) {
        mat.emissive.setHex(0xd8a463);
        mat.emissiveIntensity = displayMode === 'strain' ? 0.14 : 0.2;
      } else {
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
      }
    }
    // Keep fabric `tri_glide` strap webbing, Box-X Anchor Tab & sewn Belt-Keeper Loop synced with parent panel highlights!
    for (const entry of closureMeshListRef.current) {
      const syncEmissive = (dst: THREE.Mesh | undefined, srcPanelName: string) => {
        if (!dst) return;
        const srcMesh = panelObjectMapRef.current.get(srcPanelName);
        const srcMat = srcMesh?.material as THREE.MeshStandardMaterial | undefined;
        const dstMat = dst.material as THREE.MeshStandardMaterial | undefined;
        if (srcMat?.emissive && dstMat?.emissive) {
          dstMat.emissive.copy(srcMat.emissive);
          dstMat.emissiveIntensity = srcMat.emissiveIntensity;
        }
      };
      syncEmissive(entry.webbingMesh, entry.spec.panelA);
      syncEmissive(entry.unifiedRibbonMesh, entry.spec.panelA);
      if (entry.spec.kind === 'tri_glide') {
        syncEmissive(entry.anchorTabMesh, entry.spec.panelB);
        syncEmissive(entry.partB, entry.spec.panelB);
      }
    }
  }, [hoveredSurface, hoveredPanel, selectedPanel, displayMode, panelMeshes]);

  const hoveredAppearance =
    hoveredSurface && ir?.panels[hoveredSurface.panelName]
      ? resolvePanelAppearance(ir, hoveredSurface.panelName)
      : null;

  return (
    <div className="viewport-pane viewport-3d-pane">
      {/* Solid docked top bar — never floats over the 3D canvas */}
      <div className="viewport-bar top">
        <div className="viewport-bar-group">
          <div className="bar-chip">
            <strong>3D</strong>
            {mannequin ? (() => {
              if (mannequin.species === 'canine') {
                const dogPresets = Object.entries(MANNEQUIN_PRESETS).filter(([id]) =>
                  id.startsWith('dog-'),
                );
                const isOverridden =
                  hasCustomBodyOverrides ||
                  (defaultMannequinPreset !== null && mannequin.preset !== defaultMannequinPreset);
                return (
                  <>
                    <span className="pane-chip-static">Shiba</span>
                    <span className="chip-sep" aria-hidden="true">|</span>
                    <select
                      className="pane-chip-select"
                      aria-label="Canine form size"
                      value={mannequin.preset}
                      onChange={(e) => onChangeMannequinPreset(e.target.value)}
                      title={`Canine studio form size (${mannequin.label})`}
                    >
                      {dogPresets.map(([id, p]) => (
                        <option key={id} value={id}>
                          {p.label.replace(/^(Canine|Shiba Inu) Form /, '')}
                        </option>
                      ))}
                    </select>
                    {isOverridden && (
                      <button
                        type="button"
                        className="chip-reset-btn"
                        onClick={() => onResetMannequinPreset()}
                        title={`Reset to default (${defaultMannequinPreset ?? mannequin.preset})`}
                      >
                        ↺
                      </button>
                    )}
                  </>
                );
              }
              const curGender: 'female' | 'male' = mannequin.preset.startsWith('male-')
                ? 'male'
                : 'female';
              const curSize = mannequin.preset.replace(/^(female|male)-/, '');
              const sizePresets = Object.entries(MANNEQUIN_PRESETS).filter(([id]) =>
                id.startsWith(`${curGender}-`),
              );
              const isOverridden =
                hasCustomBodyOverrides ||
                (defaultMannequinPreset !== null && mannequin.preset !== defaultMannequinPreset) ||
                armDisplayMode !== mannequin.defaultArmMode ||
                legDisplayMode !== mannequin.defaultLegMode;
              return (
                <>
                  <select
                    className="pane-chip-select"
                    aria-label="Mannequin body type"
                    value={curGender}
                    onChange={(e) => {
                      const nextGender = e.target.value as 'female' | 'male';
                      const candidate = `${nextGender}-${curSize}`;
                      const fallback = nextGender === 'male' ? 'male-s' : 'female-m';
                      onChangeMannequinPreset(
                        MANNEQUIN_PRESETS[candidate] ? candidate : fallback,
                      );
                    }}
                    title="Switch mannequin body type (Female / Male)"
                  >
                    <option value="female">Female</option>
                    <option value="male">Male</option>
                  </select>
                  <span className="chip-sep" aria-hidden="true">|</span>
                  <select
                    className="pane-chip-select"
                    aria-label="Mannequin size"
                    value={mannequin.preset}
                    onChange={(e) => onChangeMannequinPreset(e.target.value)}
                    title={`ASTM body form size (${mannequin.label})`}
                  >
                    {sizePresets.map(([id, p]) => (
                      <option key={id} value={id}>
                        {p.label.replace(/^ASTM (Female|Male) Size /, '')}
                      </option>
                    ))}
                  </select>
                  <span className="chip-sep" aria-hidden="true">|</span>
                  <select
                    className="pane-chip-select"
                    aria-label="Mannequin arm form"
                    value={armDisplayMode}
                    onChange={(e) => setArmDisplayMode(e.target.value as MannequinArmMode)}
                    title="Switch atelier arm display instantly without resetting cloth physics (No Arms / Half Arm / Full + Stockman Wood Hand)"
                  >
                    <option value="off">No Arms</option>
                    <option value="half">Half Arm</option>
                    <option value="full">Full + Hand</option>
                  </select>
                  <span className="chip-sep" aria-hidden="true">|</span>
                  <select
                    className="pane-chip-select"
                    aria-label="Mannequin leg form"
                    value={legDisplayMode === 'off' ? 'off' : 'half'}
                    onChange={(e) => setLegDisplayMode(e.target.value as MannequinLegMode)}
                    title="Switch between classic torso and bifurcated couture half-leg dress form without resetting cloth physics"
                  >
                    <option value="off">No Legs</option>
                    <option value="half">Couture Legs</option>
                  </select>
                  {isOverridden && (
                    <button
                      type="button"
                      className="chip-reset-btn"
                      onClick={() => {
                        onResetMannequinPreset();
                        setArmDisplayMode(mannequin.defaultArmMode);
                        setLegDisplayMode(mannequin.defaultLegMode);
                      }}
                      title={`Reset to pattern default (${defaultMannequinPreset ?? mannequin.preset} · ${mannequin.defaultArmMode === 'half' ? 'Half Arm' : 'No Arms'}${mannequin.defaultLegMode !== 'off' ? ' · Couture Legs' : ''})`}
                    >
                      ↺
                    </button>
                  )}
                </>
              );
            })() : (
              <span>{arrangementMode === 'seam-graph-fold' ? '3D Bag Fold' : 'Flat Sheet'}</span>
            )}
          </div>

          <div className="segmented-control" role="group" aria-label="3D display mode">
            <button
              className={displayMode === 'material' ? 'active' : ''}
              onClick={() => setDisplayMode('material')}
            >
              {techMode ? 'Material' : 'Drape'}
            </button>
            <button
              className={displayMode === 'strain' ? 'active' : ''}
              onClick={() => setDisplayMode('strain')}
            >
              {techMode ? 'Strain' : 'Fit Map'}
            </button>
            {techMode && (
              <button
                className={displayMode === 'mesh' ? 'active' : ''}
                onClick={() => setDisplayMode('mesh')}
              >
                Mesh
              </button>
            )}
          </div>

          {!mannequin && (
            <div className="segmented-control" role="group" aria-label="Bag arrangement mode">
              <button
                className={bagArrangement === '3d' ? 'active' : ''}
                onClick={() => onChangeBagArrangement('3d')}
                title="Automatic 3D folding from seam-adjacency topology"
              >
                3D Fold
              </button>
              <button
                className={bagArrangement === 'flat' ? 'active' : ''}
                onClick={() => onChangeBagArrangement('flat')}
                title="Flat 2D tabletop preview"
              >
                Flat
              </button>
            </div>
          )}
        </div>

        <div className="viewport-bar-group">
          {displayMode === 'material' && (
            <button
              className={showStitches ? 'primary' : ''}
              onClick={() => setShowStitches((v) => !v)}
              title="Toggle 3D physical stitches, seam crease shadows, and burnished leather edge rims"
            >
              {showStitches ? 'Stitches' : 'Stitches: Off'}
            </button>
          )}
          {techMode && mannequin && (
            <button onClick={() => setShowLandmarks((v) => !v)}>
              {showLandmarks ? 'Landmarks' : 'Landmarks: Off'}
            </button>
          )}
          {!mannequin && hasBagStrap && bagArrangement === '3d' && (
            <button
              className={strapPosture === 'hang' ? 'primary' : ''}
              onClick={() => onChangeStrapPosture(strapPosture === 'hang' ? 'rest' : 'hang')}
              title={
                strapPosture === 'hang'
                  ? 'Strap apex pinned on display hook — click to lay strap resting on table behind bag'
                  : 'Strap resting on table behind bag — click to hang bag from strap apex hook'
              }
            >
              Strap: {strapPosture === 'hang' ? 'Hang' : 'Rest'}
            </button>
          )}
          {!mannequin && hasAnySupportForms && (
            <button
              className={supportFormMode !== 'off' ? 'primary' : ''}
              onClick={() => {
                const next: SupportFormMode =
                  supportFormMode === 'dynamic'
                    ? 'static'
                    : supportFormMode === 'static'
                      ? 'off'
                      : 'dynamic';
                onChangeSupportFormMode(next);
              }}
              title="Cycle inner payload mode: Dynamic (gravity-coupled) → Static (shaping last) → Empty"
            >
              {techMode ? 'Payload' : 'Stuffing'}:{' '}
              {supportFormMode === 'dynamic'
                ? 'Dynamic'
                : supportFormMode === 'static'
                  ? 'Fixed'
                  : 'Empty'}
            </button>
          )}
          {hasClosures && (mannequin || bagArrangement === '3d') && (() => {
            const closureVals = Object.values(ir?.closures ?? {});
            const anyTriGlide = closureVals.some((c) => c.kind === 'tri_glide');
            const anyTackButton = closureVals.some((c) => c.kind === 'tack_button');
            const anyButton = closureVals.some((c) => c.kind === 'button');
            const anyMagnetic = closureVals.some((c) => c.kind === 'magnetic_snap');
            const label = anyTriGlide
              ? 'Tri-Glide'
              : anyTackButton
                ? 'Tack Button'
                : anyButton
                  ? 'Buttons'
                  : anyMagnetic
                    ? 'Snap'
                    : 'Tuck-Lock';
            return (
              <button
                className={closuresEngagedCount > 0 ? 'primary' : ''}
                onClick={onToggleClosures}
                title={
                  anyTriGlide
                    ? closuresEngagedCount > 0
                      ? 'Tri-glide strap adjusters fastened — click to unfasten (or drag Working Length in Details)'
                      : 'Tri-glide strap adjusters unfastened — click to fasten'
                    : anyTackButton
                      ? closuresEngagedCount > 0
                        ? 'Metal tack buttons fastened — click to unfasten (or adjust fit length in Details)'
                        : 'Metal tack buttons unfastened — click to fasten'
                      : anyButton
                        ? closuresEngagedCount > 0
                          ? 'Shirt buttons fastened — click to unbutton (or pull placket open in Live mode)'
                          : 'Shirt buttons unbuttoned — click to button up'
                        : anyMagnetic
                          ? closuresEngagedCount > 0
                            ? 'Magnetic snaps closed — click to open'
                            : 'Magnetic snaps open — click to close'
                          : closuresEngagedCount > 0
                            ? 'Mechanical tuck-locks latched — click to unlock'
                            : 'Mechanical tuck-locks unlocked — click to latch'
                }
              >
                {label}: {closuresEngagedCount > 0 ? 'Closed' : 'Open'}
                {techMode ? ` (${closuresEngagedCount}/${closuresTotalCount})` : ''}
              </button>
            );
          })()}
          {techMode && !mannequin && (
            <>
              <input
                ref={stlInputRef}
                type="file"
                accept=".stl"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onLoadStlFile(file);
                  e.target.value = '';
                }}
              />
              <button
                onClick={() => stlInputRef.current?.click()}
                title="Load an external .STL mesh as inner bag form / payload"
              >
                + STL
              </button>
            </>
          )}
          {techMode && seamAudit && seamAudit.totalSeams > 0 && arrangementMode !== 'flat-sheet' && (
            <span
              className="bar-chip"
              title={`Stage A pre-stitch residual across ${seamAudit.totalSeams} seams (max ${seamAudit.globalMaxGapMm.toFixed(1)}mm)`}
            >
              Seams: {seamAudit.globalMeanGapMm.toFixed(1)}mm
            </span>
          )}
          {techMode && collisionAudit && (
            <span
              className={`bar-chip ${collisionAudit.collisionFree ? 'status-pill ok' : 'status-pill err'}`}
              title={`Penetrating vertices: ${collisionAudit.totalPenetratingVertices}, intersecting triangles: ${collisionAudit.totalIntersectingTriangles}`}
            >
              {collisionAudit.collisionFree
                ? `Collision: 0 · +${collisionAudit.minClearanceMm.toFixed(1)}mm`
                : `Collision: ${collisionAudit.totalIntersectingTriangles} tris · ${collisionAudit.minClearanceMm.toFixed(1)}mm`}
            </span>
          )}
          {(onToggleMaximize || onCollapsePane) && (
            <div className="pane-win-controls" role="group" aria-label="3D pane window controls">
              {onToggleMaximize && (
                <button
                  type="button"
                  className="pane-win-btn"
                  onClick={onToggleMaximize}
                  title={isMaximized ? 'Restore split 3D + 2D view' : 'Expand 3D view'}
                  aria-label={isMaximized ? 'Restore 3D + 2D split view' : 'Expand 3D view'}
                >
                  {isMaximized ? '⤡' : '⤢'}
                </button>
              )}
              {onCollapsePane && !isMaximized && (
                <button
                  type="button"
                  className="pane-win-btn"
                  onClick={onCollapsePane}
                  title="Collapse 3D view (show 2D pattern only)"
                  aria-label="Collapse 3D view"
                >
                  –
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Pure unobstructed WebGL canvas area */}
      <div className="viewport-canvas-wrap">
        {pinOrnamentMode && (
          <div className="pin-ornament-banner" role="status" aria-live="polite">
            <span>
              Pinning <strong>{pinOrnamentLabel}</strong> — click any garment or bag surface
            </span>
            {onCancelPinOrnament && (
              <button type="button" onClick={onCancelPinOrnament}>
                Cancel
              </button>
            )}
          </div>
        )}

        {hoveredSurface && hoveredAppearance && (
          <div className="hover-surface-hud" role="status" aria-live="polite">
            <span
              className="swatch-dot"
              style={{ background: linearRgbToHex(hoveredAppearance.baseColorFactor) }}
            />
            <strong>
              {techMode
                ? hoveredSurface.panelName
                : hoveredSurface.panelName
                    .split('_')
                    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
                    .join(' ')}
            </strong>
            <span className="hud-sep">·</span>
            <span className="hud-mat">
              {techMode
                ? hoveredAppearance.material
                : hoveredAppearance.material
                    .split('_')
                    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
                    .join(' ')}
            </span>
            {(techMode || displayMode === 'strain') && (
              <>
                {techMode && (
                  <>
                    <span className="hud-sep">·</span>
                    <span className="hud-coord">
                      2D ({hoveredSurface.localXMm.toFixed(0)}, {hoveredSurface.localYMm.toFixed(0)}) mm
                    </span>
                  </>
                )}
                <span className="hud-sep">·</span>
                <span className="hud-strain">
                  <span
                    className="swatch-dot"
                    style={{
                      width: 8,
                      height: 8,
                      background: strainColorHex(hoveredSurface.stretchMax, hoveredSurface.stretchMin),
                    }}
                  />
                  {techMode
                    ? `σ₁ ${hoveredSurface.stretchMax.toFixed(2)}×`
                    : hoveredSurface.stretchMax > 1.25
                      ? 'Tight'
                      : hoveredSurface.stretchMax > 1.08
                        ? 'Snug'
                        : 'Balanced'}
                </span>
              </>
            )}
          </div>
        )}

        {proSolving && proProgress && (
          <div
            className="pro-solving-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="Settling Drape"
          >
            <div className="pro-solving-card">
              <div className="pro-solving-head">
                <span className="pro-solving-title">
                  <span className="pro-spinner" aria-hidden="true" />
                  <span>{techMode ? 'Solving Pro Equilibrium' : 'Settling Natural Drape'}</span>
                </span>
                <span className="pro-solving-pct">{proProgress.percent}%</span>
              </div>

              <div
                className="pro-progress-track"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={proProgress.percent}
              >
                <div
                  className="pro-progress-fill"
                  style={{ width: `${proProgress.percent}%` }}
                />
              </div>

              <div className="pro-solving-meta">
                <span>
                  {techMode
                    ? proProgress.phase
                    : proProgress.percent < 45
                      ? 'Closing seams & darts…'
                      : 'Relaxing folds naturally…'}
                </span>
                {techMode && (
                  <span className="mono-val">
                    Frame {proProgress.frame} / {proProgress.maxFrames}
                  </span>
                )}
              </div>

              {techMode && (
                <div className="pro-solving-stats">
                  <span>maxV {(proProgress.maxVelocityMs * 1000).toFixed(0)} mm/s</span>
                  <span>Seams {proProgress.seamMeanMm.toFixed(1)} mm</span>
                  <span>KE {proProgress.kineticEnergyJ} J</span>
                </div>
              )}

              <div className="pro-solving-actions">
                <span className="pro-solving-hint">
                  {techMode ? 'Interaction locked until equilibrium settles' : 'Settling…'}
                </span>
                <button className="danger" onClick={onCancelProSolve}>
                  ⏹ Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Compact hover badge when pointing at a clickable 3D closure buckle */}
        {!proSolving &&
          hoveredClosureName &&
          hoveredClosureName !== selectedClosureName &&
          ir?.closures?.[hoveredClosureName] &&
          (() => {
            const cl = ir.closures[hoveredClosureName];
            const st = physicsSnapshot?.closureStates?.find((s) => s.name === cl.name);
            const label = cl.name
              .split('_')
              .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
              .join(' ');
            const effLen =
              st?.effectiveLengthMm ??
              (cl.baseWorkingLengthMm !== undefined
                ? cl.baseWorkingLengthMm + (st?.activeOffsetMm ?? cl.activeOffsetMm ?? 0)
                : undefined);
            return (
              <div
                style={{
                  position: 'absolute',
                  bottom: 12,
                  left: '50%',
                  transform: 'translateX(-50%)',
                  zIndex: 24,
                  pointerEvents: 'none',
                  background: 'var(--surface)',
                  border: '1px solid var(--border)',
                  borderRadius: 8,
                  padding: '5px 11px',
                  fontSize: 11.5,
                  color: 'var(--text)',
                  boxShadow: '0 8px 20px rgba(0,0,0,0.45)',
                  whiteSpace: 'nowrap',
                  maxWidth: 'calc(100% - 16px)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <strong style={{ color: 'var(--accent)' }}>{label}</strong>
                {effLen !== undefined && (
                  <span style={{ fontFamily: 'var(--mono)', color: 'var(--muted)' }}>
                    {effLen.toFixed(0)}mm
                  </span>
                )}
                <span style={{ color: 'var(--muted)' }}>· Click to adjust</span>
              </div>
            );
          })()}

        {/* Direct-Manipulation Floating 3D Buckle Quick-Adjust Bar (solid opaque, zero clutter) */}
        {!proSolving &&
          selectedClosureName &&
          ir?.closures?.[selectedClosureName] &&
          (() => {
            const cl = ir.closures[selectedClosureName];
            const live = physicsSnapshot?.closureStates?.find((s) => s.name === cl.name);
            const engaged = live?.engaged ?? cl.initiallyClosed;
            const range = cl.adjustRangeMm ?? 0;
            const halfRange = range * 0.5;
            const curOff = live?.activeOffsetMm ?? cl.activeOffsetMm ?? 0;
            const baseLen = live?.baseWorkingLengthMm ?? cl.baseWorkingLengthMm;
            const cutLen = live?.cutLengthMm ?? cl.cutLengthMm;
            const effLen = baseLen !== undefined ? baseLen + curOff : undefined;
            const tailLen =
              cutLen !== undefined && effLen !== undefined
                ? Math.max(0, cutLen - effLen)
                : undefined;
            const label = cl.name
              .split('_')
              .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
              .join(' ');
            const hasUnsaved = Math.abs(curOff - (cl.activeOffsetMm ?? 0)) > 0.35;
            return (
              <div
                role="dialog"
                aria-label={`${label} quick adjuster`}
                onPointerDown={(e) => e.stopPropagation()}
                style={{
                  position: 'absolute',
                  bottom: 12,
                  left: '50%',
                  transform: 'translateX(-50%)',
                  zIndex: 25,
                  background: 'var(--surface)',
                  border: '1px solid var(--accent)',
                  borderRadius: 10,
                  padding: '8px 12px',
                  boxShadow: '0 12px 30px rgba(0,0,0,0.58)',
                  width: 'min(430px, calc(100% - 16px))',
                  minWidth: 0,
                  boxSizing: 'border-box',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 7,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '6px 10px',
                    fontSize: 12,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '3px 8px', minWidth: 0 }}>
                    <strong style={{ color: 'var(--accent)', whiteSpace: 'nowrap' }}>{label}</strong>
                    <span style={{ fontFamily: 'var(--mono)', fontSize: 11, color: 'var(--muted)', whiteSpace: 'nowrap' }}>
                      {effLen !== undefined ? `${effLen.toFixed(0)}mm` : `${curOff >= 0 ? '+' : ''}${curOff.toFixed(1)}mm`}
                      {tailLen !== undefined ? ` · Tail ${tailLen.toFixed(0)}mm` : ''}
                      {live && engaged ? ` · ${live.tensionN.toFixed(1)}N` : ''}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    {onToggleClosureEngaged && (
                      <button
                        type="button"
                        className={engaged ? '' : 'primary'}
                        style={{ padding: '2px 8px', fontSize: 11 }}
                        onClick={() => onToggleClosureEngaged(cl.name, !engaged)}
                      >
                        {engaged ? 'Release' : 'Fasten'}
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label="Close buckle adjuster"
                      style={{ padding: '2px 7px', fontSize: 11 }}
                      onClick={() => onSelectClosure?.(null)}
                    >
                      ✕
                    </button>
                  </div>
                </div>

                {range > 1e-3 && onAdjustClosure && (
                  <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                    <div className="segmented-control" style={{ flexShrink: 0 }}>
                      {[
                        { label: 'Tight', off: -halfRange },
                        { label: 'Std', off: 0 },
                        { label: 'Loose', off: halfRange },
                      ].map((p) => (
                        <button
                          key={p.label}
                          type="button"
                          className={Math.abs(curOff - p.off) < 1.2 ? 'active' : ''}
                          style={{ padding: '2px 7px', fontSize: 11 }}
                          onClick={() => onAdjustClosure(cl.name, p.off, undefined, true)}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                    <div className="control-stack" style={{ flex: '1 1 110px', minWidth: 96 }}>
                      <input
                        type="range"
                        aria-label={`${label} working length`}
                        min={-halfRange}
                        max={halfRange}
                        step={0.5}
                        value={curOff}
                        onChange={(e) =>
                          onAdjustClosure(cl.name, Number(e.target.value), undefined, false)
                        }
                        onPointerUp={(e) =>
                          onAdjustClosure(
                            cl.name,
                            Number((e.currentTarget as HTMLInputElement).value),
                            undefined,
                            true,
                          )
                        }
                        onKeyUp={(e) =>
                          onAdjustClosure(
                            cl.name,
                            Number((e.currentTarget as HTMLInputElement).value),
                            undefined,
                            true,
                          )
                        }
                        style={{ width: '100%', minWidth: 0 }}
                      />
                    </div>
                    {hasUnsaved && onSaveClosureAdjustments && (
                      <button
                        type="button"
                        className="primary"
                        style={{ padding: '3px 8px', fontSize: 11, flexShrink: 0 }}
                        onClick={onSaveClosureAdjustments}
                      >
                        Save 2D
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

        <div ref={containerRef} style={{ width: '100%', height: '100%' }} />
      </div>

      {/* Dedicated solid sub-bar for Fit Tension Map OR Mesh inspector — NEVER overlaps bottom toolbar */}
      {displayMode === 'strain' && strainAudit && (
        <div className="viewport-subbar" role="region" aria-label="Fit tension legend">
          <div className="subbar-strain-wrap">
            <strong className="subbar-title">
              {techMode ? 'Strain (σ₁/σ₂)' : 'Fit Tension'}
            </strong>
            <div className="subbar-strain-scale">
              <div className="strain-bar" />
              <div className="strain-ticks">
                {techMode ? (
                  <>
                    <span>0.75×</span>
                    <span>1.00× iso</span>
                    <span>1.30×</span>
                    <span>1.70×</span>
                    <span>2.30×+</span>
                  </>
                ) : (
                  <>
                    <span>Loose</span>
                    <span>Balanced</span>
                    <span>Snug</span>
                    <span>Tight</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="subbar-metrics">
            {fitAudit && fitAudit.measurements.length > 0 && (
              <div className="subbar-ease-list">
                {fitAudit.measurements.map((m) => (
                  <span
                    key={m.zone}
                    className={`status-pill ${m.status === 'negative-ease-tight' ? 'err' : 'ok'}`}
                    title={`${m.zone}: garment ${m.garmentNetMm.toFixed(0)}mm vs body ${m.mannequinMm.toFixed(0)}mm`}
                  >
                    {m.zone.charAt(0).toUpperCase() + m.zone.slice(1)}{' '}
                    {m.easeMm >= 0 ? '+' : ''}
                    {(m.easeMm / 10).toFixed(1)} cm
                  </span>
                ))}
              </div>
            )}
            {techMode && (
              <span className="mono-val" style={{ color: 'var(--muted)' }}>
                max {strainAudit.globalMaxStretch.toFixed(2)}× · mean{' '}
                {strainAudit.globalMeanStretch.toFixed(2)}× · &gt;15%:{' '}
                {Math.round(strainAudit.globalFractionOver15Pct * 100)}%
              </span>
            )}
          </div>
        </div>
      )}

      {displayMode === 'mesh' && (
        <div className="viewport-subbar" role="region" aria-label="Cloth mesh density controls">
          <div className="viewport-bar-group">
            <strong className="subbar-title">
              {techMode
                ? meshQuality
                  ? 'CDT 2D Mesher'
                  : 'Scanline Fallback'
                : 'Cloth Mesh'}
            </strong>
            <span className="mono-val" style={{ color: 'var(--muted)' }}>
              {techMode
                ? meshQuality
                  ? `${meshQuality.totalTriangles} tris · min ${meshQuality.globalMinAngleDeg.toFixed(1)}° · ${meshQuality.totalDartSlits} darts`
                  : `${panelMeshes.reduce((s, m) => s + m.indices.length / 3, 0)} tris · plugin-mesher off`
                : `${meshQuality?.totalTriangles ?? panelMeshes.reduce((s, m) => s + m.indices.length / 3, 0)} faces`}
            </span>
          </div>
          {mesherConfig && (
            <div className="mesher-hud-controls">
              {techMode ? (
                <>
                  <label>
                    Spacing{' '}
                    <span className="mono-val">
                      {meshQuality?.targetSpacingMm ?? mesherConfig.targetSpacingMm}mm
                    </span>
                  </label>
                  <input
                    type="range"
                    min={10}
                    max={38}
                    step={2}
                    aria-label="CDT mesh target spacing"
                    value={meshQuality?.targetSpacingMm ?? mesherConfig.targetSpacingMm}
                    onChange={(e) =>
                      onUpdateMesherConfig({ targetSpacingMm: Number(e.target.value) })
                    }
                  />
                  <button
                    className={mesherConfig.cutDarts ? 'active-chip' : ''}
                    onClick={() => onUpdateMesherConfig({ cutDarts: !mesherConfig.cutDarts })}
                    title="Physically cut open dart V-slits in the 2D CDT mesh"
                  >
                    Dart Slits: {mesherConfig.cutDarts ? 'ON' : 'OFF'}
                  </button>
                </>
              ) : (
                <>
                  <div className="segmented-control" role="group" aria-label="Cloth mesh density">
                    {[
                      { label: 'Draft (28mm)', mm: 28 },
                      { label: 'Standard (22mm)', mm: 22 },
                      { label: 'Fine (14mm)', mm: 14 },
                      { label: 'Ultra (10mm)', mm: 10 },
                    ].map((preset) => {
                      const curMm = meshQuality?.targetSpacingMm ?? mesherConfig.targetSpacingMm;
                      const active =
                        (preset.mm === 28 && curMm >= 25) ||
                        (preset.mm === 22 && curMm >= 18 && curMm < 25) ||
                        (preset.mm === 14 && curMm >= 12 && curMm < 18) ||
                        (preset.mm === 10 && curMm < 12);
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          className={active ? 'active' : ''}
                          onClick={() => onUpdateMesherConfig({ targetSpacingMm: preset.mm })}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => setDisplayMode('material')}
                    title="Return to shaded fabric drape view"
                  >
                    Done
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Solid docked bottom bar — camera presets on left, drape transport on right */}
      <div className="viewport-bar bottom">
        <div className="viewport-bar-group">
          <div className="segmented-control" role="group" aria-label="Camera views">
            <button onClick={() => applyCameraPreset('3/4')}>3/4</button>
            <button onClick={() => applyCameraPreset('front')}>Front</button>
            <button onClick={() => applyCameraPreset('side')}>Side</button>
            <button onClick={() => applyCameraPreset('back')}>Back</button>
            {techMode && <button onClick={() => applyCameraPreset('top')}>Top</button>}
          </div>
          {techMode && displayMode === 'material' && (
            <span className="bar-chip bar-chip-muted" title="Active 3D material surface status">
              {pbrSurfaceSummary}
            </span>
          )}
        </div>

        <div className="physics-transport" role="group" aria-label="Drape simulation controls">
          <div className="segmented-control" role="group" aria-label="Simulation mode">
            <button
              className={solverMode === 'interactive' ? 'active' : ''}
              onClick={() => onChangeSolverMode('interactive')}
              title="Real-time interactive drape with direct hand-pulling"
            >
              {techMode ? 'Interactive' : 'Live'}
            </button>
            <button
              className={solverMode === 'pro' ? 'active' : ''}
              onClick={() => onChangeSolverMode('pro')}
              title="High-precision natural equilibrium drape"
            >
              {techMode ? 'Pro' : 'Settle'}
            </button>
          </div>
          {mesherConfig && (() => {
            const curMm = meshQuality?.targetSpacingMm ?? mesherConfig.targetSpacingMm;
            const curBucket =
              curMm === 28
                ? '28'
                : curMm === 22
                  ? '22'
                  : curMm === 14
                    ? '14'
                    : curMm === 10
                      ? '10'
                      : String(curMm);
            return (
              <div
                className="bar-chip"
                style={{ gap: 4, padding: '2px 5px 2px 7px' }}
                title="Adjust cloth mesh slicing density (Draft 28mm · Std 22mm · Fine 14mm · Ultra 10mm) or preview triangle mesh"
              >
                <select
                  className="pane-chip-select"
                  aria-label="Simulation mesh detail"
                  value={curBucket}
                  onChange={(e) =>
                    onUpdateMesherConfig({ targetSpacingMm: Number(e.target.value) })
                  }
                >
                  <option value="28">Mesh: Draft</option>
                  <option value="22">Mesh: Std</option>
                  <option value="14">Mesh: Fine</option>
                  <option value="10">Mesh: Ultra</option>
                  {curBucket !== '28' &&
                    curBucket !== '22' &&
                    curBucket !== '14' &&
                    curBucket !== '10' && <option value={curBucket}>Mesh: {curMm}mm</option>}
                </select>
                <button
                  type="button"
                  aria-label="Toggle mesh wireframe"
                  aria-pressed={displayMode === 'mesh'}
                  className={displayMode === 'mesh' ? 'active-chip' : ''}
                  style={{
                    padding: '1px 5px',
                    fontSize: 11,
                    lineHeight: 1.2,
                    border: 'none',
                    background: displayMode === 'mesh' ? 'var(--accent-dim)' : 'transparent',
                    color: displayMode === 'mesh' ? 'var(--accent)' : 'var(--muted)',
                    borderRadius: 4,
                  }}
                  onClick={() =>
                    setDisplayMode((prev) => (prev === 'mesh' ? 'material' : 'mesh'))
                  }
                  title={
                    displayMode === 'mesh'
                      ? 'Hide triangle mesh overlay'
                      : 'Show triangle mesh slicing overlay'
                  }
                >
                  ▦
                </button>
              </div>
            );
          })()}
          <button
            className={simRunning ? 'sim-running' : 'primary'}
            onClick={onToggleSimRunning}
            title={
              solverMode === 'pro'
                ? 'Settle garment or bag into full equilibrium'
                : 'Start or pause live drape physics'
            }
          >
            {solverMode === 'pro'
              ? proSolving
                ? techMode
                  ? '⏹ Stop Pro'
                  : '⏹ Stop'
                : techMode
                  ? '▶ Solve Pro'
                  : '▶ Settle'
              : simRunning
                ? '⏸ Pause'
                : physicsActive
                  ? '▶ Resume'
                  : techMode
                    ? '▶ Simulate'
                    : '▶ Drape'}
          </button>
          {physicsActive && (
            <>
              {solverMode === 'interactive' && (
                <button
                  className={grabMode ? 'grab-active' : ''}
                  onClick={onToggleGrabMode}
                  title="Drag directly on the 3D cloth or leather to pull and adjust"
                >
                  {grabMode
                    ? techMode
                      ? '✋ Grab: ON'
                      : '✋ Pull: ON'
                    : techMode
                      ? '✋ Grab'
                      : '✋ Pull'}
                </button>
              )}
              <button onClick={onResetSim} title="Reset drape">
                ↺ Reset
              </button>
            </>
          )}
          {techMode && (
            <span
              className={`bar-chip ${physicsActive ? 'status-pill ok' : 'todo-badge'}`}
              title={
                physicsSnapshot
                  ? `${physicsSnapshot.mode === 'pro' ? 'Pro' : 'Interactive'} AVBD · Tick ${physicsSnapshot.tick} · maxV ${physicsSnapshot.maxVelocityMs.toFixed(3)}m/s · KE ${physicsSnapshot.kineticEnergyJ}J · Dart gap ${physicsSnapshot.dartGapSummary.meanGapMm.toFixed(2)}mm`
                  : 'Stage A static preview — click Simulate or Solve Pro to run AVBD thin-shell physics'
              }
            >
              {physicsSnapshot
                ? physicsSnapshot.externalBackend
                  ? `Pro Bridge (${physicsSnapshot.externalBackend}) · ${physicsSnapshot.tick}f`
                  : physicsSnapshot.mode === 'pro'
                    ? physicsSnapshot.converged
                      ? `Pro${physicsSnapshot.solverId.endsWith(':worker') ? ' · Worker' : ''} · Converged · ${physicsSnapshot.tick}f`
                      : `Pro${physicsSnapshot.solverId.endsWith(':worker') ? ' · Worker' : ''} · ${physicsSnapshot.tick}f · ${(physicsSnapshot.maxVelocityMs * 1000).toFixed(0)}mm/s`
                    : `AVBD · ${Math.round(physicsSnapshot.stitchProgress * 100)}% · ${physicsSnapshot.stepComputeMs.toFixed(1)}ms`
                : 'Pre-Wrap'}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
