import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Play,
  Download,
  BookmarkPlus,
  Terminal as TerminalIcon,
  FolderTree,
  Users,
  Globe,
  ExternalLink,
  RefreshCw,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Clock,
  Loader2,
  Code2,
  Eye,
  SlidersHorizontal,
  Settings,
  RotateCw,
  ChevronDown,
  ChevronRight,
  X,
  Check,
  Swords,
  ShieldCheck,
  Rocket,
  Archive,
  Smartphone,
  Wrench,
  Database,
  MousePointerClick,
  Copy,
  ArrowLeft,
  ChevronUp,
  ArrowUpRight,
  Hand,
  Menu,
  Search,
  Columns2,
} from 'lucide-react';
import { RunChecklistCard } from './workbench/RunChecklistCard';
import { apiFetch, ApiError, buildWsUrl, getAuthToken } from '../lib/api';
import { formatUpstreamErrorMessage, isAppDecidedForSuggestions } from '../core/catalog';
import { computeUnifiedHunks } from '../core/diff';
import { searchCodebaseRanked } from '../core/search';
import {
  buildSplitDiffRows,
  closeOpenFileTab,
  resolveMobileSurfaceForHub,
  upsertOpenFileTab,
  type MobileSurfaceId,
} from '../core/workbench';
import {
  buildProjectNextStepStarters,
  countBuildFiles,
  describeRunErrorRecovery,
  formatRuntimeProfileLabel,
  humanizeEventType,
  humanizeExecutionStatus,
  humanizePreviewStatus,
  humanizeRunStatus,
  humanizeSyncKind,
  humanizeTaskStatus,
} from '../core/formatting';
import { detectChatActionIntent, normalizeExecutionDiscipline, resolvePromotedProjectGoal } from '../core/orchestration';
import { sanitizeConnectionLabel } from '../core/teamAssembly';
import { parseSseChunk } from '../core/streaming';
import type {
  ArenaBatch,
  BrowserQaCheck,
  DeploymentAuditIssue,
  DeploymentRecord,
  ExecutionDiscipline,
  ImageAttachment,
  MemoryItem,
  OrchestrationConfig,
  PermissionMode,
  PlatformTopology,
  ProjectMessage,
  PromptSuggestion,
  RoleTemplate,
  RuntimeProfile,
  SaasConnectorRecord,
  SandboxTakeoverState,
} from '../core/types';
import { ApiExplorerTab } from './ApiExplorerTab';
import { ChatComposer, type ComposerMode } from './ChatComposer';
import { CodeEditor } from './CodeEditor';
import { DataBrowserTab } from './DataBrowserTab';
import { FormattedMessage } from './FormattedMessage';
import { JobsTab } from './JobsTab';
import type { CatalogModelWithRec } from './ModelCatalogScreen';
import type { SavedTeam } from './TeamEditorScreen';
import { TerminalPanel } from './TerminalPanel';
import { ActivityHub, StatusDim } from './workbench/ActivityHub';
import { CommandPaletteModal, type PaletteActionEntry } from './workbench/CommandPaletteModal';
import { PublishHub, type DeployAuditState } from './workbench/PublishHub';
import { ProjectSettingsModal } from './workbench/ProjectSettingsModal';

interface ProjectWorkbenchProps {
  projectId: string;
  teams: SavedTeam[];
  roles?: RoleTemplate[];
  activeTeamId: string | null;
  onChangeActiveTeam: (teamId: string) => void;
  onRefreshTeams?: () => Promise<void>;
  availableModels?: CatalogModelWithRec[];
  draftPrompt: string;
  onChangeDraftPrompt: (val: string) => void;
  onOpenTeams?: () => void;
  onOpenConnections?: () => void;
  onBackToDashboard?: () => void;
  onOpenMobileMenu?: () => void;
  runtimeProfiles?: RuntimeProfile[];
  onProjectUpdated?: () => Promise<void>;
  onProjectRemixed?: (newProjectId: string) => Promise<void>;
  onProjectDeleted?: () => Promise<void>;
}

interface DetectedLanguageInfo {
  id: string;
  name: string;
  buildCommand: string;
  testCommand: string;
  dirs: string[];
  status: 'verified_in_container' | 'remote_runner_ready' | 'requires_external_runner';
  missingBinaries: string[];
}

interface ProjectDetailData {
  project: Record<string, unknown>;
  files: Array<{ path: string; content: string; digest: string; sizeBytes: number; isBinary: boolean }>;
  revisions: Array<{ id: string; parent_revision_id: string | null; branch_name: string; author_type: string; author_id: string; summary: string; content_digest: string; created_at: string }>;
  checkpoints: Array<{ id: string; revision_id: string; label: string; description: string; created_at: string }>;
  runs: Array<Record<string, unknown>>;
  messages?: ProjectMessage[];
  arenaBatches?: ArenaBatch[];
  agentsMd?: string;
  buildRunsCount?: number;
  sandboxes: Array<{ id: string; branch_name: string; runtime_profile_id: string; status: string; last_revision_id: string | null; created_at: string }>;
  executions: Array<{ id: string; command: string; cwd: string; status: string; exit_code: number; tests_discovered: number; tests_passed: number; tests_failed: number; output_excerpt: string; duration_ms: number; started_at: string }>;
  previews: Array<{ id: string; service_name: string; target_port: number; readiness_status: string; status: string; revision_id: string | null; expires_at: string }>;
  findings: Array<{ id: string; severity: string; file_path: string; description: string; resolution_status: string; revision_id: string }>;
  gitLog: Array<{ sha: string; author: string; date: string; message: string }>;
  detectedLanguages?: DetectedLanguageInfo[];
  takeover?: SandboxTakeoverState;
}

interface RunSyncMessageRow {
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

interface RunDetailData {
  run: Record<string, unknown>;
  tasks: Array<Record<string, unknown>>;
  events: Array<{ seq: number; id: string; task_id: string | null; actor_type: string; actor_id: string; event_type: string; payload_json: string; created_at: string }>;
  reviews: Array<Record<string, unknown>>;
  approvals: Array<{ id: string; action_type: string; target_ref: string; target_digest: string; status: string; created_at: string }>;
  syncMessages?: RunSyncMessageRow[];
}

type WorkbenchHub = 'preview' | 'code' | 'backend' | 'publish' | 'activity';
type CodeSubTab = 'files' | 'changes' | 'tests' | 'instructions';
type BackendSubTab = 'data' | 'apis' | 'jobs' | 'secrets';
type ActivitySubTab = 'agents' | 'memory' | 'status';
type MobileSurface = MobileSurfaceId;

function rgbCssToHex(rawCss: string, fallback = '#0f172a'): string {
  const m = String(rawCss || '').match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (!m) return fallback;
  const toHex = (n: string) => Math.min(255, Math.max(0, Number(n))).toString(16).padStart(2, '0');
  return `#${toHex(m[1])}${toHex(m[2])}${toHex(m[3])}`;
}

export function ProjectWorkbench({
  projectId,
  teams,
  roles = [],
  activeTeamId,
  onChangeActiveTeam,
  onRefreshTeams,
  availableModels = [],
  draftPrompt,
  onChangeDraftPrompt,
  onOpenTeams,
  onOpenConnections,
  onBackToDashboard,
  onOpenMobileMenu,
  runtimeProfiles = [],
  onProjectUpdated,
  onProjectRemixed,
  onProjectDeleted,
}: ProjectWorkbenchProps) {
  const [data, setData] = useState<ProjectDetailData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [projectNotFound, setProjectNotFound] = useState(false);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [runDetail, setRunDetail] = useState<RunDetailData | null>(null);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [secrets, setSecrets] = useState<Array<{ id: string; name: string; hint: string; scope: string }>>([]);

  const [activeHub, setActiveHub] = useState<WorkbenchHub>('preview');
  const [codeSubTab, setCodeSubTab] = useState<CodeSubTab>('files');
  const [backendSubTab, setBackendSubTab] = useState<BackendSubTab>('data');
  const [activitySubTab, setActivitySubTab] = useState<ActivitySubTab>('agents');
  const [showPreviewOptions, setShowPreviewOptions] = useState(false);
  const [showPreviewCheckpoints, setShowPreviewCheckpoints] = useState(false);
  const [showBuildArtifacts, setShowBuildArtifacts] = useState(false);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const headerMenuRef = useRef<HTMLDivElement>(null);
  const [mobileSurface, setMobileSurface] = useState<MobileSurface>('chat');
  const [mobileDetailsOpen, setMobileDetailsOpen] = useState(false);
  const [arcadeOpen, setArcadeOpen] = useState(false);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [terminalExpanded, setTerminalExpanded] = useState(false);
  const [platformTopology, setPlatformTopology] = useState<PlatformTopology | null>(null);
  const [releasingTakeover, setReleasingTakeover] = useState(false);

  const [mode, setMode] = useState<ComposerMode>('build');
  const [permissionMode, setPermissionMode] = useState<PermissionMode>('bounded_auto');
  const [maxConcurrency, setMaxConcurrency] = useState(4);
  const [crossModelAdversarial, setCrossModelAdversarial] = useState(true);
  const [executionDiscipline, setExecutionDiscipline] = useState<ExecutionDiscipline>('both');
  const [continuousRunRecovery, setContinuousRunRecovery] = useState<boolean>(true);
  const [workspaceOrchDefaults, setWorkspaceOrchDefaults] = useState<{
    executionDiscipline: ExecutionDiscipline;
    continuousRunRecovery: boolean;
  }>({ executionDiscipline: 'both', continuousRunRecovery: true });
  const [arenaRouteIds, setArenaRouteIds] = useState<string[]>([]);
  const [selectedChatRouteId, setSelectedChatRouteId] = useState<string>('');
  const [promotingEntryId, setPromotingEntryId] = useState<string | null>(null);
  const [localCatalog, setLocalCatalog] = useState<CatalogModelWithRec[]>([]);
  const [dispatching, setDispatching] = useState(false);
  const [chatBusy, setChatBusy] = useState(false);
  const [streamingChatText, setStreamingChatText] = useState('');
  const [taskLiveStreams, setTaskLiveStreams] = useState<Record<string, { agentName: string; text: string }>>({});
  const [pendingUserMsg, setPendingUserMsg] = useState<ProjectMessage | null>(null);
  const [retryingRun, setRetryingRun] = useState(false);
  const [resumingRun, setResumingRun] = useState(false);
  const [remixingProject, setRemixingProject] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templateNotice, setTemplateNotice] = useState<string | null>(null);
  const [exportingZip, setExportingZip] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [expandedRunDetails, setExpandedRunDetails] = useState<Set<string>>(new Set());
  const chatAbortRef = useRef<AbortController | null>(null);
  const chatBottomRef = useRef<HTMLDivElement>(null);

  const [agentsMdDraft, setAgentsMdDraft] = useState('');
  const [savingAgentsMd, setSavingAgentsMd] = useState(false);
  const [agentsMdNotice, setAgentsMdNotice] = useState<string | null>(null);

  // Live AI suggestions (strictly post-decision)
  const [aiSuggestions, setAiSuggestions] = useState<PromptSuggestion[]>([]);
  const [aiSuggestionsLoading, setAiSuggestionsLoading] = useState(false);
  const lastSuggestionKeyRef = useRef<string>('');

  // Inline Project Settings Modal
  const [projectSettingsOpen, setProjectSettingsOpen] = useState(false);
  const [editName, setEditName] = useState('');
  const [editGoal, setEditGoal] = useState('');
  const [editAcceptance, setEditAcceptance] = useState('');
  const [editInstructions, setEditInstructions] = useState('');
  const [editStackProfileId, setEditStackProfileId] = useState('');
  const [editPermissionMode, setEditPermissionMode] = useState<PermissionMode>('bounded_auto');
  const [editMaxSpendUsd, setEditMaxSpendUsd] = useState('2.50');
  const [editExecutionDiscipline, setEditExecutionDiscipline] = useState<ExecutionDiscipline>('both');
  const [editContinuousRecovery, setEditContinuousRecovery] = useState<boolean>(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [confirmDeleteProject, setConfirmDeleteProject] = useState(false);
  const [deletingProject, setDeletingProject] = useState(false);

  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);

  // File editor state
  const [selectedFilePath, setSelectedFilePath] = useState<string>('');
  const [openFileTabs, setOpenFileTabs] = useState<string[]>([]);
  const [editorContent, setEditorContent] = useState<string>('');
  const [editorDirty, setEditorDirty] = useState(false);
  const [fileSearch, setFileSearch] = useState('');
  const [fileSearchMode, setFileSearchMode] = useState<'files' | 'code'>('files');
  const [mobileFilesOpen, setMobileFilesOpen] = useState(false);
  const [newFilePath, setNewFilePath] = useState('');
  const [savingFile, setSavingFile] = useState(false);

  // Diff compare state
  const [diffBaseRev, setDiffBaseRev] = useState<string>('');
  const [diffTargetRev, setDiffTargetRev] = useState<string>('');
  const [diffViewMode, setDiffViewMode] = useState<'unified' | 'split'>('unified');
  const [diffs, setDiffs] = useState<Array<{ path: string; changeType: string; before: string; after: string }>>([]);
  const [applyingHunkKey, setApplyingHunkKey] = useState<string | null>(null);
  const [diffNotice, setDiffNotice] = useState<string | null>(null);

  // Preview state
  const [previewViewport, setPreviewViewport] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [previewRole, setPreviewRole] = useState<'auto' | 'guest' | 'user' | 'admin'>('auto');
  const [inspectElementMode, setInspectElementMode] = useState(false);
  const [selectedPreviewEl, setSelectedPreviewEl] = useState<{
    tagName: string;
    id: string;
    className: string;
    selectorHint: string;
    originalText: string;
    originalColor: string;
    originalBg: string;
    originalFontSize: string;
  } | null>(null);
  const [inlineElText, setInlineElText] = useState('');
  const [inlineElColor, setInlineElColor] = useState('#0f172a');
  const [inlineElBg, setInlineElBg] = useState('#ffffff');
  const [inlineElFontSize, setInlineElFontSize] = useState('');
  const [elStyleDirty, setElStyleDirty] = useState<{ color: boolean; bg: boolean; fontSize: boolean }>({
    color: false,
    bg: false,
    fontSize: false,
  });
  const [attachments, setAttachments] = useState<ImageAttachment[]>([]);
  const [previewRuntimeErrors, setPreviewRuntimeErrors] = useState<string[]>([]);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [inspectBusy, setInspectBusy] = useState(false);
  const [previewStartCmd, setPreviewStartCmd] = useState('');
  const [previewLogs, setPreviewLogs] = useState<string[]>([]);
  const [previewCommandUsed, setPreviewCommandUsed] = useState<string>('');
  const [showPreviewLogs, setShowPreviewLogs] = useState(false);
  const [inspectionReport, setInspectionReport] = useState<{
    ok: boolean;
    title: string;
    textExcerpt: string;
    consoleErrors: string[];
    mobileOverflowPx?: number;
    brokenImagesCount?: number;
    interactiveCount?: number;
    qaChecks?: BrowserQaCheck[];
    screenshotPath: string | null;
    error?: string;
  } | null>(null);
  const previewIframeRef = useRef<HTMLIFrameElement | null>(null);
  const selectedIframeNodeRef = useRef<HTMLElement | null>(null);

  // Quick test command & polyglot verification
  const [testCmd, setTestCmd] = useState('npm test');
  const [runningCmd, setRunningCmd] = useState(false);
  const [syncTitle, setSyncTitle] = useState('');
  const [syncContent, setSyncContent] = useState('');
  const [syncKind, setSyncKind] = useState<'contract' | 'handoff'>('contract');
  const [postingSync, setPostingSync] = useState(false);

  // Memory form
  const [memTitle, setMemTitle] = useState('');
  const [memContent, setMemContent] = useState('');
  const [memScope, setMemScope] = useState<MemoryItem['scope']>('project_persistent');
  const [memSearch, setMemSearch] = useState('');

  // Secret form
  const [secName, setSecName] = useState('');
  const [secValue, setSecValue] = useState('');

  // Event expansion
  const [expandedEvents, setExpandedEvents] = useState<Set<string>>(new Set());

  // Deploy & Compaction / Plan approval state
  const [deployments, setDeployments] = useState<DeploymentRecord[]>([]);
  const [deployAudit, setDeployAudit] = useState<DeployAuditState | null>(null);
  const [deployArtifactTab, setDeployArtifactTab] = useState<'dockerfile' | 'manifest' | 'dockerignore'>('dockerfile');
  const [deployWebhookUrl, setDeployWebhookUrl] = useState('');
  const [githubRepoSlug, setGithubRepoSlug] = useState('');
  const [githubBranch, setGithubBranch] = useState('main');
  const [githubCommitMsg, setGithubCommitMsg] = useState('');
  const [githubToken, setGithubToken] = useState('');
  const [vercelProjectName, setVercelProjectName] = useState('');
  const [vercelToken, setVercelToken] = useState('');
  const [deployBusy, setDeployBusy] = useState(false);
  const [expandedDeployLogId, setExpandedDeployLogId] = useState<string | null>(null);
  const [customDomainDraft, setCustomDomainDraft] = useState('');
  const [savingDomain, setSavingDomain] = useState(false);
  const [domainSavedNotice, setDomainSavedNotice] = useState<string | null>(null);
  const [saasConnectors, setSaasConnectors] = useState<SaasConnectorRecord[]>([]);
  const [githubRepos, setGithubRepos] = useState<Array<{ fullName: string; defaultBranch: string; private: boolean; url: string }>>([]);
  const [loadingGithubRepos, setLoadingGithubRepos] = useState(false);
  const [compacting, setCompacting] = useState(false);
  const [approvingPlanRunId, setApprovingPlanRunId] = useState<string | null>(null);

  const lastSeqRef = useRef(0);
  const latestRevRef = useRef<string>('');
  const selectedFilePathRef = useRef<string>('');
  const userSelectedFileRef = useRef(false);
  const editorDirtyRef = useRef(false);
  const domainDirtyRef = useRef(false);
  const autoSwitchedPreviewRef = useRef<string | null>(null);

  function updateSelectedFilePath(nextPath: string) {
    selectedFilePathRef.current = nextPath;
    setSelectedFilePath(nextPath);
    if (nextPath) {
      setOpenFileTabs((prev) => upsertOpenFileTab(prev, nextPath, 6));
    }
  }

  function openProjectFileInEditor(filePath: string) {
    const target = data?.files.find((f) => f.path === filePath);
    if (!target) return;
    userSelectedFileRef.current = true;
    editorDirtyRef.current = false;
    setEditorDirty(false);
    updateSelectedFilePath(target.path);
    setEditorContent(target.content);
    setActiveHub('code');
    setCodeSubTab('files');
    setMobileSurface('code');
    setMobileFilesOpen(false);
  }

  function pickPreferredFile(files: ProjectDetailData['files']) {
    if (files.length === 0) return null;
    const preferredOrder = ['index.html', 'src/App.tsx', 'src/app.tsx', 'src/index.ts', 'app.py', 'main.py', 'server.ts', 'package.json'];
    for (const candidate of preferredOrder) {
      const hit = files.find((f) => f.path.toLowerCase() === candidate.toLowerCase());
      if (hit) return hit;
    }
    return files.find((f) => f.path.toLowerCase() !== 'readme.md' && !f.isBinary) ?? files[0];
  }

  async function loadProject(syncSelectedFile = false): Promise<boolean> {
    try {
      const res = await apiFetch<ProjectDetailData>(`/api/projects/${projectId}`);
      setData(res);
      setLoadError(null);
      setProjectNotFound(false);
      const pm = String(res.project.permission_mode || '');
      if (pm === 'bounded_auto' || pm === 'approval_required' || pm === 'plan_readonly') {
        setPermissionMode(pm);
      }
      try {
        const b = JSON.parse(String(res.project.budget_json || '{}')) as {
          executionDiscipline?: unknown;
          continuousRunRecovery?: unknown;
        };
        if (typeof b.executionDiscipline === 'string') {
          setExecutionDiscipline(normalizeExecutionDiscipline(b.executionDiscipline));
        } else {
          setExecutionDiscipline(workspaceOrchDefaults.executionDiscipline);
        }
        if (typeof b.continuousRunRecovery === 'boolean') {
          setContinuousRunRecovery(b.continuousRunRecovery);
        } else {
          setContinuousRunRecovery(workspaceOrchDefaults.continuousRunRecovery);
        }
      } catch {
        // Keep existing defaults
      }
      if (!savingAgentsMd) {
        setAgentsMdDraft((prev) => (prev === '' && res.agentsMd ? res.agentsMd : prev || res.agentsMd || ''));
      }
      if (!domainDirtyRef.current) {
        setCustomDomainDraft(String(res.project.custom_domain || ''));
      }
      const preferred = pickPreferredFile(res.files);
      const hasNonReadme = res.files.some((f) => f.path.toLowerCase() !== 'readme.md');
      const currentSelected = selectedFilePathRef.current;
      if (!currentSelected && preferred) {
        updateSelectedFilePath(preferred.path);
        setEditorContent(preferred.content);
        editorDirtyRef.current = false;
        setEditorDirty(false);
      } else if (!userSelectedFileRef.current && currentSelected.toLowerCase() === 'readme.md' && hasNonReadme && preferred) {
        updateSelectedFilePath(preferred.path);
        setEditorContent(preferred.content);
        editorDirtyRef.current = false;
        setEditorDirty(false);
      } else if (currentSelected && (syncSelectedFile || !editorDirtyRef.current)) {
        const updated = res.files.find((f) => f.path === currentSelected);
        if (updated) {
          setEditorContent(updated.content);
          editorDirtyRef.current = false;
          setEditorDirty(false);
        } else if (preferred) {
          updateSelectedFilePath(preferred.path);
          setEditorContent(preferred.content);
          editorDirtyRef.current = false;
          setEditorDirty(false);
        } else {
          setEditorContent('');
          editorDirtyRef.current = false;
          setEditorDirty(false);
        }
      }
      if (res.runs.length > 0 && !activeRunId) {
        setActiveRunId(String(res.runs[0].id));
      }
      const newestId = res.revisions[0]?.id ?? '';
      const prevNewest = latestRevRef.current;
      latestRevRef.current = newestId;
      if (res.revisions.length >= 2 && (!diffTargetRev || diffTargetRev === prevNewest)) {
        setDiffTargetRev(res.revisions[0].id);
        setDiffBaseRev(res.revisions[1].id);
      } else if (res.revisions.length === 1 && !diffTargetRev) {
        setDiffTargetRev(res.revisions[0].id);
      }
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setProjectNotFound(true);
        setLoadError('This project no longer exists or is unavailable in the active workspace.');
      } else {
        setLoadError(err instanceof Error ? err.message : 'Unable to load project.');
      }
      return false;
    }
  }

  async function loadMemories() {
    try {
      const res = await apiFetch<{ items?: MemoryItem[] }>(
        `/api/memory?projectId=${encodeURIComponent(projectId)}&search=${encodeURIComponent(memSearch)}`
      );
      setMemories(res.items ?? []);
    } catch {
      // Ignore transient/not-found memory fetch errors
    }
  }

  async function loadSecrets() {
    try {
      const res = await apiFetch<{ secrets?: Array<{ id: string; name: string; hint: string; scope: string }> }>(
        `/api/projects/${projectId}/secrets`
      );
      setSecrets(res.secrets ?? []);
    } catch {
      // Avoid unhandled promise rejections if project is missing/deleted
    }
  }

  async function loadRun(runId: string) {
    try {
      const res = await apiFetch<RunDetailData>(`/api/runs/${runId}`);
      setRunDetail(res);
      if (res.events.length > 0) {
        lastSeqRef.current = res.events[res.events.length - 1].seq;
      }
    } catch {
      // Ignore missing/transient run polling errors
    }
  }

  async function loadDeployments() {
    try {
      const [res, connRes] = await Promise.all([
        apiFetch<{
          deployments: DeploymentRecord[];
          audit: {
            issues: DeploymentAuditIssue[];
            artifacts: {
              dockerfile: string;
              dockerignore: string;
              deployManifest: string;
              buildCommand: string | null;
              publishDir: string;
            };
            revisionId: string | null;
          };
        }>(`/api/projects/${projectId}/deployments`),
        apiFetch<{ connectors: SaasConnectorRecord[] }>('/api/saas-connectors').catch(() => ({
          connectors: [] as SaasConnectorRecord[],
        })),
      ]);
      setDeployments(res.deployments ?? []);
      setDeployAudit(res.audit ?? null);
      const activeConns = connRes.connectors ?? [];
      setSaasConnectors(activeConns);
      if (activeConns.some((c) => c.provider === 'github' && c.status === 'active')) {
        setLoadingGithubRepos(true);
        apiFetch<{ repos: Array<{ fullName: string; defaultBranch: string; private: boolean; url: string }> }>(
          '/api/connectors/github/repos'
        )
          .then((r) => setGithubRepos(r.repos ?? []))
          .catch(() => setGithubRepos([]))
          .finally(() => setLoadingGithubRepos(false));
      } else {
        setGithubRepos([]);
      }
    } catch {
      // Ignore transient load errors
    }
  }

  async function fetchAiSuggestions(force = false) {
    if (!force && isSuggestionSuppressed) {
      setAiSuggestionsLoading(false);
      return;
    }
    if (aiSuggestionsLoading && !force) return;
    setAiSuggestionsLoading(true);
    try {
      const res = await apiFetch<{ decided: boolean; suggestions: PromptSuggestion[] }>(
        `/api/projects/${projectId}/suggestions`,
        {
          method: 'POST',
          body: JSON.stringify({ teamId: activeTeamId || teams[0]?.id }),
        }
      );
      setAiSuggestions(res.decided ? res.suggestions : []);
    } catch {
      if (force) setAiSuggestions([]);
    } finally {
      setAiSuggestionsLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    lastSeqRef.current = 0;
    lastSuggestionKeyRef.current = '';
    setData(null);
    setLoadError(null);
    setProjectNotFound(false);
    setActiveRunId(null);
    setRunDetail(null);
    updateSelectedFilePath('');
    setOpenFileTabs([]);
    userSelectedFileRef.current = false;
    editorDirtyRef.current = false;
    setEditorDirty(false);
    setCommandPaletteOpen(false);
    domainDirtyRef.current = false;
    setCustomDomainDraft('');
    setDomainSavedNotice(null);
    setAgentsMdDraft('');
    setAgentsMdNotice(null);
    setMobileDetailsOpen(false);
    autoSwitchedPreviewRef.current = null;
    setAiSuggestions([]);
    setProjectSettingsOpen(false);
    setStreamingChatText('');
    setTaskLiveStreams({});
    setDiffNotice(null);
    void (async () => {
      const ok = await loadProject();
      if (ok && !cancelled) {
        await Promise.all([loadSecrets(), loadMemories()]);
      }
    })();
    if (availableModels.length === 0) {
      apiFetch<{ models: CatalogModelWithRec[] }>('/api/catalog')
        .then((r) => {
          if (!cancelled) setLocalCatalog(r.models ?? []);
        })
        .catch(() => {});
    }
    apiFetch<{ sections?: { orchestration?: { value?: Partial<OrchestrationConfig> } } }>('/api/config')
      .then((res) => {
        if (cancelled) return;
        const orch = res.sections?.orchestration?.value;
        if (orch) {
          const disc = normalizeExecutionDiscipline(orch.executionDiscipline);
          const rec = orch.continuousRunRecovery !== false;
          setWorkspaceOrchDefaults({ executionDiscipline: disc, continuousRunRecovery: rec });
        }
      })
      .catch(() => {});
    apiFetch<{ topology?: PlatformTopology }>('/api/platform/topology')
      .then((res) => {
        if (!cancelled && res.topology) setPlatformTopology(res.topology);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const modelPool = availableModels.length > 0 ? availableModels : localCatalog;

  useEffect(() => {
    const active = modelPool.filter((m) => m.available);
    if (!selectedChatRouteId && active.length > 0) {
      setSelectedChatRouteId(active[0].routeId);
    }
    if (arenaRouteIds.length === 0 && active.length >= 2) {
      // Pick up to 3 distinct-provider routes when possible
      const picked: string[] = [];
      const seenProviders = new Set<string>();
      for (const m of active) {
        if (!seenProviders.has(m.providerId) && picked.length < 3) {
          picked.push(m.routeId);
          seenProviders.add(m.providerId);
        }
      }
      for (const m of active) {
        if (picked.length < 2 && !picked.includes(m.routeId)) {
          picked.push(m.routeId);
        }
      }
      setArenaRouteIds(picked);
    }
  }, [modelPool.length, selectedChatRouteId]);

  const hasRunningArena = Boolean(data?.arenaBatches?.some((b) => b.status === 'running'));
  useEffect(() => {
    if (!hasRunningArena || projectNotFound) return;
    const t = setInterval(() => {
      void loadProject();
    }, 2500);
    return () => clearInterval(t);
  }, [hasRunningArena, projectId, projectNotFound]);

  useEffect(() => {
    if (!data || projectNotFound) return;
    void loadMemories();
  }, [memSearch]);

  useEffect(() => {
    if (!data || projectNotFound || activeHub !== 'publish') return;
    void loadDeployments();
  }, [activeHub, projectId, data?.project.active_revision_id, projectNotFound]);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (headerMenuRef.current && !headerMenuRef.current.contains(e.target as Node)) {
        setHeaderMenuOpen(false);
      }
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setHeaderMenuOpen(false);
      }
      if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === 'k' || e.key.toLowerCase() === 'p')) {
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
      }
      if (e.ctrlKey && e.key === '`') {
        e.preventDefault();
        setTerminalOpen((v) => !v);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, []);

  useEffect(() => {
    if (!activeRunId || projectNotFound) return;
    lastSeqRef.current = 0;
    void loadRun(activeRunId);

    const ws = new WebSocket(buildWsUrl(`/ws/runs/${activeRunId}?afterSeq=${lastSeqRef.current}`));
    ws.onmessage = (ev) => {
      try {
        const pkt = JSON.parse(String(ev.data)) as {
          type?: string;
          taskId?: string;
          agentName?: string;
          delta?: string;
          reset?: boolean;
          event?: { taskId?: string | null; eventType?: string };
        };
        if (pkt.type === 'stream_delta' && pkt.taskId) {
          setTaskLiveStreams((prev) => {
            const existing = prev[pkt.taskId!];
            const nextText = pkt.reset ? '' : `${existing?.text ?? ''}${pkt.delta ?? ''}`;
            return {
              ...prev,
              [pkt.taskId!]: {
                agentName: pkt.agentName || existing?.agentName || 'Agent',
                text: nextText.slice(-4000),
              },
            };
          });
          return;
        }
        if (
          pkt.event?.taskId &&
          ['agent_message', 'tool_result', 'task_integrated', 'task_failed'].includes(pkt.event.eventType || '')
        ) {
          setTaskLiveStreams((prev) => {
            if (!prev[pkt.event!.taskId!]) return prev;
            const next = { ...prev };
            delete next[pkt.event!.taskId!];
            return next;
          });
        }
      } catch {
        // Ignore parse error and refresh run state
      }
      void loadRun(activeRunId);
      void loadProject();
      void loadMemories();
    };
    const poll = setInterval(() => {
      void loadRun(activeRunId);
    }, 3000);

    return () => {
      ws.close();
      clearInterval(poll);
    };
  }, [activeRunId]);

  useEffect(() => {
    if (!diffTargetRev) return;
    const params = new URLSearchParams({ target: diffTargetRev });
    if (diffBaseRev) params.set('base', diffBaseRev);
    apiFetch<{ diffs: Array<{ path: string; changeType: string; before: string; after: string }> }>(
      `/api/projects/${projectId}/diff?${params.toString()}`
    )
      .then((res) => setDiffs(res.diffs))
      .catch(() => {});
  }, [diffBaseRev, diffTargetRev, projectId]);

  const appDecided = data
    ? isAppDecidedForSuggestions({
        runsCount: data.runs.length,
        buildRunsCount: data.buildRunsCount,
        files: data.files,
      })
    : false;
  const activeRunStatus = String(runDetail?.run?.status || data?.runs[0]?.status || '');
  const isSuggestionSuppressed =
    chatBusy ||
    hasRunningArena ||
    ['running', 'failed', 'cancelling', 'stopped_at_limit'].includes(activeRunStatus);

  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [data?.messages?.length, pendingUserMsg?.id, runDetail?.events?.length, Boolean(streamingChatText)]);

  useEffect(() => {
    if (!data) return;
    if (!appDecided || isSuggestionSuppressed) {
      if (!appDecided) {
        setAiSuggestions([]);
        lastSuggestionKeyRef.current = '';
      }
      setAiSuggestionsLoading(false);
      return;
    }
    const isFinished = activeRunStatus === 'finished';
    const key = `${projectId}:${data.buildRunsCount ?? data.runs.length}:${data.files.length}:${activeRunId ?? 'none'}:${isFinished ? 'finished' : 'init'}`;
    if (lastSuggestionKeyRef.current !== key && (lastSuggestionKeyRef.current === '' || isFinished)) {
      lastSuggestionKeyRef.current = key;
      void fetchAiSuggestions();
    }
  }, [projectId, data?.buildRunsCount, data?.runs.length, data?.files.length, appDecided, activeRunId, activeRunStatus, isSuggestionSuppressed]);

  useEffect(() => {
    if (!data) return;
    const readyPreview = data.previews.find((p) => p.status === 'ready');
    if (autoSwitchedPreviewRef.current === null) {
      autoSwitchedPreviewRef.current = readyPreview?.id ?? 'none';
      if (readyPreview) {
        setActiveHub('preview');
        setMobileSurface('preview');
      }
      return;
    }
    if (readyPreview && autoSwitchedPreviewRef.current !== readyPreview.id) {
      autoSwitchedPreviewRef.current = readyPreview.id;
      setActiveHub('preview');
      setMobileSurface('preview');
    }
  }, [data?.previews]);

  function bindPreviewIframeInspector() {
    const iframe = previewIframeRef.current;
    if (!iframe) return () => {};
    let doc: Document | null = null;
    let win: Window | null = null;
    try {
      doc = iframe.contentDocument;
      win = iframe.contentWindow;
    } catch {
      doc = null;
      win = null;
    }
    if (!doc) return () => {};

    const pushRuntimeErr = (rawMsg: string) => {
      const msg = String(rawMsg || '').trim().slice(0, 400);
      if (!msg) return;
      if (/favicon\.ico/i.test(msg) && /404|not found|failed to load/i.test(msg)) return;
      setPreviewRuntimeErrors((prev) => {
        if (prev.includes(msg)) return prev;
        return [...prev.slice(-7), msg];
      });
    };

    const onWindowError = (ev: ErrorEvent) => {
      const loc = ev.filename ? ` (${ev.filename.split('/').pop()}:${ev.lineno})` : '';
      pushRuntimeErr(`${ev.message || 'Uncaught script error'}${loc}`);
    };
    const onUnhandledRejection = (ev: PromiseRejectionEvent) => {
      const reason = ev.reason instanceof Error ? ev.reason.message : String(ev.reason || 'Unhandled promise rejection');
      pushRuntimeErr(`Unhandled rejection: ${reason}`);
    };

    let originalConsoleError: ((...args: unknown[]) => void) | null = null;
    if (win) {
      win.addEventListener('error', onWindowError);
      win.addEventListener('unhandledrejection', onUnhandledRejection);
      const winObj = win as unknown as { console?: { error?: ((...args: unknown[]) => void) & { __uabWrapped?: boolean } } };
      if (winObj.console && typeof winObj.console.error === 'function' && !winObj.console.error.__uabWrapped) {
        originalConsoleError = winObj.console.error.bind(winObj.console);
        const wrapped = (...args: unknown[]) => {
          pushRuntimeErr(
            args
              .map((a) => (a instanceof Error ? a.message : typeof a === 'string' ? a : JSON.stringify(a)))
              .join(' ')
          );
          originalConsoleError?.(...args);
        };
        (wrapped as ((...args: unknown[]) => void) & { __uabWrapped?: boolean }).__uabWrapped = true;
        winObj.console.error = wrapped;
      }
    }

    let hoveredEl: HTMLElement | null = null;
    let prevOutline = '';

    const clearHover = () => {
      if (hoveredEl) {
        hoveredEl.style.outline = prevOutline;
        hoveredEl = null;
      }
    };

    const cleanupRuntimeHooks = () => {
      clearHover();
      if (win) {
        win.removeEventListener('error', onWindowError);
        win.removeEventListener('unhandledrejection', onUnhandledRejection);
      }
    };

    if (!inspectElementMode) {
      return cleanupRuntimeHooks;
    }

    const onMouseOver = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (!target || target === doc?.body || target === doc?.documentElement) return;
      clearHover();
      hoveredEl = target;
      prevOutline = target.style.outline;
      target.style.outline = '2px solid #2563eb';
    };

    const onMouseOut = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target && target === hoveredEl) {
        clearHover();
      }
    };

    const onClick = (ev: MouseEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
      const target = ev.target as HTMLElement | null;
      if (!target) return;
      clearHover();
      selectedIframeNodeRef.current = target;
      const tag = target.tagName.toLowerCase();
      const idPart = target.id ? `#${target.id}` : '';
      const clsList = typeof target.className === 'string'
        ? target.className.trim().split(/\s+/).filter(Boolean).slice(0, 3)
        : [];
      const clsPart = clsList.length > 0 ? `.${clsList.join('.')}` : '';
      const rawText = (target.innerText || target.textContent || '').trim().slice(0, 240);
      const computed = win?.getComputedStyle ? win.getComputedStyle(target) : null;
      const origColorHex = rgbCssToHex(computed?.color || '', '#0f172a');
      const origBgHex = rgbCssToHex(computed?.backgroundColor || '', '#ffffff');
      const origFontSize = computed?.fontSize ? String(Math.round(parseFloat(computed.fontSize))) : '';
      setSelectedPreviewEl({
        tagName: tag,
        id: target.id || '',
        className: clsList.join(' '),
        selectorHint: `${tag}${idPart}${clsPart}`,
        originalText: rawText,
        originalColor: origColorHex,
        originalBg: origBgHex,
        originalFontSize: origFontSize,
      });
      setInlineElText(rawText);
      setInlineElColor(origColorHex);
      setInlineElBg(origBgHex);
      setInlineElFontSize(origFontSize);
      setElStyleDirty({ color: false, bg: false, fontSize: false });
    };

    doc.addEventListener('mouseover', onMouseOver, true);
    doc.addEventListener('mouseout', onMouseOut, true);
    doc.addEventListener('click', onClick, true);

    return () => {
      cleanupRuntimeHooks();
      doc?.removeEventListener('mouseover', onMouseOver, true);
      doc?.removeEventListener('mouseout', onMouseOut, true);
      doc?.removeEventListener('click', onClick, true);
    };
  }

  useEffect(() => {
    const cleanup = bindPreviewIframeInspector();
    return cleanup;
  }, [inspectElementMode, activeHub, previewRole, data?.previews]);

  function openProjectSettings() {
    if (!data) return;
    const prj = data.project;
    let maxSpend = '2.50';
    let disc: ExecutionDiscipline = executionDiscipline;
    let rec = continuousRunRecovery;
    try {
      const b = JSON.parse(String(prj.budget_json || '{}')) as {
        maxSpendUsd?: number;
        executionDiscipline?: string;
        continuousRunRecovery?: boolean;
      };
      if (typeof b.maxSpendUsd === 'number') maxSpend = b.maxSpendUsd.toFixed(2);
      if (typeof b.executionDiscipline === 'string') disc = normalizeExecutionDiscipline(b.executionDiscipline);
      if (typeof b.continuousRunRecovery === 'boolean') rec = b.continuousRunRecovery;
    } catch {
      // ignore
    }
    setEditName(String(prj.name || ''));
    setEditGoal(String(prj.goal || ''));
    setEditAcceptance(String(prj.acceptance_criteria || ''));
    setEditInstructions(String(prj.instructions || ''));
    setEditStackProfileId(String(prj.stack_profile_id || ''));
    setEditPermissionMode((String(prj.permission_mode || 'approval_required') as PermissionMode));
    setEditMaxSpendUsd(maxSpend);
    setEditExecutionDiscipline(disc);
    setEditContinuousRecovery(rec);
    setSettingsError(null);
    setConfirmDeleteProject(false);
    setProjectSettingsOpen(true);
    setMobileDetailsOpen(false);
  }

  async function handleSaveProjectSettings(e: FormEvent) {
    e.preventDefault();
    if (!editName.trim() || !editGoal.trim()) return;
    setSavingSettings(true);
    setSettingsError(null);
    try {
      await apiFetch(`/api/projects/${projectId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName.trim(),
          goal: editGoal.trim(),
          acceptanceCriteria: editAcceptance.trim(),
          instructions: editInstructions.trim(),
          stackProfileId: editStackProfileId || undefined,
          permissionMode: editPermissionMode,
          budget: {
            maxSpendUsd: Number(editMaxSpendUsd) || 2.5,
            executionDiscipline: editExecutionDiscipline,
            continuousRunRecovery: editContinuousRecovery,
          },
        }),
      });
      setPermissionMode(editPermissionMode);
      setExecutionDiscipline(editExecutionDiscipline);
      setContinuousRunRecovery(editContinuousRecovery);
      setProjectSettingsOpen(false);
      await loadProject();
      await onProjectUpdated?.();
    } catch (err) {
      setSettingsError(err instanceof Error ? err.message : 'Failed to save project settings.');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleDeleteProject() {
    setDeletingProject(true);
    setSettingsError(null);
    try {
      await apiFetch(`/api/projects/${projectId}`, { method: 'DELETE' });
      setProjectSettingsOpen(false);
      await onProjectDeleted?.();
    } catch (err) {
      setSettingsError(err instanceof Error ? err.message : 'Failed to delete project.');
    } finally {
      setDeletingProject(false);
    }
  }

  async function handleStartRun(e: FormEvent) {
    e.preventDefault();
    const promptText = draftPrompt.trim();
    const outgoingAttachments = attachments;
    if (!promptText && outgoingAttachments.length === 0) return;
    const teamId = activeTeamId || teams[0]?.id;

    if (mode === 'arena') {
      if (!promptText) return;
      if (arenaRouteIds.length < 2) {
        setActionError('Select at least 2 active models to run a side-by-side Arena comparison.');
        return;
      }
      setDispatching(true);
      setActionError(null);
      try {
        await apiFetch<{ batchId: string }>(`/api/projects/${projectId}/arena`, {
          method: 'POST',
          body: JSON.stringify({ prompt: promptText, routeIds: arenaRouteIds }),
        });
        onChangeDraftPrompt('');
        setAttachments([]);
        await loadProject();
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'Unable to start Arena run.');
      } finally {
        setDispatching(false);
      }
      return;
    }

    const detectedChatAction =
      mode === 'chat'
        ? detectChatActionIntent(promptText, {
            hasHistory: (data?.messages?.length ?? 0) > 0,
            inProject: true,
          })
        : 'chat';

    // Route Chat mode through conversational SSE chat unless the user asked to build/implement; Build/Plan dispatch to /api/runs
    if (mode === 'chat' && detectedChatAction === 'chat') {
      const displayMsg = promptText
        ? outgoingAttachments.length > 0
          ? `${promptText}\n[Attached ${outgoingAttachments.length} image(s)]`
          : promptText
        : `[Attached ${outgoingAttachments.length} image(s)]`;
      const optimistic: ProjectMessage = {
        id: `temp_${Date.now()}`,
        projectId,
        role: 'user',
        content: displayMsg,
        mode: 'chat',
        runId: null,
        modelId: null,
        createdAt: new Date().toISOString(),
      };
      setPendingUserMsg(optimistic);
      onChangeDraftPrompt('');
      setAttachments([]);
      setStreamingChatText('');
      setChatBusy(true);
      setActionError(null);
      const ctrl = new AbortController();
      chatAbortRef.current = ctrl;
      try {
        const token = getAuthToken();
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (token) headers.Authorization = `Bearer ${token}`;
        const resp = await fetch(`/api/projects/${projectId}/chat/stream`, {
          method: 'POST',
          headers,
          credentials: 'include',
          signal: ctrl.signal,
          body: JSON.stringify({
            message: promptText,
            teamId,
            ...(selectedChatRouteId ? { routeId: selectedChatRouteId } : {}),
            ...(outgoingAttachments.length > 0 ? { attachments: outgoingAttachments } : {}),
          }),
        });
        const contentType = resp.headers.get('content-type') || '';
        if (!resp.ok || !contentType.includes('text/event-stream') || !resp.body) {
          const body = (await resp.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error || `Chat failed (${resp.status})`);
        }

        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let carry = '';
        let streamError: string | null = null;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = decoder.decode(value, { stream: true });
          const parsed = parseSseChunk(carry, chunk);
          carry = parsed.rest;

          for (const ev of parsed.events) {
            let payload: { delta?: string; error?: string } = {};
            try {
              payload = JSON.parse(ev.data) as { delta?: string; error?: string };
            } catch {
              continue;
            }
            if (ev.event === 'reset') {
              setStreamingChatText('');
            } else if (ev.event === 'delta' && typeof payload.delta === 'string') {
              setStreamingChatText((prev) => prev + payload.delta);
            } else if (ev.event === 'error') {
              streamError = payload.error || 'Unable to generate chat response.';
            }
          }
        }

        if (streamError) {
          throw new Error(streamError);
        }
      } catch (err) {
        if (!(err instanceof DOMException && err.name === 'AbortError')) {
          setActionError(err instanceof Error ? err.message : 'Unable to send message.');
        }
      } finally {
        await loadProject().catch(() => {});
        chatAbortRef.current = null;
        setChatBusy(false);
        setStreamingChatText('');
        setPendingUserMsg(null);
      }
      return;
    }

    const dispatchMode: 'build' | 'plan' = mode === 'plan' ? 'plan' : 'build';
    if (mode === 'chat') {
      setMode('build');
    }
    const resolvedRunPrompt =
      mode === 'chat' && detectedChatAction === 'promote_to_build'
        ? resolvePromotedProjectGoal(
            promptText,
            (data?.messages ?? []).map((m) => ({ role: m.role, content: m.content })),
            typeof data?.project?.goal === 'string' ? data.project.goal : undefined
          )
        : promptText;
    setDispatching(true);
    setActionError(null);
    try {
      const res = await apiFetch<{ runId: string }>('/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          projectId,
          teamId,
          prompt: resolvedRunPrompt,
          mode: dispatchMode,
          permissionMode,
          maxConcurrency,
          crossModelAdversarial,
          executionDiscipline,
          continuousRunRecovery,
          ...(outgoingAttachments.length > 0 ? { attachments: outgoingAttachments } : {}),
        }),
      });
      onChangeDraftPrompt('');
      setAttachments([]);
      setActiveRunId(res.runId);
      await loadProject();
      await loadRun(res.runId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to start run.');
    } finally {
      setDispatching(false);
    }
  }

  function handleToggleArenaRoute(routeId: string) {
    setArenaRouteIds((prev) => {
      if (prev.includes(routeId)) return prev.filter((id) => id !== routeId);
      if (prev.length >= 3) return prev;
      return [...prev, routeId];
    });
  }

  async function handlePromoteArenaEntry(batchId: string, entryId: string) {
    setPromotingEntryId(entryId);
    setActionError(null);
    try {
      await apiFetch(`/api/projects/${projectId}/arena/${batchId}/promote`, {
        method: 'POST',
        body: JSON.stringify({ entryId }),
      });
      await loadProject();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to promote Arena build.');
    } finally {
      setPromotingEntryId(null);
    }
  }

  async function handleSaveAgentsMd(e: FormEvent) {
    e.preventDefault();
    setSavingAgentsMd(true);
    setAgentsMdNotice(null);
    setActionError(null);
    try {
      await apiFetch(`/api/projects/${projectId}/instructions`, {
        method: 'PUT',
        body: JSON.stringify({ agentsMd: agentsMdDraft }),
      });
      await loadProject();
      setAgentsMdNotice('Saved AGENTS.md to active project revision.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save AGENTS.md.');
    } finally {
      setSavingAgentsMd(false);
    }
  }

  async function handleStopActive() {
    if (chatBusy && chatAbortRef.current) {
      chatAbortRef.current.abort();
      chatAbortRef.current = null;
      setChatBusy(false);
    }
    if (activeRunId && runStatus === 'running') {
      await handleCancelRun();
    }
  }

  async function handleRetryRun(targetRunId?: string) {
    const rid = targetRunId || activeRunId;
    if (!rid || retryingRun) return;
    setRetryingRun(true);
    setActionError(null);
    try {
      const res = await apiFetch<{ runId: string }>(`/api/runs/${rid}/retry`, {
        method: 'POST',
        body: JSON.stringify({ teamId: activeTeamId || teams[0]?.id }),
      });
      setActiveRunId(res.runId);
      await loadProject();
      await loadRun(res.runId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to retry run.');
    } finally {
      setRetryingRun(false);
    }
  }

  async function handleCancelRun() {
    if (!activeRunId) return;
    setActionError(null);
    try {
      await apiFetch(`/api/runs/${activeRunId}/cancel`, { method: 'POST' });
      await loadRun(activeRunId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to cancel run.');
    }
  }

  async function handleResumeRun(targetRunId?: string) {
    const rid = targetRunId || activeRunId;
    if (!rid || resumingRun) return;
    setResumingRun(true);
    setActionError(null);
    try {
      await apiFetch<{ ok: true; status: string; resumedTasks: number }>(`/api/runs/${rid}/resume`, {
        method: 'POST',
      });
      setActiveRunId(rid);
      await Promise.all([loadProject(), loadRun(rid)]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to continue run from saved state.');
    } finally {
      setResumingRun(false);
    }
  }

  async function handleApproval(approvalId: string, decision: 'approved' | 'rejected') {
    setActionError(null);
    try {
      await apiFetch(`/api/approvals/${approvalId}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      if (activeRunId) await loadRun(activeRunId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to submit approval decision.');
    }
  }

  async function handleApprovePlan(runId: string) {
    setApprovingPlanRunId(runId);
    setActionError(null);
    try {
      await apiFetch(`/api/projects/${projectId}/runs/${runId}/approve-plan`, {
        method: 'POST',
      });
      setActiveRunId(runId);
      setMode('build');
      await Promise.all([loadProject(), loadRun(runId)]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to execute approved plan.');
    } finally {
      setApprovingPlanRunId(null);
    }
  }

  async function handleCompactContext() {
    if (compacting) return;
    setCompacting(true);
    setActionError(null);
    try {
      await apiFetch(`/api/projects/${projectId}/compact`, { method: 'POST' });
      await Promise.all([loadProject(), loadMemories()]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save session state checkpoint.');
    } finally {
      setCompacting(false);
    }
  }

  async function handleRunDeployAudit() {
    setDeployBusy(true);
    setActionError(null);
    try {
      const audit = await apiFetch<NonNullable<typeof deployAudit>>(`/api/projects/${projectId}/deploy/audit`, {
        method: 'POST',
      });
      setDeployAudit(audit);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to audit deployment readiness.');
    } finally {
      setDeployBusy(false);
    }
  }

  const githubConnector = saasConnectors.find((c) => c.provider === 'github' && c.status === 'active') ?? null;
  const vercelConnector = saasConnectors.find((c) => c.provider === 'vercel' && c.status === 'active') ?? null;

  async function handleSaveCustomDomain(e: FormEvent) {
    e.preventDefault();
    setSavingDomain(true);
    setActionError(null);
    setDomainSavedNotice(null);
    try {
      const res = await apiFetch<{ ok: boolean; customDomain: string }>(`/api/projects/${projectId}/domain`, {
        method: 'PUT',
        body: JSON.stringify({ customDomain: customDomainDraft.trim() }),
      });
      domainDirtyRef.current = false;
      setCustomDomainDraft(res.customDomain || '');
      setDomainSavedNotice(
        res.customDomain
          ? `Custom domain ${res.customDomain} routed to this project's live deployment.`
          : 'Custom domain removed.'
      );
      await loadProject();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save custom domain.');
    } finally {
      setSavingDomain(false);
    }
  }

  async function handlePublishDeployment(target: 'hosted_snapshot' | 'webhook' | 'github' | 'vercel') {
    const githubConnected = Boolean(githubConnector);
    const vercelConnected = Boolean(vercelConnector);
    if (target === 'webhook' && !deployWebhookUrl.trim()) {
      setActionError('Enter a valid HTTPS webhook URL before triggering webhook deploy.');
      return;
    }
    if (target === 'github' && (!githubRepoSlug.trim() || (!githubToken.trim() && !githubConnected))) {
      setActionError('Enter a GitHub repository (owner/repo) and connect GitHub OAuth or enter a PAT.');
      return;
    }
    if (target === 'vercel' && !vercelToken.trim() && !vercelConnected) {
      setActionError('Connect Vercel OAuth in Connections or enter a Vercel API token before deploying.');
      return;
    }
    setDeployBusy(true);
    setActionError(null);
    try {
      await apiFetch(`/api/projects/${projectId}/deploy`, {
        method: 'POST',
        body: JSON.stringify({
          target,
          webhookUrl: target === 'webhook' ? deployWebhookUrl.trim() : undefined,
          repoSlug: target === 'github' ? githubRepoSlug.trim() : undefined,
          branch: target === 'github' ? githubBranch.trim() || 'main' : undefined,
          commitMessage: target === 'github' ? githubCommitMsg.trim() || undefined : undefined,
          githubToken: target === 'github' ? githubToken.trim() || undefined : undefined,
          vercelToken: target === 'vercel' ? vercelToken.trim() || undefined : undefined,
          vercelProjectName: target === 'vercel' ? vercelProjectName.trim() || undefined : undefined,
        }),
      });
      if (target === 'github') setGithubToken('');
      if (target === 'vercel') setVercelToken('');
      await loadDeployments();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Deployment failed.');
    } finally {
      setDeployBusy(false);
    }
  }

  async function handleSaveFile() {
    if (!selectedFilePath) return;
    setSavingFile(true);
    setActionError(null);
    try {
      await apiFetch(`/api/projects/${projectId}/files`, {
        method: 'POST',
        body: JSON.stringify({
          path: selectedFilePath,
          content: editorContent,
          summary: `Manual edit to ${selectedFilePath}`,
        }),
      });
      editorDirtyRef.current = false;
      setEditorDirty(false);
      await loadProject(true);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save file.');
    } finally {
      setSavingFile(false);
    }
  }

  async function handleApplyDiffHunk(filePath: string, hunkId: string, decision: 'accept' | 'reject') {
    if (!diffTargetRev) return;
    const key = `${filePath}:${hunkId}`;
    setApplyingHunkKey(key);
    setActionError(null);
    setDiffNotice(null);
    try {
      const res = await apiFetch<{ ok: true; revisionId: string; path: string }>(
        `/api/projects/${projectId}/changes/apply-hunk`,
        {
          method: 'POST',
          body: JSON.stringify({
            path: filePath,
            baseRevisionId: diffBaseRev || null,
            targetRevisionId: diffTargetRev,
            hunkId,
            decision,
          }),
        }
      );
      latestRevRef.current = res.revisionId;
      setDiffTargetRev(res.revisionId);
      await loadProject(true);
      setDiffNotice(
        `${decision === 'accept' ? 'Accepted' : 'Rejected'} ${hunkId} in ${filePath} (rev ${res.revisionId}).`
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to apply diff hunk decision.');
    } finally {
      setApplyingHunkKey(null);
    }
  }

  async function handleCreateFile(e: FormEvent) {
    e.preventDefault();
    const trimmed = newFilePath.trim().replace(/^\/+/, '');
    if (!trimmed) return;
    setSavingFile(true);
    setActionError(null);
    try {
      await apiFetch(`/api/projects/${projectId}/files`, {
        method: 'POST',
        body: JSON.stringify({
          path: trimmed,
          content: '',
          summary: `Create ${trimmed}`,
        }),
      });
      updateSelectedFilePath(trimmed);
      userSelectedFileRef.current = true;
      editorDirtyRef.current = false;
      setEditorDirty(false);
      setEditorContent('');
      setNewFilePath('');
      setMobileFilesOpen(false);
      await loadProject();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to create file.');
    } finally {
      setSavingFile(false);
    }
  }

  async function handleUpdateRunConcurrency(nextVal: number) {
    const clamped = Math.min(Math.max(1, nextVal), 12);
    setMaxConcurrency(clamped);
    if (activeRunId && (runStatus === 'running' || runStatus === 'waiting')) {
      await apiFetch(`/api/runs/${activeRunId}/concurrency`, {
        method: 'PATCH',
        body: JSON.stringify({ maxConcurrency: clamped }),
      }).catch(() => {});
      await loadRun(activeRunId);
    }
  }

  async function handleCreateCheckpoint() {
    const label = `Checkpoint ${new Date().toLocaleTimeString()}`;
    setActionError(null);
    try {
      await apiFetch(`/api/projects/${projectId}/checkpoints`, {
        method: 'POST',
        body: JSON.stringify({ label }),
      });
      await loadProject();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to create checkpoint.');
    }
  }

  async function handleRemixProject() {
    if (remixingProject) return;
    setRemixingProject(true);
    setActionError(null);
    try {
      const res = await apiFetch<{ id: string }>(`/api/projects/${projectId}/remix`, {
        method: 'POST',
      });
      if (onProjectRemixed) {
        await onProjectRemixed(res.id);
      } else {
        await onProjectUpdated?.();
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to remix project.');
    } finally {
      setRemixingProject(false);
    }
  }

  async function handleSaveAsTemplate() {
    if (savingTemplate) return;
    setSavingTemplate(true);
    setActionError(null);
    setTemplateNotice(null);
    try {
      const res = await apiFetch<{ template: { name: string } }>('/api/templates', {
        method: 'POST',
        body: JSON.stringify({
          projectId,
          category: 'saved',
        }),
      });
      setTemplateNotice(`Saved "${res.template.name}" to your Saved Templates gallery.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save project as template.');
    } finally {
      setSavingTemplate(false);
    }
  }

  async function handleExportZip() {
    setExportingZip(true);
    setActionError(null);
    try {
      const token = getAuthToken();
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`/api/projects/${projectId}/export`, {
        headers,
        credentials: 'include',
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => 'Export failed');
        throw new Error(txt || `Export failed (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${String(data?.project.name || 'project').toLowerCase().replace(/[^a-z0-9-_]+/g, '-')}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to export project archive.');
    } finally {
      setExportingZip(false);
    }
  }

  async function handleRestoreCheckpoint(cpId: string) {
    setActionError(null);
    try {
      await apiFetch(`/api/projects/${projectId}/checkpoints/${cpId}/restore`, { method: 'POST' });
      await loadProject();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to restore checkpoint.');
    }
  }

  async function handleProvisionSandbox() {
    setActionError(null);
    try {
      await apiFetch(`/api/projects/${projectId}/sandboxes`, { method: 'POST' });
      await loadProject();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to provision sandbox.');
    }
  }

  async function handleReleaseTakeover() {
    const targetSandboxId = data?.takeover?.sandboxId || data?.sandboxes[0]?.id;
    if (!targetSandboxId || releasingTakeover) return;
    setReleasingTakeover(true);
    setActionError(null);
    try {
      await apiFetch<SandboxTakeoverState>(`/api/sandboxes/${targetSandboxId}/takeover`, {
        method: 'POST',
        body: JSON.stringify({ active: false }),
      });
      await loadProject();
      if (activeRunId) {
        await loadRun(activeRunId);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to release terminal control.');
    } finally {
      setReleasingTakeover(false);
    }
  }

  async function handleRunQuickCommand(e: FormEvent) {
    e.preventDefault();
    if (!testCmd.trim()) return;
    setRunningCmd(true);
    setActionError(null);
    try {
      let sbxId = data?.sandboxes[0]?.id;
      if (!sbxId) {
        const sbx = await apiFetch<{ id: string }>(`/api/projects/${projectId}/sandboxes`, { method: 'POST' });
        sbxId = sbx.id;
      }
      await apiFetch(`/api/sandboxes/${sbxId}/exec`, {
        method: 'POST',
        body: JSON.stringify({ command: testCmd.trim() }),
      });
      await loadProject();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Command execution failed.');
    } finally {
      setRunningCmd(false);
    }
  }

  async function handleVerifyPolyglot(profileId?: string) {
    setRunningCmd(true);
    setActionError(null);
    try {
      await apiFetch(`/api/projects/${projectId}/verify-polyglot`, {
        method: 'POST',
        body: JSON.stringify(profileId ? { profileId } : {}),
      });
      await loadProject();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Polyglot verification failed.');
    } finally {
      setRunningCmd(false);
    }
  }

  async function handlePostSyncMessage(e: FormEvent) {
    e.preventDefault();
    if (!activeRunId || !syncTitle.trim() || !syncContent.trim()) return;
    setPostingSync(true);
    setActionError(null);
    try {
      await apiFetch(`/api/runs/${activeRunId}/sync-messages`, {
        method: 'POST',
        body: JSON.stringify({
          kind: syncKind,
          title: syncTitle.trim(),
          content: syncContent.trim(),
        }),
      });
      setSyncTitle('');
      setSyncContent('');
      await loadRun(activeRunId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to post sync message.');
    } finally {
      setPostingSync(false);
    }
  }

  async function handleStartPreview() {
    setPreviewBusy(true);
    setActionError(null);
    setPreviewRuntimeErrors([]);
    setInspectionReport(null);
    try {
      const res = await apiFetch<{
        sessionId: string;
        status: string;
        command?: string;
        logs?: string[];
      }>(`/api/projects/${projectId}/previews`, {
        method: 'POST',
        body: JSON.stringify({
          sandboxId: data?.sandboxes[0]?.id,
          startCommand: previewStartCmd.trim() || undefined,
        }),
      });
      setPreviewCommandUsed(res.command || '');
      setPreviewLogs(Array.isArray(res.logs) ? res.logs : []);
      if (res.status !== 'ready') {
        setShowPreviewLogs(true);
      }
      await loadProject();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Preview failed to start.');
    } finally {
      setPreviewBusy(false);
    }
  }

  async function handleFetchPreviewLogs(sessionId: string) {
    try {
      const res = await apiFetch<{ logs: string[] }>(`/api/previews/${sessionId}/logs`);
      setPreviewLogs(res.logs ?? []);
      setShowPreviewLogs(true);
    } catch {
      // ignore if session stopped
    }
  }

  async function handleInspectPreview(sessionId: string) {
    setInspectBusy(true);
    setActionError(null);
    try {
      const rep = await apiFetch<typeof inspectionReport>(`/api/previews/${sessionId}/inspect`, {
        method: 'POST',
        body: JSON.stringify({ path: '/' }),
      });
      setInspectionReport(rep);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Preview inspection failed.');
    } finally {
      setInspectBusy(false);
    }
  }

  async function handleAutoFixPreview(issueDetails: string) {
    if (dispatching) return;
    const teamId = activeTeamId || teams[0]?.id;
    setMode('build');
    setMobileSurface('chat');
    setDispatching(true);
    setActionError(null);
    const fixPrompt = [
      'Diagnose and fix the live preview issues below, then verify the server, routes, and 390px mobile layout:',
      issueDetails.trim(),
    ]
      .filter(Boolean)
      .join('\n\n');
    try {
      const res = await apiFetch<{ runId: string }>('/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          projectId,
          teamId,
          prompt: fixPrompt,
          mode: 'build',
          permissionMode,
          maxConcurrency,
          crossModelAdversarial,
          executionDiscipline,
          continuousRunRecovery,
        }),
      });
      setActiveRunId(res.runId);
      await Promise.all([loadProject(), loadRun(res.runId)]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to start auto-fix run.');
    } finally {
      setDispatching(false);
    }
  }

  async function handleAddMemory(e: FormEvent) {
    e.preventDefault();
    if (!memTitle.trim() || !memContent.trim()) return;
    setActionError(null);
    try {
      await apiFetch('/api/memory', {
        method: 'POST',
        body: JSON.stringify({
          projectId,
          scope: memScope,
          type: 'approved_decision',
          title: memTitle.trim(),
          content: memContent.trim(),
          pinned: true,
        }),
      });
      setMemTitle('');
      setMemContent('');
      await loadMemories();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save memory item.');
    }
  }

  async function handleAddSecret(e: FormEvent) {
    e.preventDefault();
    if (!secName.trim() || !secValue) return;
    setActionError(null);
    try {
      await apiFetch(`/api/projects/${projectId}/secrets`, {
        method: 'POST',
        body: JSON.stringify({ name: secName.trim(), value: secValue }),
      });
      setSecName('');
      setSecValue('');
      await loadSecrets();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save secret.');
    }
  }

  if (!data) {
    if (loadError) {
      return (
        <div className="p-6 flex items-center justify-center min-h-[320px]">
          <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 text-center shadow-xs">
            <AlertTriangle className="w-8 h-8 text-amber-600 dark:text-amber-400 mx-auto" aria-hidden="true" />
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {projectNotFound ? 'Project not found' : 'Unable to load project'}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300">{loadError}</p>
            </div>
            <div className="flex items-center justify-center gap-2">
              {!projectNotFound && (
                <button
                  type="button"
                  onClick={() => void loadProject()}
                  className="px-3.5 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  Retry
                </button>
              )}
              {onBackToDashboard && (
                <button
                  type="button"
                  onClick={onBackToDashboard}
                  className="px-4 py-2 text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs rounded-lg transition-colors"
                >
                  Back to Dashboard
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="p-6 flex items-center justify-center min-h-[320px] text-xs text-slate-500 dark:text-slate-300">
        Loading workspace...
      </div>
    );
  }

  const project = data.project;
  const currentRun = runDetail?.run;
  const runStatus = String(currentRun?.status || 'idle');
  const reviewStatus = String(currentRun?.review_status || 'not_requested');
  const execStatus = String(currentRun?.execution_status || data.executions[0]?.status || 'not_performed');
  const integrationStatus = String(currentRun?.integration_status || 'draft');
  const activePreview = data.previews.find((p) => p.status !== 'stopped');
  const previewStatus = activePreview ? activePreview.status : 'not_applicable';

  const usage = currentRun?.usage_json
    ? (JSON.parse(String(currentRun.usage_json)) as { inputTokens?: number; outputTokens?: number; estimatedCostUsd?: number })
    : {};

  const filteredFiles = data.files.filter((f) =>
    fileSearch.trim() ? f.path.toLowerCase().includes(fileSearch.trim().toLowerCase()) : true
  );
  const codeSearchHits =
    fileSearchMode === 'code' && fileSearch.trim().length >= 2
      ? searchCodebaseRanked(
          data.files.filter((f) => !f.isBinary).map((f) => ({ path: f.path, content: f.content })),
          fileSearch.trim(),
          12
        )
      : [];

  const paletteActions: PaletteActionEntry[] = [
    {
      id: 'hub:preview',
      group: 'hub',
      title: 'Switch to Preview',
      subtitle: 'Live app preview & tap-to-edit visual selector',
      keywords: 'preview browser viewport inspect',
      onExecute: () => {
        setActiveHub('preview');
        setMobileSurface('preview');
      },
    },
    {
      id: 'hub:code',
      group: 'hub',
      title: 'Switch to Code & Editor',
      subtitle: 'Files, diffs, tests & AGENTS.md',
      keywords: 'code files editor source',
      onExecute: () => {
        setActiveHub('code');
        setCodeSubTab('files');
        setMobileSurface('code');
      },
    },
    {
      id: 'hub:diffs',
      group: 'hub',
      title: 'Open Diffs & Reviews',
      subtitle: 'Review hunks & accept/reject changes',
      keywords: 'diff review hunks split changes',
      onExecute: () => {
        setActiveHub('code');
        setCodeSubTab('changes');
        setMobileSurface('code');
      },
    },
    {
      id: 'hub:tests',
      group: 'hub',
      title: 'Open Tests & Sandbox Runs',
      subtitle: 'Polyglot verification & command runner',
      keywords: 'tests verify vitest pytest runner',
      onExecute: () => {
        setActiveHub('code');
        setCodeSubTab('tests');
        setMobileSurface('code');
      },
    },
    {
      id: 'hub:backend',
      group: 'hub',
      title: 'Switch to Backend & Data',
      subtitle: 'Database browser, APIs, cron jobs & secrets',
      keywords: 'database sql api endpoints cron secrets',
      onExecute: () => {
        setActiveHub('backend');
        setMobileSurface('backend');
      },
    },
    {
      id: 'hub:publish',
      group: 'hub',
      title: 'Open Publish & Deploy',
      subtitle: 'Production audit, ZIP, GitHub, Vercel & domain',
      keywords: 'publish deploy domain github vercel docker',
      onExecute: () => {
        setActiveHub('publish');
        setMobileSurface('publish');
      },
    },
    {
      id: 'hub:activity',
      group: 'hub',
      title: 'Open Activity & Memory',
      subtitle: 'Agent tasks, handoffs & lossless checkpoints',
      keywords: 'activity agents team memory tokens',
      onExecute: () => {
        setActiveHub('activity');
        setMobileSurface('activity');
      },
    },
    {
      id: 'action:terminal',
      group: 'action',
      title: terminalOpen ? 'Hide Sandbox Terminal' : 'Open Sandbox Terminal',
      subtitle: 'Interactive PTY shell with AI takeover guard',
      shortcut: 'Ctrl+`',
      keywords: 'terminal shell pty console',
      onExecute: () => setTerminalOpen((v) => !v),
    },
    {
      id: 'action:checkpoint',
      group: 'action',
      title: 'Save Checkpoint',
      subtitle: 'Create an instant rollback snapshot now',
      keywords: 'checkpoint snapshot save rollback',
      onExecute: () => void handleCreateCheckpoint(),
    },
    {
      id: 'action:settings',
      group: 'action',
      title: 'App Settings',
      subtitle: 'Goal, stack profile, permission mode & spend cap',
      keywords: 'settings config permissions budget',
      onExecute: () => openProjectSettings(),
    },
  ];

  const buildFileCount = countBuildFiles(data.files);
  const hasAppFiles = buildFileCount > 0;
  const projectNextStarters = buildProjectNextStepStarters(hasAppFiles);

  const stackSummary =
    data.detectedLanguages && data.detectedLanguages.length > 0
      ? data.detectedLanguages.map((l) => l.name).join(' + ')
      : formatRuntimeProfileLabel(String(project.stack_profile_id), runtimeProfiles);

  function resolveAgentInfo(agentId: string): { name: string; modelDisplayName?: string } {
    if (runDetail?.run?.team_snapshot_json) {
      try {
        const snap = JSON.parse(String(runDetail.run.team_snapshot_json)) as {
          agents?: Array<{ id?: string; name?: string; modelDisplayName?: string }>;
        };
        const hit = snap.agents?.find((a) => a.id === agentId);
        if (hit?.name) return { name: hit.name, modelDisplayName: hit.modelDisplayName };
      } catch {
        // Fallback to live teams
      }
    }
    for (const tm of teams) {
      const hit = tm.agents.find((a) => a.id === agentId);
      if (hit) return { name: hit.name, modelDisplayName: hit.modelDisplayName };
    }
    return { name: agentId.startsWith('agt_') ? 'Team Agent' : agentId };
  }

  function formatShortRev(revId: unknown, emptyLabel = 'pending'): string {
    const raw = typeof revId === 'string' ? revId : '';
    if (!raw) return emptyLabel;
    return raw.replace(/^rev_/, '').slice(0, 7);
  }

  return (
    <div className="flex flex-col h-full min-w-0 overflow-x-hidden overflow-y-hidden">
      {/* Slim Workbench Header */}
      <header className="shrink-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-3 sm:px-4 h-12 flex items-center justify-between gap-2 sm:gap-3">
        <div className="min-w-0 flex-1 flex items-center gap-2">
          {onOpenMobileMenu && (
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={onOpenMobileMenu}
              className="md:hidden inline-flex items-center justify-center w-8 h-8 -ml-1 rounded-lg text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 transition-colors"
            >
              <Menu className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
          {onBackToDashboard && (
            <button
              type="button"
              onClick={onBackToDashboard}
              aria-label="Back to Home"
              className="inline-flex items-center gap-1.5 px-2 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md shrink-0 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden lg:inline">All apps</span>
            </button>
          )}
          <span className="truncate min-w-0 text-sm font-semibold text-slate-900 dark:text-slate-100">
            {String(project.name)}
          </span>
          <span
            className={`hidden sm:inline text-[11px] font-medium shrink-0 ${
              runStatus === 'running'
                ? 'text-blue-700 dark:text-blue-300'
                : runStatus === 'failed'
                ? 'text-amber-700 dark:text-amber-400'
                : activePreview?.status === 'ready'
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {runStatus === 'running'
              ? 'Building...'
              : runStatus === 'failed'
              ? 'Needs attention'
              : activePreview?.status === 'ready'
              ? 'Live'
              : 'Ready'}
          </span>
        </div>

        {/* Global Header Actions (Desktop + Mobile) */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            aria-label="Open command and file search"
            onClick={() => setCommandPaletteOpen(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
          >
            <Search className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden md:inline">Search</span>
            <kbd className="hidden lg:inline px-1 py-0.5 text-[10px] font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded">
              ⌘K
            </kbd>
          </button>

          {activePreview?.status === 'ready' && (
            <a
              href={`/preview/${activePreview.id}/`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
              title="Open preview in new tab"
            >
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Open</span>
            </a>
          )}

          <button
            type="button"
            onClick={() => {
              setActiveHub('publish');
              setMobileSurface('publish');
            }}
            aria-pressed={activeHub === 'publish' && mobileSurface === 'publish'}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap transition-colors ${
              activeHub === 'publish'
                ? 'bg-indigo-600 text-white dark:bg-indigo-500'
                : 'text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Rocket className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Publish</span>
          </button>

          {/* More Actions Dropdown */}
          <div ref={headerMenuRef} className="relative">
            <button
              type="button"
              aria-label="More actions"
              aria-expanded={headerMenuOpen}
              onClick={() => setHeaderMenuOpen((v) => !v)}
              className="inline-flex items-center justify-center w-8 h-8 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
            </button>

            {headerMenuOpen && (
              <div
                role="menu"
                aria-label="Project actions"
                className="absolute right-0 top-full mt-1.5 z-40 w-52 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl p-1.5 space-y-0.5 text-xs"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setHeaderMenuOpen(false);
                    setTerminalOpen((v) => !v);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <TerminalIcon className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                  <span>{terminalOpen ? 'Hide Terminal' : 'Open Terminal'}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setHeaderMenuOpen(false);
                    void handleCreateCheckpoint();
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <BookmarkPlus className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                  <span>Save checkpoint</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={remixingProject}
                  onClick={() => {
                    setHeaderMenuOpen(false);
                    void handleRemixProject();
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  <Copy className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                  <span>{remixingProject ? 'Remixing...' : 'Remix app'}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={savingTemplate}
                  onClick={() => {
                    setHeaderMenuOpen(false);
                    void handleSaveAsTemplate();
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  <Rocket className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                  <span>{savingTemplate ? 'Saving template...' : 'Save as template'}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={exportingZip}
                  onClick={() => {
                    setHeaderMenuOpen(false);
                    void handleExportZip();
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                  <span>{exportingZip ? 'Exporting...' : 'Export ZIP'}</span>
                </button>
                <div className="my-1 border-t border-slate-200 dark:border-slate-800" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setHeaderMenuOpen(false);
                    openProjectSettings();
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Settings className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                  <span>App settings</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {templateNotice && (
        <div className="px-4 py-2 border-b border-emerald-200 dark:border-emerald-900/70 bg-emerald-50 dark:bg-emerald-950/35 flex items-center justify-between gap-2 text-xs text-emerald-900 dark:text-emerald-200 shrink-0">
          <span>{templateNotice}</span>
          <button
            type="button"
            aria-label="Dismiss notice"
            onClick={() => setTemplateNotice(null)}
            className="text-emerald-800 dark:text-emerald-200 hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Mobile Workspace Switcher (RelayForge labeled underline bar, distinct from desktop split-pane tabs) */}
      <nav
        aria-label="Mobile workspace navigation"
        className="lg:hidden shrink-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-2 flex items-center justify-between gap-1 overflow-x-auto no-scrollbar"
      >
        {(
          [
            {
              id: 'chat' as const,
              label: 'Chat',
              active: mobileSurface === 'chat',
              onClick: () => setMobileSurface('chat'),
              dot: null,
            },
            {
              id: 'preview' as const,
              label: 'Preview',
              active: mobileSurface === 'preview',
              onClick: () => {
                setMobileSurface('preview');
                setActiveHub('preview');
              },
              dot: activePreview?.status === 'ready' ? 'bg-emerald-500' : null,
            },
            {
              id: 'code' as const,
              label: 'Code',
              active: mobileSurface === 'code',
              onClick: () => {
                setMobileSurface('code');
                setActiveHub('code');
                setCodeSubTab('files');
              },
              dot: editorDirty ? 'bg-amber-500' : null,
            },
            {
              id: 'backend' as const,
              label: 'Data',
              active: mobileSurface === 'backend',
              onClick: () => {
                setMobileSurface('backend');
                setActiveHub('backend');
              },
              dot: null,
            },
            {
              id: 'activity' as const,
              label: 'Activity',
              active: mobileSurface === 'activity',
              onClick: () => {
                setMobileSurface('activity');
                setActiveHub('activity');
              },
              dot: runStatus === 'running' ? 'bg-sky-500 animate-pulse' : null,
            },
          ]
        ).map(({ id, label, active, onClick, dot }) => (
          <button
            key={id}
            type="button"
            aria-current={active ? 'page' : undefined}
            onClick={onClick}
            className={`relative flex-1 min-w-[60px] h-10 px-2 inline-flex items-center justify-center gap-1.5 text-xs whitespace-nowrap shrink-0 transition-colors ${
              active
                ? 'font-semibold text-indigo-700 dark:text-sky-400'
                : 'font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <span>{label}</span>
            {dot && (
              <span
                aria-hidden="true"
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${dot}`}
              />
            )}
            {active && (
              <span
                aria-hidden="true"
                className="absolute bottom-0 left-2 right-2 h-[2px] rounded-full bg-indigo-600 dark:bg-sky-400"
              />
            )}
          </button>
        ))}
      </nav>

      {/* Main Split Workspace */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Left/Center Conversation & Orchestration Column */}
        <section
          className={`flex-1 min-w-0 min-h-0 flex flex-col bg-slate-50 dark:bg-[#0B1120] ${
            mobileSurface === 'chat' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {/* Takeover Guard Banner */}
          {data.takeover?.active && (
            <div className="px-4 py-2 border-b border-amber-200 dark:border-amber-900/70 bg-amber-50 dark:bg-amber-950/35 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0 text-amber-900 dark:text-amber-200">
                <Hand className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                <span className="font-medium truncate">
                  Manual terminal control active — AI auto-merge is paused until you release control.
                </span>
              </div>
              <button
                type="button"
                disabled={releasingTakeover}
                onClick={() => void handleReleaseTakeover()}
                className="px-2.5 py-1 text-xs font-medium text-amber-950 dark:text-amber-100 bg-amber-200/80 dark:bg-amber-900/60 hover:bg-amber-300/80 dark:hover:bg-amber-800/70 rounded-md whitespace-nowrap shrink-0"
              >
                {releasingTakeover ? 'Releasing...' : 'Release control'}
              </button>
            </div>
          )}

          {/* Slim Live Progress Strip (shown only while a build is active or waiting) */}
          {(runStatus === 'running' || runStatus === 'waiting') && (
            <div className="hidden lg:flex px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-100/75 dark:bg-slate-900 items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 min-w-0 text-slate-900 dark:text-slate-100">
                <Loader2 className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300 animate-spin shrink-0" aria-hidden="true" />
                <span className="font-medium truncate">
                  {runStatus === 'waiting'
                    ? data.takeover?.active
                      ? 'Paused while manual terminal control is active'
                      : 'Waiting for your approval to continue'
                    : `Building your app · ${runDetail?.tasks.filter((t) => ['accepted', 'integrated'].includes(String(t.status))).length ?? 0}/${runDetail?.tasks.length ?? 0} tasks done`}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveHub('activity');
                  setActivitySubTab('agents');
                }}
                className="text-xs font-medium text-slate-900 dark:text-slate-100 hover:underline whitespace-nowrap shrink-0"
              >
                View progress →
              </button>
            </div>
          )}

          {/* Unified Conversational Stream */}
          <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 space-y-4">
            {(() => {
              const savedMessages = data.messages ?? [];
              const displayMessages =
                pendingUserMsg && !savedMessages.some((m) => m.id === pendingUserMsg.id)
                  ? [...savedMessages, pendingUserMsg]
                  : savedMessages;

              if (displayMessages.length === 0 && (!runDetail || runDetail.events.length === 0)) {
                return (
                  <div className="max-w-xl mx-auto mt-2 sm:mt-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl sm:rounded-2xl p-4 sm:p-5 space-y-3 shadow-xs">
                    <div className="space-y-1">
                      <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
                        {String(project.name)}
                      </h2>
                      <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-2 sm:line-clamp-none">
                        {String(project.goal)}
                      </p>
                    </div>
                    <div className="pt-2 sm:pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                      <div className="text-[10px] sm:text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {hasAppFiles ? 'Try a quick improvement' : 'Try a quick starting prompt'}
                      </div>
                      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 -mx-1 px-1">
                        {projectNextStarters.map((starter) => (
                          <button
                            key={starter.id}
                            type="button"
                            onClick={() => {
                              onChangeDraftPrompt(starter.prompt);
                              setMode('build');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-900 dark:text-slate-100 bg-slate-100 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 hover:border-blue-600 dark:hover:border-blue-400 rounded-lg transition-colors whitespace-nowrap shrink-0"
                          >
                            <span>{starter.label}</span>
                            <ArrowUpRight className="w-3 h-3 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              }

              // Legacy fallback if older runs exist without project_messages rows
              if (displayMessages.length === 0 && runDetail && runDetail.events.length > 0) {
                return runDetail.events.map((ev) => {
                  const payload = JSON.parse(ev.payload_json || '{}') as Record<string, unknown>;
                  if (ev.actor_type === 'user' && typeof payload.prompt === 'string') {
                    return (
                      <div key={ev.id} className="flex justify-end">
                        <div className="max-w-[88%] sm:max-w-xl rounded-xl px-4 py-3 text-sm bg-slate-100 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-800 text-slate-900 dark:text-slate-100">
                          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                            You
                          </div>
                          <p className="leading-relaxed whitespace-pre-wrap">{payload.prompt}</p>
                        </div>
                      </div>
                    );
                  }
                  const text =
                    typeof payload.text === 'string'
                      ? payload.text
                      : typeof payload.summary === 'string'
                      ? payload.summary
                      : typeof payload.message === 'string'
                      ? formatUpstreamErrorMessage(payload.message)
                      : null;
                  if (!text) return null;
                  return (
                    <div key={ev.id} className="max-w-2xl text-sm text-slate-900 dark:text-slate-100 leading-relaxed whitespace-pre-wrap">
                      {text}
                    </div>
                  );
                });
              }

              return displayMessages.map((msg) => {
                if (msg.role === 'assistant') {
                  return (
                    <div key={msg.id} className="max-w-2xl space-y-1">
                      <FormattedMessage content={msg.content} />
                      <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        <span>{msg.modelId ? msg.modelId.replace(/^models\//, '') : 'Assistant'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                      </div>
                    </div>
                  );
                }

                if (msg.role === 'system') {
                  const lines = msg.content
                    .split('\n')
                    .map((l) => l.trim())
                    .filter((l) => l && !l.startsWith('## '));
                  return (
                    <div
                      key={msg.id}
                      className="max-w-2xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 text-xs space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-900 dark:text-slate-100">
                        <span className="inline-flex items-center gap-1.5">
                          <Archive className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" aria-hidden="true" />
                          <span>Lossless Session Checkpoint</span>
                        </span>
                        <span className="font-normal text-slate-500 dark:text-slate-400 tabular-nums">
                          {new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                      <div className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                        {lines.map((line, i) => {
                          const cleaned = line.replace(/^-\s*/, '').replace(/\*\*/g, '');
                          const colonIdx = cleaned.indexOf(':');
                          if (colonIdx > 0 && colonIdx < 40) {
                            return (
                              <div key={i}>
                                <span className="font-semibold text-slate-900 dark:text-slate-100">
                                  {cleaned.slice(0, colonIdx + 1)}
                                </span>
                                <span>{cleaned.slice(colonIdx + 1)}</span>
                              </div>
                            );
                          }
                          return <div key={i}>{cleaned}</div>;
                        })}
                      </div>
                    </div>
                  );
                }

                const linkedRun = msg.runId ? data.runs.find((r) => String(r.id) === msg.runId) : undefined;
                const linkedIsActive = Boolean(msg.runId && msg.runId === activeRunId && runDetail);
                const linkedStatus = linkedIsActive
                  ? String(runDetail!.run.status || '')
                  : linkedRun
                  ? String(linkedRun.status || '')
                  : '';
                const hasChatAssistantReply = Boolean(
                  msg.runId &&
                    displayMessages.some((m) => m.runId === msg.runId && m.role === 'assistant' && m.mode === 'chat')
                );
                const showRunCard = Boolean(
                  msg.runId &&
                    linkedRun &&
                    !(hasChatAssistantReply && linkedStatus === 'finished')
                );
                const detailsExpanded = msg.runId ? expandedRunDetails.has(msg.runId) : false;
                const linkedErrorRaw = linkedIsActive
                  ? String(runDetail!.run.error_message || '')
                  : linkedRun
                  ? String(linkedRun.error_message || '')
                  : '';
                const linkedError = linkedErrorRaw ? formatUpstreamErrorMessage(linkedErrorRaw) : '';
                const pendingApprovals = linkedIsActive
                  ? runDetail!.approvals.filter((a) => a.status === 'pending')
                  : [];

              const matchedBatch =
                msg.role === 'user' && msg.mode === 'arena'
                  ? data.arenaBatches?.find((b) => b.prompt === msg.content)
                  : undefined;

              return (
                <div key={msg.id} className="space-y-3">
                  <div className="flex justify-end">
                    <div className="max-w-[88%] sm:max-w-xl rounded-xl px-4 py-3 text-sm bg-slate-100 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-800 text-slate-900 dark:text-slate-100">
                      {msg.mode === 'arena' ? (
                        <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1 flex items-center gap-1">
                          <Swords className="w-3 h-3" aria-hidden="true" />
                          <span>Arena Compare</span>
                        </div>
                      ) : (
                        <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                          You
                        </div>
                      )}
                      <p className="leading-relaxed whitespace-pre-wrap">{msg.content}</p>
                    </div>
                  </div>

                  {matchedBatch && (
                    <div className="max-w-4xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="inline-flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                          <Swords className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                          <span>Multi-Model Arena ({matchedBatch.entries.length} models)</span>
                        </div>
                        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 capitalize">
                          {matchedBatch.status}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        {matchedBatch.entries.map((entry) => {
                          const isWinner = matchedBatch.winnerEntryId === entry.id;
                          return (
                            <div
                              key={entry.id}
                              className={`rounded-xl border p-3 flex flex-col justify-between gap-2.5 text-xs ${
                                isWinner
                                  ? 'border-emerald-600 dark:border-emerald-500 bg-emerald-50/40 dark:bg-emerald-950/20'
                                  : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950'
                              }`}
                            >
                              <div className="space-y-1.5">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                                      {entry.modelDisplayName}
                                    </div>
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                      {sanitizeConnectionLabel(entry.connectionLabel)}
                                    </div>
                                  </div>
                                  <span
                                    className={`text-[11px] font-medium shrink-0 ${
                                      entry.status === 'finished'
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : entry.status === 'failed'
                                        ? 'text-red-700 dark:text-red-400'
                                        : 'text-slate-600 dark:text-slate-300'
                                    }`}
                                  >
                                    {entry.status}
                                  </span>
                                </div>

                                <div className="text-[11px] text-slate-600 dark:text-slate-300 tabular-nums space-y-0.5">
                                  <div>
                                    {entry.diffCount} file(s) changed ·{' '}
                                    {entry.testsDiscovered > 0
                                      ? `${entry.testsPassed}/${entry.testsDiscovered} tests passed`
                                      : humanizeExecutionStatus(entry.executionStatus)}
                                  </div>
                                  <div>
                                    {entry.latencyMs !== null ? `${entry.latencyMs}ms` : 'Running...'} · $
                                    {entry.costUsd.toFixed(4)}
                                  </div>
                                </div>

                                {entry.errorMessage ? (
                                  <p className="text-[11px] text-red-700 dark:text-red-300 leading-relaxed break-words">
                                    {entry.errorMessage}
                                  </p>
                                ) : entry.summary ? (
                                  <p className="text-[11px] text-slate-600 dark:text-slate-300 line-clamp-3 leading-relaxed">
                                    {entry.summary}
                                  </p>
                                ) : null}
                              </div>

                              {entry.status === 'finished' && entry.revisionId && (
                                <button
                                  type="button"
                                  disabled={isWinner || promotingEntryId === entry.id}
                                  onClick={() => void handlePromoteArenaEntry(matchedBatch.id, entry.id)}
                                  className={`w-full py-1.5 px-2.5 text-xs font-medium rounded-lg transition-colors ${
                                    isWinner
                                      ? 'bg-emerald-700 text-white cursor-default'
                                      : 'bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs disabled:opacity-50'
                                  }`}
                                >
                                  {isWinner
                                    ? 'Active build'
                                    : promotingEntryId === entry.id
                                    ? 'Promoting...'
                                    : 'Use this build'}
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {showRunCard && msg.runId && (() => {
                    const lastEv = linkedIsActive && runDetail!.events.length > 0 ? runDetail!.events[runDetail!.events.length - 1] : null;
                    let lastEvSummary = '';
                    if (lastEv) {
                      try {
                        const p = JSON.parse(lastEv.payload_json || '{}') as Record<string, unknown>;
                        lastEvSummary = typeof p.summary === 'string' ? p.summary : '';
                      } catch {
                        lastEvSummary = '';
                      }
                    }
                    const activeTeamLabel = teams.find((t) => t.id === activeTeamId)?.name || 'Engineering Squad';
                    const checklistTasks = linkedIsActive
                      ? runDetail!.tasks.map((t) => {
                          const agentInfo = resolveAgentInfo(String(t.assigned_agent_id));
                          const liveStream = taskLiveStreams[String(t.id)];
                          return {
                            id: String(t.id),
                            title: String(t.title),
                            status: String(t.status || ''),
                            agentName: agentInfo.name,
                            modelDisplayName: agentInfo.modelDisplayName || undefined,
                            roleLabel: formatRuntimeProfileLabel(String(t.role_id)),
                            resultSummary: t.result_summary ? String(t.result_summary) : undefined,
                            liveStreamText: liveStream?.text || undefined,
                          };
                        })
                      : [];
                    return (
                      <RunChecklistCard
                        status={linkedStatus}
                        mode={String(linkedRun?.mode || 'build')}
                        createdAt={linkedRun?.created_at ? String(linkedRun.created_at) : null}
                        finishedAt={linkedRun?.finished_at ? String(linkedRun.finished_at) : null}
                        modelLabel={activeTeamLabel}
                        isActiveRun={linkedIsActive}
                        tasks={checklistTasks}
                        latestEventLabel={lastEv ? humanizeEventType(lastEv.event_type) : null}
                        latestEventSummary={lastEvSummary || null}
                        onFocusRun={() => setActiveRunId(msg.runId!)}
                        arcadeOpen={arcadeOpen}
                        onToggleArcade={() => setArcadeOpen((v) => !v)}
                      >
                        {linkedIsActive && runDetail!.syncMessages && runDetail!.syncMessages.length > 0 && (
                          <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Team Sync &amp; Handoffs ({runDetail!.syncMessages.length})</span>
                            </div>
                            {runDetail!.syncMessages.slice(-4).map((sm) => (
                              <div key={sm.id} className="text-[11px] text-slate-600 dark:text-slate-300 flex items-baseline justify-between gap-2">
                                <span className="truncate">
                                  <span className="font-medium text-slate-900 dark:text-slate-100">{sm.from_agent_name}:</span>{' '}
                                  {sm.title}
                                </span>
                                <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                                  {humanizeSyncKind(sm.kind)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}

                        {pendingApprovals.map((apr) => (
                          <div
                            key={apr.id}
                            className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 space-y-2.5"
                          >
                            <div className="text-xs font-medium text-amber-900 dark:text-amber-200">
                              Approve {apr.target_digest} proposed task(s) to execute?
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleApproval(apr.id, 'approved')}
                                className="px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs rounded-lg transition-colors"
                              >
                                Approve &amp; execute
                              </button>
                              <button
                                type="button"
                                onClick={() => handleApproval(apr.id, 'rejected')}
                                className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                              >
                                Reject
                              </button>
                            </div>
                          </div>
                        ))}

                        {(linkedStatus === 'failed' ||
                          linkedStatus === 'stopped_at_limit' ||
                          linkedStatus === 'cancelled' ||
                          (linkedStatus === 'waiting' && pendingApprovals.length === 0)) && (
                          <div className="space-y-2.5 pt-1">
                            {linkedError && (
                              <p className="text-xs text-red-700 dark:text-red-300 leading-relaxed break-words">
                                {linkedError}
                              </p>
                            )}
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={resumingRun}
                                onClick={() => void handleResumeRun(msg.runId!)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs disabled:opacity-50 rounded-lg transition-colors"
                              >
                                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{resumingRun ? 'Resuming...' : 'Continue from saved state'}</span>
                              </button>
                              <button
                                type="button"
                                disabled={retryingRun}
                                onClick={() => void handleRetryRun(msg.runId!)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
                              >
                                <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{retryingRun ? 'Starting...' : 'Retry fresh'}</span>
                              </button>
                              {onOpenTeams && linkedStatus === 'failed' && (
                                <button
                                  type="button"
                                  onClick={onOpenTeams}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                                >
                                  <Users className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Switch model</span>
                                </button>
                              )}
                            </div>
                          </div>
                        )}

                        {linkedStatus === 'finished' && String(linkedRun?.mode || 'build') === 'build' && (
                          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                            <button
                              type="button"
                              disabled={previewBusy}
                              onClick={() => {
                                setPreviewViewport('desktop');
                                setActiveHub('preview');
                                setMobileSurface('preview');
                                if (!activePreview) {
                                  void handleStartPreview();
                                }
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs rounded-lg disabled:opacity-50 transition-colors"
                            >
                              <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{activePreview ? 'Open preview' : previewBusy ? 'Starting preview...' : 'Launch preview'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={previewBusy}
                              onClick={() => {
                                setPreviewViewport('mobile');
                                setActiveHub('preview');
                                setMobileSurface('preview');
                                if (!activePreview) {
                                  void handleStartPreview();
                                }
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
                            >
                              <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Mobile view</span>
                            </button>
                            {activePreview && activePreview.status === 'ready' && (
                              <a
                                href={`/preview/${activePreview.id}/`}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                              >
                                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>New tab</span>
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setActiveHub('publish');
                                setMobileSurface('publish');
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                            >
                              <Rocket className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Publish</span>
                            </button>
                          </div>
                        )}

                        {linkedIsActive && runDetail!.events.length > 0 && (
                          <div className="pt-1 border-t border-slate-200 dark:border-slate-800">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedRunDetails((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(msg.runId!)) next.delete(msg.runId!);
                                  else next.add(msg.runId!);
                                  return next;
                                })
                              }
                              className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 -ml-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                            >
                              {detailsExpanded ? (
                                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                              )}
                              <span>Activity log ({runDetail!.events.length})</span>
                            </button>

                            {detailsExpanded && (
                              <div className="mt-2 space-y-1.5 max-h-60 overflow-y-auto">
                                {runDetail!.events.map((ev) => {
                                  const payload = JSON.parse(ev.payload_json || '{}') as Record<string, unknown>;
                                  const isExp = expandedEvents.has(ev.id);
                                  return (
                                    <div key={ev.id} className="p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] space-y-1">
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="font-medium text-slate-900 dark:text-slate-100">
                                          {formatRuntimeProfileLabel(ev.actor_type)} · {humanizeEventType(ev.event_type)}
                                        </span>
                                          <button
                                            type="button"
                                            aria-label="Inspect payload"
                                            onClick={() =>
                                              setExpandedEvents((prev) => {
                                                const next = new Set(prev);
                                                if (next.has(ev.id)) next.delete(ev.id);
                                                else next.add(ev.id);
                                                return next;
                                              })
                                            }
                                            className="inline-flex items-center justify-center w-7 h-7 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                                          >
                                            <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
                                          </button>
                                        </div>
                                        {typeof payload.summary === 'string' && (
                                          <div className="text-slate-600 dark:text-slate-300">{payload.summary}</div>
                                        )}
                                        {isExp && (
                                          <pre className="p-2 bg-white dark:bg-slate-900 rounded border border-slate-200 dark:border-slate-800 overflow-x-auto font-mono text-[11px]">
                                            {JSON.stringify(payload, null, 2)}
                                          </pre>
                                        )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </RunChecklistCard>
                    );
                  })()}
                  </div>
                );
              });
            })()}

            {chatBusy && (
              streamingChatText ? (
                <div className="max-w-2xl space-y-1">
                  <div className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed whitespace-pre-wrap">
                    {streamingChatText}
                    <span className="inline-block w-1.5 h-3.5 ml-0.5 align-middle bg-slate-950 dark:bg-slate-100" aria-hidden="true" />
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Streaming response...
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-900 dark:text-slate-100" aria-hidden="true" />
                  <span>Thinking...</span>
                </div>
              )
            )}

            <div ref={chatBottomRef} />
          </div>

          {/* Inline Run Paused / Needs Attention Notification */}
          {activeRunId && ['failed', 'stopped_at_limit', 'waiting'].includes(runStatus) && (() => {
            const rawMsg = runDetail?.run?.error_message ? String(runDetail.run.error_message) : null;
            const rawCat = runDetail?.run?.error_category ? String(runDetail.run.error_category) : null;
            const recovery = describeRunErrorRecovery(rawMsg, rawCat);
            return (
              <div className="mx-3 my-2 p-3.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
                <div className="flex items-start gap-2.5 text-amber-900 dark:text-amber-100 min-w-0">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-semibold">{recovery.title}</div>
                    <p className="text-amber-800 dark:text-amber-200 leading-relaxed">
                      {recovery.summary} {recovery.actionHint}
                    </p>
                    {rawMsg && rawMsg !== recovery.summary && (
                      <p className="text-[11px] text-amber-700/80 dark:text-amber-300/80 break-words">
                        Details: {rawMsg}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={resumingRun}
                    onClick={() => void handleResumeRun(activeRunId)}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 disabled:opacity-50 whitespace-nowrap"
                  >
                    {resumingRun ? 'Resuming...' : 'Continue'}
                  </button>
                  <button
                    type="button"
                    disabled={retryingRun}
                    onClick={() => void handleRetryRun(activeRunId)}
                    className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    {retryingRun ? 'Retrying...' : 'Retry Fresh'}
                  </button>
                  {recovery.suggestModelOrKeySwitch && onOpenTeams && (
                    <button
                      type="button"
                      onClick={onOpenTeams}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg border border-amber-300 dark:border-amber-800 bg-white/80 dark:bg-slate-900 text-amber-900 dark:text-amber-200 hover:bg-white dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      Switch Models
                    </button>
                  )}
                  {recovery.suggestModelOrKeySwitch && onOpenConnections && (
                    <button
                      type="button"
                      onClick={onOpenConnections}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg border border-amber-300 dark:border-amber-800 bg-white/80 dark:bg-slate-900 text-amber-900 dark:text-amber-200 hover:bg-white dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      Integrations
                    </button>
                  )}
                </div>
              </div>
            );
          })()}

          <ChatComposer
            draftPrompt={draftPrompt}
            onChangeDraftPrompt={onChangeDraftPrompt}
            onSubmit={handleStartRun}
            dispatching={dispatching || chatBusy}
            isRunning={runStatus === 'running' || chatBusy || hasRunningArena}
            onStop={() => void handleStopActive()}
            actionError={actionError}
            teams={teams}
            roles={roles}
            activeTeamId={activeTeamId}
            onChangeActiveTeam={onChangeActiveTeam}
            onRefreshTeams={onRefreshTeams}
            mode={mode}
            onChangeMode={setMode}
            permissionMode={permissionMode}
            onChangePermissionMode={setPermissionMode}
            maxConcurrency={maxConcurrency}
            onChangeMaxConcurrency={(val) => void handleUpdateRunConcurrency(val)}
            crossModelAdversarial={crossModelAdversarial}
            onChangeCrossModelAdversarial={setCrossModelAdversarial}
            executionDiscipline={executionDiscipline}
            onChangeExecutionDiscipline={setExecutionDiscipline}
            continuousRunRecovery={continuousRunRecovery}
            onChangeContinuousRunRecovery={setContinuousRunRecovery}
            availableModels={modelPool}
            selectedChatRouteId={selectedChatRouteId}
            onChangeSelectedChatRouteId={setSelectedChatRouteId}
            arenaRouteIds={arenaRouteIds}
            onToggleArenaRoute={handleToggleArenaRoute}
            suggestions={aiSuggestions}
            appDecided={appDecided && !isSuggestionSuppressed}
            suggestionsLoading={aiSuggestionsLoading && !isSuggestionSuppressed}
            onRefreshSuggestions={() => void fetchAiSuggestions(true)}
            onOpenProjectSettings={openProjectSettings}
            runs={data.runs}
            activeRunId={activeRunId}
            onSelectRun={setActiveRunId}
            onCreateCheckpoint={handleCreateCheckpoint}
            onOpenFiles={() => {
              setActiveHub('code');
              setCodeSubTab('files');
              setMobileSurface('code');
            }}
            onOpenAgents={() => {
              setActiveHub('activity');
              setActivitySubTab('agents');
              setMobileSurface('activity');
            }}
            onOpenTeamsRoute={onOpenTeams}
            projectFiles={data.files.filter((f) => !f.isBinary).map((f) => ({ path: f.path, content: f.content }))}
            projectMemories={memories.map((m) => ({ id: m.id, title: m.title, type: m.type }))}
            attachments={attachments}
            onChangeAttachments={setAttachments}
            onAttachmentError={setActionError}
            arcadeOpen={arcadeOpen}
            onToggleArcade={() => setArcadeOpen((v) => !v)}
            onSlashAction={(cmd) => {
              if (cmd === 'compact') {
                void handleCompactContext();
              } else if (cmd === 'deploy') {
                setActiveHub('publish');
                setMobileSurface('publish');
              }
            }}
          />
        </section>

        {/* Right Workbench Panel */}
        <aside
          className={`lg:w-[50%] xl:w-[52%] min-w-0 flex-col bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 min-h-0 ${
            mobileSurface !== 'chat' ? 'flex flex-1' : 'hidden lg:flex'
          }`}
        >
          {/* Desktop Workbench Hubs (hidden on mobile where the top labeled switcher controls surface) */}
          <div className="hidden lg:flex shrink-0 items-center gap-1 px-2.5 py-2 border-b border-slate-200 dark:border-slate-800 overflow-x-auto no-scrollbar" role="tablist" aria-label="Workspace tools">
            {(
              [
                ['preview', 'Preview', Globe],
                ['code', 'Code', FolderTree],
                ['backend', 'Backend', Database],
                ['publish', 'Publish', Rocket],
                ['activity', 'Activity', Users],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={activeHub === id}
                onClick={() => {
                  setActiveHub(id);
                  setMobileSurface(resolveMobileSurfaceForHub(id));
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                  activeHub === id
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4">
            {/* HUB: PREVIEW */}
            {activeHub === 'preview' && (
              <div className="space-y-4 h-full flex flex-col">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs">
                    {activePreview ? (
                      <span className="font-medium text-emerald-700 dark:text-emerald-400 tabular-nums">
                        Live on port {activePreview.target_port} · {humanizePreviewStatus(activePreview.readiness_status || activePreview.status)}
                      </span>
                    ) : (
                      <span className="text-slate-500 dark:text-slate-400">
                        {hasAppFiles ? 'Ready to preview' : 'Preview stopped'}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden text-xs bg-slate-100 dark:bg-slate-950 p-0.5">
                      {(['desktop', 'tablet', 'mobile'] as const).map((vp) => (
                        <button
                          key={vp}
                          type="button"
                          onClick={() => setPreviewViewport(vp)}
                          className={`px-2.5 py-1 capitalize rounded-md transition-colors ${
                            previewViewport === vp
                              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-medium shadow-xs'
                              : 'text-slate-500 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                          }`}
                        >
                          {vp}
                        </button>
                      ))}
                    </div>
                    {activePreview && (
                      <button
                        type="button"
                        disabled={previewBusy}
                        onClick={handleStartPreview}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 text-white shadow-xs rounded-lg whitespace-nowrap transition-colors"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${previewBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
                        <span>{previewBusy ? 'Starting...' : 'Restart preview'}</span>
                      </button>
                    )}
                    {activePreview && (
                      <>
                        <button
                          type="button"
                          aria-pressed={inspectElementMode}
                          onClick={() => {
                            const next = !inspectElementMode;
                            setInspectElementMode(next);
                            if (!next) {
                              setSelectedPreviewEl(null);
                              selectedIframeNodeRef.current = null;
                            }
                          }}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border rounded-lg transition-colors whitespace-nowrap ${
                            inspectElementMode
                              ? 'bg-blue-600 text-white border-blue-600 dark:bg-blue-500 dark:border-blue-500'
                              : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <MousePointerClick className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{inspectElementMode ? 'Selecting' : 'Tap to edit'}</span>
                        </button>
                        <a
                          href={`/preview/${activePreview.id}/${previewRole !== 'auto' ? `?previewRole=${previewRole}` : ''}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap"
                        >
                          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>New tab</span>
                        </a>
                      </>
                    )}
                    <button
                      type="button"
                      aria-expanded={showPreviewOptions}
                      onClick={() => setShowPreviewOptions((v) => !v)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border rounded-lg whitespace-nowrap transition-colors ${
                        showPreviewOptions
                          ? 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100'
                          : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Options</span>
                    </button>
                  </div>
                </div>

                {showPreviewOptions && (
                  <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      {activePreview && (
                        <>
                          <select
                            aria-label="Preview role"
                            value={previewRole}
                            onChange={(e) => setPreviewRole(e.target.value as 'auto' | 'guest' | 'user' | 'admin')}
                            className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                          >
                            <option value="auto">Role: Auto</option>
                            <option value="guest">Role: Guest</option>
                            <option value="user">Role: User</option>
                            <option value="admin">Role: Admin</option>
                          </select>
                          <button
                            type="button"
                            disabled={inspectBusy}
                            onClick={() => void handleInspectPreview(activePreview.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                          >
                            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{inspectBusy ? 'Inspecting...' : 'Agent inspect'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (showPreviewLogs) setShowPreviewLogs(false);
                              else void handleFetchPreviewLogs(activePreview.id);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <span>{showPreviewLogs ? 'Hide server logs' : 'Server logs'}</span>
                          </button>
                        </>
                      )}
                      <input
                        type="text"
                        value={previewStartCmd}
                        onChange={(e) => setPreviewStartCmd(e.target.value)}
                        placeholder="Start command override (optional, e.g. npm run dev -- --port {port})"
                        aria-label="Preview start command"
                        className="flex-1 min-w-[200px] px-2.5 py-1.5 font-mono text-[11px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                )}

                {inspectElementMode && (
                  <div className="p-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/80 text-xs space-y-2">
                    {!selectedPreviewEl ? (
                      <div className="text-slate-900 dark:text-slate-100">
                        Visual selector active: tap any heading, button, or card inside the live preview below to inspect or edit it.
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-semibold text-slate-900 dark:text-slate-100">
                            Selected: &lt;{selectedPreviewEl.selectorHint}&gt;
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedPreviewEl(null);
                              selectedIframeNodeRef.current = null;
                            }}
                            className="text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                          >
                            Clear
                          </button>
                        </div>
                        <div className="flex flex-wrap sm:flex-nowrap gap-2">
                          <input
                            type="text"
                            aria-label="Edit selected element text"
                            value={inlineElText}
                            onChange={(e) => {
                              const nextVal = e.target.value;
                              setInlineElText(nextVal);
                              if (selectedIframeNodeRef.current) {
                                selectedIframeNodeRef.current.textContent = nextVal;
                              }
                            }}
                            placeholder="Update element text..."
                            className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const edits: string[] = [];
                              if (inlineElText.trim() !== selectedPreviewEl.originalText.trim()) {
                                edits.push(`change text from "${selectedPreviewEl.originalText}" to "${inlineElText.trim()}"`);
                              }
                              if (elStyleDirty.color && inlineElColor !== selectedPreviewEl.originalColor) {
                                edits.push(`set text color to ${inlineElColor}`);
                              }
                              if (elStyleDirty.bg && inlineElBg !== selectedPreviewEl.originalBg) {
                                edits.push(`set background color to ${inlineElBg}`);
                              }
                              if (elStyleDirty.fontSize && inlineElFontSize && inlineElFontSize !== selectedPreviewEl.originalFontSize) {
                                edits.push(`set font size to ${inlineElFontSize}px`);
                              }
                              const promptText =
                                edits.length > 0
                                  ? `Update the <${selectedPreviewEl.selectorHint}> element in the source files: ${edits.join(', ')}. Keep layout, contrast, and 390px mobile responsiveness intact.`
                                  : `Edit the <${selectedPreviewEl.selectorHint}> element currently reading "${selectedPreviewEl.originalText}": `;
                              onChangeDraftPrompt(promptText);
                              setMode('build');
                              setMobileSurface('chat');
                            }}
                            className="px-3 py-1.5 font-medium text-white bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs rounded-md whitespace-nowrap"
                          >
                            Apply to Source (AI)
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-slate-300 dark:border-slate-700 text-[11px] text-slate-900 dark:text-slate-100">
                          <label className="inline-flex items-center gap-1.5">
                            <span>Text color</span>
                            <input
                              type="color"
                              aria-label="Selected element text color"
                              value={inlineElColor}
                              onChange={(e) => {
                                const val = e.target.value;
                                setInlineElColor(val);
                                setElStyleDirty((prev) => ({ ...prev, color: true }));
                                if (selectedIframeNodeRef.current) {
                                  selectedIframeNodeRef.current.style.color = val;
                                }
                              }}
                              className="w-6 h-6 rounded border border-slate-300 dark:border-slate-700 cursor-pointer bg-transparent p-0"
                            />
                            <span className="font-mono text-[11px] opacity-80">{inlineElColor}</span>
                          </label>

                          <label className="inline-flex items-center gap-1.5">
                            <span>Background</span>
                            <input
                              type="color"
                              aria-label="Selected element background color"
                              value={inlineElBg}
                              onChange={(e) => {
                                const val = e.target.value;
                                setInlineElBg(val);
                                setElStyleDirty((prev) => ({ ...prev, bg: true }));
                                if (selectedIframeNodeRef.current) {
                                  selectedIframeNodeRef.current.style.backgroundColor = val;
                                }
                              }}
                              className="w-6 h-6 rounded border border-slate-300 dark:border-slate-700 cursor-pointer bg-transparent p-0"
                            />
                            <span className="font-mono text-[11px] opacity-80">{inlineElBg}</span>
                          </label>

                          <label className="inline-flex items-center gap-1.5">
                            <span>Font size (px)</span>
                            <input
                              type="number"
                              min={10}
                              max={96}
                              aria-label="Selected element font size"
                              value={inlineElFontSize}
                              onChange={(e) => {
                                const val = e.target.value;
                                setInlineElFontSize(val);
                                setElStyleDirty((prev) => ({ ...prev, fontSize: true }));
                                if (selectedIframeNodeRef.current && val) {
                                  selectedIframeNodeRef.current.style.fontSize = `${val}px`;
                                }
                              }}
                              className="w-16 px-2 py-1 font-mono text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded"
                            />
                          </label>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {activePreview && activePreview.status !== 'ready' && (
                  <div className="p-2.5 text-xs bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-lg text-amber-800 dark:text-amber-300 space-y-2">
                    <div>
                      Preview status is{' '}
                      <span className="font-medium">{humanizePreviewStatus(activePreview.status)}</span>{' '}
                      ({humanizePreviewStatus(activePreview.readiness_status)}).
                      {previewCommandUsed && (
                        <span className="block font-mono text-[11px] mt-1">Command: {previewCommandUsed}</span>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={dispatching}
                      onClick={() =>
                        void handleAutoFixPreview(
                          [
                            `Preview status: ${activePreview.status} (${activePreview.readiness_status})`,
                            previewCommandUsed ? `Start command: ${previewCommandUsed}` : '',
                            previewLogs.length > 0 ? `Recent logs:\n${previewLogs.slice(-15).join('')}` : '',
                          ]
                            .filter(Boolean)
                            .join('\n')
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 text-white shadow-xs rounded-md disabled:opacity-50 transition-colors"
                    >
                      <Wrench className="w-3 h-3" aria-hidden="true" />
                      <span>Auto-fix with AI</span>
                    </button>
                  </div>
                )}

                {previewRuntimeErrors.length > 0 && (
                  <div
                    role="alert"
                    className="p-2.5 text-xs bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-900 rounded-lg text-red-900 dark:text-red-200 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold">
                        <AlertTriangle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" aria-hidden="true" />
                        <span>Live runtime error captured ({previewRuntimeErrors.length})</span>
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={dispatching}
                          onClick={() =>
                            void handleAutoFixPreview(
                              `Fix these live client runtime errors captured inside the running preview iframe:\n${previewRuntimeErrors.join('\n')}`
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 text-white shadow-xs rounded-md disabled:opacity-50 transition-colors"
                        >
                          <Wrench className="w-3 h-3" aria-hidden="true" />
                          <span>Fix with AI</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviewRuntimeErrors([])}
                          className="text-[11px] text-red-700 dark:text-red-300 hover:underline"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                    <div className="font-mono text-[11px] space-y-0.5 max-h-24 overflow-y-auto break-words">
                      {previewRuntimeErrors.map((errLine, idx) => (
                        <div key={idx}>{errLine}</div>
                      ))}
                    </div>
                  </div>
                )}

                {showPreviewLogs && previewLogs.length > 0 && (
                  <pre className="p-2.5 max-h-36 overflow-y-auto bg-slate-950 text-slate-100 border border-slate-800 rounded-lg font-mono text-[11px] whitespace-pre-wrap">
                    {previewLogs.join('')}
                  </pre>
                )}

                {activePreview ? (
                  <div className="flex-1 min-h-[480px] sm:min-h-[540px] flex flex-col items-center justify-center bg-slate-100 dark:bg-slate-950 rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden p-2 sm:p-3">
                    <iframe
                      ref={previewIframeRef}
                      onLoad={() => {
                        bindPreviewIframeInspector();
                      }}
                      title="Live application preview"
                      src={`/preview/${activePreview.id}/?v=${encodeURIComponent(activePreview.id)}${
                        previewRole !== 'auto' ? `&previewRole=${encodeURIComponent(previewRole)}` : ''
                      }`}
                      className={`bg-white h-full min-h-[460px] sm:min-h-[520px] transition-all ${
                        previewViewport === 'mobile'
                          ? 'w-full max-w-[390px] rounded-[24px] border-[5px] border-blue-600 dark:border-slate-700 shadow-lg'
                          : previewViewport === 'tablet'
                          ? 'w-full max-w-[768px] rounded-xl border-2 border-slate-300 dark:border-slate-700 shadow-md'
                          : 'w-full rounded border border-slate-300 dark:border-slate-700'
                      }`}
                    />
                  </div>
                ) : (
                  <div className="flex-1 min-h-[340px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
                    <div className="p-5 sm:p-6 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-50/70 dark:bg-slate-950/50">
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <Globe className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
                          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {hasAppFiles ? 'Sandbox Ready to Launch' : 'Workspace Ready'}
                          </h2>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                          {hasAppFiles
                            ? `${buildFileCount} ${buildFileCount === 1 ? 'file' : 'files'} staged. Boot the sandbox server to inspect desktop & mobile layouts interactively.`
                            : 'Describe what you want your build squad to create in Chat.'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {hasAppFiles && (
                          <button
                            type="button"
                            disabled={previewBusy}
                            onClick={handleStartPreview}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 text-white shadow-2xs rounded-lg whitespace-nowrap transition-colors"
                          >
                            <Play className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{previewBusy ? 'Starting preview...' : 'Launch Live Preview'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setActiveHub('code');
                            setCodeSubTab('files');
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap transition-colors"
                        >
                          <FolderTree className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Browse files</span>
                        </button>
                      </div>
                    </div>

                    <div className="p-5 sm:p-6 grid grid-cols-1 md:grid-cols-2 gap-5 text-xs flex-1">
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                          <span>Workspace Artifacts</span>
                          <span className="tabular-nums">{buildFileCount} files</span>
                        </div>
                        {data?.files && data.files.length > 0 ? (
                          <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
                            {data.files.slice(0, 6).map((f) => (
                              <button
                                key={f.path}
                                type="button"
                                onClick={() => openProjectFileInEditor(f.path)}
                                className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
                              >
                                <span className="font-mono text-[11px] text-slate-800 dark:text-slate-200 truncate">
                                  {f.path}
                                </span>
                                <span className="text-[10px] text-slate-400 dark:text-slate-500 shrink-0">
                                  Inspect
                                </span>
                              </button>
                            ))}
                          </div>
                        ) : (
                          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                            No files generated yet.
                          </div>
                        )}
                      </div>

                      <div className="space-y-2.5">
                        <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                          Environment &amp; Revisions
                        </div>
                        <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
                          <div className="px-3 py-2 flex items-center justify-between gap-2">
                            <span className="text-slate-500 dark:text-slate-400">Stack</span>
                            <span className="font-medium text-slate-900 dark:text-slate-100">
                              {formatRuntimeProfileLabel(String(data?.project?.stack_profile_id || 'node-typescript'), runtimeProfiles)}
                            </span>
                          </div>
                          <div className="px-3 py-2 flex items-center justify-between gap-2">
                            <span className="text-slate-500 dark:text-slate-400">Checkpoints</span>
                            <span className="font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                              {data?.revisions.length ?? 0} saved
                            </span>
                          </div>
                          <div className="px-3 py-2 flex items-center justify-between gap-2">
                            <span className="text-slate-500 dark:text-slate-400">Inspector</span>
                            <span className="font-medium text-slate-900 dark:text-slate-100">
                              Tap-to-edit enabled
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {inspectionReport && (
                  <div className="p-3 border border-slate-200 dark:border-slate-800 rounded-lg text-xs space-y-2.5 bg-slate-50 dark:bg-slate-950">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        Browser Inspection Report · {inspectionReport.ok ? `Title: "${inspectionReport.title || 'Untitled'}"` : inspectionReport.error}
                      </div>
                      {typeof inspectionReport.mobileOverflowPx === 'number' && (
                        <span
                          className={`text-[11px] font-mono ${
                            inspectionReport.mobileOverflowPx > 4
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {inspectionReport.mobileOverflowPx > 4
                            ? `Mobile 390px overflow: ${Math.round(inspectionReport.mobileOverflowPx)}px`
                            : 'Mobile 390px OK'}
                        </span>
                      )}
                    </div>
                    {Array.isArray(inspectionReport.qaChecks) && inspectionReport.qaChecks.length > 0 && (
                      <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-md bg-white dark:bg-slate-900">
                        {inspectionReport.qaChecks.map((qc) => (
                          <div key={qc.name} className="px-2.5 py-1.5 flex items-center justify-between gap-3">
                            <span className="inline-flex items-center gap-1.5 font-medium text-slate-900 dark:text-slate-100 shrink-0">
                              {qc.passed ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                              ) : (
                                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                              )}
                              <span>{qc.name}</span>
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate text-right">{qc.detail}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    {inspectionReport.consoleErrors.length > 0 && (
                      <div className="text-red-600 dark:text-red-400 font-mono">
                        Console errors: {inspectionReport.consoleErrors.join(' | ')}
                      </div>
                    )}
                    {(!inspectionReport.ok ||
                      inspectionReport.consoleErrors.length > 0 ||
                      (inspectionReport.mobileOverflowPx ?? 0) > 4 ||
                      (inspectionReport.brokenImagesCount ?? 0) > 0 ||
                      inspectionReport.qaChecks?.some((c) => !c.passed) ||
                      (inspectionReport.ok && !inspectionReport.textExcerpt.trim())) && (
                      <button
                        type="button"
                        disabled={dispatching}
                        onClick={() =>
                          void handleAutoFixPreview(
                            [
                              inspectionReport.error ? `Error: ${inspectionReport.error}` : '',
                              inspectionReport.consoleErrors.length > 0
                                ? `Console errors:\n${inspectionReport.consoleErrors.join('\n')}`
                                : '',
                              (inspectionReport.mobileOverflowPx ?? 0) > 4
                                ? `Mobile 390px horizontal overflow detected (${Math.round(inspectionReport.mobileOverflowPx!)}px). Fix responsive CSS/layout.`
                                : '',
                              (inspectionReport.brokenImagesCount ?? 0) > 0
                                ? `${inspectionReport.brokenImagesCount} broken <img> elements failed to load (naturalWidth === 0). Fix asset URLs or replace with working assets.`
                                : '',
                              ...(inspectionReport.qaChecks ?? [])
                                .filter((c) => !c.passed)
                                .map((c) => `QA failure [${c.name}]: ${c.detail}`),
                              inspectionReport.ok && !inspectionReport.textExcerpt.trim()
                                ? 'Rendered page appears blank (0 visible text in document.body).'
                                : '',
                            ]
                              .filter(Boolean)
                              .join('\n\n')
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 text-white shadow-xs rounded-md disabled:opacity-50 transition-colors"
                      >
                        <Wrench className="w-3 h-3" aria-hidden="true" />
                        <span>Auto-fix issues with AI</span>
                      </button>
                    )}
                    {inspectionReport.screenshotPath && (
                      <img
                        src={inspectionReport.screenshotPath}
                        alt="Headless browser inspection capture"
                        className="max-h-48 rounded border border-slate-200 dark:border-slate-800"
                      />
                    )}
                  </div>
                )}
              </div>
            )}

            {/* HUB: BACKEND */}
            {activeHub === 'backend' && (
              <div className="space-y-4">
                <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg" role="tablist" aria-label="Backend sections">
                  {(
                    [
                      ['data', 'Database'],
                      ['apis', 'APIs'],
                      ['jobs', 'Cron Jobs'],
                      ['secrets', `Secrets (${secrets.length})`],
                    ] as const
                  ).map(([subId, lbl]) => (
                    <button
                      key={subId}
                      type="button"
                      role="tab"
                      aria-selected={backendSubTab === subId}
                      onClick={() => setBackendSubTab(subId)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        backendSubTab === subId
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-500 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {backendSubTab === 'data' && (
                  <DataBrowserTab projectId={projectId} topology={platformTopology} />
                )}

                {backendSubTab === 'apis' && (
                  <ApiExplorerTab
                    projectId={projectId}
                    hasActivePreview={Boolean(activePreview)}
                    onStartPreview={() => setActiveHub('preview')}
                  />
                )}

                {backendSubTab === 'jobs' && (
                  <JobsTab projectId={projectId} topology={platformTopology} />
                )}

                {backendSubTab === 'secrets' && (
                  <div className="max-w-xl space-y-4 text-xs">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        App Runtime Secrets
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Encrypted environment variables injected automatically when your app preview or deployment runs.
                      </p>
                    </div>

                    <form onSubmit={handleAddSecret} className="p-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label htmlFor="secret-key-name" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Variable name
                          </label>
                          <input
                            id="secret-key-name"
                            type="text"
                            value={secName}
                            onChange={(e) => setSecName(e.target.value)}
                            placeholder="DATABASE_URL or STRIPE_KEY"
                            className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                          />
                        </div>
                        <div>
                          <label htmlFor="secret-key-val" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Secret value
                          </label>
                          <input
                            id="secret-key-val"
                            type="password"
                            value={secValue}
                            onChange={(e) => setSecValue(e.target.value)}
                            placeholder="Enter secret value"
                            className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                          />
                        </div>
                      </div>
                      <button
                        type="submit"
                        disabled={!secName.trim() || !secValue.trim()}
                        className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs disabled:opacity-45 rounded-lg"
                      >
                        Add environment secret
                      </button>
                    </form>

                    {secrets.length === 0 ? (
                      <div className="p-5 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl text-center text-slate-500 dark:text-slate-400">
                        No project secrets saved yet. Add API keys or connection strings above.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-slate-900">
                        {secrets.map((s) => (
                          <div key={s.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                            <span className="font-mono font-medium text-slate-900 dark:text-slate-100 truncate">{s.name}</span>
                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">{s.hint}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* HUB: CODE */}
            {activeHub === 'code' && (
              <div className="space-y-3">
                <div
                  className="flex w-full sm:w-auto sm:inline-flex flex-nowrap overflow-x-auto no-scrollbar items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  role="tablist"
                  aria-label="Code sections"
                >
                  {(
                    [
                      ['files', 'Files', 'Files'],
                      ['changes', 'Diffs', 'Diffs & Reviews'],
                      ['tests', 'Tests', 'Tests'],
                      ['instructions', 'Rules', 'Instructions'],
                    ] as const
                  ).map(([subId, mobileLbl, desktopLbl]) => (
                    <button
                      key={subId}
                      type="button"
                      role="tab"
                      aria-selected={codeSubTab === subId}
                      onClick={() => setCodeSubTab(subId)}
                      className={`flex-1 sm:flex-none px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        codeSubTab === subId
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-500 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      <span className="sm:hidden">{mobileLbl}</span>
                      <span className="hidden sm:inline">{desktopLbl}</span>
                    </button>
                  ))}
                </div>

                {/* CODE SUB-TAB: FILES & EDITOR */}
                {codeSubTab === 'files' && (
                  <div className="space-y-3">
                    {/* Mobile File Picker Bar */}
                    <div className="md:hidden flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                      <button
                        type="button"
                        aria-expanded={mobileFilesOpen}
                        onClick={() => setMobileFilesOpen((v) => !v)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg min-w-0"
                      >
                        <FolderTree className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span className="truncate font-mono">{selectedFilePath || `Files (${data.files.length})`}</span>
                        {mobileFilesOpen ? <ChevronUp className="w-3.5 h-3.5 shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => setCommandPaletteOpen(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 rounded-lg whitespace-nowrap shrink-0"
                      >
                        <Search className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Find</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 min-h-[380px]">
                      <div className={`${mobileFilesOpen ? 'block' : 'hidden md:block'} space-y-3 md:border-r border-slate-200 dark:border-slate-800 md:pr-3`}>
                        <form onSubmit={handleCreateFile} className="flex gap-1.5">
                          <input
                            type="text"
                            value={newFilePath}
                            onChange={(e) => setNewFilePath(e.target.value)}
                            placeholder="New file (e.g. index.html)"
                            aria-label="New file path"
                            className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md"
                          />
                          <button
                            type="submit"
                            aria-label="Add file"
                            disabled={savingFile || !newFilePath.trim()}
                            className="px-2.5 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 text-white shadow-xs disabled:opacity-45 rounded-md whitespace-nowrap"
                          >
                            Add
                          </button>
                        </form>

                        <div className="space-y-1.5">
                          <div className="inline-flex p-0.5 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-[11px]">
                            <button
                              type="button"
                              onClick={() => setFileSearchMode('files')}
                              className={`px-2 py-1 rounded font-medium transition-colors ${
                                fileSearchMode === 'files'
                                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                                  : 'text-slate-500 dark:text-slate-300'
                              }`}
                            >
                              Files
                            </button>
                            <button
                              type="button"
                              onClick={() => setFileSearchMode('code')}
                              className={`px-2 py-1 rounded font-medium transition-colors ${
                                fileSearchMode === 'code'
                                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                                  : 'text-slate-500 dark:text-slate-300'
                              }`}
                            >
                              Search in code
                            </button>
                          </div>
                          <input
                            type="search"
                            value={fileSearch}
                            onChange={(e) => setFileSearch(e.target.value)}
                            placeholder={fileSearchMode === 'code' ? 'Search symbols or text...' : 'Filter files...'}
                            aria-label={fileSearchMode === 'code' ? 'Search inside project files' : 'Filter files'}
                            className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md"
                          />
                        </div>

                        {fileSearchMode === 'code' && fileSearch.trim().length >= 2 ? (
                          <div className="space-y-1.5 max-h-72 overflow-y-auto">
                            {codeSearchHits.length === 0 ? (
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 px-1 py-2">
                                No matches in code files.
                              </div>
                            ) : (
                              codeSearchHits.map((hit) => (
                                <button
                                  key={hit.path}
                                  type="button"
                                  onClick={() => openProjectFileInEditor(hit.path)}
                                  className="w-full text-left p-2 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:border-blue-600 dark:hover:border-blue-400 transition-colors space-y-1"
                                >
                                  <div className="text-xs font-mono font-medium text-slate-900 dark:text-slate-100 truncate">
                                    {hit.path}
                                  </div>
                                  {hit.snippets[0] && (
                                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                                      L{hit.snippets[0].startLine}: {hit.snippets[0].excerpt.split('\n')[0]}
                                    </div>
                                  )}
                                </button>
                              ))
                            )}
                          </div>
                        ) : (
                          <div className="space-y-1 max-h-72 overflow-y-auto">
                            {filteredFiles.map((f) => (
                              <button
                                key={f.path}
                                type="button"
                                onClick={() => openProjectFileInEditor(f.path)}
                                className={`w-full text-left px-2.5 py-1.5 text-xs font-mono rounded truncate transition-colors ${
                                  selectedFilePath === f.path
                                    ? 'bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 font-medium'
                                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                                }`}
                              >
                                {f.path}
                              </button>
                            ))}
                          </div>
                        )}

                        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                          <button
                            type="button"
                            aria-expanded={showPreviewCheckpoints}
                            onClick={() => setShowPreviewCheckpoints((v) => !v)}
                            className="w-full flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-slate-100"
                          >
                            <span>Checkpoints ({data.checkpoints.length})</span>
                            {showPreviewCheckpoints ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          </button>
                          {showPreviewCheckpoints && (
                            <div className="space-y-1.5">
                              {data.checkpoints.length === 0 ? (
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">No checkpoints saved yet.</div>
                              ) : (
                                data.checkpoints.slice(0, 6).map((cp) => (
                                  <div key={cp.id} className="flex items-center justify-between gap-2 text-xs">
                                    <span className="truncate text-slate-600 dark:text-slate-300">{cp.label}</span>
                                    <button
                                      type="button"
                                      onClick={() => handleRestoreCheckpoint(cp.id)}
                                      className="text-slate-900 dark:text-slate-100 font-medium hover:underline shrink-0"
                                    >
                                      Restore
                                    </button>
                                  </div>
                                ))
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="md:col-span-2 flex flex-col gap-2">
                        {openFileTabs.length > 0 && (
                          <div
                            className={`${
                              openFileTabs.length > 1 ? 'flex' : 'hidden md:flex'
                            } items-center gap-1 overflow-x-auto no-scrollbar pb-1 border-b border-slate-200 dark:border-slate-800`}
                          >
                            {openFileTabs.map((tabPath) => {
                              const active = tabPath === selectedFilePath;
                              const shortName = tabPath.split('/').pop() || tabPath;
                              return (
                                <div
                                  key={tabPath}
                                  className={`inline-flex items-center gap-1 rounded-md text-xs font-mono border shrink-0 ${
                                    active
                                      ? 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-medium'
                                      : 'border-transparent text-slate-500 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/80'
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => openProjectFileInEditor(tabPath)}
                                    title={tabPath}
                                    className="px-2 py-1 truncate max-w-[140px]"
                                  >
                                    {shortName}
                                    {active && editorDirty ? ' ·' : ''}
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={`Close ${tabPath}`}
                                    onClick={() => {
                                      const res = closeOpenFileTab(openFileTabs, tabPath, selectedFilePath);
                                      setOpenFileTabs(res.tabs);
                                      if (res.nextActive && res.nextActive !== selectedFilePath) {
                                        openProjectFileInEditor(res.nextActive);
                                      } else if (!res.nextActive) {
                                        updateSelectedFilePath('');
                                        setEditorContent('');
                                        editorDirtyRef.current = false;
                                        setEditorDirty(false);
                                      }
                                    }}
                                    className="pr-1.5 py-1 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                                  >
                                    <X className="w-3 h-3" aria-hidden="true" />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-xs font-mono text-slate-600 dark:text-slate-300 truncate">
                              {selectedFilePath || 'Select a file'}
                            </span>
                            {editorDirty && (
                              <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400 shrink-0">
                                Unsaved changes
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            disabled={savingFile || !selectedFilePath}
                            onClick={handleSaveFile}
                            className="px-3 py-1 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs disabled:opacity-45 rounded-md whitespace-nowrap"
                          >
                            {savingFile ? 'Saving revision...' : 'Save revision'}
                          </button>
                        </div>
                        <CodeEditor
                          filePath={selectedFilePath}
                          value={editorContent}
                          onChange={(nextVal) => {
                            editorDirtyRef.current = true;
                            setEditorDirty(true);
                            setEditorContent(nextVal);
                          }}
                          onSave={() => void handleSaveFile()}
                          readOnly={!selectedFilePath}
                        />
                        {data.gitLog.length > 0 && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
                            Latest Git commit: {data.gitLog[0].sha} · {data.gitLog[0].message}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* CODE SUB-TAB: INSTRUCTIONS (AGENTS.md) */}
                {codeSubTab === 'instructions' && (
                  <div className="max-w-2xl space-y-3 text-xs">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Project Rules (AGENTS.md)
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Coding standards, architecture constraints, and verification commands followed automatically on every AI build.
                      </p>
                    </div>
                    <form onSubmit={handleSaveAgentsMd} className="space-y-3">
                      <textarea
                        rows={12}
                        value={agentsMdDraft}
                        onChange={(e) => setAgentsMdDraft(e.target.value)}
                        placeholder="# Coding rules, architecture constraints, design tokens, test commands..."
                        aria-label="AGENTS.md rules"
                        className="w-full p-3 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-xl leading-relaxed"
                      />
                      <div className="flex items-center justify-between gap-3">
                        <button
                          type="submit"
                          disabled={savingAgentsMd}
                          className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs disabled:opacity-50 rounded-lg"
                        >
                          {savingAgentsMd ? 'Saving...' : 'Save AGENTS.md'}
                        </button>
                        {agentsMdNotice && (
                          <div className="text-xs text-emerald-700 dark:text-emerald-400">{agentsMdNotice}</div>
                        )}
                      </div>
                    </form>
                  </div>
                )}

                {/* CODE SUB-TAB: CHANGES & DIFFS */}
                {codeSubTab === 'changes' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Base revision"
                      value={diffBaseRev}
                      onChange={(e) => setDiffBaseRev(e.target.value)}
                      className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                    >
                      <option value="">Initial empty</option>
                      {data.revisions.map((r) => (
                        <option key={r.id} value={r.id}>
                          Base: {r.id} ({r.summary.slice(0, 30)})
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Target revision"
                      value={diffTargetRev}
                      onChange={(e) => setDiffTargetRev(e.target.value)}
                      className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                    >
                      {data.revisions.map((r) => (
                        <option key={r.id} value={r.id}>
                          Target: {r.id} ({r.summary.slice(0, 30)})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="inline-flex p-0.5 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md">
                    <button
                      type="button"
                      onClick={() => setDiffViewMode('unified')}
                      className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                        diffViewMode === 'unified'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-500 dark:text-slate-300'
                      }`}
                    >
                      Unified
                    </button>
                    <button
                      type="button"
                      onClick={() => setDiffViewMode('split')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                        diffViewMode === 'split'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-500 dark:text-slate-300'
                      }`}
                    >
                      <Columns2 className="w-3 h-3" aria-hidden="true" />
                      <span>Split</span>
                    </button>
                  </div>
                </div>

                {diffNotice && (
                  <div role="status" className="p-2.5 text-xs text-emerald-800 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 rounded-lg">
                    {diffNotice}
                  </div>
                )}

                {diffs.length === 0 ? (
                  <div className="text-xs text-slate-500 dark:text-slate-400">No file differences between selected revisions.</div>
                ) : (
                  <div className="space-y-4">
                    {diffs.map((d) => {
                      const isBinary = d.before === '[binary]' || d.after === '[binary]';
                      const hunks = isBinary ? [] : computeUnifiedHunks(d.before, d.after);
                      return (
                        <div key={d.path} className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                          <div className="px-3 py-2 bg-slate-100 dark:bg-slate-800/80 text-xs font-mono flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800">
                            <span className="truncate text-slate-900 dark:text-slate-100">{d.path}</span>
                            <div className="flex items-center gap-2.5 shrink-0">
                              <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                                {d.changeType}
                                {!isBinary && hunks.length > 0 ? ` · ${hunks.length} hunk${hunks.length === 1 ? '' : 's'}` : ''}
                              </span>
                              <button
                                type="button"
                                onClick={() => openProjectFileInEditor(d.path)}
                                className="font-sans text-[11px] font-medium text-slate-900 dark:text-slate-100 hover:underline"
                              >
                                Edit file
                              </button>
                            </div>
                          </div>
                          {isBinary ? (
                            <div className="p-3 text-xs text-slate-500 dark:text-slate-400 font-mono">Binary file changed.</div>
                          ) : hunks.length === 0 ? (
                            <div className="p-3 text-xs text-slate-500 dark:text-slate-400">No line-level differences.</div>
                          ) : (
                            <div className="divide-y divide-slate-200 dark:divide-slate-800">
                              {hunks.map((h) => {
                                const hunkKey = `${d.path}:${h.id}`;
                                const busy = applyingHunkKey === hunkKey;
                                const splitRows = diffViewMode === 'split' ? buildSplitDiffRows(h) : [];
                                return (
                                  <div key={h.id} className="bg-slate-50 dark:bg-slate-950">
                                    <div className="px-3 py-1.5 bg-slate-100/80 dark:bg-slate-800/80/80 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                      <span className="font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                                        {h.header}
                                      </span>
                                      <div className="flex items-center gap-1.5">
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() => void handleApplyDiffHunk(d.path, h.id, 'accept')}
                                          aria-label={`Accept ${h.id} in ${d.path}`}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 font-medium text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 hover:bg-emerald-100 dark:hover:bg-emerald-950/70 disabled:opacity-50 rounded whitespace-nowrap"
                                        >
                                          <Check className="w-3 h-3" aria-hidden="true" />
                                          <span>Accept</span>
                                        </button>
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() => void handleApplyDiffHunk(d.path, h.id, 'reject')}
                                          aria-label={`Reject ${h.id} in ${d.path}`}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 font-medium text-red-800 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 hover:bg-red-100 dark:hover:bg-red-950/70 disabled:opacity-50 rounded whitespace-nowrap"
                                        >
                                          <X className="w-3 h-3" aria-hidden="true" />
                                          <span>Reject</span>
                                        </button>
                                      </div>
                                    </div>
                                    {diffViewMode === 'split' ? (
                                      <div className="overflow-x-auto font-mono text-[11px] leading-5">
                                        {splitRows.map((row, ri) => (
                                          <div
                                            key={`${h.id}_split_${ri}`}
                                            className="grid grid-cols-2 min-w-[540px] divide-x divide-slate-200 dark:divide-slate-800"
                                          >
                                            <div
                                              className={`flex px-2 ${
                                                row.leftType === 'del'
                                                  ? 'bg-red-50/80 dark:bg-red-950/35 text-red-950 dark:text-red-200'
                                                  : row.leftType === 'empty'
                                                  ? 'bg-slate-100/50 dark:bg-slate-900'
                                                  : 'text-slate-600 dark:text-slate-300'
                                              }`}
                                            >
                                              <span className="w-8 shrink-0 select-none text-right pr-2 text-slate-500 dark:text-slate-400 tabular-nums">
                                                {row.leftNum ?? ''}
                                              </span>
                                              <span className="whitespace-pre truncate">{row.leftText || ' '}</span>
                                            </div>
                                            <div
                                              className={`flex px-2 ${
                                                row.rightType === 'add'
                                                  ? 'bg-emerald-50/80 dark:bg-emerald-950/35 text-emerald-950 dark:text-emerald-200'
                                                  : row.rightType === 'empty'
                                                  ? 'bg-slate-100/50 dark:bg-slate-900'
                                                  : 'text-slate-600 dark:text-slate-300'
                                              }`}
                                            >
                                              <span className="w-8 shrink-0 select-none text-right pr-2 text-slate-500 dark:text-slate-400 tabular-nums">
                                                {row.rightNum ?? ''}
                                              </span>
                                              <span className="whitespace-pre truncate">{row.rightText || ' '}</span>
                                            </div>
                                          </div>
                                        ))}
                                      </div>
                                    ) : (
                                      <div className="overflow-x-auto font-mono text-[11px] leading-5">
                                        {h.lines.map((line, li) => (
                                          <div
                                            key={`${h.id}_${li}`}
                                            className={`flex px-2 ${
                                              line.type === 'add'
                                                ? 'bg-emerald-50/80 dark:bg-emerald-950/35 text-emerald-950 dark:text-emerald-200'
                                                : line.type === 'del'
                                                ? 'bg-red-50/80 dark:bg-red-950/35 text-red-950 dark:text-red-200'
                                                : 'text-slate-600 dark:text-slate-300'
                                            }`}
                                          >
                                            <span className="w-9 shrink-0 select-none text-right pr-2 text-slate-500 dark:text-slate-400 tabular-nums">
                                              {line.oldLine ?? ''}
                                            </span>
                                            <span className="w-9 shrink-0 select-none text-right pr-2 text-slate-500 dark:text-slate-400 tabular-nums">
                                              {line.newLine ?? ''}
                                            </span>
                                            <span className="w-4 shrink-0 select-none font-semibold">
                                              {line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' '}
                                            </span>
                                            <span className="whitespace-pre">{line.text || ' '}</span>
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {data.findings.length > 0 && (
                  <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">Review Findings ({data.findings.length})</h3>
                    {data.findings.map((f) => (
                      <div key={f.id} className="p-2.5 border border-slate-200 dark:border-slate-800 rounded-lg text-xs">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          [{f.severity}] {f.file_path} · {f.resolution_status}
                        </div>
                        <p className="text-slate-600 dark:text-slate-300 mt-0.5">{f.description}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* CODE SUB-TAB: TESTS & EXECUTIONS */}
            {codeSubTab === 'tests' && (
              <div className="space-y-4">
                {data.detectedLanguages && data.detectedLanguages.length > 0 && (
                  <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Detected Project Languages ({data.detectedLanguages.length})
                      </span>
                      <button
                        type="button"
                        disabled={runningCmd}
                        onClick={() => handleVerifyPolyglot()}
                        className="px-2.5 py-1 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs disabled:opacity-50 rounded-md whitespace-nowrap"
                      >
                        {runningCmd ? 'Running...' : 'Verify all detected languages'}
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {data.detectedLanguages.map((lang) => {
                        const runnable = lang.status !== 'requires_external_runner' && Boolean(lang.testCommand || lang.buildCommand);
                        return (
                          <div
                            key={lang.id}
                            className="flex items-center gap-2 px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md text-xs"
                          >
                            <span className="font-medium text-slate-900 dark:text-slate-100">{lang.name}</span>
                            {lang.dirs.length > 0 && lang.dirs[0] !== '.' && (
                              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">({lang.dirs.join(', ')})</span>
                            )}
                            {runnable ? (
                              <button
                                type="button"
                                disabled={runningCmd}
                                onClick={() => handleVerifyPolyglot(lang.id)}
                                className="px-2 py-0.5 text-[11px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-200 dark:hover:bg-slate-700"
                              >
                                Run {lang.testCommand || lang.buildCommand}
                              </button>
                            ) : (
                              <span className="text-[11px] text-amber-700 dark:text-amber-400">
                                {lang.missingBinaries.length > 0 ? `Missing: ${lang.missingBinaries.join(', ')}` : 'External runner'}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <form onSubmit={handleRunQuickCommand} className="flex gap-2">
                  <input
                    type="text"
                    value={testCmd}
                    onChange={(e) => setTestCmd(e.target.value)}
                    placeholder="e.g. npm test, make test, python3 -m unittest, go test -v ./..."
                    aria-label="Sandbox verification command"
                    className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                  />
                  <button
                    type="submit"
                    disabled={runningCmd}
                    className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs disabled:opacity-50 rounded-lg whitespace-nowrap"
                  >
                    {runningCmd ? 'Executing...' : 'Run in sandbox'}
                  </button>
                </form>

                <div className="space-y-2.5">
                  {data.executions.length === 0 ? (
                    <div className="text-xs text-slate-500 dark:text-slate-400">No commands executed in this project yet.</div>
                  ) : (
                    data.executions.map((ex) => (
                      <div key={ex.id} className="border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold truncate text-slate-900 dark:text-slate-100">
                            {ex.cwd && ex.cwd !== '.' ? `[${ex.cwd}] ` : ''}{ex.command}
                          </span>
                          <span className="font-medium tabular-nums shrink-0 text-slate-600 dark:text-slate-300">
                            {humanizeExecutionStatus(ex.status)} · exit {ex.exit_code} · {ex.duration_ms}ms
                          </span>
                        </div>
                        <div className="text-slate-500 dark:text-slate-400 tabular-nums">
                          Tests discovered: {ex.tests_discovered} · Passed: {ex.tests_passed} · Failed: {ex.tests_failed}
                        </div>
                        {ex.output_excerpt && (
                          <pre className="p-2 bg-slate-100 dark:bg-slate-950 rounded text-[11px] font-mono overflow-x-auto max-h-40 text-slate-900 dark:text-slate-100">
                            {ex.output_excerpt}
                          </pre>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
              </div>
            )}

            {/* HUB: ACTIVITY */}
            {activeHub === 'activity' && (
              <ActivityHub
                activitySubTab={activitySubTab}
                onChangeActivitySubTab={setActivitySubTab}
                stackSummary={stackSummary}
                runStatus={runStatus}
                reviewStatus={reviewStatus}
                execStatus={execStatus}
                integrationStatus={integrationStatus}
                previewStatus={previewStatus}
                usage={usage}
                topology={platformTopology}
                runs={data.runs}
                activeRunId={activeRunId}
                onSelectRun={setActiveRunId}
                tasks={runDetail?.tasks ?? []}
                syncMessages={runDetail?.syncMessages ?? []}
                resolveAgentInfo={resolveAgentInfo}
                formatShortRev={formatShortRev}
                syncKind={syncKind}
                onChangeSyncKind={setSyncKind}
                syncTitle={syncTitle}
                onChangeSyncTitle={setSyncTitle}
                syncContent={syncContent}
                onChangeSyncContent={setSyncContent}
                postingSync={postingSync}
                onPostSyncMessage={(e) => void handlePostSyncMessage(e)}
                memories={memories}
                memSearch={memSearch}
                onChangeMemSearch={setMemSearch}
                memTitle={memTitle}
                onChangeMemTitle={setMemTitle}
                memScope={memScope}
                onChangeMemScope={setMemScope}
                memContent={memContent}
                onChangeMemContent={setMemContent}
                onAddMemory={(e) => void handleAddMemory(e)}
                onTogglePinMemory={(id, nextPinned) => {
                  void (async () => {
                    setActionError(null);
                    try {
                      await apiFetch(`/api/memory/${id}`, {
                        method: 'PATCH',
                        body: JSON.stringify({ pinned: nextPinned }),
                      });
                      await loadMemories();
                    } catch (err) {
                      setActionError(err instanceof Error ? err.message : 'Unable to update memory pin.');
                    }
                  })();
                }}
                onDeleteMemory={(id) => {
                  void (async () => {
                    setActionError(null);
                    try {
                      await apiFetch(`/api/memory/${id}`, { method: 'DELETE' });
                      await loadMemories();
                    } catch (err) {
                      setActionError(err instanceof Error ? err.message : 'Unable to delete memory item.');
                    }
                  })();
                }}
                compacting={compacting}
                onCompactContext={() => void handleCompactContext()}
              />
            )}

            {/* HUB: PUBLISH */}
            {activeHub === 'publish' && (
              <PublishHub
                projectId={projectId}
                projectName={String(project.name || 'relay-app')}
                customDomain={String(project.custom_domain || '')}
                activeRevisionId={String(project.active_revision_id || 'none')}
                topology={platformTopology}
                deployAudit={deployAudit}
                deployments={deployments}
                deployArtifactTab={deployArtifactTab}
                onChangeDeployArtifactTab={setDeployArtifactTab}
                showBuildArtifacts={showBuildArtifacts}
                onToggleBuildArtifacts={() => setShowBuildArtifacts((v) => !v)}
                deployBusy={deployBusy}
                exportingZip={exportingZip}
                onRunDeployAudit={() => void handleRunDeployAudit()}
                onExportZip={() => void handleExportZip()}
                onPublishDeployment={(target) => void handlePublishDeployment(target)}
                customDomainDraft={customDomainDraft}
                onChangeCustomDomainDraft={(val) => {
                  domainDirtyRef.current = true;
                  setCustomDomainDraft(val);
                }}
                savingDomain={savingDomain}
                domainSavedNotice={domainSavedNotice}
                onSaveCustomDomain={(e) => void handleSaveCustomDomain(e)}
                githubConnector={githubConnector}
                vercelConnector={vercelConnector}
                githubRepos={githubRepos}
                loadingGithubRepos={loadingGithubRepos}
                githubRepoSlug={githubRepoSlug}
                onChangeGithubRepoSlug={setGithubRepoSlug}
                githubBranch={githubBranch}
                onChangeGithubBranch={setGithubBranch}
                githubCommitMsg={githubCommitMsg}
                onChangeGithubCommitMsg={setGithubCommitMsg}
                githubToken={githubToken}
                onChangeGithubToken={setGithubToken}
                vercelProjectName={vercelProjectName}
                onChangeVercelProjectName={setVercelProjectName}
                vercelToken={vercelToken}
                onChangeVercelToken={setVercelToken}
                deployWebhookUrl={deployWebhookUrl}
                onChangeDeployWebhookUrl={setDeployWebhookUrl}
                expandedDeployLogId={expandedDeployLogId}
                onToggleDeployLogId={(id) => setExpandedDeployLogId(expandedDeployLogId === id ? null : id)}
              />
            )}
          </div>
        </aside>
      </div>

      {/* Dockable Bottom Terminal Drawer */}
      {terminalOpen && (
        <div
          className={`${terminalExpanded ? 'h-[420px]' : 'h-64'} shrink-0 border-t border-slate-200 dark:border-slate-800 transition-all`}
        >
          <TerminalPanel
            sandboxId={data.sandboxes[0]?.id ?? null}
            projectFiles={data.files}
            onProvisionSandbox={handleProvisionSandbox}
            expanded={terminalExpanded}
            onToggleExpand={() => setTerminalExpanded((v) => !v)}
            externalTakeoverActive={Boolean(data.takeover?.active)}
            onTakeoverChanged={() => {
              void loadProject();
              if (activeRunId) void loadRun(activeRunId);
            }}
            onSendOutputToChat={(formattedPrompt) => {
              onChangeDraftPrompt(formattedPrompt);
              setMode('build');
              setMobileSurface('chat');
            }}
          />
        </div>
      )}

      <CommandPaletteModal
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        actions={paletteActions}
        files={data.files}
        checkpoints={data.checkpoints}
        onOpenFile={openProjectFileInEditor}
        onRestoreCheckpoint={(cpId) => void handleRestoreCheckpoint(cpId)}
      />

      <ProjectSettingsModal
        open={projectSettingsOpen}
        onClose={() => setProjectSettingsOpen(false)}
        onSave={(e) => void handleSaveProjectSettings(e)}
        onDelete={() => void handleDeleteProject()}
        runtimeProfiles={runtimeProfiles}
        editName={editName}
        onChangeEditName={setEditName}
        editGoal={editGoal}
        onChangeEditGoal={setEditGoal}
        editAcceptance={editAcceptance}
        onChangeEditAcceptance={setEditAcceptance}
        editInstructions={editInstructions}
        onChangeEditInstructions={setEditInstructions}
        editStackProfileId={editStackProfileId}
        onChangeEditStackProfileId={setEditStackProfileId}
        editPermissionMode={editPermissionMode}
        onChangeEditPermissionMode={setEditPermissionMode}
        editMaxSpendUsd={editMaxSpendUsd}
        onChangeEditMaxSpendUsd={setEditMaxSpendUsd}
        editExecutionDiscipline={editExecutionDiscipline}
        onChangeEditExecutionDiscipline={setEditExecutionDiscipline}
        editContinuousRecovery={editContinuousRecovery}
        onChangeEditContinuousRecovery={setEditContinuousRecovery}
        savingSettings={savingSettings}
        settingsError={settingsError}
        confirmDeleteProject={confirmDeleteProject}
        onChangeConfirmDeleteProject={setConfirmDeleteProject}
        deletingProject={deletingProject}
      />
    </div>
  );
}

