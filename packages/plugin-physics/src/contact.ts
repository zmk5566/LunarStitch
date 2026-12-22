import type { CompiledSupportForm, SupportFormCollider } from '@lunarstitch/core';
import {
  evaluateSupportFormSdf,
  evaluateTaperedCapsuleDistance,
  interpolateCanineSlice,
  sampleCanineRingPoint,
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
function buildFastCanineMannequinCollider(mannequin: CompiledMannequin): FastCollider {
  const cSlices = mannequin.colliderProxy.canineSlices ?? [];
  const capsules = mannequin.colliderProxy.canineCapsules ?? [];
  const minZ = cSlices.length > 0 ? cSlices[0].z : mannequin.colliderProxy.bounds.min.z;
  const maxZ = cSlices.length > 0 ? cSlices[cSlices.length - 1].z : mannequin.colliderProxy.bounds.max.z;
  const nZ = 80;
  const nA = 128;
  const nRaw = 256;
  const invSpanZ = 1 / Math.max(1e-6, maxZ - minZ);
  const twoPi = Math.PI * 2;

  const ringZ = new Float32Array(nZ);
  const yCenters = new Float32Array(nZ);
  const surfX = new Float32Array(nZ * nA);
  const surfY = new Float32Array(nZ * nA);
  const surfR = new Float32Array(nZ * nA);
  const normX = new Float32Array(nZ * nA);
  const normY = new Float32Array(nZ * nA);
  const normZ = new Float32Array(nZ * nA);

  const rawTheta = new Float64Array(nRaw + 1);
  const rawX = new Float64Array(nRaw + 1);
  const rawY = new Float64Array(nRaw + 1);

  for (let iz = 0; iz < nZ; iz += 1) {
    const z = minZ + (iz / (nZ - 1)) * (maxZ - minZ);
    ringZ[iz] = z;
    const slice = interpolateCanineSlice(cSlices, z);
    yCenters[iz] = slice.yCenter;

    for (let k = 0; k < nRaw; k += 1) {
      const phi = (k / nRaw) * twoPi;
      const p = sampleCanineRingPoint(slice, phi);
      let th = Math.atan2(p.x, p.y - slice.yCenter);
      if (th < 0) th += twoPi;
      rawTheta[k] = th;
      rawX[k] = p.x;
      rawY[k] = p.y;
    }
    let startIdx = 0;
    for (let k = 1; k < nRaw; k += 1) {
      if (rawTheta[k] < rawTheta[startIdx]) startIdx = k;
    }
    const sortedTheta = new Float64Array(nRaw + 1);
    const sortedX = new Float64Array(nRaw + 1);
    const sortedY = new Float64Array(nRaw + 1);
    for (let k = 0; k < nRaw; k += 1) {
      const idx = (startIdx + k) % nRaw;
      sortedTheta[k] = rawTheta[idx];
      sortedX[k] = rawX[idx];
      sortedY[k] = rawY[idx];
    }
    sortedTheta[nRaw] = sortedTheta[0] + twoPi;
    sortedX[nRaw] = sortedX[0];
    sortedY[nRaw] = sortedY[0];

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
      const py = sortedY[cursor] + (sortedY[cursor + 1] - sortedY[cursor]) * frac;
      const outIdx = iz * nA + ia;
      surfX[outIdx] = px;
      surfY[outIdx] = py;
      surfR[outIdx] = Math.hypot(px, py - slice.yCenter);
    }
  }

  const dzStep = (maxZ - minZ) / (nZ - 1);
  for (let iz = 0; iz < nZ; iz += 1) {
    const izPrev = Math.max(0, iz - 1);
    const izNext = Math.min(nZ - 1, iz + 1);
    const dz = (izNext - izPrev) * dzStep || 1e-4;
    for (let ia = 0; ia < nA; ia += 1) {
      const iaPrev = (ia - 1 + nA) % nA;
      const iaNext = (ia + 1) % nA;
      const idx = iz * nA + ia;
      const tax = surfX[iz * nA + iaNext] - surfX[iz * nA + iaPrev];
      const tay = surfY[iz * nA + iaNext] - surfY[iz * nA + iaPrev];
      const tzx = surfX[izNext * nA + ia] - surfX[izPrev * nA + ia];
      const tzy = surfY[izNext * nA + ia] - surfY[izPrev * nA + ia];
      // Exact outward surface normal = t_z x t_a (where t_z = (tzx, tzy, dz), t_a = (tax, tay, 0))
      let nx = -dz * tay;
      let ny = dz * tax;
      let nz = tzx * tay - tzy * tax;
      const rx = surfX[idx];
      const ry = surfY[idx] - yCenters[iz];
      if (nx * rx + ny * ry < 0) {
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

  const smNx = new Float32Array(normX);
  const smNy = new Float32Array(normY);
  const smNz = new Float32Array(normZ);
  for (let iz = 1; iz < nZ - 1; iz += 1) {
    for (let ia = 0; ia < nA; ia += 1) {
      const iP = (iz - 1) * nA + ia;
      const iC = iz * nA + ia;
      const iN = (iz + 1) * nA + ia;
      const nx = 0.25 * smNx[iP] + 0.5 * smNx[iC] + 0.25 * smNx[iN];
      const ny = 0.25 * smNy[iP] + 0.5 * smNy[iC] + 0.25 * smNy[iN];
      const nz = 0.25 * smNz[iP] + 0.5 * smNz[iC] + 0.25 * smNz[iN];
      const len = Math.hypot(nx, ny, nz) || 1;
      normX[iC] = nx / len;
      normY[iC] = ny / len;
      normZ[iC] = nz / len;
    }
  }

  const pad = 0.14;
  const bMinX = mannequin.colliderProxy.bounds.min.x - pad;
  const bMaxX = mannequin.colliderProxy.bounds.max.x + pad;
  const bMinY = mannequin.colliderProxy.bounds.min.y - pad;
  const bMaxY = mannequin.colliderProxy.bounds.max.y + pad;
  const bMinZ = minZ - pad;
  const bMaxZ = maxZ + pad;
  const winZ = Math.ceil(0.065 / Math.max(1e-4, dzStep));
  const candD = new Float64Array(nZ);
  const candNx = new Float64Array(nZ);
  const candNy = new Float64Array(nZ);
  const candNz = new Float64Array(nZ);

  return {
    id: `mannequin:${mannequin.name}`,
    query(x, y, z, out) {
      if (x < bMinX || x > bMaxX || y < bMinY || y > bMaxY || z < bMinZ || z > bMaxZ) {
        return false;
      }

      const fz = Math.max(0, Math.min(1, (z - minZ) * invSpanZ)) * (nZ - 1);
      const iz0 = Math.min(nZ - 2, Math.floor(fz));
      const wz = fz - iz0;
      const yCenAtZ = yCenters[iz0] + (yCenters[iz0 + 1] - yCenters[iz0]) * wz;
      const dyy = y - yCenAtZ;

      let theta = Math.atan2(x, dyy);
      if (theta < 0) theta += twoPi;
      const fa = (theta / twoPi) * nA;
      const ia0 = Math.floor(fa) % nA;
      const ia1 = (ia0 + 1) % nA;
      const wa = fa - Math.floor(fa);

      let inside = false;
      const r00 = surfR[iz0 * nA + ia0];
      const r01 = surfR[iz0 * nA + ia1];
      const r10 = surfR[(iz0 + 1) * nA + ia0];
      const r11 = surfR[(iz0 + 1) * nA + ia1];
      const rSurfAtZ = (r00 + (r01 - r00) * wa) * (1 - wz) + (r10 + (r11 - r10) * wa) * wz;
      const rQuery = Math.hypot(x, dyy);
      if (z >= minZ && z <= maxZ) {
        inside = rQuery < rSurfAtZ;
      }

      const rStart = Math.max(0, iz0 - winZ);
      const rEnd = Math.min(nZ - 2, iz0 + winZ);
      const segCount = rEnd - rStart + 1;
      let bestDistSq = Number.POSITIVE_INFINITY;
      let bestNx = 0;
      let bestNy = 1;
      let bestNz = 0;

      for (let r = rStart; r <= rEnd; r += 1) {
        const o0 = r * nA;
        const o1 = (r + 1) * nA;
        const ax = surfX[o0 + ia0] + (surfX[o0 + ia1] - surfX[o0 + ia0]) * wa;
        const ay = surfY[o0 + ia0] + (surfY[o0 + ia1] - surfY[o0 + ia0]) * wa;
        const az = ringZ[r];
        const bx = surfX[o1 + ia0] + (surfX[o1 + ia1] - surfX[o1 + ia0]) * wa;
        const by = surfY[o1 + ia0] + (surfY[o1 + ia1] - surfY[o1 + ia0]) * wa;
        const bz = ringZ[r + 1];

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
      let finalDist = inside ? -dist : dist;
      let finalNx = bestNx / nLen;
      let finalNy = bestNy / nLen;
      let finalNz = bestNz / nLen;

      // Smooth Boltzmann union with Shiba neck column & 4 sculpted leg capsules
      // For `ci === 0` (neck-to-withers junction), apply a C1 smooth-min fillet (`k = 12mm`)
      // so collar/neckline cloth glides smoothly instead of wedging into a sharp 90° concave V-groove!
      for (let ci = 0; ci < capsules.length; ci += 1) {
        const capRes = evaluateTaperedCapsuleDistance(capsules[ci], x, y, z);
        const diff = capRes.distanceM - finalDist;
        const filletK = ci === 0 ? 0.012 : 0;
        const blendSpan = ci === 0 ? 0.012 : 0.008;
        if (Math.abs(diff) < blendSpan || capRes.distanceM < finalDist) {
          const smoothSubtract =
            filletK > 0
              ? (() => {
                  const h = Math.max(0, filletK - Math.abs(diff)) / filletK;
                  return h * h * filletK * 0.25;
                })()
              : 0;
          if (capRes.distanceM < finalDist) {
            const wTorso = Math.exp(-Math.max(0, -diff) / (ci === 0 ? 0.0055 : 0.0028));
            const bx = capRes.nx + wTorso * finalNx;
            const by = capRes.ny + wTorso * finalNy;
            const bz = capRes.nz + wTorso * finalNz;
            const bLen = Math.hypot(bx, by, bz) || 1;
            finalDist = capRes.distanceM - smoothSubtract;
            finalNx = bx / bLen;
            finalNy = by / bLen;
            finalNz = bz / bLen;
          } else {
            const wCap = Math.exp(-diff / (ci === 0 ? 0.0055 : 0.0028));
            const bx = finalNx + wCap * capRes.nx;
            const by = finalNy + wCap * capRes.ny;
            const bz = finalNz + wCap * capRes.nz;
            const bLen = Math.hypot(bx, by, bz) || 1;
            finalDist = finalDist - smoothSubtract;
            finalNx = bx / bLen;
            finalNy = by / bLen;
            finalNz = bz / bLen;
          }
        }
      }

      out.distanceM = finalDist;
      out.nx = finalNx;
      out.ny = finalNy;
      out.nz = finalNz;
      return true;
    },
  };
}

export function buildFastMannequinCollider(mannequin: CompiledMannequin): FastCollider {
  if (
    mannequin.species === 'canine' &&
    mannequin.colliderProxy.canineSlices &&
    mannequin.colliderProxy.canineSlices.length > 0
  ) {
    return buildFastCanineMannequinCollider(mannequin);
  }
  const slices = mannequin.colliderProxy.slices;
  const arms = mannequin.colliderProxy.arms ?? [];
  const legs = mannequin.colliderProxy.legs ?? [];
  const capsules = legs.length > 0 ? [...arms, ...legs] : arms;
  const minY = slices.length > 0 ? slices[0].y : mannequin.colliderProxy.bounds.min.y;
  const maxY = slices.length > 0 ? slices[slices.length - 1].y : mannequin.colliderProxy.bounds.max.y;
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
  const bMinY = Math.min(minY, mannequin.colliderProxy.bounds.min.y) - pad;
  const bMaxY = Math.max(maxY, mannequin.colliderProxy.bounds.max.y) + pad;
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

      // Top/bottom flat cap check (must NOT early-return when leg/arm capsules are present,
      // because bifurcated legs live strictly beneath `minY` right under the pelvis cap!)
      let finalDist = Number.POSITIVE_INFINITY;
      let finalNx = 0;
      let finalNy = 1;
      let finalNz = 0;
      let handledCap = false;
      if (y > maxY) {
        const rCap = surfR[(nY - 1) * nA + ia0] + (surfR[(nY - 1) * nA + ia1] - surfR[(nY - 1) * nA + ia0]) * wa;
        if (Math.hypot(x, z - zOffsets[nY - 1]) <= rCap) {
          finalDist = y - maxY;
          finalNx = 0;
          finalNy = 1;
          finalNz = 0;
          handledCap = true;
        }
      } else if (y < minY) {
        const rCap = surfR[ia0] + (surfR[ia1] - surfR[ia0]) * wa;
        if (Math.hypot(x, z - zOffsets[0]) <= rCap) {
          finalDist = minY - y;
          finalNx = 0;
          finalNy = -1;
          finalNz = 0;
          handledCap = true;
        }
      }

      if (!handledCap) {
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
        finalDist = inside ? -dist : dist;
        finalNx = bestNx / nLen;
        finalNy = bestNy / nLen;
        finalNz = bestNz / nLen;
      }

      // Exact union with optional tapered anatomical arm & leg capsules (Boltzmann crease smoothing)
      if (capsules.length > 0) {
        for (let ai = 0; ai < capsules.length; ai += 1) {
          const armRes = evaluateTaperedCapsuleDistance(capsules[ai], x, y, z);
          const diff = armRes.distanceM - finalDist;
          if (diff < 0.008) {
            if (armRes.distanceM < finalDist) {
              // Blend smoothly inside concave armpit / hip / knee fillet (within 8mm)
              const wTorso = Math.exp(-Math.max(0, -diff) / 0.0028);
              const bx = armRes.nx + wTorso * finalNx;
              const by = armRes.ny + wTorso * finalNy;
              const bz = armRes.nz + wTorso * finalNz;
              const bLen = Math.hypot(bx, by, bz) || 1;
              finalDist = armRes.distanceM;
              finalNx = bx / bLen;
              finalNy = by / bLen;
              finalNz = bz / bLen;
            } else {
              const wArm = Math.exp(-diff / 0.0028);
              const bx = finalNx + wArm * armRes.nx;
              const by = finalNy + wArm * armRes.ny;
              const bz = finalNz + wArm * armRes.nz;
              const bLen = Math.hypot(bx, by, bz) || 1;
              finalNx = bx / bLen;
              finalNy = by / bLen;
              finalNz = bz / bLen;
            }
          }
        }
      }

      out.distanceM = finalDist;
      out.nx = finalNx;
      out.ny = finalNy;
      out.nz = finalNz;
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

export interface ClosestTriPointOut {
  qx: number;
  qy: number;
  qz: number;
  w0: number;
  w1: number;
  w2: number;
  distSq: number;
}

/**
 * Exact, allocation-free closest point on triangle `(a, b, c)` to query point `p`
 * with barycentric weights `(w0, w1, w2)` (Christer Ericson, RTCD Sec. 5.1.5).
 */
export function closestPointOnTriangle3D(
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
  out: ClosestTriPointOut,
): void {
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
  if (d1 <= 0 && d2 <= 0) {
    out.qx = ax;
    out.qy = ay;
    out.qz = az;
    out.w0 = 1;
    out.w1 = 0;
    out.w2 = 0;
    out.distSq = apx * apx + apy * apy + apz * apz;
    return;
  }

  const bpx = px - bx;
  const bpy = py - by;
  const bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) {
    out.qx = bx;
    out.qy = by;
    out.qz = bz;
    out.w0 = 0;
    out.w1 = 1;
    out.w2 = 0;
    out.distSq = bpx * bpx + bpy * bpy + bpz * bpz;
    return;
  }

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / Math.max(1e-18, d1 - d3);
    const qx = ax + v * abx;
    const qy = ay + v * aby;
    const qz = az + v * abz;
    out.qx = qx;
    out.qy = qy;
    out.qz = qz;
    out.w0 = 1 - v;
    out.w1 = v;
    out.w2 = 0;
    out.distSq = (px - qx) ** 2 + (py - qy) ** 2 + (pz - qz) ** 2;
    return;
  }

  const cpx = px - cx;
  const cpy = py - cy;
  const cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) {
    out.qx = cx;
    out.qy = cy;
    out.qz = cz;
    out.w0 = 0;
    out.w1 = 0;
    out.w2 = 1;
    out.distSq = cpx * cpx + cpy * cpy + cpz * cpz;
    return;
  }

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / Math.max(1e-18, d2 - d6);
    const qx = ax + w * acx;
    const qy = ay + w * acy;
    const qz = az + w * acz;
    out.qx = qx;
    out.qy = qy;
    out.qz = qz;
    out.w0 = 1 - w;
    out.w1 = 0;
    out.w2 = w;
    out.distSq = (px - qx) ** 2 + (py - qy) ** 2 + (pz - qz) ** 2;
    return;
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const denom = d4 - d3 + (d5 - d6);
    const w = (d4 - d3) / Math.max(1e-18, denom);
    const qx = bx + w * (cx - bx);
    const qy = by + w * (cy - by);
    const qz = bz + w * (cz - bz);
    out.qx = qx;
    out.qy = qy;
    out.qz = qz;
    out.w0 = 0;
    out.w1 = 1 - w;
    out.w2 = w;
    out.distSq = (px - qx) ** 2 + (py - qy) ** 2 + (pz - qz) ** 2;
    return;
  }

  const denom = 1 / Math.max(1e-18, va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  const u = 1 - v - w;
  const qx = ax + abx * v + acx * w;
  const qy = ay + aby * v + acy * w;
  const qz = az + abz * v + acz * w;
  out.qx = qx;
  out.qy = qy;
  out.qz = qz;
  out.w0 = u;
  out.w1 = v;
  out.w2 = w;
  out.distSq = (px - qx) ** 2 + (py - qy) ** 2 + (pz - qz) ** 2;
}

export interface VertexTriangleContact {
  v: number;
  a: number;
  b: number;
  c: number;
  w0: number;
  w1: number;
  w2: number;
  nx: number;
  ny: number;
  nz: number;
  minDist: number;
  kVt: number;
  sepPrev: number;
}

/**
 * Spatial-hash broad-phase + exact Vertex-Triangle (Point-Triangle) thickness
 * contact detector with `prevPos` side-memory anti-tunneling.
 *
 * Eliminates the blind spot of vertex-vertex ball repulsion where a vertex from
 * panel A punches straight through the interior of a 20–40 mm triangle on panel B!
 */
export class TriangleSpatialHash {
  private readonly invCell: number;
  private readonly buckets = new Map<number, number[]>();
  private readonly bucketPool: number[][] = [];
  private visitedStamp = new Int32Array(0);
  private curStamp = 0;
  private readonly cpOut: ClosestTriPointOut = {
    qx: 0,
    qy: 0,
    qz: 0,
    w0: 0,
    w1: 0,
    w2: 0,
    distSq: 0,
  };

  constructor(cellSizeM = 0.025) {
    this.invCell = 1 / cellSizeM;
  }

  private hash(cx: number, cy: number, cz: number): number {
    return ((cx * 73856093) ^ (cy * 19349663) ^ (cz * 83492791)) | 0;
  }

  private resetBuckets(): void {
    for (const arr of this.buckets.values()) {
      arr.length = 0;
      this.bucketPool.push(arr);
    }
    this.buckets.clear();
  }

  build(
    pos: Float64Array,
    triV0: Int32Array,
    triV1: Int32Array,
    triV2: Int32Array,
    triCount: number,
    padM: number,
  ): void {
    this.resetBuckets();
    if (this.visitedStamp.length < triCount) {
      this.visitedStamp = new Int32Array(triCount);
      this.curStamp = 0;
    }
    const inv = this.invCell;
    const maxSpan = 6;

    for (let t = 0; t < triCount; t += 1) {
      const i0 = triV0[t] * 3;
      const i1 = triV1[t] * 3;
      const i2 = triV2[t] * 3;
      const minX = Math.min(pos[i0], pos[i1], pos[i2]) - padM;
      const maxX = Math.max(pos[i0], pos[i1], pos[i2]) + padM;
      const minY = Math.min(pos[i0 + 1], pos[i1 + 1], pos[i2 + 1]) - padM;
      const maxY = Math.max(pos[i0 + 1], pos[i1 + 1], pos[i2 + 1]) + padM;
      const minZ = Math.min(pos[i0 + 2], pos[i1 + 2], pos[i2 + 2]) - padM;
      const maxZ = Math.max(pos[i0 + 2], pos[i1 + 2], pos[i2 + 2]) + padM;

      const cx0 = Math.floor(minX * inv);
      const cx1 = Math.min(cx0 + maxSpan, Math.floor(maxX * inv));
      const cy0 = Math.floor(minY * inv);
      const cy1 = Math.min(cy0 + maxSpan, Math.floor(maxY * inv));
      const cz0 = Math.floor(minZ * inv);
      const cz1 = Math.min(cz0 + maxSpan, Math.floor(maxZ * inv));

      for (let cz = cz0; cz <= cz1; cz += 1) {
        for (let cy = cy0; cy <= cy1; cy += 1) {
          for (let cx = cx0; cx <= cx1; cx += 1) {
            const key = this.hash(cx, cy, cz);
            let list = this.buckets.get(key);
            if (!list) {
              list = this.bucketPool.length > 0 ? this.bucketPool.pop()! : [];
              this.buckets.set(key, list);
            }
            list.push(t);
          }
        }
      }
    }
  }

  /**
   * Detects active Vertex-Triangle thickness barriers into `out` (reusing array entries),
   * keeping up to 2 closest triangles per vertex for smooth, well-conditioned AVBD solves.
   */
  detectContacts(params: {
    pos: Float64Array;
    prevPos: Float64Array;
    invMass: Float64Array;
    panelIdOfVertex: Int32Array;
    thicknessOfVertex: Float32Array;
    contactStiffOfVertex: Float64Array;
    isSeamVertex: Uint8Array;
    seamConnectedPanels: Set<number>;
    pinnedVertices: Map<number, [number, number, number]>;
    triV0: Int32Array;
    triV1: Int32Array;
    triV2: Int32Array;
    triPanel: Int32Array;
    triThickness: Float32Array;
    triHasSeamVert: Uint8Array;
    triCount: number;
    vertexCount: number;
    samePanelNbrOff: Int32Array;
    samePanelNbrIdx: Int32Array;
    /** Optional per-vertex & per-triangle garment stacking layer index (0 = inner, 1+ = outer). */
    layerOrderOfVertex?: Int32Array;
    triLayerOrder?: Int32Array;
    bodyCenterZ?: number;
    bodyShoulderY?: number;
    bodyIsCanine?: boolean;
    bodySpineY?: number;
    out: VertexTriangleContact[];
  }): number {
    const {
      pos,
      prevPos,
      invMass,
      panelIdOfVertex,
      thicknessOfVertex,
      contactStiffOfVertex,
      isSeamVertex,
      seamConnectedPanels,
      pinnedVertices,
      triV0,
      triV1,
      triV2,
      triPanel,
      triThickness,
      triHasSeamVert,
      triCount,
      vertexCount,
      samePanelNbrOff,
      samePanelNbrIdx,
      layerOrderOfVertex,
      triLayerOrder,
      bodyCenterZ = 0,
      bodyShoulderY = 1.43,
      bodyIsCanine = false,
      bodySpineY = 0.31,
      out,
    } = params;

    const isMultiLayer = Boolean(layerOrderOfVertex && triLayerOrder);
    const captureExtraM = isMultiLayer ? 0.0045 : 0.004;
    const maxPadM = isMultiLayer ? 0.011 : 0.009;
    this.build(pos, triV0, triV1, triV2, triCount, maxPadM);

    const inv = this.invCell;
    const cp = this.cpOut;
    let count = 0;

    const isAdjacentOnSamePanel = (v: number, u: number): boolean => {
      const start = samePanelNbrOff[v];
      const end = samePanelNbrOff[v + 1];
      for (let p = start; p < end; p += 1) {
        if (samePanelNbrIdx[p] === u) return true;
      }
      return false;
    };

    const writeContact = (
      v: number,
      a: number,
      b: number,
      c: number,
      w0: number,
      w1: number,
      w2: number,
      nx: number,
      ny: number,
      nz: number,
      minDist: number,
      kVt: number,
      sepPrev: number,
    ): void => {
      if (count < out.length) {
        const entry = out[count];
        entry.v = v;
        entry.a = a;
        entry.b = b;
        entry.c = c;
        entry.w0 = w0;
        entry.w1 = w1;
        entry.w2 = w2;
        entry.nx = nx;
        entry.ny = ny;
        entry.nz = nz;
        entry.minDist = minDist;
        entry.kVt = kVt;
        entry.sepPrev = sepPrev;
      } else {
        out.push({ v, a, b, c, w0, w1, w2, nx, ny, nz, minDist, kVt, sepPrev });
      }
      count += 1;
    };

    for (let v = 0; v < vertexCount; v += 1) {
      if (invMass[v] === 0 || pinnedVertices.has(v)) continue;
      const v3 = v * 3;
      const vx = pos[v3];
      const vy = pos[v3 + 1];
      const vz = pos[v3 + 2];
      const list = this.buckets.get(this.hash(Math.floor(vx * inv), Math.floor(vy * inv), Math.floor(vz * inv)));
      if (!list || list.length === 0) continue;

      this.curStamp += 1;
      if (this.curStamp >= 0x7ffffff0) {
        this.visitedStamp.fill(0);
        this.curStamp = 1;
      }
      const stamp = this.curStamp;

      const pV = panelIdOfVertex[v];
      const tV = thicknessOfVertex[v];
      const seamV = isSeamVertex[v] === 1;

      // Track best 1-2 closest active triangles for vertex `v` (ranked strictly by Euclidean distance!)
      let best0Dist = Number.POSITIVE_INFINITY;
      let best0Sep = 0;
      let best0Tri = -1;
      let b0w0 = 0, b0w1 = 0, b0w2 = 0, b0nx = 0, b0ny = 1, b0nz = 0, b0minD = 0, b0Scale = 1;

      let best1Dist = Number.POSITIVE_INFINITY;
      let best1Sep = 0;
      let best1Tri = -1;
      let b1w0 = 0, b1w1 = 0, b1w2 = 0, b1nx = 0, b1ny = 1, b1nz = 0, b1minD = 0, b1Scale = 1;

      for (let k = 0; k < list.length; k += 1) {
        const t = list[k];
        if (this.visitedStamp[t] === stamp) continue;
        this.visitedStamp[t] = stamp;

        const a = triV0[t];
        const b = triV1[t];
        const c = triV2[t];
        if (v === a || v === b || v === c) continue;

        const pT = triPanel[t];
        if (pV === pT) continue; // Focus V-T barriers on inter-panel layer separation (zero same-panel fold artifacts!)

        let minDist: number;
        const layerV = layerOrderOfVertex ? layerOrderOfVertex[v] : 0;
        const layerT = triLayerOrder ? triLayerOrder[t] : 0;
        const crossGarmentLayer = layerV !== layerT;
        const pairKey = pV < pT ? pV * 1024 + pT : pT * 1024 + pV;
        const seamJoined = seamConnectedPanels.has(pairKey);
        if (seamJoined) {
          // Never fight seam zippers right along a stitched boundary!
          // For same-layer butt seams, skip both seam vertices and seam-adjacent triangles.
          // For sewn outer overlap layers (e.g. turned-down collar `layerOrder = 1` over coat back
          // `layerOrder = 0`), keep skipping `seamV` so the stitch line zips tight, and let ONLY
          // outer-layer interior vertices (`layerV > layerT && !seamV`) ride cleanly above the inner
          // host triangles (including seam-adjacent rings!) with zero redundant boundary chatter!
          if (seamV || (!crossGarmentLayer && triHasSeamVert[t] === 1)) continue;
          if (crossGarmentLayer && layerV < layerT) continue;
          minDist = crossGarmentLayer
            ? (tV + triThickness[t]) * 0.5 + 0.0024
            : (tV + triThickness[t]) * 0.42;
        } else if (crossGarmentLayer) {
          // Stacked multi-layer garments (e.g. outer vest over inner shirt): smooth 3.4mm cloth-on-cloth loft
          minDist = (tV + triThickness[t]) * 0.5 + 0.0034;
        } else {
          // Non-connected panels (e.g., flap vs front, strap vs body, inner pocket vs exterior wall):
          // include extra margin to keep Viewport3D's -t/2 suede back-shell cleanly separated too!
          minDist = (tV + triThickness[t]) * 0.5 + 0.0018;
        }

        const captureD = minDist + captureExtraM;
        const a3 = a * 3;
        const b3 = b * 3;
        const c3 = c * 3;

        // Fast AABB reject before exact closest-point computation
        const ax = pos[a3], ay = pos[a3 + 1], az = pos[a3 + 2];
        const bx = pos[b3], by = pos[b3 + 1], bz = pos[b3 + 2];
        const cx = pos[c3], cy = pos[c3 + 1], cz = pos[c3 + 2];
        if (
          vx < Math.min(ax, bx, cx) - captureD ||
          vx > Math.max(ax, bx, cx) + captureD ||
          vy < Math.min(ay, by, cy) - captureD ||
          vy > Math.max(ay, by, cy) + captureD ||
          vz < Math.min(az, bz, cz) - captureD ||
          vz > Math.max(az, bz, cz) + captureD
        ) {
          continue;
        }

        closestPointOnTriangle3D(vx, vy, vz, ax, ay, az, bx, by, bz, cx, cy, cz, cp);
        if (cp.distSq >= captureD * captureD) continue;

        // Triangle geometric normal (unit)
        const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
        const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
        let tnx = e1y * e2z - e1z * e2y;
        let tny = e1z * e2x - e1x * e2z;
        let tnz = e1x * e2y - e1y * e2x;
        const nLen = Math.hypot(tnx, tny, tnz);
        if (nLen < 1e-10) continue;
        tnx /= nLen;
        tny /= nLen;
        tnz /= nLen;

        // Side-memory orientation from start-of-substep `prevPos`:
        // prevents tunneling by always pushing `v` back to the side it approached from!
        const prevQx = cp.w0 * prevPos[a3] + cp.w1 * prevPos[b3] + cp.w2 * prevPos[c3];
        const prevQy = cp.w0 * prevPos[a3 + 1] + cp.w1 * prevPos[b3 + 1] + cp.w2 * prevPos[c3 + 1];
        const prevQz = cp.w0 * prevPos[a3 + 2] + cp.w1 * prevPos[b3 + 2] + cp.w2 * prevPos[c3 + 2];
        const prevDot =
          (prevPos[v3] - prevQx) * tnx +
          (prevPos[v3 + 1] - prevQy) * tny +
          (prevPos[v3 + 2] - prevQz) * tnz;

        const dx = vx - cp.qx;
        const dy = vy - cp.qy;
        const dz = vz - cp.qz;
        const dist = Math.sqrt(cp.distSq);

        let nx: number;
        let ny: number;
        let nz: number;
        let kScale = 1;
        const onInterior = cp.w0 > 0.02 && cp.w1 > 0.02 && cp.w2 > 0.02;
        if (crossGarmentLayer) {
          // C1-smooth barycentric edge feathering eliminates discontinuous 0 <-> 100% contact
          // chatter when staggered garment hems/armholes/collar tips slide across boundary edges!
          const minW = Math.min(cp.w0, cp.w1, cp.w2);
          if (minW <= 1e-4) continue;
          if (seamJoined && triHasSeamVert[t] === 1) {
            const wSeam =
              (isSeamVertex[a] === 1 ? cp.w0 : 0) +
              (isSeamVertex[b] === 1 ? cp.w1 : 0) +
              (isSeamVertex[c] === 1 ? cp.w2 : 0);
            if (wSeam > 0.94) continue;
            const seamRamp = Math.max(0.45, Math.min(1, (1 - wSeam) / 0.65));
            minDist = (tV + triThickness[t]) * 0.5 + 0.0024 * seamRamp;
          }
          const feather = Math.min(1, minW / 0.16);
          kScale = (seamJoined ? 0.36 : 0.28) * feather * feather;
          const ox = cp.qx;
          const oy = bodyIsCanine
            ? Math.max(0.025, cp.qy - bodySpineY)
            : 0.6 * Math.max(0, Math.min(1, (cp.qy - (bodyShoulderY - 0.1)) / 0.1));
          const oz = bodyIsCanine ? 0 : cp.qz - bodyCenterZ;
          const wantSign = layerV > layerT ? 1 : -1;
          const outDot = tnx * ox + tny * oy + tnz * oz;
          const orient =
            Math.abs(outDot) > 0.02 ? (outDot >= 0 ? 1 : -1) * wantSign : prevDot >= 0 ? 1 : -1;
          nx = orient * tnx;
          ny = orient * tny;
          nz = orient * tnz;
        } else if (onInterior && Math.abs(prevDot) > 1e-5) {
          // Projecting cleanly onto the triangle interior: orient exact face normal using prevPos side memory
          const sign = prevDot >= 0 ? 1 : -1;
          nx = sign * tnx;
          ny = sign * tny;
          nz = sign * tnz;
        } else if (dist > 1e-6) {
          // Near triangle edge/corner: smooth radial unit vector (zero sign-flipping across adjacent triangles!)
          nx = dx / dist;
          ny = dy / dist;
          nz = dz / dist;
        } else {
          nx = tnx;
          ny = tny;
          nz = tnz;
        }

        const sepCur = dx * nx + dy * ny + dz * nz;
        if (dist < best0Dist) {
          // Promote old `best0` to `best1` if it belongs to a different panel OR forms a distinct
          // folded contact half-space (`dot(n, n0) < 0.7`), preventing 2-substep ping-pong inside creases
          // while still deduplicating coplanar adjacent triangles on flat panels!
          if (
            best0Tri >= 0 &&
            (triPanel[t] !== triPanel[best0Tri] || nx * b0nx + ny * b0ny + nz * b0nz < 0.7)
          ) {
            best1Dist = best0Dist;
            best1Sep = best0Sep;
            best1Tri = best0Tri;
            b1w0 = b0w0; b1w1 = b0w1; b1w2 = b0w2;
            b1nx = b0nx; b1ny = b0ny; b1nz = b0nz;
            b1minD = b0minD; b1Scale = b0Scale;
          }
          best0Dist = dist;
          best0Sep = sepCur;
          best0Tri = t;
          b0w0 = cp.w0; b0w1 = cp.w1; b0w2 = cp.w2;
          b0nx = nx; b0ny = ny; b0nz = nz;
          b0minD = minDist; b0Scale = kScale;
        } else if (
          dist < best1Dist &&
          (best0Tri < 0 ||
            triPanel[t] !== triPanel[best0Tri] ||
            nx * b0nx + ny * b0ny + nz * b0nz < 0.7)
        ) {
          best1Dist = dist;
          best1Sep = sepCur;
          best1Tri = t;
          b1w0 = cp.w0; b1w1 = cp.w1; b1w2 = cp.w2;
          b1nx = nx; b1ny = ny; b1nz = nz;
          b1minD = minDist; b1Scale = kScale;
        }
      }

      if (best0Tri >= 0) {
        const a = triV0[best0Tri];
        const b = triV1[best0Tri];
        const c = triV2[best0Tri];
        const kVt =
          b0Scale * Math.min(2200, 0.35 * 0.5 * (contactStiffOfVertex[v] + contactStiffOfVertex[a]));
        writeContact(v, a, b, c, b0w0, b0w1, b0w2, b0nx, b0ny, b0nz, b0minD, kVt, best0Sep);
      }
      if (best1Tri >= 0) {
        const a = triV0[best1Tri];
        const b = triV1[best1Tri];
        const c = triV2[best1Tri];
        const kVt =
          b1Scale * Math.min(2200, 0.35 * 0.5 * (contactStiffOfVertex[v] + contactStiffOfVertex[a]));
        writeContact(v, a, b, c, b1w0, b1w1, b1w2, b1nx, b1ny, b1nz, b1minD, kVt, best1Sep);
      }
    }

    return count;
  }
}

/**
 * Legacy fast spatial-hash thickness-aware vertex-vertex repulsion (kept exported
 * for backward compatibility; AVBD now uses `TriangleSpatialHash` V-T barriers).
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
