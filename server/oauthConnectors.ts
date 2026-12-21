import crypto from 'node:crypto';
import type { Request } from 'express';
import { decryptSecret, encryptSecret, newId } from './crypto';
import { getDb, recordAudit, safeJsonParse, upsertProjectSecret } from './db';
import {
  SAAS_OAUTH_PROVIDERS,
  buildOAuthAuthorizeUrl,
  isSaasOAuthProvider,
  resolveOAuthRedirectUri,
} from '../src/core/saasOAuth';
import { redactSecrets } from '../src/core/security';
import type { SaasConnectorId, SaasConnectorRecord, SaasOAuthProviderId, SaasProviderReadiness } from '../src/core/types';

export function getRequestOrigin(req: Request): string {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || (req.secure ? 'https' : 'http');
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '127.0.0.1:3000').split(',')[0].trim();
  return `${proto}://${host}`;
}

export function getOAuthCredentials(provider: SaasOAuthProviderId): { clientId: string; clientSecret: string } | null {
  const meta = SAAS_OAUTH_PROVIDERS[provider];
  const clientId = String(process.env[meta.envClientIdKey] || '').trim();
  const clientSecret = String(process.env[meta.envClientSecretKey] || '').trim();
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

export function getSaasProvidersReadiness(req?: Request): SaasProviderReadiness[] {
  const origin = req ? getRequestOrigin(req) : '';
  const configuredAppUrl = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
  return (Object.keys(SAAS_OAUTH_PROVIDERS) as SaasOAuthProviderId[]).map((provider) => {
    const meta = SAAS_OAUTH_PROVIDERS[provider];
    const creds = getOAuthCredentials(provider);
    const dynamicCallback = origin ? `${origin}/api/oauth/${provider}/callback` : null;
    const appUrlCallback = configuredAppUrl ? `${configuredAppUrl}/api/oauth/${provider}/callback` : null;
    const callbackPaths = Array.from(
      new Set([dynamicCallback, appUrlCallback].filter((v): v is string => Boolean(v)))
    );
    return {
      provider,
      name: meta.name,
      description: meta.description,
      configured: Boolean(creds),
      envClientIdKey: meta.envClientIdKey,
      envClientSecretKey: meta.envClientSecretKey,
      scopes: meta.scopes,
      callbackPaths,
    };
  });
}

export function listWorkspaceSaasConnectors(workspaceId: string): SaasConnectorRecord[] {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT id, workspace_id, provider, account_label, external_account_id, scope,
             meta_json, status, connected_at, updated_at
      FROM saas_connectors
      WHERE workspace_id = ? AND status != 'disconnected'
      ORDER BY updated_at DESC
    `)
    .all(workspaceId) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    provider: String(r.provider) as SaasConnectorId,
    accountLabel: String(r.account_label),
    externalAccountId: r.external_account_id ? String(r.external_account_id) : null,
    scope: String(r.scope || ''),
    status: (String(r.status || 'active') as SaasConnectorRecord['status']),
    meta: safeJsonParse<Record<string, unknown>>(String(r.meta_json || '{}'), {}),
    connectedAt: String(r.connected_at),
    updatedAt: String(r.updated_at),
  }));
}

export function getSaasConnectorAccessToken(workspaceId: string, provider: SaasConnectorId): string | null {
  const db = getDb();
  const row = db
    .prepare(`
      SELECT encrypted_access_token, access_iv, access_tag
      FROM saas_connectors
      WHERE workspace_id = ? AND provider = ? AND status = 'active'
    `)
    .get(workspaceId, provider) as
    | { encrypted_access_token: string; access_iv: string; access_tag: string }
    | undefined;
  if (!row) return null;
  try {
    return decryptSecret(row.encrypted_access_token, row.access_iv, row.access_tag);
  } catch {
    return null;
  }
}

export function upsertSaasConnector(params: {
  workspaceId: string;
  userId: string;
  provider: SaasConnectorId;
  accountLabel: string;
  externalAccountId?: string | null;
  scope?: string;
  accessToken: string;
  refreshToken?: string | null;
  meta?: Record<string, unknown>;
}): SaasConnectorRecord {
  const db = getDb();
  const now = new Date().toISOString();
  const encAccess = encryptSecret(params.accessToken);
  const encRefresh = params.refreshToken ? encryptSecret(params.refreshToken) : null;
  const id = newId('con');

  db.prepare(`
    INSERT INTO saas_connectors (
      id, workspace_id, provider, account_label, external_account_id, scope,
      encrypted_access_token, access_iv, access_tag,
      encrypted_refresh_token, refresh_iv, refresh_tag,
      meta_json, status, connected_by, connected_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
    ON CONFLICT(workspace_id, provider) DO UPDATE SET
      account_label = excluded.account_label,
      external_account_id = excluded.external_account_id,
      scope = excluded.scope,
      encrypted_access_token = excluded.encrypted_access_token,
      access_iv = excluded.access_iv,
      access_tag = excluded.access_tag,
      encrypted_refresh_token = excluded.encrypted_refresh_token,
      refresh_iv = excluded.refresh_iv,
      refresh_tag = excluded.refresh_tag,
      meta_json = excluded.meta_json,
      status = 'active',
      connected_by = excluded.connected_by,
      updated_at = excluded.updated_at
  `).run(
    id,
    params.workspaceId,
    params.provider,
    params.accountLabel,
    params.externalAccountId || null,
    params.scope || '',
    encAccess.ciphertext,
    encAccess.iv,
    encAccess.tag,
    encRefresh?.ciphertext || null,
    encRefresh?.iv || null,
    encRefresh?.tag || null,
    JSON.stringify(params.meta ?? {}),
    params.userId,
    now,
    now
  );

  recordAudit({
    workspaceId: params.workspaceId,
    actorId: params.userId,
    action: 'saas_connector.connected',
    targetType: 'saas_connector',
    targetId: params.provider,
    metadata: { accountLabel: params.accountLabel, externalAccountId: params.externalAccountId || null },
  });

  return listWorkspaceSaasConnectors(params.workspaceId).find((c) => c.provider === params.provider)!;
}

export function disconnectSaasConnector(workspaceId: string, provider: string, userId: string): void {
  const db = getDb();
  db.prepare(`
    UPDATE saas_connectors
    SET status = 'disconnected', encrypted_access_token = '', access_iv = '', access_tag = '',
        encrypted_refresh_token = NULL, refresh_iv = NULL, refresh_tag = NULL, updated_at = ?
    WHERE workspace_id = ? AND provider = ?
  `).run(new Date().toISOString(), workspaceId, provider);
  recordAudit({
    workspaceId,
    actorId: userId,
    action: 'saas_connector.disconnected',
    targetType: 'saas_connector',
    targetId: provider,
  });
}

export function createOAuthAuthorizationStart(params: {
  provider: string;
  workspaceId: string;
  userId: string;
  requestOrigin: string;
}): { ok: true; url: string; redirectUri: string } | { ok: false; status: number; error: string } {
  if (!isSaasOAuthProvider(params.provider)) {
    return { ok: false, status: 400, error: `Unsupported OAuth provider "${params.provider}".` };
  }
  const meta = SAAS_OAUTH_PROVIDERS[params.provider];
  const creds = getOAuthCredentials(params.provider);
  if (!creds) {
    return {
      ok: false,
      status: 400,
      error: `${meta.name} 1-click OAuth is not configured on this server. Set ${meta.envClientIdKey} and ${meta.envClientSecretKey} in environment variables.`,
    };
  }

  const redir = resolveOAuthRedirectUri({
    provider: params.provider,
    appUrl: process.env.APP_URL,
    requestOrigin: params.requestOrigin,
  });
  if (!redir.ok) {
    return { ok: false, status: 400, error: redir.error };
  }

  const state = crypto.randomBytes(24).toString('base64url');
  let codeVerifier: string | null = null;
  let codeChallenge: string | undefined;
  if (meta.supportsPkce) {
    codeVerifier = crypto.randomBytes(32).toString('base64url');
    codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  }

  const db = getDb();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();
  db.prepare('DELETE FROM oauth_states WHERE expires_at < ?').run(now.toISOString());
  db.prepare(`
    INSERT INTO oauth_states (state, workspace_id, user_id, provider, redirect_uri, code_verifier, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(state, params.workspaceId, params.userId, params.provider, redir.redirectUri, codeVerifier, expiresAt, now.toISOString());

  const url = buildOAuthAuthorizeUrl({
    provider: params.provider,
    clientId: creds.clientId,
    redirectUri: redir.redirectUri,
    state,
    codeChallenge,
  });

  return { ok: true, url, redirectUri: redir.redirectUri };
}

export async function handleOAuthCallbackExchange(params: {
  provider: string;
  code?: string;
  state?: string;
  error?: string;
  errorDescription?: string;
}): Promise<{ ok: true; provider: SaasOAuthProviderId; accountLabel: string } | { ok: false; error: string }> {
  if (params.error) {
    return { ok: false, error: params.errorDescription || params.error };
  }
  if (!isSaasOAuthProvider(params.provider)) {
    return { ok: false, error: 'Unsupported OAuth provider.' };
  }
  const code = String(params.code || '').trim();
  const state = String(params.state || '').trim();
  if (!code || !state) {
    return { ok: false, error: 'Missing OAuth code or state parameter.' };
  }

  const db = getDb();
  const stateRow = db
    .prepare('SELECT * FROM oauth_states WHERE state = ? AND provider = ?')
    .get(state, params.provider) as
    | {
        state: string;
        workspace_id: string;
        user_id: string;
        provider: string;
        redirect_uri: string;
        code_verifier: string | null;
        expires_at: string;
      }
    | undefined;

  if (!stateRow) {
    return { ok: false, error: 'Invalid or already used OAuth state.' };
  }
  db.prepare('DELETE FROM oauth_states WHERE state = ?').run(state);

  if (new Date(stateRow.expires_at).getTime() < Date.now()) {
    return { ok: false, error: 'OAuth authorization session expired. Please try connecting again.' };
  }

  const creds = getOAuthCredentials(params.provider);
  if (!creds) {
    return { ok: false, error: 'Server OAuth client credentials are missing.' };
  }

  const meta = SAAS_OAUTH_PROVIDERS[params.provider];
  const form = new URLSearchParams();
  form.set('grant_type', 'authorization_code');
  form.set('client_id', creds.clientId);
  form.set('client_secret', creds.clientSecret);
  form.set('code', code);
  form.set('redirect_uri', stateRow.redirect_uri);
  if (stateRow.code_verifier) {
    form.set('code_verifier', stateRow.code_verifier);
  }

  const tokenResp = await fetch(meta.tokenUrl, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
    signal: AbortSignal.timeout(15000),
  });

  const tokenData = (await tokenResp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!tokenResp.ok || !tokenData.access_token) {
    const errMsg = String(
      tokenData.error_description || tokenData.error || `OAuth token exchange failed (HTTP ${tokenResp.status}).`
    );
    return { ok: false, error: redactSecrets(errMsg) };
  }

  const accessToken = String(tokenData.access_token);
  const refreshToken = tokenData.refresh_token ? String(tokenData.refresh_token) : null;
  const scope = String(tokenData.scope || meta.scopes.join(' '));

  let accountLabel = `${meta.name} Account`;
  let externalAccountId: string | null = null;
  const connectorMeta: Record<string, unknown> = {};

  if (params.provider === 'github') {
    const uResp = await fetch('https://api.github.com/user', {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Relay-Studio',
      },
      signal: AbortSignal.timeout(10000),
    });
    if (uResp.ok) {
      const userJson = (await uResp.json().catch(() => ({}))) as { login?: string; id?: number; avatar_url?: string };
      if (userJson.login) accountLabel = `@${userJson.login}`;
      if (userJson.id) externalAccountId = String(userJson.id);
      if (userJson.avatar_url) connectorMeta.avatarUrl = userJson.avatar_url;
    }
  } else if (params.provider === 'supabase') {
    const orgResp = await fetch('https://api.supabase.com/v1/organizations', {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10000),
    });
    if (orgResp.ok) {
      const orgs = (await orgResp.json().catch(() => [])) as Array<{ id?: string; name?: string }>;
      if (Array.isArray(orgs) && orgs.length > 0) {
        accountLabel = orgs[0].name || 'Supabase Org';
        externalAccountId = orgs[0].id || null;
        connectorMeta.organizations = orgs.slice(0, 10);
      }
    }
  } else if (params.provider === 'stripe') {
    externalAccountId = tokenData.stripe_user_id ? String(tokenData.stripe_user_id) : null;
    accountLabel = externalAccountId ? `Stripe (${externalAccountId})` : 'Stripe Connected Account';
    if (tokenData.stripe_publishable_key) {
      connectorMeta.publishableKey = String(tokenData.stripe_publishable_key);
    }
    if (typeof tokenData.livemode === 'boolean') {
      connectorMeta.livemode = tokenData.livemode;
    }
  } else if (params.provider === 'vercel') {
    const vResp = await fetch('https://api.vercel.com/v2/user', {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10000),
    });
    if (vResp.ok) {
      const vJson = (await vResp.json().catch(() => ({}))) as { user?: { username?: string; email?: string; id?: string } };
      accountLabel = vJson.user?.username || vJson.user?.email || 'Vercel Account';
      externalAccountId = vJson.user?.id || null;
    }
    if (tokenData.team_id) connectorMeta.teamId = String(tokenData.team_id);
  }

  upsertSaasConnector({
    workspaceId: stateRow.workspace_id,
    userId: stateRow.user_id,
    provider: params.provider,
    accountLabel,
    externalAccountId,
    scope,
    accessToken,
    refreshToken,
    meta: connectorMeta,
  });

  return { ok: true, provider: params.provider, accountLabel };
}

export function renderOAuthPopupHtml(result: {
  ok: boolean;
  provider: string;
  targetOrigin?: string;
  accountLabel?: string;
  error?: string;
}): string {
  const payload = JSON.stringify({
    type: result.ok ? 'OAUTH_AUTH_SUCCESS' : 'OAUTH_AUTH_ERROR',
    provider: result.provider,
    accountLabel: result.accountLabel || '',
    error: result.error || '',
  });
  const safeOrigin = JSON.stringify(result.targetOrigin || '');
  const titleText = result.ok ? `Connected ${result.provider}` : `Failed connecting ${result.provider}`;
  const bodyText = result.ok
    ? `Successfully connected ${result.accountLabel || result.provider}. This window will close automatically.`
    : result.error || 'OAuth authorization failed.';

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>${titleText.replace(/[<>&]/g, '')}</title>
<style>body{font-family:system-ui,-apple-system,sans-serif;padding:2rem;background:#09090b;color:#f4f4f5;display:flex;align-items:center;justify-content:center;min-height:80vh;margin:0}main{max-width:420px;border:1px solid #27272a;border-radius:12px;padding:24px;background:#111113}h1{font-size:16px;margin:0 0 8px}p{font-size:13px;color:#a1a1aa;margin:0}</style>
</head>
<body>
<main>
  <h1>${titleText.replace(/[<>&]/g, '')}</h1>
  <p>${bodyText.replace(/[<>&]/g, '')}</p>
</main>
<script>
  try {
    var targetOrigin = ${safeOrigin};
    if (targetOrigin && window.opener && !window.opener.closed) {
      window.opener.postMessage(${payload}, targetOrigin);
    }
  } catch (e) {}
  setTimeout(function() { try { window.close(); } catch (e) {} }, 900);
</script>
</body>
</html>`;
}

export async function listConnectedGitHubRepos(workspaceId: string): Promise<
  Array<{ fullName: string; defaultBranch: string; private: boolean; url: string }>
> {
  const token = getSaasConnectorAccessToken(workspaceId, 'github');
  if (!token) {
    throw new Error('Connect GitHub first via 1-click OAuth.');
  }
  const resp = await fetch('https://api.github.com/user/repos?sort=updated&per_page=50&affiliation=owner,collaborator', {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Relay-Studio',
    },
    signal: AbortSignal.timeout(12000),
  });
  if (!resp.ok) {
    throw new Error(`GitHub repository list failed (HTTP ${resp.status}). Reconnect GitHub OAuth if token expired.`);
  }
  const repos = (await resp.json()) as Array<{
    full_name: string;
    default_branch?: string;
    private?: boolean;
    html_url?: string;
  }>;
  return repos.map((r) => ({
    fullName: r.full_name,
    defaultBranch: r.default_branch || 'main',
    private: Boolean(r.private),
    url: r.html_url || `https://github.com/${r.full_name}`,
  }));
}

export async function provisionManagedCloudPostgres(params: {
  provider: 'neon' | 'supabase';
  projectId: string;
  workspaceId: string;
  userId: string;
  projectName: string;
  organizationId?: string;
  region?: string;
}): Promise<{ databaseUrlLabel: string; secretNames: string[]; engine: 'postgres' }> {
  const secretNames: string[] = [];

  if (params.provider === 'neon') {
    const apiKey =
      getSaasConnectorAccessToken(params.workspaceId, 'neon') || String(process.env.NEON_API_KEY || '').trim();
    if (!apiKey) {
      throw new Error('Connect Neon API Key in Connections or set NEON_API_KEY in server environment.');
    }

    const cleanSlug = params.projectName
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'relay-app';

    const resp = await fetch('https://console.neon.tech/api/v2/projects', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        project: {
          name: `${cleanSlug}-${params.projectId.slice(-4)}`,
          region_id: params.region || 'aws-us-east-2',
        },
      }),
      signal: AbortSignal.timeout(20000),
    });

    const data = (await resp.json().catch(() => ({}))) as {
      message?: string;
      project?: { id?: string; name?: string; host?: string };
      connection_uris?: Array<{ connection_uri?: string }>;
    };
    if (!resp.ok || !data.connection_uris?.[0]?.connection_uri) {
      throw new Error(redactSecrets(data.message || `Neon provisioning failed (HTTP ${resp.status}).`, [apiKey]));
    }

    const connUri = data.connection_uris[0].connection_uri;
    upsertProjectSecret({
      projectId: params.projectId,
      name: 'DATABASE_URL',
      value: connUri,
      userId: params.userId,
      scope: 'runtime',
    });
    secretNames.push('DATABASE_URL');

    const hostOnly = new URL(connUri).host;
    recordAudit({
      workspaceId: params.workspaceId,
      actorId: params.userId,
      action: 'database.provisioned_neon',
      targetType: 'project',
      targetId: params.projectId,
      metadata: { neonProjectId: data.project?.id || null, host: hostOnly },
    });

    return {
      databaseUrlLabel: `postgres://${hostOnly}/neondb`,
      secretNames,
      engine: 'postgres',
    };
  }

  // Supabase Management API provisioning
  const supaToken = getSaasConnectorAccessToken(params.workspaceId, 'supabase');
  if (!supaToken) {
    throw new Error('Connect Supabase first via 1-click OAuth.');
  }

  let orgId = params.organizationId?.trim() || '';
  if (!orgId) {
    const orgResp = await fetch('https://api.supabase.com/v1/organizations', {
      headers: { Authorization: `Bearer ${supaToken}` },
      signal: AbortSignal.timeout(10000),
    });
    const orgs = (await orgResp.json().catch(() => [])) as Array<{ id?: string }>;
    if (Array.isArray(orgs) && orgs[0]?.id) orgId = orgs[0].id;
  }
  if (!orgId) {
    throw new Error('No Supabase organization found on this connected account.');
  }

  const dbPass = crypto.randomBytes(18).toString('base64url');
  const cleanName = `${params.projectName.replace(/[^a-zA-Z0-9 -]/g, '').slice(0, 24) || 'Relay'} ${params.projectId.slice(-4)}`;
  const createResp = await fetch('https://api.supabase.com/v1/projects', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${supaToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: cleanName,
      organization_id: orgId,
      region: params.region || 'us-east-1',
      db_pass: dbPass,
      plan: 'free',
    }),
    signal: AbortSignal.timeout(25000),
  });

  const created = (await createResp.json().catch(() => ({}))) as {
    id?: string;
    ref?: string;
    message?: string;
  };
  const projectRef = created.ref || created.id;
  if (!createResp.ok || !projectRef) {
    throw new Error(redactSecrets(created.message || `Supabase project creation failed (HTTP ${createResp.status}).`, [supaToken]));
  }

  const supabaseUrl = `https://${projectRef}.supabase.co`;
  const pgUrl = `postgresql://postgres:${encodeURIComponent(dbPass)}@db.${projectRef}.supabase.co:5432/postgres`;

  upsertProjectSecret({ projectId: params.projectId, name: 'DATABASE_URL', value: pgUrl, userId: params.userId });
  upsertProjectSecret({ projectId: params.projectId, name: 'SUPABASE_URL', value: supabaseUrl, userId: params.userId });
  secretNames.push('DATABASE_URL', 'SUPABASE_URL');

  // Best-effort fetch of anon/service_role keys if immediately ready
  const keysResp = await fetch(`https://api.supabase.com/v1/projects/${encodeURIComponent(projectRef)}/api-keys`, {
    headers: { Authorization: `Bearer ${supaToken}` },
    signal: AbortSignal.timeout(10000),
  }).catch(() => null);
  if (keysResp?.ok) {
    const keyRows = (await keysResp.json().catch(() => [])) as Array<{ name?: string; api_key?: string }>;
    const anon = keyRows.find((k) => k.name === 'anon')?.api_key;
    if (anon) {
      upsertProjectSecret({ projectId: params.projectId, name: 'SUPABASE_ANON_KEY', value: anon, userId: params.userId });
      secretNames.push('SUPABASE_ANON_KEY');
    }
  }

  recordAudit({
    workspaceId: params.workspaceId,
    actorId: params.userId,
    action: 'database.provisioned_supabase',
    targetType: 'project',
    targetId: params.projectId,
    metadata: { supabaseProjectRef: projectRef },
  });

  return {
    databaseUrlLabel: `postgres://db.${projectRef}.supabase.co:5432/postgres`,
    secretNames,
    engine: 'postgres',
  };
}
