import {
  BRIDGE_ADAPTER_SPECS,
  buildDefaultLaneBranch,
  buildHandoffSummary,
  canTransitionBridgeJobStatus,
  computeWorkerOnlineStatus,
  isBridgeAdapterId,
  sanitizeAdapterList,
  sanitizeBranchSlug,
  type BridgeAdapterId,
  type BridgeJobRecord,
  type BridgeJobStatus,
  type BridgeWorkerSummary,
} from '../src/core/agentBridge';
import { redactSecrets } from '../src/core/security';
import { newId } from './crypto';
import { getDb, recordAudit, safeJsonParse } from './db';

const MAX_OUTPUT_CHARS = 120_000;
const MAX_PROMPT_CHARS = 16_000;
const MAX_DIFF_CHARS = 24_000;

type JobUpdateListener = (job: BridgeJobRecord) => void;
const jobUpdateListeners = new Set<JobUpdateListener>();

export function registerBridgeJobUpdateListener(listener: JobUpdateListener): () => void {
  jobUpdateListeners.add(listener);
  return () => jobUpdateListeners.delete(listener);
}

function notifyJobListeners(job: BridgeJobRecord): void {
  for (const listener of jobUpdateListeners) {
    try {
      listener(job);
    } catch (err) {
      console.error('[bridgeHost] job listener error:', err instanceof Error ? err.message : err);
    }
  }
}

function mapWorkerRow(row: Record<string, unknown>, nowMs = Date.now()): BridgeWorkerSummary {
  const lastSeenAt = String(row.last_seen_at || '');
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    ownerId: String(row.owner_id),
    name: String(row.name),
    hostname: String(row.hostname || ''),
    platform: String(row.platform || ''),
    adapters: sanitizeAdapterList(safeJsonParse<unknown>(String(row.adapters_json || '[]'), [])),
    status: computeWorkerOnlineStatus(lastSeenAt, nowMs),
    lastSeenAt,
    createdAt: String(row.created_at),
  };
}

function mapJobRow(row: Record<string, unknown>): BridgeJobRecord {
  const rawAdapter = String(row.adapter_id || 'claude_code');
  const adapterId: BridgeAdapterId = isBridgeAdapterId(rawAdapter) ? rawAdapter : 'claude_code';
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    projectId: row.project_id ? String(row.project_id) : null,
    workerId: row.worker_id ? String(row.worker_id) : null,
    adapterId,
    laneLabel: String(row.lane_label || adapterId),
    branchName: String(row.branch_name || ''),
    prompt: String(row.prompt || ''),
    contextSummary: String(row.context_summary || ''),
    modelName: String(row.model_name || ''),
    status: String(row.status || 'queued') as BridgeJobStatus,
    outputText: String(row.output_text || ''),
    errorMessage: row.error_message ? String(row.error_message) : null,
    changedFiles: safeJsonParse<string[]>(String(row.changed_files_json || '[]'), [])
      .filter((f): f is string => typeof f === 'string')
      .slice(0, 100),
    parentJobId: row.parent_job_id ? String(row.parent_job_id) : null,
    nodeId: row.node_id ? String(row.node_id) : null,
    turnId: row.turn_id ? String(row.turn_id) : null,
    boardId: row.board_id ? String(row.board_id) : null,
    jobKind: String(row.job_kind || 'run') === 'revert_checkpoint' ? 'revert_checkpoint' : 'run',
    checkpointRef: row.checkpoint_ref ? String(row.checkpoint_ref) : null,
    diffText: String(row.diff_text || ''),
    flowDepth: Number.isFinite(Number(row.flow_depth)) ? Number(row.flow_depth) : 0,
    sessionRef: String(row.session_ref || ''),
    createdBy: String(row.created_by),
    claimedAt: row.claimed_at ? String(row.claimed_at) : null,
    finishedAt: row.finished_at ? String(row.finished_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function getBridgeStatus(params: { workspaceId: string; projectId?: string | null }) {
  const db = getDb();
  const nowMs = Date.now();
  const workerRows = db
    .prepare('SELECT * FROM bridge_workers WHERE workspace_id = ? ORDER BY last_seen_at DESC LIMIT 50')
    .all(params.workspaceId) as Array<Record<string, unknown>>;

  const jobRows = params.projectId
    ? (db
        .prepare(
          'SELECT * FROM bridge_jobs WHERE workspace_id = ? AND project_id = ? ORDER BY created_at DESC LIMIT 60'
        )
        .all(params.workspaceId, params.projectId) as Array<Record<string, unknown>>)
    : (db
        .prepare('SELECT * FROM bridge_jobs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 60')
        .all(params.workspaceId) as Array<Record<string, unknown>>);

  return {
    adapters: BRIDGE_ADAPTER_SPECS,
    workers: workerRows.map((r) => mapWorkerRow(r, nowMs)),
    jobs: jobRows.map(mapJobRow),
  };
}

export function upsertBridgeWorkerHeartbeat(params: {
  workspaceId: string;
  ownerId: string;
  workerId?: string;
  name: string;
  hostname?: string;
  platform?: string;
  adapters: unknown;
}): BridgeWorkerSummary {
  const db = getDb();
  const adapters = sanitizeAdapterList(params.adapters);
  const now = new Date().toISOString();
  const cleanName = String(params.name || 'Local Workstation').trim().slice(0, 80) || 'Local Workstation';
  const cleanHost = String(params.hostname || '').trim().slice(0, 120);
  const cleanPlatform = String(params.platform || '').trim().slice(0, 80);

  const requestedId = String(params.workerId || '').trim();
  const existing = requestedId
    ? (db
        .prepare('SELECT * FROM bridge_workers WHERE id = ? AND workspace_id = ?')
        .get(requestedId, params.workspaceId) as Record<string, unknown> | undefined)
    : undefined;

  if (existing) {
    if (String(existing.owner_id) !== params.ownerId) {
      throw new Error('Cannot update a bridge worker owned by another user.');
    }
    db.prepare(
      `UPDATE bridge_workers
       SET name = ?, hostname = ?, platform = ?, adapters_json = ?, status = 'online', last_seen_at = ?
       WHERE id = ? AND workspace_id = ?`
    ).run(cleanName, cleanHost, cleanPlatform, JSON.stringify(adapters), now, String(existing.id), params.workspaceId);

    const updated = db
      .prepare('SELECT * FROM bridge_workers WHERE id = ?')
      .get(String(existing.id)) as Record<string, unknown>;
    return mapWorkerRow(updated);
  }

  const id = newId('wrk');
  db.prepare(
    `INSERT INTO bridge_workers (
      id, workspace_id, owner_id, name, hostname, platform, adapters_json, status, last_seen_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'online', ?, ?)`
  ).run(id, params.workspaceId, params.ownerId, cleanName, cleanHost, cleanPlatform, JSON.stringify(adapters), now, now);

  recordAudit({
    workspaceId: params.workspaceId,
    actorId: params.ownerId,
    action: 'bridge.worker_registered',
    targetType: 'bridge_worker',
    targetId: id,
    metadata: { name: cleanName, adapters },
  });

  const row = db.prepare('SELECT * FROM bridge_workers WHERE id = ?').get(id) as Record<string, unknown>;
  return mapWorkerRow(row);
}

export function createBridgeJobs(params: {
  workspaceId: string;
  userId: string;
  projectId?: string | null;
  prompt: string;
  contextSummary?: string;
  parentJobId?: string | null;
  nodeId?: string | null;
  turnId?: string | null;
  boardId?: string | null;
  jobKind?: 'run' | 'revert_checkpoint';
  checkpointRef?: string | null;
  flowDepth?: number;
  sessionRef?: string;
  lanes: Array<{
    adapterId: string;
    laneLabel?: string;
    branchName?: string;
    modelName?: string;
  }>;
}): { ok: true; jobs: BridgeJobRecord[] } | { ok: false; error: string } {
  const prompt = redactSecrets(String(params.prompt || '').trim()).slice(0, MAX_PROMPT_CHARS);
  if (!prompt) {
    return { ok: false, error: 'Task prompt is required.' };
  }
  if (!Array.isArray(params.lanes) || params.lanes.length === 0) {
    return { ok: false, error: 'Select at least one agent lane.' };
  }
  if (params.lanes.length > 6) {
    return { ok: false, error: 'Dispatch up to 6 lanes per batch.' };
  }

  const db = getDb();
  const projectId = params.projectId?.trim() || null;
  if (projectId) {
    const projectExists = db
      .prepare('SELECT id FROM projects WHERE id = ? AND workspace_id = ?')
      .get(projectId, params.workspaceId);
    if (!projectExists) {
      return { ok: false, error: 'Selected project was not found in this workspace.' };
    }
  }

  const contextSummary = redactSecrets(String(params.contextSummary || '').trim()).slice(0, 8000);
  const parentJobId = params.parentJobId?.trim() || null;
  const now = new Date().toISOString();
  const created: BridgeJobRecord[] = [];

  for (const lane of params.lanes) {
    if (!isBridgeAdapterId(lane.adapterId)) {
      return { ok: false, error: `Unsupported agent adapter: ${String(lane.adapterId)}` };
    }
    const spec = BRIDGE_ADAPTER_SPECS.find((s) => s.id === lane.adapterId)!;
    const laneLabel = String(lane.laneLabel || spec.name).trim().slice(0, 60) || spec.name;
    const branchName = lane.branchName?.trim()
      ? sanitizeBranchSlug(lane.branchName.trim(), spec.defaultBranchPrefix)
      : buildDefaultLaneBranch(lane.adapterId, `${laneLabel}-${Date.now().toString(36).slice(-4)}`);
    const modelName = String(lane.modelName || '').trim().slice(0, 120);
    const id = newId('brj');

    db.prepare(
      `INSERT INTO bridge_jobs (
        id, workspace_id, project_id, worker_id, adapter_id, lane_label, branch_name,
        prompt, context_summary, model_name, status, output_text, error_message,
        changed_files_json, parent_job_id, node_id, turn_id, board_id, job_kind,
        checkpoint_ref, diff_text, flow_depth, session_ref, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 'queued', '', NULL, '[]', ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?)`
    ).run(
      id,
      params.workspaceId,
      projectId,
      lane.adapterId,
      laneLabel,
      branchName,
      prompt,
      contextSummary,
      modelName,
      parentJobId,
      params.nodeId ?? null,
      params.turnId ?? null,
      params.boardId ?? null,
      params.jobKind === 'revert_checkpoint' ? 'revert_checkpoint' : 'run',
      params.checkpointRef ?? null,
      Number.isFinite(params.flowDepth) ? Math.max(0, Math.floor(params.flowDepth!)) : 0,
      String(params.sessionRef || '').trim().slice(0, 128),
      params.userId,
      now,
      now
    );

    const row = db.prepare('SELECT * FROM bridge_jobs WHERE id = ?').get(id) as Record<string, unknown>;
    created.push(mapJobRow(row));
  }

  recordAudit({
    workspaceId: params.workspaceId,
    actorId: params.userId,
    action: 'bridge.jobs_dispatched',
    targetType: 'project',
    targetId: projectId || params.workspaceId,
    metadata: { count: created.length, adapters: created.map((j) => j.adapterId) },
  });

  return { ok: true, jobs: created };
}

export function claimNextBridgeJob(params: {
  workspaceId: string;
  workerId: string;
  adapters: unknown;
}): BridgeJobRecord | null {
  const db = getDb();
  const worker = db
    .prepare('SELECT id FROM bridge_workers WHERE id = ? AND workspace_id = ?')
    .get(params.workerId, params.workspaceId) as { id: string } | undefined;
  if (!worker) return null;

  const adapters = sanitizeAdapterList(params.adapters);
  if (adapters.length === 0) return null;

  const placeholders = adapters.map(() => '?').join(',');
  const candidate = db
    .prepare(
      `SELECT * FROM bridge_jobs
       WHERE workspace_id = ? AND status = 'queued' AND adapter_id IN (${placeholders})
       ORDER BY created_at ASC
       LIMIT 1`
    )
    .get(params.workspaceId, ...adapters) as Record<string, unknown> | undefined;

  if (!candidate) return null;

  const now = new Date().toISOString();
  const result = db
    .prepare(
      `UPDATE bridge_jobs
       SET worker_id = ?, status = 'claimed', claimed_at = ?, updated_at = ?
       WHERE id = ? AND workspace_id = ? AND status = 'queued'`
    )
    .run(params.workerId, now, now, String(candidate.id), params.workspaceId);

  if (result.changes === 0) return null;

  const claimed = db
    .prepare('SELECT * FROM bridge_jobs WHERE id = ?')
    .get(String(candidate.id)) as Record<string, unknown>;
  return mapJobRow(claimed);
}

export function updateBridgeJobProgress(params: {
  workspaceId: string;
  jobId: string;
  workerId: string;
  status?: BridgeJobStatus;
  outputAppend?: string;
  outputText?: string;
  errorMessage?: string | null;
  changedFiles?: unknown;
  diffText?: string;
  checkpointRef?: string | null;
  sessionRef?: string;
}): { ok: true; job: BridgeJobRecord } | { ok: false; error: string } {
  const db = getDb();
  const existingRow = db
    .prepare('SELECT * FROM bridge_jobs WHERE id = ? AND workspace_id = ?')
    .get(params.jobId, params.workspaceId) as Record<string, unknown> | undefined;
  if (!existingRow) {
    return { ok: false, error: 'Bridge job not found.' };
  }
  const existing = mapJobRow(existingRow);
  if (existing.workerId && existing.workerId !== params.workerId) {
    return { ok: false, error: 'Job is claimed by a different worker.' };
  }

  let nextStatus: BridgeJobStatus = existing.status;
  if (params.status && params.status !== existing.status) {
    if (!canTransitionBridgeJobStatus(existing.status, params.status)) {
      return { ok: false, error: `Invalid job transition from "${existing.status}" to "${params.status}".` };
    }
    nextStatus = params.status;
  }

  let nextOutput = existing.outputText;
  if (typeof params.outputText === 'string') {
    nextOutput = redactSecrets(params.outputText).slice(-MAX_OUTPUT_CHARS);
  } else if (typeof params.outputAppend === 'string' && params.outputAppend.length > 0) {
    nextOutput = redactSecrets(existing.outputText + params.outputAppend).slice(-MAX_OUTPUT_CHARS);
  }

  const nextFiles = Array.isArray(params.changedFiles)
    ? params.changedFiles
        .filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
        .map((f) => f.trim().slice(0, 260))
        .slice(0, 100)
    : existing.changedFiles;

  const nextError =
    params.errorMessage !== undefined
      ? params.errorMessage
        ? redactSecrets(String(params.errorMessage)).slice(0, 2000)
        : null
      : existing.errorMessage;

  const nextDiff =
    typeof params.diffText === 'string'
      ? redactSecrets(params.diffText).slice(0, MAX_DIFF_CHARS)
      : existing.diffText;
  const nextCheckpoint =
    params.checkpointRef !== undefined
      ? params.checkpointRef && /^[0-9a-f]{40}$/i.test(params.checkpointRef.trim())
        ? params.checkpointRef.trim().toLowerCase()
        : existing.checkpointRef
      : existing.checkpointRef;
  const nextSessionRef =
    typeof params.sessionRef === 'string' && params.sessionRef.trim()
      ? params.sessionRef.trim().slice(0, 128)
      : existing.sessionRef;

  const now = new Date().toISOString();
  const finishedAt =
    nextStatus === 'completed' || nextStatus === 'failed' || nextStatus === 'cancelled'
      ? existing.finishedAt || now
      : existing.finishedAt;

  db.prepare(
    `UPDATE bridge_jobs
     SET status = ?, output_text = ?, error_message = ?, changed_files_json = ?,
         diff_text = ?, checkpoint_ref = ?, session_ref = ?, finished_at = ?, updated_at = ?
     WHERE id = ? AND workspace_id = ?`
  ).run(
    nextStatus,
    nextOutput,
    nextError,
    JSON.stringify(nextFiles),
    nextDiff,
    nextCheckpoint,
    nextSessionRef,
    finishedAt,
    now,
    params.jobId,
    params.workspaceId
  );

  const updated = db.prepare('SELECT * FROM bridge_jobs WHERE id = ?').get(params.jobId) as Record<string, unknown>;
  const mapped = mapJobRow(updated);
  notifyJobListeners(mapped);
  return { ok: true, job: mapped };
}

export function cancelBridgeJob(params: {
  workspaceId: string;
  jobId: string;
}): { ok: true; job: BridgeJobRecord } | { ok: false; error: string } {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM bridge_jobs WHERE id = ? AND workspace_id = ?')
    .get(params.jobId, params.workspaceId) as Record<string, unknown> | undefined;
  if (!row) return { ok: false, error: 'Bridge job not found.' };
  const existing = mapJobRow(row);
  if (!canTransitionBridgeJobStatus(existing.status, 'cancelled')) {
    return { ok: false, error: `Job is already ${existing.status}.` };
  }
  const now = new Date().toISOString();
  db.prepare(
    "UPDATE bridge_jobs SET status = 'cancelled', finished_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?"
  ).run(now, now, params.jobId, params.workspaceId);
  const updated = db.prepare('SELECT * FROM bridge_jobs WHERE id = ?').get(params.jobId) as Record<string, unknown>;
  const mapped = mapJobRow(updated);
  notifyJobListeners(mapped);
  return { ok: true, job: mapped };
}

export function handoffBridgeJobToAgent(params: {
  workspaceId: string;
  userId: string;
  sourceJobId: string;
  targetAdapterId: string;
  prompt: string;
  laneLabel?: string;
  modelName?: string;
}): { ok: true; job: BridgeJobRecord } | { ok: false; error: string } {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM bridge_jobs WHERE id = ? AND workspace_id = ?')
    .get(params.sourceJobId, params.workspaceId) as Record<string, unknown> | undefined;
  if (!row) return { ok: false, error: 'Source job not found.' };
  const source = mapJobRow(row);
  const summary = buildHandoffSummary(source);
  const created = createBridgeJobs({
    workspaceId: params.workspaceId,
    userId: params.userId,
    projectId: source.projectId,
    prompt: params.prompt,
    contextSummary: summary,
    parentJobId: source.id,
    lanes: [
      {
        adapterId: params.targetAdapterId,
        laneLabel: params.laneLabel,
        modelName: params.modelName,
      },
    ],
  });
  if (!created.ok) return created;
  return { ok: true, job: created.jobs[0] };
}
