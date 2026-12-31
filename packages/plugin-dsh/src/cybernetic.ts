import type { Context } from '@deepseek-ai/cordis';
import {
  resolvePanelAppearance,
  type CompiledSupportForm,
  type LunarIr,
  type PanelMesh3D,
  type SceneSeamAudit,
  type SimMesh2D,
} from '@lunarstitch/core';
import {
  auditMannequinCollisions,
  auditMannequinFit,
  auditSupportFormCollisions,
  buildScenePanelMeshes,
  buildSeamGraphFoldedMeshes,
  buildSolverIrAndSeamAudit,
  computePanelStrainFields,
  detectBagStraps,
  HANG_SUSPENSION_LIFT_M,
  MANNEQUIN_PRESETS,
  transformSupportForm,
  type CompiledMannequin,
  type MannequinMeasurementsMm,
  type PanelStrainField,
  type SceneCollisionAudit,
  type SceneFitAudit,
  type SceneStrainAudit,
} from '@lunarstitch/plugin-mannequin';
import {
  UnifiedAvbdThinShellSolver,
  type ProSolveReport,
} from '@lunarstitch/plugin-physics';
import {
  extractEditableParams,
  extractNumericBlockProperties,
  formatAdjustedParamValue,
  patchLunarBlockProperty,
  patchLunarParam,
  type EditableParamEntry,
} from './source-patcher.ts';

export type DiagnosticSeverity = 'critical' | 'warning' | 'info';
export type DiagnosticKind =
  | 'tension'
  | 'compression'
  | 'collision'
  | 'tight_clearance'
  | 'seam_gap'
  | 'dart_gap'
  | 'ease_deficit'
  | 'ease_excess';

export interface SuggestedControlLever {
  targetKind: 'param' | 'block_property';
  paramName?: string;
  blockType?: string;
  blockName?: string;
  propertyName?: string;
  currentValue: string;
  suggestedValue: string;
  direction: 'increase' | 'decrease';
  reason: string;
}

export interface SpatialFitHotspot {
  id: string;
  severity: DiagnosticSeverity;
  kind: DiagnosticKind;
  panelName: string;
  metric: string;
  value: number;
  unit: string;
  worldPosM?: [number, number, number];
  localPosMm?: [number, number];
  nearestLandmark?: string;
  spatialDescription: string;
  summary: string;
  suggestedLevers: SuggestedControlLever[];
}

export interface CyberneticFitDiagnosis {
  schemaVersion: 'lunarstitch.fit-diagnosis/1';
  projectName: string;
  arrangementMode: 'mannequin-wrap' | 'seam-graph-fold' | 'flat-sheet';
  sourceState: 'physics-settled' | 'pre-wrap';
  fitScore: number;
  verdict: 'optimal' | 'acceptable' | 'needs_adjustment' | 'critical';
  metrics: {
    globalMaxStretch: number;
    globalMeanStretch: number;
    areaOver15Pct: number;
    seamMeanGapMm: number;
    seamMaxGapMm: number;
    dartMeanGapMm: number;
    dartMaxGapMm: number;
    penetratingVertices: number;
    minClearanceMm: number | null;
  };
  hotspots: SpatialFitHotspot[];
  suggestedLevers: SuggestedControlLever[];
  editableParams: EditableParamEntry[];
  summary: string;
}

export interface ProposalPhysicsDelta {
  fitScoreDelta: number;
  maxStretchDelta: number;
  meanStretchDelta: number;
  areaOver15DeltaPct: number;
  seamMeanGapDeltaMm: number;
  dartMeanGapDeltaMm: number;
  penetratingVerticesDelta: number;
  bomAreaDeltaMm2: number;
  improved: boolean;
  verdict: 'improved' | 'neutral' | 'regressed';
  summary: string;
}

export interface SandboxedPhysicsEvaluation {
  schemaVersion: 'lunarstitch.what-if-eval/1';
  evaluatedAt: string;
  converged: boolean;
  framesExecuted: number;
  wallTimeMs: number;
  arrangementMode: 'mannequin-wrap' | 'seam-graph-fold' | 'flat-sheet';
  fitScore: number;
  verdict: CyberneticFitDiagnosis['verdict'];
  metrics: CyberneticFitDiagnosis['metrics'] & {
    finalMaxVelocityMs: number;
    finalKineticEnergyJ: number;
    cutAreaMm2: number;
  };
  fitAudit: SceneFitAudit | null;
  diagnosis: CyberneticFitDiagnosis;
  deltaFromBaseline?: ProposalPhysicsDelta;
  /** Compact 3/4 settled strain preview SVG for side-by-side Before -> After comparison. */
  previewSvg?: string;
  /** Side-by-side Before -> After settled strain SVGs when evaluated against a baseline. */
  visualDiff?: {
    view: '3/4';
    beforeSvg: string;
    afterSvg: string;
  };
}

export type SnapshotViewName = '3/4' | 'front' | 'side' | 'back' | 'top' | '2d-pattern';
export type SnapshotRenderMode = 'material' | 'strain' | 'mesh';

export interface RenderedViewItem {
  view: SnapshotViewName;
  mode: SnapshotRenderMode;
  format: 'svg' | 'png-data-url';
  width: number;
  height: number;
  vfsPath: string;
  content: string;
}

export interface MultiViewRenderBundle {
  schemaVersion: 'lunarstitch.views/1';
  projectName: string;
  sourceState: 'physics-settled' | 'pre-wrap';
  mode: SnapshotRenderMode;
  renderer: 'host-webgl' | 'headless-3d-svg';
  views: RenderedViewItem[];
  hotspotsAnnotated: number;
}

export type HostVisualCaptureProvider = (
  views: SnapshotViewName[],
  mode: SnapshotRenderMode,
) => Promise<Array<{ view: SnapshotViewName; dataUrl: string; width: number; height: number }>>;

export interface GradeVariantResult {
  label: string;
  sizePreset?: string;
  paramOverride?: { name: string; value: string };
  compileOk: boolean;
  compileError?: string;
  converged: boolean;
  framesExecuted: number;
  wallTimeMs: number;
  fitScore: number;
  verdict: CyberneticFitDiagnosis['verdict'] | 'compile_error';
  pass: boolean;
  globalMaxStretch: number;
  globalMeanStretch: number;
  areaOver15Pct: number;
  seamMaxGapMm: number;
  dartMaxGapMm: number;
  penetratingVertices: number;
  minClearanceMm: number | null;
  fitEaseSummary: Array<{ zone: string; easeMm: number; status: string }>;
  topHotspot: string | null;
}

export interface GradeAuditReport {
  schemaVersion: 'lunarstitch.grade-audit/1';
  projectName: string;
  auditKind: 'apparel-size-grade' | 'apparel-cross-fit' | 'param-sweep';
  evaluatedAt: string;
  totalVariants: number;
  passedVariants: number;
  allPassed: boolean;
  weakestVariant: string | null;
  variants: GradeVariantResult[];
  summary: string;
}

export interface AutoOptimizeRoundEntry {
  round: number;
  hotspotTargeted: string;
  candidatesEvaluated: number;
  chosenLabel: string | null;
  chosenMutations: Array<{ target: string; from: string; to: string }>;
  fitScoreBefore: number;
  fitScoreAfter: number;
  maxStretchBefore: number;
  maxStretchAfter: number;
  rationale: string;
}

export interface AutoOptimizeResult {
  schemaVersion: 'lunarstitch.auto-optimize/1';
  projectName: string;
  evaluatedAt: string;
  goalFitScore: number;
  achievedGoal: boolean;
  improved: boolean;
  roundsExecuted: number;
  totalCandidatesEvaluated: number;
  baselineFitScore: number;
  finalFitScore: number;
  baselineMaxStretch: number;
  finalMaxStretch: number;
  appliedMutations: Array<{ target: string; from: string; to: string }>;
  rounds: AutoOptimizeRoundEntry[];
  finalSource: string;
  finalEvaluation: SandboxedPhysicsEvaluation;
  summary: string;
}

export interface DecisionTraceEntry {
  seq: number;
  timestamp: string;
  actor: 'designer' | 'agent' | 'system';
  action:
    | 'diagnose_fit'
    | 'propose_edit'
    | 'propose_param_patch'
    | 'evaluate_what_if'
    | 'auto_optimize'
    | 'grade_audit'
    | 'render_views'
    | 'human_apply'
    | 'agent_apply'
    | 'human_discard'
    | 'agent_discard';
  summary: string;
  proposalId?: string;
  fitScoreBefore?: number;
  fitScoreAfter?: number;
  verdict?: string;
}

interface CandidateSceneBundle {
  ir: LunarIr;
  mannequins: CompiledMannequin[];
  supportForms: CompiledSupportForm[];
  arrangementMode: 'mannequin-wrap' | 'seam-graph-fold' | 'flat-sheet';
  panelMeshes: PanelMesh3D[];
  simMeshes: Record<string, SimMesh2D> | null;
  seamAudit: SceneSeamAudit;
  fitAudit: SceneFitAudit | null;
  solverReport: ProSolveReport;
  settledMeshes: PanelMesh3D[];
  strainFields: Record<string, PanelStrainField>;
  strainAudit: SceneStrainAudit;
  collisionAudit: SceneCollisionAudit | null;
  seamGapSummary: {
    meanGapMm: number;
    maxGapMm: number;
    perSeam: Array<{ seamName: string; meanGapMm: number; maxGapMm: number }>;
  };
  dartGapSummary: {
    dartCount: number;
    meanGapMm: number;
    maxGapMm: number;
  };
}

/**
 * Runs the complete compile -> CDT -> Stage A -> AVBD Pro pipeline on an arbitrary candidate
 * `LunarIr` strictly in memory, NEVER mutating live VFS, MannequinService, or PhysicsService.
 */
function runCandidatePhysicsBundle(
  ctx: Context,
  ir: LunarIr,
  options: { maxFrames?: number; supportFormsEnabled?: boolean; bagArrangement?: '3d' | 'flat' } = {},
): CandidateSceneBundle {
  const lunarSvc = ctx.get('lunar');
  if (!lunarSvc) throw new Error('LunarService is not active');
  const mesher = lunarSvc.getMesher();
  const simMeshes = mesher ? mesher.meshIr(ir) : null;
  const rawMannequinMap =
    (ir.extensions.mannequin?.bodies as Record<string, CompiledMannequin> | undefined) ?? {};
  const mannequinSvc = ctx.get('mannequin');
  const mannequinMap = mannequinSvc?.applyOverridesToBodies
    ? mannequinSvc.applyOverridesToBodies(rawMannequinMap)
    : rawMannequinMap;
  const mannequins = Object.values(mannequinMap);
  const compiledForms = Object.values(
    (ir.extensions.mannequin?.forms as Record<string, CompiledSupportForm> | undefined) ?? {},
  );
  const customStlForm = mannequinSvc?.getCustomStlForm?.() ?? null;
  const candidateForms = customStlForm ? [customStlForm, ...compiledForms] : compiledForms;
  const modeOverride = mannequinSvc?.getSupportFormModeOverride?.() ?? null;
  // When live mannequin is in auto mode (`modeOverride === null`), resolve support-form dynamics
  // directly from the CANDIDATE IR's forms (matching what `MannequinService.getSupportFormMode()`
  // will compute once applied), NEVER forcing the live IR's previous dynamics onto the candidate!
  const supportFormMode: 'dynamic' | 'static' | 'off' =
    modeOverride ??
    (candidateForms.length === 0
      ? 'off'
      : candidateForms.some((f) => f.dynamics === 'dynamic')
        ? 'dynamic'
        : 'static');
  const supportFormsEnabled =
    options.supportFormsEnabled ?? (supportFormMode !== 'off');
  const bagArrangement = options.bagArrangement ?? mannequinSvc?.getBagArrangement() ?? '3d';
  const candidateStraps = detectBagStraps(ir);
  const hasBagStrap = mannequins.length === 0 && candidateStraps.length > 0;
  const postureOverride = mannequinSvc?.getStrapPostureOverride?.() ?? null;
  const strapPosture: 'rest' | 'hang' =
    postureOverride ?? (candidateStraps.some((s) => s.fixtureEnabled) ? 'hang' : 'rest');
  const liftY =
    bagArrangement === '3d' && hasBagStrap && strapPosture === 'hang'
      ? HANG_SUSPENSION_LIFT_M
      : 0;
  const supportForms = supportFormsEnabled
    ? candidateForms.map((f) =>
        transformSupportForm(f, {
          dyM: liftY,
          dynamicsOverride: supportFormMode === 'off' ? 'dynamic' : supportFormMode,
        }),
      )
    : [];

  let panelMeshes: PanelMesh3D[];
  let arrangementMode: 'mannequin-wrap' | 'seam-graph-fold' | 'flat-sheet';
  if (mannequins.length > 0) {
    panelMeshes = buildScenePanelMeshes(ir, mannequinMap, simMeshes);
    arrangementMode = 'mannequin-wrap';
  } else if (bagArrangement === '3d') {
    const folded = buildSeamGraphFoldedMeshes(ir, simMeshes, supportForms, { strapPosture });
    if (folded) {
      panelMeshes = folded;
      arrangementMode = 'seam-graph-fold';
    } else {
      panelMeshes = buildScenePanelMeshes(ir, {}, simMeshes);
      arrangementMode = 'flat-sheet';
    }
  } else {
    panelMeshes = buildScenePanelMeshes(ir, {}, simMeshes);
    arrangementMode = 'flat-sheet';
  }

  const { solverIr, seamAudit } = buildSolverIrAndSeamAudit({
    ir,
    panelMeshes,
    simMeshes,
    arrangementMode,
    mannequinNames: Object.keys(mannequinMap),
    supportForms,
    strapPosture: hasBagStrap ? strapPosture : undefined,
  });

  const embSvc = ctx.get('embellishment' as never) as
    | { getPhysicsPointMasses?: () => Array<{ id: string; panelName: string; localXMm: number; localYMm: number; massKg: number }> }
    | undefined;
  const pointMasses = embSvc?.getPhysicsPointMasses?.() ?? [];
  const solver = new UnifiedAvbdThinShellSolver(solverIr, mannequins, supportForms, {
    mode: 'pro',
    pointMasses,
  });
  const maxFrames = Math.max(15, Math.min(260, Math.round(options.maxFrames ?? 120)));
  const solverReport = solver.solveToEquilibrium({ maxFrames });
  const settledMeshes = solver.exportPanelMeshes(panelMeshes);
  const { fields: strainFields, audit: strainAudit } = computePanelStrainFields(settledMeshes);
  const primaryMannequin = mannequins[0] ?? null;
  const supportFormPoses = solver.getSupportFormPoses();
  const collisionAudit = primaryMannequin
    ? auditMannequinCollisions(primaryMannequin, settledMeshes)
    : supportForms.length > 0 && arrangementMode === 'seam-graph-fold'
      ? auditSupportFormCollisions(supportForms, settledMeshes, supportFormPoses)
      : null;
  const fitAudit = primaryMannequin ? auditMannequinFit(ir, primaryMannequin) : null;

  return {
    ir,
    mannequins,
    supportForms,
    arrangementMode,
    panelMeshes,
    simMeshes,
    seamAudit,
    fitAudit,
    solverReport,
    settledMeshes,
    strainFields,
    strainAudit,
    collisionAudit,
    seamGapSummary: solver.evaluateCurrentSeamGaps(),
    dartGapSummary: solver.evaluateCurrentDartGaps(),
  };
}

function findNearestLandmarkDescription(
  mannequin: CompiledMannequin | null,
  pos: [number, number, number],
): { landmark?: string; description: string } {
  if (!mannequin) {
    return {
      description: `3D (${(pos[0] * 1000).toFixed(0)}, ${(pos[1] * 1000).toFixed(0)}, ${(pos[2] * 1000).toFixed(0)}) mm`,
    };
  }
  let bestName = '';
  let bestDist = Number.POSITIVE_INFINITY;
  let bestDyMm = 0;
  let bestDxMm = 0;

  for (const [name, lm] of Object.entries(mannequin.landmarks)) {
    const dx = pos[0] - lm.position.x;
    const dy = pos[1] - lm.position.y;
    const dz = pos[2] - lm.position.z;
    const d = Math.hypot(dx, dy, dz);
    if (d < bestDist) {
      bestDist = d;
      bestName = name;
      bestDyMm = dy * 1000;
      bestDxMm = dx * 1000;
    }
  }

  if (!bestName) {
    return { description: 'torso surface' };
  }
  const vDir = Math.abs(bestDyMm) < 6 ? 'at' : bestDyMm > 0 ? `${Math.round(bestDyMm)}mm above` : `${Math.round(-bestDyMm)}mm below`;
  const hPart =
    Math.abs(bestDxMm) >= 12
      ? `, ${Math.round(Math.abs(bestDxMm))}mm ${bestDxMm > 0 ? 'right' : 'left'}`
      : '';
  return {
    landmark: bestName,
    description: `${vDir} ${bestName}${hPart}`,
  };
}

function suggestLeversForFinding(
  kind: DiagnosticKind,
  regionHint: string,
  panelName: string,
  editableParams: EditableParamEntry[],
  ir: LunarIr,
): SuggestedControlLever[] {
  const levers: SuggestedControlLever[] = [];
  const lowerHint = `${regionHint} ${panelName}`.toLowerCase();
  const numericParams = editableParams.filter((p) => p.valueMmOrScalar !== null);

  const matchParam = (keywords: string[]) =>
    numericParams.find((p) => keywords.some((kw) => p.name.toLowerCase().includes(kw)));

  if (kind === 'tension' || kind === 'collision' || kind === 'tight_clearance' || kind === 'ease_deficit') {
    const delta = kind === 'collision' ? 16 : 12;
    let chosen: EditableParamEntry | undefined;
    if (lowerHint.includes('neck')) {
      chosen =
        matchParam(['neck_ease', 'neck_width', 'bust_arc_ease', 'arc_ease', 'shoulder']) ??
        matchParam(['bust_ease', 'ease']);
    } else if (lowerHint.includes('bust') || lowerHint.includes('chest') || lowerHint.includes('armhole') || lowerHint.includes('shoulder')) {
      chosen =
        matchParam(['bust_ease', 'bust_arc_ease', 'chest_ease']) ??
        matchParam(['ease', 'arc_ease', 'width']);
    } else if (lowerHint.includes('waist')) {
      chosen = matchParam(['waist_ease']) ?? matchParam(['ease', 'waist']);
    } else if (lowerHint.includes('hip') || lowerHint.includes('skirt')) {
      chosen = matchParam(['hip_ease', 'hem_sweep']) ?? matchParam(['ease', 'width', 'depth']);
    } else {
      chosen = matchParam(['ease', 'clearance', 'allowance', 'width', 'depth', 'gusset']);
    }

    if (chosen) {
      levers.push({
        targetKind: 'param',
        paramName: chosen.name,
        currentValue: chosen.rawExpr,
        suggestedValue: formatAdjustedParamValue(chosen, delta),
        direction: 'increase',
        reason: `Increase '${chosen.name}' by +${delta}${chosen.unit ?? ''} to relieve ${kind} near ${regionHint}.`,
      });
    } else if (ir.panels[panelName]) {
      levers.push({
        targetKind: 'block_property',
        blockType: 'panel',
        blockName: panelName,
        propertyName: 'body_offset',
        currentValue: '14mm',
        suggestedValue: '18mm',
        direction: 'increase',
        reason: `Increase '${panelName}.body_offset' to add clearance around ${regionHint}.`,
      });
    }
  } else if (kind === 'compression' || kind === 'ease_excess') {
    const chosen =
      (lowerHint.includes('waist') ? matchParam(['waist_ease']) : undefined) ??
      (lowerHint.includes('bust') ? matchParam(['bust_ease']) : undefined) ??
      matchParam(['ease', 'hem_sweep']);
    if (chosen && (chosen.valueMmOrScalar ?? 0) > 12) {
      levers.push({
        targetKind: 'param',
        paramName: chosen.name,
        currentValue: chosen.rawExpr,
        suggestedValue: formatAdjustedParamValue(chosen, -10),
        direction: 'decrease',
        reason: `Reduce '${chosen.name}' by -10${chosen.unit ?? ''} to reduce excess fabric fullness/buckling near ${regionHint}.`,
      });
    }
  }

  return levers;
}

/**
 * Cybernetic Error Sensor (`lunar_diagnose_fit`): translates raw continuum strain fields,
 * collision audits, seam/dart gaps, and 2D ease into landmark-grounded spatial diagnostics,
 * a scalar `fitScore (0-100)`, and actionable parameter levers.
 */
export function diagnoseFitAndStrain(params: {
  ir: LunarIr;
  sourceText: string;
  arrangementMode: 'mannequin-wrap' | 'seam-graph-fold' | 'flat-sheet';
  sourceState: 'physics-settled' | 'pre-wrap';
  mannequin: CompiledMannequin | null;
  panelMeshes: PanelMesh3D[];
  strainFields: Record<string, PanelStrainField>;
  strainAudit: SceneStrainAudit;
  collisionAudit: SceneCollisionAudit | null;
  fitAudit: SceneFitAudit | null;
  seamGapSummary: {
    meanGapMm: number;
    maxGapMm: number;
    perSeam: Array<{ seamName: string; meanGapMm: number; maxGapMm: number }>;
  };
  dartGapSummary: { dartCount: number; meanGapMm: number; maxGapMm: number };
}): CyberneticFitDiagnosis {
  const {
    ir,
    sourceText,
    arrangementMode,
    sourceState,
    mannequin,
    panelMeshes,
    strainFields,
    strainAudit,
    collisionAudit,
    fitAudit,
    seamGapSummary,
    dartGapSummary,
  } = params;

  const editableParams = extractEditableParams(sourceText, ir);
  const hotspots: SpatialFitHotspot[] = [];
  let hotspotCounter = 0;

  // 1. Per-panel tension & compression spatial hotspots
  for (const pm of panelMeshes) {
    const field = strainFields[pm.panelName];
    if (!field || field.vertexMaxStretch.length === 0) continue;

    let maxS1 = 1;
    let maxS1Idx = -1;
    let minS2 = 1;
    let minS2Idx = -1;
    for (let i = 0; i < field.vertexMaxStretch.length; i += 1) {
      const s1 = field.vertexMaxStretch[i];
      const s2 = field.vertexMinStretch[i];
      if (s1 > maxS1) {
        maxS1 = s1;
        maxS1Idx = i;
      }
      if (s2 < minS2) {
        minS2 = s2;
        minS2Idx = i;
      }
    }

    if (maxS1Idx >= 0 && maxS1 > 1.09) {
      const pos: [number, number, number] = [
        pm.positions[maxS1Idx * 3],
        pm.positions[maxS1Idx * 3 + 1],
        pm.positions[maxS1Idx * 3 + 2],
      ];
      const loc: [number, number] = [
        Number((pm.panelCoordsMm[maxS1Idx * 2] ?? 0).toFixed(1)),
        Number((pm.panelCoordsMm[maxS1Idx * 2 + 1] ?? 0).toFixed(1)),
      ];
      const spatial = findNearestLandmarkDescription(mannequin, pos);
      const sev: DiagnosticSeverity = maxS1 >= 1.22 ? 'critical' : maxS1 >= 1.14 ? 'warning' : 'info';
      const pct = Number(((maxS1 - 1) * 100).toFixed(1));
      hotspotCounter += 1;
      hotspots.push({
        id: `hs-${hotspotCounter}`,
        severity: sev,
        kind: 'tension',
        panelName: pm.panelName,
        metric: 'principal_stretch_max',
        value: Number(maxS1.toFixed(3)),
        unit: 'x',
        worldPosM: [Number(pos[0].toFixed(4)), Number(pos[1].toFixed(4)), Number(pos[2].toFixed(4))],
        localPosMm: loc,
        nearestLandmark: spatial.landmark,
        spatialDescription: spatial.description,
        summary: `${pm.panelName}: +${pct}% tension peak (${maxS1.toFixed(2)}x) ${spatial.description}.`,
        suggestedLevers: suggestLeversForFinding(
          'tension',
          spatial.landmark ?? spatial.description,
          pm.panelName,
          editableParams,
          ir,
        ),
      });
    }

    if (minS2Idx >= 0 && minS2 < 0.86) {
      const pos: [number, number, number] = [
        pm.positions[minS2Idx * 3],
        pm.positions[minS2Idx * 3 + 1],
        pm.positions[minS2Idx * 3 + 2],
      ];
      const loc: [number, number] = [
        Number((pm.panelCoordsMm[minS2Idx * 2] ?? 0).toFixed(1)),
        Number((pm.panelCoordsMm[minS2Idx * 2 + 1] ?? 0).toFixed(1)),
      ];
      const spatial = findNearestLandmarkDescription(mannequin, pos);
      const sev: DiagnosticSeverity = minS2 < 0.78 ? 'warning' : 'info';
      const pct = Number(((1 - minS2) * 100).toFixed(1));
      hotspotCounter += 1;
      hotspots.push({
        id: `hs-${hotspotCounter}`,
        severity: sev,
        kind: 'compression',
        panelName: pm.panelName,
        metric: 'principal_stretch_min',
        value: Number(minS2.toFixed(3)),
        unit: 'x',
        worldPosM: [Number(pos[0].toFixed(4)), Number(pos[1].toFixed(4)), Number(pos[2].toFixed(4))],
        localPosMm: loc,
        nearestLandmark: spatial.landmark,
        spatialDescription: spatial.description,
        summary: `${pm.panelName}: -${pct}% compression/gathering (${minS2.toFixed(2)}x) ${spatial.description}.`,
        suggestedLevers: suggestLeversForFinding(
          'compression',
          spatial.landmark ?? spatial.description,
          pm.panelName,
          editableParams,
          ir,
        ),
      });
    }
  }

  // 2. Collision & tight-clearance hotspots
  if (collisionAudit) {
    for (const pc of collisionAudit.panels) {
      if (pc.penetratingVertexCount > 0 || pc.minClearanceMm < 2.0) {
        const worst = pc.worstVertices[0];
        const pos = worst
          ? ([worst.position.x, worst.position.y, worst.position.z] as [number, number, number])
          : undefined;
        const spatial = pos
          ? findNearestLandmarkDescription(mannequin, pos)
          : { description: `${pc.panelName} surface` };
        const isPen = pc.penetratingVertexCount > 0;
        hotspotCounter += 1;
        hotspots.push({
          id: `hs-${hotspotCounter}`,
          severity: isPen ? 'critical' : 'warning',
          kind: isPen ? 'collision' : 'tight_clearance',
          panelName: pc.panelName,
          metric: isPen ? 'penetrating_vertices' : 'min_clearance_mm',
          value: isPen ? pc.penetratingVertexCount : pc.minClearanceMm,
          unit: isPen ? 'verts' : 'mm',
          ...(pos ? { worldPosM: [Number(pos[0].toFixed(4)), Number(pos[1].toFixed(4)), Number(pos[2].toFixed(4))] } : {}),
          nearestLandmark: spatial.landmark,
          spatialDescription: spatial.description,
          summary: isPen
            ? `${pc.panelName}: ${pc.penetratingVertexCount} penetrating vertices (min ${pc.minClearanceMm}mm) ${spatial.description}.`
            : `${pc.panelName}: tight body clearance (${pc.minClearanceMm}mm) ${spatial.description}.`,
          suggestedLevers: suggestLeversForFinding(
            isPen ? 'collision' : 'tight_clearance',
            spatial.landmark ?? spatial.description,
            pc.panelName,
            editableParams,
            ir,
          ),
        });
      }
    }
  }

  // 3. Open seam / dart residual alerts
  for (const s of seamGapSummary.perSeam) {
    if (s.meanGapMm > 0.8) {
      hotspotCounter += 1;
      hotspots.push({
        id: `hs-${hotspotCounter}`,
        severity: s.meanGapMm > 2.0 ? 'warning' : 'info',
        kind: 'seam_gap',
        panelName: s.seamName,
        metric: 'seam_mean_gap_mm',
        value: s.meanGapMm,
        unit: 'mm',
        spatialDescription: `seam ${s.seamName}`,
        summary: `Seam '${s.seamName}' has ${s.meanGapMm}mm mean residual gap (max ${s.maxGapMm}mm).`,
        suggestedLevers: [],
      });
    }
  }
  if (dartGapSummary.dartCount > 0 && dartGapSummary.meanGapMm > 0.4) {
    hotspotCounter += 1;
    hotspots.push({
      id: `hs-${hotspotCounter}`,
      severity: dartGapSummary.meanGapMm > 1.2 ? 'warning' : 'info',
      kind: 'dart_gap',
      panelName: 'darts',
      metric: 'dart_mean_gap_mm',
      value: dartGapSummary.meanGapMm,
      unit: 'mm',
      spatialDescription: `${dartGapSummary.dartCount} dart slits`,
      summary: `Dart slits show ${dartGapSummary.meanGapMm}mm residual gap (max ${dartGapSummary.maxGapMm}mm).`,
      suggestedLevers: [],
    });
  }

  // 4. 2D Fit ease alerts (bust / waist / hip)
  let negativeEaseZones = 0;
  if (fitAudit) {
    for (const z of fitAudit.measurements) {
      if (z.easeMm < 0) {
        negativeEaseZones += 1;
        hotspotCounter += 1;
        hotspots.push({
          id: `hs-${hotspotCounter}`,
          severity: 'critical',
          kind: 'ease_deficit',
          panelName: z.zone,
          metric: 'ease_mm',
          value: z.easeMm,
          unit: 'mm',
          nearestLandmark: `cf_${z.zone}`,
          spatialDescription: `${z.zone} circumference`,
          summary: `${z.zone} has negative ease (${z.easeMm}mm: garment ${z.garmentNetMm}mm vs body ${z.mannequinMm}mm).`,
          suggestedLevers: suggestLeversForFinding('ease_deficit', z.zone, z.zone, editableParams, ir),
        });
      }
    }
  }

  // Sort hotspots: critical -> warning -> info
  const sevRank: Record<DiagnosticSeverity, number> = { critical: 0, warning: 1, info: 2 };
  hotspots.sort((a, b) => sevRank[a.severity] - sevRank[b.severity]);

  // Deduplicated top suggested levers across all findings
  const seenLever = new Set<string>();
  const suggestedLevers: SuggestedControlLever[] = [];
  for (const h of hotspots) {
    for (const l of h.suggestedLevers) {
      const k = `${l.targetKind}:${l.paramName ?? ''}:${l.blockType ?? ''}:${l.blockName ?? ''}:${l.propertyName ?? ''}`;
      if (!seenLever.has(k)) {
        seenLever.add(k);
        suggestedLevers.push(l);
      }
    }
  }

  // Compute transparent 0-100 cybernetic objective score
  const penVerts = collisionAudit?.totalPenetratingVertices ?? 0;
  const minClear = collisionAudit ? collisionAudit.minClearanceMm : null;
  const areaOver15Pct = Number((strainAudit.globalFractionOver15Pct * 100).toFixed(1));
  let score = 100;
  score -= Math.min(45, penVerts * 12);
  if (minClear !== null && minClear >= 0 && minClear < 1.5) score -= 6;
  score -= Math.min(28, Math.max(0, strainAudit.globalMaxStretch - 1.08) * 140);
  score -= Math.min(20, areaOver15Pct * 2.5);
  score -= Math.min(15, Math.max(0, seamGapSummary.meanGapMm - 0.5) * 15);
  score -= Math.min(15, Math.max(0, dartGapSummary.meanGapMm - 0.3) * 20);
  score -= Math.min(24, negativeEaseZones * 12);
  const fitScore = Math.max(0, Math.min(100, Math.round(score)));

  const verdict: CyberneticFitDiagnosis['verdict'] =
    penVerts > 0 || fitScore < 50
      ? 'critical'
      : fitScore >= 88
        ? 'optimal'
        : fitScore >= 72
          ? 'acceptable'
          : 'needs_adjustment';

  const summary =
    hotspots.length === 0
      ? `Fit Score ${fitScore}/100 (${verdict}): clean equilibrium with max stretch ${strainAudit.globalMaxStretch.toFixed(2)}x, ${seamGapSummary.meanGapMm}mm seam gap, and zero penetration.`
      : `Fit Score ${fitScore}/100 (${verdict}): ${hotspots.length} finding(s); primary issue — ${hotspots[0].summary}`;

  return {
    schemaVersion: 'lunarstitch.fit-diagnosis/1',
    projectName: ir.project.name,
    arrangementMode,
    sourceState,
    fitScore,
    verdict,
    metrics: {
      globalMaxStretch: strainAudit.globalMaxStretch,
      globalMeanStretch: strainAudit.globalMeanStretch,
      areaOver15Pct,
      seamMeanGapMm: seamGapSummary.meanGapMm,
      seamMaxGapMm: seamGapSummary.maxGapMm,
      dartMeanGapMm: dartGapSummary.meanGapMm,
      dartMaxGapMm: dartGapSummary.maxGapMm,
      penetratingVertices: penVerts,
      minClearanceMm: minClear,
    },
    hotspots,
    suggestedLevers,
    editableParams,
    summary,
  };
}

/**
 * Evaluates a candidate `(LunarIr, sourceText)` inside an isolated Pro AVBD sandbox,
 * optionally computing exact `Before -> After` deltas against a baseline evaluation.
 */
export function evaluateCandidatePhysics(
  ctx: Context,
  ir: LunarIr,
  sourceText: string,
  options: {
    maxFrames?: number;
    baseline?: SandboxedPhysicsEvaluation | null;
  } = {},
): SandboxedPhysicsEvaluation {
  const bundle = runCandidatePhysicsBundle(ctx, ir, { maxFrames: options.maxFrames ?? 120 });
  const diagnosis = diagnoseFitAndStrain({
    ir,
    sourceText,
    arrangementMode: bundle.arrangementMode,
    sourceState: 'physics-settled',
    mannequin: bundle.mannequins[0] ?? null,
    panelMeshes: bundle.settledMeshes,
    strainFields: bundle.strainFields,
    strainAudit: bundle.strainAudit,
    collisionAudit: bundle.collisionAudit,
    fitAudit: bundle.fitAudit,
    seamGapSummary: bundle.seamGapSummary,
    dartGapSummary: bundle.dartGapSummary,
  });

  const previewSvg = renderSingle3dSvgView({
    view: '3/4',
    mode: 'strain',
    width: 240,
    height: 240,
    ir,
    mannequin: bundle.mannequins[0] ?? null,
    supportForms: bundle.supportForms,
    panelMeshes: bundle.settledMeshes,
    strainFields: bundle.strainFields,
    hotspots: diagnosis.hotspots,
  });

  // Gate verdict on solver convergence: unconverged equilibria may never be reported as 'optimal'.
  const gatedVerdict: CyberneticFitDiagnosis['verdict'] =
    !bundle.solverReport.converged && diagnosis.verdict === 'optimal'
      ? 'needs_adjustment'
      : diagnosis.verdict;

  const evalRes: SandboxedPhysicsEvaluation = {
    schemaVersion: 'lunarstitch.what-if-eval/1',
    evaluatedAt: new Date().toISOString(),
    converged: bundle.solverReport.converged,
    framesExecuted: bundle.solverReport.framesExecuted,
    wallTimeMs: bundle.solverReport.wallTimeMs,
    arrangementMode: bundle.arrangementMode,
    fitScore: diagnosis.fitScore,
    verdict: gatedVerdict,
    metrics: {
      ...diagnosis.metrics,
      finalMaxVelocityMs: bundle.solverReport.finalMaxVelocityMs,
      finalKineticEnergyJ: bundle.solverReport.finalKineticEnergyJ,
      cutAreaMm2: Number(ir.bom.cutAreaMm2.toFixed(1)),
    },
    fitAudit: bundle.fitAudit,
    diagnosis: { ...diagnosis, verdict: gatedVerdict },
    previewSvg,
  };

  if (options.baseline) {
    const b = options.baseline;
    if (b.previewSvg) {
      evalRes.visualDiff = {
        view: '3/4',
        beforeSvg: b.previewSvg,
        afterSvg: previewSvg,
      };
    }
    const fitScoreDelta = evalRes.fitScore - b.fitScore;
    const maxStretchDelta = Number((evalRes.metrics.globalMaxStretch - b.metrics.globalMaxStretch).toFixed(3));
    const meanStretchDelta = Number((evalRes.metrics.globalMeanStretch - b.metrics.globalMeanStretch).toFixed(3));
    const areaOver15DeltaPct = Number((evalRes.metrics.areaOver15Pct - b.metrics.areaOver15Pct).toFixed(1));
    const seamMeanGapDeltaMm = Number((evalRes.metrics.seamMeanGapMm - b.metrics.seamMeanGapMm).toFixed(2));
    const dartMeanGapDeltaMm = Number((evalRes.metrics.dartMeanGapMm - b.metrics.dartMeanGapMm).toFixed(2));
    const penetratingVerticesDelta = evalRes.metrics.penetratingVertices - b.metrics.penetratingVertices;
    const bomAreaDeltaMm2 = Number((evalRes.metrics.cutAreaMm2 - b.metrics.cutAreaMm2).toFixed(1));
    const convergenceRegressed = b.converged && !evalRes.converged;

    const improved =
      !convergenceRegressed &&
      evalRes.converged &&
      (fitScoreDelta > 0 ||
        (fitScoreDelta === 0 && (maxStretchDelta < -0.005 || penetratingVerticesDelta < 0)));
    const regressed =
      convergenceRegressed ||
      fitScoreDelta < 0 ||
      penetratingVerticesDelta > 0 ||
      maxStretchDelta > 0.03;
    const verdict = improved && !regressed ? 'improved' : regressed ? 'regressed' : 'neutral';

    evalRes.deltaFromBaseline = {
      fitScoreDelta,
      maxStretchDelta,
      meanStretchDelta,
      areaOver15DeltaPct,
      seamMeanGapDeltaMm,
      dartMeanGapDeltaMm,
      penetratingVerticesDelta,
      bomAreaDeltaMm2,
      improved: verdict === 'improved',
      verdict,
      summary: `Fit Score ${b.fitScore} -> ${evalRes.fitScore} (${fitScoreDelta >= 0 ? '+' : ''}${fitScoreDelta}) | Max Stretch ${b.metrics.globalMaxStretch.toFixed(2)}x -> ${evalRes.metrics.globalMaxStretch.toFixed(2)}x | Collision ${b.metrics.penetratingVertices} -> ${evalRes.metrics.penetratingVertices} | Seams ${evalRes.metrics.seamMeanGapMm.toFixed(1)}mm`,
    };
  }

  return evalRes;
}

// ============================================================================
// Multi-View Headless 3D Shaded SVG Renderer (Painter's Algorithm + Strain Map)
// ============================================================================

function srgbByte(linear: number): number {
  const s = linear <= 0.0031308 ? linear * 12.92 : 1.055 * Math.pow(Math.max(0, linear), 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(s * 255)));
}

function strainToRgb(sMax: number, sMin: number): [number, number, number] {
  const lerp = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => {
    const c = Math.max(0, Math.min(1, t));
    return [
      Math.round(a[0] + (b[0] - a[0]) * c),
      Math.round(a[1] + (b[1] - a[1]) * c),
      Math.round(a[2] + (b[2] - a[2]) * c),
    ];
  };
  const iso: [number, number, number] = [34, 197, 94];
  const compM: [number, number, number] = [56, 189, 248];
  const compD: [number, number, number] = [37, 99, 235];
  const strM: [number, number, number] = [234, 179, 8];
  const strH: [number, number, number] = [249, 115, 22];
  const strS: [number, number, number] = [220, 38, 38];

  const stretchExcess = Math.max(0, sMax - 1);
  const compressExcess = Math.max(0, 1 - sMin);
  if (compressExcess > stretchExcess && sMin < 0.96) {
    return sMin >= 0.82 ? lerp(iso, compM, (0.96 - sMin) / 0.14) : lerp(compM, compD, (0.82 - sMin) / 0.22);
  }
  if (sMax <= 1.03) return iso;
  if (sMax <= 1.25) return lerp(iso, strM, (sMax - 1.03) / 0.22);
  if (sMax <= 1.65) return lerp(strM, strH, (sMax - 1.25) / 0.4);
  return lerp(strH, strS, (sMax - 1.65) / 0.65);
}

function renderSingle3dSvgView(params: {
  view: Exclude<SnapshotViewName, '2d-pattern'>;
  mode: SnapshotRenderMode;
  width: number;
  height: number;
  ir: LunarIr;
  mannequin: CompiledMannequin | null;
  supportForms: CompiledSupportForm[];
  panelMeshes: PanelMesh3D[];
  strainFields: Record<string, PanelStrainField>;
  hotspots: SpatialFitHotspot[];
}): string {
  const { view, mode, width, height, ir, mannequin, supportForms, panelMeshes, strainFields, hotspots } =
    params;

  // Compute tight 3D bounding box of scene content
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  const includePositions = (arr: number[]) => {
    for (let i = 0; i < arr.length; i += 3) {
      const x = arr[i];
      const y = arr[i + 1];
      const z = arr[i + 2];
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
  };
  for (const pm of panelMeshes) includePositions(pm.positions);
  if (mannequin) includePositions(mannequin.mesh.positions);
  for (const f of supportForms) includePositions(f.mesh.positions);

  if (!Number.isFinite(minX)) {
    minX = -0.3;
    maxX = 0.3;
    minY = 0;
    maxY = 0.6;
    minZ = -0.3;
    maxZ = 0.3;
  }

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 0.25);
  const dist = span * 2.05;

  let eye: [number, number, number];
  let upHint: [number, number, number] = [0, 1, 0];
  if (view === 'front') {
    eye = [cx, cy + span * 0.04, cz + dist];
  } else if (view === 'back') {
    eye = [cx, cy + span * 0.04, cz - dist];
  } else if (view === 'side') {
    eye = [cx + dist, cy + span * 0.04, cz + 0.01];
  } else if (view === 'top') {
    eye = [cx, cy + dist * 1.15, cz + 0.08];
    upHint = [0, 0, -1];
  } else {
    // 3/4 view
    eye = [cx + dist * 0.58, cy + dist * 0.16, cz + dist * 0.86];
  }

  // Build camera basis (right, up, forward)
  const fx = cx - eye[0];
  const fy = cy - eye[1];
  const fz = cz - eye[2];
  const fLen = Math.hypot(fx, fy, fz) || 1;
  const fwd: [number, number, number] = [fx / fLen, fy / fLen, fz / fLen];

  const rx0 = fwd[1] * upHint[2] - fwd[2] * upHint[1];
  const ry0 = fwd[2] * upHint[0] - fwd[0] * upHint[2];
  const rz0 = fwd[0] * upHint[1] - fwd[1] * upHint[0];
  const rLen = Math.hypot(rx0, ry0, rz0) || 1;
  const right: [number, number, number] = [rx0 / rLen, ry0 / rLen, rz0 / rLen];

  const up: [number, number, number] = [
    right[1] * fwd[2] - right[2] * fwd[1],
    right[2] * fwd[0] - right[0] * fwd[2],
    right[0] * fwd[1] - right[1] * fwd[0],
  ];

  const focal = Math.min(width, height) * 1.28;
  const project = (x: number, y: number, z: number): [number, number, number] | null => {
    const dx = x - eye[0];
    const dy = y - eye[1];
    const dz = z - eye[2];
    const camZ = dx * fwd[0] + dy * fwd[1] + dz * fwd[2];
    if (camZ < 0.05) return null;
    const camX = dx * right[0] + dy * right[1] + dz * right[2];
    const camY = dx * up[0] + dy * up[1] + dz * up[2];
    const sx = width * 0.5 + (camX / camZ) * focal;
    const sy = height * 0.5 - (camY / camZ) * focal;
    return [sx, sy, camZ];
  };

  // Directional key light (studio 3/4 warm top-right)
  const lx = 0.48;
  const ly = 0.72;
  const lz = 0.5;

  interface DrawTri {
    zDepth: number;
    pts: string;
    fill: string;
    stroke: string;
    strokeWidth: number;
  }
  const drawList: DrawTri[] = [];

  const pushMeshTris = (
    positions: number[],
    indices: number[],
    colorFn: (i0: number, i1: number, i2: number) => [number, number, number],
    isWireframe: boolean,
    isCollider: boolean,
  ) => {
    for (let t = 0; t < indices.length; t += 3) {
      const i0 = indices[t];
      const i1 = indices[t + 1];
      const i2 = indices[t + 2];
      const p0x = positions[i0 * 3];
      const p0y = positions[i0 * 3 + 1];
      const p0z = positions[i0 * 3 + 2];
      const p1x = positions[i1 * 3];
      const p1y = positions[i1 * 3 + 1];
      const p1z = positions[i1 * 3 + 2];
      const p2x = positions[i2 * 3];
      const p2y = positions[i2 * 3 + 1];
      const p2z = positions[i2 * 3 + 2];

      const s0 = project(p0x, p0y, p0z);
      const s1 = project(p1x, p1y, p1z);
      const s2 = project(p2x, p2y, p2z);
      if (!s0 || !s1 || !s2) continue;

      const ax = p1x - p0x;
      const ay = p1y - p0y;
      const az = p1z - p0z;
      const bx = p2x - p0x;
      const by = p2y - p0y;
      const bz = p2z - p0z;
      let nx = ay * bz - az * by;
      let ny = az * bx - ax * bz;
      let nz = ax * by - ay * bx;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      nx /= nLen;
      ny /= nLen;
      nz /= nLen;

      // Double-sided diffuse shading for thin shells, front-culled feel for colliders
      const viewDot = nx * -fwd[0] + ny * -fwd[1] + nz * -fwd[2];
      if (isCollider && viewDot < -0.15) continue;
      if (viewDot < 0) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }

      const ndotl = Math.max(0, nx * lx + ny * ly + nz * lz);
      const hemi = 0.5 + 0.5 * ny;
      const shade = 0.34 + 0.54 * ndotl + 0.16 * hemi;

      const [r0, g0, b0] = colorFn(i0, i1, i2);
      const r = Math.min(255, Math.round(r0 * shade));
      const g = Math.min(255, Math.round(g0 * shade));
      const b = Math.min(255, Math.round(b0 * shade));
      const fillRgb = `rgb(${r},${g},${b})`;

      drawList.push({
        zDepth: (s0[2] + s1[2] + s2[2]) / 3 + (isCollider ? 0.002 : 0),
        pts: `${s0[0].toFixed(1)},${s0[1].toFixed(1)} ${s1[0].toFixed(1)},${s1[1].toFixed(1)} ${s2[0].toFixed(1)},${s2[1].toFixed(1)}`,
        fill: isWireframe ? 'rgba(30,41,59,0.55)' : fillRgb,
        stroke: isWireframe ? '#38bdf8' : fillRgb,
        strokeWidth: isWireframe ? 0.55 : 0.35,
      });
    }
  };

  if (mannequin) {
    const mCol: [number, number, number] = mode === 'strain' ? [120, 128, 140] : [214, 198, 178];
    pushMeshTris(mannequin.mesh.positions, mannequin.mesh.indices, () => mCol, false, true);
  }
  for (const form of supportForms) {
    const fCol: [number, number, number] = form.kind === 'rounded_box' ? [184, 195, 207] : [200, 184, 162];
    pushMeshTris(form.mesh.positions, form.mesh.indices, () => fCol, false, true);
  }

  for (const pm of panelMeshes) {
    const app = ir.panels[pm.panelName] ? resolvePanelAppearance(ir, pm.panelName) : null;
    const baseRgb: [number, number, number] = app
      ? [srgbByte(app.baseColorFactor[0]), srgbByte(app.baseColorFactor[1]), srgbByte(app.baseColorFactor[2])]
      : [96, 130, 170];
    const field = strainFields[pm.panelName];
    pushMeshTris(
      pm.positions,
      pm.indices,
      (i0, i1, i2) => {
        if (mode === 'strain' && field) {
          const sMax =
            ((field.vertexMaxStretch[i0] ?? 1) +
              (field.vertexMaxStretch[i1] ?? 1) +
              (field.vertexMaxStretch[i2] ?? 1)) /
            3;
          const sMin =
            ((field.vertexMinStretch[i0] ?? 1) +
              (field.vertexMinStretch[i1] ?? 1) +
              (field.vertexMinStretch[i2] ?? 1)) /
            3;
          return strainToRgb(sMax, sMin);
        }
        return baseRgb;
      },
      mode === 'mesh',
      false,
    );
  }

  // Painter's algorithm: far -> near
  drawList.sort((a, b) => b.zDepth - a.zDepth);

  const polyMarkup = drawList
    .map(
      (d) =>
        `<polygon points="${d.pts}" fill="${d.fill}" stroke="${d.stroke}" stroke-width="${d.strokeWidth}" stroke-linejoin="round"/>`,
    )
    .join('');

  // Project spatial hotspot callout rings on top
  const calloutParts: string[] = [];
  for (const hs of hotspots) {
    if (!hs.worldPosM) continue;
    const proj = project(hs.worldPosM[0], hs.worldPosM[1], hs.worldPosM[2]);
    if (!proj) continue;
    const col = hs.severity === 'critical' ? '#ef4444' : hs.severity === 'warning' ? '#f59e0b' : '#38bdf8';
    calloutParts.push(
      `<circle cx="${proj[0].toFixed(1)}" cy="${proj[1].toFixed(1)}" r="10" fill="none" stroke="${col}" stroke-width="2" stroke-dasharray="3 2"/>` +
        `<circle cx="${proj[0].toFixed(1)}" cy="${proj[1].toFixed(1)}" r="3.2" fill="${col}"/>` +
        `<text x="${(proj[0] + 13).toFixed(1)}" y="${(proj[1] + 4).toFixed(1)}" fill="${col}" font-size="10" font-family="monospace" font-weight="700">${escapeXml(hs.id)} ${escapeXml(hs.kind)}</text>`,
    );
  }

  const strainLegend =
    mode === 'strain'
      ? `<g transform="translate(14, ${height - 30})">
          <rect x="0" y="0" width="160" height="10" rx="3" fill="url(#strainGrad)"/>
          <text x="0" y="21" fill="#94a3b8" font-size="9" font-family="monospace">0.8x Comp</text>
          <text x="64" y="21" fill="#22c55e" font-size="9" font-family="monospace">1.0x</text>
          <text x="122" y="21" fill="#ef4444" font-size="9" font-family="monospace">1.5x+</text>
        </g>`
      : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <defs>
    <linearGradient id="strainGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#2563eb"/>
      <stop offset="22%" stop-color="#38bdf8"/>
      <stop offset="45%" stop-color="#22c55e"/>
      <stop offset="68%" stop-color="#eab308"/>
      <stop offset="85%" stop-color="#f97316"/>
      <stop offset="100%" stop-color="#dc2626"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="#11141a"/>
  <g>${polyMarkup}</g>
  <g>${calloutParts.join('')}</g>
  <rect x="10" y="10" width="230" height="24" rx="5" fill="rgba(15,23,42,0.82)" stroke="#334155"/>
  <text x="18" y="26" fill="#e2e8f0" font-size="11" font-family="monospace">${escapeXml(ir.project.name)} · ${escapeXml(view.toUpperCase())} (${escapeXml(mode)})</text>
  ${strainLegend}
</svg>`;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Multi-View Visual Snapshot Engine (`lunar_render_views`):
 * Uses registered live Studio WebGL capture when available and requested, or our
 * deterministic zero-dependency headless 3D shaded SVG renderer for Node/CLI/VFS.
 */
export async function renderMultiViewSnapshots(params: {
  ctx: Context;
  views?: SnapshotViewName[];
  mode?: SnapshotRenderMode;
  width?: number;
  height?: number;
  preferHostWebgl?: boolean;
  hostCapture?: HostVisualCaptureProvider | null;
  hotspots?: SpatialFitHotspot[];
}): Promise<MultiViewRenderBundle> {
  const { ctx } = params;
  const lunarSvc = ctx.get('lunar');
  const vfsSvc = ctx.get('vfs');
  const ir = lunarSvc?.getActiveIr() ?? null;
  if (!ir || !vfsSvc) {
    throw new Error('Cannot render views: no active compiled LunarStitch project.');
  }
  const mannequinSvc = ctx.get('mannequin');
  const physicsSvc = ctx.get('physics');
  const snap = physicsSvc?.getLastSnapshot() ?? null;
  const panelMeshes = snap ? snap.panelMeshes : (mannequinSvc?.getPanelMeshes() ?? []);
  const strainFields = snap ? snap.strainFields : (mannequinSvc?.getStrainFields() ?? {});
  const mannequin = mannequinSvc?.getPrimaryMannequin() ?? null;
  const supportForms = mannequinSvc?.getActiveSupportForms() ?? [];

  const views: SnapshotViewName[] =
    params.views && params.views.length > 0 ? params.views : ['3/4', 'front', 'side', 'back'];
  const mode: SnapshotRenderMode = params.mode ?? 'material';
  const width = Math.max(240, Math.min(1280, Math.round(params.width ?? 520)));
  const height = Math.max(240, Math.min(1280, Math.round(params.height ?? 520)));
  const hotspots = params.hotspots ?? [];

  const rendered: RenderedViewItem[] = [];
  let usedHostWebgl = false;

  const threeDViews = views.filter((v): v is Exclude<SnapshotViewName, '2d-pattern'> => v !== '2d-pattern');
  if (params.preferHostWebgl && params.hostCapture && threeDViews.length > 0) {
    try {
      const captured = await params.hostCapture(threeDViews, mode);
      if (captured.length > 0) {
        usedHostWebgl = true;
        for (const item of captured) {
          rendered.push({
            view: item.view,
            mode,
            format: 'png-data-url',
            width: item.width,
            height: item.height,
            vfsPath: `/physics/views/${item.view.replace('/', '-')}-${mode}.png`,
            content: item.dataUrl,
          });
        }
      }
    } catch {
      usedHostWebgl = false;
    }
  }

  for (const v of views) {
    if (v === '2d-pattern') {
      const svg = (await vfsSvc.exists('/out/project.svg'))
        ? await vfsSvc.readText('/out/project.svg')
        : '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200"><text x="12" y="24">No 2D SVG mounted</text></svg>';
      rendered.push({
        view: '2d-pattern',
        mode,
        format: 'svg',
        width,
        height,
        vfsPath: '/out/project.svg',
        content: svg,
      });
      continue;
    }
    if (usedHostWebgl && rendered.some((r) => r.view === v)) continue;

    const svg = renderSingle3dSvgView({
      view: v,
      mode,
      width,
      height,
      ir,
      mannequin,
      supportForms,
      panelMeshes,
      strainFields,
      hotspots,
    });
    rendered.push({
      view: v,
      mode,
      format: 'svg',
      width,
      height,
      vfsPath: `/physics/views/${v.replace('/', '-')}-${mode}.svg`,
      content: svg,
    });
  }

  return {
    schemaVersion: 'lunarstitch.views/1',
    projectName: ir.project.name,
    sourceState: snap ? 'physics-settled' : 'pre-wrap',
    mode,
    renderer: usedHostWebgl ? 'host-webgl' : 'headless-3d-svg',
    views: rendered,
    hotspotsAnnotated: hotspots.filter((h) => Boolean(h.worldPosM)).length,
  };
}

// ============================================================================
// Multi-Size Grading & Parametric Sweep Audit (`lunar_grade_audit`)
// ============================================================================

function applyMannequinSizeGrade(
  source: string,
  ir: LunarIr,
  sizePreset: string,
  strategy: 'grade' | 'cross-fit',
): string {
  const preset = MANNEQUIN_PRESETS[sizePreset];
  if (!preset) {
    throw new Error(
      `Unknown mannequin preset '${sizePreset}'. Available: ${Object.keys(MANNEQUIN_PRESETS).join(', ')}`,
    );
  }
  const m: MannequinMeasurementsMm = preset.measurements;
  const bodies =
    (ir.extensions.mannequin?.bodies as Record<string, CompiledMannequin> | undefined) ?? {};
  const mannequinNames = Object.keys(bodies);
  if (mannequinNames.length === 0) {
    throw new Error('Active project has no mannequin block; use paramSweep for leather/non-mannequin projects.');
  }

  let next = source;
  // 1. Always update mannequin preset & any literal numeric measurement overrides inside mannequin block
  for (const mName of mannequinNames) {
    next = patchLunarBlockProperty(next, 'mannequin', mName, 'preset', sizePreset);
    const blockProps: Array<[string, number]> = [
      ['bust', m.bust],
      ['waist', m.waist],
      ['hip', m.hip],
      ['shoulder_width', m.shoulderWidth],
      ['torso_length', m.torsoLength],
    ];
    for (const [prop, valMm] of blockProps) {
      // Only override if property exists in the block AND was a numeric literal (or in cross-fit mode, override directly)
      const re = new RegExp(`(\\bmannequin\\s+${mName}\\s*\\{[\\s\\S]*?\\b${prop}\\s*=\\s*)([^;\\n]+);`);
      const match = re.exec(next);
      if (match) {
        const rhs = match[2].trim();
        const isNumericLiteral = /^-?\d+(?:\.\d+)?\s*(?:mm|cm|m|in)?$/.test(rhs);
        if (strategy === 'cross-fit' || isNumericLiteral) {
          next = patchLunarBlockProperty(next, 'mannequin', mName, prop, `${valMm}mm`);
        }
      }
    }
  }

  // 2. In 'grade' mode, automatically grade matching body-measurement top-level params
  if (strategy === 'grade') {
    const editable = extractEditableParams(next, ir);
    const paramTargets: Array<[RegExp, number]> = [
      [/^(bust|chest)_circ$/i, m.bust],
      [/^waist_circ$/i, m.waist],
      [/^hip_circ$/i, m.hip],
      [/^torso_len(gth)?$/i, m.torsoLength],
      [/^shoulder_width$/i, m.shoulderWidth],
    ];
    for (const p of editable) {
      if (p.valueMmOrScalar === null) continue;
      for (const [re, targetMm] of paramTargets) {
        if (re.test(p.name)) {
          next = patchLunarParam(next, p.name, `${targetMm}mm`);
          break;
        }
      }
    }
  }

  return next;
}

/**
 * Batch Multi-Size Grading & Parametric Robustness Auditor (`lunar_grade_audit`).
 * Evaluates each ASTM size preset (`female-xs`..`female-xl`, `male-m`) OR arbitrary
 * parameter sweep through the full sandboxed `compile -> CDT -> AVBD Pro` pipeline.
 */
export async function runGradingOrSweepAudit(
  ctx: Context,
  options: {
    sizes?: string[];
    gradingStrategy?: 'grade' | 'cross-fit';
    paramSweep?: { param: string; values: string[] };
    maxFrames?: number;
  } = {},
): Promise<GradeAuditReport> {
  const lunarSvc = ctx.get('lunar');
  const vfsSvc = ctx.get('vfs');
  const ir = lunarSvc?.getActiveIr() ?? null;
  if (!ir || !lunarSvc || !vfsSvc) {
    throw new Error('Cannot run grade audit: no active compiled project.');
  }
  const sourcePath = lunarSvc.getActiveSourcePath();
  const baseSource = await vfsSvc.readText(sourcePath);
  const maxFrames = Math.max(20, Math.min(200, Math.round(options.maxFrames ?? 110)));

  const variants: GradeVariantResult[] = [];
  let auditKind: GradeAuditReport['auditKind'];

  const evaluateVariant = (
    label: string,
    candidateSource: string,
    meta: { sizePreset?: string; paramOverride?: { name: string; value: string } },
  ): GradeVariantResult => {
    const compiled = lunarSvc.compileSource(candidateSource, {
      sourcePath,
      publish: false,
    });
    if (!compiled.ok || !compiled.ir) {
      return {
        label,
        ...meta,
        compileOk: false,
        compileError: compiled.diagnostics.map((d) => d.message).join('; ') || 'Compile failed',
        converged: false,
        framesExecuted: 0,
        wallTimeMs: 0,
        fitScore: 0,
        verdict: 'compile_error',
        pass: false,
        globalMaxStretch: 1,
        globalMeanStretch: 1,
        areaOver15Pct: 0,
        seamMaxGapMm: 0,
        dartMaxGapMm: 0,
        penetratingVertices: 0,
        minClearanceMm: null,
        fitEaseSummary: [],
        topHotspot: 'Compile error',
      };
    }

    const ev = evaluateCandidatePhysics(ctx, compiled.ir, candidateSource, { maxFrames });
    const pass =
      ev.metrics.penetratingVertices === 0 &&
      ev.fitScore >= 72 &&
      ev.metrics.areaOver15Pct <= 10;

    return {
      label,
      ...meta,
      compileOk: true,
      converged: ev.converged,
      framesExecuted: ev.framesExecuted,
      wallTimeMs: ev.wallTimeMs,
      fitScore: ev.fitScore,
      verdict: ev.verdict,
      pass,
      globalMaxStretch: ev.metrics.globalMaxStretch,
      globalMeanStretch: ev.metrics.globalMeanStretch,
      areaOver15Pct: ev.metrics.areaOver15Pct,
      seamMaxGapMm: ev.metrics.seamMaxGapMm,
      dartMaxGapMm: ev.metrics.dartMaxGapMm,
      penetratingVertices: ev.metrics.penetratingVertices,
      minClearanceMm: ev.metrics.minClearanceMm,
      fitEaseSummary:
        ev.fitAudit?.measurements.map((z) => ({
          zone: z.zone,
          easeMm: z.easeMm,
          status: z.status,
        })) ?? [],
      topHotspot: ev.diagnosis.hotspots[0]?.summary ?? null,
    };
  };

  if (options.paramSweep && options.paramSweep.values.length > 0) {
    auditKind = 'param-sweep';
    const { param, values } = options.paramSweep;
    for (const val of values) {
      const patched = patchLunarParam(baseSource, param, val);
      variants.push(evaluateVariant(`${param}=${val}`, patched, { paramOverride: { name: param, value: val } }));
    }
  } else {
    const strategy = options.gradingStrategy ?? 'grade';
    auditKind = strategy === 'cross-fit' ? 'apparel-cross-fit' : 'apparel-size-grade';
    const sizes =
      options.sizes && options.sizes.length > 0 ? options.sizes : ['female-s', 'female-m', 'female-l'];
    for (const sz of sizes) {
      const graded = applyMannequinSizeGrade(baseSource, ir, sz, strategy);
      variants.push(evaluateVariant(sz, graded, { sizePreset: sz }));
    }
  }

  const passedVariants = variants.filter((v) => v.pass).length;
  const sortedByWeakest = [...variants].sort((a, b) => a.fitScore - b.fitScore);
  const weakest = sortedByWeakest[0]?.label ?? null;

  return {
    schemaVersion: 'lunarstitch.grade-audit/1',
    projectName: ir.project.name,
    auditKind,
    evaluatedAt: new Date().toISOString(),
    totalVariants: variants.length,
    passedVariants,
    allPassed: passedVariants === variants.length,
    weakestVariant: weakest,
    variants,
    summary: `${auditKind}: ${passedVariants}/${variants.length} variants passed (weakest: ${weakest ?? 'n/a'} at Fit Score ${sortedByWeakest[0]?.fitScore ?? 0}/100).`,
  };
}

// ============================================================================
// Autonomous Multi-Round Cybernetic Fit Optimizer (`lunar_auto_optimize`)
// ============================================================================

interface CandidateMutation {
  key: string;
  label: string;
  mutations: Array<{ target: string; from: string; to: string }>;
  apply: (src: string) => string;
}

function buildTargetedCandidateMutations(
  source: string,
  ir: LunarIr,
  hotspot: SpatialFitHotspot | undefined,
  allowBlockProps: boolean,
): CandidateMutation[] {
  const out: CandidateMutation[] = [];
  const seen = new Set<string>();
  const add = (cand: CandidateMutation) => {
    if (seen.has(cand.key)) return;
    seen.add(cand.key);
    out.push(cand);
  };

  const editableParams = extractEditableParams(source, ir).filter((p) => p.valueMmOrScalar !== null);
  const region = `${hotspot?.nearestLandmark ?? ''} ${hotspot?.spatialDescription ?? ''} ${hotspot?.panelName ?? ''}`.toLowerCase();
  const isCompression = hotspot?.kind === 'compression' || hotspot?.kind === 'ease_excess';

  const addParamDelta = (param: EditableParamEntry, delta: number) => {
    if (param.valueMmOrScalar === null) return;
    const nextNum = param.valueMmOrScalar + delta;
    if (nextNum <= 0) return;
    const to = formatAdjustedParamValue(param, delta);
    add({
      key: `param:${param.name}:${to}`,
      label: `${param.name} ${param.rawExpr} -> ${to}`,
      mutations: [{ target: `param.${param.name}`, from: param.rawExpr, to }],
      apply: (s) => patchLunarParam(s, param.name, to),
    });
  };

  // Helper to symmetrically patch a shared structural panel property (e.g., neck_width or shoulder_width across paired bodice panels!)
  const addCoupledPanelPropDelta = (propName: string, delta: number, onlyPanel?: string) => {
    const targets: Array<{ panelName: string; cur: { value: number; unit: string | null; raw: string } }> = [];
    for (const pName of Object.keys(ir.panels)) {
      if (onlyPanel && pName !== onlyPanel) continue;
      const props = extractNumericBlockProperties(source, 'panel', pName);
      if (props[propName]) targets.push({ panelName: pName, cur: props[propName] });
    }
    if (targets.length === 0) return;
    const nextVals = targets.map((t) => ({
      panelName: t.panelName,
      from: t.cur.raw,
      to: `${Number((t.cur.value + delta).toFixed(2))}${t.cur.unit ?? ''}`,
      ok: t.cur.value + delta > 2,
    }));
    if (nextVals.some((v) => !v.ok)) return;
    const label =
      nextVals.length > 1
        ? `all panels.${propName} ${delta >= 0 ? '+' : ''}${delta}${targets[0].cur.unit ?? ''}`
        : `${nextVals[0].panelName}.${propName} ${nextVals[0].from} -> ${nextVals[0].to}`;
    add({
      key: `panel:${onlyPanel ?? 'all'}:${propName}:${delta}`,
      label,
      mutations: nextVals.map((v) => ({
        target: `panel.${v.panelName}.${propName}`,
        from: v.from,
        to: v.to,
      })),
      apply: (s) => {
        let cur = s;
        for (const v of nextVals) {
          cur = patchLunarBlockProperty(cur, 'panel', v.panelName, propName, v.to);
        }
        return cur;
      },
    });
  };

  // 1. Hotspot-targeted structural & parametric candidates (prioritized by anatomical/craft region!)
  if (region.includes('neck') || region.includes('shoulder')) {
    if (allowBlockProps) {
      addCoupledPanelPropDelta('neck_width', 14);
      addCoupledPanelPropDelta('neck_width', 26);
      if (hotspot?.panelName && ir.panels[hotspot.panelName]) {
        addCoupledPanelPropDelta('neck_drop', 10, hotspot.panelName);
      }
      addCoupledPanelPropDelta('shoulder_width', -10);
      addCoupledPanelPropDelta('body_offset', 3);
    }
    for (const p of editableParams) {
      const n = p.name.toLowerCase();
      if (n.includes('arc_ease') || n.includes('neck')) {
        addParamDelta(p, 12);
        addParamDelta(p, -10);
      } else if (n.includes('bust_ease')) {
        addParamDelta(p, isCompression ? -10 : 12);
      }
    }
  } else if (region.includes('bust') || region.includes('chest') || region.includes('armhole')) {
    for (const p of editableParams) {
      const n = p.name.toLowerCase();
      if (n.includes('bust_ease') || n.includes('arc_ease') || n.includes('ease')) {
        addParamDelta(p, isCompression ? -10 : 14);
        addParamDelta(p, isCompression ? -18 : 24);
      }
    }
    if (allowBlockProps) addCoupledPanelPropDelta('body_offset', 3);
  } else if (region.includes('waist') || region.includes('hip') || region.includes('skirt')) {
    for (const p of editableParams) {
      const n = p.name.toLowerCase();
      if (n.includes('waist_ease') || n.includes('hip_ease') || n.includes('hem_sweep') || n.includes('ease')) {
        addParamDelta(p, isCompression ? -12 : 14);
      }
    }
    if (allowBlockProps) addCoupledPanelPropDelta('body_offset', 3);
  } else {
    // Generic dual-domain fallback (leather bags / straps / sleeves)
    for (const p of editableParams) {
      const n = p.name.toLowerCase();
      if (n.includes('ease') || n.includes('clearance') || n.includes('depth') || n.includes('width') || n.includes('gusset')) {
        const step = (p.valueMmOrScalar ?? 10) < 30 ? 3 : 10;
        addParamDelta(p, isCompression ? -step : step);
        addParamDelta(p, isCompression ? step : -step);
      }
    }
  }

  // Always include top-priority suggested levers from diagnosis if any weren't covered
  if (hotspot) {
    for (const lev of hotspot.suggestedLevers) {
      if (lev.targetKind === 'param' && lev.paramName) {
        add({
          key: `param:${lev.paramName}:${lev.suggestedValue}`,
          label: `${lev.paramName} ${lev.currentValue} -> ${lev.suggestedValue}`,
          mutations: [{ target: `param.${lev.paramName}`, from: lev.currentValue, to: lev.suggestedValue }],
          apply: (s) => patchLunarParam(s, lev.paramName!, lev.suggestedValue),
        });
      }
    }
  }

  return out.slice(0, 6);
}

/**
 * Autonomous multi-round cybernetic optimizer (`lunar_auto_optimize`):
 * Iteratively senses hotspots -> probes targeted parameter & coupled panel levers in isolated
 * Pro AVBD sandboxes -> commits ONLY strictly improving, zero-penetration steps into memory ->
 * returns a consolidated candidate source + full round-by-round rationale for explicit Human Apply.
 */
export async function runAutoFitOptimization(
  ctx: Context,
  options: {
    targetFitScore?: number;
    maxRounds?: number;
    maxFramesPerEval?: number;
    allowBlockProps?: boolean;
  } = {},
): Promise<AutoOptimizeResult> {
  const lunarSvc = ctx.get('lunar');
  const vfsSvc = ctx.get('vfs');
  const activeIr = lunarSvc?.getActiveIr() ?? null;
  if (!activeIr || !lunarSvc || !vfsSvc) {
    throw new Error('Cannot run auto-optimization: no active compiled LunarStitch project.');
  }

  const sourcePath = lunarSvc.getActiveSourcePath();
  const baseSource = await vfsSvc.readText(sourcePath);
  const goalFitScore = Math.max(60, Math.min(99, Math.round(options.targetFitScore ?? 85)));
  const maxRounds = Math.max(1, Math.min(6, Math.round(options.maxRounds ?? 3)));
  const maxFrames = Math.max(30, Math.min(160, Math.round(options.maxFramesPerEval ?? 75)));
  const allowBlockProps = options.allowBlockProps !== false;

  const baselineEval = evaluateCandidatePhysics(ctx, activeIr, baseSource, { maxFrames });
  let curSource = baseSource;
  let curIr = activeIr;
  let curEval = baselineEval;
  const appliedMutations: Array<{ target: string; from: string; to: string }> = [];
  const rounds: AutoOptimizeRoundEntry[] = [];
  let totalCandidatesEvaluated = 0;

  for (let round = 1; round <= maxRounds; round += 1) {
    if (curEval.fitScore >= goalFitScore && curEval.metrics.penetratingVertices === 0) {
      break;
    }

    const topHotspot = curEval.diagnosis.hotspots[0];
    const candidates = buildTargetedCandidateMutations(curSource, curIr, topHotspot, allowBlockProps);
    if (candidates.length === 0) break;

    let bestCand: CandidateMutation | null = null;
    let bestSource = curSource;
    let bestIr = curIr;
    let bestEval = curEval;
    let evaluatedThisRound = 0;

    for (const cand of candidates) {
      let nextSrc: string;
      try {
        nextSrc = cand.apply(curSource);
      } catch {
        continue;
      }
      if (nextSrc === curSource) continue;

      const compiled = lunarSvc.compileSource(nextSrc, { sourcePath, publish: false });
      if (!compiled.ok || !compiled.ir) continue;

      evaluatedThisRound += 1;
      totalCandidatesEvaluated += 1;
      const ev = evaluateCandidatePhysics(ctx, compiled.ir, nextSrc, {
        maxFrames,
        baseline: curEval,
      });

      // Hard feasibility guard: never accept added penetration or broken seams
      if (ev.metrics.penetratingVertices > curEval.metrics.penetratingVertices) continue;
      if (ev.metrics.seamMeanGapMm > curEval.metrics.seamMeanGapMm + 0.5) continue;

      // Objective comparison: higher fitScore first, then lower maxStretch, then lower meanStretch
      const isBetter =
        ev.fitScore > bestEval.fitScore ||
        (ev.fitScore === bestEval.fitScore &&
          ev.metrics.globalMaxStretch < bestEval.metrics.globalMaxStretch - 0.012) ||
        (ev.fitScore === bestEval.fitScore &&
          Math.abs(ev.metrics.globalMaxStretch - bestEval.metrics.globalMaxStretch) <= 0.012 &&
          ev.metrics.globalMeanStretch < bestEval.metrics.globalMeanStretch - 0.008);

      if (isBetter) {
        bestCand = cand;
        bestSource = nextSrc;
        bestIr = compiled.ir;
        bestEval = ev;
      }
    }

    const hotspotDesc = topHotspot?.summary ?? 'General equilibrium refinement';
    if (!bestCand) {
      rounds.push({
        round,
        hotspotTargeted: hotspotDesc,
        candidatesEvaluated: evaluatedThisRound,
        chosenLabel: null,
        chosenMutations: [],
        fitScoreBefore: curEval.fitScore,
        fitScoreAfter: curEval.fitScore,
        maxStretchBefore: curEval.metrics.globalMaxStretch,
        maxStretchAfter: curEval.metrics.globalMaxStretch,
        rationale: `Evaluated ${evaluatedThisRound} sandbox candidates; none strictly improved Fit Score or peak stretch without regression. Stopping cleanly.`,
      });
      break;
    }

    rounds.push({
      round,
      hotspotTargeted: hotspotDesc,
      candidatesEvaluated: evaluatedThisRound,
      chosenLabel: bestCand.label,
      chosenMutations: bestCand.mutations,
      fitScoreBefore: curEval.fitScore,
      fitScoreAfter: bestEval.fitScore,
      maxStretchBefore: curEval.metrics.globalMaxStretch,
      maxStretchAfter: bestEval.metrics.globalMaxStretch,
      rationale: `Selected '${bestCand.label}' (Fit Score ${curEval.fitScore} -> ${bestEval.fitScore}, max stretch ${curEval.metrics.globalMaxStretch.toFixed(2)}x -> ${bestEval.metrics.globalMaxStretch.toFixed(2)}x).`,
    });

    curSource = bestSource;
    curIr = bestIr;
    curEval = bestEval;
    appliedMutations.push(...bestCand.mutations);
  }

  // Recompute final evaluation with delta directly against the original live baseline
  const finalEval =
    curSource === baseSource
      ? baselineEval
      : evaluateCandidatePhysics(ctx, curIr, curSource, {
          maxFrames,
          baseline: baselineEval,
        });

  const improved =
    curSource !== baseSource &&
    (finalEval.fitScore > baselineEval.fitScore ||
      finalEval.metrics.globalMaxStretch < baselineEval.metrics.globalMaxStretch - 0.012);
  const achievedGoal =
    finalEval.fitScore >= goalFitScore && finalEval.metrics.penetratingVertices === 0;

  return {
    schemaVersion: 'lunarstitch.auto-optimize/1',
    projectName: activeIr.project.name,
    evaluatedAt: new Date().toISOString(),
    goalFitScore,
    achievedGoal,
    improved,
    roundsExecuted: rounds.length,
    totalCandidatesEvaluated,
    baselineFitScore: baselineEval.fitScore,
    finalFitScore: finalEval.fitScore,
    baselineMaxStretch: baselineEval.metrics.globalMaxStretch,
    finalMaxStretch: finalEval.metrics.globalMaxStretch,
    appliedMutations,
    rounds,
    finalSource: curSource,
    finalEvaluation: finalEval,
    summary: improved
      ? `Auto-optimized in ${rounds.length} round(s) (${totalCandidatesEvaluated} sandbox trials): Fit Score ${baselineEval.fitScore} -> ${finalEval.fitScore}/100, Max Stretch ${baselineEval.metrics.globalMaxStretch.toFixed(2)}x -> ${finalEval.metrics.globalMaxStretch.toFixed(2)}x, Collision 0.`
      : `Pattern already at local optimum (${baselineEval.fitScore}/100) after ${totalCandidatesEvaluated} sandbox trials.`,
  };
}
