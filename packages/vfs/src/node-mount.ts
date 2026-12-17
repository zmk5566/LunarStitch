import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import {
  inferMediaType,
  normalizeVfsPath,
  type VfsDirent,
  type VfsMount,
  type VfsStat,
} from './types.ts';

/**
 * Node.js host filesystem mount. Kept in a dedicated entry point so browser
 * bundles never import `node:fs`.
 */
export class NodeFsMount implements VfsMount {
  readonly kind = 'node-fs';
  readonly readonly: boolean;
  private readonly rootDir: string;

  constructor(rootDir: string, options: { readonly?: boolean } = {}) {
    this.rootDir = resolve(rootDir);
    this.readonly = Boolean(options.readonly);
  }

  private toHostPath(relPath: string): string {
    const normalized = normalizeVfsPath(relPath);
    const trimmed = normalized === '/' ? '' : normalized.slice(1);
    const full = resolve(this.rootDir, trimmed);
    const rel = relative(this.rootDir, full);
    if (rel.startsWith('..') || rel.includes('../')) {
      throw new RangeError(`Path escapes NodeFsMount root: '${relPath}'`);
    }
    return full;
  }

  async readFile(relPath: string): Promise<Uint8Array> {
    const buf = await readFile(this.toHostPath(relPath));
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }

  async writeFile(relPath: string, data: Uint8Array): Promise<void> {
    if (this.readonly) {
      throw new Error(`EROFS: NodeFsMount '${this.rootDir}' is read-only`);
    }
    const target = this.toHostPath(relPath);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, data);
  }

  async deleteFile(relPath: string): Promise<void> {
    if (this.readonly) {
      throw new Error(`EROFS: NodeFsMount '${this.rootDir}' is read-only`);
    }
    await rm(this.toHostPath(relPath));
  }

  async list(relPath: string): Promise<VfsDirent[]> {
    const dir = this.toHostPath(relPath);
    const base = normalizeVfsPath(relPath);
    const entries = await readdir(dir, { withFileTypes: true });
    const result: VfsDirent[] = [];
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const childPath = base === '/' ? `/${entry.name}` : `${base}/${entry.name}`;
      if (entry.isDirectory()) {
        result.push({
          name: entry.name,
          path: childPath,
          kind: 'directory',
          readonly: this.readonly,
        });
      } else if (entry.isFile()) {
        const s = await stat(resolve(dir, entry.name));
        result.push({
          name: entry.name,
          path: childPath,
          kind: 'file',
          readonly: this.readonly,
          size: s.size,
          mediaType: inferMediaType(entry.name),
        });
      }
    }
    return result.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  async stat(relPath: string): Promise<VfsStat | null> {
    const normalized = normalizeVfsPath(relPath);
    try {
      const s = await stat(this.toHostPath(relPath));
      return {
        path: normalized,
        kind: s.isDirectory() ? 'directory' : 'file',
        size: s.isDirectory() ? 0 : s.size,
        mtimeMs: s.mtimeMs,
        readonly: this.readonly,
        mount: this.kind,
        ...(s.isFile() ? { mediaType: inferMediaType(normalized) } : {}),
      };
    } catch {
      return null;
    }
  }
}
