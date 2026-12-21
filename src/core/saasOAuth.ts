import type { SaasOAuthProviderId } from './types';

export interface SaasProviderMeta {
  id: SaasOAuthProviderId;
  name: string;
  description: string;
  authorizeUrl: string;
  tokenUrl: string;
  scopes: string[];
  supportsPkce: boolean;
  envClientIdKey: string;
  envClientSecretKey: string;
}

export const SAAS_OAUTH_PROVIDERS: Record<SaasOAuthProviderId, SaasProviderMeta> = {
  github: {
    id: 'github',
    name: 'GitHub',
    description: '1-click repository selection, branch inspection, and direct git push.',
    authorizeUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    scopes: ['repo', 'read:user'],
    supportsPkce: false,
    envClientIdKey: 'GITHUB_OAUTH_CLIENT_ID',
    envClientSecretKey: 'GITHUB_OAUTH_CLIENT_SECRET',
  },
  supabase: {
    id: 'supabase',
    name: 'Supabase',
    description: '1-click project linking & managed cloud PostgreSQL provisioning.',
    authorizeUrl: 'https://api.supabase.com/v1/oauth/authorize',
    tokenUrl: 'https://api.supabase.com/v1/oauth/token',
    scopes: ['all'],
    supportsPkce: true,
    envClientIdKey: 'SUPABASE_OAUTH_CLIENT_ID',
    envClientSecretKey: 'SUPABASE_OAUTH_CLIENT_SECRET',
  },
  stripe: {
    id: 'stripe',
    name: 'Stripe',
    description: 'Connect your Stripe account to sync publishable account metadata & webhook keys.',
    authorizeUrl: 'https://connect.stripe.com/oauth/authorize',
    tokenUrl: 'https://connect.stripe.com/oauth/token',
    scopes: ['read_write'],
    supportsPkce: false,
    envClientIdKey: 'STRIPE_OAUTH_CLIENT_ID',
    envClientSecretKey: 'STRIPE_OAUTH_CLIENT_SECRET',
  },
  vercel: {
    id: 'vercel',
    name: 'Vercel',
    description: '1-click production deployments directly from your active Relay revision.',
    authorizeUrl: 'https://vercel.com/oauth/authorize',
    tokenUrl: 'https://api.vercel.com/v2/oauth/access_token',
    scopes: [],
    supportsPkce: false,
    envClientIdKey: 'VERCEL_OAUTH_CLIENT_ID',
    envClientSecretKey: 'VERCEL_OAUTH_CLIENT_SECRET',
  },
};

export function isSaasOAuthProvider(value: string): value is SaasOAuthProviderId {
  return value === 'github' || value === 'supabase' || value === 'stripe' || value === 'vercel';
}

export function isAllowedOAuthOrigin(rawOrigin?: string | null): boolean {
  if (!rawOrigin) return false;
  try {
    const parsed = new URL(rawOrigin);
    if (parsed.protocol === 'https:') {
      return Boolean(parsed.hostname) && !parsed.hostname.endsWith('.local') && !parsed.hostname.endsWith('.internal');
    }
    if (parsed.protocol === 'http:') {
      const host = parsed.hostname.toLowerCase();
      return host === 'localhost' || host === '127.0.0.1';
    }
    return false;
  } catch {
    return false;
  }
}

export function resolveOAuthRedirectUri(params: {
  provider: SaasOAuthProviderId;
  appUrl?: string;
  requestOrigin?: string;
}): { ok: true; redirectUri: string; origin: string } | { ok: false; error: string } {
  const cleanAppUrl = String(params.appUrl || '').trim().replace(/\/+$/, '');
  if (cleanAppUrl && cleanAppUrl !== 'MY_APP_URL' && isAllowedOAuthOrigin(cleanAppUrl)) {
    return {
      ok: true,
      origin: cleanAppUrl,
      redirectUri: `${cleanAppUrl}/api/oauth/${params.provider}/callback`,
    };
  }

  const cleanReqOrigin = String(params.requestOrigin || '').trim().replace(/\/+$/, '');
  if (cleanReqOrigin && isAllowedOAuthOrigin(cleanReqOrigin)) {
    return {
      ok: true,
      origin: cleanReqOrigin,
      redirectUri: `${cleanReqOrigin}/api/oauth/${params.provider}/callback`,
    };
  }

  return {
    ok: false,
    error: 'Unable to determine a valid HTTPS or localhost OAuth callback origin. Set APP_URL in your environment.',
  };
}

export function buildOAuthAuthorizeUrl(params: {
  provider: SaasOAuthProviderId;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge?: string;
}): string {
  const meta = SAAS_OAUTH_PROVIDERS[params.provider];
  const url = new URL(meta.authorizeUrl);
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('state', params.state);

  if (meta.scopes.length > 0) {
    url.searchParams.set('scope', meta.scopes.join(' '));
  }
  if (params.provider === 'supabase' && params.codeChallenge) {
    url.searchParams.set('code_challenge', params.codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
  }
  if (params.provider === 'stripe') {
    url.searchParams.set('stripe_landing', 'login');
  }
  return url.toString();
}

export function validateCustomDomain(rawDomain: string): { ok: true; domain: string } | { ok: false; error: string } {
  const cleaned = String(rawDomain || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '')
    .replace(/^\.+|\.+$/g, '');

  if (!cleaned) {
    return { ok: false, error: 'Enter a domain name such as app.example.com.' };
  }
  if (cleaned.length > 253) {
    return { ok: false, error: 'Domain name exceeds 253 characters.' };
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(cleaned) || cleaned.includes(':')) {
    return { ok: false, error: 'Custom domain must be a DNS hostname, not an IP address.' };
  }
  if (
    cleaned === 'localhost' ||
    cleaned.endsWith('.localhost') ||
    cleaned.endsWith('.local') ||
    cleaned.endsWith('.internal')
  ) {
    return { ok: false, error: 'Local and internal domains are not permitted.' };
  }
  const labels = cleaned.split('.');
  if (labels.length < 2) {
    return { ok: false, error: 'Custom domain must include a valid top-level domain (e.g. app.example.com).' };
  }
  const labelRe = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  if (labels.some((lbl) => !labelRe.test(lbl))) {
    return { ok: false, error: 'Custom domain contains invalid DNS label characters.' };
  }
  const tld = labels[labels.length - 1];
  if (/^\d+$/.test(tld) || tld.length < 2) {
    return { ok: false, error: 'Top-level domain must be at least 2 alphabetic characters.' };
  }
  return { ok: true, domain: cleaned };
}
