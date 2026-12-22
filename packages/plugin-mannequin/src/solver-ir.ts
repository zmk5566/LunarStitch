import {
  boundsOfPointSets,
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
  type SolverClosurePair,
  type SolverIR,
  type SolverPanelSpec,
  type SolverPinnedGroup,
  type SolverSeamZipper,
  type SolverSurfaceAttachment,
} from '@lunarstitch/core';
import { detectBagStraps, type StrapPosture } from './bag-arrangement.ts';
import { findClosestHostBarycentric2D } from './placement.ts';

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

function findPathBoundaryVertices(
  panel: CompiledPanel,
  pm: PanelMesh3D,
  path: CompiledPath,
): number[] {
  const local = path.points.map((p) => ({ x: p.x - panel.x, y: p.y - panel.y }));
  if (local.length < 2) return [];
  const vCount = Math.floor(pm.panelCoordsMm.length / 2);
  const hits: Array<{ v: number; s: number }> = [];
  for (let v = 0; v < vCount; v += 1) {
    const vx = pm.panelCoordsMm[v * 2];
    const vy = pm.panelCoordsMm[v * 2 + 1];
    let minD = Number.POSITIVE_INFINITY;
    let bestS = 0;
    let cum = 0;
    for (let i = 0; i + 1 < local.length; i += 1) {
      const ax = local[i].x;
      const ay = local[i].y;
      const bx = local[i + 1].x;
      const by = local[i + 1].y;
      const abx = bx - ax;
      const aby = by - ay;
      const l2 = abx * abx + aby * aby;
      const segLen = Math.sqrt(l2);
      const t =
        l2 > 1e-9 ? Math.max(0, Math.min(1, ((vx - ax) * abx + (vy - ay) * aby) / l2)) : 0;
      const d = Math.hypot(vx - (ax + t * abx), vy - (ay + t * aby));
      if (d < minD) {
        minD = d;
        bestS = cum + t * segLen;
      }
      cum += segLen;
    }
    if (minD < 1.25) {
      hits.push({ v, s: bestS });
    }
  }
  hits.sort((a, b) => a.s - b.s);
  return hits.map((h) => h.v);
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
  strapPosture?: StrapPosture;
}): { solverIr: SolverIR; seamAudit: SceneSeamAudit } {
  const { ir, panelMeshes, simMeshes, arrangementMode, mannequinNames, supportForms, strapPosture } = params;
  const meshByPanel = new Map<string, PanelMesh3D>(panelMeshes.map((m) => [m.panelName, m]));

  const initialPositionsM: number[] = [];
  const restCoordsMm: number[] = [];
  const triangles: number[] = [];
  const panelSpecs: SolverPanelSpec[] = [];

  let totalHinges = 0;
  let totalDartSlits = 0;

  for (const pm of panelMeshes) {
    const panel = ir.panels[pm.panelName];
    const mat = ir.materials[pm.materialName];
    const reinf = panel?.reinforcement;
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

    const baseDensity = mat?.mechanics.arealDensityKgM2 ?? 0.3;
    let solverAttachment: SolverSurfaceAttachment | undefined;
    if (panel?.surfaceAttachment) {
      const att = panel.surfaceAttachment;
      const hostMesh = meshByPanel.get(att.hostPanel);
      if (hostMesh && hostMesh.indices.length > 0) {
        const patchBounds = boundsOfPointSets([panel.sewOutline ?? panel.outline]);
        const pCx = (patchBounds.minX + patchBounds.maxX) * 0.5;
        const pCy = (patchBounds.minY + patchBounds.maxY) * 0.5;
        const rotRad = ((att.rotationDeg ?? 0) * Math.PI) / 180;
        const cosR = Math.cos(rotRad);
        const sinR = Math.sin(rotRad);
        const vertexAnchors: SolverSurfaceAttachment['vertexAnchors'] = [];
        for (let lv = 0; lv < vCount; lv += 1) {
          const pxAbs = panel.x + pm.panelCoordsMm[lv * 2];
          const pyAbs = panel.y + pm.panelCoordsMm[lv * 2 + 1];
          const dx = pxAbs - pCx;
          const dy = pyAbs - pCy;
          const hxLocal = att.xMm + dx * cosR - dy * sinR;
          const hyLocal = att.yMm + dx * sinR + dy * cosR;
          const { tri, bary } = findClosestHostBarycentric2D(hostMesh, hxLocal, hyLocal);
          vertexAnchors.push({
            tri,
            bary: [
              Number(bary[0].toFixed(5)),
              Number(bary[1].toFixed(5)),
              Number(bary[2].toFixed(5)),
            ],
          });
        }
        solverAttachment = {
          hostPanel: att.hostPanel,
          side: att.side,
          mode: att.mode,
          clearanceM: Number((att.clearanceMm * 0.001).toFixed(5)),
          vertexAnchors,
        };
      }
    }

    panelSpecs.push({
      panelName: pm.panelName,
      partName: pm.partName,
      materialName: pm.materialName,
      mesherId: pm.mesherId ?? sim?.mesherId ?? 'scanline-fallback',
      vertexOffset,
      vertexCount: vCount,
      triangleOffset,
      triangleCount: tCount,
      ...(panel?.bodyPlacement?.layerOrder
        ? { layerOrder: panel.bodyPlacement.layerOrder }
        : {}),
      ...(solverAttachment ? { surfaceAttachment: solverAttachment } : {}),
      mechanics: {
        thicknessM: mat?.mechanics.thicknessM ?? 0.001,
        arealDensityKgM2: Number((baseDensity + (reinf?.arealDensityKgM2 ?? 0)).toFixed(4)),
        workingStrainX: mat?.mechanics.workingStrainX ?? 0.02,
        workingStrainY: mat?.mechanics.workingStrainY ?? 0.02,
        frictionCoefficient: mat?.mechanics.frictionCoefficient ?? 0.45,
        damping: mat?.mechanics.damping ?? 0.97,
        grainAngleRad: mat?.fabrication.grainAngleRad ?? 0,
        complianceScale: mat?.mechanics.complianceScale ?? { stretch: 1, shear: 1, bend: 1 },
        ...(reinf
          ? {
              reinforcement: {
                kind: reinf.kind,
                thicknessM: Number((reinf.thicknessMm * 0.001).toFixed(5)),
                arealDensityKgM2: reinf.arealDensityKgM2,
                bendMultiplier: reinf.bendMultiplier,
                addedBendModulusNm: reinf.addedBendModulusNm,
              },
            }
          : {}),
      },
      dartSlits,
      hinges,
    });
  }

  // Build Union-Find for exact topological welding of dart legs & conforming boundary seams
  // (keeps per-triangle 2D rest metrics separate while unifying 3D simulation DOFs -> 0.00 mm gap!)
  const totalVertices = initialPositionsM.length / 3;
  const parent = new Int32Array(totalVertices);
  for (let i = 0; i < totalVertices; i += 1) parent[i] = i;
  const ufFind = (x: number): number => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    let c = x;
    while (c !== r) {
      const next = parent[c];
      parent[c] = r;
      c = next;
    }
    return r;
  };
  const ufUnion = (a: number, b: number): void => {
    const ra = ufFind(a);
    const rb = ufFind(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const allowTopologicalWeld = arrangementMode !== 'flat-sheet';
  const panelSpecByName = new Map(panelSpecs.map((p) => [p.panelName, p]));

  if (allowTopologicalWeld) {
    // 1. Topologically weld every cut-open dart V-slit's 1:1 matched leg vertices
    for (const pSpec of panelSpecs) {
      for (const slit of pSpec.dartSlits) {
        const cnt = Math.min(slit.leftLegVertices.length, slit.rightLegVertices.length);
        for (let k = 0; k < cnt; k += 1) {
          ufUnion(
            pSpec.vertexOffset + slit.leftLegVertices[k],
            pSpec.vertexOffset + slit.rightLegVertices[k],
          );
        }
      }
    }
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

    // 2. Topologically weld 1:1 conforming `panel_edge` boundary seams (e.g., skirt side seams, bodice seams)
    let welded = false;
    if (
      allowTopologicalWeld &&
      pathA.kind === 'panel_edge' &&
      pathB.kind === 'panel_edge' &&
      seam.construction !== 'lap'
    ) {
      const specA = panelSpecByName.get(panelA.name);
      const specB = panelSpecByName.get(panelB.name);
      if (specA && specB) {
        const vertsA = findPathBoundaryVertices(panelA, pmA, pathA);
        const vertsB = findPathBoundaryVertices(panelB, pmB, pathB);
        if (vertsA.length >= 2 && vertsA.length === vertsB.length) {
          let fwdSum = 0;
          let revSum = 0;
          const m = vertsA.length;
          for (let k = 0; k < m; k += 1) {
            const a3 = vertsA[k] * 3;
            const bF = vertsB[k] * 3;
            const bR = vertsB[m - 1 - k] * 3;
            fwdSum += Math.hypot(
              pmA.positions[a3] - pmB.positions[bF],
              pmA.positions[a3 + 1] - pmB.positions[bF + 1],
              pmA.positions[a3 + 2] - pmB.positions[bF + 2],
            );
            revSum += Math.hypot(
              pmA.positions[a3] - pmB.positions[bR],
              pmA.positions[a3 + 1] - pmB.positions[bR + 1],
              pmA.positions[a3 + 2] - pmB.positions[bR + 2],
            );
          }
          const rev = revSum + 1e-4 < fwdSum;
          const avgPairDistM = Math.min(fwdSum, revSum) / m;
          // Only weld seams that are genuinely adjacent in Stage A 3D wrap/fold (< 8 cm avg gap)
          if (avgPairDistM < 0.08) {
            for (let k = 0; k < m; k += 1) {
              const gA = specA.vertexOffset + vertsA[k];
              const gB = specB.vertexOffset + vertsB[rev ? m - 1 - k : k];
              ufUnion(gA, gB);
            }
            welded = true;
          }
        }
      }
    }

    // Compute normal-offset target for surface-mounted `attach_to` lap seams so patch rims
    // NEVER pull co-planarly (`0.0mm`) into their host surface and Z-fight or clip!
    let normalOffsetM: number | undefined;
    let normalSignB: 1 | -1 | undefined;
    if (seam.construction === 'lap') {
      if (panelA.surfaceAttachment?.hostPanel === panelB.name) {
        normalOffsetM = Number(Math.max(0.0012, panelA.surfaceAttachment.clearanceMm * 0.001).toFixed(5));
        normalSignB = panelA.surfaceAttachment.side === 'inner' ? -1 : 1;
      } else if (panelB.surfaceAttachment?.hostPanel === panelA.name) {
        normalOffsetM = Number(Math.max(0.0012, panelB.surfaceAttachment.clearanceMm * 0.001).toFixed(5));
        normalSignB = panelB.surfaceAttachment.side === 'inner' ? 1 : -1;
      }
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
      welded,
      ...(normalOffsetM !== undefined ? { normalOffsetM, normalSignB } : {}),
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

  // Compact Union-Find roots into contiguous welded 3D DOF indices [0..weldedVertexCount-1]
  const rootToDof = new Map<number, number>();
  const weldedDofOfVertex = new Array<number>(totalVertices);
  let weldedVertexCount = 0;
  for (let i = 0; i < totalVertices; i += 1) {
    const r = ufFind(i);
    let dof = rootToDof.get(r);
    if (dof === undefined) {
      dof = weldedVertexCount++;
      rootToDof.set(r, dof);
    }
    weldedDofOfVertex[i] = dof;
  }

  // Emit solver-agnostic pinned vertex groups for hanging strap hooks (`strapPosture === 'hang'`)
  const pinnedVertices: SolverPinnedGroup[] = [];
  if (arrangementMode === 'seam-graph-fold' && strapPosture === 'hang') {
    const straps = detectBagStraps(ir);
    for (const strap of straps) {
      const panel = ir.panels[strap.panelName];
      const pm = meshByPanel.get(strap.panelName);
      if (!panel || !pm) continue;
      const alongX = panel.width >= panel.height;
      const targetStation = strap.anchorLocalMm
        ? alongX
          ? strap.anchorLocalMm.x
          : strap.anchorLocalMm.y
        : (alongX ? panel.width : panel.height) * 0.5;
      const vCount = Math.floor(pm.panelCoordsMm.length / 2);
      const bandMm = 28;
      const scored: Array<{ idx: number; dist: number }> = [];
      const inBand: number[] = [];
      for (let v = 0; v < vCount; v += 1) {
        const sCoord = alongX ? pm.panelCoordsMm[v * 2] : pm.panelCoordsMm[v * 2 + 1];
        const dist = Math.abs(sCoord - targetStation);
        scored.push({ idx: v, dist });
        if (dist <= bandMm) inBand.push(v);
      }
      let chosen = inBand;
      if (chosen.length < 3) {
        scored.sort((a, b) => a.dist - b.dist);
        chosen = scored.slice(0, Math.min(4, scored.length)).map((s) => s.idx);
      }
      if (chosen.length > 0) {
        pinnedVertices.push({
          fixtureName: strap.fixtureName ?? `${strap.panelName}_hang_hook`,
          panelName: strap.panelName,
          localVertexIndices: chosen,
          reason: 'Strap apex hung on studio display hook',
        });
      }
    }
  }

  // Compile first-class bag closures (`magnetic_snap` / `turn_lock`) into barycentric solver bindings
  const closures: SolverClosurePair[] = [];
  if (ir.closures) {
    for (const cl of Object.values(ir.closures)) {
      const pmA = meshByPanel.get(cl.panelA);
      const pmB = meshByPanel.get(cl.panelB);
      const pA = ir.panels[cl.panelA];
      const pB = ir.panels[cl.panelB];
      if (!pmA || !pmB || !pA || !pB) continue;
      const axisAng = cl.adjustAxisAngleRad ?? cl.angleRad;
      const initOff = cl.activeOffsetMm ?? 0;
      const effLocalXA = cl.localXA + Math.cos(axisAng) * initOff;
      const effLocalYA = cl.localYA + Math.sin(axisAng) * initOff;
      const locA = locatePointInPanelMesh2D(pmA, effLocalXA, effLocalYA);
      const locB = locatePointInPanelMesh2D(pmB, cl.localXB, cl.localYB);
      if (!locA || !locB) continue;
      const matA = ir.materials[pA.material];
      const matB = ir.materials[pB.material];
      const halfSumM = ((matA?.mechanics.thicknessM ?? 0.0013) + (matB?.mechanics.thicknessM ?? 0.0013)) * 0.5;
      // Add extra layer clearance if panelA is an outer flap backed by an interior facing (`flap_facing`)
      const hasInnerFacing = Object.values(ir.seams).some((s) => {
        const sA = ir.paths[s.pathA]?.panel;
        const sB = ir.paths[s.pathB]?.panel;
        const other = sA === cl.panelA ? sB : sB === cl.panelA ? sA : null;
        return Boolean(other && ir.panels[other] && /interior|facing|lining/i.test(ir.panels[other].layer));
      });
      const facingExtraM = hasInnerFacing && !/interior|facing|lining/i.test(pA.layer) ? 0.0032 : 0;
      const restGapM = Number((halfSumM + cl.stackThicknessMm * 0.001 + facingExtraM).toFixed(5));

      // For wide rectangular Tri-Glide strap sliders (`kind === 'tri_glide'`), compute twin
      // lateral crossbar anchors (±0.34 * barWidth) across the strap width so AVBD distributes
      // tension evenly with ZERO bow-tie pinching even under heavy cinching!
      let lateralSignB: 1 | -1 | undefined;
      let extraBarAnchors: SolverClosurePair['extraBarAnchors'];
      const barWidthMm = cl.kind === 'tri_glide' ? (cl.hardwareWidthMm ?? cl.diameterMm ?? 46) : undefined;
      if (cl.kind === 'tri_glide' && barWidthMm && barWidthMm >= 16) {
        const tx = -Math.sin(axisAng);
        const ty = Math.cos(axisAng);
        const latDist = Math.max(6, barWidthMm * 0.34);
        const eval3d = (pm: PanelMesh3D, loc: { tri: number; bary: [number, number, number] }): [number, number, number] => {
          const i0 = pm.indices[loc.tri * 3] * 3;
          const i1 = pm.indices[loc.tri * 3 + 1] * 3;
          const i2 = pm.indices[loc.tri * 3 + 2] * 3;
          return [
            loc.bary[0] * pm.positions[i0] + loc.bary[1] * pm.positions[i1] + loc.bary[2] * pm.positions[i2],
            loc.bary[0] * pm.positions[i0 + 1] + loc.bary[1] * pm.positions[i1 + 1] + loc.bary[2] * pm.positions[i2 + 1],
            loc.bary[0] * pm.positions[i0 + 2] + loc.bary[1] * pm.positions[i1 + 2] + loc.bary[2] * pm.positions[i2 + 2],
          ];
        };
        const locAPlus = locatePointInPanelMesh2D(pmA, effLocalXA + tx * latDist, effLocalYA + ty * latDist);
        const locAMinus = locatePointInPanelMesh2D(pmA, effLocalXA - tx * latDist, effLocalYA - ty * latDist);
        const locBPlus = locatePointInPanelMesh2D(pmB, cl.localXB + tx * latDist, cl.localYB + ty * latDist);
        const locBMinus = locatePointInPanelMesh2D(pmB, cl.localXB - tx * latDist, cl.localYB - ty * latDist);
        if (locAPlus && locAMinus && locBPlus && locBMinus) {
          const pAp = eval3d(pmA, locAPlus);
          const pBp = eval3d(pmB, locBPlus);
          const pBm = eval3d(pmB, locBMinus);
          const dPlus = Math.hypot(pAp[0] - pBp[0], pAp[1] - pBp[1], pAp[2] - pBp[2]);
          const dMinus = Math.hypot(pAp[0] - pBm[0], pAp[1] - pBm[1], pAp[2] - pBm[2]);
          lateralSignB = dPlus <= dMinus ? 1 : -1;
          const matchBForPlus = lateralSignB === 1 ? locBPlus : locBMinus;
          const matchBForMinus = lateralSignB === 1 ? locBMinus : locBPlus;
          extraBarAnchors = [
            {
              triA: locAPlus.tri,
              baryA: [
                Number(locAPlus.bary[0].toFixed(4)),
                Number(locAPlus.bary[1].toFixed(4)),
                Number(locAPlus.bary[2].toFixed(4)),
              ],
              triB: matchBForPlus.tri,
              baryB: [
                Number(matchBForPlus.bary[0].toFixed(4)),
                Number(matchBForPlus.bary[1].toFixed(4)),
                Number(matchBForPlus.bary[2].toFixed(4)),
              ],
              lateralOffsetMm: Number(latDist.toFixed(2)),
            },
            {
              triA: locAMinus.tri,
              baryA: [
                Number(locAMinus.bary[0].toFixed(4)),
                Number(locAMinus.bary[1].toFixed(4)),
                Number(locAMinus.bary[2].toFixed(4)),
              ],
              triB: matchBForMinus.tri,
              baryB: [
                Number(matchBForMinus.bary[0].toFixed(4)),
                Number(matchBForMinus.bary[1].toFixed(4)),
                Number(matchBForMinus.bary[2].toFixed(4)),
              ],
              lateralOffsetMm: Number((-latDist).toFixed(2)),
            },
          ];
        }
      }

      closures.push({
        closureName: cl.name,
        kind: cl.kind,
        panelA: cl.panelA,
        triA: locA.tri,
        baryA: [
          Number(locA.bary[0].toFixed(4)),
          Number(locA.bary[1].toFixed(4)),
          Number(locA.bary[2].toFixed(4)),
        ],
        panelB: cl.panelB,
        triB: locB.tri,
        baryB: [
          Number(locB.bary[0].toFixed(4)),
          Number(locB.bary[1].toFixed(4)),
          Number(locB.bary[2].toFixed(4)),
        ],
        restGapM,
        holdingForceN: cl.holdingForceN,
        captureRadiusM: Number((cl.captureRadiusMm * 0.001).toFixed(4)),
        initiallyClosed: cl.initiallyClosed,
        localXA: cl.localXA,
        localYA: cl.localYA,
        localXB: cl.localXB,
        localYB: cl.localYB,
        ...(cl.adjustRangeMm && cl.adjustRangeMm > 0
          ? {
              adjustRangeMm: cl.adjustRangeMm,
              slots: cl.slots ?? (cl.kind === 'tri_glide' ? 0 : 3),
              adjustAxisAngleRad: axisAng,
              activeOffsetMm: initOff,
            }
          : {}),
        ...(barWidthMm !== undefined ? { barWidthMm } : {}),
        ...(cl.baseWorkingLengthMm !== undefined ? { baseWorkingLengthMm: cl.baseWorkingLengthMm } : {}),
        ...(cl.cutLengthMm !== undefined ? { cutLengthMm: cl.cutLengthMm } : {}),
        ...(lateralSignB !== undefined ? { lateralSignB } : {}),
        ...(extraBarAnchors ? { extraBarAnchors } : {}),
      });
    }
  }

  const solverIr: SolverIR = {
    schemaVersion: 'lunarstitch.solver-ir/1',
    projectName: ir.project.name,
    arrangementMode,
    ...(strapPosture ? { strapPosture } : {}),
    totalVertices,
    weldedVertexCount,
    weldedDofOfVertex,
    totalTriangles: triangles.length / 3,
    totalHinges,
    totalDartSlits,
    totalSeamZippers: seamZippers.length,
    initialPositionsM,
    restCoordsMm,
    triangles,
    panels: panelSpecs,
    seamZippers,
    ...(closures.length > 0 ? { closures } : {}),
    ...(pinnedVertices.length > 0 ? { pinnedVertices } : {}),
    colliders: {
      groundPlaneY: 0,
      mannequins: mannequinNames,
      supportForms: supportForms.map((f) => ({
        name: f.name,
        kind: f.kind,
        ...(f.dynamics ? { dynamics: f.dynamics } : {}),
        ...(f.massKg !== undefined ? { massKg: f.massKg } : {}),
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
