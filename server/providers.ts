import { GoogleGenAI, Type, type FunctionDeclaration } from '@google/genai';
import {
  analyzeQuotaLimitError,
  classifyPricing,
  classifyUpstreamErrorMessage,
  getModelPreferenceRank,
  isConnectionWideQuotaOrAuthError,
  isModelEligibleForAgentCatalog,
  normalizePricePerMillion,
  selectFailoverCandidateRoutes,
  type FailoverCandidateInput,
} from '../src/core/catalog';
import { redactSecrets, validateExternalEndpointUrl } from '../src/core/security';
import {
  buildGeminiContents,
  createAnthropicStreamAccumulator,
  createGeminiStreamAccumulator,
  createOpenAiStreamAccumulator,
  parseSseChunk,
} from '../src/core/streaming';
import type {
  ErrorCategory,
  ImageAttachment,
  ModelCapabilities,
  ModelCatalogEntry,
  ModelDiscoveryRules,
  ModelTelemetryRow,
  ProviderConfig,
} from '../src/core/types';
import { decryptSecret, encryptSecret, newId } from './crypto';
import { getConfigSection, getDb, safeJsonParse } from './db';

export interface ProviderError {
  category: ErrorCategory;
  message: string;
  retryable: boolean;
  statusCode?: number;
}

export interface AgentToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface AgentMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  attachments?: ImageAttachment[];
  toolCallId?: string;
  toolName?: string;
  toolCalls?: Array<{ id: string; name: string; arguments: Record<string, unknown>; thoughtSignature?: string }>;
  rawParts?: Array<Record<string, unknown>>;
  providerAdapter?: 'gemini' | 'anthropic' | 'openai_compatible';
}

export interface ModelTurnResult {
  text: string;
  toolCalls: Array<{ id: string; name: string; arguments: Record<string, unknown>; thoughtSignature?: string }>;
  rawParts?: Array<Record<string, unknown>>;
  providerAdapter?: 'gemini' | 'anthropic' | 'openai_compatible';
  usage: {
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number | null;
  };
  latencyMs: number;
  providerModelId: string;
  resolvedRouteId?: string;
  fallbackFromModelId?: string;
}

function extractErrorStatus(err: unknown, msg: string): number | undefined {
  if (err && typeof err === 'object') {
    const obj = err as { status?: unknown; statusCode?: unknown; code?: unknown; cause?: { status?: unknown; statusCode?: unknown } };
    for (const candidate of [obj.status, obj.statusCode, obj.cause?.status, obj.cause?.statusCode]) {
      if (typeof candidate === 'number' && candidate >= 100 && candidate < 600) {
        return candidate;
      }
    }
  }
  const match = msg.match(/\b(400|401|402|403|404|408|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : undefined;
}

async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    throw new Error('Aborted');
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function classifyUpstreamError(
  status: number | undefined,
  rawMessage: string,
  knownSecrets: string[] = []
): ProviderError {
  return classifyUpstreamErrorMessage(status, rawMessage, (s) => redactSecrets(s, knownSecrets));
}

export function getProviderCatalogConfig(workspaceId: string): ProviderConfig[] {
  return getConfigSection<ProviderConfig[]>('providers', workspaceId);
}

export function resolveConnectionSecret(connectionRow: {
  id: string;
  provider_id: string;
  encrypted_secret: string;
  secret_iv: string;
  secret_tag: string;
}): string {
  if (connectionRow.encrypted_secret === '__ENV_GEMINI_KEY__') {
    const key = process.env.GEMINI_API_KEY?.trim();
    if (!key) {
      throw new Error('Server-configured GEMINI_API_KEY is not present in the environment.');
    }
    return key;
  }
  return decryptSecret(connectionRow.encrypted_secret, connectionRow.secret_iv, connectionRow.secret_tag);
}

export async function ensureEnvGeminiConnectionIfAvailable(workspaceId: string, ownerId: string): Promise<void> {
  const envKey = process.env.GEMINI_API_KEY?.trim();
  if (!envKey || envKey === 'MY_GEMINI_API_KEY') return;

  const db = getDb();
  const existing = db
    .prepare("SELECT id FROM provider_connections WHERE workspace_id = ? AND encrypted_secret = '__ENV_GEMINI_KEY__'")
    .get(workspaceId) as { id: string } | undefined;
  if (existing) return;

  const providers = getProviderCatalogConfig(workspaceId);
  const geminiCfg = providers.find((p) => p.id === 'gemini');
  const baseUrl = geminiCfg?.baseUrl || 'https://generativelanguage.googleapis.com';

  const now = new Date().toISOString();
  const connId = newId('conn');
  db.prepare(`
    INSERT INTO provider_connections (
      id, workspace_id, owner_id, share_scope, label, provider_id, adapter_type, base_url,
      encrypted_secret, secret_iv, secret_tag, secret_hint, status, validation_meta_json, created_at, updated_at
    ) VALUES (?, ?, ?, 'workspace', 'Environment Gemini (Server Key)', 'gemini', 'gemini', ?,
      '__ENV_GEMINI_KEY__', '', '', 'env:GEMINI_API_KEY', 'active', '{"source":"server_env"}', ?, ?)
  `).run(connId, workspaceId, ownerId, baseUrl, now, now);

  await fetchAndStoreCatalogForConnection(connId).catch(() => null);
}

export async function validateConnectionCredentials(params: {
  provider: ProviderConfig;
  apiKey: string;
  baseUrlOverride?: string;
}): Promise<{ ok: true; meta: Record<string, unknown>; baseUrl: string } | { ok: false; error: ProviderError }> {
  const { provider, apiKey, baseUrlOverride } = params;
  const effectiveBaseUrl = (baseUrlOverride || provider.baseUrl || '').replace(/\/+$/, '');

  if (!effectiveBaseUrl) {
    return {
      ok: false,
      error: { category: 'application_error', message: 'Endpoint base URL is required.', retryable: false },
    };
  }

  const urlCheck = validateExternalEndpointUrl(effectiveBaseUrl);
  if (!urlCheck.ok) {
    return {
      ok: false,
      error: { category: 'policy_blocked', message: urlCheck.error, retryable: false },
    };
  }

  try {
    if (provider.adapterType === 'gemini') {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
      const pager = await ai.models.list({ config: { pageSize: 5 } });
      const sample: string[] = [];
      for await (const m of pager) {
        if (m.name) sample.push(m.name);
        if (sample.length >= 3) break;
      }
      return { ok: true, baseUrl: effectiveBaseUrl, meta: { verifiedBy: 'models.list', sampleCount: sample.length } };
    }

    const validateUrl = `${effectiveBaseUrl}${provider.validatePath || '/models'}`;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (provider.authScheme === 'x-api-key') {
      headers['x-api-key'] = apiKey;
      headers['anthropic-version'] = '2023-06-01';
    } else {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const res = await fetch(validateUrl, { headers, signal: AbortSignal.timeout(12000) });
    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      return {
        ok: false,
        error: classifyUpstreamError(res.status, `${res.status} ${res.statusText}: ${bodyText.slice(0, 300)}`, [apiKey]),
      };
    }
    const json = await res.json().catch(() => ({}));
    return {
      ok: true,
      baseUrl: effectiveBaseUrl,
      meta: {
        verifiedBy: provider.validatePath || '/models',
        keyLabel: typeof json?.data?.label === 'string' ? json.data.label : undefined,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: classifyUpstreamError(undefined, msg, [apiKey]) };
  }
}

export async function fetchAndStoreCatalogForConnection(connectionId: string): Promise<{
  ok: true;
  count: number;
  fetchedAt: string;
} | { ok: false; error: ProviderError }> {
  const db = getDb();
  const conn = db
    .prepare('SELECT * FROM provider_connections WHERE id = ?')
    .get(connectionId) as {
      id: string;
      workspace_id: string;
      label: string;
      provider_id: string;
      adapter_type: string;
      base_url: string;
      encrypted_secret: string;
      secret_iv: string;
      secret_tag: string;
    } | undefined;

  if (!conn) {
    return { ok: false, error: { category: 'application_error', message: 'Connection not found.', retryable: false } };
  }

  let apiKey = '';
  try {
    apiKey = resolveConnectionSecret(conn);
  } catch (err) {
    return {
      ok: false,
      error: { category: 'expired_authorization', message: err instanceof Error ? err.message : 'Unable to decrypt secret.', retryable: false },
    };
  }

  const providers = getProviderCatalogConfig(conn.workspace_id);
  const discoveryRules = getConfigSection<ModelDiscoveryRules>('modelDiscoveryRules', conn.workspace_id);
  const providerCfg = providers.find((p) => p.id === conn.provider_id);
  const now = new Date().toISOString();
  const normalized: ModelCatalogEntry[] = [];

  try {
    if (conn.adapter_type === 'gemini') {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
      const pager = await ai.models.list({ config: { pageSize: 100 } });
      for await (const m of pager) {
        const rawName = m.name ?? '';
        const modelId = rawName.replace(/^models\//, '');
        if (!modelId) continue;
        const methods = m.supportedActions ?? [];
        if (methods.length > 0 && !methods.includes('generateContent')) continue;
        if (!isModelEligibleForAgentCatalog(conn.provider_id, modelId, m.description || '', discoveryRules)) {
          continue;
        }
        normalized.push({
          routeId: `${conn.id}:${modelId}`,
          connectionId: conn.id,
          connectionLabel: conn.label,
          providerId: conn.provider_id,
          providerModelId: modelId,
          displayName: m.displayName || modelId,
          developer: 'Google',
          description: m.description || '',
          contextLength: typeof m.inputTokenLimit === 'number' ? m.inputTokenLimit : null,
          inputPricePerM: null,
          outputPricePerM: null,
          pricingCategory: 'unknown',
          additionalFees: {},
          capabilities: {
            tools: true,
            structuredOutput: true,
            reasoning: modelId.includes('gemini-4') || modelId.includes('gemini-3') || modelId.includes('gemini-2.5'),
            vision: true,
            streaming: true,
          },
          observedLatencyMs: null,
          available: true,
          fetchedAt: now,
          rawMeta: m as unknown as Record<string, unknown>,
        });
      }
    } else {
      const modelsPath = providerCfg?.modelsPath ?? '/models';
      const url = `${conn.base_url.replace(/\/+$/, '')}${modelsPath}`;
      const urlCheck = validateExternalEndpointUrl(url);
      if (!urlCheck.ok) {
        return { ok: false, error: { category: 'policy_blocked', message: urlCheck.error, retryable: false } };
      }

      const headers: Record<string, string> = { Accept: 'application/json' };
      if (conn.adapter_type === 'anthropic') {
        headers['x-api-key'] = apiKey;
        headers['anthropic-version'] = '2023-06-01';
      } else {
        headers.Authorization = `Bearer ${apiKey}`;
      }

      const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        const pErr = classifyUpstreamError(res.status, txt.slice(0, 300), [apiKey]);
        db.prepare('UPDATE provider_connections SET status = ?, last_error_category = ?, last_error_message = ?, updated_at = ? WHERE id = ?')
          .run('degraded', pErr.category, pErr.message, now, conn.id);
        return { ok: false, error: pErr };
      }

      const data = (await res.json()) as { data?: Array<Record<string, unknown>>; models?: Array<Record<string, unknown>> };
      const rows = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];

      for (const raw of rows) {
        const modelId = String(raw.id ?? raw.name ?? '');
        if (!modelId) continue;

        const pricingObj = (raw.pricing ?? null) as Record<string, unknown> | null;
        const inputPrice = pricingObj
          ? normalizePricePerMillion(pricingObj.prompt as string | number | undefined, 'per_token')
          : null;
        const outputPrice = pricingObj
          ? normalizePricePerMillion(pricingObj.completion as string | number | undefined, 'per_token')
          : null;

        const additionalFees: Record<string, string> = {};
        if (pricingObj) {
          for (const feeKey of ['image', 'request', 'web_search', 'internal_reasoning']) {
            if (pricingObj[feeKey] !== undefined && pricingObj[feeKey] !== null && String(pricingObj[feeKey]) !== '0') {
              additionalFees[feeKey] = String(pricingObj[feeKey]);
            }
          }
        }

        const supportedParams = Array.isArray(raw.supported_parameters)
          ? raw.supported_parameters.map(String)
          : [];

        const arch = (raw.architecture ?? {}) as Record<string, unknown>;
        const inputMods = Array.isArray(arch.input_modalities) ? arch.input_modalities.map(String) : [];

        const capabilities: ModelCapabilities = {
          tools: supportedParams.length > 0 ? supportedParams.includes('tools') : conn.provider_id !== 'custom_openai',
          structuredOutput:
            supportedParams.length > 0
              ? supportedParams.includes('structured_outputs') || supportedParams.includes('response_format')
              : conn.provider_id === 'openai' || conn.provider_id === 'anthropic',
          reasoning:
            supportedParams.includes('reasoning') ||
            supportedParams.includes('include_reasoning') ||
            modelId.includes('o1') ||
            modelId.includes('o3') ||
            modelId.includes('r1') ||
            modelId.includes('claude-3-7') ||
            modelId.includes('claude-sonnet-4') ||
            modelId.includes('claude-opus-4'),
          vision: inputMods.includes('image') || modelId.includes('vision') || modelId.includes('4o') || modelId.includes('claude-3'),
          streaming: true,
        };

        const dev = modelId.includes('/') ? modelId.split('/')[0] : conn.provider_id;
        const ctxLen =
          typeof raw.context_length === 'number'
            ? raw.context_length
            : typeof raw.context_window === 'number'
            ? raw.context_window
            : null;

        normalized.push({
          routeId: `${conn.id}:${modelId}`,
          connectionId: conn.id,
          connectionLabel: conn.label,
          providerId: conn.provider_id,
          providerModelId: modelId,
          displayName: String(raw.name || raw.display_name || modelId),
          developer: dev,
          description: typeof raw.description === 'string' ? raw.description : '',
          contextLength: ctxLen,
          inputPricePerM: inputPrice,
          outputPricePerM: outputPrice,
          pricingCategory: classifyPricing(inputPrice, outputPrice),
          additionalFees,
          capabilities,
          observedLatencyMs: null,
          available: true,
          fetchedAt: now,
          rawMeta: raw,
        });
      }
    }

    // Mark existing routes unavailable if missing from new live snapshot (preserve route warnings rather than silently deleting!)
    const incomingRouteIds = new Set(normalized.map((m) => m.routeId));
    const existingRoutes = db
      .prepare('SELECT route_id FROM model_catalog WHERE connection_id = ?')
      .all(conn.id) as Array<{ route_id: string }>;

    for (const ex of existingRoutes) {
      if (!incomingRouteIds.has(ex.route_id)) {
        db.prepare('UPDATE model_catalog SET available = 0 WHERE route_id = ?').run(ex.route_id);
      }
    }

    const upsert = db.prepare(`
      INSERT INTO model_catalog (
        route_id, connection_id, provider_model_id, display_name, developer, description,
        context_length, input_price_per_m, output_price_per_m, pricing_category, additional_fees_json,
        capabilities_json, raw_meta_json, observed_latency_ms, available, fetched_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT observed_latency_ms FROM model_catalog WHERE route_id = ?), NULL), 1, ?)
      ON CONFLICT(route_id) DO UPDATE SET
        display_name = excluded.display_name,
        developer = excluded.developer,
        description = excluded.description,
        context_length = excluded.context_length,
        input_price_per_m = excluded.input_price_per_m,
        output_price_per_m = excluded.output_price_per_m,
        pricing_category = excluded.pricing_category,
        additional_fees_json = excluded.additional_fees_json,
        capabilities_json = excluded.capabilities_json,
        raw_meta_json = excluded.raw_meta_json,
        available = 1,
        fetched_at = excluded.fetched_at
    `);

    for (const m of normalized) {
      upsert.run(
        m.routeId,
        m.connectionId,
        m.providerModelId,
        m.displayName,
        m.developer,
        m.description,
        m.contextLength,
        m.inputPricePerM,
        m.outputPricePerM,
        m.pricingCategory,
        JSON.stringify(m.additionalFees),
        JSON.stringify(m.capabilities),
        JSON.stringify(m.rawMeta ?? {}),
        m.routeId,
        now
      );
    }

    db.prepare(`
      UPDATE provider_connections
      SET status = 'active', last_error_category = NULL, last_error_message = NULL, catalog_fetched_at = ?, updated_at = ?
      WHERE id = ?
    `).run(now, now, conn.id);

    return { ok: true, count: normalized.length, fetchedAt: now };
  } catch (err) {
    const pErr = classifyUpstreamError(undefined, err instanceof Error ? err.message : String(err), [apiKey]);
    db.prepare('UPDATE provider_connections SET status = ?, last_error_category = ?, last_error_message = ?, updated_at = ? WHERE id = ?')
      .run('degraded', pErr.category, pErr.message, now, conn.id);
    return { ok: false, error: pErr };
  }
}

interface RouteJoinRow {
  route_id: string;
  provider_model_id: string;
  display_name: string;
  description: string | null;
  input_price_per_m: string | null;
  output_price_per_m: string | null;
  capabilities_json: string;
  pc_id: string;
  workspace_id: string;
  provider_id: string;
  adapter_type: string;
  base_url: string;
  connection_label: string;
  encrypted_secret: string;
  secret_iv: string;
  secret_tag: string;
  conn_status: string;
}

function recordModelTelemetry(params: {
  workspaceId: string;
  route: Pick<RouteJoinRow, 'route_id' | 'provider_id' | 'provider_model_id' | 'display_name' | 'connection_label'>;
  success: boolean;
  latencyMs: number;
  inputTokens?: number;
  outputTokens?: number;
  estimatedCostUsd?: number | null;
  errorCategory?: string | null;
}): void {
  try {
    const db = getDb();
    db.prepare(`
      INSERT INTO model_telemetry (
        id, workspace_id, route_id, provider_id, provider_model_id, display_name, connection_label,
        success, latency_ms, input_tokens, output_tokens, estimated_cost_usd, error_category, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      newId('tel'),
      params.workspaceId,
      params.route.route_id,
      params.route.provider_id,
      params.route.provider_model_id,
      params.route.display_name || params.route.provider_model_id,
      params.route.connection_label || params.route.provider_id,
      params.success ? 1 : 0,
      Math.max(0, Math.round(params.latencyMs)),
      params.inputTokens ?? 0,
      params.outputTokens ?? 0,
      params.estimatedCostUsd ?? 0,
      params.errorCategory ?? null,
      new Date().toISOString()
    );
  } catch {
    // Non-blocking telemetry write
  }
}

export function getModelTelemetrySummary(workspaceId: string): ModelTelemetryRow[] {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT
        route_id,
        MAX(provider_id) as provider_id,
        MAX(provider_model_id) as provider_model_id,
        MAX(display_name) as display_name,
        MAX(connection_label) as connection_label,
        COUNT(*) as total_calls,
        SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END) as success_calls,
        SUM(CASE WHEN success = 0 THEN 1 ELSE 0 END) as failed_calls,
        AVG(CASE WHEN success = 1 THEN latency_ms END) as avg_latency_ms,
        SUM(input_tokens) as total_input_tokens,
        SUM(output_tokens) as total_output_tokens,
        SUM(estimated_cost_usd) as total_cost_usd,
        MAX(CASE WHEN success = 0 THEN error_category END) as last_error_category,
        MAX(created_at) as last_used_at
      FROM model_telemetry
      WHERE workspace_id = ?
      GROUP BY route_id
      ORDER BY total_calls DESC, avg_latency_ms ASC
    `)
    .all(workspaceId) as Array<Record<string, unknown>>;

  return rows.map((r) => {
    const total = Number(r.total_calls ?? 0);
    const ok = Number(r.success_calls ?? 0);
    return {
      routeId: String(r.route_id),
      providerId: String(r.provider_id),
      providerModelId: String(r.provider_model_id),
      displayName: String(r.display_name),
      connectionLabel: String(r.connection_label),
      totalCalls: total,
      successCalls: ok,
      failedCalls: Number(r.failed_calls ?? 0),
      successRate: total > 0 ? Math.round((ok / total) * 100) : 0,
      avgLatencyMs: r.avg_latency_ms !== null && r.avg_latency_ms !== undefined ? Math.round(Number(r.avg_latency_ms)) : null,
      totalInputTokens: Number(r.total_input_tokens ?? 0),
      totalOutputTokens: Number(r.total_output_tokens ?? 0),
      totalCostUsd: Number(Number(r.total_cost_usd ?? 0).toFixed(6)),
      lastErrorCategory: r.last_error_category ? String(r.last_error_category) : null,
      lastUsedAt: r.last_used_at ? String(r.last_used_at) : null,
    };
  });
}

const FALLBACK_ELIGIBLE_CATEGORIES = new Set<ErrorCategory>([
  'service_outage',
  'rate_limit',
  'quota_exhausted',
  'transient_network',
  'denied_model',
  'unsupported_feature',
  'invalid_credentials',
  'expired_authorization',
]);

const HARD_COOLDOWN_MS = 15 * 60 * 1000;
const degradedRoutesUntil = new Map<string, number>();
const degradedConnectionsUntil = new Map<string, number>();

function routeCooldownKey(workspaceId: string, routeId: string): string {
  return `${workspaceId}:${routeId}`;
}

function connCooldownKey(workspaceId: string, connectionId: string): string {
  return `${workspaceId}:${connectionId}`;
}

function markConnectionCooldown(workspaceId: string, connectionId: string, durationMs = HARD_COOLDOWN_MS): void {
  degradedConnectionsUntil.set(connCooldownKey(workspaceId, connectionId), Date.now() + durationMs);
}

function clearConnectionCooldown(workspaceId: string, connectionId: string): void {
  degradedConnectionsUntil.delete(connCooldownKey(workspaceId, connectionId));
}

export function isConnectionRecentlyDegraded(workspaceId: string, connectionId: string): boolean {
  const until = degradedConnectionsUntil.get(connCooldownKey(workspaceId, connectionId)) ?? 0;
  return until > Date.now();
}

function markRouteCooldown(workspaceId: string, routeId: string, errorMessage?: string, category?: ErrorCategory): void {
  const analysis = analyzeQuotaLimitError(errorMessage || '');
  let durationMs = HARD_COOLDOWN_MS;
  if (
    analysis.isZeroQuotaLimit ||
    category === 'quota_exhausted' ||
    category === 'denied_model' ||
    category === 'invalid_credentials' ||
    category === 'expired_authorization'
  ) {
    durationMs = HARD_COOLDOWN_MS;
  } else if (analysis.isPerMinuteBurst) {
    durationMs = Math.min(55_000, (analysis.retryDelayMs ?? 30_000) + 2_000);
  } else if (category === 'rate_limit') {
    durationMs = 45_000;
  }
  degradedRoutesUntil.set(routeCooldownKey(workspaceId, routeId), Date.now() + durationMs);
}

function clearRouteCooldown(workspaceId: string, routeId: string): void {
  degradedRoutesUntil.delete(routeCooldownKey(workspaceId, routeId));
}

export function isRouteRecentlyDegraded(workspaceId: string, routeId: string): boolean {
  const until = degradedRoutesUntil.get(routeCooldownKey(workspaceId, routeId)) ?? 0;
  if (until > Date.now()) return true;

  const db = getDb();
  const windowAgo = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const recent = db
    .prepare(`
      SELECT success, error_category, created_at
      FROM model_telemetry
      WHERE workspace_id = ? AND route_id = ? AND created_at >= ?
      ORDER BY created_at DESC
      LIMIT 3
    `)
    .all(workspaceId, routeId, windowAgo) as Array<{ success: number; error_category: string | null; created_at: string }>;
  if (recent.length === 0 || recent[0].success === 1) return false;
  if (
    recent[0].error_category === 'quota_exhausted' ||
    recent[0].error_category === 'denied_model' ||
    recent[0].error_category === 'invalid_credentials' ||
    recent[0].error_category === 'expired_authorization'
  ) {
    return true;
  }
  const transientCutoffMs = Date.now() - 60_000;
  const recentTransient = recent.filter((r) => {
    const ts = Date.parse(r.created_at);
    return Number.isFinite(ts) && ts >= transientCutoffMs;
  });
  if (recentTransient.length < 2) return false;
  return recentTransient
    .slice(0, 2)
    .every(
      (r) =>
        r.success === 0 &&
        (r.error_category === 'service_outage' ||
          r.error_category === 'rate_limit' ||
          r.error_category === 'transient_network')
    );
}

function hasRecentVerifiedSuccess(workspaceId: string, routeId: string): boolean {
  const db = getDb();
  const row = db
    .prepare(`
      SELECT success
      FROM model_telemetry
      WHERE workspace_id = ? AND route_id = ?
      ORDER BY created_at DESC
      LIMIT 1
    `)
    .get(workspaceId, routeId) as { success: number } | undefined;
  return row?.success === 1;
}

interface FailoverRouteCandidate extends FailoverCandidateInput {
  row: RouteJoinRow;
}

function loadWorkspaceFailoverContext(workspaceId: string): {
  candidates: FailoverRouteCandidate[];
  degradedRouteIds: Set<string>;
  degradedConnectionIds: Set<string>;
  verifiedSuccessRouteIds: Set<string>;
  discoveryRules: ModelDiscoveryRules | undefined;
} {
  const db = getDb();
  const discoveryRules = getConfigSection<ModelDiscoveryRules>('modelDiscoveryRules', workspaceId);
  const rows = db
    .prepare(`
      SELECT mc.*, pc.id as pc_id, pc.workspace_id, pc.provider_id, pc.adapter_type, pc.base_url,
             pc.label as connection_label, pc.encrypted_secret, pc.secret_iv, pc.secret_tag, pc.status as conn_status
      FROM model_catalog mc
      JOIN provider_connections pc ON mc.connection_id = pc.id
      WHERE pc.workspace_id = ? AND pc.status = 'active' AND mc.available = 1
    `)
    .all(workspaceId) as unknown as RouteJoinRow[];

  const degradedRouteIds = new Set<string>();
  const degradedConnectionIds = new Set<string>();
  const verifiedSuccessRouteIds = new Set<string>();

  const candidates: FailoverRouteCandidate[] = rows.map((row) => {
    if (isRouteRecentlyDegraded(workspaceId, row.route_id)) {
      degradedRouteIds.add(row.route_id);
    }
    if (isConnectionRecentlyDegraded(workspaceId, row.pc_id)) {
      degradedConnectionIds.add(row.pc_id);
    }
    if (hasRecentVerifiedSuccess(workspaceId, row.route_id)) {
      verifiedSuccessRouteIds.add(row.route_id);
    }
    const caps = safeJsonParse<ModelCapabilities>(row.capabilities_json, {
      tools: true,
      structuredOutput: true,
      reasoning: false,
      vision: false,
      streaming: true,
    });
    return {
      routeId: row.route_id,
      connectionId: row.pc_id,
      connectionLabel: row.connection_label,
      providerId: row.provider_id,
      providerModelId: row.provider_model_id,
      description: row.description,
      capabilities: caps,
      observedLatencyMs: (row as unknown as { observed_latency_ms?: number | null }).observed_latency_ms ?? null,
      row,
    };
  });

  return {
    candidates,
    degradedRouteIds,
    degradedConnectionIds,
    verifiedSuccessRouteIds,
    discoveryRules,
  };
}

export function resolveHealthyFallbackRoute(params: {
  workspaceId: string;
  currentRouteId: string;
  requireTools?: boolean;
  requireStructuredOutput?: boolean;
}): {
  routeId: string;
  providerModelId: string;
  connectionLabel: string;
} | null {
  const db = getDb();
  const current = db
    .prepare(`
      SELECT mc.route_id, mc.connection_id, pc.provider_id, mc.provider_model_id, pc.status as conn_status, mc.available
      FROM model_catalog mc
      JOIN provider_connections pc ON mc.connection_id = pc.id
      WHERE mc.route_id = ?
    `)
    .get(params.currentRouteId) as
    | {
        route_id: string;
        connection_id: string;
        provider_id: string;
        provider_model_id: string;
        conn_status: string;
        available: number;
      }
    | undefined;

  const isCurrentHealthy =
    current &&
    current.conn_status === 'active' &&
    current.available === 1 &&
    !isRouteRecentlyDegraded(params.workspaceId, current.route_id) &&
    !isConnectionRecentlyDegraded(params.workspaceId, current.connection_id);

  if (isCurrentHealthy) return null;

  const ctx = loadWorkspaceFailoverContext(params.workspaceId);
  const picked = selectFailoverCandidateRoutes({
    primary: {
      routeId: params.currentRouteId,
      connectionId: current?.connection_id ?? '',
      providerId: current?.provider_id ?? '',
      providerModelId: current?.provider_model_id ?? '',
    },
    candidates: ctx.candidates,
    discoveryRules: ctx.discoveryRules,
    degradedRouteIds: ctx.degradedRouteIds,
    degradedConnectionIds: ctx.degradedConnectionIds,
    verifiedSuccessRouteIds: ctx.verifiedSuccessRouteIds,
    requireTools: params.requireTools,
    requireStructuredOutput: params.requireStructuredOutput,
    skipSameConnection: Boolean(current && isConnectionRecentlyDegraded(params.workspaceId, current.connection_id)),
    maxCandidates: 5,
  })[0];

  if (!picked || ctx.degradedRouteIds.has(picked.routeId)) {
    return null;
  }
  return {
    routeId: picked.routeId,
    providerModelId: picked.providerModelId,
    connectionLabel: picked.connectionLabel || picked.providerId,
  };
}

async function executeRouteTurn(
  route: RouteJoinRow,
  params: {
    systemPrompt: string;
    messages: AgentMessage[];
    tools?: AgentToolDef[];
    jsonSchema?: Record<string, unknown>;
    signal?: AbortSignal;
    timeoutMs?: number;
    temperature?: number;
    thinkingBudget?: number | null;
    maxRetries: number;
    retryBaseDelayMs: number;
    onDelta?: (delta: string) => void;
  }
): Promise<ModelTurnResult> {
  const db = getDb();
  const apiKey = resolveConnectionSecret({
    id: route.pc_id,
    provider_id: route.provider_id,
    encrypted_secret: route.encrypted_secret,
    secret_iv: route.secret_iv,
    secret_tag: route.secret_tag,
  });

  const caps = safeJsonParse<ModelCapabilities>(route.capabilities_json, {
    tools: true,
    structuredOutput: true,
    reasoning: false,
    vision: false,
    streaming: true,
  });

  const startedAt = Date.now();
  let result: ModelTurnResult;
  const streamCb = caps.streaming !== false ? params.onDelta : undefined;

  if (route.adapter_type === 'gemini') {
    result = await callGemini({
      apiKey,
      modelId: route.provider_model_id,
      systemPrompt: params.systemPrompt,
      messages: params.messages,
      tools: params.tools,
      jsonSchema: params.jsonSchema,
      signal: params.signal,
      timeoutMs: params.timeoutMs,
      temperature: params.temperature,
      thinkingBudget: params.thinkingBudget,
      maxRetries: params.maxRetries,
      retryBaseDelayMs: params.retryBaseDelayMs,
      onDelta: streamCb,
    });
  } else if (route.adapter_type === 'anthropic') {
    result = await callAnthropic({
      apiKey,
      baseUrl: route.base_url,
      modelId: route.provider_model_id,
      systemPrompt: params.systemPrompt,
      messages: params.messages,
      tools: params.tools,
      signal: params.signal,
      timeoutMs: params.timeoutMs,
      temperature: params.temperature,
      maxRetries: params.maxRetries,
      retryBaseDelayMs: params.retryBaseDelayMs,
      onDelta: streamCb,
    });
  } else {
    result = await callOpenAICompatible({
      apiKey,
      baseUrl: route.base_url,
      modelId: route.provider_model_id,
      systemPrompt: params.systemPrompt,
      messages: params.messages,
      tools: caps.tools ? params.tools : undefined,
      jsonMode: Boolean(params.jsonSchema && caps.structuredOutput),
      signal: params.signal,
      timeoutMs: params.timeoutMs,
      temperature: params.temperature,
      maxRetries: params.maxRetries,
      retryBaseDelayMs: params.retryBaseDelayMs,
      onDelta: streamCb,
    });
  }

  result.latencyMs = Date.now() - startedAt;
  result.resolvedRouteId = route.route_id;
  result.providerAdapter =
    route.adapter_type === 'gemini'
      ? 'gemini'
      : route.adapter_type === 'anthropic'
      ? 'anthropic'
      : 'openai_compatible';

  if (route.input_price_per_m !== null && route.output_price_per_m !== null) {
    const inCost = (result.usage.inputTokens / 1_000_000) * Number(route.input_price_per_m);
    const outCost = (result.usage.outputTokens / 1_000_000) * Number(route.output_price_per_m);
    result.usage.estimatedCostUsd = Number((inCost + outCost).toFixed(6));
  }

  db.prepare('UPDATE model_catalog SET observed_latency_ms = ? WHERE route_id = ?').run(result.latencyMs, route.route_id);
  return result;
}

function estimateTransientRecoveryWaitMs(category: ErrorCategory, rawMessage: string): number | null {
  const analysis = analyzeQuotaLimitError(rawMessage);
  if (analysis.isZeroQuotaLimit || category === 'quota_exhausted' || category === 'denied_model') {
    return null;
  }
  if (analysis.isPerMinuteBurst && analysis.retryDelayMs) {
    return Math.min(55_000, analysis.retryDelayMs + 1500);
  }
  if (category === 'rate_limit') {
    return 20_000;
  }
  if (category === 'service_outage' || category === 'transient_network') {
    return 10_000;
  }
  return null;
}

export async function invokeModelTurn(params: {
  routeId: string;
  systemPrompt: string;
  messages: AgentMessage[];
  tools?: AgentToolDef[];
  jsonSchema?: Record<string, unknown>;
  signal?: AbortSignal;
  timeoutMs?: number;
  temperature?: number;
  thinkingBudget?: number | null;
  waitForQuotaRecovery?: boolean;
  workspaceId?: string;
  allowFallback?: boolean;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  onDelta?: (delta: string) => void;
  onResetStream?: () => void;
  onWait?: (info: { routeId: string; model: string; waitMs: number; reason: string }) => void;
  onFallback?: (info: {
    fromRouteId: string;
    fromModel: string;
    fromConnection?: string;
    toRouteId: string;
    toModel: string;
    toConnection?: string;
    reason: string;
  }) => void;
}): Promise<ModelTurnResult> {
  const db = getDb();
  const route = db
    .prepare(`
      SELECT mc.*, pc.id as pc_id, pc.workspace_id, pc.provider_id, pc.adapter_type, pc.base_url,
             pc.label as connection_label, pc.encrypted_secret, pc.secret_iv, pc.secret_tag, pc.status as conn_status
      FROM model_catalog mc
      JOIN provider_connections pc ON mc.connection_id = pc.id
      WHERE mc.route_id = ?
    `)
    .get(params.routeId) as RouteJoinRow | undefined;

  const maxRetries = Math.min(Math.max(1, params.maxRetries ?? 3), 5);
  const retryBaseDelayMs = Math.min(Math.max(300, params.retryBaseDelayMs ?? 1200), 5000);
  const wsId = params.workspaceId || route?.workspace_id;
  const requireTools = Boolean(params.tools && params.tools.length > 0);
  const requireStructuredOutput = Boolean(params.jsonSchema);

  let candidatePrimary: RouteJoinRow | undefined = route;

  if (!candidatePrimary || candidatePrimary.conn_status === 'disconnected' || candidatePrimary.conn_status === 'invalid') {
    if (params.allowFallback && wsId) {
      const ctx = loadWorkspaceFailoverContext(wsId);
      const picked = selectFailoverCandidateRoutes({
        primary: {
          routeId: params.routeId,
          connectionId: candidatePrimary?.pc_id ?? '',
          providerId: candidatePrimary?.provider_id ?? '',
          providerModelId: candidatePrimary?.provider_model_id ?? '',
        },
        candidates: ctx.candidates,
        discoveryRules: ctx.discoveryRules,
        degradedRouteIds: ctx.degradedRouteIds,
        degradedConnectionIds: ctx.degradedConnectionIds,
        verifiedSuccessRouteIds: ctx.verifiedSuccessRouteIds,
        requireTools,
        requireStructuredOutput,
        skipSameConnection: Boolean(candidatePrimary),
        maxCandidates: 5,
      })[0];
      if (picked) {
        candidatePrimary = picked.row;
        params.onFallback?.({
          fromRouteId: params.routeId,
          fromModel: route?.provider_model_id ?? params.routeId,
          fromConnection: route?.connection_label,
          toRouteId: picked.routeId,
          toModel: picked.providerModelId,
          toConnection: picked.connectionLabel,
          reason: !route
            ? 'Configured model route no longer exists; reassigned to healthy workspace route.'
            : `Configured key was ${route.conn_status}; reassigned to active workspace key.`,
        });
      }
    }
    if (!candidatePrimary || candidatePrimary.conn_status === 'disconnected' || candidatePrimary.conn_status === 'invalid') {
      if (!route) {
        throw Object.assign(new Error(`Model route "${params.routeId}" not found.`), { category: 'denied_model' as ErrorCategory });
      }
      throw Object.assign(new Error(`Connection for route "${params.routeId}" is ${route.conn_status}.`), {
        category: 'expired_authorization' as ErrorCategory,
      });
    }
  }

  let activePrimaryRoute: RouteJoinRow = candidatePrimary;

  const discoveryRules = wsId ? getConfigSection<ModelDiscoveryRules>('modelDiscoveryRules', wsId) : undefined;
  const primaryEligible = discoveryRules
    ? isModelEligibleForAgentCatalog(
        activePrimaryRoute.provider_id,
        activePrimaryRoute.provider_model_id,
        activePrimaryRoute.description || '',
        discoveryRules
      )
    : true;
  const primaryConnDegraded = Boolean(wsId && isConnectionRecentlyDegraded(wsId, activePrimaryRoute.pc_id));
  const primaryRouteDegraded = Boolean(wsId && isRouteRecentlyDegraded(wsId, activePrimaryRoute.route_id));

  // Proactively route around retired models or recently cooled-down keys/routes BEFORE burning another call on them
  if ((!primaryEligible || primaryConnDegraded || primaryRouteDegraded) && params.allowFallback && wsId) {
    const ctx = loadWorkspaceFailoverContext(wsId);
    const best = selectFailoverCandidateRoutes({
      primary: {
        routeId: activePrimaryRoute.route_id,
        connectionId: activePrimaryRoute.pc_id,
        providerId: activePrimaryRoute.provider_id,
        providerModelId: activePrimaryRoute.provider_model_id,
      },
      candidates: ctx.candidates,
      discoveryRules: ctx.discoveryRules,
      degradedRouteIds: ctx.degradedRouteIds,
      degradedConnectionIds: ctx.degradedConnectionIds,
      verifiedSuccessRouteIds: ctx.verifiedSuccessRouteIds,
      requireTools,
      requireStructuredOutput,
      skipSameConnection: primaryConnDegraded,
      maxCandidates: 5,
    })[0];

    if (best && !ctx.degradedRouteIds.has(best.routeId)) {
      const prev = activePrimaryRoute;
      activePrimaryRoute = best.row;
      params.onFallback?.({
        fromRouteId: prev.route_id,
        fromModel: prev.provider_model_id,
        fromConnection: prev.connection_label,
        toRouteId: best.routeId,
        toModel: best.providerModelId,
        toConnection: best.connectionLabel,
        reason: primaryEligible
          ? 'Primary key or model recently hit quota/errors; routed proactively to healthy alternative.'
          : 'Configured model was retired by workspace discovery rules.',
      });
    }
  }

  const attemptStartMs = Date.now();
  try {
    const res = await executeRouteTurn(activePrimaryRoute, {
      systemPrompt: params.systemPrompt,
      messages: params.messages,
      tools: params.tools,
      jsonSchema: params.jsonSchema,
      signal: params.signal,
      timeoutMs: params.timeoutMs,
      temperature: params.temperature,
      thinkingBudget: params.thinkingBudget,
      maxRetries,
      retryBaseDelayMs,
      onDelta: params.onDelta,
    });
    if (wsId) {
      clearRouteCooldown(wsId, activePrimaryRoute.route_id);
      clearConnectionCooldown(wsId, activePrimaryRoute.pc_id);
      recordModelTelemetry({
        workspaceId: wsId,
        route: activePrimaryRoute,
        success: true,
        latencyMs: res.latencyMs,
        inputTokens: res.usage.inputTokens,
        outputTokens: res.usage.outputTokens,
        estimatedCostUsd: res.usage.estimatedCostUsd,
      });
    }
    if (route && activePrimaryRoute.route_id !== route.route_id) {
      res.fallbackFromModelId = route.provider_model_id;
    } else if (!route) {
      res.fallbackFromModelId = params.routeId;
    }
    return res;
  } catch (primaryErr) {
    if (params.signal?.aborted) {
      throw primaryErr;
    }

    const category = (primaryErr as { category?: ErrorCategory })?.category ?? 'application_error';
    const retryable = (primaryErr as { retryable?: boolean })?.retryable ?? true;
    const primaryMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
    const connWidePrimaryError = isConnectionWideQuotaOrAuthError(category, primaryMsg);

    let bestRecovery: { route: RouteJoinRow; waitMs: number; reason: string } | null = null;
    const primaryWait = estimateTransientRecoveryWaitMs(category, primaryMsg);
    if (primaryWait !== null) {
      bestRecovery = { route: activePrimaryRoute, waitMs: primaryWait, reason: primaryMsg };
    }

    if (wsId) {
      if (connWidePrimaryError) {
        markConnectionCooldown(wsId, activePrimaryRoute.pc_id);
      }
      if (
        (!retryable && (category === 'rate_limit' || category === 'quota_exhausted' || category === 'denied_model')) ||
        connWidePrimaryError
      ) {
        markRouteCooldown(wsId, activePrimaryRoute.route_id, primaryMsg, category);
      }
      recordModelTelemetry({
        workspaceId: wsId,
        route: activePrimaryRoute,
        success: false,
        latencyMs: Date.now() - attemptStartMs,
        errorCategory: category,
      });
    }

    if (category === 'denied_model' && primaryMsg.toLowerCase().includes('no longer available')) {
      db.prepare('UPDATE model_catalog SET available = 0 WHERE route_id = ?').run(activePrimaryRoute.route_id);
    }

    const shouldFallback =
      Boolean(params.allowFallback) &&
      (FALLBACK_ELIGIBLE_CATEGORIES.has(category) ||
        (category === 'quota_exhausted' && activePrimaryRoute.provider_model_id.toLowerCase().includes('preview')));

    if (shouldFallback && wsId) {
      const ctx = loadWorkspaceFailoverContext(wsId);
      const eligible = selectFailoverCandidateRoutes({
        primary: {
          routeId: activePrimaryRoute.route_id,
          connectionId: activePrimaryRoute.pc_id,
          providerId: activePrimaryRoute.provider_id,
          providerModelId: activePrimaryRoute.provider_model_id,
        },
        candidates: ctx.candidates,
        discoveryRules: ctx.discoveryRules,
        degradedRouteIds: ctx.degradedRouteIds,
        degradedConnectionIds: ctx.degradedConnectionIds,
        verifiedSuccessRouteIds: ctx.verifiedSuccessRouteIds,
        requireTools,
        requireStructuredOutput,
        skipSameConnection: connWidePrimaryError,
        maxCandidates: 20,
      }).filter((c) => (!route || c.routeId !== route.route_id) && c.routeId !== activePrimaryRoute.route_id);

      let lastConcreteErr: { model: string; err: unknown; category: ErrorCategory; message: string } | null = null;
      const failedConnIdsInTurn = new Set<string>(connWidePrimaryError ? [activePrimaryRoute.pc_id] : []);
      const perConnQuotaHits = new Map<string, number>();

      for (const candidateItem of eligible) {
        if (params.signal?.aborted) break;
        const candidate = candidateItem.row;
        if (failedConnIdsInTurn.has(candidate.pc_id)) continue;

        const candStart = Date.now();
        try {
          params.onResetStream?.();
          const res = await executeRouteTurn(candidate, {
            systemPrompt: params.systemPrompt,
            messages: params.messages,
            tools: params.tools,
            jsonSchema: params.jsonSchema,
            signal: params.signal,
            timeoutMs: params.timeoutMs,
            temperature: params.temperature,
            thinkingBudget: params.thinkingBudget,
            maxRetries: 1,
            retryBaseDelayMs,
            onDelta: params.onDelta,
          });
          clearRouteCooldown(wsId, candidate.route_id);
          clearConnectionCooldown(wsId, candidate.pc_id);
          recordModelTelemetry({
            workspaceId: wsId,
            route: candidate,
            success: true,
            latencyMs: res.latencyMs,
            inputTokens: res.usage.inputTokens,
            outputTokens: res.usage.outputTokens,
            estimatedCostUsd: res.usage.estimatedCostUsd,
          });
          res.fallbackFromModelId = activePrimaryRoute.provider_model_id;
          params.onFallback?.({
            fromRouteId: activePrimaryRoute.route_id,
            fromModel: activePrimaryRoute.provider_model_id,
            fromConnection: activePrimaryRoute.connection_label,
            toRouteId: candidate.route_id,
            toModel: candidate.provider_model_id,
            toConnection: candidate.connection_label,
            reason: primaryMsg,
          });
          return res;
        } catch (candErr) {
          const candCat = (candErr as { category?: ErrorCategory })?.category ?? 'application_error';
          const candRetryable = (candErr as { retryable?: boolean })?.retryable ?? true;
          const candMsg = candErr instanceof Error ? candErr.message : String(candErr);
          const candConnWide = isConnectionWideQuotaOrAuthError(candCat, candMsg);
          const candWait = estimateTransientRecoveryWaitMs(candCat, candMsg);
          if (candWait !== null && (!bestRecovery || candWait < bestRecovery.waitMs)) {
            bestRecovery = { route: candidate, waitMs: candWait, reason: candMsg };
          }
          if (candConnWide) {
            markConnectionCooldown(wsId, candidate.pc_id);
            failedConnIdsInTurn.add(candidate.pc_id);
          } else if (candCat === 'rate_limit' && !candRetryable) {
            const nextHits = (perConnQuotaHits.get(candidate.pc_id) ?? 0) + 1;
            perConnQuotaHits.set(candidate.pc_id, nextHits);
            if (nextHits >= 2) {
              markConnectionCooldown(wsId, candidate.pc_id);
              failedConnIdsInTurn.add(candidate.pc_id);
            }
          }
          if (
            (!candRetryable && (candCat === 'rate_limit' || candCat === 'quota_exhausted' || candCat === 'denied_model')) ||
            candConnWide
          ) {
            markRouteCooldown(wsId, candidate.route_id, candMsg, candCat);
          }
          if (
            !lastConcreteErr ||
            (candCat !== 'rate_limit' &&
              candCat !== 'quota_exhausted' &&
              candCat !== 'denied_model' &&
              candCat !== 'invalid_credentials' &&
              candCat !== 'expired_authorization')
          ) {
            lastConcreteErr = {
              model: candidate.provider_model_id,
              err: candErr,
              category: candCat,
              message: candMsg,
            };
          }
          recordModelTelemetry({
            workspaceId: wsId,
            route: candidate,
            success: false,
            latencyMs: Date.now() - candStart,
            errorCategory: candCat,
          });
          if (candCat === 'denied_model' && candMsg.toLowerCase().includes('no longer available')) {
            db.prepare('UPDATE model_catalog SET available = 0 WHERE route_id = ?').run(candidate.route_id);
          }
        }
      }

      if (params.waitForQuotaRecovery && bestRecovery && !params.signal?.aborted) {
        params.onWait?.({
          routeId: bestRecovery.route.route_id,
          model: bestRecovery.route.provider_model_id,
          waitMs: bestRecovery.waitMs,
          reason: bestRecovery.reason,
        });
        await sleepWithAbort(bestRecovery.waitMs, params.signal);
        clearRouteCooldown(wsId, bestRecovery.route.route_id);
        clearConnectionCooldown(wsId, bestRecovery.route.pc_id);
        params.onResetStream?.();
        const recovered = await executeRouteTurn(bestRecovery.route, {
          systemPrompt: params.systemPrompt,
          messages: params.messages,
          tools: params.tools,
          jsonSchema: params.jsonSchema,
          signal: params.signal,
          timeoutMs: params.timeoutMs,
          temperature: params.temperature,
          thinkingBudget: params.thinkingBudget,
          maxRetries: 2,
          retryBaseDelayMs,
          onDelta: params.onDelta,
        });
        recordModelTelemetry({
          workspaceId: wsId,
          route: bestRecovery.route,
          success: true,
          latencyMs: recovered.latencyMs,
          inputTokens: recovered.usage.inputTokens,
          outputTokens: recovered.usage.outputTokens,
          estimatedCostUsd: recovered.usage.estimatedCostUsd,
        });
        if (route && bestRecovery.route.route_id !== route.route_id) {
          recovered.fallbackFromModelId = route.provider_model_id;
          params.onFallback?.({
            fromRouteId: route.route_id,
            fromModel: route.provider_model_id,
            fromConnection: route.connection_label,
            toRouteId: bestRecovery.route.route_id,
            toModel: bestRecovery.route.provider_model_id,
            toConnection: bestRecovery.route.connection_label,
            reason: bestRecovery.reason,
          });
        }
        return recovered;
      }

      if (
        lastConcreteErr &&
        (category === 'rate_limit' ||
          category === 'quota_exhausted' ||
          category === 'denied_model' ||
          category === 'invalid_credentials' ||
          category === 'expired_authorization') &&
        lastConcreteErr.category !== 'rate_limit' &&
        lastConcreteErr.category !== 'quota_exhausted'
      ) {
        throw Object.assign(
          new Error(
            `${activePrimaryRoute.provider_model_id}: ${primaryMsg} | Fallback (${lastConcreteErr.model}): ${lastConcreteErr.message}`
          ),
          { category: lastConcreteErr.category, retryable: false }
        );
      }

      throw primaryErr;
    }

    if (params.waitForQuotaRecovery && bestRecovery && !params.signal?.aborted) {
      params.onWait?.({
        routeId: bestRecovery.route.route_id,
        model: bestRecovery.route.provider_model_id,
        waitMs: bestRecovery.waitMs,
        reason: bestRecovery.reason,
      });
      await sleepWithAbort(bestRecovery.waitMs, params.signal);
      if (wsId) clearRouteCooldown(wsId, bestRecovery.route.route_id);
      params.onResetStream?.();
      const recovered = await executeRouteTurn(bestRecovery.route, {
        systemPrompt: params.systemPrompt,
        messages: params.messages,
        tools: params.tools,
        jsonSchema: params.jsonSchema,
        signal: params.signal,
        timeoutMs: params.timeoutMs,
        temperature: params.temperature,
        thinkingBudget: params.thinkingBudget,
        maxRetries: 2,
        retryBaseDelayMs,
        onDelta: params.onDelta,
      });
      if (wsId) {
        recordModelTelemetry({
          workspaceId: wsId,
          route: bestRecovery.route,
          success: true,
          latencyMs: recovered.latencyMs,
          inputTokens: recovered.usage.inputTokens,
          outputTokens: recovered.usage.outputTokens,
          estimatedCostUsd: recovered.usage.estimatedCostUsd,
        });
      }
      return recovered;
    }

    throw primaryErr;
  }
}

function toGeminiSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const typeMap: Record<string, Type> = {
    string: Type.STRING,
    number: Type.NUMBER,
    integer: Type.INTEGER,
    boolean: Type.BOOLEAN,
    array: Type.ARRAY,
    object: Type.OBJECT,
  };
  const out: Record<string, unknown> = {};
  if (typeof schema.type === 'string') {
    out.type = typeMap[schema.type.toLowerCase()] ?? Type.STRING;
  }
  if (typeof schema.description === 'string') {
    out.description = schema.description;
  }
  if (Array.isArray(schema.enum)) {
    out.enum = schema.enum;
  }
  if (Array.isArray(schema.required)) {
    out.required = schema.required;
  }
  if (schema.properties && typeof schema.properties === 'object') {
    const props: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(schema.properties as Record<string, unknown>)) {
      if (v && typeof v === 'object') {
        props[k] = toGeminiSchema(v as Record<string, unknown>);
      }
    }
    out.properties = props;
  }
  if (schema.items && typeof schema.items === 'object') {
    out.items = toGeminiSchema(schema.items as Record<string, unknown>);
  }
  return out;
}

async function callGemini(params: {
  apiKey: string;
  modelId: string;
  systemPrompt: string;
  messages: AgentMessage[];
  tools?: AgentToolDef[];
  jsonSchema?: Record<string, unknown>;
  signal?: AbortSignal;
  timeoutMs?: number;
  temperature?: number;
  thinkingBudget?: number | null;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  onDelta?: (delta: string) => void;
}): Promise<ModelTurnResult> {
  const ai = new GoogleGenAI({
    apiKey: params.apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const functionDeclarations: FunctionDeclaration[] | undefined = params.tools?.map((t) => ({
    name: t.name,
    description: t.description,
    parameters: toGeminiSchema(t.parameters) as unknown as FunctionDeclaration['parameters'],
  }));

  const contents = buildGeminiContents(params.messages);

  const config: Record<string, unknown> = {
    systemInstruction: params.systemPrompt,
  };
  if (typeof params.temperature === 'number' && Number.isFinite(params.temperature)) {
    config.temperature = Math.min(2, Math.max(0, params.temperature));
  }
  if (functionDeclarations && functionDeclarations.length > 0) {
    config.tools = [{ functionDeclarations }];
  }
  if (params.jsonSchema) {
    config.responseMimeType = 'application/json';
    config.responseSchema = toGeminiSchema(params.jsonSchema);
  }
  const maxAttempts = Math.min(Math.max(1, params.maxRetries ?? 3), 5);
  const baseDelay = Math.min(Math.max(300, params.retryBaseDelayMs ?? 1200), 5000);
  const effectiveTimeoutMs = Math.min(Math.max(5000, params.timeoutMs ?? 90_000), 120_000);
  let activeThinkingBudget = typeof params.thinkingBudget === 'number' ? params.thinkingBudget : null;
  let lastErr: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (params.signal?.aborted) {
      throw new Error('Run cancelled');
    }
    const timeoutSignal = AbortSignal.timeout(effectiveTimeoutMs);
    const attemptConfig: Record<string, unknown> = {
      ...config,
      abortSignal: params.signal ? AbortSignal.any([params.signal, timeoutSignal]) : timeoutSignal,
    };
    if (activeThinkingBudget !== null) {
      attemptConfig.thinkingConfig = { thinkingBudget: activeThinkingBudget };
    }
    try {
      if (params.onDelta && !params.jsonSchema) {
        const stream = await ai.models.generateContentStream({
          model: params.modelId,
          contents,
          config: attemptConfig,
        });
        const acc = createGeminiStreamAccumulator();
        for await (const chunk of stream) {
          const { textDelta } = acc.pushResponse(chunk as unknown as Parameters<typeof acc.pushResponse>[0]);
          if (textDelta) {
            params.onDelta(textDelta);
          }
        }
        const finalized = acc.finalize();
        return {
          text: finalized.text,
          toolCalls: finalized.toolCalls,
          rawParts: finalized.rawParts,
          providerAdapter: 'gemini',
          usage: {
            inputTokens: finalized.inputTokens,
            outputTokens: finalized.outputTokens,
            estimatedCostUsd: null,
          },
          latencyMs: 0,
          providerModelId: params.modelId,
        };
      }

      const response = await ai.models.generateContent({
        model: params.modelId,
        contents,
        config: attemptConfig,
      });

      const acc = createGeminiStreamAccumulator();
      acc.pushResponse(response as unknown as Parameters<typeof acc.pushResponse>[0]);
      const finalized = acc.finalize();

      return {
        text: finalized.text,
        toolCalls: finalized.toolCalls,
        rawParts: finalized.rawParts,
        providerAdapter: 'gemini',
        usage: {
          inputTokens: finalized.inputTokens,
          outputTokens: finalized.outputTokens,
          estimatedCostUsd: null,
        },
        latencyMs: 0,
        providerModelId: params.modelId,
      };
    } catch (err) {
      if (params.signal?.aborted) {
        throw new Error('Run cancelled');
      }
      lastErr = err;
      const isTimeout = timeoutSignal.aborted;
      const msg = isTimeout ? `Request to ${params.modelId} timed out.` : err instanceof Error ? err.message : String(err);
      const status = isTimeout ? 504 : extractErrorStatus(err, msg);
      if (
        activeThinkingBudget !== null &&
        status === 400 &&
        /thinking|budget|unsupported|invalid_argument/i.test(msg)
      ) {
        activeThinkingBudget = null;
        if (attempt < maxAttempts) continue;
      }
      const classified = classifyUpstreamError(status, msg, [params.apiKey]);

      if (!classified.retryable || attempt === maxAttempts) {
        throw Object.assign(new Error(classified.message), classified);
      }
      const jitter = Math.floor(Math.random() * 350);
      await sleepWithAbort(baseDelay * Math.pow(1.6, attempt - 1) + jitter, params.signal);
    }
  }

  const fallbackMsg = lastErr instanceof Error ? lastErr.message : String(lastErr);
  const fallback = classifyUpstreamError(extractErrorStatus(lastErr, fallbackMsg), fallbackMsg, [params.apiKey]);
  throw Object.assign(new Error(fallback.message), fallback);
}

async function callOpenAICompatible(params: {
  apiKey: string;
  baseUrl: string;
  modelId: string;
  systemPrompt: string;
  messages: AgentMessage[];
  tools?: AgentToolDef[];
  jsonMode?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
  temperature?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  onDelta?: (delta: string) => void;
}): Promise<ModelTurnResult> {
  const url = `${params.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const urlCheck = validateExternalEndpointUrl(url);
  if (!urlCheck.ok) {
    throw Object.assign(new Error(urlCheck.error), { category: 'policy_blocked' as ErrorCategory });
  }

  const formatMessages = (includeImages: boolean) => [
    { role: 'system', content: params.systemPrompt },
    ...params.messages.map((m) => {
      if (m.role === 'tool') {
        return {
          role: 'tool',
          tool_call_id: m.toolCallId || 'call_0',
          content: m.content,
        };
      }
      if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
        return {
          role: 'assistant',
          content: m.content || null,
          tool_calls: m.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
          })),
        };
      }
      if (m.role === 'user' && Array.isArray(m.attachments) && m.attachments.length > 0) {
        if (includeImages) {
          const parts: Array<Record<string, unknown>> = [
            { type: 'text', text: m.content || 'Analyze the attached image(s).' },
            ...m.attachments.map((att) => ({
              type: 'image_url',
              image_url: { url: `data:${att.mimeType};base64,${att.base64Data}` },
            })),
          ];
          return { role: m.role, content: parts };
        }
        return {
          role: m.role,
          content: `${m.content || ''}\n[Note: ${m.attachments.length} image attachment(s) omitted because this model route is text-only.]`.trim(),
        };
      }
      return { role: m.role, content: m.content };
    }),
  ];

  const hasAnyImages = params.messages.some((m) => m.role === 'user' && Array.isArray(m.attachments) && m.attachments.length > 0);
  let strippedImagesFallback = false;

  const useStream = Boolean(params.onDelta && !params.jsonMode);
  const body: Record<string, unknown> = {
    model: params.modelId,
    messages: formatMessages(true),
  };
  if (typeof params.temperature === 'number' && Number.isFinite(params.temperature)) {
    body.temperature = Math.min(2, Math.max(0, params.temperature));
  }
  if (useStream) {
    body.stream = true;
  }
  if (params.tools && params.tools.length > 0) {
    body.tools = params.tools.map((t) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.parameters },
    }));
  }
  if (params.jsonMode) {
    body.response_format = { type: 'json_object' };
  }

  const maxAttempts = Math.min(Math.max(1, params.maxRetries ?? 3), 5);
  const baseDelay = Math.min(Math.max(300, params.retryBaseDelayMs ?? 1200), 5000);
  const effectiveTimeoutMs = Math.min(Math.max(5000, params.timeoutMs ?? 90_000), 120_000);
  let lastErr: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (params.signal?.aborted) {
      throw new Error('Run cancelled');
    }
    try {
      const timeoutSignal = AbortSignal.timeout(effectiveTimeoutMs);
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: params.signal ? AbortSignal.any([params.signal, timeoutSignal]) : timeoutSignal,
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        if (
          hasAnyImages &&
          !strippedImagesFallback &&
          res.status === 400 &&
          /image|vision|multimodal|expected.*string|invalid.*content/i.test(errText)
        ) {
          strippedImagesFallback = true;
          body.messages = formatMessages(false);
          continue;
        }
        const classified = classifyUpstreamError(res.status, errText.slice(0, 500), [params.apiKey]);
        if (!classified.retryable || attempt === maxAttempts) {
          throw Object.assign(new Error(classified.message), classified);
        }
        const jitter = Math.floor(Math.random() * 350);
        await sleepWithAbort(baseDelay * Math.pow(1.6, attempt - 1) + jitter, params.signal);
        continue;
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (useStream && contentType.includes('text/event-stream') && res.body) {
        const acc = createOpenAiStreamAccumulator();
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let carry = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const { events, rest } = parseSseChunk(carry, decoder.decode(value, { stream: true }));
          carry = rest;
          for (const ev of events) {
            if (ev.data === '[DONE]') continue;
            try {
              const payload = JSON.parse(ev.data) as Record<string, unknown>;
              const { textDelta } = acc.push(payload);
              if (textDelta) params.onDelta?.(textDelta);
            } catch {
              // Ignore malformed heartbeat chunk
            }
          }
        }
        const tail = decoder.decode();
        if (tail || carry) {
          const { events } = parseSseChunk(carry, `${tail}\n\n`);
          for (const ev of events) {
            if (ev.data === '[DONE]') continue;
            try {
              const payload = JSON.parse(ev.data) as Record<string, unknown>;
              const { textDelta } = acc.push(payload);
              if (textDelta) params.onDelta?.(textDelta);
            } catch {
              // Ignore
            }
          }
        }
        const streamed = acc.finalize();
        return {
          text: streamed.text,
          toolCalls: streamed.toolCalls,
          usage: {
            inputTokens: streamed.inputTokens,
            outputTokens: streamed.outputTokens,
            estimatedCostUsd: null,
          },
          latencyMs: 0,
          providerModelId: params.modelId,
        };
      }

      const json = (await res.json()) as {
        choices?: Array<{
          message?: {
            content?: string | null;
            tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }>;
          };
        }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };

      const msg = json.choices?.[0]?.message;
      const toolCalls = (msg?.tool_calls ?? []).map((tc, i) => {
        let args: Record<string, unknown> = {};
        const rawArgs = tc.function?.arguments as unknown;
        if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
          args = rawArgs as Record<string, unknown>;
        } else if (typeof rawArgs === 'string' && rawArgs.trim()) {
          try {
            args = JSON.parse(rawArgs) as Record<string, unknown>;
          } catch {
            const firstBrace = rawArgs.indexOf('{');
            const lastBrace = rawArgs.lastIndexOf('}');
            if (firstBrace >= 0 && lastBrace > firstBrace) {
              try {
                args = JSON.parse(rawArgs.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
              } catch {
                args = {};
              }
            }
          }
        }
        return {
          id: tc.id || `call_${i}_${Date.now()}`,
          name: tc.function?.name || '',
          arguments: args,
        };
      });

      const finalText = msg?.content ?? '';
      if (finalText && params.onDelta) params.onDelta(finalText);
      return {
        text: finalText,
        toolCalls,
        usage: {
          inputTokens: json.usage?.prompt_tokens ?? 0,
          outputTokens: json.usage?.completion_tokens ?? 0,
          estimatedCostUsd: null,
        },
        latencyMs: 0,
        providerModelId: params.modelId,
      };
    } catch (err) {
      if (params.signal?.aborted) throw new Error('Run cancelled');
      lastErr = err;
      if (err && typeof err === 'object' && 'category' in err) {
        const pe = err as ProviderError;
        if (!pe.retryable || attempt === maxAttempts) throw err;
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        const classified = classifyUpstreamError(extractErrorStatus(err, msg), msg, [params.apiKey]);
        if (!classified.retryable || attempt === maxAttempts) {
          throw Object.assign(new Error(classified.message), classified);
        }
      }
      const jitter = Math.floor(Math.random() * 350);
      await sleepWithAbort(baseDelay * Math.pow(1.6, attempt - 1) + jitter, params.signal);
    }
  }

  const fallbackMsg = lastErr instanceof Error ? lastErr.message : String(lastErr);
  const fallback = classifyUpstreamError(extractErrorStatus(lastErr, fallbackMsg), fallbackMsg, [params.apiKey]);
  throw Object.assign(new Error(fallback.message), fallback);
}

async function callAnthropic(params: {
  apiKey: string;
  baseUrl: string;
  modelId: string;
  systemPrompt: string;
  messages: AgentMessage[];
  tools?: AgentToolDef[];
  signal?: AbortSignal;
  timeoutMs?: number;
  temperature?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  onDelta?: (delta: string) => void;
}): Promise<ModelTurnResult> {
  const url = `${params.baseUrl.replace(/\/+$/, '')}/messages`;
  const urlCheck = validateExternalEndpointUrl(url);
  if (!urlCheck.ok) {
    throw Object.assign(new Error(urlCheck.error), { category: 'policy_blocked' as ErrorCategory });
  }

  const anthropicMessages: Array<{ role: 'user' | 'assistant'; content: string | Array<Record<string, unknown>> }> = [];
  for (const m of params.messages) {
    if (m.role === 'tool') {
      const block = {
        type: 'tool_result',
        tool_use_id: m.toolCallId || 'tool_0',
        content: m.content,
      };
      const prev = anthropicMessages[anthropicMessages.length - 1];
      if (prev && prev.role === 'user' && Array.isArray(prev.content)) {
        prev.content.push(block);
      } else {
        anthropicMessages.push({ role: 'user', content: [block] });
      }
      continue;
    }

    if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
      const blocks: Array<Record<string, unknown>> = [];
      if (m.content && m.content.trim()) {
        blocks.push({ type: 'text', text: m.content });
      }
      for (const tc of m.toolCalls) {
        blocks.push({
          type: 'tool_use',
          id: tc.id,
          name: tc.name,
          input: tc.arguments ?? {},
        });
      }
      anthropicMessages.push({ role: 'assistant', content: blocks });
      continue;
    }

    const text = m.content || '';
    const atts = m.role === 'user' && Array.isArray(m.attachments) ? m.attachments : [];
    if (!text.trim() && atts.length === 0) continue;
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    if (atts.length > 0) {
      const blocks: Array<Record<string, unknown>> = [];
      for (const att of atts) {
        blocks.push({
          type: 'image',
          source: {
            type: 'base64',
            media_type: att.mimeType,
            data: att.base64Data,
          },
        });
      }
      blocks.push({ type: 'text', text: text.trim() ? text : 'Analyze the attached image(s).' });
      anthropicMessages.push({ role, content: blocks });
      continue;
    }
    const prev = anthropicMessages[anthropicMessages.length - 1];
    if (prev && prev.role === role && typeof prev.content === 'string') {
      prev.content = `${prev.content}\n\n${text}`;
    } else {
      anthropicMessages.push({ role, content: text });
    }
  }

  const useStream = Boolean(params.onDelta);
  const body: Record<string, unknown> = {
    model: params.modelId,
    max_tokens: 8192,
    system: params.systemPrompt,
    messages: anthropicMessages,
  };
  if (typeof params.temperature === 'number' && Number.isFinite(params.temperature)) {
    body.temperature = Math.min(1, Math.max(0, params.temperature));
  }
  if (useStream) {
    body.stream = true;
  }

  if (params.tools && params.tools.length > 0) {
    body.tools = params.tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters,
    }));
  }

  const maxAttempts = Math.min(Math.max(1, params.maxRetries ?? 3), 5);
  const baseDelay = Math.min(Math.max(300, params.retryBaseDelayMs ?? 1200), 5000);
  const effectiveTimeoutMs = Math.min(Math.max(5000, params.timeoutMs ?? 90_000), 120_000);
  let lastErr: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (params.signal?.aborted) {
      throw new Error('Run cancelled');
    }
    try {
      const timeoutSignal = AbortSignal.timeout(effectiveTimeoutMs);
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': params.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify(body),
        signal: params.signal ? AbortSignal.any([params.signal, timeoutSignal]) : timeoutSignal,
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        const classified = classifyUpstreamError(res.status, errText.slice(0, 500), [params.apiKey]);
        if (!classified.retryable || attempt === maxAttempts) {
          throw Object.assign(new Error(classified.message), classified);
        }
        const jitter = Math.floor(Math.random() * 350);
        await sleepWithAbort(baseDelay * Math.pow(1.6, attempt - 1) + jitter, params.signal);
        continue;
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (useStream && contentType.includes('text/event-stream') && res.body) {
        const acc = createAnthropicStreamAccumulator();
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let carry = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const { events, rest } = parseSseChunk(carry, decoder.decode(value, { stream: true }));
          carry = rest;
          for (const ev of events) {
            if (!ev.data || ev.data === '[DONE]') continue;
            try {
              const payload = JSON.parse(ev.data) as Record<string, unknown>;
              const { textDelta } = acc.push(payload, ev.event);
              if (textDelta) params.onDelta?.(textDelta);
            } catch {
              // Ignore ping/heartbeat
            }
          }
        }
        const tail = decoder.decode();
        if (tail || carry) {
          const { events } = parseSseChunk(carry, `${tail}\n\n`);
          for (const ev of events) {
            if (!ev.data || ev.data === '[DONE]') continue;
            try {
              const payload = JSON.parse(ev.data) as Record<string, unknown>;
              const { textDelta } = acc.push(payload, ev.event);
              if (textDelta) params.onDelta?.(textDelta);
            } catch {
              // Ignore
            }
          }
        }
        const streamed = acc.finalize();
        return {
          text: streamed.text,
          toolCalls: streamed.toolCalls,
          usage: {
            inputTokens: streamed.inputTokens,
            outputTokens: streamed.outputTokens,
            estimatedCostUsd: null,
          },
          latencyMs: 0,
          providerModelId: params.modelId,
        };
      }

      const json = (await res.json()) as {
        content?: Array<{ type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };

      let text = '';
      const toolCalls: Array<{ id: string; name: string; arguments: Record<string, unknown> }> = [];
      for (const block of json.content ?? []) {
        if (block.type === 'text' && block.text) text += block.text;
        if (block.type === 'tool_use' && block.name) {
          toolCalls.push({
            id: block.id || newId('tc'),
            name: block.name,
            arguments: block.input ?? {},
          });
        }
      }

      if (text && params.onDelta) params.onDelta(text);
      return {
        text,
        toolCalls,
        usage: {
          inputTokens: json.usage?.input_tokens ?? 0,
          outputTokens: json.usage?.output_tokens ?? 0,
          estimatedCostUsd: null,
        },
        latencyMs: 0,
        providerModelId: params.modelId,
      };
    } catch (err) {
      if (params.signal?.aborted) throw new Error('Run cancelled');
      lastErr = err;
      if (err && typeof err === 'object' && 'category' in err) {
        const pe = err as ProviderError;
        if (!pe.retryable || attempt === maxAttempts) throw err;
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        const classified = classifyUpstreamError(extractErrorStatus(err, msg), msg, [params.apiKey]);
        if (!classified.retryable || attempt === maxAttempts) {
          throw Object.assign(new Error(classified.message), classified);
        }
      }
      const jitter = Math.floor(Math.random() * 350);
      await sleepWithAbort(baseDelay * Math.pow(1.6, attempt - 1) + jitter, params.signal);
    }
  }

  const fallbackMsg = lastErr instanceof Error ? lastErr.message : String(lastErr);
  const fallback = classifyUpstreamError(extractErrorStatus(lastErr, fallbackMsg), fallbackMsg, [params.apiKey]);
  throw Object.assign(new Error(fallback.message), fallback);
}
