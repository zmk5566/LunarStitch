import type {
  ExportLayerContributor,
  ExportLayerElement,
  LunarIr,
  Point2D,
} from '@lunarstitch/core';
import { collectPluginLayers } from './exporters.ts';
import { createFabricationScope, type FabricationScope, type ScopeOptions } from './scope.ts';

export type PdfPaperFormat = 'a4' | 'a0' | 'letter';

export interface TiledPdfExportOptions extends ScopeOptions {
  paper?: PdfPaperFormat;
  /** Printable margin on all 4 sides in mm (default: 12mm for A4/Letter, 15mm for A0). */
  marginMm?: number;
  /** Include 50mm x 50mm scale calibration square on tile R1C1 (default: true). */
  includeCalibrationSquare?: boolean;
  scope?: FabricationScope;
}

export interface TiledPdfResult {
  bytes: Uint8Array;
  paper: PdfPaperFormat;
  pageWidthMm: number;
  pageHeightMm: number;
  cols: number;
  rows: number;
  pageCount: number;
  calibrationSquareMm: number;
}

const MM_TO_PT = 72 / 25.4;

const PAPER_SIZES_MM: Record<PdfPaperFormat, { width: number; height: number; defaultMargin: number }> = {
  a4: { width: 210, height: 297, defaultMargin: 12 },
  letter: { width: 215.9, height: 279.4, defaultMargin: 12 },
  a0: { width: 841, height: 1189, defaultMargin: 15 },
};

const ptFmt = (v: number) => Number(v.toFixed(3)).toString();

function escapePdfText(text: string): string {
  // PDF standard Type1 Helvetica supports ASCII cleanly; transliterate common Unicode symbols
  const ascii = text
    .replaceAll('×', 'x')
    .replaceAll('·', '-')
    .replaceAll('—', '-')
    .replaceAll('–', '-')
    .replaceAll('²', '2')
    .replace(/[^\x20-\x7e]/g, '?');
  return ascii.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)');
}

function pdfCirclePath(cxPt: number, cyPt: number, rPt: number): string {
  // Standard 4-segment cubic Bezier circle approximation (k = 0.5522847498)
  const k = rPt * 0.55228475;
  return [
    `${ptFmt(cxPt + rPt)} ${ptFmt(cyPt)} m`,
    `${ptFmt(cxPt + rPt)} ${ptFmt(cyPt + k)} ${ptFmt(cxPt + k)} ${ptFmt(cyPt + rPt)} ${ptFmt(cxPt)} ${ptFmt(cyPt + rPt)} c`,
    `${ptFmt(cxPt - k)} ${ptFmt(cyPt + rPt)} ${ptFmt(cxPt - rPt)} ${ptFmt(cyPt + k)} ${ptFmt(cxPt - rPt)} ${ptFmt(cyPt)} c`,
    `${ptFmt(cxPt - rPt)} ${ptFmt(cyPt - k)} ${ptFmt(cxPt - k)} ${ptFmt(cyPt - rPt)} ${ptFmt(cxPt)} ${ptFmt(cyPt - rPt)} c`,
    `${ptFmt(cxPt + k)} ${ptFmt(cyPt - rPt)} ${ptFmt(cxPt + rPt)} ${ptFmt(cyPt - k)} ${ptFmt(cxPt + rPt)} ${ptFmt(cyPt)} c`,
    'S',
  ].join('\n');
}

function strokePolyline(
  pts: Point2D[],
  toPtX: (xMm: number) => number,
  toPtY: (yMm: number) => number,
  closed: boolean,
): string {
  if (pts.length < 2) return '';
  const cmds: string[] = [`${ptFmt(toPtX(pts[0].x))} ${ptFmt(toPtY(pts[0].y))} m`];
  for (let i = 1; i < pts.length; i += 1) {
    cmds.push(`${ptFmt(toPtX(pts[i].x))} ${ptFmt(toPtY(pts[i].y))} l`);
  }
  cmds.push(closed ? 's' : 'S');
  return cmds.join('\n');
}

function buildPdfDocument(
  pageWidthPt: number,
  pageHeightPt: number,
  pageStreams: string[],
  metadata: { title: string; creator: string },
): Uint8Array {
  const encoder = new TextEncoder();
  const objects: string[] = [];

  // Obj 1: Catalog
  // Obj 2: Pages
  // Obj 3: Helvetica Font
  // Obj 4: Info dict
  // Per page i: Obj (5 + 2*i) = Page, Obj (6 + 2*i) = Content stream
  const pageObjIds = pageStreams.map((_, i) => 5 + i * 2);

  objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageStreams.length} >>\nendobj\n`,
  );
  objects.push(
    `3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`,
  );
  objects.push(
    `4 0 obj\n<< /Title (${escapePdfText(metadata.title)}) /Creator (${escapePdfText(metadata.creator)}) /Producer (LunarStitch v2 1:1 Vector PDF Exporter) >>\nendobj\n`,
  );

  for (let i = 0; i < pageStreams.length; i += 1) {
    const pageId = 5 + i * 2;
    const streamId = 6 + i * 2;
    const content = pageStreams[i];
    const byteLen = encoder.encode(content).byteLength;
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ptFmt(pageWidthPt)} ${ptFmt(pageHeightPt)}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${streamId} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${streamId} 0 obj\n<< /Length ${byteLen} >>\nstream\n${content}\nendstream\nendobj\n`,
    );
  }

  const header = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const chunks: Uint8Array[] = [encoder.encode(header)];
  let offset = chunks[0].byteLength;
  const offsets: number[] = [0]; // obj 0 free entry

  for (const objStr of objects) {
    offsets.push(offset);
    const bytes = encoder.encode(objStr);
    chunks.push(bytes);
    offset += bytes.byteLength;
  }

  const xrefStart = offset;
  const xrefLines = [`xref`, `0 ${offsets.length}`, `0000000000 65535 f `];
  for (let i = 1; i < offsets.length; i += 1) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n `);
  }
  const trailer = [
    ...xrefLines,
    `trailer`,
    `<< /Size ${offsets.length} /Root 1 0 R /Info 4 0 R >>`,
    `startxref`,
    String(xrefStart),
    `%%EOF\n`,
  ].join('\n');
  chunks.push(encoder.encode(trailer));

  const totalLen = chunks.reduce((acc, c) => acc + c.byteLength, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.byteLength;
  }
  return out;
}

/**
 * Exports a true 1:1 physical-millimeter tiled vector PDF (A4, Letter, or A0)
 * ready for home/studio printing and cutting-table assembly.
 *
 * Includes:
 * - Exact `72 / 25.4 pt/mm` physical scale (0% scaling distortion)
 * - `50 mm x 50 mm` calibration test square on tile `[R1C1]`
 * - Assembly margin borders, tile index coordinates (`[R1C1]`), and corner registration crosshairs
 * - Layered vector CUT, STITCH_MARK, PUNCH, DART, NOTCH, GRAINLINE, HARDWARE & closure geometry
 */
export function exportTiledPdf(
  ir: LunarIr,
  contributors: ExportLayerContributor[],
  options: TiledPdfExportOptions = {},
): TiledPdfResult {
  const paper: PdfPaperFormat = options.paper ?? 'a4';
  const spec = PAPER_SIZES_MM[paper];
  const marginMm = options.marginMm ?? spec.defaultMargin;
  const includeCal = options.includeCalibrationSquare ?? true;
  const scope = options.scope ?? createFabricationScope(ir, options);
  const pluginLayers = collectPluginLayers(ir, scope, contributors);

  const bounds = scope.coordinates.outputBounds;
  const padMm = 6;
  const contentMinX = bounds.minX - padMm;
  const contentMinY = bounds.minY - padMm;
  const contentW = Math.max(10, bounds.maxX - bounds.minX + padMm * 2);
  const contentH = Math.max(10, bounds.maxY - bounds.minY + padMm * 2);

  const usableW = Math.max(40, spec.width - marginMm * 2);
  const usableH = Math.max(40, spec.height - marginMm * 2);
  const cols = Math.max(1, Math.ceil(contentW / usableW));
  const rows = Math.max(1, Math.ceil(contentH / usableH));

  const pageWidthPt = spec.width * MM_TO_PT;
  const pageHeightPt = spec.height * MM_TO_PT;
  const marginPt = marginMm * MM_TO_PT;
  const usableWPt = usableW * MM_TO_PT;
  const usableHPt = usableH * MM_TO_PT;

  const pageStreams: string[] = [];

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      // Row 0 is the TOP row of the pattern sheet so printed tiles assemble top-to-bottom naturally
      const tileMinX = contentMinX + col * usableW;
      const tileMaxY = contentMinY + contentH - row * usableH;
      const tileMinY = tileMaxY - usableH;

      const toPtX = (xMm: number) => (marginMm + (xMm - tileMinX)) * MM_TO_PT;
      const toPtY = (yMm: number) => (marginMm + (yMm - tileMinY)) * MM_TO_PT;

      const ops: string[] = [];

      // 1. Assembly border + corner registration crosshairs (outside clip box)
      ops.push('q');
      ops.push('0.72 0.72 0.72 RG 0.4 w [4 3] 0 d');
      ops.push(`${ptFmt(marginPt)} ${ptFmt(marginPt)} ${ptFmt(usableWPt)} ${ptFmt(usableHPt)} re S`);
      ops.push('[] 0 d 0.45 0.45 0.45 RG 0.55 w');
      const crossPt = 4.5 * MM_TO_PT;
      const corners: Array<[number, number]> = [
        [marginPt, marginPt],
        [marginPt + usableWPt, marginPt],
        [marginPt, marginPt + usableHPt],
        [marginPt + usableWPt, marginPt + usableHPt],
      ];
      for (const [cx, cy] of corners) {
        ops.push(`${ptFmt(cx - crossPt)} ${ptFmt(cy)} m ${ptFmt(cx + crossPt)} ${ptFmt(cy)} l S`);
        ops.push(`${ptFmt(cx)} ${ptFmt(cy - crossPt)} m ${ptFmt(cx)} ${ptFmt(cy + crossPt)} l S`);
        ops.push(pdfCirclePath(cx, cy, 1.8 * MM_TO_PT));
      }

      // Header & footer tile identification
      const headerLabel = `[R${row + 1}C${col + 1} / ${rows}x${cols}]  ${ir.project.name}  -  1:1 Scale (${paper.toUpperCase()})`;
      ops.push('0.25 0.25 0.25 rg');
      ops.push(`BT /F1 8 Tf ${ptFmt(marginPt)} ${ptFmt(pageHeightPt - marginPt * 0.65)} Td (${escapePdfText(headerLabel)}) Tj ET`);
      ops.push(
        `BT /F1 6.5 Tf ${ptFmt(marginPt)} ${ptFmt(marginPt * 0.42)} Td (${escapePdfText(
          'LunarStitch v2  -  Print at 100% / Actual Size (Do NOT Fit to Page)  -  Align corner crosshairs',
        )}) Tj ET`,
      );
      ops.push('Q');

      // 2. Clip strictly to printable tile region
      ops.push('q');
      ops.push(`${ptFmt(marginPt)} ${ptFmt(marginPt)} ${ptFmt(usableWPt)} ${ptFmt(usableHPt)} re W n`);

      // 2a. Calibration 50mm x 50mm test square on top-right of R1C1 (inside margin, unobtrusive)
      if (includeCal && row === 0 && col === 0) {
        const calMm = 50;
        const calPt = calMm * MM_TO_PT;
        const calX = marginPt + usableWPt - calPt - 4 * MM_TO_PT;
        const calY = marginPt + usableHPt - calPt - 4 * MM_TO_PT;
        ops.push('0.15 0.45 0.72 RG 0.8 w [] 0 d');
        ops.push(`${ptFmt(calX)} ${ptFmt(calY)} ${ptFmt(calPt)} ${ptFmt(calPt)} re S`);
        // 10mm reference ticks inside calibration box
        ops.push('0.4 w');
        ops.push(`${ptFmt(calX)} ${ptFmt(calY + calPt * 0.5)} m ${ptFmt(calX + calPt)} ${ptFmt(calY + calPt * 0.5)} l S`);
        ops.push(`${ptFmt(calX + calPt * 0.5)} ${ptFmt(calY)} m ${ptFmt(calX + calPt * 0.5)} ${ptFmt(calY + calPt)} l S`);
        ops.push('0.15 0.45 0.72 rg');
        ops.push(`BT /F1 7 Tf ${ptFmt(calX + 4)} ${ptFmt(calY + calPt - 11)} Td (SCALE TEST: 50 x 50 mm) Tj ET`);
        ops.push(`BT /F1 6.5 Tf ${ptFmt(calX + 4)} ${ptFmt(calY + 5)} Td (1.969 x 1.969 in  -  1:1) Tj ET`);
      }

      // 2b. CUT outlines (solid crisp black) + Panel name / material labels
      ops.push('0 0 0 RG 0.75 w [] 0 d');
      for (const panel of scope.panels) {
        if (panel.outline.length >= 2) {
          ops.push(strokePolyline(panel.outline, toPtX, toPtY, true));
        }
        if (panel.sewOutline && panel.sewOutline.length >= 2) {
          ops.push('0.12 0.42 0.74 RG 0.45 w [3 2] 0 d');
          ops.push(strokePolyline(panel.sewOutline, toPtX, toPtY, true));
          ops.push('0 0 0 RG 0.75 w [] 0 d');
        }
        // Panel center label
        let cx = 0;
        let cy = 0;
        for (const p of panel.outline) {
          cx += p.x;
          cy += p.y;
        }
        if (panel.outline.length > 0) {
          cx /= panel.outline.length;
          cy /= panel.outline.length;
          ops.push('0.15 0.15 0.15 rg');
          ops.push(
            `BT /F1 8 Tf ${ptFmt(toPtX(cx) - 24)} ${ptFmt(toPtY(cy) + 3)} Td (${escapePdfText(panel.name)}) Tj ET`,
          );
          ops.push('0.4 0.4 0.4 rg');
          ops.push(
            `BT /F1 6.5 Tf ${ptFmt(toPtX(cx) - 24)} ${ptFmt(toPtY(cy) - 6)} Td (${escapePdfText(
              `${panel.material} (${Math.round(panel.width)}x${Math.round(panel.height)}mm)`,
            )}) Tj ET`,
          );
        }
      }

      // 2c. STITCH_MARK paths (dashed crimson)
      if (scope.paths.length > 0) {
        ops.push('0.68 0.15 0.22 RG 0.5 w [3 2] 0 d');
        for (const p of scope.paths) {
          if (p.points.length >= 2) {
            ops.push(strokePolyline(p.points, toPtX, toPtY, false));
          }
        }
      }

      // 2d. Plugin layers (PUNCH, GRAINLINE, NOTCH, DART, SEAM_ALLOWANCE)
      const renderPluginElement = (el: ExportLayerElement) => {
        if ((el.kind === 'polygon' || el.kind === 'polyline' || el.kind === 'line') && el.points) {
          ops.push(strokePolyline(el.points, toPtX, toPtY, el.kind === 'polygon'));
        } else if (el.kind === 'circle' && el.center && el.radius !== undefined) {
          ops.push(pdfCirclePath(toPtX(el.center.x), toPtY(el.center.y), el.radius * MM_TO_PT));
        } else if (el.kind === 'text' && el.center && el.text) {
          ops.push(`BT /F1 6.5 Tf ${ptFmt(toPtX(el.center.x))} ${ptFmt(toPtY(el.center.y))} Td (${escapePdfText(el.text)}) Tj ET`);
        }
      };

      for (const layer of pluginLayers) {
        if (layer.layerId === 'SEW_LINE') {
          // Already stroked cleanly above directly from `panel.sewOutline`
          continue;
        }
        if (layer.layerId === 'EDGE_FINISH') {
          ops.push('0.75 0.07 0.24 RG 0.48 w [2.2 1.4] 0 d');
        } else if (layer.layerId === 'FOLD') {
          ops.push('0.49 0.23 0.93 RG 0.5 w [5 2 1.5 2] 0 d');
        } else if (layer.layerId === 'ZIPPER') {
          ops.push('0.71 0.33 0.04 RG 0.45 w [] 0 d');
        } else if (layer.layerId === 'PUNCH') {
          ops.push('0.58 0.11 0.11 RG 0.35 w [] 0 d');
        } else if (layer.layerId === 'GRAINLINE') {
          ops.push('0.18 0.48 0.32 RG 0.55 w [] 0 d');
        } else if (layer.layerId === 'DART') {
          ops.push('0.65 0.32 0.08 RG 0.55 w [2 1.5] 0 d');
        } else {
          ops.push('0.2 0.42 0.68 RG 0.45 w [] 0 d');
        }
        for (const el of layer.elements) {
          renderPluginElement(el);
        }
      }

      // 2e. Authoritative HARDWARE & Closures (amber)
      if (scope.hardware.length > 0 || scope.closures.length > 0) {
        ops.push('0.72 0.42 0.04 RG 0.6 w [] 0 d');
        for (const hw of scope.hardware) {
          const cx = toPtX(hw.point.x);
          const cy = toPtY(hw.point.y);
          ops.push(pdfCirclePath(cx, cy, Math.max(0.8, hw.diameterMm * 0.5) * MM_TO_PT));
          if (hw.holeDiameterMm > 0) {
            ops.push(pdfCirclePath(cx, cy, Math.max(0.5, hw.holeDiameterMm * 0.5) * MM_TO_PT));
          }
        }
        for (const item of scope.closures) {
          const { closure, side, point } = item;
          const rMm = Math.max(4, closure.diameterMm * 0.5);
          if (closure.kind === 'tri_glide') {
            const axisAng = closure.adjustAxisAngleRad ?? closure.angleRad;
            const ax = Math.cos(axisAng);
            const ay = Math.sin(axisAng);
            const tx = -ay;
            const ty = ax;
            const halfL = Math.max(8, (closure.hardwareLengthMm ?? 26) * 0.5);
            const halfW = Math.max(10, (closure.hardwareWidthMm ?? closure.diameterMm) * 0.5);
            const atFrame = (along: number, across: number) => ({
              x: point.x + ax * along + tx * across,
              y: point.y + ay * along + ty * across,
            });
            if (side === 'a') {
              const curOff = closure.activeOffsetMm ?? 0;
              const barHalf = Math.max(1.8, halfL * 0.16);
              const slotOuter = halfL * 0.72;
              const slotHalfW = halfW * 0.82;
              const rectA = (a0: number, a1: number, wHalf: number) => [
                atFrame(curOff + a0, -wHalf),
                atFrame(curOff + a1, -wHalf),
                atFrame(curOff + a1, wHalf),
                atFrame(curOff + a0, wHalf),
              ];
              ops.push(strokePolyline(rectA(-halfL, halfL, halfW), toPtX, toPtY, true));
              ops.push(strokePolyline(rectA(-slotOuter, -barHalf, slotHalfW), toPtX, toPtY, true));
              ops.push(strokePolyline(rectA(barHalf, slotOuter, slotHalfW), toPtX, toPtY, true));
              const rangeMm = closure.adjustRangeMm ?? 0;
              if (rangeMm > 1) {
                const hr = rangeMm * 0.5;
                ops.push(strokePolyline([atFrame(-hr, 0), atFrame(hr, 0)], toPtX, toPtY, false));
              }
            } else {
              const boxHalfL = Math.max(5.5, halfL * 0.48);
              const boxHalfW = halfW * 0.84;
              ops.push(
                strokePolyline(
                  [
                    atFrame(-boxHalfL, -boxHalfW),
                    atFrame(boxHalfL, -boxHalfW),
                    atFrame(boxHalfL, boxHalfW),
                    atFrame(-boxHalfL, boxHalfW),
                  ],
                  toPtX,
                  toPtY,
                  true,
                ),
              );
              const keeperOff = -44;
              const kHalfL = 6.0;
              const kHalfW = halfW * 0.96;
              ops.push(
                strokePolyline(
                  [
                    atFrame(keeperOff - kHalfL, -kHalfW),
                    atFrame(keeperOff + kHalfL, -kHalfW),
                    atFrame(keeperOff + kHalfL, kHalfW),
                    atFrame(keeperOff - kHalfL, kHalfW),
                  ],
                  toPtX,
                  toPtY,
                  true,
                ),
              );
            }
          } else if (closure.kind === 'button' || closure.kind === 'tack_button') {
            if (side === 'a') {
              const halfL = Math.max(5.5, closure.holeDiameterMm * 0.5);
              const ca = Math.cos(closure.angleRad);
              const sa = Math.sin(closure.angleRad);
              const slotCount =
                closure.adjustRangeMm && closure.adjustRangeMm > 0 ? Math.max(1, closure.slots ?? 3) : 1;
              const rangeMm = closure.adjustRangeMm ?? 0;
              const axisAng = closure.adjustAxisAngleRad ?? closure.angleRad;
              const ax = Math.cos(axisAng);
              const ay = Math.sin(axisAng);
              for (let si = 0; si < slotCount; si += 1) {
                const off =
                  slotCount > 1
                    ? -rangeMm * 0.5 + (si / (slotCount - 1)) * rangeMm
                    : (closure.activeOffsetMm ?? 0);
                const cx = point.x + ax * off;
                const cy = point.y + ay * off;
                ops.push(
                  strokePolyline(
                    [
                      { x: cx - ca * halfL, y: cy - sa * halfL },
                      { x: cx + ca * halfL, y: cy + sa * halfL },
                    ],
                    toPtX,
                    toPtY,
                    false,
                  ),
                );
                ops.push(
                  pdfCirclePath(
                    toPtX(cx + ca * halfL * 0.72),
                    toPtY(cy + sa * halfL * 0.72),
                    Math.max(1.1, rMm * 0.22) * MM_TO_PT,
                  ),
                );
              }
            } else {
              ops.push(pdfCirclePath(toPtX(point.x), toPtY(point.y), rMm * MM_TO_PT));
              if (closure.kind === 'tack_button') {
                ops.push(pdfCirclePath(toPtX(point.x), toPtY(point.y), rMm * 0.76 * MM_TO_PT));
                ops.push(pdfCirclePath(toPtX(point.x), toPtY(point.y), Math.max(1.2, rMm * 0.24) * MM_TO_PT));
              }
            }
          } else if (closure.kind === 'tuck_lock') {
            // Exact single-source-of-truth tuck-lock matching SVG & DXF (`exporters.ts:571-632`):
            // Side A: frame + twin rivet circles + tongue plate; Side B: frame + twin prong slits + release line
            const ca = Math.cos(closure.angleRad);
            const sa = Math.sin(closure.angleRad);
            const px = -sa;
            const py = ca;
            const xform = (lx: number, ly: number) => ({
              x: point.x + ca * lx + px * ly,
              y: point.y + sa * lx + py * ly,
            });
            const hwW = closure.diameterMm * 0.45;
            const hwH = closure.diameterMm * (side === 'a' ? 0.38 : 0.48);
            const halfProng = closure.prongSpacingMm * 0.5;
            const slitHalf = 1.6;
            const rectPts = (rx: number, ry: number, cyOff = 0) => [
              xform(-rx, cyOff - ry),
              xform(rx, cyOff - ry),
              xform(rx, cyOff + ry),
              xform(-rx, cyOff + ry),
            ];
            ops.push(strokePolyline(rectPts(hwW, hwH), toPtX, toPtY, true));
            if (side === 'a') {
              const pL = xform(-halfProng, 0);
              const pR = xform(halfProng, 0);
              const rivetR = Math.max(1.2, closure.holeDiameterMm * 0.5) * MM_TO_PT;
              ops.push(pdfCirclePath(toPtX(pL.x), toPtY(pL.y), rivetR));
              ops.push(pdfCirclePath(toPtX(pR.x), toPtY(pR.y), rivetR));
              ops.push(
                strokePolyline(
                  rectPts(hwW * 0.42, hwH * 0.42, hwH + hwH * 0.35),
                  toPtX,
                  toPtY,
                  true,
                ),
              );
            } else {
              ops.push(
                strokePolyline(
                  [xform(-halfProng, -slitHalf), xform(-halfProng, slitHalf)],
                  toPtX,
                  toPtY,
                  false,
                ),
              );
              ops.push(
                strokePolyline(
                  [xform(halfProng, -slitHalf), xform(halfProng, slitHalf)],
                  toPtX,
                  toPtY,
                  false,
                ),
              );
              ops.push(
                strokePolyline(
                  [xform(-hwW * 0.55, -hwH * 0.52), xform(hwW * 0.55, -hwH * 0.52)],
                  toPtX,
                  toPtY,
                  false,
                ),
              );
            }
          } else {
            // Magnetic snap: exact single-source-of-truth disc + center hole + parallel prong slits
            // matching SVG & DXF (`exporters.ts`: `prongSpacingMm * 0.5`, `slitHalf = 1.6`, rotated by `angleRad`).
            const ca = Math.cos(closure.angleRad);
            const sa = Math.sin(closure.angleRad);
            const px = -sa;
            const py = ca;
            const xform = (lx: number, ly: number) => ({
              x: point.x + ca * lx + px * ly,
              y: point.y + sa * lx + py * ly,
            });
            const halfProng = closure.prongSpacingMm * 0.5;
            const slitHalf = 1.6;
            ops.push(pdfCirclePath(toPtX(point.x), toPtY(point.y), rMm * MM_TO_PT));
            ops.push(
              pdfCirclePath(
                toPtX(point.x),
                toPtY(point.y),
                Math.max(1.2, closure.holeDiameterMm * 0.5) * MM_TO_PT,
              ),
            );
            ops.push(
              strokePolyline(
                [xform(-halfProng, -slitHalf), xform(-halfProng, slitHalf)],
                toPtX,
                toPtY,
                false,
              ),
            );
            ops.push(
              strokePolyline(
                [xform(halfProng, -slitHalf), xform(halfProng, slitHalf)],
                toPtX,
                toPtY,
                false,
              ),
            );
          }
        }
      }

      ops.push('Q');
      pageStreams.push(ops.join('\n'));
    }
  }

  const bytes = buildPdfDocument(pageWidthPt, pageHeightPt, pageStreams, {
    title: `${ir.project.name} (1:1 ${paper.toUpperCase()} Tiled Pattern)`,
    creator: 'LunarStitch v2 Fabrication Plugin',
  });

  return {
    bytes,
    paper,
    pageWidthMm: spec.width,
    pageHeightMm: spec.height,
    cols,
    rows,
    pageCount: pageStreams.length,
    calibrationSquareMm: includeCal ? 50 : 0,
  };
}
