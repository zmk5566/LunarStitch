import {
  boundsOfPointSets,
  type ExternalArrangementSpec,
  type LunarIr,
  type PanelMesh3D,
  type SimMesh2D,
} from '@lunarstitch/core';
import { enforceMannequinClearance } from './collision.ts';
import type { CompiledMannequin } from './parametric.ts';

function computeNormals(positions: number[], indices: number[]): number[] {
  const normals = new Array<number>(positions.length).fill(0);
  for (let i = 0; i < indices.length; i += 3) {
    const i0 = indices[i] * 3;
    const i1 = indices[i + 1] * 3;
    const i2 = indices[i + 2] * 3;
    const ax = positions[i1] - positions[i0];
    const ay = positions[i1 + 1] - positions[i0 + 1];
    const az = positions[i1 + 2] - positions[i0 + 2];
    const bx = positions[i2] - positions[i0];
    const by = positions[i2 + 1] - positions[i0 + 1];
    const bz = positions[i2 + 2] - positions[i0 + 2];
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    normals[i0] += nx;
    normals[i0 + 1] += ny;
    normals[i0 + 2] += nz;
    normals[i1] += nx;
    normals[i1 + 1] += ny;
    normals[i1 + 2] += nz;
    normals[i2] += nx;
    normals[i2 + 1] += ny;
    normals[i2 + 2] += nz;
  }
  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= len;
    normals[i + 1] /= len;
    normals[i + 2] /= len;
  }
  return normals;
}

function liftSimMeshWithMapper(
  ir: LunarIr,
  panelName: string,
  sim: SimMesh2D,
  mapper: (lxMm: number, lyMm: number) => [number, number, number],
): PanelMesh3D {
  const panel = ir.panels[panelName];
  const mat = ir.materials[panel.material];
  const grainAngleRad = mat?.fabrication.grainAngleRad ?? 0;
  const scaleMm = mat?.appearance.surface?.textureScaleMm ?? 320;
  const cG = Math.cos(-grainAngleRad);
  const sG = Math.sin(-grainAngleRad);
  const vCount = sim.panelCoordsMm.length / 2;
  const positions = new Array<number>(vCount * 3);
  const uvs = new Array<number>(vCount * 2);
  let sx = 0, sy = 0, sz = 0;
  for (let i = 0; i < vCount; i += 1) {
    const lx = sim.panelCoordsMm[i * 2];
    const ly = sim.panelCoordsMm[i * 2 + 1];
    const [wx, wy, wz] = mapper(lx, ly);
    positions[i * 3] = wx;
    positions[i * 3 + 1] = wy;
    positions[i * 3 + 2] = wz;
    sx += wx;
    sy += wy;
    sz += wz;
    const rx = lx * cG - ly * sG;
    const ry = lx * sG + ly * cG;
    uvs[i * 2] = rx / Math.max(1, scaleMm);
    uvs[i * 2 + 1] = ry / Math.max(1, scaleMm);
  }
  const indices = [...sim.indices];
  return {
    panelName: panel.name,
    partName: panel.part,
    materialName: panel.material,
    positions,
    uvs,
    panelCoordsMm: [...sim.panelCoordsMm],
    indices,
    center: {
      x: sx / Math.max(1, vCount),
      y: sy / Math.max(1, vCount),
      z: sz / Math.max(1, vCount),
    },
    mesherId: sim.mesherId,
    dartSlits: sim.dartSlits,
  };
}

/**
 * Custom pluggable `ArrangementStrategy` (`capelet-shoulder-drape@1`):
 * maps a couture 2-panel half-annulus circular capelet (`capelet_front`, `capelet_back`)
 * from polar 2D pattern coordinates `(r, phi)` isometrically onto a smooth arched
 * neck-to-shoulder dome and softly fluted vertical cape drape around the mannequin.
 */
export function buildCapeletShoulderDrapeMeshes(
  ir: LunarIr,
  mannequins: Record<string, CompiledMannequin>,
  simMeshes: Record<string, SimMesh2D> | null,
): PanelMesh3D[] | null {
  const mannequin = Object.values(mannequins)[0];
  if (!mannequin || !simMeshes) return null;
  const panels = Object.values(ir.panels);
  if (panels.length === 0) return null;

  const slices = mannequin.colliderProxy.slices;
  const neckY = mannequin.landmarks.cf_neck?.position.y ?? 1.487;
  const shoulderY = mannequin.landmarks.shoulder_l?.position.y ?? 1.435;
  const bustY = mannequin.landmarks.cf_bust?.position.y ?? 1.237;
  const sliceNear = (targetY: number) =>
    slices.reduce((best, s) =>
      Math.abs(s.y - targetY) < Math.abs(best.y - targetY) ? s : best,
    slices[0]);

  const neckSlice = sliceNear(neckY);
  const shoulderSlice = sliceNear(shoulderY);
  const bustSlice = sliceNear(bustY);
  const zCenter = shoulderSlice.zOffset;

  // Neck ring sits cleanly right at the base of the mannequin neck with +16mm collar clearance
  const rNeckX = Math.max(0.070, neckSlice.rx + 0.016);
  const rNeckZ = Math.max(0.068, Math.max(neckSlice.rzFront, neckSlice.rzBack) + 0.016);

  // Shoulder cap profile clears the rounded acromion & upper bust cleanly
  const rCapX = Math.max(0.222, shoulderSlice.rx + 0.028);
  const rCapZFront = Math.max(0.155, Math.max(shoulderSlice.rzFront, bustSlice.rzFront) + 0.032);
  const rCapZBack = Math.max(0.148, Math.max(shoulderSlice.rzBack, bustSlice.rzBack) + 0.028);

  return panels.map((panel) => {
    const sim = simMeshes[panel.name];
    if (!sim) {
      throw new Error(`capelet-shoulder-drape@1 requires CDT SimMesh2D for panel '${panel.name}'`);
    }
    const simContour = panel.sewOutline ?? panel.outline;
    const b = boundsOfPointSets([simContour]);
    const wMm = Math.max(1, b.maxX - b.minX);
    const hMm = Math.max(1, b.maxY - b.minY);
    const cxMm = (b.minX + b.maxX) * 0.5 - panel.x;
    const cyMm = b.maxY - panel.y;

    // Infer inner neck radius & outer hem radius directly from the net half-annulus contour
    let rNeckMm = Infinity;
    let rHemMm = 0;
    for (const pt of simContour) {
      const r = Math.hypot(pt.x - panel.x - cxMm, cyMm - (pt.y - panel.y));
      if (r < rNeckMm) rNeckMm = r;
      if (r > rHemMm) rHemMm = r;
    }
    rNeckMm = Math.max(30, Number.isFinite(rNeckMm) ? rNeckMm : hMm * 0.22);
    rHemMm = Math.max(rNeckMm + 40, rHemMm || hMm);
    const spanM = (rHemMm - rNeckMm) * 0.001;

    const isBack =
      panel.layer.includes('back') || panel.name.toLowerCase().includes('back');
    const centerTheta = isBack ? Math.PI : 0;

    // Smooth polar-to-3D isometric drape map:
    //   s in [0, sShoulder] -> glides across clavicle/shoulder slope (neck -> acromion)
    //   s in [sShoulder, spanM] -> smoothly arches over shoulder cap and drapes down in soft couture ripples
    const raw = liftSimMeshWithMapper(ir, panel.name, sim, (lxMm, lyMm) => {
      const dxMm = lxMm - cxMm;
      const dyMm = Math.max(0, cyMm - lyMm);
      const rMm = Math.hypot(dxMm, dyMm);
      const sM = Math.max(0, Math.min(spanM, (rMm - rNeckMm) * 0.001));
      const t = sM / Math.max(1e-4, spanM);

      // Polar angle phi in [0, PI]: 0 = right shoulder (+X), PI/2 = center, PI = left shoulder (-X)
      const phi = Math.atan2(dyMm, dxMm);
      const uAngle = Math.PI * 0.5 - phi; // [-PI/2 .. +PI/2]
      // Front: -PI/2 -> -X, +PI/2 -> +X. Back (+PI): -PI/2 -> +X (meets front.right!), +PI/2 -> -X (meets front.left!)
      const theta = centerTheta + uAngle * 0.992;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);

      // Direction-aware radial shoulder span: wider laterally over shoulders (|sinT|=1), shorter over chest/back (|cosT|=1)
      const targetCapR =
        Math.hypot(rCapX * sinT, (cosT >= 0 ? rCapZFront : rCapZBack) * cosT);
      const startNeckR = Math.hypot(rNeckX * sinT, rNeckZ * cosT);
      const radialSlopeM = Math.max(0.06, targetCapR - startNeckR);
      const shoulderArcM = Math.min(spanM * 0.62, Math.hypot(radialSlopeM, 0.052));
      const rollArcM = 0.045;

      let rho: number;
      let y: number;
      const yNeckStart = neckY + 0.008;
      const yShoulderCap = shoulderY + 0.010;

      if (sM <= shoulderArcM) {
        const u = sM / Math.max(1e-4, shoulderArcM);
        // Smooth concave-to-convex shoulder saddle curve hugging clavicle/trapezius
        rho = startNeckR + radialSlopeM * u;
        y = yNeckStart - (yNeckStart - yShoulderCap) * (u * u * (3 - 2 * u));
      } else if (sM <= shoulderArcM + rollArcM) {
        const u = (sM - shoulderArcM) / rollArcM;
        const ang = u * (Math.PI * 0.44);
        const rRoll = rollArcM / (Math.PI * 0.44);
        rho = targetCapR + rRoll * Math.sin(ang);
        y = yShoulderCap - rRoll * (1 - Math.cos(ang));
      } else {
        const angMax = Math.PI * 0.44;
        const rRoll = rollArcM / angMax;
        const rem = sM - shoulderArcM - rollArcM;
        // Soft natural 16-degree outward flare below the shoulder roll
        const flareRad = 0.28;
        rho = targetCapR + rRoll * Math.sin(angMax) + rem * Math.sin(flareRad);
        y = yShoulderCap - rRoll * (1 - Math.cos(angMax)) - rem * Math.cos(flareRad);
      }

      // Gentle 6-wave couture circular-hem ripple (absorbs extra circular fullness cleanly at Stage A!)
      const rippleEnv = Math.pow(Math.max(0, (t - 0.35) / 0.65), 1.6);
      const rippleM = 0.014 * rippleEnv * Math.cos(6 * theta);
      const finalRho = rho + rippleM;

      const x = sinT * finalRho;
      const z = zCenter + cosT * finalRho;
      return [x, y, z];
    });

    return enforceMannequinClearance(mannequin, raw, 0.012);
  });
}

/**
 * Applies an external `/scene/arrangement.json` transform specification directly
 * onto authoritative 2D CDT rest meshes.
 */
export function applyExternalArrangementSpec(
  ir: LunarIr,
  spec: ExternalArrangementSpec,
  simMeshes: Record<string, SimMesh2D> | null,
): PanelMesh3D[] {
  if (!simMeshes) {
    throw new Error('External arrangement requires an active 2D CDT mesher plugin.');
  }
  const toRad = Math.PI / 180;
  return Object.values(ir.panels).map((panel) => {
    const sim = simMeshes[panel.name];
    if (!sim) {
      throw new Error(`Missing SimMesh2D for panel '${panel.name}'`);
    }
    const xf = spec.panels[panel.name];
    if (xf?.vertexPositionsM && xf.vertexPositionsM.length === (sim.panelCoordsMm.length / 2) * 3) {
      const vCount = sim.panelCoordsMm.length / 2;
      const positions = [...xf.vertexPositionsM];
      let sx = 0, sy = 0, sz = 0;
      for (let i = 0; i < vCount; i += 1) {
        sx += positions[i * 3];
        sy += positions[i * 3 + 1];
        sz += positions[i * 3 + 2];
      }
      const mat = ir.materials[panel.material];
      const scaleMm = mat?.appearance.surface?.textureScaleMm ?? 320;
      const uvs = new Array<number>(vCount * 2);
      for (let i = 0; i < vCount; i += 1) {
        uvs[i * 2] = sim.panelCoordsMm[i * 2] / Math.max(1, scaleMm);
        uvs[i * 2 + 1] = sim.panelCoordsMm[i * 2 + 1] / Math.max(1, scaleMm);
      }
      const indices = [...sim.indices];
      return {
        panelName: panel.name,
        partName: panel.part,
        materialName: panel.material,
        positions,
        uvs,
        panelCoordsMm: [...sim.panelCoordsMm],
        indices,
        center: { x: sx / vCount, y: sy / vCount, z: sz / vCount },
        mesherId: sim.mesherId,
        hinges: sim.hinges,
        dartSlits: sim.dartSlits,
        seamChains: sim.seamChains,
      };
    }

    const posM = xf?.positionM ?? [panel.x * 0.001, 0.02, -panel.y * 0.001];
    const [rxDeg, ryDeg, rzDeg] = xf?.rotationDeg ?? [0, 0, 0];
    const cx = Math.cos(rxDeg * toRad), sx = Math.sin(rxDeg * toRad);
    const cy = Math.cos(ryDeg * toRad), sy = Math.sin(ryDeg * toRad);
    const cz = Math.cos(rzDeg * toRad), sz = Math.sin(rzDeg * toRad);
    const halfW = panel.width * 0.5;
    const halfH = panel.height * 0.5;

    return liftSimMeshWithMapper(ir, panel.name, sim, (lxMm, lyMm) => {
      const x0 = (lxMm - halfW) * 0.001;
      const y0 = (lyMm - halfH) * 0.001;
      const z0 = 0;
      // Rotate X -> Y -> Z
      const y1 = y0 * cx - z0 * sx;
      const z1 = y0 * sx + z0 * cx;
      const x2 = x0 * cy + z1 * sy;
      const z2 = -x0 * sy + z1 * cy;
      const x3 = x2 * cz - y1 * sz;
      const y3 = x2 * sz + y1 * cz;
      return [posM[0] + x3, posM[1] + y3, posM[2] + z2];
    });
  });
}

export function exportArrangementSpecSnapshot(
  strategyId: string,
  arrangementMode: 'mannequin-wrap' | 'seam-graph-fold' | 'flat-sheet',
  panelMeshes: PanelMesh3D[],
): ExternalArrangementSpec {
  const panels: ExternalArrangementSpec['panels'] = {};
  for (const pm of panelMeshes) {
    panels[pm.panelName] = {
      positionM: [
        Number(pm.center.x.toFixed(5)),
        Number(pm.center.y.toFixed(5)),
        Number(pm.center.z.toFixed(5)),
      ],
      rotationDeg: [0, 0, 0],
    };
  }
  return {
    schemaVersion: 'lunarstitch.arrangement/1',
    strategyId,
    arrangementMode,
    panels,
  };
}
