import { useEffect, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  ChevronDown,
  Circle,
  Gamepad2,
  Loader2,
  XCircle,
} from 'lucide-react';
import { classifyRunTaskState, formatElapsedDuration } from '../../core/relayArcade';

export interface RunChecklistTask {
  id: string;
  title: string;
  status: string;
  agentName?: string;
  modelDisplayName?: string;
  roleLabel?: string;
  resultSummary?: string;
  liveStreamText?: string;
}

interface RunChecklistCardProps {
  status: string;
  mode: string;
  createdAt?: string | null;
  finishedAt?: string | null;
  modelLabel?: string | null;
  isActiveRun: boolean;
  tasks: RunChecklistTask[];
  latestEventLabel?: string | null;
  latestEventSummary?: string | null;
  onFocusRun?: () => void;
  onToggleArcade?: () => void;
  arcadeOpen?: boolean;
  children?: ReactNode;
}

export function RunChecklistCard({
  status,
  mode,
  createdAt,
  finishedAt,
  modelLabel,
  isActiveRun,
  tasks,
  latestEventLabel,
  latestEventSummary,
  onFocusRun,
  onToggleArcade,
  arcadeOpen = false,
  children,
}: RunChecklistCardProps) {
  const [expanded, setExpanded] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const isRunning = status === 'running' || status === 'waiting';

  useEffect(() => {
    if (!isRunning) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  const elapsed = formatElapsedDuration(createdAt, isRunning ? nowMs : finishedAt);
  const doneCount = tasks.filter((t) => classifyRunTaskState(t.status) === 'done').length;
  const pct =
    tasks.length > 0
      ? Math.max(status === 'finished' ? 100 : 12, Math.round((doneCount / tasks.length) * 100))
      : status === 'finished'
      ? 100
      : 18;

  const statusHeadline =
    status === 'running'
      ? 'Running'
      : status === 'waiting'
      ? 'Waiting for approval'
      : status === 'failed'
      ? 'Needs attention'
      : status === 'stopped_at_limit'
      ? 'Paused at limit'
      : status === 'cancelled'
      ? 'Stopped'
      : mode === 'plan'
      ? 'Plan ready'
      : 'Completed';

  return (
    <div className="max-w-2xl space-y-2 text-sm">
      {/* Subtle top metadata line + elapsed timer + arcade toggle */}
      <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
          <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
            {modelLabel || 'Agent team'}
          </span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">
            {elapsed ? `${statusHeadline} for ${elapsed}` : statusHeadline}
          </span>
          {onToggleArcade && isRunning && (
            <button
              type="button"
              onClick={onToggleArcade}
              aria-pressed={arcadeOpen}
              aria-label={arcadeOpen ? 'Close mini-game' : 'Play mini-game while waiting'}
              title={arcadeOpen ? 'Hide mini-game' : 'Play mini-game while waiting'}
              className={`inline-flex items-center justify-center w-6 h-6 rounded-md transition-colors ${
                arcadeOpen
                  ? 'bg-blue-600/15 text-blue-700 dark:text-blue-300'
                  : 'hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Gamepad2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        {!isActiveRun && onFocusRun && (
          <button
            type="button"
            onClick={onFocusRun}
            className="text-[11px] font-medium text-slate-800 dark:text-slate-200 hover:underline shrink-0"
          >
            Focus run
          </button>
        )}
      </div>

      {/* Collapsible Thinking / Activity disclosure */}
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="w-full flex items-center justify-between gap-2 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          {isRunning ? (
            <Brain className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" aria-hidden="true" />
          ) : status === 'failed' ? (
            <XCircle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" aria-hidden="true" />
          ) : status === 'waiting' ? (
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
          )}
          <span className="truncate">
            {isRunning
              ? latestEventLabel
                ? `Thinking · ${latestEventLabel}`
                : 'Thinking...'
              : tasks.length > 0
              ? `${doneCount}/${tasks.length} steps finished`
              : statusHeadline}
          </span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${expanded ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>

      {/* Rounded step checklist card */}
      {expanded && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/90 backdrop-blur-sm overflow-hidden shadow-xs">
          {isRunning && (
            <div className="h-[2px] w-full bg-slate-100 dark:bg-slate-800 overflow-hidden" aria-hidden="true">
              <div
                className="h-full bg-blue-600 dark:bg-blue-400 transition-transform duration-300 origin-left"
                style={{ transform: `scaleX(${Math.max(0.08, pct / 100)})` }}
              />
            </div>
          )}

          <div className="p-3.5 space-y-2.5">
            {tasks.length === 0 ? (
              <div className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300">
                {isRunning ? (
                  <Loader2 className="w-3.5 h-3.5 mt-0.5 text-blue-600 dark:text-blue-400 animate-spin shrink-0" aria-hidden="true" />
                ) : (
                  <Circle className="w-3.5 h-3.5 mt-0.5 text-slate-400 shrink-0" aria-hidden="true" />
                )}
                <div className="min-w-0 space-y-0.5">
                  <div className="font-medium text-slate-900 dark:text-slate-100">
                    {isRunning ? 'Analyzing request and planning steps' : statusHeadline}
                  </div>
                  {latestEventSummary && (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {latestEventSummary}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <ul className="space-y-2.5" aria-label="Run step checklist">
                {tasks.map((task) => {
                  const visual = classifyRunTaskState(task.status);
                  return (
                    <li key={task.id} className="flex items-start gap-2.5 text-xs">
                      <span className="mt-0.5 shrink-0">
                        {visual === 'done' ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600/80 dark:text-emerald-400/70" aria-hidden="true" />
                        ) : visual === 'active' ? (
                          <Loader2 className="w-4 h-4 text-blue-600 dark:text-blue-400 animate-spin" aria-hidden="true" />
                        ) : visual === 'failed' ? (
                          <XCircle className="w-4 h-4 text-red-600 dark:text-red-400" aria-hidden="true" />
                        ) : (
                          <Circle className="w-4 h-4 text-slate-300 dark:text-slate-600" aria-hidden="true" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div
                          className={
                            visual === 'active'
                              ? 'font-medium text-slate-900 dark:text-slate-50'
                              : visual === 'done'
                              ? 'text-slate-500 dark:text-slate-400'
                              : visual === 'failed'
                              ? 'font-medium text-red-700 dark:text-red-300'
                              : 'text-slate-500 dark:text-slate-500'
                          }
                        >
                          {task.title}
                        </div>
                        {(task.agentName || task.roleLabel) && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {[task.agentName, task.modelDisplayName, task.roleLabel].filter(Boolean).join(' · ')}
                          </div>
                        )}
                        {task.resultSummary && visual !== 'pending' && (
                          <div className="text-[11px] text-slate-600 dark:text-slate-300 line-clamp-2">
                            {task.resultSummary}
                          </div>
                        )}
                        {visual === 'active' && task.liveStreamText && (
                          <pre className="mt-1 p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-600 dark:text-slate-300 whitespace-pre-wrap line-clamp-4">
                            {task.liveStreamText.slice(-500)}
                          </pre>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            {children}
          </div>
        </div>
      )}
    </div>
  );
}
