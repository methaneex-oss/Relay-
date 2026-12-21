export type PublicScreen = 'overview' | 'platform' | 'security' | 'faq' | 'privacy' | 'terms' | 'auth';

export type FaqCategory = 'all' | 'general' | 'models' | 'security' | 'publishing';

export interface FaqEntry {
  id: string;
  category: Exclude<FaqCategory, 'all'>;
  question: string;
  answer: string;
}

export interface PromptStarter {
  id: string;
  label: string;
  prompt: string;
}

export const PUBLIC_NAV_ITEMS: Array<{ id: Exclude<PublicScreen, 'auth'>; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'platform', label: 'Platform' },
  { id: 'security', label: 'Security' },
  { id: 'faq', label: 'FAQ' },
];

export const HERO_PROMPT_STARTERS: PromptStarter[] = [
  {
    id: 'client-portal',
    label: 'Client Portal',
    prompt:
      'Build a client onboarding portal with project milestones, shared document checklists, invoice status tracking, and team messaging.',
  },
  {
    id: 'booking-system',
    label: 'Booking System',
    prompt:
      'Build an appointment scheduling web app with staff availability calendars, customer booking confirmation, and service management.',
  },
  {
    id: 'operations-hub',
    label: 'Operations Hub',
    prompt:
      'Build an internal operations workspace with inventory alerts, supplier directory, purchase approvals, and weekly summary reports.',
  },
];

export const PUBLIC_FAQ_CATEGORIES: Array<{ id: FaqCategory; label: string }> = [
  { id: 'all', label: 'All questions' },
  { id: 'general', label: 'Platform' },
  { id: 'models', label: 'AI Models' },
  { id: 'security', label: 'Security' },
  { id: 'publishing', label: 'Publishing' },
];

export const PUBLIC_FAQ_ENTRIES: FaqEntry[] = [
  {
    id: 'what-is-platform',
    category: 'general',
    question: 'What makes this different from a standard AI chat interface?',
    answer:
      'Rather than returning isolated code snippets in a chat window, the workspace plans multi-step architectures, edits project files inside an isolated sandbox, runs build and browser verification checks, and renders a live interactive preview before you publish.',
  },
  {
    id: 'supported-models',
    category: 'models',
    question: 'Which AI models and providers are supported?',
    answer:
      'All models and providers are supported. You can connect Anthropic Claude, OpenAI GPT-4o and reasoning models, Google Gemini, DeepSeek, Llama, Mistral, OpenRouter routes, or custom compatible endpoints using your own API keys and per-role routing.',
  },
  {
    id: 'multi-agent-teams',
    category: 'models',
    question: 'Can different models work together on one project?',
    answer:
      'Yes. You can assign specialized team roles such as planning, implementation, review, and verification to different models so each stage uses the model best suited for that task.',
  },
  {
    id: 'sandbox-isolation',
    category: 'security',
    question: 'How are running applications isolated from my host and secrets?',
    answer:
      'Every project executes inside an isolated sandbox directory or container with scrubbed environment variables. Platform credentials and provider API keys stay encrypted on the server and are never exposed inside generated application bundles.',
  },
  {
    id: 'access-control',
    category: 'security',
    question: 'How does workspace access control work for teams?',
    answer:
      'Workspaces support role-based presets for Owners, Reviewers, and Viewers, plus invite-gated registration, personal access keys, and 1-time email verification codes.',
  },
  {
    id: 'snapshot-rollback',
    category: 'general',
    question: 'Can I undo changes or compare earlier versions of my app?',
    answer:
      'Every completed run creates an immutable snapshot revision. You can inspect file differences, preview previous builds, or restore any prior snapshot with one click.',
  },
  {
    id: 'export-hosting',
    category: 'publishing',
    question: 'Where can I host or export finished applications?',
    answer:
      'You can serve live applications directly through built-in hosting URLs with custom domain support, or export clean repositories directly to GitHub and deploy to Vercel.',
  },
  {
    id: 'database-browser',
    category: 'publishing',
    question: 'Does the platform support real databases inside built apps?',
    answer:
      'Yes. Full-stack applications run with built-in SQLite or external PostgreSQL/MySQL connections, and include a live Data Browser inside the project workbench to inspect and manage records.',
  },
];

export function parsePublicHashRoute(hash: string): { screen: PublicScreen; authMode?: 'login' | 'register' } {
  const cleaned = hash.replace(/^#\/?/, '').trim().toLowerCase();
  if (cleaned === 'platform') return { screen: 'platform' };
  if (cleaned === 'security') return { screen: 'security' };
  if (cleaned === 'faq') return { screen: 'faq' };
  if (cleaned === 'privacy') return { screen: 'privacy' };
  if (cleaned === 'terms') return { screen: 'terms' };
  if (cleaned === 'signin' || cleaned === 'login') return { screen: 'auth', authMode: 'login' };
  if (cleaned === 'signup' || cleaned === 'register' || cleaned === 'get-started') {
    return { screen: 'auth', authMode: 'register' };
  }
  if (cleaned === 'auth') return { screen: 'auth' };
  return { screen: 'overview' };
}

export function formatPublicHashRoute(screen: PublicScreen, authMode?: 'login' | 'register'): string {
  if (screen === 'overview') return '#overview';
  if (screen === 'auth') return authMode === 'register' ? '#signup' : '#signin';
  return `#${screen}`;
}

export function filterFaqEntries(
  entries: FaqEntry[],
  category: FaqCategory,
  searchQuery: string
): FaqEntry[] {
  const q = searchQuery.trim().toLowerCase();
  return entries.filter((item) => {
    if (category !== 'all' && item.category !== category) return false;
    if (!q) return true;
    return item.question.toLowerCase().includes(q) || item.answer.toLowerCase().includes(q);
  });
}
