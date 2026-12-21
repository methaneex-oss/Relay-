import { buildAiPromptStudioTemplate } from './starterTemplates/aiPromptStudio';
import { buildEcommerceStoreTemplate } from './starterTemplates/ecommerceStore';
import { buildEditorialLaunchTemplate } from './starterTemplates/editorialLaunch';
import { buildFullstackAuthTemplate } from './starterTemplates/fullstackAuth';
import { buildMobilePwaTemplate } from './starterTemplates/mobilePwa';
import { buildSaasBillingTemplate } from './starterTemplates/saasBilling';

export type TemplateCategory = 'all' | 'saas' | 'ecommerce' | 'landing' | 'mobile' | 'ai' | 'saved';
export type BuiltInTemplateCategory = Exclude<TemplateCategory, 'all' | 'saved'>;

export interface StarterTemplateMeta {
  id: string;
  name: string;
  tagline: string;
  category: TemplateCategory;
  stackProfileId: string;
  features: string[];
  previewAccent?: string;
  isCustom?: boolean;
  files?: Array<{ path: string; content: string }>;
  sourceProjectId?: string | null;
  createdAt?: string;
}

export const PROJECT_STARTER_TEMPLATES: StarterTemplateMeta[] = [
  {
    id: 'blank',
    name: 'Blank Workspace',
    tagline: 'Minimal baseline ready for any language or custom build prompt.',
    category: 'saas',
    stackProfileId: 'node-typescript',
    features: ['Clean README baseline', 'Any language / framework'],
  },
  {
    id: 'ecommerce_store_app',
    name: 'Kanso Atelier Store',
    tagline: 'Editorial storefront with category filtering, slide-over shopping bag, and order persistence.',
    category: 'ecommerce',
    stackProfileId: 'node-typescript',
    previewAccent: '#8C5E2A',
    features: ['Product Catalog', 'Slide-Over Bag', 'SQLite Orders'],
  },
  {
    id: 'editorial_launch_app',
    name: 'Vesper Launch Studio',
    tagline: 'Dark obsidian product launch site with quantified benchmarks, bento showcase, and waitlist signup.',
    category: 'landing',
    stackProfileId: 'node-typescript',
    previewAccent: '#EAB308',
    features: ['Editorial Hero', 'Bento Capabilities', 'Early Access Waitlist'],
  },
  {
    id: 'ai_prompt_studio_app',
    name: 'PromptBench Studio',
    tagline: 'Multi-pane prompt workbench with live variable interpolation, model hints, and eval history.',
    category: 'ai',
    stackProfileId: 'node-typescript',
    previewAccent: '#2563EB',
    features: ['Prompt Library', 'Live Variable Preview', 'Eval History'],
  },
  {
    id: 'fullstack_auth_app',
    name: 'Team Ops Portal',
    tagline: 'Team operations portal with sign-in roles, searchable records directory, and SQLite storage.',
    category: 'saas',
    stackProfileId: 'node-typescript',
    previewAccent: '#1D4ED8',
    features: ['Role Sign-In', 'Records Directory', 'SQLite Storage'],
  },
  {
    id: 'mobile_pwa_app',
    name: 'Cadence Daily PWA',
    tagline: 'Installable mobile-first workspace with bottom tab navigation, daily insights, and offline sync.',
    category: 'mobile',
    stackProfileId: 'node-typescript',
    previewAccent: '#0F766E',
    features: ['Bottom Tab Bar', 'Completion Insights', 'Offline Ready'],
  },
  {
    id: 'saas_integrations_app',
    name: 'Pulse Billing & SaaS',
    tagline: 'Subscription pricing tiers, Stripe checkout integration, signed webhooks, and order ledger.',
    category: 'saas',
    stackProfileId: 'node-typescript',
    previewAccent: '#047857',
    features: ['Pricing Tiers', 'Stripe Webhooks', 'Order Ledger'],
  },
];

export function getStarterTemplateMeta(
  templateId?: string | null,
  customTemplates: StarterTemplateMeta[] = []
): StarterTemplateMeta {
  const clean = String(templateId || '').trim();
  const builtIn = PROJECT_STARTER_TEMPLATES.find((t) => t.id === clean);
  if (builtIn) return builtIn;
  const custom = customTemplates.find((t) => t.id === clean);
  if (custom) return custom;
  return PROJECT_STARTER_TEMPLATES[0];
}

function buildManifestJson(projectName: string, shortDesc: string): string {
  const shortName = projectName.trim().slice(0, 24) || 'App';
  return JSON.stringify(
    {
      name: projectName.trim() || 'Starter App',
      short_name: shortName,
      description: shortDesc.trim() || 'Installable web application',
      start_url: './',
      scope: './',
      display: 'standalone',
      background_color: '#0f172a',
      theme_color: '#0f172a',
      icons: [
        {
          src: 'icon.svg',
          sizes: 'any',
          type: 'image/svg+xml',
          purpose: 'any maskable',
        },
      ],
    },
    null,
    2
  );
}

function buildAppIconSvg(title: string): string {
  const letter = (title.trim()[0] || 'A').toUpperCase().replace(/[^A-Z0-9]/g, 'A');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <rect width="128" height="128" rx="28" fill="#0f172a"/>
  <text x="64" y="82" text-anchor="middle" font-family="system-ui, sans-serif" font-size="64" font-weight="700" fill="#f8fafc">${letter}</text>
</svg>
`;
}

function buildServiceWorkerJs(): string {
  return `const CACHE_NAME = 'app-shell-v1';
const SHELL_ASSETS = ['./', './manifest.json', './icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).catch(() => undefined)
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || event.request.url.includes('/api/')) return;
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});
`;
}

export function buildStarterTemplateFiles(
  templateId: string,
  projectName: string,
  goal: string,
  customFiles?: Array<{ path: string; content: string }>
): Array<{ path: string; content: string }> {
  if (Array.isArray(customFiles) && customFiles.length > 0) {
    return customFiles.map((f) => ({ path: f.path, content: f.content }));
  }

  const cleanName = projectName.trim() || 'Starter App';
  const cleanGoal = goal.trim() || 'Built cleanly for production.';

  if (!templateId || templateId === 'blank') {
    return [
      {
        path: 'README.md',
        content: `# ${cleanName}\n\n${cleanGoal}\n`,
      },
    ];
  }

  const manifestJson = buildManifestJson(cleanName, cleanGoal);
  const serviceWorkerJs = buildServiceWorkerJs();
  const appIconSvg = buildAppIconSvg(cleanName);

  if (templateId === 'ecommerce_store_app') {
    return buildEcommerceStoreTemplate({
      cleanName,
      cleanGoal,
      manifestJson,
      appIconSvg,
    });
  }

  if (templateId === 'editorial_launch_app') {
    return buildEditorialLaunchTemplate({
      cleanName,
      cleanGoal,
      manifestJson,
      appIconSvg,
    });
  }

  if (templateId === 'ai_prompt_studio_app') {
    return buildAiPromptStudioTemplate({
      cleanName,
      cleanGoal,
      manifestJson,
      appIconSvg,
    });
  }

  if (templateId === 'fullstack_auth_app') {
    return buildFullstackAuthTemplate({
      cleanName,
      cleanGoal,
      manifestJson,
      serviceWorkerJs,
      appIconSvg,
    });
  }

  if (templateId === 'mobile_pwa_app') {
    return buildMobilePwaTemplate({
      cleanName,
      cleanGoal,
      manifestJson,
      serviceWorkerJs,
      appIconSvg,
    });
  }

  if (templateId === 'saas_integrations_app') {
    return buildSaasBillingTemplate({
      cleanName,
      cleanGoal,
      manifestJson,
      appIconSvg,
    });
  }

  return [
    {
      path: 'README.md',
      content: `# ${cleanName}\n\n${cleanGoal}\n`,
    },
  ];
}

export function isNonBlankTemplateId(templateId?: string | null): boolean {
  const clean = String(templateId || '').trim();
  return Boolean(clean && clean !== 'blank' && PROJECT_STARTER_TEMPLATES.some((t) => t.id === clean));
}

export interface ParsedSqliteTable {
  tableName: string;
  columns: string[];
}

function splitTopLevelCommas(body: string): string[] {
  const parts: string[] = [];
  let current = '';
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quote) {
      current += ch;
      if (ch === quote && body[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;
    if (ch === ',' && depth === 0) {
      if (current.trim()) parts.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

export function extractTemplateSqliteTables(files: Array<{ path: string; content: string }>): ParsedSqliteTable[] {
  const tables: ParsedSqliteTable[] = [];
  const seen = new Set<string>();
  const headerRegex = /(?:^|[\r\n;`]|\(\s*["'`]|=\s*["'`])\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"']?([a-zA-Z_][a-zA-Z0-9_]*)[`"']?\s*\(/gi;

  for (const file of files) {
    if (!file.path.endsWith('.js') && !file.path.endsWith('.ts') && !file.path.endsWith('.sql')) continue;
    const text = file.content || '';
    headerRegex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = headerRegex.exec(text)) !== null) {
      const tableName = match[1];
      const openIdx = match.index + match[0].length - 1;
      if (openIdx < 0 || text[openIdx] !== '(') continue;

      let depth = 0;
      let quote: string | null = null;
      let closeIdx = -1;
      for (let i = openIdx; i < text.length; i++) {
        const ch = text[i];
        if (quote) {
          if (ch === quote && text[i - 1] !== '\\') quote = null;
          continue;
        }
        if (ch === '\'' || ch === '"') {
          quote = ch;
          continue;
        }
        if (ch === '(') depth++;
        else if (ch === ')') {
          depth--;
          if (depth === 0) {
            closeIdx = i;
            break;
          }
        }
      }
      if (closeIdx < 0 || seen.has(tableName)) continue;
      seen.add(tableName);

      const rawBody = text.slice(openIdx + 1, closeIdx);
      const columns = splitTopLevelCommas(rawBody)
        .map((line) => line.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').trim())
        .filter((line) => line.length > 0);
      tables.push({ tableName, columns });
    }
  }
  return tables;
}

export interface GeneratedTemplateValidationResult {
  ok: boolean;
  reasons: string[];
  tableCount: number;
}

export function validateGeneratedTemplateFiles(
  files: Array<{ path: string; content: string }>
): GeneratedTemplateValidationResult {
  const reasons: string[] = [];
  const htmlFile =
    files.find((f) => f.path === 'public/index.html') ??
    files.find((f) => f.path === 'index.html') ??
    files.find((f) => f.path.endsWith('.html'));

  if (!htmlFile) {
    reasons.push('Missing public/index.html entrypoint.');
  } else {
    const strippedText = htmlFile.content
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (htmlFile.content.length < 900 || strippedText.length < 40) {
      reasons.push('Generated HTML is a bare stub lacking visible UI sections and content.');
    }
    if (!/<style[\s>]/i.test(htmlFile.content) && !files.some((f) => f.path.endsWith('.css'))) {
      reasons.push('Missing dedicated CSS styling for layout, typography, and colors.');
    }
  }

  const serverFile = files.find((f) => f.path === 'server.js' || f.path === 'server.ts');
  const tables = extractTemplateSqliteTables(files);
  if (!serverFile) {
    reasons.push('Missing server.js file for backend routes and SQLite seed data.');
  } else {
    if (tables.length === 0) {
      reasons.push('Missing SQLite CREATE TABLE schema in server.js.');
    }
    const hasSeedData = /\bINSERT\s+(?:OR\s+IGNORE\s+)?INTO\b/i.test(serverFile.content);
    if (!hasSeedData) {
      reasons.push('Missing INSERT INTO demo seed records in server.js.');
    }
  }

  return {
    ok: reasons.length === 0,
    reasons,
    tableCount: tables.length,
  };
}

export interface ParsedTemplateTestInfo {
  testFilePath: string | null;
  testCommand: string | null;
  testNames: string[];
  source: string | null;
}

export function extractTemplateTestInfo(files: Array<{ path: string; content: string }>): ParsedTemplateTestInfo {
  const pkgFile = files.find((f) => f.path === 'package.json');
  let testCommand: string | null = null;
  if (pkgFile) {
    try {
      const parsed = JSON.parse(pkgFile.content) as { scripts?: { test?: string } };
      if (parsed.scripts?.test) testCommand = parsed.scripts.test;
    } catch {
      // ignore invalid json
    }
  }

  const testFile = files.find((f) => f.path.endsWith('.test.js') || f.path.endsWith('.test.ts'));
  if (!testFile) {
    return { testFilePath: null, testCommand, testNames: [], source: null };
  }

  const testNames: string[] = [];
  const testRegex = /test\(\s*(['"`])([\s\S]*?)\1\s*,/g;
  let match: RegExpExecArray | null;
  while ((match = testRegex.exec(testFile.content)) !== null) {
    testNames.push(match[2]);
  }

  return {
    testFilePath: testFile.path,
    testCommand,
    testNames,
    source: testFile.content,
  };
}
