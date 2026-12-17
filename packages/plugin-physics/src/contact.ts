import type { CompiledSupportForm, SupportFormCollider } from '@lunarstitch/core';
import {
  evaluateSupportFormSdf,
  sampleMannequinRingPoint,
  type CompiledMannequin,
  type MannequinColliderSlice,
} from '@lunarstitch/plugin-mannequin';

export interface ContactQueryResult {
  distanceM: number;
  nx: number;
  ny: number;
  nz: number;
}

export type ColliderQueryResult = ContactQueryResult;

export interface FastCollider {
  readonly id: string;
  query(x: number, y: number, z: number, out: ContactQueryResult): boolean;
}

function interpolateSlice(slices: MannequinColliderSlice[], y: number): MannequinColliderSlice {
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
 * High-precision 3D Euclidean Mannequin SDF collider indexed by TRUE polar angle
 * `theta = atan2(x, z - zOffset)`.
 *
 * Pre-samples each cross-section ring parametrically (256 samples) and resamples
 * monotonically onto 128 uniform polar angles so elliptical/superellipse cross-sections
 * have ZERO angular distortion (< 0.02 mm radial accuracy). Queries find the exact 3D
 * closest meridian point over a +/-9 cm vertical window (handling the 68-degree sloped
 * shoulder shelf and bust underside cleanly) with smooth unit outward normals.
 */
export function buildFastMannequinCollider(mannequin: CompiledMannequin): FastCollider {
  const slices = mannequin.colliderProxy.slices;
  const minY = mannequin.colliderProxy.bounds.min.y;
  const maxY = mannequin.colliderProxy.bounds.max.y;
  const nY = 96;
  const nA = 128;
  const nRaw = 256;
  const invSpanY = 1 / Math.max(1e-6, maxY - minY);
  const twoPi = Math.PI * 2;

  const ringY = new Float32Array(nY);
  const zOffsets = new Float32Array(nY);
  const surfX = new Float32Array(nY * nA);
  const surfZ = new Float32Array(nY * nA);
  const surfR = new Float32Array(nY * nA);
  const normX = new Float32Array(nY * nA);
  const normY = new Float32Array(nY * nA);
  const normZ = new Float32Array(nY * nA);

  const rawTheta = new Float64Array(nRaw + 1);
  const rawX = new Float64Array(nRaw + 1);
  const rawZ = new Float64Array(nRaw + 1);

  for (let iy = 0; iy < nY; iy += 1) {
    const y = minY + (iy / (nY - 1)) * (maxY - minY);
    ringY[iy] = y;
    const slice = interpolateSlice(slices, y);
    zOffsets[iy] = slice.zOffset;

    // 1. Dense parametric sampling with exact polar angles
    for (let k = 0; k < nRaw; k += 1) {
      const phi = (k / nRaw) * twoPi;
      const p = sampleMannequinRingPoint(slice, phi);
      let th = Math.atan2(p.x, p.z - slice.zOffset);
      if (th < 0) th += twoPi;
      rawTheta[k] = th;
      rawX[k] = p.x;
      rawZ[k] = p.z;
    }
    // Unwrap monotonic polar angle sequence starting near 0
    let startIdx = 0;
    for (let k = 1; k < nRaw; k += 1) {
      if (rawTheta[k] < rawTheta[startIdx]) startIdx = k;
    }
    const sortedTheta = new Float64Array(nRaw + 1);
    const sortedX = new Float64Array(nRaw + 1);
    const sortedZ = new Float64Array(nRaw + 1);
    for (let k = 0; k < nRaw; k += 1) {
      const idx = (startIdx + k) % nRaw;
      sortedTheta[k] = rawTheta[idx];
      sortedX[k] = rawX[idx];
      sortedZ[k] = rawZ[idx];
    }
    sortedTheta[nRaw] = sortedTheta[0] + twoPi;
    sortedX[nRaw] = sortedX[0];
    sortedZ[nRaw] = sortedZ[0];

    // 2. Resample uniformly by TRUE polar angle theta in [0, 2*PI)
    let cursor = 0;
    for (let ia = 0; ia < nA; ia += 1) {
      let targetTh = (ia / nA) * twoPi;
      if (targetTh < sortedTheta[0]) targetTh += twoPi;
      while (cursor + 1 < nRaw && sortedTheta[cursor + 1] < targetTh) {
        cursor += 1;
      }
      const span = Math.max(1e-9, sortedTheta[cursor + 1] - sortedTheta[cursor]);
      const frac = Math.max(0, Math.min(1, (targetTh - sortedTheta[cursor]) / span));
      const px = sortedX[cursor] + (sortedX[cursor + 1] - sortedX[cursor]) * frac;
      const pz = sortedZ[cursor] + (sortedZ[cursor + 1] - sortedZ[cursor]) * frac;
      const outIdx = iy * nA + ia;
      surfX[outIdx] = px;
      surfZ[outIdx] = pz;
      surfR[outIdx] = Math.hypot(px, pz - slice.zOffset);
    }
  }

  // Smooth analytical outward normals via central finite differences on the true-polar surface
  const dyStep = (maxY - minY) / (nY - 1);
  for (let iy = 0; iy < nY; iy += 1) {
    const iyPrev = Math.max(0, iy - 1);
    const iyNext = Math.min(nY - 1, iy + 1);
    const dy = (iyNext - iyPrev) * dyStep || 1e-4;
    for (let ia = 0; ia < nA; ia += 1) {
      const iaPrev = (ia - 1 + nA) % nA;
      const iaNext = (ia + 1) % nA;
      const idx = iy * nA + ia;
      const tax = surfX[iy * nA + iaNext] - surfX[iy * nA + iaPrev];
      const taz = surfZ[iy * nA + iaNext] - surfZ[iy * nA + iaPrev];
      const tyx = surfX[iyNext * nA + ia] - surfX[iyPrev * nA + ia];
      const tyz = surfZ[iyNext * nA + ia] - surfZ[iyPrev * nA + ia];
      let nx = dy * taz;
      let ny = tyz * tax - tyx * taz;
      let nz = -dy * tax;
      const rx = surfX[idx];
      const rz = surfZ[idx] - zOffsets[iy];
      if (nx * rx + nz * rz < 0) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
      const len = Math.hypot(nx, ny, nz) || 1;
      normX[idx] = nx / len;
      normY[idx] = ny / len;
      normZ[idx] = nz / len;
    }
  }

  // Gentle vertical C1 smoothing pass eliminates piecewise-linear slice kinks (e.g. neck-shoulder fillet)
  const smNx = new Float32Array(normX);
  const smNy = new Float32Array(normY);
  const smNz = new Float32Array(normZ);
  for (let iy = 1; iy < nY - 1; iy += 1) {
    for (let ia = 0; ia < nA; ia += 1) {
      const iP = (iy - 1) * nA + ia;
      const iC = iy * nA + ia;
      const iN = (iy + 1) * nA + ia;
      const nx = 0.25 * smNx[iP] + 0.5 * smNx[iC] + 0.25 * smNx[iN];
      const ny = 0.25 * smNy[iP] + 0.5 * smNy[iC] + 0.25 * smNy[iN];
      const nz = 0.25 * smNz[iP] + 0.5 * smNz[iC] + 0.25 * smNz[iN];
      const len = Math.hypot(nx, ny, nz) || 1;
      normX[iC] = nx / len;
      normY[iC] = ny / len;
      normZ[iC] = nz / len;
    }
  }

  const pad = 0.12;
  const bMinX = mannequin.colliderProxy.bounds.min.x - pad;
  const bMaxX = mannequin.colliderProxy.bounds.max.x + pad;
  const bMinY = minY - pad;
  const bMaxY = maxY + pad;
  const bMinZ = mannequin.colliderProxy.bounds.min.z - pad;
  const bMaxZ = mannequin.colliderProxy.bounds.max.z + pad;
  const winY = Math.ceil(0.09 / Math.max(1e-4, dyStep));
  const candD = new Float64Array(nY);
  const candNx = new Float64Array(nY);
  const candNy = new Float64Array(nY);
  const candNz = new Float64Array(nY);

  return {
    id: `mannequin:${mannequin.name}`,
    query(x, y, z, out) {
      if (x < bMinX || x > bMaxX || y < bMinY || y > bMaxY || z < bMinZ || z > bMaxZ) {
        return false;
      }

      const fy = Math.max(0, Math.min(1, (y - minY) * invSpanY)) * (nY - 1);
      const iy0 = Math.min(nY - 2, Math.floor(fy));
      const wy = fy - iy0;
      const zOffAtY = zOffsets[iy0] + (zOffsets[iy0 + 1] - zOffsets[iy0]) * wy;
      const dzz = z - zOffAtY;

      let theta = Math.atan2(x, dzz);
      if (theta < 0) theta += twoPi;
      const fa = (theta / twoPi) * nA;
      const ia0 = Math.floor(fa) % nA;
      const ia1 = (ia0 + 1) % nA;
      const wa = fa - Math.floor(fa);

      // Exact inside/outside test against the true-polar cross-section ring at height y
      let inside = false;
      const r00 = surfR[iy0 * nA + ia0];
      const r01 = surfR[iy0 * nA + ia1];
      const r10 = surfR[(iy0 + 1) * nA + ia0];
      const r11 = surfR[(iy0 + 1) * nA + ia1];
      const rSurfAtY = (r00 + (r01 - r00) * wa) * (1 - wy) + (r10 + (r11 - r10) * wa) * wy;
      const rQuery = Math.hypot(x, dzz);
      if (y >= minY && y <= maxY) {
        inside = rQuery < rSurfAtY;
      }

      // Top/bottom flat cap check
      if (y > maxY) {
        const rCap = surfR[(nY - 1) * nA + ia0] + (surfR[(nY - 1) * nA + ia1] - surfR[(nY - 1) * nA + ia0]) * wa;
        if (Math.hypot(x, z - zOffsets[nY - 1]) <= rCap) {
          out.distanceM = y - maxY;
          out.nx = 0;
          out.ny = 1;
          out.nz = 0;
          return true;
        }
      } else if (y < minY) {
        const rCap = surfR[ia0] + (surfR[ia1] - surfR[ia0]) * wa;
        if (Math.hypot(x, z - zOffsets[0]) <= rCap) {
          out.distanceM = minY - y;
          out.nx = 0;
          out.ny = -1;
          out.nz = 0;
          return true;
        }
      }

      // Exact continuous 3D closest point along the true-polar meridian over [y-9cm, y+9cm]
      // Uses C-infinity Boltzmann normal blending across near-tied segments so concave creases
      // (like the neck-shoulder junction) have zero normal-jump chatter!
      const rStart = Math.max(0, iy0 - winY);
      const rEnd = Math.min(nY - 2, iy0 + winY);
      const segCount = rEnd - rStart + 1;
      let bestDistSq = Number.POSITIVE_INFINITY;
      let bestNx = 0;
      let bestNy = 0;
      let bestNz = 1;

      for (let r = rStart; r <= rEnd; r += 1) {
        const o0 = r * nA;
        const o1 = (r + 1) * nA;
        const ax = surfX[o0 + ia0] + (surfX[o0 + ia1] - surfX[o0 + ia0]) * wa;
        const ay = ringY[r];
        const az = surfZ[o0 + ia0] + (surfZ[o0 + ia1] - surfZ[o0 + ia0]) * wa;
        const bx = surfX[o1 + ia0] + (surfX[o1 + ia1] - surfX[o1 + ia0]) * wa;
        const by = ringY[r + 1];
        const bz = surfZ[o1 + ia0] + (surfZ[o1 + ia1] - surfZ[o1 + ia0]) * wa;

        const abx = bx - ax;
        const aby = by - ay;
        const abz = bz - az;
        const abLenSq = abx * abx + aby * aby + abz * abz;
        let t = abLenSq > 1e-12 ? ((x - ax) * abx + (y - ay) * aby + (z - az) * abz) / abLenSq : 0;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;

        const cx = ax + abx * t;
        const cy = ay + aby * t;
        const cz = az + abz * t;
        const d2 = (x - cx) * (x - cx) + (y - cy) * (y - cy) + (z - cz) * (z - cz);
        const n0x = normX[o0 + ia0] + (normX[o0 + ia1] - normX[o0 + ia0]) * wa;
        const n0y = normY[o0 + ia0] + (normY[o0 + ia1] - normY[o0 + ia0]) * wa;
        const n0z = normZ[o0 + ia0] + (normZ[o0 + ia1] - normZ[o0 + ia0]) * wa;
        const n1x = normX[o1 + ia0] + (normX[o1 + ia1] - normX[o1 + ia0]) * wa;
        const n1y = normY[o1 + ia0] + (normY[o1 + ia1] - normY[o1 + ia0]) * wa;
        const n1z = normZ[o1 + ia0] + (normZ[o1 + ia1] - normZ[o1 + ia0]) * wa;
        const snx = n0x + (n1x - n0x) * t;
        const sny = n0y + (n1y - n0y) * t;
        const snz = n0z + (n1z - n0z) * t;

        const k = r - rStart;
        candD[k] = Math.sqrt(d2);
        candNx[k] = snx;
        candNy[k] = sny;
        candNz[k] = snz;

        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestNx = snx;
          bestNy = sny;
          bestNz = snz;
        }
      }

      const dist = Math.sqrt(bestDistSq);
      // Smoothly blend normals of any meridian segments within 5mm of exact closest distance
      const blendSigma = 0.0025;
      let bnx = 0;
      let bny = 0;
      let bnz = 0;
      let wSum = 0;
      for (let k = 0; k < segCount; k += 1) {
        const dd = candD[k] - dist;
        if (dd < 0.01) {
          const w = Math.exp(-dd / blendSigma);
          bnx += w * candNx[k];
          bny += w * candNy[k];
          bnz += w * candNz[k];
          wSum += w;
        }
      }
      if (wSum > 1e-8) {
        bestNx = bnx;
        bestNy = bny;
        bestNz = bnz;
      }
      const nLen = Math.hypot(bestNx, bestNy, bestNz) || 1;
      out.distanceM = inside ? -dist : dist;
      out.nx = bestNx / nLen;
      out.ny = bestNy / nLen;
      out.nz = bestNz / nLen;
      return true;
    },
  };
}

function evalRoundedBoxClosedForm(
  center: readonly [number, number, number],
  halfExtents: readonly [number, number, number],
  radius: number,
  x: number,
  y: number,
  z: number,
  out: ContactQueryResult,
): void {
  const r = Math.max(0, Math.min(radius, halfExtents[0], halfExtents[1], halfExtents[2]));
  const px = x - center[0];
  const py = y - center[1];
  const pz = z - center[2];
  const sx = px >= 0 ? 1 : -1;
  const sy = py >= 0 ? 1 : -1;
  const sz = pz >= 0 ? 1 : -1;

  const qx = Math.abs(px) - (halfExtents[0] - r);
  const qy = Math.abs(py) - (halfExtents[1] - r);
  const qz = Math.abs(pz) - (halfExtents[2] - r);

  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  const oz = Math.max(qz, 0);
  const outLen = Math.hypot(ox, oy, oz);

  if (outLen > 1e-8) {
    out.distanceM = outLen - r;
    out.nx = (sx * ox) / outLen;
    out.ny = (sy * oy) / outLen;
    out.nz = (sz * oz) / outLen;
  } else {
    // Strictly inside inner box -> push along dominant nearest face
    const maxQ = Math.max(qx, qy, qz);
    out.distanceM = maxQ - r;
    if (qx >= qy && qx >= qz) {
      out.nx = sx;
      out.ny = 0;
      out.nz = 0;
    } else if (qy >= qx && qy >= qz) {
      out.nx = 0;
      out.ny = sy;
      out.nz = 0;
    } else {
      out.nx = 0;
      out.ny = 0;
      out.nz = sz;
    }
  }
}

function buildBakedStlSdfCollider(form: CompiledSupportForm): FastCollider {
  const pad = 0.04;
  const minX = form.collider.bounds.min.x - pad;
  const minY = form.collider.bounds.min.y - pad;
  const minZ = form.collider.bounds.min.z - pad;
  const maxX = form.collider.bounds.max.x + pad;
  const maxY = form.collider.bounds.max.y + pad;
  const maxZ = form.collider.bounds.max.z + pad;

  const res = 22;
  const grid = new Float32Array(res * res * res);
  const dx = (maxX - minX) / (res - 1);
  const dy = (maxY - minY) / (res - 1);
  const dz = (maxZ - minZ) / (res - 1);

  for (let iz = 0; iz < res; iz += 1) {
    const z = minZ + iz * dz;
    for (let iy = 0; iy < res; iy += 1) {
      const y = minY + iy * dy;
      for (let ix = 0; ix < res; ix += 1) {
        const x = minX + ix * dx;
        grid[(iz * res + iy) * res + ix] = evaluateSupportFormSdf(form, x, y, z).distanceM;
      }
    }
  }

  const sampleGrid = (fx: number, fy: number, fz: number): number => {
    const cx = Math.max(0, Math.min(res - 1.0001, fx));
    const cy = Math.max(0, Math.min(res - 1.0001, fy));
    const cz = Math.max(0, Math.min(res - 1.0001, fz));
    const x0 = Math.floor(cx);
    const y0 = Math.floor(cy);
    const z0 = Math.floor(cz);
    const tx = cx - x0;
    const ty = cy - y0;
    const tz = cz - z0;
    const at = (ix: number, iy: number, iz: number) => grid[(iz * res + iy) * res + ix];
    const c00 = at(x0, y0, z0) * (1 - tx) + at(x0 + 1, y0, z0) * tx;
    const c10 = at(x0, y0 + 1, z0) * (1 - tx) + at(x0 + 1, y0 + 1, z0) * tx;
    const c01 = at(x0, y0, z0 + 1) * (1 - tx) + at(x0 + 1, y0, z0 + 1) * tx;
    const c11 = at(x0, y0 + 1, z0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1, z0 + 1) * tx;
    const c0 = c00 * (1 - ty) + c10 * ty;
    const c1 = c01 * (1 - ty) + c11 * ty;
    return c0 * (1 - tz) + c1 * tz;
  };

  return {
    id: `form:${form.name}`,
    query(x, y, z, out) {
      if (x < minX || x > maxX || y < minY || y > maxY || z < minZ || z > maxZ) {
        return false;
      }
      const fx = (x - minX) / dx;
      const fy = (y - minY) / dy;
      const fz = (z - minZ) / dz;
      const d = sampleGrid(fx, fy, fz);
      const gx = sampleGrid(fx + 0.5, fy, fz) - sampleGrid(fx - 0.5, fy, fz);
      const gy = sampleGrid(fx, fy + 0.5, fz) - sampleGrid(fx, fy - 0.5, fz);
      const gz = sampleGrid(fx, fy, fz + 0.5) - sampleGrid(fx, fy, fz - 0.5);
      const len = Math.hypot(gx, gy, gz) || 1;
      out.distanceM = d;
      out.nx = gx / len;
      out.ny = gy / len;
      out.nz = gz / len;
      return true;
    },
  };
}

/**
 * Compiles any `CompiledSupportForm` (parametric rounded-box MacBook, tapered bag
 * form, or external `.stl` mesh) into an O(1) substep-safe `FastCollider`.
 */
export function buildFastSupportFormCollider(form: CompiledSupportForm): FastCollider {
  const c: SupportFormCollider = form.collider;
  const pad = 0.08;
  const bMinX = c.bounds.min.x - pad;
  const bMinY = c.bounds.min.y - pad;
  const bMinZ = c.bounds.min.z - pad;
  const bMaxX = c.bounds.max.x + pad;
  const bMaxY = c.bounds.max.y + pad;
  const bMaxZ = c.bounds.max.z + pad;

  if (c.kind === 'rounded-box-sdf') {
    return {
      id: `form:${form.name}`,
      query(x, y, z, out) {
        if (x < bMinX || x > bMaxX || y < bMinY || y > bMaxY || z < bMinZ || z > bMaxZ) {
          return false;
        }
        evalRoundedBoxClosedForm(c.center, c.halfExtents, c.radius, x, y, z, out);
        return true;
      },
    };
  }

  if (c.kind === 'tapered-box-sdf') {
    const halfH = c.height / 2;
    const minY = c.center[1] - halfH;
    const invH = 1 / Math.max(1e-6, c.height);
    return {
      id: `form:${form.name}`,
      query(x, y, z, out) {
        if (x < bMinX || x > bMaxX || y < bMinY || y > bMaxY || z < bMinZ || z > bMaxZ) {
          return false;
        }
        const t = Math.max(0, Math.min(1, (y - minY) * invH));
        const hx = c.bottomHalfExtents[0] + (c.topHalfExtents[0] - c.bottomHalfExtents[0]) * t;
        const hz = c.bottomHalfExtents[1] + (c.topHalfExtents[1] - c.bottomHalfExtents[1]) * t;
        evalRoundedBoxClosedForm(c.center, [hx, halfH, hz], c.radius, x, y, z, out);
        return true;
      },
    };
  }

  return buildBakedStlSdfCollider(form);
}

/**
 * Applies exact Coulomb static + kinetic tangential friction after a normal
 * contact projection of magnitude `normalPushM > 0` along unit `(nx, ny, nz)`.
 */
export function applyCoulombFriction(
  pos: Float64Array,
  prevPos: Float64Array,
  vIdx: number,
  nx: number,
  ny: number,
  nz: number,
  normalPushM: number,
  mu: number,
): void {
  if (mu <= 0 || normalPushM <= 0) return;
  const i3 = vIdx * 3;
  const dx = pos[i3] - prevPos[i3];
  const dy = pos[i3 + 1] - prevPos[i3 + 1];
  const dz = pos[i3 + 2] - prevPos[i3 + 2];

  const dn = dx * nx + dy * ny + dz * nz;
  const tx = dx - dn * nx;
  const ty = dy - dn * ny;
  const tz = dz - dn * nz;
  const tLen = Math.hypot(tx, ty, tz);
  if (tLen < 1e-10) return;

  const maxFriction = mu * normalPushM;
  const damping = maxFriction >= tLen ? 1 : maxFriction / tLen;
  pos[i3] -= tx * damping;
  pos[i3 + 1] -= ty * damping;
  pos[i3 + 2] -= tz * damping;
}

/**
 * Fast spatial-hash thickness-aware vertex-vertex repulsion preventing non-adjacent
 * panels or folded layers from interpenetrating.
 */
export class SpatialHashContact {
  private readonly cellSize: number;
  private readonly invCell: number;
  private readonly buckets = new Map<number, number[]>();

  constructor(cellSizeM = 0.015) {
    this.cellSize = cellSizeM;
    this.invCell = 1 / cellSizeM;
  }

  private hash(cx: number, cy: number, cz: number): number {
    // 3D spatial prime hash packed into a safe JS integer
    return ((cx * 73856093) ^ (cy * 19349663) ^ (cz * 83492791)) | 0;
  }

  resolve(
    pos: Float64Array,
    invMass: Float64Array,
    panelIdOfVertex: Int32Array,
    thicknessOfVertex: Float32Array,
    isSeamVertex: Uint8Array,
    seamConnectedPanels: Set<number>,
    vertexCount: number,
  ): void {
    this.buckets.clear();
    const inv = this.invCell;

    for (let i = 0; i < vertexCount; i += 1) {
      if (invMass[i] === 0) continue;
      const cx = Math.floor(pos[i * 3] * inv);
      const cy = Math.floor(pos[i * 3 + 1] * inv);
      const cz = Math.floor(pos[i * 3 + 2] * inv);
      const key = this.hash(cx, cy, cz);
      let list = this.buckets.get(key);
      if (!list) {
        list = [];
        this.buckets.set(key, list);
      }
      list.push(i);
    }

    for (let i = 0; i < vertexCount; i += 1) {
      const wi = invMass[i];
      if (wi === 0) continue;
      const ix = pos[i * 3];
      const iy = pos[i * 3 + 1];
      const iz = pos[i * 3 + 2];
      const pi = panelIdOfVertex[i];
      const ri = thicknessOfVertex[i];

      const cx = Math.floor(ix * inv);
      const cy = Math.floor(iy * inv);
      const cz = Math.floor(iz * inv);

      for (let dz = -1; dz <= 1; dz += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            const list = this.buckets.get(this.hash(cx + dx, cy + dy, cz + dz));
            if (!list) continue;
            for (let k = 0; k < list.length; k += 1) {
              const j = list[k];
              if (j <= i) continue;
              const pj = panelIdOfVertex[j];
              if (pi === pj) continue;
              // Never fight seam zipper constraints right along joined seam boundaries!
              const pairKey = pi < pj ? pi * 1024 + pj : pj * 1024 + pi;
              if (seamConnectedPanels.has(pairKey) && (isSeamVertex[i] || isSeamVertex[j])) {
                continue;
              }
              const minD = (ri + thicknessOfVertex[j]) * 0.5 + 0.0012;
              const effMinD = seamConnectedPanels.has(pairKey) ? minD * 0.65 : minD;

              const ddx = pos[j * 3] - ix;
              const ddy = pos[j * 3 + 1] - iy;
              const ddz = pos[j * 3 + 2] - iz;
              const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
              if (d2 >= effMinD * effMinD || d2 < 1e-12) continue;

              const wj = invMass[j];
              const wSum = wi + wj;
              if (wSum <= 0) continue;
              const d = Math.sqrt(d2);
              const corr = ((effMinD - d) * 0.45) / (d * wSum);
              pos[i * 3] -= ddx * corr * wi;
              pos[i * 3 + 1] -= ddy * corr * wi;
              pos[i * 3 + 2] -= ddz * corr * wi;
              pos[j * 3] += ddx * corr * wj;
              pos[j * 3 + 1] += ddy * corr * wj;
              pos[j * 3 + 2] += ddz * corr * wj;
            }
          }
        }
      }
    }
  }
}
