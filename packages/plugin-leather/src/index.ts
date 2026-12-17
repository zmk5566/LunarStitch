import type { Context } from '@deepseek-ai/cordis';
import {
  expectDimension,
  holePolygon,
  lengthMm,
  positiveLengthMm,
  scalarValue,
  type ExportLayerElement,
  type ResolvedPropertyValue,
} from '@lunarstitch/core';
import {
  estimateSaddleThread,
  planPairedHoles,
  type LeatherHoleTool,
  type PairedHolePlan,
  type PlannedHole,
} from './hole-planner.ts';
import { LEATHER_PROFILES, LEATHER_SURFACES } from './profiles.ts';

export const name = 'lunarstitch-leather';
export const inject = ['lunar'] as const;

export function apply(ctx: Context): void {
  // 1. Register leather material profiles & surface textures
  for (const surface of LEATHER_SURFACES) {
    ctx.lunar.registerSurface(surface, [], ctx);
  }
  for (const entry of LEATHER_PROFILES) {
    ctx.lunar.registerMaterialProfile(entry.profile, entry.aliases, ctx);
  }

  // 2. Register `hole` block compiler (leathercraft punch / pricking iron definitions)
  ctx.lunar.registerBlockCompiler(
    'hole',
    {
      phase: 'pre-panel',
      domain: 'leather',
      compile(blocks, state) {
        const holeTools: Record<string, LeatherHoleTool> = {};
        for (const block of blocks) {
          const props = block.properties;
          const shape = String(props.shape ?? '');
          if (shape !== 'round' && shape !== 'slot') {
            throw new Error(`hole ${block.name}.shape must be round or slot, got '${shape}'`);
          }
          const width = positiveLengthMm(props.width, `${block.name}.width`);
          const height =
            props.height !== undefined ? positiveLengthMm(props.height, `${block.name}.height`) : width;
          const angle =
            props.angle !== undefined ? expectDimension(props.angle, 'angle', `${block.name}.angle`) : 0;
          const operation = String(props.operation ?? 'punch');
          if (operation !== 'punch' && operation !== 'mark' && operation !== 'cut') {
            throw new Error(`hole ${block.name}.operation must be punch, mark, or cut`);
          }
          const teeth =
            props.teeth !== undefined ? scalarValue(props.teeth, `${block.name}.teeth`) : 1;
          if (!Number.isInteger(teeth) || teeth < 1) {
            throw new Error(`${block.name}.teeth must be a positive integer`);
          }
          holeTools[block.name] = {
            name: block.name,
            shape,
            width,
            height,
            angle,
            operation,
            teeth,
          };
        }
        state.extensions.leather = {
          ...(state.extensions.leather ?? {}),
          holeTools,
        };
      },
    },
    ctx,
  );

  // 3. Register `saddle` seam planner
  ctx.lunar.registerSeamPlanner(
    'saddle',
    ({ seamName, properties, pathA, pathB, materialA, materialB, threads, extensions }) => {
      const holeTools =
        (extensions.leather?.holeTools as Record<string, LeatherHoleTool> | undefined) ?? {};
      const threadName = String(properties.thread ?? '');
      const thread = threads[threadName];
      if (!thread) {
        throw new Error(`seam ${seamName}.thread references unknown '${threadName}'`);
      }
      const holeName = String(properties.hole ?? '');
      const holeTool = holeTools[holeName];
      if (!holeTool) {
        throw new Error(`seam ${seamName}.hole references unknown '${holeName}'`);
      }
      const construction = String(properties.construction ?? 'free');
      if (!['free', 'corner', 'lap', 'turned_inside'].includes(construction)) {
        throw new Error(`seam ${seamName}.construction invalid: '${construction}'`);
      }
      const constructionIntent = compileTurnedIntent(properties, construction, seamName);
      const pitch = positiveLengthMm(properties.pitch, `${seamName}.pitch`);
      const pitchModeRaw = String(properties.pitch_mode ?? 'fit');
      if (pitchModeRaw !== 'fit' && pitchModeRaw !== 'exact') {
        throw new Error(`seam ${seamName}.pitch_mode must be fit or exact`);
      }
      const endMargin = lengthMm(properties.end_margin, `${seamName}.end_margin`);
      const pitchTolerance =
        properties.pitch_tolerance !== undefined
          ? scalarValue(properties.pitch_tolerance, `${seamName}.pitch_tolerance`)
          : 0.2;

      const plan = planPairedHoles({
        pathA,
        pathB,
        pitch,
        pitchMode: pitchModeRaw,
        endMargin,
        holeTool,
        pitchTolerance,
      });
      const assembledThickness = materialA.thickness + materialB.thickness;
      const threadEstimate = estimateSaddleThread({
        plan,
        assembledThickness,
        threadDiameter: thread.diameter,
        tailEach: thread.tailEach,
      });

      return {
        name: seamName,
        type: 'saddle',
        craftDomain: 'leather',
        construction,
        pathA: pathA.name,
        pathB: pathB.name,
        thread: thread.name,
        assembledThickness,
        plan: plan as unknown as Record<string, unknown>,
        threadEstimate,
        withinTolerance: plan.withinTolerance,
        ...(constructionIntent ? { constructionIntent } : {}),
        metadata: { holeTool: holeTool.name, pitch, pitchMode: pitchModeRaw, endMargin },
      };
    },
    ctx,
  );

  // 4. Contribute `PUNCH` fabrication layer + `holes.json` bundle file
  ctx.lunar.registerExportLayer(
    {
      id: 'leather-punch',
      domain: 'leather',
      contribute(ir, panelNames, translationMm) {
        const holes: Array<PlannedHole & { seam: string }> = [];
        for (const seam of Object.values(ir.seams)) {
          if (seam.type !== 'saddle') continue;
          const plan = seam.plan as unknown as PairedHolePlan;
          for (const hole of [...(plan.holesA ?? []), ...(plan.holesB ?? [])]) {
            if (!panelNames.has(hole.panel)) continue;
            holes.push({
              ...hole,
              x: hole.x + translationMm.x,
              y: hole.y + translationMm.y,
              seam: seam.name,
            });
          }
        }
        if (holes.length === 0) return [];

        const elements: ExportLayerElement[] = holes.map((hole) => {
          const panel = ir.panels[hole.panel];
          const attrs = {
            'data-panel': hole.panel,
            'data-part': panel?.part ?? hole.panel,
            'data-material': panel?.material ?? '',
            'data-seam': hole.seam,
          };
          if (hole.shape === 'round') {
            return {
              id: hole.id,
              kind: 'circle',
              center: { x: hole.x, y: hole.y },
              radius: hole.width / 2,
              points: holePolygon(hole),
              attributes: attrs,
            };
          }
          return {
            id: hole.id,
            kind: 'polygon',
            points: holePolygon(hole),
            attributes: attrs,
          };
        });

        return [
          {
            layerId: 'PUNCH',
            stroke: '#dc2626',
            strokeWidth: 0.15,
            elements,
            extraFiles: [
              {
                fileName: 'holes.json',
                mediaType: 'application/json',
                content:
                  JSON.stringify(
                    {
                      schemaVersion: 'lunarstitch.fabrication-holes/2',
                      project: ir.project.name,
                      holeCount: holes.length,
                      holes,
                    },
                    null,
                    2,
                  ) + '\n',
              },
            ],
          },
        ];
      },
    },
    ctx,
  );
}

function compileTurnedIntent(
  properties: Record<string, ResolvedPropertyValue>,
  construction: string,
  seamName: string,
): Record<string, unknown> | null {
  const keys = [
    'seam_allowance',
    'join_face_a',
    'join_face_b',
    'allowance_side',
    'allowance_lay',
    'allowance_lay_toward',
    'finish',
  ];
  const declared = keys.filter((k) => properties[k] !== undefined);
  if (construction !== 'turned_inside') {
    if (declared.length > 0) {
      throw new Error(`${seamName}.${declared[0]} is only valid when construction = turned_inside`);
    }
    return null;
  }
  const missing = keys.filter((k) => properties[k] === undefined);
  if (missing.length > 0) {
    throw new Error(`turned-inside seam '${seamName}' requires ${missing.join(', ')}`);
  }
  const seamAllowance = positiveLengthMm(properties.seam_allowance, `${seamName}.seam_allowance`);
  return {
    version: 1,
    joinFaces: {
      pathA: String(properties.join_face_a),
      pathB: String(properties.join_face_b),
    },
    allowance: {
      pathA: seamAllowance,
      pathB: seamAllowance,
      side: String(properties.allowance_side),
      lay: String(properties.allowance_lay),
      layToward: String(properties.allowance_lay_toward) === 'path_a' ? 'pathA' : 'pathB',
    },
    finish: String(properties.finish),
  };
}

export * from './profiles.ts';
export * from './hole-planner.ts';
