import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyPricing,
  normalizePricePerMillion,
  sortCatalogModels,
  scoreModelForSelector,
  checkRoleCompatibility,
  isModelEligibleForAgentCatalog,
  getModelPreferenceRank,
  formatUpstreamErrorMessage,
  classifyUpstreamErrorMessage,
  analyzeQuotaLimitError,
  isAppDecidedForSuggestions,
  isConnectionWideQuotaOrAuthError,
  selectFailoverCandidateRoutes,
} from './catalog';
import type { ModelCatalogEntry, ModelDiscoveryRules, RoleTemplate } from './types';

function makeModel(overrides: Partial<ModelCatalogEntry>): ModelCatalogEntry {
  return {
    routeId: 'conn1:model-a',
    connectionId: 'conn1',
    connectionLabel: 'Primary OpenRouter',
    providerId: 'openrouter',
    providerModelId: 'model-a',
    displayName: 'Model A',
    developer: 'Acme',
    description: '',
    contextLength: 64000,
    inputPricePerM: null,
    outputPricePerM: null,
    pricingCategory: 'unknown',
    additionalFees: {},
    capabilities: {
      tools: true,
      structuredOutput: true,
      reasoning: false,
      vision: false,
      streaming: true,
    },
    observedLatencyMs: null,
    available: true,
    fetchedAt: '2026-11-24T00:00:00Z',
    ...overrides,
  };
}

test('normalizePricePerMillion preserves exact zero and scales per-token decimals without float error', () => {
  assert.equal(normalizePricePerMillion('0', 'per_token'), '0');
  assert.equal(normalizePricePerMillion('0.000000', 'per_token'), '0');
  assert.equal(normalizePricePerMillion('0.00000015', 'per_token'), '0.15');
  assert.equal(normalizePricePerMillion('0.0000025', 'per_token'), '2.5');
  assert.equal(normalizePricePerMillion(null, 'per_token'), null);
  assert.equal(normalizePricePerMillion(undefined, 'per_token'), null);
  assert.equal(normalizePricePerMillion('not-a-number', 'per_token'), null);
});

test('classifyPricing distinguishes confirmed free ($0/$0), paid, and unknown pricing', () => {
  assert.equal(classifyPricing('0', '0'), 'free');
  assert.equal(classifyPricing('0', '0.5'), 'paid');
  assert.equal(classifyPricing('0.1', '0'), 'paid');
  assert.equal(classifyPricing(null, '0'), 'unknown');
  assert.equal(classifyPricing('0', null), 'unknown');
  assert.equal(classifyPricing(null, null), 'unknown');
});

test('sortCatalogModels places unknown cost, context, and latency metrics last', () => {
  const mFree = makeModel({
    routeId: 'r1',
    displayName: 'Free Fast',
    inputPricePerM: '0',
    outputPricePerM: '0',
    pricingCategory: 'free',
    contextLength: 32000,
    observedLatencyMs: 400,
  });
  const mPaid = makeModel({
    routeId: 'r2',
    displayName: 'Paid Large',
    inputPricePerM: '1',
    outputPricePerM: '3',
    pricingCategory: 'paid',
    contextLength: 200000,
    observedLatencyMs: 1200,
  });
  const mUnknown = makeModel({
    routeId: 'r3',
    displayName: 'Alpha Unknown',
    inputPricePerM: null,
    outputPricePerM: null,
    pricingCategory: 'unknown',
    contextLength: null,
    observedLatencyMs: null,
  });

  const byCost = sortCatalogModels([mUnknown, mPaid, mFree], 'cost');
  assert.deepEqual(byCost.map((m) => m.routeId), ['r1', 'r2', 'r3']);

  const byContext = sortCatalogModels([mUnknown, mFree, mPaid], 'context');
  assert.deepEqual(byContext.map((m) => m.routeId), ['r2', 'r1', 'r3']);

  const byLatency = sortCatalogModels([mUnknown, mPaid, mFree], 'latency');
  assert.deepEqual(byLatency.map((m) => m.routeId), ['r1', 'r2', 'r3']);
});

test('checkRoleCompatibility flags missing tool/structuredOutput capabilities and small context', () => {
  const role: RoleTemplate = {
    id: 'backend',
    name: 'Backend Engineer',
    description: 'Builds APIs',
    defaultTools: ['write_file', 'run_command'],
    requiredCapabilities: ['tools', 'structuredOutput'],
    defaultPrompt: 'Build backend',
  };
  const weakModel = makeModel({
    contextLength: 8192,
    capabilities: { tools: false, structuredOutput: false, reasoning: false, vision: false, streaming: true },
  });
  const issues = checkRoleCompatibility(weakModel, role);
  assert.equal(issues.length, 3);

  const scored = scoreModelForSelector(weakModel, 'coding', {
    label: 'Coding',
    description: 'Coding weights',
    weights: { tools: 35, structuredOutput: 20 },
  }, role);
  assert.equal(scored.confidenceLabel, 'Limited');
});

test('isModelEligibleForAgentCatalog filters deprecated and non-text models using config rules', () => {
  const rules: ModelDiscoveryRules = {
    gemini: {
      excludedPrefixes: ['gemini-1.5', 'gemini-2.0', 'gemini-2.5', 'gemini-3.5', 'gemini-3.6', 'gemini-3.7', 'gemini-3.8', 'gemini-pro', 'genie-'],
      excludedSubstrings: ['embedding', '-tts', '-image', '-live'],
      excludedDescriptionMarkers: ['deprecated'],
      preferredOrderPrefixes: ['gemini-4-hydrogen', 'gemini-3.1-flash-lite', 'gemini-4-neon'],
    },
  };

  assert.equal(isModelEligibleForAgentCatalog('gemini', 'models/gemini-1.5-pro', 'Pro model', rules), false);
  assert.equal(isModelEligibleForAgentCatalog('gemini', 'gemini-2.0-flash', 'Flash 2.0', rules), false);
  assert.equal(isModelEligibleForAgentCatalog('gemini', 'gemini-2.5-flash', 'Flash 2.5', rules), false);
  assert.equal(isModelEligibleForAgentCatalog('gemini', 'gemini-3.8-flash', 'Legacy alias', rules), false);
  assert.equal(isModelEligibleForAgentCatalog('gemini', 'gemini-3.8-flash-tts', 'TTS', rules), false);
  assert.equal(isModelEligibleForAgentCatalog('gemini', 'gemini-3.1-flash-lite-image', 'Image gen', rules), false);
  assert.equal(isModelEligibleForAgentCatalog('gemini', 'gemini-custom', 'This model is deprecated', rules), false);
  assert.equal(isModelEligibleForAgentCatalog('gemini', 'models/gemini-3.1-flash-lite', 'Fast general model', rules), true);
  assert.equal(isModelEligibleForAgentCatalog('gemini', 'gemini-4-hydrogen', 'Flagship', rules), true);
  assert.equal(
    getModelPreferenceRank('gemini', 'gemini-4-hydrogen', rules) <
      getModelPreferenceRank('gemini', 'gemini-3.1-flash-lite', rules),
    true
  );
});

test('formatUpstreamErrorMessage unwraps raw Google NOT_FOUND JSON error envelopes cleanly', () => {
  const raw = '{"error":{"code":404,"message":"models/gemini-2.0-flash is no longer available to new users. Please update your code to use models/gemini-3.8-flash for the latest features and improvements.","status":"NOT_FOUND"}}';
  const cleaned = formatUpstreamErrorMessage(raw);
  assert.equal(
    cleaned,
    'models/gemini-2.0-flash is no longer available to new users. Please update your code to use models/gemini-3.8-flash for the latest features and improvements.'
  );

  const prefixed = 'ApiError: {"error":{"code":404,"message":"Model unavailable.","status":"NOT_FOUND"}}';
  assert.equal(formatUpstreamErrorMessage(prefixed), 'Model unavailable.');

  assert.equal(formatUpstreamErrorMessage('Simple network timeout'), 'Simple network timeout');
});

test('classifyUpstreamErrorMessage classifies high demand and 503 as retryable service_outage', () => {
  const highDemand = classifyUpstreamErrorMessage(
    503,
    'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.'
  );
  assert.equal(highDemand.category, 'service_outage');
  assert.equal(highDemand.retryable, true);

  const withoutCode = classifyUpstreamErrorMessage(
    undefined,
    'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.'
  );
  assert.equal(withoutCode.category, 'service_outage');
  assert.equal(withoutCode.retryable, true);

  const rateLimit = classifyUpstreamErrorMessage(429, 'RESOURCE_EXHAUSTED: rate limit reached');
  assert.equal(rateLimit.category, 'rate_limit');
  assert.equal(rateLimit.retryable, true);

  const freeTierQuota = classifyUpstreamErrorMessage(
    429,
    'You exceeded your current quota, please check your plan and billing details. Quota exceeded for metric: generate_content_free_tier_requests, limit: 20, model: gemini-3.8-flash'
  );
  assert.equal(freeTierQuota.category, 'rate_limit');
  assert.equal(freeTierQuota.retryable, false);

  const notFound = classifyUpstreamErrorMessage(404, 'models/gemini-2.0-flash is no longer available to new users');
  assert.equal(notFound.category, 'denied_model');
  assert.equal(notFound.retryable, false);
});

test('isAppDecidedForSuggestions gates suggestions until app has runs or real code files', () => {
  assert.equal(isAppDecidedForSuggestions({ runsCount: 0, files: [] }), false);
  assert.equal(isAppDecidedForSuggestions({ runsCount: 0, files: [{ path: 'README.md' }] }), false);
  assert.equal(isAppDecidedForSuggestions({ runsCount: 1, buildRunsCount: 0, files: [{ path: 'README.md' }] }), false);
  assert.equal(isAppDecidedForSuggestions({ runsCount: 1, files: [{ path: 'README.md' }] }), true);
  assert.equal(isAppDecidedForSuggestions({ runsCount: 1, buildRunsCount: 1, files: [{ path: 'README.md' }] }), true);
  assert.equal(isAppDecidedForSuggestions({ runsCount: 0, files: [{ path: 'index.html' }] }), true);
  assert.equal(
    isAppDecidedForSuggestions({ runsCount: 0, files: [{ path: 'README.md' }, { path: 'src/app.ts' }] }),
    true
  );
});

test('analyzeQuotaLimitError distinguishes per-minute RPM bursts with retry delays from hard limit=0 or daily quotas', () => {
  const rpmBurst = analyzeQuotaLimitError(
    'Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 15, model: gemini-3.1-flash-lite. Please retry in 30.89s.'
  );
  assert.equal(rpmBurst.isZeroQuotaLimit, false);
  assert.equal(rpmBurst.isPerMinuteBurst, true);
  assert.equal(rpmBurst.retryDelayMs, 30890);

  const zeroQuota = analyzeQuotaLimitError(
    'Quota exceeded for metric: generate_content_free_tier_requests, limit: 0, model: gemini-2.5-pro. Please retry in 12s.'
  );
  assert.equal(zeroQuota.isZeroQuotaLimit, true);
  assert.equal(zeroQuota.isPerMinuteBurst, false);

  const dailyQuota = analyzeQuotaLimitError('Quota exceeded: 20 requests per day.');
  assert.equal(dailyQuota.isZeroQuotaLimit, true);
  assert.equal(dailyQuota.isPerMinuteBurst, false);

  const generic429 = analyzeQuotaLimitError('RESOURCE_EXHAUSTED: too many requests');
  assert.equal(generic429.isZeroQuotaLimit, false);
  assert.equal(generic429.isPerMinuteBurst, false);
  assert.equal(generic429.retryDelayMs, null);
});

test('selectFailoverCandidateRoutes prioritizes backup API keys for the same model and interleaves across 5 keys', () => {
  const candidates = ['k1', 'k2', 'k3', 'k4', 'k5'].flatMap((conn) => [
    makeModel({
      routeId: `${conn}:gemini-3.1-flash-lite`,
      connectionId: conn,
      providerId: 'gemini',
      providerModelId: 'gemini-3.1-flash-lite',
    }),
    makeModel({
      routeId: `${conn}:gemini-4-neon`,
      connectionId: conn,
      providerId: 'gemini',
      providerModelId: 'gemini-4-neon',
    }),
    makeModel({
      routeId: `${conn}:gemini-4-hydrogen`,
      connectionId: conn,
      providerId: 'gemini',
      providerModelId: 'gemini-4-hydrogen',
    }),
  ]);

  const ordered = selectFailoverCandidateRoutes({
    primary: {
      routeId: 'k1:gemini-3.1-flash-lite',
      connectionId: 'k1',
      providerId: 'gemini',
      providerModelId: 'gemini-3.1-flash-lite',
    },
    candidates,
    requireTools: true,
    maxCandidates: 20,
  });

  // First 4 candidates MUST be the exact same model on keys k2..k5 (previously dropped by provider:model dedup!)
  assert.deepEqual(
    ordered.slice(0, 4).map((c) => c.routeId),
    [
      'k2:gemini-3.1-flash-lite',
      'k3:gemini-3.1-flash-lite',
      'k4:gemini-3.1-flash-lite',
      'k5:gemini-3.1-flash-lite',
    ]
  );

  // Next slots interleave across k2..k5 before falling back to other models on exhausted k1
  const beforeK1Alt = ordered.slice(4, 12);
  const k1Index = ordered.findIndex((c) => c.connectionId === 'k1');
  assert.ok(k1Index >= 12, `Expected all backup keys tried before k1 alternatives, got index ${k1Index}`);
  assert.equal(new Set(beforeK1Alt.slice(0, 4).map((c) => c.connectionId)).size, 4);
});

test('selectFailoverCandidateRoutes skips dead connections cleanly and respects capability requirements', () => {
  assert.equal(isConnectionWideQuotaOrAuthError('invalid_credentials', '401 invalid'), true);
  assert.equal(isConnectionWideQuotaOrAuthError('quota_exhausted', 'insufficient_quota'), true);
  assert.equal(
    isConnectionWideQuotaOrAuthError('rate_limit', 'Quota exceeded per minute model: gemini-3.1-flash-lite'),
    false
  );
  assert.equal(
    isConnectionWideQuotaOrAuthError(
      'rate_limit',
      'You exceeded your current quota, please check your plan and billing details. Quota exceeded for metric: generate_content_free_tier_requests, limit: 0, model: gemini-2.5-pro'
    ),
    false
  );

  const candidates = [
    makeModel({
      routeId: 'k1:alt-model',
      connectionId: 'k1',
      providerId: 'openai',
      providerModelId: 'alt-model',
      capabilities: { tools: true, structuredOutput: true, reasoning: false, vision: false, streaming: true },
    }),
    makeModel({
      routeId: 'k2:no-tools',
      connectionId: 'k2',
      providerId: 'openai',
      providerModelId: 'no-tools',
      capabilities: { tools: false, structuredOutput: false, reasoning: false, vision: false, streaming: true },
    }),
    makeModel({
      routeId: 'k3:capable-other',
      connectionId: 'k3',
      providerId: 'anthropic',
      providerModelId: 'claude-sonnet-4-5',
      capabilities: { tools: true, structuredOutput: true, reasoning: true, vision: false, streaming: true },
    }),
  ];

  const ordered = selectFailoverCandidateRoutes({
    primary: {
      routeId: 'k1:gpt-5',
      connectionId: 'k1',
      providerId: 'openai',
      providerModelId: 'gpt-5',
    },
    candidates,
    skipSameConnection: true,
    degradedConnectionIds: new Set(),
    requireTools: true,
  });

  // k1:alt-model is excluded (skipSameConnection=true); k3:capable-other ranks before k2:no-tools
  assert.deepEqual(
    ordered.map((c) => c.routeId),
    ['k3:capable-other', 'k2:no-tools']
  );
});

