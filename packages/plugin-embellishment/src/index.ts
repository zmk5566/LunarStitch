import { Context, Service } from '@deepseek-ai/cordis';
import type { ExportLayerContribution, ExportLayerElement, LunarIr, Point2D } from '@lunarstitch/core';
import { VirtualComputedMount } from '@lunarstitch/vfs';
import {
  BUILTIN_ORNAMENT_CATALOG,
  generateBuiltinOrnament,
  getBuiltinCatalogEntry,
} from './procedural-library.ts';
import {
  base64ToBytes,
  bytesToBase64,
  parseStlToNormalizedGeometry,
  serializeGeometryToBinaryStl,
} from './stl.ts';
import {
  cloneEmbellishmentState,
  createEmptyEmbellishmentState,
  type BuiltinOrnamentId,
  type CustomStlAsset,
  type EmbellishmentPlacement,
  type EmbellishmentState,
  type OrnamentFinish,
  type OrnamentGeometryData,
  type OrnamentMountKind,
  type PhysicsPointMassSpec,
  type RosetteParams,
} from './types.ts';

declare module '@deepseek-ai/cordis' {
  interface Context {
    embellishment: EmbellishmentService;
  }
}

export interface AddPlacementInput {
  id?: string;
  name?: string;
  kind?: 'builtin' | 'stl';
  presetId?: BuiltinOrnamentId;
  assetId?: string;
  presetParams?: RosetteParams;
  panel: string;
  localXMm: number;
  localYMm: number;
  sizeMm?: number;
  rotationDeg?: number;
  liftMm?: number;
  finish?: OrnamentFinish;
  colorHex?: string;
  massGrams?: number;
  mountKind?: OrnamentMountKind;
  flipSide?: boolean;
}

/**
 * First-class Cordis plugin (`ctx.embellishment`) providing:
 * 1. Built-in procedural 3D ornament library (LunarStitch Emblem Badge, Sculpted Rosette, Atelier Bow, Wax Seal)
 * 2. Binary & ASCII `.stl` upload/parsing with automatic XY centering & `z=0` flush back-face alignment
 * 3. Printable physical-millimeter Binary `.stl` export for every ornament (`/ornaments/stl/<id>.stl`)
 * 4. 2D fabrication registration markers (`EMBELLISH` layer in SVG/DXF/PDF)
 * 5. Physical point-mass coupling (`getPhysicsPointMasses()`) for AVBD thin-shell drape simulation
 * 6. Live VFS mount at `/ornaments` that unmounts cleanly on Cordis hot-unload
 */
let nextEmbellishmentInstanceId = 0;

export class EmbellishmentService extends Service {
  static inject = ['vfs', 'lunar'] as const;

  private readonly instanceId = ++nextEmbellishmentInstanceId;
  private state: EmbellishmentState = createEmptyEmbellishmentState();
  private stateVersion = 0;
  private nextSeq = 1;
  private readonly geometryCache = new Map<string, OrnamentGeometryData>();

  constructor(ctx: Context) {
    super(ctx, 'embellishment');

    // 1. Register 2D fabrication registration mark contributor (SVG, DXF, tiled PDF)
    ctx.lunar.registerExportLayer(
      {
        id: 'embellishment-registration-marks',
        domain: 'embellishment',
        contribute: (ir, panelNames, translationMm) =>
          this.buildExportLayers(ir, panelNames, translationMm),
      },
      ctx,
    );

    // 2. Mount reactive read-only VFS directory `/ornaments` (auto-unmounts on plugin dispose!)
    const mount = new VirtualComputedMount(() => this.buildVirtualFiles());
    ctx.vfs.mount('/ornaments', mount, ctx);
  }

  getStateSignature(): string {
    const placementsSig = this.state.placements
      .map(
        (p) =>
          `${p.id}:${p.panel}:${Number(p.localXMm.toFixed(2))}:${Number(p.localYMm.toFixed(2))}:${Number((p.massGrams ?? 0).toFixed(2))}`,
      )
      .join(',');
    return `emb${this.instanceId}:v${this.stateVersion}:${placementsSig}`;
  }

  getStateVersion(): number {
    return this.stateVersion;
  }

  getState(): EmbellishmentState {
    return cloneEmbellishmentState(this.state);
  }

  setState(next: EmbellishmentState): void {
    this.state = cloneEmbellishmentState(next);
    this.stateVersion += 1;
    // Ensure seq stays ahead of existing numeric suffixes
    for (const p of this.state.placements) {
      const m = /(\d+)$/.exec(p.id);
      if (m) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n >= this.nextSeq) this.nextSeq = n + 1;
      }
    }
  }

  listPlacements(): EmbellishmentPlacement[] {
    return this.state.placements.map((p) => ({
      ...p,
      ...(p.presetParams ? { presetParams: { ...p.presetParams } } : {}),
    }));
  }

  getPlacement(id: string): EmbellishmentPlacement | null {
    const found = this.state.placements.find((p) => p.id === id);
    if (!found) return null;
    return {
      ...found,
      ...(found.presetParams ? { presetParams: { ...found.presetParams } } : {}),
    };
  }

  listCustomAssets(): CustomStlAsset[] {
    return Object.values(this.state.customAssets).map((a) => ({
      ...a,
      normalizedAspect: [a.normalizedAspect[0], a.normalizedAspect[1], a.normalizedAspect[2]],
    }));
  }

  registerCustomStl(fileName: string, bytes: Uint8Array, displayName?: string): CustomStlAsset {
    const geo = parseStlToNormalizedGeometry(bytes, fileName);
    const slug =
      fileName
        .replace(/\.stl$/i, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'custom_ornament';
    let assetId = slug;
    let suffix = 2;
    while (this.state.customAssets[assetId]) {
      assetId = `${slug}_${suffix++}`;
    }

    const cleanName =
      displayName?.trim() ||
      fileName
        .replace(/\.stl$/i, '')
        .replace(/[_-]+/g, ' ')
        .trim() ||
      'Custom STL Ornament';

    const asset: CustomStlAsset = {
      id: assetId,
      name: cleanName,
      fileName: fileName.endsWith('.stl') ? fileName : `${assetId}.stl`,
      base64Stl: bytesToBase64(bytes),
      triangleCount: geo.triangleCount,
      normalizedAspect: [
        geo.normalizedBounds.width,
        geo.normalizedBounds.height,
        geo.normalizedBounds.depth,
      ],
    };

    this.state.customAssets[assetId] = asset;
    this.geometryCache.set(`stl:${assetId}`, geo);
    this.stateVersion += 1;
    return {
      ...asset,
      normalizedAspect: [...asset.normalizedAspect] as [number, number, number],
    };
  }

  removeCustomAsset(assetId: string): boolean {
    if (!this.state.customAssets[assetId]) return false;
    delete this.state.customAssets[assetId];
    this.geometryCache.delete(`stl:${assetId}`);
    this.state.placements = this.state.placements.filter((p) => p.assetId !== assetId);
    this.stateVersion += 1;
    return true;
  }

  addPlacement(input: AddPlacementInput): EmbellishmentPlacement {
    const kind: 'builtin' | 'stl' =
      input.kind ?? (input.assetId ? 'stl' : 'builtin');
    const presetId: BuiltinOrnamentId | undefined =
      kind === 'builtin' ? (input.presetId ?? 'sculpted_rosette') : undefined;
    const cat = presetId ? getBuiltinCatalogEntry(presetId) : null;
    const customAsset = kind === 'stl' && input.assetId ? this.state.customAssets[input.assetId] : null;
    if (kind === 'stl' && !customAsset) {
      throw new Error(`Unknown custom STL ornament asset '${String(input.assetId ?? '')}'.`);
    }

    const id = input.id?.trim() || `orn_${this.nextSeq++}`;
    const placement: EmbellishmentPlacement = {
      id,
      name: input.name?.trim() || customAsset?.name || cat?.name || 'Ornament',
      kind,
      ...(presetId ? { presetId } : {}),
      ...(customAsset ? { assetId: customAsset.id } : {}),
      ...(presetId === 'sculpted_rosette'
        ? {
            presetParams: {
              petals: Math.max(5, Math.min(12, Math.round(input.presetParams?.petals ?? 7))),
              layers: Math.max(2, Math.min(5, Math.round(input.presetParams?.layers ?? 3))),
              bloom: Number(Math.max(0.3, Math.min(1.0, input.presetParams?.bloom ?? 0.75)).toFixed(2)),
            },
          }
        : {}),
      panel: input.panel,
      localXMm: Number(input.localXMm.toFixed(1)),
      localYMm: Number(input.localYMm.toFixed(1)),
      sizeMm: Number(Math.max(8, Math.min(160, input.sizeMm ?? cat?.defaultSizeMm ?? 38)).toFixed(1)),
      rotationDeg: Number((input.rotationDeg ?? 0).toFixed(1)),
      liftMm: Number(Math.max(0, Math.min(15, input.liftMm ?? 0.5)).toFixed(2)),
      finish: input.finish ?? cat?.defaultFinish ?? 'antique_brass',
      colorHex: input.colorHex ?? cat?.defaultColorHex ?? '#c8a055',
      massGrams: Number(Math.max(0, Math.min(250, input.massGrams ?? cat?.defaultMassGrams ?? 10)).toFixed(1)),
      mountKind: input.mountKind ?? cat?.defaultMountKind ?? 'pin',
      ...(input.flipSide ? { flipSide: true } : {}),
    };

    this.state.placements.push(placement);
    this.stateVersion += 1;
    return {
      ...placement,
      ...(placement.presetParams ? { presetParams: { ...placement.presetParams } } : {}),
    };
  }

  updatePlacement(
    id: string,
    patch: Partial<Omit<EmbellishmentPlacement, 'id'>>,
  ): EmbellishmentPlacement | null {
    const idx = this.state.placements.findIndex((p) => p.id === id);
    if (idx < 0) return null;
    const prev = this.state.placements[idx];
    const nextPresetParams =
      patch.presetParams || prev.presetParams
        ? {
            petals: Math.max(
              5,
              Math.min(12, Math.round(patch.presetParams?.petals ?? prev.presetParams?.petals ?? 7)),
            ),
            layers: Math.max(
              2,
              Math.min(5, Math.round(patch.presetParams?.layers ?? prev.presetParams?.layers ?? 3)),
            ),
            bloom: Number(
              Math.max(0.3, Math.min(1.0, patch.presetParams?.bloom ?? prev.presetParams?.bloom ?? 0.75)).toFixed(2),
            ),
          }
        : undefined;

    const updated: EmbellishmentPlacement = {
      ...prev,
      ...patch,
      id: prev.id,
      localXMm: Number((patch.localXMm ?? prev.localXMm).toFixed(1)),
      localYMm: Number((patch.localYMm ?? prev.localYMm).toFixed(1)),
      sizeMm: Number(Math.max(8, Math.min(160, patch.sizeMm ?? prev.sizeMm)).toFixed(1)),
      rotationDeg: Number((patch.rotationDeg ?? prev.rotationDeg).toFixed(1)),
      liftMm: Number(Math.max(0, Math.min(15, patch.liftMm ?? prev.liftMm)).toFixed(2)),
      massGrams: Number(Math.max(0, Math.min(250, patch.massGrams ?? prev.massGrams)).toFixed(1)),
      ...(nextPresetParams ? { presetParams: nextPresetParams } : {}),
    };

    this.state.placements[idx] = updated;
    this.stateVersion += 1;
    return {
      ...updated,
      ...(updated.presetParams ? { presetParams: { ...updated.presetParams } } : {}),
    };
  }

  removePlacement(id: string): boolean {
    const before = this.state.placements.length;
    this.state.placements = this.state.placements.filter((p) => p.id !== id);
    if (this.state.placements.length === before) return false;
    this.stateVersion += 1;
    return true;
  }

  clearPlacements(): void {
    if (this.state.placements.length === 0) return;
    this.state.placements = [];
    this.stateVersion += 1;
  }

  /**
   * Resolves normalized 3D geometry (cached) for any builtin or uploaded STL placement.
   */
  resolveGeometry(placement: EmbellishmentPlacement): OrnamentGeometryData | null {
    if (placement.kind === 'stl') {
      const assetId = placement.assetId;
      if (!assetId) return null;
      const cacheKey = `stl:${assetId}`;
      const cached = this.geometryCache.get(cacheKey);
      if (cached) return cached;
      const asset = this.state.customAssets[assetId];
      if (!asset) return null;
      const parsed = parseStlToNormalizedGeometry(base64ToBytes(asset.base64Stl), asset.fileName);
      this.geometryCache.set(cacheKey, parsed);
      return parsed;
    }

    const presetId = placement.presetId ?? 'sculpted_rosette';
    const p = placement.presetParams;
    const cacheKey =
      presetId === 'sculpted_rosette'
        ? `builtin:rosette:${p?.petals ?? 7}:${p?.layers ?? 3}:${(p?.bloom ?? 0.75).toFixed(2)}`
        : `builtin:${presetId}`;
    const cached = this.geometryCache.get(cacheKey);
    if (cached) return cached;
    const geo = generateBuiltinOrnament(presetId, p);
    this.geometryCache.set(cacheKey, geo);
    return geo;
  }

  /**
   * Exports a 3D-printable physical-millimeter Binary STL for the specified placement.
   */
  exportPlacementStl(id: string): { fileName: string; bytes: Uint8Array } | null {
    const placement = this.state.placements.find((p) => p.id === id);
    if (!placement) return null;
    const geo = this.resolveGeometry(placement);
    if (!geo) return null;
    const slug =
      placement.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || placement.id;
    const bytes = serializeGeometryToBinaryStl(geo, placement.sizeMm, placement.name);
    return {
      fileName: `${slug}-${Math.round(placement.sizeMm)}mm.stl`,
      bytes,
    };
  }

  /**
   * Returns lumped physical point masses (`massKg > 0`) for AVBD thin-shell drape simulation.
   */
  getPhysicsPointMasses(): PhysicsPointMassSpec[] {
    return this.state.placements
      .filter((p) => p.massGrams > 0.05)
      .map((p) => ({
        id: p.id,
        panelName: p.panel,
        localXMm: p.localXMm,
        localYMm: p.localYMm,
        massKg: p.massGrams * 0.001,
      }));
  }

  /**
   * Compact signature string for physics cache invalidation when ornament positions or masses change.
   */
  getPhysicsSignature(): string {
    return this.state.placements
      .filter((p) => p.massGrams > 0.05)
      .map((p) => `${p.id}:${p.panel}:${p.localXMm}:${p.localYMm}:${p.massGrams}`)
      .join('|');
  }

  private buildExportLayers(
    ir: LunarIr,
    panelNames: Set<string>,
    translationMm: Point2D,
  ): ExportLayerContribution[] {
    const elements: ExportLayerElement[] = [];

    for (const p of this.state.placements) {
      if (!panelNames.has(p.panel)) continue;
      const panel = ir.panels[p.panel];
      if (!panel) continue;

      const cx = panel.x + p.localXMm + translationMm.x;
      const cy = panel.y + p.localYMm + translationMm.y;
      const radius = Math.max(4, p.sizeMm * 0.5);
      const crossArm = Math.max(3.5, Math.min(8, radius * 0.35));
      const attrs = {
        'data-panel': p.panel,
        'data-ornament': p.id,
        'data-ornament-name': p.name,
        'data-mount': p.mountKind,
      };

      // Outer ornament footprint silhouette ring
      elements.push({
        id: `emb-ring-${p.id}`,
        kind: 'circle',
        center: { x: cx, y: cy },
        radius,
        attributes: attrs,
      });

      // Center registration crosshair
      elements.push(
        {
          id: `emb-cross-h-${p.id}`,
          kind: 'line',
          points: [
            { x: cx - crossArm, y: cy },
            { x: cx + crossArm, y: cy },
          ],
          attributes: attrs,
        },
        {
          id: `emb-cross-v-${p.id}`,
          kind: 'line',
          points: [
            { x: cx, y: cy - crossArm },
            { x: cx, y: cy + crossArm },
          ],
          attributes: attrs,
        },
      );

      // Mount-specific fabrication guide (brooch bar pin holes, tack-sew dots, or rivet punch hole)
      const rad = (p.rotationDeg * Math.PI) / 180;
      const ca = Math.cos(rad);
      const sa = Math.sin(rad);
      if (p.mountKind === 'pin') {
        const pinHalf = Math.max(3, radius * 0.42);
        elements.push(
          {
            id: `emb-pin-l-${p.id}`,
            kind: 'circle',
            center: { x: cx - ca * pinHalf, y: cy - sa * pinHalf },
            radius: 1.1,
            attributes: attrs,
          },
          {
            id: `emb-pin-r-${p.id}`,
            kind: 'circle',
            center: { x: cx + ca * pinHalf, y: cy + sa * pinHalf },
            radius: 1.1,
            attributes: attrs,
          },
        );
      } else if (p.mountKind === 'rivet') {
        elements.push({
          id: `emb-rivet-${p.id}`,
          kind: 'circle',
          center: { x: cx, y: cy },
          radius: 1.6,
          attributes: attrs,
        });
      } else {
        // 4-point hand-tack sew registration ticks
        const rSew = Math.max(3, radius * 0.32);
        for (let k = 0; k < 4; k += 1) {
          const a = rad + (k * Math.PI) / 2 + Math.PI / 4;
          elements.push({
            id: `emb-sew-${p.id}-${k}`,
            kind: 'circle',
            center: { x: cx + Math.cos(a) * rSew, y: cy + Math.sin(a) * rSew },
            radius: 0.9,
            attributes: attrs,
          });
        }
      }
    }

    if (elements.length === 0) return [];
    return [
      {
        layerId: 'EMBELLISH',
        stroke: '#9a3412',
        strokeWidth: 0.28,
        dashArray: '3 1.5',
        elements,
      },
    ];
  }

  private buildVirtualFiles(): Record<string, string | Uint8Array> {
    const files: Record<string, string | Uint8Array> = {
      'library.json': JSON.stringify(BUILTIN_ORNAMENT_CATALOG, null, 2) + '\n',
      'placements.json': JSON.stringify(
        {
          schemaVersion: this.state.schemaVersion,
          count: this.state.placements.length,
          placements: this.state.placements,
          customAssets: Object.values(this.state.customAssets).map((a) => ({
            id: a.id,
            name: a.name,
            fileName: a.fileName,
            triangleCount: a.triangleCount,
            normalizedAspect: a.normalizedAspect,
          })),
        },
        null,
        2,
      ) + '\n',
    };

    for (const p of this.state.placements) {
      const exported = this.exportPlacementStl(p.id);
      if (exported) {
        files[`stl/${p.id}.stl`] = exported.bytes;
      }
    }

    return files;
  }
}

export const name = 'lunarstitch-embellishment';
export const inject = ['vfs', 'lunar'] as const;

export function apply(ctx: Context): void {
  new EmbellishmentService(ctx);
}

export * from './types.ts';
export * from './stl.ts';
export * from './procedural-library.ts';
export * from './barycentric.ts';
