import { Context, Service } from '@deepseek-ai/cordis';
import {
  positiveLengthMm,
  type PanelMesh3D,
  type ResolvedPropertyValue,
} from '@lunarstitch/core';
import { VirtualComputedMount } from '@lunarstitch/vfs';
import { auditMannequinCollisions, type SceneCollisionAudit } from './collision.ts';
import {
  generateParametricMannequin,
  MANNEQUIN_PRESETS,
  type CompiledMannequin,
  type MannequinMeasurementsMm,
} from './parametric.ts';
import { buildScenePanelMeshes } from './placement.ts';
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

export class MannequinService extends Service {
  static inject = ['vfs', 'lunar'];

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
            bodies[block.name] = generateParametricMannequin({
              name: block.name,
              preset,
              overrides,
              externalAsset,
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

    // 2. Register `mannequin_drape` fixture kind
    ctx.lunar.registerFixtureKind(
      {
        kind: 'mannequin_drape',
        domain: 'mannequin',
        allowedTargets: ['mannequin_surface', 'shoulder_line', 'waist_line'],
      },
      ctx,
    );

    // 3. Mount `/scene` virtual directory exposing mannequin, landmarks, 3D placements & solver status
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
        const panelMeshes = this.getPanelMeshes();
        const collisionAudit = this.getCollisionAudit();
        const strainAudit = this.getStrainAudit();
        const fitAudit = this.getFitAudit();
        files['placements.json'] =
          JSON.stringify(
            panelMeshes.map((m) => ({
              panelName: m.panelName,
              partName: m.partName,
              materialName: m.materialName,
              mesherId: m.mesherId ?? 'scanline-fallback',
              vertexCount: m.positions.length / 3,
              triangleCount: m.indices.length / 3,
              dartSlitCount: m.dartSlits?.length ?? 0,
              centerMeters: m.center,
            })),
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
        return files;
      }),
      ctx,
    );
  }

  listPresets() {
    return Object.entries(MANNEQUIN_PRESETS).map(([id, p]) => ({
      id,
      label: p.label,
      measurementsMm: p.measurements,
    }));
  }

  getMannequins(): Record<string, CompiledMannequin> {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) return {};
    return (
      (ir.extensions.mannequin?.bodies as Record<string, CompiledMannequin> | undefined) ?? {}
    );
  }

  getPrimaryMannequin(): CompiledMannequin | null {
    const bodies = Object.values(this.getMannequins());
    return bodies[0] ?? null;
  }

  private cachedAuditIr: unknown = null;
  private cachedMeshSignature = '';
  private cachedPanelMeshes: PanelMesh3D[] = [];
  private cachedAudit: SceneCollisionAudit | null = null;
  private cachedStrain: { fields: Record<string, PanelStrainField>; audit: SceneStrainAudit } | null =
    null;
  private cachedFit: SceneFitAudit | null = null;

  getPanelMeshes(): PanelMesh3D[] {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) return [];
    const mesher = this.ctx.lunar.getMesher();
    const simMeshes = mesher ? mesher.meshIr(ir) : null;
    const meshSignature = simMeshes
      ? Object.values(simMeshes)
          .map(
            (m) =>
              `${m.mesherId}:${m.panelName}:${m.quality.vertexCount}:${m.quality.triangleCount}:${m.quality.dartSlitCount}:${m.targetSpacingMm}`,
          )
          .join('|')
      : 'scanline-fallback';

    if (
      this.cachedAuditIr === ir &&
      this.cachedMeshSignature === meshSignature &&
      this.cachedPanelMeshes.length > 0
    ) {
      return this.cachedPanelMeshes;
    }
    this.cachedAuditIr = ir;
    this.cachedMeshSignature = meshSignature;
    this.cachedPanelMeshes = buildScenePanelMeshes(ir, this.getMannequins(), simMeshes);
    this.cachedAudit = null;
    this.cachedStrain = null;
    this.cachedFit = null;
    return this.cachedPanelMeshes;
  }

  getCollisionAudit(): SceneCollisionAudit | null {
    const ir = this.ctx.lunar.getActiveIr();
    const mannequin = this.getPrimaryMannequin();
    if (!ir || !mannequin) return null;
    const meshes = this.getPanelMeshes();
    if (this.cachedAuditIr === ir && this.cachedAudit) {
      return this.cachedAudit;
    }
    this.cachedAudit = auditMannequinCollisions(mannequin, meshes);
    return this.cachedAudit;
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
}

function extractMeasurementOverrides(
  props: Record<string, ResolvedPropertyValue>,
  blockName: string,
): Partial<MannequinMeasurementsMm> {
  const mapping: Array<[string, keyof MannequinMeasurementsMm]> = [
    ['height', 'height'],
    ['bust', 'bust'],
    ['chest', 'bust'],
    ['underbust', 'underbust'],
    ['waist', 'waist'],
    ['high_hip', 'highHip'],
    ['hip', 'hip'],
    ['shoulder_width', 'shoulderWidth'],
    ['neck', 'neck'],
    ['torso_length', 'torsoLength'],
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
export * from './placement.ts';
export * from './collision.ts';
export * from './strain.ts';
