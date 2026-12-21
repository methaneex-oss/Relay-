import type {
  ModelCapabilities,
  ModelCatalogEntry,
  PricingCategory,
  RecommendationScore,
  RecommendationSelectorConfig,
  RoleTemplate,
} from './types';

/**
 * Parses a decimal string or number representing USD per token (or per 1M tokens)
 * into an exact normalized USD-per-1M-tokens string without floating-point money drift.
 * Returns null if input is missing, invalid, or negative.
 */
export function normalizePricePerMillion(
  rawValue: string | number | null | undefined,
  unit: 'per_token' | 'per_million' = 'per_token'
): string | null {
  if (rawValue === null || rawValue === undefined || rawValue === '') return null;
  const str = String(rawValue).trim();
  if (!/^\d+(\.\d+)?$/.test(str)) {
    // Handle scientific notation like 1.5e-7 safely if provider emits it
    if (!/^\d+(\.\d+)?[eE][+-]?\d+$/.test(str)) return null;
    const num = Number(str);
    if (!Number.isFinite(num) || num < 0) return null;
    if (num === 0) return '0';
    const scaled = unit === 'per_token' ? num * 1_000_000 : num;
    return formatExactDecimal(scaled.toFixed(6));
  }

  if (Number(str) === 0) return '0';

  if (unit === 'per_million') {
    return formatExactDecimal(str);
  }

  // Exact string shift by 6 decimal places (multiply by 1,000,000)
  const [intPart, fracPart = ''] = str.split('.');
  const paddedFrac = (fracPart + '000000').slice(0, 6);
  const remainderFrac = fracPart.slice(6);
  const combinedInt = (intPart + paddedFrac).replace(/^0+(?=\d)/, '') || '0';
  const rawResult = remainderFrac ? `${combinedInt}.${remainderFrac}` : combinedInt;
  return formatExactDecimal(rawResult);
}

function formatExactDecimal(val: string): string {
  if (!val.includes('.')) return val === '' ? '0' : val;
  const trimmed = val.replace(/\.?0+$/, '');
  return trimmed === '' ? '0' : trimmed;
}

/**
 * Classifies pricing strictly per Spec §9:
 * - Free: BOTH input and output prices are confirmed exact zero ("0").
 * - Paid: At least one reported nonzero text token price.
 * - Unknown: Missing, null, or incomparable pricing data (never labeled Free).
 */
export function classifyPricing(
  inputPricePerM: string | null,
  outputPricePerM: string | null
): PricingCategory {
  if (inputPricePerM === null || outputPricePerM === null) {
    return 'unknown';
  }
  const inZero = isExactZero(inputPricePerM);
  const outZero = isExactZero(outputPricePerM);
  if (inZero && outZero) {
    return 'free';
  }
  return 'paid';
}

export function isExactZero(decimalStr: string | null | undefined): boolean {
  if (decimalStr === null || decimalStr === undefined) return false;
  return /^0+(\.0+)?$/.test(decimalStr.trim());
}

export function compareDecimalStrings(a: string | null, b: string | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1; // unknown sorts last
  if (b === null) return -1;
  const na = Number(a);
  const nb = Number(b);
  if (na < nb) return -1;
  if (na > nb) return 1;
  return 0;
}

export function estimateCombinedCostPerM(entry: ModelCatalogEntry): string | null {
  if (entry.inputPricePerM === null && entry.outputPricePerM === null) return null;
  if (entry.inputPricePerM === null || entry.outputPricePerM === null) return null;
  // Use integer micro-dollars (1e-6 USD) to avoid float drift
  const toMicros = (s: string): bigint => {
    const [i, f = ''] = s.split('.');
    const padded = (f + '000000').slice(0, 6);
    return BigInt(i) * 1_000_000n + BigInt(padded);
  };
  const sum = toMicros(entry.inputPricePerM) + toMicros(entry.outputPricePerM);
  const whole = sum / 1_000_000n;
  const frac = (sum % 1_000_000n).toString().padStart(6, '0');
  return formatExactDecimal(`${whole}.${frac}`);
}

export function checkRoleCompatibility(
  model: ModelCatalogEntry,
  role: RoleTemplate | undefined
): string[] {
  const issues: string[] = [];
  if (!model.available) {
    issues.push('Model is currently unavailable on this connection.');
  }
  if (!role) return issues;
  if (role.requiredCapabilities.includes('tools') && !model.capabilities.tools) {
    issues.push(`Role "${role.name}" uses tool calling, which is unverified or unsupported on this route (fallback JSON adapter required).`);
  }
  if (role.requiredCapabilities.includes('structuredOutput') && !model.capabilities.structuredOutput) {
    issues.push(`Role "${role.name}" expects structured JSON output; schema repair fallback will be used.`);
  }
  if (model.contextLength !== null && model.contextLength < 16000) {
    issues.push(`Small context window (${model.contextLength.toLocaleString()} tokens) may truncate multi-file context.`);
  }
  return issues;
}

export function scoreModelForSelector(
  model: ModelCatalogEntry,
  selectorKey: string,
  selectorConfig: RecommendationSelectorConfig | undefined,
  role?: RoleTemplate
): RecommendationScore {
  const weights = selectorConfig?.weights ?? {};
  let score = 0;
  const reasons: string[] = [];
  let signalCount = 0;

  const cap: ModelCapabilities = model.capabilities;

  if (weights.tools) {
    if (cap.tools) {
      score += weights.tools;
      reasons.push('Verified tool calling');
      signalCount++;
    }
  }
  if (weights.structuredOutput) {
    if (cap.structuredOutput) {
      score += weights.structuredOutput;
      reasons.push('Structured JSON output support');
      signalCount++;
    }
  }
  if (weights.reasoning) {
    if (cap.reasoning) {
      score += weights.reasoning;
      reasons.push('Reasoning support in catalog metadata');
      signalCount++;
    }
  }
  if (weights.context128k && model.contextLength !== null) {
    signalCount++;
    if (model.contextLength >= 128000) {
      score += weights.context128k;
      reasons.push(`Large context (${Math.round(model.contextLength / 1000)}k tokens)`);
    } else if (model.contextLength >= 64000) {
      score += Math.round(weights.context128k * 0.5);
    }
  }
  if (weights.context64k && model.contextLength !== null) {
    signalCount++;
    if (model.contextLength >= 64000) {
      score += weights.context64k;
      reasons.push(`Context >= 64k (${Math.round(model.contextLength / 1000)}k)`);
    }
  }
  if (weights.context32k && model.contextLength !== null) {
    signalCount++;
    if (model.contextLength >= 32000) {
      score += weights.context32k;
      reasons.push(`Context >= 32k (${Math.round(model.contextLength / 1000)}k)`);
    }
  }
  if (weights.freeTier) {
    if (model.pricingCategory === 'free') {
      score += weights.freeTier;
      reasons.push('Confirmed $0 input/output pricing');
      signalCount++;
    }
  }
  if (weights.lowCost && model.pricingCategory !== 'unknown') {
    signalCount++;
    const combined = Number(estimateCombinedCostPerM(model) ?? '999');
    if (combined === 0) {
      score += weights.lowCost;
    } else if (combined <= 1.0) {
      score += Math.round(weights.lowCost * 0.8);
      reasons.push('Low reported token cost (<= $1/1M combined)');
    } else if (combined <= 5.0) {
      score += Math.round(weights.lowCost * 0.4);
    }
  }
  if (weights.lowLatency && model.observedLatencyMs !== null) {
    signalCount++;
    if (model.observedLatencyMs < 900) {
      score += weights.lowLatency;
      reasons.push(`Observed low latency (${model.observedLatencyMs}ms)`);
    } else if (model.observedLatencyMs < 2000) {
      score += Math.round(weights.lowLatency * 0.5);
    }
  }

  const incompatibilities = checkRoleCompatibility(model, role);
  if (incompatibilities.length > 0) {
    score = Math.max(0, score - incompatibilities.length * 10);
  }

  const evidenceBasis: RecommendationScore['evidenceBasis'] =
    model.observedLatencyMs !== null
      ? 'catalog_and_observed'
      : signalCount >= 2
      ? 'catalog_capabilities_only'
      : 'weak_metadata';

  const confidenceLabel: RecommendationScore['confidenceLabel'] =
    evidenceBasis === 'weak_metadata' || score < 40
      ? incompatibilities.length > 0
        ? 'Limited'
        : 'Suggested'
      : score >= 70
      ? 'Recommended'
      : 'Suggested';

  if (reasons.length === 0) {
    reasons.push(
      model.pricingCategory === 'unknown'
        ? 'Limited catalog metadata; verify capabilities before assigning critical roles'
        : `Matches basic ${selectorKey} profile`
    );
  }

  return {
    routeId: model.routeId,
    score,
    confidenceLabel,
    reasons,
    evidenceBasis,
    incompatibilities,
  };
}

export type ModelSortField = 'fit' | 'cost' | 'name' | 'context' | 'latency';

export function sortCatalogModels(
  models: ModelCatalogEntry[],
  sortBy: ModelSortField,
  scoresByRoute?: Map<string, RecommendationScore>
): ModelCatalogEntry[] {
  return [...models].sort((a, b) => {
    if (sortBy === 'fit') {
      const sa = scoresByRoute?.get(a.routeId)?.score ?? -1;
      const sb = scoresByRoute?.get(b.routeId)?.score ?? -1;
      if (sa !== sb) return sb - sa;
      return a.displayName.localeCompare(b.displayName);
    }
    if (sortBy === 'cost') {
      const ca = estimateCombinedCostPerM(a);
      const cb = estimateCombinedCostPerM(b);
      const cmp = compareDecimalStrings(ca, cb); // unknown sorts last
      if (cmp !== 0) return cmp;
      return a.displayName.localeCompare(b.displayName);
    }
    if (sortBy === 'context') {
      if (a.contextLength === null && b.contextLength === null) return a.displayName.localeCompare(b.displayName);
      if (a.contextLength === null) return 1; // unknown sorts last
      if (b.contextLength === null) return -1;
      if (a.contextLength !== b.contextLength) return b.contextLength - a.contextLength;
      return a.displayName.localeCompare(b.displayName);
    }
    if (sortBy === 'latency') {
      if (a.observedLatencyMs === null && b.observedLatencyMs === null) return a.displayName.localeCompare(b.displayName);
      if (a.observedLatencyMs === null) return 1; // unknown sorts last
      if (b.observedLatencyMs === null) return -1;
      if (a.observedLatencyMs !== b.observedLatencyMs) return a.observedLatencyMs - b.observedLatencyMs;
      return a.displayName.localeCompare(b.displayName);
    }
    return a.displayName.localeCompare(b.displayName);
  });
}

export function isModelEligibleForAgentCatalog(
  providerId: string,
  modelId: string,
  description: string,
  rules?: Record<string, { excludedPrefixes?: string[]; excludedSubstrings?: string[]; excludedDescriptionMarkers?: string[] }>
): boolean {
  const providerRule = rules?.[providerId];
  if (!providerRule) return true;

  const normalizedId = modelId.replace(/^models\//i, '').trim().toLowerCase();
  if (!normalizedId) return false;

  for (const prefix of providerRule.excludedPrefixes ?? []) {
    if (normalizedId.startsWith(prefix.toLowerCase())) {
      return false;
    }
  }

  for (const sub of providerRule.excludedSubstrings ?? []) {
    if (normalizedId.includes(sub.toLowerCase())) {
      return false;
    }
  }

  const normalizedDesc = (description || '').toLowerCase();
  for (const marker of providerRule.excludedDescriptionMarkers ?? []) {
    if (normalizedDesc.includes(marker.toLowerCase())) {
      return false;
    }
  }

  return true;
}

export function getModelPreferenceRank(
  providerId: string,
  modelId: string,
  rules?: Record<string, { preferredOrderPrefixes?: string[] }>
): number {
  const order = rules?.[providerId]?.preferredOrderPrefixes;
  if (!order || order.length === 0) return Number.MAX_SAFE_INTEGER;
  const normalizedId = modelId.replace(/^models\//i, '').trim().toLowerCase();
  const idx = order.findIndex((prefix) => normalizedId.startsWith(prefix.toLowerCase()));
  return idx >= 0 ? idx : order.length + 1;
}

/**
 * Extracts a clean, human-readable message from raw upstream SDK / HTTP JSON error strings
 * while stripping nested JSON wrappers like `{"error":{"code":404,"message":"...","status":"NOT_FOUND"}}`.
 */
export function formatUpstreamErrorMessage(rawMessage: string): string {
  const trimmed = (rawMessage || '').trim();
  if (!trimmed) return 'Upstream model provider request failed.';

  // Attempt recursive JSON error extraction if payload looks like JSON or wraps JSON after a prefix
  const jsonStart = trimmed.indexOf('{');
  if (jsonStart >= 0) {
    const candidate = trimmed.slice(jsonStart);
    try {
      const parsed = JSON.parse(candidate) as unknown;
      const extracted = extractNestedErrorText(parsed);
      if (extracted) {
        return extracted;
      }
    } catch {
      // Try finding the innermost JSON object if double-encoded
      const lastOpen = trimmed.lastIndexOf('{"error"');
      if (lastOpen >= 0 && lastOpen !== jsonStart) {
        try {
          const parsedInner = JSON.parse(trimmed.slice(lastOpen)) as unknown;
          const extracted = extractNestedErrorText(parsedInner);
          if (extracted) return extracted;
        } catch {
          // fall through to regex cleanup
        }
      }
    }
  }

  // Fallback regex for truncated JSON error strings
  const msgMatch = trimmed.match(/"message"\s*:\s*"((?:\\.|[^"\\])*)"/);
  if (msgMatch && msgMatch[1]) {
    try {
      const unescaped = JSON.parse(`"${msgMatch[1]}"`) as string;
      if (unescaped.trim()) return unescaped.trim();
    } catch {
      return msgMatch[1].replace(/\\n/g, ' ').trim();
    }
  }

  return trimmed;
}

function extractNestedErrorText(val: unknown, depth = 0): string | null {
  if (depth > 4 || !val || typeof val !== 'object') return null;
  const obj = val as Record<string, unknown>;
  if (obj.error && typeof obj.error === 'object') {
    const nested = extractNestedErrorText(obj.error, depth + 1);
    if (nested) return nested;
  }
  if (typeof obj.message === 'string' && obj.message.trim()) {
    const msg = obj.message.trim();
    if (msg.startsWith('{')) {
      try {
        const inner = JSON.parse(msg) as unknown;
        const deeper = extractNestedErrorText(inner, depth + 1);
        if (deeper) return deeper;
      } catch {
        // return outer message
      }
    }
    return msg;
  }
  if (typeof obj.error === 'string' && obj.error.trim()) {
    return obj.error.trim();
  }
  return null;
}

export interface ClassifiedUpstreamError {
  category:
    | 'invalid_credentials'
    | 'expired_authorization'
    | 'denied_model'
    | 'quota_exhausted'
    | 'rate_limit'
    | 'service_outage'
    | 'unsupported_feature'
    | 'context_overflow'
    | 'malformed_output'
    | 'transient_network'
    | 'runner_error'
    | 'policy_blocked'
    | 'application_error';
  message: string;
  retryable: boolean;
  statusCode?: number;
}

/**
 * Pure error classifier for upstream provider HTTP codes and message signatures.
 * Properly classifies "high demand", "unavailable", and 5xx spikes as retryable service_outage.
 */
export function classifyUpstreamErrorMessage(
  status: number | undefined,
  rawMessage: string,
  sanitize?: (msg: string) => string
): ClassifiedUpstreamError {
  const cleaned = formatUpstreamErrorMessage(rawMessage || 'Upstream provider request failed');
  const safeMsg = sanitize ? sanitize(cleaned) : cleaned;
  const lower = `${rawMessage || ''} ${safeMsg}`.toLowerCase();

  if (
    status === 401 ||
    lower.includes('invalid api key') ||
    lower.includes('api_key_invalid') ||
    lower.includes('incorrect api key')
  ) {
    return { category: 'invalid_credentials', message: safeMsg, retryable: false, statusCode: status };
  }
  if (status === 403 || lower.includes('permission_denied') || lower.includes('expired')) {
    return { category: 'expired_authorization', message: safeMsg, retryable: false, statusCode: status };
  }
  if (
    status === 404 ||
    lower.includes('model not found') ||
    lower.includes('not_found') ||
    lower.includes('no longer available to new users')
  ) {
    return { category: 'denied_model', message: safeMsg, retryable: false, statusCode: status };
  }
  if (
    status === 429 ||
    lower.includes('rate limit') ||
    lower.includes('resource_exhausted') ||
    lower.includes('too many requests')
  ) {
    const isDailyFreeTierQuota =
      lower.includes('free_tier') || lower.includes('per day') || lower.includes('limit: 0');
    return {
      category: 'rate_limit',
      message: safeMsg,
      retryable: !isDailyFreeTierQuota,
      statusCode: status,
    };
  }
  if (
    status === 402 ||
    lower.includes('insufficient_quota') ||
    lower.includes('credit balance') ||
    lower.includes('billing')
  ) {
    return { category: 'quota_exhausted', message: safeMsg, retryable: false, statusCode: status };
  }
  if (lower.includes('context length') || lower.includes('maximum context') || lower.includes('token limit')) {
    return { category: 'context_overflow', message: safeMsg, retryable: false, statusCode: status };
  }
  if (lower.includes('does not support tools') || lower.includes('json_schema') || lower.includes('unsupported')) {
    return { category: 'unsupported_feature', message: safeMsg, retryable: false, statusCode: status };
  }
  if (
    (status && status >= 500) ||
    lower.includes('high demand') ||
    lower.includes('spikes in demand') ||
    lower.includes('temporarily unavailable') ||
    lower.includes('service unavailable') ||
    lower.includes('overloaded') ||
    lower.includes('try again later') ||
    lower.includes('"status":"unavailable"') ||
    lower.includes('status: unavailable')
  ) {
    return { category: 'service_outage', message: safeMsg, retryable: true, statusCode: status };
  }
  if (
    lower.includes('fetch failed') ||
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('socket hang up')
  ) {
    return { category: 'transient_network', message: safeMsg, retryable: true, statusCode: status };
  }
  return { category: 'application_error', message: safeMsg, retryable: false, statusCode: status };
}

export interface QuotaLimitAnalysis {
  isZeroQuotaLimit: boolean;
  isPerMinuteBurst: boolean;
  retryDelayMs: number | null;
}

/**
 * Inspects upstream 429/quota messages (e.g. Gemini Free-Tier responses) to separate
 * hard limit=0 / daily exhaustion from short per-minute RPM bursts with explicit retry-in delays.
 */
export function analyzeQuotaLimitError(rawMessage: string): QuotaLimitAnalysis {
  const raw = rawMessage || '';
  const isZeroQuotaLimit =
    /\blimit:\s*0\b/i.test(raw) || /\bper\s+day\b/i.test(raw) || /\binsufficient_quota\b/i.test(raw);

  let retryDelayMs: number | null = null;
  const retryMatch = raw.match(/\bretry\s+in\s+([\d.]+)\s*(ms|s)\b/i);
  if (retryMatch) {
    const val = Number(retryMatch[1]);
    if (Number.isFinite(val) && val > 0) {
      const ms = retryMatch[2].toLowerCase() === 'ms' ? val : val * 1000;
      retryDelayMs = Math.min(50_000, Math.max(4_000, Math.ceil(ms)));
    }
  }

  const isPerMinuteBurst =
    !isZeroQuotaLimit &&
    (/\bper\s+minute\b/i.test(raw) || (/\blimit:\s*[1-9]\d*/i.test(raw) && retryDelayMs !== null));

  return {
    isZeroQuotaLimit,
    isPerMinuteBurst,
    retryDelayMs,
  };
}

/**
 * Determines whether a project has enough decided app state (at least one build/plan run or imported/written
 * code files beyond the initial README placeholder) to justify generating contextual AI prompt suggestions.
 */
export function isAppDecidedForSuggestions(params: {
  runsCount: number;
  buildRunsCount?: number;
  files: Array<{ path: string }>;
}): boolean {
  const effectiveRuns = params.buildRunsCount !== undefined ? params.buildRunsCount : params.runsCount;
  if (effectiveRuns > 0) return true;
  if (params.files.length > 1) return true;
  if (params.files.length === 1 && params.files[0].path.toLowerCase() !== 'readme.md') {
    return true;
  }
  return false;
}

/**
 * Returns true when an error indicates the entire API key / provider connection
 * cannot serve ANY model right now (revoked/invalid key, expired auth, billing/credit exhaustion),
 * so failover should immediately skip remaining models on that same connection.
 */
export function isConnectionWideQuotaOrAuthError(
  category: ClassifiedUpstreamError['category'],
  rawMessage: string
): boolean {
  if (
    category === 'invalid_credentials' ||
    category === 'expired_authorization' ||
    category === 'quota_exhausted'
  ) {
    return true;
  }
  const lower = (rawMessage || '').toLowerCase();
  const isModelScopedQuota =
    lower.includes('per minute') ||
    lower.includes('per day') ||
    lower.includes('free_tier') ||
    lower.includes('limit: 0') ||
    lower.includes('model:');
  return (
    lower.includes('insufficient_quota') ||
    lower.includes('credit balance') ||
    lower.includes('account deactivated') ||
    lower.includes('api key expired') ||
    (!isModelScopedQuota &&
      (lower.includes('exceeded your current quota') || lower.includes('billing')))
  );
}

export interface FailoverCandidateInput {
  routeId: string;
  connectionId: string;
  connectionLabel?: string;
  providerId: string;
  providerModelId: string;
  description?: string | null;
  capabilities: ModelCapabilities;
  observedLatencyMs?: number | null;
}

/**
 * Selects and orders failover routes across ALL workspace connections (multiple API keys
 * on the same provider and alternative providers/models):
 * 1. Deduplicates by routeId (connectionId:providerModelId), NEVER by provider:model,
 *    so 5 different keys offering the same model are all preserved.
 * 2. Skips ineligible models, degraded connections, and (when skipSameConnection is true)
 *    remaining routes on the failed connection.
 * 3. Prioritizes capability fit (tools/structuredOutput) -> healthy routes -> verified success ->
 *    different connection with exact same model -> round-robin across other healthy connections
 *    (preventing 1 key with 20 models from crowding out the remaining 4 keys) -> same connection alternatives.
 */
export function selectFailoverCandidateRoutes<T extends FailoverCandidateInput>(params: {
  primary: {
    routeId: string;
    connectionId: string;
    providerId: string;
    providerModelId: string;
  };
  candidates: T[];
  discoveryRules?: Record<
    string,
    {
      excludedPrefixes?: string[];
      excludedSubstrings?: string[];
      excludedDescriptionMarkers?: string[];
      preferredOrderPrefixes?: string[];
    }
  >;
  degradedRouteIds?: Set<string>;
  degradedConnectionIds?: Set<string>;
  verifiedSuccessRouteIds?: Set<string>;
  requireTools?: boolean;
  requireStructuredOutput?: boolean;
  skipSameConnection?: boolean;
  maxCandidates?: number;
}): T[] {
  const {
    primary,
    candidates,
    discoveryRules,
    degradedRouteIds = new Set<string>(),
    degradedConnectionIds = new Set<string>(),
    verifiedSuccessRouteIds = new Set<string>(),
    requireTools = false,
    requireStructuredOutput = false,
    skipSameConnection = false,
    maxCandidates = 20,
  } = params;

  const seenRoutes = new Set<string>();
  const filtered: T[] = [];

  for (const c of candidates) {
    if (!c.routeId || c.routeId === primary.routeId || seenRoutes.has(c.routeId)) {
      continue;
    }
    seenRoutes.add(c.routeId);
    if (skipSameConnection && c.connectionId === primary.connectionId) {
      continue;
    }
    if (degradedConnectionIds.has(c.connectionId)) {
      continue;
    }
    if (!isModelEligibleForAgentCatalog(c.providerId, c.providerModelId, c.description || '', discoveryRules)) {
      continue;
    }
    filtered.push(c);
  }

  const baseScore = (c: T): number => {
    // Lower tuple is better; encode sortable buckets cleanly
    let penalty = 0;
    if (requireTools && !c.capabilities?.tools) penalty += 1_000_000;
    if (requireStructuredOutput && !c.capabilities?.structuredOutput) penalty += 500_000;
    if (degradedRouteIds.has(c.routeId)) penalty += 100_000;
    const isSameConn = c.connectionId === primary.connectionId;
    if (isSameConn) penalty += 20_000;
    if (!verifiedSuccessRouteIds.has(c.routeId)) penalty += 5_000;
    const isExactSameModel = c.providerModelId === primary.providerModelId;
    if (!isExactSameModel) penalty += 1_000;
    if (c.providerId !== primary.providerId) penalty += 200;
    const pref = Math.min(199, getModelPreferenceRank(c.providerId, c.providerModelId, discoveryRules));
    return penalty + pref;
  };

  // Partition into:
  // A) Same model on OTHER connections (preserve exact model behavior via another key first!)
  // B) Different models on OTHER connections (round-robin interleaved per connection so all keys get tried)
  // C) Same connection alternatives (if allowed)
  const sameModelOtherConn: T[] = [];
  const otherModelsByConn = new Map<string, T[]>();
  const sameConnRoutes: T[] = [];

  const sortedAll = [...filtered].sort((a, b) => {
    const diff = baseScore(a) - baseScore(b);
    if (diff !== 0) return diff;
    return (a.observedLatencyMs ?? 999_999) - (b.observedLatencyMs ?? 999_999);
  });

  for (const c of sortedAll) {
    if (c.connectionId === primary.connectionId) {
      sameConnRoutes.push(c);
    } else if (c.providerModelId === primary.providerModelId && !degradedRouteIds.has(c.routeId)) {
      sameModelOtherConn.push(c);
    } else {
      const bucket = otherModelsByConn.get(c.connectionId) ?? [];
      bucket.push(c);
      otherModelsByConn.set(c.connectionId, bucket);
    }
  }

  // Round-robin across other connections while respecting each connection's best-scored model
  const connQueues = [...otherModelsByConn.values()];
  // Order connection queues by their best route's score so healthy verified connections go first
  connQueues.sort((qa, qb) => baseScore(qa[0]) - baseScore(qb[0]));

  const interleavedOtherConn: T[] = [];
  let depth = 0;
  while (interleavedOtherConn.length < maxCandidates) {
    let pushedAny = false;
    for (const q of connQueues) {
      if (depth < q.length) {
        interleavedOtherConn.push(q[depth]);
        pushedAny = true;
      }
    }
    if (!pushedAny) break;
    depth += 1;
  }

  return [...sameModelOtherConn, ...interleavedOtherConn, ...sameConnRoutes].slice(0, maxCandidates);
}

