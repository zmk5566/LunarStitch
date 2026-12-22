import type { LunarIr, PanelMesh3D } from '@lunarstitch/core';
import type { CompiledMannequin } from './parametric.ts';

export interface PanelStrainField {
  panelName: string;
  triangleCount: number;
  area2dMm2: number;
  area3dMm2: number;
  areaRatio3dTo2d: number;
  maxPrincipalStretch: number;
  p95PrincipalStretch: number;
  meanPrincipalStretch: number;
  minPrincipalStretch: number;
  fractionOver15Pct: number;
  fractionOver50Pct: number;
  /** Area-weighted per-vertex max principal stretch (sigma_1) for 3D heatmap rendering. */
  vertexMaxStretch: number[];
  /** Area-weighted per-vertex min principal stretch (sigma_2) for compression inspection. */
  vertexMinStretch: number[];
}

export interface SceneStrainAudit {
  schemaVersion: 'lunarstitch.strain-audit/1';
  mode: 'pre-wrap-non-physical';
  note: string;
  globalMaxStretch: number;
  globalMinStretch: number;
  globalMeanStretch: number;
  globalFractionOver15Pct: number;
  panels: Array<Omit<PanelStrainField, 'vertexMaxStretch' | 'vertexMinStretch'>>;
}

export interface SceneFitAudit {
  schemaVersion: 'lunarstitch.fit-audit/1';
  mannequinName: string;
  preset: string;
  measurements: Array<{
    zone: 'bust' | 'waist' | 'hip' | 'chest' | 'back_length' | 'neck';
    mannequinMm: number;
    garmentRawMm: number;
    dartIntakeMm: number;
    garmentNetMm: number;
    easeMm: number;
    status: 'positive-ease' | 'snug' | 'negative-ease-tight';
  }>;
  note: string;
}

/**
 * Computes exact continuum-mechanics triangle principal stretches (singular values
 * sigma_1 >= sigma_2 of the 2D->3D deformation gradient F = Ds * Dm^-1) for each
 * panel mesh relative to its authoritative 2D `panelCoordsMm` rest state.
 */
export function computePanelStrainFields(panelMeshes: PanelMesh3D[]): {
  fields: Record<string, PanelStrainField>;
  audit: SceneStrainAudit;
} {
  const fields: Record<string, PanelStrainField> = {};
  const panelSummaries: SceneStrainAudit['panels'] = [];
  let globalMax = 0;
  let globalMin = Number.POSITIVE_INFINITY;
  let weightedSum = 0;
  let totalArea2d = 0;
  let totalOver15Area = 0;

  for (const pm of panelMeshes) {
    const vCount = pm.positions.length / 3;
    const tCount = pm.indices.length / 3;
    const vMaxAccum = new Float64Array(vCount);
    const vMinAccum = new Float64Array(vCount);
    const vWeight = new Float64Array(vCount);

    const triMaxList: number[] = [];
    let area2d = 0;
    let area3d = 0;
    let maxSigma = 0;
    let minSigma = Number.POSITIVE_INFINITY;
    let meanSigmaAccum = 0;
    let over15Area = 0;
    let over50Area = 0;

    for (let t = 0; t < tCount; t += 1) {
      const i0 = pm.indices[t * 3];
      const i1 = pm.indices[t * 3 + 1];
      const i2 = pm.indices[t * 3 + 2];

      // Rest 2D coordinates in meters
      const u0x = pm.panelCoordsMm[i0 * 2] * 0.001;
      const u0y = pm.panelCoordsMm[i0 * 2 + 1] * 0.001;
      const du1x = pm.panelCoordsMm[i1 * 2] * 0.001 - u0x;
      const du1y = pm.panelCoordsMm[i1 * 2 + 1] * 0.001 - u0y;
      const du2x = pm.panelCoordsMm[i2 * 2] * 0.001 - u0x;
      const du2y = pm.panelCoordsMm[i2 * 2 + 1] * 0.001 - u0y;

      const det = du1x * du2y - du2x * du1y;
      const triArea2d = Math.abs(det) * 0.5;
      if (triArea2d < 1e-10) continue;

      // Deformed 3D edge vectors in meters
      const x0x = pm.positions[i0 * 3];
      const x0y = pm.positions[i0 * 3 + 1];
      const x0z = pm.positions[i0 * 3 + 2];
      const dx1x = pm.positions[i1 * 3] - x0x;
      const dx1y = pm.positions[i1 * 3 + 1] - x0y;
      const dx1z = pm.positions[i1 * 3 + 2] - x0z;
      const dx2x = pm.positions[i2 * 3] - x0x;
      const dx2y = pm.positions[i2 * 3 + 1] - x0y;
      const dx2z = pm.positions[i2 * 3 + 2] - x0z;

      // Cross product magnitude for 3D triangle area
      const cx = dx1y * dx2z - dx1z * dx2y;
      const cy = dx1z * dx2x - dx1x * dx2z;
      const cz = dx1x * dx2y - dx1y * dx2x;
      const triArea3d = Math.hypot(cx, cy, cz) * 0.5;

      // Inverse of 2x2 rest edge matrix Dm = [[du1x, du2x], [du1y, du2y]]
      const invDet = 1 / det;
      const m00 = du2y * invDet;
      const m01 = -du2x * invDet;
      const m10 = -du1y * invDet;
      const m11 = du1x * invDet;

      // Deformation gradient F = [f1, f2] in R^(3x2)
      const f1x = dx1x * m00 + dx2x * m10;
      const f1y = dx1y * m00 + dx2y * m10;
      const f1z = dx1z * m00 + dx2z * m10;
      const f2x = dx1x * m01 + dx2x * m11;
      const f2y = dx1y * m01 + dx2y * m11;
      const f2z = dx1z * m01 + dx2z * m11;

      // Right Cauchy-Green tensor C = F^T * F = [[a, b], [b, d]]
      const a = f1x * f1x + f1y * f1y + f1z * f1z;
      const b = f1x * f2x + f1y * f2y + f1z * f2z;
      const d = f2x * f2x + f2y * f2y + f2z * f2z;

      const trace = a + d;
      const disc = Math.sqrt(Math.max(0, (a - d) * (a - d) + 4 * b * b));
      const lam1 = Math.max(0, 0.5 * (trace + disc));
      const lam2 = Math.max(0, 0.5 * (trace - disc));
      const sigma1 = Math.sqrt(lam1);
      const sigma2 = Math.sqrt(lam2);

      area2d += triArea2d;
      area3d += triArea3d;
      meanSigmaAccum += sigma1 * triArea2d;
      if (sigma1 > maxSigma) maxSigma = sigma1;
      if (sigma2 < minSigma) minSigma = sigma2;
      if (sigma1 > 1.15 || sigma2 < 0.85) over15Area += triArea2d;
      if (sigma1 > 1.5 || sigma2 < 0.65) over50Area += triArea2d;
      triMaxList.push(sigma1);

      for (const vi of [i0, i1, i2]) {
        vMaxAccum[vi] += sigma1 * triArea2d;
        vMinAccum[vi] += sigma2 * triArea2d;
        vWeight[vi] += triArea2d;
      }
    }

    triMaxList.sort((u, v) => u - v);
    const p95 =
      triMaxList.length > 0
        ? triMaxList[Math.min(triMaxList.length - 1, Math.floor(triMaxList.length * 0.95))]
        : 1;

    const vertexMaxStretch: number[] = new Array(vCount);
    const vertexMinStretch: number[] = new Array(vCount);
    for (let i = 0; i < vCount; i += 1) {
      const w = vWeight[i];
      vertexMaxStretch[i] = w > 0 ? vMaxAccum[i] / w : 1;
      vertexMinStretch[i] = w > 0 ? vMinAccum[i] / w : 1;
    }

    const safeArea2d = Math.max(1e-9, area2d);
    const summary = {
      panelName: pm.panelName,
      triangleCount: triMaxList.length,
      area2dMm2: Number((area2d * 1e6).toFixed(1)),
      area3dMm2: Number((area3d * 1e6).toFixed(1)),
      areaRatio3dTo2d: Number((area3d / safeArea2d).toFixed(3)),
      maxPrincipalStretch: Number(maxSigma.toFixed(3)),
      p95PrincipalStretch: Number(p95.toFixed(3)),
      meanPrincipalStretch: Number((meanSigmaAccum / safeArea2d).toFixed(3)),
      minPrincipalStretch: Number((Number.isFinite(minSigma) ? minSigma : 1).toFixed(3)),
      fractionOver15Pct: Number((over15Area / safeArea2d).toFixed(3)),
      fractionOver50Pct: Number((over50Area / safeArea2d).toFixed(3)),
    };

    fields[pm.panelName] = {
      ...summary,
      vertexMaxStretch,
      vertexMinStretch,
    };
    panelSummaries.push(summary);

    if (maxSigma > globalMax) globalMax = maxSigma;
    if (minSigma < globalMin) globalMin = minSigma;
    weightedSum += meanSigmaAccum;
    totalArea2d += area2d;
    totalOver15Area += over15Area;
  }

  const safeTotal = Math.max(1e-9, totalArea2d);
  return {
    fields,
    audit: {
      schemaVersion: 'lunarstitch.strain-audit/1',
      mode: 'pre-wrap-non-physical',
      note: 'Principal stretches (sigma_1, sigma_2) of 2D panel-mm rest triangles mapped into 3D. Deviations from 1.00 reveal kinematic pre-wrap distortion that Phase 2 physics + dart closure will relax.',
      globalMaxStretch: Number(globalMax.toFixed(3)),
      globalMinStretch: Number((Number.isFinite(globalMin) ? globalMin : 1).toFixed(3)),
      globalMeanStretch: Number((weightedSum / safeTotal).toFixed(3)),
      globalFractionOver15Pct: Number((totalOver15Area / safeTotal).toFixed(3)),
      panels: panelSummaries,
    },
  };
}

/**
 * Compares authored 2D garment panel widths (minus compiled dart intake) against
 * mannequin circumferences so fit / wearing ease is reported honestly independent
 * of kinematic 3D pre-wrapping.
 */
export function auditMannequinFit(
  ir: LunarIr,
  mannequin: CompiledMannequin,
): SceneFitAudit {
  const panels = Object.values(ir.panels);
  const darts = Object.values(
    (ir.extensions.apparel?.darts as Record<string, { panel: string; widthMm: number }> | undefined) ??
      {},
  );

  const bodicePanels = panels.filter(
    (p) =>
      p.shape === 'bodice_front' ||
      p.shape === 'bodice_front_left' ||
      p.shape === 'bodice_front_right' ||
      p.shape === 'bodice_back',
  );
  const skirtPanels = panels.filter((p) => p.shape === 'skirt_panel');
  const trouserPanels = panels.filter(
    (p) => p.shape === 'trouser_front' || p.shape === 'trouser_back',
  );
  const dogCoatPanels = panels.filter((p) => p.shape === 'dog_coat_back');
  const measurements: SceneFitAudit['measurements'] = [];

  const classify = (easeMm: number): 'positive-ease' | 'snug' | 'negative-ease-tight' => {
    if (easeMm < 0) return 'negative-ease-tight';
    if (easeMm < 15) return 'snug';
    return 'positive-ease';
  };

  if (mannequin.species === 'canine' && dogCoatPanels.length > 0) {
    const coat = dogCoatPanels[0];
    const belly = panels.find((p) => p.bodyPlacement?.zone === 'dog_belly_strap');
    const collar = panels.find((p) => p.shape === 'dog_collar');
    const chestGarment = coat.width + (belly ? belly.width * 0.72 : 0);
    const chestBody = mannequin.measurementsMm.bust;
    const chestEase = chestGarment - chestBody;
    measurements.push({
      zone: 'chest',
      mannequinMm: Number(chestBody.toFixed(1)),
      garmentRawMm: Number(chestGarment.toFixed(1)),
      dartIntakeMm: 0,
      garmentNetMm: Number(chestGarment.toFixed(1)),
      easeMm: Number(chestEase.toFixed(1)),
      status: classify(chestEase),
    });

    const coatMeta = (coat.metadata ?? {}) as Record<string, number | undefined>;
    const backGarment = coatMeta.bodyHeight ?? coat.height;
    const backBody = mannequin.measurementsMm.torsoLength;
    const backEase = backGarment - backBody;
    measurements.push({
      zone: 'back_length',
      mannequinMm: Number(backBody.toFixed(1)),
      garmentRawMm: Number(backGarment.toFixed(1)),
      dartIntakeMm: 0,
      garmentNetMm: Number(backGarment.toFixed(1)),
      easeMm: Number(backEase.toFixed(1)),
      status: backEase < -25 ? 'negative-ease-tight' : backEase < 0 ? 'snug' : 'positive-ease',
    });

    const neckBaseSpan = collar ? collar.width : (coatMeta.neckWidth ?? 186);
    const neckGarment =
      (coatMeta.frontWrapLen ?? 0) > 10
        ? neckBaseSpan + (coatMeta.frontWrapLen ?? 0) * 1.45
        : neckBaseSpan * 1.45;
    const neckBody = mannequin.measurementsMm.neck;
    const neckEase = neckGarment - neckBody;
    measurements.push({
      zone: 'neck',
      mannequinMm: Number(neckBody.toFixed(1)),
      garmentRawMm: Number(neckGarment.toFixed(1)),
      dartIntakeMm: 0,
      garmentNetMm: Number(neckGarment.toFixed(1)),
      easeMm: Number(neckEase.toFixed(1)),
      status: classify(neckEase),
    });
  }

  if (bodicePanels.length > 0) {
    // Subtract overlapping placket extension (`placketOverlapMm`) so buttoned circumference is measured accurately
    const bustRaw = bodicePanels.reduce(
      (s, p) => s + p.width - Number((p.metadata?.placketOverlapMm as number | undefined) ?? 0),
      0,
    );
    const waistRaw = bodicePanels.reduce(
      (s, p) =>
        s +
        Number((p.metadata?.waistWidth as number | undefined) ?? p.width) -
        Number((p.metadata?.placketOverlapMm as number | undefined) ?? 0),
      0,
    );
    const bodiceNames = new Set(bodicePanels.map((p) => p.name));
    const waistDartIntake = darts
      .filter((d) => bodiceNames.has(d.panel))
      .reduce((s, d) => s + d.widthMm, 0);
    const bustEase = bustRaw - mannequin.measurementsMm.bust;
    const waistNet = waistRaw - waistDartIntake;
    const waistEase = waistNet - mannequin.measurementsMm.waist;

    measurements.push(
      {
        zone: 'bust',
        mannequinMm: mannequin.measurementsMm.bust,
        garmentRawMm: Number(bustRaw.toFixed(1)),
        dartIntakeMm: 0,
        garmentNetMm: Number(bustRaw.toFixed(1)),
        easeMm: Number(bustEase.toFixed(1)),
        status: classify(bustEase),
      },
      {
        zone: 'waist',
        mannequinMm: mannequin.measurementsMm.waist,
        garmentRawMm: Number(waistRaw.toFixed(1)),
        dartIntakeMm: Number(waistDartIntake.toFixed(1)),
        garmentNetMm: Number(waistNet.toFixed(1)),
        easeMm: Number(waistEase.toFixed(1)),
        status: classify(waistEase),
      },
    );
  }

  if (skirtPanels.length > 0) {
    const waistRaw = skirtPanels.reduce(
      (s, p) => s + Number((p.metadata?.waistWidth as number | undefined) ?? p.width),
      0,
    );
    const hipRaw = skirtPanels.reduce(
      (s, p) => s + Number((p.metadata?.hipWidth as number | undefined) ?? p.width),
      0,
    );
    const skirtNames = new Set(skirtPanels.map((p) => p.name));
    const waistDartIntake = darts
      .filter((d) => skirtNames.has(d.panel))
      .reduce((s, d) => s + d.widthMm, 0);
    const waistNet = waistRaw - waistDartIntake;
    const waistEase = waistNet - mannequin.measurementsMm.waist;
    const hipEase = hipRaw - mannequin.measurementsMm.hip;

    measurements.push(
      {
        zone: 'waist',
        mannequinMm: mannequin.measurementsMm.waist,
        garmentRawMm: Number(waistRaw.toFixed(1)),
        dartIntakeMm: Number(waistDartIntake.toFixed(1)),
        garmentNetMm: Number(waistNet.toFixed(1)),
        easeMm: Number(waistEase.toFixed(1)),
        status: classify(waistEase),
      },
      {
        zone: 'hip',
        mannequinMm: mannequin.measurementsMm.hip,
        garmentRawMm: Number(hipRaw.toFixed(1)),
        dartIntakeMm: 0,
        garmentNetMm: Number(hipRaw.toFixed(1)),
        easeMm: Number(hipEase.toFixed(1)),
        status: classify(hipEase),
      },
    );
  }

  if (trouserPanels.length > 0 && skirtPanels.length === 0) {
    const waistRaw = trouserPanels.reduce(
      (s, p) => s + Number((p.metadata?.waistWidth as number | undefined) ?? p.width * 0.65),
      0,
    );
    const hipRaw = trouserPanels.reduce(
      (s, p) => s + Number((p.metadata?.hipWidth as number | undefined) ?? p.width * 0.85),
      0,
    );
    const trouserNames = new Set(trouserPanels.map((p) => p.name));
    const waistDartIntake = darts
      .filter((d) => trouserNames.has(d.panel))
      .reduce((s, d) => s + d.widthMm, 0);
    const waistNet = waistRaw - waistDartIntake;
    const waistEase = waistNet - mannequin.measurementsMm.waist;
    const hipEase = hipRaw - mannequin.measurementsMm.hip;

    measurements.push(
      {
        zone: 'waist',
        mannequinMm: mannequin.measurementsMm.waist,
        garmentRawMm: Number(waistRaw.toFixed(1)),
        dartIntakeMm: Number(waistDartIntake.toFixed(1)),
        garmentNetMm: Number(waistNet.toFixed(1)),
        easeMm: Number(waistEase.toFixed(1)),
        status: classify(waistEase),
      },
      {
        zone: 'hip',
        mannequinMm: mannequin.measurementsMm.hip,
        garmentRawMm: Number(hipRaw.toFixed(1)),
        dartIntakeMm: 0,
        garmentNetMm: Number(hipRaw.toFixed(1)),
        easeMm: Number(hipEase.toFixed(1)),
        status: classify(hipEase),
      },
    );
  }

  return {
    schemaVersion: 'lunarstitch.fit-audit/1',
    mannequinName: mannequin.name,
    preset: mannequin.preset,
    measurements,
    note: 'Authoritative 2D pattern girth minus dart intake compared against mannequin body circumferences (independent of 3D pre-wrap).',
  };
}
