import { readdir, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { join } from 'node:path';

export const sessionIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

async function directories(dirPath) {
  try {
    return (await readdir(dirPath, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch (error) {
    if (error && error.code === 'ENOENT') return [];
    throw error;
  }
}

async function* readJsonlEvents(filePath) {
  const stream = createReadStream(filePath, { encoding: 'utf8' });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        continue;
      }
      yield event;
    }
  } finally {
    lines.close();
    stream.destroy();
  }
}

function parseCollaborationRequest(event) {
  if (event.type !== 'user/message') return null;
  const raw = event.data?.content?.find((part) => part.type === 'text')?.text ?? '';
  const marker = '\n\nUser request:\n';
  const idx = raw.indexOf(marker);
  if (!raw.startsWith('COLLABORATION\n') || idx < 0) return null;
  const lines = raw.split('\n');
  let context;
  try {
    context = JSON.parse(lines[3] ?? '{}');
  } catch {
    return null;
  }
  const scope = context.projectId ? `project:${context.projectId}` : 'project:default';
  return {
    scope,
    text: raw.slice(idx + marker.length).trim(),
    projectLabel: context.projectLabel ?? null,
  };
}

export function createConversationArchive(baseDir) {
  const cache = new Map();

  async function locate(id) {
    if (!sessionIdPattern.test(id)) throw new Error('Invalid session ID');
    const dir = join(baseDir, id, 'sessions');
    for (const workspace of await directories(dir)) {
      const filePath = join(dir, workspace, id, 'session.v4.jsonl');
      try {
        const info = await stat(filePath);
        return { path: filePath, updated: info.mtimeMs };
      } catch (error) {
        if (!error || error.code !== 'ENOENT') throw error;
      }
    }
    return null;
  }

  async function describe(id) {
    const file = await locate(id);
    if (!file) return null;
    if (!cache.has(id)) {
      let cwd;
      for await (const event of readJsonlEvents(file.path)) {
        if (event.type === 'session') cwd = event.cwd;
        const msg = parseCollaborationRequest(event);
        if (msg) {
          cache.set(id, { scope: msg.scope, title: msg.text.slice(0, 80), cwd });
          break;
        }
      }
    }
    if (cache.has(id)) return { id, ...cache.get(id), ...file };
    return null;
  }

  async function list(scope) {
    const items = [];
    for (const id of await directories(baseDir)) {
      if (!sessionIdPattern.test(id)) continue;
      const item = await describe(id);
      if (item && (scope === undefined || item.scope === scope)) {
        items.push({
          id,
          title: item.title,
          updated: item.updated,
          ...(scope === undefined ? { scope: item.scope } : {}),
        });
      }
    }
    return items.sort((a, b) => b.updated - a.updated);
  }

  async function read(id, scope) {
    const item = await describe(id);
    if (!item || (scope && item.scope !== scope)) {
      throw new Error('Conversation not found for this project');
    }
    const entries = [];
    const calls = new Map();
    for await (const event of readJsonlEvents(item.path)) {
      const msg = parseCollaborationRequest(event);
      if (msg) {
        entries.push({ id: String(event.seq), role: 'user', text: msg.text });
      }
      if (event.type === 'assistant/message') {
        const text = (event.data?.message?.content ?? [])
          .filter((part) => part.type === 'text')
          .map((part) => part.text)
          .join('');
        if (text) entries.push({ id: String(event.seq), role: 'assistant', text });
      }
      if (event.type === 'tool/call') {
        const entry = { id: String(event.seq), role: 'tool', toolName: event.data?.name ?? 'tool', text: event.data?.name ?? 'tool' };
        entries.push(entry);
        if (event.data?.callId) calls.set(event.data.callId, entry);
      }
      if (event.type === 'tool/result') {
        const result = event.data?.message;
        const entry = calls.get(result?.source?.callId ?? result?.toolCallId);
        if (entry) {
          const detail = (result?.content ?? [])
            .filter((part) => part.type === 'text')
            .map((part) => part.text)
            .join('\n');
          if (detail) entry.detail = detail;
        }
      }
    }
    return entries;
  }

  return { list, describe, read, locate };
}
