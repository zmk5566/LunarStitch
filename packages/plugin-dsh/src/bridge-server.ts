import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { inferMediaType } from '@lunarstitch/vfs';
import type { LunarRuntimeHandle } from './runtime.ts';
import { buildLunarTools, GuardedProposalManager, type LunarToolSpec } from './tools.ts';

export interface DshBridgeServerOptions {
  host?: string;
  port?: number;
  proposals?: GuardedProposalManager;
}

export interface DshBridgeServerHandle {
  url: string;
  host: string;
  port: number;
  server: Server;
  tools: LunarToolSpec[];
  proposals: GuardedProposalManager;
  broadcastEvent(eventName: string, data: unknown): void;
  close(): Promise<void>;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, PUT, OPTIONS',
    'access-control-allow-headers': 'Content-Type',
  });
  res.end(body);
}

async function readBodyBytes(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * Starts a live HTTP + Server-Sent Events (SSE) bridge exposing all LunarStitch
 * DSH cybernetic tools (`POST /tools/:name`), Plan-9 VFS endpoints (`GET/PUT /vfs/*`),
 * and real-time event streaming (`GET /events`) for external AI agents, DSH hosts,
 * and Studio sessions.
 */
export async function startDshBridgeServer(
  rt: LunarRuntimeHandle,
  options: DshBridgeServerOptions = {},
): Promise<DshBridgeServerHandle> {
  await rt.ready;
  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? 0;
  const proposals = options.proposals ?? new GuardedProposalManager(rt.ctx);
  const tools = buildLunarTools(rt.ctx, proposals);
  const toolByName = new Map(tools.map((t) => [t.name, t]));
  const sseClients = new Set<ServerResponse>();

  const broadcastEvent = (eventName: string, data: unknown) => {
    const line = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of sseClients) {
      if (!client.writableEnded) {
        client.write(line);
      } else {
        sseClients.delete(client);
      }
    }
  };

  const server = createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const rawUrl = req.url ?? '/';
    const parsedUrl = new URL(rawUrl, `http://${host}`);
    const pathname = parsedUrl.pathname;

    if (method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST, PUT, OPTIONS',
        'access-control-allow-headers': 'Content-Type',
      });
      res.end();
      return;
    }

    try {
      if (method === 'GET' && pathname === '/health') {
        const ir = rt.lunar.getActiveIr();
        const files = await rt.vfs.walk('/');
        sendJson(res, 200, {
          ok: true,
          protocol: 'lunarstitch.dsh-bridge@1',
          project: ir?.project.name ?? null,
          toolCount: tools.length,
          vfsFileCount: files.length,
          arrangementStrategy: rt.mannequin?.getActiveArrangementStrategyId() ?? null,
          proposalsCount: proposals.list().length,
        });
        return;
      }

      if (method === 'GET' && pathname === '/tools') {
        sendJson(res, 200, {
          protocol: 'lunarstitch.dsh-bridge@1',
          tools: tools.map((t) => ({
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          })),
        });
        return;
      }

      if (method === 'GET' && pathname === '/events') {
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
          'access-control-allow-origin': '*',
        });
        res.write(`event: connected\ndata: ${JSON.stringify({ protocol: 'lunarstitch.dsh-bridge@1' })}\n\n`);
        sseClients.add(res);
        req.on('close', () => {
          sseClients.delete(res);
        });
        return;
      }

      if (method === 'POST' && pathname.startsWith('/tools/')) {
        const toolName = decodeURIComponent(pathname.slice('/tools/'.length));
        const spec = toolByName.get(toolName);
        if (!spec) {
          sendJson(res, 404, { ok: false, error: `Unknown DSH tool '${toolName}'` });
          return;
        }
        const rawBody = (await readBodyBytes(req)).toString('utf8').trim();
        const args = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
        const result = await spec.execute(args);
        broadcastEvent('tool_executed', {
          tool: toolName,
          timestamp: new Date().toISOString(),
        });
        sendJson(res, 200, { ok: true, tool: toolName, result });
        return;
      }

      if (pathname === '/vfs' || pathname === '/vfs/') {
        const entries = await rt.vfs.walk('/');
        sendJson(res, 200, { files: entries });
        return;
      }

      if (pathname.startsWith('/vfs/')) {
        const vfsPath = decodeURIComponent(pathname.slice('/vfs'.length));
        if (method === 'GET') {
          const stat = await rt.vfs.stat(vfsPath);
          if (!stat) {
            sendJson(res, 404, { ok: false, error: `VFS path not found: ${vfsPath}` });
            return;
          }
          if (stat.kind === 'directory') {
            const list = await rt.vfs.list(vfsPath);
            sendJson(res, 200, { path: vfsPath, entries: list });
            return;
          }
          const bytes = await rt.vfs.readBytes(vfsPath);
          res.writeHead(200, {
            'content-type': stat.mediaType ?? inferMediaType(vfsPath),
            'content-length': bytes.byteLength,
            'access-control-allow-origin': '*',
          });
          res.end(Buffer.from(bytes));
          return;
        }
        if (method === 'PUT') {
          const body = await readBodyBytes(req);
          await rt.vfs.writeBytes(vfsPath, new Uint8Array(body));
          broadcastEvent('vfs_changed', {
            path: vfsPath,
            size: body.byteLength,
            timestamp: new Date().toISOString(),
          });
          sendJson(res, 200, { ok: true, path: vfsPath, size: body.byteLength });
          return;
        }
      }

      sendJson(res, 404, { ok: false, error: `Unsupported route: ${method} ${pathname}` });
    } catch (error) {
      sendJson(res, 400, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort;
  const url = `http://${host}:${actualPort}`;

  return {
    url,
    host,
    port: actualPort,
    server,
    tools,
    proposals,
    broadcastEvent,
    async close() {
      for (const client of sseClients) {
        if (!client.writableEnded) client.end();
      }
      sseClients.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
