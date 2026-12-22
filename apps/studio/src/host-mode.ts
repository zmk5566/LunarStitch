export type StudioHostMode = 'standalone' | 'dsh-plugin';

export interface HostModeDetectionInput {
  explicit?: StudioHostMode;
  search?: string;
  isIframe?: boolean;
  globalDshFlag?: boolean;
}

export interface DshHostBridgeCommand {
  action: string;
  [key: string]: unknown;
}

export interface DshHostBridgeOptions {
  onHostDetected?: () => void;
  onCommand?: (command: DshHostBridgeCommand) => Promise<unknown>;
  getState?: () => Record<string, unknown>;
}

const TRUTH_VALUES = new Set(['1', 'true', 'yes', 'on']);
const FALSE_VALUES = new Set(['0', 'false', 'no', 'off']);

/**
 * Determine whether LunarStitch Studio is running as a standalone designer app
 * (with its own built-in Co-Designer chat sidebar) or embedded as a plugin
 * inside DeepSeek Harness (`dsh`), where the host shell already provides the
 * primary LLM conversation sidebar.
 */
export function detectStudioHostMode(input?: HostModeDetectionInput): StudioHostMode {
  if (input?.explicit) {
    return input.explicit;
  }

  const hasWindow = typeof window !== 'undefined';
  const search = input?.search ?? (hasWindow ? window.location.search : '');
  const params = new URLSearchParams(search);

  const hostParam = (params.get('host') ?? '').trim().toLowerCase();
  const embedParam = (params.get('embed') ?? '').trim().toLowerCase();
  const modeParam = (params.get('mode') ?? '').trim().toLowerCase();
  const chatParam = (params.get('chat') ?? '').trim().toLowerCase();

  // Explicit opt-in override (useful when previewing standalone UI inside an iframe)
  if (hostParam === 'standalone' || TRUTH_VALUES.has(chatParam)) {
    return 'standalone';
  }

  // Explicit DeepSeek Harness / embedded plugin signals
  if (
    hostParam === 'dsh' ||
    hostParam === 'harness' ||
    hostParam === 'plugin' ||
    embedParam === 'dsh' ||
    TRUTH_VALUES.has(embedParam) ||
    modeParam === 'plugin' ||
    modeParam === 'dsh' ||
    FALSE_VALUES.has(chatParam)
  ) {
    return 'dsh-plugin';
  }

  const globalObj = globalThis as Record<string, unknown>;
  const globalDshFlag =
    input?.globalDshFlag ??
    Boolean(
      globalObj.__DSH_HOST__ ||
        globalObj.__DEEPSEEK_HARNESS__ ||
        globalObj.__LUNARSTITCH_EMBED__,
    );
  if (globalDshFlag) {
    return 'dsh-plugin';
  }

  let isIframe = input?.isIframe;
  if (isIframe === undefined && hasWindow) {
    try {
      isIframe = window.self !== window.top;
    } catch {
      // Cross-origin iframe throws on accessing window.top
      isIframe = true;
    }
  }
  if (isIframe) {
    return 'dsh-plugin';
  }

  return 'standalone';
}

export function notifyDshHostState(state: Record<string, unknown>): void {
  if (typeof window === 'undefined') return;
  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(
        {
          type: 'lunarstitch:state-changed',
          protocol: 'lunarstitch-studio/1',
          state,
        },
        '*',
      );
    }
  } catch {
    // Ignore cross-origin postMessage restrictions
  }
}

/**
 * Bi-directional DeepSeek Harness / external host bridge over `window.postMessage`
 * AND `window.__LUNARSTITCH_STUDIO_BRIDGE__`:
 * - Announces `lunarstitch:studio-ready` when embedded in an iframe/host shell.
 * - Switches to `dsh-plugin` mode upon receiving `dsh:host-ready` / `dsh:plugin-init`.
 * - Executes incoming `{ type: 'lunarstitch:command', id, command }` payloads against
 *   all 29 live Studio tools and replies with `{ type: 'lunarstitch:command-result', id, ok, result | error }`.
 */
export function subscribeDshHostBridge(options: DshHostBridgeOptions): () => void {
  if (typeof window === 'undefined') return () => {};

  const replyToSource = (
    source: MessageEventSource | null,
    origin: string,
    payload: Record<string, unknown>,
  ) => {
    try {
      const target = (source ?? window.parent) as Window | null;
      if (target && typeof target.postMessage === 'function') {
        target.postMessage(payload, origin && origin !== 'null' ? origin : '*');
      }
    } catch {
      // Ignore postMessage target restrictions
    }
  };

  const handleMessage = (event: MessageEvent) => {
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    const record = data as Record<string, unknown>;

    if (
      record.type === 'dsh:host-ready' ||
      record.type === 'dsh:plugin-init' ||
      record.host === 'dsh' ||
      record.hostMode === 'dsh-plugin'
    ) {
      options.onHostDetected?.();
      return;
    }

    if (record.type === 'lunarstitch:ping') {
      replyToSource(event.source, event.origin, {
        type: 'lunarstitch:pong',
        protocol: 'lunarstitch-studio/1',
        state: options.getState?.() ?? {},
      });
      return;
    }

    if (record.type === 'lunarstitch:command' && options.onCommand) {
      const id = typeof record.id === 'string' ? record.id : String(record.id ?? '');
      const cmd = record.command;
      if (!cmd || typeof cmd !== 'object' || typeof (cmd as { action?: unknown }).action !== 'string') {
        replyToSource(event.source, event.origin, {
          type: 'lunarstitch:command-result',
          protocol: 'lunarstitch-studio/1',
          id,
          ok: false,
          error: 'Invalid lunarstitch:command payload (expected { action: string }).',
        });
        return;
      }

      void options
        .onCommand(cmd as DshHostBridgeCommand)
        .then((result) => {
          replyToSource(event.source, event.origin, {
            type: 'lunarstitch:command-result',
            protocol: 'lunarstitch-studio/1',
            id,
            ok: true,
            result,
          });
        })
        .catch((err: unknown) => {
          replyToSource(event.source, event.origin, {
            type: 'lunarstitch:command-result',
            protocol: 'lunarstitch-studio/1',
            id,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        });
    }
  };

  window.addEventListener('message', handleMessage);

  // Expose direct same-origin JS bridge for Electron / webview / DSH shell integrations
  const globalWin = window as unknown as Record<string, unknown>;
  globalWin.__LUNARSTITCH_STUDIO_BRIDGE__ = {
    protocol: 'lunarstitch-studio/1',
    executeTool: (command: DshHostBridgeCommand) => {
      if (!options.onCommand) {
        return Promise.reject(new Error('Studio bridge command handler is not ready.'));
      }
      return options.onCommand(command);
    },
    getState: () => options.getState?.() ?? {},
  };

  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(
        {
          type: 'lunarstitch:studio-ready',
          protocol: 'lunarstitch-studio/1',
          capabilities: {
            tools: 29,
            draft: true,
            ornaments: true,
            projector: true,
          },
        },
        '*',
      );
    }
  } catch {
    // Ignore cross-origin postMessage restrictions
  }

  return () => {
    window.removeEventListener('message', handleMessage);
    if (globalWin.__LUNARSTITCH_STUDIO_BRIDGE__) {
      delete globalWin.__LUNARSTITCH_STUDIO_BRIDGE__;
    }
  };
}

/**
 * Legacy helper retained for backward compatibility with host handshake callers.
 */
export function subscribeDshHostHandshake(onHostDetected: () => void): () => void {
  return subscribeDshHostBridge({ onHostDetected });
}
