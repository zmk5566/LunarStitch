import type { Point3D } from '@lunarstitch/core';
import type {
  CanineColliderSlice,
  CompiledMannequin,
  MannequinArmCollider,
  MannequinLandmark,
  MannequinMeasurementsMm,
  MannequinMeshData,
} from './parametric.ts';

export const CANINE_MANNEQUIN_PRESETS: Record<
  string,
  { label: string; measurements: MannequinMeasurementsMm }
> = {
  'dog-s': {
    label: 'Canine Form S (Small · 30 cm back)',
    measurements: {
      height: 300, // withers height
      bust: 400, // chest girth
      underbust: 370,
      waist: 325, // belly tuck waist
      highHip: 350,
      hip: 375,
      shoulderWidth: 118,
      neck: 265,
      torsoLength: 300, // back length (withers to tail base)
      waistToHip: 105,
      armLength: 165,
    },
  },
  'dog-m': {
    label: 'Shiba Inu Form M (41 cm back)',
    measurements: {
      height: 395, // authentic Shiba Inu withers height (~39.5 cm)
      bust: 540, // chest girth (~54 cm)
      underbust: 500,
      waist: 440, // belly tuck waist (~44 cm)
      highHip: 470,
      hip: 500,
      shoulderWidth: 156,
      neck: 350, // neck circumference (~35 cm)
      torsoLength: 410, // back length (~41 cm)
      waistToHip: 145,
      armLength: 215,
    },
  },
  'dog-l': {
    label: 'Canine Form L (Large · 54 cm back)',
    measurements: {
      height: 530,
      bust: 720,
      underbust: 665,
      waist: 590,
      highHip: 630,
      hip: 665,
      shoulderWidth: 205,
      neck: 455,
      torsoLength: 540,
      waistToHip: 190,
      armLength: 290,
    },
  },
};

function solveCanineSemiAxes(
  circumferenceM: number,
  aspectRatioRxOverRy: number,
): { rx: number; ry: number } {
  // Ramanujan ellipse perimeter approximation: C ≈ pi * (3(a+b) - sqrt((3a+b)(a+3b)))
  const k = Math.max(0.45, Math.min(1.4, aspectRatioRxOverRy));
  const denom = Math.PI * (3 * (k + 1) - Math.sqrt((3 * k + 1) * (k + 3)));
  const ry = circumferenceM / Math.max(1e-6, denom);
  return { rx: ry * k, ry };
}

/**
 * Samples a point on a canine torso cross-section ring at angle `theta` in `[-PI, PI]`:
 * - `theta = 0`: top dorsal spine (`+Y`)
 * - `theta = +PI/2`: dog's anatomical left flank (`+X`)
 * - `theta = -PI/2`: dog's anatomical right flank (`-X`)
 * - `theta = ±PI`: ventral belly / sternum (`-Y`)
 */
export function sampleCanineRingPoint(slice: CanineColliderSlice, theta: number): Point3D {
  const s = Math.sin(theta);
  const c = Math.cos(theta);
  const ry = c >= 0 ? slice.ryTop : slice.ryBottom;
  const p = slice.superExp;
  const x = Math.sign(s) * Math.pow(Math.abs(s), 2 / p) * slice.rx;
  const y = slice.yCenter + Math.sign(c) * Math.pow(Math.abs(c), 2 / p) * ry;
  return { x, y, z: slice.z };
}

export function interpolateCanineSlice(
  slices: CanineColliderSlice[],
  z: number,
): CanineColliderSlice {
  if (slices.length === 0) {
    return { z, yCenter: 0.3, rx: 0.07, ryTop: 0.09, ryBottom: 0.09, superExp: 2.1 };
  }
  if (z <= slices[0].z) return slices[0];
  const last = slices[slices.length - 1];
  if (z >= last.z) return last;
  for (let i = 0; i < slices.length - 1; i += 1) {
    const a = slices[i];
    const b = slices[i + 1];
    if (z >= a.z && z <= b.z) {
      const t = (z - a.z) / Math.max(1e-6, b.z - a.z);
      return {
        z,
        yCenter: a.yCenter + (b.yCenter - a.yCenter) * t,
        rx: a.rx + (b.rx - a.rx) * t,
        ryTop: a.ryTop + (b.ryTop - a.ryTop) * t,
        ryBottom: a.ryBottom + (b.ryBottom - a.ryBottom) * t,
        superExp: a.superExp + (b.superExp - a.superExp) * t,
      };
    }
  }
  return last;
}

class MeshAcc {
  readonly positions: number[] = [];
  readonly indices: number[] = [];
  readonly uvs: number[] = [];

  addSphere(
    cx: number,
    cy: number,
    cz: number,
    rx: number,
    ry: number,
    rz: number,
    latSegs = 14,
    lonSegs = 20,
    pitchRad = 0,
    yawRad = 0,
  ): void {
    const base = this.positions.length / 3;
    const cp = Math.cos(pitchRad);
    const sp = Math.sin(pitchRad);
    const cyaw = Math.cos(yawRad);
    const syaw = Math.sin(yawRad);

    for (let i = 0; i <= latSegs; i += 1) {
      const v = i / latSegs;
      const phi = v * Math.PI;
      const sinP = Math.sin(phi);
      const cosP = Math.cos(phi);
      for (let j = 0; j <= lonSegs; j += 1) {
        const u = j / lonSegs;
        const th = u * Math.PI * 2;
        const lx = Math.sin(th) * sinP * rx;
        const ly = cosP * ry;
        const lz = Math.cos(th) * sinP * rz;

        // Pitch around X, then yaw around Y
        const py = ly * cp - lz * sp;
        const pz = ly * sp + lz * cp;
        const wx = lx * cyaw + pz * syaw;
        const wz = -lx * syaw + pz * cyaw;

        this.positions.push(cx + wx, cy + py, cz + wz);
        this.uvs.push(u, v);
      }
    }

    const row = lonSegs + 1;
    for (let i = 0; i < latSegs; i += 1) {
      for (let j = 0; j < lonSegs; j += 1) {
        const a = base + i * row + j;
        const b = a + 1;
        const c = a + row;
        const d = c + 1;
        // Outward winding: (c - a) x (b - a) points radially outward
        this.indices.push(a, c, d, a, d, b);
      }
    }
  }

  /**
   * Smoothly lofts an elliptical tube along a 3D centerline curve with optional end caps.
   */
  addTube(
    samples: Array<{
      center: Point3D;
      rx: number;
      ry: number;
      upHint?: Point3D;
    }>,
    radialSegs = 20,
    capStart = true,
    capEnd = true,
  ): void {
    const n = samples.length;
    if (n < 2) return;
    const base = this.positions.length / 3;

    const tangents: Point3D[] = [];
    for (let i = 0; i < n; i += 1) {
      const prev = samples[Math.max(0, i - 1)].center;
      const next = samples[Math.min(n - 1, i + 1)].center;
      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      const dz = next.z - prev.z;
      const len = Math.hypot(dx, dy, dz) || 1;
      tangents.push({ x: dx / len, y: dy / len, z: dz / len });
    }

    for (let i = 0; i < n; i += 1) {
      const s = samples[i];
      const t = tangents[i];
      const up = s.upHint ?? (Math.abs(t.y) < 0.92 ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: 1 });
      // side = normalize(up x tangent)
      let sx = up.y * t.z - up.z * t.y;
      let sy = up.z * t.x - up.x * t.z;
      let sz = up.x * t.y - up.y * t.x;
      const sLen = Math.hypot(sx, sy, sz) || 1;
      sx /= sLen;
      sy /= sLen;
      sz /= sLen;

      // orthoUp = tangent x side
      const ux = t.y * sz - t.z * sy;
      const uy = t.z * sx - t.x * sz;
      const uz = t.x * sy - t.y * sx;

      const vCoord = i / (n - 1);
      for (let j = 0; j <= radialSegs; j += 1) {
        const uCoord = j / radialSegs;
        const th = uCoord * Math.PI * 2;
        const ct = Math.cos(th);
        const st = Math.sin(th);
        const px = s.center.x + sx * (ct * s.rx) + ux * (st * s.ry);
        const py = s.center.y + sy * (ct * s.rx) + uy * (st * s.ry);
        const pz = s.center.z + sz * (ct * s.rx) + uz * (st * s.ry);
        this.positions.push(px, py, pz);
        this.uvs.push(uCoord, vCoord);
      }
    }

    const row = radialSegs + 1;
    for (let i = 0; i < n - 1; i += 1) {
      for (let j = 0; j < radialSegs; j += 1) {
        const a = base + i * row + j;
        const b = a + 1;
        const c = a + row;
        const d = c + 1;
        // Outward normal: (b - a) x (c - a) = (+theta) x (+tangent) = +radial!
        this.indices.push(a, b, d, a, d, c);
      }
    }

    if (capStart) {
      const cIdx = this.positions.length / 3;
      const s0 = samples[0].center;
      this.positions.push(s0.x, s0.y, s0.z);
      this.uvs.push(0.5, 0);
      for (let j = 0; j < radialSegs; j += 1) {
        this.indices.push(cIdx, base + j + 1, base + j);
      }
    }
    if (capEnd) {
      const cIdx = this.positions.length / 3;
      const sLast = samples[n - 1].center;
      const lastRow = base + (n - 1) * row;
      this.positions.push(sLast.x, sLast.y, sLast.z);
      this.uvs.push(0.5, 1);
      for (let j = 0; j < radialSegs; j += 1) {
        this.indices.push(cIdx, lastRow + j, lastRow + j + 1);
      }
    }
  }

  toMeshData(): MannequinMeshData {
    return {
      positions: this.positions,
      normals: computeSmoothNormalsArray(this.positions, this.indices),
      indices: this.indices,
      uvs: this.uvs,
    };
  }
}

function computeSmoothNormalsArray(positions: number[], indices: number[]): number[] {
  const normals = new Float32Array(positions.length);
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
    for (const idx of [i0, i1, i2]) {
      normals[idx] += nx;
      normals[idx + 1] += ny;
      normals[idx + 2] += nz;
    }
  }
  const out = new Array<number>(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    out[i] = normals[i] / len;
    out[i + 1] = normals[i + 1] / len;
    out[i + 2] = normals[i + 2] / len;
  }
  return out;
}

/**
 * Generates an Atelier Shiba Inu Studio Dog Form (`species: 'canine'`):
 * - Linen-wrapped anatomical Shiba torso (`mesh`) with deep brisket, gently tucked waist, & rounded croup
 * - Sculpted Stockman honey-oak wood head, upright triangular Shiba ears, 4 legs + paws on `y = 0`, & curled Shiba tail
 * - Dark turned walnut nose, eyes, inner-ear accents, & leg-joint collars
 * - Analytical horizontal polar-slice SDF (`canineSlices`) + tapered neck/limb capsules (`canineCapsules`)
 */
export function generateParametricCanineMannequin(options: {
  name: string;
  preset: string;
  overrides?: Partial<MannequinMeasurementsMm>;
  externalAsset?: CompiledMannequin['externalAsset'];
}): CompiledMannequin {
  const baseSpec = CANINE_MANNEQUIN_PRESETS[options.preset] ?? CANINE_MANNEQUIN_PRESETS['dog-m'];
  const m: MannequinMeasurementsMm = {
    ...baseSpec.measurements,
    ...(options.overrides ?? {}),
  };

  const withersH = Math.max(0.22, m.height * 0.001);
  const backLen = Math.max(0.22, m.torsoLength * 0.001);
  const chestCirc = Math.max(0.28, m.bust * 0.001);
  const waistCirc = Math.max(0.22, Math.min(chestCirc * 0.96, m.waist * 0.001));
  const neckCirc = Math.max(0.18, m.neck * 0.001);

  // Authentic Shiba proportions: chest deeper vertically than wide (~0.75 aspect),
  // gently tucked waist, level proud topline.
  const chestAxes = solveCanineSemiAxes(chestCirc, 0.76);
  const waistAxes = solveCanineSemiAxes(waistCirc, 0.78);
  const rumpAxes = solveCanineSemiAxes(chestCirc * 0.87, 0.84);
  const neckBaseAxes = solveCanineSemiAxes(neckCirc * 1.12, 0.82);

  // Spine longitudinal Z landmarks (dog faces +Z, centered around Z=0)
  const zTailBase = -backLen * 0.5;
  const zRumpCap = -backLen * 0.585;
  const zRump = -backLen * 0.36;
  const zWaist = -backLen * 0.14;
  const zMidRib = backLen * 0.10;
  const zChest = backLen * 0.28;
  const zWithers = backLen * 0.48;
  const zBrisketCap = backLen * 0.59;

  // Build smooth horizontal Z-axis cross-section control stations (sorted ascending in Z)
  const keySlices: CanineColliderSlice[] = [
    // Rear rounded croup dome closing the rump cleanly
    {
      z: zRumpCap,
      yCenter: withersH - rumpAxes.ry * 0.96,
      rx: rumpAxes.rx * 0.14,
      ryTop: rumpAxes.ry * 0.14,
      ryBottom: rumpAxes.ry * 0.14,
      superExp: 2.0,
    },
    {
      z: zTailBase - backLen * 0.045,
      yCenter: withersH - rumpAxes.ry * 0.92,
      rx: rumpAxes.rx * 0.62,
      ryTop: rumpAxes.ry * 0.56,
      ryBottom: rumpAxes.ry * 0.62,
      superExp: 2.05,
    },
    {
      z: zTailBase,
      yCenter: withersH - rumpAxes.ry * 0.94,
      rx: rumpAxes.rx * 0.88,
      ryTop: rumpAxes.ry * 0.82,
      ryBottom: rumpAxes.ry * 0.88,
      superExp: 2.1,
    },
    // Rounded croup / hip
    {
      z: zRump,
      yCenter: withersH - rumpAxes.ry * 0.95,
      rx: rumpAxes.rx * 0.96,
      ryTop: rumpAxes.ry * 0.92,
      ryBottom: rumpAxes.ry * 0.94,
      superExp: 2.15,
    },
    // Tucked athletic Shiba waist
    {
      z: zWaist,
      yCenter: withersH - waistAxes.ry * 0.98,
      rx: waistAxes.rx,
      ryTop: waistAxes.ry * 0.92,
      ryBottom: waistAxes.ry * 1.02,
      superExp: 2.08,
    },
    // Expanding ribcage
    {
      z: zMidRib,
      yCenter: withersH - chestAxes.ry * 0.95,
      rx: chestAxes.rx * 0.96,
      ryTop: chestAxes.ry * 0.88,
      ryBottom: chestAxes.ry * 1.04,
      superExp: 2.15,
    },
    // Deepest brisket / chest girth
    {
      z: zChest,
      yCenter: withersH - chestAxes.ry * 0.96,
      rx: chestAxes.rx,
      ryTop: chestAxes.ry * 0.92,
      ryBottom: chestAxes.ry * 1.08,
      superExp: 2.22,
    },
    // Proud withers & front chest shelf (collar base)
    {
      z: zWithers,
      yCenter: withersH - neckBaseAxes.ry * 0.92,
      rx: neckBaseAxes.rx * 0.96,
      ryTop: neckBaseAxes.ry * 0.96,
      ryBottom: chestAxes.ry * 0.92,
      superExp: 2.15,
    },
    // Front brisket rounded dome
    {
      z: zWithers + (zBrisketCap - zWithers) * 0.55,
      yCenter: withersH - chestAxes.ry * 1.04,
      rx: neckBaseAxes.rx * 0.64,
      ryTop: neckBaseAxes.ry * 0.56,
      ryBottom: chestAxes.ry * 0.58,
      superExp: 2.05,
    },
    {
      z: zBrisketCap,
      yCenter: withersH - chestAxes.ry * 1.08,
      rx: neckBaseAxes.rx * 0.14,
      ryTop: neckBaseAxes.ry * 0.14,
      ryBottom: neckBaseAxes.ry * 0.14,
      superExp: 2.0,
    },
  ];

  // Densify smooth Catmull-Rom-like cosine interpolated slices along Z
  const sliceCount = 52;
  const canineSlices: CanineColliderSlice[] = [];
  for (let i = 0; i < sliceCount; i += 1) {
    const t = i / (sliceCount - 1);
    const z = zRumpCap + t * (zBrisketCap - zRumpCap);
    canineSlices.push(interpolateCanineSlice(keySlices, z));
  }

  // 1. Build smooth linen torso mesh (`mesh`) from `canineSlices`
  const radialSegs = 44;
  const torsoPos: number[] = [];
  const torsoUvs: number[] = [];
  const torsoIdx: number[] = [];

  for (let iz = 0; iz < canineSlices.length; iz += 1) {
    const sl = canineSlices[iz];
    const v = iz / (canineSlices.length - 1);
    for (let ia = 0; ia <= radialSegs; ia += 1) {
      const u = ia / radialSegs;
      const theta = -Math.PI + u * Math.PI * 2;
      const pt = sampleCanineRingPoint(sl, theta);
      torsoPos.push(pt.x, pt.y, pt.z);
      torsoUvs.push(u, v);
    }
  }

  const rowLen = radialSegs + 1;
  for (let iz = 0; iz < canineSlices.length - 1; iz += 1) {
    for (let ia = 0; ia < radialSegs; ia += 1) {
      const a = iz * rowLen + ia;
      const b = a + 1;
      const c = a + rowLen;
      const d = c + 1;
      // Check outward winding: +ia increases theta (right -> top -> left), +iz increases Z (+Z).
      // At top (theta=0): dP/dtheta = (+X), dP/dz = (+Z). (+Z) x (+X) = (+Y) outward!
      torsoIdx.push(a, c, d, a, d, b);
    }
  }

  // Seal rear rump cap & front brisket cap cleanly
  const rearCenterIdx = torsoPos.length / 3;
  const slFirst = canineSlices[0];
  torsoPos.push(0, slFirst.yCenter, slFirst.z - 0.002);
  torsoUvs.push(0.5, 0);
  for (let ia = 0; ia < radialSegs; ia += 1) {
    torsoIdx.push(rearCenterIdx, ia, ia + 1);
  }

  const frontCenterIdx = torsoPos.length / 3;
  const slLast = canineSlices[canineSlices.length - 1];
  const lastOff = (canineSlices.length - 1) * rowLen;
  torsoPos.push(0, slLast.yCenter, slLast.z + 0.002);
  torsoUvs.push(0.5, 1);
  for (let ia = 0; ia < radialSegs; ia += 1) {
    torsoIdx.push(frontCenterIdx, lastOff + ia + 1, lastOff + ia);
  }

  const torsoMesh: MannequinMeshData = {
    positions: torsoPos,
    normals: computeSmoothNormalsArray(torsoPos, torsoIdx),
    indices: torsoIdx,
    uvs: torsoUvs,
    torsoIndexCount: torsoIdx.length,
  };

  // 2. Sculpted Stockman Honey-Oak Wood Accents (Shiba Head, Ears, Neck, 4 Legs, Curled Tail)
  const wood = new MeshAcc();
  const darkWood = new MeshAcc();
  const s = backLen / 0.41; // normalized breed scale factor (1.0 for Shiba M)

  // 2a. Compact, alert, muscular Shiba neck column (authentic Shiba Inu proportion!)
  // Visual radii stay strictly inside the neck collider capsule so garments NEVER clip the wooden neck.
  const neckRadiusBase = Math.max(0.038, neckCirc / (2 * Math.PI));
  const neckStart: Point3D = {
    x: 0,
    y: withersH - chestAxes.ry * 0.56,
    z: zWithers - 0.018 * s,
  };
  const neckEnd: Point3D = {
    x: 0,
    y: withersH + 0.048 * s,
    z: zWithers + 0.036 * s,
  };
  const neckSamples = [];
  for (let i = 0; i <= 12; i += 1) {
    const t = i / 12;
    const taper = 0.92 - 0.14 * t + 0.02 * Math.sin(t * Math.PI);
    neckSamples.push({
      center: {
        x: 0,
        y: neckStart.y + (neckEnd.y - neckStart.y) * t,
        z: neckStart.z + (neckEnd.z - neckStart.z) * t,
      },
      rx: neckRadiusBase * taper * 0.94,
      ry: neckRadiusBase * taper * 0.96,
      upHint: { x: 0, y: 1, z: 0 },
    });
  }
  wood.addTube(neckSamples, 24, true, true);

  // 2b. Hand-carved Stockman Wooden Shiba Inu Head: broad fox-like cranium, seamlessly blended cheeks,
  //     tapered snout, and iconic upright triangular Shiba ears!
  const headCenter: Point3D = {
    x: 0,
    y: neckEnd.y + 0.014 * s,
    z: neckEnd.z + 0.02 * s,
  };
  // Smooth neck-to-occiput wooden transition ball
  wood.addSphere(
    0,
    neckEnd.y - 0.002 * s,
    neckEnd.z + 0.002 * s,
    neckRadiusBase * 0.86,
    neckRadiusBase * 0.84,
    neckRadiusBase * 0.88,
    12,
    18,
  );
  // Broad plush Shiba cranium (slightly wider laterally across cheeks for authentic rounded Shiba face)
  wood.addSphere(headCenter.x, headCenter.y, headCenter.z, 0.068 * s, 0.055 * s, 0.064 * s, 16, 22, 0.06, 0);
  // Gently integrated fluffy Shiba cheek fullness (tucked seamlessly into skull volume)
  wood.addSphere(
    -0.024 * s,
    headCenter.y - 0.01 * s,
    headCenter.z + 0.012 * s,
    0.044 * s,
    0.034 * s,
    0.04 * s,
    12,
    16,
  );
  wood.addSphere(
    0.024 * s,
    headCenter.y - 0.01 * s,
    headCenter.z + 0.012 * s,
    0.044 * s,
    0.034 * s,
    0.04 * s,
    12,
    16,
  );

  // Tapered Shiba snout/muzzle extending smoothly along +Z
  const muzzleBase: Point3D = {
    x: 0,
    y: headCenter.y - 0.013 * s,
    z: headCenter.z + 0.03 * s,
  };
  const muzzleTip: Point3D = {
    x: 0,
    y: headCenter.y - 0.02 * s,
    z: headCenter.z + 0.098 * s,
  };
  const muzzleSamples = [];
  for (let i = 0; i <= 8; i += 1) {
    const t = i / 8;
    const ease = 1 - Math.pow(t, 1.3) * 0.54;
    muzzleSamples.push({
      center: {
        x: 0,
        y: muzzleBase.y + (muzzleTip.y - muzzleBase.y) * t,
        z: muzzleBase.z + (muzzleTip.z - muzzleBase.z) * t,
      },
      rx: 0.036 * s * ease,
      ry: 0.03 * s * ease,
      upHint: { x: 0, y: 1, z: 0 },
    });
  }
  wood.addTube(muzzleSamples, 18, false, true);

  // Cute turned dark-walnut button nose & gentle almond eyes!
  darkWood.addSphere(
    0,
    muzzleTip.y + 0.005 * s,
    muzzleTip.z + 0.003 * s,
    0.012 * s,
    0.0095 * s,
    0.01 * s,
    10,
    14,
  );
  for (const side of [-1, 1] as const) {
    darkWood.addSphere(
      side * 0.028 * s,
      headCenter.y + 0.009 * s,
      headCenter.z + 0.054 * s,
      0.0072 * s,
      0.0062 * s,
      0.006 * s,
      8,
      12,
    );
  }

  // Twin iconic upright pointed triangular Shiba ears!
  for (const side of [-1, 1] as const) {
    const earBase: Point3D = {
      x: side * 0.035 * s,
      y: headCenter.y + 0.034 * s,
      z: headCenter.z - 0.006 * s,
    };
    const earTip: Point3D = {
      x: side * 0.056 * s,
      y: headCenter.y + 0.098 * s,
      z: headCenter.z + 0.012 * s,
    };
    const earSamples = [];
    for (let i = 0; i <= 7; i += 1) {
      const t = i / 7;
      const wScale = Math.max(0.15, 1 - t * 0.85);
      earSamples.push({
        center: {
          x: earBase.x + (earTip.x - earBase.x) * t,
          y: earBase.y + (earTip.y - earBase.y) * t,
          z: earBase.z + (earTip.z - earBase.z) * t,
        },
        rx: 0.025 * s * wScale,
        ry: 0.014 * s * wScale,
        upHint: { x: 0, y: 0, z: 1 },
      });
    }
    wood.addTube(earSamples, 14, true, true);
    // Subtle dark-walnut carved inner-ear facet facing forward
    darkWood.addSphere(
      earBase.x + (earTip.x - earBase.x) * 0.42,
      earBase.y + (earTip.y - earBase.y) * 0.42,
      earBase.z + (earTip.z - earBase.z) * 0.42 + 0.008 * s,
      0.011 * s,
      0.018 * s,
      0.005 * s,
      8,
      10,
      -0.18,
      side * 0.22,
    );
  }

  // 2c. Iconic Curled Shiba Tail (`maki-o`): rooted solidly inside the rounded upper croup/rump
  // and sweeping seamlessly back-and-up into a plush wooden sickle-curl over the lower back!
  const tailSamples = [];
  const tailSteps = 22;
  const rumpTopY = withersH - rumpAxes.ry * 0.14;
  const tailRootY = rumpTopY;
  const tailRootZ = zTailBase + 0.004 * s;
  const curlR = 0.052 * s;
  // First anchor sample sits 2.2cm deep inside the upper rump so the tail NEVER floats from any angle
  tailSamples.push({
    center: { x: 0, y: rumpTopY - 0.022 * s, z: zTailBase + 0.012 * s },
    rx: 0.022 * s,
    ry: 0.024 * s,
    upHint: { x: 1, y: 0, z: 0 },
  });
  for (let i = 0; i <= tailSteps; i += 1) {
    const t = i / tailSteps;
    // Sweep smoothly from -0.48*PI (emerging straight out of upper croup) around back & crest to +1.16*PI over lower back!
    const ang = -0.48 * Math.PI + t * 1.64 * Math.PI;
    const cy = tailRootY + curlR * 0.86 + Math.sin(ang) * curlR;
    const cz = tailRootZ - Math.cos(ang) * curlR;
    const cx = 0.008 * s * Math.sin(t * Math.PI); // charming subtle Shiba tail curl offset
    const fluffy = 0.024 * s * (0.82 + 0.30 * Math.sin(t * Math.PI)) * (1 - 0.42 * t * t);
    tailSamples.push({
      center: { x: cx, y: cy, z: cz },
      rx: fluffy * 0.92,
      ry: fluffy * 1.05,
      upHint: { x: 1, y: 0, z: 0 },
    });
  }
  wood.addTube(tailSamples, 16, true, true);
  // Subtle sculpted wooden tail-root fillet blending cleanly into the upper croup
  wood.addSphere(0, rumpTopY - 0.010 * s, zTailBase - 0.003 * s, 0.021 * s, 0.021 * s, 0.024 * s, 10, 14);

  // 2d. Four Sculpted Atelier Wooden Legs + Rounded Paws touching `y = 0` + Sculpted Wood Ball Joints
  const neckColStart: Point3D = {
    x: 0,
    y: neckStart.y + (neckEnd.y - neckStart.y) * 0.24,
    z: neckStart.z + (neckEnd.z - neckStart.z) * 0.24,
  };
  const legCapsules: MannequinArmCollider[] = [
    // Neck column collider capsule strictly enclosing visual neck wood (+4mm safety margin)
    // while starting cleanly where the neck emerges from the withers (no rear bulge under collar seam!)
    {
      side: 'left',
      start: neckColStart,
      end: neckEnd,
      startRadius: neckRadiusBase * 0.92,
      endRadius: neckRadiusBase * 0.80,
    },
  ];

  const frontLegZ = zChest + 0.032 * s;
  const frontLegX = chestAxes.rx * 0.56;
  const frontTopY = withersH - chestAxes.ry * 1.34;
  const hindLegZ = zRump - 0.015 * s;
  const hindLegX = rumpAxes.rx * 0.60;
  const hindTopY = withersH - rumpAxes.ry * 1.28;

  for (const side of [-1, 1] as const) {
    const sideLabel: 'left' | 'right' = side > 0 ? 'left' : 'right';
    // Front leg (straight, poised Shiba stance — strictly enclosed by leg capsule)
    const fTop: Point3D = { x: side * frontLegX, y: frontTopY + 0.016 * s, z: frontLegZ };
    const fMid: Point3D = { x: side * frontLegX * 0.96, y: frontTopY * 0.52, z: frontLegZ + 0.004 * s };
    const fBot: Point3D = { x: side * frontLegX * 0.94, y: 0.016 * s, z: frontLegZ + 0.012 * s };
    wood.addTube(
      [
        { center: fTop, rx: 0.022 * s, ry: 0.024 * s, upHint: { x: 0, y: 0, z: 1 } },
        { center: fMid, rx: 0.017 * s, ry: 0.019 * s, upHint: { x: 0, y: 0, z: 1 } },
        { center: fBot, rx: 0.014 * s, ry: 0.015 * s, upHint: { x: 0, y: 0, z: 1 } },
      ],
      16,
      true,
      true,
    );
    // Cute rounded Shiba paw sitting flush at y = 0
    wood.addSphere(fBot.x, 0.014 * s, fBot.z + 0.011 * s, 0.017 * s, 0.014 * s, 0.024 * s, 10, 14);
    // Smooth Kay Bojesen-style sculpted wooden shoulder ball joint meeting the linen torso
    wood.addSphere(fTop.x, frontTopY + 0.006 * s, fTop.z, 0.022 * s, 0.023 * s, 0.025 * s, 10, 16);

    legCapsules.push({
      side: sideLabel,
      start: { x: fTop.x, y: frontTopY + 0.014 * s, z: fTop.z },
      end: fBot,
      startRadius: 0.026 * s,
      endRadius: 0.016 * s,
    });

    // Hind leg (authentic slight Shiba thigh -> hock -> vertical metatarsus stance)
    const hTop: Point3D = { x: side * hindLegX, y: hindTopY + 0.02 * s, z: hindLegZ };
    const hKnee: Point3D = { x: side * hindLegX * 0.98, y: hindTopY * 0.62, z: hindLegZ - 0.022 * s };
    const hHock: Point3D = { x: side * hindLegX * 0.96, y: hindTopY * 0.32, z: hindLegZ - 0.03 * s };
    const hBot: Point3D = { x: side * hindLegX * 0.94, y: 0.016 * s, z: hindLegZ - 0.02 * s };
    wood.addTube(
      [
        { center: hTop, rx: 0.024 * s, ry: 0.028 * s, upHint: { x: 0, y: 0, z: 1 } },
        { center: hKnee, rx: 0.019 * s, ry: 0.022 * s, upHint: { x: 0, y: 0, z: 1 } },
        { center: hHock, rx: 0.015 * s, ry: 0.016 * s, upHint: { x: 0, y: 0, z: 1 } },
        { center: hBot, rx: 0.014 * s, ry: 0.015 * s, upHint: { x: 0, y: 0, z: 1 } },
      ],
      16,
      true,
      true,
    );
    wood.addSphere(hBot.x, 0.014 * s, hBot.z + 0.011 * s, 0.017 * s, 0.014 * s, 0.024 * s, 10, 14);
    // Smooth sculpted wooden hip ball joint meeting the linen rump
    wood.addSphere(hTop.x, hindTopY + 0.008 * s, hTop.z, 0.024 * s, 0.026 * s, 0.028 * s, 10, 16);

    legCapsules.push({
      side: sideLabel,
      start: { x: hTop.x, y: hindTopY + 0.018 * s, z: hTop.z },
      end: hBot,
      startRadius: 0.029 * s,
      endRadius: 0.017 * s,
    });
  }

  // 3. Golden Tailoring Measurement Rings (Chest Girth, Waist Tuck, Neck Base, Dorsal Spine Line)
  const buildRing = (zPos: number): Point3D[] => {
    const sl = interpolateCanineSlice(canineSlices, zPos);
    const pts: Point3D[] = [];
    for (let i = 0; i <= 48; i += 1) {
      const th = -Math.PI + (i / 48) * Math.PI * 2;
      const p = sampleCanineRingPoint(sl, th);
      const dy = p.y - sl.yCenter;
      const rLen = Math.hypot(p.x, dy) || 1;
      pts.push({
        x: p.x + (p.x / rLen) * 0.0018,
        y: p.y + (dy / rLen) * 0.0018,
        z: p.z,
      });
    }
    return pts;
  };

  // Gentle golden neck gauge ring circling the wooden neck base (instead of slicing across front chest)
  const neckRing: Point3D[] = [];
  const nax = neckEnd.x - neckStart.x;
  const nay = neckEnd.y - neckStart.y;
  const naz = neckEnd.z - neckStart.z;
  const nLen = Math.hypot(nax, nay, naz) || 1;
  const nux = nax / nLen;
  const nuy = nay / nLen;
  const nuz = naz / nLen;
  let nbx = 0;
  let nby = -nuz;
  let nbz = nuy;
  const nbLen = Math.hypot(nbx, nby, nbz) || 1;
  nbx /= nbLen;
  nby /= nbLen;
  nbz /= nbLen;
  const ntRing = 0.56;
  const nrcx = neckStart.x + nax * ntRing;
  const nrcy = neckStart.y + nay * ntRing;
  const nrcz = neckStart.z + naz * ntRing;
  const nrTaper = 0.92 - 0.14 * ntRing + 0.02 * Math.sin(ntRing * Math.PI);
  const nrRx = neckRadiusBase * nrTaper * 0.94 + 0.0014;
  const nrRy = neckRadiusBase * nrTaper * 0.96 + 0.0014;
  for (let i = 0; i <= 36; i += 1) {
    const a = (i / 36) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    neckRing.push({
      x: nrcx + sa * nrRx,
      y: nrcy + ca * nby * nrRy,
      z: nrcz + ca * nbz * nrRy,
    });
  }

  const spineTape: Point3D[] = [];
  for (let i = 0; i <= 24; i += 1) {
    const z = zTailBase + (i / 24) * (zWithers - zTailBase);
    const sl = interpolateCanineSlice(canineSlices, z);
    spineTape.push({ x: 0, y: sl.yCenter + sl.ryTop + 0.002, z });
  }

  const measurementRings: Record<string, Point3D[]> = {
    chest: buildRing(zChest),
    waist: buildRing(zWaist),
    neck: neckRing,
    spine: spineTape,
  };

  // 4. Anatomical Landmarks (include canonical aliases so generic tools/audits always find valid anchors)
  const chestSlice = interpolateCanineSlice(canineSlices, zChest);
  const waistSlice = interpolateCanineSlice(canineSlices, zWaist);
  const withersSlice = interpolateCanineSlice(canineSlices, zWithers);
  const tailSlice = interpolateCanineSlice(canineSlices, zTailBase);

  const landmarks: Record<string, MannequinLandmark> = {
    withers: {
      name: 'withers',
      position: { x: 0, y: withersSlice.yCenter + withersSlice.ryTop, z: zWithers },
      normal: { x: 0, y: 1, z: 0 },
      description: 'Top of shoulders / collar base along the dorsal spine',
    },
    tail_base: {
      name: 'tail_base',
      position: { x: 0, y: tailSlice.yCenter + tailSlice.ryTop, z: zTailBase },
      normal: { x: 0, y: 1, z: 0 },
      description: 'Tail root at rear end of back length',
    },
    chest_deep: {
      name: 'chest_deep',
      position: { x: 0, y: chestSlice.yCenter - chestSlice.ryBottom, z: zChest },
      normal: { x: 0, y: -1, z: 0 },
      description: 'Lowest point of brisket / deepest ribcage girth',
    },
    brisket_front: {
      name: 'brisket_front',
      position: { x: 0, y: chestSlice.yCenter, z: zBrisketCap },
      normal: { x: 0, y: 0, z: 1 },
      description: 'Front chest sternum prominence',
    },
    // Shared compatibility landmarks
    cf_neck: {
      name: 'cf_neck',
      position: { x: 0, y: neckStart.y + 0.02 * s, z: zWithers + 0.02 * s },
      normal: { x: 0, y: 0.4, z: 0.9 },
      description: 'Front collar throat base',
    },
    cf_bust: {
      name: 'cf_bust',
      position: { x: 0, y: chestSlice.yCenter, z: zChest },
      normal: { x: 0, y: 0, z: 1 },
      description: 'Deep chest girth center',
    },
    cf_waist: {
      name: 'cf_waist',
      position: { x: 0, y: waistSlice.yCenter, z: zWaist },
      normal: { x: 0, y: -1, z: 0 },
      description: 'Belly tuck waist center',
    },
    cf_hip: {
      name: 'cf_hip',
      position: { x: 0, y: tailSlice.yCenter, z: zRump },
      normal: { x: 0, y: 0, z: -1 },
      description: 'Croup / rear hip center',
    },
    shoulder_l: {
      name: 'shoulder_l',
      position: { x: chestSlice.rx, y: withersSlice.yCenter + withersSlice.ryTop * 0.4, z: zWithers },
      normal: { x: 1, y: 0, z: 0 },
      description: 'Left front shoulder point',
    },
    shoulder_r: {
      name: 'shoulder_r',
      position: { x: -chestSlice.rx, y: withersSlice.yCenter + withersSlice.ryTop * 0.4, z: zWithers },
      normal: { x: -1, y: 0, z: 0 },
      description: 'Right front shoulder point',
    },
  };

  // Compute full visual bounds (including head, ears, tail, paws) for crisp camera framing
  const maxX = Math.max(chestAxes.rx, rumpAxes.rx, 0.08 * s);
  const maxY = headCenter.y + 0.11 * s;
  const minZ = Math.min(zRumpCap, tailRootZ - curlR * 1.45);
  const maxZ = muzzleTip.z + 0.015 * s;

  const emptyMesh: MannequinMeshData = { positions: [], normals: [], indices: [], uvs: [] };

  return {
    name: options.name,
    preset: baseSpec === CANINE_MANNEQUIN_PRESETS[options.preset] ? options.preset : 'dog-m',
    label: baseSpec.label,
    species: 'canine',
    sourceMode: options.externalAsset ? 'external-vfs' : 'parametric',
    ...(options.externalAsset ? { externalAsset: options.externalAsset } : {}),
    measurementsMm: m,
    landmarks,
    measurementRings,
    colliderProxy: {
      version: 1,
      coordinateSystem: 'y-up-meters-z-front',
      slices: [],
      canineSlices,
      canineCapsules: legCapsules,
      bounds: {
        min: { x: -maxX, y: 0, z: minZ },
        max: { x: maxX, y: maxY, z: maxZ },
      },
    },
    mesh: torsoMesh,
    defaultArmMode: 'off',
    defaultLegMode: 'off',
    armVisuals: {
      halfLinen: emptyMesh,
      halfEndCaps: emptyMesh,
      halfTapes: [],
      fullLinen: emptyMesh,
      fullEndCaps: emptyMesh,
      fullWoodHands: emptyMesh,
      fullTapes: [],
    },
    accentVisuals: {
      woodMesh: wood.toMeshData(),
      darkWoodMesh: darkWood.toMeshData(),
    },
  };
}
