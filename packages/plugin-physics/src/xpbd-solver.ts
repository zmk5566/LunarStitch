import type { CompiledSupportForm, PanelMesh3D, SolverIR } from '@lunarstitch/core';
import type { CompiledMannequin } from '@lunarstitch/plugin-mannequin';
import {
  applyCoulombFriction,
  buildFastMannequinCollider,
  buildFastSupportFormCollider,
  SpatialHashContact,
  type ContactQueryResult,
  type FastCollider,
} from './contact.ts';

export interface SolverStepTelemetry {
  tick: number;
  simTimeSeconds: number;
  stitchProgress: number;
  kineticEnergyJ: number;
  maxVelocityMs: number;
  activeContacts: number;
  stepComputeMs: number;
}

export interface ActiveGrabState {
  vertexIndex: number;
  target: [number, number, number];
  /** Neighbor vertices and weights [vIdx, weight] for smooth soft-radius cloth grabbing. */
  falloff: Array<[number, number]>;
}

interface MembraneTriData {
  i0: number;
  i1: number;
  i2: number;
  /** Entries of inverse rest shape matrix Dm^-1 = [[a, b], [c, d]] in rotated grain frame (1/m). */
  a: number;
  b: number;
  c: number;
  d: number;
  restAreaM2: number;
  /** Material compliance factors: 1 / (E_2D * area) before dividing by dt^2. */
  compU: number;
  compV: number;
  compShear: number;
}

interface HingeData {
  v0: number;
  v1: number;
  v2: number; // opposite in tri A
  v3: number; // opposite in tri B
  restAngle: number;
  /** Compliance factor before dividing by dt^2. */
  compBend: number;
}

interface DartPairData {
  vLeft: number;
  vRight: number;
  initialDistM: number;
  /** Fractional position along dart (0 near apex -> 1 at mouth) for progressive zipping. */
  orderFrac: number;
}

interface SeamPairData {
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
  compliance: number;
}

export interface XpbdSolverOptions {
  substeps?: number;
  gravityY?: number;
  stitchRampSeconds?: number;
  enableSelfContact?: boolean;
}

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * Unified Continuum Thin-Shell Substepped XPBD Solver (Interactive Mode).
 *
 * Domain-neutral & zero hardcoding: solves both soft apparel (with physical dart
 * V-slit zipping & analytical mannequin SDF friction) and stiff vegetable-tanned
 * leather bags (with Kirchhoff-Love t^3 dihedral bending, 3D seam closure, and
 * optional MacBook / STL payload SDF contact) using the exact same equations.
 */
export class UnifiedXpbdThinShellSolver {
  private readonly solverIr: SolverIR;
  private readonly substeps: number;
  private gravityY: number;
  private readonly stitchRampSeconds: number;
  private readonly enableSelfContact: boolean;

  private readonly vertexCount: number;
  private readonly pos: Float64Array;
  private readonly prevPos: Float64Array;
  private readonly vel: Float64Array;
  private readonly invMass: Float64Array;
  private readonly panelIdOfVertex: Int32Array;
  private readonly thicknessOfVertex: Float32Array;
  private readonly frictionOfVertex: Float32Array;
  private readonly dampingOfVertex: Float32Array;
  private readonly isSeamVertex: Uint8Array;
  private readonly seamConnectedPanels = new Set<number>();

  private readonly membraneTris: MembraneTriData[] = [];
  private readonly hinges: HingeData[] = [];
  private readonly dartPairs: DartPairData[] = [];
  private readonly seamPairs: SeamPairData[] = [];

  private readonly colliders: FastCollider[] = [];
  private readonly groundPlaneY: number;
  private readonly spatialHash = new SpatialHashContact(0.016);
  private readonly queryOut: ContactQueryResult = { distanceM: 0, nx: 0, ny: 1, nz: 0 };

  private readonly pinnedVertices = new Map<number, [number, number, number]>();
  private activeGrab: ActiveGrabState | null = null;

  private tick = 0;
  private simTimeSeconds = 0;
  private lastTelemetry: SolverStepTelemetry = {
    tick: 0,
    simTimeSeconds: 0,
    stitchProgress: 0,
    kineticEnergyJ: 0,
    maxVelocityMs: 0,
    activeContacts: 0,
    stepComputeMs: 0,
  };

  constructor(
    solverIr: SolverIR,
    mannequins: CompiledMannequin[],
    supportForms: CompiledSupportForm[],
    options: XpbdSolverOptions = {},
  ) {
    this.solverIr = solverIr;
    this.substeps = options.substeps ?? 16;
    this.gravityY = options.gravityY ?? -9.81;
    this.stitchRampSeconds = options.stitchRampSeconds ?? 0.55;
    this.enableSelfContact = options.enableSelfContact ?? true;
    this.groundPlaneY = solverIr.colliders.groundPlaneY;

    this.vertexCount = solverIr.totalVertices;
    this.pos = new Float64Array(this.vertexCount * 3);
    this.prevPos = new Float64Array(this.vertexCount * 3);
    this.vel = new Float64Array(this.vertexCount * 3);
    this.invMass = new Float64Array(this.vertexCount);
    this.panelIdOfVertex = new Int32Array(this.vertexCount);
    this.thicknessOfVertex = new Float32Array(this.vertexCount);
    this.frictionOfVertex = new Float32Array(this.vertexCount);
    this.dampingOfVertex = new Float32Array(this.vertexCount);
    this.isSeamVertex = new Uint8Array(this.vertexCount);

    for (let i = 0; i < this.pos.length; i += 1) {
      this.pos[i] = solverIr.initialPositionsM[i];
      this.prevPos[i] = solverIr.initialPositionsM[i];
    }

    // Build fast analytical & baked SDF colliders
    for (const m of mannequins) {
      this.colliders.push(buildFastMannequinCollider(m));
    }
    for (const f of supportForms) {
      this.colliders.push(buildFastSupportFormCollider(f));
    }

    this.compileConstraints();
  }

  private compileConstraints(): void {
    const ir = this.solverIr;
    const masses = new Float64Array(this.vertexCount);
    const panelIndexByName = new Map<string, number>();

    ir.panels.forEach((p, pIdx) => {
      panelIndexByName.set(p.panelName, pIdx);
      const mech = p.mechanics;
      const vStart = p.vertexOffset;
      const vEnd = vStart + p.vertexCount;
      for (let v = vStart; v < vEnd; v += 1) {
        this.panelIdOfVertex[v] = pIdx;
        this.thicknessOfVertex[v] = mech.thicknessM;
        this.frictionOfVertex[v] = mech.frictionCoefficient;
        this.dampingOfVertex[v] = mech.damping;
      }

      // Orthotropic 2D membrane stiffness calibrated from thickness, working strain & complianceScale
      const thicknessRatio = Math.max(0.15, mech.thicknessM / 0.0018);
      const baseMembraneE =
        1100 * (0.65 + 3.2 * thicknessRatio) / Math.max(0.25, mech.complianceScale.stretch);
      const strainFactorX = Math.max(0.15, Math.min(2.5, 0.02 / Math.max(0.005, mech.workingStrainX)));
      const strainFactorY = Math.max(0.15, Math.min(2.5, 0.02 / Math.max(0.005, mech.workingStrainY)));
      const Eu = Math.max(120, Math.min(24000, baseMembraneE * strainFactorX));
      const Ev = Math.max(120, Math.min(24000, baseMembraneE * strainFactorY));
      const Gshear = Math.max(
        40,
        Math.min(12000, baseMembraneE / (2.4 * Math.max(0.3, mech.complianceScale.shear))),
      );

      // Kirchhoff-Love plate bending rigidity D ~ t^3 / complianceScale.bend
      // 1.8mm medium veg-tan leather (bend=1) -> D ~ 0.022 N*m (stands upright cleanly!)
      // 0.45mm medium linen (bend=85) -> D ~ 4e-6 N*m (natural soft apparel drape!)
      const bendModulusD = Math.max(
        4e-7,
        Math.min(0.08, (0.022 * Math.pow(mech.thicknessM / 0.0018, 3)) / Math.max(0.15, mech.complianceScale.bend)),
      );

      const cosG = Math.cos(mech.grainAngleRad);
      const sinG = Math.sin(mech.grainAngleRad);
      const rho = Math.max(0.06, mech.arealDensityKgM2);

      // 1. Compile orthotropic membrane triangles & accumulate lumped vertex mass
      const tStart = p.triangleOffset;
      const tEnd = tStart + p.triangleCount;
      const triAreas = new Float64Array(p.triangleCount);

      for (let t = tStart; t < tEnd; t += 1) {
        const i0 = ir.triangles[t * 3];
        const i1 = ir.triangles[t * 3 + 1];
        const i2 = ir.triangles[t * 3 + 2];

        // Rotate rest 2D coords (mm -> m) into material grain frame (u = warp, v = weft)
        const x0 = ir.restCoordsMm[i0 * 2] * 0.001;
        const y0 = ir.restCoordsMm[i0 * 2 + 1] * 0.001;
        const x1 = ir.restCoordsMm[i1 * 2] * 0.001;
        const y1 = ir.restCoordsMm[i1 * 2 + 1] * 0.001;
        const x2 = ir.restCoordsMm[i2 * 2] * 0.001;
        const y2 = ir.restCoordsMm[i2 * 2 + 1] * 0.001;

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

        const mTriThird = (area * rho) / 3;
        masses[i0] += mTriThird;
        masses[i1] += mTriThird;
        masses[i2] += mTriThird;

        const invDet = 1 / det;
        this.membraneTris.push({
          i0,
          i1,
          i2,
          a: dv2 * invDet,
          b: -du2 * invDet,
          c: -dv1 * invDet,
          d: du1 * invDet,
          restAreaM2: area,
          compU: 1 / (Eu * area),
          compV: 1 / (Ev * area),
          compShear: 1 / (Gshear * area),
        });
      }

      // 2. Compile Grinspun Discrete Shells dihedral bending hinges
      // Ensure consistent 2D rest orientation: (v0, v1, v2) strictly CCW and (v1, v0, v3) strictly CCW
      // so both triangle normals (e x q2) and (q3 x e) point identically outward when flat!
      for (const h of p.hinges) {
        const v0 = vStart + h.edge[0];
        const v1 = vStart + h.edge[1];
        let v2 = vStart + h.opposite[0];
        let v3 = vStart + h.opposite[1];

        const ex2d = ir.restCoordsMm[v1 * 2] - ir.restCoordsMm[v0 * 2];
        const ey2d = ir.restCoordsMm[v1 * 2 + 1] - ir.restCoordsMm[v0 * 2 + 1];
        const q2x2d = ir.restCoordsMm[v2 * 2] - ir.restCoordsMm[v0 * 2];
        const q2y2d = ir.restCoordsMm[v2 * 2 + 1] - ir.restCoordsMm[v0 * 2 + 1];
        if (ex2d * q2y2d - ey2d * q2x2d < 0) {
          const tmp = v2;
          v2 = v3;
          v3 = tmp;
        }

        const areaSum =
          (triAreas[h.triangles[0]] ?? 2e-4) + (triAreas[h.triangles[1]] ?? 2e-4);
        const edgeM = Math.max(0.002, h.edgeLengthMm * 0.001);
        // Discrete Shells compliance: alpha = (A1 + A2) / (3 * L^2 * D)
        const compBend = areaSum / Math.max(1e-12, 3 * edgeM * edgeM * bendModulusD);
        this.hinges.push({
          v0,
          v1,
          v2,
          v3,
          restAngle: h.restAngleRad,
          compBend,
        });
      }

      // 3. Compile Dart V-Slit Zippers (apex -> mouth matched leg vertex pairs)
      for (const slit of p.dartSlits) {
        const count = Math.min(slit.leftLegVertices.length, slit.rightLegVertices.length);
        for (let k = 0; k < count; k += 1) {
          const vL = vStart + slit.leftLegVertices[k];
          const vR = vStart + slit.rightLegVertices[k];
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
          });
        }
      }
    });

    // Finalize inverse masses
    for (let i = 0; i < this.vertexCount; i += 1) {
      this.invMass[i] = masses[i] > 1e-10 ? 1 / masses[i] : 0;
    }

    // 4. Compile Arc-Length Barycentric Seam Zippers across panel pairs
    const panelByName = new Map(ir.panels.map((p) => [p.panelName, p]));
    for (const sz of ir.seamZippers) {
      const pA = panelByName.get(sz.panelA);
      const pB = panelByName.get(sz.panelB);
      if (!pA || !pB) continue;

      const idxA = panelIndexByName.get(sz.panelA)!;
      const idxB = panelIndexByName.get(sz.panelB)!;
      this.seamConnectedPanels.add(idxA < idxB ? idxA * 1024 + idxB : idxB * 1024 + idxA);

      // Lap seams leave half-combined-thickness separation so overlapping layers don't fight
      const isLap = sz.construction === 'lap';
      const targetGapM = isLap
        ? (pA.mechanics.thicknessM + pB.mechanics.thicknessM) * 0.55
        : 0;
      const seamCompliance = sz.construction === 'free' ? 4e-7 : 1.5e-7;

      for (const pair of sz.pairs) {
        const tA = (pA.triangleOffset + pair.triA) * 3;
        const tB = (pB.triangleOffset + pair.triB) * 3;
        if (tA + 2 >= ir.triangles.length || tB + 2 >= ir.triangles.length) continue;

        const a0 = ir.triangles[tA];
        const a1 = ir.triangles[tA + 1];
        const a2 = ir.triangles[tA + 2];
        const b0 = ir.triangles[tB];
        const b1 = ir.triangles[tB + 1];
        const b2 = ir.triangles[tB + 2];
        this.isSeamVertex[a0] = 1;
        this.isSeamVertex[a1] = 1;
        this.isSeamVertex[a2] = 1;
        this.isSeamVertex[b0] = 1;
        this.isSeamVertex[b1] = 1;
        this.isSeamVertex[b2] = 1;
        const [wa0, wa1, wa2] = pair.baryA;
        const [wb0, wb1, wb2] = pair.baryB;

        const ax = wa0 * this.pos[a0 * 3] + wa1 * this.pos[a1 * 3] + wa2 * this.pos[a2 * 3];
        const ay = wa0 * this.pos[a0 * 3 + 1] + wa1 * this.pos[a1 * 3 + 1] + wa2 * this.pos[a2 * 3 + 1];
        const az = wa0 * this.pos[a0 * 3 + 2] + wa1 * this.pos[a1 * 3 + 2] + wa2 * this.pos[a2 * 3 + 2];
        const bx = wb0 * this.pos[b0 * 3] + wb1 * this.pos[b1 * 3] + wb2 * this.pos[b2 * 3];
        const by = wb0 * this.pos[b0 * 3 + 1] + wb1 * this.pos[b1 * 3 + 1] + wb2 * this.pos[b2 * 3 + 1];
        const bz = wb0 * this.pos[b0 * 3 + 2] + wb1 * this.pos[b1 * 3 + 2] + wb2 * this.pos[b2 * 3 + 2];

        this.seamPairs.push({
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
          initialDistM: Math.hypot(bx - ax, by - ay, bz - az),
          targetGapM,
          compliance: seamCompliance,
        });
      }
    }
  }

  reset(): void {
    for (let i = 0; i < this.pos.length; i += 1) {
      this.pos[i] = this.solverIr.initialPositionsM[i];
      this.prevPos[i] = this.solverIr.initialPositionsM[i];
      this.vel[i] = 0;
    }
    this.activeGrab = null;
    this.tick = 0;
    this.simTimeSeconds = 0;
    this.lastTelemetry = {
      tick: 0,
      simTimeSeconds: 0,
      stitchProgress: 0,
      kineticEnergyJ: 0,
      maxVelocityMs: 0,
      activeContacts: 0,
      stepComputeMs: 0,
    };
  }

  setGravityScale(scale: number): void {
    this.gravityY = -9.81 * scale;
  }

  beginGrab(panelName: string, localVertexIdx: number, target: [number, number, number]): void {
    const p = this.solverIr.panels.find((s) => s.panelName === panelName);
    if (!p || localVertexIdx < 0 || localVertexIdx >= p.vertexCount) return;
    const globalIdx = p.vertexOffset + localVertexIdx;
    const cx = this.solverIr.restCoordsMm[globalIdx * 2];
    const cy = this.solverIr.restCoordsMm[globalIdx * 2 + 1];
    // Soft 55mm grab radius within the same panel so dragging drapes smoothly instead of pinching
    const radiusMm = 55;
    const falloff: Array<[number, number]> = [];
    for (let v = p.vertexOffset; v < p.vertexOffset + p.vertexCount; v += 1) {
      const d = Math.hypot(
        this.solverIr.restCoordsMm[v * 2] - cx,
        this.solverIr.restCoordsMm[v * 2 + 1] - cy,
      );
      if (d <= radiusMm) {
        const w = smoothstep(1 - d / radiusMm);
        if (w > 0.02) falloff.push([v, w]);
      }
    }
    this.activeGrab = { vertexIndex: globalIdx, target, falloff };
  }

  moveGrab(target: [number, number, number]): void {
    if (!this.activeGrab) return;
    this.activeGrab.target = target;
  }

  endGrab(): void {
    this.activeGrab = null;
  }

  setPin(panelName: string, localVertexIdx: number): void {
    const p = this.solverIr.panels.find((s) => s.panelName === panelName);
    if (!p || localVertexIdx < 0 || localVertexIdx >= p.vertexCount) return;
    const g = p.vertexOffset + localVertexIdx;
    this.pinnedVertices.set(g, [this.pos[g * 3], this.pos[g * 3 + 1], this.pos[g * 3 + 2]]);
  }

  clearPins(): void {
    this.pinnedVertices.clear();
  }

  getTelemetry(): SolverStepTelemetry {
    return { ...this.lastTelemetry };
  }

  /**
   * Advances simulation by `dtSeconds` using `substeps` XPBD sub-iterations.
   */
  step(dtSeconds = 1 / 60): SolverStepTelemetry {
    const tStart = performance.now();
    const clampedDt = Math.max(1 / 240, Math.min(1 / 30, dtSeconds));
    const h = clampedDt / this.substeps;
    const invH = 1 / h;
    const invH2 = invH * invH;
    const gY = this.gravityY;

    const pos = this.pos;
    const prevPos = this.prevPos;
    const vel = this.vel;
    const invMass = this.invMass;
    const nVerts = this.vertexCount;

    let lastContacts = 0;

    for (let sub = 0; sub < this.substeps; sub += 1) {
      this.simTimeSeconds += h;
      const stitchProgress = smoothstep(this.simTimeSeconds / Math.max(0.05, this.stitchRampSeconds));
      // Gently ramp gravity during initial stitch closure so floating garments don't drop off before seams close
      const gravRamp = this.colliders.length > 0 ? 0.25 + 0.75 * stitchProgress : 0.4 + 0.6 * stitchProgress;
      const effGy = gY * gravRamp;

      // 1. Predict unconstrained positions
      for (let i = 0; i < nVerts; i += 1) {
        const i3 = i * 3;
        prevPos[i3] = pos[i3];
        prevPos[i3 + 1] = pos[i3 + 1];
        prevPos[i3 + 2] = pos[i3 + 2];
        if (invMass[i] === 0) continue;

        vel[i3 + 1] += effGy * h;
        pos[i3] += vel[i3] * h;
        pos[i3 + 1] += vel[i3 + 1] * h;
        pos[i3 + 2] += vel[i3 + 2] * h;
      }

      // 2. Apply interactive 3D Grab & Pins
      if (this.activeGrab) {
        const [tx, ty, tz] = this.activeGrab.target;
        const c3 = this.activeGrab.vertexIndex * 3;
        const dx = tx - pos[c3];
        const dy = ty - pos[c3 + 1];
        const dz = tz - pos[c3 + 2];
        const dLen = Math.hypot(dx, dy, dz);
        const cap = Math.min(1, 0.025 / Math.max(1e-6, dLen));
        const sx = dx * cap * 0.45;
        const sy = dy * cap * 0.45;
        const sz = dz * cap * 0.45;
        for (const [vIdx, w] of this.activeGrab.falloff) {
          if (invMass[vIdx] === 0) continue;
          const v3 = vIdx * 3;
          pos[v3] += sx * w;
          pos[v3 + 1] += sy * w;
          pos[v3 + 2] += sz * w;
        }
      }
      for (const [vIdx, target] of this.pinnedVertices.entries()) {
        pos[vIdx * 3] = target[0];
        pos[vIdx * 3 + 1] = target[1];
        pos[vIdx * 3 + 2] = target[2];
      }

      // 3. Solve Orthotropic 2D Continuum Membrane Constraints (Warp, Weft, Bias Shear)
      this.solveMembranes(invH2);

      // 4. Solve Grinspun Discrete Shells Dihedral Bending Constraints
      this.solveDihedralBending(invH2);

      // 5. Solve SDF Contacts (Mannequin + Bag Payloads/STL) + Tabletop Ground Plane + Coulomb Friction
      // Friction gently ramps up with stitchProgress so panels glide naturally into place while closing
      lastContacts = this.solveContacts(0.2 + 0.8 * stitchProgress);

      // 6. Solve Progressive Dart V-Slit & Arc-Length Seam Zippers AFTER tangential friction
      // so sewn threads stay tightly closed along curved body surfaces rather than being stalled by static friction
      this.solveDartZippers(stitchProgress, invH2);
      this.solveSeamZippers(stitchProgress, invH2);

      // 7. Solve Inter-Panel Thickness Repulsion (run every 2nd substep for 2x speedup)
      if (this.enableSelfContact && (sub & 1) === 0) {
        this.spatialHash.resolve(
          pos,
          invMass,
          this.panelIdOfVertex,
          this.thicknessOfVertex,
          this.isSeamVertex,
          this.seamConnectedPanels,
          nVerts,
        );
      }

      // 8. Re-project rigid collider contacts after zippers & repulsion so Collision === 0 strictly holds
      if (this.colliders.length > 0) {
        this.enforceStrictColliderClearance();
      }

      // 9. Update velocities with physical air drag & safety speed cap
      const maxSpeed = 3.2;
      const maxSpeedSq = maxSpeed * maxSpeed;
      for (let i = 0; i < nVerts; i += 1) {
        const i3 = i * 3;
        if (invMass[i] === 0) {
          vel[i3] = 0;
          vel[i3 + 1] = 0;
          vel[i3 + 2] = 0;
          continue;
        }
        // Per-substep gentle Rayleigh damping derived from material damping (~0.95..0.99 per frame)
        const subDamp = Math.pow(Math.max(0.75, Math.min(0.995, this.dampingOfVertex[i])), 1 / this.substeps);
        let vx = (pos[i3] - prevPos[i3]) * invH * subDamp;
        let vy = (pos[i3 + 1] - prevPos[i3 + 1]) * invH * subDamp;
        let vz = (pos[i3 + 2] - prevPos[i3 + 2]) * invH * subDamp;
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

    // Compute frame telemetry
    let ke = 0;
    let maxV = 0;
    for (let i = 0; i < nVerts; i += 1) {
      if (invMass[i] === 0) continue;
      const v2 = vel[i * 3] ** 2 + vel[i * 3 + 1] ** 2 + vel[i * 3 + 2] ** 2;
      ke += 0.5 * (1 / invMass[i]) * v2;
      const v = Math.sqrt(v2);
      if (v > maxV) maxV = v;
    }

    this.tick += 1;
    this.lastTelemetry = {
      tick: this.tick,
      simTimeSeconds: Number(this.simTimeSeconds.toFixed(4)),
      stitchProgress: Number(
        smoothstep(this.simTimeSeconds / Math.max(0.05, this.stitchRampSeconds)).toFixed(3),
      ),
      kineticEnergyJ: Number(ke.toExponential(3)),
      maxVelocityMs: Number(maxV.toFixed(4)),
      activeContacts: lastContacts,
      stepComputeMs: Number((performance.now() - tStart).toFixed(2)),
    };
    return this.getTelemetry();
  }

  private solveMembranes(invH2: number): void {
    const pos = this.pos;
    const invMass = this.invMass;
    const tris = this.membraneTris;

    for (let t = 0; t < tris.length; t += 1) {
      const m = tris[t];
      const i0 = m.i0 * 3;
      const i1 = m.i1 * 3;
      const i2 = m.i2 * 3;
      const w0 = invMass[m.i0];
      const w1 = invMass[m.i1];
      const w2 = invMass[m.i2];
      if (w0 + w1 + w2 === 0) continue;

      const x0 = pos[i0];
      const y0 = pos[i0 + 1];
      const z0 = pos[i0 + 2];
      const dx1 = pos[i1] - x0;
      const dy1 = pos[i1 + 1] - y0;
      const dz1 = pos[i1 + 2] - z0;
      const dx2 = pos[i2] - x0;
      const dy2 = pos[i2 + 1] - y0;
      const dz2 = pos[i2 + 2] - z0;

      // Deformation gradient columns w_u (warp) and w_v (weft)
      const wux = dx1 * m.a + dx2 * m.c;
      const wuy = dy1 * m.a + dy2 * m.c;
      const wuz = dz1 * m.a + dz2 * m.c;

      // 1. Warp stretch C_u = ||w_u|| - 1
      const lu = Math.hypot(wux, wuy, wuz);
      if (lu > 1e-8) {
        const Cu = lu - 1;
        const g1s = m.a;
        const g2s = m.c;
        const g0s = -(m.a + m.c);
        const denom = w0 * g0s * g0s + w1 * g1s * g1s + w2 * g2s * g2s + m.compU * invH2;
        if (denom > 1e-12) {
          const lam = -Cu / denom;
          const invLu = lam / lu;
          const nx = wux * invLu;
          const ny = wuy * invLu;
          const nz = wuz * invLu;
          pos[i0] += nx * (w0 * g0s);
          pos[i0 + 1] += ny * (w0 * g0s);
          pos[i0 + 2] += nz * (w0 * g0s);
          pos[i1] += nx * (w1 * g1s);
          pos[i1 + 1] += ny * (w1 * g1s);
          pos[i1 + 2] += nz * (w1 * g1s);
          pos[i2] += nx * (w2 * g2s);
          pos[i2 + 1] += ny * (w2 * g2s);
          pos[i2 + 2] += nz * (w2 * g2s);
        }
      }

      // Recompute deltas after warp update for tight Gauss-Seidel coupling
      const ux0 = pos[i0];
      const uy0 = pos[i0 + 1];
      const uz0 = pos[i0 + 2];
      const udx1 = pos[i1] - ux0;
      const udy1 = pos[i1 + 1] - uy0;
      const udz1 = pos[i1 + 2] - uz0;
      const udx2 = pos[i2] - ux0;
      const udy2 = pos[i2 + 1] - uy0;
      const udz2 = pos[i2 + 2] - uz0;

      const wvx = udx1 * m.b + udx2 * m.d;
      const wvy = udy1 * m.b + udy2 * m.d;
      const wvz = udz1 * m.b + udz2 * m.d;

      // 2. Weft stretch C_v = ||w_v|| - 1
      const lv = Math.hypot(wvx, wvy, wvz);
      if (lv > 1e-8) {
        const Cv = lv - 1;
        const g1s = m.b;
        const g2s = m.d;
        const g0s = -(m.b + m.d);
        const denom = w0 * g0s * g0s + w1 * g1s * g1s + w2 * g2s * g2s + m.compV * invH2;
        if (denom > 1e-12) {
          const lam = -Cv / denom;
          const invLv = lam / lv;
          const nx = wvx * invLv;
          const ny = wvy * invLv;
          const nz = wvz * invLv;
          pos[i0] += nx * (w0 * g0s);
          pos[i0 + 1] += ny * (w0 * g0s);
          pos[i0 + 2] += nz * (w0 * g0s);
          pos[i1] += nx * (w1 * g1s);
          pos[i1 + 1] += ny * (w1 * g1s);
          pos[i1 + 2] += nz * (w1 * g1s);
          pos[i2] += nx * (w2 * g2s);
          pos[i2 + 1] += ny * (w2 * g2s);
          pos[i2 + 2] += nz * (w2 * g2s);
        }
      }

      // 3. In-plane bias shear C_uv = w_u . w_v
      const sx0 = pos[i0];
      const sy0 = pos[i0 + 1];
      const sz0 = pos[i0 + 2];
      const sdx1 = pos[i1] - sx0;
      const sdy1 = pos[i1 + 1] - sy0;
      const sdz1 = pos[i1 + 2] - sz0;
      const sdx2 = pos[i2] - sx0;
      const sdy2 = pos[i2 + 1] - sy0;
      const sdz2 = pos[i2 + 2] - sz0;

      const fux = sdx1 * m.a + sdx2 * m.c;
      const fuy = sdy1 * m.a + sdy2 * m.c;
      const fuz = sdz1 * m.a + sdz2 * m.c;
      const fvx = sdx1 * m.b + sdx2 * m.d;
      const fvy = sdy1 * m.b + sdy2 * m.d;
      const fvz = sdz1 * m.b + sdz2 * m.d;

      const Cuv = fux * fvx + fuy * fvy + fuz * fvz;
      if (Math.abs(Cuv) > 1e-7) {
        const g1x = m.a * fvx + m.b * fux;
        const g1y = m.a * fvy + m.b * fuy;
        const g1z = m.a * fvz + m.b * fuz;
        const g2x = m.c * fvx + m.d * fux;
        const g2y = m.c * fvy + m.d * fuy;
        const g2z = m.c * fvz + m.d * fuz;
        const g0x = -(g1x + g2x);
        const g0y = -(g1y + g2y);
        const g0z = -(g1z + g2z);

        const denom =
          w0 * (g0x * g0x + g0y * g0y + g0z * g0z) +
          w1 * (g1x * g1x + g1y * g1y + g1z * g1z) +
          w2 * (g2x * g2x + g2y * g2y + g2z * g2z) +
          m.compShear * invH2;
        if (denom > 1e-12) {
          const lam = -Cuv / denom;
          pos[i0] += g0x * (w0 * lam);
          pos[i0 + 1] += g0y * (w0 * lam);
          pos[i0 + 2] += g0z * (w0 * lam);
          pos[i1] += g1x * (w1 * lam);
          pos[i1 + 1] += g1y * (w1 * lam);
          pos[i1 + 2] += g1z * (w1 * lam);
          pos[i2] += g2x * (w2 * lam);
          pos[i2 + 1] += g2y * (w2 * lam);
          pos[i2 + 2] += g2z * (w2 * lam);
        }
      }
    }
  }

  private solveDihedralBending(invH2: number): void {
    const pos = this.pos;
    const invMass = this.invMass;
    const hinges = this.hinges;

    for (let k = 0; k < hinges.length; k += 1) {
      const h = hinges[k];
      const i0 = h.v0 * 3;
      const i1 = h.v1 * 3;
      const i2 = h.v2 * 3;
      const i3 = h.v3 * 3;
      const w0 = invMass[h.v0];
      const w1 = invMass[h.v1];
      const w2 = invMass[h.v2];
      const w3 = invMass[h.v3];
      if (w0 + w1 + w2 + w3 === 0) continue;

      const p0x = pos[i0];
      const p0y = pos[i0 + 1];
      const p0z = pos[i0 + 2];

      const ex = pos[i1] - p0x;
      const ey = pos[i1 + 1] - p0y;
      const ez = pos[i1 + 2] - p0z;
      const eLenSq = ex * ex + ey * ey + ez * ez;
      if (eLenSq < 1e-12) continue;
      const eLen = Math.sqrt(eLenSq);

      const q2x = pos[i2] - p0x;
      const q2y = pos[i2 + 1] - p0y;
      const q2z = pos[i2 + 2] - p0z;
      const q3x = pos[i3] - p0x;
      const q3y = pos[i3 + 1] - p0y;
      const q3z = pos[i3 + 2] - p0z;

      // n1 = e x q2, n2 = q3 x e
      const n1x = ey * q2z - ez * q2y;
      const n1y = ez * q2x - ex * q2z;
      const n1z = ex * q2y - ey * q2x;
      const n2x = q3y * ez - q3z * ey;
      const n2y = q3z * ex - q3x * ez;
      const n2z = q3x * ey - q3y * ex;

      const l1 = Math.hypot(n1x, n1y, n1z);
      const l2 = Math.hypot(n2x, n2y, n2z);
      if (l1 < 1e-10 || l2 < 1e-10) continue;

      const invL1 = 1 / l1;
      const invL2 = 1 / l2;
      const u1x = n1x * invL1;
      const u1y = n1y * invL1;
      const u1z = n1z * invL1;
      const u2x = n2x * invL2;
      const u2y = n2y * invL2;
      const u2z = n2z * invL2;

      const cosTheta = Math.max(-1, Math.min(1, u1x * u2x + u1y * u2y + u1z * u2z));
      const cx = u1y * u2z - u1z * u2y;
      const cy = u1z * u2x - u1x * u2z;
      const cz = u1x * u2y - u1y * u2x;
      const sinTheta = (cx * ex + cy * ey + cz * ez) / eLen;
      const theta = Math.atan2(sinTheta, cosTheta);
      const C = theta - h.restAngle;
      if (Math.abs(C) < 1e-6) continue;

      // Exact Bridson / Grinspun dihedral angle gradients (verified zero linear & angular momentum)
      const s2 = -eLen * invL1;
      const s3 = -eLen * invL2;
      const g2x = u1x * s2;
      const g2y = u1y * s2;
      const g2z = u1z * s2;
      const g3x = u2x * s3;
      const g3y = u2y * s3;
      const g3z = u2z * s3;

      const c01 = (q2x * ex + q2y * ey + q2z * ez) / eLenSq;
      const c02 = (q3x * ex + q3y * ey + q3z * ez) / eLenSq;
      const g1x = -c01 * g2x - c02 * g3x;
      const g1y = -c01 * g2y - c02 * g3y;
      const g1z = -c01 * g2z - c02 * g3z;
      const g0x = -(g1x + g2x + g3x);
      const g0y = -(g1y + g2y + g3y);
      const g0z = -(g1z + g2z + g3z);

      const denom =
        w0 * (g0x * g0x + g0y * g0y + g0z * g0z) +
        w1 * (g1x * g1x + g1y * g1y + g1z * g1z) +
        w2 * (g2x * g2x + g2y * g2y + g2z * g2z) +
        w3 * (g3x * g3x + g3y * g3y + g3z * g3z) +
        h.compBend * invH2;
      if (denom < 1e-12) continue;

      let lam = -C / denom;
      // Stability clamp for sharp folded corners so dihedral bending never injects shockwaves
      const maxCornerAngleStep = 0.18;
      const maxLam = maxCornerAngleStep / denom;
      if (lam > maxLam) lam = maxLam;
      else if (lam < -maxLam) lam = -maxLam;
      pos[i0] += g0x * (w0 * lam);
      pos[i0 + 1] += g0y * (w0 * lam);
      pos[i0 + 2] += g0z * (w0 * lam);
      pos[i1] += g1x * (w1 * lam);
      pos[i1 + 1] += g1y * (w1 * lam);
      pos[i1 + 2] += g1z * (w1 * lam);
      pos[i2] += g2x * (w2 * lam);
      pos[i2 + 1] += g2y * (w2 * lam);
      pos[i2 + 2] += g2z * (w2 * lam);
      pos[i3] += g3x * (w3 * lam);
      pos[i3 + 1] += g3y * (w3 * lam);
      pos[i3 + 2] += g3z * (w3 * lam);
    }
  }

  private solveDartZippers(stitchProgress: number, invH2: number): void {
    const pos = this.pos;
    const invMass = this.invMass;
    const pairs = this.dartPairs;
    const alpha = 1.5e-8 * invH2;

    for (let k = 0; k < pairs.length; k += 1) {
      const p = pairs[k];
      const wL = invMass[p.vLeft];
      const wR = invMass[p.vRight];
      const wSum = wL + wR;
      if (wSum === 0) continue;

      // Progressive zip from apex (orderFrac=0) outward to mouth (orderFrac=1)
      const localRamp = smoothstep((stitchProgress - p.orderFrac * 0.25) / 0.75);
      const targetDist = p.initialDistM * (1 - localRamp);

      const l3 = p.vLeft * 3;
      const r3 = p.vRight * 3;
      const dx = pos[r3] - pos[l3];
      const dy = pos[r3 + 1] - pos[l3 + 1];
      const dz = pos[r3 + 2] - pos[l3 + 2];
      const d = Math.hypot(dx, dy, dz);
      if (d <= targetDist + 1e-6 || d < 1e-9) continue;

      const C = d - targetDist;
      let corr = C / (wSum + alpha);
      // Strain-capped step guard to prevent shockwaves
      const maxPull = 0.0045 / Math.max(1e-9, wSum);
      if (corr > maxPull) corr = maxPull;

      const invD = corr / d;
      const sx = dx * invD;
      const sy = dy * invD;
      const sz = dz * invD;
      pos[l3] += sx * wL;
      pos[l3 + 1] += sy * wL;
      pos[l3 + 2] += sz * wL;
      pos[r3] -= sx * wR;
      pos[r3 + 1] -= sy * wR;
      pos[r3 + 2] -= sz * wR;
    }
  }

  private solveSeamZippers(stitchProgress: number, invH2: number): void {
    const pos = this.pos;
    const invMass = this.invMass;
    const pairs = this.seamPairs;

    for (let k = 0; k < pairs.length; k += 1) {
      const s = pairs[k];
      const targetDist = s.targetGapM + (s.initialDistM - s.targetGapM) * (1 - stitchProgress);

      const a0 = s.a0 * 3;
      const a1 = s.a1 * 3;
      const a2 = s.a2 * 3;
      const b0 = s.b0 * 3;
      const b1 = s.b1 * 3;
      const b2 = s.b2 * 3;

      const ax = s.wa0 * pos[a0] + s.wa1 * pos[a1] + s.wa2 * pos[a2];
      const ay = s.wa0 * pos[a0 + 1] + s.wa1 * pos[a1 + 1] + s.wa2 * pos[a2 + 1];
      const az = s.wa0 * pos[a0 + 2] + s.wa1 * pos[a1 + 2] + s.wa2 * pos[a2 + 2];

      const bx = s.wb0 * pos[b0] + s.wb1 * pos[b1] + s.wb2 * pos[b2];
      const by = s.wb0 * pos[b0 + 1] + s.wb1 * pos[b1 + 1] + s.wb2 * pos[b2 + 1];
      const bz = s.wb0 * pos[b0 + 2] + s.wb1 * pos[b1 + 2] + s.wb2 * pos[b2 + 2];

      const dx = bx - ax;
      const dy = by - ay;
      const dz = bz - az;
      const d = Math.hypot(dx, dy, dz);
      if (d <= targetDist + 1e-6 || d < 1e-9) continue;

      const wA0 = invMass[s.a0];
      const wA1 = invMass[s.a1];
      const wA2 = invMass[s.a2];
      const wB0 = invMass[s.b0];
      const wB1 = invMass[s.b1];
      const wB2 = invMass[s.b2];

      const wSum =
        wA0 * s.wa0 * s.wa0 +
        wA1 * s.wa1 * s.wa1 +
        wA2 * s.wa2 * s.wa2 +
        wB0 * s.wb0 * s.wb0 +
        wB1 * s.wb1 * s.wb1 +
        wB2 * s.wb2 * s.wb2;
      if (wSum <= 1e-12) continue;

      const C = d - targetDist;
      let lam = C / (wSum + s.compliance * invH2);
      const maxLam = 0.005 / wSum;
      if (lam > maxLam) lam = maxLam;

      const nx = (dx / d) * lam;
      const ny = (dy / d) * lam;
      const nz = (dz / d) * lam;

      const da0 = wA0 * s.wa0;
      const da1 = wA1 * s.wa1;
      const da2 = wA2 * s.wa2;
      pos[a0] += nx * da0;
      pos[a0 + 1] += ny * da0;
      pos[a0 + 2] += nz * da0;
      pos[a1] += nx * da1;
      pos[a1 + 1] += ny * da1;
      pos[a1 + 2] += nz * da1;
      pos[a2] += nx * da2;
      pos[a2 + 1] += ny * da2;
      pos[a2 + 2] += nz * da2;

      const db0 = wB0 * s.wb0;
      const db1 = wB1 * s.wb1;
      const db2 = wB2 * s.wb2;
      pos[b0] -= nx * db0;
      pos[b0 + 1] -= ny * db0;
      pos[b0 + 2] -= nz * db0;
      pos[b1] -= nx * db1;
      pos[b1 + 1] -= ny * db1;
      pos[b1 + 2] -= nz * db1;
      pos[b2] -= nx * db2;
      pos[b2 + 1] -= ny * db2;
      pos[b2 + 2] -= nz * db2;
    }
  }

  private solveContacts(frictionScale = 1): number {
    const pos = this.pos;
    const prevPos = this.prevPos;
    const invMass = this.invMass;
    const nVerts = this.vertexCount;
    const out = this.queryOut;
    let contacts = 0;

    for (let i = 0; i < nVerts; i += 1) {
      if (invMass[i] === 0) continue;
      const i3 = i * 3;
      const mu = this.frictionOfVertex[i] * frictionScale;
      const halfThick = this.thicknessOfVertex[i] * 0.5;
      // Tight physical clearance (+1.8mm) preserves true tailoring ease (only +11mm girth) while keeping Collision: 0
      const margin = halfThick + 0.0018;

      // 1. Rigid colliders (Mannequin + Bag Payloads/STL)
      for (let c = 0; c < this.colliders.length; c += 1) {
        if (!this.colliders[c].query(pos[i3], pos[i3 + 1], pos[i3 + 2], out)) continue;
        if (out.distanceM < margin) {
          const push = margin - out.distanceM;
          pos[i3] += out.nx * push;
          pos[i3 + 1] += out.ny * push;
          pos[i3 + 2] += out.nz * push;
          applyCoulombFriction(pos, prevPos, i, out.nx, out.ny, out.nz, push, mu);
          contacts += 1;
        }
      }

      // 2. Tabletop ground plane (y >= groundPlaneY + halfThick)
      const floorY = this.groundPlaneY + halfThick;
      if (pos[i3 + 1] < floorY) {
        const push = floorY - pos[i3 + 1];
        pos[i3 + 1] = floorY;
        applyCoulombFriction(pos, prevPos, i, 0, 1, 0, push, Math.max(0.65, mu));
        contacts += 1;
      }
    }
    return contacts;
  }

  private enforceStrictColliderClearance(): void {
    const pos = this.pos;
    const invMass = this.invMass;
    const out = this.queryOut;
    for (let i = 0; i < this.vertexCount; i += 1) {
      if (invMass[i] === 0) continue;
      const i3 = i * 3;
      const margin = this.thicknessOfVertex[i] * 0.5 + 0.0018;
      for (let c = 0; c < this.colliders.length; c += 1) {
        if (!this.colliders[c].query(pos[i3], pos[i3 + 1], pos[i3 + 2], out)) continue;
        if (out.distanceM < margin) {
          const push = margin - out.distanceM;
          pos[i3] += out.nx * push;
          pos[i3 + 1] += out.ny * push;
          pos[i3 + 2] += out.nz * push;
        }
      }
    }
  }

  /**
   * Projects live simulated positions back into `PanelMesh3D[]` format while
   * keeping authoritative `panelCoordsMm`, `indices`, `uvs`, and `dartSlits` intact.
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
      const baseOff = spec.vertexOffset * 3;
      for (let i = 0; i < spec.vertexCount; i += 1) {
        const x = this.pos[baseOff + i * 3];
        const y = this.pos[baseOff + i * 3 + 1];
        const z = this.pos[baseOff + i * 3 + 2];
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
   * Evaluates live 3D seam residual gaps directly on the current simulated vertex positions.
   */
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
      let sum = 0;
      let max = 0;
      let cnt = 0;
      for (const pair of sz.pairs) {
        const tA = (pA.triangleOffset + pair.triA) * 3;
        const tB = (pB.triangleOffset + pair.triB) * 3;
        const a0 = ir.triangles[tA] * 3;
        const a1 = ir.triangles[tA + 1] * 3;
        const a2 = ir.triangles[tA + 2] * 3;
        const b0 = ir.triangles[tB] * 3;
        const b1 = ir.triangles[tB + 1] * 3;
        const b2 = ir.triangles[tB + 2] * 3;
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

  /**
   * Evaluates live 3D dart slit gap across all cut-open darts (should converge to ~0 mm!).
   */
  evaluateCurrentDartGaps(): { dartCount: number; meanGapMm: number; maxGapMm: number } {
    if (this.dartPairs.length === 0) return { dartCount: 0, meanGapMm: 0, maxGapMm: 0 };
    let sum = 0;
    let max = 0;
    for (const p of this.dartPairs) {
      const l3 = p.vLeft * 3;
      const r3 = p.vRight * 3;
      const dMm =
        Math.hypot(
          this.pos[r3] - this.pos[l3],
          this.pos[r3 + 1] - this.pos[l3 + 1],
          this.pos[r3 + 2] - this.pos[l3 + 2],
        ) * 1000;
      sum += dMm;
      if (dMm > max) max = dMm;
    }
    return {
      dartCount: this.solverIr.totalDartSlits,
      meanGapMm: Number((sum / this.dartPairs.length).toFixed(2)),
      maxGapMm: Number(max.toFixed(2)),
    };
  }
}
