import { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Cpu,
  GitBranch,
  Layers,
  Loader2,
  ShieldCheck,
  Sliders,
  Users,
} from 'lucide-react';
import { summarizeTeamRoster } from '../core/teamAssembly';
import type { ExecutionDiscipline, RoleTemplate } from '../core/types';
import type { CatalogModelWithRec } from './ModelCatalogScreen';
import type { SavedTeam } from './TeamEditorScreen';

interface TeamAssemblyPanelProps {
  teams: SavedTeam[];
  activeTeamId: string | null;
  onChangeActiveTeam: (teamId: string) => void;
  modelPool: CatalogModelWithRec[];
  roles?: RoleTemplate[];
  maxConcurrency: number;
  onChangeMaxConcurrency: (val: number) => void;
  executionDiscipline?: ExecutionDiscipline;
  onChangeExecutionDiscipline?: (val: ExecutionDiscipline) => void;
  onAutoAssemble?: () => Promise<void> | void;
  autoAssembling?: boolean;
  onOpenTeamsStudio?: () => void;
  compact?: boolean;
}

export function TeamAssemblyPanel({
  teams,
  activeTeamId,
  onChangeActiveTeam,
  modelPool,
  roles = [],
  maxConcurrency,
  onChangeMaxConcurrency,
  executionDiscipline,
  onChangeExecutionDiscipline,
  onAutoAssemble,
  autoAssembling = false,
  onOpenTeamsStudio,
  compact = false,
}: TeamAssemblyPanelProps) {
  const selectedTeam = teams.find((t) => t.id === (activeTeamId ?? teams[0]?.id)) ?? teams[0] ?? null;

  const summary = useMemo(
    () => summarizeTeamRoster(selectedTeam?.agents ?? [], modelPool, roles),
    [selectedTeam, modelPool, roles]
  );

  return (
    <div className="space-y-3 text-xs">
      {/* Header: Team Orchestration Switcher + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <GitBranch className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
              Build Squad
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {selectedTeam
                ? `${summary.totalAgents} agents · ${summary.distinctModelCount} model${summary.distinctModelCount === 1 ? '' : 's'} · ${maxConcurrency} workers`
                : 'No engineering team configured'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onAutoAssemble && (
            <button
              type="button"
              disabled={autoAssembling}
              onClick={() => void onAutoAssemble()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-md transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              {autoAssembling ? (
                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
              ) : (
                <Cpu className="w-3 h-3 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
              )}
              <span>{autoAssembling ? 'Assembling...' : 'Auto-assemble'}</span>
            </button>
          )}
          {onOpenTeamsStudio && (
            <button
              type="button"
              onClick={onOpenTeamsStudio}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap"
            >
              <span>Team Studio</span>
              <ArrowRight className="w-3 h-3" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Team Selector Strip */}
      {teams.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Select engineering team">
          {teams.map((t) => {
            const active = selectedTeam?.id === t.id;
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={active}
                onClick={() => onChangeActiveTeam(t.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-500'
                }`}
              >
                {active && <Check className="w-3 h-3 shrink-0" aria-hidden="true" />}
                <span className="truncate max-w-[160px]">{t.name}</span>
                <span className={`tabular-nums text-[10px] ${active ? 'opacity-75' : 'text-slate-400 dark:text-slate-500'}`}>
                  ({t.agents.length})
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Flat Hairline-Divided Squad Roster Table */}
      {summary.coordinator ? (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800 bg-white dark:bg-slate-950/40 overflow-hidden">
          {/* Lead Coordinator Row */}
          <div className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-50/70 dark:bg-slate-900/60">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded bg-slate-900 text-white dark:bg-indigo-500 font-mono text-[10px] font-semibold shrink-0">
                L1
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {summary.coordinator.name}
                  </span>
                  <span className="text-[10px] font-medium text-indigo-600 dark:text-indigo-400 shrink-0">
                    Coordinator
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  Decomposes DAG &amp; verifies integration
                </div>
              </div>
            </div>
            <div className="text-right shrink-0 max-w-[170px]">
              <div className={`font-medium truncate ${summary.coordinator.isModelAvailable ? 'text-slate-800 dark:text-slate-200' : 'text-amber-700 dark:text-amber-400'}`}>
                {summary.coordinator.modelDisplayName}
              </div>
              {summary.coordinator.connectionLabel && (
                <div className="text-[10px] text-slate-400 dark:text-slate-500 truncate">
                  {summary.coordinator.connectionLabel}
                </div>
              )}
            </div>
          </div>

          {/* Specialists Rows */}
          {summary.specialists.map((sp) => (
            <div
              key={sp.id}
              className="flex items-center justify-between gap-2 px-3 py-1.5"
            >
              <div className="min-w-0 flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-slate-300 dark:bg-slate-600 shrink-0" aria-hidden="true" />
                <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                  {sp.name}
                </span>
                <span className="text-[10px] text-slate-500 dark:text-slate-400 truncate hidden sm:inline">
                  · {sp.primaryRoleLabel}
                </span>
              </div>
              <div className="text-right shrink-0 max-w-[160px]">
                <span
                  className={`text-[11px] font-medium truncate block ${
                    sp.isModelAvailable
                      ? 'text-slate-600 dark:text-slate-300'
                      : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {sp.modelDisplayName}
                </span>
              </div>
            </div>
          ))}

          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-slate-50/50 dark:bg-slate-900/40 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck
                className={`w-3.5 h-3.5 shrink-0 ${
                  summary.crossModelReady ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                }`}
                aria-hidden="true"
              />
              <span>
                {summary.crossModelReady
                  ? `Cross-model adversarial QA active (${summary.distinctModelCount} models)`
                  : summary.unavailableCount > 0
                  ? 'Re-assign offline routes or click Auto-assemble'
                  : 'Single-model squad · add diverse routes for cross-model QA'}
              </span>
            </span>
            {summary.unavailableCount > 0 && (
              <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{summary.unavailableCount} offline</span>
              </span>
            )}
          </div>
        </div>
      ) : (
        <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 px-3 py-2.5 flex items-center gap-2 text-slate-600 dark:text-slate-300">
          <Users className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
          <span>Auto-assemble a squad from your active models or configure specialists manually.</span>
        </div>
      )}

      {/* Parallel Workers + Build Approach Controls (Single Flat Strip) */}
      <div className={`grid gap-2 ${onChangeExecutionDiscipline && !compact ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
        <div className="px-3 py-2 rounded-lg bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="font-medium text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
              <span>Parallel workers</span>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {[2, 4, 8].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => onChangeMaxConcurrency(preset)}
                className={`px-2 py-1 text-[11px] font-medium rounded border tabular-nums transition-colors ${
                  maxConcurrency === preset
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400'
                }`}
              >
                {preset}x
              </button>
            ))}
            <div className="inline-flex items-center ml-1 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900">
              <button
                type="button"
                aria-label="Decrease parallel workers"
                onClick={() => onChangeMaxConcurrency(Math.max(1, maxConcurrency - 1))}
                className="w-6 h-6 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-l"
              >
                −
              </button>
              <span className="w-6 text-center text-[11px] font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {maxConcurrency}
              </span>
              <button
                type="button"
                aria-label="Increase parallel workers"
                onClick={() => onChangeMaxConcurrency(Math.min(12, maxConcurrency + 1))}
                className="w-6 h-6 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-r"
              >
                +
              </button>
            </div>
          </div>
        </div>

        {onChangeExecutionDiscipline && (
          <div className="px-3 py-2 rounded-lg bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div className="font-medium text-slate-800 dark:text-slate-200 flex items-center gap-1.5 shrink-0">
              <Sliders className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
              <span>Approach</span>
            </div>
            <div className="flex items-center gap-1">
              {(
                [
                  ['both', 'Balanced'],
                  ['strict_adhesion', 'Strict'],
                  ['ai_reasoning', 'Architect'],
                ] as const
              ).map(([val, lbl]) => {
                const active = executionDiscipline === val;
                return (
                  <button
                    key={val}
                    type="button"
                    onClick={() => onChangeExecutionDiscipline(val)}
                    className={`px-2 py-1 rounded border text-[11px] font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400'
                    }`}
                  >
                    {lbl}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
