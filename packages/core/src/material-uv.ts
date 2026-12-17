import type { LunarIr, SurfaceDescriptor } from './ir.ts';

export interface PanelAppearanceDescriptor {
  panel: string;
  part: string;
  layer: string;
  material: string;
  family: string;
  profileRef: string;
  snapshotHash: string;
  baseColorFactor: [number, number, number, number];
  metallicFactor: number;
  roughnessFactor: number;
  clearcoatFactor: number;
  clearcoatRoughnessFactor: number;
  grainAngleRad: number;
  thicknessMm: number;
  arealDensityKgM2: number | null;
  surface: SurfaceDescriptor | null;
}

/**
 * Builds deformation-invariant material UVs from authoritative panel-local
 * millimetre coordinates and the material's `grainAngleRad` & physical tile scale.
 *
 * Rotating `(localX, localY)` by `grainAngleRad` keeps texture orientation locked
 * to the physical grain direction (e.g., bias cut at 45deg) even as 3D meshes deform.
 */
export function buildPhysicalMaterialUvs(
  panelCoordsMm: readonly number[],
  options: {
    grainAngleRad?: number;
    textureScaleMm?: number | [number, number] | null;
    fallbackScaleMm?: number;
  } = {},
): Float32Array {
  const angle = options.grainAngleRad ?? 0;
  const rawScale = options.textureScaleMm ?? options.fallbackScaleMm ?? 200;
  const [scaleU, scaleV] = Array.isArray(rawScale) ? rawScale : [rawScale, rawScale];
  const safeU = scaleU > 0 ? scaleU : 200;
  const safeV = scaleV > 0 ? scaleV : 200;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  const count = Math.floor(panelCoordsMm.length / 2);
  const uv = new Float32Array(count * 2);
  for (let i = 0; i < count; i += 1) {
    const localX = panelCoordsMm[i * 2];
    const localY = panelCoordsMm[i * 2 + 1];
    const texX = localX * cos + localY * sin;
    const texY = -localX * sin + localY * cos;
    uv[i * 2] = texX / safeU;
    uv[i * 2 + 1] = texY / safeV;
  }
  return uv;
}

/**
 * Divides an authored linear `baseColorFactor` by a photographed texture's
 * measured `albedoReferenceFactor` so tinting does not double-darken the albedo.
 */
export function resolveMaterialTintGain(
  baseColorFactor: readonly [number, number, number, number],
  surface: SurfaceDescriptor | null,
): [number, number, number] {
  const ref = surface?.albedoReferenceFactor ?? [1, 1, 1];
  return [
    baseColorFactor[0] / Math.max(1e-4, ref[0]),
    baseColorFactor[1] / Math.max(1e-4, ref[1]),
    baseColorFactor[2] / Math.max(1e-4, ref[2]),
  ];
}

/**
 * Resolves a renderer-neutral PBR + provenance descriptor for one cut panel.
 */
export function resolvePanelAppearance(ir: LunarIr, panelName: string): PanelAppearanceDescriptor {
  const panel = ir.panels[panelName];
  if (!panel) throw new Error(`Unknown panel '${panelName}'`);
  const material = ir.materials[panel.material];
  if (!material) throw new Error(`Panel '${panelName}' references unknown material '${panel.material}'`);
  const appearance = material.appearance;
  const clearcoat = appearance.clearcoat;
  return {
    panel: panel.name,
    part: panel.part,
    layer: panel.layer,
    material: material.name,
    family: material.family,
    profileRef: material.profileRef,
    snapshotHash: material.snapshotHash,
    baseColorFactor: [...appearance.baseColorFactor] as [number, number, number, number],
    metallicFactor: appearance.metallicFactor,
    roughnessFactor: appearance.roughnessFactor,
    clearcoatFactor: clearcoat?.clearcoatFactor ?? 0,
    clearcoatRoughnessFactor: clearcoat?.clearcoatRoughnessFactor ?? 0.5,
    grainAngleRad: material.fabrication.grainAngleRad,
    thicknessMm: material.thickness,
    arealDensityKgM2: material.arealDensity,
    surface: appearance.surface ?? null,
  };
}
