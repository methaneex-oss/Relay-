import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { Request, Response } from 'express';
import { decryptSecret, newId } from './crypto';
import { getConfigSection, getDb, HOSTED_DIR, recordAudit, safeJsonParse } from './db';
import { getSaasConnectorAccessToken } from './oauthConnectors';
import {
  buildScrubbedSandboxEnv,
  collectFilesFromDir,
  executeInSandbox,
  getRevisionFiles,
  provisionSandbox,
} from './runner';
import { allocateFreeLocalPort } from './preview';
import {
  auditDeploymentReadiness,
  buildVercelDeployPayload,
  filterProxyCookies,
  generateDeploymentArtifacts,
  resolveHostedAppMode,
  resolveHostedAppUrl,
  resolvePreviewStartPlan,
  scopeProxySetCookies,
  validateGitHubRepoSlug,
} from '../src/core/deploy';
import { validateCustomDomain } from '../src/core/saasOAuth';
import { redactSecrets, resolveSafePath, validateExternalEndpointUrl } from '../src/core/security';
import type { DeploymentAuditIssue, DeploymentRecord, RuntimeProfile } from '../src/core/types';

const HOSTED_RUNTIME_FILE = '.uab-hosted-runtime.json';

interface HostedRuntimeMeta {
  mode: 'dynamic_server';
  detectedKind: string;
  updatedAt: string;
}

interface LiveHostedProcess {
  projectId: string;
  port: number;
  child: ChildProcess;
  logs: string[];
}

const liveHostedApps = new Map<string, LiveHostedProcess>();
const startingHostedApps = new Map<string, Promise<LiveHostedProcess | null>>();

export function stopHostedProjectProcess(projectId: string): void {
  const proc = liveHostedApps.get(projectId);
  if (proc?.child.pid) {
    try {
      process.kill(-proc.child.pid, 'SIGKILL');
    } catch {
      try {
        proc.child.kill('SIGKILL');
      } catch {
        // ignore already dead
      }
    }
  }
  liveHostedApps.delete(projectId);
}

function cleanupAllHostedOnExit(): void {
  for (const projectId of [...liveHostedApps.keys()]) {
    stopHostedProjectProcess(projectId);
  }
}

process.once('SIGTERM', cleanupAllHostedOnExit);
process.once('SIGINT', cleanupAllHostedOnExit);

function copyPublishedDirSafe(srcDir: string, destDir: string): number {
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(destDir, { recursive: true });
  let count = 0;

  const walk = (curr: string) => {
    for (const entry of fs.readdirSync(curr, { withFileTypes: true })) {
      if (
        entry.name === 'node_modules' ||
        entry.name === '.git' ||
        entry.name === HOSTED_RUNTIME_FILE ||
        (entry.name.startsWith('.env') && entry.name !== '.env.example')
      ) {
        continue;
      }
      if (entry.isSymbolicLink()) continue;
      const full = path.join(curr, entry.name);
      const rel = path.relative(srcDir, full);
      const safeTarget = resolveSafePath(destDir, rel);
      if (!safeTarget.ok) continue;
      if (entry.isDirectory()) {
        fs.mkdirSync(safeTarget.fullPath, { recursive: true });
        walk(full);
      } else if (entry.isFile()) {
        fs.mkdirSync(path.dirname(safeTarget.fullPath), { recursive: true });
        fs.copyFileSync(full, safeTarget.fullPath);
        count += 1;
      }
    }
  };

  if (fs.existsSync(srcDir)) {
    walk(srcDir);
  }
  return count;
}

export function listProjectDeployments(projectId: string, workspaceId?: string): DeploymentRecord[] {
  const db = getDb();
  const rows = (
    workspaceId
      ? db
          .prepare(
            `SELECT d.* FROM deployments d
             JOIN projects p ON d.project_id = p.id
             WHERE d.project_id = ? AND p.workspace_id = ?
             ORDER BY d.created_at DESC LIMIT 20`
          )
          .all(projectId, workspaceId)
      : db.prepare('SELECT * FROM deployments WHERE project_id = ? ORDER BY created_at DESC LIMIT 20').all(projectId)
  ) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    projectId: String(r.project_id),
    revisionId: r.revision_id ? String(r.revision_id) : null,
    target: (String(r.target) as DeploymentRecord['target']) || 'hosted_snapshot',
    status: (String(r.status) as DeploymentRecord['status']) || 'failed',
    hostedUrl: r.hosted_url ? String(r.hosted_url) : null,
    webhookUrl: r.webhook_url ? String(r.webhook_url) : null,
    buildCommand: r.build_command ? String(r.build_command) : null,
    buildLog: String(r.build_log || ''),
    auditIssues: safeJsonParse<DeploymentAuditIssue[]>(String(r.audit_issues_json || '[]'), []),
    createdBy: String(r.created_by),
    createdAt: String(r.created_at),
    finishedAt: r.finished_at ? String(r.finished_at) : null,
  }));
}

export function runProjectDeployAudit(projectId: string, workspaceId: string) {
  const db = getDb();
  const project = db
    .prepare('SELECT id, name, stack_profile_id, active_revision_id FROM projects WHERE id = ? AND workspace_id = ?')
    .get(projectId, workspaceId) as
    | { id: string; name: string; stack_profile_id: string; active_revision_id: string | null }
    | undefined;
  if (!project) throw new Error('Project not found.');

  const files = project.active_revision_id ? getRevisionFiles(project.active_revision_id) : [];
  const textFiles = files.filter((f) => !f.isBinary).map((f) => ({ path: f.path, content: f.content }));
  const secretRows = db
    .prepare('SELECT name FROM project_secrets WHERE project_id = ?')
    .all(project.id) as Array<{ name: string }>;
  const secretNames = secretRows.map((s) => s.name);

  const issues = auditDeploymentReadiness(textFiles, secretNames);
  const artifacts = generateDeploymentArtifacts(project.name, project.stack_profile_id, textFiles);
  return { issues, artifacts, revisionId: project.active_revision_id };
}

export async function publishProjectDeployment(params: {
  projectId: string;
  workspaceId: string;
  userId: string;
  target: 'hosted_snapshot' | 'webhook';
  webhookUrl?: string;
}): Promise<DeploymentRecord> {
  const db = getDb();
  const project = db
    .prepare('SELECT id, name, stack_profile_id, active_revision_id FROM projects WHERE id = ? AND workspace_id = ?')
    .get(params.projectId, params.workspaceId) as
    | { id: string; name: string; stack_profile_id: string; active_revision_id: string | null }
    | undefined;
  if (!project) throw new Error('Project not found.');

  if (params.target === 'webhook') {
    const cleanUrl = params.webhookUrl?.trim() || '';
    if (!cleanUrl) {
      throw new Error('Provide an external deploy webhook URL.');
    }
    const urlCheck = validateExternalEndpointUrl(cleanUrl);
    if (!urlCheck.ok) {
      throw new Error(urlCheck.error || 'Deploy webhook URL blocked by security policy.');
    }
  }

  const { issues, artifacts, revisionId } = runProjectDeployAudit(params.projectId, params.workspaceId);
  const revTextFiles = (revisionId ? getRevisionFiles(revisionId) : [])
    .filter((f) => !f.isBinary)
    .map((f) => ({ path: f.path, content: f.content }));
  const hostedDecision = resolveHostedAppMode({
    files: revTextFiles,
    publishDir: artifacts.publishDir,
  });

  const deployId = newId('dep');
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO deployments (id, project_id, revision_id, target, status, hosted_url, webhook_url, build_command, build_log, audit_issues_json, created_by, created_at)
    VALUES (?, ?, ?, ?, 'building', NULL, ?, ?, '', ?, ?, ?)
  `).run(
    deployId,
    project.id,
    revisionId,
    params.target,
    params.webhookUrl?.trim() || null,
    artifacts.buildCommand,
    JSON.stringify(issues),
    params.userId,
    now
  );

  const blockingErrors = issues.filter((i) => i.severity === 'error');
  if (blockingErrors.length > 0) {
    const logText = blockingErrors.map((e) => `[AUDIT ERROR] ${e.code}: ${e.message}`).join('\n');
    const finishedAt = new Date().toISOString();
    db.prepare(`
      UPDATE deployments SET status = 'failed', build_log = ?, finished_at = ? WHERE id = ?
    `).run(logText, finishedAt, deployId);
    return listProjectDeployments(project.id).find((d) => d.id === deployId)!;
  }

  const sbx = provisionSandbox({
    projectId: project.id,
    workspaceId: params.workspaceId,
    runId: null,
    agentId: null,
    branchName: 'deploy',
    runtimeProfileId: project.stack_profile_id,
    baseRevisionId: revisionId,
  });

  const logs: string[] = [];
  let buildFailed = false;

  const pkgJsonPath = path.join(sbx.workdir, 'package.json');
  const hasNodeModules = fs.existsSync(path.join(sbx.workdir, 'node_modules'));
  let packageHasDeps = false;
  if (fs.existsSync(pkgJsonPath)) {
    try {
      const parsedPkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      packageHasDeps =
        Object.keys(parsedPkg.dependencies ?? {}).length > 0 ||
        Object.keys(parsedPkg.devDependencies ?? {}).length > 0;
    } catch {
      packageHasDeps = false;
    }
  }

  const shouldInstallNpm =
    packageHasDeps &&
    !hasNodeModules &&
    ((artifacts.buildCommand && artifacts.buildCommand.startsWith('npm')) ||
      hostedDecision.mode === 'dynamic_server');

  if (shouldInstallNpm) {
    logs.push('$ npm install --no-audit --no-fund');
    const installRes = await executeInSandbox({
      sandboxId: sbx.id,
      command: 'npm install --no-audit --no-fund',
      actorType: 'system',
      actorId: 'deploy',
      revisionId: revisionId ?? undefined,
      timeoutMs: 90000,
    });
    if (installRes.outputExcerpt) logs.push(installRes.outputExcerpt);
    if (installRes.exitCode !== 0) {
      buildFailed = true;
    }
  }

  if (!buildFailed && artifacts.buildCommand) {
    logs.push(`$ ${artifacts.buildCommand}`);
    const buildRes = await executeInSandbox({
      sandboxId: sbx.id,
      command: artifacts.buildCommand,
      actorType: 'system',
      actorId: 'deploy',
      revisionId: revisionId ?? undefined,
      timeoutMs: 90000,
    });
    if (buildRes.outputExcerpt) logs.push(buildRes.outputExcerpt);
    if (buildRes.exitCode !== 0) {
      buildFailed = true;
    }
  } else if (!artifacts.buildCommand) {
    logs.push(
      hostedDecision.mode === 'dynamic_server'
        ? `Packaging dynamic ${hostedDecision.detectedKind} application runtime.`
        : 'No build script required — packaging active revision snapshot directly.'
    );
  }

  if (buildFailed) {
    const finishedAt = new Date().toISOString();
    db.prepare("UPDATE deployments SET status = 'failed', build_log = ?, finished_at = ? WHERE id = ?").run(
      redactSecrets(logs.join('\n')).slice(0, 16000),
      finishedAt,
      deployId
    );
    return listProjectDeployments(project.id).find((d) => d.id === deployId)!;
  }

  stopHostedProjectProcess(project.id);
  const projectHostedRoot = path.join(HOSTED_DIR, project.id);
  const safePub = resolveSafePath(sbx.workdir, artifacts.publishDir);
  const srcDir =
    hostedDecision.mode === 'dynamic_server'
      ? sbx.workdir
      : safePub.ok && fs.existsSync(safePub.fullPath)
      ? safePub.fullPath
      : sbx.workdir;

  const copiedCount = copyPublishedDirSafe(srcDir, projectHostedRoot);

  if (hostedDecision.mode === 'dynamic_server') {
    const srcNodeModules = path.join(sbx.workdir, 'node_modules');
    const destNodeModules = path.join(projectHostedRoot, 'node_modules');
    if (fs.existsSync(srcNodeModules)) {
      fs.cpSync(srcNodeModules, destNodeModules, { recursive: true, verbatimSymlinks: true });
    }
    const meta: HostedRuntimeMeta = {
      mode: 'dynamic_server',
      detectedKind: hostedDecision.detectedKind,
      updatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(path.join(projectHostedRoot, HOSTED_RUNTIME_FILE), JSON.stringify(meta, null, 2), 'utf8');
    logs.push(`Published ${copiedCount} file(s) with managed live runtime (${hostedDecision.detectedKind}).`);
  } else {
    logs.push(`Published ${copiedCount} file(s) from "${artifacts.publishDir}" to static hosted snapshot.`);
  }

  let hostedUrl: string | null = resolveHostedAppUrl({
    projectId: project.id,
    projectName: project.name,
    hostedAppsBaseDomain: process.env.HOSTED_APPS_BASE_DOMAIN,
  });
  let finalStatus: DeploymentRecord['status'] = copiedCount > 0 ? 'live' : 'failed';

  if (params.target === 'webhook' && params.webhookUrl?.trim()) {
    try {
      const hookUrl = params.webhookUrl.trim();
      const resp = await fetch(hookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          deployId,
          projectId: project.id,
          projectName: project.name,
          revisionId,
          hostedSnapshotPath: hostedUrl,
          manifest: JSON.parse(artifacts.deployManifest),
        }),
      });
      logs.push(`Webhook POST ${hookUrl} -> HTTP ${resp.status}`);
      if (!resp.ok) finalStatus = 'failed';
    } catch (err) {
      logs.push(`Webhook dispatch failed: ${err instanceof Error ? err.message : String(err)}`);
      finalStatus = 'failed';
      hostedUrl = null;
    }
  }

  const finishedAt = new Date().toISOString();
  db.prepare(`
    UPDATE deployments
    SET status = ?, hosted_url = ?, build_log = ?, finished_at = ?
    WHERE id = ?
  `).run(finalStatus, hostedUrl, redactSecrets(logs.join('\n')).slice(0, 16000), finishedAt, deployId);

  recordAudit({
    workspaceId: params.workspaceId,
    actorId: params.userId,
    action: `deploy.${finalStatus}`,
    targetType: 'project',
    targetId: project.id,
    metadata: { deployId, target: params.target, hostedUrl, runtimeMode: hostedDecision.mode },
  });

  return listProjectDeployments(project.id).find((d) => d.id === deployId)!;
}

function readHostedRuntimeMeta(baseDir: string): HostedRuntimeMeta | null {
  const metaPath = path.join(baseDir, HOSTED_RUNTIME_FILE);
  if (!fs.existsSync(metaPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Partial<HostedRuntimeMeta>;
    if (parsed.mode === 'dynamic_server') {
      return {
        mode: 'dynamic_server',
        detectedKind: String(parsed.detectedKind || 'node_start'),
        updatedAt: String(parsed.updatedAt || ''),
      };
    }
  } catch {
    // ignore corrupt meta
  }
  return null;
}

function resolveHostedStartCommand(baseDir: string, port: number, workspaceId: string, stackProfileId: string): {
  command: string;
  maxWaitMs: number;
} {
  const pkgPath = path.join(baseDir, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { scripts?: Record<string, string> };
      if (pkg.scripts?.start) {
        return {
          command: `PORT=${port} HOST=127.0.0.1 npm start`,
          maxWaitMs: 12000,
        };
      }
    } catch {
      // fall through
    }
  }
  const textFiles = collectFilesFromDir(baseDir)
    .filter((f) => !f.isBinary && typeof f.content === 'string')
    .map((f) => ({ path: f.path, content: f.content as string }));
  const hasNodeModules = fs.existsSync(path.join(baseDir, 'node_modules'));
  const profiles = getConfigSection<RuntimeProfile[]>('runtimeProfiles', workspaceId);
  const profile = profiles.find((p) => p.id === stackProfileId) ?? profiles[0];
  const plan = resolvePreviewStartPlan({
    port,
    files: textFiles,
    hasNodeModules,
    profileStartCommand: profile?.startCommand,
  });
  return { command: plan.command, maxWaitMs: plan.maxWaitMs };
}

async function ensureHostedAppRunning(projectId: string, baseDir: string): Promise<LiveHostedProcess | null> {
  const existing = liveHostedApps.get(projectId);
  if (existing && existing.child.exitCode === null) {
    return existing;
  }

  const inflight = startingHostedApps.get(projectId);
  if (inflight) {
    return inflight;
  }

  const launchPromise = (async (): Promise<LiveHostedProcess | null> => {
    const db = getDb();
    const project = db
      .prepare('SELECT id, workspace_id, stack_profile_id FROM projects WHERE id = ?')
      .get(projectId) as { id: string; workspace_id: string; stack_profile_id: string } | undefined;
    if (!project) return null;

    const secretRows = db
      .prepare('SELECT name, encrypted_value, iv, tag FROM project_secrets WHERE project_id = ?')
      .all(project.id) as Array<{ name: string; encrypted_value: string; iv: string; tag: string }>;
    const projectSecrets: Record<string, string> = {};
    for (const row of secretRows) {
      try {
        projectSecrets[row.name] = decryptSecret(row.encrypted_value, row.iv, row.tag);
      } catch {
        // ignore invalid secret
      }
    }
    const secretValues = Object.values(projectSecrets);

    const port = await allocateFreeLocalPort();
    const { command, maxWaitMs } = resolveHostedStartCommand(
      baseDir,
      port,
      project.workspace_id,
      project.stack_profile_id
    );
    const env = {
      ...buildScrubbedSandboxEnv(baseDir, projectSecrets),
      PORT: String(port),
      HOST: '127.0.0.1',
      NODE_ENV: 'production',
    };

    const child = spawn('/bin/bash', ['-lc', command], {
      cwd: baseDir,
      env,
      detached: true,
    });

    const logs: string[] = [];
    const pushLog = (chunk: Buffer) => {
      const txt = redactSecrets(chunk.toString('utf8'), secretValues);
      logs.push(txt);
      if (logs.length > 100) logs.shift();
    };
    child.stdout?.on('data', pushLog);
    child.stderr?.on('data', pushLog);

    const proc: LiveHostedProcess = { projectId, port, child, logs };
    liveHostedApps.set(projectId, proc);

    child.on('close', () => {
      if (liveHostedApps.get(projectId)?.child === child) {
        liveHostedApps.delete(projectId);
      }
    });

    const targetUrl = `http://127.0.0.1:${port}/`;
    const maxAttempts = Math.max(15, Math.ceil(maxWaitMs / 350));
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      await new Promise((r) => setTimeout(r, 350));
      if (child.exitCode !== null) {
        break;
      }
      try {
        const resp = await fetch(targetUrl, { signal: AbortSignal.timeout(1000) });
        if (resp.status < 500) {
          return proc;
        }
      } catch {
        // still starting
      }
    }

    if (child.exitCode !== null) {
      liveHostedApps.delete(projectId);
      return null;
    }
    return proc;
  })();

  startingHostedApps.set(projectId, launchPromise);
  try {
    return await launchPromise;
  } finally {
    startingHostedApps.delete(projectId);
  }
}

const rehydratingHosted = new Map<string, Promise<boolean>>();

export async function rehydrateHostedSnapshotIfMissing(projectId: string): Promise<boolean> {
  const baseDir = path.join(HOSTED_DIR, projectId);
  if (fs.existsSync(baseDir)) {
    try {
      if (fs.readdirSync(baseDir).length > 0) return true;
    } catch {
      // fall through to rehydrate
    }
  }

  const inflight = rehydratingHosted.get(projectId);
  if (inflight) return inflight;

  const task = (async (): Promise<boolean> => {
    const db = getDb();
    const project = db
      .prepare('SELECT id, workspace_id, name, stack_profile_id, active_revision_id FROM projects WHERE id = ?')
      .get(projectId) as
      | { id: string; workspace_id: string; name: string; stack_profile_id: string; active_revision_id: string | null }
      | undefined;
    if (!project) return false;

    const liveDep = db
      .prepare(`
        SELECT revision_id FROM deployments
        WHERE project_id = ? AND target = 'hosted_snapshot' AND status = 'live'
        ORDER BY created_at DESC LIMIT 1
      `)
      .get(projectId) as { revision_id: string | null } | undefined;
    if (!liveDep) return false;

    const revisionId = liveDep.revision_id || project.active_revision_id;
    const revFiles = revisionId ? getRevisionFiles(revisionId) : [];
    if (revFiles.length === 0) return false;

    const revTextFiles = revFiles.filter((f) => !f.isBinary).map((f) => ({ path: f.path, content: f.content }));
    const artifacts = generateDeploymentArtifacts(project.name, project.stack_profile_id, revTextFiles);
    const hostedDecision = resolveHostedAppMode({
      files: revTextFiles,
      publishDir: artifacts.publishDir,
    });

    const sbx = provisionSandbox({
      projectId: project.id,
      workspaceId: project.workspace_id,
      runId: null,
      agentId: 'rehydrate',
      branchName: 'deploy',
      runtimeProfileId: project.stack_profile_id,
      baseRevisionId: revisionId,
    });

    const pkgJsonPath = path.join(sbx.workdir, 'package.json');
    const hasNodeModules = fs.existsSync(path.join(sbx.workdir, 'node_modules'));
    let packageHasDeps = false;
    if (fs.existsSync(pkgJsonPath)) {
      try {
        const parsedPkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')) as {
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
        };
        packageHasDeps =
          Object.keys(parsedPkg.dependencies ?? {}).length > 0 ||
          Object.keys(parsedPkg.devDependencies ?? {}).length > 0;
      } catch {
        packageHasDeps = false;
      }
    }

    const shouldInstallNpm =
      packageHasDeps &&
      !hasNodeModules &&
      ((artifacts.buildCommand && artifacts.buildCommand.startsWith('npm')) ||
        hostedDecision.mode === 'dynamic_server');

    if (shouldInstallNpm) {
      const installRes = await executeInSandbox({
        sandboxId: sbx.id,
        command: 'npm install --no-audit --no-fund',
        actorType: 'system',
        actorId: 'rehydrate',
        revisionId: revisionId ?? undefined,
        timeoutMs: 90000,
      });
      if (installRes.exitCode !== 0) return false;
    }

    if (artifacts.buildCommand) {
      const buildRes = await executeInSandbox({
        sandboxId: sbx.id,
        command: artifacts.buildCommand,
        actorType: 'system',
        actorId: 'rehydrate',
        revisionId: revisionId ?? undefined,
        timeoutMs: 90000,
      });
      if (buildRes.exitCode !== 0) return false;
    }

    const safePub = resolveSafePath(sbx.workdir, artifacts.publishDir);
    const srcDir =
      hostedDecision.mode === 'dynamic_server'
        ? sbx.workdir
        : safePub.ok && fs.existsSync(safePub.fullPath)
        ? safePub.fullPath
        : sbx.workdir;

    const copied = copyPublishedDirSafe(srcDir, baseDir);
    if (copied === 0) return false;

    if (hostedDecision.mode === 'dynamic_server') {
      const srcNodeModules = path.join(sbx.workdir, 'node_modules');
      const destNodeModules = path.join(baseDir, 'node_modules');
      if (fs.existsSync(srcNodeModules)) {
        fs.cpSync(srcNodeModules, destNodeModules, { recursive: true, verbatimSymlinks: true });
      }
      const meta: HostedRuntimeMeta = {
        mode: 'dynamic_server',
        detectedKind: hostedDecision.detectedKind,
        updatedAt: new Date().toISOString(),
      };
      fs.writeFileSync(path.join(baseDir, HOSTED_RUNTIME_FILE), JSON.stringify(meta, null, 2), 'utf8');
    }

    return fs.existsSync(baseDir);
  })();

  rehydratingHosted.set(projectId, task);
  try {
    return await task;
  } finally {
    rehydratingHosted.delete(projectId);
  }
}

export async function ensureHostedAppProcessByProjectId(projectId: string): Promise<number | null> {
  await rehydrateHostedSnapshotIfMissing(projectId);
  const baseDir = path.join(HOSTED_DIR, projectId);
  if (!fs.existsSync(baseDir)) return null;
  const runtimeMeta = readHostedRuntimeMeta(baseDir);
  if (!runtimeMeta) return null;
  const proc = await ensureHostedAppRunning(projectId, baseDir);
  return proc?.port ?? null;
}

export function updateProjectCustomDomain(
  projectId: string,
  workspaceId: string,
  userId: string,
  rawDomain: string
): string | null {
  const db = getDb();
  const project = db
    .prepare('SELECT id FROM projects WHERE id = ? AND workspace_id = ?')
    .get(projectId, workspaceId);
  if (!project) throw new Error('Project not found.');

  const trimmed = String(rawDomain || '').trim();
  if (!trimmed) {
    db.prepare('UPDATE projects SET custom_domain = NULL, updated_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      projectId
    );
    recordAudit({
      workspaceId,
      actorId: userId,
      action: 'project.custom_domain_cleared',
      targetType: 'project',
      targetId: projectId,
    });
    return null;
  }

  const check = validateCustomDomain(trimmed);
  if (!check.ok) {
    throw new Error(check.error);
  }

  const collision = db
    .prepare('SELECT id FROM projects WHERE LOWER(custom_domain) = ? AND id != ? LIMIT 1')
    .get(check.domain, projectId) as { id: string } | undefined;
  if (collision) {
    throw new Error(`Custom domain "${check.domain}" is already assigned to another project.`);
  }

  db.prepare('UPDATE projects SET custom_domain = ?, updated_at = ? WHERE id = ?').run(
    check.domain,
    new Date().toISOString(),
    projectId
  );

  recordAudit({
    workspaceId,
    actorId: userId,
    action: 'project.custom_domain_updated',
    targetType: 'project',
    targetId: projectId,
    metadata: { customDomain: check.domain },
  });

  return check.domain;
}

export async function serveOrProxyHostedProject(req: Request, res: Response, projectId: string): Promise<void> {
  if (!/^prj_[a-zA-Z0-9]+$/.test(projectId)) {
    res.status(404).send('Hosted snapshot not found.');
    return;
  }

  const hostedPrefix = `/hosted/${projectId}`;
  const rawPathOnly = req.originalUrl.split('?')[0];
  if (req.method === 'GET' && rawPathOnly === hostedPrefix) {
    const queryIdx = req.originalUrl.indexOf('?');
    const qs = queryIdx >= 0 ? req.originalUrl.slice(queryIdx) : '';
    res.redirect(302, `${hostedPrefix}/${qs}`);
    return;
  }

  await rehydrateHostedSnapshotIfMissing(projectId);
  const baseDir = path.join(HOSTED_DIR, projectId);
  if (!fs.existsSync(baseDir)) {
    res.status(404).send('No live hosted build published for this project yet.');
    return;
  }

  const runtimeMeta = readHostedRuntimeMeta(baseDir);
  if (runtimeMeta) {
    const proc = await ensureHostedAppRunning(projectId, baseDir);
    if (!proc) {
      res.status(502).json({
        error: 'Hosted application runtime failed to start.',
        projectId,
      });
      return;
    }

    const subPath = req.originalUrl.startsWith(hostedPrefix)
      ? req.originalUrl.slice(hostedPrefix.length) || '/'
      : req.originalUrl || '/';
    const scopePrefix = `__uab_app_hst_${projectId.replace(/[^a-zA-Z0-9]/g, '')}__`;
    const isHttps =
      req.secure ||
      String(req.headers['x-forwarded-proto'] || '')
        .split(',')[0]
        .trim()
        .toLowerCase() === 'https';

    const proxyReq = http.request(
      {
        hostname: '127.0.0.1',
        port: proc.port,
        path: subPath.startsWith('/') ? subPath : `/${subPath}`,
        method: req.method,
        headers: {
          ...req.headers,
          host: `127.0.0.1:${proc.port}`,
          cookie: filterProxyCookies(req.headers.cookie, scopePrefix),
          authorization: '',
        },
      },
      (proxyRes) => {
        const headers = { ...proxyRes.headers };
        const scopedSetCookies = scopeProxySetCookies(proxyRes.headers['set-cookie'], {
          scopePrefix,
          mountPath: hostedPrefix.endsWith('/') ? hostedPrefix : `${hostedPrefix}/`,
          isHttps,
        });
        if (scopedSetCookies.length > 0) {
          headers['set-cookie'] = scopedSetCookies;
        } else {
          delete headers['set-cookie'];
        }
        headers['x-uab-hosted-project'] = projectId;
        res.writeHead(proxyRes.statusCode || 200, headers);
        proxyRes.pipe(res, { end: true });
      }
    );

    proxyReq.on('error', () => {
      if (!res.headersSent) {
        res.status(502).json({ error: 'Hosted application is temporarily unreachable.', projectId });
      }
    });

    req.pipe(proxyReq, { end: true });
    return;
  }

  // Static bundle serving with strict path confinement (supports /hosted/:id, subdomains, and custom domains)
  const stripped = rawPathOnly.startsWith(hostedPrefix)
    ? rawPathOnly.slice(hostedPrefix.length).replace(/^\/+/, '')
    : rawPathOnly.replace(/^\/+/, '');
  const relCandidate = stripped || 'index.html';
  const safe = resolveSafePath(baseDir, decodeURIComponent(relCandidate));
  if (!safe.ok || !fs.existsSync(safe.fullPath) || fs.statSync(safe.fullPath).isDirectory()) {
    const fallbackIndex = path.join(baseDir, 'index.html');
    if (fs.existsSync(fallbackIndex)) {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.sendFile(fallbackIndex);
      return;
    }
    res.status(404).send('File not found in hosted snapshot.');
    return;
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(safe.fullPath);
}

function collectPublishableRepoFiles(revisionId: string | null): Array<{ path: string; content: string; isBinary: boolean }> {
  if (!revisionId) return [];
  return getRevisionFiles(revisionId)
    .filter((f) => {
      const clean = f.path.replace(/\\/g, '/').replace(/^\/+/, '');
      if (!clean) return false;
      if (clean.startsWith('.git/') || clean.startsWith('node_modules/')) return false;
      if (/^\.env($|\.)/i.test(clean) && !/\.env\.example$/i.test(clean)) return false;
      if (/\.(db|sqlite|sqlite3)(-wal|-shm|-journal)?$/i.test(clean)) return false;
      return true;
    })
    .map((f) => ({
      path: f.path.replace(/\\/g, '/').replace(/^\/+/, ''),
      content: f.content,
      isBinary: f.isBinary,
    }));
}

export async function publishProjectToGitHub(params: {
  projectId: string;
  workspaceId: string;
  userId: string;
  repoSlug: string;
  branch?: string;
  commitMessage?: string;
  githubToken?: string;
}): Promise<DeploymentRecord> {
  const db = getDb();
  const project = db
    .prepare('SELECT id, name, stack_profile_id, active_revision_id FROM projects WHERE id = ? AND workspace_id = ?')
    .get(params.projectId, params.workspaceId) as
    | { id: string; name: string; stack_profile_id: string; active_revision_id: string | null }
    | undefined;
  if (!project) throw new Error('Project not found.');

  const slugCheck = validateGitHubRepoSlug(params.repoSlug);
  if (!slugCheck.ok || !slugCheck.owner || !slugCheck.repo) {
    throw new Error(slugCheck.error || 'Invalid GitHub repository slug.');
  }
  const token = (params.githubToken || '').trim() || getSaasConnectorAccessToken(params.workspaceId, 'github') || '';
  if (!token) {
    throw new Error('Connect GitHub in Connections (1-click OAuth) or provide a personal access token.');
  }
  const branch = (params.branch?.trim() || 'main').replace(/^refs\/heads\//, '');
  if (!/^[A-Za-z0-9_.\-\/]{1,100}$/.test(branch) || branch.includes('..')) {
    throw new Error('Invalid Git branch name.');
  }

  const { issues, revisionId } = runProjectDeployAudit(params.projectId, params.workspaceId);
  const deployId = newId('dep');
  const now = new Date().toISOString();
  const repoUrl = `https://github.com/${slugCheck.owner}/${slugCheck.repo}`;

  db.prepare(`
    INSERT INTO deployments (id, project_id, revision_id, target, status, hosted_url, webhook_url, build_command, build_log, audit_issues_json, created_by, created_at)
    VALUES (?, ?, ?, 'github', 'building', NULL, ?, NULL, '', ?, ?, ?)
  `).run(deployId, project.id, revisionId, repoUrl, JSON.stringify(issues), params.userId, now);

  const blockingErrors = issues.filter((i) => i.severity === 'error');
  if (blockingErrors.length > 0) {
    const logText = blockingErrors.map((e) => `[AUDIT ERROR] ${e.code}: ${e.message}`).join('\n');
    db.prepare("UPDATE deployments SET status = 'failed', build_log = ?, finished_at = ? WHERE id = ?").run(
      logText,
      new Date().toISOString(),
      deployId
    );
    return listProjectDeployments(project.id).find((d) => d.id === deployId)!;
  }

  const files = collectPublishableRepoFiles(revisionId);
  if (files.length === 0) {
    db.prepare("UPDATE deployments SET status = 'failed', build_log = ?, finished_at = ? WHERE id = ?").run(
      'No publishable files found in active revision.',
      new Date().toISOString(),
      deployId
    );
    return listProjectDeployments(project.id).find((d) => d.id === deployId)!;
  }

  const logs: string[] = [];
  const ghHeaders = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Universal-Agent-Bridge',
    'Content-Type': 'application/json',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  const ghRequest = async <T>(apiPath: string, init: RequestInit = {}): Promise<{ ok: boolean; status: number; data: T }> => {
    const resp = await fetch(`https://api.github.com${apiPath}`, {
      ...init,
      headers: { ...ghHeaders, ...(init.headers as Record<string, string> | undefined) },
      signal: AbortSignal.timeout(15000),
    });
    const data = (await resp.json().catch(() => ({}))) as T;
    return { ok: resp.ok, status: resp.status, data };
  };

  let finalStatus: DeploymentRecord['status'] = 'live';
  let finalUrl: string | null = `${repoUrl}/tree/${encodeURIComponent(branch)}`;

  try {
    const repoCheck = await ghRequest<{ message?: string; default_branch?: string }>(
      `/repos/${encodeURIComponent(slugCheck.owner)}/${encodeURIComponent(slugCheck.repo)}`
    );
    if (!repoCheck.ok) {
      throw new Error(repoCheck.data.message || `GitHub repository access failed (${repoCheck.status}).`);
    }

    const encodedRef = branch.split('/').map(encodeURIComponent).join('/');
    let refRes = await ghRequest<{ object?: { sha: string }; message?: string }>(
      `/repos/${encodeURIComponent(slugCheck.owner)}/${encodeURIComponent(slugCheck.repo)}/git/ref/heads/${encodedRef}`
    );

    if (!refRes.ok && (refRes.status === 404 || refRes.status === 409)) {
      // Bootstrap empty repository or new branch from default branch if possible
      const seedFile = files[0];
      const seedContentB64 = seedFile.isBinary ? seedFile.content : Buffer.from(seedFile.content, 'utf8').toString('base64');
      const putSeed = await ghRequest<{ commit?: { sha: string }; message?: string }>(
        `/repos/${encodeURIComponent(slugCheck.owner)}/${encodeURIComponent(slugCheck.repo)}/contents/${seedFile.path.split('/').map(encodeURIComponent).join('/')}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            message: 'Initialize repository',
            content: seedContentB64,
            branch,
          }),
        }
      );
      if (!putSeed.ok) {
        throw new Error(putSeed.data.message || `Unable to initialize GitHub branch "${branch}" (${putSeed.status}).`);
      }
      refRes = await ghRequest<{ object?: { sha: string }; message?: string }>(
        `/repos/${encodeURIComponent(slugCheck.owner)}/${encodeURIComponent(slugCheck.repo)}/git/ref/heads/${encodedRef}`
      );
    }

    const parentCommitSha = refRes.data.object?.sha;
    if (!parentCommitSha) {
      throw new Error('Could not resolve GitHub branch HEAD SHA.');
    }

    const parentCommit = await ghRequest<{ tree?: { sha: string }; message?: string }>(
      `/repos/${encodeURIComponent(slugCheck.owner)}/${encodeURIComponent(slugCheck.repo)}/git/commits/${parentCommitSha}`
    );
    if (!parentCommit.ok || !parentCommit.data.tree?.sha) {
      throw new Error(parentCommit.data.message || 'Unable to inspect GitHub base commit tree.');
    }

    const treeItems: Array<{ path: string; mode: '100644'; type: 'blob'; sha: string }> = [];
    for (const f of files) {
      const contentB64 = f.isBinary ? f.content : Buffer.from(f.content, 'utf8').toString('base64');
      const blobRes = await ghRequest<{ sha?: string; message?: string }>(
        `/repos/${encodeURIComponent(slugCheck.owner)}/${encodeURIComponent(slugCheck.repo)}/git/blobs`,
        {
          method: 'POST',
          body: JSON.stringify({ content: contentB64, encoding: 'base64' }),
        }
      );
      if (!blobRes.ok || !blobRes.data.sha) {
        throw new Error(blobRes.data.message || `Failed creating Git blob for ${f.path}`);
      }
      treeItems.push({ path: f.path, mode: '100644', type: 'blob', sha: blobRes.data.sha });
    }

    const treeRes = await ghRequest<{ sha?: string; message?: string }>(
      `/repos/${encodeURIComponent(slugCheck.owner)}/${encodeURIComponent(slugCheck.repo)}/git/trees`,
      {
        method: 'POST',
        body: JSON.stringify({
          base_tree: parentCommit.data.tree.sha,
          tree: treeItems,
        }),
      }
    );
    if (!treeRes.ok || !treeRes.data.sha) {
      throw new Error(treeRes.data.message || 'Failed creating Git tree.');
    }

    const commitMsg = params.commitMessage?.trim() || `Publish ${project.name} (${revisionId || 'snapshot'})`;
    const commitRes = await ghRequest<{ sha?: string; message?: string }>(
      `/repos/${encodeURIComponent(slugCheck.owner)}/${encodeURIComponent(slugCheck.repo)}/git/commits`,
      {
        method: 'POST',
        body: JSON.stringify({
          message: commitMsg,
          tree: treeRes.data.sha,
          parents: [parentCommitSha],
        }),
      }
    );
    if (!commitRes.ok || !commitRes.data.sha) {
      throw new Error(commitRes.data.message || 'Failed creating Git commit.');
    }

    const updateRefRes = await ghRequest<{ message?: string }>(
      `/repos/${encodeURIComponent(slugCheck.owner)}/${encodeURIComponent(slugCheck.repo)}/git/refs/heads/${encodedRef}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ sha: commitRes.data.sha, force: false }),
      }
    );
    if (!updateRefRes.ok) {
      throw new Error(updateRefRes.data.message || 'Failed updating GitHub branch ref.');
    }

    logs.push(`Pushed ${files.length} file(s) to ${repoUrl} (${branch}) at commit ${commitRes.data.sha.slice(0, 8)}.`);
  } catch (err) {
    finalStatus = 'failed';
    finalUrl = null;
    logs.push(`GitHub publish failed: ${redactSecrets(err instanceof Error ? err.message : String(err), [token])}`);
  }

  db.prepare(`
    UPDATE deployments
    SET status = ?, hosted_url = ?, build_log = ?, finished_at = ?
    WHERE id = ?
  `).run(finalStatus, finalUrl, redactSecrets(logs.join('\n'), [token]).slice(0, 16000), new Date().toISOString(), deployId);

  recordAudit({
    workspaceId: params.workspaceId,
    actorId: params.userId,
    action: `deploy.github.${finalStatus}`,
    targetType: 'project',
    targetId: project.id,
    metadata: { deployId, repo: `${slugCheck.owner}/${slugCheck.repo}`, branch, hostedUrl: finalUrl },
  });

  return listProjectDeployments(project.id).find((d) => d.id === deployId)!;
}

export async function publishProjectToVercel(params: {
  projectId: string;
  workspaceId: string;
  userId: string;
  vercelToken?: string;
  vercelProjectName?: string;
}): Promise<DeploymentRecord> {
  const db = getDb();
  const project = db
    .prepare('SELECT id, name, stack_profile_id, active_revision_id FROM projects WHERE id = ? AND workspace_id = ?')
    .get(params.projectId, params.workspaceId) as
    | { id: string; name: string; stack_profile_id: string; active_revision_id: string | null }
    | undefined;
  if (!project) throw new Error('Project not found.');

  const token = (params.vercelToken || '').trim() || getSaasConnectorAccessToken(params.workspaceId, 'vercel') || '';
  if (!token) {
    throw new Error('Connect Vercel in Connections (1-click OAuth) or provide a Vercel API token.');
  }

  const { issues, artifacts, revisionId } = runProjectDeployAudit(params.projectId, params.workspaceId);
  const deployId = newId('dep');
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO deployments (id, project_id, revision_id, target, status, hosted_url, webhook_url, build_command, build_log, audit_issues_json, created_by, created_at)
    VALUES (?, ?, ?, 'vercel', 'building', NULL, 'https://api.vercel.com/v13/deployments', ?, '', ?, ?, ?)
  `).run(deployId, project.id, revisionId, artifacts.buildCommand, JSON.stringify(issues), params.userId, now);

  const blockingErrors = issues.filter((i) => i.severity === 'error');
  if (blockingErrors.length > 0) {
    const logText = blockingErrors.map((e) => `[AUDIT ERROR] ${e.code}: ${e.message}`).join('\n');
    db.prepare("UPDATE deployments SET status = 'failed', build_log = ?, finished_at = ? WHERE id = ?").run(
      logText,
      new Date().toISOString(),
      deployId
    );
    return listProjectDeployments(project.id).find((d) => d.id === deployId)!;
  }

  const textFiles = collectPublishableRepoFiles(revisionId)
    .filter((f) => !f.isBinary)
    .map((f) => ({ path: f.path, content: f.content }));

  const payload = buildVercelDeployPayload({
    projectName: params.vercelProjectName?.trim() || project.name,
    files: textFiles,
  });

  const logs: string[] = [];
  let finalStatus: DeploymentRecord['status'] = 'live';
  let finalUrl: string | null = null;

  try {
    const resp = await fetch('https://api.vercel.com/v13/deployments', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ...payload,
        target: 'production',
      }),
      signal: AbortSignal.timeout(20000),
    });

    const data = (await resp.json().catch(() => ({}))) as {
      id?: string;
      url?: string;
      inspectorUrl?: string;
      readyState?: string;
      error?: { message?: string };
    };

    if (!resp.ok || !data.url) {
      throw new Error(data.error?.message || `Vercel deployment API returned HTTP ${resp.status}.`);
    }

    finalUrl = data.url.startsWith('http') ? data.url : `https://${data.url}`;
    logs.push(`Created Vercel deployment "${payload.name}" -> ${finalUrl}`);
    if (data.inspectorUrl) logs.push(`Inspector: ${data.inspectorUrl}`);
    if (data.readyState) logs.push(`State: ${data.readyState}`);
  } catch (err) {
    finalStatus = 'failed';
    finalUrl = null;
    logs.push(`Vercel deploy failed: ${redactSecrets(err instanceof Error ? err.message : String(err), [token])}`);
  }

  db.prepare(`
    UPDATE deployments
    SET status = ?, hosted_url = ?, build_log = ?, finished_at = ?
    WHERE id = ?
  `).run(finalStatus, finalUrl, redactSecrets(logs.join('\n'), [token]).slice(0, 16000), new Date().toISOString(), deployId);

  recordAudit({
    workspaceId: params.workspaceId,
    actorId: params.userId,
    action: `deploy.vercel.${finalStatus}`,
    targetType: 'project',
    targetId: project.id,
    metadata: { deployId, vercelProject: payload.name, hostedUrl: finalUrl },
  });

  return listProjectDeployments(project.id).find((d) => d.id === deployId)!;
}

