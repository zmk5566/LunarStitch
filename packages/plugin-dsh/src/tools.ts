import type { Context } from '@deepseek-ai/cordis';
import { boundsOfPointSets, type CompileResult, type LunarIr } from '@lunarstitch/core';
import {
  BUILTIN_ORNAMENT_CATALOG,
  type BuiltinOrnamentId,
  type OrnamentFinish,
  type OrnamentMountKind,
} from '@lunarstitch/plugin-embellishment';
import {
  buildCandidateFabricationManifest,
  buildFabricationManifest,
  compareFabricationManifests,
  type FabricationManifest,
  type FabricationManifestDiff,
} from '@lunarstitch/plugin-fabrication';
import {
  setAnchorNodePosition,
  setDartGeometryEdit,
  setSegmentHandlePosition,
} from '@lunarstitch/plugin-pattern-editor';
import {
  canRectFitInMat,
  computeOrientedRectScarAvoidanceShift,
  CUTTING_MAT_PRESETS,
  doesOrientedRectOverlapCircle,
  type ProjectorContrastTheme,
} from '@lunarstitch/plugin-projector';
import { VirtualComputedMount, type VfsDiffEntry, type VfsOverlayBranch } from '@lunarstitch/vfs';
import {
  diagnoseFitAndStrain,
  evaluateCandidatePhysics,
  renderMultiViewSnapshots,
  runAutoFitOptimization,
  runGradingOrSweepAudit,
  type AutoOptimizeResult,
  type CyberneticFitDiagnosis,
  type DecisionTraceEntry,
  type GradeAuditReport,
  type HostVisualCaptureProvider,
  type MultiViewRenderBundle,
  type SandboxedPhysicsEvaluation,
  type SnapshotRenderMode,
  type SnapshotViewName,
} from './cybernetic.ts';
import {
  forkMaterialForPanelIfShared,
  patchLunarBlockProperty,
  patchLunarParam,
} from './source-patcher.ts';

export interface GuardedProposal {
  id: string;
  summary: string;
  targetPath: string;
  baseRevision: string;
  baseDependencySignature?: string;
  createdAt: string;
  status: 'pending' | 'applied' | 'discarded';
  compile: {
    ok: boolean;
    sourceHash: string;
    diagnostics: CompileResult['diagnostics'];
    panelCount: number;
    seamCount: number;
    cutAreaMm2: number;
    holesTotal: number;
  };
  physicsEvaluation?: SandboxedPhysicsEvaluation;
  evaluatedDependencySignature?: string;
  optimizationRounds?: AutoOptimizeResult['rounds'];
  candidateManifest?: FabricationManifest;
  manifestDiff?: FabricationManifestDiff;
  diff: VfsDiffEntry[];
}

export interface ProposeEditInput {
  path?: string;
  summary: string;
  /** Full replacement content, targeted search/replace, or pure transform over the forked overlay text. */
  content?: string;
  search?: string;
  replace?: string;
  transformContent?: (currentText: string) => string;
  /** When true, immediately runs sandboxed What-If Pro AVBD physics vs live baseline. */
  evaluatePhysics?: boolean;
  maxFrames?: number;
}

export interface ProposeParamPatchInput {
  path?: string;
  summary?: string;
  /** Top-level `param <name> = <value>;` target (mutually exclusive with blockType/blockName). */
  paramName?: string;
  /** Typed block target (`material`, `panel`, `mannequin`, `dart`, `seam`, `form`, etc.). */
  blockType?: string;
  blockName?: string;
  propertyName?: string;
  /** Formatted `.lunar` literal value (e.g. `"64mm"`, `"female-l"`, `"#2C4268"`), or `null` to delete block prop. */
  value: string | null;
  evaluatePhysics?: boolean;
  maxFrames?: number;
}

export interface CyberneticWorkspaceArtifacts {
  lastDiagnosis: CyberneticFitDiagnosis | null;
  lastGradeAudit: GradeAuditReport | null;
  lastRenderBundle: MultiViewRenderBundle | null;
  lastOptimization: Omit<AutoOptimizeResult, 'finalSource'> | null;
  decisionTrace: DecisionTraceEntry[];
  renderedViewFiles: Record<string, string>;
}

/**
 * Guarded Agent transaction & cybernetic feedback manager backed directly by
 * VFS Copy-on-Write Overlays (`ctx.vfs.fork`).
 *
 * - Agent edits only mutate an isolated VFS overlay branch.
 * - Compilation AND optional What-If Pro AVBD physics run strictly in memory against
 *   the overlay candidate without touching live `/src`, `/scene`, or `/physics`.
 * - Apply is strictly an explicit human/host action that verifies `baseRevision`
 *   to reject stale proposals before committing the overlay.
 */
export class GuardedProposalManager {
  private readonly ctx: Context;
  private readonly overlays = new Map<string, VfsOverlayBranch>();
  private readonly candidateCompiled = new Map<string, { ir: LunarIr; sourceText: string }>();
  private readonly records = new Map<string, GuardedProposal>();
  private readonly approvalTokens = new Map<string, { token: string; dependencySignature: string }>();
  private readonly hostDirectWriteTokens = new Set<string>();
  private readonly inFlightApplyIds = new Set<string>();
  private baselineCache: { sourceHash: string; eval: SandboxedPhysicsEvaluation } | null = null;
  private hostVisualCapture: HostVisualCaptureProvider | null = null;
  private requireHumanApprovalToken = false;
  private projectEpoch = 0;
  private counter = 0;

  readonly artifacts: CyberneticWorkspaceArtifacts = {
    lastDiagnosis: null,
    lastGradeAudit: null,
    lastRenderBundle: null,
    lastOptimization: null,
    decisionTrace: [],
    renderedViewFiles: {},
  };

  private recordDecision(entry: Omit<DecisionTraceEntry, 'seq' | 'timestamp'>): void {
    this.artifacts.decisionTrace.push({
      seq: this.artifacts.decisionTrace.length + 1,
      timestamp: new Date().toISOString(),
      ...entry,
    });
  }

  private cyberneticMounted = false;

  constructor(ctx: Context) {
    this.ctx = ctx;
    this.ensureCyberneticMount();

    ctx.on('lunar/compiled', () => {
      this.baselineCache = null;
      this.ensureCyberneticMount();
    });
  }

  ensureCyberneticMount(): void {
    if (this.cyberneticMounted) return;
    const vfs = this.ctx.get('vfs');
    if (!vfs) return;
    if (!vfs.listMounts().some((m) => m.prefix === '/cybernetic')) {
      vfs.mount(
        '/cybernetic',
        new VirtualComputedMount(() => {
          const files: Record<string, string> = {
            'proposals.json': JSON.stringify(this.list(), null, 2) + '\n',
            'decision-trace.json':
              JSON.stringify(
                {
                  schemaVersion: 'lunarstitch.decision-trace/1',
                  totalEvents: this.artifacts.decisionTrace.length,
                  events: this.artifacts.decisionTrace,
                },
                null,
                2,
              ) + '\n',
          };
          if (this.artifacts.lastDiagnosis) {
            files['fit-diagnosis.json'] = JSON.stringify(this.artifacts.lastDiagnosis, null, 2) + '\n';
          }
          if (this.artifacts.lastGradeAudit) {
            files['grade-audit.json'] = JSON.stringify(this.artifacts.lastGradeAudit, null, 2) + '\n';
          }
          if (this.artifacts.lastOptimization) {
            files['optimization-log.json'] =
              JSON.stringify(this.artifacts.lastOptimization, null, 2) + '\n';
          }
          for (const [relPath, content] of Object.entries(this.artifacts.renderedViewFiles)) {
            files[relPath] = content;
          }
          return files;
        }),
        this.ctx,
      );
    }
    this.cyberneticMounted = true;
  }

  private get vfs() {
    const s = this.ctx.get('vfs');
    if (!s) throw new Error('VfsService is not active');
    return s;
  }

  private get lunar() {
    const s = this.ctx.get('lunar');
    if (!s) throw new Error('LunarService is not active');
    return s;
  }

  setHostVisualCapture(provider: HostVisualCaptureProvider | null): void {
    this.hostVisualCapture = provider;
  }

  getHostVisualCapture(): HostVisualCaptureProvider | null {
    return this.hostVisualCapture;
  }

  setRequireHumanApprovalToken(enabled: boolean): void {
    this.requireHumanApprovalToken = enabled;
  }

  isHumanApprovalTokenRequired(): boolean {
    return this.requireHumanApprovalToken;
  }

  /**
   * Issues a single-use human approval token bound to BOTH the pending proposal AND the
   * current dependency signature (draft + projector layout + active plugins).
   * Intended strictly for UI / human host confirmation boundaries, never exposed to agent tool output.
   */
  issueHumanApprovalToken(proposalId: string): string {
    const record = this.records.get(proposalId);
    if (!record || record.status !== 'pending') {
      throw new Error(`Proposal '${proposalId}' is not pending`);
    }
    const token = `human-approve:${proposalId}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 10)}`;
    this.approvalTokens.set(proposalId, {
      token,
      dependencySignature: this.computeDependencySignature(),
    });
    return token;
  }

  /**
   * Issues a single-use host authorization token for direct-write operations (`load_project`,
   * `set_material`, `write_project`) when strict human approval gating is enabled.
   * Agents cannot self-report approval; only the host controller may issue this token.
   */
  issueHostDirectWriteToken(): string {
    const token = `host-direct:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 10)}`;
    this.hostDirectWriteTokens.add(token);
    return token;
  }

  consumeHostDirectWriteToken(token: unknown): boolean {
    if (typeof token !== 'string' || !this.hostDirectWriteTokens.has(token)) {
      return false;
    }
    this.hostDirectWriteTokens.delete(token);
    return true;
  }

  getProjectEpoch(): number {
    return this.projectEpoch;
  }

  /**
   * Invalidates outstanding host direct-write tokens and advances the project epoch
   * without erasing prior applied proposal audit records (used on project reload).
   */
  invalidateDirectWriteTokens(): void {
    this.projectEpoch += 1;
    this.hostDirectWriteTokens.clear();
    this.approvalTokens.clear();
    this.baselineCache = null;
  }

  private computeDependencySignature(): string {
    const patternEditor = this.ctx.get('patternEditor');
    const projector = this.ctx.get('projector');
    const mannequin = this.ctx.get('mannequin');
    const mesher = this.ctx.get('mesher');
    const embellishment = this.ctx.get('embellishment' as never) as
      | { getStateSignature?: () => string; getStateVersion?: () => number }
      | undefined;
    const draftSig = patternEditor
      ? (patternEditor.getStateSignature?.() ?? String(patternEditor.getStateVersion()))
      : 'none';
    const projSig = projector
      ? (projector.getStateSignature?.() ?? String(projector.getStateVersion()))
      : 'none';
    const mannequinSig = mannequin
      ? (mannequin.getStateSignature?.() ??
        `m${mannequin.getStateVersion?.() ?? 0}:${mannequin.getSupportFormModeOverride?.() ?? 'auto'}:${mannequin.getBagArrangement()}:${mannequin.getStrapPostureOverride?.() ?? 'auto'}`)
      : 'none';
    const mesherSig = mesher
      ? (mesher.getStateSignature?.() ?? `mesh${mesher.getStateVersion?.() ?? 0}`)
      : 'none';
    const embSig = embellishment
      ? (embellishment.getStateSignature?.() ?? `emb${embellishment.getStateVersion?.() ?? 0}`)
      : 'none';
    const caps = this.lunar.listCapabilities();
    const blockSig = caps.customBlocks
      .map((b) => `${b.domain}:${b.type}`)
      .sort()
      .join(',');
    const seamSig = [...caps.seamTypes].sort().join(',');
    const shapeSig = [...caps.shapes].sort().join(',');
    return `draft=${draftSig}|proj=${projSig}|mannequin=${mannequinSig}|mesher=${mesherSig}|emb=${embSig}|blocks=${blockSig}|seams=${seamSig}|shapes=${shapeSig}`;
  }

  private getOrComputeBaselineSync(
    activeIr: LunarIr,
    activeSource: string,
    maxFrames: number,
  ): SandboxedPhysicsEvaluation {
    const draftSig =
      this.ctx.get('patternEditor')?.getStateSignature?.() ??
      String(this.ctx.get('patternEditor')?.getStateVersion() ?? 0);
    const mannequinSvc = this.ctx.get('mannequin');
    const mannequinSig =
      mannequinSvc?.getStateSignature?.() ?? String(mannequinSvc?.getStateVersion?.() ?? 0);
    const mesherSvc = this.ctx.get('mesher');
    const mesherSig =
      mesherSvc?.getStateSignature?.() ?? String(mesherSvc?.getStateVersion?.() ?? 0);
    const embSvc = this.ctx.get('embellishment' as never) as
      | { getStateSignature?: () => string; getStateVersion?: () => number }
      | undefined;
    const embSig = embSvc?.getStateSignature?.() ?? String(embSvc?.getStateVersion?.() ?? 0);
    const supportFormMode = mannequinSvc?.getSupportFormMode() ?? 'off';
    const strapPosture = mannequinSvc?.getStrapPosture() ?? 'rest';
    const sourceHash =
      `${activeIr.project.name}:${this.vfs.revision}:d${draftSig}:mq${mannequinSig}:ms${mesherSig}:em${embSig}:` +
      `sfm${supportFormMode}:sp${strapPosture}:f${maxFrames}`;
    if (this.baselineCache && this.baselineCache.sourceHash === sourceHash) {
      return this.baselineCache.eval;
    }
    const baselineEval = evaluateCandidatePhysics(this.ctx, activeIr, activeSource, { maxFrames });
    this.baselineCache = { sourceHash, eval: baselineEval };
    return baselineEval;
  }

  async propose(input: ProposeEditInput): Promise<GuardedProposal> {
    const targetPath = input.path ?? this.lunar.getActiveSourcePath();
    this.counter += 1;
    const id = `proposal-${this.counter}`;
    const overlay = this.vfs.fork(id);
    const baseDependencySignature = this.computeDependencySignature();

    let nextText: string;
    if (input.transformContent) {
      try {
        const current = await overlay.readText(targetPath);
        nextText = input.transformContent(current);
      } catch (err) {
        overlay.discard();
        throw err;
      }
    } else if (input.content !== undefined) {
      nextText = input.content;
    } else if (input.search !== undefined && input.replace !== undefined) {
      const current = await overlay.readText(targetPath);
      if (!current.includes(input.search)) {
        overlay.discard();
        throw new Error(`Search text not found in '${targetPath}'`);
      }
      nextText = current.replace(input.search, input.replace);
    } else {
      overlay.discard();
      throw new Error('Provide either content, transformContent, or (search + replace)');
    }

    await overlay.writeText(targetPath, nextText);
    const diff = await overlay.diff();
    const compiled = this.lunar.compileSource(nextText, {
      sourcePath: targetPath,
      publish: false,
    });

    let candidateManifest: FabricationManifest | undefined;
    let manifestDiff: FabricationManifestDiff | undefined;
    if (compiled.ok && compiled.ir) {
      candidateManifest = buildCandidateFabricationManifest(this.ctx, compiled.ir, compiled.sourceHash);
      const liveIr = this.lunar.getActiveIr();
      if (liveIr) {
        const liveManifest = buildFabricationManifest(this.ctx, liveIr);
        manifestDiff = compareFabricationManifests(liveManifest, candidateManifest);
      }
    }

    const proposal: GuardedProposal = {
      id,
      summary: input.summary,
      targetPath,
      baseRevision: overlay.baseRevision,
      baseDependencySignature,
      createdAt: new Date().toISOString(),
      status: 'pending',
      compile: {
        ok: compiled.ok,
        sourceHash: compiled.sourceHash,
        diagnostics: compiled.diagnostics,
        panelCount: compiled.ir ? Object.keys(compiled.ir.panels).length : 0,
        seamCount: compiled.ir ? Object.keys(compiled.ir.seams).length : 0,
        cutAreaMm2: compiled.ir?.bom.cutAreaMm2 ?? 0,
        holesTotal: compiled.ir?.bom.holesTotal ?? 0,
      },
      ...(candidateManifest ? { candidateManifest } : {}),
      ...(manifestDiff ? { manifestDiff } : {}),
      diff,
    };

    if (!compiled.ok || !compiled.ir || diff.length === 0) {
      overlay.discard();
      proposal.status = 'discarded';
    } else {
      this.overlays.set(id, overlay);
      this.candidateCompiled.set(id, { ir: compiled.ir, sourceText: nextText });
    }
    this.records.set(id, proposal);
    this.recordDecision({
      actor: 'agent',
      action: 'propose_edit',
      proposalId: id,
      summary: `${proposal.summary} (${proposal.status})`,
    });

    if (input.evaluatePhysics && proposal.status === 'pending') {
      await this.evaluatePhysics(id, { maxFrames: input.maxFrames });
    }
    return proposal;
  }

  /**
   * Semantic parameter/property actuator (`lunar_patch_param`):
   * patches a top-level `param` or a typed block property with syntax validation
   * inside an isolated CoW Overlay (forked BEFORE reading source to eliminate TOCTOU races),
   * optionally running What-If Pro AVBD physics.
   */
  async proposeParamPatch(input: ProposeParamPatchInput): Promise<GuardedProposal> {
    const targetPath = input.path ?? this.lunar.getActiveSourcePath();
    let defaultSummary: string;
    let transformContent: (current: string) => string;

    if (input.paramName) {
      if (input.value === null) {
        throw new Error(`Top-level param '${input.paramName}' cannot be set to null.`);
      }
      const paramName = input.paramName;
      const value = input.value;
      defaultSummary = `Set param ${paramName} = ${value}`;
      transformContent = (current) => patchLunarParam(current, paramName, value);
    } else if (input.blockType && input.blockName && input.propertyName) {
      const blockType = input.blockType;
      const blockName = input.blockName;
      const propertyName = input.propertyName;
      const value = input.value;
      defaultSummary =
        value === null
          ? `Remove ${blockType} ${blockName}.${propertyName}`
          : `Set ${blockType} ${blockName}.${propertyName} = ${value}`;
      transformContent = (current) =>
        patchLunarBlockProperty(current, blockType, blockName, propertyName, value);
    } else {
      throw new Error(
        'Provide either paramName + value, OR (blockType + blockName + propertyName + value).',
      );
    }

    return this.propose({
      path: targetPath,
      summary: input.summary ?? defaultSummary,
      transformContent,
      evaluatePhysics: input.evaluatePhysics,
      maxFrames: input.maxFrames,
    });
  }

  /**
   * Runs full sandboxed What-If Pro AVBD physics on a pending overlay proposal and
   * computes exact Before -> After deltas against the live baseline WITHOUT touching `/src`.
   */
  async evaluatePhysics(
    id: string,
    options: { maxFrames?: number } = {},
  ): Promise<SandboxedPhysicsEvaluation> {
    const record = this.records.get(id);
    const candidate = this.candidateCompiled.get(id);
    if (!record || !candidate || record.status !== 'pending') {
      throw new Error(`Proposal '${id}' is not pending or has no compiled candidate IR.`);
    }
    const maxFrames = Math.max(20, Math.min(240, Math.round(options.maxFrames ?? 120)));
    // Perform all async VFS reads FIRST so baseline & candidate physics execute strictly
    // synchronously in the same microtask against an identical frozen mannequin/scene state!
    const activePath = this.lunar.getActiveSourcePath();
    const activeSource = (await this.vfs.exists(activePath))
      ? await this.vfs.readText(activePath)
      : '';
    if (this.records.get(id) !== record || record.status !== 'pending') {
      throw new Error(`Proposal '${id}' is no longer pending.`);
    }
    const activeIr = this.lunar.getActiveIr();
    const baseline = activeIr ? this.getOrComputeBaselineSync(activeIr, activeSource, maxFrames) : null;
    const evaluation = evaluateCandidatePhysics(this.ctx, candidate.ir, candidate.sourceText, {
      maxFrames,
      baseline,
    });
    record.physicsEvaluation = evaluation;
    record.evaluatedDependencySignature = this.computeDependencySignature();
    this.recordDecision({
      actor: 'system',
      action: 'evaluate_what_if',
      proposalId: id,
      fitScoreBefore: baseline?.fitScore,
      fitScoreAfter: evaluation.fitScore,
      verdict: evaluation.deltaFromBaseline?.verdict ?? evaluation.verdict,
      summary: evaluation.deltaFromBaseline?.summary ?? `Fit Score ${evaluation.fitScore}/100`,
    });
    return evaluation;
  }

  /**
   * Autonomous multi-round cybernetic optimizer (`lunar_auto_optimize`):
   * searches parameter & coupled panel levers in isolated Pro AVBD sandboxes and,
   * when an improvement is verified, emits ONE clean Guarded Proposal with full
   * round-by-round rationale & Before -> After evidence for explicit Human Apply.
   */
  async autoOptimize(
    options: {
      targetFitScore?: number;
      maxRounds?: number;
      maxFramesPerEval?: number;
      allowBlockProps?: boolean;
      actor?: 'designer' | 'agent';
    } = {},
  ): Promise<{
    optimization: Omit<AutoOptimizeResult, 'finalSource'>;
    proposal: GuardedProposal | null;
  }> {
    this.ensureCyberneticMount();
    const optStartDepSig = this.computeDependencySignature();
    const result = await runAutoFitOptimization(this.ctx, options);
    const { finalSource, ...summaryReport } = result;
    this.artifacts.lastOptimization = summaryReport;

    let proposal: GuardedProposal | null = null;
    if (result.improved) {
      const mutationList = result.appliedMutations.map((m) => `${m.target}: ${m.from} -> ${m.to}`).join('; ');
      proposal = await this.propose({
        summary: `Auto-Refine (${result.baselineFitScore} -> ${result.finalFitScore}/100): ${mutationList}`,
        content: finalSource,
        evaluatePhysics: false,
      });
      if (proposal.status === 'pending') {
        proposal.physicsEvaluation = result.finalEvaluation;
        // Stamp the dependency signature from when optimization ran so any mid-run or post-run
        // mannequin/mesher/ornament/draft change invalidates the stale optimization score!
        proposal.evaluatedDependencySignature = optStartDepSig;
        proposal.optimizationRounds = result.rounds;
      }
    }

    this.recordDecision({
      actor: options.actor ?? 'agent',
      action: 'auto_optimize',
      proposalId: proposal?.id,
      fitScoreBefore: result.baselineFitScore,
      fitScoreAfter: result.finalFitScore,
      verdict: result.improved ? 'improved' : 'neutral',
      summary: result.summary,
    });

    return { optimization: summaryReport, proposal };
  }

  /**
   * Runs landmark-grounded cybernetic fit diagnostics on the active scene.
   * When `ensureSimulated` is true (default), settles Pro equilibrium if no physics
   * snapshot exists yet so diagnostics reflect real physical drape rather than pre-wrap.
   */
  async diagnoseActiveFit(options: {
    ensureSimulated?: boolean;
    maxFrames?: number;
  } = {}): Promise<CyberneticFitDiagnosis> {
    const ir = this.lunar.getActiveIr();
    if (!ir) {
      throw new Error('Cannot diagnose fit: no active compiled LunarStitch project.');
    }
    const physicsSvc = this.ctx.get('physics');
    const mannequinSvc = this.ctx.get('mannequin');
    const ensureSimulated = options.ensureSimulated ?? true;

    let snap = physicsSvc?.getLastSnapshot() ?? null;
    if (!snap && ensureSimulated && physicsSvc) {
      const solved = physicsSvc.solveProEquilibrium({ maxFrames: options.maxFrames ?? 120 });
      snap = solved?.snapshot ?? null;
    }

    const sourcePath = this.lunar.getActiveSourcePath();
    const sourceText = (await this.vfs.exists(sourcePath))
      ? await this.vfs.readText(sourcePath)
      : '';
    const mannequin = mannequinSvc?.getPrimaryMannequin() ?? null;
    const arrangementMode = mannequinSvc?.getArrangementMode() ?? 'flat-sheet';
    const panelMeshes = snap ? snap.panelMeshes : (mannequinSvc?.getPanelMeshes() ?? []);
    const strainFields = snap ? snap.strainFields : (mannequinSvc?.getStrainFields() ?? {});
    const strainAudit =
      snap?.strainAudit ??
      mannequinSvc?.getStrainAudit() ?? {
        schemaVersion: 'lunarstitch.strain-audit/1',
        mode: 'pre-wrap-non-physical' as const,
        globalMaxStretch: 1,
        globalMinStretch: 1,
        globalMeanStretch: 1,
        globalFractionOver15Pct: 0,
        panels: [],
        note: 'No strain data.',
      };
    const collisionAudit = snap?.collisionAudit ?? mannequinSvc?.getCollisionAudit() ?? null;
    const fitAudit = mannequinSvc?.getFitAudit() ?? null;
    const stageASeamAudit = mannequinSvc?.getSeamAudit() ?? null;
    const seamGapSummary = snap?.seamGapSummary ?? {
      meanGapMm: stageASeamAudit?.globalMeanGapMm ?? 0,
      maxGapMm: stageASeamAudit?.globalMaxGapMm ?? 0,
      perSeam:
        stageASeamAudit?.seams.map((s) => ({
          seamName: s.seamName,
          meanGapMm: s.meanGapMm,
          maxGapMm: s.maxGapMm,
        })) ?? [],
    };
    const dartGapSummary = snap?.dartGapSummary ?? { dartCount: 0, meanGapMm: 0, maxGapMm: 0 };

    const diagnosis = diagnoseFitAndStrain({
      ir,
      sourceText,
      arrangementMode,
      sourceState: snap ? 'physics-settled' : 'pre-wrap',
      mannequin,
      panelMeshes,
      strainFields,
      strainAudit,
      collisionAudit,
      fitAudit,
      seamGapSummary,
      dartGapSummary,
    });
    this.artifacts.lastDiagnosis = diagnosis;
    this.recordDecision({
      actor: 'system',
      action: 'diagnose_fit',
      fitScoreAfter: diagnosis.fitScore,
      verdict: diagnosis.verdict,
      summary: diagnosis.summary,
    });
    return diagnosis;
  }

  /**
   * Renders multi-angle visual views and mounts them into `/cybernetic/views/*`.
   */
  async renderViews(options: {
    views?: SnapshotViewName[];
    mode?: SnapshotRenderMode;
    width?: number;
    height?: number;
    annotateHotspots?: boolean;
    preferHostWebgl?: boolean;
  } = {}): Promise<MultiViewRenderBundle> {
    const hotspots =
      options.annotateHotspots !== false
        ? (this.artifacts.lastDiagnosis?.hotspots ??
            (await this.diagnoseActiveFit({ ensureSimulated: false })).hotspots)
        : [];
    const bundle = await renderMultiViewSnapshots({
      ctx: this.ctx,
      views: options.views,
      mode: options.mode,
      width: options.width,
      height: options.height,
      preferHostWebgl: options.preferHostWebgl,
      hostCapture: this.hostVisualCapture,
      hotspots,
    });

    for (const item of bundle.views) {
      if (item.format === 'svg' && item.view !== '2d-pattern') {
        const rel = `views/${item.view.replace('/', '-')}-${item.mode}.svg`;
        this.artifacts.renderedViewFiles[rel] = item.content;
        item.vfsPath = `/cybernetic/${rel}`;
      }
    }
    this.artifacts.lastRenderBundle = bundle;
    return bundle;
  }

  /**
   * Runs multi-size ASTM grading or arbitrary parametric sweep audit and persists `/cybernetic/grade-audit.json`.
   */
  async runGradeAudit(options: {
    sizes?: string[];
    gradingStrategy?: 'grade' | 'cross-fit';
    paramSweep?: { param: string; values: string[] };
    maxFrames?: number;
  } = {}): Promise<GradeAuditReport> {
    const report = await runGradingOrSweepAudit(this.ctx, options);
    this.artifacts.lastGradeAudit = report;
    this.recordDecision({
      actor: 'system',
      action: 'grade_audit',
      verdict: report.allPassed ? 'pass' : 'needs_adjustment',
      summary: report.summary,
    });
    return report;
  }

  list(): GuardedProposal[] {
    return [...this.records.values()];
  }

  resetForProjectSwitch(): void {
    this.projectEpoch += 1;
    for (const overlay of this.overlays.values()) {
      overlay.discard();
    }
    this.overlays.clear();
    this.candidateCompiled.clear();
    this.approvalTokens.clear();
    this.hostDirectWriteTokens.clear();
    this.records.clear();
    this.baselineCache = null;
    this.artifacts.lastDiagnosis = null;
    this.artifacts.lastGradeAudit = null;
    this.artifacts.lastRenderBundle = null;
    this.artifacts.lastOptimization = null;
    this.artifacts.renderedViewFiles = {};
  }

  get(id: string): GuardedProposal | undefined {
    return this.records.get(id);
  }

  async apply(
    id: string,
    options: {
      actor?: 'designer' | 'agent';
      approvalToken?: string;
      onCommitted?: (info: { before: string; after: string; proposal: GuardedProposal }) => void;
    } = {},
  ): Promise<{ proposal: GuardedProposal; diff: VfsDiffEntry[] }> {
    const applyEpoch = this.projectEpoch;
    const preRecord = this.records.get(id);
    if (!preRecord || preRecord.status !== 'pending') {
      throw new Error(`Proposal '${id}' is not pending`);
    }
    if (this.inFlightApplyIds.has(id)) {
      throw new Error(`Proposal '${id}' is already being applied`);
    }
    this.inFlightApplyIds.add(id);
    try {
      return await this.vfs.runExclusiveCommit(async () => {
        if (this.projectEpoch !== applyEpoch) {
          throw new Error(`Proposal '${id}' aborted: project switched or reset before commit.`);
        }
        const record = this.records.get(id);
        const overlay = this.overlays.get(id);
        const candidate = this.candidateCompiled.get(id);
        if (!record || !overlay || !candidate || record.status !== 'pending' || overlay.isClosed) {
          throw new Error(`Proposal '${id}' is not pending`);
        }
        if (!record.compile.ok) {
          throw new Error(`Cannot apply non-compiling proposal '${id}'`);
        }
        const expectedDepSig = this.computeDependencySignature();
        if (this.requireHumanApprovalToken) {
          const expected = this.approvalTokens.get(id);
          if (!expected || options.approvalToken !== expected.token) {
            throw new Error(`EPERM: Proposal '${id}' requires explicit human approval token.`);
          }
          if (expected.dependencySignature !== expectedDepSig) {
            throw new Error(
              `Stale approval token for proposal '${id}': draft, projector layout, mannequin mode, or plugin state changed since approval was granted.`,
            );
          }
        }
        if (overlay.isStale()) {
          throw new Error(
            `Stale proposal '${id}': base revision '${record.baseRevision}' no longer matches live revision '${this.vfs.revision}'`,
          );
        }
        if (record.baseDependencySignature && expectedDepSig !== record.baseDependencySignature) {
          throw new Error(
            `Stale dependency state for proposal '${id}': draft, projector layout, mannequin mode, mesher config, or active plugin configuration changed since proposal creation.`,
          );
        }
        if (
          record.evaluatedDependencySignature &&
          expectedDepSig !== record.evaluatedDependencySignature
        ) {
          throw new Error(
            `Stale physics evaluation for proposal '${id}': scene, mannequin, mesher, or plugin state changed since What-If evaluation.`,
          );
        }
        // Pre-commit re-validation against current active plugins (non-publishing!) inside exclusive VFS lock
        const recheck = this.lunar.compileSource(candidate.sourceText, {
          sourcePath: record.targetPath,
          publish: false,
        });
        if (!recheck.ok || !recheck.ir) {
          const firstErr = recheck.diagnostics[0]?.message ?? 'Candidate failed re-validation under active plugins.';
          throw new Error(`Cannot apply proposal '${id}': ${firstErr}`);
        }

        const prevLiveSource = (await this.vfs.exists(record.targetPath))
          ? await this.vfs.readText(record.targetPath)
          : null;

        // Synchronous guard checked immediately before parent VFS mutation (zero-window against mid-apply races)
        const prePublishGuard = () => {
          if (this.projectEpoch !== applyEpoch || this.records.get(id) !== record) {
            throw new Error(`Proposal '${id}' aborted: project switched or reset during apply.`);
          }
          if (this.computeDependencySignature() !== expectedDepSig) {
            throw new Error(
              `Stale dependency state for proposal '${id}': draft, projector layout, mannequin mode, mesher config, or active plugin configuration changed during apply.`,
            );
          }
        };
        const preWriteGuard = () => {
          if (overlay.isClosed) {
            throw new Error(`Proposal '${id}' aborted: overlay closed before commit.`);
          }
          prePublishGuard();
        };
        preWriteGuard();

        const preCommitRev = this.vfs.revision;
        const rollbackIfStillOurWrite = async () => {
          if (prevLiveSource === null || this.vfs.revision === preCommitRev) return;
          try {
            const curOnDisk = (await this.vfs.exists(record.targetPath))
              ? await this.vfs.readText(record.targetPath)
              : null;
            if (curOnDisk === candidate.sourceText) {
              await this.vfs.writeText(record.targetPath, prevLiveSource);
              await this.lunar.compileFromVfs(record.targetPath);
            }
          } catch {
            // Best-effort rollback if target path was externally removed
          }
        };

        let committed: VfsDiffEntry[];
        try {
          committed = await overlay.commit({
            checkStale: true,
            alreadyLocked: true,
            preWriteGuard,
          });
        } catch (err) {
          await rollbackIfStillOurWrite();
          throw err;
        }
        if (committed.length === 0 || this.vfs.revision === preCommitRev) {
          await rollbackIfStillOurWrite();
          throw new Error(`Proposal '${id}' aborted: overlay produced no committed VFS changes.`);
        }

        if (this.projectEpoch !== applyEpoch || this.records.get(id) !== record) {
          await rollbackIfStillOurWrite();
          throw new Error(`Proposal '${id}' aborted and rolled back: project was reset during apply.`);
        }
        if (this.computeDependencySignature() !== expectedDepSig) {
          await rollbackIfStillOurWrite();
          throw new Error(
            `Proposal '${id}' rolled back: draft, projector layout, mannequin mode, or plugin state mutated during commit.`,
          );
        }

        let liveCompiled: CompileResult;
        try {
          liveCompiled = await this.lunar.compileFromVfs(record.targetPath, {
            prePublishGuard,
          });
        } catch (err) {
          await rollbackIfStillOurWrite();
          throw err;
        }
        if (!liveCompiled.ok || !liveCompiled.ir) {
          await rollbackIfStillOurWrite();
          const firstErr = liveCompiled.diagnostics[0]?.message ?? 'Live recompile failed after commit.';
          throw new Error(`Proposal '${id}' rolled back after live compile failure: ${firstErr}`);
        }
        if (this.projectEpoch !== applyEpoch || this.records.get(id) !== record) {
          await rollbackIfStillOurWrite();
          throw new Error(`Proposal '${id}' aborted and rolled back: project was reset during live compile.`);
        }
        if (this.computeDependencySignature() !== expectedDepSig) {
          await rollbackIfStillOurWrite();
          throw new Error(
            `Proposal '${id}' rolled back: draft, projector layout, mannequin mode, or plugin state mutated during live compile.`,
          );
        }

        this.overlays.delete(id);
        this.candidateCompiled.delete(id);
        this.approvalTokens.delete(id);
        this.baselineCache = null;
        record.status = 'applied';
        // Refresh candidateManifest snapshot on record against final post-apply manifest
        record.candidateManifest = buildCandidateFabricationManifest(
          this.ctx,
          liveCompiled.ir,
          liveCompiled.sourceHash,
        );
        const actor = options.actor ?? 'designer';
        this.recordDecision({
          actor,
          action: actor === 'agent' ? 'agent_apply' : 'human_apply',
          proposalId: id,
          fitScoreAfter: record.physicsEvaluation?.fitScore,
          verdict: 'applied',
          summary:
            actor === 'agent'
              ? `Agent tool applied '${record.summary}'`
              : `Designer approved and applied '${record.summary}'`,
        });
        options.onCommitted?.({
          before: prevLiveSource ?? '',
          after: candidate.sourceText,
          proposal: record,
        });
        return { proposal: record, diff: committed };
      });
    } finally {
      this.inFlightApplyIds.delete(id);
    }
  }

  discard(id: string, options: { actor?: 'designer' | 'agent' } = {}): GuardedProposal {
    const record = this.records.get(id);
    if (!record) throw new Error(`Unknown proposal '${id}'`);
    if (this.inFlightApplyIds.has(id)) {
      throw new Error(`Cannot discard proposal '${id}': apply is already in progress`);
    }
    if (record.status !== 'pending') {
      throw new Error(`Cannot discard proposal '${id}': status is already '${record.status}'`);
    }
    const overlay = this.overlays.get(id);
    if (overlay) {
      overlay.discard();
      this.overlays.delete(id);
    }
    this.candidateCompiled.delete(id);
    this.approvalTokens.delete(id);
    record.status = 'discarded';
    const actor = options.actor ?? 'designer';
    this.recordDecision({
      actor,
      action: actor === 'agent' ? 'agent_discard' : 'human_discard',
      proposalId: id,
      verdict: 'discarded',
      summary:
        actor === 'agent'
          ? `Agent tool discarded '${record.summary}'`
          : `Designer kept original pattern and discarded '${record.summary}'`,
    });
    return record;
  }
}

export interface LunarToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute: (args: Record<string, unknown>) => Promise<unknown>;
}

/**
 * Builds the canonical cybernetic LunarStitch toolset (10 tools):
 *   Sensing:   lunar_vfs_list, lunar_vfs_read, lunar_inspect_capabilities,
 *              lunar_inspect_mannequin, lunar_diagnose_fit, lunar_render_views
 *   Actuating: lunar_simulate, lunar_patch_param, lunar_propose_edit
 *   Verifying: lunar_evaluate_proposal, lunar_grade_audit
 *
 * Every mutation operates strictly through isolated Copy-on-Write VFS Overlays
 * (`GuardedProposalManager`) and never modifies live `/src` without explicit human Apply.
 */
export function buildLunarTools(
  ctx: Context,
  proposals: GuardedProposalManager,
): LunarToolSpec[] {
  const getVfs = () => {
    const s = ctx.get('vfs');
    if (!s) throw new Error('VfsService is not active');
    return s;
  };
  const getLunar = () => {
    const s = ctx.get('lunar');
    if (!s) throw new Error('LunarService is not active');
    return s;
  };

  const rawTools: LunarToolSpec[] = [
    {
      name: 'lunar_vfs_list',
      description:
        'List files and virtual directories in the LunarStitch VFS (/src, /compiled, /out, /scene, /mesher, /physics, /cybernetic).',
      parameters: {
        path: { type: 'string', description: 'VFS directory path, defaults to /' },
      },
      async execute(args) {
        const dir = typeof args.path === 'string' && args.path ? args.path : '/';
        const vfs = getVfs();
        return {
          path: dir,
          mounts: vfs.listMounts(),
          entries: await vfs.list(dir),
        };
      },
    },
    {
      name: 'lunar_vfs_read',
      description:
        'Read any file in the LunarStitch VFS, including editable /src/*.lunar sources, /compiled/ir.json, /physics/*, /cybernetic/fit-diagnosis.json, /cybernetic/grade-audit.json, or /cybernetic/views/*.svg.',
      parameters: {
        path: { type: 'string', required: true, description: 'Absolute VFS path' },
      },
      async execute(args) {
        const path = String(args.path ?? '');
        const vfs = getVfs();
        const text = await vfs.readText(path);
        return { path, revision: vfs.revision, length: text.length, content: text };
      },
    },
    {
      name: 'lunar_inspect_capabilities',
      description:
        'Inspect active Cordis plugins, registered panel shapes, material profiles, seam planners, mannequin presets, and physics solver status.',
      parameters: {},
      async execute() {
        const vfs = getVfs();
        const lunar = getLunar();
        return {
          revision: vfs.revision,
          activeSourcePath: lunar.getActiveSourcePath(),
          capabilities: lunar.listCapabilities(),
        };
      },
    },
    {
      name: 'lunar_inspect_mannequin',
      description:
        'Inspect active parametric mannequins, body measurements (mm), anatomical landmarks (m), support forms, and 3D panel placement audits.',
      parameters: {},
      async execute() {
        const ir = getLunar().getActiveIr();
        const mannequinSvc = ctx.get('mannequin');
        const mesherSvc = ctx.get('mesher');
        const bodies =
          (ir?.extensions.mannequin?.bodies as Record<string, Record<string, unknown>> | undefined) ??
          {};
        return {
          mannequins: Object.entries(bodies).map(([name, body]) => ({
            name,
            preset: body.preset,
            label: body.label,
            sourceMode: body.sourceMode,
            measurementsMm: body.measurementsMm,
            landmarkNames: Object.keys((body.landmarks as Record<string, unknown>) ?? {}),
          })),
          meshQuality: mesherSvc?.getQualityAudit() ?? null,
          supportForms:
            mannequinSvc?.getActiveSupportForms().map((f) => ({
              name: f.name,
              kind: f.kind,
              label: f.label,
              dimensionsMm: f.dimensionsMm,
            })) ?? [],
          collisionAudit: mannequinSvc?.getCollisionAudit() ?? null,
          strainAudit: mannequinSvc?.getStrainAudit() ?? null,
          fitAudit: mannequinSvc?.getFitAudit() ?? null,
          seamAudit: mannequinSvc?.getSeamAudit() ?? null,
        };
      },
    },
    {
      name: 'lunar_simulate',
      description:
        'Run the unified AVBD thin-shell continuum physics solver on the active compiled pattern (Interactive step count or deterministic Pro quasi-static equilibrium) and return physical strain, dart closure, seam gap, collision clearance, energy convergence, and /physics VFS paths.',
      parameters: {
        mode: {
          type: 'string',
          description: 'Solver mode: "pro" (deterministic quasi-static equilibrium, default) or "interactive".',
        },
        frames: {
          type: 'number',
          description: 'Number of frames to simulate in interactive mode (default 90).',
        },
        maxFrames: {
          type: 'number',
          description: 'Maximum convergence frames in pro mode (default 140).',
        },
        exportBridgeJob: {
          type: 'boolean',
          description: 'If true, include summary of /physics/pro-bridge/job.json for external Warp/C-IPC/DiffCloth backends.',
        },
      },
      async execute(args) {
        const physicsSvc = ctx.get('physics');
        if (!physicsSvc) {
          throw new Error('PhysicsService is not active');
        }
        const mode = args.mode === 'interactive' ? 'interactive' : 'pro';
        if (mode === 'pro') {
          const maxFrames =
            typeof args.maxFrames === 'number' && args.maxFrames > 0
              ? Math.min(300, Math.round(args.maxFrames))
              : 140;
          const result = physicsSvc.solveProEquilibrium({ maxFrames });
          if (!result) {
            throw new Error('Cannot simulate: no active compiled scene.');
          }
          const { snapshot, report } = result;
          return {
            mode: 'pro',
            solverId: snapshot.solverId,
            converged: report.converged,
            framesExecuted: report.framesExecuted,
            wallTimeMs: report.wallTimeMs,
            kineticEnergyJ: snapshot.kineticEnergyJ,
            potentialEnergyJ: snapshot.potentialEnergyJ,
            maxVelocityMs: snapshot.maxVelocityMs,
            rmsVelocityMs: snapshot.rmsVelocityMs,
            strainAudit: snapshot.strainAudit,
            seamGapSummary: snapshot.seamGapSummary,
            dartGapSummary: snapshot.dartGapSummary,
            collisionAudit: snapshot.collisionAudit,
            proBridgeJob: args.exportBridgeJob ? physicsSvc.exportProBridgeJob(false) : undefined,
            vfsOutputs: [
              '/physics/status.json',
              '/physics/telemetry.json',
              '/physics/pro-report.json',
              '/physics/strain-audit.json',
              '/physics/seam-audit.json',
              '/physics/pro-bridge/job.json',
            ],
          };
        }

        const frames =
          typeof args.frames === 'number' && args.frames > 0
            ? Math.min(240, Math.round(args.frames))
            : 90;
        physicsSvc.reset();
        const snapshot = physicsSvc.stepMany(frames, 1 / 60, 'interactive');
        if (!snapshot) {
          throw new Error('Cannot simulate: no active compiled scene.');
        }
        return {
          mode: 'interactive',
          solverId: snapshot.solverId,
          framesExecuted: frames,
          converged: snapshot.converged,
          stepComputeMs: snapshot.stepComputeMs,
          kineticEnergyJ: snapshot.kineticEnergyJ,
          maxVelocityMs: snapshot.maxVelocityMs,
          strainAudit: snapshot.strainAudit,
          seamGapSummary: snapshot.seamGapSummary,
          dartGapSummary: snapshot.dartGapSummary,
          collisionAudit: snapshot.collisionAudit,
          vfsOutputs: [
            '/physics/status.json',
            '/physics/telemetry.json',
            '/physics/strain-audit.json',
            '/physics/seam-audit.json',
          ],
        };
      },
    },
    {
      name: 'lunar_diagnose_fit',
      description:
        'Cybernetic fit & strain error sensor: computes an objective Fit Score (0-100), clusters tension/compression/collision/seam/ease hotspots mapped to the nearest anatomical mannequin landmarks (with mm offsets), and maps each finding to concrete editable .lunar control levers.',
      parameters: {
        ensureSimulated: {
          type: 'boolean',
          description: 'If true (default) and no physics snapshot exists yet, solves Pro equilibrium first.',
        },
        maxFrames: {
          type: 'number',
          description: 'Maximum Pro frames if settling automatically (default 120).',
        },
      },
      async execute(args) {
        const diagnosis = await proposals.diagnoseActiveFit({
          ensureSimulated: args.ensureSimulated !== false,
          maxFrames: typeof args.maxFrames === 'number' ? args.maxFrames : 120,
        });
        return {
          ...diagnosis,
          vfsPath: '/cybernetic/fit-diagnosis.json',
        };
      },
    },
    {
      name: 'lunar_patch_param',
      description:
        'Semantic, syntax-validated actuator for .lunar parameters and block properties (param, panel, material, mannequin, dart, seam, form). Creates an isolated Copy-on-Write VFS overlay proposal without brittle text search/replace, and can immediately run sandboxed What-If Pro AVBD physics evaluation.',
      parameters: {
        path: { type: 'string', description: 'VFS source path; defaults to active project file.' },
        summary: { type: 'string', description: 'Optional human-readable summary of the change.' },
        paramName: { type: 'string', description: 'Top-level `param` name to modify (e.g. "bust_ease").' },
        blockType: { type: 'string', description: 'Block type (e.g. "panel", "material", "mannequin", "dart") when editing a block property.' },
        blockName: { type: 'string', description: 'Block identifier when editing a block property.' },
        propertyName: { type: 'string', description: 'Property name inside the block (e.g. "body_offset", "base_color", "preset").' },
        value: { type: 'string', required: true, description: 'Formatted .lunar value literal (e.g. "64mm", "female-l", "\\"#2C4268\\"").' },
        evaluatePhysics: {
          type: 'boolean',
          description: 'If true, immediately runs sandboxed What-If Pro AVBD physics vs baseline on the overlay candidate.',
        },
        maxFrames: { type: 'number', description: 'Max Pro frames when evaluatePhysics is true (default 120).' },
      },
      async execute(args) {
        return proposals.proposeParamPatch({
          path: typeof args.path === 'string' ? args.path : undefined,
          summary: typeof args.summary === 'string' ? args.summary : undefined,
          paramName: typeof args.paramName === 'string' ? args.paramName : undefined,
          blockType: typeof args.blockType === 'string' ? args.blockType : undefined,
          blockName: typeof args.blockName === 'string' ? args.blockName : undefined,
          propertyName: typeof args.propertyName === 'string' ? args.propertyName : undefined,
          value: args.value === null ? null : String(args.value ?? ''),
          evaluatePhysics: args.evaluatePhysics === true,
          maxFrames: typeof args.maxFrames === 'number' ? args.maxFrames : undefined,
        });
      },
    },
    {
      name: 'lunar_propose_edit',
      description:
        'Propose an edit to a .lunar source file inside an isolated Copy-on-Write VFS overlay branch. Compiles and validates the candidate, optionally runs sandboxed What-If Pro AVBD physics (`evaluatePhysics: true`), and returns diagnostics, BOM impact, physics delta, and unified diff for explicit human Apply.',
      parameters: {
        path: { type: 'string', description: 'VFS source path; defaults to active project file' },
        summary: { type: 'string', required: true, description: 'Short summary of the proposed change' },
        content: { type: 'string', description: 'Complete replacement source text' },
        search: { type: 'string', description: 'Exact substring to replace (alternative to content)' },
        replace: { type: 'string', description: 'Replacement text for search' },
        evaluatePhysics: {
          type: 'boolean',
          description: 'If true, immediately evaluates the candidate in an isolated Pro AVBD sandbox against the live baseline.',
        },
        maxFrames: { type: 'number', description: 'Max Pro frames when evaluatePhysics is true (default 120).' },
      },
      async execute(args) {
        return proposals.propose({
          path: typeof args.path === 'string' ? args.path : undefined,
          summary: String(args.summary ?? 'Proposed edit'),
          content: typeof args.content === 'string' ? args.content : undefined,
          search: typeof args.search === 'string' ? args.search : undefined,
          replace: typeof args.replace === 'string' ? args.replace : undefined,
          evaluatePhysics: args.evaluatePhysics === true,
          maxFrames: typeof args.maxFrames === 'number' ? args.maxFrames : undefined,
        });
      },
    },
    {
      name: 'lunar_evaluate_proposal',
      description:
        'Run sandboxed What-If Pro AVBD physics equilibrium on a pending VFS overlay proposal WITHOUT mutating live /src, returning exact Before -> After deltas for Fit Score, max/mean strain, seam/dart gaps, collisions, and BOM area.',
      parameters: {
        proposalId: { type: 'string', required: true, description: 'Pending proposal id (e.g. "proposal-1").' },
        maxFrames: { type: 'number', description: 'Maximum Pro convergence frames (default 120).' },
      },
      async execute(args) {
        const id = String(args.proposalId ?? args.id ?? '');
        return proposals.evaluatePhysics(id, {
          maxFrames: typeof args.maxFrames === 'number' ? args.maxFrames : 120,
        });
      },
    },
    {
      name: 'lunar_render_views',
      description:
        'Multi-view visual feedback sensor: renders 3D perspectives (3/4, front, side, back, top) and 2D pattern views in material, strain heatmap, or wireframe mesh mode with cybernetic hotspot callout rings. Stores SVGs at /cybernetic/views/* (or captures live WebGL PNGs when inside Studio).',
      parameters: {
        views: {
          type: 'array',
          items: { type: 'string' },
          description: 'List of views: "3/4", "front", "side", "back", "top", "2d-pattern". Defaults to ["3/4", "front", "side", "back"].',
        },
        mode: {
          type: 'string',
          description: 'Render mode: "material" (default), "strain", or "mesh".',
        },
        width: { type: 'number', description: 'Image width in pixels (default 520).' },
        height: { type: 'number', description: 'Image height in pixels (default 520).' },
        annotateHotspots: {
          type: 'boolean',
          description: 'Overlay numbered cybernetic hotspot callout rings (default true).',
        },
        includeContent: {
          type: 'boolean',
          description: 'If true, include full inline SVG/dataUrl content in the JSON response (default false; always readable from VFS path).',
        },
      },
      async execute(args) {
        const views = Array.isArray(args.views)
          ? (args.views.map(String) as SnapshotViewName[])
          : undefined;
        const mode: SnapshotRenderMode =
          args.mode === 'strain' || args.mode === 'mesh' ? args.mode : 'material';
        const includeContent = args.includeContent === true;
        const bundle = await proposals.renderViews({
          views,
          mode,
          width: typeof args.width === 'number' ? args.width : undefined,
          height: typeof args.height === 'number' ? args.height : undefined,
          annotateHotspots: args.annotateHotspots !== false,
          preferHostWebgl: args.preferHostWebgl !== false,
        });
        return {
          schemaVersion: bundle.schemaVersion,
          projectName: bundle.projectName,
          sourceState: bundle.sourceState,
          mode: bundle.mode,
          renderer: bundle.renderer,
          hotspotsAnnotated: bundle.hotspotsAnnotated,
          views: bundle.views.map((v) => ({
            view: v.view,
            mode: v.mode,
            format: v.format,
            width: v.width,
            height: v.height,
            vfsPath: v.vfsPath,
            byteLength: v.content.length,
            ...(includeContent ? { content: v.content } : {}),
          })),
        };
      },
    },
    {
      name: 'lunar_grade_audit',
      description:
        'Batch multi-size ASTM grading & parametric robustness verifier: runs sandboxed compile -> CDT -> AVBD Pro across multiple body sizes (female-xs..female-xl, male-m) in "grade" or "cross-fit" mode, OR across an arbitrary paramSweep (works for both apparel and leather bags). Persists /cybernetic/grade-audit.json.',
      parameters: {
        sizes: {
          type: 'array',
          items: { type: 'string' },
          description: 'ASTM mannequin presets to audit (e.g. ["female-xs","female-s","female-m","female-l","female-xl"]). Defaults to ["female-s","female-m","female-l"].',
        },
        gradingStrategy: {
          type: 'string',
          description: '"grade" (auto-grade matching body params alongside mannequin, default) or "cross-fit" (test fixed garment across body sizes).',
        },
        paramSweep: {
          type: 'object',
          additionalProperties: false,
          properties: {
            param: { type: 'string', required: true },
            values: { type: 'array', items: { type: 'string' }, required: true },
          },
          description: 'Optional { param: string, values: string[] } sweep for leather bags or custom parameter sensitivity audits.',
        },
        maxFrames: { type: 'number', description: 'Max Pro convergence frames per variant (default 110).' },
      },
      async execute(args) {
        const sizes = Array.isArray(args.sizes) ? args.sizes.map(String) : undefined;
        const gradingStrategy = args.gradingStrategy === 'cross-fit' ? 'cross-fit' : 'grade';
        const rawSweep = args.paramSweep as { param?: unknown; values?: unknown } | undefined;
        const paramSweep =
          rawSweep && typeof rawSweep.param === 'string' && Array.isArray(rawSweep.values)
            ? { param: rawSweep.param, values: rawSweep.values.map(String) }
            : undefined;
        const report = await proposals.runGradeAudit({
          sizes,
          gradingStrategy,
          paramSweep,
          maxFrames: typeof args.maxFrames === 'number' ? args.maxFrames : 110,
        });
        return {
          ...report,
          vfsPath: '/cybernetic/grade-audit.json',
        };
      },
    },
    {
      name: 'lunar_auto_optimize',
      description:
        'Autonomous multi-round cybernetic fit optimizer: iteratively diagnoses hotspots, explores targeted parameters & coupled panel adjustments in isolated Pro AVBD sandboxes, keeps only strictly improving zero-penetration steps, and produces ONE verified Guarded Proposal with round-by-round rationale for explicit human Apply. Persists /cybernetic/optimization-log.json and /cybernetic/decision-trace.json.',
      parameters: {
        targetFitScore: {
          type: 'number',
          description: 'Target Fit Score (0-100) at which optimization stops early (default 85).',
        },
        maxRounds: {
          type: 'number',
          description: 'Maximum coordinate-search optimization rounds (1-6, default 3).',
        },
        maxFramesPerEval: {
          type: 'number',
          description: 'Max Pro AVBD equilibrium frames per sandbox candidate (default 75).',
        },
        allowBlockProps: {
          type: 'boolean',
          description: 'Allow coupled structural panel properties like neck_width/body_offset in addition to top-level params (default true).',
        },
      },
      async execute(args) {
        const res = await proposals.autoOptimize({
          targetFitScore: typeof args.targetFitScore === 'number' ? args.targetFitScore : 85,
          maxRounds: typeof args.maxRounds === 'number' ? args.maxRounds : 3,
          maxFramesPerEval: typeof args.maxFramesPerEval === 'number' ? args.maxFramesPerEval : 75,
          allowBlockProps: args.allowBlockProps !== false,
          actor: 'agent',
        });
        return {
          ...res,
          vfsOutputs: ['/cybernetic/optimization-log.json', '/cybernetic/decision-trace.json'],
        };
      },
    },
    {
      name: 'lunar_inspect_draft',
      description:
        'Inspect editable 2D Pattern Draft geometry (anchor nodes, cubic Bézier curve handles, darts, and active non-destructive overrides) plus Walk-Seam length matching.',
      parameters: {
        panel: {
          type: 'string',
          description: 'Optional panel name (e.g. "front_bodice", "skirt_front", "flap"). Omit to list all panels.',
        },
      },
      async execute(args) {
        const editor = ctx.get('patternEditor');
        if (!editor) throw new Error('patternEditor plugin is not loaded.');
        const panel = typeof args.panel === 'string' && args.panel.trim() ? args.panel.trim() : null;
        return {
          contours: panel
            ? { [panel]: editor.getEditableContour(panel) }
            : editor.getAllEditableContours(),
          seamWalk: editor.getSeamWalkAudit(),
          hasOverrides: editor.hasOverrides(panel ?? undefined),
        };
      },
    },
    {
      name: 'lunar_edit_draft_node',
      description:
        'Move a semantic anchor vertex on a pattern panel in the non-destructive 2D Pattern Draft layer (updates 2D cut/sew outlines, CDT mesh, 3D drape, SVG/DXF/PDF, and Walk Seam).',
      parameters: {
        panel: { type: 'string', description: 'Panel name (from lunar_inspect_draft).' },
        nodeId: { type: 'string', description: 'Anchor node ID (e.g. "n2", "n3").' },
        dxMm: { type: 'number', description: 'Relative horizontal shift in mm (positive = right).' },
        dyMm: { type: 'number', description: 'Relative vertical shift in mm (positive = up).' },
        mirror: { type: 'boolean', description: 'Mirror horizontally on symmetric pieces (default true).' },
      },
      async execute(args) {
        const editor = ctx.get('patternEditor');
        if (!editor) throw new Error('patternEditor plugin is not loaded.');
        const panel = String(args.panel ?? '');
        const nodeId = String(args.nodeId ?? '');
        const base = editor.getBaseContour(panel);
        const cur = editor.getEditableContour(panel);
        if (!base || !cur) throw new Error(`Unknown draft panel '${panel}'.`);
        const curNode = cur.nodes.find((n) => n.id === nodeId);
        if (!curNode) throw new Error(`Unknown node '${nodeId}' on '${panel}'.`);
        const dx = typeof args.dxMm === 'number' ? args.dxMm : 0;
        const dy = typeof args.dyMm === 'number' ? args.dyMm : 0;
        const partnerBase = base.mirrorPartnerPanel
          ? editor.getBaseContour(base.mirrorPartnerPanel)
          : null;
        const next = setAnchorNodePosition(
          base,
          editor.getOverrides(),
          nodeId,
          curNode.x + dx,
          curNode.y + dy,
          args.mirror !== false,
          partnerBase,
        );
        editor.setOverrides(next);
        const compiled = await getLunar().compileFromVfs(getLunar().getActiveSourcePath());
        return {
          ok: compiled.ok,
          panel,
          nodeId,
          contour: editor.getEditableContour(panel),
          seamWalk: editor.getSeamWalkAudit(),
        };
      },
    },
    {
      name: 'lunar_edit_draft_curve',
      description:
        'Sculpt a cubic Bézier curve edge (e.g. neckline, armhole_right, side_right, hem, cap_right, top) by shifting its c1/c2 control handles in mm.',
      parameters: {
        panel: { type: 'string', description: 'Panel name.' },
        segmentId: { type: 'string', description: 'Edge segment ID (e.g. "neckline", "armhole_right", "hem").' },
        slot: { type: 'string', description: '"c1", "c2", or "both" (default "c1" with mirror=true shifts both symmetrically on centered edges).' },
        dxMm: { type: 'number', description: 'Horizontal shift in mm.' },
        dyMm: { type: 'number', description: 'Vertical shift in mm (negative = scoop deeper downward).' },
        mirror: { type: 'boolean', description: 'Mirror symmetrically on L/R symmetric pieces (default true).' },
      },
      async execute(args) {
        const editor = ctx.get('patternEditor');
        if (!editor) throw new Error('patternEditor plugin is not loaded.');
        const panel = String(args.panel ?? '');
        const segmentId = String(args.segmentId ?? '');
        const base = editor.getBaseContour(panel);
        const cur = editor.getEditableContour(panel);
        if (!base || !cur) throw new Error(`Unknown draft panel '${panel}'.`);
        const curSeg = cur.segments.find((s) => s.id === segmentId);
        if (!curSeg) throw new Error(`Unknown segment '${segmentId}' on '${panel}'.`);
        const dx = typeof args.dxMm === 'number' ? args.dxMm : 0;
        const dy = typeof args.dyMm === 'number' ? args.dyMm : 0;
        const mirror = args.mirror !== false;
        const partnerBase = base.mirrorPartnerPanel
          ? editor.getBaseContour(base.mirrorPartnerPanel)
          : null;
        const slotRaw = String(args.slot ?? 'c1');
        let next = editor.getOverrides();
        if (slotRaw === 'both') {
          next = setSegmentHandlePosition(base, next, segmentId, 'c1', curSeg.c1.x + dx, curSeg.c1.y + dy, mirror, partnerBase);
          next = setSegmentHandlePosition(base, next, segmentId, 'c2', curSeg.c2.x - dx, curSeg.c2.y + dy, mirror, partnerBase);
        } else {
          const slot: 'c1' | 'c2' = slotRaw === 'c2' ? 'c2' : 'c1';
          const pt = slot === 'c2' ? curSeg.c2 : curSeg.c1;
          next = setSegmentHandlePosition(
            base,
            next,
            segmentId,
            slot,
            pt.x + dx,
            pt.y + dy,
            mirror,
            partnerBase,
          );
        }
        editor.setOverrides(next);
        const compiled = await getLunar().compileFromVfs(getLunar().getActiveSourcePath());
        return {
          ok: compiled.ok,
          panel,
          segmentId,
          contour: editor.getEditableContour(panel),
          seamWalk: editor.getSeamWalkAudit(),
        };
      },
    },
    {
      name: 'lunar_edit_draft_dart',
      description:
        'Reshape a garment dart by shifting its apex position or changing its intake width in mm (mirrors L/R paired darts when mirror=true).',
      parameters: {
        panel: { type: 'string', description: 'Panel name.' },
        dartName: { type: 'string', description: 'Dart name (from lunar_inspect_draft).' },
        dApexXMm: { type: 'number', description: 'Relative apex X shift in mm.' },
        dApexYMm: { type: 'number', description: 'Relative apex Y shift in mm (positive = longer dart upward).' },
        widthMm: { type: 'number', description: 'New dart base intake width in mm (6..72).' },
        mirror: { type: 'boolean', description: 'Mirror paired left/right dart symmetrically (default true).' },
      },
      async execute(args) {
        const editor = ctx.get('patternEditor');
        if (!editor) throw new Error('patternEditor plugin is not loaded.');
        const panel = String(args.panel ?? '');
        const dartName = String(args.dartName ?? '');
        const base = editor.getBaseContour(panel);
        const cur = editor.getEditableContour(panel);
        if (!base || !cur) throw new Error(`Unknown draft panel '${panel}'.`);
        const curDart = cur.darts.find((d) => d.name === dartName);
        if (!curDart) throw new Error(`Unknown dart '${dartName}' on '${panel}'.`);
        const next = setDartGeometryEdit(
          base,
          editor.getOverrides(),
          dartName,
          {
            ...(typeof args.dApexXMm === 'number' ? { targetApexX: curDart.apexX + args.dApexXMm } : {}),
            ...(typeof args.dApexYMm === 'number' ? { targetApexY: curDart.apexY + args.dApexYMm } : {}),
            ...(typeof args.widthMm === 'number' ? { targetWidthMm: args.widthMm } : {}),
          },
          args.mirror !== false,
        );
        editor.setOverrides(next);
        const compiled = await getLunar().compileFromVfs(getLunar().getActiveSourcePath());
        return {
          ok: compiled.ok,
          panel,
          dartName,
          contour: editor.getEditableContour(panel),
          seamWalk: editor.getSeamWalkAudit(),
        };
      },
    },
    {
      name: 'lunar_reset_draft',
      description:
        'Reset non-destructive Pattern Draft geometric overrides for one panel or all panels back to their parametric base.',
      parameters: {
        panel: { type: 'string', description: 'Panel name to reset, or omit to reset all panels.' },
      },
      async execute(args) {
        const editor = ctx.get('patternEditor');
        if (!editor) throw new Error('patternEditor plugin is not loaded.');
        const panel = typeof args.panel === 'string' && args.panel.trim() ? args.panel.trim() : null;
        if (panel) editor.clearPanelOverride(panel);
        else editor.clearAllOverrides();
        const compiled = await getLunar().compileFromVfs(getLunar().getActiveSourcePath());
        return {
          ok: compiled.ok,
          reset: panel ?? 'all',
          seamWalk: editor.getSeamWalkAudit(),
        };
      },
    },
    {
      name: 'lunar_list_ornaments',
      description:
        'List placed 3D surface ornaments, built-in procedural ornament presets (shiba_badge, sculpted_rosette, atelier_bow, seal_charm), and custom uploaded .stl ornament assets.',
      parameters: {},
      async execute() {
        const emb = ctx.get('embellishment');
        if (!emb) throw new Error('embellishment plugin is not loaded.');
        return {
          catalog: BUILTIN_ORNAMENT_CATALOG,
          placements: emb.listPlacements(),
          customAssets: emb.listCustomAssets().map((a) => ({
            id: a.id,
            name: a.name,
            fileName: a.fileName,
            triangleCount: a.triangleCount,
          })),
          vfsMount: '/ornaments',
        };
      },
    },
    {
      name: 'lunar_place_ornament',
      description:
        'Pin or sew a 3D surface ornament (built-in LunarStitch Emblem Badge, parametric Sculpted Rosette flower, Atelier Bow, Wax Seal, or uploaded .stl asset) onto a panel. Automatically registers 2D fabrication marks and couples physical mass into AVBD simulation.',
      parameters: {
        panel: { type: 'string', required: true, description: 'Target panel name.' },
        presetId: {
          type: 'string',
          description: 'Built-in preset: shiba_badge | sculpted_rosette | atelier_bow | seal_charm.',
        },
        assetId: { type: 'string', description: 'Custom uploaded .stl asset ID (if placing custom STL).' },
        name: { type: 'string', description: 'Optional display name.' },
        localXMm: { type: 'number', description: 'Panel-local X coordinate in mm (optional; defaults to panel chest/center).' },
        localYMm: { type: 'number', description: 'Panel-local Y coordinate in mm (optional; defaults to panel chest/center).' },
        sizeMm: { type: 'number', description: 'Face diameter in mm (8..160).' },
        rotationDeg: { type: 'number', description: 'In-plane rotation in degrees.' },
        finish: {
          type: 'string',
          description: 'Finish: antique_brass | silver_nickel | matte_black | enamel | porcelain | fabric_matte.',
        },
        colorHex: { type: 'string', description: 'Hex color string.' },
        massGrams: { type: 'number', description: 'Physical mass in grams (0..250).' },
        mountKind: { type: 'string', description: '2D mount style: pin | sew | rivet.' },
        petals: { type: 'number', description: 'Rosette petal count (5..12).' },
        layers: { type: 'number', description: 'Rosette layers (2..5).' },
        bloom: { type: 'number', description: 'Rosette bloom openness (0.3..1.0).' },
      },
      async execute(args) {
        const emb = ctx.get('embellishment');
        if (!emb) throw new Error('embellishment plugin is not loaded.');
        const ir = getLunar().getActiveIr();
        const panelName = String(args.panel ?? '');
        const panel = ir?.panels[panelName];
        if (ir && !panel) {
          throw new Error(
            `Unknown panel '${panelName}'. Available panels: ${Object.keys(ir.panels).join(', ')}`,
          );
        }
        const defaultX = panel ? panel.width * 0.62 : 0;
        const defaultY = panel ? panel.height * 0.66 : 0;
        const placement = emb.addPlacement({
          panel: panelName,
          kind: typeof args.assetId === 'string' && args.assetId ? 'stl' : 'builtin',
          presetId: (typeof args.presetId === 'string' ? args.presetId : 'sculpted_rosette') as BuiltinOrnamentId,
          assetId: typeof args.assetId === 'string' ? args.assetId : undefined,
          name: typeof args.name === 'string' ? args.name : undefined,
          localXMm: typeof args.localXMm === 'number' ? args.localXMm : defaultX,
          localYMm: typeof args.localYMm === 'number' ? args.localYMm : defaultY,
          sizeMm: typeof args.sizeMm === 'number' ? args.sizeMm : undefined,
          rotationDeg: typeof args.rotationDeg === 'number' ? args.rotationDeg : undefined,
          finish: typeof args.finish === 'string' ? (args.finish as OrnamentFinish) : undefined,
          colorHex: typeof args.colorHex === 'string' ? args.colorHex : undefined,
          massGrams: typeof args.massGrams === 'number' ? args.massGrams : undefined,
          mountKind: typeof args.mountKind === 'string' ? (args.mountKind as OrnamentMountKind) : undefined,
          presetParams:
            typeof args.petals === 'number' ||
            typeof args.layers === 'number' ||
            typeof args.bloom === 'number'
              ? {
                  ...(typeof args.petals === 'number' ? { petals: args.petals } : {}),
                  ...(typeof args.layers === 'number' ? { layers: args.layers } : {}),
                  ...(typeof args.bloom === 'number' ? { bloom: args.bloom } : {}),
                }
              : undefined,
        });
        return {
          ok: true,
          placement,
          stlVfsPath: `/ornaments/stl/${placement.id}.stl`,
        };
      },
    },
    {
      name: 'lunar_update_ornament',
      description: 'Update an existing placed 3D ornament by ID (position, size, rotation, finish, color, mass, or rosette geometry).',
      parameters: {
        id: { type: 'string', required: true, description: 'Placement ID.' },
        panel: { type: 'string', description: 'Optional new target panel.' },
        localXMm: { type: 'number', description: 'New panel-local X coordinate in mm.' },
        localYMm: { type: 'number', description: 'New panel-local Y coordinate in mm.' },
        sizeMm: { type: 'number', description: 'New face diameter in mm (8..160).' },
        rotationDeg: { type: 'number', description: 'New rotation in degrees.' },
        finish: { type: 'string', description: 'New finish.' },
        colorHex: { type: 'string', description: 'New hex color.' },
        massGrams: { type: 'number', description: 'New weight in grams (0..250).' },
        mountKind: { type: 'string', description: 'New 2D mount kind (pin | sew | rivet).' },
        petals: { type: 'number', description: 'Rosette petals (5..12).' },
        layers: { type: 'number', description: 'Rosette layers (2..5).' },
        bloom: { type: 'number', description: 'Rosette bloom (0.3..1.0).' },
      },
      async execute(args) {
        const emb = ctx.get('embellishment');
        if (!emb) throw new Error('embellishment plugin is not loaded.');
        const id = String(args.id ?? '');
        const updated = emb.updatePlacement(id, {
          ...(typeof args.panel === 'string' ? { panel: args.panel } : {}),
          ...(typeof args.localXMm === 'number' ? { localXMm: args.localXMm } : {}),
          ...(typeof args.localYMm === 'number' ? { localYMm: args.localYMm } : {}),
          ...(typeof args.sizeMm === 'number' ? { sizeMm: args.sizeMm } : {}),
          ...(typeof args.rotationDeg === 'number' ? { rotationDeg: args.rotationDeg } : {}),
          ...(typeof args.finish === 'string' ? { finish: args.finish as OrnamentFinish } : {}),
          ...(typeof args.colorHex === 'string' ? { colorHex: args.colorHex } : {}),
          ...(typeof args.massGrams === 'number' ? { massGrams: args.massGrams } : {}),
          ...(typeof args.mountKind === 'string' ? { mountKind: args.mountKind as OrnamentMountKind } : {}),
          ...(typeof args.petals === 'number' ||
          typeof args.layers === 'number' ||
          typeof args.bloom === 'number'
            ? {
                presetParams: {
                  ...(typeof args.petals === 'number' ? { petals: args.petals } : {}),
                  ...(typeof args.layers === 'number' ? { layers: args.layers } : {}),
                  ...(typeof args.bloom === 'number' ? { bloom: args.bloom } : {}),
                },
              }
            : {}),
        });
        if (!updated) throw new Error(`Unknown ornament placement '${id}'.`);
        return { ok: true, placement: updated };
      },
    },
    {
      name: 'lunar_remove_ornament',
      description: 'Remove a placed ornament by ID, or remove all ornaments when clearAll is true.',
      parameters: {
        id: { type: 'string', description: 'Placement ID to remove.' },
        clearAll: { type: 'boolean', description: 'Set true to remove all ornaments.' },
      },
      async execute(args) {
        const emb = ctx.get('embellishment');
        if (!emb) throw new Error('embellishment plugin is not loaded.');
        if (args.clearAll === true) {
          emb.clearPlacements();
          return { ok: true, clearedAll: true, remaining: 0 };
        }
        const id = String(args.id ?? '');
        const removed = emb.removePlacement(id);
        if (!removed) throw new Error(`Unknown ornament placement '${id}'.`);
        return { ok: true, removedId: id, remaining: emb.listPlacements().length };
      },
    },
    {
      name: 'lunar_inspect_projector',
      description:
        'Inspect the paperless 1:1 cutting-table projector state: reference mat dimensions & preset, calibration homography validity, all nested piece coordinates/rotations/mirrors/visibility, leather hide scar avoidance markers, and any piece-scar overlap warnings.',
      parameters: {},
      async execute() {
        const proj = ctx.get('projector');
        if (!proj) throw new Error('projector plugin is not loaded.');
        const cal = proj.getCalibration();
        const nest = proj.getNestState();
        const ir = getLunar().getActiveIr();
        const refVp = cal.calibratedViewport ?? { width: 1920, height: 1080 };
        const evalRes = proj.evaluateForViewport(refVp.width, refVp.height);
        const focusedPanel = nest.focusedPanel ?? null;
        const panXMm = nest.panXMm ?? 0;
        const panYMm = nest.panYMm ?? 0;
        const panels = ir
          ? Object.entries(ir.panels).map(([panelName, p]) => {
              const widthMm = Number((p.width ?? 120).toFixed(4));
              const heightMm = Number((p.height ?? 120).toFixed(4));
              const cutBounds = p.outline && p.outline.length > 0 ? boundsOfPointSets([p.outline]) : null;
              const cutWidthMm = cutBounds
                ? Number((cutBounds.maxX - cutBounds.minX).toFixed(4))
                : widthMm;
              const cutHeightMm = cutBounds
                ? Number((cutBounds.maxY - cutBounds.minY).toFixed(4))
                : heightMm;
              const pl = nest.pieces[panelName] ?? null;
              const isVisible = focusedPanel ? panelName === focusedPanel : Boolean(pl && !pl.hidden);
              const renderX = focusedPanel
                ? cal.matWidthMm * 0.5 + panXMm
                : (pl?.xMm ?? cal.matWidthMm * 0.5) + panXMm;
              const renderY = focusedPanel
                ? cal.matHeightMm * 0.5 + panYMm
                : (pl?.yMm ?? cal.matHeightMm * 0.5) + panYMm;
              const rotDeg = pl?.rotationDeg ?? 0;
              const infeasible = !canRectFitInMat(cutWidthMm, cutHeightMm, cal.matWidthMm, cal.matHeightMm);
              const overlappingScars = isVisible
                ? nest.scars
                    .filter((sc) =>
                      doesOrientedRectOverlapCircle(
                        cutWidthMm,
                        cutHeightMm,
                        renderX,
                        renderY,
                        rotDeg,
                        sc.xMm,
                        sc.yMm,
                        sc.radiusMm,
                      ),
                    )
                    .map((sc) => sc.id)
                : [];
              let outOfBounds = false;
              let matOverflowMm = 0;
              if (isVisible) {
                const rad = (rotDeg * Math.PI) / 180;
                const hw = (cutWidthMm * Math.abs(Math.cos(rad)) + cutHeightMm * Math.abs(Math.sin(rad))) * 0.5;
                const hh = (cutWidthMm * Math.abs(Math.sin(rad)) + cutHeightMm * Math.abs(Math.cos(rad))) * 0.5;
                const over = Math.max(
                  0,
                  -(renderX - hw),
                  renderX + hw - cal.matWidthMm,
                  -(renderY - hh),
                  renderY + hh - cal.matHeightMm,
                );
                matOverflowMm = Number(over.toFixed(2));
                outOfBounds = over > 0.5;
              }
              return {
                panelName,
                widthMm,
                heightMm,
                nominalWidthMm: widthMm,
                nominalHeightMm: heightMm,
                cutWidthMm,
                cutHeightMm,
                placement: pl,
                infeasible,
                outOfBounds,
                matOverflowMm,
                overlappingScars,
              };
            })
          : [];
        const outOfBoundsPanels = panels.filter((p) => p.outOfBounds).map((p) => p.panelName);
        const infeasiblePanels = panels.filter((p) => p.infeasible).map((p) => p.panelName);
        return {
          calibration: {
            presetId: cal.presetId,
            matWidthMm: cal.matWidthMm,
            matHeightMm: cal.matHeightMm,
            unit: cal.unit,
            calibratedAt: cal.calibratedAt,
            physicallyCalibrated: typeof cal.calibratedAt === 'number' && cal.calibratedAt > 0,
            valid: evalRes.quality.valid,
          },
          display: {
            focusedPanel,
            panXMm,
            panYMm,
            theme: nest.theme,
            lineWidthPx: nest.lineWidthPx,
            showRulerGrid: nest.showRulerGrid,
            seamMatchColors: nest.seamMatchColors,
            grainLock: nest.grainLock,
            visibleLayers: nest.visibleLayers,
          },
          scars: nest.scars,
          pieces: panels,
          outOfBoundsPanels,
          infeasiblePanels,
          vfsPaths: ['/projector/calibration.json', '/projector/nest.json', '/projector/homography.json'],
        };
      },
    },
    {
      name: 'lunar_configure_projector',
      description:
        'Configure cutting-table projector view: switch solo piece view (`focusPiece` = panelName or "all", or `stepPiece` = "next"/"prev"), pan oversized pieces (`panXMm`/`panYMm`), set reference mat size (`presetId` or custom `matWidthMm`/`matHeightMm`/`unit`), dark-room contrast theme, line thickness, grid/seam-match/grain-lock toggles, or individual craft layer visibility.',
      parameters: {
        focusPiece: {
          type: 'string',
          description: 'Solo-center one pattern piece on the cutting mat (panel name), or "all" to return to the full nested layout.',
        },
        stepPiece: {
          type: 'string',
          description: 'Step to the "next" or "prev" pattern piece view.',
        },
        panXMm: { type: 'number', description: 'Horizontal mat viewport pan shift in mm (for oversized pieces).' },
        panYMm: { type: 'number', description: 'Vertical mat viewport pan shift in mm (for oversized pieces).' },
        presetId: {
          type: 'string',
          description: 'Cutting mat preset ID: a1-metric, a2-metric, a3-metric, us-24x36, us-18x24, a4-desk.',
        },
        matWidthMm: { type: 'number', description: 'Custom reference mat width in mm (80..3000).' },
        matHeightMm: { type: 'number', description: 'Custom reference mat height in mm (80..3000).' },
        unit: { type: 'string', description: 'Display unit: "mm" or "in".' },
        theme: { type: 'string', description: 'Contrast theme: "dark-fabric", "light-fabric", or "blueprint-cyan".' },
        lineWidthPx: { type: 'number', description: 'Projected vector line thickness (1.0..6.0).' },
        showRulerGrid: { type: 'boolean', description: 'Toggle physical millimeter/inch ruler grid.' },
        seamMatchColors: { type: 'boolean', description: 'Toggle paired neon seam-match edge colors.' },
        grainLock: { type: 'boolean', description: 'Lock rotation to 90° grain steps when true.' },
        layerToggles: {
          type: 'object',
          additionalProperties: true,
          description: 'Map of craft layer name to boolean visibility (e.g. { "PUNCH": true, "SEW_LINE": false }).',
        },
      },
      async execute(args) {
        const proj = ctx.get('projector');
        if (!proj) throw new Error('projector plugin is not loaded.');
        const cal = proj.getCalibration();
        let calChanged = false;
        if (typeof args.presetId === 'string') {
          const preset = CUTTING_MAT_PRESETS.find((p) => p.id === args.presetId);
          if (preset) {
            cal.presetId = preset.id;
            cal.matWidthMm = preset.widthMm;
            cal.matHeightMm = preset.heightMm;
            cal.unit = preset.defaultUnit;
            calChanged = true;
          }
        }
        if (typeof args.matWidthMm === 'number' && Number.isFinite(args.matWidthMm)) {
          cal.matWidthMm = Math.max(80, Math.min(3000, args.matWidthMm));
          cal.presetId = 'custom';
          calChanged = true;
        }
        if (typeof args.matHeightMm === 'number' && Number.isFinite(args.matHeightMm)) {
          cal.matHeightMm = Math.max(80, Math.min(3000, args.matHeightMm));
          cal.presetId = 'custom';
          calChanged = true;
        }
        if (args.unit === 'mm' || args.unit === 'in') {
          cal.unit = args.unit;
          calChanged = true;
        }
        if (calChanged) proj.setCalibration(cal);

        const nest = proj.getNestState();
        const ir = getLunar().getActiveIr();
        const panelNames = ir ? Object.keys(ir.panels) : Object.keys(nest.pieces);
        if (typeof args.focusPiece === 'string') {
          const target = args.focusPiece.trim();
          if (!target || target.toLowerCase() === 'all') {
            nest.focusedPanel = null;
          } else {
            nest.focusedPanel = target;
          }
          nest.panXMm = 0;
          nest.panYMm = 0;
        } else if (args.stepPiece === 'next' || args.stepPiece === 'prev') {
          const dir = args.stepPiece === 'next' ? 1 : -1;
          if (panelNames.length > 0) {
            const cur = nest.focusedPanel ?? null;
            if (!cur) {
              nest.focusedPanel = dir > 0 ? panelNames[0] : panelNames[panelNames.length - 1];
            } else {
              const idx = panelNames.indexOf(cur);
              const nextIdx = idx + dir;
              nest.focusedPanel =
                nextIdx < 0 || nextIdx >= panelNames.length ? null : panelNames[nextIdx];
            }
            nest.panXMm = 0;
            nest.panYMm = 0;
          }
        }
        if (typeof args.panXMm === 'number' && Number.isFinite(args.panXMm)) {
          nest.panXMm = Number(args.panXMm.toFixed(1));
        }
        if (typeof args.panYMm === 'number' && Number.isFinite(args.panYMm)) {
          nest.panYMm = Number(args.panYMm.toFixed(1));
        }
        if (
          args.theme === 'dark-fabric' ||
          args.theme === 'light-fabric' ||
          args.theme === 'blueprint-cyan'
        ) {
          nest.theme = args.theme as ProjectorContrastTheme;
        }
        if (typeof args.lineWidthPx === 'number' && Number.isFinite(args.lineWidthPx)) {
          nest.lineWidthPx = Math.max(1, Math.min(6, args.lineWidthPx));
        }
        if (typeof args.showRulerGrid === 'boolean') nest.showRulerGrid = args.showRulerGrid;
        if (typeof args.seamMatchColors === 'boolean') nest.seamMatchColors = args.seamMatchColors;
        if (typeof args.grainLock === 'boolean') nest.grainLock = args.grainLock;
        if (args.layerToggles && typeof args.layerToggles === 'object') {
          for (const [k, v] of Object.entries(args.layerToggles as Record<string, unknown>)) {
            if (typeof v === 'boolean') nest.visibleLayers[k] = v;
          }
        }
        proj.setNestState(nest);
        return { ok: true, calibration: proj.getCalibration(), nest: proj.getNestState() };
      },
    },
    {
      name: 'lunar_arrange_projector_piece',
      description:
        'Move, rotate, mirror, or hide/show a pattern piece on the cutting-table mat, or run autoNest (optionally nudging pieces clear of leather scar avoidance markers).',
      parameters: {
        panel: { type: 'string', description: 'Panel name to move/transform (omit when autoNest=true).' },
        xMm: { type: 'number', description: 'Absolute center X coordinate on cutting mat (mm).' },
        yMm: { type: 'number', description: 'Absolute center Y coordinate on cutting mat (mm).' },
        dxMm: { type: 'number', description: 'Relative X shift in mm.' },
        dyMm: { type: 'number', description: 'Relative Y shift in mm.' },
        rotationDeg: { type: 'number', description: 'Piece rotation in degrees (0..359).' },
        mirrorX: { type: 'boolean', description: 'Horizontal mirror (cut on reverse side / paired L-R).' },
        mirrorY: { type: 'boolean', description: 'Vertical mirror.' },
        hidden: { type: 'boolean', description: 'Hide or show this piece on the projector output.' },
        autoNest: { type: 'boolean', description: 'Re-pack all pieces cleanly inside the cutting mat.' },
        avoidScars: {
          type: 'boolean',
          description: 'When true, nudge any visible pieces that overlap leather scar avoidance markers.',
        },
      },
      async execute(args) {
        const proj = ctx.get('projector');
        if (!proj) throw new Error('projector plugin is not loaded.');
        const ir = getLunar().getActiveIr();
        const cal = proj.getCalibration();
        const getCutDims = (p: { width?: number; height?: number; outline?: Array<{ x: number; y: number }> }) => {
          const b = p.outline && p.outline.length > 0 ? boundsOfPointSets([p.outline]) : null;
          return {
            widthMm: Math.max(12, b ? b.maxX - b.minX : (p.width ?? 120)),
            heightMm: Math.max(12, b ? b.maxY - b.minY : (p.height ?? 120)),
          };
        };
        if (args.autoNest === true) {
          const pieces = ir
            ? Object.entries(ir.panels).map(([panelName, p]) => ({
                panelName,
                ...getCutDims(p),
              }))
            : [];
          proj.resetNestForPieces(pieces);
        } else if (typeof args.panel === 'string' && args.panel.trim()) {
          const panel = args.panel.trim();
          const prev = proj.getNestState().pieces[panel];
          const curX = prev?.xMm ?? cal.matWidthMm * 0.5;
          const curY = prev?.yMm ?? cal.matHeightMm * 0.5;
          proj.updatePiecePlacement(panel, {
            ...(typeof args.xMm === 'number'
              ? { xMm: args.xMm }
              : typeof args.dxMm === 'number'
                ? { xMm: Number((curX + args.dxMm).toFixed(1)) }
                : {}),
            ...(typeof args.yMm === 'number'
              ? { yMm: args.yMm }
              : typeof args.dyMm === 'number'
                ? { yMm: Number((curY + args.dyMm).toFixed(1)) }
                : {}),
            ...(typeof args.rotationDeg === 'number'
              ? { rotationDeg: ((args.rotationDeg % 360) + 360) % 360 }
              : {}),
            ...(typeof args.mirrorX === 'boolean' ? { mirrorX: args.mirrorX } : {}),
            ...(typeof args.mirrorY === 'boolean' ? { mirrorY: args.mirrorY } : {}),
            ...(typeof args.hidden === 'boolean' ? { hidden: args.hidden } : {}),
          });
        } else if (args.avoidScars !== true) {
          throw new Error('Provide panel name or set autoNest=true.');
        }

        const shiftedToAvoidScars: string[] = [];
        const remainingOverlaps: Array<{ panelName: string; scarIds: string[] }> = [];
        if (args.avoidScars === true && ir) {
          const nextNest = proj.getNestState();
          if (nextNest.scars.length > 0) {
            for (const [panelName, p] of Object.entries(ir.panels)) {
              const pl = nextNest.pieces[panelName];
              if (!pl || pl.hidden) continue;
              const { widthMm, heightMm } = getCutDims(p);
              let moved = false;
              for (let pass = 0; pass < 6; pass += 1) {
                let passMoved = false;
                for (const scar of nextNest.scars) {
                  const shifted = computeOrientedRectScarAvoidanceShift(
                    widthMm,
                    heightMm,
                    pl.xMm,
                    pl.yMm,
                    pl.rotationDeg,
                    scar,
                    cal.matWidthMm,
                    cal.matHeightMm,
                  );
                  if (shifted) {
                    pl.xMm = shifted.xMm;
                    pl.yMm = shifted.yMm;
                    moved = true;
                    passMoved = true;
                  }
                }
                if (!passMoved) break;
              }
              if (moved) shiftedToAvoidScars.push(panelName);
              const unresolved = nextNest.scars
                .filter((sc) =>
                  doesOrientedRectOverlapCircle(
                    widthMm,
                    heightMm,
                    pl.xMm,
                    pl.yMm,
                    pl.rotationDeg,
                    sc.xMm,
                    sc.yMm,
                    sc.radiusMm,
                  ),
                )
                .map((sc) => sc.id);
              if (unresolved.length > 0) {
                remainingOverlaps.push({ panelName, scarIds: unresolved });
              }
            }
            if (shiftedToAvoidScars.length > 0) {
              proj.setNestState(nextNest);
            }
          }
        }

        const latest = proj.getNestState();
        const outOfBoundsPanels: string[] = [];
        const infeasiblePanels: string[] = [];
        if (ir) {
          for (const [panelName, p] of Object.entries(ir.panels)) {
            const { widthMm, heightMm } = getCutDims(p);
            if (!canRectFitInMat(widthMm, heightMm, cal.matWidthMm, cal.matHeightMm)) {
              infeasiblePanels.push(panelName);
            }
            const pl = latest.pieces[panelName];
            if (!pl || pl.hidden) continue;
            const rad = (pl.rotationDeg * Math.PI) / 180;
            const hw = (widthMm * Math.abs(Math.cos(rad)) + heightMm * Math.abs(Math.sin(rad))) * 0.5;
            const hh = (widthMm * Math.abs(Math.sin(rad)) + heightMm * Math.abs(Math.cos(rad))) * 0.5;
            if (
              pl.xMm - hw < -0.5 ||
              pl.xMm + hw > cal.matWidthMm + 0.5 ||
              pl.yMm - hh < -0.5 ||
              pl.yMm + hh > cal.matHeightMm + 0.5
            ) {
              outOfBoundsPanels.push(panelName);
            }
          }
        }

        if (args.autoNest === true) {
          return {
            ok: true,
            autoNested: true,
            pieceCount: Object.keys(latest.pieces).length,
            outOfBoundsPanels,
            infeasiblePanels,
            ...(args.avoidScars === true ? { shiftedToAvoidScars, remainingOverlaps } : {}),
          };
        }
        const panel = typeof args.panel === 'string' ? args.panel.trim() : undefined;
        return {
          ok: true,
          ...(panel ? { panel, placement: latest.pieces[panel] } : {}),
          outOfBoundsPanels,
          infeasiblePanels,
          ...(args.avoidScars === true ? { shiftedToAvoidScars, remainingOverlaps } : {}),
        };
      },
    },
    {
      name: 'lunar_manage_projector_scars',
      description:
        'Add, update, remove, or clear hide-aware leather scar / fabric defect avoidance circles on the cutting mat.',
      parameters: {
        op: { type: 'string', required: true, description: '"add", "update", "remove", or "clear".' },
        id: { type: 'string', description: 'Scar marker ID (for update/remove).' },
        xMm: { type: 'number', description: 'Scar center X on cutting mat in mm.' },
        yMm: { type: 'number', description: 'Scar center Y on cutting mat in mm.' },
        radiusMm: { type: 'number', description: 'Avoidance radius in mm (8..250, default 28).' },
        label: { type: 'string', description: 'Optional scar label (e.g. "Brand Mark", "Scratch").' },
      },
      async execute(args) {
        const proj = ctx.get('projector');
        if (!proj) throw new Error('projector plugin is not loaded.');
        const op = String(args.op ?? '').trim();
        if (op === 'clear') {
          const nest = proj.getNestState();
          proj.setNestState({ ...nest, scars: [] });
          return { ok: true, scars: [] };
        }
        if (op === 'add') {
          const xMm = typeof args.xMm === 'number' ? args.xMm : 150;
          const yMm = typeof args.yMm === 'number' ? args.yMm : 150;
          const radiusMm = typeof args.radiusMm === 'number' ? args.radiusMm : 28;
          const scar = proj.addScarMarker(
            xMm,
            yMm,
            radiusMm,
            typeof args.label === 'string' ? args.label : undefined,
          );
          return { ok: true, scar, scars: proj.getNestState().scars };
        }
        if (op === 'update') {
          const id = String(args.id ?? '').trim();
          if (!id) throw new Error('Scar id is required for update.');
          proj.updateScarMarker(id, {
            ...(typeof args.xMm === 'number' ? { xMm: args.xMm } : {}),
            ...(typeof args.yMm === 'number' ? { yMm: args.yMm } : {}),
            ...(typeof args.radiusMm === 'number' ? { radiusMm: args.radiusMm } : {}),
            ...(typeof args.label === 'string' ? { label: args.label } : {}),
          });
          return { ok: true, scars: proj.getNestState().scars };
        }
        if (op === 'remove') {
          const id = String(args.id ?? '').trim();
          if (!id) throw new Error('Scar id is required for remove.');
          proj.removeScarMarker(id);
          return { ok: true, scars: proj.getNestState().scars };
        }
        throw new Error(`Unsupported scar op '${op}'. Expected add, update, remove, or clear.`);
      },
    },
    {
      name: 'lunar_load_project',
      description:
        'Load a .lunar project into /src/project.lunar from a local disk filePath, inline lunarSource text, or one of the 12 built-in example presets (e.g. "tailored-short-sleeve-top", "tailored-bodice", "lunar-mini-satchel-220", "atelier-shiba-dog-coat"), compile it, and initialize cutting-table nesting.',
      parameters: {
        filePath: { type: 'string', description: 'Local filesystem path to a .lunar file (Node DSH host).' },
        exampleId: {
          type: 'string',
          description:
            'Built-in example slug or relative path (e.g. "tailored-short-sleeve-top", "tailored-bodice", "mens-short-sleeve-work-shirt", "a-line-skirt", "atelier-shiba-dog-coat", "atelier-shiba-bandana", "lunar-mini-satchel-220", "lunar-accordion-zip-bag", "macbook-13-sleeve").',
        },
        lunarSource: { type: 'string', description: 'Inline .lunar DSL source text to load directly.' },
      },
      async execute(args) {
        const vfs = getVfs();
        const lunar = getLunar();
        const EXAMPLE_MAP: Record<string, string> = {
          'tailored-bodice': 'examples/apparel/tailored-bodice-block.lunar',
          'tailored-short-sleeve-top': 'examples/apparel/tailored-short-sleeve-top.lunar',
          'mens-short-sleeve-work-shirt': 'examples/apparel/mens-short-sleeve-work-shirt.lunar',
          'layered-shirt-vest-ensemble': 'examples/apparel/layered-shirt-vest-ensemble.lunar',
          'tailored-studio-waistcoat': 'examples/apparel/dis-fit-study-vest.lunar',
          'draped-collar-capelet': 'examples/apparel/draped-collar-capelet.lunar',
          'a-line-skirt': 'examples/apparel/a-line-skirt.lunar',
          'wide-leg-trousers': 'examples/apparel/wide-leg-trousers.lunar',
          'blank-studio': 'examples/apparel/blank-studio.lunar',
          'atelier-shiba-bandana': 'examples/apparel/atelier-shiba-bandana.lunar',
          'atelier-shiba-dog-coat': 'examples/apparel/atelier-shiba-dog-coat.lunar',
          'macbook-13-sleeve': 'examples/leather/macbook-13-sleeve.lunar',
          'lunar-mini-satchel-220': 'examples/leather/lunar-mini-satchel-220.lunar',
          'lunar-accordion-zip-bag': 'examples/leather/lunar-accordion-zip-bag.lunar',
        };
        let source = typeof args.lunarSource === 'string' ? args.lunarSource : '';
        let loadedFrom = 'inline';
        if (!source.trim()) {
          const rawTarget =
            typeof args.filePath === 'string' && args.filePath.trim()
              ? args.filePath.trim()
              : typeof args.exampleId === 'string' && args.exampleId.trim()
                ? (EXAMPLE_MAP[args.exampleId.trim()] ?? args.exampleId.trim())
                : '';
          if (!rawTarget) {
            return {
              ok: false,
              error: 'Provide filePath, exampleId, or lunarSource.',
              availableExamples: Object.keys(EXAMPLE_MAP),
            };
          }
          const fsSpec: string = 'node:fs/promises';
          const pathSpec: string = 'node:path';
          const urlSpec: string = 'node:url';
          const fsMod = (await import(/* @vite-ignore */ fsSpec)) as typeof import('node:fs/promises');
          const pathMod = (await import(/* @vite-ignore */ pathSpec)) as typeof import('node:path');
          const urlMod = (await import(/* @vite-ignore */ urlSpec)) as typeof import('node:url');
          const pkgDir = pathMod.dirname(urlMod.fileURLToPath(import.meta.url));
          const repoRoot = pathMod.resolve(pkgDir, '../../..');
          const resolved = pathMod.isAbsolute(rawTarget)
            ? rawTarget
            : await fsMod
                .access(pathMod.resolve(process.cwd(), rawTarget))
                .then(() => pathMod.resolve(process.cwd(), rawTarget))
                .catch(() => pathMod.resolve(repoRoot, rawTarget));
          source = await fsMod.readFile(resolved, 'utf8');
          loadedFrom = resolved;
        }

        if (
          proposals.isHumanApprovalTokenRequired() &&
          !proposals.consumeHostDirectWriteToken(args.hostApprovalToken)
        ) {
          throw new Error(
            'EPERM: Direct project load requires a host-issued approval token while strict approval gating is enabled.',
          );
        }
        const entryPath = lunar.getActiveSourcePath() || '/src/project.lunar';
        return await vfs.runExclusiveCommit(async () => {
          const precheck = lunar.compileSource(source, { sourcePath: entryPath, publish: false });
          if (!precheck.ok || !precheck.ir) {
            return {
              ok: false,
              loadedFrom,
              rolledBack: true,
              projectName: lunar.getActiveIr()?.project.name ?? null,
              panels: lunar.getActiveIr() ? Object.keys(lunar.getActiveIr()!.panels) : [],
              diagnostics: precheck.diagnostics,
            };
          }
          const prevSource = (await vfs.exists(entryPath)) ? await vfs.readText(entryPath) : null;
          const prevOverrides = ctx.get('patternEditor')?.getOverrides();
          ctx.get('patternEditor')?.clearAllOverrides();
          await vfs.writeText(entryPath, source);
          const compiled = await lunar.compileFromVfs(entryPath);
          if (!compiled.ok || !compiled.ir) {
            if (prevOverrides) ctx.get('patternEditor')?.setOverrides(prevOverrides);
            if (prevSource !== null) {
              await vfs.writeText(entryPath, prevSource);
              await lunar.compileFromVfs(entryPath);
            }
            return {
              ok: false,
              loadedFrom,
              rolledBack: true,
              projectName: lunar.getActiveIr()?.project.name ?? null,
              panels: lunar.getActiveIr() ? Object.keys(lunar.getActiveIr()!.panels) : [],
              diagnostics: compiled.diagnostics,
            };
          }
          proposals.invalidateDirectWriteTokens();
          if (ctx.get('projector')) {
            const pieces = Object.entries(compiled.ir.panels).map(([panelName, p]) => {
              const b = p.outline && p.outline.length > 0 ? boundsOfPointSets([p.outline]) : null;
              return {
                panelName,
                widthMm: Math.max(12, b ? b.maxX - b.minX : (p.width ?? 120)),
                heightMm: Math.max(12, b ? b.maxY - b.minY : (p.height ?? 120)),
              };
            });
            ctx.get('projector')?.resetNestForPieces(pieces);
          }
          return {
            ok: compiled.ok,
            loadedFrom,
            projectName: compiled.ir.project.name ?? null,
            panels: Object.keys(compiled.ir.panels),
            diagnostics: compiled.diagnostics,
          };
        });
      },
    },
    {
      name: 'lunar_export_fabrication',
      description:
        'Export cut-ready 1:1 fabrication artifacts from VFS (/out/project.svg, /out/project.dxf, /out/project-a4.pdf, /out/project-a0.pdf, /out/bom.json) to a local filesystem directory on disk.',
      parameters: {
        outDir: { type: 'string', required: true, description: 'Target output directory on disk.' },
        formats: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional subset of ["svg", "dxf", "pdf-a4", "pdf-a0", "bom"]. Defaults to all available.',
        },
      },
      async execute(args) {
        const outDir = String(args.outDir ?? '').trim();
        if (!outDir) throw new Error('outDir is required.');
        const vfs = getVfs();
        const fsSpec: string = 'node:fs/promises';
        const pathSpec: string = 'node:path';
        const fsMod = (await import(/* @vite-ignore */ fsSpec)) as typeof import('node:fs/promises');
        const pathMod = (await import(/* @vite-ignore */ pathSpec)) as typeof import('node:path');
        const resolvedDir = pathMod.resolve(process.cwd(), outDir);
        await fsMod.mkdir(resolvedDir, { recursive: true });

        const FORMAT_TO_VFS: Record<string, { vfsPath: string; fileName: string }> = {
          svg: { vfsPath: '/out/project.svg', fileName: 'project.svg' },
          dxf: { vfsPath: '/out/project.dxf', fileName: 'project.dxf' },
          'pdf-a4': { vfsPath: '/out/project-a4.pdf', fileName: 'project-a4.pdf' },
          'pdf-a0': { vfsPath: '/out/project-a0.pdf', fileName: 'project-a0.pdf' },
          bom: { vfsPath: '/out/bom.json', fileName: 'bom.json' },
          manifest: {
            vfsPath: '/out/fabrication-manifest.json',
            fileName: 'fabrication-manifest.json',
          },
        };
        const requested =
          Array.isArray(args.formats) && args.formats.length > 0
            ? args.formats.map(String)
            : Object.keys(FORMAT_TO_VFS);

        const written: Array<{ format: string; path: string; bytes: number }> = [];
        for (const fmt of requested) {
          const spec = FORMAT_TO_VFS[fmt];
          if (!spec) continue;
          if (!(await vfs.exists(spec.vfsPath))) continue;
          const bytes = await vfs.readBytes(spec.vfsPath);
          const dest = pathMod.join(resolvedDir, spec.fileName);
          await fsMod.writeFile(dest, bytes);
          written.push({ format: fmt, path: dest, bytes: bytes.byteLength });
        }
        return { ok: true, outDir: resolvedDir, files: written };
      },
    },
    {
      name: 'lunar_apply_proposal',
      description:
        'Commit a pending guarded VFS overlay proposal (from lunar_propose_edit, lunar_patch_param, or lunar_auto_optimize) into live /src and recompile.',
      parameters: {
        proposalId: { type: 'string', required: true, description: 'Pending proposal ID (e.g. "proposal-1").' },
        approvalToken: {
          type: 'string',
          description: 'Optional human approval token required when strict approval gating is enabled.',
        },
      },
      async execute(args) {
        const id = String(args.proposalId ?? args.id ?? '').trim();
        if (!id) throw new Error('proposalId is required.');
        const applied = await proposals.apply(id, {
          actor: 'agent',
          approvalToken: typeof args.approvalToken === 'string' ? args.approvalToken : undefined,
        });
        return { ok: true, proposal: applied };
      },
    },
    {
      name: 'lunar_discard_proposal',
      description: 'Discard a pending guarded VFS overlay proposal without modifying live /src.',
      parameters: {
        proposalId: { type: 'string', required: true, description: 'Pending proposal ID.' },
      },
      async execute(args) {
        const id = String(args.proposalId ?? args.id ?? '').trim();
        if (!id) throw new Error('proposalId is required.');
        const discarded = proposals.discard(id, { actor: 'agent' });
        return { ok: true, proposal: discarded };
      },
    },
    {
      name: 'lunar_set_mannequin',
      description:
        'Switch the parametric mannequin size preset (female-xs..xl, male-s..xl, dog-s..l) or custom body measurements in mm without altering the 2D pattern.',
      parameters: {
        preset: { type: 'string', description: 'Mannequin preset ID (e.g. "female-l", "male-m", "dog-m").' },
        bustMm: { type: 'number', description: 'Custom bust/chest circumference in mm.' },
        waistMm: { type: 'number', description: 'Custom waist circumference in mm.' },
        hipMm: { type: 'number', description: 'Custom hip circumference in mm.' },
        shoulderWidthMm: { type: 'number', description: 'Custom shoulder width in mm.' },
        heightMm: { type: 'number', description: 'Custom stature height in mm.' },
      },
      async execute(args) {
        const man = ctx.get('mannequin');
        if (!man) throw new Error('mannequin plugin is not loaded.');
        if (typeof args.preset === 'string' && args.preset.trim()) {
          man.setPresetOverride(args.preset.trim());
        }
        const meas: Record<string, number> = {};
        if (typeof args.bustMm === 'number') meas.bust = args.bustMm;
        if (typeof args.waistMm === 'number') meas.waist = args.waistMm;
        if (typeof args.hipMm === 'number') meas.hip = args.hipMm;
        if (typeof args.shoulderWidthMm === 'number') meas.shoulderWidth = args.shoulderWidthMm;
        if (typeof args.heightMm === 'number') meas.height = args.heightMm;
        if (Object.keys(meas).length > 0) {
          man.setMeasurementOverrides(meas);
        }
        const primary = man.getPrimaryMannequin();
        return {
          ok: true,
          preset: primary?.preset ?? null,
          measurementsMm: primary?.measurementsMm ?? null,
          fitAudit: man.getFitAudit(),
        };
      },
    },
    {
      name: 'lunar_set_material',
      description:
        'Update material color (hex) or surface properties (roughness, clearcoat, grain_angle, thickness) on a named material or a single isolated panel (auto-forking shared materials), then recompile.',
      parameters: {
        panel: { type: 'string', description: 'Optional panel name to isolate and restyle independently.' },
        material: { type: 'string', description: 'Optional shared material block name.' },
        baseColorHex: { type: 'string', description: 'Hex color string such as "#7C8F7B".' },
        roughness: { type: 'string', description: 'Surface roughness literal (e.g. "75%").' },
        clearcoat: { type: 'string', description: 'Clearcoat literal (e.g. "12%").' },
        grainAngle: { type: 'string', description: 'Grain orientation literal (e.g. "0deg", "45deg", "90deg").' },
      },
      async execute(args) {
        const vfs = getVfs();
        const lunar = getLunar();
        const entryPath = lunar.getActiveSourcePath() || '/src/project.lunar';
        const cmdProjectEpoch = proposals.getProjectEpoch();
        if (
          proposals.isHumanApprovalTokenRequired() &&
          !proposals.consumeHostDirectWriteToken(args.hostApprovalToken)
        ) {
          throw new Error(
            'EPERM: Direct material source edits require a host-issued approval token while strict approval gating is enabled. Use lunar_patch_param instead.',
          );
        }
        return await vfs.runExclusiveCommit(async () => {
          if (proposals.getProjectEpoch() !== cmdProjectEpoch) {
            throw new Error('EPERM: Queued material mutation aborted because the active project switched.');
          }
          const ir = lunar.getActiveIr();
          if (!ir) throw new Error('No compiled project loaded.');
          const prevSource = await vfs.readText(entryPath);
          let source = prevSource;
          let targetMat = typeof args.material === 'string' && args.material.trim() ? args.material.trim() : '';

          if (typeof args.panel === 'string' && args.panel.trim()) {
            const panel = args.panel.trim();
            if (!ir.panels[panel]) throw new Error(`Unknown panel '${panel}'.`);
            const forked = forkMaterialForPanelIfShared(source, ir, panel);
            source = forked.source;
            targetMat = forked.materialName;
          }
          if (!targetMat) {
            targetMat = Object.keys(ir.materials)[0] ?? '';
          }
          if (!targetMat) throw new Error('No material block found in active project.');

          if (typeof args.baseColorHex === 'string' && args.baseColorHex.trim()) {
            source = patchLunarBlockProperty(
              source,
              'material',
              targetMat,
              'base_color',
              JSON.stringify(args.baseColorHex.trim()),
            );
          }
          if (typeof args.roughness === 'string' && args.roughness.trim()) {
            source = patchLunarBlockProperty(source, 'material', targetMat, 'roughness', args.roughness.trim());
          }
          if (typeof args.clearcoat === 'string' && args.clearcoat.trim()) {
            source = patchLunarBlockProperty(source, 'material', targetMat, 'clearcoat', args.clearcoat.trim());
          }
          if (typeof args.grainAngle === 'string' && args.grainAngle.trim()) {
            source = patchLunarBlockProperty(source, 'material', targetMat, 'grain_angle', args.grainAngle.trim());
          }

          const precheck = lunar.compileSource(source, { sourcePath: entryPath, publish: false });
          if (!precheck.ok || !precheck.ir) {
            return {
              ok: false,
              rolledBack: true,
              material: targetMat,
              panel: typeof args.panel === 'string' ? args.panel : null,
              diagnostics: precheck.diagnostics,
            };
          }
          await vfs.writeText(entryPath, source);
          const compiled = await lunar.compileFromVfs(entryPath);
          if (!compiled.ok || !compiled.ir) {
            await vfs.writeText(entryPath, prevSource);
            await lunar.compileFromVfs(entryPath);
            return {
              ok: false,
              rolledBack: true,
              material: targetMat,
              panel: typeof args.panel === 'string' ? args.panel : null,
              diagnostics: compiled.diagnostics,
            };
          }
          return {
            ok: compiled.ok,
            material: targetMat,
            panel: typeof args.panel === 'string' ? args.panel : null,
            diagnostics: compiled.diagnostics,
          };
        });
      },
    },
    {
      name: 'lunar_write_project',
      description:
        'Author or replace the entire /src/project.lunar design from scratch, compiling and validating immediately (automatically rolling back if compilation fails and returning exact diagnostics).',
      parameters: {
        projectLabel: { type: 'string', required: true, description: 'Designer-facing project title.' },
        source: { type: 'string', required: true, description: 'Complete valid lunarstitch 0.2 .lunar source code.' },
      },
      async execute(args) {
        const vfs = getVfs();
        const lunar = getLunar();
        if (
          proposals.isHumanApprovalTokenRequired() &&
          !proposals.consumeHostDirectWriteToken(args.hostApprovalToken)
        ) {
          throw new Error(
            'EPERM: Direct full-file source writes require a host-issued approval token while strict approval gating is enabled. Use lunar_propose_edit instead.',
          );
        }
        const entryPath = lunar.getActiveSourcePath() || '/src/project.lunar';
        const nextSource = typeof args.source === 'string' ? args.source.trim() : '';
        if (!nextSource) throw new Error('source must be a non-empty .lunar string.');
        const candidateText = nextSource + '\n';
        return await vfs.runExclusiveCommit(async () => {
          const prevSource = (await vfs.exists(entryPath)) ? await vfs.readText(entryPath) : null;
          const precheck = lunar.compileSource(candidateText, { sourcePath: entryPath, publish: false });
          if (!precheck.ok || !precheck.ir) {
            return { ok: false, rolledBack: true, diagnostics: precheck.diagnostics };
          }
          await vfs.writeText(entryPath, candidateText);
          const compiled = await lunar.compileFromVfs(entryPath);
          if (!compiled.ok || !compiled.ir) {
            if (prevSource !== null) {
              await vfs.writeText(entryPath, prevSource);
              await lunar.compileFromVfs(entryPath);
            }
            return { ok: false, rolledBack: true, diagnostics: compiled.diagnostics };
          }
          ctx.get('patternEditor')?.clearAllOverrides();
          ctx.get('embellishment')?.clearPlacements();
          ctx.get('mannequin')?.setPresetOverride(null);
          ctx.get('mannequin')?.resetMeasurementOverrides();
          const panels = Object.values(compiled.ir.panels);
          if (ctx.get('projector') && panels.length > 0) {
            ctx.get('projector')?.resetNestForPieces(
              panels.map((p) => {
                const b = p.outline && p.outline.length > 0 ? boundsOfPointSets([p.outline]) : null;
                return {
                  panelName: p.name,
                  widthMm: Math.max(12, b ? b.maxX - b.minX : p.width),
                  heightMm: Math.max(12, b ? b.maxY - b.minY : p.height),
                };
              }),
            );
          }
          return {
            ok: true,
            projectName: compiled.ir.project.name || String(args.projectLabel ?? 'AI Authored Design'),
            panelCount: panels.length,
            seamCount: Object.keys(compiled.ir.seams).length,
            diagnostics: compiled.diagnostics,
          };
        });
      },
    },
  ];

  // Enforce strict host-issued direct-write tokens across ALL mutating native tools
  // (excluding the 3 tools that already enforce & consume hostApprovalToken inline).
  const STRICT_GATED_NATIVE_MUTATION_TOOLS = new Set([
    'lunar_edit_draft_node',
    'lunar_edit_draft_curve',
    'lunar_edit_draft_dart',
    'lunar_reset_draft',
    'lunar_place_ornament',
    'lunar_update_ornament',
    'lunar_remove_ornament',
    'lunar_configure_projector',
    'lunar_arrange_projector_piece',
    'lunar_manage_projector_scars',
    'lunar_set_mannequin',
  ]);
  return rawTools.map((tool) => {
    if (!STRICT_GATED_NATIVE_MUTATION_TOOLS.has(tool.name)) return tool;
    const origExecute = tool.execute;
    return {
      ...tool,
      async execute(args: Record<string, unknown>) {
        if (
          proposals.isHumanApprovalTokenRequired() &&
          !proposals.consumeHostDirectWriteToken(args.hostApprovalToken)
        ) {
          throw new Error(
            `EPERM: Native mutation '${tool.name}' requires a host-issued approval token while strict approval gating is enabled.`,
          );
        }
        return await origExecute(args);
      },
    };
  });
}
