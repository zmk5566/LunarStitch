import type { MaterialProfileDefinition, SurfaceDescriptor } from '@lunarstitch/core';

function proceduralFabricSurface(
  ref: string,
  label: string,
  tileMm: number,
  normalStrength: number,
  weaveKind: 'plain' | 'linen' | 'twill' | 'knit' | 'satin',
): SurfaceDescriptor {
  return {
    schemaVersion: 1,
    ref,
    surfaceVersion: '1.0.0',
    mode: 'pbr-texture-set',
    label,
    physicalTileMm: { width: tileMm, height: tileMm },
    textureScaleMm: tileMm,
    normalStrength,
    albedoReferenceFactor: [1, 1, 1],
    assetContentId: `procedural:${ref}`,
    assetContentHash: `procedural-${weaveKind}-v1`,
    assetContentHashAlgorithm: 'procedural-seed',
    source: null,
    maps: {
      procedural: { kind: weaveKind },
    },
  };
}

export const APPAREL_SURFACES: SurfaceDescriptor[] = [
  proceduralFabricSurface('procedural.cotton-poplin@1', 'Cotton Poplin Weave · Procedural', 14, 0.45, 'plain'),
  proceduralFabricSurface('procedural.linen-weave@1', 'Slub Linen Weave · Procedural', 24, 0.72, 'linen'),
  proceduralFabricSurface('procedural.denim-twill@1', '3×1 Denim Twill · Procedural', 18, 0.85, 'twill'),
  proceduralFabricSurface('procedural.jersey-knit@1', 'Jersey Rib Knit · Procedural', 16, 0.65, 'knit'),
  proceduralFabricSurface('procedural.silk-crepe@1', 'Silk Crepe Sheen · Procedural', 12, 0.3, 'satin'),
];

const SURFACE_BY_REF = Object.fromEntries(APPAREL_SURFACES.map((s) => [s.ref, s]));

export const APPAREL_FABRIC_PROFILES: Array<{
  profile: MaterialProfileDefinition;
  aliases: string[];
}> = [
  {
    aliases: ['cotton', 'cotton_poplin', 'fabric.cotton'],
    profile: {
      schemaVersion: 1,
      profileRef: 'fabric.cotton-poplin@1',
      profileVersion: '1.0.0',
      family: 'apparel',
      feel: 'crisp',
      label: 'Cotton Poplin (130 gsm) · uncalibrated',
      calibrated: false,
      evidenceStatus: 'uncalibrated',
      evidence: {
        basis: 'heuristic-preview-seed',
        note: 'Uncalibrated shirting woven fabric preset pending KES/FAST mechanical testing.',
      },
      appearance: {
        shadingModel: 'gltf-metallic-roughness',
        baseColorFactor: [0.85, 0.83, 0.78, 1],
        metallicFactor: 0,
        roughnessFactor: 0.9,
        surface: SURFACE_BY_REF['procedural.cotton-poplin@1'],
      },
      mechanics: {
        representation: 'lunar-preview-v2',
        thicknessM: 0.00028,
        arealDensityKgM2: 0.13,
        workingStrainX: 0.02,
        workingStrainY: 0.025,
        frictionCoefficient: 0.42,
        damping: 0.96,
        complianceScale: { stretch: 1.4, shear: 3.2, bend: 120 },
      },
      fabrication: { grainAngleRad: 0, allowedQuarterTurn: false },
    },
  },
  {
    aliases: ['linen', 'fabric.linen'],
    profile: {
      schemaVersion: 1,
      profileRef: 'fabric.linen-medium@1',
      profileVersion: '1.0.0',
      family: 'apparel',
      feel: 'medium',
      label: 'Medium Linen (195 gsm) · uncalibrated',
      calibrated: false,
      evidenceStatus: 'uncalibrated',
      evidence: {
        basis: 'heuristic-preview-seed',
        note: 'Uncalibrated plain-weave linen preset for draping and pattern preview.',
      },
      appearance: {
        shadingModel: 'gltf-metallic-roughness',
        baseColorFactor: [0.76, 0.71, 0.62, 1],
        metallicFactor: 0,
        roughnessFactor: 0.93,
        surface: SURFACE_BY_REF['procedural.linen-weave@1'],
      },
      mechanics: {
        representation: 'lunar-preview-v2',
        thicknessM: 0.00045,
        arealDensityKgM2: 0.195,
        workingStrainX: 0.018,
        workingStrainY: 0.022,
        frictionCoefficient: 0.48,
        damping: 0.965,
        complianceScale: { stretch: 1.2, shear: 2.8, bend: 85 },
      },
      fabrication: { grainAngleRad: 0, allowedQuarterTurn: false },
    },
  },
  {
    aliases: ['denim', 'fabric.denim'],
    profile: {
      schemaVersion: 1,
      profileRef: 'fabric.denim-12oz@1',
      profileVersion: '1.0.0',
      family: 'apparel',
      feel: 'firm',
      label: '12oz Twill Denim (405 gsm) · uncalibrated',
      calibrated: false,
      evidenceStatus: 'uncalibrated',
      evidence: {
        basis: 'heuristic-preview-seed',
        note: 'Uncalibrated structured twill denim preset.',
      },
      appearance: {
        shadingModel: 'gltf-metallic-roughness',
        baseColorFactor: [0.09, 0.15, 0.28, 1],
        metallicFactor: 0,
        roughnessFactor: 0.88,
        surface: SURFACE_BY_REF['procedural.denim-twill@1'],
      },
      mechanics: {
        representation: 'lunar-preview-v2',
        thicknessM: 0.00095,
        arealDensityKgM2: 0.405,
        workingStrainX: 0.015,
        workingStrainY: 0.02,
        frictionCoefficient: 0.56,
        damping: 0.975,
        complianceScale: { stretch: 0.9, shear: 1.8, bend: 24 },
      },
      fabrication: { grainAngleRad: 0, allowedQuarterTurn: false },
    },
  },
  {
    aliases: ['jersey', 'knit', 'fabric.jersey'],
    profile: {
      schemaVersion: 1,
      profileRef: 'fabric.jersey-knit@1',
      profileVersion: '1.0.0',
      family: 'apparel',
      feel: 'stretch',
      label: 'Cotton Jersey Knit (185 gsm) · uncalibrated',
      calibrated: false,
      evidenceStatus: 'uncalibrated',
      evidence: {
        basis: 'heuristic-preview-seed',
        note: 'Uncalibrated weft-knit jersey preset with higher cross-grain working strain.',
      },
      appearance: {
        shadingModel: 'gltf-metallic-roughness',
        baseColorFactor: [0.22, 0.25, 0.3, 1],
        metallicFactor: 0,
        roughnessFactor: 0.91,
        surface: SURFACE_BY_REF['procedural.jersey-knit@1'],
      },
      mechanics: {
        representation: 'lunar-preview-v2',
        thicknessM: 0.00055,
        arealDensityKgM2: 0.185,
        workingStrainX: 0.12,
        workingStrainY: 0.06,
        frictionCoefficient: 0.46,
        damping: 0.955,
        complianceScale: { stretch: 4.5, shear: 5.5, bend: 160 },
      },
      fabrication: { grainAngleRad: 0, allowedQuarterTurn: false },
    },
  },
  {
    aliases: ['silk', 'fabric.silk'],
    profile: {
      schemaVersion: 1,
      profileRef: 'fabric.silk-crepe@1',
      profileVersion: '1.0.0',
      family: 'apparel',
      feel: 'fluid',
      label: 'Silk Crepe de Chine (95 gsm) · uncalibrated',
      calibrated: false,
      evidenceStatus: 'uncalibrated',
      evidence: {
        basis: 'heuristic-preview-seed',
        note: 'Uncalibrated lightweight fluid woven fabric preset.',
      },
      appearance: {
        shadingModel: 'gltf-metallic-roughness',
        baseColorFactor: [0.82, 0.65, 0.63, 1],
        metallicFactor: 0.02,
        roughnessFactor: 0.55,
        surface: SURFACE_BY_REF['procedural.silk-crepe@1'],
      },
      mechanics: {
        representation: 'lunar-preview-v2',
        thicknessM: 0.00022,
        arealDensityKgM2: 0.095,
        workingStrainX: 0.025,
        workingStrainY: 0.03,
        frictionCoefficient: 0.28,
        damping: 0.95,
        complianceScale: { stretch: 1.8, shear: 4.5, bend: 240 },
      },
      fabrication: { grainAngleRad: 0, allowedQuarterTurn: false },
    },
  },
];
