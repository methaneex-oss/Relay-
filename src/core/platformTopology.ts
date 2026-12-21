import type { PlatformTopology } from './types';

export interface CredentialSetupGuide {
  id: string;
  title: string;
  category: 'ai_provider' | 'sign_in' | 'database' | 'hosting';
  whereConfigured: 'in_app' | 'host_env' | 'both';
  url: string;
  urlLabel: string;
  summary: string;
  steps: string[];
}

export function isLocalRequestHost(host: string): boolean {
  const normalized = String(host || '')
    .split(',')[0]
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, '');
  return (
    !normalized ||
    normalized === 'localhost' ||
    normalized === '127.0.0.1' ||
    normalized === '0.0.0.0' ||
    normalized === '::1' ||
    normalized.endsWith('.local')
  );
}

export function describeWorkspaceStorageTopology(topology: PlatformTopology): {
  label: string;
  tone: 'emerald' | 'amber';
  summary: string;
} {
  if (topology.workspaceStorage.configured) {
    return {
      label: 'SQLite + PostgreSQL Cloud Sync',
      tone: 'emerald',
      summary: topology.workspaceStorage.lastSyncedAt
        ? `Local database automatically backs up to external PostgreSQL (last synced ${new Date(
            topology.workspaceStorage.lastSyncedAt
          ).toLocaleString()}).`
        : 'External PostgreSQL backup is configured for cold-boot hydration and cross-rebuild persistence.',
    };
  }
  return {
    label: 'Local Container SQLite Only',
    tone: 'amber',
    summary:
      'Accounts, projects, and files are stored on the container disk (data/uab.db). Container rebuilds or resets wipe local disk unless RELAY_PERSIST_DATABASE_URL is configured on the host.',
  };
}

export function describeSandboxExecutionTopology(topology: PlatformTopology): {
  driverLabel: string;
  summary: string;
} {
  if (topology.sandboxExecution.driver === 'docker') {
    return {
      driverLabel: 'Isolated Docker Containers',
      summary: 'Commands execute inside ephemeral --network=none Docker containers with memory and CPU limits.',
    };
  }
  if (topology.sandboxExecution.driver === 'remote') {
    return {
      driverLabel: 'Remote Runner Gateway',
      summary: 'Commands dispatch to the configured external runner service when host runtimes are absent.',
    };
  }
  return {
    driverLabel: 'Local Subprocess Sandboxes',
    summary:
      'Commands run on this host inside per-sandbox directories with scrubbed environment variables (no Relay API secrets) and default PORT=4100 so port 3000 stays reserved for Relay.',
  };
}

export function describeHostingTopology(
  topology: PlatformTopology,
  projectId: string
): {
  builtInPath: string;
  customDomainApplicable: boolean;
  customDomainSummary: string;
} {
  const builtInPath = `/hosted/${projectId}/`;
  if (topology.hosting.customDomainReady) {
    return {
      builtInPath,
      customDomainApplicable: true,
      customDomainSummary: `Point a CNAME record from your domain to ${topology.requestHost} and register the hostname below.`,
    };
  }
  return {
    builtInPath,
    customDomainApplicable: false,
    customDomainSummary:
      'You are viewing Relay on a local address. Public CNAME domains require deploying Relay to a public HTTPS host; use the built-in /hosted/ URL locally or push to Vercel/GitHub.',
  };
}

export function getCredentialSetupGuides(): CredentialSetupGuide[] {
  return [
    {
      id: 'gemini',
      title: 'Google Gemini API Key (AI Builds & Chat)',
      category: 'ai_provider',
      whereConfigured: 'both',
      url: 'https://aistudio.google.com/apikey',
      urlLabel: 'aistudio.google.com/apikey',
      summary: 'Powers AI planning, code generation, and chat. Has a free tier and works immediately inside Relay.',
      steps: [
        'Open Google AI Studio and click "Create API key".',
        'Either save it as GEMINI_API_KEY in host secrets, or sign in and paste it under Connections -> AI Providers.',
      ],
    },
    {
      id: 'openrouter',
      title: 'OpenRouter API Key (Claude, GPT, DeepSeek, Llama)',
      category: 'ai_provider',
      whereConfigured: 'in_app',
      url: 'https://openrouter.ai/keys',
      urlLabel: 'openrouter.ai/keys',
      summary: 'One key gives Relay live access to models from Anthropic, OpenAI, Google, Meta, and Qwen.',
      steps: [
        'Create a key in OpenRouter and optionally pick free ":free" or paid routes.',
        'Sign in to Relay, open Connections -> AI Providers, select OpenRouter, and paste your key.',
      ],
    },
    {
      id: 'oauth_signin',
      title: 'Google & GitHub Sign-In (Optional 1-Click Login)',
      category: 'sign_in',
      whereConfigured: 'host_env',
      url: 'https://console.cloud.google.com/apis/credentials',
      urlLabel: 'Google Cloud Credentials',
      summary: 'Needed only if you want Google or GitHub OAuth sign-in buttons active for workspace users.',
      steps: [
        'Create an OAuth Client ID in Google Cloud Console (or OAuth App in GitHub Developer Settings).',
        'Add this Relay instance callback URL shown in the sign-in setup guide.',
        'Set GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET (or GITHUB_OAUTH_*) in the host environment.',
      ],
    },
    {
      id: 'cloud_persistence',
      title: 'External PostgreSQL Persistence (Neon / Supabase / RDS)',
      category: 'database',
      whereConfigured: 'host_env',
      url: 'https://console.neon.tech',
      urlLabel: 'console.neon.tech',
      summary: 'Keeps Relay user accounts, sessions, and projects alive across container restarts and rebuilds.',
      steps: [
        'Create a free PostgreSQL database in Neon and copy the connection URI.',
        'Set RELAY_PERSIST_DATABASE_URL on the server host; Relay backs up SQLite snapshots and hydrates automatically on boot.',
      ],
    },
    {
      id: 'github_vercel',
      title: 'GitHub & Vercel Publishing',
      category: 'hosting',
      whereConfigured: 'both',
      url: 'https://vercel.com/account/tokens',
      urlLabel: 'vercel.com/account/tokens',
      summary: 'Export generated apps directly to a GitHub repository or live Vercel production deployment.',
      steps: [
        'Open Connections -> Cloud Apps & Hosting after signing in.',
        'Paste a GitHub Personal Access Token or Vercel Access Token directly in-app (no OAuth app needed for personal use).',
      ],
    },
  ];
}
