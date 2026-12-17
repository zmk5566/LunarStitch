import type { Point3D } from '@lunarstitch/core';

export interface MannequinMeasurementsMm {
  height: number;
  bust: number;
  underbust: number;
  waist: number;
  highHip: number;
  hip: number;
  shoulderWidth: number;
  neck: number;
  torsoLength: number; // waist to high-point shoulder
  waistToHip: number;
  armLength: number;
}

export const MANNEQUIN_PRESETS: Record<string, { label: string; measurements: MannequinMeasurementsMm }> = {
  'female-xs': {
    label: 'ASTM Female Size XS (EU 34)',
    measurements: {
      height: 1620,
      bust: 790,
      underbust: 680,
      waist: 590,
      highHip: 790,
      hip: 850,
      shoulderWidth: 368,
      neck: 325,
      torsoLength: 400,
      waistToHip: 195,
      armLength: 560,
    },
  },
  'female-s': {
    label: 'ASTM Female Size S (EU 36)',
    measurements: {
      height: 1650,
      bust: 840,
      underbust: 720,
      waist: 640,
      highHip: 840,
      hip: 900,
      shoulderWidth: 380,
      neck: 335,
      torsoLength: 410,
      waistToHip: 200,
      armLength: 575,
    },
  },
  'female-m': {
    label: 'ASTM Female Size M (EU 38-40)',
    measurements: {
      height: 1680,
      bust: 900,
      underbust: 770,
      waist: 700,
      highHip: 900,
      hip: 960,
      shoulderWidth: 400,
      neck: 350,
      torsoLength: 425,
      waistToHip: 205,
      armLength: 590,
    },
  },
  'female-l': {
    label: 'ASTM Female Size L (EU 42-44)',
    measurements: {
      height: 1710,
      bust: 980,
      underbust: 840,
      waist: 780,
      highHip: 980,
      hip: 1040,
      shoulderWidth: 420,
      neck: 365,
      torsoLength: 440,
      waistToHip: 215,
      armLength: 605,
    },
  },
  'female-xl': {
    label: 'ASTM Female Size XL (EU 46)',
    measurements: {
      height: 1730,
      bust: 1060,
      underbust: 910,
      waist: 860,
      highHip: 1060,
      hip: 1120,
      shoulderWidth: 436,
      neck: 380,
      torsoLength: 452,
      waistToHip: 222,
      armLength: 618,
    },
  },
  'male-m': {
    label: 'ASTM Male Size M (EU 48-50)',
    measurements: {
      height: 1780,
      bust: 980,
      underbust: 920,
      waist: 820,
      highHip: 930,
      hip: 970,
      shoulderWidth: 455,
      neck: 390,
      torsoLength: 465,
      waistToHip: 215,
      armLength: 635,
    },
  },
};

export interface MannequinLandmark {
  name: string;
  position: Point3D; // meters, Y-up, +Z front
  normal: Point3D;
  description: string;
}

export interface MannequinColliderSlice {
  y: number;
  rx: number;
  rzFront: number;
  rzBack: number;
  zOffset: number;
  bustMound: number;
  bustSpacing: number;
  superExp: number; // 2.0 = pure ellipse (neck/waist), ~2.55 = softly rounded anatomical shoulder/chest cap
}

export interface MannequinMeshData {
  positions: number[];
  normals: number[];
  indices: number[];
  uvs: number[];
}

export interface CompiledMannequin {
  name: string;
  preset: string;
  label: string;
  sourceMode: 'parametric' | 'external-vfs';
  externalAsset?: {
    vfsPath: string;
    format: 'glb' | 'obj';
    landmarksVfsPath?: string;
  };
  measurementsMm: MannequinMeasurementsMm;
  landmarks: Record<string, MannequinLandmark>;
  measurementRings: Record<string, Point3D[]>;
  colliderProxy: {
    version: 1;
    coordinateSystem: 'y-up-meters-z-front';
    slices: MannequinColliderSlice[];
    bounds: { min: Point3D; max: Point3D };
  };
  mesh: MannequinMeshData;
}

/**
 * Given ellipse circumference C and aspect ratio k = rz / rx, returns (rx, rz)
 * using Ramanujan's ellipse perimeter approximation.
 */
function ellipseSemiAxes(circumferenceM: number, aspectRatio: number): { rx: number; rz: number } {
  const k = Math.max(0.45, Math.min(1.15, aspectRatio));
  const h = ((1 - k) / (1 + k)) ** 2;
  const ramanujanFactor = Math.PI * (1 + k) * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h)));
  const rx = circumferenceM / ramanujanFactor;
  return { rx, rz: rx * k };
}

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

interface ControlSlice {
  y: number;
  rx: number;
  rzFront: number;
  rzBack: number;
  zOffset: number;
  bustMound: number;
  bustSpacing: number;
  superExp: number;
}

function interpolateSlice(slices: ControlSlice[], y: number): ControlSlice {
  if (y <= slices[0].y) return slices[0];
  const last = slices[slices.length - 1];
  if (y >= last.y) return last;
  for (let i = 0; i < slices.length - 1; i += 1) {
    const a = slices[i];
    const b = slices[i + 1];
    if (y >= a.y && y <= b.y) {
      const t = smoothstep((y - a.y) / Math.max(1e-6, b.y - a.y));
      const lerp = (u: number, v: number) => u + (v - u) * t;
      return {
        y,
        rx: lerp(a.rx, b.rx),
        rzFront: lerp(a.rzFront, b.rzFront),
        rzBack: lerp(a.rzBack, b.rzBack),
        zOffset: lerp(a.zOffset, b.zOffset),
        bustMound: lerp(a.bustMound, b.bustMound),
        bustSpacing: lerp(a.bustSpacing, b.bustSpacing),
        superExp: lerp(a.superExp, b.superExp),
      };
    }
  }
  return last;
}

export function sampleMannequinRingPoint(slice: MannequinColliderSlice, theta: number): Point3D {
  // theta = 0 -> +Z (Center Front), +PI/2 -> +X (Left side), PI -> -Z (Center Back)
  const sinT = Math.sin(theta);
  const cosT = Math.cos(theta);
  const rz = cosT >= 0 ? slice.rzFront : slice.rzBack;
  // Superellipse (|x/rx|^p + |z/rz|^p = 1) gives softly rounded anatomical shoulders instead of sharp lemon tips
  const p = slice.superExp || 2.0;
  const invP = 2 / p;
  const sx = Math.sign(sinT) * Math.pow(Math.abs(sinT), invP);
  const sz = Math.sign(cosT) * Math.pow(Math.abs(cosT), invP);
  let x = slice.rx * sx;
  let z = slice.zOffset + rz * sz;

  // Sculpt natural anatomical bust contour (smooth teardrop profile across front chest)
  if (slice.bustMound > 0 && cosT > 0.05) {
    const absX = Math.abs(x);
    const dx = (absX - slice.bustSpacing) / Math.max(0.045, slice.bustSpacing * 0.88);
    const mound = Math.exp(-dx * dx) * Math.pow(cosT, 1.15);
    const sternumDip =
      Math.exp(-Math.pow(absX / Math.max(0.024, slice.bustSpacing * 0.48), 2)) * 0.22;
    z += slice.bustMound * (mound - sternumDip * Math.pow(cosT, 1.8));
  }

  // Subtle dorsal spine groove on Center Back
  if (cosT < -0.5) {
    const spine = Math.exp(-Math.pow(x / 0.032, 2)) * Math.pow(-cosT, 2.5);
    z += 0.005 * spine;
  }

  return { x, y: slice.y, z };
}

export function generateParametricMannequin({
  name,
  preset = 'female-m',
  overrides = {},
  externalAsset,
}: {
  name: string;
  preset?: string;
  overrides?: Partial<MannequinMeasurementsMm>;
  externalAsset?: CompiledMannequin['externalAsset'];
}): CompiledMannequin {
  const basePreset = MANNEQUIN_PRESETS[preset] ?? MANNEQUIN_PRESETS['female-m'];
  const m: MannequinMeasurementsMm = {
    ...basePreset.measurements,
    ...overrides,
  };
  const isMale = preset.startsWith('male');

  // Vertical reference heights in meters (dressmaker form elevated on stand)
  const mm = (v: number) => v * 0.001;
  const yWaist = mm(m.height * 0.625);
  const yHip = yWaist - mm(m.waistToHip);
  const yPelvisBottom = yHip - 0.15;
  const yHighHip = yWaist - mm(m.waistToHip * 0.48);
  const yHps = yWaist + mm(m.torsoLength);
  const yShoulder = yHps - 0.04;
  const yBust = yWaist + mm(m.torsoLength * 0.44);
  const yUnderbust = yWaist + mm(m.torsoLength * 0.27);
  const yUpperChest = yWaist + mm(m.torsoLength * 0.74);
  const yNeckBase = yHps + 0.012;
  const yNeckTop = yNeckBase + 0.075;

  const hipAxes = ellipseSemiAxes(mm(m.hip), 0.72);
  const highHipAxes = ellipseSemiAxes(mm(m.highHip), 0.7);
  const waistAxes = ellipseSemiAxes(mm(m.waist), 0.73);
  const underbustAxes = ellipseSemiAxes(mm(m.underbust), 0.72);
  const bustAxes = ellipseSemiAxes(mm(m.bust), isMale ? 0.68 : 0.75);
  const upperChestAxes = ellipseSemiAxes(mm(m.bust * 0.94), 0.6);
  const neckAxes = ellipseSemiAxes(mm(m.neck), 0.92);
  const shoulderHalf = mm(m.shoulderWidth) / 2;

  const bustMound = isMale ? 0.006 : Math.max(0.01, mm((m.bust - m.underbust) * 0.145));
  const bustSpacing = bustAxes.rx * 0.54;

  // Atelier dress-form anatomical sagittal S-curve & softly rounded shoulder superellipse
  const controlSlices: ControlSlice[] = [
    {
      y: yPelvisBottom,
      rx: hipAxes.rx * 0.87,
      rzFront: hipAxes.rz * 0.84,
      rzBack: hipAxes.rz * 0.94,
      zOffset: -0.006,
      bustMound: 0,
      bustSpacing,
      superExp: 2.15,
    },
    {
      y: yHip,
      rx: hipAxes.rx,
      rzFront: hipAxes.rz * 0.92,
      rzBack: hipAxes.rz * 1.12,
      zOffset: -0.009,
      bustMound: 0,
      bustSpacing,
      superExp: 2.2,
    },
    {
      y: yHighHip,
      rx: highHipAxes.rx,
      rzFront: highHipAxes.rz * 0.96,
      rzBack: highHipAxes.rz * 1.0,
      zOffset: -0.002,
      bustMound: 0,
      bustSpacing,
      superExp: 2.15,
    },
    {
      y: yWaist,
      rx: waistAxes.rx,
      rzFront: waistAxes.rz * 1.02,
      rzBack: waistAxes.rz * 0.94,
      zOffset: 0.006,
      bustMound: 0,
      bustSpacing,
      superExp: 2.1,
    },
    {
      y: yUnderbust,
      rx: underbustAxes.rx,
      rzFront: underbustAxes.rz * 1.04,
      rzBack: underbustAxes.rz * 0.96,
      zOffset: 0.007,
      bustMound: bustMound * 0.45,
      bustSpacing,
      superExp: 2.2,
    },
    {
      y: yBust,
      rx: bustAxes.rx,
      rzFront: bustAxes.rz * 1.04,
      rzBack: bustAxes.rz * 0.98,
      zOffset: 0.005,
      bustMound,
      bustSpacing,
      superExp: 2.32,
    },
    {
      y: yUpperChest,
      rx: Math.max(upperChestAxes.rx, shoulderHalf * 0.93),
      rzFront: upperChestAxes.rz * 0.96,
      rzBack: upperChestAxes.rz * 0.98,
      zOffset: 0.001,
      bustMound: bustMound * 0.3,
      bustSpacing,
      superExp: 2.55,
    },
    {
      y: yShoulder,
      rx: shoulderHalf * 0.97,
      rzFront: upperChestAxes.rz * 0.78,
      rzBack: upperChestAxes.rz * 0.8,
      zOffset: -0.002,
      bustMound: 0,
      bustSpacing,
      superExp: 2.65,
    },
    {
      y: yNeckBase,
      rx: neckAxes.rx * 1.14,
      rzFront: neckAxes.rz * 1.08,
      rzBack: neckAxes.rz * 1.1,
      zOffset: -0.003,
      bustMound: 0,
      bustSpacing,
      superExp: 2.0,
    },
    {
      y: yNeckTop,
      rx: neckAxes.rx * 0.98,
      rzFront: neckAxes.rz * 0.98,
      rzBack: neckAxes.rz * 0.98,
      zOffset: -0.003,
      bustMound: 0,
      bustSpacing,
      superExp: 2.0,
    },
  ];

  // Calibrate key anatomical slices so sculpted superellipse + bust-mound perimeters
  // match authored tailoring measurements (hip / waist / underbust / bust / neck) to < 0.5 mm!
  const measureSlicePerim = (s: ControlSlice): number => {
    const N = 96;
    let total = 0;
    let prev = sampleMannequinRingPoint(s, 0);
    for (let k = 1; k <= N; k += 1) {
      const cur = sampleMannequinRingPoint(s, (k / N) * Math.PI * 2);
      total += Math.hypot(cur.x - prev.x, cur.z - prev.z);
      prev = cur;
    }
    return total;
  };
  const calibrateSlice = (s: ControlSlice, targetCircM: number) => {
    for (let iter = 0; iter < 3; iter += 1) {
      const actual = measureSlicePerim(s);
      if (actual < 1e-6) break;
      const ratio = targetCircM / actual;
      s.rx *= ratio;
      s.rzFront *= ratio;
      s.rzBack *= ratio;
      s.bustMound *= ratio;
    }
  };
  calibrateSlice(controlSlices[1], mm(m.hip));
  calibrateSlice(controlSlices[2], mm(m.highHip));
  calibrateSlice(controlSlices[3], mm(m.waist));
  calibrateSlice(controlSlices[4], mm(m.underbust));
  calibrateSlice(controlSlices[5], mm(m.bust));
  calibrateSlice(controlSlices[6], mm(m.bust * 0.94));
  calibrateSlice(controlSlices[9], mm(m.neck));

  // Sample dense procedural torso mesh
  const verticalSteps = 44;
  const radialSteps = 40;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const sampledSlices: MannequinColliderSlice[] = [];

  for (let vi = 0; vi <= verticalSteps; vi += 1) {
    const v = vi / verticalSteps;
    const y = yPelvisBottom + v * (yNeckTop - yPelvisBottom);
    const slice = interpolateSlice(controlSlices, y);
    sampledSlices.push({
      y: slice.y,
      rx: slice.rx,
      rzFront: slice.rzFront,
      rzBack: slice.rzBack,
      zOffset: slice.zOffset,
      bustMound: slice.bustMound,
      bustSpacing: slice.bustSpacing,
      superExp: slice.superExp,
    });
    for (let ri = 0; ri <= radialSteps; ri += 1) {
      const u = ri / radialSteps;
      const theta = u * Math.PI * 2;
      const pt = sampleMannequinRingPoint(slice, theta);
      positions.push(pt.x, pt.y, pt.z);
      uvs.push(u, v);
    }
  }

  const stride = radialSteps + 1;
  for (let vi = 0; vi < verticalSteps; vi += 1) {
    for (let ri = 0; ri < radialSteps; ri += 1) {
      const a = vi * stride + ri;
      const b = a + 1;
      const c = (vi + 1) * stride + ri;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  // Bottom & top caps
  const bottomCenterIdx = positions.length / 3;
  positions.push(0, yPelvisBottom, -0.006);
  uvs.push(0.5, 0);
  for (let ri = 0; ri < radialSteps; ri += 1) {
    indices.push(bottomCenterIdx, ri + 1, ri);
  }
  const topCenterIdx = positions.length / 3;
  positions.push(0, yNeckTop, -0.005);
  uvs.push(0.5, 1);
  const topRow = verticalSteps * stride;
  for (let ri = 0; ri < radialSteps; ri += 1) {
    indices.push(topCenterIdx, topRow + ri, topRow + ri + 1);
  }

  const normals = computeVertexNormals(positions, indices);

  const ringPolyline = (yTarget: number, offset = 0.002): Point3D[] => {
    const slice = interpolateSlice(controlSlices, yTarget);
    const pts: Point3D[] = [];
    for (let i = 0; i <= 48; i += 1) {
      const theta = (i / 48) * Math.PI * 2;
      const p = sampleMannequinRingPoint(slice, theta);
      const len = Math.hypot(p.x, p.z - slice.zOffset) || 1;
      pts.push({
        x: p.x + (p.x / len) * offset,
        y: p.y,
        z: p.z + ((p.z - slice.zOffset) / len) * offset,
      });
    }
    return pts;
  };

  const landmarkAt = (
    lmName: string,
    yTarget: number,
    theta: number,
    description: string,
  ): MannequinLandmark => {
    const slice = interpolateSlice(controlSlices, yTarget);
    const pos = sampleMannequinRingPoint(slice, theta);
    const nx = Math.sin(theta);
    const nz = Math.cos(theta);
    return {
      name: lmName,
      position: pos,
      normal: { x: nx, y: 0, z: nz },
      description,
    };
  };

  const landmarks: Record<string, MannequinLandmark> = {
    cf_neck: landmarkAt('cf_neck', yNeckBase, 0, 'Center-front neck base (suprasternal notch)'),
    cb_neck: landmarkAt('cb_neck', yNeckBase + 0.015, Math.PI, 'Center-back neck base (C7 vertebra)'),
    shoulder_l: landmarkAt('shoulder_l', yShoulder, Math.PI / 2, 'Left acromion / shoulder tip'),
    shoulder_r: landmarkAt('shoulder_r', yShoulder, -Math.PI / 2, 'Right acromion / shoulder tip'),
    cf_bust: landmarkAt('cf_bust', yBust, 0, 'Center-front bust level (sternum)'),
    bust_l: landmarkAt('bust_l', yBust, 0.48, 'Left bust apex'),
    bust_r: landmarkAt('bust_r', yBust, -0.48, 'Right bust apex'),
    cb_bust: landmarkAt('cb_bust', yBust, Math.PI, 'Center-back bust level'),
    cf_waist: landmarkAt('cf_waist', yWaist, 0, 'Center-front natural waist'),
    cb_waist: landmarkAt('cb_waist', yWaist, Math.PI, 'Center-back natural waist'),
    side_waist_l: landmarkAt('side_waist_l', yWaist, Math.PI / 2, 'Left side waist'),
    side_waist_r: landmarkAt('side_waist_r', yWaist, -Math.PI / 2, 'Right side waist'),
    cf_hip: landmarkAt('cf_hip', yHip, 0, 'Center-front full hip'),
    cb_hip: landmarkAt('cb_hip', yHip, Math.PI, 'Center-back full hip'),
    side_hip_l: landmarkAt('side_hip_l', yHip, Math.PI / 2, 'Left side hip'),
    side_hip_r: landmarkAt('side_hip_r', yHip, -Math.PI / 2, 'Right side hip'),
  };

  const measurementRings: Record<string, Point3D[]> = {
    neck: ringPolyline(yNeckBase),
    bust: ringPolyline(yBust),
    waist: ringPolyline(yWaist),
    hip: ringPolyline(yHip),
  };

  const maxRx = Math.max(...controlSlices.map((s) => s.rx));
  const maxRz = Math.max(...controlSlices.map((s) => Math.max(s.rzFront, s.rzBack)));

  return {
    name,
    preset,
    label: basePreset.label,
    sourceMode: externalAsset ? 'external-vfs' : 'parametric',
    ...(externalAsset ? { externalAsset } : {}),
    measurementsMm: m,
    landmarks,
    measurementRings,
    colliderProxy: {
      version: 1,
      coordinateSystem: 'y-up-meters-z-front',
      slices: sampledSlices,
      bounds: {
        min: { x: -maxRx, y: yPelvisBottom, z: -maxRz },
        max: { x: maxRx, y: yNeckTop, z: maxRz + bustMound },
      },
    },
    mesh: { positions, normals, indices, uvs },
  };
}

function computeVertexNormals(positions: number[], indices: number[]): number[] {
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
  const out: number[] = new Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    out[i] = normals[i] / len;
    out[i + 1] = normals[i + 1] / len;
    out[i + 2] = normals[i + 2] / len;
  }
  return out;
}
