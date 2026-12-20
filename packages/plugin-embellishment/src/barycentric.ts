import type { PanelMesh3D } from '@lunarstitch/core';
import type { BarycentricAttachment, SurfaceFrame3D } from './types.ts';

/**
 * Finds the containing triangle (or nearest clamped boundary triangle) in `panelMesh.panelCoordsMm`
 * for panel-local 2D coordinates `(localXMm, localYMm)`.
 */
export function findBarycentricAttachment(
  panelMesh: PanelMesh3D,
  localXMm: number,
  localYMm: number,
): BarycentricAttachment | null {
  const coords = panelMesh.panelCoordsMm;
  const idx = panelMesh.indices;
  const triCount = Math.floor(idx.length / 3);
  if (triCount === 0 || coords.length === 0) return null;

  let bestTri = -1;
  let bestW0 = 1;
  let bestW1 = 0;
  let bestW2 = 0;
  let bestDistSq = Number.POSITIVE_INFINITY;

  for (let t = 0; t < triCount; t += 1) {
    const v0 = idx[t * 3];
    const v1 = idx[t * 3 + 1];
    const v2 = idx[t * 3 + 2];
    const x0 = coords[v0 * 2];
    const y0 = coords[v0 * 2 + 1];
    const x1 = coords[v1 * 2];
    const y1 = coords[v1 * 2 + 1];
    const x2 = coords[v2 * 2];
    const y2 = coords[v2 * 2 + 1];

    const minX = Math.min(x0, x1, x2);
    const maxX = Math.max(x0, x1, x2);
    const minY = Math.min(y0, y1, y2);
    const maxY = Math.max(y0, y1, y2);
    const dxBox = localXMm < minX ? minX - localXMm : localXMm > maxX ? localXMm - maxX : 0;
    const dyBox = localYMm < minY ? minY - localYMm : localYMm > maxY ? localYMm - maxY : 0;
    if (dxBox * dxBox + dyBox * dyBox > bestDistSq) continue;

    const d00 = (x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0);
    const d01 = (x1 - x0) * (x2 - x0) + (y1 - y0) * (y2 - y0);
    const d11 = (x2 - x0) * (x2 - x0) + (y2 - y0) * (y2 - y0);
    const d20 = (localXMm - x0) * (x1 - x0) + (localYMm - y0) * (y1 - y0);
    const d21 = (localXMm - x0) * (x2 - x0) + (localYMm - y0) * (y2 - y0);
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
      return {
        panelName: panelMesh.panelName,
        triangleIndex: t,
        vertexIndices: [v0, v1, v2],
        weights: [c0 / s, c1 / s, c2 / s],
        distMm: 0,
      };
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
    const d2 = (localXMm - cx) * (localXMm - cx) + (localYMm - cy) * (localYMm - cy);
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestTri = t;
      bestW0 = nb0;
      bestW1 = nb1;
      bestW2 = nb2;
    }
  }

  if (bestTri < 0) return null;
  return {
    panelName: panelMesh.panelName,
    triangleIndex: bestTri,
    vertexIndices: [idx[bestTri * 3], idx[bestTri * 3 + 1], idx[bestTri * 3 + 2]],
    weights: [bestW0, bestW1, bestW2],
    distMm: Math.sqrt(bestDistSq),
  };
}

export interface EvaluateSurfaceFrameOptions {
  /** Optional precomputed smooth per-vertex normals for `panelMesh` (same length as `positions`). */
  smoothNormals?: ArrayLike<number>;
  /** Reference center used to guarantee the ornament's `+Z` faces outward away from mannequin or bag interior. */
  outwardRef?:
    | {
        kind: 'cylindrical-torso';
        centerZ: number;
      }
    | {
        kind: 'cylindrical-spine';
        centerY: number;
      }
    | {
        kind: 'radial-point';
        point: [number, number, number];
      };
  /** Mount on opposite (lining/interior) face of the panel. */
  flipSide?: boolean;
  /** In-plane rotation around outward normal in degrees. */
  rotationDeg?: number;
  /** Outward surface offset in millimeters (e.g., half leather thickness + clearance). */
  liftMm?: number;
}

function norm3(x: number, y: number, z: number): [number, number, number] {
  const l = Math.hypot(x, y, z);
  if (l < 1e-12) return [0, 0, 1];
  return [x / l, y / l, z / l];
}

function cross3(
  a: [number, number, number],
  b: [number, number, number],
): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot3(a: [number, number, number], b: [number, number, number]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * Evaluates a grainline-aligned, right-handed orthonormal 3D frame `(tangentU, bitangentV, normal)`
 * anchored to a deforming cloth/leather `PanelMesh3D` via barycentric coordinates.
 *
 * Because `tangentU` and `bitangentV` are computed from the 2D-to-3D triangle Jacobian
 * (`dP/du`, `dP/dv`), `rotationDeg = 0` always keeps badges and bows upright relative to
 * the authored 2D pattern grainline, regardless of CDT triangle orientation!
 */
export function evaluateSurfaceFrame(
  panelMesh: PanelMesh3D,
  attachment: BarycentricAttachment,
  options: EvaluateSurfaceFrameOptions = {},
): SurfaceFrame3D {
  const pos = panelMesh.positions;
  const coords = panelMesh.panelCoordsMm;
  const [i0, i1, i2] = attachment.vertexIndices;
  const [w0, w1, w2] = attachment.weights;

  const p0x = pos[i0 * 3];
  const p0y = pos[i0 * 3 + 1];
  const p0z = pos[i0 * 3 + 2];
  const p1x = pos[i1 * 3];
  const p1y = pos[i1 * 3 + 1];
  const p1z = pos[i1 * 3 + 2];
  const p2x = pos[i2 * 3];
  const p2y = pos[i2 * 3 + 1];
  const p2z = pos[i2 * 3 + 2];

  const ox = w0 * p0x + w1 * p1x + w2 * p2x;
  const oy = w0 * p0y + w1 * p1y + w2 * p2y;
  const oz = w0 * p0z + w1 * p1z + w2 * p2z;

  // Triangle 3D edges
  const e1: [number, number, number] = [p1x - p0x, p1y - p0y, p1z - p0z];
  const e2: [number, number, number] = [p2x - p0x, p2y - p0y, p2z - p0z];

  // Smooth vertex-interpolated normal if provided; otherwise geometric triangle normal
  let n: [number, number, number];
  const sn = options.smoothNormals;
  if (sn && i2 * 3 + 2 < sn.length) {
    const nx = w0 * sn[i0 * 3] + w1 * sn[i1 * 3] + w2 * sn[i2 * 3];
    const ny = w0 * sn[i0 * 3 + 1] + w1 * sn[i1 * 3 + 1] + w2 * sn[i2 * 3 + 1];
    const nz = w0 * sn[i0 * 3 + 2] + w1 * sn[i1 * 3 + 2] + w2 * sn[i2 * 3 + 2];
    n = Math.hypot(nx, ny, nz) > 1e-8 ? norm3(nx, ny, nz) : norm3(...cross3(e1, e2));
  } else {
    n = norm3(...cross3(e1, e2));
  }

  // Guarantee outward orientation away from mannequin torso, canine spine, or bag interior
  if (options.outwardRef) {
    if (options.outwardRef.kind === 'cylindrical-torso') {
      const dotOut = n[0] * ox + n[2] * (oz - options.outwardRef.centerZ);
      if (dotOut < 0) n = [-n[0], -n[1], -n[2]];
    } else if (options.outwardRef.kind === 'cylindrical-spine') {
      const dotOut = n[0] * ox + n[1] * (oy - options.outwardRef.centerY);
      if (dotOut < 0) n = [-n[0], -n[1], -n[2]];
    } else {
      const [rx, ry, rz] = options.outwardRef.point;
      const dotOut = n[0] * (ox - rx) + n[1] * (oy - ry) + n[2] * (oz - rz);
      if (dotOut < 0) n = [-n[0], -n[1], -n[2]];
    }
  }
  if (options.flipSide) {
    n = [-n[0], -n[1], -n[2]];
  }

  // Compute pattern-aligned 2D->3D Jacobian tangent (`dP/du`, `dP/dv`) so +Y is pattern-up!
  const du1 = coords[i1 * 2] - coords[i0 * 2];
  const dv1 = coords[i1 * 2 + 1] - coords[i0 * 2 + 1];
  const du2 = coords[i2 * 2] - coords[i0 * 2];
  const dv2 = coords[i2 * 2 + 1] - coords[i0 * 2 + 1];
  const det = du1 * dv2 - du2 * dv1;

  let rawV: [number, number, number];
  if (Math.abs(det) > 1e-10) {
    const invDet = 1 / det;
    // dP/dv corresponds to pattern +Y (vertical grainline UP!)
    rawV = [
      (-du2 * e1[0] + du1 * e2[0]) * invDet,
      (-du2 * e1[1] + du1 * e2[1]) * invDet,
      (-du2 * e1[2] + du1 * e2[2]) * invDet,
    ];
  } else {
    rawV = [0, 1, 0];
  }

  // Project rawV onto tangent plane orthogonal to outward normal `n`
  const vDotN = dot3(rawV, n);
  let bitangentV: [number, number, number] = [
    rawV[0] - vDotN * n[0],
    rawV[1] - vDotN * n[1],
    rawV[2] - vDotN * n[2],
  ];
  if (Math.hypot(bitangentV[0], bitangentV[1], bitangentV[2]) < 1e-8) {
    // Fallback if grainline is parallel to normal
    const fallback: [number, number, number] = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const fn = dot3(fallback, n);
    bitangentV = norm3(fallback[0] - fn * n[0], fallback[1] - fn * n[1], fallback[2] - fn * n[2]);
  } else {
    bitangentV = norm3(bitangentV[0], bitangentV[1], bitangentV[2]);
  }

  // Right-handed orthonormal basis: tangentU = bitangentV x normal (so tangentU x bitangentV == normal)
  let tangentU = norm3(...cross3(bitangentV, n));
  bitangentV = norm3(...cross3(n, tangentU));

  // Apply user in-plane rotation around outward normal `n`
  const rotDeg = options.rotationDeg ?? 0;
  if (Math.abs(rotDeg) > 1e-6) {
    const rad = (rotDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    const rotU: [number, number, number] = [
      tangentU[0] * c + bitangentV[0] * s,
      tangentU[1] * c + bitangentV[1] * s,
      tangentU[2] * c + bitangentV[2] * s,
    ];
    const rotV: [number, number, number] = [
      -tangentU[0] * s + bitangentV[0] * c,
      -tangentU[1] * s + bitangentV[1] * c,
      -tangentU[2] * s + bitangentV[2] * c,
    ];
    tangentU = norm3(...rotU);
    bitangentV = norm3(...rotV);
  }

  const liftM = (options.liftMm ?? 0) * 0.001;
  return {
    origin: [ox + n[0] * liftM, oy + n[1] * liftM, oz + n[2] * liftM],
    tangentU,
    bitangentV,
    normal: n,
  };
}
