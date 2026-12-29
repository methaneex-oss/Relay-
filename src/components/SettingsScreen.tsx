import { useEffect, useState, type FormEvent } from 'react';
import {
  User,
  Users,
  Cpu,
  BarChart3,
  RotateCcw,
  Save,
  Plug,
  Trash2,
  RefreshCw,
  Database,
  ChevronDown,
  ChevronUp,
  KeyRound,
  Copy,
  Check,
  Server,
  Sparkles,
  Wand2,
  Terminal,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { humanizeRunStatus } from '../core/formatting';
import { buildAgentMcpSnippets, type AgentMcpSnippetTab } from '../core/mcpClientConfig';
import { describeSandboxExecutionTopology, describeWorkspaceStorageTopology } from '../core/platformTopology';
import type {
  CloudPersistenceStatus,
  ExecutionDiscipline,
  ExperienceMode,
  ExperienceModeProfile,
  HumanRolePreset,
  McpServerConfig,
  OrchestrationConfig,
  PlatformTopology,
  RunnerCapabilities,
  RuntimeProfile,
  SystemAiConfig,
  SystemAiRecommendation,
} from '../core/types';
import type { AuthUser } from './AuthScreen';
import type { CatalogModelWithRec } from './ModelCatalogScreen';

interface SettingsScreenProps {
  user: AuthUser;
  theme: 'light' | 'dark' | 'system';
  effectiveMode?: 'non_coder' | 'coder';
  experienceModes?: Record<string, ExperienceModeProfile>;
  availableModels?: CatalogModelWithRec[];
  systemAiConfig?: SystemAiConfig | null;
  systemAiActiveRoute?: {
    routeId: string;
    displayName: string;
    providerId: string;
    providerModelId: string;
    connectionLabel: string;
  } | null;
  onSwitchExperienceMode?: (mode: ExperienceMode) => Promise<void>;
  onAutoAssembleTeam?: () => Promise<void>;
  onNavigate?: (view: string) => void;
  onChangeTheme: (theme: 'light' | 'dark' | 'system') => Promise<void>;
  onConfigSaved: () => Promise<void>;
}

type SettingsTab = 'profile' | 'ai' | 'workspace' | 'storage' | 'usage';

const DEFAULT_ORCH: OrchestrationConfig = {
  coordinatorPlanningGuidance: '',
  workerSyncGuidance: '',
  reviewSyncGuidance: '',
  enableModelFallback: true,
  maxModelRetries: 2,
  retryBaseDelayMs: 900,
  enableAiSuggestions: true,
  maxAiSuggestions: 4,
  executionDiscipline: 'both',
  continuousRunRecovery: true,
};

const DEFAULT_SYSTEM_AI: SystemAiConfig = {
  enabled: true,
  modelRouteId: 'auto',
  autoAdaptUi: true,
  smartEscalationPrompt: true,
  autoRecommendSetup: true,
  defaultExperienceMode: 'non_coder',
};

export function SettingsScreen({
  user,
  theme,
  effectiveMode = 'non_coder',
  experienceModes,
  availableModels = [],
  systemAiConfig,
  systemAiActiveRoute,
  onSwitchExperienceMode,
  onAutoAssembleTeam,
  onNavigate,
  onChangeTheme,
  onConfigSaved,
}: SettingsScreenProps) {
  const [tab, setTab] = useState<SettingsTab>('profile');
  const [displayName, setDisplayName] = useState(user.name);
  const [switchingExperienceMode, setSwitchingExperienceMode] = useState<ExperienceMode | null>(null);
  const [rotatingKey, setRotatingKey] = useState(false);
  const [issuedAccessKey, setIssuedAccessKey] = useState<{ key: string; hint: string } | null>(null);
  const [copiedAccessKey, setCopiedAccessKey] = useState(false);

  const [members, setMembers] = useState<Array<{ id: string; email: string; name: string; preset_role: string; status: string }>>([]);
  const [pendingInvites, setPendingInvites] = useState<Array<{ id: string; email: string; preset_role: string; expires_at: string; created_at: string }>>([]);
  const [lastInviteUrl, setLastInviteUrl] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<HumanRolePreset>('contributor');

  const [configSections, setConfigSections] = useState<
    Record<string, { value: unknown; version: number; updatedBy: string; updatedAt: string }>
  >({});
  const [selectedConfigKey, setSelectedConfigKey] = useState('branding');
  const [configDraftText, setConfigDraftText] = useState('');
  const [runnerCaps, setRunnerCaps] = useState<RunnerCapabilities | null>(null);
  const [topology, setTopology] = useState<PlatformTopology | null>(null);

  const [orchForm, setOrchForm] = useState<OrchestrationConfig>(DEFAULT_ORCH);
  const [savingOrch, setSavingOrch] = useState(false);
  const [sysAiForm, setSysAiForm] = useState<SystemAiConfig>(systemAiConfig ?? DEFAULT_SYSTEM_AI);
  const [savingSysAi, setSavingSysAi] = useState(false);
  const [recommendingSetup, setRecommendingSetup] = useState(false);
  const [setupRecommendation, setSetupRecommendation] = useState<SystemAiRecommendation | null>(null);
  const [applyingActionIdx, setApplyingActionIdx] = useState<number | null>(null);

  const [usageRuns, setUsageRuns] = useState<Array<{ id: string; project_name: string; status: string; usage_json: string; budget_json: string; created_at: string }>>([]);
  const [auditLogs, setAuditLogs] = useState<Array<{ id: string; actor_id: string; action: string; target_type: string; target_id: string; correlation_id: string; created_at: string }>>([]);
  const [mcpServers, setMcpServers] = useState<McpServerConfig[]>([]);
  const [mcpName, setMcpName] = useState('');
  const [mcpUrl, setMcpUrl] = useState('');
  const [mcpTransport, setMcpTransport] = useState<'streamable_http' | 'http_sse'>('streamable_http');
  const [mcpDesc, setMcpDesc] = useState('');
  const [savingMcp, setSavingMcp] = useState(false);
  const [syncingMcpId, setSyncingMcpId] = useState<string | null>(null);
  const [copiedSnippet, setCopiedSnippet] = useState<AgentMcpSnippetTab | null>(null);
  const [agentSnippetTab, setAgentSnippetTab] = useState<AgentMcpSnippetTab>('claude');

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [persistStatus, setPersistStatus] = useState<CloudPersistenceStatus | null>(null);
  const [syncingPersist, setSyncingPersist] = useState(false);
  const [showJsonEditor, setShowJsonEditor] = useState(false);

  async function loadConfig() {
    const res = await apiFetch<{
      sections?: typeof configSections;
      runnerCapabilities?: typeof runnerCaps;
    }>('/api/config');
    const sections = res.sections ?? {};
    setConfigSections(sections);
    setRunnerCaps(res.runnerCapabilities ?? null);
    if (sections[selectedConfigKey]) {
      setConfigDraftText(JSON.stringify(sections[selectedConfigKey].value, null, 2));
    }
    const orchVal = sections.orchestration?.value as Partial<OrchestrationConfig> | undefined;
    if (orchVal) {
      setOrchForm({
        ...DEFAULT_ORCH,
        ...orchVal,
      });
    }
    const sysAiVal = sections.systemAi?.value as Partial<SystemAiConfig> | undefined;
    if (sysAiVal) {
      setSysAiForm({
        ...DEFAULT_SYSTEM_AI,
        ...sysAiVal,
      });
    }
  }

  async function loadMcpServers() {
    const r = await apiFetch<{ servers: McpServerConfig[] }>('/api/mcp-servers');
    setMcpServers(r.servers ?? []);
  }

  async function loadPersistenceStatus() {
    try {
      const [pRes, topRes] = await Promise.all([
        apiFetch<{ status: CloudPersistenceStatus }>('/api/platform/persistence'),
        apiFetch<{ topology?: PlatformTopology }>('/api/platform/topology').catch(() => ({ topology: undefined })),
      ]);
      setPersistStatus(pRes.status);
      if (topRes.topology) setTopology(topRes.topology);
    } catch {
      // ignore if user lacks workspace:manage_config
    }
  }

  async function handleSyncPersistenceNow() {
    setSyncingPersist(true);
    setError(null);
    setNotice(null);
    try {
      const r = await apiFetch<{
        ok: boolean;
        snapshotBytes: number;
        syncedBlobs: number;
        status: CloudPersistenceStatus;
      }>('/api/platform/persistence/sync', { method: 'POST' });
      setPersistStatus(r.status);
      setNotice(
        `Synced platform snapshot (${Math.round(r.snapshotBytes / 1024)} KB) and ${r.syncedBlobs} new blob(s) to PostgreSQL.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PostgreSQL snapshot sync failed.');
    } finally {
      setSyncingPersist(false);
    }
  }

  useEffect(() => {
    void loadConfig().catch(() => {});
    void loadPersistenceStatus();
    void loadMcpServers().catch(() => {});
    apiFetch<{ members?: typeof members }>('/api/workspaces/current/members')
      .then((r) => setMembers(r.members ?? []))
      .catch(() => {});
    apiFetch<{ invites?: typeof pendingInvites }>('/api/workspaces/current/invites')
      .then((r) => setPendingInvites(r.invites ?? []))
      .catch(() => {});
    apiFetch<{ runs?: typeof usageRuns }>('/api/usage')
      .then((r) => setUsageRuns(r.runs ?? []))
      .catch(() => {});
    apiFetch<{ logs?: typeof auditLogs }>('/api/audit')
      .then((r) => setAuditLogs(r.logs ?? []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (configSections[selectedConfigKey]) {
      setConfigDraftText(JSON.stringify(configSections[selectedConfigKey].value, null, 2));
    }
  }, [selectedConfigKey, configSections]);

  async function handleSaveAccount(e: FormEvent) {
    e.preventDefault();
    setNotice(null);
    setError(null);
    try {
      await apiFetch('/api/account/preferences', {
        method: 'PATCH',
        body: JSON.stringify({ name: displayName }),
      });
      await onConfigSaved();
      setNotice('Profile saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save profile.');
    }
  }

  async function handleRotateAccessKey() {
    if (rotatingKey) return;
    setRotatingKey(true);
    setNotice(null);
    setError(null);
    try {
      const res = await apiFetch<{ accessKey: string; hint: string }>('/api/account/access-key', {
        method: 'POST',
      });
      setIssuedAccessKey({ key: res.accessKey, hint: res.hint });
      setCopiedAccessKey(false);
      setNotice('New Personal Access Key generated. Save it now — your previous key is deactivated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate Personal Access Key.');
    } finally {
      setRotatingKey(false);
    }
  }

  async function handleSaveOrch(e: FormEvent) {
    e.preventDefault();
    setNotice(null);
    setError(null);
    setSavingOrch(true);
    try {
      await apiFetch('/api/config/orchestration', {
        method: 'PUT',
        body: JSON.stringify({ value: orchForm }),
      });
      await loadConfig();
      await onConfigSaved();
      setNotice('AI behavior and retry settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save AI settings.');
    } finally {
      setSavingOrch(false);
    }
  }

  async function handleSelectExperienceMode(nextMode: ExperienceMode) {
    if (!onSwitchExperienceMode || switchingExperienceMode) return;
    setSwitchingExperienceMode(nextMode);
    setNotice(null);
    setError(null);
    try {
      await onSwitchExperienceMode(nextMode);
      const label = experienceModes?.[nextMode]?.label || nextMode;
      setNotice(`Workspace mode switched to ${label}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to switch experience mode.');
    } finally {
      setSwitchingExperienceMode(null);
    }
  }

  async function saveSystemAiConfig(nextConfig: SystemAiConfig) {
    setSavingSysAi(true);
    setNotice(null);
    setError(null);
    try {
      await apiFetch('/api/config/systemAi', {
        method: 'PUT',
        body: JSON.stringify({ value: nextConfig }),
      });
      await apiFetch('/api/system-ai/adapt', {
        method: 'POST',
        body: JSON.stringify({ experienceMode: user.experienceMode, forceRefresh: true }),
      }).catch(() => null);
      await loadConfig();
      await onConfigSaved();
      setNotice('Workspace System AI settings saved and applied.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save Workspace System AI settings.');
    } finally {
      setSavingSysAi(false);
    }
  }

  async function handleRecommendSetup() {
    if (recommendingSetup) return;
    setRecommendingSetup(true);
    setNotice(null);
    setError(null);
    try {
      const res = await apiFetch<{ recommendation: SystemAiRecommendation }>('/api/system-ai/recommend-setup', {
        method: 'POST',
      });
      setSetupRecommendation(res.recommendation);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to run System AI setup analysis.');
    } finally {
      setRecommendingSetup(false);
    }
  }

  async function handleApplyRecommendationAction(
    idx: number,
    action: SystemAiRecommendation['suggestions'][number]
  ) {
    if (applyingActionIdx !== null) return;
    setApplyingActionIdx(idx);
    setError(null);
    setNotice(null);
    try {
      if (action.actionType === 'switch_mode' && action.actionValue && onSwitchExperienceMode) {
        const next = action.actionValue as ExperienceMode;
        await onSwitchExperienceMode(next);
        setNotice(`Workspace mode updated to ${experienceModes?.[next]?.label || next}.`);
      } else if (action.actionType === 'set_system_model' && action.actionValue) {
        const nextCfg = { ...sysAiForm, modelRouteId: action.actionValue };
        setSysAiForm(nextCfg);
        await saveSystemAiConfig(nextCfg);
      } else if (action.actionType === 'assemble_team' && onAutoAssembleTeam) {
        await onAutoAssembleTeam();
        setNotice('Build team assembled from your connected models.');
      } else if (action.actionType === 'connect_provider' && onNavigate) {
        onNavigate('connections');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply recommended action.');
    } finally {
      setApplyingActionIdx(null);
    }
  }

  async function handleAddMember(e: FormEvent) {
    e.preventDefault();
    setNotice(null);
    setError(null);
    setLastInviteUrl(null);
    try {
      const clean = inviteEmail.trim().toLowerCase();
      const existingMember = members.some((m) => m.email.toLowerCase() === clean);
      if (existingMember) {
        await apiFetch('/api/workspaces/current/members', {
          method: 'POST',
          body: JSON.stringify({ email: clean, presetRole: inviteRole }),
        });
        const r = await apiFetch<{ members: typeof members }>('/api/workspaces/current/members');
        setMembers(r.members);
        setInviteEmail('');
        setNotice('Workspace membership role updated.');
        return;
      }

      const res = await apiFetch<{
        invite: { id: string; email: string; preset_role: string; expires_at: string; created_at: string };
        inviteUrl: string;
        emailSent: boolean;
        emailError: string | null;
      }>('/api/workspaces/current/invites', {
        method: 'POST',
        body: JSON.stringify({ email: clean, presetRole: inviteRole }),
      });
      setInviteEmail('');
      setLastInviteUrl(res.inviteUrl);
      const invList = await apiFetch<{ invites: typeof pendingInvites }>('/api/workspaces/current/invites');
      setPendingInvites(invList.invites ?? []);
      if (res.emailSent) {
        setNotice(`Invitation email sent to ${clean}.`);
      } else {
        setNotice(`Invite link created for ${clean}${res.emailError ? ` (${res.emailError})` : ''}. Share the link below.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to invite or update member.');
    }
  }

  async function handleSaveConfig() {
    setNotice(null);
    setError(null);
    try {
      const parsed = JSON.parse(configDraftText);
      await apiFetch(`/api/config/${selectedConfigKey}`, {
        method: 'PUT',
        body: JSON.stringify({ value: parsed }),
      });
      await loadConfig();
      await onConfigSaved();
      setNotice(`Configuration section "${selectedConfigKey}" saved.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid JSON or insufficient permissions.');
    }
  }

  async function handleResetConfig() {
    setNotice(null);
    setError(null);
    try {
      await apiFetch(`/api/config/${selectedConfigKey}/reset`, { method: 'POST' });
      await loadConfig();
      await onConfigSaved();
      setNotice(`Configuration section "${selectedConfigKey}" reset to defaults.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset configuration.');
    }
  }

  async function handleAddMcpServer(e: FormEvent) {
    e.preventDefault();
    if (!mcpName.trim() || !mcpUrl.trim()) return;
    setSavingMcp(true);
    setNotice(null);
    setError(null);
    try {
      const res = await apiFetch<{ server?: McpServerConfig | null }>('/api/mcp-servers', {
        method: 'POST',
        body: JSON.stringify({
          name: mcpName.trim(),
          url: mcpUrl.trim(),
          transport: mcpTransport,
          description: mcpDesc.trim(),
        }),
      });
      setMcpName('');
      setMcpUrl('');
      setMcpDesc('');
      await loadMcpServers();
      if (res.server?.status === 'unreachable') {
        setError(
          res.server.lastError
            ? `MCP connector saved, but initial tool discovery failed: ${res.server.lastError}`
            : 'MCP connector saved, but the endpoint is currently unreachable.'
        );
      } else {
        setNotice(
          `MCP connector registered · ${res.server?.tools?.length ?? 0} tool(s) discovered.`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add MCP connector.');
    } finally {
      setSavingMcp(false);
    }
  }

  async function handleSyncMcpServer(id: string) {
    setSyncingMcpId(id);
    setNotice(null);
    setError(null);
    try {
      const res = await apiFetch<{ server: McpServerConfig }>(`/api/mcp-servers/${id}/sync`, {
        method: 'POST',
      });
      await loadMcpServers();
      if (res.server.status === 'unreachable') {
        setError(res.server.lastError || `MCP server "${res.server.name}" is unreachable.`);
      } else {
        setNotice(`Synced "${res.server.name}" · ${res.server.tools.length} tool(s) available.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to sync MCP connector.');
    } finally {
      setSyncingMcpId(null);
    }
  }

  async function handleDeleteMcpServer(id: string) {
    setNotice(null);
    setError(null);
    try {
      await apiFetch(`/api/mcp-servers/${id}`, { method: 'DELETE' });
      await loadMcpServers();
      setNotice('MCP connector removed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete MCP connector.');
    }
  }

  const runtimeProfiles = (configSections.runtimeProfiles?.value as RuntimeProfile[] | undefined) ?? [];

  return (
    <div className="max-w-6xl mx-auto px-6 sm:px-10 py-10 sm:py-16 space-y-10">
      <div className="border-b border-slate-200 dark:border-slate-800 pb-6 space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Workspace Settings &amp; Governance
        </h1>
        <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed">
          Manage your personal profile, Personal Access Key, AI build orchestration, team permissions, storage topology, and security audit logs.
        </p>
      </div>

      {/* Consolidated 5-Tab Navigation */}
      <div className="flex items-center gap-1.5 p-1.5 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto no-scrollbar shadow-xs" role="tablist">
        {(
          [
            ['profile', 'Profile & Key', User],
            ['ai', 'AI & Tools', Cpu],
            ['workspace', 'Workspace & Team', Users],
            ['storage', 'Storage & Runtime', Server],
            ['usage', 'Usage & Security', BarChart3],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => {
              setTab(id);
              setNotice(null);
              setError(null);
            }}
            className={`shrink-0 inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-medium rounded-lg whitespace-nowrap transition-colors ${
              tab === id
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <Icon className="w-4 h-4" aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {notice && (
        <div role="status" className="p-4 text-xs sm:text-sm text-emerald-800 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 rounded-xl">
          {notice}
        </div>
      )}
      {error && (
        <div role="alert" className="p-4 text-xs sm:text-sm text-red-800 dark:text-red-200 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl">
          {error}
        </div>
      )}

      {/* TAB 1: PROFILE & PERSONAL ACCESS KEY */}
      {tab === 'profile' && (
        <div className="space-y-8">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-4 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Workspace Experience Mode
                </h2>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-1">
                  Controls jargon filtering, sidebar developer tabs, and how your workspace System AI tailors suggestions.
                </p>
              </div>
              {user.experienceMode === 'adaptive' && (
                <span className="text-xs font-medium px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-900">
                  Currently showing: {effectiveMode === 'coder' ? 'Engineering view' : 'Guided view'}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3" role="radiogroup" aria-label="Workspace experience mode">
              {(['non_coder', 'coder', 'adaptive'] as const).map((modeId) => {
                const profile = experienceModes?.[modeId];
                const selected = user.experienceMode === modeId;
                const busy = switchingExperienceMode === modeId;
                return (
                  <button
                    key={modeId}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={Boolean(switchingExperienceMode)}
                    onClick={() => void handleSelectExperienceMode(modeId)}
                    className={`p-4 text-left rounded-xl border transition-all space-y-1.5 disabled:opacity-60 ${
                      selected
                        ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/35 dark:border-indigo-400 ring-2 ring-indigo-500/20'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-950/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {profile?.label ||
                          (modeId === 'non_coder'
                            ? 'Non-Coder (Guided Studio)'
                            : modeId === 'coder'
                            ? 'Coder (Full Engineering)'
                            : 'Adaptive (System AI Managed)')}
                      </span>
                      {selected && <Check className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {busy
                        ? 'Applying mode...'
                        : profile?.description || 'Tailors workspace controls and copy.'}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-6 shadow-xs">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Account Profile &amp; Appearance
            </h2>
            <form onSubmit={handleSaveAccount} className="space-y-5">
              <div>
                <label htmlFor="acc-email" className="block text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  Email
                </label>
                <input id="acc-email" type="text" disabled value={user.email} className="w-full px-3.5 py-2.5 text-sm bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-500 dark:text-slate-400" />
              </div>
              <div>
                <label htmlFor="acc-name" className="block text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  Display name
                </label>
                <input
                  id="acc-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                />
              </div>
              <button type="submit" className="px-5 py-2.5 text-xs sm:text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs rounded-xl shadow-xs">
                Save profile
              </button>
            </form>

            <div className="pt-6 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <div className="text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300">Theme preference</div>
              <div className="inline-flex items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-950 rounded-xl border border-slate-200 dark:border-slate-800">
                {(['light', 'dark', 'system'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => onChangeTheme(t)}
                    className={`px-4 py-2 text-xs sm:text-sm font-medium capitalize rounded-lg transition-colors ${
                      theme === t
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 shadow-xs">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-slate-600 dark:text-slate-300" aria-hidden="true" />
                  <span>Personal Access Key</span>
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                  Sign in quickly from any browser or device via the &ldquo;Access Key&rdquo; tab on the sign-in screen, or use it as a Bearer token for API calls.
                </p>
              </div>
            </div>

            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Only the SHA-256 hash is stored on the server. Generating a new key invalidates your previous key.
            </p>

            <button
              type="button"
              disabled={rotatingKey}
              onClick={() => void handleRotateAccessKey()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs disabled:opacity-50 rounded-lg shadow-xs whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${rotatingKey ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{rotatingKey ? 'Generating...' : 'Generate / Rotate Access Key'}</span>
            </button>

            {issuedAccessKey && (
              <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-900 space-y-2 text-xs">
                <div className="font-semibold text-emerald-900 dark:text-emerald-200">
                  Copy your new key now (shown once)
                </div>
                <div className="flex items-center justify-between gap-2 p-2 rounded bg-white dark:bg-slate-950 border border-emerald-200 dark:border-emerald-900">
                  <code className="font-mono text-[11px] break-all text-slate-900 dark:text-slate-100">
                    {issuedAccessKey.key}
                  </code>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(issuedAccessKey.key);
                      setCopiedAccessKey(true);
                      setTimeout(() => setCopiedAccessKey(false), 1800);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                  >
                    {copiedAccessKey ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedAccessKey ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
          </div>
        </div>
      )}

      {/* TAB 2: AI & TOOLS (SYSTEM AI + ORCHESTRATION + MCP SERVERS) */}
      {tab === 'ai' && (
        <div className="space-y-8">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5 max-w-3xl shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                  <span>Workspace System AI</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  Dedicated AI brain assigned to adapt UI copy, evaluate template complexity, and recommend workspace setup automatically from your connected models.
                </p>
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                Active model:{' '}
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  {systemAiActiveRoute
                    ? `${systemAiActiveRoute.displayName}`
                    : 'Waiting for connected AI key'}
                </span>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="sysai-route" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Assigned System AI model
                </label>
                <select
                  id="sysai-route"
                  value={sysAiForm.modelRouteId}
                  onChange={(e) => setSysAiForm((prev) => ({ ...prev, modelRouteId: e.target.value }))}
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                >
                  <option value="auto">Auto-select strongest connected model (Recommended)</option>
                  {availableModels
                    .filter((m) => m.available)
                    .map((m) => (
                      <option key={m.routeId} value={m.routeId}>
                        {m.displayName} ({m.providerId} · {m.connectionLabel})
                      </option>
                    ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <label className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-0.5 accent-indigo-600"
                    checked={sysAiForm.enabled}
                    onChange={(e) => setSysAiForm((prev) => ({ ...prev, enabled: e.target.checked }))}
                  />
                  <span>
                    <span className="font-medium text-slate-900 dark:text-slate-100 block">Enable System AI engine</span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">Runs workspace intelligence automatically</span>
                  </span>
                </label>

                <label className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-0.5 accent-indigo-600"
                    checked={sysAiForm.autoAdaptUi}
                    onChange={(e) => setSysAiForm((prev) => ({ ...prev, autoAdaptUi: e.target.checked }))}
                  />
                  <span>
                    <span className="font-medium text-slate-900 dark:text-slate-100 block">Adapt UI copy &amp; starters</span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">Tailors headlines and example prompts dynamically</span>
                  </span>
                </label>

                <label className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-0.5 accent-indigo-600"
                    checked={sysAiForm.smartEscalationPrompt}
                    onChange={(e) => setSysAiForm((prev) => ({ ...prev, smartEscalationPrompt: e.target.checked }))}
                  />
                  <span>
                    <span className="font-medium text-slate-900 dark:text-slate-100 block">Smart template triage</span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">Asks before generating oversized complex builds</span>
                  </span>
                </label>

                <label className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-0.5 accent-indigo-600"
                    checked={sysAiForm.autoRecommendSetup}
                    onChange={(e) => setSysAiForm((prev) => ({ ...prev, autoRecommendSetup: e.target.checked }))}
                  />
                  <span>
                    <span className="font-medium text-slate-900 dark:text-slate-100 block">Setup &amp; mode recommendations</span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">Evaluates connected models, teams &amp; modes</span>
                  </span>
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                disabled={recommendingSetup}
                onClick={() => void handleRecommendSetup()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-900 rounded-lg hover:bg-indigo-100/80 dark:hover:bg-indigo-950/70 disabled:opacity-50"
              >
                <Wand2 className={`w-3.5 h-3.5 ${recommendingSetup ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>{recommendingSetup ? 'Analyzing workspace...' : 'Analyze & recommend setup'}</span>
              </button>

              <button
                type="button"
                disabled={savingSysAi}
                onClick={() => void saveSystemAiConfig(sysAiForm)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 disabled:opacity-50 rounded-lg shadow-xs"
              >
                <Save className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{savingSysAi ? 'Saving...' : 'Save System AI settings'}</span>
              </button>
            </div>

            {setupRecommendation && (
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  System AI Recommendation
                  {setupRecommendation.modelDisplayName ? ` · via ${setupRecommendation.modelDisplayName}` : ''}
                </div>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{setupRecommendation.summary}</p>
                {setupRecommendation.suggestions.length > 0 && (
                  <div className="space-y-2">
                    {setupRecommendation.suggestions.map((s, idx) => (
                      <div
                        key={`${s.title}_${idx}`}
                        className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div className="space-y-0.5">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{s.title}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">{s.detail}</div>
                        </div>
                        {s.actionType !== 'none' && (
                          <button
                            type="button"
                            disabled={applyingActionIdx !== null}
                            onClick={() => void handleApplyRecommendationAction(idx, s)}
                            className="px-3 py-1.5 text-[11px] font-medium text-white bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 rounded-md whitespace-nowrap shrink-0 disabled:opacity-50"
                          >
                            {applyingActionIdx === idx ? 'Applying...' : 'Apply'}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <form onSubmit={handleSaveOrch} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5 max-w-3xl shadow-xs">
            <div className="space-y-4">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Build Discipline &amp; Automatic Recovery
              </h2>
              <div>
                <label htmlFor="orch-discipline" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Execution &amp; reasoning discipline
                </label>
                <select
                  id="orch-discipline"
                  value={orchForm.executionDiscipline ?? 'both'}
                  onChange={(e) =>
                    setOrchForm((prev) => ({
                      ...prev,
                      executionDiscipline: e.target.value as ExecutionDiscipline,
                    }))
                  }
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                >
                  <option value="both">Balanced — Prompt Adhesion + Architecture Reasoning (Recommended)</option>
                  <option value="strict_adhesion">Follow Prompt Instructions Strictly</option>
                  <option value="ai_reasoning">Deep Architecture &amp; Edge-Case Reasoning</option>
                </select>
                <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Sets default Coordinator, Worker, and Reviewer directives for new builds (can be overridden per project).
                </p>
              </div>

              <label className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5 accent-blue-600 dark:accent-blue-500"
                  checked={orchForm.continuousRunRecovery !== false}
                  onChange={(e) => setOrchForm((prev) => ({ ...prev, continuousRunRecovery: e.target.checked }))}
                />
                <span>
                  <span className="font-medium text-slate-900 dark:text-slate-100 block">
                    Continue until finished (automatic state recovery)
                  </span>
                  <span className="text-slate-500 dark:text-slate-400">
                    Salvages modified sandbox files into checkpoints on interruptions and resumes unfinished builds from saved state.
                  </span>
                </span>
              </label>
            </div>

            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Provider Failover &amp; Retries
              </h2>
              <label className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5 accent-blue-600 dark:accent-blue-500"
                  checked={orchForm.enableModelFallback}
                  onChange={(e) => setOrchForm((prev) => ({ ...prev, enableModelFallback: e.target.checked }))}
                />
                <span>
                  <span className="font-medium text-slate-900 dark:text-slate-100 block">
                    Automatic failover across connected models
                  </span>
                  <span className="text-slate-500 dark:text-slate-400">
                    Retries and falls back to healthy active models when an API returns 429 rate limits or temporary 503 outages.
                  </span>
                </span>
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="orch-retries" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Max retries per model (1–5)
                  </label>
                  <input
                    id="orch-retries"
                    type="number"
                    min={1}
                    max={5}
                    value={orchForm.maxModelRetries}
                    onChange={(e) => setOrchForm((prev) => ({ ...prev, maxModelRetries: Math.min(5, Math.max(1, Number(e.target.value) || 1)) }))}
                    className="w-full px-3 py-2 text-xs tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                  />
                </div>
                <div>
                  <label htmlFor="orch-delay" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Retry base backoff delay (ms)
                  </label>
                  <input
                    id="orch-delay"
                    type="number"
                    min={300}
                    max={5000}
                    step={100}
                    value={orchForm.retryBaseDelayMs}
                    onChange={(e) => setOrchForm((prev) => ({ ...prev, retryBaseDelayMs: Math.min(5000, Math.max(300, Number(e.target.value) || 900)) }))}
                    className="w-full px-3 py-2 text-xs tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                  />
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Contextual Next-Step Suggestions
              </h2>
              <label className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5 accent-blue-600 dark:accent-blue-500"
                  checked={orchForm.enableAiSuggestions}
                  onChange={(e) => setOrchForm((prev) => ({ ...prev, enableAiSuggestions: e.target.checked }))}
                />
                <span>
                  <span className="font-medium text-slate-900 dark:text-slate-100 block">
                    Generate next-step prompts after build scope exists
                  </span>
                  <span className="text-slate-500 dark:text-slate-400">
                    Computed from your real project files and findings once an app has started.
                  </span>
                </span>
              </label>

              <div className="max-w-xs">
                <label htmlFor="orch-max-sugg" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Max suggestions (1–5)
                </label>
                <input
                  id="orch-max-sugg"
                  type="number"
                  min={1}
                  max={5}
                  value={orchForm.maxAiSuggestions}
                  onChange={(e) => setOrchForm((prev) => ({ ...prev, maxAiSuggestions: Math.min(5, Math.max(1, Number(e.target.value) || 4)) }))}
                  className="w-full px-3 py-2 text-xs tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                />
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Custom Agent Instructions
              </h2>
              <div>
                <label htmlFor="orch-coord" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Coordinator planning guidance
                </label>
                <textarea
                  id="orch-coord"
                  rows={2}
                  value={orchForm.coordinatorPlanningGuidance}
                  onChange={(e) => setOrchForm((prev) => ({ ...prev, coordinatorPlanningGuidance: e.target.value }))}
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                />
              </div>
              <div>
                <label htmlFor="orch-worker" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Worker handoff guidance
                </label>
                <textarea
                  id="orch-worker"
                  rows={2}
                  value={orchForm.workerSyncGuidance}
                  onChange={(e) => setOrchForm((prev) => ({ ...prev, workerSyncGuidance: e.target.value }))}
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                />
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                disabled={savingOrch}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs disabled:opacity-50 rounded-lg shadow-xs"
              >
                <Save className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{savingOrch ? 'Saving...' : 'Save AI settings'}</span>
              </button>
            </div>
          </form>

          {/* External MCP Servers */}
          <div className="space-y-4 max-w-3xl">
            <form onSubmit={handleAddMcpServer} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 shadow-xs">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  External MCP Tool Servers
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Register HTTPS Model Context Protocol endpoints so build agents can read your docs, schemas, or APIs.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="mcp-name" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Server name
                  </label>
                  <input
                    id="mcp-name"
                    type="text"
                    required
                    value={mcpName}
                    onChange={(e) => setMcpName(e.target.value)}
                    placeholder="Design System Docs MCP"
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                  />
                </div>
                <div>
                  <label htmlFor="mcp-transport" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Transport
                  </label>
                  <select
                    id="mcp-transport"
                    value={mcpTransport}
                    onChange={(e) => setMcpTransport(e.target.value as 'streamable_http' | 'http_sse')}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                  >
                    <option value="streamable_http">Streamable HTTP</option>
                    <option value="http_sse">HTTP + SSE</option>
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="mcp-url" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Endpoint URL
                </label>
                <input
                  id="mcp-url"
                  type="url"
                  required
                  value={mcpUrl}
                  onChange={(e) => setMcpUrl(e.target.value)}
                  placeholder="https://mcp.example.com/sse"
                  className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                />
              </div>
              <div>
                <label htmlFor="mcp-desc" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Description (optional)
                </label>
                <input
                  id="mcp-desc"
                  type="text"
                  value={mcpDesc}
                  onChange={(e) => setMcpDesc(e.target.value)}
                  placeholder="Provides schema docs or internal API specs"
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingMcp || !mcpName.trim() || !mcpUrl.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs disabled:opacity-50 rounded-lg whitespace-nowrap shadow-xs"
                >
                  <Plug className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{savingMcp ? 'Registering...' : 'Add MCP server'}</span>
                </button>
              </div>
            </form>

            {mcpServers.length === 0 ? (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 text-xs text-slate-600 dark:text-slate-300">
                No external MCP tool servers registered in this workspace yet.
              </div>
            ) : (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
                {mcpServers.map((srv) => {
                  const isSyncing = syncingMcpId === srv.id;
                  const tools = srv.tools ?? [];
                  const visibleTools = tools.slice(0, 8);
                  return (
                    <div key={srv.id} className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3 text-xs">
                      <div className="min-w-0 space-y-1.5 flex-1">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {srv.name}{' '}
                          <span className="font-normal text-slate-500 dark:text-slate-400 tabular-nums">
                            · {srv.transport.replace(/_/g, ' ')} ·{' '}
                            <span
                              className={
                                srv.status === 'active'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : srv.status === 'unreachable'
                                  ? 'text-red-700 dark:text-red-400'
                                  : 'text-slate-500 dark:text-slate-400'
                              }
                            >
                              {srv.status}
                            </span>{' '}
                            · {tools.length} tool{tools.length === 1 ? '' : 's'}
                          </span>
                        </div>
                        <div className="font-mono text-[11px] text-slate-600 dark:text-slate-300 break-all">{srv.url}</div>
                        {srv.description && <p className="text-slate-500 dark:text-slate-400">{srv.description}</p>}
                        {srv.lastError && (
                          <p className="text-[11px] text-red-700 dark:text-red-400 break-words">
                            Discovery error: {srv.lastError}
                          </p>
                        )}
                        {tools.length > 0 && (
                          <div className="pt-1 text-[11px] font-mono text-slate-600 dark:text-slate-300 break-words">
                            {visibleTools.map((t, idx) => (
                              <span key={t.name} title={t.description || t.name}>
                                {idx > 0 ? <span className="mx-1.5 text-slate-500" aria-hidden="true">·</span> : null}
                                <span>{t.name}</span>
                              </span>
                            ))}
                            {tools.length > visibleTools.length && (
                              <span className="ml-2 font-sans text-slate-500 dark:text-slate-400 tabular-nums">
                                +{tools.length - visibleTools.length} more
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={isSyncing}
                          onClick={() => void handleSyncMcpServer(srv.id)}
                          aria-label={`Sync tools for ${srv.name}`}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 rounded-md whitespace-nowrap"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} aria-hidden="true" />
                          <span>{isSyncing ? 'Syncing...' : 'Sync tools'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteMcpServer(srv.id)}
                          aria-label={`Remove ${srv.name}`}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Remove</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Inbound MCP Server & CLI */}
            {(() => {
              const origin = typeof window !== 'undefined' ? window.location.origin : '';
              const snippets = buildAgentMcpSnippets(origin);
              const activeSnippet = snippets.find((s) => s.id === agentSnippetTab) ?? snippets[0];
              return (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 shadow-xs">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                      <Terminal className="w-4 h-4 text-slate-600 dark:text-slate-300" aria-hidden="true" />
                      <span>Connect coding agents (CLI &amp; MCP)</span>
                    </h2>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Use RelayForge from Claude Code, OpenAI Codex CLI, Google Antigravity, Cursor, or any MCP client via stdio or Streamable HTTP at{' '}
                      <code className="font-mono text-[11px] text-slate-700 dark:text-slate-200">/api/mcp</code>{' '}
                      (discovery docs:{' '}
                      <a
                        href="/llms.txt"
                        target="_blank"
                        rel="noreferrer"
                        className="underline underline-offset-2 hover:text-slate-900 dark:hover:text-slate-100"
                      >
                        /llms.txt
                      </a>
                      ).
                    </p>
                  </div>

                  <div
                    className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800 overflow-x-auto"
                    role="tablist"
                    aria-label="Coding agent setup"
                  >
                    {snippets.map((item) => {
                      const active = item.id === activeSnippet.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setAgentSnippetTab(item.id)}
                          className={`px-2.5 py-2 text-xs whitespace-nowrap shrink-0 border-b-2 -mb-px transition-colors ${
                            active
                              ? 'border-slate-900 dark:border-slate-100 text-slate-900 dark:text-slate-100 font-medium'
                              : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                          }`}
                        >
                          {item.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                          {activeSnippet.title}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                          {activeSnippet.hint}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(activeSnippet.code);
                          setCopiedSnippet(activeSnippet.id);
                          setTimeout(() => setCopiedSnippet(null), 1800);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                      >
                        {copiedSnippet === activeSnippet.id ? (
                          <Check className="w-3 h-3 text-emerald-600" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedSnippet === activeSnippet.id ? 'Copied' : activeSnippet.copyLabel}</span>
                      </button>
                    </div>
                    <pre className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-700 dark:text-slate-300 overflow-x-auto leading-relaxed">
                      {activeSnippet.code}
                    </pre>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* TAB 3: WORKSPACE & TEAM */}
      {tab === 'workspace' && (
        <div className="space-y-4">
          <form onSubmit={handleAddMember} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row gap-3 shadow-xs">
            <input
              type="email"
              required
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="Collaborator email address"
              aria-label="Member email"
              className="flex-1 px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
            />
            <select
              aria-label="Permission preset"
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as HumanRolePreset)}
              className="px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
            >
              <option value="administrator">Administrator</option>
              <option value="contributor">Contributor</option>
              <option value="reviewer">Reviewer</option>
              <option value="viewer">Viewer</option>
            </select>
            <button type="submit" className="px-4 py-2 text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs rounded-lg whitespace-nowrap shadow-xs">
              Invite / update role
            </button>
          </form>

          {lastInviteUrl && (
            <div className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300 truncate flex-1">
                {lastInviteUrl}
              </span>
              <button
                type="button"
                onClick={() => void navigator.clipboard?.writeText(lastInviteUrl)}
                className="px-2.5 py-1 border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Copy invite link
              </button>
            </div>
          )}

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
            {members.map((m) => (
              <div key={m.id} className="p-4 flex items-center justify-between gap-3 text-xs">
                <div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100">{m.name}</div>
                  <div className="text-slate-500 dark:text-slate-400 capitalize">
                    {m.email} · {m.preset_role} · {m.status}
                  </div>
                </div>
                {m.id !== user.id && m.status === 'active' && (
                  <button
                    type="button"
                    onClick={async () => {
                      setError(null);
                      try {
                        await apiFetch(`/api/workspaces/current/members/${m.id}`, { method: 'DELETE' });
                        const r = await apiFetch<{ members: typeof members }>('/api/workspaces/current/members');
                        setMembers(r.members);
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Unable to revoke member access.');
                      }
                    }}
                    className="px-3 py-1.5 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900 rounded-md hover:bg-red-50 dark:hover:bg-red-950/40"
                  >
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </div>

          {pendingInvites.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
              <div className="px-4 py-2.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                Pending Invitations ({pendingInvites.length})
              </div>
              {pendingInvites.map((inv) => (
                <div key={inv.id} className="p-4 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{inv.email}</div>
                    <div className="text-slate-500 dark:text-slate-400 tabular-nums">
                      Role: {inv.preset_role} · Expires {new Date(inv.expires_at).toLocaleDateString()}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      setError(null);
                      try {
                        await apiFetch(`/api/workspaces/current/invites/${inv.id}`, { method: 'DELETE' });
                        setPendingInvites((prev) => prev.filter((x) => x.id !== inv.id));
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Unable to cancel invitation.');
                      }
                    }}
                    className="px-3 py-1.5 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900 rounded-md hover:bg-red-50 dark:hover:bg-red-950/40"
                  >
                    Cancel invite
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: STORAGE, TOPOLOGY & RUNTIME */}
      {tab === 'storage' && (
        <div className="space-y-4">
          {topology && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs shadow-xs">
              <div className="space-y-1">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Execution Topology · {describeSandboxExecutionTopology(topology).driverLabel}
                </div>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                  {describeSandboxExecutionTopology(topology).summary}
                </p>
                <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 pt-1 tabular-nums">
                  App port: {topology.appPort ?? 3000} · Sandbox app port: {topology.sandboxDefaultPort ?? 4100} · Active host: {topology.requestHost}
                </div>
              </div>
              <div className="space-y-1">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Data Persistence · {describeWorkspaceStorageTopology(topology).label}
                </div>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                  {describeWorkspaceStorageTopology(topology).summary}
                </p>
              </div>
            </div>
          )}

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Database className="w-4 h-4 text-slate-600 dark:text-slate-300" aria-hidden="true" />
                  <span>PostgreSQL Cloud Backup &amp; Hydration</span>
                </div>
                <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                  Replicates workspace accounts, encrypted secrets, and project revisions to PostgreSQL so workspace data survives container resets.
                </p>
              </div>
              <button
                type="button"
                disabled={!persistStatus?.configured || syncingPersist}
                onClick={() => void handleSyncPersistenceNow()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs disabled:opacity-45 disabled:cursor-not-allowed rounded-lg shrink-0 whitespace-nowrap shadow-xs"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingPersist ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>{syncingPersist ? 'Syncing...' : 'Sync Snapshot Now'}</span>
              </button>
            </div>

            {persistStatus ? (
              persistStatus.configured ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-slate-200 dark:bg-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden tabular-nums text-[11px]">
                  <div className="p-2.5 bg-slate-50 dark:bg-slate-950">
                    <div className="text-slate-500 dark:text-slate-400">Status</div>
                    <div className="font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5">PostgreSQL Sync Active</div>
                  </div>
                  <div className="p-2.5 bg-slate-50 dark:bg-slate-950">
                    <div className="text-slate-500 dark:text-slate-400">Last Synced</div>
                    <div className="font-medium mt-0.5">
                      {persistStatus.lastSyncedAt ? new Date(persistStatus.lastSyncedAt).toLocaleString() : 'Pending first sync'}
                    </div>
                  </div>
                  <div className="p-2.5 bg-slate-50 dark:bg-slate-950">
                    <div className="text-slate-500 dark:text-slate-400">Snapshot Size</div>
                    <div className="font-medium mt-0.5">
                      {persistStatus.snapshotBytes !== null ? `${Math.round(persistStatus.snapshotBytes / 1024)} KB` : '—'}
                    </div>
                  </div>
                  <div className="p-2.5 bg-slate-50 dark:bg-slate-950">
                    <div className="text-slate-500 dark:text-slate-400">Revision Blobs</div>
                    <div className="font-medium mt-0.5">{persistStatus.blobCount ?? 0}</div>
                  </div>
                </div>
              ) : (
                <div className="p-3 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200">
                  Running on local container storage (<span className="font-mono">data/uab.db</span>). Set{' '}
                  <span className="font-mono font-semibold">RELAY_PERSIST_DATABASE_URL</span> on the host to automatically back up accounts and projects across rebuilds.
                </div>
              )
            ) : null}
            {persistStatus?.lastError && (
              <div className="text-red-700 dark:text-red-400 font-mono text-[11px]">
                Last persistence error: {persistStatus.lastError}
              </div>
            )}
          </div>

          {runnerCaps && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Container Runtime Capabilities
                </div>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  Driver: {runnerCaps.sandboxDriver ?? (runnerCaps.remoteRunnerConfigured ? 'remote' : 'subprocess')}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3 pt-1 tabular-nums">
                <div>Node: {runnerCaps.nodeVersion}</div>
                <div>Python: {runnerCaps.pythonVersion ?? 'Missing'}</div>
                <div>GCC: {runnerCaps.gccVersion ? 'Available' : 'Missing'}</div>
                <div>Make: {runnerCaps.makeVersion ? 'Available' : 'Missing'}</div>
                <div>Git: {runnerCaps.gitAvailable ? 'Available' : 'Missing'}</div>
                <div>Docker: {runnerCaps.dockerAvailable ? 'Available' : 'Missing'}</div>
                <div>Linux unshare: {runnerCaps.localUnshareSupported ? 'Supported' : 'Restricted'}</div>
              </div>
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] tabular-nums">
                {Object.entries(runnerCaps.binaries ?? {}).map(([bin, info]) => (
                  <span
                    key={bin}
                    className={
                      info.available
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }
                    title={info.version || info.path || 'Not installed locally'}
                  >
                    {bin}: {info.available ? 'ready' : 'missing'}
                  </span>
                ))}
              </div>
              <p className="text-slate-600 dark:text-slate-300 pt-1">{runnerCaps.isolationBoundaryNote}</p>
            </div>
          )}

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto shadow-xs">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950">
                <tr>
                  <th className="p-3 font-medium">Stack Profile</th>
                  <th className="p-3 font-medium">Check Command</th>
                  <th className="p-3 font-medium">Binaries</th>
                  <th className="p-3 font-medium">Availability</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {runtimeProfiles.map((rp) => {
                  const live = runnerCaps?.profileStatuses?.[rp.id];
                  const status = live?.status ?? rp.verificationStatus;
                  const missing = live?.missingBinaries ?? [];
                  return (
                    <tr key={rp.id}>
                      <td className="p-3 font-medium text-slate-900 dark:text-slate-100">
                        <div>{rp.name}</div>
                        <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400">{rp.notes}</div>
                      </td>
                      <td className="p-3 font-mono text-slate-600 dark:text-slate-300">
                        {rp.testCommand || rp.buildCommand || 'N/A'}
                      </td>
                      <td className="p-3 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {(rp.requiredBinaries ?? []).join(', ') || 'none'}
                      </td>
                      <td className="p-3">
                        <span
                          className={
                            status === 'verified_in_container'
                              ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                              : status === 'remote_runner_ready'
                              ? 'text-slate-900 dark:text-slate-100 font-medium'
                              : 'text-amber-700 dark:text-amber-400 font-medium'
                          }
                        >
                          {status === 'verified_in_container'
                            ? 'Ready in container'
                            : status === 'remote_runner_ready'
                            ? 'Ready via Remote Runner'
                            : missing.length > 0
                            ? `Missing ${missing.join(', ')} (needs external runner)`
                            : 'Requires external runner'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
            <button
              type="button"
              aria-expanded={showJsonEditor}
              onClick={() => setShowJsonEditor((v) => !v)}
              className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-slate-50 dark:hover:bg-slate-800/80 transition-colors"
            >
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Advanced JSON Config Editor
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Edit raw workspace configuration sections ({Object.keys(configSections).length} available)
                </div>
              </div>
              {showJsonEditor ? (
                <ChevronUp className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
              )}
            </button>

            {showJsonEditor && (
              <div className="px-5 pb-5 pt-3 border-t border-slate-200 dark:border-slate-800 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <label htmlFor="cfg-select" className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      Config section:
                    </label>
                    <select
                      id="cfg-select"
                      value={selectedConfigKey}
                      onChange={(e) => setSelectedConfigKey(e.target.value)}
                      className="px-3 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                    >
                      {Object.keys(configSections).map((k) => (
                        <option key={k} value={k}>
                          {k} (v{configSections[k].version})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleResetConfig}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Reset to defaults</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveConfig}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs rounded-lg shadow-xs"
                    >
                      <Save className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Save version</span>
                    </button>
                  </div>
                </div>

                <textarea
                  rows={14}
                  value={configDraftText}
                  onChange={(e) => setConfigDraftText(e.target.value)}
                  aria-label="Configuration JSON editor"
                  className="w-full p-3 font-mono text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: USAGE & SECURITY AUDIT LOG */}
      {tab === 'usage' && (
        <div className="space-y-6">
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Build Usage &amp; Estimated Cost
            </h2>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto shadow-xs">
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950">
                  <tr>
                    <th className="p-3 font-medium">Run ID</th>
                    <th className="p-3 font-medium">Project</th>
                    <th className="p-3 font-medium">Outcome</th>
                    <th className="p-3 font-medium text-right">Tokens</th>
                    <th className="p-3 font-medium text-right">Est. Cost (USD)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {usageRuns.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-5 text-center text-slate-500 dark:text-slate-400">
                        No build runs recorded yet.
                      </td>
                    </tr>
                  ) : (
                    usageRuns.map((r) => {
                      const u = JSON.parse(r.usage_json || '{}') as {
                        inputTokens?: number;
                        outputTokens?: number;
                        estimatedCostUsd?: number;
                      };
                      return (
                        <tr key={r.id}>
                          <td className="p-3 font-mono">{r.id}</td>
                          <td className="p-3">{r.project_name}</td>
                          <td className="p-3">{humanizeRunStatus(r.status)}</td>
                          <td className="p-3 text-right">{((u.inputTokens ?? 0) + (u.outputTokens ?? 0)).toLocaleString()}</td>
                          <td className="p-3 text-right">${(u.estimatedCostUsd ?? 0).toFixed(4)}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Security &amp; Activity Audit Log
            </h2>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800 shadow-xs">
              {auditLogs.length === 0 ? (
                <div className="p-5 text-center text-xs text-slate-500 dark:text-slate-400">
                  No audit events logged yet.
                </div>
              ) : (
                auditLogs.map((l) => (
                  <div key={l.id} className="p-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-slate-900 dark:text-slate-100">{l.action}</span>
                      <span className="text-slate-500 dark:text-slate-400"> · {l.target_type}:{l.target_id}</span>
                    </div>
                    <div className="font-mono text-slate-500 dark:text-slate-400 text-[11px] tabular-nums">
                      {l.correlation_id} · {new Date(l.created_at).toLocaleString()}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
