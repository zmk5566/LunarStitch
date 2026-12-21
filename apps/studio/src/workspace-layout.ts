import type React from 'react';

export type CenterViewMode = 'split' | '3d' | '2d' | 'draft';
export type SplitDirection = 'vertical' | 'horizontal';

export interface WorkspaceLayoutState {
  leftOpen: boolean;
  leftWidth: number;
  projectorOpen: boolean;
  projectorWidth: number;
  projectorExpanded: boolean;
  rightOpen: boolean;
  rightWidth: number;
  inspectorWidth: number;
  centerView: CenterViewMode;
  splitDirection: SplitDirection;
  splitRatio: number;
  techMode: boolean;
}

export const LAYOUT_LIMITS = {
  leftMin: 248,
  leftMax: 440,
  projectorMin: 300,
  projectorMax: 680,
  rightMin: 280,
  rightMax: 540,
  inspectorMin: 280,
  inspectorMax: 560,
  splitMin: 0.22,
  splitMax: 0.78,
} as const;

export const DEFAULT_WORKSPACE_LAYOUT: WorkspaceLayoutState = {
  leftOpen: true,
  leftWidth: 292,
  projectorOpen: false,
  projectorWidth: 376,
  projectorExpanded: false,
  rightOpen: true,
  rightWidth: 348,
  inspectorWidth: 360,
  centerView: 'split',
  splitDirection: 'vertical',
  splitRatio: 0.58,
  techMode: false,
};

const STORAGE_KEY = 'lunarstitch.studio.layout.v2';

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function loadWorkspaceLayout(): WorkspaceLayoutState {
  if (typeof window === 'undefined') return { ...DEFAULT_WORKSPACE_LAYOUT };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_WORKSPACE_LAYOUT };
    const parsed = JSON.parse(raw) as Partial<WorkspaceLayoutState>;
    const rawView = (parsed as { centerView?: unknown }).centerView;
    const migratedFromProject = rawView === 'project';
    const centerView: CenterViewMode =
      rawView === '3d' || rawView === '2d' || rawView === 'split' || rawView === 'draft'
        ? rawView
        : DEFAULT_WORKSPACE_LAYOUT.centerView;
    const splitDirection: SplitDirection =
      parsed.splitDirection === 'horizontal' || parsed.splitDirection === 'vertical'
        ? parsed.splitDirection
        : DEFAULT_WORKSPACE_LAYOUT.splitDirection;

    return {
      leftOpen:
        typeof parsed.leftOpen === 'boolean' ? parsed.leftOpen : DEFAULT_WORKSPACE_LAYOUT.leftOpen,
      leftWidth: clampNumber(
        typeof parsed.leftWidth === 'number'
          ? parsed.leftWidth
          : DEFAULT_WORKSPACE_LAYOUT.leftWidth,
        LAYOUT_LIMITS.leftMin,
        LAYOUT_LIMITS.leftMax,
      ),
      projectorOpen:
        typeof parsed.projectorOpen === 'boolean'
          ? parsed.projectorOpen
          : migratedFromProject || DEFAULT_WORKSPACE_LAYOUT.projectorOpen,
      projectorWidth: clampNumber(
        typeof parsed.projectorWidth === 'number'
          ? parsed.projectorWidth
          : DEFAULT_WORKSPACE_LAYOUT.projectorWidth,
        LAYOUT_LIMITS.projectorMin,
        LAYOUT_LIMITS.projectorMax,
      ),
      projectorExpanded:
        typeof parsed.projectorExpanded === 'boolean'
          ? parsed.projectorExpanded
          : DEFAULT_WORKSPACE_LAYOUT.projectorExpanded,
      rightOpen:
        typeof parsed.rightOpen === 'boolean'
          ? parsed.rightOpen
          : DEFAULT_WORKSPACE_LAYOUT.rightOpen,
      rightWidth: clampNumber(
        typeof parsed.rightWidth === 'number'
          ? parsed.rightWidth
          : DEFAULT_WORKSPACE_LAYOUT.rightWidth,
        LAYOUT_LIMITS.rightMin,
        LAYOUT_LIMITS.rightMax,
      ),
      inspectorWidth: clampNumber(
        typeof parsed.inspectorWidth === 'number'
          ? parsed.inspectorWidth
          : DEFAULT_WORKSPACE_LAYOUT.inspectorWidth,
        LAYOUT_LIMITS.inspectorMin,
        LAYOUT_LIMITS.inspectorMax,
      ),
      centerView,
      splitDirection,
      splitRatio: clampNumber(
        typeof parsed.splitRatio === 'number'
          ? parsed.splitRatio
          : DEFAULT_WORKSPACE_LAYOUT.splitRatio,
        LAYOUT_LIMITS.splitMin,
        LAYOUT_LIMITS.splitMax,
      ),
      techMode:
        typeof parsed.techMode === 'boolean' ? parsed.techMode : DEFAULT_WORKSPACE_LAYOUT.techMode,
    };
  } catch {
    return { ...DEFAULT_WORKSPACE_LAYOUT };
  }
}

export function saveWorkspaceLayout(state: WorkspaceLayoutState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota / private-mode errors
  }
}

/**
 * Smooth, flicker-free drag helper for vertical/horizontal split dividers.
 */
export function startPaneResizeDrag(
  event: React.PointerEvent<HTMLDivElement>,
  options: {
    axis: 'x' | 'y';
    onMove: (deltaPx: number, clientPos: number) => void;
    onEnd?: () => void;
  },
): void {
  if (event.button !== 0) return;
  event.preventDefault();

  const startPos = options.axis === 'x' ? event.clientX : event.clientY;
  const cursor = options.axis === 'x' ? 'col-resize' : 'row-resize';
  const prevCursor = document.body.style.cursor;
  const prevUserSelect = document.body.style.userSelect;
  document.body.style.cursor = cursor;
  document.body.style.userSelect = 'none';

  const handleMove = (e: PointerEvent) => {
    const currentPos = options.axis === 'x' ? e.clientX : e.clientY;
    options.onMove(currentPos - startPos, currentPos);
  };

  const cleanup = () => {
    window.removeEventListener('pointermove', handleMove);
    window.removeEventListener('pointerup', cleanup);
    window.removeEventListener('pointercancel', cleanup);
    document.body.style.cursor = prevCursor;
    document.body.style.userSelect = prevUserSelect;
    options.onEnd?.();
  };

  window.addEventListener('pointermove', handleMove);
  window.addEventListener('pointerup', cleanup);
  window.addEventListener('pointercancel', cleanup);
}
