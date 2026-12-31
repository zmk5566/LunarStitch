import type { PatternDraftOverrides } from '@lunarstitch/plugin-pattern-editor';
import type { EmbellishmentState } from '@lunarstitch/plugin-embellishment';
import type { MannequinArmMode, MannequinLegMode } from '@lunarstitch/plugin-mannequin';
import type { ProjectorNestState } from '@lunarstitch/plugin-projector';

export type GuestProjectDomain = 'apparel' | 'pets' | 'leather';

export const GUEST_WORKSPACE_SCHEMA = 'lunarstitch.guest-workspace/1' as const;
export const GUEST_PROJECT_SCHEMA = 'lunarstitch.guest-project/1' as const;
export const GUEST_RETENTION_HOURS = 120;
export const GUEST_RETENTION_MS = GUEST_RETENTION_HOURS * 60 * 60 * 1000;
export const GUEST_URGENT_MS = 24 * 60 * 60 * 1000;

export const GUEST_INDEX_VFS_PATH = '/workspace/guest/index.json';
export const guestProjectVfsPath = (id: string): string => `/workspace/guest/items/${id}.json`;

export interface GuestProjectSummary {
  id: string;
  name: string;
  domain: GuestProjectDomain;
  sourceTemplateId: string | null;
  sourceTemplateHash: string | null;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt: number;
  pinned?: boolean;
  thumbnailDataUrl?: string;
  thumbnail2dDataUrl?: string;
}

export interface GuestProjectPayload {
  schemaVersion: typeof GUEST_PROJECT_SCHEMA;
  id: string;
  name: string;
  domain: GuestProjectDomain;
  sourceTemplateId: string | null;
  sourceTemplateHash: string | null;
  source: string;
  mannequinPreset: string | null;
  mannequinMeasurements: Record<string, number>;
  armDisplayMode: MannequinArmMode;
  legDisplayMode?: MannequinLegMode;
  patternDraftOverrides: PatternDraftOverrides;
  embellishments: EmbellishmentState;
  projectorNest?: ProjectorNestState;
  thumbnailDataUrl?: string;
  thumbnail2dDataUrl?: string;
}

export interface GuestWorkspaceIndex {
  schemaVersion: typeof GUEST_WORKSPACE_SCHEMA;
  autoClean120h: boolean;
  projects: GuestProjectSummary[];
}

export interface MinimalVfs {
  exists(path: string): Promise<boolean>;
  readText(path: string): Promise<string>;
  writeText(path: string, content: string): Promise<void>;
  delete(path: string): Promise<void>;
}

/**
 * Styles raw compiled LunarStitch pattern SVG into the warm editorial blueprint aesthetic
 * matching the official starter previews (`apps/studio/public/previews/*-2d.svg`).
 * Returns `null` if the SVG has no cuttable pattern geometry (e.g. an empty blank canvas).
 */
export function styleBlueprintSvgForPreview(rawSvg: string): string | null {
  if (!rawSvg || typeof rawSvg !== 'string') return null;
  const vbMatch = rawSvg.match(/viewBox="([^"]+)"/);
  if (!vbMatch) return null;
  // Require at least one real path element so an empty Blank Canvas falls back to blank-2d.svg
  if (!/<path\b/i.test(rawSvg)) return null;
  const parts = vbMatch[1].trim().split(/\s+/).map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n)) || parts[2] <= 0 || parts[3] <= 0) {
    return null;
  }
  const [vx, vy, vw, vh] = parts;
  const padX = Math.max(12, vw * 0.08);
  const padY = Math.max(12, vh * 0.1);
  const nx = vx - padX;
  const ny = vy - padY;
  const nw = vw + padX * 2;
  const nh = vh + padY * 2;
  const gridStep = Math.max(10, Math.round(Math.max(nw, nh) / 22 / 5) * 5);

  const inner = rawSvg
    .replace(/^[\s\S]*?<svg[^>]*>/, '')
    .replace(/<\/svg>\s*$/, '')
    .replace(/<text\b[^>]*>[\s\S]*?<\/text>/g, '');

  const fmt = (n: number) => Number(n.toFixed(2));

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${fmt(nx)} ${fmt(ny)} ${fmt(nw)} ${fmt(nh)}" preserveAspectRatio="xMidYMid meet">
  <defs>
    <pattern id="ls-grid" width="${gridStep}" height="${gridStep}" patternUnits="userSpaceOnUse">
      <path d="M ${gridStep} 0 L 0 0 0 ${gridStep}" fill="none" stroke="#d8cfc0" stroke-width="0.6" vector-effect="non-scaling-stroke" opacity="0.55" />
    </pattern>
  </defs>
  <style>
    path, circle, line, polyline, polygon { vector-effect: non-scaling-stroke; }
    #CUT path { fill: #efe7d9; stroke: #1e2430; stroke-width: 1.5; stroke-linejoin: round; }
    #SEAM_ALLOWANCE path, #SEW path, #SEW_LINE path { fill: none; stroke: #64748b; stroke-width: 0.9; stroke-dasharray: 4 3; opacity: 0.72; }
    #STITCH_MARK path, #EDGE_FINISH path { fill: none; stroke: #8f4f28; stroke-width: 0.9; stroke-dasharray: 3 2; opacity: 0.78; }
    #FOLD_LINES path, #DART path { fill: none; stroke: #b45309; stroke-width: 1.1; stroke-dasharray: 5 3; opacity: 0.9; }
    #GRAINLINE path { fill: none; stroke: #0f766e; stroke-width: 0.95; opacity: 0.55; }
    #HARDWARE path, #HARDWARE circle, #ZIPPER path, #PUNCH circle, #NOTCH path { fill: none; stroke: #b45309; stroke-width: 1.1; opacity: 0.92; }
  </style>
  <rect x="${fmt(nx)}" y="${fmt(ny)}" width="${fmt(nw)}" height="${fmt(nh)}" fill="#f8f4ec" />
  <rect x="${fmt(nx)}" y="${fmt(ny)}" width="${fmt(nw)}" height="${fmt(nh)}" fill="url(#ls-grid)" />
${inner}
</svg>`;
}

/**
 * Encodes a compiled LunarStitch pattern SVG into a compact `data:image/svg+xml` preview URL
 * suitable for storing alongside a Guest project in OPFS.
 */
export function encodeSvgPreviewDataUrl(rawSvg: string, maxChars = 240_000): string | undefined {
  const styled = styleBlueprintSvgForPreview(rawSvg);
  if (!styled) return undefined;
  const compact = styled.replace(/>\s+</g, '><').trim();
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(compact)}`;
  if (dataUrl.length > maxChars) return undefined;
  return dataUrl;
}

/**
 * Fast deterministic FNV-1a 32-bit hash for canonical template content versioning.
 */
export function hashTemplateSource(source: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < source.length; i += 1) {
    h ^= source.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function createEmptyGuestWorkspaceIndex(autoClean120h = true): GuestWorkspaceIndex {
  return {
    schemaVersion: GUEST_WORKSPACE_SCHEMA,
    autoClean120h,
    projects: [],
  };
}

export function makeGuestProjectId(nowMs = Date.now()): string {
  const rand = Math.random().toString(36).slice(2, 7);
  return `guest_${nowMs.toString(36)}_${rand}`;
}

/**
 * Pure 120-hour inactivity retention pruner.
 * Active or pinned Guest projects are preserved; unpinned projects untouched for > 120h
 * are expired when `autoClean120h` is enabled.
 */
export function pruneExpiredGuestProjects(
  index: GuestWorkspaceIndex,
  nowMs = Date.now(),
): { nextIndex: GuestWorkspaceIndex; expiredIds: string[] } {
  if (!index.autoClean120h) {
    return { nextIndex: index, expiredIds: [] };
  }
  const kept: GuestProjectSummary[] = [];
  const expiredIds: string[] = [];
  for (const proj of index.projects) {
    const lastActive = Math.max(proj.lastOpenedAt || 0, proj.updatedAt || 0);
    if (!proj.pinned && nowMs - lastActive > GUEST_RETENTION_MS) {
      expiredIds.push(proj.id);
    } else {
      kept.push(proj);
    }
  }
  if (expiredIds.length === 0) {
    return { nextIndex: index, expiredIds };
  }
  return {
    nextIndex: {
      ...index,
      projects: kept,
    },
    expiredIds,
  };
}

export function formatRetentionCountdown(
  lastOpenedAt: number,
  autoCleanEnabled: boolean,
  pinned = false,
  nowMs = Date.now(),
): { label: string; isUrgent: boolean; remainingMs: number } {
  if (pinned) {
    return { label: 'Kept locally', isUrgent: false, remainingMs: Number.POSITIVE_INFINITY };
  }
  if (!autoCleanEnabled) {
    return { label: 'Local browser', isUrgent: false, remainingMs: Number.POSITIVE_INFINITY };
  }
  const remainingMs = Math.max(0, GUEST_RETENTION_MS - Math.max(0, nowMs - lastOpenedAt));
  const totalHours = Math.ceil(remainingMs / (60 * 60 * 1000));
  if (totalHours <= 1) {
    return { label: '<1h left · Export', isUrgent: true, remainingMs };
  }
  if (totalHours < 24) {
    return { label: `${totalHours}h left · Export`, isUrgent: true, remainingMs };
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return {
    label: remHours > 0 ? `${days}d ${remHours}h left` : `${days}d left`,
    isUrgent: remainingMs <= GUEST_URGENT_MS,
    remainingMs,
  };
}

export function formatRelativeTime(timestampMs: number, nowMs = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 45) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

export function parseGuestWorkspaceIndex(raw: string): GuestWorkspaceIndex {
  try {
    const parsed = JSON.parse(raw) as Partial<GuestWorkspaceIndex>;
    if (
      parsed &&
      parsed.schemaVersion === GUEST_WORKSPACE_SCHEMA &&
      Array.isArray(parsed.projects)
    ) {
      const projects = parsed.projects
        .filter(
          (p): p is GuestProjectSummary =>
            Boolean(p && typeof p.id === 'string' && typeof p.name === 'string'),
        )
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      return {
        schemaVersion: GUEST_WORKSPACE_SCHEMA,
        autoClean120h: parsed.autoClean120h !== false,
        projects,
      };
    }
  } catch {
    // Fallback to clean empty Guest index
  }
  return createEmptyGuestWorkspaceIndex(true);
}

export async function loadAndPruneGuestWorkspace(
  vfs: MinimalVfs,
  nowMs = Date.now(),
): Promise<{ index: GuestWorkspaceIndex; expiredIds: string[] }> {
  let index = createEmptyGuestWorkspaceIndex(true);
  if (await vfs.exists(GUEST_INDEX_VFS_PATH)) {
    index = parseGuestWorkspaceIndex(await vfs.readText(GUEST_INDEX_VFS_PATH));
  }
  const { nextIndex, expiredIds } = pruneExpiredGuestProjects(index, nowMs);
  if (expiredIds.length > 0) {
    for (const id of expiredIds) {
      const itemPath = guestProjectVfsPath(id);
      if (await vfs.exists(itemPath)) {
        try {
          await vfs.delete(itemPath);
        } catch {
          // Ignore individual cleanup errors
        }
      }
    }
    await saveGuestWorkspaceIndex(vfs, nextIndex);
  }
  return { index: nextIndex, expiredIds };
}

export async function saveGuestWorkspaceIndex(
  vfs: MinimalVfs,
  index: GuestWorkspaceIndex,
): Promise<void> {
  await vfs.writeText(GUEST_INDEX_VFS_PATH, JSON.stringify(index, null, 2));
}

export async function readGuestProjectPayload(
  vfs: MinimalVfs,
  id: string,
): Promise<GuestProjectPayload | null> {
  const path = guestProjectVfsPath(id);
  if (!(await vfs.exists(path))) return null;
  try {
    const parsed = JSON.parse(await vfs.readText(path)) as Partial<GuestProjectPayload>;
    if (!parsed || typeof parsed.source !== 'string') return null;
    return {
      schemaVersion: GUEST_PROJECT_SCHEMA,
      id: typeof parsed.id === 'string' ? parsed.id : id,
      name: typeof parsed.name === 'string' ? parsed.name : 'Untitled Project',
      domain:
        parsed.domain === 'leather' || parsed.domain === 'pets' ? parsed.domain : 'apparel',
      sourceTemplateId:
        typeof parsed.sourceTemplateId === 'string' ? parsed.sourceTemplateId : null,
      sourceTemplateHash:
        typeof parsed.sourceTemplateHash === 'string' ? parsed.sourceTemplateHash : null,
      source: parsed.source,
      mannequinPreset:
        typeof parsed.mannequinPreset === 'string' ? parsed.mannequinPreset : null,
      mannequinMeasurements:
        parsed.mannequinMeasurements && typeof parsed.mannequinMeasurements === 'object'
          ? parsed.mannequinMeasurements
          : {},
      armDisplayMode:
        parsed.armDisplayMode === 'half' || parsed.armDisplayMode === 'full'
          ? parsed.armDisplayMode
          : 'off',
      legDisplayMode:
        parsed.legDisplayMode === 'half' ||
        parsed.legDisplayMode === 'full' ||
        (parsed.legDisplayMode as string) === 'trouser'
          ? 'half'
          : 'off',
      patternDraftOverrides: parsed.patternDraftOverrides ?? {
        schemaVersion: 'lunarstitch.pattern-draft/1',
        panels: {},
      },
      embellishments: parsed.embellishments ?? {
        schemaVersion: 'lunarstitch.embellishments/1',
        placements: [],
        customAssets: {},
      },
      projectorNest:
        parsed.projectorNest && typeof parsed.projectorNest === 'object'
          ? parsed.projectorNest
          : undefined,
      thumbnailDataUrl:
        typeof parsed.thumbnailDataUrl === 'string' && parsed.thumbnailDataUrl.startsWith('data:image/')
          ? parsed.thumbnailDataUrl
          : undefined,
      thumbnail2dDataUrl:
        typeof parsed.thumbnail2dDataUrl === 'string' && parsed.thumbnail2dDataUrl.startsWith('data:image/')
          ? parsed.thumbnail2dDataUrl
          : undefined,
    };
  } catch {
    return null;
  }
}

export async function writeGuestProjectPayload(
  vfs: MinimalVfs,
  payload: GuestProjectPayload,
): Promise<void> {
  await vfs.writeText(guestProjectVfsPath(payload.id), JSON.stringify(payload, null, 2));
}

export async function deleteGuestProjectPayload(vfs: MinimalVfs, id: string): Promise<void> {
  const path = guestProjectVfsPath(id);
  if (await vfs.exists(path)) {
    await vfs.delete(path);
  }
}
