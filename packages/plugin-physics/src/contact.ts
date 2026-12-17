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
 * High-speed polar-table analytical Mannequin SDF collider.
 *
 * Pre-samples the sculpted superellipse + bust-mound mannequin surface into a
 * 64x96 (height x angle) table with exact surface points and outward normals,
 * enabling ~15 ns/vertex O(1) bilinear queries inside XPBD substeps while
 * accurately modeling bust mounds, shoulder slope, and waist curvature.
 */
export function buildFastMannequinCollider(mannequin: CompiledMannequin): FastCollider {
  const slices = mannequin.colliderProxy.slices;
  const minY = mannequin.colliderProxy.bounds.min.y;
  const maxY = mannequin.colliderProxy.bounds.max.y;
  const nY = 96;
  const nA = 128;
  const invSpanY = 1 / Math.max(1e-6, maxY - minY);
  const twoPi = Math.PI * 2;

  // Per (iy, ia): surface radius from (0, y, zOffset), zOffset, surface (sx, sz), outward normal (nx, ny, nz)
  const zOffsets = new Float32Array(nY);
  const surfX = new Float32Array(nY * nA);
  const surfZ = new Float32Array(nY * nA);
  const surfR = new Float32Array(nY * nA);
  const normX = new Float32Array(nY * nA);
  const normY = new Float32Array(nY * nA);
  const normZ = new Float32Array(nY * nA);

  for (let iy = 0; iy < nY; iy += 1) {
    const y = minY + (iy / (nY - 1)) * (maxY - minY);
    const slice = interpolateSlice(slices, y);
    zOffsets[iy] = slice.zOffset;
    for (let ia = 0; ia < nA; ia += 1) {
      const theta = (ia / nA) * twoPi;
      const p = sampleMannequinRingPoint(slice, theta);
      const idx = iy * nA + ia;
      surfX[idx] = p.x;
      surfZ[idx] = p.z;
      surfR[idx] = Math.hypot(p.x, p.z - slice.zOffset);
    }
  }

  // Compute smooth outward normals from cross product of circumferential and vertical tangents
  const dyStep = (maxY - minY) / (nY - 1);
  for (let iy = 0; iy < nY; iy += 1) {
    const iyPrev = Math.max(0, iy - 1);
    const iyNext = Math.min(nY - 1, iy + 1);
    const dy = (iyNext - iyPrev) * dyStep || 1e-4;
    for (let ia = 0; ia < nA; ia += 1) {
      const iaPrev = (ia - 1 + nA) % nA;
      const iaNext = (ia + 1) % nA;
      const idx = iy * nA + ia;

      // Tangent along +theta
      const tax = surfX[iy * nA + iaNext] - surfX[iy * nA + iaPrev];
      const taz = surfZ[iy * nA + iaNext] - surfZ[iy * nA + iaPrev];
      // Tangent along +y
      const tyx = surfX[iyNext * nA + ia] - surfX[iyPrev * nA + ia];
      const tyz = surfZ[iyNext * nA + ia] - surfZ[iyPrev * nA + ia];

      // Cross product t_y x t_theta
      let nx = dy * taz;
      let ny = tyz * tax - tyx * taz;
      let nz = -dy * tax;

      // Ensure outward orientation (positive dot with radial vector from center axis)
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

  // Broad-phase AABB padding (12 cm)
  const pad = 0.12;
  const bMinX = mannequin.colliderProxy.bounds.min.x - pad;
  const bMaxX = mannequin.colliderProxy.bounds.max.x + pad;
  const bMinY = minY - pad;
  const bMaxY = maxY + pad;
  const bMinZ = mannequin.colliderProxy.bounds.min.z - pad;
  const bMaxZ = mannequin.colliderProxy.bounds.max.z + pad;

  return {
    id: `mannequin:${mannequin.name}`,
    query(x, y, z, out) {
      if (x < bMinX || x > bMaxX || y < bMinY || y > bMaxY || z < bMinZ || z > bMaxZ) {
        return false;
      }

      const fy = Math.max(0, Math.min(1, (y - minY) * invSpanY)) * (nY - 1);
      const iy0 = Math.min(nY - 2, Math.floor(fy));
      const iy1 = iy0 + 1;
      const wy = fy - iy0;

      const zOff = zOffsets[iy0] + (zOffsets[iy1] - zOffsets[iy0]) * wy;
      const dz = z - zOff;
      let theta = Math.atan2(x, dz);
      if (theta < 0) theta += twoPi;
      const fa = (theta / twoPi) * nA;
      const ia0 = Math.floor(fa) % nA;
      const ia1 = (ia0 + 1) % nA;
      const wa = fa - Math.floor(fa);

      const i00 = iy0 * nA + ia0;
      const i01 = iy0 * nA + ia1;
      const i10 = iy1 * nA + ia0;
      const i11 = iy1 * nA + ia1;

      const bilerp = (arr: Float32Array) => {
        const v0 = arr[i00] + (arr[i01] - arr[i00]) * wa;
        const v1 = arr[i10] + (arr[i11] - arr[i10]) * wa;
        return v0 + (v1 - v0) * wy;
      };

      const sx = bilerp(surfX);
      const sz = bilerp(surfZ);
      const rSurf = bilerp(surfR);
      let nx = bilerp(normX);
      let ny = bilerp(normY);
      let nz = bilerp(normZ);
      const nLen = Math.hypot(nx, ny, nz) || 1;
      nx /= nLen;
      ny /= nLen;
      nz /= nLen;

      const rQuery = Math.hypot(x, dz);
      const clampedY = Math.max(minY, Math.min(maxY, y));
      // Signed projection onto exact outward surface normal (accurate across sloped shoulders!)
      const dx = x - sx;
      const dy = y - clampedY;
      const dsz = z - sz;
      let dist = dx * nx + dy * ny + dsz * nz;

      // Top/bottom cap safety for vertices directly over neck finial or below hip cut
      if (y > maxY) {
        if (rQuery < rSurf) {
          out.distanceM = y - maxY;
          out.nx = 0;
          out.ny = 1;
          out.nz = 0;
          return true;
        }
        dist = Math.hypot(Math.max(0, rQuery - rSurf), y - maxY);
      } else if (y < minY) {
        if (rQuery < rSurf) {
          out.distanceM = minY - y;
          out.nx = 0;
          out.ny = -1;
          out.nz = 0;
          return true;
        }
        dist = Math.hypot(Math.max(0, rQuery - rSurf), minY - y);
      } else if (rQuery < rSurf && dist > 0) {
        // Guard against steep-slope sign ambiguity strictly inside ring
        dist = -(rSurf - rQuery);
      }

      out.distanceM = dist;
      out.nx = nx;
      out.ny = ny;
      out.nz = nz;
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
