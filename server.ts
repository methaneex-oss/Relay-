import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import compression from 'compression';
import express, { type NextFunction, type Request, type Response } from 'express';
import JSZip from 'jszip';
import { createServer as createViteServer } from 'vite';
import { WebSocketServer } from 'ws';
import { validateImageAttachments } from './src/core/attachments';
import { extractApiRoutesFromFiles, normalizeLocalPreviewTestPath } from './src/core/apiExplorer';
import {
  checkRoleCompatibility,
  getModelPreferenceRank,
  isAppDecidedForSuggestions,
  isModelEligibleForAgentCatalog,
  scoreModelForSelector,
  sortCatalogModels,
  type ModelSortField,
} from './src/core/catalog';
import { parseHostedSubdomainHost } from './src/core/deploy';
import { buildAndroidAssetLinksPayload } from './src/core/pwa';
import { applyHunkDecision } from './src/core/diff';
import {
  buildAssistantChatSystemPrompt,
  buildRepoOutline,
  buildSessionStateCheckpoint,
  deriveChatTitleFromPrompt,
  deriveProjectTitleFromPrompt,
  normalizeExecutionDiscipline,
  parseContextMentions,
  resolvePromotedProjectGoal,
  validateTaskGraph,
} from './src/core/orchestration';
import { isLocalRequestHost } from './src/core/platformTopology';
import { searchCodebaseRanked } from './src/core/search';
import {
  capabilitiesForPreset,
  filterAuthorizedMemories,
  hasCapability,
  redactSecrets,
  resolveSafePath,
  validateExternalEndpointUrl,
} from './src/core/security';
import type {
  AccountIntegrationInfo,
  ArenaBatch,
  ArenaEntry,
  Capability,
  ExecutionDiscipline,
  ExperienceMode,
  ExperienceModeProfile,
  HumanRolePreset,
  McpServerConfig,
  MemoryItem,
  ModelCatalogEntry,
  ModelDiscoveryRules,
  OrchestrationConfig,
  PermissionMode,
  PlatformTopology,
  PromptSuggestion,
  RecommendationSelectorConfig,
  RoleTemplate,
  RuntimeProfile,
  SystemAiConfig,
  TeamAgent,
} from './src/core/types';
import {
  buildConfigDerivedAdaptation,
  normalizeExperienceMode,
  resolveEffectiveExperienceMode,
} from './src/core/experience';
import { analyzeCustomRole } from './src/core/roleAnalyzer';
import { encryptSecret, generateToken, hashPassword, hashToken, newId, verifyPassword } from './server/crypto';
import {
  ARTIFACTS_DIR,
  HOSTED_DIR,
  SANDBOXES_DIR,
  getAllConfigSections,
  getConfigSection,
  getDb,
  recordAudit,
  resetConfigSection,
  safeJsonParse,
  updateConfigSection,
} from './server/db';
import {
  PROJECT_STARTER_TEMPLATES,
  buildStarterTemplateFiles,
  getStarterTemplateMeta,
  isNonBlankTemplateId,
  validateGeneratedTemplateFiles,
  type StarterTemplateMeta,
  type TemplateCategory,
} from './src/core/templates';
import {
  addProjectExternalDbConnection,
  createProjectDatabaseTable,
  deleteProjectExternalDbConnection,
  deleteProjectTableRow,
  executeProjectDatabaseQuery,
  inspectProjectDatabase,
  insertProjectTableRow,
  queryProjectTableRows,
  updateProjectTableRow,
} from './server/dataBrowser';
import { isAllowedOAuthOrigin } from './src/core/saasOAuth';
import {
  isResendConfigured,
  sendLoginCodeEmail,
  sendPasswordResetEmail,
  sendWorkspaceInviteEmail,
} from './server/email';
import {
  ensureHostedAppProcessByProjectId,
  listProjectDeployments,
  publishProjectDeployment,
  publishProjectToGitHub,
  publishProjectToVercel,
  runProjectDeployAudit,
  serveOrProxyHostedProject,
  stopHostedProjectProcess,
  updateProjectCustomDomain,
} from './server/deploy';
import firebaseConfig from './firebase-applet-config.json';
import { adminAuth } from './src/lib/firebase-admin.ts';
import { isCloudSqlConfigured } from './src/db/index.ts';
import { getOrCreateUser } from './src/db/users.ts';
import {
  getCloudPersistenceStatus,
  hydrateFromCloudPersistenceOnStartup,
  scheduleCloudPersistenceSync,
  startCloudPersistenceSyncLoop,
  syncToCloudPersistenceNow,
} from './server/cloudPersistence';
import {
  createOAuthAuthorizationStart,
  disconnectSaasConnector,
  getRequestOrigin,
  getSaasProvidersReadiness,
  handleOAuthCallbackExchange,
  listConnectedGitHubRepos,
  listWorkspaceSaasConnectors,
  provisionManagedCloudPostgres,
  renderOAuthPopupHtml,
  upsertSaasConnector,
} from './server/oauthConnectors';
import {
  createProjectJob,
  deleteProjectJob,
  executeProjectJob,
  listProjectJobs,
  startBackgroundScheduler,
  updateProjectJob,
  verifyJobWebhookSecret,
} from './server/scheduler';
import { mapMcpServerRow, syncMcpServerRecord } from './server/mcp';
import { getMcpDiscoveryMetadata, handleInboundMcpPost } from './server/mcpHost';
import {
  cancelBridgeJob,
  claimNextBridgeJob,
  createBridgeJobs,
  getBridgeStatus,
  handoffBridgeJobToAgent,
  updateBridgeJobProgress,
  upsertBridgeWorkerHeartbeat,
} from './server/bridgeHost';
import {
  createCanvasBoard,
  createCanvasEdge,
  createCanvasNode,
  createCanvasSchedule,
  deleteCanvasBoard,
  deleteCanvasEdge,
  deleteCanvasNode,
  deleteCanvasSchedule,
  dispatchCanvasNodeTurn,
  ensureDefaultCanvasBoard,
  getCanvasBoardState,
  initCanvasFlowEngine,
  listCanvasBoards,
  undoLastCanvasNodeTurn,
  updateCanvasBoard,
  updateCanvasEdge,
  updateCanvasNode,
  updateCanvasSchedule,
} from './server/canvasFlow';
import {
  isValidHuggingFaceRepoId,
  parseHfModelSearchResponse,
  parseHfRepoFilesResponse,
} from './src/core/localModels';
import type { BridgeJobStatus } from './src/core/agentBridge';
import type { CanvasViewport } from './src/core/canvasFlow';
import {
  approveAndExecutePlanRun,
  dispatchReadyTasksLoop,
  emitRunEvent,
  insertProjectMessage,
  promoteArenaWinner,
  recoverInterruptedRunsOnStartup,
  requestRunCancellation,
  resumeOrchestrationRun,
  resumeRunAfterApproval,
  retryOrchestrationRun,
  saveSessionStateCheckpoint,
  startArenaComparisonRun,
  startOrchestrationRun,
  subscribeRunSocket,
  syncAutoTeamForWorkspace,
} from './server/orchestrator';
import {
  getPreviewLogs,
  inspectPreviewInBrowser,
  proxyPreviewRequest,
  startPreviewSession,
  stopAllProjectPreviews,
  stopPreviewSession,
} from './server/preview';
import {
  ensureEnvGeminiConnectionIfAvailable,
  fetchAndStoreCatalogForConnection,
  getModelTelemetrySummary,
  getProviderCatalogConfig,
  invokeModelTurn,
  validateConnectionCredentials,
} from './server/providers';
import {
  adaptWorkspaceWithSystemAi,
  analyzePromptWithSystemAi,
  getWorkspaceContextSnapshot,
  recommendWorkspaceSetupWithSystemAi,
  resolveSystemAiConfig,
  resolveSystemAiRoute,
} from './server/systemAi';
import {
  attachInteractiveTerminal,
  createRevisionFromFiles,
  detectProjectLanguagesForWorkspace,
  detectProjectStack,
  diffRevisions,
  executeInSandbox,
  getGitLogForProject,
  getProjectTakeoverState,
  getRevisionFiles,
  killSandboxProcess,
  probeRunnerCapabilities,
  provisionSandbox,
  resolveProfileManifestDirs,
  setSandboxTakeover,
  syncGitRepoForProject,
  syncSandboxToRevision,
} from './server/runner';

interface AuthContext {
  userId: string;
  email: string;
  name: string;
  themePreference: string;
  experienceMode: ExperienceMode;
  workspaceId: string;
  presetRole: HumanRolePreset;
  capabilities: Capability[];
  viaCookie: boolean;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return out;
}

function resolveSessionAuth(req: Request): AuthContext | null {
  const authHeader = req.headers.authorization;
  let token = '';
  let viaCookie = false;

  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  } else {
    const cookies = parseCookies(req.headers.cookie);
    if (cookies.uab_session) {
      token = cookies.uab_session;
      viaCookie = true;
    }
  }

  if (!token) return null;

  const db = getDb();
  let userRow:
    | { user_id: string; expires_at?: string; email: string; name: string; theme_preference: string; experience_mode?: string }
    | undefined;

  if (!viaCookie && token.startsWith('rly_')) {
    userRow = db
      .prepare(`
        SELECT id AS user_id, email, name, theme_preference, experience_mode
        FROM users
        WHERE access_key_hash = ?
      `)
      .get(hashToken(token)) as
      | { user_id: string; email: string; name: string; theme_preference: string; experience_mode?: string }
      | undefined;
  } else {
    const sessionRow = db
      .prepare(`
        SELECT s.user_id, s.expires_at, u.email, u.name, u.theme_preference, u.experience_mode
        FROM sessions s
        JOIN users u ON s.user_id = u.id
        WHERE s.token_hash = ?
      `)
      .get(hashToken(token)) as
      | { user_id: string; expires_at: string; email: string; name: string; theme_preference: string; experience_mode?: string }
      | undefined;
    if (sessionRow && new Date(sessionRow.expires_at).getTime() >= Date.now()) {
      userRow = sessionRow;
    }
  }

  if (!userRow) {
    return null;
  }

  const requestedWs = (req.headers['x-workspace-id'] as string | undefined) || (req.query.workspaceId as string | undefined);
  const member = requestedWs
    ? (db
        .prepare("SELECT workspace_id, preset_role, capabilities_json FROM workspace_members WHERE workspace_id = ? AND user_id = ? AND status = 'active'")
        .get(requestedWs, userRow.user_id) as { workspace_id: string; preset_role: HumanRolePreset; capabilities_json: string } | undefined)
    : (db
        .prepare("SELECT workspace_id, preset_role, capabilities_json FROM workspace_members WHERE user_id = ? AND status = 'active' ORDER BY created_at ASC LIMIT 1")
        .get(userRow.user_id) as { workspace_id: string; preset_role: HumanRolePreset; capabilities_json: string } | undefined);

  if (!member) return null;

  return {
    userId: userRow.user_id,
    email: userRow.email,
    name: userRow.name,
    themePreference: userRow.theme_preference,
    experienceMode: normalizeExperienceMode(userRow.experience_mode, 'adaptive'),
    workspaceId: member.workspace_id,
    presetRole: member.preset_role,
    capabilities: safeJsonParse<Capability[]>(member.capabilities_json, []),
    viaCookie,
  };
}

function requireAuth(capability?: Capability) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ctx = resolveSessionAuth(req);
    if (!ctx) {
      res.status(401).json({ error: 'Authentication required.', category: 'expired_authorization' });
      return;
    }

    // CSRF origin verification when authenticated via cookie on state-mutating requests
    if (ctx.viaCookie && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const xReq = req.headers['x-requested-with'];
      const origin = req.headers.origin;
      const host = (req.headers['x-forwarded-host'] as string) || req.headers.host || '';
      let originMatches = false;
      if (origin && host) {
        try {
          originMatches = new URL(origin).host === host;
        } catch {
          originMatches = false;
        }
      }
      if (!xReq && !originMatches) {
        res.status(403).json({ error: 'Invalid request origin.', category: 'policy_blocked' });
        return;
      }
    }

    if (capability && !hasCapability(ctx.capabilities, capability)) {
      res.status(403).json({
        error: `Missing required capability: ${capability}`,
        category: 'policy_blocked',
      });
      return;
    }

    req.auth = ctx;
    next();
  };
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const xfp = String(req.headers['x-forwarded-proto'] || '')
    .split(',')
    .map((s) => s.trim().toLowerCase());
  if (xfp.includes('https')) return true;
  const forwarded = String(req.headers.forwarded || '').toLowerCase();
  if (forwarded.includes('proto=https')) return true;
  const origin = String(req.headers.origin || '').toLowerCase();
  if (origin.startsWith('https://')) return true;
  const referer = String(req.headers.referer || '').toLowerCase();
  if (referer.startsWith('https://')) return true;
  return false;
}

function setSessionCookie(res: Response, rawToken: string, req: Request): void {
  const isHttps = isHttpsRequest(req);
  const attrs = ['HttpOnly', 'Path=/', `Max-Age=${7 * 24 * 3600}`];
  if (isHttps) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', `uab_session=${encodeURIComponent(rawToken)}; ${attrs.join('; ')}`);
}

function clearSessionCookie(res: Response, req: Request): void {
  const isHttps = isHttpsRequest(req);
  const attrs = ['HttpOnly', 'Path=/', 'Max-Age=0'];
  if (isHttps) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', `uab_session=; ${attrs.join('; ')}`);
}

function generatePersonalAccessKey(): string {
  return `rly_${crypto.randomBytes(24).toString('base64url')}`;
}

function resolveAuthPublicOrigin(req: Request): string {
  const cleanAppUrl = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (cleanAppUrl && cleanAppUrl !== 'MY_APP_URL' && isAllowedOAuthOrigin(cleanAppUrl)) {
    return cleanAppUrl;
  }
  return getRequestOrigin(req);
}

function getAuthOAuthConfig(provider: 'google' | 'github') {
  if (provider === 'google') {
    const clientId = String(process.env.GOOGLE_OAUTH_CLIENT_ID || '').trim();
    const clientSecret = String(process.env.GOOGLE_OAUTH_CLIENT_SECRET || '').trim();
    return clientId && clientSecret ? { clientId, clientSecret } : null;
  }
  const clientId = String(process.env.GITHUB_OAUTH_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.GITHUB_OAUTH_CLIENT_SECRET || '').trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

function escapeHtmlText(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderAuthOAuthPopupHtml(params: {
  ok: boolean;
  targetOrigin: string;
  message: string;
  appName?: string;
  payload?: unknown;
}): string {
  const cleanAppName = escapeHtmlText(params.appName || 'Universal Agent Bridge');
  const safePayload = JSON.stringify({
    type: 'uab_auth_oauth',
    ok: params.ok,
    message: params.message,
    ...(params.payload ? { data: params.payload } : {}),
  });
  const safeOrigin = JSON.stringify(params.targetOrigin);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${cleanAppName} — Sign-In</title>
</head>
<body style="font-family:'Plus Jakarta Sans',system-ui,-apple-system,sans-serif;background:#FAF9F6;color:#141413;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px;box-sizing:border-box;">
  <main style="width:100%;max-width:420px;border:1px solid #E5E3DC;border-radius:16px;padding:28px 24px;background:#FFFFFF;box-shadow:0 4px 20px rgba(20,20,19,0.06);text-align:left;box-sizing:border-box;">
    <div style="display:inline-flex;align-items:center;gap:8px;margin-bottom:14px;font-size:12px;font-weight:600;color:${params.ok ? '#1E5B46' : '#991B1B'};letter-spacing:0.02em;text-transform:uppercase;">
      <span style="display:inline-block;width:8px;height:8px;border-radius:999px;background:${params.ok ? '#1E5B46' : '#DC2626'};"></span>
      <span>${cleanAppName}</span>
    </div>
    <h1 style="margin:0 0 8px;font-size:20px;line-height:1.25;font-weight:600;color:#141413;">${params.ok ? 'Sign-in complete' : 'Sign-in could not complete'}</h1>
    <p style="margin:0 0 18px;color:#575550;font-size:14px;line-height:1.55;">${escapeHtmlText(params.message)}</p>
    <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;">
      <button id="close-tab-btn" type="button" style="appearance:none;border:0;background:#141413;color:#FFFFFF;font-size:13px;font-weight:500;padding:10px 16px;border-radius:8px;cursor:pointer;">Close this tab</button>
    </div>
    <p id="manual-close-hint" style="display:none;margin:14px 0 0;padding:10px 12px;border-radius:8px;background:#F3F1EC;border:1px solid #E5E3DC;color:#575550;font-size:12px;line-height:1.5;">
      Your browser blocked automatic closing. Switch back to your previous tab using your browser's tab switcher—${params.ok ? 'your workspace will sign in automatically.' : 'and retry sign-in.'}
    </p>
  </main>
  <script>
    (function(){
      var btn = document.getElementById('close-tab-btn');
      var hint = document.getElementById('manual-close-hint');
      function tryClose() {
        try { window.close(); } catch (e) {}
        setTimeout(function() {
          if (hint) hint.style.display = 'block';
        }, 180);
      }
      if (btn) btn.addEventListener('click', tryClose);
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(${safePayload}, ${safeOrigin});
          setTimeout(function(){ window.close(); }, 350);
        }
      } catch (e) {}
    })();
  </script>
</body>
</html>`;
}

function cleanupOrphanedSandboxPort3000Processes(): void {
  if (process.platform !== 'linux' || !fs.existsSync('/proc')) return;
  const selfPid = process.pid;
  const roots = [SANDBOXES_DIR, HOSTED_DIR].map((d) => path.resolve(d));
  try {
    for (const entry of fs.readdirSync('/proc')) {
      if (!/^\d+$/.test(entry)) continue;
      const pid = Number(entry);
      if (!pid || pid === selfPid) continue;
      try {
        const cwd = fs.readlinkSync(`/proc/${pid}/cwd`);
        if (roots.some((r) => cwd === r || cwd.startsWith(r + path.sep))) {
          try {
            process.kill(-pid, 'SIGKILL');
          } catch {
            try {
              process.kill(pid, 'SIGKILL');
            } catch {
              // ignore already exited
            }
          }
        }
      } catch {
        // ignore unreadable/exited pid
      }
    }
  } catch {
    // non-fatal cleanup guard
  }
}

async function bootstrapServer() {
  await hydrateFromCloudPersistenceOnStartup();
  const db = getDb();

  // Prune any cached models excluded by current workspace/global modelDiscoveryRules (e.g. retired Gemini 1.5/2.0 models)
  const existingCatalog = db
    .prepare(`
      SELECT mc.route_id, mc.provider_model_id, mc.description, pc.provider_id, pc.workspace_id
      FROM model_catalog mc
      JOIN provider_connections pc ON mc.connection_id = pc.id
      WHERE mc.available = 1
    `)
    .all() as Array<{ route_id: string; provider_model_id: string; description: string; provider_id: string; workspace_id: string }>;

  for (const row of existingCatalog) {
    const rules = getConfigSection<ModelDiscoveryRules>('modelDiscoveryRules', row.workspace_id);
    if (!isModelEligibleForAgentCatalog(row.provider_id, row.provider_model_id, row.description || '', rules)) {
      db.prepare('UPDATE model_catalog SET available = 0 WHERE route_id = ?').run(row.route_id);
    }
  }

  const recovered = recoverInterruptedRunsOnStartup();
  if (recovered > 0) {
    console.log(`[orchestrator] Recovered ${recovered} interrupted run(s) from previous session.`);
  }

  initCanvasFlowEngine();
  startCloudPersistenceSyncLoop();
  startBackgroundScheduler();
  void ensureHostedAppProcessByProjectId;

  if (isCloudSqlConfigured()) {
    const localUserCount = (db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number }).cnt;
    if (localUserCount > 0) {
      scheduleCloudPersistenceSync(1500);
    }
  }

  const app = express();
  app.set('trust proxy', true);
  app.use(
    compression({
      threshold: 1024,
      filter(req, res) {
        if (req.headers['x-no-compression']) return false;
        if (req.path.endsWith('/stream') || String(req.headers.accept || '').includes('text/event-stream')) {
          return false;
        }
        return compression.filter(req, res);
      },
    })
  );

  // Android Trusted Web Activity (TWA) Digital Asset Links endpoint (env-configured, zero hardcoded package/fingerprints)
  app.get('/.well-known/assetlinks.json', (_req, res) => {
    const statements = buildAndroidAssetLinksPayload({
      packageName: process.env.ANDROID_APP_PACKAGE,
      sha256Fingerprints: process.env.ANDROID_SHA256_FINGERPRINTS,
    });
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json(statements);
  });

  app.use('/api', (req, res, next) => {
    if (
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
      req.path !== '/platform/persistence/sync' &&
      req.path !== '/auth/oauth/complete'
    ) {
      res.on('finish', () => {
        if (res.statusCode < 400) {
          scheduleCloudPersistenceSync();
        }
      });
    }
    next();
  });

  // Route wildcard subdomain or per-project custom domain requests directly to the published hosted app
  app.use((req, res, next) => {
    const subMatch = parseHostedSubdomainHost(req.headers.host, process.env.HOSTED_APPS_BASE_DOMAIN);
    if (subMatch) {
      const row = db
        .prepare("SELECT id FROM projects WHERE LOWER(REPLACE(id, '_', '')) = ? LIMIT 1")
        .get(subMatch.compactProjectId) as { id: string } | undefined;
      if (!row) {
        res.status(404).json({ error: 'Hosted application not found for this subdomain.' });
        return;
      }
      void serveOrProxyHostedProject(req, res, row.id);
      return;
    }

    const rawHost = String(req.headers.host || '').split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
    if (rawHost && rawHost !== 'localhost' && rawHost !== '127.0.0.1') {
      const customRow = db
        .prepare('SELECT id FROM projects WHERE LOWER(custom_domain) = ? LIMIT 1')
        .get(rawHost) as { id: string } | undefined;
      if (customRow) {
        void serveOrProxyHostedProject(req, res, customRow.id);
        return;
      }
    }

    next();
  });

  const jsonBodyParser = express.json({ limit: '16mb' });
  app.use((req, res, next) => {
    if (req.path.startsWith('/preview/') || req.path.startsWith('/hosted/')) {
      next();
      return;
    }
    jsonBodyParser(req, res, next);
  });

  // ==========================================
  // 1. AUTHENTICATION & BOOTSTRAP
  // ==========================================
  app.get('/api/auth/status', (req, res) => {
    const userCount = (db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number }).cnt;
    const ctx = resolveSessionAuth(req);
    const wsId = ctx?.workspaceId ?? 'global';
    const branding = getConfigSection<Record<string, string>>('branding', wsId);
    const uiStrings = getConfigSection<Record<string, string>>('uiStrings', wsId);
    const experienceModes = getConfigSection<Record<string, ExperienceModeProfile>>('experienceModes', wsId);
    const systemAiConfig = resolveSystemAiConfig(wsId);
    const origin = resolveAuthPublicOrigin(req);
    res.json({
      hasUsers: userCount > 0,
      inviteRequired: userCount > 0 && Boolean(process.env.SIGNUP_INVITE_CODE?.trim()),
      emailConfigured: isResendConfigured(),
      authProviders: {
        emailPassword: true,
        accessKey: true,
        google: Boolean((firebaseConfig.projectId && firebaseConfig.apiKey) || getAuthOAuthConfig('google')),
        github: Boolean(getAuthOAuthConfig('github')),
      },
      oauthCallbacks: {
        google: `${origin}/api/auth/oauth/google/callback`,
        github: `${origin}/api/auth/oauth/github/callback`,
      },
      authenticated: Boolean(ctx),
      user: ctx
        ? {
            id: ctx.userId,
            email: ctx.email,
            name: ctx.name,
            themePreference: ctx.themePreference,
            experienceMode: ctx.experienceMode,
            workspaceId: ctx.workspaceId,
            presetRole: ctx.presetRole,
            capabilities: ctx.capabilities,
          }
        : null,
      branding,
      uiStrings,
      experienceModes,
      defaultExperienceMode: systemAiConfig.defaultExperienceMode,
    });
  });

  app.post('/api/auth/register', async (req, res) => {
    const { email, name, password, workspaceName, inviteCode, workspaceInviteToken, experienceMode } = req.body as {
      email?: string;
      name?: string;
      password?: string;
      workspaceName?: string;
      inviteCode?: string;
      workspaceInviteToken?: string;
      experienceMode?: string;
    };
    if (!email || !password || password.length < 8) {
      res.status(400).json({ error: 'Valid email and password (min 8 characters) are required.' });
      return;
    }

    const userCount = (db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number }).cnt;
    const cleanEmail = email.trim().toLowerCase();
    let pendingWsInvite:
      | { id: string; workspace_id: string; email: string; preset_role: HumanRolePreset; expires_at: string }
      | undefined;
    if (workspaceInviteToken?.trim()) {
      const inv = db
        .prepare(`
          SELECT id, workspace_id, email, preset_role, expires_at
          FROM workspace_invites
          WHERE token_hash = ? AND accepted_at IS NULL
        `)
        .get(hashToken(workspaceInviteToken.trim())) as
        | { id: string; workspace_id: string; email: string; preset_role: HumanRolePreset; expires_at: string }
        | undefined;
      if (!inv || new Date(inv.expires_at).getTime() < Date.now() || inv.email !== cleanEmail) {
        res.status(403).json({ error: 'Invalid or expired workspace invitation for this email address.' });
        return;
      }
      pendingWsInvite = inv;
    }

    const expectedInvite = process.env.SIGNUP_INVITE_CODE?.trim() || '';
    if (userCount > 0 && expectedInvite && !pendingWsInvite) {
      const provided = String(inviteCode || '').trim();
      const expectedDigest = crypto.createHash('sha256').update(expectedInvite).digest();
      const providedDigest = crypto.createHash('sha256').update(provided).digest();
      if (!provided || !crypto.timingSafeEqual(expectedDigest, providedDigest)) {
        res.status(403).json({ error: 'A valid signup invite code is required to create an account.' });
        return;
      }
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const userId = newId('usr');
    const now = new Date().toISOString();
    const { hash, salt } = hashPassword(password);
    const accessKey = generatePersonalAccessKey();
    const sysCfg = resolveSystemAiConfig(pendingWsInvite?.workspace_id ?? 'global');
    const chosenExperienceMode = normalizeExperienceMode(experienceMode, sysCfg.defaultExperienceMode);

    db.prepare(
      'INSERT INTO users (id, email, name, password_hash, password_salt, access_key_hash, experience_mode, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(userId, cleanEmail, (name || cleanEmail.split('@')[0]).trim(), hash, salt, hashToken(accessKey), chosenExperienceMode, now);

    let wsId: string;
    let assignedRole: HumanRolePreset;
    let assignedCaps: Capability[];

    if (pendingWsInvite) {
      wsId = pendingWsInvite.workspace_id;
      assignedRole = pendingWsInvite.preset_role;
      assignedCaps = capabilitiesForPreset(assignedRole);
      db.prepare(`
        INSERT INTO workspace_members (workspace_id, user_id, preset_role, capabilities_json, status, created_at)
        VALUES (?, ?, ?, ?, 'active', ?)
        ON CONFLICT(workspace_id, user_id) DO UPDATE SET preset_role = excluded.preset_role, capabilities_json = excluded.capabilities_json, status = 'active'
      `).run(wsId, userId, assignedRole, JSON.stringify(assignedCaps), now);
      db.prepare('UPDATE workspace_invites SET accepted_at = ? WHERE id = ?').run(now, pendingWsInvite.id);
    } else {
      wsId = newId('ws');
      const wsTitle = (workspaceName || 'Personal Workspace').trim();
      db.prepare('INSERT INTO workspaces (id, name, slug, owner_id, created_at) VALUES (?, ?, ?, ?, ?)').run(
        wsId,
        wsTitle,
        `ws-${wsId.slice(-8)}`,
        userId,
        now
      );
      assignedRole = 'owner';
      assignedCaps = capabilitiesForPreset('owner');
      db.prepare(`
        INSERT INTO workspace_members (workspace_id, user_id, preset_role, capabilities_json, status, created_at)
        VALUES (?, ?, 'owner', ?, 'active', ?)
      `).run(wsId, userId, JSON.stringify(assignedCaps), now);

      // Seed optional server-side environment Gemini connection & live catalog if configured
      await Promise.race([
        ensureEnvGeminiConnectionIfAvailable(wsId, userId),
        new Promise<void>((r) => setTimeout(r, 5000)),
      ]);
      try {
        syncAutoTeamForWorkspace(wsId);
      } catch {
        // Non-fatal if no eligible models seeded
      }
    }

    const rawToken = generateToken();
    const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, reauth_at, created_at) VALUES (?, ?, ?, ?, ?)').run(
      hashToken(rawToken),
      userId,
      expiresAt,
      now,
      now
    );

    setSessionCookie(res, rawToken, req);
    recordAudit({ workspaceId: wsId, actorId: userId, action: 'user.registered', targetType: 'workspace', targetId: wsId });

    if (isCloudSqlConfigured()) {
      void getOrCreateUser(`local:${userId}`, cleanEmail, (name || cleanEmail.split('@')[0]).trim()).catch((err) => {
        console.warn('[cloudsql] Failed to mirror registered user:', err instanceof Error ? err.message : err);
      });
    }
    scheduleCloudPersistenceSync(500);

    res.status(201).json({
      token: rawToken,
      accessKey,
      user: {
        id: userId,
        email: cleanEmail,
        name: (name || cleanEmail.split('@')[0]).trim(),
        themePreference: 'system',
        experienceMode: chosenExperienceMode,
        workspaceId: wsId,
        presetRole: assignedRole,
        capabilities: assignedCaps,
      },
    });
  });

  app.post('/api/auth/firebase', async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Unauthorized: Missing Firebase token.' });
      return;
    }

    const idToken = authHeader.slice('Bearer '.length).trim();
    if (!idToken) {
      res.status(401).json({ error: 'Unauthorized: Empty Firebase token.' });
      return;
    }

    try {
      const decoded = await adminAuth.verifyIdToken(idToken);
      const rawEmail = String(decoded.email || '').trim().toLowerCase();
      if (!rawEmail) {
        res.status(400).json({ error: 'Google account has no readable email address.' });
        return;
      }
      const displayName = String(decoded.name || rawEmail.split('@')[0] || 'User').trim();

      if (isCloudSqlConfigured()) {
        await getOrCreateUser(decoded.uid, rawEmail, displayName);
      }

      let user = db
        .prepare('SELECT id, email, name, theme_preference, experience_mode FROM users WHERE email = ?')
        .get(rawEmail) as
        | { id: string; email: string; name: string; theme_preference: string; experience_mode?: string }
        | undefined;

      const now = new Date().toISOString();
      if (!user) {
        const userId = newId('usr');
        const { hash, salt } = hashPassword(generateToken());
        const accessKey = generatePersonalAccessKey();
        const sysCfg = resolveSystemAiConfig('global');
        const bodyObj = (req.body || {}) as { workspaceName?: string; experienceMode?: string };
        const chosenExperienceMode = normalizeExperienceMode(bodyObj.experienceMode, sysCfg.defaultExperienceMode);
        db.prepare(
          'INSERT INTO users (id, email, name, password_hash, password_salt, access_key_hash, experience_mode, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        ).run(userId, rawEmail, displayName, hash, salt, hashToken(accessKey), chosenExperienceMode, now);

        const wsNameInput = String(bodyObj.workspaceName || '').trim();
        const wsId = newId('ws');
        db.prepare('INSERT INTO workspaces (id, name, slug, owner_id, created_at) VALUES (?, ?, ?, ?, ?)').run(
          wsId,
          wsNameInput || `${displayName}'s Workspace`,
          `ws-${wsId.slice(-8)}`,
          userId,
          now
        );
        const caps = capabilitiesForPreset('owner');
        db.prepare(
          "INSERT INTO workspace_members (workspace_id, user_id, preset_role, capabilities_json, status, created_at) VALUES (?, ?, 'owner', ?, 'active', ?)"
        ).run(wsId, userId, JSON.stringify(caps), now);

        await Promise.race([
          ensureEnvGeminiConnectionIfAvailable(wsId, userId),
          new Promise<void>((r) => setTimeout(r, 4000)),
        ]);
        try {
          syncAutoTeamForWorkspace(wsId);
        } catch {
          // Non-fatal
        }
        user = { id: userId, email: rawEmail, name: displayName, theme_preference: 'system', experience_mode: chosenExperienceMode };
      }

      const member = db
        .prepare("SELECT workspace_id, preset_role, capabilities_json FROM workspace_members WHERE user_id = ? AND status = 'active' ORDER BY created_at ASC LIMIT 1")
        .get(user.id) as { workspace_id: string; preset_role: HumanRolePreset; capabilities_json: string } | undefined;

      if (!member) {
        res.status(403).json({ error: 'No active workspace membership found for this account.' });
        return;
      }

      const rawToken = generateToken();
      const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
      db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, reauth_at, created_at) VALUES (?, ?, ?, ?, ?)').run(
        hashToken(rawToken),
        user.id,
        expiresAt,
        now,
        now
      );
      setSessionCookie(res, rawToken, req);
      recordAudit({
        workspaceId: member.workspace_id,
        actorId: user.id,
        action: 'user.firebase_google_login',
        targetType: 'user',
        targetId: user.id,
      });
      scheduleCloudPersistenceSync(500);

      res.json({
        token: rawToken,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          themePreference: user.theme_preference,
          experienceMode: normalizeExperienceMode(user.experience_mode, 'adaptive'),
          workspaceId: member.workspace_id,
          presetRole: member.preset_role,
          capabilities: safeJsonParse(member.capabilities_json, []),
        },
      });
    } catch (error) {
      console.error('Firebase authentication verification failed:', error);
      res.status(401).json({ error: 'Unauthorized: Invalid or expired Google sign-in token.' });
    }
  });

  app.post('/api/auth/token-login', (req, res) => {
    const { accessKey } = (req.body || {}) as { accessKey?: string };
    const cleanKey = String(accessKey || '').trim();
    if (!cleanKey || !cleanKey.startsWith('rly_')) {
      res.status(400).json({ error: 'Enter a valid Personal Access Key starting with rly_.' });
      return;
    }

    const user = db
      .prepare('SELECT id, email, name, theme_preference, experience_mode FROM users WHERE access_key_hash = ?')
      .get(hashToken(cleanKey)) as
      | { id: string; email: string; name: string; theme_preference: string; experience_mode?: string }
      | undefined;

    if (!user) {
      res.status(401).json({ error: 'Personal Access Key is invalid or has been rotated.' });
      return;
    }

    const member = db
      .prepare("SELECT workspace_id, preset_role, capabilities_json FROM workspace_members WHERE user_id = ? AND status = 'active' ORDER BY created_at ASC LIMIT 1")
      .get(user.id) as { workspace_id: string; preset_role: HumanRolePreset; capabilities_json: string } | undefined;

    if (!member) {
      res.status(403).json({ error: 'No active workspace membership found for this account.' });
      return;
    }

    const rawToken = generateToken();
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, reauth_at, created_at) VALUES (?, ?, ?, ?, ?)').run(
      hashToken(rawToken),
      user.id,
      expiresAt,
      now,
      now
    );

    setSessionCookie(res, rawToken, req);
    recordAudit({ workspaceId: member.workspace_id, actorId: user.id, action: 'user.access_key_login', targetType: 'user', targetId: user.id });

    res.json({
      token: rawToken,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        themePreference: user.theme_preference,
        experienceMode: normalizeExperienceMode(user.experience_mode, 'adaptive'),
        workspaceId: member.workspace_id,
        presetRole: member.preset_role,
        capabilities: safeJsonParse(member.capabilities_json, []),
      },
    });
  });

  app.get('/api/auth/oauth/:provider/start', (req, res) => {
    const providerParam = req.params.provider;
    if (providerParam !== 'google' && providerParam !== 'github') {
      res.status(404).json({ error: 'Unsupported OAuth sign-in provider.' });
      return;
    }
    const creds = getAuthOAuthConfig(providerParam);
    if (!creds) {
      res.status(400).json({
        error: `${providerParam === 'google' ? 'Google' : 'GitHub'} sign-in requires OAuth client credentials configured on the host.`,
      });
      return;
    }

    const origin = resolveAuthPublicOrigin(req);
    const redirectUri = `${origin}/api/auth/oauth/${providerParam}/callback`;
    const state = crypto.randomBytes(24).toString('base64url');
    const pollToken = generateToken();
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const codeVerifier = providerParam === 'google' ? crypto.randomBytes(32).toString('base64url') : null;

    db.prepare(
      'INSERT INTO auth_oauth_states (state, provider, redirect_uri, code_verifier, poll_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(state, providerParam, redirectUri, codeVerifier, hashToken(pollToken), expiresAt, now);

    if (providerParam === 'google') {
      const challenge = crypto.createHash('sha256').update(codeVerifier!).digest('base64url');
      const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      authUrl.searchParams.set('client_id', creds.clientId);
      authUrl.searchParams.set('redirect_uri', redirectUri);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('scope', 'openid email profile');
      authUrl.searchParams.set('state', state);
      authUrl.searchParams.set('code_challenge', challenge);
      authUrl.searchParams.set('code_challenge_method', 'S256');
      res.json({ url: authUrl.toString(), pollToken });
      return;
    }

    const ghUrl = new URL('https://github.com/login/oauth/authorize');
    ghUrl.searchParams.set('client_id', creds.clientId);
    ghUrl.searchParams.set('redirect_uri', redirectUri);
    ghUrl.searchParams.set('scope', 'read:user user:email');
    ghUrl.searchParams.set('state', state);
    res.json({ url: ghUrl.toString(), pollToken });
  });

  app.get('/api/auth/oauth/:provider/callback', async (req, res) => {
    const providerParam = req.params.provider;
    const origin = resolveAuthPublicOrigin(req);
    const branding = getConfigSection<Record<string, string>>('branding', 'global');
    const appName = branding.appName || 'Universal Agent Bridge';
    if (providerParam !== 'google' && providerParam !== 'github') {
      res.status(404).send(renderAuthOAuthPopupHtml({ ok: false, targetOrigin: origin, appName, message: 'Unsupported provider.' }));
      return;
    }

    const code = String(req.query.code || '');
    const state = String(req.query.state || '');
    const oauthErr = String(req.query.error || '');
    if (oauthErr) {
      res.status(400).send(renderAuthOAuthPopupHtml({ ok: false, targetOrigin: origin, appName, message: `Provider declined access (${oauthErr}).` }));
      return;
    }

    const stateRow = db
      .prepare('SELECT state, provider, redirect_uri, code_verifier, poll_hash, consumed_at, expires_at FROM auth_oauth_states WHERE state = ?')
      .get(state) as
      | {
          state: string;
          provider: string;
          redirect_uri: string;
          code_verifier: string | null;
          poll_hash: string | null;
          consumed_at: string | null;
          expires_at: string;
        }
      | undefined;

    if (
      !stateRow ||
      stateRow.consumed_at ||
      stateRow.provider !== providerParam ||
      new Date(stateRow.expires_at).getTime() < Date.now() ||
      !code
    ) {
      if (stateRow) db.prepare('DELETE FROM auth_oauth_states WHERE state = ?').run(state);
      res.status(400).send(renderAuthOAuthPopupHtml({ ok: false, targetOrigin: origin, appName, message: 'OAuth state expired or invalid. Please retry.' }));
      return;
    }

    const consumeNow = new Date().toISOString();
    const lockRes = db
      .prepare('UPDATE auth_oauth_states SET consumed_at = ?, code_verifier = NULL WHERE state = ? AND consumed_at IS NULL')
      .run(consumeNow, state);
    if (lockRes.changes === 0) {
      res.status(400).send(renderAuthOAuthPopupHtml({ ok: false, targetOrigin: origin, appName, message: 'OAuth state already consumed. Please retry.' }));
      return;
    }

    const creds = getAuthOAuthConfig(providerParam);
    if (!creds) {
      db.prepare('DELETE FROM auth_oauth_states WHERE state = ?').run(state);
      res.status(400).send(renderAuthOAuthPopupHtml({ ok: false, targetOrigin: origin, appName, message: 'OAuth credentials missing on server.' }));
      return;
    }

    try {
      let cleanEmail = '';
      let displayName = '';

      if (providerParam === 'google') {
        const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: creds.clientId,
            client_secret: creds.clientSecret,
            code,
            code_verifier: stateRow.code_verifier || '',
            grant_type: 'authorization_code',
            redirect_uri: stateRow.redirect_uri,
          }),
        });
        const tokenData = (await tokenRes.json()) as { access_token?: string; error?: string };
        if (!tokenRes.ok || !tokenData.access_token) {
          throw new Error(tokenData.error || 'Google token exchange failed.');
        }
        const profileRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
          headers: { Authorization: `Bearer ${tokenData.access_token}` },
        });
        const profile = (await profileRes.json()) as { email?: string; email_verified?: boolean; name?: string };
        if (!profile.email) throw new Error('Google account has no readable email address.');
        cleanEmail = profile.email.trim().toLowerCase();
        displayName = (profile.name || cleanEmail.split('@')[0]).trim();
      } else {
        const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            client_id: creds.clientId,
            client_secret: creds.clientSecret,
            code,
            redirect_uri: stateRow.redirect_uri,
          }),
        });
        const tokenData = (await tokenRes.json()) as { access_token?: string; error?: string };
        if (!tokenRes.ok || !tokenData.access_token) {
          throw new Error(tokenData.error || 'GitHub token exchange failed.');
        }
        const userRes = await fetch('https://api.github.com/user', {
          headers: { Authorization: `Bearer ${tokenData.access_token}`, 'User-Agent': 'RelayStudio' },
        });
        const ghUser = (await userRes.json()) as { name?: string; login?: string; email?: string | null };
        let email = ghUser.email || '';
        if (!email) {
          const emailsRes = await fetch('https://api.github.com/user/emails', {
            headers: { Authorization: `Bearer ${tokenData.access_token}`, 'User-Agent': 'RelayStudio' },
          });
          const emails = (await emailsRes.json()) as Array<{ email: string; primary: boolean; verified: boolean }>;
          const primary = emails.find((e) => e.primary && e.verified) || emails.find((e) => e.verified) || emails[0];
          email = primary?.email || '';
        }
        if (!email) throw new Error('GitHub account has no verified email address.');
        cleanEmail = email.trim().toLowerCase();
        displayName = (ghUser.name || ghUser.login || cleanEmail.split('@')[0]).trim();
      }

      let user = db
        .prepare('SELECT id, email, name, theme_preference, experience_mode FROM users WHERE email = ?')
        .get(cleanEmail) as
        | { id: string; email: string; name: string; theme_preference: string; experience_mode?: string }
        | undefined;

      const now = new Date().toISOString();
      if (!user) {
        const userId = newId('usr');
        const { hash, salt } = hashPassword(generateToken());
        const accessKey = generatePersonalAccessKey();
        const sysCfg = resolveSystemAiConfig('global');
        const chosenExperienceMode = sysCfg.defaultExperienceMode;
        db.prepare(
          'INSERT INTO users (id, email, name, password_hash, password_salt, access_key_hash, experience_mode, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        ).run(userId, cleanEmail, displayName, hash, salt, hashToken(accessKey), chosenExperienceMode, now);

        const wsId = newId('ws');
        db.prepare('INSERT INTO workspaces (id, name, slug, owner_id, created_at) VALUES (?, ?, ?, ?, ?)').run(
          wsId,
          `${displayName}'s Workspace`,
          `ws-${wsId.slice(-8)}`,
          userId,
          now
        );
        const caps = capabilitiesForPreset('owner');
        db.prepare(
          "INSERT INTO workspace_members (workspace_id, user_id, preset_role, capabilities_json, status, created_at) VALUES (?, ?, 'owner', ?, 'active', ?)"
        ).run(wsId, userId, JSON.stringify(caps), now);
        await Promise.race([
          ensureEnvGeminiConnectionIfAvailable(wsId, userId),
          new Promise<void>((r) => setTimeout(r, 4000)),
        ]);
        try {
          syncAutoTeamForWorkspace(wsId);
        } catch {
          // Non-fatal
        }
        user = { id: userId, email: cleanEmail, name: displayName, theme_preference: 'system', experience_mode: chosenExperienceMode };
      }

      const member = db
        .prepare("SELECT workspace_id, preset_role, capabilities_json FROM workspace_members WHERE user_id = ? AND status = 'active' ORDER BY created_at ASC LIMIT 1")
        .get(user.id) as { workspace_id: string; preset_role: HumanRolePreset; capabilities_json: string } | undefined;

      if (!member) {
        throw new Error('No active workspace membership found for this user.');
      }

      const rawToken = generateToken();
      const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
      db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, reauth_at, created_at) VALUES (?, ?, ?, ?, ?)').run(
        hashToken(rawToken),
        user.id,
        expiresAt,
        now,
        now
      );
      setSessionCookie(res, rawToken, req);
      recordAudit({
        workspaceId: member.workspace_id,
        actorId: user.id,
        action: `user.oauth_login_${providerParam}`,
        targetType: 'user',
        targetId: user.id,
      });

      const payload = {
        token: rawToken,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          themePreference: user.theme_preference,
          experienceMode: normalizeExperienceMode(user.experience_mode, 'adaptive'),
          workspaceId: member.workspace_id,
          presetRole: member.preset_role,
          capabilities: safeJsonParse(member.capabilities_json, []),
        },
      };
      if (stateRow.poll_hash) {
        const handoffExpires = new Date(Date.now() + 3 * 60 * 1000).toISOString();
        db.prepare('UPDATE auth_oauth_states SET completed_json = ?, expires_at = ? WHERE state = ?').run(
          JSON.stringify(payload),
          handoffExpires,
          state
        );
      } else {
        db.prepare('DELETE FROM auth_oauth_states WHERE state = ?').run(state);
      }
      res.send(
        renderAuthOAuthPopupHtml({
          ok: true,
          targetOrigin: origin,
          appName,
          message: `Signed in as ${user.email}. Return to your previous tab—your workspace will open automatically.`,
          payload,
        })
      );
    } catch (err) {
      db.prepare('DELETE FROM auth_oauth_states WHERE state = ?').run(state);
      res.status(400).send(
        renderAuthOAuthPopupHtml({
          ok: false,
          targetOrigin: origin,
          appName,
          message: err instanceof Error ? err.message : 'OAuth sign-in failed.',
        })
      );
    }
  });

  app.post('/api/auth/oauth/complete', (req, res) => {
    const { pollToken } = (req.body || {}) as { pollToken?: string };
    const cleanPoll = String(pollToken || '').trim();
    if (!cleanPoll) {
      res.status(400).json({ error: 'pollToken is required.' });
      return;
    }
    const row = db
      .prepare('SELECT state, completed_json, expires_at FROM auth_oauth_states WHERE poll_hash = ?')
      .get(hashToken(cleanPoll)) as
      | { state: string; completed_json: string | null; expires_at: string }
      | undefined;

    if (!row || new Date(row.expires_at).getTime() < Date.now()) {
      if (row) db.prepare('DELETE FROM auth_oauth_states WHERE state = ?').run(row.state);
      res.status(404).json({ error: 'Sign-in session expired. Start again.' });
      return;
    }
    if (!row.completed_json) {
      res.json({ pending: true });
      return;
    }

    const consumed = db.prepare('DELETE FROM auth_oauth_states WHERE state = ? AND completed_json IS NOT NULL').run(row.state);
    if (consumed.changes === 0) {
      res.status(409).json({ error: 'OAuth sign-in already completed.' });
      return;
    }
    const payload = safeJsonParse<{ token: string; user: Record<string, unknown> } | null>(row.completed_json, null);
    if (!payload?.token || !payload?.user) {
      res.status(400).json({ error: 'Invalid OAuth handoff payload.' });
      return;
    }
    setSessionCookie(res, payload.token, req);
    res.json({ pending: false, token: payload.token, user: payload.user });
  });

  app.post('/api/auth/email-code/request', async (req, res) => {
    const { email } = (req.body || {}) as { email?: string };
    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (!isResendConfigured()) {
      res.status(503).json({
        error: 'Email delivery (RESEND_API_KEY / EMAIL_FROM) is not configured on this server.',
      });
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    const user = db.prepare('SELECT id, email FROM users WHERE email = ?').get(cleanEmail) as
      | { id: string; email: string }
      | undefined;

    if (user) {
      const code = crypto.randomBytes(4).toString('hex').toUpperCase();
      const now = new Date().toISOString();
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      db.prepare('UPDATE email_login_codes SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(now, user.id);
      db.prepare(
        'INSERT INTO email_login_codes (id, user_id, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)'
      ).run(newId('elc'), user.id, hashToken(`${cleanEmail}:${code}`), expiresAt, now);

      const branding = getConfigSection<Record<string, string>>('branding', 'global');
      const sent = await sendLoginCodeEmail({
        to: user.email,
        appName: branding.appName || 'Relay Studio',
        code,
      });
      if (!sent.sent) {
        res.status(502).json({ error: sent.error || 'Failed to deliver 1-time sign-in email.' });
        return;
      }
    }

    res.json({
      ok: true,
      message: 'If an account exists for that email, an 8-character sign-in code has been sent.',
    });
  });

  app.post('/api/auth/email-code/verify', (req, res) => {
    const { email, code } = (req.body || {}) as { email?: string; code?: string };
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanEmail || !cleanCode) {
      res.status(400).json({ error: 'Email and sign-in code are required.' });
      return;
    }
    const user = db
      .prepare('SELECT id, email, name, theme_preference, experience_mode FROM users WHERE email = ?')
      .get(cleanEmail) as
      | { id: string; email: string; name: string; theme_preference: string; experience_mode?: string }
      | undefined;

    if (!user) {
      res.status(401).json({ error: 'Invalid or expired sign-in code.' });
      return;
    }
    const row = db
      .prepare(
        'SELECT id, code_hash, expires_at FROM email_login_codes WHERE user_id = ? AND used_at IS NULL ORDER BY created_at DESC LIMIT 1'
      )
      .get(user.id) as { id: string; code_hash: string; expires_at: string } | undefined;

    if (!row || new Date(row.expires_at).getTime() < Date.now()) {
      res.status(401).json({ error: 'Invalid or expired sign-in code.' });
      return;
    }
    const expectedBuf = Buffer.from(row.code_hash, 'hex');
    const providedBuf = Buffer.from(hashToken(`${cleanEmail}:${cleanCode}`), 'hex');
    if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
      res.status(401).json({ error: 'Invalid or expired sign-in code.' });
      return;
    }

    const member = db
      .prepare("SELECT workspace_id, preset_role, capabilities_json FROM workspace_members WHERE user_id = ? AND status = 'active' ORDER BY created_at ASC LIMIT 1")
      .get(user.id) as { workspace_id: string; preset_role: HumanRolePreset; capabilities_json: string } | undefined;
    if (!member) {
      res.status(403).json({ error: 'No active workspace membership found for this account.' });
      return;
    }

    const now = new Date().toISOString();
    const consumeCode = db
      .prepare('UPDATE email_login_codes SET used_at = ? WHERE id = ? AND used_at IS NULL')
      .run(now, row.id);
    if (consumeCode.changes === 0) {
      res.status(401).json({ error: 'Invalid or expired sign-in code.' });
      return;
    }
    const rawToken = generateToken();
    const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, reauth_at, created_at) VALUES (?, ?, ?, ?, ?)').run(
      hashToken(rawToken),
      user.id,
      expiresAt,
      now,
      now
    );
    setSessionCookie(res, rawToken, req);
    recordAudit({
      workspaceId: member.workspace_id,
      actorId: user.id,
      action: 'user.email_code_login',
      targetType: 'user',
      targetId: user.id,
    });

    res.json({
      token: rawToken,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        themePreference: user.theme_preference,
        experienceMode: normalizeExperienceMode(user.experience_mode, 'adaptive'),
        workspaceId: member.workspace_id,
        presetRole: member.preset_role,
        capabilities: safeJsonParse(member.capabilities_json, []),
      },
    });
  });

  app.post('/api/auth/forgot-password', async (req, res) => {
    const { email } = (req.body || {}) as { email?: string };
    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (!isResendConfigured()) {
      res.status(503).json({
        error: 'Transactional email (RESEND_API_KEY / EMAIL_FROM) is not configured on this server.',
      });
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    const user = db.prepare('SELECT id, email FROM users WHERE email = ?').get(cleanEmail) as
      | { id: string; email: string }
      | undefined;

    if (user) {
      const code = crypto.randomBytes(4).toString('hex').toUpperCase();
      const now = new Date().toISOString();
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      db.prepare('UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(now, user.id);
      db.prepare(
        'INSERT INTO password_resets (id, user_id, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)'
      ).run(newId('pwr'), user.id, hashToken(`${cleanEmail}:${code}`), expiresAt, now);

      const branding = getConfigSection<Record<string, string>>('branding', 'global');
      const sent = await sendPasswordResetEmail({
        to: user.email,
        appName: branding.appName || 'Relay Studio',
        code,
      });
      if (!sent.sent) {
        res.status(502).json({ error: sent.error || 'Failed to deliver password reset email.' });
        return;
      }
    }

    res.json({
      ok: true,
      message: 'If an account matches that email, a 15-minute verification code has been sent.',
    });
  });

  app.post('/api/auth/reset-password', (req, res) => {
    const { email, code, newPassword } = (req.body || {}) as {
      email?: string;
      code?: string;
      newPassword?: string;
    };
    if (!email || !code || !newPassword || newPassword.length < 8) {
      res.status(400).json({ error: 'Email, verification code, and new password (min 8 chars) are required.' });
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    const cleanCode = code.trim().toUpperCase();
    const user = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail) as { id: string } | undefined;
    if (!user) {
      res.status(400).json({ error: 'Invalid or expired reset code.' });
      return;
    }

    const row = db
      .prepare(
        'SELECT id, code_hash, expires_at FROM password_resets WHERE user_id = ? AND used_at IS NULL ORDER BY created_at DESC LIMIT 1'
      )
      .get(user.id) as { id: string; code_hash: string; expires_at: string } | undefined;

    if (!row || new Date(row.expires_at).getTime() < Date.now()) {
      res.status(400).json({ error: 'Invalid or expired reset code.' });
      return;
    }

    const expectedBuf = Buffer.from(row.code_hash, 'hex');
    const providedBuf = Buffer.from(hashToken(`${cleanEmail}:${cleanCode}`), 'hex');
    if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
      res.status(400).json({ error: 'Invalid or expired reset code.' });
      return;
    }

    const now = new Date().toISOString();
    const consumeReset = db
      .prepare('UPDATE password_resets SET used_at = ? WHERE id = ? AND used_at IS NULL')
      .run(now, row.id);
    if (consumeReset.changes === 0) {
      res.status(400).json({ error: 'Invalid or expired reset code.' });
      return;
    }
    const { hash, salt } = hashPassword(newPassword);
    db.prepare('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?').run(hash, salt, user.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);

    res.json({ ok: true, message: 'Password updated. You can now sign in with your new password.' });
  });

  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body as { email?: string; password?: string };
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail) as
      | { id: string; email: string; name: string; password_hash: string; password_salt: string; theme_preference: string; experience_mode?: string }
      | undefined;

    if (!user || !verifyPassword(password, user.password_hash, user.password_salt)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const member = db
      .prepare("SELECT workspace_id, preset_role, capabilities_json FROM workspace_members WHERE user_id = ? AND status = 'active' ORDER BY created_at ASC LIMIT 1")
      .get(user.id) as { workspace_id: string; preset_role: HumanRolePreset; capabilities_json: string } | undefined;

    if (!member) {
      res.status(403).json({ error: 'No active workspace membership found for this account.' });
      return;
    }

    const rawToken = generateToken();
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, reauth_at, created_at) VALUES (?, ?, ?, ?, ?)').run(
      hashToken(rawToken),
      user.id,
      expiresAt,
      now,
      now
    );

    setSessionCookie(res, rawToken, req);
    recordAudit({ workspaceId: member.workspace_id, actorId: user.id, action: 'user.login', targetType: 'user', targetId: user.id });

    res.json({
      token: rawToken,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        themePreference: user.theme_preference,
        experienceMode: normalizeExperienceMode(user.experience_mode, 'adaptive'),
        workspaceId: member.workspace_id,
        presetRole: member.preset_role,
        capabilities: safeJsonParse(member.capabilities_json, []),
      },
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    const authHeader = req.headers.authorization;
    const cookies = parseCookies(req.headers.cookie);
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : cookies.uab_session || '';
    if (token) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
    }
    clearSessionCookie(res, req);
    res.json({ ok: true });
  });

  app.post('/api/account/access-key', requireAuth(), (req, res) => {
    const newKey = generatePersonalAccessKey();
    db.prepare('UPDATE users SET access_key_hash = ? WHERE id = ?').run(hashToken(newKey), req.auth!.userId);
    recordAudit({
      workspaceId: req.auth!.workspaceId,
      actorId: req.auth!.userId,
      action: 'user.access_key_rotated',
      targetType: 'user',
      targetId: req.auth!.userId,
    });
    res.json({
      accessKey: newKey,
      hint: `rly_••••${newKey.slice(-6)}`,
    });
  });

  app.patch('/api/account/preferences', requireAuth(), (req, res) => {
    const { name, themePreference, experienceMode } = req.body as {
      name?: string;
      themePreference?: string;
      experienceMode?: string;
    };
    if (themePreference && ['light', 'dark', 'system'].includes(themePreference)) {
      db.prepare('UPDATE users SET theme_preference = ? WHERE id = ?').run(themePreference, req.auth!.userId);
    }
    if (name?.trim()) {
      db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name.trim(), req.auth!.userId);
    }
    let nextExperienceMode: ExperienceMode = req.auth!.experienceMode;
    if (experienceMode !== undefined) {
      const normalized = normalizeExperienceMode(experienceMode, req.auth!.experienceMode);
      db.prepare('UPDATE users SET experience_mode = ? WHERE id = ?').run(normalized, req.auth!.userId);
      nextExperienceMode = normalized;
    }
    res.json({ ok: true, experienceMode: nextExperienceMode });
  });

  // ==========================================
  // 1B. DEDICATED SYSTEM AI (ADAPTATION, PROMPT TRIAGE, RECOMMENDATIONS)
  // ==========================================
  app.get('/api/system-ai/status', requireAuth(), (req, res) => {
    const wsId = req.auth!.workspaceId;
    const config = resolveSystemAiConfig(wsId);
    const profiles = getConfigSection<Record<string, ExperienceModeProfile>>('experienceModes', wsId);
    const activeRoute = resolveSystemAiRoute(wsId, req.auth!.userId);
    const snap = getWorkspaceContextSnapshot(wsId, req.auth!.userId);
    const effectiveMode = resolveEffectiveExperienceMode(req.auth!.experienceMode, {
      projectCount: snap.projectRows.length,
      hasTechnicalHistory: snap.hasTechnicalHistory,
    });
    const cacheKey = `systemAiAdaptation_${req.auth!.userId}_${req.auth!.experienceMode}`;
    const cachedRow = db
      .prepare('SELECT value_json FROM config_entries WHERE key = ? AND workspace_id = ?')
      .get(cacheKey, wsId) as { value_json: string } | undefined;
    const cachedAdaptation = cachedRow ? safeJsonParse(cachedRow.value_json, null) : null;
    const fallbackAdaptation = buildConfigDerivedAdaptation({
      mode: req.auth!.experienceMode,
      effectiveMode,
      profiles,
      starterPrompts: [],
      hasActiveKey: snap.activeConnCount > 0,
      systemModelRouteId: activeRoute?.routeId ?? null,
      systemModelDisplayName: activeRoute?.displayName ?? null,
      systemAiConfig: config,
    });

    res.json({
      config,
      experienceMode: req.auth!.experienceMode,
      effectiveMode,
      activeRoute: activeRoute
        ? {
            routeId: activeRoute.routeId,
            displayName: activeRoute.displayName,
            providerId: activeRoute.providerId,
            providerModelId: activeRoute.providerModelId,
            connectionLabel: activeRoute.connectionLabel,
          }
        : null,
      adaptation: cachedAdaptation ?? fallbackAdaptation,
    });
  });

  app.post('/api/system-ai/adapt', requireAuth(), async (req, res) => {
    const body = (req.body || {}) as { experienceMode?: string; forceRefresh?: boolean };
    const mode = body.experienceMode
      ? normalizeExperienceMode(body.experienceMode, req.auth!.experienceMode)
      : req.auth!.experienceMode;
    const adaptation = await adaptWorkspaceWithSystemAi({
      workspaceId: req.auth!.workspaceId,
      userId: req.auth!.userId,
      experienceMode: mode,
      forceRefresh: Boolean(body.forceRefresh),
    });
    res.json({ adaptation });
  });

  app.post('/api/system-ai/analyze-prompt', requireAuth(), async (req, res) => {
    const body = (req.body || {}) as { prompt?: string; priorTechnicalAttempts?: number };
    const promptText = String(body.prompt || '').trim();
    if (!promptText) {
      res.status(400).json({ error: 'Prompt text is required for analysis.' });
      return;
    }
    const analysis = await analyzePromptWithSystemAi({
      workspaceId: req.auth!.workspaceId,
      userId: req.auth!.userId,
      prompt: promptText,
      experienceMode: req.auth!.experienceMode,
      priorTechnicalAttempts: body.priorTechnicalAttempts,
    });
    res.json({ analysis });
  });

  app.post('/api/system-ai/recommend-setup', requireAuth(), async (req, res) => {
    const recommendation = await recommendWorkspaceSetupWithSystemAi({
      workspaceId: req.auth!.workspaceId,
      userId: req.auth!.userId,
      experienceMode: req.auth!.experienceMode,
    });
    res.json({ recommendation });
  });

  // ==========================================
  // 2. WORKSPACES & MEMBERS (RBAC)
  // ==========================================
  app.get('/api/workspaces', requireAuth(), (req, res) => {
    const rows = db
      .prepare(`
        SELECT w.*, wm.preset_role, wm.capabilities_json
        FROM workspaces w
        JOIN workspace_members wm ON w.id = wm.workspace_id
        WHERE wm.user_id = ? AND wm.status = 'active'
      `)
      .all(req.auth!.userId);
    res.json({ workspaces: rows });
  });

  app.get('/api/workspaces/current/members', requireAuth(), (req, res) => {
    const rows = db
      .prepare(`
        SELECT u.id, u.email, u.name, wm.preset_role, wm.capabilities_json, wm.status, wm.created_at
        FROM workspace_members wm
        JOIN users u ON u.id = wm.user_id
        WHERE wm.workspace_id = ?
      `)
      .all(req.auth!.workspaceId);
    res.json({ members: rows });
  });

  app.post('/api/workspaces/current/members', requireAuth('workspace:manage_members'), (req, res) => {
    const { email, presetRole } = req.body as { email?: string; presetRole?: HumanRolePreset };
    if (!email || !presetRole) {
      res.status(400).json({ error: 'Email and presetRole are required.' });
      return;
    }
    const targetUser = db.prepare('SELECT id, email, name FROM users WHERE email = ?').get(email.trim().toLowerCase()) as
      | { id: string; email: string; name: string }
      | undefined;
    if (!targetUser) {
      res.status(404).json({ error: 'No registered user found with that email.' });
      return;
    }
    const caps = capabilitiesForPreset(presetRole);
    db.prepare(`
      INSERT INTO workspace_members (workspace_id, user_id, preset_role, capabilities_json, status, created_at)
      VALUES (?, ?, ?, ?, 'active', ?)
      ON CONFLICT(workspace_id, user_id) DO UPDATE SET preset_role = excluded.preset_role, capabilities_json = excluded.capabilities_json, status = 'active'
    `).run(req.auth!.workspaceId, targetUser.id, presetRole, JSON.stringify(caps), new Date().toISOString());

    recordAudit({
      workspaceId: req.auth!.workspaceId,
      actorId: req.auth!.userId,
      action: 'member.updated',
      targetType: 'user',
      targetId: targetUser.id,
      metadata: { presetRole },
    });
    res.json({ ok: true, member: { ...targetUser, presetRole, capabilities: caps } });
  });

  app.delete('/api/workspaces/current/members/:userId', requireAuth('workspace:manage_members'), (req, res) => {
    if (req.params.userId === req.auth!.userId) {
      res.status(400).json({ error: 'Cannot revoke your own active membership.' });
      return;
    }
    db.prepare("UPDATE workspace_members SET status = 'revoked' WHERE workspace_id = ? AND user_id = ?").run(
      req.auth!.workspaceId,
      req.params.userId
    );
    recordAudit({
      workspaceId: req.auth!.workspaceId,
      actorId: req.auth!.userId,
      action: 'member.revoked',
      targetType: 'user',
      targetId: req.params.userId,
    });
    res.json({ ok: true });
  });

  app.get('/api/workspaces/current/invites', requireAuth('workspace:manage_members'), (req, res) => {
    const invites = db
      .prepare(`
        SELECT id, email, preset_role, expires_at, accepted_at, created_at
        FROM workspace_invites
        WHERE workspace_id = ? AND accepted_at IS NULL
        ORDER BY created_at DESC
      `)
      .all(req.auth!.workspaceId);
    res.json({ invites, emailConfigured: isResendConfigured() });
  });

  app.post('/api/workspaces/current/invites', requireAuth('workspace:manage_members'), async (req, res) => {
    const { email, presetRole } = (req.body || {}) as { email?: string; presetRole?: HumanRolePreset };
    const cleanEmail = String(email || '').trim().toLowerCase();
    const allowedRoles: HumanRolePreset[] = ['administrator', 'contributor', 'reviewer', 'viewer'];
    if (!cleanEmail || !cleanEmail.includes('@') || !presetRole || !allowedRoles.includes(presetRole)) {
      res.status(400).json({ error: 'Valid email and role (administrator, contributor, reviewer, viewer) are required.' });
      return;
    }

    const rawToken = generateToken();
    const id = newId('inv');
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();

    db.prepare(`
      INSERT INTO workspace_invites (id, workspace_id, email, preset_role, token_hash, invited_by, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, req.auth!.workspaceId, cleanEmail, presetRole, hashToken(rawToken), req.auth!.userId, expiresAt, now);

    const ws = db.prepare('SELECT name FROM workspaces WHERE id = ?').get(req.auth!.workspaceId) as { name: string } | undefined;
    const branding = getConfigSection<Record<string, string>>('branding', req.auth!.workspaceId);
    const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0] || (req.secure ? 'https' : 'http');
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000').split(',')[0].trim();
    const inviteUrl = `${proto}://${host}/?invite=${encodeURIComponent(rawToken)}#register`;

    const emailRes = await sendWorkspaceInviteEmail({
      to: cleanEmail,
      appName: branding.appName || 'Relay Studio',
      workspaceName: ws?.name || 'Workspace',
      inviterName: req.auth!.name || req.auth!.email,
      role: presetRole,
      inviteUrl,
    });

    recordAudit({
      workspaceId: req.auth!.workspaceId,
      actorId: req.auth!.userId,
      action: 'workspace.invite_created',
      targetType: 'workspace_invite',
      targetId: id,
      metadata: { email: cleanEmail, presetRole, emailSent: emailRes.sent },
    });

    res.status(201).json({
      invite: { id, email: cleanEmail, preset_role: presetRole, expires_at: expiresAt, created_at: now },
      inviteUrl,
      emailSent: emailRes.sent,
      emailError: emailRes.error || null,
    });
  });

  app.delete('/api/workspaces/current/invites/:inviteId', requireAuth('workspace:manage_members'), (req, res) => {
    db.prepare('DELETE FROM workspace_invites WHERE id = ? AND workspace_id = ?').run(
      req.params.inviteId,
      req.auth!.workspaceId
    );
    res.json({ ok: true });
  });

  app.post('/api/workspaces/accept-invite', requireAuth(), (req, res) => {
    const { token } = (req.body || {}) as { token?: string };
    if (!token?.trim()) {
      res.status(400).json({ error: 'Invitation token is required.' });
      return;
    }
    const inv = db
      .prepare('SELECT id, workspace_id, email, preset_role, expires_at, accepted_at FROM workspace_invites WHERE token_hash = ?')
      .get(hashToken(token.trim())) as
      | { id: string; workspace_id: string; email: string; preset_role: HumanRolePreset; expires_at: string; accepted_at: string | null }
      | undefined;

    if (!inv || inv.accepted_at || new Date(inv.expires_at).getTime() < Date.now()) {
      res.status(400).json({ error: 'Invalid or expired workspace invitation.' });
      return;
    }
    if (inv.email !== req.auth!.email.toLowerCase()) {
      res.status(403).json({ error: `This invitation was issued for ${inv.email}.` });
      return;
    }
    const now = new Date().toISOString();
    const caps = capabilitiesForPreset(inv.preset_role);
    db.prepare(`
      INSERT INTO workspace_members (workspace_id, user_id, preset_role, capabilities_json, status, created_at)
      VALUES (?, ?, ?, ?, 'active', ?)
      ON CONFLICT(workspace_id, user_id) DO UPDATE SET preset_role = excluded.preset_role, capabilities_json = excluded.capabilities_json, status = 'active'
    `).run(inv.workspace_id, req.auth!.userId, inv.preset_role, JSON.stringify(caps), now);
    db.prepare('UPDATE workspace_invites SET accepted_at = ? WHERE id = ?').run(now, inv.id);
    res.json({ ok: true, workspaceId: inv.workspace_id, presetRole: inv.preset_role });
  });

  // ==========================================
  // 3. CONFIGURATION & ADMINISTRATION
  // ==========================================
  app.get('/api/config', requireAuth(), (req, res) => {
    const sections = getAllConfigSections(req.auth!.workspaceId);
    const runnerCapabilities = probeRunnerCapabilities(req.auth!.workspaceId);
    res.json({ sections, runnerCapabilities });
  });

  app.put('/api/config/:key', requireAuth('workspace:manage_config'), (req, res) => {
    const { key } = req.params;
    const { value } = req.body as { value: unknown };
    if (value === undefined) {
      res.status(400).json({ error: 'Config value is required.' });
      return;
    }
    const updated = updateConfigSection(key, req.auth!.workspaceId, value, req.auth!.userId);
    recordAudit({
      workspaceId: req.auth!.workspaceId,
      actorId: req.auth!.userId,
      action: 'config.updated',
      targetType: 'config',
      targetId: key,
      metadata: { version: updated.version },
    });
    res.json({ key, ...updated });
  });

  app.post('/api/config/:key/reset', requireAuth('workspace:manage_config'), (req, res) => {
    try {
      const result = resetConfigSection(req.params.key, req.auth!.workspaceId, req.auth!.userId);
      recordAudit({
        workspaceId: req.auth!.workspaceId,
        actorId: req.auth!.userId,
        action: 'config.reset',
        targetType: 'config',
        targetId: req.params.key,
      });
      res.json(result);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Unknown config key.' });
    }
  });

  app.get('/api/config/:key/history', requireAuth('audit:read'), (req, res) => {
    const rows = db
      .prepare('SELECT * FROM config_history WHERE key = ? AND workspace_id = ? ORDER BY version DESC LIMIT 25')
      .all(req.params.key, req.auth!.workspaceId);
    res.json({ history: rows });
  });

  app.get('/api/platform/persistence', requireAuth('workspace:manage_config'), async (_req, res) => {
    const status = await getCloudPersistenceStatus();
    res.json({ status });
  });

  app.post('/api/platform/persistence/sync', requireAuth('workspace:manage_config'), async (req, res) => {
    const result = await syncToCloudPersistenceNow();
    const status = await getCloudPersistenceStatus();
    if (result.ok) {
      recordAudit({
        workspaceId: req.auth!.workspaceId,
        actorId: req.auth!.userId,
        action: 'platform.persistence_synced',
        targetType: 'platform',
        targetId: 'primary',
        metadata: { snapshotBytes: result.snapshotBytes, syncedBlobs: result.syncedBlobs },
      });
    }
    res.status(result.ok ? 200 : 400).json({ ...result, status });
  });

  app.get('/api/platform/topology', requireAuth(), async (req, res) => {
    const [persistence, runnerCaps, saasProviders] = await Promise.all([
      getCloudPersistenceStatus(),
      Promise.resolve(probeRunnerCapabilities(req.auth!.workspaceId)),
      Promise.resolve(getSaasProvidersReadiness(req)),
    ]);
    const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000').split(',')[0].trim();
    const isLocal = isLocalRequestHost(rawHost);
    const configuredSaas = saasProviders.filter((p) => p.configured).map((p) => p.name);
    const unconfiguredSaas = saasProviders.filter((p) => !p.configured).map((p) => p.name);

    const topology: PlatformTopology = {
      checkedAt: new Date().toISOString(),
      requestHost: rawHost,
      isLocalhost: isLocal,
      appPort: Number(process.env.PORT || 3000),
      sandboxDefaultPort: 4100,
      workspaceStorage: {
        driver: persistence.driver,
        configured: persistence.configured,
        ephemeralWarning: !persistence.configured,
        lastSyncedAt: persistence.lastSyncedAt,
        lastError: persistence.lastError,
      },
      sandboxExecution: {
        driver: runnerCaps.sandboxDriver ?? 'subprocess',
        dockerAvailable: runnerCaps.dockerAvailable ?? false,
        remoteRunnerConfigured: runnerCaps.remoteRunnerConfigured,
        gitAvailable: runnerCaps.gitAvailable,
        isolationSummary: runnerCaps.isolationBoundaryNote,
      },
      previewRuntime: {
        mode: 'authenticated_localhost_proxy',
        ttlMinutes: 120,
        note: 'Previews start inside each sandbox on isolated ports and stream through Relay’s authenticated /preview/:sessionId proxy.',
      },
      cronExecution: {
        driver: 'server_poller_15s_and_webhook',
        stopsWhenContainerSleeps: true,
        note: 'Jobs run on Relay’s server scheduler (15s poll) while active, or anytime via signed webhook URL.',
      },
      hosting: {
        builtInPathTemplate: '/hosted/:projectId/',
        customDomainReady: !isLocal,
        customDomainNote: isLocal
          ? 'Local address detected — point CNAME records after deploying Relay to a public HTTPS host.'
          : `Public host (${rawHost}) ready for CNAME routing.`,
      },
      integrations: {
        emailConfigured: isResendConfigured(),
        oauthProvidersConfigured: configuredSaas,
        oauthProvidersUnconfigured: unconfiguredSaas,
      },
    };
    res.json({ topology });
  });

  // ==========================================
  // 4. PROVIDER CONNECTIONS & LIVE CATALOGS
  // ==========================================
  app.get('/api/connections', requireAuth(), (req, res) => {
    const rows = db
      .prepare(`
        SELECT id, workspace_id, owner_id, share_scope, label, provider_id, adapter_type, base_url,
               secret_hint, status, last_error_category, last_error_message, validation_meta_json,
               catalog_fetched_at, created_at, updated_at
        FROM provider_connections
        WHERE workspace_id = ? AND (share_scope = 'workspace' OR owner_id = ?)
        ORDER BY created_at DESC
      `)
      .all(req.auth!.workspaceId, req.auth!.userId) as Array<Record<string, unknown>>;

    const modelCounts = db
      .prepare('SELECT connection_id, COUNT(*) as cnt FROM model_catalog WHERE available = 1 GROUP BY connection_id')
      .all() as Array<{ connection_id: string; cnt: number }>;
    const countMap = new Map(modelCounts.map((c) => [c.connection_id, c.cnt]));

    const providers = getProviderCatalogConfig(req.auth!.workspaceId);
    const configuredIntegrations = getConfigSection<AccountIntegrationInfo[]>('accountIntegrations', req.auth!.workspaceId);
    const caps = probeRunnerCapabilities(req.auth!.workspaceId);
    const localCliBridge = process.env.LOCAL_CLI_BRIDGE_URL?.trim() || null;

    const accountIntegrations: AccountIntegrationInfo[] = configuredIntegrations.map((item) => {
      const binName = item.id.includes('claude')
        ? 'claude'
        : item.id.includes('codex')
        ? 'codex'
        : item.id.includes('gemini')
        ? 'gemini'
        : item.id.includes('github') || item.id.includes('gh')
        ? 'gh'
        : null;
      const probe = binName ? caps.binaries?.[binName] : undefined;
      if (probe?.available) {
        return {
          ...item,
          availability: 'available',
          reason: `Detected host binary ${binName} (${probe.version || probe.path || 'ready'}).`,
        };
      }
      if (localCliBridge) {
        return {
          ...item,
          availability: 'available',
          reason: `Local CLI bridge configured (${localCliBridge}).`,
        };
      }
      return item;
    });

    res.json({
      connections: rows.map((r) => ({
        ...r,
        validationMeta: safeJsonParse(String(r.validation_meta_json || '{}'), {}),
        modelCount: countMap.get(String(r.id)) ?? 0,
      })),
      providers,
      accountIntegrations,
    });
  });

  app.post('/api/connections', requireAuth('connections:use_personal'), async (req, res) => {
    const { providerId, label, apiKey, baseUrl, shareScope } = req.body as {
      providerId?: string;
      label?: string;
      apiKey?: string;
      baseUrl?: string;
      shareScope?: 'personal' | 'workspace';
    };

    if (!providerId || !apiKey?.trim()) {
      res.status(400).json({ error: 'Provider and API key are required.', category: 'invalid_credentials' });
      return;
    }

    if (shareScope === 'workspace' && !hasCapability(req.auth!.capabilities, 'connections:manage_shared')) {
      res.status(403).json({ error: 'Only administrators or owners can create workspace-shared connections.' });
      return;
    }

    const providers = getProviderCatalogConfig(req.auth!.workspaceId);
    const providerCfg = providers.find((p) => p.id === providerId);
    if (!providerCfg) {
      res.status(400).json({ error: `Unknown provider "${providerId}".` });
      return;
    }

    const validation = await validateConnectionCredentials({
      provider: providerCfg,
      apiKey: apiKey.trim(),
      baseUrlOverride: baseUrl?.trim(),
    });

    if (!validation.ok) {
      res.status(400).json({
        error: validation.error.message,
        category: validation.error.category,
        retryable: validation.error.retryable,
      });
      return;
    }

    const enc = encryptSecret(apiKey.trim());
    const connId = newId('conn');
    const now = new Date().toISOString();
    const safeLabel = (label || `${providerCfg.name} Key`).trim();

    db.prepare(`
      INSERT INTO provider_connections (
        id, workspace_id, owner_id, share_scope, label, provider_id, adapter_type, base_url,
        encrypted_secret, secret_iv, secret_tag, secret_hint, status, validation_meta_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
    `).run(
      connId,
      req.auth!.workspaceId,
      req.auth!.userId,
      shareScope === 'workspace' ? 'workspace' : 'personal',
      safeLabel,
      providerCfg.id,
      providerCfg.adapterType,
      validation.baseUrl,
      enc.ciphertext,
      enc.iv,
      enc.tag,
      enc.hint,
      JSON.stringify(validation.meta),
      now,
      now
    );

    recordAudit({
      workspaceId: req.auth!.workspaceId,
      actorId: req.auth!.userId,
      action: 'connection.created',
      targetType: 'connection',
      targetId: connId,
      metadata: { providerId: providerCfg.id, shareScope: shareScope ?? 'personal' },
    });

    // Separate catalog loading step so valid key stays saved even if catalog fetch fails!
    const catalogRes = await fetchAndStoreCatalogForConnection(connId);
    let autoTeam: { teamId: string; agentCount: number } | null = null;
    if (catalogRes.ok) {
      try {
        autoTeam = syncAutoTeamForWorkspace(req.auth!.workspaceId);
      } catch {
        // Non-fatal
      }
    }

    res.status(201).json({
      connection: {
        id: connId,
        label: safeLabel,
        provider_id: providerCfg.id,
        adapter_type: providerCfg.adapterType,
        base_url: validation.baseUrl,
        secret_hint: enc.hint,
        status: catalogRes.ok ? 'active' : 'degraded',
      },
      catalog: catalogRes.ok
        ? { ok: true, count: catalogRes.count, fetchedAt: catalogRes.fetchedAt }
        : { ok: false, error: catalogRes.error },
      autoTeam,
    });
  });

  app.post('/api/connections/:id/refresh-catalog', requireAuth(), async (req, res) => {
    const conn = db
      .prepare('SELECT id, workspace_id, owner_id, share_scope FROM provider_connections WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as
      | { id: string; owner_id: string; share_scope: string }
      | undefined;

    if (!conn || (conn.share_scope === 'personal' && conn.owner_id !== req.auth!.userId)) {
      res.status(404).json({ error: 'Connection not found or inaccessible.' });
      return;
    }

    const result = await fetchAndStoreCatalogForConnection(conn.id);
    if (!result.ok) {
      res.status(502).json({ error: result.error.message, category: result.error.category });
      return;
    }
    try {
      syncAutoTeamForWorkspace(req.auth!.workspaceId);
    } catch {
      // Non-fatal
    }
    res.json(result);
  });

  app.post('/api/connections/:id/rotate', requireAuth(), async (req, res) => {
    const { apiKey } = req.body as { apiKey?: string };
    if (!apiKey?.trim()) {
      res.status(400).json({ error: 'Replacement API key is required.' });
      return;
    }
    const conn = db
      .prepare('SELECT * FROM provider_connections WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as
      | { id: string; owner_id: string; share_scope: string; provider_id: string; base_url: string; encrypted_secret: string }
      | undefined;

    if (!conn || (conn.share_scope === 'personal' && conn.owner_id !== req.auth!.userId)) {
      res.status(404).json({ error: 'Connection not found.' });
      return;
    }
    if (conn.encrypted_secret === '__ENV_GEMINI_KEY__') {
      res.status(400).json({ error: 'Environment-managed connection cannot be rotated from the UI.' });
      return;
    }

    const providers = getProviderCatalogConfig(req.auth!.workspaceId);
    const providerCfg = providers.find((p) => p.id === conn.provider_id);
    if (!providerCfg) {
      res.status(400).json({ error: 'Provider definition not found.' });
      return;
    }

    const validation = await validateConnectionCredentials({
      provider: providerCfg,
      apiKey: apiKey.trim(),
      baseUrlOverride: conn.base_url,
    });
    if (!validation.ok) {
      res.status(400).json({ error: validation.error.message, category: validation.error.category });
      return;
    }

    const enc = encryptSecret(apiKey.trim());
    const now = new Date().toISOString();
    db.prepare(`
      UPDATE provider_connections
      SET encrypted_secret = ?, secret_iv = ?, secret_tag = ?, secret_hint = ?, status = 'active',
          last_error_category = NULL, last_error_message = NULL, updated_at = ?
      WHERE id = ?
    `).run(enc.ciphertext, enc.iv, enc.tag, enc.hint, now, conn.id);

    recordAudit({
      workspaceId: req.auth!.workspaceId,
      actorId: req.auth!.userId,
      action: 'connection.rotated',
      targetType: 'connection',
      targetId: conn.id,
    });
    res.json({ ok: true, secret_hint: enc.hint });
  });

  app.delete('/api/connections/:id', requireAuth(), (req, res) => {
    const conn = db
      .prepare('SELECT id, owner_id, share_scope FROM provider_connections WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as { id: string; owner_id: string; share_scope: string } | undefined;

    if (!conn || (conn.share_scope === 'personal' && conn.owner_id !== req.auth!.userId)) {
      res.status(404).json({ error: 'Connection not found.' });
      return;
    }

    // Revoke secret access and mark disconnected while preserving historical records
    db.prepare(`
      UPDATE provider_connections
      SET status = 'disconnected', encrypted_secret = '', secret_iv = '', secret_tag = '', updated_at = ?
      WHERE id = ?
    `).run(new Date().toISOString(), conn.id);
    db.prepare('UPDATE model_catalog SET available = 0 WHERE connection_id = ?').run(conn.id);

    recordAudit({
      workspaceId: req.auth!.workspaceId,
      actorId: req.auth!.userId,
      action: 'connection.disconnected',
      targetType: 'connection',
      targetId: conn.id,
    });
    res.json({ ok: true });
  });

  // ==========================================
  // 5. MODEL CATALOG & RECOMMENDATIONS
  // ==========================================
  app.get('/api/catalog', requireAuth(), (req, res) => {
    const {
      search = '',
      connectionId = '',
      pricing = 'all',
      selector = 'coding',
      sortBy = 'fit',
      roleId = '',
      includeUnavailable = '',
      capability = '',
    } = req.query as Record<string, string>;

    const showUnavailable = includeUnavailable === '1' || includeUnavailable === 'true';
    const discoveryRules = getConfigSection<ModelDiscoveryRules>('modelDiscoveryRules', req.auth!.workspaceId);

    const rows = db
      .prepare(`
        SELECT mc.*, pc.label as connection_label, pc.provider_id, pc.status as connection_status
        FROM model_catalog mc
        JOIN provider_connections pc ON mc.connection_id = pc.id
        WHERE pc.workspace_id = ?
          AND pc.status != 'disconnected'
          AND (? = 1 OR mc.available = 1)
          AND (pc.share_scope = 'workspace' OR pc.owner_id = ?)
      `)
      .all(req.auth!.workspaceId, showUnavailable ? 1 : 0, req.auth!.userId) as Array<Record<string, unknown>>;

    const entries: ModelCatalogEntry[] = rows
      .filter((r) =>
        showUnavailable
          ? true
          : isModelEligibleForAgentCatalog(
              String(r.provider_id),
              String(r.provider_model_id),
              String(r.description || ''),
              discoveryRules
            )
      )
      .map((r) => ({
        routeId: String(r.route_id),
        connectionId: String(r.connection_id),
        connectionLabel: String(r.connection_label),
        providerId: String(r.provider_id),
        providerModelId: String(r.provider_model_id),
        displayName: String(r.display_name),
        developer: String(r.developer),
        description: String(r.description || ''),
        contextLength: r.context_length !== null ? Number(r.context_length) : null,
        inputPricePerM: r.input_price_per_m !== null ? String(r.input_price_per_m) : null,
        outputPricePerM: r.output_price_per_m !== null ? String(r.output_price_per_m) : null,
        pricingCategory: r.pricing_category as ModelCatalogEntry['pricingCategory'],
        additionalFees: safeJsonParse(String(r.additional_fees_json || '{}'), {}),
        capabilities: safeJsonParse(String(r.capabilities_json || '{}'), {
          tools: false,
          structuredOutput: false,
          reasoning: false,
          vision: false,
          streaming: true,
        }),
        observedLatencyMs: r.observed_latency_ms !== null ? Number(r.observed_latency_ms) : null,
        available: Boolean(r.available) && r.connection_status === 'active',
        fetchedAt: String(r.fetched_at),
        rawMeta: safeJsonParse(String(r.raw_meta_json || '{}'), {}),
      }));

    const weights = getConfigSection<Record<string, RecommendationSelectorConfig>>('recommendationWeights', req.auth!.workspaceId);
    const roles = getConfigSection<RoleTemplate[]>('roleTemplates', req.auth!.workspaceId);
    const role = roleId ? roles.find((rl) => rl.id === roleId) : undefined;
    const selectorCfg = weights[selector] ?? Object.values(weights)[0];

    const filtered = entries.filter((m) => {
      if (connectionId && m.connectionId !== connectionId) return false;
      if (pricing !== 'all' && m.pricingCategory !== pricing) return false;
      if (capability) {
        if (capability === 'reasoning' && !m.capabilities.reasoning) return false;
        if (capability === 'tools' && !m.capabilities.tools) return false;
        if (capability === 'vision' && !m.capabilities.vision) return false;
        if (capability === 'structuredOutput' && !m.capabilities.structuredOutput) return false;
      }
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const hay = `${m.displayName} ${m.providerModelId} ${m.developer} ${m.connectionLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const scoresMap = new Map(
      filtered.map((m) => [m.routeId, scoreModelForSelector(m, selector, selectorCfg, role)])
    );

    const sorted = sortCatalogModels(filtered, (sortBy as ModelSortField) || 'fit', scoresMap);
    if ((sortBy || 'fit') === 'fit') {
      sorted.sort((a, b) => {
        const sa = scoresMap.get(a.routeId)?.score ?? -1;
        const sb = scoresMap.get(b.routeId)?.score ?? -1;
        if (sa !== sb) return sb - sa;
        const ra = getModelPreferenceRank(a.providerId, a.providerModelId, discoveryRules);
        const rb = getModelPreferenceRank(b.providerId, b.providerModelId, discoveryRules);
        if (ra !== rb) return ra - rb;
        return a.displayName.localeCompare(b.displayName);
      });
    }
    const items = sorted.map((m) => ({
      ...m,
      recommendation: scoresMap.get(m.routeId),
    }));

    res.json({
      models: items,
      selectors: weights,
      roles,
      total: entries.length,
    });
  });

  // ==========================================
  // 6. TEAMS, ROLES & AUTO-STAFFING
  // ==========================================
  app.get('/api/teams', requireAuth(), (req, res) => {
    const teams = db
      .prepare('SELECT * FROM teams WHERE workspace_id = ? ORDER BY updated_at DESC')
      .all(req.auth!.workspaceId) as Array<Record<string, unknown>>;

    const roles = getConfigSection<RoleTemplate[]>('roleTemplates', req.auth!.workspaceId);
    const models = db
      .prepare(`
        SELECT mc.*, pc.label as connection_label, pc.provider_id, pc.status as connection_status
        FROM model_catalog mc
        JOIN provider_connections pc ON mc.connection_id = pc.id
        WHERE pc.workspace_id = ?
      `)
      .all(req.auth!.workspaceId) as Array<Record<string, unknown>>;
    const modelMap = new Map(models.map((m) => [String(m.route_id), m]));

    const enriched = teams.map((t) => {
      const agents = db
        .prepare('SELECT * FROM team_agents WHERE team_id = ? ORDER BY order_index ASC')
        .all(String(t.id)) as Array<Record<string, unknown>>;
      return {
        ...t,
        agents: agents.map((a) => {
          const roleIds = safeJsonParse<string[]>(String(a.role_ids_json || '[]'), []);
          const routeRow = modelMap.get(String(a.model_route_id));
          let compatibilityWarnings: string[] = [];
          if (!routeRow || !routeRow.available || routeRow.connection_status !== 'active') {
            compatibilityWarnings.push('Selected model route is unavailable or disconnected.');
          } else {
            const entry: ModelCatalogEntry = {
              routeId: String(routeRow.route_id),
              connectionId: String(routeRow.connection_id),
              connectionLabel: String(routeRow.connection_label),
              providerId: String(routeRow.provider_id),
              providerModelId: String(routeRow.provider_model_id),
              displayName: String(routeRow.display_name),
              developer: String(routeRow.developer),
              description: '',
              contextLength: routeRow.context_length !== null ? Number(routeRow.context_length) : null,
              inputPricePerM: routeRow.input_price_per_m !== null ? String(routeRow.input_price_per_m) : null,
              outputPricePerM: routeRow.output_price_per_m !== null ? String(routeRow.output_price_per_m) : null,
              pricingCategory: routeRow.pricing_category as ModelCatalogEntry['pricingCategory'],
              additionalFees: {},
              capabilities: safeJsonParse(String(routeRow.capabilities_json || '{}'), {
                tools: false,
                structuredOutput: false,
                reasoning: false,
                vision: false,
                streaming: true,
              }),
              observedLatencyMs: null,
              available: true,
              fetchedAt: '',
            };
            for (const rid of roleIds) {
              const role = roles.find((r) => r.id === rid);
              compatibilityWarnings.push(...checkRoleCompatibility(entry, role));
            }
          }
          return {
            id: a.id,
            teamId: a.team_id,
            name: a.name,
            roleIds,
            modelRouteId: a.model_route_id,
            modelDisplayName: routeRow ? String(routeRow.display_name) : String(a.model_route_id),
            connectionLabel: routeRow ? String(routeRow.connection_label) : 'Unknown route',
            systemPromptOverride: a.system_prompt_override,
            tools: safeJsonParse<string[]>(String(a.tools_json || '[]'), []),
            workspacePolicy: a.workspace_policy,
            costHint: a.cost_hint,
            isCoordinator: Boolean(a.is_coordinator),
            orderIndex: Number(a.order_index),
            compatibilityWarnings,
          };
        }),
      };
    });

    res.json({ teams: enriched, roles });
  });

  app.post('/api/teams', requireAuth('projects:create'), (req, res) => {
    const { id, name, description, isTemplate, confirm, agents } = req.body as {
      id?: string;
      name?: string;
      description?: string;
      isTemplate?: boolean;
      confirm?: boolean;
      agents?: Array<Partial<TeamAgent>>;
    };
    if (!name?.trim()) {
      res.status(400).json({ error: 'Team name is required.' });
      return;
    }

    const now = new Date().toISOString();
    const teamId = id || newId('tm');

    if (id) {
      const existing = db.prepare('SELECT id, config_version FROM teams WHERE id = ? AND workspace_id = ?').get(id, req.auth!.workspaceId) as
        | { id: string; config_version: number }
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Team not found.' });
        return;
      }
      db.prepare(`
        UPDATE teams SET name = ?, description = ?, is_template = ?, config_version = config_version + 1,
        confirmed_at = CASE WHEN ? = 1 THEN ? ELSE confirmed_at END, updated_at = ?
        WHERE id = ?
      `).run(name.trim(), description || '', isTemplate ? 1 : 0, confirm ? 1 : 0, now, now, teamId);
      db.prepare('DELETE FROM team_agents WHERE team_id = ?').run(teamId);
    } else {
      db.prepare(`
        INSERT INTO teams (id, workspace_id, name, description, is_template, config_version, confirmed_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
      `).run(teamId, req.auth!.workspaceId, name.trim(), description || '', isTemplate ? 1 : 0, confirm ? now : null, now, now);
    }

    const insertAgent = db.prepare(`
      INSERT INTO team_agents (id, team_id, name, role_ids_json, model_route_id, system_prompt_override, tools_json, workspace_policy, cost_hint, is_coordinator, order_index, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    (agents ?? []).forEach((ag, idx) => {
      insertAgent.run(
        ag.id || newId('agt'),
        teamId,
        (ag.name || `Agent ${idx + 1}`).trim(),
        JSON.stringify(ag.roleIds ?? ['fullstack']),
        ag.modelRouteId || '',
        ag.systemPromptOverride || '',
        JSON.stringify(ag.tools ?? ['list_files', 'read_file', 'write_file', 'run_command', 'submit_task']),
        ag.workspacePolicy || 'isolated_branch',
        ag.costHint || '',
        ag.isCoordinator ? 1 : 0,
        idx,
        now
      );
    });

    res.status(id ? 200 : 201).json({ id: teamId, confirmed: Boolean(confirm) });
  });

  app.post('/api/teams/auto-staff', requireAuth(), (req, res) => {
    const { preferFreeOnly, selectedRouteIds, requestedRoles } = req.body as {
      preferFreeOnly?: boolean;
      selectedRouteIds?: string[];
      requestedRoles?: string[];
    };

    const roles = getConfigSection<RoleTemplate[]>('roleTemplates', req.auth!.workspaceId);
    const weights = getConfigSection<Record<string, RecommendationSelectorConfig>>('recommendationWeights', req.auth!.workspaceId);
    const discoveryRules = getConfigSection<ModelDiscoveryRules>('modelDiscoveryRules', req.auth!.workspaceId);
    const rows = db
      .prepare(`
        SELECT mc.*, pc.label as connection_label, pc.provider_id, pc.status as connection_status
        FROM model_catalog mc
        JOIN provider_connections pc ON mc.connection_id = pc.id
        WHERE pc.workspace_id = ? AND pc.status = 'active' AND mc.available = 1
          AND (pc.share_scope = 'workspace' OR pc.owner_id = ?)
      `)
      .all(req.auth!.workspaceId, req.auth!.userId) as Array<Record<string, unknown>>;

    let pool: ModelCatalogEntry[] = rows
      .filter((r) =>
        isModelEligibleForAgentCatalog(
          String(r.provider_id),
          String(r.provider_model_id),
          String(r.description || ''),
          discoveryRules
        )
      )
      .map((r) => ({
        routeId: String(r.route_id),
        connectionId: String(r.connection_id),
        connectionLabel: String(r.connection_label),
        providerId: String(r.provider_id),
        providerModelId: String(r.provider_model_id),
        displayName: String(r.display_name),
        developer: String(r.developer),
        description: String(r.description || ''),
        contextLength: r.context_length !== null ? Number(r.context_length) : null,
        inputPricePerM: r.input_price_per_m !== null ? String(r.input_price_per_m) : null,
        outputPricePerM: r.output_price_per_m !== null ? String(r.output_price_per_m) : null,
        pricingCategory: r.pricing_category as ModelCatalogEntry['pricingCategory'],
        additionalFees: {},
        capabilities: safeJsonParse(String(r.capabilities_json || '{}'), {
          tools: true,
          structuredOutput: true,
          reasoning: false,
          vision: false,
          streaming: true,
        }),
        observedLatencyMs: r.observed_latency_ms !== null ? Number(r.observed_latency_ms) : null,
        available: true,
        fetchedAt: String(r.fetched_at),
      }));

    if (selectedRouteIds && selectedRouteIds.length > 0) {
      const selSet = new Set(selectedRouteIds);
      const subset = pool.filter((m) => selSet.has(m.routeId));
      if (subset.length > 0) pool = subset;
    }
    if (preferFreeOnly) {
      const freePool = pool.filter((m) => m.pricingCategory === 'free');
      if (freePool.length > 0) pool = freePool;
    }

    if (pool.length === 0) {
      res.status(400).json({ error: 'No active models available to auto-staff a team.' });
      return;
    }

    const targetRoleIds = requestedRoles && requestedRoles.length > 0 ? requestedRoles : ['coordinator', 'fullstack', 'review'];
    const proposals = targetRoleIds.map((roleId, idx) => {
      const role = roles.find((r) => r.id === roleId) ?? roles[0];
      const selectorKey = roleId === 'coordinator' ? 'planning' : roleId === 'review' || roleId === 'security' ? 'reviewing' : 'coding';
      const scored = pool.map((m) => ({
        model: m,
        rec: scoreModelForSelector(m, selectorKey, weights[selectorKey], role),
        prefRank: getModelPreferenceRank(m.providerId, m.providerModelId, discoveryRules),
      }));
      scored.sort((a, b) => b.rec.score - a.rec.score || a.prefRank - b.prefRank);
      const chosen = scored[0];
      return {
        id: newId('agt'),
        name: `${role.name} ${idx + 1}`,
        roleIds: [role.id],
        modelRouteId: chosen.model.routeId,
        modelDisplayName: chosen.model.displayName,
        connectionLabel: chosen.model.connectionLabel,
        tools: role.defaultTools,
        isCoordinator: role.id === 'coordinator',
        costHint:
          chosen.model.pricingCategory === 'free'
            ? 'Free ($0/$0)'
            : chosen.model.pricingCategory === 'paid'
            ? `$${chosen.model.inputPricePerM}/$${chosen.model.outputPricePerM} per 1M`
            : 'Pricing unknown',
        explanation: `${chosen.rec.confidenceLabel} (${chosen.rec.evidenceBasis}): ${chosen.rec.reasons.join('; ')}`,
      };
    });

    res.json({ proposedAgents: proposals });
  });

  app.post('/api/roles/analyze', requireAuth('projects:create'), (req, res) => {
    const { name, description } = req.body as { name?: string; description?: string };
    if (!name || !name.trim()) {
      res.status(400).json({ error: 'Role name is required' });
      return;
    }
    const roles = getConfigSection<RoleTemplate[]>('roleTemplates', req.auth!.workspaceId);
    const weights = getConfigSection<Record<string, RecommendationSelectorConfig>>('recommendationWeights', req.auth!.workspaceId);

    const modelRows = db
      .prepare(`
        SELECT mc.*, pc.label as connection_label, pc.provider_id
        FROM model_catalog mc
        JOIN provider_connections pc ON mc.connection_id = pc.id
        WHERE pc.workspace_id = ? AND pc.status = 'active'
      `)
      .all(req.auth!.workspaceId) as Array<Record<string, unknown>>;

    const availableModels: ModelCatalogEntry[] = modelRows.map((r) => ({
      routeId: String(r.route_id),
      connectionId: String(r.connection_id),
      connectionLabel: String(r.connection_label),
      providerId: String(r.provider_id),
      providerModelId: String(r.provider_model_id),
      displayName: String(r.display_name),
      developer: String(r.developer),
      description: '',
      contextLength: r.context_length !== null ? Number(r.context_length) : null,
      inputPricePerM: r.input_price_per_m !== null ? String(r.input_price_per_m) : null,
      outputPricePerM: r.output_price_per_m !== null ? String(r.output_price_per_m) : null,
      pricingCategory: r.pricing_category as ModelCatalogEntry['pricingCategory'],
      additionalFees: {},
      capabilities: safeJsonParse(String(r.capabilities_json || '{}'), {
        tools: false,
        structuredOutput: false,
        reasoning: false,
        vision: false,
        streaming: true,
      }),
      observedLatencyMs: null,
      available: Boolean(r.available),
      fetchedAt: '',
    }));

    const analysis = analyzeCustomRole({
      name,
      description,
      availableModels,
      weights,
      existingRoles: roles,
    });

    const existingIdx = roles.findIndex((r) => r.id === analysis.role.id);
    const updatedRoles = [...roles];
    if (existingIdx >= 0) {
      updatedRoles[existingIdx] = analysis.role;
    } else {
      updatedRoles.push(analysis.role);
    }

    updateConfigSection('roleTemplates', req.auth!.workspaceId, updatedRoles, req.auth!.userId);

    recordAudit({
      workspaceId: req.auth!.workspaceId,
      actorId: req.auth!.userId,
      action: 'role.analyzed_and_created',
      targetType: 'role',
      targetId: analysis.role.id,
      metadata: { name: analysis.role.name, recommendedRouteId: analysis.recommendedRouteId },
    });

    res.json({
      ok: true,
      role: analysis.role,
      recommendedRouteId: analysis.recommendedRouteId,
      recommendedModelName: analysis.recommendedModelName,
      recommendationReason: analysis.recommendationReason,
      requiredCapabilities: analysis.requiredCapabilities,
      roles: updatedRoles,
    });
  });

  app.delete('/api/roles/:id', requireAuth('projects:create'), (req, res) => {
    const roleId = req.params.id;
    const roles = getConfigSection<RoleTemplate[]>('roleTemplates', req.auth!.workspaceId);
    const updatedRoles = roles.filter((r) => r.id !== roleId);
    updateConfigSection('roleTemplates', req.auth!.workspaceId, updatedRoles, req.auth!.userId);
    res.json({ ok: true, roles: updatedRoles });
  });

  app.post('/api/teams/auto-assemble', requireAuth('projects:create'), (req, res) => {
    const { crossModelAdversarial } = (req.body || {}) as { crossModelAdversarial?: boolean };
    const assembled = syncAutoTeamForWorkspace(req.auth!.workspaceId, {
      crossModelAdversarial: crossModelAdversarial !== false,
    });
    if (!assembled) {
      res.status(400).json({ error: 'Connect at least one active AI provider key with eligible models first.' });
      return;
    }
    recordAudit({
      workspaceId: req.auth!.workspaceId,
      actorId: req.auth!.userId,
      action: 'team.auto_assembled',
      targetType: 'team',
      targetId: assembled.teamId,
      metadata: { agentCount: assembled.agentCount },
    });
    res.json(assembled);
  });

  // ==========================================
  // 6B. LIVE MODEL TELEMETRY & MCP SERVERS
  // ==========================================
  app.get('/api/analytics/models', requireAuth(), (req, res) => {
    res.json({ telemetry: getModelTelemetrySummary(req.auth!.workspaceId) });
  });

  // Agent-friendly discovery document (dynamic origin, zero hardcoded hosts)
  app.get('/llms.txt', (req, res) => {
    const rawProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
    const proto = rawProto === 'http' || rawProto === 'https' ? rawProto : 'https';
    const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const safeHost = /^[A-Za-z0-9._:-]+$/.test(rawHost) ? rawHost : '';
    const origin = safeHost ? `${proto}://${safeHost}` : '';
    const endpoint = origin ? `${origin}/api/mcp` : '/api/mcp';
    const body = [
      '# RelayForge',
      '',
      '> Multi-model software engineering workspace with an MCP server (Streamable HTTP & stdio), zero-dependency CLI, and Agent Skill compatible with Claude Code, OpenAI Codex CLI, Google Antigravity, Gemini CLI, and Cursor.',
      '',
      '## MCP Server (Streamable HTTP)',
      `- Discovery metadata: GET ${origin ? `${origin}/api/mcp` : '/api/mcp'}`,
      `- JSON-RPC 2.0 endpoint: POST ${endpoint}`,
      '- Auth header: Authorization: Bearer <rly_PERSONAL_ACCESS_KEY>',
      '- Supported protocol versions: 2025-03-26, 2024-11-05',
      '- Resource URI schemes: relayforge:// (legacy alias: agentbridge://)',
      '- Supported methods: initialize, ping, tools/list, tools/call, resources/list, resources/read, prompts/list, prompts/get',
      '',
      '## Local CLI & stdio MCP Server (zero dependencies)',
      '- CLI entry point: `node cli/agentbridge.mjs`',
      '- Offline current-repo tools (no token required): `relayforge_repo_status`, `relayforge_repo_tree`, `relayforge_repo_read`, `relayforge_repo_search`, `relayforge_repo_diff`, `relayforge_repo_log`, `relayforge_repo_instructions`, `relayforge_local_agents`',
      '- Offline current-repo resources: `relayforge://repo/status`, `relayforge://repo/instructions`',
      '- Offline current-repo prompts: `relayforge_ground_repo`, `relayforge_review_changes`, `relayforge_handoff_summary`',
      '- Diagnostics: `node cli/agentbridge.mjs doctor`',
      '- Automated safe config generator (no secrets written): `node cli/agentbridge.mjs init --client all --install-skill`',
      `- Setup snippet output: \`node cli/agentbridge.mjs setup${origin ? ` --url "${origin}"` : ''}\``,
      '',
      '## Connect Coding Agents',
      `- Claude Code: \`claude mcp add relayforge${origin ? ` -e RELAYFORGE_URL="${origin}"` : ''} -e RELAYFORGE_TOKEN="rly_YOUR_KEY" -- node <path>/cli/agentbridge.mjs mcp-stdio\``,
      `- OpenAI Codex CLI: \`codex mcp add relayforge${origin ? ` --env RELAYFORGE_URL="${origin}"` : ''} --env RELAYFORGE_TOKEN="rly_YOUR_KEY" -- node <path>/cli/agentbridge.mjs mcp-stdio\``,
      '- Google Antigravity: `agy mcp add relayforge "node <path>/cli/agentbridge.mjs mcp-stdio"` (or `~/.gemini/config/mcp_config.json`)',
      '- Cursor: `.cursor/mcp.json` via `node cli/agentbridge.mjs init --client cursor`',
      '',
      '## Environment Variables',
      '- `RELAYFORGE_URL` (alias: `AGENTBRIDGE_URL`)',
      '- `RELAYFORGE_TOKEN` (alias: `AGENTBRIDGE_TOKEN`)',
      '- `RELAYFORGE_WORKSPACE` (optional, alias: `AGENTBRIDGE_WORKSPACE`)',
      '',
    ].join('\n');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(body);
  });

  // Inbound MCP Server endpoint (Streamable HTTP JSON-RPC 2.0)
  app.get('/api/mcp', (_req, res) => {
    res.json(getMcpDiscoveryMetadata());
  });

  app.post('/api/mcp', requireAuth(), (req, res) => {
    const auth = req.auth!;
    const out = handleInboundMcpPost(
      {
        userId: auth.userId,
        email: auth.email,
        name: auth.name,
        workspaceId: auth.workspaceId,
        presetRole: auth.presetRole,
        capabilities: auth.capabilities,
      },
      req.body
    );
    if (out.headers) {
      for (const [k, v] of Object.entries(out.headers)) {
        res.setHeader(k, v);
      }
    }
    if (out.status === 202 || out.body === undefined) {
      res.status(out.status).end();
      return;
    }
    res.status(out.status).json(out.body);
  });

  app.delete('/api/mcp', requireAuth(), (_req, res) => {
    res.status(204).end();
  });

  // ==========================================
  // 6C. MORPHY-STYLE MULTI-AGENT LOCAL BRIDGE
  // ==========================================
  app.get('/api/bridge/status', requireAuth(), (req, res) => {
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : null;
    res.json(getBridgeStatus({ workspaceId: req.auth!.workspaceId, projectId }));
  });

  app.post('/api/bridge/workers/heartbeat', requireAuth('runs:dispatch'), (req, res) => {
    try {
      const body = (req.body || {}) as {
        workerId?: string;
        name?: string;
        hostname?: string;
        platform?: string;
        adapters?: unknown;
      };
      const worker = upsertBridgeWorkerHeartbeat({
        workspaceId: req.auth!.workspaceId,
        ownerId: req.auth!.userId,
        workerId: body.workerId,
        name: body.name || body.hostname || 'Local Workstation',
        hostname: body.hostname,
        platform: body.platform,
        adapters: body.adapters,
      });
      res.json({ worker });
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'Unable to register worker.' });
    }
  });

  app.post('/api/bridge/jobs', requireAuth('runs:dispatch'), (req, res) => {
    const body = (req.body || {}) as {
      projectId?: string | null;
      prompt?: string;
      contextSummary?: string;
      parentJobId?: string | null;
      lanes?: Array<{
        adapterId: string;
        laneLabel?: string;
        branchName?: string;
        modelName?: string;
      }>;
    };
    const result = createBridgeJobs({
      workspaceId: req.auth!.workspaceId,
      userId: req.auth!.userId,
      projectId: body.projectId,
      prompt: body.prompt || '',
      contextSummary: body.contextSummary,
      parentJobId: body.parentJobId,
      lanes: body.lanes || [],
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.status(201).json({ jobs: result.jobs });
  });

  app.post('/api/bridge/jobs/claim', requireAuth('runs:dispatch'), (req, res) => {
    const body = (req.body || {}) as { workerId?: string; adapters?: unknown };
    if (!body.workerId?.trim()) {
      res.status(400).json({ error: 'workerId is required.' });
      return;
    }
    const job = claimNextBridgeJob({
      workspaceId: req.auth!.workspaceId,
      workerId: body.workerId.trim(),
      adapters: body.adapters,
    });
    res.json({ job });
  });

  app.post('/api/bridge/jobs/:id/update', requireAuth('runs:dispatch'), (req, res) => {
    const body = (req.body || {}) as {
      workerId?: string;
      status?: BridgeJobStatus;
      outputAppend?: string;
      outputText?: string;
      errorMessage?: string | null;
      changedFiles?: unknown;
      diffText?: string;
      checkpointRef?: string | null;
      sessionRef?: string;
    };
    if (!body.workerId?.trim()) {
      res.status(400).json({ error: 'workerId is required.' });
      return;
    }
    const result = updateBridgeJobProgress({
      workspaceId: req.auth!.workspaceId,
      jobId: req.params.id,
      workerId: body.workerId.trim(),
      status: body.status,
      outputAppend: body.outputAppend,
      outputText: body.outputText,
      errorMessage: body.errorMessage,
      changedFiles: body.changedFiles,
      diffText: body.diffText,
      checkpointRef: body.checkpointRef,
      sessionRef: body.sessionRef,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ job: result.job });
  });

  app.post('/api/bridge/jobs/:id/cancel', requireAuth('runs:cancel'), (req, res) => {
    const result = cancelBridgeJob({
      workspaceId: req.auth!.workspaceId,
      jobId: req.params.id,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ job: result.job });
  });

  app.post('/api/bridge/jobs/:id/handoff', requireAuth('runs:dispatch'), (req, res) => {
    const body = (req.body || {}) as {
      targetAdapterId?: string;
      prompt?: string;
      laneLabel?: string;
      modelName?: string;
    };
    if (!body.targetAdapterId?.trim() || !body.prompt?.trim()) {
      res.status(400).json({ error: 'targetAdapterId and prompt are required.' });
      return;
    }
    const result = handoffBridgeJobToAgent({
      workspaceId: req.auth!.workspaceId,
      userId: req.auth!.userId,
      sourceJobId: req.params.id,
      targetAdapterId: body.targetAdapterId.trim(),
      prompt: body.prompt.trim(),
      laneLabel: body.laneLabel,
      modelName: body.modelName,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.status(201).json({ job: result.job });
  });

  // Persistent Canvas Boards, Multi-Turn Nodes, Flow Arrows, Checkpoints & Schedules
  app.get('/api/bridge/boards', requireAuth(), (req, res) => {
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : null;
    ensureDefaultCanvasBoard(req.auth!.workspaceId, req.auth!.userId);
    const boards = listCanvasBoards(req.auth!.workspaceId, projectId || null);
    res.json({ boards });
  });

  app.post('/api/bridge/boards', requireAuth('runs:dispatch'), (req, res) => {
    try {
      const body = (req.body || {}) as { name?: string; projectId?: string | null; memoryMarkdown?: string };
      const board = createCanvasBoard({
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        name: body.name || 'Workspace Canvas',
        projectId: body.projectId ?? null,
        memoryMarkdown: body.memoryMarkdown,
      });
      res.status(201).json({ board });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create canvas board.' });
    }
  });

  app.get('/api/bridge/boards/:boardId', requireAuth(), (req, res) => {
    const state = getCanvasBoardState(req.auth!.workspaceId, req.params.boardId);
    if (!state) {
      res.status(404).json({ error: 'Canvas board not found.' });
      return;
    }
    res.json(state);
  });

  app.patch('/api/bridge/boards/:boardId', requireAuth('runs:dispatch'), (req, res) => {
    try {
      const body = (req.body || {}) as {
        name?: string;
        projectId?: string | null;
        viewport?: CanvasViewport;
        focusNodeId?: string | null;
        memoryMarkdown?: string;
      };
      const board = updateCanvasBoard({
        workspaceId: req.auth!.workspaceId,
        boardId: req.params.boardId,
        name: body.name,
        projectId: body.projectId,
        viewport: body.viewport,
        focusNodeId: body.focusNodeId,
        memoryMarkdown: body.memoryMarkdown,
      });
      if (!board) {
        res.status(404).json({ error: 'Canvas board not found.' });
        return;
      }
      res.json({ board });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update board.' });
    }
  });

  app.delete('/api/bridge/boards/:boardId', requireAuth('runs:dispatch'), (req, res) => {
    const deleted = deleteCanvasBoard(req.auth!.workspaceId, req.params.boardId);
    if (!deleted) {
      res.status(404).json({ error: 'Canvas board not found.' });
      return;
    }
    res.status(204).end();
  });

  app.post('/api/bridge/boards/:boardId/nodes', requireAuth('runs:dispatch'), (req, res) => {
    const body = (req.body || {}) as {
      adapterId?: string;
      title?: string;
      branchName?: string;
      modelName?: string;
      posX?: number;
      posY?: number;
      systemNotes?: string;
    };
    const result = createCanvasNode({
      workspaceId: req.auth!.workspaceId,
      userId: req.auth!.userId,
      boardId: req.params.boardId,
      adapterId: body.adapterId || 'claude_code',
      title: body.title,
      branchName: body.branchName,
      modelName: body.modelName,
      posX: body.posX,
      posY: body.posY,
      systemNotes: body.systemNotes,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.status(201).json({ node: result.node });
  });

  app.patch('/api/bridge/nodes/:nodeId', requireAuth('runs:dispatch'), (req, res) => {
    const body = (req.body || {}) as {
      title?: string;
      branchName?: string;
      modelName?: string;
      posX?: number;
      posY?: number;
      systemNotes?: string;
      autoForwardEnabled?: boolean;
    };
    const node = updateCanvasNode({
      workspaceId: req.auth!.workspaceId,
      nodeId: req.params.nodeId,
      title: body.title,
      branchName: body.branchName,
      modelName: body.modelName,
      posX: body.posX,
      posY: body.posY,
      systemNotes: body.systemNotes,
      autoForwardEnabled: body.autoForwardEnabled,
    });
    if (!node) {
      res.status(404).json({ error: 'Agent node not found.' });
      return;
    }
    res.json({ node });
  });

  app.delete('/api/bridge/nodes/:nodeId', requireAuth('runs:dispatch'), (req, res) => {
    const deleted = deleteCanvasNode(req.auth!.workspaceId, req.params.nodeId);
    if (!deleted) {
      res.status(404).json({ error: 'Agent node not found.' });
      return;
    }
    res.status(204).end();
  });

  app.post('/api/bridge/nodes/:nodeId/turns', requireAuth('runs:dispatch'), (req, res) => {
    const body = (req.body || {}) as { prompt?: string };
    const result = dispatchCanvasNodeTurn({
      workspaceId: req.auth!.workspaceId,
      userId: req.auth!.userId,
      nodeId: req.params.nodeId,
      prompt: body.prompt || '',
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.status(201).json({ turn: result.turn, job: result.job });
  });

  app.post('/api/bridge/nodes/:nodeId/undo', requireAuth('runs:dispatch'), (req, res) => {
    const result = undoLastCanvasNodeTurn({
      workspaceId: req.auth!.workspaceId,
      userId: req.auth!.userId,
      nodeId: req.params.nodeId,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.post('/api/bridge/boards/:boardId/edges', requireAuth('runs:dispatch'), (req, res) => {
    const body = (req.body || {}) as {
      sourceNodeId?: string;
      targetNodeId?: string;
      promptTemplate?: string;
    };
    const result = createCanvasEdge({
      workspaceId: req.auth!.workspaceId,
      boardId: req.params.boardId,
      sourceNodeId: body.sourceNodeId || '',
      targetNodeId: body.targetNodeId || '',
      promptTemplate: body.promptTemplate,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.status(201).json({ edge: result.edge });
  });

  app.patch('/api/bridge/edges/:edgeId', requireAuth('runs:dispatch'), (req, res) => {
    const body = (req.body || {}) as { promptTemplate?: string; enabled?: boolean };
    const edge = updateCanvasEdge({
      workspaceId: req.auth!.workspaceId,
      edgeId: req.params.edgeId,
      promptTemplate: body.promptTemplate,
      enabled: body.enabled,
    });
    if (!edge) {
      res.status(404).json({ error: 'Flow arrow not found.' });
      return;
    }
    res.json({ edge });
  });

  app.delete('/api/bridge/edges/:edgeId', requireAuth('runs:dispatch'), (req, res) => {
    const deleted = deleteCanvasEdge(req.auth!.workspaceId, req.params.edgeId);
    if (!deleted) {
      res.status(404).json({ error: 'Flow arrow not found.' });
      return;
    }
    res.status(204).end();
  });

  app.post('/api/bridge/boards/:boardId/schedules', requireAuth('runs:dispatch'), (req, res) => {
    const body = (req.body || {}) as {
      nodeId?: string;
      mode?: string;
      prompt?: string;
      cronExpr?: string;
      runAt?: string;
    };
    const result = createCanvasSchedule({
      workspaceId: req.auth!.workspaceId,
      userId: req.auth!.userId,
      boardId: req.params.boardId,
      nodeId: body.nodeId || '',
      mode: body.mode || 'once',
      prompt: body.prompt || '',
      cronExpr: body.cronExpr,
      runAt: body.runAt,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.status(201).json({ schedule: result.schedule });
  });

  app.patch('/api/bridge/schedules/:scheduleId', requireAuth('runs:dispatch'), (req, res) => {
    const body = (req.body || {}) as { enabled?: boolean };
    const schedule = updateCanvasSchedule({
      workspaceId: req.auth!.workspaceId,
      scheduleId: req.params.scheduleId,
      enabled: body.enabled,
    });
    if (!schedule) {
      res.status(404).json({ error: 'Schedule not found.' });
      return;
    }
    res.json({ schedule });
  });

  app.delete('/api/bridge/schedules/:scheduleId', requireAuth('runs:dispatch'), (req, res) => {
    const deleted = deleteCanvasSchedule(req.auth!.workspaceId, req.params.scheduleId);
    if (!deleted) {
      res.status(404).json({ error: 'Schedule not found.' });
      return;
    }
    res.status(204).end();
  });

  // ==========================================
  // 6D. LOCAL GGUF MODEL DISCOVERY (HUGGING FACE)
  // ==========================================
  app.get('/api/local-models/search', async (req, res) => {
    const q = String(req.query.q || 'Qwen2.5-Coder GGUF').trim().slice(0, 120);
    const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 12));
    try {
      const apiUrl = new URL('https://huggingface.co/api/models');
      apiUrl.searchParams.set('filter', 'gguf');
      apiUrl.searchParams.set('search', q);
      apiUrl.searchParams.set('sort', 'downloads');
      apiUrl.searchParams.set('direction', '-1');
      apiUrl.searchParams.set('limit', String(limit));

      const upstream = await fetch(apiUrl.toString(), {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(10000),
      });
      if (!upstream.ok) {
        res.status(502).json({ error: `Hugging Face returned HTTP ${upstream.status}.` });
        return;
      }
      const raw = await upstream.json();
      res.json({ query: q, repos: parseHfModelSearchResponse(raw), fetchedAt: new Date().toISOString() });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to reach Hugging Face model catalog.',
      });
    }
  });

  app.get('/api/local-models/files', async (req, res) => {
    const repo = String(req.query.repo || '').trim();
    if (!isValidHuggingFaceRepoId(repo)) {
      res.status(400).json({ error: 'Invalid Hugging Face repository ID (expected owner/model).' });
      return;
    }
    try {
      const apiUrl = `https://huggingface.co/api/models/${encodeURIComponent(repo.split('/')[0])}/${encodeURIComponent(repo.split('/')[1])}/tree/main`;
      const upstream = await fetch(apiUrl, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(10000),
      });
      if (!upstream.ok) {
        res.status(502).json({ error: `Hugging Face returned HTTP ${upstream.status} for ${repo}.` });
        return;
      }
      const raw = await upstream.json();
      res.json({ repo, files: parseHfRepoFilesResponse(repo, raw), fetchedAt: new Date().toISOString() });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to list repository GGUF files.',
      });
    }
  });

  app.get('/api/mcp-servers', requireAuth(), (req, res) => {
    const rows = db
      .prepare('SELECT * FROM mcp_servers WHERE workspace_id = ? ORDER BY created_at DESC')
      .all(req.auth!.workspaceId) as Array<Record<string, unknown>>;
    const servers: McpServerConfig[] = rows.map(mapMcpServerRow);
    res.json({ servers });
  });

  app.post('/api/mcp-servers', requireAuth('workspace:manage_config'), async (req, res) => {
    const { name, url, transport, description } = (req.body || {}) as {
      name?: string;
      url?: string;
      transport?: 'http_sse' | 'streamable_http';
      description?: string;
    };
    if (!name?.trim() || !url?.trim()) {
      res.status(400).json({ error: 'MCP server name and URL are required.' });
      return;
    }
    const check = validateExternalEndpointUrl(url.trim());
    if (!check.ok) {
      res.status(400).json({ error: check.error, category: 'policy_blocked' });
      return;
    }
    const cleanTransport = transport === 'http_sse' ? 'http_sse' : 'streamable_http';
    const id = newId('mcp');
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO mcp_servers (id, workspace_id, name, url, transport, description, status, tools_json, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'active', '[]', ?, ?)
    `).run(id, req.auth!.workspaceId, name.trim(), check.url.toString(), cleanTransport, (description || '').trim(), req.auth!.userId, now);

    const synced = await syncMcpServerRecord(id, req.auth!.workspaceId);

    recordAudit({
      workspaceId: req.auth!.workspaceId,
      actorId: req.auth!.userId,
      action: 'mcp_server.added',
      targetType: 'mcp_server',
      targetId: id,
      metadata: { name: name.trim(), transport: cleanTransport, toolsCount: synced?.tools.length ?? 0 },
    });

    res.status(201).json({
      server: synced,
    });
  });

  app.post('/api/mcp-servers/:id/sync', requireAuth('workspace:manage_config'), async (req, res) => {
    const synced = await syncMcpServerRecord(req.params.id, req.auth!.workspaceId);
    if (!synced) {
      res.status(404).json({ error: 'MCP server not found.' });
      return;
    }
    recordAudit({
      workspaceId: req.auth!.workspaceId,
      actorId: req.auth!.userId,
      action: 'mcp_server.synced',
      targetType: 'mcp_server',
      targetId: synced.id,
      metadata: { status: synced.status, toolsCount: synced.tools.length },
    });
    res.json({ server: synced });
  });

  app.delete('/api/mcp-servers/:id', requireAuth('workspace:manage_config'), (req, res) => {
    const info = db
      .prepare('DELETE FROM mcp_servers WHERE id = ? AND workspace_id = ?')
      .run(req.params.id, req.auth!.workspaceId);
    if (info.changes === 0) {
      res.status(404).json({ error: 'MCP server not found.' });
      return;
    }
    res.json({ ok: true });
  });

  // ==========================================
  // 6C. 1-CLICK SAAS OAUTH CONNECTORS & MANAGED CLOUD DBs
  // ==========================================
  app.get('/api/saas-connectors', requireAuth(), (req, res) => {
    res.json({
      connectors: listWorkspaceSaasConnectors(req.auth!.workspaceId),
      providers: getSaasProvidersReadiness(req),
      neonEnvConfigured: Boolean(process.env.NEON_API_KEY?.trim()),
    });
  });

  app.get('/api/oauth/:provider/url', requireAuth('connections:use_personal'), (req, res) => {
    const result = createOAuthAuthorizationStart({
      provider: req.params.provider,
      workspaceId: req.auth!.workspaceId,
      userId: req.auth!.userId,
      requestOrigin: getRequestOrigin(req),
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ url: result.url, redirectUri: result.redirectUri });
  });

  app.get(['/api/oauth/:provider/callback', '/api/oauth/:provider/callback/'], async (req, res) => {
    const result = await handleOAuthCallbackExchange({
      provider: req.params.provider,
      code: typeof req.query.code === 'string' ? req.query.code : undefined,
      state: typeof req.query.state === 'string' ? req.query.state : undefined,
      error: typeof req.query.error === 'string' ? req.query.error : undefined,
      errorDescription: typeof req.query.error_description === 'string' ? req.query.error_description : undefined,
    });
    res
      .status(result.ok ? 200 : 400)
      .setHeader('Content-Type', 'text/html; charset=utf-8')
      .send(
        renderOAuthPopupHtml({
          ok: result.ok,
          provider: req.params.provider,
          targetOrigin: resolveAuthPublicOrigin(req),
          accountLabel: result.ok ? result.accountLabel : undefined,
          error: result.ok ? undefined : result.error,
        })
      );
  });

  app.post('/api/saas-connectors/neon', requireAuth('connections:manage_shared'), async (req, res) => {
    const { apiKey, label } = (req.body || {}) as { apiKey?: string; label?: string };
    const cleanKey = String(apiKey || '').trim();
    if (!cleanKey) {
      res.status(400).json({ error: 'Neon API Key is required.' });
      return;
    }
    try {
      const checkResp = await fetch('https://console.neon.tech/api/v2/projects?limit=1', {
        headers: {
          Authorization: `Bearer ${cleanKey}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(10000),
      });
      if (!checkResp.ok) {
        res.status(400).json({ error: `Neon API key rejected (HTTP ${checkResp.status}).` });
        return;
      }
      const connector = upsertSaasConnector({
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        provider: 'neon',
        accountLabel: label?.trim() || 'Neon Cloud Account',
        scope: 'projects:create databases:write',
        accessToken: cleanKey,
      });
      res.status(201).json({ connector });
    } catch (err) {
      res.status(400).json({ error: redactSecrets(err instanceof Error ? err.message : 'Unable to verify Neon API key.', [cleanKey]) });
    }
  });

  app.delete('/api/saas-connectors/:provider', requireAuth('connections:manage_shared'), (req, res) => {
    disconnectSaasConnector(req.auth!.workspaceId, req.params.provider, req.auth!.userId);
    res.json({ ok: true });
  });

  app.get('/api/connectors/github/repos', requireAuth(), async (req, res) => {
    try {
      const repos = await listConnectedGitHubRepos(req.auth!.workspaceId);
      res.json({ repos });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to list GitHub repositories.' });
    }
  });

  app.post('/api/projects/:id/provision-db', requireAuth('projects:edit'), async (req, res) => {
    const project = db
      .prepare('SELECT id, name FROM projects WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as { id: string; name: string } | undefined;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const { provider, region, organizationId } = (req.body || {}) as {
      provider?: 'neon' | 'supabase';
      region?: string;
      organizationId?: string;
    };
    const chosen = provider === 'supabase' ? 'supabase' : 'neon';
    try {
      const provisioned = await provisionManagedCloudPostgres({
        provider: chosen,
        projectId: project.id,
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        projectName: project.name,
        region,
        organizationId,
      });
      res.status(201).json(provisioned);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Database provisioning failed.' });
    }
  });

  // ==========================================
  // 7. PROJECTS, FILES, REVISIONS, GIT, CHECKPOINTS, EXPORT
  // ==========================================
  app.get('/api/runs/recent', requireAuth(), (req, res) => {
    const runs = db
      .prepare(`
        SELECT r.id, r.project_id, r.status, r.mode, r.error_category, r.error_message, r.created_at, r.updated_at, p.name AS project_name
        FROM runs r
        JOIN projects p ON r.project_id = p.id
        WHERE p.workspace_id = ?
        ORDER BY r.updated_at DESC
        LIMIT 40
      `)
      .all(req.auth!.workspaceId);
    res.json({ runs });
  });

  function sanitizeTemplateFilesInput(
    rawFiles: unknown
  ): Array<{ path: string; content: string }> {
    if (!Array.isArray(rawFiles)) return [];
    const out: Array<{ path: string; content: string }> = [];
    const seen = new Set<string>();
    for (const item of rawFiles) {
      if (!item || typeof item !== 'object') continue;
      const rawPath = String((item as { path?: unknown }).path ?? '')
        .trim()
        .replace(/\\/g, '/')
        .replace(/^\/+/, '');
      const content = (item as { content?: unknown }).content;
      if (!rawPath || typeof content !== 'string') continue;
      if (
        rawPath.includes('..') ||
        rawPath.startsWith('node_modules/') ||
        rawPath.includes('/node_modules/') ||
        rawPath.startsWith('.git/') ||
        rawPath.includes('/.git/') ||
        Buffer.byteLength(content, 'utf8') > 512 * 1024
      ) {
        continue;
      }
      if (seen.has(rawPath)) continue;
      seen.add(rawPath);
      out.push({ path: rawPath, content });
      if (out.length >= 40) break;
    }
    return out;
  }

  function normalizeTemplateCategoryInput(raw: unknown): TemplateCategory {
    const val = String(raw || '').trim().toLowerCase();
    if (val === 'saas' || val === 'ecommerce' || val === 'landing' || val === 'mobile' || val === 'ai' || val === 'saved') {
      return val;
    }
    return 'saved';
  }

  function serializeWorkspaceTemplateRow(row: {
    id: string;
    name: string;
    tagline: string;
    category: string;
    stack_profile_id: string;
    features_json: string;
    files_json: string;
    source_project_id: string | null;
    created_at: string;
  }): StarterTemplateMeta {
    return {
      id: row.id,
      name: row.name,
      tagline: row.tagline,
      category: normalizeTemplateCategoryInput(row.category),
      stackProfileId: row.stack_profile_id || 'node-typescript',
      features: safeJsonParse<string[]>(row.features_json, []).slice(0, 4),
      files: safeJsonParse<Array<{ path: string; content: string }>>(row.files_json, []),
      sourceProjectId: row.source_project_id,
      createdAt: row.created_at,
      isCustom: true,
    };
  }

  app.get('/api/templates', requireAuth(), (req, res) => {
    const rows = db
      .prepare(
        `SELECT id, name, tagline, category, stack_profile_id, features_json, files_json, source_project_id, created_at
         FROM workspace_templates
         WHERE workspace_id = ?
         ORDER BY updated_at DESC
         LIMIT 50`
      )
      .all(req.auth!.workspaceId) as Array<{
      id: string;
      name: string;
      tagline: string;
      category: string;
      stack_profile_id: string;
      features_json: string;
      files_json: string;
      source_project_id: string | null;
      created_at: string;
    }>;

    res.json({
      builtIn: PROJECT_STARTER_TEMPLATES,
      custom: rows.map(serializeWorkspaceTemplateRow),
    });
  });

  app.post('/api/templates', requireAuth('projects:create'), (req, res) => {
    const body = (req.body || {}) as {
      projectId?: string;
      name?: string;
      tagline?: string;
      category?: string;
      stackProfileId?: string;
      features?: string[];
      files?: Array<{ path: string; content: string }>;
    };

    let sourceProjectId: string | null = null;
    let templateName = String(body.name || '').trim();
    let templateTagline = String(body.tagline || '').trim();
    let stackProfileId = String(body.stackProfileId || '').trim() || 'node-typescript';
    let files = sanitizeTemplateFilesInput(body.files);

    if (body.projectId?.trim()) {
      const proj = db
        .prepare(
          'SELECT id, workspace_id, name, goal, stack_profile_id, active_revision_id FROM projects WHERE id = ? AND workspace_id = ?'
        )
        .get(body.projectId.trim(), req.auth!.workspaceId) as
        | {
            id: string;
            workspace_id: string;
            name: string;
            goal: string;
            stack_profile_id: string;
            active_revision_id: string | null;
          }
        | undefined;
      if (!proj) {
        res.status(404).json({ error: 'Project not found.' });
        return;
      }
      sourceProjectId = proj.id;
      if (!templateName) templateName = `${proj.name} Template`;
      if (!templateTagline) templateTagline = proj.goal;
      stackProfileId = proj.stack_profile_id || stackProfileId;
      if (files.length === 0 && proj.active_revision_id) {
        files = sanitizeTemplateFilesInput(
          getRevisionFiles(proj.active_revision_id)
            .filter((f) => !f.isBinary && f.sizeBytes <= 512 * 1024)
            .map((f) => ({ path: f.path, content: f.content }))
        );
      }
    }

    if (!templateName || !templateTagline) {
      res.status(400).json({ error: 'Template name and tagline are required.' });
      return;
    }
    if (files.length === 0) {
      res.status(400).json({ error: 'Template requires at least one valid file.' });
      return;
    }

    const cleanFeatures = (Array.isArray(body.features) ? body.features : [])
      .map((f) => String(f || '').trim())
      .filter(Boolean)
      .slice(0, 4);
    const features =
      cleanFeatures.length > 0
        ? cleanFeatures
        : ['Saved Template', `${files.length} files`, 'Full Source'];
    const category = normalizeTemplateCategoryInput(body.category || 'saved');
    const id = newId('tpl');
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO workspace_templates (
        id, workspace_id, name, tagline, category, stack_profile_id, features_json, files_json, source_project_id, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      req.auth!.workspaceId,
      templateName.slice(0, 80),
      templateTagline.slice(0, 240),
      category,
      stackProfileId,
      JSON.stringify(features),
      JSON.stringify(files),
      sourceProjectId,
      req.auth!.userId,
      now,
      now
    );

    recordAudit({
      workspaceId: req.auth!.workspaceId,
      actorId: req.auth!.userId,
      action: 'template.created',
      targetType: 'template',
      targetId: id,
    });

    res.status(201).json({
      template: {
        id,
        name: templateName.slice(0, 80),
        tagline: templateTagline.slice(0, 240),
        category,
        stackProfileId,
        features,
        files,
        sourceProjectId,
        createdAt: now,
        isCustom: true,
      },
    });
  });

  app.post('/api/templates/generate', requireAuth('projects:create'), async (req, res) => {
    const body = (req.body || {}) as {
      prompt?: string;
      category?: string;
      allowSimplifiedTemplate?: boolean;
      priorTechnicalAttempts?: number;
    };
    const prompt = String(body.prompt || '').trim();
    if (prompt.length < 5) {
      res.status(400).json({ error: 'Describe the template you want to generate (at least 5 characters).' });
      return;
    }

    const priorAttempts = Math.max(0, Math.min(10, Number(body.priorTechnicalAttempts || 0) || 0));
    const aiAnalysis = await analyzePromptWithSystemAi({
      workspaceId: req.auth!.workspaceId,
      userId: req.auth!.userId,
      prompt,
      experienceMode: req.auth!.experienceMode,
      priorTechnicalAttempts: priorAttempts,
    });
    if (aiAnalysis.verdict === 'advanced_app_blocked') {
      res.status(422).json({
        error: aiAnalysis.reason,
        requiresModeChoice: true,
        verdict: aiAnalysis.verdict,
        detectedSignals: aiAnalysis.detectedSignals,
        simplifiedPromptHint: aiAnalysis.simplifiedPromptHint,
      });
      return;
    }
    if (aiAnalysis.verdict === 'borderline_confirm' && !body.allowSimplifiedTemplate) {
      res.status(409).json({
        error: aiAnalysis.reason,
        requiresModeChoice: true,
        verdict: aiAnalysis.verdict,
        detectedSignals: aiAnalysis.detectedSignals,
        simplifiedPromptHint: aiAnalysis.simplifiedPromptHint,
      });
      return;
    }

    const discoveryRules = getConfigSection<ModelDiscoveryRules>('modelDiscoveryRules', req.auth!.workspaceId);
    const orchConfig = getConfigSection<OrchestrationConfig>('orchestration', req.auth!.workspaceId);
    const weights = getConfigSection<Record<string, RecommendationSelectorConfig>>('recommendationWeights', req.auth!.workspaceId);
    const codingSelector = weights?.coding ?? Object.values(weights || {})[0];

    const modelRows = db
      .prepare(`
        SELECT mc.*, pc.provider_id, pc.label AS connection_label
        FROM model_catalog mc
        JOIN provider_connections pc ON mc.connection_id = pc.id
        WHERE pc.workspace_id = ? AND pc.status = 'active' AND mc.available = 1
          AND (pc.share_scope = 'workspace' OR pc.owner_id = ?)
      `)
      .all(req.auth!.workspaceId, req.auth!.userId) as Array<Record<string, unknown>>;

    const eligible = modelRows
      .filter((r) =>
        isModelEligibleForAgentCatalog(
          String(r.provider_id),
          String(r.provider_model_id),
          String(r.description || ''),
          discoveryRules
        )
      )
      .map((r) => {
        const entry: ModelCatalogEntry = {
          routeId: String(r.route_id),
          connectionId: String(r.connection_id),
          connectionLabel: String(r.connection_label),
          providerId: String(r.provider_id),
          providerModelId: String(r.provider_model_id),
          displayName: String(r.display_name),
          developer: String(r.developer || r.provider_id),
          description: String(r.description || ''),
          contextLength: r.context_length !== null && r.context_length !== undefined ? Number(r.context_length) : null,
          inputPricePerM: r.input_price_per_m !== null && r.input_price_per_m !== undefined ? String(r.input_price_per_m) : null,
          outputPricePerM: r.output_price_per_m !== null && r.output_price_per_m !== undefined ? String(r.output_price_per_m) : null,
          pricingCategory: (String(r.pricing_category || 'unknown') as ModelCatalogEntry['pricingCategory']),
          additionalFees: safeJsonParse(String(r.additional_fees_json || '{}'), {}),
          capabilities: safeJsonParse(String(r.capabilities_json || '{}'), {
            tools: false,
            structuredOutput: false,
            reasoning: false,
            vision: false,
            streaming: true,
          }),
          observedLatencyMs:
            r.observed_latency_ms !== null && r.observed_latency_ms !== undefined ? Number(r.observed_latency_ms) : null,
          available: true,
          fetchedAt: String(r.fetched_at || ''),
          rawMeta: safeJsonParse(String(r.raw_meta_json || '{}'), {}),
        };
        const codingScore = codingSelector ? scoreModelForSelector(entry, 'coding', codingSelector).score : 50;
        const litePenalty = /lite|mini|nano|8b/i.test(entry.providerModelId) ? -18 : 0;
        const structuredBonus = entry.capabilities.structuredOutput ? 12 : 0;
        return {
          routeId: entry.routeId,
          rankScore: codingScore + litePenalty + structuredBonus,
          prefRank: getModelPreferenceRank(entry.providerId, entry.providerModelId, discoveryRules),
        };
      })
      .sort((a, b) => (b.rankScore !== a.rankScore ? b.rankScore - a.rankScore : a.prefRank - b.prefRank));

    const systemRoute = resolveSystemAiRoute(req.auth!.workspaceId, req.auth!.userId);
    const targetRouteId = eligible[0]?.routeId || systemRoute?.routeId || '';
    if (!targetRouteId) {
      res.status(400).json({ error: 'Connect an AI provider key in Integrations to generate custom templates.' });
      return;
    }

    const requestedCategory = body.category ? normalizeTemplateCategoryInput(body.category) : null;
    const effectivePrompt =
      aiAnalysis.verdict === 'borderline_confirm' && body.allowSimplifiedTemplate
        ? `${prompt}\n\nIMPORTANT SCOPE CONSTRAINT: Build this strictly as a starter demo template with realistic sample data—do NOT build complex multi-role auth, external API integrations, or production workflows.`
        : prompt;

    const sysPrompt = [
      'You are a principal product designer and full-stack software engineer.',
      'Generate a complete, runnable starter application with pre-seeded demo data, working interactive UI, clean backend persistence, and automated tests.',
      'MANDATORY DESIGN & COMPLETENESS CHECKLIST (every requirement is verified before saving):',
      '1. public/index.html MUST look like a real bespoke product—NEVER bare text boxes or blank placeholders. Include a rich inline `<style>` with cohesive CSS design tokens (`--bg`, `--surface`, `--ink`, `--muted`, `--accent`, `--border`), crisp font-family stack, sticky navigation bar, refined editorial hero section with primary CTA, highlights/schedule/stats strip, responsive card grid (minimum 3 rich domain sections), interactive filter/search controls, AND working create/remove modal or form.',
      '2. Pre-render initial realistic sample cards/items directly in the DOM OR initialize from inline default sample data before hydrating asynchronously from `fetch("api/...")` so first paint and miniature preview cards ALWAYS show rich populated domain content (e.g., for a church site: Sunday service times, featured sermons with speaker/series cards, upcoming community events, staff/ministry highlights).',
      '3. Interactive workflows MUST work cleanly down to 390px mobile viewports with zero horizontal overflow.',
      '4. server.js MUST use `node:http` and `node:sqlite` (`DatabaseSync`) with explicit `CREATE TABLE IF NOT EXISTS ...` statements AND `INSERT INTO ...` statements seeding at least 4 realistic domain records per table, plus `/api/health`, full REST CRUD API endpoints returning clean JSON objects/arrays, input validation, and static serving of `public/`.',
      '5. Include `package.json` (zero external npm dependencies so instant browser sandbox previews run cleanly offline; `"scripts": { "start": "node server.js", "test": "node --test server.test.js" }`), `server.test.js` (at least 2 `node:test` tests verifying seeded GET routes + POST persistence), and `README.md`.',
      '6. Never use localStorage/sessionStorage or inline secrets.',
    ].join('\n');

    const responseSchema = {
      type: 'object',
      properties: {
        name: { type: 'string' },
        tagline: { type: 'string' },
        category: { type: 'string', enum: ['ecommerce', 'landing', 'ai', 'saas', 'mobile'] },
        features: { type: 'array', items: { type: 'string' } },
        files: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string' },
              content: { type: 'string' },
            },
            required: ['path', 'content'],
          },
        },
      },
      required: ['name', 'tagline', 'category', 'features', 'files'],
    };

    const userPromptContent = `Create a starter template for:\n${effectivePrompt.slice(0, 2000)}${requestedCategory && requestedCategory !== 'saved' ? `\nPreferred category: ${requestedCategory}` : ''}`;

    try {
      let parsed: {
        name?: string;
        tagline?: string;
        category?: string;
        features?: string[];
        files?: Array<{ path: string; content: string }>;
      } = {};
      let files: Array<{ path: string; content: string }> = [];
      let validation = { ok: false, reasons: ['No response generated yet.'], tableCount: 0 };

      for (let attempt = 0; attempt < 2; attempt++) {
        const turnMessages: Array<{ role: 'user' | 'assistant'; content: string }> = [
          { role: 'user', content: userPromptContent },
        ];
        if (attempt === 1) {
          turnMessages.push({
            role: 'assistant',
            content: JSON.stringify(parsed).slice(0, 4000),
          });
          turnMessages.push({
            role: 'user',
            content: `Your previous template output failed automated verification:\n- ${validation.reasons.join('\n- ')}\nRegenerate the complete template JSON fixing every defect: full styled UI with populated domain cards in public/index.html, complete server.js with CREATE TABLE IF NOT EXISTS + INSERT INTO sample rows, and server.test.js.`,
          });
        }

        const result = await invokeModelTurn({
          routeId: targetRouteId,
          systemPrompt: sysPrompt,
          messages: turnMessages,
          jsonSchema: responseSchema,
          workspaceId: req.auth!.workspaceId,
          timeoutMs: 60000,
          allowFallback: orchConfig?.enableModelFallback !== false,
          maxRetries: 1,
          retryBaseDelayMs: 800,
        });

        parsed = JSON.parse(result.text.trim()) as typeof parsed;
        files = sanitizeTemplateFilesInput(parsed.files);
        validation = validateGeneratedTemplateFiles(files);
        if (validation.ok) break;
      }

      if (!validation.ok || files.length === 0) {
        res.status(502).json({
          error: `Generated template failed quality checks (${validation.reasons.join(' ')}). Try refining the prompt or switching to Build mode.`,
        });
        return;
      }

      const name = String(parsed.name || deriveProjectTitleFromPrompt(prompt)).trim().slice(0, 80) || 'AI Starter App';
      const tagline = String(parsed.tagline || prompt).trim().slice(0, 240);
      const category = normalizeTemplateCategoryInput(requestedCategory || parsed.category || 'saved');
      const features = (Array.isArray(parsed.features) ? parsed.features : [])
        .map((f) => String(f || '').trim())
        .filter(Boolean)
        .slice(0, 3);
      const id = newId('tpl');
      const now = new Date().toISOString();

      db.prepare(`
        INSERT INTO workspace_templates (
          id, workspace_id, name, tagline, category, stack_profile_id, features_json, files_json, source_project_id, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'node-typescript', ?, ?, NULL, ?, ?, ?)
      `).run(
        id,
        req.auth!.workspaceId,
        name,
        tagline,
        category,
        JSON.stringify(features.length > 0 ? features : ['AI Generated', 'SQLite Storage', 'Full Source']),
        JSON.stringify(files),
        req.auth!.userId,
        now,
        now
      );

      recordAudit({
        workspaceId: req.auth!.workspaceId,
        actorId: req.auth!.userId,
        action: 'template.generated',
        targetType: 'template',
        targetId: id,
      });

      res.status(201).json({
        template: {
          id,
          name,
          tagline,
          category,
          stackProfileId: 'node-typescript',
          features: features.length > 0 ? features : ['AI Generated', 'SQLite Storage', 'Full Source'],
          files,
          sourceProjectId: null,
          createdAt: now,
          isCustom: true,
        },
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to generate custom template right now.',
      });
    }
  });

  app.delete('/api/templates/:id', requireAuth('projects:create'), (req, res) => {
    const info = db
      .prepare('DELETE FROM workspace_templates WHERE id = ? AND workspace_id = ?')
      .run(req.params.id, req.auth!.workspaceId);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Custom template not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/projects', requireAuth(), (req, res) => {
    const projects = db
      .prepare('SELECT * FROM projects WHERE workspace_id = ? ORDER BY updated_at DESC')
      .all(req.auth!.workspaceId) as Array<Record<string, unknown>>;

    const profiles = getConfigSection<RuntimeProfile[]>('runtimeProfiles', req.auth!.workspaceId);
    res.json({ projects, runtimeProfiles: profiles });
  });

  app.post('/api/projects', requireAuth('projects:create'), (req, res) => {
    const {
      name,
      goal,
      acceptanceCriteria,
      sourceType,
      repoUrl,
      stackProfileId,
      instructions,
      permissionMode,
      budget,
      initialFiles,
      templateId,
      customTemplateId,
    } = req.body as {
      name?: string;
      goal?: string;
      acceptanceCriteria?: string;
      sourceType?: string;
      repoUrl?: string;
      stackProfileId?: string;
      instructions?: string;
      permissionMode?: PermissionMode;
      budget?: Record<string, number>;
      initialFiles?: Array<{ path: string; content: string }>;
      templateId?: string;
      customTemplateId?: string;
    };

    if (!name?.trim() || !goal?.trim()) {
      res.status(400).json({ error: 'Project name and goal are required.' });
      return;
    }

    const projectId = newId('prj');
    const now = new Date().toISOString();
    const useBuiltInTemplate = !(initialFiles && initialFiles.length > 0) && isNonBlankTemplateId(templateId);
    const customLookupId =
      !(initialFiles && initialFiles.length > 0) && !useBuiltInTemplate
        ? String(customTemplateId || (templateId && templateId !== 'blank' ? templateId : '')).trim()
        : '';
    const customTemplateRow = customLookupId
      ? (db
          .prepare('SELECT files_json, stack_profile_id FROM workspace_templates WHERE id = ? AND workspace_id = ?')
          .get(customLookupId, req.auth!.workspaceId) as
          | { files_json: string; stack_profile_id: string }
          | undefined)
      : undefined;
    const customFiles = customTemplateRow
      ? sanitizeTemplateFilesInput(safeJsonParse<Array<{ path: string; content: string }>>(customTemplateRow.files_json, []))
      : [];

    const files =
      initialFiles && initialFiles.length > 0
        ? initialFiles
        : customFiles.length > 0
        ? customFiles
        : useBuiltInTemplate
        ? buildStarterTemplateFiles(templateId!, name.trim(), goal.trim())
        : [
            {
              path: 'README.md',
              content: `# ${name.trim()}\n\n${goal.trim()}\n`,
            },
          ];

    const detectedStack =
      stackProfileId ||
      customTemplateRow?.stack_profile_id ||
      (useBuiltInTemplate ? getStarterTemplateMeta(templateId).stackProfileId : detectProjectStack(files, req.auth!.workspaceId));

    db.prepare(`
      INSERT INTO projects (
        id, workspace_id, name, goal, acceptance_criteria, source_type, repo_url, default_branch,
        stack_profile_id, instructions, permission_mode, budget_json, memory_scope,
        created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'main', ?, ?, ?, ?, 'project_persistent', ?, ?, ?)
    `).run(
      projectId,
      req.auth!.workspaceId,
      name.trim(),
      goal.trim(),
      acceptanceCriteria || '',
      sourceType || 'idea',
      repoUrl || '',
      detectedStack,
      instructions || '',
      permissionMode || 'bounded_auto',
      JSON.stringify(budget || {}),
      req.auth!.userId,
      now,
      now
    );

    const rev = createRevisionFromFiles({
      projectId,
      parentRevisionId: null,
      branchName: 'main',
      authorType: 'user',
      authorId: req.auth!.userId,
      summary: 'Initial project baseline snapshot',
      files,
    });

    db.prepare('UPDATE projects SET active_revision_id = ? WHERE id = ?').run(rev.revisionId, projectId);
    syncGitRepoForProject(projectId, rev.revisionId, 'Initial baseline snapshot', req.auth!.name);

    // Store project goal as authoritative pinned requirement in project memory
    db.prepare(`
      INSERT INTO memory_items (id, workspace_id, project_id, scope, type, title, content, source_type, source_ref, source_revision_id, confidence, verified, pinned, created_by, created_at, updated_at)
      VALUES (?, ?, ?, 'project_persistent', 'requirement', 'Project Goal', ?, 'user', 'project_setup', ?, 1.0, 1, 1, ?, ?, ?)
    `).run(newId('mem'), req.auth!.workspaceId, projectId, goal.trim(), rev.revisionId, req.auth!.userId, now, now);

    recordAudit({
      workspaceId: req.auth!.workspaceId,
      actorId: req.auth!.userId,
      action: 'project.created',
      targetType: 'project',
      targetId: projectId,
    });

    res.status(201).json({ id: projectId, activeRevisionId: rev.revisionId, stackProfileId: detectedStack });
  });

  // ==========================================
  // 5b. QUICK CHAT (NO PROJECT REQUIRED) & ZERO-FRICTION QUICK START
  // ==========================================
  app.get('/api/chats', requireAuth(), (req, res) => {
    const chats = db
      .prepare('SELECT id, title, model_route_id, created_at, updated_at FROM workspace_chats WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT 30')
      .all(req.auth!.workspaceId) as Array<{
        id: string;
        title: string;
        model_route_id: string | null;
        created_at: string;
        updated_at: string;
      }>;
    res.json({ chats });
  });

  app.get('/api/chats/:id', requireAuth(), (req, res) => {
    const chat = db
      .prepare('SELECT id, title, model_route_id, created_at, updated_at FROM workspace_chats WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as
      | { id: string; title: string; model_route_id: string | null; created_at: string; updated_at: string }
      | undefined;
    if (!chat) {
      res.status(404).json({ error: 'Chat not found.' });
      return;
    }
    const messages = db
      .prepare('SELECT id, role, content, model_id, created_at FROM workspace_chat_messages WHERE chat_id = ? ORDER BY created_at ASC')
      .all(chat.id) as Array<{ id: string; role: 'user' | 'assistant'; content: string; model_id: string | null; created_at: string }>;
    res.json({ chat, messages });
  });

  app.delete('/api/chats/:id', requireAuth(), (req, res) => {
    const info = db
      .prepare('DELETE FROM workspace_chats WHERE id = ? AND workspace_id = ?')
      .run(req.params.id, req.auth!.workspaceId);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Chat not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/chats/stream', requireAuth(), async (req, res) => {
    const { chatId, message, routeId, teamId, attachments: rawAttachments } = (req.body || {}) as {
      chatId?: string;
      message?: string;
      routeId?: string;
      teamId?: string;
      attachments?: unknown;
    };

    const attCheck = validateImageAttachments(rawAttachments);
    if (!attCheck.ok) {
      res.status(400).json({ error: attCheck.error });
      return;
    }
    const attachments = attCheck.attachments;
    const trimmed = (message?.trim() || '') || (attachments.length > 0 ? 'Analyze the attached image(s) and help me build or explain it.' : '');
    if (!trimmed) {
      res.status(400).json({ error: 'Message or image attachment is required.' });
      return;
    }

    const discoveryRules = getConfigSection<ModelDiscoveryRules>('modelDiscoveryRules', req.auth!.workspaceId);
    let targetRouteId = '';

    if (routeId) {
      const explicit = db
        .prepare(`
          SELECT mc.route_id, mc.provider_model_id, mc.description, pc.provider_id
          FROM model_catalog mc
          JOIN provider_connections pc ON mc.connection_id = pc.id
          WHERE mc.route_id = ? AND pc.workspace_id = ? AND pc.status = 'active' AND mc.available = 1
            AND (pc.share_scope = 'workspace' OR pc.owner_id = ?)
        `)
        .get(routeId, req.auth!.workspaceId, req.auth!.userId) as
        | { route_id: string; provider_model_id: string; description: string; provider_id: string }
        | undefined;
      if (explicit) targetRouteId = explicit.route_id;
    }

    if (!targetRouteId && teamId) {
      const coordRow = db
        .prepare(`
          SELECT ta.model_route_id, mc.provider_model_id, mc.description, pc.provider_id
          FROM team_agents ta
          JOIN teams t ON ta.team_id = t.id
          JOIN model_catalog mc ON ta.model_route_id = mc.route_id
          JOIN provider_connections pc ON mc.connection_id = pc.id
          WHERE t.id = ? AND t.workspace_id = ? AND mc.available = 1 AND pc.status = 'active'
          ORDER BY ta.is_coordinator DESC, ta.order_index ASC
          LIMIT 1
        `)
        .get(teamId, req.auth!.workspaceId) as
        | { model_route_id: string; provider_model_id: string; description: string; provider_id: string }
        | undefined;
      if (
        coordRow &&
        isModelEligibleForAgentCatalog(coordRow.provider_id, coordRow.provider_model_id, coordRow.description || '', discoveryRules)
      ) {
        targetRouteId = coordRow.model_route_id;
      }
    }

    if (!targetRouteId) {
      const rows = db
        .prepare(`
          SELECT mc.route_id, mc.provider_model_id, mc.description, pc.provider_id
          FROM model_catalog mc
          JOIN provider_connections pc ON mc.connection_id = pc.id
          WHERE pc.workspace_id = ? AND pc.status = 'active' AND mc.available = 1
            AND (pc.share_scope = 'workspace' OR pc.owner_id = ?)
        `)
        .all(req.auth!.workspaceId, req.auth!.userId) as Array<{
        route_id: string;
        provider_model_id: string;
        description: string;
        provider_id: string;
      }>;
      const eligible = rows
        .filter((r) => isModelEligibleForAgentCatalog(r.provider_id, r.provider_model_id, r.description || '', discoveryRules))
        .sort(
          (a, b) =>
            getModelPreferenceRank(a.provider_id, a.provider_model_id, discoveryRules) -
            getModelPreferenceRank(b.provider_id, b.provider_model_id, discoveryRules)
        );
      targetRouteId = eligible[0]?.route_id || '';
    }

    if (!targetRouteId) {
      res.status(400).json({ error: 'Connect an AI provider key in Connections to start chatting.' });
      return;
    }

    const now = new Date().toISOString();
    let chat = chatId
      ? (db
          .prepare('SELECT id, title, model_route_id, created_at, updated_at FROM workspace_chats WHERE id = ? AND workspace_id = ?')
          .get(chatId, req.auth!.workspaceId) as
          | { id: string; title: string; model_route_id: string | null; created_at: string; updated_at: string }
          | undefined)
      : undefined;

    if (!chat) {
      const newChatId = newId('chat');
      const title = deriveChatTitleFromPrompt(trimmed);
      db.prepare(`
        INSERT INTO workspace_chats (id, workspace_id, title, model_route_id, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(newChatId, req.auth!.workspaceId, title, targetRouteId, req.auth!.userId, now, now);
      chat = { id: newChatId, title, model_route_id: targetRouteId, created_at: now, updated_at: now };
    } else if (routeId && chat.model_route_id !== targetRouteId) {
      db.prepare('UPDATE workspace_chats SET model_route_id = ?, updated_at = ? WHERE id = ?').run(targetRouteId, now, chat.id);
      chat.model_route_id = targetRouteId;
    }

    const userMsgId = newId('wmsg');
    const safeUserContent = redactSecrets(trimmed);
    db.prepare(`
      INSERT INTO workspace_chat_messages (id, chat_id, role, content, model_id, created_at)
      VALUES (?, ?, 'user', ?, NULL, ?)
    `).run(userMsgId, chat.id, safeUserContent, now);
    const userMessage = { id: userMsgId, role: 'user' as const, content: safeUserContent, model_id: null, created_at: now };

    const historyRows = db
      .prepare('SELECT role, content FROM workspace_chat_messages WHERE chat_id = ? AND id != ? ORDER BY created_at DESC LIMIT 16')
      .all(chat.id, userMsgId) as Array<{ role: string; content: string }>;

    const orchConfig = getConfigSection<OrchestrationConfig>('orchestration', req.auth!.workspaceId);
    const abortCtrl = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abortCtrl.abort();
    });

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const writeEvent = (event: string, data: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    writeEvent('user_message', { chat, userMessage });

    const routeMeta = db
      .prepare('SELECT provider_model_id FROM model_catalog WHERE route_id = ?')
      .get(targetRouteId) as { provider_model_id: string } | undefined;
    const brandCfg = getConfigSection<Record<string, string>>('branding', req.auth!.workspaceId);
    const systemPrompt = buildAssistantChatSystemPrompt({
      appName: brandCfg?.appName || 'Universal Agent Bridge',
      activeModelId: routeMeta?.provider_model_id,
    });

    const chatMessages = [
      ...historyRows
        .slice()
        .reverse()
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m) => ({
          role: (m.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
          content: m.content,
        })),
      {
        role: 'user' as const,
        content: trimmed,
        ...(attachments.length > 0 ? { attachments } : {}),
      },
    ];

    try {
      const result = await invokeModelTurn({
        routeId: targetRouteId,
        systemPrompt,
        messages: chatMessages,
        signal: abortCtrl.signal,
        timeoutMs: 25000,
        workspaceId: req.auth!.workspaceId,
        allowFallback: orchConfig?.enableModelFallback !== false,
        maxRetries: 1,
        retryBaseDelayMs: 600,
        onDelta: (delta) => writeEvent('delta', { delta }),
        onResetStream: () => writeEvent('reset', {}),
      });

      const assistantText = redactSecrets(result.text?.trim() || 'Ready to help! Ask anything or switch to Build whenever you want to create an app.');
      const assistantMsgId = newId('wmsg');
      const doneAt = new Date().toISOString();
      db.prepare(`
        INSERT INTO workspace_chat_messages (id, chat_id, role, content, model_id, created_at)
        VALUES (?, ?, 'assistant', ?, ?, ?)
      `).run(assistantMsgId, chat.id, assistantText, result.providerModelId, doneAt);
      const effectiveChatRouteId = result.resolvedRouteId || chat.model_route_id || targetRouteId;
      db.prepare('UPDATE workspace_chats SET model_route_id = ?, updated_at = ? WHERE id = ?').run(
        effectiveChatRouteId,
        doneAt,
        chat.id
      );

      const assistantMessage = {
        id: assistantMsgId,
        role: 'assistant' as const,
        content: assistantText,
        model_id: result.providerModelId,
        created_at: doneAt,
      };

      writeEvent('done', {
        chat: { ...chat, model_route_id: effectiveChatRouteId, updated_at: doneAt },
        userMessage,
        assistantMessage,
        usage: result.usage,
      });
      res.end();
    } catch (err) {
      if (abortCtrl.signal.aborted || res.writableEnded) return;
      writeEvent('error', {
        chat,
        error: err instanceof Error ? err.message : 'Unable to generate chat response.',
        userMessage,
      });
      res.end();
    }
  });

  app.post('/api/projects/quick-start', requireAuth('projects:create'), async (req, res) => {
    const { prompt, mode, teamId, chatId, maxConcurrency, executionDiscipline, continuousRunRecovery, attachments: rawAttachments } = (req.body || {}) as {
      prompt?: string;
      mode?: 'build' | 'plan';
      teamId?: string;
      chatId?: string;
      maxConcurrency?: number;
      executionDiscipline?: ExecutionDiscipline;
      continuousRunRecovery?: boolean;
      attachments?: unknown;
    };

    const attCheck = validateImageAttachments(rawAttachments);
    if (!attCheck.ok) {
      res.status(400).json({ error: attCheck.error });
      return;
    }
    const attachments = attCheck.attachments;

    let goalText = prompt?.trim() || '';
    let contextTranscript = '';
    if (chatId) {
      const chatRow = db
        .prepare('SELECT id, title FROM workspace_chats WHERE id = ? AND workspace_id = ?')
        .get(chatId, req.auth!.workspaceId) as { id: string; title: string } | undefined;
      if (chatRow) {
        const msgs = db
          .prepare('SELECT role, content FROM workspace_chat_messages WHERE chat_id = ? ORDER BY created_at ASC')
          .all(chatRow.id) as Array<{ role: string; content: string }>;
        if (msgs.length > 0) {
          goalText = resolvePromotedProjectGoal(goalText, msgs, chatRow.title);
          contextTranscript = msgs
            .slice(-10)
            .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
            .join('\n\n')
            .slice(0, 6000);
        } else if (!goalText) {
          goalText = chatRow.title;
        }
      }
    }

    if (!goalText && attachments.length > 0) {
      goalText = 'Build a responsive full-stack web application matching the attached design screenshot.';
    }

    if (!goalText) {
      res.status(400).json({ error: 'Prompt, chat history, or screenshot attachment is required to start a project.' });
      return;
    }

    const name = deriveProjectTitleFromPrompt(goalText);
    const projectId = newId('prj');
    const now = new Date().toISOString();
    const files = [
      {
        path: 'README.md',
        content: `# ${name}\n\n${goalText}\n`,
      },
    ];
    const detectedStack = detectProjectStack(files, req.auth!.workspaceId);
    const orchConfig = getConfigSection<OrchestrationConfig>('orchestration', req.auth!.workspaceId);
    const initialBudget = {
      maxSpendUsd: 2.5,
      executionDiscipline: normalizeExecutionDiscipline(executionDiscipline ?? orchConfig?.executionDiscipline),
      continuousRunRecovery: continuousRunRecovery ?? orchConfig?.continuousRunRecovery !== false,
    };

    db.prepare(`
      INSERT INTO projects (
        id, workspace_id, name, goal, acceptance_criteria, source_type, repo_url, default_branch,
        stack_profile_id, instructions, permission_mode, budget_json, memory_scope,
        created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, '', 'idea', '', 'main', ?, '', 'bounded_auto', ?, 'project_persistent', ?, ?, ?)
    `).run(
      projectId,
      req.auth!.workspaceId,
      name,
      goalText,
      detectedStack,
      JSON.stringify(initialBudget),
      req.auth!.userId,
      now,
      now
    );

    const rev = createRevisionFromFiles({
      projectId,
      parentRevisionId: null,
      branchName: 'main',
      authorType: 'user',
      authorId: req.auth!.userId,
      summary: 'Initial project baseline snapshot',
      files,
    });

    db.prepare('UPDATE projects SET active_revision_id = ? WHERE id = ?').run(rev.revisionId, projectId);
    syncGitRepoForProject(projectId, rev.revisionId, 'Initial baseline snapshot', req.auth!.name);

    db.prepare(`
      INSERT INTO memory_items (id, workspace_id, project_id, scope, type, title, content, source_type, source_ref, source_revision_id, confidence, verified, pinned, created_by, created_at, updated_at)
      VALUES (?, ?, ?, 'project_persistent', 'requirement', 'Project Goal', ?, 'user', 'quick_start', ?, 1.0, 1, 1, ?, ?, ?)
    `).run(newId('mem'), req.auth!.workspaceId, projectId, goalText, rev.revisionId, req.auth!.userId, now, now);

    if (contextTranscript) {
      db.prepare(`
        INSERT INTO memory_items (id, workspace_id, project_id, scope, type, title, content, source_type, source_ref, source_revision_id, confidence, verified, pinned, created_by, created_at, updated_at)
        VALUES (?, ?, ?, 'project_persistent', 'context', 'Initial Discussion Context', ?, 'user', 'quick_chat', ?, 0.9, 1, 0, ?, ?, ?)
      `).run(newId('mem'), req.auth!.workspaceId, projectId, contextTranscript, rev.revisionId, req.auth!.userId, now, now);
    }

    recordAudit({
      workspaceId: req.auth!.workspaceId,
      actorId: req.auth!.userId,
      action: 'project.created',
      targetType: 'project',
      targetId: projectId,
    });

    let runId: string | null = null;
    let runError: string | null = null;
    if (mode === 'build' || mode === 'plan') {
      const existingTeamId =
        teamId ||
        (
          db
            .prepare('SELECT id FROM teams WHERE workspace_id = ? ORDER BY confirmed_at DESC, updated_at DESC LIMIT 1')
            .get(req.auth!.workspaceId) as { id: string } | undefined
        )?.id;
      const resolvedTeamId = existingTeamId || syncAutoTeamForWorkspace(req.auth!.workspaceId)?.teamId;

      if (!resolvedTeamId) {
        runError = 'Connect an active AI provider key in Connections to assemble an agent team and start a build.';
      } else if (!hasCapability(req.auth!.capabilities, 'runs:dispatch')) {
        runError = 'Your workspace role does not have permission to dispatch agent runs.';
      } else {
        try {
          const started = await startOrchestrationRun({
            projectId,
            teamId: resolvedTeamId,
            prompt: contextTranscript ? `${goalText}\n\nPrior discussion context:\n${contextTranscript}` : goalText,
            displayPrompt: goalText,
            mode,
            permissionMode: mode === 'plan' ? 'plan_readonly' : 'bounded_auto',
            maxConcurrency: Math.min(12, Math.max(1, Number(maxConcurrency) || 4)),
            userId: req.auth!.userId,
            crossModelAdversarial: true,
            executionDiscipline: initialBudget.executionDiscipline,
            continuousRunRecovery: initialBudget.continuousRunRecovery,
            attachments,
          });
          runId = started.runId;
        } catch (err) {
          runError = err instanceof Error ? err.message : 'Unable to start build run.';
        }
      }

      if (runError) {
        insertProjectMessage({
          projectId,
          role: 'assistant',
          content: `Build could not start: ${runError}`,
          mode: 'build',
        });
      }
    }

    res.status(201).json({ id: projectId, name, runId, ...(runError ? { runError } : {}) });
  });

  app.get('/api/projects/:id', requireAuth(), (req, res) => {
    const project = db
      .prepare('SELECT * FROM projects WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as Record<string, unknown> | undefined;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const activeRevId = project.active_revision_id ? String(project.active_revision_id) : null;
    const files = activeRevId ? getRevisionFiles(activeRevId) : [];
    const revisions = db
      .prepare('SELECT id, parent_revision_id, branch_name, author_type, author_id, summary, content_digest, created_at FROM revisions WHERE project_id = ? ORDER BY created_at DESC LIMIT 40')
      .all(req.params.id);
    const checkpoints = db
      .prepare('SELECT * FROM checkpoints WHERE project_id = ? ORDER BY created_at DESC')
      .all(req.params.id);
    const runs = db
      .prepare('SELECT * FROM runs WHERE project_id = ? ORDER BY created_at DESC LIMIT 20')
      .all(req.params.id);
    const sandboxes = db
      .prepare('SELECT * FROM sandboxes WHERE project_id = ? ORDER BY created_at DESC LIMIT 20')
      .all(req.params.id);
    const executions = db
      .prepare('SELECT * FROM command_executions WHERE project_id = ? ORDER BY started_at DESC LIMIT 30')
      .all(req.params.id);
    const previews = db
      .prepare('SELECT id, project_id, run_id, sandbox_id, revision_id, service_name, target_port, readiness_status, status, expires_at, created_at FROM preview_sessions WHERE project_id = ? ORDER BY created_at DESC LIMIT 10')
      .all(req.params.id);
    const findings = db
      .prepare('SELECT * FROM findings WHERE project_id = ? ORDER BY created_at DESC LIMIT 40')
      .all(req.params.id);
    const gitLog = getGitLogForProject(req.params.id);
    const caps = probeRunnerCapabilities(req.auth!.workspaceId);
    const detectedLanguages = detectProjectLanguagesForWorkspace(files, req.auth!.workspaceId).map((rp) => {
      const st = caps.profileStatuses[rp.id] ?? { status: rp.verificationStatus, missingBinaries: [] };
      return {
        id: rp.id,
        name: rp.name,
        buildCommand: rp.buildCommand,
        testCommand: rp.testCommand,
        dirs: resolveProfileManifestDirs(files, rp),
        status: st.status,
        missingBinaries: st.missingBinaries,
      };
    });

    const messagesRows = db
      .prepare('SELECT id, project_id, role, content, mode, run_id, model_id, created_at FROM project_messages WHERE project_id = ? ORDER BY created_at ASC LIMIT 200')
      .all(req.params.id) as Array<{
      id: string;
      project_id: string;
      role: 'user' | 'assistant' | 'system';
      content: string;
      mode: 'chat' | 'build' | 'plan' | 'arena';
      run_id: string | null;
      model_id: string | null;
      created_at: string;
    }>;

    const messages = messagesRows.map((m) => ({
      id: m.id,
      projectId: m.project_id,
      role: m.role,
      content: m.content,
      mode: m.mode,
      runId: m.run_id,
      modelId: m.model_id,
      createdAt: m.created_at,
    }));

    const batchRows = db
      .prepare('SELECT * FROM arena_batches WHERE project_id = ? ORDER BY created_at DESC LIMIT 10')
      .all(req.params.id) as Array<Record<string, unknown>>;
    const arenaBatches: ArenaBatch[] = batchRows.map((b) => {
      const entryRows = db
        .prepare('SELECT * FROM arena_entries WHERE batch_id = ? ORDER BY rowid ASC')
        .all(String(b.id)) as Array<Record<string, unknown>>;
      const entries: ArenaEntry[] = entryRows.map((e) => ({
        id: String(e.id),
        batchId: String(e.batch_id),
        routeId: String(e.route_id),
        providerId: String(e.provider_id),
        providerModelId: String(e.provider_model_id),
        modelDisplayName: String(e.model_display_name),
        connectionLabel: String(e.connection_label),
        status: String(e.status) as ArenaEntry['status'],
        revisionId: e.revision_id ? String(e.revision_id) : null,
        summary: String(e.summary || ''),
        diffCount: Number(e.diff_count ?? 0),
        executionStatus: String(e.execution_status || 'not_performed') as ArenaEntry['executionStatus'],
        testsDiscovered: Number(e.tests_discovered ?? 0),
        testsPassed: Number(e.tests_passed ?? 0),
        testsFailed: Number(e.tests_failed ?? 0),
        latencyMs: e.latency_ms !== null && e.latency_ms !== undefined ? Number(e.latency_ms) : null,
        inputTokens: Number(e.input_tokens ?? 0),
        outputTokens: Number(e.output_tokens ?? 0),
        costUsd: Number(e.cost_usd ?? 0),
        errorMessage: e.error_message ? String(e.error_message) : null,
      }));
      return {
        id: String(b.id),
        projectId: String(b.project_id),
        prompt: String(b.prompt),
        status: String(b.status) as ArenaBatch['status'],
        winnerEntryId: b.winner_entry_id ? String(b.winner_entry_id) : null,
        createdAt: String(b.created_at),
        finishedAt: b.finished_at ? String(b.finished_at) : null,
        entries,
      };
    });

    const agentsMdFile = files.find((f) => f.path === 'AGENTS.md' && !f.isBinary);

    const buildRunsRow = db
      .prepare(`
        SELECT COUNT(*) as cnt FROM runs r
        WHERE r.project_id = ?
          AND (
            EXISTS (SELECT 1 FROM tasks t WHERE t.run_id = r.id)
            OR r.status IN ('running', 'waiting', 'failed', 'stopped_at_limit')
          )
      `)
      .get(req.params.id) as { cnt: number };

    const takeover = getProjectTakeoverState(req.params.id);

    res.json({
      project,
      files,
      revisions,
      checkpoints,
      runs,
      messages,
      arenaBatches,
      agentsMd: agentsMdFile ? agentsMdFile.content : '',
      buildRunsCount: Number(buildRunsRow?.cnt ?? 0),
      sandboxes,
      executions,
      previews,
      findings,
      gitLog,
      detectedLanguages,
      takeover,
    });
  });

  app.get('/api/projects/:id/instructions', requireAuth(), (req, res) => {
    const project = db
      .prepare('SELECT id, instructions, active_revision_id FROM projects WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as
      | { id: string; instructions: string; active_revision_id: string | null }
      | undefined;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const files = project.active_revision_id ? getRevisionFiles(project.active_revision_id) : [];
    const agentsMd = files.find((f) => f.path === 'AGENTS.md' && !f.isBinary)?.content ?? '';
    res.json({ instructions: project.instructions, agentsMd });
  });

  app.put('/api/projects/:id/instructions', requireAuth('projects:edit'), (req, res) => {
    const project = db
      .prepare('SELECT id, instructions, active_revision_id FROM projects WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as
      | { id: string; instructions: string; active_revision_id: string | null }
      | undefined;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const { instructions, agentsMd } = (req.body || {}) as { instructions?: string; agentsMd?: string };
    const now = new Date().toISOString();
    let nextRevisionId = project.active_revision_id;

    if (agentsMd !== undefined) {
      const existing = project.active_revision_id ? getRevisionFiles(project.active_revision_id) : [];
      const fileMap = new Map(
        existing.map((f) => [f.path, { path: f.path, content: f.isBinary ? Buffer.from(f.content, 'base64') : f.content, isBinary: f.isBinary }])
      );
      if (agentsMd.trim()) {
        fileMap.set('AGENTS.md', { path: 'AGENTS.md', content: agentsMd, isBinary: false });
      } else {
        fileMap.delete('AGENTS.md');
      }
      const rev = createRevisionFromFiles({
        projectId: project.id,
        parentRevisionId: project.active_revision_id,
        branchName: 'main',
        authorType: 'user',
        authorId: req.auth!.userId,
        summary: 'Updated AGENTS.md project instructions',
        files: [...fileMap.values()],
      });
      nextRevisionId = rev.revisionId;
      syncGitRepoForProject(project.id, rev.revisionId, 'Update AGENTS.md', req.auth!.name);
    }

    db.prepare(`
      UPDATE projects
      SET instructions = COALESCE(?, instructions),
          active_revision_id = ?,
          updated_at = ?
      WHERE id = ?
    `).run(instructions !== undefined ? instructions : null, nextRevisionId, now, project.id);

    res.json({ ok: true, activeRevisionId: nextRevisionId });
  });

  app.get('/api/projects/:id/arena', requireAuth(), (req, res) => {
    const project = db
      .prepare('SELECT id FROM projects WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const batchRows = db
      .prepare('SELECT * FROM arena_batches WHERE project_id = ? ORDER BY created_at DESC LIMIT 10')
      .all(req.params.id) as Array<Record<string, unknown>>;
    const batches: ArenaBatch[] = batchRows.map((b) => {
      const entryRows = db
        .prepare('SELECT * FROM arena_entries WHERE batch_id = ? ORDER BY rowid ASC')
        .all(String(b.id)) as Array<Record<string, unknown>>;
      return {
        id: String(b.id),
        projectId: String(b.project_id),
        prompt: String(b.prompt),
        status: String(b.status) as ArenaBatch['status'],
        winnerEntryId: b.winner_entry_id ? String(b.winner_entry_id) : null,
        createdAt: String(b.created_at),
        finishedAt: b.finished_at ? String(b.finished_at) : null,
        entries: entryRows.map((e) => ({
          id: String(e.id),
          batchId: String(e.batch_id),
          routeId: String(e.route_id),
          providerId: String(e.provider_id),
          providerModelId: String(e.provider_model_id),
          modelDisplayName: String(e.model_display_name),
          connectionLabel: String(e.connection_label),
          status: String(e.status) as ArenaEntry['status'],
          revisionId: e.revision_id ? String(e.revision_id) : null,
          summary: String(e.summary || ''),
          diffCount: Number(e.diff_count ?? 0),
          executionStatus: String(e.execution_status || 'not_performed') as ArenaEntry['executionStatus'],
          testsDiscovered: Number(e.tests_discovered ?? 0),
          testsPassed: Number(e.tests_passed ?? 0),
          testsFailed: Number(e.tests_failed ?? 0),
          latencyMs: e.latency_ms !== null && e.latency_ms !== undefined ? Number(e.latency_ms) : null,
          inputTokens: Number(e.input_tokens ?? 0),
          outputTokens: Number(e.output_tokens ?? 0),
          costUsd: Number(e.cost_usd ?? 0),
          errorMessage: e.error_message ? String(e.error_message) : null,
        })),
      };
    });
    res.json({ batches });
  });

  app.post('/api/projects/:id/arena', requireAuth('runs:dispatch'), async (req, res) => {
    const { prompt, routeIds } = (req.body || {}) as { prompt?: string; routeIds?: string[] };
    if (!prompt?.trim() || !Array.isArray(routeIds)) {
      res.status(400).json({ error: 'Prompt and at least 2 model routeIds are required.' });
      return;
    }
    try {
      const result = await startArenaComparisonRun({
        projectId: req.params.id,
        workspaceId: req.auth!.workspaceId,
        prompt: prompt.trim(),
        routeIds,
        userId: req.auth!.userId,
      });
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to start Arena run.' });
    }
  });

  app.post('/api/projects/:id/arena/:batchId/promote', requireAuth('projects:edit'), (req, res) => {
    const { entryId } = (req.body || {}) as { entryId?: string };
    if (!entryId) {
      res.status(400).json({ error: 'entryId is required.' });
      return;
    }
    try {
      const result = promoteArenaWinner({
        projectId: req.params.id,
        workspaceId: req.auth!.workspaceId,
        batchId: req.params.batchId,
        entryId,
        userId: req.auth!.userId,
        userName: req.auth!.name,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to promote Arena winner.' });
    }
  });

  app.patch('/api/projects/:id', requireAuth('projects:edit'), (req, res) => {
    const existing = db
      .prepare('SELECT id, budget_json FROM projects WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as { id: string; budget_json: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const { name, goal, acceptanceCriteria, instructions, stackProfileId, permissionMode, budget } = req.body as {
      name?: string;
      goal?: string;
      acceptanceCriteria?: string;
      instructions?: string;
      stackProfileId?: string;
      permissionMode?: PermissionMode;
      budget?: Record<string, unknown>;
    };

    const currentBudget = safeJsonParse<Record<string, unknown>>(existing.budget_json, {});
    const mergedBudget = budget ? { ...currentBudget, ...budget } : currentBudget;
    const now = new Date().toISOString();

    db.prepare(`
      UPDATE projects
      SET name = COALESCE(?, name),
          goal = COALESCE(?, goal),
          acceptance_criteria = COALESCE(?, acceptance_criteria),
          instructions = COALESCE(?, instructions),
          stack_profile_id = COALESCE(?, stack_profile_id),
          permission_mode = COALESCE(?, permission_mode),
          budget_json = ?,
          updated_at = ?
      WHERE id = ?
    `).run(
      name?.trim() ? name.trim() : null,
      goal?.trim() ? goal.trim() : null,
      acceptanceCriteria !== undefined ? acceptanceCriteria : null,
      instructions !== undefined ? instructions : null,
      stackProfileId || null,
      permissionMode || null,
      JSON.stringify(mergedBudget),
      now,
      existing.id
    );

    recordAudit({
      workspaceId: req.auth!.workspaceId,
      actorId: req.auth!.userId,
      action: 'project.updated',
      targetType: 'project',
      targetId: existing.id,
    });

    const updated = db.prepare('SELECT * FROM projects WHERE id = ?').get(existing.id);
    res.json({ project: updated });
  });

  app.delete('/api/projects/:id', requireAuth('projects:edit'), async (req, res) => {
    const project = db
      .prepare('SELECT id, name FROM projects WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as { id: string; name: string } | undefined;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const activeRuns = db
      .prepare("SELECT id FROM runs WHERE project_id = ? AND status IN ('running', 'waiting', 'cancelling')")
      .all(project.id) as Array<{ id: string }>;
    for (const r of activeRuns) {
      await requestRunCancellation(r.id).catch(() => null);
    }

    const activePreviews = db
      .prepare("SELECT id FROM preview_sessions WHERE project_id = ? AND status IN ('starting', 'running', 'ready')")
      .all(project.id) as Array<{ id: string }>;
    for (const p of activePreviews) {
      stopPreviewSession(p.id);
    }
    stopHostedProjectProcess(project.id);
    fs.rmSync(path.join(HOSTED_DIR, project.id), { recursive: true, force: true });

    db.prepare('UPDATE projects SET active_revision_id = NULL WHERE id = ?').run(project.id);
    db.prepare('DELETE FROM projects WHERE id = ?').run(project.id);

    recordAudit({
      workspaceId: req.auth!.workspaceId,
      actorId: req.auth!.userId,
      action: 'project.deleted',
      targetType: 'project',
      targetId: project.id,
      metadata: { name: project.name },
    });

    res.json({ ok: true });
  });

  app.post('/api/projects/:id/remix', requireAuth('projects:create'), (req, res) => {
    const src = db
      .prepare('SELECT * FROM projects WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as
      | {
          id: string;
          name: string;
          goal: string;
          acceptance_criteria: string;
          stack_profile_id: string;
          instructions: string;
          permission_mode: PermissionMode;
          active_revision_id: string | null;
        }
      | undefined;
    if (!src) {
      res.status(404).json({ error: 'Source project not found.' });
      return;
    }

    const { name: requestedName } = (req.body || {}) as { name?: string };
    const remixName = (requestedName?.trim() || `${src.name} (Remix)`).slice(0, 120);
    const projectId = newId('prj');
    const now = new Date().toISOString();

    const files = src.active_revision_id
      ? getRevisionFiles(src.active_revision_id).map((f) => ({ path: f.path, content: f.content }))
      : [{ path: 'README.md', content: `# ${remixName}\n\n${src.goal}\n` }];

    db.prepare(`
      INSERT INTO projects (
        id, workspace_id, name, goal, acceptance_criteria, source_type, repo_url, default_branch,
        stack_profile_id, instructions, permission_mode, budget_json, memory_scope,
        created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'remix', '', 'main', ?, ?, ?, '{}', 'project_persistent', ?, ?, ?)
    `).run(
      projectId,
      req.auth!.workspaceId,
      remixName,
      src.goal,
      src.acceptance_criteria || '',
      src.stack_profile_id || 'node-typescript',
      src.instructions || '',
      src.permission_mode || 'bounded_auto',
      req.auth!.userId,
      now,
      now
    );

    const rev = createRevisionFromFiles({
      projectId,
      parentRevisionId: null,
      branchName: 'main',
      authorType: 'user',
      authorId: req.auth!.userId,
      summary: `Remixed from ${src.name}`,
      files,
    });

    db.prepare('UPDATE projects SET active_revision_id = ? WHERE id = ?').run(rev.revisionId, projectId);
    syncGitRepoForProject(projectId, rev.revisionId, `Remixed from ${src.name}`, req.auth!.name);

    recordAudit({
      workspaceId: req.auth!.workspaceId,
      actorId: req.auth!.userId,
      action: 'project.remixed',
      targetType: 'project',
      targetId: projectId,
      metadata: { sourceProjectId: src.id },
    });

    res.status(201).json({ id: projectId, name: remixName, activeRevisionId: rev.revisionId });
  });

  app.post('/api/projects/:id/suggestions', requireAuth(), async (req, res) => {
    const project = db
      .prepare('SELECT * FROM projects WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as
      | {
          id: string;
          workspace_id: string;
          name: string;
          goal: string;
          acceptance_criteria: string;
          stack_profile_id: string;
          active_revision_id: string | null;
        }
      | undefined;

    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const files = project.active_revision_id ? getRevisionFiles(project.active_revision_id) : [];
    const runs = db
      .prepare('SELECT id, status, error_message, execution_status, integration_status, created_at FROM runs WHERE project_id = ? ORDER BY created_at DESC LIMIT 5')
      .all(project.id) as Array<{
      id: string;
      status: string;
      error_message: string | null;
      execution_status: string;
      integration_status: string;
      created_at: string;
    }>;

    const buildRunsRow = db
      .prepare(`
        SELECT COUNT(*) as cnt FROM runs r
        WHERE r.project_id = ?
          AND (
            EXISTS (SELECT 1 FROM tasks t WHERE t.run_id = r.id)
            OR r.status IN ('running', 'waiting', 'failed', 'stopped_at_limit')
          )
      `)
      .get(project.id) as { cnt: number };

    const decided = isAppDecidedForSuggestions({
      runsCount: runs.length,
      buildRunsCount: Number(buildRunsRow?.cnt ?? 0),
      files: files.map((f) => ({ path: f.path })),
    });

    if (!decided) {
      res.json({ decided: false, suggestions: [] });
      return;
    }

    const orchConfig = getConfigSection<OrchestrationConfig>('orchestration', req.auth!.workspaceId);
    if (orchConfig?.enableAiSuggestions === false) {
      res.json({ decided: true, suggestions: [] });
      return;
    }

    const { teamId } = (req.body || {}) as { teamId?: string };
    const discoveryRules = getConfigSection<ModelDiscoveryRules>('modelDiscoveryRules', req.auth!.workspaceId);
    let targetRouteId = '';

    if (teamId) {
      const coordRow = db
        .prepare(`
          SELECT ta.model_route_id, mc.provider_model_id, mc.description, pc.provider_id
          FROM team_agents ta
          JOIN teams t ON ta.team_id = t.id
          JOIN model_catalog mc ON ta.model_route_id = mc.route_id
          JOIN provider_connections pc ON mc.connection_id = pc.id
          WHERE t.id = ? AND t.workspace_id = ? AND mc.available = 1 AND pc.status = 'active'
          ORDER BY ta.is_coordinator DESC, ta.order_index ASC
          LIMIT 1
        `)
        .get(teamId, req.auth!.workspaceId) as
        | { model_route_id: string; provider_model_id: string; description: string; provider_id: string }
        | undefined;
      if (
        coordRow &&
        isModelEligibleForAgentCatalog(coordRow.provider_id, coordRow.provider_model_id, coordRow.description || '', discoveryRules)
      ) {
        targetRouteId = coordRow.model_route_id;
      }
    }

    if (!targetRouteId) {
      const rows = db
        .prepare(`
          SELECT mc.route_id, mc.provider_model_id, mc.description, pc.provider_id
          FROM model_catalog mc
          JOIN provider_connections pc ON mc.connection_id = pc.id
          WHERE pc.workspace_id = ? AND pc.status = 'active' AND mc.available = 1
            AND (pc.share_scope = 'workspace' OR pc.owner_id = ?)
        `)
        .all(req.auth!.workspaceId, req.auth!.userId) as Array<{
        route_id: string;
        provider_model_id: string;
        description: string;
        provider_id: string;
      }>;
      const eligible = rows
        .filter((r) => isModelEligibleForAgentCatalog(r.provider_id, r.provider_model_id, r.description || '', discoveryRules))
        .sort(
          (a, b) =>
            getModelPreferenceRank(a.provider_id, a.provider_model_id, discoveryRules) -
            getModelPreferenceRank(b.provider_id, b.provider_model_id, discoveryRules)
        );
      targetRouteId = eligible[0]?.route_id || '';
    }

    if (!targetRouteId) {
      res.json({ decided: true, suggestions: [] });
      return;
    }

    const latestRun = runs[0];
    let latestUserPrompt = '';
    if (latestRun) {
      const promptEv = db
        .prepare("SELECT payload_json FROM run_events WHERE run_id = ? AND event_type = 'user_prompt' ORDER BY seq ASC LIMIT 1")
        .get(latestRun.id) as { payload_json: string } | undefined;
      latestUserPrompt = safeJsonParse<{ prompt?: string }>(promptEv?.payload_json, {}).prompt || '';
    }

    const openFindings = db
      .prepare("SELECT severity, file_path, description FROM findings WHERE project_id = ? AND resolution_status = 'open' LIMIT 8")
      .all(project.id) as Array<{ severity: string; file_path: string; description: string }>;

    const maxSuggestions = Math.min(Math.max(1, orchConfig?.maxAiSuggestions ?? 4), 5);

    const contextPrompt = [
      `Project Name: ${project.name}`,
      `Project Goal: ${project.goal}`,
      project.acceptance_criteria ? `Acceptance Criteria: ${project.acceptance_criteria}` : '',
      `Stack Profile: ${project.stack_profile_id}`,
      `Workspace Files (${files.length}): ${files.slice(0, 35).map((f) => f.path).join(', ')}`,
      latestRun
        ? `Latest Run: status=${latestRun.status}, exec=${latestRun.execution_status}, integration=${latestRun.integration_status}${latestRun.error_message ? `, error="${latestRun.error_message}"` : ''}${latestUserPrompt ? `, userPrompt="${latestUserPrompt.slice(0, 400)}"` : ''}`
        : '',
      openFindings.length > 0
        ? `Open Findings:\n${openFindings.map((f) => `- [${f.severity}] ${f.file_path}: ${f.description}`).join('\n')}`
        : '',
      `Generate ${maxSuggestions} concise, strictly project-specific next-step prompts a developer would run right now in this workspace.`,
      `Do NOT output generic boilerplate unrelated to "${project.name}" or its files.`,
      `Each label must be 2 to 5 words. Each prompt must be actionable and specific to this project.`,
    ]
      .filter(Boolean)
      .join('\n\n');

    try {
      const result = await invokeModelTurn({
        routeId: targetRouteId,
        systemPrompt:
          'You are a Principal Engineering Assistant. Return ONLY valid JSON containing project-specific next actions derived strictly from the supplied project context.',
        messages: [{ role: 'user', content: contextPrompt }],
        jsonSchema: {
          type: 'object',
          properties: {
            suggestions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  label: { type: 'string' },
                  prompt: { type: 'string' },
                },
                required: ['id', 'label', 'prompt'],
              },
            },
          },
          required: ['suggestions'],
        },
        workspaceId: req.auth!.workspaceId,
        timeoutMs: 20000,
        allowFallback: orchConfig?.enableModelFallback !== false,
        maxRetries: 1,
        retryBaseDelayMs: 600,
      });

      const parsed = JSON.parse(result.text.trim()) as { suggestions?: PromptSuggestion[] };
      const clean = (Array.isArray(parsed?.suggestions) ? parsed.suggestions : [])
        .filter((s) => s && typeof s.label === 'string' && typeof s.prompt === 'string' && s.label.trim() && s.prompt.trim())
        .slice(0, maxSuggestions)
        .map((s, idx) => ({
          id: s.id?.trim() || `ai-sug-${idx + 1}`,
          label: s.label.trim(),
          prompt: s.prompt.trim(),
        }));

      res.json({ decided: true, suggestions: clean });
    } catch {
      res.json({ decided: true, suggestions: [] });
    }
  });

  app.post('/api/projects/:id/chat', requireAuth(), async (req, res) => {
    const project = db
      .prepare('SELECT * FROM projects WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as
      | {
          id: string;
          workspace_id: string;
          name: string;
          goal: string;
          acceptance_criteria: string;
          stack_profile_id: string;
          instructions: string;
          active_revision_id: string | null;
        }
      | undefined;

    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const { message, teamId } = (req.body || {}) as { message?: string; teamId?: string };
    const trimmed = message?.trim();
    if (!trimmed) {
      res.status(400).json({ error: 'Message cannot be empty.' });
      return;
    }

    const chatDiscoveryRules = getConfigSection<ModelDiscoveryRules>('modelDiscoveryRules', req.auth!.workspaceId);
    let targetRouteId = '';
    if (teamId) {
      const coordRow = db
        .prepare(`
          SELECT ta.model_route_id, mc.provider_model_id, mc.description, pc.provider_id
          FROM team_agents ta
          JOIN teams t ON ta.team_id = t.id
          JOIN model_catalog mc ON ta.model_route_id = mc.route_id
          JOIN provider_connections pc ON mc.connection_id = pc.id
          WHERE t.id = ? AND t.workspace_id = ? AND mc.available = 1 AND pc.status = 'active'
          ORDER BY ta.is_coordinator DESC, ta.order_index ASC
          LIMIT 1
        `)
        .get(teamId, req.auth!.workspaceId) as
        | { model_route_id: string; provider_model_id: string; description: string; provider_id: string }
        | undefined;
      if (
        coordRow &&
        isModelEligibleForAgentCatalog(coordRow.provider_id, coordRow.provider_model_id, coordRow.description || '', chatDiscoveryRules)
      ) {
        targetRouteId = coordRow.model_route_id;
      }
    }

    if (!targetRouteId) {
      const discoveryRules = chatDiscoveryRules;
      const rows = db
        .prepare(`
          SELECT mc.route_id, mc.provider_model_id, mc.description, pc.provider_id
          FROM model_catalog mc
          JOIN provider_connections pc ON mc.connection_id = pc.id
          WHERE pc.workspace_id = ? AND pc.status = 'active' AND mc.available = 1
            AND (pc.share_scope = 'workspace' OR pc.owner_id = ?)
        `)
        .all(req.auth!.workspaceId, req.auth!.userId) as Array<{
        route_id: string;
        provider_model_id: string;
        description: string;
        provider_id: string;
      }>;
      const eligible = rows
        .filter((r) => isModelEligibleForAgentCatalog(r.provider_id, r.provider_model_id, r.description || '', discoveryRules))
        .sort(
          (a, b) =>
            getModelPreferenceRank(a.provider_id, a.provider_model_id, discoveryRules) -
            getModelPreferenceRank(b.provider_id, b.provider_model_id, discoveryRules)
        );
      targetRouteId = eligible[0]?.route_id || '';
    }

    if (!targetRouteId) {
      res.status(400).json({ error: 'Connect an AI provider key in Connections to start chatting.' });
      return;
    }

    const userMessage = insertProjectMessage({
      projectId: project.id,
      role: 'user',
      content: trimmed,
      mode: 'chat',
    });

    const historyRows = db
      .prepare('SELECT role, content FROM project_messages WHERE project_id = ? AND id != ? ORDER BY created_at DESC LIMIT 14')
      .all(project.id, userMessage.id) as Array<{ role: string; content: string }>;

    const files = project.active_revision_id ? getRevisionFiles(project.active_revision_id) : [];
    const orchConfig = getConfigSection<OrchestrationConfig>('orchestration', req.auth!.workspaceId);
    const abortCtrl = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abortCtrl.abort();
    });

    const routeMeta = db
      .prepare('SELECT provider_model_id FROM model_catalog WHERE route_id = ?')
      .get(targetRouteId) as { provider_model_id: string } | undefined;
    const brandCfg = getConfigSection<Record<string, string>>('branding', req.auth!.workspaceId);
    const systemPrompt = buildAssistantChatSystemPrompt({
      appName: brandCfg?.appName || 'Universal Agent Bridge',
      activeModelId: routeMeta?.provider_model_id,
      projectContext: {
        name: project.name,
        goal: project.goal,
        instructions: project.instructions,
        filePathsSummary: files.map((f) => f.path),
      },
    });

    const chatMessages = [
      ...historyRows
        .slice()
        .reverse()
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m) => ({
          role: (m.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
          content: m.content,
        })),
      { role: 'user' as const, content: trimmed },
    ];

    try {
      const result = await invokeModelTurn({
        routeId: targetRouteId,
        systemPrompt,
        messages: chatMessages,
        signal: abortCtrl.signal,
        timeoutMs: 12000,
        workspaceId: req.auth!.workspaceId,
        allowFallback: orchConfig?.enableModelFallback !== false,
        maxRetries: 1,
        retryBaseDelayMs: 600,
      });

      const assistantText = result.text?.trim() || 'Ready to help! What would you like to work on next?';
      const assistantMessage = insertProjectMessage({
        projectId: project.id,
        role: 'assistant',
        content: assistantText,
        mode: 'chat',
        modelId: result.providerModelId,
      });

      res.status(201).json({
        userMessage,
        assistantMessage,
        usage: result.usage,
      });
    } catch (err) {
      if (abortCtrl.signal.aborted || res.writableEnded) return;
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to generate chat response.',
        userMessage,
      });
    }
  });

  app.post('/api/projects/:id/chat/stream', requireAuth(), async (req, res) => {
    const project = db
      .prepare('SELECT id, name, goal, acceptance_criteria, stack_profile_id, instructions, active_revision_id FROM projects WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as
      | {
          id: string;
          name: string;
          goal: string;
          acceptance_criteria: string;
          stack_profile_id: string;
          instructions: string;
          active_revision_id: string | null;
        }
      | undefined;

    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const { message, teamId, routeId, attachments: rawAttachments } = (req.body || {}) as {
      message?: string;
      teamId?: string;
      routeId?: string;
      attachments?: unknown;
    };
    const attCheck = validateImageAttachments(rawAttachments);
    if (!attCheck.ok) {
      res.status(400).json({ error: attCheck.error });
      return;
    }
    const attachments = attCheck.attachments;
    const trimmed = (message?.trim() || '') || (attachments.length > 0 ? 'Analyze the attached image(s) against this project.' : '');
    if (!trimmed) {
      res.status(400).json({ error: 'Message or image attachment is required.' });
      return;
    }

    const chatDiscoveryRules = getConfigSection<ModelDiscoveryRules>('modelDiscoveryRules', req.auth!.workspaceId);
    let targetRouteId = '';
    if (routeId) {
      const explicit = db
        .prepare(`
          SELECT mc.route_id, mc.provider_model_id, mc.description, pc.provider_id
          FROM model_catalog mc
          JOIN provider_connections pc ON mc.connection_id = pc.id
          WHERE mc.route_id = ? AND pc.workspace_id = ? AND pc.status = 'active' AND mc.available = 1
            AND (pc.share_scope = 'workspace' OR pc.owner_id = ?)
        `)
        .get(routeId, req.auth!.workspaceId, req.auth!.userId) as
        | { route_id: string; provider_model_id: string; description: string; provider_id: string }
        | undefined;
      if (
        explicit &&
        isModelEligibleForAgentCatalog(explicit.provider_id, explicit.provider_model_id, explicit.description || '', chatDiscoveryRules)
      ) {
        targetRouteId = explicit.route_id;
      }
    }
    if (!targetRouteId && teamId) {
      const coordRow = db
        .prepare(`
          SELECT ta.model_route_id, mc.provider_model_id, mc.description, pc.provider_id
          FROM team_agents ta
          JOIN teams t ON ta.team_id = t.id
          JOIN model_catalog mc ON ta.model_route_id = mc.route_id
          JOIN provider_connections pc ON mc.connection_id = pc.id
          WHERE t.id = ? AND t.workspace_id = ? AND mc.available = 1 AND pc.status = 'active'
          ORDER BY ta.is_coordinator DESC, ta.order_index ASC
          LIMIT 1
        `)
        .get(teamId, req.auth!.workspaceId) as
        | { model_route_id: string; provider_model_id: string; description: string; provider_id: string }
        | undefined;
      if (
        coordRow &&
        isModelEligibleForAgentCatalog(coordRow.provider_id, coordRow.provider_model_id, coordRow.description || '', chatDiscoveryRules)
      ) {
        targetRouteId = coordRow.model_route_id;
      }
    }

    if (!targetRouteId) {
      const rows = db
        .prepare(`
          SELECT mc.route_id, mc.provider_model_id, mc.description, pc.provider_id
          FROM model_catalog mc
          JOIN provider_connections pc ON mc.connection_id = pc.id
          WHERE pc.workspace_id = ? AND pc.status = 'active' AND mc.available = 1
            AND (pc.share_scope = 'workspace' OR pc.owner_id = ?)
        `)
        .all(req.auth!.workspaceId, req.auth!.userId) as Array<{
        route_id: string;
        provider_model_id: string;
        description: string;
        provider_id: string;
      }>;
      const eligible = rows
        .filter((r) => isModelEligibleForAgentCatalog(r.provider_id, r.provider_model_id, r.description || '', chatDiscoveryRules))
        .sort(
          (a, b) =>
            getModelPreferenceRank(a.provider_id, a.provider_model_id, chatDiscoveryRules) -
            getModelPreferenceRank(b.provider_id, b.provider_model_id, chatDiscoveryRules)
        );
      targetRouteId = eligible[0]?.route_id || '';
    }

    if (!targetRouteId) {
      res.status(400).json({ error: 'Connect an AI provider key in Connections to start chatting.' });
      return;
    }

    const userMessage = insertProjectMessage({
      projectId: project.id,
      role: 'user',
      content: trimmed,
      mode: 'chat',
    });

    const historyRows = db
      .prepare('SELECT role, content FROM project_messages WHERE project_id = ? AND id != ? ORDER BY created_at DESC LIMIT 14')
      .all(project.id, userMessage.id) as Array<{ role: string; content: string }>;

    const files = project.active_revision_id ? getRevisionFiles(project.active_revision_id) : [];
    const orchConfig = getConfigSection<OrchestrationConfig>('orchestration', req.auth!.workspaceId);
    const abortCtrl = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abortCtrl.abort();
    });

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const writeEvent = (event: string, data: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    writeEvent('user_message', { userMessage });

    const textFiles = files.filter((f) => !f.isBinary).map((f) => ({ path: f.path, content: f.content }));
    const mentions = parseContextMentions(trimmed);
    const mentionedFilesContext: string[] = [];
    for (const fp of mentions.filePaths.slice(0, 5)) {
      const match = textFiles.find((tf) => tf.path === fp || tf.path.endsWith(`/${fp}`));
      if (match) {
        mentionedFilesContext.push(`--- @${match.path} ---\n${match.content.slice(0, 5000)}`);
      }
    }

    const searchQuery = [mentions.cleanedPrompt, ...mentions.symbolNames].filter(Boolean).join(' ');
    const rankedHits = searchCodebaseRanked(textFiles, searchQuery, 4);
    const repoMapOutline = buildRepoOutline(textFiles, 25);

    const streamRouteMeta = db
      .prepare('SELECT provider_model_id FROM model_catalog WHERE route_id = ?')
      .get(targetRouteId) as { provider_model_id: string } | undefined;
    const brandCfg = getConfigSection<Record<string, string>>('branding', req.auth!.workspaceId);
    const systemPrompt = buildAssistantChatSystemPrompt({
      appName: brandCfg?.appName || 'Universal Agent Bridge',
      activeModelId: streamRouteMeta?.provider_model_id,
      projectContext: {
        name: project.name,
        goal: project.goal,
        instructions: project.instructions,
        repoMapOutline,
        mentionedFilesContext,
        rankedHits,
      },
    });

    const chatMessages = [
      ...historyRows
        .slice()
        .reverse()
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m) => ({
          role: (m.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
          content: m.content,
        })),
      {
        role: 'user' as const,
        content: trimmed,
        ...(attachments.length > 0 ? { attachments } : {}),
      },
    ];

    try {
      const result = await invokeModelTurn({
        routeId: targetRouteId,
        systemPrompt,
        messages: chatMessages,
        signal: abortCtrl.signal,
        timeoutMs: 20000,
        workspaceId: req.auth!.workspaceId,
        allowFallback: orchConfig?.enableModelFallback !== false,
        maxRetries: 1,
        retryBaseDelayMs: 600,
        onDelta: (delta) => writeEvent('delta', { delta }),
        onResetStream: () => writeEvent('reset', {}),
      });

      const assistantText = result.text?.trim() || 'Ready to help! What would you like to work on next?';
      const assistantMessage = insertProjectMessage({
        projectId: project.id,
        role: 'assistant',
        content: assistantText,
        mode: 'chat',
        modelId: result.providerModelId,
      });

      writeEvent('done', {
        userMessage,
        assistantMessage,
        usage: result.usage,
      });
      res.end();
    } catch (err) {
      if (abortCtrl.signal.aborted || res.writableEnded) return;
      writeEvent('error', {
        error: err instanceof Error ? err.message : 'Unable to generate chat response.',
        userMessage,
      });
      res.end();
    }
  });

  app.post('/api/projects/:id/verify-polyglot', requireAuth('runner:execute'), async (req, res) => {
    const project = db
      .prepare('SELECT id, workspace_id, stack_profile_id, active_revision_id FROM projects WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as
      | { id: string; workspace_id: string; stack_profile_id: string; active_revision_id: string | null }
      | undefined;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const { profileId } = (req.body || {}) as { profileId?: string };
    const files = project.active_revision_id ? getRevisionFiles(project.active_revision_id) : [];
    const caps = probeRunnerCapabilities(project.workspace_id);
    const detected = detectProjectLanguagesForWorkspace(files, project.workspace_id);
    const targets = profileId ? detected.filter((d) => d.id === profileId) : detected;

    const runnable = targets.filter((p) => {
      const st = caps.profileStatuses[p.id]?.status;
      return (p.testCommand || p.buildCommand) && st && st !== 'requires_external_runner';
    });

    if (runnable.length === 0) {
      res.json({ results: [], message: 'No locally runnable language test/build commands detected.' });
      return;
    }

    const sbx = provisionSandbox({
      projectId: project.id,
      workspaceId: project.workspace_id,
      runId: null,
      agentId: null,
      branchName: 'main',
      runtimeProfileId: runnable[0].id,
      baseRevisionId: project.active_revision_id,
    });

    const results: Array<{
      profileId: string;
      name: string;
      cwd: string;
      command: string;
      status: string;
      exitCode: number;
      testsDiscovered: number;
      testsPassed: number;
      testsFailed: number;
      outputExcerpt: string;
      durationMs: number;
    }> = [];

    for (const rp of runnable) {
      const dirs = resolveProfileManifestDirs(files, rp);
      const targetDirs = dirs.length > 0 ? dirs : ['.'];
      const cmd = rp.testCommand || rp.buildCommand;
      for (const dir of targetDirs) {
        const execRes = await executeInSandbox({
          sandboxId: sbx.id,
          command: cmd,
          cwdRelative: dir === '.' ? undefined : dir,
          actorType: 'user',
          actorId: req.auth!.userId,
          revisionId: project.active_revision_id,
        });
        results.push({
          profileId: rp.id,
          name: rp.name,
          cwd: dir,
          command: cmd,
          status: execRes.status,
          exitCode: execRes.exitCode,
          testsDiscovered: execRes.testsDiscovered,
          testsPassed: execRes.testsPassed,
          testsFailed: execRes.testsFailed,
          outputExcerpt: execRes.outputExcerpt,
          durationMs: execRes.durationMs,
        });
      }
    }

    res.json({ results });
  });

  app.post('/api/projects/:id/files', requireAuth('projects:edit'), (req, res) => {
    const project = db
      .prepare('SELECT id, active_revision_id FROM projects WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as { id: string; active_revision_id: string | null } | undefined;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const { path: filePath, content, summary } = req.body as { path?: string; content?: string; summary?: string };
    const safeCheck = resolveSafePath('/virtual', filePath || '');
    if (!safeCheck.ok) {
      res.status(400).json({ error: safeCheck.error });
      return;
    }

    const existing = project.active_revision_id ? getRevisionFiles(project.active_revision_id) : [];
    const fileMap = new Map(
      existing.map((f) => [f.path, { path: f.path, content: f.isBinary ? Buffer.from(f.content, 'base64') : f.content, isBinary: f.isBinary }])
    );
    fileMap.set(safeCheck.normalizedRelative, { path: safeCheck.normalizedRelative, content: content ?? '', isBinary: false });

    const rev = createRevisionFromFiles({
      projectId: project.id,
      parentRevisionId: project.active_revision_id,
      branchName: 'main',
      authorType: 'user',
      authorId: req.auth!.userId,
      summary: summary || `Edited ${safeCheck.normalizedRelative}`,
      files: [...fileMap.values()],
    });

    db.prepare('UPDATE projects SET active_revision_id = ?, updated_at = ? WHERE id = ?').run(
      rev.revisionId,
      new Date().toISOString(),
      project.id
    );
    syncGitRepoForProject(project.id, rev.revisionId, summary || `Edit ${safeCheck.normalizedRelative}`, req.auth!.name);
    res.json({ revisionId: rev.revisionId, path: safeCheck.normalizedRelative });
  });

  app.get('/api/projects/:id/diff', requireAuth(), (req, res) => {
    const project = db
      .prepare('SELECT id FROM projects WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const baseRev = (req.query.base as string) || null;
    const targetRev = req.query.target as string;
    if (!targetRev) {
      res.status(400).json({ error: 'Target revision ID is required.' });
      return;
    }
    res.json({ diffs: diffRevisions(baseRev, targetRev) });
  });

  app.post('/api/projects/:id/changes/apply-hunk', requireAuth('projects:edit'), (req, res) => {
    const project = db
      .prepare('SELECT id, active_revision_id FROM projects WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as { id: string; active_revision_id: string | null } | undefined;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const { path: filePath, baseRevisionId, targetRevisionId, hunkId, decision } = (req.body || {}) as {
      path?: string;
      baseRevisionId?: string | null;
      targetRevisionId?: string;
      hunkId?: string;
      decision?: 'accept' | 'reject';
    };

    const safeCheck = resolveSafePath('/virtual', filePath || '');
    if (!safeCheck.ok) {
      res.status(400).json({ error: safeCheck.error });
      return;
    }
    if (!targetRevisionId || !hunkId || (decision !== 'accept' && decision !== 'reject')) {
      res.status(400).json({ error: 'targetRevisionId, hunkId, and decision (accept|reject) are required.' });
      return;
    }

    const targetRevOwned = db
      .prepare('SELECT id FROM revisions WHERE id = ? AND project_id = ?')
      .get(targetRevisionId, project.id);
    if (!targetRevOwned) {
      res.status(404).json({ error: 'Target revision not found in this project.' });
      return;
    }

    const baseFiles = baseRevisionId ? getRevisionFiles(baseRevisionId) : [];
    const targetFiles = getRevisionFiles(targetRevisionId);
    const activeFiles = project.active_revision_id ? getRevisionFiles(project.active_revision_id) : [];

    const beforeEntry = baseFiles.find((f) => f.path === safeCheck.normalizedRelative);
    const afterEntry = targetFiles.find((f) => f.path === safeCheck.normalizedRelative);
    const activeEntry = activeFiles.find((f) => f.path === safeCheck.normalizedRelative);

    if (beforeEntry?.isBinary || afterEntry?.isBinary || activeEntry?.isBinary) {
      res.status(400).json({ error: 'Hunk-level diff actions only apply to text files.' });
      return;
    }

    const beforeText = beforeEntry?.content ?? '';
    const afterText = afterEntry?.content ?? '';
    const currentText = activeEntry?.content ?? '';

    const hunkResult = applyHunkDecision({
      currentText,
      before: beforeText,
      after: afterText,
      hunkId,
      decision,
    });
    if (!hunkResult.ok) {
      res.status(409).json({ error: hunkResult.error });
      return;
    }

    const fileMap = new Map(
      activeFiles.map((f) => [f.path, { path: f.path, content: f.isBinary ? Buffer.from(f.content, 'base64') : f.content, isBinary: f.isBinary }])
    );

    if (decision === 'reject' && !beforeEntry && hunkResult.updatedText === '') {
      fileMap.delete(safeCheck.normalizedRelative);
    } else {
      fileMap.set(safeCheck.normalizedRelative, {
        path: safeCheck.normalizedRelative,
        content: hunkResult.updatedText,
        isBinary: false,
      });
    }

    const summary = `${decision === 'accept' ? 'Accepted' : 'Rejected'} ${hunkId} in ${safeCheck.normalizedRelative}`;
    const rev = createRevisionFromFiles({
      projectId: project.id,
      parentRevisionId: project.active_revision_id,
      branchName: 'main',
      authorType: 'user',
      authorId: req.auth!.userId,
      summary,
      files: [...fileMap.values()],
    });

    db.prepare('UPDATE projects SET active_revision_id = ?, updated_at = ? WHERE id = ?').run(
      rev.revisionId,
      new Date().toISOString(),
      project.id
    );
    syncGitRepoForProject(project.id, rev.revisionId, summary, req.auth!.name);

    recordAudit({
      workspaceId: req.auth!.workspaceId,
      actorId: req.auth!.userId,
      action: 'project.diff_hunk_applied',
      targetType: 'project',
      targetId: project.id,
      metadata: { path: safeCheck.normalizedRelative, hunkId, decision, revisionId: rev.revisionId },
    });

    res.json({ ok: true, revisionId: rev.revisionId, path: safeCheck.normalizedRelative });
  });

  app.post('/api/projects/:id/checkpoints', requireAuth('projects:edit'), (req, res) => {
    const project = db
      .prepare('SELECT id, active_revision_id FROM projects WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as { id: string; active_revision_id: string | null } | undefined;
    if (!project || !project.active_revision_id) {
      res.status(404).json({ error: 'Project or active revision not found.' });
      return;
    }
    const { label, description } = req.body as { label?: string; description?: string };
    const cpId = newId('chk');
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO checkpoints (id, project_id, revision_id, label, description, includes_json, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      cpId,
      project.id,
      project.active_revision_id,
      (label || 'Manual Checkpoint').trim(),
      description || 'Captures project source files at the selected revision. Does not undo external deployments or external DB mutations.',
      JSON.stringify({ sourceRevisionId: project.active_revision_id, excludesExternalSideEffects: true }),
      req.auth!.userId,
      now
    );
    res.status(201).json({ id: cpId, revisionId: project.active_revision_id });
  });

  app.post('/api/projects/:id/checkpoints/:cpId/restore', requireAuth('projects:edit'), (req, res) => {
    const cp = db
      .prepare(`
        SELECT c.* FROM checkpoints c
        JOIN projects p ON c.project_id = p.id
        WHERE c.id = ? AND p.id = ? AND p.workspace_id = ?
      `)
      .get(req.params.cpId, req.params.id, req.auth!.workspaceId) as { id: string; revision_id: string; label: string } | undefined;
    if (!cp) {
      res.status(404).json({ error: 'Checkpoint not found.' });
      return;
    }
    db.prepare('UPDATE projects SET active_revision_id = ?, updated_at = ? WHERE id = ?').run(
      cp.revision_id,
      new Date().toISOString(),
      req.params.id
    );
    syncGitRepoForProject(req.params.id, cp.revision_id, `Restore checkpoint: ${cp.label}`, req.auth!.name);
    recordAudit({
      workspaceId: req.auth!.workspaceId,
      actorId: req.auth!.userId,
      action: 'project.checkpoint_restored',
      targetType: 'checkpoint',
      targetId: cp.id,
    });
    res.json({ ok: true, activeRevisionId: cp.revision_id });
  });

  app.get('/api/projects/:id/secrets', requireAuth(), (req, res) => {
    const project = db
      .prepare('SELECT id FROM projects WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const rows = db
      .prepare('SELECT id, name, hint, scope, created_by, created_at FROM project_secrets WHERE project_id = ? ORDER BY name ASC')
      .all(req.params.id);
    res.json({ secrets: rows });
  });

  app.post('/api/projects/:id/secrets', requireAuth('projects:edit'), (req, res) => {
    const project = db
      .prepare('SELECT id FROM projects WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const { name, value, scope } = req.body as { name?: string; value?: string; scope?: string };
    if (!name?.trim() || !value) {
      res.status(400).json({ error: 'Secret name and value are required.' });
      return;
    }
    const cleanName = name.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    const enc = encryptSecret(value);
    const id = newId('psec');
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO project_secrets (id, project_id, name, encrypted_value, iv, tag, hint, scope, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(project_id, name) DO UPDATE SET encrypted_value = excluded.encrypted_value, iv = excluded.iv, tag = excluded.tag, hint = excluded.hint
    `).run(id, req.params.id, cleanName, enc.ciphertext, enc.iv, enc.tag, enc.hint, scope || 'runtime', req.auth!.userId, now);
    res.status(201).json({ id, name: cleanName, hint: enc.hint });
  });

  app.delete('/api/projects/:id/secrets/:secretId', requireAuth('projects:edit'), (req, res) => {
    db.prepare(`
      DELETE FROM project_secrets
      WHERE id = ? AND project_id = ? AND project_id IN (SELECT id FROM projects WHERE workspace_id = ?)
    `).run(req.params.secretId, req.params.id, req.auth!.workspaceId);
    res.json({ ok: true });
  });

  app.post('/api/projects/:id/git/commit', requireAuth('projects:edit'), (req, res) => {
    const project = db
      .prepare('SELECT id, active_revision_id FROM projects WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as { id: string; active_revision_id: string | null } | undefined;
    if (!project || !project.active_revision_id) {
      res.status(404).json({ error: 'Project or active revision not found.' });
      return;
    }
    const { message } = req.body as { message?: string };
    const result = syncGitRepoForProject(project.id, project.active_revision_id, message?.trim() || 'Manual commit', req.auth!.name);
    res.json(result);
  });

  app.get('/api/projects/:id/export', requireAuth('projects:export'), async (req, res) => {
    const project = db
      .prepare('SELECT id, name, active_revision_id FROM projects WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as { id: string; name: string; active_revision_id: string | null } | undefined;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const revId = (req.query.revisionId as string) || project.active_revision_id;
    if (!revId) {
      res.status(400).json({ error: 'No revision available to export.' });
      return;
    }

    const files = getRevisionFiles(revId);
    const zip = new JSZip();
    for (const f of files) {
      // Explicitly exclude .env* secret files and unsafe paths from portable export
      const base = path.basename(f.path);
      if (base.startsWith('.env') && base !== '.env.example') continue;
      if (f.path.includes('..')) continue;
      zip.file(f.path, f.isBinary ? Buffer.from(f.content, 'base64') : f.content);
    }

    const buffer = await zip.generateAsync({ type: 'nodebuffer' });
    const safeName = project.name.toLowerCase().replace(/[^a-z0-9-_]+/g, '-');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}-${revId}.zip"`);
    res.send(buffer);
  });

  app.post('/api/projects/:id/compact', requireAuth('memory:write'), (req, res) => {
    const project = db
      .prepare('SELECT id, workspace_id, active_revision_id FROM projects WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as
      | { id: string; workspace_id: string; active_revision_id: string | null }
      | undefined;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const latestRun = db
      .prepare('SELECT id FROM runs WHERE project_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(project.id) as { id: string } | undefined;

    if (latestRun) {
      const ckpt = saveSessionStateCheckpoint(latestRun.id);
      if (ckpt) {
        insertProjectMessage({
          projectId: project.id,
          role: 'system',
          content: ckpt.summaryMarkdown,
          mode: 'chat',
          runId: latestRun.id,
        });
        res.json({ checkpoint: ckpt });
        return;
      }
    }

    const files = project.active_revision_id ? getRevisionFiles(project.active_revision_id) : [];
    const ckpt = buildSessionStateCheckpoint({
      runId: 'manual_compact',
      modifiedFiles: files.map((f) => f.path),
      commands: [],
      tasks: [],
      decisions: ['Manual workspace state checkpoint preserved.'],
    });
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO memory_items (id, workspace_id, project_id, run_id, agent_id, scope, type, title, content, source_type, source_ref, source_revision_id, confidence, verified, created_by, created_at, updated_at)
      VALUES (?, ?, ?, NULL, NULL, 'project_persistent', 'architecture_note', ?, ?, 'user', 'manual_compact', ?, 1.0, 1, ?, ?, ?)
    `).run(
      newId('mem'),
      project.workspace_id,
      project.id,
      'Workspace State Checkpoint',
      ckpt.summaryMarkdown,
      project.active_revision_id,
      req.auth!.userId,
      now,
      now
    );
    insertProjectMessage({
      projectId: project.id,
      role: 'system',
      content: ckpt.summaryMarkdown,
      mode: 'chat',
    });
    res.json({ checkpoint: ckpt });
  });

  app.post('/api/projects/:id/runs/:runId/approve-plan', requireAuth('runs:dispatch'), async (req, res) => {
    try {
      const result = await approveAndExecutePlanRun(req.params.runId, req.params.id, req.auth!.workspaceId);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to execute plan.' });
    }
  });

  app.get('/api/projects/:id/deployments', requireAuth('projects:edit'), (req, res) => {
    try {
      const audit = runProjectDeployAudit(req.params.id, req.auth!.workspaceId);
      const deployments = listProjectDeployments(req.params.id, req.auth!.workspaceId);
      res.json({ deployments, audit });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Project not found.' });
    }
  });

  app.post('/api/projects/:id/deploy/audit', requireAuth('projects:edit'), (req, res) => {
    try {
      const audit = runProjectDeployAudit(req.params.id, req.auth!.workspaceId);
      res.json(audit);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Project not found.' });
    }
  });

  app.post('/api/projects/:id/deploy', requireAuth('preview:publish'), async (req, res) => {
    const {
      target,
      webhookUrl,
      repoSlug,
      branch,
      commitMessage,
      githubToken,
      vercelToken,
      vercelProjectName,
    } = (req.body || {}) as {
      target?: 'hosted_snapshot' | 'webhook' | 'github' | 'vercel';
      webhookUrl?: string;
      repoSlug?: string;
      branch?: string;
      commitMessage?: string;
      githubToken?: string;
      vercelToken?: string;
      vercelProjectName?: string;
    };
    try {
      if (target === 'github') {
        const deployment = await publishProjectToGitHub({
          projectId: req.params.id,
          workspaceId: req.auth!.workspaceId,
          userId: req.auth!.userId,
          repoSlug: repoSlug || '',
          branch,
          commitMessage,
          githubToken: githubToken || '',
        });
        res.status(201).json({ deployment });
        return;
      }
      if (target === 'vercel') {
        const deployment = await publishProjectToVercel({
          projectId: req.params.id,
          workspaceId: req.auth!.workspaceId,
          userId: req.auth!.userId,
          vercelToken: vercelToken || '',
          vercelProjectName,
        });
        res.status(201).json({ deployment });
        return;
      }
      const deployment = await publishProjectDeployment({
        projectId: req.params.id,
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        target: target === 'webhook' ? 'webhook' : 'hosted_snapshot',
        webhookUrl,
      });
      res.status(201).json({ deployment });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Deployment failed.' });
    }
  });

  app.put('/api/projects/:id/domain', requireAuth('preview:publish'), (req, res) => {
    const { customDomain } = (req.body || {}) as { customDomain?: string };
    try {
      const saved = updateProjectCustomDomain(
        req.params.id,
        req.auth!.workspaceId,
        req.auth!.userId,
        customDomain || ''
      );
      res.json({ ok: true, customDomain: saved });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid custom domain.' });
    }
  });

  // ==========================================
  // 7B. PROJECT VISUAL DATABASE BROWSER (SQLite, PostgreSQL, MySQL)
  // ==========================================
  app.get('/api/projects/:id/data/dbs', requireAuth('projects:edit'), async (req, res) => {
    try {
      const dbId = typeof req.query.dbId === 'string' ? req.query.dbId : undefined;
      const result = await inspectProjectDatabase({
        projectId: req.params.id,
        workspaceId: req.auth!.workspaceId,
        dbId,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to inspect databases.' });
    }
  });

  app.post('/api/projects/:id/data/connections', requireAuth('projects:edit'), (req, res) => {
    const { label, connectionUrl } = (req.body || {}) as { label?: string; connectionUrl?: string };
    if (!connectionUrl?.trim()) {
      res.status(400).json({ error: 'Database connection URL is required.' });
      return;
    }
    try {
      const created = addProjectExternalDbConnection({
        projectId: req.params.id,
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        label: label || '',
        connectionUrl,
      });
      res.status(201).json({ connection: created });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to add external database.' });
    }
  });

  app.delete('/api/projects/:id/data/connections/:connId', requireAuth('projects:edit'), (req, res) => {
    try {
      deleteProjectExternalDbConnection(req.params.id, req.auth!.workspaceId, req.params.connId);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to remove connection.' });
    }
  });

  app.get('/api/projects/:id/data/rows', requireAuth('projects:edit'), async (req, res) => {
    const table = typeof req.query.table === 'string' ? req.query.table : '';
    const dbId = typeof req.query.dbId === 'string' ? req.query.dbId : undefined;
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 50;
    const offset = typeof req.query.offset === 'string' ? Number(req.query.offset) : 0;
    if (!table) {
      res.status(400).json({ error: 'Table name is required.' });
      return;
    }
    try {
      const result = await queryProjectTableRows({
        projectId: req.params.id,
        workspaceId: req.auth!.workspaceId,
        dbId,
        table,
        limit,
        offset,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to query table.' });
    }
  });

  app.post('/api/projects/:id/data/rows', requireAuth('projects:edit'), async (req, res) => {
    const { dbId, table, values } = (req.body || {}) as {
      dbId?: string;
      table?: string;
      values?: Record<string, unknown>;
    };
    if (!table || !values || typeof values !== 'object') {
      res.status(400).json({ error: 'table and values are required.' });
      return;
    }
    try {
      const result = await insertProjectTableRow({
        projectId: req.params.id,
        workspaceId: req.auth!.workspaceId,
        dbId,
        table,
        values,
      });
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to insert row.' });
    }
  });

  app.patch('/api/projects/:id/data/rows', requireAuth('projects:edit'), async (req, res) => {
    const { dbId, table, rowId, rowKey, updates } = (req.body || {}) as {
      dbId?: string;
      table?: string;
      rowId?: number;
      rowKey?: string | number;
      updates?: Record<string, unknown>;
    };
    const hasKey = (typeof rowId === 'number' && rowId > 0) || (rowKey !== undefined && rowKey !== null && rowKey !== '');
    if (!table || !hasKey || !updates || typeof updates !== 'object') {
      res.status(400).json({ error: 'table, rowId/rowKey, and updates are required.' });
      return;
    }
    try {
      const result = await updateProjectTableRow({
        projectId: req.params.id,
        workspaceId: req.auth!.workspaceId,
        dbId,
        table,
        rowId,
        rowKey,
        updates,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update row.' });
    }
  });

  app.delete('/api/projects/:id/data/rows', requireAuth('projects:edit'), async (req, res) => {
    const { dbId, table, rowId, rowKey } = (req.body || {}) as {
      dbId?: string;
      table?: string;
      rowId?: number;
      rowKey?: string | number;
    };
    const hasKey = (typeof rowId === 'number' && rowId > 0) || (rowKey !== undefined && rowKey !== null && rowKey !== '');
    if (!table || !hasKey) {
      res.status(400).json({ error: 'table and rowId/rowKey are required.' });
      return;
    }
    try {
      const result = await deleteProjectTableRow({
        projectId: req.params.id,
        workspaceId: req.auth!.workspaceId,
        dbId,
        table,
        rowId,
        rowKey,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to delete row.' });
    }
  });

  app.post('/api/projects/:id/data/tables', requireAuth('projects:edit'), async (req, res) => {
    const { dbId, tableName, columns } = (req.body || {}) as {
      dbId?: string;
      tableName?: string;
      columns?: Array<{ name: string; type: 'TEXT' | 'INTEGER' | 'REAL' | 'BOOLEAN' | 'DATETIME'; notNull?: boolean; defaultValue?: string }>;
    };
    if (!tableName || !Array.isArray(columns) || columns.length === 0) {
      res.status(400).json({ error: 'tableName and at least one column are required.' });
      return;
    }
    try {
      const result = await createProjectDatabaseTable({
        projectId: req.params.id,
        workspaceId: req.auth!.workspaceId,
        dbId,
        tableName,
        columns,
      });
      recordAudit({
        workspaceId: req.auth!.workspaceId,
        actorId: req.auth!.userId,
        action: 'data.table_created',
        targetType: 'project',
        targetId: req.params.id,
        metadata: { tableName: result.tableName },
      });
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create table.' });
    }
  });

  app.post('/api/projects/:id/data/query', requireAuth('projects:edit'), async (req, res) => {
    const { dbId, sql } = (req.body || {}) as { dbId?: string; sql?: string };
    if (!sql?.trim()) {
      res.status(400).json({ error: 'SQL query is required.' });
      return;
    }
    try {
      const result = await executeProjectDatabaseQuery({
        projectId: req.params.id,
        workspaceId: req.auth!.workspaceId,
        dbId,
        sql,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'SQL execution failed.' });
    }
  });

  // ==========================================
  // 7C. BACKGROUND CRON JOBS & CLOUD WORKERS
  // ==========================================
  app.get('/api/projects/:id/jobs', requireAuth('projects:edit'), (req, res) => {
    try {
      res.json(listProjectJobs(req.params.id, req.auth!.workspaceId));
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Project not found.' });
    }
  });

  app.post('/api/projects/:id/jobs', requireAuth('runner:execute'), (req, res) => {
    const { name, cronExpr, actionType, actionConfig, enabled } = (req.body || {}) as {
      name?: string;
      cronExpr?: string;
      actionType?: 'sandbox_command' | 'hosted_http' | 'external_webhook';
      actionConfig?: { command?: string; path?: string; method?: string; body?: string; url?: string };
      enabled?: boolean;
    };
    try {
      const created = createProjectJob({
        projectId: req.params.id,
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        name: name || '',
        cronExpr: cronExpr || '',
        actionType: actionType || 'sandbox_command',
        actionConfig: actionConfig || {},
        enabled,
      });
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create job.' });
    }
  });

  app.patch('/api/projects/:id/jobs/:jobId', requireAuth('runner:execute'), (req, res) => {
    const { enabled, cronExpr } = (req.body || {}) as { enabled?: boolean; cronExpr?: string };
    try {
      const job = updateProjectJob({
        projectId: req.params.id,
        workspaceId: req.auth!.workspaceId,
        jobId: req.params.jobId,
        enabled,
        cronExpr,
      });
      res.json({ job });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update job.' });
    }
  });

  app.delete('/api/projects/:id/jobs/:jobId', requireAuth('runner:execute'), (req, res) => {
    try {
      deleteProjectJob(req.params.id, req.auth!.workspaceId, req.params.jobId);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to delete job.' });
    }
  });

  app.post('/api/projects/:id/jobs/:jobId/run', requireAuth('runner:execute'), async (req, res) => {
    const owns = db
      .prepare('SELECT id FROM project_jobs WHERE id = ? AND project_id = ? AND workspace_id = ?')
      .get(req.params.jobId, req.params.id, req.auth!.workspaceId);
    if (!owns) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    try {
      const run = await executeProjectJob(req.params.jobId, 'manual');
      res.json({ run });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Job execution failed.' });
    }
  });

  app.post('/api/jobs/:jobId/trigger', async (req, res) => {
    const headerSecret =
      String(req.headers['x-relay-job-secret'] || '').trim() ||
      (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7).trim() : '');
    if (!verifyJobWebhookSecret(req.params.jobId, headerSecret)) {
      res.status(401).json({ error: 'Invalid or missing x-relay-job-secret header.' });
      return;
    }
    try {
      const run = await executeProjectJob(req.params.jobId, 'webhook');
      res.json({ run });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Job trigger failed.' });
    }
  });

  app.get('/api/projects/:id/api-routes', requireAuth(), (req, res) => {
    const project = db
      .prepare('SELECT id, active_revision_id FROM projects WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as { id: string; active_revision_id: string | null } | undefined;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const files = project.active_revision_id
      ? getRevisionFiles(project.active_revision_id).map((f) => ({ path: f.path, content: f.content }))
      : [];
    const routes = extractApiRoutesFromFiles(files);
    res.json({ routes });
  });

  app.post('/api/projects/:id/api-test', requireAuth('preview:access'), async (req, res) => {
    const project = db
      .prepare('SELECT id FROM projects WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as { id: string } | undefined;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const { method, path: rawPath, body, previewRole } = (req.body || {}) as {
      method?: string;
      path?: string;
      body?: string;
      previewRole?: string;
    };

    const allowedMethods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
    const cleanMethod = String(method || 'GET').trim().toUpperCase();
    if (!allowedMethods.includes(cleanMethod)) {
      res.status(400).json({ error: 'Unsupported HTTP method.' });
      return;
    }

    const pathCheck = normalizeLocalPreviewTestPath(rawPath || '/');
    if (!pathCheck.ok) {
      res.status(400).json({ error: pathCheck.error });
      return;
    }

    const preview = db
      .prepare(`
        SELECT id, target_port, status
        FROM preview_sessions
        WHERE project_id = ? AND status IN ('running', 'ready') AND target_port > 0
        ORDER BY created_at DESC LIMIT 1
      `)
      .get(project.id) as { id: string; target_port: number; status: string } | undefined;

    if (!preview) {
      res.status(409).json({ error: 'Start the project Preview first so endpoints can be tested against a live server.' });
      return;
    }

    const targetUrl = `http://127.0.0.1:${preview.target_port}${pathCheck.path}`;
    const headers: Record<string, string> = {};
    if (['POST', 'PUT', 'PATCH'].includes(cleanMethod)) {
      headers['Content-Type'] = 'application/json';
    }
    if (previewRole && ['guest', 'user', 'admin'].includes(previewRole)) {
      headers['X-Relay-Preview-Role'] = previewRole;
    }

    const started = Date.now();
    try {
      const resp = await fetch(targetUrl, {
        method: cleanMethod,
        headers,
        body: ['POST', 'PUT', 'PATCH'].includes(cleanMethod) && body ? body : undefined,
        signal: AbortSignal.timeout(10_000),
      });
      const rawText = await resp.text();
      const truncated = rawText.length > 48_000;
      const responseHeaders: Record<string, string> = {};
      resp.headers.forEach((v, k) => {
        responseHeaders[k] = v;
      });
      res.json({
        status: resp.status,
        statusText: resp.statusText,
        durationMs: Date.now() - started,
        headers: responseHeaders,
        body: truncated ? rawText.slice(0, 48_000) : rawText,
        truncated,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Preview endpoint request failed.',
      });
    }
  });

  // ==========================================
  // 8. RUNS, TASKS, APPROVALS & ORCHESTRATION
  // ==========================================
  app.post('/api/runs', requireAuth('runs:dispatch'), async (req, res) => {
    const {
      projectId,
      teamId,
      prompt,
      mode,
      permissionMode,
      maxConcurrency,
      crossModelAdversarial,
      executionDiscipline,
      continuousRunRecovery,
      attachments: rawAttachments,
    } = req.body as {
      projectId?: string;
      teamId?: string;
      prompt?: string;
      mode?: 'plan' | 'build';
      permissionMode?: PermissionMode;
      maxConcurrency?: number;
      crossModelAdversarial?: boolean;
      executionDiscipline?: ExecutionDiscipline;
      continuousRunRecovery?: boolean;
      attachments?: unknown;
    };

    const attCheck = validateImageAttachments(rawAttachments);
    if (!attCheck.ok) {
      res.status(400).json({ error: attCheck.error });
      return;
    }
    const attachments = attCheck.attachments;
    const effectivePrompt = (prompt?.trim() || '') || (attachments.length > 0 ? 'Build UI and functionality matching the attached reference screenshot(s).' : '');

    if (!projectId || !effectivePrompt) {
      res.status(400).json({ error: 'projectId and prompt (or reference image) are required.' });
      return;
    }

    const resolvedTeamId =
      teamId ||
      (
        db
          .prepare('SELECT id FROM teams WHERE workspace_id = ? ORDER BY confirmed_at DESC, updated_at DESC LIMIT 1')
          .get(req.auth!.workspaceId) as { id: string } | undefined
      )?.id ||
      syncAutoTeamForWorkspace(req.auth!.workspaceId)?.teamId;

    if (!resolvedTeamId) {
      res.status(400).json({ error: 'Connect an active AI provider in Connections to assemble an agent team for builds.' });
      return;
    }

    const project = db
      .prepare('SELECT id FROM projects WHERE id = ? AND workspace_id = ?')
      .get(projectId, req.auth!.workspaceId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    try {
      const quotas = getConfigSection<Record<string, number>>('quotasAndBudgets', req.auth!.workspaceId);
      const maxAllowed = quotas.maxAllowedConcurrency ?? 12;
      const defaultConc = quotas.defaultMaxConcurrency ?? 4;
      const clampedConcurrency = Math.min(Math.max(1, Number(maxConcurrency) || defaultConc), maxAllowed);

      const started = await startOrchestrationRun({
        projectId,
        teamId: resolvedTeamId,
        prompt: effectivePrompt,
        mode: mode || 'build',
        permissionMode: permissionMode || 'bounded_auto',
        maxConcurrency: clampedConcurrency,
        userId: req.auth!.userId,
        crossModelAdversarial: crossModelAdversarial !== false,
        executionDiscipline: executionDiscipline ? normalizeExecutionDiscipline(executionDiscipline) : undefined,
        continuousRunRecovery,
        attachments,
      });

      res.status(201).json(started);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to start run.' });
    }
  });

  app.get('/api/runs/:id', requireAuth(), (req, res) => {
    const run = db
      .prepare(`
        SELECT r.* FROM runs r
        JOIN projects p ON r.project_id = p.id
        WHERE r.id = ? AND p.workspace_id = ?
      `)
      .get(req.params.id, req.auth!.workspaceId) as Record<string, unknown> | undefined;
    if (!run) {
      res.status(404).json({ error: 'Run not found.' });
      return;
    }

    const tasks = db.prepare('SELECT * FROM tasks WHERE run_id = ? ORDER BY created_at ASC').all(req.params.id);
    const events = db.prepare('SELECT * FROM run_events WHERE run_id = ? ORDER BY seq ASC LIMIT 500').all(req.params.id);
    const reviews = db.prepare('SELECT * FROM reviews WHERE run_id = ? ORDER BY created_at DESC').all(req.params.id);
    const approvals = db.prepare('SELECT * FROM approvals WHERE run_id = ? ORDER BY created_at DESC').all(req.params.id);
    const syncMessages = db.prepare('SELECT * FROM run_sync_messages WHERE run_id = ? ORDER BY created_at ASC').all(req.params.id);

    res.json({ run, tasks, events, reviews, approvals, syncMessages });
  });

  app.post('/api/runs/:id/sync-messages', requireAuth('runs:dispatch'), (req, res) => {
    const run = db
      .prepare(`
        SELECT r.id, r.project_id FROM runs r
        JOIN projects p ON r.project_id = p.id
        WHERE r.id = ? AND p.workspace_id = ?
      `)
      .get(req.params.id, req.auth!.workspaceId) as { id: string; project_id: string } | undefined;
    if (!run) {
      res.status(404).json({ error: 'Run not found.' });
      return;
    }
    const { kind, title, content, toAgentId, artifacts } = req.body as {
      kind?: 'contract' | 'handoff' | 'question' | 'status';
      title?: string;
      content?: string;
      toAgentId?: string | null;
      artifacts?: string[];
    };
    if (!title?.trim() || !content?.trim()) {
      res.status(400).json({ error: 'Title and content are required.' });
      return;
    }
    const id = newId('syn');
    const now = new Date().toISOString();
    const safeContent = redactSecrets(content.trim());
    db.prepare(`
      INSERT INTO run_sync_messages (id, run_id, task_id, from_agent_id, from_agent_name, to_agent_id, kind, title, content, artifacts_json, created_at)
      VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      run.id,
      req.auth!.userId,
      req.auth!.name,
      toAgentId || null,
      kind || 'contract',
      title.trim(),
      safeContent,
      JSON.stringify(artifacts ?? []),
      now
    );
    emitRunEvent({
      runId: run.id,
      actorType: 'user',
      actorId: req.auth!.userId,
      eventType: kind === 'contract' ? 'sync_contract_published' : 'agent_handoff',
      payload: { syncId: id, title: title.trim(), summary: safeContent.slice(0, 300), toAgentId: toAgentId || null },
    });
    res.status(201).json({ id, createdAt: now });
  });

  app.post('/api/runs/:id/cancel', requireAuth('runs:cancel'), async (req, res) => {
    const run = db
      .prepare(`
        SELECT r.id FROM runs r
        JOIN projects p ON r.project_id = p.id
        WHERE r.id = ? AND p.workspace_id = ?
      `)
      .get(req.params.id, req.auth!.workspaceId);
    if (!run) {
      res.status(404).json({ error: 'Run not found.' });
      return;
    }
    const stage = await requestRunCancellation(req.params.id);
    res.json({ ok: true, cancelStage: stage });
  });

  app.post('/api/runs/:id/resume', requireAuth('runs:dispatch'), async (req, res) => {
    const run = db
      .prepare(`
        SELECT r.id, r.status FROM runs r
        JOIN projects p ON r.project_id = p.id
        WHERE r.id = ? AND p.workspace_id = ?
      `)
      .get(req.params.id, req.auth!.workspaceId) as { id: string; status: string } | undefined;
    if (!run) {
      res.status(404).json({ error: 'Run not found.' });
      return;
    }
    try {
      const result = await resumeOrchestrationRun(run.id, req.auth!.userId);
      res.json({ ok: true, status: result.status, resumedTasks: result.resumedTasks });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to resume run.' });
    }
  });

  app.post('/api/runs/:id/retry', requireAuth('runs:dispatch'), async (req, res) => {
    const run = db
      .prepare(`
        SELECT r.id FROM runs r
        JOIN projects p ON r.project_id = p.id
        WHERE r.id = ? AND p.workspace_id = ?
      `)
      .get(req.params.id, req.auth!.workspaceId) as { id: string } | undefined;
    if (!run) {
      res.status(404).json({ error: 'Run not found.' });
      return;
    }

    const { teamId } = (req.body || {}) as { teamId?: string };
    try {
      const started = await retryOrchestrationRun(run.id, req.auth!.userId, teamId);
      res.status(201).json(started);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to retry run.' });
    }
  });

  app.patch('/api/runs/:id/concurrency', requireAuth('runs:dispatch'), (req, res) => {
    const { maxConcurrency } = req.body as { maxConcurrency?: number };
    const quotas = getConfigSection<Record<string, number>>('quotasAndBudgets', req.auth!.workspaceId);
    const clamped = Math.min(Math.max(1, Number(maxConcurrency) || 1), quotas.maxAllowedConcurrency ?? 12);
    db.prepare(`
      UPDATE runs SET max_concurrency = ?, updated_at = ?
      WHERE id = ? AND project_id IN (SELECT id FROM projects WHERE workspace_id = ?)
    `).run(clamped, new Date().toISOString(), req.params.id, req.auth!.workspaceId);
    emitRunEvent({
      runId: req.params.id,
      actorType: 'user',
      actorId: req.auth!.userId,
      eventType: 'concurrency_updated',
      payload: { maxConcurrency: clamped },
    });
    res.json({ ok: true, maxConcurrency: clamped });
  });

  app.post('/api/approvals/:id/decide', requireAuth('approvals:decide'), async (req, res) => {
    const { decision, rationale } = req.body as { decision?: 'approved' | 'rejected'; rationale?: string };
    if (decision !== 'approved' && decision !== 'rejected') {
      res.status(400).json({ error: 'Decision must be approved or rejected.' });
      return;
    }
    const approval = db
      .prepare('SELECT * FROM approvals WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as { id: string; run_id: string | null; status: string } | undefined;
    if (!approval || approval.status !== 'pending') {
      res.status(404).json({ error: 'Pending approval not found.' });
      return;
    }

    const now = new Date().toISOString();
    db.prepare('UPDATE approvals SET status = ?, decided_by = ?, rationale = ?, decided_at = ? WHERE id = ?').run(
      decision,
      req.auth!.userId,
      rationale || '',
      now,
      approval.id
    );

    if (approval.run_id) {
      emitRunEvent({
        runId: approval.run_id,
        actorType: 'user',
        actorId: req.auth!.userId,
        eventType: 'approval_decided',
        payload: { approvalId: approval.id, decision, rationale },
      });
      if (decision === 'approved') {
        await resumeRunAfterApproval(approval.run_id);
      } else {
        await requestRunCancellation(approval.run_id);
      }
    }

    res.json({ ok: true, decision });
  });

  // ==========================================
  // 9. MEMORY ARCHITECTURE
  // ==========================================
  app.get('/api/memory', requireAuth(), (req, res) => {
    const { projectId = '', scope = '', search = '' } = req.query as Record<string, string>;
    const rows = db
      .prepare('SELECT * FROM memory_items WHERE workspace_id = ? AND archived = 0 ORDER BY pinned DESC, updated_at DESC')
      .all(req.auth!.workspaceId) as Array<Record<string, unknown>>;

    const mapped: MemoryItem[] = rows.map((r) => ({
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      projectId: r.project_id ? String(r.project_id) : null,
      runId: r.run_id ? String(r.run_id) : null,
      agentId: r.agent_id ? String(r.agent_id) : null,
      scope: r.scope as MemoryItem['scope'],
      type: r.type as MemoryItem['type'],
      title: String(r.title),
      content: String(r.content),
      sourceType: r.source_type as MemoryItem['sourceType'],
      sourceRef: String(r.source_ref || ''),
      sourceRevisionId: r.source_revision_id ? String(r.source_revision_id) : null,
      confidence: Number(r.confidence),
      verified: Boolean(r.verified),
      pinned: Boolean(r.pinned),
      archived: Boolean(r.archived),
      supersededBy: r.superseded_by ? String(r.superseded_by) : null,
      tags: safeJsonParse<string[]>(String(r.tags_json || '[]'), []),
      createdBy: String(r.created_by),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));

    const authorized = projectId
      ? filterAuthorizedMemories(mapped, {
          workspaceId: req.auth!.workspaceId,
          projectId,
          includeWorkspaceReusable: true,
        })
      : mapped.filter((m) => m.scope !== 'agent_private');

    const filtered = authorized.filter((m) => {
      if (scope && m.scope !== scope) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        if (!`${m.title} ${m.content} ${m.type}`.toLowerCase().includes(q)) return false;
      }
      return true;
    });

    res.json({ items: filtered });
  });

  app.post('/api/memory', requireAuth('memory:write'), (req, res) => {
    const { projectId, scope, type, title, content, pinned, tags } = req.body as Partial<MemoryItem>;
    if (!title?.trim() || !content?.trim()) {
      res.status(400).json({ error: 'Memory title and content are required.' });
      return;
    }
    const id = newId('mem');
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO memory_items (id, workspace_id, project_id, scope, type, title, content, source_type, source_ref, confidence, verified, pinned, tags_json, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'user', 'manual_entry', 1.0, 1, ?, ?, ?, ?, ?)
    `).run(
      id,
      req.auth!.workspaceId,
      projectId || null,
      scope || 'project_persistent',
      type || 'approved_decision',
      title.trim(),
      content.trim(),
      pinned ? 1 : 0,
      JSON.stringify(tags ?? []),
      req.auth!.userId,
      now,
      now
    );
    res.status(201).json({ id });
  });

  app.patch('/api/memory/:id', requireAuth('memory:write'), (req, res) => {
    const { title, content, pinned, verified, scope, archived } = req.body as Partial<MemoryItem>;
    const existing = db
      .prepare('SELECT id FROM memory_items WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId);
    if (!existing) {
      res.status(404).json({ error: 'Memory item not found.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(`
      UPDATE memory_items
      SET title = COALESCE(?, title),
          content = COALESCE(?, content),
          pinned = COALESCE(?, pinned),
          verified = COALESCE(?, verified),
          scope = COALESCE(?, scope),
          archived = COALESCE(?, archived),
          updated_at = ?
      WHERE id = ?
    `).run(
      title ?? null,
      content ?? null,
      pinned !== undefined ? (pinned ? 1 : 0) : null,
      verified !== undefined ? (verified ? 1 : 0) : null,
      scope ?? null,
      archived !== undefined ? (archived ? 1 : 0) : null,
      now,
      req.params.id
    );
    res.json({ ok: true });
  });

  app.delete('/api/memory/:id', requireAuth('memory:delete'), (req, res) => {
    const info = db
      .prepare('DELETE FROM memory_items WHERE id = ? AND workspace_id = ?')
      .run(req.params.id, req.auth!.workspaceId);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Memory item not found.' });
      return;
    }
    res.json({ ok: true, retentionNote: 'Removed from active retrieval index immediately. Historical run event snapshots remain immutable until backup expiration.' });
  });

  // ==========================================
  // 10. SANDBOXES, TERMINAL EXECUTIONS & PREVIEWS
  // ==========================================
  app.post('/api/projects/:id/sandboxes', requireAuth('runner:execute'), (req, res) => {
    const project = db
      .prepare('SELECT id, workspace_id, stack_profile_id, active_revision_id FROM projects WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as
      | { id: string; workspace_id: string; stack_profile_id: string; active_revision_id: string | null }
      | undefined;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const sbx = provisionSandbox({
      projectId: project.id,
      workspaceId: project.workspace_id,
      runId: null,
      agentId: null,
      branchName: 'main',
      runtimeProfileId: project.stack_profile_id,
      baseRevisionId: project.active_revision_id,
    });
    res.status(201).json(sbx);
  });

  app.post('/api/sandboxes/:id/exec', requireAuth('runner:execute'), async (req, res) => {
    const { command, cwd } = req.body as { command?: string; cwd?: string };
    if (!command?.trim()) {
      res.status(400).json({ error: 'Command is required.' });
      return;
    }
    const sbx = db
      .prepare(`
        SELECT s.id, s.project_id, p.active_revision_id
        FROM sandboxes s
        JOIN projects p ON s.project_id = p.id
        WHERE s.id = ? AND p.workspace_id = ?
      `)
      .get(req.params.id, req.auth!.workspaceId) as { id: string; project_id: string; active_revision_id: string | null } | undefined;
    if (!sbx) {
      res.status(404).json({ error: 'Sandbox not found.' });
      return;
    }
    const result = await executeInSandbox({
      sandboxId: sbx.id,
      command: command.trim(),
      cwdRelative: cwd,
      actorType: 'user',
      actorId: req.auth!.userId,
      revisionId: sbx.active_revision_id,
    });
    res.json(result);
  });

  app.post('/api/sandboxes/:id/kill', requireAuth('runner:execute'), (req, res) => {
    const sbx = db
      .prepare(`
        SELECT s.id
        FROM sandboxes s
        JOIN projects p ON s.project_id = p.id
        WHERE s.id = ? AND p.workspace_id = ?
      `)
      .get(req.params.id, req.auth!.workspaceId) as { id: string } | undefined;
    if (!sbx) {
      res.status(404).json({ error: 'Sandbox not found.' });
      return;
    }
    const killed = killSandboxProcess(sbx.id);
    res.json({ ok: true, killed });
  });

  app.get('/api/sandboxes/:id/takeover', requireAuth('runner:execute'), (req, res) => {
    const sbx = db
      .prepare(`
        SELECT s.id, s.project_id, s.user_takeover, s.user_takeover_by, s.user_takeover_at
        FROM sandboxes s
        JOIN projects p ON s.project_id = p.id
        WHERE s.id = ? AND p.workspace_id = ?
      `)
      .get(req.params.id, req.auth!.workspaceId) as
      | { id: string; project_id: string; user_takeover: number; user_takeover_by: string | null; user_takeover_at: string | null }
      | undefined;
    if (!sbx) {
      res.status(404).json({ error: 'Sandbox not found.' });
      return;
    }
    res.json({
      active: sbx.user_takeover === 1,
      sandboxId: sbx.id,
      userId: sbx.user_takeover_by,
      at: sbx.user_takeover_at,
    });
  });

  app.post('/api/sandboxes/:id/takeover', requireAuth('runner:execute'), (req, res) => {
    const { active } = (req.body || {}) as { active?: boolean };
    const sbx = db
      .prepare(`
        SELECT s.id, s.project_id
        FROM sandboxes s
        JOIN projects p ON s.project_id = p.id
        WHERE s.id = ? AND p.workspace_id = ?
      `)
      .get(req.params.id, req.auth!.workspaceId) as { id: string; project_id: string } | undefined;
    if (!sbx) {
      res.status(404).json({ error: 'Sandbox not found.' });
      return;
    }
    const next = setSandboxTakeover({
      sandboxId: sbx.id,
      active: Boolean(active),
      userId: req.auth!.userId,
    });
    recordAudit({
      workspaceId: req.auth!.workspaceId,
      actorId: req.auth!.userId,
      action: active ? 'sandbox.takeover_enabled' : 'sandbox.takeover_released',
      targetType: 'sandbox',
      targetId: sbx.id,
      metadata: { projectId: sbx.project_id },
    });
    res.json(next);
  });

  app.post('/api/projects/:id/previews', requireAuth('preview:publish'), async (req, res) => {
    const project = db
      .prepare('SELECT id, workspace_id, active_revision_id, stack_profile_id FROM projects WHERE id = ? AND workspace_id = ?')
      .get(req.params.id, req.auth!.workspaceId) as
      | { id: string; workspace_id: string; active_revision_id: string | null; stack_profile_id: string }
      | undefined;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const { sandboxId, startCommand, serviceName } = req.body as {
      sandboxId?: string;
      startCommand?: string;
      serviceName?: string;
    };

    let targetSbxId = '';
    if (sandboxId) {
      const owned = db
        .prepare('SELECT id FROM sandboxes WHERE id = ? AND project_id = ?')
        .get(sandboxId, project.id) as { id: string } | undefined;
      if (owned) {
        targetSbxId = owned.id;
        syncSandboxToRevision(targetSbxId, project.active_revision_id);
      }
    }

    if (!targetSbxId) {
      targetSbxId = provisionSandbox({
        projectId: project.id,
        workspaceId: project.workspace_id,
        runId: null,
        agentId: null,
        branchName: 'main',
        runtimeProfileId: project.stack_profile_id,
        baseRevisionId: project.active_revision_id,
      }).id;
    }

    stopAllProjectPreviews(project.id);

    const session = await startPreviewSession({
      projectId: project.id,
      workspaceId: project.workspace_id,
      runId: null,
      sandboxId: targetSbxId,
      revisionId: project.active_revision_id,
      serviceName,
      startCommand,
      createdBy: req.auth!.userId,
    });

    res.status(201).json(session);
  });

  app.post('/api/previews/:sessionId/stop', requireAuth('preview:publish'), (req, res) => {
    const sess = db
      .prepare(`
        SELECT ps.id FROM preview_sessions ps
        JOIN projects p ON ps.project_id = p.id
        WHERE ps.id = ? AND p.workspace_id = ?
      `)
      .get(req.params.sessionId, req.auth!.workspaceId);
    if (!sess) {
      res.status(404).json({ error: 'Preview session not found.' });
      return;
    }
    stopPreviewSession(req.params.sessionId);
    res.json({ ok: true });
  });

  app.get('/api/previews/:sessionId/logs', requireAuth('preview:access'), (req, res) => {
    const sess = db
      .prepare(`
        SELECT ps.id FROM preview_sessions ps
        JOIN projects p ON ps.project_id = p.id
        WHERE ps.id = ? AND p.workspace_id = ?
      `)
      .get(req.params.sessionId, req.auth!.workspaceId);
    if (!sess) {
      res.status(404).json({ error: 'Preview session not found.' });
      return;
    }
    res.json({ logs: getPreviewLogs(req.params.sessionId) });
  });

  app.post('/api/previews/:sessionId/inspect', requireAuth('preview:access'), async (req, res) => {
    const sess = db
      .prepare(`
        SELECT ps.id, ps.revision_id FROM preview_sessions ps
        JOIN projects p ON ps.project_id = p.id
        WHERE ps.id = ? AND p.workspace_id = ?
      `)
      .get(req.params.sessionId, req.auth!.workspaceId) as { id: string; revision_id: string | null } | undefined;
    if (!sess) {
      res.status(404).json({ error: 'Preview session not found.' });
      return;
    }
    const { path: targetPath } = req.body as { path?: string };
    const report = await inspectPreviewInBrowser({
      sessionId: sess.id,
      revisionId: sess.revision_id,
      path: targetPath || '/',
    });
    res.json(report);
  });

  // Serve agent inspection screenshot artifacts securely to workspace members
  app.get('/api/artifacts/:filename', requireAuth('preview:access'), (req, res) => {
    const safe = resolveSafePath(ARTIFACTS_DIR, req.params.filename);
    if (!safe.ok || !fs.existsSync(safe.fullPath)) {
      res.status(404).json({ error: 'Artifact not found.' });
      return;
    }
    res.sendFile(safe.fullPath);
  });

  // Authenticated reverse proxy for live preview sessions
  app.use('/preview/:sessionId', requireAuth('preview:access'), (req, res) => {
    const session = db
      .prepare(`
        SELECT ps.id, ps.target_port, ps.status, ps.expires_at
        FROM preview_sessions ps
        JOIN projects p ON ps.project_id = p.id
        WHERE ps.id = ? AND p.workspace_id = ?
      `)
      .get(req.params.sessionId, req.auth!.workspaceId) as
      | { id: string; target_port: number; status: string; expires_at: string }
      | undefined;

    if (!session) {
      res.status(403).json({ error: 'Preview session not found or unauthorized for your workspace.' });
      return;
    }
    const rawPathOnly = req.originalUrl.split('?')[0];
    if (req.method === 'GET' && rawPathOnly === `/preview/${session.id}`) {
      const qIdx = req.originalUrl.indexOf('?');
      const qs = qIdx >= 0 ? req.originalUrl.slice(qIdx) : '';
      res.redirect(302, `/preview/${session.id}/${qs}`);
      return;
    }
    proxyPreviewRequest(req, res, session);
  });

  // ==========================================
  // 11. USAGE & AUDIT LOGS
  // ==========================================
  app.get('/api/usage', requireAuth(), (req, res) => {
    const runs = db
      .prepare(`
        SELECT r.id, r.project_id, p.name as project_name, r.status, r.usage_json, r.budget_json, r.created_at
        FROM runs r
        JOIN projects p ON r.project_id = p.id
        WHERE p.workspace_id = ?
        ORDER BY r.created_at DESC LIMIT 50
      `)
      .all(req.auth!.workspaceId);
    res.json({ runs });
  });

  app.get('/api/audit', requireAuth('audit:read'), (req, res) => {
    const logs = db
      .prepare('SELECT * FROM audit_logs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 100')
      .all(req.auth!.workspaceId);
    res.json({ logs });
  });

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, time: new Date().toISOString() });
  });

  // ==========================================
  // 12. HTTP + WEBSOCKET + VITE MIDDLEWARE
  // ==========================================
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (!url.pathname.startsWith('/ws/')) {
      return; // let Vite or other handlers handle non-/ws/ paths if any
    }

    const token = url.searchParams.get('token') || parseCookies(request.headers.cookie).uab_session || '';
    if (!token) {
      socket.destroy();
      return;
    }

    const requestedWsId = (url.searchParams.get('workspaceId') || '').trim();
    const sessionRow = requestedWsId
      ? (db
          .prepare(`
            SELECT s.user_id, s.expires_at, wm.workspace_id, wm.capabilities_json
            FROM sessions s
            JOIN workspace_members wm ON s.user_id = wm.user_id
            WHERE s.token_hash = ? AND wm.workspace_id = ? AND wm.status = 'active'
            LIMIT 1
          `)
          .get(hashToken(token), requestedWsId) as
          | { user_id: string; expires_at: string; workspace_id: string; capabilities_json: string }
          | undefined)
      : (db
          .prepare(`
            SELECT s.user_id, s.expires_at, wm.workspace_id, wm.capabilities_json
            FROM sessions s
            JOIN workspace_members wm ON s.user_id = wm.user_id
            WHERE s.token_hash = ? AND wm.status = 'active'
            ORDER BY wm.created_at ASC
            LIMIT 1
          `)
          .get(hashToken(token)) as
          | { user_id: string; expires_at: string; workspace_id: string; capabilities_json: string }
          | undefined);

    if (!sessionRow || new Date(sessionRow.expires_at).getTime() < Date.now()) {
      socket.destroy();
      return;
    }

    const caps = safeJsonParse<string[]>(sessionRow.capabilities_json, []);

    if (url.pathname.startsWith('/ws/terminal/')) {
      if (!hasCapability(caps, 'runner:execute')) {
        socket.destroy();
        return;
      }
      const sandboxId = url.pathname.replace('/ws/terminal/', '');
      const sbx = db
        .prepare('SELECT s.id FROM sandboxes s JOIN projects p ON s.project_id = p.id WHERE s.id = ? AND p.workspace_id = ?')
        .get(sandboxId, sessionRow.workspace_id);
      if (!sbx) {
        socket.destroy();
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        attachInteractiveTerminal(ws, sandboxId, sessionRow.user_id);
      });
      return;
    }

    if (url.pathname.startsWith('/ws/runs/')) {
      const runId = url.pathname.replace('/ws/runs/', '');
      const run = db
        .prepare('SELECT r.id FROM runs r JOIN projects p ON r.project_id = p.id WHERE r.id = ? AND p.workspace_id = ?')
        .get(runId, sessionRow.workspace_id);
      if (!run) {
        socket.destroy();
        return;
      }
      const afterSeq = Number(url.searchParams.get('afterSeq') || '0');
      wss.handleUpgrade(request, socket, head, (ws) => {
        subscribeRunSocket(runId, ws, Number.isFinite(afterSeq) ? afterSeq : 0);
      });
      return;
    }

    socket.destroy();
  });

  // Live Hosted Applications (supports both full-stack dynamic servers and static bundles with cookie/auth isolation)
  app.use('/hosted/:projectId', (req, res) => {
    void serveOrProxyHostedProject(req, res, req.params.projectId);
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          const base = path.basename(filePath);
          if (base === 'sw.js' || base === 'manifest.webmanifest' || base.startsWith('workbox-')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
          if (base === 'sw.js') {
            res.setHeader('Service-Worker-Allowed', '/');
          }
        },
      })
    );
    app.get('*', (req, res) => {
      if (
        req.path.startsWith('/api/') ||
        req.path.startsWith('/preview/') ||
        req.path.startsWith('/hosted/') ||
        req.path.startsWith('/ws/') ||
        req.path.startsWith('/.well-known/')
      ) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false, allowedHosts: true },
      appType: 'spa',
    });
    // HMR is intentionally disabled in this environment; keep Vite's dev client helpers
    // without attempting a dead WebSocket handshake to port 24678.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result?.code) {
          next();
          return;
        }
        const patched = result.code
          .replace(/transport\.connect\(createHMRHandler\(handleMessage\)\);?/g, '/* HMR disabled */')
          .replace(/throw new SendBeforeConnectError\("send was called before connect"\);?/g, 'return;')
          .replace(/ws\.send\(JSON\.stringify\(data\)\);?/g, 'ws?.readyState === 1 && ws.send(JSON.stringify(data));');
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(patched);
      } catch {
        next();
      }
    });
    app.use((req, res, next) => {
      if (
        req.path.startsWith('/api/') ||
        req.path.startsWith('/preview/') ||
        req.path.startsWith('/hosted/') ||
        req.path.startsWith('/ws/') ||
        req.path.startsWith('/.well-known/')
      ) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      next();
    });
    app.use(vite.middlewares);
  }

  const PORT = Number(process.env.PORT || 3000) || 3000;
  cleanupOrphanedSandboxPort3000Processes();

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${PORT} is already in use by another process. Stop the conflicting listener and restart Relay.`);
    } else {
      console.error('HTTP server error:', redactSecrets(String(err)));
    }
    process.exit(1);
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Universal Agent Bridge listening on http://0.0.0.0:${PORT}`);
  });
}

bootstrapServer().catch((err) => {
  console.error('Failed to start Universal Agent Bridge server:', redactSecrets(String(err)));
  process.exit(1);
});
