import type { Context } from '@deepseek-ai/cordis';
import {
  expectDimension,
  extractOpenBoundaryChains,
  lengthMm,
  nonNegativeLengthMm,
  offsetOpenChainInward,
  pointAtDistance,
  polylineMetrics,
  positiveLengthMm,
  scalarValue,
  type ExportLayerContribution,
  type ExportLayerElement,
  type Point2D,
} from '@lunarstitch/core';
import { APPAREL_FABRIC_PROFILES, APPAREL_SURFACES } from './profiles.ts';
import {
  buildBodiceBlock,
  buildDogBandanaSquare,
  buildDogCoatBack,
  buildDogCollar,
  buildDogNeckCord,
  buildPocketBagPanel,
  buildSkirtPanel,
  buildSleevePanel,
  buildSplitBodiceFront,
  buildTrouserPanel,
  buildWaistbandPanel,
} from './slopers.ts';

export interface CompiledDart {
  name: string;
  panel: string;
  base: Point2D;
  apex: Point2D;
  legLeft: Point2D;
  legRight: Point2D;
  widthMm: number;
  lengthMm: number;
  angleRad: number;
}

export interface CompiledNotch {
  name: string;
  panel: string;
  edge?: string;
  path?: string;
  point: Point2D;
  inwardTip: Point2D;
  kind: 'single' | 'double' | 't_notch';
  depthMm: number;
  tangentRad: number;
}

export interface CompiledGrainline {
  name: string;
  panel: string;
  start: Point2D;
  end: Point2D;
  angleRad: number;
  lengthMm: number;
}

export const name = 'lunarstitch-apparel';
export const inject = ['lunar'] as const;

const APPAREL_SEAM_MULTIPLIERS: Record<string, { factor: number; label: string }> = {
  lockstitch: { factor: 2.6, label: 'ISO 301 lockstitch geometric estimate' },
  overlock: { factor: 11.5, label: 'ISO 514 4-thread overlock geometric estimate' },
  french: { factor: 5.2, label: 'French seam double-pass lockstitch estimate' },
  flat_felled: { factor: 5.5, label: 'Flat-felled twin-row lockstitch estimate' },
};

export function apply(ctx: Context): void {
  // 1. Register procedural apparel fabric surfaces & material profiles
  for (const surface of APPAREL_SURFACES) {
    ctx.lunar.registerSurface(surface, [], ctx);
  }
  for (const entry of APPAREL_FABRIC_PROFILES) {
    ctx.lunar.registerMaterialProfile(entry.profile, entry.aliases, ctx);
  }

  // 2. Register curved parametric garment sloper shapes
  ctx.lunar.registerShape(
    'bodice_front',
    ({ panelName, properties, x, y }) => buildBodiceBlock('front', panelName, properties, x, y),
    ctx,
  );
  ctx.lunar.registerShape(
    'bodice_front_left',
    ({ panelName, properties, x, y }) => buildSplitBodiceFront('left', panelName, properties, x, y),
    ctx,
  );
  ctx.lunar.registerShape(
    'bodice_front_right',
    ({ panelName, properties, x, y }) => buildSplitBodiceFront('right', panelName, properties, x, y),
    ctx,
  );
  ctx.lunar.registerShape(
    'bodice_back',
    ({ panelName, properties, x, y }) => buildBodiceBlock('back', panelName, properties, x, y),
    ctx,
  );
  ctx.lunar.registerShape(
    'skirt_panel',
    ({ panelName, properties, x, y }) => buildSkirtPanel(panelName, properties, x, y),
    ctx,
  );
  ctx.lunar.registerShape(
    'sleeve_panel',
    ({ panelName, properties, x, y }) => buildSleevePanel(panelName, properties, x, y),
    ctx,
  );
  ctx.lunar.registerShape(
    'dog_coat_back',
    ({ panelName, properties, x, y }) => buildDogCoatBack(panelName, properties, x, y),
    ctx,
  );
  ctx.lunar.registerShape(
    'dog_collar',
    ({ panelName, properties, x, y }) => buildDogCollar(panelName, properties, x, y),
    ctx,
  );
  ctx.lunar.registerShape(
    'dog_bandana_square',
    ({ panelName, properties, x, y }) => buildDogBandanaSquare(panelName, properties, x, y),
    ctx,
  );
  ctx.lunar.registerShape(
    'dog_neck_cord',
    ({ panelName, properties, x, y }) => buildDogNeckCord(panelName, properties, x, y),
    ctx,
  );
  ctx.lunar.registerShape(
    'trouser_front',
    ({ panelName, properties, x, y }) => buildTrouserPanel('front', panelName, properties, x, y),
    ctx,
  );
  ctx.lunar.registerShape(
    'trouser_back',
    ({ panelName, properties, x, y }) => buildTrouserPanel('back', panelName, properties, x, y),
    ctx,
  );
  ctx.lunar.registerShape(
    'waistband',
    ({ panelName, properties, x, y }) => buildWaistbandPanel(panelName, properties, x, y),
    ctx,
  );
  ctx.lunar.registerShape(
    'pocket_bag',
    ({ panelName, properties, x, y }) => buildPocketBagPanel(panelName, properties, x, y),
    ctx,
  );

  // 3. Register `dart` block compiler
  ctx.lunar.registerBlockCompiler(
    'dart',
    {
      phase: 'post-panel',
      domain: 'apparel',
      compile(blocks, state) {
        const darts: Record<string, CompiledDart> = {};
        for (const block of blocks) {
          const props = block.properties;
          const panelName = String(props.panel ?? '');
          const panel = state.panels[panelName];
          if (!panel) throw new Error(`dart ${block.name}.panel references unknown '${panelName}'`);
          const baseX = lengthMm(props.base_x, `${block.name}.base_x`);
          const baseY = lengthMm(props.base_y, `${block.name}.base_y`);
          const width = positiveLengthMm(props.width, `${block.name}.width`);
          const length = positiveLengthMm(props.length, `${block.name}.length`);
          const angle =
            props.angle !== undefined
              ? expectDimension(props.angle, 'angle', `${block.name}.angle`)
              : Math.PI / 2;

          const base: Point2D = { x: panel.x + baseX, y: panel.y + baseY };
          const dirX = Math.cos(angle);
          const dirY = Math.sin(angle);
          const perpX = -dirY;
          const perpY = dirX;
          const apex: Point2D = { x: base.x + dirX * length, y: base.y + dirY * length };
          const legLeft: Point2D = {
            x: base.x + perpX * (width / 2),
            y: base.y + perpY * (width / 2),
          };
          const legRight: Point2D = {
            x: base.x - perpX * (width / 2),
            y: base.y - perpY * (width / 2),
          };

          darts[block.name] = {
            name: block.name,
            panel: panel.name,
            base,
            apex,
            legLeft,
            legRight,
            widthMm: width,
            lengthMm: length,
            angleRad: angle,
          };
        }
        state.extensions.apparel = {
          ...(state.extensions.apparel ?? {}),
          darts,
        };
      },
    },
    ctx,
  );

  // 4. Register `notch` block compiler
  ctx.lunar.registerBlockCompiler(
    'notch',
    {
      phase: 'post-panel',
      domain: 'apparel',
      compile(blocks, state) {
        const notches: Record<string, CompiledNotch> = {};
        for (const block of blocks) {
          const props = block.properties;
          const panelName = String(props.panel ?? '');
          const panel = state.panels[panelName];
          if (!panel) throw new Error(`notch ${block.name}.panel references unknown '${panelName}'`);

          let polyline: Point2D[] | undefined;
          let edgeName: string | undefined;
          let pathName: string | undefined;
          if (props.edge !== undefined) {
            edgeName = String(props.edge);
            polyline = panel.namedEdges?.[edgeName];
            if (!polyline) {
              throw new Error(`notch ${block.name}.edge '${edgeName}' not found on panel '${panel.name}'`);
            }
          } else if (props.path !== undefined) {
            pathName = String(props.path);
            polyline = state.paths[pathName]?.points;
            if (!polyline) {
              throw new Error(`notch ${block.name}.path '${pathName}' not found`);
            }
          } else {
            throw new Error(`notch '${block.name}' requires either 'edge' or 'path'`);
          }

          const metrics = polylineMetrics(polyline);
          const hasExplicitDistance = props.distance !== undefined;
          const explicitDistanceMm = hasExplicitDistance
            ? nonNegativeLengthMm(props.distance, `${block.name}.distance`)
            : undefined;
          const fraction = !hasExplicitDistance
            ? props.fraction !== undefined
              ? scalarValue(props.fraction, `${block.name}.fraction`)
              : 0.5
            : undefined;
          const targetDistance = hasExplicitDistance
            ? explicitDistanceMm!
            : fraction! * metrics.length;
          const sampled = pointAtDistance(metrics, targetDistance);
          const depthMm =
            props.depth !== undefined
              ? positiveLengthMm(props.depth, `${block.name}.depth`)
              : 6;
          const kindRaw = String(props.kind ?? 'single');
          if (kindRaw !== 'single' && kindRaw !== 'double' && kindRaw !== 't_notch') {
            throw new Error(`notch ${block.name}.kind must be single, double, or t_notch`);
          }
          // Inward normal for CCW contour is (-sin, cos)
          const nx = -Math.sin(sampled.tangent);
          const ny = Math.cos(sampled.tangent);
          notches[block.name] = {
            name: block.name,
            panel: panel.name,
            ...(edgeName ? { edge: edgeName } : {}),
            ...(pathName ? { path: pathName } : {}),
            ...(fraction !== undefined ? { fraction } : {}),
            ...(explicitDistanceMm !== undefined ? { distanceMm: explicitDistanceMm } : {}),
            point: { x: sampled.x, y: sampled.y },
            inwardTip: { x: sampled.x + nx * depthMm, y: sampled.y + ny * depthMm },
            kind: kindRaw,
            depthMm,
            tangentRad: sampled.tangent,
          };
        }
        state.extensions.apparel = {
          ...(state.extensions.apparel ?? {}),
          notches,
        };
      },
    },
    ctx,
  );

  // 5. Register `grainline` block compiler
  ctx.lunar.registerBlockCompiler(
    'grainline',
    {
      phase: 'post-panel',
      domain: 'apparel',
      compile(blocks, state) {
        const grainlines: Record<string, CompiledGrainline> = {};
        for (const block of blocks) {
          const props = block.properties;
          const panelName = String(props.panel ?? '');
          const panel = state.panels[panelName];
          if (!panel) {
            throw new Error(`grainline ${block.name}.panel references unknown '${panelName}'`);
          }
          const cx =
            props.x !== undefined
              ? panel.x + lengthMm(props.x, `${block.name}.x`)
              : panel.x + panel.width / 2;
          const cy =
            props.y !== undefined
              ? panel.y + lengthMm(props.y, `${block.name}.y`)
              : panel.y + panel.height / 2;
          const length =
            props.length !== undefined
              ? positiveLengthMm(props.length, `${block.name}.length`)
              : Math.min(180, panel.height * 0.5);
          const angle =
            props.angle !== undefined
              ? expectDimension(props.angle, 'angle', `${block.name}.angle`)
              : Math.PI / 2;
          const dx = Math.cos(angle) * (length / 2);
          const dy = Math.sin(angle) * (length / 2);
          grainlines[block.name] = {
            name: block.name,
            panel: panel.name,
            start: { x: cx - dx, y: cy - dy },
            end: { x: cx + dx, y: cy + dy },
            angleRad: angle,
            lengthMm: length,
          };
        }
        state.extensions.apparel = {
          ...(state.extensions.apparel ?? {}),
          grainlines,
        };
      },
    },
    ctx,
  );

  // 6. Register apparel seam planners (lockstitch, overlock, french, flat_felled)
  for (const [seamType, spec] of Object.entries(APPAREL_SEAM_MULTIPLIERS)) {
    ctx.lunar.registerSeamPlanner(
      seamType,
      ({ seamName, properties, pathA, pathB, materialA, materialB, threads }) => {
        const lenA = polylineMetrics(pathA.points).length;
        const lenB = polylineMetrics(pathB.points).length;
        const meanLen = (lenA + lenB) / 2;
        const easeRatio = Math.max(lenA, lenB) / Math.max(1e-6, Math.min(lenA, lenB));
        const easeTolerance =
          properties.ease_tolerance !== undefined
            ? scalarValue(properties.ease_tolerance, `${seamName}.ease_tolerance`)
            : 0.15;
        const stitchLengthMm =
          properties.pitch !== undefined
            ? positiveLengthMm(properties.pitch, `${seamName}.pitch`)
            : 2.5;
        const seamAllowanceMm =
          properties.seam_allowance !== undefined
            ? nonNegativeLengthMm(properties.seam_allowance, `${seamName}.seam_allowance`)
            : 12;
        const threadName = properties.thread !== undefined ? String(properties.thread) : undefined;
        const thread = threadName ? threads[threadName] : undefined;
        if (threadName && !thread) {
          throw new Error(`seam ${seamName}.thread references unknown '${threadName}'`);
        }
        const stitchCount = Math.max(1, Math.round(meanLen / stitchLengthMm));
        const assembledThickness = materialA.thickness + materialB.thickness;
        const tails = (thread?.tailEach ?? 80) * 2;
        const stitchBody = meanLen * spec.factor + stitchCount * assembledThickness * 1.4;
        const construction = String(properties.construction ?? 'plain_open');

        return {
          name: seamName,
          type: seamType,
          craftDomain: 'apparel',
          construction,
          pathA: pathA.name,
          pathB: pathB.name,
          ...(thread ? { thread: thread.name } : {}),
          assembledThickness,
          plan: {
            kind: seamType,
            pathLengthA: lenA,
            pathLengthB: lenB,
            easeRatio,
            easePercent: (easeRatio - 1) * 100,
            stitchLengthMm,
            stitchCount,
            seamAllowanceMm,
            countPerPanel: 0,
            totalHoleCount: 0,
          },
          threadEstimate: {
            count: seamType === 'overlock' ? 4 : 2,
            length: stitchBody + tails,
            components: { stitchBody, tails },
            method: spec.label,
          },
          withinTolerance: easeRatio - 1 <= easeTolerance,
        };
      },
      ctx,
    );
  }

  // 7. Contribute apparel SVG/DXF fabrication layers (SEW_LINE, DART, NOTCH, GRAINLINE)
  ctx.lunar.registerExportLayer(
    {
      id: 'apparel-markings',
      domain: 'apparel',
      contribute(ir, panelNames, shift) {
        const layers: ExportLayerContribution[] = [];
        const t = (pt: Point2D): Point2D => ({ x: pt.x + shift.x, y: pt.y + shift.y });

        // SEW_LINE: inner seam contours for panels with seam allowance
        const sewElements: ExportLayerElement[] = [];
        for (const panel of Object.values(ir.panels)) {
          if (!panelNames.has(panel.name) || !panel.sewOutline) continue;
          sewElements.push({
            id: `sew-${panel.name}`,
            kind: 'polygon',
            points: panel.sewOutline.map(t),
            attributes: {
              'data-panel': panel.name,
              'data-seam-allowance-mm': String(panel.seamAllowanceMm ?? 0),
            },
          });
        }
        if (sewElements.length > 0) {
          layers.push({
            layerId: 'SEW_LINE',
            stroke: '#0ea5e9',
            strokeWidth: 0.2,
            dashArray: '3 1.5',
            elements: sewElements,
          });
        }

        // EDGE_FINISH: authoritative open-edge finishing craft (rolled hem, turned hem,
        // bias binding, overlock) drawn ONLY on panels that declare `edge_finish`.
        const seamPathsByPanel = new Map<string, Point2D[][]>();
        for (const seam of Object.values(ir.seams)) {
          const pA = ir.paths[seam.pathA];
          const pB = ir.paths[seam.pathB];
          if (pA && pA.points.length >= 2) {
            const list = seamPathsByPanel.get(pA.panel) ?? [];
            list.push(pA.points);
            seamPathsByPanel.set(pA.panel, list);
          }
          if (pB && pB.points.length >= 2) {
            const list = seamPathsByPanel.get(pB.panel) ?? [];
            list.push(pB.points);
            seamPathsByPanel.set(pB.panel, list);
          }
        }

        const edgeFinishElements: ExportLayerElement[] = [];
        for (const panel of Object.values(ir.panels)) {
          if (!panelNames.has(panel.name) || !panel.edgeFinish) continue;
          const ef = panel.edgeFinish;
          const baseContour = panel.sewOutline ?? panel.outline;
          const openChains = extractOpenBoundaryChains(
            baseContour,
            seamPathsByPanel.get(panel.name) ?? [],
            5,
            30,
          );
          openChains.forEach((chain, ci) => {
            const endTrim = Math.min(3, ef.insetMm * 0.45);
            const stitchCurve = offsetOpenChainInward(chain, baseContour, ef.insetMm, endTrim);
            if (stitchCurve.length < 2) return;
            const commonAttrs: Record<string, string> = {
              'data-panel': panel.name,
              'data-edge-finish': ef.kind,
              'data-edge-finish-label': ef.label,
              'data-inset-mm': String(ef.insetMm),
              'data-width-mm': String(ef.widthMm),
              ...(ef.color ? { 'data-edge-finish-color': ef.color } : {}),
            };
            edgeFinishElements.push({
              id: `edge-finish-${panel.name}-${ci}`,
              kind: 'polyline',
              points: stitchCurve.map(t),
              attributes: commonAttrs,
            });
            // Bias-bound edges show the inner binding tape fold boundary (`widthMm`) alongside stitch line (`insetMm`)
            if (ef.kind === 'bias_bound' && ef.widthMm >= 4) {
              const bindEdgeDist = Math.abs(ef.widthMm - ef.insetMm) >= 1.2 ? ef.widthMm : ef.insetMm * 0.45;
              const innerBind = offsetOpenChainInward(chain, baseContour, bindEdgeDist, endTrim);
              if (innerBind.length >= 2) {
                edgeFinishElements.push({
                  id: `edge-finish-bind-${panel.name}-${ci}`,
                  kind: 'polyline',
                  points: innerBind.map(t),
                  attributes: { ...commonAttrs, 'data-role': 'bias-binding-edge' },
                });
              }
            }
            // Couture hem-turn fold ticks bridging net edge -> finish stitch line at 25%/50%/75%
            const outerM = polylineMetrics(chain);
            const innerM = polylineMetrics(stitchCurve);
            const fracs = outerM.length >= 160 ? [0.25, 0.5, 0.75] : [0.5];
            fracs.forEach((frac, fi) => {
              const pOut = pointAtDistance(outerM, outerM.length * frac);
              const pIn = pointAtDistance(innerM, innerM.length * frac);
              edgeFinishElements.push({
                id: `edge-finish-tick-${panel.name}-${ci}-${fi}`,
                kind: 'line',
                points: [t({ x: pOut.x, y: pOut.y }), t({ x: pIn.x, y: pIn.y })],
                attributes: { ...commonAttrs, 'data-role': 'hem-fold-tick' },
              });
            });
          });
        }
        // Diagonal / straight pattern fold guides (`panel.namedEdges.fold_line`, e.g., folded square bandana!)
        const foldLineElements: typeof edgeFinishElements = [];
        for (const panel of Object.values(ir.panels)) {
          const fl = panel.namedEdges?.fold_line;
          if (!fl || fl.length < 2) continue;
          foldLineElements.push({
            id: `fold-line-${panel.name}`,
            kind: 'polyline',
            points: fl.map(t),
            attributes: {
              'data-panel': panel.name,
              'data-role': 'diagonal-fold-line',
            },
          });
        }
        if (foldLineElements.length > 0) {
          layers.push({
            layerId: 'FOLD_LINES',
            stroke: '#0f766e',
            strokeWidth: 0.34,
            dashArray: '4 2.2',
            elements: foldLineElements,
          });
        }

        if (edgeFinishElements.length > 0) {
          layers.push({
            layerId: 'EDGE_FINISH',
            stroke: '#be123c',
            strokeWidth: 0.28,
            dashArray: '2.4 1.5',
            elements: edgeFinishElements,
          });
        }

        const apparelExt = ir.extensions.apparel ?? {};
        const darts = (apparelExt.darts as Record<string, CompiledDart> | undefined) ?? {};
        const dartElements: ExportLayerElement[] = [];
        for (const dart of Object.values(darts)) {
          if (!panelNames.has(dart.panel)) continue;
          dartElements.push({
            id: `dart-${dart.name}`,
            kind: 'polyline',
            points: [t(dart.legLeft), t(dart.apex), t(dart.legRight)],
            attributes: { 'data-panel': dart.panel, 'data-dart': dart.name },
          });
          dartElements.push({
            id: `dart-fold-${dart.name}`,
            kind: 'line',
            points: [t(dart.base), t(dart.apex)],
            attributes: { 'data-panel': dart.panel, 'data-dart-fold': dart.name },
          });
        }
        if (dartElements.length > 0) {
          layers.push({
            layerId: 'DART',
            stroke: '#d946ef',
            strokeWidth: 0.25,
            elements: dartElements,
          });
        }

        const notches = (apparelExt.notches as Record<string, CompiledNotch> | undefined) ?? {};
        const notchElements: ExportLayerElement[] = [];
        for (const notch of Object.values(notches)) {
          if (!panelNames.has(notch.panel)) continue;
          if (notch.kind === 'double') {
            const tx = Math.cos(notch.tangentRad) * 2.5;
            const ty = Math.sin(notch.tangentRad) * 2.5;
            notchElements.push(
              {
                id: `notch-${notch.name}-a`,
                kind: 'line',
                points: [
                  t({ x: notch.point.x - tx, y: notch.point.y - ty }),
                  t({ x: notch.inwardTip.x - tx, y: notch.inwardTip.y - ty }),
                ],
                attributes: { 'data-panel': notch.panel },
              },
              {
                id: `notch-${notch.name}-b`,
                kind: 'line',
                points: [
                  t({ x: notch.point.x + tx, y: notch.point.y + ty }),
                  t({ x: notch.inwardTip.x + tx, y: notch.inwardTip.y + ty }),
                ],
                attributes: { 'data-panel': notch.panel },
              },
            );
          } else {
            notchElements.push({
              id: `notch-${notch.name}`,
              kind: 'line',
              points: [t(notch.point), t(notch.inwardTip)],
              attributes: { 'data-panel': notch.panel },
            });
          }
        }
        if (notchElements.length > 0) {
          layers.push({
            layerId: 'NOTCH',
            stroke: '#f97316',
            strokeWidth: 0.3,
            elements: notchElements,
          });
        }

        const grainlines =
          (apparelExt.grainlines as Record<string, CompiledGrainline> | undefined) ?? {};
        const grainElements: ExportLayerElement[] = [];
        for (const g of Object.values(grainlines)) {
          if (!panelNames.has(g.panel)) continue;
          grainElements.push({
            id: `grain-${g.name}`,
            kind: 'line',
            points: [t(g.start), t(g.end)],
            attributes: { 'data-panel': g.panel },
          });
        }
        if (grainElements.length > 0) {
          layers.push({
            layerId: 'GRAINLINE',
            stroke: '#14b8a6',
            strokeWidth: 0.22,
            elements: grainElements,
          });
        }

        return layers;
      },
    },
    ctx,
  );
}

export * from './profiles.ts';
export * from './slopers.ts';
