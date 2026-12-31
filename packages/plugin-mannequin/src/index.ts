import { Context, Service } from '@deepseek-ai/cordis';
import {
  hashCanonicalJson,
  lengthMm,
  nonNegativeLengthMm,
  positiveLengthMm,
  positiveMassKg,
  type CompiledSupportForm,
  type ExternalArrangementSpec,
  type PanelMesh3D,
  type ResolvedPropertyValue,
  type SceneSeamAudit,
  type SimMesh2D,
  type SolverIR,
  type SupportFormDynamicsMode,
} from '@lunarstitch/core';
import { VirtualComputedMount } from '@lunarstitch/vfs';
import {
  applyExternalArrangementSpec,
  buildCapeletShoulderDrapeMeshes,
  exportArrangementSpecSnapshot,
} from './arrangement-strategies.ts';
import {
  buildSeamGraphFoldedMeshes,
  detectBagStraps,
  HANG_SUSPENSION_LIFT_M,
  type StrapPosture,
} from './bag-arrangement.ts';
import { auditMannequinCollisions, type SceneCollisionAudit } from './collision.ts';
import {
  generateRoundedBoxForm,
  generateTaperedBoxForm,
  parseStlForm,
  transformSupportForm,
} from './forms.ts';
import {
  generateParametricMannequin,
  MANNEQUIN_PRESETS,
  type CompiledMannequin,
  type MannequinMeasurementsMm,
} from './parametric.ts';
import { buildScenePanelMeshes } from './placement.ts';
import { evaluateSupportFormSdf } from './sdf.ts';
import { buildSolverIrAndSeamAudit } from './solver-ir.ts';
import {
  auditMannequinFit,
  computePanelStrainFields,
  type PanelStrainField,
  type SceneFitAudit,
  type SceneStrainAudit,
} from './strain.ts';

declare module '@deepseek-ai/cordis' {
  interface Context {
    mannequin: MannequinService;
  }
}

export type BagArrangementPreference = '3d' | 'flat';
export type SupportFormMode = 'dynamic' | 'static' | 'off';

export interface SupportFormPose {
  name: string;
  position: [number, number, number];
  quaternion: [number, number, number, number];
}

function formRestCenter(form: CompiledSupportForm): [number, number, number] {
  const c = form.collider;
  if (c.kind === 'rounded-box-sdf' || c.kind === 'tapered-box-sdf') {
    return [c.center[0], c.center[1], c.center[2]];
  }
  return [
    0.5 * (c.bounds.min.x + c.bounds.max.x),
    0.5 * (c.bounds.min.y + c.bounds.max.y),
    0.5 * (c.bounds.min.z + c.bounds.max.z),
  ];
}

function worldToFormLocal(
  x: number,
  y: number,
  z: number,
  restCenter: readonly [number, number, number],
  pose: SupportFormPose,
): [number, number, number] {
  const dx = x - pose.position[0];
  const dy = y - pose.position[1];
  const dz = z - pose.position[2];
  // Inverse unit quaternion conjugate (-qx, -qy, -qz, qw)
  const qx = -pose.quaternion[0];
  const qy = -pose.quaternion[1];
  const qz = -pose.quaternion[2];
  const qw = pose.quaternion[3];
  const tx = 2 * (qy * dz - qz * dy);
  const ty = 2 * (qz * dx - qx * dz);
  const tz = 2 * (qx * dy - qy * dx);
  return [
    dx + qw * tx + (qy * tz - qz * ty) + restCenter[0],
    dy + qw * ty + (qz * tx - qx * tz) + restCenter[1],
    dz + qw * tz + (qx * ty - qy * tx) + restCenter[2],
  ];
}

export function auditSupportFormCollisions(
  forms: CompiledSupportForm[],
  panelMeshes: PanelMesh3D[],
  poses?: SupportFormPose[],
): SceneCollisionAudit | null {
  if (forms.length === 0) return null;
  let totalPenetratingVertices = 0;
  let totalIntersectingTriangles = 0;
  let minClearanceMm = Number.POSITIVE_INFINITY;
  const panels: SceneCollisionAudit['panels'] = [];
  const poseByName = poses ? new Map(poses.map((p) => [p.name, p])) : null;
  const restCenterByName = new Map(forms.map((f) => [f.name, formRestCenter(f)]));

  const minFormDistMm = (x: number, y: number, z: number): number => {
    let dMin = Number.POSITIVE_INFINITY;
    for (const form of forms) {
      const pose = poseByName?.get(form.name);
      let qx = x;
      let qy = y;
      let qz = z;
      if (pose) {
        [qx, qy, qz] = worldToFormLocal(x, y, z, restCenterByName.get(form.name)!, pose);
      }
      const s = evaluateSupportFormSdf(form, qx, qy, qz);
      if (s.distanceM < dMin) dMin = s.distanceM;
    }
    return dMin * 1000;
  };

  for (const pm of panelMeshes) {
    const vCount = Math.floor(pm.positions.length / 3);
    const tCount = Math.floor(pm.indices.length / 3);
    let penVerts = 0;
    let penTris = 0;
    let panelMinMm = Number.POSITIVE_INFINITY;
    let panelMaxMm = Number.NEGATIVE_INFINITY;
    let sumMm = 0;
    const vertDistMm = new Float32Array(vCount);

    for (let i = 0; i < vCount; i += 1) {
      const dMm = minFormDistMm(pm.positions[i * 3], pm.positions[i * 3 + 1], pm.positions[i * 3 + 2]);
      vertDistMm[i] = dMm;
      if (dMm < panelMinMm) panelMinMm = dMm;
      if (dMm > panelMaxMm) panelMaxMm = dMm;
      sumMm += dMm;
      if (dMm < 0) penVerts += 1;
    }

    // Also test triangle edge midpoints and centroids to detect chord-slicing through rounded form corners!
    for (let t = 0; t < tCount; t += 1) {
      const i0 = pm.indices[t * 3];
      const i1 = pm.indices[t * 3 + 1];
      const i2 = pm.indices[t * 3 + 2];
      let triHit = vertDistMm[i0] < 0 || vertDistMm[i1] < 0 || vertDistMm[i2] < 0;
      const a3 = i0 * 3, b3 = i1 * 3, c3 = i2 * 3;
      const ax = pm.positions[a3], ay = pm.positions[a3 + 1], az = pm.positions[a3 + 2];
      const bx = pm.positions[b3], by = pm.positions[b3 + 1], bz = pm.positions[b3 + 2];
      const cx = pm.positions[c3], cy = pm.positions[c3 + 1], cz = pm.positions[c3 + 2];

      const samples: Array<[number, number, number]> = [
        [0.5 * (ax + bx), 0.5 * (ay + by), 0.5 * (az + bz)],
        [0.5 * (bx + cx), 0.5 * (by + cy), 0.5 * (bz + cz)],
        [0.5 * (cx + ax), 0.5 * (cy + ay), 0.5 * (cz + az)],
        [(ax + bx + cx) / 3, (ay + by + cy) / 3, (az + bz + cz) / 3],
      ];
      for (const [sx, sy, sz] of samples) {
        const dMm = minFormDistMm(sx, sy, sz);
        if (dMm < panelMinMm) panelMinMm = dMm;
        if (dMm < 0) triHit = true;
      }
      if (triHit) penTris += 1;
    }

    totalPenetratingVertices += penVerts;
    totalIntersectingTriangles += penTris;
    if (panelMinMm < minClearanceMm) minClearanceMm = panelMinMm;
    panels.push({
      panelName: pm.panelName,
      vertexCount: vCount,
      triangleCount: tCount,
      penetratingVertexCount: penVerts,
      intersectingTriangleCount: penTris,
      minClearanceMm: Number((Number.isFinite(panelMinMm) ? panelMinMm : 0).toFixed(2)),
      maxClearanceMm: Number((Number.isFinite(panelMaxMm) ? panelMaxMm : 0).toFixed(2)),
      meanClearanceMm: Number((vCount > 0 ? sumMm / vCount : 0).toFixed(2)),
      worstVertices: [],
    });
  }

  const safeMin = Number.isFinite(minClearanceMm) ? minClearanceMm : 0;
  return {
    mannequinName: forms[0].name,
    collisionFree: totalPenetratingVertices === 0 && totalIntersectingTriangles === 0,
    totalPenetratingVertices,
    totalIntersectingTriangles,
    minClearanceMm: Number(safeMin.toFixed(2)),
    panels,
  };
}

let nextMannequinInstanceId = 0;

export class MannequinService extends Service {
  static inject = ['vfs', 'lunar'];

  private readonly instanceId = ++nextMannequinInstanceId;
  private bagArrangement: BagArrangementPreference = '3d';
  private strapPostureOverride: StrapPosture | null = null;
  private supportFormModeOverride: SupportFormMode | null = null;
  private presetOverride: string | null = null;
  private measurementOverrides: Partial<MannequinMeasurementsMm> = {};
  private customStlForm: CompiledSupportForm | null = null;
  private externalArrangement: ExternalArrangementSpec | null = null;
  private stateVersion = 0;

  private cachedOverriddenIr: unknown = null;
  private cachedOverriddenKey = '';
  private cachedOverriddenBodies: Record<string, CompiledMannequin> | null = null;

  private cachedAuditIr: unknown = null;
  private cachedMeshSignature = '';
  private cachedPanelMeshes: PanelMesh3D[] = [];
  private cachedArrangementMode: 'mannequin-wrap' | 'seam-graph-fold' | 'flat-sheet' = 'flat-sheet';
  private cachedArrangementStrategyId = 'flat-tabletop@1';
  private cachedSimMeshes: Record<string, SimMesh2D> | null = null;
  private cachedAudit: SceneCollisionAudit | null = null;
  private cachedStrain: { fields: Record<string, PanelStrainField>; audit: SceneStrainAudit } | null =
    null;
  private cachedFit: SceneFitAudit | null = null;
  private cachedSolverBundle: { solverIr: SolverIR; seamAudit: SceneSeamAudit } | null = null;

  constructor(ctx: Context) {
    super(ctx, 'mannequin');

    // 1. Register `mannequin` block compiler (pre-panel so panels can reference body zones)
    ctx.lunar.registerBlockCompiler(
      'mannequin',
      {
        phase: 'pre-panel',
        domain: 'mannequin',
        compile(blocks, state) {
          const bodies: Record<string, CompiledMannequin> = {};
          for (const block of blocks) {
            const props = block.properties;
            const preset = props.preset !== undefined ? String(props.preset) : 'female-m';
            const overrides = extractMeasurementOverrides(props, block.name);
            let externalAsset: CompiledMannequin['externalAsset'];
            if (props.source !== undefined) {
              const vfsPath = String(props.source);
              const format = vfsPath.toLowerCase().endsWith('.obj') ? 'obj' : 'glb';
              externalAsset = {
                vfsPath,
                format,
                ...(props.landmarks !== undefined
                  ? { landmarksVfsPath: String(props.landmarks) }
                  : {}),
              };
            }
            const arms =
              props.arms !== undefined
                ? props.arms === true || String(props.arms).toLowerCase() === 'true'
                : false;
            const legs =
              props.legs !== undefined
                ? props.legs === true || String(props.legs).toLowerCase() === 'true'
                : false;
            bodies[block.name] = generateParametricMannequin({
              name: block.name,
              preset,
              overrides,
              externalAsset,
              arms,
              legs,
            });
          }
          state.extensions.mannequin = {
            ...(state.extensions.mannequin ?? {}),
            bodies,
          };
        },
      },
      ctx,
    );

    // 2. Register unified `form` block compiler (parametric bag payloads / molds / STL inserts)
    ctx.lunar.registerBlockCompiler(
      'form',
      {
        phase: 'pre-panel',
        domain: 'form',
        compile(blocks, state) {
          const forms: Record<string, CompiledSupportForm> = {};
          for (const block of blocks) {
            const props = block.properties;
            const shape = String(props.shape ?? 'rounded_box');
            const label = props.label !== undefined ? String(props.label) : undefined;
            const baseY =
              props.base_y !== undefined
                ? nonNegativeLengthMm(props.base_y, `${block.name}.base_y`) * 0.001
                : undefined;
            const centerZ =
              props.offset_z !== undefined
                ? lengthMm(props.offset_z, `${block.name}.offset_z`) * 0.001
                : undefined;
            const dynamics: SupportFormDynamicsMode | undefined =
              props.dynamics !== undefined
                ? String(props.dynamics) === 'dynamic'
                  ? 'dynamic'
                  : 'static'
                : props.mass !== undefined
                  ? 'dynamic'
                  : undefined;
            const massKg =
              props.mass !== undefined
                ? positiveMassKg(props.mass, `${block.name}.mass`)
                : undefined;

            if (shape === 'tapered_box') {
              const widthMm = positiveLengthMm(props.width, `${block.name}.width`);
              const heightMm = positiveLengthMm(props.height, `${block.name}.height`);
              const bottomDepthMm = positiveLengthMm(
                props.bottom_depth ?? props.depth,
                `${block.name}.bottom_depth`,
              );
              const topDepthMm =
                props.top_depth !== undefined
                  ? positiveLengthMm(props.top_depth, `${block.name}.top_depth`)
                  : bottomDepthMm;
              const radiusMm =
                props.radius !== undefined
                  ? nonNegativeLengthMm(props.radius, `${block.name}.radius`)
                  : 8;
              forms[block.name] = generateTaperedBoxForm({
                name: block.name,
                label,
                widthMm,
                heightMm,
                bottomDepthMm,
                topDepthMm,
                radiusMm,
                baseY,
                centerZ,
                dynamics,
                massKg,
              });
            } else {
              const widthMm = positiveLengthMm(props.width ?? { value: 260, dimension: 'length' }, `${block.name}.width`);
              const heightMm = positiveLengthMm(props.height ?? { value: 190, dimension: 'length' }, `${block.name}.height`);
              const depthMm = positiveLengthMm(props.depth ?? { value: 16, dimension: 'length' }, `${block.name}.depth`);
              const radiusMm =
                props.radius !== undefined
                  ? nonNegativeLengthMm(props.radius, `${block.name}.radius`)
                  : 10;
              const form = generateRoundedBoxForm({
                name: block.name,
                label,
                widthMm,
                heightMm,
                depthMm,
                radiusMm,
                baseY,
                centerZ,
                dynamics,
                massKg,
              });
              if (props.source !== undefined) {
                form.externalAsset = { vfsPath: String(props.source), format: 'stl' };
              }
              forms[block.name] = form;
            }
          }
          state.extensions.mannequin = {
            ...(state.extensions.mannequin ?? {}),
            forms,
          };
        },
      },
      ctx,
    );

    // 3. Register `mannequin_drape` fixture kind
    ctx.lunar.registerFixtureKind(
      {
        kind: 'mannequin_drape',
        domain: 'mannequin',
        allowedTargets: ['mannequin_surface', 'shoulder_line', 'waist_line'],
      },
      ctx,
    );

    // 3b. Register built-in Stage-A `ArrangementStrategy` plugins via Cordis effect registry
    ctx.lunar.registerArrangementStrategy(
      {
        id: 'capelet-shoulder-drape@1',
        label: 'Capelet Shoulder Cone Drape',
        domain: 'apparel',
        priority: 45,
        matches: (arg) =>
          Object.keys(arg.mannequins).length > 0 &&
          Object.values(arg.ir.panels).some(
            (p) => p.layer === 'capelet_front' || p.layer === 'capelet_back',
          ),
        arrange: (arg) => {
          const meshes = buildCapeletShoulderDrapeMeshes(
            arg.ir,
            arg.mannequins as Record<string, CompiledMannequin>,
            arg.simMeshes,
          );
          return meshes ? { arrangementMode: 'mannequin-wrap', panelMeshes: meshes } : null;
        },
      },
      ctx,
    );
    ctx.lunar.registerArrangementStrategy(
      {
        id: 'mannequin-wrap@1',
        label: 'Parametric Mannequin Wrap',
        domain: 'apparel',
        priority: 30,
        matches: (arg) => Object.keys(arg.mannequins).length > 0,
        arrange: (arg) => ({
          arrangementMode: 'mannequin-wrap',
          panelMeshes: buildScenePanelMeshes(
            arg.ir,
            arg.mannequins as Record<string, CompiledMannequin>,
            arg.simMeshes,
          ),
        }),
      },
      ctx,
    );
    ctx.lunar.registerArrangementStrategy(
      {
        id: 'seam-graph-bag-fold@1',
        label: 'Generic SeamGraph 3D Bag Fold',
        domain: 'leather',
        priority: 20,
        matches: (arg) =>
          Object.keys(arg.mannequins).length === 0 && arg.preferences.bagArrangement === '3d',
        arrange: (arg) => {
          const folded = buildSeamGraphFoldedMeshes(
            arg.ir,
            arg.simMeshes,
            arg.supportForms,
            { strapPosture: arg.preferences.strapPosture },
          );
          return folded ? { arrangementMode: 'seam-graph-fold', panelMeshes: folded } : null;
        },
      },
      ctx,
    );
    ctx.lunar.registerArrangementStrategy(
      {
        id: 'flat-tabletop@1',
        label: 'Flat 2D Tabletop Sheet',
        domain: 'core',
        priority: 0,
        matches: () => true,
        arrange: (arg) => ({
          arrangementMode: 'flat-sheet',
          panelMeshes: buildScenePanelMeshes(arg.ir, {}, arg.simMeshes),
        }),
      },
      ctx,
    );

    // 4. Mount `/scene` virtual directory exposing mannequins, support forms, placements,
    //    collision/strain/fit/seam audits, and canonical `solver-ir.json`
    ctx.vfs.mount(
      '/scene',
      new VirtualComputedMount(() => {
        const ir = ctx.lunar.getActiveIr();
        const solver = ctx.lunar.getSolver();
        const files: Record<string, string> = {
          'physics-status.json':
            JSON.stringify(
              solver?.status ?? {
                solverId: 'none',
                ready: false,
                mode: 'stub',
                note: 'No physics solver plugin mounted.',
              },
              null,
              2,
            ) + '\n',
        };
        if (!ir) return files;

        const bodies = this.getMannequins();
        const forms = this.getActiveSupportForms();
        const panelMeshes = this.getPanelMeshes();
        const collisionAudit = this.getCollisionAudit();
        const strainAudit = this.getStrainAudit();
        const fitAudit = this.getFitAudit();
        const seamAudit = this.getSeamAudit();
        const solverIr = this.getSolverIr();

        files['placements.json'] =
          JSON.stringify(
            {
              arrangementMode: this.cachedArrangementMode,
              arrangementStrategyId: this.cachedArrangementStrategyId,
              panels: panelMeshes.map((m) => ({
                panelName: m.panelName,
                partName: m.partName,
                materialName: m.materialName,
                mesherId: m.mesherId ?? 'scanline-fallback',
                vertexCount: m.positions.length / 3,
                triangleCount: m.indices.length / 3,
                dartSlitCount: m.dartSlits?.length ?? 0,
                centerMeters: m.center,
              })),
            },
            null,
            2,
          ) + '\n';

        files['arrangement.json'] =
          JSON.stringify(
            this.externalArrangement ??
              exportArrangementSpecSnapshot(
                this.cachedArrangementStrategyId,
                this.cachedArrangementMode,
                panelMeshes,
              ),
            null,
            2,
          ) + '\n';

        if (collisionAudit) {
          files['collision-audit.json'] = JSON.stringify(collisionAudit, null, 2) + '\n';
        }
        if (strainAudit) {
          files['strain-audit.json'] = JSON.stringify(strainAudit, null, 2) + '\n';
        }
        if (fitAudit) {
          files['fit-audit.json'] = JSON.stringify(fitAudit, null, 2) + '\n';
        }
        if (seamAudit) {
          files['seam-audit.json'] = JSON.stringify(seamAudit, null, 2) + '\n';
        }
        if (solverIr) {
          // Compact summary + full arrays for external Warp / DiffCloth / C-IPC bridges
          files['solver-ir.json'] = JSON.stringify(solverIr, null, 2) + '\n';
        }

        for (const [bodyName, body] of Object.entries(bodies)) {
          files[`mannequins/${bodyName}.json`] =
            JSON.stringify(
              {
                name: body.name,
                preset: body.preset,
                label: body.label,
                sourceMode: body.sourceMode,
                externalAsset: body.externalAsset ?? null,
                measurementsMm: body.measurementsMm,
                vertexCount: body.mesh.positions.length / 3,
                triangleCount: body.mesh.indices.length / 3,
                colliderBounds: body.colliderProxy.bounds,
              },
              null,
              2,
            ) + '\n';
          files[`mannequins/${bodyName}.landmarks.json`] =
            JSON.stringify(body.landmarks, null, 2) + '\n';
        }

        for (const form of forms) {
          files[`forms/${form.name}.json`] =
            JSON.stringify(
              {
                name: form.name,
                label: form.label,
                kind: form.kind,
                sourceMode: form.sourceMode,
                dimensionsMm: form.dimensionsMm,
                externalAsset: form.externalAsset ?? null,
                collider: form.collider,
              },
              null,
              2,
            ) + '\n';
        }
        return files;
      }),
      ctx,
    );
  }

  getStateVersion(): number {
    return this.stateVersion;
  }

  getStateSignature(): string {
    return (
      `mq${this.instanceId}:v${this.stateVersion}:` +
      `${this.supportFormModeOverride ?? 'auto'}:${this.bagArrangement}:${this.strapPostureOverride ?? 'auto'}:` +
      `${this.presetOverride ?? 'default'}:${hashCanonicalJson(this.measurementOverrides).slice(0, 12)}:` +
      `${this.customStlForm?.name ?? 'none'}:${this.externalArrangement ? hashCanonicalJson(this.externalArrangement).slice(0, 12) : 'none'}`
    );
  }

  getBagArrangement(): BagArrangementPreference {
    return this.bagArrangement;
  }

  setBagArrangement(mode: BagArrangementPreference): void {
    if (this.bagArrangement === mode) return;
    this.bagArrangement = mode;
    this.stateVersion += 1;
    this.invalidateCaches();
  }

  hasBagStrap(): boolean {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir || Object.keys(this.getMannequins()).length > 0) return false;
    return detectBagStraps(ir).length > 0;
  }

  getStrapPostureOverride(): StrapPosture | null {
    return this.strapPostureOverride;
  }

  getStrapPosture(): StrapPosture {
    if (this.strapPostureOverride) return this.strapPostureOverride;
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) return 'rest';
    const straps = detectBagStraps(ir);
    return straps.some((s) => s.fixtureEnabled) ? 'hang' : 'rest';
  }

  setStrapPosture(posture: StrapPosture): void {
    if (this.getStrapPosture() === posture && this.strapPostureOverride === posture) return;
    this.strapPostureOverride = posture;
    this.stateVersion += 1;
    this.invalidateCaches();
  }

  resetStrapPostureAuto(): void {
    if (this.strapPostureOverride === null) return;
    this.strapPostureOverride = null;
    this.stateVersion += 1;
    this.invalidateCaches();
  }

  getSupportFormModeOverride(): SupportFormMode | null {
    return this.supportFormModeOverride;
  }

  getSupportFormMode(): SupportFormMode {
    if (this.supportFormModeOverride) return this.supportFormModeOverride;
    const compiled = this.getCompiledSupportForms();
    if (compiled.length === 0) return 'off';
    return compiled.some((f) => f.dynamics === 'dynamic') ? 'dynamic' : 'static';
  }

  setSupportFormMode(mode: SupportFormMode): void {
    if (this.supportFormModeOverride === mode) return;
    this.supportFormModeOverride = mode;
    this.stateVersion += 1;
    this.invalidateCaches();
  }

  resetSupportFormModeAuto(): void {
    if (this.supportFormModeOverride === null) return;
    this.supportFormModeOverride = null;
    this.stateVersion += 1;
    this.invalidateCaches();
  }

  isSupportFormsEnabled(): boolean {
    return this.getSupportFormMode() !== 'off';
  }

  setSupportFormsEnabled(enabled: boolean): void {
    const nextMode: SupportFormMode = enabled
      ? this.getCompiledSupportForms().some((f) => f.dynamics === 'dynamic')
        ? 'dynamic'
        : 'static'
      : 'off';
    if (this.getSupportFormMode() === nextMode && this.supportFormModeOverride === nextMode) return;
    this.supportFormModeOverride = enabled ? null : 'off';
    this.stateVersion += 1;
    this.invalidateCaches();
  }

  loadCustomStlForm(bytes: Uint8Array, fileName = 'custom_payload.stl'): CompiledSupportForm {
    const cleanName = fileName.replace(/\.stl$/i, '').replace(/[^a-zA-Z0-9_-]+/g, '_') || 'stl_form';
    const form = parseStlForm(bytes, {
      name: cleanName,
      vfsPath: `/assets/${fileName}`,
      label: `${cleanName} (STL)`,
      baseY: 0.01,
      dynamics: 'dynamic',
      massKg: 0.45,
    });
    this.customStlForm = form;
    this.supportFormModeOverride = null;
    this.stateVersion += 1;
    this.invalidateCaches();
    return form;
  }

  clearCustomStlForm(): void {
    if (!this.customStlForm) return;
    this.customStlForm = null;
    this.stateVersion += 1;
    this.invalidateCaches();
  }

  getCustomStlForm(): CompiledSupportForm | null {
    return this.customStlForm;
  }

  private invalidateCaches(): void {
    this.cachedPanelMeshes = [];
    this.cachedAudit = null;
    this.cachedStrain = null;
    this.cachedFit = null;
    this.cachedSolverBundle = null;
  }

  getDefaultPreset(): string | null {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) return null;
    const compiled =
      (ir.extensions.mannequin?.bodies as Record<string, CompiledMannequin> | undefined) ?? {};
    const first = Object.values(compiled)[0];
    return first?.preset ?? null;
  }

  getPresetOverride(): string | null {
    return this.presetOverride;
  }

  setPresetOverride(preset: string | null): void {
    const normalized = preset && MANNEQUIN_PRESETS[preset] ? preset : null;
    const defaultPreset = this.getDefaultPreset();
    const effective = normalized && normalized === defaultPreset ? null : normalized;
    const hadMeasOverrides = Object.keys(this.measurementOverrides).length > 0;
    if (this.presetOverride === effective && !hadMeasOverrides) return;
    this.presetOverride = effective;
    this.measurementOverrides = {};
    this.cachedOverriddenBodies = null;
    this.cachedOverriddenKey = '';
    this.stateVersion += 1;
    this.invalidateCaches();
  }

  resetPresetOverride(): void {
    this.setPresetOverride(null);
  }

  getMeasurementOverrides(): Partial<MannequinMeasurementsMm> {
    return { ...this.measurementOverrides };
  }

  setMeasurementOverrides(patch: Partial<MannequinMeasurementsMm>): void {
    const next: Partial<MannequinMeasurementsMm> = { ...this.measurementOverrides };
    for (const [k, v] of Object.entries(patch) as Array<[keyof MannequinMeasurementsMm, number | undefined]>) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
        next[k] = v;
      } else {
        delete next[k];
      }
    }
    this.measurementOverrides = next;
    this.cachedOverriddenBodies = null;
    this.cachedOverriddenKey = '';
    this.stateVersion += 1;
    this.invalidateCaches();
  }

  resetMeasurementOverrides(): void {
    if (Object.keys(this.measurementOverrides).length === 0) return;
    this.measurementOverrides = {};
    this.cachedOverriddenBodies = null;
    this.cachedOverriddenKey = '';
    this.stateVersion += 1;
    this.invalidateCaches();
  }

  hasCustomBodyOverrides(): boolean {
    return (
      this.presetOverride !== null || Object.keys(this.measurementOverrides).length > 0
    );
  }

  listPresets() {
    return Object.entries(MANNEQUIN_PRESETS).map(([id, p]) => ({
      id,
      label: p.label,
      measurementsMm: p.measurements,
    }));
  }

  applyOverridesToBodies(
    compiled: Record<string, CompiledMannequin>,
  ): Record<string, CompiledMannequin> {
    const hasMeasOverrides = Object.keys(this.measurementOverrides).length > 0;
    if ((!this.presetOverride && !hasMeasOverrides) || Object.keys(compiled).length === 0) {
      return compiled;
    }
    const overridden: Record<string, CompiledMannequin> = {};
    for (const [bodyName, base] of Object.entries(compiled)) {
      const targetPreset = this.presetOverride ?? base.preset;
      overridden[bodyName] = generateParametricMannequin({
        name: base.name,
        preset: targetPreset,
        overrides: this.measurementOverrides,
        externalAsset: base.externalAsset,
        arms: Boolean(base.colliderProxy.arms && base.colliderProxy.arms.length > 0),
        legs: Boolean(base.colliderProxy.legs && base.colliderProxy.legs.length > 0),
      });
    }
    return overridden;
  }

  getMannequins(): Record<string, CompiledMannequin> {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) return {};
    const compiled =
      (ir.extensions.mannequin?.bodies as Record<string, CompiledMannequin> | undefined) ?? {};
    const hasMeasOverrides = Object.keys(this.measurementOverrides).length > 0;
    if ((!this.presetOverride && !hasMeasOverrides) || Object.keys(compiled).length === 0) {
      return compiled;
    }
    const cacheKey = `${this.presetOverride ?? '__default__'}|${JSON.stringify(this.measurementOverrides)}`;
    if (
      this.cachedOverriddenIr === ir &&
      this.cachedOverriddenKey === cacheKey &&
      this.cachedOverriddenBodies
    ) {
      return this.cachedOverriddenBodies;
    }
    const overridden = this.applyOverridesToBodies(compiled);
    this.cachedOverriddenIr = ir;
    this.cachedOverriddenKey = cacheKey;
    this.cachedOverriddenBodies = overridden;
    return overridden;
  }

  getPrimaryMannequin(): CompiledMannequin | null {
    const bodies = Object.values(this.getMannequins());
    return bodies[0] ?? null;
  }

  getCompiledSupportForms(): CompiledSupportForm[] {
    const ir = this.ctx.lunar.getActiveIr();
    const compiled = Object.values(
      (ir?.extensions.mannequin?.forms as Record<string, CompiledSupportForm> | undefined) ?? {},
    );
    return this.customStlForm ? [this.customStlForm, ...compiled] : compiled;
  }

  getActiveSupportForms(): CompiledSupportForm[] {
    const mode = this.getSupportFormMode();
    if (mode === 'off') return [];
    const compiled = this.getCompiledSupportForms();
    const liftY =
      this.bagArrangement === '3d' && this.hasBagStrap() && this.getStrapPosture() === 'hang'
        ? HANG_SUSPENSION_LIFT_M
        : 0;
    const dynOverride: SupportFormDynamicsMode = mode;
    return compiled.map((f) =>
      transformSupportForm(f, { dyM: liftY, dynamicsOverride: dynOverride }),
    );
  }

  getArrangementMode(): 'mannequin-wrap' | 'seam-graph-fold' | 'flat-sheet' {
    this.getPanelMeshes();
    return this.cachedArrangementMode;
  }

  getActiveArrangementStrategyId(): string {
    this.getPanelMeshes();
    return this.cachedArrangementStrategyId;
  }

  setExternalArrangement(spec: ExternalArrangementSpec | null): void {
    this.externalArrangement = spec;
    this.stateVersion += 1;
    this.invalidateCaches();
  }

  getExternalArrangement(): ExternalArrangementSpec | null {
    return this.externalArrangement;
  }

  loadArrangementJson(jsonText: string): ExternalArrangementSpec {
    const parsed = JSON.parse(jsonText) as ExternalArrangementSpec;
    if (
      !parsed ||
      parsed.schemaVersion !== 'lunarstitch.arrangement/1' ||
      !parsed.panels ||
      typeof parsed.panels !== 'object'
    ) {
      throw new Error(
        'Invalid /scene/arrangement.json: expected schemaVersion "lunarstitch.arrangement/1" and panels map.',
      );
    }
    this.setExternalArrangement(parsed);
    return parsed;
  }

  getPanelMeshes(): PanelMesh3D[] {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) return [];
    const mesher = this.ctx.lunar.getMesher();
    const simMeshes = mesher ? mesher.meshIr(ir) : null;
    const effectiveStrapPosture = this.getStrapPosture();
    const effectiveFormMode = this.getSupportFormMode();
    const strategyKeys = this.ctx.lunar
      .listArrangementStrategies()
      .map((s) => `${s.id}@${s.priority}`)
      .join(',');
    const meshSignature =
      `${this.stateVersion}:${this.bagArrangement}:${effectiveStrapPosture}:${effectiveFormMode}:` +
      `${this.externalArrangement ? 'ext' : strategyKeys}:` +
      (simMeshes
        ? Object.values(simMeshes)
            .map(
              (m) =>
                `${m.mesherId}:${m.panelName}:${m.quality.vertexCount}:${m.quality.triangleCount}:${m.quality.dartSlitCount}:${m.targetSpacingMm}`,
            )
            .join('|')
        : 'scanline-fallback');

    if (
      this.cachedAuditIr === ir &&
      this.cachedMeshSignature === meshSignature &&
      this.cachedPanelMeshes.length > 0
    ) {
      return this.cachedPanelMeshes;
    }

    const mannequins = this.getMannequins();
    const activeForms = this.getActiveSupportForms();

    let panelMeshes: PanelMesh3D[] | null = null;
    let mode: 'mannequin-wrap' | 'seam-graph-fold' | 'flat-sheet' = 'flat-sheet';
    let strategyId = 'flat-tabletop@1';

    if (this.externalArrangement) {
      panelMeshes = applyExternalArrangementSpec(ir, this.externalArrangement, simMeshes);
      mode = this.externalArrangement.arrangementMode ?? 'flat-sheet';
      strategyId = this.externalArrangement.strategyId ?? 'external-arrangement@1';
    } else {
      const argCtx = {
        ir,
        simMeshes,
        mannequins,
        supportForms: activeForms,
        preferences: {
          bagArrangement: this.bagArrangement,
          strapPosture: effectiveStrapPosture,
        },
      };
      for (const strategy of this.ctx.lunar.listArrangementStrategies()) {
        if (!strategy.matches(argCtx)) continue;
        const result = strategy.arrange(argCtx);
        if (result && result.panelMeshes.length > 0) {
          panelMeshes = result.panelMeshes;
          mode = result.arrangementMode;
          strategyId = strategy.id;
          break;
        }
      }
      if (!panelMeshes) {
        panelMeshes = buildScenePanelMeshes(ir, {}, simMeshes);
        mode = 'flat-sheet';
        strategyId = 'flat-tabletop@1';
      }
    }

    this.cachedAuditIr = ir;
    this.cachedMeshSignature = meshSignature;
    this.cachedPanelMeshes = panelMeshes;
    this.cachedArrangementMode = mode;
    this.cachedArrangementStrategyId = strategyId;
    this.cachedSimMeshes = simMeshes;
    this.cachedAudit = null;
    this.cachedStrain = null;
    this.cachedFit = null;
    this.cachedSolverBundle = null;
    return this.cachedPanelMeshes;
  }

  getCollisionAudit(): SceneCollisionAudit | null {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) return null;
    const meshes = this.getPanelMeshes();
    if (this.cachedAuditIr === ir && this.cachedAudit) {
      return this.cachedAudit;
    }
    const mannequin = this.getPrimaryMannequin();
    if (mannequin) {
      this.cachedAudit = auditMannequinCollisions(mannequin, meshes);
      return this.cachedAudit;
    }
    const forms = this.getActiveSupportForms();
    if (forms.length > 0 && this.cachedArrangementMode === 'seam-graph-fold') {
      this.cachedAudit = auditSupportFormCollisions(forms, meshes);
      return this.cachedAudit;
    }
    return null;
  }

  getStrainFields(): Record<string, PanelStrainField> {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) return {};
    const meshes = this.getPanelMeshes();
    if (this.cachedAuditIr === ir && this.cachedStrain) {
      return this.cachedStrain.fields;
    }
    this.cachedStrain = computePanelStrainFields(meshes);
    return this.cachedStrain.fields;
  }

  getStrainAudit(): SceneStrainAudit | null {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) return null;
    this.getStrainFields();
    return this.cachedStrain?.audit ?? null;
  }

  getFitAudit(): SceneFitAudit | null {
    const ir = this.ctx.lunar.getActiveIr();
    const mannequin = this.getPrimaryMannequin();
    if (!ir || !mannequin) return null;
    this.getPanelMeshes();
    if (this.cachedAuditIr === ir && this.cachedFit) {
      return this.cachedFit;
    }
    this.cachedFit = auditMannequinFit(ir, mannequin);
    return this.cachedFit;
  }

  private ensureSolverBundle(): { solverIr: SolverIR; seamAudit: SceneSeamAudit } | null {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) return null;
    const panelMeshes = this.getPanelMeshes();
    if (this.cachedAuditIr === ir && this.cachedSolverBundle) {
      return this.cachedSolverBundle;
    }
    this.cachedSolverBundle = buildSolverIrAndSeamAudit({
      ir,
      panelMeshes,
      simMeshes: this.cachedSimMeshes,
      arrangementMode: this.cachedArrangementMode,
      mannequinNames: Object.keys(this.getMannequins()),
      supportForms: this.getActiveSupportForms(),
      strapPosture: this.hasBagStrap() ? this.getStrapPosture() : undefined,
    });
    return this.cachedSolverBundle;
  }

  getSolverIr(): SolverIR | null {
    return this.ensureSolverBundle()?.solverIr ?? null;
  }

  getSeamAudit(): SceneSeamAudit | null {
    return this.ensureSolverBundle()?.seamAudit ?? null;
  }
}

function extractMeasurementOverrides(
  props: Record<string, ResolvedPropertyValue>,
  blockName: string,
): Partial<MannequinMeasurementsMm> {
  const mapping: Array<[string, keyof MannequinMeasurementsMm]> = [
    ['height', 'height'],
    ['withers_height', 'height'],
    ['bust', 'bust'],
    ['chest', 'bust'],
    ['underbust', 'underbust'],
    ['waist', 'waist'],
    ['high_hip', 'highHip'],
    ['hip', 'hip'],
    ['shoulder_width', 'shoulderWidth'],
    ['neck', 'neck'],
    ['torso_length', 'torsoLength'],
    ['back_length', 'torsoLength'],
    ['waist_to_hip', 'waistToHip'],
    ['arm_length', 'armLength'],
  ];
  const out: Partial<MannequinMeasurementsMm> = {};
  for (const [dslKey, field] of mapping) {
    if (props[dslKey] !== undefined) {
      out[field] = positiveLengthMm(props[dslKey], `${blockName}.${dslKey}`);
    }
  }
  return out;
}

export const name = 'lunarstitch-mannequin';
export const inject = ['vfs', 'lunar'] as const;

export function apply(ctx: Context): void {
  new MannequinService(ctx);
}

export * from './parametric.ts';
export * from './rig.ts';
export * from './canine.ts';
export * from './placement.ts';
export * from './bag-arrangement.ts';
export * from './arrangement-strategies.ts';
export * from './forms.ts';
export * from './sdf.ts';
export * from './solver-ir.ts';
export * from './collision.ts';
export * from './strain.ts';
