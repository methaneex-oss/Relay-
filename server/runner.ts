import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { WebSocket } from 'ws';
import { classifyTestExecution, detectProjectLanguages, parseTestOutputCounts } from '../src/core/orchestration';
import { redactSecrets, resolveSafePath } from '../src/core/security';
import type { BinaryProbeResult, ExecutionStatus, RunnerCapabilities, RuntimeProfile } from '../src/core/types';
import { newId, sha256Hex } from './crypto';
import { BLOBS_DIR, getConfigSection, getDb, REPOS_DIR, SANDBOXES_DIR, safeJsonParse } from './db';

export interface RevisionFileInput {
  path: string;
  content: string | Buffer;
  isBinary?: boolean;
}

export interface FileDiffItem {
  path: string;
  changeType: 'added' | 'modified' | 'deleted';
  before: string;
  after: string;
}

const activeProcesses = new Map<string, ChildProcess>();

export function storeBlob(content: Buffer | string): { digest: string; sizeBytes: number } {
  const buf = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
  const digest = sha256Hex(buf);
  const blobPath = path.join(BLOBS_DIR, digest);
  if (!fs.existsSync(blobPath)) {
    fs.writeFileSync(blobPath, buf);
  }
  return { digest, sizeBytes: buf.length };
}

export function readBlob(digest: string): Buffer {
  const safe = digest.replace(/[^a-f0-9]/gi, '');
  const blobPath = path.join(BLOBS_DIR, safe);
  if (!fs.existsSync(blobPath)) {
    throw new Error(`Missing blob for digest ${safe}`);
  }
  return fs.readFileSync(blobPath);
}

export function createRevisionFromFiles(params: {
  projectId: string;
  parentRevisionId: string | null;
  branchName: string;
  authorType: 'user' | 'agent' | 'system';
  authorId: string;
  summary: string;
  files: RevisionFileInput[];
}): { revisionId: string; contentDigest: string; fileCount: number } {
  const db = getDb();
  const revisionId = newId('rev');
  const now = new Date().toISOString();

  const manifestItems: Array<{ path: string; digest: string; sizeBytes: number; isBinary: boolean }> = [];
  const sorted = [...params.files].sort((a, b) => a.path.localeCompare(b.path));

  for (const f of sorted) {
    const cleanPath = f.path.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!cleanPath || cleanPath.includes('..') || cleanPath.startsWith('.git/')) continue;
    const { digest, sizeBytes } = storeBlob(f.content);
    manifestItems.push({
      path: cleanPath,
      digest,
      sizeBytes,
      isBinary: Boolean(f.isBinary),
    });
  }

  const contentDigest = sha256Hex(JSON.stringify(manifestItems));

  db.prepare(`
    INSERT INTO revisions (id, project_id, parent_revision_id, branch_name, author_type, author_id, summary, manifest_json, content_digest, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    revisionId,
    params.projectId,
    params.parentRevisionId,
    params.branchName,
    params.authorType,
    params.authorId,
    params.summary,
    JSON.stringify(manifestItems),
    contentDigest,
    now
  );

  const insertFile = db.prepare(`
    INSERT INTO revision_files (revision_id, path, content_digest, size_bytes, is_binary)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (const item of manifestItems) {
    insertFile.run(revisionId, item.path, item.digest, item.sizeBytes, item.isBinary ? 1 : 0);
  }

  return { revisionId, contentDigest, fileCount: manifestItems.length };
}

export function getRevisionFiles(revisionId: string): Array<{ path: string; content: string; digest: string; sizeBytes: number; isBinary: boolean }> {
  const db = getDb();
  const rows = db
    .prepare('SELECT path, content_digest, size_bytes, is_binary FROM revision_files WHERE revision_id = ? ORDER BY path ASC')
    .all(revisionId) as Array<{ path: string; content_digest: string; size_bytes: number; is_binary: number }>;

  return rows.map((r) => {
    const buf = readBlob(r.content_digest);
    return {
      path: r.path,
      content: r.is_binary ? buf.toString('base64') : buf.toString('utf8'),
      digest: r.content_digest,
      sizeBytes: r.size_bytes,
      isBinary: Boolean(r.is_binary),
    };
  });
}

export function diffRevisions(baseRevisionId: string | null, targetRevisionId: string): FileDiffItem[] {
  const baseFiles = (baseRevisionId ? getRevisionFiles(baseRevisionId) : []).filter((f) => isAllowedSandboxArtifact(f.path));
  const targetFiles = getRevisionFiles(targetRevisionId).filter((f) => isAllowedSandboxArtifact(f.path));
  const baseMap = new Map(baseFiles.map((f) => [f.path, f]));
  const targetMap = new Map(targetFiles.map((f) => [f.path, f]));

  const diffs: FileDiffItem[] = [];
  const allPaths = new Set([...baseMap.keys(), ...targetMap.keys()]);

  for (const p of [...allPaths].sort()) {
    const b = baseMap.get(p);
    const t = targetMap.get(p);
    if (!b && t) {
      diffs.push({ path: p, changeType: 'added', before: '', after: t.isBinary ? '[binary]' : t.content });
    } else if (b && !t) {
      diffs.push({ path: p, changeType: 'deleted', before: b.isBinary ? '[binary]' : b.content, after: '' });
    } else if (b && t && b.digest !== t.digest) {
      diffs.push({
        path: p,
        changeType: 'modified',
        before: b.isBinary ? '[binary]' : b.content,
        after: t.isBinary ? '[binary]' : t.content,
      });
    }
  }

  return diffs;
}

export function detectProjectLanguagesForWorkspace(
  files: Array<{ path: string }>,
  workspaceId: string
): RuntimeProfile[] {
  const profiles = getConfigSection<RuntimeProfile[]>('runtimeProfiles', workspaceId);
  return detectProjectLanguages(files, profiles);
}

export function detectProjectStack(files: Array<{ path: string }>, workspaceId: string): string {
  const matched = detectProjectLanguagesForWorkspace(files, workspaceId);
  return matched[0]?.id ?? 'static-docs';
}

/**
 * Finds relative working directories where a language profile's manifest files exist
 * (supports both root and polyglot subdirectory layouts such as native/Makefile or web/package.json).
 */
export function resolveProfileManifestDirs(
  files: Array<{ path: string }>,
  profile: RuntimeProfile
): string[] {
  const dirs = new Set<string>();
  for (const f of files) {
    const base = path.posix.basename(f.path);
    const dir = path.posix.dirname(f.path);
    for (const pattern of profile.manifestFiles) {
      if (pattern.startsWith('*.')) {
        if (base.toLowerCase().endsWith(pattern.slice(1).toLowerCase())) {
          dirs.add(dir === '.' ? '.' : dir);
        }
      } else if (base === pattern) {
        dirs.add(dir === '.' ? '.' : dir);
      }
    }
  }
  if (dirs.size === 0 && profile.extensions && profile.extensions.length > 0) {
    const hasExt = files.some((f) => profile.extensions!.some((ext) => f.path.toLowerCase().endsWith(ext)));
    if (hasExt) dirs.add('.');
  }
  return [...dirs];
}

export function materializeRevisionToDir(revisionId: string | null, targetDir: string): void {
  fs.mkdirSync(targetDir, { recursive: true });
  if (!revisionId) return;

  const files = getRevisionFiles(revisionId);
  for (const f of files) {
    const safe = resolveSafePath(targetDir, f.path);
    if (!safe.ok) continue;
    fs.mkdirSync(path.dirname(safe.fullPath), { recursive: true });
    if (f.isBinary) {
      fs.writeFileSync(safe.fullPath, Buffer.from(f.content, 'base64'));
    } else {
      fs.writeFileSync(safe.fullPath, f.content, 'utf8');
    }
  }
}

export function syncSandboxToRevision(sandboxId: string, revisionId: string | null): void {
  const db = getDb();
  const sbx = db
    .prepare('SELECT id, workdir, last_revision_id FROM sandboxes WHERE id = ?')
    .get(sandboxId) as { id: string; workdir: string; last_revision_id: string | null } | undefined;
  if (!sbx) return;
  if (sbx.last_revision_id === revisionId && fs.existsSync(sbx.workdir)) return;

  const preserveDirs = new Set(['node_modules', '.venv', '.uab_tmp_home', '.git']);
  const targetPaths = new Set(revisionId ? getRevisionFiles(revisionId).map((f) => f.path) : []);

  const pruneDir = (current: string) => {
    if (!fs.existsSync(current)) return;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (preserveDirs.has(entry.name)) continue;
      const full = path.join(current, entry.name);
      const rel = path.relative(sbx.workdir, full).replace(/\\/g, '/');
      if (entry.isDirectory()) {
        pruneDir(full);
        if (fs.existsSync(full) && fs.readdirSync(full).length === 0) {
          fs.rmdirSync(full);
        }
      } else if (!targetPaths.has(rel)) {
        fs.rmSync(full, { force: true });
      }
    }
  };

  pruneDir(sbx.workdir);
  materializeRevisionToDir(revisionId, sbx.workdir);
  db.prepare('UPDATE sandboxes SET last_revision_id = ?, updated_at = ? WHERE id = ?').run(
    revisionId,
    new Date().toISOString(),
    sandboxId
  );
}

export function isAllowedSandboxArtifact(relPath: string): boolean {
  const clean = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean) return false;
  if (clean.startsWith('.git/') || clean.startsWith('node_modules/') || clean.startsWith('.venv/')) return false;
  if (clean.startsWith('.uab_tmp_home/') || clean.startsWith('.playwright-cli/') || clean.startsWith('dist/') || clean.startsWith('build/')) return false;
  if (clean.includes('__pycache__') || clean.includes('.DS_Store')) return false;
  if (/\.(db|sqlite|sqlite3)(-wal|-shm|-journal)?$/i.test(clean)) return false;
  if (/\.(log|pid)$/i.test(clean)) return false;
  return true;
}

export function collectFilesFromDir(dir: string): RevisionFileInput[] {
  const results: RevisionFileInput[] = [];

  const walk = (current: string) => {
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      const rel = path.relative(dir, full).replace(/\\/g, '/');
      if (!isAllowedSandboxArtifact(rel)) continue;
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const stat = fs.statSync(full);
        if (stat.size > 2 * 1024 * 1024) continue; // skip >2MB files from snapshot
        const buf = fs.readFileSync(full);
        const isBinary = buf.includes(0);
        results.push({ path: rel, content: isBinary ? buf : buf.toString('utf8'), isBinary });
      }
    }
  };

  if (fs.existsSync(dir)) walk(dir);
  return results;
}

export function syncGitRepoForProject(projectId: string, revisionId: string, message: string, authorName: string): { commitSha: string | null; branch: string } {
  const repoDir = path.join(REPOS_DIR, projectId);
  fs.mkdirSync(repoDir, { recursive: true });

  if (!fs.existsSync(path.join(repoDir, '.git'))) {
    spawnSync('git', ['init', '-b', 'main'], { cwd: repoDir });
    spawnSync('git', ['config', 'user.name', authorName || 'Workspace Builder'], { cwd: repoDir });
    spawnSync('git', ['config', 'user.email', 'uab@local'], { cwd: repoDir });
  }

  // Clean working tree except .git
  for (const entry of fs.readdirSync(repoDir)) {
    if (entry === '.git') continue;
    fs.rmSync(path.join(repoDir, entry), { recursive: true, force: true });
  }

  materializeRevisionToDir(revisionId, repoDir);
  spawnSync('git', ['add', '-A'], { cwd: repoDir });
  const commitRes = spawnSync('git', ['commit', '-m', message, '--author', `${authorName} <agent@uab.local>`, '--allow-empty'], {
    cwd: repoDir,
    encoding: 'utf8',
  });
  const shaRes = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repoDir, encoding: 'utf8' });
  const branchRes = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repoDir, encoding: 'utf8' });
  return {
    commitSha: commitRes.status === 0 ? shaRes.stdout.trim() : null,
    branch: branchRes.stdout.trim() || 'main',
  };
}

export function getGitLogForProject(projectId: string): Array<{ sha: string; author: string; date: string; message: string }> {
  const repoDir = path.join(REPOS_DIR, projectId);
  if (!fs.existsSync(path.join(repoDir, '.git'))) return [];
  const res = spawnSync('git', ['log', '-n', '20', '--pretty=format:%h|%an|%ai|%s'], {
    cwd: repoDir,
    encoding: 'utf8',
  });
  if (res.status !== 0 || !res.stdout) return [];
  return res.stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [sha, author, date, ...msgParts] = line.split('|');
      return { sha, author, date, message: msgParts.join('|') };
    });
}

export function pruneStaleSandboxesForProject(projectId: string, keepLatest = 4): number {
  const db = getDb();
  const rows = db
    .prepare("SELECT id, workdir, status, user_takeover FROM sandboxes WHERE project_id = ? ORDER BY created_at DESC")
    .all(projectId) as Array<{ id: string; workdir: string; status: string; user_takeover: number }>;

  let removed = 0;
  for (let i = keepLatest; i < rows.length; i += 1) {
    const r = rows[i];
    if (r.status === 'busy' || r.user_takeover === 1) continue;
    const isActivePreview = db
      .prepare("SELECT 1 FROM preview_sessions WHERE sandbox_id = ? AND status != 'stopped' LIMIT 1")
      .get(r.id);
    if (isActivePreview) continue;
    try {
      fs.rmSync(r.workdir, { recursive: true, force: true });
      db.prepare('DELETE FROM sandboxes WHERE id = ?').run(r.id);
      removed += 1;
    } catch {
      // Ignore cleanup failure for locked directories
    }
  }
  return removed;
}

export function setSandboxTakeover(params: {
  sandboxId: string;
  active: boolean;
  userId?: string | null;
}): { active: boolean; sandboxId: string; userId: string | null; at: string | null } {
  const db = getDb();
  const now = new Date().toISOString();
  if (params.active) {
    db.prepare(
      'UPDATE sandboxes SET user_takeover = 1, user_takeover_by = ?, user_takeover_at = ?, updated_at = ? WHERE id = ?'
    ).run(params.userId ?? null, now, now, params.sandboxId);
    return { active: true, sandboxId: params.sandboxId, userId: params.userId ?? null, at: now };
  }
  db.prepare(
    'UPDATE sandboxes SET user_takeover = 0, user_takeover_by = NULL, user_takeover_at = NULL, updated_at = ? WHERE id = ?'
  ).run(now, params.sandboxId);
  return { active: false, sandboxId: params.sandboxId, userId: null, at: null };
}

export function getProjectTakeoverState(projectId: string): {
  active: boolean;
  sandboxId: string | null;
  userId: string | null;
  at: string | null;
} {
  const db = getDb();
  const row = db
    .prepare(
      'SELECT id, user_takeover_by, user_takeover_at FROM sandboxes WHERE project_id = ? AND user_takeover = 1 ORDER BY updated_at DESC LIMIT 1'
    )
    .get(projectId) as { id: string; user_takeover_by: string | null; user_takeover_at: string | null } | undefined;
  if (!row) {
    return { active: false, sandboxId: null, userId: null, at: null };
  }
  return {
    active: true,
    sandboxId: row.id,
    userId: row.user_takeover_by,
    at: row.user_takeover_at,
  };
}

export function provisionSandbox(params: {
  projectId: string;
  workspaceId: string;
  runId: string | null;
  agentId: string | null;
  branchName: string;
  runtimeProfileId: string;
  baseRevisionId: string | null;
}): { id: string; workdir: string } {
  const db = getDb();
  pruneStaleSandboxesForProject(params.projectId, 4);
  const sandboxId = newId('sbx');
  const workdir = path.join(SANDBOXES_DIR, sandboxId);
  fs.mkdirSync(workdir, { recursive: true });
  materializeRevisionToDir(params.baseRevisionId, workdir);

  const quotas = getConfigSection<Record<string, unknown>>('quotasAndBudgets', params.workspaceId);
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO sandboxes (id, project_id, run_id, agent_id, branch_name, runtime_profile_id, workdir, status, limits_json, last_revision_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?, ?, ?)
  `).run(
    sandboxId,
    params.projectId,
    params.runId,
    params.agentId,
    params.branchName,
    params.runtimeProfileId,
    workdir,
    JSON.stringify({
      wallTimeMs: quotas.sandboxWallTimeMs ?? 60000,
      maxOutputBytes: quotas.sandboxMaxOutputBytes ?? 262144,
      maxProcesses: quotas.sandboxMaxProcesses ?? 32,
      egressPolicy: quotas.egressPolicy ?? 'restricted_package_registries',
    }),
    params.baseRevisionId,
    now,
    now
  );

  return { id: sandboxId, workdir };
}

export function buildScrubbedSandboxEnv(
  sandboxWorkdir: string,
  projectSecrets: Record<string, string> = {}
): NodeJS.ProcessEnv {
  const tmpHome = path.join(sandboxWorkdir, '.uab_tmp_home');
  fs.mkdirSync(tmpHome, { recursive: true });
  const sanitizedSecrets = { ...projectSecrets };
  // Never allow sandbox child processes to bind Relay's main server port 3000
  if (!sanitizedSecrets.PORT || sanitizedSecrets.PORT === '3000') {
    sanitizedSecrets.PORT = '4100';
  }
  if (!sanitizedSecrets.HOST) {
    sanitizedSecrets.HOST = '127.0.0.1';
  }
  return {
    PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
    HOME: tmpHome,
    TMPDIR: tmpHome,
    LANG: 'C.UTF-8',
    TERM: 'xterm-256color',
    CI: 'true',
    // Strictly never forward GEMINI_API_KEY, SECRETS_MASTER_KEY, or provider credentials!
    ...sanitizedSecrets,
  };
}

export async function executeInSandbox(params: {
  sandboxId: string;
  command: string;
  cwdRelative?: string;
  actorType: 'user' | 'agent' | 'system';
  actorId: string;
  runId?: string | null;
  taskId?: string | null;
  revisionId?: string | null;
  timeoutMs?: number;
  projectSecrets?: Record<string, string>;
  onChunk?: (stream: 'stdout' | 'stderr', text: string) => void;
}): Promise<{
  executionId: string;
  exitCode: number;
  status: ExecutionStatus;
  testsDiscovered: number;
  testsPassed: number;
  testsFailed: number;
  outputExcerpt: string;
  durationMs: number;
}> {
  const db = getDb();
  const sbx = db
    .prepare(`
      SELECT s.*, p.workspace_id
      FROM sandboxes s
      JOIN projects p ON s.project_id = p.id
      WHERE s.id = ?
    `)
    .get(params.sandboxId) as {
      id: string;
      project_id: string;
      workspace_id: string;
      runtime_profile_id: string;
      workdir: string;
      limits_json: string;
      status: string;
    } | undefined;

  if (!sbx) {
    throw new Error(`Sandbox ${params.sandboxId} not found.`);
  }

  let effectiveCwd = sbx.workdir;
  if (params.cwdRelative && params.cwdRelative !== '.' && params.cwdRelative !== '') {
    const safe = resolveSafePath(sbx.workdir, params.cwdRelative);
    if (!safe.ok) throw new Error(safe.error);
    effectiveCwd = safe.fullPath;
  }

  const limits = safeJsonParse<{ wallTimeMs?: number; maxOutputBytes?: number }>(sbx.limits_json, {});
  const timeoutMs = Math.min(params.timeoutMs ?? limits.wallTimeMs ?? 60000, 120000);
  const maxBytes = limits.maxOutputBytes ?? 262144;
  const executionId = newId('cmd');
  const startedAt = new Date().toISOString();
  const startMs = Date.now();

  db.prepare(`
    INSERT INTO command_executions (id, sandbox_id, project_id, run_id, task_id, revision_id, actor_type, actor_id, command, cwd, status, started_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', ?)
  `).run(
    executionId,
    sbx.id,
    sbx.project_id,
    params.runId ?? null,
    params.taskId ?? null,
    params.revisionId ?? null,
    params.actorType,
    params.actorId,
    params.command,
    path.relative(sbx.workdir, effectiveCwd) || '.',
    startedAt
  );

  db.prepare('UPDATE sandboxes SET status = ?, updated_at = ? WHERE id = ?').run('busy', startedAt, sbx.id);

  const secretValues = Object.values(params.projectSecrets ?? {});
  const remoteUrl = process.env.REMOTE_RUNNER_URL?.trim() || null;

  // Dispatch to configured external REMOTE_RUNNER_URL if required local binary is missing
  if (remoteUrl) {
    const leadingBin = params.command.trim().split(/\s+/)[0]?.replace(/^.*\//, '');
    const caps = probeRunnerCapabilities(sbx.workspace_id);
    const binKnownMissing =
      leadingBin &&
      leadingBin in caps.binaries &&
      caps.binaries[leadingBin]?.available === false;

    if (binKnownMissing) {
      try {
        const filesPayload = collectFilesFromDir(effectiveCwd).map((f) => ({
          path: f.path,
          content: typeof f.content === 'string' ? f.content : f.content.toString('base64'),
          isBinary: Boolean(f.isBinary),
        }));
        const remoteToken = process.env.REMOTE_RUNNER_TOKEN?.trim();
        const remoteHeaders: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (remoteToken) {
          remoteHeaders.Authorization = `Bearer ${remoteToken}`;
        }
        const remoteRes = await fetch(`${remoteUrl.replace(/\/$/, '')}/exec`, {
          method: 'POST',
          headers: remoteHeaders,
          body: JSON.stringify({
            command: params.command,
            timeoutMs,
            env: params.projectSecrets ?? {},
            files: filesPayload,
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        const remoteJson = (await remoteRes.json()) as {
          exitCode?: number;
          stdout?: string;
          stderr?: string;
          timedOut?: boolean;
        };
        const rawOut = `${remoteJson.stdout ?? ''}${remoteJson.stderr ? `\n${remoteJson.stderr}` : ''}`;
        const redacted = redactSecrets(rawOut, secretValues).slice(0, maxBytes);
        const exitCode = typeof remoteJson.exitCode === 'number' ? remoteJson.exitCode : remoteRes.ok ? 0 : 1;
        const timedOut = Boolean(remoteJson.timedOut);
        const counts = parseTestOutputCounts(redacted);
        const status = classifyTestExecution({
          exitCode,
          testsDiscovered: counts.discovered,
          testsPassed: counts.passed,
          testsFailed: counts.failed,
          timedOut,
          command: params.command,
          outputExcerpt: redacted,
        });
        const durationMs = Date.now() - startMs;
        const finishedAt = new Date().toISOString();
        db.prepare(`
          UPDATE command_executions
          SET status = ?, exit_code = ?, tests_discovered = ?, tests_passed = ?, tests_failed = ?, output_excerpt = ?, duration_ms = ?, finished_at = ?
          WHERE id = ?
        `).run(status, exitCode, counts.discovered, counts.passed, counts.failed, redacted, durationMs, finishedAt, executionId);
        db.prepare("UPDATE sandboxes SET status = 'ready', pid_group = NULL, updated_at = ? WHERE id = ?").run(finishedAt, sbx.id);
        return {
          executionId,
          exitCode,
          status,
          testsDiscovered: counts.discovered,
          testsPassed: counts.passed,
          testsFailed: counts.failed,
          outputExcerpt: redacted,
          durationMs,
        };
      } catch (err) {
        const msg = redactSecrets(
          `Remote runner dispatch failed (${err instanceof Error ? err.message : String(err)}).`,
          secretValues
        );
        const durationMs = Date.now() - startMs;
        const finishedAt = new Date().toISOString();
        db.prepare(`
          UPDATE command_executions
          SET status = 'command_failed', exit_code = 1, output_excerpt = ?, duration_ms = ?, finished_at = ?
          WHERE id = ?
        `).run(msg, durationMs, finishedAt, executionId);
        db.prepare("UPDATE sandboxes SET status = 'ready', pid_group = NULL, updated_at = ? WHERE id = ?").run(finishedAt, sbx.id);
        return {
          executionId,
          exitCode: 1,
          status: 'command_failed',
          testsDiscovered: 0,
          testsPassed: 0,
          testsFailed: 0,
          outputExcerpt: msg,
          durationMs,
        };
      }
    }
  }

  const env = buildScrubbedSandboxEnv(sbx.workdir, params.projectSecrets);
  const dockerDriverEnabled =
    process.env.SANDBOX_DRIVER === 'docker' &&
    spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], { encoding: 'utf8', timeout: 1500 }).status === 0;
  const dockerImage = process.env.SANDBOX_DOCKER_IMAGE?.trim() || 'node:22-bookworm-slim';

  return new Promise((resolve) => {
    const child = dockerDriverEnabled
      ? spawn(
          'docker',
          [
            'run',
            '--rm',
            '--network=none',
            '--memory=512m',
            '--cpus=1',
            '-v',
            `${sbx.workdir}:/workspace`,
            '-w',
            params.cwdRelative && params.cwdRelative !== '.' ? `/workspace/${params.cwdRelative.replace(/^\/+/, '')}` : '/workspace',
            dockerImage,
            '/bin/bash',
            '-lc',
            params.command,
          ],
          { cwd: effectiveCwd, env, detached: true }
        )
      : spawn('/bin/bash', ['-lc', params.command], {
          cwd: effectiveCwd,
          env,
          detached: true,
        });
    activeProcesses.set(executionId, child);
    if (child.pid) {
      db.prepare('UPDATE sandboxes SET pid_group = ? WHERE id = ?').run(child.pid, sbx.id);
    }

    let combined = '';
    let truncated = false;
    let timedOut = false;

    const append = (stream: 'stdout' | 'stderr', chunk: Buffer) => {
      const str = redactSecrets(chunk.toString('utf8'), secretValues);
      if (combined.length < maxBytes) {
        const remaining = maxBytes - combined.length;
        combined += str.slice(0, remaining);
        if (str.length > remaining) truncated = true;
      } else {
        truncated = true;
      }
      params.onChunk?.(stream, str);
    };

    child.stdout?.on('data', (d) => append('stdout', d));
    child.stderr?.on('data', (d) => append('stderr', d));

    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
      }
    }, timeoutMs);

    child.on('close', (code) => {
      clearTimeout(timer);
      activeProcesses.delete(executionId);
      if (child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          // Process group already exited cleanly
        }
      }
      const exitCode = code ?? (timedOut ? 137 : 1);
      const durationMs = Date.now() - startMs;
      const finishedAt = new Date().toISOString();

      const counts = parseTestOutputCounts(combined);
      const status = classifyTestExecution({
        exitCode,
        testsDiscovered: counts.discovered,
        testsPassed: counts.passed,
        testsFailed: counts.failed,
        timedOut,
        command: params.command,
        outputExcerpt: combined,
      });

      const finalOutput = truncated ? `${combined}\n[output truncated at ${maxBytes} bytes]` : combined;

      db.prepare(`
        UPDATE command_executions
        SET status = ?, exit_code = ?, tests_discovered = ?, tests_passed = ?, tests_failed = ?, output_excerpt = ?, duration_ms = ?, finished_at = ?
        WHERE id = ?
      `).run(status, exitCode, counts.discovered, counts.passed, counts.failed, finalOutput, durationMs, finishedAt, executionId);

      db.prepare("UPDATE sandboxes SET status = 'ready', pid_group = NULL, updated_at = ? WHERE id = ?").run(finishedAt, sbx.id);

      resolve({
        executionId,
        exitCode,
        status,
        testsDiscovered: counts.discovered,
        testsPassed: counts.passed,
        testsFailed: counts.failed,
        outputExcerpt: finalOutput,
        durationMs,
      });
    });
  });
}

export function killSandboxProcess(executionIdOrSandboxId: string): boolean {
  const direct = activeProcesses.get(executionIdOrSandboxId);
  if (direct && direct.pid) {
    try {
      process.kill(-direct.pid, 'SIGKILL');
    } catch {
      direct.kill('SIGKILL');
    }
    return true;
  }
  const db = getDb();
  const sbx = db.prepare('SELECT pid_group FROM sandboxes WHERE id = ?').get(executionIdOrSandboxId) as { pid_group: number | null } | undefined;
  if (sbx?.pid_group) {
    try {
      process.kill(-sbx.pid_group, 'SIGKILL');
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

const PTY_BRIDGE_SCRIPT = `
import os, pty, select, signal, struct, fcntl, termios, json

cols = max(20, min(400, int(os.environ.get('UAB_PTY_COLS', '100'))))
rows = max(5, min(120, int(os.environ.get('UAB_PTY_ROWS', '28'))))
master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))

pid = os.fork()
if pid == 0:
    os.setsid()
    os.dup2(slave, 0)
    os.dup2(slave, 1)
    os.dup2(slave, 2)
    os.close(master)
    os.close(slave)
    try:
        os.close(3)
    except OSError:
        pass
    os.execvp('/bin/bash', ['bash', '--norc', '--noprofile', '-i'])
else:
    os.close(slave)
    fds = [0, master]
    try:
        os.set_blocking(3, False)
        fds.append(3)
    except OSError:
        pass
    ctrl_buf = b''
    while True:
        try:
            r, _, _ = select.select(fds, [], [], 0.2)
        except InterruptedError:
            continue
        if master in r:
            try:
                data = os.read(master, 4096)
            except OSError:
                break
            if not data:
                break
            os.write(1, data)
        if 0 in r:
            data = os.read(0, 4096)
            if not data:
                break
            os.write(master, data)
        if 3 in r:
            try:
                chunk = os.read(3, 1024)
                if chunk:
                    ctrl_buf += chunk
                    while b'\\n' in ctrl_buf:
                        line, ctrl_buf = ctrl_buf.split(b'\\n', 1)
                        try:
                            msg = json.loads(line.decode('utf-8'))
                            if 'cols' in msg and 'rows' in msg:
                                c = max(20, min(400, int(msg['cols'])))
                                rw = max(5, min(120, int(msg['rows'])))
                                fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack('HHHH', rw, c, 0, 0))
                                os.killpg(pid, signal.SIGWINCH)
                        except Exception:
                            pass
            except OSError:
                pass
        wpid, _ = os.waitpid(pid, os.WNOHANG)
        if wpid == pid:
            break
    os.close(master)
`;

export function attachInteractiveTerminal(ws: WebSocket, sandboxId: string, userId: string): void {
  const db = getDb();
  const sbx = db
    .prepare('SELECT id, workdir, user_takeover, user_takeover_by, user_takeover_at FROM sandboxes WHERE id = ?')
    .get(sandboxId) as
    | { id: string; workdir: string; user_takeover: number; user_takeover_by: string | null; user_takeover_at: string | null }
    | undefined;
  if (!sbx) {
    ws.send(JSON.stringify({ type: 'error', message: 'Sandbox not found' }));
    ws.close();
    return;
  }

  let currentCwd = sbx.workdir;
  let runningChild: ChildProcess | null = null;
  let ptyChild: ChildProcess | null = null;
  let ptyResizeStream: NodeJS.WritableStream | null = null;
  let userTakeover = sbx.user_takeover === 1;

  const stopPty = () => {
    if (ptyChild?.pid) {
      try {
        process.kill(-ptyChild.pid, 'SIGKILL');
      } catch {
        ptyChild.kill('SIGKILL');
      }
    }
    ptyChild = null;
    ptyResizeStream = null;
  };

  ws.on('close', () => {
    stopPty();
    if (runningChild?.pid) {
      try {
        process.kill(-runningChild.pid, 'SIGKILL');
      } catch {
        runningChild.kill('SIGKILL');
      }
    }
  });

  ws.send(
    JSON.stringify({
      type: 'ready',
      sandboxId,
      cwd: '.',
      userId,
      userTakeover,
      userTakeoverAt: sbx.user_takeover_at,
      ptySupported: probeBinary('python3').available,
    })
  );

  ws.on('message', (raw) => {
    let msg: { type: string; command?: string; data?: string; cwd?: string; cols?: number; rows?: number };
    try {
      msg = JSON.parse(raw.toString('utf8'));
    } catch {
      return;
    }

    if (msg.type === 'takeover') {
      const next = setSandboxTakeover({ sandboxId, active: true, userId });
      userTakeover = true;
      ws.send(JSON.stringify({ type: 'takeover_state', ...next }));
      ws.send(JSON.stringify({ type: 'system', text: 'Manual takeover active. Conflicting agent file integrations are paused for this project until you release control.\n' }));
      return;
    }

    if (msg.type === 'release_takeover') {
      const next = setSandboxTakeover({ sandboxId, active: false, userId: null });
      userTakeover = false;
      ws.send(JSON.stringify({ type: 'takeover_state', ...next }));
      ws.send(JSON.stringify({ type: 'system', text: 'Manual takeover released. Agents can resume integrating approved changes.\n' }));
      return;
    }

    if (msg.type === 'pty_start') {
      if (ptyChild) return;
      if (!probeBinary('python3').available) {
        ws.send(JSON.stringify({ type: 'system', text: 'PTY bridge unavailable (python3 missing); using line mode.\n' }));
        return;
      }
      const cols = Math.max(20, Math.min(400, Number(msg.cols) || 100));
      const rows = Math.max(5, Math.min(120, Number(msg.rows) || 28));
      const env = {
        ...buildScrubbedSandboxEnv(sbx.workdir),
        TERM: 'xterm-256color',
        PS1: '\\[\\e[32m\\]\\W\\[\\e[0m\\] $ ',
        UAB_PTY_COLS: String(cols),
        UAB_PTY_ROWS: String(rows),
      };
      const child = spawn('python3', ['-u', '-c', PTY_BRIDGE_SCRIPT], {
        cwd: currentCwd,
        env,
        detached: true,
        stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
      });
      ptyChild = child;
      ptyResizeStream = (child.stdio?.[3] as NodeJS.WritableStream | undefined) ?? null;

      child.stdout?.on('data', (d) => {
        const text = redactSecrets(d.toString('utf8'));
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: 'pty_data', text }));
      });
      child.stderr?.on('data', (d) => {
        const text = redactSecrets(d.toString('utf8'));
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: 'pty_data', text }));
      });
      child.on('close', (code) => {
        if (ptyChild === child) {
          ptyChild = null;
          ptyResizeStream = null;
        }
        if (ws.readyState === ws.OPEN) {
          ws.send(JSON.stringify({ type: 'pty_exit', exitCode: code ?? 0 }));
        }
      });
      ws.send(JSON.stringify({ type: 'pty_ready', cols, rows }));
      return;
    }

    if (msg.type === 'pty_input' && msg.data !== undefined && ptyChild?.stdin?.writable) {
      ptyChild.stdin.write(msg.data);
      return;
    }

    if (msg.type === 'pty_resize' && ptyResizeStream && typeof msg.cols === 'number' && typeof msg.rows === 'number') {
      try {
        ptyResizeStream.write(JSON.stringify({ cols: msg.cols, rows: msg.rows }) + '\n');
      } catch {
        // ignore closed pipe
      }
      return;
    }

    if (msg.type === 'kill') {
      if (ptyChild?.stdin?.writable) {
        ptyChild.stdin.write('\x03');
      }
      if (runningChild?.pid) {
        try {
          process.kill(-runningChild.pid, 'SIGKILL');
        } catch {
          runningChild.kill('SIGKILL');
        }
      }
      return;
    }

    if (msg.type === 'stdin' && runningChild?.stdin?.writable && msg.data !== undefined) {
      runningChild.stdin.write(msg.data);
      return;
    }

    if (msg.type === 'exec' && msg.command) {
      const cmd = msg.command.trim();
      if (!cmd) return;

      // Handle bare cd or cd <target> explicitly to track relative cwd safely inside sandbox
      if (cmd === 'cd' || cmd.startsWith('cd ')) {
        const rawTarget = cmd === 'cd' ? '.' : cmd.slice(3).trim();
        const target = rawTarget.replace(/^(['"])(.*)\1$/, '$2');
        if (!target || target === '.' || target === '~' || target === '/') {
          currentCwd = sbx.workdir;
          ws.send(JSON.stringify({ type: 'cwd', cwd: '.' }));
          ws.send(JSON.stringify({ type: 'exit', exitCode: 0 }));
          return;
        }
        const candidateRel = path.relative(sbx.workdir, path.resolve(currentCwd, target));
        const safe = resolveSafePath(sbx.workdir, candidateRel);
        if (!safe.ok || !fs.existsSync(safe.fullPath) || !fs.statSync(safe.fullPath).isDirectory()) {
          ws.send(JSON.stringify({ type: 'stderr', text: `cd: cannot access '${target}' inside sandbox\n` }));
          ws.send(JSON.stringify({ type: 'exit', exitCode: 1 }));
          return;
        }
        currentCwd = safe.fullPath;
        ws.send(JSON.stringify({ type: 'cwd', cwd: safe.normalizedRelative || '.' }));
        ws.send(JSON.stringify({ type: 'exit', exitCode: 0 }));
        return;
      }

      const maxOutputBytes = 262144;
      const wallTimeMs = 60000;
      const env = buildScrubbedSandboxEnv(sbx.workdir);
      const started = Date.now();
      const child = spawn('/bin/bash', ['-lc', cmd], {
        cwd: currentCwd,
        env,
        detached: true,
      });
      runningChild = child;

      let outBuf = '';
      let truncated = false;
      let timedOut = false;

      const appendChunk = (stream: 'stdout' | 'stderr', d: Buffer) => {
        const txt = redactSecrets(d.toString('utf8'));
        let sliceToSend = '';
        if (outBuf.length < maxOutputBytes) {
          const remaining = maxOutputBytes - outBuf.length;
          sliceToSend = txt.slice(0, remaining);
          outBuf += sliceToSend;
          if (txt.length > remaining) truncated = true;
        } else {
          truncated = true;
        }
        if (ws.readyState === ws.OPEN && sliceToSend) {
          ws.send(JSON.stringify({ type: stream, text: sliceToSend }));
        }
      };

      child.stdout?.on('data', (d) => appendChunk('stdout', d));
      child.stderr?.on('data', (d) => appendChunk('stderr', d));

      const timer = setTimeout(() => {
        timedOut = true;
        if (ws.readyState === ws.OPEN) {
          ws.send(JSON.stringify({ type: 'stderr', text: `\n[command timed out after ${wallTimeMs / 1000}s]\n` }));
        }
        if (child.pid) {
          try {
            process.kill(-child.pid, 'SIGKILL');
          } catch {
            child.kill('SIGKILL');
          }
        }
      }, wallTimeMs);

      child.on('close', (code) => {
        clearTimeout(timer);
        runningChild = null;
        if (truncated && ws.readyState === ws.OPEN) {
          ws.send(JSON.stringify({ type: 'stderr', text: `\n[output truncated at ${maxOutputBytes} bytes]\n` }));
        }
        const exitCode = code ?? (timedOut ? 137 : 1);
        const counts = parseTestOutputCounts(outBuf);
        const status = classifyTestExecution({
          exitCode,
          testsDiscovered: counts.discovered,
          testsPassed: counts.passed,
          testsFailed: counts.failed,
          timedOut,
          command: cmd,
          outputExcerpt: outBuf.slice(0, 4096),
        });

        db.prepare(`
          INSERT INTO command_executions (id, sandbox_id, project_id, actor_type, actor_id, command, cwd, status, exit_code, tests_discovered, tests_passed, tests_failed, output_excerpt, duration_ms, started_at, finished_at)
          SELECT ?, id, project_id, 'user', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
          FROM sandboxes WHERE id = ?
        `).run(
          newId('cmd'),
          userId,
          cmd,
          path.relative(sbx.workdir, currentCwd) || '.',
          status,
          exitCode,
          counts.discovered,
          counts.passed,
          counts.failed,
          outBuf.slice(0, 8192),
          Date.now() - started,
          new Date(started).toISOString(),
          new Date().toISOString(),
          sandboxId
        );

        if (ws.readyState === ws.OPEN) {
          ws.send(JSON.stringify({ type: 'exit', exitCode, status, userTakeover }));
        }
      });
    }
  });
}

function probeBinary(bin: string): BinaryProbeResult {
  const safeBin = bin.replace(/[^a-zA-Z0-9._+-]/g, '');
  if (!safeBin) return { available: false, path: null, version: null };
  const whichRes = spawnSync('which', [safeBin], { encoding: 'utf8' });
  if (whichRes.status !== 0 || !whichRes.stdout?.trim()) {
    return { available: false, path: null, version: null };
  }
  const binPath = whichRes.stdout.trim().split('\n')[0];
  let version: string | null = null;
  if (safeBin === 'node') {
    version = process.version;
  } else {
    const verArg = safeBin === 'go' ? 'version' : safeBin === 'java' ? '-version' : '--version';
    const verRes = spawnSync(safeBin, [verArg], { encoding: 'utf8', timeout: 2000 });
    const raw = (verRes.stdout || verRes.stderr || '').trim().split('\n')[0];
    if (raw) version = raw.slice(0, 80);
  }
  return { available: true, path: binPath, version };
}

export function probeRunnerCapabilities(workspaceId = 'global'): RunnerCapabilities {
  const unshareRes = spawnSync('unshare', ['--user', '--pid', '--fork', '--mount-proc', 'true'], { encoding: 'utf8' });
  const dockerCheck = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], { encoding: 'utf8', timeout: 1500 });
  const dockerAvailable = dockerCheck.status === 0;
  const remoteUrl = process.env.REMOTE_RUNNER_URL?.trim() || null;

  const profiles = getConfigSection<RuntimeProfile[]>('runtimeProfiles', workspaceId) ?? [];
  const binaryNames = new Set<string>(['git', 'node', 'npm', 'python3', 'gcc', 'g++', 'make', 'docker', 'claude', 'codex', 'gemini', 'gh']);
  for (const p of profiles) {
    for (const b of p.requiredBinaries ?? []) {
      binaryNames.add(b);
    }
  }

  const binaries: Record<string, BinaryProbeResult> = {};
  for (const bin of binaryNames) {
    binaries[bin] = probeBinary(bin);
  }

  const profileStatuses: RunnerCapabilities['profileStatuses'] = {};
  for (const p of profiles) {
    const reqBins = p.requiredBinaries ?? [];
    const missingBinaries = reqBins.filter((b) => !binaries[b]?.available);
    if (missingBinaries.length === 0) {
      profileStatuses[p.id] = { status: 'verified_in_container', missingBinaries: [] };
    } else if (remoteUrl) {
      profileStatuses[p.id] = { status: 'remote_runner_ready', missingBinaries };
    } else {
      profileStatuses[p.id] = { status: 'requires_external_runner', missingBinaries };
    }
  }

  const sandboxDriver: RunnerCapabilities['sandboxDriver'] = remoteUrl
    ? 'remote'
    : process.env.SANDBOX_DRIVER === 'docker' && dockerAvailable
    ? 'docker'
    : 'subprocess';

  return {
    localUnshareSupported: unshareRes.status === 0,
    gitAvailable: binaries.git?.available ?? false,
    dockerAvailable,
    sandboxDriver,
    nodeVersion: process.version,
    pythonVersion: binaries.python3?.version ?? null,
    gccVersion: binaries.gcc?.version ?? null,
    makeVersion: binaries.make?.version ?? null,
    remoteRunnerConfigured: Boolean(remoteUrl),
    remoteRunnerUrl: remoteUrl,
    isolationBoundaryNote:
      sandboxDriver === 'remote'
        ? `Remote isolated runner gateway configured (${remoteUrl}); external language commands dispatch automatically when local binaries are absent.`
        : sandboxDriver === 'docker'
        ? 'Docker daemon active: sandbox commands execute in disposable --network=none containers with CPU/memory caps.'
        : 'Running in local container subprocess isolation (per-sandbox worktree, scrubbed environment without provider keys, detached process-group kill, wall-time and output ceilings). Docker daemon unavailable on host; configure REMOTE_RUNNER_URL or SANDBOX_DRIVER=docker on Docker hosts.',
    binaries,
    profileStatuses,
  };
}
