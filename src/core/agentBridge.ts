export type BridgeAdapterId =
  | 'claude_code'
  | 'openai_codex'
  | 'gemini_cli'
  | 'llama_cpp'
  | 'ollama';

export type BridgeJobStatus =
  | 'queued'
  | 'claimed'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface BridgeAdapterSpec {
  id: BridgeAdapterId;
  name: string;
  shortLabel: string;
  binary: string;
  kind: 'cli_agent' | 'local_llm';
  description: string;
  installHint: string;
  supportsWorktree: boolean;
  defaultBranchPrefix: string;
}

export interface BridgeWorkerSummary {
  id: string;
  workspaceId: string;
  ownerId: string;
  name: string;
  hostname: string;
  platform: string;
  adapters: BridgeAdapterId[];
  status: 'online' | 'stale' | 'offline';
  lastSeenAt: string;
  createdAt: string;
}

export interface BridgeJobRecord {
  id: string;
  workspaceId: string;
  projectId: string | null;
  workerId: string | null;
  adapterId: BridgeAdapterId;
  laneLabel: string;
  branchName: string;
  prompt: string;
  contextSummary: string;
  modelName: string;
  status: BridgeJobStatus;
  outputText: string;
  errorMessage: string | null;
  changedFiles: string[];
  parentJobId: string | null;
  nodeId: string | null;
  turnId: string | null;
  boardId: string | null;
  jobKind: 'run' | 'revert_checkpoint';
  checkpointRef: string | null;
  diffText: string;
  flowDepth: number;
  sessionRef: string;
  createdBy: string;
  claimedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export const BRIDGE_ADAPTER_SPECS: readonly BridgeAdapterSpec[] = [
  {
    id: 'claude_code',
    name: 'Claude Code',
    shortLabel: 'Claude Code',
    binary: 'claude',
    kind: 'cli_agent',
    description: 'Runs your locally authenticated Claude Code CLI in print/headless mode against the project folder or isolated git worktree.',
    installHint: 'npm install -g @anthropic-ai/claude-code',
    supportsWorktree: true,
    defaultBranchPrefix: 'agent/claude',
  },
  {
    id: 'openai_codex',
    name: 'OpenAI Codex CLI',
    shortLabel: 'Codex',
    binary: 'codex',
    kind: 'cli_agent',
    description: 'Runs your locally authenticated Codex CLI in non-interactive exec mode on the same project repository.',
    installHint: 'npm install -g @openai/codex',
    supportsWorktree: true,
    defaultBranchPrefix: 'agent/codex',
  },
  {
    id: 'gemini_cli',
    name: 'Gemini CLI',
    shortLabel: 'Gemini CLI',
    binary: 'gemini',
    kind: 'cli_agent',
    description: 'Runs your locally authenticated Gemini CLI headlessly for research, review, or parallel feature branches.',
    installHint: 'npm install -g @google/gemini-cli',
    supportsWorktree: true,
    defaultBranchPrefix: 'agent/gemini',
  },
  {
    id: 'llama_cpp',
    name: 'llama.cpp Server',
    shortLabel: 'llama.cpp',
    binary: 'llama-server',
    kind: 'local_llm',
    description: 'Sends tasks to your offline local llama-server OpenAI-compatible API (http://127.0.0.1:8080/v1) with any downloaded GGUF model.',
    installHint: 'Install llama.cpp or run: node cli/agentbridge.mjs llama',
    supportsWorktree: false,
    defaultBranchPrefix: 'agent/llama',
  },
  {
    id: 'ollama',
    name: 'Ollama Local',
    shortLabel: 'Ollama',
    binary: 'ollama',
    kind: 'local_llm',
    description: 'Sends tasks to your local Ollama instance (http://127.0.0.1:11434/v1) for offline coding, review, and drafting.',
    installHint: 'https://ollama.com/download',
    supportsWorktree: false,
    defaultBranchPrefix: 'agent/ollama',
  },
] as const;

const ADAPTER_ID_SET = new Set<string>(BRIDGE_ADAPTER_SPECS.map((s) => s.id));

export function isBridgeAdapterId(value: unknown): value is BridgeAdapterId {
  return typeof value === 'string' && ADAPTER_ID_SET.has(value);
}

export function getBridgeAdapterSpec(id: BridgeAdapterId): BridgeAdapterSpec {
  const found = BRIDGE_ADAPTER_SPECS.find((s) => s.id === id);
  if (!found) {
    throw new Error(`Unsupported bridge adapter: ${String(id)}`);
  }
  return found;
}

export function sanitizeAdapterList(raw: unknown): BridgeAdapterId[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<BridgeAdapterId>();
  for (const item of raw) {
    if (isBridgeAdapterId(item)) {
      seen.add(item);
    }
  }
  return [...seen];
}

export function computeWorkerOnlineStatus(
  lastSeenAt: string,
  nowMs = Date.now(),
  staleThresholdMs = 30_000,
  offlineThresholdMs = 120_000
): 'online' | 'stale' | 'offline' {
  const parsed = Date.parse(lastSeenAt);
  if (!Number.isFinite(parsed)) return 'offline';
  const age = Math.max(0, nowMs - parsed);
  if (age <= staleThresholdMs) return 'online';
  if (age <= offlineThresholdMs) return 'stale';
  return 'offline';
}

const VALID_TRANSITIONS: Record<BridgeJobStatus, ReadonlySet<BridgeJobStatus>> = {
  queued: new Set(['claimed', 'running', 'cancelled', 'failed']),
  claimed: new Set(['running', 'completed', 'failed', 'cancelled']),
  running: new Set(['running', 'completed', 'failed', 'cancelled']),
  completed: new Set([]),
  failed: new Set([]),
  cancelled: new Set([]),
};

export function canTransitionBridgeJobStatus(
  from: BridgeJobStatus,
  to: BridgeJobStatus
): boolean {
  return VALID_TRANSITIONS[from]?.has(to) ?? false;
}

export function sanitizeBranchSlug(raw: string, fallback = 'task'): string {
  const cleaned = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9/_-]+/g, '-')
    .replace(/\.{2,}/g, '-')
    .replace(/^[-/]+|[-/]+$/g, '')
    .replace(/\/+/g, '/')
    .slice(0, 64);
  return cleaned || fallback;
}

export function buildDefaultLaneBranch(adapterId: BridgeAdapterId, labelHint?: string): string {
  const spec = getBridgeAdapterSpec(adapterId);
  const slug = sanitizeBranchSlug(labelHint || 'session', 'session').replace(/\//g, '-');
  return `${spec.defaultBranchPrefix}-${slug}`;
}

export function buildBridgeJobPrompt(prompt: string, contextSummary?: string): string {
  const trimmedPrompt = prompt.trim();
  const trimmedCtx = (contextSummary || '').trim();
  if (!trimmedCtx) return trimmedPrompt;
  return [
    'Shared handoff context from another agent lane:',
    '---',
    trimmedCtx.slice(0, 8000),
    '---',
    '',
    'Task:',
    trimmedPrompt,
  ].join('\n');
}

export function buildAdapterCliArgs(params: {
  adapterId: BridgeAdapterId;
  prompt: string;
  modelName?: string;
}): { binary: string; args: string[] } | null {
  const fullPrompt = params.prompt.trim();
  const model = (params.modelName || '').trim();

  switch (params.adapterId) {
    case 'claude_code': {
      const args = ['-p', fullPrompt];
      if (model) args.push('--model', model);
      return { binary: 'claude', args };
    }
    case 'openai_codex': {
      const args = ['exec', fullPrompt];
      if (model) args.push('--model', model);
      return { binary: 'codex', args };
    }
    case 'gemini_cli': {
      const args = ['-p', fullPrompt];
      if (model) args.push('-m', model);
      return { binary: 'gemini', args };
    }
    case 'llama_cpp':
    case 'ollama':
      return null;
  }
}

export function buildHandoffSummary(job: Pick<BridgeJobRecord, 'laneLabel' | 'adapterId' | 'branchName' | 'outputText' | 'changedFiles'>): string {
  const spec = getBridgeAdapterSpec(job.adapterId);
  const filesNote =
    job.changedFiles.length > 0
      ? `Changed files: ${job.changedFiles.slice(0, 20).join(', ')}\n`
      : '';
  const excerpt = job.outputText.trim().slice(-6000);
  return `[From ${job.laneLabel} (${spec.name}) on ${job.branchName}]\n${filesNote}${excerpt}`.trim();
}

export function buildBridgeDaemonCommand(params: {
  origin: string;
  adapters?: BridgeAdapterId[];
  worktree?: boolean;
}): string {
  const url = (params.origin || 'http://localhost:3000').replace(/\/+$/, '');
  const parts = [
    `AGENTBRIDGE_URL="${url}"`,
    'AGENTBRIDGE_TOKEN="rly_YOUR_ACCESS_KEY"',
    'node cli/agentbridge.mjs bridge',
  ];
  if (params.adapters && params.adapters.length > 0) {
    parts.push(`--adapters ${params.adapters.join(',')}`);
  }
  if (params.worktree) {
    parts.push('--worktree');
  }
  return parts.join(' ');
}

export function buildLlamaLaunchCommand(params: {
  repoId?: string;
  filename?: string;
  port?: number;
  contextSize?: number;
}): string {
  const parts = ['node cli/agentbridge.mjs llama'];
  if (params.repoId?.trim()) parts.push(`--repo "${params.repoId.trim()}"`);
  if (params.filename?.trim()) parts.push(`--file "${params.filename.trim()}"`);
  if (params.port && Number.isFinite(params.port)) parts.push(`--port ${Math.round(params.port)}`);
  if (params.contextSize && Number.isFinite(params.contextSize)) parts.push(`--ctx ${Math.round(params.contextSize)}`);
  return parts.join(' ');
}
