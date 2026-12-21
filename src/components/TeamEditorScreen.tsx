import { useEffect, useRef, useState } from 'react';
import {
  Plus,
  Copy,
  Trash2,
  Cpu,
  Sliders,
  CheckCircle2,
  AlertTriangle,
  Save,
  Sparkles,
  Loader2,
  ChevronDown,
  ChevronUp,
  GitBranch,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { RoleTemplate, TeamAgent } from '../core/types';
import { summarizeTeamRoster } from '../core/teamAssembly';
import type { CatalogModelWithRec } from './ModelCatalogScreen';
import { ModelPickerDropdown } from './ModelPickerDropdown';
import { CORE_DEFAULT_ROLE_IDS } from '../core/roleAnalyzer';

export interface SavedTeam {
  id: string;
  name: string;
  description: string;
  is_template: number;
  config_version: number;
  confirmed_at: string | null;
  agents: Array<
    TeamAgent & {
      modelDisplayName?: string;
      connectionLabel?: string;
      compatibilityWarnings?: string[];
    }
  >;
}

interface TeamEditorScreenProps {
  selectedRoutes: CatalogModelWithRec[];
  teams: SavedTeam[];
  roles: RoleTemplate[];
  onRefreshTeams: () => Promise<void>;
  onSelectActiveTeam: (teamId: string) => void;
}

export function TeamEditorScreen({
  selectedRoutes,
  teams,
  roles,
  onRefreshTeams,
  onSelectActiveTeam,
}: TeamEditorScreenProps) {
  const [editingTeamId, setEditingTeamId] = useState<string | null>(teams[0]?.id ?? null);
  const [teamName, setTeamName] = useState('Core Engineering Team');
  const [description, setDescription] = useState('');
  const [agents, setAgents] = useState<
    Array<{
      id: string;
      name: string;
      roleIds: string[];
      modelRouteId: string;
      systemPromptOverride: string;
      tools: string[];
      workspacePolicy: string;
      costHint: string;
      isCoordinator: boolean;
      explanation?: string;
    }>
  >([]);
  const [allCatalog, setAllCatalog] = useState<CatalogModelWithRec[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [assembling, setAssembling] = useState(false);
  const [preferFreeAuto, setPreferFreeAuto] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [localRoles, setLocalRoles] = useState<RoleTemplate[]>(roles);
  const [customRoleInput, setCustomRoleInput] = useState<{ [agentIdx: number]: string }>({});
  const [analyzingRoleIdx, setAnalyzingRoleIdx] = useState<number | null>(null);
  const [showAddRoleIdx, setShowAddRoleIdx] = useState<{ [agentIdx: number]: boolean }>({});
  const [showMoreRolesIdx, setShowMoreRolesIdx] = useState<{ [agentIdx: number]: boolean }>({});
  const [showRoleMatrixIdx, setShowRoleMatrixIdx] = useState<{ [agentIdx: number]: boolean }>({});

  useEffect(() => {
    setLocalRoles(roles);
  }, [roles]);

  const loadedTeamIdRef = useRef<string | null>(null);

  useEffect(() => {
    apiFetch<{ models: CatalogModelWithRec[] }>('/api/catalog')
      .then((res) => setAllCatalog(res.models))
      .catch(() => {});
  }, [teams]);

  useEffect(() => {
    if (editingTeamId) {
      const t = teams.find((tm) => tm.id === editingTeamId);
      if (t && (loadedTeamIdRef.current !== editingTeamId || !dirty)) {
        setTeamName(t.name);
        setDescription(t.description);
        setAgents(
          t.agents.map((a) => ({
            id: a.id,
            name: a.name,
            roleIds: Array.isArray(a.roleIds) ? a.roleIds : [],
            modelRouteId: a.modelRouteId,
            systemPromptOverride: a.systemPromptOverride,
            tools: a.tools,
            workspacePolicy: a.workspacePolicy,
            costHint: a.costHint,
            isCoordinator: a.isCoordinator,
          }))
        );
        setDirty(false);
        loadedTeamIdRef.current = editingTeamId;
      }
    } else {
      if (loadedTeamIdRef.current !== null) {
        loadedTeamIdRef.current = null;
      } else if (!dirty && selectedRoutes.length > 0 && agents.length === 0) {
        setAgents(
          selectedRoutes.map((r, idx) => ({
            id: `draft_${idx}_${Date.now()}`,
            name: idx === 0 ? 'Coordinator' : `Engineer ${idx}`,
            roleIds: [idx === 0 ? 'coordinator' : 'fullstack'],
            modelRouteId: r.routeId,
            systemPromptOverride: '',
            tools: roles.find((rl) => rl.id === (idx === 0 ? 'coordinator' : 'fullstack'))?.defaultTools ?? [],
            workspacePolicy: 'isolated_branch',
            costHint: r.pricingCategory === 'free' ? 'Free ($0/$0)' : r.pricingCategory === 'paid' ? `$${r.inputPricePerM}/$${r.outputPricePerM}` : 'Unknown',
            isCoordinator: idx === 0,
          }))
        );
        setDirty(true);
      }
    }
  }, [editingTeamId, teams, dirty, selectedRoutes, roles, agents.length]);

  const modelPool = allCatalog.length > 0 ? allCatalog : selectedRoutes;
  const rosterSummary = summarizeTeamRoster(agents, modelPool, localRoles);

  function addAgent() {
    const defaultModel = selectedRoutes[0] || modelPool[0];
    const role = roles.find((r) => r.id === 'fullstack') ?? roles[0];
    setAgents((prev) => [
      ...prev,
      {
        id: `new_${Date.now()}_${prev.length}`,
        name: `Agent ${prev.length + 1}`,
        roleIds: role ? [role.id] : ['fullstack'],
        modelRouteId: defaultModel?.routeId || '',
        systemPromptOverride: '',
        tools: role?.defaultTools ?? ['list_files', 'read_file', 'write_file', 'run_command', 'submit_task'],
        workspacePolicy: 'isolated_branch',
        costHint: '',
        isCoordinator: prev.length === 0,
      },
    ]);
    setDirty(true);
  }

  function duplicateAgent(index: number) {
    const src = agents[index];
    if (!src) return;
    const copy = {
      ...src,
      id: `dup_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: `${src.name} (Copy)`,
      isCoordinator: false,
    };
    setAgents((prev) => [...prev.slice(0, index + 1), copy, ...prev.slice(index + 1)]);
    setDirty(true);
  }

  function removeAgent(index: number) {
    setAgents((prev) => prev.filter((_, i) => i !== index));
    setDirty(true);
  }

  function toggleRole(agentIdx: number, roleId: string) {
    setAgents((prev) =>
      prev.map((ag, i) => {
        if (i !== agentIdx) return ag;
        const curRoles = Array.isArray(ag.roleIds) ? ag.roleIds : [];
        const has = curRoles.includes(roleId);
        const nextRoles = has ? curRoles.filter((r) => r !== roleId) : [...curRoles, roleId];
        return {
          ...ag,
          roleIds: nextRoles.length > 0 ? nextRoles : [roleId],
          isCoordinator: nextRoles.includes('coordinator') ? true : ag.isCoordinator,
        };
      })
    );
    setDirty(true);
  }

  async function handleAnalyzeAndConfigureRole(agentIdx: number) {
    const roleName = (customRoleInput[agentIdx] || '').trim();
    if (!roleName) return;
    setAnalyzingRoleIdx(agentIdx);
    setErrorMsg(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        role: RoleTemplate;
        recommendedRouteId: string | null;
        recommendedModelName: string | null;
        recommendationReason: string;
        roles: RoleTemplate[];
      }>('/api/roles/analyze', {
        method: 'POST',
        body: JSON.stringify({ name: roleName }),
      });

      if (res.roles) {
        setLocalRoles(res.roles);
      }

      setAgents((prev) =>
        prev.map((a, i) => {
          if (i !== agentIdx) return a;
          const currentRoleIds = a.roleIds || [];
          const updatedRoleIds = currentRoleIds.includes(res.role.id)
            ? currentRoleIds
            : [...currentRoleIds, res.role.id];
          return {
            ...a,
            roleIds: updatedRoleIds,
            modelRouteId: res.recommendedRouteId || a.modelRouteId,
            explanation: res.recommendationReason,
          };
        })
      );

      setCustomRoleInput((prev) => ({ ...prev, [agentIdx]: '' }));
      setShowAddRoleIdx((prev) => ({ ...prev, [agentIdx]: false }));
      setDirty(true);
      setStatusMsg(res.recommendationReason);
      setTimeout(() => setStatusMsg(null), 6000);
      void onRefreshTeams();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to analyze custom role.');
    } finally {
      setAnalyzingRoleIdx(null);
    }
  }

  async function handleDeleteCustomRole(roleId: string) {
    try {
      const res = await apiFetch<{ ok: boolean; roles: RoleTemplate[] }>(`/api/roles/${roleId}`, {
        method: 'DELETE',
      });
      if (res.roles) {
        setLocalRoles(res.roles);
      }
      setAgents((prev) =>
        prev.map((a) => ({
          ...a,
          roleIds: (a.roleIds || []).filter((id) => id !== roleId),
        }))
      );
      setDirty(true);
      void onRefreshTeams();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete custom role.');
    }
  }

  async function handleAutoStaff() {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await apiFetch<{
        proposedAgents: Array<{
          id: string;
          name: string;
          roleIds: string[];
          modelRouteId: string;
          tools: string[];
          isCoordinator: boolean;
          costHint: string;
          explanation: string;
        }>;
      }>('/api/teams/auto-staff', {
        method: 'POST',
        body: JSON.stringify({
          preferFreeOnly: preferFreeAuto,
          selectedRouteIds: selectedRoutes.map((s) => s.routeId),
        }),
      });
      setAgents(
        res.proposedAgents.map((p) => ({
          ...p,
          systemPromptOverride: '',
          workspacePolicy: 'isolated_branch',
        }))
      );
      setDirty(true);
      setStatusMsg('Proposed staffing loaded. Review model explanations and confirm assignments to save.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Auto-staffing failed.');
    }
  }

  async function handleAssembleDreamTeam() {
    setAssembling(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await apiFetch<{ teamId: string; agentCount: number }>('/api/teams/auto-assemble', {
        method: 'POST',
        body: JSON.stringify({ crossModelAdversarial: true }),
      });
      await onRefreshTeams();
      setEditingTeamId(res.teamId);
      onSelectActiveTeam(res.teamId);
      setDirty(false);
      setStatusMsg(
        `Recommended engineering team assembled (${res.agentCount} specialized agents across your active provider keys) and confirmed as active.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to assemble recommended team.');
    } finally {
      setAssembling(false);
    }
  }

  async function saveTeam(confirm: boolean) {
    if (!teamName.trim() || agents.length === 0) {
      setErrorMsg('Team name and at least one agent are required.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await apiFetch<{ id: string }>('/api/teams', {
        method: 'POST',
        body: JSON.stringify({
          id: editingTeamId ?? undefined,
          name: teamName.trim(),
          description,
          confirm,
          agents,
        }),
      });
      setEditingTeamId(res.id);
      setDirty(false);
      await onRefreshTeams();
      onSelectActiveTeam(res.id);
      setStatusMsg(confirm ? 'Team roster saved and confirmed for runs.' : 'Team draft saved.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save team.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Agent Teams
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Assemble a coordinator and specialist squad for parallel coding, review, and verification runs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={assembling}
            onClick={() => void handleAssembleDreamTeam()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-indigo-700 dark:text-indigo-300 bg-indigo-50/70 dark:bg-indigo-950/35 border border-indigo-200 dark:border-indigo-800/70 rounded-lg hover:bg-indigo-100/80 dark:hover:bg-indigo-900/45 disabled:opacity-50 whitespace-nowrap transition-colors"
          >
            <Cpu className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{assembling ? 'Building team...' : 'Auto-build best team'}</span>
          </button>
          <button
            type="button"
            onClick={() => saveTeam(false)}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap transition-colors"
          >
            <Save className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Save draft</span>
          </button>
          <button
            type="button"
            onClick={() => saveTeam(true)}
            disabled={saving || agents.length === 0}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 disabled:opacity-50 rounded-lg whitespace-nowrap transition-colors shadow-xs"
          >
            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Save &amp; activate</span>
          </button>
        </div>
      </div>

      {modelPool.length <= 1 && (
        <div className="p-3.5 text-xs text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-xl flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
          <span>
            Only {modelPool.length} model route is available in your catalog. Connect additional provider keys in Integrations to enable diverse multi-model teams and cross-model adversarial verification.
          </span>
        </div>
      )}

      {/* Saved Teams Selector + Auto-staff bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-xs">
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor="team-select" className="text-xs font-medium text-slate-600 dark:text-slate-400">
            Team:
          </label>
          <select
            id="team-select"
            value={editingTeamId ?? ''}
            onChange={(e) => setEditingTeamId(e.target.value || null)}
            className="px-3 py-1.5 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
          >
            <option value="">Unsaved / New Team</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.agents.length} agents{t.confirmed_at ? ' · Active' : ' · Draft'})
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => {
              setEditingTeamId(null);
              setTeamName('New Custom Team');
              setAgents([]);
              setDirty(true);
            }}
            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap transition-colors"
          >
            + New
          </button>
          {dirty && (
            <span className="text-xs font-medium text-amber-700 dark:text-amber-400">
              Unsaved changes
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={preferFreeAuto}
              onChange={(e) => setPreferFreeAuto(e.target.checked)}
              className="accent-indigo-600 dark:accent-indigo-500"
            />
            <span>Prefer Free ($0) models</span>
          </label>
          <button
            type="button"
            onClick={handleAutoStaff}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap transition-colors"
          >
            <Sliders className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
            <span>Fill roles automatically</span>
          </button>
        </div>
      </div>

      {statusMsg && (
        <div role="status" className="p-3 text-xs text-emerald-800 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 rounded-lg">
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div role="alert" className="p-3 text-xs text-red-800 dark:text-red-200 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg">
          {errorMsg}
        </div>
      )}

      {/* Team Metadata */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="team-name-input" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
            Team name
          </label>
          <input
            id="team-name-input"
            type="text"
            value={teamName}
            onChange={(e) => {
              setTeamName(e.target.value);
              setDirty(true);
            }}
            className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
          />
        </div>
        <div>
          <label htmlFor="team-desc-input" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
            Description (optional)
          </label>
          <input
            id="team-desc-input"
            type="text"
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
              setDirty(true);
            }}
            placeholder="Optional team focus or notes"
            className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
          />
        </div>
      </div>

      {/* Squad Architecture Summary */}
      {agents.length > 0 && (
        <section
          aria-label="Squad architecture overview"
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-3 shadow-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-indigo-500/10 dark:bg-indigo-400/15 text-indigo-600 dark:text-indigo-400">
                <GitBranch className="w-4 h-4" aria-hidden="true" />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Execution Topology
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Lead Coordinator decomposes work into parallel specialist branches with cross-model QA.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 tabular-nums">
              <ShieldCheck
                className={`w-4 h-4 ${
                  rosterSummary.crossModelReady ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                }`}
                aria-hidden="true"
              />
              <span>
                {rosterSummary.crossModelReady
                  ? `Cross-model QA ready (${rosterSummary.distinctModelCount} models)`
                  : rosterSummary.unavailableCount > 0
                  ? `${rosterSummary.unavailableCount} offline route${rosterSummary.unavailableCount === 1 ? '' : 's'} — click Auto-build best team`
                  : 'Single-model squad'}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500 dark:text-slate-400">Squad size</div>
              <div className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                {rosterSummary.totalAgents} {rosterSummary.totalAgents === 1 ? 'agent' : 'agents'}
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500 dark:text-slate-400">Lead Coordinator</div>
              <div className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                {rosterSummary.coordinator?.name ?? 'None'}
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500 dark:text-slate-400">Distinct models</div>
              <div className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                {rosterSummary.distinctProviderCount > 0
                  ? `${rosterSummary.distinctModelCount} across ${rosterSummary.distinctProviderCount} ${rosterSummary.distinctProviderCount === 1 ? 'provider' : 'providers'}`
                  : `${rosterSummary.distinctModelCount} configured (0 active)`}
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500 dark:text-slate-400">Suggested concurrency</div>
              <div className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                {rosterSummary.recommendedWorkers}x parallel workers
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Agent Roster Cards */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Users className="w-4 h-4 text-slate-600 dark:text-slate-300" aria-hidden="true" />
            <span>Team Specialists ({agents.length})</span>
          </h2>
          <button
            type="button"
            onClick={addAgent}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap transition-colors shadow-2xs"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Add specialist</span>
          </button>
        </div>

        {agents.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-sm text-slate-600 dark:text-slate-400">
            No specialists on this team yet. Click Auto-build best team above or add a specialist manually.
          </div>
        ) : (
          <div className="space-y-3">
            {agents.map((ag, idx) => {
              const matchedModel = modelPool.find((m) => m.routeId === ag.modelRouteId);
              return (
                <div
                  key={ag.id}
                  className={`rounded-xl p-4 sm:p-5 space-y-4 shadow-xs border transition-colors ${
                    ag.isCoordinator
                      ? 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 border-l-2 border-l-indigo-600 dark:border-l-indigo-500'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-3 flex-1 min-w-0">
                      {ag.isCoordinator && (
                        <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-slate-900 dark:bg-indigo-600 text-white text-[10px] font-mono font-bold shrink-0">
                          L1
                        </span>
                      )}
                      <input
                        type="text"
                        value={ag.name}
                        aria-label={`Agent ${idx + 1} name`}
                        onChange={(e) => {
                          const val = e.target.value;
                          setAgents((prev) => prev.map((a, i) => (i === idx ? { ...a, name: val } : a)));
                          setDirty(true);
                        }}
                        className="px-3 py-1.5 text-sm font-semibold bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                      />
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                        <input
                          type="radio"
                          name="team-coordinator"
                          checked={ag.isCoordinator}
                          onChange={() => {
                            setAgents((prev) =>
                              prev.map((a, i) => ({ ...a, isCoordinator: i === idx }))
                            );
                            setDirty(true);
                          }}
                          className="accent-indigo-600 dark:accent-indigo-500"
                        />
                        <span>Lead coordinator</span>
                      </label>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => duplicateAgent(idx)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                      >
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Duplicate</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => removeAgent(idx)}
                        aria-label={`Remove ${ag.name}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900 rounded-md hover:bg-red-50 dark:hover:bg-red-950/40 whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Remove</span>
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                        Assigned model
                      </label>
                      <ModelPickerDropdown
                        modelPool={modelPool}
                        selectedRouteId={ag.modelRouteId}
                        onSelect={(routeId) => {
                          setAgents((prev) =>
                            prev.map((a, i) => (i === idx ? { ...a, modelRouteId: routeId } : a))
                          );
                          setDirty(true);
                        }}
                        placeholder="Select a model..."
                      />
                      {((ag.modelRouteId && !matchedModel && allCatalog.length > 0) || (matchedModel && !matchedModel.available)) && (
                        <div className="mt-1 text-xs text-amber-700 dark:text-amber-400 flex items-center gap-1">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>Assigned model is unavailable. Pick an active model or click Auto-build best team.</span>
                        </div>
                      )}
                      {ag.explanation && (
                        <div className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">
                          Why chosen: {ag.explanation}
                        </div>
                      )}
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1.5 gap-2">
                        <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                          Roles ({(ag.roleIds ?? []).length})
                        </span>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => setShowRoleMatrixIdx((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                            className="text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:underline"
                          >
                            {showRoleMatrixIdx[idx] ? 'Done editing' : 'Edit roles'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowAddRoleIdx((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                          >
                            <Sparkles className="w-3 h-3 text-amber-500" />
                            <span>+ Custom role</span>
                          </button>
                        </div>
                      </div>

                      {/* Custom role input & AI analysis bar */}
                      {showAddRoleIdx[idx] && (
                        <div className="mb-2.5 p-2.5 bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-700 rounded-xl space-y-2">
                          <div className="text-[11px] font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                            <span>AI Role Analyzer &amp; Model Configurator</span>
                          </div>
                          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5">
                            <input
                              type="text"
                              value={customRoleInput[idx] || ''}
                              onChange={(e) => setCustomRoleInput((prev) => ({ ...prev, [idx]: e.target.value }))}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  void handleAnalyzeAndConfigureRole(idx);
                                }
                              }}
                              placeholder="e.g. Smart Contract Auditor, SEO Specialist, Flutter Dev..."
                              className="flex-1 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-slate-500 text-slate-900 dark:text-slate-100"
                            />
                            <button
                              type="button"
                              disabled={!(customRoleInput[idx] || '').trim() || analyzingRoleIdx === idx}
                              onClick={() => void handleAnalyzeAndConfigureRole(idx)}
                              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 rounded-lg disabled:opacity-50 transition-colors whitespace-nowrap min-h-[34px]"
                            >
                              {analyzingRoleIdx === idx ? (
                                <>
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                  <span>Analyzing &amp; Matching...</span>
                                </>
                              ) : (
                                <>
                                  <Sparkles className="w-3 h-3" />
                                  <span>Analyze &amp; Configure</span>
                                </>
                              )}
                            </button>
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">
                            AI extracts tools, required capabilities (reasoning, vision, tools), and automatically selects the optimal model route.
                          </div>
                        </div>
                      )}

                      {/* Compact Assigned Roles View vs Full Role Matrix */}
                      <div className="flex flex-wrap gap-1.5">
                        {localRoles
                          .filter((r) =>
                            showRoleMatrixIdx[idx]
                              ? (CORE_DEFAULT_ROLE_IDS as readonly string[]).includes(r.id)
                              : (ag.roleIds ?? []).includes(r.id) && !r.id.startsWith('custom_')
                          )
                          .map((r) => {
                            const active = (ag.roleIds ?? []).includes(r.id);
                            return (
                              <button
                                key={r.id}
                                type="button"
                                onClick={() => toggleRole(idx, r.id)}
                                className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                                  active
                                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                                    : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-500'
                                }`}
                              >
                                {r.name}
                              </button>
                            );
                          })}

                        {/* Custom Roles */}
                        {localRoles
                          .filter((r) => r.id.startsWith('custom_') && (showRoleMatrixIdx[idx] || (ag.roleIds ?? []).includes(r.id)))
                          .map((r) => {
                            const active = (ag.roleIds ?? []).includes(r.id);
                            return (
                              <span
                                key={r.id}
                                className={`inline-flex items-center gap-1 pl-2.5 pr-1 py-0.5 text-xs font-medium rounded-md border transition-colors ${
                                  active
                                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                                    : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => toggleRole(idx, r.id)}
                                  className="hover:underline"
                                >
                                  {r.name}
                                </button>
                                <span className={`text-[9px] px-1 py-0.2 rounded ${active ? 'bg-slate-700 text-slate-100 dark:bg-slate-300 dark:text-slate-900' : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>
                                  Custom
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteCustomRole(r.id)}
                                  title={`Delete ${r.name}`}
                                  aria-label={`Delete custom role ${r.name}`}
                                  className="p-0.5 hover:text-red-500 rounded"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </span>
                            );
                          })}

                        {(ag.roleIds ?? []).length === 0 && !showRoleMatrixIdx[idx] && (
                          <span className="text-xs text-slate-400 dark:text-slate-500">
                            No roles assigned yet
                          </span>
                        )}
                      </div>

                      {/* Optional secondary pre-built roles (visible only when editing roles) */}
                      {showRoleMatrixIdx[idx] && (() => {
                        const secondary = localRoles.filter(
                          (r) => !(CORE_DEFAULT_ROLE_IDS as readonly string[]).includes(r.id) && !r.id.startsWith('custom_')
                        );
                        if (secondary.length === 0) return null;
                        return (
                          <div className="mt-2">
                            <button
                              type="button"
                              onClick={() => setShowMoreRolesIdx((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                              className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                            >
                              <span>{showMoreRolesIdx[idx] ? 'Hide secondary roles' : `More pre-built roles (${secondary.length})`}</span>
                              {showMoreRolesIdx[idx] ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                            </button>
                            {showMoreRolesIdx[idx] && (
                              <div className="flex flex-wrap gap-1.5 mt-1.5 pt-1.5 border-t border-slate-200/70 dark:border-slate-800">
                                {secondary.map((r) => {
                                  const active = (ag.roleIds ?? []).includes(r.id);
                                  return (
                                    <button
                                      key={r.id}
                                      type="button"
                                      onClick={() => toggleRole(idx, r.id)}
                                      className={`px-2 py-0.5 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap ${
                                        active
                                          ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                                          : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800 hover:border-slate-400'
                                      }`}
                                    >
                                      {r.name}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
