import type {
  ModelCatalogEntry,
  RecommendationSelectorConfig,
  RoleTemplate,
} from './types';
import { scoreModelForSelector } from './catalog';

export const CORE_DEFAULT_ROLE_IDS = [
  'coordinator',
  'fullstack',
  'frontend',
  'backend',
  'testing',
  'design',
] as const;

export interface RoleAnalysisOutput {
  role: RoleTemplate;
  isCustom: boolean;
  recommendedSelectorKey: 'coding' | 'planning' | 'speed' | 'review' | 'cheap';
  requiredCapabilities: ('tools' | 'structuredOutput' | 'reasoning' | 'vision')[];
  suggestedTools: string[];
  systemPrompt: string;
  recommendedRouteId: string | null;
  recommendedModelName: string | null;
  recommendationReason: string;
}

export function slugifyRoleName(name: string): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return base || 'custom_role';
}

export function analyzeCustomRole(params: {
  name: string;
  description?: string;
  availableModels?: ModelCatalogEntry[];
  weights?: Record<string, RecommendationSelectorConfig>;
  existingRoles?: RoleTemplate[];
}): RoleAnalysisOutput {
  const rawName = (params.name || '').trim();
  const name = rawName.charAt(0).toUpperCase() + rawName.slice(1);
  const userDesc = (params.description || '').trim();

  const combinedText = `${name} ${userDesc}`.toLowerCase();

  let selectorKey: 'coding' | 'planning' | 'speed' | 'review' | 'cheap' = 'coding';
  const requiredCapabilities: ('tools' | 'structuredOutput' | 'reasoning' | 'vision')[] = ['tools'];
  let defaultTools: string[] = ['list_files', 'read_file', 'edit_file', 'write_file', 'grep_search', 'run_command'];
  let autoDescription = userDesc;

  // Domain Heuristics for Role Capabilities and Tools
  if (
    combinedText.includes('security') ||
    combinedText.includes('audit') ||
    combinedText.includes('vulnerability') ||
    combinedText.includes('penetration') ||
    combinedText.includes('solana') ||
    combinedText.includes('smart contract') ||
    combinedText.includes('compliance')
  ) {
    selectorKey = 'review';
    requiredCapabilities.push('reasoning', 'structuredOutput');
    defaultTools = [
      'list_files',
      'read_file',
      'grep_search',
      'search_files',
      'run_command',
      'read_diff',
      'browser_inspect',
    ];
    if (!autoDescription) {
      autoDescription = `Audits security boundaries, static analysis, access control, and vulnerability mitigations.`;
    }
  } else if (
    combinedText.includes('frontend') ||
    combinedText.includes('ui') ||
    combinedText.includes('ux') ||
    combinedText.includes('design') ||
    combinedText.includes('css') ||
    combinedText.includes('tailwind') ||
    combinedText.includes('animation')
  ) {
    selectorKey = 'coding';
    requiredCapabilities.push('vision', 'structuredOutput');
    defaultTools = [
      'list_files',
      'read_file',
      'edit_file',
      'write_file',
      'grep_search',
      'browser_inspect',
      'preview_component',
    ];
    if (!autoDescription) {
      autoDescription = `Builds responsive user interfaces, fluid animations, accessible components, and Tailwind layouts.`;
    }
  } else if (
    combinedText.includes('backend') ||
    combinedText.includes('api') ||
    combinedText.includes('database') ||
    combinedText.includes('sql') ||
    combinedText.includes('postgres') ||
    combinedText.includes('devops') ||
    combinedText.includes('cloud') ||
    combinedText.includes('docker')
  ) {
    selectorKey = 'coding';
    requiredCapabilities.push('structuredOutput', 'reasoning');
    defaultTools = [
      'list_files',
      'read_file',
      'edit_file',
      'write_file',
      'grep_search',
      'run_command',
      'exec_db_query',
      'publish_contract',
    ];
    if (!autoDescription) {
      autoDescription = `Architects robust server APIs, database schemas, background workers, and system integrations.`;
    }
  } else if (
    combinedText.includes('research') ||
    combinedText.includes('seo') ||
    combinedText.includes('growth') ||
    combinedText.includes('data') ||
    combinedText.includes('analytics') ||
    combinedText.includes('scraping') ||
    combinedText.includes('market')
  ) {
    selectorKey = 'planning';
    requiredCapabilities.push('reasoning');
    defaultTools = ['list_files', 'read_file', 'grep_search', 'web_search', 'write_file'];
    if (!autoDescription) {
      autoDescription = `Performs deep analysis, web research, market telemetry synthesis, and structured reporting.`;
    }
  } else if (
    combinedText.includes('qa') ||
    combinedText.includes('test') ||
    combinedText.includes('review') ||
    combinedText.includes('benchmark')
  ) {
    selectorKey = 'review';
    requiredCapabilities.push('structuredOutput');
    defaultTools = [
      'list_files',
      'read_file',
      'edit_file',
      'write_file',
      'run_command',
      'browser_inspect',
      'read_diff',
    ];
    if (!autoDescription) {
      autoDescription = `Writes rigorous automated tests, regression suites, and performs verification benchmarks.`;
    }
  } else {
    selectorKey = 'coding';
    if (!autoDescription) {
      autoDescription = `Specialized team agent for ${name} features, architecture, and verification.`;
    }
  }

  // Deduplicate capabilities
  const finalCaps = Array.from(new Set(requiredCapabilities));

  // Synthesize customized system prompt
  const defaultPrompt = `You are the specialized ${name}. ${autoDescription}
Verify all changes against specifications, enforce rigorous testing and accessibility, and collaborate with team agents via structured updates.`;

  const slug = `custom_${slugifyRoleName(name)}`;
  const role: RoleTemplate = {
    id: slug,
    name,
    description: autoDescription,
    defaultTools,
    requiredCapabilities: finalCaps,
    defaultPrompt,
  };

  // Model Matcher & Auto-Configuration
  const models = (params.availableModels ?? []).filter((m) => m.available !== false);
  let recommendedRouteId: string | null = null;
  let recommendedModelName: string | null = null;
  let recommendationReason = 'No active models found in catalog. Connect provider keys in Integrations.';

  if (models.length > 0) {
    const weightsConfig = params.weights?.[selectorKey] ?? {
      label: selectorKey,
      description: 'Auto-selector',
      weights: { tools: 25, structuredOutput: 20, reasoning: 30, vision: 15 },
    };

    const scored = models
      .map((m) => {
        const scoreRec = scoreModelForSelector(m, selectorKey, weightsConfig, role);
        let bonus = 0;
        // Bonus for having all required capabilities
        const hasAllCaps = finalCaps.every((c) => m.capabilities[c] === true);
        if (hasAllCaps) bonus += 20;
        if (finalCaps.includes('vision') && m.capabilities.vision) bonus += 15;
        if (finalCaps.includes('reasoning') && m.capabilities.reasoning) bonus += 15;
        return {
          model: m,
          score: scoreRec.score + bonus,
          reasons: scoreRec.reasons,
          hasAllCaps,
        };
      })
      .sort((a, b) => b.score - a.score);

    const best = scored[0];
    if (best) {
      recommendedRouteId = best.model.routeId;
      recommendedModelName = best.model.displayName;
      const capList = finalCaps.join(', ');
      recommendationReason = `Configured ${best.model.displayName} (${best.model.connectionLabel}): Optimal match for ${name} (${capList}) with score ${best.score}.`;
    }
  }

  return {
    role,
    isCustom: true,
    recommendedSelectorKey: selectorKey,
    requiredCapabilities: finalCaps,
    suggestedTools: defaultTools,
    systemPrompt: defaultPrompt,
    recommendedRouteId,
    recommendedModelName,
    recommendationReason,
  };
}
