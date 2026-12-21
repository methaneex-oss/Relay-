import { useEffect, useMemo, useRef, useState } from 'react';
import { FileCode2, History, Layers, Search, Terminal as TerminalIcon, X } from 'lucide-react';
import { searchCodebaseRanked } from '../../core/search';
import { filterCommandPaletteItems, type CommandPaletteEntry } from '../../core/workbench';

export interface PaletteActionEntry extends CommandPaletteEntry {
  onExecute: () => void;
}

interface CommandPaletteModalProps {
  open: boolean;
  onClose: () => void;
  actions: PaletteActionEntry[];
  files: Array<{ path: string; content: string; isBinary: boolean }>;
  checkpoints: Array<{ id: string; label: string; created_at: string }>;
  onOpenFile: (path: string) => void;
  onRestoreCheckpoint: (cpId: string) => void;
}

export function CommandPaletteModal({
  open,
  onClose,
  actions,
  files,
  checkpoints,
  onOpenFile,
  onRestoreCheckpoint,
}: CommandPaletteModalProps) {
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelectedIdx(0);
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open]);

  const combinedEntries = useMemo<PaletteActionEntry[]>(() => {
    const fileEntries: PaletteActionEntry[] = files.map((f) => ({
      id: `file:${f.path}`,
      group: 'file',
      title: f.path,
      subtitle: 'Open file in editor',
      keywords: f.path,
      onExecute: () => onOpenFile(f.path),
    }));

    const cpEntries: PaletteActionEntry[] = checkpoints.slice(0, 8).map((cp) => ({
      id: `cp:${cp.id}`,
      group: 'checkpoint',
      title: `Restore checkpoint: ${cp.label}`,
      subtitle: new Date(cp.created_at).toLocaleString(),
      keywords: `checkpoint restore rollback ${cp.label}`,
      onExecute: () => onRestoreCheckpoint(cp.id),
    }));

    const baseFiltered = filterCommandPaletteItems([...actions, ...fileEntries, ...cpEntries], query);

    const qTrim = query.trim();
    if (qTrim.length < 2) {
      return baseFiltered.slice(0, 14);
    }

    const codeHits = searchCodebaseRanked(
      files.filter((f) => !f.isBinary).map((f) => ({ path: f.path, content: f.content })),
      qTrim,
      6
    );
    const searchEntries: PaletteActionEntry[] = codeHits.map((hit) => {
      const firstLine = hit.snippets[0]?.startLine;
      const symText = hit.matchedSymbols.length > 0 ? hit.matchedSymbols.slice(0, 2).join(', ') : '';
      return {
        id: `search:${hit.path}`,
        group: 'search',
        title: `Code match in ${hit.path}${firstLine ? ` (L${firstLine})` : ''}`,
        subtitle: symText || hit.snippets[0]?.excerpt.split('\n')[0]?.trim().slice(0, 80) || 'Open file',
        onExecute: () => onOpenFile(hit.path),
      };
    });

    return [...baseFiltered.slice(0, 10), ...searchEntries].slice(0, 16);
  }, [actions, checkpoints, files, onOpenFile, onRestoreCheckpoint, query]);

  useEffect(() => {
    if (selectedIdx >= combinedEntries.length) {
      setSelectedIdx(0);
    }
  }, [combinedEntries.length, selectedIdx]);

  if (!open) return null;

  function runEntry(entry: PaletteActionEntry | undefined) {
    if (!entry) return;
    onClose();
    entry.onExecute();
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-start justify-center p-4 pt-14 sm:pt-20"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Quick command and file search"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden"
      >
        <div className="flex items-center gap-2.5 px-3.5 py-3 border-b border-slate-200 dark:border-slate-800">
          <Search className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (combinedEntries.length > 0) {
                  setSelectedIdx((i) => (i + 1) % combinedEntries.length);
                }
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (combinedEntries.length > 0) {
                  setSelectedIdx((i) => (i - 1 + combinedEntries.length) % combinedEntries.length);
                }
              } else if (e.key === 'Enter') {
                e.preventDefault();
                runEntry(combinedEntries[selectedIdx]);
              }
            }}
            placeholder="Jump to file, search in code, switch hub, or restore checkpoint..."
            aria-label="Command palette search"
            className="flex-1 min-w-0 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto divide-y divide-slate-200/60 dark:divide-slate-800/60">
          {combinedEntries.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No matching files, code symbols, or workspace actions found.
            </div>
          ) : (
            combinedEntries.map((item, idx) => {
              const active = idx === selectedIdx;
              const Icon =
                item.group === 'file' || item.group === 'search'
                  ? FileCode2
                  : item.group === 'checkpoint'
                  ? History
                  : item.id.includes('terminal')
                  ? TerminalIcon
                  : Layers;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => runEntry(item)}
                  className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors ${
                    active ? 'bg-slate-100 dark:bg-slate-800' : 'hover:bg-slate-50 dark:hover:bg-slate-800/80'
                  }`}
                >
                  <div className="min-w-0 flex items-center gap-2.5">
                    <Icon className="w-4 h-4 text-slate-500 dark:text-slate-300 shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                        {item.title}
                      </div>
                      {item.subtitle && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
                          {item.subtitle}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="capitalize">{item.group}</span>
                    {item.shortcut && (
                      <kbd className="px-1.5 py-0.5 font-mono text-[10px] border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950">
                        {item.shortcut}
                      </kbd>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="px-3.5 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <span>Up/Down to select · Enter to open · Esc to close</span>
          <span className="font-mono">Ctrl+K / Cmd+K</span>
        </div>
      </div>
    </div>
  );
}
