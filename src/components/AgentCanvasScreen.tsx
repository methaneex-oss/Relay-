import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent,
  type WheelEvent,
} from 'react';
import {
  BookOpen,
  CalendarClock,
  Check,
  Copy,
  HardDrive,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { ProjectSummary } from './DashboardScreen';
import { CanvasNodeCard } from './CanvasNodeCard';
import {
  BRIDGE_ADAPTER_SPECS,
  buildBridgeDaemonCommand,
  type BridgeAdapterId,
  type BridgeWorkerSummary,
} from '../core/agentBridge';
import {
  DEFAULT_FLOW_PROMPT_TEMPLATE,
  clampCanvasZoom,
  computeEdgeBezierPath,
  computeFitViewport,
  type CanvasBoardRecord,
  type CanvasEdgeRecord,
  type CanvasNodeRecord,
  type CanvasScheduleRecord,
  type CanvasViewport,
} from '../core/canvasFlow';
import { CRON_PRESETS } from '../core/scheduler';

interface AgentCanvasScreenProps {
  projects: ProjectSummary[];
  onOpenLocalModels: () => void;
  onOpenSettings: () => void;
}

interface BoardStateResponse {
  board: CanvasBoardRecord;
  nodes: CanvasNodeRecord[];
  edges: CanvasEdgeRecord[];
  schedules: CanvasScheduleRecord[];
  projectRulesPreview: string;
}

interface BridgeStatusResponse {
  workers: BridgeWorkerSummary[];
}

type SidePanel = 'none' | 'bridge' | 'memory' | 'schedules';

export function AgentCanvasScreen({
  projects,
  onOpenLocalModels,
  onOpenSettings,
}: AgentCanvasScreenProps) {
  const [boards, setBoards] = useState<CanvasBoardRecord[]>([]);
  const [activeBoardId, setActiveBoardId] = useState<string>('');
  const [board, setBoard] = useState<CanvasBoardRecord | null>(null);
  const [nodes, setNodes] = useState<CanvasNodeRecord[]>([]);
  const [edges, setEdges] = useState<CanvasEdgeRecord[]>([]);
  const [schedules, setSchedules] = useState<CanvasScheduleRecord[]>([]);
  const [projectRulesPreview, setProjectRulesPreview] = useState('');
  const [workers, setWorkers] = useState<BridgeWorkerSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [viewport, setViewport] = useState<CanvasViewport>({ x: 40, y: 40, zoom: 1 });
  const [sidePanel, setSidePanel] = useState<SidePanel>('none');
  const [connectingFromId, setConnectingFromId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [focusNodeId, setFocusNodeId] = useState<string | null>(null);

  // Add Agent modal
  const [showAddAgent, setShowAddAgent] = useState(false);
  const [newNodeAdapter, setNewNodeAdapter] = useState<BridgeAdapterId>('claude_code');
  const [newNodeTitle, setNewNodeTitle] = useState('');
  const [newNodeBranch, setNewNodeBranch] = useState('');
  const [newNodeModel, setNewNodeModel] = useState('');
  const [newNodeNotes, setNewNodeNotes] = useState('');

  // New Board modal
  const [showNewBoard, setShowNewBoard] = useState(false);
  const [newBoardName, setNewBoardName] = useState('');
  const [newBoardProjectId, setNewBoardProjectId] = useState('');

  // Edge editor state
  const [edgeTemplateDraft, setEdgeTemplateDraft] = useState('');
  const [edgeEnabledDraft, setEdgeEnabledDraft] = useState(true);

  // Memory editor state
  const [memoryDraft, setMemoryDraft] = useState('');
  const [savingMemory, setSavingMemory] = useState(false);

  // Schedule creator state
  const [schedNodeId, setSchedNodeId] = useState('');
  const [schedMode, setSchedMode] = useState<'once' | 'recurring'>('once');
  const [schedRunAt, setSchedRunAt] = useState('');
  const [schedCron, setSchedCron] = useState('0 9 * * *');
  const [schedPrompt, setSchedPrompt] = useState('');

  // Focus view prompt
  const [focusPrompt, setFocusPrompt] = useState('');
  const [focusSending, setFocusSending] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const viewportSaveTimer = useRef<number | null>(null);
  const dragRef = useRef<
    | { kind: 'pan'; startX: number; startY: number; originX: number; originY: number }
    | { kind: 'node'; nodeId: string; startX: number; startY: number; originX: number; originY: number }
    | null
  >(null);

  const onlineWorkers = useMemo(
    () => workers.filter((w) => w.status === 'online'),
    [workers]
  );

  const daemonCommand = useMemo(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
    return buildBridgeDaemonCommand({ origin, worktree: true });
  }, []);

  const persistViewport = useCallback(
    (boardId: string, next: CanvasViewport) => {
      if (!boardId) return;
      if (viewportSaveTimer.current) window.clearTimeout(viewportSaveTimer.current);
      viewportSaveTimer.current = window.setTimeout(() => {
        void apiFetch(`/api/bridge/boards/${encodeURIComponent(boardId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ viewport: next }),
        }).catch(() => {});
      }, 380);
    },
    []
  );

  const loadBoards = useCallback(async () => {
    const res = await apiFetch<{ boards: CanvasBoardRecord[] }>('/api/bridge/boards');
    const list = res.boards ?? [];
    setBoards(list);
    setActiveBoardId((prev) => {
      if (prev && list.some((b) => b.id === prev)) return prev;
      return list[0]?.id || '';
    });
    return list;
  }, []);

  const loadBoardState = useCallback(async (boardId: string, hydrateViewport = false) => {
    if (!boardId) return;
    const state = await apiFetch<BoardStateResponse>(`/api/bridge/boards/${encodeURIComponent(boardId)}`);
    setBoard(state.board);
    setNodes(state.nodes ?? []);
    setEdges(state.edges ?? []);
    setSchedules(state.schedules ?? []);
    setProjectRulesPreview(state.projectRulesPreview || '');
    if (hydrateViewport) {
      setViewport(state.board.viewport);
      setMemoryDraft(state.board.memoryMarkdown || '');
    }
    if (state.nodes.length > 0) {
      setSchedNodeId((prev) => (prev && state.nodes.some((n) => n.id === prev) ? prev : state.nodes[0].id));
    }
  }, []);

  const loadWorkers = useCallback(async () => {
    const status = await apiFetch<BridgeStatusResponse>('/api/bridge/status');
    setWorkers(status.workers ?? []);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        setLoading(true);
        const [list] = await Promise.all([loadBoards(), loadWorkers()]);
        if (!active) return;
        if (list[0]) {
          await loadBoardState(list[0].id, true);
        }
        setError(null);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load canvas workspace.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadBoards, loadBoardState, loadWorkers]);

  useEffect(() => {
    if (!activeBoardId) return;
    const timer = window.setInterval(() => {
      void loadBoardState(activeBoardId, false).catch(() => {});
      void loadWorkers().catch(() => {});
    }, 3000);
    return () => window.clearInterval(timer);
  }, [activeBoardId, loadBoardState, loadWorkers]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const focusedNode = useMemo(
    () => nodes.find((n) => n.id === focusNodeId) ?? null,
    [nodes, focusNodeId]
  );

  const selectedEdge = useMemo(
    () => edges.find((e) => e.id === selectedEdgeId) ?? null,
    [edges, selectedEdgeId]
  );

  const nodeMap = useMemo(() => {
    const map = new Map<string, CanvasNodeRecord>();
    for (const n of nodes) map.set(n.id, n);
    return map;
  }, [nodes]);

  function handleSelectBoard(boardId: string) {
    setActiveBoardId(boardId);
    setFocusNodeId(null);
    setSelectedEdgeId(null);
    setConnectingFromId(null);
    void loadBoardState(boardId, true);
  }

  function handleZoom(delta: number) {
    setViewport((prev) => {
      const next = { ...prev, zoom: clampCanvasZoom(prev.zoom + delta) };
      persistViewport(activeBoardId, next);
      return next;
    });
  }

  function handleFitView() {
    const rect = canvasRef.current?.getBoundingClientRect();
    const next = computeFitViewport(nodes, rect?.width || 1100, rect?.height || 620);
    setViewport(next);
    persistViewport(activeBoardId, next);
  }

  function handleCanvasPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget && !(e.target as HTMLElement).dataset.canvasSurface) return;
    setConnectingFromId(null);
    dragRef.current = {
      kind: 'pan',
      startX: e.clientX,
      startY: e.clientY,
      originX: viewport.x,
      originY: viewport.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function handleStartNodeDrag(e: PointerEvent<HTMLButtonElement>, node: CanvasNodeRecord) {
    e.stopPropagation();
    dragRef.current = {
      kind: 'node',
      nodeId: node.id,
      startX: e.clientX,
      startY: e.clientY,
      originX: node.posX,
      originY: node.posY,
    };
    canvasRef.current?.setPointerCapture(e.pointerId);
  }

  function handleCanvasPointerMove(e: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (drag.kind === 'pan') {
      setViewport((prev) => ({
        ...prev,
        x: Math.round(drag.originX + dx),
        y: Math.round(drag.originY + dy),
      }));
      return;
    }
    const worldDx = dx / viewport.zoom;
    const worldDy = dy / viewport.zoom;
    setNodes((prev) =>
      prev.map((n) =>
        n.id === drag.nodeId
          ? { ...n, posX: Math.round(drag.originX + worldDx), posY: Math.round(drag.originY + worldDy) }
          : n
      )
    );
  }

  function handleCanvasPointerUp() {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    if (drag.kind === 'pan') {
      persistViewport(activeBoardId, viewport);
      return;
    }
    const moved = nodes.find((n) => n.id === drag.nodeId);
    if (moved) {
      void apiFetch(`/api/bridge/nodes/${encodeURIComponent(moved.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ posX: moved.posX, posY: moved.posY }),
      }).catch(() => {});
    }
  }

  function handleCanvasWheel(e: WheelEvent<HTMLDivElement>) {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      handleZoom(e.deltaY < 0 ? 0.1 : -0.1);
    }
  }

  async function handleCreateBoard(e: FormEvent) {
    e.preventDefault();
    if (!newBoardName.trim()) return;
    try {
      const res = await apiFetch<{ board: CanvasBoardRecord }>('/api/bridge/boards', {
        method: 'POST',
        body: JSON.stringify({
          name: newBoardName.trim(),
          projectId: newBoardProjectId || null,
        }),
      });
      setShowNewBoard(false);
      setNewBoardName('');
      setNewBoardProjectId('');
      await loadBoards();
      setActiveBoardId(res.board.id);
      await loadBoardState(res.board.id, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create board.');
    }
  }

  async function handleAddAgent(e: FormEvent) {
    e.preventDefault();
    if (!activeBoardId) return;
    try {
      const spec = BRIDGE_ADAPTER_SPECS.find((s) => s.id === newNodeAdapter);
      await apiFetch(`/api/bridge/boards/${encodeURIComponent(activeBoardId)}/nodes`, {
        method: 'POST',
        body: JSON.stringify({
          adapterId: newNodeAdapter,
          title: newNodeTitle.trim() || spec?.shortLabel || newNodeAdapter,
          branchName: newNodeBranch.trim() || undefined,
          modelName: newNodeModel.trim() || undefined,
          systemNotes: newNodeNotes.trim() || undefined,
        }),
      });
      setShowAddAgent(false);
      setNewNodeTitle('');
      setNewNodeBranch('');
      setNewNodeModel('');
      setNewNodeNotes('');
      await loadBoardState(activeBoardId, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add agent node.');
    }
  }

  async function handleDeleteNode(nodeId: string) {
    try {
      await apiFetch(`/api/bridge/nodes/${encodeURIComponent(nodeId)}`, { method: 'DELETE' });
      if (focusNodeId === nodeId) setFocusNodeId(null);
      if (connectingFromId === nodeId) setConnectingFromId(null);
      await loadBoardState(activeBoardId, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete agent node.');
    }
  }

  async function handleCompleteConnect(targetNodeId: string) {
    const sourceNodeId = connectingFromId;
    setConnectingFromId(null);
    if (!sourceNodeId || sourceNodeId === targetNodeId || !activeBoardId) return;
    try {
      await apiFetch(`/api/bridge/boards/${encodeURIComponent(activeBoardId)}/edges`, {
        method: 'POST',
        body: JSON.stringify({ sourceNodeId, targetNodeId }),
      });
      setNotice('Flow arrow connected. Finished turns will auto-forward downstream.');
      await loadBoardState(activeBoardId, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not connect flow arrow.');
    }
  }

  async function handleSaveEdge(e: FormEvent) {
    e.preventDefault();
    if (!selectedEdge) return;
    try {
      await apiFetch(`/api/bridge/edges/${encodeURIComponent(selectedEdge.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ promptTemplate: edgeTemplateDraft, enabled: edgeEnabledDraft }),
      });
      setSelectedEdgeId(null);
      setNotice('Flow arrow saved.');
      await loadBoardState(activeBoardId, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update flow arrow.');
    }
  }

  async function handleDeleteEdge(edgeId: string) {
    try {
      await apiFetch(`/api/bridge/edges/${encodeURIComponent(edgeId)}`, { method: 'DELETE' });
      setSelectedEdgeId(null);
      await loadBoardState(activeBoardId, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove flow arrow.');
    }
  }

  async function handleSendTurn(nodeId: string, prompt: string) {
    setError(null);
    try {
      await apiFetch(`/api/bridge/nodes/${encodeURIComponent(nodeId)}/turns`, {
        method: 'POST',
        body: JSON.stringify({ prompt }),
      });
      await loadBoardState(activeBoardId, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to queue turn.');
    }
  }

  async function handleUndoTurn(nodeId: string) {
    setError(null);
    try {
      const res = await apiFetch<{ revertJob: { id: string } | null }>(
        `/api/bridge/nodes/${encodeURIComponent(nodeId)}/undo`,
        { method: 'POST' }
      );
      setNotice(
        res.revertJob
          ? 'Turn marked reverted and isolated worktree checkpoint rollback queued.'
          : 'Turn marked reverted in persistent session history.'
      );
      await loadBoardState(activeBoardId, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not undo turn.');
    }
  }

  async function handleCancelJob(jobId: string) {
    try {
      await apiFetch(`/api/bridge/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' });
      await loadBoardState(activeBoardId, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not cancel running turn.');
    }
  }

  async function handleSaveMemory(e: FormEvent) {
    e.preventDefault();
    if (!activeBoardId) return;
    setSavingMemory(true);
    try {
      await apiFetch(`/api/bridge/boards/${encodeURIComponent(activeBoardId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ memoryMarkdown: memoryDraft }),
      });
      setNotice('Board memory saved.');
      await loadBoardState(activeBoardId, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save memory.');
    } finally {
      setSavingMemory(false);
    }
  }

  async function handleCreateSchedule(e: FormEvent) {
    e.preventDefault();
    if (!activeBoardId || !schedNodeId) return;
    try {
      await apiFetch(`/api/bridge/boards/${encodeURIComponent(activeBoardId)}/schedules`, {
        method: 'POST',
        body: JSON.stringify({
          nodeId: schedNodeId,
          mode: schedMode,
          prompt: schedPrompt,
          runAt: schedMode === 'once' ? new Date(schedRunAt).toISOString() : undefined,
          cronExpr: schedMode === 'recurring' ? schedCron : undefined,
        }),
      });
      setSchedPrompt('');
      setNotice('Scheduled trigger saved.');
      await loadBoardState(activeBoardId, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create schedule.');
    }
  }

  async function handleToggleSchedule(schedule: CanvasScheduleRecord) {
    try {
      await apiFetch(`/api/bridge/schedules/${encodeURIComponent(schedule.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !schedule.enabled }),
      });
      await loadBoardState(activeBoardId, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not toggle schedule.');
    }
  }

  async function handleDeleteSchedule(scheduleId: string) {
    try {
      await apiFetch(`/api/bridge/schedules/${encodeURIComponent(scheduleId)}`, { method: 'DELETE' });
      await loadBoardState(activeBoardId, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete schedule.');
    }
  }

  async function handleCopyCmd() {
    try {
      await navigator.clipboard.writeText(daemonCommand);
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      // Clipboard blocked
    }
  }

  const incomingCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of edges) {
      map.set(e.targetNodeId, (map.get(e.targetNodeId) ?? 0) + 1);
    }
    return map;
  }, [edges]);

  const outgoingCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of edges) {
      map.set(e.sourceNodeId, (map.get(e.sourceNodeId) ?? 0) + 1);
    }
    return map;
  }, [edges]);

  const scheduleCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of schedules) {
      if (s.enabled) map.set(s.nodeId, (map.get(s.nodeId) ?? 0) + 1);
    }
    return map;
  }, [schedules]);

  return (
    <div className="h-full min-h-[calc(100vh-4rem)] flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Compact single-row workspace toolbar */}
      <header className="px-4 py-2.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <select
            aria-label="Select canvas board"
            value={activeBoardId}
            onChange={(e) => handleSelectBoard(e.target.value)}
            className="text-xs font-medium px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 max-w-[190px] truncate"
          >
            {boards.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setShowNewBoard(true)}
            className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            New board
          </button>
          <span className="hidden xl:inline text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
            {nodes.length} agents · {edges.length} flows
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 max-w-full">
          <button
            type="button"
            onClick={() => setShowAddAgent(true)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Add agent
          </button>

          <div className="hidden md:flex items-center border border-slate-200 dark:border-slate-700 rounded-lg overflow-hidden shrink-0">
            <button
              type="button"
              onClick={() => handleZoom(-0.15)}
              aria-label="Zoom out"
              className="px-2 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Minus className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <span className="px-2 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
              {Math.round(viewport.zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => handleZoom(0.15)}
              aria-label="Zoom in"
              className="px-2 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            onClick={handleFitView}
            className="hidden md:inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
            Fit
          </button>

          <button
            type="button"
            onClick={() => setSidePanel(sidePanel === 'schedules' ? 'none' : 'schedules')}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 ${
              sidePanel === 'schedules'
                ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300'
                : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />
            Schedules
          </button>

          <button
            type="button"
            onClick={() => {
              setMemoryDraft(board?.memoryMarkdown || '');
              setSidePanel(sidePanel === 'memory' ? 'none' : 'memory');
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 ${
              sidePanel === 'memory'
                ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300'
                : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
            Memory
          </button>

          <button
            type="button"
            onClick={() => setSidePanel(sidePanel === 'bridge' ? 'none' : 'bridge')}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 ${
              sidePanel === 'bridge'
                ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300'
                : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {onlineWorkers.length > 0 ? (
              <Wifi className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            ) : (
              <WifiOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            )}
            Bridge ({onlineWorkers.length})
          </button>

          <button
            type="button"
            onClick={() => activeBoardId && void loadBoardState(activeBoardId, false)}
            aria-label="Refresh canvas"
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Inline feedback banners */}
      {connectingFromId && (
        <div className="px-4 py-2 bg-indigo-50 dark:bg-indigo-950/50 border-b border-indigo-200 dark:border-indigo-900/70 flex items-center justify-between text-xs text-indigo-800 dark:text-indigo-200 shrink-0">
          <span>Select a target agent card to connect a directional Flow arrow.</span>
          <button
            type="button"
            onClick={() => setConnectingFromId(null)}
            className="font-medium underline"
          >
            Cancel
          </button>
        </div>
      )}
      {error && (
        <div className="px-4 py-2 bg-red-50 dark:bg-red-950/40 border-b border-red-200 dark:border-red-900/70 flex items-center justify-between text-xs text-red-700 dark:text-red-300 shrink-0">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss error">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {notice && (
        <div className="px-4 py-2 bg-emerald-50 dark:bg-emerald-950/40 border-b border-emerald-200 dark:border-emerald-900/70 text-xs text-emerald-800 dark:text-emerald-200 shrink-0">
          {notice}
        </div>
      )}

      {/* Main workspace body */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        {/* Desktop infinite pan/zoom canvas */}
        <div
          ref={canvasRef}
          data-testid="infinite-agent-canvas"
          data-canvas-surface="true"
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onWheel={handleCanvasWheel}
          className="hidden md:block flex-1 relative overflow-hidden bg-slate-100/70 dark:bg-slate-950 cursor-grab active:cursor-grabbing"
          style={{
            backgroundImage:
              'radial-gradient(circle, rgba(148, 163, 184, 0.35) 1px, transparent 1px)',
            backgroundSize: `${Math.max(16, Math.round(24 * viewport.zoom))}px ${Math.max(16, Math.round(24 * viewport.zoom))}px`,
            backgroundPosition: `${viewport.x}px ${viewport.y}px`,
          }}
        >
          {loading ? (
            <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-500">
              Loading canvas workspace...
            </div>
          ) : nodes.length === 0 ? (
            <div
              data-canvas-surface="true"
              className="absolute inset-0 flex items-center justify-center p-6 pointer-events-none"
            >
              <div className="max-w-md text-center space-y-3 bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-800 rounded-xl p-6 pointer-events-auto shadow-sm">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Build your persistent multi-agent canvas
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  Add Claude Code, Codex CLI, Gemini CLI, llama.cpp, or Ollama nodes. Drag cards anywhere, connect directional Flow arrows to chain finished turns automatically, undo turns inside isolated git worktrees, and schedule delayed or recurring runs.
                </p>
                <div className="flex items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowAddAgent(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    Add first agent
                  </button>
                  <button
                    type="button"
                    onClick={() => setSidePanel('bridge')}
                    className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    Connect local bridge
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div
              style={{
                transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
                transformOrigin: '0 0',
              }}
              className="absolute inset-0"
            >
              {/* Directional Flow Arrows (SVG layer) */}
              <svg
                width="4000"
                height="4000"
                className="absolute left-0 top-0 overflow-visible pointer-events-none"
                aria-hidden="true"
              >
                <defs>
                  <marker
                    id="flow-arrow-head"
                    markerWidth="9"
                    markerHeight="9"
                    refX="7"
                    refY="4.5"
                    orient="auto"
                  >
                    <path d="M 0 0 L 9 4.5 L 0 9 z" className="fill-indigo-500 dark:fill-indigo-400" />
                  </marker>
                  <marker
                    id="flow-arrow-muted"
                    markerWidth="9"
                    markerHeight="9"
                    refX="7"
                    refY="4.5"
                    orient="auto"
                  >
                    <path d="M 0 0 L 9 4.5 L 0 9 z" className="fill-slate-400 dark:fill-slate-600" />
                  </marker>
                </defs>
                {edges.map((edge) => {
                  const src = nodeMap.get(edge.sourceNodeId);
                  const tgt = nodeMap.get(edge.targetNodeId);
                  if (!src || !tgt) return null;
                  const geom = computeEdgeBezierPath(src, tgt);
                  return (
                    <g key={edge.id}>
                      <path
                        d={geom.d}
                        fill="none"
                        strokeWidth={edge.enabled ? 2.25 : 1.75}
                        strokeDasharray={edge.enabled ? undefined : '6 5'}
                        markerEnd={edge.enabled ? 'url(#flow-arrow-head)' : 'url(#flow-arrow-muted)'}
                        className={
                          edge.enabled
                            ? 'stroke-indigo-500 dark:stroke-indigo-400'
                            : 'stroke-slate-400 dark:stroke-slate-600'
                        }
                      />
                    </g>
                  );
                })}
              </svg>

              {/* Clickable midpoint flow controls */}
              {edges.map((edge) => {
                const src = nodeMap.get(edge.sourceNodeId);
                const tgt = nodeMap.get(edge.targetNodeId);
                if (!src || !tgt) return null;
                const geom = computeEdgeBezierPath(src, tgt);
                return (
                  <button
                    key={`handle-${edge.id}`}
                    type="button"
                    style={{
                      position: 'absolute',
                      left: geom.midX - 28,
                      top: geom.midY - 12,
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedEdgeId(edge.id);
                      setEdgeTemplateDraft(edge.promptTemplate);
                      setEdgeEnabledDraft(edge.enabled);
                    }}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-medium border shadow-sm transition-colors ${
                      edge.enabled
                        ? 'bg-white dark:bg-slate-900 border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950'
                        : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-500'
                    }`}
                  >
                    {edge.enabled ? 'Flow' : 'Paused'}
                  </button>
                );
              })}

              {/* Agent Node Cards */}
              {nodes.map((node) => (
                <CanvasNodeCard
                  key={node.id}
                  node={node}
                  isConnectingSource={connectingFromId === node.id}
                  isConnectCandidate={Boolean(connectingFromId && connectingFromId !== node.id)}
                  incomingCount={incomingCounts.get(node.id) ?? 0}
                  outgoingCount={outgoingCounts.get(node.id) ?? 0}
                  scheduledCount={scheduleCounts.get(node.id) ?? 0}
                  onStartDrag={handleStartNodeDrag}
                  onStartConnect={(id) => setConnectingFromId(connectingFromId === id ? null : id)}
                  onCompleteConnect={(targetId) => void handleCompleteConnect(targetId)}
                  onFocus={(id) => setFocusNodeId(id)}
                  onDelete={(id) => void handleDeleteNode(id)}
                  onSendTurn={handleSendTurn}
                  onUndoLastTurn={handleUndoTurn}
                  onCancelJob={handleCancelJob}
                />
              ))}
            </div>
          )}
        </div>

        {/* Mobile stacked list fallback */}
        <div className="md:hidden flex-1 overflow-y-auto p-4 space-y-3">
          {loading ? (
            <p className="text-xs text-slate-500 text-center py-8">Loading canvas workspace...</p>
          ) : nodes.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 text-center space-y-3">
              <p className="text-sm font-medium">No agents on this board yet</p>
              <button
                type="button"
                onClick={() => setShowAddAgent(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-indigo-600 text-white text-xs font-medium"
              >
                <Plus className="w-4 h-4" />
                Add first agent
              </button>
            </div>
          ) : (
            <>
              {nodes.map((node) => (
                <CanvasNodeCard
                  key={node.id}
                  node={node}
                  isMobileLayout
                  isConnectingSource={connectingFromId === node.id}
                  isConnectCandidate={Boolean(connectingFromId && connectingFromId !== node.id)}
                  incomingCount={incomingCounts.get(node.id) ?? 0}
                  outgoingCount={outgoingCounts.get(node.id) ?? 0}
                  scheduledCount={scheduleCounts.get(node.id) ?? 0}
                  onStartConnect={(id) => setConnectingFromId(connectingFromId === id ? null : id)}
                  onCompleteConnect={(targetId) => void handleCompleteConnect(targetId)}
                  onFocus={(id) => setFocusNodeId(id)}
                  onDelete={(id) => void handleDeleteNode(id)}
                  onSendTurn={handleSendTurn}
                  onUndoLastTurn={handleUndoTurn}
                  onCancelJob={handleCancelJob}
                />
              ))}
              {edges.length > 0 && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    Connected Flow arrows
                  </div>
                  {edges.map((edge) => {
                    const src = nodeMap.get(edge.sourceNodeId);
                    const tgt = nodeMap.get(edge.targetNodeId);
                    return (
                      <button
                        key={edge.id}
                        type="button"
                        onClick={() => {
                          setSelectedEdgeId(edge.id);
                          setEdgeTemplateDraft(edge.promptTemplate);
                          setEdgeEnabledDraft(edge.enabled);
                        }}
                        className="w-full text-left flex items-center justify-between text-xs py-1.5 px-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <span className="truncate">
                          {src?.title ?? 'Node'} → {tgt?.title ?? 'Node'}
                        </span>
                        <span className="text-[11px] text-slate-500 ml-2 shrink-0">
                          {edge.enabled ? 'Active' : 'Paused'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        {/* Right Side Drawers: Bridge / Memory / Schedules */}
        {sidePanel !== 'none' && (
          <aside className="w-full sm:w-96 max-w-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden absolute inset-y-0 right-0 z-20 md:static shrink-0 shadow-lg md:shadow-none">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-semibold">
                {sidePanel === 'bridge'
                  ? 'Local bridge workers'
                  : sidePanel === 'memory'
                  ? 'Project memory & rules'
                  : 'Scheduled flows & Send Later'}
              </h2>
              <button
                type="button"
                aria-label="Close panel"
                onClick={() => setSidePanel('none')}
                className="p-1 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {sidePanel === 'bridge' && (
                <>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    Run the local bridge daemon on your workstation so your installed Claude Code, Codex, Gemini CLI, llama.cpp, and Ollama sessions execute inside persistent git worktrees.
                  </p>
                  <div className="space-y-2">
                    <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto border border-slate-800">
                      <code>{daemonCommand}</code>
                    </pre>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCopyCmd()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-indigo-600 text-white text-xs font-medium"
                      >
                        {copiedCmd ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedCmd ? 'Copied' : 'Copy command'}
                      </button>
                      <button
                        type="button"
                        onClick={onOpenSettings}
                        className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
                      >
                        Access keys
                      </button>
                      <button
                        type="button"
                        onClick={onOpenLocalModels}
                        className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300 hover:underline ml-auto"
                      >
                        <HardDrive className="w-3.5 h-3.5" />
                        Local AI
                      </button>
                    </div>
                  </div>
                  <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-2">
                    <div className="text-xs font-semibold">
                      Connected workers ({onlineWorkers.length})
                    </div>
                    {onlineWorkers.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        No live worker connected. Start the command above with a Personal Access Key from Settings.
                      </p>
                    ) : (
                      onlineWorkers.map((w) => (
                        <div
                          key={w.id}
                          className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs space-y-0.5"
                        >
                          <div className="font-semibold">{w.name}</div>
                          <div className="text-[11px] text-slate-500">
                            {w.hostname || 'local'} · {w.platform || 'unknown'}
                          </div>
                          <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                            {w.adapters.join(', ') || 'No adapters detected'}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </>
              )}

              {sidePanel === 'memory' && (
                <form onSubmit={handleSaveMemory} className="space-y-4">
                  <div className="space-y-1.5">
                    <label htmlFor="board-memory" className="text-xs font-semibold block">
                      Shared board instructions
                    </label>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Injected into every turn across all agents on this board so coding conventions and goals persist.
                    </p>
                    <textarea
                      id="board-memory"
                      rows={8}
                      value={memoryDraft}
                      onChange={(e) => setMemoryDraft(e.target.value)}
                      placeholder="Example: Run unit tests before finishing. Keep API responses typed. Do not modify auth middleware without review."
                      className="w-full text-xs font-mono p-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={savingMemory}
                    className="w-full py-2 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {savingMemory ? 'Saving...' : 'Save board memory'}
                  </button>
                  {projectRulesPreview && (
                    <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-1.5">
                      <div className="text-xs font-semibold">Detected project rule files</div>
                      <pre className="p-2.5 rounded-lg bg-slate-950 text-slate-200 text-[11px] font-mono whitespace-pre-wrap break-words max-h-56 overflow-auto">
                        {projectRulesPreview}
                      </pre>
                    </div>
                  )}
                </form>
              )}

              {sidePanel === 'schedules' && (
                <div className="space-y-5">
                  <form onSubmit={handleCreateSchedule} className="space-y-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                    <div className="text-xs font-semibold">Schedule a turn</div>
                    <select
                      aria-label="Target agent node"
                      value={schedNodeId}
                      onChange={(e) => setSchedNodeId(e.target.value)}
                      className="w-full text-xs px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      {nodes.map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.title}
                        </option>
                      ))}
                    </select>

                    <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                      <button
                        type="button"
                        onClick={() => setSchedMode('once')}
                        className={`flex-1 py-1.5 text-xs font-medium rounded-md ${
                          schedMode === 'once' ? 'bg-white dark:bg-slate-900 shadow-sm' : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        Send later
                      </button>
                      <button
                        type="button"
                        onClick={() => setSchedMode('recurring')}
                        className={`flex-1 py-1.5 text-xs font-medium rounded-md ${
                          schedMode === 'recurring' ? 'bg-white dark:bg-slate-900 shadow-sm' : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        Recurring
                      </button>
                    </div>

                    {schedMode === 'once' ? (
                      <input
                        type="datetime-local"
                        required
                        value={schedRunAt}
                        onChange={(e) => setSchedRunAt(e.target.value)}
                        className="w-full text-xs px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    ) : (
                      <div className="space-y-1.5">
                        <input
                          type="text"
                          required
                          value={schedCron}
                          onChange={(e) => setSchedCron(e.target.value)}
                          placeholder="0 9 * * *"
                          className="w-full text-xs font-mono px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                        <div className="flex flex-wrap gap-1">
                          {CRON_PRESETS.slice(2).map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => setSchedCron(p.expr)}
                              className="text-[10px] px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              {p.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <textarea
                      rows={3}
                      required
                      value={schedPrompt}
                      onChange={(e) => setSchedPrompt(e.target.value)}
                      placeholder="Prompt to run automatically (downstream Flow arrows will trigger too)."
                      className="w-full text-xs px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <button
                      type="submit"
                      disabled={nodes.length === 0 || !schedPrompt.trim()}
                      className="w-full py-2 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-45"
                    >
                      Save schedule
                    </button>
                  </form>

                  <div className="space-y-2">
                    <div className="text-xs font-semibold">Saved triggers ({schedules.length})</div>
                    {schedules.length === 0 ? (
                      <p className="text-xs text-slate-500">No scheduled turns yet.</p>
                    ) : (
                      schedules.map((s) => {
                        const target = nodeMap.get(s.nodeId);
                        return (
                          <div
                            key={s.id}
                            className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold truncate">{target?.title ?? 'Deleted node'}</span>
                              <span className="text-[11px] font-mono text-slate-500 shrink-0">
                                {s.mode === 'recurring' ? s.cronExpr : 'once'}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2">{s.prompt}</p>
                            <div className="flex items-center justify-between text-[11px] text-slate-500">
                              <span className="truncate">
                                {s.nextRunAt ? `Next: ${new Date(s.nextRunAt).toLocaleString()}` : s.lastStatus}
                              </span>
                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => void handleToggleSchedule(s)}
                                  className="hover:underline text-indigo-600 dark:text-indigo-400"
                                >
                                  {s.enabled ? 'Pause' : 'Resume'}
                                </button>
                                <button
                                  type="button"
                                  aria-label="Delete schedule"
                                  onClick={() => void handleDeleteSchedule(s.id)}
                                  className="text-red-500 hover:text-red-600"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Focus Mode Modal: Full persistent multi-turn transcript & diff viewer */}
      {focusedNode && (
        <div className="fixed inset-0 z-40 bg-black/45 flex items-center justify-center p-3 sm:p-6">
          <div className="w-full max-w-4xl max-h-[90vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold truncate">{focusedNode.title}</h2>
                <p className="text-[11px] text-slate-500 font-mono truncate">
                  {focusedNode.branchName || 'default'} · session {focusedNode.sessionRef}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {(focusedNode.turns ?? []).some((t) => t.status === 'completed' || t.status === 'failed') && (
                  <button
                    type="button"
                    onClick={() => void handleUndoTurn(focusedNode.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      Undo<span className="hidden sm:inline"> last turn</span>
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setFocusNodeId(null)}
                  aria-label="Exit focus mode"
                  className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Minimize2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {(focusedNode.turns ?? []).length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-10">
                  No turns recorded yet. Send your first prompt below to start this persistent agent session.
                </p>
              ) : (
                (focusedNode.turns ?? []).map((turn) => (
                  <div
                    key={turn.id}
                    className={`rounded-lg border p-3.5 space-y-2.5 ${
                      turn.status === 'reverted'
                        ? 'border-slate-200 dark:border-slate-800 opacity-60'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span className="font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                        Turn {turn.turnIndex} · {turn.status}
                        {turn.flowDepth > 0 ? ` · flow step ${turn.flowDepth}` : ''}
                      </span>
                      {turn.checkpointRef && (
                        <span className="font-mono" title={turn.checkpointRef}>
                          checkpoint {turn.checkpointRef.slice(0, 8)}
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-medium text-slate-900 dark:text-slate-100 whitespace-pre-wrap">
                      {turn.prompt}
                    </p>
                    {turn.changedFiles.length > 0 && (
                      <div className="text-[11px] text-slate-500 font-mono">
                        Changed: {turn.changedFiles.join(', ')}
                      </div>
                    )}
                    <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 text-[11px] font-mono whitespace-pre-wrap break-words max-h-60 overflow-auto">
                      {turn.outputText || (turn.errorMessage ? `Error: ${turn.errorMessage}` : 'Waiting for output...')}
                    </pre>
                    {turn.diffText && (
                      <details className="text-xs">
                        <summary className="cursor-pointer font-medium text-indigo-600 dark:text-indigo-400">
                          View captured git diff
                        </summary>
                        <pre className="mt-2 p-3 rounded-lg bg-slate-950 text-emerald-200 text-[11px] font-mono whitespace-pre-wrap break-words max-h-64 overflow-auto">
                          {turn.diffText}
                        </pre>
                      </details>
                    )}
                  </div>
                ))
              )}
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!focusPrompt.trim() || focusSending) return;
                setFocusSending(true);
                try {
                  await handleSendTurn(focusedNode.id, focusPrompt.trim());
                  setFocusPrompt('');
                } finally {
                  setFocusSending(false);
                }
              }}
              className="p-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 bg-slate-50/70 dark:bg-slate-950/60"
            >
              <input
                type="text"
                value={focusPrompt}
                onChange={(e) => setFocusPrompt(e.target.value)}
                placeholder="Send follow-up prompt in this persistent session..."
                className="flex-1 text-xs px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <button
                type="submit"
                disabled={focusSending || !focusPrompt.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-45"
              >
                <Send className="w-3.5 h-3.5" />
                Send turn
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Edge Template Editor Modal */}
      {selectedEdge && (
        <div className="fixed inset-0 z-40 bg-black/45 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEdge}
            className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Edit Flow arrow</h2>
              <button type="button" onClick={() => setSelectedEdgeId(null)} aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {nodeMap.get(selectedEdge.sourceNodeId)?.title ?? 'Source'} →{' '}
              {nodeMap.get(selectedEdge.targetNodeId)?.title ?? 'Target'}. Supports{' '}
              <span className="font-mono">{'{{source}}'}</span>,{' '}
              <span className="font-mono">{'{{branch}}'}</span>,{' '}
              <span className="font-mono">{'{{files}}'}</span>, and{' '}
              <span className="font-mono">{'{{output}}'}</span>.
            </p>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={edgeEnabledDraft}
                onChange={(e) => setEdgeEnabledDraft(e.target.checked)}
              />
              Auto-forward automatically when source turn completes
            </label>
            <textarea
              rows={7}
              value={edgeTemplateDraft}
              onChange={(e) => setEdgeTemplateDraft(e.target.value)}
              placeholder={DEFAULT_FLOW_PROMPT_TEMPLATE}
              className="w-full text-xs font-mono p-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => void handleDeleteEdge(selectedEdge.id)}
                className="text-xs text-red-600 dark:text-red-400 hover:underline"
              >
                Delete arrow
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedEdgeId(null)}
                  className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700"
                >
                  Save flow
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Add Agent Modal */}
      {showAddAgent && (
        <div className="fixed inset-0 z-40 bg-black/45 flex items-center justify-center p-4">
          <form
            onSubmit={handleAddAgent}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3.5 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Add persistent agent node</h2>
              <button type="button" onClick={() => setShowAddAgent(false)} aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1">
              <label htmlFor="add-agent-adapter" className="text-xs font-medium block">
                Runtime adapter
              </label>
              <select
                id="add-agent-adapter"
                value={newNodeAdapter}
                onChange={(e) => setNewNodeAdapter(e.target.value as BridgeAdapterId)}
                className="w-full text-xs px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {BRIDGE_ADAPTER_SPECS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <input
              type="text"
              value={newNodeTitle}
              onChange={(e) => setNewNodeTitle(e.target.value)}
              placeholder="Node title (e.g. Architect, Reviewer)"
              className="w-full text-xs px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <input
              type="text"
              value={newNodeBranch}
              onChange={(e) => setNewNodeBranch(e.target.value)}
              placeholder="Git branch slug (optional)"
              className="w-full text-xs font-mono px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <input
              type="text"
              value={newNodeModel}
              onChange={(e) => setNewNodeModel(e.target.value)}
              placeholder="Model override (optional)"
              className="w-full text-xs px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <textarea
              rows={2}
              value={newNodeNotes}
              onChange={(e) => setNewNodeNotes(e.target.value)}
              placeholder="Role instructions for this lane (optional)"
              className="w-full text-xs px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowAddAgent(false)}
                className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700"
              >
                Add agent
              </button>
            </div>
          </form>
        </div>
      )}

      {/* New Board Modal */}
      {showNewBoard && (
        <div className="fixed inset-0 z-40 bg-black/45 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateBoard}
            className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3.5 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Create canvas board</h2>
              <button type="button" onClick={() => setShowNewBoard(false)} aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              required
              value={newBoardName}
              onChange={(e) => setNewBoardName(e.target.value)}
              placeholder="Board name (e.g. Auth Refactor)"
              className="w-full text-xs px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <select
              aria-label="Link project for rule files"
              value={newBoardProjectId}
              onChange={(e) => setNewBoardProjectId(e.target.value)}
              className="w-full text-xs px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="">No linked project</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowNewBoard(false)}
                className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700"
              >
                Create board
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
