import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeCustomRole, slugifyRoleName, CORE_DEFAULT_ROLE_IDS } from './roleAnalyzer';
import type { ModelCatalogEntry } from './types';

function makeMockModel(overrides: Partial<ModelCatalogEntry>): ModelCatalogEntry {
  return {
    routeId: 'route-default',
    connectionId: 'conn-1',
    connectionLabel: 'Server Provider',
    providerId: 'gemini',
    providerModelId: 'gemini-3.1-flash-lite',
    displayName: 'Gemini 3.1 Flash Lite',
    developer: 'Google',
    description: 'Fast multimodal model',
    contextLength: 1000000,
    inputPricePerM: '0.075',
    outputPricePerM: '0.30',
    pricingCategory: 'paid',
    additionalFees: {},
    capabilities: {
      tools: true,
      structuredOutput: true,
      reasoning: true,
      vision: true,
      streaming: true,
    },
    observedLatencyMs: 400,
    available: true,
    fetchedAt: new Date().toISOString(),
    ...overrides,
  };
}

test('slugifyRoleName produces clean, deterministic identifiers', () => {
  assert.equal(slugifyRoleName('Solana Smart Contract Auditor'), 'solana_smart_contract_auditor');
  assert.equal(slugifyRoleName('  UI/UX & Animation Specialist!  '), 'ui_ux_animation_specialist');
  assert.equal(slugifyRoleName(''), 'custom_role');
});

test('CORE_DEFAULT_ROLE_IDS contains curated 6 essential roles', () => {
  assert.equal(CORE_DEFAULT_ROLE_IDS.length, 6);
  assert.ok(CORE_DEFAULT_ROLE_IDS.includes('coordinator'));
  assert.ok(CORE_DEFAULT_ROLE_IDS.includes('fullstack'));
  assert.ok(CORE_DEFAULT_ROLE_IDS.includes('frontend'));
  assert.ok(CORE_DEFAULT_ROLE_IDS.includes('backend'));
  assert.ok(CORE_DEFAULT_ROLE_IDS.includes('testing'));
  assert.ok(CORE_DEFAULT_ROLE_IDS.includes('design'));
});

test('analyzeCustomRole derives security auditor requirements and matches reasoning model', () => {
  const models: ModelCatalogEntry[] = [
    makeMockModel({
      routeId: 'model-basic',
      displayName: 'Basic Bot',
      capabilities: { tools: true, structuredOutput: false, reasoning: false, vision: false, streaming: true },
    }),
    makeMockModel({
      routeId: 'model-reasoning',
      displayName: 'Reasoning Master 3.1',
      capabilities: { tools: true, structuredOutput: true, reasoning: true, vision: false, streaming: true },
    }),
  ];

  const result = analyzeCustomRole({
    name: 'Solana Smart Contract Auditor',
    description: 'Audits Anchor code for reentrancy and arithmetic overflows',
    availableModels: models,
  });

  assert.equal(result.isCustom, true);
  assert.equal(result.role.id, 'custom_solana_smart_contract_auditor');
  assert.equal(result.recommendedSelectorKey, 'review');
  assert.ok(result.requiredCapabilities.includes('reasoning'));
  assert.ok(result.requiredCapabilities.includes('tools'));
  assert.ok(result.suggestedTools.includes('read_diff'));
  assert.equal(result.recommendedRouteId, 'model-reasoning');
  assert.ok(result.recommendationReason.includes('Reasoning Master 3.1'));
});

test('analyzeCustomRole derives frontend UI requirements and matches vision model', () => {
  const models: ModelCatalogEntry[] = [
    makeMockModel({
      routeId: 'model-text-only',
      displayName: 'Text Only Coder',
      capabilities: { tools: true, structuredOutput: true, reasoning: true, vision: false, streaming: true },
    }),
    makeMockModel({
      routeId: 'model-vision',
      displayName: 'Vision UI Specialist',
      capabilities: { tools: true, structuredOutput: true, reasoning: true, vision: true, streaming: true },
    }),
  ];

  const result = analyzeCustomRole({
    name: 'Tailwind & Animation Designer',
    description: 'Designs modern mobile-friendly components with CSS microinteractions',
    availableModels: models,
  });

  assert.ok(result.requiredCapabilities.includes('vision'));
  assert.ok(result.suggestedTools.includes('preview_component'));
  assert.equal(result.recommendedRouteId, 'model-vision');
  assert.ok(result.recommendationReason.includes('Vision UI Specialist'));
});
