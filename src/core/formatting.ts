import type { StarterTemplateMeta, TemplateCategory } from './templates';

const TOKEN_DISPLAY_MAP: Record<string, string> = {
  ts: 'TypeScript',
  typescript: 'TypeScript',
  js: 'JavaScript',
  javascript: 'JavaScript',
  api: 'API',
  pwa: 'PWA',
  sql: 'SQL',
  sqlite: 'SQLite',
  ui: 'UI',
  cli: 'CLI',
  saas: 'SaaS',
  ai: 'AI',
  node: 'Node.js',
};

const RUN_STATUS_LABELS: Record<string, string> = {
  queued: 'Queued',
  running: 'Building',
  waiting: 'Paused for Input',
  finished: 'Completed',
  failed: 'Needs Attention',
  cancelling: 'Stopping',
  cancelled: 'Stopped',
  stopped_at_limit: 'Limit Reached',
};

const REVIEW_STATUS_LABELS: Record<string, string> = {
  not_requested: 'Pending Review',
  pending: 'Reviewing',
  approved: 'Code Reviewed',
  changes_requested: 'Revisions Requested',
  stale_after_revision: 'Outdated After Edit',
};

const EXECUTION_STATUS_LABELS: Record<string, string> = {
  not_performed: 'Not Tested Yet',
  scheduled: 'Scheduled',
  running: 'Testing',
  tests_passed: 'Checks Passed',
  tests_failed: 'Checks Failed',
  no_tests_discovered: 'No Tests Found',
  command_failed: 'Build Command Failed',
  timed_out: 'Check Timed Out',
  untested_changes: 'Changed After Tests',
};

const INTEGRATION_STATUS_LABELS: Record<string, string> = {
  draft: 'Working Draft',
  awaiting_merge: 'Paused for Merge',
  merged: 'Merged',
  verification_pending: 'Verifying Changes',
  conflict: 'Merge Conflict',
  verified_integrated: 'Verified & Merged',
};

const PREVIEW_STATUS_LABELS: Record<string, string> = {
  not_applicable: 'Not Started',
  provisioning: 'Preparing',
  building: 'Building Preview',
  starting: 'Starting Server',
  ready: 'Live & Ready',
  unhealthy: 'Unhealthy',
  stopped: 'Stopped',
  unavailable: 'Unavailable',
};

const TASK_STATUS_LABELS: Record<string, string> = {
  proposed: 'Proposed',
  ready: 'Ready',
  assigned: 'Assigned',
  running: 'Working',
  waiting_dependency: 'Waiting on Dependency',
  waiting_tool: 'Waiting on Tool',
  waiting_approval: 'Waiting for Approval',
  submitted: 'Submitted',
  review_verification: 'Verifying',
  accepted: 'Accepted',
  revision_required: 'Revisions Needed',
  integrated: 'Merged',
  failed: 'Failed',
  cancelled: 'Stopped',
  stopped_at_limit: 'Limit Reached',
};

const SYNC_KIND_LABELS: Record<string, string> = {
  roundtable: 'Team Check-in',
  contract: 'Shared Contract',
  handoff: 'Handoff',
  question: 'Question',
  conflict_notice: 'Merge Conflict',
  review_feedback: 'Review Note',
  status: 'Status',
  status_update: 'Progress Update',
  blocker: 'Blocker',
};

const EVENT_TYPE_LABELS: Record<string, string> = {
  run_started: 'Build started',
  run_waiting: 'Paused for input',
  run_finished: 'Build completed',
  run_failed: 'Build needs attention',
  run_resumed: 'Build resumed',
  task_created: 'Task planned',
  task_assigned: 'Task assigned',
  task_started: 'Task started',
  task_submitted: 'Changes submitted',
  task_integrated: 'Changes merged',
  task_failed: 'Task failed',
  integration_paused_takeover: 'Paused for manual terminal control',
  agent_message: 'Agent update',
  tool_result: 'Command output',
};

const PROVIDER_LABELS: Record<string, string> = {
  gemini: 'Google Gemini',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  openrouter: 'OpenRouter',
  groq: 'Groq',
  together: 'Together AI',
  mistral: 'Mistral',
  ollama: 'Ollama',
  lmstudio: 'LM Studio',
  custom_openai_compatible: 'Custom Endpoint',
  google: 'Google',
  github: 'GitHub',
};

function titleCaseSlug(raw: string): string {
  return String(raw || '')
    .trim()
    .split(/[-_.]+/)
    .filter(Boolean)
    .map((part) => {
      const lower = part.toLowerCase();
      if (TOKEN_DISPLAY_MAP[lower]) return TOKEN_DISPLAY_MAP[lower];
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

export function humanizeRunStatus(status: string): string {
  const key = String(status || '').trim().toLowerCase();
  return RUN_STATUS_LABELS[key] ?? (titleCaseSlug(key) || 'Unknown');
}

export function humanizeReviewStatus(status: string): string {
  const key = String(status || '').trim().toLowerCase();
  return REVIEW_STATUS_LABELS[key] ?? (titleCaseSlug(key) || 'Pending');
}

export function humanizeExecutionStatus(status: string): string {
  const key = String(status || '').trim().toLowerCase();
  return EXECUTION_STATUS_LABELS[key] ?? (titleCaseSlug(key) || 'Not Tested');
}

export function humanizeIntegrationStatus(status: string): string {
  const key = String(status || '').trim().toLowerCase();
  return INTEGRATION_STATUS_LABELS[key] ?? (titleCaseSlug(key) || 'Draft');
}

export function humanizePreviewStatus(status: string): string {
  const key = String(status || '').trim().toLowerCase();
  return PREVIEW_STATUS_LABELS[key] ?? (titleCaseSlug(key) || 'Stopped');
}

export function humanizeTaskStatus(status: string): string {
  const key = String(status || '').trim().toLowerCase();
  return TASK_STATUS_LABELS[key] ?? (titleCaseSlug(key) || 'Pending');
}

export function humanizeEventType(eventType: string): string {
  const key = String(eventType || '').trim().toLowerCase().replace(/\./g, '_');
  return EVENT_TYPE_LABELS[key] ?? (titleCaseSlug(key) || 'Event');
}

export function humanizeSyncKind(kind: string): string {
  const key = String(kind || '').trim().toLowerCase();
  return SYNC_KIND_LABELS[key] ?? (titleCaseSlug(key) || 'Update');
}

export function humanizeProviderId(providerId: string): string {
  const key = String(providerId || '').trim().toLowerCase();
  return PROVIDER_LABELS[key] ?? (titleCaseSlug(key) || 'Provider');
}

export function sanitizeConnectionLabel(label: string): string {
  const clean = String(label || '').trim();
  if (!clean) return 'API Connection';
  if (clean.includes('@')) {
    const user = clean.split('@')[0];
    return user ? `${user} (Key)` : 'Personal Key';
  }
  return clean;
}

export function formatRuntimeProfileLabel(
  stackProfileId: string,
  runtimeProfiles?: Array<{ id: string; name: string }>
): string {
  const cleanId = String(stackProfileId || '').trim();
  if (!cleanId) return 'Web App';

  const matched = runtimeProfiles?.find((rp) => rp.id === cleanId);
  if (matched?.name?.trim()) {
    return matched.name.trim();
  }

  return titleCaseSlug(cleanId);
}

export function countBuildFiles(files: Array<{ path: string }>): number {
  return files.filter((f) => f.path.trim().toLowerCase() !== 'readme.md').length;
}

export interface QuickPromptStarter {
  id: string;
  label: string;
  prompt: string;
}


const TEMPLATE_PROMPT_OVERRIDES: Record<string, { label: string; prompt: string }> = {
  blank: {
    label: 'Custom App',
    prompt:
      'Build a modern web application tailored to my requirements with clean responsive layout and persistent storage.',
  },
  ecommerce_store_app: {
    label: 'Online Storefront',
    prompt:
      'Build a curated direct-to-consumer store with category filters, shopping bag drawer, and order persistence.',
  },
  editorial_launch_app: {
    label: 'Product Launch Page',
    prompt:
      'Build a dark editorial product launch site with quantified benchmarks, feature showcase, and waitlist signup form.',
  },
  ai_prompt_studio_app: {
    label: 'AI Prompt Workbench',
    prompt:
      'Build an AI prompt testing studio with template library, variable inputs, live compiled preview, and eval history.',
  },
  fullstack_auth_app: {
    label: 'Team Ops Portal',
    prompt:
      'Build a team workspace app with user sign-in, searchable records table, detail editor, and persistent SQLite storage.',
  },
  mobile_pwa_app: {
    label: 'Habit Tracker App',
    prompt:
      'Build a mobile-first habit and goal tracker with bottom navigation, daily progress insights, and offline storage.',
  },
  saas_integrations_app: {
    label: 'SaaS Billing',
    prompt:
      'Build a SaaS subscription portal with plan selection, checkout flow, invoice ledger, and workspace settings.',
  },
};

export function deriveHomePromptStarters(templates: StarterTemplateMeta[]): QuickPromptStarter[] {
  return templates.slice(0, 6).map((tpl) => {
    const preset = TEMPLATE_PROMPT_OVERRIDES[tpl.id];
    if (preset) {
      return { id: tpl.id, label: preset.label, prompt: preset.prompt };
    }
    const cleanName = tpl.name.replace(/\s*\([^)]*\)/g, '').trim() || 'App';
    return {
      id: tpl.id,
      label: cleanName,
      prompt: `Build a ${cleanName}: ${tpl.tagline}`,
    };
  });
}

export function buildProjectNextStepStarters(hasAppFiles: boolean): QuickPromptStarter[] {
  if (!hasAppFiles) {
    return [
      {
        id: 'start_landing',
        label: 'Modern landing page',
        prompt: 'Design a clean, responsive landing page with a clear value proposition, feature showcase, and signup form.',
      },
      {
        id: 'start_portal',
        label: 'Dashboard + database',
        prompt: 'Build an interactive dashboard with user sign-in, searchable records, create/edit forms, and persistent database storage.',
      },
      {
        id: 'start_mobile',
        label: 'Mobile-friendly app',
        prompt: 'Create a mobile-first web app with bottom tab navigation, clean cards, and fast touch-friendly controls.',
      },
    ];
  }

  return [
    {
      id: 'next_polish',
      label: 'Polish layout & mobile',
      prompt: 'Review the current UI and polish spacing, visual hierarchy, and mobile responsiveness across 390px and desktop screens.',
    },
    {
      id: 'next_features',
      label: 'Add search & filtering',
      prompt: 'Add live search, category filters, and clear empty states to the main workspace view.',
    },
    {
      id: 'next_auth',
      label: 'Review & add tests',
      prompt: 'Inspect the app for broken controls or edge cases, add automated tests, and verify everything starts cleanly.',
    },
  ];
}

export const TEMPLATE_CATEGORY_TABS: Array<{ id: TemplateCategory; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'ecommerce', label: 'E-Commerce' },
  { id: 'landing', label: 'Landing' },
  { id: 'ai', label: 'AI Tools' },
  { id: 'saas', label: 'SaaS' },
  { id: 'mobile', label: 'Mobile' },
  { id: 'saved', label: 'Saved' },
];

export function getVisualStarterTemplates(templates: StarterTemplateMeta[]): StarterTemplateMeta[] {
  return templates.filter((tpl) => tpl.id !== 'blank');
}

export function deriveFeaturedTemplates(templates: StarterTemplateMeta[], limit = 6): StarterTemplateMeta[] {
  const visual = getVisualStarterTemplates(templates);
  const custom = visual.filter((t) => t.isCustom);
  const builtIn = visual.filter((t) => !t.isCustom);
  const max = Math.max(1, Math.min(6, limit));
  return [...custom, ...builtIn].slice(0, max);
}

export function filterStarterTemplates(
  templates: StarterTemplateMeta[],
  category: TemplateCategory,
  query: string
): StarterTemplateMeta[] {
  const visual = getVisualStarterTemplates(templates);
  const cleanQuery = String(query || '').trim().toLowerCase();
  return visual.filter((tpl) => {
    if (category === 'saved') {
      if (!tpl.isCustom && tpl.category !== 'saved') return false;
    } else if (category !== 'all' && tpl.category !== category) {
      return false;
    }
    if (cleanQuery) {
      const hay = `${tpl.name} ${tpl.tagline} ${tpl.category} ${tpl.features.join(' ')}`.toLowerCase();
      if (!hay.includes(cleanQuery)) return false;
    }
    return true;
  });
}

export function sliceWorkspaceProjects<T>(
  projects: T[],
  options: { showAll: boolean; query: string; limit?: number }
): { visible: T[]; hasMore: boolean; hiddenCount: number } {
  const limit = options.limit ?? 4;
  const hasSearch = Boolean(String(options.query || '').trim());
  if (options.showAll || hasSearch || projects.length <= limit) {
    return { visible: projects, hasMore: projects.length > limit && !hasSearch, hiddenCount: 0 };
  }
  return {
    visible: projects.slice(0, limit),
    hasMore: true,
    hiddenCount: projects.length - limit,
  };
}

export function filterWorkspaceProjects<T extends { name: string; goal: string; stack_profile_id?: string }>(
  projects: T[],
  query: string
): T[] {
  const clean = String(query || '').trim().toLowerCase();
  if (!clean) return projects;
  return projects.filter((p) => {
    const hay = `${p.name} ${p.goal} ${p.stack_profile_id ?? ''}`.toLowerCase();
    return hay.includes(clean);
  });
}

export function getProjectMonogram(name: string): string {
  const words = String(name || '')
    .trim()
    .split(/[\s\-_/]+/)
    .filter(Boolean);
  if (words.length === 0) return 'AP';
  if (words.length === 1) {
    return words[0].slice(0, 2).toUpperCase();
  }
  return `${words[0][0] ?? ''}${words[1][0] ?? ''}`.toUpperCase();
}

export interface RunErrorRecoveryInfo {
  title: string;
  summary: string;
  actionHint: string;
  suggestModelOrKeySwitch: boolean;
}

export function describeRunErrorRecovery(
  errorMessage?: string | null,
  errorCategory?: string | null
): RunErrorRecoveryInfo {
  const rawMsg = String(errorMessage || '').trim();
  const rawCat = String(errorCategory || '').trim().toLowerCase();
  const combined = `${rawCat} ${rawMsg}`.toLowerCase();

  if (
    rawCat === 'quota_exhausted' ||
    /\b(429|quota|rate limit|insufficient_quota|credit|billing|resource_exhausted)\b/.test(combined)
  ) {
    return {
      title: 'Provider limit reached',
      summary: 'Your active AI model hit a rate limit or usage quota during this run.',
      actionHint: 'Add a backup key in Integrations, switch models in Teams, or retry shortly.',
      suggestModelOrKeySwitch: true,
    };
  }

  if (
    rawCat === 'auth_error' ||
    rawCat === 'invalid_auth' ||
    /\b(401|403|unauthorized|invalid api key|incorrect api key|authentication|permission denied)\b/.test(combined)
  ) {
    return {
      title: 'Provider key needs attention',
      summary: 'The AI provider rejected the configured API key or access permissions.',
      actionHint: 'Update or rotate your key in Integrations, then resume the run.',
      suggestModelOrKeySwitch: true,
    };
  }

  if (
    rawCat === 'timeout' ||
    /\b(timed? ?out|econnrefused|enotfound|fetch failed|network|502|503|504|temporarily unavailable)\b/.test(combined)
  ) {
    return {
      title: 'Temporary provider interruption',
      summary: 'The upstream AI model took too long to respond or disconnected mid-step.',
      actionHint: 'Click Continue to pick up from the last saved checkpoint, or Retry Fresh.',
      suggestModelOrKeySwitch: false,
    };
  }

  if (
    rawCat === 'runner_error' ||
    /\b(command_failed|tests_failed|build failed|syntaxerror|typeerror|enoent|exit code)\b/.test(combined)
  ) {
    return {
      title: 'Checks spotted an issue',
      summary: 'A build or verification check failed inside the project workspace.',
      actionHint: 'Inspect the Checks tab for logs, or click Continue so agents can repair it.',
      suggestModelOrKeySwitch: false,
    };
  }

  return {
    title: 'Build paused',
    summary: rawMsg || 'This run paused and needs a quick check before continuing.',
    actionHint: 'Click Continue to resume from the latest step, or Retry Fresh to restart cleanly.',
    suggestModelOrKeySwitch: false,
  };
}

export function deriveTelemetrySuccessPct(
  successCalls: number,
  totalCalls: number,
  reportedSuccessRate?: number
): number {
  if (totalCalls > 0) {
    return Math.max(0, Math.min(100, Math.round((successCalls / totalCalls) * 100)));
  }
  const raw = Number(reportedSuccessRate ?? 0);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  if (raw <= 1) return Math.round(raw * 100);
  return Math.max(0, Math.min(100, Math.round(raw)));
}


