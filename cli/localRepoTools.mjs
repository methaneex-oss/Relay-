/**
 * Zero-dependency local repository MCP tools, resources, prompts & helpers for RelayForge.
 *
 * Operates strictly on the caller's current working repository (--cwd / process.cwd()),
 * NOT on the RelayForge installation directory.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const LOCAL_MCP_PROTOCOL_VERSIONS = ['2025-03-26', '2024-11-05'];
export const DEFAULT_MAX_FILE_BYTES = 200_000;
export const DEFAULT_MAX_TREE_ENTRIES = 200;
export const DEFAULT_MAX_SEARCH_HITS = 50;
export const DEFAULT_MAX_DIFF_CHARS = 32_000;

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.next',
  '.nuxt',
  'coverage',
  '.cache',
  '.playwright-cli',
  '.agentbridge-worktrees',
  '__pycache__',
  '.venv',
  'target',
]);

const MANIFEST_SIGNALS = [
  ['package.json', 'node'],
  ['tsconfig.json', 'typescript'],
  ['pyproject.toml', 'python'],
  ['requirements.txt', 'python'],
  ['Cargo.toml', 'rust'],
  ['go.mod', 'go'],
  ['pom.xml', 'java'],
  ['build.gradle', 'java'],
  ['build.gradle.kts', 'kotlin'],
  ['Gemfile', 'ruby'],
  ['composer.json', 'php'],
  ['Dockerfile', 'docker'],
  ['vite.config.ts', 'vite'],
  ['vite.config.js', 'vite'],
];

export const REPO_INSTRUCTION_FILES = [
  'AGENTS.md',
  'CLAUDE.md',
  'CODEX.md',
  'GEMINI.md',
  '.gemini/GEMINI.md',
  '.cursorrules',
  '.github/copilot-instructions.md',
];

const SECRET_FILENAME_PATTERNS = [
  /^\.env$/i,
  /^\.env\.(?!example$|sample$|template$).+/i,
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /\.keystore$/i,
  /\.jks$/i,
  /^id_rsa(\..+)?$/i,
  /^id_ed25519(\..+)?$/i,
  /^id_ecdsa(\..+)?$/i,
  /^\.npmrc$/i,
  /^\.netrc$/i,
  /^credentials\.json$/i,
  /^service[-_]?account.*\.json$/i,
];

export const LOCAL_REPO_TOOL_DEFINITIONS = [
  {
    name: 'relayforge_repo_status',
    description:
      'Inspect the caller current working repository: root name, git branch, HEAD commit, dirty files, origin remote, detected stack manifests, and package.json script names.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'relayforge_repo_tree',
    description:
      'List relative file paths inside the caller current working repository while skipping build artifacts and dependency folders.',
    inputSchema: {
      type: 'object',
      properties: {
        subdir: {
          type: 'string',
          description: 'Optional relative subdirectory inside the current repo.',
        },
        maxDepth: {
          type: 'integer',
          minimum: 1,
          maximum: 8,
          description: 'Maximum directory depth (default 4).',
        },
        maxEntries: {
          type: 'integer',
          minimum: 1,
          maximum: 500,
          description: 'Maximum file entries to return (default 200).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'relayforge_repo_read',
    description:
      'Read a UTF-8 text file strictly inside the caller current working repository. Blocks traversal, escaping symlinks, and common secret files.',
    inputSchema: {
      type: 'object',
      properties: {
        filePath: {
          type: 'string',
          description: 'Relative path inside the current repo.',
        },
        maxBytes: {
          type: 'integer',
          minimum: 100,
          maximum: 200000,
          description: 'Optional maximum bytes to read (default 200000).',
        },
      },
      required: ['filePath'],
      additionalProperties: false,
    },
  },
  {
    name: 'relayforge_repo_search',
    description:
      'Search for a literal text string across non-binary, non-secret files inside the caller current working repository.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Literal search string (min 2 characters).',
        },
        subdir: {
          type: 'string',
          description: 'Optional relative subdirectory to scope the search.',
        },
        caseSensitive: {
          type: 'boolean',
          description: 'Case-sensitive match (default false).',
        },
        maxHits: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          description: 'Maximum matching lines to return (default 50).',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'relayforge_repo_diff',
    description:
      'Inspect git diff inside the caller current working repository (unstaged, staged, or against a git ref). Automatically strips common secret files.',
    inputSchema: {
      type: 'object',
      properties: {
        staged: {
          type: 'boolean',
          description: 'Show staged changes (git diff --cached).',
        },
        ref: {
          type: 'string',
          description: 'Optional git ref or range to diff against (for example HEAD~1 or main...HEAD).',
        },
        statOnly: {
          type: 'boolean',
          description: 'Return only the diff summary stat lines.',
        },
        maxChars: {
          type: 'integer',
          minimum: 500,
          maximum: 64000,
          description: 'Maximum diff characters to return (default 32000).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'relayforge_repo_log',
    description:
      'Show recent git commit history (short SHA, author, ISO date, and subject) inside the caller current working repository.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 50,
          description: 'Maximum commits to return (default 15).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'relayforge_repo_instructions',
    description:
      'Discover and read repository instruction files (AGENTS.md, CLAUDE.md, CODEX.md, GEMINI.md, .cursorrules, .github/copilot-instructions.md) in the caller current repo.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'relayforge_local_agents',
    description:
      'Detect which coding agent CLIs and local model servers (claude, codex, gemini, agy, cursor, aider, ollama, llama-server) are installed on this workstation.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
];

export const HYBRID_REPO_TOOL_DEFINITIONS = [
  {
    name: 'relayforge_save_repo_note',
    description:
      'Save a durable decision, constraint, or summary note into RelayForge memory automatically tagged with the caller current repo name and git branch.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short note title.' },
        content: { type: 'string', description: 'Durable note content.' },
        projectId: { type: 'string', description: 'Optional RelayForge project ID.' },
        type: {
          type: 'string',
          enum: ['fact', 'decision', 'constraint', 'preference', 'summary'],
          description: 'Optional memory type (default decision).',
        },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional additional tags.',
        },
      },
      required: ['title', 'content'],
      additionalProperties: false,
    },
  },
];

export const LOCAL_REPO_RESOURCES = [
  {
    uri: 'relayforge://repo/status',
    name: 'Current Repository Status',
    description: 'Git branch, HEAD commit, dirty files, stack manifests, and scripts for the current repo.',
    mimeType: 'application/json',
  },
  {
    uri: 'relayforge://repo/instructions',
    name: 'Current Repository Instructions',
    description: 'Combined AGENTS.md, CLAUDE.md, CODEX.md, GEMINI.md, and cursor rules found in the current repo.',
    mimeType: 'text/markdown',
  },
];

export const LOCAL_REPO_PROMPTS = [
  {
    name: 'relayforge_ground_repo',
    description: 'Ground yourself in the current repository structure, git state, and instruction files before making edits.',
    arguments: [
      {
        name: 'task',
        description: 'Optional task goal you are about to work on.',
        required: false,
      },
    ],
  },
  {
    name: 'relayforge_review_changes',
    description: 'Review uncommitted or staged git changes in the current repository for bugs, regressions, and security issues.',
    arguments: [
      {
        name: 'staged',
        description: 'Set to "true" to review staged changes only.',
        required: false,
      },
    ],
  },
  {
    name: 'relayforge_handoff_summary',
    description: 'Summarize current branch work and save a durable repo-tagged decision note to RelayForge memory.',
    arguments: [
      {
        name: 'summary',
        description: 'Optional short summary of the completed work.',
        required: false,
      },
    ],
  },
];

export function isSecretRelativePath(relPath) {
  const parts = String(relPath || '').split(/[\\/]+/).filter(Boolean);
  if (parts.length === 0) return false;
  if (parts.some((p) => p === '.git' || p === '.ssh' || p === '.gnupg')) return true;
  const base = parts[parts.length - 1];
  return SECRET_FILENAME_PATTERNS.some((re) => re.test(base));
}

export function resolveConfinedRepoPath(repoRoot, rawRelPath, { mustExist = true, blockSecrets = true } = {}) {
  const realRoot = fs.realpathSync(path.resolve(repoRoot));
  const input = String(rawRelPath ?? '').trim();
  if (!input || input.includes('\0')) {
    return { ok: false, error: 'Path must be a non-empty relative path.' };
  }
  if (path.isAbsolute(input) || /^[a-zA-Z]:[\\/]/.test(input)) {
    return { ok: false, error: 'Absolute paths are not allowed; pass a path relative to the current repo.' };
  }
  const normalized = input.replace(/\\/g, '/').replace(/^\.\//, '');
  const parts = normalized.split('/').filter(Boolean);
  if (parts.some((p) => p === '..')) {
    return { ok: false, error: 'Path traversal ("..") is not allowed.' };
  }
  const resolved = path.resolve(realRoot, normalized);
  if (resolved !== realRoot && !resolved.startsWith(realRoot + path.sep)) {
    return { ok: false, error: 'Resolved path escapes the current repository root.' };
  }
  const relative = path.relative(realRoot, resolved).replace(/\\/g, '/');
  if (blockSecrets && isSecretRelativePath(relative)) {
    return { ok: false, error: `Refusing to read sensitive file "${relative}".` };
  }
  if (mustExist) {
    if (!fs.existsSync(resolved)) {
      return { ok: false, error: `Path "${relative || '.'}" does not exist in the current repo.` };
    }
    const realTarget = fs.realpathSync(resolved);
    if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
      return { ok: false, error: 'Symlink target escapes the current repository root.' };
    }
    const realRel = path.relative(realRoot, realTarget).replace(/\\/g, '/');
    if (blockSecrets && isSecretRelativePath(realRel)) {
      return { ok: false, error: `Refusing to follow symlink to sensitive file "${realRel}".` };
    }
    return { ok: true, root: realRoot, absPath: realTarget, relPath: relative };
  }
  return { ok: true, root: realRoot, absPath: resolved, relPath: relative };
}

function clampInt(val, fallback, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function runGit(repoRoot, args, maxBuffer = 256_000) {
  const res = spawnSync('git', args, {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    timeout: 5000,
    maxBuffer,
  });
  if (res.error || res.status !== 0) return null;
  return String(res.stdout || '').trim();
}

function commandExists(bin) {
  const check = process.platform === 'win32' ? 'where' : 'which';
  const res = spawnSync(check, [bin], { stdio: 'ignore', shell: false });
  return res.status === 0;
}

function detectRepoRootName(realRoot) {
  return path.basename(realRoot) || 'repo';
}

export function isValidGitRef(ref) {
  if (typeof ref !== 'string') return false;
  const clean = ref.trim();
  if (!clean || clean.length > 120) return false;
  if (clean.startsWith('-')) return false;
  if (clean.includes('\0') || clean.includes('@{')) return false;
  return /^[A-Za-z0-9._/^~:-]+$/.test(clean);
}

function filterSecretDiffSections(diffText) {
  if (!diffText) return { text: '', redactedFiles: [] };
  const lines = diffText.split(/\r?\n/);
  const kept = [];
  const redactedFiles = [];
  let skipping = false;

  for (const line of lines) {
    const headerMatch = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
    if (headerMatch) {
      const aPath = headerMatch[1];
      const bPath = headerMatch[2];
      if (isSecretRelativePath(aPath) || isSecretRelativePath(bPath)) {
        skipping = true;
        redactedFiles.push(bPath);
        continue;
      }
      skipping = false;
    }
    if (!skipping) {
      kept.push(line);
    }
  }
  return { text: kept.join('\n').trim(), redactedFiles };
}

export function getLocalRepoStatus(repoRoot) {
  const realRoot = fs.realpathSync(path.resolve(repoRoot));
  const gitTop = runGit(realRoot, ['rev-parse', '--show-toplevel']);
  const isGitRepo = Boolean(gitTop);
  const branch = isGitRepo ? runGit(realRoot, ['rev-parse', '--abbrev-ref', 'HEAD']) : null;
  const headSha = isGitRepo ? runGit(realRoot, ['rev-parse', '--short', 'HEAD']) : null;
  const headMessage = isGitRepo ? runGit(realRoot, ['log', '-1', '--pretty=%s']) : null;
  const remoteOrigin = isGitRepo ? runGit(realRoot, ['remote', 'get-url', 'origin']) : null;
  const statusRaw = isGitRepo ? runGit(realRoot, ['status', '--short']) : null;
  const dirtyFiles = statusRaw
    ? statusRaw
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
    : [];

  const detectedStack = [];
  const manifests = [];
  for (const [file, tag] of MANIFEST_SIGNALS) {
    if (fs.existsSync(path.join(realRoot, file))) {
      manifests.push(file);
      if (!detectedStack.includes(tag)) detectedStack.push(tag);
    }
  }

  let packageScripts = [];
  const pkgPath = path.join(realRoot, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      if (pkg?.scripts && typeof pkg.scripts === 'object') {
        packageScripts = Object.keys(pkg.scripts).slice(0, 30);
      }
    } catch {
      packageScripts = [];
    }
  }

  const instructionFiles = REPO_INSTRUCTION_FILES.filter((rel) =>
    fs.existsSync(path.join(realRoot, rel))
  );

  return {
    repoName: detectRepoRootName(realRoot),
    cwd: realRoot,
    isGitRepo,
    git: isGitRepo
      ? {
          branch,
          headSha,
          headMessage,
          remoteOrigin: remoteOrigin ? remoteOrigin.replace(/\/\/[^@]+@/, '//') : null,
          dirtyCount: dirtyFiles.length,
          dirtySample: dirtyFiles.slice(0, 20),
        }
      : null,
    manifests,
    detectedStack,
    packageScripts,
    instructionFiles,
  };
}

export function getLocalRepoDiff(repoRoot, args = {}) {
  const realRoot = fs.realpathSync(path.resolve(repoRoot));
  const gitTop = runGit(realRoot, ['rev-parse', '--show-toplevel']);
  if (!gitTop) {
    return { ok: false, error: 'Current directory is not a git repository.' };
  }

  const staged = Boolean(args.staged);
  const statOnly = Boolean(args.statOnly);
  const maxChars = clampInt(args.maxChars, DEFAULT_MAX_DIFF_CHARS, 500, 64_000);
  const diffArgs = ['diff'];
  if (staged) diffArgs.push('--cached');

  if (typeof args.ref === 'string' && args.ref.trim()) {
    const cleanRef = args.ref.trim();
    if (!isValidGitRef(cleanRef)) {
      return { ok: false, error: `Invalid git ref "${cleanRef}".` };
    }
    diffArgs.push(cleanRef);
  }

  const statRaw = runGit(realRoot, [...diffArgs, '--stat'], 512_000) || '';
  if (statOnly) {
    return {
      ok: true,
      repoName: detectRepoRootName(realRoot),
      staged,
      ref: typeof args.ref === 'string' && args.ref.trim() ? args.ref.trim() : null,
      stat: statRaw,
      diff: '',
      truncated: false,
      redactedFiles: [],
    };
  }

  const rawDiff = runGit(realRoot, diffArgs, 2 * 1024 * 1024) || '';
  const { text: safeDiff, redactedFiles } = filterSecretDiffSections(rawDiff);
  const truncated = safeDiff.length > maxChars;
  const diff = truncated ? `${safeDiff.slice(0, maxChars)}\n... [truncated at ${maxChars} chars]` : safeDiff;

  return {
    ok: true,
    repoName: detectRepoRootName(realRoot),
    staged,
    ref: typeof args.ref === 'string' && args.ref.trim() ? args.ref.trim() : null,
    stat: statRaw,
    diff,
    truncated,
    redactedFiles,
  };
}

export function getLocalRepoLog(repoRoot, args = {}) {
  const realRoot = fs.realpathSync(path.resolve(repoRoot));
  const gitTop = runGit(realRoot, ['rev-parse', '--show-toplevel']);
  if (!gitTop) {
    return { ok: false, error: 'Current directory is not a git repository.' };
  }
  const limit = clampInt(args.limit, 15, 1, 50);
  const fmt = '%h%x1f%an%x1f%aI%x1f%s';
  const raw = runGit(realRoot, ['log', `-n${limit}`, `--pretty=format:${fmt}`], 256_000);
  if (raw === null) {
    return { ok: true, repoName: detectRepoRootName(realRoot), commits: [] };
  }
  const commits = raw
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [sha, author, date, ...subjectParts] = line.split('\x1f');
      return {
        sha: sha || '',
        author: author || '',
        date: date || '',
        subject: subjectParts.join(' ') || '',
      };
    });
  return {
    ok: true,
    repoName: detectRepoRootName(realRoot),
    count: commits.length,
    commits,
  };
}

export function getLocalRepoInstructions(repoRoot) {
  const realRoot = fs.realpathSync(path.resolve(repoRoot));
  const files = [];
  for (const relPath of REPO_INSTRUCTION_FILES) {
    const resolved = resolveConfinedRepoPath(realRoot, relPath, { mustExist: true, blockSecrets: true });
    if (!resolved.ok) continue;
    let stat;
    try {
      stat = fs.statSync(resolved.absPath);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size > 64_000) continue;
    let content = '';
    try {
      const buf = fs.readFileSync(resolved.absPath);
      if (buf.includes(0)) continue;
      content = buf.toString('utf8');
    } catch {
      continue;
    }
    files.push({ path: relPath, sizeBytes: stat.size, content });
  }
  return {
    ok: true,
    repoName: detectRepoRootName(realRoot),
    count: files.length,
    files,
  };
}

function collectFiles(rootDir, currentDir, { maxDepth, maxEntries, depth = 0, out = [], truncated = { flag: false } }) {
  if (out.length >= maxEntries) {
    truncated.flag = true;
    return out;
  }
  let entries;
  try {
    entries = fs.readdirSync(currentDir, { withFileTypes: true });
  } catch {
    return out;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (out.length >= maxEntries) {
      truncated.flag = true;
      break;
    }
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      if (depth + 1 < maxDepth) {
        collectFiles(rootDir, path.join(currentDir, entry.name), { maxDepth, maxEntries, depth: depth + 1, out, truncated });
      } else {
        const rel = path.relative(rootDir, path.join(currentDir, entry.name)).replace(/\\/g, '/');
        out.push(`${rel}/`);
      }
      continue;
    }
    if (entry.isFile()) {
      const rel = path.relative(rootDir, path.join(currentDir, entry.name)).replace(/\\/g, '/');
      if (isSecretRelativePath(rel)) continue;
      out.push(rel);
    }
  }
  return out;
}

export function listLocalRepoTree(repoRoot, args = {}) {
  const realRoot = fs.realpathSync(path.resolve(repoRoot));
  let startDir = realRoot;
  if (typeof args.subdir === 'string' && args.subdir.trim()) {
    const resolved = resolveConfinedRepoPath(realRoot, args.subdir, { mustExist: true, blockSecrets: true });
    if (!resolved.ok) return { ok: false, error: resolved.error };
    if (!fs.statSync(resolved.absPath).isDirectory()) {
      return { ok: false, error: `"${resolved.relPath}" is not a directory.` };
    }
    startDir = resolved.absPath;
  }
  const maxDepth = clampInt(args.maxDepth, 4, 1, 8);
  const maxEntries = clampInt(args.maxEntries, DEFAULT_MAX_TREE_ENTRIES, 1, 500);
  const truncated = { flag: false };
  const files = collectFiles(realRoot, startDir, { maxDepth, maxEntries, truncated });
  return {
    ok: true,
    repoName: detectRepoRootName(realRoot),
    subdir: path.relative(realRoot, startDir).replace(/\\/g, '/') || '.',
    count: files.length,
    truncated: truncated.flag,
    files,
  };
}

export function readLocalRepoFile(repoRoot, args = {}) {
  const resolved = resolveConfinedRepoPath(repoRoot, args.filePath, { mustExist: true, blockSecrets: true });
  if (!resolved.ok) return resolved;
  const stat = fs.statSync(resolved.absPath);
  if (!stat.isFile()) {
    return { ok: false, error: `"${resolved.relPath}" is not a regular file.` };
  }
  const maxBytes = clampInt(args.maxBytes, DEFAULT_MAX_FILE_BYTES, 100, DEFAULT_MAX_FILE_BYTES);
  if (stat.size > maxBytes) {
    return { ok: false, error: `File "${resolved.relPath}" (${stat.size} bytes) exceeds ${maxBytes}-byte limit.` };
  }
  const buf = fs.readFileSync(resolved.absPath);
  if (buf.includes(0)) {
    return { ok: false, error: `File "${resolved.relPath}" appears to be binary.` };
  }
  return {
    ok: true,
    repoName: detectRepoRootName(resolved.root),
    path: resolved.relPath,
    sizeBytes: stat.size,
    content: buf.toString('utf8'),
  };
}

export function searchLocalRepo(repoRoot, args = {}) {
  const query = String(args.query || '');
  if (query.trim().length < 2) {
    return { ok: false, error: 'Search query must be at least 2 characters.' };
  }
  const tree = listLocalRepoTree(repoRoot, {
    subdir: args.subdir,
    maxDepth: 8,
    maxEntries: 500,
  });
  if (!tree.ok) return tree;

  const caseSensitive = Boolean(args.caseSensitive);
  const maxHits = clampInt(args.maxHits, DEFAULT_MAX_SEARCH_HITS, 1, 100);
  const needle = caseSensitive ? query : query.toLowerCase();
  const realRoot = fs.realpathSync(path.resolve(repoRoot));
  const hits = [];

  for (const rel of tree.files) {
    if (rel.endsWith('/')) continue;
    if (hits.length >= maxHits) break;
    const abs = path.join(realRoot, rel);
    let stat;
    try {
      stat = fs.statSync(abs);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size > DEFAULT_MAX_FILE_BYTES) continue;
    let buf;
    try {
      buf = fs.readFileSync(abs);
    } catch {
      continue;
    }
    if (buf.includes(0)) continue;
    const lines = buf.toString('utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const hay = caseSensitive ? lines[i] : lines[i].toLowerCase();
      if (hay.includes(needle)) {
        hits.push({
          file: rel,
          line: i + 1,
          text: lines[i].slice(0, 240),
        });
        if (hits.length >= maxHits) break;
      }
    }
  }

  return {
    ok: true,
    repoName: detectRepoRootName(realRoot),
    query,
    count: hits.length,
    truncated: hits.length >= maxHits,
    hits,
  };
}

export function detectLocalAgents() {
  const candidates = [
    ['claude_code', 'claude'],
    ['openai_codex', 'codex'],
    ['gemini_cli', 'gemini'],
    ['antigravity', 'agy'],
    ['cursor', 'cursor'],
    ['aider', 'aider'],
    ['ollama', 'ollama'],
    ['llama_cpp', 'llama-server'],
  ];
  const installed = candidates.map(([id, binary]) => ({
    id,
    binary,
    installed: commandExists(binary),
  }));
  return {
    platform: process.platform,
    nodeVersion: process.version,
    agents: installed,
    installedIds: installed.filter((a) => a.installed).map((a) => a.id),
  };
}

export function isLocalRepoToolName(name) {
  return LOCAL_REPO_TOOL_DEFINITIONS.some((t) => t.name === name);
}

export function isHybridRepoToolName(name) {
  return HYBRID_REPO_TOOL_DEFINITIONS.some((t) => t.name === name);
}

export function formatMcpText(payload, isError = false) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
  return {
    content: [{ type: 'text', text }],
    ...(isError ? { isError: true } : {}),
  };
}

export function executeLocalRepoTool(repoRoot, name, args = {}) {
  switch (name) {
    case 'relayforge_repo_status':
      return formatMcpText(getLocalRepoStatus(repoRoot));
    case 'relayforge_repo_tree': {
      const res = listLocalRepoTree(repoRoot, args);
      return formatMcpText(res.ok ? res : res.error, !res.ok);
    }
    case 'relayforge_repo_read': {
      const res = readLocalRepoFile(repoRoot, args);
      return formatMcpText(res.ok ? res : res.error, !res.ok);
    }
    case 'relayforge_repo_search': {
      const res = searchLocalRepo(repoRoot, args);
      return formatMcpText(res.ok ? res : res.error, !res.ok);
    }
    case 'relayforge_repo_diff': {
      const res = getLocalRepoDiff(repoRoot, args);
      return formatMcpText(res.ok ? res : res.error, !res.ok);
    }
    case 'relayforge_repo_log': {
      const res = getLocalRepoLog(repoRoot, args);
      return formatMcpText(res.ok ? res : res.error, !res.ok);
    }
    case 'relayforge_repo_instructions':
      return formatMcpText(getLocalRepoInstructions(repoRoot));
    case 'relayforge_local_agents':
      return formatMcpText(detectLocalAgents());
    default:
      return null;
  }
}

export function readLocalRepoResource(repoRoot, uri) {
  const clean = String(uri || '').trim();
  if (clean === 'relayforge://repo/status') {
    return {
      ok: true,
      contents: [
        {
          uri: clean,
          mimeType: 'application/json',
          text: JSON.stringify(getLocalRepoStatus(repoRoot), null, 2),
        },
      ],
    };
  }
  if (clean === 'relayforge://repo/instructions') {
    const info = getLocalRepoInstructions(repoRoot);
    const md =
      info.files.length > 0
        ? info.files.map((f) => `## ${f.path}\n\n${f.content.trim()}`).join('\n\n---\n\n')
        : 'No repository instruction files (AGENTS.md, CLAUDE.md, CODEX.md, GEMINI.md, .cursorrules) were found.';
    return {
      ok: true,
      contents: [{ uri: clean, mimeType: 'text/markdown', text: md }],
    };
  }
  return { ok: false, error: `Unknown local resource URI: ${clean}` };
}

export function getLocalRepoPrompt(repoRoot, name, rawArgs = {}) {
  const status = getLocalRepoStatus(repoRoot);
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
  const branchInfo = status.git?.branch ? `${status.git.branch} (${status.git.headSha || 'no-head'})` : 'non-git';

  if (name === 'relayforge_ground_repo') {
    const task = typeof args.task === 'string' && args.task.trim() ? args.task.trim() : 'the upcoming task';
    const text = [
      `Ground yourself in repository "${status.repoName}" on branch ${branchInfo} before working on: ${task}.`,
      `Detected stack: ${status.detectedStack.join(', ') || 'unknown'}.`,
      `Instruction files: ${status.instructionFiles.join(', ') || 'none'}.`,
      '1. Call relayforge_repo_status and relayforge_repo_instructions to absorb rules and dirty state.',
      '2. Inspect relevant files with relayforge_repo_tree / relayforge_repo_search / relayforge_repo_read.',
      '3. If connected to RelayForge, check list_memory for prior decisions tagged with this repository.',
    ].join('\n');
    return {
      ok: true,
      description: 'Ground yourself in the current repository before making changes.',
      messages: [{ role: 'user', content: { type: 'text', text } }],
    };
  }

  if (name === 'relayforge_review_changes') {
    const staged = String(args.staged || '').toLowerCase() === 'true';
    const diffRes = getLocalRepoDiff(repoRoot, { staged, maxChars: 16_000 });
    const diffPreview = diffRes.ok ? diffRes.diff || diffRes.stat || '(no diff)' : `(${diffRes.error})`;
    const text = [
      `Review ${staged ? 'staged' : 'working tree'} changes in "${status.repoName}" (${branchInfo}) for correctness, edge cases, missing tests, and security hygiene.`,
      '',
      '```diff',
      diffPreview,
      '```',
    ].join('\n');
    return {
      ok: true,
      description: 'Review current repository git diff.',
      messages: [{ role: 'user', content: { type: 'text', text } }],
    };
  }

  if (name === 'relayforge_handoff_summary') {
    const summary = typeof args.summary === 'string' && args.summary.trim() ? args.summary.trim() : '';
    const text = [
      `Prepare a concise handoff summary for "${status.repoName}" (${branchInfo}).`,
      summary ? `Context: ${summary}` : 'Inspect relayforge_repo_log and relayforge_repo_diff first.',
      'Include key decisions, changed files, test results, and open risks. If connected to RelayForge, save it via relayforge_save_repo_note.',
    ].join('\n');
    return {
      ok: true,
      description: 'Summarize current work and save a durable handoff note.',
      messages: [{ role: 'user', content: { type: 'text', text } }],
    };
  }

  return { ok: false, error: `Unknown prompt: ${name}` };
}

export function buildRepoMemoryArgs(repoRoot, args = {}) {
  const title = String(args.title || '').trim().slice(0, 180);
  const content = String(args.content || '').trim().slice(0, 7500);
  if (!title || !content) {
    return { ok: false, error: 'Both title and content are required.' };
  }
  const status = getLocalRepoStatus(repoRoot);
  const repoTag = `repo:${status.repoName.toLowerCase().replace(/[^a-z0-9._-]+/g, '-')}`.slice(0, 40);
  const branchTag = status.git?.branch
    ? `branch:${status.git.branch.toLowerCase().replace(/[^a-z0-9._/-]+/g, '-')}`.slice(0, 40)
    : null;
  const extraTags = Array.isArray(args.tags)
    ? args.tags
        .filter((t) => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim().slice(0, 40))
    : [];
  const tags = Array.from(new Set([repoTag, ...(branchTag ? [branchTag] : []), ...extraTags])).slice(0, 12);
  const header = `[repo: ${status.repoName}${status.git?.branch ? ` @ ${status.git.branch}` : ''}${
    status.git?.headSha ? ` (${status.git.headSha})` : ''
  }]`;
  const allowedTypes = new Set(['fact', 'decision', 'constraint', 'preference', 'summary']);
  const type = typeof args.type === 'string' && allowedTypes.has(args.type) ? args.type : 'decision';
  return {
    ok: true,
    writeMemoryArgs: {
      title,
      content: `${header}\n\n${content}`,
      type,
      tags,
      ...(typeof args.projectId === 'string' && args.projectId.trim() ? { projectId: args.projectId.trim() } : {}),
    },
  };
}

export function negotiateProtocolVersion(requested) {
  const clean = typeof requested === 'string' ? requested.trim() : '';
  return LOCAL_MCP_PROTOCOL_VERSIONS.includes(clean) ? clean : LOCAL_MCP_PROTOCOL_VERSIONS[0];
}
