import { isModelEligibleForAgentCatalog, scoreModelForSelector, getModelPreferenceRank } from '../src/core/catalog';
import {
  buildConfigDerivedAdaptation,
  normalizeExperienceMode,
  pickSystemAiAutoRoute,
  resolveEffectiveExperienceMode,
} from '../src/core/experience';
import { deriveHomePromptStarters } from '../src/core/formatting';
import { classifyTemplatePromptIntent } from '../src/core/templateGuard';
import { PROJECT_STARTER_TEMPLATES } from '../src/core/templates';
import type {
  ExperienceMode,
  ExperienceModeProfile,
  ModelCatalogEntry,
  ModelDiscoveryRules,
  RecommendationSelectorConfig,
  SystemAiAdaptation,
  SystemAiConfig,
  SystemAiPromptAnalysis,
  SystemAiRecommendation,
  SystemAiStarterPrompt,
} from '../src/core/types';
import { getConfigSection, getDb, safeJsonParse, updateConfigSection } from './db';
import { invokeModelTurn } from './providers';

function loadWorkspaceCatalogModels(workspaceId: string, userId?: string): ModelCatalogEntry[] {
  const db = getDb();
  const discoveryRules = getConfigSection<ModelDiscoveryRules>('modelDiscoveryRules', workspaceId);
  const rows = db
    .prepare(`
      SELECT mc.*, pc.provider_id, pc.label AS connection_label
      FROM model_catalog mc
      JOIN provider_connections pc ON mc.connection_id = pc.id
      WHERE pc.workspace_id = ? AND pc.status = 'active' AND mc.available = 1
        ${userId ? "AND (pc.share_scope = 'workspace' OR pc.owner_id = ?)" : ''}
    `)
    .all(...(userId ? [workspaceId, userId] : [workspaceId])) as Array<Record<string, unknown>>;

  return rows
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
      developer: String(r.developer || r.provider_id),
      description: String(r.description || ''),
      contextLength: r.context_length !== null && r.context_length !== undefined ? Number(r.context_length) : null,
      inputPricePerM: r.input_price_per_m !== null && r.input_price_per_m !== undefined ? String(r.input_price_per_m) : null,
      outputPricePerM: r.output_price_per_m !== null && r.output_price_per_m !== undefined ? String(r.output_price_per_m) : null,
      pricingCategory: String(r.pricing_category || 'unknown') as ModelCatalogEntry['pricingCategory'],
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
    }));
}

export function resolveSystemAiConfig(workspaceId: string): SystemAiConfig {
  const cfg = getConfigSection<Partial<SystemAiConfig>>('systemAi', workspaceId) || {};
  return {
    enabled: cfg.enabled !== false,
    modelRouteId: cfg.modelRouteId ? String(cfg.modelRouteId) : 'auto',
    autoAdaptUi: cfg.autoAdaptUi !== false,
    smartEscalationPrompt: cfg.smartEscalationPrompt !== false,
    autoRecommendSetup: cfg.autoRecommendSetup !== false,
    defaultExperienceMode: normalizeExperienceMode(cfg.defaultExperienceMode, 'non_coder'),
  };
}

export function resolveSystemAiRoute(workspaceId: string, userId?: string): ModelCatalogEntry | null {
  const sysCfg = resolveSystemAiConfig(workspaceId);
  if (!sysCfg.enabled) return null;

  const catalog = loadWorkspaceCatalogModels(workspaceId, userId);
  if (catalog.length === 0) return null;

  if (sysCfg.modelRouteId && sysCfg.modelRouteId !== 'auto') {
    const exact = catalog.find((c) => c.routeId === sysCfg.modelRouteId);
    if (exact) return exact;
  }

  const weights = getConfigSection<Record<string, RecommendationSelectorConfig>>('recommendationWeights', workspaceId);
  const discoveryRules = getConfigSection<ModelDiscoveryRules>('modelDiscoveryRules', workspaceId);
  return pickSystemAiAutoRoute(catalog, weights, discoveryRules);
}

export function getWorkspaceContextSnapshot(workspaceId: string, userId: string) {
  const db = getDb();
  const projectRows = db
    .prepare('SELECT id, name, goal, stack_profile_id, updated_at FROM projects WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT 12')
    .all(workspaceId) as Array<{ id: string; name: string; goal: string; stack_profile_id: string; updated_at: string }>;

  const chatRows = db
    .prepare('SELECT id, title, updated_at FROM workspace_chats WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT 8')
    .all(workspaceId) as Array<{ id: string; title: string; updated_at: string }>;

  const teamRows = db
    .prepare('SELECT id, name, description FROM teams WHERE workspace_id = ?')
    .all(workspaceId) as Array<{ id: string; name: string; description: string }>;

  const customTemplateCount = (
    db
      .prepare('SELECT COUNT(*) as cnt FROM workspace_templates WHERE workspace_id = ?')
      .get(workspaceId) as { cnt: number }
  ).cnt;

  const activeConnCount = (
    db
      .prepare("SELECT COUNT(*) as cnt FROM provider_connections WHERE workspace_id = ? AND status = 'active' AND (share_scope = 'workspace' OR owner_id = ?)")
      .get(workspaceId, userId) as { cnt: number }
  ).cnt;

  const hasTechnicalHistory = projectRows.some((p) =>
    /\b(api|backend|auth|database|postgres|oauth|webhook|microservice|sdk|server|typescript)\b/i.test(p.goal)
  );

  return {
    projectRows,
    chatRows,
    teamRows,
    customTemplateCount,
    activeConnCount,
    hasTechnicalHistory,
  };
}

function defaultStarterPromptsForMode(effectiveMode: 'non_coder' | 'coder'): SystemAiStarterPrompt[] {
  const base = deriveHomePromptStarters(PROJECT_STARTER_TEMPLATES);
  if (effectiveMode === 'non_coder') {
    return base.map((s) => ({
      id: s.id,
      label: s.label,
      prompt: s.prompt.replace(/\b(SQLite|REST API|JWT|schema|endpoints?)\b/gi, '').replace(/\s+/g, ' ').trim(),
      recommendedMode: 'build' as const,
    }));
  }
  return base.map((s) => ({
    id: s.id,
    label: s.label,
    prompt: s.prompt,
    recommendedMode: 'build' as const,
  }));
}

export async function adaptWorkspaceWithSystemAi(params: {
  workspaceId: string;
  userId: string;
  experienceMode: ExperienceMode;
  forceRefresh?: boolean;
}): Promise<SystemAiAdaptation> {
  const sysCfg = resolveSystemAiConfig(params.workspaceId);
  const profiles = getConfigSection<Record<string, ExperienceModeProfile>>('experienceModes', params.workspaceId);
  const snap = getWorkspaceContextSnapshot(params.workspaceId, params.userId);
  const effectiveMode = resolveEffectiveExperienceMode(params.experienceMode, {
    projectCount: snap.projectRows.length,
    hasTechnicalHistory: snap.hasTechnicalHistory,
  });

  const activeRoute = resolveSystemAiRoute(params.workspaceId, params.userId);
  const fallbackStarters = defaultStarterPromptsForMode(effectiveMode);
  const baseAdaptation = buildConfigDerivedAdaptation({
    mode: params.experienceMode,
    effectiveMode,
    profiles,
    starterPrompts: fallbackStarters,
    hasActiveKey: snap.activeConnCount > 0,
    systemModelRouteId: activeRoute?.routeId ?? null,
    systemModelDisplayName: activeRoute?.displayName ?? null,
    systemAiConfig: sysCfg,
  });

  const cacheKey = `systemAiAdaptation_${params.userId}_${params.experienceMode}`;
  const db = getDb();
  const cachedRow = db
    .prepare('SELECT value_json, updated_at FROM config_entries WHERE key = ? AND workspace_id = ?')
    .get(cacheKey, params.workspaceId) as { value_json: string; updated_at: string } | undefined;

  if (!params.forceRefresh && cachedRow) {
    const ageMs = Date.now() - new Date(cachedRow.updated_at).getTime();
    const parsed = safeJsonParse<SystemAiAdaptation | null>(cachedRow.value_json, null);
    if (parsed && ageMs < 6 * 60 * 60 * 1000 && parsed.effectiveMode === effectiveMode) {
      return parsed;
    }
  }

  if (!sysCfg.enabled || !sysCfg.autoAdaptUi || !activeRoute) {
    return baseAdaptation;
  }

  const schema = {
    type: 'object',
    properties: {
      heroHeadline: { type: 'string' },
      heroSubtitle: { type: 'string' },
      composerPlaceholder: { type: 'string' },
      templateSectionTitle: { type: 'string' },
      templateSectionSubtitle: { type: 'string' },
      recommendedModeSuggestion: {
        type: ['object', 'null'],
        properties: {
          mode: { type: 'string', enum: ['non_coder', 'coder', 'adaptive'] },
          reason: { type: 'string' },
        },
        required: ['mode', 'reason'],
      },
      recommendedAction: {
        type: ['object', 'null'],
        properties: {
          label: { type: 'string' },
          targetView: { type: 'string', enum: ['dashboard', 'templates', 'models', 'teams', 'connections', 'settings'] },
          reason: { type: 'string' },
        },
        required: ['label', 'targetView', 'reason'],
      },
      starterPrompts: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            label: { type: 'string' },
            prompt: { type: 'string' },
            recommendedMode: { type: 'string', enum: ['template', 'build', 'chat'] },
          },
          required: ['id', 'label', 'prompt', 'recommendedMode'],
        },
      },
    },
    required: [
      'heroHeadline',
      'heroSubtitle',
      'composerPlaceholder',
      'templateSectionTitle',
      'templateSectionSubtitle',
      'starterPrompts',
    ],
  };

  const sysPrompt = [
    'You are the dedicated System AI orchestrating the user experience of an application builder platform.',
    'Adapt the workspace welcome copy, starter prompt buttons, and non-blocking mode/setup suggestions dynamically to the user profile and workspace state.',
    'CRITICAL RULES:',
    '- If effectiveMode is "non_coder": use warm, plain-English, outcome-oriented copy. NEVER use technical jargon such as Node, SQLite, REST API, SQL, schema, TypeScript, containers, or endpoints.',
    '- If effectiveMode is "coder": use concise senior engineering workbench copy covering multi-agent architecture, backend APIs, data schemas, and tests.',
    '- Keep headlines under 10 words, subtitles under 20 words, and generate exactly 4 diverse, practical starterPrompts tailored to what this workspace has been creating.',
    '- If userMode is "non_coder" and projects show frequent backend work (or vice versa), you may populate recommendedModeSuggestion gently; otherwise return null.',
  ].join('\n');

  const contextPayload = {
    userMode: params.experienceMode,
    effectiveMode,
    activeModel: activeRoute.displayName,
    activeConnectionCount: snap.activeConnCount,
    projectCount: snap.projectRows.length,
    recentProjects: snap.projectRows.slice(0, 5).map((p) => ({ name: p.name, goal: p.goal.slice(0, 140) })),
    recentChats: snap.chatRows.slice(0, 4).map((c) => c.title),
    customTemplateCount: snap.customTemplateCount,
    configuredTeams: snap.teamRows.length,
    profileDefaults: profiles?.[effectiveMode] || null,
  };

  try {
    const result = await invokeModelTurn({
      routeId: activeRoute.routeId,
      systemPrompt: sysPrompt,
      messages: [
        {
          role: 'user',
          content: `Generate adapted workspace UI metadata JSON for this user context:\n${JSON.stringify(contextPayload, null, 2)}`,
        },
      ],
      jsonSchema: schema,
      workspaceId: params.workspaceId,
      timeoutMs: 18000,
      allowFallback: true,
      maxRetries: 1,
      retryBaseDelayMs: 600,
    });

    const parsed = JSON.parse(result.text.trim()) as Partial<SystemAiAdaptation>;
    const cleanStarters: SystemAiStarterPrompt[] = Array.isArray(parsed.starterPrompts)
      ? parsed.starterPrompts
          .filter((s) => s && typeof s.label === 'string' && typeof s.prompt === 'string')
          .slice(0, 4)
          .map((s, idx) => ({
            id: String(s.id || `ai_starter_${idx}`),
            label: String(s.label).trim().slice(0, 36),
            prompt: String(s.prompt).trim().slice(0, 220),
            recommendedMode: (s.recommendedMode === 'template' || s.recommendedMode === 'chat'
              ? s.recommendedMode
              : 'build') as 'template' | 'build' | 'chat',
          }))
      : fallbackStarters;

    const adaptation: SystemAiAdaptation = {
      generatedAt: new Date().toISOString(),
      source: 'system_ai',
      modelRouteId: activeRoute.routeId,
      modelDisplayName: activeRoute.displayName,
      effectiveMode,
      heroHeadline: String(parsed.heroHeadline || baseAdaptation.heroHeadline).trim().slice(0, 90),
      heroSubtitle: String(parsed.heroSubtitle || baseAdaptation.heroSubtitle).trim().slice(0, 180),
      composerPlaceholder: String(parsed.composerPlaceholder || baseAdaptation.composerPlaceholder).trim().slice(0, 180),
      templateSectionTitle: String(parsed.templateSectionTitle || baseAdaptation.templateSectionTitle).trim().slice(0, 80),
      templateSectionSubtitle: String(parsed.templateSectionSubtitle || baseAdaptation.templateSectionSubtitle).trim().slice(0, 180),
      recommendedModeSuggestion: parsed.recommendedModeSuggestion ?? null,
      recommendedAction: parsed.recommendedAction ?? baseAdaptation.recommendedAction,
      starterPrompts: cleanStarters.length > 0 ? cleanStarters : fallbackStarters,
    };

    updateConfigSection(cacheKey, params.workspaceId, adaptation, `system_ai:${activeRoute.providerModelId}`);
    return adaptation;
  } catch {
    return baseAdaptation;
  }
}

export async function analyzePromptWithSystemAi(params: {
  workspaceId: string;
  userId: string;
  prompt: string;
  experienceMode: ExperienceMode;
  priorTechnicalAttempts?: number;
}): Promise<SystemAiPromptAnalysis> {
  const prior = Math.max(0, Math.min(10, Number(params.priorTechnicalAttempts || 0) || 0));
  const deterministic = classifyTemplatePromptIntent(params.prompt, prior);
  const sysCfg = resolveSystemAiConfig(params.workspaceId);

  if (!sysCfg.enabled || !sysCfg.smartEscalationPrompt) {
    return {
      source: 'structural_check',
      modelDisplayName: null,
      verdict: 'template_ok',
      reason: 'Ready to generate a starter design with demo data.',
      detectedSignals: [],
      simplifiedPromptHint: params.prompt,
      recommendedTarget: 'template',
    };
  }

  if (deterministic.verdict === 'advanced_app_blocked') {
    return {
      source: 'structural_check',
      modelDisplayName: null,
      verdict: 'advanced_app_blocked',
      reason: deterministic.reason,
      detectedSignals: deterministic.detectedSignals,
      simplifiedPromptHint: deterministic.simplifiedPromptHint,
      recommendedTarget: 'build',
    };
  }

  const activeRoute = resolveSystemAiRoute(params.workspaceId, params.userId);
  if (!activeRoute) {
    return {
      source: 'structural_check',
      modelDisplayName: null,
      verdict: deterministic.verdict,
      reason: deterministic.reason,
      detectedSignals: deterministic.detectedSignals,
      simplifiedPromptHint: deterministic.simplifiedPromptHint,
      recommendedTarget: deterministic.verdict === 'template_ok' ? 'template' : 'build',
    };
  }

  const schema = {
    type: 'object',
    properties: {
      verdict: { type: 'string', enum: ['template_ok', 'borderline_confirm', 'advanced_app_blocked'] },
      reason: { type: 'string' },
      detectedSignals: { type: 'array', items: { type: 'string' } },
      simplifiedPromptHint: { type: 'string' },
    },
    required: ['verdict', 'reason', 'detectedSignals', 'simplifiedPromptHint'],
  };

  try {
    const result = await invokeModelTurn({
      routeId: activeRoute.routeId,
      systemPrompt: [
        'You classify whether a user prompt belongs in a fast starter design template OR requires a full multi-agent app build.',
        'Be honest and practical:',
        '- Informational sites, church/business showcases, landing pages, catalogs, booking demos, or portfolios WITH sample data belong in "template_ok" — never block or nag them.',
        '- Prompts mixing a simple site with account login, multi-user permissions, or external services on a first attempt belong in "borderline_confirm" so the user can choose cleanly.',
        '- Complex software (OAuth, live payment webhooks, real-time multiplayer, multi-tenant platforms) belongs in "advanced_app_blocked".',
        'Write reason in plain, jargon-free English if userMode is "non_coder". Never auto-switch without asking.',
      ].join('\n'),
      messages: [
        {
          role: 'user',
          content: JSON.stringify({
            userMode: params.experienceMode,
            priorTechnicalAttempts: prior,
            prompt: params.prompt.slice(0, 1200),
          }),
        },
      ],
      jsonSchema: schema,
      workspaceId: params.workspaceId,
      timeoutMs: 12000,
      allowFallback: true,
      maxRetries: 1,
      retryBaseDelayMs: 500,
    });

    const parsed = JSON.parse(result.text.trim()) as {
      verdict?: 'template_ok' | 'borderline_confirm' | 'advanced_app_blocked';
      reason?: string;
      detectedSignals?: string[];
      simplifiedPromptHint?: string;
    };

    const verdict = parsed.verdict || deterministic.verdict;
    return {
      source: 'system_ai',
      modelDisplayName: activeRoute.displayName,
      verdict,
      reason: String(parsed.reason || deterministic.reason).trim(),
      detectedSignals: Array.isArray(parsed.detectedSignals)
        ? parsed.detectedSignals.map((s) => String(s)).slice(0, 4)
        : deterministic.detectedSignals,
      simplifiedPromptHint: String(parsed.simplifiedPromptHint || deterministic.simplifiedPromptHint).trim(),
      recommendedTarget: verdict === 'template_ok' ? 'template' : 'build',
    };
  } catch {
    return {
      source: 'structural_check',
      modelDisplayName: null,
      verdict: deterministic.verdict,
      reason: deterministic.reason,
      detectedSignals: deterministic.detectedSignals,
      simplifiedPromptHint: deterministic.simplifiedPromptHint,
      recommendedTarget: deterministic.verdict === 'template_ok' ? 'template' : 'build',
    };
  }
}

export async function recommendWorkspaceSetupWithSystemAi(params: {
  workspaceId: string;
  userId: string;
  experienceMode: ExperienceMode;
}): Promise<SystemAiRecommendation> {
  const catalog = loadWorkspaceCatalogModels(params.workspaceId, params.userId);
  const weights = getConfigSection<Record<string, RecommendationSelectorConfig>>('recommendationWeights', params.workspaceId);
  const discoveryRules = getConfigSection<ModelDiscoveryRules>('modelDiscoveryRules', params.workspaceId);
  const snap = getWorkspaceContextSnapshot(params.workspaceId, params.userId);
  const pickedAuto = pickSystemAiAutoRoute(catalog, weights, discoveryRules);
  const activeRoute = resolveSystemAiRoute(params.workspaceId, params.userId) ?? pickedAuto;

  const fallbackRecommendedMode: ExperienceMode = snap.hasTechnicalHistory
    ? 'coder'
    : snap.projectRows.length >= 2
    ? 'adaptive'
    : params.experienceMode;

  const deterministicRec: SystemAiRecommendation = {
    generatedAt: new Date().toISOString(),
    modelDisplayName: activeRoute?.displayName ?? null,
    recommendedSystemRouteId: pickedAuto?.routeId ?? null,
    recommendedSystemModelName: pickedAuto?.displayName ?? null,
    recommendedExperienceMode: fallbackRecommendedMode,
    summary: activeRoute
      ? `Using ${activeRoute.displayName} as your workspace System AI across ${snap.activeConnCount} active provider connection(s).`
      : 'Connect an AI provider key in Integrations so your workspace System AI can activate automatically.',
    suggestions: [
      ...(snap.activeConnCount === 0
        ? [
            {
              title: 'Connect an AI provider key',
              detail: 'Add a Gemini, OpenAI, or Anthropic key in Integrations to enable builds and System AI adaptation.',
              actionType: 'connect_provider' as const,
            },
          ]
        : []),
      ...(pickedAuto
        ? [
            {
              title: `Use ${pickedAuto.displayName} for System AI`,
              detail: 'Balances fast response speed with reliable structured reasoning across connected models.',
              actionType: 'set_system_model' as const,
              actionValue: pickedAuto.routeId,
            },
          ]
        : []),
      ...(fallbackRecommendedMode !== params.experienceMode
        ? [
            {
              title: `Switch to ${fallbackRecommendedMode === 'coder' ? 'Coder (Full Engineering)' : fallbackRecommendedMode === 'non_coder' ? 'Non-Coder (Guided Studio)' : 'Adaptive'} mode`,
              detail: 'Matches your workspace complexity and recent builds.',
              actionType: 'switch_mode' as const,
              actionValue: fallbackRecommendedMode,
            },
          ]
        : []),
      ...(snap.activeConnCount > 0 && snap.teamRows.length === 0
        ? [
            {
              title: 'Assemble an AI build team automatically',
              detail: 'Assigns planner, coder, and reviewer roles from your strongest available models.',
              actionType: 'assemble_team' as const,
            },
          ]
        : []),
    ],
  };

  if (!activeRoute) return deterministicRec;

  const codingSelector = weights?.coding ?? Object.values(weights || {})[0];
  const topCandidates = [...catalog]
    .sort((a, b) => {
      const sa = codingSelector ? scoreModelForSelector(a, 'coding', codingSelector).score : 50;
      const sb = codingSelector ? scoreModelForSelector(b, 'coding', codingSelector).score : 50;
      if (sb !== sa) return sb - sa;
      return getModelPreferenceRank(a.providerId, a.providerModelId, discoveryRules) - getModelPreferenceRank(b.providerId, b.providerModelId, discoveryRules);
    })
    .slice(0, 8)
    .map((m) => ({
      routeId: m.routeId,
      displayName: m.displayName,
      provider: m.providerId,
      contextLength: m.contextLength,
      pricingCategory: m.pricingCategory,
      capabilities: m.capabilities,
    }));

  const schema = {
    type: 'object',
    properties: {
      summary: { type: 'string' },
      recommendedSystemRouteId: { type: ['string', 'null'] },
      recommendedExperienceMode: { type: 'string', enum: ['non_coder', 'coder', 'adaptive'] },
      suggestions: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            detail: { type: 'string' },
            actionType: {
              type: 'string',
              enum: ['switch_mode', 'set_system_model', 'assemble_team', 'connect_provider', 'none'],
            },
            actionValue: { type: ['string', 'null'] },
          },
          required: ['title', 'detail', 'actionType'],
        },
      },
    },
    required: ['summary', 'recommendedExperienceMode', 'suggestions'],
  };

  try {
    const result = await invokeModelTurn({
      routeId: activeRoute.routeId,
      systemPrompt: [
        'You are the dedicated System AI evaluating a user workspace setup.',
        'Provide a concise assessment and 2-3 high-value actionable setup recommendations based ONLY on real connected models, project history, and teams.',
        'Never invent routeIds outside topCandidates.',
      ].join('\n'),
      messages: [
        {
          role: 'user',
          content: JSON.stringify({
            currentExperienceMode: params.experienceMode,
            projectCount: snap.projectRows.length,
            recentProjectGoals: snap.projectRows.slice(0, 4).map((p) => p.goal.slice(0, 120)),
            teamCount: snap.teamRows.length,
            topCandidates,
          }),
        },
      ],
      jsonSchema: schema,
      workspaceId: params.workspaceId,
      timeoutMs: 14000,
      allowFallback: true,
      maxRetries: 1,
      retryBaseDelayMs: 500,
    });

    const parsed = JSON.parse(result.text.trim()) as {
      summary?: string;
      recommendedSystemRouteId?: string | null;
      recommendedExperienceMode?: ExperienceMode;
      suggestions?: Array<{
        title: string;
        detail: string;
        actionType: 'switch_mode' | 'set_system_model' | 'assemble_team' | 'connect_provider' | 'none';
        actionValue?: string | null;
      }>;
    };

    const validRoute = parsed.recommendedSystemRouteId
      ? catalog.find((c) => c.routeId === parsed.recommendedSystemRouteId)
      : undefined;

    const mappedSuggestions: SystemAiRecommendation['suggestions'] = (parsed.suggestions || [])
      .slice(0, 4)
      .map((s) => ({
        title: String(s.title || '').trim(),
        detail: String(s.detail || '').trim(),
        actionType: s.actionType,
        ...(s.actionValue ? { actionValue: String(s.actionValue) } : {}),
      }))
      .filter((s) => s.title && s.detail);

    return {
      generatedAt: new Date().toISOString(),
      modelDisplayName: activeRoute.displayName,
      recommendedSystemRouteId: validRoute?.routeId ?? pickedAuto?.routeId ?? null,
      recommendedSystemModelName: validRoute?.displayName ?? pickedAuto?.displayName ?? null,
      recommendedExperienceMode: parsed.recommendedExperienceMode || fallbackRecommendedMode,
      summary: String(parsed.summary || deterministicRec.summary).trim(),
      suggestions: mappedSuggestions.length > 0 ? mappedSuggestions : deterministicRec.suggestions,
    };
  } catch {
    return deterministicRec;
  }
}
