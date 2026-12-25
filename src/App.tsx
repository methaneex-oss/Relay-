import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  LayoutGrid,
  KeyRound,
  Cpu,
  Users,
  Settings,
  LogOut,
  Menu,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  Sun,
  Moon,
  Plus,
  MessageSquarePlus,
  MessageSquare,
  FolderKanban,
  FolderGit2,
  HardDrive,
  Trash2,
} from 'lucide-react';
import { signOut } from 'firebase/auth';
import { apiFetch, setAuthToken, setOnUnauthorized } from './lib/api';
import { auth } from './lib/firebase';
import type { StarterTemplateMeta } from './core/templates';
import type {
  AccountIntegrationInfo,
  ExperienceMode,
  ExperienceModeProfile,
  ProviderConfig,
  RoleTemplate,
  RuntimeProfile,
  SystemAiAdaptation,
  SystemAiConfig,
} from './core/types';
import { resolveEffectiveExperienceMode, resolveVisibleNavIds } from './core/experience';
import type { AuthUser } from './components/AuthScreen';
import { LandingHero } from './components/LandingHero';
import type { SavedConnection } from './components/ConnectionScreen';
import type { CatalogModelWithRec } from './components/ModelCatalogScreen';
import type { SavedTeam } from './components/TeamEditorScreen';
import type { ProjectSummary, WorkspaceChatSummary } from './components/DashboardScreen';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';

const ConnectionScreen = lazy(() =>
  import('./components/ConnectionScreen').then((m) => ({ default: m.ConnectionScreen }))
);
const ModelCatalogScreen = lazy(() =>
  import('./components/ModelCatalogScreen').then((m) => ({ default: m.ModelCatalogScreen }))
);
const TeamEditorScreen = lazy(() =>
  import('./components/TeamEditorScreen').then((m) => ({ default: m.TeamEditorScreen }))
);
const DashboardScreen = lazy(() =>
  import('./components/DashboardScreen').then((m) => ({ default: m.DashboardScreen }))
);
const TemplatesScreen = lazy(() =>
  import('./components/TemplatesScreen').then((m) => ({ default: m.TemplatesScreen }))
);
const ProjectSetupModal = lazy(() =>
  import('./components/ProjectSetupModal').then((m) => ({ default: m.ProjectSetupModal }))
);
const ProjectWorkbench = lazy(() =>
  import('./components/ProjectWorkbench').then((m) => ({ default: m.ProjectWorkbench }))
);
const SettingsScreen = lazy(() =>
  import('./components/SettingsScreen').then((m) => ({ default: m.SettingsScreen }))
);
const AgentCanvasScreen = lazy(() =>
  import('./components/AgentCanvasScreen').then((m) => ({ default: m.AgentCanvasScreen }))
);
const LocalModelsScreen = lazy(() =>
  import('./components/LocalModelsScreen').then((m) => ({ default: m.LocalModelsScreen }))
);
const TerminalPanel = lazy(() =>
  import('./components/TerminalPanel').then((m) => ({ default: m.TerminalPanel }))
);

function ScreenLoadingFallback() {
  return (
    <div className="min-h-[240px] flex items-center justify-center p-8 text-sm text-zinc-500">
      Loading...
    </div>
  );
}

type RouteView =
  | 'dashboard'
  | 'templates'
  | 'canvas'
  | 'local_models'
  | 'terminal'
  | 'connections'
  | 'models'
  | 'teams'
  | 'project'
  | 'settings';

export default function App() {
  const [booting, setBooting] = useState(true);
  const [hasUsers, setHasUsers] = useState(false);
  const [inviteRequired, setInviteRequired] = useState(false);
  const [emailConfigured, setEmailConfigured] = useState(false);
  const [authProviders, setAuthProviders] = useState({
    emailPassword: true,
    accessKey: true,
    google: false,
    github: false,
  });
  const [oauthCallbacks, setOauthCallbacks] = useState<{ google: string; github: string } | undefined>(undefined);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [branding, setBranding] = useState<{ appName: string; shortName: string; tagline: string }>({
    appName: 'RelayForge',
    shortName: 'RelayForge',
    tagline: 'Build software with connected AI agents, offline or online',
  });
  const [uiStrings, setUiStrings] = useState<Record<string, string>>({});

  const [theme, setTheme] = useState<'light' | 'dark' | 'system'>('system');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const autoCollapsedForProjectRef = useRef(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [view, setView] = useState<RouteView>('dashboard');
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [showCreateProject, setShowCreateProject] = useState(false);

  // Domain state persisted across route transitions
  const [connections, setConnections] = useState<SavedConnection[]>([]);
  const [providers, setProviders] = useState<ProviderConfig[]>([]);
  const [accountIntegrations, setAccountIntegrations] = useState<AccountIntegrationInfo[]>([]);
  const [selectedRoutes, setSelectedRoutes] = useState<CatalogModelWithRec[]>([]);
  const [availableModels, setAvailableModels] = useState<CatalogModelWithRec[]>([]);
  const [teams, setTeams] = useState<SavedTeam[]>([]);
  const [roles, setRoles] = useState<RoleTemplate[]>([]);
  const [activeTeamId, setActiveTeamId] = useState<string | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [runtimeProfiles, setRuntimeProfiles] = useState<RuntimeProfile[]>([]);
  const [chats, setChats] = useState<WorkspaceChatSummary[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [customTemplates, setCustomTemplates] = useState<StarterTemplateMeta[]>([]);
  const [draftPrompt, setDraftPrompt] = useState('');
  const [promotedNotice, setPromotedNotice] = useState<string | null>(null);
  const [resetChatNonce, setResetChatNonce] = useState(0);
  const [experienceModes, setExperienceModes] = useState<Record<string, ExperienceModeProfile> | undefined>(undefined);
  const [defaultExperienceMode, setDefaultExperienceMode] = useState<ExperienceMode>('non_coder');
  const [systemAiConfig, setSystemAiConfig] = useState<SystemAiConfig | null>(null);
  const [systemAiAdaptation, setSystemAiAdaptation] = useState<SystemAiAdaptation | null>(null);
  const [systemAiActiveRoute, setSystemAiActiveRoute] = useState<{
    routeId: string;
    displayName: string;
    providerId: string;
    providerModelId: string;
    connectionLabel: string;
  } | null>(null);

  // Sync Tailwind dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    const apply = () => {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const isDark = theme === 'dark' || (theme === 'system' && prefersDark);
      root.classList.toggle('dark', isDark);
    };
    apply();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);

  // Sync URL hash deep links
  useEffect(() => {
    const syncFromHash = () => {
      const h = window.location.hash.replace(/^#/, '');
      if (h.startsWith('projects/')) {
        setActiveProjectId(h.slice('projects/'.length));
        setView('project');
      } else if (
        ['dashboard', 'templates', 'canvas', 'local_models', 'terminal', 'connections', 'models', 'teams', 'settings'].includes(h)
      ) {
        setView(h as RouteView);
      }
    };
    syncFromHash();
    window.addEventListener('hashchange', syncFromHash);
    return () => window.removeEventListener('hashchange', syncFromHash);
  }, []);

  function navigate(nextView: RouteView, projectId?: string) {
    setView(nextView);
    setMobileMenuOpen(false);
    if (nextView === 'project' && projectId) {
      if (!sidebarCollapsed) {
        autoCollapsedForProjectRef.current = true;
        setSidebarCollapsed(true);
      }
      setActiveProjectId(projectId);
      window.location.hash = `projects/${projectId}`;
    } else {
      if (autoCollapsedForProjectRef.current) {
        autoCollapsedForProjectRef.current = false;
        setSidebarCollapsed(false);
      }
      window.location.hash = nextView;
    }
  }

  async function refreshConnections() {
    const res = await apiFetch<{
      connections: SavedConnection[];
      providers: ProviderConfig[];
      accountIntegrations: AccountIntegrationInfo[];
    }>('/api/connections');
    setConnections(res.connections);
    setProviders(res.providers);
    setAccountIntegrations(res.accountIntegrations);
  }

  async function refreshCatalog() {
    const res = await apiFetch<{ models: CatalogModelWithRec[] }>('/api/catalog').catch(() => ({ models: [] }));
    setAvailableModels(res.models);
  }

  async function refreshTeams() {
    const res = await apiFetch<{ teams: SavedTeam[]; roles: RoleTemplate[] }>('/api/teams');
    setTeams(res.teams);
    setRoles(res.roles);
    if (res.teams.length > 0 && (!activeTeamId || !res.teams.some((t) => t.id === activeTeamId))) {
      setActiveTeamId(res.teams[0].id);
    }
  }

  async function refreshProjects() {
    const res = await apiFetch<{ projects: ProjectSummary[]; runtimeProfiles: RuntimeProfile[] }>('/api/projects');
    setProjects(res.projects);
    setRuntimeProfiles(res.runtimeProfiles);
    const hashProjectId = window.location.hash.startsWith('#projects/')
      ? window.location.hash.slice('#projects/'.length)
      : null;
    const targetId = hashProjectId || activeProjectId;
    if (targetId && !res.projects.some((p) => p.id === targetId)) {
      setActiveProjectId(null);
      if (window.location.hash.startsWith('#projects/')) {
        setView('dashboard');
        window.location.hash = 'dashboard';
      }
    }
  }

  async function refreshChats() {
    const res = await apiFetch<{ chats: WorkspaceChatSummary[] }>('/api/chats').catch(() => ({ chats: [] }));
    setChats(res.chats ?? []);
  }

  async function refreshTemplates() {
    const res = await apiFetch<{ builtIn?: StarterTemplateMeta[]; custom?: StarterTemplateMeta[] }>('/api/templates').catch(() => ({
      custom: [],
    }));
    setCustomTemplates(res.custom ?? []);
  }

  async function refreshSystemAiStatus(triggerAutoAdapt = false, modeOverride?: ExperienceMode) {
    const res = await apiFetch<{
      config: SystemAiConfig;
      experienceMode: ExperienceMode;
      effectiveMode: 'non_coder' | 'coder';
      activeRoute: typeof systemAiActiveRoute;
      adaptation: SystemAiAdaptation;
    }>('/api/system-ai/status').catch(() => null);
    if (!res) return;
    setSystemAiConfig(res.config);
    setSystemAiActiveRoute(res.activeRoute);
    setSystemAiAdaptation(res.adaptation);
    if (
      triggerAutoAdapt &&
      res.config.enabled &&
      res.config.autoAdaptUi &&
      res.activeRoute &&
      (modeOverride || res.adaptation.source !== 'system_ai')
    ) {
      void apiFetch<{ adaptation: SystemAiAdaptation }>('/api/system-ai/adapt', {
        method: 'POST',
        body: JSON.stringify({
          ...(modeOverride ? { experienceMode: modeOverride, forceRefresh: true } : {}),
        }),
      })
        .then((adapted) => {
          if (adapted?.adaptation) {
            setSystemAiAdaptation(adapted.adaptation);
          }
        })
        .catch(() => {});
    }
  }

  async function refreshAuthAndConfig() {
    const status = await apiFetch<{
      hasUsers: boolean;
      inviteRequired?: boolean;
      emailConfigured?: boolean;
      authProviders?: {
        emailPassword: boolean;
        accessKey: boolean;
        google: boolean;
        github: boolean;
      };
      oauthCallbacks?: {
        google: string;
        github: string;
      };
      authenticated: boolean;
      user: AuthUser | null;
      branding: typeof branding;
      uiStrings: Record<string, string>;
      experienceModes?: Record<string, ExperienceModeProfile>;
      defaultExperienceMode?: ExperienceMode;
    }>('/api/auth/status');
    setHasUsers(status.hasUsers);
    setInviteRequired(Boolean(status.inviteRequired));
    setEmailConfigured(Boolean(status.emailConfigured));
    if (status.authProviders) setAuthProviders(status.authProviders);
    if (status.oauthCallbacks) setOauthCallbacks(status.oauthCallbacks);
    if (status.experienceModes) setExperienceModes(status.experienceModes);
    if (status.defaultExperienceMode) setDefaultExperienceMode(status.defaultExperienceMode);
    setBranding(status.branding);
    setUiStrings(status.uiStrings);
    document.title = status.branding.appName || 'RelayForge';

    if (status.authenticated && status.user) {
      setUser(status.user);
      setTheme((status.user.themePreference as 'light' | 'dark' | 'system') || 'system');
      const params = new URLSearchParams(window.location.search);
      const pendingInvite = params.get('invite');
      if (pendingInvite?.trim()) {
        await apiFetch('/api/workspaces/accept-invite', {
          method: 'POST',
          body: JSON.stringify({ token: pendingInvite.trim() }),
        }).catch(() => null);
        window.history.replaceState({}, '', window.location.pathname + window.location.hash);
      }
      await Promise.all([
        refreshConnections(),
        refreshTeams(),
        refreshProjects(),
        refreshCatalog(),
        refreshChats(),
        refreshTemplates(),
        refreshSystemAiStatus(true),
      ]);
    } else {
      setUser(null);
      setSystemAiAdaptation(null);
    }
  }

  useEffect(() => {
    setOnUnauthorized(() => {
      setAuthToken(null);
      setUser(null);
    });
    refreshAuthAndConfig()
      .catch(() => {
        setUser(null);
      })
      .finally(() => setBooting(false));
  }, []);

  async function handleAuthenticated(loggedInUser: AuthUser) {
    setTheme((loggedInUser.themePreference as 'light' | 'dark' | 'system') || 'system');
    await Promise.all([
      refreshConnections(),
      refreshTeams(),
      refreshProjects(),
      refreshCatalog(),
      refreshChats(),
      refreshTemplates(),
      refreshSystemAiStatus(true, loggedInUser.experienceMode),
    ]);
    navigate('dashboard');
    setUser(loggedInUser);
  }

  async function handleLogout() {
    await Promise.all([
      apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {}),
      signOut(auth).catch(() => {}),
    ]);
    setAuthToken(null);
    setUser(null);
  }

  async function handleThemeChange(next: 'light' | 'dark' | 'system') {
    setTheme(next);
    if (user) {
      await apiFetch('/api/account/preferences', {
        method: 'PATCH',
        body: JSON.stringify({ themePreference: next }),
      }).catch(() => {});
    }
  }

  async function handleSwitchExperienceMode(nextMode: ExperienceMode) {
    if (!user) return;
    const res = await apiFetch<{ ok: boolean; experienceMode: ExperienceMode }>('/api/account/preferences', {
      method: 'PATCH',
      body: JSON.stringify({ experienceMode: nextMode }),
    });
    const confirmedMode = res.experienceMode ?? nextMode;
    setUser((prev) => (prev ? { ...prev, experienceMode: confirmedMode } : prev));
    await refreshSystemAiStatus(true, confirmedMode);
  }

  async function handleAutoAssembleTeam() {
    const res = await apiFetch<{ teamId: string }>('/api/teams/auto-assemble', {
      method: 'POST',
      body: JSON.stringify({ crossModelAdversarial: true }),
    });
    await refreshTeams();
    setActiveTeamId(res.teamId);
  }

  function handleToggleRoute(model: CatalogModelWithRec) {
    setSelectedRoutes((prev) => {
      const exists = prev.some((m) => m.routeId === model.routeId);
      return exists ? prev.filter((m) => m.routeId !== model.routeId) : [...prev, model];
    });
  }

  function handleOpenChat(chatId: string) {
    setPromotedNotice(null);
    setActiveChatId(chatId);
    navigate('dashboard');
  }

  function handleStartNewChat() {
    setPromotedNotice(null);
    setActiveChatId(null);
    setResetChatNonce((n) => n + 1);
    navigate('dashboard');
  }

  async function handleDeleteChat(chatId: string) {
    await apiFetch(`/api/chats/${chatId}`, { method: 'DELETE' }).catch(() => null);
    setChats((prev) => prev.filter((c) => c.id !== chatId));
    if (activeChatId === chatId) {
      setActiveChatId(null);
      setResetChatNonce((n) => n + 1);
    }
  }

  async function handleLaunchTemplate(
    templateId: string,
    name: string,
    tagline: string,
    customTemplateId?: string
  ) {
    const res = await apiFetch<{ id: string }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify({
        name,
        goal: tagline,
        sourceType: 'idea',
        templateId,
        ...(customTemplateId ? { customTemplateId } : {}),
        permissionMode: 'bounded_auto',
      }),
    });
    await refreshProjects();
    navigate('project', res.id);
  }

  function handleSwitchFromTemplateToFullBuild(promptText: string) {
    setActiveChatId(null);
    setResetChatNonce((n) => n + 1);
    if (promptText.trim()) {
      setDraftPrompt(promptText.trim());
    }
    const isNonCoder =
      user &&
      resolveEffectiveExperienceMode(user.experienceMode, {
        projectCount: projects.length,
        recommendedMode: systemAiAdaptation?.effectiveMode,
      }) === 'non_coder';
    setPromotedNotice(
      isNonCoder
        ? 'Moved to Full App Build. Review your description below and click Build app when ready.'
        : 'Moved to Build mode (Full-Stack). Review your squad and click Build app to launch.'
    );
    navigate('dashboard');
  }

  const effectiveMode: 'non_coder' | 'coder' = user
    ? resolveEffectiveExperienceMode(user.experienceMode, {
        projectCount: projects.length,
        recommendedMode: systemAiAdaptation?.effectiveMode,
      })
    : 'non_coder';

  const baseNavIds = user
    ? resolveVisibleNavIds(user.experienceMode, effectiveMode, experienceModes)
    : ['dashboard', 'templates', 'connections', 'settings'];
  const visibleNavIds = Array.from(new Set([...baseNavIds, 'canvas', 'local_models']));

  useEffect(() => {
    if (user && view !== 'project' && view !== 'terminal' && !visibleNavIds.includes(view)) {
      navigate('dashboard');
    }
  }, [user, view, visibleNavIds.join(',')]);

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0B1120] text-sm text-slate-600 dark:text-slate-400">
        Loading workspace...
      </div>
    );
  }

  if (!user) {
    if (view === 'terminal') {
      return (
        <div className="h-dvh bg-slate-950 text-slate-100 flex flex-col">
          <header className="h-12 border-b border-slate-800 bg-slate-900 px-3 sm:px-4 flex items-center justify-between gap-2 shrink-0">
            <span className="text-sm font-semibold truncate whitespace-nowrap">
              <span className="hidden sm:inline">{branding.appName} · </span>Sandbox Terminal
            </span>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => navigate('local_models')}
                className="text-xs font-medium text-cyan-300 hover:underline whitespace-nowrap shrink-0"
              >
                Local AI
              </button>
              <button
                type="button"
                onClick={() => navigate('dashboard')}
                className="text-xs font-medium text-indigo-400 hover:underline whitespace-nowrap shrink-0"
              >
                Sign In
              </button>
            </div>
          </header>
          <main className="flex-1 min-h-0">
            <Suspense fallback={<ScreenLoadingFallback />}>
              <TerminalPanel sandboxId={null} defaultMode="offline" />
            </Suspense>
          </main>
          <OfflineIndicator />
        </div>
      );
    }
    if (view === 'local_models') {
      return (
        <div className="min-h-screen bg-[#F8F9FA] dark:bg-[#0B0D10] text-[#0D0F12] dark:text-slate-100 flex flex-col">
          <header className="h-12 border-b border-zinc-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 sm:px-4 flex items-center justify-between gap-2 shrink-0">
            <span className="text-sm font-semibold truncate whitespace-nowrap">
              <span className="hidden sm:inline">{branding.appName} · </span>Offline Local AI
            </span>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => navigate('terminal')}
                className="text-xs font-medium text-zinc-600 dark:text-slate-300 hover:underline whitespace-nowrap shrink-0"
              >
                Terminal
              </button>
              <button
                type="button"
                onClick={() => navigate('dashboard')}
                className="text-xs font-medium text-[#0D0F12] dark:text-slate-100 hover:underline whitespace-nowrap shrink-0"
              >
                Sign in
              </button>
            </div>
          </header>
          <main className="flex-1 overflow-y-auto">
            <Suspense fallback={<ScreenLoadingFallback />}>
              <LocalModelsScreen />
            </Suspense>
          </main>
          <OfflineIndicator />
        </div>
      );
    }
    return (
      <LandingHero
        hasUsers={hasUsers}
        inviteRequired={inviteRequired}
        emailConfigured={emailConfigured}
        authProviders={authProviders}
        oauthCallbacks={oauthCallbacks}
        experienceModes={experienceModes}
        defaultExperienceMode={defaultExperienceMode}
        appName={branding.appName}
        shortName={branding.shortName}
        tagline={branding.tagline}
        draftPrompt={draftPrompt}
        onChangeDraftPrompt={setDraftPrompt}
        onOpenOfflineTool={(tool) => navigate(tool)}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const allNavItems: Array<{ id: RouteView; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'dashboard', label: 'Create', icon: LayoutDashboard },
    { id: 'canvas', label: 'Agent Canvas', icon: FolderGit2 },
    { id: 'local_models', label: 'Local AI', icon: HardDrive },
    { id: 'templates', label: 'Templates', icon: LayoutGrid },
    { id: 'models', label: 'Models', icon: Cpu },
    { id: 'teams', label: 'Teams', icon: Users },
    { id: 'connections', label: 'Integrations', icon: KeyRound },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const navItems = allNavItems.filter((item) => visibleNavIds.includes(item.id));

  const activeRouteLabel =
    view === 'project'
      ? projects.find((p) => p.id === activeProjectId)?.name ?? 'App Workspace'
      : view === 'terminal'
      ? 'Terminal'
      : navItems.find((n) => n.id === view)?.label ?? 'Create';

  const hasActiveKey = connections.some((c) => c.status === 'active');

  const sidebarHistoryBlock = (
    <div className="space-y-4 px-2 py-2 overflow-y-auto flex-1 min-h-0">
      {/* Quick New Chat Trigger */}
      <button
        type="button"
        onClick={handleStartNewChat}
        className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-indigo-700 dark:text-indigo-300 bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200/70 dark:border-indigo-900/60 hover:bg-indigo-100/70 dark:hover:bg-indigo-950/70 rounded-lg transition-colors"
      >
        <MessageSquarePlus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>New chat</span>
      </button>

      {/* Recent Chats History */}
      <div className="space-y-1">
        <div className="px-2 text-[11px] font-medium text-slate-400 dark:text-slate-500">
          Recent chats
        </div>
        {chats.length === 0 ? (
          <div className="px-2 py-1 text-[11px] text-slate-400 dark:text-slate-500">
            No saved chats yet
          </div>
        ) : (
          <div className="space-y-0.5">
            {chats.slice(0, 8).map((c) => {
              const isSelected = view === 'dashboard' && activeChatId === c.id;
              return (
                <div
                  key={c.id}
                  className={`group flex items-center gap-1 rounded-lg transition-colors ${
                    isSelected
                      ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleOpenChat(c.id)}
                    title={c.title}
                    className="flex-1 min-w-0 flex items-center gap-2 px-2.5 py-1.5 text-left text-xs truncate"
                  >
                    <MessageSquare className="w-3.5 h-3.5 shrink-0 text-slate-400 dark:text-slate-500" aria-hidden="true" />
                    <span className="truncate">{c.title}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete chat ${c.title}`}
                    onClick={() => void handleDeleteChat(c.id)}
                    className="opacity-0 group-hover:opacity-100 focus:opacity-100 inline-flex items-center justify-center w-6 h-6 mr-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded shrink-0 transition-opacity"
                  >
                    <Trash2 className="w-3 h-3" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Recent Apps / Builds */}
      <div className="space-y-1">
        <div className="px-2 flex items-center justify-between">
          <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500">
            Recent apps
          </span>
          <button
            type="button"
            aria-label="Import or create app"
            onClick={() => {
              setMobileMenuOpen(false);
              setShowCreateProject(true);
            }}
            className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            + Import
          </button>
        </div>
        {projects.length === 0 ? (
          <div className="px-2 py-1 text-[11px] text-slate-400 dark:text-slate-500">
            No apps built yet
          </div>
        ) : (
          <div className="space-y-0.5">
            {projects.slice(0, 8).map((p) => {
              const isSelected = view === 'project' && activeProjectId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => navigate('project', p.id)}
                  title={p.name}
                  className={`w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-xs rounded-lg transition-colors ${
                    isSelected
                      ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-medium'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <FolderKanban className="w-3.5 h-3.5 shrink-0 text-slate-400 dark:text-slate-500" aria-hidden="true" />
                  <span className="truncate">{p.name}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="h-dvh overflow-hidden flex flex-col bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100">
      {/* Slim Single-Row Global Top Bar (hidden on mobile inside ProjectWorkbench to avoid stacked double headers) */}
      <header
        className={`h-13 sm:h-12 shrink-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-3 sm:px-4 items-center justify-between gap-3 ${
          view === 'project' ? 'hidden md:flex' : 'flex'
        }`}
      >
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
          <button
            type="button"
            aria-label="Toggle navigation menu"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="md:hidden inline-flex items-center justify-center w-10 h-10 -ml-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg shrink-0"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
          <a
            href="#dashboard"
            onClick={(e) => {
              e.preventDefault();
              navigate('dashboard');
            }}
            className="inline-flex items-center gap-2 text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-50 whitespace-nowrap shrink-0"
          >
            <img
              src="/icon.svg"
              alt=""
              className="w-6 h-6 rounded-md shadow-xs shrink-0"
            />
            <span className="sm:hidden">{branding.shortName}</span>
            <span className="hidden sm:inline">{branding.appName}</span>
          </a>
          <div className="hidden sm:flex items-center gap-2 text-xs text-slate-400 dark:text-slate-500 pl-2 border-l border-slate-200 dark:border-slate-800 truncate">
            <span>/</span>
            <span className="font-medium text-slate-600 dark:text-slate-300 truncate">{activeRouteLabel}</span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton compact />

          <button
            type="button"
            onClick={() => setShowCreateProject(true)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 sm:py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
              view === 'project'
                ? 'border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
                : 'bg-indigo-600 text-white hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 shadow-xs'
            }`}
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>New app</span>
          </button>

          <div className="h-4 w-px bg-slate-200 dark:bg-slate-800 hidden sm:block" />

          <button
            type="button"
            aria-label="Toggle theme"
            onClick={() => void handleThemeChange(theme === 'dark' ? 'light' : 'dark')}
            className="hidden sm:inline-flex items-center justify-center w-9 h-9 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-50 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <button
            type="button"
            aria-label="Sign out"
            onClick={() => void handleLogout()}
            title="Sign out"
            className="hidden sm:inline-flex items-center justify-center w-9 h-9 text-slate-600 dark:text-slate-300 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Workspace Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {/* Desktop Collapsible Sidebar (Claude/ChatGPT style: primary views + Recent Chats & Apps) */}
        <aside
          className={`hidden md:flex flex-col shrink-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 transition-all duration-200 ${
            sidebarCollapsed ? 'w-16' : 'w-60'
          }`}
        >
          <div className="p-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
            {!sidebarCollapsed && (
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400 px-2 truncate">
                Workspace
              </span>
            )}
            <button
              type="button"
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              onClick={() => setSidebarCollapsed((v) => !v)}
              className="inline-flex items-center justify-center w-8 h-8 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg mx-auto transition-colors"
            >
              {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
            </button>
          </div>

          <nav className="p-2 space-y-0.5 shrink-0 border-b border-slate-100 dark:border-slate-800/80" aria-label="Primary navigation">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.id)}
                  title={item.label}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                    active
                      ? 'bg-slate-100 dark:bg-slate-800/90 text-slate-900 dark:text-slate-100 font-semibold'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400 dark:text-slate-500'
                    }`}
                  />
                  {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                </button>
              );
            })}
          </nav>

          {!sidebarCollapsed ? (
            sidebarHistoryBlock
          ) : (
            <div className="flex-1 flex flex-col items-center pt-2 gap-1">
              <button
                type="button"
                title="New chat"
                aria-label="New chat"
                onClick={handleStartNewChat}
                className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-indigo-600 dark:text-indigo-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <MessageSquarePlus className="w-4 h-4" />
              </button>
            </div>
          )}

          <div className="p-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 shrink-0">
            {!sidebarCollapsed ? (
              <div className="truncate font-medium text-slate-600 dark:text-slate-300" title={user.email}>
                {user.email}
              </div>
            ) : (
              <div className="w-8 h-8 rounded-lg bg-slate-900 text-white dark:bg-indigo-600 flex items-center justify-center font-semibold text-xs mx-auto">
                {user.email.slice(0, 1).toUpperCase()}
              </div>
            )}
          </div>
        </aside>

        {/* Mobile Slide-over Overlay */}
        {mobileMenuOpen && (
          <div className="md:hidden fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex">
            <div className="w-72 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col justify-between shadow-2xl h-full">
              <div className="p-4 pb-2 flex items-center justify-between border-b border-slate-100 dark:border-slate-800 shrink-0">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Navigation &amp; History
                </span>
                <button
                  type="button"
                  aria-label="Close navigation menu"
                  onClick={() => setMobileMenuOpen(false)}
                  className="inline-flex items-center justify-center w-9 h-9 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <nav className="p-3 space-y-1 border-b border-slate-100 dark:border-slate-800 shrink-0">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const active = view === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => navigate(item.id)}
                      className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium ${
                        active
                          ? 'bg-slate-100 dark:bg-slate-800/90 text-slate-900 dark:text-slate-100 font-semibold'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <Icon className={`w-4 h-4 ${active ? 'text-indigo-600 dark:text-indigo-400' : ''}`} />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>

              {sidebarHistoryBlock}

              <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2 shrink-0">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => void handleThemeChange(theme === 'dark' ? 'light' : 'dark')}
                    className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                    <span>{theme === 'dark' ? 'Light theme' : 'Dark theme'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLogout()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>Sign out</span>
                  </button>
                </div>
                <div className="px-2 text-xs text-slate-500 truncate">
                  Signed in as <span className="font-medium text-slate-900 dark:text-slate-100">{user.email}</span>
                </div>
              </div>
            </div>
            <div className="flex-1" onClick={() => setMobileMenuOpen(false)} />
          </div>
        )}

        {/* View Router Content Area */}
        <main className="flex-1 min-w-0 overflow-y-auto bg-slate-50 dark:bg-[#0B1120]">
          <Suspense fallback={<ScreenLoadingFallback />}>
          {view === 'dashboard' && (
            <DashboardScreen
              projects={projects}
              connections={connections}
              teams={teams}
              roles={roles}
              availableModels={availableModels}
              chats={chats}
              activeChatId={activeChatId}
              customTemplates={customTemplates}
              resetChatNonce={resetChatNonce}
              activeTeamId={activeTeamId}
              experienceMode={user.experienceMode}
              effectiveMode={effectiveMode}
              experienceModes={experienceModes}
              systemAiAdaptation={systemAiAdaptation}
              onSwitchExperienceMode={handleSwitchExperienceMode}
              onChangeActiveTeam={setActiveTeamId}
              onChangeActiveChatId={setActiveChatId}
              onRefreshChats={refreshChats}
              onRefreshTemplates={refreshTemplates}
              onRefreshTeams={refreshTeams}
              onOpenProject={(pid) => navigate('project', pid)}
              onProjectQuickStarted={async (pid) => {
                await refreshProjects();
                navigate('project', pid);
              }}
              onLaunchTemplate={handleLaunchTemplate}
              onGoToTemplates={() => navigate('templates')}
              onGoToConnections={() => navigate('connections')}
              onGoToTeams={() => navigate('teams')}
              onCreateProject={() => setShowCreateProject(true)}
              initialPrompt={draftPrompt}
              promotedNotice={promotedNotice}
              onClearPromotedNotice={() => setPromotedNotice(null)}
            />
          )}

          {view === 'templates' && (
            <TemplatesScreen
              customTemplates={customTemplates}
              existingProjectNames={projects.map((p) => p.name)}
              hasActiveKey={hasActiveKey}
              effectiveMode={effectiveMode}
              experienceModes={experienceModes}
              systemAiAdaptation={systemAiAdaptation}
              onRefreshTemplates={refreshTemplates}
              onLaunchTemplate={handleLaunchTemplate}
              onSwitchToFullBuild={handleSwitchFromTemplateToFullBuild}
              onGoToConnections={() => navigate('connections')}
            />
          )}

          {view === 'canvas' && (
            <AgentCanvasScreen
              projects={projects}
              onOpenLocalModels={() => navigate('local_models')}
              onOpenSettings={() => navigate('settings')}
            />
          )}

          {view === 'local_models' && <LocalModelsScreen />}

          {view === 'terminal' && (
            <div className="h-full min-h-[420px] flex flex-col">
              <TerminalPanel sandboxId={null} defaultMode="offline" />
            </div>
          )}

          {view === 'connections' && (
            <ConnectionScreen
              connections={connections}
              providers={providers}
              accountIntegrations={accountIntegrations}
              uiStrings={uiStrings}
              onRefreshConnections={refreshConnections}
              onConnectionSynced={async () => {
                await Promise.all([refreshCatalog(), refreshTeams(), refreshSystemAiStatus(true)]);
              }}
              onContinueToModels={() => navigate(visibleNavIds.includes('models') ? 'models' : 'dashboard')}
              onExploreReadOnly={() => navigate('dashboard')}
            />
          )}

          {view === 'models' && (
            <ModelCatalogScreen
              connections={connections}
              selectedRoutes={selectedRoutes}
              onToggleRoute={handleToggleRoute}
              onContinueToTeam={() => navigate('teams')}
              onGoToConnections={() => navigate('connections')}
              onGoToCreate={() => navigate('dashboard')}
            />
          )}

          {view === 'teams' && (
            <TeamEditorScreen
              selectedRoutes={selectedRoutes}
              teams={teams}
              roles={roles}
              onRefreshTeams={refreshTeams}
              onSelectActiveTeam={setActiveTeamId}
            />
          )}

          {view === 'project' && activeProjectId && (
            <ProjectWorkbench
              projectId={activeProjectId}
              teams={teams}
              roles={roles}
              activeTeamId={activeTeamId}
              onChangeActiveTeam={setActiveTeamId}
              onRefreshTeams={refreshTeams}
              availableModels={availableModels}
              draftPrompt={draftPrompt}
              onChangeDraftPrompt={setDraftPrompt}
              onOpenTeams={() => navigate(visibleNavIds.includes('teams') ? 'teams' : 'settings')}
              onOpenConnections={() => navigate('connections')}
              onBackToDashboard={() => navigate('dashboard')}
              onOpenMobileMenu={() => setMobileMenuOpen(true)}
              runtimeProfiles={runtimeProfiles}
              onProjectUpdated={refreshProjects}
              onProjectRemixed={async (newPid) => {
                await refreshProjects();
                navigate('project', newPid);
              }}
              onProjectDeleted={async () => {
                await refreshProjects();
                navigate('dashboard');
              }}
            />
          )}

          {view === 'settings' && (
            <SettingsScreen
              user={user}
              theme={theme}
              effectiveMode={effectiveMode}
              experienceModes={experienceModes}
              availableModels={availableModels}
              systemAiConfig={systemAiConfig}
              systemAiActiveRoute={systemAiActiveRoute}
              onSwitchExperienceMode={handleSwitchExperienceMode}
              onAutoAssembleTeam={handleAutoAssembleTeam}
              onNavigate={(target) => navigate(target as RouteView)}
              onChangeTheme={handleThemeChange}
              onConfigSaved={refreshAuthAndConfig}
            />
          )}
          </Suspense>
        </main>
      </div>

      {/* New Project Setup Modal */}
      {showCreateProject && (
        <Suspense fallback={null}>
          <ProjectSetupModal
            runtimeProfiles={runtimeProfiles}
            onClose={() => setShowCreateProject(false)}
            onCreated={(newPid) => {
              setShowCreateProject(false);
              setDraftPrompt('');
              void refreshProjects().then(() => navigate('project', newPid));
            }}
          />
        </Suspense>
      )}
      <OfflineIndicator />
    </div>
  );
}
