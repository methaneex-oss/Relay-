import type { ModelCatalogEntry, RoleTemplate, TeamAgent } from './types';

export interface TeamRosterAgentInput {
  id: string;
  name: string;
  roleIds: string[];
  modelRouteId: string;
  isCoordinator: boolean;
  tools?: string[];
  modelDisplayName?: string;
  connectionLabel?: string;
}

export interface TeamMemberSummary {
  id: string;
  name: string;
  isCoordinator: boolean;
  primaryRoleLabel: string;
  roleLabels: string[];
  modelRouteId: string;
  modelDisplayName: string;
  connectionLabel: string;
  providerId: string;
  isModelAvailable: boolean;
  toolCount: number;
}

export interface TeamRosterSummary {
  totalAgents: number;
  coordinator: TeamMemberSummary | null;
  specialists: TeamMemberSummary[];
  distinctModelCount: number;
  distinctProviderCount: number;
  crossModelReady: boolean;
  unavailableCount: number;
  recommendedWorkers: number;
}

function humanizeRoleSlug(roleId: string): string {
  const cleaned = roleId.replace(/^custom_/, '').replace(/_/g, ' ').trim();
  if (!cleaned) return 'Specialist';
  return cleaned.replace(/\b\w/g, (c) => c.toUpperCase());
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const PROVIDER_DISPLAY_NAMES: Record<string, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  gemini: 'Google Gemini',
  google: 'Google Gemini',
  openrouter: 'OpenRouter',
  groq: 'Groq',
  mistral: 'Mistral',
  deepseek: 'DeepSeek',
  xai: 'xAI',
};

export function sanitizeConnectionLabel(label: string | undefined, providerId?: string): string {
  const trimmed = (label ?? '').trim();
  if (!trimmed) {
    const p = (providerId ?? '').trim().toLowerCase();
    return p ? `${PROVIDER_DISPLAY_NAMES[p] ?? humanizeRoleSlug(p)} Key` : '';
  }
  if (EMAIL_PATTERN.test(trimmed)) {
    const p = (providerId ?? '').trim().toLowerCase();
    return p ? `${PROVIDER_DISPLAY_NAMES[p] ?? humanizeRoleSlug(p)} Key` : 'Connected Key';
  }
  return trimmed;
}

export function summarizeTeamRoster(
  agents: ReadonlyArray<TeamRosterAgentInput | TeamAgent>,
  modelPool: ReadonlyArray<Pick<ModelCatalogEntry, 'routeId' | 'displayName' | 'connectionLabel' | 'providerId' | 'available'>>,
  roles: ReadonlyArray<Pick<RoleTemplate, 'id' | 'name'>> = []
): TeamRosterSummary {
  if (!agents || agents.length === 0) {
    return {
      totalAgents: 0,
      coordinator: null,
      specialists: [],
      distinctModelCount: 0,
      distinctProviderCount: 0,
      crossModelReady: false,
      unavailableCount: 0,
      recommendedWorkers: 1,
    };
  }

  const modelMap = new Map(modelPool.map((m) => [m.routeId, m]));
  const roleMap = new Map(roles.map((r) => [r.id, r.name]));

  const members: TeamMemberSummary[] = agents.map((ag) => {
    const matched = ag.modelRouteId ? modelMap.get(ag.modelRouteId) : undefined;
    const roleIds = Array.isArray(ag.roleIds) ? ag.roleIds : [];
    const roleLabels = roleIds.map((rid) => roleMap.get(rid) ?? humanizeRoleSlug(rid));
    const displayModel =
      matched?.displayName ||
      ('modelDisplayName' in ag && ag.modelDisplayName ? ag.modelDisplayName : '') ||
      (ag.modelRouteId ? ag.modelRouteId : 'Unassigned model');
    const rawConnLabel =
      matched?.connectionLabel ||
      ('connectionLabel' in ag && ag.connectionLabel ? ag.connectionLabel : '') ||
      '';
    const providerId = matched?.providerId ?? '';
    const connLabel = sanitizeConnectionLabel(rawConnLabel, providerId);
    const isAvailable = matched ? matched.available !== false : Boolean(ag.modelRouteId && modelPool.length === 0);

    return {
      id: ag.id,
      name: ag.name || 'Agent',
      isCoordinator: Boolean(ag.isCoordinator),
      primaryRoleLabel: roleLabels[0] ?? (ag.isCoordinator ? 'Coordinator' : 'Specialist'),
      roleLabels,
      modelRouteId: ag.modelRouteId,
      modelDisplayName: displayModel,
      connectionLabel: connLabel,
      providerId,
      isModelAvailable: isAvailable,
      toolCount: Array.isArray(ag.tools) ? ag.tools.length : 0,
    };
  });

  const coordinatorIdx = members.findIndex((m) => m.isCoordinator);
  const resolvedCoordIdx = coordinatorIdx >= 0 ? coordinatorIdx : 0;
  const coordinator = { ...members[resolvedCoordIdx], isCoordinator: true };
  const specialists = members.filter((_, idx) => idx !== resolvedCoordIdx);

  const distinctModels = new Set(members.map((m) => m.modelRouteId).filter(Boolean));
  const distinctProviders = new Set(members.map((m) => m.providerId).filter(Boolean));
  const availableMembers = members.filter((m) => m.isModelAvailable);
  const availableDistinctModels = new Set(availableMembers.map((m) => m.modelRouteId).filter(Boolean));
  const availableDistinctProviders = new Set(availableMembers.map((m) => m.providerId).filter(Boolean));
  const unavailableCount = members.filter((m) => !m.isModelAvailable).length;
  const recommendedWorkers = Math.max(1, Math.min(12, Math.max(2, specialists.length || 1)));

  return {
    totalAgents: members.length,
    coordinator,
    specialists,
    distinctModelCount: distinctModels.size,
    distinctProviderCount: distinctProviders.size,
    crossModelReady: availableDistinctModels.size >= 2 || availableDistinctProviders.size >= 2,
    unavailableCount,
    recommendedWorkers,
  };
}

export function formatConcurrencyProfileLabel(maxConcurrency: number, mode: 'build' | 'plan' | 'chat' | 'arena'): string {
  if (mode === 'plan') return 'Plan';
  if (maxConcurrency >= 8) return `Max (${maxConcurrency}w)`;
  if (maxConcurrency >= 4) return `Parallel (${maxConcurrency}w)`;
  return `Standard (${maxConcurrency}w)`;
}
