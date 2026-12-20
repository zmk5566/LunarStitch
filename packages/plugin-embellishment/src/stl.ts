import type { OrnamentGeometryData } from './types.ts';

function isAsciiStl(bytes: Uint8Array): boolean {
  if (bytes.byteLength >= 84) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const triCount = view.getUint32(80, true);
    if (84 + triCount * 50 === bytes.byteLength) return false;
  }
  const head = new TextDecoder().decode(bytes.subarray(0, Math.min(256, bytes.byteLength)));
  return head.trimStart().startsWith('solid') && head.includes('facet');
}

function parseBinaryStlRaw(bytes: Uint8Array): number[] {
  if (bytes.byteLength < 84) return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const triCount = view.getUint32(80, true);
  const maxTris = Math.min(triCount, Math.floor((bytes.byteLength - 84) / 50));
  const out = new Array<number>(maxTris * 9);
  let ptr = 0;
  for (let i = 0; i < maxTris; i += 1) {
    const base = 84 + i * 50 + 12; // skip 12-byte normal
    for (let v = 0; v < 9; v += 1) {
      out[ptr++] = view.getFloat32(base + v * 4, true);
    }
  }
  return out;
}

function parseAsciiStlRaw(bytes: Uint8Array): number[] {
  const text = new TextDecoder().decode(bytes);
  const out: number[] = [];
  const vertexRe =
    /vertex\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)/g;
  let match: RegExpExecArray | null;
  while ((match = vertexRe.exec(text)) !== null) {
    out.push(Number(match[1]), Number(match[2]), Number(match[3]));
  }
  return out;
}

/**
 * Normalizes raw non-indexed triangle coordinates into LunarStitch's canonical
 * surface-mounted ornament space:
 * - Centered in X and Y (`[-w/2, w/2]`, `[-h/2, h/2]`)
 * - Back mounting plane resting cleanly at `z = 0`, relief protruding along `+Z`
 * - Isotropically scaled so `max(spanX, spanY) === 1.0`
 */
export function normalizeRawTrianglesToOrnament(
  rawCoords: ArrayLike<number>,
  label = 'ornament',
  smoothAngleDeg = 42,
): OrnamentGeometryData {
  const triCount = Math.floor(rawCoords.length / 9);
  if (triCount <= 0) {
    throw new Error(`Ornament geometry '${label}' contains no valid triangles.`);
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;

  const usableLen = triCount * 9;
  for (let i = 0; i < usableLen; i += 3) {
    const x = rawCoords[i];
    const y = rawCoords[i + 1];
    const z = rawCoords[i + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  const spanX = Math.max(0, maxX - minX);
  const spanY = Math.max(0, maxY - minY);
  const spanZ = Math.max(0, maxZ - minZ);
  const faceSpan = Math.max(spanX, spanY, 1e-6);
  const invScale = 1 / faceSpan;
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;

  const positions = new Float32Array(usableLen);
  for (let i = 0; i < usableLen; i += 3) {
    positions[i] = (rawCoords[i] - cx) * invScale;
    positions[i + 1] = (rawCoords[i + 1] - cy) * invScale;
    positions[i + 2] = (rawCoords[i + 2] - minZ) * invScale;
  }

  const normals = computeCreasedNormals(positions, smoothAngleDeg);
  return {
    positions,
    normals,
    triangleCount: triCount,
    normalizedBounds: {
      width: Number((spanX * invScale).toFixed(4)),
      height: Number((spanY * invScale).toFixed(4)),
      depth: Number((spanZ * invScale).toFixed(4)),
    },
  };
}

/**
 * Computes crease-preserving vertex normals so beveled edges stay sharp while curved
 * petals, crescents, and ribbon loops shade smoothly.
 */
export function computeCreasedNormals(
  positions: Float32Array,
  smoothAngleDeg = 42,
): Float32Array {
  const triCount = Math.floor(positions.length / 9);
  const faceNormals = new Float32Array(triCount * 3);
  const bucket = new Map<string, number[]>();
  const keyOf = (x: number, y: number, z: number) =>
    `${Math.round(x * 2000)},${Math.round(y * 2000)},${Math.round(z * 2000)}`;

  for (let t = 0; t < triCount; t += 1) {
    const b = t * 9;
    const ax = positions[b + 3] - positions[b];
    const ay = positions[b + 4] - positions[b + 1];
    const az = positions[b + 5] - positions[b + 2];
    const bx = positions[b + 6] - positions[b];
    const by = positions[b + 7] - positions[b + 1];
    const bz = positions[b + 8] - positions[b + 2];
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    const len = Math.hypot(nx, ny, nz) || 1;
    faceNormals[t * 3] = nx / len;
    faceNormals[t * 3 + 1] = ny / len;
    faceNormals[t * 3 + 2] = nz / len;

    for (let k = 0; k < 3; k += 1) {
      const vo = b + k * 3;
      const key = keyOf(positions[vo], positions[vo + 1], positions[vo + 2]);
      let list = bucket.get(key);
      if (!list) {
        list = [];
        bucket.set(key, list);
      }
      list.push(t);
    }
  }

  const cosThresh = Math.cos((smoothAngleDeg * Math.PI) / 180);
  const normals = new Float32Array(positions.length);

  for (let t = 0; t < triCount; t += 1) {
    const fnx = faceNormals[t * 3];
    const fny = faceNormals[t * 3 + 1];
    const fnz = faceNormals[t * 3 + 2];
    const b = t * 9;

    for (let k = 0; k < 3; k += 1) {
      const vo = b + k * 3;
      const key = keyOf(positions[vo], positions[vo + 1], positions[vo + 2]);
      const adj = bucket.get(key);
      let sx = fnx;
      let sy = fny;
      let sz = fnz;
      if (adj && adj.length > 1) {
        for (let j = 0; j < adj.length; j += 1) {
          const ot = adj[j];
          if (ot === t) continue;
          const onx = faceNormals[ot * 3];
          const ony = faceNormals[ot * 3 + 1];
          const onz = faceNormals[ot * 3 + 2];
          if (fnx * onx + fny * ony + fnz * onz >= cosThresh) {
            sx += onx;
            sy += ony;
            sz += onz;
          }
        }
      }
      const len = Math.hypot(sx, sy, sz) || 1;
      normals[vo] = sx / len;
      normals[vo + 1] = sy / len;
      normals[vo + 2] = sz / len;
    }
  }

  return normals;
}

/**
 * Parses an ASCII or Binary `.stl` buffer into normalized canonical ornament geometry
 * centered on XY with its mounting back plane at `z = 0`.
 */
export function parseStlToNormalizedGeometry(
  bytes: Uint8Array,
  label = 'uploaded.stl',
): OrnamentGeometryData {
  const raw = isAsciiStl(bytes) ? parseAsciiStlRaw(bytes) : parseBinaryStlRaw(bytes);
  return normalizeRawTrianglesToOrnament(raw, label, 38);
}

/**
 * Serializes any normalized ornament geometry into a standards-compliant 3D-printable
 * Binary STL (`Uint8Array`) scaled to exact physical millimeters (`sizeMm`).
 */
export function serializeGeometryToBinaryStl(
  geo: OrnamentGeometryData,
  sizeMm: number,
  headerLabel = 'LunarStitch Ornament',
): Uint8Array {
  const scaleMm = Math.max(1, sizeMm);
  const triCount = geo.triangleCount;
  const buffer = new ArrayBuffer(84 + triCount * 50);
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  const headerText = `LunarStitch v2 STL | ${headerLabel} | ${scaleMm.toFixed(1)}mm`.slice(0, 79);
  for (let i = 0; i < headerText.length; i += 1) {
    bytes[i] = headerText.charCodeAt(i) & 0x7f;
  }
  view.setUint32(80, triCount, true);

  const pos = geo.positions;
  for (let t = 0; t < triCount; t += 1) {
    const b = t * 9;
    const x0 = pos[b] * scaleMm;
    const y0 = pos[b + 1] * scaleMm;
    const z0 = pos[b + 2] * scaleMm;
    const x1 = pos[b + 3] * scaleMm;
    const y1 = pos[b + 4] * scaleMm;
    const z1 = pos[b + 5] * scaleMm;
    const x2 = pos[b + 6] * scaleMm;
    const y2 = pos[b + 7] * scaleMm;
    const z2 = pos[b + 8] * scaleMm;

    const ax = x1 - x0;
    const ay = y1 - y0;
    const az = z1 - z0;
    const bx = x2 - x0;
    const by = y2 - y0;
    const bz = z2 - z0;
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    const nLen = Math.hypot(nx, ny, nz) || 1;

    const off = 84 + t * 50;
    view.setFloat32(off, nx / nLen, true);
    view.setFloat32(off + 4, ny / nLen, true);
    view.setFloat32(off + 8, nz / nLen, true);

    view.setFloat32(off + 12, x0, true);
    view.setFloat32(off + 16, y0, true);
    view.setFloat32(off + 20, z0, true);

    view.setFloat32(off + 24, x1, true);
    view.setFloat32(off + 28, y1, true);
    view.setFloat32(off + 32, z1, true);

    view.setFloat32(off + 36, x2, true);
    view.setFloat32(off + 40, y2, true);
    view.setFloat32(off + 44, z2, true);

    view.setUint16(off + 48, 0, true);
  }

  return bytes;
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += B64_CHARS[(triple >> 18) & 63];
    out += B64_CHARS[(triple >> 12) & 63];
    out += has1 ? B64_CHARS[(triple >> 6) & 63] : '=';
    out += has2 ? B64_CHARS[triple & 63] : '=';
  }
  return out;
}

export function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/[^A-Za-z0-9+/=]/g, '');
  const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const outLen = Math.max(0, Math.floor((clean.length * 3) / 4) - pad);
  const out = new Uint8Array(outLen);
  let ptr = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64_CHARS.indexOf(clean[i]);
    const c1 = B64_CHARS.indexOf(clean[i + 1]);
    const c2 = clean[i + 2] === '=' ? 0 : B64_CHARS.indexOf(clean[i + 2]);
    const c3 = clean[i + 3] === '=' ? 0 : B64_CHARS.indexOf(clean[i + 3]);
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (ptr < outLen) out[ptr++] = (triple >> 16) & 255;
    if (ptr < outLen) out[ptr++] = (triple >> 8) & 255;
    if (ptr < outLen) out[ptr++] = triple & 255;
  }
  return out;
}
