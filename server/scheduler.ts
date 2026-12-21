import crypto from 'node:crypto';
import { getDb, getProjectSecretsMap, recordAudit, safeJsonParse } from './db';
import { newId } from './crypto';
import { ensureHostedAppProcessByProjectId } from './deploy';
import { executeInSandbox, provisionSandbox } from './runner';
import { redactSecrets, validateExternalEndpointUrl } from '../src/core/security';
import { computeNextCronRun, validateProjectJobInput } from '../src/core/scheduler';
import type { ProjectJobActionType, ProjectJobRecord, ProjectJobRunRecord } from '../src/core/types';
import { pollDueCanvasSchedules } from './canvasFlow';

let schedulerInterval: NodeJS.Timeout | null = null;
const activeJobs = new Set<string>();

function mapJobRow(r: Record<string, unknown>): ProjectJobRecord {
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    workspaceId: String(r.workspace_id),
    name: String(r.name),
    cronExpr: String(r.cron_expr),
    actionType: String(r.action_type) as ProjectJobActionType,
    actionConfig: safeJsonParse<ProjectJobRecord['actionConfig']>(String(r.action_config_json || '{}'), {}),
    enabled: Boolean(r.enabled),
    triggerHint: String(r.trigger_hint || ''),
    lastRunAt: r.last_run_at ? String(r.last_run_at) : null,
    nextRunAt: r.next_run_at ? String(r.next_run_at) : null,
    lastStatus: (String(r.last_status || 'never') as ProjectJobRecord['lastStatus']),
    createdBy: String(r.created_by),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapJobRunRow(r: Record<string, unknown>): ProjectJobRunRecord {
  return {
    id: String(r.id),
    jobId: String(r.job_id),
    projectId: String(r.project_id),
    triggerSource: (String(r.trigger_source || 'schedule') as ProjectJobRunRecord['triggerSource']),
    status: (String(r.status || 'failed') as ProjectJobRunRecord['status']),
    exitCode: r.exit_code !== null && r.exit_code !== undefined ? Number(r.exit_code) : null,
    httpStatus: r.http_status !== null && r.http_status !== undefined ? Number(r.http_status) : null,
    outputExcerpt: String(r.output_excerpt || ''),
    durationMs: Number(r.duration_ms || 0),
    startedAt: String(r.started_at),
    finishedAt: r.finished_at ? String(r.finished_at) : null,
  };
}

export function listProjectJobs(projectId: string, workspaceId: string): {
  jobs: ProjectJobRecord[];
  recentRuns: ProjectJobRunRecord[];
} {
  const db = getDb();
  const project = db
    .prepare('SELECT id FROM projects WHERE id = ? AND workspace_id = ?')
    .get(projectId, workspaceId);
  if (!project) throw new Error('Project not found.');

  const jobRows = db
    .prepare('SELECT * FROM project_jobs WHERE project_id = ? AND workspace_id = ? ORDER BY created_at DESC')
    .all(projectId, workspaceId) as Array<Record<string, unknown>>;

  const runRows = db
    .prepare('SELECT * FROM project_job_runs WHERE project_id = ? ORDER BY started_at DESC LIMIT 40')
    .all(projectId) as Array<Record<string, unknown>>;

  return {
    jobs: jobRows.map(mapJobRow),
    recentRuns: runRows.map(mapJobRunRow),
  };
}

export function createProjectJob(params: {
  projectId: string;
  workspaceId: string;
  userId: string;
  name: string;
  cronExpr: string;
  actionType: ProjectJobActionType;
  actionConfig: ProjectJobRecord['actionConfig'];
  enabled?: boolean;
}): { job: ProjectJobRecord; webhookSecret: string } {
  const db = getDb();
  const project = db
    .prepare('SELECT id FROM projects WHERE id = ? AND workspace_id = ?')
    .get(params.projectId, params.workspaceId);
  if (!project) throw new Error('Project not found.');

  const check = validateProjectJobInput({
    name: params.name,
    cronExpr: params.cronExpr,
    actionType: params.actionType,
    actionConfig: params.actionConfig,
  });
  if (!check.ok) {
    throw new Error(check.error);
  }

  const jobId = newId('job');
  const webhookSecret = crypto.randomBytes(24).toString('base64url');
  const webhookSecretHash = crypto.createHash('sha256').update(webhookSecret).digest('hex');
  const triggerHint = `${webhookSecret.slice(0, 6)}...${webhookSecret.slice(-4)}`;
  const now = new Date().toISOString();
  const enabled = params.enabled !== false;

  db.prepare(`
    INSERT INTO project_jobs (
      id, project_id, workspace_id, name, cron_expr, action_type, action_config_json,
      enabled, webhook_secret_hash, trigger_hint, next_run_at, last_status,
      created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'never', ?, ?, ?)
  `).run(
    jobId,
    params.projectId,
    params.workspaceId,
    check.name,
    check.cronExpr,
    check.actionType,
    JSON.stringify(check.actionConfig),
    enabled ? 1 : 0,
    webhookSecretHash,
    triggerHint,
    enabled ? check.nextRunAt : null,
    params.userId,
    now,
    now
  );

  recordAudit({
    workspaceId: params.workspaceId,
    actorId: params.userId,
    action: 'job.created',
    targetType: 'project_job',
    targetId: jobId,
    metadata: { name: check.name, cronExpr: check.cronExpr, actionType: check.actionType },
  });

  const created = db.prepare('SELECT * FROM project_jobs WHERE id = ?').get(jobId) as Record<string, unknown>;
  return { job: mapJobRow(created), webhookSecret };
}

export function updateProjectJob(params: {
  projectId: string;
  workspaceId: string;
  jobId: string;
  enabled?: boolean;
  cronExpr?: string;
}): ProjectJobRecord {
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM project_jobs WHERE id = ? AND project_id = ? AND workspace_id = ?')
    .get(params.jobId, params.projectId, params.workspaceId) as Record<string, unknown> | undefined;
  if (!existing) throw new Error('Job not found.');

  const current = mapJobRow(existing);
  const nextEnabled = params.enabled !== undefined ? params.enabled : current.enabled;
  const nextCron = params.cronExpr !== undefined ? params.cronExpr.trim() : current.cronExpr;

  const validated = validateProjectJobInput({
    name: current.name,
    cronExpr: nextCron,
    actionType: current.actionType,
    actionConfig: current.actionConfig,
  });
  if (!validated.ok) throw new Error(validated.error);

  const nextRunAt = nextEnabled ? validated.nextRunAt : null;
  const now = new Date().toISOString();

  db.prepare(`
    UPDATE project_jobs
    SET cron_expr = ?, enabled = ?, next_run_at = ?, updated_at = ?
    WHERE id = ?
  `).run(validated.cronExpr, nextEnabled ? 1 : 0, nextRunAt, now, current.id);

  const updated = db.prepare('SELECT * FROM project_jobs WHERE id = ?').get(current.id) as Record<string, unknown>;
  return mapJobRow(updated);
}

export function deleteProjectJob(projectId: string, workspaceId: string, jobId: string): void {
  const db = getDb();
  db.prepare('DELETE FROM project_jobs WHERE id = ? AND project_id = ? AND workspace_id = ?').run(
    jobId,
    projectId,
    workspaceId
  );
}

export async function executeProjectJob(
  jobId: string,
  triggerSource: 'schedule' | 'manual' | 'webhook'
): Promise<ProjectJobRunRecord> {
  if (activeJobs.has(jobId)) {
    throw new Error('This job is already currently running.');
  }
  const db = getDb();
  const row = db.prepare('SELECT * FROM project_jobs WHERE id = ?').get(jobId) as Record<string, unknown> | undefined;
  if (!row) throw new Error('Job not found.');

  const job = mapJobRow(row);
  const project = db
    .prepare('SELECT id, workspace_id, stack_profile_id, active_revision_id FROM projects WHERE id = ?')
    .get(job.projectId) as
    | { id: string; workspace_id: string; stack_profile_id: string; active_revision_id: string | null }
    | undefined;
  if (!project) throw new Error('Parent project not found.');

  activeJobs.add(jobId);
  const runId = newId('jrun');
  const startedAt = new Date().toISOString();
  const startedMs = Date.now();
  const nextScheduled = job.enabled ? computeNextCronRun(job.cronExpr, new Date()) : null;

  db.prepare(`
    INSERT INTO project_job_runs (id, job_id, project_id, trigger_source, status, started_at)
    VALUES (?, ?, ?, ?, 'running', ?)
  `).run(runId, job.id, job.projectId, triggerSource, startedAt);

  db.prepare(`
    UPDATE project_jobs SET last_run_at = ?, next_run_at = ?, last_status = 'running', updated_at = ? WHERE id = ?
  `).run(startedAt, nextScheduled, startedAt, job.id);

  const secrets = Object.values(getProjectSecretsMap(job.projectId));
  let finalStatus: 'succeeded' | 'failed' = 'failed';
  let exitCode: number | null = null;
  let httpStatus: number | null = null;
  let outputExcerpt = '';

  try {
    if (job.actionType === 'sandbox_command') {
      const cmd = job.actionConfig.command || '';
      const sbx = provisionSandbox({
        projectId: project.id,
        workspaceId: project.workspace_id,
        runId: null,
        agentId: 'scheduler',
        branchName: 'main',
        runtimeProfileId: project.stack_profile_id,
        baseRevisionId: project.active_revision_id,
      });
      const res = await executeInSandbox({
        sandboxId: sbx.id,
        command: cmd,
        actorType: 'system',
        actorId: `job:${job.id}`,
        revisionId: project.active_revision_id ?? undefined,
        timeoutMs: 60000,
      });
      exitCode = res.exitCode;
      finalStatus = res.exitCode === 0 ? 'succeeded' : 'failed';
      outputExcerpt = redactSecrets(res.outputExcerpt || `Exit ${res.exitCode}`, secrets).slice(0, 8000);
    } else if (job.actionType === 'hosted_http') {
      const reqPath = job.actionConfig.path || '/';
      const method = (job.actionConfig.method || 'POST').toUpperCase();
      const bodyStr = job.actionConfig.body;
      const runtimePort = await ensureHostedAppProcessByProjectId(project.id);
      const targetUrl = runtimePort
        ? `http://127.0.0.1:${runtimePort}${reqPath}`
        : `http://127.0.0.1:3000/hosted/${project.id}${reqPath}`;
      const resp = await fetch(targetUrl, {
        method,
        headers: {
          ...(bodyStr ? { 'Content-Type': 'application/json' } : {}),
          'X-Relay-Job-Id': job.id,
          'X-Relay-Trigger': triggerSource,
        },
        body: ['POST', 'PUT', 'PATCH'].includes(method) && bodyStr ? bodyStr : undefined,
        signal: AbortSignal.timeout(15000),
      });
      httpStatus = resp.status;
      finalStatus = resp.ok ? 'succeeded' : 'failed';
      const txt = await resp.text();
      outputExcerpt = redactSecrets(`HTTP ${resp.status} ${resp.statusText}\n${txt}`, secrets).slice(0, 8000);
    } else if (job.actionType === 'external_webhook') {
      const hookUrl = job.actionConfig.url || '';
      const ssrf = validateExternalEndpointUrl(hookUrl);
      if (!ssrf.ok) {
        throw new Error(ssrf.error);
      }
      const method = (job.actionConfig.method || 'POST').toUpperCase();
      const bodyStr =
        job.actionConfig.body ||
        JSON.stringify({ jobId: job.id, projectId: job.projectId, triggerSource, timestamp: startedAt });
      const resp = await fetch(ssrf.url.toString(), {
        method,
        headers: {
          'Content-Type': 'application/json',
          'X-Relay-Job-Id': job.id,
          'X-Relay-Trigger': triggerSource,
        },
        body: ['POST', 'PUT', 'PATCH'].includes(method) ? bodyStr : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      });
      httpStatus = resp.status;
      finalStatus = resp.ok ? 'succeeded' : 'failed';
      const txt = await resp.text();
      outputExcerpt = redactSecrets(`HTTP ${resp.status} ${resp.statusText}\n${txt}`, secrets).slice(0, 8000);
    }
  } catch (err) {
    finalStatus = 'failed';
    outputExcerpt = redactSecrets(err instanceof Error ? err.message : String(err), secrets).slice(0, 8000);
  } finally {
    activeJobs.delete(jobId);
  }

  const finishedAt = new Date().toISOString();
  const durationMs = Math.max(0, Date.now() - startedMs);

  db.prepare(`
    UPDATE project_job_runs
    SET status = ?, exit_code = ?, http_status = ?, output_excerpt = ?, duration_ms = ?, finished_at = ?
    WHERE id = ?
  `).run(finalStatus, exitCode, httpStatus, outputExcerpt, durationMs, finishedAt, runId);

  db.prepare(`
    UPDATE project_jobs SET last_status = ?, updated_at = ? WHERE id = ?
  `).run(finalStatus, finishedAt, job.id);

  const savedRun = db.prepare('SELECT * FROM project_job_runs WHERE id = ?').get(runId) as Record<string, unknown>;
  return mapJobRunRow(savedRun);
}

export function verifyJobWebhookSecret(jobId: string, providedSecret: string): boolean {
  if (!providedSecret) return false;
  const db = getDb();
  const row = db
    .prepare('SELECT webhook_secret_hash FROM project_jobs WHERE id = ?')
    .get(jobId) as { webhook_secret_hash: string } | undefined;
  if (!row?.webhook_secret_hash) return false;
  const actualBuf = crypto.createHash('sha256').update(providedSecret).digest();
  const expectedBuf = Buffer.from(row.webhook_secret_hash, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

async function pollDueJobs(): Promise<void> {
  const db = getDb();
  const nowIso = new Date().toISOString();
  const dueRows = db
    .prepare(`
      SELECT id FROM project_jobs
      WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?
      ORDER BY next_run_at ASC
      LIMIT 5
    `)
    .all(nowIso) as Array<{ id: string }>;

  for (const r of dueRows) {
    if (activeJobs.has(r.id)) continue;
    void executeProjectJob(r.id, 'schedule').catch(() => {});
  }

  try {
    pollDueCanvasSchedules();
  } catch (err) {
    console.error('[scheduler] canvas schedule poll error:', err instanceof Error ? err.message : err);
  }
}

export function startBackgroundScheduler(): void {
  if (schedulerInterval) return;
  schedulerInterval = setInterval(() => {
    void pollDueJobs();
  }, 15_000);
  schedulerInterval.unref?.();

  const stop = () => {
    if (schedulerInterval) {
      clearInterval(schedulerInterval);
      schedulerInterval = null;
    }
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
