import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from 'react';
import {
  ArrowRight,
  AlertCircle,
  MessageSquarePlus,
  Send,
  Square,
  Rocket,
  ImagePlus,
  X,
  SlidersHorizontal,
  ArrowUpRight,
  Sparkles,
  Cpu,
  Plus,
} from 'lucide-react';
import { apiFetch, getAuthToken } from '../lib/api';
import { processImageFilesForComposer } from '../lib/imageUpload';
import {
  deriveFeaturedTemplates,
  deriveHomePromptStarters,
} from '../core/formatting';
import {
  detectChatActionIntent,
  deriveUniqueProjectName,
  normalizeExecutionDiscipline,
} from '../core/orchestration';
import { sanitizeConnectionLabel, summarizeTeamRoster } from '../core/teamAssembly';
import { parseSseChunk } from '../core/streaming';
import {
  PROJECT_STARTER_TEMPLATES,
  type StarterTemplateMeta,
} from '../core/templates';
import type {
  ExecutionDiscipline,
  ExperienceMode,
  ExperienceModeProfile,
  ImageAttachment,
  OrchestrationConfig,
  RoleTemplate,
  SystemAiAdaptation,
} from '../core/types';
import type { SavedConnection } from './ConnectionScreen';
import type { CatalogModelWithRec } from './ModelCatalogScreen';
import type { SavedTeam } from './TeamEditorScreen';
import { FormattedMessage } from './FormattedMessage';
import { ModelPickerDropdown } from './ModelPickerDropdown';
import { TeamAssemblyPanel } from './TeamAssemblyPanel';
import { TemplateCard } from './TemplateCard';
import { TemplateGeneratorForm } from './TemplateGeneratorForm';
import { TemplatePreviewModal } from './TemplatePreviewModal';

export interface ProjectSummary {
  id: string;
  name: string;
  goal: string;
  stack_profile_id: string;
  permission_mode: string;
  active_revision_id: string | null;
  updated_at: string;
}

export interface WorkspaceChatSummary {
  id: string;
  title: string;
  model_route_id: string | null;
  created_at: string;
  updated_at: string;
}

interface WorkspaceChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  model_id: string | null;
  created_at: string;
}

type HomeComposerMode = 'chat' | 'build' | 'plan';

interface DashboardScreenProps {
  projects: ProjectSummary[];
  connections: SavedConnection[];
  teams: SavedTeam[];
  roles?: RoleTemplate[];
  availableModels: CatalogModelWithRec[];
  chats: WorkspaceChatSummary[];
  activeChatId: string | null;
  customTemplates: StarterTemplateMeta[];
  resetChatNonce: number;
  activeTeamId: string | null;
  experienceMode?: ExperienceMode;
  effectiveMode?: 'non_coder' | 'coder';
  experienceModes?: Record<string, ExperienceModeProfile>;
  systemAiAdaptation?: SystemAiAdaptation | null;
  onSwitchExperienceMode?: (nextMode: ExperienceMode) => Promise<void>;
  onChangeActiveTeam: (teamId: string) => void;
  onChangeActiveChatId: (chatId: string | null) => void;
  onRefreshChats: () => Promise<void>;
  onRefreshTemplates: () => Promise<void>;
  onRefreshTeams?: () => Promise<void>;
  onOpenProject: (id: string) => void;
  onProjectQuickStarted: (projectId: string) => Promise<void>;
  onLaunchTemplate: (
    templateId: string,
    name: string,
    tagline: string,
    customTemplateId?: string
  ) => Promise<void>;
  onGoToTemplates: () => void;
  onGoToConnections: () => void;
  onGoToTeams: () => void;
  onCreateProject: () => void;
  initialPrompt?: string;
  promotedNotice?: string | null;
  onClearPromotedNotice?: () => void;
}

export function DashboardScreen({
  projects,
  connections,
  teams,
  roles = [],
  availableModels,
  chats,
  activeChatId,
  customTemplates,
  resetChatNonce,
  activeTeamId,
  experienceMode = 'non_coder',
  effectiveMode = 'non_coder',
  experienceModes,
  systemAiAdaptation,
  onSwitchExperienceMode,
  onChangeActiveTeam,
  onChangeActiveChatId,
  onRefreshChats,
  onRefreshTemplates,
  onRefreshTeams,
  onProjectQuickStarted,
  onLaunchTemplate,
  onGoToTemplates,
  onGoToConnections,
  onGoToTeams,
  onCreateProject,
  initialPrompt = '',
  promotedNotice = null,
  onClearPromotedNotice,
}: DashboardScreenProps) {
  const activeConnections = connections.filter((c) => c.status === 'active');
  const eligibleModels = availableModels.filter((m) => m.available);

  const [messages, setMessages] = useState<WorkspaceChatMessage[]>([]);
  const [selectedRouteId, setSelectedRouteId] = useState<string>('');
  const [mode, setMode] = useState<HomeComposerMode>('build');
  const [maxConcurrency, setMaxConcurrency] = useState<number>(4);
  const [autoAssembling, setAutoAssembling] = useState<boolean>(false);
  const [executionDiscipline, setExecutionDiscipline] = useState<ExecutionDiscipline>('both');
  const [continuousRunRecovery, setContinuousRunRecovery] = useState<boolean>(true);
  const [prompt, setPrompt] = useState(initialPrompt);
  const [attachments, setAttachments] = useState<ImageAttachment[]>([]);
  const [streamingText, setStreamingText] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [startingProject, setStartingProject] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showOptions, setShowOptions] = useState(false);
  const [dismissedModeSuggestion, setDismissedModeSuggestion] = useState<string | null>(null);
  const [switchingMode, setSwitchingMode] = useState(false);

  const [generateOpen, setGenerateOpen] = useState(false);
  const [deletingTemplateId, setDeletingTemplateId] = useState<string | null>(null);
  const [previewingTemplate, setPreviewingTemplate] = useState<StarterTemplateMeta | null>(null);
  const [launchingTemplateId, setLaunchingTemplateId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const promptInputRef = useRef<HTMLTextAreaElement | null>(null);

  const activeProfile = experienceModes?.[effectiveMode] ?? experienceModes?.[experienceMode];
  const fallbackStarters = deriveHomePromptStarters(PROJECT_STARTER_TEMPLATES).map((s) => ({
    id: s.id,
    label: s.label,
    prompt:
      effectiveMode === 'non_coder'
        ? s.prompt.replace(/\b(SQLite|REST API|JWT|schema|endpoints?)\b/gi, '').replace(/\s+/g, ' ').trim()
        : s.prompt,
    recommendedMode: 'build' as const,
  }));
  const homePromptStarters =
    systemAiAdaptation?.starterPrompts && systemAiAdaptation.starterPrompts.length > 0
      ? systemAiAdaptation.starterPrompts
      : fallbackStarters;

  const allMergedTemplates = [...customTemplates, ...PROJECT_STARTER_TEMPLATES];
  const featuredTemplates = deriveFeaturedTemplates(allMergedTemplates, 6);
  const existingProjectNames = projects.map((p) => p.name);

  useEffect(() => {
    apiFetch<{ sections?: { orchestration?: { value?: Partial<OrchestrationConfig> } } }>('/api/config')
      .then((res) => {
        const orch = res.sections?.orchestration?.value;
        if (orch) {
          setExecutionDiscipline(normalizeExecutionDiscipline(orch.executionDiscipline));
          if (typeof orch.continuousRunRecovery === 'boolean') {
            setContinuousRunRecovery(orch.continuousRunRecovery);
          }
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (initialPrompt) {
      setPrompt(initialPrompt);
      setMode('build');
      promptInputRef.current?.focus();
    }
  }, [initialPrompt]);

  useEffect(() => {
    if (!selectedRouteId && eligibleModels.length > 0) {
      setSelectedRouteId(eligibleModels[0].routeId);
    }
  }, [eligibleModels, selectedRouteId]);

  useEffect(() => {
    if (!activeChatId) {
      abortRef.current?.abort();
      setStreaming(false);
      setStreamingText('');
      setMessages([]);
      return;
    }
    let cancelled = false;
    apiFetch<{ chat: WorkspaceChatSummary; messages: WorkspaceChatMessage[] }>(`/api/chats/${activeChatId}`)
      .then((res) => {
        if (cancelled) return;
        setMessages(res.messages);
        if (res.chat.model_route_id) setSelectedRouteId(res.chat.model_route_id);
        setMode('chat');
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load chat.');
      });
    return () => {
      cancelled = true;
    };
  }, [activeChatId, resetChatNonce]);

  useEffect(() => {
    if (messages.length > 0 || streamingText) {
      feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, streamingText]);

  function startNewChat() {
    abortRef.current?.abort();
    setStreaming(false);
    setStreamingText('');
    onChangeActiveChatId(null);
    setMessages([]);
    setErrorMsg(null);
  }

  function handleStop() {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
    if (streamingText.trim()) {
      setMessages((prev) => [
        ...prev,
        {
          id: `partial_${Date.now()}`,
          role: 'assistant',
          content: streamingText,
          model_id: null,
          created_at: new Date().toISOString(),
        },
      ]);
    }
    setStreamingText('');
  }

  async function handleFilesChosen(files: FileList | File[]) {
    const res = await processImageFilesForComposer(files, attachments);
    setErrorMsg(res.error);
    if (!res.error) {
      setAttachments(res.attachments);
    }
  }

  async function handlePaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    if (!e.clipboardData?.files?.length) return;
    const imgFiles = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'));
    if (imgFiles.length === 0) return;
    e.preventDefault();
    await handleFilesChosen(imgFiles);
  }

  async function handleAutoAssembleTeam() {
    if (autoAssembling) return;
    setAutoAssembling(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch<{ teamId: string }>('/api/teams/auto-assemble', {
        method: 'POST',
        body: JSON.stringify({ crossModelAdversarial: true }),
      });
      await onRefreshTeams?.();
      onChangeActiveTeam(res.teamId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to auto-assemble team.');
    } finally {
      setAutoAssembling(false);
    }
  }

  async function handlePromoteChatToProject(overrideMode?: 'build' | 'plan') {
    if (!activeChatId && !prompt.trim() && attachments.length === 0) return;
    setStartingProject(true);
    setErrorMsg(null);
    const outgoingAttachments = attachments;
    try {
      const res = await apiFetch<{ id: string }>('/api/projects/quick-start', {
        method: 'POST',
        body: JSON.stringify({
          chatId: activeChatId ?? undefined,
          prompt: prompt.trim() || undefined,
          mode: overrideMode,
          teamId: activeTeamId ?? teams[0]?.id,
          maxConcurrency,
          executionDiscipline,
          continuousRunRecovery,
          ...(outgoingAttachments.length > 0 ? { attachments: outgoingAttachments } : {}),
        }),
      });
      setPrompt('');
      setAttachments([]);
      await onProjectQuickStarted(res.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create app from chat.');
    } finally {
      setStartingProject(false);
    }
  }

  async function handleUseTemplate(
    templateId: string,
    name: string,
    tagline: string,
    customTemplateId?: string
  ) {
    if (startingProject) return;
    setStartingProject(true);
    setLaunchingTemplateId(templateId);
    setErrorMsg(null);
    try {
      await onLaunchTemplate(templateId, name, tagline, customTemplateId);
      setPreviewingTemplate(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to launch starter template.');
    } finally {
      setStartingProject(false);
      setLaunchingTemplateId(null);
    }
  }

  async function handleDeleteCustomTemplate(id: string) {
    if (deletingTemplateId) return;
    setDeletingTemplateId(id);
    setErrorMsg(null);
    try {
      await apiFetch(`/api/templates/${id}`, { method: 'DELETE' });
      await onRefreshTemplates();
      if (previewingTemplate?.id === id) {
        setPreviewingTemplate(null);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete saved template.');
    } finally {
      setDeletingTemplateId(null);
    }
  }

  async function handleSubmit(e?: FormEvent) {
    e?.preventDefault();
    const trimmed = prompt.trim();
    const outgoingAttachments = attachments;
    if ((!trimmed && outgoingAttachments.length === 0) || streaming || startingProject) return;

    if (activeConnections.length === 0) {
      setErrorMsg('Connect an AI API key in Integrations first before building or chatting.');
      return;
    }

    onClearPromotedNotice?.();

    const resolvedAction =
      mode === 'chat'
        ? detectChatActionIntent(trimmed, { hasHistory: messages.length > 0, inProject: false })
        : mode;

    if (resolvedAction === 'build' || resolvedAction === 'plan' || resolvedAction === 'direct_build' || resolvedAction === 'promote_to_build') {
      const targetMode: 'build' | 'plan' = resolvedAction === 'plan' ? 'plan' : 'build';
      if (mode !== targetMode) {
        setMode(targetMode);
      }
      setStartingProject(true);
      setErrorMsg(null);
      try {
        const res = await apiFetch<{ id: string }>('/api/projects/quick-start', {
          method: 'POST',
          body: JSON.stringify({
            prompt: trimmed || undefined,
            mode: targetMode,
            teamId: activeTeamId ?? teams[0]?.id,
            maxConcurrency,
            chatId: resolvedAction === 'promote_to_build' ? activeChatId ?? undefined : undefined,
            executionDiscipline,
            continuousRunRecovery,
            ...(outgoingAttachments.length > 0 ? { attachments: outgoingAttachments } : {}),
          }),
        });
        setPrompt('');
        setAttachments([]);
        await onProjectQuickStarted(res.id);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to start app build.');
      } finally {
        setStartingProject(false);
      }
      return;
    }

    setErrorMsg(null);
    setPrompt('');
    setAttachments([]);
    const displayContent = trimmed
      ? outgoingAttachments.length > 0
        ? `${trimmed}\n[Attached ${outgoingAttachments.length} image(s)]`
        : trimmed
      : `[Attached ${outgoingAttachments.length} image(s)]`;
    const optimisticUserMsg: WorkspaceChatMessage = {
      id: `tmp_user_${Date.now()}`,
      role: 'user',
      content: displayContent,
      model_id: null,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUserMsg]);
    setStreamingText('');
    setStreaming(true);

    const ctrl = new AbortController();
    abortRef.current = ctrl;

    try {
      const token = getAuthToken();
      const resp = await fetch('/api/chats/stream', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          chatId: activeChatId ?? undefined,
          message: trimmed,
          routeId: selectedRouteId || undefined,
          teamId: activeTeamId ?? teams[0]?.id,
          ...(outgoingAttachments.length > 0 ? { attachments: outgoingAttachments } : {}),
        }),
        signal: ctrl.signal,
      });

      if (!resp.ok || !resp.body) {
        const errBody = await resp.json().catch(() => ({ error: `Request failed (${resp.status})` }));
        throw new Error(errBody.error || `Request failed (${resp.status})`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let currentChatId = activeChatId;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const parsed = parseSseChunk(buffer, decoder.decode(value, { stream: true }));
        buffer = parsed.rest;

        for (const ev of parsed.events) {
          let payload: Record<string, unknown> = {};
          try {
            payload = JSON.parse(ev.data) as Record<string, unknown>;
          } catch {
            continue;
          }

          if (ev.event === 'user_message') {
            const chat = payload.chat as WorkspaceChatSummary | undefined;
            const srvUser = payload.userMessage as WorkspaceChatMessage | undefined;
            if (chat) {
              currentChatId = chat.id;
              onChangeActiveChatId(chat.id);
              void onRefreshChats();
            }
            if (srvUser) {
              setMessages((prev) => prev.map((m) => (m.id === optimisticUserMsg.id ? srvUser : m)));
            }
          } else if (ev.event === 'delta' && typeof payload.delta === 'string') {
            setStreamingText((prev) => prev + payload.delta);
          } else if (ev.event === 'reset') {
            setStreamingText('');
          } else if (ev.event === 'done') {
            const chat = payload.chat as WorkspaceChatSummary | undefined;
            const assistantMsg = payload.assistantMessage as WorkspaceChatMessage | undefined;
            if (chat) {
              onChangeActiveChatId(chat.id);
              if (chat.model_route_id) {
                setSelectedRouteId(chat.model_route_id);
              }
              void onRefreshChats();
            }
            if (assistantMsg) {
              setMessages((prev) => [...prev, assistantMsg]);
            }
            setStreamingText('');
          } else if (ev.event === 'error') {
            const errStr = typeof payload.error === 'string' ? payload.error : 'Unable to complete response.';
            setErrorMsg(errStr);
            if (currentChatId) {
              void onRefreshChats();
            }
          }
        }
      }
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to send message.');
      }
    } finally {
      abortRef.current = null;
      setStreaming(false);
      setStreamingText('');
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSubmit();
    }
  }

  const activeChat = chats.find((c) => c.id === activeChatId) ?? null;
  const activeChatModel = availableModels.find((m) => m.routeId === selectedRouteId) ?? null;
  const hasConversation = messages.length > 0 || Boolean(streamingText) || Boolean(activeChatId);
  const activeTeam = teams.find((t) => t.id === (activeTeamId ?? teams[0]?.id)) ?? teams[0] ?? null;
  const teamRosterSummary = summarizeTeamRoster(activeTeam?.agents ?? [], availableModels, roles);

  const errorLooksConnectionRelated = Boolean(
    errorMsg && /\b(key|provider|quota|unauthorized|rate limit|integrations|connect)\b/i.test(errorMsg)
  );

  return (
    <div className="min-h-full bg-slate-50 dark:bg-[#0B1120]">
      <div className="max-w-6xl mx-auto px-4 sm:px-8 lg:px-10 py-8 sm:py-12 space-y-10 sm:space-y-12">
        {/* Crisp 1-Line Setup Notice if no AI Key yet */}
        {activeConnections.length === 0 && (
          <div className="max-w-3xl mx-auto flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xs">
            <span className="inline-flex items-center gap-2 text-slate-600 dark:text-slate-300">
              <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
              <span>Add an AI provider key in Integrations (about 30 seconds) to unlock chat and app building.</span>
            </span>
            <button
              type="button"
              onClick={onGoToConnections}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium text-white bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 rounded-lg whitespace-nowrap shrink-0 transition-colors"
            >
              <span>Connect AI key</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Centered Hero Prompt Canvas (Claude / ChatGPT uncluttered workspace) */}
        <section className="max-w-3xl mx-auto space-y-5">
          {!hasConversation ? (
            <div className="text-center space-y-2 pt-2 sm:pt-4">
              <h1 className="text-2xl sm:text-4xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
                {systemAiAdaptation?.heroHeadline || activeProfile?.heroHeadline || 'What would you like to build?'}
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                {mode === 'chat'
                  ? effectiveMode === 'non_coder'
                    ? 'Fast everyday assistant for brainstorming ideas, writing content, or planning features.'
                    : 'Fast single-model chat for brainstorming architecture, debugging ideas, or answering questions.'
                  : systemAiAdaptation?.heroSubtitle ||
                    activeProfile?.heroSubtitle ||
                    (effectiveMode === 'non_coder'
                      ? 'Describe your website or app idea in plain English, or pick a ready-made starter below.'
                      : 'Build full-stack apps (frontend, backend APIs, databases, auth & tests) with a multi-agent engineering squad.')}
              </p>
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {activeChat ? activeChat.title : 'Quick Chat'}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {activeChatModel ? activeChatModel.displayName : 'Quick Chat'} · {messages.length}{' '}
                    {messages.length === 1 ? 'message' : 'messages'}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={startNewChat}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap transition-colors"
                  >
                    <MessageSquarePlus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>New chat</span>
                  </button>
                  <button
                    type="button"
                    disabled={startingProject}
                    onClick={() => void handlePromoteChatToProject('build')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 disabled:opacity-50 rounded-lg whitespace-nowrap transition-colors"
                  >
                    <Rocket className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{startingProject ? 'Creating...' : 'Build this app'}</span>
                  </button>
                </div>
              </div>

              <div className="max-h-[420px] overflow-y-auto p-4 sm:p-5 space-y-4">
                {messages.map((m) =>
                  m.role === 'user' ? (
                    <div key={m.id} className="flex justify-end">
                      <div className="max-w-[88%] sm:max-w-xl rounded-xl px-4 py-3 text-sm bg-indigo-50/70 dark:bg-indigo-950/35 border border-indigo-200/70 dark:border-indigo-900/60 text-slate-900 dark:text-slate-100">
                        <div className="text-[11px] font-medium text-indigo-700 dark:text-indigo-400 mb-1">
                          You
                        </div>
                        <p className="leading-relaxed whitespace-pre-wrap">{m.content}</p>
                      </div>
                    </div>
                  ) : (
                    <div key={m.id} className="max-w-2xl space-y-1">
                      <FormattedMessage content={m.content} />
                      <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        <span>{m.model_id ? m.model_id.replace(/^models\//, '') : 'Assistant'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                      </div>
                    </div>
                  )
                )}
                {streamingText && (
                  <div className="max-w-2xl">
                    <FormattedMessage content={streamingText} />
                  </div>
                )}
                {streaming && !streamingText && (
                  <div className="text-xs text-slate-500 dark:text-slate-400">Thinking...</div>
                )}
                <div ref={feedEndRef} />
              </div>
            </div>
          )}

          {systemAiAdaptation?.recommendedModeSuggestion &&
            systemAiAdaptation.recommendedModeSuggestion.mode !== experienceMode &&
            dismissedModeSuggestion !== systemAiAdaptation.recommendedModeSuggestion.mode &&
            onSwitchExperienceMode && (
              <div className="px-4 py-2.5 text-xs bg-indigo-50/80 dark:bg-indigo-950/35 border border-indigo-200 dark:border-indigo-900/70 rounded-xl flex flex-wrap items-center justify-between gap-2 text-indigo-950 dark:text-indigo-100">
                <div className="flex items-center gap-2 min-w-0">
                  <Sparkles className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
                  <span>{systemAiAdaptation.recommendedModeSuggestion.reason}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={switchingMode}
                    onClick={async () => {
                      const target = systemAiAdaptation.recommendedModeSuggestion?.mode;
                      if (!target) return;
                      setSwitchingMode(true);
                      try {
                        await onSwitchExperienceMode(target);
                      } finally {
                        setSwitchingMode(false);
                      }
                    }}
                    className="px-2.5 py-1 font-medium text-white bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 rounded-md whitespace-nowrap disabled:opacity-50"
                  >
                    {switchingMode
                      ? 'Switching...'
                      : `Switch to ${
                          experienceModes?.[systemAiAdaptation.recommendedModeSuggestion.mode]?.shortLabel ||
                          systemAiAdaptation.recommendedModeSuggestion.mode
                        }`}
                  </button>
                  <button
                    type="button"
                    aria-label="Dismiss mode recommendation"
                    onClick={() =>
                      setDismissedModeSuggestion(systemAiAdaptation.recommendedModeSuggestion?.mode ?? null)
                    }
                    className="text-indigo-600 dark:text-indigo-400 hover:opacity-75"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

          {promotedNotice && (
            <div className="px-4 py-2.5 text-xs text-indigo-900 dark:text-indigo-200 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-900 rounded-xl flex items-center justify-between gap-2">
              <span>{promotedNotice}</span>
              <button
                type="button"
                aria-label="Dismiss notice"
                onClick={onClearPromotedNotice}
                className="text-indigo-600 dark:text-indigo-400 hover:opacity-75 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {errorMsg && (
            <div role="alert" className="px-4 py-2.5 text-xs text-red-800 dark:text-red-200 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl flex flex-wrap items-center justify-between gap-2">
              <span>{errorMsg}</span>
              <div className="flex items-center gap-2 shrink-0">
                {errorLooksConnectionRelated && (
                  <button
                    type="button"
                    onClick={onGoToConnections}
                    className="font-semibold underline hover:no-underline"
                  >
                    Open Integrations →
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setErrorMsg(null)}
                  className="text-red-700 dark:text-red-300 hover:underline"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {/* Primary Prompt Composer */}
          <form
            onSubmit={handleSubmit}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xs focus-within:border-slate-400 dark:focus-within:border-slate-600 transition-colors overflow-hidden"
          >
            <div className="px-3.5 py-2 border-b border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-950/50 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center bg-slate-200/70 dark:bg-slate-800/80 p-0.5 rounded-lg shrink-0">
                {(['build', 'plan', 'chat'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMode(m)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
                      mode === m
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xs font-semibold'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setShowOptions((v) => !v)}
                className="inline-flex items-center gap-2 min-w-0 text-[11px] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
              >
                {mode === 'chat' ? (
                  <>
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
                    <span className="font-medium text-slate-800 dark:text-slate-200 shrink-0">
                      {effectiveMode === 'non_coder' ? 'Assistant' : 'Single-Model Chat'}
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="truncate max-w-[220px]">
                      {activeChatModel
                        ? effectiveMode === 'non_coder'
                          ? activeChatModel.displayName
                          : `${activeChatModel.displayName} (${sanitizeConnectionLabel(activeChatModel.connectionLabel, activeChatModel.providerId)})`
                        : eligibleModels.length > 0
                        ? 'Auto-select model'
                        : 'Connect model'}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 shrink-0" aria-hidden="true" />
                    <span className="font-medium text-slate-800 dark:text-slate-200 shrink-0">
                      {activeTeam ? activeTeam.name : effectiveMode === 'non_coder' ? 'Studio Team' : 'Build Squad'}
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="truncate max-w-[240px] tabular-nums">
                      {effectiveMode === 'non_coder'
                        ? `${maxConcurrency} AI helpers`
                        : teamRosterSummary.coordinator
                        ? `L1 ${teamRosterSummary.coordinator.modelDisplayName} · ${maxConcurrency}w`
                        : `${maxConcurrency} workers`}
                    </span>
                  </>
                )}
              </button>
            </div>

            <div className="p-3 sm:p-4 space-y-2.5">
              {attachments.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pb-1">
                  {attachments.map((att) => (
                    <div
                      key={att.id}
                      className="flex items-center gap-1.5 px-2 py-1 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg max-w-[180px]"
                    >
                      <img
                        src={`data:${att.mimeType};base64,${att.base64Data}`}
                        alt={att.name}
                        className="w-6 h-6 rounded object-cover shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-[10px] font-medium text-slate-900 dark:text-slate-100 truncate">{att.name}</div>
                      </div>
                      <button
                        type="button"
                        aria-label={`Remove attachment ${att.name}`}
                        onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                        className="text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <textarea
                ref={promptInputRef}
                rows={hasConversation ? 2 : 3}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onPaste={(e) => void handlePaste(e)}
                onKeyDown={handleKeyDown}
                aria-label="Home chat prompt"
                placeholder={
                  mode === 'build'
                    ? systemAiAdaptation?.composerPlaceholder ||
                      activeProfile?.composerPlaceholder ||
                      'Describe the app you want to create or drop a screenshot...'
                    : mode === 'plan'
                    ? effectiveMode === 'non_coder'
                      ? 'Describe your app idea to map out steps before building...'
                      : 'Describe your app for a multi-step architecture plan...'
                    : effectiveMode === 'non_coder'
                    ? 'Ask a question, brainstorm ideas, or outline content...'
                    : 'Ask a single model anything or brainstorm features...'
                }
                className="w-full resize-none bg-transparent px-0.5 py-0.5 text-sm sm:text-[15px] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none leading-relaxed"
              />

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-1.5 min-w-0">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files?.length) {
                        void handleFilesChosen(e.target.files);
                        e.target.value = '';
                      }
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-2.5 py-1.5 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 min-h-[34px]"
                    title="Attach image"
                    aria-label="Attach image"
                  >
                    <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span className="text-[11px] hidden sm:inline">Attach</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowOptions((v) => !v)}
                    className={`px-2.5 py-1.5 text-xs border rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 min-h-[34px] ${
                      showOptions
                        ? 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-600 text-slate-900 dark:text-slate-100 font-medium'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                    title={mode === 'chat' ? 'Select single chat model' : 'Assemble build squad & parallel workers'}
                    aria-label={mode === 'chat' ? 'Chat model options' : 'Build squad and worker options'}
                  >
                    {mode === 'chat' ? (
                      <Cpu className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    ) : (
                      <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                    )}
                    <span className="text-[11px]">
                      {mode === 'chat'
                        ? showOptions
                          ? effectiveMode === 'non_coder'
                            ? 'Hide assistant'
                            : 'Hide model'
                          : effectiveMode === 'non_coder'
                          ? 'Pick assistant'
                          : 'Switch chat model'
                        : showOptions
                        ? effectiveMode === 'non_coder'
                          ? 'Hide team'
                          : 'Hide squad'
                        : effectiveMode === 'non_coder'
                        ? 'Customize team'
                        : 'Assemble squad'}
                    </span>
                  </button>
                </div>

                <div className="shrink-0">
                  {streaming ? (
                    <button
                      type="button"
                      onClick={handleStop}
                      className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap min-h-[34px]"
                    >
                      <Square className="w-3 h-3 fill-current" aria-hidden="true" />
                      <span>Stop</span>
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={(!prompt.trim() && attachments.length === 0) || startingProject}
                      className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 text-white disabled:opacity-40 text-xs font-medium flex items-center gap-1.5 shadow-2xs transition-colors whitespace-nowrap min-h-[34px]"
                    >
                      <Send className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {startingProject
                          ? 'Working...'
                          : mode === 'chat'
                          ? 'Send'
                          : mode === 'plan'
                          ? 'Create plan'
                          : 'Build app'}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              {showOptions && (
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 text-xs">
                  {mode === 'chat' ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                          Select single conversation model
                        </span>
                        <span className="text-[10px] text-slate-400 dark:text-slate-500">
                          Multi-agent teams disabled in Chat mode
                        </span>
                      </div>
                      <ModelPickerDropdown
                        modelPool={availableModels}
                        selectedRouteId={selectedRouteId}
                        onSelect={setSelectedRouteId}
                        placeholder="Search models by name, provider, key, or capability..."
                      />
                    </div>
                  ) : (
                    <TeamAssemblyPanel
                      teams={teams}
                      activeTeamId={activeTeamId}
                      onChangeActiveTeam={onChangeActiveTeam}
                      modelPool={availableModels}
                      roles={roles}
                      maxConcurrency={maxConcurrency}
                      onChangeMaxConcurrency={setMaxConcurrency}
                      executionDiscipline={executionDiscipline}
                      onChangeExecutionDiscipline={setExecutionDiscipline}
                      onAutoAssemble={handleAutoAssembleTeam}
                      autoAssembling={autoAssembling}
                      onOpenTeamsStudio={onGoToTeams}
                    />
                  )}
                </div>
              )}
            </div>
          </form>

          {/* Quick-Start Idea Starters + Import Link */}
          {!hasConversation && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" aria-label="Example app prompts">
                {homePromptStarters.slice(0, 4).map((starter) => (
                  <button
                    key={starter.id}
                    type="button"
                    onClick={() => {
                      setPrompt(starter.prompt);
                      setMode(starter.recommendedMode === 'chat' ? 'chat' : 'build');
                      promptInputRef.current?.focus();
                    }}
                    className="inline-flex items-center justify-between gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/70 rounded-lg transition-colors min-w-0"
                  >
                    <span className="truncate">{starter.label}</span>
                    <ArrowUpRight className="w-3.5 h-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-center gap-4 text-[11px] text-slate-500 dark:text-slate-400">
                <button
                  type="button"
                  onClick={onCreateProject}
                  className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
                >
                  <Plus className="w-3 h-3" aria-hidden="true" />
                  <span>Import Git repo or files</span>
                </button>
                {activeConnections.length > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Ready ({activeConnections.length} active key{activeConnections.length === 1 ? '' : 's'})</span>
                  </>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Curated Featured Templates (Max 6) + Generate + View All Templates */}
        <section className="space-y-4" aria-labelledby="featured-templates-heading">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3.5">
            <div>
              <h2 id="featured-templates-heading" className="text-base sm:text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                {systemAiAdaptation?.templateSectionTitle || activeProfile?.templateSectionTitle || 'Featured templates'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {systemAiAdaptation?.templateSectionSubtitle ||
                  activeProfile?.templateSectionSubtitle ||
                  (effectiveMode === 'non_coder'
                    ? 'Pick a ready-made starter with sample content, then customize it with a prompt.'
                    : 'Start from runnable Node + SQLite demos, then expand any starter in Build mode.')}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setGenerateOpen((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg whitespace-nowrap transition-colors border min-h-[38px] ${
                  generateOpen
                    ? 'bg-indigo-600 text-white border-indigo-600 dark:bg-indigo-500 dark:border-indigo-500'
                    : 'text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <Sparkles
                  className={`w-3.5 h-3.5 ${generateOpen ? 'text-white' : 'text-indigo-600 dark:text-indigo-400'}`}
                  aria-hidden="true"
                />
                <span>Generate template</span>
              </button>

              <button
                type="button"
                onClick={onGoToTemplates}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-indigo-700 dark:text-indigo-300 bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200/80 dark:border-indigo-900/60 hover:bg-indigo-100/70 dark:hover:bg-indigo-950/70 rounded-lg whitespace-nowrap transition-colors min-h-[38px]"
              >
                <span>View all templates</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {generateOpen && (
            <TemplateGeneratorForm
              hasActiveKey={activeConnections.length > 0}
              experienceMode={effectiveMode}
              onClose={() => setGenerateOpen(false)}
              onGenerated={(tpl) => {
                void onRefreshTemplates();
                setGenerateOpen(false);
                setPreviewingTemplate(tpl);
              }}
              onSwitchToFullBuild={(text) => {
                setGenerateOpen(false);
                if (text.trim()) {
                  setPrompt(text.trim());
                }
                setMode('build');
                promptInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                promptInputRef.current?.focus();
              }}
              onGoToConnections={onGoToConnections}
            />
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {featuredTemplates.map((tpl) => {
              const suggestedLaunchName = deriveUniqueProjectName(tpl.name, existingProjectNames);
              return (
                <TemplateCard
                  key={tpl.id}
                  template={tpl}
                  suggestedLaunchName={suggestedLaunchName}
                  experienceMode={effectiveMode}
                  isLaunching={launchingTemplateId === tpl.id}
                  disabled={startingProject}
                  deletingId={deletingTemplateId}
                  onPreview={setPreviewingTemplate}
                  onLaunch={(item, name) =>
                    void handleUseTemplate(
                      item.id,
                      name,
                      item.tagline,
                      item.isCustom ? item.id : undefined
                    )
                  }
                  onDeleteCustom={tpl.isCustom ? (id) => void handleDeleteCustomTemplate(id) : undefined}
                />
              );
            })}
          </div>
        </section>

        {previewingTemplate && (
          <TemplatePreviewModal
            template={previewingTemplate}
            existingProjectNames={existingProjectNames}
            experienceMode={effectiveMode}
            onClose={() => setPreviewingTemplate(null)}
            onLaunch={(id, name, tagline, customId) => void handleUseTemplate(id, name, tagline, customId)}
            launching={startingProject && launchingTemplateId === previewingTemplate.id}
          />
        )}
      </div>
    </div>
  );
}
