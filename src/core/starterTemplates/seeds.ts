export interface FullstackSeedRecord {
  id: number;
  title: string;
  category: string;
  status: 'active' | 'pending' | 'archived';
  owner_email: string;
  created_at: string;
}

export interface MobilePwaSeedEntry {
  id: number;
  title: string;
  notes: string;
  category: string;
  priority: 'High' | 'Normal' | 'Low';
  completed: number;
  created_at: string;
}

export interface SaasSeedPlan {
  id: string;
  name: string;
  price_cents: number;
  interval: string;
  tagline: string;
  features: string[];
  highlighted?: boolean;
}

export interface SaasSeedOrder {
  id: number;
  customer_email: string;
  plan_id: string;
  amount_cents: number;
  status: 'paid' | 'pending' | 'expired';
  stripe_session_id: string;
  created_at: string;
}

export interface EcommerceSeedProduct {
  id: number;
  slug: string;
  name: string;
  category: 'Lighting' | 'Ceramics' | 'Desk';
  price_cents: number;
  badge: string;
  material: string;
  description: string;
  accent: string;
  stock: number;
}

export interface EcommerceSeedOrder {
  id: number;
  customer_name: string;
  customer_email: string;
  total_cents: number;
  item_count: number;
  status: string;
  created_at: string;
}

export interface LaunchSeedSignup {
  id: number;
  name: string;
  email: string;
  team_size: string;
  use_case: string;
  created_at: string;
}

export interface PromptStudioSeedPrompt {
  id: number;
  title: string;
  category: string;
  model_hint: string;
  system_prompt: string;
  user_template: string;
  sample_vars_json: string;
  updated_at: string;
}

export interface PromptStudioSeedEval {
  id: number;
  prompt_id: number;
  prompt_title: string;
  variables_summary: string;
  output_preview: string;
  latency_ms: number;
  created_at: string;
}

export const FULLSTACK_SEED_RECORDS: FullstackSeedRecord[] = [
  {
    id: 5,
    title: 'Vendor SLA Renewal Audit',
    category: 'Operations',
    status: 'active',
    owner_email: 'ops@company.com',
    created_at: '2026-03-01T14:20:00.000Z',
  },
  {
    id: 4,
    title: 'Enterprise SSO Rollout Spec',
    category: 'Product',
    status: 'pending',
    owner_email: 'product@company.com',
    created_at: '2026-03-01T11:45:00.000Z',
  },
  {
    id: 3,
    title: 'SOC 2 Access Key Rotation',
    category: 'Security',
    status: 'active',
    owner_email: 'secops@company.com',
    created_at: '2026-02-28T16:10:00.000Z',
  },
  {
    id: 2,
    title: 'Q4 Revenue Reconciliation',
    category: 'Finance',
    status: 'pending',
    owner_email: 'finance@company.com',
    created_at: '2026-02-27T09:30:00.000Z',
  },
  {
    id: 1,
    title: 'Customer Onboarding Checklist',
    category: 'Operations',
    status: 'active',
    owner_email: 'ops@company.com',
    created_at: '2026-02-26T08:00:00.000Z',
  },
];

export const MOBILE_PWA_SEED_ENTRIES: MobilePwaSeedEntry[] = [
  {
    id: 5,
    title: 'Back up offline workspace snapshot',
    notes: 'Automatic local database journal stays synced between sessions',
    category: 'Setup',
    priority: 'Low',
    completed: 0,
    created_at: '2026-03-01T15:10:00.000Z',
  },
  {
    id: 4,
    title: 'Draft client handoff summary',
    notes: 'Outline launch milestones and open delivery actions',
    category: 'Product',
    priority: 'Normal',
    completed: 1,
    created_at: '2026-03-01T13:20:00.000Z',
  },
  {
    id: 3,
    title: 'Sync Q1 inventory counts with warehouse',
    notes: 'Verify pallet totals and cold-storage seal log in Zone B',
    category: 'Ops',
    priority: 'Normal',
    completed: 0,
    created_at: '2026-03-01T11:05:00.000Z',
  },
  {
    id: 2,
    title: 'Review morning field inspection checklist',
    notes: 'Confirm site photos and safety sign-off before 11:00 AM',
    category: 'Ops',
    priority: 'High',
    completed: 1,
    created_at: '2026-03-01T08:40:00.000Z',
  },
  {
    id: 1,
    title: 'Install app on mobile home screen',
    notes: 'Works offline with persistent local storage and touch navigation',
    category: 'Setup',
    priority: 'High',
    completed: 0,
    created_at: '2026-03-01T08:00:00.000Z',
  },
];

export const SAAS_SEED_PLANS: SaasSeedPlan[] = [
  {
    id: 'starter',
    name: 'Starter Plan',
    price_cents: 1900,
    interval: 'month',
    tagline: 'For solo builders and early product launches.',
    features: [
      'Up to 3 workspace members',
      '10,000 API requests / month',
      'Built-in order ledger & receipts',
      'Standard email support',
    ],
    highlighted: false,
  },
  {
    id: 'pro',
    name: 'Growth Plan',
    price_cents: 4900,
    interval: 'month',
    tagline: 'For scaling teams running live customer billing.',
    features: [
      'Unlimited team members & roles',
      '250,000 API requests / month',
      'Signed Stripe webhook automation',
      'Priority SLA & audit history',
    ],
    highlighted: true,
  },
];

export const SAAS_SEED_ORDERS: SaasSeedOrder[] = [
  {
    id: 3,
    customer_email: 'billing@foundry.dev',
    plan_id: 'pro',
    amount_cents: 4900,
    status: 'pending',
    stripe_session_id: 'cs_seed_303',
    created_at: '2026-03-01T14:50:00.000Z',
  },
  {
    id: 2,
    customer_email: 'dev@atelierlabs.co',
    plan_id: 'starter',
    amount_cents: 1900,
    status: 'paid',
    stripe_session_id: 'cs_seed_202',
    created_at: '2026-03-01T10:15:00.000Z',
  },
  {
    id: 1,
    customer_email: 'maya@northstar.io',
    plan_id: 'pro',
    amount_cents: 4900,
    status: 'paid',
    stripe_session_id: 'cs_seed_101',
    created_at: '2026-02-28T16:40:00.000Z',
  },
];

export const ECOMMERCE_SEED_PRODUCTS: EcommerceSeedProduct[] = [
  {
    id: 1,
    slug: 'solis-brass-lamp',
    name: 'Solis Spun Brass Lamp',
    category: 'Lighting',
    price_cents: 18500,
    badge: 'Limited Run',
    material: 'Brushed Solid Brass · 2700K Warm LED',
    description: 'Precision-lathed aluminum and brushed brass table lamp with stepless rotary dimming.',
    accent: '#9A6B32',
    stock: 14,
  },
  {
    id: 2,
    slug: 'kyoto-stoneware-carafe',
    name: 'Kyoto Matte Carafe',
    category: 'Ceramics',
    price_cents: 6800,
    badge: 'In Stock',
    material: 'Kiln-Fired Iron Stoneware · 950ml',
    description: 'Hand-thrown stoneware pour-over carafe with a raw unglazed exterior grip.',
    accent: '#5C5346',
    stock: 28,
  },
  {
    id: 3,
    slug: 'valet-walnut-tray',
    name: 'Milled Walnut Desk Tray',
    category: 'Desk',
    price_cents: 9500,
    badge: 'Studio Pick',
    material: 'Oiled American Walnut · Cork Base',
    description: 'CNC-carved catchall tray sized for pens, notebooks, and daily carry.',
    accent: '#784F30',
    stock: 19,
  },
  {
    id: 4,
    slug: 'arch-linen-pad',
    name: 'Architectural Desk Pad',
    category: 'Desk',
    price_cents: 5400,
    badge: 'In Stock',
    material: 'Belgian Flax Linen · Natural Latex',
    description: 'Stain-resistant woven desk surface that frames keyboards and sketchbooks cleanly.',
    accent: '#4B5548',
    stock: 32,
  },
];

export const ECOMMERCE_SEED_ORDERS: EcommerceSeedOrder[] = [
  {
    id: 1042,
    customer_name: 'Elena Rostova',
    customer_email: 'elena@nordicstudio.co',
    total_cents: 25300,
    item_count: 2,
    status: 'confirmed',
    created_at: '2026-03-01T15:05:00.000Z',
  },
];

export const LAUNCH_SEED_SIGNUPS: LaunchSeedSignup[] = [
  {
    id: 3,
    name: 'Nadia Chen',
    email: 'nadia@meridian.build',
    team_size: '10–50 engineers',
    use_case: 'Design system & multi-surface app launches',
    created_at: '2026-03-01T14:15:00.000Z',
  },
  {
    id: 2,
    name: 'Marcus Vance',
    email: 'marcus@kestrel.io',
    team_size: '2–10 builders',
    use_case: 'Client portals and automated QA pipelines',
    created_at: '2026-03-01T11:30:00.000Z',
  },
  {
    id: 1,
    name: 'Sora Takahashi',
    email: 'sora@atelier.jp',
    team_size: 'Solo founder',
    use_case: 'Rapid interactive prototype validation',
    created_at: '2026-02-28T17:20:00.000Z',
  },
];

export const PROMPT_STUDIO_SEED_PROMPTS: PromptStudioSeedPrompt[] = [
  {
    id: 1,
    title: 'Release Notes Synthesizer',
    category: 'Product',
    model_hint: 'Gemini 2.5 Flash',
    system_prompt: 'Turn raw git commit summaries into concise customer-facing release highlights without technical jargon.',
    user_template: 'Audience: {{audience}}\nTone: {{tone}}\nChanges:\n{{changes}}',
    sample_vars_json: JSON.stringify({
      audience: 'Workspace Admins',
      tone: 'Crisp & direct',
      changes: 'Added category filters, SQLite backup export, and mobile bottom sheet composer.',
    }),
    updated_at: '2026-03-01T15:00:00.000Z',
  },
  {
    id: 2,
    title: 'Support Triage Classifier',
    category: 'Operations',
    model_hint: 'Claude Sonnet 4',
    system_prompt: 'Classify inbound tickets by urgency, root surface, and suggested next troubleshooting check.',
    user_template: 'Plan Tier: {{plan}}\nMessage:\n{{message}}',
    sample_vars_json: JSON.stringify({
      plan: 'Growth',
      message: 'Stripe webhook returned 400 after rotating endpoint signing secret.',
    }),
    updated_at: '2026-03-01T12:15:00.000Z',
  },
  {
    id: 3,
    title: 'SQL Schema Auditor',
    category: 'Engineering',
    model_hint: 'DeepSeek R1',
    system_prompt: 'Review SQLite DDL statements for missing indexes, nullable foreign keys, and injection-safe query design.',
    user_template: 'Schema:\n{{schema}}',
    sample_vars_json: JSON.stringify({
      schema: 'CREATE TABLE orders (id INTEGER PRIMARY KEY, user_id TEXT, status TEXT);',
    }),
    updated_at: '2026-02-28T16:45:00.000Z',
  },
];

export const PROMPT_STUDIO_SEED_EVALS: PromptStudioSeedEval[] = [
  {
    id: 1,
    prompt_id: 1,
    prompt_title: 'Release Notes Synthesizer',
    variables_summary: 'audience=Workspace Admins · tone=Crisp & direct',
    output_preview: 'What is new: Workspace admins can now filter records by team, export SQLite snapshots, and log updates from mobile.',
    latency_ms: 420,
    created_at: '2026-03-01T15:02:00.000Z',
  },
];
