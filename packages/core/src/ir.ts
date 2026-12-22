import type { Bounds2D, Point2D, Point3D } from './geometry.ts';
import type { Quantity } from './units.ts';

export type ResolvedPropertyValue = string | number | boolean | Quantity;

export interface ParsedBlock {
  type: string;
  name: string;
  properties: Record<string, ResolvedPropertyValue>;
}

export interface SurfaceDescriptor {
  schemaVersion: number;
  ref: string;
  surfaceVersion: string;
  mode: 'scalar-only' | 'pbr-texture-set';
  label: string;
  physicalTileMm: { width: number; height: number } | null;
  textureScaleMm: number | null;
  normalStrength: number;
  albedoReferenceFactor: [number, number, number];
  assetContentId: string;
  assetContentHash: string;
  assetContentHashAlgorithm: string;
  source: { url: string; author: string; license: string } | null;
  maps: Record<string, Record<string, unknown>>;
}

export interface MaterialProfileDefinition {
  schemaVersion: number;
  profileRef: string;
  profileVersion: string;
  family: string;
  feel: string;
  label: string;
  calibrated: boolean;
  evidenceStatus: string;
  evidence: { basis: string; note: string };
  appearance: {
    shadingModel: string;
    baseColorFactor: [number, number, number, number];
    metallicFactor: number;
    roughnessFactor: number;
    clearcoat?: {
      clearcoatFactor: number;
      clearcoatRoughnessFactor: number;
    };
    surface?: SurfaceDescriptor;
  };
  mechanics: {
    representation: string;
    thicknessM: number;
    arealDensityKgM2: number | null;
    workingStrainX: number;
    workingStrainY: number;
    frictionCoefficient: number;
    damping: number;
    complianceScale: {
      stretch: number;
      shear: number;
      bend: number;
    };
  };
  fabrication: {
    grainAngleRad: number;
    allowedQuarterTurn: boolean;
  };
}

export interface ResolvedMaterial {
  name: string;
  family: string;
  profileRef: string;
  profileVersion: string;
  profileSource: 'library-profile' | 'legacy-inline-fallback';
  snapshotHash: string;
  contentHash: string;
  provenanceHash: string;
  hashAlgorithm: string;
  overridePaths: string[];
  evidence: { basis: string; note: string };
  appearance: MaterialProfileDefinition['appearance'];
  mechanics: MaterialProfileDefinition['mechanics'];
  fabrication: MaterialProfileDefinition['fabrication'];
  thickness: number; // mm
  arealDensity: number | null; // kg/m^2
  workingStrainX: number;
  workingStrainY: number;
  shear: number;
  bend: number;
  friction: number;
  temper: string;
}

export interface CompiledPart {
  name: string;
  label: string;
  role: string;
  implicit: boolean;
  panelNames: string[];
  materialNames: string[];
  layers: string[];
  cutAreaMm2: number;
}

export interface CompiledThread {
  name: string;
  diameter: number;
  tailEach: number;
}

export interface PanelBodyPlacement {
  mannequin?: string;
  zone: string; // e.g. 'front_torso' | 'back_torso' | 'front_skirt' | 'back_skirt' | 'left_sleeve' | 'right_sleeve'
  anchorLandmark?: string;
  offsetMm: number;
  wrapAngleDeg?: number;
  side?: 'center' | 'left' | 'right';
  /** Multi-layer garment stacking index (0 = base/inner layer, 1 = outer vest/jacket, 2 = overcoat). */
  layerOrder?: number;
}

export type PanelAttachmentSide = 'outer' | 'inner';
export type PanelAttachmentMode = 'drape' | 'bonded';

/**
 * First-class Surface-Mounted Patch / Patch-Pocket declaration (`attach_to = <host_panel>`).
 * Eliminates manual 3D guessing and co-planar clipping across both apparel & leathercraft by:
 * 1. Projecting every 2D patch vertex barycentrically onto the host panel's 3D surface (+normal clearance).
 * 2. Auto-synthesizing exact 2D stitch guide paths on the host panel + normal-offset `lap` seams.
 * 3. Enforcing a one-sided directional anti-clipping barrier (or surface lock in `bonded` mode) in AVBD.
 */
export interface PanelSurfaceAttachment {
  /** Target host panel name (e.g., 'front_left', 'front_bodice', 'front'). */
  hostPanel: string;
  /** Center X (mm) in the host panel's 2D local coordinate frame (relative to `host.x`). */
  xMm: number;
  /** Center Y (mm) in the host panel's 2D local coordinate frame (relative to `host.y`). */
  yMm: number;
  /** Which face of the host panel receives the patch (`outer` = exterior patch pocket, `inner` = interior pocket). */
  side: PanelAttachmentSide;
  /** Physics coupling: `drape` (open mouth moves freely with one-sided barrier) or `bonded` (barycentrically locked). */
  mode: PanelAttachmentMode;
  /** Mid-surface separation clearance (mm) along the host normal (prevents co-planar Z-fighting & clipping). */
  clearanceMm: number;
  /** Optional CCW rotation (degrees) in the host panel's 2D frame (default 0). */
  rotationDeg?: number;
  /** Named edges of this patch panel stitched onto the host surface as `lap` seams. */
  edges: string[];
  /** Auto-synthesized host guide path names corresponding 1:1 with `edges`. */
  hostPathNames?: string[];
  /** Optional authored stitch thread override for auto-synthesized `lap` seams. */
  thread?: string;
  /** Optional authored stitch pitch (mm) for auto-synthesized `lap` seams. */
  pitchMm?: number;
}

export type PanelReinforcementKind = 'none' | 'bontex' | 'salpa' | 'texon' | 'eva';

export interface CompiledPanelReinforcement {
  kind: Exclude<PanelReinforcementKind, 'none'>;
  label: string;
  thicknessMm: number;
  arealDensityKgM2: number;
  bendMultiplier: number;
  /** Intrinsic Kirchhoff-Love plate bending rigidity D_stiffener (N·m) added in parallel to the leather shell. */
  addedBendModulusNm: number;
}

export type EdgeFinishKind =
  | 'none'
  | 'raw'
  | 'rolled_hem'
  | 'turned_hem'
  | 'bias_bound'
  | 'overlock_hem';

export interface CompiledEdgeFinish {
  kind: Exclude<EdgeFinishKind, 'none' | 'raw'>;
  label: string;
  /** Distance inward (mm) from the net sew edge where the finished hem / binding stitch sits. */
  insetMm: number;
  /** Turn-up / binding fold width (mm) used for drafting marks & 3D fold crease. */
  widthMm: number;
  /** Stitch pitch (mm) along finished open edges. */
  pitchMm: number;
  /** Optional contrast color hex (e.g. `#C9AE84`) for double-fold contrast bias binding tape. */
  color?: string;
}

export interface CompiledPanel {
  name: string;
  shape: string;
  material: string;
  part: string;
  layer: string;
  x: number;
  y: number;
  width: number;
  height: number;
  radius?: number;
  topRadius?: number;
  bottomRadius?: number;
  topWidth?: number;
  seamAllowanceMm?: number;
  /** Authoritative outer cut contour in panel-space / sheet mm. */
  outline: Point2D[];
  /** Optional inner stitch/sew contour (for apparel panels with seam allowance). */
  sewOutline?: Point2D[];
  /** Named edge subsets in panel-local/sheet mm for semantic path referencing. */
  namedEdges?: Record<string, Point2D[]>;
  area: number;
  bodyPlacement?: PanelBodyPlacement;
  /** Optional first-class surface-mounted patch / patch-pocket attachment onto a host panel (`attach_to`). */
  surfaceAttachment?: PanelSurfaceAttachment;
  /** Optional authored leathercraft stiffener laminated onto this panel (strict single source of truth). */
  reinforcement?: CompiledPanelReinforcement;
  /** Optional authored open-edge finishing craft (rolled hem, turned hem, bias binding, overlock). */
  edgeFinish?: CompiledEdgeFinish;
  /** Optional authored structured leather gusset fold craft (e.g. inward V-pleat accordion gusset). */
  gussetFold?: {
    kind: 'accordion';
    pleatDepthMm: number;
  };
  metadata?: Record<string, unknown>;
}

export interface CompiledPath {
  name: string;
  kind: string;
  panel: string;
  fabrication: 'mark' | 'none';
  points: Point2D[];
  inset?: number;
  edge?: string;
  metadata?: Record<string, unknown>;
}

export interface ThreadEstimate {
  count: number;
  length: number;
  components: Record<string, number>;
  method: string;
}

export interface CompiledSeam {
  name: string;
  type: string;
  craftDomain: string;
  construction: string;
  pathA: string;
  pathB: string;
  thread?: string;
  assembledThickness: number;
  plan: Record<string, unknown>;
  threadEstimate: ThreadEstimate;
  withinTolerance: boolean;
  constructionIntent?: Record<string, unknown>;
  assembly?: string;
  overlay?: string;
  cableSchedule?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface CompiledAnchor {
  name: string;
  panel: string;
  x: number;
  y: number;
  point: Point2D;
}

export type HardwareKind =
  | 'rivet'
  | 'tack_button'
  | 'buttonhole'
  | 'stud'
  | 'snap'
  | 'grommet'
  | 'bartack'
  | 'd_ring';

export interface CompiledHardware {
  name: string;
  kind: HardwareKind;
  panel: string;
  /** Panel-local coordinates in mm (relative to panel.x, panel.y). */
  localX: number;
  localY: number;
  /** Authored 2D sheet coordinates in mm (panel.x + localX, panel.y + localY). */
  point: Point2D;
  /** Outer cap/washer diameter in mm (or stitch width for bartack). */
  diameterMm: number;
  /** Punch/drill hole diameter in mm for 2D fabrication (0 for bartack). */
  holeDiameterMm: number;
  /** Bar-tack span length in mm (only used when kind === 'bartack'). */
  lengthMm: number;
  /** Orientation angle in radians in the 2D pattern plane. */
  angleRad: number;
  /** Named finish (antique_copper, antique_brass, nickel, gunmetal, gold) or #RRGGBB. */
  finish: string;
  /** Resolved sRGB hex color string (e.g. '#D9864E'). */
  colorHex: string;
  /** Whether hardware renders on both panel faces (e.g. double-cap leather rivet). */
  bothFaces: boolean;
  /** Optional parametric placement anchor metadata when placed along a path or edge. */
  placement?: {
    path?: string;
    edge?: string;
    fraction?: number;
    distanceMm?: number;
    insetMm?: number;
  };
}

export type ClosureKind =
  | 'magnetic_snap'
  | 'tuck_lock'
  | 'turn_lock'
  | 'button'
  | 'tack_button'
  | 'tri_glide';

export interface CompiledClosure {
  name: string;
  kind: ClosureKind;
  /** Upper / flap-side panel carrying the clasp bezel (turn_lock) or socket (magnetic_snap). */
  panelA: string;
  localXA: number;
  localYA: number;
  pointA: Point2D;
  /** Lower / body-side panel carrying the turn-post (turn_lock) or magnetic stud (magnetic_snap). */
  panelB: string;
  localXB: number;
  localYB: number;
  pointB: Point2D;
  /** Outer hardware diameter/width in mm (e.g. 14mm magnetic snap, 18mm turn-lock bezel). */
  diameterMm: number;
  /** Center punch/keyhole width in mm for 2D fabrication. */
  holeDiameterMm: number;
  /** Prong/rivet mounting spacing in mm for 2D fabrication slots. */
  prongSpacingMm: number;
  /** Separation force threshold in Newtons to pop open during Interactive dragging. */
  holdingForceN: number;
  /** Auto-snap capture distance in mm when brought back close during Interactive dragging. */
  captureRadiusMm: number;
  /** Inter-panel hardware stack thickness in mm when closed. */
  stackThicknessMm: number;
  /** Orientation angle in radians in the 2D pattern plane. */
  angleRad: number;
  /** Named finish (antique_brass, antique_copper, nickel, gunmetal, gold) or #RRGGBB. */
  finish: string;
  /** Resolved sRGB hex color string. */
  colorHex: string;
  /** Whether the closure starts engaged/closed. */
  initiallyClosed: boolean;
  /** Optional live-adjustable strap/buttonhole travel range in mm (e.g. 24mm => ±12mm). */
  adjustRangeMm?: number;
  /** Optional number of discrete buttonhole slots marked across `adjustRangeMm` (e.g. 3 for Tight/Std/Loose). */
  slots?: number;
  /** Direction angle (radians in 2D panel coords) along which positive offset lengthens/loosens the closure on panelA. */
  adjustAxisAngleRad?: number;
  /** Initial adjustment offset in mm along `adjustAxisAngleRad` (-range/2 = tighter, +range/2 = looser). */
  activeOffsetMm?: number;
  /** Cross-strap hardware width in mm (e.g. 46mm rectangular tri-glide frame width across webbing). */
  hardwareWidthMm?: number;
  /** Along-strap hardware frame length in mm (e.g. 26mm tri-glide frame length along strap). */
  hardwareLengthMm?: number;
  /** Extra 2D strap cutting/fold-return tail allowance in mm past maximum loose adjustment. */
  tailAllowanceMm?: number;
  /** Nominal effective working strap length in mm at activeOffsetMm = 0. */
  baseWorkingLengthMm?: number;
  /** Full 2D cut length (mm) along `adjustAxisAngleRad` (working length + tail length = cutLengthMm). */
  cutLengthMm?: number;
}

export interface CompiledOverlay {
  name: string;
  panel: string;
  overPanel: string;
  clearance: number;
  contact: boolean;
  selfContact: boolean;
  minimumMidSurfaceGap: number;
}

export interface CompiledAssembly {
  name: string;
  start: number;
  end: number;
  label: string;
  kind: string;
}

export interface CompiledGather {
  name: string;
  overlay: string;
  panel: string;
  path: string;
  anchor: string;
  assembly: string;
  sourceLength: number;
  targetLength: number;
  ratio: number;
  rotation: number;
  compliance: number;
  spacing: number;
  minimumMidSurfaceGap: number;
}

export interface CompiledPlacement {
  name: string;
  kind: string;
  panel: string;
  overlay: string;
  gather: string;
  assembly: string;
  normalOffset: number;
  rotation: number;
  holdUntil: string;
}

export interface CompiledFixture {
  name: string;
  kind: string;
  anchor?: string;
  panel?: string;
  target: string;
  influenceRadius: number | null;
  compliance: number;
  enabled: boolean;
  terminal: boolean;
  label: string;
  metadata?: Record<string, unknown>;
}

export interface NestingPlacement {
  panel: string;
  part: string;
  layer: string;
  material: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  rotationDeg: number;
}

export interface CompiledLayout {
  name: string;
  material: string;
  gap: number;
  rotation: string;
  method: string;
  optimality: string;
  pieceAreaMm2: number;
  bounds: {
    widthMm: number;
    heightMm: number;
    rectangleAreaMm2: number;
    utilization: number;
  };
  placements: NestingPlacement[];
}

export interface CompiledBom {
  parts: Array<{
    part: string;
    label: string;
    role: string;
    implicit: boolean;
    panels: string[];
    materials: string[];
    layers: string[];
    cutAreaMm2: number;
  }>;
  panels: Array<{
    panel: string;
    part: string;
    layer: string;
    material: string;
    family: string;
    thickness: number;
    areaMm2: number;
    reinforcement?: string;
  }>;
  materials: Array<{
    material: string;
    family: string;
    thickness: number;
    panels: string[];
    parts: string[];
    pieceAreaMm2: number;
    layoutBounds: Bounds2D & {
      widthMm: number;
      heightMm: number;
      rectangleAreaMm2: number;
      utilization: number;
    };
    recommendedLayouts: string[];
  }>;
  cutAreaMm2: number;
  leatherAreaMm2: number;
  thread: Array<{
    seam: string;
    type: string;
    thread: string | null;
    segments: number;
    lengthMm: number;
    holePairs: number;
    holesTotal: number;
  }>;
  holesTotal: number;
  hardware: Array<{
    kind: HardwareKind;
    finish: string;
    diameterMm: number;
    holeDiameterMm: number;
    count: number;
    items: string[];
  }>;
  hardwareTotal: number;
  closures: Array<{
    kind: ClosureKind;
    finish: string;
    diameterMm: number;
    holdingForceN: number;
    count: number;
    items: string[];
  }>;
  closuresTotal: number;
  reinforcements: Array<{
    kind: Exclude<PanelReinforcementKind, 'none'>;
    label: string;
    thicknessMm: number;
    panels: string[];
    areaMm2: number;
  }>;
  reinforcementAreaMm2: number;
  warnings: string[];
}

export interface CompilerDiagnostic {
  severity: 'error' | 'warning' | 'info';
  message: string;
  blockType?: string;
  blockName?: string;
  line?: number;
  column?: number;
}

export interface LunarIr {
  schemaVersion: '2.0.0';
  project: {
    name: string;
    sourceVersion: number;
    units: 'mm';
    domains: string[];
  };
  parameters: Record<string, Quantity>;
  simulation: Record<string, unknown> | null;
  materials: Record<string, ResolvedMaterial>;
  parts: Record<string, CompiledPart>;
  threads: Record<string, CompiledThread>;
  panels: Record<string, CompiledPanel>;
  paths: Record<string, CompiledPath>;
  anchors: Record<string, CompiledAnchor>;
  overlays: Record<string, CompiledOverlay>;
  assemblies: Record<string, CompiledAssembly>;
  gathers: Record<string, CompiledGather>;
  placements: Record<string, CompiledPlacement>;
  fixtures: Record<string, CompiledFixture>;
  seams: Record<string, CompiledSeam>;
  hardware: Record<string, CompiledHardware>;
  closures: Record<string, CompiledClosure>;
  layouts: Record<string, CompiledLayout>;
  /** Plugin-owned domain extensions (e.g., leather, apparel, mannequin). */
  extensions: Record<string, Record<string, unknown>>;
  bom: CompiledBom;
  diagnostics: CompilerDiagnostic[];
}

export interface CompileResult {
  ok: boolean;
  sourcePath?: string;
  sourceHash: string;
  ir: LunarIr | null;
  diagnostics: CompilerDiagnostic[];
}

export interface ExportLayerElement {
  id: string;
  kind: 'polyline' | 'polygon' | 'circle' | 'line' | 'text';
  points?: Point2D[];
  center?: Point2D;
  radius?: number;
  text?: string;
  angleDeg?: number;
  attributes?: Record<string, string>;
}

export interface ExportLayerContribution {
  layerId: string;
  stroke: string;
  strokeWidth?: number;
  dashArray?: string;
  elements: ExportLayerElement[];
  extraFiles?: Array<{
    fileName: string;
    mediaType: string;
    content: string;
  }>;
}

export interface DartSlitBinding {
  dartName: string;
  panelName: string;
  /** Shared vertex index at the dart apex. */
  apexVertex: number;
  /** Ordered vertex indices from apex -> mouth along the left leg. */
  leftLegVertices: number[];
  /** Ordered vertex indices from apex -> mouth along the right leg (matched 1:1). */
  rightLegVertices: number[];
  widthMm: number;
  lengthMm: number;
}

export interface BoundaryPathSample {
  /** Normalized arc-length parameter s in [0, 1] along the compiled path. */
  s: number;
  /** Triangle index in SimMesh2D containing this sample. */
  triangleIndex: number;
  /** Barycentric weights [w0, w1, w2] within that triangle. */
  barycentric: [number, number, number];
  /** Exact panel-local 2D coordinates in mm. */
  localMm: [number, number];
}

export interface SeamChainBinding {
  pathName: string;
  panelName: string;
  lengthMm: number;
  /** Arc-length sampled barycentric bindings for seam stitching constraints. */
  samples: BoundaryPathSample[];
}

export interface DihedralHinge {
  /** Shared interior edge endpoints [v0, v1]. */
  edge: [number, number];
  /** Opposite vertices [vOppA, vOppB] of the two incident triangles. */
  opposite: [number, number];
  /** Adjacent triangle indices [triA, triB]. */
  triangles: [number, number];
  /** Rest edge length in mm. */
  edgeLengthMm: number;
  /** Rest dihedral angle in radians (0 for flat panel, non-zero for pre-creased folds). */
  restAngleRad: number;
  /** Whether this hinge lies along an authored fold/crease line. */
  isCrease: boolean;
}

export interface PanelMesh2DQuality {
  panelName: string;
  mesherId: string;
  targetSpacingMm: number;
  vertexCount: number;
  triangleCount: number;
  minAngleDeg: number;
  p05AngleDeg: number;
  maxAspectRatio: number;
  meanEdgeLengthMm: number;
  area2dMm2: number;
  dartSlitCount: number;
  constrainedEdgeCount: number;
  hingeCount: number;
}

export interface SimMesh2D {
  panelName: string;
  partName: string;
  materialName: string;
  mesherId: string;
  targetSpacingMm: number;
  /** Authoritative panel-local 2D coordinates [x0, y0, x1, y1, ...] in mm relative to panel origin. */
  panelCoordsMm: number[];
  /** Flat CCW triangle indices [i0, i1, i2, ...] in 2D panel-mm space. */
  indices: number[];
  /** Physical dart slit vertex pairs for dart closure constraints. */
  dartSlits: DartSlitBinding[];
  /** Path bindings along panel boundary/internal paths for seam stitching. */
  seamChains: SeamChainBinding[];
  /** Interior edge hinges for Grinspun Discrete Shells dihedral bending. */
  hinges: DihedralHinge[];
  quality: PanelMesh2DQuality;
}

export interface PanelMesherOptions {
  targetSpacingMm?: number;
  cutDarts?: boolean;
  smoothingPasses?: number;
}

export interface PanelMesherPlugin {
  id: string;
  label: string;
  meshIr(ir: LunarIr, options?: PanelMesherOptions): Record<string, SimMesh2D>;
}

export interface PanelMesh3D {
  panelName: string;
  partName: string;
  materialName: string;
  positions: number[]; // flat [x,y,z,...] in meters
  indices: number[];
  uvs: number[]; // normalized [0..1] panel-box UVs
  /** Authoritative 2D panel-local coordinates [x0, y0, x1, y1, ...] in mm relative to panel origin. */
  panelCoordsMm: number[];
  center: Point3D;
  /** Mesher id used to generate the 2D discretization (e.g. 'cdt-2d' or 'scanline-fallback'). */
  mesherId?: string;
  /** Dart slit vertex bindings carried through from SimMesh2D for visualization & physics. */
  dartSlits?: DartSlitBinding[];
}

export interface SupportFormMesh {
  positions: number[]; // flat [x,y,z,...] in meters
  normals: number[];
  indices: number[];
}

export interface SupportFormBounds {
  min: Point3D;
  max: Point3D;
}

export type SupportFormCollider =
  | {
      kind: 'rounded-box-sdf';
      center: [number, number, number]; // meters
      halfExtents: [number, number, number]; // meters
      radius: number; // corner rounding in meters
      bounds: SupportFormBounds;
    }
  | {
      kind: 'tapered-box-sdf';
      center: [number, number, number];
      bottomHalfExtents: [number, number]; // [hx, hz] meters
      topHalfExtents: [number, number]; // [hx, hz] meters
      height: number; // meters
      radius: number; // meters
      bounds: SupportFormBounds;
    }
  | {
      kind: 'stl-mesh';
      bounds: SupportFormBounds;
      triangleCount: number;
    };

export type SupportFormDynamicsMode = 'dynamic' | 'static';

export interface CompiledSupportForm {
  name: string;
  label: string;
  kind: 'rounded_box' | 'tapered_box' | 'stl_mesh';
  sourceMode: 'parametric' | 'vfs-stl';
  /** 'dynamic' = 6-DOF gravity-coupled rigid payload; 'static' = world-fixed shaping last. */
  dynamics?: SupportFormDynamicsMode;
  /** Rigid body mass in kg when dynamics === 'dynamic' (default 0.45 kg). */
  massKg?: number;
  dimensionsMm: {
    width: number;
    height: number;
    depth: number;
    radius?: number;
  };
  externalAsset?: {
    vfsPath: string;
    format: 'stl';
  };
  mesh: SupportFormMesh;
  collider: SupportFormCollider;
}

export interface SeamZipperPair {
  s: number;
  panelA: string;
  triA: number;
  baryA: [number, number, number];
  panelB: string;
  triB: number;
  baryB: [number, number, number];
}

export interface SolverSeamZipper {
  seamName: string;
  seamType: string;
  construction: string;
  panelA: string;
  panelB: string;
  pathA: string;
  pathB: string;
  lengthAMm: number;
  lengthBMm: number;
  easeRatio: number;
  reversedB: boolean;
  /** True when both sides share 1:1 conforming boundary vertices and are topologically welded in 3D. */
  welded?: boolean;
  /** Optional outward normal separation target (m) for `lap` / `attach_to` seams so patch rims never Z-fight co-planarly. */
  normalOffsetM?: number;
  /** Direction (+1 = along host triB outward normal, -1 = inner face) for `normalOffsetM`. */
  normalSignB?: 1 | -1;
  pairs: SeamZipperPair[];
}

export interface SolverSurfaceAttachment {
  hostPanel: string;
  side: PanelAttachmentSide;
  mode: PanelAttachmentMode;
  clearanceM: number;
  /** Exact per-local-vertex barycentric anchor onto host panel triangles (in host-local triangle index). */
  vertexAnchors: Array<{
    tri: number;
    bary: [number, number, number];
  }>;
}

export interface SolverPanelSpec {
  panelName: string;
  partName: string;
  materialName: string;
  mesherId: string;
  vertexOffset: number;
  vertexCount: number;
  triangleOffset: number;
  triangleCount: number;
  /** Stacking layer index for multi-layer garments (0 = inner base layer, 1+ = outer layers). */
  layerOrder?: number;
  /** Optional first-class surface-mounted patch attachment coupling (`attach_to`). */
  surfaceAttachment?: SolverSurfaceAttachment;
  mechanics: {
    thicknessM: number;
    arealDensityKgM2: number;
    workingStrainX: number;
    workingStrainY: number;
    frictionCoefficient: number;
    damping: number;
    grainAngleRad: number;
    complianceScale: {
      stretch: number;
      shear: number;
      bend: number;
    };
    reinforcement?: {
      kind: Exclude<PanelReinforcementKind, 'none'>;
      thicknessM: number;
      arealDensityKgM2: number;
      bendMultiplier: number;
      addedBendModulusNm: number;
    };
  };
  dartSlits: DartSlitBinding[];
  hinges: DihedralHinge[];
}

export interface SolverClosurePair {
  closureName: string;
  kind: ClosureKind;
  panelA: string;
  triA: number;
  baryA: [number, number, number];
  panelB: string;
  triB: number;
  baryB: [number, number, number];
  restGapM: number;
  holdingForceN: number;
  captureRadiusM: number;
  initiallyClosed: boolean;
  /** Base 2D panel-local coordinates (mm) on panelA for live re-anchoring along `adjustAxisAngleRad`. */
  localXA?: number;
  localYA?: number;
  /** Base 2D panel-local coordinates (mm) on panelB. */
  localXB?: number;
  localYB?: number;
  /** Optional total adjustment range in mm (±range/2 along `adjustAxisAngleRad`). */
  adjustRangeMm?: number;
  /** Optional discrete buttonhole slot count across `adjustRangeMm` (0 = stepless slide). */
  slots?: number;
  /** Optional 2D adjustment axis angle in radians on panelA. */
  adjustAxisAngleRad?: number;
  /** Initial active offset in mm along `adjustAxisAngleRad`. */
  activeOffsetMm?: number;
  /** Full-width crossbar span in mm for wide strap sliders (`tri_glide`). */
  barWidthMm?: number;
  /** Nominal working strap length in mm at activeOffsetMm = 0. */
  baseWorkingLengthMm?: number;
  /** Full 2D strap cut length (mm) for exact material conservation (L_working + L_tail = L_cut). */
  cutLengthMm?: number;
  /** Orientation sign (+1 or -1) aligning panelA's transverse axis with panelB's transverse axis in 3D. */
  lateralSignB?: 1 | -1;
  /** Optional lateral crossbar anchors distributing tension evenly across a wide `tri_glide` strap. */
  extraBarAnchors?: Array<{
    triA: number;
    baryA: [number, number, number];
    triB: number;
    baryB: [number, number, number];
    lateralOffsetMm: number;
  }>;
}

export interface SolverPinnedGroup {
  fixtureName: string;
  panelName: string;
  /** Local vertex indices into `panelSpec` pinned to their Stage A positions (e.g., hanging strap hook). */
  localVertexIndices: number[];
  reason: string;
}

export interface SolverIR {
  schemaVersion: 'lunarstitch.solver-ir/1';
  projectName: string;
  arrangementMode: 'mannequin-wrap' | 'seam-graph-fold' | 'flat-sheet';
  strapPosture?: 'hang' | 'rest';
  totalVertices: number;
  /** Number of unique 3D simulation DOFs after topological welding of conforming darts & boundary seams. */
  weldedVertexCount?: number;
  /** Maps each per-panel vertex index [0..totalVertices-1] to its shared 3D DOF index [0..weldedVertexCount-1]. */
  weldedDofOfVertex?: number[];
  totalTriangles: number;
  totalHinges: number;
  totalDartSlits: number;
  totalSeamZippers: number;
  /** Flat initial 3D vertex positions [x,y,z,...] in meters (Stage A collision-free state). */
  initialPositionsM: number[];
  /** Authoritative flat 2D rest coordinates [x,y,...] in mm (panel-local). */
  restCoordsMm: number[];
  /** Global triangle indices into initialPositionsM / restCoordsMm. */
  triangles: number[];
  panels: SolverPanelSpec[];
  seamZippers: SolverSeamZipper[];
  /** First-class breakable/auto-snapping bag closures (magnetic_snap / turn_lock). */
  closures?: SolverClosurePair[];
  /** Optional solver-agnostic pinned vertex groups (e.g., bag strap hanging on a hook fixture). */
  pinnedVertices?: SolverPinnedGroup[];
  colliders: {
    groundPlaneY: number;
    mannequins: string[];
    supportForms: Array<{
      name: string;
      kind: CompiledSupportForm['kind'];
      dynamics?: SupportFormDynamicsMode;
      massKg?: number;
      collider: SupportFormCollider;
    }>;
  };
}

export interface SeamResidualMetric {
  seamName: string;
  panelA: string;
  panelB: string;
  construction: string;
  pairCount: number;
  meanGapMm: number;
  maxGapMm: number;
  minGapMm: number;
}

export interface SceneSeamAudit {
  schemaVersion: 'lunarstitch.seam-audit/1';
  arrangementMode: 'mannequin-wrap' | 'seam-graph-fold' | 'flat-sheet';
  totalSeams: number;
  globalMeanGapMm: number;
  globalMaxGapMm: number;
  seams: SeamResidualMetric[];
}

export interface SolverStatus {
  solverId: string;
  ready: boolean;
  mode: 'stub' | 'static' | 'dynamic';
  note: string;
}
