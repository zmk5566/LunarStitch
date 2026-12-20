import { normalizeRawTrianglesToOrnament } from './stl.ts';
import type {
  BuiltinOrnamentCatalogEntry,
  BuiltinOrnamentId,
  OrnamentGeometryData,
  RosetteParams,
} from './types.ts';

export const BUILTIN_ORNAMENT_CATALOG: readonly BuiltinOrnamentCatalogEntry[] = [
  {
    id: 'lunarstitch_badge',
    name: 'LunarStitch Emblem Badge',
    shortLabel: 'Lunar Badge',
    description:
      'Signature beveled brass medallion with raised crescent moon, four-point atelier star, and slanted saddle-stitch border beads.',
    defaultSizeMm: 36,
    defaultMassGrams: 14,
    defaultFinish: 'antique_brass',
    defaultColorHex: '#c8a055',
    defaultMountKind: 'pin',
  },
  {
    id: 'sculpted_rosette',
    name: 'Sculpted Rosette Flower',
    shortLabel: 'Rosette',
    description:
      'Parametric multi-tiered cupped fabric or porcelain camellia rosette with customizable petal count, tiers, and bloom angle.',
    defaultSizeMm: 46,
    defaultMassGrams: 5,
    defaultFinish: 'fabric_matte',
    defaultColorHex: '#c97b84',
    defaultMountKind: 'sew',
    supportsRosetteParams: true,
  },
  {
    id: 'atelier_bow',
    name: 'Atelier Ribbon Bow',
    shortLabel: 'Ribbon Bow',
    description:
      'Sculpted twin-loop couture ribbon bow with wrapped center knot and angled swallowtail streamers.',
    defaultSizeMm: 52,
    defaultMassGrams: 6,
    defaultFinish: 'fabric_matte',
    defaultColorHex: '#334155',
    defaultMountKind: 'sew',
  },
  {
    id: 'seal_charm',
    name: 'Wax Seal Star Brooch',
    shortLabel: 'Wax Seal',
    description:
      'Organic scalloped hand-stamped medallion with a faceted six-point compass star in high relief.',
    defaultSizeMm: 32,
    defaultMassGrams: 12,
    defaultFinish: 'antique_brass',
    defaultColorHex: '#b47b44',
    defaultMountKind: 'pin',
  },
] as const;

export function getBuiltinCatalogEntry(id: BuiltinOrnamentId): BuiltinOrnamentCatalogEntry {
  return BUILTIN_ORNAMENT_CATALOG.find((e) => e.id === id) ?? BUILTIN_ORNAMENT_CATALOG[0];
}

class MeshBuilder {
  readonly coords: number[] = [];

  tri(
    x0: number, y0: number, z0: number,
    x1: number, y1: number, z1: number,
    x2: number, y2: number, z2: number,
  ): void {
    this.coords.push(x0, y0, z0, x1, y1, z1, x2, y2, z2);
  }

  quad(
    x0: number, y0: number, z0: number,
    x1: number, y1: number, z1: number,
    x2: number, y2: number, z2: number,
    x3: number, y3: number, z3: number,
  ): void {
    this.tri(x0, y0, z0, x1, y1, z1, x2, y2, z2);
    this.tri(x0, y0, z0, x2, y2, z2, x3, y3, z3);
  }

  /**
   * Adds a revolved profile `(r, z)` around the Z axis, optionally modulated in radius
   * by `rMod(angle)` for organic scalloped wax-seal contours.
   */
  addLathe(
    profile: ReadonlyArray<[number, number]>,
    segments = 48,
    rMod?: (theta: number) => number,
  ): void {
    const ringPts = (r: number, z: number) => {
      const pts: Array<[number, number, number]> = [];
      for (let i = 0; i < segments; i += 1) {
        const theta = (i / segments) * Math.PI * 2;
        const m = rMod ? rMod(theta) : 1;
        pts.push([Math.cos(theta) * r * m, Math.sin(theta) * r * m, z]);
      }
      return pts;
    };

    // Bottom cap if first profile radius > 0
    if (profile.length > 0 && profile[0][0] > 1e-6) {
      const z0 = profile[0][1];
      const ring0 = ringPts(profile[0][0], z0);
      for (let i = 0; i < segments; i += 1) {
        const a = ring0[i];
        const b = ring0[(i + 1) % segments];
        // Downward normal (-Z)
        this.tri(0, 0, z0, b[0], b[1], b[2], a[0], a[1], a[2]);
      }
    }

    for (let p = 0; p < profile.length - 1; p += 1) {
      const [rA, zA] = profile[p];
      const [rB, zB] = profile[p + 1];
      const ringA = ringPts(rA, zA);
      const ringB = ringPts(rB, zB);
      for (let i = 0; i < segments; i += 1) {
        const j = (i + 1) % segments;
        const a0 = ringA[i];
        const a1 = ringA[j];
        const b0 = ringB[i];
        const b1 = ringB[j];
        if (rA <= 1e-6 && rB > 1e-6) {
          this.tri(0, 0, zA, b0[0], b0[1], b0[2], b1[0], b1[1], b1[2]);
        } else if (rB <= 1e-6 && rA > 1e-6) {
          this.tri(a0[0], a0[1], a0[2], a1[0], a1[1], a1[2], 0, 0, zB);
        } else {
          this.quad(
            a0[0], a0[1], a0[2],
            a1[0], a1[1], a1[2],
            b1[0], b1[1], b1[2],
            b0[0], b0[1], b0[2],
          );
        }
      }
    }

    // Top cap if last profile radius > 0
    const last = profile[profile.length - 1];
    if (last && last[0] > 1e-6) {
      const zTop = last[1];
      const ringT = ringPts(last[0], zTop);
      for (let i = 0; i < segments; i += 1) {
        const a = ringT[i];
        const b = ringT[(i + 1) % segments];
        this.tri(0, 0, zTop, a[0], a[1], a[2], b[0], b[1], b[2]);
      }
    }
  }

  /**
   * Extrudes a closed 2D CCW loop with a crisp beveled top lip from `zBottom` to `zTop`.
   */
  addBeveledPolygon(
    loopCCW: ReadonlyArray<[number, number]>,
    zBottom: number,
    zTop: number,
    bevelInset = 0.01,
    bevelHeight = 0.012,
  ): void {
    const n = loopCCW.length;
    if (n < 3) return;
    let cx = 0;
    let cy = 0;
    for (const [x, y] of loopCCW) {
      cx += x;
      cy += y;
    }
    cx /= n;
    cy /= n;

    const zMid = Math.max(zBottom, zTop - bevelHeight);
    const innerLoop: Array<[number, number]> = loopCCW.map(([x, y]) => {
      const dx = x - cx;
      const dy = y - cy;
      const len = Math.hypot(dx, dy) || 1;
      const shrink = Math.max(0.15, (len - bevelInset) / len);
      return [cx + dx * shrink, cy + dy * shrink];
    });

    for (let i = 0; i < n; i += 1) {
      const j = (i + 1) % n;
      const [ax, ay] = loopCCW[i];
      const [bx, by] = loopCCW[j];
      const [iax, iay] = innerLoop[i];
      const [ibx, iby] = innerLoop[j];

      // Outer vertical wall
      this.quad(ax, ay, zBottom, bx, by, zBottom, bx, by, zMid, ax, ay, zMid);
      // Top bevel slope
      this.quad(ax, ay, zMid, bx, by, zMid, ibx, iby, zTop, iax, iay, zTop);
      // Top cap fan (works for star-convex & crescent shapes when triangulated below)
      this.tri(cx, cy, zTop, iax, iay, zTop, ibx, iby, zTop);
      // Bottom cap fan
      this.tri(cx, cy, zBottom, bx, by, zBottom, ax, ay, zBottom);
    }
  }

  /**
   * Adds a small oriented capsule/pill bead (for saddle-stitch relief dashes or stamens).
   */
  addOrientedPill(
    cx: number,
    cy: number,
    zBase: number,
    angleRad: number,
    length: number,
    width: number,
    height: number,
  ): void {
    const ca = Math.cos(angleRad);
    const sa = Math.sin(angleRad);
    const hl = length * 0.5;
    const hw = width * 0.5;
    const pt = (u: number, v: number, z: number): [number, number, number] => [
      cx + ca * u - sa * v,
      cy + sa * u + ca * v,
      z,
    ];

    const segs = 12;
    const baseRing: Array<[number, number, number]> = [];
    const topRing: Array<[number, number, number]> = [];
    for (let i = 0; i < segs; i += 1) {
      const t = (i / segs) * Math.PI * 2;
      const u = Math.cos(t) * hl;
      const v = Math.sin(t) * hw;
      baseRing.push(pt(u, v, zBase));
      topRing.push(pt(u * 0.72, v * 0.68, zBase + height));
    }
    const topCenter = pt(0, 0, zBase + height * 1.12);
    for (let i = 0; i < segs; i += 1) {
      const j = (i + 1) % segs;
      const b0 = baseRing[i];
      const b1 = baseRing[j];
      const t0 = topRing[i];
      const t1 = topRing[j];
      this.quad(b0[0], b0[1], b0[2], b1[0], b1[1], b1[2], t1[0], t1[1], t1[2], t0[0], t0[1], t0[2]);
      this.tri(topCenter[0], topCenter[1], topCenter[2], t0[0], t0[1], t0[2], t1[0], t1[1], t1[2]);
    }
  }

  /**
   * Adds a sculpted, thick, double-sided parametric surface patch (closed along all 4 rims)
   * for curved flower petals and couture ribbon loops.
   */
  addThickParametricPatch(
    uSteps: number,
    vSteps: number,
    evalTop: (u: number, v: number) => [number, number, number],
    evalBottom: (u: number, v: number) => [number, number, number],
  ): void {
    const topGrid: Array<Array<[number, number, number]>> = [];
    const botGrid: Array<Array<[number, number, number]>> = [];
    for (let iu = 0; iu <= uSteps; iu += 1) {
      const u = iu / uSteps;
      const topRow: Array<[number, number, number]> = [];
      const botRow: Array<[number, number, number]> = [];
      for (let iv = 0; iv <= vSteps; iv += 1) {
        const v = iv / vSteps;
        topRow.push(evalTop(u, v));
        botRow.push(evalBottom(u, v));
      }
      topGrid.push(topRow);
      botGrid.push(botRow);
    }

    // Top surface (+normal) & bottom surface (-normal)
    for (let iu = 0; iu < uSteps; iu += 1) {
      for (let iv = 0; iv < vSteps; iv += 1) {
        const t00 = topGrid[iu][iv];
        const t10 = topGrid[iu + 1][iv];
        const t11 = topGrid[iu + 1][iv + 1];
        const t01 = topGrid[iu][iv + 1];
        this.quad(t00[0], t00[1], t00[2], t10[0], t10[1], t10[2], t11[0], t11[1], t11[2], t01[0], t01[1], t01[2]);

        const b00 = botGrid[iu][iv];
        const b10 = botGrid[iu + 1][iv];
        const b11 = botGrid[iu + 1][iv + 1];
        const b01 = botGrid[iu][iv + 1];
        this.quad(b00[0], b00[1], b00[2], b01[0], b01[1], b01[2], b11[0], b11[1], b11[2], b10[0], b10[1], b10[2]);
      }
    }

    // Stitch all 4 perimeter rims so the patch is watertight for 3D printing!
    for (let iu = 0; iu < uSteps; iu += 1) {
      // v = 0 rim
      const tA = topGrid[iu][0];
      const tB = topGrid[iu + 1][0];
      const bA = botGrid[iu][0];
      const bB = botGrid[iu + 1][0];
      this.quad(bA[0], bA[1], bA[2], bB[0], bB[1], bB[2], tB[0], tB[1], tB[2], tA[0], tA[1], tA[2]);

      // v = 1 rim
      const tC = topGrid[iu][vSteps];
      const tD = topGrid[iu + 1][vSteps];
      const bC = botGrid[iu][vSteps];
      const bD = botGrid[iu + 1][vSteps];
      this.quad(tC[0], tC[1], tC[2], tD[0], tD[1], tD[2], bD[0], bD[1], bD[2], bC[0], bC[1], bC[2]);
    }
    for (let iv = 0; iv < vSteps; iv += 1) {
      // u = 0 rim
      const tA = topGrid[0][iv];
      const tB = topGrid[0][iv + 1];
      const bA = botGrid[0][iv];
      const bB = botGrid[0][iv + 1];
      this.quad(tA[0], tA[1], tA[2], tB[0], tB[1], tB[2], bB[0], bB[1], bB[2], bA[0], bA[1], bA[2]);

      // u = 1 rim
      const tC = topGrid[uSteps][iv];
      const tD = topGrid[uSteps][iv + 1];
      const bC = botGrid[uSteps][iv];
      const bD = botGrid[uSteps][iv + 1];
      this.quad(bC[0], bC[1], bC[2], bD[0], bD[1], bD[2], tD[0], tD[1], tD[2], tC[0], tC[1], tC[2]);
    }
  }

  /**
   * Adds a dome/hemisphere bead centered at `(cx, cy, zBase)`.
   */
  addDome(cx: number, cy: number, zBase: number, radius: number, height: number, segs = 14, rings = 5): void {
    const ringPts = (rIdx: number): Array<[number, number, number]> => {
      const phi = (rIdx / rings) * (Math.PI * 0.5);
      const r = Math.cos(phi) * radius;
      const z = zBase + Math.sin(phi) * height;
      const pts: Array<[number, number, number]> = [];
      for (let i = 0; i < segs; i += 1) {
        const th = (i / segs) * Math.PI * 2;
        pts.push([cx + Math.cos(th) * r, cy + Math.sin(th) * r, z]);
      }
      return pts;
    };

    const r0 = ringPts(0);
    for (let i = 0; i < segs; i += 1) {
      const a = r0[i];
      const b = r0[(i + 1) % segs];
      this.tri(cx, cy, zBase, b[0], b[1], b[2], a[0], a[1], a[2]);
    }
    for (let r = 0; r < rings - 1; r += 1) {
      const cur = ringPts(r);
      const nxt = ringPts(r + 1);
      for (let i = 0; i < segs; i += 1) {
        const j = (i + 1) % segs;
        this.quad(
          cur[i][0], cur[i][1], cur[i][2],
          cur[j][0], cur[j][1], cur[j][2],
          nxt[j][0], nxt[j][1], nxt[j][2],
          nxt[i][0], nxt[i][1], nxt[i][2],
        );
      }
    }
    const topRing = ringPts(rings - 1);
    for (let i = 0; i < segs; i += 1) {
      const a = topRing[i];
      const b = topRing[(i + 1) % segs];
      this.tri(a[0], a[1], a[2], b[0], b[1], b[2], cx, cy, zBase + height);
    }
  }
}

/**
 * Generates the signature **LunarStitch Emblem Badge**:
 * - Beveled circular brass medallion (`r = 0.50`) with recessed enamel/satin well
 * - Sculpted raised crescent moon with domed profile
 * - Four-point atelier compass star tucked inside the lunar crescent
 * - 18 slanted saddle-stitch beads tracing the inner gallery track
 */
export function generateLunarStitchBadge(): OrnamentGeometryData {
  const b = new MeshBuilder();

  // 1. Medallion body: flat back at z=0, crisp chamfered outer edge, raised bezel rim, recessed center well
  b.addLathe(
    [
      [0.485, 0.0],
      [0.5, 0.015],
      [0.5, 0.072],
      [0.478, 0.098],
      [0.432, 0.098],
      [0.415, 0.062],
      [0.0, 0.062],
    ],
    56,
  );

  // 2. Sculpted crescent moon built as a thick parametric arch band (zero self-intersection!)
  const crescentSteps = 26;
  const crescentProfileSteps = 5;
  const zWell = 0.06;
  const rOuter = 0.255;
  const cxMoon = -0.02;
  const cyMoon = 0.0;
  // Angle spans from -112 deg to +112 deg facing right (classic waxing/atelier lunar C!)
  const aMin = (-122 * Math.PI) / 180;
  const aMax = (122 * Math.PI) / 180;
  const evalCrescent = (u: number, v: number, isTop: boolean): [number, number, number] => {
    // u in [0,1] along crescent arc (+CCW); v in [0,1] from OUTER edge to INNER edge (-R)
    // so e_u x e_v = (+CCW) x (-R) = +Z (strictly outward normal on top relief face!)
    const ang = aMin + (aMax - aMin) * u + Math.PI; // centered around left (-X) so horns point right (+X)
    const taper = Math.sin(u * Math.PI); // 0 at tips, 1 at belly
    const halfWidth = 0.008 + 0.088 * Math.pow(taper, 0.85);
    const rCenter = rOuter - 0.055 - (1 - taper) * 0.012;
    const r = rCenter + (0.5 - v) * 2 * halfWidth;
    const x = cxMoon + Math.cos(ang) * r;
    const y = cyMoon + Math.sin(ang) * r;
    if (!isTop) return [x, y, zWell];
    // Crowned dome relief highest along spine (v=0.5) & belly (u=0.5)
    const archProfile = Math.sin(v * Math.PI);
    const lift = 0.02 + (0.052 * Math.pow(taper, 0.55) + 0.016) * (0.45 + 0.55 * archProfile);
    return [x, y, zWell + lift];
  };
  b.addThickParametricPatch(
    crescentSteps,
    crescentProfileSteps,
    (u, v) => evalCrescent(u, v, true),
    (u, v) => evalCrescent(u, v, false),
  );

  // 3. Four-point atelier star sparkle nestled in the crescent hollow
  const starCx = 0.135;
  const starCy = 0.045;
  const starOuter = 0.088;
  const starInner = 0.024;
  const starPts: Array<[number, number]> = [];
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * Math.PI * 2;
    const r = i % 2 === 0 ? starOuter : starInner;
    starPts.push([starCx + Math.cos(a) * r, starCy + Math.sin(a) * r]);
  }
  b.addBeveledPolygon(starPts, zWell, zWell + 0.068, 0.006, 0.022);

  // Secondary tiny star accent below
  const star2Cx = 0.175;
  const star2Cy = -0.075;
  const star2Pts: Array<[number, number]> = [];
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * Math.PI * 2;
    const r = i % 2 === 0 ? 0.046 : 0.013;
    star2Pts.push([star2Cx + Math.cos(a) * r, star2Cy + Math.sin(a) * r]);
  }
  b.addBeveledPolygon(star2Pts, zWell, zWell + 0.052, 0.004, 0.015);

  // 4. Signature slanted saddle-stitch border beads around inner track
  const beadCount = 18;
  const rTrack = 0.365;
  for (let i = 0; i < beadCount; i += 1) {
    const theta = (i / beadCount) * Math.PI * 2;
    const tangent = theta + Math.PI * 0.5 + 0.24; // 14-degree slanted saddle stitch!
    b.addOrientedPill(
      Math.cos(theta) * rTrack,
      Math.sin(theta) * rTrack,
      zWell,
      tangent,
      0.064,
      0.021,
      0.026,
    );
  }

  return normalizeRawTrianglesToOrnament(b.coords, 'lunarstitch_badge', 40);
}

/**
 * Generates a parametric **Sculpted Rosette / Camellia Flower**:
 * - Flat calyx base resting cleanly against cloth at `z = 0`
 * - Multi-layered golden-angle cupped 3D petals with softly curled tips
 * - Sculpted cluster of center stamens/buds
 */
export function generateSculptedRosette(params: RosetteParams = {}): OrnamentGeometryData {
  const petalCount = Math.max(5, Math.min(12, Math.round(params.petals ?? 7)));
  const layerCount = Math.max(2, Math.min(5, Math.round(params.layers ?? 3)));
  const bloom = Math.max(0.3, Math.min(1.0, params.bloom ?? 0.75));
  const b = new MeshBuilder();

  // Flat calyx backing disc for clean garment mounting
  b.addLathe(
    [
      [0.24, 0.0],
      [0.25, 0.018],
      [0.22, 0.036],
      [0.0, 0.036],
    ],
    28,
  );

  // Layered petals from outer tier inward
  for (let layer = 0; layer < layerCount; layer += 1) {
    const frac = layerCount > 1 ? layer / (layerCount - 1) : 0; // 0 = outer, 1 = inner
    const count = Math.max(4, Math.round(petalCount - layer * 0.8));
    const phase = layer * 2.3999632; // golden angle offset for organic botanical phyllotaxis!
    const petalLen = 0.44 * (1 - frac * 0.44);
    const petalWidth = (0.31 + (1 - bloom) * 0.05) * (1 - frac * 0.34);
    const baseRadius = 0.055 + (1 - frac) * 0.065;
    // Outer petals lay lower; inner petals stand taller & cup tighter
    const tiltDeg = (18 + frac * 42) * (1.25 - 0.45 * bloom);
    const tiltRad = (tiltDeg * Math.PI) / 180;
    const zStart = 0.025 + frac * 0.048;
    const thick = 0.022 * (1 - frac * 0.2);

    for (let p = 0; p < count; p += 1) {
      const az = phase + (p / count) * Math.PI * 2;
      const ca = Math.cos(az);
      const sa = Math.sin(az);

      const evalPetal = (u: number, v: number, isTop: boolean): [number, number, number] => {
        // u: 0 (base) -> 1 (tip); v: 0 (left edge) -> 1 (right edge)
        const s = v * 2 - 1; // [-1, 1]
        // Heart/camellia petal silhouette width profile
        const widthEnv = Math.sin(Math.pow(u, 0.65) * Math.PI) * (0.82 + 0.18 * Math.sin(u * Math.PI * 0.5));
        const lateral = s * petalWidth * 0.5 * widthEnv;
        // Soft natural petal cupping + gentle outward curl near tip
        const cup = (1 - s * s) * (-0.042 * Math.sin(u * Math.PI));
        const curlOut = Math.pow(u, 2.4) * 0.065 * bloom;

        const rLocal = baseRadius + u * petalLen * Math.cos(tiltRad) + curlOut * 0.35;
        const zLocal =
          zStart +
          u * petalLen * Math.sin(tiltRad) +
          Math.sin(u * Math.PI) * 0.055 * (1 - 0.3 * bloom) -
          curlOut * 0.42 -
          cup;

        const zOff = isTop ? thick * (0.45 + 0.55 * Math.sin(u * Math.PI)) : 0;
        const x = ca * rLocal - sa * lateral;
        const y = sa * rLocal + ca * lateral;
        return [x, y, Math.max(0.008, zLocal + zOff)];
      };

      b.addThickParametricPatch(
        7,
        6,
        (u, v) => evalPetal(u, v, true),
        (u, v) => evalPetal(u, v, false),
      );
    }
  }

  // Central sculpted bud & stamen cluster elevated cleanly to catch studio key light
  b.addDome(0, 0, 0.075, 0.105, 0.125, 16, 6);
  const stamenCount = 7;
  for (let i = 0; i < stamenCount; i += 1) {
    const a = (i / stamenCount) * Math.PI * 2;
    b.addDome(Math.cos(a) * 0.078, Math.sin(a) * 0.078, 0.075, 0.036, 0.078, 10, 4);
  }

  return normalizeRawTrianglesToOrnament(b.coords, 'sculpted_rosette', 52);
}

/**
 * Generates an **Atelier Ribbon Bow**:
 * - Twin gracefully arched 3D teardrop ribbon loops
 * - Wrapped pleated center knot
 * - Two angled swallowtail ribbon streamers
 */
export function generateAtelierBow(): OrnamentGeometryData {
  const b = new MeshBuilder();

  // Twin symmetric ribbon loops (+X and -X)
  for (const side of [-1, 1] as const) {
    const evalLoop = (u: number, v: number, isTop: boolean): [number, number, number] => {
      // u in [0, 1] sweeps from center knot out around loop tip and back to center;
      // invert lateral v sign on left loop so both loops maintain strictly outward +Z winding!
      const theta = u * Math.PI * 2;
      const loopX = side * (0.04 + 0.44 * Math.pow(Math.sin(u * Math.PI), 0.78));
      const spreadY = Math.sin(theta) * 0.14 * (0.45 + 0.55 * Math.sin(u * Math.PI));
      const ribHalfW = 0.068 + 0.065 * Math.sin(u * Math.PI);
      const s = (side > 0 ? 1 : -1) * (v * 2 - 1);
      const y = spreadY + s * ribHalfW;
      // 3D puff height of the upper & lower ribbon arch
      const upperSide = Math.cos(theta * 0.5) >= 0 ? 1 : -1;
      const puff = 0.025 + 0.13 * Math.sin(u * Math.PI) * (0.55 + 0.45 * upperSide * 0.4);
      const foldCrease = -Math.abs(s) * 0.015 * Math.sin(u * Math.PI);
      const thick = 0.018;
      const z = Math.max(0.008, puff + foldCrease + (isTop ? thick : 0));
      return [loopX, y, z];
    };
    b.addThickParametricPatch(
      18,
      5,
      (u, v) => evalLoop(u, v, true),
      (u, v) => evalLoop(u, v, false),
    );
  }

  // Twin angled swallowtail ribbon tails draping softly downward (-Y)
  for (const side of [-1, 1] as const) {
    const evalTail = (u: number, v: number, isTop: boolean): [number, number, number] => {
      const s = v * 2 - 1;
      // V-notch swallowtail cut at tip u=1
      const notch = 1 - Math.max(0, (u - 0.75) / 0.25) * (1 - Math.abs(s)) * 0.22;
      const len = u * 0.34 * notch;
      const angle = -Math.PI * 0.5 + side * 0.42;
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);
      const w = (0.055 + u * 0.032) * s;
      const x = side * 0.02 + ca * len - sa * w;
      const y = -0.02 + sa * len + ca * w;
      const wave = 0.058 * (1 - u * 0.65) + Math.sin(u * Math.PI) * 0.024;
      const z = Math.max(0.005, wave + (isTop ? 0.016 : 0));
      return [x, y, z];
    };
    b.addThickParametricPatch(
      10,
      5,
      (u, v) => evalTail(u, v, true),
      (u, v) => evalTail(u, v, false),
    );
  }

  // Wrapped center knot band (solid rounded pillow sitting cleanly from z=0)
  const knotU = 12;
  const knotV = 8;
  const evalKnot = (u: number, v: number, isTop: boolean): [number, number, number] => {
    const x = (u - 0.5) * 0.145;
    const s = v * 2 - 1;
    const pinch = 1 - 0.16 * Math.cos((u - 0.5) * Math.PI);
    const y = s * 0.115 * pinch;
    const arch = Math.sqrt(Math.max(0, 1 - s * s * 0.85));
    const z = isTop ? 0.04 + 0.138 * arch : 0.0;
    return [x, y, z];
  };
  b.addThickParametricPatch(
    knotU,
    knotV,
    (u, v) => evalKnot(u, v, true),
    (u, v) => evalKnot(u, v, false),
  );

  return normalizeRawTrianglesToOrnament(b.coords, 'atelier_bow', 48);
}

/**
 * Generates a **Wax Seal Star Brooch**:
 * - Hand-stamped organic scalloped medallion border
 * - Recessed stamp dish
 * - Faceted six-point compass star in crisp high relief
 */
export function generateSealCharm(): OrnamentGeometryData {
  const b = new MeshBuilder();

  const organicWave = (th: number) =>
    1 + 0.055 * Math.sin(th * 5 + 0.4) + 0.032 * Math.cos(th * 3 - 0.8) + 0.018 * Math.sin(th * 9);

  // Scalloped wax seal disc with puffed organic rim & sunken stamp well
  b.addLathe(
    [
      [0.46, 0.0],
      [0.49, 0.028],
      [0.485, 0.082],
      [0.445, 0.118],
      [0.39, 0.118],
      [0.365, 0.068],
      [0.0, 0.068],
    ],
    64,
    organicWave,
  );

  // Faceted 6-point atelier compass star in high relief
  const pts = 6;
  const rOut = 0.285;
  const rIn = 0.088;
  const zWell = 0.066;
  const zTip = 0.162;
  const zRim = 0.092;
  for (let i = 0; i < pts; i += 1) {
    const aPeak = (i / pts) * Math.PI * 2 + Math.PI / 2;
    const aPrev = ((i - 0.5) / pts) * Math.PI * 2 + Math.PI / 2;
    const aNext = ((i + 0.5) / pts) * Math.PI * 2 + Math.PI / 2;
    const ox = Math.cos(aPeak) * rOut;
    const oy = Math.sin(aPeak) * rOut;
    const px = Math.cos(aPrev) * rIn;
    const py = Math.sin(aPrev) * rIn;
    const nx = Math.cos(aNext) * rIn;
    const ny = Math.sin(aNext) * rIn;

    // Two crisp jewel facets per star arm
    b.tri(0, 0, zTip, px, py, zRim, ox, oy, zWell + 0.018);
    b.tri(0, 0, zTip, ox, oy, zWell + 0.018, nx, ny, zRim);
    // Side walls down into well
    b.quad(px, py, zWell, ox, oy, zWell, ox, oy, zWell + 0.018, px, py, zRim);
    b.quad(ox, oy, zWell, nx, ny, zWell, nx, ny, zRim, ox, oy, zWell + 0.018);
  }

  // Subtle center jewel dome
  b.addDome(0, 0, 0.125, 0.055, 0.052, 14, 4);

  return normalizeRawTrianglesToOrnament(b.coords, 'seal_charm', 36);
}

export function generateBuiltinOrnament(
  id: BuiltinOrnamentId,
  params?: RosetteParams,
): OrnamentGeometryData {
  switch (id) {
    case 'lunarstitch_badge':
      return generateLunarStitchBadge();
    case 'sculpted_rosette':
      return generateSculptedRosette(params);
    case 'atelier_bow':
      return generateAtelierBow();
    case 'seal_charm':
      return generateSealCharm();
    default:
      return generateLunarStitchBadge();
  }
}
