export type StudioHostMode = 'standalone' | 'dsh-plugin';

export interface HostModeDetectionInput {
  explicit?: StudioHostMode;
  search?: string;
  isIframe?: boolean;
  globalDshFlag?: boolean;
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

/**
 * Listen for DeepSeek Harness postMessage handshakes and announce readiness
 * when embedded inside a host window/iframe.
 */
export function subscribeDshHostHandshake(onHostDetected: () => void): () => void {
  if (typeof window === 'undefined') return () => {};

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
      onHostDetected();
    }
  };

  window.addEventListener('message', handleMessage);

  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(
        {
          type: 'lunarstitch:studio-ready',
          protocol: 'lunarstitch-studio/1',
        },
        '*',
      );
    }
  } catch {
    // Ignore cross-origin postMessage restrictions
  }

  return () => {
    window.removeEventListener('message', handleMessage);
  };
}
