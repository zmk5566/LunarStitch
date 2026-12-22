import type { CompiledSupportForm, SupportFormCollider } from '@lunarstitch/core';
import { interpolateCanineSlice, sampleCanineRingPoint } from './canine.ts';
import {
  evaluateTaperedCapsuleDistance,
  sampleMannequinRingPoint,
  type CanineColliderSlice,
  type CompiledMannequin,
  type MannequinColliderSlice,
} from './parametric.ts';

export interface SdfSample {
  /** Signed distance in meters (> 0 outside, < 0 inside collider). */
  distanceM: number;
  /** Unit outward normal pointing away from the collider interior. */
  normal: [number, number, number];
}

function interpolateSlice(slices: MannequinColliderSlice[], y: number): MannequinColliderSlice {
  if (slices.length === 0) {
    return {
      y,
      rx: 0.16,
      rzFront: 0.12,
      rzBack: 0.12,
      zOffset: 0,
      bustMound: 0,
      bustSpacing: 0.09,
      superExp: 2.2,
    };
  }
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

function horizontalMannequinDistance(
  slices: MannequinColliderSlice[],
  x: number,
  y: number,
  z: number,
): number {
  const slice = interpolateSlice(slices, y);
  const dz0 = z - slice.zOffset;
  const rQuery = Math.hypot(x, dz0);
  if (rQuery < 1e-6) {
    return -Math.min(slice.rx, slice.rzFront, slice.rzBack);
  }

  // Initial polar angle + local 5-point angular search for exact sculpted bust/superellipse distance
  let theta = Math.atan2(x, dz0);
  const radialSurf = sampleMannequinRingPoint(slice, theta);
  const rSurf = Math.hypot(radialSurf.x, radialSurf.z - slice.zOffset);
  const sign = rQuery >= rSurf ? 1 : -1;

  let bestD2 = (x - radialSurf.x) ** 2 + (z - radialSurf.z) ** 2;
  let step = 0.08;
  for (let iter = 0; iter < 3; iter += 1) {
    let improved = false;
    for (const delta of [-step, step]) {
      const candTheta = theta + delta;
      const p = sampleMannequinRingPoint(slice, candTheta);
      const d2 = (x - p.x) ** 2 + (z - p.z) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        theta = candTheta;
        improved = true;
      }
    }
    if (!improved) step *= 0.4;
  }

  return sign * Math.sqrt(bestD2);
}

function canineCrossSectionDistance(
  slices: CanineColliderSlice[],
  x: number,
  y: number,
  z: number,
): number {
  const slice = interpolateCanineSlice(slices, z);
  const dy0 = y - slice.yCenter;
  const rQuery = Math.hypot(x, dy0);
  if (rQuery < 1e-6) {
    return -Math.min(slice.rx, slice.ryTop, slice.ryBottom);
  }
  // Exact closed-form implicit inside/outside test for asymmetric superellipse (rx, ryTop/ryBottom, p)
  const rySign = dy0 >= 0 ? slice.ryTop : slice.ryBottom;
  const implicitVal =
    Math.pow(Math.abs(x) / Math.max(1e-6, slice.rx), slice.superExp) +
    Math.pow(Math.abs(dy0) / Math.max(1e-6, rySign), slice.superExp);
  const sign = implicitVal <= 1 ? -1 : 1;

  // Initial parametric angle accounting for elliptical aspect ratio, refined via local search
  let theta = Math.atan2(x / Math.max(1e-6, slice.rx), dy0 / Math.max(1e-6, rySign));
  const radialSurf = sampleCanineRingPoint(slice, theta);

  let bestD2 = (x - radialSurf.x) ** 2 + (y - radialSurf.y) ** 2;
  let step = 0.08;
  for (let iter = 0; iter < 4; iter += 1) {
    let improved = false;
    for (const delta of [-step, step]) {
      const candTheta = theta + delta;
      const p = sampleCanineRingPoint(slice, candTheta);
      const d2 = (x - p.x) ** 2 + (y - p.y) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        theta = candTheta;
        improved = true;
      }
    }
    if (!improved) step *= 0.4;
  }
  return sign * Math.sqrt(bestD2);
}

function rawMannequinSdfDistance(mannequin: CompiledMannequin, x: number, y: number, z: number): number {
  if (mannequin.species === 'canine' && mannequin.colliderProxy.canineSlices && mannequin.colliderProxy.canineSlices.length > 0) {
    const cSlices = mannequin.colliderProxy.canineSlices;
    const minZ = cSlices[0].z;
    const maxZ = cSlices[cSlices.length - 1].z;
    const clampedZ = Math.max(minZ, Math.min(maxZ, z));
    const dRadial = canineCrossSectionDistance(cSlices, x, y, clampedZ);
    const dAxial = z < minZ ? minZ - z : z > maxZ ? z - maxZ : Math.max(minZ - z, z - maxZ);
    let dist = dRadial > 0 && dAxial > 0 ? Math.hypot(dRadial, dAxial) : Math.max(dRadial, dAxial);

    const capsules = mannequin.colliderProxy.canineCapsules;
    if (capsules && capsules.length > 0) {
      for (const cap of capsules) {
        const res = evaluateTaperedCapsuleDistance(cap, x, y, z);
        if (res.distanceM < dist) dist = res.distanceM;
      }
    }
    return dist;
  }

  const slices = mannequin.colliderProxy.slices;
  const minY = slices.length > 0 ? slices[0].y : mannequin.colliderProxy.bounds.min.y;
  const maxY = slices.length > 0 ? slices[slices.length - 1].y : mannequin.colliderProxy.bounds.max.y;
  const clampedY = Math.max(minY, Math.min(maxY, y));
  const dHoriz = horizontalMannequinDistance(slices, x, clampedY, z);
  const dVert = y < minY ? minY - y : y > maxY ? y - maxY : Math.max(minY - y, y - maxY);

  let dist = dHoriz > 0 && dVert > 0 ? Math.hypot(dHoriz, dVert) : Math.max(dHoriz, dVert);
  const arms = mannequin.colliderProxy.arms;
  if (arms && arms.length > 0) {
    for (const arm of arms) {
      const armRes = evaluateTaperedCapsuleDistance(arm, x, y, z);
      if (armRes.distanceM < dist) dist = armRes.distanceM;
    }
  }
  const legs = mannequin.colliderProxy.legs;
  if (legs && legs.length > 0) {
    for (const leg of legs) {
      const legRes = evaluateTaperedCapsuleDistance(leg, x, y, z);
      if (legRes.distanceM < dist) dist = legRes.distanceM;
    }
  }
  return dist;
}

/**
 * Fast, C1-smooth analytical signed distance & outward normal against the
 * sculpted parametric mannequin torso (superellipse cross-sections + bust mounds).
 */
export function evaluateMannequinSdf(
  mannequin: CompiledMannequin,
  x: number,
  y: number,
  z: number,
): SdfSample {
  const d = rawMannequinSdfDistance(mannequin, x, y, z);
  const eps = 0.002; // 2 mm central-difference stencil for smooth normal
  const gx =
    rawMannequinSdfDistance(mannequin, x + eps, y, z) -
    rawMannequinSdfDistance(mannequin, x - eps, y, z);
  const gy =
    rawMannequinSdfDistance(mannequin, x, y + eps, z) -
    rawMannequinSdfDistance(mannequin, x, y - eps, z);
  const gz =
    rawMannequinSdfDistance(mannequin, x, y, z + eps) -
    rawMannequinSdfDistance(mannequin, x, y, z - eps);
  const len = Math.hypot(gx, gy, gz);
  const normal: [number, number, number] =
    len > 1e-8 ? [gx / len, gy / len, gz / len] : [0, 1, 0];
  return { distanceM: d, normal };
}

function rawRoundedBoxDistance(
  center: readonly [number, number, number],
  halfExtents: readonly [number, number, number],
  radius: number,
  x: number,
  y: number,
  z: number,
): number {
  const r = Math.max(0, Math.min(radius, halfExtents[0], halfExtents[1], halfExtents[2]));
  const qx = Math.abs(x - center[0]) - (halfExtents[0] - r);
  const qy = Math.abs(y - center[1]) - (halfExtents[1] - r);
  const qz = Math.abs(z - center[2]) - (halfExtents[2] - r);
  const outX = Math.max(qx, 0);
  const outY = Math.max(qy, 0);
  const outZ = Math.max(qz, 0);
  return Math.hypot(outX, outY, outZ) + Math.min(Math.max(qx, qy, qz), 0) - r;
}

/**
 * Exact Inigo Quilez 3D rounded-box SDF (used for MacBook / rigid bag inserts).
 */
export function evaluateRoundedBoxSdf(
  collider: Extract<SupportFormCollider, { kind: 'rounded-box-sdf' }>,
  x: number,
  y: number,
  z: number,
): SdfSample {
  const d = rawRoundedBoxDistance(collider.center, collider.halfExtents, collider.radius, x, y, z);
  const eps = 0.0008;
  const gx =
    rawRoundedBoxDistance(collider.center, collider.halfExtents, collider.radius, x + eps, y, z) -
    rawRoundedBoxDistance(collider.center, collider.halfExtents, collider.radius, x - eps, y, z);
  const gy =
    rawRoundedBoxDistance(collider.center, collider.halfExtents, collider.radius, x, y + eps, z) -
    rawRoundedBoxDistance(collider.center, collider.halfExtents, collider.radius, x, y - eps, z);
  const gz =
    rawRoundedBoxDistance(collider.center, collider.halfExtents, collider.radius, x, y, z + eps) -
    rawRoundedBoxDistance(collider.center, collider.halfExtents, collider.radius, x, y, z - eps);
  const len = Math.hypot(gx, gy, gz);
  return {
    distanceM: d,
    normal: len > 1e-8 ? [gx / len, gy / len, gz / len] : [0, 1, 0],
  };
}

function rawTaperedBoxDistance(
  collider: Extract<SupportFormCollider, { kind: 'tapered-box-sdf' }>,
  x: number,
  y: number,
  z: number,
): number {
  const halfH = collider.height / 2;
  const minY = collider.center[1] - halfH;
  const maxY = collider.center[1] + halfH;
  const t = Math.max(0, Math.min(1, (y - minY) / Math.max(1e-6, maxY - minY)));
  const hx =
    collider.bottomHalfExtents[0] +
    (collider.topHalfExtents[0] - collider.bottomHalfExtents[0]) * t;
  const hz =
    collider.bottomHalfExtents[1] +
    (collider.topHalfExtents[1] - collider.bottomHalfExtents[1]) * t;
  return rawRoundedBoxDistance(collider.center, [hx, halfH, hz], collider.radius, x, y, z);
}

export function evaluateTaperedBoxSdf(
  collider: Extract<SupportFormCollider, { kind: 'tapered-box-sdf' }>,
  x: number,
  y: number,
  z: number,
): SdfSample {
  const d = rawTaperedBoxDistance(collider, x, y, z);
  const eps = 0.001;
  const gx = rawTaperedBoxDistance(collider, x + eps, y, z) - rawTaperedBoxDistance(collider, x - eps, y, z);
  const gy = rawTaperedBoxDistance(collider, x, y + eps, z) - rawTaperedBoxDistance(collider, x, y - eps, z);
  const gz = rawTaperedBoxDistance(collider, x, y, z + eps) - rawTaperedBoxDistance(collider, x, y, z - eps);
  const len = Math.hypot(gx, gy, gz);
  return {
    distanceM: d,
    normal: len > 1e-8 ? [gx / len, gy / len, gz / len] : [0, 1, 0],
  };
}

function closestPointOnTriangle(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
): [number, number, number] {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const acx = cx - ax;
  const acy = cy - ay;
  const acz = cz - az;
  const apx = px - ax;
  const apy = py - ay;
  const apz = pz - az;

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return [ax, ay, az];

  const bpx = px - bx;
  const bpy = py - by;
  const bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return [bx, by, bz];

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return [ax + v * abx, ay + v * aby, az + v * abz];
  }

  const cpx = px - cx;
  const cpy = py - cy;
  const cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return [cx, cy, cz];

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return [ax + w * acx, ay + w * acy, az + w * acz];
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return [bx + w * (cx - bx), by + w * (cy - by), bz + w * (cz - bz)];
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  return [ax + abx * v + acx * w, ay + aby * v + acy * w, az + abz * v + acz * w];
}

/**
 * Signed distance query against an arbitrary closed STL mesh support form.
 */
export function evaluateStlFormSdf(
  form: CompiledSupportForm,
  x: number,
  y: number,
  z: number,
): SdfSample {
  const pos = form.mesh.positions;
  const idx = form.mesh.indices;
  let bestD2 = Number.POSITIVE_INFINITY;
  let bestVec: [number, number, number] = [0, 1, 0];
  let bestFaceNormal: [number, number, number] = [0, 1, 0];

  for (let t = 0; t < idx.length; t += 3) {
    const i0 = idx[t] * 3;
    const i1 = idx[t + 1] * 3;
    const i2 = idx[t + 2] * 3;
    const ax = pos[i0];
    const ay = pos[i0 + 1];
    const az = pos[i0 + 2];
    const bx = pos[i1];
    const by = pos[i1 + 1];
    const bz = pos[i1 + 2];
    const cx = pos[i2];
    const cy = pos[i2 + 1];
    const cz = pos[i2 + 2];

    const [qx, qy, qz] = closestPointOnTriangle(x, y, z, ax, ay, az, bx, by, bz, cx, cy, cz);
    const dx = x - qx;
    const dy = y - qy;
    const dz = z - qz;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < bestD2) {
      bestD2 = d2;
      bestVec = [dx, dy, dz];
      const e1x = bx - ax;
      const e1y = by - ay;
      const e1z = bz - az;
      const e2x = cx - ax;
      const e2y = cy - ay;
      const e2z = cz - az;
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      bestFaceNormal = [nx / nLen, ny / nLen, nz / nLen];
    }
  }

  const dist = Math.sqrt(bestD2);
  const dot =
    bestVec[0] * bestFaceNormal[0] +
    bestVec[1] * bestFaceNormal[1] +
    bestVec[2] * bestFaceNormal[2];
  const sign = dot >= 0 ? 1 : -1;
  const normal: [number, number, number] =
    dist > 1e-7
      ? [(sign * bestVec[0]) / dist, (sign * bestVec[1]) / dist, (sign * bestVec[2]) / dist]
      : bestFaceNormal;
  return { distanceM: sign * dist, normal };
}

/**
 * Unified SDF dispatcher for any `CompiledSupportForm` (parametric box, tapered bag mold, or STL).
 */
export function evaluateSupportFormSdf(
  form: CompiledSupportForm,
  x: number,
  y: number,
  z: number,
): SdfSample {
  if (form.collider.kind === 'rounded-box-sdf') {
    return evaluateRoundedBoxSdf(form.collider, x, y, z);
  }
  if (form.collider.kind === 'tapered-box-sdf') {
    return evaluateTaperedBoxSdf(form.collider, x, y, z);
  }
  return evaluateStlFormSdf(form, x, y, z);
}
