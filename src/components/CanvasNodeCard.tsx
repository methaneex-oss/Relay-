import { useState, type FormEvent, type PointerEvent } from 'react';
import {
  ArrowRight,
  GitBranch,
  GripHorizontal,
  Maximize2,
  RotateCcw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { getBridgeAdapterSpec } from '../core/agentBridge';
import type { CanvasNodeRecord, CanvasTurnRecord } from '../core/canvasFlow';

interface CanvasNodeCardProps {
  node: CanvasNodeRecord;
  isConnectingSource: boolean;
  isConnectCandidate: boolean;
  incomingCount: number;
  outgoingCount: number;
  scheduledCount: number;
  isMobileLayout?: boolean;
  onStartDrag?: (e: PointerEvent<HTMLButtonElement>, node: CanvasNodeRecord) => void;
  onStartConnect: (nodeId: string) => void;
  onCompleteConnect: (targetNodeId: string) => void;
  onFocus: (nodeId: string) => void;
  onDelete: (nodeId: string) => void;
  onSendTurn: (nodeId: string, prompt: string) => Promise<void>;
  onUndoLastTurn: (nodeId: string) => Promise<void>;
  onCancelJob?: (jobId: string) => Promise<void>;
}

function getLatestActiveTurn(turns: CanvasTurnRecord[]): CanvasTurnRecord | null {
  for (let i = turns.length - 1; i >= 0; i--) {
    if (turns[i].status !== 'reverted') return turns[i];
  }
  return null;
}

function statusLabelColor(status: CanvasNodeRecord['status']): string {
  switch (status) {
    case 'running':
      return 'text-indigo-700 dark:text-indigo-300';
    case 'queued':
      return 'text-amber-700 dark:text-amber-300';
    case 'completed':
      return 'text-emerald-700 dark:text-emerald-300';
    case 'failed':
      return 'text-red-700 dark:text-red-300';
    default:
      return 'text-slate-500 dark:text-slate-400';
  }
}

export function CanvasNodeCard({
  node,
  isConnectingSource,
  isConnectCandidate,
  incomingCount,
  outgoingCount,
  scheduledCount,
  isMobileLayout = false,
  onStartDrag,
  onStartConnect,
  onCompleteConnect,
  onFocus,
  onDelete,
  onSendTurn,
  onUndoLastTurn,
  onCancelJob,
}: CanvasNodeCardProps) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const spec = getBridgeAdapterSpec(node.adapterId);
  const turns = node.turns ?? [];
  const latestTurn = getLatestActiveTurn(turns);
  const canUndo = turns.some((t) => t.status === 'completed' || t.status === 'failed');
  const activeJobId =
    latestTurn && (latestTurn.status === 'queued' || latestTurn.status === 'running')
      ? latestTurn.jobId
      : null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || sending) return;
    setSending(true);
    try {
      await onSendTurn(node.id, trimmed);
      setDraft('');
    } finally {
      setSending(false);
    }
  }

  return (
    <article
      data-testid={`canvas-node-${node.id}`}
      style={
        isMobileLayout
          ? undefined
          : {
              position: 'absolute',
              left: node.posX,
              top: node.posY,
              width: node.width || 340,
            }
      }
      className={`rounded-xl bg-white dark:bg-slate-900 border transition-colors flex flex-col select-text ${
        isConnectingSource
          ? 'border-indigo-600 ring-2 ring-indigo-500/25'
          : isConnectCandidate
          ? 'border-indigo-400 dark:border-indigo-500 hover:ring-2 hover:ring-indigo-500/30 cursor-pointer'
          : 'border-slate-200 dark:border-slate-800 shadow-sm'
      }`}
      onClick={() => {
        if (isConnectCandidate) {
          onCompleteConnect(node.id);
        }
      }}
    >
      {/* Header / drag handle */}
      <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {!isMobileLayout && onStartDrag && (
            <button
              type="button"
              aria-label={`Move ${node.title}`}
              onPointerDown={(e) => onStartDrag(e, node)}
              className="p-1 -ml-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-grab active:cursor-grabbing shrink-0"
            >
              <GripHorizontal className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
          <div className="min-w-0">
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              {node.title}
            </h3>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
              <span>{spec.shortLabel}</span>
              <span aria-hidden="true">·</span>
              <span className={`capitalize font-medium ${statusLabelColor(node.status)}`}>
                {node.status}
              </span>
              {turns.length > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{turns.length}t</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => onFocus(node.id)}
            aria-label={`Focus ${node.title}`}
            title="Expand multi-turn session & diff"
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => onStartConnect(node.id)}
            aria-label={`Connect flow arrow from ${node.title}`}
            title="Draw flow arrow to another agent"
            className={`p-1.5 rounded-md transition-colors ${
              isConnectingSource
                ? 'bg-indigo-600 text-white'
                : 'text-slate-500 hover:text-indigo-700 dark:hover:text-indigo-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => onDelete(node.id)}
            aria-label={`Delete ${node.title}`}
            title="Remove agent node"
            className="p-1.5 rounded-md text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Quiet metadata line (zero static pills) */}
      <div className="px-3.5 py-1.5 border-b border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 font-mono">
        <span className="inline-flex items-center gap-1 min-w-0 truncate">
          <GitBranch className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span className="truncate">{node.branchName || 'default'}</span>
        </span>
        <span className="shrink-0 tabular-nums font-sans">
          {incomingCount} in · {outgoingCount} out
          {scheduledCount > 0 ? ` · ${scheduledCount} sched` : ''}
        </span>
      </div>

      {/* Latest turn output preview */}
      <div
        className="px-3.5 py-2.5 text-[11px] space-y-1.5 min-h-[84px] max-h-[120px] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {latestTurn ? (
          <>
            <p className="text-slate-700 dark:text-slate-300 line-clamp-2 font-medium">
              {latestTurn.prompt}
            </p>
            <p className="text-slate-500 dark:text-slate-400 whitespace-pre-wrap break-words font-mono leading-relaxed">
              {latestTurn.outputText
                ? latestTurn.outputText.slice(-280)
                : latestTurn.errorMessage
                ? `Error: ${latestTurn.errorMessage}`
                : latestTurn.status === 'queued'
                ? 'Queued for local bridge worker...'
                : 'Running turn...'}
            </p>
          </>
        ) : (
          <p className="text-slate-400 dark:text-slate-500 leading-relaxed">
            No turns yet. Send a prompt below or connect an incoming flow arrow to begin this persistent session.
          </p>
        )}
      </div>

      {/* Action footer */}
      <div
        className="px-3 py-2.5 border-t border-slate-100 dark:border-slate-800 space-y-2 bg-slate-50/60 dark:bg-slate-950/40 rounded-b-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <form onSubmit={handleSubmit} className="flex items-center gap-1.5">
          <input
            type="text"
            aria-label={`Prompt for ${node.title}`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Next turn prompt..."
            className="flex-1 min-w-0 text-xs px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/35"
          />
          <button
            type="submit"
            disabled={sending || !draft.trim()}
            aria-label={`Send turn to ${node.title}`}
            className="inline-flex items-center justify-center p-2 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </form>

        {(canUndo || activeJobId || isConnectCandidate) && (
          <div className="flex items-center justify-between gap-2 text-[11px]">
            {isConnectCandidate ? (
              <span className="font-medium text-indigo-600 dark:text-indigo-400">
                Click card to complete arrow
              </span>
            ) : activeJobId && onCancelJob ? (
              <button
                type="button"
                onClick={() => void onCancelJob(activeJobId)}
                className="inline-flex items-center gap-1 text-red-600 dark:text-red-400 hover:underline font-medium whitespace-nowrap"
              >
                <X className="w-3 h-3" aria-hidden="true" />
                Cancel turn
              </button>
            ) : (
              <span />
            )}

            {canUndo && (
              <button
                type="button"
                onClick={() => void onUndoLastTurn(node.id)}
                className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:underline whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                Undo turn
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
