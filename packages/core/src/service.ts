import { Context, Service } from '@deepseek-ai/cordis';
import '@lunarstitch/vfs';
import {
  insetOpenPerimeter,
  offsetPolygon,
  panelLocalLine,
  polygonArea,
  roundedRectangle,
  trapezoid,
  type Point2D,
} from './geometry.ts';
import { hashCanonicalJson } from './hash.ts';
import type {
  CompileResult,
  CompiledPanel,
  CompiledPath,
  CompiledSeam,
  CompiledSupportForm,
  ExportLayerContribution,
  LunarIr,
  MaterialProfileDefinition,
  PanelMesh3D,
  PanelMesherPlugin,
  ParsedBlock,
  ResolvedMaterial,
  ResolvedPropertyValue,
  SimMesh2D,
  SolverStatus,
  SurfaceDescriptor,
} from './ir.ts';
import { expectDimension, lengthMm, nonNegativeLengthMm, positiveLengthMm } from './units.ts';

declare module '@deepseek-ai/cordis' {
  interface Context {
    lunar: LunarService;
  }

  interface Events {
    'lunar/compiled'(result: CompileResult): void;
    'lunar/capabilities-changed'(): void;
  }
}

export interface ShapeCompileContext {
  panelName: string;
  properties: Record<string, ResolvedPropertyValue>;
  x: number;
  y: number;
  material: ResolvedMaterial;
  extensions: Record<string, Record<string, unknown>>;
}

export interface ShapeCompileResult {
  width: number;
  height: number;
  outline: Point2D[];
  sewOutline?: Point2D[];
  namedEdges?: Record<string, Point2D[]>;
  seamAllowanceMm?: number;
  radius?: number;
  topRadius?: number;
  bottomRadius?: number;
  topWidth?: number;
  metadata?: Record<string, unknown>;
}

export type ShapeHandler = (ctx: ShapeCompileContext) => ShapeCompileResult;

export interface PathCompileContext {
  pathName: string;
  properties: Record<string, ResolvedPropertyValue>;
  panel: CompiledPanel;
  extensions: Record<string, Record<string, unknown>>;
}

export interface PathCompileResult {
  points: Point2D[];
  inset?: number;
  edge?: string;
  metadata?: Record<string, unknown>;
}

export type PathKindHandler = (ctx: PathCompileContext) => PathCompileResult;

export interface SeamPlanContext {
  seamName: string;
  properties: Record<string, ResolvedPropertyValue>;
  pathA: CompiledPath;
  pathB: CompiledPath;
  panelA: CompiledPanel;
  panelB: CompiledPanel;
  materialA: ResolvedMaterial;
  materialB: ResolvedMaterial;
  threads: Record<string, { name: string; diameter: number; tailEach: number }>;
  extensions: Record<string, Record<string, unknown>>;
}

export type SeamPlanner = (ctx: SeamPlanContext) => Omit<CompiledSeam, 'assembly' | 'overlay' | 'cableSchedule'>;

export interface BlockCompilerSpec {
  /** Which phase this block compiles in relative to core blocks. */
  phase: 'pre-panel' | 'post-panel' | 'post-seam';
  domain: string;
  compile: (
    blocks: ParsedBlock[],
    state: {
      materials: Record<string, ResolvedMaterial>;
      panels: Record<string, CompiledPanel>;
      paths: Record<string, CompiledPath>;
      seams: Record<string, CompiledSeam>;
      extensions: Record<string, Record<string, unknown>>;
    },
  ) => void;
}

export interface ExportLayerContributor {
  id: string;
  domain: string;
  contribute: (
    ir: LunarIr,
    panelNames: Set<string>,
    translationMm: Point2D,
  ) => ExportLayerContribution[];
}

export interface FixtureValidator {
  kind: string;
  domain: string;
  allowedTargets: string[];
  validate?: (properties: Record<string, ResolvedPropertyValue>, name: string) => Record<string, unknown>;
}

export type SourceCompiler = (source: string, service: LunarService) => LunarIr;

export interface PhysicsSolverPlugin {
  id: string;
  label: string;
  status: SolverStatus;
  /** Optional future stepping entry point. */
  step?: (dtSeconds: number) => void;
}

export interface IrTransformer {
  id: string;
  label: string;
  domain: string;
  /** Lower priority runs earlier (default 10). */
  priority?: number;
  transform: (ir: LunarIr, context?: { publish: boolean }) => void;
}

export interface ArrangementStrategyContext {
  ir: LunarIr;
  simMeshes: Record<string, SimMesh2D> | null;
  mannequins: Record<string, unknown>;
  supportForms: CompiledSupportForm[];
  preferences: {
    bagArrangement: '3d' | 'flat';
    strapPosture: 'hang' | 'rest';
  };
}

export interface ArrangementStrategyResult {
  arrangementMode: 'mannequin-wrap' | 'seam-graph-fold' | 'flat-sheet';
  panelMeshes: PanelMesh3D[];
  metadata?: Record<string, unknown>;
}

export interface ArrangementStrategy {
  id: string;
  label: string;
  domain: string;
  /** Higher priority wins when multiple strategies match (e.g. custom=45, mannequin=30, bag=20, flat=0). */
  priority: number;
  matches: (ctx: ArrangementStrategyContext) => boolean;
  arrange: (ctx: ArrangementStrategyContext) => ArrangementStrategyResult | null;
}

export interface ExternalArrangementPanelTransform {
  positionM: [number, number, number];
  rotationDeg?: [number, number, number];
  vertexPositionsM?: number[];
}

export interface ExternalArrangementSpec {
  schemaVersion: 'lunarstitch.arrangement/1';
  strategyId?: string;
  arrangementMode?: 'mannequin-wrap' | 'seam-graph-fold' | 'flat-sheet';
  panels: Record<string, ExternalArrangementPanelTransform>;
}

export interface LunarCapabilitiesSnapshot {
  shapes: string[];
  pathKinds: string[];
  materialProfiles: Array<{ ref: string; family: string; label: string }>;
  surfaces: Array<{ ref: string; label: string }>;
  seamTypes: string[];
  customBlocks: Array<{ type: string; domain: string; phase: string }>;
  exportContributors: Array<{ id: string; domain: string }>;
  fixtureKinds: Array<{ kind: string; domain: string }>;
  compilers: string[];
  meshers: Array<{ id: string; label: string }>;
  arrangementStrategies: Array<{ id: string; label: string; domain: string; priority: number }>;
  solvers: SolverStatus[];
}

const SCALAR_ONLY_SURFACE: SurfaceDescriptor = Object.freeze({
  schemaVersion: 1,
  ref: 'scalar-only@1',
  surfaceVersion: '1.0.0',
  mode: 'scalar-only',
  label: 'Scalar only · no texture assets',
  physicalTileMm: null,
  textureScaleMm: null,
  normalStrength: 0,
  albedoReferenceFactor: [1, 1, 1] as [number, number, number],
  assetContentId: 'builtin:scalar-only@1',
  assetContentHash: 'no-assets',
  assetContentHashAlgorithm: 'sentinel',
  source: null,
  maps: {},
});

/**
 * Core domain-neutral soft-structure authoring service (`ctx.lunar`).
 *
 * Every domain capability (leathercraft, apparel, mannequin, DSL, fabrication,
 * physics solver, DSH tools) registers into this service using Cordis effects
 * so plugins remain composable, inspectable, and cleanly removable.
 */
export class LunarService extends Service {
  static inject = ['vfs'];

  private readonly shapes = new Map<string, ShapeHandler>();
  private readonly pathKinds = new Map<string, PathKindHandler>();
  private readonly materialProfiles = new Map<string, MaterialProfileDefinition>();
  private readonly materialAliases = new Map<string, string>();
  private readonly surfaces = new Map<string, SurfaceDescriptor>();
  private readonly surfaceAliases = new Map<string, string>();
  private readonly seamPlanners = new Map<string, SeamPlanner>();
  private readonly blockCompilers = new Map<string, BlockCompilerSpec>();
  private readonly exportContributors = new Map<string, ExportLayerContributor>();
  private readonly fixtureValidators = new Map<string, FixtureValidator>();
  private readonly compilers = new Map<string, SourceCompiler>();
  private readonly meshers = new Map<string, PanelMesherPlugin>();
  private readonly arrangementStrategies = new Map<string, ArrangementStrategy>();
  private readonly solvers = new Map<string, PhysicsSolverPlugin>();
  private readonly irTransformers = new Map<string, IrTransformer>();

  private lastResult: CompileResult | null = null;
  private activeSourcePath = '/src/project.lunar';

  constructor(ctx: Context) {
    super(ctx, 'lunar');
    this.registerCorePrimitives();
  }

  private registerCorePrimitives(): void {
    // Domain-neutral surfaces
    this.registerSurface(SCALAR_ONLY_SURFACE, ['none', 'none@1', 'scalar-only']);

    // Domain-neutral panel shapes
    this.registerShape('rounded_rect', ({ panelName, properties, x, y }) => {
      const width = positiveLengthMm(properties.width, `${panelName}.width`);
      const height = positiveLengthMm(properties.height, `${panelName}.height`);
      const radius =
        properties.radius !== undefined
          ? lengthMm(properties.radius, `${panelName}.radius`)
          : 0;
      const topRadius =
        properties.top_radius !== undefined
          ? lengthMm(properties.top_radius, `${panelName}.top_radius`)
          : radius;
      const bottomRadius =
        properties.bottom_radius !== undefined
          ? lengthMm(properties.bottom_radius, `${panelName}.bottom_radius`)
          : radius;
      const outline = roundedRectangle({ x, y, width, height, radius, topRadius, bottomRadius });
      return {
        width,
        height,
        radius,
        topRadius,
        bottomRadius,
        outline,
        namedEdges: {
          bottom: [
            { x: x + bottomRadius, y },
            { x: x + width - bottomRadius, y },
          ],
          top: [
            { x: x + topRadius, y: y + height },
            { x: x + width - topRadius, y: y + height },
          ],
          left: [
            { x, y: y + bottomRadius },
            { x, y: y + height - topRadius },
          ],
          right: [
            { x: x + width, y: y + bottomRadius },
            { x: x + width, y: y + height - topRadius },
          ],
        },
      };
    });

    this.registerShape('trapezoid', ({ panelName, properties, x, y }) => {
      const width = positiveLengthMm(properties.width, `${panelName}.width`);
      const height = positiveLengthMm(properties.height, `${panelName}.height`);
      const topWidth = positiveLengthMm(properties.top_width, `${panelName}.top_width`);
      const outline = trapezoid({ x, y, width, topWidth, height });
      return {
        width,
        height,
        topWidth,
        outline,
        namedEdges: {
          bottom: [outline[0], outline[1]],
          right: [outline[1], outline[2]],
          top: [outline[2], outline[3]],
          left: [outline[3], outline[0]],
        },
      };
    });

    this.registerShape('rect', ({ panelName, properties, x, y }) => {
      const width = positiveLengthMm(properties.width, `${panelName}.width`);
      const height = positiveLengthMm(properties.height, `${panelName}.height`);
      const outline: Point2D[] = [
        { x, y },
        { x: x + width, y },
        { x: x + width, y: y + height },
        { x, y: y + height },
      ];
      return {
        width,
        height,
        outline,
        namedEdges: {
          bottom: [outline[0], outline[1]],
          right: [outline[1], outline[2]],
          top: [outline[2], outline[3]],
          left: [outline[3], outline[0]],
        },
      };
    });

    this.registerShape('polygon', ({ panelName, properties, x, y }) => {
      const rawPoints = String(properties.points ?? '').trim();
      if (!rawPoints) {
        throw new Error(`${panelName}.points is required for shape = polygon (e.g. "0,0 100,0 100,120 0,120")`);
      }
      const localPts: Point2D[] = [];
      for (const token of rawPoints.split(/\s+/)) {
        const parts = token.split(',');
        if (parts.length !== 2) {
          throw new Error(`${panelName}.points invalid coordinate token '${token}'`);
        }
        const px = Number(parts[0]);
        const py = Number(parts[1]);
        if (!Number.isFinite(px) || !Number.isFinite(py)) {
          throw new Error(`${panelName}.points non-finite coordinate '${token}'`);
        }
        localPts.push({ x: px, y: py });
      }
      if (localPts.length < 3) {
        throw new Error(`${panelName}.points must contain at least 3 vertices`);
      }
      // Normalize so local bounds start at (0, 0) and ensure CCW winding
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const pt of localPts) {
        if (pt.x < minX) minX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y > maxY) maxY = pt.y;
      }
      let signed2 = 0;
      for (let i = 0; i < localPts.length; i += 1) {
        const a = localPts[i];
        const b = localPts[(i + 1) % localPts.length];
        signed2 += a.x * b.y - b.x * a.y;
      }
      const ordered = signed2 < 0 ? [...localPts].reverse() : localPts;
      const netOutline = ordered.map((pt) => ({
        x: x + (pt.x - minX),
        y: y + (pt.y - minY),
      }));
      const seamAllowanceMm =
        properties.seam_allowance !== undefined
          ? nonNegativeLengthMm(properties.seam_allowance, `${panelName}.seam_allowance`)
          : 0;
      const outline =
        seamAllowanceMm > 0 ? offsetPolygon(netOutline, seamAllowanceMm) : netOutline;
      return {
        width: Math.max(1, maxX - minX),
        height: Math.max(1, maxY - minY),
        outline,
        ...(seamAllowanceMm > 0 ? { sewOutline: netOutline, seamAllowanceMm } : {}),
      };
    });

    // Domain-neutral path kinds
    this.registerPathKind('inset_open_perimeter', ({ pathName, properties, panel }) => {
      const inset = lengthMm(properties.inset, `${pathName}.inset`);
      const regionMinY =
        properties.region_min_y === undefined
          ? 0
          : lengthMm(properties.region_min_y, `${pathName}.region_min_y`);
      const regionMaxY =
        properties.region_max_y === undefined
          ? panel.height
          : lengthMm(properties.region_max_y, `${pathName}.region_max_y`);
      const openSide = String(properties.open_side ?? 'max_y');
      if (openSide !== 'min_y' && openSide !== 'max_y') {
        throw new Error(`${pathName}.open_side must be min_y or max_y, got '${openSide}'`);
      }
      if (regionMinY < 0 || regionMaxY > panel.height || regionMaxY <= regionMinY) {
        throw new Error(
          `${pathName} inset perimeter region must satisfy 0 <= region_min_y < region_max_y <= panel height`,
        );
      }
      if (inset * 2 >= panel.width || inset * 2 >= regionMaxY - regionMinY) {
        throw new Error(`${pathName}.inset consumes its perimeter region`);
      }
      return {
        inset,
        points: insetOpenPerimeter(panel, inset, 12, { regionMinY, regionMaxY, openSide }),
        metadata: {
          regionMinY,
          regionMaxY,
          openSide,
          hasExplicitRegionMinY: properties.region_min_y !== undefined,
          hasExplicitRegionMaxY: properties.region_max_y !== undefined,
          basePanelHeight: panel.height,
        },
      };
    });

    this.registerPathKind('line', ({ pathName, properties, panel }) => {
      const startX = lengthMm(properties.start_x, `${pathName}.start_x`);
      const startY = lengthMm(properties.start_y, `${pathName}.start_y`);
      const endX = lengthMm(properties.end_x, `${pathName}.end_x`);
      const endY = lengthMm(properties.end_y, `${pathName}.end_y`);
      return {
        points: panelLocalLine(panel, { startX, startY, endX, endY }),
        metadata: { startX, startY, endX, endY },
      };
    });

    this.registerPathKind('panel_edge', ({ pathName, properties, panel }) => {
      const edgeName = String(properties.edge ?? '');
      if (!edgeName) throw new Error(`${pathName}.edge is required for panel_edge path`);
      const edgePoints = panel.namedEdges?.[edgeName];
      if (!edgePoints || edgePoints.length < 2) {
        const available = Object.keys(panel.namedEdges ?? {}).join(', ') || 'none';
        throw new Error(
          `${pathName} references unknown edge '${edgeName}' on panel '${panel.name}' (available: ${available})`,
        );
      }
      const reverse = properties.reverse === 'true' || properties.reverse === true;
      const pts = reverse ? [...edgePoints].reverse() : edgePoints.map((p) => ({ ...p }));
      return { edge: edgeName, points: pts };
    });

    // Core fixture kinds
    this.registerFixtureKind({
      kind: 'material_hook',
      domain: 'core',
      allowedTargets: ['support_rod'],
    });
    this.registerFixtureKind({
      kind: 'weighted_upper_assembly',
      domain: 'core',
      allowedTargets: ['initial_pose'],
    });
  }

  private registerMapEntry<K, V>(
    map: Map<K, V>,
    key: K,
    value: V,
    ownerCtx: Context = this.ctx,
  ): () => void {
    const prev = map.get(key);
    map.set(key, value);
    this.ctx.emit('lunar/capabilities-changed');
    const dispose = () => {
      if (map.get(key) !== value) return;
      if (prev !== undefined) map.set(key, prev);
      else map.delete(key);
      this.ctx.emit('lunar/capabilities-changed');
    };
    const effectDispose = ownerCtx.effect(() => dispose);
    return () => {
      effectDispose();
      dispose();
    };
  }

  registerShape(name: string, handler: ShapeHandler, ownerCtx?: Context): () => void {
    return this.registerMapEntry(this.shapes, name, handler, ownerCtx);
  }

  getShape(name: string): ShapeHandler | undefined {
    return this.shapes.get(name);
  }

  registerPathKind(name: string, handler: PathKindHandler, ownerCtx?: Context): () => void {
    return this.registerMapEntry(this.pathKinds, name, handler, ownerCtx);
  }

  getPathKind(name: string): PathKindHandler | undefined {
    return this.pathKinds.get(name);
  }

  registerMaterialProfile(
    profile: MaterialProfileDefinition,
    aliases: string[] = [],
    ownerCtx: Context = this.ctx,
  ): () => void {
    const disposers: Array<() => void> = [
      this.registerMapEntry(this.materialProfiles, profile.profileRef, profile, ownerCtx),
    ];
    for (const alias of aliases) {
      disposers.push(
        this.registerMapEntry(this.materialAliases, alias, profile.profileRef, ownerCtx),
      );
    }
    return () => {
      for (const d of disposers.reverse()) d();
    };
  }

  resolveMaterialProfile(ref: string): MaterialProfileDefinition {
    const canonical = this.materialAliases.get(ref) ?? ref;
    const found = this.materialProfiles.get(canonical);
    if (!found) {
      const available = [...this.materialProfiles.keys()].join(', ') || 'none';
      throw new Error(
        `Unknown material profile '${ref}'. Load the corresponding craft plugin or choose one of: ${available}`,
      );
    }
    return structuredClone(found);
  }

  registerSurface(
    surface: SurfaceDescriptor,
    aliases: string[] = [],
    ownerCtx: Context = this.ctx,
  ): () => void {
    const disposers: Array<() => void> = [
      this.registerMapEntry(this.surfaces, surface.ref, surface, ownerCtx),
    ];
    for (const alias of aliases) {
      disposers.push(this.registerMapEntry(this.surfaceAliases, alias, surface.ref, ownerCtx));
    }
    return () => {
      for (const d of disposers.reverse()) d();
    };
  }

  resolveSurface(
    ref: string,
    options: { textureScaleMm?: number; normalStrength?: number } = {},
  ): SurfaceDescriptor {
    const canonical = this.surfaceAliases.get(ref.trim()) ?? ref.trim();
    const base = this.surfaces.get(canonical);
    if (!base) {
      throw new Error(`Unknown surface preset '${ref}'`);
    }
    return {
      ...structuredClone(base),
      textureScaleMm: options.textureScaleMm ?? base.textureScaleMm,
      normalStrength: options.normalStrength ?? base.normalStrength,
    };
  }

  registerSeamPlanner(seamType: string, planner: SeamPlanner, ownerCtx?: Context): () => void {
    return this.registerMapEntry(this.seamPlanners, seamType, planner, ownerCtx);
  }

  getSeamPlanner(seamType: string): SeamPlanner | undefined {
    return this.seamPlanners.get(seamType);
  }

  registerBlockCompiler(
    blockType: string,
    spec: BlockCompilerSpec,
    ownerCtx?: Context,
  ): () => void {
    return this.registerMapEntry(this.blockCompilers, blockType, spec, ownerCtx);
  }

  getBlockCompiler(blockType: string): BlockCompilerSpec | undefined {
    return this.blockCompilers.get(blockType);
  }

  listBlockCompilers(phase?: BlockCompilerSpec['phase']): Array<[string, BlockCompilerSpec]> {
    return [...this.blockCompilers.entries()].filter(([, spec]) => !phase || spec.phase === phase);
  }

  registerExportLayer(contributor: ExportLayerContributor, ownerCtx?: Context): () => void {
    return this.registerMapEntry(this.exportContributors, contributor.id, contributor, ownerCtx);
  }

  listExportLayers(): ExportLayerContributor[] {
    return [...this.exportContributors.values()];
  }

  registerFixtureKind(validator: FixtureValidator, ownerCtx?: Context): () => void {
    return this.registerMapEntry(this.fixtureValidators, validator.kind, validator, ownerCtx);
  }

  getFixtureKind(kind: string): FixtureValidator | undefined {
    return this.fixtureValidators.get(kind);
  }

  registerCompiler(languageId: string, compiler: SourceCompiler, ownerCtx?: Context): () => void {
    return this.registerMapEntry(this.compilers, languageId, compiler, ownerCtx);
  }

  registerMesher(mesher: PanelMesherPlugin, ownerCtx?: Context): () => void {
    return this.registerMapEntry(this.meshers, mesher.id, mesher, ownerCtx);
  }

  getMesher(id?: string): PanelMesherPlugin | undefined {
    if (id) return this.meshers.get(id);
    return this.meshers.values().next().value;
  }

  listMeshers(): PanelMesherPlugin[] {
    return [...this.meshers.values()];
  }

  registerArrangementStrategy(
    strategy: ArrangementStrategy,
    ownerCtx?: Context,
  ): () => void {
    return this.registerMapEntry(this.arrangementStrategies, strategy.id, strategy, ownerCtx);
  }

  getArrangementStrategy(id: string): ArrangementStrategy | undefined {
    return this.arrangementStrategies.get(id);
  }

  listArrangementStrategies(): ArrangementStrategy[] {
    return [...this.arrangementStrategies.values()].sort(
      (a, b) => b.priority - a.priority || a.id.localeCompare(b.id),
    );
  }

  registerSolver(solver: PhysicsSolverPlugin, ownerCtx?: Context): () => void {
    return this.registerMapEntry(this.solvers, solver.id, solver, ownerCtx);
  }

  getSolver(id?: string): PhysicsSolverPlugin | undefined {
    if (id) return this.solvers.get(id);
    return this.solvers.values().next().value;
  }

  registerIrTransformer(transformer: IrTransformer, ownerCtx?: Context): () => void {
    return this.registerMapEntry(this.irTransformers, transformer.id, transformer, ownerCtx);
  }

  listIrTransformers(): IrTransformer[] {
    return [...this.irTransformers.values()].sort(
      (a, b) => (a.priority ?? 10) - (b.priority ?? 10) || a.id.localeCompare(b.id),
    );
  }

  setActiveSourcePath(path: string): void {
    this.activeSourcePath = path;
  }

  getActiveSourcePath(): string {
    return this.activeSourcePath;
  }

  getActiveIr(): LunarIr | null {
    return this.lastResult?.ok ? this.lastResult.ir : null;
  }

  getLastCompileResult(): CompileResult | null {
    return this.lastResult;
  }

  compileSource(
    source: string,
    options: { languageId?: string; sourcePath?: string; publish?: boolean; prePublishGuard?: () => void } = {},
  ): CompileResult {
    const languageId = options.languageId ?? 'lunar';
    const compiler = this.compilers.get(languageId);
    const sourceHash = hashCanonicalJson(source);
    if (!compiler) {
      const result: CompileResult = {
        ok: false,
        sourcePath: options.sourcePath,
        sourceHash,
        ir: null,
        diagnostics: [
          {
            severity: 'error',
            message: `No compiler plugin registered for language '${languageId}'`,
          },
        ],
      };
      if (options.publish !== false) {
        this.lastResult = result;
        this.ctx.emit('lunar/compiled', result);
      }
      return result;
    }

    try {
      const ir = compiler(source, this);
      const transformContext = { publish: options.publish !== false };
      for (const transformer of this.listIrTransformers()) {
        transformer.transform(ir, transformContext);
      }
      const result: CompileResult = {
        ok: true,
        sourcePath: options.sourcePath,
        sourceHash,
        ir,
        diagnostics: ir.diagnostics,
      };
      if (options.publish !== false) {
        options.prePublishGuard?.();
        this.lastResult = result;
        this.ctx.emit('lunar/compiled', result);
      }
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const result: CompileResult = {
        ok: false,
        sourcePath: options.sourcePath,
        sourceHash,
        ir: null,
        diagnostics: [{ severity: 'error', message }],
      };
      if (options.publish !== false) {
        // If `prePublishGuard` itself threw (e.g. transaction aborted mid-apply), rethrow without publishing!
        if (options.prePublishGuard) {
          options.prePublishGuard();
        }
        this.lastResult = result;
        this.ctx.emit('lunar/compiled', result);
      }
      return result;
    }
  }

  async compileFromVfs(
    sourcePath = this.activeSourcePath,
    options: { publish?: boolean; prePublishGuard?: () => void } = {},
  ): Promise<CompileResult> {
    const source = await this.ctx.vfs.readText(sourcePath);
    if (options.publish !== false) {
      options.prePublishGuard?.();
      this.activeSourcePath = sourcePath;
    }
    return this.compileSource(source, {
      languageId: 'lunar',
      sourcePath,
      publish: options.publish,
      prePublishGuard: options.prePublishGuard,
    });
  }

  listCapabilities(): LunarCapabilitiesSnapshot {
    return {
      shapes: [...this.shapes.keys()].sort(),
      pathKinds: [...this.pathKinds.keys()].sort(),
      materialProfiles: [...this.materialProfiles.values()]
        .map((p) => ({ ref: p.profileRef, family: p.family, label: p.label }))
        .sort((a, b) => a.ref.localeCompare(b.ref)),
      surfaces: [...this.surfaces.values()]
        .map((s) => ({ ref: s.ref, label: s.label }))
        .sort((a, b) => a.ref.localeCompare(b.ref)),
      seamTypes: [...this.seamPlanners.keys()].sort(),
      customBlocks: [...this.blockCompilers.entries()]
        .map(([type, spec]) => ({ type, domain: spec.domain, phase: spec.phase }))
        .sort((a, b) => a.type.localeCompare(b.type)),
      exportContributors: [...this.exportContributors.values()]
        .map((c) => ({ id: c.id, domain: c.domain }))
        .sort((a, b) => a.id.localeCompare(b.id)),
      fixtureKinds: [...this.fixtureValidators.values()]
        .map((f) => ({ kind: f.kind, domain: f.domain }))
        .sort((a, b) => a.kind.localeCompare(b.kind)),
      compilers: [...this.compilers.keys()].sort(),
      meshers: [...this.meshers.values()].map((m) => ({ id: m.id, label: m.label })),
      arrangementStrategies: this.listArrangementStrategies().map((s) => ({
        id: s.id,
        label: s.label,
        domain: s.domain,
        priority: s.priority,
      })),
      solvers: [...this.solvers.values()].map((s) => s.status),
    };
  }
}

export const name = 'lunarstitch-core';
export const inject = ['vfs'];

export function apply(ctx: Context): void {
  new LunarService(ctx);
}

export { polygonArea, expectDimension };
