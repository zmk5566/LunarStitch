export interface Point2D {
  x: number;
  y: number;
}

export type QuadPoints = readonly [Point2D, Point2D, Point2D, Point2D];

/**
 * Row-major 3x3 planar homography matrix H mapping (x, y, 1)^T -> (w*u, w*v, w)^T.
 * Indices: [m00, m01, m02, m10, m11, m12, m20, m21, m22].
 */
export type HomographyMatrix3x3 = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

export interface CalibrationQuality {
  valid: boolean;
  isConvex: boolean;
  quadAreaPx2: number;
  maxReprojErrorPx: number;
}

function cross2(a: Point2D, b: Point2D, c: Point2D): number {
  return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
}

export function computeQuadArea(quad: QuadPoints): number {
  let sum = 0;
  for (let i = 0; i < 4; i += 1) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

/**
 * Verifies a 4-point quad (TL, TR, BR, BL) is strictly convex and non-degenerate.
 * Rejects concave or bow-tie/self-intersecting calibration quads that produce singular perspective warps.
 */
export function isConvexQuad(quad: QuadPoints): boolean {
  let positive = 0;
  let negative = 0;
  for (let i = 0; i < 4; i += 1) {
    const c = cross2(quad[i], quad[(i + 1) % 4], quad[(i + 2) % 4]);
    if (Math.abs(c) < 1e-4) return false;
    if (c > 0) positive += 1;
    else negative += 1;
  }
  return positive === 4 || negative === 4;
}

/**
 * Solves an 8x8 linear system A * x = b via Gaussian elimination with partial pivoting.
 */
function solveLinear8(A: number[][], b: number[]): number[] | null {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r += 1) {
      const v = Math.abs(M[r][col]);
      if (v > maxAbs) {
        maxAbs = v;
        pivotRow = r;
      }
    }
    if (maxAbs < 1e-12 || !Number.isFinite(maxAbs)) {
      return null;
    }
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let c = col; c <= n; c += 1) {
      M[col][c] /= pivot;
    }

    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const factor = M[r][col];
      if (factor === 0) continue;
      for (let c = col; c <= n; c += 1) {
        M[r][c] -= factor * M[col][c];
      }
    }
  }

  const x = new Array<number>(n);
  for (let i = 0; i < n; i += 1) {
    const val = M[i][n];
    if (!Number.isFinite(val)) return null;
    x[i] = val;
  }
  return x;
}

/**
 * Computes exact 3x3 planar homography H mapping 4 source points (e.g. physical cutting mat mm)
 * onto 4 destination points (projector screen pixels) via Direct Linear Transform (m22 = 1).
 */
export function solveHomography(src: QuadPoints, dst: QuadPoints): HomographyMatrix3x3 | null {
  if (!isConvexQuad(src) || !isConvexQuad(dst)) {
    return null;
  }

  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i += 1) {
    const x = src[i].x;
    const y = src[i].y;
    const u = dst[i].x;
    const v = dst[i].y;

    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);

    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }

  const sol = solveLinear8(A, b);
  if (!sol) return null;

  return [sol[0], sol[1], sol[2], sol[3], sol[4], sol[5], sol[6], sol[7], 1];
}

export function applyHomography(h: HomographyMatrix3x3, pt: Point2D): Point2D {
  const w = h[6] * pt.x + h[7] * pt.y + h[8];
  const safeW = Math.abs(w) < 1e-12 ? (w < 0 ? -1e-12 : 1e-12) : w;
  return {
    x: (h[0] * pt.x + h[1] * pt.y + h[2]) / safeW,
    y: (h[3] * pt.x + h[4] * pt.y + h[5]) / safeW,
  };
}

/**
 * Exact 3x3 matrix inverse H^-1 mapping projector screen pixels (u, v) back to
 * physical cutting-mat millimeters (x, y) for accurate pointer dragging in warped projection.
 */
export function invertHomography(h: HomographyMatrix3x3): HomographyMatrix3x3 | null {
  const [a, b, c, d, e, f, g, k, l] = h;
  const c00 = e * l - f * k;
  const c01 = -(d * l - f * g);
  const c02 = d * k - e * g;

  const c10 = -(b * l - c * k);
  const c11 = a * l - c * g;
  const c12 = -(a * k - b * g);

  const c20 = b * f - c * e;
  const c21 = -(a * f - c * d);
  const c22 = a * e - b * d;

  const det = a * c00 + b * c01 + c * c02;
  if (Math.abs(det) < 1e-12 || !Number.isFinite(det)) {
    return null;
  }

  const invDet = 1 / det;
  // Transpose of cofactor matrix divided by determinant
  const raw: number[] = [
    c00 * invDet,
    c10 * invDet,
    c20 * invDet,
    c01 * invDet,
    c11 * invDet,
    c21 * invDet,
    c02 * invDet,
    c12 * invDet,
    c22 * invDet,
  ];
  if (raw.some((v) => !Number.isFinite(v))) return null;
  return [raw[0], raw[1], raw[2], raw[3], raw[4], raw[5], raw[6], raw[7], raw[8]];
}

/**
 * Converts a 3x3 row-major planar homography H into a column-major CSS `matrix3d(...)` string.
 * Designed for an element with `transform-origin: 0 0` whose local CSS pixels equal physical mm.
 */
export function homographyToCssMatrix3d(h: HomographyMatrix3x3): string {
  const [m00, m01, m02, m10, m11, m12, m20, m21, m22] = h;
  const fmt = (n: number) => (Math.abs(n) < 1e-12 ? '0' : Number(n.toFixed(10)).toString());
  // CSS matrix3d takes 16 entries in column-major order:
  // col1: (m00, m10, 0, m20)
  // col2: (m01, m11, 0, m21)
  // col3: (  0,   0, 1,   0)
  // col4: (m02, m12, 0, m22)
  return `matrix3d(${[
    fmt(m00),
    fmt(m10),
    '0',
    fmt(m20),
    fmt(m01),
    fmt(m11),
    '0',
    fmt(m21),
    '0',
    '0',
    '1',
    '0',
    fmt(m02),
    fmt(m12),
    '0',
    fmt(m22),
  ].join(', ')})`;
}

export function matRectCorners(matWidthMm: number, matHeightMm: number): QuadPoints {
  return [
    { x: 0, y: 0 },
    { x: matWidthMm, y: 0 },
    { x: matWidthMm, y: matHeightMm },
    { x: 0, y: matHeightMm },
  ];
}

export function evaluateCalibration(
  matWidthMm: number,
  matHeightMm: number,
  dstCornersPx: QuadPoints,
): {
  homography: HomographyMatrix3x3 | null;
  inverse: HomographyMatrix3x3 | null;
  cssMatrix3d: string | null;
  quality: CalibrationQuality;
} {
  const quadAreaPx2 = computeQuadArea(dstCornersPx);
  const convex = isConvexQuad(dstCornersPx);
  if (!convex || quadAreaPx2 < 400 || matWidthMm <= 0 || matHeightMm <= 0) {
    return {
      homography: null,
      inverse: null,
      cssMatrix3d: null,
      quality: {
        valid: false,
        isConvex: convex,
        quadAreaPx2,
        maxReprojErrorPx: Number.POSITIVE_INFINITY,
      },
    };
  }

  const src = matRectCorners(matWidthMm, matHeightMm);
  const homography = solveHomography(src, dstCornersPx);
  if (!homography) {
    return {
      homography: null,
      inverse: null,
      cssMatrix3d: null,
      quality: {
        valid: false,
        isConvex: convex,
        quadAreaPx2,
        maxReprojErrorPx: Number.POSITIVE_INFINITY,
      },
    };
  }

  const inverse = invertHomography(homography);
  let maxErr = 0;
  for (let i = 0; i < 4; i += 1) {
    const mapped = applyHomography(homography, src[i]);
    const err = Math.hypot(mapped.x - dstCornersPx[i].x, mapped.y - dstCornersPx[i].y);
    if (err > maxErr) maxErr = err;
  }

  return {
    homography,
    inverse,
    cssMatrix3d: homographyToCssMatrix3d(homography),
    quality: {
      valid: Boolean(inverse) && maxErr < 0.5,
      isConvex: true,
      quadAreaPx2,
      maxReprojErrorPx: maxErr,
    },
  };
}
