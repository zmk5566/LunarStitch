export type VfsEntryKind = 'file' | 'directory';

export interface VfsDirent {
  name: string;
  path: string;
  kind: VfsEntryKind;
  readonly: boolean;
  size?: number;
  mediaType?: string;
}

export interface VfsStat {
  path: string;
  kind: VfsEntryKind;
  size: number;
  mtimeMs: number;
  readonly: boolean;
  mount: string;
  mediaType?: string;
}

export interface VfsMount {
  readonly kind: string;
  readonly readonly?: boolean;
  readFile(relPath: string): Promise<Uint8Array> | Uint8Array;
  writeFile?(relPath: string, data: Uint8Array): Promise<void> | void;
  deleteFile?(relPath: string): Promise<void> | void;
  list(relPath: string): Promise<VfsDirent[]> | VfsDirent[];
  stat(relPath: string): Promise<VfsStat | null> | VfsStat | null;
}

export interface VfsChangeEvent {
  type: 'write' | 'delete' | 'mount' | 'unmount' | 'commit' | 'discard';
  path: string;
  branch?: string;
}

export interface VfsDiffEntry {
  path: string;
  status: 'added' | 'modified' | 'deleted';
  before?: string;
  after?: string;
  unifiedDiff?: string;
}

export interface VfsReadable {
  readBytes(path: string): Promise<Uint8Array>;
  readText(path: string): Promise<string>;
  readJson<T = unknown>(path: string): Promise<T>;
  exists(path: string): Promise<boolean>;
  stat(path: string): Promise<VfsStat | null>;
  list(dir?: string): Promise<VfsDirent[]>;
  walk(dir?: string): Promise<VfsStat[]>;
}

export interface VfsWritable extends VfsReadable {
  writeBytes(path: string, data: Uint8Array): Promise<void>;
  writeText(path: string, content: string): Promise<void>;
  delete(path: string): Promise<void>;
}

export function normalizeVfsPath(rawPath: string): string {
  const replaced = String(rawPath ?? '/').replaceAll('\\', '/').trim();
  const segments = replaced.split('/');
  const resolved: string[] = [];
  for (const segment of segments) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (resolved.length === 0) {
        throw new RangeError(`VFS path escapes root: '${rawPath}'`);
      }
      resolved.pop();
      continue;
    }
    resolved.push(segment);
  }
  return '/' + resolved.join('/');
}

export function joinVfsPath(...parts: string[]): string {
  return normalizeVfsPath(parts.join('/'));
}

export function dirnameVfsPath(path: string): string {
  const normalized = normalizeVfsPath(path);
  if (normalized === '/') return '/';
  const idx = normalized.lastIndexOf('/');
  return idx <= 0 ? '/' : normalized.slice(0, idx);
}

export function basenameVfsPath(path: string): string {
  const normalized = normalizeVfsPath(path);
  if (normalized === '/') return '';
  const idx = normalized.lastIndexOf('/');
  return normalized.slice(idx + 1);
}

export function inferMediaType(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.lunar')) return 'text/x-lunarstitch';
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.dxf')) return 'application/dxf';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.md')) return 'text/markdown';
  if (lower.endsWith('.yml') || lower.endsWith('.yaml')) return 'application/yaml';
  if (lower.endsWith('.glb')) return 'model/gltf-binary';
  if (lower.endsWith('.obj')) return 'text/plain';
  return 'application/octet-stream';
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function encodeUtf8(text: string): Uint8Array {
  return encoder.encode(text);
}

export function decodeUtf8(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}
