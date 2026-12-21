import {
  buildDefaultLaneBranch,
  getBridgeAdapterSpec,
  isBridgeAdapterId,
  sanitizeBranchSlug,
  type BridgeAdapterId,
  type BridgeJobRecord,
} from '../src/core/agentBridge';
import {
  DEFAULT_FLOW_PROMPT_TEMPLATE,
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  buildNodeTurnContext,
  canAddFlowEdge,
  isValidGitCommitSha,
  normalizeViewport,
  renderFlowPromptTemplate,
  shouldTriggerDownstreamFlow,
  validateCanvasScheduleInput,
  type CanvasBoardRecord,
  type CanvasEdgeRecord,
  type CanvasNodeRecord,
  type CanvasScheduleRecord,
  type CanvasTurnRecord,
  type CanvasTurnStatus,
  type CanvasViewport,
} from '../src/core/canvasFlow';
import { computeNextCronRun } from '../src/core/scheduler';
import { redactSecrets } from '../src/core/security';
import { createBridgeJobs, registerBridgeJobUpdateListener } from './bridgeHost';
import { newId } from './crypto';
import { getDb, recordAudit, safeJsonParse } from './db';
import { getRevisionFiles } from './runner';

const activeScheduleIds = new Set<string>();
let listenerRegistered = false;

function mapBoardRow(row: Record<string, unknown>): CanvasBoardRecord {
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    projectId: row.project_id ? String(row.project_id) : null,
    name: String(row.name),
    viewport: normalizeViewport(safeJsonParse<unknown>(String(row.viewport_json || '{}'), {})),
    focusNodeId: row.focus_node_id ? String(row.focus_node_id) : null,
    memoryMarkdown: String(row.memory_markdown || ''),
    createdBy: String(row.created_by),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapTurnRow(row: Record<string, unknown>): CanvasTurnRecord {
  return {
    id: String(row.id),
    nodeId: String(row.node_id),
    boardId: String(row.board_id),
    workspaceId: String(row.workspace_id),
    turnIndex: Number(row.turn_index || 1),
    prompt: String(row.prompt || ''),
    outputText: String(row.output_text || ''),
    changedFiles: safeJsonParse<string[]>(String(row.changed_files_json || '[]'), [])
      .filter((f): f is string => typeof f === 'string')
      .slice(0, 100),
    diffText: String(row.diff_text || ''),
    checkpointRef: row.checkpoint_ref ? String(row.checkpoint_ref) : null,
    jobId: row.job_id ? String(row.job_id) : null,
    flowDepth: Number(row.flow_depth || 0),
    status: String(row.status || 'queued') as CanvasTurnStatus,
    errorMessage: row.error_message ? String(row.error_message) : null,
    createdBy: String(row.created_by),
    createdAt: String(row.created_at),
    finishedAt: row.finished_at ? String(row.finished_at) : null,
  };
}

function mapNodeRow(row: Record<string, unknown>, turns: CanvasTurnRecord[] = []): CanvasNodeRecord {
  const rawAdapter = String(row.adapter_id || 'claude_code');
  const adapterId: BridgeAdapterId = isBridgeAdapterId(rawAdapter) ? rawAdapter : 'claude_code';
  return {
    id: String(row.id),
    boardId: String(row.board_id),
    workspaceId: String(row.workspace_id),
    projectId: row.project_id ? String(row.project_id) : null,
    adapterId,
    title: String(row.title || getBridgeAdapterSpec(adapterId).shortLabel),
    branchName: String(row.branch_name || ''),
    modelName: String(row.model_name || ''),
    posX: Number.isFinite(Number(row.pos_x)) ? Number(row.pos_x) : 80,
    posY: Number.isFinite(Number(row.pos_y)) ? Number(row.pos_y) : 80,
    width: Number.isFinite(Number(row.width)) ? Number(row.width) : DEFAULT_NODE_WIDTH,
    height: Number.isFinite(Number(row.height)) ? Number(row.height) : DEFAULT_NODE_HEIGHT,
    systemNotes: String(row.system_notes || ''),
    sessionRef: String(row.session_ref || ''),
    autoForwardEnabled: Boolean(row.auto_forward_enabled),
    status: String(row.status || 'idle') as CanvasNodeRecord['status'],
    createdBy: String(row.created_by),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    turns,
  };
}

function mapEdgeRow(row: Record<string, unknown>): CanvasEdgeRecord {
  return {
    id: String(row.id),
    boardId: String(row.board_id),
    workspaceId: String(row.workspace_id),
    sourceNodeId: String(row.source_node_id),
    targetNodeId: String(row.target_node_id),
    promptTemplate: String(row.prompt_template || DEFAULT_FLOW_PROMPT_TEMPLATE),
    enabled: Boolean(row.enabled),
    createdAt: String(row.created_at),
  };
}

function mapScheduleRow(row: Record<string, unknown>): CanvasScheduleRecord {
  return {
    id: String(row.id),
    boardId: String(row.board_id),
    nodeId: String(row.node_id),
    workspaceId: String(row.workspace_id),
    prompt: String(row.prompt || ''),
    mode: String(row.mode || 'once') === 'recurring' ? 'recurring' : 'once',
    cronExpr: String(row.cron_expr || ''),
    runAt: row.run_at ? String(row.run_at) : null,
    enabled: Boolean(row.enabled),
    lastRunAt: row.last_run_at ? String(row.last_run_at) : null,
    nextRunAt: row.next_run_at ? String(row.next_run_at) : null,
    lastStatus: String(row.last_status || 'scheduled'),
    createdBy: String(row.created_by),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function readProjectRulesExcerpt(projectId: string | null): string {
  if (!projectId) return '';
  try {
    const db = getDb();
    const proj = db
      .prepare('SELECT active_revision_id FROM projects WHERE id = ?')
      .get(projectId) as { active_revision_id: string | null } | undefined;
    if (!proj?.active_revision_id) return '';
    const files = getRevisionFiles(proj.active_revision_id);
    const ruleCandidates = new Set(['AGENTS.md', 'CLAUDE.md', '.cursorrules']);
    const parts: string[] = [];
    for (const file of files) {
      if (!file.isBinary && ruleCandidates.has(file.path) && file.content.trim()) {
        parts.push(`[${file.path}]\n${file.content.trim().slice(0, 1200)}`);
      }
    }
    return parts.join('\n\n');
  } catch {
    return '';
  }
}

export function listCanvasBoards(workspaceId: string, projectId?: string | null): CanvasBoardRecord[] {
  const db = getDb();
  const rows = projectId
    ? (db
        .prepare('SELECT * FROM canvas_boards WHERE workspace_id = ? AND project_id = ? ORDER BY updated_at DESC LIMIT 40')
        .all(workspaceId, projectId) as Array<Record<string, unknown>>)
    : (db
        .prepare('SELECT * FROM canvas_boards WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT 40')
        .all(workspaceId) as Array<Record<string, unknown>>);
  return rows.map(mapBoardRow);
}

export function createCanvasBoard(params: {
  workspaceId: string;
  userId: string;
  name: string;
  projectId?: string | null;
  memoryMarkdown?: string;
}): CanvasBoardRecord {
  const db = getDb();
  const id = newId('brd');
  const now = new Date().toISOString();
  const cleanName = String(params.name || 'Workspace Canvas').trim().slice(0, 80) || 'Workspace Canvas';
  const projectId = params.projectId?.trim() || null;

  if (projectId) {
    const exists = db
      .prepare('SELECT id FROM projects WHERE id = ? AND workspace_id = ?')
      .get(projectId, params.workspaceId);
    if (!exists) throw new Error('Selected project was not found in this workspace.');
  }

  const memory = redactSecrets(String(params.memoryMarkdown || '').trim()).slice(0, 12_000);
  db.prepare(
    `INSERT INTO canvas_boards (id, workspace_id, project_id, name, viewport_json, focus_node_id, memory_markdown, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`
  ).run(id, params.workspaceId, projectId, cleanName, JSON.stringify({ x: 40, y: 40, zoom: 1 }), memory, params.userId, now, now);

  recordAudit({
    workspaceId: params.workspaceId,
    actorId: params.userId,
    action: 'canvas.board_created',
    targetType: 'canvas_board',
    targetId: id,
    metadata: { name: cleanName },
  });

  const row = db.prepare('SELECT * FROM canvas_boards WHERE id = ?').get(id) as Record<string, unknown>;
  return mapBoardRow(row);
}

export function ensureDefaultCanvasBoard(workspaceId: string, userId: string): CanvasBoardRecord {
  const existing = listCanvasBoards(workspaceId);
  if (existing.length > 0) return existing[0];
  return createCanvasBoard({
    workspaceId,
    userId,
    name: 'Primary Canvas',
    memoryMarkdown: '',
  });
}

export function getCanvasBoardState(workspaceId: string, boardId: string): {
  board: CanvasBoardRecord;
  nodes: CanvasNodeRecord[];
  edges: CanvasEdgeRecord[];
  schedules: CanvasScheduleRecord[];
  projectRulesPreview: string;
} | null {
  const db = getDb();
  const boardRow = db
    .prepare('SELECT * FROM canvas_boards WHERE id = ? AND workspace_id = ?')
    .get(boardId, workspaceId) as Record<string, unknown> | undefined;
  if (!boardRow) return null;

  const board = mapBoardRow(boardRow);
  const nodeRows = db
    .prepare('SELECT * FROM canvas_nodes WHERE board_id = ? AND workspace_id = ? ORDER BY created_at ASC')
    .all(boardId, workspaceId) as Array<Record<string, unknown>>;
  const edgeRows = db
    .prepare('SELECT * FROM canvas_edges WHERE board_id = ? AND workspace_id = ? ORDER BY created_at ASC')
    .all(boardId, workspaceId) as Array<Record<string, unknown>>;
  const turnRows = db
    .prepare('SELECT * FROM canvas_turns WHERE board_id = ? AND workspace_id = ? ORDER BY turn_index ASC')
    .all(boardId, workspaceId) as Array<Record<string, unknown>>;
  const scheduleRows = db
    .prepare('SELECT * FROM canvas_schedules WHERE board_id = ? AND workspace_id = ? ORDER BY created_at DESC')
    .all(boardId, workspaceId) as Array<Record<string, unknown>>;

  const turnsByNode = new Map<string, CanvasTurnRecord[]>();
  for (const r of turnRows) {
    const turn = mapTurnRow(r);
    const list = turnsByNode.get(turn.nodeId) ?? [];
    list.push(turn);
    turnsByNode.set(turn.nodeId, list);
  }

  return {
    board,
    nodes: nodeRows.map((r) => mapNodeRow(r, (turnsByNode.get(String(r.id)) ?? []).slice(-30))),
    edges: edgeRows.map(mapEdgeRow),
    schedules: scheduleRows.map(mapScheduleRow),
    projectRulesPreview: readProjectRulesExcerpt(board.projectId),
  };
}

export function updateCanvasBoard(params: {
  workspaceId: string;
  boardId: string;
  name?: string;
  projectId?: string | null;
  viewport?: CanvasViewport;
  focusNodeId?: string | null;
  memoryMarkdown?: string;
}): CanvasBoardRecord | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM canvas_boards WHERE id = ? AND workspace_id = ?')
    .get(params.boardId, params.workspaceId) as Record<string, unknown> | undefined;
  if (!row) return null;

  const current = mapBoardRow(row);
  const nextName =
    params.name !== undefined ? String(params.name).trim().slice(0, 80) || current.name : current.name;
  const nextViewport = params.viewport !== undefined ? normalizeViewport(params.viewport) : current.viewport;
  const nextFocus = params.focusNodeId !== undefined ? params.focusNodeId : current.focusNodeId;
  const nextMemory =
    params.memoryMarkdown !== undefined
      ? redactSecrets(String(params.memoryMarkdown)).slice(0, 12_000)
      : current.memoryMarkdown;
  let nextProjectId = current.projectId;
  if (params.projectId !== undefined) {
    const cleaned = params.projectId?.trim() || null;
    if (cleaned) {
      const exists = db
        .prepare('SELECT id FROM projects WHERE id = ? AND workspace_id = ?')
        .get(cleaned, params.workspaceId);
      if (!exists) throw new Error('Selected project not found in this workspace.');
    }
    nextProjectId = cleaned;
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE canvas_boards
     SET name = ?, project_id = ?, viewport_json = ?, focus_node_id = ?, memory_markdown = ?, updated_at = ?
     WHERE id = ? AND workspace_id = ?`
  ).run(nextName, nextProjectId, JSON.stringify(nextViewport), nextFocus, nextMemory, now, params.boardId, params.workspaceId);

  const updated = db.prepare('SELECT * FROM canvas_boards WHERE id = ?').get(params.boardId) as Record<string, unknown>;
  return mapBoardRow(updated);
}

export function deleteCanvasBoard(workspaceId: string, boardId: string): boolean {
  const db = getDb();
  const res = db
    .prepare('DELETE FROM canvas_boards WHERE id = ? AND workspace_id = ?')
    .run(boardId, workspaceId);
  return res.changes > 0;
}

export function createCanvasNode(params: {
  workspaceId: string;
  userId: string;
  boardId: string;
  adapterId: string;
  title?: string;
  branchName?: string;
  modelName?: string;
  posX?: number;
  posY?: number;
  systemNotes?: string;
}): { ok: true; node: CanvasNodeRecord } | { ok: false; error: string } {
  if (!isBridgeAdapterId(params.adapterId)) {
    return { ok: false, error: `Unsupported adapter: ${String(params.adapterId)}` };
  }
  const db = getDb();
  const boardRow = db
    .prepare('SELECT * FROM canvas_boards WHERE id = ? AND workspace_id = ?')
    .get(params.boardId, params.workspaceId) as Record<string, unknown> | undefined;
  if (!boardRow) return { ok: false, error: 'Canvas board not found.' };

  const spec = getBridgeAdapterSpec(params.adapterId);
  const title = String(params.title || spec.shortLabel).trim().slice(0, 60) || spec.shortLabel;
  const branchName = params.branchName?.trim()
    ? sanitizeBranchSlug(params.branchName.trim(), spec.defaultBranchPrefix)
    : buildDefaultLaneBranch(params.adapterId, `${title}-${Date.now().toString(36).slice(-4)}`);
  const modelName = String(params.modelName || '').trim().slice(0, 120);
  const systemNotes = redactSecrets(String(params.systemNotes || '').trim()).slice(0, 4000);
  const existingCount = Number(
    (db.prepare('SELECT COUNT(*) AS cnt FROM canvas_nodes WHERE board_id = ?').get(params.boardId) as { cnt: number }).cnt
  );
  const posX = Number.isFinite(Number(params.posX)) ? Number(params.posX) : 80 + (existingCount % 3) * 410;
  const posY = Number.isFinite(Number(params.posY)) ? Number(params.posY) : 80 + Math.floor(existingCount / 3) * 330;
  const id = newId('cnd');
  const sessionRef = `${id}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO canvas_nodes (
      id, board_id, workspace_id, project_id, adapter_id, title, branch_name, model_name,
      pos_x, pos_y, width, height, system_notes, session_ref, auto_forward_enabled, status,
      created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'idle', ?, ?, ?)`
  ).run(
    id,
    params.boardId,
    params.workspaceId,
    boardRow.project_id ? String(boardRow.project_id) : null,
    params.adapterId,
    title,
    branchName,
    modelName,
    posX,
    posY,
    DEFAULT_NODE_WIDTH,
    DEFAULT_NODE_HEIGHT,
    systemNotes,
    sessionRef,
    params.userId,
    now,
    now
  );

  const row = db.prepare('SELECT * FROM canvas_nodes WHERE id = ?').get(id) as Record<string, unknown>;
  return { ok: true, node: mapNodeRow(row, []) };
}

export function updateCanvasNode(params: {
  workspaceId: string;
  nodeId: string;
  title?: string;
  branchName?: string;
  modelName?: string;
  posX?: number;
  posY?: number;
  systemNotes?: string;
  autoForwardEnabled?: boolean;
}): CanvasNodeRecord | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM canvas_nodes WHERE id = ? AND workspace_id = ?')
    .get(params.nodeId, params.workspaceId) as Record<string, unknown> | undefined;
  if (!row) return null;

  const current = mapNodeRow(row);
  const spec = getBridgeAdapterSpec(current.adapterId);
  const nextTitle =
    params.title !== undefined ? String(params.title).trim().slice(0, 60) || current.title : current.title;
  const nextBranch =
    params.branchName !== undefined
      ? sanitizeBranchSlug(String(params.branchName).trim(), spec.defaultBranchPrefix)
      : current.branchName;
  const nextModel =
    params.modelName !== undefined ? String(params.modelName).trim().slice(0, 120) : current.modelName;
  const nextX = Number.isFinite(Number(params.posX)) ? Number(params.posX) : current.posX;
  const nextY = Number.isFinite(Number(params.posY)) ? Number(params.posY) : current.posY;
  const nextNotes =
    params.systemNotes !== undefined
      ? redactSecrets(String(params.systemNotes)).slice(0, 4000)
      : current.systemNotes;
  const nextAutoForward =
    params.autoForwardEnabled !== undefined ? params.autoForwardEnabled : current.autoForwardEnabled;
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE canvas_nodes
     SET title = ?, branch_name = ?, model_name = ?, pos_x = ?, pos_y = ?, system_notes = ?, auto_forward_enabled = ?, updated_at = ?
     WHERE id = ? AND workspace_id = ?`
  ).run(nextTitle, nextBranch, nextModel, nextX, nextY, nextNotes, nextAutoForward ? 1 : 0, now, params.nodeId, params.workspaceId);

  const updated = db.prepare('SELECT * FROM canvas_nodes WHERE id = ?').get(params.nodeId) as Record<string, unknown>;
  const turns = db
    .prepare('SELECT * FROM canvas_turns WHERE node_id = ? ORDER BY turn_index ASC')
    .all(params.nodeId) as Array<Record<string, unknown>>;
  return mapNodeRow(updated, turns.map(mapTurnRow).slice(-30));
}

export function deleteCanvasNode(workspaceId: string, nodeId: string): boolean {
  const db = getDb();
  const res = db
    .prepare('DELETE FROM canvas_nodes WHERE id = ? AND workspace_id = ?')
    .run(nodeId, workspaceId);
  return res.changes > 0;
}

export function createCanvasEdge(params: {
  workspaceId: string;
  boardId: string;
  sourceNodeId: string;
  targetNodeId: string;
  promptTemplate?: string;
}): { ok: true; edge: CanvasEdgeRecord } | { ok: false; error: string } {
  const db = getDb();
  const existingRows = db
    .prepare('SELECT source_node_id, target_node_id FROM canvas_edges WHERE board_id = ? AND workspace_id = ?')
    .all(params.boardId, params.workspaceId) as Array<{ source_node_id: string; target_node_id: string }>;
  const existing = existingRows.map((r) => ({
    sourceNodeId: String(r.source_node_id),
    targetNodeId: String(r.target_node_id),
  }));
  const check = canAddFlowEdge(existing, params.sourceNodeId, params.targetNodeId);
  if (!check.ok) return check;

  const src = db
    .prepare('SELECT id FROM canvas_nodes WHERE id = ? AND board_id = ? AND workspace_id = ?')
    .get(params.sourceNodeId, params.boardId, params.workspaceId);
  const tgt = db
    .prepare('SELECT id FROM canvas_nodes WHERE id = ? AND board_id = ? AND workspace_id = ?')
    .get(params.targetNodeId, params.boardId, params.workspaceId);
  if (!src || !tgt) {
    return { ok: false, error: 'Source or target agent node not found on this board.' };
  }

  const id = newId('ced');
  const template = redactSecrets(String(params.promptTemplate || '').trim()).slice(0, 4000) || DEFAULT_FLOW_PROMPT_TEMPLATE;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO canvas_edges (id, board_id, workspace_id, source_node_id, target_node_id, prompt_template, enabled, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(id, params.boardId, params.workspaceId, params.sourceNodeId, params.targetNodeId, template, now);

  const row = db.prepare('SELECT * FROM canvas_edges WHERE id = ?').get(id) as Record<string, unknown>;
  return { ok: true, edge: mapEdgeRow(row) };
}

export function updateCanvasEdge(params: {
  workspaceId: string;
  edgeId: string;
  promptTemplate?: string;
  enabled?: boolean;
}): CanvasEdgeRecord | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM canvas_edges WHERE id = ? AND workspace_id = ?')
    .get(params.edgeId, params.workspaceId) as Record<string, unknown> | undefined;
  if (!row) return null;
  const current = mapEdgeRow(row);
  const nextTpl =
    params.promptTemplate !== undefined
      ? redactSecrets(String(params.promptTemplate)).slice(0, 4000) || DEFAULT_FLOW_PROMPT_TEMPLATE
      : current.promptTemplate;
  const nextEnabled = params.enabled !== undefined ? params.enabled : current.enabled;
  db.prepare(
    'UPDATE canvas_edges SET prompt_template = ?, enabled = ? WHERE id = ? AND workspace_id = ?'
  ).run(nextTpl, nextEnabled ? 1 : 0, params.edgeId, params.workspaceId);
  const updated = db.prepare('SELECT * FROM canvas_edges WHERE id = ?').get(params.edgeId) as Record<string, unknown>;
  return mapEdgeRow(updated);
}

export function deleteCanvasEdge(workspaceId: string, edgeId: string): boolean {
  const db = getDb();
  const res = db
    .prepare('DELETE FROM canvas_edges WHERE id = ? AND workspace_id = ?')
    .run(edgeId, workspaceId);
  return res.changes > 0;
}

export function dispatchCanvasNodeTurn(params: {
  workspaceId: string;
  userId: string;
  nodeId: string;
  prompt: string;
  flowDepth?: number;
  parentJobId?: string | null;
}): { ok: true; turn: CanvasTurnRecord; job: BridgeJobRecord } | { ok: false; error: string } {
  const prompt = redactSecrets(String(params.prompt || '').trim()).slice(0, 12_000);
  if (!prompt) return { ok: false, error: 'Prompt is required.' };

  const db = getDb();
  const nodeRow = db
    .prepare('SELECT * FROM canvas_nodes WHERE id = ? AND workspace_id = ?')
    .get(params.nodeId, params.workspaceId) as Record<string, unknown> | undefined;
  if (!nodeRow) return { ok: false, error: 'Agent node not found.' };
  const node = mapNodeRow(nodeRow);

  const boardRow = db
    .prepare('SELECT * FROM canvas_boards WHERE id = ? AND workspace_id = ?')
    .get(node.boardId, params.workspaceId) as Record<string, unknown> | undefined;
  if (!boardRow) return { ok: false, error: 'Canvas board not found.' };
  const board = mapBoardRow(boardRow);

  const prevRows = db
    .prepare('SELECT * FROM canvas_turns WHERE node_id = ? AND workspace_id = ? ORDER BY turn_index ASC')
    .all(node.id, params.workspaceId) as Array<Record<string, unknown>>;
  const prevTurns = prevRows.map(mapTurnRow);
  const nextIndex = prevTurns.length > 0 ? Math.max(...prevTurns.map((t) => t.turnIndex)) + 1 : 1;

  const repoRules = readProjectRulesExcerpt(board.projectId);
  const combinedMemory = [board.memoryMarkdown, repoRules].filter(Boolean).join('\n\n');
  const contextSummary = buildNodeTurnContext({
    boardMemory: combinedMemory,
    nodeNotes: node.systemNotes,
    previousTurns: prevTurns,
  });

  const turnId = newId('ctrn');
  const now = new Date().toISOString();
  const flowDepth = Number.isFinite(params.flowDepth) ? Math.max(0, Math.floor(params.flowDepth!)) : 0;

  db.prepare(
    `INSERT INTO canvas_turns (
      id, node_id, board_id, workspace_id, turn_index, prompt, output_text,
      changed_files_json, diff_text, checkpoint_ref, job_id, flow_depth, status,
      error_message, created_by, created_at, finished_at
    ) VALUES (?, ?, ?, ?, ?, ?, '', '[]', '', NULL, NULL, ?, 'queued', NULL, ?, ?, NULL)`
  ).run(turnId, node.id, board.id, params.workspaceId, nextIndex, prompt, flowDepth, params.userId, now);

  const jobRes = createBridgeJobs({
    workspaceId: params.workspaceId,
    userId: params.userId,
    projectId: board.projectId,
    prompt,
    contextSummary,
    parentJobId: params.parentJobId ?? null,
    nodeId: node.id,
    turnId,
    boardId: board.id,
    jobKind: 'run',
    flowDepth,
    sessionRef: node.sessionRef,
    lanes: [
      {
        adapterId: node.adapterId,
        laneLabel: node.title,
        branchName: node.branchName,
        modelName: node.modelName || undefined,
      },
    ],
  });

  if (!jobRes.ok) {
    db.prepare("UPDATE canvas_turns SET status = 'failed', error_message = ? WHERE id = ?").run(jobRes.error, turnId);
    return jobRes;
  }

  const job = jobRes.jobs[0];
  db.prepare('UPDATE canvas_turns SET job_id = ? WHERE id = ?').run(job.id, turnId);
  db.prepare("UPDATE canvas_nodes SET status = 'queued', updated_at = ? WHERE id = ?").run(now, node.id);

  const turnRow = db.prepare('SELECT * FROM canvas_turns WHERE id = ?').get(turnId) as Record<string, unknown>;
  return { ok: true, turn: mapTurnRow(turnRow), job };
}

export function undoLastCanvasNodeTurn(params: {
  workspaceId: string;
  userId: string;
  nodeId: string;
}): { ok: true; revertedTurn: CanvasTurnRecord; revertJob: BridgeJobRecord | null } | { ok: false; error: string } {
  const db = getDb();
  const nodeRow = db
    .prepare('SELECT * FROM canvas_nodes WHERE id = ? AND workspace_id = ?')
    .get(params.nodeId, params.workspaceId) as Record<string, unknown> | undefined;
  if (!nodeRow) return { ok: false, error: 'Agent node not found.' };
  const node = mapNodeRow(nodeRow);

  const lastRow = db
    .prepare(
      `SELECT * FROM canvas_turns
       WHERE node_id = ? AND workspace_id = ? AND status IN ('completed', 'failed')
       ORDER BY turn_index DESC LIMIT 1`
    )
    .get(node.id, params.workspaceId) as Record<string, unknown> | undefined;
  if (!lastRow) {
    return { ok: false, error: 'No completed turn available to undo.' };
  }
  const lastTurn = mapTurnRow(lastRow);
  const now = new Date().toISOString();

  db.prepare("UPDATE canvas_turns SET status = 'reverted' WHERE id = ? AND workspace_id = ?").run(
    lastTurn.id,
    params.workspaceId
  );

  let revertJob: BridgeJobRecord | null = null;
  if (isValidGitCommitSha(lastTurn.checkpointRef)) {
    const res = createBridgeJobs({
      workspaceId: params.workspaceId,
      userId: params.userId,
      projectId: node.projectId,
      prompt: `Revert isolated worktree to checkpoint ${lastTurn.checkpointRef}`,
      nodeId: node.id,
      turnId: lastTurn.id,
      boardId: node.boardId,
      jobKind: 'revert_checkpoint',
      checkpointRef: lastTurn.checkpointRef,
      sessionRef: node.sessionRef,
      lanes: [
        {
          adapterId: node.adapterId,
          laneLabel: `${node.title} (undo)`,
          branchName: node.branchName,
        },
      ],
    });
    if (res.ok) revertJob = res.jobs[0];
  }

  db.prepare("UPDATE canvas_nodes SET status = 'idle', updated_at = ? WHERE id = ?").run(now, node.id);
  const updatedTurn = db.prepare('SELECT * FROM canvas_turns WHERE id = ?').get(lastTurn.id) as Record<string, unknown>;
  return { ok: true, revertedTurn: mapTurnRow(updatedTurn), revertJob };
}

export function createCanvasSchedule(params: {
  workspaceId: string;
  userId: string;
  boardId: string;
  nodeId: string;
  mode: string;
  prompt: string;
  cronExpr?: string;
  runAt?: string;
}): { ok: true; schedule: CanvasScheduleRecord } | { ok: false; error: string } {
  const db = getDb();
  const nodeRow = db
    .prepare('SELECT id, board_id FROM canvas_nodes WHERE id = ? AND board_id = ? AND workspace_id = ?')
    .get(params.nodeId, params.boardId, params.workspaceId);
  if (!nodeRow) return { ok: false, error: 'Target agent node not found on this board.' };

  const validated = validateCanvasScheduleInput({
    mode: params.mode,
    prompt: params.prompt,
    cronExpr: params.cronExpr,
    runAt: params.runAt,
  });
  if (!validated.ok) return validated;

  const id = newId('csch');
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO canvas_schedules (
      id, board_id, node_id, workspace_id, prompt, mode, cron_expr, run_at,
      enabled, last_run_at, next_run_at, last_status, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, 'scheduled', ?, ?, ?)`
  ).run(
    id,
    params.boardId,
    params.nodeId,
    params.workspaceId,
    redactSecrets(validated.prompt),
    validated.mode,
    validated.cronExpr,
    validated.runAt,
    validated.nextRunAt,
    params.userId,
    now,
    now
  );

  const row = db.prepare('SELECT * FROM canvas_schedules WHERE id = ?').get(id) as Record<string, unknown>;
  return { ok: true, schedule: mapScheduleRow(row) };
}

export function updateCanvasSchedule(params: {
  workspaceId: string;
  scheduleId: string;
  enabled?: boolean;
}): CanvasScheduleRecord | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM canvas_schedules WHERE id = ? AND workspace_id = ?')
    .get(params.scheduleId, params.workspaceId) as Record<string, unknown> | undefined;
  if (!row) return null;
  const current = mapScheduleRow(row);
  const nextEnabled = params.enabled !== undefined ? params.enabled : current.enabled;
  const now = new Date().toISOString();
  let nextRunAt = current.nextRunAt;
  if (nextEnabled && current.mode === 'recurring') {
    nextRunAt = computeNextCronRun(current.cronExpr, new Date()) ?? current.nextRunAt;
  }
  db.prepare(
    'UPDATE canvas_schedules SET enabled = ?, next_run_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?'
  ).run(nextEnabled ? 1 : 0, nextEnabled ? nextRunAt : null, now, params.scheduleId, params.workspaceId);
  const updated = db.prepare('SELECT * FROM canvas_schedules WHERE id = ?').get(params.scheduleId) as Record<string, unknown>;
  return mapScheduleRow(updated);
}

export function deleteCanvasSchedule(workspaceId: string, scheduleId: string): boolean {
  const db = getDb();
  const res = db
    .prepare('DELETE FROM canvas_schedules WHERE id = ? AND workspace_id = ?')
    .run(scheduleId, workspaceId);
  return res.changes > 0;
}

export function pollDueCanvasSchedules(): void {
  const db = getDb();
  const now = new Date();
  const nowIso = now.toISOString();
  const dueRows = db
    .prepare(
      `SELECT * FROM canvas_schedules
       WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?
       ORDER BY next_run_at ASC LIMIT 8`
    )
    .all(nowIso) as Array<Record<string, unknown>>;

  for (const row of dueRows) {
    const sched = mapScheduleRow(row);
    if (activeScheduleIds.has(sched.id)) continue;
    activeScheduleIds.add(sched.id);
    try {
      const dispatched = dispatchCanvasNodeTurn({
        workspaceId: sched.workspaceId,
        userId: sched.createdBy,
        nodeId: sched.nodeId,
        prompt: sched.prompt,
        flowDepth: 0,
      });
      const nextRunAt =
        sched.mode === 'recurring' ? computeNextCronRun(sched.cronExpr, now) : null;
      const nextEnabled = sched.mode === 'recurring' && Boolean(nextRunAt) ? 1 : 0;
      db.prepare(
        `UPDATE canvas_schedules
         SET enabled = ?, last_run_at = ?, next_run_at = ?, last_status = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        nextEnabled,
        nowIso,
        nextRunAt,
        dispatched.ok ? 'dispatched' : `failed: ${dispatched.error.slice(0, 120)}`,
        nowIso,
        sched.id
      );
    } finally {
      activeScheduleIds.delete(sched.id);
    }
  }
}

function handleBridgeJobUpdatedForCanvas(job: BridgeJobRecord): void {
  if (!job.nodeId || !job.turnId) return;
  if (job.jobKind === 'revert_checkpoint') return;

  const db = getDb();
  const existingTurn = db
    .prepare('SELECT id, status FROM canvas_turns WHERE id = ? AND workspace_id = ?')
    .get(job.turnId, job.workspaceId) as { id: string; status: string } | undefined;
  if (!existingTurn || existingTurn.status === 'reverted') return;

  const now = new Date().toISOString();
  const mappedTurnStatus: CanvasTurnStatus =
    job.status === 'completed'
      ? 'completed'
      : job.status === 'failed'
      ? 'failed'
      : job.status === 'cancelled'
      ? 'cancelled'
      : job.status === 'running' || job.status === 'claimed'
      ? 'running'
      : 'queued';

  db.prepare(
    `UPDATE canvas_turns
     SET output_text = ?, changed_files_json = ?, diff_text = ?,
         checkpoint_ref = COALESCE(?, checkpoint_ref),
         status = ?, error_message = ?,
         finished_at = CASE WHEN ? IN ('completed', 'failed', 'cancelled') THEN COALESCE(finished_at, ?) ELSE finished_at END
     WHERE id = ? AND workspace_id = ?`
  ).run(
    job.outputText,
    JSON.stringify(job.changedFiles),
    job.diffText,
    job.checkpointRef,
    mappedTurnStatus,
    job.errorMessage,
    mappedTurnStatus,
    now,
    job.turnId,
    job.workspaceId
  );

  const nodeStatus: CanvasNodeRecord['status'] =
    mappedTurnStatus === 'running'
      ? 'running'
      : mappedTurnStatus === 'queued'
      ? 'queued'
      : mappedTurnStatus === 'failed'
      ? 'failed'
      : 'completed';

  db.prepare(
    `UPDATE canvas_nodes
     SET status = ?,
         session_ref = CASE WHEN ? != '' THEN ? ELSE session_ref END,
         updated_at = ?
     WHERE id = ? AND workspace_id = ?`
  ).run(nodeStatus, job.sessionRef, job.sessionRef, now, job.nodeId, job.workspaceId);

  // Trigger directional Flows only when a turn actually transitions into completed
  if (mappedTurnStatus === 'completed' && existingTurn.status !== 'completed') {
    if (!shouldTriggerDownstreamFlow(job.flowDepth)) return;
    const sourceRow = db
      .prepare('SELECT * FROM canvas_nodes WHERE id = ? AND workspace_id = ?')
      .get(job.nodeId, job.workspaceId) as Record<string, unknown> | undefined;
    if (!sourceRow) return;
    const sourceNode = mapNodeRow(sourceRow);
    if (!sourceNode.autoForwardEnabled) return;

    const outgoingRows = db
      .prepare(
        `SELECT * FROM canvas_edges
         WHERE board_id = ? AND source_node_id = ? AND workspace_id = ? AND enabled = 1`
      )
      .all(sourceNode.boardId, sourceNode.id, job.workspaceId) as Array<Record<string, unknown>>;

    for (const edgeRow of outgoingRows) {
      const edge = mapEdgeRow(edgeRow);
      const renderedPrompt = renderFlowPromptTemplate(edge.promptTemplate, {
        sourceTitle: sourceNode.title,
        branchName: sourceNode.branchName,
        outputText: job.outputText,
        changedFiles: job.changedFiles,
      });
      dispatchCanvasNodeTurn({
        workspaceId: job.workspaceId,
        userId: job.createdBy,
        nodeId: edge.targetNodeId,
        prompt: renderedPrompt,
        flowDepth: job.flowDepth + 1,
        parentJobId: job.id,
      });
    }
  }
}

export function initCanvasFlowEngine(): void {
  if (listenerRegistered) return;
  listenerRegistered = true;
  registerBridgeJobUpdateListener(handleBridgeJobUpdatedForCanvas);
}
