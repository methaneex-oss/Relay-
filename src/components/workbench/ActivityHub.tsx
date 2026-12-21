import type { FormEvent } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  Pin,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  formatRuntimeProfileLabel,
  humanizeExecutionStatus,
  humanizeIntegrationStatus,
  humanizePreviewStatus,
  humanizeReviewStatus,
  humanizeRunStatus,
  humanizeSyncKind,
  humanizeTaskStatus,
} from '../../core/formatting';
import {
  describeSandboxExecutionTopology,
  describeWorkspaceStorageTopology,
} from '../../core/platformTopology';
import type { MemoryItem, PlatformTopology } from '../../core/types';

export type StatusKind = 'run' | 'review' | 'exec' | 'sync' | 'preview';

function formatStatusValue(kind: StatusKind | undefined, raw: string): string {
  const lower = String(raw || '').toLowerCase();
  if (kind === 'run') return lower === 'idle' ? 'Ready' : humanizeRunStatus(lower);
  if (kind === 'review') return humanizeReviewStatus(lower);
  if (kind === 'exec') return humanizeExecutionStatus(lower);
  if (kind === 'sync') return humanizeIntegrationStatus(lower);
  if (kind === 'preview') return humanizePreviewStatus(lower);
  return formatRuntimeProfileLabel(lower);
}

export function StatusDim({
  label,
  value,
  kind,
  compact = false,
}: {
  label: string;
  value: string;
  kind?: StatusKind;
  compact?: boolean;
}) {
  const isGood = ['finished', 'approved', 'tests_passed', 'verified_integrated', 'ready'].includes(value);
  const isBad = ['failed', 'changes_requested', 'tests_failed', 'command_failed', 'timed_out', 'conflict', 'unhealthy'].includes(value);
  const isWarn = ['waiting', 'pending', 'cancelling', 'no_tests_discovered', 'stale_after_revision', 'stopped_at_limit'].includes(value);

  const Icon = isGood ? CheckCircle2 : isBad ? XCircle : isWarn ? AlertTriangle : Clock;
  const cls = isGood
    ? 'text-emerald-700 dark:text-emerald-400'
    : isBad
    ? 'text-red-700 dark:text-red-400'
    : isWarn
    ? 'text-amber-700 dark:text-amber-400'
    : 'text-slate-500 dark:text-slate-400';

  const displayValue = formatStatusValue(kind, value);

  return (
    <span className={`inline-flex items-center gap-1 font-medium ${cls}`}>
      <Icon className="w-3 h-3 shrink-0" aria-hidden="true" />
      <span>{compact ? displayValue : `${label}: ${displayValue}`}</span>
    </span>
  );
}

export interface ActivitySyncMessageRow {
  id: string;
  run_id: string;
  task_id: string | null;
  from_agent_id: string;
  from_agent_name: string;
  to_agent_id: string | null;
  kind: string;
  title: string;
  content: string;
  artifacts_json: string;
  revision_id: string | null;
  created_at: string;
}

interface ActivityHubProps {
  activitySubTab: 'agents' | 'memory' | 'status';
  onChangeActivitySubTab: (sub: 'agents' | 'memory' | 'status') => void;
  stackSummary: string;
  runStatus: string;
  reviewStatus: string;
  execStatus: string;
  integrationStatus: string;
  previewStatus: string;
  usage: { inputTokens?: number; outputTokens?: number; estimatedCostUsd?: number };
  topology: PlatformTopology | null;
  runs: Array<Record<string, unknown>>;
  activeRunId: string | null;
  onSelectRun: (runId: string) => void;
  tasks: Array<Record<string, unknown>>;
  syncMessages: ActivitySyncMessageRow[];
  resolveAgentInfo: (agentId: string) => { name: string; modelDisplayName?: string };
  formatShortRev: (revId: unknown, emptyLabel?: string) => string;
  syncKind: 'contract' | 'handoff';
  onChangeSyncKind: (kind: 'contract' | 'handoff') => void;
  syncTitle: string;
  onChangeSyncTitle: (val: string) => void;
  syncContent: string;
  onChangeSyncContent: (val: string) => void;
  postingSync: boolean;
  onPostSyncMessage: (e: FormEvent) => void;
  memories: MemoryItem[];
  memSearch: string;
  onChangeMemSearch: (val: string) => void;
  memTitle: string;
  onChangeMemTitle: (val: string) => void;
  memScope: MemoryItem['scope'];
  onChangeMemScope: (scope: MemoryItem['scope']) => void;
  memContent: string;
  onChangeMemContent: (val: string) => void;
  onAddMemory: (e: FormEvent) => void;
  onTogglePinMemory: (id: string, nextPinned: boolean) => void;
  onDeleteMemory: (id: string) => void;
  compacting: boolean;
  onCompactContext: () => void;
}

const MEMORY_SCOPE_LABELS: Record<MemoryItem['scope'], string> = {
  project_persistent: 'Project persistent',
  workspace_reusable: 'Workspace reusable',
  run_shared: 'Run shared',
  agent_private: 'Agent private',
};

export function ActivityHub({
  activitySubTab,
  onChangeActivitySubTab,
  stackSummary,
  runStatus,
  reviewStatus,
  execStatus,
  integrationStatus,
  previewStatus,
  usage,
  topology,
  runs,
  activeRunId,
  onSelectRun,
  tasks,
  syncMessages,
  resolveAgentInfo,
  formatShortRev,
  syncKind,
  onChangeSyncKind,
  syncTitle,
  onChangeSyncTitle,
  syncContent,
  onChangeSyncContent,
  postingSync,
  onPostSyncMessage,
  memories,
  memSearch,
  onChangeMemSearch,
  memTitle,
  onChangeMemTitle,
  memScope,
  onChangeMemScope,
  memContent,
  onChangeMemContent,
  onAddMemory,
  onTogglePinMemory,
  onDeleteMemory,
  compacting,
  onCompactContext,
}: ActivityHubProps) {
  const execTopo = topology?.sandboxExecution ? describeSandboxExecutionTopology(topology) : null;
  const storageTopo = topology?.workspaceStorage ? describeWorkspaceStorageTopology(topology) : null;

  return (
    <div className="space-y-4">
      <div
        className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
        role="tablist"
        aria-label="Activity sections"
      >
        {(
          [
            ['agents', 'Agents & Tasks'],
            ['memory', `Memory (${memories.length})`],
            ['status', 'System Status'],
          ] as const
        ).map(([subId, lbl]) => (
          <button
            key={subId}
            type="button"
            role="tab"
            aria-selected={activitySubTab === subId}
            onClick={() => onChangeActivitySubTab(subId)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activitySubTab === subId
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            {lbl}
          </button>
        ))}
      </div>

      {activitySubTab === 'status' && (
        <div className="space-y-4 text-xs">
          <div className="p-4 bg-slate-100/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                Workspace Telemetry &amp; Health
              </span>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{stackSummary}</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 tabular-nums">
              <StatusDim label="Run" value={runStatus} kind="run" />
              <StatusDim label="Review" value={reviewStatus} kind="review" />
              <StatusDim label="Checks" value={execStatus} kind="exec" />
              <StatusDim label="Merge" value={integrationStatus} kind="sync" />
              <StatusDim label="Preview" value={previewStatus} kind="preview" />
            </div>
            {usage.inputTokens !== undefined && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                Token usage: {((usage.inputTokens ?? 0) + (usage.outputTokens ?? 0)).toLocaleString()} tokens · Estimated cost $
                {(usage.estimatedCostUsd ?? 0).toFixed(4)}
              </div>
            )}
          </div>

          {execTopo && storageTopo && topology && (
            <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2.5">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                Execution &amp; Storage Topology
              </div>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px]">
                <div className="p-2.5 rounded-lg bg-slate-100/70 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                  <dt className="font-semibold text-slate-900 dark:text-slate-100">
                    Code &amp; Preview Runner: {execTopo.driverLabel}
                  </dt>
                  <dd className="text-slate-600 dark:text-slate-300 leading-relaxed">{execTopo.summary}</dd>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-100/70 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                  <dt className="font-semibold text-slate-900 dark:text-slate-100">
                    Workspace Persistence: {storageTopo.label}
                  </dt>
                  <dd className="text-slate-600 dark:text-slate-300 leading-relaxed">{storageTopo.summary}</dd>
                </div>
              </dl>
            </div>
          )}

          {runs.length > 0 && (
            <div className="space-y-1.5">
              <label htmlFor="activity-status-run" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Inspected run
              </label>
              <select
                id="activity-status-run"
                value={activeRunId ?? ''}
                onChange={(e) => onSelectRun(e.target.value)}
                className="w-full px-3 py-2 font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
              >
                {runs.map((r) => (
                  <option key={String(r.id)} value={String(r.id)}>
                    {String(r.id)} · {humanizeRunStatus(String(r.status))} ({new Date(String(r.created_at)).toLocaleTimeString()})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      {/* ACTIVITY SUB-TAB: AGENTS & DAG */}
      {activitySubTab === 'agents' && (
        <div className="space-y-5">
          <div className="space-y-3">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Synchronized Task Dependency Graph
            </div>
            {tasks.length === 0 ? (
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Start a run to inspect the task dependency graph, synchronized branch bases, and agent leases.
              </div>
            ) : (
              tasks.map((t) => {
                const deps: string[] = JSON.parse(String(t.dependencies_json || '[]'));
                const issues: string[] = JSON.parse(String(t.unresolved_issues_json || '[]'));
                const depTitles = deps.map((depId) => {
                  const found = tasks.find((other) => String(other.id) === depId);
                  return found ? String(found.title) : depId;
                });
                const needsRebase = issues.some((i) => i.startsWith('CONFLICT_REBASE:'));
                const agentInfo = resolveAgentInfo(String(t.assigned_agent_id));
                return (
                  <div key={String(t.id)} className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg p-3 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">{String(t.title)}</span>
                      <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300 shrink-0 tabular-nums">
                        {humanizeTaskStatus(String(t.status))}
                        {Number(t.attempt_count || 0) > 1 ? ` · attempt #${String(t.attempt_count)}` : ''}
                      </span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-300">{String(t.description)}</p>
                    {depTitles.length > 0 && (
                      <div className="text-[11px] text-slate-600 dark:text-slate-300">
                        Depends on: {depTitles.join(', ')}
                      </div>
                    )}
                    {needsRebase && (
                      <div className="text-[11px] text-amber-700 dark:text-amber-400">
                        Rebasing onto latest active revision after file overlap
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-medium text-slate-900 dark:text-slate-100">{agentInfo.name}</span>
                      {agentInfo.modelDisplayName && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate max-w-[200px]">{agentInfo.modelDisplayName}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>{formatRuntimeProfileLabel(String(t.role_id))}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">
                        base {formatShortRev(t.base_revision_id, 'init')} →{' '}
                        {t.output_revision_id ? `rev ${formatShortRev(t.output_revision_id)}` : 'pending'}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Team Sync Bus */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Team Sync Bus (Shared Contracts &amp; Handoffs)
            </div>
            {activeRunId && (
              <form
                onSubmit={onPostSyncMessage}
                className="p-3 bg-slate-100/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg space-y-2"
              >
                <div className="flex gap-2">
                  <select
                    aria-label="Sync message kind"
                    value={syncKind}
                    onChange={(e) => onChangeSyncKind(e.target.value as 'contract' | 'handoff')}
                    className="px-2 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                  >
                    <option value="contract">Shared Contract</option>
                    <option value="handoff">Team Handoff</option>
                  </select>
                  <input
                    type="text"
                    value={syncTitle}
                    onChange={(e) => onChangeSyncTitle(e.target.value)}
                    placeholder="Contract / handoff title (e.g. API Schema v1)"
                    className="flex-1 min-w-0 px-2.5 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                  />
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={syncContent}
                    onChange={(e) => onChangeSyncContent(e.target.value)}
                    placeholder="Publish schema, endpoint signatures, or cross-language interface details..."
                    className="flex-1 min-w-0 px-2.5 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                  />
                  <button
                    type="submit"
                    disabled={postingSync || !syncTitle.trim() || !syncContent.trim()}
                    className="px-3 py-1 text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs disabled:opacity-45 rounded whitespace-nowrap transition-colors"
                  >
                    Publish
                  </button>
                </div>
              </form>
            )}

            {syncMessages.length === 0 ? (
              <div className="text-xs text-slate-500 dark:text-slate-400">
                No contracts or handoff messages published for this run yet.
              </div>
            ) : (
              <div className="space-y-2">
                {syncMessages.map((sm) => (
                  <div key={sm.id} className="p-2.5 border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        [{humanizeSyncKind(sm.kind)}] {sm.title}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        {sm.from_agent_name}
                        {sm.to_agent_id ? ` → ${sm.to_agent_id}` : ' → all'}
                      </span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-300 whitespace-pre-wrap">{sm.content}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ACTIVITY SUB-TAB: MEMORY */}
      {activitySubTab === 'memory' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
            <div className="text-xs text-slate-600 dark:text-slate-300">
              Lossless project memory preserves architectural decisions, stack traces, and verified states across runs.
            </div>
            <button
              type="button"
              disabled={compacting}
              onClick={onCompactContext}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 transition-colors"
            >
              <Archive className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{compacting ? 'Snapshotting...' : 'Save State Checkpoint'}</span>
            </button>
          </div>

          <form onSubmit={onAddMemory} className="p-3 bg-slate-100/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={memTitle}
                onChange={(e) => onChangeMemTitle(e.target.value)}
                placeholder="Memory title (e.g. API Auth Rule)"
                className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
              />
              <select
                aria-label="Memory scope"
                value={memScope}
                onChange={(e) => onChangeMemScope(e.target.value as MemoryItem['scope'])}
                className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
              >
                <option value="project_persistent">Project persistent</option>
                <option value="workspace_reusable">Workspace reusable</option>
                <option value="run_shared">Run shared</option>
              </select>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={memContent}
                onChange={(e) => onChangeMemContent(e.target.value)}
                placeholder="Decision, constraint, or verified fact..."
                className="flex-1 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
              />
              <button
                type="submit"
                className="px-3 py-1.5 text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs rounded-md whitespace-nowrap transition-colors"
              >
                Record
              </button>
            </div>
          </form>

          <input
            type="search"
            value={memSearch}
            onChange={(e) => onChangeMemSearch(e.target.value)}
            placeholder="Search authorized memory..."
            aria-label="Search memory"
            className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
          />

          <div className="space-y-2">
            {memories.map((m) => (
              <div key={m.id} className="p-3 border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg space-y-1 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">{m.title}</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      aria-label={m.pinned ? `Unpin ${m.title}` : `Pin ${m.title}`}
                      onClick={() => onTogglePinMemory(m.id, !m.pinned)}
                      className={m.pinned ? 'text-slate-900 dark:text-slate-100' : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'}
                    >
                      <Pin className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${m.title}`}
                      onClick={() => onDeleteMemory(m.id)}
                      className="text-slate-500 dark:text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {MEMORY_SCOPE_LABELS[m.scope] || m.scope} · {formatRuntimeProfileLabel(m.type)} · source:{' '}
                  {formatRuntimeProfileLabel(m.sourceType)}
                </div>
                <div className="text-slate-600 dark:text-slate-300 space-y-1">
                  {m.content.split('\n').map((line, lIdx) => {
                    const clean = line.trim().replace(/^##\s*/, '').replace(/^-\s*/, '').replace(/\*\*/g, '');
                    if (!clean) return null;
                    const colonIdx = clean.indexOf(':');
                    if (lIdx > 0 && colonIdx > 0 && colonIdx < 36) {
                      return (
                        <div key={lIdx} className="leading-relaxed">
                          <span className="font-medium text-slate-900 dark:text-slate-100">
                            {clean.slice(0, colonIdx)}:
                          </span>
                          {clean.slice(colonIdx + 1)}
                        </div>
                      );
                    }
                    return (
                      <div key={lIdx} className="leading-relaxed whitespace-pre-wrap">
                        {clean}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
