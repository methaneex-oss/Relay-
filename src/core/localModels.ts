export interface HfGgufRepo {
  id: string;
  author: string;
  downloads: number;
  likes: number;
  lastModified: string;
  pipelineTag: string;
  tags: string[];
}

export interface HfGgufFile {
  repoId: string;
  filename: string;
  sizeBytes: number | null;
  quantization: string;
  downloadUrl: string;
  estimatedRamGb: number | null;
  browserWasmFeasible: boolean;
}

export interface LocalEndpointConfig {
  id: string;
  label: string;
  kind: 'llama_cpp' | 'ollama' | 'custom_local';
  baseUrl: string;
  model: string;
}

export interface LocalChatMessage {
  id: string;
  role: 'system' | 'user' | 'assistant';
  content: string;
  model: string;
  createdAt: string;
}

export interface BrowserLocalCapabilities {
  webGpu: boolean;
  sharedArrayBuffer: boolean;
  crossOriginIsolated: boolean;
  opfsAvailable: boolean;
  deviceMemoryGb: number | null;
  hardwareConcurrency: number | null;
}

const HF_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const QUANT_RE = /(IQ[1-4]_[A-Z0-9_]+|Q[2-8]_[A-Z0-9_]+|Q[2-8]_[01]|BF16|FP16|F16|F32)/i;

export function isValidHuggingFaceRepoId(repoId: string): boolean {
  const trimmed = String(repoId || '').trim();
  if (!HF_REPO_RE.test(trimmed)) return false;
  if (trimmed.includes('..')) return false;
  return true;
}

export function extractQuantizationLabel(filename: string): string {
  const m = String(filename || '').match(QUANT_RE);
  return m ? m[1].toUpperCase() : 'GGUF';
}

export function estimateRamRequirementGb(sizeBytes: number | null): number | null {
  if (sizeBytes === null || !Number.isFinite(sizeBytes) || sizeBytes <= 0) return null;
  const gb = sizeBytes / (1024 ** 3);
  // Weights + KV cache/runtime overhead estimate (~1.25x + 0.5 GB baseline)
  return Number((gb * 1.25 + 0.5).toFixed(1));
}

export function formatBytesCompact(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return 'Unknown size';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(0)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(0)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export function buildHuggingFaceDownloadUrl(repoId: string, filename: string): string | null {
  if (!isValidHuggingFaceRepoId(repoId)) return null;
  const cleanFile = String(filename || '').replace(/^\/+/, '');
  if (!cleanFile || cleanFile.includes('..') || !cleanFile.toLowerCase().endsWith('.gguf')) {
    return null;
  }
  const encodedPath = cleanFile.split('/').map(encodeURIComponent).join('/');
  return `https://huggingface.co/${repoId}/resolve/main/${encodedPath}?download=true`;
}

export function isAllowedGgufDownloadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'huggingface.co' || parsed.hostname.endsWith('.huggingface.co')) &&
      parsed.pathname.toLowerCase().endsWith('.gguf')
    );
  } catch {
    return false;
  }
}

export function parseHfModelSearchResponse(raw: unknown): HfGgufRepo[] {
  if (!Array.isArray(raw)) return [];
  const results: HfGgufRepo[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = String(rec.id || rec.modelId || '').trim();
    if (!isValidHuggingFaceRepoId(id)) continue;
    results.push({
      id,
      author: String(rec.author || id.split('/')[0] || ''),
      downloads: Number.isFinite(Number(rec.downloads)) ? Number(rec.downloads) : 0,
      likes: Number.isFinite(Number(rec.likes)) ? Number(rec.likes) : 0,
      lastModified: String(rec.lastModified || ''),
      pipelineTag: String(rec.pipeline_tag || ''),
      tags: Array.isArray(rec.tags) ? rec.tags.filter((t): t is string => typeof t === 'string').slice(0, 12) : [],
    });
  }
  return results;
}

export function parseHfRepoFilesResponse(repoId: string, raw: unknown): HfGgufFile[] {
  if (!isValidHuggingFaceRepoId(repoId)) return [];
  const rows = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { siblings?: unknown }).siblings)
    ? (raw as { siblings: unknown[] }).siblings
    : [];

  const files: HfGgufFile[] = [];
  for (const entry of rows) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const filename = String(rec.path || rec.rfilename || '').trim();
    if (!filename.toLowerCase().endsWith('.gguf')) continue;
    const downloadUrl = buildHuggingFaceDownloadUrl(repoId, filename);
    if (!downloadUrl) continue;
    const rawSize = rec.size ?? (rec.lfs && typeof rec.lfs === 'object' ? (rec.lfs as Record<string, unknown>).size : null);
    const sizeBytes = typeof rawSize === 'number' && Number.isFinite(rawSize) && rawSize > 0 ? rawSize : null;
    const estimatedRamGb = estimateRamRequirementGb(sizeBytes);
    files.push({
      repoId,
      filename,
      sizeBytes,
      quantization: extractQuantizationLabel(filename),
      downloadUrl,
      estimatedRamGb,
      // Single-thread WASM browser execution without SharedArrayBuffer is practical under ~1.8 GB
      browserWasmFeasible: sizeBytes !== null ? sizeBytes <= 1.8 * 1024 ** 3 : false,
    });
  }

  // Prefer Q4_K_M / smaller practical quantizations first
  return files.sort((a, b) => {
    const aQ4 = a.quantization === 'Q4_K_M' ? 0 : 1;
    const bQ4 = b.quantization === 'Q4_K_M' ? 0 : 1;
    if (aQ4 !== bQ4) return aQ4 - bQ4;
    return (a.sizeBytes ?? Number.MAX_SAFE_INTEGER) - (b.sizeBytes ?? Number.MAX_SAFE_INTEGER);
  });
}

/**
 * Validates browser-direct local inference server URLs (client-side only; never sent to cloud server).
 * Restricts strictly to loopback or explicit http/https URLs without embedded credentials.
 */
export function validateLocalEndpointUrl(rawUrl: string): { ok: true; normalizedUrl: string; isLoopback: boolean } | { ok: false; error: string } {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    return { ok: false, error: 'Enter a local endpoint URL (e.g. http://127.0.0.1:8080/v1).' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid URL format.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http:// and https:// endpoints are allowed.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Do not embed credentials inside the URL.' };
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';
  if (!isLoopback && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Non-localhost endpoints must use https://.' };
  }
  return { ok: true, normalizedUrl: parsed.toString().replace(/\/+$/, ''), isLoopback };
}

export function normalizeOpenAiV1Base(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (clean.endsWith('/v1')) return clean;
  return `${clean}/v1`;
}

export function parseOpenAiModelsResponse(raw: unknown): string[] {
  if (!raw || typeof raw !== 'object') return [];
  const obj = raw as { data?: unknown; models?: unknown };
  const list = Array.isArray(obj.data) ? obj.data : Array.isArray(obj.models) ? obj.models : [];
  const ids: string[] = [];
  for (const item of list) {
    if (typeof item === 'string' && item.trim()) {
      ids.push(item.trim());
    } else if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      const id = String(rec.id || rec.name || '').trim();
      if (id && !ids.includes(id)) ids.push(id);
    }
  }
  return ids;
}

export function extractOpenAiStreamDelta(sseLine: string): string {
  const trimmed = sseLine.trim();
  if (!trimmed.startsWith('data:')) return '';
  const payload = trimmed.slice(5).trim();
  if (!payload || payload === '[DONE]') return '';
  try {
    const json = JSON.parse(payload) as {
      choices?: Array<{ delta?: { content?: string }; text?: string }>;
    };
    const content = json.choices?.[0]?.delta?.content ?? json.choices?.[0]?.text ?? '';
    return typeof content === 'string' ? content : '';
  } catch {
    return '';
  }
}

export const DEFAULT_LOCAL_ENDPOINTS: LocalEndpointConfig[] = [
  {
    id: 'llama_cpp_default',
    label: 'llama.cpp Server (local)',
    kind: 'llama_cpp',
    baseUrl: 'http://127.0.0.1:8080/v1',
    model: '',
  },
  {
    id: 'ollama_default',
    label: 'Ollama (local)',
    kind: 'ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: '',
  },
];

export const MODEL_SEARCH_PRESETS = [
  'Qwen2.5-Coder GGUF',
  'Qwen3 GGUF',
  'Llama-3.2 GGUF',
  'DeepSeek-R1 GGUF',
  'Gemma-3 GGUF',
  'Phi-4 GGUF',
] as const;

export const LOCAL_STORAGE_KEYS = {
  endpoints: 'uab.localModels.endpoints',
  activeEndpointId: 'uab.localModels.activeEndpointId',
  chatMessages: 'uab.localModels.chatMessages',
  cachedRepos: 'uab.localModels.cachedRepos',
  cachedFilesByRepo: 'uab.localModels.cachedFilesByRepo',
} as const;
