import type { ClosureKind, CompiledSupportForm, PanelMesh3D, SolverIR } from '@lunarstitch/core';
import type { CompiledMannequin } from '@lunarstitch/plugin-mannequin';
import {
  buildFastMannequinCollider,
  buildFastSupportFormCollider,
  closestPointOnTriangle3D,
  TriangleSpatialHash,
  type ColliderQueryResult,
  type FastCollider,
  type VertexTriangleContact,
} from './contact.ts';

export type SolverMode = 'interactive' | 'pro';

export interface LumpedPointMass {
  id?: string;
  panelName: string;
  localXMm: number;
  localYMm: number;
  massKg: number;
}

export interface AvbdSolverOptions {
  mode?: SolverMode;
  substeps?: number;
  iterations?: number;
  gravityY?: number;
  stitchRampSeconds?: number;
  enableGroundPlane?: boolean;
  groundY?: number;
  enableSelfContact?: boolean;
  /** Optional Rayleigh strain-rate damping multiplier (default 1.0). */
  dampingScale?: number;
  /** Optional lumped physical point masses (e.g. pinned brass badges, brooches, hardware ornaments). */
  pointMasses?: LumpedPointMass[];
}

export interface SolverStepTelemetry {
  mode: SolverMode;
  tick: number;
  simTimeSeconds: number;
  stitchProgress: number;
  kineticEnergyJ: number;
  potentialEnergyJ: number;
  maxVelocityMs: number;
  rmsVelocityMs: number;
  activeContacts: number;
  stepComputeMs: number;
  iterationsPerFrame: number;
  converged: boolean;
}

export interface ProSolveReport {
  solverId: 'avbd-thin-shell@1';
  mode: 'pro';
  converged: boolean;
  framesExecuted: number;
  totalVbdIterations: number;
  wallTimeMs: number;
  finalSimTimeSeconds: number;
  finalKineticEnergyJ: number;
  finalPotentialEnergyJ: number;
  finalMaxVelocityMs: number;
  finalRmsVelocityMs: number;
  convergenceThresholds: {
    maxVelocityMs: number;
    kineticEnergyJ: number;
  };
  history: Array<{
    frame: number;
    stitchProgress: number;
    kineticEnergyJ: number;
    potentialEnergyJ: number;
    maxVelocityMs: number;
  }>;
}

/**
 * First-class Closure-Routed Eulerian-on-Lagrangian (EOL) Sliding Ribbon snapshot.
 * Unifies Zone 1 (free physical strap with strict over-layer routing across the host hem),
 * Zone 2 (Eulerian sliding buckle node s*), and Zone 3 (conserved surface-conformal tail)
 * into a single continuous 3D strap without coarse triangle masking or hem-through-strap clipping!
 */
export interface RoutedStrapLobeMask2D {
  rootXMm: number;
  rootYMm: number;
  axisX: number;
  axisY: number;
  halfWidthMm: number;
  minSMm: number;
}

export interface RoutedStrapSnapshot {
  closureName: string;
  panelA: string;
  panelB: string;
  engaged: boolean;
  /** True when the entire `panelA` mesh is superseded visually by this continuous EOL ribbon. */
  replacesPanelA: boolean;
  /** When `panelA === panelB` (integral strap lobe), defines the 2D lobe region superseded by this ribbon. */
  replacedLobe2D?: RoutedStrapLobeMask2D;
  widthM: number;
  halfThicknessM: number;
  /** Current Zone 1 working length (m) from root seam to buckle entry (or full cut length when released). */
  workingLengthM: number;
  cutLengthM: number;
  stationCount: number;
  /** Flattened [x,y,z,...] world positions along Zone 1 (length = stationCount * 3). */
  centerPositions: number[];
  /** Flattened [nx,ny,nz,...] smooth outward unit normals along Zone 1 (length = stationCount * 3). */
  outwardNormals: number[];
}

interface MembraneTri {
  i0: number;
  i1: number;
  i2: number;
  // Local scalar barycentric gradients of warp (u) and weft (v) deformation columns
  su0: number;
  su1: number;
  su2: number;
  sv0: number;
  sv1: number;
  sv2: number;
  restAreaM2: number;
  // Energy stiffnesses k = E * A (N*m)
  ku: number;
  kv: number;
  ks: number;
  // Rayleigh strain-rate damping time constant (s)
  betaM: number;
  // Previous substep strain values for rigid-motion-invariant Rayleigh dissipation
  cuPrev: number;
  cvPrev: number;
  cuvPrev: number;
}

interface BendingHinge {
  v0: number;
  v1: number;
  v2: number;
  v3: number;
  // Bergou et al. (SIGGRAPH 2006) Quadratic Isometric Bending stencil weights (c0+c1+c2+c3 = 0)
  // Exact for flat-cut 2D cloth & leather shells, 15x faster than atan2 dihedral hinges & strictly convex!
  c0: number;
  c1: number;
  c2: number;
  c3: number;
  /** Bending stiffness k_iso = 3 * D / (A1 + A2) (N / m). */
  kIso: number;
  betaB: number;
  // Start-of-substep curvature vector q = sum(c_r * x_r) for Rayleigh bending dissipation
  qxPrev: number;
  qyPrev: number;
  qzPrev: number;
}

interface DartZipperPair {
  vLeft: number;
  vRight: number;
  initialDistM: number;
  orderFrac: number;
  baseMu: number;
  mu: number;
  // AVBD 3D dual force multiplier (N) acting on vLeft (and -lambda on vRight)
  lx: number;
  ly: number;
  lz: number;
}

interface SeamZipperPair {
  seamName: string;
  a0: number;
  a1: number;
  a2: number;
  wa0: number;
  wa1: number;
  wa2: number;
  b0: number;
  b1: number;
  b2: number;
  wb0: number;
  wb1: number;
  wb2: number;
  initialDistM: number;
  targetGapM: number;
  baseMu: number;
  mu: number;
  // AVBD 3D dual force multiplier (N) on side A (and -lambda on side B)
  lx: number;
  ly: number;
  lz: number;
  /** True when one side of this seam is a dedicated strap driven by `RoutedStrapRuntime`. */
  routedManaged?: boolean;
  /** Optional signed outward-normal separation target (m) for surface-mounted `attach_to` lap seams. */
  normalOffsetM?: number;
  /** Winding sign (+1 or -1) orienting triB's cross-product normal toward the patch side. */
  normalSignB?: 1 | -1;
}

interface SurfaceAttachedVertex {
  v: number;
  h0: number;
  h1: number;
  h2: number;
  w0: number;
  w1: number;
  w2: number;
  normalSign: 1 | -1;
  clearanceM: number;
  minClearM: number;
  bonded: boolean;
}

interface SeamFoldSpring {
  vA: number;
  vB: number;
  restChordM: number;
  kFold: number;
  betaFold: number;
  cPrev: number;
}

export interface DynamicSupportBodyPose {
  name: string;
  position: [number, number, number];
  quaternion: [number, number, number, number];
  linearVelocity: [number, number, number];
  angularVelocity: [number, number, number];
  massKg: number;
  isDynamic: boolean;
}

export interface ClosureLiveState {
  name: string;
  kind: ClosureKind;
  engaged: boolean;
  gapMm: number;
  tensionN: number;
  holdingForceN: number;
  activeOffsetMm?: number;
  adjustRangeMm?: number;
  slots?: number;
  stackThicknessMm?: number;
  baseWorkingLengthMm?: number;
  effectiveLengthMm?: number;
  cutLengthMm?: number;
  tailLengthMm?: number;
}

interface DynamicRigidBody {
  name: string;
  formIndex: number;
  colliderIndex: number;
  baseCollider: FastCollider;
  restCenter: [number, number, number];
  halfExtents: [number, number, number];
  cornerRadius: number;
  massKg: number;
  invMass: number;
  /** Local principal inertia diagonal [Ixx, Iyy, Izz] in kg*m^2. */
  localInertia: [number, number, number];
  // Live 6-DOF state
  pos: [number, number, number];
  prevPos: [number, number, number];
  inertiaPos: [number, number, number];
  vel: [number, number, number];
  quat: [number, number, number, number]; // [qx, qy, qz, qw]
  prevQuat: [number, number, number, number];
  inertiaQuat: [number, number, number, number];
  omega: [number, number, number];
  // Row-major 3x3 rotation matrices for current quat & start-of-substep prevQuat
  rot: Float64Array;
  prevRot: Float64Array;
  // Active contact vertex indices & rigid-face contact indices touching this body this substep
  contactVerts: number[];
  contactFaces: number[];
}

interface ClosureConstraint {
  name: string;
  kind: ClosureKind;
  panelA: string;
  panelB: string;
  a0: number;
  a1: number;
  a2: number;
  wa0: number;
  wa1: number;
  wa2: number;
  b0: number;
  b1: number;
  b2: number;
  wb0: number;
  wb1: number;
  wb2: number;
  restGapM: number;
  /** Smoothly ramping target standoff (m) that reels large live offset jumps cleanly without shock. */
  rampGapM: number;
  initialRestGapM: number;
  baseClothHalfSumM: number;
  initialDistM: number;
  baseLocalXA?: number;
  baseLocalYA?: number;
  baseLocalXB?: number;
  baseLocalYB?: number;
  barWidthMm?: number;
  adjustRangeMm: number;
  slots: number;
  adjustAxisAngleRad: number;
  initialOffsetMm: number;
  activeOffsetMm: number;
  /** Transverse offset across strap width (0 for center anchor, ±lat for tri_glide crossbar edges). */
  lateralOffsetMm: number;
  /** True for auxiliary crossbar edge anchors belonging to a wide `tri_glide` closure. */
  isSubAnchor: boolean;
  /** Nominal working strap length (mm) at activeOffsetMm = 0 for live length display. */
  baseWorkingLengthMm?: number;
  /** Full 2D cut length (mm) for exact working + tail length conservation. */
  cutLengthMm?: number;
  normalSignB: number;
  kClasp: number;
  betaClasp: number;
  holdingForceN: number;
  captureRadiusM: number;
  initiallyClosed: boolean;
  engaged: boolean;
  manualLockedOpen: boolean;
  rearmRequired: boolean;
  cooldownSec: number;
  lastTensionN: number;
  lastGapMm: number;
  // Start-of-substep scalar stretch C = max(0, d - targetDist) for exact central-force Rayleigh damping
  cPrev: number;
  /** True when this closure's Zone 1 physics is driven by a unified `RoutedStrapRuntime`. */
  routedManaged?: boolean;
}

interface BaryTriAnchor {
  v0: number;
  v1: number;
  v2: number;
  w0: number;
  w1: number;
  w2: number;
}

interface RoutedStrapRuntime {
  closureName: string;
  panelA: string;
  panelB: string;
  panelIdxA: number;
  panelIdxB: number;
  primaryClosureIdx: number;
  allClosureIndices: number[];
  replacesPanelA: boolean;
  replacedLobe2D?: RoutedStrapLobeMask2D;
  widthM: number;
  halfThicknessM: number;
  cutLengthM: number;
  baseWorkingLengthM: number;
  curWorkingLengthM: number;
  halfBuckleLenM: number;
  rootAnchorsB: BaryTriAnchor[];
  entryAnchorB: BaryTriAnchor;
  buckleAnchorsB: BaryTriAnchor[];
  stationCount: number;
  pos: Float64Array;
  prevPos: Float64Array;
  vel: Float64Array;
  initPos: Float64Array;
  normals: Float64Array;
  /** Precomputed local (sM, latM) mapping for each vertex of `panelA` so audits stay synced & collision-free. */
  panelAVertMapping: Array<{ dof: number; sM: number; latM: number }>;
  /** Sign (+1 or -1) aligning `zDir = tan x norm` with `panelA`'s 2D transverse axis `(-ay, ax)`. */
  latSign: number;
  /** Triangle range [triStart, triEnd) in `this.triV0/V1/V2` belonging to host `panelB`. */
  hostTriStart: number;
  hostTriEnd: number;
  /** Optional masked excess tip of `panelB` past the buckle pad (`alongB > 12mm`) excluded from host routing. */
  ignoredHostTriMask?: Uint8Array;
  /** Initial 3D rest chord distance (m) between root seam and buckle entry on `panelB`. */
  initChordM: number;
  /** Nominal Stage-A rest arc length (m) along Zone 1 so `activeOffsetMm = 0` starts with natural snug tension. */
  initRestArcM: number;
  smoothTensionN: number;
  /** Variational Newton's 3rd Law reaction forces (N) fed cleanly into VBD Step 1 `yTarget` (zero post-step fighting!). */
  rootForce: [number, number, number];
  buckleForce: [number, number, number];
}

/**
 * Unilateral Long-Range Attachment (LRA, Kim et al. SIGGRAPH 2012) inextensible tether
 * for pinned leather straps: eliminates N^2 Gauss-Seidel bungee-cord elongation on long
 * 1D hanging ribbons while adding ZERO force when slack or curving naturally!
 */
interface LraTether {
  anchorX: number;
  anchorY: number;
  anchorZ: number;
  maxLenM: number;
  kLra: number;
}

interface RigidFaceContact {
  v0: number;
  v1: number;
  v2: number; // -1 for edge midpoint
  w0: number;
  w1: number;
  w2: number;
  nx: number;
  ny: number;
  nz: number;
  offset: number;
  kc: number;
  bodyIdx: number; // -1 for static collider, >= 0 for dynamic rigid body
  localPx: number;
  localPy: number;
  localPz: number;
  localNx: number;
  localNy: number;
  localNz: number;
  effMargin: number;
}

interface ActiveGrab {
  panelName: string;
  vertexIndex: number;
  target: [number, number, number];
  falloff: Array<[number, number]>; // [vertexIdx, weight]
}

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function quatToRotMatrix(q: readonly [number, number, number, number], out: Float64Array): void {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const xx = x * x, yy = y * y, zz = z * z;
  const xy = x * y, xz = x * z, yz = y * z;
  const wx = w * x, wy = w * y, wz = w * z;
  out[0] = 1 - 2 * (yy + zz);
  out[1] = 2 * (xy - wz);
  out[2] = 2 * (xz + wy);
  out[3] = 2 * (xy + wz);
  out[4] = 1 - 2 * (xx + zz);
  out[5] = 2 * (yz - wx);
  out[6] = 2 * (xz - wy);
  out[7] = 2 * (yz + wx);
  out[8] = 1 - 2 * (xx + yy);
}

function integrateQuatByDelta(
  q: [number, number, number, number],
  dx: number,
  dy: number,
  dz: number,
): void {
  const angle = Math.hypot(dx, dy, dz);
  if (angle < 1e-12) return;
  const half = angle * 0.5;
  const s = Math.sin(half) / angle;
  const dqx = dx * s;
  const dqy = dy * s;
  const dqz = dz * s;
  const dqw = Math.cos(half);
  // Left-multiply in world frame: q_new = dq * q
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const nx = dqw * qx + dqx * qw + dqy * qz - dqz * qy;
  const ny = dqw * qy - dqx * qz + dqy * qw + dqz * qx;
  const nz = dqw * qz + dqx * qy - dqy * qx + dqz * qw;
  const nw = dqw * qw - dqx * qx - dqy * qy - dqz * qz;
  const inv = 1 / (Math.hypot(nx, ny, nz, nw) || 1);
  q[0] = nx * inv;
  q[1] = ny * inv;
  q[2] = nz * inv;
  q[3] = nw * inv;
}

/**
 * Computes world-space axis-angle rotation vector `theta` mapping `qFrom` -> `qTo`
 * (`qTo ≈ exp(theta/2) * qFrom`), shortest-arc guaranteed!
 */
function quatDeltaAxisAngle(
  qTo: readonly [number, number, number, number],
  qFrom: readonly [number, number, number, number],
  out: [number, number, number],
): void {
  // qRel = qTo * conj(qFrom)
  const fx = -qFrom[0], fy = -qFrom[1], fz = -qFrom[2], fw = qFrom[3];
  const tx = qTo[0], ty = qTo[1], tz = qTo[2], tw = qTo[3];
  let rx = tw * fx + tx * fw + ty * fz - tz * fy;
  let ry = tw * fy - tx * fz + ty * fw + tz * fx;
  let rz = tw * fz + tx * fy - ty * fx + tz * fw;
  let rw = tw * fw - tx * fx - ty * fy - tz * fz;
  if (rw < 0) {
    rx = -rx;
    ry = -ry;
    rz = -rz;
    rw = -rw;
  }
  const sinHalf = Math.hypot(rx, ry, rz);
  if (sinHalf < 1e-10) {
    out[0] = 2 * rx;
    out[1] = 2 * ry;
    out[2] = 2 * rz;
    return;
  }
  const angle = 2 * Math.atan2(sinHalf, Math.min(1, rw));
  const scale = angle / sinHalf;
  out[0] = rx * scale;
  out[1] = ry * scale;
  out[2] = rz * scale;
}

/**
 * Solves symmetric positive-definite 3x3 system H * dx = -g via exact Cholesky L*L^T.
 * Unconditionally stable even across 1e6 stiffness ratios (leather membrane vs bending vs hard seams).
 */
function solve3x3SpdNeg(
  h00: number,
  h01: number,
  h02: number,
  h11: number,
  h12: number,
  h22: number,
  gx: number,
  gy: number,
  gz: number,
  out: Float64Array,
): void {
  const eps = 1e-12;
  const d0 = h00 > eps ? h00 : eps;
  const l00 = Math.sqrt(d0);
  const invL00 = 1 / l00;
  const l10 = h01 * invL00;
  const l20 = h02 * invL00;

  const d1 = h11 - l10 * l10;
  const l11 = Math.sqrt(d1 > eps ? d1 : eps);
  const invL11 = 1 / l11;
  const l21 = (h12 - l20 * l10) * invL11;

  const d2 = h22 - l20 * l20 - l21 * l21;
  const l22 = Math.sqrt(d2 > eps ? d2 : eps);
  const invL22 = 1 / l22;

  // Forward substitution L * y = -g
  const y0 = -gx * invL00;
  const y1 = (-gy - l10 * y0) * invL11;
  const y2 = (-gz - l20 * y0 - l21 * y1) * invL22;

  // Backward substitution L^T * dx = y
  const dx2 = y2 * invL22;
  const dx1 = (y1 - l21 * dx2) * invL11;
  const dx0 = (y0 - l10 * dx1 - l20 * dx2) * invL00;

  out[0] = dx0;
  out[1] = dx1;
  out[2] = dx2;
}

/**
 * Unified SIGGRAPH 2024 VBD + SIGGRAPH 2025 AVBD Continuum Thin-Shell Solver.
 *
 * Minimizes the exact Implicit Euler variational potential:
 *   G(x) = (1 / 2h^2) ||x - y||_M^2 + E_mem(x) + E_bend(x) + E_dart(x) + E_seam(x) + E_contact(x)
 * by assembling the exact per-vertex gradient g_i in R^3 and SPD 3x3 local Hessian H_ii
 * over all incident elements simultaneously, solving dx_i = -H_ii^-1 g_i via Cholesky.
 *
 * Key advantages over constraint-by-constraint XPBD:
 *  - Every vertex update monotonically decreases variational energy -> zero Gauss-Seidel ringing/jitter!
 *  - Rigid-motion-invariant Rayleigh strain-rate damping kills high-frequency vibration without slowing drape.
 *  - AVBD augmented Lagrangian multipliers + adaptive penalties zip darts & seams to < 0.3 mm crisply.
 *  - Smooth IPC/VBD Coulomb friction inside the 3x3 Hessian eliminates stick-slip chatter.
 *  - One unified mathematical kernel powers both 60fps Interactive mode and deterministic Pro equilibrium mode.
 */
export class UnifiedAvbdThinShellSolver {
  readonly solverIr: SolverIR;
  readonly vertexCount: number;
  private readonly dofOfVertex: Int32Array;

  private readonly mode: SolverMode;
  private readonly substeps: number;
  private readonly iterations: number;
  private readonly gravityY: number;
  private readonly stitchRampSeconds: number;
  private readonly enableGroundPlane: boolean;
  private readonly groundY: number;
  private readonly enableSelfContact: boolean;
  private readonly dampingScale: number;
  private readonly pointMasses: LumpedPointMass[];

  private readonly pos: Float64Array;
  private readonly restPos3d: Float64Array;
  private readonly prevPos: Float64Array;
  private readonly inertiaTarget: Float64Array;
  private readonly vel: Float64Array;
  private readonly mass: Float64Array;
  private readonly invMass: Float64Array;
  private readonly panelIdOfVertex: Int32Array;
  private readonly layerOrderOfVertex: Int32Array;
  private maxLayerOrder = 0;
  private maxDelayedLayerOrder = 0;
  private readonly layerDelayOfVertex: Float32Array;
  private bodyCenterZ = 0;
  private bodyShoulderY = 1.43;
  private bodyIsCanine = false;
  private bodySpineY = 0.31;
  private readonly thicknessOfVertex: Float32Array;
  private readonly frictionOfVertex: Float32Array;
  private readonly dampingOfVertex: Float32Array;
  private readonly contactStiffOfVertex: Float64Array;
  private readonly isSeamVertex: Uint8Array;
  private readonly seamConnectedPanels = new Set<number>();

  // Per-substep linearized convex contact half-spaces (SIGGRAPH 2024 VBD Sec 3.5):
  // detected ONCE per substep so all inner VBD iterations minimize an exact convex quadratic!
  private readonly contactActive: Uint8Array;
  private readonly contactBodyIdx: Int32Array;
  private readonly contactVertDist: Float32Array;
  private readonly contactPlaneNx: Float64Array;
  private readonly contactPlaneNy: Float64Array;
  private readonly contactPlaneNz: Float64Array;
  private readonly contactPlaneOffset: Float64Array; // n . p_surface + margin (so phi(x) = offset - n . x)
  private readonly contactLocalPx: Float64Array;
  private readonly contactLocalPy: Float64Array;
  private readonly contactLocalPz: Float64Array;
  private readonly contactLocalNx: Float64Array;
  private readonly contactLocalNy: Float64Array;
  private readonly contactLocalNz: Float64Array;
  private readonly contactEffMargin: Float64Array;
  /** 1 = excess strap tail vertex parked analytically inside/past an engaged `tri_glide` (exempt from self-contact & gravity sag). */
  private readonly parkedTailVertex: Uint8Array;
  /** 1 = coarse cloth vertex of a dedicated strap panel managed by a unified `RoutedStrapRuntime` EOL ribbon. */
  private readonly routedStrapVertexMask: Uint8Array;
  private readonly routedStraps: RoutedStrapRuntime[] = [];
  private readonly routedCpScratch = {
    distSq: 0,
    qx: 0,
    qy: 0,
    qz: 0,
    w0: 0,
    w1: 0,
    w2: 0,
  };
  /** Diagonal-folded double-ply square mirror slave mask (`1` = outer mirror ply driven by inner master ply). */
  private readonly foldedSlaveMask: Uint8Array;
  private readonly foldedMirrorPairs: Array<{ slave: number; master: number; liftM: number }> = [];
  private readonly foldedMasterTriList: Array<{ v0: number; v1: number; v2: number }> = [];
  private readonly foldedMasterVerts: number[] = [];
  private readonly foldedNormScratch: Float64Array;
  /** First-class `attach_to` surface-mounted patch vertices (one-sided anti-clip barrier & bonded lock). */
  private readonly bondedAttachedMask: Uint8Array;
  private readonly surfaceAttachedVertices: SurfaceAttachedVertex[] = [];

  // Elements
  private readonly membraneTris: MembraneTri[] = [];
  private readonly hinges: BendingHinge[] = [];
  private readonly dartPairs: DartZipperPair[] = [];
  private readonly seamPairs: SeamZipperPair[] = [];
  private readonly seamFoldSprings: SeamFoldSpring[] = [];
  private readonly closures: ClosureConstraint[] = [];
  private readonly dynamicBodies: DynamicRigidBody[] = [];
  private readonly staticFormMeta: Array<{ name: string; restCenter: [number, number, number] }> = [];
  private readonly colliderDynamicBodyIdx: number[] = [];

  // Vertex-centric CSR adjacency tables (zero heap allocations in hot loop!)
  private vTriOff!: Int32Array;
  private vTriIdx!: Int32Array;
  private vTriCorner!: Uint8Array;

  private vHingeOff!: Int32Array;
  private vHingeIdx!: Int32Array;
  private vHingeRole!: Uint8Array;

  private vDartOff!: Int32Array;
  private vDartIdx!: Int32Array;
  private vDartSide!: Uint8Array; // 0 = left, 1 = right

  private vSeamOff!: Int32Array;
  private vSeamIdx!: Int32Array;
  private vSeamSide!: Uint8Array; // 0 = side A, 1 = side B
  private vSeamWeight!: Float64Array;

  private vFoldOff!: Int32Array;
  private vFoldIdx!: Int32Array;
  private vFoldSide!: Uint8Array; // 0 = vA, 1 = vB

  private vClosureOff!: Int32Array;
  private vClosureIdx!: Int32Array;
  private vClosureSide!: Uint8Array; // 0 = side A, 1 = side B
  private vClosureWeight!: Float64Array;

  private readonly colliders: FastCollider[] = [];
  private readonly triSpatialHash = new TriangleSpatialHash(0.025);
  private readonly queryOut: ColliderQueryResult = { distanceM: 0, nx: 0, ny: 1, nz: 0 };
  private readonly dxScratch = new Float64Array(3);

  // Precomputed welded triangle & unique edge tables for Vertex-Triangle self-contact
  // and Edge-Midpoint / Triangle-Centroid rigid SDF contact (zero allocations per substep!)
  private triV0!: Int32Array;
  private triV1!: Int32Array;
  private triV2!: Int32Array;
  private triPanel!: Int32Array;
  private triLayerOrder!: Int32Array;
  private triThickness!: Float32Array;
  private triContactK!: Float64Array;
  private triHasSeamVert!: Uint8Array;
  private triCount = 0;

  private edgeV0!: Int32Array;
  private edgeV1!: Int32Array;
  private edgeThickness!: Float32Array;
  private edgeContactK!: Float64Array;
  private edgeCount = 0;

  private samePanelNbrOff!: Int32Array;
  private samePanelNbrIdx!: Int32Array;

  // Dynamic per-substep Vertex-Triangle self-contact pools & per-vertex linked list
  private readonly vtContacts: VertexTriangleContact[] = [];
  private activeVtCount = 0;
  private vtHead!: Int32Array;
  private vtNext = new Int32Array(0);
  private vtRefIdx = new Int32Array(0);
  private vtRefRole = new Uint8Array(0); // 0=v, 1=a, 2=b, 3=c
  private vtRefCount = 0;

  // Dynamic per-substep Edge-Midpoint & Triangle-Centroid rigid SDF contact pools
  private readonly rigidFaceContacts: RigidFaceContact[] = [];
  private activeRigidFaceCount = 0;
  private rfHead!: Int32Array;
  private rfNext = new Int32Array(0);
  private rfRefIdx = new Int32Array(0);
  private rfRefWeight = new Float64Array(0);
  private rfRefCount = 0;

  private activeGrab: ActiveGrab | null = null;
  private readonly grabWeightByVertex = new Map<number, number>();
  private readonly defaultPinnedVertices = new Map<number, [number, number, number]>();
  private readonly pinnedVertices = new Map<number, [number, number, number]>();
  private readonly lraTetherByVertex = new Map<number, LraTether>();

  private tick = 0;
  private simTimeSeconds = 0;
  private stableFrameStreak = 0;
  private lastTelemetry: SolverStepTelemetry;

  constructor(
    solverIr: SolverIR,
    mannequins: CompiledMannequin[],
    supportForms: CompiledSupportForm[],
    options: AvbdSolverOptions = {},
  ) {
    this.solverIr = solverIr;
    const weldedMap = solverIr.weldedDofOfVertex;
    const hasWeld =
      Array.isArray(weldedMap) &&
      weldedMap.length === solverIr.totalVertices &&
      typeof solverIr.weldedVertexCount === 'number' &&
      solverIr.weldedVertexCount > 0 &&
      solverIr.weldedVertexCount <= solverIr.totalVertices;
    this.vertexCount = hasWeld ? solverIr.weldedVertexCount! : solverIr.totalVertices;
    this.dofOfVertex = new Int32Array(solverIr.totalVertices);
    if (hasWeld) {
      for (let i = 0; i < solverIr.totalVertices; i += 1) {
        this.dofOfVertex[i] = weldedMap![i];
      }
    } else {
      for (let i = 0; i < solverIr.totalVertices; i += 1) {
        this.dofOfVertex[i] = i;
      }
    }

    this.mode = options.mode ?? 'interactive';
    this.substeps = options.substeps ?? 2;
    this.iterations = options.iterations ?? (this.mode === 'pro' ? 12 : 8);
    this.gravityY = options.gravityY ?? -9.81;
    this.stitchRampSeconds = options.stitchRampSeconds ?? (this.mode === 'pro' ? 0.35 : 0.45);
    this.enableGroundPlane = options.enableGroundPlane ?? mannequins.length === 0;
    this.groundY = options.groundY ?? 0.0;
    this.enableSelfContact = options.enableSelfContact ?? true;
    this.dampingScale = options.dampingScale ?? 1.0;
    this.pointMasses = options.pointMasses ? options.pointMasses.map((m) => ({ ...m })) : [];

    this.pos = new Float64Array(this.vertexCount * 3);
    if (hasWeld) {
      const counts = new Int32Array(this.vertexCount);
      for (let orig = 0; orig < solverIr.totalVertices; orig += 1) {
        const d = this.dofOfVertex[orig];
        this.pos[d * 3] += solverIr.initialPositionsM[orig * 3];
        this.pos[d * 3 + 1] += solverIr.initialPositionsM[orig * 3 + 1];
        this.pos[d * 3 + 2] += solverIr.initialPositionsM[orig * 3 + 2];
        counts[d] += 1;
      }
      for (let d = 0; d < this.vertexCount; d += 1) {
        if (counts[d] > 1) {
          const inv = 1 / counts[d];
          this.pos[d * 3] *= inv;
          this.pos[d * 3 + 1] *= inv;
          this.pos[d * 3 + 2] *= inv;
        }
      }
    } else {
      this.pos.set(solverIr.initialPositionsM);
    }

    this.restPos3d = new Float64Array(this.pos);
    this.prevPos = new Float64Array(this.pos);
    this.inertiaTarget = new Float64Array(this.pos);
    this.vel = new Float64Array(this.vertexCount * 3);
    this.mass = new Float64Array(this.vertexCount);
    this.invMass = new Float64Array(this.vertexCount);
    this.panelIdOfVertex = new Int32Array(this.vertexCount);
    this.layerOrderOfVertex = new Int32Array(this.vertexCount);
    this.layerDelayOfVertex = new Float32Array(this.vertexCount);
    this.thicknessOfVertex = new Float32Array(this.vertexCount);
    this.frictionOfVertex = new Float32Array(this.vertexCount);
    this.dampingOfVertex = new Float32Array(this.vertexCount);
    this.contactStiffOfVertex = new Float64Array(this.vertexCount);
    this.isSeamVertex = new Uint8Array(this.vertexCount);
    this.contactActive = new Uint8Array(this.vertexCount);
    this.contactBodyIdx = new Int32Array(this.vertexCount);
    this.contactBodyIdx.fill(-1);
    this.contactVertDist = new Float32Array(this.vertexCount);
    this.contactPlaneNx = new Float64Array(this.vertexCount);
    this.contactPlaneNy = new Float64Array(this.vertexCount);
    this.contactPlaneNz = new Float64Array(this.vertexCount);
    this.contactPlaneOffset = new Float64Array(this.vertexCount);
    this.contactLocalPx = new Float64Array(this.vertexCount);
    this.contactLocalPy = new Float64Array(this.vertexCount);
    this.contactLocalPz = new Float64Array(this.vertexCount);
    this.contactLocalNx = new Float64Array(this.vertexCount);
    this.contactLocalNy = new Float64Array(this.vertexCount);
    this.contactLocalNz = new Float64Array(this.vertexCount);
    this.contactEffMargin = new Float64Array(this.vertexCount);
    this.parkedTailVertex = new Uint8Array(this.vertexCount);
    this.routedStrapVertexMask = new Uint8Array(this.vertexCount);
    this.foldedSlaveMask = new Uint8Array(this.vertexCount);
    this.foldedNormScratch = new Float64Array(this.vertexCount * 3);
    this.bondedAttachedMask = new Uint8Array(this.vertexCount);

    for (const m of mannequins) {
      this.colliders.push(buildFastMannequinCollider(m));
      this.colliderDynamicBodyIdx.push(-1);
    }
    if (mannequins.length > 0) {
      const m0 = mannequins[0];
      if (m0.species === 'canine') {
        this.bodyIsCanine = true;
        this.bodySpineY =
          m0.landmarks.cf_bust?.position.y ??
          (m0.colliderProxy.bounds.min.y + m0.colliderProxy.bounds.max.y) * 0.52;
      } else {
        const sh = m0.landmarks.shoulder_l?.position;
        if (sh) {
          this.bodyShoulderY = sh.y;
          this.bodyCenterZ = sh.z;
        }
      }
    }
    for (let fIdx = 0; fIdx < supportForms.length; fIdx += 1) {
      const f = supportForms[fIdx];
      const baseCollider = buildFastSupportFormCollider(f);
      const fc = f.collider;
      const restCenter: [number, number, number] =
        fc.kind === 'rounded-box-sdf' || fc.kind === 'tapered-box-sdf'
          ? [fc.center[0], fc.center[1], fc.center[2]]
          : [
              0.5 * (fc.bounds.min.x + fc.bounds.max.x),
              0.5 * (fc.bounds.min.y + fc.bounds.max.y),
              0.5 * (fc.bounds.min.z + fc.bounds.max.z),
            ];

      if (f.dynamics === 'dynamic') {
        const halfExtents: [number, number, number] =
          fc.kind === 'rounded-box-sdf'
            ? [fc.halfExtents[0], fc.halfExtents[1], fc.halfExtents[2]]
            : fc.kind === 'tapered-box-sdf'
              ? [
                  Math.max(fc.bottomHalfExtents[0], fc.topHalfExtents[0]),
                  fc.height * 0.5,
                  Math.max(fc.bottomHalfExtents[1], fc.topHalfExtents[1]),
                ]
              : [
                  0.5 * (fc.bounds.max.x - fc.bounds.min.x),
                  0.5 * (fc.bounds.max.y - fc.bounds.min.y),
                  0.5 * (fc.bounds.max.z - fc.bounds.min.z),
                ];
        const cornerRadius =
          fc.kind === 'rounded-box-sdf' || fc.kind === 'tapered-box-sdf' ? fc.radius : 0.006;
        const massKg = Math.max(0.05, f.massKg ?? 0.45);
        const w = 2 * halfExtents[0];
        const h = 2 * halfExtents[1];
        const d = 2 * halfExtents[2];
        const ixx = Math.max(1.5e-4, (massKg * (h * h + d * d)) / 12);
        const iyy = Math.max(1.5e-4, (massKg * (w * w + d * d)) / 12);
        const izz = Math.max(1.5e-4, (massKg * (w * w + h * h)) / 12);
        const bodyIdx = this.dynamicBodies.length;
        const colliderIdx = this.colliders.length;
        const rot = new Float64Array(9);
        const prevRot = new Float64Array(9);
        const body: DynamicRigidBody = {
          name: f.name,
          formIndex: fIdx,
          colliderIndex: colliderIdx,
          baseCollider,
          restCenter,
          halfExtents,
          cornerRadius,
          massKg,
          invMass: 1 / massKg,
          localInertia: [ixx, iyy, izz],
          pos: [restCenter[0], restCenter[1], restCenter[2]],
          prevPos: [restCenter[0], restCenter[1], restCenter[2]],
          inertiaPos: [restCenter[0], restCenter[1], restCenter[2]],
          vel: [0, 0, 0],
          quat: [0, 0, 0, 1],
          prevQuat: [0, 0, 0, 1],
          inertiaQuat: [0, 0, 0, 1],
          omega: [0, 0, 0],
          rot,
          prevRot,
          contactVerts: [],
          contactFaces: [],
        };
        quatToRotMatrix(body.quat, body.rot);
        quatToRotMatrix(body.prevQuat, body.prevRot);
        this.dynamicBodies.push(body);

        // World-space dynamic collider wrapper (O(1) local transform -> base SDF -> rotate normal back)
        const wrapped: FastCollider = {
          id: baseCollider.id,
          query(wx, wy, wz, out) {
            const R = body.rot;
            const dx = wx - body.pos[0];
            const dy = wy - body.pos[1];
            const dz = wz - body.pos[2];
            const lx = R[0] * dx + R[3] * dy + R[6] * dz + body.restCenter[0];
            const ly = R[1] * dx + R[4] * dy + R[7] * dz + body.restCenter[1];
            const lz = R[2] * dx + R[5] * dy + R[8] * dz + body.restCenter[2];
            if (!baseCollider.query(lx, ly, lz, out)) return false;
            const lnx = out.nx, lny = out.ny, lnz = out.nz;
            out.nx = R[0] * lnx + R[1] * lny + R[2] * lnz;
            out.ny = R[3] * lnx + R[4] * lny + R[5] * lnz;
            out.nz = R[6] * lnx + R[7] * lny + R[8] * lnz;
            return true;
          },
        };
        this.colliders.push(wrapped);
        this.colliderDynamicBodyIdx.push(bodyIdx);
      } else {
        this.staticFormMeta.push({ name: f.name, restCenter });
        this.colliders.push(baseCollider);
        this.colliderDynamicBodyIdx.push(-1);
      }
    }

    this.compileConstraints();
    this.buildAdjacencyCsr();
    this.buildContactTopology();

    // Ensure welded t=0 midpoints start strictly outside any curved collider (mannequin/form)
    if (hasWeld && (this.colliders.length > 0 || this.enableGroundPlane)) {
      this.enforceStrictColliderClearance();
      this.restPos3d.set(this.pos);
      this.prevPos.set(this.pos);
      this.inertiaTarget.set(this.pos);
    }

    // Build unified Closure-Routed EOL Sliding Ribbons, diagonal-folded mirrors, and `attach_to` patch couplings
    this.initRoutedStraps();
    this.initDiagonalFoldMirrors();
    this.initSurfaceAttachments();

    // Apply solver-agnostic fixture pins from SolverIR (e.g., hanging strap apex on hook)
    // AND build Long-Range Attachment (LRA) inextensible tethers along each pinned strap panel
    // so long hanging straps never suffer N^2 Gauss-Seidel bungee elongation!
    if (solverIr.pinnedVertices && solverIr.pinnedVertices.length > 0) {
      const specByName = new Map(solverIr.panels.map((p) => [p.panelName, p]));
      for (const group of solverIr.pinnedVertices) {
        const spec = specByName.get(group.panelName);
        if (!spec) continue;
        const pinnedLocal: number[] = [];
        for (const localIdx of group.localVertexIndices) {
          if (localIdx < 0 || localIdx >= spec.vertexCount) continue;
          const dof = this.dofOfVertex[spec.vertexOffset + localIdx];
          const anchorPos: [number, number, number] = [
            this.pos[dof * 3],
            this.pos[dof * 3 + 1],
            this.pos[dof * 3 + 2],
          ];
          this.defaultPinnedVertices.set(dof, anchorPos);
          this.pinnedVertices.set(dof, anchorPos);
          pinnedLocal.push(localIdx);
        }
        if (pinnedLocal.length > 0) {
          // Compute centroid of pinned hook in both 2D rest space and 3D world space
          let pin2x = 0, pin2y = 0, pin3x = 0, pin3y = 0, pin3z = 0;
          for (const li of pinnedLocal) {
            const orig = spec.vertexOffset + li;
            pin2x += solverIr.restCoordsMm[orig * 2];
            pin2y += solverIr.restCoordsMm[orig * 2 + 1];
            const d3 = this.dofOfVertex[orig] * 3;
            pin3x += this.pos[d3];
            pin3y += this.pos[d3 + 1];
            pin3z += this.pos[d3 + 2];
          }
          pin2x /= pinnedLocal.length;
          pin2y /= pinnedLocal.length;
          pin3x /= pinnedLocal.length;
          pin3y /= pinnedLocal.length;
          pin3z /= pinnedLocal.length;

          const strainAllow = Math.max(0.012, Math.min(0.03, spec.mechanics.workingStrainX));
          const kLra = 9000;
          for (let li = 0; li < spec.vertexCount; li += 1) {
            const orig = spec.vertexOffset + li;
            const dof = this.dofOfVertex[orig];
            if (this.pinnedVertices.has(dof)) continue;
            const d2Mm = Math.hypot(
              solverIr.restCoordsMm[orig * 2] - pin2x,
              solverIr.restCoordsMm[orig * 2 + 1] - pin2y,
            );
            if (d2Mm < 15) continue;
            const d3InitM = Math.hypot(
              this.pos[dof * 3] - pin3x,
              this.pos[dof * 3 + 1] - pin3y,
              this.pos[dof * 3 + 2] - pin3z,
            );
            // Unilateral max distance = max(2D material geodesic, 3D Stage-A distance) * (1 + workingStrain)
            const maxLenM = Math.max(d2Mm * 0.001, d3InitM) * (1 + strainAllow);
            const existing = this.lraTetherByVertex.get(dof);
            if (!existing || maxLenM < existing.maxLenM) {
              this.lraTetherByVertex.set(dof, {
                anchorX: pin3x,
                anchorY: pin3y,
                anchorZ: pin3z,
                maxLenM,
                kLra,
              });
            }
          }
        }
      }
    }

    this.lastTelemetry = {
      mode: this.mode,
      tick: 0,
      simTimeSeconds: 0,
      stitchProgress: 0,
      kineticEnergyJ: 0,
      potentialEnergyJ: 0,
      maxVelocityMs: 0,
      rmsVelocityMs: 0,
      activeContacts: 0,
      stepComputeMs: 0,
      iterationsPerFrame: this.substeps * this.iterations,
      converged: false,
    };
  }

  private compileConstraints(): void {
    const ir = this.solverIr;
    const panelIndexByName = new Map<string, number>();
    const panelMembraneE = new Float64Array(ir.panels.length);
    const panelBendD = new Float64Array(ir.panels.length);

    ir.panels.forEach((p, pIdx) => {
      panelIndexByName.set(p.panelName, pIdx);
      const mech = p.mechanics;
      const vStart = p.vertexOffset;
      const vEnd = vStart + p.vertexCount;

      // Orthotropic 2D membrane stiffness (N/m = Young's modulus * thickness)
      // Calibrated across silk/linen/denim/veg-tan leather from real thickness & complianceScale
      const thicknessRatio = Math.max(0.15, mech.thicknessM / 0.0018);
      const baseMembraneE =
        (1400 * (0.65 + 3.4 * thicknessRatio)) / Math.max(0.25, mech.complianceScale.stretch);
      const strainFactorX = Math.max(0.15, Math.min(2.5, 0.02 / Math.max(0.005, mech.workingStrainX)));
      const strainFactorY = Math.max(0.15, Math.min(2.5, 0.02 / Math.max(0.005, mech.workingStrainY)));
      const Eu = Math.max(250, Math.min(24000, baseMembraneE * strainFactorX));
      const Ev = Math.max(250, Math.min(24000, baseMembraneE * strainFactorY));
      const Gshear = Math.max(
        60,
        Math.min(10000, baseMembraneE / (2.8 * Math.max(0.3, mech.complianceScale.shear))),
      );
      panelMembraneE[pIdx] = 0.5 * (Eu + Ev);

      // Kirchhoff-Love plate bending rigidity D ~ t^3 / complianceScale.bend (N*m)
      // 1.8mm veg-tan leather -> D ~ 0.024 N*m (stands upright crisply)
      // 0.45mm linen -> D ~ 4.5e-6 N*m (natural soft drape)
      // Authored leathercraft reinforcements (salpa/bontex/texon/eva) add parallel laminate plate rigidity!
      const baseBendD =
        (0.024 * Math.pow(mech.thicknessM / 0.0018, 3)) / Math.max(0.15, mech.complianceScale.bend);
      const reinf = mech.reinforcement;
      const compositeBendD = reinf
        ? baseBendD * reinf.bendMultiplier + reinf.addedBendModulusNm
        : baseBendD;
      const bendModulusD = Math.max(4e-7, Math.min(reinf ? 0.38 : 0.09, compositeBendD));
      panelBendD[pIdx] = bendModulusD;

      // Physical Rayleigh damping time constant (s): slightly higher for leather than silk
      const betaM = (0.0022 + 0.0018 * Math.min(1.5, thicknessRatio)) * this.dampingScale;
      const betaB = (0.0025 + 0.002 * Math.min(1.5, thicknessRatio)) * this.dampingScale;

      // Contact penalty stiffness scaled smoothly to panel membrane stiffness (C1 quadratic penalty)
      // Moderate stiffness (~2.5x membrane E) equilibrates at ~0.05-0.15mm depth with exact physical normal force & zero chatter
      const contactK = Math.max(1800, Math.min(35000, 2.5 * panelMembraneE[pIdx]));

      const pLayerOrder = p.layerOrder ?? 0;
      if (pLayerOrder > this.maxLayerOrder) this.maxLayerOrder = pLayerOrder;
      for (let v = vStart; v < vEnd; v += 1) {
        const d = this.dofOfVertex[v];
        this.panelIdOfVertex[d] = pIdx;
        if (pLayerOrder > this.layerOrderOfVertex[d]) {
          this.layerOrderOfVertex[d] = pLayerOrder;
        }
        this.thicknessOfVertex[d] = Math.max(this.thicknessOfVertex[d], mech.thicknessM);
        this.frictionOfVertex[d] =
          this.frictionOfVertex[d] > 0
            ? 0.5 * (this.frictionOfVertex[d] + mech.frictionCoefficient)
            : mech.frictionCoefficient;
        this.dampingOfVertex[d] =
          this.dampingOfVertex[d] > 0
            ? 0.5 * (this.dampingOfVertex[d] + mech.damping)
            : mech.damping;
        this.contactStiffOfVertex[d] = Math.max(this.contactStiffOfVertex[d], contactK);
      }

      const cosG = Math.cos(mech.grainAngleRad);
      const sinG = Math.sin(mech.grainAngleRad);
      const rho = Math.max(0.06, mech.arealDensityKgM2);

      // 1. Orthotropic Baraff-Witkin 2D membrane triangles + lumped vertex mass
      // Uses original per-panel 2D restCoordsMm for exact undeformed metric while assembling onto welded 3D DOFs!
      const tStart = p.triangleOffset;
      const tEnd = tStart + p.triangleCount;
      const triAreas = new Float64Array(p.triangleCount);

      for (let t = tStart; t < tEnd; t += 1) {
        const orig0 = ir.triangles[t * 3];
        const orig1 = ir.triangles[t * 3 + 1];
        const orig2 = ir.triangles[t * 3 + 2];

        const x0 = ir.restCoordsMm[orig0 * 2] * 0.001;
        const y0 = ir.restCoordsMm[orig0 * 2 + 1] * 0.001;
        const x1 = ir.restCoordsMm[orig1 * 2] * 0.001;
        const y1 = ir.restCoordsMm[orig1 * 2 + 1] * 0.001;
        const x2 = ir.restCoordsMm[orig2 * 2] * 0.001;
        const y2 = ir.restCoordsMm[orig2 * 2 + 1] * 0.001;

        const u0 = x0 * cosG + y0 * sinG;
        const v0 = -x0 * sinG + y0 * cosG;
        const du1 = x1 * cosG + y1 * sinG - u0;
        const dv1 = -x1 * sinG + y1 * cosG - v0;
        const du2 = x2 * cosG + y2 * sinG - u0;
        const dv2 = -x2 * sinG + y2 * cosG - v0;

        const det = du1 * dv2 - du2 * dv1;
        const area = Math.abs(det) * 0.5;
        triAreas[t - tStart] = area;
        if (area < 1e-10) continue;

        const i0 = this.dofOfVertex[orig0];
        const i1 = this.dofOfVertex[orig1];
        const i2 = this.dofOfVertex[orig2];
        if (i0 === i1 || i1 === i2 || i2 === i0) continue;

        const mTriThird = (area * rho) / 3;
        this.mass[i0] += mTriThird;
        this.mass[i1] += mTriThird;
        this.mass[i2] += mTriThird;

        const invDet = 1 / det;
        const a = dv2 * invDet;
        const b = -du2 * invDet;
        const c = -dv1 * invDet;
        const d = du1 * invDet;

        this.membraneTris.push({
          i0,
          i1,
          i2,
          su0: -(a + c),
          su1: a,
          su2: c,
          sv0: -(b + d),
          sv1: b,
          sv2: d,
          restAreaM2: area,
          ku: Eu * area,
          kv: Ev * area,
          ks: Gshear * area,
          betaM,
          cuPrev: 0,
          cvPrev: 0,
          cuvPrev: 0,
        });
      }

      // 2. Bergou et al. (SIGGRAPH 2006) Quadratic Isometric Bending hinges (exact cotangent stencil)
      // For genuinely molded/creased leather bag panels in Stage A (e.g., U-gusset bends or 180° over-top flaps
      // where Stage-A dihedral |theta0| > 12.6°), leather takes a permanent molded set: replace flat-rest
      // Bergou spring-back with a rotation-invariant molded-angle rest-chord hinge (v2 <-> v3) so molded
      // U-gussets and flaps hold their crafted curvature instead of catapulting flat!
      const isFoldedBag = ir.arrangementMode === 'seam-graph-fold';
      // Collect sewn `tri_glide` Box-X mounting patches on this panel so their local hinges carry
      // realistic double-layer + cast-brass frame bending stiffness (prevents taco-creasing under cinch load!).
      const triGlidePads = (ir.closures ?? []).filter(
        (cl) =>
          cl.kind === 'tri_glide' &&
          cl.panelB === p.panelName &&
          cl.localXB !== undefined &&
          cl.localYB !== undefined,
      );
      for (const h of p.hinges) {
        const origV0 = vStart + h.edge[0];
        const origV1 = vStart + h.edge[1];
        const origV2 = vStart + h.opposite[0];
        const origV3 = vStart + h.opposite[1];

        const x0 = ir.restCoordsMm[origV0 * 2] * 0.001;
        const y0 = ir.restCoordsMm[origV0 * 2 + 1] * 0.001;
        const x1 = ir.restCoordsMm[origV1 * 2] * 0.001;
        const y1 = ir.restCoordsMm[origV1 * 2 + 1] * 0.001;
        const x2 = ir.restCoordsMm[origV2 * 2] * 0.001;
        const y2 = ir.restCoordsMm[origV2 * 2 + 1] * 0.001;
        const x3 = ir.restCoordsMm[origV3 * 2] * 0.001;
        const y3 = ir.restCoordsMm[origV3 * 2 + 1] * 0.001;

        const v0 = this.dofOfVertex[origV0];
        const v1 = this.dofOfVertex[origV1];
        const v2 = this.dofOfVertex[origV2];
        const v3 = this.dofOfVertex[origV3];
        if (v0 === v1 || v0 === v2 || v0 === v3 || v1 === v2 || v1 === v3 || v2 === v3) continue;

        if (isFoldedBag) {
          const p0x = this.pos[v0 * 3];
          const p0y = this.pos[v0 * 3 + 1];
          const p0z = this.pos[v0 * 3 + 2];
          const eX = this.pos[v1 * 3] - p0x;
          const eY = this.pos[v1 * 3 + 1] - p0y;
          const eZ = this.pos[v1 * 3 + 2] - p0z;
          const aX = this.pos[v2 * 3] - p0x;
          const aY = this.pos[v2 * 3 + 1] - p0y;
          const aZ = this.pos[v2 * 3 + 2] - p0z;
          const bX = this.pos[v3 * 3] - p0x;
          const bY = this.pos[v3 * 3 + 1] - p0y;
          const bZ = this.pos[v3 * 3 + 2] - p0z;
          // Outward normals of tri (v0,v1,v2) and tri (v1,v0,v3)
          const n1x = eY * aZ - eZ * aY;
          const n1y = eZ * aX - eX * aZ;
          const n1z = eX * aY - eY * aX;
          const n2x = bY * eZ - bZ * eY;
          const n2y = bZ * eX - bX * eZ;
          const n2z = bX * eY - bY * eX;
          const l1 = Math.hypot(n1x, n1y, n1z);
          const l2 = Math.hypot(n2x, n2y, n2z);
          if (l1 > 1e-10 && l2 > 1e-10) {
            const cosTheta = Math.max(
              -1,
              Math.min(1, (n1x * n2x + n1y * n2y + n1z * n2z) / (l1 * l2)),
            );
            // |cos(12.6 deg)| ~ 0.976: genuinely curved/molded leather bend (U-gusset, flap fold, strap bend),
            // ignoring both +1 and -1 coplanar flat triangles regardless of triangle winding!
            if (Math.abs(cosTheta) < 0.976) {
              const restChordM = Math.hypot(
                this.pos[v2 * 3] - this.pos[v3 * 3],
                this.pos[v2 * 3 + 1] - this.pos[v3 * 3 + 1],
                this.pos[v2 * 3 + 2] - this.pos[v3 * 3 + 2],
              );
              const areaSum = (triAreas[h.triangles[0]] ?? 2e-4) + (triAreas[h.triangles[1]] ?? 2e-4);
              if (restChordM > 0.004) {
                // Reinforced structural bends (e.g. salpa U-gusset) hold crisp molded curvature;
                // supple unreinforced flaps drape naturally onto clasps instead of springing open!
                const moldGain = reinf ? 2.2 : 0.35;
                const moldMax = reinf ? 260 : 45;
                const kMold = Math.max(
                  1.0,
                  Math.min(moldMax, (moldGain * bendModulusD) / Math.max(1e-4, areaSum)),
                );
                this.seamFoldSprings.push({
                  vA: v2,
                  vB: v3,
                  restChordM,
                  kFold: kMold,
                  betaFold: betaB,
                  cPrev: 0,
                });
              }
              continue;
            }
          }
        }

        const e0x = x1 - x0;
        const e0y = y1 - y0;
        const e1x = x2 - x0;
        const e1y = y2 - y0;
        const e2x = x3 - x0;
        const e2y = y3 - y0;
        const e3x = x2 - x1;
        const e3y = y2 - y1;
        const e4x = x3 - x1;
        const e4y = y3 - y1;

        const cotAngle = (ax: number, ay: number, bx: number, by: number): number | null => {
          const cross = Math.abs(ax * by - ay * bx);
          if (cross < 1e-10) return null;
          return (ax * bx + ay * by) / cross;
        };

        const cot1 = cotAngle(e0x, e0y, e1x, e1y);
        const cot2 = cotAngle(e0x, e0y, e2x, e2y);
        const cot3 = cotAngle(-e0x, -e0y, e3x, e3y);
        const cot4 = cotAngle(-e0x, -e0y, e4x, e4y);
        if (cot1 === null || cot2 === null || cot3 === null || cot4 === null) continue;
        // Skip near-collinear sliver hinges (< ~3 deg) rather than clamping cotangents
        // (clamping individual cotangents breaks sum(c_r * x_r) = 0 on flat panels!)
        if (
          Math.abs(cot1) > 18 ||
          Math.abs(cot2) > 18 ||
          Math.abs(cot3) > 18 ||
          Math.abs(cot4) > 18
        ) {
          continue;
        }

        const c0 = cot3 + cot4;
        const c1 = cot1 + cot2;
        const c2 = -(cot1 + cot3);
        const c3 = -(cot2 + cot4);
        const areaSum = (triAreas[h.triangles[0]] ?? 2e-4) + (triAreas[h.triangles[1]] ?? 2e-4);
        let padBendBoost = 1;
        if (triGlidePads.length > 0) {
          const midXMm = (x0 + x1) * 500;
          const midYMm = (y0 + y1) * 500;
          for (const pad of triGlidePads) {
            const dMm = Math.hypot(midXMm - (pad.localXB ?? 0), midYMm - (pad.localYB ?? 0));
            const padRadMm = Math.max(28, ((pad.barWidthMm ?? 46) * 0.65));
            if (dMm <= padRadMm) {
              padBendBoost = Math.max(padBendBoost, 8.0);
            }
          }
        }
        const rawKIso = (3 * bendModulusD * padBendBoost) / Math.max(1e-10, areaSum);
        // Keep Hessian diagonal kIso * c_r^2 well-conditioned on sharp boundary corner triangles
        // by scaling kIso uniformly (preserves exact flat-plane nullspace sum(c_r * x_r) == 0!).
        const maxC2 = Math.max(c0 * c0, c1 * c1, c2 * c2, c3 * c3, 1);
        const maxDiagK = Math.max(1800, 1.5 * panelMembraneE[pIdx]);
        const kIso = Math.min(rawKIso, maxDiagK / maxC2);

        this.hinges.push({
          v0,
          v1,
          v2,
          v3,
          c0,
          c1,
          c2,
          c3,
          kIso,
          betaB,
          qxPrev: 0,
          qyPrev: 0,
          qzPrev: 0,
        });
      }

      // 3. Dart V-Slit AVBD Zippers (skipped when topologically welded into shared DOFs -> 0.00 mm gap!)
      const dartBaseMu = Math.max(5500, Math.min(48000, 5.2 * panelMembraneE[pIdx]));
      for (const slit of p.dartSlits) {
        const count = Math.min(slit.leftLegVertices.length, slit.rightLegVertices.length);
        for (let k = 0; k < count; k += 1) {
          const vL = this.dofOfVertex[vStart + slit.leftLegVertices[k]];
          const vR = this.dofOfVertex[vStart + slit.rightLegVertices[k]];
          if (vL === vR) {
            this.isSeamVertex[vL] = 1;
            continue;
          }
          const d0 = Math.hypot(
            this.pos[vR * 3] - this.pos[vL * 3],
            this.pos[vR * 3 + 1] - this.pos[vL * 3 + 1],
            this.pos[vR * 3 + 2] - this.pos[vL * 3 + 2],
          );
          this.dartPairs.push({
            vLeft: vL,
            vRight: vR,
            initialDistM: d0,
            orderFrac: count > 1 ? k / (count - 1) : 1,
            baseMu: dartBaseMu,
            mu: dartBaseMu,
            lx: 0,
            ly: 0,
            lz: 0,
          });
        }
      }
    });

    // 3b. Couple surface-mounted physical point masses (ornaments, brass badges, brooches)
    // via barycentric mass lumping onto their anchored panel triangle DOFs.
    if (this.pointMasses.length > 0) {
      const panelByNameForMass = new Map(ir.panels.map((p) => [p.panelName, p]));
      for (const pm of this.pointMasses) {
        const clampedMass = Math.max(0, Math.min(0.5, pm.massKg));
        if (clampedMass <= 1e-6) continue;
        const spec = panelByNameForMass.get(pm.panelName);
        if (!spec || spec.triangleCount <= 0) continue;

        let bestTri = -1;
        let bestW0 = 1 / 3;
        let bestW1 = 1 / 3;
        let bestW2 = 1 / 3;
        let bestDistSq = Number.POSITIVE_INFINITY;
        const tStart = spec.triangleOffset;
        const tEnd = tStart + spec.triangleCount;

        for (let t = tStart; t < tEnd; t += 1) {
          const o0 = ir.triangles[t * 3];
          const o1 = ir.triangles[t * 3 + 1];
          const o2 = ir.triangles[t * 3 + 2];
          const x0 = ir.restCoordsMm[o0 * 2];
          const y0 = ir.restCoordsMm[o0 * 2 + 1];
          const x1 = ir.restCoordsMm[o1 * 2];
          const y1 = ir.restCoordsMm[o1 * 2 + 1];
          const x2 = ir.restCoordsMm[o2 * 2];
          const y2 = ir.restCoordsMm[o2 * 2 + 1];

          const d00 = (x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0);
          const d01 = (x1 - x0) * (x2 - x0) + (y1 - y0) * (y2 - y0);
          const d11 = (x2 - x0) * (x2 - x0) + (y2 - y0) * (y2 - y0);
          const d20 = (pm.localXMm - x0) * (x1 - x0) + (pm.localYMm - y0) * (y1 - y0);
          const d21 = (pm.localXMm - x0) * (x2 - x0) + (pm.localYMm - y0) * (y2 - y0);
          const denom = d00 * d11 - d01 * d01;
          if (Math.abs(denom) < 1e-10) continue;

          const b1 = (d11 * d20 - d01 * d21) / denom;
          const b2 = (d00 * d21 - d01 * d20) / denom;
          const b0 = 1 - b1 - b2;
          if (b0 >= -1e-4 && b1 >= -1e-4 && b2 >= -1e-4) {
            const c0 = Math.max(0, b0);
            const c1 = Math.max(0, b1);
            const c2 = Math.max(0, b2);
            const s = c0 + c1 + c2 || 1;
            bestTri = t;
            bestW0 = c0 / s;
            bestW1 = c1 / s;
            bestW2 = c2 / s;
            bestDistSq = 0;
            break;
          }
          const c0 = Math.max(0, b0);
          const c1 = Math.max(0, b1);
          const c2 = Math.max(0, b2);
          const s = c0 + c1 + c2 || 1;
          const nb0 = c0 / s;
          const nb1 = c1 / s;
          const nb2 = c2 / s;
          const cx = nb0 * x0 + nb1 * x1 + nb2 * x2;
          const cy = nb0 * y0 + nb1 * y1 + nb2 * y2;
          const d2 = (pm.localXMm - cx) * (pm.localXMm - cx) + (pm.localYMm - cy) * (pm.localYMm - cy);
          if (d2 < bestDistSq) {
            bestDistSq = d2;
            bestTri = t;
            bestW0 = nb0;
            bestW1 = nb1;
            bestW2 = nb2;
          }
        }

        if (bestTri >= 0) {
          const d0 = this.dofOfVertex[ir.triangles[bestTri * 3]];
          const d1 = this.dofOfVertex[ir.triangles[bestTri * 3 + 1]];
          const d2 = this.dofOfVertex[ir.triangles[bestTri * 3 + 2]];
          // Blend 75% exact barycentric + 25% triangle uniform so heavy brooches produce
          // a smooth, natural gravity pocket without single-vertex spikes.
          const sw0 = 0.75 * bestW0 + 0.25 / 3;
          const sw1 = 0.75 * bestW1 + 0.25 / 3;
          const sw2 = 0.75 * bestW2 + 0.25 / 3;
          this.mass[d0] += clampedMass * sw0;
          this.mass[d1] += clampedMass * sw1;
          this.mass[d2] += clampedMass * sw2;
        }
      }
    }

    for (let i = 0; i < this.vertexCount; i += 1) {
      this.invMass[i] = this.mass[i] > 1e-10 ? 1 / this.mass[i] : 0;
    }

    // 4. Arc-Length Barycentric AVBD Seam Zippers (for non-welded interior/lap seams)
    const panelByName = new Map(ir.panels.map((p) => [p.panelName, p]));
    for (const sz of ir.seamZippers) {
      const pA = panelByName.get(sz.panelA);
      const pB = panelByName.get(sz.panelB);
      if (!pA || !pB) continue;

      const idxA = panelIndexByName.get(sz.panelA)!;
      const idxB = panelIndexByName.get(sz.panelB)!;
      this.seamConnectedPanels.add(idxA < idxB ? idxA * 1024 + idxB : idxB * 1024 + idxA);

      const isLap = sz.construction === 'lap';
      const isZipper = sz.seamType === 'zipper';
      const targetGapM = isZipper
        ? 0.005
        : isLap
          ? (pA.mechanics.thicknessM + pB.mechanics.thicknessM) * 0.55
          : 0;
      const avgE = 0.5 * (panelMembraneE[idxA] + panelMembraneE[idxB]);
      const seamBaseMu = Math.max(
        2200,
        Math.min(36000, (isZipper ? 4.4 : sz.construction === 'free' ? 2.0 : 3.8) * avgE),
      );

      for (const pair of sz.pairs) {
        const tA = (pA.triangleOffset + pair.triA) * 3;
        const tB = (pB.triangleOffset + pair.triB) * 3;
        if (tA + 2 >= ir.triangles.length || tB + 2 >= ir.triangles.length) continue;

        const a0 = this.dofOfVertex[ir.triangles[tA]];
        const a1 = this.dofOfVertex[ir.triangles[tA + 1]];
        const a2 = this.dofOfVertex[ir.triangles[tA + 2]];
        const b0 = this.dofOfVertex[ir.triangles[tB]];
        const b1 = this.dofOfVertex[ir.triangles[tB + 1]];
        const b2 = this.dofOfVertex[ir.triangles[tB + 2]];

        const [wa0, wa1, wa2] = pair.baryA;
        const [wb0, wb1, wb2] = pair.baryB;
        if (pA.layerOrder !== pB.layerOrder) {
          // Cross-layer sewn overlap (e.g. turned-down collar `layerOrder=1` over coat back `layerOrder=0`):
          // tag ONLY true seam-edge vertices (`weight > 1e-4`) so interior row-1 vertices of the
          // outer layer still receive full cloth-over-cloth loft above the inner layer!
          if (wa0 > 1e-4) this.isSeamVertex[a0] = 1;
          if (wa1 > 1e-4) this.isSeamVertex[a1] = 1;
          if (wa2 > 1e-4) this.isSeamVertex[a2] = 1;
          if (wb0 > 1e-4) this.isSeamVertex[b0] = 1;
          if (wb1 > 1e-4) this.isSeamVertex[b1] = 1;
          if (wb2 > 1e-4) this.isSeamVertex[b2] = 1;
        } else {
          this.isSeamVertex[a0] = 1;
          this.isSeamVertex[a1] = 1;
          this.isSeamVertex[a2] = 1;
          this.isSeamVertex[b0] = 1;
          this.isSeamVertex[b1] = 1;
          this.isSeamVertex[b2] = 1;
        }

        if (sz.welded) continue;
        const ax = wa0 * this.pos[a0 * 3] + wa1 * this.pos[a1 * 3] + wa2 * this.pos[a2 * 3];
        const ay = wa0 * this.pos[a0 * 3 + 1] + wa1 * this.pos[a1 * 3 + 1] + wa2 * this.pos[a2 * 3 + 1];
        const az = wa0 * this.pos[a0 * 3 + 2] + wa1 * this.pos[a1 * 3 + 2] + wa2 * this.pos[a2 * 3 + 2];
        const bx = wb0 * this.pos[b0 * 3] + wb1 * this.pos[b1 * 3] + wb2 * this.pos[b2 * 3];
        const by = wb0 * this.pos[b0 * 3 + 1] + wb1 * this.pos[b1 * 3 + 1] + wb2 * this.pos[b2 * 3 + 1];
        const bz = wb0 * this.pos[b0 * 3 + 2] + wb1 * this.pos[b1 * 3 + 2] + wb2 * this.pos[b2 * 3 + 2];

        const hasNormalOffset = Boolean(sz.normalOffsetM && sz.normalOffsetM > 1e-6);
        let pairNormalSignB: 1 | -1 | undefined;
        let pairInitialDistM = Math.hypot(bx - ax, by - ay, bz - az);
        let pairTargetGapM = targetGapM;
        if (hasNormalOffset && sz.normalOffsetM) {
          const b03 = b0 * 3, b13 = b1 * 3, b23 = b2 * 3;
          const e1x = this.pos[b13] - this.pos[b03];
          const e1y = this.pos[b13 + 1] - this.pos[b03 + 1];
          const e1z = this.pos[b13 + 2] - this.pos[b03 + 2];
          const e2x = this.pos[b23] - this.pos[b03];
          const e2y = this.pos[b23 + 1] - this.pos[b03 + 1];
          const e2z = this.pos[b23 + 2] - this.pos[b03 + 2];
          let nbx = e1y * e2z - e1z * e2y;
          let nby = e1z * e2x - e1x * e2z;
          let nbz = e1x * e2y - e1y * e2x;
          const nLen = Math.hypot(nbx, nby, nbz);
          if (nLen > 1e-10) {
            nbx /= nLen;
            nby /= nLen;
            nbz /= nLen;
            const dotAB = nbx * (ax - bx) + nby * (ay - by) + nbz * (az - bz);
            pairNormalSignB =
              Math.abs(dotAB) > 1e-5 ? (dotAB >= 0 ? 1 : -1) : (sz.normalSignB ?? 1);
            const tx = bx + pairNormalSignB * nbx * sz.normalOffsetM;
            const ty = by + pairNormalSignB * nby * sz.normalOffsetM;
            const tz = bz + pairNormalSignB * nbz * sz.normalOffsetM;
            pairInitialDistM = Math.hypot(ax - tx, ay - ty, az - tz);
            pairTargetGapM = 0;
          }
        }

        this.seamPairs.push({
          seamName: sz.seamName,
          a0,
          a1,
          a2,
          wa0,
          wa1,
          wa2,
          b0,
          b1,
          b2,
          wb0,
          wb1,
          wb2,
          initialDistM: pairInitialDistM,
          targetGapM: pairTargetGapM,
          baseMu: seamBaseMu,
          mu: seamBaseMu,
          lx: 0,
          ly: 0,
          lz: 0,
          ...(hasNormalOffset && pairNormalSignB !== undefined
            ? { normalOffsetM: sz.normalOffsetM, normalSignB: pairNormalSignB }
            : {}),
        });
      }
    }

    // Sequential multi-layer release delay (`lOrder * 0.24s`) applies ONLY to separate unjoined outer
    // garments (e.g. waistcoat over shirt); sewn outer layers (e.g. turn-down collar stitched to coat_body)
    // stay active at `t = 0` alongside their host panel so the shared seam never stretches while still
    // keeping strict one-way outer-over-inner V-T separation!
    if (this.maxLayerOrder > 0) {
      const panelLayer = ir.panels.map((p) => p.layerOrder ?? 0);
      const panelDelayed = new Uint8Array(ir.panels.length);
      for (let pIdx = 0; pIdx < ir.panels.length; pIdx += 1) {
        const lO = panelLayer[pIdx];
        if (lO <= 0) continue;
        let joinedToInner = false;
        for (let other = 0; other < ir.panels.length; other += 1) {
          if (panelLayer[other] < lO) {
            const pk = pIdx < other ? pIdx * 1024 + other : other * 1024 + pIdx;
            if (this.seamConnectedPanels.has(pk)) {
              joinedToInner = true;
              break;
            }
          }
        }
        if (!joinedToInner) {
          panelDelayed[pIdx] = 1;
          if (lO > this.maxDelayedLayerOrder) this.maxDelayedLayerOrder = lO;
        }
      }
      for (let i = 0; i < this.vertexCount; i += 1) {
        const pIdx = this.panelIdOfVertex[i];
        const lO = this.layerOrderOfVertex[i];
        this.layerDelayOfVertex[i] = lO > 0 && panelDelayed[pIdx] ? lO * 0.24 : 0;
      }
    }

    // 5. Inter-Panel Structural Seam Corner Fold Springs (turned_inside / corner seams on 3D-folded bags)
    // Physically models the double-layer turned & saddle-stitched leather seam allowance rib that resists
    // 90° box-corner parallelogram collapse without ever fighting the seam zipper (zero-gap rest chord d0).
    if (ir.arrangementMode === 'seam-graph-fold') {
      const seenFoldPairs = new Set<string>();
      const findInteriorLeverVertex = (
        spec: (typeof ir.panels)[number],
        sx: number,
        sy: number,
        szPos: number,
        tx: number,
        ty: number,
        tz: number,
      ): { dof: number; ux: number; uy: number; uz: number; r: number } | null => {
        let bestDof = -1;
        let bestScore = Number.POSITIVE_INFINITY;
        let bestUx = 0;
        let bestUy = 0;
        let bestUz = 0;
        let bestR = 0;
        const targetR = 0.036;
        for (let v = spec.vertexOffset; v < spec.vertexOffset + spec.vertexCount; v += 1) {
          const dof = this.dofOfVertex[v];
          const d3 = dof * 3;
          const ux = this.pos[d3] - sx;
          const uy = this.pos[d3 + 1] - sy;
          const uz = this.pos[d3 + 2] - szPos;
          const r = Math.hypot(ux, uy, uz);
          if (r < 0.013 || r > 0.085) continue;
          const tProj = Math.abs(ux * tx + uy * ty + uz * tz);
          if (tProj > r * 0.58) continue;
          const score = Math.abs(r - targetR) + 0.9 * tProj;
          if (score < bestScore) {
            bestScore = score;
            bestDof = dof;
            bestUx = ux;
            bestUy = uy;
            bestUz = uz;
            bestR = r;
          }
        }
        return bestDof >= 0 ? { dof: bestDof, ux: bestUx, uy: bestUy, uz: bestUz, r: bestR } : null;
      };

      for (const sz of ir.seamZippers) {
        if (sz.construction !== 'turned_inside' && sz.construction !== 'corner') continue;
        const pA = panelByName.get(sz.panelA);
        const pB = panelByName.get(sz.panelB);
        if (!pA || !pB || sz.pairs.length < 2) continue;

        const idxA = panelIndexByName.get(sz.panelA)!;
        const idxB = panelIndexByName.get(sz.panelB)!;
        const maxThick = Math.max(pA.mechanics.thicknessM, pB.mechanics.thicknessM);
        const avgBendD = 0.5 * (panelBendD[idxA] + panelBendD[idxB]);
        if (maxThick < 0.0009 && avgBendD < 0.002) continue;

        // Effective folded seam flange rigidity: laminate bending + 2-layer turned allowance rib
        const flangeRibD = 0.008 * Math.pow(maxThick / 0.0013, 3);
        const effSeamD = Math.max(avgBendD, flangeRibD);
        const meanLenM = 0.5 * (sz.lengthAMm + sz.lengthBMm) * 0.001;
        const pairSpacingM = meanLenM / Math.max(1, sz.pairs.length - 1);

        // Precompute Stage-A 3D seam points for tangent estimation
        const seamPtsA: Array<[number, number, number]> = [];
        const seamPtsB: Array<[number, number, number]> = [];
        for (const pair of sz.pairs) {
          const tA = (pA.triangleOffset + pair.triA) * 3;
          const tB = (pB.triangleOffset + pair.triB) * 3;
          if (tA + 2 >= ir.triangles.length || tB + 2 >= ir.triangles.length) {
            seamPtsA.push([0, 0, 0]);
            seamPtsB.push([0, 0, 0]);
            continue;
          }
          const a0 = this.dofOfVertex[ir.triangles[tA]] * 3;
          const a1 = this.dofOfVertex[ir.triangles[tA + 1]] * 3;
          const a2 = this.dofOfVertex[ir.triangles[tA + 2]] * 3;
          const b0 = this.dofOfVertex[ir.triangles[tB]] * 3;
          const b1 = this.dofOfVertex[ir.triangles[tB + 1]] * 3;
          const b2 = this.dofOfVertex[ir.triangles[tB + 2]] * 3;
          const [wa0, wa1, wa2] = pair.baryA;
          const [wb0, wb1, wb2] = pair.baryB;
          seamPtsA.push([
            wa0 * this.pos[a0] + wa1 * this.pos[a1] + wa2 * this.pos[a2],
            wa0 * this.pos[a0 + 1] + wa1 * this.pos[a1 + 1] + wa2 * this.pos[a2 + 1],
            wa0 * this.pos[a0 + 2] + wa1 * this.pos[a1 + 2] + wa2 * this.pos[a2 + 2],
          ]);
          seamPtsB.push([
            wb0 * this.pos[b0] + wb1 * this.pos[b1] + wb2 * this.pos[b2],
            wb0 * this.pos[b0 + 1] + wb1 * this.pos[b1 + 1] + wb2 * this.pos[b2 + 1],
            wb0 * this.pos[b0 + 2] + wb1 * this.pos[b1 + 2] + wb2 * this.pos[b2 + 2],
          ]);
        }

        const nPairs = seamPtsA.length;
        for (let k = 0; k < nPairs; k += 1) {
          const prev = seamPtsA[Math.max(0, k - 1)];
          const next = seamPtsA[Math.min(nPairs - 1, k + 1)];
          let tx = next[0] - prev[0];
          let ty = next[1] - prev[1];
          let tz = next[2] - prev[2];
          const tLen = Math.hypot(tx, ty, tz);
          if (tLen < 1e-6) continue;
          tx /= tLen;
          ty /= tLen;
          tz /= tLen;

          const pSa = seamPtsA[k];
          const pSb = seamPtsB[k];
          const leverA = findInteriorLeverVertex(pA, pSa[0], pSa[1], pSa[2], tx, ty, tz);
          const leverB = findInteriorLeverVertex(pB, pSb[0], pSb[1], pSb[2], tx, ty, tz);
          if (!leverA || !leverB || leverA.dof === leverB.dof) continue;

          const cosAng =
            (leverA.ux * leverB.ux + leverA.uy * leverB.uy + leverA.uz * leverB.uz) /
            (leverA.r * leverB.r);
          // Only brace genuinely folded corners (> ~44° dihedral, never flat co-directional overlaps)
          if (cosAng > 0.72) continue;

          // Zero-seam-gap rest chord d0 = ||uA - uB|| so corner brace never fights the closed seam zipper!
          const restChordM = Math.hypot(
            leverA.ux - leverB.ux,
            leverA.uy - leverB.uy,
            leverA.uz - leverB.uz,
          );
          if (restChordM < 0.014) continue;

          const lo = Math.min(leverA.dof, leverB.dof);
          const hi = Math.max(leverA.dof, leverB.dof);
          const key = `${lo}:${hi}`;
          if (seenFoldPairs.has(key)) continue;
          seenFoldPairs.add(key);

          const rEff = 0.5 * (leverA.r + leverB.r);
          const spacingScale = Math.max(0.5, Math.min(2.0, pairSpacingM / 0.02));
          const kFold = Math.max(
            32,
            Math.min(720, (11 * effSeamD * spacingScale) / Math.max(5e-4, rEff * rEff)),
          );
          this.seamFoldSprings.push({
            vA: leverA.dof,
            vB: leverB.dof,
            restChordM,
            kFold,
            betaFold: 0.0038 * this.dampingScale,
            cPrev: 0,
          });
        }
      }
    }

    // 6. First-Class Paired Bag Closures (`turn_lock` / `magnetic_snap`)
    // Locks in-plane alignment + exact outward normal standoff (pA == pB + restGapM * nB),
    // supporting Interactive drag-to-unlatch above `holdingForceN` and auto-snap within `captureRadiusM`!
    if (ir.closures && ir.closures.length > 0) {
      for (const cl of ir.closures) {
        const pA = panelByName.get(cl.panelA);
        const pB = panelByName.get(cl.panelB);
        if (!pA || !pB) continue;
        const tA = (pA.triangleOffset + cl.triA) * 3;
        const tB = (pB.triangleOffset + cl.triB) * 3;
        if (tA + 2 >= ir.triangles.length || tB + 2 >= ir.triangles.length) continue;

        const a0 = this.dofOfVertex[ir.triangles[tA]];
        const a1 = this.dofOfVertex[ir.triangles[tA + 1]];
        const a2 = this.dofOfVertex[ir.triangles[tA + 2]];
        const b0 = this.dofOfVertex[ir.triangles[tB]];
        const b1 = this.dofOfVertex[ir.triangles[tB + 1]];
        const b2 = this.dofOfVertex[ir.triangles[tB + 2]];
        const [wa0, wa1, wa2] = cl.baryA;
        const [wb0, wb1, wb2] = cl.baryB;

        const ax = wa0 * this.pos[a0 * 3] + wa1 * this.pos[a1 * 3] + wa2 * this.pos[a2 * 3];
        const ay = wa0 * this.pos[a0 * 3 + 1] + wa1 * this.pos[a1 * 3 + 1] + wa2 * this.pos[a2 * 3 + 1];
        const az = wa0 * this.pos[a0 * 3 + 2] + wa1 * this.pos[a1 * 3 + 2] + wa2 * this.pos[a2 * 3 + 2];
        const bx = wb0 * this.pos[b0 * 3] + wb1 * this.pos[b1 * 3] + wb2 * this.pos[b2 * 3];
        const by = wb0 * this.pos[b0 * 3 + 1] + wb1 * this.pos[b1 * 3 + 1] + wb2 * this.pos[b2 * 3 + 1];
        const bz = wb0 * this.pos[b0 * 3 + 2] + wb1 * this.pos[b1 * 3 + 2] + wb2 * this.pos[b2 * 3 + 2];

        // Compute side-B triangle normal and orient it toward side A at Stage A (t=0)
        const e1x = this.pos[b1 * 3] - this.pos[b0 * 3];
        const e1y = this.pos[b1 * 3 + 1] - this.pos[b0 * 3 + 1];
        const e1z = this.pos[b1 * 3 + 2] - this.pos[b0 * 3 + 2];
        const e2x = this.pos[b2 * 3] - this.pos[b0 * 3];
        const e2y = this.pos[b2 * 3 + 1] - this.pos[b0 * 3 + 1];
        const e2z = this.pos[b2 * 3 + 2] - this.pos[b0 * 3 + 2];
        const nx = e1y * e2z - e1z * e2y;
        const ny = e1z * e2x - e1x * e2z;
        const nz = e1x * e2y - e1y * e2x;
        const dotAB = nx * (ax - bx) + ny * (ay - by) + nz * (az - bz);
        const normalSignB = dotAB >= 0 ? 1 : -1;
        const initDistM = Math.hypot(ax - bx, ay - by, az - bz);

        const kClaspTotal =
          cl.kind === 'button'
            ? Math.max(1800, Math.min(3600, cl.holdingForceN * 90))
            : cl.kind === 'tack_button'
              ? Math.max(2600, Math.min(5400, cl.holdingForceN * 140))
              : cl.kind === 'tri_glide'
                ? Math.max(4400, Math.min(7200, cl.holdingForceN * 105))
                : Math.max(4500, Math.min(9500, cl.holdingForceN * 480));
        const hasBarSubAnchors = Boolean(cl.extraBarAnchors && cl.extraBarAnchors.length > 0);
        const kCenter = hasBarSubAnchors ? kClaspTotal * 0.40 : kClaspTotal;
        const baseClothHalfSumM = ((pA.mechanics.thicknessM ?? 0.001) + (pB.mechanics.thicknessM ?? 0.001)) * 0.5;
        this.closures.push({
          name: cl.closureName,
          kind: cl.kind,
          panelA: cl.panelA,
          panelB: cl.panelB,
          a0,
          a1,
          a2,
          wa0,
          wa1,
          wa2,
          b0,
          b1,
          b2,
          wb0,
          wb1,
          wb2,
          restGapM: cl.restGapM,
          rampGapM: cl.restGapM,
          initialRestGapM: cl.restGapM,
          baseClothHalfSumM,
          initialDistM: Math.max(cl.restGapM, initDistM),
          baseLocalXA: cl.localXA,
          baseLocalYA: cl.localYA,
          baseLocalXB: cl.localXB,
          baseLocalYB: cl.localYB,
          barWidthMm: cl.barWidthMm,
          adjustRangeMm: cl.adjustRangeMm ?? 0,
          slots: cl.slots ?? (cl.kind === 'tri_glide' ? 0 : 1),
          adjustAxisAngleRad: cl.adjustAxisAngleRad ?? 0,
          initialOffsetMm: cl.activeOffsetMm ?? 0,
          activeOffsetMm: cl.activeOffsetMm ?? 0,
          lateralOffsetMm: 0,
          isSubAnchor: false,
          baseWorkingLengthMm: cl.baseWorkingLengthMm,
          cutLengthMm: cl.cutLengthMm,
          normalSignB,
          kClasp: kCenter,
          betaClasp: (cl.kind === 'tri_glide' ? 0.012 : 0.005) * this.dampingScale,
          holdingForceN: cl.holdingForceN,
          captureRadiusM: cl.captureRadiusM,
          initiallyClosed: cl.initiallyClosed,
          engaged: cl.initiallyClosed,
          manualLockedOpen: !cl.initiallyClosed,
          rearmRequired: !cl.initiallyClosed,
          cooldownSec: 0,
          lastTensionN: 0,
          lastGapMm: initDistM * 1000,
          cPrev: 0,
        });

        // Push full-width crossbar lateral anchors for wide `tri_glide` strap adjusters
        if (cl.extraBarAnchors && cl.extraBarAnchors.length > 0) {
          const kSub = (kClaspTotal * 0.60) / cl.extraBarAnchors.length;
          for (const sub of cl.extraBarAnchors) {
            const stA = (pA.triangleOffset + sub.triA) * 3;
            const stB = (pB.triangleOffset + sub.triB) * 3;
            if (stA + 2 >= ir.triangles.length || stB + 2 >= ir.triangles.length) continue;
            const sa0 = this.dofOfVertex[ir.triangles[stA]];
            const sa1 = this.dofOfVertex[ir.triangles[stA + 1]];
            const sa2 = this.dofOfVertex[ir.triangles[stA + 2]];
            const sb0 = this.dofOfVertex[ir.triangles[stB]];
            const sb1 = this.dofOfVertex[ir.triangles[stB + 1]];
            const sb2 = this.dofOfVertex[ir.triangles[stB + 2]];
            const [swa0, swa1, swa2] = sub.baryA;
            const [swb0, swb1, swb2] = sub.baryB;
            const sax = swa0 * this.pos[sa0 * 3] + swa1 * this.pos[sa1 * 3] + swa2 * this.pos[sa2 * 3];
            const say = swa0 * this.pos[sa0 * 3 + 1] + swa1 * this.pos[sa1 * 3 + 1] + swa2 * this.pos[sa2 * 3 + 1];
            const saz = swa0 * this.pos[sa0 * 3 + 2] + swa1 * this.pos[sa1 * 3 + 2] + swa2 * this.pos[sa2 * 3 + 2];
            const sbx = swb0 * this.pos[sb0 * 3] + swb1 * this.pos[sb1 * 3] + swb2 * this.pos[sb2 * 3];
            const sby = swb0 * this.pos[sb0 * 3 + 1] + swb1 * this.pos[sb1 * 3 + 1] + swb2 * this.pos[sb2 * 3 + 1];
            const sbz = swb0 * this.pos[sb0 * 3 + 2] + swb1 * this.pos[sb1 * 3 + 2] + swb2 * this.pos[sb2 * 3 + 2];
            const se1x = this.pos[sb1 * 3] - this.pos[sb0 * 3];
            const se1y = this.pos[sb1 * 3 + 1] - this.pos[sb0 * 3 + 1];
            const se1z = this.pos[sb1 * 3 + 2] - this.pos[sb0 * 3 + 2];
            const se2x = this.pos[sb2 * 3] - this.pos[sb0 * 3];
            const se2y = this.pos[sb2 * 3 + 1] - this.pos[sb0 * 3 + 1];
            const se2z = this.pos[sb2 * 3 + 2] - this.pos[sb0 * 3 + 2];
            const snx = se1y * se2z - se1z * se2y;
            const sny = se1z * se2x - se1x * se2z;
            const snz = se1x * se2y - se1y * se2x;
            const sNormalSignB = snx * (sax - sbx) + sny * (say - sby) + snz * (saz - sbz) >= 0 ? 1 : -1;
            const sInitDist = Math.hypot(sax - sbx, say - sby, saz - sbz);
            this.closures.push({
              name: cl.closureName,
              kind: cl.kind,
              panelA: cl.panelA,
              panelB: cl.panelB,
              a0: sa0,
              a1: sa1,
              a2: sa2,
              wa0: swa0,
              wa1: swa1,
              wa2: swa2,
              b0: sb0,
              b1: sb1,
              b2: sb2,
              wb0: swb0,
              wb1: swb1,
              wb2: swb2,
              restGapM: cl.restGapM,
              rampGapM: cl.restGapM,
              initialRestGapM: cl.restGapM,
              baseClothHalfSumM,
              initialDistM: Math.max(cl.restGapM, sInitDist),
              baseLocalXA: cl.localXA,
              baseLocalYA: cl.localYA,
              baseLocalXB: cl.localXB,
              baseLocalYB: cl.localYB,
              barWidthMm: cl.barWidthMm,
              adjustRangeMm: cl.adjustRangeMm ?? 0,
              slots: cl.slots ?? 0,
              adjustAxisAngleRad: cl.adjustAxisAngleRad ?? 0,
              initialOffsetMm: cl.activeOffsetMm ?? 0,
              activeOffsetMm: cl.activeOffsetMm ?? 0,
              lateralOffsetMm: sub.lateralOffsetMm,
              isSubAnchor: true,
              baseWorkingLengthMm: cl.baseWorkingLengthMm,
              cutLengthMm: cl.cutLengthMm,
              normalSignB: sNormalSignB,
              kClasp: kSub,
              betaClasp: 0.012 * this.dampingScale,
              holdingForceN: cl.holdingForceN,
              captureRadiusM: cl.captureRadiusM,
              initiallyClosed: cl.initiallyClosed,
              engaged: cl.initiallyClosed,
              manualLockedOpen: !cl.initiallyClosed,
              rearmRequired: !cl.initiallyClosed,
              cooldownSec: 0,
              lastTensionN: 0,
              lastGapMm: sInitDist * 1000,
              cPrev: 0,
            });
          }
        }
      }
    }
  }

  /**
   * Builds flat CSR vertex-to-element adjacency tables once at init so the hot VBD
   * inner loop performs zero allocations and sequential typed-array reads.
   */
  private buildAdjacencyCsr(): void {
    const nV = this.vertexCount;

    // 1. Vertex -> Membrane Triangles
    const triDeg = new Int32Array(nV);
    for (let t = 0; t < this.membraneTris.length; t += 1) {
      const m = this.membraneTris[t];
      triDeg[m.i0] += 1;
      triDeg[m.i1] += 1;
      triDeg[m.i2] += 1;
    }
    this.vTriOff = new Int32Array(nV + 1);
    for (let i = 0; i < nV; i += 1) this.vTriOff[i + 1] = this.vTriOff[i] + triDeg[i];
    const totalTriRefs = this.vTriOff[nV];
    this.vTriIdx = new Int32Array(totalTriRefs);
    this.vTriCorner = new Uint8Array(totalTriRefs);
    const triCur = new Int32Array(this.vTriOff);
    for (let t = 0; t < this.membraneTris.length; t += 1) {
      const m = this.membraneTris[t];
      const p0 = triCur[m.i0]++;
      this.vTriIdx[p0] = t;
      this.vTriCorner[p0] = 0;
      const p1 = triCur[m.i1]++;
      this.vTriIdx[p1] = t;
      this.vTriCorner[p1] = 1;
      const p2 = triCur[m.i2]++;
      this.vTriIdx[p2] = t;
      this.vTriCorner[p2] = 2;
    }

    // 2. Vertex -> Bending Hinges
    const hDeg = new Int32Array(nV);
    for (let h = 0; h < this.hinges.length; h += 1) {
      const hg = this.hinges[h];
      hDeg[hg.v0] += 1;
      hDeg[hg.v1] += 1;
      hDeg[hg.v2] += 1;
      hDeg[hg.v3] += 1;
    }
    this.vHingeOff = new Int32Array(nV + 1);
    for (let i = 0; i < nV; i += 1) this.vHingeOff[i + 1] = this.vHingeOff[i] + hDeg[i];
    const totalHRefs = this.vHingeOff[nV];
    this.vHingeIdx = new Int32Array(totalHRefs);
    this.vHingeRole = new Uint8Array(totalHRefs);
    const hCur = new Int32Array(this.vHingeOff);
    for (let h = 0; h < this.hinges.length; h += 1) {
      const hg = this.hinges[h];
      const p0 = hCur[hg.v0]++;
      this.vHingeIdx[p0] = h;
      this.vHingeRole[p0] = 0;
      const p1 = hCur[hg.v1]++;
      this.vHingeIdx[p1] = h;
      this.vHingeRole[p1] = 1;
      const p2 = hCur[hg.v2]++;
      this.vHingeIdx[p2] = h;
      this.vHingeRole[p2] = 2;
      const p3 = hCur[hg.v3]++;
      this.vHingeIdx[p3] = h;
      this.vHingeRole[p3] = 3;
    }

    // 3. Vertex -> Dart Zippers
    const dDeg = new Int32Array(nV);
    for (let d = 0; d < this.dartPairs.length; d += 1) {
      dDeg[this.dartPairs[d].vLeft] += 1;
      dDeg[this.dartPairs[d].vRight] += 1;
    }
    this.vDartOff = new Int32Array(nV + 1);
    for (let i = 0; i < nV; i += 1) this.vDartOff[i + 1] = this.vDartOff[i] + dDeg[i];
    const totalDRefs = this.vDartOff[nV];
    this.vDartIdx = new Int32Array(totalDRefs);
    this.vDartSide = new Uint8Array(totalDRefs);
    const dCur = new Int32Array(this.vDartOff);
    for (let d = 0; d < this.dartPairs.length; d += 1) {
      const dp = this.dartPairs[d];
      const pL = dCur[dp.vLeft]++;
      this.vDartIdx[pL] = d;
      this.vDartSide[pL] = 0;
      const pR = dCur[dp.vRight]++;
      this.vDartIdx[pR] = d;
      this.vDartSide[pR] = 1;
    }

    // 4. Vertex -> Seam Zippers (only non-zero barycentric weights > 1e-4)
    const sDeg = new Int32Array(nV);
    for (let s = 0; s < this.seamPairs.length; s += 1) {
      const sp = this.seamPairs[s];
      if (sp.wa0 > 1e-4) sDeg[sp.a0] += 1;
      if (sp.wa1 > 1e-4) sDeg[sp.a1] += 1;
      if (sp.wa2 > 1e-4) sDeg[sp.a2] += 1;
      if (sp.wb0 > 1e-4) sDeg[sp.b0] += 1;
      if (sp.wb1 > 1e-4) sDeg[sp.b1] += 1;
      if (sp.wb2 > 1e-4) sDeg[sp.b2] += 1;
    }
    this.vSeamOff = new Int32Array(nV + 1);
    for (let i = 0; i < nV; i += 1) this.vSeamOff[i + 1] = this.vSeamOff[i] + sDeg[i];
    const totalSRefs = this.vSeamOff[nV];
    this.vSeamIdx = new Int32Array(totalSRefs);
    this.vSeamSide = new Uint8Array(totalSRefs);
    this.vSeamWeight = new Float64Array(totalSRefs);
    const sCur = new Int32Array(this.vSeamOff);
    const pushSeam = (v: number, sIdx: number, side: number, w: number) => {
      if (w <= 1e-4) return;
      const ptr = sCur[v]++;
      this.vSeamIdx[ptr] = sIdx;
      this.vSeamSide[ptr] = side;
      this.vSeamWeight[ptr] = w;
    };
    for (let s = 0; s < this.seamPairs.length; s += 1) {
      const sp = this.seamPairs[s];
      pushSeam(sp.a0, s, 0, sp.wa0);
      pushSeam(sp.a1, s, 0, sp.wa1);
      pushSeam(sp.a2, s, 0, sp.wa2);
      pushSeam(sp.b0, s, 1, sp.wb0);
      pushSeam(sp.b1, s, 1, sp.wb1);
      pushSeam(sp.b2, s, 1, sp.wb2);
    }

    // 5. Vertex -> Inter-Panel Seam Corner Fold Springs
    const fDeg = new Int32Array(nV);
    for (let f = 0; f < this.seamFoldSprings.length; f += 1) {
      fDeg[this.seamFoldSprings[f].vA] += 1;
      fDeg[this.seamFoldSprings[f].vB] += 1;
    }
    this.vFoldOff = new Int32Array(nV + 1);
    for (let i = 0; i < nV; i += 1) this.vFoldOff[i + 1] = this.vFoldOff[i] + fDeg[i];
    const totalFRefs = this.vFoldOff[nV];
    this.vFoldIdx = new Int32Array(totalFRefs);
    this.vFoldSide = new Uint8Array(totalFRefs);
    const fCur = new Int32Array(this.vFoldOff);
    for (let f = 0; f < this.seamFoldSprings.length; f += 1) {
      const sf = this.seamFoldSprings[f];
      const pA = fCur[sf.vA]++;
      this.vFoldIdx[pA] = f;
      this.vFoldSide[pA] = 0;
      const pB = fCur[sf.vB]++;
      this.vFoldIdx[pB] = f;
      this.vFoldSide[pB] = 1;
    }

    // 6. Vertex -> Paired Closures (extracted so live slot/length re-anchoring rebuilds incidence in O(V+C))
    this.rebuildClosureIncidence();
    this.rebuildParkedTailMask();
    this.resetRoutedStraps();
  }

  /**
   * Marks excess strap-tail vertices past an engaged `tri_glide` crossbar as kinematically parked:
   * those crossed/tail triangles are rendered analytically as crisp S-threaded webbing + brass tip clamp,
   * so excluding them from free gravity sag & self-contact eliminates crossing artifacts completely!
   */
  private rebuildParkedTailMask(): void {
    this.parkedTailVertex.fill(0);
    const rest = this.solverIr.restCoordsMm;
    for (const cl of this.closures) {
      if (cl.isSubAnchor || cl.kind !== 'tri_glide' || !cl.engaged) continue;
      if (cl.baseLocalXA === undefined || cl.baseLocalYA === undefined) continue;
      const ax = Math.cos(cl.adjustAxisAngleRad);
      const ay = Math.sin(cl.adjustAxisAngleRad);
      const tx = -ay;
      const ty = ax;
      const halfBand = Math.max(14, (cl.barWidthMm ?? 46) * 0.72);
      const pA = this.solverIr.panels.find((p) => p.panelName === cl.panelA);
      if (pA) {
        const vEnd = pA.vertexOffset + pA.vertexCount;
        for (let origV = pA.vertexOffset; origV < vEnd; origV += 1) {
          const rx = rest[origV * 2];
          const ry = rest[origV * 2 + 1];
          const dx = rx - cl.baseLocalXA;
          const dy = ry - cl.baseLocalYA;
          const along = dx * ax + dy * ay;
          const across = Math.abs(dx * tx + dy * ty);
          if (along > cl.activeOffsetMm + 2.5 && across <= halfBand) {
            this.parkedTailVertex[this.dofOfVertex[origV]] = 1;
          }
        }
      }
      if (cl.panelA === cl.panelB && cl.baseLocalXB !== undefined && cl.baseLocalYB !== undefined && pA) {
        // Only park unused excess tip on separate parallel tabs (e.g. chest_clasp); never park collinear closed rings!
        const isParallelTab =
          Math.abs((cl.baseLocalXA - cl.baseLocalXB) * tx + (cl.baseLocalYA - cl.baseLocalYB) * ty) > halfBand;
        if (isParallelTab) {
          const vEnd = pA.vertexOffset + pA.vertexCount;
          for (let origV = pA.vertexOffset; origV < vEnd; origV += 1) {
            const rx = rest[origV * 2];
            const ry = rest[origV * 2 + 1];
            const dx = rx - cl.baseLocalXB;
            const dy = ry - cl.baseLocalYB;
            const along = dx * ax + dy * ay;
            const across = Math.abs(dx * tx + dy * ty);
            // Keep vertices beneath the 4-edge Box-X Anchor Tab (`<= 12.5mm`) physically live; only park excess lobe-B tip!
            if (along > 12.5 && across <= halfBand) {
              this.parkedTailVertex[this.dofOfVertex[origV]] = 1;
            }
          }
        }
      }
    }
    // Never park any vertex belonging to an active closure anchor triangle:
    // half-parking an anchor triangle breaks action-reaction symmetry and creates secular drift on closed rings!
    for (const cl of this.closures) {
      if (!cl.engaged || cl.routedManaged) continue;
      this.parkedTailVertex[cl.a0] = 0;
      this.parkedTailVertex[cl.a1] = 0;
      this.parkedTailVertex[cl.a2] = 0;
      this.parkedTailVertex[cl.b0] = 0;
      this.parkedTailVertex[cl.b1] = 0;
      this.parkedTailVertex[cl.b2] = 0;
    }
  }

  private rebuildClosureIncidence(): void {
    const nV = this.vertexCount;
    const cDeg = new Int32Array(nV);
    for (let c = 0; c < this.closures.length; c += 1) {
      const cl = this.closures[c];
      if (cl.routedManaged) continue;
      if (cl.wa0 > 1e-4) cDeg[cl.a0] += 1;
      if (cl.wa1 > 1e-4) cDeg[cl.a1] += 1;
      if (cl.wa2 > 1e-4) cDeg[cl.a2] += 1;
      if (cl.wb0 > 1e-4) cDeg[cl.b0] += 1;
      if (cl.wb1 > 1e-4) cDeg[cl.b1] += 1;
      if (cl.wb2 > 1e-4) cDeg[cl.b2] += 1;
    }
    this.vClosureOff = new Int32Array(nV + 1);
    for (let i = 0; i < nV; i += 1) this.vClosureOff[i + 1] = this.vClosureOff[i] + cDeg[i];
    const totalCRefs = this.vClosureOff[nV];
    this.vClosureIdx = new Int32Array(totalCRefs);
    this.vClosureSide = new Uint8Array(totalCRefs);
    this.vClosureWeight = new Float64Array(totalCRefs);
    const cCur = new Int32Array(this.vClosureOff);
    const pushCl = (v: number, cIdx: number, side: number, w: number) => {
      if (w <= 1e-4) return;
      const ptr = cCur[v]++;
      this.vClosureIdx[ptr] = cIdx;
      this.vClosureSide[ptr] = side;
      this.vClosureWeight[ptr] = w;
    };
    for (let c = 0; c < this.closures.length; c += 1) {
      const cl = this.closures[c];
      if (cl.routedManaged) continue;
      pushCl(cl.a0, c, 0, cl.wa0);
      pushCl(cl.a1, c, 0, cl.wa1);
      pushCl(cl.a2, c, 0, cl.wa2);
      pushCl(cl.b0, c, 1, cl.wb0);
      pushCl(cl.b1, c, 1, cl.wb1);
      pushCl(cl.b2, c, 1, cl.wb2);
    }
  }

  /**
   * Precomputes welded triangle arrays, unique welded edges, and same-panel 1-ring
   * neighbor CSR once at initialization so Vertex-Triangle self-contact and
   * Edge/Centroid rigid SDF contacts run allocation-free every substep.
   */
  private buildContactTopology(): void {
    const ir = this.solverIr;
    const nV = this.vertexCount;
    const rawTriCount = ir.totalTriangles;
    const tv0: number[] = [];
    const tv1: number[] = [];
    const tv2: number[] = [];
    const tPanel: number[] = [];
    const tLayer: number[] = [];
    const tThick: number[] = [];
    const tK: number[] = [];
    const tSeam: number[] = [];

    const edgeSet = new Map<number, [number, number]>();
    const nbrSets: Array<Set<number>> = Array.from({ length: nV }, () => new Set<number>());

    ir.panels.forEach((p, pIdx) => {
      const tStart = p.triangleOffset;
      const tEnd = tStart + p.triangleCount;
      for (let t = tStart; t < tEnd; t += 1) {
        const i0 = this.dofOfVertex[ir.triangles[t * 3]];
        const i1 = this.dofOfVertex[ir.triangles[t * 3 + 1]];
        const i2 = this.dofOfVertex[ir.triangles[t * 3 + 2]];
        if (i0 === i1 || i1 === i2 || i2 === i0) continue;

        tv0.push(i0);
        tv1.push(i1);
        tv2.push(i2);
        tPanel.push(pIdx);
        tLayer.push(p.layerOrder ?? 0);
        tThick.push(p.mechanics.thicknessM);
        tK.push(
          Math.max(
            this.contactStiffOfVertex[i0],
            this.contactStiffOfVertex[i1],
            this.contactStiffOfVertex[i2],
          ),
        );
        tSeam.push(this.isSeamVertex[i0] || this.isSeamVertex[i1] || this.isSeamVertex[i2] ? 1 : 0);

        nbrSets[i0].add(i1);
        nbrSets[i0].add(i2);
        nbrSets[i1].add(i0);
        nbrSets[i1].add(i2);
        nbrSets[i2].add(i0);
        nbrSets[i2].add(i1);

        const addEdge = (u: number, v: number) => {
          const lo = u < v ? u : v;
          const hi = u < v ? v : u;
          const key = lo * 1048576 + hi;
          if (!edgeSet.has(key)) edgeSet.set(key, [lo, hi]);
        };
        addEdge(i0, i1);
        addEdge(i1, i2);
        addEdge(i2, i0);
      }
    });

    this.triCount = tv0.length;
    this.triV0 = Int32Array.from(tv0);
    this.triV1 = Int32Array.from(tv1);
    this.triV2 = Int32Array.from(tv2);
    this.triPanel = Int32Array.from(tPanel);
    this.triLayerOrder = Int32Array.from(tLayer);
    this.triThickness = Float32Array.from(tThick);
    this.triContactK = Float64Array.from(tK);
    this.triHasSeamVert = Uint8Array.from(tSeam);

    this.edgeCount = edgeSet.size;
    this.edgeV0 = new Int32Array(this.edgeCount);
    this.edgeV1 = new Int32Array(this.edgeCount);
    this.edgeThickness = new Float32Array(this.edgeCount);
    this.edgeContactK = new Float64Array(this.edgeCount);
    let eIdx = 0;
    for (const [u, v] of edgeSet.values()) {
      this.edgeV0[eIdx] = u;
      this.edgeV1[eIdx] = v;
      this.edgeThickness[eIdx] = 0.5 * (this.thicknessOfVertex[u] + this.thicknessOfVertex[v]);
      this.edgeContactK[eIdx] = 0.5 * (this.contactStiffOfVertex[u] + this.contactStiffOfVertex[v]);
      eIdx += 1;
    }

    this.samePanelNbrOff = new Int32Array(nV + 1);
    for (let i = 0; i < nV; i += 1) {
      this.samePanelNbrOff[i + 1] = this.samePanelNbrOff[i] + nbrSets[i].size;
    }
    this.samePanelNbrIdx = new Int32Array(this.samePanelNbrOff[nV]);
    let ptr = 0;
    for (let i = 0; i < nV; i += 1) {
      for (const nb of nbrSets[i]) {
        this.samePanelNbrIdx[ptr++] = nb;
      }
    }

    this.vtHead = new Int32Array(nV);
    this.vtHead.fill(-1);
    this.rfHead = new Int32Array(nV);
    this.rfHead.fill(-1);
    void rawTriCount;
  }

  private ensureVtRefCapacity(needed: number): void {
    if (this.vtNext.length >= needed) return;
    const cap = Math.max(needed, Math.max(1024, this.vtNext.length * 2));
    const next = new Int32Array(cap);
    const refIdx = new Int32Array(cap);
    const refRole = new Uint8Array(cap);
    if (this.vtRefCount > 0) {
      next.set(this.vtNext.subarray(0, this.vtRefCount));
      refIdx.set(this.vtRefIdx.subarray(0, this.vtRefCount));
      refRole.set(this.vtRefRole.subarray(0, this.vtRefCount));
    }
    this.vtNext = next;
    this.vtRefIdx = refIdx;
    this.vtRefRole = refRole;
  }

  private ensureRfRefCapacity(needed: number): void {
    if (this.rfNext.length >= needed) return;
    const cap = Math.max(needed, Math.max(1024, this.rfNext.length * 2));
    const next = new Int32Array(cap);
    const refIdx = new Int32Array(cap);
    const refWeight = new Float64Array(cap);
    if (this.rfRefCount > 0) {
      next.set(this.rfNext.subarray(0, this.rfRefCount));
      refIdx.set(this.rfRefIdx.subarray(0, this.rfRefCount));
      refWeight.set(this.rfRefWeight.subarray(0, this.rfRefCount));
    }
    this.rfNext = next;
    this.rfRefIdx = refIdx;
    this.rfRefWeight = refWeight;
  }

  reset(): void {
    this.pos.set(this.restPos3d);
    this.prevPos.set(this.restPos3d);
    this.inertiaTarget.set(this.restPos3d);
    this.vel.fill(0);
    this.contactActive.fill(0);
    this.contactBodyIdx.fill(-1);
    this.activeVtCount = 0;
    this.activeRigidFaceCount = 0;
    this.vtHead.fill(-1);
    this.rfHead.fill(-1);
    for (const body of this.dynamicBodies) {
      body.pos[0] = body.restCenter[0];
      body.pos[1] = body.restCenter[1];
      body.pos[2] = body.restCenter[2];
      body.prevPos[0] = body.restCenter[0];
      body.prevPos[1] = body.restCenter[1];
      body.prevPos[2] = body.restCenter[2];
      body.inertiaPos[0] = body.restCenter[0];
      body.inertiaPos[1] = body.restCenter[1];
      body.inertiaPos[2] = body.restCenter[2];
      body.vel[0] = 0;
      body.vel[1] = 0;
      body.vel[2] = 0;
      body.quat[0] = 0;
      body.quat[1] = 0;
      body.quat[2] = 0;
      body.quat[3] = 1;
      body.prevQuat[0] = 0;
      body.prevQuat[1] = 0;
      body.prevQuat[2] = 0;
      body.prevQuat[3] = 1;
      body.inertiaQuat[0] = 0;
      body.inertiaQuat[1] = 0;
      body.inertiaQuat[2] = 0;
      body.inertiaQuat[3] = 1;
      body.omega[0] = 0;
      body.omega[1] = 0;
      body.omega[2] = 0;
      quatToRotMatrix(body.quat, body.rot);
      quatToRotMatrix(body.prevQuat, body.prevRot);
      body.contactVerts.length = 0;
      body.contactFaces.length = 0;
    }
    for (const cl of this.closures) {
      cl.engaged = cl.initiallyClosed;
      cl.manualLockedOpen = !cl.initiallyClosed;
      cl.rearmRequired = !cl.initiallyClosed;
      cl.cooldownSec = 0;
      cl.lastTensionN = 0;
      cl.cPrev = 0;
      cl.restGapM = cl.initialRestGapM;
      cl.rampGapM = cl.initialRestGapM;
      if (Math.abs(cl.activeOffsetMm - cl.initialOffsetMm) > 1e-4) {
        this.setClosureAdjustment(cl.name, cl.initialOffsetMm);
      }
    }
    this.rebuildParkedTailMask();
    this.resetRoutedStraps();
    for (const dp of this.dartPairs) {
      dp.mu = dp.baseMu;
      dp.lx = 0;
      dp.ly = 0;
      dp.lz = 0;
    }
    for (const sp of this.seamPairs) {
      sp.mu = sp.baseMu;
      sp.lx = 0;
      sp.ly = 0;
      sp.lz = 0;
    }
    this.activeGrab = null;
    this.grabWeightByVertex.clear();
    this.pinnedVertices.clear();
    for (const [dof, anchorPos] of this.defaultPinnedVertices.entries()) {
      this.pinnedVertices.set(dof, anchorPos);
    }
    this.tick = 0;
    this.simTimeSeconds = 0;
    this.stableFrameStreak = 0;
    this.lastTelemetry = {
      mode: this.mode,
      tick: 0,
      simTimeSeconds: 0,
      stitchProgress: 0,
      kineticEnergyJ: 0,
      potentialEnergyJ: 0,
      maxVelocityMs: 0,
      rmsVelocityMs: 0,
      activeContacts: 0,
      stepComputeMs: 0,
      iterationsPerFrame: this.substeps * this.iterations,
      converged: false,
    };
  }

  beginGrab(panelName: string, localVertexIdx: number, target: [number, number, number]): void {
    const spec = this.solverIr.panels.find((p) => p.panelName === panelName);
    if (!spec) return;
    const origIdx = spec.vertexOffset + localVertexIdx;
    if (origIdx < 0 || origIdx >= this.solverIr.totalVertices) return;
    const globalIdx = this.dofOfVertex[origIdx];

    const gx = this.pos[globalIdx * 3];
    const gy = this.pos[globalIdx * 3 + 1];
    const gz = this.pos[globalIdx * 3 + 2];
    const radius = 0.06;
    const falloff: Array<[number, number]> = [];
    this.grabWeightByVertex.clear();
    for (let v = spec.vertexOffset; v < spec.vertexOffset + spec.vertexCount; v += 1) {
      const dof = this.dofOfVertex[v];
      if (this.grabWeightByVertex.has(dof)) continue;
      const d = Math.hypot(
        this.pos[dof * 3] - gx,
        this.pos[dof * 3 + 1] - gy,
        this.pos[dof * 3 + 2] - gz,
      );
      if (d <= radius) {
        const w = Math.pow(1 - d / radius, 1.5);
        falloff.push([dof, w]);
        this.grabWeightByVertex.set(dof, w);
      }
    }
    this.activeGrab = { panelName, vertexIndex: globalIdx, target, falloff };
    // Allow dragging an explicitly opened magnetic-snap flap back onto the body to auto-snap shut!
    for (const cl of this.closures) {
      if (
        cl.kind === 'magnetic_snap' &&
        cl.manualLockedOpen &&
        (cl.panelA === panelName || cl.panelB === panelName || /flap/i.test(panelName))
      ) {
        cl.manualLockedOpen = false;
      }
    }
  }

  moveGrab(target: [number, number, number]): void {
    if (this.activeGrab) {
      this.activeGrab.target = target;
    }
  }

  endGrab(): void {
    this.activeGrab = null;
    this.grabWeightByVertex.clear();
  }

  pinVertex(globalVertexIdx: number, target: [number, number, number]): void {
    if (globalVertexIdx >= 0 && globalVertexIdx < this.solverIr.totalVertices) {
      this.pinnedVertices.set(this.dofOfVertex[globalVertexIdx], target);
    }
  }

  unpinVertex(globalVertexIdx: number): void {
    if (globalVertexIdx >= 0 && globalVertexIdx < this.solverIr.totalVertices) {
      this.pinnedVertices.delete(this.dofOfVertex[globalVertexIdx]);
    }
  }

  getTelemetry(): SolverStepTelemetry {
    return { ...this.lastTelemetry };
  }

  getSeamFoldSpringCount(): number {
    return this.seamFoldSprings.length;
  }

  getPinnedVertexCount(): number {
    return this.pinnedVertices.size;
  }

  getActiveVtContactCount(): number {
    return this.activeVtCount;
  }

  getActiveRigidFaceContactCount(): number {
    return this.activeRigidFaceCount;
  }

  getDynamicBodyCount(): number {
    return this.dynamicBodies.length;
  }

  getSupportFormPoses(): DynamicSupportBodyPose[] {
    const out: DynamicSupportBodyPose[] = [];
    for (const body of this.dynamicBodies) {
      out.push({
        name: body.name,
        position: [body.pos[0], body.pos[1], body.pos[2]],
        quaternion: [body.quat[0], body.quat[1], body.quat[2], body.quat[3]],
        linearVelocity: [body.vel[0], body.vel[1], body.vel[2]],
        angularVelocity: [body.omega[0], body.omega[1], body.omega[2]],
        massKg: body.massKg,
        isDynamic: true,
      });
    }
    for (const st of this.staticFormMeta) {
      out.push({
        name: st.name,
        position: [st.restCenter[0], st.restCenter[1], st.restCenter[2]],
        quaternion: [0, 0, 0, 1],
        linearVelocity: [0, 0, 0],
        angularVelocity: [0, 0, 0],
        massKg: 0,
        isDynamic: false,
      });
    }
    return out;
  }

  getClosureStates(): ClosureLiveState[] {
    const out: ClosureLiveState[] = [];
    const byName = new Map<string, ClosureLiveState>();
    for (const cl of this.closures) {
      const existing = byName.get(cl.name);
      if (existing) {
        existing.tensionN = Number((existing.tensionN + cl.lastTensionN).toFixed(2));
        continue;
      }
      const effLen =
        cl.baseWorkingLengthMm !== undefined
          ? Number((cl.baseWorkingLengthMm + cl.activeOffsetMm).toFixed(1))
          : undefined;
      const tailLen =
        cl.cutLengthMm !== undefined && effLen !== undefined
          ? Number(Math.max(0, cl.cutLengthMm - effLen).toFixed(1))
          : undefined;
      const entry: ClosureLiveState = {
        name: cl.name,
        kind: cl.kind,
        engaged: cl.engaged,
        gapMm: Number(cl.lastGapMm.toFixed(2)),
        tensionN: Number(cl.lastTensionN.toFixed(2)),
        holdingForceN: cl.holdingForceN,
        ...(cl.adjustRangeMm > 0
          ? {
              activeOffsetMm: Number(cl.activeOffsetMm.toFixed(2)),
              adjustRangeMm: cl.adjustRangeMm,
              slots: cl.slots,
            }
          : {}),
        ...(cl.baseWorkingLengthMm !== undefined
          ? { baseWorkingLengthMm: cl.baseWorkingLengthMm, effectiveLengthMm: effLen }
          : {}),
        ...(cl.cutLengthMm !== undefined
          ? { cutLengthMm: cl.cutLengthMm, tailLengthMm: tailLen }
          : {}),
        stackThicknessMm: Number(Math.max(0, (cl.restGapM - cl.baseClothHalfSumM) * 1000).toFixed(2)),
      };
      byName.set(cl.name, entry);
      out.push(entry);
    }
    return out;
  }

  /**
   * Live-adjusts a closure's active fastening position along its 2D adjustment track (`offsetMm`,
   * where negative = tighter/shorter strap and positive = looser/longer strap) and/or its shank
   * standoff (`stackThicknessMm`) WITHOUT resetting cloth positions or interrupting Live drape!
   * For multi-anchor `tri_glide` crossbars, shifts ALL crossbar anchors in unison across the strap width.
   */
  setClosureAdjustment(closureName: string, offsetMm: number, stackThicknessMm?: number): boolean {
    const matching = this.closures.filter((c) => c.name === closureName);
    if (matching.length === 0) return false;
    let changed = false;
    let topologyChanged = false;

    for (const cl of matching) {
      if (
        cl.baseLocalXA !== undefined &&
        cl.baseLocalYA !== undefined &&
        Number.isFinite(offsetMm)
      ) {
        const maxHalf = cl.adjustRangeMm > 0 ? cl.adjustRangeMm * 0.5 : 18;
        const clampedOff = Math.max(-maxHalf, Math.min(maxHalf, offsetMm));
        const pSpec = this.solverIr.panels.find((p) => p.panelName === cl.panelA);
        if (pSpec) {
          const axDir = Math.cos(cl.adjustAxisAngleRad);
          const ayDir = Math.sin(cl.adjustAxisAngleRad);
          const txDir = -ayDir;
          const tyDir = axDir;
          const targetX = cl.baseLocalXA + axDir * clampedOff + txDir * cl.lateralOffsetMm;
          const targetY = cl.baseLocalYA + ayDir * clampedOff + tyDir * cl.lateralOffsetMm;
          const rest = this.solverIr.restCoordsMm;
          const tris = this.solverIr.triangles;
          let bestTri = -1;
          let bestBary: [number, number, number] = [1 / 3, 1 / 3, 1 / 3];
          let bestDistSq = Number.POSITIVE_INFINITY;

          for (let t = 0; t < pSpec.triangleCount; t += 1) {
            const base = (pSpec.triangleOffset + t) * 3;
            const i0 = tris[base];
            const i1 = tris[base + 1];
            const i2 = tris[base + 2];
            const ax = rest[i0 * 2];
            const ay = rest[i0 * 2 + 1];
            const bx = rest[i1 * 2];
            const by = rest[i1 * 2 + 1];
            const cx = rest[i2 * 2];
            const cy = rest[i2 * 2 + 1];
            const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
            if (Math.abs(det) < 1e-8) continue;
            const w0 = ((by - cy) * (targetX - cx) + (cx - bx) * (targetY - cy)) / det;
            const w1 = ((cy - ay) * (targetX - cx) + (ax - cx) * (targetY - cy)) / det;
            const w2 = 1 - w0 - w1;
            if (w0 >= -1e-3 && w1 >= -1e-3 && w2 >= -1e-3) {
              const c0 = Math.max(0, w0);
              const c1 = Math.max(0, w1);
              const c2 = Math.max(0, w2);
              const sum = c0 + c1 + c2 || 1;
              bestTri = t;
              bestBary = [c0 / sum, c1 / sum, c2 / sum];
              bestDistSq = 0;
              break;
            }
            const mx = (ax + bx + cx) / 3;
            const my = (ay + by + cy) / 3;
            const d2 = (targetX - mx) * (targetX - mx) + (targetY - my) * (targetY - my);
            if (d2 < bestDistSq) {
              bestDistSq = d2;
              bestTri = t;
              const c0 = Math.max(0, w0);
              const c1 = Math.max(0, w1);
              const c2 = Math.max(0, w2);
              const sum = c0 + c1 + c2;
              bestBary = sum > 1e-6 ? [c0 / sum, c1 / sum, c2 / sum] : [1 / 3, 1 / 3, 1 / 3];
            }
          }

          if (bestTri >= 0) {
            const base = (pSpec.triangleOffset + bestTri) * 3;
            cl.a0 = this.dofOfVertex[tris[base]];
            cl.a1 = this.dofOfVertex[tris[base + 1]];
            cl.a2 = this.dofOfVertex[tris[base + 2]];
            cl.wa0 = bestBary[0];
            cl.wa1 = bestBary[1];
            cl.wa2 = bestBary[2];
            cl.activeOffsetMm = clampedOff;
            // Smoothly reel in large offset jumps (>15mm) so huge ±60mm adjustments cinch gracefully without shock
            const nax =
              cl.wa0 * this.pos[cl.a0 * 3] +
              cl.wa1 * this.pos[cl.a1 * 3] +
              cl.wa2 * this.pos[cl.a2 * 3];
            const nay =
              cl.wa0 * this.pos[cl.a0 * 3 + 1] +
              cl.wa1 * this.pos[cl.a1 * 3 + 1] +
              cl.wa2 * this.pos[cl.a2 * 3 + 1];
            const naz =
              cl.wa0 * this.pos[cl.a0 * 3 + 2] +
              cl.wa1 * this.pos[cl.a1 * 3 + 2] +
              cl.wa2 * this.pos[cl.a2 * 3 + 2];
            const nbx =
              cl.wb0 * this.pos[cl.b0 * 3] +
              cl.wb1 * this.pos[cl.b1 * 3] +
              cl.wb2 * this.pos[cl.b2 * 3];
            const nby =
              cl.wb0 * this.pos[cl.b0 * 3 + 1] +
              cl.wb1 * this.pos[cl.b1 * 3 + 1] +
              cl.wb2 * this.pos[cl.b2 * 3 + 1];
            const nbz =
              cl.wb0 * this.pos[cl.b0 * 3 + 2] +
              cl.wb1 * this.pos[cl.b1 * 3 + 2] +
              cl.wb2 * this.pos[cl.b2 * 3 + 2];
            const curSepM = Math.hypot(nax - nbx, nay - nby, naz - nbz);
            cl.rampGapM = curSepM > cl.restGapM + 0.014 ? curSepM : cl.restGapM;
            cl.cPrev = 0;
            topologyChanged = true;
            changed = true;
          }
        }
      }

      if (stackThicknessMm !== undefined && Number.isFinite(stackThicknessMm)) {
        const clampedStack = Math.max(0.8, Math.min(10, stackThicknessMm));
        cl.restGapM = cl.baseClothHalfSumM + clampedStack * 0.001;
        cl.cPrev = 0;
        changed = true;
      }
    }

    if (topologyChanged) {
      this.rebuildClosureIncidence();
      this.rebuildParkedTailMask();
    this.resetRoutedStraps();
    }
    if (changed) {
      this.stableFrameStreak = 0;
    }
    return changed;
  }

  setClosureEngaged(closureName: string, engaged: boolean): boolean {
    const matching = this.closures.filter((c) => c.name === closureName);
    if (matching.length === 0) return false;
    const pos = this.pos;
    for (const cl of matching) {
      if (engaged) {
        cl.engaged = true;
        cl.manualLockedOpen = false;
        cl.rearmRequired = false;
        cl.cooldownSec = 0;
      } else {
        const wasEngaged = cl.engaged;
        cl.engaged = false;
        cl.manualLockedOpen = true;
        cl.rearmRequired = true;
        cl.cooldownSec = 0.4;
        cl.lastTensionN = 0;
        if (wasEngaged) {
          const [nx, ny, nz] = this.evalClosureSideBNormal(cl);
          const isBtn = cl.kind === 'button' || cl.kind === 'tack_button' || cl.kind === 'tri_glide';
          const kick = isBtn ? 0.14 : 0.08;
          for (const v of [cl.a0, cl.a1, cl.a2]) {
            if (!this.pinnedVertices.has(v)) {
              this.vel[v * 3] += nx * kick;
              this.vel[v * 3 + 1] += ny * kick;
              this.vel[v * 3 + 2] += nz * kick;
              pos[v * 3] += nx * 0.0018;
              pos[v * 3 + 1] += ny * 0.0018;
              pos[v * 3 + 2] += nz * 0.0018;
            }
          }
        }
      }
    }
    this.rebuildParkedTailMask();
    this.resetRoutedStraps();
    this.stableFrameStreak = 0;
    return true;
  }

  setAllClosuresEngaged(engaged: boolean): void {
    const pos = this.pos;
    for (const cl of this.closures) {
      if (engaged) {
        cl.engaged = true;
        cl.manualLockedOpen = false;
        cl.rearmRequired = false;
        cl.cooldownSec = 0;
      } else {
        const wasEngaged = cl.engaged;
        cl.engaged = false;
        cl.manualLockedOpen = true;
        cl.rearmRequired = true;
        cl.cooldownSec = 0.4;
        cl.lastTensionN = 0;
        // Subtle outward release impulse so opening the clasp/buttons visibly parts it free
        if (wasEngaged) {
          const [nx, ny, nz] = this.evalClosureSideBNormal(cl);
          const isBtn = cl.kind === 'button' || cl.kind === 'tack_button' || cl.kind === 'tri_glide';
          const kick = isBtn ? 0.14 : 0.08;
          // For shirt/coat buttons, apply a gentle lateral parting impulse away from center X=0
          const axAvg = (pos[cl.a0 * 3] + pos[cl.a1 * 3] + pos[cl.a2 * 3]) / 3;
          const bxAvg = (pos[cl.b0 * 3] + pos[cl.b1 * 3] + pos[cl.b2 * 3]) / 3;
          const sideKickA = isBtn ? (axAvg >= bxAvg ? 0.14 : -0.14) : 0;
          const sideKickB = isBtn ? -sideKickA * 0.7 : 0;
          for (const v of [cl.a0, cl.a1, cl.a2]) {
            if (!this.pinnedVertices.has(v)) {
              this.vel[v * 3] += nx * kick + sideKickA;
              this.vel[v * 3 + 1] += ny * kick;
              this.vel[v * 3 + 2] += nz * kick;
            }
          }
          if (sideKickB !== 0) {
            for (const v of [cl.b0, cl.b1, cl.b2]) {
              if (!this.pinnedVertices.has(v)) {
                this.vel[v * 3] += sideKickB;
              }
            }
          }
          // Slightly nudge A clear of B if flush
          for (const v of [cl.a0, cl.a1, cl.a2]) {
            if (!this.pinnedVertices.has(v)) {
              pos[v * 3] += nx * 0.0018;
              pos[v * 3 + 1] += ny * 0.0018;
              pos[v * 3 + 2] += nz * 0.0018;
            }
          }
        }
      }
    }
    this.rebuildParkedTailMask();
    this.resetRoutedStraps();
    this.stableFrameStreak = 0;
  }

  private evalClosureSideBNormal(cl: ClosureConstraint): [number, number, number] {
    const pos = this.pos;
    const b0 = cl.b0 * 3, b1 = cl.b1 * 3, b2 = cl.b2 * 3;
    const e1x = pos[b1] - pos[b0], e1y = pos[b1 + 1] - pos[b0 + 1], e1z = pos[b1 + 2] - pos[b0 + 2];
    const e2x = pos[b2] - pos[b0], e2y = pos[b2 + 1] - pos[b0 + 1], e2z = pos[b2 + 2] - pos[b0 + 2];
    const nx = (e1y * e2z - e1z * e2y) * cl.normalSignB;
    const ny = (e1z * e2x - e1x * e2z) * cl.normalSignB;
    const nz = (e1x * e2y - e1y * e2x) * cl.normalSignB;
    const len = Math.hypot(nx, ny, nz) || 1;
    return [nx / len, ny / len, nz / len];
  }

  /**
   * Snapshots start-of-substep membrane strains & hinge dihedral angles for
   * rigid-motion-invariant Rayleigh strain-rate damping.
   */
  private snapshotElementStates(): void {
    const pos = this.pos;
    for (let t = 0; t < this.membraneTris.length; t += 1) {
      const m = this.membraneTris[t];
      const i0 = m.i0 * 3;
      const i1 = m.i1 * 3;
      const i2 = m.i2 * 3;
      const wux = m.su0 * pos[i0] + m.su1 * pos[i1] + m.su2 * pos[i2];
      const wuy = m.su0 * pos[i0 + 1] + m.su1 * pos[i1 + 1] + m.su2 * pos[i2 + 1];
      const wuz = m.su0 * pos[i0 + 2] + m.su1 * pos[i1 + 2] + m.su2 * pos[i2 + 2];
      const wvx = m.sv0 * pos[i0] + m.sv1 * pos[i1] + m.sv2 * pos[i2];
      const wvy = m.sv0 * pos[i0 + 1] + m.sv1 * pos[i1 + 1] + m.sv2 * pos[i2 + 1];
      const wvz = m.sv0 * pos[i0 + 2] + m.sv1 * pos[i1 + 2] + m.sv2 * pos[i2 + 2];
      m.cuPrev = Math.hypot(wux, wuy, wuz) - 1;
      m.cvPrev = Math.hypot(wvx, wvy, wvz) - 1;
      m.cuvPrev = wux * wvx + wuy * wvy + wuz * wvz;
    }

    for (let h = 0; h < this.hinges.length; h += 1) {
      const hg = this.hinges[h];
      const i0 = hg.v0 * 3;
      const i1 = hg.v1 * 3;
      const i2 = hg.v2 * 3;
      const i3 = hg.v3 * 3;
      hg.qxPrev = hg.c0 * pos[i0] + hg.c1 * pos[i1] + hg.c2 * pos[i2] + hg.c3 * pos[i3];
      hg.qyPrev = hg.c0 * pos[i0 + 1] + hg.c1 * pos[i1 + 1] + hg.c2 * pos[i2 + 1] + hg.c3 * pos[i3 + 1];
      hg.qzPrev = hg.c0 * pos[i0 + 2] + hg.c1 * pos[i1 + 2] + hg.c2 * pos[i2 + 2] + hg.c3 * pos[i3 + 2];
    }

    for (let f = 0; f < this.seamFoldSprings.length; f += 1) {
      const sf = this.seamFoldSprings[f];
      const a3 = sf.vA * 3;
      const b3 = sf.vB * 3;
      sf.cPrev =
        Math.hypot(pos[a3] - pos[b3], pos[a3 + 1] - pos[b3 + 1], pos[a3 + 2] - pos[b3 + 2]) -
        sf.restChordM;
    }

    for (let c = 0; c < this.closures.length; c += 1) {
      const cl = this.closures[c];
      if (cl.routedManaged) continue;
      if (!cl.engaged) {
        cl.cPrev = 0;
        continue;
      }
      const a0 = cl.a0 * 3, a1 = cl.a1 * 3, a2 = cl.a2 * 3;
      const b0 = cl.b0 * 3, b1 = cl.b1 * 3, b2 = cl.b2 * 3;
      const ax = cl.wa0 * pos[a0] + cl.wa1 * pos[a1] + cl.wa2 * pos[a2];
      const ay = cl.wa0 * pos[a0 + 1] + cl.wa1 * pos[a1 + 1] + cl.wa2 * pos[a2 + 1];
      const az = cl.wa0 * pos[a0 + 2] + cl.wa1 * pos[a1 + 2] + cl.wa2 * pos[a2 + 2];
      const bx = cl.wb0 * pos[b0] + cl.wb1 * pos[b1] + cl.wb2 * pos[b2];
      const by = cl.wb0 * pos[b0 + 1] + cl.wb1 * pos[b1 + 1] + cl.wb2 * pos[b2 + 1];
      const bz = cl.wb0 * pos[b0 + 2] + cl.wb1 * pos[b1 + 2] + cl.wb2 * pos[b2 + 2];
      const d = Math.hypot(ax - bx, ay - by, az - bz);
      const effRest = Math.max(cl.restGapM, cl.rampGapM);
      cl.cPrev = Math.max(0, d - effRest);
    }
  }

  /**
   * Detects active rigid contact half-spaces (vertices + edge midpoints + triangle centroids)
   * AND active Vertex-Triangle inter-panel/self-contact thickness barriers ONCE per substep
   * (SIGGRAPH 2024 VBD Sec 3.5) so all inner VBD iterations minimize an exact C1 convex quadratic!
   */
  private detectSubstepContacts(): void {
    const nVerts = this.vertexCount;
    this.contactActive.fill(0);
    this.contactBodyIdx.fill(-1);
    this.activeRigidFaceCount = 0;
    this.rfHead.fill(-1);
    this.rfRefCount = 0;
    this.activeVtCount = 0;
    this.vtHead.fill(-1);
    this.vtRefCount = 0;
    for (let b = 0; b < this.dynamicBodies.length; b += 1) {
      const body = this.dynamicBodies[b];
      body.contactVerts.length = 0;
      body.contactFaces.length = 0;
      quatToRotMatrix(body.quat, body.rot);
    }

    const pos = this.pos;
    const out = this.queryOut;
    const detectBand = 0.014; // 14mm broad capture band around margin

    if (this.colliders.length > 0) {
      this.contactVertDist.fill(1.0);
      // 1a. Per-vertex rigid collider half-spaces (static & 6-DOF dynamic bodies)
      for (let i = 0; i < nVerts; i += 1) {
        if (this.invMass[i] === 0 || this.pinnedVertices.has(i)) continue;
        const i3 = i * 3;
        const px = pos[i3];
        const py = pos[i3 + 1];
        const pz = pos[i3 + 2];
        const margin = this.thicknessOfVertex[i] * 0.5 + 0.0036;

        let bestDist = margin + detectBand;
        let hit = false;
        let bestColliderIdx = -1;
        let bNx = 0;
        let bNy = 1;
        let bNz = 0;
        for (let c = 0; c < this.colliders.length; c += 1) {
          if (!this.colliders[c].query(px, py, pz, out)) continue;
          if (out.distanceM < bestDist) {
            bestDist = out.distanceM;
            bestColliderIdx = c;
            bNx = out.nx;
            bNy = out.ny;
            bNz = out.nz;
            hit = true;
          }
        }
        if (hit) {
          this.contactVertDist[i] = bestDist;
          const bodyIdx = this.colliderDynamicBodyIdx[bestColliderIdx] ?? -1;
          // Curvature-aware ridge margin on static mannequins/forms; crisp leather-thickness margin (+1.6mm)
          // on dynamic rigid payloads so they nest cleanly inside finished gusset depth & sit flat on the base!
          const ridgeBoost = bodyIdx < 0 && bNy > 0.06 ? (bNy - 0.06) * 0.0098 : 0;
          const effMargin =
            bodyIdx >= 0 ? this.thicknessOfVertex[i] * 0.5 + 0.0016 : margin + ridgeBoost;
          this.contactActive[i] = 1;
          this.contactBodyIdx[i] = bodyIdx;
          this.contactEffMargin[i] = effMargin;
          if (bodyIdx >= 0) {
            const body = this.dynamicBodies[bodyIdx];
            const R = body.rot;
            // World surface point on body: s = p - bestDist * n
            const sx = px - bestDist * bNx - body.pos[0];
            const sy = py - bestDist * bNy - body.pos[1];
            const sz = pz - bestDist * bNz - body.pos[2];
            this.contactLocalPx[i] = R[0] * sx + R[3] * sy + R[6] * sz;
            this.contactLocalPy[i] = R[1] * sx + R[4] * sy + R[7] * sz;
            this.contactLocalPz[i] = R[2] * sx + R[5] * sy + R[8] * sz;
            this.contactLocalNx[i] = R[0] * bNx + R[3] * bNy + R[6] * bNz;
            this.contactLocalNy[i] = R[1] * bNx + R[4] * bNy + R[7] * bNz;
            this.contactLocalNz[i] = R[2] * bNx + R[5] * bNy + R[8] * bNz;
            body.contactVerts.push(i);
          } else {
            this.contactPlaneNx[i] = bNx;
            this.contactPlaneNy[i] = bNy;
            this.contactPlaneNz[i] = bNz;
            this.contactPlaneOffset[i] = bNx * px + bNy * py + bNz * pz - bestDist + effMargin;
          }
        }
      }

      const pushRigidFace = (
        v0: number,
        v1: number,
        v2: number,
        w0: number,
        w1: number,
        w2: number,
        nx: number,
        ny: number,
        nz: number,
        offset: number,
        kc: number,
        bodyIdx: number,
        cx: number,
        cy: number,
        cz: number,
        bestDist: number,
        effMargin: number,
      ): void => {
        let localPx = 0, localPy = 0, localPz = 0;
        let localNx = 0, localNy = 0, localNz = 0;
        if (bodyIdx >= 0) {
          const body = this.dynamicBodies[bodyIdx];
          const R = body.rot;
          const sx = cx - bestDist * nx - body.pos[0];
          const sy = cy - bestDist * ny - body.pos[1];
          const sz = cz - bestDist * nz - body.pos[2];
          localPx = R[0] * sx + R[3] * sy + R[6] * sz;
          localPy = R[1] * sx + R[4] * sy + R[7] * sz;
          localPz = R[2] * sx + R[5] * sy + R[8] * sz;
          localNx = R[0] * nx + R[3] * ny + R[6] * nz;
          localNy = R[1] * nx + R[4] * ny + R[7] * nz;
          localNz = R[2] * nx + R[5] * ny + R[8] * nz;
        }
        const idx = this.activeRigidFaceCount++;
        if (idx < this.rigidFaceContacts.length) {
          const entry = this.rigidFaceContacts[idx];
          entry.v0 = v0;
          entry.v1 = v1;
          entry.v2 = v2;
          entry.w0 = w0;
          entry.w1 = w1;
          entry.w2 = w2;
          entry.nx = nx;
          entry.ny = ny;
          entry.nz = nz;
          entry.offset = offset;
          entry.kc = kc;
          entry.bodyIdx = bodyIdx;
          entry.localPx = localPx;
          entry.localPy = localPy;
          entry.localPz = localPz;
          entry.localNx = localNx;
          entry.localNy = localNy;
          entry.localNz = localNz;
          entry.effMargin = effMargin;
        } else {
          this.rigidFaceContacts.push({
            v0,
            v1,
            v2,
            w0,
            w1,
            w2,
            nx,
            ny,
            nz,
            offset,
            kc,
            bodyIdx,
            localPx,
            localPy,
            localPz,
            localNx,
            localNy,
            localNz,
            effMargin,
          });
        }
        if (bodyIdx >= 0) {
          this.dynamicBodies[bodyIdx].contactFaces.push(idx);
        }
        const slots = v2 >= 0 ? 3 : 2;
        this.ensureRfRefCapacity(this.rfRefCount + slots);
        const link = (v: number, w: number) => {
          const r = this.rfRefCount++;
          this.rfRefIdx[r] = idx;
          this.rfRefWeight[r] = w;
          this.rfNext[r] = this.rfHead[v];
          this.rfHead[v] = r;
        };
        link(v0, w0);
        link(v1, w1);
        if (v2 >= 0) link(v2, w2);
      };

      const faceDetectBand = 0.0016; // Only catch genuine chord-slicing (< ~3.2mm), zero chatter on smooth regions!
      const vertCloseGate = 0.011;

      // 1b. Unique edge-midpoint rigid SDF contacts (only on edges very close to a collider)
      for (let e = 0; e < this.edgeCount; e += 1) {
        const a = this.edgeV0[e];
        const b = this.edgeV1[e];
        if (this.contactVertDist[a] > vertCloseGate && this.contactVertDist[b] > vertCloseGate) {
          continue;
        }
        if (this.pinnedVertices.has(a) && this.pinnedVertices.has(b)) continue;
        const a3 = a * 3;
        const b3 = b * 3;
        const mx = 0.5 * (pos[a3] + pos[b3]);
        const my = 0.5 * (pos[a3 + 1] + pos[b3 + 1]);
        const mz = 0.5 * (pos[a3 + 2] + pos[b3 + 2]);
        const effMargin = this.edgeThickness[e] * 0.5 + 0.0014;

        let bestDist = effMargin + faceDetectBand;
        let hit = false;
        let bestColliderIdx = -1;
        let bNx = 0, bNy = 1, bNz = 0;
        for (let c = 0; c < this.colliders.length; c += 1) {
          if (!this.colliders[c].query(mx, my, mz, out)) continue;
          if (out.distanceM < bestDist) {
            bestDist = out.distanceM;
            bestColliderIdx = c;
            bNx = out.nx;
            bNy = out.ny;
            bNz = out.nz;
            hit = true;
          }
        }
        if (hit) {
          pushRigidFace(
            a,
            b,
            -1,
            0.5,
            0.5,
            0,
            bNx,
            bNy,
            bNz,
            bNx * mx + bNy * my + bNz * mz - bestDist + effMargin,
            this.edgeContactK[e] * 0.5,
            this.colliderDynamicBodyIdx[bestColliderIdx] ?? -1,
            mx,
            my,
            mz,
            bestDist,
            effMargin,
          );
        }
      }

      // 1c. Triangle-centroid rigid SDF contacts (only on triangles very close to a collider)
      for (let t = 0; t < this.triCount; t += 1) {
        const i0 = this.triV0[t];
        const i1 = this.triV1[t];
        const i2 = this.triV2[t];
        if (
          this.contactVertDist[i0] > vertCloseGate &&
          this.contactVertDist[i1] > vertCloseGate &&
          this.contactVertDist[i2] > vertCloseGate
        ) {
          continue;
        }
        const a3 = i0 * 3;
        const b3 = i1 * 3;
        const c3 = i2 * 3;
        const cx = (pos[a3] + pos[b3] + pos[c3]) / 3;
        const cy = (pos[a3 + 1] + pos[b3 + 1] + pos[c3 + 1]) / 3;
        const cz = (pos[a3 + 2] + pos[b3 + 2] + pos[c3 + 2]) / 3;
        const effMargin = this.triThickness[t] * 0.5 + 0.0014;

        let bestDist = effMargin + faceDetectBand;
        let hit = false;
        let bestColliderIdx = -1;
        let bNx = 0, bNy = 1, bNz = 0;
        for (let c = 0; c < this.colliders.length; c += 1) {
          if (!this.colliders[c].query(cx, cy, cz, out)) continue;
          if (out.distanceM < bestDist) {
            bestDist = out.distanceM;
            bestColliderIdx = c;
            bNx = out.nx;
            bNy = out.ny;
            bNz = out.nz;
            hit = true;
          }
        }
        if (hit) {
          pushRigidFace(
            i0,
            i1,
            i2,
            1 / 3,
            1 / 3,
            1 / 3,
            bNx,
            bNy,
            bNz,
            bNx * cx + bNy * cy + bNz * cz - bestDist + effMargin,
            this.triContactK[t] * 0.5,
            this.colliderDynamicBodyIdx[bestColliderIdx] ?? -1,
            cx,
            cy,
            cz,
            bestDist,
            effMargin,
          );
        }
      }
    }

    // 2. Coupled Vertex-Triangle inter-panel & self-contact thickness barriers
    if (this.enableSelfContact && this.triCount > 0) {
      this.activeVtCount = this.triSpatialHash.detectContacts({
        pos,
        prevPos: this.prevPos,
        invMass: this.invMass,
        panelIdOfVertex: this.panelIdOfVertex,
        thicknessOfVertex: this.thicknessOfVertex,
        contactStiffOfVertex: this.contactStiffOfVertex,
        isSeamVertex: this.isSeamVertex,
        seamConnectedPanels: this.seamConnectedPanels,
        pinnedVertices: this.pinnedVertices,
        triV0: this.triV0,
        triV1: this.triV1,
        triV2: this.triV2,
        triPanel: this.triPanel,
        triThickness: this.triThickness,
        triHasSeamVert: this.triHasSeamVert,
        triCount: this.triCount,
        vertexCount: nVerts,
        samePanelNbrOff: this.samePanelNbrOff,
        samePanelNbrIdx: this.samePanelNbrIdx,
        ...(this.maxLayerOrder > 0
          ? {
              layerOrderOfVertex: this.layerOrderOfVertex,
              triLayerOrder: this.triLayerOrder,
              bodyCenterZ: this.bodyCenterZ,
              bodyShoulderY: this.bodyShoulderY,
              bodyIsCanine: this.bodyIsCanine,
              bodySpineY: this.bodySpineY,
            }
          : {}),
        out: this.vtContacts,
      });

      this.ensureVtRefCapacity(this.activeVtCount * 4);
      const linkVt = (v: number, cIdx: number, role: number) => {
        const r = this.vtRefCount++;
        this.vtRefIdx[r] = cIdx;
        this.vtRefRole[r] = role;
        this.vtNext[r] = this.vtHead[v];
        this.vtHead[v] = r;
      };
      for (let k = 0; k < this.activeVtCount; k += 1) {
        const c = this.vtContacts[k];
        if (
          this.parkedTailVertex[c.v] ||
          this.parkedTailVertex[c.a] ||
          this.parkedTailVertex[c.b] ||
          this.parkedTailVertex[c.c] ||
          this.routedStrapVertexMask[c.v] ||
          this.routedStrapVertexMask[c.a] ||
          this.routedStrapVertexMask[c.b] ||
          this.routedStrapVertexMask[c.c] ||
          this.foldedSlaveMask[c.v] ||
          this.foldedSlaveMask[c.a] ||
          this.foldedSlaveMask[c.b] ||
          this.foldedSlaveMask[c.c] ||
          this.bondedAttachedMask[c.v] ||
          this.bondedAttachedMask[c.a] ||
          this.bondedAttachedMask[c.b] ||
          this.bondedAttachedMask[c.c]
        ) {
          continue;
        }
        linkVt(c.v, k, 0);
        if (c.w0 > 1e-4) linkVt(c.a, k, 1);
        if (c.w1 > 1e-4) linkVt(c.b, k, 2);
        if (c.w2 > 1e-4) linkVt(c.c, k, 3);
      }
    }
  }

  /**
   * Executes one exact per-vertex AVBD 3x3 Newton-Cholesky update for vertex `vi`,
   * simultaneously minimizing inertia + all incident membranes + bending hinges +
   * dart zippers + seam zippers + SDF/ground contacts + Coulomb friction + grab.
   */
  private solveVertexBlock(
    vi: number,
    invH: number,
    invH2: number,
    stitchProgress: number,
    frictionScale: number,
  ): boolean {
    const mV = this.mass[vi];
    if (
      mV <= 1e-12 ||
      this.routedStrapVertexMask[vi] === 1 ||
      this.foldedSlaveMask[vi] === 1 ||
      this.bondedAttachedMask[vi] === 1
    ) {
      return false;
    }
    const pinned = this.pinnedVertices.get(vi);
    const v3 = vi * 3;
    const pos = this.pos;
    if (pinned) {
      pos[v3] = pinned[0];
      pos[v3 + 1] = pinned[1];
      pos[v3 + 2] = pinned[2];
      return false;
    }
    if (this.maxDelayedLayerOrder > 0) {
      const lDelay = this.layerDelayOfVertex[vi];
      if (lDelay > 0 && this.simTimeSeconds < lDelay) {
        return false;
      }
    }

    const px = pos[v3];
    const py = pos[v3 + 1];
    const pz = pos[v3 + 2];

    // 1. Inertial term: (m / h^2) (x - y), H += (m / h^2) I_3
    const mInvH2 = mV * invH2;
    let gx = mInvH2 * (px - this.inertiaTarget[v3]);
    let gy = mInvH2 * (py - this.inertiaTarget[v3 + 1]);
    let gz = mInvH2 * (pz - this.inertiaTarget[v3 + 2]);
    let h00 = mInvH2;
    let h01 = 0;
    let h02 = 0;
    let h11 = mInvH2;
    let h12 = 0;
    let h22 = mInvH2;

    const isViParked = this.parkedTailVertex[vi] === 1;
    // 2. Incident Orthotropic 2D Membrane Triangles (Warp + Weft + Bias Shear + Rayleigh Damping)
    const tEnd = this.vTriOff[vi + 1];
    for (let ptr = this.vTriOff[vi]; ptr < tEnd; ptr += 1) {
      const m = this.membraneTris[this.vTriIdx[ptr]];
      // Mechanically decouple active cloth from analytically parked tail triangles past an engaged `tri_glide`!
      if (
        !isViParked &&
        (this.parkedTailVertex[m.i0] || this.parkedTailVertex[m.i1] || this.parkedTailVertex[m.i2])
      ) {
        continue;
      }
      const corner = this.vTriCorner[ptr];
      const su = corner === 0 ? m.su0 : corner === 1 ? m.su1 : m.su2;
      const sv = corner === 0 ? m.sv0 : corner === 1 ? m.sv1 : m.sv2;

      const i0 = m.i0 * 3;
      const i1 = m.i1 * 3;
      const i2 = m.i2 * 3;
      const wux = m.su0 * pos[i0] + m.su1 * pos[i1] + m.su2 * pos[i2];
      const wuy = m.su0 * pos[i0 + 1] + m.su1 * pos[i1 + 1] + m.su2 * pos[i2 + 1];
      const wuz = m.su0 * pos[i0 + 2] + m.su1 * pos[i1 + 2] + m.su2 * pos[i2 + 2];
      const wvx = m.sv0 * pos[i0] + m.sv1 * pos[i1] + m.sv2 * pos[i2];
      const wvy = m.sv0 * pos[i0 + 1] + m.sv1 * pos[i1 + 1] + m.sv2 * pos[i2 + 1];
      const wvz = m.sv0 * pos[i0 + 2] + m.sv1 * pos[i1 + 2] + m.sv2 * pos[i2 + 2];

      const dampFactor = m.betaM * invH;

      // 2a. Warp stretch E_u = 0.5 * ku * (||w_u|| - 1)^2 + Rayleigh
      const lu = Math.hypot(wux, wuy, wuz);
      if (lu > 1e-8 && su !== 0) {
        const invLu = 1 / lu;
        const ux = wux * invLu;
        const uy = wuy * invLu;
        const uz = wuz * invLu;
        const Cu = lu - 1;
        const fEff = m.ku * (Cu + dampFactor * (Cu - m.cuPrev));
        const fSu = fEff * su;
        gx += fSu * ux;
        gy += fSu * uy;
        gz += fSu * uz;

        const kAxial = m.ku * (1 + dampFactor) * su * su;
        // Exact SPD geometric stiffness under tension (clamped >= 0 under compression so wrinkling stays SPD)
        const kTang = Cu > 0 ? m.ku * (Cu * invLu) * su * su : 0;
        const kDiff = kAxial - kTang;
        h00 += kTang + kDiff * ux * ux;
        h01 += kDiff * ux * uy;
        h02 += kDiff * ux * uz;
        h11 += kTang + kDiff * uy * uy;
        h12 += kDiff * uy * uz;
        h22 += kTang + kDiff * uz * uz;
      }

      // 2b. Weft stretch E_v = 0.5 * kv * (||w_v|| - 1)^2 + Rayleigh
      const lv = Math.hypot(wvx, wvy, wvz);
      if (lv > 1e-8 && sv !== 0) {
        const invLv = 1 / lv;
        const vx = wvx * invLv;
        const vy = wvy * invLv;
        const vz = wvz * invLv;
        const Cv = lv - 1;
        const fEff = m.kv * (Cv + dampFactor * (Cv - m.cvPrev));
        const fSv = fEff * sv;
        gx += fSv * vx;
        gy += fSv * vy;
        gz += fSv * vz;

        const kAxial = m.kv * (1 + dampFactor) * sv * sv;
        const kTang = Cv > 0 ? m.kv * (Cv * invLv) * sv * sv : 0;
        const kDiff = kAxial - kTang;
        h00 += kTang + kDiff * vx * vx;
        h01 += kDiff * vx * vy;
        h02 += kDiff * vx * vz;
        h11 += kTang + kDiff * vy * vy;
        h12 += kDiff * vy * vz;
        h22 += kTang + kDiff * vz * vz;
      }

      // 2c. In-plane bias shear E_uv = 0.5 * ks * (w_u . w_v)^2 + Rayleigh
      const Cuv = wux * wvx + wuy * wvy + wuz * wvz;
      const sx = su * wvx + sv * wux;
      const sy = su * wvy + sv * wuy;
      const sz = su * wvz + sv * wuz;
      const fShear = m.ks * (Cuv + dampFactor * (Cuv - m.cuvPrev));
      gx += fShear * sx;
      gy += fShear * sy;
      gz += fShear * sz;

      const kShear = m.ks * (1 + dampFactor);
      const kIso = 2 * m.ks * su * sv * Cuv;
      const kIsoPos = kIso > 0 ? kIso : 0;
      h00 += kIsoPos + kShear * sx * sx;
      h01 += kShear * sx * sy;
      h02 += kShear * sx * sz;
      h11 += kIsoPos + kShear * sy * sy;
      h12 += kShear * sy * sz;
      h22 += kIsoPos + kShear * sz * sz;
    }

    // 3. Incident Bergou Quadratic Isometric Bending Hinges + Rayleigh Damping
    // Strictly quadratic & convex: 15x faster than atan2 dihedral hinges with exact diagonal Hessian k*c^2*I_3!
    const hEnd = this.vHingeOff[vi + 1];
    for (let ptr = this.vHingeOff[vi]; ptr < hEnd; ptr += 1) {
      const hg = this.hinges[this.vHingeIdx[ptr]];
      if (
        !isViParked &&
        (this.parkedTailVertex[hg.v0] ||
          this.parkedTailVertex[hg.v1] ||
          this.parkedTailVertex[hg.v2] ||
          this.parkedTailVertex[hg.v3])
      ) {
        continue;
      }
      const role = this.vHingeRole[ptr];
      const cr = role === 0 ? hg.c0 : role === 1 ? hg.c1 : role === 2 ? hg.c2 : hg.c3;
      if (cr === 0) continue;

      const i0 = hg.v0 * 3;
      const i1 = hg.v1 * 3;
      const i2 = hg.v2 * 3;
      const i3 = hg.v3 * 3;
      const qx = hg.c0 * pos[i0] + hg.c1 * pos[i1] + hg.c2 * pos[i2] + hg.c3 * pos[i3];
      const qy = hg.c0 * pos[i0 + 1] + hg.c1 * pos[i1 + 1] + hg.c2 * pos[i2 + 1] + hg.c3 * pos[i3 + 1];
      const qz = hg.c0 * pos[i0 + 2] + hg.c1 * pos[i1 + 2] + hg.c2 * pos[i2 + 2] + hg.c3 * pos[i3 + 2];

      const bDamp = hg.betaB * invH;
      const kCr = hg.kIso * cr;
      gx += kCr * (qx + bDamp * (qx - hg.qxPrev));
      gy += kCr * (qy + bDamp * (qy - hg.qyPrev));
      gz += kCr * (qz + bDamp * (qz - hg.qzPrev));

      const kDiag = hg.kIso * (1 + bDamp) * cr * cr;
      h00 += kDiag;
      h11 += kDiag;
      h22 += kDiag;
    }

    // 4. Incident AVBD Dart V-Slit Zippers
    const dEnd = this.vDartOff[vi + 1];
    for (let ptr = this.vDartOff[vi]; ptr < dEnd; ptr += 1) {
      const dp = this.dartPairs[this.vDartIdx[ptr]];
      const isRight = this.vDartSide[ptr] === 1;
      const localRamp = smoothstep((stitchProgress - dp.orderFrac * 0.25) / 0.75);
      const targetDist = dp.initialDistM * (1 - localRamp);

      const l3 = dp.vLeft * 3;
      const r3 = dp.vRight * 3;
      // r = xLeft - xRight (positive force pushes vLeft toward vRight)
      const rx = pos[l3] - pos[r3];
      const ry = pos[l3 + 1] - pos[r3 + 1];
      const rz = pos[l3 + 2] - pos[r3 + 2];
      const sign = isRight ? -1 : 1;

      if (targetDist <= 1e-6) {
        // Zero-gap stitched dart: exact singularity-free quadratic energy 0.5*mu*||r||^2 + lambda.r
        gx += sign * (dp.mu * rx + dp.lx);
        gy += sign * (dp.mu * ry + dp.ly);
        gz += sign * (dp.mu * rz + dp.lz);
        h00 += dp.mu;
        h11 += dp.mu;
        h22 += dp.mu;
      } else {
        const d = Math.hypot(rx, ry, rz);
        if (d > targetDist + 1e-6 && d > 1e-8) {
          const invD = 1 / d;
          const nx = rx * invD;
          const ny = ry * invD;
          const nz = rz * invD;
          const C = d - targetDist;
          const f = dp.mu * C;
          gx += sign * f * nx;
          gy += sign * f * ny;
          gz += sign * f * nz;
          const kTang = f * invD;
          const kDiff = dp.mu - kTang;
          h00 += kTang + kDiff * nx * nx;
          h01 += kDiff * nx * ny;
          h02 += kDiff * nx * nz;
          h11 += kTang + kDiff * ny * ny;
          h12 += kDiff * ny * nz;
          h22 += kTang + kDiff * nz * nz;
        }
      }
    }

    // 5. Incident AVBD Arc-Length Barycentric Seam Zippers
    const sEnd = this.vSeamOff[vi + 1];
    for (let ptr = this.vSeamOff[vi]; ptr < sEnd; ptr += 1) {
      const sp = this.seamPairs[this.vSeamIdx[ptr]];
      if (sp.routedManaged) continue;
      const isB = this.vSeamSide[ptr] === 1;
      const bw = this.vSeamWeight[ptr];
      const targetDist = sp.targetGapM + (sp.initialDistM - sp.targetGapM) * (1 - stitchProgress);

      const a0 = sp.a0 * 3;
      const a1 = sp.a1 * 3;
      const a2 = sp.a2 * 3;
      const b0 = sp.b0 * 3;
      const b1 = sp.b1 * 3;
      const b2 = sp.b2 * 3;

      const ax = sp.wa0 * pos[a0] + sp.wa1 * pos[a1] + sp.wa2 * pos[a2];
      const ay = sp.wa0 * pos[a0 + 1] + sp.wa1 * pos[a1 + 1] + sp.wa2 * pos[a2 + 1];
      const az = sp.wa0 * pos[a0 + 2] + sp.wa1 * pos[a1 + 2] + sp.wa2 * pos[a2 + 2];
      let bx = sp.wb0 * pos[b0] + sp.wb1 * pos[b1] + sp.wb2 * pos[b2];
      let by = sp.wb0 * pos[b0 + 1] + sp.wb1 * pos[b1 + 1] + sp.wb2 * pos[b2 + 1];
      let bz = sp.wb0 * pos[b0 + 2] + sp.wb1 * pos[b1 + 2] + sp.wb2 * pos[b2 + 2];
      if (sp.normalOffsetM && sp.normalSignB) {
        const e1x = pos[b1] - pos[b0];
        const e1y = pos[b1 + 1] - pos[b0 + 1];
        const e1z = pos[b1 + 2] - pos[b0 + 2];
        const e2x = pos[b2] - pos[b0];
        const e2y = pos[b2 + 1] - pos[b0 + 1];
        const e2z = pos[b2 + 2] - pos[b0 + 2];
        const nbx = e1y * e2z - e1z * e2y;
        const nby = e1z * e2x - e1x * e2z;
        const nbz = e1x * e2y - e1y * e2x;
        const nLen = Math.hypot(nbx, nby, nbz);
        if (nLen > 1e-10) {
          const sOff = (sp.normalSignB * sp.normalOffsetM) / nLen;
          bx += nbx * sOff;
          by += nby * sOff;
          bz += nbz * sOff;
        }
      }

      const rx = ax - bx;
      const ry = ay - by;
      const rz = az - bz;
      const signW = isB ? -bw : bw;
      const bw2 = bw * bw;

      if (targetDist <= 1e-6) {
        // Zero-gap butt/saddle/french seam: exact quadratic + AVBD dual multiplier
        gx += signW * (sp.mu * rx + sp.lx);
        gy += signW * (sp.mu * ry + sp.ly);
        gz += signW * (sp.mu * rz + sp.lz);
        const kDiag = bw2 * sp.mu;
        h00 += kDiag;
        h11 += kDiag;
        h22 += kDiag;
      } else {
        const d = Math.hypot(rx, ry, rz);
        if (d > targetDist + 1e-6 && d > 1e-8) {
          const invD = 1 / d;
          const nx = rx * invD;
          const ny = ry * invD;
          const nz = rz * invD;
          const C = d - targetDist;
          const f = sp.mu * C;
          gx += signW * f * nx;
          gy += signW * f * ny;
          gz += signW * f * nz;
          const kTang = bw2 * f * invD;
          const kDiff = bw2 * sp.mu - kTang;
          h00 += kTang + kDiff * nx * nx;
          h01 += kDiff * nx * ny;
          h02 += kDiff * nx * nz;
          h11 += kTang + kDiff * ny * ny;
          h12 += kDiff * ny * nz;
          h22 += kTang + kDiff * nz * nz;
        }
      }
    }

    // 5b. Incident Inter-Panel Seam Corner Fold Springs (rotation-invariant rest-chord + Rayleigh damping)
    const fEnd = this.vFoldOff[vi + 1];
    if (fEnd > this.vFoldOff[vi]) {
      const foldRamp = 0.25 + 0.75 * stitchProgress;
      for (let ptr = this.vFoldOff[vi]; ptr < fEnd; ptr += 1) {
        const sf = this.seamFoldSprings[this.vFoldIdx[ptr]];
        const isB = this.vFoldSide[ptr] === 1;
        const a3 = sf.vA * 3;
        const b3 = sf.vB * 3;
        const rx = pos[a3] - pos[b3];
        const ry = pos[a3 + 1] - pos[b3 + 1];
        const rz = pos[a3 + 2] - pos[b3 + 2];
        const d = Math.hypot(rx, ry, rz);
        if (d <= 1e-7) continue;
        const invD = 1 / d;
        const nx = rx * invD;
        const ny = ry * invD;
        const nz = rz * invD;
        const C = d - sf.restChordM;
        const kEff = sf.kFold * foldRamp;
        const damp = sf.betaFold * invH;
        const fScalar = kEff * (C + damp * (C - sf.cPrev));
        const sign = isB ? -1 : 1;
        gx += sign * fScalar * nx;
        gy += sign * fScalar * ny;
        gz += sign * fScalar * nz;

        const kAxial = kEff * (1 + damp);
        // Clamp tangential geometric stiffness >= 0 under compression so 3x3 Hessian stays strictly SPD
        const kTang = C > 0 ? kEff * (C * invD) : 0;
        const kDiff = kAxial - kTang;
        h00 += kTang + kDiff * nx * nx;
        h01 += kDiff * nx * ny;
        h02 += kDiff * nx * nz;
        h11 += kTang + kDiff * ny * ny;
        h12 += kDiff * ny * nz;
        h22 += kTang + kDiff * nz * nz;
      }
    }

    // 5c. Incident First-Class Bag Closures (`turn_lock` / `magnetic_snap`)
    // Strictly conservative central-force potential E = 0.5 * k * max(0, ||pA - pB|| - targetDist)^2:
    // conserves linear AND angular momentum identically (zero phantom couple!) while V-T maintains exact layer standoff!
    const cEnd = this.vClosureOff[vi + 1];
    if (cEnd > this.vClosureOff[vi]) {
      for (let ptr = this.vClosureOff[vi]; ptr < cEnd; ptr += 1) {
        const cl = this.closures[this.vClosureIdx[ptr]];
        if (!cl.engaged || cl.routedManaged) continue;
        const isB = this.vClosureSide[ptr] === 1;
        const bw = this.vClosureWeight[ptr];

        const a0 = cl.a0 * 3, a1 = cl.a1 * 3, a2 = cl.a2 * 3;
        const b0 = cl.b0 * 3, b1 = cl.b1 * 3, b2 = cl.b2 * 3;
        const ax = cl.wa0 * pos[a0] + cl.wa1 * pos[a1] + cl.wa2 * pos[a2];
        const ay = cl.wa0 * pos[a0 + 1] + cl.wa1 * pos[a1 + 1] + cl.wa2 * pos[a2 + 1];
        const az = cl.wa0 * pos[a0 + 2] + cl.wa1 * pos[a1 + 2] + cl.wa2 * pos[a2 + 2];
        const bx = cl.wb0 * pos[b0] + cl.wb1 * pos[b1] + cl.wb2 * pos[b2];
        const by = cl.wb0 * pos[b0 + 1] + cl.wb1 * pos[b1 + 1] + cl.wb2 * pos[b2 + 1];
        const bz = cl.wb0 * pos[b0 + 2] + cl.wb1 * pos[b1 + 2] + cl.wb2 * pos[b2 + 2];

        const rx = ax - bx;
        const ry = ay - by;
        const rz = az - bz;
        const d = Math.hypot(rx, ry, rz);
        const effRest = Math.max(cl.restGapM, cl.rampGapM);
        const targetDist = effRest + (cl.initialDistM - effRest) * (1 - stitchProgress);
        if (d > targetDist + 1e-6 && d > 1e-8) {
          const invD = 1 / d;
          const nx = rx * invD;
          const ny = ry * invD;
          const nz = rz * invD;
          const C = d - targetDist;
          const kEff = cl.kClasp * (0.25 + 0.75 * stitchProgress);
          const damp = cl.betaClasp * invH;
          const f = Math.max(0, kEff * (C + damp * (C - cl.cPrev)));
          const signW = isB ? -bw : bw;
          gx += signW * f * nx;
          gy += signW * f * ny;
          gz += signW * f * nz;
          const bw2 = bw * bw;
          const kAxial = bw2 * kEff * (1 + damp);
          const kTang = bw2 * f * invD;
          const kDiff = kAxial - kTang;
          h00 += kTang + kDiff * nx * nx;
          h01 += kDiff * nx * ny;
          h02 += kDiff * nx * nz;
          h11 += kTang + kDiff * ny * ny;
          h12 += kDiff * ny * nz;
          h22 += kTang + kDiff * nz * nz;
        }
      }
    }

    // 5d. Unilateral Long-Range Attachment (LRA) Inextensible Strap Tether (active only when taut!)
    const lra = this.lraTetherByVertex.get(vi);
    if (lra) {
      const rx = px - lra.anchorX;
      const ry = py - lra.anchorY;
      const rz = pz - lra.anchorZ;
      const dist = Math.hypot(rx, ry, rz);
      if (dist > lra.maxLenM && dist > 1e-8) {
        const invD = 1 / dist;
        const nx = rx * invD;
        const ny = ry * invD;
        const nz = rz * invD;
        const C = dist - lra.maxLenM;
        const f = lra.kLra * C;
        gx += f * nx;
        gy += f * ny;
        gz += f * nz;
        const kTang = f * invD;
        const kDiff = lra.kLra - kTang;
        h00 += kTang + kDiff * nx * nx;
        h01 += kDiff * nx * ny;
        h02 += kDiff * nx * nz;
        h11 += kTang + kDiff * ny * ny;
        h12 += kDiff * ny * nz;
        h22 += kTang + kDiff * nz * nz;
      }
    }

    // 6. Rigid Contact Convex Half-Space (static colliders & live 6-DOF dynamic rigid payloads)
    //    + Tabletop Ground Plane + Smooth VBD/IPC Coulomb Friction
    let inContact = false;
    const halfThick = this.thicknessOfVertex[vi] * 0.5;
    const muFric = this.frictionOfVertex[vi] * frictionScale;
    const dxPrevX = px - this.prevPos[v3];
    const dxPrevY = py - this.prevPos[v3 + 1];
    const dxPrevZ = pz - this.prevPos[v3 + 2];
    // Tight IPC static-to-kinetic friction regularization (0.15-0.25mm/substep):
    // holds heavy waistbands & shoulders statically on slopes without creeping, while C1-smooth!
    const epsU = this.mode === 'pro' ? 0.00015 : 0.00025;

    if (this.contactActive[vi]) {
      const bodyIdx = this.contactBodyIdx[vi];
      let nx: number, ny: number, nz: number, phi: number;
      let relDx = dxPrevX, relDy = dxPrevY, relDz = dxPrevZ;

      if (bodyIdx >= 0) {
        const body = this.dynamicBodies[bodyIdx];
        const R = body.rot;
        const Rp = body.prevRot;
        const lpx = this.contactLocalPx[vi], lpy = this.contactLocalPy[vi], lpz = this.contactLocalPz[vi];
        const lnx = this.contactLocalNx[vi], lny = this.contactLocalNy[vi], lnz = this.contactLocalNz[vi];
        const swx = body.pos[0] + R[0] * lpx + R[1] * lpy + R[2] * lpz;
        const swy = body.pos[1] + R[3] * lpx + R[4] * lpy + R[5] * lpz;
        const swz = body.pos[2] + R[6] * lpx + R[7] * lpy + R[8] * lpz;
        nx = R[0] * lnx + R[1] * lny + R[2] * lnz;
        ny = R[3] * lnx + R[4] * lny + R[5] * lnz;
        nz = R[6] * lnx + R[7] * lny + R[8] * lnz;
        phi = this.contactEffMargin[vi] - (nx * (px - swx) + ny * (py - swy) + nz * (pz - swz));
        // Frame-invariant relative slip between leather vertex and moving rigid payload!
        const spx = body.prevPos[0] + Rp[0] * lpx + Rp[1] * lpy + Rp[2] * lpz;
        const spy = body.prevPos[1] + Rp[3] * lpx + Rp[4] * lpy + Rp[5] * lpz;
        const spz = body.prevPos[2] + Rp[6] * lpx + Rp[7] * lpy + Rp[8] * lpz;
        relDx = dxPrevX - (swx - spx);
        relDy = dxPrevY - (swy - spy);
        relDz = dxPrevZ - (swz - spz);
      } else {
        nx = this.contactPlaneNx[vi];
        ny = this.contactPlaneNy[vi];
        nz = this.contactPlaneNz[vi];
        phi = this.contactPlaneOffset[vi] - (nx * px + ny * py + nz * pz);
      }

      if (phi > 0) {
        inContact = true;
        const kc = this.contactStiffOfVertex[vi];
        const fn = kc * phi;
        // Pure C1-continuous quadratic barrier E = 0.5 * kc * max(0, phi)^2 (zero step discontinuity at phi=0!)
        gx -= fn * nx;
        gy -= fn * ny;
        gz -= fn * nz;
        h00 += kc * nx * nx;
        h01 += kc * nx * ny;
        h02 += kc * nx * nz;
        h11 += kc * ny * ny;
        h12 += kc * ny * nz;
        h22 += kc * nz * nz;

        // Smooth VBD/IPC Coulomb friction in contact tangent plane
        if (muFric > 1e-4 && fn > 0) {
          const dn = relDx * nx + relDy * ny + relDz * nz;
          const tx = relDx - dn * nx;
          const ty = relDy - dn * ny;
          const tz = relDz - dn * nz;
          const u = Math.hypot(tx, ty, tz);
          if (u > 1e-12) {
            const maxFric = muFric * fn;
            if (u < epsU) {
              const kF = maxFric / epsU;
              gx += kF * tx;
              gy += kF * ty;
              gz += kF * tz;
              h00 += kF * (1 - nx * nx);
              h01 -= kF * nx * ny;
              h02 -= kF * nx * nz;
              h11 += kF * (1 - ny * ny);
              h12 -= kF * ny * nz;
              h22 += kF * (1 - nz * nz);
            } else {
              const invU = 1 / u;
              const kF = maxFric * invU;
              const ux = tx * invU;
              const uy = ty * invU;
              const uz = tz * invU;
              gx += kF * tx;
              gy += kF * ty;
              gz += kF * tz;
              h00 += kF * (1 - nx * nx - ux * ux);
              h01 -= kF * (nx * ny + ux * uy);
              h02 -= kF * (nx * nz + ux * uz);
              h11 += kF * (1 - ny * ny - uy * uy);
              h12 -= kF * (ny * nz + uy * uz);
              h22 += kF * (1 - nz * nz - uz * uz);
            }
          }
        }
      }
    }

    if (this.enableGroundPlane) {
      const floorY = this.groundY + halfThick + 0.0004;
      const phi = floorY - py;
      if (phi > 0) {
        inContact = true;
        const kc = this.contactStiffOfVertex[vi];
        const fn = kc * phi;
        gy -= fn;
        h11 += kc;

        if (muFric > 1e-4 && fn > 0) {
          const u = Math.hypot(dxPrevX, dxPrevZ);
          if (u > 1e-12) {
            const maxFric = muFric * fn;
            if (u < epsU) {
              const kF = maxFric / epsU;
              gx += kF * dxPrevX;
              gz += kF * dxPrevZ;
              h00 += kF;
              h22 += kF;
            } else {
              const invU = 1 / u;
              const kF = maxFric * invU;
              const ux = dxPrevX * invU;
              const uz = dxPrevZ * invU;
              gx += kF * dxPrevX;
              gz += kF * dxPrevZ;
              h00 += kF * (1 - ux * ux);
              h02 -= kF * ux * uz;
              h22 += kF * (1 - uz * uz);
            }
          }
        }
      }
    }

    // 6b. Incident Edge-Midpoint & Triangle-Centroid Rigid SDF Contacts (zero chord slicing!)
    for (let ptr = this.rfHead[vi]; ptr >= 0; ptr = this.rfNext[ptr]) {
      const rc = this.rigidFaceContacts[this.rfRefIdx[ptr]];
      const w = this.rfRefWeight[ptr];
      const a3 = rc.v0 * 3;
      const b3 = rc.v1 * 3;
      let cx = rc.w0 * pos[a3] + rc.w1 * pos[b3];
      let cy = rc.w0 * pos[a3 + 1] + rc.w1 * pos[b3 + 1];
      let cz = rc.w0 * pos[a3 + 2] + rc.w1 * pos[b3 + 2];
      if (rc.v2 >= 0) {
        const c3 = rc.v2 * 3;
        cx += rc.w2 * pos[c3];
        cy += rc.w2 * pos[c3 + 1];
        cz += rc.w2 * pos[c3 + 2];
      }
      let rnx = rc.nx, rny = rc.ny, rnz = rc.nz, phi: number;
      if (rc.bodyIdx >= 0) {
        const body = this.dynamicBodies[rc.bodyIdx];
        const R = body.rot;
        const swx = body.pos[0] + R[0] * rc.localPx + R[1] * rc.localPy + R[2] * rc.localPz;
        const swy = body.pos[1] + R[3] * rc.localPx + R[4] * rc.localPy + R[5] * rc.localPz;
        const swz = body.pos[2] + R[6] * rc.localPx + R[7] * rc.localPy + R[8] * rc.localPz;
        rnx = R[0] * rc.localNx + R[1] * rc.localNy + R[2] * rc.localNz;
        rny = R[3] * rc.localNx + R[4] * rc.localNy + R[5] * rc.localNz;
        rnz = R[6] * rc.localNx + R[7] * rc.localNy + R[8] * rc.localNz;
        phi = rc.effMargin - (rnx * (cx - swx) + rny * (cy - swy) + rnz * (cz - swz));
      } else {
        phi = rc.offset - (rnx * cx + rny * cy + rnz * cz);
      }
      if (phi > 0) {
        inContact = true;
        const wFn = w * rc.kc * phi;
        gx -= wFn * rnx;
        gy -= wFn * rny;
        gz -= wFn * rnz;
        const w2Kc = w * w * rc.kc;
        h00 += w2Kc * rnx * rnx;
        h01 += w2Kc * rnx * rny;
        h02 += w2Kc * rnx * rnz;
        h11 += w2Kc * rny * rny;
        h12 += w2Kc * rny * rnz;
        h22 += w2Kc * rnz * rnz;
      }
    }

    // 6c. Incident Coupled Vertex-Triangle Inter-Panel / Self-Contact Thickness Barriers
    // Exact Newton's 3rd Law action-reaction + normal Rayleigh damping inside the 3x3 Cholesky block!
    const vtRamp = 0.25 + 0.75 * stitchProgress;
    const betaVt = 0.0045 * this.dampingScale;
    for (let ptr = this.vtHead[vi]; ptr >= 0; ptr = this.vtNext[ptr]) {
      const vc = this.vtContacts[this.vtRefIdx[ptr]];
      const role = this.vtRefRole[ptr];
      const vPos3 = vc.v * 3;
      const a3 = vc.a * 3;
      const b3 = vc.b * 3;
      const c3 = vc.c * 3;
      const qx = vc.w0 * pos[a3] + vc.w1 * pos[b3] + vc.w2 * pos[c3];
      const qy = vc.w0 * pos[a3 + 1] + vc.w1 * pos[b3 + 1] + vc.w2 * pos[c3 + 1];
      const qz = vc.w0 * pos[a3 + 2] + vc.w1 * pos[b3 + 2] + vc.w2 * pos[c3 + 2];
      const sep = vc.nx * (pos[vPos3] - qx) + vc.ny * (pos[vPos3 + 1] - qy) + vc.nz * (pos[vPos3 + 2] - qz);
      const phi = vc.minDist - sep;
      if (phi > 0) {
        inContact = true;
        // Signed weight: -1 on vertex `v` (pushes along +n), +w_r on triangle corners (pushes along -n).
        // For sequential multi-layer garment stacking, the outer garment lifts cleanly over
        // the settled inner garment (`outer = 1.0`, `inner = 0.0`), eliminating mannequin-sandwich
        // chatter while keeping BOTH vertex-to-inner and inner-to-outer checks active on outer DOFs!
        const crossLayer =
          this.maxLayerOrder > 0 &&
          this.layerOrderOfVertex[vc.v] !== this.layerOrderOfVertex[vc.a];
        const isInnerSide =
          crossLayer &&
          (role === 0
            ? this.layerOrderOfVertex[vc.v] < this.layerOrderOfVertex[vc.a]
            : this.layerOrderOfVertex[vc.a] < this.layerOrderOfVertex[vc.v]);
        if (isInnerSide) continue;
        const sW = role === 0 ? -1 : role === 1 ? vc.w0 : role === 2 ? vc.w1 : vc.w2;
        const kEff = vc.kVt * vtRamp;
        const damp = (crossLayer ? betaVt * 2.2 : betaVt) * invH;
        // Unilateral damped normal repulsion with trust-region cap on deep overlap (smooth untangling)
        const phiClamped = phi > 0.008 ? 0.008 : phi;
        const fnRaw = kEff * (phiClamped + damp * (vc.sepPrev - sep));
        const fn = fnRaw > 0 ? fnRaw : 0;
        const gScale = sW * fn;
        gx += gScale * vc.nx;
        gy += gScale * vc.ny;
        gz += gScale * vc.nz;
        const hScale = sW * sW * kEff * (1 + damp);
        h00 += hScale * vc.nx * vc.nx;
        h01 += hScale * vc.nx * vc.ny;
        h02 += hScale * vc.nx * vc.nz;
        h11 += hScale * vc.ny * vc.ny;
        h12 += hScale * vc.ny * vc.nz;
        h22 += hScale * vc.nz * vc.nz;
      }
    }

    // 7. Soft Interactive 3D Mouse Grab Spring (directly inside variational solve!)
    if (this.activeGrab) {
      const gw = this.grabWeightByVertex.get(vi);
      if (gw && gw > 0) {
        const kGrab = 4500 * gw;
        const [tx, ty, tz] = this.activeGrab.target;
        const cx = pos[this.activeGrab.vertexIndex * 3];
        const cy = pos[this.activeGrab.vertexIndex * 3 + 1];
        const cz = pos[this.activeGrab.vertexIndex * 3 + 2];
        // Pull neighborhood smoothly toward grab target while preserving relative shape
        const goalX = px + (tx - cx);
        const goalY = py + (ty - cy);
        const goalZ = pz + (tz - cz);
        gx += kGrab * (px - goalX);
        gy += kGrab * (py - goalY);
        gz += kGrab * (pz - goalZ);
        h00 += kGrab;
        h11 += kGrab;
        h22 += kGrab;
      }
    }

    // Solve exact 3x3 Cholesky Newton step dx = -H^-1 g
    solve3x3SpdNeg(h00, h01, h02, h11, h12, h22, gx, gy, gz, this.dxScratch);
    let dx0 = this.dxScratch[0];
    let dx1 = this.dxScratch[1];
    let dx2 = this.dxScratch[2];

    // Trust-region safety cap prevents initial large open seam gaps from ever overshooting
    const stepLen = Math.hypot(dx0, dx1, dx2);
    const maxStep = 0.012;
    if (stepLen > maxStep) {
      const s = maxStep / stepLen;
      dx0 *= s;
      dx1 *= s;
      dx2 *= s;
    }

    pos[v3] = px + dx0;
    pos[v3 + 1] = py + dx1;
    pos[v3 + 2] = pz + dx2;
    return inContact;
  }

  /**
   * SIGGRAPH 2025 AVBD Dual Multiplier & Adaptive Penalty Update at end of substep.
   * Warm-starts dual multipliers with gentle decay gamma=0.82 so stitched darts/seams
   * stay tightly locked (< 0.3 mm) while never accumulating stale overshoot forces.
   */
  private updateAvbdDuals(stitchProgress: number): void {
    // Keep Interactive mode strictly variational (pure conservative penalty energy -> zero dual limit cycles!).
    // In Pro mode, apply gentle damped augmented Lagrangian duals to drive residual seam/dart gaps < 0.05 mm.
    if (this.mode !== 'pro' || stitchProgress < 0.98) return;
    const pos = this.pos;
    const warmGamma = 0.85;
    const maxDualForce = 2.5;

    for (let k = 0; k < this.dartPairs.length; k += 1) {
      const dp = this.dartPairs[k];
      const l3 = dp.vLeft * 3;
      const r3 = dp.vRight * 3;
      const rx = pos[l3] - pos[r3];
      const ry = pos[l3 + 1] - pos[r3 + 1];
      const rz = pos[l3 + 2] - pos[r3 + 2];
      dp.lx = dp.lx * warmGamma + dp.mu * rx * 0.15;
      dp.ly = dp.ly * warmGamma + dp.mu * ry * 0.15;
      dp.lz = dp.lz * warmGamma + dp.mu * rz * 0.15;
      const lNorm = Math.hypot(dp.lx, dp.ly, dp.lz);
      if (lNorm > maxDualForce) {
        const s = maxDualForce / lNorm;
        dp.lx *= s;
        dp.ly *= s;
        dp.lz *= s;
      }
      if (Math.hypot(rx, ry, rz) > 0.0004) {
        dp.mu = Math.min(dp.baseMu * 2.0, dp.mu * 1.02);
      }
    }

    for (let k = 0; k < this.seamPairs.length; k += 1) {
      const sp = this.seamPairs[k];
      if (sp.routedManaged || sp.targetGapM > 1e-6) continue;
      const a0 = sp.a0 * 3;
      const a1 = sp.a1 * 3;
      const a2 = sp.a2 * 3;
      const b0 = sp.b0 * 3;
      const b1 = sp.b1 * 3;
      const b2 = sp.b2 * 3;
      let bxOff = sp.wb0 * pos[b0] + sp.wb1 * pos[b1] + sp.wb2 * pos[b2];
      let byOff = sp.wb0 * pos[b0 + 1] + sp.wb1 * pos[b1 + 1] + sp.wb2 * pos[b2 + 1];
      let bzOff = sp.wb0 * pos[b0 + 2] + sp.wb1 * pos[b1 + 2] + sp.wb2 * pos[b2 + 2];
      if (sp.normalOffsetM && sp.normalSignB) {
        const e1x = pos[b1] - pos[b0];
        const e1y = pos[b1 + 1] - pos[b0 + 1];
        const e1z = pos[b1 + 2] - pos[b0 + 2];
        const e2x = pos[b2] - pos[b0];
        const e2y = pos[b2 + 1] - pos[b0 + 1];
        const e2z = pos[b2 + 2] - pos[b0 + 2];
        const nbx = e1y * e2z - e1z * e2y;
        const nby = e1z * e2x - e1x * e2z;
        const nbz = e1x * e2y - e1y * e2x;
        const nLen = Math.hypot(nbx, nby, nbz);
        if (nLen > 1e-10) {
          const sOff = (sp.normalSignB * sp.normalOffsetM) / nLen;
          bxOff += nbx * sOff;
          byOff += nby * sOff;
          bzOff += nbz * sOff;
        }
      }
      const rx = sp.wa0 * pos[a0] + sp.wa1 * pos[a1] + sp.wa2 * pos[a2] - bxOff;
      const ry = sp.wa0 * pos[a0 + 1] + sp.wa1 * pos[a1 + 1] + sp.wa2 * pos[a2 + 1] - byOff;
      const rz = sp.wa0 * pos[a0 + 2] + sp.wa1 * pos[a1 + 2] + sp.wa2 * pos[a2 + 2] - bzOff;
      sp.lx = sp.lx * warmGamma + sp.mu * rx * 0.15;
      sp.ly = sp.ly * warmGamma + sp.mu * ry * 0.15;
      sp.lz = sp.lz * warmGamma + sp.mu * rz * 0.15;
      const lNorm = Math.hypot(sp.lx, sp.ly, sp.lz);
      if (lNorm > maxDualForce) {
        const s = maxDualForce / lNorm;
        sp.lx *= s;
        sp.ly *= s;
        sp.lz *= s;
      }
      if (Math.hypot(rx, ry, rz) > 0.0005) {
        sp.mu = Math.min(sp.baseMu * 2.0, sp.mu * 1.02);
      }
    }
  }

  /**
   * Emergency safety floor strictly below the C1 contact margin (1.6mm vs 3.6mm),
   * covering vertices, edge midpoints, and triangle centroids so curved chords never slice rigid forms.
   */
  private enforceStrictColliderClearance(): void {
    const pos = this.pos;
    const out = this.queryOut;
    for (let i = 0; i < this.vertexCount; i += 1) {
      if (this.invMass[i] === 0 || this.pinnedVertices.has(i)) continue;
      const i3 = i * 3;
      const floorMargin = this.thicknessOfVertex[i] * 0.5 + 0.0016;
      for (let c = 0; c < this.colliders.length; c += 1) {
        if (!this.colliders[c].query(pos[i3], pos[i3 + 1], pos[i3 + 2], out)) continue;
        const bodyIdx = this.colliderDynamicBodyIdx[c] ?? -1;
        const ridgeFloor = bodyIdx < 0 && out.ny > 0.06 ? (out.ny - 0.06) * 0.0065 : 0;
        // Dynamic rigid bodies resolve contacts variationally at +3.6mm; keep emergency floor tight (+0.4mm)
        // and split any residual projection by inverse mass (Newton's 3rd Law -> zero one-way ratchet!).
        const effFloor = bodyIdx >= 0 ? this.thicknessOfVertex[i] * 0.5 + 0.0004 : floorMargin + ridgeFloor;
        if (out.distanceM < effFloor) {
          const push = effFloor - out.distanceM;
          if (bodyIdx >= 0) {
            const body = this.dynamicBodies[bodyIdx];
            const wV = this.invMass[i];
            const wB = body.invMass;
            const invSum = 1 / Math.max(1e-12, wV + wB);
            const sV = push * wV * invSum;
            const sB = push * wB * invSum;
            pos[i3] += out.nx * sV;
            pos[i3 + 1] += out.ny * sV;
            pos[i3 + 2] += out.nz * sV;
            body.pos[0] -= out.nx * sB;
            body.pos[1] -= out.ny * sB;
            body.pos[2] -= out.nz * sB;
          } else {
            pos[i3] += out.nx * push;
            pos[i3 + 1] += out.ny * push;
            pos[i3 + 2] += out.nz * push;
          }
        }
      }
      if (this.enableGroundPlane) {
        const floorY = this.groundY + this.thicknessOfVertex[i] * 0.5;
        if (pos[i3 + 1] < floorY) pos[i3 + 1] = floorY;
      }
    }

    // Clamp dynamic rigid bodies above tabletop floor
    if (this.enableGroundPlane && this.dynamicBodies.length > 0) {
      const bodyFloor = this.groundY + 0.0014;
      for (let b = 0; b < this.dynamicBodies.length; b += 1) {
        const body = this.dynamicBodies[b];
        const R = body.rot;
        const cx = Math.max(0, body.halfExtents[0] - body.cornerRadius);
        const cy = Math.max(0, body.halfExtents[1] - body.cornerRadius);
        const cz = Math.max(0, body.halfExtents[2] - body.cornerRadius);
        const maxDrop = Math.abs(R[3]) * cx + Math.abs(R[4]) * cy + Math.abs(R[5]) * cz + body.cornerRadius;
        const lowestY = body.pos[1] - maxDrop;
        if (lowestY < bodyFloor) {
          body.pos[1] += bodyFloor - lowestY;
        }
      }
    }

    // Strict edge-midpoint & triangle-centroid clearance floor against rigid colliders
    if (this.colliders.length > 0) {
      for (let k = 0; k < this.activeRigidFaceCount; k += 1) {
        const rc = this.rigidFaceContacts[k];
        const a3 = rc.v0 * 3;
        const b3 = rc.v1 * 3;
        let cx = rc.w0 * pos[a3] + rc.w1 * pos[b3];
        let cy = rc.w0 * pos[a3 + 1] + rc.w1 * pos[b3 + 1];
        let cz = rc.w0 * pos[a3 + 2] + rc.w1 * pos[b3 + 2];
        if (rc.v2 >= 0) {
          const c3 = rc.v2 * 3;
          cx += rc.w2 * pos[c3];
          cy += rc.w2 * pos[c3 + 1];
          cz += rc.w2 * pos[c3 + 2];
        }
        const halfT =
          rc.v2 >= 0
            ? (this.thicknessOfVertex[rc.v0] +
                this.thicknessOfVertex[rc.v1] +
                this.thicknessOfVertex[rc.v2]) /
              6
            : 0.25 * (this.thicknessOfVertex[rc.v0] + this.thicknessOfVertex[rc.v1]);
        const floorMargin = halfT + 0.0005;
        for (let c = 0; c < this.colliders.length; c += 1) {
          if (!this.colliders[c].query(cx, cy, cz, out)) continue;
          const bodyIdx = this.colliderDynamicBodyIdx[c] ?? -1;
          const effFloor = bodyIdx >= 0 ? halfT + 0.0002 : floorMargin;
          if (out.distanceM < effFloor) {
            const push = effFloor - out.distanceM;
            const wa = this.pinnedVertices.has(rc.v0) ? 0 : this.invMass[rc.v0] * rc.w0;
            const wb = this.pinnedVertices.has(rc.v1) ? 0 : this.invMass[rc.v1] * rc.w1;
            const wc =
              rc.v2 >= 0 && !this.pinnedVertices.has(rc.v2) ? this.invMass[rc.v2] * rc.w2 : 0;
            const wBody = bodyIdx >= 0 ? this.dynamicBodies[bodyIdx].invMass : 0;
            const denom = wa * rc.w0 + wb * rc.w1 + (rc.v2 >= 0 ? wc * rc.w2 : 0) + wBody;
            if (denom > 1e-12) {
              const s = push / denom;
              if (wa > 0) {
                pos[a3] += out.nx * s * wa;
                pos[a3 + 1] += out.ny * s * wa;
                pos[a3 + 2] += out.nz * s * wa;
              }
              if (wb > 0) {
                pos[b3] += out.nx * s * wb;
                pos[b3 + 1] += out.ny * s * wb;
                pos[b3 + 2] += out.nz * s * wb;
              }
              if (wc > 0 && rc.v2 >= 0) {
                const c3 = rc.v2 * 3;
                pos[c3] += out.nx * s * wc;
                pos[c3 + 1] += out.ny * s * wc;
                pos[c3 + 2] += out.nz * s * wc;
              }
              if (wBody > 0 && bodyIdx >= 0) {
                const body = this.dynamicBodies[bodyIdx];
                body.pos[0] -= out.nx * s * wBody;
                body.pos[1] -= out.ny * s * wBody;
                body.pos[2] -= out.nz * s * wBody;
              }
            }
          }
        }
      }
    }
  }

  /**
   * Computes exact elastic + gravitational potential energy (Joules) for Pro mode monitoring.
   */
  private computePotentialEnergyJ(): number {
    const pos = this.pos;
    let pe = 0;
    const gAbs = Math.abs(this.gravityY);
    for (let i = 0; i < this.vertexCount; i += 1) {
      pe += this.mass[i] * gAbs * Math.max(0, pos[i * 3 + 1]);
    }
    for (let b = 0; b < this.dynamicBodies.length; b += 1) {
      const body = this.dynamicBodies[b];
      pe += body.massKg * gAbs * Math.max(0, body.pos[1]);
    }
    for (let t = 0; t < this.membraneTris.length; t += 1) {
      const m = this.membraneTris[t];
      const i0 = m.i0 * 3;
      const i1 = m.i1 * 3;
      const i2 = m.i2 * 3;
      const wux = m.su0 * pos[i0] + m.su1 * pos[i1] + m.su2 * pos[i2];
      const wuy = m.su0 * pos[i0 + 1] + m.su1 * pos[i1 + 1] + m.su2 * pos[i2 + 1];
      const wuz = m.su0 * pos[i0 + 2] + m.su1 * pos[i1 + 2] + m.su2 * pos[i2 + 2];
      const wvx = m.sv0 * pos[i0] + m.sv1 * pos[i1] + m.sv2 * pos[i2];
      const wvy = m.sv0 * pos[i0 + 1] + m.sv1 * pos[i1 + 1] + m.sv2 * pos[i2 + 1];
      const wvz = m.sv0 * pos[i0 + 2] + m.sv1 * pos[i1 + 2] + m.sv2 * pos[i2 + 2];
      const cu = Math.hypot(wux, wuy, wuz) - 1;
      const cv = Math.hypot(wvx, wvy, wvz) - 1;
      const cuv = wux * wvx + wuy * wvy + wuz * wvz;
      pe += 0.5 * (m.ku * cu * cu + m.kv * cv * cv + m.ks * cuv * cuv);
    }
    return pe;
  }

  /**
   * Implicit Euler prediction for all 6-DOF dynamic rigid payloads before inner VBD sweeps.
   */
  private predictDynamicBodies(h: number, effGy: number): void {
    const linCarry = this.mode === 'pro' ? Math.exp(-8.0 * h) : Math.exp(-2.8 * h);
    const angCarry = this.mode === 'pro' ? Math.exp(-10.0 * h) : Math.exp(-4.5 * h);
    for (let b = 0; b < this.dynamicBodies.length; b += 1) {
      const body = this.dynamicBodies[b];
      body.prevPos[0] = body.pos[0];
      body.prevPos[1] = body.pos[1];
      body.prevPos[2] = body.pos[2];
      body.prevQuat[0] = body.quat[0];
      body.prevQuat[1] = body.quat[1];
      body.prevQuat[2] = body.quat[2];
      body.prevQuat[3] = body.quat[3];
      quatToRotMatrix(body.prevQuat, body.prevRot);

      const vx = body.vel[0] * linCarry;
      const vy = body.vel[1] * linCarry;
      const vz = body.vel[2] * linCarry;
      body.inertiaPos[0] = body.pos[0] + vx * h;
      body.inertiaPos[1] = body.pos[1] + vy * h + effGy * h * h;
      body.inertiaPos[2] = body.pos[2] + vz * h;

      const wx = body.omega[0] * angCarry;
      const wy = body.omega[1] * angCarry;
      const wz = body.omega[2] * angCarry;
      body.inertiaQuat[0] = body.quat[0];
      body.inertiaQuat[1] = body.quat[1];
      body.inertiaQuat[2] = body.quat[2];
      body.inertiaQuat[3] = body.quat[3];
      integrateQuatByDelta(body.inertiaQuat, wx * h, wy * h, wz * h);

      // Conservative half-step warm start (matches soft-shell VBD warm start!)
      body.pos[0] += vx * h * 0.5;
      body.pos[1] += (vy * h + effGy * h * h) * 0.5;
      body.pos[2] += vz * h * 0.5;
      integrateQuatByDelta(body.quat, wx * h * 0.5, wy * h * 0.5, wz * h * 0.5);
      quatToRotMatrix(body.quat, body.rot);
    }
  }

  /**
   * Coupled 6-DOF VBD block solve for each dynamic rigid payload (3x3 linear + 3x3 angular Cholesky),
   * minimizing the exact same contact + tabletop + inertial variational potential as the leather shell!
   */
  private solveDynamicBodies(invH2: number, frictionScale: number): void {
    if (this.dynamicBodies.length === 0) return;
    const pos = this.pos;
    const prevPos = this.prevPos;
    const epsU = this.mode === 'pro' ? 0.0002 : 0.00035;
    const thetaErr: [number, number, number] = [0, 0, 0];

    for (let b = 0; b < this.dynamicBodies.length; b += 1) {
      const body = this.dynamicBodies[b];
      const R = body.rot;
      const Rp = body.prevRot;

      // 1. Linear & angular inertial terms
      const mInvH2 = body.massKg * invH2;
      let gx = mInvH2 * (body.pos[0] - body.inertiaPos[0]);
      let gy = mInvH2 * (body.pos[1] - body.inertiaPos[1]);
      let gz = mInvH2 * (body.pos[2] - body.inertiaPos[2]);
      let hx00 = mInvH2, hx01 = 0, hx02 = 0, hx11 = mInvH2, hx12 = 0, hx22 = mInvH2;

      // World inertia tensor Iw = R * diag(Ix, Iy, Iz) * R^T
      const Ix = body.localInertia[0], Iy = body.localInertia[1], Iz = body.localInertia[2];
      const iw00 = (R[0] * R[0] * Ix + R[1] * R[1] * Iy + R[2] * R[2] * Iz) * invH2;
      const iw01 = (R[0] * R[3] * Ix + R[1] * R[4] * Iy + R[2] * R[5] * Iz) * invH2;
      const iw02 = (R[0] * R[6] * Ix + R[1] * R[7] * Iy + R[2] * R[8] * Iz) * invH2;
      const iw11 = (R[3] * R[3] * Ix + R[4] * R[4] * Iy + R[5] * R[5] * Iz) * invH2;
      const iw12 = (R[3] * R[6] * Ix + R[4] * R[7] * Iy + R[5] * R[8] * Iz) * invH2;
      const iw22 = (R[6] * R[6] * Ix + R[7] * R[7] * Iy + R[8] * R[8] * Iz) * invH2;

      quatDeltaAxisAngle(body.quat, body.inertiaQuat, thetaErr);
      let gtx = iw00 * thetaErr[0] + iw01 * thetaErr[1] + iw02 * thetaErr[2];
      let gty = iw01 * thetaErr[0] + iw11 * thetaErr[1] + iw12 * thetaErr[2];
      let gtz = iw02 * thetaErr[0] + iw12 * thetaErr[1] + iw22 * thetaErr[2];
      let ht00 = iw00, ht01 = iw01, ht02 = iw02, ht11 = iw11, ht12 = iw12, ht22 = iw22;

      // 2. Newton's 3rd Law reaction from all leather vertices touching this rigid payload
      for (let k = 0; k < body.contactVerts.length; k += 1) {
        const vi = body.contactVerts[k];
        const v3 = vi * 3;
        const lpx = this.contactLocalPx[vi], lpy = this.contactLocalPy[vi], lpz = this.contactLocalPz[vi];
        const lnx = this.contactLocalNx[vi], lny = this.contactLocalNy[vi], lnz = this.contactLocalNz[vi];
        const rwx = R[0] * lpx + R[1] * lpy + R[2] * lpz;
        const rwy = R[3] * lpx + R[4] * lpy + R[5] * lpz;
        const rwz = R[6] * lpx + R[7] * lpy + R[8] * lpz;
        const swx = body.pos[0] + rwx;
        const swy = body.pos[1] + rwy;
        const swz = body.pos[2] + rwz;
        const nx = R[0] * lnx + R[1] * lny + R[2] * lnz;
        const ny = R[3] * lnx + R[4] * lny + R[5] * lnz;
        const nz = R[6] * lnx + R[7] * lny + R[8] * lnz;

        const phi =
          this.contactEffMargin[vi] -
          (nx * (pos[v3] - swx) + ny * (pos[v3 + 1] - swy) + nz * (pos[v3 + 2] - swz));
        if (phi <= 0) continue;

        const kc = this.contactStiffOfVertex[vi];
        const fn = kc * phi;
        gx += fn * nx;
        gy += fn * ny;
        gz += fn * nz;
        hx00 += kc * nx * nx;
        hx01 += kc * nx * ny;
        hx02 += kc * nx * nz;
        hx11 += kc * ny * ny;
        hx12 += kc * ny * nz;
        hx22 += kc * nz * nz;

        // rxn = r_w x n_w -> torque gradient g_theta += fn * (r_w x n_w)
        const jx = rwy * nz - rwz * ny;
        const jy = rwz * nx - rwx * nz;
        const jz = rwx * ny - rwy * nx;
        gtx += fn * jx;
        gty += fn * jy;
        gtz += fn * jz;
        ht00 += kc * jx * jx;
        ht01 += kc * jx * jy;
        ht02 += kc * jx * jz;
        ht11 += kc * jy * jy;
        ht12 += kc * jy * jz;
        ht22 += kc * jz * jz;

        // Coupled Coulomb friction reaction (keeps leather & payload gripping cleanly together!)
        const muFric = this.frictionOfVertex[vi] * frictionScale;
        if (muFric > 1e-4) {
          const spx = body.prevPos[0] + Rp[0] * lpx + Rp[1] * lpy + Rp[2] * lpz;
          const spy = body.prevPos[1] + Rp[3] * lpx + Rp[4] * lpy + Rp[5] * lpz;
          const spz = body.prevPos[2] + Rp[6] * lpx + Rp[7] * lpy + Rp[8] * lpz;
          // Body slip relative to leather vertex: u_body = (sw - sp) - (p - prevP)
          const bsx = (swx - spx) - (pos[v3] - prevPos[v3]);
          const bsy = (swy - spy) - (pos[v3 + 1] - prevPos[v3 + 1]);
          const bsz = (swz - spz) - (pos[v3 + 2] - prevPos[v3 + 2]);
          const dn = bsx * nx + bsy * ny + bsz * nz;
          const tx = bsx - dn * nx;
          const ty = bsy - dn * ny;
          const tz = bsz - dn * nz;
          const u = Math.hypot(tx, ty, tz);
          if (u > 1e-12) {
            const maxF = muFric * fn;
            const kF = u < epsU ? maxF / epsU : maxF / u;
            const fx = kF * tx;
            const fy = kF * ty;
            const fz = kF * tz;
            gx += fx;
            gy += fy;
            gz += fz;
            hx00 += kF * (1 - nx * nx);
            hx01 -= kF * nx * ny;
            hx02 -= kF * nx * nz;
            hx11 += kF * (1 - ny * ny);
            hx12 -= kF * ny * nz;
            hx22 += kF * (1 - nz * nz);
            // Angular friction gradient: r_w x (kF * t)
            gtx += rwy * fz - rwz * fy;
            gty += rwz * fx - rwx * fz;
            gtz += rwx * fy - rwy * fx;
            const r2 = rwx * rwx + rwy * rwy + rwz * rwz;
            ht00 += kF * (r2 - rwx * rwx);
            ht11 += kF * (r2 - rwy * rwy);
            ht22 += kF * (r2 - rwz * rwz);
          }
        }
      }

      // 3. Reaction from leather edge-midpoint & triangle-centroid contacts touching this payload
      for (let k = 0; k < body.contactFaces.length; k += 1) {
        const rc = this.rigidFaceContacts[body.contactFaces[k]];
        const a3 = rc.v0 * 3, b3 = rc.v1 * 3;
        let cx = rc.w0 * pos[a3] + rc.w1 * pos[b3];
        let cy = rc.w0 * pos[a3 + 1] + rc.w1 * pos[b3 + 1];
        let cz = rc.w0 * pos[a3 + 2] + rc.w1 * pos[b3 + 2];
        if (rc.v2 >= 0) {
          const c3 = rc.v2 * 3;
          cx += rc.w2 * pos[c3];
          cy += rc.w2 * pos[c3 + 1];
          cz += rc.w2 * pos[c3 + 2];
        }
        const rwx = R[0] * rc.localPx + R[1] * rc.localPy + R[2] * rc.localPz;
        const rwy = R[3] * rc.localPx + R[4] * rc.localPy + R[5] * rc.localPz;
        const rwz = R[6] * rc.localPx + R[7] * rc.localPy + R[8] * rc.localPz;
        const swx = body.pos[0] + rwx;
        const swy = body.pos[1] + rwy;
        const swz = body.pos[2] + rwz;
        const nx = R[0] * rc.localNx + R[1] * rc.localNy + R[2] * rc.localNz;
        const ny = R[3] * rc.localNx + R[4] * rc.localNy + R[5] * rc.localNz;
        const nz = R[6] * rc.localNx + R[7] * rc.localNy + R[8] * rc.localNz;
        const phi = rc.effMargin - (nx * (cx - swx) + ny * (cy - swy) + nz * (cz - swz));
        if (phi <= 0) continue;

        const fn = rc.kc * phi;
        gx += fn * nx;
        gy += fn * ny;
        gz += fn * nz;
        hx00 += rc.kc * nx * nx;
        hx01 += rc.kc * nx * ny;
        hx02 += rc.kc * nx * nz;
        hx11 += rc.kc * ny * ny;
        hx12 += rc.kc * ny * nz;
        hx22 += rc.kc * nz * nz;

        const jx = rwy * nz - rwz * ny;
        const jy = rwz * nx - rwx * nz;
        const jz = rwx * ny - rwy * nx;
        gtx += fn * jx;
        gty += fn * jy;
        gtz += fn * jz;
        ht00 += rc.kc * jx * jx;
        ht01 += rc.kc * jx * jy;
        ht02 += rc.kc * jx * jz;
        ht11 += rc.kc * jy * jy;
        ht12 += rc.kc * jy * jz;
        ht22 += rc.kc * jz * jz;
      }

      // 4. Ground plane contact on the 8 rounded-box corners of this dynamic payload
      //    (sits directly on the tabletop through the bottom leather layer -> authentic flat-base stability!)
      if (this.enableGroundPlane) {
        const floorY = this.groundY + 0.0024;
        const cx = Math.max(0, body.halfExtents[0] - body.cornerRadius);
        const cy = Math.max(0, body.halfExtents[1] - body.cornerRadius);
        const cz = Math.max(0, body.halfExtents[2] - body.cornerRadius);
        const kG = 6500;
        const muTable = 0.65 * frictionScale;
        for (let sx = -1; sx <= 1; sx += 2) {
          for (let sy = -1; sy <= 1; sy += 2) {
            for (let sz = -1; sz <= 1; sz += 2) {
              const lx = sx * cx, ly = sy * cy, lz = sz * cz;
              const rcx = R[0] * lx + R[1] * ly + R[2] * lz;
              const rcy = R[3] * lx + R[4] * ly + R[5] * lz;
              const rcz = R[6] * lx + R[7] * ly + R[8] * lz;
              const yBot = body.pos[1] + rcy - body.cornerRadius;
              const phiG = floorY - yBot;
              if (phiG <= 0) continue;

              const fn = kG * phiG;
              gy -= fn;
              hx11 += kG;

              // Contact arm r_g = (rcx, rcy - r, rcz); normal e_y = (0, 1, 0)
              // r_g x e_y = (-rcz, 0, rcx); energy gradient wrt theta = -fn * (r_g x e_y)
              const jx = rcz;
              const jz = -rcx;
              gtx += fn * jx;
              gtz += fn * jz;
              ht00 += kG * jx * jx;
              ht02 += kG * jx * jz;
              ht22 += kG * jz * jz;

              // Tabletop horizontal Coulomb friction at this touching corner
              if (muTable > 1e-4) {
                const prevX = body.prevPos[0] + Rp[0] * lx + Rp[1] * ly + Rp[2] * lz;
                const prevZ = body.prevPos[2] + Rp[6] * lx + Rp[7] * ly + Rp[8] * lz;
                const ux = body.pos[0] + rcx - prevX;
                const uz = body.pos[2] + rcz - prevZ;
                const u = Math.hypot(ux, uz);
                if (u > 1e-12) {
                  const maxF = muTable * fn;
                  const kF = u < epsU ? maxF / epsU : maxF / u;
                  const fx = kF * ux;
                  const fz = kF * uz;
                  gx += fx;
                  gz += fz;
                  hx00 += kF;
                  hx22 += kF;
                  const rgy = rcy - body.cornerRadius;
                  gtx += rgy * fz;
                  gty += rcz * fx - rcx * fz;
                  gtz -= rgy * fx;
                  ht11 += kF * (rcx * rcx + rcz * rcz);
                }
              }
            }
          }
        }
      }

      // 5. Solve exact 3x3 linear & 3x3 angular Cholesky Newton updates with trust-region caps
      solve3x3SpdNeg(hx00, hx01, hx02, hx11, hx12, hx22, gx, gy, gz, this.dxScratch);
      let dx = this.dxScratch[0], dy = this.dxScratch[1], dz = this.dxScratch[2];
      const dLen = Math.hypot(dx, dy, dz);
      if (dLen > 0.008) {
        const s = 0.008 / dLen;
        dx *= s;
        dy *= s;
        dz *= s;
      }
      body.pos[0] += dx;
      body.pos[1] += dy;
      body.pos[2] += dz;

      solve3x3SpdNeg(ht00, ht01, ht02, ht11, ht12, ht22, gtx, gty, gtz, this.dxScratch);
      let tx = this.dxScratch[0], ty = this.dxScratch[1], tz = this.dxScratch[2];
      const tLen = Math.hypot(tx, ty, tz);
      if (tLen > 0.05) {
        const s = 0.05 / tLen;
        tx *= s;
        ty *= s;
        tz *= s;
      }
      integrateQuatByDelta(body.quat, tx, ty, tz);
      quatToRotMatrix(body.quat, body.rot);
    }
  }

  /**
   * Updates Implicit Euler linear & angular velocities for all 6-DOF dynamic payloads.
   */
  private finalizeDynamicBodies(invH: number): void {
    const dTheta: [number, number, number] = [0, 0, 0];
    const maxLinSpeed = 2.5;
    const maxAngSpeed = 12.0;
    for (let b = 0; b < this.dynamicBodies.length; b += 1) {
      const body = this.dynamicBodies[b];
      let vx = (body.pos[0] - body.prevPos[0]) * invH;
      let vy = (body.pos[1] - body.prevPos[1]) * invH;
      let vz = (body.pos[2] - body.prevPos[2]) * invH;
      const vLen = Math.hypot(vx, vy, vz);
      if (vLen > maxLinSpeed) {
        const s = maxLinSpeed / vLen;
        vx *= s;
        vy *= s;
        vz *= s;
      }
      body.vel[0] = vx;
      body.vel[1] = vy;
      body.vel[2] = vz;

      quatDeltaAxisAngle(body.quat, body.prevQuat, dTheta);
      let wx = dTheta[0] * invH;
      let wy = dTheta[1] * invH;
      let wz = dTheta[2] * invH;
      const wLen = Math.hypot(wx, wy, wz);
      if (wLen > maxAngSpeed) {
        const s = maxAngSpeed / wLen;
        wx *= s;
        wy *= s;
        wz *= s;
      }
      body.omega[0] = wx;
      body.omega[1] = wy;
      body.omega[2] = wz;
    }
  }

  /**
   * Interactive closure state machine: measures clasp tension, pops open cleanly when dragged
   * beyond `holdingForceN`, and auto-snaps shut when brought back within `captureRadiusM`!
   */
  private updateClosureStates(h: number, stitchProgress: number): void {
    const pos = this.pos;
    for (let c = 0; c < this.closures.length; c += 1) {
      const cl = this.closures[c];
      if (cl.routedManaged) continue;
      if (cl.cooldownSec > 0) cl.cooldownSec = Math.max(0, cl.cooldownSec - h);
      if (cl.rampGapM > cl.restGapM) {
        cl.rampGapM = Math.max(cl.restGapM, cl.rampGapM - 0.38 * h);
      }

      const a0 = cl.a0 * 3, a1 = cl.a1 * 3, a2 = cl.a2 * 3;
      const b0 = cl.b0 * 3, b1 = cl.b1 * 3, b2 = cl.b2 * 3;
      const ax = cl.wa0 * pos[a0] + cl.wa1 * pos[a1] + cl.wa2 * pos[a2];
      const ay = cl.wa0 * pos[a0 + 1] + cl.wa1 * pos[a1 + 1] + cl.wa2 * pos[a2 + 1];
      const az = cl.wa0 * pos[a0 + 2] + cl.wa1 * pos[a1 + 2] + cl.wa2 * pos[a2 + 2];
      const bx = cl.wb0 * pos[b0] + cl.wb1 * pos[b1] + cl.wb2 * pos[b2];
      const by = cl.wb0 * pos[b0 + 1] + cl.wb1 * pos[b1 + 1] + cl.wb2 * pos[b2 + 1];
      const bz = cl.wb0 * pos[b0 + 2] + cl.wb1 * pos[b1 + 2] + cl.wb2 * pos[b2 + 2];
      const rawDist = Math.hypot(ax - bx, ay - by, az - bz);
      cl.lastGapMm = rawDist * 1000;
      const isMagnetic = cl.kind === 'magnetic_snap';

      if (cl.engaged) {
        const stretch = Math.max(0, rawDist - cl.restGapM);
        const tensionN = cl.kClasp * stretch;
        cl.lastTensionN = tensionN;
        // Only magnetic snaps pull open by tension; mechanical tuck_lock / turn_lock stay locked until manually unlatched!
        if (isMagnetic && this.mode === 'interactive' && stitchProgress >= 0.99 && cl.cooldownSec <= 0) {
          // Break cleanly at exact `holdingForceN` ONLY when the user actively pulls the flap/closure
          // AWAY from the mating post (prevents breaking while pushing the flap shut onto the clasp!).
          let grabPullingApart = false;
          if (
            this.activeGrab !== null &&
            (this.activeGrab.panelName === cl.panelA ||
              this.activeGrab.panelName === cl.panelB ||
              /flap/i.test(this.activeGrab.panelName))
          ) {
            const [tx, ty, tz] = this.activeGrab.target;
            const targetDistFromB = Math.hypot(tx - bx, ty - by, tz - bz);
            grabPullingApart = targetDistFromB > cl.restGapM + 0.022;
          }
          const canPassiveBreak = this.simTimeSeconds >= 1.2;
          const breakThresh = grabPullingApart
            ? cl.holdingForceN
            : canPassiveBreak
              ? cl.holdingForceN * 4.5
              : Number.POSITIVE_INFINITY;
          if (tensionN > breakThresh) {
            cl.engaged = false;
            cl.rearmRequired = true;
            cl.cooldownSec = 0.45;
            cl.lastTensionN = 0;
          }
        }
      } else {
        cl.lastTensionN = 0;
        if (isMagnetic && cl.captureRadiusM > 0) {
          if (cl.rearmRequired && rawDist > cl.captureRadiusM * 1.35) {
            cl.rearmRequired = false;
          }
          if (
            !cl.manualLockedOpen &&
            !cl.rearmRequired &&
            cl.cooldownSec <= 0 &&
            stitchProgress >= 0.99 &&
            rawDist <= cl.captureRadiusM
          ) {
            cl.engaged = true;
            cl.cooldownSec = 0.25;
          }
        }
      }
    }
  }

  /**
   * Advances simulation by `dtSeconds` using symmetric AVBD Implicit Euler substeps.
   */
  step(dtSeconds = 1 / 60): SolverStepTelemetry {
    const tStart = performance.now();
    const clampedDt = Math.max(1 / 240, Math.min(1 / 30, dtSeconds));
    const h = clampedDt / this.substeps;
    const invH = 1 / h;
    const invH2 = invH * invH;
    const gY = this.gravityY;
    const nVerts = this.vertexCount;
    const pos = this.pos;
    const prevPos = this.prevPos;
    const yTarget = this.inertiaTarget;
    const vel = this.vel;

    // Pro quasi-static mode uses stronger inertial damping for rapid monotonic equilibrium settling
    const velCarry = this.mode === 'pro' ? Math.exp(-6.5 * h) : Math.exp(-2.2 * h);

    const allWelded = this.dartPairs.length === 0 && this.seamPairs.length === 0;
    let lastContacts = 0;

    for (let sub = 0; sub < this.substeps; sub += 1) {
      this.simTimeSeconds += h;
      const stitchProgress = allWelded
        ? 1
        : smoothstep(this.simTimeSeconds / Math.max(0.05, this.stitchRampSeconds));
      // When all darts & seams are already topologically welded at t=0, smoothly ramp gravity
      // over 0.22s so the closed shell settles gently without impact bounce.
      // For open leather/lap zippers, let zippers close before applying full gravity.
      const gravRamp = allWelded
        ? 0.08 + 0.92 * smoothstep(this.simTimeSeconds / 0.22)
        : this.colliders.length > 0
          ? 0.04 + 0.96 * smoothstep((stitchProgress - 0.55) / 0.45)
          : 0.4 + 0.6 * stitchProgress;
      const effGy = gY * gravRamp;
      // Gentle friction glide during initial stitch + pre-wrap relaxation, then full natural Coulomb grip
      const frictionScale = allWelded
        ? 0.15 + 0.85 * smoothstep((this.simTimeSeconds - 0.12) / 0.35)
        : 0.08 + 0.92 * smoothstep((this.simTimeSeconds - 0.25) / 0.55);

      // Snapshot start-of-substep strains & hinge angles for Rayleigh damping,
      // and detect fixed convex contact half-spaces ONCE per substep
      this.snapshotElementStates();
      this.detectSubstepContacts();

      // 1. Compute Implicit Euler inertial target y = x^n + h * v_damped + h^2 * g
      //    and warm-start x^(0) gently toward y (adaptive inertia warm-start)
      this.predictDynamicBodies(h, effGy);
      for (let i = 0; i < nVerts; i += 1) {
        const i3 = i * 3;
        prevPos[i3] = pos[i3];
        prevPos[i3 + 1] = pos[i3 + 1];
        prevPos[i3 + 2] = pos[i3 + 2];

        if (
          this.routedStrapVertexMask[i] === 1 ||
          this.foldedSlaveMask[i] === 1 ||
          this.bondedAttachedMask[i] === 1
        ) {
          yTarget[i3] = pos[i3];
          yTarget[i3 + 1] = pos[i3 + 1];
          yTarget[i3 + 2] = pos[i3 + 2];
          vel[i3] = 0;
          vel[i3 + 1] = 0;
          vel[i3 + 2] = 0;
          continue;
        }
        const pinned = this.pinnedVertices.get(i);
        const layerStartSec = this.maxDelayedLayerOrder > 0 ? this.layerDelayOfVertex[i] : 0;
        if (pinned || (layerStartSec > 0 && this.simTimeSeconds < layerStartSec)) {
          if (pinned) {
            pos[i3] = pinned[0];
            pos[i3 + 1] = pinned[1];
            pos[i3 + 2] = pinned[2];
          }
          yTarget[i3] = pos[i3];
          yTarget[i3 + 1] = pos[i3 + 1];
          yTarget[i3 + 2] = pos[i3 + 2];
          vel[i3] = 0;
          vel[i3 + 1] = 0;
          vel[i3 + 2] = 0;
          continue;
        }

        const isParkedTail = this.parkedTailVertex[i] === 1;
        const effCarry = isParkedTail ? velCarry * 0.15 : velCarry;
        const vx = vel[i3] * effCarry;
        const vy = vel[i3 + 1] * effCarry;
        const vz = vel[i3 + 2] * effCarry;
        const localGy = isParkedTail
          ? 0
          : layerStartSec > 0
            ? gY * (0.08 + 0.92 * smoothstep((this.simTimeSeconds - layerStartSec) / 0.22))
            : effGy;

        yTarget[i3] = pos[i3] + vx * h;
        yTarget[i3 + 1] = pos[i3 + 1] + vy * h + localGy * h * h;
        yTarget[i3 + 2] = pos[i3 + 2] + vz * h;

        // Warm-start x with half inertial prediction (VBD Section 3.3 conservative warm-start)
        pos[i3] += vx * h * 0.5;
        pos[i3 + 1] += (vy * h + localGy * h * h) * 0.5;
        pos[i3 + 2] += vz * h * 0.5;
      }
      if (this.routedStraps.length > 0) {
        this.applyRoutedStrapForcesToYTarget(h);
      }

      // 2. Symmetric Vertex Block Descent Iterations (alternating forward/backward sweeps eliminate order bias!)
      for (let iter = 0; iter < this.iterations; iter += 1) {
        const isLastIter = iter === this.iterations - 1;
        let contactsThisIter = 0;

        if ((iter & 1) === 0) {
          for (let vi = 0; vi < nVerts; vi += 1) {
            if (this.solveVertexBlock(vi, invH, invH2, stitchProgress, frictionScale)) {
              contactsThisIter += 1;
            }
          }
        } else {
          for (let vi = nVerts - 1; vi >= 0; vi -= 1) {
            if (this.solveVertexBlock(vi, invH, invH2, stitchProgress, frictionScale)) {
              contactsThisIter += 1;
            }
          }
        }
        if (isLastIter) lastContacts = contactsThisIter;
        // Coupled 6-DOF rigid payload Newton update inside the same variational iteration!
        this.solveDynamicBodies(invH2, frictionScale);
      }

      // 3. Coupled V-T barriers are solved monotonically inside VBD Step 2 (6c) with Rayleigh damping
      //    (no post-step hard position jump -> zero artificial velocity spikes!).

      // 4. Update AVBD dual multipliers, adaptive penalties & breakable/snapping closure state machine
      this.updateAvbdDuals(stitchProgress);
      this.updateClosureStates(h, stitchProgress);

      // 4b. Solve unified Closure-Routed EOL Sliding Ribbons (Zone 1 over-layer routing + bi-directional buckle pull!)
      if (this.routedStraps.length > 0) {
        this.solveRoutedStraps(h, effGy);
      }

      // 5. Enforce strict zero-penetration clearance
      if (this.colliders.length > 0 || this.enableGroundPlane) {
        this.enforceStrictColliderClearance();
      }

      // 5b. Sync managed dedicated-strap panel vertices & diagonal-folded 2-ply outer mirrors!
      if (this.routedStraps.length > 0) {
        this.syncRoutedStrapPanelVertices();
      }
      if (this.foldedMirrorPairs.length > 0) {
        this.syncDiagonalFoldMirrors();
      }
      if (this.surfaceAttachedVertices.length > 0) {
        this.enforceSurfaceAttachedPatches();
      }

      // 6. Implicit Euler velocity update v^(n+1) = (x^(n+1) - x^n) / h
      this.finalizeDynamicBodies(invH);
      const maxSpeed = 2.5;
      const maxSpeedSq = maxSpeed * maxSpeed;
      for (let i = 0; i < nVerts; i += 1) {
        const i3 = i * 3;
        if (
          this.invMass[i] === 0 ||
          this.pinnedVertices.has(i) ||
          this.routedStrapVertexMask[i] === 1 ||
          this.foldedSlaveMask[i] === 1 ||
          this.bondedAttachedMask[i] === 1
        ) {
          vel[i3] = 0;
          vel[i3 + 1] = 0;
          vel[i3 + 2] = 0;
          continue;
        }
        let vx = (pos[i3] - prevPos[i3]) * invH;
        let vy = (pos[i3 + 1] - prevPos[i3 + 1]) * invH;
        let vz = (pos[i3 + 2] - prevPos[i3 + 2]) * invH;
        const v2 = vx * vx + vy * vy + vz * vz;
        if (v2 > maxSpeedSq) {
          const s = maxSpeed / Math.sqrt(v2);
          vx *= s;
          vy *= s;
          vz *= s;
        }
        vel[i3] = vx;
        vel[i3 + 1] = vy;
        vel[i3 + 2] = vz;
      }
    }

    // Frame energy & convergence telemetry
    let ke = 0;
    let maxV = 0;
    let sumV2 = 0;
    for (let i = 0; i < nVerts; i += 1) {
      if (
        this.invMass[i] === 0 ||
        this.pinnedVertices.has(i) ||
        this.parkedTailVertex[i] === 1 ||
        this.routedStrapVertexMask[i] === 1 ||
        this.foldedSlaveMask[i] === 1 ||
        this.bondedAttachedMask[i] === 1
      ) {
        continue;
      }
      const v2 = vel[i * 3] ** 2 + vel[i * 3 + 1] ** 2 + vel[i * 3 + 2] ** 2;
      ke += 0.5 * this.mass[i] * v2;
      sumV2 += v2;
      const v = Math.sqrt(v2);
      if (v > maxV) maxV = v;
    }
    for (let b = 0; b < this.dynamicBodies.length; b += 1) {
      const body = this.dynamicBodies[b];
      const v2 = body.vel[0] ** 2 + body.vel[1] ** 2 + body.vel[2] ** 2;
      ke += 0.5 * body.massKg * v2;
      ke +=
        0.5 *
        (body.localInertia[0] * body.omega[0] ** 2 +
          body.localInertia[1] * body.omega[1] ** 2 +
          body.localInertia[2] * body.omega[2] ** 2);
      const bv = Math.sqrt(v2);
      if (bv > maxV) maxV = bv;
    }
    const rmsV = Math.sqrt(sumV2 / Math.max(1, nVerts));
    const stitchProgress = allWelded
      ? 1
      : smoothstep(this.simTimeSeconds / Math.max(0.05, this.stitchRampSeconds));
    const pe = this.computePotentialEnergyJ();
    const loadSettled =
      stitchProgress >= 0.999 && this.simTimeSeconds >= 0.25 + this.maxDelayedLayerOrder * 0.32;

    if (loadSettled && maxV < 0.025 && ke < 8e-5) {
      this.stableFrameStreak += 1;
    } else {
      this.stableFrameStreak = 0;
    }

    this.tick += 1;
    this.lastTelemetry = {
      mode: this.mode,
      tick: this.tick,
      simTimeSeconds: Number(this.simTimeSeconds.toFixed(4)),
      stitchProgress: Number(stitchProgress.toFixed(3)),
      kineticEnergyJ: Number(ke.toExponential(3)),
      potentialEnergyJ: Number(pe.toFixed(4)),
      maxVelocityMs: Number(maxV.toFixed(4)),
      rmsVelocityMs: Number(rmsV.toFixed(4)),
      activeContacts: lastContacts,
      stepComputeMs: Number((performance.now() - tStart).toFixed(2)),
      iterationsPerFrame: this.substeps * this.iterations,
      converged: this.stableFrameStreak >= 4,
    };
    return { ...this.lastTelemetry };
  }

  /**
   * Runs deterministic quasi-static Pro equilibrium solve until convergence thresholds
   * (maxV < maxVelocityThreshold & KE < keThreshold) or `maxFrames` is reached.
   */
  solveToEquilibrium(
    options: {
      maxFrames?: number;
      maxVelocityMs?: number;
      kineticEnergyJ?: number;
      onProgress?: (frame: number, maxFrames: number, telemetry: SolverStepTelemetry) => void;
    } = {},
  ): ProSolveReport {
    const t0 = performance.now();
    const maxFrames = options.maxFrames ?? 180;
    const maxVThresh = options.maxVelocityMs ?? 0.02;
    const keThresh = options.kineticEnergyJ ?? 5e-5;
    const history: ProSolveReport['history'] = [];

    let tel = this.getTelemetry();
    let converged = false;
    let streak = 0;
    let framesExecuted = 0;

    for (let f = 1; f <= maxFrames; f += 1) {
      tel = this.step(1 / 60);
      framesExecuted = f;
      if (f === 1 || f % 10 === 0 || f === maxFrames) {
        history.push({
          frame: f,
          stitchProgress: tel.stitchProgress,
          kineticEnergyJ: tel.kineticEnergyJ,
          potentialEnergyJ: tel.potentialEnergyJ,
          maxVelocityMs: tel.maxVelocityMs,
        });
      }
      options.onProgress?.(f, maxFrames, tel);

      const peakQuiet = tel.maxVelocityMs <= maxVThresh && tel.kineticEnergyJ <= keThresh;
      const globalQuiet =
        tel.rmsVelocityMs <= maxVThresh * 0.2 &&
        tel.kineticEnergyJ <= keThresh * 0.05 &&
        tel.maxVelocityMs <= maxVThresh * 1.6;
      if (tel.stitchProgress >= 0.999 && tel.simTimeSeconds >= 0.25 && (peakQuiet || globalQuiet)) {
        streak += 1;
        if (streak >= 4) {
          converged = true;
          if (history[history.length - 1]?.frame !== f) {
            history.push({
              frame: f,
              stitchProgress: tel.stitchProgress,
              kineticEnergyJ: tel.kineticEnergyJ,
              potentialEnergyJ: tel.potentialEnergyJ,
              maxVelocityMs: tel.maxVelocityMs,
            });
          }
          break;
        }
      } else {
        streak = 0;
      }
    }

    return {
      solverId: 'avbd-thin-shell@1',
      mode: 'pro',
      converged,
      framesExecuted,
      totalVbdIterations: framesExecuted * this.substeps * this.iterations,
      wallTimeMs: Number((performance.now() - t0).toFixed(1)),
      finalSimTimeSeconds: tel.simTimeSeconds,
      finalKineticEnergyJ: tel.kineticEnergyJ,
      finalPotentialEnergyJ: tel.potentialEnergyJ,
      finalMaxVelocityMs: tel.maxVelocityMs,
      finalRmsVelocityMs: tel.rmsVelocityMs,
      convergenceThresholds: {
        maxVelocityMs: maxVThresh,
        kineticEnergyJ: keThresh,
      },
      history,
    };
  }

  /**
   * Warm-starts solver vertex coordinates from an existing converged `PanelMesh3D[]` snapshot
   * (e.g., transitioning seamlessly from off-thread Worker Pro solve to Interactive unbuttoning/Grab).
   */
  hydrateFromPanelMeshes(meshes: PanelMesh3D[], simTimeSeconds = 1.0): void {
    const byName = new Map(meshes.map((m) => [m.panelName, m]));
    for (const spec of this.solverIr.panels) {
      const pm = byName.get(spec.panelName);
      if (!pm || pm.positions.length !== spec.vertexCount * 3) continue;
      for (let i = 0; i < spec.vertexCount; i += 1) {
        const d3 = this.dofOfVertex[spec.vertexOffset + i] * 3;
        this.pos[d3] = pm.positions[i * 3];
        this.pos[d3 + 1] = pm.positions[i * 3 + 1];
        this.pos[d3 + 2] = pm.positions[i * 3 + 2];
        this.prevPos[d3] = this.pos[d3];
        this.prevPos[d3 + 1] = this.pos[d3 + 1];
        this.prevPos[d3 + 2] = this.pos[d3 + 2];
        this.vel[d3] = 0;
        this.vel[d3 + 1] = 0;
        this.vel[d3 + 2] = 0;
      }
    }
    this.simTimeSeconds = Math.max(this.simTimeSeconds, simTimeSeconds);
    this.lastTelemetry.simTimeSeconds = this.simTimeSeconds;
    this.lastTelemetry.stitchProgress = 1;
    this.reseedRoutedStrapsFromCurrentPos();
    this.syncDiagonalFoldMirrors();
  }

  /**
   * Exports current vertex positions into `PanelMesh3D[]` while preserving
   * `panelCoordsMm`, `indices`, `uvs`, and `dartSlits`.
   */
  exportPanelMeshes(baseMeshes: PanelMesh3D[]): PanelMesh3D[] {
    const byName = new Map(baseMeshes.map((m) => [m.panelName, m]));
    const out: PanelMesh3D[] = [];

    for (const spec of this.solverIr.panels) {
      const base = byName.get(spec.panelName);
      if (!base) continue;
      const positions = new Array<number>(spec.vertexCount * 3);
      let sx = 0;
      let sy = 0;
      let sz = 0;
      for (let i = 0; i < spec.vertexCount; i += 1) {
        const d3 = this.dofOfVertex[spec.vertexOffset + i] * 3;
        const x = this.pos[d3];
        const y = this.pos[d3 + 1];
        const z = this.pos[d3 + 2];
        positions[i * 3] = x;
        positions[i * 3 + 1] = y;
        positions[i * 3 + 2] = z;
        sx += x;
        sy += y;
        sz += z;
      }
      const denom = spec.vertexCount || 1;
      out.push({
        ...base,
        positions,
        center: { x: sx / denom, y: sy / denom, z: sz / denom },
      });
    }
    return out;
  }

  /**
   * Packs all original (unwelded) vertex positions into a contiguous Float32Array
   * (`totalVertices * 3`) suitable for zero-copy Transferable Web Worker streaming.
   */
  exportFlatPositionsFloat32(): Float32Array {
    const out = new Float32Array(this.solverIr.totalVertices * 3);
    for (let orig = 0; orig < this.solverIr.totalVertices; orig += 1) {
      const d3 = this.dofOfVertex[orig] * 3;
      const o3 = orig * 3;
      out[o3] = this.pos[d3];
      out[o3 + 1] = this.pos[d3 + 1];
      out[o3 + 2] = this.pos[d3 + 2];
    }
    return out;
  }

  getTotalMassKg(): number {
    let total = 0;
    for (let i = 0; i < this.vertexCount; i += 1) {
      total += this.mass[i];
    }
    return total;
  }

  /**
   * Injects externally solved vertex positions (e.g., from Pro Bridge Warp/C-IPC backend)
   * directly into the solver buffer so all audits and 3D views update seamlessly.
   */
  loadExternalPositions(positionsByPanel: Record<string, number[]>): void {
    const accum = new Float64Array(this.vertexCount * 3);
    const counts = new Int32Array(this.vertexCount);
    for (const spec of this.solverIr.panels) {
      const ext = positionsByPanel[spec.panelName];
      if (!ext || ext.length !== spec.vertexCount * 3) continue;
      for (let i = 0; i < spec.vertexCount; i += 1) {
        const d = this.dofOfVertex[spec.vertexOffset + i];
        accum[d * 3] += ext[i * 3];
        accum[d * 3 + 1] += ext[i * 3 + 1];
        accum[d * 3 + 2] += ext[i * 3 + 2];
        counts[d] += 1;
      }
    }
    for (let d = 0; d < this.vertexCount; d += 1) {
      if (counts[d] === 0) continue;
      const inv = 1 / counts[d];
      const x = accum[d * 3] * inv;
      const y = accum[d * 3 + 1] * inv;
      const z = accum[d * 3 + 2] * inv;
      this.pos[d * 3] = x;
      this.pos[d * 3 + 1] = y;
      this.pos[d * 3 + 2] = z;
      this.prevPos[d * 3] = x;
      this.prevPos[d * 3 + 1] = y;
      this.prevPos[d * 3 + 2] = z;
      this.vel[d * 3] = 0;
      this.vel[d * 3 + 1] = 0;
      this.vel[d * 3 + 2] = 0;
    }
    this.simTimeSeconds = Math.max(this.simTimeSeconds, this.stitchRampSeconds);
  }

  evaluateCurrentSeamGaps(): {
    meanGapMm: number;
    maxGapMm: number;
    perSeam: Array<{ seamName: string; meanGapMm: number; maxGapMm: number }>;
  } {
    const pos = this.pos;
    const ir = this.solverIr;
    const panelByName = new Map(ir.panels.map((p) => [p.panelName, p]));
    let totalSum = 0;
    let totalCount = 0;
    let globalMax = 0;
    const perSeam: Array<{ seamName: string; meanGapMm: number; maxGapMm: number }> = [];

    for (const sz of ir.seamZippers) {
      const pA = panelByName.get(sz.panelA);
      const pB = panelByName.get(sz.panelB);
      if (!pA || !pB) continue;
      if (sz.welded) {
        // Topologically welded boundary seam: matched boundary vertices share identical 3D DOFs (0.00 mm gap)
        const cnt = Math.max(1, sz.pairs.length);
        totalCount += cnt;
        perSeam.push({
          seamName: sz.seamName,
          meanGapMm: 0,
          maxGapMm: 0,
        });
        continue;
      }
      let sum = 0;
      let max = 0;
      let cnt = 0;
      for (const pair of sz.pairs) {
        const tA = (pA.triangleOffset + pair.triA) * 3;
        const tB = (pB.triangleOffset + pair.triB) * 3;
        const a0 = this.dofOfVertex[ir.triangles[tA]] * 3;
        const a1 = this.dofOfVertex[ir.triangles[tA + 1]] * 3;
        const a2 = this.dofOfVertex[ir.triangles[tA + 2]] * 3;
        const b0 = this.dofOfVertex[ir.triangles[tB]] * 3;
        const b1 = this.dofOfVertex[ir.triangles[tB + 1]] * 3;
        const b2 = this.dofOfVertex[ir.triangles[tB + 2]] * 3;
        const [wa0, wa1, wa2] = pair.baryA;
        const [wb0, wb1, wb2] = pair.baryB;
        const ax = wa0 * pos[a0] + wa1 * pos[a1] + wa2 * pos[a2];
        const ay = wa0 * pos[a0 + 1] + wa1 * pos[a1 + 1] + wa2 * pos[a2 + 1];
        const az = wa0 * pos[a0 + 2] + wa1 * pos[a1 + 2] + wa2 * pos[a2 + 2];
        const bx = wb0 * pos[b0] + wb1 * pos[b1] + wb2 * pos[b2];
        const by = wb0 * pos[b0 + 1] + wb1 * pos[b1 + 1] + wb2 * pos[b2 + 1];
        const bz = wb0 * pos[b0 + 2] + wb1 * pos[b1 + 2] + wb2 * pos[b2 + 2];
        const dMm = Math.hypot(bx - ax, by - ay, bz - az) * 1000;
        sum += dMm;
        if (dMm > max) max = dMm;
        if (dMm > globalMax) globalMax = dMm;
        totalSum += dMm;
        totalCount += 1;
        cnt += 1;
      }
      perSeam.push({
        seamName: sz.seamName,
        meanGapMm: Number((cnt > 0 ? sum / cnt : 0).toFixed(2)),
        maxGapMm: Number(max.toFixed(2)),
      });
    }

    return {
      meanGapMm: Number((totalCount > 0 ? totalSum / totalCount : 0).toFixed(2)),
      maxGapMm: Number(globalMax.toFixed(2)),
      perSeam,
    };
  }

  evaluateCurrentDartGaps(): { dartCount: number; meanGapMm: number; maxGapMm: number } {
    if (this.solverIr.totalDartSlits === 0) return { dartCount: 0, meanGapMm: 0, maxGapMm: 0 };
    let sum = 0;
    let max = 0;
    let countAll = 0;
    for (const spec of this.solverIr.panels) {
      for (const slit of spec.dartSlits) {
        const cnt = Math.min(slit.leftLegVertices.length, slit.rightLegVertices.length);
        for (let k = 0; k < cnt; k += 1) {
          const l3 = this.dofOfVertex[spec.vertexOffset + slit.leftLegVertices[k]] * 3;
          const r3 = this.dofOfVertex[spec.vertexOffset + slit.rightLegVertices[k]] * 3;
          const dMm =
            l3 === r3
              ? 0
              : Math.hypot(
                  this.pos[r3] - this.pos[l3],
                  this.pos[r3 + 1] - this.pos[l3 + 1],
                  this.pos[r3 + 2] - this.pos[l3 + 2],
                ) * 1000;
          sum += dMm;
          if (dMm > max) max = dMm;
          countAll += 1;
        }
      }
    }
    return {
      dartCount: this.solverIr.totalDartSlits,
      meanGapMm: Number((countAll > 0 ? sum / countAll : 0).toFixed(2)),
      maxGapMm: Number(max.toFixed(2)),
    };
  }

  /**
   * Exports live snapshots of all Closure-Routed EOL Sliding Ribbons for 60fps 3D rendering & worker transfer.
   */
  getRoutedStraps(): RoutedStrapSnapshot[] {
    const out: RoutedStrapSnapshot[] = [];
    for (const rs of this.routedStraps) {
      const cl = this.closures[rs.primaryClosureIdx];
      out.push({
        closureName: rs.closureName,
        panelA: rs.panelA,
        panelB: rs.panelB,
        engaged: cl ? cl.engaged : true,
        replacesPanelA: rs.replacesPanelA,
        ...(rs.replacedLobe2D ? { replacedLobe2D: rs.replacedLobe2D } : {}),
        widthM: rs.widthM,
        halfThicknessM: rs.halfThicknessM,
        workingLengthM: Number(rs.curWorkingLengthM.toFixed(5)),
        cutLengthM: Number(rs.cutLengthM.toFixed(5)),
        stationCount: rs.stationCount,
        centerPositions: Array.from(rs.pos),
        outwardNormals: Array.from(rs.normals),
      });
    }
    return out;
  }

  private readonly routedOutQueryScratch: ColliderQueryResult = { distanceM: 0, nx: 0, ny: 1, nz: 0 };

  private evalOutwardRadial(px: number, py: number, pz: number, out: [number, number, number]): void {
    // Prefer exact 3D analytical mannequin SDF outward normal so front brisket, shoulders, flanks,
    // and belly ALL get true 3D perpendicular normals without cylindrical axis singularities!
    if (this.colliders.length > 0) {
      const q = this.routedOutQueryScratch;
      if (this.colliders[0].query(px, py, pz, q)) {
        const l = Math.hypot(q.nx, q.ny, q.nz);
        if (l > 1e-5) {
          out[0] = q.nx / l;
          out[1] = q.ny / l;
          out[2] = q.nz / l;
          return;
        }
      }
    }
    if (this.bodyIsCanine) {
      const dx = px;
      const dy = py - this.bodySpineY;
      const len = Math.hypot(dx, dy);
      if (len > 1e-6) {
        out[0] = dx / len;
        out[1] = dy / len;
        out[2] = 0;
      } else {
        out[0] = 0;
        out[1] = -1;
        out[2] = 0;
      }
    } else {
      const dx = px;
      const dz = pz - this.bodyCenterZ;
      const len = Math.hypot(dx, dz);
      if (len > 1e-6) {
        out[0] = dx / len;
        out[1] = 0;
        out[2] = dz / len;
      } else {
        out[0] = 0;
        out[1] = 0;
        out[2] = 1;
      }
    }
  }

  private locatePointInPanelSpec2D(
    pSpec: SolverIR['panels'][number],
    xMm: number,
    yMm: number,
  ): BaryTriAnchor | null {
    const ir = this.solverIr;
    let bestAnchor: BaryTriAnchor | null = null;
    let bestDistSq = Number.POSITIVE_INFINITY;
    for (let lt = 0; lt < pSpec.triangleCount; lt += 1) {
      const tBase = (pSpec.triangleOffset + lt) * 3;
      const ov0 = ir.triangles[tBase];
      const ov1 = ir.triangles[tBase + 1];
      const ov2 = ir.triangles[tBase + 2];
      const ax = ir.restCoordsMm[ov0 * 2];
      const ay = ir.restCoordsMm[ov0 * 2 + 1];
      const bx = ir.restCoordsMm[ov1 * 2];
      const by = ir.restCoordsMm[ov1 * 2 + 1];
      const cx = ir.restCoordsMm[ov2 * 2];
      const cy = ir.restCoordsMm[ov2 * 2 + 1];

      const v0x = bx - ax, v0y = by - ay;
      const v1x = cx - ax, v1y = cy - ay;
      const v2x = xMm - ax, v2y = yMm - ay;
      const denom = v0x * v1y - v1x * v0y;
      if (Math.abs(denom) < 1e-9) continue;
      const u = (v2x * v1y - v1x * v2y) / denom;
      const v = (v0x * v2y - v2x * v0y) / denom;
      const w = 1 - u - v;
      if (w >= -1e-4 && u >= -1e-4 && v >= -1e-4) {
        const cw = Math.max(0, w);
        const cu = Math.max(0, u);
        const cv = Math.max(0, v);
        const s = cw + cu + cv || 1;
        return {
          v0: this.dofOfVertex[ov0],
          v1: this.dofOfVertex[ov1],
          v2: this.dofOfVertex[ov2],
          w0: cw / s,
          w1: cu / s,
          w2: cv / s,
        };
      }
      const mx = (ax + bx + cx) / 3;
      const my = (ay + by + cy) / 3;
      const dSq = (xMm - mx) * (xMm - mx) + (yMm - my) * (yMm - my);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        const cw = Math.max(0, w);
        const cu = Math.max(0, u);
        const cv = Math.max(0, v);
        const s = cw + cu + cv || 1;
        bestAnchor = {
          v0: this.dofOfVertex[ov0],
          v1: this.dofOfVertex[ov1],
          v2: this.dofOfVertex[ov2],
          w0: cw / s,
          w1: cu / s,
          w2: cv / s,
        };
      }
    }
    return bestAnchor;
  }

  private evalBaryPos(a: BaryTriAnchor, out: [number, number, number]): void {
    const p = this.pos;
    const i0 = a.v0 * 3, i1 = a.v1 * 3, i2 = a.v2 * 3;
    out[0] = a.w0 * p[i0] + a.w1 * p[i1] + a.w2 * p[i2];
    out[1] = a.w0 * p[i0 + 1] + a.w1 * p[i1 + 1] + a.w2 * p[i2 + 1];
    out[2] = a.w0 * p[i0 + 2] + a.w1 * p[i1 + 2] + a.w2 * p[i2 + 2];
  }

  /**
   * Builds first-class Closure-Routed EOL Sliding Ribbons for every dedicated strap panel (`panelA !== panelB`)
   * terminating in a `tri_glide` buckle on a host garment/bag panel (`panelB`).
   */
  private initRoutedStraps(): void {
    const ir = this.solverIr;
    const panelIndexByName = new Map(ir.panels.map((p, idx) => [p.panelName, idx]));

    for (let cIdx = 0; cIdx < this.closures.length; cIdx += 1) {
      const cl = this.closures[cIdx];
      if (cl.kind !== 'tri_glide' || cl.isSubAnchor) continue;
      if (
        cl.baseLocalXA === undefined ||
        cl.baseLocalYA === undefined ||
        cl.baseLocalXB === undefined ||
        cl.baseLocalYB === undefined
      ) {
        continue;
      }

      const panelIdxA = panelIndexByName.get(cl.panelA);
      const panelIdxB = panelIndexByName.get(cl.panelB);
      if (panelIdxA === undefined || panelIdxB === undefined) continue;
      const pA = ir.panels[panelIdxA];
      const pB = ir.panels[panelIdxB];
      const isIntegralLobe = cl.panelA === cl.panelB;

      let rootAnchorsB: BaryTriAnchor[] = [];
      let rootLocalXA = 0;
      let rootLocalYA = 0;
      let ax = Math.cos(cl.adjustAxisAngleRad);
      let ay = Math.sin(cl.adjustAxisAngleRad);
      let rootSeamName: string | null = null;
      let replacedLobe2D: RoutedStrapLobeMask2D | undefined;

      if (!isIntegralLobe) {
        // Dedicated strap panel: find the root seam connecting `panelA` <-> `panelB`
        const rootSeam = ir.seamZippers.find(
          (sz) =>
            (sz.panelA === cl.panelA && sz.panelB === cl.panelB) ||
            (sz.panelA === cl.panelB && sz.panelB === cl.panelA),
        );
        if (!rootSeam || rootSeam.pairs.length === 0) continue;
        rootSeamName = rootSeam.seamName;

        const aIsFirst = rootSeam.panelA === cl.panelA;
        for (const pair of rootSeam.pairs) {
          const triBLocal = aIsFirst ? pair.triB : pair.triA;
          const baryB = aIsFirst ? pair.baryB : pair.baryA;
          const triALocal = aIsFirst ? pair.triA : pair.triB;
          const baryA = aIsFirst ? pair.baryA : pair.baryB;
          const tB = (pB.triangleOffset + triBLocal) * 3;
          const tA = (pA.triangleOffset + triALocal) * 3;
          if (tB + 2 >= ir.triangles.length || tA + 2 >= ir.triangles.length) continue;
          rootAnchorsB.push({
            v0: this.dofOfVertex[ir.triangles[tB]],
            v1: this.dofOfVertex[ir.triangles[tB + 1]],
            v2: this.dofOfVertex[ir.triangles[tB + 2]],
            w0: baryB[0],
            w1: baryB[1],
            w2: baryB[2],
          });
          const oa0 = ir.triangles[tA], oa1 = ir.triangles[tA + 1], oa2 = ir.triangles[tA + 2];
          rootLocalXA +=
            baryA[0] * ir.restCoordsMm[oa0 * 2] +
            baryA[1] * ir.restCoordsMm[oa1 * 2] +
            baryA[2] * ir.restCoordsMm[oa2 * 2];
          rootLocalYA +=
            baryA[0] * ir.restCoordsMm[oa0 * 2 + 1] +
            baryA[1] * ir.restCoordsMm[oa1 * 2 + 1] +
            baryA[2] * ir.restCoordsMm[oa2 * 2 + 1];
        }
        if (rootAnchorsB.length === 0) continue;
        rootLocalXA /= rootAnchorsB.length;
        rootLocalYA /= rootAnchorsB.length;
        if ((cl.baseLocalXA - rootLocalXA) * ax + (cl.baseLocalYA - rootLocalYA) * ay < 0) {
          ax = -ax;
          ay = -ay;
        }
      } else {
        // Integral cantilevered strap lobe (`panelA === panelB`, e.g. front-chest wrap tab):
        // derive root cleanly `baseWorkingLengthMm` upstream of `(baseLocalXA, baseLocalYA)` along `-adjustAxis`!
        const lobeLenMm = cl.baseWorkingLengthMm ?? 0;
        if (lobeLenMm < 40) continue;
        rootLocalXA = cl.baseLocalXA - ax * lobeLenMm;
        rootLocalYA = cl.baseLocalYA - ay * lobeLenMm;
        const ltx = -ay;
        const lty = ax;
        const halfW = (cl.barWidthMm ?? 46) * 0.5;
        // Anchor Station 0 4mm onto the solid shoulder body (strictly outside masked lobe `s > 2mm`)
        for (const latOff of [-halfW * 0.58, 0, halfW * 0.58]) {
          const ra = this.locatePointInPanelSpec2D(
            pA,
            rootLocalXA - ax * 4 + ltx * latOff,
            rootLocalYA - ay * 4 + lty * latOff,
          );
          if (ra) rootAnchorsB.push(ra);
        }
        if (rootAnchorsB.length === 0) continue;
        replacedLobe2D = {
          rootXMm: rootLocalXA,
          rootYMm: rootLocalYA,
          axisX: ax,
          axisY: ay,
          halfWidthMm: halfW + 4,
          minSMm: 2,
        };
      }
      const tx = -ay;
      const ty = ax;
      const halfBandMm = Math.max(14, (cl.barWidthMm ?? 46) * 0.72);
      const isSeparateParallelTab =
        isIntegralLobe &&
        Math.abs((cl.baseLocalXA - cl.baseLocalXB) * tx + (cl.baseLocalYA - cl.baseLocalYB) * ty) > halfBandMm;
      // Collinear closed-ring collars/straps (`panelA === panelB` with A & B aligned along the same band,
      // e.g. a 360° neck cord) must preserve full symmetric AVBD membrane tension on both halves of the ring;
      // their native variational `ClosureConstraint` + Curvature Sagitta Auto-Lift handles them cleanly!
      if (isIntegralLobe && !isSeparateParallelTab) continue;

      // Determine `tailDirB` (unit 2D travel direction on `panelB` matching `panelA`'s 3D strap tangent)
      const pA0Anchor = this.locatePointInPanelSpec2D(pA, cl.baseLocalXA - ax * 6, cl.baseLocalYA - ay * 6);
      const pA1Anchor = this.locatePointInPanelSpec2D(pA, cl.baseLocalXA + ax * 6, cl.baseLocalYA + ay * 6);
      const wA0: [number, number, number] = [0, 0, 0];
      const wA1: [number, number, number] = [0, 0, 0];
      let dirA3x = 0, dirA3y = 1, dirA3z = 0;
      if (pA0Anchor && pA1Anchor) {
        this.evalBaryPos(pA0Anchor, wA0);
        this.evalBaryPos(pA1Anchor, wA1);
        const dl = Math.hypot(wA1[0] - wA0[0], wA1[1] - wA0[1], wA1[2] - wA0[2]) || 1;
        dirA3x = (wA1[0] - wA0[0]) / dl;
        dirA3y = (wA1[1] - wA0[1]) / dl;
        dirA3z = (wA1[2] - wA0[2]) / dl;
      }

      const epsMm = 5;
      const bpXp = this.locatePointInPanelSpec2D(pB, cl.baseLocalXB + epsMm, cl.baseLocalYB);
      const bpXm = this.locatePointInPanelSpec2D(pB, cl.baseLocalXB - epsMm, cl.baseLocalYB);
      const bpYp = this.locatePointInPanelSpec2D(pB, cl.baseLocalXB, cl.baseLocalYB + epsMm);
      const bpYm = this.locatePointInPanelSpec2D(pB, cl.baseLocalXB, cl.baseLocalYB - epsMm);
      const q0: [number, number, number] = [0, 0, 0];
      const q1: [number, number, number] = [0, 0, 0];
      let bx = -1, by = 0;
      if (bpXp && bpXm && bpYp && bpYm) {
        this.evalBaryPos(bpXp, q1);
        this.evalBaryPos(bpXm, q0);
        const dPdxX = (q1[0] - q0[0]) / (2 * epsMm);
        const dPdxY = (q1[1] - q0[1]) / (2 * epsMm);
        const dPdxZ = (q1[2] - q0[2]) / (2 * epsMm);
        this.evalBaryPos(bpYp, q1);
        this.evalBaryPos(bpYm, q0);
        const dPdyX = (q1[0] - q0[0]) / (2 * epsMm);
        const dPdyY = (q1[1] - q0[1]) / (2 * epsMm);
        const dPdyZ = (q1[2] - q0[2]) / (2 * epsMm);
        bx = dPdxX * dirA3x + dPdxY * dirA3y + dPdxZ * dirA3z;
        by = dPdyX * dirA3x + dPdyY * dirA3y + dPdyZ * dirA3z;
        const bl = Math.hypot(bx, by);
        if (bl > 1e-6) {
          bx /= bl;
          by /= bl;
        }
      }

      const halfBuckleLenM = Math.max(0.008, Math.min(0.013, ((cl.barWidthMm ?? 40) * 0.34) * 0.001));
      const centerAnchorB: BaryTriAnchor = {
        v0: cl.b0,
        v1: cl.b1,
        v2: cl.b2,
        w0: cl.wb0,
        w1: cl.wb1,
        w2: cl.wb2,
      };
      const entryAnchorB =
        this.locatePointInPanelSpec2D(
          pB,
          cl.baseLocalXB - bx * (halfBuckleLenM * 1000),
          cl.baseLocalYB - by * (halfBuckleLenM * 1000),
        ) ?? centerAnchorB;

      // Collect center + lateral crossbar anchors on `panelB` for full-width reaction distribution
      const allClosureIndices: number[] = [];
      const buckleAnchorsB: BaryTriAnchor[] = [];
      for (let j = 0; j < this.closures.length; j += 1) {
        const cj = this.closures[j];
        if (cj.name !== cl.name) continue;
        allClosureIndices.push(j);
        cj.routedManaged = true;
        buckleAnchorsB.push({
          v0: cj.b0,
          v1: cj.b1,
          v2: cj.b2,
          w0: cj.wb0,
          w1: cj.wb1,
          w2: cj.wb2,
        });
      }

      // Compute host `panelB` triangle range in `this.triPanel`
      let hostTriStart = 0;
      let hostTriEnd = 0;
      let foundHost = false;
      for (let t = 0; t < this.triCount; t += 1) {
        if (this.triPanel[t] === panelIdxB) {
          if (!foundHost) {
            hostTriStart = t;
            foundHost = true;
          }
          hostTriEnd = t + 1;
        }
      }

      const widthM = (cl.barWidthMm ?? 46) * 0.001;
      const halfThicknessM = Math.max(0.00055, (pA.mechanics.thicknessM ?? 0.0007) * 0.85);
      const baseWorkingMm = cl.baseWorkingLengthMm ?? Math.hypot(cl.baseLocalXA - rootLocalXA, cl.baseLocalYA - rootLocalYA);
      const cutLengthMm = cl.cutLengthMm ?? baseWorkingMm + cl.adjustRangeMm * 0.5 + 20;
      const initZone1LenMm = Math.max(
        50,
        cl.engaged ? baseWorkingMm + cl.activeOffsetMm - halfBuckleLenM * 1000 : cutLengthMm,
      );

      // Sample N = 29 uniformly spaced Stage-A stations along Zone 1 of `panelA`
      const stationCount = 29;
      const rPos = new Float64Array(stationCount * 3);
      const rPrev = new Float64Array(stationCount * 3);
      const rVel = new Float64Array(stationCount * 3);
      const rInit = new Float64Array(stationCount * 3);
      const rNorm = new Float64Array(stationCount * 3);
      const tmpP: [number, number, number] = [0, 0, 0];
      const tmpN: [number, number, number] = [0, 0, 0];

      for (let s = 0; s < stationCount; s += 1) {
        const f = s / (stationCount - 1);
        const sMm = f * initZone1LenMm;
        const anc = this.locatePointInPanelSpec2D(pA, rootLocalXA + ax * sMm, rootLocalYA + ay * sMm);
        if (anc) {
          this.evalBaryPos(anc, tmpP);
        } else {
          this.evalBaryPos(entryAnchorB, tmpP);
        }
        rPos[s * 3] = tmpP[0];
        rPos[s * 3 + 1] = tmpP[1];
        rPos[s * 3 + 2] = tmpP[2];
        this.evalOutwardRadial(tmpP[0], tmpP[1], tmpP[2], tmpN);
        rNorm[s * 3] = tmpN[0];
        rNorm[s * 3 + 1] = tmpN[1];
        rNorm[s * 3 + 2] = tmpN[2];
      }
      rPrev.set(rPos);
      rInit.set(rPos);

      // Mark managed strap vertices (all of `panelA` for dedicated panels, or ONLY lobe vertices for integral lobes)
      const panelAVertMapping: Array<{ dof: number; sM: number; latM: number }> = [];
      const seenDofs = new Set<number>();
      for (let lv = 0; lv < pA.vertexCount; lv += 1) {
        const origV = pA.vertexOffset + lv;
        const dof = this.dofOfVertex[origV];
        if (seenDofs.has(dof)) continue;
        seenDofs.add(dof);
        if (this.panelIdOfVertex[dof] !== panelIdxA) continue;
        const rxMm = ir.restCoordsMm[origV * 2] - rootLocalXA;
        const ryMm = ir.restCoordsMm[origV * 2 + 1] - rootLocalYA;
        const sMmRaw = rxMm * ax + ryMm * ay;
        const latMmRaw = rxMm * tx + ryMm * ty;
        if (replacedLobe2D) {
          if (sMmRaw <= replacedLobe2D.minSMm || Math.abs(latMmRaw) > replacedLobe2D.halfWidthMm + 2) {
            continue;
          }
        }
        this.routedStrapVertexMask[dof] = 1;
        const sM = Math.max(0, sMmRaw * 0.001);
        const latM = latMmRaw * 0.001;
        panelAVertMapping.push({ dof, sM, latM });
      }

      // Mark any AVBD `seamPairs` belonging to `rootSeam` as routed-managed so they never fight `RoutedStrapRuntime`
      if (rootSeamName) {
        for (const sp of this.seamPairs) {
          if (sp.seamName === rootSeamName) {
            sp.routedManaged = true;
          }
        }
      }

      // Compute exact `latSign` aligning `zDir = tan x norm` with `panelA`'s 3D lateral direction `(tx, ty)`
      let latSign = 1;
      const pLatM = this.locatePointInPanelSpec2D(pA, rootLocalXA + ax * 15 - tx * 8, rootLocalYA + ay * 15 - ty * 8);
      const pLatP = this.locatePointInPanelSpec2D(pA, rootLocalXA + ax * 15 + tx * 8, rootLocalYA + ay * 15 + ty * 8);
      if (pLatM && pLatP && stationCount >= 3) {
        const wLm: [number, number, number] = [0, 0, 0];
        const wLp: [number, number, number] = [0, 0, 0];
        this.evalBaryPos(pLatM, wLm);
        this.evalBaryPos(pLatP, wLp);
        const ldx = wLp[0] - wLm[0];
        const ldy = wLp[1] - wLm[1];
        const ldz = wLp[2] - wLm[2];
        const t0x = rPos[6] - rPos[0];
        const t0y = rPos[7] - rPos[1];
        const t0z = rPos[8] - rPos[2];
        const n0x = rNorm[3], n0y = rNorm[4], n0z = rNorm[5];
        const z0x = t0y * n0z - t0z * n0y;
        const z0y = t0z * n0x - t0x * n0z;
        const z0z = t0x * n0y - t0y * n0x;
        if (z0x * ldx + z0y * ldy + z0z * ldz < 0) {
          latSign = -1;
        }
      }

      const initRootP: [number, number, number] = [0, 0, 0];
      let irx = 0, iry = 0, irz = 0;
      for (const ra of rootAnchorsB) {
        this.evalBaryPos(ra, initRootP);
        irx += initRootP[0];
        iry += initRootP[1];
        irz += initRootP[2];
      }
      irx /= rootAnchorsB.length;
      iry /= rootAnchorsB.length;
      irz /= rootAnchorsB.length;
      const initEntP: [number, number, number] = [0, 0, 0];
      this.evalBaryPos(entryAnchorB, initEntP);
      const initChordM = Math.max(0.05, Math.hypot(initEntP[0] - irx, initEntP[1] - iry, initEntP[2] - irz));

      let initArcM = 0;
      for (let s = 0; s < stationCount - 1; s += 1) {
        const a3 = s * 3, b3 = (s + 1) * 3;
        initArcM += Math.hypot(rPos[b3] - rPos[a3], rPos[b3 + 1] - rPos[a3 + 1], rPos[b3 + 2] - rPos[a3 + 2]);
      }
      const initRestArcM = Math.max(baseWorkingMm * 0.001 - halfBuckleLenM, initArcM - 0.014, initChordM * 1.02);

      let ignoredHostTriMask: Uint8Array | undefined;
      if (isSeparateParallelTab && hostTriEnd > hostTriStart) {
        const mask = new Uint8Array(hostTriEnd - hostTriStart);
        let anyMasked = false;
        for (let t = hostTriStart; t < hostTriEnd; t += 1) {
          const tBase = t * 3;
          const ov0 = ir.triangles[tBase];
          const ov1 = ir.triangles[tBase + 1];
          const ov2 = ir.triangles[tBase + 2];
          const cxMm = (ir.restCoordsMm[ov0 * 2] + ir.restCoordsMm[ov1 * 2] + ir.restCoordsMm[ov2 * 2]) / 3;
          const cyMm =
            (ir.restCoordsMm[ov0 * 2 + 1] + ir.restCoordsMm[ov1 * 2 + 1] + ir.restCoordsMm[ov2 * 2 + 1]) / 3;
          const dxB = cxMm - cl.baseLocalXB;
          const dyB = cyMm - cl.baseLocalYB;
          const alongB = dxB * ax + dyB * ay;
          const acrossB = Math.abs(dxB * tx + dyB * ty);
          if (alongB > 12.0 && acrossB <= halfBandMm) {
            mask[t - hostTriStart] = 1;
            anyMasked = true;
          }
        }
        if (anyMasked) ignoredHostTriMask = mask;
      }

      this.routedStraps.push({
        closureName: cl.name,
        panelA: cl.panelA,
        panelB: cl.panelB,
        panelIdxA,
        panelIdxB,
        primaryClosureIdx: cIdx,
        allClosureIndices,
        replacesPanelA: !isIntegralLobe,
        ...(replacedLobe2D ? { replacedLobe2D } : {}),
        widthM,
        halfThicknessM,
        cutLengthM: cutLengthMm * 0.001,
        baseWorkingLengthM: baseWorkingMm * 0.001,
        curWorkingLengthM: cl.engaged ? Math.max(0.055, initRestArcM + cl.activeOffsetMm * 0.001) : cutLengthMm * 0.001,
        halfBuckleLenM,
        rootAnchorsB,
        entryAnchorB,
        buckleAnchorsB,
        stationCount,
        pos: rPos,
        prevPos: rPrev,
        vel: rVel,
        initPos: rInit,
        normals: rNorm,
        panelAVertMapping,
        latSign,
        hostTriStart,
        hostTriEnd,
        ...(ignoredHostTriMask ? { ignoredHostTriMask } : {}),
        initChordM,
        initRestArcM,
        smoothTensionN: 0,
        rootForce: [0, 0, 0],
        buckleForce: [0, 0, 0],
      });
    }

    if (this.routedStraps.length > 0) {
      // Decouple coarse membrane & bending stencils touching routed-managed strap/lobe vertices
      // so shoulder/seam boundary rows on integral lobes never fight the smooth EOL ribbon!
      for (const mt of this.membraneTris) {
        if (
          this.routedStrapVertexMask[mt.i0] === 1 ||
          this.routedStrapVertexMask[mt.i1] === 1 ||
          this.routedStrapVertexMask[mt.i2] === 1
        ) {
          mt.ku = 0;
          mt.kv = 0;
          mt.ks = 0;
        }
      }
      for (const bh of this.hinges) {
        if (
          this.routedStrapVertexMask[bh.v0] === 1 ||
          this.routedStrapVertexMask[bh.v1] === 1 ||
          this.routedStrapVertexMask[bh.v2] === 1 ||
          this.routedStrapVertexMask[bh.v3] === 1
        ) {
          bh.kIso = 0;
        }
      }
      this.syncRoutedStrapPanelVertices();
    }
  }

  private resetRoutedStraps(): void {
    for (const rs of this.routedStraps) {
      const cl = this.closures[rs.primaryClosureIdx];
      rs.pos.set(rs.initPos);
      rs.prevPos.set(rs.initPos);
      rs.vel.fill(0);
      rs.rootForce = [0, 0, 0];
      rs.buckleForce = [0, 0, 0];
      const engaged = cl ? cl.engaged : true;
      const offM = (cl ? cl.activeOffsetMm : 0) * 0.001;
      rs.curWorkingLengthM = engaged
        ? Math.max(0.05, rs.initRestArcM + offM)
        : rs.cutLengthM;
      rs.smoothTensionN = 0;
      rs.rootForce = [0, 0, 0];
      rs.buckleForce = [0, 0, 0];
    }
    if (this.routedStraps.length > 0) {
      this.syncRoutedStrapPanelVertices();
    }
    if (this.foldedMirrorPairs.length > 0) {
      this.syncDiagonalFoldMirrors();
    }
  }

  private reseedRoutedStrapsFromCurrentPos(): void {
    const tmpR: [number, number, number] = [0, 0, 0];
    const tmpE: [number, number, number] = [0, 0, 0];
    const tmpN: [number, number, number] = [0, 0, 0];
    for (const rs of this.routedStraps) {
      const cl = this.closures[rs.primaryClosureIdx];
      const engaged = cl ? cl.engaged : true;
      const offM = (cl ? cl.activeOffsetMm : 0) * 0.001;
      rs.curWorkingLengthM = engaged
        ? Math.max(0.05, rs.initRestArcM + offM)
        : rs.cutLengthM;
      rs.vel.fill(0);
      rs.rootForce = [0, 0, 0];
      rs.buckleForce = [0, 0, 0];
      // Keep station 0 & N-1 anchored to hydrated `panelB` while preserving intermediate shape
      let rx = 0, ry = 0, rz = 0;
      for (const anc of rs.rootAnchorsB) {
        this.evalBaryPos(anc, tmpR);
        rx += tmpR[0];
        ry += tmpR[1];
        rz += tmpR[2];
      }
      const invR = 1 / Math.max(1, rs.rootAnchorsB.length);
      rs.pos[0] = rx * invR;
      rs.pos[1] = ry * invR;
      rs.pos[2] = rz * invR;
      if (engaged) {
        this.evalBaryPos(rs.entryAnchorB, tmpE);
        this.evalOutwardRadial(tmpE[0], tmpE[1], tmpE[2], tmpN);
        const last = (rs.stationCount - 1) * 3;
        rs.pos[last] = tmpE[0] + tmpN[0] * 0.0022;
        rs.pos[last + 1] = tmpE[1] + tmpN[1] * 0.0022;
        rs.pos[last + 2] = tmpE[2] + tmpN[2] * 0.0022;
      }
      rs.prevPos.set(rs.pos);
    }
  }

  /**
   * Feeds each EOL Sliding Ribbon's balanced Newton's 3rd Law reaction forces (`rootForce` & `buckleForce`)
   * directly into VBD Step 1 `yTarget` (`y_i += h^2 * F_i / m_i`), identically to gravity!
   * Because the force enters the variational potential energy rather than mutating cloth positions post-solve,
   * Pro mode converges monotonically to `v = 0` with zero oscillation!
   */
  private applyRoutedStrapForcesToYTarget(h: number): void {
    const h2 = h * h;
    const yTarget = this.inertiaTarget;
    for (const rs of this.routedStraps) {
      const cl = this.closures[rs.primaryClosureIdx];
      if (!cl || !cl.engaged) continue;
      const rootCount = Math.max(1, rs.rootAnchorsB.length);
      const hostCount = Math.max(1, rs.buckleAnchorsB.length);
      const rScale = h2 / rootCount;
      const bScale = h2 / hostCount;
      const rfx = rs.rootForce[0], rfy = rs.rootForce[1], rfz = rs.rootForce[2];
      const maxSubDisp = 0.00028; // cap per-substep cinch impulse so ultra-light narrow cords never rocket-launch!
      if (rfx * rfx + rfy * rfy + rfz * rfz > 1e-10) {
        for (const ra of rs.rootAnchorsB) {
          const addR = (vIdx: number, bw: number) => {
            const im = this.invMass[vIdx];
            if (im === 0 || this.pinnedVertices.has(vIdx) || this.routedStrapVertexMask[vIdx] === 1) return;
            const d3 = vIdx * 3;
            const k = im * bw * rScale;
            let dx = rfx * k, dy = rfy * k, dz = rfz * k;
            const d = Math.hypot(dx, dy, dz);
            if (d > maxSubDisp) {
              const s = maxSubDisp / d;
              dx *= s; dy *= s; dz *= s;
            }
            yTarget[d3] += dx;
            yTarget[d3 + 1] += dy;
            yTarget[d3 + 2] += dz;
          };
          addR(ra.v0, ra.w0);
          addR(ra.v1, ra.w1);
          addR(ra.v2, ra.w2);
        }
      }
      const bfx = rs.buckleForce[0], bfy = rs.buckleForce[1], bfz = rs.buckleForce[2];
      if (bfx * bfx + bfy * bfy + bfz * bfz > 1e-10) {
        for (const ba of rs.buckleAnchorsB) {
          const addB = (vIdx: number, bw: number) => {
            const im = this.invMass[vIdx];
            if (im === 0 || this.pinnedVertices.has(vIdx) || this.routedStrapVertexMask[vIdx] === 1) return;
            const d3 = vIdx * 3;
            const k = im * bw * bScale;
            let dx = bfx * k, dy = bfy * k, dz = bfz * k;
            const d = Math.hypot(dx, dy, dz);
            if (d > maxSubDisp) {
              const s = maxSubDisp / d;
              dx *= s; dy *= s; dz *= s;
            }
            yTarget[d3] += dx;
            yTarget[d3 + 1] += dy;
            yTarget[d3 + 2] += dz;
          };
          addB(ba.v0, ba.w0);
          addB(ba.v1, ba.w1);
          addB(ba.v2, ba.w2);
        }
      }
    }
  }

  /**
   * Advances all Closure-Routed EOL Sliding Ribbons by one substep `h`:
   *  - Continuously re-parameterizes Zone 1 rest segment length as the user slides `s*` (Eulerian flow)
   *  - Enforces mannequin SDF clearance AND strict Over-Layer Routing outside `panelB` (including bound lower hem!)
   *  - Computes balanced bi-directional Newton's 3rd Law reaction forces for VBD Step 1
   */
  private solveRoutedStraps(h: number, effGy: number): void {
    const tmpR: [number, number, number] = [0, 0, 0];
    const tmpE: [number, number, number] = [0, 0, 0];
    const tmpN: [number, number, number] = [0, 0, 0];
    const outQ: [number, number, number] = [0, 0, 0];
    const colOut: ColliderQueryResult = { distanceM: 0, nx: 0, ny: 1, nz: 0 };
    const cp = this.routedCpScratch;
    const invH = 1 / h;
    const velCarry = this.mode === 'pro' ? 0.78 : 0.88;
    const rampRate = this.mode === 'pro' ? 2.8 : 0.72;
    const clothPos = this.pos;

    for (const rs of this.routedStraps) {
      const cl = this.closures[rs.primaryClosureIdx];
      if (!cl) continue;
      const engaged = cl.engaged;
      const targetLenM = engaged
        ? Math.max(0.055, rs.initRestArcM + cl.activeOffsetMm * 0.001)
        : rs.cutLengthM;
      const lenDiff = targetLenM - rs.curWorkingLengthM;
      const maxLenStep = rampRate * h;
      if (Math.abs(lenDiff) <= maxLenStep) {
        rs.curWorkingLengthM = targetLenM;
      } else {
        rs.curWorkingLengthM += Math.sign(lenDiff) * maxLenStep;
      }

      const N = rs.stationCount;
      const segLen = rs.curWorkingLengthM / Math.max(1, N - 1);
      const rPos = rs.pos;
      const rPrev = rs.prevPos;
      const rVel = rs.vel;

      // Evaluate live root seam position on `panelB` (flush at Station 0 -> zero step & zero seam gap!)
      let rootX = 0, rootY = 0, rootZ = 0;
      for (const anc of rs.rootAnchorsB) {
        this.evalBaryPos(anc, tmpR);
        rootX += tmpR[0];
        rootY += tmpR[1];
        rootZ += tmpR[2];
      }
      const invR = 1 / Math.max(1, rs.rootAnchorsB.length);
      rootX *= invR;
      rootY *= invR;
      rootZ *= invR;

      // Evaluate live buckle rear-entry target on `panelB` (matches over-layer clearance for G1-smooth buckle entry!)
      this.evalBaryPos(rs.entryAnchorB, tmpE);
      this.evalOutwardRadial(tmpE[0], tmpE[1], tmpE[2], tmpN);
      const targetEX = tmpE[0] + tmpN[0] * 0.0030;
      const targetEY = tmpE[1] + tmpN[1] * 0.0030;
      const targetEZ = tmpE[2] + tmpN[2] * 0.0030;

      // 1. Inertial prediction
      rPrev.set(rPos);
      rPos[0] = rootX;
      rPos[1] = rootY;
      rPos[2] = rootZ;
      for (let i = 1; i < N; i += 1) {
        const i3 = i * 3;
        rPos[i3] += rVel[i3] * velCarry * h;
        rPos[i3 + 1] += rVel[i3 + 1] * velCarry * h + effGy * h * h;
        rPos[i3 + 2] += rVel[i3 + 2] * velCarry * h;
      }

      // 2. Coupled XPBD Eulerian Stretch + Bending + Mannequin SDF + STRICT Over-Layer Host Routing
      const segMass = Math.max(0.0008, 0.28 * rs.widthM * segLen);
      const invM = 1 / segMass;
      // Woven twill axial compliance (EA = 1600 N) -> realistic crisp strap without explosion
      const alphaTilde = segLen / (1600 * h * h);
      const iters = this.mode === 'pro' ? 14 : 10;
      const halfProbeW = rs.widthM * 0.44;
      const aabbPad = halfProbeW + 0.018;

      for (let iter = 0; iter < iters; iter += 1) {
        // Pin Station 0 to root seam on `panelB`
        rPos[0] = rootX;
        rPos[1] = rootY;
        rPos[2] = rootZ;

        // Pin Station N-1 to buckle rear entry on `panelB` when engaged
        if (engaged) {
          const last = (N - 1) * 3;
          rPos[last] = targetEX;
          rPos[last + 1] = targetEY;
          rPos[last + 2] = targetEZ;
        }

        // Alternating forward/backward XPBD Eulerian distance constraints
        const forward = (iter & 1) === 0;
        const iStart = forward ? 0 : N - 2;
        const iEnd = forward ? N - 1 : -1;
        const iStep = forward ? 1 : -1;
        for (let i = iStart; i !== iEnd; i += iStep) {
          const a3 = i * 3;
          const b3 = (i + 1) * 3;
          const wA = i === 0 ? 0 : invM;
          const wB = engaged && i + 1 === N - 1 ? 0 : invM;
          const wSum = wA + wB;
          if (wSum <= 0) continue;
          const dx = rPos[b3] - rPos[a3];
          const dy = rPos[b3 + 1] - rPos[a3 + 1];
          const dz = rPos[b3 + 2] - rPos[a3 + 2];
          const dist = Math.hypot(dx, dy, dz);
          if (dist < 1e-8) continue;
          const C = dist - segLen;
          const dLambda = -C / (wSum + alphaTilde);
          const scale = dLambda / dist;
          if (wA > 0) {
            rPos[a3] -= dx * scale * wA;
            rPos[a3 + 1] -= dy * scale * wA;
            rPos[a3 + 2] -= dz * scale * wA;
          }
          if (wB > 0) {
            rPos[b3] += dx * scale * wB;
            rPos[b3 + 1] += dy * scale * wB;
            rPos[b3 + 2] += dz * scale * wB;
          }
        }

        // Gentle woven-twill bending smoothness across internal stations
        for (let i = 1; i < N - 1; i += 1) {
          const p3 = (i - 1) * 3;
          const c3 = i * 3;
          const n3 = (i + 1) * 3;
          const mx = 0.5 * (rPos[p3] + rPos[n3]);
          const my = 0.5 * (rPos[p3 + 1] + rPos[n3 + 1]);
          const mz = 0.5 * (rPos[p3 + 2] + rPos[n3 + 2]);
          rPos[c3] += (mx - rPos[c3]) * 0.08;
          rPos[c3 + 1] += (my - rPos[c3 + 1]) * 0.08;
          rPos[c3 + 2] += (mz - rPos[c3 + 2]) * 0.08;
        }

        // Analytical mannequin / ground SDF clearance (probed at center + ±halfProbeW so 46mm edges never clip body!)
        const bodyMargin = rs.halfThicknessM + 0.0024;
        for (let i = 1; i < N; i += 1) {
          const i3 = i * 3;
          const p3 = Math.max(0, i - 1) * 3;
          const n3 = Math.min(N - 1, i + 1) * 3;
          let tx3 = rPos[n3] - rPos[p3];
          let ty3 = rPos[n3 + 1] - rPos[p3 + 1];
          let tz3 = rPos[n3 + 2] - rPos[p3 + 2];
          const tl = Math.hypot(tx3, ty3, tz3) || 1;
          tx3 /= tl;
          ty3 /= tl;
          tz3 /= tl;
          this.evalOutwardRadial(rPos[i3], rPos[i3 + 1], rPos[i3 + 2], tmpN);
          let zx = ty3 * tmpN[2] - tz3 * tmpN[1];
          let zy = tz3 * tmpN[0] - tx3 * tmpN[2];
          let zz = tx3 * tmpN[1] - ty3 * tmpN[0];
          const zl = Math.hypot(zx, zy, zz);
          if (zl > 1e-6) {
            zx /= zl;
            zy /= zl;
            zz /= zl;
          } else {
            zx = 0;
            zy = 0;
            zz = 1;
          }
          for (let ci = 0; ci < this.colliders.length; ci += 1) {
            let maxPush = 0;
            let pnx = 0, pny = 0, pnz = 0;
            for (let pSign = -1; pSign <= 1; pSign += 1) {
              const qx = rPos[i3] + zx * (pSign * halfProbeW);
              const qy = rPos[i3 + 1] + zy * (pSign * halfProbeW);
              const qz = rPos[i3 + 2] + zz * (pSign * halfProbeW);
              if (this.colliders[ci].query(qx, qy, qz, colOut)) {
                if (colOut.distanceM < bodyMargin) {
                  const push = bodyMargin - colOut.distanceM;
                  if (push > maxPush) {
                    maxPush = push;
                    pnx = colOut.nx;
                    pny = colOut.ny;
                    pnz = colOut.nz;
                  }
                }
              }
            }
            if (maxPush > 0) {
              rPos[i3] += pnx * maxPush;
              rPos[i3 + 1] += pny * maxPush;
              rPos[i3 + 2] += pnz * maxPush;
              // Real Coulomb friction against mannequin / fur (stops asymmetric badge twist around torso!)
              const dx = rPos[i3] - rPrev[i3];
              const dy = rPos[i3 + 1] - rPrev[i3 + 1];
              const dz = rPos[i3 + 2] - rPrev[i3 + 2];
              const dn = dx * pnx + dy * pny + dz * pnz;
              const fric = 0.65;
              rPos[i3] -= (dx - dn * pnx) * fric;
              rPos[i3 + 1] -= (dy - dn * pny) * fric;
              rPos[i3 + 2] -= (dz - dn * pnz) * fric;
            }
          }
          if ((this.enableGroundPlane || this.bodyIsCanine) && rPos[i3 + 1] < this.groundY + bodyMargin) {
            rPos[i3 + 1] = this.groundY + bodyMargin;
          }
        }

        // STRICT OVER-LAYER ROUTING OUTSIDE HOST `panelB` (INCLUDING BOUND LOWER HEM EDGE!)
        // Probe center + ±0.44*width across the 46mm strap so ZERO hem edge can ever slice through the strap!
        if (rs.hostTriEnd > rs.hostTriStart) {
          for (let i = 1; i < N; i += 1) {
            const i3 = i * 3;
            const px = rPos[i3], py = rPos[i3 + 1], pz = rPos[i3 + 2];
            const prev3 = Math.max(0, i - 1) * 3;
            const next3 = Math.min(N - 1, i + 1) * 3;
            let tx3 = rPos[next3] - rPos[prev3];
            let ty3 = rPos[next3 + 1] - rPos[prev3 + 1];
            let tz3 = rPos[next3 + 2] - rPos[prev3 + 2];
            const tl = Math.hypot(tx3, ty3, tz3) || 1;
            tx3 /= tl;
            ty3 /= tl;
            tz3 /= tl;

            this.evalOutwardRadial(px, py, pz, tmpN);
            let zx = ty3 * tmpN[2] - tz3 * tmpN[1];
            let zy = tz3 * tmpN[0] - tx3 * tmpN[2];
            let zz = tx3 * tmpN[1] - ty3 * tmpN[0];
            const zl = Math.hypot(zx, zy, zz);
            if (zl > 1e-6) {
              zx /= zl;
              zy /= zl;
              zz /= zl;
            } else {
              zx = 0;
              zy = 0;
              zz = 1;
            }

            // Ramp required clearance smoothly from root seam (i=0) to full 3.1mm (coat + 0.95mm bias binding + strap!)
            const overClear = 0.0005 + 0.0026 * Math.min(1, i / 4);
            let maxDeficit = 0;
            let pushNx = tmpN[0], pushNy = tmpN[1], pushNz = tmpN[2];

            for (let t = rs.hostTriStart; t < rs.hostTriEnd; t += 1) {
              if (rs.ignoredHostTriMask && rs.ignoredHostTriMask[t - rs.hostTriStart] === 1) {
                continue;
              }
              const tv0 = this.triV0[t];
              const tv1 = this.triV1[t];
              const tv2 = this.triV2[t];
              if (
                this.routedStrapVertexMask[tv0] === 1 ||
                this.routedStrapVertexMask[tv1] === 1 ||
                this.routedStrapVertexMask[tv2] === 1
              ) {
                continue;
              }
              const a3 = tv0 * 3;
              const b3 = tv1 * 3;
              const c3 = tv2 * 3;
              const ax = clothPos[a3], ay = clothPos[a3 + 1], az = clothPos[a3 + 2];
              const bx = clothPos[b3], by = clothPos[b3 + 1], bz = clothPos[b3 + 2];
              const cx = clothPos[c3], cy = clothPos[c3 + 1], cz = clothPos[c3 + 2];
              if (
                px < Math.min(ax, bx, cx) - aabbPad ||
                px > Math.max(ax, bx, cx) + aabbPad ||
                py < Math.min(ay, by, cy) - aabbPad ||
                py > Math.max(ay, by, cy) + aabbPad ||
                pz < Math.min(az, bz, cz) - aabbPad ||
                pz > Math.max(az, bz, cz) + aabbPad
              ) {
                continue;
              }
              for (let pSign = -1; pSign <= 1; pSign += 1) {
                const qpx = px + zx * (pSign * halfProbeW);
                const qpy = py + zy * (pSign * halfProbeW);
                const qpz = pz + zz * (pSign * halfProbeW);
                closestPointOnTriangle3D(qpx, qpy, qpz, ax, ay, az, bx, by, bz, cx, cy, cz, cp);
                if (cp.distSq > 0.018 * 0.018) continue;
                this.evalOutwardRadial(cp.qx, cp.qy, cp.qz, outQ);
                const dx = qpx - cp.qx;
                const dy = qpy - cp.qy;
                const dz = qpz - cp.qz;
                const sep = dx * outQ[0] + dy * outQ[1] + dz * outQ[2];
                const tangSq = Math.max(0, cp.distSq - sep * sep);
                // Active over BOTH interior triangles AND the bound lower hem boundary edge (`tangDist < 10mm`)!
                if (tangSq < 0.010 * 0.010 && sep < overClear) {
                  const deficit = overClear - sep;
                  if (deficit > maxDeficit) {
                    maxDeficit = deficit;
                    pushNx = outQ[0];
                    pushNy = outQ[1];
                    pushNz = outQ[2];
                  }
                }
              }
            }

            if (maxDeficit > 0) {
              rPos[i3] += pushNx * maxDeficit;
              rPos[i3 + 1] += pushNy * maxDeficit;
              rPos[i3 + 2] += pushNz * maxDeficit;
            }
          }
        }
      }

      // 2b. Measure true tensile strain along Zone 1 & update smoothed variational reaction forces for VBD Step 1
      let totalArcLen = 0;
      for (let i = 0; i < N - 1; i += 1) {
        const a3 = i * 3, b3 = (i + 1) * 3;
        totalArcLen += Math.hypot(rPos[b3] - rPos[a3], rPos[b3 + 1] - rPos[a3 + 1], rPos[b3 + 2] - rPos[a3 + 2]);
      }
      const stretchM = Math.max(0, totalArcLen - rs.curWorkingLengthM);
      const strain = stretchM / Math.max(0.05, rs.curWorkingLengthM);
      // Realistic woven-twill progressive elasticity: ~1N slack -> ~7-9N snug -> ~20-26N tight!
      const rawTensionN = engaged
        ? Math.max(0.35, Math.min(cl.holdingForceN, 0.4 + 62 * strain + 95 * strain * strain))
        : 0;

      const forceAlpha = this.mode === 'pro' ? 0.16 : 0.28;
      // Compute conservative unilateral cinch tension between `rootAnchorsB` and `buckleAnchorsB`
      // (zero net force, zero net torque, strictly dissipative with velocity damping!)
      const cdx = targetEX - rootX;
      const cdy = targetEY - rootY;
      const cdz = targetEZ - rootZ;
      const chordDist = Math.hypot(cdx, cdy, cdz) || 1;
      const targetChordM =
        rs.initChordM *
        Math.max(0.76, Math.min(1.15, (rs.baseWorkingLengthM + cl.activeOffsetMm * 0.001) / Math.max(0.05, rs.baseWorkingLengthM)));
      const chordExcess = Math.max(0, chordDist - targetChordM);
      if (engaged && chordExcess > 1e-4) {
        const kCinch = 120; // N/m conservative unilateral cinch across torso/brisket
        const pullF = Math.min(6.0, kCinch * chordExcess);
        const ux = cdx / chordDist, uy = cdy / chordDist, uz = cdz / chordDist;
        // Strip inward radial component at both ends so cinching glides smoothly around curved
        // brisket/ribcage without driving host cloth into the solid mannequin collider!
        let rfx = ux, rfy = uy, rfz = uz;
        this.evalOutwardRadial(rootX, rootY, rootZ, tmpN);
        const rIn = rfx * tmpN[0] + rfy * tmpN[1] + rfz * tmpN[2];
        if (rIn < 0) {
          rfx -= rIn * tmpN[0];
          rfy -= rIn * tmpN[1];
          rfz -= rIn * tmpN[2];
        }
        let bfx = -ux, bfy = -uy, bfz = -uz;
        this.evalOutwardRadial(targetEX, targetEY, targetEZ, tmpN);
        const bIn = bfx * tmpN[0] + bfy * tmpN[1] + bfz * tmpN[2];
        if (bIn < 0) {
          bfx -= bIn * tmpN[0];
          bfy -= bIn * tmpN[1];
          bfz -= bIn * tmpN[2];
        }
        rs.rootForce[0] += (rfx * pullF - rs.rootForce[0]) * forceAlpha;
        rs.rootForce[1] += (rfy * pullF - rs.rootForce[1]) * forceAlpha;
        rs.rootForce[2] += (rfz * pullF - rs.rootForce[2]) * forceAlpha;
        rs.buckleForce[0] += (bfx * pullF - rs.buckleForce[0]) * forceAlpha;
        rs.buckleForce[1] += (bfy * pullF - rs.buckleForce[1]) * forceAlpha;
        rs.buckleForce[2] += (bfz * pullF - rs.buckleForce[2]) * forceAlpha;
      } else {
        rs.rootForce[0] *= 1 - forceAlpha;
        rs.rootForce[1] *= 1 - forceAlpha;
        rs.rootForce[2] *= 1 - forceAlpha;
        rs.buckleForce[0] *= 1 - forceAlpha;
        rs.buckleForce[1] *= 1 - forceAlpha;
        rs.buckleForce[2] *= 1 - forceAlpha;
      }

      // 3. Implicit Euler velocity update + smooth outward normal recomputation
      const maxSpd = 1.8;
      const maxSpdSq = maxSpd * maxSpd;
      for (let i = 0; i < N; i += 1) {
        const i3 = i * 3;
        let vx = (rPos[i3] - rPrev[i3]) * invH;
        let vy = (rPos[i3 + 1] - rPrev[i3 + 1]) * invH;
        let vz = (rPos[i3 + 2] - rPrev[i3 + 2]) * invH;
        const v2 = vx * vx + vy * vy + vz * vz;
        if (v2 > maxSpdSq) {
          const s = maxSpd / Math.sqrt(v2);
          vx *= s;
          vy *= s;
          vz *= s;
        }
        rVel[i3] = vx;
        rVel[i3 + 1] = vy;
        rVel[i3 + 2] = vz;

        // Smooth radial outward normal orthogonalized to strap tangent (never twists or flips!)
        const p3 = Math.max(0, i - 1) * 3;
        const n3 = Math.min(N - 1, i + 1) * 3;
        let tx3 = rPos[n3] - rPos[p3];
        let ty3 = rPos[n3 + 1] - rPos[p3 + 1];
        let tz3 = rPos[n3 + 2] - rPos[p3 + 2];
        const tl = Math.hypot(tx3, ty3, tz3) || 1;
        tx3 /= tl;
        ty3 /= tl;
        tz3 /= tl;
        this.evalOutwardRadial(rPos[i3], rPos[i3 + 1], rPos[i3 + 2], tmpN);
        const dotT = tmpN[0] * tx3 + tmpN[1] * ty3 + tmpN[2] * tz3;
        let nx = tmpN[0] - dotT * tx3;
        let ny = tmpN[1] - dotT * ty3;
        let nz = tmpN[2] - dotT * tz3;
        const nl = Math.hypot(nx, ny, nz) || 1;
        rs.normals[i3] = nx / nl;
        rs.normals[i3 + 1] = ny / nl;
        rs.normals[i3 + 2] = nz / nl;
      }

      // 4. Report real physical strap tension (N) & entry gap (mm) onto primary closure
      const last = (N - 1) * 3;
      const gapMm = Math.hypot(targetEX - rPos[last], targetEY - rPos[last + 1], targetEZ - rPos[last + 2]) * 1000;
      rs.smoothTensionN = rs.smoothTensionN * 0.8 + rawTensionN * 0.2;
      cl.lastTensionN = engaged ? Number(rs.smoothTensionN.toFixed(2)) : 0;
      cl.lastGapMm = Number(gapMm.toFixed(2));
      for (const idx of rs.allClosureIndices) {
        if (idx === rs.primaryClosureIdx) continue;
        this.closures[idx].lastTensionN = 0;
        this.closures[idx].lastGapMm = cl.lastGapMm;
      }
    }
  }

  /**
   * Projects managed dedicated-strap panel vertices smoothly onto the live EOL Ribbon so
   * `PanelMesh3D`, collision audits, seam gap audits, and 2D-3D picking remain 100% consistent!
   */
  private syncRoutedStrapPanelVertices(): void {
    const clothPos = this.pos;
    const tmpR0: [number, number, number] = [0, 0, 0];
    const tmpR1: [number, number, number] = [0, 0, 0];
    for (const rs of this.routedStraps) {
      const N = rs.stationCount;
      const rPos = rs.pos;
      const rNorm = rs.normals;
      const lenM = Math.max(1e-4, rs.curWorkingLengthM);

      // Compute exact live 3D root seam axis across `rootAnchorsB` so Station-0 seam vertices align flush (0.0mm gap!)
      let hasRootAxis = false;
      let rax = 0, ray = 0, raz = 1;
      let rootSpanM = 0.034;
      if (rs.replacesPanelA && rs.rootAnchorsB.length >= 2) {
        this.evalBaryPos(rs.rootAnchorsB[0], tmpR0);
        this.evalBaryPos(rs.rootAnchorsB[rs.rootAnchorsB.length - 1], tmpR1);
        const dx = tmpR1[0] - tmpR0[0];
        const dy = tmpR1[1] - tmpR0[1];
        const dz = tmpR1[2] - tmpR0[2];
        const dl = Math.hypot(dx, dy, dz);
        if (dl > 1e-4) {
          rax = dx / dl;
          ray = dy / dl;
          raz = dz / dl;
          rootSpanM = dl;
          hasRootAxis = true;
        }
      }

      for (const m of rs.panelAVertMapping) {
        const u = Math.max(0, Math.min(1, m.sM / lenM));
        const fIdx = u * (N - 1);
        const i0 = Math.min(N - 2, Math.floor(fIdx));
        const i1 = i0 + 1;
        const frac = fIdx - i0;
        const a3 = i0 * 3, b3 = i1 * 3;
        const cx = rPos[a3] + (rPos[b3] - rPos[a3]) * frac;
        const cy = rPos[a3 + 1] + (rPos[b3 + 1] - rPos[a3 + 1]) * frac;
        const cz = rPos[a3 + 2] + (rPos[b3 + 2] - rPos[a3 + 2]) * frac;
        let nx = rNorm[a3] + (rNorm[b3] - rNorm[a3]) * frac;
        let ny = rNorm[a3 + 1] + (rNorm[b3 + 1] - rNorm[a3 + 1]) * frac;
        let nz = rNorm[a3 + 2] + (rNorm[b3 + 2] - rNorm[a3 + 2]) * frac;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl;
        ny /= nl;
        nz /= nl;

        let tx = rPos[b3] - rPos[a3];
        let ty = rPos[b3 + 1] - rPos[a3 + 1];
        let tz = rPos[b3 + 2] - rPos[a3 + 2];
        const tl = Math.hypot(tx, ty, tz) || 1;
        tx /= tl;
        ty /= tl;
        tz /= tl;

        // Lateral axis zDir = tan x norm (blending smoothly to exact root seam axis at s = 0!)
        let zx = ty * nz - tz * ny;
        let zy = tz * nx - tx * nz;
        let zz = tx * ny - ty * nx;
        const zl = Math.hypot(zx, zy, zz) || 1;
        zx /= zl;
        zy /= zl;
        zz /= zl;

        if (hasRootAxis && m.sM < 0.015) {
          const blend = 1 - m.sM / 0.015;
          const alignSign = zx * rax + zy * ray + zz * raz < 0 ? -1 : 1;
          zx = zx * (1 - blend) + rax * alignSign * blend;
          zy = zy * (1 - blend) + ray * alignSign * blend;
          zz = zz * (1 - blend) + raz * alignSign * blend;
          const bl = Math.hypot(zx, zy, zz) || 1;
          zx /= bl;
          zy /= bl;
          zz /= bl;
        }

        const d3 = m.dof * 3;
        const latSigned = m.latM * rs.latSign;
        if (hasRootAxis && m.sM < 0.001) {
          const alignSign = zx * rax + zy * ray + zz * raz < 0 ? -1 : 1;
          const tRoot = Math.max(0, Math.min(1, 0.5 + (latSigned * alignSign) / Math.max(1e-4, rootSpanM)));
          const rIdxF = tRoot * (rs.rootAnchorsB.length - 1);
          const ri0 = Math.min(rs.rootAnchorsB.length - 2, Math.floor(rIdxF));
          const rFrac = rIdxF - ri0;
          this.evalBaryPos(rs.rootAnchorsB[ri0], tmpR0);
          this.evalBaryPos(rs.rootAnchorsB[ri0 + 1], tmpR1);
          clothPos[d3] = tmpR0[0] + (tmpR1[0] - tmpR0[0]) * rFrac;
          clothPos[d3 + 1] = tmpR0[1] + (tmpR1[1] - tmpR0[1]) * rFrac;
          clothPos[d3 + 2] = tmpR0[2] + (tmpR1[2] - tmpR0[2]) * rFrac;
        } else {
          clothPos[d3] = cx + zx * latSigned;
          clothPos[d3 + 1] = cy + zy * latSigned;
          clothPos[d3 + 2] = cz + zz * latSigned;
        }
      }
    }
  }

  /**
   * Detects diagonal-folded square panels (`x + y = L` mirror-symmetric triangulation with paired same-panel
   * edge seams) and locks the outer ply cleanly `+0.08..1.8mm` outside its exact mirror inner master ply
   * (with 2x physical mass & bending on the master ply) -> guaranteed 0.00% front-vs-back z-fighting!
   */
  private initDiagonalFoldMirrors(): void {
    const ir = this.solverIr;
    for (let pIdx = 0; pIdx < ir.panels.length; pIdx += 1) {
      const p = ir.panels[pIdx];
      const selfSeams = ir.seamZippers.filter((sz) => sz.panelA === p.panelName && sz.panelB === p.panelName);
      if (selfSeams.length < 2 || p.vertexCount < 25) continue;

      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      for (let lv = 0; lv < p.vertexCount; lv += 1) {
        const ov = p.vertexOffset + lv;
        const x = ir.restCoordsMm[ov * 2];
        const y = ir.restCoordsMm[ov * 2 + 1];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      const spanX = maxX - minX;
      const spanY = maxY - minY;
      if (spanX < 40 || Math.abs(spanX - spanY) > 1.0) continue;
      const L = 0.5 * (spanX + spanY);

      const innerMap = new Map<string, number>();
      const quant = (v: number) => Math.round(v * 10);
      for (let lv = 0; lv < p.vertexCount; lv += 1) {
        const ov = p.vertexOffset + lv;
        const lx = ir.restCoordsMm[ov * 2] - minX;
        const ly = ir.restCoordsMm[ov * 2 + 1] - minY;
        if (lx + ly > L + 0.5) {
          innerMap.set(`${quant(lx)},${quant(ly)}`, this.dofOfVertex[ov]);
        }
      }
      if (innerMap.size < 10) continue;

      const candidatePairs: Array<{ slave: number; master: number; liftM: number }> = [];
      let outerCount = 0;
      let weldedEdgeCount = 0;
      for (let lv = 0; lv < p.vertexCount; lv += 1) {
        const ov = p.vertexOffset + lv;
        const lx = ir.restCoordsMm[ov * 2] - minX;
        const ly = ir.restCoordsMm[ov * 2 + 1] - minY;
        if (lx + ly < L - 0.5) {
          outerCount += 1;
          const mX = L - ly;
          const mY = L - lx;
          const masterDof = innerMap.get(`${quant(mX)},${quant(mY)}`);
          const slaveDof = this.dofOfVertex[ov];
          if (masterDof !== undefined) {
            if (masterDof === slaveDof) {
              // Already topologically welded along the stitched perimeter legs (`left <-> top`, `bottom <-> right`)!
              weldedEdgeCount += 1;
            } else {
              const dFold = (L - lx - ly) / Math.SQRT2;
              const sFold = (lx + (L - ly)) / Math.SQRT2;
              const maxDrop = Math.min(sFold, Math.max(0, L * Math.SQRT2 - sFold));
              const taper = maxDrop > 1 ? Math.sin(Math.min(1, dFold / maxDrop) * Math.PI) : 0;
              // Plush 1.8mm -> 3.0mm double-ply separation guarantees 0 depth/shadow z-fighting & crisp drape!
              const liftM = 0.0018 + 0.0012 * taper;
              candidatePairs.push({ slave: slaveDof, master: masterDof, liftM });
            }
          }
        }
      }
      if (outerCount === 0 || candidatePairs.length + weldedEdgeCount < outerCount * 0.9) continue;

      const masterSet = new Set<number>();
      for (const pair of candidatePairs) {
        this.foldedSlaveMask[pair.slave] = 1;
        this.foldedMirrorPairs.push(pair);
        masterSet.add(pair.master);
      }

      for (const mDof of masterSet) {
        this.foldedMasterVerts.push(mDof);
        if (this.invMass[mDof] > 0) {
          this.mass[mDof] *= 2.0;
          this.invMass[mDof] = 1 / this.mass[mDof];
        }
      }
      for (const mt of this.membraneTris) {
        if (
          this.foldedSlaveMask[mt.i0] === 1 ||
          this.foldedSlaveMask[mt.i1] === 1 ||
          this.foldedSlaveMask[mt.i2] === 1
        ) {
          mt.ku = 0;
          mt.kv = 0;
          mt.ks = 0;
        } else if (masterSet.has(mt.i0) || masterSet.has(mt.i1) || masterSet.has(mt.i2)) {
          this.foldedMasterTriList.push({ v0: mt.i0, v1: mt.i1, v2: mt.i2 });
        }
      }
      for (const bh of this.hinges) {
        if (
          this.foldedSlaveMask[bh.v0] === 1 ||
          this.foldedSlaveMask[bh.v1] === 1 ||
          this.foldedSlaveMask[bh.v2] === 1 ||
          this.foldedSlaveMask[bh.v3] === 1
        ) {
          bh.kIso = 0;
        } else if (masterSet.has(bh.v0) || masterSet.has(bh.v1)) {
          // True double-ply folded cloth carries ~7.5x flexural rigidity (near 2^3 = 8x Kirchhoff t^3 scaling),
          // giving double-sided bandanas authentic crisp tailored body instead of floppy single-layer softness!
          bh.kIso *= 7.5;
        }
      }
      const selfSeamNames = new Set(selfSeams.map((s) => s.seamName));
      for (const sp of this.seamPairs) {
        if (selfSeamNames.has(sp.seamName)) {
          sp.routedManaged = true;
        }
      }
    }
    if (this.foldedMirrorPairs.length > 0) {
      this.syncDiagonalFoldMirrors();
    }
  }

  private syncDiagonalFoldMirrors(): void {
    if (this.foldedMirrorPairs.length === 0) return;
    const pos = this.pos;
    const nrm = this.foldedNormScratch;
    const outRef: [number, number, number] = [0, 0, 1];
    for (const v of this.foldedMasterVerts) {
      const v3 = v * 3;
      nrm[v3] = 0;
      nrm[v3 + 1] = 0;
      nrm[v3 + 2] = 0;
    }
    for (const tri of this.foldedMasterTriList) {
      const a3 = tri.v0 * 3, b3 = tri.v1 * 3, c3 = tri.v2 * 3;
      const e1x = pos[b3] - pos[a3], e1y = pos[b3 + 1] - pos[a3 + 1], e1z = pos[b3 + 2] - pos[a3 + 2];
      const e2x = pos[c3] - pos[a3], e2y = pos[c3 + 1] - pos[a3 + 1], e2z = pos[c3 + 2] - pos[a3 + 2];
      let nx = e1y * e2z - e1z * e2y;
      let ny = e1z * e2x - e1x * e2z;
      let nz = e1x * e2y - e1y * e2x;
      const mx = (pos[a3] + pos[b3] + pos[c3]) / 3;
      const my = (pos[a3 + 1] + pos[b3 + 1] + pos[c3 + 1]) / 3;
      const mz = (pos[a3 + 2] + pos[b3 + 2] + pos[c3 + 2]) / 3;
      this.evalOutwardRadial(mx, my, mz, outRef);
      if (nx * outRef[0] + ny * outRef[1] + nz * outRef[2] < 0) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
      nrm[a3] += nx; nrm[a3 + 1] += ny; nrm[a3 + 2] += nz;
      nrm[b3] += nx; nrm[b3 + 1] += ny; nrm[b3 + 2] += nz;
      nrm[c3] += nx; nrm[c3 + 1] += ny; nrm[c3 + 2] += nz;
    }
    for (const pair of this.foldedMirrorPairs) {
      const m3 = pair.master * 3;
      const s3 = pair.slave * 3;
      let nx = nrm[m3], ny = nrm[m3 + 1], nz = nrm[m3 + 2];
      const nl = Math.hypot(nx, ny, nz);
      if (nl > 1e-8) {
        nx /= nl; ny /= nl; nz /= nl;
      } else {
        this.evalOutwardRadial(pos[m3], pos[m3 + 1], pos[m3 + 2], outRef);
        nx = outRef[0]; ny = outRef[1]; nz = outRef[2];
      }
      pos[s3] = pos[m3] + nx * pair.liftM;
      pos[s3 + 1] = pos[m3 + 1] + ny * pair.liftM;
      pos[s3 + 2] = pos[m3 + 2] + nz * pair.liftM;
    }
  }

  /**
   * Initializes first-class `attach_to` surface-mounted patches (`drape` one-sided anti-clip barrier
   * and `bonded` surface-locked appliqués) using exact Stage A host triangle winding orientation.
   */
  private initSurfaceAttachments(): void {
    const ir = this.solverIr;
    const panelByName = new Map(ir.panels.map((p) => [p.panelName, p]));
    const bondedPanelNames = new Set<string>();

    for (const pSpec of ir.panels) {
      const att = pSpec.surfaceAttachment;
      if (!att || att.vertexAnchors.length === 0) continue;
      const hostSpec = panelByName.get(att.hostPanel);
      if (!hostSpec || hostSpec.triangleCount <= 0) continue;

      const isBonded = att.mode === 'bonded';
      if (isBonded) bondedPanelNames.add(pSpec.panelName);
      const minClearM = Math.max(0.0014, att.clearanceM * 0.72);
      const count = Math.min(pSpec.vertexCount, att.vertexAnchors.length);

      for (let lv = 0; lv < count; lv += 1) {
        const anchor = att.vertexAnchors[lv];
        const v = this.dofOfVertex[pSpec.vertexOffset + lv];
        const tIdx = (hostSpec.triangleOffset + anchor.tri) * 3;
        if (tIdx + 2 >= ir.triangles.length) continue;
        const h0 = this.dofOfVertex[ir.triangles[tIdx]];
        const h1 = this.dofOfVertex[ir.triangles[tIdx + 1]];
        const h2 = this.dofOfVertex[ir.triangles[tIdx + 2]];
        const [w0, w1, w2] = anchor.bary;

        const v3 = v * 3, a3 = h0 * 3, b3 = h1 * 3, c3 = h2 * 3;
        const hx = w0 * this.pos[a3] + w1 * this.pos[b3] + w2 * this.pos[c3];
        const hy = w0 * this.pos[a3 + 1] + w1 * this.pos[b3 + 1] + w2 * this.pos[c3 + 1];
        const hz = w0 * this.pos[a3 + 2] + w1 * this.pos[b3 + 2] + w2 * this.pos[c3 + 2];
        const e1x = this.pos[b3] - this.pos[a3];
        const e1y = this.pos[b3 + 1] - this.pos[a3 + 1];
        const e1z = this.pos[b3 + 2] - this.pos[a3 + 2];
        const e2x = this.pos[c3] - this.pos[a3];
        const e2y = this.pos[c3 + 1] - this.pos[a3 + 1];
        const e2z = this.pos[c3 + 2] - this.pos[a3 + 2];
        const nx = e1y * e2z - e1z * e2y;
        const ny = e1z * e2x - e1x * e2z;
        const nz = e1x * e2y - e1y * e2x;
        const dot0 = nx * (this.pos[v3] - hx) + ny * (this.pos[v3 + 1] - hy) + nz * (this.pos[v3 + 2] - hz);
        const normalSign: 1 | -1 = dot0 >= 0 ? 1 : -1;

        if (isBonded) {
          this.bondedAttachedMask[v] = 1;
        }
        this.surfaceAttachedVertices.push({
          v,
          h0,
          h1,
          h2,
          w0,
          w1,
          w2,
          normalSign,
          clearanceM: att.clearanceM,
          minClearM,
          bonded: isBonded,
        });
      }
    }

    if (bondedPanelNames.size > 0) {
      for (const mt of this.membraneTris) {
        if (
          this.bondedAttachedMask[mt.i0] === 1 ||
          this.bondedAttachedMask[mt.i1] === 1 ||
          this.bondedAttachedMask[mt.i2] === 1
        ) {
          mt.ku = 0;
          mt.kv = 0;
          mt.ks = 0;
        }
      }
      for (const bh of this.hinges) {
        if (
          this.bondedAttachedMask[bh.v0] === 1 ||
          this.bondedAttachedMask[bh.v1] === 1 ||
          this.bondedAttachedMask[bh.v2] === 1 ||
          this.bondedAttachedMask[bh.v3] === 1
        ) {
          bh.kIso = 0;
        }
      }
      for (const sp of this.seamPairs) {
        if (
          this.bondedAttachedMask[sp.a0] === 1 ||
          this.bondedAttachedMask[sp.b0] === 1
        ) {
          sp.routedManaged = true;
        }
      }
    }
  }

  /**
   * Enforces first-class `attach_to` anti-clipping invariants each substep:
   * - `bonded` mode: locks every patch vertex cleanly onto its live host surface (`+clearanceM * nHost`).
   * - `drape` mode: allows open pocket mouths & bodies to flex freely outward while strictly preventing
   *   any vertex from ever dipping closer than `minClearM` or passing behind its host panel!
   */
  private enforceSurfaceAttachedPatches(): void {
    const pos = this.pos;
    for (let k = 0; k < this.surfaceAttachedVertices.length; k += 1) {
      const entry = this.surfaceAttachedVertices[k];
      const v3 = entry.v * 3;
      const a3 = entry.h0 * 3;
      const b3 = entry.h1 * 3;
      const c3 = entry.h2 * 3;

      const hx = entry.w0 * pos[a3] + entry.w1 * pos[b3] + entry.w2 * pos[c3];
      const hy = entry.w0 * pos[a3 + 1] + entry.w1 * pos[b3 + 1] + entry.w2 * pos[c3 + 1];
      const hz = entry.w0 * pos[a3 + 2] + entry.w1 * pos[b3 + 2] + entry.w2 * pos[c3 + 2];

      const e1x = pos[b3] - pos[a3];
      const e1y = pos[b3 + 1] - pos[a3 + 1];
      const e1z = pos[b3 + 2] - pos[a3 + 2];
      const e2x = pos[c3] - pos[a3];
      const e2y = pos[c3 + 1] - pos[a3 + 1];
      const e2z = pos[c3 + 2] - pos[a3 + 2];
      let nx = e1y * e2z - e1z * e2y;
      let ny = e1z * e2x - e1x * e2z;
      let nz = e1x * e2y - e1y * e2x;
      const nLen = Math.hypot(nx, ny, nz);
      if (nLen < 1e-10) continue;
      const invLen = entry.normalSign / nLen;
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      if (entry.bonded) {
        pos[v3] = hx + nx * entry.clearanceM;
        pos[v3 + 1] = hy + ny * entry.clearanceM;
        pos[v3 + 2] = hz + nz * entry.clearanceM;
      } else {
        const signedH =
          (pos[v3] - hx) * nx +
          (pos[v3 + 1] - hy) * ny +
          (pos[v3 + 2] - hz) * nz;
        if (signedH < entry.minClearM) {
          const push = entry.minClearM - signedH;
          pos[v3] += nx * push;
          pos[v3 + 1] += ny * push;
          pos[v3 + 2] += nz * push;
        }
      }
    }
  }
}
