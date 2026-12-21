import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import type { Request, Response } from 'express';
import {
  buildBrowserQaChecks,
  filterPreviewConsoleErrors,
  filterProxyCookies,
  resolvePreviewStartPlan,
  scopeProxySetCookies,
} from '../src/core/deploy';
import { redactSecrets } from '../src/core/security';
import type { BrowserQaCheck, PreviewStatus, RuntimeProfile } from '../src/core/types';
import { decryptSecret, generateToken, hashToken, newId } from './crypto';
import { ARTIFACTS_DIR, getConfigSection, getDb } from './db';
import { buildScrubbedSandboxEnv, collectFilesFromDir } from './runner';

interface LivePreviewProcess {
  sessionId: string;
  port: number;
  child: ChildProcess;
  logs: string[];
}

const livePreviews = new Map<string, LivePreviewProcess>();
let nextPortCursor = 3200;

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    // First confirm nothing is actively accepting connections on loopback
    const sock = net.createConnection({ port, host: '127.0.0.1' });
    let settled = false;
    const finish = (free: boolean) => {
      if (settled) return;
      settled = true;
      sock.destroy();
      resolve(free);
    };
    sock.setTimeout(150);
    sock.once('connect', () => finish(false));
    sock.once('timeout', () => {
      // Check binding on wildcard 0.0.0.0 as well so 0.0.0.0 listeners are detected
      const srv = net.createServer();
      srv.once('error', () => finish(false));
      srv.once('listening', () => srv.close(() => finish(true)));
      srv.listen(port, '0.0.0.0');
    });
    sock.once('error', () => {
      const srv = net.createServer();
      srv.once('error', () => finish(false));
      srv.once('listening', () => srv.close(() => finish(true)));
      srv.listen(port, '0.0.0.0');
    });
  });
}

export async function allocateFreeLocalPort(): Promise<number> {
  const used = new Set([...livePreviews.values()].map((p) => p.port));
  for (let tries = 0; tries < 200; tries++) {
    const candidate = nextPortCursor;
    nextPortCursor++;
    if (nextPortCursor > 3950) nextPortCursor = 3200;
    if (used.has(candidate)) continue;
    if (await isPortAvailable(candidate)) {
      return candidate;
    }
  }
  throw new Error('No free preview ports available in range 3200-3950.');
}

async function allocatePort(): Promise<number> {
  return allocateFreeLocalPort();
}

function cleanupAllPreviewsOnExit() {
  for (const proc of livePreviews.values()) {
    if (proc.child.pid) {
      try {
        process.kill(-proc.child.pid, 'SIGKILL');
      } catch {
        proc.child.kill('SIGKILL');
      }
    }
  }
  livePreviews.clear();
}

process.once('SIGTERM', cleanupAllPreviewsOnExit);
process.once('SIGINT', cleanupAllPreviewsOnExit);

export async function startPreviewSession(params: {
  projectId: string;
  workspaceId: string;
  runId: string | null;
  sandboxId: string;
  revisionId: string | null;
  serviceName?: string;
  startCommand?: string;
  port?: number;
  createdBy: string;
}): Promise<{
  sessionId: string;
  port: number;
  status: PreviewStatus;
  readinessStatus: string;
  previewUrl: string;
  rawToken: string;
  expiresAt: string;
  command: string;
  detectedKind: string;
  logs: string[];
}> {
  const db = getDb();
  const sbx = db
    .prepare('SELECT id, workdir, runtime_profile_id FROM sandboxes WHERE id = ?')
    .get(params.sandboxId) as { id: string; workdir: string; runtime_profile_id: string } | undefined;

  if (!sbx) {
    throw new Error('Sandbox not found for preview.');
  }

  const profiles = getConfigSection<RuntimeProfile[]>('runtimeProfiles', params.workspaceId);
  const profile = profiles.find((p) => p.id === sbx.runtime_profile_id) ?? profiles[0];

  const port = params.port || (await allocatePort());
  const textFiles = collectFilesFromDir(sbx.workdir)
    .filter((f) => !f.isBinary && typeof f.content === 'string')
    .map((f) => ({ path: f.path, content: f.content as string }));
  const hasNodeModules = fs.existsSync(path.join(sbx.workdir, 'node_modules'));

  const plan = resolvePreviewStartPlan({
    port,
    files: textFiles,
    hasNodeModules,
    profileStartCommand: profile?.startCommand,
    customCommand: params.startCommand,
  });

  const secretRows = db
    .prepare('SELECT name, encrypted_value, iv, tag FROM project_secrets WHERE project_id = ?')
    .all(params.projectId) as Array<{ name: string; encrypted_value: string; iv: string; tag: string }>;
  const projectSecrets: Record<string, string> = {};
  for (const row of secretRows) {
    try {
      projectSecrets[row.name] = decryptSecret(row.encrypted_value, row.iv, row.tag);
    } catch {
      // ignore corrupted secret entry
    }
  }
  const secretValues = Object.values(projectSecrets);

  const sessionId = newId('prv');
  const rawToken = generateToken();
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 60 * 60 * 1000).toISOString();

  const env = {
    ...buildScrubbedSandboxEnv(sbx.workdir, projectSecrets),
    PORT: String(port),
    HOST: '127.0.0.1',
    RELAY_PREVIEW_MODE: '1',
  };

  const child = spawn('/bin/bash', ['-lc', plan.command], {
    cwd: sbx.workdir,
    env,
    detached: true,
  });

  const logs: string[] = [];
  const pushLog = (chunk: Buffer) => {
    const txt = redactSecrets(chunk.toString('utf8'), secretValues);
    logs.push(txt);
    if (logs.length > 200) logs.shift();
  };
  child.stdout?.on('data', pushLog);
  child.stderr?.on('data', pushLog);

  livePreviews.set(sessionId, { sessionId, port, child, logs });

  child.on('close', () => {
    const existing = livePreviews.get(sessionId);
    if (existing?.child === child) {
      livePreviews.delete(sessionId);
      db.prepare("UPDATE preview_sessions SET status = 'stopped', readiness_status = 'stopped' WHERE id = ?").run(sessionId);
    }
  });

  let ready = false;
  let readinessStatus = 'starting';
  const targetUrl = `http://127.0.0.1:${port}/`;
  const maxAttempts = Math.max(15, Math.ceil(plan.maxWaitMs / 400));

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await new Promise((r) => setTimeout(r, 400));
    if (child.exitCode !== null) {
      readinessStatus = `exited_${child.exitCode}`;
      break;
    }
    try {
      const resp = await fetch(targetUrl, { signal: AbortSignal.timeout(1000) });
      if (resp.status < 500) {
        ready = true;
        readinessStatus = `http_${resp.status}_ok`;
        break;
      }
      readinessStatus = `http_${resp.status}`;
    } catch {
      readinessStatus = plan.needsInstall ? 'installing_and_starting' : 'waiting_for_http';
    }
  }

  const status: PreviewStatus = ready ? 'ready' : child.exitCode !== null ? 'unhealthy' : 'starting';
  const previewUrl = `/preview/${sessionId}/`;

  db.prepare(`
    INSERT INTO preview_sessions (id, project_id, run_id, sandbox_id, revision_id, service_name, target_port, token_hash, readiness_status, readiness_url, status, created_by, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    sessionId,
    params.projectId,
    params.runId,
    params.sandboxId,
    params.revisionId,
    params.serviceName || plan.detectedKind || profile?.name || 'web',
    port,
    tokenHash,
    readinessStatus,
    targetUrl,
    status,
    params.createdBy,
    expiresAt,
    now.toISOString()
  );

  return {
    sessionId,
    port,
    status,
    readinessStatus,
    previewUrl,
    rawToken,
    expiresAt,
    command: plan.command,
    detectedKind: plan.detectedKind,
    logs: logs.slice(-40),
  };
}

export function stopPreviewSession(sessionId: string): boolean {
  const db = getDb();
  const proc = livePreviews.get(sessionId);
  if (proc?.child.pid) {
    try {
      process.kill(-proc.child.pid, 'SIGKILL');
    } catch {
      proc.child.kill('SIGKILL');
    }
    livePreviews.delete(sessionId);
  }
  db.prepare("UPDATE preview_sessions SET status = 'stopped', readiness_status = 'stopped' WHERE id = ?").run(sessionId);
  return true;
}

export function getPreviewLogs(sessionId: string): string[] {
  return livePreviews.get(sessionId)?.logs ?? [];
}

export { filterProxyCookies };

export function proxyPreviewRequest(
  req: Request,
  res: Response,
  session: { id: string; target_port: number; status: string; expires_at: string }
): void {
  if (new Date(session.expires_at).getTime() < Date.now() || session.status === 'stopped') {
    res.status(410).json({ error: 'Preview session has expired or stopped. Restart preview to continue.' });
    return;
  }

  const live = livePreviews.get(session.id);
  const port = live?.port ?? session.target_port;
  const subPath = req.originalUrl.replace(new RegExp(`^/preview/${session.id}`), '') || '/';
  const scopePrefix = `__uab_app_${session.id.replace(/[^a-zA-Z0-9]/g, '')}__`;
  const isHttps =
    req.secure ||
    String(req.headers['x-forwarded-proto'] || '')
      .split(',')[0]
      .trim()
      .toLowerCase() === 'https';

  const proxyReq = http.request(
    {
      hostname: '127.0.0.1',
      port,
      path: subPath.startsWith('/') ? subPath : `/${subPath}`,
      method: req.method,
      headers: {
        ...req.headers,
        host: `127.0.0.1:${port}`,
        cookie: filterProxyCookies(req.headers.cookie, scopePrefix),
        authorization: '',
      },
    },
    (proxyRes) => {
      const headers = { ...proxyRes.headers };
      const scopedSetCookies = scopeProxySetCookies(proxyRes.headers['set-cookie'], {
        scopePrefix,
        mountPath: `/preview/${session.id}/`,
        isHttps,
      });
      if (scopedSetCookies.length > 0) {
        headers['set-cookie'] = scopedSetCookies;
      } else {
        delete headers['set-cookie'];
      }
      headers['x-uab-preview-session'] = session.id;
      res.writeHead(proxyRes.statusCode || 200, headers);
      proxyRes.pipe(res, { end: true });
    }
  );

  proxyReq.on('error', () => {
    res.status(502).json({
      error: 'Preview service is not responding on its target port.',
      sessionId: session.id,
      status: session.status,
    });
  });

  req.pipe(proxyReq, { end: true });
}

/**
 * Isolated headless browser inspection tool for Design/QA/Debug/Review agents.
 * Connects to the real running preview URL using an isolated Chromium session via playwright-cli,
 * captures screenshot evidence + DOM summary + console output without touching user browsing state.
 */
export async function inspectPreviewInBrowser(params: {
  sessionId: string;
  revisionId: string | null;
  path?: string;
  previewToken?: string;
}): Promise<{
  ok: boolean;
  url: string;
  title: string;
  textExcerpt: string;
  consoleErrors: string[];
  mobileOverflowPx?: number;
  brokenImagesCount?: number;
  interactiveCount?: number;
  qaChecks?: BrowserQaCheck[];
  screenshotPath: string | null;
  error?: string;
}> {
  const db = getDb();
  const session = db
    .prepare('SELECT id, target_port, status FROM preview_sessions WHERE id = ?')
    .get(params.sessionId) as { id: string; target_port: number; status: string } | undefined;

  if (!session || session.status === 'stopped') {
    return {
      ok: false,
      url: '',
      title: '',
      textExcerpt: '',
      consoleErrors: [],
      qaChecks: buildBrowserQaChecks({
        ok: false,
        title: '',
        bodyTextLength: 0,
        consoleErrors: [],
        mobileOverflowPx: 0,
        brokenImagesCount: 0,
        interactiveCount: 0,
        error: 'Preview session is not running.',
      }),
      screenshotPath: null,
      error: 'Preview session is not running.',
    };
  }

  const targetPath = params.path?.startsWith('/') ? params.path : `/${params.path || ''}`;
  const targetUrl = `http://127.0.0.1:${session.target_port}${targetPath}`;
  const shotName = `inspect_${session.id}_${Date.now()}.png`;
  const shotRel = path.join('data', 'artifacts', shotName);
  const shotAbs = path.join(ARTIFACTS_DIR, shotName);
  const isolatedSessionName = `agent_inspect_${session.id}`;

  try {
    const openRes = spawnSync(
      'playwright-cli',
      [`-s=${isolatedSessionName}`, 'open', '--browser=chromium', targetUrl],
      { encoding: 'utf8', timeout: 25000 }
    );
    if (openRes.status !== 0) {
      const openErr = `Browser open failed: ${(openRes.stderr || openRes.stdout || '').slice(0, 300)}`;
      return {
        ok: false,
        url: targetUrl,
        title: '',
        textExcerpt: '',
        consoleErrors: [],
        qaChecks: buildBrowserQaChecks({
          ok: false,
          title: '',
          bodyTextLength: 0,
          consoleErrors: [],
          mobileOverflowPx: 0,
          brokenImagesCount: 0,
          interactiveCount: 0,
          error: openErr,
        }),
        screenshotPath: null,
        error: openErr,
      };
    }

    spawnSync('playwright-cli', [`-s=${isolatedSessionName}`, 'resize', '1280', '800'], {
      encoding: 'utf8',
      timeout: 8000,
    });
    const titleRes = spawnSync('playwright-cli', [`-s=${isolatedSessionName}`, 'eval', 'document.title'], {
      encoding: 'utf8',
      timeout: 10000,
    });
    const textRes = spawnSync(
      'playwright-cli',
      [`-s=${isolatedSessionName}`, 'eval', 'document.body ? document.body.innerText.slice(0, 2000) : ""'],
      { encoding: 'utf8', timeout: 10000 }
    );
    const domAuditRes = spawnSync(
      'playwright-cli',
      [
        `-s=${isolatedSessionName}`,
        'eval',
        '(() => { const imgs = [...document.querySelectorAll("img")]; const brokenImages = imgs.filter(i => i.complete && i.naturalWidth === 0).length; const interactive = document.querySelectorAll("button, a[href], input, select, textarea").length; const bodyLen = (document.body?.innerText || "").trim().length; return JSON.stringify({ brokenImages, interactive, bodyLen }); })()',
      ],
      { encoding: 'utf8', timeout: 10000 }
    );
    spawnSync('playwright-cli', [`-s=${isolatedSessionName}`, 'resize', '390', '844'], {
      encoding: 'utf8',
      timeout: 8000,
    });
    const mobileOverflowRes = spawnSync(
      'playwright-cli',
      [
        `-s=${isolatedSessionName}`,
        'eval',
        'Math.max(0, (document.documentElement?.scrollWidth || 0) - (document.documentElement?.clientWidth || 390))',
      ],
      { encoding: 'utf8', timeout: 10000 }
    );
    const consoleRes = spawnSync('playwright-cli', [`-s=${isolatedSessionName}`, 'console'], {
      encoding: 'utf8',
      timeout: 10000,
    });
    spawnSync(
      'playwright-cli',
      [`-s=${isolatedSessionName}`, 'screenshot', `--filename=${shotRel}`],
      { encoding: 'utf8', timeout: 15000 }
    );
    spawnSync('playwright-cli', [`-s=${isolatedSessionName}`, 'close'], { encoding: 'utf8', timeout: 10000 });

    const parseEvalResult = (raw: string): string => {
      const m = raw.match(/### Result\s*\n([\s\S]*?)(?:\n### |\n*$)/);
      const val = (m ? m[1] : raw).trim();
      return val.replace(/^"(.*)"$/s, '$1');
    };

    const consoleLines = filterPreviewConsoleErrors(consoleRes.stdout || '');
    const parsedOverflow = Number(parseEvalResult(mobileOverflowRes.stdout || '0'));
    const mobileOverflowPx = Number.isFinite(parsedOverflow) ? parsedOverflow : 0;
    const title = parseEvalResult(titleRes.stdout || '');
    const textExcerpt = parseEvalResult(textRes.stdout || '');

    let brokenImagesCount = 0;
    let interactiveCount = 0;
    let bodyTextLength = textExcerpt.trim().length;
    try {
      const rawAudit = parseEvalResult(domAuditRes.stdout || '{}').replace(/\\"/g, '"');
      const parsedAudit = JSON.parse(rawAudit) as { brokenImages?: number; interactive?: number; bodyLen?: number };
      if (typeof parsedAudit.brokenImages === 'number') brokenImagesCount = parsedAudit.brokenImages;
      if (typeof parsedAudit.interactive === 'number') interactiveCount = parsedAudit.interactive;
      if (typeof parsedAudit.bodyLen === 'number') bodyTextLength = parsedAudit.bodyLen;
    } catch {
      // Fallback to textExcerpt length
    }

    const qaChecks = buildBrowserQaChecks({
      ok: true,
      title,
      bodyTextLength,
      consoleErrors: consoleLines,
      mobileOverflowPx,
      brokenImagesCount,
      interactiveCount,
    });

    return {
      ok: true,
      url: targetUrl,
      title,
      textExcerpt,
      consoleErrors: consoleLines,
      mobileOverflowPx,
      brokenImagesCount,
      interactiveCount,
      qaChecks,
      screenshotPath: fs.existsSync(shotAbs) ? `/api/artifacts/${shotName}` : null,
    };
  } catch (err) {
    spawnSync('playwright-cli', [`-s=${isolatedSessionName}`, 'close'], { encoding: 'utf8', timeout: 5000 });
    const errMsg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      url: targetUrl,
      title: '',
      textExcerpt: '',
      consoleErrors: [],
      qaChecks: buildBrowserQaChecks({
        ok: false,
        title: '',
        bodyTextLength: 0,
        consoleErrors: [],
        mobileOverflowPx: 0,
        brokenImagesCount: 0,
        interactiveCount: 0,
        error: errMsg,
      }),
      screenshotPath: null,
      error: errMsg,
    };
  }
}

export function stopAllProjectPreviews(projectId: string): void {
  const db = getDb();
  const rows = db.prepare("SELECT id FROM preview_sessions WHERE project_id = ? AND status != 'stopped'").all(projectId) as Array<{ id: string }>;
  for (const r of rows) {
    stopPreviewSession(r.id);
  }
}
