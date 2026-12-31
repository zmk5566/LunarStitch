import { Context, Service } from '@deepseek-ai/cordis';
import { MemoryMount } from './mounts.ts';
import { VfsOverlayBranch } from './overlay.ts';
import {
  decodeUtf8,
  encodeUtf8,
  normalizeVfsPath,
  type VfsChangeEvent,
  type VfsDirent,
  type VfsMount,
  type VfsStat,
  type VfsWritable,
} from './types.ts';

declare module '@deepseek-ai/cordis' {
  interface Context {
    vfs: VfsService;
  }

  interface Events {
    'vfs/change'(event: VfsChangeEvent): void;
  }
}

export interface DshFsAdapter {
  readFile(path: string): Promise<string>;
  readBytes(path: string): Promise<Uint8Array>;
  writeText(path: string, content: string): Promise<void>;
  writeBytes(path: string, data: Uint8Array): Promise<void>;
  patchText(path: string, oldText: string, newText: string): Promise<void>;
  list(dir?: string): Promise<VfsDirent[]>;
  stat(path: string): Promise<VfsStat | null>;
  exists(path: string): Promise<boolean>;
}

interface MountRecord {
  prefix: string;
  mount: VfsMount;
}

export interface VfsPluginConfig {
  initialFiles?: Record<string, string | Uint8Array>;
}

/**
 * Cordis Service providing a Plan-9-inspired Virtual File System (`ctx.vfs`).
 *
 * Every LunarStitch capability — editable sources (`/src`), reactive compiled IR
 * (`/compiled`), fabrication artifacts (`/out`), 3D/mannequin scenes (`/scene`),
 * assets (`/assets`), and isolated Agent CoW overlays — communicates through this
 * single mountable namespace.
 *
 * Mounts registered via `ctx.vfs.mount(prefix, mount)` automatically register a
 * Cordis reversible effect so unloading a plugin cleanly unmounts its subtree.
 */
export class VfsService extends Service implements VfsWritable {
  private readonly mounts = new Map<string, MountRecord>();
  private readonly cachedTexts = new Map<string, string>();
  private readonly pathMutationSeq = new Map<string, number>();
  private revisionCounter = 0;
  private exclusiveCommitDepth = 0;
  private commitChain: Promise<void> = Promise.resolve();

  isInExclusiveCommit(): boolean {
    return this.exclusiveCommitDepth > 0;
  }

  private bumpPathMutation(path: string): number {
    const next = (this.pathMutationSeq.get(path) ?? 0) + 1;
    this.pathMutationSeq.set(path, next);
    return next;
  }

  constructor(ctx: Context, config: VfsPluginConfig = {}) {
    super(ctx, 'vfs');
    const rootMount = new MemoryMount(config.initialFiles ?? {});
    this.mounts.set('/', { prefix: '/', mount: rootMount });
    for (const [k, v] of Object.entries(config.initialFiles ?? {})) {
      if (typeof v === 'string') {
        this.cachedTexts.set(normalizeVfsPath(k), v);
      } else if (v instanceof Uint8Array) {
        this.cachedTexts.set(normalizeVfsPath(k), decodeUtf8(v));
      }
    }
  }

  /**
   * Synchronous read of the most recently written UTF-8 text at `rawPath`
   * (used by synchronous virtual mounts like `/out/fabrication-manifest.json`
   * to detect uncompiled source drift).
   */
  getCachedText(rawPath: string): string | null {
    return this.cachedTexts.get(normalizeVfsPath(rawPath)) ?? null;
  }

  get revision(): string {
    return `rev-${this.revisionCounter}`;
  }

  private bumpRevision(): void {
    this.revisionCounter += 1;
  }

  /**
   * Mounts a VFS provider at `rawPrefix`. When called through a plugin's scoped
   * context (or via `this.ctx`), unloading that plugin automatically unmounts it.
   */
  mount(rawPrefix: string, mount: VfsMount, ownerCtx: Context = this.ctx): () => void {
    const prefix = normalizeVfsPath(rawPrefix);
    const record: MountRecord = { prefix, mount };
    const previous = this.mounts.get(prefix);
    this.mounts.set(prefix, record);
    this.emitChange({ type: 'mount', path: prefix });

    const unmount = () => {
      if (this.mounts.get(prefix) !== record) return;
      if (previous) {
        this.mounts.set(prefix, previous);
      } else {
        this.mounts.delete(prefix);
      }
      this.emitChange({ type: 'unmount', path: prefix });
    };

    const dispose = ownerCtx.effect(() => unmount);
    return () => {
      dispose();
      unmount();
    };
  }

  listMounts(): Array<{ prefix: string; kind: string; readonly: boolean }> {
    return [...this.mounts.values()]
      .map((entry) => ({
        prefix: entry.prefix,
        kind: entry.mount.kind,
        readonly: Boolean(entry.mount.readonly),
      }))
      .sort((a, b) => a.prefix.localeCompare(b.prefix));
  }

  private resolveMount(rawPath: string): { record: MountRecord; relPath: string } {
    const path = normalizeVfsPath(rawPath);
    let best: MountRecord | null = null;
    for (const record of this.mounts.values()) {
      if (
        record.prefix === '/' ||
        path === record.prefix ||
        path.startsWith(`${record.prefix}/`)
      ) {
        if (!best || record.prefix.length > best.prefix.length) {
          best = record;
        }
      }
    }
    if (!best) {
      throw new Error(`No VFS mount resolved for '${path}'`);
    }
    const relPath =
      best.prefix === '/'
        ? path
        : path === best.prefix
          ? '/'
          : path.slice(best.prefix.length);
    return { record: best, relPath };
  }

  isReadOnlyPath(rawPath: string): boolean {
    const { record } = this.resolveMount(rawPath);
    return Boolean(record.mount.readonly || !record.mount.writeFile);
  }

  async readBytes(rawPath: string): Promise<Uint8Array> {
    const { record, relPath } = this.resolveMount(rawPath);
    return await record.mount.readFile(relPath);
  }

  async readText(rawPath: string): Promise<string> {
    const path = normalizeVfsPath(rawPath);
    const seqBefore = this.pathMutationSeq.get(path) ?? 0;
    try {
      const text = decodeUtf8(await this.readBytes(path));
      if ((this.pathMutationSeq.get(path) ?? 0) === seqBefore) {
        this.cachedTexts.set(path, text);
      }
      return text;
    } catch (err) {
      if ((this.pathMutationSeq.get(path) ?? 0) === seqBefore) {
        this.cachedTexts.delete(path);
      }
      throw err;
    }
  }

  async readJson<T = unknown>(rawPath: string): Promise<T> {
    return JSON.parse(await this.readText(rawPath)) as T;
  }

  /**
   * Serializes overlay commit critical sections so concurrent commits against the
   * same base revision cannot both pass `isStale()` and silently drop updates.
   */
  async runExclusiveCommit<T>(fn: () => Promise<T>): Promise<T> {
    const previous = this.commitChain;
    let release!: () => void;
    this.commitChain = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    this.exclusiveCommitDepth += 1;
    try {
      return await fn();
    } finally {
      this.exclusiveCommitDepth -= 1;
      release();
    }
  }

  async writeBytes(
    rawPath: string,
    data: Uint8Array,
    options?: { preEmitGuard?: () => void },
  ): Promise<void> {
    const path = normalizeVfsPath(rawPath);
    const { record, relPath } = this.resolveMount(path);
    if (record.mount.readonly || !record.mount.writeFile) {
      throw new Error(`EROFS: mount '${record.prefix}' (${record.mount.kind}) is read-only`);
    }
    let prevBytes: Uint8Array | null = null;
    let hadPrev = false;
    if (options?.preEmitGuard) {
      options.preEmitGuard();
      try {
        prevBytes = await record.mount.readFile(relPath);
        hadPrev = true;
      } catch {
        hadPrev = false;
      }
      options.preEmitGuard();
    }
    const seq = this.bumpPathMutation(path);
    await record.mount.writeFile(relPath, data);
    if (options?.preEmitGuard) {
      try {
        options.preEmitGuard();
      } catch (err) {
        // Silently restore mount state and bump mutation seq so concurrent readers never cache aborted writes!
        this.bumpPathMutation(path);
        if (hadPrev && prevBytes) {
          await record.mount.writeFile(relPath, prevBytes);
          this.cachedTexts.set(path, decodeUtf8(prevBytes));
        } else if (record.mount.deleteFile) {
          await record.mount.deleteFile(relPath);
          this.cachedTexts.delete(path);
        }
        this.bumpPathMutation(path);
        throw err;
      }
    }
    if ((this.pathMutationSeq.get(path) ?? 0) === seq) {
      this.cachedTexts.set(path, decodeUtf8(data));
    }
    this.bumpRevision();
    this.emitChange({ type: 'write', path });
  }

  async writeText(rawPath: string, content: string): Promise<void> {
    await this.writeBytes(rawPath, encodeUtf8(content));
  }

  async delete(rawPath: string, options?: { preEmitGuard?: () => void }): Promise<void> {
    const path = normalizeVfsPath(rawPath);
    const { record, relPath } = this.resolveMount(path);
    if (record.mount.readonly || !record.mount.deleteFile) {
      throw new Error(`EROFS: mount '${record.prefix}' (${record.mount.kind}) is read-only`);
    }
    let prevBytes: Uint8Array | null = null;
    let prevText: string | undefined;
    if (options?.preEmitGuard) {
      options.preEmitGuard();
      prevText = this.cachedTexts.get(path);
      try {
        prevBytes = await record.mount.readFile(relPath);
      } catch {
        prevBytes = null;
      }
      options.preEmitGuard();
    }
    this.bumpPathMutation(path);
    this.cachedTexts.delete(path);
    await record.mount.deleteFile(relPath);
    if (options?.preEmitGuard) {
      try {
        options.preEmitGuard();
      } catch (err) {
        if (prevBytes && record.mount.writeFile) {
          await record.mount.writeFile(relPath, prevBytes);
          if (prevText !== undefined) this.cachedTexts.set(path, prevText);
        }
        throw err;
      }
    }
    this.cachedTexts.delete(path);
    this.bumpRevision();
    this.emitChange({ type: 'delete', path });
  }

  async stat(rawPath: string): Promise<VfsStat | null> {
    const path = normalizeVfsPath(rawPath);
    const { record, relPath } = this.resolveMount(path);
    const result = await record.mount.stat(relPath);
    if (result) {
      return {
        ...result,
        path,
      };
    }
    // Synthesize intermediate directories leading to child mounts
    const prefix = path === '/' ? '/' : `${path}/`;
    for (const candidate of this.mounts.values()) {
      if (candidate.prefix !== path && candidate.prefix.startsWith(prefix)) {
        return {
          path,
          kind: 'directory',
          size: 0,
          mtimeMs: Date.now(),
          readonly: true,
          mount: 'vfs-mount-table',
        };
      }
    }
    return null;
  }

  async exists(rawPath: string): Promise<boolean> {
    return (await this.stat(rawPath)) !== null;
  }

  async list(rawDir = '/'): Promise<VfsDirent[]> {
    const dir = normalizeVfsPath(rawDir);
    const { record, relPath } = this.resolveMount(dir);
    const map = new Map<string, VfsDirent>();

    try {
      const mountEntries = await record.mount.list(relPath);
      for (const entry of mountEntries) {
        const fullPath =
          record.prefix === '/'
            ? normalizeVfsPath(entry.path)
            : normalizeVfsPath(`${record.prefix}/${entry.path}`);
        map.set(entry.name, { ...entry, path: fullPath });
      }
    } catch {
      // Mount may not contain intermediate directory for nested child mount
    }

    // Merge child mount points visible directly under `dir`
    const dirPrefix = dir === '/' ? '/' : `${dir}/`;
    for (const candidate of this.mounts.values()) {
      if (candidate.prefix === '/' || candidate.prefix === dir) continue;
      if (!candidate.prefix.startsWith(dirPrefix)) continue;
      const rest = candidate.prefix.slice(dirPrefix.length);
      const firstSegment = rest.split('/')[0];
      if (!firstSegment) continue;
      const childPath = normalizeVfsPath(`${dirPrefix}${firstSegment}`);
      if (!map.has(firstSegment)) {
        map.set(firstSegment, {
          name: firstSegment,
          path: childPath,
          kind: 'directory',
          readonly: Boolean(candidate.mount.readonly),
        });
      }
    }

    return [...map.values()].sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  async walk(rawDir = '/'): Promise<VfsStat[]> {
    const results: VfsStat[] = [];
    const visit = async (dir: string): Promise<void> => {
      for (const entry of await this.list(dir)) {
        if (entry.kind === 'directory') {
          await visit(entry.path);
        } else {
          const s = await this.stat(entry.path);
          if (s) results.push(s);
        }
      }
    };
    await visit(normalizeVfsPath(rawDir));
    return results;
  }

  /**
   * Creates an isolated Copy-on-Write overlay branch anchored to the current
   * revision (used for Guarded Agent edits and speculative drafts).
   */
  fork(name = `overlay-${Date.now()}`): VfsOverlayBranch {
    return new VfsOverlayBranch(this, name);
  }

  watch(
    prefix: string,
    listener: (event: VfsChangeEvent) => void,
    ownerCtx: Context = this.ctx,
  ): () => void {
    const normalized = normalizeVfsPath(prefix);
    return ownerCtx.on('vfs/change', (event) => {
      if (
        normalized === '/' ||
        event.path === normalized ||
        event.path.startsWith(`${normalized}/`) ||
        normalized.startsWith(`${event.path}/`)
      ) {
        listener(event);
      }
    });
  }

  notifyOverlayLifecycle(
    type: 'commit' | 'discard',
    branch: string,
    paths: string[],
  ): void {
    const path = paths[0] ?? '/';
    this.emitChange({ type, path, branch });
  }

  /**
   * Exposes this VFS as a DeepSeek Harness (`ctx.fs`) compatible adapter so
   * `dsh` file tools and LunarStitch plugins share one filesystem contract.
   */
  toDshFsAdapter(): DshFsAdapter {
    return {
      readFile: (path) => this.readText(path),
      readBytes: (path) => this.readBytes(path),
      writeText: (path, content) => this.writeText(path, content),
      writeBytes: (path, data) => this.writeBytes(path, data),
      patchText: async (path, oldText, newText) => {
        const current = await this.readText(path);
        if (!current.includes(oldText)) {
          throw new Error(`Patch target not found in '${path}'`);
        }
        await this.writeText(path, current.replace(oldText, newText));
      },
      list: (dir) => this.list(dir),
      stat: (path) => this.stat(path),
      exists: (path) => this.exists(path),
    };
  }

  private emitChange(event: VfsChangeEvent): void {
    this.ctx.emit('vfs/change', event);
  }
}

export const name = 'lunarstitch-vfs';

export function apply(ctx: Context, config: VfsPluginConfig = {}): void {
  new VfsService(ctx, config);
}
