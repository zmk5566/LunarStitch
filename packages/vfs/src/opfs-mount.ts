import {
  inferMediaType,
  normalizeVfsPath,
  type VfsDirent,
  type VfsMount,
  type VfsStat,
} from './types.ts';

export interface OpfsWritableStreamLike {
  write(data: Uint8Array | ArrayBuffer | string): Promise<void>;
  close(): Promise<void>;
}

export interface OpfsFileLike {
  arrayBuffer(): Promise<ArrayBuffer>;
  size: number;
  lastModified: number;
}

export interface OpfsFileHandleLike {
  readonly kind: 'file';
  readonly name: string;
  getFile(): Promise<OpfsFileLike>;
  createWritable(): Promise<OpfsWritableStreamLike>;
}

export interface OpfsDirectoryHandleLike {
  readonly kind: 'directory';
  readonly name: string;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<OpfsDirectoryHandleLike>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<OpfsFileHandleLike>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
  entries(): AsyncIterable<[string, OpfsFileHandleLike | OpfsDirectoryHandleLike]>;
}

export interface BrowserOpfsMountOptions {
  /** Subdirectory inside OPFS root (default: `'lunarstitch-v2'`). */
  namespace?: string;
  /** Optional explicit OPFS directory handle (for deterministic testing or custom roots). */
  rootHandle?: OpfsDirectoryHandleLike | null;
  /** Whether to fall back to `localStorage` when OPFS is unavailable (default: `true`). */
  allowLocalStorageFallback?: boolean;
}

export type PersistentBackendKind = 'opfs' | 'local-storage' | 'memory';

interface CachedEntry {
  data: Uint8Array;
  mtimeMs: number;
}

function normalizeRel(relPath: string): string {
  const norm = normalizeVfsPath(relPath);
  return norm === '/' ? '' : norm.slice(1);
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

/**
 * Plan-9 VFS persistent mount backed by the Browser Origin Private File System (OPFS)
 * with transparent `localStorage` / in-memory fallback.
 *
 * Mount at `/workspace` (or `/persist`) so designer edits, saved variants, and DIS
 * `/cybernetic/decision-trace.json` logs survive page reloads cleanly.
 */
export class BrowserOpfsMount implements VfsMount {
  readonly kind = 'opfs';
  readonly readonly = false;

  private readonly namespace: string;
  private readonly allowLocalStorage: boolean;
  private readonly cache = new Map<string, CachedEntry>();
  private rootDir: OpfsDirectoryHandleLike | null;
  private backend: PersistentBackendKind = 'memory';
  private hydrated = false;

  constructor(options: BrowserOpfsMountOptions = {}) {
    this.namespace = (options.namespace ?? 'lunarstitch-v2').replace(/[^a-zA-Z0-9._-]/g, '_');
    this.allowLocalStorage = options.allowLocalStorageFallback ?? true;
    this.rootDir = options.rootHandle ?? null;
    if (this.rootDir) {
      this.backend = 'opfs';
    }
  }

  getBackendKind(): PersistentBackendKind {
    return this.backend;
  }

  isHydrated(): boolean {
    return this.hydrated;
  }

  getFileCount(): number {
    return this.cache.size;
  }

  private get lsPrefix(): string {
    return `lunarstitch.opfs.${this.namespace}:`;
  }

  private hasLocalStorage(): boolean {
    if (!this.allowLocalStorage) return false;
    try {
      return typeof globalThis !== 'undefined' && 'localStorage' in globalThis && Boolean(globalThis.localStorage);
    } catch {
      return false;
    }
  }

  private async ensureRootDir(): Promise<OpfsDirectoryHandleLike | null> {
    if (this.rootDir) {
      this.backend = 'opfs';
      return this.rootDir;
    }
    try {
      const storage = (
        globalThis as unknown as {
          navigator?: { storage?: { getDirectory?: () => Promise<OpfsDirectoryHandleLike> } };
        }
      ).navigator?.storage;
      if (storage && typeof storage.getDirectory === 'function') {
        const opfsRoot = await storage.getDirectory();
        this.rootDir = await opfsRoot.getDirectoryHandle(this.namespace, { create: true });
        this.backend = 'opfs';
        return this.rootDir;
      }
    } catch {
      // Fall through to localStorage or memory
    }
    if (this.hasLocalStorage()) {
      this.backend = 'local-storage';
    } else {
      this.backend = 'memory';
    }
    return null;
  }

  private async walkOpfsDir(dir: OpfsDirectoryHandleLike, prefix: string): Promise<void> {
    for await (const [entryName, handle] of dir.entries()) {
      const rel = prefix ? `${prefix}/${entryName}` : entryName;
      if (handle.kind === 'directory') {
        await this.walkOpfsDir(handle, rel);
      } else {
        const file = await handle.getFile();
        const buf = await file.arrayBuffer();
        this.cache.set(rel, {
          data: new Uint8Array(buf),
          mtimeMs: file.lastModified || Date.now(),
        });
      }
    }
  }

  /**
   * Hydrates the in-memory index from persisted OPFS (or `localStorage` fallback).
   * Safe to call multiple times; refreshes from underlying storage.
   */
  async hydrate(): Promise<PersistentBackendKind> {
    this.cache.clear();
    const root = await this.ensureRootDir();
    if (root) {
      await this.walkOpfsDir(root, '');
      this.hydrated = true;
      return this.backend;
    }

    if (this.hasLocalStorage()) {
      const ls = globalThis.localStorage;
      const prefix = this.lsPrefix;
      for (let i = 0; i < ls.length; i += 1) {
        const k = ls.key(i);
        if (!k || !k.startsWith(prefix)) continue;
        const rel = k.slice(prefix.length);
        const raw = ls.getItem(k);
        if (!rel || raw === null) continue;
        try {
          const parsed = JSON.parse(raw) as { b64: string; mtimeMs?: number };
          this.cache.set(rel, {
            data: base64ToBytes(parsed.b64),
            mtimeMs: parsed.mtimeMs ?? Date.now(),
          });
        } catch {
          // Ignore corrupted entry
        }
      }
      this.backend = 'local-storage';
    }
    this.hydrated = true;
    return this.backend;
  }

  async readFile(relPath: string): Promise<Uint8Array> {
    if (!this.hydrated) await this.hydrate();
    const key = normalizeRel(relPath);
    const hit = this.cache.get(key);
    if (!hit) {
      throw new Error(`ENOENT: file not found in OPFS mount: '${relPath}'`);
    }
    return new Uint8Array(hit.data);
  }

  async writeFile(relPath: string, data: Uint8Array): Promise<void> {
    if (!this.hydrated) await this.hydrate();
    const key = normalizeRel(relPath);
    if (!key) throw new Error('EISDIR: cannot write to OPFS mount root');
    const copy = new Uint8Array(data);
    const now = Date.now();
    this.cache.set(key, { data: copy, mtimeMs: now });

    const root = await this.ensureRootDir();
    if (root) {
      const parts = key.split('/');
      let cur = root;
      for (let i = 0; i < parts.length - 1; i += 1) {
        cur = await cur.getDirectoryHandle(parts[i], { create: true });
      }
      const fh = await cur.getFileHandle(parts[parts.length - 1], { create: true });
      const writable = await fh.createWritable();
      await writable.write(copy);
      await writable.close();
      return;
    }

    if (this.hasLocalStorage()) {
      globalThis.localStorage.setItem(
        `${this.lsPrefix}${key}`,
        JSON.stringify({ b64: bytesToBase64(copy), mtimeMs: now }),
      );
    }
  }

  async deleteFile(relPath: string): Promise<void> {
    if (!this.hydrated) await this.hydrate();
    const key = normalizeRel(relPath);
    if (!this.cache.delete(key)) {
      throw new Error(`ENOENT: file not found in OPFS mount: '${relPath}'`);
    }

    const root = await this.ensureRootDir();
    if (root) {
      const parts = key.split('/');
      let cur = root;
      for (let i = 0; i < parts.length - 1; i += 1) {
        cur = await cur.getDirectoryHandle(parts[i], { create: false });
      }
      await cur.removeEntry(parts[parts.length - 1]);
      return;
    }

    if (this.hasLocalStorage()) {
      globalThis.localStorage.removeItem(`${this.lsPrefix}${key}`);
    }
  }

  async clear(): Promise<void> {
    if (!this.hydrated) await this.hydrate();
    const keys = [...this.cache.keys()];
    this.cache.clear();

    const root = await this.ensureRootDir();
    if (root) {
      const topEntries: string[] = [];
      for await (const [name] of root.entries()) {
        topEntries.push(name);
      }
      for (const name of topEntries) {
        await root.removeEntry(name, { recursive: true });
      }
      return;
    }

    if (this.hasLocalStorage()) {
      for (const k of keys) {
        globalThis.localStorage.removeItem(`${this.lsPrefix}${k}`);
      }
    }
  }

  async list(relPath: string): Promise<VfsDirent[]> {
    if (!this.hydrated) await this.hydrate();
    const relDir = normalizeRel(relPath);
    const prefix = relDir ? `${relDir}/` : '';
    const entries = new Map<string, VfsDirent>();

    for (const [key, val] of this.cache.entries()) {
      if (prefix && !key.startsWith(prefix)) continue;
      const rest = prefix ? key.slice(prefix.length) : key;
      if (!rest) continue;
      const slash = rest.indexOf('/');
      if (slash === -1) {
        entries.set(rest, {
          name: rest,
          path: '/' + key,
          kind: 'file',
          readonly: false,
          size: val.data.byteLength,
          mediaType: inferMediaType(key),
        });
      } else {
        const dirName = rest.slice(0, slash);
        if (!entries.has(dirName)) {
          entries.set(dirName, {
            name: dirName,
            path: '/' + (prefix ? `${prefix}${dirName}` : dirName),
            kind: 'directory',
            readonly: false,
          });
        }
      }
    }

    return [...entries.values()].sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  async stat(relPath: string): Promise<VfsStat | null> {
    if (!this.hydrated) await this.hydrate();
    const key = normalizeRel(relPath);
    if (!key) {
      return {
        path: '/',
        kind: 'directory',
        size: 0,
        mtimeMs: Date.now(),
        readonly: false,
        mount: this.kind,
      };
    }
    const hit = this.cache.get(key);
    if (hit) {
      return {
        path: '/' + key,
        kind: 'file',
        size: hit.data.byteLength,
        mtimeMs: hit.mtimeMs,
        readonly: false,
        mount: this.kind,
        mediaType: inferMediaType(key),
      };
    }
    const prefix = `${key}/`;
    for (const existing of this.cache.keys()) {
      if (existing.startsWith(prefix)) {
        return {
          path: '/' + key,
          kind: 'directory',
          size: 0,
          mtimeMs: Date.now(),
          readonly: false,
          mount: this.kind,
        };
      }
    }
    return null;
  }
}

/**
 * Convenience helper that creates and hydrates a persistent `BrowserOpfsMount`.
 */
export async function createBrowserOpfsMount(
  options?: BrowserOpfsMountOptions,
): Promise<BrowserOpfsMount> {
  const mount = new BrowserOpfsMount(options);
  await mount.hydrate();
  return mount;
}
