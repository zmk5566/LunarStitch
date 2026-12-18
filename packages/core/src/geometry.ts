export interface Point2D {
  x: number;
  y: number;
}

export interface Point3D {
  x: number;
  y: number;
  z: number;
}

export interface Bounds2D {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface PolylineMetrics {
  points: Point2D[];
  cumulative: number[];
  length: number;
}

export interface SampledPathPoint extends Point2D {
  tangent: number;
}

export interface CubicBezierSegment {
  p0: Point2D;
  c1: Point2D;
  c2: Point2D;
  p3: Point2D;
}

const TAU = Math.PI * 2;

export function distance2D(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function dedupeAdjacent(points: Point2D[], epsilon = 1e-7): Point2D[] {
  return points.filter(
    (point, index) => index === 0 || distance2D(point, points[index - 1]) > epsilon,
  );
}

export function roundedRectangleRadii({
  width,
  height,
  topRadius,
  bottomRadius,
}: {
  width: number;
  height: number;
  topRadius: number;
  bottomRadius: number;
}): { top: number; bottom: number } {
  let top = Math.max(0, Math.min(topRadius, width / 2));
  let bottom = Math.max(0, Math.min(bottomRadius, width / 2));
  const availableHeight = Math.max(0, height);
  const radiusSum = top + bottom;
  const verticalScale =
    radiusSum > availableHeight && radiusSum > 0 ? availableHeight / radiusSum : 1;
  top *= verticalScale;
  bottom *= verticalScale;
  return { top, bottom };
}

function appendArc(
  points: Point2D[],
  cx: number,
  cy: number,
  radius: number,
  start: number,
  end: number,
  segments: number,
): void {
  for (let index = 1; index <= segments; index += 1) {
    const angle = start + (index / segments) * (end - start);
    points.push({
      x: cx + Math.cos(angle) * radius,
      y: cy + Math.sin(angle) * radius,
    });
  }
}

export function roundedRectangle({
  x = 0,
  y = 0,
  width,
  height,
  radius = 0,
  topRadius = radius,
  bottomRadius = radius,
  segments = 8,
}: {
  x?: number;
  y?: number;
  width: number;
  height: number;
  radius?: number;
  topRadius?: number;
  bottomRadius?: number;
  segments?: number;
}): Point2D[] {
  const { top, bottom } = roundedRectangleRadii({ width, height, topRadius, bottomRadius });
  const corners = [
    { cx: x + width - bottom, cy: y + bottom, radius: bottom, start: -Math.PI / 2 },
    { cx: x + width - top, cy: y + height - top, radius: top, start: 0 },
    { cx: x + top, cy: y + height - top, radius: top, start: Math.PI / 2 },
    { cx: x + bottom, cy: y + bottom, radius: bottom, start: Math.PI },
  ];
  const points: Point2D[] = [];
  for (const corner of corners) {
    for (let index = 0; index <= segments; index += 1) {
      const angle = corner.start + (index / segments) * (Math.PI / 2);
      points.push({
        x: corner.cx + Math.cos(angle) * corner.radius,
        y: corner.cy + Math.sin(angle) * corner.radius,
      });
    }
  }
  return dedupeAdjacent(points);
}

export function trapezoid({
  x = 0,
  y = 0,
  width,
  topWidth,
  height,
}: {
  x?: number;
  y?: number;
  width: number;
  topWidth: number;
  height: number;
}): Point2D[] {
  const topInset = (width - topWidth) / 2;
  return [
    { x, y },
    { x: x + width, y },
    { x: x + width - topInset, y: y + height },
    { x: x + topInset, y: y + height },
  ];
}

export function sampleCubicBezier(segment: CubicBezierSegment, steps = 16): Point2D[] {
  const { p0, c1, c2, p3 } = segment;
  const points: Point2D[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const u = 1 - t;
    const x =
      u * u * u * p0.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p3.x;
    const y =
      u * u * u * p0.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p3.y;
    points.push({ x, y });
  }
  return points;
}

export function sampleClosedBezierContour(
  segments: CubicBezierSegment[],
  stepsPerSegment = 14,
): Point2D[] {
  const pts: Point2D[] = [];
  for (const seg of segments) {
    const sampled = sampleCubicBezier(seg, stepsPerSegment);
    for (let i = 0; i < sampled.length - 1; i += 1) {
      pts.push(sampled[i]);
    }
  }
  return dedupeAdjacent(pts);
}

export function panelLocalLine(
  panel: { x: number; y: number },
  { startX, startY, endX, endY }: { startX: number; startY: number; endX: number; endY: number },
): Point2D[] {
  return [
    { x: panel.x + startX, y: panel.y + startY },
    { x: panel.x + endX, y: panel.y + endY },
  ];
}

export function insetOpenPerimeter(
  panel: {
    shape: string;
    x: number;
    y: number;
    width: number;
    height: number;
    radius?: number;
    topRadius?: number;
    bottomRadius?: number;
  },
  inset: number,
  segments = 12,
  {
    regionMinY = 0,
    regionMaxY = panel.height,
    openSide = 'max_y',
  }: { regionMinY?: number; regionMaxY?: number; openSide?: string } = {},
): Point2D[] {
  if (panel.shape !== 'rounded_rect') {
    throw new Error(`Path kind only supports rounded_rect panels, got '${panel.shape}'`);
  }
  const xLeft = panel.x + inset;
  const xRight = panel.x + panel.width - inset;
  const yBottom = panel.y + regionMinY + inset;
  const yTop = panel.y + regionMaxY - inset;
  const radii = roundedRectangleRadii({
    width: panel.width,
    height: panel.height,
    topRadius: panel.topRadius ?? panel.radius ?? 0,
    bottomRadius: panel.bottomRadius ?? panel.radius ?? 0,
  });
  if (openSide === 'min_y') {
    const touchesPanelTop = Math.abs(regionMaxY - panel.height) <= 1e-7;
    const radius = Math.max(
      0,
      Math.min((touchesPanelTop ? radii.top : 0) - inset, (xRight - xLeft) / 2, yTop - yBottom),
    );
    const points: Point2D[] = [
      { x: xLeft, y: yBottom },
      { x: xLeft, y: yTop - radius },
    ];
    appendArc(points, xLeft + radius, yTop - radius, radius, Math.PI, Math.PI / 2, segments);
    points.push({ x: xRight - radius, y: yTop });
    appendArc(points, xRight - radius, yTop - radius, radius, Math.PI / 2, 0, segments);
    points.push({ x: xRight, y: yBottom });
    return dedupeAdjacent(points);
  }
  const touchesPanelBottom = Math.abs(regionMinY) <= 1e-7;
  const radius = Math.max(
    0,
    Math.min(
      (touchesPanelBottom ? radii.bottom : 0) - inset,
      (xRight - xLeft) / 2,
      yTop - yBottom,
    ),
  );
  const points: Point2D[] = [
    { x: xLeft, y: yTop },
    { x: xLeft, y: yBottom + radius },
  ];
  appendArc(points, xLeft + radius, yBottom + radius, radius, Math.PI, Math.PI * 1.5, segments);
  points.push({ x: xRight - radius, y: yBottom });
  appendArc(points, xRight - radius, yBottom + radius, radius, Math.PI * 1.5, TAU, segments);
  points.push({ x: xRight, y: yTop });
  return dedupeAdjacent(points);
}

export function polylineMetrics(points: Point2D[]): PolylineMetrics {
  if (points.length < 2) throw new Error('A path needs at least two points');
  const cumulative = [0];
  for (let index = 1; index < points.length; index += 1) {
    cumulative.push(cumulative[index - 1] + distance2D(points[index - 1], points[index]));
  }
  return { points, cumulative, length: cumulative[cumulative.length - 1] };
}

export function pointAtDistance(metrics: PolylineMetrics, targetDistance: number): SampledPathPoint {
  const distanceAlong = Math.max(0, Math.min(targetDistance, metrics.length));
  let segment = 1;
  while (segment < metrics.cumulative.length && metrics.cumulative[segment] < distanceAlong) {
    segment += 1;
  }
  segment = Math.min(segment, metrics.points.length - 1);
  const start = metrics.points[segment - 1];
  const end = metrics.points[segment];
  const segmentStart = metrics.cumulative[segment - 1];
  const segmentLength = metrics.cumulative[segment] - segmentStart || 1;
  const t = (distanceAlong - segmentStart) / segmentLength;
  return {
    x: start.x + (end.x - start.x) * t,
    y: start.y + (end.y - start.y) * t,
    tangent: Math.atan2(end.y - start.y, end.x - start.x),
  };
}

export function signedPolygonArea(points: Point2D[]): number {
  let doubled = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    doubled += a.x * b.y - b.x * a.y;
  }
  return doubled / 2;
}

export function polygonArea(points: Point2D[]): number {
  return Math.abs(signedPolygonArea(points));
}

export function boundsOfPointSets(pointSets: Point2D[][]): Bounds2D {
  const points = pointSets.flat();
  if (points.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }
  return points.reduce<Bounds2D>(
    (bounds, point) => ({
      minX: Math.min(bounds.minX, point.x),
      minY: Math.min(bounds.minY, point.y),
      maxX: Math.max(bounds.maxX, point.x),
      maxY: Math.max(bounds.maxY, point.y),
    }),
    {
      minX: Number.POSITIVE_INFINITY,
      minY: Number.POSITIVE_INFINITY,
      maxX: Number.NEGATIVE_INFINITY,
      maxY: Number.NEGATIVE_INFINITY,
    },
  );
}

/**
 * Outward parallel offset of a simple closed polygon (used for apparel seam
 * allowance cut contours from inner sew lines). Uses miter clamping to avoid
 * spikes at acute corners.
 */
export function offsetPolygon(polygon: Point2D[], offsetMm: number): Point2D[] {
  if (offsetMm === 0 || polygon.length < 3) return polygon.map((p) => ({ ...p }));
  const ccw = signedPolygonArea(polygon) >= 0;
  const n = polygon.length;
  const out: Point2D[] = [];
  for (let i = 0; i < n; i += 1) {
    const prev = polygon[(i - 1 + n) % n];
    const curr = polygon[i];
    const next = polygon[(i + 1) % n];
    const e1x = curr.x - prev.x;
    const e1y = curr.y - prev.y;
    const l1 = Math.hypot(e1x, e1y) || 1;
    const e2x = next.x - curr.x;
    const e2y = next.y - curr.y;
    const l2 = Math.hypot(e2x, e2y) || 1;
    // Outward normal for CCW polygon is (dy, -dx); for CW is (-dy, dx)
    const sign = ccw ? 1 : -1;
    const n1x = (sign * e1y) / l1;
    const n1y = (-sign * e1x) / l1;
    const n2x = (sign * e2y) / l2;
    const n2y = (-sign * e2x) / l2;

    let bx = n1x + n2x;
    let by = n1y + n2y;
    const bl = Math.hypot(bx, by);
    if (bl < 1e-6) {
      out.push({ x: curr.x + n1x * offsetMm, y: curr.y + n1y * offsetMm });
    } else {
      bx /= bl;
      by /= bl;
      const dot = Math.max(0.35, bx * n1x + by * n1y);
      const scale = Math.min(2.5, 1 / dot) * offsetMm;
      out.push({ x: curr.x + bx * scale, y: curr.y + by * scale });
    }
  }
  return dedupeAdjacent(out);
}

/**
 * Extracts open (unstitched) perimeter chains of a closed panel polygon (preserving
 * the polygon's exact winding order) by excluding segments lying within `toleranceMm`
 * of any stitched seam polyline. Shared 1:1 between 2D pattern drafting (`EDGE_FINISH`)
 * and 3D hem/binding rendering so both views match identically.
 */
export function extractOpenBoundaryChains(
  closedPoly: Point2D[],
  stitchedLines: Point2D[][],
  toleranceMm = 5,
  minLengthMm = 30,
): Point2D[][] {
  if (closedPoly.length < 3) return [];
  const isNearStitched = (mx: number, my: number): boolean => {
    const pt = { x: mx, y: my };
    for (const line of stitchedLines) {
      for (let i = 0; i + 1 < line.length; i += 1) {
        if (pointToSegmentDistance(pt, line[i], line[i + 1]) <= toleranceMm) {
          return true;
        }
      }
    }
    return false;
  };

  const chains: Point2D[][] = [];
  let cur: Point2D[] = [];
  for (let i = 0; i < closedPoly.length; i += 1) {
    const a = closedPoly[i];
    const b = closedPoly[(i + 1) % closedPoly.length];
    if (distance2D(a, b) < 1e-3) continue;
    const mx = 0.5 * (a.x + b.x);
    const my = 0.5 * (a.y + b.y);
    if (!isNearStitched(mx, my)) {
      if (cur.length === 0) cur.push(a);
      cur.push(b);
    } else if (cur.length >= 2) {
      chains.push(cur);
      cur = [];
    } else {
      cur = [];
    }
  }
  if (cur.length >= 2) chains.push(cur);

  // Merge wrap-around chain when the first & last chains connect seamlessly at vertex 0
  if (chains.length >= 2) {
    const first = chains[0];
    const last = chains[chains.length - 1];
    if (distance2D(last[last.length - 1], first[0]) < 0.5) {
      chains[0] = [...last.slice(0, -1), ...first];
      chains.pop();
    }
  }

  return chains.filter((chain) => {
    let len = 0;
    for (let i = 1; i < chain.length; i += 1) {
      len += distance2D(chain[i - 1], chain[i]);
    }
    return len >= minLengthMm;
  });
}

function trimPolylineEnds(points: Point2D[], trimMm: number): Point2D[] {
  if (trimMm <= 1e-4 || points.length < 2) return points;
  const metrics = polylineMetrics(points);
  const effTrim = Math.min(trimMm, metrics.length * 0.15);
  if (effTrim <= 1e-4 || metrics.length <= effTrim * 2.2) return points;

  const startDist = effTrim;
  const endDist = metrics.length - effTrim;
  const startPt = pointAtDistance(metrics, startDist);
  const endPt = pointAtDistance(metrics, endDist);
  const out: Point2D[] = [{ x: startPt.x, y: startPt.y }];
  for (let i = 1; i < points.length - 1; i += 1) {
    const d = metrics.cumulative[i];
    if (d > startDist + 1e-4 && d < endDist - 1e-4) {
      out.push(points[i]);
    }
  }
  out.push({ x: endPt.x, y: endPt.y });
  return dedupeAdjacent(out);
}

/**
 * Winding-exact inward parallel offset of an open (or closed) boundary chain belonging
 * to `closedPoly`. Unlike centroid-based orientation, this handles BOTH convex hems and
 * concave openings (scooped necklines, curved armholes, circular capelets) accurately.
 */
export function offsetOpenChainInward(
  chain: Point2D[],
  closedPoly: Point2D[],
  insetMm: number,
  endTrimMm = 0,
): Point2D[] {
  if (chain.length < 2 || insetMm <= 1e-4) return chain.map((p) => ({ ...p }));
  const ccw = signedPolygonArea(closedPoly) >= 0;
  // For CCW polygon, walking an edge a -> b has interior on the LEFT: (-dy, +dx).
  // For CW polygon, interior is on the RIGHT: (+dy, -dx).
  const sign = ccw ? 1 : -1;
  const isClosed = chain.length >= 3 && distance2D(chain[0], chain[chain.length - 1]) < 0.5;
  const source = isClosed ? chain.slice(0, -1) : trimPolylineEnds(chain, endTrimMm);
  const n = source.length;
  if (n < 2) return [];

  const edgeNormal = (a: Point2D, b: Point2D): Point2D => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    return { x: (-sign * dy) / len, y: (sign * dx) / len };
  };

  const out: Point2D[] = [];
  for (let i = 0; i < n; i += 1) {
    const curr = source[i];
    const hasPrev = isClosed || i > 0;
    const hasNext = isClosed || i < n - 1;
    const n1 = hasPrev ? edgeNormal(source[(i - 1 + n) % n], curr) : null;
    const n2 = hasNext ? edgeNormal(curr, source[(i + 1) % n]) : null;
    if (n1 && n2) {
      let bx = n1.x + n2.x;
      let by = n1.y + n2.y;
      const bl = Math.hypot(bx, by);
      if (bl < 1e-6) {
        out.push({ x: curr.x + n1.x * insetMm, y: curr.y + n1.y * insetMm });
      } else {
        bx /= bl;
        by /= bl;
        const dot = Math.max(0.4, bx * n1.x + by * n1.y);
        const scale = Math.min(2.2, 1 / dot) * insetMm;
        out.push({ x: curr.x + bx * scale, y: curr.y + by * scale });
      }
    } else {
      const nOnly = n2 ?? n1 ?? { x: 0, y: 0 };
      out.push({ x: curr.x + nOnly.x * insetMm, y: curr.y + nOnly.y * insetMm });
    }
  }
  if (isClosed && out.length >= 2) {
    out.push({ ...out[0] });
  }
  return dedupeAdjacent(out);
}

/**
 * Supports arbitrary simple (convex AND concave) polygons, needed for curved
 * apparel panels with armholes and necklines.
 */
export function pointInPolygonOrBoundary(
  point: Point2D,
  polygon: Point2D[],
  epsilon = 1e-6,
): boolean {
  const n = polygon.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i += 1) {
    const a = polygon[i];
    const b = polygon[(i + 1) % n];
    if (pointToSegmentDistance(point, a, b) <= epsilon) return true;
  }
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;
    const intersect =
      yi > point.y !== yj > point.y &&
      point.x < ((xj - xi) * (point.y - yi)) / (yj - yi || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function pointToSegmentDistance(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) return distance2D(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

export function holePolygon(
  hole: { x: number; y: number; shape: string; width: number; height: number; angle: number },
  circleSegments = 16,
): Point2D[] {
  if (hole.shape === 'round') {
    const radius = hole.width / 2;
    return Array.from({ length: circleSegments }, (_, index) => {
      const angle = (index / circleSegments) * TAU;
      return {
        x: hole.x + Math.cos(angle) * radius,
        y: hole.y + Math.sin(angle) * radius,
      };
    });
  }
  const halfW = hole.width / 2;
  const halfH = hole.height / 2;
  const cos = Math.cos(hole.angle);
  const sin = Math.sin(hole.angle);
  const corners: Point2D[] = [
    { x: -halfH, y: -halfW },
    { x: halfH, y: -halfW },
    { x: halfH, y: halfW },
    { x: -halfH, y: halfW },
  ];
  return corners.map((c) => ({
    x: hole.x + c.x * cos - c.y * sin,
    y: hole.y + c.x * sin + c.y * cos,
  }));
}
