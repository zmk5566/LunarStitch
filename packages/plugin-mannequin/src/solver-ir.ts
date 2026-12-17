import {
  pointAtDistance,
  polylineMetrics,
  type CompiledPanel,
  type CompiledPath,
  type CompiledSupportForm,
  type LunarIr,
  type PanelMesh3D,
  type SceneSeamAudit,
  type SeamResidualMetric,
  type SeamZipperPair,
  type SimMesh2D,
  type SolverIR,
  type SolverPanelSpec,
  type SolverSeamZipper,
} from '@lunarstitch/core';

function locatePointInPanelMesh2D(
  pm: PanelMesh3D,
  lx: number,
  ly: number,
): { tri: number; bary: [number, number, number] } | null {
  const coords = pm.panelCoordsMm;
  const idx = pm.indices;
  const triCount = Math.floor(idx.length / 3);
  let bestTri = -1;
  let bestBary: [number, number, number] = [1 / 3, 1 / 3, 1 / 3];
  let bestDistSq = Number.POSITIVE_INFINITY;

  for (let t = 0; t < triCount; t += 1) {
    const i0 = idx[t * 3];
    const i1 = idx[t * 3 + 1];
    const i2 = idx[t * 3 + 2];
    const ax = coords[i0 * 2];
    const ay = coords[i0 * 2 + 1];
    const bx = coords[i1 * 2];
    const by = coords[i1 * 2 + 1];
    const cx = coords[i2 * 2];
    const cy = coords[i2 * 2 + 1];

    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(det) < 1e-9) continue;
    const w0 = ((by - cy) * (lx - cx) + (cx - bx) * (ly - cy)) / det;
    const w1 = ((cy - ay) * (lx - cx) + (ax - cx) * (ly - cy)) / det;
    const w2 = 1 - w0 - w1;
    if (w0 >= -1e-4 && w1 >= -1e-4 && w2 >= -1e-4) {
      const c0 = Math.max(0, w0);
      const c1 = Math.max(0, w1);
      const c2 = Math.max(0, w2);
      const s = c0 + c1 + c2 || 1;
      return { tri: t, bary: [c0 / s, c1 / s, c2 / s] };
    }

    const mx = (ax + bx + cx) / 3;
    const my = (ay + by + cy) / 3;
    const d2 = (lx - mx) ** 2 + (ly - my) ** 2;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestTri = t;
      const c0 = Math.max(0, w0);
      const c1 = Math.max(0, w1);
      const c2 = Math.max(0, w2);
      const s = c0 + c1 + c2;
      bestBary = s > 1e-9 ? [c0 / s, c1 / s, c2 / s] : [1 / 3, 1 / 3, 1 / 3];
    }
  }

  return bestTri >= 0 ? { tri: bestTri, bary: bestBary } : null;
}

function evalBarycentric3D(
  pm: PanelMesh3D,
  tri: number,
  bary: readonly [number, number, number],
): [number, number, number] {
  const i0 = pm.indices[tri * 3];
  const i1 = pm.indices[tri * 3 + 1];
  const i2 = pm.indices[tri * 3 + 2];
  const p = pm.positions;
  return [
    bary[0] * p[i0 * 3] + bary[1] * p[i1 * 3] + bary[2] * p[i2 * 3],
    bary[0] * p[i0 * 3 + 1] + bary[1] * p[i1 * 3 + 1] + bary[2] * p[i2 * 3 + 1],
    bary[0] * p[i0 * 3 + 2] + bary[1] * p[i1 * 3 + 2] + bary[2] * p[i2 * 3 + 2],
  ];
}

function samplePathBindings(
  panel: CompiledPanel,
  path: CompiledPath,
  pm: PanelMesh3D,
  count: number,
): Array<{ s: number; tri: number; bary: [number, number, number]; pos3d: [number, number, number] }> {
  const metrics = polylineMetrics(path.points);
  if (metrics.length < 1e-4) return [];
  const out: Array<{
    s: number;
    tri: number;
    bary: [number, number, number];
    pos3d: [number, number, number];
  }> = [];

  for (let k = 0; k < count; k += 1) {
    const s = count > 1 ? k / (count - 1) : 0.5;
    const pt = pointAtDistance(metrics, s * metrics.length);
    const lx = pt.x - panel.x;
    const ly = pt.y - panel.y;
    const loc = locatePointInPanelMesh2D(pm, lx, ly);
    if (!loc) continue;
    out.push({
      s,
      tri: loc.tri,
      bary: loc.bary,
      pos3d: evalBarycentric3D(pm, loc.tri, loc.bary),
    });
  }
  return out;
}

/**
 * Builds the canonical, solver-agnostic `SolverIR` (`/scene/solver-ir.json`) and
 * live `SceneSeamAudit` (`/scene/seam-audit.json`) from compiled IR, 2D CDT meshes,
 * Stage A 3D initial embeddings, mannequins, and active support forms.
 */
export function buildSolverIrAndSeamAudit(params: {
  ir: LunarIr;
  panelMeshes: PanelMesh3D[];
  simMeshes: Record<string, SimMesh2D> | null;
  arrangementMode: 'mannequin-wrap' | 'seam-graph-fold' | 'flat-sheet';
  mannequinNames: string[];
  supportForms: CompiledSupportForm[];
}): { solverIr: SolverIR; seamAudit: SceneSeamAudit } {
  const { ir, panelMeshes, simMeshes, arrangementMode, mannequinNames, supportForms } = params;
  const meshByPanel = new Map<string, PanelMesh3D>(panelMeshes.map((m) => [m.panelName, m]));

  const initialPositionsM: number[] = [];
  const restCoordsMm: number[] = [];
  const triangles: number[] = [];
  const panelSpecs: SolverPanelSpec[] = [];

  let totalHinges = 0;
  let totalDartSlits = 0;

  for (const pm of panelMeshes) {
    const mat = ir.materials[pm.materialName];
    const sim = simMeshes?.[pm.panelName];
    const vertexOffset = initialPositionsM.length / 3;
    const triangleOffset = triangles.length / 3;
    const vCount = Math.floor(pm.positions.length / 3);
    const tCount = Math.floor(pm.indices.length / 3);

    for (let i = 0; i < pm.positions.length; i += 1) {
      initialPositionsM.push(Number(pm.positions[i].toFixed(6)));
    }
    for (let i = 0; i < pm.panelCoordsMm.length; i += 1) {
      restCoordsMm.push(Number(pm.panelCoordsMm[i].toFixed(3)));
    }
    for (let i = 0; i < pm.indices.length; i += 1) {
      triangles.push(vertexOffset + pm.indices[i]);
    }

    const hinges = sim?.hinges ?? [];
    const dartSlits = sim?.dartSlits ?? pm.dartSlits ?? [];
    totalHinges += hinges.length;
    totalDartSlits += dartSlits.length;

    panelSpecs.push({
      panelName: pm.panelName,
      partName: pm.partName,
      materialName: pm.materialName,
      mesherId: pm.mesherId ?? sim?.mesherId ?? 'scanline-fallback',
      vertexOffset,
      vertexCount: vCount,
      triangleOffset,
      triangleCount: tCount,
      mechanics: {
        thicknessM: mat?.mechanics.thicknessM ?? 0.001,
        arealDensityKgM2: mat?.mechanics.arealDensityKgM2 ?? 0.3,
        workingStrainX: mat?.mechanics.workingStrainX ?? 0.02,
        workingStrainY: mat?.mechanics.workingStrainY ?? 0.02,
        frictionCoefficient: mat?.mechanics.frictionCoefficient ?? 0.45,
        damping: mat?.mechanics.damping ?? 0.97,
        grainAngleRad: mat?.fabrication.grainAngleRad ?? 0,
        complianceScale: mat?.mechanics.complianceScale ?? { stretch: 1, shear: 1, bend: 1 },
      },
      dartSlits,
      hinges,
    });
  }

  // Build paired arc-length seam zippers & evaluate exact 3D residual gap per seam
  const seamZippers: SolverSeamZipper[] = [];
  const seamMetrics: SeamResidualMetric[] = [];
  let gapSumAll = 0;
  let gapCountAll = 0;
  let globalMaxGapMm = 0;

  for (const seam of Object.values(ir.seams)) {
    const pathA = ir.paths[seam.pathA];
    const pathB = ir.paths[seam.pathB];
    if (!pathA || !pathB) continue;
    const panelA = ir.panels[pathA.panel];
    const panelB = ir.panels[pathB.panel];
    const pmA = meshByPanel.get(pathA.panel);
    const pmB = meshByPanel.get(pathB.panel);
    if (!panelA || !panelB || !pmA || !pmB) continue;

    const lenA = polylineMetrics(pathA.points).length;
    const lenB = polylineMetrics(pathB.points).length;
    const meanLen = (lenA + lenB) * 0.5;
    const sampleCount = Math.max(5, Math.min(48, Math.ceil(meanLen / 18) + 1));

    const samplesA = samplePathBindings(panelA, pathA, pmA, sampleCount);
    const samplesB = samplePathBindings(panelB, pathB, pmB, sampleCount);
    const n = Math.min(samplesA.length, samplesB.length);
    if (n === 0) continue;

    // Auto-orient pathB direction (forward vs reversed) using 3D Stage A proximity
    let fwdDist = 0;
    let revDist = 0;
    for (let k = 0; k < n; k += 1) {
      const a = samplesA[k].pos3d;
      const bFwd = samplesB[k].pos3d;
      const bRev = samplesB[n - 1 - k].pos3d;
      fwdDist += Math.hypot(a[0] - bFwd[0], a[1] - bFwd[1], a[2] - bFwd[2]);
      revDist += Math.hypot(a[0] - bRev[0], a[1] - bRev[1], a[2] - bRev[2]);
    }
    const reversedB = revDist + 1e-4 < fwdDist;

    const pairs: SeamZipperPair[] = [];
    let seamGapSum = 0;
    let seamMaxGap = 0;
    let seamMinGap = Number.POSITIVE_INFINITY;

    for (let k = 0; k < n; k += 1) {
      const sa = samplesA[k];
      const sb = samplesB[reversedB ? n - 1 - k : k];
      const gapMm =
        Math.hypot(
          sa.pos3d[0] - sb.pos3d[0],
          sa.pos3d[1] - sb.pos3d[1],
          sa.pos3d[2] - sb.pos3d[2],
        ) * 1000;
      seamGapSum += gapMm;
      if (gapMm > seamMaxGap) seamMaxGap = gapMm;
      if (gapMm < seamMinGap) seamMinGap = gapMm;
      gapSumAll += gapMm;
      gapCountAll += 1;
      if (gapMm > globalMaxGapMm) globalMaxGapMm = gapMm;

      pairs.push({
        s: Number(sa.s.toFixed(4)),
        panelA: panelA.name,
        triA: sa.tri,
        baryA: [
          Number(sa.bary[0].toFixed(4)),
          Number(sa.bary[1].toFixed(4)),
          Number(sa.bary[2].toFixed(4)),
        ],
        panelB: panelB.name,
        triB: sb.tri,
        baryB: [
          Number(sb.bary[0].toFixed(4)),
          Number(sb.bary[1].toFixed(4)),
          Number(sb.bary[2].toFixed(4)),
        ],
      });
    }

    seamZippers.push({
      seamName: seam.name,
      seamType: seam.type,
      construction: seam.construction,
      panelA: panelA.name,
      panelB: panelB.name,
      pathA: pathA.name,
      pathB: pathB.name,
      lengthAMm: Number(lenA.toFixed(2)),
      lengthBMm: Number(lenB.toFixed(2)),
      easeRatio: Number((Math.max(lenA, lenB) / Math.max(1e-3, Math.min(lenA, lenB))).toFixed(3)),
      reversedB,
      pairs,
    });

    seamMetrics.push({
      seamName: seam.name,
      panelA: panelA.name,
      panelB: panelB.name,
      construction: seam.construction,
      pairCount: pairs.length,
      meanGapMm: Number((seamGapSum / n).toFixed(2)),
      maxGapMm: Number(seamMaxGap.toFixed(2)),
      minGapMm: Number((Number.isFinite(seamMinGap) ? seamMinGap : 0).toFixed(2)),
    });
  }

  const solverIr: SolverIR = {
    schemaVersion: 'lunarstitch.solver-ir/1',
    projectName: ir.project.name,
    arrangementMode,
    totalVertices: initialPositionsM.length / 3,
    totalTriangles: triangles.length / 3,
    totalHinges,
    totalDartSlits,
    totalSeamZippers: seamZippers.length,
    initialPositionsM,
    restCoordsMm,
    triangles,
    panels: panelSpecs,
    seamZippers,
    colliders: {
      groundPlaneY: 0,
      mannequins: mannequinNames,
      supportForms: supportForms.map((f) => ({
        name: f.name,
        kind: f.kind,
        collider: f.collider,
      })),
    },
  };

  const seamAudit: SceneSeamAudit = {
    schemaVersion: 'lunarstitch.seam-audit/1',
    arrangementMode,
    totalSeams: seamMetrics.length,
    globalMeanGapMm: Number((gapCountAll > 0 ? gapSumAll / gapCountAll : 0).toFixed(2)),
    globalMaxGapMm: Number(globalMaxGapMm.toFixed(2)),
    seams: seamMetrics,
  };

  return { solverIr, seamAudit };
}
