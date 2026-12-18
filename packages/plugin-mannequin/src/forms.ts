import type {
  CompiledSupportForm,
  SupportFormDynamicsMode,
  SupportFormMesh,
} from '@lunarstitch/core';

/**
 * Generates a smooth, beveled rounded-box support form mesh & exact analytical SDF
 * collider (e.g., a MacBook 13 payload inside a leather sleeve, or a rigid case insert).
 */
export function generateRoundedBoxForm(options: {
  name: string;
  label?: string;
  widthMm: number;
  heightMm: number;
  depthMm: number;
  radiusMm?: number;
  baseY?: number; // bottom Y in meters (default 0.012m inside seam margin)
  centerZ?: number; // center Z offset in meters (default 0)
  dynamics?: SupportFormDynamicsMode;
  massKg?: number;
}): CompiledSupportForm {
  const wM = options.widthMm * 0.001;
  const hM = options.heightMm * 0.001;
  const dM = options.depthMm * 0.001;
  const rM = Math.min((options.radiusMm ?? 6) * 0.001, wM * 0.45, hM * 0.45, dM * 0.45);
  const baseY = options.baseY ?? 0.012;
  const centerY = baseY + hM / 2;
  const centerZ = options.centerZ ?? 0;

  const mesh = buildBeveledBoxMesh(wM, hM, dM, rM, [0, centerY, centerZ]);
  return {
    name: options.name,
    label: options.label ?? `${options.name} (${Math.round(options.widthMm)}×${Math.round(options.heightMm)}×${Math.round(options.depthMm)}mm)`,
    kind: 'rounded_box',
    sourceMode: 'parametric',
    ...(options.dynamics ? { dynamics: options.dynamics } : {}),
    ...(options.massKg !== undefined ? { massKg: options.massKg } : {}),
    dimensionsMm: {
      width: options.widthMm,
      height: options.heightMm,
      depth: options.depthMm,
      radius: options.radiusMm ?? 6,
    },
    mesh,
    collider: {
      kind: 'rounded-box-sdf',
      center: [0, centerY, centerZ],
      halfExtents: [wM / 2, hM / 2, dM / 2],
      radius: rM,
      bounds: {
        min: { x: -wM / 2, y: baseY, z: centerZ - dM / 2 },
        max: { x: wM / 2, y: baseY + hM, z: centerZ + dM / 2 },
      },
    },
  };
}

/**
 * Generates a tapered prism bag form / wooden shaping mold with exact analytical SDF.
 */
export function generateTaperedBoxForm(options: {
  name: string;
  label?: string;
  widthMm: number;
  heightMm: number;
  bottomDepthMm: number;
  topDepthMm: number;
  radiusMm?: number;
  baseY?: number;
  centerZ?: number;
  dynamics?: SupportFormDynamicsMode;
  massKg?: number;
}): CompiledSupportForm {
  const wM = options.widthMm * 0.001;
  const hM = options.heightMm * 0.001;
  const botDM = options.bottomDepthMm * 0.001;
  const topDM = options.topDepthMm * 0.001;
  const rM = Math.min((options.radiusMm ?? 6) * 0.001, wM * 0.3, hM * 0.3, topDM * 0.3);
  const baseY = options.baseY ?? 0.006;
  const centerY = baseY + hM / 2;
  const centerZ = options.centerZ ?? 0;

  const mesh = buildTaperedPrismMesh(wM, hM, botDM, topDM, [0, centerY, centerZ]);
  const maxD = Math.max(botDM, topDM);
  return {
    name: options.name,
    label: options.label ?? `${options.name} (tapered form)`,
    kind: 'tapered_box',
    sourceMode: 'parametric',
    ...(options.dynamics ? { dynamics: options.dynamics } : {}),
    ...(options.massKg !== undefined ? { massKg: options.massKg } : {}),
    dimensionsMm: {
      width: options.widthMm,
      height: options.heightMm,
      depth: options.bottomDepthMm,
      radius: options.radiusMm ?? 6,
    },
    mesh,
    collider: {
      kind: 'tapered-box-sdf',
      center: [0, centerY, centerZ],
      bottomHalfExtents: [wM / 2, botDM / 2],
      topHalfExtents: [wM / 2, topDM / 2],
      height: hM,
      radius: rM,
      bounds: {
        min: { x: -wM / 2, y: baseY, z: centerZ - maxD / 2 },
        max: { x: wM / 2, y: baseY + hM, z: centerZ + maxD / 2 },
      },
    },
  };
}

/**
 * Pure-TypeScript ASCII & Binary STL parser for external bag payloads / lasts / molds.
 * Auto-scales millimeter STL files (`maxDim > 5`) to meters and sits bottom at `baseY`.
 */
export function parseStlForm(
  bytes: Uint8Array,
  options: {
    name: string;
    vfsPath?: string;
    label?: string;
    baseY?: number;
    scaleOverride?: number;
    dynamics?: SupportFormDynamicsMode;
    massKg?: number;
  },
): CompiledSupportForm {
  const rawPositions = isAsciiStl(bytes) ? parseAsciiStl(bytes) : parseBinaryStl(bytes);
  if (rawPositions.length < 9) {
    throw new Error(`STL '${options.name}' contains no valid triangles`);
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < rawPositions.length; i += 3) {
    const x = rawPositions[i];
    const y = rawPositions[i + 1];
    const z = rawPositions[i + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const spanZ = maxZ - minZ;
  const maxSpan = Math.max(spanX, spanY, spanZ, 1e-6);
  // Most CAD STLs are exported in mm (> 5 units); scale cleanly to meters
  const scale = options.scaleOverride ?? (maxSpan > 5 ? 0.001 : 1);
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const baseY = options.baseY ?? 0.008;

  const vCount = rawPositions.length / 3;
  const positions = new Array<number>(rawPositions.length);
  const normals = new Array<number>(rawPositions.length);
  const indices = new Array<number>(vCount);

  for (let i = 0; i < vCount; i += 1) {
    positions[i * 3] = (rawPositions[i * 3] - cx) * scale;
    positions[i * 3 + 1] = (rawPositions[i * 3 + 1] - minY) * scale + baseY;
    positions[i * 3 + 2] = (rawPositions[i * 3 + 2] - cz) * scale;
    indices[i] = i;
  }

  for (let t = 0; t < vCount; t += 3) {
    const a = t * 3;
    const b = (t + 1) * 3;
    const c = (t + 2) * 3;
    const e1x = positions[b] - positions[a];
    const e1y = positions[b + 1] - positions[a + 1];
    const e1z = positions[b + 2] - positions[a + 2];
    const e2x = positions[c] - positions[a];
    const e2y = positions[c + 1] - positions[a + 1];
    const e2z = positions[c + 2] - positions[a + 2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz) || 1;
    for (const k of [a, b, c]) {
      normals[k] = nx / len;
      normals[k + 1] = ny / len;
      normals[k + 2] = nz / len;
    }
  }

  const widthM = spanX * scale;
  const heightM = spanY * scale;
  const depthM = spanZ * scale;

  return {
    name: options.name,
    label: options.label ?? `${options.name} (STL · ${Math.round(widthM * 1000)}×${Math.round(heightM * 1000)}×${Math.round(depthM * 1000)}mm)`,
    kind: 'stl_mesh',
    sourceMode: 'vfs-stl',
    ...(options.dynamics ? { dynamics: options.dynamics } : {}),
    ...(options.massKg !== undefined ? { massKg: options.massKg } : {}),
    dimensionsMm: {
      width: Number((widthM * 1000).toFixed(1)),
      height: Number((heightM * 1000).toFixed(1)),
      depth: Number((depthM * 1000).toFixed(1)),
    },
    ...(options.vfsPath ? { externalAsset: { vfsPath: options.vfsPath, format: 'stl' as const } } : {}),
    mesh: { positions, normals, indices },
    collider: {
      kind: 'stl-mesh',
      triangleCount: Math.floor(vCount / 3),
      bounds: {
        min: { x: -widthM / 2, y: baseY, z: -depthM / 2 },
        max: { x: widthM / 2, y: baseY + heightM, z: depthM / 2 },
      },
    },
  };
}

/**
 * Returns a copy of `form` translated along +Y by `dyM` (meters) and/or with overridden dynamics mode.
 */
export function transformSupportForm(
  form: CompiledSupportForm,
  options: { dyM?: number; dynamicsOverride?: SupportFormDynamicsMode },
): CompiledSupportForm {
  const dy = options.dyM ?? 0;
  const dynamics = options.dynamicsOverride ?? form.dynamics;
  if (Math.abs(dy) < 1e-9 && dynamics === form.dynamics) return form;

  const positions =
    Math.abs(dy) < 1e-9
      ? form.mesh.positions
      : form.mesh.positions.map((v, i) => (i % 3 === 1 ? v + dy : v));

  const shiftBounds = (b: CompiledSupportForm['collider']['bounds']) => ({
    min: { x: b.min.x, y: b.min.y + dy, z: b.min.z },
    max: { x: b.max.x, y: b.max.y + dy, z: b.max.z },
  });

  const c = form.collider;
  const nextCollider =
    c.kind === 'rounded-box-sdf'
      ? {
          ...c,
          center: [c.center[0], c.center[1] + dy, c.center[2]] as [number, number, number],
          bounds: shiftBounds(c.bounds),
        }
      : c.kind === 'tapered-box-sdf'
        ? {
            ...c,
            center: [c.center[0], c.center[1] + dy, c.center[2]] as [number, number, number],
            bounds: shiftBounds(c.bounds),
          }
        : {
            ...c,
            bounds: shiftBounds(c.bounds),
          };

  return {
    ...form,
    ...(dynamics ? { dynamics } : {}),
    mesh: {
      ...form.mesh,
      positions,
    },
    collider: nextCollider,
  };
}

function isAsciiStl(bytes: Uint8Array): boolean {
  if (bytes.byteLength >= 84) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const triCount = view.getUint32(80, true);
    if (84 + triCount * 50 === bytes.byteLength) return false;
  }
  const head = new TextDecoder().decode(bytes.subarray(0, Math.min(256, bytes.byteLength)));
  return head.trimStart().startsWith('solid') && head.includes('facet');
}

function parseBinaryStl(bytes: Uint8Array): number[] {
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

function parseAsciiStl(bytes: Uint8Array): number[] {
  const text = new TextDecoder().decode(bytes);
  const out: number[] = [];
  const vertexRe = /vertex\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)/g;
  let match: RegExpExecArray | null;
  while ((match = vertexRe.exec(text)) !== null) {
    out.push(Number(match[1]), Number(match[2]), Number(match[3]));
  }
  return out;
}

/**
 * Builds a clean rounded-edge box mesh via subdivided cube projection onto
 * the rounded-box superellipsoid surface (watertight, crisp chamfered highlights).
 */
function buildBeveledBoxMesh(
  width: number,
  height: number,
  depth: number,
  radius: number,
  center: [number, number, number],
): SupportFormMesh {
  const hx = width / 2;
  const hy = height / 2;
  const hz = depth / 2;
  const r = Math.min(radius, hx * 0.45, hy * 0.45, hz * 0.45);
  const ix = Math.max(0, hx - r);
  const iy = Math.max(0, hy - r);
  const iz = Math.max(0, hz - r);

  const segs = 10;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  const faces: Array<{
    axis: [number, number, number];
    uAxis: [number, number, number];
    vAxis: [number, number, number];
  }> = [
    { axis: [0, 0, 1], uAxis: [1, 0, 0], vAxis: [0, 1, 0] },
    { axis: [0, 0, -1], uAxis: [-1, 0, 0], vAxis: [0, 1, 0] },
    { axis: [1, 0, 0], uAxis: [0, 0, -1], vAxis: [0, 1, 0] },
    { axis: [-1, 0, 0], uAxis: [0, 0, 1], vAxis: [0, 1, 0] },
    { axis: [0, 1, 0], uAxis: [1, 0, 0], vAxis: [0, 0, -1] },
    { axis: [0, -1, 0], uAxis: [1, 0, 0], vAxis: [0, 0, 1] },
  ];

  for (const face of faces) {
    const baseIdx = positions.length / 3;
    for (let iv = 0; iv <= segs; iv += 1) {
      const fv = (iv / segs) * 2 - 1;
      for (let iu = 0; iu <= segs; iu += 1) {
        const fu = (iu / segs) * 2 - 1;
        // Point on outer box
        const bx = (face.axis[0] + face.uAxis[0] * fu + face.vAxis[0] * fv) * hx;
        const by = (face.axis[1] + face.uAxis[1] * fu + face.vAxis[1] * fv) * hy;
        const bz = (face.axis[2] + face.uAxis[2] * fu + face.vAxis[2] * fv) * hz;
        // Clamp to inner core box, then push out by exact radius r -> smooth rounded corners!
        const cx = Math.max(-ix, Math.min(ix, bx));
        const cy = Math.max(-iy, Math.min(iy, by));
        const cz = Math.max(-iz, Math.min(iz, bz));
        let dx = bx - cx;
        let dy = by - cy;
        let dz = bz - cz;
        const dLen = Math.hypot(dx, dy, dz);
        if (dLen > 1e-9) {
          dx /= dLen;
          dy /= dLen;
          dz /= dLen;
        } else {
          dx = face.axis[0];
          dy = face.axis[1];
          dz = face.axis[2];
        }
        positions.push(center[0] + cx + dx * r, center[1] + cy + dy * r, center[2] + cz + dz * r);
        normals.push(dx, dy, dz);
      }
    }
    const stride = segs + 1;
    for (let iv = 0; iv < segs; iv += 1) {
      for (let iu = 0; iu < segs; iu += 1) {
        const a = baseIdx + iv * stride + iu;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        indices.push(a, b, d, a, d, c);
      }
    }
  }

  return { positions, normals, indices };
}

function buildTaperedPrismMesh(
  width: number,
  height: number,
  bottomDepth: number,
  topDepth: number,
  center: [number, number, number],
): SupportFormMesh {
  const hx = width / 2;
  const hy = height / 2;
  const bHz = bottomDepth / 2;
  const tHz = topDepth / 2;
  const [cx, cy, cz] = center;

  const corners: Array<[number, number, number]> = [
    [cx - hx, cy - hy, cz + bHz], // 0: bot front-left
    [cx + hx, cy - hy, cz + bHz], // 1: bot front-right
    [cx + hx, cy - hy, cz - bHz], // 2: bot back-right
    [cx - hx, cy - hy, cz - bHz], // 3: bot back-left
    [cx - hx, cy + hy, cz + tHz], // 4: top front-left
    [cx + hx, cy + hy, cz + tHz], // 5: top front-right
    [cx + hx, cy + hy, cz - tHz], // 6: top back-right
    [cx - hx, cy + hy, cz - tHz], // 7: top back-left
  ];

  const quads: Array<[number, number, number, number]> = [
    [0, 1, 5, 4], // front
    [2, 3, 7, 6], // back
    [1, 2, 6, 5], // right
    [3, 0, 4, 7], // left
    [4, 5, 6, 7], // top
    [3, 2, 1, 0], // bottom
  ];

  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  for (const [i0, i1, i2, i3] of quads) {
    const base = positions.length / 3;
    const p0 = corners[i0];
    const p1 = corners[i1];
    const p2 = corners[i2];
    const p3 = corners[i3];
    const e1x = p1[0] - p0[0];
    const e1y = p1[1] - p0[1];
    const e1z = p1[2] - p0[2];
    const e2x = p2[0] - p0[0];
    const e2y = p2[1] - p0[1];
    const e2z = p2[2] - p0[2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz) || 1;
    for (const p of [p0, p1, p2, p3]) {
      positions.push(p[0], p[1], p[2]);
      normals.push(nx / len, ny / len, nz / len);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { positions, normals, indices };
}
