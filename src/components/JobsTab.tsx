import { useEffect, useState, type FormEvent } from 'react';
import {
  Clock,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Pause,
  CheckCircle2,
  XCircle,
  Terminal,
  Globe,
  Webhook,
  Copy,
  Check,
  AlertTriangle,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { CRON_PRESETS } from '../core/scheduler';
import type {
  PlatformTopology,
  ProjectJobActionType,
  ProjectJobRecord,
  ProjectJobRunRecord,
} from '../core/types';

interface JobsTabProps {
  projectId: string;
  topology?: PlatformTopology | null;
}

const JOB_STATUS_LABELS: Record<string, string> = {
  never: 'Not run yet',
  running: 'Running',
  succeeded: 'Succeeded',
  failed: 'Needs attention',
};

const TRIGGER_SOURCE_LABELS: Record<string, string> = {
  schedule: 'Scheduled',
  manual: 'Manual run',
  webhook: 'Webhook trigger',
};

export function JobsTab({ projectId, topology }: JobsTabProps) {
  const [jobs, setJobs] = useState<ProjectJobRecord[]>([]);
  const [recentRuns, setRecentRuns] = useState<ProjectJobRunRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  const [name, setName] = useState('');
  const [cronExpr, setCronExpr] = useState('*/15 * * * *');
  const [actionType, setActionType] = useState<ProjectJobActionType>('sandbox_command');
  const [command, setCommand] = useState('');
  const [httpPath, setHttpPath] = useState('/api/health');
  const [httpMethod, setHttpMethod] = useState('POST');
  const [httpUrl, setHttpUrl] = useState('');
  const [httpBody, setHttpBody] = useState('');
  const [creating, setCreating] = useState(false);

  const [runningJobId, setRunningJobId] = useState<string | null>(null);
  const [createdSecretBanner, setCreatedSecretBanner] = useState<{
    jobId: string;
    jobName: string;
    webhookSecret: string;
  } | null>(null);
  const [copiedCurl, setCopiedCurl] = useState(false);

  async function loadJobs() {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ jobs: ProjectJobRecord[]; recentRuns: ProjectJobRunRecord[] }>(
        `/api/projects/${projectId}/jobs`
      );
      setJobs(res.jobs ?? []);
      setRecentRuns(res.recentRuns ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load project jobs.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadJobs();
  }, [projectId]);

  async function handleCreateJob(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || !cronExpr.trim() || creating) return;
    setCreating(true);
    setError(null);
    try {
      const actionConfig =
        actionType === 'sandbox_command'
          ? { command: command.trim() }
          : actionType === 'hosted_http'
          ? { path: httpPath.trim(), method: httpMethod, body: httpBody.trim() || undefined }
          : { url: httpUrl.trim(), method: httpMethod, body: httpBody.trim() || undefined };

      const res = await apiFetch<{ job: ProjectJobRecord; webhookSecret: string }>(
        `/api/projects/${projectId}/jobs`,
        {
          method: 'POST',
          body: JSON.stringify({
            name: name.trim(),
            cronExpr: cronExpr.trim(),
            actionType,
            actionConfig,
            enabled: true,
          }),
        }
      );

      setCreatedSecretBanner({
        jobId: res.job.id,
        jobName: res.job.name,
        webhookSecret: res.webhookSecret,
      });
      setName('');
      setCommand('');
      setHttpUrl('');
      setHttpBody('');
      setShowCreate(false);
      await loadJobs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create scheduled job.');
    } finally {
      setCreating(false);
    }
  }

  async function handleToggleEnabled(job: ProjectJobRecord) {
    setError(null);
    try {
      await apiFetch(`/api/projects/${projectId}/jobs/${job.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !job.enabled }),
      });
      await loadJobs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update job.');
    }
  }

  async function handleRunNow(jobId: string) {
    setRunningJobId(jobId);
    setError(null);
    try {
      await apiFetch(`/api/projects/${projectId}/jobs/${jobId}/run`, { method: 'POST' });
      await loadJobs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Job run failed.');
    } finally {
      setRunningJobId(null);
    }
  }

  async function handleDeleteJob(jobId: string) {
    setError(null);
    try {
      await apiFetch(`/api/projects/${projectId}/jobs/${jobId}`, { method: 'DELETE' });
      await loadJobs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete job.');
    }
  }

  const jobNameById = new Map(jobs.map((j) => [j.id, j.name]));

  return (
    <div className="space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Background Cron Jobs &amp; Workers
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            UTC 5-field cron schedules for sandbox worker scripts, hosted app endpoints, and outbound webhooks.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadJobs()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-1 px-3 py-1.5 font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs rounded-lg whitespace-nowrap shadow-xs transition-colors"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>New Job</span>
          </button>
        </div>
      </div>

      <div className="p-2.5 rounded-lg bg-slate-100/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300 flex items-start gap-2">
        <Clock className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300 shrink-0 mt-0.5" aria-hidden="true" />
        <div className="space-y-0.5">
          <div className="font-medium text-slate-900 dark:text-slate-100">
            Execution engine:{' '}
            {topology?.cronExecution
              ? topology.cronExecution.stopsWhenContainerSleeps
                ? '15s server poller (active container) + external webhook trigger'
                : 'Always-on 15s server poller + external webhook trigger'
              : '15s server poller + signed webhook trigger'}
          </div>
          <p>
            {topology?.cronExecution?.note ||
              'Scheduler polls every 15s while this server stays active. On scale-to-zero containers, point an external scheduler (Cloud Scheduler / GitHub Actions) at each job’s signed POST /api/jobs/:jobId/trigger webhook.'}
          </p>
        </div>
      </div>

      {error && (
        <div role="alert" className="p-2.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 rounded-lg flex items-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {createdSecretBanner && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-900 space-y-2 text-emerald-950 dark:text-emerald-200">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold">
              Created &ldquo;{createdSecretBanner.jobName}&rdquo; · Signed External Trigger Secret (shown once)
            </span>
            <button
              type="button"
              onClick={() => setCreatedSecretBanner(null)}
              className="text-[11px] underline"
            >
              Dismiss
            </button>
          </div>
          <div className="p-2 rounded bg-white dark:bg-slate-950 border border-emerald-200 dark:border-emerald-900 font-mono text-[11px] overflow-x-auto">
            curl -X POST -H &quot;x-relay-job-secret: {createdSecretBanner.webhookSecret}&quot;{' '}
            {window.location.origin}/api/jobs/{createdSecretBanner.jobId}/trigger
          </div>
          <button
            type="button"
            onClick={() => {
              const cmd = `curl -X POST -H "x-relay-job-secret: ${createdSecretBanner.webhookSecret}" ${window.location.origin}/api/jobs/${createdSecretBanner.jobId}/trigger`;
              void navigator.clipboard?.writeText(cmd);
              setCopiedCurl(true);
              setTimeout(() => setCopiedCurl(false), 1800);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-emerald-700 text-white rounded-md hover:bg-emerald-800"
          >
            {copiedCurl ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            <span>{copiedCurl ? 'Copied curl command' : 'Copy trigger curl command'}</span>
          </button>
        </div>
      )}

      {showCreate && (
        <form
          onSubmit={handleCreateJob}
          className="p-4 rounded-xl bg-slate-100/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3"
        >
          <div className="font-semibold text-slate-900 dark:text-slate-100">Create Background Job</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="job-name-input" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Job name
              </label>
              <input
                id="job-name-input"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Hourly Digest Worker"
                className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
              />
            </div>

            <div>
              <label htmlFor="job-preset-select" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Schedule preset
              </label>
              <select
                id="job-preset-select"
                value={CRON_PRESETS.some((p) => p.expr === cronExpr) ? cronExpr : ''}
                onChange={(e) => {
                  if (e.target.value) setCronExpr(e.target.value);
                }}
                className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
              >
                {CRON_PRESETS.map((p) => (
                  <option key={p.expr} value={p.expr}>
                    {p.label} ({p.expr})
                  </option>
                ))}
                <option value="">Custom 5-field UTC cron</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="job-cron-input" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Cron expression (UTC: min hour dom month dow)
              </label>
              <input
                id="job-cron-input"
                type="text"
                required
                value={cronExpr}
                onChange={(e) => setCronExpr(e.target.value)}
                placeholder="*/15 * * * *"
                className="w-full px-2.5 py-1.5 font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
              />
            </div>

            <div>
              <label htmlFor="job-action-select" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Worker action type
              </label>
              <select
                id="job-action-select"
                value={actionType}
                onChange={(e) => setActionType(e.target.value as ProjectJobActionType)}
                className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
              >
                <option value="sandbox_command">Sandbox Command / Worker Script</option>
                <option value="hosted_http">Hosted App HTTP Endpoint</option>
                <option value="external_webhook">External HTTPS Webhook</option>
              </select>
            </div>
          </div>

          {actionType === 'sandbox_command' && (
            <div>
              <label htmlFor="job-cmd-input" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Shell command (runs inside project sandbox with runtime secrets)
              </label>
              <input
                id="job-cmd-input"
                type="text"
                required
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder="node scripts/worker.js"
                className="w-full px-2.5 py-1.5 font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
              />
            </div>
          )}

          {actionType === 'hosted_http' && (
            <div className="space-y-2">
              <div className="grid grid-cols-4 gap-2">
                <select
                  aria-label="Hosted HTTP method"
                  value={httpMethod}
                  onChange={(e) => setHttpMethod(e.target.value)}
                  className="col-span-1 px-2.5 py-1.5 font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                >
                  <option value="POST">POST</option>
                  <option value="GET">GET</option>
                  <option value="PUT">PUT</option>
                  <option value="DELETE">DELETE</option>
                </select>
                <input
                  type="text"
                  required
                  aria-label="Hosted app path"
                  value={httpPath}
                  onChange={(e) => setHttpPath(e.target.value)}
                  placeholder="/api/cron/run"
                  className="col-span-3 px-2.5 py-1.5 font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                />
              </div>
              {httpMethod !== 'GET' && (
                <input
                  type="text"
                  aria-label="Optional JSON payload"
                  value={httpBody}
                  onChange={(e) => setHttpBody(e.target.value)}
                  placeholder='Optional JSON payload, e.g. {"source":"cron"}'
                  className="w-full px-2.5 py-1.5 font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                />
              )}
            </div>
          )}

          {actionType === 'external_webhook' && (
            <div className="space-y-2">
              <div className="grid grid-cols-4 gap-2">
                <select
                  aria-label="External webhook method"
                  value={httpMethod}
                  onChange={(e) => setHttpMethod(e.target.value)}
                  className="col-span-1 px-2.5 py-1.5 font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                >
                  <option value="POST">POST</option>
                  <option value="GET">GET</option>
                  <option value="PUT">PUT</option>
                </select>
                <input
                  type="url"
                  required
                  aria-label="External webhook URL"
                  value={httpUrl}
                  onChange={(e) => setHttpUrl(e.target.value)}
                  placeholder="https://example.com/webhooks/relay-cron"
                  className="col-span-3 px-2.5 py-1.5 font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                />
              </div>
              {httpMethod !== 'GET' && (
                <input
                  type="text"
                  aria-label="Optional JSON payload"
                  value={httpBody}
                  onChange={(e) => setHttpBody(e.target.value)}
                  placeholder='Optional JSON payload (defaults to job metadata JSON)'
                  className="w-full px-2.5 py-1.5 font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                />
              )}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="px-3 py-1.5 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating || !name.trim() || !cronExpr.trim()}
              className="px-3.5 py-1.5 font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs rounded-md disabled:opacity-50 transition-colors"
            >
              {creating ? 'Creating...' : 'Create scheduled job'}
            </button>
          </div>
        </form>
      )}

      {/* Jobs List */}
      <div className="space-y-2">
        <div className="font-semibold text-slate-900 dark:text-slate-100">
          Scheduled Workers ({jobs.length})
        </div>
        {jobs.length === 0 ? (
          <div className="p-6 text-center border border-dashed border-slate-300 dark:border-slate-700 rounded-xl text-slate-500 dark:text-slate-400">
            No scheduled jobs configured yet. Click <span className="font-semibold">+ New Job</span> above to create a cron worker or webhook trigger.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-slate-900">
            {jobs.map((job) => {
              const Icon =
                job.actionType === 'sandbox_command'
                  ? Terminal
                  : job.actionType === 'hosted_http'
                  ? Globe
                  : Webhook;
              return (
                <div key={job.id} className="p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                        <Icon className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300 shrink-0" aria-hidden="true" />
                        <span className="truncate">{job.name}</span>
                        <span className="text-[11px] font-mono font-normal text-slate-500 dark:text-slate-400 shrink-0">
                          · {job.cronExpr}
                        </span>
                        {!job.enabled && (
                          <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">Paused</span>
                        )}
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {job.actionType === 'sandbox_command'
                          ? job.actionConfig.command
                          : job.actionType === 'hosted_http'
                          ? `${job.actionConfig.method || 'POST'} ${job.actionConfig.path}`
                          : `${job.actionConfig.method || 'POST'} ${job.actionConfig.url}`}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        Status: <span className="font-medium text-slate-600 dark:text-slate-300">{JOB_STATUS_LABELS[job.lastStatus] || job.lastStatus}</span>
                        {job.nextRunAt && job.enabled ? ` · Next (UTC): ${new Date(job.nextRunAt).toLocaleString()}` : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={runningJobId === job.id}
                        onClick={() => void handleRunNow(job.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs rounded-md disabled:opacity-50 whitespace-nowrap transition-colors"
                      >
                        <Play className="w-3 h-3" aria-hidden="true" />
                        <span>{runningJobId === job.id ? 'Running...' : 'Run now'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleEnabled(job)}
                        aria-label={job.enabled ? `Pause ${job.name}` : `Resume ${job.name}`}
                        className="inline-flex items-center justify-center w-8 h-8 border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        title={job.enabled ? 'Pause schedule' : 'Resume schedule'}
                      >
                        {job.enabled ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteJob(job.id)}
                        aria-label={`Delete ${job.name}`}
                        className="inline-flex items-center justify-center w-8 h-8 text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50/70 dark:hover:bg-red-950/30 rounded-md transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Recent Execution Logs */}
      {recentRuns.length > 0 && (
        <div className="space-y-2">
          <div className="font-semibold text-slate-900 dark:text-slate-100">
            Recent Executions ({recentRuns.length})
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-slate-900">
            {recentRuns.slice(0, 15).map((run) => (
              <div key={run.id} className="p-3 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-1.5 font-medium text-slate-900 dark:text-slate-100">
                    {run.status === 'succeeded' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-red-600 dark:text-red-400" aria-hidden="true" />
                    )}
                    <span>{jobNameById.get(run.jobId) || run.jobId}</span>
                    {run.triggerSource && (
                      <span className="text-slate-500 dark:text-slate-400">
                        · {TRIGGER_SOURCE_LABELS[run.triggerSource] || run.triggerSource}
                      </span>
                    )}
                  </div>
                  <div className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    {typeof run.exitCode === 'number' ? `exit ${run.exitCode} · ` : ''}
                    {typeof run.httpStatus === 'number' ? `HTTP ${run.httpStatus} · ` : ''}
                    {run.durationMs}ms · {new Date(run.startedAt).toLocaleString()}
                  </div>
                </div>
                {run.outputExcerpt && (
                  <pre className="p-2 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 rounded font-mono text-[11px] overflow-x-auto max-h-28 whitespace-pre-wrap">
                    {run.outputExcerpt}
                  </pre>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
