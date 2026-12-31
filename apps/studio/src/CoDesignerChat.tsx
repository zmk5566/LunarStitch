import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { LunarIr } from '@lunarstitch/core';
import {
  extractEditableParams,
  type CyberneticFitDiagnosis,
  type GuardedProposal,
} from '@lunarstitch/plugin-dsh';
import type {
  CompiledMannequin,
  SceneFitAudit,
  SceneStrainAudit,
} from '@lunarstitch/plugin-mannequin';
import {
  fetchDshServerStatus,
  listDshConversations,
  readDshConversation,
  runDshTurn,
  unlockDshAccess,
  updateDshServerConfig,
  type DshConversationSummary,
  type DshServerStatus,
  type DshStudioCommand,
} from './dsh-bridge-client.ts';
import { linearRgbToHex } from './source-patcher.ts';
import { ManifestDiffBlock } from './ManifestDiffBlock.tsx';

export type ChatAttachmentKind = 'image' | 'svg' | 'dxf' | 'stl' | 'lunar' | 'text' | 'file';

export interface ChatAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: ChatAttachmentKind;
  dataUrl?: string;
  /** Rasterized PNG data URL used for vision APIs that do not accept image/svg+xml directly. */
  visionDataUrl?: string;
  textPreview?: string;
  file?: File;
  width?: number;
  height?: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: number;
  attachments?: ChatAttachment[];
  proposalId?: string;
  actionNote?: string;
  providerLabel?: string;
  toolsUsed?: Array<{ action: string; error: string | null }>;
}

export type LlmProviderPreset =
  | 'dsh'
  | 'builtin'
  | 'deepseek'
  | 'openai'
  | 'anthropic'
  | 'ollama'
  | 'custom';

export function resolveOpenAiChatEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
  return `${trimmed}/chat/completions`;
}

export function resolveAnthropicMessagesEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (/\/messages$/i.test(trimmed)) return trimmed;
  if (/\/v1$/i.test(trimmed)) return `${trimmed}/messages`;
  return `${trimmed}/v1/messages`;
}

export interface LlmConnectionSettings {
  provider: LlmProviderPreset;
  baseUrl: string;
  model: string;
  apiKey: string;
}

const LLM_SETTINGS_KEY = 'lunarstitch.studio.llm.v1';

const PROVIDER_DEFAULTS: Record<
  LlmProviderPreset,
  { label: string; baseUrl: string; model: string; requiresKey: boolean }
> = {
  dsh: {
    label: 'DSH',
    baseUrl: 'https://api.deepseek.com/anthropic',
    model: 'deepseek-flash',
    requiresKey: false,
  },
  builtin: {
    label: 'Built-In',
    baseUrl: '',
    model: 'studio-co-designer',
    requiresKey: false,
  },
  deepseek: {
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-flash',
    requiresKey: true,
  },
  openai: {
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    requiresKey: true,
  },
  anthropic: {
    label: 'Anthropic',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-sonnet-4-20250514',
    requiresKey: true,
  },
  ollama: {
    label: 'Ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5vl:7b',
    requiresKey: false,
  },
  custom: {
    label: 'Custom API',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    requiresKey: false,
  },
};

const COLOR_DICTIONARY: Array<{ keywords: string[]; label: string; hex: string }> = [
  { keywords: ['sage', '鼠尾草', '灰绿', '橄榄', 'olive'], label: 'Sage Olive', hex: '#6B7D65' },
  { keywords: ['forest', '墨绿', '森林绿', 'emerald', '深绿'], label: 'Forest Green', hex: '#2F4A3C' },
  { keywords: ['navy', '藏青', '海军蓝', '深蓝', 'indigo', '牛仔蓝'], label: 'Deep Navy', hex: '#283A56' },
  { keywords: ['slate', '雾蓝', '灰蓝', 'sky', '浅蓝'], label: 'Slate Blue', hex: '#5D7690' },
  { keywords: ['burgundy', '酒红', '勃艮第', 'wine', '暗红'], label: 'Burgundy', hex: '#6B2834' },
  { keywords: ['terracotta', '陶土', '砖红', '焦糖', 'rust', 'rusty'], label: 'Terracotta', hex: '#A7553B' },
  { keywords: ['cognac', '干邑', '棕褐', '鞍革', 'tan', 'camel', '驼色'], label: 'Cognac Tan', hex: '#A46A3D' },
  { keywords: ['espresso', '浓缩', '深棕', '巧克力', 'dark brown', '咖啡'], label: 'Dark Espresso', hex: '#3D2920' },
  { keywords: ['cream', '米白', '象牙', 'ivory', 'ecru', '本白', '燕麦'], label: 'Warm Ecru', hex: '#DDD5C5' },
  { keywords: ['charcoal', '炭灰', '深灰', 'graphite', '烟灰'], label: 'Charcoal', hex: '#373B42' },
  { keywords: ['black', '黑色', '纯黑', '曜石', 'noir'], label: 'Matte Black', hex: '#1E2024' },
  { keywords: ['sand', '沙色', '卡其', 'khaki', 'beige'], label: 'Warm Khaki', hex: '#B5A184' },
  { keywords: ['rose', '玫瑰', '烟粉', 'blush', '豆沙'], label: 'Dusty Rose', hex: '#B07778' },
];

export interface CoDesignerChatProps {
  projectLabel: string;
  exampleId: string;
  ir: LunarIr | null;
  activeSourceText: string;
  mannequin: CompiledMannequin | null;
  fitAudit: SceneFitAudit | null;
  strainAudit: SceneStrainAudit | null;
  closuresTotalCount: number;
  closuresEngagedCount: number;
  proposals: GuardedProposal[];
  cyberBusy: string | null;
  onCapture3D: () => string | null;
  onCollapse: () => void;
  onDiagnoseFit: () => Promise<CyberneticFitDiagnosis | null>;
  onAutoOptimize: () => Promise<GuardedProposal | null>;
  onProposeParamPatch: (
    paramName: string,
    nextValue: string,
    summary: string,
    evaluatePhysics: boolean,
  ) => Promise<GuardedProposal | null>;
  onApplyProposal: (id: string) => Promise<void>;
  onDiscardProposal: (id: string) => void;
  onPatchMaterial: (materialName: string, prop: string, value: string) => Promise<void>;
  onToggleClosures: () => void;
  onChangeMannequinPreset: (preset: string) => void;
  onImportDxfFile: (file: File) => Promise<void>;
  onLoadStlFile: (file: File) => void;
  onUploadOrnamentStl?: (file: File) => void;
  activeView?: string;
  selectedPanel?: string | null;
  onExecuteDshTool?: (command: DshStudioCommand) => Promise<unknown>;
}

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function friendlyName(raw: string): string {
  return raw
    .split('_')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function renderFormattedText(text: string): ReactNode {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      return <strong key={i}>{tok.slice(2, -2)}</strong>;
    }
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
      return (
        <code key={i} className="chat-inline-code">
          {tok.slice(1, -1)}
        </code>
      );
    }
    return tok;
  });
}

function loadLlmSettings(): LlmConnectionSettings {
  if (typeof window === 'undefined') {
    return {
      provider: 'builtin',
      baseUrl: '',
      model: PROVIDER_DEFAULTS.builtin.model,
      apiKey: '',
    };
  }
  try {
    const raw = window.localStorage.getItem(LLM_SETTINGS_KEY);
    if (!raw) {
      return {
        provider: 'builtin',
        baseUrl: '',
        model: PROVIDER_DEFAULTS.builtin.model,
        apiKey: '',
      };
    }
    const parsed = JSON.parse(raw) as Partial<LlmConnectionSettings>;
    const provider: LlmProviderPreset =
      parsed.provider && parsed.provider in PROVIDER_DEFAULTS ? parsed.provider : 'builtin';
    const def = PROVIDER_DEFAULTS[provider];
    return {
      provider,
      baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : def.baseUrl,
      model: typeof parsed.model === 'string' && parsed.model ? parsed.model : def.model,
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
    };
  } catch {
    return {
      provider: 'builtin',
      baseUrl: '',
      model: PROVIDER_DEFAULTS.builtin.model,
      apiKey: '',
    };
  }
}

function saveLlmSettings(settings: LlmConnectionSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LLM_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

function classifyAttachment(file: File): ChatAttachmentKind {
  const lower = file.name.toLowerCase();
  if (file.type === 'image/svg+xml' || lower.endsWith('.svg')) return 'svg';
  if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/.test(lower)) return 'image';
  if (lower.endsWith('.dxf')) return 'dxf';
  if (lower.endsWith('.stl')) return 'stl';
  if (lower.endsWith('.lunar')) return 'lunar';
  if (
    file.type.startsWith('text/') ||
    /\.(json|md|txt|csv|yaml|yml)$/.test(lower)
  ) {
    return 'text';
  }
  return 'file';
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function readImageDimensions(dataUrl: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

function rasterizeSvgToPng(
  svgDataUrl: string,
  maxSide = 1024,
): Promise<{ pngDataUrl: string; width: number; height: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const natW = img.naturalWidth || 640;
      const natH = img.naturalHeight || 640;
      const scale = Math.min(1, maxSide / Math.max(natW, natH));
      const w = Math.max(1, Math.round(natW * scale));
      const h = Math.max(1, Math.round(natH * scale));
      try {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve({ pngDataUrl: canvas.toDataURL('image/png'), width: natW, height: natH });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = svgDataUrl;
  });
}

function downscaleImageForVision(
  dataUrl: string,
  maxSide = 1280,
): Promise<{ visionDataUrl: string; width: number; height: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const natW = img.naturalWidth || 640;
      const natH = img.naturalHeight || 640;
      if (Math.max(natW, natH) <= maxSide && dataUrl.length <= 450_000) {
        resolve({ visionDataUrl: dataUrl, width: natW, height: natH });
        return;
      }
      const scale = Math.min(1, maxSide / Math.max(natW, natH));
      const w = Math.max(1, Math.round(natW * scale));
      const h = Math.max(1, Math.round(natH * scale));
      try {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ visionDataUrl: dataUrl, width: natW, height: natH });
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve({ visionDataUrl: canvas.toDataURL('image/jpeg', 0.86), width: natW, height: natH });
      } catch {
        resolve({ visionDataUrl: dataUrl, width: natW, height: natH });
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

async function fileToAttachment(file: File): Promise<ChatAttachment> {
  const kind = classifyAttachment(file);
  const att: ChatAttachment = {
    id: uid('att'),
    name: file.name,
    mimeType: file.type || (kind === 'svg' ? 'image/svg+xml' : 'application/octet-stream'),
    sizeBytes: file.size,
    kind,
    file,
  };
  if (kind === 'svg') {
    const rawSvg = await file.text();
    att.textPreview = rawSvg.slice(0, 6000);
    const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(rawSvg)}`;
    att.dataUrl = svgDataUrl;
    const raster = await rasterizeSvgToPng(svgDataUrl);
    if (raster) {
      att.visionDataUrl = raster.pngDataUrl;
      att.width = raster.width;
      att.height = raster.height;
    }
  } else if (kind === 'image') {
    const dataUrl = await readFileAsDataUrl(file);
    att.dataUrl = dataUrl;
    const scaled = await downscaleImageForVision(dataUrl, 1280);
    if (scaled) {
      att.visionDataUrl = scaled.visionDataUrl;
      att.width = scaled.width;
      att.height = scaled.height;
    } else {
      att.visionDataUrl = dataUrl;
      const dims = await readImageDimensions(dataUrl);
      if (dims) {
        att.width = dims.width;
        att.height = dims.height;
      }
    }
  } else if (kind === 'lunar' || kind === 'text' || kind === 'dxf') {
    const rawText = await file.text();
    att.textPreview = rawText.slice(0, 6000);
  }
  return att;
}

interface ParsedStudioAction {
  type: 'propose_param' | 'patch_material' | 'diagnose_fit' | 'auto_optimize' | 'toggle_closures';
  paramName?: string;
  value?: string;
  summary?: string;
  materialName?: string;
  prop?: string;
}

function extractActionBlocks(text: string): { cleanText: string; actions: ParsedStudioAction[] } {
  const actions: ParsedStudioAction[] = [];
  const cleanText = text
    .replace(/```lunarstitch-action\s*([\s\S]*?)```/gi, (_, jsonBody: string) => {
      try {
        const parsed = JSON.parse(jsonBody.trim()) as ParsedStudioAction | ParsedStudioAction[];
        if (Array.isArray(parsed)) actions.push(...parsed);
        else if (parsed && typeof parsed === 'object') actions.push(parsed);
      } catch {
        // Ignore malformed block
      }
      return '';
    })
    .trim();
  return { cleanText, actions };
}

export function CoDesignerChat({
  projectLabel,
  exampleId,
  ir,
  activeSourceText,
  mannequin,
  fitAudit,
  strainAudit,
  closuresTotalCount,
  closuresEngagedCount,
  proposals,
  cyberBusy,
  onCapture3D,
  onCollapse,
  onDiagnoseFit,
  onAutoOptimize,
  onProposeParamPatch,
  onApplyProposal,
  onDiscardProposal,
  onPatchMaterial,
  onToggleClosures,
  onChangeMannequinPreset,
  onImportDxfFile,
  onLoadStlFile,
  onUploadOrnamentStl,
  activeView = 'split',
  selectedPanel = null,
  onExecuteDshTool,
}: CoDesignerChatProps) {
  const [settings, setSettings] = useState<LlmConnectionSettings>(() => loadLlmSettings());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dshStatus, setDshStatus] = useState<DshServerStatus | null>(null);
  const [dshSessionId, setDshSessionId] = useState<string>(() =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : '00000000-0000-4000-8000-000000000001',
  );
  const [dshRecentChats, setDshRecentChats] = useState<DshConversationSummary[]>([]);
  const [dshChatsOpen, setDshChatsOpen] = useState(false);
  const [dshServerKeyDraft, setDshServerKeyDraft] = useState('');
  const [dshConfigNotice, setDshConfigNotice] = useState<string | null>(null);
  const [inviteCodeDraft, setInviteCodeDraft] = useState('');
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [liveStatusText, setLiveStatusText] = useState<string | null>(null);
  const [liveTools, setLiveTools] = useState<
    Array<{ action: string; status: 'running' | 'ok' | 'error' }>
  >([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draftText, setDraftText] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [sending, setSending] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; name: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const dragDepthRef = useRef(0);

  // Probe the local Vite/Node DeepSeek Harness (DSH) server on mount
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const status = await fetchDshServerStatus();
      if (cancelled || !status) return;
      setDshStatus(status);
      // Auto-select DeepSeek Harness when available and user hasn't picked a custom external provider
      setSettings((prev) => {
        if (prev.provider === 'builtin') {
          const next: LlmConnectionSettings = {
            ...prev,
            provider: 'dsh',
            model: status.model || prev.model,
            baseUrl: status.baseUrl || prev.baseUrl,
          };
          saveLlmSettings(next);
          return next;
        }
        return prev;
      });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Refresh persisted DSH conversation list whenever project or DSH token changes
  const refreshDshConversations = useCallback(async () => {
    if (!dshStatus?.token) return;
    const list = await listDshConversations(dshStatus.token, `project:${exampleId}`);
    setDshRecentChats(list);
  }, [dshStatus?.token, exampleId]);

  useEffect(() => {
    void refreshDshConversations();
  }, [refreshDshConversations]);

  const startNewDshChat = () => {
    setMessages([]);
    setDshChatsOpen(false);
    setDshSessionId(
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `00000000-0000-4000-8000-${Date.now().toString(16).padStart(12, '0').slice(-12)}`,
    );
  };

  const handleLoadDshConversation = async (id: string) => {
    if (!dshStatus?.token) return;
    setDshChatsOpen(false);
    const archived = await readDshConversation(dshStatus.token, id, `project:${exampleId}`);
    const converted: ChatMessage[] = [];
    for (const entry of archived) {
      if (entry.role === 'user') {
        converted.push({
          id: entry.id,
          role: 'user',
          text: entry.text,
          timestamp: Date.now(),
        });
      } else if (entry.role === 'assistant') {
        converted.push({
          id: entry.id,
          role: 'assistant',
          text: entry.text,
          timestamp: Date.now(),
          providerLabel: 'DeepSeek Harness (DSH)',
        });
      }
    }
    setDshSessionId(id);
    setMessages(converted);
  };

  const handleUnlockInvite = async () => {
    const code = inviteCodeDraft.trim();
    if (!code) return;
    setInviteBusy(true);
    setInviteError(null);
    try {
      await unlockDshAccess(code);
      setInviteCodeDraft('');
      const refreshed = await fetchDshServerStatus();
      if (refreshed) {
        setDshStatus(refreshed);
        setSettings((prev) => {
          const next: LlmConnectionSettings = {
            ...prev,
            provider: 'dsh',
            model: refreshed.model || prev.model,
            baseUrl: refreshed.baseUrl || prev.baseUrl,
          };
          saveLlmSettings(next);
          return next;
        });
      }
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : 'Invalid invite code.');
    } finally {
      setInviteBusy(false);
    }
  };

  const handleSaveDshServerConfig = async () => {
    if (!dshStatus?.token) return;
    setDshConfigNotice(null);
    try {
      const updated = await updateDshServerConfig(dshStatus.token, {
        ...(dshServerKeyDraft.trim() ? { apiKey: dshServerKeyDraft.trim() } : {}),
        model: settings.model,
        baseUrl: settings.baseUrl,
      });
      setDshStatus((prev) =>
        prev
          ? {
              ...prev,
              configured: updated.configured,
              keySource: updated.configured
                ? prev.keySource === 'environment' && !dshServerKeyDraft.trim()
                  ? 'environment'
                  : 'session'
                : 'none',
              model: updated.model,
              baseUrl: updated.baseUrl,
            }
          : prev,
      );
      setDshServerKeyDraft('');
      setDshConfigNotice(
        updated.configured
          ? 'DSH server configured and ready for multi-step tool calling.'
          : 'Saved model settings (set DEEPSEEK_API_KEY to enable live DSH turns).',
      );
    } catch (err) {
      setDshConfigNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const editableParams = useMemo(
    () =>
      extractEditableParams(activeSourceText, ir).filter(
        (p) => p.valueMmOrScalar !== null && p.name !== 'panel_gap',
      ),
    [activeSourceText, ir],
  );

  const primaryMaterialName = useMemo(() => {
    if (!ir) return null;
    const names = Object.keys(ir.materials);
    return names[0] ?? null;
  }, [ir]);

  const proposalsById = useMemo(
    () => new Map(proposals.map((p) => [p.id, p])),
    [proposals],
  );

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, sending]);

  const updateSettings = (patch: Partial<LlmConnectionSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveLlmSettings(next);
      return next;
    });
  };

  const handleSelectProvider = (provider: LlmProviderPreset) => {
    const def = PROVIDER_DEFAULTS[provider];
    updateSettings({
      provider,
      baseUrl: def.baseUrl,
      model: def.model,
    });
  };

  const addFiles = useCallback(async (files: FileList | File[]) => {
    const arr = Array.from(files);
    if (arr.length === 0) return;
    const converted = await Promise.all(arr.map((f) => fileToAttachment(f)));
    setPendingAttachments((prev) => [...prev, ...converted]);
  }, []);

  const handleSnap3D = useCallback(() => {
    const dataUrl = onCapture3D();
    if (!dataUrl) return;
    const approxBytes = Math.round((dataUrl.length * 3) / 4);
    const snapAtt: ChatAttachment = {
      id: uid('snap3d'),
      name: `${exampleId}-3d-view.png`,
      mimeType: 'image/png',
      sizeBytes: approxBytes,
      kind: 'image',
      dataUrl,
    };
    setPendingAttachments((prev) => [...prev, snapAtt]);
  }, [onCapture3D, exampleId]);

  const handlePaste = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const files: File[] = [];
      for (const item of Array.from(items)) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length > 0) {
        e.preventDefault();
        void addFiles(files);
      }
    },
    [addFiles],
  );

  const buildStudioContextSummary = useCallback((): string => {
    const lines: string[] = [
      `Active Project: ${projectLabel} (${exampleId})`,
      mannequin ? `Mannequin: ${mannequin.label} (${mannequin.preset})` : 'Form: Leathercraft / Bag (no mannequin)',
    ];
    if (ir) {
      lines.push(`Panels (${Object.keys(ir.panels).length}): ${Object.keys(ir.panels).join(', ')}`);
      const mats = Object.entries(ir.materials).map(
        ([k, m]) => `${k} (${linearRgbToHex(m.appearance.baseColorFactor)}, ${m.appearance.surface?.label ?? 'scalar'})`,
      );
      lines.push(`Materials: ${mats.join('; ')}`);
    }
    if (editableParams.length > 0) {
      lines.push(
        `Editable Parameters: ${editableParams
          .slice(0, 12)
          .map((p) => `${p.name}=${p.rawExpr}`)
          .join(', ')}`,
      );
    }
    if (fitAudit && fitAudit.measurements.length > 0) {
      lines.push(
        `Fit Ease: ${fitAudit.measurements
          .map((m) => `${m.zone} ${m.easeMm >= 0 ? '+' : ''}${m.easeMm.toFixed(0)}mm (${m.status})`)
          .join(', ')}`,
      );
    }
    if (strainAudit) {
      lines.push(
        `Strain: max ${strainAudit.globalMaxStretch.toFixed(2)}x, mean ${strainAudit.globalMeanStretch.toFixed(2)}x`,
      );
    }
    if (closuresTotalCount > 0) {
      lines.push(`Closures: ${closuresEngagedCount}/${closuresTotalCount} engaged`);
    }
    return lines.join('\n');
  }, [
    projectLabel,
    exampleId,
    mannequin,
    ir,
    editableParams,
    fitAudit,
    strainAudit,
    closuresTotalCount,
    closuresEngagedCount,
  ]);

  const runRemoteLlm = async (
    history: ChatMessage[],
    userText: string,
    attachments: ChatAttachment[],
  ): Promise<ChatMessage> => {
    const systemPrompt = [
      'You are LunarStitch Co-Designer, a calm, thoughtful atelier pattern & craft assistant speaking to a fashion or leather designer (non-technical audience).',
      'Respond concisely in the user’s language (English, Chinese, Korean, or Malay). Avoid code jargon unless asked.',
      'Current live Studio state:',
      buildStudioContextSummary(),
      '',
      'If the designer clearly asks to modify a parameter, change a fabric/leather color, check fit, or toggle buttons/clasps, you may append ONE fenced JSON action block:',
      '```lunarstitch-action',
      '{"type":"propose_param","paramName":"chest_ease","value":"96mm","summary":"Add +12mm chest ease"}',
      '```',
      'Allowed action types: "propose_param" (paramName, value, summary), "patch_material" (materialName, prop, value), "diagnose_fit", "auto_optimize", "toggle_closures".',
    ].join('\n');

    let rawReply = 'No response received.';

    if (settings.provider === 'anthropic') {
      const endpoint = resolveAnthropicMessagesEndpoint(settings.baseUrl);
      type AnthropicBlock =
        | { type: 'text'; text: string }
        | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } };
      const parseImageDataUrl = (dataUrl: string): AnthropicBlock | null => {
        const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(dataUrl);
        if (!m) return null;
        return {
          type: 'image',
          source: { type: 'base64', media_type: m[1], data: m[2] },
        };
      };

      const anthropicMessages: Array<{ role: 'user' | 'assistant'; content: string | AnthropicBlock[] }> = [];
      for (const msg of history.slice(-8)) {
        if (msg.role === 'assistant') {
          anthropicMessages.push({ role: 'assistant', content: msg.text });
        } else {
          const blocks: AnthropicBlock[] = [];
          const fileNotes = (msg.attachments ?? [])
            .filter((a) => a.kind !== 'image')
            .map((a) => `[Attached ${a.name} (${formatBytes(a.sizeBytes)})${a.textPreview ? `:\n${a.textPreview.slice(0, 1200)}` : ''}]`)
            .join('\n');
          const combinedText = [msg.text, fileNotes].filter(Boolean).join('\n\n');
          if (combinedText) blocks.push({ type: 'text', text: combinedText });
          for (const att of msg.attachments ?? []) {
            const vUrl = att.visionDataUrl ?? (att.kind === 'image' ? att.dataUrl : undefined);
            if ((att.kind === 'image' || att.kind === 'svg') && vUrl) {
              const imgBlock = parseImageDataUrl(vUrl);
              if (imgBlock) blocks.push(imgBlock);
            }
          }
          if (blocks.length > 0) {
            anthropicMessages.push({
              role: 'user',
              content: blocks.length === 1 && blocks[0].type === 'text' ? blocks[0].text : blocks,
            });
          }
        }
      }

      const currentBlocks: AnthropicBlock[] = [];
      const currentFileNotes = attachments
        .filter((a) => a.kind !== 'image')
        .map((a) => `[Attached ${a.name} (${formatBytes(a.sizeBytes)})${a.textPreview ? `:\n${a.textPreview.slice(0, 1800)}` : ''}]`)
        .join('\n');
      const currentCombined = [userText, currentFileNotes].filter(Boolean).join('\n\n');
      if (currentCombined) currentBlocks.push({ type: 'text', text: currentCombined });
      for (const att of attachments) {
        const vUrl = att.visionDataUrl ?? (att.kind === 'image' ? att.dataUrl : undefined);
        if ((att.kind === 'image' || att.kind === 'svg') && vUrl) {
          const imgBlock = parseImageDataUrl(vUrl);
          if (imgBlock) currentBlocks.push(imgBlock);
        }
      }
      anthropicMessages.push({
        role: 'user',
        content:
          currentBlocks.length === 1 && currentBlocks[0].type === 'text'
            ? currentBlocks[0].text
            : currentBlocks,
      });

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      };
      if (settings.apiKey.trim()) {
        headers['x-api-key'] = settings.apiKey.trim();
      }

      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: settings.model,
          max_tokens: 2048,
          temperature: 0.45,
          system: systemPrompt,
          messages: anthropicMessages,
        }),
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        throw new Error(`HTTP ${response.status}: ${errBody.slice(0, 160) || response.statusText}`);
      }

      const data = (await response.json()) as {
        content?: Array<{ type?: string; text?: string }>;
      };
      rawReply =
        (data.content ?? [])
          .filter((c) => c.type === 'text' && typeof c.text === 'string')
          .map((c) => c.text)
          .join('\n')
          .trim() || 'No response received.';
    } else {
      const endpoint = resolveOpenAiChatEndpoint(settings.baseUrl);
      const apiMessages: Array<{
        role: 'system' | 'user' | 'assistant';
        content:
          | string
          | Array<
              | { type: 'text'; text: string }
              | { type: 'image_url'; image_url: { url: string } }
            >;
      }> = [{ role: 'system', content: systemPrompt }];

      for (const msg of history.slice(-8)) {
        if (msg.role === 'assistant') {
          apiMessages.push({ role: 'assistant', content: msg.text });
        } else {
          const parts: Array<
            | { type: 'text'; text: string }
            | { type: 'image_url'; image_url: { url: string } }
          > = [];
          const fileNotes = (msg.attachments ?? [])
            .filter((a) => a.kind !== 'image')
            .map((a) => `[Attached ${a.name} (${formatBytes(a.sizeBytes)})${a.textPreview ? `:\n${a.textPreview.slice(0, 1200)}` : ''}]`)
            .join('\n');
          const combinedText = [msg.text, fileNotes].filter(Boolean).join('\n\n');
          if (combinedText) parts.push({ type: 'text', text: combinedText });
          for (const att of msg.attachments ?? []) {
            const vUrl = att.visionDataUrl ?? (att.kind === 'image' ? att.dataUrl : undefined);
            if ((att.kind === 'image' || att.kind === 'svg') && vUrl) {
              parts.push({ type: 'image_url', image_url: { url: vUrl } });
            }
          }
          apiMessages.push({
            role: 'user',
            content: parts.length === 1 && parts[0].type === 'text' ? parts[0].text : parts,
          });
        }
      }

      const currentParts: Array<
        | { type: 'text'; text: string }
        | { type: 'image_url'; image_url: { url: string } }
      > = [];
      const currentFileNotes = attachments
        .filter((a) => a.kind !== 'image')
        .map((a) => `[Attached ${a.name} (${formatBytes(a.sizeBytes)})${a.textPreview ? `:\n${a.textPreview.slice(0, 1800)}` : ''}]`)
        .join('\n');
      const currentCombined = [userText, currentFileNotes].filter(Boolean).join('\n\n');
      if (currentCombined) currentParts.push({ type: 'text', text: currentCombined });
      for (const att of attachments) {
        const vUrl = att.visionDataUrl ?? (att.kind === 'image' ? att.dataUrl : undefined);
        if ((att.kind === 'image' || att.kind === 'svg') && vUrl) {
          currentParts.push({ type: 'image_url', image_url: { url: vUrl } });
        }
      }
      apiMessages.push({
        role: 'user',
        content:
          currentParts.length === 1 && currentParts[0].type === 'text'
            ? currentParts[0].text
            : currentParts,
      });

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (settings.apiKey.trim()) {
        headers.Authorization = `Bearer ${settings.apiKey.trim()}`;
      }

      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: settings.model,
          messages: apiMessages,
          temperature: 0.45,
        }),
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        throw new Error(`HTTP ${response.status}: ${errBody.slice(0, 160) || response.statusText}`);
      }

      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      rawReply = data.choices?.[0]?.message?.content?.trim() || 'No response received.';
    }
    const { cleanText, actions } = extractActionBlocks(rawReply);

    let proposalId: string | undefined;
    let actionNote: string | undefined;

    for (const act of actions.slice(0, 2)) {
      if (act.type === 'propose_param' && act.paramName && act.value) {
        const prop = await onProposeParamPatch(
          act.paramName,
          act.value,
          act.summary || `Update ${friendlyName(act.paramName)} → ${act.value}`,
          true,
        );
        if (prop) proposalId = prop.id;
      } else if (act.type === 'auto_optimize') {
        const prop = await onAutoOptimize();
        if (prop) proposalId = prop.id;
      } else if (act.type === 'diagnose_fit') {
        const diag = await onDiagnoseFit();
        if (diag) actionNote = `Fit score ${diag.fitScore}/100 · ${diag.verdict}`;
      } else if (act.type === 'toggle_closures') {
        onToggleClosures();
        actionNote = 'Updated closure state in 3D view';
      } else if (act.type === 'patch_material' && act.prop && act.value) {
        const targetMat = act.materialName || primaryMaterialName;
        if (targetMat) {
          await onPatchMaterial(targetMat, act.prop, act.value);
          actionNote = `Updated ${targetMat} ${act.prop}`;
        }
      }
    }

    return {
      id: uid('msg'),
      role: 'assistant',
      text: cleanText || 'Done — I staged the requested adjustment below.',
      timestamp: Date.now(),
      proposalId,
      actionNote,
      providerLabel: `${PROVIDER_DEFAULTS[settings.provider].label} · ${settings.model}`,
    };
  };

  const runBuiltInAssistant = async (
    userText: string,
    attachments: ChatAttachment[],
  ): Promise<ChatMessage> => {
    const q = userText.trim();
    const lower = q.toLowerCase();
    const isZh = /[\u4e00-\u9fff]/.test(q);

    // 1. Handle DXF / STL attachment direct import intent
    const dxfAtt = attachments.find((a) => a.kind === 'dxf' && a.file);
    const stlAtt = attachments.find((a) => a.kind === 'stl' && a.file);
    if (dxfAtt?.file && /(import|load|open|导入|加载|打开)/i.test(q)) {
      await onImportDxfFile(dxfAtt.file);
      return {
        id: uid('msg'),
        role: 'assistant',
        text: isZh
          ? `已将 **${dxfAtt.name}** 导入当前版型工作区并刷新 2D/3D 视图。`
          : `Imported **${dxfAtt.name}** directly into the active pattern and refreshed 2D/3D views.`,
        timestamp: Date.now(),
        providerLabel: 'Studio Co-Designer',
      };
    }
    if (stlAtt?.file && /(import|load|open|导入|加载|打开|内撑)/i.test(q)) {
      onLoadStlFile(stlAtt.file);
      return {
        id: uid('msg'),
        role: 'assistant',
        text: isZh
          ? `已将 **${stlAtt.name}** 加载为 3D 支撑模具（Support Form）。`
          : `Loaded **${stlAtt.name}** as a 3D support form in the viewport.`,
        timestamp: Date.now(),
        providerLabel: 'Studio Co-Designer',
      };
    }

    // 2. Closure / Button / Snap toggle intent
    if (
      closuresTotalCount > 0 &&
      /(button|unbutton|fasten|clasp|snap|latch|扣|解开|扣上|磁吸|搭扣)/i.test(q)
    ) {
      onToggleClosures();
      const willOpen = closuresEngagedCount > 0;
      return {
        id: uid('msg'),
        role: 'assistant',
        text: isZh
          ? willOpen
            ? '已为你解开前门襟/包扣，并在 3D 实时物理中自然垂落。你可以随时点「扣上」或在 3D 里拖动试穿。'
            : '已为你扣合所有门襟扣/包扣，实时物理正在收拢门襟。'
          : willOpen
            ? 'Opened the closures and started live drape so the placket/flap relaxes naturally. Ask anytime to fasten them again.'
            : 'Fastened the closures — live physics is drawing the overlap closed.',
        timestamp: Date.now(),
        actionNote: willOpen ? 'Closures opened in 3D' : 'Closures fastened in 3D',
        providerLabel: 'Studio Co-Designer',
      };
    }

    // 3. Mannequin species / gender / size switching intent
    if (mannequin && /(male|female|男|女|dog|shiba|小狗|柴犬|size|码|人偶|人台)/i.test(q)) {
      if (mannequin.species === 'canine' && !/(male|female|男|女)/i.test(q)) {
        const sizeMatch = lower.match(/\b(s|m|l)\b/) ?? q.match(/([SML])(?:码|\b)/i);
        const curSize = mannequin.preset.replace(/^dog-/, '');
        const nextSize = (sizeMatch?.[1] ?? curSize).toLowerCase();
        const targetPreset = `dog-${nextSize}`;
        if (targetPreset !== mannequin.preset) {
          onChangeMannequinPreset(targetPreset);
          return {
            id: uid('msg'),
            role: 'assistant',
            text: isZh
              ? `已切换柴犬模型至 **${nextSize.toUpperCase()} 码**。需要我顺便跑一次合体度检查吗？`
              : `Switched Shiba Inu studio form to **Size ${nextSize.toUpperCase()}**. Want me to check fit on this form?`,
            timestamp: Date.now(),
            actionNote: `Form → ${targetPreset}`,
            providerLabel: 'Studio Co-Designer',
          };
        }
      } else {
        const wantMale = /(male|男)/i.test(q) && !/(female|女)/i.test(q);
        const wantFemale = /(female|女)/i.test(q);
        const curGender = mannequin.preset.startsWith('male-') ? 'male' : 'female';
        const nextGender = wantMale ? 'male' : wantFemale ? 'female' : curGender;
        const sizeMatch = lower.match(/\b(xs|s|m|l|xl)\b/) ?? q.match(/([SML]|XL|XS)(?:码|\b)/i);
        const curSize = mannequin.preset.replace(/^(female|male|dog)-/, '');
        const nextSize = (sizeMatch?.[1] ?? curSize).toLowerCase();
        const targetPreset = `${nextGender}-${nextSize}`;
        if (targetPreset !== mannequin.preset) {
          onChangeMannequinPreset(targetPreset);
          return {
            id: uid('msg'),
            role: 'assistant',
            text: isZh
              ? `已切换人台至 **${nextGender === 'male' ? '男装' : '女装'} ${nextSize.toUpperCase()} 码**。需要我顺便跑一次合体度检查吗？`
              : `Switched dressform to **${nextGender === 'male' ? 'Male' : 'Female'} Size ${nextSize.toUpperCase()}**. Want me to check fit on this form?`,
            timestamp: Date.now(),
            actionNote: `Form → ${targetPreset}`,
            providerLabel: 'Studio Co-Designer',
          };
        }
      }
    }

    // 4. Material / Color change intent
    const hexMatch = q.match(/#[0-9a-fA-F]{6}\b/);
    const namedColor = COLOR_DICTIONARY.find((c) =>
      c.keywords.some((kw) => lower.includes(kw.toLowerCase())),
    );
    if (primaryMaterialName && (hexMatch || namedColor)) {
      const chosenHex = (hexMatch?.[0] ?? namedColor!.hex).toUpperCase();
      const colorName = namedColor ? namedColor.label : chosenHex;
      await onPatchMaterial(primaryMaterialName, 'base_color', `"${chosenHex}"`);
      return {
        id: uid('msg'),
        role: 'assistant',
        text: isZh
          ? `已将主面料 **${friendlyName(primaryMaterialName)}** 调色为 **${colorName} (${chosenHex})**，3D 视图已实时更新。`
          : `Updated **${friendlyName(primaryMaterialName)}** to **${colorName} (${chosenHex})** in the live 3D view.`,
        timestamp: Date.now(),
        actionNote: `Color → ${chosenHex}`,
        providerLabel: 'Studio Co-Designer',
      };
    }

    // 5. Auto-refine / optimize fit intent
    if (/(auto[- ]?refine|optimi[sz]e|自动修版|自动优化|修一下版)/i.test(q)) {
      const prop = await onAutoOptimize();
      if (prop) {
        return {
          id: uid('msg'),
          role: 'assistant',
          text: isZh
            ? '我在隔离沙盒里做了一轮试穿与版型微调，并生成了前后对比卡片。你可以直接预览差异，确认满意后再点「Apply」应用到正式纸样。'
            : 'I ran an isolated drape refinement in the sandbox and staged a Before/After proposal below. Nothing touches your active pattern until you click Apply.',
          timestamp: Date.now(),
          proposalId: prop.id,
          providerLabel: 'Studio Co-Designer',
        };
      }
    }

    // 6. Specific parameter adjustment (e.g. "chest +12mm", "胸围加15mm", "衣长短20mm", "loosen waist")
    const numDeltaMatch = q.match(/([+-]?\s*\d+(?:\.\d+)?)\s*(mm|cm)?/i);
    const wantsIncrease = /(more|add|loosen|wider|longer|relax|plus|\+|加|放|松|宽|长|大)/i.test(q);
    const wantsDecrease = /(less|tight|narrow|shorter|slim|trim|minus|-|减|收|紧|窄|短|小)/i.test(q);
    if (editableParams.length > 0 && (wantsIncrease || wantsDecrease || numDeltaMatch)) {
      const scoreParam = (name: string): number => {
        const n = name.toLowerCase();
        let s = 0;
        if (/(chest|bust|胸)/i.test(q) && /(chest|bust)/.test(n)) s += 10;
        if (/(waist|腰)/i.test(q) && /waist/.test(n)) s += 10;
        if (/(hip|臀)/i.test(q) && /hip/.test(n)) s += 10;
        if (/(sleeve|袖)/i.test(q) && /sleeve/.test(n)) s += 10;
        if (/(length|drop|长|衣长|裙长)/i.test(q) && /(length|drop|height)/.test(n)) s += 8;
        if (/(hem|flare|下摆|摆)/i.test(q) && /(hem|flare|sweep)/.test(n)) s += 8;
        if (/(width|宽)/i.test(q) && /width/.test(n)) s += 7;
        if (/(depth|gusset|厚|侧围)/i.test(q) && /(depth|gusset)/.test(n)) s += 7;
        if (/(ease|松量)/i.test(q) && /ease/.test(n)) s += 6;
        if (lower.includes(n)) s += 15;
        return s;
      };
      const ranked = [...editableParams].sort((a, b) => scoreParam(b.name) - scoreParam(a.name));
      const best = scoreParam(ranked[0].name) > 0 ? ranked[0] : null;
      if (best && best.valueMmOrScalar !== null) {
        const rawMag = numDeltaMatch ? Math.abs(Number(numDeltaMatch[1].replace(/\s+/g, ''))) : 12;
        const unitRaw = (numDeltaMatch?.[2] ?? best.unit ?? 'mm').toLowerCase();
        const deltaMm = unitRaw === 'cm' ? rawMag * 10 : rawMag;
        const sign = wantsDecrease && !wantsIncrease ? -1 : 1;
        const nextNumeric = Math.max(2, Math.round(best.valueMmOrScalar + sign * deltaMm));
        const unit = best.unit ?? 'mm';
        const nextValueStr = `${nextNumeric}${unit}`;
        const label = friendlyName(best.name);
        const prop = await onProposeParamPatch(
          best.name,
          nextValueStr,
          `${label}: ${best.rawExpr} → ${nextValueStr}`,
          true,
        );
        if (prop) {
          return {
            id: uid('msg'),
            role: 'assistant',
            text: isZh
              ? `我为你试算了 **${label}** 从 \`${best.rawExpr}\` 调整到 \`${nextValueStr}\` 的物理垂坠效果。你可以在下方卡片查看前后对比并决定是否应用：`
              : `I staged **${label}** from \`${best.rawExpr}\` to \`${nextValueStr}\` in the sandbox with a quick drape check. Review the comparison below before applying:`,
            timestamp: Date.now(),
            proposalId: prop.id,
            providerLabel: 'Studio Co-Designer',
          };
        }
      }
    }

    // 7. Fit diagnosis intent
    if (/(fit|tight|strain|diagnos|check|drape|合身|合体|松量|拉扯|紧|诊断|检查|试穿)/i.test(q)) {
      const diag = await onDiagnoseFit();
      if (diag) {
        const hotspotsText =
          diag.hotspots.length > 0
            ? diag.hotspots
                .slice(0, 3)
                .map((h) => `• ${h.summary}`)
                .join('\n')
            : isZh
              ? '• 未发现明显局部拉扯或穿模热点。'
              : '• No critical tension or collision hotspots detected.';
        return {
          id: uid('msg'),
          role: 'assistant',
          text: isZh
            ? `**试穿合体评估：${diag.fitScore}/100**（${diag.verdict}）\n${diag.summary}\n\n${hotspotsText}\n\n如果你想让我自动微调松量并生成对比，可以直接说「帮我自动修版」或指定「胸围加 12mm」。`
            : `**Fit Check: ${diag.fitScore}/100** (${diag.verdict})\n${diag.summary}\n\n${hotspotsText}\n\nSay **"auto-refine fit"** or name a measurement (e.g. **"add +12mm chest ease"**) to test an adjustment safely.`,
          timestamp: Date.now(),
          actionNote: `Fit ${diag.fitScore}/100`,
          providerLabel: 'Studio Co-Designer',
        };
      }
    }

    // 8. Multimodal attachment summary (images / SVGs / reference files)
    if (attachments.length > 0) {
      const imgCount = attachments.filter((a) => a.kind === 'image').length;
      const svgAtts = attachments.filter((a) => a.kind === 'svg');
      const otherNames = attachments
        .filter((a) => a.kind !== 'image' && a.kind !== 'svg')
        .map((a) => a.name);
      const parts: string[] = [];
      if (svgAtts.length > 0) {
        const svgSummaries = svgAtts.map((s) => {
          const pathCount = (
            s.textPreview?.match(/<(?:path|polygon|polyline|rect|circle|ellipse)\b/gi) ?? []
          ).length;
          const vb = s.textPreview?.match(/viewBox=["']([^"']+)["']/i)?.[1];
          return `**${s.name}** (${pathCount} vector shapes${vb ? `, viewBox ${vb}` : ''})`;
        });
        parts.push(
          isZh
            ? `已读取 SVG 矢量设计：${svgSummaries.join('、')}。连接 LLM Agent Harness 或视觉模型后即可直接按其中的矢量轮廓协同改版。`
            : `Read SVG vector attachment${svgAtts.length > 1 ? 's' : ''}: ${svgSummaries.join(', ')}. Connect an LLM Agent Harness or vision model in **⚙** to iterate directly from these vector contours.`,
        );
      }
      if (imgCount > 0) {
        parts.push(
          isZh
            ? `已收到 **${imgCount} 张参考图/手稿**。当前内置本地模式支持版型参数微调、配色切换与合体度试算；点右上角 **⚙** 连接多模态模型即可直接看图分析手稿与廓形。`
            : `Received **${imgCount} image/sketch attachment${imgCount > 1 ? 's' : ''}**. Connect a vision-capable model in **⚙** to inspect sketches and adjust the pattern from visual references.`,
        );
      }
      if (otherNames.length > 0) {
        parts.push(
          isZh
            ? `已附加文件：${otherNames.join('、')}。如果是 \`.dxf\` 纸样或 \`.stl\` 挂件/模具，可直接点击附件上的 **Load / Pin / Form** 载入工作区。`
            : `Attached files: ${otherNames.join(', ')}. For \`.dxf\` patterns or \`.stl\` meshes, click **Load / Pin / Form** right on the file pill.`,
        );
      }
      return {
        id: uid('msg'),
        role: 'assistant',
        text: parts.join('\n\n'),
        timestamp: Date.now(),
        providerLabel: 'Studio Co-Designer',
      };
    }

    // 9. Helpful calm studio overview response
    const sampleParam = editableParams[0];
    return {
      id: uid('msg'),
      role: 'assistant',
      text: isZh
        ? `当前正在设计 **${projectLabel}**。你可以直接对我说：\n• 「检查一下合体度和松量」\n• ${sampleParam ? `「把 ${friendlyName(sampleParam.name)} 加 12mm」` : '「帮我自动修版」'}\n• 「主面料换成鼠尾草绿 / 藏青 / 焦糖棕」\n• ${closuresTotalCount > 0 ? '「把门襟扣子解开」' : '「附上一张参考图或 3D 截图一起讨论」'}\n\n如需接入大模型（DeepSeek / OpenAI / Ollama）进行自由多模态对话，点击上方 **⚙** 即可配置。`
        : `Working on **${projectLabel}**. Try asking me:\n• "Check fit & ease"\n• ${sampleParam ? `"Adjust ${friendlyName(sampleParam.name)} +12mm"` : '"Auto-refine fit"'}\n• "Change fabric color to sage olive / navy / cognac"\n• ${closuresTotalCount > 0 ? '"Unbutton the closures"' : '"Attach a reference sketch or 📷 3D snap"'}\n\nClick **⚙** above anytime to connect DeepSeek, OpenAI, or local Ollama for full multimodal LLM chat.`,
      timestamp: Date.now(),
      providerLabel: 'Studio Co-Designer',
    };
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? draftText).trim();
    const atts = overrideText ? [] : pendingAttachments;
    if ((!text && atts.length === 0) || sending) return;

    const userMsg: ChatMessage = {
      id: uid('msg'),
      role: 'user',
      text,
      timestamp: Date.now(),
      attachments: atts.length > 0 ? atts : undefined,
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    if (!overrideText) {
      setDraftText('');
      setPendingAttachments([]);
    }
    setSending(true);
    setLiveStatusText(null);
    setLiveTools([]);

    try {
      const useDshHarness =
        settings.provider === 'dsh' &&
        Boolean(dshStatus?.ok && dshStatus.configured && onExecuteDshTool);

      const useRemote =
        !useDshHarness &&
        settings.provider !== 'builtin' &&
        settings.provider !== 'dsh' &&
        Boolean(settings.baseUrl.trim()) &&
        (!PROVIDER_DEFAULTS[settings.provider].requiresKey || Boolean(settings.apiKey.trim()));

      let reply: ChatMessage;
      if (useDshHarness && dshStatus && onExecuteDshTool) {
        let lastProposalId: string | undefined;
        try {
          const dshRes = await runDshTurn({
            token: dshStatus.token,
            sessionId: dshSessionId,
            text,
            locale: /[\u4e00-\u9fff]/.test(text) ? 'zh-CN' : 'en-US',
            context: {
              projectId: exampleId,
              projectLabel,
              activeView,
              selectedPanel,
              panelNames: ir ? Object.keys(ir.panels) : [],
              materialNames: ir ? Object.keys(ir.materials) : [],
              mannequinPreset: mannequin?.preset ?? null,
              fitMeasurements: fitAudit?.measurements ?? null,
              peakStretchRatio: strainAudit?.globalMaxStretch ?? null,
              closuresTotalCount,
              closuresEngagedCount,
              editableParams: editableParams.map((p) => ({
                name: p.name,
                value: p.rawExpr,
              })),
            },
            attachments: atts.map((a) => ({
              name: a.name,
              kind: a.kind,
              mimeType: a.mimeType,
              textPreview: a.textPreview,
              visionDataUrl: a.visionDataUrl ?? (a.kind === 'image' ? a.dataUrl : undefined),
            })),
            onStatus: (statusTxt) => setLiveStatusText(statusTxt),
            onToolStart: (cmd) => {
              setLiveStatusText(`Running ${cmd.action}…`);
              setLiveTools((prev) => [...prev, { action: cmd.action, status: 'running' }]);
            },
            onToolFinish: (cmd, ok) => {
              setLiveTools((prev) => {
                const copy = [...prev];
                for (let i = copy.length - 1; i >= 0; i -= 1) {
                  if (copy[i].action === cmd.action && copy[i].status === 'running') {
                    copy[i] = { action: cmd.action, status: ok ? 'ok' : 'error' };
                    break;
                  }
                }
                return copy;
              });
            },
            executeTool: async (cmd) => {
              const res = await onExecuteDshTool(cmd);
              if (res && typeof res === 'object' && 'proposalId' in (res as Record<string, unknown>)) {
                const pid = (res as Record<string, unknown>).proposalId;
                if (typeof pid === 'string') lastProposalId = pid;
              }
              return res;
            },
          });

          reply = {
            id: uid('msg'),
            role: 'assistant',
            text: dshRes.text,
            timestamp: Date.now(),
            proposalId: lastProposalId,
            toolsUsed: dshRes.tools,
            providerLabel: `DeepSeek Harness · ${dshStatus.model}`,
          };
          void refreshDshConversations();
          void fetchDshServerStatus().then((st) => {
            if (st) setDshStatus(st);
          });
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          const fallback = await runBuiltInAssistant(text, atts);
          reply = {
            ...fallback,
            text: `${fallback.text}\n\n*(DSH note: ${errMsg})*`,
            providerLabel: 'DSH Fallback · Built-In',
          };
        }
      } else if (useRemote) {
        try {
          reply = await runRemoteLlm(messages, text, atts);
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          const fallback = await runBuiltInAssistant(text, atts);
          reply = {
            ...fallback,
            text: `${fallback.text}\n\n*(Remote API note: ${errMsg})*`,
            providerLabel: 'Built-In Fallback',
          };
        }
      } else {
        const fallback = await runBuiltInAssistant(text, atts);
        if (settings.provider === 'dsh' && dshStatus && dshStatus.accessRequired && !dshStatus.authorized) {
          const isZh = /[\u4e00-\u9fff]/.test(text);
          reply = {
            ...fallback,
            text: `${fallback.text}\n\n${
              isZh
                ? '*(提示：当前服务器的 DeepSeek Harness 需要邀请码解锁。请在上方输入邀请码，或打开你的专属邀请链接 `/?invite=...`。)*'
                : '*(Note: This server-hosted DeepSeek Harness requires an invite code. Enter your code above or open your invite link to unlock all 31 tools.)*'
            }`,
            providerLabel: 'DSH Locked · Built-In',
          };
        } else if (settings.provider === 'dsh' && dshStatus && !dshStatus.configured) {
          const isZh = /[\u4e00-\u9fff]/.test(text);
          reply = {
            ...fallback,
            text: `${fallback.text}\n\n${
              isZh
                ? '*(提示：DeepSeek Harness 服务端已就绪，但尚未配置 `DEEPSEEK_API_KEY`。可在 `apps/studio/.env.local` 填入或点击上方 **⚙** 接入完整多步工具调用。)*'
                : '*(Note: DeepSeek Harness server is ready — add `DEEPSEEK_API_KEY` in `apps/studio/.env.local` or click **⚙** above to enable full multi-step DSH tool calling.)*'
            }`,
            providerLabel: 'DSH Standby · Built-In',
          };
        } else {
          reply = fallback;
        }
      }

      setMessages((prev) => [...prev, reply]);
    } finally {
      setSending(false);
      setLiveStatusText(null);
      setLiveTools([]);
    }
  };

  const starterChips = useMemo(() => {
    const hasButtonClosures = Object.values(ir?.closures ?? {}).some(
      (c) => c.kind === 'button' || c.kind === 'tack_button',
    );
    if (mannequin) {
      const chips = [
        { label: 'Check fit & ease', prompt: 'Check fit & ease on this garment' },
        { label: 'Auto-refine fit', prompt: 'Auto-refine fit in sandbox' },
        { label: 'Warm sage color', prompt: 'Change main fabric to sage olive' },
      ];
      if (closuresTotalCount > 0) {
        chips.push(
          hasButtonClosures
            ? {
                label: closuresEngagedCount > 0 ? 'Unbutton placket' : 'Button placket',
                prompt: closuresEngagedCount > 0 ? 'Unbutton the closures' : 'Button up the closures',
              }
            : {
                label: closuresEngagedCount > 0 ? 'Open clasp' : 'Close clasp',
                prompt: closuresEngagedCount > 0 ? 'Open the clasps' : 'Close the clasps',
              },
        );
      }
      return chips;
    }
    return [
      { label: 'Check drape & fit', prompt: 'Check fit & drape on this bag' },
      { label: 'Espresso leather', prompt: 'Change main leather to dark espresso' },
      ...(closuresTotalCount > 0
        ? [
            {
              label: closuresEngagedCount > 0 ? 'Open clasp' : 'Close clasp',
              prompt: closuresEngagedCount > 0 ? 'Open the bag clasp' : 'Close the bag clasp',
            },
          ]
        : []),
    ];
  }, [ir, mannequin, closuresTotalCount, closuresEngagedCount]);

  const isDshLocked =
    settings.provider === 'dsh' && Boolean(dshStatus?.accessRequired && !dshStatus.authorized);

  const providerBadge =
    settings.provider === 'dsh'
      ? isDshLocked
        ? 'DSH · Invite'
        : dshStatus?.configured
          ? 'DSH · Ready'
          : dshStatus
            ? 'DSH · Set Key'
            : 'DSH · Offline'
      : settings.provider === 'builtin'
        ? 'Local'
        : PROVIDER_DEFAULTS[settings.provider].requiresKey && !settings.apiKey.trim()
          ? `${PROVIDER_DEFAULTS[settings.provider].label} (No key)`
          : PROVIDER_DEFAULTS[settings.provider].label;

  const isDshReady =
    settings.provider === 'dsh' && Boolean(dshStatus?.configured && !isDshLocked);

  return (
    <aside
      className={`chat-pane ${dragOver ? 'drag-over' : ''}`}
      aria-label="Co-Designer AI Chat"
      onDragEnter={(e) => {
        e.preventDefault();
        dragDepthRef.current += 1;
        setDragOver(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        dragDepthRef.current = 0;
        setDragOver(false);
        if (e.dataTransfer?.files?.length) {
          void addFiles(e.dataTransfer.files);
        }
      }}
    >
      <div className="pane-header">
        <div className="pane-header-title">
          <span
            className={`chat-status-dot ${isDshReady ? 'dsh-ready' : ''}`}
            aria-hidden="true"
          />
          <strong>Co-Designer</strong>
          <span
            className={`chat-provider-pill ${isDshReady ? 'dsh-ready' : ''}`}
            title={
              dshStatus
                ? `DeepSeek Harness server active (${dshStatus.toolCount} native Studio tools, key: ${dshStatus.keySource})`
                : 'Active assistant backend'
            }
          >
            {providerBadge}
          </span>
        </div>
        <div className="pane-header-actions">
          {dshRecentChats.length > 0 && (
            <div className="popover-anchor">
              <button
                type="button"
                className={`icon-btn ${dshChatsOpen ? 'active' : ''}`}
                onClick={() => setDshChatsOpen((v) => !v)}
                title="Recent DSH conversations for this project"
                aria-label="Recent conversations"
              >
                ◷
              </button>
              {dshChatsOpen && (
                <div className="dropdown-menu align-right" style={{ width: 240 }}>
                  <button
                    type="button"
                    className="dropdown-item"
                    onClick={startNewDshChat}
                  >
                    <strong>+ New Conversation</strong>
                  </button>
                  <div className="dropdown-divider" />
                  {dshRecentChats.slice(0, 8).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className="dropdown-item"
                      onClick={() => void handleLoadDshConversation(c.id)}
                    >
                      <span
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {c.title}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <button
            type="button"
            className={`icon-btn ${settingsOpen ? 'active' : ''}`}
            onClick={() => setSettingsOpen((v) => !v)}
            title="Configure DeepSeek Harness (DSH) or LLM API"
            aria-label="LLM settings"
          >
            ⚙
          </button>
          {messages.length > 0 && (
            <button
              type="button"
              className="icon-btn"
              onClick={startNewDshChat}
              title="New conversation"
              aria-label="New conversation"
            >
              ↺
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            onClick={onCollapse}
            title="Collapse Co-Designer panel"
            aria-label="Collapse Co-Designer panel"
          >
            ›
          </button>
        </div>
      </div>

      {settingsOpen && (
        <div className="chat-settings-drawer">
          <div className="control-row">
            <label htmlFor="llm-provider">Agent Runtime</label>
            <select
              id="llm-provider"
              value={settings.provider}
              onChange={(e) => handleSelectProvider(e.target.value as LlmProviderPreset)}
            >
              <option value="dsh">DeepSeek Harness (DSH · Full 31 Tools)</option>
              <option value="builtin">Built-In Studio (Zero Key)</option>
              <option value="deepseek">Direct DeepSeek API (OpenAI-Compatible)</option>
              <option value="openai">OpenAI (Vision · OpenAI-Compatible)</option>
              <option value="anthropic">Anthropic / Claude-Compatible (Messages API)</option>
              <option value="ollama">Local Ollama (Vision · OpenAI-Compatible)</option>
              <option value="custom">Custom OpenAI-Compatible</option>
            </select>
          </div>
          {settings.provider === 'dsh' && (
            <>
              <div className="dsh-status-card">
                <div className="control-row">
                  <span>DSH Bridge</span>
                  <span className={`status-pill ${dshStatus?.configured && !isDshLocked ? 'ok' : ''}`}>
                    {dshStatus
                      ? isDshLocked
                        ? 'Invite Required'
                        : dshStatus.configured
                          ? `Ready · ${dshStatus.toolCount} tools`
                          : `Connected · ${dshStatus.toolCount} tools (no key)`
                      : 'Server offline'}
                  </span>
                </div>
                {dshStatus && (
                  <p className="chat-settings-hint" style={{ marginTop: 4 }}>
                    {isDshLocked ? (
                      <>
                        Protected preview server — enter your invite code below to unlock server-hosted{' '}
                        <strong>DSH ({dshStatus.toolCount} tools)</strong>, or switch Agent Runtime to
                        use your own API key.
                      </>
                    ) : dshStatus.serverManagedKey ? (
                      <>
                        Server-managed DeepSeek Harness (<code>{dshStatus.model}</code>). API key stays
                        private on the server
                        {dshStatus.maxTurnsPerDay
                          ? ` · ${dshStatus.remainingTurnsToday ?? 0}/${dshStatus.maxTurnsPerDay} turns remaining today`
                          : ''}
                        .
                      </>
                    ) : (
                      <>
                        Key source: <code>{dshStatus.keySource}</code>. Accepts DeepSeek or any{' '}
                        <strong>Anthropic-compatible</strong> endpoint via server proxy (no CORS).
                      </>
                    )}
                  </p>
                )}
              </div>
              {dshStatus && !isDshLocked && !dshStatus.serverManagedKey && (
                <>
                  <div className="control-stack">
                    <label htmlFor="dsh-base-url">Base URL (Anthropic-Compatible)</label>
                    <input
                      id="dsh-base-url"
                      value={settings.baseUrl}
                      onChange={(e) => updateSettings({ baseUrl: e.target.value })}
                      placeholder="https://api.deepseek.com/anthropic"
                    />
                  </div>
                  <div className="control-stack">
                    <label htmlFor="dsh-model">DSH Model</label>
                    <input
                      id="dsh-model"
                      value={settings.model}
                      onChange={(e) => updateSettings({ model: e.target.value })}
                      placeholder="deepseek-flash"
                    />
                  </div>
                  <div className="control-stack">
                    <label htmlFor="dsh-server-key">
                      Session API Key (sent only to local Studio server)
                    </label>
                    <input
                      id="dsh-server-key"
                      type="password"
                      value={dshServerKeyDraft}
                      onChange={(e) => setDshServerKeyDraft(e.target.value)}
                      placeholder={
                        dshStatus.configured ? 'Configured on server (enter to replace)' : 'sk-...'
                      }
                    />
                  </div>
                  <button
                    type="button"
                    className="primary"
                    onClick={() => void handleSaveDshServerConfig()}
                  >
                    Save &amp; Connect DSH
                  </button>
                  {dshConfigNotice && <p className="chat-settings-hint">{dshConfigNotice}</p>}
                </>
              )}
            </>
          )}
          {settings.provider !== 'builtin' && settings.provider !== 'dsh' && (
            <>
              <div className="control-stack">
                <label htmlFor="llm-base-url">
                  {settings.provider === 'anthropic'
                    ? 'Base URL (Anthropic Messages API)'
                    : 'Base URL (OpenAI-Compatible)'}
                </label>
                <input
                  id="llm-base-url"
                  value={settings.baseUrl}
                  onChange={(e) => updateSettings({ baseUrl: e.target.value })}
                  placeholder={
                    settings.provider === 'anthropic'
                      ? 'https://api.anthropic.com'
                      : 'https://api.deepseek.com/v1'
                  }
                />
              </div>
              <div className="control-stack">
                <label htmlFor="llm-model">Model</label>
                <input
                  id="llm-model"
                  value={settings.model}
                  onChange={(e) => updateSettings({ model: e.target.value })}
                  placeholder={
                    settings.provider === 'anthropic'
                      ? 'claude-sonnet-4-20250514'
                      : 'deepseek-flash / gpt-4o-mini'
                  }
                />
              </div>
              <div className="control-stack">
                <label htmlFor="llm-api-key">API Key (stored locally in browser)</label>
                <input
                  id="llm-api-key"
                  type="password"
                  value={settings.apiKey}
                  onChange={(e) => updateSettings({ apiKey: e.target.value })}
                  placeholder={
                    PROVIDER_DEFAULTS[settings.provider].requiresKey
                      ? 'sk-...'
                      : 'Optional for local Ollama'
                  }
                />
              </div>
            </>
          )}
          <p className="chat-settings-hint">
            Embedded inside an external DeepSeek Harness host (<code>?host=dsh</code>)? This
            sidebar hides automatically so the host stays your single chat shell.
          </p>
        </div>
      )}

      {isDshLocked && (
        <div
          className="dsh-status-card"
          style={{ margin: '10px 12px 0', borderColor: 'rgba(216, 164, 99, 0.45)' }}
        >
          <div className="control-row" style={{ marginBottom: 6 }}>
            <strong>Private Co-Designer Access</strong>
            <span className="status-pill">Invite Code</span>
          </div>
          <p className="chat-settings-hint" style={{ marginBottom: 8 }}>
            Enter your invite code to unlock server-hosted DeepSeek Harness ({dshStatus?.toolCount ?? 31}{' '}
            tools), or switch to your own API key in <strong>⚙</strong>.
          </p>
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              type="password"
              value={inviteCodeDraft}
              onChange={(e) => setInviteCodeDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleUnlockInvite();
                }
              }}
              placeholder="Enter invite code…"
              style={{ flex: 1, minWidth: 0 }}
            />
            <button
              type="button"
              className="primary"
              disabled={inviteBusy || !inviteCodeDraft.trim()}
              onClick={() => void handleUnlockInvite()}
            >
              {inviteBusy ? '…' : 'Unlock'}
            </button>
          </div>
          {inviteError && (
            <p className="chat-settings-hint" style={{ color: '#fca5a5', marginTop: 6 }}>
              {inviteError}
            </p>
          )}
        </div>
      )}

      <div className="chat-messages">
        {messages.length === 0 ? (
          <div className="chat-empty">
            <div className="chat-empty-mark">✦</div>
            <p className="chat-empty-title">Atelier Co-Designer</p>
            <p className="chat-empty-sub">
              Discuss silhouette, fit, fabrics, or drop sketches, <code>.svg</code> /{' '}
              <code>.dxf</code> patterns, or <code>.stl</code> forms here.
            </p>
            <div className="chat-starter-grid">
              {starterChips.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  className="chat-starter-chip"
                  disabled={sending || Boolean(cyberBusy)}
                  onClick={() => void handleSend(chip.prompt)}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const linkedProposal = msg.proposalId ? proposalsById.get(msg.proposalId) : undefined;
            return (
              <div key={msg.id} className={`chat-bubble-row ${msg.role}`}>
                <div className={`chat-bubble ${msg.role}`}>
                  {msg.attachments && msg.attachments.length > 0 && (
                    <div className="chat-msg-attachments">
                      {msg.attachments.map((att) =>
                        (att.kind === 'image' || att.kind === 'svg') && att.dataUrl ? (
                          <button
                            key={att.id}
                            type="button"
                            className="chat-img-thumb"
                            onClick={() => setLightboxImage({ src: att.dataUrl!, name: att.name })}
                            title={`Inspect ${att.name}`}
                          >
                            <img src={att.dataUrl} alt={att.name} />
                            <span>{att.name}</span>
                          </button>
                        ) : (
                          <div key={att.id} className="chat-file-pill">
                            <span className="chat-file-ext">{att.kind.toUpperCase()}</span>
                            <span className="chat-file-name" title={att.name}>
                              {att.name}
                            </span>
                            <span className="chat-file-size">{formatBytes(att.sizeBytes)}</span>
                            {att.kind === 'dxf' && att.file && (
                              <button
                                type="button"
                                className="chat-inline-load"
                                onClick={() => void onImportDxfFile(att.file!)}
                              >
                                Load
                              </button>
                            )}
                            {att.kind === 'stl' && att.file && (
                              <>
                                {onUploadOrnamentStl && (
                                  <button
                                    type="button"
                                    className="chat-inline-load"
                                    title="Pin this .STL mesh onto the garment or bag as a 3D ornament"
                                    onClick={() => onUploadOrnamentStl(att.file!)}
                                  >
                                    Pin
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="chat-inline-load"
                                  title="Load this .STL mesh as a bag interior support form"
                                  onClick={() => onLoadStlFile(att.file!)}
                                >
                                  Form
                                </button>
                              </>
                            )}
                          </div>
                        ),
                      )}
                    </div>
                  )}

                  {msg.toolsUsed && msg.toolsUsed.length > 0 && (
                    <div className="chat-tool-chips">
                      {msg.toolsUsed.map((t, i) => (
                        <span
                          key={`${t.action}-${i}`}
                          className={`chat-tool-chip ${t.error ? 'err' : 'ok'}`}
                        >
                          {t.error ? '✕' : '✓'} {t.action}
                        </span>
                      ))}
                    </div>
                  )}

                  {msg.text && <div className="chat-msg-text">{renderFormattedText(msg.text)}</div>}

                  {msg.actionNote && <div className="chat-action-note">✓ {msg.actionNote}</div>}

                  {linkedProposal && (
                    <div className="chat-proposal-card">
                      <div className="chat-proposal-head">
                        <strong>{linkedProposal.summary}</strong>
                        <span
                          className={`status-pill ${
                            linkedProposal.status === 'applied' ||
                            linkedProposal.physicsEvaluation?.deltaFromBaseline?.verdict ===
                              'improved'
                              ? 'ok'
                              : linkedProposal.physicsEvaluation?.deltaFromBaseline?.verdict ===
                                  'regressed'
                                ? 'err'
                                : ''
                          }`}
                        >
                          {linkedProposal.status === 'applied'
                            ? 'Applied ✓'
                            : linkedProposal.status === 'discarded'
                              ? 'Discarded'
                              : linkedProposal.physicsEvaluation?.deltaFromBaseline?.verdict ===
                                  'improved'
                                ? 'Improved ✓'
                                : linkedProposal.physicsEvaluation?.deltaFromBaseline?.verdict ===
                                    'regressed'
                                  ? 'Tighter'
                                  : 'Ready'}
                        </span>
                      </div>

                      {linkedProposal.physicsEvaluation?.deltaFromBaseline?.summary && (
                        <div className="chat-proposal-summary">
                          {linkedProposal.physicsEvaluation.deltaFromBaseline.summary}
                        </div>
                      )}

                      {linkedProposal.manifestDiff && (
                        <ManifestDiffBlock
                          diff={linkedProposal.manifestDiff}
                          candidateManifest={linkedProposal.candidateManifest}
                        />
                      )}

                      {linkedProposal.physicsEvaluation?.visualDiff && (
                        <div className="chat-proposal-diff-imgs">
                          <figure>
                            <img
                              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(
                                linkedProposal.physicsEvaluation.visualDiff.beforeSvg,
                              )}`}
                              alt="Before change"
                            />
                            <figcaption>Before</figcaption>
                          </figure>
                          <figure>
                            <img
                              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(
                                linkedProposal.physicsEvaluation.visualDiff.afterSvg,
                              )}`}
                              alt="After change"
                            />
                            <figcaption>After</figcaption>
                          </figure>
                        </div>
                      )}

                      {linkedProposal.status === 'pending' && (
                        <div className="chat-proposal-actions">
                          <button
                            type="button"
                            className="primary"
                            onClick={() => void onApplyProposal(linkedProposal.id)}
                          >
                            Apply to Pattern
                          </button>
                          <button
                            type="button"
                            onClick={() => onDiscardProposal(linkedProposal.id)}
                          >
                            Keep Original
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {msg.providerLabel && (
                    <div className="chat-msg-meta">{msg.providerLabel}</div>
                  )}
                </div>
              </div>
            );
          })
        )}

        {(sending || cyberBusy) && (
          <div className="chat-bubble-row assistant">
            <div className="chat-bubble assistant chat-typing-wrap">
              <div className="chat-typing">
                <span className="pro-spinner" aria-hidden="true" />
                <span>{cyberBusy || liveStatusText || 'Thinking…'}</span>
              </div>
              {liveTools.length > 0 && (
                <div className="chat-tool-chips">
                  {liveTools.map((t, idx) => (
                    <span key={`${t.action}-${idx}`} className={`chat-tool-chip ${t.status}`}>
                      {t.status === 'running' ? '⚙' : t.status === 'ok' ? '✓' : '✕'} {t.action}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
        <div ref={scrollEndRef} />
      </div>

      <div className="chat-composer">
        {pendingAttachments.length > 0 && (
          <div className="chat-pending-strip" aria-label="Pending attachments">
            {pendingAttachments.map((att) => (
              <div key={att.id} className="chat-pending-chip">
                {(att.kind === 'image' || att.kind === 'svg') && att.dataUrl ? (
                  <img src={att.dataUrl} alt={att.name} className="chat-pending-thumb" />
                ) : (
                  <span className="chat-file-ext">{att.kind.toUpperCase()}</span>
                )}
                <span className="chat-pending-name" title={att.name}>
                  {att.name}
                </span>
                <button
                  type="button"
                  className="chat-pending-remove"
                  aria-label={`Remove ${att.name}`}
                  onClick={() =>
                    setPendingAttachments((prev) => prev.filter((item) => item.id !== att.id))
                  }
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}

        <textarea
          ref={textareaRef}
          className="chat-input"
          rows={2}
          value={draftText}
          placeholder="Ask about fit, silhouette, fabric… or paste/drop images & files"
          onChange={(e) => setDraftText(e.target.value)}
          onPaste={handlePaste}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void handleSend();
            }
          }}
        />

        <div className="chat-composer-bar">
          <div className="chat-composer-tools">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,.svg,.dxf,.stl,.lunar,.json,.txt,.md,.pdf"
              style={{ display: 'none' }}
              onChange={(e) => {
                if (e.target.files?.length) {
                  void addFiles(e.target.files);
                }
                e.target.value = '';
              }}
            />
            <button
              type="button"
              className="chat-tool-btn"
              onClick={() => fileInputRef.current?.click()}
              title="Attach sketches, images, SVG/DXF patterns, or STL forms (multiple allowed)"
            >
              + Attach
            </button>
            <button
              type="button"
              className="chat-tool-btn"
              onClick={handleSnap3D}
              title="Capture current 3D view and attach as an image"
            >
              📷 3D
            </button>
          </div>
          <button
            type="button"
            className="primary chat-send-btn"
            disabled={sending || (!draftText.trim() && pendingAttachments.length === 0)}
            onClick={() => void handleSend()}
          >
            Send
          </button>
        </div>
      </div>

      {dragOver && (
        <div className="chat-drop-overlay" aria-hidden="true">
          <div className="chat-drop-box">
            <strong>Drop to attach</strong>
            <span>Sketches & photos · SVG / DXF patterns · STL forms · Notes</span>
          </div>
        </div>
      )}

      {lightboxImage && (
        <div
          className="chat-lightbox"
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxImage(null)}
        >
          <div className="chat-lightbox-card" onClick={(e) => e.stopPropagation()}>
            <div className="chat-lightbox-head">
              <span>{lightboxImage.name}</span>
              <button type="button" onClick={() => setLightboxImage(null)}>
                ×
              </button>
            </div>
            <img src={lightboxImage.src} alt={lightboxImage.name} />
          </div>
        </div>
      )}
    </aside>
  );
}
