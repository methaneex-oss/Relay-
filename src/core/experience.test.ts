import test from 'node:test';
import assert from 'node:assert/strict';
import defaults from '../../config/platform.defaults.json';
import {
  buildConfigDerivedAdaptation,
  normalizeExperienceMode,
  pickSystemAiAutoRoute,
  resolveEffectiveExperienceMode,
  resolveVisibleNavIds,
} from './experience';
import type { ExperienceModeProfile, ModelCatalogEntry, ModelDiscoveryRules, RecommendationSelectorConfig } from './types';

function makeModel(overrides: Partial<ModelCatalogEntry>): ModelCatalogEntry {
  return {
    routeId: 'route_1',
    connectionId: 'conn_1',
    connectionLabel: 'Gemini',
    providerId: 'gemini',
    providerModelId: 'gemini-2.5-flash',
    displayName: 'Gemini 2.5 Flash',
    developer: 'Google',
    description: 'Fast general model',
    contextLength: 1000000,
    inputPricePerM: '0.15',
    outputPricePerM: '0.60',
    pricingCategory: 'paid',
    additionalFees: {},
    capabilities: {
      tools: true,
      structuredOutput: true,
      reasoning: true,
      vision: true,
      streaming: true,
    },
    observedLatencyMs: 650,
    available: true,
    fetchedAt: new Date().toISOString(),
    rawMeta: {},
    ...overrides,
  };
}

test('normalizeExperienceMode normalizes aliases safely', () => {
  assert.equal(normalizeExperienceMode('coder'), 'coder');
  assert.equal(normalizeExperienceMode('PRO'), 'coder');
  assert.equal(normalizeExperienceMode('non-coder'), 'non_coder');
  assert.equal(normalizeExperienceMode('guided'), 'non_coder');
  assert.equal(normalizeExperienceMode('adaptive'), 'adaptive');
  assert.equal(normalizeExperienceMode('unknown', 'non_coder'), 'non_coder');
});

test('resolveEffectiveExperienceMode resolves non_coder, coder, and adaptive dynamically', () => {
  assert.equal(resolveEffectiveExperienceMode('non_coder', { projectCount: 10, hasTechnicalHistory: true }), 'non_coder');
  assert.equal(resolveEffectiveExperienceMode('coder', { projectCount: 0 }), 'coder');
  assert.equal(resolveEffectiveExperienceMode('adaptive', { projectCount: 0, hasTechnicalHistory: false }), 'non_coder');
  assert.equal(resolveEffectiveExperienceMode('adaptive', { projectCount: 3 }), 'coder');
  assert.equal(resolveEffectiveExperienceMode('adaptive', { projectCount: 1, recommendedMode: 'coder' }), 'coder');
});

test('resolveVisibleNavIds reads configured experienceModes profiles', () => {
  const profiles = defaults.experienceModes as unknown as Record<string, ExperienceModeProfile>;
  const nonCoderNav = resolveVisibleNavIds('non_coder', 'non_coder', profiles);
  assert.deepEqual(nonCoderNav, ['dashboard', 'templates', 'connections', 'settings']);
  assert.equal(nonCoderNav.includes('models'), false);

  const coderNav = resolveVisibleNavIds('coder', 'coder', profiles);
  assert.equal(coderNav.includes('models'), true);
  assert.equal(coderNav.includes('teams'), true);
});

test('pickSystemAiAutoRoute selects highest-scoring available model without hardcoding', () => {
  const weights = defaults.recommendationWeights as unknown as Record<string, RecommendationSelectorConfig>;
  const discoveryRules = defaults.modelDiscoveryRules as unknown as ModelDiscoveryRules;
  const weak = makeModel({
    routeId: 'r_weak',
    providerModelId: 'tiny-text-model',
    displayName: 'Tiny Model',
    capabilities: { tools: false, structuredOutput: false, reasoning: false, vision: false, streaming: true },
    contextLength: 4096,
    observedLatencyMs: 3200,
  });
  const strong = makeModel({
    routeId: 'r_strong',
    providerModelId: 'gemini-2.5-flash',
    displayName: 'Gemini 2.5 Flash',
  });
  const unavailable = makeModel({
    routeId: 'r_down',
    providerModelId: 'gemini-2.5-pro',
    available: false,
  });

  const picked = pickSystemAiAutoRoute([weak, unavailable, strong], weights, discoveryRules);
  assert.equal(picked?.routeId, 'r_strong');
  assert.equal(pickSystemAiAutoRoute([unavailable], weights, discoveryRules), null);
});

test('buildConfigDerivedAdaptation builds clean adaptation from workspace config', () => {
  const profiles = defaults.experienceModes as unknown as Record<string, ExperienceModeProfile>;
  const res = buildConfigDerivedAdaptation({
    mode: 'non_coder',
    effectiveMode: 'non_coder',
    profiles,
    starterPrompts: [{ id: 's1', label: 'Church site', prompt: 'Create a church portal', recommendedMode: 'template' }],
    hasActiveKey: false,
    systemModelRouteId: null,
    systemModelDisplayName: null,
  });

  assert.equal(res.effectiveMode, 'non_coder');
  assert.equal(res.source, 'workspace_config');
  assert.equal(res.heroHeadline, profiles.non_coder.heroHeadline);
  assert.equal(res.recommendedAction?.targetView, 'connections');
});
