import type { Point2D } from '@lunarstitch/core';

export interface DxfImportOptions {
  projectName?: string;
  /** Default domain preset for imported panels ('apparel' or 'leather', default: 'apparel'). */
  domain?: 'apparel' | 'leather';
  /** Coordinate scale factor to convert DXF units to mm (default: 1.0; use 25.4 for inches, 10 for cm). */
  unitScaleMm?: number;
}

export interface DxfImportSummary {
  projectName: string;
  panelCount: number;
  stitchPathCount: number;
  drillHoleCount: number;
  detectedLayers: string[];
  lunarSource: string;
}

interface ParsedDxfPolyline {
  layer: string;
  closed: boolean;
  points: Point2D[];
}

interface ParsedDxfLine {
  layer: string;
  a: Point2D;
  b: Point2D;
}

interface ParsedDxfCircle {
  layer: string;
  center: Point2D;
  radius: number;
}

function isCutLayer(layer: string): boolean {
  const u = layer.trim().toUpperCase();
  return u === 'CUT' || u === '1' || u === 'BOUNDARY' || u === 'OUTLINE' || u === '0';
}

function isSewLayer(layer: string): boolean {
  const u = layer.trim().toUpperCase();
  return u === 'STITCH_MARK' || u === 'SEW' || u === '14' || u === '8' || u === 'INTERNAL';
}

function isDrillLayer(layer: string): boolean {
  const u = layer.trim().toUpperCase();
  return u === 'HARDWARE' || u === 'DRILL' || u === '13' || u === 'PUNCH';
}

function dedupePolygon(pts: Point2D[], eps = 0.05): Point2D[] {
  const out: Point2D[] = [];
  for (const p of pts) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > eps) {
      out.push(p);
    }
  }
  while (out.length > 2 && Math.hypot(out[0].x - out[out.length - 1].x, out[0].y - out[out.length - 1].y) <= eps) {
    out.pop();
  }
  return out;
}

function polygonAreaAbs(pts: Point2D[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

function pointInPolygon(pt: Point2D, poly: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersects = yi > pt.y !== yj > pt.y && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function chainLinesToPolygons(lines: ParsedDxfLine[], tolMm = 0.5): Point2D[][] {
  const remaining = lines.map((l) => ({ a: l.a, b: l.b, used: false }));
  const loops: Point2D[][] = [];

  for (let i = 0; i < remaining.length; i += 1) {
    if (remaining[i].used) continue;
    remaining[i].used = true;
    const chain: Point2D[] = [remaining[i].a, remaining[i].b];

    let extended = true;
    while (extended) {
      extended = false;
      const tail = chain[chain.length - 1];
      for (let j = 0; j < remaining.length; j += 1) {
        if (remaining[j].used) continue;
        if (Math.hypot(remaining[j].a.x - tail.x, remaining[j].a.y - tail.y) <= tolMm) {
          remaining[j].used = true;
          chain.push(remaining[j].b);
          extended = true;
          break;
        }
        if (Math.hypot(remaining[j].b.x - tail.x, remaining[j].b.y - tail.y) <= tolMm) {
          remaining[j].used = true;
          chain.push(remaining[j].a);
          extended = true;
          break;
        }
      }
      if (chain.length >= 4) {
        const head = chain[0];
        const curTail = chain[chain.length - 1];
        if (Math.hypot(head.x - curTail.x, head.y - curTail.y) <= tolMm) {
          break;
        }
      }
    }

    const cleaned = dedupePolygon(chain);
    if (cleaned.length >= 3 && polygonAreaAbs(cleaned) >= 25) {
      loops.push(cleaned);
    }
  }
  return loops;
}

/**
 * Parses an ASCII R12 or AAMA/ASTM DXF pattern file into directly compilable
 * LunarStitch `.lunar` source using `shape = polygon` panels, internal stitch
 * paths, and drill/rivet hardware points.
 */
export function importDxfToLunar(dxfText: string, options: DxfImportOptions = {}): DxfImportSummary {
  const rawLines = dxfText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const pairs: Array<[number, string]> = [];
  for (let i = 0; i + 1 < rawLines.length; i += 2) {
    const code = Number.parseInt(rawLines[i].trim(), 10);
    if (Number.isNaN(code)) continue;
    pairs.push([code, rawLines[i + 1].trim()]);
  }

  const scale = options.unitScaleMm ?? 1.0;
  const polylines: ParsedDxfPolyline[] = [];
  const lines: ParsedDxfLine[] = [];
  const circles: ParsedDxfCircle[] = [];
  const layerSet = new Set<string>();

  let inEntities = false;
  let i = 0;
  while (i < pairs.length) {
    const [code, val] = pairs[i];
    if (code === 0 && val === 'SECTION') {
      const next = pairs[i + 1];
      if (next && next[0] === 2 && next[1] === 'ENTITIES') {
        inEntities = true;
        i += 2;
        continue;
      }
    }
    if (code === 0 && val === 'ENDSEC') {
      inEntities = false;
      i += 1;
      continue;
    }
    if (!inEntities) {
      i += 1;
      continue;
    }

    if (code === 0 && val === 'LWPOLYLINE') {
      let layer = 'CUT';
      let closed = false;
      const pts: Point2D[] = [];
      let pendingX: number | null = null;
      i += 1;
      while (i < pairs.length && pairs[i][0] !== 0) {
        const [c, v] = pairs[i];
        if (c === 8) layer = v;
        else if (c === 70) closed = (Number.parseInt(v, 10) & 1) !== 0;
        else if (c === 10) pendingX = Number.parseFloat(v) * scale;
        else if (c === 20 && pendingX !== null) {
          pts.push({ x: pendingX, y: Number.parseFloat(v) * scale });
          pendingX = null;
        }
        i += 1;
      }
      layerSet.add(layer);
      if (pts.length >= 2) {
        polylines.push({ layer, closed, points: pts });
      }
      continue;
    }

    if (code === 0 && val === 'POLYLINE') {
      let layer = 'CUT';
      let closed = false;
      const pts: Point2D[] = [];
      i += 1;
      while (i < pairs.length && !(pairs[i][0] === 0 && pairs[i][1] === 'SEQEND')) {
        const [c, v] = pairs[i];
        if (c === 0 && v === 'VERTEX') {
          let vx: number | null = null;
          let vy: number | null = null;
          i += 1;
          while (i < pairs.length && pairs[i][0] !== 0) {
            if (pairs[i][0] === 10) vx = Number.parseFloat(pairs[i][1]) * scale;
            else if (pairs[i][0] === 20) vy = Number.parseFloat(pairs[i][1]) * scale;
            i += 1;
          }
          if (vx !== null && vy !== null) pts.push({ x: vx, y: vy });
          continue;
        }
        if (c === 8) layer = v;
        else if (c === 70) closed = (Number.parseInt(v, 10) & 1) !== 0;
        i += 1;
      }
      if (i < pairs.length && pairs[i][0] === 0 && pairs[i][1] === 'SEQEND') i += 1;
      layerSet.add(layer);
      if (pts.length >= 2) {
        polylines.push({ layer, closed, points: pts });
      }
      continue;
    }

    if (code === 0 && val === 'LINE') {
      let layer = 'CUT';
      let x1 = 0, y1 = 0, x2 = 0, y2 = 0;
      i += 1;
      while (i < pairs.length && pairs[i][0] !== 0) {
        const [c, v] = pairs[i];
        if (c === 8) layer = v;
        else if (c === 10) x1 = Number.parseFloat(v) * scale;
        else if (c === 20) y1 = Number.parseFloat(v) * scale;
        else if (c === 11) x2 = Number.parseFloat(v) * scale;
        else if (c === 21) y2 = Number.parseFloat(v) * scale;
        i += 1;
      }
      layerSet.add(layer);
      lines.push({ layer, a: { x: x1, y: y1 }, b: { x: x2, y: y2 } });
      continue;
    }

    if (code === 0 && val === 'CIRCLE') {
      let layer = 'HARDWARE';
      let cx = 0, cy = 0, r = 2;
      i += 1;
      while (i < pairs.length && pairs[i][0] !== 0) {
        const [c, v] = pairs[i];
        if (c === 8) layer = v;
        else if (c === 10) cx = Number.parseFloat(v) * scale;
        else if (c === 20) cy = Number.parseFloat(v) * scale;
        else if (c === 40) r = Number.parseFloat(v) * scale;
        i += 1;
      }
      layerSet.add(layer);
      circles.push({ layer, center: { x: cx, y: cy }, radius: Math.max(0.5, r) });
      continue;
    }

    i += 1;
  }

  // Extract closed panel boundary polygons from CUT / AAMA layer 1
  const panelPolys: Point2D[][] = [];
  for (const pl of polylines) {
    if (!isCutLayer(pl.layer)) continue;
    const cleaned = dedupePolygon(pl.points);
    if (cleaned.length >= 3 && polygonAreaAbs(cleaned) >= 25) {
      panelPolys.push(cleaned);
    }
  }
  const cutLines = lines.filter((l) => isCutLayer(l.layer));
  if (cutLines.length > 0) {
    panelPolys.push(...chainLinesToPolygons(cutLines));
  }

  if (panelPolys.length === 0) {
    throw new Error('DXF import found no closed cut boundary polygons on layers CUT / 1 / BOUNDARY.');
  }

  // Compute global shift so sheet starts neatly at (0, 0)
  let sheetMinX = Infinity;
  let sheetMinY = Infinity;
  for (const poly of panelPolys) {
    for (const pt of poly) {
      if (pt.x < sheetMinX) sheetMinX = pt.x;
      if (pt.y < sheetMinY) sheetMinY = pt.y;
    }
  }

  const domain = options.domain ?? 'apparel';
  const projectName = (options.projectName ?? 'Imported DXF Pattern').replace(/"/g, "'");
  const fmtN = (v: number) => Number(v.toFixed(2));

  interface ImportedPanel {
    name: string;
    originX: number;
    originY: number;
    worldPoly: Point2D[];
    localPtsStr: string;
  }

  const importedPanels: ImportedPanel[] = panelPolys.map((poly, idx) => {
    let minX = Infinity;
    let minY = Infinity;
    for (const pt of poly) {
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
    }
    const localPtsStr = poly
      .map((pt) => `${fmtN(pt.x - minX)},${fmtN(pt.y - minY)}`)
      .join(' ');
    return {
      name: `dxf_panel_${idx + 1}`,
      originX: fmtN(minX - sheetMinX),
      originY: fmtN(minY - sheetMinY),
      worldPoly: poly,
      localPtsStr,
    };
  });

  // Match stitch / internal line marks & drill circles into their enclosing panels
  const sewLines = [
    ...lines.filter((l) => isSewLayer(l.layer)),
    ...polylines
      .filter((pl) => isSewLayer(pl.layer) && pl.points.length >= 2)
      .map((pl) => ({ layer: pl.layer, a: pl.points[0], b: pl.points[pl.points.length - 1] })),
  ];
  const matchedPaths: Array<{ name: string; panel: string; a: Point2D; b: Point2D }> = [];
  for (const sl of sewLines) {
    const mid = { x: 0.5 * (sl.a.x + sl.b.x), y: 0.5 * (sl.a.y + sl.b.y) };
    const host = importedPanels.find((p) => pointInPolygon(mid, p.worldPoly));
    if (!host) continue;
    let pMinX = Infinity;
    let pMinY = Infinity;
    for (const pt of host.worldPoly) {
      if (pt.x < pMinX) pMinX = pt.x;
      if (pt.y < pMinY) pMinY = pt.y;
    }
    matchedPaths.push({
      name: `dxf_mark_${matchedPaths.length + 1}`,
      panel: host.name,
      a: { x: fmtN(sl.a.x - pMinX), y: fmtN(sl.a.y - pMinY) },
      b: { x: fmtN(sl.b.x - pMinX), y: fmtN(sl.b.y - pMinY) },
    });
  }

  const matchedHardware: Array<{ name: string; panel: string; x: number; y: number; diaMm: number }> = [];
  for (const c of circles) {
    if (!isDrillLayer(c.layer) || c.radius < 1.2) continue;
    const host = importedPanels.find((p) => pointInPolygon(c.center, p.worldPoly));
    if (!host) continue;
    let pMinX = Infinity;
    let pMinY = Infinity;
    for (const pt of host.worldPoly) {
      if (pt.x < pMinX) pMinX = pt.x;
      if (pt.y < pMinY) pMinY = pt.y;
    }
    // Deduplicate concentric hardware circles (e.g. outer cap + inner drill hole at same center)
    const lx = fmtN(c.center.x - pMinX);
    const ly = fmtN(c.center.y - pMinY);
    if (matchedHardware.some((h) => h.panel === host.name && Math.hypot(h.x - lx, h.y - ly) < 1.5)) {
      continue;
    }
    matchedHardware.push({
      name: `dxf_hw_${matchedHardware.length + 1}`,
      panel: host.name,
      x: lx,
      y: ly,
      diaMm: fmtN(Math.max(4, Math.min(20, c.radius * 2))),
    });
  }

  const matBlock =
    domain === 'leather'
      ? `  material imported_material {
    profile = medium;
    thickness = 1.4mm;
    areal_density = 1.15kg/m2;
    working_strain_x = 1.5%;
    working_strain_y = 2.0%;
    shear = 8%;
    bend = 0.55;
    friction = 0.54;
    base_color = "#6A4738";
    roughness = 82%;
  }`
      : `  material imported_material {
    profile = "fabric.cotton-poplin@1";
    thickness = 0.45mm;
    areal_density = 0.21kg/m2;
    working_strain_x = 2.5%;
    working_strain_y = 3.0%;
    shear = 16%;
    bend = 0.16;
    friction = 0.45;
    base_color = "#DDD6C7";
    roughness = 86%;
  }`;

  const panelBlocks = importedPanels
    .map(
      (p) => `  panel ${p.name} {
    shape = polygon;
    material = imported_material;
    part = imported_shell;
    layer = exterior;
    points = "${p.localPtsStr}";
    origin_x = ${p.originX}mm;
    origin_y = ${p.originY}mm;
  }`,
    )
    .join('\n\n');

  const pathBlocks = matchedPaths
    .map(
      (m) =>
        `  path ${m.name} { kind = line; panel = ${m.panel}; start_x = ${m.a.x}mm; start_y = ${m.a.y}mm; end_x = ${m.b.x}mm; end_y = ${m.b.y}mm; }`,
    )
    .join('\n');

  const hwBlocks = matchedHardware
    .map(
      (h) => `  hardware ${h.name} {
    kind = rivet;
    panel = ${h.panel};
    x = ${h.x}mm;
    y = ${h.y}mm;
    diameter = ${h.diaMm}mm;
    hole_diameter = 2.5mm;
    finish = antique_brass;
  }`,
    )
    .join('\n\n');

  const lunarSource = `lunarstitch 0.1;

// Imported via LunarStitch AAMA/ASTM & R12 DXF Importer (${importedPanels.length} panels)
project "${projectName}" {
  units mm;

  part imported_shell {
    label = "Imported DXF Pattern Panels";
    role = structure;
  }

${matBlock}

${panelBlocks}
${pathBlocks ? `\n${pathBlocks}\n` : ''}${hwBlocks ? `\n${hwBlocks}\n` : ''}}
`;

  return {
    projectName,
    panelCount: importedPanels.length,
    stitchPathCount: matchedPaths.length,
    drillHoleCount: matchedHardware.length,
    detectedLayers: [...layerSet].sort(),
    lunarSource,
  };
}
