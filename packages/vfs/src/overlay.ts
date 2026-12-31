import { createUnifiedDiff } from './diff.ts';
import {
  decodeUtf8,
  encodeUtf8,
  inferMediaType,
  normalizeVfsPath,
  type VfsDiffEntry,
  type VfsDirent,
  type VfsStat,
  type VfsWritable,
} from './types.ts';
import type { VfsService } from './service.ts';

export interface OverlayCommitOptions {
  /** If true, fails when parent VFS revision changed since fork(). Defaults to true. */
  checkStale?: boolean;
  /** Internal: caller already holds `parent.runExclusiveCommit()`. */
  alreadyLocked?: boolean;
  /** Optional synchronous guard evaluated immediately before mutating parent VFS (after async diff). */
  preWriteGuard?: () => void;
}

/**
 * Copy-on-Write (CoW) VFS overlay branch.
 *
 * Allows an AI agent or human draft editor to read the full VFS tree while
 * isolating all mutations in memory, inspecting unified diffs, compiling
 * against the overlay, and atomically committing only on explicit Apply.
 */
export class VfsOverlayBranch implements VfsWritable {
  readonly name: string;
  readonly baseRevision: string;
  private readonly parent: VfsService;
  private readonly writes = new Map<string, Uint8Array>();
  private readonly deletes = new Set<string>();
  private closed = false;

  constructor(parent: VfsService, name: string) {
    this.parent = parent;
    this.name = name;
    this.baseRevision = parent.revision;
  }

  get isClosed(): boolean {
    return this.closed;
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new Error(`VFS overlay branch '${this.name}' is already closed`);
    }
  }

  async readBytes(rawPath: string): Promise<Uint8Array> {
    this.assertOpen();
    const path = normalizeVfsPath(rawPath);
    if (this.deletes.has(path)) {
      throw new Error(`ENOENT: '${path}' deleted in overlay '${this.name}'`);
    }
    const local = this.writes.get(path);
    if (local) return new Uint8Array(local);
    return this.parent.readBytes(path);
  }

  async readText(rawPath: string): Promise<string> {
    return decodeUtf8(await this.readBytes(rawPath));
  }

  async readJson<T = unknown>(rawPath: string): Promise<T> {
    return JSON.parse(await this.readText(rawPath)) as T;
  }

  async writeBytes(rawPath: string, data: Uint8Array): Promise<void> {
    this.assertOpen();
    const path = normalizeVfsPath(rawPath);
    if (this.parent.isReadOnlyPath(path)) {
      throw new Error(`EROFS: cannot modify read-only path '${path}' in overlay '${this.name}'`);
    }
    this.deletes.delete(path);
    this.writes.set(path, new Uint8Array(data));
  }

  async writeText(rawPath: string, content: string): Promise<void> {
    await this.writeBytes(rawPath, encodeUtf8(content));
  }

  async delete(rawPath: string): Promise<void> {
    this.assertOpen();
    const path = normalizeVfsPath(rawPath);
    if (this.parent.isReadOnlyPath(path)) {
      throw new Error(`EROFS: cannot delete read-only path '${path}' in overlay '${this.name}'`);
    }
    const existed = this.writes.has(path) || (await this.parent.exists(path));
    if (!existed) {
      throw new Error(`ENOENT: '${path}' does not exist`);
    }
    this.writes.delete(path);
    this.deletes.add(path);
  }

  async exists(rawPath: string): Promise<boolean> {
    this.assertOpen();
    const path = normalizeVfsPath(rawPath);
    if (this.deletes.has(path)) return false;
    if (this.writes.has(path)) return true;
    return this.parent.exists(path);
  }

  async stat(rawPath: string): Promise<VfsStat | null> {
    this.assertOpen();
    const path = normalizeVfsPath(rawPath);
    if (this.deletes.has(path)) return null;
    const local = this.writes.get(path);
    if (local) {
      return {
        path,
        kind: 'file',
        size: local.byteLength,
        mtimeMs: Date.now(),
        readonly: false,
        mount: `overlay:${this.name}`,
        mediaType: inferMediaType(path),
      };
    }
    const prefix = path === '/' ? '/' : `${path}/`;
    for (const key of this.writes.keys()) {
      if (key.startsWith(prefix)) {
        return {
          path,
          kind: 'directory',
          size: 0,
          mtimeMs: Date.now(),
          readonly: false,
          mount: `overlay:${this.name}`,
        };
      }
    }
    return this.parent.stat(path);
  }

  async list(rawDir = '/'): Promise<VfsDirent[]> {
    this.assertOpen();
    const dir = normalizeVfsPath(rawDir);
    const map = new Map<string, VfsDirent>();

    try {
      for (const entry of await this.parent.list(dir)) {
        if (!this.deletes.has(entry.path)) {
          map.set(entry.name, entry);
        }
      }
    } catch {
      // Directory might only exist inside overlay writes
    }

    const prefix = dir === '/' ? '/' : `${dir}/`;
    for (const [filePath, data] of this.writes.entries()) {
      if (!filePath.startsWith(prefix)) continue;
      const rest = filePath.slice(prefix.length);
      if (!rest) continue;
      const slash = rest.indexOf('/');
      if (slash === -1) {
        map.set(rest, {
          name: rest,
          path: filePath,
          kind: 'file',
          readonly: false,
          size: data.byteLength,
          mediaType: inferMediaType(filePath),
        });
      } else {
        const sub = rest.slice(0, slash);
        if (!map.has(sub)) {
          map.set(sub, {
            name: sub,
            path: prefix + sub,
            kind: 'directory',
            readonly: false,
          });
        }
      }
    }

    return [...map.values()].sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  async walk(rawDir = '/'): Promise<VfsStat[]> {
    this.assertOpen();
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

  changedPaths(): string[] {
    return [...new Set([...this.writes.keys(), ...this.deletes.keys()])].sort();
  }

  async diff(): Promise<VfsDiffEntry[]> {
    this.assertOpen();
    const entries: VfsDiffEntry[] = [];
    for (const path of this.changedPaths()) {
      const parentExists = await this.parent.exists(path);
      if (this.deletes.has(path)) {
        if (!parentExists) continue;
        const before = await this.parent.readText(path);
        entries.push({
          path,
          status: 'deleted',
          before,
          unifiedDiff: createUnifiedDiff(before, '', path),
        });
        continue;
      }
      const afterBytes = this.writes.get(path)!;
      const after = decodeUtf8(afterBytes);
      if (!parentExists) {
        entries.push({
          path,
          status: 'added',
          after,
          unifiedDiff: createUnifiedDiff('', after, path),
        });
      } else {
        const before = await this.parent.readText(path);
        if (before === after) continue;
        entries.push({
          path,
          status: 'modified',
          before,
          after,
          unifiedDiff: createUnifiedDiff(before, after, path),
        });
      }
    }
    return entries;
  }

  isStale(): boolean {
    return this.parent.revision !== this.baseRevision;
  }

  async commit(options: OverlayCommitOptions = {}): Promise<VfsDiffEntry[]> {
    const run = async (): Promise<VfsDiffEntry[]> => {
      this.assertOpen();
      const checkStale = options.checkStale ?? true;
      if (checkStale && this.isStale()) {
        throw new Error(
          `Stale VFS overlay '${this.name}': base revision '${this.baseRevision}' no longer matches live revision '${this.parent.revision}'`,
        );
      }
      const diffEntries = await this.diff();
      // Re-verify overlay was not concurrently discarded/closed, parent did not drift,
      // and caller's synchronous preWriteGuard still holds immediately BEFORE touching parent VFS!
      this.assertOpen();
      if (checkStale && this.isStale()) {
        throw new Error(
          `Stale VFS overlay '${this.name}': base revision '${this.baseRevision}' no longer matches live revision '${this.parent.revision}'`,
        );
      }
      options.preWriteGuard?.();
      const deletesSnapshot = [...this.deletes];
      const writesSnapshot = [...this.writes.entries()];
      for (const path of deletesSnapshot) {
        this.assertOpen();
        options.preWriteGuard?.();
        if (await this.parent.exists(path)) {
          this.assertOpen();
          options.preWriteGuard?.();
          await this.parent.delete(path, {
            preEmitGuard: () => {
              this.assertOpen();
              options.preWriteGuard?.();
            },
          });
        }
      }
      for (const [path, data] of writesSnapshot) {
        this.assertOpen();
        options.preWriteGuard?.();
        await this.parent.writeBytes(path, data, {
          preEmitGuard: () => {
            this.assertOpen();
            options.preWriteGuard?.();
          },
        });
      }
      this.assertOpen();
      options.preWriteGuard?.();
      const committedPaths = this.changedPaths();
      this.closed = true;
      this.parent.notifyOverlayLifecycle('commit', this.name, committedPaths);
      return diffEntries;
    };
    return options.alreadyLocked ? await run() : await this.parent.runExclusiveCommit(run);
  }

  discard(): void {
    if (this.closed) return;
    const paths = this.changedPaths();
    this.writes.clear();
    this.deletes.clear();
    this.closed = true;
    this.parent.notifyOverlayLifecycle('discard', this.name, paths);
  }
}
