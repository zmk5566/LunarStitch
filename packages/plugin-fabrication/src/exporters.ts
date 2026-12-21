import type {
  ExportLayerContribution,
  ExportLayerContributor,
  ExportLayerElement,
  LunarIr,
  Point2D,
} from '@lunarstitch/core';
import { createFabricationScope, type FabricationScope, type ScopeOptions } from './scope.ts';

const fmt = (value: number) => Number(value.toFixed(4));
const dxfFmt = (value: number) => Number(value.toFixed(6)).toString();
const dxfPair = (code: number, value: string | number) => `${code}\n${value}\n`;

function escapeXml(value: string): string {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function collectPluginLayers(
  ir: LunarIr,
  scope: FabricationScope,
  contributors: ExportLayerContributor[],
): ExportLayerContribution[] {
  const panelSet = new Set(scope.panelNames);
  const layers: ExportLayerContribution[] = [];
  for (const contributor of contributors) {
    layers.push(...contributor.contribute(ir, panelSet, scope.coordinates.translationMm));
  }
  return layers;
}

export function exportLayeredSvg(
  ir: LunarIr,
  contributors: ExportLayerContributor[],
  options: ScopeOptions & { margin?: number; scope?: FabricationScope } = {},
): string {
  const margin = options.margin ?? 10;
  const scope = options.scope ?? createFabricationScope(ir, options);
  const bounds = scope.coordinates.outputBounds;
  const minX = bounds.minX - margin;
  const minY = 0;
  const width = Math.max(1, bounds.maxX - bounds.minX + margin * 2);
  const height = Math.max(1, bounds.maxY - bounds.minY + margin * 2);
  const transformY = (y: number) => bounds.maxY + margin - y;

  const pathData = (points: Point2D[], close = false) =>
    `${points.map((pt, i) => `${i ? 'L' : 'M'} ${fmt(pt.x)} ${fmt(transformY(pt.y))}`).join(' ')}${close ? ' Z' : ''}`;

  const renderElement = (el: ExportLayerElement): string => {
    const attrStr = Object.entries(el.attributes ?? {})
      .map(([k, v]) => ` ${k}="${escapeXml(v)}"`)
      .join('');
    if (el.kind === 'polygon' && el.points) {
      return `    <path id="${escapeXml(el.id)}"${attrStr} d="${pathData(el.points, true)}" />`;
    }
    if ((el.kind === 'polyline' || el.kind === 'line') && el.points) {
      return `    <path id="${escapeXml(el.id)}"${attrStr} d="${pathData(el.points, false)}" />`;
    }
    if (el.kind === 'circle' && el.center && el.radius !== undefined) {
      return `    <circle id="${escapeXml(el.id)}"${attrStr} cx="${fmt(el.center.x)}" cy="${fmt(transformY(el.center.y))}" r="${fmt(el.radius)}" />`;
    }
    if (el.kind === 'text' && el.center && el.text) {
      return `    <text id="${escapeXml(el.id)}"${attrStr} x="${fmt(el.center.x)}" y="${fmt(transformY(el.center.y))}" font-size="6" fill="currentColor" stroke="none">${escapeXml(el.text)}</text>`;
    }
    return '';
  };

  const cutPaths = scope.panels
    .map(
      (panel) =>
        `    <path id="panel-${escapeXml(panel.name)}" data-panel="${escapeXml(panel.name)}" data-part="${escapeXml(panel.part)}" data-layer="${escapeXml(panel.layer)}" data-material="${escapeXml(panel.material)}" d="${pathData(panel.outline, true)}" />`,
    )
    .join('\n');

  const markPaths = scope.paths
    .map((path) => {
      const panel = ir.panels[path.panel];
      return `    <path id="path-${escapeXml(path.name)}" data-panel="${escapeXml(path.panel)}" data-part="${escapeXml(panel?.part ?? '')}" data-material="${escapeXml(panel?.material ?? '')}" d="${pathData(path.points, false)}" />`;
    })
    .join('\n');

  const hardwareElements: ExportLayerElement[] = [];
  for (const hw of scope.hardware) {
    const attrs = {
      'data-panel': hw.panel,
      'data-hardware': hw.name,
      'data-kind': hw.kind,
    };
    if (hw.kind === 'buttonhole') {
      // Classic apparel drafting keyhole buttonhole symbol: center slit + keyhole circle at edge end + end stop bar
      const halfL = hw.lengthMm * 0.5;
      const ca = Math.cos(hw.angleRad);
      const sa = Math.sin(hw.angleRad);
      const px = -sa;
      const py = ca;
      const eyeR = Math.max(1.6, hw.diameterMm * 0.45);
      const pStart = { x: hw.point.x - ca * halfL, y: hw.point.y - sa * halfL };
      const pEnd = { x: hw.point.x + ca * halfL, y: hw.point.y + sa * halfL };
      hardwareElements.push(
        {
          id: `hw-bh-slit-${hw.name}`,
          kind: 'line',
          points: [pStart, pEnd],
          attributes: attrs,
        },
        {
          id: `hw-bh-eye-${hw.name}`,
          kind: 'circle',
          center: pStart,
          radius: eyeR,
          attributes: attrs,
        },
        {
          id: `hw-bh-bar-${hw.name}`,
          kind: 'line',
          points: [
            { x: pEnd.x - px * eyeR, y: pEnd.y - py * eyeR },
            { x: pEnd.x + px * eyeR, y: pEnd.y + py * eyeR },
          ],
          attributes: attrs,
        },
      );
    } else if (hw.kind === 'bartack') {
      const halfL = hw.lengthMm * 0.5;
      const halfW = Math.max(0.8, hw.diameterMm * 0.45);
      const ca = Math.cos(hw.angleRad);
      const sa = Math.sin(hw.angleRad);
      const px = -sa;
      const py = ca;
      // Spine bar + 5 cross-hash ticks representing a dense bar-tack reinforcement
      hardwareElements.push({
        id: `hw-bt-spine-${hw.name}`,
        kind: 'line',
        points: [
          { x: hw.point.x - ca * halfL, y: hw.point.y - sa * halfL },
          { x: hw.point.x + ca * halfL, y: hw.point.y + sa * halfL },
        ],
        attributes: attrs,
      });
      for (let k = -2; k <= 2; k += 1) {
        const along = (k / 2) * halfL * 0.85;
        const cx = hw.point.x + ca * along;
        const cy = hw.point.y + sa * along;
        hardwareElements.push({
          id: `hw-bt-tick-${hw.name}-${k + 2}`,
          kind: 'line',
          points: [
            { x: cx - px * halfW, y: cy - py * halfW },
            { x: cx + px * halfW, y: cy + py * halfW },
          ],
          attributes: attrs,
        });
      }
    } else if (hw.kind === 'd_ring') {
      // Authentic leathercraft D-ring hardware drafting symbol: flat straight bar + semicircular arch + leather tab loop
      const halfW = hw.diameterMm * 0.5;
      const ca = Math.cos(hw.angleRad);
      const sa = Math.sin(hw.angleRad);
      const px = -sa;
      const py = ca;
      const xform = (lx: number, ly: number): Point2D => ({
        x: hw.point.x + ca * lx + px * ly,
        y: hw.point.y + sa * lx + py * ly,
      });
      const archPts: Point2D[] = [];
      for (let i = 0; i <= 14; i += 1) {
        const ang = (i / 14) * Math.PI;
        archPts.push(xform(Math.cos(ang) * halfW, Math.sin(ang) * halfW * 0.85));
      }
      hardwareElements.push(
        {
          id: `hw-dring-arch-${hw.name}`,
          kind: 'polygon',
          points: archPts,
          attributes: attrs,
        },
        {
          id: `hw-dring-tab-${hw.name}`,
          kind: 'polygon',
          points: [
            xform(-halfW * 0.82, -halfW * 0.85),
            xform(halfW * 0.82, -halfW * 0.85),
            xform(halfW * 0.82, 0),
            xform(-halfW * 0.82, 0),
          ],
          attributes: attrs,
        },
        {
          id: `hw-dring-rivet-${hw.name}`,
          kind: 'circle',
          center: xform(0, -halfW * 0.45),
          radius: Math.max(1.5, halfW * 0.2),
          attributes: attrs,
        },
      );
    } else if (hw.kind === 'tack_button') {
      // Standard apparel pattern drafting symbol for a tack/shank button: outer cap circle, inner rim, post hole & center X
      const outerR = hw.diameterMm * 0.5;
      const xArm = outerR * 0.55;
      hardwareElements.push(
        {
          id: `hw-outer-${hw.name}`,
          kind: 'circle',
          center: hw.point,
          radius: outerR,
          attributes: attrs,
        },
        {
          id: `hw-rim-${hw.name}`,
          kind: 'circle',
          center: hw.point,
          radius: outerR * 0.72,
          attributes: attrs,
        },
        {
          id: `hw-x1-${hw.name}`,
          kind: 'line',
          points: [
            { x: hw.point.x - xArm, y: hw.point.y - xArm },
            { x: hw.point.x + xArm, y: hw.point.y + xArm },
          ],
          attributes: attrs,
        },
        {
          id: `hw-x2-${hw.name}`,
          kind: 'line',
          points: [
            { x: hw.point.x - xArm, y: hw.point.y + xArm },
            { x: hw.point.x + xArm, y: hw.point.y - xArm },
          ],
          attributes: attrs,
        },
      );
      if (hw.holeDiameterMm > 0.1) {
        hardwareElements.push({
          id: `hw-hole-${hw.name}`,
          kind: 'circle',
          center: hw.point,
          radius: hw.holeDiameterMm * 0.5,
          attributes: attrs,
        });
      }
    } else {
      const outerR = hw.diameterMm * 0.5;
      const crossR = Math.max(outerR * 1.35, outerR + 1.8);
      hardwareElements.push({
        id: `hw-outer-${hw.name}`,
        kind: 'circle',
        center: hw.point,
        radius: outerR,
        attributes: attrs,
      });
      if (hw.holeDiameterMm > 0.1) {
        hardwareElements.push({
          id: `hw-hole-${hw.name}`,
          kind: 'circle',
          center: hw.point,
          radius: hw.holeDiameterMm * 0.5,
          attributes: attrs,
        });
      }
      hardwareElements.push(
        {
          id: `hw-cross-h-${hw.name}`,
          kind: 'line',
          points: [
            { x: hw.point.x - crossR, y: hw.point.y },
            { x: hw.point.x + crossR, y: hw.point.y },
          ],
          attributes: attrs,
        },
        {
          id: `hw-cross-v-${hw.name}`,
          kind: 'line',
          points: [
            { x: hw.point.x, y: hw.point.y - crossR },
            { x: hw.point.x, y: hw.point.y + crossR },
          ],
          attributes: attrs,
        },
      );
    }
  }

  // First-class paired bag closures (`turn_lock` bezel + keyhole + prongs; `magnetic_snap` disc + prong slits)
  for (const entry of scope.closures) {
    const { closure: cl, side, panel, point } = entry;
    const attrs = {
      'data-closure': cl.name,
      'data-closure-kind': cl.kind,
      'data-closure-side': side,
      'data-panel': panel,
    };
    const ca = Math.cos(cl.angleRad);
    const sa = Math.sin(cl.angleRad);
    const px = -sa;
    const py = ca;
    const xform = (lx: number, ly: number): Point2D => ({
      x: point.x + ca * lx + px * ly,
      y: point.y + sa * lx + py * ly,
    });
    const halfProng = cl.prongSpacingMm * 0.5;
    const slitHalf = 1.6;

    if (cl.kind === 'tri_glide') {
      // First-class Tri-Glide Slider Buckle (日字调长滑扣):
      // - Side A (adjustable strap with real 2D cutting/fold-return tail allowance):
      //     rectangular `日` frame + two inner webbing slots at activeOffsetMm,
      //     plus adjustment travel track [-range/2, +range/2] and fold-return reference line!
      // - Side B (mating anchor / keeper bar): rectangular box-X bar-tack stitch footprint.
      const axisAng = cl.adjustAxisAngleRad ?? cl.angleRad;
      const ax = Math.cos(axisAng);
      const ay = Math.sin(axisAng);
      const tx = -ay;
      const ty = ax;
      const halfL = Math.max(8, (cl.hardwareLengthMm ?? 26) * 0.5);
      const halfW = Math.max(10, (cl.hardwareWidthMm ?? cl.diameterMm) * 0.5);
      const atFrame = (along: number, across: number): Point2D => ({
        x: point.x + ax * along + tx * across,
        y: point.y + ay * along + ty * across,
      });
      if (side === 'a') {
        const curOff = cl.activeOffsetMm ?? 0;
        const barHalf = Math.max(1.8, halfL * 0.16);
        const slotOuter = halfL * 0.72;
        const slotHalfW = halfW * 0.82;
        const rectA = (a0: number, a1: number, wHalf: number): Point2D[] => [
          atFrame(curOff + a0, -wHalf),
          atFrame(curOff + a1, -wHalf),
          atFrame(curOff + a1, wHalf),
          atFrame(curOff + a0, wHalf),
        ];
        hardwareElements.push(
          {
            id: `cl-tg-frame-${cl.name}-${side}`,
            kind: 'polygon',
            points: rectA(-halfL, halfL, halfW),
            attributes: attrs,
          },
          {
            id: `cl-tg-slot0-${cl.name}-${side}`,
            kind: 'polygon',
            points: rectA(-slotOuter, -barHalf, slotHalfW),
            attributes: attrs,
          },
          {
            id: `cl-tg-slot1-${cl.name}-${side}`,
            kind: 'polygon',
            points: rectA(barHalf, slotOuter, slotHalfW),
            attributes: attrs,
          },
        );
        const rangeMm = cl.adjustRangeMm ?? 0;
        if (rangeMm > 1) {
          const hr = rangeMm * 0.5;
          const tickW = halfW * 0.45;
          hardwareElements.push(
            {
              id: `cl-tg-track-${cl.name}-${side}`,
              kind: 'line',
              points: [atFrame(-hr, 0), atFrame(hr, 0)],
              attributes: attrs,
            },
            {
              id: `cl-tg-min-${cl.name}-${side}`,
              kind: 'line',
              points: [atFrame(-hr, -tickW), atFrame(-hr, tickW)],
              attributes: attrs,
            },
            {
              id: `cl-tg-max-${cl.name}-${side}`,
              kind: 'line',
              points: [atFrame(hr, -tickW), atFrame(hr, tickW)],
              attributes: attrs,
            },
          );
          if ((cl.tailAllowanceMm ?? 0) > 4) {
            const foldAlong = hr + Math.min(8, (cl.tailAllowanceMm ?? 24) * 0.35);
            hardwareElements.push({
              id: `cl-tg-fold-${cl.name}-${side}`,
              kind: 'line',
              points: [atFrame(foldAlong, -slotHalfW), atFrame(foldAlong, slotHalfW)],
              attributes: attrs,
            });
          }
        }
      } else {
        const boxHalfL = Math.max(5.5, halfL * 0.48);
        const boxHalfW = halfW * 0.84;
        hardwareElements.push(
          {
            id: `cl-tg-anchor-${cl.name}-${side}`,
            kind: 'polygon',
            points: [
              atFrame(-boxHalfL, -boxHalfW),
              atFrame(boxHalfL, -boxHalfW),
              atFrame(boxHalfL, boxHalfW),
              atFrame(-boxHalfL, boxHalfW),
            ],
            attributes: attrs,
          },
          {
            id: `cl-tg-x1-${cl.name}-${side}`,
            kind: 'line',
            points: [atFrame(-boxHalfL, -boxHalfW), atFrame(boxHalfL, boxHalfW)],
            attributes: attrs,
          },
          {
            id: `cl-tg-x2-${cl.name}-${side}`,
            kind: 'line',
            points: [atFrame(-boxHalfL, boxHalfW), atFrame(boxHalfL, -boxHalfW)],
            attributes: attrs,
          },
        );
        // Sewn fabric belt-keeper loop bar-tacks (Part B) strictly inside the tail-receive side of panel B
        const keeperDist = Math.round(Math.max(20, Math.min(29, (cl.hardwareLengthMm ?? 24) * 1.25)));
        const candNeg = atFrame(-keeperDist, 0);
        const candPos = atFrame(keeperDist, 0);
        const panB = ir.panels[cl.panelB];
        const inPanelB = (pt: Point2D): boolean =>
          !panB ||
          (pt.x >= panB.x + 2 &&
            pt.x <= panB.x + panB.width - 2 &&
            pt.y >= panB.y + 2 &&
            pt.y <= panB.y + panB.height - 2);
        const keeperOff = !inPanelB(candNeg) && inPanelB(candPos) ? keeperDist : -keeperDist;
        const kHalfL = Math.max(4.0, Math.min(5.5, (cl.hardwareLengthMm ?? 24) * 0.24));
        const kHalfW = halfW * 0.92;
        hardwareElements.push(
          {
            id: `cl-tg-keeper-loop-${cl.name}-${side}`,
            kind: 'polygon',
            points: [
              atFrame(keeperOff - kHalfL, -kHalfW),
              atFrame(keeperOff + kHalfL, -kHalfW),
              atFrame(keeperOff + kHalfL, kHalfW),
              atFrame(keeperOff - kHalfL, kHalfW),
            ],
            attributes: attrs,
          },
          {
            id: `cl-tg-keeper-bartack0-${cl.name}-${side}`,
            kind: 'line',
            points: [atFrame(keeperOff - kHalfL, -kHalfW), atFrame(keeperOff + kHalfL, -kHalfW)],
            attributes: attrs,
          },
          {
            id: `cl-tg-keeper-bartack1-${cl.name}-${side}`,
            kind: 'line',
            points: [atFrame(keeperOff - kHalfL, kHalfW), atFrame(keeperOff + kHalfL, kHalfW)],
            attributes: attrs,
          },
        );
      }
    } else if (cl.kind === 'button' || cl.kind === 'tack_button') {
      // First-class garment button / metal tack-button closure:
      // - Side A (outer overlap): tailored keyhole buttonhole(s) — draws all `slots` along `adjustAxisAngleRad`!
      // - Side B (inner panel): 4-hole button mark (`button`) or concentric tack-button cap + rivet punch (`tack_button`)
      if (side === 'a') {
        const halfL = Math.max(5.5, cl.holeDiameterMm * 0.5);
        const lipR = Math.max(1.4, cl.diameterMm * 0.13);
        const slotCount = cl.adjustRangeMm && cl.adjustRangeMm > 0 ? Math.max(1, cl.slots ?? 3) : 1;
        const rangeMm = cl.adjustRangeMm ?? 0;
        const axisAng = cl.adjustAxisAngleRad ?? cl.angleRad;
        const ax = Math.cos(axisAng);
        const ay = Math.sin(axisAng);
        for (let si = 0; si < slotCount; si += 1) {
          const off =
            slotCount > 1 ? -rangeMm * 0.5 + (si / (slotCount - 1)) * rangeMm : (cl.activeOffsetMm ?? 0);
          const ox = ax * off;
          const oy = ay * off;
          const sxform = (lx: number, ly: number): Point2D => {
            const p = xform(lx, ly);
            return { x: p.x + ox, y: p.y + oy };
          };
          hardwareElements.push(
            {
              id: `cl-bh-slit-${cl.name}-${side}-${si}`,
              kind: 'line',
              points: [sxform(-halfL, 0), sxform(halfL, 0)],
              attributes: attrs,
            },
            {
              id: `cl-bh-bar0-${cl.name}-${side}-${si}`,
              kind: 'line',
              points: [sxform(-halfL, -lipR * 1.15), sxform(-halfL, lipR * 1.15)],
              attributes: attrs,
            },
            {
              id: `cl-bh-bar1-${cl.name}-${side}-${si}`,
              kind: 'line',
              points: [sxform(halfL, -lipR * 1.15), sxform(halfL, lipR * 1.15)],
              attributes: attrs,
            },
            {
              id: `cl-bh-eye-${cl.name}-${side}-${si}`,
              kind: 'circle',
              center: sxform(halfL * 0.72, 0),
              radius: lipR * 0.78,
              attributes: attrs,
            },
          );
        }
      } else if (cl.kind === 'tack_button') {
        const outerR = cl.diameterMm * 0.5;
        const bezelR = outerR * 0.76;
        const punchR = Math.max(1.2, Math.min(2.0, outerR * 0.25));
        hardwareElements.push(
          {
            id: `cl-tb-outer-${cl.name}-${side}`,
            kind: 'circle',
            center: point,
            radius: outerR,
            attributes: attrs,
          },
          {
            id: `cl-tb-bezel-${cl.name}-${side}`,
            kind: 'circle',
            center: point,
            radius: bezelR,
            attributes: attrs,
          },
          {
            id: `cl-tb-punch-${cl.name}-${side}`,
            kind: 'circle',
            center: point,
            radius: punchR,
            attributes: attrs,
          },
          {
            id: `cl-tb-xh-${cl.name}-${side}`,
            kind: 'line',
            points: [xform(-punchR * 1.8, 0), xform(punchR * 1.8, 0)],
            attributes: attrs,
          },
          {
            id: `cl-tb-xv-${cl.name}-${side}`,
            kind: 'line',
            points: [xform(0, -punchR * 1.8), xform(0, punchR * 1.8)],
            attributes: attrs,
          },
        );
      } else {
        const outerR = cl.diameterMm * 0.5;
        const xR = Math.max(1.8, outerR * 0.32);
        hardwareElements.push(
          {
            id: `cl-btn-outer-${cl.name}-${side}`,
            kind: 'circle',
            center: point,
            radius: outerR,
            attributes: attrs,
          },
          {
            id: `cl-btn-x1-${cl.name}-${side}`,
            kind: 'line',
            points: [xform(-xR, -xR), xform(xR, xR)],
            attributes: attrs,
          },
          {
            id: `cl-btn-x2-${cl.name}-${side}`,
            kind: 'line',
            points: [xform(-xR, xR), xform(xR, -xR)],
            attributes: attrs,
          },
        );
      }
    } else if (cl.kind === 'tuck_lock') {
      // Authentic rectangular satchel tuck-lock (插扣): flap tongue plate + 2 rivet holes on side A;
      // lower spring catch housing + twin vertical prong slits + bottom release tab on side B!
      const hwW = cl.diameterMm * 0.45;
      const hwH = cl.diameterMm * (side === 'a' ? 0.38 : 0.48);
      const rectPts = (rx: number, ry: number, cy = 0): Point2D[] => [
        xform(-rx, cy - ry),
        xform(rx, cy - ry),
        xform(rx, cy + ry),
        xform(-rx, cy + ry),
      ];
      hardwareElements.push({
        id: `cl-${side === 'a' ? 'tuck-plate' : 'tuck-box'}-${cl.name}-${side}`,
        kind: 'polygon',
        points: rectPts(hwW, hwH),
        attributes: attrs,
      });
      if (side === 'a') {
        hardwareElements.push(
          {
            id: `cl-prong-l-${cl.name}-${side}`,
            kind: 'circle',
            center: xform(-halfProng, 0),
            radius: Math.max(1.2, cl.holeDiameterMm * 0.5),
            attributes: attrs,
          },
          {
            id: `cl-prong-r-${cl.name}-${side}`,
            kind: 'circle',
            center: xform(halfProng, 0),
            radius: Math.max(1.2, cl.holeDiameterMm * 0.5),
            attributes: attrs,
          },
          {
            id: `cl-tuck-tongue-${cl.name}-${side}`,
            kind: 'polygon',
            points: rectPts(hwW * 0.42, hwH * 0.42, hwH + hwH * 0.35),
            attributes: attrs,
          },
        );
      } else {
        hardwareElements.push(
          {
            id: `cl-slit-l-${cl.name}-${side}`,
            kind: 'line',
            points: [xform(-halfProng, -slitHalf), xform(-halfProng, slitHalf)],
            attributes: attrs,
          },
          {
            id: `cl-slit-r-${cl.name}-${side}`,
            kind: 'line',
            points: [xform(halfProng, -slitHalf), xform(halfProng, slitHalf)],
            attributes: attrs,
          },
          {
            id: `cl-tuck-release-${cl.name}-${side}`,
            kind: 'line',
            points: [xform(-hwW * 0.55, -hwH * 0.52), xform(hwW * 0.55, -hwH * 0.52)],
            attributes: attrs,
          },
        );
      }
    } else if (cl.kind === 'turn_lock') {
      const hwW = cl.diameterMm * 0.5;
      const hwH = cl.diameterMm * 0.34;
      const rectPts = (rx: number, ry: number): Point2D[] => [
        xform(-rx, -ry),
        xform(rx, -ry),
        xform(rx, ry),
        xform(-rx, ry),
      ];
      hardwareElements.push({
        id: `cl-frame-${cl.name}-${side}`,
        kind: 'polygon',
        points: rectPts(hwW, hwH),
        attributes: attrs,
      });
      if (side === 'a') {
        // Flap escutcheon keyhole cutout + flanking prong holes
        const slotRx = Math.max(2.5, cl.holeDiameterMm * 0.5);
        const slotRy = Math.max(1.8, cl.holeDiameterMm * 0.32);
        hardwareElements.push(
          {
            id: `cl-keyhole-${cl.name}-${side}`,
            kind: 'polygon',
            points: rectPts(slotRx, slotRy),
            attributes: attrs,
          },
          {
            id: `cl-prong-l-${cl.name}-${side}`,
            kind: 'circle',
            center: xform(-halfProng, 0),
            radius: 1.1,
            attributes: attrs,
          },
          {
            id: `cl-prong-r-${cl.name}-${side}`,
            kind: 'circle',
            center: xform(halfProng, 0),
            radius: 1.1,
            attributes: attrs,
          },
        );
      } else {
        // Body turn-post base plate + twin prong slits + center cross
        hardwareElements.push(
          {
            id: `cl-slit-l-${cl.name}-${side}`,
            kind: 'line',
            points: [xform(-halfProng, -slitHalf), xform(-halfProng, slitHalf)],
            attributes: attrs,
          },
          {
            id: `cl-slit-r-${cl.name}-${side}`,
            kind: 'line',
            points: [xform(halfProng, -slitHalf), xform(halfProng, slitHalf)],
            attributes: attrs,
          },
          {
            id: `cl-post-${cl.name}-${side}`,
            kind: 'circle',
            center: point,
            radius: Math.max(1.8, cl.holeDiameterMm * 0.28),
            attributes: attrs,
          },
        );
      }
    } else {
      // Magnetic snap: circular disc footprint + center guide + authentic parallel prong slits
      const outerR = cl.diameterMm * 0.5;
      hardwareElements.push(
        {
          id: `cl-disc-${cl.name}-${side}`,
          kind: 'circle',
          center: point,
          radius: outerR,
          attributes: attrs,
        },
        {
          id: `cl-center-${cl.name}-${side}`,
          kind: 'circle',
          center: point,
          radius: Math.max(1.2, cl.holeDiameterMm * 0.5),
          attributes: attrs,
        },
        {
          id: `cl-slit-l-${cl.name}-${side}`,
          kind: 'line',
          points: [xform(-halfProng, -slitHalf), xform(-halfProng, slitHalf)],
          attributes: attrs,
        },
        {
          id: `cl-slit-r-${cl.name}-${side}`,
          kind: 'line',
          points: [xform(halfProng, -slitHalf), xform(halfProng, slitHalf)],
          attributes: attrs,
        },
      );
    }
  }

  const pluginLayers = collectPluginLayers(ir, scope, contributors);
  if (hardwareElements.length > 0) {
    pluginLayers.push({
      layerId: 'HARDWARE',
      stroke: '#b45309',
      strokeWidth: 0.32,
      elements: hardwareElements,
    });
  }
  const pluginGroups = pluginLayers
    .map((layer) => {
      const dash = layer.dashArray ? ` stroke-dasharray="${escapeXml(layer.dashArray)}"` : '';
      const sw = layer.strokeWidth ?? 0.2;
      const body = layer.elements.map(renderElement).filter(Boolean).join('\n');
      return `  <g id="${escapeXml(layer.layerId)}" fill="none" stroke="${escapeXml(layer.stroke)}" stroke-width="${sw}"${dash}>\n${body}\n  </g>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(width)}mm" height="${fmt(height)}mm" viewBox="${fmt(minX)} ${fmt(minY)} ${fmt(width)} ${fmt(height)}" data-bounds-max-y="${fmt(bounds.maxY)}" data-margin="${fmt(margin)}">
  <title>${escapeXml(ir.project.name)}</title>
  <desc>Generated by LunarStitch v2 (Cordis + VFS). Coordinates and dimensions are millimetres.</desc>
  <g id="CUT" fill="none" stroke="#111111" stroke-width="0.35">
${cutPaths}
  </g>
  <g id="STITCH_MARK" fill="none" stroke="#2563eb" stroke-width="0.22" stroke-dasharray="2 1">
${markPaths}
  </g>
${pluginGroups}
</svg>
`;
}

export function exportLayeredDxf(
  ir: LunarIr,
  contributors: ExportLayerContributor[],
  options: ScopeOptions & { scope?: FabricationScope } = {},
): string {
  const scope = options.scope ?? createFabricationScope(ir, options);
  let output =
    dxfPair(0, 'SECTION') +
    dxfPair(2, 'HEADER') +
    dxfPair(9, '$ACADVER') +
    dxfPair(1, 'AC1009') +
    dxfPair(9, '$INSUNITS') +
    dxfPair(70, 4) +
    dxfPair(0, 'ENDSEC') +
    dxfPair(0, 'SECTION') +
    dxfPair(2, 'ENTITIES');

  const polyline = (points: Point2D[], layer: string, closed: boolean): string => {
    let chunk =
      dxfPair(0, 'POLYLINE') + dxfPair(8, layer) + dxfPair(66, 1) + dxfPair(70, closed ? 1 : 0);
    for (const pt of points) {
      chunk +=
        dxfPair(0, 'VERTEX') +
        dxfPair(8, layer) +
        dxfPair(10, dxfFmt(pt.x)) +
        dxfPair(20, dxfFmt(pt.y)) +
        dxfPair(30, 0);
    }
    return chunk + dxfPair(0, 'SEQEND') + dxfPair(8, layer);
  };

  const circle = (center: Point2D, radius: number, layer: string): string =>
    dxfPair(0, 'CIRCLE') +
    dxfPair(8, layer) +
    dxfPair(10, dxfFmt(center.x)) +
    dxfPair(20, dxfFmt(center.y)) +
    dxfPair(30, 0) +
    dxfPair(40, dxfFmt(radius));

  for (const panel of scope.panels) output += polyline(panel.outline, 'CUT', true);
  for (const path of scope.paths) output += polyline(path.points, 'STITCH_MARK', false);

  for (const hw of scope.hardware) {
    if (hw.kind === 'buttonhole') {
      const halfL = hw.lengthMm * 0.5;
      const ca = Math.cos(hw.angleRad);
      const sa = Math.sin(hw.angleRad);
      const eyeR = Math.max(1.6, hw.diameterMm * 0.45);
      const pStart = { x: hw.point.x - ca * halfL, y: hw.point.y - sa * halfL };
      const pEnd = { x: hw.point.x + ca * halfL, y: hw.point.y + sa * halfL };
      output += polyline([pStart, pEnd], 'HARDWARE', false);
      output += circle(pStart, eyeR, 'HARDWARE');
    } else if (hw.kind === 'bartack') {
      const halfL = hw.lengthMm * 0.5;
      const ca = Math.cos(hw.angleRad);
      const sa = Math.sin(hw.angleRad);
      output += polyline(
        [
          { x: hw.point.x - ca * halfL, y: hw.point.y - sa * halfL },
          { x: hw.point.x + ca * halfL, y: hw.point.y + sa * halfL },
        ],
        'HARDWARE',
        false,
      );
    } else if (hw.kind === 'd_ring') {
      const halfW = hw.diameterMm * 0.5;
      const ca = Math.cos(hw.angleRad);
      const sa = Math.sin(hw.angleRad);
      const px = -sa;
      const py = ca;
      const xform = (lx: number, ly: number): Point2D => ({
        x: hw.point.x + ca * lx + px * ly,
        y: hw.point.y + sa * lx + py * ly,
      });
      const archPts: Point2D[] = [];
      for (let i = 0; i <= 12; i += 1) {
        const ang = (i / 12) * Math.PI;
        archPts.push(xform(Math.cos(ang) * halfW, Math.sin(ang) * halfW * 0.85));
      }
      output += polyline(archPts, 'HARDWARE', true);
      output += polyline(
        [
          xform(-halfW * 0.82, -halfW * 0.85),
          xform(halfW * 0.82, -halfW * 0.85),
          xform(halfW * 0.82, 0),
          xform(-halfW * 0.82, 0),
        ],
        'HARDWARE',
        true,
      );
    } else {
      const outerR = hw.diameterMm * 0.5;
      const crossR = Math.max(outerR * 1.35, outerR + 1.8);
      output += circle(hw.point, outerR, 'HARDWARE');
      if (hw.holeDiameterMm > 0.1) {
        output += circle(hw.point, hw.holeDiameterMm * 0.5, 'HARDWARE');
      }
      output += polyline(
        [
          { x: hw.point.x - crossR, y: hw.point.y },
          { x: hw.point.x + crossR, y: hw.point.y },
        ],
        'HARDWARE',
        false,
      );
      output += polyline(
        [
          { x: hw.point.x, y: hw.point.y - crossR },
          { x: hw.point.x, y: hw.point.y + crossR },
        ],
        'HARDWARE',
        false,
      );
    }
  }

  for (const entry of scope.closures) {
    const { closure: cl, side, point } = entry;
    const ca = Math.cos(cl.angleRad);
    const sa = Math.sin(cl.angleRad);
    const px = -sa;
    const py = ca;
    const xform = (lx: number, ly: number): Point2D => ({
      x: point.x + ca * lx + px * ly,
      y: point.y + sa * lx + py * ly,
    });
    const halfProng = cl.prongSpacingMm * 0.5;
    const slitHalf = 1.6;
    if (cl.kind === 'tri_glide') {
      const axisAng = cl.adjustAxisAngleRad ?? cl.angleRad;
      const ax = Math.cos(axisAng);
      const ay = Math.sin(axisAng);
      const tx = -ay;
      const ty = ax;
      const halfL = Math.max(8, (cl.hardwareLengthMm ?? 26) * 0.5);
      const halfW = Math.max(10, (cl.hardwareWidthMm ?? cl.diameterMm) * 0.5);
      const atFrame = (along: number, across: number): Point2D => ({
        x: point.x + ax * along + tx * across,
        y: point.y + ay * along + ty * across,
      });
      if (side === 'a') {
        const curOff = cl.activeOffsetMm ?? 0;
        const barHalf = Math.max(1.8, halfL * 0.16);
        const slotOuter = halfL * 0.72;
        const slotHalfW = halfW * 0.82;
        const rectA = (a0: number, a1: number, wHalf: number): Point2D[] => [
          atFrame(curOff + a0, -wHalf),
          atFrame(curOff + a1, -wHalf),
          atFrame(curOff + a1, wHalf),
          atFrame(curOff + a0, wHalf),
        ];
        output += polyline(rectA(-halfL, halfL, halfW), 'HARDWARE', true);
        output += polyline(rectA(-slotOuter, -barHalf, slotHalfW), 'HARDWARE', true);
        output += polyline(rectA(barHalf, slotOuter, slotHalfW), 'HARDWARE', true);
        const rangeMm = cl.adjustRangeMm ?? 0;
        if (rangeMm > 1) {
          const hr = rangeMm * 0.5;
          const tickW = halfW * 0.45;
          output += polyline([atFrame(-hr, 0), atFrame(hr, 0)], 'HARDWARE', false);
          output += polyline([atFrame(-hr, -tickW), atFrame(-hr, tickW)], 'HARDWARE', false);
          output += polyline([atFrame(hr, -tickW), atFrame(hr, tickW)], 'HARDWARE', false);
        }
      } else {
        const boxHalfL = Math.max(5.5, halfL * 0.48);
        const boxHalfW = halfW * 0.84;
        output += polyline(
          [
            atFrame(-boxHalfL, -boxHalfW),
            atFrame(boxHalfL, -boxHalfW),
            atFrame(boxHalfL, boxHalfW),
            atFrame(-boxHalfL, boxHalfW),
          ],
          'HARDWARE',
          true,
        );
        output += polyline([atFrame(-boxHalfL, -boxHalfW), atFrame(boxHalfL, boxHalfW)], 'HARDWARE', false);
        output += polyline([atFrame(-boxHalfL, boxHalfW), atFrame(boxHalfL, -boxHalfW)], 'HARDWARE', false);
        const keeperOff = -44;
        const kHalfL = 6.0;
        const kHalfW = halfW * 0.96;
        output += polyline(
          [
            atFrame(keeperOff - kHalfL, -kHalfW),
            atFrame(keeperOff + kHalfL, -kHalfW),
            atFrame(keeperOff + kHalfL, kHalfW),
            atFrame(keeperOff - kHalfL, kHalfW),
          ],
          'HARDWARE',
          true,
        );
      }
    } else if (cl.kind === 'button' || cl.kind === 'tack_button') {
      if (side === 'a') {
        const halfL = Math.max(5.5, cl.holeDiameterMm * 0.5);
        const lipR = Math.max(1.4, cl.diameterMm * 0.13);
        const slotCount = cl.adjustRangeMm && cl.adjustRangeMm > 0 ? Math.max(1, cl.slots ?? 3) : 1;
        const rangeMm = cl.adjustRangeMm ?? 0;
        const axisAng = cl.adjustAxisAngleRad ?? cl.angleRad;
        const ax = Math.cos(axisAng);
        const ay = Math.sin(axisAng);
        for (let si = 0; si < slotCount; si += 1) {
          const off =
            slotCount > 1 ? -rangeMm * 0.5 + (si / (slotCount - 1)) * rangeMm : (cl.activeOffsetMm ?? 0);
          const ox = ax * off;
          const oy = ay * off;
          const sxform = (lx: number, ly: number): Point2D => {
            const p = xform(lx, ly);
            return { x: p.x + ox, y: p.y + oy };
          };
          output += polyline([sxform(-halfL, 0), sxform(halfL, 0)], 'HARDWARE', false);
          output += polyline([sxform(-halfL, -lipR * 1.15), sxform(-halfL, lipR * 1.15)], 'HARDWARE', false);
          output += polyline([sxform(halfL, -lipR * 1.15), sxform(halfL, lipR * 1.15)], 'HARDWARE', false);
          output += circle(sxform(halfL * 0.72, 0), lipR * 0.78, 'HARDWARE');
        }
      } else if (cl.kind === 'tack_button') {
        const outerR = cl.diameterMm * 0.5;
        const punchR = Math.max(1.2, Math.min(2.0, outerR * 0.25));
        output += circle(point, outerR, 'HARDWARE');
        output += circle(point, outerR * 0.76, 'HARDWARE');
        output += circle(point, punchR, 'HARDWARE');
      } else {
        const outerR = cl.diameterMm * 0.5;
        const xR = Math.max(1.8, outerR * 0.32);
        output += circle(point, outerR, 'HARDWARE');
        output += polyline([xform(-xR, -xR), xform(xR, xR)], 'HARDWARE', false);
        output += polyline([xform(-xR, xR), xform(xR, -xR)], 'HARDWARE', false);
      }
    } else if (cl.kind === 'tuck_lock') {
      const hwW = cl.diameterMm * 0.45;
      const hwH = cl.diameterMm * (side === 'a' ? 0.38 : 0.48);
      output += polyline(
        [xform(-hwW, -hwH), xform(hwW, -hwH), xform(hwW, hwH), xform(-hwW, hwH)],
        'HARDWARE',
        true,
      );
      if (side === 'a') {
        output += circle(xform(-halfProng, 0), Math.max(1.2, cl.holeDiameterMm * 0.5), 'HARDWARE');
        output += circle(xform(halfProng, 0), Math.max(1.2, cl.holeDiameterMm * 0.5), 'HARDWARE');
      } else {
        output += polyline([xform(-halfProng, -slitHalf), xform(-halfProng, slitHalf)], 'HARDWARE', false);
        output += polyline([xform(halfProng, -slitHalf), xform(halfProng, slitHalf)], 'HARDWARE', false);
      }
    } else if (cl.kind === 'turn_lock') {
      const hwW = cl.diameterMm * 0.5;
      const hwH = cl.diameterMm * 0.34;
      output += polyline(
        [xform(-hwW, -hwH), xform(hwW, -hwH), xform(hwW, hwH), xform(-hwW, hwH)],
        'HARDWARE',
        true,
      );
      if (side === 'a') {
        const sRx = Math.max(2.5, cl.holeDiameterMm * 0.5);
        const sRy = Math.max(1.8, cl.holeDiameterMm * 0.32);
        output += polyline(
          [xform(-sRx, -sRy), xform(sRx, -sRy), xform(sRx, sRy), xform(-sRx, sRy)],
          'HARDWARE',
          true,
        );
        output += circle(xform(-halfProng, 0), 1.1, 'HARDWARE');
        output += circle(xform(halfProng, 0), 1.1, 'HARDWARE');
      } else {
        output += polyline([xform(-halfProng, -slitHalf), xform(-halfProng, slitHalf)], 'HARDWARE', false);
        output += polyline([xform(halfProng, -slitHalf), xform(halfProng, slitHalf)], 'HARDWARE', false);
        output += circle(point, Math.max(1.8, cl.holeDiameterMm * 0.28), 'HARDWARE');
      }
    } else {
      output += circle(point, cl.diameterMm * 0.5, 'HARDWARE');
      output += circle(point, Math.max(1.2, cl.holeDiameterMm * 0.5), 'HARDWARE');
      output += polyline([xform(-halfProng, -slitHalf), xform(-halfProng, slitHalf)], 'HARDWARE', false);
      output += polyline([xform(halfProng, -slitHalf), xform(halfProng, slitHalf)], 'HARDWARE', false);
    }
  }

  for (const layer of collectPluginLayers(ir, scope, contributors)) {
    for (const el of layer.elements) {
      if (el.kind === 'circle' && el.center && el.radius !== undefined) {
        output += circle(el.center, el.radius, layer.layerId);
      } else if (el.kind === 'polygon' && el.points) {
        output += polyline(el.points, layer.layerId, true);
      } else if ((el.kind === 'polyline' || el.kind === 'line') && el.points) {
        output += polyline(el.points, layer.layerId, false);
      }
    }
  }

  output += dxfPair(0, 'ENDSEC') + dxfPair(0, 'EOF');
  return output;
}

export interface FabricationBundle {
  manifest: Record<string, unknown>;
  files: Record<string, string>;
}

export function createFabricationBundle(
  ir: LunarIr,
  contributors: ExportLayerContributor[],
  options: { margin?: number; coordinateMode?: 'preserve' | 'local' } = {},
): FabricationBundle {
  const margin = options.margin ?? 10;
  const coordinateMode = options.coordinateMode ?? 'local';
  const files: Record<string, string> = {};
  const materialNames = [
    ...new Set(Object.values(ir.panels).map((panel) => panel.material)),
  ];

  const materialEntries: Array<Record<string, unknown>> = [];
  for (const materialName of materialNames) {
    const slug = materialName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'material';
    const dir = `materials/${slug}`;
    const scope = createFabricationScope(ir, { material: materialName, coordinateMode });
    const pluginLayers = collectPluginLayers(ir, scope, contributors);

    const svg = exportLayeredSvg(ir, contributors, { margin, scope });
    const dxf = exportLayeredDxf(ir, contributors, { scope });
    files[`${dir}/cut.svg`] = svg;
    files[`${dir}/cut.dxf`] = dxf;

    const jobFiles: Record<string, string> = {
      svg: `${dir}/cut.svg`,
      dxf: `${dir}/cut.dxf`,
      manifest: `${dir}/manifest.json`,
    };
    for (const layer of pluginLayers) {
      for (const extra of layer.extraFiles ?? []) {
        files[`${dir}/${extra.fileName}`] = extra.content;
        jobFiles[extra.fileName] = `${dir}/${extra.fileName}`;
      }
    }

    const jobManifest = {
      schemaVersion: 'lunarstitch.fabrication-job/2',
      project: ir.project.name,
      material: materialName,
      family: ir.materials[materialName]?.family ?? 'unknown',
      coordinateMode,
      placementMode: 'authored',
      nestingApplied: false,
      machiningReady: false,
      panelNames: scope.panelNames,
      partNames: scope.partNames,
      layers: ['CUT', 'STITCH_MARK', ...pluginLayers.map((l) => l.layerId)],
      outputBoundsMm: scope.coordinates.outputBounds,
      files: jobFiles,
    };
    files[`${dir}/manifest.json`] = JSON.stringify(jobManifest, null, 2) + '\n';
    materialEntries.push({
      material: materialName,
      directory: dir,
      panels: scope.panelNames,
      files: jobFiles,
    });
  }

  const manifest = {
    schemaVersion: 'lunarstitch.fabrication-bundle/2',
    project: ir.project,
    coordinateMode,
    nestingApplied: false,
    machiningReady: false,
    materials: materialEntries,
    files: ['manifest.json', ...Object.keys(files).sort()],
  };
  files['manifest.json'] = JSON.stringify(manifest, null, 2) + '\n';
  return { manifest, files };
}
