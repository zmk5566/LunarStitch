export type BuiltinOrnamentId =
  | 'lunarstitch_badge'
  | 'sculpted_rosette'
  | 'atelier_bow'
  | 'seal_charm';

export type OrnamentFinish =
  | 'antique_brass'
  | 'silver_nickel'
  | 'matte_black'
  | 'enamel'
  | 'porcelain'
  | 'fabric_matte';

export type OrnamentMountKind = 'pin' | 'sew' | 'rivet';

export interface RosetteParams {
  petals?: number;
  layers?: number;
  bloom?: number;
}

export interface OrnamentGeometryData {
  /** Non-indexed triangle vertices (length = triangleCount * 9), centered in X/Y with back face at z = 0, normalized so max(spanX, spanY) = 1.0. */
  positions: Float32Array;
  /** Per-vertex normals matching `positions` (length = triangleCount * 9). */
  normals: Float32Array;
  triangleCount: number;
  /** Normalized bounding dimensions where max(width, height) === 1.0. */
  normalizedBounds: {
    width: number;
    height: number;
    depth: number;
  };
}

export interface EmbellishmentPlacement {
  id: string;
  name: string;
  kind: 'builtin' | 'stl';
  presetId?: BuiltinOrnamentId;
  /** Key in `EmbellishmentState.customAssets` when `kind === 'stl'`. */
  assetId?: string;
  presetParams?: RosetteParams;
  /** Target pattern panel name (e.g. 'front_bodice', 'flap', 'front_left'). */
  panel: string;
  /** Panel-local 2D coordinates in millimeters (matching `PanelMesh3D.panelCoordsMm`). */
  localXMm: number;
  localYMm: number;
  /** Maximum face diameter in millimeters (e.g. 36mm badge, 46mm rosette). */
  sizeMm: number;
  /** In-plane clockwise/CCW rotation around surface normal in degrees. */
  rotationDeg: number;
  /** Extra outward clearance off the cloth/leather surface in millimeters. */
  liftMm: number;
  finish: OrnamentFinish;
  colorHex: string;
  /** Physical ornament weight in grams (coupled into AVBD vertex masses!). */
  massGrams: number;
  /** Fabrication mounting style emitted on the 2D `EMBELLISH` registration layer. */
  mountKind: OrnamentMountKind;
  /** Optional flag to mount on the opposite (interior/lining) face of the panel. */
  flipSide?: boolean;
}

export interface CustomStlAsset {
  id: string;
  name: string;
  fileName: string;
  base64Stl: string;
  triangleCount: number;
  /** Normalized aspect dimensions `[width, height, depth]` where `max(width, height) === 1`. */
  normalizedAspect: [number, number, number];
}

export interface EmbellishmentState {
  schemaVersion: 'lunarstitch.embellishments/1';
  placements: EmbellishmentPlacement[];
  customAssets: Record<string, CustomStlAsset>;
}

export interface BuiltinOrnamentCatalogEntry {
  id: BuiltinOrnamentId;
  name: string;
  shortLabel: string;
  description: string;
  defaultSizeMm: number;
  defaultMassGrams: number;
  defaultFinish: OrnamentFinish;
  defaultColorHex: string;
  defaultMountKind: OrnamentMountKind;
  supportsRosetteParams?: boolean;
}

export interface PhysicsPointMassSpec {
  id: string;
  panelName: string;
  localXMm: number;
  localYMm: number;
  massKg: number;
}

export interface BarycentricAttachment {
  panelName: string;
  triangleIndex: number;
  vertexIndices: [number, number, number];
  weights: [number, number, number];
  distMm: number;
}

export interface SurfaceFrame3D {
  origin: [number, number, number];
  tangentU: [number, number, number];
  bitangentV: [number, number, number];
  normal: [number, number, number];
}

export function createEmptyEmbellishmentState(): EmbellishmentState {
  return {
    schemaVersion: 'lunarstitch.embellishments/1',
    placements: [],
    customAssets: {},
  };
}

export function cloneEmbellishmentState(state: EmbellishmentState): EmbellishmentState {
  return {
    schemaVersion: 'lunarstitch.embellishments/1',
    placements: state.placements.map((p) => ({
      ...p,
      ...(p.presetParams ? { presetParams: { ...p.presetParams } } : {}),
    })),
    customAssets: Object.fromEntries(
      Object.entries(state.customAssets).map(([k, v]) => [
        k,
        {
          ...v,
          normalizedAspect: [v.normalizedAspect[0], v.normalizedAspect[1], v.normalizedAspect[2]],
        },
      ]),
    ),
  };
}

export function embellishmentStatesEqual(a: EmbellishmentState, b: EmbellishmentState): boolean {
  if (a.placements.length !== b.placements.length) return false;
  const assetKeysA = Object.keys(a.customAssets);
  const assetKeysB = Object.keys(b.customAssets);
  if (assetKeysA.length !== assetKeysB.length) return false;
  for (const k of assetKeysA) {
    const ca = a.customAssets[k];
    const cb = b.customAssets[k];
    if (!cb || ca.name !== cb.name || ca.fileName !== cb.fileName || ca.base64Stl !== cb.base64Stl) {
      return false;
    }
  }
  for (let i = 0; i < a.placements.length; i += 1) {
    const pa = a.placements[i];
    const pb = b.placements[i];
    if (
      pa.id !== pb.id ||
      pa.name !== pb.name ||
      pa.kind !== pb.kind ||
      pa.presetId !== pb.presetId ||
      pa.assetId !== pb.assetId ||
      pa.panel !== pb.panel ||
      pa.localXMm !== pb.localXMm ||
      pa.localYMm !== pb.localYMm ||
      pa.sizeMm !== pb.sizeMm ||
      pa.rotationDeg !== pb.rotationDeg ||
      pa.liftMm !== pb.liftMm ||
      pa.finish !== pb.finish ||
      pa.colorHex !== pb.colorHex ||
      pa.massGrams !== pb.massGrams ||
      pa.mountKind !== pb.mountKind ||
      Boolean(pa.flipSide) !== Boolean(pb.flipSide) ||
      (pa.presetParams?.petals ?? 0) !== (pb.presetParams?.petals ?? 0) ||
      (pa.presetParams?.layers ?? 0) !== (pb.presetParams?.layers ?? 0) ||
      (pa.presetParams?.bloom ?? 0) !== (pb.presetParams?.bloom ?? 0)
    ) {
      return false;
    }
  }
  return true;
}
