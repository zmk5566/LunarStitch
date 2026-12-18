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
 * arranges a structured 2-panel shoulder capelet (`capelet_front`, `capelet_back`)
 * as a clean collision-free flared conical shroud around the mannequin neck & shoulders.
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
  const neckY = mannequin.landmarks.cf_neck?.position.y ?? 1.44;
  const shoulderY = mannequin.landmarks.shoulder_l?.position.y ?? 1.40;
  const shoulderSlice =
    slices.reduce((best, s) =>
      Math.abs(s.y - shoulderY) < Math.abs(best.y - shoulderY) ? s : best,
    slices[0]);
  const neckSlice =
    slices.reduce((best, s) =>
      Math.abs(s.y - neckY) < Math.abs(best.y - neckY) ? s : best,
    slices[0]);

  const rNeckX = Math.max(0.155, shoulderSlice.rx * 0.80);
  const rNeckZ = Math.max(0.105, Math.max(shoulderSlice.rzFront, shoulderSlice.rzBack) + 0.020);
  const shoulderOutX = Math.max(0.235, shoulderSlice.rx + 0.042);
  const shoulderOutZ = Math.max(0.175, Math.max(shoulderSlice.rzFront, shoulderSlice.rzBack) + 0.045);
  const zCenter = shoulderSlice.zOffset;

  return panels.map((panel) => {
    const sim = simMeshes[panel.name];
    if (!sim) {
      throw new Error(`capelet-shoulder-drape@1 requires CDT SimMesh2D for panel '${panel.name}'`);
    }
    const b = boundsOfPointSets([panel.outline]);
    const wMm = Math.max(1, b.maxX - b.minX);
    const hMm = Math.max(1, b.maxY - b.minY);
    const topWMm = Math.max(1, panel.topWidth ?? wMm);
    const isBack =
      panel.layer.includes('back') || panel.name.toLowerCase().includes('back');
    const centerTheta = isBack ? Math.PI : 0;

    // Map trapezoid/curved capelet panel (top = neck, bottom = flared cape hem) onto
    // an outward-flaring shoulder cone so left/right shoulder seams align cleanly at ±PI/2!
    const raw = liftSimMeshWithMapper(ir, panel.name, sim, (lxMm, lyMm) => {
      const vBotToTop = Math.max(0, Math.min(1, lyMm / hMm));
      const vTopToBot = 1 - vBotToTop; // 0 at neck/top, 1 at hem
      const rowHalfW = Math.max(1, (wMm + (topWMm - wMm) * vBotToTop) * 0.5);
      const uNorm = Math.max(-1, Math.min(1, (lxMm - wMm * 0.5) / rowHalfW)); // exact -1..+1 along sloped edges!
      // Back panel sits at centerTheta = PI, so +uNorm naturally maps back.left (-1) to +PI/2 (+X, meeting front.right!)
      // and back.right (+1) to -PI/2 (-X, meeting front.left!) with ~3 mm Stage-A seam alignment!
      const theta = centerTheta + uNorm * (Math.PI * 0.495);

      const radialDropM = hMm * 0.001;
      const coneSlope = Math.pow(vTopToBot, 0.58);
      const rx = rNeckX + (shoulderOutX + radialDropM * 0.12 - rNeckX) * coneSlope;
      const rz = rNeckZ + (shoulderOutZ + radialDropM * 0.10 - rNeckZ) * coneSlope;
      const y = shoulderY + 0.022 - vTopToBot * (radialDropM * 0.90);
      const x = Math.sin(theta) * rx;
      const z = zCenter + Math.cos(theta) * rz;
      return [x, y, z];
    });

    return enforceMannequinClearance(mannequin, raw, 0.014);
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
