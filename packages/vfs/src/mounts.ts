import {
  encodeUtf8,
  inferMediaType,
  normalizeVfsPath,
  type VfsDirent,
  type VfsMount,
  type VfsStat,
} from './types.ts';

interface StoredFile {
  data: Uint8Array;
  mtimeMs: number;
}

function normalizeRel(relPath: string): string {
  const norm = normalizeVfsPath(relPath);
  return norm === '/' ? '' : norm.slice(1);
}

function listFromKeys(
  keys: Iterable<string>,
  sizeOf: (key: string) => number,
  relDir: string,
  readonly: boolean,
): VfsDirent[] {
  const prefix = relDir ? `${relDir}/` : '';
  const entries = new Map<string, VfsDirent>();

  for (const key of keys) {
    if (prefix && !key.startsWith(prefix)) continue;
    const rest = prefix ? key.slice(prefix.length) : key;
    if (!rest) continue;
    const slash = rest.indexOf('/');
    if (slash === -1) {
      entries.set(rest, {
        name: rest,
        path: '/' + key,
        kind: 'file',
        readonly,
        size: sizeOf(key),
        mediaType: inferMediaType(key),
      });
    } else {
      const dirName = rest.slice(0, slash);
      if (!entries.has(dirName)) {
        entries.set(dirName, {
          name: dirName,
          path: '/' + (prefix ? `${prefix}${dirName}` : dirName),
          kind: 'directory',
          readonly,
        });
      }
    }
  }

  return [...entries.values()].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

export class MemoryMount implements VfsMount {
  readonly kind: string = 'memory';
  readonly readonly: boolean;
  private readonly files = new Map<string, StoredFile>();

  constructor(
    initialFiles: Record<string, string | Uint8Array> = {},
    options: { readonly?: boolean } = {},
  ) {
    this.readonly = Boolean(options.readonly);
    const now = Date.now();
    for (const [path, content] of Object.entries(initialFiles)) {
      const key = normalizeRel(path);
      if (!key) continue;
      this.files.set(key, {
        data: typeof content === 'string' ? encodeUtf8(content) : new Uint8Array(content),
        mtimeMs: now,
      });
    }
  }

  readFile(relPath: string): Uint8Array {
    const key = normalizeRel(relPath);
    const entry = this.files.get(key);
    if (!entry) throw new Error(`ENOENT: file not found in memory mount: '${relPath}'`);
    return new Uint8Array(entry.data);
  }

  writeFile(relPath: string, data: Uint8Array): void {
    if (this.readonly) {
      throw new Error(`EROFS: cannot write to read-only memory mount: '${relPath}'`);
    }
    const key = normalizeRel(relPath);
    if (!key) throw new Error('EISDIR: cannot write to mount root');
    this.files.set(key, {
      data: new Uint8Array(data),
      mtimeMs: Date.now(),
    });
  }

  deleteFile(relPath: string): void {
    if (this.readonly) {
      throw new Error(`EROFS: cannot delete from read-only memory mount: '${relPath}'`);
    }
    const key = normalizeRel(relPath);
    if (!this.files.delete(key)) {
      throw new Error(`ENOENT: file not found in memory mount: '${relPath}'`);
    }
  }

  list(relPath: string): VfsDirent[] {
    const relDir = normalizeRel(relPath);
    return listFromKeys(
      this.files.keys(),
      (key) => this.files.get(key)?.data.byteLength ?? 0,
      relDir,
      this.readonly,
    );
  }

  stat(relPath: string): VfsStat | null {
    const key = normalizeRel(relPath);
    if (!key) {
      return {
        path: '/',
        kind: 'directory',
        size: 0,
        mtimeMs: Date.now(),
        readonly: this.readonly,
        mount: this.kind,
      };
    }
    const entry = this.files.get(key);
    if (entry) {
      return {
        path: '/' + key,
        kind: 'file',
        size: entry.data.byteLength,
        mtimeMs: entry.mtimeMs,
        readonly: this.readonly,
        mount: this.kind,
        mediaType: inferMediaType(key),
      };
    }
    const dirPrefix = `${key}/`;
    for (const candidate of this.files.keys()) {
      if (candidate.startsWith(dirPrefix)) {
        return {
          path: '/' + key,
          kind: 'directory',
          size: 0,
          mtimeMs: Date.now(),
          readonly: this.readonly,
          mount: this.kind,
        };
      }
    }
    return null;
  }

  snapshot(): Record<string, Uint8Array> {
    const out: Record<string, Uint8Array> = {};
    for (const [key, entry] of this.files.entries()) {
      out[key] = new Uint8Array(entry.data);
    }
    return out;
  }
}

export type ComputedTreeProvider = () =>
  | Record<string, string | Uint8Array>
  | Promise<Record<string, string | Uint8Array>>;

export class VirtualComputedMount implements VfsMount {
  readonly kind = 'virtual-computed';
  readonly readonly = true;
  private readonly provider: ComputedTreeProvider;

  constructor(provider: ComputedTreeProvider) {
    this.provider = provider;
  }

  private async resolveMap(): Promise<Map<string, Uint8Array>> {
    const raw = await this.provider();
    const map = new Map<string, Uint8Array>();
    for (const [path, value] of Object.entries(raw)) {
      const key = normalizeRel(path);
      if (!key) continue;
      map.set(key, typeof value === 'string' ? encodeUtf8(value) : new Uint8Array(value));
    }
    return map;
  }

  async readFile(relPath: string): Promise<Uint8Array> {
    const key = normalizeRel(relPath);
    const map = await this.resolveMap();
    const data = map.get(key);
    if (!data) throw new Error(`ENOENT: virtual file not found: '${relPath}'`);
    return data;
  }

  async list(relPath: string): Promise<VfsDirent[]> {
    const relDir = normalizeRel(relPath);
    const map = await this.resolveMap();
    return listFromKeys(map.keys(), (key) => map.get(key)?.byteLength ?? 0, relDir, true);
  }

  async stat(relPath: string): Promise<VfsStat | null> {
    const key = normalizeRel(relPath);
    const map = await this.resolveMap();
    if (!key) {
      return {
        path: '/',
        kind: 'directory',
        size: 0,
        mtimeMs: Date.now(),
        readonly: true,
        mount: this.kind,
      };
    }
    const data = map.get(key);
    if (data) {
      return {
        path: '/' + key,
        kind: 'file',
        size: data.byteLength,
        mtimeMs: Date.now(),
        readonly: true,
        mount: this.kind,
        mediaType: inferMediaType(key),
      };
    }
    const prefix = `${key}/`;
    for (const candidate of map.keys()) {
      if (candidate.startsWith(prefix)) {
        return {
          path: '/' + key,
          kind: 'directory',
          size: 0,
          mtimeMs: Date.now(),
          readonly: true,
          mount: this.kind,
        };
      }
    }
    return null;
  }
}

export class ReadOnlySnapshotMount extends MemoryMount {
  override readonly kind = 'snapshot';

  constructor(files: Record<string, string | Uint8Array>) {
    super(files, { readonly: true });
  }
}
