import {
  cloneEmbellishmentState,
  createEmptyEmbellishmentState,
  embellishmentStatesEqual,
  type EmbellishmentState,
} from '@lunarstitch/plugin-embellishment';
import type {
  MannequinArmMode,
  MannequinLegMode,
  MannequinMeasurementsMm,
} from '@lunarstitch/plugin-mannequin';
import {
  cloneDraftOverrides,
  createEmptyDraftOverrides,
  draftOverridesEqual,
  type PatternDraftOverrides,
} from '@lunarstitch/plugin-pattern-editor';
import type { ProjectorNestState } from '@lunarstitch/plugin-projector';

export type HistoryOrigin = 'user' | 'assistant';

export interface StudioSnapshot {
  source: string;
  mannequinPreset: string | null;
  mannequinMeasurements: Partial<MannequinMeasurementsMm>;
  armDisplayMode: MannequinArmMode;
  legDisplayMode?: MannequinLegMode;
  patternDraftOverrides?: PatternDraftOverrides;
  embellishments?: EmbellishmentState;
  projectorNest?: ProjectorNestState;
}

export interface HistoryEntry {
  id: string;
  label: string;
  origin: HistoryOrigin;
  timestamp: number;
  coalesceKey?: string;
  before: StudioSnapshot;
  after: StudioSnapshot;
}

function cloneSnapshot(snap: StudioSnapshot): StudioSnapshot {
  return {
    source: snap.source,
    mannequinPreset: snap.mannequinPreset,
    mannequinMeasurements: { ...snap.mannequinMeasurements },
    armDisplayMode: snap.armDisplayMode,
    legDisplayMode: snap.legDisplayMode ?? 'off',
    patternDraftOverrides: snap.patternDraftOverrides
      ? cloneDraftOverrides(snap.patternDraftOverrides)
      : createEmptyDraftOverrides(),
    embellishments: snap.embellishments
      ? cloneEmbellishmentState(snap.embellishments)
      : createEmptyEmbellishmentState(),
    ...(snap.projectorNest ? { projectorNest: structuredClone(snap.projectorNest) } : {}),
  };
}

export function snapshotsEqual(a: StudioSnapshot, b: StudioSnapshot): boolean {
  if (a.source !== b.source) return false;
  if (a.mannequinPreset !== b.mannequinPreset) return false;
  if (a.armDisplayMode !== b.armDisplayMode) return false;
  if ((a.legDisplayMode ?? 'off') !== (b.legDisplayMode ?? 'off')) return false;
  const ovA = a.patternDraftOverrides ?? createEmptyDraftOverrides();
  const ovB = b.patternDraftOverrides ?? createEmptyDraftOverrides();
  if (!draftOverridesEqual(ovA, ovB)) return false;
  const embA = a.embellishments ?? createEmptyEmbellishmentState();
  const embB = b.embellishments ?? createEmptyEmbellishmentState();
  if (!embellishmentStatesEqual(embA, embB)) return false;
  if (JSON.stringify(a.projectorNest ?? null) !== JSON.stringify(b.projectorNest ?? null)) return false;
  const keysA = Object.keys(a.mannequinMeasurements) as Array<keyof MannequinMeasurementsMm>;
  const keysB = Object.keys(b.mannequinMeasurements) as Array<keyof MannequinMeasurementsMm>;
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (a.mannequinMeasurements[k] !== b.mannequinMeasurements[k]) return false;
  }
  return true;
}

/**
 * ShallowGroove-inspired linear undo/redo history stack with rapid-gesture
 * coalescing (color wheel drags, sliders, 2D pattern handle drags) and
 * origin tagging (`user` vs `assistant`).
 */
export class StudioHistory {
  private entries: HistoryEntry[] = [];
  private cursor = 0; // Points after the last applied entry (0 = baseline/original)
  private readonly maxEntries: number;
  private readonly coalesceWindowMs: number;
  private seq = 0;

  constructor(options?: { maxEntries?: number; coalesceWindowMs?: number }) {
    this.maxEntries = options?.maxEntries ?? 80;
    this.coalesceWindowMs = options?.coalesceWindowMs ?? 900;
  }

  getEntries(): readonly HistoryEntry[] {
    return this.entries;
  }

  getCursor(): number {
    return this.cursor;
  }

  canUndo(): boolean {
    return this.cursor > 0;
  }

  canRedo(): boolean {
    return this.cursor < this.entries.length;
  }

  getUndoLabel(): string | null {
    return this.cursor > 0 ? this.entries[this.cursor - 1].label : null;
  }

  getRedoLabel(): string | null {
    return this.cursor < this.entries.length ? this.entries[this.cursor].label : null;
  }

  reset(): void {
    this.entries = [];
    this.cursor = 0;
  }

  push(
    before: StudioSnapshot,
    after: StudioSnapshot,
    label: string,
    origin: HistoryOrigin = 'user',
    coalesceKey?: string,
    now = Date.now(),
  ): boolean {
    if (snapshotsEqual(before, after)) return false;

    // Truncate redo tail whenever a new edit branches from an undone state
    if (this.cursor < this.entries.length) {
      this.entries = this.entries.slice(0, this.cursor);
    }

    // Coalesce rapid continuous edits (e.g. color wheel drag or slider scrubbing)
    const prev = this.entries[this.entries.length - 1];
    if (
      prev &&
      coalesceKey &&
      prev.coalesceKey === coalesceKey &&
      prev.origin === origin &&
      now - prev.timestamp <= this.coalesceWindowMs
    ) {
      prev.after = cloneSnapshot(after);
      prev.label = label;
      prev.timestamp = now;
      if (snapshotsEqual(prev.before, prev.after)) {
        this.entries.pop();
        this.cursor = this.entries.length;
      }
      return true;
    }

    this.seq += 1;
    this.entries.push({
      id: `hist-${this.seq}`,
      label,
      origin,
      timestamp: now,
      coalesceKey,
      before: cloneSnapshot(before),
      after: cloneSnapshot(after),
    });

    if (this.entries.length > this.maxEntries) {
      const overflow = this.entries.length - this.maxEntries;
      this.entries.splice(0, overflow);
    }
    this.cursor = this.entries.length;
    return true;
  }

  undo(): { entry: HistoryEntry; snapshot: StudioSnapshot } | null {
    if (!this.canUndo()) return null;
    this.cursor -= 1;
    const entry = this.entries[this.cursor];
    return { entry, snapshot: cloneSnapshot(entry.before) };
  }

  redo(): { entry: HistoryEntry; snapshot: StudioSnapshot } | null {
    if (!this.canRedo()) return null;
    const entry = this.entries[this.cursor];
    this.cursor += 1;
    return { entry, snapshot: cloneSnapshot(entry.after) };
  }

  /**
   * Jump directly to any history position: `0` = original baseline before entry 0,
   * `k` = state immediately after `entries[k - 1]`.
   */
  jumpTo(targetCursor: number): StudioSnapshot | null {
    const clamped = Math.max(0, Math.min(this.entries.length, Math.floor(targetCursor)));
    if (clamped === this.cursor || this.entries.length === 0) return null;
    this.cursor = clamped;
    if (clamped === 0) {
      return cloneSnapshot(this.entries[0].before);
    }
    return cloneSnapshot(this.entries[clamped - 1].after);
  }
}
