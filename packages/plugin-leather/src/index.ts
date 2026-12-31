import type { Context } from '@deepseek-ai/cordis';
import {
  expectDimension,
  holePolygon,
  lengthMm,
  pointAtDistance,
  polylineMetrics,
  positiveLengthMm,
  scalarValue,
  type ExportLayerContribution,
  type ExportLayerElement,
  type Point2D,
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
        metadata: { holeTool: holeTool.name, pitch, pitchMode: pitchModeRaw, endMargin, pitchTolerance },
      };
    },
    ctx,
  );

  // 3a. Post-draft IR transformer (priority 20 > pattern-editor priority 10):
  // Re-plan leather saddle stitch holes & BOM whenever direct 2D draft overrides modify seam paths
  // so punch holes NEVER drift outside edited CUT contours or report stale tolerances.
  ctx.lunar.registerIrTransformer(
    {
      id: 'leather-post-draft-seam-replan',
      label: 'Post-Draft Leather Paired-Hole Re-Planner',
      domain: 'leather',
      priority: 20,
      transform: (ir) => {
        const holeTools =
          (ir.extensions.leather?.holeTools as Record<string, LeatherHoleTool> | undefined) ?? {};
        let replannedAny = false;
        for (const seam of Object.values(ir.seams)) {
          if (seam.type !== 'saddle') continue;
          const pathA = ir.paths[seam.pathA];
          const pathB = ir.paths[seam.pathB];
          const meta = seam.metadata ?? {};
          const holeTool = holeTools[String(meta.holeTool ?? '')];
          const thread = seam.thread ? ir.threads[seam.thread] : undefined;
          if (!pathA || !pathB || !holeTool || !thread) continue;

          const prevPlan = seam.plan as unknown as PairedHolePlan | undefined;
          const mA = polylineMetrics(pathA.points);
          const mB = polylineMetrics(pathB.points);
          const lenA = mA.length;
          const lenB = mB.length;
          const firstHoleA = prevPlan?.holesA?.[0];
          const firstHoleB = prevPlan?.holesB?.[0];
          const endMargin = Number(meta.endMargin ?? 0);
          const checkMarginA = prevPlan?.endMarginA ?? endMargin;
          const checkMarginB = prevPlan?.endMarginB ?? endMargin;
          const expectedFirstA = pointAtDistance(mA, Math.min(checkMarginA, mA.length * 0.5));
          const expectedFirstB = pointAtDistance(mB, Math.min(checkMarginB, mB.length * 0.5));
          const driftA = firstHoleA
            ? Math.hypot(firstHoleA.x - expectedFirstA.x, firstHoleA.y - expectedFirstA.y)
            : Infinity;
          const driftB = firstHoleB
            ? Math.hypot(firstHoleB.x - expectedFirstB.x, firstHoleB.y - expectedFirstB.y)
            : Infinity;

          if (
            prevPlan &&
            Math.abs(lenA - prevPlan.pathLengthA) <= 1e-3 &&
            Math.abs(lenB - prevPlan.pathLengthB) <= 1e-3 &&
            driftA <= 1e-2 &&
            driftB <= 1e-2
          ) {
            continue;
          }

          const pitch = Number(meta.pitch ?? 4);
          const pitchMode = meta.pitchMode === 'exact' ? 'exact' : 'fit';
          const pitchTolerance = Number(meta.pitchTolerance ?? 0.2);
          const nextPlan = planPairedHoles({
            pathA,
            pathB,
            pitch,
            pitchMode,
            endMargin,
            holeTool,
            pitchTolerance,
          });
          const nextThread = estimateSaddleThread({
            plan: nextPlan,
            assembledThickness: seam.assembledThickness,
            threadDiameter: thread.diameter,
            tailEach: thread.tailEach,
          });
          seam.plan = nextPlan as unknown as Record<string, unknown>;
          seam.withinTolerance = nextPlan.withinTolerance;
          seam.threadEstimate = nextThread;
          replannedAny = true;
        }

        if (replannedAny) {
          let holesTotal = 0;
          for (const seam of Object.values(ir.seams)) {
            const p = seam.plan as Partial<PairedHolePlan> | undefined;
            const seamHoles =
              typeof p?.totalHoleCount === 'number'
                ? p.totalHoleCount
                : (p?.holesA?.length ?? 0) + (p?.holesB?.length ?? 0);
            const holePairs =
              typeof p?.countPerPanel === 'number' ? p.countPerPanel : Math.floor(seamHoles / 2);
            holesTotal += seamHoles;
            const bomEntry = ir.bom.thread.find((t) => t.seam === seam.name);
            if (bomEntry && seam.threadEstimate) {
              bomEntry.lengthMm = seam.threadEstimate.length;
              bomEntry.segments = seam.threadEstimate.count;
              bomEntry.holePairs = holePairs;
              bomEntry.holesTotal = seamHoles;
            }
          }
          ir.bom.holesTotal = holesTotal;
        }
      },
    },
    ctx,
  );

  // 3b. Register first-class metal/coil `zipper` seam planner (e.g. #5 YKK Excella recessed top zipper strip)
  ctx.lunar.registerSeamPlanner(
    'zipper',
    ({ seamName, properties, pathA, pathB, materialA, materialB, threads }) => {
      const lenA = polylineMetrics(pathA.points).length;
      const lenB = polylineMetrics(pathB.points).length;
      const meanLen = (lenA + lenB) * 0.5;
      const gaugeMm =
        properties.gauge !== undefined
          ? positiveLengthMm(properties.gauge, `${seamName}.gauge`)
          : 5.0;
      const tapeWidthMm =
        properties.tape_width !== undefined
          ? positiveLengthMm(properties.tape_width, `${seamName}.tape_width`)
          : 12.0;
      const sliderFraction =
        properties.slider_fraction !== undefined
          ? Math.max(0.08, Math.min(0.92, scalarValue(properties.slider_fraction, `${seamName}.slider_fraction`)))
          : 0.72;
      const pitchMm =
        properties.pitch !== undefined
          ? positiveLengthMm(properties.pitch, `${seamName}.pitch`)
          : 3.5;
      const finishRaw = String(properties.finish ?? 'antique_brass').toLowerCase();
      const finishHex = /^#[0-9a-f]{6}$/i.test(finishRaw)
        ? finishRaw.toUpperCase()
        : finishRaw === 'gunmetal'
          ? '#4B5563'
          : finishRaw === 'nickel' || finishRaw === 'silver'
            ? '#CBD5E1'
            : '#C59A4B';
      const threadName = properties.thread !== undefined ? String(properties.thread) : undefined;
      const thread = threadName ? threads[threadName] : undefined;
      if (threadName && !thread) {
        throw new Error(`seam ${seamName}.thread references unknown '${threadName}'`);
      }
      const assembledThickness = materialA.thickness + materialB.thickness;
      const teethPitchMm = Math.max(2.2, gaugeMm * 0.58);
      const teethCount = Math.max(6, Math.round(meanLen / teethPitchMm));
      const stitchCount = Math.max(2, Math.round(meanLen / pitchMm)) * 2;
      const tails = (thread?.tailEach ?? 80) * 2;
      const stitchBody = meanLen * 2.2 + stitchCount * (materialA.thickness + 0.6);

      return {
        name: seamName,
        type: 'zipper',
        craftDomain: 'leather',
        construction: String(properties.construction ?? 'zipper_gusset'),
        pathA: pathA.name,
        pathB: pathB.name,
        ...(thread ? { thread: thread.name } : {}),
        assembledThickness,
        plan: {
          kind: 'zipper',
          gaugeMm,
          tapeWidthMm,
          teethPitchMm,
          teethCount,
          sliderFraction,
          finishHex,
          pitchMm,
          pathLengthA: lenA,
          pathLengthB: lenB,
          countPerPanel: stitchCount / 2,
          totalHoleCount: 0,
        },
        threadEstimate: {
          count: 2,
          length: stitchBody + tails,
          components: { stitchBody, tails },
          method: `#${Math.round(gaugeMm)} metal zipper tape twin-track stitch`,
        },
        withinTolerance: Math.abs(lenA - lenB) <= Math.max(2, meanLen * 0.03),
        metadata: { gaugeMm, tapeWidthMm, sliderFraction, finishHex, pitch: pitchMm },
      };
    },
    ctx,
  );

  // 4. Contribute `PUNCH`, `FOLD` (accordion gusset creases), & `ZIPPER` (metal teeth/slider marks) layers
  ctx.lunar.registerExportLayer(
    {
      id: 'leather-punch',
      domain: 'leather',
      contribute(ir, panelNames, translationMm) {
        const layers: ExportLayerContribution[] = [];
        const t = (pt: Point2D): Point2D => ({
          x: pt.x + translationMm.x,
          y: pt.y + translationMm.y,
        });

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
        if (holes.length > 0) {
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

          layers.push({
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
          });
        }

        // FOLD layer: center valley-fold crease + V-chevron indicators for authored accordion gussets
        const foldElements: ExportLayerElement[] = [];
        for (const panel of Object.values(ir.panels)) {
          if (!panelNames.has(panel.name) || panel.gussetFold?.kind !== 'accordion') continue;
          const cx = panel.x + panel.width * 0.5;
          const y0 = panel.y + 4;
          const y1 = panel.y + panel.height - 4;
          const attrs = {
            'data-panel': panel.name,
            'data-gusset-fold': 'accordion',
            'data-pleat-depth-mm': String(panel.gussetFold.pleatDepthMm),
          };
          foldElements.push({
            id: `fold-center-${panel.name}`,
            kind: 'line',
            points: [t({ x: cx, y: y0 }), t({ x: cx, y: y1 })],
            attributes: attrs,
          });
          for (const [ci, frac] of [
            [0, 0.28],
            [1, 0.72],
          ] as const) {
            const cy = panel.y + panel.height * frac;
            foldElements.push({
              id: `fold-chev-${panel.name}-${ci}`,
              kind: 'polyline',
              points: [
                t({ x: cx - 5.5, y: cy + 4 }),
                t({ x: cx, y: cy }),
                t({ x: cx + 5.5, y: cy + 4 }),
              ],
              attributes: attrs,
            });
          }
        }
        if (foldElements.length > 0) {
          layers.push({
            layerId: 'FOLD',
            stroke: '#7c3aed',
            strokeWidth: 0.28,
            dashArray: '5 2 1.5 2',
            elements: foldElements,
          });
        }

        // ZIPPER layer: interlocking metal teeth ticks + slider mark along authored `zipper` seams
        const zipperElements: ExportLayerElement[] = [];
        for (const seam of Object.values(ir.seams)) {
          if (seam.type !== 'zipper') continue;
          const plan = seam.plan as Record<string, number | string | undefined>;
          const gaugeMm = Number(plan.gaugeMm ?? 5);
          const teethPitchMm = Math.max(2.6, Number(plan.teethPitchMm ?? 3.2));
          const sliderFrac = Number(plan.sliderFraction ?? 0.72);
          for (const [sideIdx, pathName] of [
            [0, seam.pathA],
            [1, seam.pathB],
          ] as const) {
            const path = ir.paths[pathName];
            if (!path || !panelNames.has(path.panel) || path.points.length < 2) continue;
            const panel = ir.panels[path.panel];
            const metrics = polylineMetrics(path.points);
            const steps = Math.max(4, Math.floor((metrics.length - 8) / teethPitchMm));
            const attrs = {
              'data-panel': path.panel,
              'data-seam': seam.name,
              'data-zipper-gauge-mm': String(gaugeMm),
            };
            const pCenterX = panel.x + panel.width * 0.5;
            const pCenterY = panel.y + panel.height * 0.5;
            for (let k = 0; k <= steps; k += 1) {
              const s = 4 + ((metrics.length - 8) * k) / Math.max(1, steps);
              const pt = pointAtDistance(metrics, s);
              let nx = -Math.sin(pt.tangent);
              let ny = Math.cos(pt.tangent);
              if (nx * (pt.x - pCenterX) + ny * (pt.y - pCenterY) < 0) {
                nx = -nx;
                ny = -ny;
              }
              const toothLen = gaugeMm * 0.52;
              zipperElements.push({
                id: `zip-tooth-${seam.name}-${sideIdx}-${k}`,
                kind: 'line',
                points: [
                  t({ x: pt.x - nx * 0.6, y: pt.y - ny * 0.6 }),
                  t({ x: pt.x + nx * toothLen, y: pt.y + ny * toothLen }),
                ],
                attributes: attrs,
              });
            }
            if (sideIdx === 0) {
              const sp = pointAtDistance(metrics, metrics.length * sliderFrac);
              const ca = Math.cos(sp.tangent);
              const sa = Math.sin(sp.tangent);
              const px = -sa;
              const py = ca;
              const hw = 4.5;
              const hh = gaugeMm * 0.65;
              zipperElements.push({
                id: `zip-slider-${seam.name}`,
                kind: 'polygon',
                points: [
                  t({ x: sp.x - ca * hw - px * hh, y: sp.y - sa * hw - py * hh }),
                  t({ x: sp.x + ca * hw - px * hh, y: sp.y + sa * hw - py * hh }),
                  t({ x: sp.x + ca * hw + px * hh, y: sp.y + sa * hw + py * hh }),
                  t({ x: sp.x - ca * hw + px * hh, y: sp.y - sa * hw + py * hh }),
                ],
                attributes: { ...attrs, 'data-role': 'zipper-slider' },
              });
            }
          }
        }
        if (zipperElements.length > 0) {
          layers.push({
            layerId: 'ZIPPER',
            stroke: '#b45309',
            strokeWidth: 0.28,
            elements: zipperElements,
          });
        }

        return layers;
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
