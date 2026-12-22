import {
  createEmptyEmbellishmentState,
  type EmbellishmentState,
} from '@lunarstitch/plugin-embellishment';
import type {
  MannequinArmMode,
  MannequinLegMode,
  MannequinMeasurementsMm,
} from '@lunarstitch/plugin-mannequin';
import {
  createEmptyDraftOverrides,
  type PatternDraftOverrides,
} from '@lunarstitch/plugin-pattern-editor';
import {
  parseProjectorNestState,
  PROJECTOR_NEST_SCHEMA,
  type ProjectorNestState,
} from '@lunarstitch/plugin-projector';

export interface LunarProjectBundle {
  schemaVersion: 'lunarstitch.project-bundle/1';
  savedAt: string;
  exampleId: string;
  projectLabel: string;
  source: string;
  mannequinPreset: string | null;
  mannequinMeasurements: Partial<MannequinMeasurementsMm>;
  armDisplayMode: MannequinArmMode;
  legDisplayMode?: MannequinLegMode;
  patternDraftOverrides: PatternDraftOverrides;
  embellishments?: EmbellishmentState;
  projectorNest?: ProjectorNestState;
  thumbnailDataUrl?: string;
  thumbnail2dDataUrl?: string;
}

export function serializeProjectBundle(input: Omit<LunarProjectBundle, 'schemaVersion' | 'savedAt'>): string {
  const bundle: LunarProjectBundle = {
    schemaVersion: 'lunarstitch.project-bundle/1',
    savedAt: new Date().toISOString(),
    ...input,
  };
  return JSON.stringify(bundle, null, 2) + '\n';
}

export function parseProjectBundle(rawText: string): LunarProjectBundle {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Invalid project file: expected JSON (.lunarstitch.json).');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid project bundle object.');
  }
  const obj = parsed as Partial<LunarProjectBundle>;
  if (obj.schemaVersion !== 'lunarstitch.project-bundle/1') {
    throw new Error(`Unsupported project bundle schema: '${String(obj.schemaVersion ?? 'missing')}'`);
  }
  if (typeof obj.source !== 'string' || !obj.source.trim()) {
    throw new Error('Project bundle is missing .lunar pattern source.');
  }
  const rawOv = obj.patternDraftOverrides;
  const patternDraftOverrides: PatternDraftOverrides =
    rawOv &&
    typeof rawOv === 'object' &&
    rawOv.schemaVersion === 'lunarstitch.pattern-draft/1' &&
    rawOv.panels &&
    typeof rawOv.panels === 'object'
      ? rawOv
      : createEmptyDraftOverrides();

  const armDisplayMode: MannequinArmMode =
    obj.armDisplayMode === 'half' || obj.armDisplayMode === 'full' ? obj.armDisplayMode : 'off';
  const legDisplayMode: MannequinLegMode =
    obj.legDisplayMode === 'half'
      ? 'half'
      : obj.legDisplayMode === 'full' || (obj.legDisplayMode as string) === 'trouser'
        ? 'full'
        : 'off';

  const rawEmb = obj.embellishments;
  const embellishments: EmbellishmentState =
    rawEmb &&
    typeof rawEmb === 'object' &&
    rawEmb.schemaVersion === 'lunarstitch.embellishments/1' &&
    Array.isArray(rawEmb.placements)
      ? {
          schemaVersion: 'lunarstitch.embellishments/1',
          placements: rawEmb.placements,
          customAssets:
            rawEmb.customAssets && typeof rawEmb.customAssets === 'object'
              ? rawEmb.customAssets
              : {},
        }
      : createEmptyEmbellishmentState();

  const rawProj = obj.projectorNest;
  const projectorNest: ProjectorNestState | undefined =
    rawProj &&
    typeof rawProj === 'object' &&
    rawProj.schemaVersion === PROJECTOR_NEST_SCHEMA
      ? parseProjectorNestState(JSON.stringify(rawProj))
      : undefined;

  const thumbnailDataUrl =
    typeof obj.thumbnailDataUrl === 'string' && obj.thumbnailDataUrl.startsWith('data:image/')
      ? obj.thumbnailDataUrl
      : undefined;
  const thumbnail2dDataUrl =
    typeof obj.thumbnail2dDataUrl === 'string' && obj.thumbnail2dDataUrl.startsWith('data:image/')
      ? obj.thumbnail2dDataUrl
      : undefined;

  return {
    schemaVersion: 'lunarstitch.project-bundle/1',
    savedAt: typeof obj.savedAt === 'string' ? obj.savedAt : new Date().toISOString(),
    exampleId: typeof obj.exampleId === 'string' && obj.exampleId ? obj.exampleId : 'custom',
    projectLabel:
      typeof obj.projectLabel === 'string' && obj.projectLabel
        ? obj.projectLabel
        : 'Imported Project',
    source: obj.source,
    mannequinPreset: typeof obj.mannequinPreset === 'string' ? obj.mannequinPreset : null,
    mannequinMeasurements:
      obj.mannequinMeasurements && typeof obj.mannequinMeasurements === 'object'
        ? obj.mannequinMeasurements
        : {},
    armDisplayMode,
    legDisplayMode,
    patternDraftOverrides,
    embellishments,
    ...(projectorNest ? { projectorNest } : {}),
    ...(thumbnailDataUrl ? { thumbnailDataUrl } : {}),
    ...(thumbnail2dDataUrl ? { thumbnail2dDataUrl } : {}),
  };
}
