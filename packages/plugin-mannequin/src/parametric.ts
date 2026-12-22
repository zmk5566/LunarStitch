import type { Point3D } from '@lunarstitch/core';
import {
  CANINE_MANNEQUIN_PRESETS,
  generateParametricCanineMannequin,
} from './canine.ts';
import type { CompiledMannequinRig, MannequinJointName, MannequinJointSpec } from './rig.ts';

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
  'male-s': {
    label: 'ASTM Male Size S (EU 46)',
    measurements: {
      height: 1740,
      bust: 920,
      underbust: 870,
      waist: 760,
      highHip: 880,
      hip: 920,
      shoulderWidth: 435,
      neck: 375,
      torsoLength: 450,
      waistToHip: 205,
      armLength: 615,
    },
  },
  'male-m': {
    label: 'ASTM Male Size M (EU 48-50)',
    measurements: {
      height: 1780,
      bust: 980,
      underbust: 925,
      waist: 820,
      highHip: 935,
      hip: 970,
      shoulderWidth: 455,
      neck: 390,
      torsoLength: 465,
      waistToHip: 215,
      armLength: 635,
    },
  },
  'male-l': {
    label: 'ASTM Male Size L (EU 52)',
    measurements: {
      height: 1820,
      bust: 1050,
      underbust: 990,
      waist: 890,
      highHip: 995,
      hip: 1030,
      shoulderWidth: 475,
      neck: 408,
      torsoLength: 480,
      waistToHip: 222,
      armLength: 655,
    },
  },
  'male-xl': {
    label: 'ASTM Male Size XL (EU 54-56)',
    measurements: {
      height: 1850,
      bust: 1120,
      underbust: 1060,
      waist: 960,
      highHip: 1060,
      hip: 1095,
      shoulderWidth: 495,
      neck: 425,
      torsoLength: 492,
      waistToHip: 228,
      armLength: 670,
    },
  },
  ...CANINE_MANNEQUIN_PRESETS,
};

export type MannequinSpecies = 'human' | 'canine';

export interface CanineColliderSlice {
  z: number;
  yCenter: number;
  rx: number;
  ryTop: number;
  ryBottom: number;
  superExp: number;
}

export interface MannequinAccentVisuals {
  /** Sculpted Stockman honey-oak wood parts (e.g. canine head, ears, neck, legs, paws, curled tail). */
  woodMesh: MannequinMeshData;
  /** Turned dark walnut detail accents (nose, eyes, ear inlays, leg joint collars). */
  darkWoodMesh: MannequinMeshData;
}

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
  /** Number of indices belonging to the torso shell (excluding optional attached arm capsules). */
  torsoIndexCount?: number;
}

export interface MannequinArmCollider {
  side: 'left' | 'right';
  start: Point3D;
  end: Point3D;
  startRadius: number;
  endRadius: number;
}

export type MannequinArmMode = 'off' | 'half' | 'full';
export type MannequinLegMode = 'off' | 'half' | 'full';

export interface MannequinLegVisualBundle {
  /** Seamless unified SHANMU-inspired haute-couture torso + Y-bifurcated mid-upper thigh linen shell. */
  halfBodyLinen: MannequinMeshData;
  /** Flush linen-upholstered bevel end-caps sealing the tailored mid-thigh cut planes. */
  halfEndCaps: MannequinMeshData;
  /** Signature haute-couture crimson tailoring tapes (double waist, princess, side outseam, pelvic V). */
  halfTapes: Point3D[][];
  /** Exact bottom-center socket coordinate of wearer's left thigh (+X) for the offset single-thigh atelier stand. */
  halfStandAttach: Point3D;
  /** Seamless unified CLO3D/Stockman torso + Y-bifurcated full anatomical legs (kept for API compatibility). */
  fullBodyLinen: MannequinMeshData;
  /** Turned dark-walnut ankle ferrules bridging the linen calves cleanly to the sculpted wooden feet. */
  fullAnkleFerrules: MannequinMeshData;
  /** Sculpted minimalist Stockman Paris warm-wood feet resting flush at y = 0.000 m. */
  fullWoodFeet: MannequinMeshData;
  /** Lateral outseam plumb tapes and knee rings for Full-Leg mode. */
  fullTapes: Point3D[][];
}

export interface MannequinArmVisualBundle {
  /** Sculpted Alvanon/Stockman atelier half-arm linen shells (~24.5 cm, elliptical deltoid/bicep). */
  halfLinen: MannequinMeshData;
  /** Turned walnut-and-brass end-cap discs sealing the flat tailored cut plane of the half arms. */
  halfEndCaps: MannequinMeshData;
  /** Gold studio seam/bicep tailoring tapes for half arms. */
  halfTapes: Point3D[][];
  /** Full Wolf/Bunka anatomical draping linen arms (~52 cm) with natural ~15.5° forward elbow flexion. */
  fullLinen: MannequinMeshData;
  /** Turned dark-walnut wrist ferrules bridging the linen forearm to the wooden wrist ball joint. */
  fullEndCaps: MannequinMeshData;
  /** Sculpted Stockman Paris warm-wood articulated hands (ball wrist joint + contoured palm + curved fingers + opposing thumb). */
  fullWoodHands: MannequinMeshData;
  /** Gold studio seam/elbow tailoring tapes for full arms. */
  fullTapes: Point3D[][];
}

export interface CompiledMannequin {
  name: string;
  preset: string;
  label: string;
  species?: MannequinSpecies;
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
    arms?: MannequinArmCollider[];
    legs?: MannequinArmCollider[];
    canineSlices?: CanineColliderSlice[];
    canineCapsules?: MannequinArmCollider[];
    bounds: { min: Point3D; max: Point3D };
  };
  /** Pure torso shell mesh (always sleeveless; visual arms live in `armVisuals`). */
  mesh: MannequinMeshData;
  /** Default arm display mode authored by the `.lunar` mannequin block (`'half'` when `arms = true`, else `'off'`). */
  defaultArmMode: MannequinArmMode;
  /** Sculpted atelier arm visual layers (`No Arms` / `Half Arm` / `Full + Hand` switchable on any dress form). */
  armVisuals: MannequinArmVisualBundle;
  /** Default leg display mode authored by the `.lunar` mannequin block (`'half'` Couture Legs when `legs = true`, else `'off'`). */
  defaultLegMode: MannequinLegMode;
  /** Optional seamless bifurcated atelier leg layers (`No Legs` / `Couture Legs` switchable on any human form). */
  legVisuals?: MannequinLegVisualBundle;
  /** Poseable skeletal joint hierarchy (`pelvis`, `spine`, `neck`, arms, legs) ready for future pose switching & animation. */
  rig?: CompiledMannequinRig;
  /** Optional sculpted wood + walnut atelier figure accents (used by canine Shiba studio forms). */
  accentVisuals?: MannequinAccentVisuals;
}

/**
 * Exact C1-continuous Euclidean signed distance & analytical unit outward normal
 * to a tapered rounded-cone / capsule arm collider (Inigo Quilez exact round-cone).
 */
export function evaluateTaperedCapsuleDistance(
  arm: MannequinArmCollider,
  x: number,
  y: number,
  z: number,
): { distanceM: number; nx: number; ny: number; nz: number } {
  const bax = arm.end.x - arm.start.x;
  const bay = arm.end.y - arm.start.y;
  const baz = arm.end.z - arm.start.z;
  const L = Math.hypot(bax, bay, baz) || 1e-6;
  const ax = bax / L;
  const ay = bay / L;
  const az = baz / L;

  const pax = x - arm.start.x;
  const pay = y - arm.start.y;
  const paz = z - arm.start.z;

  const yProj = pax * ax + pay * ay + paz * az;
  const px = pax - yProj * ax;
  const py = pay - yProj * ay;
  const pz = paz - yProj * az;
  const perp = Math.hypot(px, py, pz);

  const r1 = arm.startRadius;
  const r2 = arm.endRadius;
  const b = (r1 - r2) / L;
  const a = Math.sqrt(Math.max(1e-6, 1 - b * b));
  const s = -perp * b + yProj * a;

  if (s < 0) {
    // Deltoid spherical cap at `start`
    const dCenter = Math.hypot(pax, pay, paz);
    const inv = dCenter > 1e-8 ? 1 / dCenter : 0;
    return {
      distanceM: dCenter - r1,
      nx: inv > 0 ? pax * inv : -ax,
      ny: inv > 0 ? pay * inv : -ay,
      nz: inv > 0 ? paz * inv : -az,
    };
  }
  if (s > L * a) {
    // Distal forearm spherical cap at `end`
    const pbx = x - arm.end.x;
    const pby = y - arm.end.y;
    const pbz = z - arm.end.z;
    const dCenter = Math.hypot(pbx, pby, pbz);
    const inv = dCenter > 1e-8 ? 1 / dCenter : 0;
    return {
      distanceM: dCenter - r2,
      nx: inv > 0 ? pbx * inv : ax,
      ny: inv > 0 ? pby * inv : ay,
      nz: inv > 0 ? pbz * inv : az,
    };
  }
  // Conical flank: exact signed distance `perp * a + yProj * b - r1`, normal = `a * ePerp + b * eAxis`
  let ex = 0;
  let ey = 0;
  let ez = 1;
  if (perp > 1e-8) {
    ex = px / perp;
    ey = py / perp;
    ez = pz / perp;
  } else {
    // Fallback perpendicular axis
    const tx = Math.abs(ax) < 0.9 ? 1 : 0;
    const ty = Math.abs(ax) < 0.9 ? 0 : 1;
    const cx = ay * 0 - az * ty;
    const cy = az * tx - ax * 0;
    const cz = ax * ty - ay * tx;
    const cl = Math.hypot(cx, cy, cz) || 1;
    ex = cx / cl;
    ey = cy / cl;
    ez = cz / cl;
  }
  const nx = a * ex + b * ax;
  const ny = a * ey + b * ay;
  const nz = a * ez + b * az;
  const nLen = Math.hypot(nx, ny, nz) || 1;
  return {
    distanceM: perp * a + yProj * b - r1,
    nx: nx / nLen,
    ny: ny / nLen,
    nz: nz / nLen,
  };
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
  arms = false,
  legs = false,
}: {
  name: string;
  preset?: string;
  overrides?: Partial<MannequinMeasurementsMm>;
  externalAsset?: CompiledMannequin['externalAsset'];
  arms?: boolean;
  legs?: boolean;
}): CompiledMannequin {
  if (preset.startsWith('dog-')) {
    return generateParametricCanineMannequin({
      name,
      preset,
      overrides,
      externalAsset,
    });
  }
  const basePreset = MANNEQUIN_PRESETS[preset] ?? MANNEQUIN_PRESETS['female-m'];
  const m: MannequinMeasurementsMm = {
    ...basePreset.measurements,
    ...overrides,
  };
  const isMale = preset.startsWith('male');

  // Vertical reference heights in meters (dressmaker form elevated on stand)
  const mm = (v: number) => v * 0.001;
  const yWaist = mm(m.height * (isMale ? 0.605 : 0.625));
  const yHip = yWaist - mm(m.waistToHip);
  const yCrotch = yHip - (isMale ? 0.080 : 0.086);
  const yAnkle = Math.max(0.076, mm(m.height) * 0.046);
  const yKnee = yAnkle + (yCrotch - yAnkle) * 0.515;
  const yCalfPeak = yAnkle + (yKnee - yAnkle) * 0.66;
  const yHalfLegCut = yCrotch - (isMale ? 0.158 : 0.152) * (mm(m.height) / 1.68);
  // Bifurcated trouser forms terminate the unified pelvis collider cleanly at the anatomical crotch saddle
  // so left/right thigh colliders form an open crotch clearance; skirt/bodice forms keep full hip barrel.
  const yPelvisBottom = legs ? yCrotch : yHip - (isMale ? 0.16 : 0.15);
  const yHighHip = yWaist - mm(m.waistToHip * 0.48);
  const yHps = yWaist + mm(m.torsoLength);
  const yShoulder = yHps - (isMale ? 0.032 : 0.04);
  const yBust = yWaist + mm(m.torsoLength * (isMale ? 0.56 : 0.44));
  const yUnderbust = yWaist + mm(m.torsoLength * (isMale ? 0.34 : 0.27));
  const yUpperChest = yWaist + mm(m.torsoLength * (isMale ? 0.76 : 0.74));
  const yNeckBase = yHps + (isMale ? 0.014 : 0.012);
  const yNeckTop = yNeckBase + (isMale ? 0.082 : 0.075);

  const hipAxes = ellipseSemiAxes(mm(m.hip), isMale ? 0.7 : 0.72);
  const highHipAxes = ellipseSemiAxes(mm(m.highHip), isMale ? 0.71 : 0.7);
  const waistAxes = ellipseSemiAxes(mm(m.waist), isMale ? 0.72 : 0.73);
  const underbustAxes = ellipseSemiAxes(mm(m.underbust), isMale ? 0.71 : 0.72);
  const bustAxes = ellipseSemiAxes(mm(m.bust), isMale ? 0.69 : 0.75);
  const upperChestAxes = ellipseSemiAxes(mm(m.bust * (isMale ? 0.97 : 0.94)), isMale ? 0.62 : 0.6);
  const neckAxes = ellipseSemiAxes(mm(m.neck), isMale ? 0.96 : 0.92);
  const shoulderHalf = mm(m.shoulderWidth) / 2;

  const bustMound = isMale ? 0.004 : Math.max(0.01, mm((m.bust - m.underbust) * 0.145));
  const bustSpacing = bustAxes.rx * (isMale ? 0.56 : 0.54);

  // Atelier dress-form anatomical sagittal S-curve & softly rounded shoulder superellipse
  // (Male forms sculpt a flatter pectoral chest, broader squared shoulders, V-taper lats & straighter hip)
  const controlSlices: ControlSlice[] = [
    ...(legs
      ? [
          {
            y: yPelvisBottom,
            rx: hipAxes.rx * (isMale ? 0.87 : 0.85),
            rzFront: hipAxes.rz * (isMale ? 0.66 : 0.65),
            rzBack: hipAxes.rz * (isMale ? 0.72 : 0.74),
            zOffset: isMale ? -0.002 : -0.004,
            bustMound: 0,
            bustSpacing,
            superExp: 2.08,
          },
          {
            y: yPelvisBottom + 0.038,
            rx: hipAxes.rx * (isMale ? 0.96 : 0.95),
            rzFront: hipAxes.rz * (isMale ? 0.89 : 0.88),
            rzBack: hipAxes.rz * (isMale ? 0.98 : 1.02),
            zOffset: isMale ? -0.003 : -0.006,
            bustMound: 0,
            bustSpacing,
            superExp: 2.15,
          },
        ]
      : [
          {
            y: yPelvisBottom,
            rx: hipAxes.rx * (isMale ? 0.9 : 0.87),
            rzFront: hipAxes.rz * (isMale ? 0.89 : 0.84),
            rzBack: hipAxes.rz * (isMale ? 0.94 : 0.94),
            zOffset: isMale ? -0.003 : -0.006,
            bustMound: 0,
            bustSpacing,
            superExp: isMale ? 2.2 : 2.15,
          },
        ]),
    {
      y: yHip,
      rx: hipAxes.rx,
      rzFront: hipAxes.rz * (isMale ? 0.96 : 0.92),
      rzBack: hipAxes.rz * (isMale ? 1.03 : 1.12),
      zOffset: isMale ? -0.004 : -0.009,
      bustMound: 0,
      bustSpacing,
      superExp: isMale ? 2.25 : 2.2,
    },
    {
      y: yHighHip,
      rx: highHipAxes.rx,
      rzFront: highHipAxes.rz * (isMale ? 0.98 : 0.96),
      rzBack: highHipAxes.rz * (isMale ? 0.99 : 1.0),
      zOffset: isMale ? -0.001 : -0.002,
      bustMound: 0,
      bustSpacing,
      superExp: isMale ? 2.2 : 2.15,
    },
    {
      y: yWaist,
      rx: waistAxes.rx,
      rzFront: waistAxes.rz * (isMale ? 1.0 : 1.02),
      rzBack: waistAxes.rz * (isMale ? 0.97 : 0.94),
      zOffset: isMale ? 0.002 : 0.006,
      bustMound: 0,
      bustSpacing,
      superExp: isMale ? 2.2 : 2.1,
    },
    {
      y: yUnderbust,
      rx: underbustAxes.rx,
      rzFront: underbustAxes.rz * (isMale ? 1.02 : 1.04),
      rzBack: underbustAxes.rz * (isMale ? 0.98 : 0.96),
      zOffset: isMale ? 0.003 : 0.007,
      bustMound: bustMound * (isMale ? 0.25 : 0.45),
      bustSpacing,
      superExp: isMale ? 2.32 : 2.2,
    },
    {
      y: yBust,
      rx: bustAxes.rx,
      rzFront: bustAxes.rz * (isMale ? 1.04 : 1.04),
      rzBack: bustAxes.rz * (isMale ? 1.0 : 0.98),
      zOffset: isMale ? 0.003 : 0.005,
      bustMound,
      bustSpacing,
      superExp: isMale ? 2.52 : 2.32,
    },
    {
      y: yUpperChest,
      rx: Math.max(upperChestAxes.rx, shoulderHalf * (isMale ? 0.96 : 0.93)),
      rzFront: upperChestAxes.rz * (isMale ? 0.99 : 0.96),
      rzBack: upperChestAxes.rz * (isMale ? 1.0 : 0.98),
      zOffset: isMale ? 0.0 : 0.001,
      bustMound: bustMound * (isMale ? 0.55 : 0.3),
      bustSpacing,
      superExp: isMale ? 2.7 : 2.55,
    },
    {
      y: yShoulder,
      rx: shoulderHalf * (isMale ? 0.99 : 0.97),
      rzFront: upperChestAxes.rz * (isMale ? 0.84 : 0.78),
      rzBack: upperChestAxes.rz * (isMale ? 0.85 : 0.8),
      zOffset: -0.002,
      bustMound: 0,
      bustSpacing,
      superExp: isMale ? 2.85 : 2.65,
    },
    {
      y: yNeckBase,
      rx: neckAxes.rx * (isMale ? 1.18 : 1.14),
      rzFront: neckAxes.rz * (isMale ? 1.12 : 1.08),
      rzBack: neckAxes.rz * (isMale ? 1.14 : 1.1),
      zOffset: -0.003,
      bustMound: 0,
      bustSpacing,
      superExp: 2.0,
    },
    {
      y: yNeckTop,
      rx: neckAxes.rx * (isMale ? 1.02 : 0.98),
      rzFront: neckAxes.rz * (isMale ? 1.0 : 0.98),
      rzBack: neckAxes.rz * (isMale ? 1.0 : 0.98),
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
  const hipIdx = legs ? 2 : 1;
  calibrateSlice(controlSlices[hipIdx], mm(m.hip));
  calibrateSlice(controlSlices[hipIdx + 1], mm(m.highHip));
  calibrateSlice(controlSlices[hipIdx + 2], mm(m.waist));
  calibrateSlice(controlSlices[hipIdx + 3], mm(m.underbust));
  calibrateSlice(controlSlices[hipIdx + 4], mm(m.bust));
  calibrateSlice(controlSlices[hipIdx + 5], mm(m.bust * (isMale ? 0.97 : 0.94)));
  calibrateSlice(controlSlices[hipIdx + 8], mm(m.neck));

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

  const torsoIndexCount = indices.length;

  // Sculpted atelier linen arms & Stockman Paris wooden hands:
  // - `armSpecs` are always computed so `armVisuals` (`Half` + `Full + Hand`) are toggleable on ANY dress form.
  // - `colliderProxy.arms` is attached strictly when `arms = true` so sleeved patterns stay collision-free
  //   even if arms are visually hidden, while sleeveless projects incur zero arm-collider overhead.
  const armSpecs: MannequinArmCollider[] = [];
  const rStart = isMale
    ? Math.max(0.046, Math.min(0.06, mm(m.bust) * 0.052))
    : Math.max(0.04, Math.min(0.054, mm(m.bust) * 0.049));
  const rEnd = rStart * 0.72;
  const armLen = Math.min(0.46, Math.max(0.34, mm(m.armLength) * 0.74));
  const shoulderSlice = interpolateSlice(controlSlices, yShoulder);
  for (const side of ['left', 'right'] as const) {
    const sign = side === 'left' ? 1 : -1;
    const sx = sign * (shoulderHalf * (isMale ? 0.96 : 0.95));
    const sy = yShoulder - rStart * (isMale ? 0.74 : 0.65);
    const sz = shoulderSlice.zOffset;
    // Natural Alvanon/Wolf ~14.4° atelier arm hang (relaxed silhouette with clean underarm seam clearance)
    const ex = sx + sign * armLen * 0.248;
    const ey = sy - armLen * 0.968;
    const ez = sz + armLen * 0.032;
    armSpecs.push({
      side,
      start: { x: sx, y: sy, z: sz },
      end: { x: ex, y: ey, z: ez },
      startRadius: rStart,
      endRadius: rEnd,
    });
  }
  const armColliders: MannequinArmCollider[] = arms ? armSpecs : [];
  const armVisuals: MannequinArmVisualBundle = buildAtelierArmVisuals(
    armSpecs,
    mm(m.armLength),
    isMale,
  );

  // Sculpted seamless Y-bifurcated Couture Half-Leg form + poseable skeletal rig
  // (3 anatomical invisible leg capsules per leg: thigh -> upper calf belly -> slender ankle):
  // - `legSpecs` & `legVisuals` (`Couture Legs`) are always computed for instant 0ms switching.
  // - `colliderProxy.legs` is attached strictly when `legs = true` for collision-free full-length trouser draping.
  const hipSlice = controlSlices[hipIdx];
  const hipRx = hipSlice.rx;
  const hipScale = mm(m.hip) / 0.96;
  const heightScale = mm(m.height) / 1.68;
  const rThighTop = Math.min(hipRx * 0.488, (isMale ? 0.085 : 0.084) * hipScale);
  const rKnee = rThighTop * (isMale ? 0.74 : 0.73);
  const rCalfPeak = rThighTop * (isMale ? 0.75 : 0.74);
  const rAnkle = rThighTop * (isMale ? 0.48 : 0.465);
  const xHipLeg = hipRx * 0.518;
  const xKneeLeg = hipRx * 0.505;
  const xCalfLeg = hipRx * 0.508;
  const xAnkleLeg = hipRx * 0.512;
  // Position upper thigh axis naturally beneath the anatomical hip joint (eliminates front pelvis overhang!)
  const zHipLeg = hipSlice.zOffset + 0.007;
  const zKneeLeg = zHipLeg + 0.005;
  const zCalfLeg = zHipLeg - 0.007;
  const zAnkleLeg = zHipLeg - 0.010;

  const legSpecs: MannequinArmCollider[] = [];
  for (const side of ['left', 'right'] as const) {
    const sign = side === 'left' ? 1 : -1;
    // 1. Thigh capsule (hip socket -> knee)
    legSpecs.push({
      side,
      start: { x: sign * xHipLeg, y: yCrotch + 0.012, z: zHipLeg },
      end: { x: sign * xKneeLeg, y: yKnee, z: zKneeLeg },
      startRadius: rThighTop,
      endRadius: rKnee,
    });
    // 2. Upper calf capsule (knee -> gastrocnemius calf belly)
    legSpecs.push({
      side,
      start: { x: sign * xKneeLeg, y: yKnee, z: zKneeLeg },
      end: { x: sign * xCalfLeg, y: yCalfPeak, z: zCalfLeg },
      startRadius: rKnee,
      endRadius: rCalfPeak,
    });
    // 3. Lower calf capsule (calf belly -> slender ankle)
    legSpecs.push({
      side,
      start: { x: sign * xCalfLeg, y: yCalfPeak, z: zCalfLeg },
      end: { x: sign * xAnkleLeg, y: yAnkle, z: zAnkleLeg },
      startRadius: rCalfPeak,
      endRadius: rAnkle,
    });
  }
  const legColliders: MannequinArmCollider[] = legs ? legSpecs : [];
  const legVisuals: MannequinLegVisualBundle = buildSeamlessBifurcatedBodyVisuals({
    controlSlices,
    hipRx,
    hipRzFront: hipSlice.rzFront,
    hipRzBack: hipSlice.rzBack,
    hipZOffset: hipSlice.zOffset,
    yNeckTop,
    yNeckBase,
    yShoulder,
    yBust,
    yWaist,
    yHighHip,
    yHip,
    yCrotch,
    yHalfLegCut,
    yKnee,
    yCalfPeak,
    yAnkle,
    hipScale,
    heightScale,
    rThighTop,
    rKnee,
    rCalfPeak,
    rAnkle,
    isMale,
  });

  // Build poseable skeletal rig (15-joint hierarchy ready for future pose switching & animation)
  const leftArmSpec = armSpecs.find((a) => a.side === 'left')!;
  const rightArmSpec = armSpecs.find((a) => a.side === 'right')!;
  const midPt = (a: Point3D, b: Point3D, t = 0.5): Point3D => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  });
  const jointOrder: MannequinJointName[] = [
    'pelvis',
    'spine',
    'neck',
    'shoulder_l',
    'elbow_l',
    'wrist_l',
    'shoulder_r',
    'elbow_r',
    'wrist_r',
    'hip_l',
    'knee_l',
    'ankle_l',
    'hip_r',
    'knee_r',
    'ankle_r',
  ];
  const joints: Record<MannequinJointName, MannequinJointSpec> = {
    pelvis: { name: 'pelvis', parent: null, restPosition: { x: 0, y: yHip, z: zHipLeg }, rotationRad: [0, 0, 0] },
    spine: { name: 'spine', parent: 'pelvis', restPosition: { x: 0, y: yWaist, z: 0 }, rotationRad: [0, 0, 0] },
    neck: { name: 'neck', parent: 'spine', restPosition: { x: 0, y: yNeckBase, z: -0.003 }, rotationRad: [0, 0, 0] },
    shoulder_l: { name: 'shoulder_l', parent: 'spine', restPosition: { ...leftArmSpec.start }, rotationRad: [0, 0, 0] },
    elbow_l: { name: 'elbow_l', parent: 'shoulder_l', restPosition: midPt(leftArmSpec.start, leftArmSpec.end, 0.52), rotationRad: [0, 0, 0] },
    wrist_l: { name: 'wrist_l', parent: 'elbow_l', restPosition: { ...leftArmSpec.end }, rotationRad: [0, 0, 0] },
    shoulder_r: { name: 'shoulder_r', parent: 'spine', restPosition: { ...rightArmSpec.start }, rotationRad: [0, 0, 0] },
    elbow_r: { name: 'elbow_r', parent: 'shoulder_r', restPosition: midPt(rightArmSpec.start, rightArmSpec.end, 0.52), rotationRad: [0, 0, 0] },
    wrist_r: { name: 'wrist_r', parent: 'elbow_r', restPosition: { ...rightArmSpec.end }, rotationRad: [0, 0, 0] },
    hip_l: { name: 'hip_l', parent: 'pelvis', restPosition: { x: xHipLeg, y: yCrotch + 0.02, z: zHipLeg }, rotationRad: [0, 0, 0] },
    knee_l: { name: 'knee_l', parent: 'hip_l', restPosition: { x: xKneeLeg, y: yKnee, z: zKneeLeg }, rotationRad: [0, 0, 0] },
    ankle_l: { name: 'ankle_l', parent: 'knee_l', restPosition: { x: xAnkleLeg, y: yAnkle, z: zAnkleLeg }, rotationRad: [0, 0, 0] },
    hip_r: { name: 'hip_r', parent: 'pelvis', restPosition: { x: -xHipLeg, y: yCrotch + 0.02, z: zHipLeg }, rotationRad: [0, 0, 0] },
    knee_r: { name: 'knee_r', parent: 'hip_r', restPosition: { x: -xKneeLeg, y: yKnee, z: zKneeLeg }, rotationRad: [0, 0, 0] },
    ankle_r: { name: 'ankle_r', parent: 'knee_r', restPosition: { x: -xAnkleLeg, y: yAnkle, z: zAnkleLeg }, rotationRad: [0, 0, 0] },
  };
  const rig: CompiledMannequinRig = {
    schemaVersion: 'lunarstitch.mannequin-rig/1',
    poseId: 'atelier_stand',
    joints,
    jointOrder,
  };

  const normals = computeVertexNormals(positions, indices);

  const ringPolyline = (yTarget: number, offset = 0.0008): Point3D[] => {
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
    cf_crotch: {
      name: 'cf_crotch',
      position: { x: 0, y: yCrotch, z: hipSlice.zOffset + hipAxes.rz * 0.42 },
      normal: { x: 0, y: -0.5, z: 0.866 },
      description: 'Center-front crotch level',
    },
    cb_crotch: {
      name: 'cb_crotch',
      position: { x: 0, y: yCrotch, z: hipSlice.zOffset - hipAxes.rz * 0.48 },
      normal: { x: 0, y: -0.5, z: -0.866 },
      description: 'Center-back crotch level',
    },
    knee_l: {
      name: 'knee_l',
      position: { x: xKneeLeg, y: yKnee, z: zKneeLeg + rKnee },
      normal: { x: 0, y: 0, z: 1 },
      description: 'Left patella / knee level',
    },
    knee_r: {
      name: 'knee_r',
      position: { x: -xKneeLeg, y: yKnee, z: zKneeLeg + rKnee },
      normal: { x: 0, y: 0, z: 1 },
      description: 'Right patella / knee level',
    },
    ankle_l: {
      name: 'ankle_l',
      position: { x: xAnkleLeg, y: yAnkle, z: zAnkleLeg },
      normal: { x: 0, y: -1, z: 0 },
      description: 'Left ankle level',
    },
    ankle_r: {
      name: 'ankle_r',
      position: { x: -xAnkleLeg, y: yAnkle, z: zAnkleLeg },
      normal: { x: 0, y: -1, z: 0 },
      description: 'Right ankle level',
    },
  };

  const measurementRings: Record<string, Point3D[]> = {
    neck: ringPolyline(yNeckBase),
    bust: ringPolyline(yBust),
    waist: ringPolyline(yWaist),
    hip: ringPolyline(yHip),
  };

  const maxRx = Math.max(...controlSlices.map((s) => s.rx));
  const maxRz = Math.max(...controlSlices.map((s) => Math.max(s.rzFront, s.rzBack)));

  let minX = -maxRx;
  let maxX = maxRx;
  let minY = yPelvisBottom;
  let maxY = yNeckTop;
  let minZ = -maxRz;
  let maxZ = maxRz + bustMound;
  for (const limb of [...armColliders, ...legColliders]) {
    minX = Math.min(minX, limb.start.x - limb.startRadius, limb.end.x - limb.endRadius);
    maxX = Math.max(maxX, limb.start.x + limb.startRadius, limb.end.x + limb.endRadius);
    minY = Math.min(minY, limb.start.y - limb.startRadius, limb.end.y - limb.endRadius);
    maxY = Math.max(maxY, limb.start.y + limb.startRadius, limb.end.y + limb.endRadius);
    minZ = Math.min(minZ, limb.start.z - limb.startRadius, limb.end.z - limb.endRadius);
    maxZ = Math.max(maxZ, limb.start.z + limb.startRadius, limb.end.z + limb.endRadius);
  }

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
      ...(armColliders.length > 0 ? { arms: armColliders } : {}),
      ...(legColliders.length > 0 ? { legs: legColliders } : {}),
      bounds: {
        min: { x: minX, y: minY, z: minZ },
        max: { x: maxX, y: maxY, z: maxZ },
      },
    },
    mesh: { positions, normals, indices, uvs, torsoIndexCount },
    defaultArmMode: arms ? 'half' : 'off',
    armVisuals,
    defaultLegMode: legs ? 'half' : 'off',
    legVisuals,
    rig,
  };
}

interface ArmCrossSection {
  center: Point3D;
  tangent: Point3D;
  eOut: Point3D;
  eFront: Point3D;
  rOut: number;
  rFront: number;
  vCoord: number;
}

function normalize3(x: number, y: number, z: number): Point3D {
  const len = Math.hypot(x, y, z) || 1;
  return { x: x / len, y: y / len, z: z / len };
}

function cross3(a: Point3D, b: Point3D): Point3D {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function makeArmFrame(tangent: Point3D, sideSign: number): { eOut: Point3D; eFront: Point3D } {
  // Construct twist-free orthonormal frame (eOut = lateral outward, eFront = anterior +Z)
  const t = normalize3(tangent.x, tangent.y, tangent.z);
  const fDot = t.z; // dot((0,0,1), t)
  const eFront = normalize3(-fDot * t.x, -fDot * t.y, 1 - fDot * t.z);
  let eOut = cross3(eFront, t);
  // Ensure eOut points laterally outward (`sign * eOut.x > 0`)
  if (eOut.x * sideSign < 0) {
    eOut = { x: -eOut.x, y: -eOut.y, z: -eOut.z };
  }
  eOut = normalize3(eOut.x, eOut.y, eOut.z);
  return { eOut, eFront };
}

function appendLoftedArmLinenAndCap(
  linenPos: number[],
  linenUvs: number[],
  linenIdx: number[],
  capPos: number[],
  capUvs: number[],
  capIdx: number[],
  sections: ArmCrossSection[],
  radialSteps: number,
): void {
  if (sections.length < 2) return;
  const stride = radialSteps + 1;
  const baseV = linenPos.length / 3;

  // Determine consistent winding so outward normals face away from the arm axis
  const mid = sections[Math.min(2, sections.length - 1)];
  const sampleP = (s: ArmCrossSection, th: number): Point3D => {
    const ct = Math.cos(th);
    const st = Math.sin(th);
    return {
      x: s.center.x + s.eOut.x * (ct * s.rOut) + s.eFront.x * (st * s.rFront),
      y: s.center.y + s.eOut.y * (ct * s.rOut) + s.eFront.y * (st * s.rFront),
      z: s.center.z + s.eOut.z * (ct * s.rOut) + s.eFront.z * (st * s.rFront),
    };
  };

  for (let si = 0; si < sections.length; si += 1) {
    const s = sections[si];
    for (let ri = 0; ri <= radialSteps; ri += 1) {
      const u = ri / radialSteps;
      const th = u * Math.PI * 2;
      const p = sampleP(s, th);
      linenPos.push(p.x, p.y, p.z);
      linenUvs.push(u, s.vCoord);
    }
  }

  // Verify outward normal orientation on first quad
  const p0 = sampleP(sections[1], 0);
  const p1 = sampleP(sections[1], (Math.PI * 2) / radialSteps);
  const p2 = sampleP(sections[2], 0);
  const eA = { x: p2.x - p0.x, y: p2.y - p0.y, z: p2.z - p0.z };
  const eB = { x: p1.x - p0.x, y: p1.y - p0.y, z: p1.z - p0.z };
  const testN = cross3(eA, eB);
  const outVec = {
    x: p0.x - mid.center.x,
    y: p0.y - mid.center.y,
    z: p0.z - mid.center.z,
  };
  const flipWinding = testN.x * outVec.x + testN.y * outVec.y + testN.z * outVec.z < 0;

  for (let si = 0; si < sections.length - 1; si += 1) {
    for (let ri = 0; ri < radialSteps; ri += 1) {
      const i0 = baseV + si * stride + ri;
      const i1 = i0 + 1;
      const i2 = baseV + (si + 1) * stride + ri;
      const i3 = i2 + 1;
      if (flipWinding) {
        linenIdx.push(i0, i1, i3, i0, i3, i2);
      } else {
        linenIdx.push(i0, i2, i3, i0, i3, i1);
      }
    }
  }

  // Turned walnut/brass flat atelier end-cap disc with crisp 3.5 mm bevel rim & subtle recessed medallion
  const endSec = sections[sections.length - 1];
  const capBase = capPos.length / 3;
  const rings: Array<{ scale: number; axialOffset: number }> = [
    { scale: 1.0, axialOffset: -0.0012 }, // flush collar tucked 1.2 mm into linen lip
    { scale: 0.99, axialOffset: 0.0018 }, // crisp bevel shoulder
    { scale: 0.9, axialOffset: 0.0042 }, // flat outer bevel rim
    { scale: 0.72, axialOffset: 0.0046 }, // slight chamfer lip
    { scale: 0.66, axialOffset: 0.0028 }, // subtle recessed atelier medallion plate
  ];

  const capPoint = (scale: number, axialOffset: number, th: number): Point3D => {
    const ct = Math.cos(th);
    const st = Math.sin(th);
    return {
      x:
        endSec.center.x +
        endSec.tangent.x * axialOffset +
        endSec.eOut.x * (ct * endSec.rOut * scale) +
        endSec.eFront.x * (st * endSec.rFront * scale),
      y:
        endSec.center.y +
        endSec.tangent.y * axialOffset +
        endSec.eOut.y * (ct * endSec.rOut * scale) +
        endSec.eFront.y * (st * endSec.rFront * scale),
      z:
        endSec.center.z +
        endSec.tangent.z * axialOffset +
        endSec.eOut.z * (ct * endSec.rOut * scale) +
        endSec.eFront.z * (st * endSec.rFront * scale),
    };
  };

  for (let k = 0; k < rings.length; k += 1) {
    const { scale, axialOffset } = rings[k];
    for (let ri = 0; ri <= radialSteps; ri += 1) {
      const u = ri / radialSteps;
      const p = capPoint(scale, axialOffset, u * Math.PI * 2);
      capPos.push(p.x, p.y, p.z);
      capUvs.push(u, k / rings.length);
    }
  }
  const centerIdx = capPos.length / 3;
  const cEnd = capPoint(0, 0.0032, 0);
  capPos.push(cEnd.x, cEnd.y, cEnd.z);
  capUvs.push(0.5, 1);

  for (let k = 0; k < rings.length - 1; k += 1) {
    for (let ri = 0; ri < radialSteps; ri += 1) {
      const i0 = capBase + k * stride + ri;
      const i1 = i0 + 1;
      const i2 = capBase + (k + 1) * stride + ri;
      const i3 = i2 + 1;
      if (flipWinding) {
        capIdx.push(i0, i1, i3, i0, i3, i2);
      } else {
        capIdx.push(i0, i2, i3, i0, i3, i1);
      }
    }
  }
  const lastRingStart = capBase + (rings.length - 1) * stride;
  for (let ri = 0; ri < radialSteps; ri += 1) {
    const a = lastRingStart + ri;
    const b = a + 1;
    // Outward normal on end cap points along +endSec.tangent for both left and right arms
    if (flipWinding) capIdx.push(centerIdx, a, b);
    else capIdx.push(centerIdx, b, a);
  }
}

function buildAtelierArmVisuals(
  armColliders: MannequinArmCollider[],
  anatomicalArmLenM: number,
  isMale: boolean,
): MannequinArmVisualBundle {
  const halfLinenPos: number[] = [];
  const halfLinenUvs: number[] = [];
  const halfLinenIdx: number[] = [];
  const halfCapPos: number[] = [];
  const halfCapUvs: number[] = [];
  const halfCapIdx: number[] = [];
  const halfTapes: Point3D[][] = [];

  const fullLinenPos: number[] = [];
  const fullLinenUvs: number[] = [];
  const fullLinenIdx: number[] = [];
  const fullCapPos: number[] = [];
  const fullCapUvs: number[] = [];
  const fullCapIdx: number[] = [];
  const fullHandPos: number[] = [];
  const fullHandUvs: number[] = [];
  const fullHandIdx: number[] = [];
  const fullTapes: Point3D[][] = [];

  const radialSteps = 28;

  for (const arm of armColliders) {
    const sign = arm.side === 'left' ? 1 : -1;
    const bax = arm.end.x - arm.start.x;
    const bay = arm.end.y - arm.start.y;
    const baz = arm.end.z - arm.start.z;
    const Lcol = Math.hypot(bax, bay, baz) || 1e-6;
    const axis = { x: bax / Lcol, y: bay / Lcol, z: baz / Lcol };
    const baseFrame = makeArmFrame(axis, sign);

    // ------------------------------------------------------------------
    // 1. HALF ARM (Alvanon / Stockman sculpted half-arm stub, ~24.5 cm — peaks cleanly past short sleeves)
    //    Elliptical cross-section (1.13:1 front-back vs lateral) stays strictly inside the physics collider
    //    envelope (`max(rOut, rFront) <= rCollider(s) - 1mm`) so cloth NEVER pokes through at the deltoid!
    // ------------------------------------------------------------------
    const halfLen = Math.min(0.268, Math.max(0.235, anatomicalArmLenM * 0.415));
    const halfSections: ArmCrossSection[] = [];
    // Soft deltoid dome tucked strictly inside the physics arm shoulder sphere (`<= 0.96 * startRadius`)
    const domeSteps = 6;
    for (let i = 0; i < domeSteps; i += 1) {
      const f = i / domeSteps;
      const ang = -Math.PI * 0.5 + f * (Math.PI * 0.5);
      const s = Math.sin(ang) * arm.startRadius * 0.92;
      const domeScale = Math.max(0.015, Math.cos(ang));
      halfSections.push({
        center: {
          x: arm.start.x + axis.x * s - sign * arm.startRadius * 0.08 * (1 - f),
          y: arm.start.y + axis.y * s + arm.startRadius * 0.04 * (1 - f),
          z: arm.start.z + axis.z * s,
        },
        tangent: axis,
        eOut: baseFrame.eOut,
        eFront: baseFrame.eFront,
        rOut: arm.startRadius * 0.85 * domeScale,
        rFront: arm.startRadius * 0.96 * domeScale,
        vCoord: f * 0.14,
      });
    }

    const halfBodySteps = 16;
    for (let i = 0; i <= halfBodySteps; i += 1) {
      const t = i / halfBodySteps;
      const s = t * halfLen;
      const colliderR =
        arm.startRadius + (arm.endRadius - arm.startRadius) * Math.min(1, s / Math.max(1e-4, Lcol));
      // Subtle anatomical deltoid & bicep contour normalized strictly inside colliderR
      const deltoidSwell = Math.exp(-Math.pow((t - 0.14) / 0.22, 2)) * (isMale ? 0.03 : 0.02);
      const bicepFullness = Math.exp(-Math.pow((t - 0.56) / 0.3, 2)) * (isMale ? 0.035 : 0.022);
      const rEnv = Math.min(colliderR * 0.975, colliderR * (0.94 + deltoidSwell + bicepFullness));
      // Slight rounded tuck at the very end lip (last 5% of length) for tailored linen seam look
      const lipTuck = t > 0.94 ? 1 - 0.025 * smoothstep((t - 0.94) / 0.06) : 1;
      halfSections.push({
        center: {
          x: arm.start.x + axis.x * s,
          y: arm.start.y + axis.y * s,
          z: arm.start.z + axis.z * s,
        },
        tangent: axis,
        eOut: baseFrame.eOut,
        eFront: baseFrame.eFront,
        rOut: rEnv * 0.875 * lipTuck,
        rFront: rEnv * 0.99 * lipTuck,
        vCoord: 0.14 + t * 0.86,
      });
    }

    appendLoftedArmLinenAndCap(
      halfLinenPos,
      halfLinenUvs,
      halfLinenIdx,
      halfCapPos,
      halfCapUvs,
      halfCapIdx,
      halfSections,
      radialSteps,
    );

    // Subtle atelier lateral plumb tape + bicep measurement ring on half arm
    const halfLateralTape: Point3D[] = [];
    for (let i = domeSteps; i < halfSections.length; i += 1) {
      const sec = halfSections[i];
      halfLateralTape.push({
        x: sec.center.x + sec.eOut.x * (sec.rOut + 0.0014),
        y: sec.center.y + sec.eOut.y * (sec.rOut + 0.0014),
        z: sec.center.z + sec.eOut.z * (sec.rOut + 0.0014),
      });
    }
    halfTapes.push(halfLateralTape);

    const bicepSec = halfSections[domeSteps + Math.round(halfBodySteps * 0.58)];
    const bicepRing: Point3D[] = [];
    for (let ri = 0; ri <= 36; ri += 1) {
      const th = (ri / 36) * Math.PI * 2;
      const ct = Math.cos(th);
      const st = Math.sin(th);
      bicepRing.push({
        x:
          bicepSec.center.x +
          bicepSec.eOut.x * (ct * (bicepSec.rOut + 0.0014)) +
          bicepSec.eFront.x * (st * (bicepSec.rFront + 0.0014)),
        y:
          bicepSec.center.y +
          bicepSec.eOut.y * (ct * (bicepSec.rOut + 0.0014)) +
          bicepSec.eFront.y * (st * (bicepSec.rFront + 0.0014)),
        z:
          bicepSec.center.z +
          bicepSec.eOut.z * (ct * (bicepSec.rOut + 0.0014)) +
          bicepSec.eFront.z * (st * (bicepSec.rFront + 0.0014)),
      });
    }
    halfTapes.push(bicepRing);

    // ------------------------------------------------------------------
    // 2. FULL ARM (Wolf / Bunka anatomical draping arm with natural ~15° elbow bend)
    // ------------------------------------------------------------------
    const fullLen = Math.min(0.54, Math.max(0.47, anatomicalArmLenM * 0.87));
    const upperFrac = 0.49;
    const elbowU = upperFrac;
    const upperLen = fullLen * upperFrac;
    const forearmLen = fullLen * (1 - upperFrac);

    // Forearm bends naturally forward (~15.5°) and subtly inward (~3.5°) from the upper-arm axis
    const forearmDir = normalize3(
      axis.x - sign * 0.065,
      axis.y + 0.045,
      axis.z + 0.275,
    );
    const elbowCenter: Point3D = {
      x: arm.start.x + axis.x * upperLen,
      y: arm.start.y + axis.y * upperLen,
      z: arm.start.z + axis.z * upperLen - 0.008,
    };

    // Smooth C2-like centerline evaluation: quadratic Bezier blend around the elbow joint
    const evalFullCenter = (u: number): Point3D => {
      const blendHalf = 0.14;
      if (u <= elbowU - blendHalf) {
        const s = (u / elbowU) * upperLen;
        return {
          x: arm.start.x + axis.x * s,
          y: arm.start.y + axis.y * s,
          z: arm.start.z + axis.z * s - 0.008 * smoothstep(u / elbowU),
        };
      }
      if (u >= elbowU + blendHalf) {
        const f = (u - elbowU) / (1 - elbowU);
        return {
          x: elbowCenter.x + forearmDir.x * (f * forearmLen),
          y: elbowCenter.y + forearmDir.y * (f * forearmLen),
          z: elbowCenter.z + forearmDir.z * (f * forearmLen),
        };
      }
      const bT = (u - (elbowU - blendHalf)) / (2 * blendHalf);
      const p0: Point3D = {
        x: arm.start.x + axis.x * ((elbowU - blendHalf) / elbowU) * upperLen,
        y: arm.start.y + axis.y * ((elbowU - blendHalf) / elbowU) * upperLen,
        z:
          arm.start.z +
          axis.z * ((elbowU - blendHalf) / elbowU) * upperLen -
          0.008 * smoothstep((elbowU - blendHalf) / elbowU),
      };
      const p1 = elbowCenter;
      const f2 = blendHalf / (1 - elbowU);
      const p2: Point3D = {
        x: elbowCenter.x + forearmDir.x * (f2 * forearmLen),
        y: elbowCenter.y + forearmDir.y * (f2 * forearmLen),
        z: elbowCenter.z + forearmDir.z * (f2 * forearmLen),
      };
      const om = 1 - bT;
      return {
        x: om * om * p0.x + 2 * om * bT * p1.x + bT * bT * p2.x,
        y: om * om * p0.y + 2 * om * bT * p1.y + bT * bT * p2.y,
        z: om * om * p0.z + 2 * om * bT * p1.z + bT * bT * p2.z,
      };
    };

    const fullSections: ArmCrossSection[] = [];
    // Reuse the identical shoulder dome so upper shoulder matches seamlessly
    for (let i = 0; i < domeSteps; i += 1) {
      fullSections.push({
        ...halfSections[i],
        vCoord: (i / domeSteps) * 0.08,
      });
    }

    const fullBodySteps = 30;
    for (let i = 0; i <= fullBodySteps; i += 1) {
      const u = i / fullBodySteps;
      const c = evalFullCenter(u);
      const cPrev = evalFullCenter(Math.max(0, u - 0.015));
      const cNext = evalFullCenter(Math.min(1, u + 0.015));
      const tan = normalize3(cNext.x - cPrev.x, cNext.y - cPrev.y, cNext.z - cPrev.z);
      const frame = makeArmFrame(tan, sign);

      const sApprox = u * fullLen;
      const colliderR =
        arm.startRadius + (arm.endRadius - arm.startRadius) * Math.min(1, sApprox / Math.max(1e-4, Lcol));

      // Anatomical upper arm -> elbow -> forearm muscle swell -> oval wrist taper
      // Upper arm (u <= 0.45) stays strictly inside colliderR so cloth sleeves never poke through at deltoid!
      const deltoid = Math.exp(-Math.pow((u - 0.08) / 0.12, 2)) * (isMale ? 0.03 : 0.02);
      const bicep = Math.exp(-Math.pow((u - 0.28) / 0.15, 2)) * (isMale ? 0.035 : 0.02);
      const elbowPinch = -Math.exp(-Math.pow((u - 0.49) / 0.07, 2)) * 0.035;
      const forearmSwell = Math.exp(-Math.pow((u - 0.62) / 0.12, 2)) * (isMale ? 0.055 : 0.035);
      const baseTaper = 0.94 - 0.42 * u;
      const rawR = arm.startRadius * Math.max(0.46, baseTaper + deltoid + bicep + elbowPinch + forearmSwell);
      const upperBlend = 1 - smoothstep((u - 0.35) / 0.2);
      const rEnv = rawR * (1 - upperBlend) + Math.min(rawR, colliderR * 0.975) * upperBlend;
      const lipTuck = u > 0.96 ? 1 - 0.02 * smoothstep((u - 0.96) / 0.04) : 1;

      // Sleek elliptical contour strictly <= rEnv (0.99 front-back, 0.875 -> 0.80 lateral toward oval wrist)
      const outRatio = 0.875 - 0.075 * smoothstep((u - 0.55) / 0.45);
      const frontRatio = 0.99;

      fullSections.push({
        center: c,
        tangent: tan,
        eOut: frame.eOut,
        eFront: frame.eFront,
        rOut: rEnv * outRatio * lipTuck,
        rFront: rEnv * frontRatio * lipTuck,
        vCoord: 0.08 + u * 0.92,
      });
    }

    appendLoftedArmLinenAndCap(
      fullLinenPos,
      fullLinenUvs,
      fullLinenIdx,
      fullCapPos,
      fullCapUvs,
      fullCapIdx,
      fullSections,
      radialSteps,
    );

    // Sculpted Stockman Paris warm-wood articulated hand attached at distal wrist ferrule
    appendStockmanWoodHand(
      fullHandPos,
      fullHandUvs,
      fullHandIdx,
      fullSections[fullSections.length - 1],
      isMale,
    );

    // Lateral atelier seam line + elbow circumference tape on full arm
    const fullLateralTape: Point3D[] = [];
    for (let i = domeSteps; i < fullSections.length; i += 1) {
      const sec = fullSections[i];
      fullLateralTape.push({
        x: sec.center.x + sec.eOut.x * (sec.rOut + 0.0014),
        y: sec.center.y + sec.eOut.y * (sec.rOut + 0.0014),
        z: sec.center.z + sec.eOut.z * (sec.rOut + 0.0014),
      });
    }
    fullTapes.push(fullLateralTape);

    const elbowSec = fullSections[domeSteps + Math.round(fullBodySteps * elbowU)];
    const elbowRing: Point3D[] = [];
    for (let ri = 0; ri <= 36; ri += 1) {
      const th = (ri / 36) * Math.PI * 2;
      const ct = Math.cos(th);
      const st = Math.sin(th);
      elbowRing.push({
        x:
          elbowSec.center.x +
          elbowSec.eOut.x * (ct * (elbowSec.rOut + 0.0014)) +
          elbowSec.eFront.x * (st * (elbowSec.rFront + 0.0014)),
        y:
          elbowSec.center.y +
          elbowSec.eOut.y * (ct * (elbowSec.rOut + 0.0014)) +
          elbowSec.eFront.y * (st * (elbowSec.rFront + 0.0014)),
        z:
          elbowSec.center.z +
          elbowSec.eOut.z * (ct * (elbowSec.rOut + 0.0014)) +
          elbowSec.eFront.z * (st * (elbowSec.rFront + 0.0014)),
      });
    }
    fullTapes.push(elbowRing);
  }

  return {
    halfLinen: {
      positions: halfLinenPos,
      normals: computeVertexNormals(halfLinenPos, halfLinenIdx),
      indices: halfLinenIdx,
      uvs: halfLinenUvs,
    },
    halfEndCaps: {
      positions: halfCapPos,
      normals: computeVertexNormals(halfCapPos, halfCapIdx),
      indices: halfCapIdx,
      uvs: halfCapUvs,
    },
    halfTapes,
    fullLinen: {
      positions: fullLinenPos,
      normals: computeVertexNormals(fullLinenPos, fullLinenIdx),
      indices: fullLinenIdx,
      uvs: fullLinenUvs,
    },
    fullEndCaps: {
      positions: fullCapPos,
      normals: computeVertexNormals(fullCapPos, fullCapIdx),
      indices: fullCapIdx,
      uvs: fullCapUvs,
    },
    fullWoodHands: {
      positions: fullHandPos,
      normals: computeVertexNormals(fullHandPos, fullHandIdx),
      indices: fullHandIdx,
      uvs: fullHandUvs,
    },
    fullTapes,
  };
}

/**
 * Appends a closed, automatically outward-wound organic lofted wooden mesh
 * (used for Stockman Paris ball wrist joint, contoured palm/finger blade, and opposing thumb).
 */
function appendOrganicWoodLoft(
  pos: number[],
  uvs: number[],
  idx: number[],
  ringCount: number,
  radialSteps: number,
  evalRingPoint: (ri: number, th: number) => Point3D,
  evalRingCenter: (ri: number) => Point3D,
): void {
  if (ringCount < 3) return;
  const stride = radialSteps + 1;
  const baseV = pos.length / 3;

  for (let si = 0; si < ringCount; si += 1) {
    const vCoord = si / (ringCount - 1);
    for (let ri = 0; ri <= radialSteps; ri += 1) {
      const u = ri / radialSteps;
      const p = evalRingPoint(si, u * Math.PI * 2);
      pos.push(p.x, p.y, p.z);
      uvs.push(u, vCoord);
    }
  }

  // Detect outward winding automatically on a mid-section quad
  const midSi = Math.max(1, Math.min(ringCount - 2, Math.floor(ringCount * 0.45)));
  const p0 = evalRingPoint(midSi, 0);
  const p1 = evalRingPoint(midSi, (Math.PI * 2) / radialSteps);
  const p2 = evalRingPoint(midSi + 1, 0);
  const eA = { x: p2.x - p0.x, y: p2.y - p0.y, z: p2.z - p0.z };
  const eB = { x: p1.x - p0.x, y: p1.y - p0.y, z: p1.z - p0.z };
  const testN = cross3(eA, eB);
  const midC = evalRingCenter(midSi);
  const outVec = { x: p0.x - midC.x, y: p0.y - midC.y, z: p0.z - midC.z };
  const flip = testN.x * outVec.x + testN.y * outVec.y + testN.z * outVec.z < 0;

  for (let si = 0; si < ringCount - 1; si += 1) {
    for (let ri = 0; ri < radialSteps; ri += 1) {
      const i0 = baseV + si * stride + ri;
      const i1 = i0 + 1;
      const i2 = baseV + (si + 1) * stride + ri;
      const i3 = i2 + 1;
      if (flip) {
        idx.push(i0, i1, i3, i0, i3, i2);
      } else {
        idx.push(i0, i2, i3, i0, i3, i1);
      }
    }
  }
}

/**
 * Sculpts a Stockman Paris haute-couture warm-wood atelier hand anchored at `wristSec`:
 * 1. Minimalist turned-wood spherical wrist joint (`r ≈ 17mm`) providing an exact cuff-break landmark.
 * 2. Anatomically pronated sculpted palm + gently curved unified four-finger blade (palm facing inward
 *    toward the hip, smooth asymmetric index-to-pinky contour, zero spiky finger gaps to snag long cuffs).
 * 3. Separated opposing sculpted thumb creating an unmistakable thumb-web landmark for sleeve length checks.
 */
function appendStockmanWoodHand(
  pos: number[],
  uvs: number[],
  idx: number[],
  wristSec: ArmCrossSection,
  isMale: boolean,
): void {
  const scale = isMale ? 1.0 : 0.89;
  const add3 = (a: Point3D, b: Point3D, k = 1): Point3D => ({
    x: a.x + b.x * k,
    y: a.y + b.y * k,
    z: a.z + b.z * k,
  });

  // Orthonormal hand basis:
  //   hDown  = proximal -> distal along relaxed resting hand
  //   hThumb = ulnar (pinky) -> radial (thumb), pointing anteriorly (+eFront)
  //   hBack  = palmar -> dorsal back of hand, pointing laterally outward (+eOut)
  const hDown = normalize3(
    wristSec.tangent.x - wristSec.eOut.x * 0.08 - wristSec.eFront.x * 0.04,
    wristSec.tangent.y - wristSec.eOut.y * 0.08 - wristSec.eFront.y * 0.04,
    wristSec.tangent.z - wristSec.eOut.z * 0.08 - wristSec.eFront.z * 0.04,
  );
  const rawThumb = {
    x: wristSec.eFront.x + wristSec.eOut.x * 0.14,
    y: wristSec.eFront.y + wristSec.eOut.y * 0.14,
    z: wristSec.eFront.z + wristSec.eOut.z * 0.14,
  };
  const tDot = rawThumb.x * hDown.x + rawThumb.y * hDown.y + rawThumb.z * hDown.z;
  const hThumb = normalize3(
    rawThumb.x - hDown.x * tDot,
    rawThumb.y - hDown.y * tDot,
    rawThumb.z - hDown.z * tDot,
  );
  let hBack = cross3(hThumb, hDown);
  if (
    hBack.x * wristSec.eOut.x + hBack.y * wristSec.eOut.y + hBack.z * wristSec.eOut.z <
    0
  ) {
    hBack = { x: -hBack.x, y: -hBack.y, z: -hBack.z };
  }
  hBack = normalize3(hBack.x, hBack.y, hBack.z);

  // ------------------------------------------------------------------
  // Part 1: Turned-wood articulated wrist ball joint (exact cuff-break landmark)
  // ------------------------------------------------------------------
  const ballRThumb = Math.max(0.014, wristSec.rFront * 0.84);
  const ballRBack = Math.max(0.012, wristSec.rOut * 0.84);
  const ballRDown = ballRThumb * 0.92;
  const wristBallCenter = add3(wristSec.center, hDown, 0.011 * scale);
  const ballRings = 11;
  appendOrganicWoodLoft(
    pos,
    uvs,
    idx,
    ballRings,
    20,
    (si, th) => {
      const f = si / (ballRings - 1);
      const phi = -Math.PI * 0.5 + f * Math.PI;
      const cp = Math.max(0.01, Math.cos(phi));
      const sp = Math.sin(phi);
      const ct = Math.cos(th);
      const st = Math.sin(th);
      return add3(
        add3(add3(wristBallCenter, hDown, sp * ballRDown), hThumb, ct * cp * ballRThumb),
        hBack,
        st * cp * ballRBack,
      );
    },
    (si) => {
      const phi = -Math.PI * 0.5 + (si / (ballRings - 1)) * Math.PI;
      return add3(wristBallCenter, hDown, Math.sin(phi) * ballRDown);
    },
  );

  // ------------------------------------------------------------------
  // Part 2: Sculpted anatomical palm + gracefully curved four-finger blade
  // ------------------------------------------------------------------
  const palmStart = add3(wristBallCenter, hDown, 0.004 * scale);
  const handLen = 0.162 * scale;
  const handRings = 24;
  const handRadial = 26;

  const evalHandCenter = (t: number): Point3D => {
    // Straight palm (0 -> 0.48), then gentle relaxed resting curl inward toward thigh (-hBack)
    const fingerT = smoothstep((t - 0.44) / 0.56);
    const curlIn = -0.024 * scale * fingerT * fingerT;
    const forwardDrift = 0.006 * scale * smoothstep(t);
    return add3(
      add3(add3(palmStart, hDown, t * handLen), hBack, curlIn),
      hThumb,
      forwardDrift,
    );
  };

  appendOrganicWoodLoft(
    pos,
    uvs,
    idx,
    handRings,
    handRadial,
    (si, th) => {
      const t = si / (handRings - 1);
      const center = evalHandCenter(t);

      // Longitudinal width profile: narrow wrist neck -> broad metacarpal palm -> graceful tapered fingertips
      let halfW: number;
      let halfThick: number;
      if (t <= 0.05) {
        const cap = Math.sin((t / 0.05) * Math.PI * 0.5);
        halfW = Math.max(0.001, 0.021 * scale * cap);
        halfThick = Math.max(0.001, 0.012 * scale * cap);
      } else if (t <= 0.46) {
        const u = (t - 0.05) / 0.41;
        halfW = (0.021 + 0.02 * smoothstep(u)) * scale;
        halfThick = (0.012 + 0.002 * Math.sin(u * Math.PI)) * scale;
      } else if (t <= 0.91) {
        const u = (t - 0.46) / 0.45;
        halfW = (0.041 - 0.014 * Math.pow(u, 1.35)) * scale;
        halfThick = (0.0122 - 0.0058 * u) * scale;
      } else {
        const u = (t - 0.91) / 0.09;
        const tipCap = Math.max(0.02, Math.cos(u * Math.PI * 0.5));
        halfW = 0.027 * scale * tipCap;
        halfThick = 0.0064 * scale * tipCap;
      }

      // Softly squared superellipse cross-section (anatomical palm blade, rounded index/pinky edges)
      const ct = Math.cos(th);
      const st = Math.sin(th);
      const p = 2.35;
      const sx = Math.sign(ct) * Math.pow(Math.abs(ct), 2 / p);
      const sy = Math.sign(st) * Math.pow(Math.abs(st), 2 / p);

      // Subtle palmar hollow (-hBack side) and dorsal arch (+hBack side) across the palm & fingers
      const cupWeight = Math.sin(Math.min(1, t / 0.92) * Math.PI) * 0.0045 * scale;
      const palmCup = (1 - sx * sx) * cupWeight;

      // Natural asymmetric fingertip silhouette: index/middle (+hThumb side) extend ~13mm further than pinky (-hThumb)
      const tipSlope =
        0.013 * scale * smoothstep((t - 0.48) / 0.45) * (0.55 * ct - 0.25 * (2 * ct * ct - 1));

      return add3(
        add3(add3(center, hDown, tipSlope), hThumb, sx * halfW),
        hBack,
        sy * halfThick + palmCup,
      );
    },
    (si) => evalHandCenter(si / (handRings - 1)),
  );

  // ------------------------------------------------------------------
  // Part 3: Separated sculpted opposing thumb (clear thumb-web landmark)
  // ------------------------------------------------------------------
  const thumbBase = add3(
    add3(add3(palmStart, hDown, 0.022 * scale), hThumb, 0.024 * scale),
    hBack,
    -0.004 * scale,
  );
  const thumbLen = 0.072 * scale;
  const thumbRings = 14;
  const thumbRadial = 16;

  const evalThumbCenter = (t: number): Point3D => {
    // Emerges forward-downward from thenar eminence, then gently curves inward & downward toward index tip
    const sDown = (0.82 * t + 0.08 * t * t) * thumbLen;
    const sThumb = (0.48 * t - 0.14 * t * t) * thumbLen;
    const sBack = (-0.24 * t - 0.1 * t * t) * thumbLen;
    return add3(add3(add3(thumbBase, hDown, sDown), hThumb, sThumb), hBack, sBack);
  };

  appendOrganicWoodLoft(
    pos,
    uvs,
    idx,
    thumbRings,
    thumbRadial,
    (si, th) => {
      const t = si / (thumbRings - 1);
      const c = evalThumbCenter(t);
      const cPrev = evalThumbCenter(Math.max(0, t - 0.03));
      const cNext = evalThumbCenter(Math.min(1, t + 0.03));
      const tTan = normalize3(cNext.x - cPrev.x, cNext.y - cPrev.y, cNext.z - cPrev.z);
      // Local thumb cross-section basis
      const bDot = hBack.x * tTan.x + hBack.y * tTan.y + hBack.z * tTan.z;
      const eB = normalize3(
        hBack.x - tTan.x * bDot,
        hBack.y - tTan.y * bDot,
        hBack.z - tTan.z * bDot,
      );
      const eT = normalize3(
        cross3(tTan, eB).x,
        cross3(tTan, eB).y,
        cross3(tTan, eB).z,
      );

      let rA: number;
      let rB: number;
      if (t <= 0.06) {
        const cap = Math.max(0.04, Math.sin((t / 0.06) * Math.PI * 0.5));
        rA = 0.0135 * scale * cap;
        rB = 0.0115 * scale * cap;
      } else if (t <= 0.86) {
        const u = (t - 0.06) / 0.8;
        const knuckleSwell = Math.exp(-Math.pow((u - 0.58) / 0.18, 2)) * 0.0008 * scale;
        rA = (0.0135 - 0.0052 * u) * scale + knuckleSwell;
        rB = (0.0115 - 0.0044 * u) * scale + knuckleSwell;
      } else {
        const u = (t - 0.86) / 0.14;
        const tipCap = Math.max(0.03, Math.cos(u * Math.PI * 0.5));
        rA = 0.0083 * scale * tipCap;
        rB = 0.0071 * scale * tipCap;
      }

      const ct = Math.cos(th);
      const st = Math.sin(th);
      return add3(add3(c, eT, ct * rA), eB, st * rB);
    },
    (si) => evalThumbCenter(si / (thumbRings - 1)),
  );
}

interface LegProfileStation {
  frac: number;
  cxRatio: number;
  czOff: number;
  rLat: number;
  rFront: number;
  rBack: number;
}

function sampleLegProfile(
  stations: LegProfileStation[],
  frac: number,
): Omit<LegProfileStation, 'frac'> {
  if (frac <= stations[0].frac) return stations[0];
  const last = stations[stations.length - 1];
  if (frac >= last.frac) return last;
  for (let i = 0; i < stations.length - 1; i += 1) {
    const a = stations[i];
    const b = stations[i + 1];
    if (frac >= a.frac && frac <= b.frac) {
      const t = smoothstep((frac - a.frac) / Math.max(1e-6, b.frac - a.frac));
      return {
        cxRatio: a.cxRatio + (b.cxRatio - a.cxRatio) * t,
        czOff: a.czOff + (b.czOff - a.czOff) * t,
        rLat: a.rLat + (b.rLat - a.rLat) * t,
        rFront: a.rFront + (b.rFront - a.rFront) * t,
        rBack: a.rBack + (b.rBack - a.rBack) * t,
      };
    }
  }
  return last;
}

function appendTurnedCircularCap(
  capPos: number[],
  capUvs: number[],
  capIdx: number[],
  center: Point3D,
  rLat: number,
  rFront: number,
  rBack: number,
  radialSteps: number,
  isFerrule: boolean,
): void {
  const stride = radialSteps + 1;
  const baseV = capPos.length / 3;
  const rings: Array<{ scale: number; dy: number }> = isFerrule
    ? [
        { scale: 1.02, dy: 0.005 },
        { scale: 1.045, dy: 0.001 },
        { scale: 1.03, dy: -0.006 },
        { scale: 0.94, dy: -0.011 },
      ]
    : [
        { scale: 1.0, dy: 0.0015 },
        { scale: 0.99, dy: -0.002 },
        { scale: 0.9, dy: -0.0046 },
        { scale: 0.72, dy: -0.005 },
        { scale: 0.65, dy: -0.0032 },
      ];

  for (let k = 0; k < rings.length; k += 1) {
    const { scale, dy } = rings[k];
    for (let ri = 0; ri <= radialSteps; ri += 1) {
      const u = ri / radialSteps;
      const th = u * Math.PI * 2;
      const sinT = Math.sin(th);
      const cosT = Math.cos(th);
      const rz = cosT >= 0 ? rFront : rBack;
      capPos.push(
        center.x + sinT * rLat * scale,
        center.y + dy,
        center.z + cosT * rz * scale,
      );
      capUvs.push(u, k / rings.length);
    }
  }
  for (let k = 0; k < rings.length - 1; k += 1) {
    for (let ri = 0; ri < radialSteps; ri += 1) {
      const i0 = baseV + k * stride + ri;
      const i1 = i0 + 1;
      const i2 = baseV + (k + 1) * stride + ri;
      const i3 = i2 + 1;
      capIdx.push(i0, i2, i3, i0, i3, i1);
    }
  }
  if (!isFerrule) {
    const centerIdx = capPos.length / 3;
    capPos.push(center.x, center.y - 0.0036, center.z);
    capUvs.push(0.5, 1);
    const lastStart = baseV + (rings.length - 1) * stride;
    for (let ri = 0; ri < radialSteps; ri += 1) {
      capIdx.push(centerIdx, lastStart + ri + 1, lastStart + ri);
    }
  }
}

/**
 * Sculpted minimalist Stockman Paris warm-wood foot last resting flush at y = 0.000 m
 * (matching the sculpted warm-wood articulated hands of `Full + Hand`).
 */
function appendSculptedWoodFoot(
  pos: number[],
  uvs: number[],
  idx: number[],
  ankleCenter: Point3D,
  rAnkleLat: number,
  rAnkleZ: number,
  sideSign: 1 | -1,
  heightScale: number,
  isMale: boolean,
): void {
  const yaw = sideSign * 0.095; // ~5.5 deg poised natural atelier outward turn
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const toWorld = (lx: number, ly: number, lz: number): Point3D => ({
    x: ankleCenter.x + lx * cosY + lz * sinY,
    y: ly,
    z: ankleCenter.z - lx * sinY + lz * cosY,
  });

  // 1. Short sculpted wooden ankle stem connecting walnut ferrule smoothly into heel/instep
  const stemRings = 8;
  const stemRadial = 20;
  const stemTopY = ankleCenter.y - 0.004;
  const stemBotY = Math.max(0.032, ankleCenter.y * 0.45);
  appendOrganicWoodLoft(
    pos,
    uvs,
    idx,
    stemRings,
    stemRadial,
    (si, th) => {
      const t = si / (stemRings - 1);
      const y = stemTopY + (stemBotY - stemTopY) * t;
      const flare = 1 + 0.14 * smoothstep(t);
      const rx = rAnkleLat * 0.90 * flare;
      const rz = rAnkleZ * 0.94 * flare;
      return toWorld(Math.sin(th) * rx, y, Math.cos(th) * rz + 0.004 * t);
    },
    (si) => {
      const t = si / (stemRings - 1);
      return toWorld(0, stemTopY + (stemBotY - stemTopY) * t, 0.004 * t);
    },
  );

  // 2. Minimalist shoe-last foot volume from rounded heel (-zHeel) through instep arch to almond toe (+zToe)
  const footLen = (isMale ? 0.246 : 0.222) * heightScale;
  const zHeel = -footLen * 0.26;
  const zToe = footLen * 0.74;
  const maxHalfW = (isMale ? 0.046 : 0.040) * heightScale;
  const footRings = 24;
  const footRadial = 24;

  const evalFootSlice = (t: number): { z: number; xOff: number; halfW: number; yBot: number; yTop: number } => {
    const z = zHeel + (zToe - zHeel) * t;
    // Slight anatomical medial arch & natural hallux bias toward inner side
    const xOff = -sideSign * maxHalfW * 0.10 * Math.sin(t * Math.PI);
    // Width profile: rounded heel -> slender midfoot waist -> wider ball of foot -> graceful almond toe
    let halfW: number;
    if (t < 0.08) {
      halfW = maxHalfW * 0.68 * Math.max(0.06, Math.sin((t / 0.08) * Math.PI * 0.5));
    } else if (t < 0.42) {
      const u = (t - 0.08) / 0.34;
      halfW = maxHalfW * (0.68 - 0.06 * Math.sin(u * Math.PI) + 0.10 * u);
    } else if (t < 0.78) {
      const u = (t - 0.42) / 0.36;
      halfW = maxHalfW * (0.78 + 0.22 * Math.sin(u * Math.PI * 0.72));
    } else {
      const u = (t - 0.78) / 0.22;
      halfW = maxHalfW * 0.94 * Math.max(0.05, Math.cos(u * Math.PI * 0.5));
    }
    // Sole rests cleanly flat on y = 0.000m with subtle 3mm arch lift & 4mm toe spring
    const archLift = Math.exp(-Math.pow((t - 0.36) / 0.14, 2)) * 0.003;
    const toeSpring = t > 0.84 ? Math.pow((t - 0.84) / 0.16, 2) * 0.005 : 0;
    const heelBevel = t < 0.06 ? Math.pow((0.06 - t) / 0.06, 2) * 0.007 : 0;
    const yBot = archLift + toeSpring + heelBevel;

    // Dorsal instep curve sweeping smoothly down from ankle front into rounded toe tip
    let yTop: number;
    if (t < 0.16) {
      const u = t / 0.16;
      yTop = 0.022 + (ankleCenter.y * 0.76 - 0.022) * smoothstep(u);
    } else if (t < 0.62) {
      const u = (t - 0.16) / 0.46;
      yTop = ankleCenter.y * 0.76 * (1 - 0.56 * smoothstep(u));
    } else if (t < 0.92) {
      const u = (t - 0.62) / 0.30;
      yTop = ankleCenter.y * 0.335 * (1 - 0.46 * u);
    } else {
      const u = (t - 0.92) / 0.08;
      yTop = yBot + (ankleCenter.y * 0.18 - yBot) * Math.max(0.08, Math.cos(u * Math.PI * 0.5));
    }
    return { z, xOff, halfW, yBot, yTop: Math.max(yBot + 0.003, yTop) };
  };

  appendOrganicWoodLoft(
    pos,
    uvs,
    idx,
    footRings,
    footRadial,
    (si, th) => {
      const t = si / (footRings - 1);
      const sl = evalFootSlice(t);
      const ct = Math.cos(th);
      const st = Math.sin(th);
      // Superellipse with slightly flatter sole (st < 0) and smoothly domed instep (st >= 0)
      const pExp = st < 0 ? 3.2 : 2.15;
      const sx = Math.sign(ct) * Math.pow(Math.abs(ct), 2 / pExp);
      const sy = Math.sign(st) * Math.pow(Math.abs(st), 2 / pExp);
      const yMid = (sl.yBot + sl.yTop) * 0.5;
      const yHalf = (sl.yTop - sl.yBot) * 0.5;
      return toWorld(sl.xOff + sx * sl.halfW, yMid + sy * yHalf, sl.z);
    },
    (si) => {
      const sl = evalFootSlice(si / (footRings - 1));
      return toWorld(sl.xOff, (sl.yBot + sl.yTop) * 0.5, sl.z);
    },
  );
}

/**
 * Builds seamless, single-manifold Y-bifurcated haute-couture linen dress-form meshes:
 * - `Couture Legs` (`half`): SHANMU-inspired haute-couture bifurcated half-leg form extending
 *   seamlessly from the exact classic torso above the hip into full, balanced mid-upper thighs
 *   with a tight inverted-V crotch clearance, flush linen bottom caps, offset left-thigh stand
 *   socket coordinate, and razor-thin crimson tailoring tapes (neck, double waist, high-hip,
 *   full hip, CF/CB, princess-to-thigh centerlines, side outseams, and diagonal pelvic V-lines).
 * - `Full-Leg` (`full`): kept populated for backwards API compatibility.
 */
function buildSeamlessBifurcatedBodyVisuals(params: {
  controlSlices: ControlSlice[];
  hipRx: number;
  hipRzFront: number;
  hipRzBack: number;
  hipZOffset: number;
  yNeckTop: number;
  yNeckBase: number;
  yShoulder: number;
  yBust: number;
  yWaist: number;
  yHighHip: number;
  yHip: number;
  yCrotch: number;
  yHalfLegCut: number;
  yKnee: number;
  yCalfPeak: number;
  yAnkle: number;
  hipScale: number;
  heightScale: number;
  rThighTop: number;
  rKnee: number;
  rCalfPeak: number;
  rAnkle: number;
  isMale: boolean;
}): MannequinLegVisualBundle {
  const {
    controlSlices,
    hipRx,
    hipZOffset,
    yNeckTop,
    yNeckBase,
    yShoulder,
    yBust,
    yWaist,
    yHighHip,
    yHip,
    yCrotch,
    yHalfLegCut,
    yKnee,
    yCalfPeak,
    yAnkle,
    heightScale,
    rThighTop,
    rKnee,
    rCalfPeak,
    rAnkle,
    isMale,
  } = params;

  const totalLegDrop = Math.max(0.25, yCrotch - yAnkle);
  const halfFrac = (yCrotch - yHalfLegCut) / totalLegDrop;
  const kneeFrac = (yCrotch - yKnee) / totalLegDrop;
  const calfFrac = (yCrotch - yCalfPeak) / totalLegDrop;

  // Build silky C1-continuous monotone-cubic (PCHIP) slice evaluator exclusively for the Couture Half-Leg
  // sculpture — eliminating horizontal smoothstep stair-step bands at waist/high-hip/hip and softly rounding
  // the sleeveless shoulder corners while keeping `controlSlices` & classic `No Legs` 100% untouched!
  const coutureSlices: ControlSlice[] = controlSlices
    .filter((s) => s.y >= yHip - 1e-4)
    .map((s) => {
      const isShoulderBand = Math.abs(s.y - yShoulder) < 0.012;
      const isHipBand = Math.abs(s.y - yHip) < 0.012;
      return {
        ...s,
        // Gently round shoulder tips & soften lower glute protrusion slightly so thigh flow is seamless
        rx: isShoulderBand ? s.rx * 0.955 : s.rx,
        rzBack: isHipBand ? s.rzBack * 0.94 : s.rzBack,
        rzFront: isHipBand ? s.rzFront * 0.97 : s.rzFront,
        superExp: isShoulderBand ? Math.min(s.superExp, 2.28) : s.superExp,
      };
    });

  const evalPchip = (xs: number[], ys: number[], x: number): number => {
    const n = xs.length;
    if (n === 0) return 0;
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    for (let k = 0; k < n - 1; k += 1) {
      if (x >= xs[k] && x <= xs[k + 1]) {
        i = k;
        break;
      }
    }
    // Fritsch-Carlson monotone tangents (guaranteed C1 smooth with ZERO overshoot!)
    const sec = (k: number) => (ys[k + 1] - ys[k]) / Math.max(1e-6, xs[k + 1] - xs[k]);
    const slopeAt = (k: number): number => {
      if (k === 0) return sec(0);
      if (k === n - 1) return sec(n - 2);
      const d0 = sec(k - 1);
      const d1 = sec(k);
      if (d0 * d1 <= 0) return 0;
      const h0 = xs[k] - xs[k - 1];
      const h1 = xs[k + 1] - xs[k];
      const w0 = 2 * h1 + h0;
      const w1 = h1 + 2 * h0;
      return (w0 + w1) / (w0 / d0 + w1 / d1);
    };
    const h = Math.max(1e-6, xs[i + 1] - xs[i]);
    const t = (x - xs[i]) / h;
    const m0 = slopeAt(i);
    const m1 = slopeAt(i + 1);
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * ys[i] +
      (t3 - 2 * t2 + t) * h * m0 +
      (-2 * t3 + 3 * t2) * ys[i + 1] +
      (t3 - t2) * h * m1
    );
  };
  const cYs = coutureSlices.map((s) => s.y);
  const cRx = coutureSlices.map((s) => s.rx);
  const cRzF = coutureSlices.map((s) => s.rzFront);
  const cRzB = coutureSlices.map((s) => s.rzBack);
  const cZOff = coutureSlices.map((s) => s.zOffset);
  const cBustM = coutureSlices.map((s) => s.bustMound);
  const cBustS = coutureSlices.map((s) => s.bustSpacing);
  const cSuper = coutureSlices.map((s) => s.superExp);

  const interpolateCoutureSlice = (y: number): ControlSlice => {
    const base = interpolateSlice(controlSlices, Math.max(yHip, y));
    return {
      y,
      // Strictly bounded by physics collider slice (`<= base`) so zero torso/hip vertices ever poke through fitted cloth!
      rx: Math.min(evalPchip(cYs, cRx, y), base.rx),
      rzFront: Math.min(evalPchip(cYs, cRzF, y), base.rzFront),
      rzBack: Math.min(evalPchip(cYs, cRzB, y), base.rzBack),
      zOffset: base.zOffset,
      bustMound: Math.max(0, Math.min(evalPchip(cYs, cBustM, y), base.bustMound)),
      bustSpacing: base.bustSpacing,
      superExp: Math.max(2.0, Math.min(evalPchip(cYs, cSuper, y), base.superExp)),
    };
  };

  // Interpolated physics capsule radius at any leg drop frac (thigh -> knee) so visual thighs stay <= 0.962 * colliderR
  const thighCapsuleRAt = (y: number): number => {
    const u = Math.max(0, Math.min(1, (yCrotch + 0.012 - y) / Math.max(1e-4, yCrotch + 0.012 - yKnee)));
    return rThighTop * (1 - u) + rKnee * u;
  };
  const rCapMid = thighCapsuleRAt((yCrotch + yHalfLegCut) * 0.5);
  const rCapCut = thighCapsuleRAt(yHalfLegCut);

  // SHANMU-calibrated full, sculptural thigh profile (aligned in Z with anatomical hip joint so side profile
  // flows smoothly straight down without any front overhang shelf, and tight ~3.3cm inner thigh gap!)
  const legStations: LegProfileStation[] = [
    {
      frac: 0.0,
      cxRatio: 0.510,
      czOff: 0.007,
      rLat: Math.min(hipRx * 0.458, rThighTop * 0.955),
      rFront: rThighTop * 0.960,
      rBack: rThighTop * 0.968,
    },
    {
      frac: halfFrac * 0.48,
      cxRatio: 0.509,
      czOff: 0.008,
      rLat: Math.min(hipRx * 0.436, rCapMid * 0.958),
      rFront: rCapMid * 0.960,
      rBack: rCapMid * 0.965,
    },
    {
      frac: halfFrac,
      cxRatio: 0.508,
      czOff: 0.009,
      rLat: Math.min(hipRx * 0.418, rCapCut * 0.962),
      rFront: rCapCut * 0.962,
      rBack: rCapCut * 0.968,
    },
    {
      frac: kneeFrac,
      cxRatio: 0.505,
      czOff: 0.012,
      rLat: rKnee * 0.92,
      rFront: rKnee * 0.94,
      rBack: rKnee * 0.91,
    },
    {
      frac: calfFrac,
      cxRatio: 0.508,
      czOff: 0.0,
      rLat: rCalfPeak * 0.91,
      rFront: rCalfPeak * 0.84,
      rBack: rCalfPeak * 0.95,
    },
    {
      frac: 0.84,
      cxRatio: 0.510,
      czOff: -0.003,
      rLat: (rCalfPeak * 0.36 + rAnkle * 0.64) * 0.89,
      rFront: (rCalfPeak * 0.36 + rAnkle * 0.64) * 0.90,
      rBack: (rCalfPeak * 0.36 + rAnkle * 0.64) * 0.94,
    },
    {
      frac: 1.0,
      cxRatio: 0.512,
      czOff: -0.003,
      rLat: rAnkle * 0.90,
      rFront: rAnkle * 0.95,
      rBack: rAnkle * 0.95,
    },
  ];

  const topLegSt = legStations[0];
  const thighZCenterTop = hipZOffset + topLegSt.czOff;
  // Begin blending pelvis depth gently halfway between High-Hip and Full-Hip so front abdomen & lower glutes
  // flow seamlessly into the thighs with ZERO horizontal shadow shelf!
  const yPelvisBlendTop = yHip + (yHighHip - yHip) * 0.52;

  const samplePelvisSculptedRingPoint = (y: number, theta: number): Point3D => {
    if (y >= yPelvisBlendTop) {
      return sampleMannequinRingPoint(interpolateCoutureSlice(y), theta);
    }
    const basePt = sampleMannequinRingPoint(interpolateCoutureSlice(Math.max(yHip, y)), theta);
    const hipSl = interpolateCoutureSlice(yHip);
    const t = Math.max(0, Math.min(1, (yPelvisBlendTop - y) / Math.max(1e-4, yPelvisBlendTop - yCrotch)));
    const sT = smoothstep(t);
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    const absSin = Math.abs(sinT);
    const p = hipSl.superExp || 2.15;
    const invP = 2 / p;

    // Outer hip flows straight and full into the upper outer thigh (0.974 * hipRx)
    const targetRx = hipSl.rx * 0.974;
    const targetX = targetRx * Math.sign(sinT) * Math.pow(absSin, invP);
    const x = basePt.x + (targetX - basePt.x) * sT;

    // Smoothly convex front pubic curve turning organically under the perineum at the crotch apex (x=0, y=yCrotch)
    // so the crotch arch joins the rounded inner thighs cleanly with ZERO protruding corner triangles!
    const centerFactor = Math.exp(-Math.pow(absSin / 0.32, 2));
    let targetZ: number;
    if (cosT >= 0) {
      // Full thigh front (1.00) over |x|>35mm; smoothly turns under at midline (0.54 -> ~43mm, matching cf_crotch)
      const zFrontMax = topLegSt.rFront * (1 - 0.46 * centerFactor);
      targetZ = thighZCenterTop + zFrontMax * Math.pow(Math.max(0, cosT), invP);
    } else {
      // Full hamstring back (1.00) over |x|>35mm; smoothly turns under at CB gluteal fold (0.56 -> ~46mm)
      const zBackMax = topLegSt.rBack * (1 - 0.44 * centerFactor);
      targetZ = thighZCenterTop - zBackMax * Math.pow(Math.max(0, -cosT), invP);
    }
    // Gentle, soft rounded gluteal fullness peaking smoothly near yHip
    const gluteFullness =
      cosT < 0
        ? -Math.sin(t * Math.PI) * (isMale ? 0.004 : 0.006) * Math.exp(-Math.pow((absSin - 0.50) / 0.40, 2))
        : 0;
    // Curve midline Z smoothly using pow(sT, 1.35) so upper abdomen stays full & convex and turns under only in final 4cm
    const zBlend = centerFactor * Math.pow(sT, 1.45) + (1 - centerFactor) * sT;
    const z = basePt.z + (targetZ - basePt.z) * zBlend + gluteFullness;
    return { x, y, z };
  };

  // Exact surface-normal offset sampler for flush couture tailoring tapes (zero z-fighting, zero float!)
  const sampleBodyTapePoint = (y: number, theta: number, offset = 0.00075): Point3D => {
    const p = samplePelvisSculptedRingPoint(y, theta);
    const dTh = 0.015;
    const dY = 0.004;
    const pThPlus = samplePelvisSculptedRingPoint(y, theta + dTh);
    const pThMinus = samplePelvisSculptedRingPoint(y, theta - dTh);
    const yLo = Math.max(yCrotch, y - dY);
    const yHi = Math.min(yNeckTop, y + dY);
    const pYPlus = samplePelvisSculptedRingPoint(yHi, theta);
    const pYMinus = samplePelvisSculptedRingPoint(yLo, theta);
    // Tangent along increasing theta (CCW from +Z -> +X -> -Z) and tangent along +Y:
    // outward normal = tY x tTheta (verify at theta=0: tY=(0,1,0), tTheta=(1,0,0) -> (0,0,-1); so tTheta x tY = (0,0,+1)!)
    const tx = pThPlus.x - pThMinus.x;
    const ty = pThPlus.y - pThMinus.y;
    const tz = pThPlus.z - pThMinus.z;
    const ux = pYPlus.x - pYMinus.x;
    const uy = pYPlus.y - pYMinus.y;
    const uz = pYPlus.z - pYMinus.z;
    let nx = ty * uz - tz * uy;
    let ny = tz * ux - tx * uz;
    let nz = tx * uy - ty * ux;
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen > 1e-8) {
      nx /= nLen;
      ny /= nLen;
      nz /= nLen;
    } else {
      nx = Math.sin(theta);
      ny = 0;
      nz = Math.cos(theta);
    }
    return { x: p.x + nx * offset, y: p.y + ny * offset, z: p.z + nz * offset };
  };

  const buildUnifiedVariant = (
    variant: 'half' | 'full',
  ): {
    bodyLinen: MannequinMeshData;
    caps: MannequinMeshData;
    woodFeet: MannequinMeshData;
    tapes: Point3D[][];
    leftStandAttach: Point3D;
  } => {
    const pos: number[] = [];
    const uvs: number[] = [];
    const idx: number[] = [];
    const capPos: number[] = [];
    const capUvs: number[] = [];
    const capIdx: number[] = [];
    const footPos: number[] = [];
    const footUvs: number[] = [];
    const footIdx: number[] = [];
    const tapes: Point3D[][] = [];

    const radialSteps = 44;
    const stride = radialSteps + 1;
    const torsoVSteps = 54;
    const halfRadial = radialSteps / 2; // 22

    // 1. Unified upper torso + sculpted pelvis (yCrotch -> yNeckTop, bottom row vi = 0 IS the seamless leg rim!)
    for (let vi = 0; vi <= torsoVSteps; vi += 1) {
      const v = vi / torsoVSteps;
      const y = yCrotch + v * (yNeckTop - yCrotch);
      for (let ri = 0; ri <= radialSteps; ri += 1) {
        const u = ri / radialSteps;
        const theta = u * Math.PI * 2;
        const pt = samplePelvisSculptedRingPoint(y, theta);
        pos.push(pt.x, pt.y, pt.z);
        uvs.push(u, 0.45 + v * 0.55);
      }
    }
    for (let vi = 0; vi < torsoVSteps; vi += 1) {
      for (let ri = 0; ri < radialSteps; ri += 1) {
        const a = vi * stride + ri;
        const b = a + 1;
        const c = (vi + 1) * stride + ri;
        const d = c + 1;
        idx.push(a, b, d, a, d, c);
      }
    }
    // Top neck cap
    const neckCapCenter = pos.length / 3;
    pos.push(0, yNeckTop, -0.004);
    uvs.push(0.5, 1);
    const topRow = torsoVSteps * stride;
    for (let ri = 0; ri < radialSteps; ri += 1) {
      idx.push(neckCapCenter, topRow + ri, topRow + ri + 1);
    }

    // 2. Shared smooth anatomical crotch saddle arch (recessed +13mm above yCrotch so draped trousers NEVER get poked!)
    const archSteps = 10;
    const pCF = { x: pos[0], y: pos[1], z: pos[2] };
    const pCB = { x: pos[halfRadial * 3], y: pos[halfRadial * 3 + 1], z: pos[halfRadial * 3 + 2] };
    const archIdx: number[] = new Array(archSteps + 1);
    archIdx[0] = halfRadial; // CB
    archIdx[archSteps] = 0; // CF
    for (let k = 1; k < archSteps; k += 1) {
      const s = k / archSteps;
      const vIdx = pos.length / 3;
      const archY = yCrotch + 0.013 + 0.005 * Math.sin(Math.PI * s);
      const archZ = pCB.z + (pCF.z - pCB.z) * s;
      pos.push(0, archY, archZ);
      uvs.push(0.5, 0.44);
      archIdx[k] = vIdx;
    }

    // 3. Seamless left & right sculpted legs descending continuously from the exact shared hip+crotch rim!
    const yEnd = variant === 'half' ? yHalfLegCut : yAnkle;
    const legSteps = variant === 'half' ? 22 : 40;
    const legRingSteps = halfRadial + archSteps; // 22 outer hip segments + 10 shared crotch arch segments!
    let leftStandAttach: Point3D = { x: hipRx * 0.512, y: yEnd, z: hipZOffset };

    const legFrontCenterTapes: Record<'left' | 'right', Point3D[]> = { left: [], right: [] };
    const legBackCenterTapes: Record<'left' | 'right', Point3D[]> = { left: [], right: [] };
    const legOuterSideTapes: Record<'left' | 'right', Point3D[]> = { left: [], right: [] };

    for (const side of ['left', 'right'] as const) {
      const sign: 1 | -1 = side === 'left' ? 1 : -1;
      const topRimIndices: number[] = new Array(legRingSteps + 1);
      if (side === 'left') {
        for (let k = 0; k <= halfRadial; k += 1) topRimIndices[k] = k; // CF(0) -> Left(11) -> CB(22)
        for (let k = 1; k < archSteps; k += 1) topRimIndices[halfRadial + k] = archIdx[k]; // CB -> arch -> CF
        topRimIndices[legRingSteps] = 0;
      } else {
        for (let k = 0; k <= halfRadial; k += 1) topRimIndices[k] = halfRadial + k; // CB(22) -> Right(33) -> CF(44)
        for (let k = 1; k < archSteps; k += 1) topRimIndices[halfRadial + k] = archIdx[archSteps - k]; // CF -> arch -> CB
        topRimIndices[legRingSteps] = halfRadial;
      }

      const topPts: Point3D[] = topRimIndices.map((vi) => ({
        x: pos[vi * 3],
        y: pos[vi * 3 + 1],
        z: pos[vi * 3 + 2],
      }));
      const topStation = sampleLegProfile(legStations, 0);
      const cx0 = sign * hipRx * topStation.cxRatio;
      const cz0 = hipZOffset + topStation.czOff;
      // Exact twist-free polar angle for each rim vertex around the upper thigh axis!
      const rimPhis = topPts.map((pt) => Math.atan2((pt.x - cx0) * sign, pt.z - cz0));

      const ringRows: number[][] = [topRimIndices];
      const lateralTape: Point3D[] = [];
      const kneeRingPts: Point3D[] = [];
      let recordedKnee = false;

      // Exact evaluator for any point on this thigh at drop uLeg and polar angle phi
      const evalLegPoint = (
        uLeg: number,
        phi: number,
        p0: Point3D,
        extraOut = 0,
      ): Point3D => {
        const yNominal = yCrotch + uLeg * (yEnd - yCrotch);
        const fracNominal = Math.max(0, Math.min(1, (yCrotch - yNominal) / totalLegDrop));
        const st = sampleLegProfile(legStations, fracNominal);
        const cx = sign * hipRx * st.cxRatio;
        const cz = hipZOffset + st.czOff;
        // Soft tailored linen lip bevel right at the bottom cut plane
        const lipTuck = uLeg > 0.92 ? 1 - 0.025 * smoothstep((uLeg - 0.92) / 0.08) : 1;

        const sinP = Math.sin(phi);
        const cosP = Math.cos(phi);
        // Inner-crotch side (sinP < 0) rounds rapidly into the circular thigh cross-section (over 2.4cm)
        // so ZERO square pelvis flaps hang down into the crotch gap; outer hip blends smoothly over 6.4cm!
        const innerFactor = Math.max(0, Math.min(1, (-sinP + 0.15) / 1.15));
        const morphDist = 0.064 * (1 - innerFactor) + 0.020 * innerFactor;
        const morph = smoothstep((yCrotch - yNominal) / morphDist);

        const rz = cosP >= 0 ? st.rFront : st.rBack;
        const shinFlat =
          fracNominal > kneeFrac + 0.03 && cosP > 0.35
            ? 1 - 0.06 * Math.pow(cosP, 2) * Math.sin(Math.min(1, (fracNominal - kneeFrac) / (1 - kneeFrac)) * Math.PI)
            : 1;
        const tx = cx + sign * sinP * (st.rLat * lipTuck + extraOut);
        const tz = cz + cosP * (rz * shinFlat * lipTuck + extraOut);

        let wx = p0.x + (tx - p0.x) * morph;
        let wz = p0.z + (tz - p0.z) * morph;
        const wy = p0.y * (1 - uLeg) + yEnd * uLeg;

        // Hard mathematical containment invariant for visual legs (extraOut === 0):
        // Guarantee every leg vertex below yCrotch stays strictly inside the anatomical thigh capsule
        // (`<= 0.975 * rCap`), making visual mannequin poke-through in draped trousers mathematically impossible!
        if (extraOut === 0 && wy < yCrotch - 0.0005 && wy >= yKnee) {
          const uCap = Math.max(
            0,
            Math.min(1, (yCrotch + 0.012 - wy) / Math.max(1e-4, yCrotch + 0.012 - yKnee)),
          );
          const capCx = sign * (hipRx * 0.518 + (hipRx * 0.505 - hipRx * 0.518) * uCap);
          const capCz = hipZOffset + 0.007 + 0.005 * uCap;
          const capR = (rThighTop * (1 - uCap) + rKnee * uCap) * 0.972;
          const dxC = wx - capCx;
          const dzC = wz - capCz;
          const dRad = Math.hypot(dxC, dzC);
          if (dRad > capR && dRad > 1e-6) {
            const scale = capR / dRad;
            wx = capCx + dxC * scale;
            wz = capCz + dzC * scale;
          }
        }
        return { x: wx, y: wy, z: wz };
      };

      // Anchor points on the pelvis rim at front-thigh center (theta = sign * 0.55), side (sign * PI/2), back-thigh center (sign * (PI - 0.55))
      const pFrontAnchor = samplePelvisSculptedRingPoint(yCrotch, sign * 0.54);
      const pBackAnchor = samplePelvisSculptedRingPoint(yCrotch, sign * (Math.PI - 0.54));
      const pSideAnchor = samplePelvisSculptedRingPoint(yCrotch, sign * (Math.PI * 0.5));

      for (let r = 1; r <= legSteps; r += 1) {
        const uLeg = r / legSteps;
        const row: number[] = new Array(legRingSteps + 1);
        const yNominal = yCrotch + uLeg * (yEnd - yCrotch);
        const fracNominal = Math.max(0, Math.min(1, (yCrotch - yNominal) / totalLegDrop));
        const st = sampleLegProfile(legStations, fracNominal);
        const cx = sign * hipRx * st.cxRatio;
        const cz = hipZOffset + st.czOff;
        const lipTuck = uLeg > 0.92 ? 1 - 0.025 * smoothstep((uLeg - 0.92) / 0.08) : 1;

        for (let k = 0; k < legRingSteps; k += 1) {
          const pt = evalLegPoint(uLeg, rimPhis[k], topPts[k], 0);
          const vIdx = pos.length / 3;
          pos.push(pt.x, pt.y, pt.z);
          uvs.push(k / legRingSteps, 0.44 * (1 - uLeg));
          row[k] = vIdx;
        }
        row[legRingSteps] = row[0];
        ringRows.push(row);

        // Flush couture thigh continuation tapes (stop cleanly just above the bottom bevel at uLeg <= 0.96)
        if (variant === 'half' && uLeg <= 0.97) {
          legFrontCenterTapes[side].push(evalLegPoint(uLeg, 0, pFrontAnchor, 0.0008));
          legBackCenterTapes[side].push(evalLegPoint(uLeg, Math.PI, pBackAnchor, 0.0008));
          legOuterSideTapes[side].push(evalLegPoint(uLeg, Math.PI * 0.5, pSideAnchor, 0.0008));
        }

        if (variant === 'full' && r >= 2) {
          lateralTape.push({
            x: cx + sign * (st.rLat * lipTuck + 0.0012),
            y: yNominal,
            z: cz,
          });
        }
        if (variant === 'full' && !recordedKnee && yNominal <= yKnee) {
          recordedKnee = true;
          for (let ri = 0; ri <= 32; ri += 1) {
            const th = (ri / 32) * Math.PI * 2;
            const sinT = Math.sin(th);
            const cosT = Math.cos(th);
            const rzK = cosT >= 0 ? st.rFront : st.rBack;
            kneeRingPts.push({
              x: cx + sinT * (st.rLat + 0.0012),
              y: yKnee,
              z: cz + cosT * (rzK + 0.0012),
            });
          }
        }
      }

      // Stitch quad strips descending from hip/crotch rim to cut/ankle plane (100% outward winding!)
      for (let r = 0; r < legSteps; r += 1) {
        const topR = ringRows[r];
        const botR = ringRows[r + 1];
        for (let k = 0; k < legRingSteps; k += 1) {
          const tA = topR[k];
          const tB = topR[k + 1];
          const bA = botR[k];
          const bB = botR[k + 1];
          idx.push(bA, bB, tB, bA, tB, tA);
        }
      }

      if (variant === 'full') {
        tapes.push(lateralTape);
        if (kneeRingPts.length > 2) tapes.push(kneeRingPts);
      }

      // End-cap: flush tailored linen recess cap for Couture Half-Leg; walnut ferrule + wooden foot for Full-Leg
      const endFrac = variant === 'half' ? halfFrac : 1.0;
      const endSt = sampleLegProfile(legStations, endFrac);
      const endCenter: Point3D = {
        x: sign * hipRx * endSt.cxRatio,
        y: yEnd,
        z: hipZOffset + endSt.czOff,
      };
      if (side === 'left') {
        leftStandAttach = { ...endCenter };
      }
      appendTurnedCircularCap(
        capPos,
        capUvs,
        capIdx,
        endCenter,
        endSt.rLat * 0.975,
        endSt.rFront * 0.975,
        endSt.rBack * 0.975,
        32,
        variant === 'full',
      );
      if (variant === 'full') {
        appendSculptedWoodFoot(
          footPos,
          footUvs,
          footIdx,
          endCenter,
          endSt.rLat,
          (endSt.rFront + endSt.rBack) * 0.5,
          sign,
          heightScale,
          isMale,
        );
      }
    }

    // 4. Signature SHANMU 84 Couture Tailoring Tapes for Half-Leg form (flush at +0.00075 m along true surface normal)
    if (variant === 'half') {
      const addHorizontalRing = (yLevel: number, steps = 64) => {
        const pts: Point3D[] = [];
        for (let i = 0; i <= steps; i += 1) {
          const th = (i / steps) * Math.PI * 2;
          pts.push(sampleBodyTapePoint(yLevel, th, 0.0008));
        }
        tapes.push(pts);
      };

      // Neck base ring + iconic parallel DOUBLE waist band (9mm apart) + High-Hip ring (clean SHANMU layout!)
      addHorizontalRing(yNeckBase, 56);
      addHorizontalRing(yWaist + 0.0045, 64);
      addHorizontalRing(yWaist - 0.0045, 64);
      addHorizontalRing(yHighHip, 64);

      // Center Front (CF) & Center Back (CB) plumb lines from neck base down to crotch apex
      for (const thPlumb of [0, Math.PI]) {
        const plumb: Point3D[] = [];
        const steps = 46;
        for (let i = 0; i <= steps; i += 1) {
          const y = yNeckBase + (yCrotch - yNeckBase) * (i / steps);
          plumb.push(sampleBodyTapePoint(y, thPlumb, 0.00085));
        }
        tapes.push(plumb);
      }

      // Left & Right Princess Lines (Front & Back) + Side Outseams flowing continuously down onto thighs
      for (const side of ['left', 'right'] as const) {
        const sign: 1 | -1 = side === 'left' ? 1 : -1;

        // Front princess seam: mid-shoulder -> curves cleanly over chest -> narrows at waist -> widens over hip -> straight down front thigh center!
        const frontPrincess: Point3D[] = [];
        const pSteps = 44;
        for (let i = 0; i <= pSteps; i += 1) {
          const t = i / pSteps;
          const y = yShoulder + (yCrotch - yShoulder) * t;
          let thMag: number;
          if (y >= yWaist) {
            const u = (y - yWaist) / Math.max(1e-4, yShoulder - yWaist);
            // Slightly broader over bust (0.50), graceful taper into waist (0.45), meeting mid-shoulder (0.46)
            thMag = 0.45 + 0.05 * Math.sin(u * Math.PI) + 0.01 * u;
          } else {
            const u = (yWaist - y) / Math.max(1e-4, yWaist - yCrotch);
            thMag = 0.45 + 0.09 * smoothstep(u);
          }
          frontPrincess.push(sampleBodyTapePoint(y, sign * thMag, 0.00085));
        }
        frontPrincess.push(...legFrontCenterTapes[side]);
        tapes.push(frontPrincess);

        // Back princess seam: back mid-shoulder -> waist -> gluteal apex -> straight down back thigh center!
        const backPrincess: Point3D[] = [];
        for (let i = 0; i <= pSteps; i += 1) {
          const t = i / pSteps;
          const y = yShoulder + (yCrotch - yShoulder) * t;
          let thMag: number;
          if (y >= yWaist) {
            const u = (y - yWaist) / Math.max(1e-4, yShoulder - yWaist);
            thMag = 0.44 + 0.04 * u;
          } else {
            const u = (yWaist - y) / Math.max(1e-4, yWaist - yCrotch);
            thMag = 0.44 + 0.10 * smoothstep(u);
          }
          backPrincess.push(sampleBodyTapePoint(y, sign * (Math.PI - thMag), 0.00085));
        }
        backPrincess.push(...legBackCenterTapes[side]);
        tapes.push(backPrincess);

        // Side outseam: underarm -> side waist -> outer hip -> seamlessly down outer thigh flank!
        const sideSeam: Point3D[] = [];
        const yUnderarm = yBust - 0.012;
        const sSteps = 32;
        for (let i = 0; i <= sSteps; i += 1) {
          const y = yUnderarm + (yCrotch - yUnderarm) * (i / sSteps);
          sideSeam.push(sampleBodyTapePoint(y, sign * Math.PI * 0.5, 0.00085));
        }
        sideSeam.push(...legOuterSideTapes[side]);
        tapes.push(sideSeam);

        // Iconic SHANMU diagonal inguinal V-line: outer hip side-seam -> sweeping cleanly down to front crotch apex!
        const inguinalV: Point3D[] = [];
        const vSteps = 26;
        const yStartV = yHip + 0.012;
        const yEndV = yCrotch + 0.006;
        for (let i = 0; i <= vSteps; i += 1) {
          const u = i / vSteps;
          const th = sign * (Math.PI * 0.5) * (1 - u);
          const y = yStartV + (yEndV - yStartV) * Math.pow(u, 0.94);
          inguinalV.push(sampleBodyTapePoint(y, th, 0.0009));
        }
        tapes.push(inguinalV);
      }
    }

    return {
      bodyLinen: {
        positions: pos,
        normals: computeWeldedVertexNormals(pos, idx),
        indices: idx,
        uvs,
      },
      caps: {
        positions: capPos,
        normals: computeVertexNormals(capPos, capIdx),
        indices: capIdx,
        uvs: capUvs,
      },
      woodFeet: {
        positions: footPos,
        normals: computeVertexNormals(footPos, footIdx),
        indices: footIdx,
        uvs: footUvs,
      },
      tapes,
      leftStandAttach,
    };
  };

  const halfBuilt = buildUnifiedVariant('half');
  const fullBuilt = buildUnifiedVariant('full');

  return {
    halfBodyLinen: halfBuilt.bodyLinen,
    halfEndCaps: halfBuilt.caps,
    halfTapes: halfBuilt.tapes,
    halfStandAttach: halfBuilt.leftStandAttach,
    fullBodyLinen: fullBuilt.bodyLinen,
    fullAnkleFerrules: fullBuilt.caps,
    fullWoodFeet: fullBuilt.woodFeet,
    fullTapes: fullBuilt.tapes,
  };
}

/**
 * Computes area-weighted smooth vertex normals welded across coincident seam positions
 * (eliminating any visible vertical UV-seam crease along CF or crotch arch!).
 */
function computeWeldedVertexNormals(positions: number[], indices: number[]): number[] {
  const acc = new Map<string, [number, number, number]>();
  const keyOf = (vIdx: number): string => {
    const i = vIdx * 3;
    return `${Math.round(positions[i] * 2000)},${Math.round(positions[i + 1] * 2000)},${Math.round(positions[i + 2] * 2000)}`;
  };
  for (let i = 0; i < indices.length; i += 3) {
    const v0 = indices[i];
    const v1 = indices[i + 1];
    const v2 = indices[i + 2];
    const i0 = v0 * 3;
    const i1 = v1 * 3;
    const i2 = v2 * 3;
    const ax = positions[i1] - positions[i0];
    const ay = positions[i1 + 1] - positions[i0 + 1];
    const az = positions[i1 + 2] - positions[i0 + 2];
    const bx = positions[i2] - positions[i0];
    const by = positions[i2 + 1] - positions[i0 + 1];
    const bz = positions[i2 + 2] - positions[i0 + 2];
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    for (const v of [v0, v1, v2]) {
      const k = keyOf(v);
      const cur = acc.get(k);
      if (cur) {
        cur[0] += nx;
        cur[1] += ny;
        cur[2] += nz;
      } else {
        acc.set(k, [nx, ny, nz]);
      }
    }
  }
  const out: number[] = new Array(positions.length);
  const vCount = positions.length / 3;
  for (let v = 0; v < vCount; v += 1) {
    const n = acc.get(keyOf(v)) ?? [0, 1, 0];
    const len = Math.hypot(n[0], n[1], n[2]) || 1;
    out[v * 3] = n[0] / len;
    out[v * 3 + 1] = n[1] / len;
    out[v * 3 + 2] = n[2] / len;
  }
  return out;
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
