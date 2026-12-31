import { Context, Service } from '@deepseek-ai/cordis';
import { hashCanonicalJson } from '@lunarstitch/core';
import { VirtualComputedMount } from '@lunarstitch/vfs';
import {
  applyDraftOverridesToIr,
  attachCrossPanelMirrors,
  cloneDraftOverrides,
  createEmptyDraftOverrides,
  extractPanelDraftContour,
  hasAnyDraftOverrides,
  type PanelDraftContour,
  type PanelGeometryOverride,
  type PatternDraftOverrides,
} from './contour-model.ts';
import { computeSeamWalkAudit, type SeamWalkAudit } from './seam-walk.ts';

declare module '@deepseek-ai/cordis' {
  interface Context {
    patternEditor: PatternEditorService;
  }
}

/**
 * First-class Cordis plugin service (`ctx.patternEditor`) providing:
 * 1. Non-destructive Point + Cubic Bézier + Dart geometric drafting overrides
 * 2. Automatic IR transformation hook so 3D wrap, CDT mesh, AVBD physics, SVG, DXF & PDF stay synced
 * 3. Live Walk-Seam length differential auditing across joined garment/bag edges
 * 4. Virtual VFS mount at `/draft` exposing editable contours, overrides, and seam-walk reports
 */
let nextPatternEditorInstanceId = 0;

export class PatternEditorService extends Service {
  static inject = ['vfs', 'lunar'];

  private readonly instanceId = ++nextPatternEditorInstanceId;
  private overrides: PatternDraftOverrides = createEmptyDraftOverrides();
  /** Snapshot of clean parametric base contours captured immediately before applying overrides. */
  private baseContours = new Map<string, PanelDraftContour>();
  private stateVersion = 0;

  constructor(ctx: Context) {
    super(ctx, 'patternEditor');

    // 1. Register IR transformer so every compilation applies active geometric draft edits
    ctx.lunar.registerIrTransformer(
      {
        id: 'pattern-editor-draft-overrides',
        label: 'Direct 2D Point/Bézier/Dart Draft Overrides',
        domain: 'pattern-editor',
        priority: 10,
        transform: (ir, context) => {
          // Only update shared live baseContours during published compiles so
          // speculative/candidate compiles (`publish: false`) NEVER pollute active Draft state.
          if (context?.publish !== false) {
            this.baseContours.clear();
            for (const panelName of Object.keys(ir.panels)) {
              const base = extractPanelDraftContour(ir, panelName, null);
              if (base) this.baseContours.set(panelName, base);
            }
            attachCrossPanelMirrors(this.baseContours, ir);
          }
          // Apply non-destructive user deltas cleanly on top of this IR instance
          applyDraftOverridesToIr(ir, this.overrides);
        },
      },
      ctx,
    );

    // 2. Mount read-only virtual VFS directory `/draft` (auto-unmounts when plugin unloads!)
    const draftMount = new VirtualComputedMount(() => this.buildVirtualFiles());
    ctx.vfs.mount('/draft', draftMount, ctx);
  }

  getStateVersion(): number {
    return this.stateVersion;
  }

  getStateSignature(): string {
    return `pe${this.instanceId}:v${this.stateVersion}:${hashCanonicalJson(this.overrides).slice(0, 16)}`;
  }

  getOverrides(): PatternDraftOverrides {
    return cloneDraftOverrides(this.overrides);
  }

  hasOverrides(panelName?: string): boolean {
    return hasAnyDraftOverrides(this.overrides, panelName);
  }

  setOverrides(next: PatternDraftOverrides): void {
    this.overrides = cloneDraftOverrides(next);
    this.stateVersion += 1;
  }

  setPanelOverride(panelName: string, panelOverride: PanelGeometryOverride | null): void {
    const next = cloneDraftOverrides(this.overrides);
    if (!panelOverride) {
      delete next.panels[panelName];
    } else {
      next.panels[panelName] = structuredClone(panelOverride);
    }
    this.overrides = next;
    this.stateVersion += 1;
  }

  clearPanelOverride(panelName: string): void {
    this.setPanelOverride(panelName, null);
  }

  clearAllOverrides(): void {
    if (!hasAnyDraftOverrides(this.overrides)) return;
    this.overrides = createEmptyDraftOverrides();
    this.stateVersion += 1;
  }

  /**
   * Returns the clean parametric base contour (before draft deltas) for exact delta computation.
   */
  getBaseContour(panelName: string): PanelDraftContour | null {
    const cached = this.baseContours.get(panelName);
    if (cached) return structuredClone(cached);
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) return null;
    const map = new Map<string, PanelDraftContour>();
    for (const name of Object.keys(ir.panels)) {
      const c = extractPanelDraftContour(ir, name, null);
      if (c) map.set(name, c);
    }
    attachCrossPanelMirrors(map, ir);
    const found = map.get(panelName);
    return found ? structuredClone(found) : null;
  }

  /**
   * Returns all clean parametric base contours (with cross-panel mirror metadata) keyed by panel name.
   */
  getAllBaseContours(): Record<string, PanelDraftContour> {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) return {};
    if (this.baseContours.size > 0) {
      const out: Record<string, PanelDraftContour> = {};
      for (const [k, v] of this.baseContours.entries()) {
        if (ir.panels[k]) out[k] = structuredClone(v);
      }
      return out;
    }
    const map = new Map<string, PanelDraftContour>();
    for (const name of Object.keys(ir.panels)) {
      const c = extractPanelDraftContour(ir, name, null);
      if (c) map.set(name, c);
    }
    attachCrossPanelMirrors(map, ir);
    return Object.fromEntries(map.entries());
  }

  /**
   * Returns the active editable contour (parametric base + user point/Bézier/dart overrides).
   */
  getEditableContour(panelName: string): PanelDraftContour | null {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) return null;
    const base = this.baseContours.get(panelName);
    if (!base) return extractPanelDraftContour(ir, panelName, this.overrides.panels[panelName]);
    // Re-apply latest override deltas cleanly onto the clean base contour
    return this.materializeContourFromBase(base, this.overrides.panels[panelName] ?? null);
  }

  getAllEditableContours(): Record<string, PanelDraftContour> {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) return {};
    const out: Record<string, PanelDraftContour> = {};
    for (const panelName of Object.keys(ir.panels)) {
      const c = this.getEditableContour(panelName);
      if (c) out[panelName] = c;
    }
    return out;
  }

  getSeamWalkAudit(): SeamWalkAudit | null {
    const ir = this.ctx.lunar.getActiveIr();
    if (!ir) return null;
    return computeSeamWalkAudit(ir);
  }

  private materializeContourFromBase(
    base: PanelDraftContour,
    panelOv: PanelGeometryOverride | null,
  ): PanelDraftContour {
    if (!panelOv) return structuredClone(base);
    const nodes = base.nodes.map((n) => {
      const d = panelOv.nodes[n.id];
      return {
        ...n,
        x: Math.round((n.baseX + (d?.dx ?? 0)) * 100) / 100,
        y: Math.round((n.baseY + (d?.dy ?? 0)) * 100) / 100,
      };
    });
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const segments = base.segments.map((seg) => {
      const start = nodeMap.get(seg.startNodeId)!;
      const end = nodeMap.get(seg.endNodeId)!;
      const dStartX = start.x - start.baseX;
      const dStartY = start.y - start.baseY;
      const dEndX = end.x - end.baseX;
      const dEndY = end.y - end.baseY;
      const sOv = panelOv.segments[seg.id];
      const c1 = {
        x: Math.round((seg.baseC1.x + dStartX + (sOv?.dc1x ?? 0)) * 100) / 100,
        y: Math.round((seg.baseC1.y + dStartY + (sOv?.dc1y ?? 0)) * 100) / 100,
      };
      const c2 = {
        x: Math.round((seg.baseC2.x + dEndX + (sOv?.dc2x ?? 0)) * 100) / 100,
        y: Math.round((seg.baseC2.y + dEndY + (sOv?.dc2y ?? 0)) * 100) / 100,
      };
      const curved = sOv?.curved ?? seg.curved;
      // Approximate arc length via current sampled segment
      const pts = curved
        ? (() => {
            const arr = [];
            const steps = seg.sampleSteps;
            for (let i = 0; i <= steps; i += 1) {
              const t = i / steps;
              const u = 1 - t;
              arr.push({
                x: u * u * u * start.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * end.x,
                y: u * u * u * start.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * end.y,
              });
            }
            return arr;
          })()
        : [start, end];
      let len = 0;
      for (let i = 1; i < pts.length; i += 1) {
        len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      }
      return {
        ...seg,
        curved,
        c1,
        c2,
        lengthMm: Math.round(len * 100) / 100,
      };
    });
    const darts = base.darts.map((dart) => {
      const dOv = panelOv.darts[dart.name];
      if (!dOv) return { ...dart };
      const baseX = Math.round((dart.baseX + dOv.dBaseX) * 100) / 100;
      const baseY = Math.round((dart.baseY + dOv.dBaseY) * 100) / 100;
      const apexX = Math.round((dart.apexX + dOv.dApexX) * 100) / 100;
      const apexY = Math.round((dart.apexY + dOv.dApexY) * 100) / 100;
      const widthMm = Math.round(Math.max(4, Math.min(80, dart.widthMm + dOv.dWidthMm)) * 100) / 100;
      const dx = apexX - baseX;
      const dy = apexY - baseY;
      return {
        ...dart,
        baseX,
        baseY,
        apexX,
        apexY,
        widthMm,
        lengthMm: Math.round(Math.hypot(dx, dy) * 100) / 100,
        angleRad: Math.atan2(dy, dx),
      };
    });
    return {
      ...base,
      nodes,
      segments,
      darts,
      modified: hasAnyDraftOverrides({ schemaVersion: 'lunarstitch.pattern-draft/1', panels: { [base.panelName]: panelOv } }, base.panelName),
    };
  }

  private buildVirtualFiles(): Record<string, string | Uint8Array> {
    const contours = this.getAllEditableContours();
    const seamWalk = this.getSeamWalkAudit();
    return {
      'editable-contours.json': JSON.stringify(contours, null, 2) + '\n',
      'overrides.json': JSON.stringify(this.overrides, null, 2) + '\n',
      'seam-walk.json': JSON.stringify(seamWalk, null, 2) + '\n',
    };
  }
}

export const name = 'lunarstitch-pattern-editor';
export const inject = ['vfs', 'lunar'] as const;

export function apply(ctx: Context): void {
  new PatternEditorService(ctx);
}

export * from './contour-model.ts';
export * from './seam-walk.ts';
