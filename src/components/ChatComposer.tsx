import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from 'react';
import {
  AtSign,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Cpu,
  Database,
  FileCode2,
  FolderTree,
  Gamepad2,
  GitBranch,
  ImagePlus,
  Lightbulb,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  Square,
  Swords,
  Users,
  X,
} from 'lucide-react';
import { extractMentionCandidates, type MentionCandidate } from '../core/search';
import { sanitizeConnectionLabel } from '../core/teamAssembly';
import type { ExecutionDiscipline, ImageAttachment, MemoryItem, PermissionMode, PromptSuggestion, RoleTemplate } from '../core/types';
import { apiFetch } from '../lib/api';
import { formatAttachmentBytes, processImageFilesForComposer } from '../lib/imageUpload';
import type { CatalogModelWithRec } from './ModelCatalogScreen';
import { TeamAssemblyPanel } from './TeamAssemblyPanel';
import type { SavedTeam } from './TeamEditorScreen';
import { RelayArcadeOverlay } from './workbench/RelayArcadeOverlay';

export type ComposerMode = 'chat' | 'build' | 'plan' | 'arena';

interface ChatComposerProps {
  draftPrompt: string;
  onChangeDraftPrompt: (val: string) => void;
  onSubmit: (e: FormEvent) => void;
  dispatching: boolean;
  isRunning?: boolean;
  onStop?: () => void;
  actionError: string | null;
  teams: SavedTeam[];
  roles?: RoleTemplate[];
  activeTeamId: string | null;
  onChangeActiveTeam: (teamId: string) => void;
  onRefreshTeams?: () => Promise<void>;
  mode: ComposerMode;
  onChangeMode: (mode: ComposerMode) => void;
  permissionMode: PermissionMode;
  onChangePermissionMode: (pm: PermissionMode) => void;
  maxConcurrency: number;
  onChangeMaxConcurrency: (val: number) => void;
  crossModelAdversarial?: boolean;
  onChangeCrossModelAdversarial?: (val: boolean) => void;
  executionDiscipline?: ExecutionDiscipline;
  onChangeExecutionDiscipline?: (val: ExecutionDiscipline) => void;
  continuousRunRecovery?: boolean;
  onChangeContinuousRunRecovery?: (val: boolean) => void;
  availableModels?: CatalogModelWithRec[];
  selectedChatRouteId?: string;
  onChangeSelectedChatRouteId?: (routeId: string) => void;
  arenaRouteIds?: string[];
  onToggleArenaRoute?: (routeId: string) => void;
  suggestions: PromptSuggestion[];
  appDecided?: boolean;
  suggestionsLoading?: boolean;
  onRefreshSuggestions?: () => void;
  onOpenProjectSettings?: () => void;
  runs?: Array<Record<string, unknown>>;
  activeRunId?: string | null;
  onSelectRun?: (runId: string) => void;
  onCreateCheckpoint: () => void;
  onOpenFiles: () => void;
  onOpenAgents: () => void;
  onOpenTeamsRoute?: () => void;
  projectFiles?: Array<{ path: string; content: string }>;
  projectMemories?: Array<Pick<MemoryItem, 'id' | 'title' | 'type'>>;
  onSlashAction?: (cmd: 'compact' | 'deploy') => void;
  attachments?: ImageAttachment[];
  onChangeAttachments?: (next: ImageAttachment[]) => void;
  onAttachmentError?: (err: string | null) => void;
  arcadeOpen?: boolean;
  onToggleArcade?: () => void;
}

type OpenMenu = 'plus' | 'team' | 'chatModel' | 'options' | 'mode' | 'engineMode' | null;

const SLASH_COMMANDS = [
  { cmd: '/plan', label: '/plan', detail: 'Propose an inspectable task graph before editing files', kind: 'mode' as const, target: 'plan' as const },
  { cmd: '/build', label: '/build', detail: 'Dispatch multi-agent parallel build with review & verification', kind: 'mode' as const, target: 'build' as const },
  { cmd: '/chat', label: '/chat', detail: 'Codebase-grounded read-only Q&A and streaming chat', kind: 'mode' as const, target: 'chat' as const },
  { cmd: '/arena', label: '/arena', detail: 'Run 2–3 models side-by-side and compare diffs', kind: 'mode' as const, target: 'arena' as const },
  { cmd: '/compact', label: '/compact', detail: 'Save lossless session state checkpoint into memory', kind: 'action' as const, target: 'compact' as const },
  { cmd: '/deploy', label: '/deploy', detail: 'Open production audit, Dockerfile & live snapshot deploy', kind: 'action' as const, target: 'deploy' as const },
];

export function ChatComposer({
  draftPrompt,
  onChangeDraftPrompt,
  onSubmit,
  dispatching,
  isRunning = false,
  onStop,
  actionError,
  teams,
  roles = [],
  activeTeamId,
  onChangeActiveTeam,
  onRefreshTeams,
  mode,
  onChangeMode,
  permissionMode,
  onChangePermissionMode,
  maxConcurrency,
  onChangeMaxConcurrency,
  crossModelAdversarial = true,
  onChangeCrossModelAdversarial,
  executionDiscipline = 'both',
  onChangeExecutionDiscipline,
  continuousRunRecovery = true,
  onChangeContinuousRunRecovery,
  availableModels = [],
  selectedChatRouteId = '',
  onChangeSelectedChatRouteId,
  arenaRouteIds = [],
  onToggleArenaRoute,
  suggestions,
  appDecided = false,
  suggestionsLoading = false,
  onRefreshSuggestions,
  onOpenProjectSettings,
  runs = [],
  activeRunId,
  onSelectRun,
  onCreateCheckpoint,
  onOpenFiles,
  onOpenAgents,
  onOpenTeamsRoute,
  projectFiles = [],
  projectMemories = [],
  onSlashAction,
  attachments = [],
  onChangeAttachments,
  onAttachmentError,
  arcadeOpen: controlledArcadeOpen,
  onToggleArcade,
}: ChatComposerProps) {
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const [localArcadeOpen, setLocalArcadeOpen] = useState(false);
  const arcadeOpen = controlledArcadeOpen !== undefined ? controlledArcadeOpen : localArcadeOpen;
  const toggleArcade = onToggleArcade ?? (() => setLocalArcadeOpen((v) => !v));
  const [showSuggestions, setShowSuggestions] = useState(true);
  const [cursorPos, setCursorPos] = useState(0);
  const [paletteIdx, setPaletteIdx] = useState(0);
  const [chatModelSearch, setChatModelSearch] = useState('');
  const [chatModelCap, setChatModelCap] = useState<'all' | 'free' | 'reasoning' | 'vision' | 'tools'>('all');
  const [autoAssembling, setAutoAssembling] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const scrollStripRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    }
    function handleKey(e: globalThis.KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpenMenu(null);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, []);

  const selectedTeam = teams.find((t) => t.id === activeTeamId) ?? teams[0] ?? null;
  const teamLabel = selectedTeam ? selectedTeam.name : 'Build Squad';
  const activeCatalogModels = availableModels.filter((m) => m.available);
  const selectedChatModel =
    activeCatalogModels.find((m) => m.routeId === selectedChatRouteId) ??
    availableModels.find((m) => m.routeId === selectedChatRouteId) ??
    activeCatalogModels[0] ??
    null;
  const filteredChatModels = activeCatalogModels.filter((m) => {
    const q = chatModelSearch.trim().toLowerCase();
    const matchesSearch =
      !q ||
      m.displayName.toLowerCase().includes(q) ||
      sanitizeConnectionLabel(m.connectionLabel, m.providerId).toLowerCase().includes(q) ||
      m.developer.toLowerCase().includes(q) ||
      m.providerModelId.toLowerCase().includes(q);
    if (!matchesSearch) return false;
    if (chatModelCap === 'free') return m.pricingCategory === 'free';
    if (chatModelCap === 'reasoning') return m.capabilities.reasoning;
    if (chatModelCap === 'vision') return m.capabilities.vision;
    if (chatModelCap === 'tools') return m.capabilities.tools;
    return true;
  });
  const arenaBlocked = mode === 'arena' && arenaRouteIds.length < 2;

  async function handleAutoAssemble() {
    if (autoAssembling) return;
    setAutoAssembling(true);
    try {
      const data = await apiFetch<{ teamId?: string }>('/api/teams/auto-assemble', {
        method: 'POST',
        body: JSON.stringify({ crossModelAdversarial: true }),
      });
      await onRefreshTeams?.();
      if (data.teamId) onChangeActiveTeam(data.teamId);
    } catch {
      // Errors surfaced via parent notifications if applicable
    } finally {
      setAutoAssembling(false);
    }
  }

  // Detect active @mention or leading /command near cursor
  const textBeforeCursor = draftPrompt.slice(0, cursorPos || draftPrompt.length);
  const atMatch = textBeforeCursor.match(/(?:^|\s)@([A-Za-z0-9_./:-]*)$/);
  const slashMatch = draftPrompt.match(/^\/([a-z]*)$/i);

  const mentionCandidates: MentionCandidate[] = atMatch
    ? extractMentionCandidates(projectFiles, projectMemories, atMatch[1], 8)
    : [];
  const slashCandidates = slashMatch
    ? SLASH_COMMANDS.filter((c) => c.cmd.slice(1).startsWith(slashMatch[1].toLowerCase()))
    : [];

  const activePaletteKind = atMatch && mentionCandidates.length > 0 ? 'mention' : slashMatch && slashCandidates.length > 0 ? 'slash' : null;

  function insertMention(candidate: MentionCandidate) {
    if (!atMatch) return;
    const endPos = cursorPos || draftPrompt.length;
    const tokenStart = endPos - atMatch[1].length - 1;
    const nextText = `${draftPrompt.slice(0, tokenStart)}${candidate.insertText} ${draftPrompt.slice(endPos)}`;
    onChangeDraftPrompt(nextText);
    setPaletteIdx(0);
    setTimeout(() => {
      const nextPos = tokenStart + candidate.insertText.length + 1;
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(nextPos, nextPos);
      setCursorPos(nextPos);
    }, 0);
  }

  function applySlashCommand(item: (typeof SLASH_COMMANDS)[number]) {
    onChangeDraftPrompt('');
    setPaletteIdx(0);
    if (item.kind === 'mode') {
      onChangeMode(item.target);
    } else {
      onSlashAction?.(item.target);
    }
    textareaRef.current?.focus();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (activePaletteKind === 'mention') {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setPaletteIdx((i) => (i + 1) % mentionCandidates.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setPaletteIdx((i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length);
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault();
        insertMention(mentionCandidates[paletteIdx % mentionCandidates.length]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setCursorPos(0);
        return;
      }
    }

    if (activePaletteKind === 'slash') {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setPaletteIdx((i) => (i + 1) % slashCandidates.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setPaletteIdx((i) => (i - 1 + slashCandidates.length) % slashCandidates.length);
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault();
        applySlashCommand(slashCandidates[paletteIdx % slashCandidates.length]);
        return;
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if ((draftPrompt.trim() || attachments.length > 0) && !dispatching && !isRunning && !arenaBlocked) {
        formRef.current?.requestSubmit();
      }
    }
  }

  async function handleFilesChosen(files: FileList | File[]) {
    if (!onChangeAttachments) return;
    const result = await processImageFilesForComposer(files, attachments);
    onAttachmentError?.(result.error);
    if (!result.error) {
      onChangeAttachments(result.attachments);
    }
  }

  async function handlePaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    if (!onChangeAttachments || !e.clipboardData?.files?.length) return;
    const imgFiles = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'));
    if (imgFiles.length === 0) return;
    e.preventDefault();
    await handleFilesChosen(imgFiles);
  }

  function triggerMentionInsert() {
    const needsSpace = draftPrompt.length > 0 && !/\s$/.test(draftPrompt);
    const next = `${draftPrompt}${needsSpace ? ' ' : ''}@`;
    onChangeDraftPrompt(next);
    setPaletteIdx(0);
    setTimeout(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(next.length, next.length);
      setCursorPos(next.length);
    }, 0);
  }

  function scrollSuggestionsRight() {
    if (!scrollStripRef.current) return;
    scrollStripRef.current.scrollBy({ left: 180, behavior: 'smooth' });
  }

  const canShowAiSuggestions = appDecided && showSuggestions && !draftPrompt.trim() && mode !== 'arena' && !isRunning;

  return (
    <div ref={containerRef} className="shrink-0 px-3 sm:px-5 pb-3 pt-2 bg-slate-50 dark:bg-[#0B1120] space-y-2.5">
      {actionError && (
        <div
          role="alert"
          className="px-3 py-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl flex items-center justify-between gap-2"
        >
          <span>{actionError}</span>
          {onOpenTeamsRoute && actionError.toLowerCase().includes('team') && (
            <button
              type="button"
              onClick={onOpenTeamsRoute}
              className="shrink-0 font-medium underline hover:no-underline"
            >
              Configure team
            </button>
          )}
        </div>
      )}

      {/* AI-Generated Contextual Suggestions — strictly gated on decided app scope */}
      {canShowAiSuggestions && suggestions.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between px-0.5">
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
              <Lightbulb className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <span>AI Suggestions</span>
            </div>
            <div className="flex items-center gap-2">
              {onRefreshSuggestions && (
                <button
                  type="button"
                  onClick={onRefreshSuggestions}
                  disabled={suggestionsLoading}
                  className="text-[11px] text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 px-2 py-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-40"
                  aria-label="Refresh AI suggestions"
                >
                  {suggestionsLoading ? 'Refreshing...' : 'Refresh'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowSuggestions(false)}
                className="text-[11px] text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 px-2 py-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                aria-label="Hide suggestions"
              >
                Hide
              </button>
            </div>
          </div>

          <div className="relative flex items-center gap-1">
            <div className="relative flex-1 min-w-0">
              <div
                ref={scrollStripRef}
                className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5 pr-6"
              >
                {suggestions.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => onChangeDraftPrompt(s.prompt)}
                    className="shrink-0 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-500/60 dark:hover:border-blue-400/60 rounded-xl whitespace-nowrap transition-colors min-h-[38px]"
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-slate-50 dark:from-[#0B1120] to-transparent"
              />
            </div>
            <button
              type="button"
              onClick={scrollSuggestionsRight}
              aria-label="Scroll suggestions"
              className="shrink-0 p-2 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {canShowAiSuggestions && suggestions.length === 0 && suggestionsLoading && (
        <div className="flex items-center gap-1.5 px-1 text-[11px] text-slate-500 dark:text-slate-400">
          <Lightbulb className="w-3 h-3 text-blue-600 dark:text-blue-400" aria-hidden="true" />
          <span>Generating tailored next steps...</span>
        </div>
      )}

      {/* Composer Card */}
      <form
        ref={formRef}
        onSubmit={onSubmit}
        className="relative bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm focus-within:border-slate-400 dark:focus-within:border-slate-600 focus-within:ring-2 focus-within:ring-blue-500/15 transition-all"
      >
        <RelayArcadeOverlay open={arcadeOpen} onClose={toggleArcade} />
        {/* Top Mode Strip: Always Visible & Non-Overlapping Across Mobile and Desktop */}
        <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-950/50 rounded-t-2xl flex items-center justify-between gap-2">
          <div
            role="group"
            aria-label="Composer mode"
            className="inline-flex items-center p-0.5 bg-slate-200/70 dark:bg-slate-800/80 rounded-lg shrink-0"
          >
            {(
              [
                ['build', 'Build'],
                ['plan', 'Plan'],
                ['chat', 'Ask'],
                ['arena', 'Compare'],
              ] as const
            ).map(([m, label]) => {
              const active = mode === m;
              return (
                <button
                  key={m}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChangeMode(m)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-semibold shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                mode === 'chat'
                  ? 'bg-emerald-500'
                  : mode === 'arena'
                  ? 'bg-amber-500'
                  : 'bg-indigo-500'
              }`}
              aria-hidden="true"
            />
            <span className="truncate">
              {mode === 'chat'
                ? 'Single-model Q&A'
                : mode === 'plan'
                ? 'Architecture plan'
                : mode === 'arena'
                ? 'Side-by-side compare'
                : 'Multi-agent squad'}
            </span>
          </span>
        </div>
        {/* Quick Actions Menu */}
        {openMenu === 'plus' && (
          <div
            role="menu"
            aria-label="Quick workspace actions"
            className="absolute left-2 bottom-full mb-2 z-30 w-56 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg p-1.5 space-y-0.5 text-xs"
          >
            {onOpenProjectSettings && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onOpenProjectSettings();
                  setOpenMenu(null);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-left text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Settings className="w-4 h-4 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                <span>Project settings</span>
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onCreateCheckpoint();
                setOpenMenu(null);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-left text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <BookmarkPlus className="w-4 h-4 text-slate-500 dark:text-slate-400" aria-hidden="true" />
              <span>Save restore point</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onOpenFiles();
                setOpenMenu(null);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-left text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <FolderTree className="w-4 h-4 text-slate-500 dark:text-slate-400" aria-hidden="true" />
              <span>Browse code files</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onOpenAgents();
                setOpenMenu(null);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-left text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Users className="w-4 h-4 text-slate-500 dark:text-slate-400" aria-hidden="true" />
              <span>Agent progress</span>
            </button>
            {appDecided && onRefreshSuggestions && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setShowSuggestions(true);
                  onRefreshSuggestions();
                  setOpenMenu(null);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-left text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <RefreshCw className="w-4 h-4 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                <span>Refresh AI suggestions</span>
              </button>
            )}
          </div>
        )}

        {/* Build / Plan Mode: Multi-Agent Engineering Squad Assembly Popover */}
        {openMenu === 'team' && (mode === 'build' || mode === 'plan') && (
          <div
            role="dialog"
            aria-label="Assemble build squad"
            className="absolute left-2 bottom-full mb-2 z-40 w-[460px] max-w-[calc(100vw-2rem)] max-h-[75vh] overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xl p-3.5 text-xs"
          >
            <TeamAssemblyPanel
              compact
              teams={teams}
              activeTeamId={activeTeamId}
              onChangeActiveTeam={(id) => onChangeActiveTeam(id)}
              modelPool={availableModels}
              roles={roles}
              maxConcurrency={maxConcurrency}
              onChangeMaxConcurrency={onChangeMaxConcurrency}
              executionDiscipline={executionDiscipline}
              onChangeExecutionDiscipline={onChangeExecutionDiscipline}
              onAutoAssemble={onRefreshTeams ? handleAutoAssemble : undefined}
              autoAssembling={autoAssembling}
              onOpenTeamsStudio={
                onOpenTeamsRoute
                  ? () => {
                      setOpenMenu(null);
                      onOpenTeamsRoute();
                    }
                  : undefined
              }
            />
          </div>
        )}

        {/* Ask / Chat Mode: Single-Model Search & Filter Popover */}
        {openMenu === 'chatModel' && mode === 'chat' && (
          <div
            role="dialog"
            aria-label="Select single chat model"
            className="absolute left-2 bottom-full mb-2 z-40 w-80 max-w-[calc(100vw-2rem)] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl overflow-hidden text-xs"
          >
            <div className="p-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  Single Chat Model
                </span>
                <span className="inline-flex items-center gap-1 text-[10px] text-slate-500 dark:text-slate-400 font-medium">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                  1-to-1 Q&amp;A
                </span>
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" aria-hidden="true" />
                <input
                  type="text"
                  value={chatModelSearch}
                  onChange={(e) => setChatModelSearch(e.target.value)}
                  placeholder="Search model or provider..."
                  autoFocus
                  className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-slate-400 dark:focus:border-slate-500"
                />
              </div>
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                {(
                  [
                    ['all', 'All'],
                    ['free', 'Free'],
                    ['reasoning', 'Reasoning'],
                    ['vision', 'Vision'],
                    ['tools', 'Tools'],
                  ] as const
                ).map(([capId, label]) => (
                  <button
                    key={capId}
                    type="button"
                    onClick={() => setChatModelCap(capId)}
                    className={`px-2 py-0.5 rounded border text-[10px] font-medium whitespace-nowrap transition-colors ${
                      chatModelCap === capId
                        ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                        : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 p-1">
              {filteredChatModels.length === 0 ? (
                <div className="py-6 text-center text-slate-500 dark:text-slate-400 text-xs">
                  No active models match your filter.
                </div>
              ) : (
                filteredChatModels.map((m) => {
                  const selected = selectedChatModel?.routeId === m.routeId;
                  return (
                    <button
                      key={m.routeId}
                      type="button"
                      onClick={() => {
                        onChangeSelectedChatRouteId?.(m.routeId);
                        setOpenMenu(null);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left transition-colors ${
                        selected
                          ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-medium'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{m.displayName}</div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                          {sanitizeConnectionLabel(m.connectionLabel, m.providerId)}
                          {m.pricingCategory === 'free' ? ' · Free' : ''}
                        </div>
                      </div>
                      {selected && <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}

        {openMenu === 'options' && (
          <div
            role="dialog"
            aria-label="Run configuration options"
            className="absolute right-2 bottom-full mb-2 z-30 w-72 max-w-[calc(100vw-2rem)] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg p-3 space-y-3 text-xs"
          >
            <div>
              <label htmlFor="composer-perm-select" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                Approval mode
              </label>
              <select
                id="composer-perm-select"
                aria-label="Permission mode"
                value={permissionMode}
                onChange={(e) => onChangePermissionMode(e.target.value as PermissionMode)}
                className="w-full px-2.5 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 dark:focus:border-blue-400"
              >
                <option value="bounded_auto">Automatic (recommended)</option>
                <option value="approval_required">Ask before changes</option>
                <option value="plan_readonly">Plan only (read-only)</option>
              </select>
            </div>

            {mode !== 'chat' && (
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="composer-workers-input" className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  Parallel workers
                </label>
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Decrease workers"
                    onClick={() => onChangeMaxConcurrency(Math.max(1, maxConcurrency - 1))}
                    className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                  >
                    −
                  </button>
                  <input
                    id="composer-workers-input"
                    aria-label="Workers"
                    type="number"
                    min={1}
                    max={12}
                    value={maxConcurrency}
                    onChange={(e) => onChangeMaxConcurrency(Math.min(12, Math.max(1, Number(e.target.value) || 1)))}
                    className="w-12 py-1.5 text-center tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                  <button
                    type="button"
                    aria-label="Increase workers"
                    onClick={() => onChangeMaxConcurrency(Math.min(12, maxConcurrency + 1))}
                    className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                  >
                    +
                  </button>
                </div>
              </div>
            )}

            {onChangeExecutionDiscipline && mode !== 'chat' && (
              <div className="pt-1 border-t border-slate-200 dark:border-slate-800">
                <label htmlFor="composer-discipline-select" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Build approach
                </label>
                <select
                  id="composer-discipline-select"
                  aria-label="Prompt and reasoning mode"
                  value={executionDiscipline}
                  onChange={(e) => onChangeExecutionDiscipline(e.target.value as ExecutionDiscipline)}
                  className="w-full px-2.5 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                >
                  <option value="both">Balanced (Recommended)</option>
                  <option value="strict_adhesion">Follow prompt strictly</option>
                  <option value="ai_reasoning">Plan architecture first</option>
                </select>
              </div>
            )}

            {onChangeContinuousRunRecovery && (
              <label className="flex items-start gap-2 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer pt-1 border-t border-slate-200 dark:border-slate-800">
                <input
                  type="checkbox"
                  checked={continuousRunRecovery}
                  onChange={(e) => onChangeContinuousRunRecovery(e.target.checked)}
                  className="mt-0.5 accent-blue-600 dark:accent-blue-400"
                />
                <span>
                  <span className="font-medium text-slate-900 dark:text-slate-100 block">
                    Continue until finished
                  </span>
                  <span className="text-slate-500 dark:text-slate-400">
                    Salvage progress, wait through temporary rate limits, and auto-resume from checkpoints.
                  </span>
                </span>
              </label>
            )}

            {onChangeCrossModelAdversarial && mode !== 'chat' && (
              <label className="flex items-start gap-2 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer pt-1 border-t border-slate-200 dark:border-slate-800">
                <input
                  type="checkbox"
                  checked={crossModelAdversarial}
                  onChange={(e) => onChangeCrossModelAdversarial(e.target.checked)}
                  className="mt-0.5 accent-blue-600 dark:accent-blue-400"
                />
                <span>
                  <span className="font-medium text-slate-900 dark:text-slate-100 block">
                    Cross-model adversarial QA
                  </span>
                  <span className="text-slate-500 dark:text-slate-400">
                    Prefer a different model/provider to review code written by another model.
                  </span>
                </span>
              </label>
            )}

            {runs.length > 0 && onSelectRun && (
              <div className="pt-1 border-t border-slate-200 dark:border-slate-800">
                <label htmlFor="composer-run-select" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Active run
                </label>
                <select
                  id="composer-run-select"
                  aria-label="Select run"
                  value={activeRunId ?? ''}
                  onChange={(e) => {
                    onSelectRun(e.target.value);
                    setOpenMenu(null);
                  }}
                  className="w-full px-2.5 py-2 font-mono text-[11px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                >
                  {runs.map((r) => (
                    <option key={String(r.id)} value={String(r.id)}>
                      {String(r.id).slice(0, 14)} · {String(r.status)}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}

        {openMenu === 'engineMode' && (mode === 'build' || mode === 'plan') && (
          <div
            role="dialog"
            aria-label="Engine Mode Settings"
            className="absolute left-2 bottom-full mb-2 z-40 w-72 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xl p-3.5 space-y-3 text-xs"
          >
            <div className="flex items-center justify-between gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-xl">
              <button
                type="button"
                onClick={() => {
                  onChangeMaxConcurrency(2);
                  onChangeMode('build');
                  setOpenMenu(null);
                }}
                className={`flex-1 py-1.5 text-xs font-medium rounded-lg text-center transition-colors ${
                  maxConcurrency < 6 && mode !== 'plan'
                    ? 'bg-white dark:bg-slate-800 text-blue-700 dark:text-blue-300 font-semibold shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Default
              </button>
              <button
                type="button"
                onClick={() => {
                  onChangeMode('plan');
                  setOpenMenu(null);
                }}
                className={`flex-1 py-1.5 text-xs font-medium rounded-lg text-center transition-colors ${
                  mode === 'plan'
                    ? 'bg-white dark:bg-slate-800 text-blue-700 dark:text-blue-300 font-semibold shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Plan
              </button>
              <button
                type="button"
                onClick={() => {
                  onChangeMaxConcurrency(12);
                  onChangeMode('build');
                  setOpenMenu(null);
                }}
                className={`flex-1 py-1.5 text-xs font-medium rounded-lg text-center transition-colors ${
                  maxConcurrency >= 8
                    ? 'bg-white dark:bg-slate-800 text-blue-700 dark:text-blue-300 font-semibold shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Max
              </button>
            </div>

            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-[11px] font-medium text-slate-700 dark:text-slate-200">
                <span>Parallel workers</span>
                <span className="tabular-nums text-blue-600 dark:text-blue-400">{maxConcurrency}x</span>
              </div>
              <div className="relative h-4 flex items-center">
                <div className="w-full h-2 rounded-full bg-gradient-to-r from-blue-500 via-indigo-500 to-emerald-500 opacity-85" />
                <input
                  type="range"
                  min={1}
                  max={12}
                  value={maxConcurrency}
                  onChange={(e) => onChangeMaxConcurrency(Number(e.target.value) || 4)}
                  aria-label="Max concurrency slider"
                  className="absolute inset-0 w-full opacity-0 cursor-pointer"
                />
              </div>
              <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
                <span>Standard</span>
                <span>Balanced</span>
                <span>Max Parallelism</span>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                {maxConcurrency >= 8 ? 'Max mode' : mode === 'plan' ? 'Plan mode' : 'Default mode'}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {maxConcurrency >= 8
                  ? 'Work longer for better results with deep parallel reasoning agents.'
                  : mode === 'plan'
                  ? 'Propose comprehensive architecture task graphs before editing files.'
                  : 'Balanced execution speed and automated verification.'}
              </div>
            </div>
          </div>
        )}

        {/* Arena Model Selector Strip */}
        {mode === 'arena' && (
          <div className="px-3.5 pt-3 pb-2 border-b border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                <Swords className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                <span>Arena Competitors ({arenaRouteIds.length}/3 selected · min 2)</span>
              </span>
            </div>
            {activeCatalogModels.length < 2 ? (
              <div className="text-xs text-amber-700 dark:text-amber-400">
                Connect at least 2 active model routes to run side-by-side Arena comparisons.
              </div>
            ) : (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                {activeCatalogModels.slice(0, 12).map((m) => {
                  const selected = arenaRouteIds.includes(m.routeId);
                  return (
                    <button
                      key={m.routeId}
                      type="button"
                      disabled={!selected && arenaRouteIds.length >= 3}
                      onClick={() => onToggleArenaRoute?.(m.routeId)}
                      className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-lg border transition-colors whitespace-nowrap disabled:opacity-40 ${
                        selected
                          ? 'bg-blue-600 text-white border-blue-600 dark:bg-blue-500 dark:border-blue-500'
                          : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-blue-400'
                      }`}
                    >
                      {selected && <Check className="w-3 h-3 shrink-0" aria-hidden="true" />}
                      <span className="max-w-[160px] truncate">{m.displayName}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* @ Context Mentions & / Slash Commands Autocomplete Palette */}
        {activePaletteKind === 'mention' && (
          <div
            role="listbox"
            aria-label="Context mention suggestions"
            className="absolute left-3 right-3 bottom-full mb-2 z-30 max-h-60 overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg p-1.5 space-y-0.5 text-xs"
          >
            <div className="px-2.5 py-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Attach File, Symbol, or Memory (Tab / Enter)
            </div>
            {mentionCandidates.map((c, idx) => {
              const active = idx === paletteIdx % mentionCandidates.length;
              const Icon = c.kind === 'file' ? FileCode2 : c.kind === 'symbol' ? Code2 : Database;
              return (
                <button
                  key={c.insertText}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onMouseDown={(ev) => {
                    ev.preventDefault();
                    insertMention(c);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left ${
                    active
                      ? 'bg-blue-600 text-white dark:bg-blue-500'
                      : 'text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <Icon className="w-3.5 h-3.5 shrink-0 opacity-85" aria-hidden="true" />
                    <span className="font-mono truncate">{c.label}</span>
                  </span>
                  <span className={`text-[11px] truncate max-w-[160px] ${active ? 'opacity-80' : 'text-slate-500 dark:text-slate-400'}`}>
                    {c.detail}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {activePaletteKind === 'slash' && (
          <div
            role="listbox"
            aria-label="Slash commands"
            className="absolute left-3 right-3 bottom-full mb-2 z-30 max-h-60 overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg p-1.5 space-y-0.5 text-xs"
          >
            <div className="px-2.5 py-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Commands
            </div>
            {slashCandidates.map((cmd, idx) => {
              const active = idx === paletteIdx % slashCandidates.length;
              return (
                <button
                  key={cmd.cmd}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onMouseDown={(ev) => {
                    ev.preventDefault();
                    applySlashCommand(cmd);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left ${
                    active
                      ? 'bg-blue-600 text-white dark:bg-blue-500'
                      : 'text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="font-mono font-medium">{cmd.label}</span>
                  <span className={`text-[11px] truncate ${active ? 'opacity-80' : 'text-slate-500 dark:text-slate-400'}`}>
                    {cmd.detail}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {attachments.length > 0 && (
          <div className="px-3.5 pt-3 flex flex-wrap gap-2">
            {attachments.map((att) => (
              <div
                key={att.id}
                className="flex items-center gap-2 pr-1.5 pl-1.5 py-1 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg max-w-[220px]"
              >
                <img
                  src={`data:${att.mimeType};base64,${att.base64Data}`}
                  alt={att.name}
                  className="w-8 h-8 rounded object-cover shrink-0 border border-slate-200 dark:border-slate-800"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-medium text-slate-900 dark:text-slate-100 truncate">{att.name}</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">{formatAttachmentBytes(att.sizeBytes)}</div>
                </div>
                <button
                  type="button"
                  aria-label={`Remove ${att.name}`}
                  onClick={() => onChangeAttachments?.(attachments.filter((x) => x.id !== att.id))}
                  className="inline-flex items-center justify-center w-7 h-7 text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        )}

        <textarea
          ref={textareaRef}
          rows={2}
          value={draftPrompt}
          onChange={(e) => {
            onChangeDraftPrompt(e.target.value);
            setCursorPos(e.target.selectionStart ?? e.target.value.length);
            setPaletteIdx(0);
          }}
          onSelect={(e) => setCursorPos(e.currentTarget.selectionStart ?? 0)}
          onPaste={(e) => void handlePaste(e)}
          onKeyDown={handleKeyDown}
          placeholder={
            mode === 'chat'
              ? 'Ask a single model about this codebase, paste a screenshot, use @file...'
              : mode === 'plan'
              ? 'Describe a feature for your squad to architect and plan (@file supported)...'
              : mode === 'arena'
              ? 'Prompt 2–3 models side by side to compare diffs, tests, and latency...'
              : 'Describe what your squad should build, paste a screenshot, or type @ or /...'
          }
          aria-label="Message prompt"
          className="w-full px-4 pt-3.5 pb-2 text-sm bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 resize-none focus:outline-none leading-relaxed"
        />

        {/* Clean Non-Overlapping Action Bar */}
        <div className="px-2.5 pb-2.5 pt-1 flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1 min-w-0 flex-1 overflow-hidden">
            <button
              type="button"
              aria-label="Quick actions"
              aria-expanded={openMenu === 'plus'}
              onClick={() => setOpenMenu((m) => (m === 'plus' ? null : 'plus'))}
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              aria-label="Mention file or symbol"
              title="Attach @file or @symbol"
              onClick={triggerMentionInsert}
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
            >
              <AtSign className="w-4 h-4" aria-hidden="true" />
            </button>

            {onChangeAttachments && mode !== 'arena' && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  multiple
                  aria-label="Upload screenshot images"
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
                  aria-label="Attach screenshot or image"
                  title="Attach screenshot (PNG, JPEG, WebP, GIF)"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
                >
                  <ImagePlus className="w-4 h-4" aria-hidden="true" />
                </button>
              </>
            )}

            {/* Mode-Specific Primary Picker: Single Chat Model in Ask Mode vs Multi-Agent Squad + Workers in Build/Plan */}
            {mode === 'chat' ? (
              <button
                type="button"
                aria-label="Select chat model"
                title={
                  selectedChatModel
                    ? `${selectedChatModel.displayName} · ${sanitizeConnectionLabel(selectedChatModel.connectionLabel, selectedChatModel.providerId)}`
                    : 'Select chat model'
                }
                aria-expanded={openMenu === 'chatModel'}
                onClick={() => setOpenMenu((m) => (m === 'chatModel' ? null : 'chatModel'))}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium text-slate-800 dark:text-slate-200 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 rounded-lg min-w-0 shrink max-w-[230px] transition-colors"
              >
                <Cpu className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
                <span className="truncate">{selectedChatModel?.displayName ?? 'Auto model'}</span>
                <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
              </button>
            ) : mode === 'build' || mode === 'plan' ? (
              <>
                <button
                  type="button"
                  aria-label="Assemble build squad"
                  title={teamLabel}
                  aria-expanded={openMenu === 'team'}
                  onClick={() => setOpenMenu((m) => (m === 'team' ? null : 'team'))}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium text-slate-800 dark:text-slate-200 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 rounded-lg min-w-0 shrink max-w-[210px] transition-colors"
                >
                  <GitBranch className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
                  <span className="truncate">{teamLabel}</span>
                  {selectedTeam && (
                    <span className="tabular-nums text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
                      ({selectedTeam.agents.length})
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  aria-label="Engine mode selector"
                  aria-expanded={openMenu === 'engineMode'}
                  onClick={() => setOpenMenu((m) => (m === 'engineMode' ? null : 'engineMode'))}
                  className="inline-flex items-center gap-1 h-8 px-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 rounded-lg transition-colors shrink-0 tabular-nums"
                >
                  <span>{maxConcurrency >= 8 ? `Max ${maxConcurrency}w` : mode === 'plan' ? `Plan ${maxConcurrency}w` : `${maxConcurrency}w`}</span>
                  <ChevronDown className="w-3 h-3 text-slate-400" />
                </button>
              </>
            ) : null}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              aria-label={arcadeOpen ? 'Hide mini-game' : 'Play mini-game'}
              aria-pressed={arcadeOpen}
              title={arcadeOpen ? 'Hide mini-game' : 'Play frosted mini-game'}
              onClick={toggleArcade}
              className={`inline-flex items-center justify-center w-8 h-8 rounded-lg transition-colors ${
                arcadeOpen
                  ? 'bg-blue-600/15 text-blue-700 dark:text-blue-300'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Gamepad2 className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              aria-label="Run options"
              aria-expanded={openMenu === 'options'}
              onClick={() => setOpenMenu((m) => (m === 'options' ? null : 'options'))}
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
            </button>

            {isRunning ? (
              <button
                type="button"
                aria-label="Stop running"
                title="Stop"
                onClick={onStop}
                className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 shrink-0 transition-colors"
              >
                <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="submit"
                aria-label={dispatching ? 'Sending message' : 'Send message'}
                disabled={dispatching || (!draftPrompt.trim() && attachments.length === 0) || arenaBlocked}
                className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 text-white disabled:bg-slate-200 disabled:text-slate-400 dark:disabled:bg-slate-800 dark:disabled:text-slate-600 transition-colors shrink-0"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}

