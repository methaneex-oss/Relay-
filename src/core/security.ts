import path from 'node:path';
import type { Capability, HumanRolePreset, MemoryItem } from './types';

const PRESET_CAPABILITIES: Record<HumanRolePreset, Capability[]> = {
  owner: [
    'workspace:delete',
    'workspace:transfer',
    'workspace:manage_members',
    'workspace:manage_config',
    'connections:manage_shared',
    'connections:use_personal',
    'projects:create',
    'projects:edit',
    'projects:export',
    'runs:dispatch',
    'runs:cancel',
    'approvals:decide',
    'memory:write',
    'memory:delete',
    'runner:execute',
    'preview:access',
    'preview:publish',
    'audit:read',
  ],
  administrator: [
    'workspace:manage_members',
    'workspace:manage_config',
    'connections:manage_shared',
    'connections:use_personal',
    'projects:create',
    'projects:edit',
    'projects:export',
    'runs:dispatch',
    'runs:cancel',
    'approvals:decide',
    'memory:write',
    'memory:delete',
    'runner:execute',
    'preview:access',
    'preview:publish',
    'audit:read',
  ],
  contributor: [
    'connections:use_personal',
    'projects:create',
    'projects:edit',
    'projects:export',
    'runs:dispatch',
    'runs:cancel',
    'approvals:decide',
    'memory:write',
    'runner:execute',
    'preview:access',
    'preview:publish',
  ],
  reviewer: [
    'projects:export',
    'approvals:decide',
    'memory:write',
    'preview:access',
  ],
  viewer: [
    'preview:access',
  ],
};

export function capabilitiesForPreset(preset: HumanRolePreset): Capability[] {
  return [...(PRESET_CAPABILITIES[preset] ?? PRESET_CAPABILITIES.viewer)];
}

export function hasCapability(granted: Iterable<string>, required: Capability): boolean {
  for (const cap of granted) {
    if (cap === required) return true;
  }
  return false;
}

/**
 * Strictly confines user-supplied relative paths within baseDir.
 * Blocks null bytes, absolute escapes, .. segments, and .git metadata tampering.
 */
export function resolveSafePath(baseDir: string, relativeTarget: string): { ok: true; fullPath: string; normalizedRelative: string } | { ok: false; error: string } {
  if (!relativeTarget || typeof relativeTarget !== 'string') {
    return { ok: false, error: 'Path must be a non-empty string.' };
  }
  if (relativeTarget.includes('\0')) {
    return { ok: false, error: 'Null bytes are not allowed in paths.' };
  }
  const cleaned = relativeTarget.replace(/\\/g, '/').replace(/^\/+/, '');
  if (cleaned === '' || cleaned === '.') {
    return { ok: false, error: 'Path cannot reference the root directory itself.' };
  }
  const segments = cleaned.split('/');
  if (segments.some((s) => s === '..' || s === '.git')) {
    return { ok: false, error: 'Path contains disallowed traversal or repository metadata segment.' };
  }

  const absBase = path.resolve(baseDir);
  const resolved = path.resolve(absBase, cleaned);
  if (resolved !== absBase && !resolved.startsWith(absBase + path.sep)) {
    return { ok: false, error: 'Resolved path escapes workspace boundary.' };
  }

  return {
    ok: true,
    fullPath: resolved,
    normalizedRelative: path.relative(absBase, resolved).replace(/\\/g, '/'),
  };
}

/**
 * SSRF validation for user-supplied provider endpoints and repository URLs.
 * Blocks non-HTTP(S) schemes, loopback, private RFC1918 ranges, link-local metadata IPs, and IPv6 local.
 */
export function validateExternalEndpointUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; error: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: 'Invalid URL syntax.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Only http: and https: protocols are allowed.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Embedded URL credentials are not permitted.' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) {
    return { ok: false, error: 'URL must include a hostname.' };
  }

  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return { ok: false, error: 'Loopback and internal hostnames are not permitted for external endpoints.' };
  }

  // IPv4 literal checks
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (
      a === 127 || // 127.0.0.0/8 loopback
      a === 10 || // 10.0.0.0/8 private
      a === 0 ||
      (a === 172 && b >= 16 && b <= 31) || // 172.16.0.0/12 private
      (a === 192 && b === 168) || // 192.168.0.0/16 private
      (a === 169 && b === 254) || // 169.254.0.0/16 link-local / cloud metadata
      (a === 100 && b >= 64 && b <= 127) // CGNAT
    ) {
      return { ok: false, error: 'Private, loopback, or cloud-metadata IP addresses are not permitted.' };
    }
  }

  if (host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
    return { ok: false, error: 'Private IPv6 addresses are not permitted.' };
  }

  return { ok: true, url: parsed };
}

/**
 * Masks API keys, bearer tokens, and registered secret literals from logs, errors, and exports.
 */
export function redactSecrets(input: string, knownSecrets: string[] = []): string {
  let out = input;
  for (const secret of knownSecrets) {
    if (secret && secret.length >= 6) {
      out = out.split(secret).join('[REDACTED_SECRET]');
    }
  }
  out = out
    .replace(/\b(sk-[A-Za-z0-9_-]{10,})\b/g, '[REDACTED_KEY]')
    .replace(/\b(sk-or-v1-[A-Za-z0-9_-]{10,})\b/g, '[REDACTED_KEY]')
    .replace(/\b(sk-ant-[A-Za-z0-9_-]{10,})\b/g, '[REDACTED_KEY]')
    .replace(/\b(AIza[A-Za-z0-9_-]{16,})\b/g, '[REDACTED_KEY]')
    .replace(/\b(gsk_[A-Za-z0-9_-]{10,})\b/g, '[REDACTED_KEY]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]{12,}/gi, '$1[REDACTED_TOKEN]');
  return out;
}

/**
 * Filters memory items strictly by tenant/workspace, project, run, and agent private boundaries.
 * Prevents cross-tenant retrieval leaks and private agent note exposure.
 */
export function filterAuthorizedMemories(
  allItems: MemoryItem[],
  ctx: {
    workspaceId: string;
    projectId: string;
    runId?: string | null;
    agentId?: string | null;
    includeWorkspaceReusable?: boolean;
  }
): MemoryItem[] {
  return allItems.filter((item) => {
    if (item.workspaceId !== ctx.workspaceId) return false;
    if (item.archived) return false;

    if (item.scope === 'workspace_reusable') {
      return ctx.includeWorkspaceReusable !== false;
    }
    if (item.scope === 'project_persistent') {
      return item.projectId === ctx.projectId;
    }
    if (item.scope === 'run_shared') {
      return item.projectId === ctx.projectId && Boolean(ctx.runId) && item.runId === ctx.runId;
    }
    if (item.scope === 'agent_private') {
      return (
        item.projectId === ctx.projectId &&
        Boolean(ctx.agentId) &&
        item.agentId === ctx.agentId
      );
    }
    return false;
  });
}
