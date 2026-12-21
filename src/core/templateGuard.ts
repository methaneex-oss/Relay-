export type TemplateIntentVerdict = 'template_ok' | 'borderline_confirm' | 'advanced_app_blocked';

export interface TemplateIntentClassification {
  verdict: TemplateIntentVerdict;
  detectedSignals: string[];
  reason: string;
  simplifiedPromptHint: string;
}

const EXPLICIT_SOFTWARE_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'OAuth / SSO integration', pattern: /\b(oauth2?|oidc|sso|saml|social login|google auth|github auth)\b/i },
  { label: 'JWT / RBAC security architecture', pattern: /\b(jwt|rbac|role[- ]based access control|row[- ]level security|multi[- ]tenant)\b/i },
  { label: 'Live payment webhooks', pattern: /\b(stripe webhooks?|webhook signatures?|hmac|payment gateways?|billing engines?|subscription billing)\b/i },
  { label: 'Real-time WebSockets / streaming backend', pattern: /\b(websockets?|socket\.io|ws:\/\/|wss:\/\/|sse stream|real[- ]?time sync engine)\b/i },
  { label: 'Microservices / workers / cron jobs', pattern: /\b(microservices?|message queues?|redis|kafka|rabbitmq|cron jobs?|background (?:cron )?workers?|docker[- ]?compose)\b/i },
  { label: 'Production deployment / CI-CD infrastructure', pattern: /\b(kubernetes|terraform|ci\/cd|reverse proxy|nginx config|production deploy)\b/i },
  { label: 'Internal platform / full software build', pattern: /\b(build me a full (app|saas|software|platform)|complete production (app|backend|system)|api server with migrations)\b/i },
];

const BORDERLINE_TECHNICAL_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'User authentication & accounts', pattern: /\b(login|sign[- ]?up|sign[- ]?in|user account|authentication|password reset|session)\b/i },
  { label: 'Admin roles & permissions', pattern: /\b(admin (panel|portal|dashboard)|permissions?|role management|approvals? workflow)\b/i },
  { label: 'Multi-table relational backend', pattern: /\b(relational schema|foreign key|audit log|rest api|crud backend|database schema)\b/i },
  { label: 'External API integrations', pattern: /\b(api integration|third[- ]?party api|email notifications?|sms alerts?|export csv)\b/i },
];

function collectMatches(prompt: string, rules: Array<{ label: string; pattern: RegExp }>): string[] {
  const hits: string[] = [];
  for (const rule of rules) {
    if (rule.pattern.test(prompt)) {
      hits.push(rule.label);
    }
  }
  return hits;
}

/**
 * Prevents the Template Generator from being used as a shortcut to build complex full-stack software,
 * while keeping UI/starter template generation smooth and never silently auto-switching modes.
 */
export function classifyTemplatePromptIntent(
  prompt: string,
  priorTechnicalAttempts = 0
): TemplateIntentClassification {
  const clean = String(prompt || '').trim();
  const explicitHits = collectMatches(clean, EXPLICIT_SOFTWARE_PATTERNS);
  const borderlineHits = collectMatches(clean, BORDERLINE_TECHNICAL_PATTERNS);

  if (explicitHits.length > 0) {
    return {
      verdict: 'advanced_app_blocked',
      detectedSignals: explicitHits,
      reason:
        'This request requires full software engineering (security, backend architecture, or live integrations) rather than a starter template. Open it in Build mode so the full-stack engineering squad can plan, implement, and test it properly.',
      simplifiedPromptHint: `${clean.replace(/\b(oauth|jwt|rbac|stripe webhook|websocket|microservice|redis|kubernetes)\b/gi, '').trim()} — starter template with sample demo data`,
    };
  }

  // Repeated borderline attempts on the template generator signal users trying to push full-app builds through it.
  if (borderlineHits.length >= 2 || (borderlineHits.length >= 1 && priorTechnicalAttempts >= 1)) {
    if (priorTechnicalAttempts >= 2) {
      return {
        verdict: 'advanced_app_blocked',
        detectedSignals: borderlineHits,
        reason:
          'You have iterated on complex app requirements in the template generator multiple times. Move this prompt to Build mode to get full multi-file engineering, npm/framework stacks, tests, and live verification.',
        simplifiedPromptHint: `${clean} (starter template with pre-seeded demo data only)`,
      };
    }

    return {
      verdict: 'borderline_confirm',
      detectedSignals: borderlineHits,
      reason:
        'This request touches backend workflows (accounts, permissions, or custom APIs). Would you like to switch to Build mode for a complete multi-agent full-stack build, or keep it scoped as a starter demo template?',
      simplifiedPromptHint: `${clean} — scoped to a starter template with sample demo data`,
    };
  }

  return {
    verdict: 'template_ok',
    detectedSignals: borderlineHits,
    reason: 'Suitable for a starter template with pre-seeded demo data.',
    simplifiedPromptHint: clean,
  };
}
