import type { LunarIr, PanelMesh3D } from '@lunarstitch/core';
import type { PanelStrainField } from '@lunarstitch/plugin-mannequin';

export interface LinkedSurfacePoint {
  panelName: string;
  materialName: string;
  /** Panel-local 2D coordinates in mm (relative to panel.x, panel.y). */
  localXMm: number;
  localYMm: number;
  /** Global authored 2D pattern coordinates in mm (matching SVG/DXF layout). */
  authoredXMm: number;
  authoredYMm: number;
  /** Interpolated 3D world position on the panel mesh (meters). */
  worldPos: [number, number, number];
  /** Interpolated unit surface normal in 3D world space. */
  worldNormal: [number, number, number];
  /** Interpolated continuum principal stretches (sigma_1 >= sigma_2) at this point. */
  stretchMax: number;
  stretchMin: number;
  /** Which viewport originated this hover ('3d' | '2d'). */
  source: '3d' | '2d';
}

export interface SvgCoordinateTransform {
  maxY: number;
  margin: number;
}

export function authoredToSvgPoint(
  authoredXMm: number,
  authoredYMm: number,
  transform: SvgCoordinateTransform,
): { x: number; y: number } {
  return {
    x: authoredXMm,
    y: transform.maxY + transform.margin - authoredYMm,
  };
}

export function svgToAuthoredPoint(
  svgX: number,
  svgY: number,
  transform: SvgCoordinateTransform,
): { x: number; y: number } {
  return {
    x: svgX,
    y: transform.maxY + transform.margin - svgY,
  };
}

function triangleNormal(
  positions: readonly number[],
  i0: number,
  i1: number,
  i2: number,
): [number, number, number] {
  const ax = positions[i1 * 3] - positions[i0 * 3];
  const ay = positions[i1 * 3 + 1] - positions[i0 * 3 + 1];
  const az = positions[i1 * 3 + 2] - positions[i0 * 3 + 2];
  const bx = positions[i2 * 3] - positions[i0 * 3];
  const by = positions[i2 * 3 + 1] - positions[i0 * 3 + 1];
  const bz = positions[i2 * 3 + 2] - positions[i0 * 3 + 2];
  const nx = ay * bz - az * by;
  const ny = az * bx - ax * bz;
  const nz = ax * by - ay * bx;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

/**
 * Computes barycentric weights `(w0, w1, w2)` of a 3D point `p` projected onto
 * triangle `(a, b, c)` in R^3.
 */
export function barycentric3D(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
): [number, number, number] {
  const v0x = bx - ax;
  const v0y = by - ay;
  const v0z = bz - az;
  const v1x = cx - ax;
  const v1y = cy - ay;
  const v1z = cz - az;
  const v2x = px - ax;
  const v2y = py - ay;
  const v2z = pz - az;

  const d00 = v0x * v0x + v0y * v0y + v0z * v0z;
  const d01 = v0x * v1x + v0y * v1y + v0z * v1z;
  const d11 = v1x * v1x + v1y * v1y + v1z * v1z;
  const d20 = v2x * v0x + v2y * v0y + v2z * v0z;
  const d21 = v2x * v1x + v2y * v1y + v2z * v1z;
  const denom = d00 * d11 - d01 * d01;
  if (Math.abs(denom) < 1e-14) return [1 / 3, 1 / 3, 1 / 3];

  const v = (d11 * d20 - d01 * d21) / denom;
  const w = (d00 * d21 - d01 * d20) / denom;
  const u = 1 - v - w;
  return [u, v, w];
}

/**
 * Maps a 3D raycast triangle hit `(faceIndices, hitPoint)` on a `PanelMesh3D`
 * back to its exact authoritative 2D pattern coordinates (mm) and local strain.
 */
export function map3dTriangleHitToLinkedSurface(
  ir: LunarIr,
  pm: PanelMesh3D,
  faceIndices: [number, number, number],
  hitPoint: [number, number, number],
  strainField?: PanelStrainField,
): LinkedSurfacePoint | null {
  const panel = ir.panels[pm.panelName];
  if (!panel) return null;
  const [i0, i1, i2] = faceIndices;
  const pos = pm.positions;
  const coords = pm.panelCoordsMm;
  if (i2 * 3 + 2 >= pos.length || i2 * 2 + 1 >= coords.length) return null;

  const [w0, w1, w2] = barycentric3D(
    hitPoint[0],
    hitPoint[1],
    hitPoint[2],
    pos[i0 * 3],
    pos[i0 * 3 + 1],
    pos[i0 * 3 + 2],
    pos[i1 * 3],
    pos[i1 * 3 + 1],
    pos[i1 * 3 + 2],
    pos[i2 * 3],
    pos[i2 * 3 + 1],
    pos[i2 * 3 + 2],
  );

  const localXMm = w0 * coords[i0 * 2] + w1 * coords[i1 * 2] + w2 * coords[i2 * 2];
  const localYMm = w0 * coords[i0 * 2 + 1] + w1 * coords[i1 * 2 + 1] + w2 * coords[i2 * 2 + 1];
  const stretchMax = strainField
    ? w0 * (strainField.vertexMaxStretch[i0] ?? 1) +
      w1 * (strainField.vertexMaxStretch[i1] ?? 1) +
      w2 * (strainField.vertexMaxStretch[i2] ?? 1)
    : 1;
  const stretchMin = strainField
    ? w0 * (strainField.vertexMinStretch[i0] ?? 1) +
      w1 * (strainField.vertexMinStretch[i1] ?? 1) +
      w2 * (strainField.vertexMinStretch[i2] ?? 1)
    : 1;

  return {
    panelName: pm.panelName,
    materialName: pm.materialName,
    localXMm,
    localYMm,
    authoredXMm: panel.x + localXMm,
    authoredYMm: panel.y + localYMm,
    worldPos: hitPoint,
    worldNormal: triangleNormal(pos, i0, i1, i2),
    stretchMax,
    stretchMin,
    source: '3d',
  };
}

/**
 * Maps an authored 2D pattern coordinate `(authoredXMm, authoredYMm)` to its
 * exact corresponding 3D point on the matching panel mesh via 2D triangle
 * barycentric lookup (with seam-allowance edge clamping when hovering near the cut edge).
 */
export function map2dAuthoredPointToLinkedSurface(
  ir: LunarIr,
  panelMeshes: PanelMesh3D[],
  strainFields: Record<string, PanelStrainField>,
  authoredXMm: number,
  authoredYMm: number,
  preferredPanelName?: string | null,
): LinkedSurfacePoint | null {
  const candidates = preferredPanelName
    ? [
        ...panelMeshes.filter((pm) => pm.panelName === preferredPanelName),
        ...panelMeshes.filter((pm) => pm.panelName !== preferredPanelName),
      ]
    : panelMeshes;

  // 1. Exact triangle containment pass
  for (const pm of candidates) {
    const panel = ir.panels[pm.panelName];
    if (!panel || pm.panelCoordsMm.length < 6) continue;
    const lx = authoredXMm - panel.x;
    const ly = authoredYMm - panel.y;
    const margin = (panel.seamAllowanceMm ?? 0) + 12;
    if (lx < -margin || ly < -margin || lx > panel.width + margin || ly > panel.height + margin) {
      continue;
    }

    const coords = pm.panelCoordsMm;
    const indices = pm.indices;
    for (let t = 0; t < indices.length; t += 3) {
      const i0 = indices[t];
      const i1 = indices[t + 1];
      const i2 = indices[t + 2];
      const ax = coords[i0 * 2];
      const ay = coords[i0 * 2 + 1];
      const bx = coords[i1 * 2];
      const by = coords[i1 * 2 + 1];
      const cx = coords[i2 * 2];
      const cy = coords[i2 * 2 + 1];

      const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(det) < 1e-8) continue;
      const w0 = ((by - cy) * (lx - cx) + (cx - bx) * (ly - cy)) / det;
      const w1 = ((cy - ay) * (lx - cx) + (ax - cx) * (ly - cy)) / det;
      const w2 = 1 - w0 - w1;
      if (w0 >= -1e-4 && w1 >= -1e-4 && w2 >= -1e-4) {
        return interpolate2dHit(pm, panel, strainFields[pm.panelName], i0, i1, i2, w0, w1, w2, lx, ly);
      }
    }
  }

  // 2. Fallback: if hovering inside a panel's seam-allowance strip (between sew & cut outline),
  //    snap cleanly to the nearest mesh vertex on the preferred panel within (seamAllowance + 6mm).
  if (preferredPanelName) {
    const pm = panelMeshes.find((m) => m.panelName === preferredPanelName);
    const panel = pm ? ir.panels[pm.panelName] : undefined;
    if (pm && panel && pm.panelCoordsMm.length >= 6) {
      const lx = authoredXMm - panel.x;
      const ly = authoredYMm - panel.y;
      const snapLimitMm = Math.max(16, (panel.seamAllowanceMm ?? 0) + 8);
      let bestIdx = -1;
      let bestDistSq = snapLimitMm * snapLimitMm;
      const vCount = pm.panelCoordsMm.length / 2;
      for (let i = 0; i < vCount; i += 1) {
        const dx = pm.panelCoordsMm[i * 2] - lx;
        const dy = pm.panelCoordsMm[i * 2 + 1] - ly;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestIdx = i;
        }
      }
      if (bestIdx >= 0) {
        const field = strainFields[pm.panelName];
        return {
          panelName: pm.panelName,
          materialName: pm.materialName,
          localXMm: lx,
          localYMm: ly,
          authoredXMm,
          authoredYMm,
          worldPos: [
            pm.positions[bestIdx * 3],
            pm.positions[bestIdx * 3 + 1],
            pm.positions[bestIdx * 3 + 2],
          ],
          worldNormal: [0, 1, 0],
          stretchMax: field?.vertexMaxStretch[bestIdx] ?? 1,
          stretchMin: field?.vertexMinStretch[bestIdx] ?? 1,
          source: '2d',
        };
      }
    }
  }

  return null;
}

function interpolate2dHit(
  pm: PanelMesh3D,
  panel: { x: number; y: number },
  field: PanelStrainField | undefined,
  i0: number,
  i1: number,
  i2: number,
  w0: number,
  w1: number,
  w2: number,
  localXMm: number,
  localYMm: number,
): LinkedSurfacePoint {
  const pos = pm.positions;
  const wx = w0 * pos[i0 * 3] + w1 * pos[i1 * 3] + w2 * pos[i2 * 3];
  const wy = w0 * pos[i0 * 3 + 1] + w1 * pos[i1 * 3 + 1] + w2 * pos[i2 * 3 + 1];
  const wz = w0 * pos[i0 * 3 + 2] + w1 * pos[i1 * 3 + 2] + w2 * pos[i2 * 3 + 2];
  const stretchMax = field
    ? w0 * (field.vertexMaxStretch[i0] ?? 1) +
      w1 * (field.vertexMaxStretch[i1] ?? 1) +
      w2 * (field.vertexMaxStretch[i2] ?? 1)
    : 1;
  const stretchMin = field
    ? w0 * (field.vertexMinStretch[i0] ?? 1) +
      w1 * (field.vertexMinStretch[i1] ?? 1) +
      w2 * (field.vertexMinStretch[i2] ?? 1)
    : 1;

  return {
    panelName: pm.panelName,
    materialName: pm.materialName,
    localXMm,
    localYMm,
    authoredXMm: panel.x + localXMm,
    authoredYMm: panel.y + localYMm,
    worldPos: [wx, wy, wz],
    worldNormal: triangleNormal(pos, i0, i1, i2),
    stretchMax,
    stretchMin,
    source: '2d',
  };
}

/**
 * Returns a CSS hex color matching the 3D Strain Heatmap ramp for a given
 * principal stretch pair `(sigma_1, sigma_2)`.
 */
export function strainColorHex(sMax: number, sMin: number): string {
  const stretchExcess = Math.max(0, sMax - 1);
  const compressExcess = Math.max(0, 1 - sMin);
  if (compressExcess > stretchExcess && sMin < 0.96) {
    return sMin < 0.82 ? '#2563eb' : '#38bdf8';
  }
  if (sMax <= 1.05) return '#22c55e';
  if (sMax <= 1.25) return '#eab308';
  if (sMax <= 1.65) return '#f97316';
  return '#dc2626';
}
