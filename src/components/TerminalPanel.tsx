import { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal as XTerm, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import {
  FolderSync,
  Hand,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Square,
  Trash2,
} from 'lucide-react';
import { apiFetch, buildWsUrl } from '../lib/api';
import { formatTerminalOutputForChat } from '../core/workbench';
import type { SandboxTakeoverState } from '../core/types';
import {
  DEFAULT_LINUX_ALIASES,
  OFFLINE_SANDBOX_STORAGE_KEY,
  completeOfflineToken,
  createDefaultOfflineState,
  executeOfflineShellLine,
  runIsolatedJsInWorker,
  syncFilesIntoOfflineState,
  type OfflineSandboxState,
} from '../core/offlineShell';

export type TerminalMode = 'pty' | 'http' | 'offline';
type LinuxThemeId = 'gnome' | 'ubuntu' | 'tty';

const THEME_STORAGE_KEY = 'uab.linuxTerminalTheme.v1';

const LINUX_TERMINAL_THEMES: Record<
  LinuxThemeId,
  { label: string; bg: string; chrome: string; border: string; xterm: ITheme }
> = {
  gnome: {
    label: 'GNOME',
    bg: '#171717',
    chrome: '#242424',
    border: '#363636',
    xterm: {
      background: '#171717',
      foreground: '#d3d7cf',
      cursor: '#d3d7cf',
      cursorAccent: '#171717',
      selectionBackground: '#3f4b5e',
      black: '#2e3436',
      red: '#cc0000',
      green: '#4e9a06',
      yellow: '#c4a000',
      blue: '#3465a4',
      magenta: '#75507b',
      cyan: '#06989a',
      white: '#d3d7cf',
      brightBlack: '#555753',
      brightRed: '#ef2929',
      brightGreen: '#8ae234',
      brightYellow: '#fce94f',
      brightBlue: '#729fcf',
      brightMagenta: '#ad7fa8',
      brightCyan: '#34e2e2',
      brightWhite: '#eeeeec',
    },
  },
  ubuntu: {
    label: 'Ubuntu',
    bg: '#300a24',
    chrome: '#22091a',
    border: '#491d3b',
    xterm: {
      background: '#300a24',
      foreground: '#eeeeec',
      cursor: '#eeeeec',
      cursorAccent: '#300a24',
      selectionBackground: '#5e2750',
      black: '#2e3436',
      red: '#cc0000',
      green: '#4e9a06',
      yellow: '#c4a000',
      blue: '#3465a4',
      magenta: '#75507b',
      cyan: '#06989a',
      white: '#d3d7cf',
      brightBlack: '#555753',
      brightRed: '#ef2929',
      brightGreen: '#8ae234',
      brightYellow: '#fce94f',
      brightBlue: '#729fcf',
      brightMagenta: '#ad7fa8',
      brightCyan: '#34e2e2',
      brightWhite: '#ffffff',
    },
  },
  tty: {
    label: 'TTY',
    bg: '#0c0c0c',
    chrome: '#181818',
    border: '#2d2d2d',
    xterm: {
      background: '#0c0c0c',
      foreground: '#cccccc',
      cursor: '#cccccc',
      cursorAccent: '#0c0c0c',
      selectionBackground: '#383838',
      black: '#0c0c0c',
      red: '#aa0000',
      green: '#00aa00',
      yellow: '#aa5500',
      blue: '#0000aa',
      magenta: '#aa00aa',
      cyan: '#00aaaa',
      white: '#aaaaaa',
      brightBlack: '#555555',
      brightRed: '#ff5555',
      brightGreen: '#55ff55',
      brightYellow: '#ffff55',
      brightBlue: '#5555ff',
      brightMagenta: '#ff55ff',
      brightCyan: '#55ffff',
      brightWhite: '#ffffff',
    },
  },
};

interface TerminalPanelProps {
  sandboxId: string | null;
  projectFiles?: Array<{ path: string; content: string; isBinary?: boolean }>;
  onProvisionSandbox?: () => Promise<void>;
  expanded?: boolean;
  onToggleExpand?: () => void;
  externalTakeoverActive?: boolean;
  onTakeoverChanged?: (state: SandboxTakeoverState) => void;
  onSendOutputToChat?: (formattedPrompt: string) => void;
  defaultMode?: TerminalMode;
}

function loadThemeId(): LinuxThemeId {
  if (typeof window === 'undefined') return 'gnome';
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'gnome' || saved === 'ubuntu' || saved === 'tty') return saved;
  } catch {
    // ignore storage errors
  }
  return 'gnome';
}

function loadOfflineState(): OfflineSandboxState {
  if (typeof window === 'undefined') return createDefaultOfflineState();
  try {
    const raw = window.localStorage.getItem(OFFLINE_SANDBOX_STORAGE_KEY);
    if (!raw) return createDefaultOfflineState();
    const parsed = JSON.parse(raw) as OfflineSandboxState;
    if (parsed && typeof parsed.cwd === 'string' && parsed.files && typeof parsed.files === 'object') {
      const defaults = createDefaultOfflineState();
      return {
        cwd: parsed.cwd || '/workspace',
        env: parsed.env && typeof parsed.env === 'object' ? { ...defaults.env, ...parsed.env } : defaults.env,
        aliases:
          parsed.aliases && typeof parsed.aliases === 'object'
            ? { ...DEFAULT_LINUX_ALIASES, ...parsed.aliases }
            : { ...DEFAULT_LINUX_ALIASES },
        files: parsed.files,
        history: Array.isArray(parsed.history) ? parsed.history.slice(-100) : [],
      };
    }
  } catch {
    // Corrupted storage falls back cleanly
  }
  return createDefaultOfflineState();
}

function saveOfflineState(state: OfflineSandboxState): void {
  try {
    window.localStorage.setItem(OFFLINE_SANDBOX_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

function toCrlf(text: string): string {
  return text.replace(/\r?\n/g, '\r\n');
}

function resolveInitialMode(sandboxId: string | null, defaultMode?: TerminalMode): TerminalMode {
  if (defaultMode) return defaultMode;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return 'offline';
  if (!sandboxId) return 'offline';
  return 'pty';
}

function formatShortCwd(cwd: string): string {
  if (cwd === '/workspace') return '~';
  if (cwd.startsWith('/workspace/')) return `~/${cwd.slice('/workspace/'.length)}`;
  return cwd || '/';
}

export function TerminalPanel({
  sandboxId,
  projectFiles,
  onProvisionSandbox,
  expanded = false,
  onToggleExpand,
  externalTakeoverActive,
  onTakeoverChanged,
  onSendOutputToChat,
  defaultMode,
}: TerminalPanelProps) {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [mode, setMode] = useState<TerminalMode>(() => resolveInitialMode(sandboxId, defaultMode));
  const [themeId, setThemeId] = useState<LinuxThemeId>(loadThemeId);
  const [connected, setConnected] = useState(false);
  const [ptyReady, setPtyReady] = useState(false);
  const [httpRunning, setHttpRunning] = useState(false);
  const [httpCwd, setHttpCwd] = useState('.');
  const [cwdDisplay, setCwdDisplay] = useState<string>(() => formatShortCwd(loadOfflineState().cwd));
  const [takeoverActive, setTakeoverActive] = useState(Boolean(externalTakeoverActive));
  const [togglingTakeover, setTogglingTakeover] = useState(false);
  const [takeoverError, setTakeoverError] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [reconnectTick, setReconnectTick] = useState(0);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const offlineStateRef = useRef<OfflineSandboxState>(loadOfflineState());
  const lineBufRef = useRef<string>('');
  const cursorPosRef = useRef<number>(0);
  const historyIdxRef = useRef<number>(-1);
  const httpHistoryRef = useRef<string[]>([]);
  const httpCwdRef = useRef<string>('.');
  const modeRef = useRef<TerminalMode>(mode);
  const sandboxIdRef = useRef<string | null>(sandboxId);
  const busyRef = useRef<boolean>(false);

  const activeTheme = LINUX_TERMINAL_THEMES[themeId];

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    sandboxIdRef.current = sandboxId;
  }, [sandboxId]);

  useEffect(() => {
    httpCwdRef.current = httpCwd;
  }, [httpCwd]);

  useEffect(() => {
    if (typeof externalTakeoverActive === 'boolean') {
      setTakeoverActive(externalTakeoverActive);
    }
  }, [externalTakeoverActive]);

  // Apply Linux theme changes live without resetting shell session
  useEffect(() => {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, themeId);
    } catch {
      // ignore
    }
    if (termRef.current) {
      termRef.current.options.theme = LINUX_TERMINAL_THEMES[themeId].xterm;
    }
  }, [themeId]);

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      setSyncNotice('Network restored — PTY/HTTP online modes available.');
      window.setTimeout(() => setSyncNotice(null), 3500);
    };
    const onOffline = () => {
      setIsOnline(false);
      setMode('offline');
      setSyncNotice('Offline — switched to local Linux-compat shell.');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (!sandboxId || !isOnline) {
      setTakeoverActive(false);
      return;
    }
    let cancelled = false;
    apiFetch<SandboxTakeoverState>(`/api/sandboxes/${sandboxId}/takeover`)
      .then((res) => {
        if (!cancelled) setTakeoverActive(Boolean(res.active));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [sandboxId, isOnline]);

  useEffect(() => {
    if (!sandboxId && mode !== 'offline') {
      setMode('offline');
    }
  }, [sandboxId, mode]);

  const writePrompt = useCallback((term: XTerm, targetMode: TerminalMode) => {
    if (targetMode === 'offline') {
      const user = offlineStateRef.current.env.USER || 'user';
      const host = offlineStateRef.current.env.HOSTNAME || 'linux';
      const shortCwd = formatShortCwd(offlineStateRef.current.cwd);
      setCwdDisplay(shortCwd);
      term.write(`\x1b[1;32m${user}@${host}\x1b[0m:\x1b[1;34m${shortCwd}\x1b[0m$ `);
    } else if (targetMode === 'http') {
      const pathLabel = httpCwdRef.current === '.' ? '~/app' : `~/app/${httpCwdRef.current}`;
      term.write(`\x1b[1;32msandbox@linux\x1b[0m:\x1b[1;34m${pathLabel}\x1b[0m$ `);
    }
  }, []);

  const redrawLine = useCallback(
    (term: XTerm, nextLine: string, nextCursor = nextLine.length) => {
      const clamped = Math.max(0, Math.min(nextLine.length, nextCursor));
      lineBufRef.current = nextLine;
      cursorPosRef.current = clamped;
      term.write('\r\x1b[2K');
      writePrompt(term, modeRef.current);
      term.write(nextLine);
      const back = nextLine.length - clamped;
      if (back > 0) term.write(`\x1b[${back}D`);
    },
    [writePrompt]
  );

  const executeLineModeCommand = useCallback(
    async (term: XTerm, rawLine: string) => {
      const trimmed = rawLine.trim();
      const activeMode = modeRef.current;

      if (activeMode === 'offline') {
        if (!trimmed) {
          writePrompt(term, 'offline');
          return;
        }
        const res = executeOfflineShellLine(trimmed, offlineStateRef.current, { color: true });
        offlineStateRef.current = res.state;
        saveOfflineState(res.state);
        historyIdxRef.current = -1;

        if (res.clear) term.clear();
        if (res.stdout) term.write(toCrlf(res.stdout));
        if (res.stderr) term.write(`\x1b[31m${toCrlf(res.stderr)}\x1b[0m`);

        if (res.evalJsCode) {
          busyRef.current = true;
          const jsOut = await runIsolatedJsInWorker(res.evalJsCode, 3000);
          busyRef.current = false;
          if (jsOut.stdout) term.write(toCrlf(jsOut.stdout));
          if (jsOut.stderr) term.write(`\x1b[31m${toCrlf(jsOut.stderr)}\x1b[0m`);
        }
        writePrompt(term, 'offline');
        return;
      }

      if (activeMode === 'http') {
        const sbxId = sandboxIdRef.current;
        if (!sbxId) {
          term.writeln('\x1b[33mNo online sandbox provisioned. Switch to Local mode or provision online.\x1b[0m');
          writePrompt(term, 'http');
          return;
        }
        if (!trimmed) {
          writePrompt(term, 'http');
          return;
        }
        httpHistoryRef.current = [...httpHistoryRef.current, trimmed].slice(-100);
        historyIdxRef.current = -1;

        if (trimmed === 'clear') {
          term.clear();
          writePrompt(term, 'http');
          return;
        }

        if (trimmed === 'cd' || trimmed.startsWith('cd ')) {
          const rawTarget = trimmed === 'cd' ? '.' : trimmed.slice(3).trim().replace(/^(['"])(.*)\1$/, '$2');
          if (!rawTarget || rawTarget === '.' || rawTarget === '~' || rawTarget === '/') {
            setHttpCwd('.');
            httpCwdRef.current = '.';
            writePrompt(term, 'http');
            return;
          }
          const checkCmd = `cd ${JSON.stringify(rawTarget)} && pwd`;
          setHttpRunning(true);
          busyRef.current = true;
          try {
            const res = await apiFetch<{ exitCode: number; outputExcerpt: string }>(`/api/sandboxes/${sbxId}/exec`, {
              method: 'POST',
              body: JSON.stringify({ command: checkCmd, cwd: httpCwdRef.current }),
            });
            if (res.exitCode === 0) {
              const joined =
                httpCwdRef.current === '.'
                  ? rawTarget.replace(/^\/+/, '')
                  : `${httpCwdRef.current}/${rawTarget}`.replace(/\/+/g, '/');
              const parts: string[] = [];
              for (const p of joined.split('/')) {
                if (!p || p === '.') continue;
                if (p === '..') parts.pop();
                else parts.push(p);
              }
              const nextCwd = parts.length ? parts.join('/') : '.';
              setHttpCwd(nextCwd);
              httpCwdRef.current = nextCwd;
            } else {
              term.write(`\x1b[31m${toCrlf(res.outputExcerpt || `bash: cd: ${rawTarget}: No such file or directory\n`)}\x1b[0m`);
            }
          } catch (err) {
            term.write(`\x1b[31m${toCrlf(`${err instanceof Error ? err.message : 'Request failed'}\n`)}\x1b[0m`);
          } finally {
            setHttpRunning(false);
            busyRef.current = false;
            writePrompt(term, 'http');
          }
          return;
        }

        setHttpRunning(true);
        busyRef.current = true;
        try {
          const res = await apiFetch<{ exitCode: number; outputExcerpt: string; durationMs: number }>(
            `/api/sandboxes/${sbxId}/exec`,
            {
              method: 'POST',
              body: JSON.stringify({ command: trimmed, cwd: httpCwdRef.current }),
            }
          );
          if (res.outputExcerpt) {
            const normalized = res.outputExcerpt.endsWith('\n') ? res.outputExcerpt : `${res.outputExcerpt}\n`;
            term.write(toCrlf(normalized));
          }
          if (res.exitCode !== 0) {
            term.writeln(`\x1b[33m[exit ${res.exitCode} · ${res.durationMs}ms]\x1b[0m`);
          }
        } catch (err) {
          term.write(
            `\x1b[31m${toCrlf(
              `HTTP exec failed: ${err instanceof Error ? err.message : 'Network error'}\nSwitch to Local mode if offline.\n`
            )}\x1b[0m`
          );
        } finally {
          setHttpRunning(false);
          busyRef.current = false;
          writePrompt(term, 'http');
        }
      }
    },
    [writePrompt]
  );

  useEffect(() => {
    if (!containerRef.current) return;

    const isNarrow = typeof window !== 'undefined' && window.innerWidth < 640;
    const term = new XTerm({
      cursorBlink: true,
      cursorStyle: 'block',
      fontSize: isNarrow ? 12 : 13,
      lineHeight: 1.25,
      fontFamily: '"JetBrains Mono", "Ubuntu Mono", "DejaVu Sans Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
      theme: LINUX_TERMINAL_THEMES[loadThemeId()].xterm,
      scrollback: 3000,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(containerRef.current);
    try {
      fit.fit();
    } catch {
      // ignore pre-paint zero box
    }
    termRef.current = term;
    fitRef.current = fit;
    lineBufRef.current = '';
    cursorPosRef.current = 0;
    historyIdxRef.current = -1;

    const resizeObserver = new ResizeObserver(() => {
      try {
        fit.fit();
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'pty_resize', cols: term.cols, rows: term.rows }));
        }
      } catch {
        // ignore resize races
      }
    });
    resizeObserver.observe(containerRef.current);

    let wsClosedByUser = false;
    let openedOnce = false;
    let fallbackTriggered = false;

    const triggerHttpFallback = (reason: string) => {
      if (fallbackTriggered || wsClosedByUser) return;
      fallbackTriggered = true;
      term.writeln(`\r\n\x1b[33m[${reason} — switched to HTTP exec]\x1b[0m`);
      setMode('http');
    };

    if (mode === 'offline') {
      setConnected(false);
      setPtyReady(false);
      term.writeln('\x1b[90mLinux-compat offline shell (browser VFS + isolated JS worker)\x1b[0m');
      term.writeln('\x1b[90mType "help", "man ls", "neofetch", or "ll".\x1b[0m');
      writePrompt(term, 'offline');
    } else if (mode === 'http') {
      setConnected(false);
      setPtyReady(false);
      if (sandboxId) {
        term.writeln(`\x1b[90mConnected to ${sandboxId} (HTTP exec)\x1b[0m`);
      } else {
        term.writeln('\x1b[33mNo online sandbox provisioned — switch to Local mode.\x1b[0m');
      }
      writePrompt(term, 'http');
    } else if (mode === 'pty' && sandboxId) {
      const ws = new WebSocket(buildWsUrl(`/ws/terminal/${sandboxId}`));
      wsRef.current = ws;

      const openTimeout = window.setTimeout(() => {
        if (!openedOnce && !wsClosedByUser) {
          ws.close();
          triggerHttpFallback('PTY WebSocket timed out');
        }
      }, 4000);

      ws.onopen = () => {
        openedOnce = true;
        window.clearTimeout(openTimeout);
        setConnected(true);
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data) as {
            type: string;
            text?: string;
            ptySupported?: boolean;
            exitCode?: number;
            userTakeover?: boolean;
            active?: boolean;
            sandboxId?: string;
            userId?: string | null;
            at?: string | null;
          };
          if (msg.type === 'ready') {
            if (typeof msg.userTakeover === 'boolean') setTakeoverActive(msg.userTakeover);
            if (msg.ptySupported) {
              ws.send(JSON.stringify({ type: 'pty_start', cols: term.cols || 100, rows: term.rows || 24 }));
            } else {
              triggerHttpFallback('Server PTY unavailable');
            }
          } else if (msg.type === 'takeover_state') {
            const nextActive = Boolean(msg.active);
            setTakeoverActive(nextActive);
            onTakeoverChanged?.({
              active: nextActive,
              sandboxId: msg.sandboxId ?? sandboxId,
              userId: msg.userId ?? null,
              at: msg.at ?? null,
            });
          } else if (msg.type === 'pty_ready') {
            setPtyReady(true);
          } else if (msg.type === 'pty_data' || msg.type === 'stdout' || msg.type === 'stderr' || msg.type === 'system') {
            if (msg.text) term.write(msg.text);
          } else if (msg.type === 'pty_exit') {
            setPtyReady(false);
            term.writeln(`\r\n\x1b[33m[exit ${msg.exitCode ?? 0}]\x1b[0m`);
          }
        } catch {
          // ignore malformed frame
        }
      };

      ws.onerror = () => {
        window.clearTimeout(openTimeout);
        if (!openedOnce) triggerHttpFallback('WebSocket upgrade blocked');
      };

      ws.onclose = () => {
        window.clearTimeout(openTimeout);
        setConnected(false);
        setPtyReady(false);
        if (!openedOnce && !wsClosedByUser) {
          triggerHttpFallback('WebSocket closed before opening');
        } else if (!wsClosedByUser) {
          term.writeln('\r\n\x1b[90m[PTY disconnected]\x1b[0m');
        }
      };

      const dataDispose = term.onData((data) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'pty_input', data }));
        }
      });

      return () => {
        wsClosedByUser = true;
        window.clearTimeout(openTimeout);
        resizeObserver.disconnect();
        dataDispose.dispose();
        ws.close();
        term.dispose();
        wsRef.current = null;
        termRef.current = null;
        fitRef.current = null;
      };
    }

    // GNU Readline-style line editing for Local & HTTP modes
    const dataDispose = term.onData((data) => {
      if (busyRef.current) {
        if (data === '\x03') {
          term.write('^C\r\n');
          if (modeRef.current === 'http' && sandboxIdRef.current) {
            void apiFetch(`/api/sandboxes/${sandboxIdRef.current}/kill`, { method: 'POST' }).catch(() => {});
          }
        }
        return;
      }

      if (data === '\r' || data === '\n') {
        const line = lineBufRef.current;
        lineBufRef.current = '';
        cursorPosRef.current = 0;
        term.write('\r\n');
        void executeLineModeCommand(term, line);
        return;
      }
      if (data === '\x7f' || data === '\b') {
        if (cursorPosRef.current > 0) {
          const buf = lineBufRef.current;
          const pos = cursorPosRef.current;
          const next = buf.slice(0, pos - 1) + buf.slice(pos);
          redrawLine(term, next, pos - 1);
        }
        return;
      }
      // Ctrl+C
      if (data === '\x03') {
        lineBufRef.current = '';
        cursorPosRef.current = 0;
        term.write('^C\r\n');
        writePrompt(term, modeRef.current);
        return;
      }
      // Ctrl+D (clear line or notify EOF on empty prompt)
      if (data === '\x04') {
        if (lineBufRef.current.length === 0) {
          term.write('^D\r\n');
          term.writeln('\x1b[90mUse "clear" or switch mode from header.\x1b[0m');
          writePrompt(term, modeRef.current);
        } else {
          const pos = cursorPosRef.current;
          const next = lineBufRef.current.slice(0, pos) + lineBufRef.current.slice(pos + 1);
          redrawLine(term, next, pos);
        }
        return;
      }
      // Ctrl+L (clear screen)
      if (data === '\x0c') {
        term.clear();
        redrawLine(term, lineBufRef.current, cursorPosRef.current);
        return;
      }
      // Ctrl+A / Home
      if (data === '\x01' || data === '\x1b[H' || data === '\x1bOH') {
        redrawLine(term, lineBufRef.current, 0);
        return;
      }
      // Ctrl+E / End
      if (data === '\x05' || data === '\x1b[F' || data === '\x1bOF') {
        redrawLine(term, lineBufRef.current, lineBufRef.current.length);
        return;
      }
      // Ctrl+U (kill before cursor)
      if (data === '\x15') {
        const next = lineBufRef.current.slice(cursorPosRef.current);
        redrawLine(term, next, 0);
        return;
      }
      // Ctrl+K (kill after cursor)
      if (data === '\x0b') {
        const next = lineBufRef.current.slice(0, cursorPosRef.current);
        redrawLine(term, next, next.length);
        return;
      }
      // Ctrl+W (delete previous word)
      if (data === '\x17') {
        const before = lineBufRef.current.slice(0, cursorPosRef.current);
        const after = lineBufRef.current.slice(cursorPosRef.current);
        const trimmedBefore = before.replace(/\S+\s*$/, '');
        redrawLine(term, trimmedBefore + after, trimmedBefore.length);
        return;
      }
      // Tab completion
      if (data === '\t') {
        if (modeRef.current === 'offline') {
          const completed = completeOfflineToken(lineBufRef.current, offlineStateRef.current);
          if (completed) redrawLine(term, completed, completed.length);
        }
        return;
      }
      // Left / Right arrows
      if (data === '\x1b[D') {
        if (cursorPosRef.current > 0) {
          cursorPosRef.current -= 1;
          term.write('\x1b[D');
        }
        return;
      }
      if (data === '\x1b[C') {
        if (cursorPosRef.current < lineBufRef.current.length) {
          cursorPosRef.current += 1;
          term.write('\x1b[C');
        }
        return;
      }
      // Up / Down history
      if (data === '\x1b[A' || data === '\x1b[B') {
        const hist = modeRef.current === 'offline' ? offlineStateRef.current.history : httpHistoryRef.current;
        if (hist.length === 0) return;
        if (data === '\x1b[A') {
          const next = historyIdxRef.current < 0 ? hist.length - 1 : Math.max(0, historyIdxRef.current - 1);
          historyIdxRef.current = next;
          redrawLine(term, hist[next] || '');
        } else if (historyIdxRef.current >= 0) {
          const next = historyIdxRef.current + 1;
          if (next >= hist.length) {
            historyIdxRef.current = -1;
            redrawLine(term, '');
          } else {
            historyIdxRef.current = next;
            redrawLine(term, hist[next] || '');
          }
        }
        return;
      }
      if (data.startsWith('\x1b')) return;

      const printable = data.replace(/\r?\n/g, ' ');
      const pos = cursorPosRef.current;
      const next = lineBufRef.current.slice(0, pos) + printable + lineBufRef.current.slice(pos);
      redrawLine(term, next, pos + printable.length);
    });

    return () => {
      resizeObserver.disconnect();
      dataDispose.dispose();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [mode, sandboxId, reconnectTick, executeLineModeCommand, writePrompt, redrawLine]);

  function sendKey(seq: string) {
    if (mode === 'pty') {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'pty_input', data: seq }));
      }
    } else if (termRef.current) {
      if (seq === '\x0c') {
        termRef.current.clear();
        redrawLine(termRef.current, lineBufRef.current, cursorPosRef.current);
      } else if (seq === '\x03') {
        handleStop();
      } else if (seq === '\x04') {
        if (lineBufRef.current.length === 0) {
          termRef.current.write('^D\r\n');
          writePrompt(termRef.current, mode);
        } else {
          const pos = cursorPosRef.current;
          redrawLine(termRef.current, lineBufRef.current.slice(0, pos) + lineBufRef.current.slice(pos + 1), pos);
        }
      } else if (seq === '\t' && mode === 'offline') {
        const completed = completeOfflineToken(lineBufRef.current, offlineStateRef.current);
        if (completed) redrawLine(termRef.current, completed);
      } else if (seq === '\x1b[D') {
        if (cursorPosRef.current > 0) {
          cursorPosRef.current -= 1;
          termRef.current.write('\x1b[D');
        }
      } else if (seq === '\x1b[C') {
        if (cursorPosRef.current < lineBufRef.current.length) {
          cursorPosRef.current += 1;
          termRef.current.write('\x1b[C');
        }
      } else if (seq === '\x1b[A' || seq === '\x1b[B') {
        const hist = mode === 'offline' ? offlineStateRef.current.history : httpHistoryRef.current;
        if (hist.length === 0) return;
        if (seq === '\x1b[A') {
          const next = historyIdxRef.current < 0 ? hist.length - 1 : Math.max(0, historyIdxRef.current - 1);
          historyIdxRef.current = next;
          redrawLine(termRef.current, hist[next] || '');
        } else if (historyIdxRef.current >= 0) {
          const next = historyIdxRef.current + 1;
          historyIdxRef.current = next >= hist.length ? -1 : next;
          redrawLine(termRef.current, historyIdxRef.current < 0 ? '' : hist[historyIdxRef.current]);
        }
      } else if (seq.length === 1 && !seq.startsWith('\x1b')) {
        const pos = cursorPosRef.current;
        const next = lineBufRef.current.slice(0, pos) + seq + lineBufRef.current.slice(pos);
        redrawLine(termRef.current, next, pos + 1);
      }
    }
    termRef.current?.focus();
  }

  function handleSendToChat() {
    if (!onSendOutputToChat || !termRef.current) return;
    const buf = termRef.current.buffer.active;
    const total = buf.length;
    const start = Math.max(0, total - 50);
    const lines: string[] = [];
    for (let i = start; i < total; i++) {
      const line = buf.getLine(i);
      if (line) lines.push(line.translateToString(true));
    }
    const formatted = formatTerminalOutputForChat(lines, 40);
    if (formatted) onSendOutputToChat(formatted);
  }

  function handleStop() {
    if (mode === 'pty' && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'kill' }));
      return;
    }
    if (mode === 'http' && sandboxId && httpRunning) {
      void apiFetch(`/api/sandboxes/${sandboxId}/kill`, { method: 'POST' }).catch(() => {});
      termRef.current?.writeln('\r\n\x1b[33m^C\x1b[0m');
      return;
    }
    if (termRef.current) {
      lineBufRef.current = '';
      cursorPosRef.current = 0;
      termRef.current.write('^C\r\n');
      writePrompt(termRef.current, mode);
    }
  }

  function handleSyncProjectFiles() {
    if (!projectFiles || projectFiles.length === 0) {
      setSyncNotice('No project text files available to sync.');
      window.setTimeout(() => setSyncNotice(null), 3000);
      return;
    }
    const result = syncFilesIntoOfflineState(offlineStateRef.current, projectFiles);
    offlineStateRef.current = result.state;
    saveOfflineState(result.state);
    setSyncNotice(`Synced ${result.syncedCount} file(s) to ~/`);
    window.setTimeout(() => setSyncNotice(null), 3500);
    if (mode === 'offline' && termRef.current) {
      termRef.current.writeln(`\r\n\x1b[90m[synced ${result.syncedCount} file(s) to /workspace]\x1b[0m`);
      writePrompt(termRef.current, 'offline');
    }
  }

  function handleResetOfflineFs() {
    const fresh = createDefaultOfflineState();
    offlineStateRef.current = fresh;
    saveOfflineState(fresh);
    setCwdDisplay('~');
    if (mode === 'offline' && termRef.current) {
      termRef.current.clear();
      termRef.current.writeln('\x1b[90m[filesystem reset to default]\x1b[0m');
      writePrompt(termRef.current, 'offline');
    }
  }

  async function handleToggleTakeover(targetActive?: boolean) {
    if (!sandboxId || togglingTakeover || !isOnline) return;
    const nextActive = typeof targetActive === 'boolean' ? targetActive : !takeoverActive;
    setTogglingTakeover(true);
    setTakeoverError(null);
    try {
      const updated = await apiFetch<SandboxTakeoverState>(`/api/sandboxes/${sandboxId}/takeover`, {
        method: 'POST',
        body: JSON.stringify({ active: nextActive }),
      });
      setTakeoverActive(Boolean(updated.active));
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: nextActive ? 'takeover' : 'release_takeover' }));
      }
      onTakeoverChanged?.(updated);
    } catch (err) {
      setTakeoverError(err instanceof Error ? err.message : 'Unable to update terminal control.');
    } finally {
      setTogglingTakeover(false);
    }
  }

  const windowTitle =
    mode === 'offline'
      ? `${offlineStateRef.current.env.USER || 'user'}@${offlineStateRef.current.env.HOSTNAME || 'linux'}: ${cwdDisplay}`
      : mode === 'http'
      ? `sandbox@linux: ${httpCwd === '.' ? '~/app' : `~/app/${httpCwd}`}`
      : `root@${sandboxId || 'linux'}: ${connected && ptyReady ? 'pts/0' : 'offline'}`;

  return (
    <div
      className="flex flex-col h-full font-mono text-xs text-neutral-200 select-text"
      style={{ backgroundColor: activeTheme.bg }}
    >
      {/* Compact GNOME / Linux Terminal Window Titlebar */}
      <div
        className="flex items-center justify-between gap-2 px-2.5 h-9 border-b shrink-0 overflow-x-auto no-scrollbar"
        style={{ backgroundColor: activeTheme.chrome, borderColor: activeTheme.border }}
      >
        <div className="flex items-center gap-2 min-w-0">
          {/* Subtle Linux dot indicator */}
          <span
            aria-hidden="true"
            className={`w-2 h-2 rounded-full shrink-0 ${
              mode === 'pty'
                ? connected
                  ? 'bg-emerald-400'
                  : 'bg-amber-400'
                : mode === 'http'
                ? httpRunning
                  ? 'bg-sky-400'
                  : 'bg-sky-500'
                : 'bg-lime-400'
            }`}
          />
          <span className="text-[12px] font-medium text-neutral-100 truncate font-sans tracking-tight">
            {windowTitle}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {/* Compact Mode Switch */}
          <div className="inline-flex rounded bg-black/30 p-0.5 text-[10px] font-sans mr-1">
            <button
              type="button"
              disabled={!sandboxId || !isOnline}
              onClick={() => setMode('pty')}
              title={sandboxId ? 'Interactive Linux PTY (WebSocket)' : 'Requires an online sandbox'}
              className={`px-1.5 py-0.5 rounded disabled:opacity-35 ${
                mode === 'pty' ? 'bg-neutral-600 text-white' : 'text-neutral-400 hover:text-neutral-200'
              }`}
            >
              PTY
            </button>
            <button
              type="button"
              disabled={!sandboxId || !isOnline}
              onClick={() => setMode('http')}
              title={sandboxId ? 'Online HTTP exec fallback' : 'Requires an online sandbox'}
              className={`px-1.5 py-0.5 rounded disabled:opacity-35 ${
                mode === 'http' ? 'bg-neutral-600 text-white' : 'text-neutral-400 hover:text-neutral-200'
              }`}
            >
              HTTP
            </button>
            <button
              type="button"
              onClick={() => setMode('offline')}
              title="Browser-local Linux-compat shell"
              className={`px-1.5 py-0.5 rounded ${
                mode === 'offline' ? 'bg-neutral-600 text-white' : 'text-neutral-400 hover:text-neutral-200'
              }`}
            >
              Local
            </button>
          </div>

          <select
            aria-label="Linux terminal theme"
            value={themeId}
            onChange={(e) => setThemeId(e.target.value as LinuxThemeId)}
            className="bg-black/30 text-neutral-200 text-[10px] font-sans rounded px-1.5 py-1 border border-white/10 focus:outline-none hover:bg-black/45"
          >
            <option value="gnome" className="bg-neutral-900">GNOME</option>
            <option value="ubuntu" className="bg-neutral-900">Ubuntu</option>
            <option value="tty" className="bg-neutral-900">TTY</option>
          </select>

          {!sandboxId && onProvisionSandbox && isOnline && (
            <button
              type="button"
              onClick={() => void onProvisionSandbox()}
              className="px-2 py-1 font-sans text-[10px] font-medium text-neutral-100 bg-white/10 hover:bg-white/20 rounded whitespace-nowrap"
            >
              Online
            </button>
          )}
          {projectFiles && projectFiles.length > 0 && (
            <button
              type="button"
              onClick={handleSyncProjectFiles}
              title="Sync project files into offline VFS"
              aria-label="Sync project files"
              className="p-1.5 rounded text-neutral-300 hover:text-white hover:bg-white/10"
            >
              <FolderSync className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
          {mode === 'offline' && (
            <button
              type="button"
              onClick={handleResetOfflineFs}
              title="Reset offline filesystem"
              aria-label="Reset filesystem"
              className="p-1.5 rounded text-neutral-300 hover:text-white hover:bg-white/10"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
          {onSendOutputToChat && (
            <button
              type="button"
              onClick={handleSendToChat}
              title="Send output to AI chat"
              aria-label="Ask AI to fix"
              className="p-1.5 rounded text-neutral-300 hover:text-white hover:bg-white/10"
            >
              <MessageSquarePlus className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
          {sandboxId && mode !== 'offline' && (
            <button
              type="button"
              disabled={togglingTakeover || !isOnline}
              onClick={() => void handleToggleTakeover()}
              title={takeoverActive ? 'Release manual control' : 'Take manual control'}
              aria-label={takeoverActive ? 'Release control' : 'Take control'}
              className={`p-1.5 rounded disabled:opacity-40 ${
                takeoverActive ? 'text-amber-300 bg-amber-500/20' : 'text-neutral-300 hover:text-white hover:bg-white/10'
              }`}
            >
              <Hand className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={handleStop}
            title="Interrupt (Ctrl+C)"
            aria-label="Interrupt command"
            className="p-1.5 rounded text-neutral-300 hover:text-red-300 hover:bg-white/10"
          >
            <Square className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          {mode === 'pty' && !connected && (
            <button
              type="button"
              onClick={() => setReconnectTick((t) => t + 1)}
              title="Reconnect PTY"
              aria-label="Reconnect PTY"
              className="p-1.5 rounded text-neutral-300 hover:text-white hover:bg-white/10"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              termRef.current?.clear();
              if (mode !== 'pty' && termRef.current) {
                redrawLine(termRef.current, lineBufRef.current, cursorPosRef.current);
              }
            }}
            title="Clear (Ctrl+L)"
            aria-label="Clear terminal"
            className="p-1.5 rounded text-neutral-300 hover:text-white hover:bg-white/10"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          {onToggleExpand && (
            <button
              type="button"
              onClick={onToggleExpand}
              aria-label={expanded ? 'Compact terminal height' : 'Expand terminal height'}
              title={expanded ? 'Compact' : 'Expand'}
              className="p-1.5 rounded text-neutral-300 hover:text-white hover:bg-white/10"
            >
              {expanded ? (
                <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
          )}
        </div>
      </div>

      {syncNotice && (
        <div className="px-3 py-1 bg-black/40 border-b border-white/10 text-neutral-300 font-sans text-[11px] shrink-0">
          {syncNotice}
        </div>
      )}

      {takeoverActive && mode !== 'offline' && (
        <div className="px-3 py-1 bg-amber-950/70 border-b border-amber-800/70 text-amber-200 font-sans text-[11px] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-hidden="true" />
            <span>Manual terminal control active — AI auto-merge paused.</span>
          </span>
          <button
            type="button"
            disabled={togglingTakeover}
            onClick={() => void handleToggleTakeover(false)}
            className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-500/50 text-amber-100 hover:bg-amber-500/30 font-medium whitespace-nowrap"
          >
            Release
          </button>
        </div>
      )}

      {takeoverError && (
        <div role="alert" className="px-3 py-1 bg-red-950/70 border-b border-red-800/80 text-red-200 font-sans text-[11px] shrink-0">
          {takeoverError}
        </div>
      )}

      <div ref={containerRef} data-testid="xterm-terminal" className="flex-1 min-h-0 px-2.5 py-2 overflow-hidden" />

      {/* Mobile Linux extra-key strip (Termux-style) */}
      <div
        aria-label="Mobile terminal keys"
        className="md:hidden flex items-center gap-1 px-1.5 py-1.5 border-t overflow-x-auto no-scrollbar shrink-0"
        style={{ backgroundColor: activeTheme.chrome, borderColor: activeTheme.border }}
      >
        {(
          [
            ['TAB', '\t'],
            ['|', '|'],
            ['/', '/'],
            ['-', '-'],
            ['←', '\x1b[D'],
            ['→', '\x1b[C'],
            ['↑', '\x1b[A'],
            ['↓', '\x1b[B'],
            ['^C', '\x03'],
            ['^L', '\x0c'],
            ['^D', '\x04'],
            ['ESC', '\x1b'],
          ] as const
        ).map(([lbl, seq]) => (
          <button
            key={lbl}
            type="button"
            disabled={mode === 'pty' && !connected}
            onClick={() => sendKey(seq)}
            className="min-h-[32px] min-w-[34px] px-2 text-[11px] font-mono bg-white/10 active:bg-white/25 text-neutral-100 rounded disabled:opacity-40 shrink-0"
          >
            {lbl}
          </button>
        ))}
      </div>
    </div>
  );
}
