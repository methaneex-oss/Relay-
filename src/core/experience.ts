import { scoreModelForSelector } from './catalog';
import type {
  ExperienceMode,
  ExperienceModeProfile,
  ModelCatalogEntry,
  ModelDiscoveryRules,
  RecommendationSelectorConfig,
  SystemAiAdaptation,
  SystemAiConfig,
  SystemAiStarterPrompt,
} from './types';

export function normalizeExperienceMode(
  raw?: string | null,
  fallback: ExperienceMode = 'non_coder'
): ExperienceMode {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'coder' || clean === 'developer' || clean === 'pro') return 'coder';
  if (clean === 'non_coder' || clean === 'non-coder' || clean === 'guided' || clean === 'nocode') {
    return 'non_coder';
  }
  if (clean === 'adaptive' || clean === 'auto') return 'adaptive';
  return fallback;
}

export function resolveEffectiveExperienceMode(
  userMode: ExperienceMode,
  options: {
    recommendedMode?: ExperienceMode | null;
    projectCount?: number;
    hasTechnicalHistory?: boolean;
  } = {}
): 'non_coder' | 'coder' {
  if (userMode === 'coder') return 'coder';
  if (userMode === 'non_coder') return 'non_coder';
  if (options.recommendedMode === 'coder') return 'coder';
  if (options.recommendedMode === 'non_coder') return 'non_coder';
  if (options.hasTechnicalHistory || (options.projectCount ?? 0) > 2) return 'coder';
  return 'non_coder';
}

export function resolveVisibleNavIds(
  mode: ExperienceMode,
  effectiveMode: 'non_coder' | 'coder',
  profiles: Record<string, ExperienceModeProfile> | undefined
): string[] {
  const profile =
    profiles?.[mode] ??
    profiles?.[effectiveMode];
  if (profile && Array.isArray(profile.visibleNavIds) && profile.visibleNavIds.length > 0) {
    return profile.visibleNavIds;
  }
  return effectiveMode === 'non_coder'
    ? ['dashboard', 'templates', 'connections', 'settings']
    : ['dashboard', 'templates', 'models', 'teams', 'connections', 'settings'];
}

export function pickSystemAiAutoRoute(
  candidates: ModelCatalogEntry[],
  weights: Record<string, RecommendationSelectorConfig> | undefined,
  discoveryRules?: ModelDiscoveryRules
): ModelCatalogEntry | null {
  const active = candidates.filter((c) => c.available);
  if (active.length === 0) return null;

  const selector: RecommendationSelectorConfig =
    weights?.planning ??
    weights?.coding ??
    Object.values(weights || {})[0] ?? {
      label: 'System AI',
      description: 'Structured reasoning + fast response',
      weights: { structuredOutput: 35, tools: 20, lowLatency: 25, context32k: 20 },
    };

  const preferredOrder = discoveryRules?.gemini?.preferredOrderPrefixes ?? [];

  const ranked = [...active]
    .map((entry) => {
      const scored = scoreModelForSelector(entry, 'planning', selector).score;
      const structuredBonus = entry.capabilities?.structuredOutput ? 14 : 0;
      const prefIdx = preferredOrder.findIndex((p) =>
        entry.providerModelId.toLowerCase().includes(p.toLowerCase())
      );
      const prefBonus = prefIdx >= 0 ? Math.max(2, 16 - prefIdx * 3) : 0;
      return {
        entry,
        totalScore: scored + structuredBonus + prefBonus,
      };
    })
    .sort((a, b) => b.totalScore - a.totalScore);

  return ranked[0]?.entry ?? null;
}

export function buildConfigDerivedAdaptation(params: {
  mode: ExperienceMode;
  effectiveMode: 'non_coder' | 'coder';
  profiles: Record<string, ExperienceModeProfile> | undefined;
  starterPrompts: SystemAiStarterPrompt[];
  hasActiveKey: boolean;
  systemModelRouteId: string | null;
  systemModelDisplayName: string | null;
  systemAiConfig?: SystemAiConfig;
}): SystemAiAdaptation {
  const profile = params.profiles?.[params.mode] ?? params.profiles?.[params.effectiveMode];
  const fallbackProfile = params.profiles?.[params.effectiveMode];

  return {
    generatedAt: new Date().toISOString(),
    source: 'workspace_config',
    modelRouteId: params.systemModelRouteId,
    modelDisplayName: params.systemModelDisplayName,
    effectiveMode: params.effectiveMode,
    heroHeadline: profile?.heroHeadline || fallbackProfile?.heroHeadline || 'What would you like to build?',
    heroSubtitle: profile?.heroSubtitle || fallbackProfile?.heroSubtitle || '',
    composerPlaceholder:
      profile?.composerPlaceholder || fallbackProfile?.composerPlaceholder || 'Describe what you want to create...',
    templateSectionTitle:
      profile?.templateSectionTitle || fallbackProfile?.templateSectionTitle || 'Featured templates',
    templateSectionSubtitle:
      profile?.templateSectionSubtitle || fallbackProfile?.templateSectionSubtitle || '',
    recommendedModeSuggestion: null,
    recommendedAction: !params.hasActiveKey
      ? {
          label: 'Connect AI key',
          targetView: 'connections',
          reason: 'Connect an AI provider key to activate your System AI and app builder.',
        }
      : null,
    starterPrompts: params.starterPrompts,
  };
}
