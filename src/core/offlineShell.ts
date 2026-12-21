export interface OfflineFsNode {
  type: 'file' | 'dir';
  content?: string;
  updatedAt: string;
}

export interface OfflineSandboxState {
  cwd: string;
  env: Record<string, string>;
  files: Record<string, OfflineFsNode>;
  history: string[];
  aliases?: Record<string, string>;
}

export interface OfflineShellOutput {
  stdout: string;
  stderr: string;
  exitCode: number;
  clear?: boolean;
  evalJsCode?: string;
  state: OfflineSandboxState;
}

export interface OfflineShellOptions {
  color?: boolean;
}

export const OFFLINE_SANDBOX_STORAGE_KEY = 'uab.offlineSandbox.v1';
const MAX_VFS_FILES = 500;
const MAX_VFS_FILE_BYTES = 256 * 1024;
const MAX_HISTORY_ENTRIES = 100;

export const DEFAULT_LINUX_ALIASES: Record<string, string> = {
  ll: 'ls -la',
  la: 'ls -A',
  l: 'ls -lh',
  '..': 'cd ..',
  '...': 'cd ../..',
  cls: 'clear',
};

const BUILTIN_COMMANDS = [
  'ls', 'pwd', 'cd', 'mkdir', 'touch', 'cat', 'head', 'tail', 'wc',
  'grep', 'find', 'cp', 'mv', 'rm', 'tree', 'stat', 'echo', 'env',
  'export', 'unset', 'alias', 'unalias', 'history', 'date', 'whoami',
  'hostname', 'id', 'uname', 'sort', 'uniq', 'cut', 'tr', 'sed',
  'basename', 'dirname', 'realpath', 'which', 'type', 'man', 'seq',
  'yes', 'tee', 'diff', 'du', 'df', 'ps', 'free', 'neofetch',
  'node', 'js', 'json', 'clear', 'help',
] as const;

const MAN_PAGES: Record<string, string> = {
  ls: 'ls [-laAh1] [path] — list directory contents (colorized interactively)',
  cd: 'cd [dir|-] — change working directory (~ home, - previous OLDPWD)',
  pwd: 'pwd — print name of current working directory',
  mkdir: 'mkdir [-p] <dir>... — create directories',
  touch: 'touch <file>... — create empty file or update timestamp',
  cat: 'cat [file]... — concatenate files or stdin to stdout',
  head: 'head [-n N] [file] — output first N lines (default 10)',
  tail: 'tail [-n N] [file] — output last N lines (default 10)',
  wc: 'wc [-l|-w|-c] [file] — print newline, word, and byte counts',
  grep: 'grep [-inv] <pattern> [file] — print lines matching pattern',
  find: 'find [path] [-name glob] [-type f|d] — search files in hierarchy',
  cp: 'cp <src> <dst> — copy file inside browser VFS',
  mv: 'mv <src> <dst> — move or rename file inside browser VFS',
  rm: 'rm [-rf] <path>... — remove files or directories',
  tree: 'tree [dir] — display directory tree',
  stat: 'stat <path> — display file metadata',
  sort: 'sort [-rnu] [file] — sort lines (-r reverse, -n numeric, -u unique)',
  uniq: 'uniq [-ci] [file] — collapse adjacent duplicate lines',
  cut: 'cut -d <delim> -f <list> [file] — extract delimited fields',
  tr: 'tr [-d] <set1> [set2] — translate or delete characters from stdin',
  sed: 'sed "s/old/new/[g]" [file] — stream substitution on lines',
  diff: 'diff <file1> <file2> — compare two files line by line',
  tee: 'tee [-a] <file> — copy stdin to both stdout and file',
  basename: 'basename <path> — strip directory prefix',
  dirname: 'dirname <path> — strip trailing filename',
  realpath: 'realpath <path> — print resolved absolute path',
  which: 'which <cmd> — show whether a command is a builtin/alias',
  alias: 'alias [name=value] — list or define command aliases',
  unalias: 'unalias <name> — remove an alias',
  export: 'export KEY=VAL — set environment variable',
  unset: 'unset KEY — remove environment variable',
  du: 'du [-sh] [path] — estimate VFS storage usage',
  df: 'df [-h] — show browser localStorage quota estimate',
  ps: 'ps — list active browser sandbox pseudo-processes',
  free: 'free [-h] — show browser JS heap usage when exposed',
  neofetch: 'neofetch — print honest browser-VFS system summary',
  seq: 'seq [first] <last> — print a sequence of integers',
  node: 'node -e "<code>" | node <file.js> — run JS in isolated Web Worker',
  json: 'json [file] — pretty-print and validate JSON',
  history: 'history — print command history (supports !! and !N)',
};

export function createDefaultOfflineState(): OfflineSandboxState {
  const now = new Date().toISOString();
  return {
    cwd: '/workspace',
    env: {
      USER: 'user',
      HOSTNAME: 'linux',
      HOME: '/workspace',
      SHELL: '/bin/bash',
      TERM: 'xterm-256color',
      PWD: '/workspace',
      OLDPWD: '/workspace',
      LANG: 'en_US.UTF-8',
      PATH: '/usr/local/bin:/usr/bin:/bin',
    },
    aliases: { ...DEFAULT_LINUX_ALIASES },
    files: {
      '/workspace': { type: 'dir', updatedAt: now },
      '/workspace/README.md': {
        type: 'file',
        updatedAt: now,
        content: [
          '# Linux-Compat Offline Sandbox',
          '',
          'Runs inside your browser with zero internet connection.',
          'Files, directories, env vars, aliases, and history persist in localStorage.',
          '',
          'Try:',
          '  ll',
          '  tree',
          '  cat README.md | grep -in linux | wc -l',
          '  man grep',
          '  node -e "console.log(2 + 2)"',
          '  neofetch',
          '',
        ].join('\n'),
      },
      '/workspace/hello.js': {
        type: 'file',
        updatedAt: now,
        content: 'const items = ["linux", "offline", "sandbox"];\nconsole.log(items.join(" -> "));\n',
      },
    },
    history: [],
  };
}

export function normalizeVfsPath(cwd: string, targetPath: string): string {
  const raw = String(targetPath || '').trim();
  const joined =
    !raw || raw === '~'
      ? '/workspace'
      : raw.startsWith('~/')
      ? `/workspace/${raw.slice(2)}`
      : raw.startsWith('/')
      ? raw
      : `${cwd === '/' ? '' : cwd}/${raw}`;

  const parts: string[] = [];
  for (const part of joined.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  return parts.length === 0 ? '/' : `/${parts.join('/')}`;
}

function parentDirOf(absPath: string): string {
  if (absPath === '/') return '/';
  const idx = absPath.lastIndexOf('/');
  return idx <= 0 ? '/' : absPath.slice(0, idx);
}

function baseNameOf(absPath: string): string {
  if (absPath === '/') return '/';
  const idx = absPath.lastIndexOf('/');
  return absPath.slice(idx + 1);
}

function formatHumanBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}K`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}M`;
}

function formatLsDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Jan 01 00:00';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${months[d.getMonth()]} ${day} ${hh}:${mm}`;
}

function ensureDirChain(files: Record<string, OfflineFsNode>, absDir: string, now: string): void {
  const parts = absDir.split('/').filter(Boolean);
  let cur = '';
  if (!files['/']) files['/'] = { type: 'dir', updatedAt: now };
  for (const p of parts) {
    cur += `/${p}`;
    if (!files[cur]) {
      files[cur] = { type: 'dir', updatedAt: now };
    }
  }
}

export function listDirEntries(files: Record<string, OfflineFsNode>, absDir: string): string[] {
  const prefix = absDir === '/' ? '/' : `${absDir}/`;
  const names = new Set<string>();
  for (const k of Object.keys(files)) {
    if (k === absDir || !k.startsWith(prefix)) continue;
    const rest = k.slice(prefix.length);
    const first = rest.split('/')[0];
    if (first) names.add(first);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

export function syncFilesIntoOfflineState(
  state: OfflineSandboxState,
  projectFiles: Array<{ path: string; content: string; isBinary?: boolean }>
): { state: OfflineSandboxState; syncedCount: number; skippedCount: number } {
  const now = new Date().toISOString();
  const nextFiles: Record<string, OfflineFsNode> = { ...state.files };
  ensureDirChain(nextFiles, '/workspace', now);

  let syncedCount = 0;
  let skippedCount = 0;
  for (const f of projectFiles) {
    if (f.isBinary || typeof f.content !== 'string') {
      skippedCount += 1;
      continue;
    }
    if (f.content.length > MAX_VFS_FILE_BYTES) {
      skippedCount += 1;
      continue;
    }
    if (Object.keys(nextFiles).length >= MAX_VFS_FILES) {
      skippedCount += 1;
      continue;
    }
    const cleanRel = f.path.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!cleanRel || cleanRel.includes('..')) {
      skippedCount += 1;
      continue;
    }
    const absPath = normalizeVfsPath('/workspace', cleanRel);
    ensureDirChain(nextFiles, parentDirOf(absPath), now);
    nextFiles[absPath] = { type: 'file', content: f.content, updatedAt: now };
    syncedCount += 1;
  }

  return {
    state: {
      ...state,
      files: nextFiles,
    },
    syncedCount,
    skippedCount,
  };
}

export function tokenizeCommand(input: string, env: Record<string, string>): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let escaped = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (quote === '"' && ch === '$') {
        const rest = input.slice(i);
        const match = rest.match(/^\$(?:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)\})/);
        if (match) {
          current += env[match[1] || match[2]] ?? '';
          i += match[0].length - 1;
        } else {
          current += ch;
        }
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '$') {
      const rest = input.slice(i);
      const match = rest.match(/^\$(?:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)\})/);
      if (match) {
        current += env[match[1] || match[2]] ?? '';
        i += match[0].length - 1;
        continue;
      }
    }
    if (ch === ' ' || ch === '\t') {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

function splitChainedCommands(input: string): Array<{ segment: string; op: 'start' | '&&' | '||' | ';' }> {
  const segments: Array<{ segment: string; op: 'start' | '&&' | '||' | ';' }> = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let nextOp: 'start' | '&&' | '||' | ';' = 'start';

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote) {
      current += ch;
      if (ch === quote && input[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ';') {
      if (current.trim()) segments.push({ segment: current.trim(), op: nextOp });
      current = '';
      nextOp = ';';
      continue;
    }
    if (ch === '&' && input[i + 1] === '&') {
      if (current.trim()) segments.push({ segment: current.trim(), op: nextOp });
      current = '';
      nextOp = '&&';
      i += 1;
      continue;
    }
    if (ch === '|' && input[i + 1] === '|') {
      if (current.trim()) segments.push({ segment: current.trim(), op: nextOp });
      current = '';
      nextOp = '||';
      i += 1;
      continue;
    }
    current += ch;
  }
  if (current.trim()) segments.push({ segment: current.trim(), op: nextOp });
  return segments;
}

function splitPipes(segment: string): string[] {
  const stages: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    if (quote) {
      current += ch;
      if (ch === quote && segment[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '|') {
      if (current.trim()) stages.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) stages.push(current.trim());
  return stages;
}

function extractRedirection(stage: string): { cmd: string; redirectFile: string | null; append: boolean } {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < stage.length; i += 1) {
    const ch = stage[i];
    if (quote) {
      if (ch === quote && stage[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '>') {
      const append = stage[i + 1] === '>';
      const target = stage.slice(i + (append ? 2 : 1)).trim();
      return {
        cmd: stage.slice(0, i).trim(),
        redirectFile: target || null,
        append,
      };
    }
  }
  return { cmd: stage, redirectFile: null, append: false };
}

const OFFLINE_UNAVAILABLE_BINARIES: Record<string, string> = {
  python3: 'Python runtime is not bundled offline in the browser (to avoid a 30MB+ WASM download). Switch to Online Sandbox mode or run python3 via your local CLI bridge.',
  python: 'Python runtime is not bundled offline in the browser. Switch to Online Sandbox mode or use your local machine.',
  git: 'Git binary requires the Online Sandbox server or your local workstation CLI bridge.',
  npm: 'npm package installs require internet access and the Online Sandbox server.',
  npx: 'npx requires internet access and the Online Sandbox server.',
  bun: 'bun requires the Online Sandbox server or local workstation.',
  curl: 'curl cannot make live network requests while in Offline Sandbox mode.',
  wget: 'wget cannot make live network requests while in Offline Sandbox mode.',
  gcc: 'GCC compiler requires the Online Sandbox server or local workstation.',
  'g++': 'G++ compiler requires the Online Sandbox server or local workstation.',
  make: 'GNU Make requires the Online Sandbox server or local workstation.',
  docker: 'Docker is unavailable inside the browser offline sandbox.',
  apt: 'apt package management requires a real Linux container (switch to PTY/HTTP Online Sandbox mode).',
  sudo: 'Privilege escalation is disabled inside the browser offline sandbox.',
  ssh: 'SSH requires network access (switch to Online Sandbox mode or use your local terminal).',
};

function renderTree(files: Record<string, OfflineFsNode>, root: string, prefix = '', color = false): string[] {
  const entries = listDirEntries(files, root);
  const lines: string[] = [];
  entries.forEach((name, idx) => {
    const isLast = idx === entries.length - 1;
    const connector = isLast ? '└── ' : '├── ';
    const full = normalizeVfsPath(root, name);
    const node = files[full];
    const isDir = node?.type === 'dir';
    const label = color && isDir ? `\x1b[1;34m${name}\x1b[0m/` : `${name}${isDir ? '/' : ''}`;
    lines.push(`${prefix}${connector}${label}`);
    if (isDir) {
      lines.push(...renderTree(files, full, `${prefix}${isLast ? '    ' : '│   '}`, color));
    }
  });
  return lines;
}

function colorizeLsName(name: string, type: 'file' | 'dir', color: boolean): string {
  if (!color) return type === 'dir' ? `${name}/` : name;
  if (type === 'dir') return `\x1b[1;34m${name}\x1b[0m/`;
  if (/\.(sh|js|mjs|ts|tsx|py)$/i.test(name)) return `\x1b[1;32m${name}\x1b[0m`;
  if (/\.(zip|tar|gz|png|jpg|svg|webp)$/i.test(name)) return `\x1b[1;35m${name}\x1b[0m`;
  return name;
}

function readTextInput(
  fileArg: string | undefined,
  stdin: string,
  cwd: string,
  files: Record<string, OfflineFsNode>,
  cmdName: string
): { content: string; error?: string } {
  if (!fileArg || fileArg === '-') return { content: stdin };
  const abs = normalizeVfsPath(cwd, fileArg);
  const node = files[abs];
  if (!node) return { content: '', error: `${cmdName}: ${fileArg}: No such file or directory\n` };
  if (node.type === 'dir') return { content: '', error: `${cmdName}: ${fileArg}: Is a directory\n` };
  return { content: node.content ?? '' };
}

function parseLines(text: string): string[] {
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function computeDirBytes(files: Record<string, OfflineFsNode>, root: string): number {
  const prefix = root === '/' ? '/' : `${root}/`;
  let total = 0;
  for (const [key, node] of Object.entries(files)) {
    if (key === root || key.startsWith(prefix)) {
      if (node.type === 'file') total += node.content?.length ?? 0;
    }
  }
  return total;
}

function expandHistoryBang(input: string, history: string[]): string {
  const trimmed = input.trim();
  if (trimmed === '!!' && history.length > 0) {
    return history[history.length - 1];
  }
  const idxMatch = trimmed.match(/^!(\d+)$/);
  if (idxMatch) {
    const idx = Number(idxMatch[1]) - 1;
    if (idx >= 0 && idx < history.length) return history[idx];
  }
  return input;
}

function expandAlias(stageStr: string, aliases: Record<string, string>): string {
  const trimmed = stageStr.trimStart();
  const match = trimmed.match(/^([^\s|>;]+)(.*)$/s);
  if (!match) return stageStr;
  const [, first, rest] = match;
  if (aliases[first]) {
    return `${aliases[first]}${rest}`;
  }
  return stageStr;
}

function runSingleStage(
  stageStr: string,
  stdin: string,
  state: OfflineSandboxState,
  opts: { allowColor: boolean }
): { stdout: string; stderr: string; exitCode: number; clear?: boolean; evalJsCode?: string; state: OfflineSandboxState } {
  const aliases = state.aliases ?? DEFAULT_LINUX_ALIASES;
  const expandedStage = expandAlias(stageStr, aliases);
  const { cmd: rawCmd, redirectFile, append } = extractRedirection(expandedStage);
  const useColor = opts.allowColor && !redirectFile;
  const tokens = tokenizeCommand(rawCmd, state.env);
  if (tokens.length === 0) {
    return { stdout: '', stderr: '', exitCode: 0, state };
  }

  // Inline VAR=VAL assignment when no command follows
  if (tokens.every((t) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(t))) {
    const nextEnv = { ...state.env };
    for (const t of tokens) {
      const eq = t.indexOf('=');
      nextEnv[t.slice(0, eq)] = t.slice(eq + 1);
    }
    return { stdout: '', stderr: '', exitCode: 0, state: { ...state, env: nextEnv } };
  }

  const cmd = tokens[0];
  const args = tokens.slice(1);
  const now = new Date().toISOString();
  let files = state.files;
  let cwd = state.cwd;
  let env = state.env;
  let nextAliases = aliases;
  let stdout = '';
  let stderr = '';
  let exitCode = 0;
  let clear = false;
  let evalJsCode: string | undefined;

  const ensureMutFiles = () => {
    if (files === state.files) files = { ...state.files };
    return files;
  };

  if (cmd === 'help') {
    stdout = [
      'GNU/Linux-style Browser Sandbox Shell (offline VFS + isolated JS Worker)',
      'Files:   ls [-laAh1]  cd [dir|-]  pwd  mkdir [-p]  touch  cat  stat  tree',
      '         cp  mv  rm [-rf]  find [-name glob] [-type f|d]  du [-sh]  df [-h]',
      'Text:    head [-n N]  tail [-n N]  wc [-lwc]  grep [-inv]  sort [-rnu]',
      '         uniq [-ci]  cut -d D -f F  tr [-d]  sed s/a/b/g  diff  tee [-a]',
      'Paths:   basename  dirname  realpath  seq  yes  echo [-n]',
      'Shell:   env  export K=V  unset K  alias  unalias  which  type  man <cmd>',
      '         history  !!  !N  whoami  hostname  id  uname [-a]  date  ps  free',
      '         neofetch  clear  help',
      'Code:    node -e "<code>"  |  node <file.js>  |  js "<code>"  |  json [file]',
      'Ops:     |  >  >>  &&  ||  ;  quotes  $VAR',
      '',
      'Note: Native binaries (git, npm, python3, gcc, curl, apt, sudo) need Online Sandbox.',
      '',
    ].join('\n');
  } else if (cmd === 'man') {
    const topic = args[0];
    if (!topic) {
      stderr = 'What manual page do you want?\nFor example, try "man ls".\n';
      exitCode = 1;
    } else if (MAN_PAGES[topic]) {
      stdout = `${topic.toUpperCase()}(1)                  User Commands\n\nSYNOPSIS\n    ${MAN_PAGES[topic]}\n`;
    } else {
      stderr = `No manual entry for ${topic}\n`;
      exitCode = 16;
    }
  } else if (cmd === 'clear') {
    clear = true;
  } else if (cmd === 'pwd') {
    stdout = `${cwd}\n`;
  } else if (cmd === 'whoami') {
    stdout = `${env.USER || 'user'}\n`;
  } else if (cmd === 'hostname') {
    stdout = `${env.HOSTNAME || 'linux'}\n`;
  } else if (cmd === 'id') {
    const u = env.USER || 'user';
    stdout = `uid=1000(${u}) gid=1000(${u}) groups=1000(${u}),27(sudo)\n`;
  } else if (cmd === 'uname') {
    stdout = args.includes('-a')
      ? `Linux-compat ${env.HOSTNAME || 'linux'} 1.0-browser-vfs #1 Browser-JS GNU-style\n`
      : 'Linux-compat\n';
  } else if (cmd === 'date') {
    stdout = `${new Date().toString()}\n`;
  } else if (cmd === 'echo') {
    const noNewline = args[0] === '-n';
    const text = (noNewline ? args.slice(1) : args).join(' ');
    stdout = noNewline ? text : `${text}\n`;
  } else if (cmd === 'env') {
    stdout = Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n') + '\n';
  } else if (cmd === 'export') {
    env = { ...env };
    for (const a of args) {
      const eq = a.indexOf('=');
      if (eq > 0) env[a.slice(0, eq)] = a.slice(eq + 1);
    }
  } else if (cmd === 'unset') {
    env = { ...env };
    for (const k of args) delete env[k];
  } else if (cmd === 'alias') {
    if (args.length === 0) {
      stdout = Object.entries(nextAliases)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `alias ${k}='${v}'`)
        .join('\n') + (Object.keys(nextAliases).length ? '\n' : '');
    } else {
      nextAliases = { ...nextAliases };
      for (const a of args) {
        const eq = a.indexOf('=');
        if (eq > 0) {
          nextAliases[a.slice(0, eq)] = a.slice(eq + 1);
        } else if (nextAliases[a]) {
          stdout += `alias ${a}='${nextAliases[a]}'\n`;
        } else {
          stderr += `bash: alias: ${a}: not found\n`;
          exitCode = 1;
        }
      }
    }
  } else if (cmd === 'unalias') {
    if (!args[0]) {
      stderr = 'unalias: usage: unalias name\n';
      exitCode = 2;
    } else {
      nextAliases = { ...nextAliases };
      for (const k of args) {
        if (k in nextAliases) delete nextAliases[k];
        else {
          stderr += `bash: unalias: ${k}: not found\n`;
          exitCode = 1;
        }
      }
    }
  } else if (cmd === 'which' || cmd === 'type') {
    if (!args[0]) {
      exitCode = 1;
    } else {
      for (const name of args) {
        if (name in nextAliases) {
          stdout += cmd === 'type' ? `${name} is aliased to '${nextAliases[name]}'\n` : `${name}: alias '${nextAliases[name]}'\n`;
        } else if ((BUILTIN_COMMANDS as readonly string[]).includes(name)) {
          stdout += cmd === 'type' ? `${name} is a shell builtin\n` : `/usr/bin/${name}\n`;
        } else {
          stderr += `${name}: not found\n`;
          exitCode = 1;
        }
      }
    }
  } else if (cmd === 'history') {
    stdout = state.history.map((h, i) => `${String(i + 1).padStart(4)}  ${h}`).join('\n') + (state.history.length ? '\n' : '');
  } else if (cmd === 'ps') {
    stdout = [
      '  PID TTY          TIME CMD',
      '    1 pts/0    00:00:00 bash (offline-vfs)',
      '    2 pts/0    00:00:00 js-worker (on-demand)',
      '',
    ].join('\n');
  } else if (cmd === 'free') {
    const perf = (globalThis as { performance?: { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } } }).performance;
    if (perf?.memory) {
      const used = formatHumanBytes(perf.memory.usedJSHeapSize);
      const total = formatHumanBytes(perf.memory.jsHeapSizeLimit);
      stdout = `               total        used\nJS Heap:     ${total.padStart(7)}     ${used.padStart(7)}\n`;
    } else {
      stdout = 'Browser does not expose memory stats in this engine.\n';
    }
  } else if (cmd === 'du') {
    const targetArg = args.find((a) => !a.startsWith('-')) || cwd;
    const abs = normalizeVfsPath(cwd, targetArg);
    if (!files[abs]) {
      stderr = `du: cannot access '${targetArg}': No such file or directory\n`;
      exitCode = 1;
    } else {
      const bytes = computeDirBytes(files, abs);
      stdout = `${args.some((a) => a.includes('h')) ? formatHumanBytes(bytes) : bytes}\t${targetArg}\n`;
    }
  } else if (cmd === 'df') {
    const used = computeDirBytes(files, '/');
    const approxQuota = 5 * 1024 * 1024;
    const pct = Math.min(100, Math.round((used / approxQuota) * 100));
    stdout = [
      'Filesystem       Size  Used  Use% Mounted on',
      `localStorage     ${formatHumanBytes(approxQuota).padStart(4)}  ${formatHumanBytes(used).padStart(4)}  ${String(pct).padStart(3)}% /workspace`,
      '',
    ].join('\n');
  } else if (cmd === 'neofetch') {
    const fileCount = Object.values(files).filter((n) => n.type === 'file').length;
    const dirCount = Object.values(files).filter((n) => n.type === 'dir').length;
    const user = env.USER || 'user';
    const host = env.HOSTNAME || 'linux';
    const lines = [
      `      .--.        ${user}@${host}`,
      `     |o_o |       ${'-'.repeat(user.length + host.length + 1)}`,
      `     |:_/ |       OS: Browser Virtual FS (Linux-compat)`,
      `    //   \\ \\      Shell: /bin/bash (offline)`,
      `   (|     | )     Runtime: Isolated JS Web Worker`,
      `  /'\\_   _/'\\     VFS: ${fileCount} files, ${dirCount} dirs`,
      `  \\___)=(___/     CWD: ${cwd}`,
      '',
    ];
    stdout = useColor
      ? lines
          .map((l, idx) =>
            idx < 7 ? l.replace(/^(.{18})/, '\x1b[1;34m$1\x1b[0m') : l
          )
          .join('\n')
      : lines.join('\n');
  } else if (cmd === 'cd') {
    const rawTarget = args[0];
    const target = rawTarget === '-' ? env.OLDPWD || '/workspace' : normalizeVfsPath(cwd, rawTarget || '/workspace');
    const node = files[target];
    if (!node) {
      stderr = `bash: cd: ${rawTarget || target}: No such file or directory\n`;
      exitCode = 1;
    } else if (node.type !== 'dir') {
      stderr = `bash: cd: ${rawTarget}: Not a directory\n`;
      exitCode = 1;
    } else {
      if (rawTarget === '-') stdout = `${target}\n`;
      env = { ...env, OLDPWD: cwd, PWD: target };
      cwd = target;
    }
  } else if (cmd === 'ls') {
    const flags = args.filter((a) => a.startsWith('-')).join('');
    const showAll = flags.includes('a') || flags.includes('A');
    const includeDots = flags.includes('a');
    const longFmt = flags.includes('l');
    const human = flags.includes('h');
    const onePerLine = flags.includes('1');
    const targetArg = args.find((a) => !a.startsWith('-'));
    const target = normalizeVfsPath(cwd, targetArg || cwd);
    const node = files[target];
    if (!node) {
      stderr = `ls: cannot access '${targetArg || target}': No such file or directory\n`;
      exitCode = 1;
    } else if (node.type === 'file') {
      stdout = `${colorizeLsName(baseNameOf(target), 'file', useColor)}\n`;
    } else {
      const names = listDirEntries(files, target).filter((n) => showAll || !n.startsWith('.'));
      const owner = env.USER || 'user';
      if (longFmt) {
        const rows: string[] = [];
        if (includeDots) {
          rows.push(`drwxr-xr-x 2 ${owner} ${owner} ${human ? ' 4.0K' : ' 4096'} ${formatLsDate(node.updatedAt)} ${useColor ? '\x1b[1;34m.\x1b[0m' : '.'}`);
          const parent = files[parentDirOf(target)] ?? node;
          rows.push(`drwxr-xr-x 2 ${owner} ${owner} ${human ? ' 4.0K' : ' 4096'} ${formatLsDate(parent.updatedAt)} ${useColor ? '\x1b[1;34m..\x1b[0m' : '..'}`);
        }
        for (const n of names) {
          const full = normalizeVfsPath(target, n);
          const entry = files[full];
          const sizeBytes = entry?.type === 'file' ? (entry.content?.length ?? 0) : 4096;
          const sizeStr = human ? formatHumanBytes(sizeBytes).padStart(5) : String(sizeBytes).padStart(5);
          const kind = entry?.type === 'dir' ? 'drwxr-xr-x' : '-rw-r--r--';
          rows.push(`${kind} 1 ${owner} ${owner} ${sizeStr} ${formatLsDate(entry?.updatedAt || now)} ${colorizeLsName(n, entry?.type || 'file', useColor)}`);
        }
        stdout = rows.join('\n') + (rows.length ? '\n' : '');
      } else {
        const formatted = names.map((n) => {
          const full = normalizeVfsPath(target, n);
          return colorizeLsName(n, files[full]?.type || 'file', useColor);
        });
        stdout = formatted.join(onePerLine ? '\n' : '  ') + (formatted.length ? '\n' : '');
      }
    }
  } else if (cmd === 'tree') {
    const targetArg = args.find((a) => !a.startsWith('-'));
    const target = normalizeVfsPath(cwd, targetArg || cwd);
    if (!files[target] || files[target].type !== 'dir') {
      stderr = `tree: '${targetArg || target}': Not a directory\n`;
      exitCode = 1;
    } else {
      const header = useColor ? `\x1b[1;34m${target}\x1b[0m` : target;
      stdout = `${header}\n${renderTree(files, target, '', useColor).join('\n')}\n`;
    }
  } else if (cmd === 'mkdir') {
    const targets = args.filter((a) => !a.startsWith('-'));
    if (targets.length === 0) {
      stderr = 'mkdir: missing operand\n';
      exitCode = 1;
    } else {
      const mut = ensureMutFiles();
      for (const t of targets) {
        ensureDirChain(mut, normalizeVfsPath(cwd, t), now);
      }
    }
  } else if (cmd === 'touch') {
    if (args.length === 0) {
      stderr = 'touch: missing file operand\n';
      exitCode = 1;
    } else {
      const mut = ensureMutFiles();
      for (const t of args) {
        const abs = normalizeVfsPath(cwd, t);
        ensureDirChain(mut, parentDirOf(abs), now);
        mut[abs] = mut[abs] ? { ...mut[abs], updatedAt: now } : { type: 'file', content: '', updatedAt: now };
      }
    }
  } else if (cmd === 'cat') {
    if (args.length === 0) {
      stdout = stdin;
    } else {
      const parts: string[] = [];
      for (const t of args) {
        const res = readTextInput(t, stdin, cwd, files, 'cat');
        if (res.error) {
          stderr += res.error;
          exitCode = 1;
        } else {
          parts.push(res.content);
        }
      }
      stdout = parts.join('');
    }
  } else if (cmd === 'stat') {
    const t = args[0];
    if (!t) {
      stderr = 'stat: missing operand\n';
      exitCode = 1;
    } else {
      const abs = normalizeVfsPath(cwd, t);
      const node = files[abs];
      if (!node) {
        stderr = `stat: cannot stat '${t}': No such file or directory\n`;
        exitCode = 1;
      } else {
        stdout = `  File: ${abs}\n  Size: ${node.content?.length ?? 0}\t\tType: ${node.type}\nAccess: ${node.type === 'dir' ? '0755/drwxr-xr-x' : '0644/-rw-r--r--'}\nModify: ${node.updatedAt}\n`;
      }
    }
  } else if (cmd === 'basename') {
    stdout = args[0] ? `${baseNameOf(args[0].replace(/\/+$/, '') || '/')}\n` : '';
  } else if (cmd === 'dirname') {
    stdout = args[0] ? `${parentDirOf(args[0].replace(/\/+$/, '') || '/')}\n` : '';
  } else if (cmd === 'realpath') {
    stdout = args[0] ? `${normalizeVfsPath(cwd, args[0])}\n` : `${cwd}\n`;
  } else if (cmd === 'seq') {
    const a = args.length >= 2 ? Number(args[0]) : 1;
    const b = args.length >= 2 ? Number(args[1]) : Number(args[0] || 0);
    if (Number.isFinite(a) && Number.isFinite(b) && Math.abs(b - a) <= 1000) {
      const step = a <= b ? 1 : -1;
      const out: string[] = [];
      for (let i = a; step > 0 ? i <= b : i >= b; i += step) out.push(String(i));
      stdout = out.length ? `${out.join('\n')}\n` : '';
    } else {
      stderr = 'seq: invalid or too large range (max 1000)\n';
      exitCode = 1;
    }
  } else if (cmd === 'yes') {
    const word = args.join(' ') || 'y';
    stdout = Array.from({ length: 50 }, () => word).join('\n') + '\n';
  } else if (cmd === 'tee') {
    const appendMode = args.includes('-a');
    const target = args.find((a) => !a.startsWith('-'));
    stdout = stdin;
    if (target) {
      const abs = normalizeVfsPath(cwd, target);
      const mut = ensureMutFiles();
      ensureDirChain(mut, parentDirOf(abs), now);
      const prev = appendMode && mut[abs]?.type === 'file' ? mut[abs].content ?? '' : '';
      mut[abs] = { type: 'file', content: prev + stdin, updatedAt: now };
    }
  } else if (cmd === 'head' || cmd === 'tail') {
    let n = 10;
    const filesArgs: string[] = [];
    for (let i = 0; i < args.length; i += 1) {
      if (args[i] === '-n' && args[i + 1]) {
        n = Math.max(0, Number(args[i + 1]) || 10);
        i += 1;
      } else if (/^-\d+$/.test(args[i])) {
        n = Math.max(0, Number(args[i].slice(1)) || 10);
      } else {
        filesArgs.push(args[i]);
      }
    }
    const read = readTextInput(filesArgs[0], stdin, cwd, files, cmd);
    if (read.error) {
      stderr = read.error;
      exitCode = 1;
    } else {
      const lines = parseLines(read.content);
      const sliced = cmd === 'head' ? lines.slice(0, n) : lines.slice(-n);
      stdout = sliced.length > 0 ? `${sliced.join('\n')}\n` : '';
    }
  } else if (cmd === 'wc') {
    const flags = args.filter((a) => a.startsWith('-')).map((a) => a.replace(/^-+/, '')).join('');
    const fileArg = args.find((a) => !a.startsWith('-'));
    const read = readTextInput(fileArg, stdin, cwd, files, 'wc');
    if (read.error) {
      stderr = read.error;
      exitCode = 1;
    } else {
      const content = read.content;
      const lines = content ? content.split('\n').length - (content.endsWith('\n') ? 1 : 0) : 0;
      const words = content.trim() ? content.trim().split(/\s+/).length : 0;
      const bytes = content.length;
      if (flags === 'l') stdout = `${lines}\n`;
      else if (flags === 'w') stdout = `${words}\n`;
      else if (flags === 'c') stdout = `${bytes}\n`;
      else stdout = `${lines} ${words} ${bytes}${fileArg ? ` ${fileArg}` : ''}\n`;
    }
  } else if (cmd === 'sort') {
    const flags = args.filter((a) => a.startsWith('-')).join('');
    const fileArg = args.find((a) => !a.startsWith('-'));
    const read = readTextInput(fileArg, stdin, cwd, files, 'sort');
    if (read.error) {
      stderr = read.error;
      exitCode = 1;
    } else {
      let lines = parseLines(read.content);
      if (flags.includes('n')) lines.sort((a, b) => Number(a) - Number(b));
      else lines.sort((a, b) => a.localeCompare(b));
      if (flags.includes('r')) lines.reverse();
      if (flags.includes('u')) lines = Array.from(new Set(lines));
      stdout = lines.length ? `${lines.join('\n')}\n` : '';
    }
  } else if (cmd === 'uniq') {
    const flags = args.filter((a) => a.startsWith('-')).join('');
    const fileArg = args.find((a) => !a.startsWith('-'));
    const read = readTextInput(fileArg, stdin, cwd, files, 'uniq');
    if (read.error) {
      stderr = read.error;
      exitCode = 1;
    } else {
      const lines = parseLines(read.content);
      const out: string[] = [];
      let i = 0;
      while (i < lines.length) {
        let count = 1;
        const keyA = flags.includes('i') ? lines[i].toLowerCase() : lines[i];
        while (i + count < lines.length) {
          const keyB = flags.includes('i') ? lines[i + count].toLowerCase() : lines[i + count];
          if (keyA !== keyB) break;
          count += 1;
        }
        out.push(flags.includes('c') ? `${String(count).padStart(7)} ${lines[i]}` : lines[i]);
        i += count;
      }
      stdout = out.length ? `${out.join('\n')}\n` : '';
    }
  } else if (cmd === 'cut') {
    let delim = '\t';
    let fieldSpec = '';
    const fileArgs: string[] = [];
    for (let i = 0; i < args.length; i += 1) {
      if (args[i] === '-d' && args[i + 1]) { delim = args[i + 1]; i += 1; }
      else if (args[i].startsWith('-d')) delim = args[i].slice(2);
      else if (args[i] === '-f' && args[i + 1]) { fieldSpec = args[i + 1]; i += 1; }
      else if (args[i].startsWith('-f')) fieldSpec = args[i].slice(2);
      else fileArgs.push(args[i]);
    }
    const read = readTextInput(fileArgs[0], stdin, cwd, files, 'cut');
    if (read.error) {
      stderr = read.error;
      exitCode = 1;
    } else if (!fieldSpec) {
      stderr = 'cut: you must specify a list of fields (-f)\n';
      exitCode = 1;
    } else {
      const indices = fieldSpec.split(',').map((s) => Number(s) - 1).filter((n) => n >= 0);
      const lines = parseLines(read.content).map((line) => {
        const parts = line.split(delim);
        return indices.map((idx) => parts[idx] ?? '').join(delim);
      });
      stdout = lines.length ? `${lines.join('\n')}\n` : '';
    }
  } else if (cmd === 'tr') {
    const deleteMode = args[0] === '-d';
    const set1 = deleteMode ? args[1] || '' : args[0] || '';
    const set2 = deleteMode ? '' : args[1] || '';
    if (!set1) {
      stderr = 'tr: missing operand\n';
      exitCode = 1;
    } else {
      let out = '';
      for (const ch of stdin) {
        const idx = set1.indexOf(ch);
        if (idx === -1) out += ch;
        else if (!deleteMode) out += set2[Math.min(idx, set2.length - 1)] ?? ch;
      }
      stdout = out;
    }
  } else if (cmd === 'sed') {
    const expr = args[0] || '';
    const fileArg = args[1];
    const m = expr.match(/^s(.)(.*?)\1(.*?)\1([gi]*)$/);
    if (!m) {
      stderr = 'sed: supported form is s/pattern/replacement/[gi]\n';
      exitCode = 1;
    } else {
      const read = readTextInput(fileArg, stdin, cwd, files, 'sed');
      if (read.error) {
        stderr = read.error;
        exitCode = 1;
      } else {
        const [, , pat, rep, flags] = m;
        let re: RegExp;
        try { re = new RegExp(pat, flags); } catch { re = new RegExp(pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags); }
        stdout = parseLines(read.content).map((line) => line.replace(re, rep)).join('\n') + (read.content ? '\n' : '');
      }
    }
  } else if (cmd === 'diff') {
    if (args.length < 2) {
      stderr = 'diff: missing operand (usage: diff <file1> <file2>)\n';
      exitCode = 2;
    } else {
      const f1 = readTextInput(args[0], '', cwd, files, 'diff');
      const f2 = readTextInput(args[1], '', cwd, files, 'diff');
      if (f1.error || f2.error) {
        stderr = `${f1.error || ''}${f2.error || ''}`;
        exitCode = 2;
      } else {
        const a = parseLines(f1.content);
        const b = parseLines(f2.content);
        const maxLen = Math.max(a.length, b.length);
        const out: string[] = [];
        for (let i = 0; i < maxLen; i += 1) {
          if (a[i] !== b[i]) {
            if (a[i] !== undefined) out.push(`- ${a[i]}`);
            if (b[i] !== undefined) out.push(`+ ${b[i]}`);
          }
        }
        stdout = out.length ? `--- ${args[0]}\n+++ ${args[1]}\n${out.join('\n')}\n` : '';
        exitCode = out.length ? 1 : 0;
      }
    }
  } else if (cmd === 'grep') {
    const flags = args.filter((a) => a.startsWith('-')).join('');
    const nonFlags = args.filter((a) => !a.startsWith('-'));
    const pattern = nonFlags[0];
    const targetFile = nonFlags[1];
    if (!pattern) {
      stderr = 'grep: missing search pattern\n';
      exitCode = 1;
    } else {
      const read = readTextInput(targetFile, stdin, cwd, files, 'grep');
      if (read.error) {
        stderr = read.error;
        exitCode = 1;
      } else {
        let re: RegExp;
        try {
          re = new RegExp(pattern, flags.includes('i') ? 'i' : '');
        } catch {
          re = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags.includes('i') ? 'i' : '');
        }
        const invert = flags.includes('v');
        const matched: string[] = [];
        read.content.split(/\r?\n/).forEach((line, idx, arr) => {
          if (idx === arr.length - 1 && line === '') return;
          const hit = re.test(line);
          if (invert ? !hit : hit) {
            matched.push(flags.includes('n') ? `${idx + 1}:${line}` : line);
          }
        });
        stdout = matched.length ? `${matched.join('\n')}\n` : '';
        exitCode = matched.length ? 0 : 1;
      }
    }
  } else if (cmd === 'find') {
    const rootArg = args[0] && !args[0].startsWith('-') ? args[0] : '.';
    const root = normalizeVfsPath(cwd, rootArg);
    const nameIdx = args.indexOf('-name');
    const namePat = nameIdx >= 0 ? args[nameIdx + 1] : null;
    const typeIdx = args.indexOf('-type');
    const typeFilter = typeIdx >= 0 ? args[typeIdx + 1] : null;
    const patRe = namePat
      ? new RegExp(`^${namePat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`)
      : null;
    const prefix = root === '/' ? '/' : `${root}/`;
    const hits = Object.keys(files)
      .filter((k) => k === root || k.startsWith(prefix))
      .filter((k) => (!patRe ? true : patRe.test(baseNameOf(k))))
      .filter((k) => {
        if (typeFilter === 'f') return files[k]?.type === 'file';
        if (typeFilter === 'd') return files[k]?.type === 'dir';
        return true;
      })
      .sort();
    stdout = hits.length ? `${hits.join('\n')}\n` : '';
  } else if (cmd === 'rm') {
    const recursive = args.some((a) => a.includes('r') || a.includes('R'));
    const targets = args.filter((a) => !a.startsWith('-'));
    if (targets.length === 0) {
      stderr = 'rm: missing operand\n';
      exitCode = 1;
    } else {
      const mut = ensureMutFiles();
      for (const t of targets) {
        const abs = normalizeVfsPath(cwd, t);
        if (abs === '/' || abs === '/workspace') {
          stderr += `rm: refusing to remove '${abs}'\n`;
          exitCode = 1;
          continue;
        }
        const node = mut[abs];
        if (!node) {
          if (!args.some((a) => a.includes('f'))) {
            stderr += `rm: cannot remove '${t}': No such file or directory\n`;
            exitCode = 1;
          }
          continue;
        }
        if (node.type === 'dir') {
          if (!recursive) {
            stderr += `rm: cannot remove '${t}': Is a directory (use -r)\n`;
            exitCode = 1;
            continue;
          }
          const prefix = `${abs}/`;
          for (const key of Object.keys(mut)) {
            if (key === abs || key.startsWith(prefix)) delete mut[key];
          }
        } else {
          delete mut[abs];
        }
      }
    }
  } else if (cmd === 'cp' || cmd === 'mv') {
    const [srcArg, dstArg] = args.filter((a) => !a.startsWith('-'));
    if (!srcArg || !dstArg) {
      stderr = `${cmd}: missing file operand\n`;
      exitCode = 1;
    } else {
      const src = normalizeVfsPath(cwd, srcArg);
      const rawDst = normalizeVfsPath(cwd, dstArg);
      const srcNode = files[src];
      if (!srcNode) {
        stderr = `${cmd}: cannot stat '${srcArg}': No such file or directory\n`;
        exitCode = 1;
      } else {
        const dst = files[rawDst]?.type === 'dir' ? normalizeVfsPath(rawDst, baseNameOf(src)) : rawDst;
        const mut = ensureMutFiles();
        ensureDirChain(mut, parentDirOf(dst), now);
        mut[dst] = { ...srcNode, updatedAt: now };
        if (cmd === 'mv' && src !== dst) {
          delete mut[src];
        }
      }
    }
  } else if (cmd === 'json') {
    const read = readTextInput(args[0], stdin, cwd, files, 'json');
    if (read.error) {
      stderr = read.error;
      exitCode = 1;
    } else {
      try {
        stdout = `${JSON.stringify(JSON.parse(read.content), null, 2)}\n`;
      } catch (err) {
        stderr = `json: invalid JSON (${err instanceof Error ? err.message : String(err)})\n`;
        exitCode = 1;
      }
    }
  } else if (cmd === 'node' || cmd === 'js') {
    if (args[0] === '-v' || args[0] === '--version') {
      stdout = 'browser-worker-js (offline ES2022 sandbox)\n';
    } else if (cmd === 'js' && args.length > 0) {
      evalJsCode = args.join(' ');
    } else if (args[0] === '-e' || args[0] === '--eval') {
      evalJsCode = args.slice(1).join(' ');
    } else if (args[0]) {
      const abs = normalizeVfsPath(cwd, args[0]);
      const node = files[abs];
      if (!node || node.type !== 'file') {
        stderr = `node: cannot find module '${args[0]}'\n`;
        exitCode = 1;
      } else {
        evalJsCode = node.content ?? '';
      }
    } else if (stdin.trim()) {
      evalJsCode = stdin;
    } else {
      stderr = 'Usage: node -e "console.log(1+1)"  or  node hello.js\n';
      exitCode = 1;
    }
  } else if (cmd in OFFLINE_UNAVAILABLE_BINARIES) {
    stderr = `${cmd}: ${OFFLINE_UNAVAILABLE_BINARIES[cmd]}\n`;
    exitCode = 127;
  } else {
    stderr = `bash: ${cmd}: command not found\n`;
    exitCode = 127;
  }

  // Handle > and >> redirection into virtual filesystem
  if (redirectFile && exitCode === 0 && !evalJsCode) {
    const abs = normalizeVfsPath(cwd, redirectFile);
    const mut = ensureMutFiles();
    ensureDirChain(mut, parentDirOf(abs), now);
    const prev = append && mut[abs]?.type === 'file' ? mut[abs].content ?? '' : '';
    const nextContent = prev + stdout;
    if (nextContent.length > MAX_VFS_FILE_BYTES) {
      stderr = `redirect: file exceeds offline sandbox limit (${MAX_VFS_FILE_BYTES} bytes)\n`;
      exitCode = 1;
    } else {
      mut[abs] = { type: 'file', content: nextContent, updatedAt: now };
      stdout = '';
    }
  }

  return {
    stdout,
    stderr,
    exitCode,
    clear,
    evalJsCode,
    state: {
      ...state,
      cwd,
      env,
      files,
      aliases: nextAliases,
    },
  };
}

export function executeOfflineShellLine(
  input: string,
  state: OfflineSandboxState,
  options: OfflineShellOptions = {}
): OfflineShellOutput {
  const expanded = expandHistoryBang(input, state.history);
  const trimmed = expanded.trim();
  if (!trimmed) {
    return { stdout: '', stderr: '', exitCode: 0, state };
  }

  let nextState: OfflineSandboxState = {
    ...state,
    aliases: state.aliases ?? { ...DEFAULT_LINUX_ALIASES },
    history: [...state.history, trimmed].slice(-MAX_HISTORY_ENTRIES),
  };

  const segments = splitChainedCommands(trimmed);
  let totalOut = '';
  let totalErr = '';
  let lastCode = 0;
  let cleared = false;
  let evalJsCode: string | undefined;

  for (const { segment, op } of segments) {
    if (op === '&&' && lastCode !== 0) continue;
    if (op === '||' && lastCode === 0) continue;
    const stages = splitPipes(segment);
    let pipeInput = '';
    for (let i = 0; i < stages.length; i += 1) {
      const isLastStage = i === stages.length - 1;
      const res = runSingleStage(stages[i], pipeInput, nextState, {
        allowColor: Boolean(options.color) && isLastStage,
      });
      nextState = res.state;
      pipeInput = res.stdout;
      totalErr += res.stderr;
      lastCode = res.exitCode;
      if (res.clear) cleared = true;
      if (res.evalJsCode) evalJsCode = res.evalJsCode;
    }
    totalOut += pipeInput;
  }

  return {
    stdout: totalOut,
    stderr: totalErr,
    exitCode: lastCode,
    clear: cleared,
    evalJsCode,
    state: nextState,
  };
}

export function completeOfflineToken(prefix: string, state: OfflineSandboxState): string | null {
  const trimmed = prefix.trimStart();
  if (!trimmed) return null;
  const parts = trimmed.split(/\s+/);
  const last = parts[parts.length - 1] ?? '';
  if (parts.length === 1) {
    const aliasNames = Object.keys(state.aliases ?? DEFAULT_LINUX_ALIASES);
    const pool = Array.from(new Set([...BUILTIN_COMMANDS, ...aliasNames]));
    const match = pool.find((b) => b.startsWith(last));
    if (match) return match;
  }
  const slashIdx = last.lastIndexOf('/');
  const dirPart = slashIdx >= 0 ? last.slice(0, slashIdx + 1) : '';
  const namePart = slashIdx >= 0 ? last.slice(slashIdx + 1) : last;
  const absDir = normalizeVfsPath(state.cwd, dirPart || state.cwd);
  const entries = listDirEntries(state.files, absDir);
  const hit = entries.find((e) => e.startsWith(namePart));
  if (!hit) return null;
  const full = normalizeVfsPath(absDir, hit);
  const suffix = state.files[full]?.type === 'dir' ? '/' : '';
  parts[parts.length - 1] = `${dirPart}${hit}${suffix}`;
  return parts.join(' ');
}

/**
 * Executes JavaScript code offline inside a locked-down disposable Web Worker
 * (no DOM, no cookies, no localStorage, strict execution timeout).
 */
export async function runIsolatedJsInWorker(code: string, timeoutMs = 3000): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return { stdout: '', stderr: 'Web Worker unavailable in this environment.\n', exitCode: 1 };
  }
  const workerSource = `
    const logs = [];
    const errs = [];
    const fmt = (v) => {
      if (typeof v === 'string') return v;
      try { return JSON.stringify(v, null, 2); } catch { return String(v); }
    };
    const sandboxConsole = {
      log: (...a) => logs.push(a.map(fmt).join(' ')),
      info: (...a) => logs.push(a.map(fmt).join(' ')),
      warn: (...a) => errs.push(a.map(fmt).join(' ')),
      error: (...a) => errs.push(a.map(fmt).join(' ')),
    };
    self.onmessage = async (ev) => {
      try {
        const fn = new Function('console', '"use strict"; return (async () => {\\n' + ev.data + '\\n})();');
        const result = await fn(sandboxConsole);
        if (result !== undefined && logs.length === 0) {
          logs.push(fmt(result));
        }
        self.postMessage({ stdout: logs.join('\\n') + (logs.length ? '\\n' : ''), stderr: errs.join('\\n') + (errs.length ? '\\n' : ''), exitCode: 0 });
      } catch (err) {
        self.postMessage({ stdout: logs.join('\\n') + (logs.length ? '\\n' : ''), stderr: (errs.length ? errs.join('\\n') + '\\n' : '') + (err && err.stack ? err.stack : String(err)) + '\\n', exitCode: 1 });
      }
    };
  `;
  const blobUrl = URL.createObjectURL(new Blob([workerSource], { type: 'application/javascript' }));
  return new Promise((resolve) => {
    const worker = new Worker(blobUrl);
    let settled = false;
    const finish = (out: { stdout: string; stderr: string; exitCode: number }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(blobUrl);
      resolve(out);
    };
    const timer = setTimeout(() => {
      finish({ stdout: '', stderr: `Error: JS execution timed out after ${timeoutMs}ms\n`, exitCode: 124 });
    }, timeoutMs);
    worker.onmessage = (ev) => finish(ev.data);
    worker.onerror = (ev) => finish({ stdout: '', stderr: `${ev.message || 'Worker error'}\n`, exitCode: 1 });
    worker.postMessage(code);
  });
}
