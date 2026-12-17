import type { Context } from '@deepseek-ai/cordis';
import type { CompileResult } from '@lunarstitch/core';
import type { VfsDiffEntry, VfsOverlayBranch } from '@lunarstitch/vfs';

export interface GuardedProposal {
  id: string;
  summary: string;
  targetPath: string;
  baseRevision: string;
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
  diff: VfsDiffEntry[];
}

export interface ProposeEditInput {
  path?: string;
  summary: string;
  /** Full replacement content OR targeted search/replace patch. */
  content?: string;
  search?: string;
  replace?: string;
}

/**
 * Guarded Agent transaction manager backed directly by VFS Copy-on-Write
 * Overlays (`ctx.vfs.fork`).
 *
 * Replaces v1's bespoke `candidate-workspace.js`:
 * - Agent edits only mutate an isolated VFS overlay branch.
 * - Compilation runs against overlay source without touching live `/src`.
 * - Apply is strictly a human/host action that verifies `baseRevision` to reject
 *   stale proposals before committing the overlay.
 */
export class GuardedProposalManager {
  private readonly ctx: Context;
  private readonly overlays = new Map<string, VfsOverlayBranch>();
  private readonly records = new Map<string, GuardedProposal>();
  private counter = 0;

  constructor(ctx: Context) {
    this.ctx = ctx;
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

  async propose(input: ProposeEditInput): Promise<GuardedProposal> {
    const targetPath = input.path ?? this.lunar.getActiveSourcePath();
    this.counter += 1;
    const id = `proposal-${this.counter}`;
    const overlay = this.vfs.fork(id);

    let nextText: string;
    if (input.content !== undefined) {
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
      throw new Error('Provide either content or (search + replace)');
    }

    await overlay.writeText(targetPath, nextText);
    const diff = await overlay.diff();
    const compiled = this.lunar.compileSource(nextText, {
      sourcePath: targetPath,
      publish: false,
    });

    const proposal: GuardedProposal = {
      id,
      summary: input.summary,
      targetPath,
      baseRevision: overlay.baseRevision,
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
      diff,
    };

    if (!compiled.ok || diff.length === 0) {
      overlay.discard();
      proposal.status = 'discarded';
    } else {
      this.overlays.set(id, overlay);
    }
    this.records.set(id, proposal);
    return proposal;
  }

  list(): GuardedProposal[] {
    return [...this.records.values()];
  }

  get(id: string): GuardedProposal | undefined {
    return this.records.get(id);
  }

  async apply(id: string): Promise<{ proposal: GuardedProposal; diff: VfsDiffEntry[] }> {
    const record = this.records.get(id);
    const overlay = this.overlays.get(id);
    if (!record || !overlay || record.status !== 'pending') {
      throw new Error(`Proposal '${id}' is not pending`);
    }
    if (!record.compile.ok) {
      throw new Error(`Cannot apply non-compiling proposal '${id}'`);
    }
    const committed = await overlay.commit({ checkStale: true });
    this.overlays.delete(id);
    record.status = 'applied';
    // Recompile live project immediately after commit
    await this.lunar.compileFromVfs(record.targetPath);
    return { proposal: record, diff: committed };
  }

  discard(id: string): GuardedProposal {
    const record = this.records.get(id);
    if (!record) throw new Error(`Unknown proposal '${id}'`);
    const overlay = this.overlays.get(id);
    if (overlay) {
      overlay.discard();
      this.overlays.delete(id);
    }
    record.status = 'discarded';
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
 * Builds the canonical LunarStitch toolset. Each tool operates strictly through
 * `ctx.vfs`, `ctx.lunar`, and `GuardedProposalManager` (never mutating live
 * source without explicit human Apply).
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

  return [
    {
      name: 'lunar_vfs_list',
      description:
        'List files and virtual directories in the LunarStitch VFS (/src, /compiled, /out, /scene).',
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
        'Read any file in the LunarStitch VFS, including editable /src/*.lunar sources, virtual /compiled/ir.json, /compiled/bom.json, /out/fabrication/manifest.json, or /scene/mannequins/*.landmarks.json.',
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
      name: 'lunar_propose_edit',
      description:
        'Propose an edit to a .lunar source file inside an isolated Copy-on-Write VFS overlay branch. Compiles and validates the candidate, returning diagnostics, BOM impact, and a unified diff for explicit human Apply. Never mutates live source directly.',
      parameters: {
        path: { type: 'string', description: 'VFS source path; defaults to active project file' },
        summary: { type: 'string', required: true, description: 'Short summary of the proposed change' },
        content: { type: 'string', description: 'Complete replacement source text' },
        search: { type: 'string', description: 'Exact substring to replace (alternative to content)' },
        replace: { type: 'string', description: 'Replacement text for search' },
      },
      async execute(args) {
        return proposals.propose({
          path: typeof args.path === 'string' ? args.path : undefined,
          summary: String(args.summary ?? 'Proposed edit'),
          content: typeof args.content === 'string' ? args.content : undefined,
          search: typeof args.search === 'string' ? args.search : undefined,
          replace: typeof args.replace === 'string' ? args.replace : undefined,
        });
      },
    },
    {
      name: 'lunar_inspect_mannequin',
      description:
        'Inspect active parametric mannequins, body measurements (mm), anatomical landmarks (m), and 3D panel placement summaries.',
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
          supportForms: mannequinSvc?.getActiveSupportForms().map((f) => ({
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
        'Run the unified AVBD thin-shell continuum physics solver on the active compiled pattern (Interactive step count or deterministic Pro quasi-static equilibrium) and return physical strain, dart closure, seam gap, collision clearance, energy convergence, and /physics VFS paths for closed-loop pattern optimization.',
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
  ];
}
