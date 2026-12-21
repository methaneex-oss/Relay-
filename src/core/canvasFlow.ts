import type { BridgeAdapterId } from './agentBridge';
import { computeNextCronRun, parseCronExpression } from './scheduler';

export const CANVAS_MIN_ZOOM = 0.35;
export const CANVAS_MAX_ZOOM = 1.8;
export const MAX_FLOW_DEPTH = 6;
export const DEFAULT_NODE_WIDTH = 340;
export const DEFAULT_NODE_HEIGHT = 270;

export const DEFAULT_FLOW_PROMPT_TEMPLATE = [
  'Continue work using the previous agent output below.',
  '',
  'Source lane: {{source}} ({{branch}})',
  'Changed files: {{files}}',
  '',
  'Previous output:',
  '{{output}}',
  '',
  'Review carefully, address any gaps or bugs, and summarize your changes.',
].join('\n');

export interface CanvasViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface CanvasBoardRecord {
  id: string;
  workspaceId: string;
  projectId: string | null;
  name: string;
  viewport: CanvasViewport;
  focusNodeId: string | null;
  memoryMarkdown: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export type CanvasTurnStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'reverted';

export interface CanvasTurnRecord {
  id: string;
  nodeId: string;
  boardId: string;
  workspaceId: string;
  turnIndex: number;
  prompt: string;
  outputText: string;
  changedFiles: string[];
  diffText: string;
  checkpointRef: string | null;
  jobId: string | null;
  flowDepth: number;
  status: CanvasTurnStatus;
  errorMessage: string | null;
  createdBy: string;
  createdAt: string;
  finishedAt: string | null;
}

export interface CanvasNodeRecord {
  id: string;
  boardId: string;
  workspaceId: string;
  projectId: string | null;
  adapterId: BridgeAdapterId;
  title: string;
  branchName: string;
  modelName: string;
  posX: number;
  posY: number;
  width: number;
  height: number;
  systemNotes: string;
  sessionRef: string;
  autoForwardEnabled: boolean;
  status: 'idle' | 'queued' | 'running' | 'completed' | 'failed';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  turns?: CanvasTurnRecord[];
}

export interface CanvasEdgeRecord {
  id: string;
  boardId: string;
  workspaceId: string;
  sourceNodeId: string;
  targetNodeId: string;
  promptTemplate: string;
  enabled: boolean;
  createdAt: string;
}

export type CanvasScheduleMode = 'once' | 'recurring';

export interface CanvasScheduleRecord {
  id: string;
  boardId: string;
  nodeId: string;
  workspaceId: string;
  prompt: string;
  mode: CanvasScheduleMode;
  cronExpr: string;
  runAt: string | null;
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastStatus: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export function clampCanvasZoom(raw: number): number {
  if (!Number.isFinite(raw)) return 1;
  return Number(Math.max(CANVAS_MIN_ZOOM, Math.min(CANVAS_MAX_ZOOM, raw)).toFixed(3));
}

export function normalizeViewport(raw: unknown): CanvasViewport {
  if (!raw || typeof raw !== 'object') {
    return { x: 40, y: 40, zoom: 1 };
  }
  const obj = raw as Record<string, unknown>;
  const x = Number.isFinite(Number(obj.x)) ? Math.max(-20000, Math.min(20000, Number(obj.x))) : 40;
  const y = Number.isFinite(Number(obj.y)) ? Math.max(-20000, Math.min(20000, Number(obj.y))) : 40;
  const zoom = clampCanvasZoom(Number(obj.zoom ?? 1));
  return { x: Math.round(x), y: Math.round(y), zoom };
}

export function screenToWorldPoint(
  screenX: number,
  screenY: number,
  viewport: CanvasViewport
): { x: number; y: number } {
  const zoom = clampCanvasZoom(viewport.zoom);
  return {
    x: (screenX - viewport.x) / zoom,
    y: (screenY - viewport.y) / zoom,
  };
}

export function computeFitViewport(
  nodes: Array<{ posX: number; posY: number; width: number; height: number }>,
  containerWidth: number,
  containerHeight: number,
  padding = 56
): CanvasViewport {
  if (nodes.length === 0 || containerWidth <= 0 || containerHeight <= 0) {
    return { x: 40, y: 40, zoom: 1 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.posX);
    minY = Math.min(minY, n.posY);
    maxX = Math.max(maxX, n.posX + (n.width || DEFAULT_NODE_WIDTH));
    maxY = Math.max(maxY, n.posY + (n.height || DEFAULT_NODE_HEIGHT));
  }
  const contentW = Math.max(100, maxX - minX);
  const contentH = Math.max(100, maxY - minY);
  const availW = Math.max(120, containerWidth - padding * 2);
  const availH = Math.max(120, containerHeight - padding * 2);
  const zoom = clampCanvasZoom(Math.min(availW / contentW, availH / contentH, 1.05));
  const x = Math.round((containerWidth - contentW * zoom) / 2 - minX * zoom);
  const y = Math.round((containerHeight - contentH * zoom) / 2 - minY * zoom);
  return { x, y, zoom };
}

export function computeEdgeBezierPath(
  source: { posX: number; posY: number; width: number; height: number },
  target: { posX: number; posY: number; width: number; height: number }
): { d: string; midX: number; midY: number; startX: number; startY: number; endX: number; endY: number } {
  const sw = source.width || DEFAULT_NODE_WIDTH;
  const sh = source.height || DEFAULT_NODE_HEIGHT;
  const tw = target.width || DEFAULT_NODE_WIDTH;
  const th = target.height || DEFAULT_NODE_HEIGHT;

  const sourceCenterX = source.posX + sw / 2;
  const targetCenterX = target.posX + tw / 2;
  const forward = targetCenterX >= sourceCenterX;

  const startX = forward ? source.posX + sw : source.posX;
  const startY = source.posY + Math.min(92, sh * 0.35);
  const endX = forward ? target.posX : target.posX + tw;
  const endY = target.posY + Math.min(92, th * 0.35);

  const dx = Math.abs(endX - startX);
  const curveOffset = Math.max(56, Math.min(180, dx * 0.45));
  const c1x = forward ? startX + curveOffset : startX - curveOffset;
  const c2x = forward ? endX - curveOffset : endX + curveOffset;

  const d = `M ${startX} ${startY} C ${c1x} ${startY}, ${c2x} ${endY}, ${endX} ${endY}`;
  // Cubic bezier midpoint at t = 0.5
  const midX = 0.125 * startX + 0.375 * c1x + 0.375 * c2x + 0.125 * endX;
  const midY = 0.125 * startY + 0.375 * startY + 0.375 * endY + 0.125 * endY;
  return { d, midX, midY, startX, startY, endX, endY };
}

export function renderFlowPromptTemplate(
  template: string,
  ctx: {
    sourceTitle: string;
    branchName: string;
    outputText: string;
    changedFiles: string[];
  }
): string {
  const base = (template || '').trim() || DEFAULT_FLOW_PROMPT_TEMPLATE;
  const filesStr = ctx.changedFiles.length > 0 ? ctx.changedFiles.slice(0, 30).join(', ') : '(none reported)';
  const safeOutput = ctx.outputText.trim().slice(-6000) || '(no output text)';
  return base
    .replaceAll('{{source}}', ctx.sourceTitle || 'Previous agent')
    .replaceAll('{{branch}}', ctx.branchName || 'default')
    .replaceAll('{{files}}', filesStr)
    .replaceAll('{{output}}', safeOutput)
    .slice(0, 14_000);
}

export function canAddFlowEdge(
  existingEdges: Array<{ sourceNodeId: string; targetNodeId: string }>,
  sourceNodeId: string,
  targetNodeId: string
): { ok: true } | { ok: false; error: string } {
  if (!sourceNodeId || !targetNodeId) {
    return { ok: false, error: 'Source and target nodes are required.' };
  }
  if (sourceNodeId === targetNodeId) {
    return { ok: false, error: 'Cannot connect an agent node to itself.' };
  }
  if (existingEdges.some((e) => e.sourceNodeId === sourceNodeId && e.targetNodeId === targetNodeId)) {
    return { ok: false, error: 'That flow arrow already exists.' };
  }
  return { ok: true };
}

export function shouldTriggerDownstreamFlow(flowDepth: number, maxDepth = MAX_FLOW_DEPTH): boolean {
  return Number.isFinite(flowDepth) && flowDepth < maxDepth;
}

export function buildNodeTurnContext(params: {
  boardMemory: string;
  nodeNotes: string;
  previousTurns: Array<{ turnIndex: number; prompt: string; outputText: string; changedFiles: string[]; status: CanvasTurnStatus }>;
  maxChars?: number;
}): string {
  const maxChars = params.maxChars ?? 7500;
  const sections: string[] = [];

  const mem = params.boardMemory.trim();
  if (mem) {
    sections.push(`Project memory & rules:\n${mem.slice(0, 2200)}`);
  }
  const notes = params.nodeNotes.trim();
  if (notes) {
    sections.push(`Agent lane instructions:\n${notes.slice(0, 1200)}`);
  }

  const activeTurns = params.previousTurns
    .filter((t) => t.status === 'completed' || t.status === 'failed')
    .slice(-5);

  if (activeTurns.length > 0) {
    const historyLines = activeTurns.map((t) => {
      const files = t.changedFiles.length > 0 ? `\nFiles: ${t.changedFiles.slice(0, 12).join(', ')}` : '';
      const out = t.outputText.trim().slice(-900) || '(empty)';
      return `Turn ${t.turnIndex}\nUser: ${t.prompt.trim().slice(0, 450)}\nAssistant: ${out}${files}`;
    });
    sections.push(`Previous turns in this persistent session:\n${historyLines.join('\n\n')}`);
  }

  const combined = sections.join('\n\n---\n\n');
  if (combined.length <= maxChars) return combined;
  return combined.slice(-maxChars);
}

export function validateCanvasScheduleInput(input: {
  mode: string;
  prompt: string;
  cronExpr?: string;
  runAt?: string;
  now?: Date;
}):
  | { ok: true; mode: CanvasScheduleMode; prompt: string; cronExpr: string; runAt: string | null; nextRunAt: string }
  | { ok: false; error: string } {
  const prompt = String(input.prompt || '').trim();
  if (!prompt || prompt.length > 8000) {
    return { ok: false, error: 'Prompt is required (max 8,000 characters).' };
  }
  const now = input.now ?? new Date();

  if (input.mode === 'once') {
    const rawRunAt = String(input.runAt || '').trim();
    const parsedMs = Date.parse(rawRunAt);
    if (!rawRunAt || !Number.isFinite(parsedMs)) {
      return { ok: false, error: 'Choose a valid future date and time.' };
    }
    if (parsedMs < now.getTime() - 60_000) {
      return { ok: false, error: 'Scheduled time must be in the future.' };
    }
    const iso = new Date(parsedMs).toISOString();
    return {
      ok: true,
      mode: 'once',
      prompt,
      cronExpr: '',
      runAt: iso,
      nextRunAt: iso,
    };
  }

  if (input.mode === 'recurring') {
    const cronCheck = parseCronExpression(input.cronExpr || '');
    if (!cronCheck.ok) {
      return { ok: false, error: cronCheck.error };
    }
    const nextRunAt = computeNextCronRun(cronCheck.schedule.expr, now);
    if (!nextRunAt) {
      return { ok: false, error: 'Cron expression produced no upcoming trigger within 366 days.' };
    }
    return {
      ok: true,
      mode: 'recurring',
      prompt,
      cronExpr: cronCheck.schedule.expr,
      runAt: null,
      nextRunAt,
    };
  }

  return { ok: false, error: 'Schedule mode must be "once" or "recurring".' };
}

export function isValidGitCommitSha(sha: string | null | undefined): boolean {
  return typeof sha === 'string' && /^[0-9a-f]{40}$/i.test(sha.trim());
}
