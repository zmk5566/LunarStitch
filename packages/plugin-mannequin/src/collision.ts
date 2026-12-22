import { pointInPolygonOrBoundary, type PanelMesh3D, type Point2D, type Point3D } from '@lunarstitch/core';
import {
  evaluateTaperedCapsuleDistance,
  sampleMannequinRingPoint,
  type CompiledMannequin,
  type MannequinColliderSlice,
} from './parametric.ts';
import { evaluateMannequinSdf } from './sdf.ts';

export interface PanelCollisionReport {
  panelName: string;
  vertexCount: number;
  triangleCount: number;
  penetratingVertexCount: number;
  intersectingTriangleCount: number;
  minClearanceMm: number;
  maxClearanceMm: number;
  meanClearanceMm: number;
  worstVertices: Array<{
    index: number;
    position: Point3D;
    clearanceMm: number;
    region: string;
  }>;
}

export interface SceneCollisionAudit {
  mannequinName: string;
  totalPenetratingVertices: number;
  totalIntersectingTriangles: number;
  minClearanceMm: number;
  collisionFree: boolean;
  panels: PanelCollisionReport[];
}

function interpolateColliderSlice(slices: MannequinColliderSlice[], y: number): MannequinColliderSlice {
  if (y <= slices[0].y) return slices[0];
  const last = slices[slices.length - 1];
  if (y >= last.y) return last;
  for (let i = 0; i < slices.length - 1; i += 1) {
    const a = slices[i];
    const b = slices[i + 1];
    if (y >= a.y && y <= b.y) {
      const t = (y - a.y) / Math.max(1e-6, b.y - a.y);
      return {
        y,
        rx: a.rx + (b.rx - a.rx) * t,
        rzFront: a.rzFront + (b.rzFront - a.rzFront) * t,
        rzBack: a.rzBack + (b.rzBack - a.rzBack) * t,
        zOffset: a.zOffset + (b.zOffset - a.zOffset) * t,
        bustMound: a.bustMound + (b.bustMound - a.bustMound) * t,
        bustSpacing: a.bustSpacing + (b.bustSpacing - a.bustSpacing) * t,
        superExp: a.superExp + (b.superExp - a.superExp) * t,
      };
    }
  }
  return last;
}

/**
 * Computes exact signed radial/normal clearance (in meters) from a 3D point to
 * the mannequin solid volume. Negative = inside (penetrating) the mannequin.
 */
export function signedClearanceToMannequinM(mannequin: CompiledMannequin, pt: Point3D): number {
  if (mannequin.species === 'canine') {
    return evaluateMannequinSdf(mannequin, pt.x, pt.y, pt.z).distanceM;
  }
  const { slices, arms, legs } = mannequin.colliderProxy;
  const minY = slices[0].y;
  const maxY = slices[slices.length - 1].y;

  let torsoDist: number;
  // Outside vertical span of the mannequin torso
  if (pt.y < minY) {
    const slice = slices[0];
    const theta = Math.atan2(pt.x, pt.z - slice.zOffset);
    const surf = sampleMannequinRingPoint(slice, theta);
    const radialDist = Math.hypot(pt.x, pt.z - slice.zOffset) - Math.hypot(surf.x, surf.z - slice.zOffset);
    torsoDist = Math.hypot(Math.max(0, radialDist), minY - pt.y);
  } else if (pt.y > maxY) {
    const slice = slices[slices.length - 1];
    const theta = Math.atan2(pt.x, pt.z - slice.zOffset);
    const surf = sampleMannequinRingPoint(slice, theta);
    const radialDist = Math.hypot(pt.x, pt.z - slice.zOffset) - Math.hypot(surf.x, surf.z - slice.zOffset);
    torsoDist = Math.hypot(Math.max(0, radialDist), pt.y - maxY);
  } else {
    // Inside mannequin vertical span: compute exact shortest signed distance against the torso triangle mesh
    const mesh = mannequin.mesh;
    const pos = mesh.positions;
    const nrm = mesh.normals;
    const idx = mesh.indices;
    const torsoIdxLen = mesh.torsoIndexCount ?? idx.length;

    let bestDistSq = Number.POSITIVE_INFINITY;
    let bestSign = 1;
    const band = 0.045; // 4.5 cm vertical search band around pt.y

    for (let t = 0; t < torsoIdxLen; t += 3) {
      const i0 = idx[t] * 3;
      const i1 = idx[t + 1] * 3;
      const i2 = idx[t + 2] * 3;
      const y0 = pos[i0 + 1];
      const y1 = pos[i1 + 1];
      const y2 = pos[i2 + 1];
      if (Math.max(y0, y1, y2) < pt.y - band || Math.min(y0, y1, y2) > pt.y + band) continue;

      const closest = closestPointOnTriangle(
        pt,
        { x: pos[i0], y: y0, z: pos[i0 + 2] },
        { x: pos[i1], y: y1, z: pos[i1 + 2] },
        { x: pos[i2], y: y2, z: pos[i2 + 2] },
      );
      const dx = pt.x - closest.x;
      const dy = pt.y - closest.y;
      const dz = pt.z - closest.z;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        const nx = nrm[i0] + nrm[i1] + nrm[i2];
        const ny = nrm[i0 + 1] + nrm[i1 + 1] + nrm[i2 + 1];
        const nz = nrm[i0 + 2] + nrm[i1 + 2] + nrm[i2 + 2];
        const dot = dx * nx + dy * ny + dz * nz;
        bestSign = dot >= 0 ? 1 : -1;
      }
    }

    // Exact 2D cross-section polygon containment check at height pt.y
    const slice = interpolateColliderSlice(slices, pt.y);
    const ringPoly: Point2D[] = [];
    for (let i = 0; i < 48; i += 1) {
      const p = sampleMannequinRingPoint(slice, (i / 48) * Math.PI * 2);
      ringPoly.push({ x: p.x, y: p.z });
    }
    const inside = pointInPolygonOrBoundary({ x: pt.x, y: pt.z }, ringPoly, 1e-5);
    bestSign = inside ? -1 : 1;
    torsoDist = bestSign * Math.sqrt(bestDistSq);
  }

  let best = torsoDist;
  if (arms && arms.length > 0) {
    for (const arm of arms) {
      const armRes = evaluateTaperedCapsuleDistance(arm, pt.x, pt.y, pt.z);
      if (armRes.distanceM < best) best = armRes.distanceM;
    }
  }
  if (legs && legs.length > 0) {
    for (const leg of legs) {
      const legRes = evaluateTaperedCapsuleDistance(leg, pt.x, pt.y, pt.z);
      if (legRes.distanceM < best) best = legRes.distanceM;
    }
  }
  return best;
}

/**
 * Projects any garment vertex that violates `minClearanceM` cleanly outward
 * along the mannequin's closest-surface outward normal so no vertex penetrates
 * the solid mannequin volume.
 */
export function enforceMannequinClearance(
  mannequin: CompiledMannequin,
  panelMesh: PanelMesh3D,
  minClearanceM = 0.004,
): PanelMesh3D {
  if (mannequin.species === 'canine') {
    const outPositions = [...panelMesh.positions];
    const vCount = outPositions.length / 3;
    for (let i = 0; i < vCount; i += 1) {
      let x = outPositions[i * 3];
      let y = outPositions[i * 3 + 1];
      let z = outPositions[i * 3 + 2];
      for (let iter = 0; iter < 5; iter += 1) {
        const s = evaluateMannequinSdf(mannequin, x, y, z);
        if (s.distanceM >= minClearanceM - 1e-4) break;
        const push = minClearanceM - s.distanceM + 0.0004;
        x += s.normal[0] * push;
        y += s.normal[1] * push;
        z += s.normal[2] * push;
      }
      outPositions[i * 3] = x;
      outPositions[i * 3 + 1] = y;
      outPositions[i * 3 + 2] = z;
    }
    return { ...panelMesh, positions: outPositions };
  }
  const { slices, bounds } = mannequin.colliderProxy;
  const pos = panelMesh.positions;
  const vCount = pos.length / 3;
  const outPositions = [...pos];

  const meshPos = mannequin.mesh.positions;
  const meshIdx = mannequin.mesh.indices;
  const torsoIdxLen = mannequin.mesh.torsoIndexCount ?? meshIdx.length;
  const arms = mannequin.colliderProxy.arms;
  const legs = mannequin.colliderProxy.legs;
  const limbCapsules = [...(arms ?? []), ...(legs ?? [])];

  for (let i = 0; i < vCount; i += 1) {
    const pt: Point3D = {
      x: outPositions[i * 3],
      y: outPositions[i * 3 + 1],
      z: outPositions[i * 3 + 2],
    };

    // Alternating projection onto outer union boundary of (torso ∪ arm/leg capsules) when limbs exist;
    // single exact torso projection for bare torso forms to preserve deterministic Stage A positions.
    const hasLimbs = limbCapsules.length > 0;
    const maxIter = hasLimbs ? 6 : 1;
    const padM = hasLimbs ? 0.0005 : 0;
    for (let iter = 0; iter < maxIter; iter += 1) {
      // 1. Project out of any penetrating/too-close arm or leg capsule along exact analytical normal
      if (hasLimbs) {
        for (const limb of limbCapsules) {
          const res = evaluateTaperedCapsuleDistance(limb, pt.x, pt.y, pt.z);
          if (res.distanceM < minClearanceM) {
            const push = minClearanceM - res.distanceM + padM;
            pt.x += res.nx * push;
            pt.y += res.ny * push;
            pt.z += res.nz * push;
          }
        }
      }

      // 2. Check full mannequin clearance; since limbs were just cleared, any residual deficit is torso
      const clearance = signedClearanceToMannequinM(mannequin, pt);
      if (clearance >= minClearanceM - (hasLimbs ? 1e-4 : 0)) {
        break;
      }

      let bestDistSq = Number.POSITIVE_INFINITY;
      let closestPt: Point3D = { x: 0, y: pt.y, z: 0 };
      const band = 0.05;
      for (let t = 0; t < torsoIdxLen; t += 3) {
        const i0 = meshIdx[t] * 3;
        const i1 = meshIdx[t + 1] * 3;
        const i2 = meshIdx[t + 2] * 3;
        const y0 = meshPos[i0 + 1], y1 = meshPos[i1 + 1], y2 = meshPos[i2 + 1];
        if (Math.max(y0, y1, y2) < pt.y - band || Math.min(y0, y1, y2) > pt.y + band) continue;
        const cand = closestPointOnTriangle(
          pt,
          { x: meshPos[i0], y: y0, z: meshPos[i0 + 2] },
          { x: meshPos[i1], y: y1, z: meshPos[i1 + 2] },
          { x: meshPos[i2], y: y2, z: meshPos[i2 + 2] },
        );
        const dx = pt.x - cand.x, dy = pt.y - cand.y, dz = pt.z - cand.z;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          closestPt = cand;
        }
      }

      const clampedY = Math.max(bounds.min.y, Math.min(bounds.max.y, pt.y));
      const slice = interpolateColliderSlice(slices, clampedY);
      let nx = pt.x - closestPt.x;
      let ny = pt.y - closestPt.y;
      let nz = pt.z - closestPt.z;
      if (clearance < 0) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
      const torsoMinY = slices[0]?.y ?? bounds.min.y;
      let len = Math.hypot(nx, ny, nz);
      if (len < 1e-6) {
        if (pt.y <= torsoMinY + 0.004) {
          nx = 0;
          ny = -1;
          nz = 0;
          len = 1;
        } else {
          nx = closestPt.x;
          ny = 0;
          nz = closestPt.z - slice.zOffset;
          len = Math.hypot(nx, nz) || 1;
        }
      }
      nx /= len;
      ny /= len;
      nz /= len;

      const radialDot = nx * closestPt.x + nz * (closestPt.z - slice.zOffset);
      if (radialDot < 0 && pt.y > torsoMinY + 0.006 && pt.y < bounds.max.y - 0.02) {
        const rx = closestPt.x;
        const rz = closestPt.z - slice.zOffset;
        const rLen = Math.hypot(rx, rz) || 1;
        nx = rx / rLen;
        ny = Math.max(0, ny);
        nz = rz / rLen;
        const norm = Math.hypot(nx, ny, nz) || 1;
        nx /= norm;
        ny /= norm;
        nz /= norm;
      }

      pt.x = closestPt.x + nx * (minClearanceM + padM);
      pt.y = closestPt.y + ny * (minClearanceM + padM);
      pt.z = closestPt.z + nz * (minClearanceM + padM);
    }

    outPositions[i * 3] = pt.x;
    outPositions[i * 3 + 1] = pt.y;
    outPositions[i * 3 + 2] = pt.z;
  }

  // Second safety pass: eliminate any triangle-edge chord grazing sharp convex ridges
  // (e.g., shoulder shelf) where all 3 vertices have positive clearance but an edge dips inside.
  const tCount = panelMesh.indices.length / 3;
  for (let pass = 0; pass < 3; pass += 1) {
    const vertsToLift = new Set<number>();
    for (let t = 0; t < tCount; t += 1) {
      const aIdx = panelMesh.indices[t * 3];
      const bIdx = panelMesh.indices[t * 3 + 1];
      const cIdx = panelMesh.indices[t * 3 + 2];
      const g0 = {
        x: outPositions[aIdx * 3],
        y: outPositions[aIdx * 3 + 1],
        z: outPositions[aIdx * 3 + 2],
      };
      const g1 = {
        x: outPositions[bIdx * 3],
        y: outPositions[bIdx * 3 + 1],
        z: outPositions[bIdx * 3 + 2],
      };
      const g2 = {
        x: outPositions[cIdx * 3],
        y: outPositions[cIdx * 3 + 1],
        z: outPositions[cIdx * 3 + 2],
      };
      if (triangleIntersectsMannequin(mannequin, g0, g1, g2)) {
        vertsToLift.add(aIdx);
        vertsToLift.add(bIdx);
        vertsToLift.add(cIdx);
      }
    }
    if (vertsToLift.size === 0) break;
    for (const vIdx of vertsToLift) {
      const pt: Point3D = {
        x: outPositions[vIdx * 3],
        y: outPositions[vIdx * 3 + 1],
        z: outPositions[vIdx * 3 + 2],
      };
      let nx = 0;
      let ny = 0;
      let nz = 0;
      let usedArmNormal = false;
      if (limbCapsules.length > 0) {
        let bestArmD = 0.015;
        for (const arm of limbCapsules) {
          const res = evaluateTaperedCapsuleDistance(arm, pt.x, pt.y, pt.z);
          if (res.distanceM < bestArmD) {
            bestArmD = res.distanceM;
            nx = res.nx;
            ny = res.ny;
            nz = res.nz;
            usedArmNormal = true;
          }
        }
      }
      if (!usedArmNormal) {
        const clampedY = Math.max(bounds.min.y, Math.min(bounds.max.y, pt.y));
        const slice = interpolateColliderSlice(slices, clampedY);
        nx = pt.x;
        ny = pt.y >= bounds.max.y - 0.16 ? 0.45 : 0;
        nz = pt.z - slice.zOffset;
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len;
        ny /= len;
        nz /= len;
      }
      const liftM = 0.003;
      outPositions[vIdx * 3] += nx * liftM;
      outPositions[vIdx * 3 + 1] += ny * liftM;
      outPositions[vIdx * 3 + 2] += nz * liftM;
    }
  }

  return {
    ...panelMesh,
    positions: outPositions,
  };
}

/**
 * Exact point-to-triangle closest point (Ericson, Real-Time Collision Detection).
 */
function closestPointOnTriangle(p: Point3D, a: Point3D, b: Point3D, c: Point3D): Point3D {
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
  const acx = c.x - a.x, acy = c.y - a.y, acz = c.z - a.z;
  const apx = p.x - a.x, apy = p.y - a.y, apz = p.z - a.z;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return a;

  const bpx = p.x - b.x, bpy = p.y - b.y, bpz = p.z - b.z;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return b;

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return { x: a.x + v * abx, y: a.y + v * aby, z: a.z + v * abz };
  }

  const cpx = p.x - c.x, cpy = p.y - c.y, cpz = p.z - c.z;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return c;

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return { x: a.x + w * acx, y: a.y + w * acy, z: a.z + w * acz };
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return { x: b.x + w * (c.x - b.x), y: b.y + w * (c.y - b.y), z: b.z + w * (c.z - b.z) };
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  return {
    x: a.x + abx * v + acx * w,
    y: a.y + aby * v + acy * w,
    z: a.z + abz * v + acz * w,
  };
}

function classifyBodyRegion(mannequin: CompiledMannequin, pt: Point3D): string {
  const yNeck = mannequin.landmarks.cf_neck.position.y;
  const yShoulder = mannequin.landmarks.shoulder_l.position.y;
  const yBust = mannequin.landmarks.cf_bust.position.y;
  const yWaist = mannequin.landmarks.cf_waist.position.y;
  const side = pt.z >= 0.02 ? 'front' : pt.z <= -0.02 ? 'back' : 'side';
  if (pt.y >= yNeck - 0.015) return `${side}_neck_collar`;
  if (pt.y >= yShoulder - 0.02) return `${side}_shoulder`;
  if (pt.y >= yBust - 0.04) return `${side}_bust_chest`;
  if (pt.y >= yWaist - 0.02) return `${side}_waist`;
  return `${side}_hip_skirt`;
}

/**
 * Checks whether segment (p0 -> p1) intersects triangle (a, b, c) via Möller-Trumbore.
 */
function segmentIntersectsTriangle(p0: Point3D, p1: Point3D, a: Point3D, b: Point3D, c: Point3D): boolean {
  const dx = p1.x - p0.x, dy = p1.y - p0.y, dz = p1.z - p0.z;
  const e1x = b.x - a.x, e1y = b.y - a.y, e1z = b.z - a.z;
  const e2x = c.x - a.x, e2y = c.y - a.y, e2z = c.z - a.z;
  const hx = dy * e2z - dz * e2y;
  const hy = dz * e2x - dx * e2z;
  const hz = dx * e2y - dy * e2x;
  const det = e1x * hx + e1y * hy + e1z * hz;
  if (Math.abs(det) < 1e-10) return false;
  const invDet = 1 / det;
  const sx = p0.x - a.x, sy = p0.y - a.y, sz = p0.z - a.z;
  const u = (sx * hx + sy * hy + sz * hz) * invDet;
  if (u < -1e-6 || u > 1 + 1e-6) return false;
  const qx = sy * e1z - sz * e1y;
  const qy = sz * e1x - sx * e1z;
  const qz = sx * e1y - sy * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * invDet;
  if (v < -1e-6 || u + v > 1 + 1e-6) return false;
  const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
  return t >= 0 && t <= 1;
}

function triangleIntersectsMannequin(
  mannequin: CompiledMannequin,
  g0: Point3D,
  g1: Point3D,
  g2: Point3D,
): boolean {
  const gMinX = Math.min(g0.x, g1.x, g2.x), gMaxX = Math.max(g0.x, g1.x, g2.x);
  const gMinY = Math.min(g0.y, g1.y, g2.y), gMaxY = Math.max(g0.y, g1.y, g2.y);
  const gMinZ = Math.min(g0.z, g1.z, g2.z), gMaxZ = Math.max(g0.z, g1.z, g2.z);

  const pos = mannequin.mesh.positions;
  const idx = mannequin.mesh.indices;

  for (let t = 0; t < idx.length; t += 3) {
    const i0 = idx[t] * 3;
    const i1 = idx[t + 1] * 3;
    const i2 = idx[t + 2] * 3;
    const mMinY = Math.min(pos[i0 + 1], pos[i1 + 1], pos[i2 + 1]);
    const mMaxY = Math.max(pos[i0 + 1], pos[i1 + 1], pos[i2 + 1]);
    if (mMaxY < gMinY || mMinY > gMaxY) continue;
    const mMinX = Math.min(pos[i0], pos[i1], pos[i2]);
    const mMaxX = Math.max(pos[i0], pos[i1], pos[i2]);
    if (mMaxX < gMinX || mMinX > gMaxX) continue;
    const mMinZ = Math.min(pos[i0 + 2], pos[i1 + 2], pos[i2 + 2]);
    const mMaxZ = Math.max(pos[i0 + 2], pos[i1 + 2], pos[i2 + 2]);
    if (mMaxZ < gMinZ || mMinZ > gMaxZ) continue;

    const a = { x: pos[i0], y: pos[i0 + 1], z: pos[i0 + 2] };
    const b = { x: pos[i1], y: pos[i1 + 1], z: pos[i1 + 2] };
    const c = { x: pos[i2], y: pos[i2 + 1], z: pos[i2 + 2] };

    if (
      segmentIntersectsTriangle(g0, g1, a, b, c) ||
      segmentIntersectsTriangle(g1, g2, a, b, c) ||
      segmentIntersectsTriangle(g2, g0, a, b, c) ||
      segmentIntersectsTriangle(a, b, g0, g1, g2) ||
      segmentIntersectsTriangle(b, c, g0, g1, g2) ||
      segmentIntersectsTriangle(c, a, g0, g1, g2)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Full 3D collision & clearance audit of all garment panel meshes against the
 * mannequin mesh:
 * 1. Exact signed distance (mm) for every garment vertex to the mannequin mesh.
 * 2. Exact edge-triangle intersection test for every garment triangle.
 */
export function auditMannequinCollisions(
  mannequin: CompiledMannequin,
  panelMeshes: PanelMesh3D[],
): SceneCollisionAudit {
  const reports: PanelCollisionReport[] = [];
  let totalPenetratingVertices = 0;
  let totalIntersectingTriangles = 0;
  let globalMinMm = Number.POSITIVE_INFINITY;

  for (const pm of panelMeshes) {
    const vCount = pm.positions.length / 3;
    const tCount = pm.indices.length / 3;
    let penVerts = 0;
    let minMm = Number.POSITIVE_INFINITY;
    let maxMm = Number.NEGATIVE_INFINITY;
    let sumMm = 0;
    const samples: Array<{ index: number; position: Point3D; clearanceMm: number; region: string }> =
      [];

    for (let i = 0; i < vCount; i += 1) {
      const pt: Point3D = {
        x: pm.positions[i * 3],
        y: pm.positions[i * 3 + 1],
        z: pm.positions[i * 3 + 2],
      };
      const clearanceMm = signedClearanceToMannequinM(mannequin, pt) * 1000;
      if (clearanceMm < 0) penVerts += 1;
      if (clearanceMm < minMm) minMm = clearanceMm;
      if (clearanceMm > maxMm) maxMm = clearanceMm;
      sumMm += clearanceMm;
      if (clearanceMm < 2) {
        samples.push({
          index: i,
          position: pt,
          clearanceMm: Number(clearanceMm.toFixed(2)),
          region: classifyBodyRegion(mannequin, pt),
        });
      }
    }

    let intersectingTris = 0;
    for (let t = 0; t < tCount; t += 1) {
      const i0 = pm.indices[t * 3] * 3;
      const i1 = pm.indices[t * 3 + 1] * 3;
      const i2 = pm.indices[t * 3 + 2] * 3;
      const g0 = { x: pm.positions[i0], y: pm.positions[i0 + 1], z: pm.positions[i0 + 2] };
      const g1 = { x: pm.positions[i1], y: pm.positions[i1 + 1], z: pm.positions[i1 + 2] };
      const g2 = { x: pm.positions[i2], y: pm.positions[i2 + 1], z: pm.positions[i2 + 2] };
      if (triangleIntersectsMannequin(mannequin, g0, g1, g2)) {
        intersectingTris += 1;
      }
    }

    samples.sort((a, b) => a.clearanceMm - b.clearanceMm);
    totalPenetratingVertices += penVerts;
    totalIntersectingTriangles += intersectingTris;
    if (minMm < globalMinMm) globalMinMm = minMm;

    reports.push({
      panelName: pm.panelName,
      vertexCount: vCount,
      triangleCount: tCount,
      penetratingVertexCount: penVerts,
      intersectingTriangleCount: intersectingTris,
      minClearanceMm: Number(minMm.toFixed(2)),
      maxClearanceMm: Number(maxMm.toFixed(2)),
      meanClearanceMm: Number((sumMm / Math.max(1, vCount)).toFixed(2)),
      worstVertices: samples.slice(0, 8),
    });
  }

  return {
    mannequinName: mannequin.name,
    totalPenetratingVertices,
    totalIntersectingTriangles,
    minClearanceMm: Number((Number.isFinite(globalMinMm) ? globalMinMm : 0).toFixed(2)),
    collisionFree: totalPenetratingVertices === 0 && totalIntersectingTriangles === 0,
    panels: reports,
  };
}
