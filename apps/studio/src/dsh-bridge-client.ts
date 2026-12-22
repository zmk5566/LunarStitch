export interface DshServerStatus {
  ok: boolean;
  protocol: string;
  configured: boolean;
  keySource: 'environment' | 'session' | 'none';
  serverManagedKey?: boolean;
  accessRequired?: boolean;
  accessMode?: 'ai' | 'site';
  authorized?: boolean;
  remainingTurnsToday?: number | null;
  maxTurnsPerDay?: number | null;
  model: string;
  baseUrl: string;
  token: string;
  toolCount: number;
}

export interface DshConversationSummary {
  id: string;
  title: string;
  updated: number;
  scope?: string;
}

export interface DshArchivedMessage {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  text: string;
  toolName?: string;
  detail?: string;
}

export interface DshStudioCommand {
  action: string;
  [key: string]: unknown;
}

export interface DshTurnResult {
  text: string;
  tools: Array<{ action: string; error: string | null }>;
}

/**
 * Probes the local Vite/Node DeepSeek Harness (DSH) middleware.
 * Returns null cleanly when Studio is hosted purely statically without a DSH server.
 */
export async function fetchDshServerStatus(): Promise<DshServerStatus | null> {
  try {
    const res = await fetch('/api/assistant/status', {
      method: 'GET',
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<DshServerStatus>;
    if (!data || data.ok !== true || typeof data.token !== 'string') return null;
    return data as DshServerStatus;
  } catch {
    return null;
  }
}

export async function unlockDshAccess(
  code: string,
): Promise<{ ok: boolean; unlocked?: boolean; error?: string }> {
  const res = await fetch('/api/assistant/unlock', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    unlocked?: boolean;
    error?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error ?? `Unlock failed (HTTP ${res.status})`);
  }
  return { ok: true, unlocked: true };
}

export async function updateDshServerConfig(
  token: string,
  config: { apiKey?: string; model?: string; baseUrl?: string },
): Promise<{ ok: boolean; configured: boolean; model: string; baseUrl: string }> {
  const res = await fetch('/api/assistant/config', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-lunar-token': token,
    },
    body: JSON.stringify(config),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error ?? `DSH config HTTP ${res.status}`);
  }
  return data;
}

export async function listDshConversations(
  token: string,
  scope: string,
): Promise<DshConversationSummary[]> {
  try {
    const res = await fetch('/api/assistant/conversations', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-lunar-token': token,
      },
      body: JSON.stringify({ scope }),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export async function readDshConversation(
  token: string,
  sessionId: string,
  scope: string,
): Promise<DshArchivedMessage[]> {
  const res = await fetch('/api/assistant/conversation', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-lunar-token': token,
    },
    body: JSON.stringify({ sessionId, scope }),
  });
  if (!res.ok) return [];
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

/**
 * Runs one multi-step streaming DeepSeek Harness (DSH) turn over NDJSON,
 * executing incoming browser tool commands against the live Studio engine
 * and posting each tool result back to `/api/assistant/result`.
 */
export async function runDshTurn(params: {
  token: string;
  sessionId: string;
  text: string;
  locale: string;
  context: Record<string, unknown>;
  attachments?: Array<{
    name: string;
    kind: string;
    mimeType: string;
    textPreview?: string;
    visionDataUrl?: string;
  }>;
  onStatus?: (text: string) => void;
  onToolStart?: (command: DshStudioCommand) => void;
  onToolFinish?: (command: DshStudioCommand, ok: boolean, error?: string) => void;
  executeTool: (command: DshStudioCommand) => Promise<unknown>;
  signal?: AbortSignal;
}): Promise<DshTurnResult> {
  const res = await fetch('/api/assistant/turn', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-lunar-token': params.token,
    },
    body: JSON.stringify({
      sessionId: params.sessionId,
      text: params.text,
      locale: params.locale,
      context: params.context,
      attachments: params.attachments ?? [],
    }),
    signal: params.signal,
  });

  if (!res.ok) {
    let errText = `DSH HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.error) errText = String(data.error);
    } catch {
      // Ignore parse error
    }
    throw new Error(errText);
  }

  if (!res.body) {
    throw new Error('DSH response stream unavailable.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalResult: DshTurnResult | null = null;
  let streamError: string | null = null;

  const postToolResult = async (id: string, payload: { result?: unknown; error?: string }) => {
    await fetch('/api/assistant/result', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-lunar-token': params.token,
      },
      body: JSON.stringify({
        sessionId: params.sessionId,
        id,
        ...payload,
      }),
    });
  };

  const handleLine = async (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let ev: Record<string, unknown>;
    try {
      ev = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return;
    }

    if (ev.type === 'status' && typeof ev.text === 'string') {
      params.onStatus?.(ev.text);
      return;
    }

    if (ev.type === 'tool' && typeof ev.id === 'string' && ev.command && typeof ev.command === 'object') {
      const cmd = ev.command as DshStudioCommand;
      params.onToolStart?.(cmd);
      try {
        const result = await params.executeTool(cmd);
        params.onToolFinish?.(cmd, true);
        await postToolResult(ev.id, { result });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        params.onToolFinish?.(cmd, false, msg);
        await postToolResult(ev.id, { error: msg });
      }
      return;
    }

    if (ev.type === 'done') {
      finalResult = {
        text: typeof ev.text === 'string' ? ev.text : '',
        tools: Array.isArray(ev.tools)
          ? (ev.tools as Array<{ action: string; error: string | null }>)
          : [],
      };
      return;
    }

    if (ev.type === 'error') {
      streamError = typeof ev.error === 'string' ? ev.error : 'DSH turn failed';
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl = buffer.indexOf('\n');
    while (nl >= 0) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      await handleLine(line);
      nl = buffer.indexOf('\n');
    }
  }
  if (buffer.trim()) {
    await handleLine(buffer);
  }

  if (streamError) {
    throw new Error(streamError);
  }
  return finalResult ?? { text: 'Completed.', tools: [] };
}
