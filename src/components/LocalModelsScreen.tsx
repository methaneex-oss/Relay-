import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  HardDrive,
  MessageSquare,
  Search,
  Send,
  Square,
  Trash2,
  Upload,
  AlertTriangle,
  WifiOff,
} from 'lucide-react';
import type { Wllama } from '@wllama/wllama';
import { buildLlamaLaunchCommand } from '../core/agentBridge';
import {
  DEFAULT_LOCAL_ENDPOINTS,
  LOCAL_STORAGE_KEYS,
  MODEL_SEARCH_PRESETS,
  extractOpenAiStreamDelta,
  formatBytesCompact,
  isAllowedGgufDownloadUrl,
  normalizeOpenAiV1Base,
  parseHfModelSearchResponse,
  parseHfRepoFilesResponse,
  parseOpenAiModelsResponse,
  validateLocalEndpointUrl,
  type BrowserLocalCapabilities,
  type HfGgufFile,
  type HfGgufRepo,
  type LocalChatMessage,
  type LocalEndpointConfig,
} from '../core/localModels';

type LocalModelsTab = 'discover' | 'runtime' | 'chat';

function detectBrowserCapabilities(): BrowserLocalCapabilities {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { gpu?: unknown; deviceMemory?: number }) : null;
  return {
    webGpu: Boolean(nav && nav.gpu),
    sharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
    crossOriginIsolated: typeof window !== 'undefined' ? Boolean(window.crossOriginIsolated) : false,
    opfsAvailable: Boolean(nav && nav.storage && typeof nav.storage.getDirectory === 'function'),
    deviceMemoryGb: nav && typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
    hardwareConcurrency: nav && typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null,
  };
}

function readJsonStorage<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function LocalModelsScreen() {
  const [tab, setTab] = useState<LocalModelsTab>('discover');
  const capabilities = useMemo(() => detectBrowserCapabilities(), []);

  // Discover state
  const [query, setQuery] = useState('Qwen2.5-Coder GGUF');
  const [repos, setRepos] = useState<HfGgufRepo[]>(() => readJsonStorage(LOCAL_STORAGE_KEYS.cachedRepos, []));
  const [filesByRepo, setFilesByRepo] = useState<Record<string, HfGgufFile[]>>(() =>
    readJsonStorage(LOCAL_STORAGE_KEYS.cachedFilesByRepo, {})
  );
  const [expandedRepo, setExpandedRepo] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [loadingFilesRepo, setLoadingFilesRepo] = useState<string | null>(null);
  const [discoverError, setDiscoverError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Runtime & Endpoints state
  const [endpoints, setEndpoints] = useState<LocalEndpointConfig[]>(() =>
    readJsonStorage(LOCAL_STORAGE_KEYS.endpoints, DEFAULT_LOCAL_ENDPOINTS)
  );
  const [activeEndpointId, setActiveEndpointId] = useState<string>(() =>
    readJsonStorage(LOCAL_STORAGE_KEYS.activeEndpointId, DEFAULT_LOCAL_ENDPOINTS[0].id)
  );
  const [endpointModels, setEndpointModels] = useState<Record<string, string[]>>({});
  const [endpointStatus, setEndpointStatus] = useState<Record<string, { ok: boolean; message: string }>>({});
  const [testingEndpointId, setTestingEndpointId] = useState<string | null>(null);

  // Browser WASM llama.cpp (wllama) state
  const wllamaRef = useRef<Wllama | null>(null);
  const [wasmStatus, setWasmStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [wasmModelLabel, setWasmModelLabel] = useState<string>('');
  const [wasmProgress, setWasmProgress] = useState<number>(0);
  const [wasmError, setWasmError] = useState<string | null>(null);
  const [wasmUrlInput, setWasmUrlInput] = useState<string>('');

  // Chat state
  const [chatBackend, setChatBackend] = useState<'local_server' | 'browser_wasm'>('local_server');
  const [messages, setMessages] = useState<LocalChatMessage[]>(() =>
    readJsonStorage(LOCAL_STORAGE_KEYS.chatMessages, [])
  );
  const [chatInput, setChatInput] = useState('');
  const [generating, setGenerating] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(LOCAL_STORAGE_KEYS.endpoints, JSON.stringify(endpoints));
    } catch {
      // Ignore storage quota errors
    }
  }, [endpoints]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LOCAL_STORAGE_KEYS.activeEndpointId, JSON.stringify(activeEndpointId));
    } catch {
      // Ignore
    }
  }, [activeEndpointId]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LOCAL_STORAGE_KEYS.chatMessages, JSON.stringify(messages.slice(-60)));
    } catch {
      // Ignore
    }
  }, [messages]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (wllamaRef.current) {
        void wllamaRef.current.exit().catch(() => {});
      }
    };
  }, []);

  const activeEndpoint = endpoints.find((e) => e.id === activeEndpointId) ?? endpoints[0];

  async function runSearch(searchTerm: string) {
    const clean = searchTerm.trim();
    if (!clean) return;
    setSearching(true);
    setDiscoverError(null);
    try {
      let nextRepos: HfGgufRepo[] = [];
      try {
        const res = await fetch(`/api/local-models/search?q=${encodeURIComponent(clean)}&limit=12`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { repos?: HfGgufRepo[] };
        nextRepos = data.repos ?? [];
      } catch {
        // Direct Hugging Face fallback for static/offline-hosted builds
        const directUrl = new URL('https://huggingface.co/api/models');
        directUrl.searchParams.set('filter', 'gguf');
        directUrl.searchParams.set('search', clean);
        directUrl.searchParams.set('sort', 'downloads');
        directUrl.searchParams.set('direction', '-1');
        directUrl.searchParams.set('limit', '12');
        const directRes = await fetch(directUrl.toString());
        if (!directRes.ok) throw new Error(`Hugging Face returned HTTP ${directRes.status}`);
        nextRepos = parseHfModelSearchResponse(await directRes.json());
      }
      setRepos(nextRepos);
      try {
        window.localStorage.setItem(LOCAL_STORAGE_KEYS.cachedRepos, JSON.stringify(nextRepos));
      } catch {
        // Ignore
      }
    } catch (err) {
      setDiscoverError(
        err instanceof Error
          ? `${err.message} (showing cached results if available).`
          : 'Unable to reach Hugging Face catalog.'
      );
    } finally {
      setSearching(false);
    }
  }

  useEffect(() => {
    if (repos.length === 0) {
      void runSearch(query);
    }
  }, []);

  async function loadRepoFiles(repoId: string) {
    if (expandedRepo === repoId) {
      setExpandedRepo(null);
      return;
    }
    setExpandedRepo(repoId);
    if (filesByRepo[repoId]?.length) return;
    setLoadingFilesRepo(repoId);
    setDiscoverError(null);
    try {
      let files: HfGgufFile[] = [];
      try {
        const res = await fetch(`/api/local-models/files?repo=${encodeURIComponent(repoId)}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { files?: HfGgufFile[] };
        files = data.files ?? [];
      } catch {
        const direct = await fetch(
          `https://huggingface.co/api/models/${encodeURIComponent(repoId.split('/')[0])}/${encodeURIComponent(repoId.split('/')[1])}/tree/main`
        );
        if (!direct.ok) throw new Error(`Hugging Face returned HTTP ${direct.status}`);
        files = parseHfRepoFilesResponse(repoId, await direct.json());
      }
      setFilesByRepo((prev) => {
        const next = { ...prev, [repoId]: files };
        try {
          window.localStorage.setItem(LOCAL_STORAGE_KEYS.cachedFilesByRepo, JSON.stringify(next));
        } catch {
          // Ignore
        }
        return next;
      });
    } catch (err) {
      setDiscoverError(err instanceof Error ? err.message : 'Could not list GGUF files.');
    } finally {
      setLoadingFilesRepo(null);
    }
  }

  async function copyText(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Ignore
    }
  }

  async function testEndpoint(ep: LocalEndpointConfig) {
    const check = validateLocalEndpointUrl(ep.baseUrl);
    if (!check.ok) {
      setEndpointStatus((prev) => ({ ...prev, [ep.id]: { ok: false, message: check.error } }));
      return;
    }
    setTestingEndpointId(ep.id);
    try {
      const v1 = normalizeOpenAiV1Base(check.normalizedUrl);
      const res = await fetch(`${v1}/models`, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const ids = parseOpenAiModelsResponse(await res.json());
      setEndpointModels((prev) => ({ ...prev, [ep.id]: ids }));
      if (ids.length > 0 && !ep.model) {
        setEndpoints((prev) =>
          prev.map((item) => (item.id === ep.id ? { ...item, model: ids[0] } : item))
        );
      }
      setEndpointStatus((prev) => ({
        ...prev,
        [ep.id]: {
          ok: true,
          message: ids.length > 0 ? `Connected · ${ids.length} model(s) loaded` : 'Connected (no models reported yet)',
        },
      }));
    } catch (err) {
      setEndpointStatus((prev) => ({
        ...prev,
        [ep.id]: {
          ok: false,
          message:
            err instanceof Error
              ? `Unreachable (${err.message}). Start llama-server or Ollama on your device and check CORS if accessed from https://.`
              : 'Endpoint unreachable.',
        },
      }));
    } finally {
      setTestingEndpointId(null);
    }
  }

  async function ensureWllamaInstance(): Promise<Wllama> {
    if (wllamaRef.current) {
      await wllamaRef.current.exit().catch(() => {});
      wllamaRef.current = null;
    }
    const [{ Wllama: WllamaCtor }, wasmModule] = await Promise.all([
      import('@wllama/wllama'),
      import('@wllama/wllama/esm/wasm-from-cdn.js'),
    ]);
    const pathConfig = wasmModule.default;
    const instance = new WllamaCtor(pathConfig, {
      allowOffline: true,
      suppressNativeLog: true,
    });
    wllamaRef.current = instance;
    return instance;
  }

  async function loadWasmFromFile(file: File) {
    setWasmStatus('loading');
    setWasmError(null);
    setWasmProgress(0);
    setWasmModelLabel(file.name);
    setTab('runtime');
    try {
      const instance = await ensureWllamaInstance();
      await instance.loadModel([file], { n_ctx: 2048, n_threads: 1 });
      setWasmStatus('ready');
      setWasmProgress(100);
      setChatBackend('browser_wasm');
    } catch (err) {
      setWasmStatus('error');
      setWasmError(err instanceof Error ? err.message : 'Failed to load local GGUF file in browser WASM.');
    }
  }

  async function loadWasmFromUrl(url: string, label?: string) {
    if (!isAllowedGgufDownloadUrl(url)) {
      setWasmError('Only HTTPS huggingface.co .gguf URLs are allowed for direct browser loading.');
      setWasmStatus('error');
      return;
    }
    setWasmStatus('loading');
    setWasmError(null);
    setWasmProgress(0);
    setWasmModelLabel(label || url.split('/').pop()?.split('?')[0] || 'GGUF model');
    setTab('runtime');
    try {
      const instance = await ensureWllamaInstance();
      await instance.loadModelFromUrl(url, {
        n_ctx: 2048,
        n_threads: 1,
        useCache: true,
        progressCallback: ({ loaded, total }: { loaded: number; total: number }) => {
          if (total > 0) {
            setWasmProgress(Math.min(100, Math.round((loaded / total) * 100)));
          }
        },
      });
      setWasmStatus('ready');
      setWasmProgress(100);
      setChatBackend('browser_wasm');
    } catch (err) {
      setWasmStatus('error');
      setWasmError(
        err instanceof Error
          ? `${err.message} (Large models exceed browser WASM RAM; run native llama-server instead.)`
          : 'Failed to load model from Hugging Face.'
      );
    }
  }

  async function unloadWasmModel() {
    if (wllamaRef.current) {
      await wllamaRef.current.exit().catch(() => {});
      wllamaRef.current = null;
    }
    setWasmStatus('idle');
    setWasmModelLabel('');
    setWasmProgress(0);
    setWasmError(null);
    if (chatBackend === 'browser_wasm') {
      setChatBackend('local_server');
    }
  }

  async function handleSendChat() {
    const trimmed = chatInput.trim();
    if (!trimmed || generating) return;
    setChatError(null);

    const userMsg: LocalChatMessage = {
      id: `usr_${Date.now()}`,
      role: 'user',
      content: trimmed,
      model: chatBackend === 'browser_wasm' ? wasmModelLabel || 'browser-wasm' : activeEndpoint?.model || 'local-server',
      createdAt: new Date().toISOString(),
    };
    const assistantId = `ast_${Date.now() + 1}`;
    const placeholder: LocalChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      model: userMsg.model,
      createdAt: new Date().toISOString(),
    };

    const nextHistory = [...messages, userMsg];
    setMessages([...nextHistory, placeholder]);
    setChatInput('');
    setGenerating(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      if (chatBackend === 'browser_wasm') {
        if (!wllamaRef.current || wasmStatus !== 'ready') {
          throw new Error('Load a local .gguf model in Browser WASM first.');
        }
        const stream = await wllamaRef.current.createChatCompletion({
          messages: nextHistory.slice(-12).map((m) => ({ role: m.role, content: m.content })),
          stream: true,
          temperature: 0.4,
          max_tokens: 768,
          abortSignal: controller.signal,
        });
        let acc = '';
        for await (const chunk of stream) {
          const piece = chunk.choices?.[0]?.delta?.content ?? '';
          if (piece) {
            acc += piece;
            setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, content: acc } : m)));
          }
        }
      } else {
        if (!activeEndpoint) throw new Error('Configure a local llama-server or Ollama endpoint.');
        const check = validateLocalEndpointUrl(activeEndpoint.baseUrl);
        if (!check.ok) throw new Error(check.error);
        const v1 = normalizeOpenAiV1Base(check.normalizedUrl);
        const res = await fetch(`${v1}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            ...(activeEndpoint.model ? { model: activeEndpoint.model } : {}),
            stream: true,
            temperature: 0.4,
            messages: nextHistory.slice(-16).map((m) => ({ role: m.role, content: m.content })),
          }),
        });
        if (!res.ok || !res.body) {
          throw new Error(`Local server returned HTTP ${res.status}. Verify llama-server or Ollama is running.`);
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let acc = '';
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            const delta = extractOpenAiStreamDelta(line);
            if (delta) {
              acc += delta;
              setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, content: acc } : m)));
            }
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error && err.name === 'AbortError' ? 'Generation stopped.' : err instanceof Error ? err.message : 'Generation failed.';
      setChatError(msg);
      setMessages((prev) =>
        prev.map((m) => (m.id === assistantId && !m.content ? { ...m, content: `[${msg}]` } : m))
      );
    } finally {
      setGenerating(false);
      abortRef.current = null;
    }
  }

  return (
    <div className="max-w-7xl mx-auto p-4 sm:p-6 space-y-6 pb-20">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 flex items-center gap-2">
            <HardDrive className="w-5 h-5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            Local AI &amp; Offline llama.cpp Hub
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
            Browse live Hugging Face GGUF models (Qwen, Llama, DeepSeek, Gemma), launch native <span className="font-mono">llama-server</span> locally, or run small quantized GGUFs offline right inside your browser via WebAssembly.
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1 shrink-0">
          {([
            ['discover', 'Download GGUF', 'GGUF', Download],
            ['runtime', 'Runtime & WASM', 'Runtime', Cpu],
            ['chat', 'Offline Chat', 'Chat', MessageSquare],
          ] as const).map(([id, label, mobileLabel, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                tab === id
                  ? 'bg-slate-900 text-white dark:bg-indigo-600'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{label}</span>
              <span className="sm:hidden">{mobileLabel}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Tab 1: Discover & Download GGUF */}
      {tab === 'discover' && (
        <section className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runSearch(query);
            }}
            className="flex flex-col sm:flex-row gap-2"
          >
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search Hugging Face GGUF models (e.g. Qwen2.5-Coder, Llama-3.2, DeepSeek-R1)..."
                className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
            </div>
            <button
              type="submit"
              disabled={searching}
              className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-50 shrink-0"
            >
              {searching ? 'Searching...' : 'Search Hugging Face'}
            </button>
          </form>

          <div className="flex flex-wrap gap-1.5">
            {MODEL_SEARCH_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  setQuery(preset);
                  void runSearch(preset);
                }}
                className="text-xs px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-indigo-400"
              >
                {preset}
              </button>
            ))}
          </div>

          {discoverError && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              <WifiOff className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{discoverError}</span>
            </div>
          )}

          <div className="space-y-3">
            {repos.map((repo) => {
              const isExpanded = expandedRepo === repo.id;
              const files = filesByRepo[repo.id] ?? [];
              return (
                <div
                  key={repo.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => void loadRepoFiles(repo.id)}
                    className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate font-mono">
                        {repo.id}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap gap-3 mt-0.5">
                        <span>{repo.downloads.toLocaleString()} downloads</span>
                        <span>{repo.likes.toLocaleString()} likes</span>
                        {repo.pipelineTag && <span>{repo.pipelineTag}</span>}
                      </div>
                    </div>
                    <span className="text-xs font-medium text-indigo-600 dark:text-indigo-400 shrink-0">
                      {isExpanded ? 'Hide files' : 'View GGUF files'}
                    </span>
                  </button>

                  {isExpanded && (
                    <div className="border-t border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80">
                      {loadingFilesRepo === repo.id ? (
                        <div className="p-4 text-xs text-slate-500">Fetching GGUF files from Hugging Face...</div>
                      ) : files.length === 0 ? (
                        <div className="p-4 text-xs text-slate-500">No root-level .gguf files found in this repo.</div>
                      ) : (
                        files.map((file) => {
                          const cliCmd = buildLlamaLaunchCommand({
                            repoId: file.repoId,
                            filename: file.filename,
                            port: 8080,
                            contextSize: 8192,
                          });
                          return (
                            <div
                              key={file.filename}
                              className="p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3"
                            >
                              <div className="min-w-0 space-y-1">
                                <div className="text-xs font-mono font-medium text-slate-900 dark:text-slate-100 break-all">
                                  {file.filename}
                                </div>
                                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                                    {file.quantization}
                                  </span>
                                  <span>{formatBytesCompact(file.sizeBytes)}</span>
                                  {file.estimatedRamGb !== null && <span>~{file.estimatedRamGb} GB RAM est.</span>}
                                  {file.browserWasmFeasible && (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-900 text-[10px] font-medium">
                                      Browser WASM feasible
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-2 shrink-0">
                                {file.browserWasmFeasible && (
                                  <button
                                    type="button"
                                    onClick={() => void loadWasmFromUrl(file.downloadUrl, file.filename)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700"
                                  >
                                    <Cpu className="w-3.5 h-3.5" aria-hidden="true" />
                                    Load in Browser
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void copyText(file.filename, cliCmd)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  {copiedId === file.filename ? (
                                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                  {copiedId === file.filename ? 'Copied CLI' : 'Copy llama-server cmd'}
                                </button>
                                <a
                                  href={file.downloadUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-slate-900 dark:bg-indigo-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-indigo-500"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                                  Download
                                </a>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Tab 2: Local Runtime & Browser WASM */}
      {tab === 'runtime' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* In-Browser WASM llama.cpp */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                In-Browser llama.cpp (WebAssembly · Zero Install)
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Loads a small quantized <span className="font-mono">.gguf</span> directly inside your browser using <span className="font-mono">@wllama/wllama</span>. Best for models up to ~1.5–1.8 GB (e.g., Qwen2.5-Coder 0.5B/1.5B Q4_K_M). Once cached, it works fully offline.
              </p>
            </div>

            <div className="grid grid-cols-3 gap-2 text-[11px]">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2">
                <div className="text-slate-500">Device RAM</div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  {capabilities.deviceMemoryGb ? `${capabilities.deviceMemoryGb} GB` : 'N/A'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2">
                <div className="text-slate-500">CPU Threads</div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  {capabilities.hardwareConcurrency ?? 'N/A'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2">
                <div className="text-slate-500">WASM Mode</div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  {capabilities.sharedArrayBuffer && capabilities.crossOriginIsolated ? 'Multi' : 'Single'}
                </div>
              </div>
            </div>

            {!capabilities.crossOriginIsolated && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/25 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  Running single-thread WebAssembly so Firebase Auth and embedded previews keep working cleanly. For 3B/7B/14B models at full speed, use native <span className="font-mono">llama-server</span> in the companion panel.
                </span>
              </div>
            )}

            <div className="space-y-3">
              <label className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-indigo-400 dark:border-indigo-700 bg-indigo-50/40 dark:bg-indigo-950/20 p-4 text-xs font-medium text-indigo-700 dark:text-indigo-300 cursor-pointer hover:bg-indigo-50 dark:hover:bg-indigo-950/40">
                <Upload className="w-4 h-4" aria-hidden="true" />
                <span>Pick a local .gguf file from your device</span>
                <input
                  type="file"
                  accept=".gguf"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void loadWasmFromFile(file);
                  }}
                />
              </label>

              <div className="flex gap-2">
                <input
                  type="url"
                  value={wasmUrlInput}
                  onChange={(e) => setWasmUrlInput(e.target.value)}
                  placeholder="https://huggingface.co/.../model-q4_k_m.gguf"
                  className="flex-1 text-xs px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  disabled={!wasmUrlInput.trim() || wasmStatus === 'loading'}
                  onClick={() => void loadWasmFromUrl(wasmUrlInput.trim())}
                  className="px-3 py-2 rounded-lg bg-slate-900 dark:bg-indigo-600 text-white text-xs font-medium disabled:opacity-50 shrink-0"
                >
                  Load URL
                </button>
              </div>
            </div>

            {wasmStatus !== 'idle' && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                    {wasmModelLabel || 'Model'}
                  </span>
                  <span className="uppercase text-[10px] font-semibold text-indigo-600 dark:text-indigo-400">
                    {wasmStatus} {wasmStatus === 'loading' ? `${wasmProgress}%` : ''}
                  </span>
                </div>
                {wasmStatus === 'loading' && (
                  <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-indigo-600 transition-all"
                      style={{ width: `${wasmProgress}%` }}
                    />
                  </div>
                )}
                {wasmError && <div className="text-[11px] text-red-600 dark:text-red-400">{wasmError}</div>}
                <div className="flex items-center gap-2">
                  {wasmStatus === 'ready' && (
                    <button
                      type="button"
                      onClick={() => {
                        setChatBackend('browser_wasm');
                        setTab('chat');
                      }}
                      className="px-3 py-1.5 rounded-md bg-emerald-600 text-white text-xs font-medium"
                    >
                      Open Offline Chat
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void unloadWasmModel()}
                    className="px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300"
                  >
                    Unload
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Native Local llama-server / Ollama Loopback */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Native Local llama.cpp Server &amp; Ollama (Full Speed)
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Talks directly from your browser to <span className="font-mono">http://127.0.0.1</span> (never routed through our cloud server). Ideal for Qwen 3B/7B/14B+, GPU offload, and offline coding sessions.
              </p>
            </div>

            <div className="space-y-3">
              {endpoints.map((ep) => {
                const status = endpointStatus[ep.id];
                const models = endpointModels[ep.id] ?? [];
                const isSelected = ep.id === activeEndpointId;
                return (
                  <div
                    key={ep.id}
                    className={`rounded-lg border p-3 space-y-2.5 ${
                      isSelected
                        ? 'border-indigo-500 bg-indigo-50/25 dark:bg-indigo-950/15'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveEndpointId(ep.id)}
                        className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2"
                      >
                        <input type="radio" checked={isSelected} readOnly className="accent-indigo-600" />
                        {ep.label}
                      </button>
                      <button
                        type="button"
                        disabled={testingEndpointId === ep.id}
                        onClick={() => void testEndpoint(ep)}
                        className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                      >
                        {testingEndpointId === ep.id ? 'Testing...' : 'Test connection'}
                      </button>
                    </div>

                    <input
                      type="text"
                      value={ep.baseUrl}
                      onChange={(e) =>
                        setEndpoints((prev) =>
                          prev.map((item) => (item.id === ep.id ? { ...item, baseUrl: e.target.value } : item))
                        )
                      }
                      className="w-full text-xs font-mono px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />

                    {models.length > 0 ? (
                      <select
                        value={ep.model}
                        onChange={(e) =>
                          setEndpoints((prev) =>
                            prev.map((item) => (item.id === ep.id ? { ...item, model: e.target.value } : item))
                          )
                        }
                        className="w-full text-xs px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      >
                        {models.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={ep.model}
                        onChange={(e) =>
                          setEndpoints((prev) =>
                            prev.map((item) => (item.id === ep.id ? { ...item, model: e.target.value } : item))
                          )
                        }
                        placeholder="Model ID (optional for single-model llama-server)"
                        className="w-full text-xs px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    )}

                    {status && (
                      <div
                        className={`text-[11px] ${
                          status.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {status.message}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="rounded-lg bg-slate-950 text-slate-100 p-3 text-[11px] font-mono space-y-1 overflow-x-auto">
              <div className="text-slate-400"># Launch local llama-server via CLI helper:</div>
              <div>
                node cli/agentbridge.mjs llama --repo &quot;{expandedRepo || repos[0]?.id || '<owner/repo>'}&quot;
              </div>
              <div>node cli/agentbridge.mjs llama-list</div>
            </div>
          </section>
        </div>
      )}

      {/* Tab 3: Offline Chat */}
      {tab === 'chat' && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col min-h-[520px] max-h-[72vh]">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={chatBackend}
                onChange={(e) => setChatBackend(e.target.value as 'local_server' | 'browser_wasm')}
                className="text-xs px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                <option value="local_server">
                  Local server ({activeEndpoint?.label || 'llama-server'})
                </option>
                <option value="browser_wasm">
                  Browser WASM ({wasmStatus === 'ready' ? wasmModelLabel : 'no model loaded'})
                </option>
              </select>
              {chatBackend === 'local_server' && (
                <span className="text-[11px] font-mono text-slate-500 truncate max-w-[220px]">
                  {activeEndpoint?.baseUrl}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setMessages([])}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              Clear history
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center py-12 space-y-2">
                <MessageSquare className="w-6 h-6 text-slate-400" aria-hidden="true" />
                <div className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  Private offline chat stored only on this device
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm">
                  Start your local <span className="font-mono">llama-server</span> / Ollama or load a small <span className="font-mono">.gguf</span> inside Browser WASM, then chat with zero cloud API calls.
                </p>
              </div>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-lg px-3.5 py-2.5 text-sm whitespace-pre-wrap break-words max-w-3xl ${
                    m.role === 'user'
                      ? 'ml-auto bg-indigo-600 text-white'
                      : 'mr-auto bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                  }`}
                >
                  {m.content || '...'}
                </div>
              ))
            )}
          </div>

          {chatError && (
            <div className="mx-4 mb-2 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 px-3 py-2 text-xs text-red-700 dark:text-red-300">
              {chatError}
            </div>
          )}

          <div className="p-3 border-t border-slate-200 dark:border-slate-800 flex items-end gap-2">
            <textarea
              rows={2}
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSendChat();
                }
              }}
              placeholder="Ask your local model anything (Enter to send, Shift+Enter for newline)..."
              className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
            />
            {generating ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700 shrink-0"
              >
                <Square className="w-3.5 h-3.5" aria-hidden="true" />
                Stop
              </button>
            ) : (
              <button
                type="button"
                disabled={!chatInput.trim()}
                onClick={() => void handleSendChat()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-50 shrink-0"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                Send
              </button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
