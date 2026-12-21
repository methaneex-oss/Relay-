export interface AndroidAssetLinkEntry {
  relation: string[];
  target: {
    namespace: 'android_app';
    package_name: string;
    sha256_cert_fingerprints: string[];
  };
}

export const PWA_NAVIGATE_DENYLIST_PREFIXES = ['/api/', '/preview/', '/hosted/', '/ws/', '/.well-known/'] as const;

const SHA256_FINGERPRINT_REGEX = /^[0-9A-F]{2}(:[0-9A-F]{2}){31}$/;
const ANDROID_PACKAGE_REGEX = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/i;

export function shouldServiceWorkerBypassPath(pathname: string): boolean {
  const clean = String(pathname || '/');
  return PWA_NAVIGATE_DENYLIST_PREFIXES.some(
    (prefix) => clean === prefix.slice(0, -1) || clean.startsWith(prefix)
  );
}

export function shouldRegisterServiceWorkerAtLocation(pathname: string): boolean {
  return !shouldServiceWorkerBypassPath(pathname);
}

export function isValidAndroidPackageName(packageName: string | undefined | null): boolean {
  const trimmed = String(packageName || '').trim();
  if (!trimmed || trimmed.length > 180) return false;
  return ANDROID_PACKAGE_REGEX.test(trimmed);
}

export function parseSha256Fingerprints(raw: string | string[] | undefined | null): string[] {
  if (!raw) return [];
  const items = Array.isArray(raw) ? raw : String(raw).split(/[\s,;]+/);
  const seen = new Set<string>();
  const out: string[] = [];

  for (const item of items) {
    const normalized = String(item || '')
      .trim()
      .toUpperCase();
    if (!normalized) continue;
    if (!SHA256_FINGERPRINT_REGEX.test(normalized)) continue;
    if (!seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized);
    }
  }

  return out;
}

export function buildAndroidAssetLinksPayload(params: {
  packageName?: string | null;
  sha256Fingerprints?: string | string[] | null;
}): AndroidAssetLinkEntry[] {
  const pkg = String(params.packageName || '').trim();
  if (!isValidAndroidPackageName(pkg)) {
    return [];
  }
  const fingerprints = parseSha256Fingerprints(params.sha256Fingerprints);
  if (fingerprints.length === 0) {
    return [];
  }
  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: pkg,
        sha256_cert_fingerprints: fingerprints,
      },
    },
  ];
}

export interface ManifestShapeInput {
  id?: string;
  name?: string;
  short_name?: string;
  start_url?: string;
  scope?: string;
  display?: string;
  icons?: Array<{ src?: string; sizes?: string; type?: string; purpose?: string }>;
}

export function validatePwaManifestShape(manifest: ManifestShapeInput): {
  valid: boolean;
  issues: string[];
} {
  const issues: string[] = [];
  if (!manifest.id) issues.push('Missing manifest.id');
  if (!manifest.name) issues.push('Missing manifest.name');
  if (!manifest.short_name) {
    issues.push('Missing manifest.short_name');
  } else if (manifest.short_name.length > 12) {
    issues.push(`manifest.short_name "${manifest.short_name}" exceeds 12 characters (${manifest.short_name.length})`);
  }
  if (manifest.start_url !== '/') issues.push('manifest.start_url should be "/"');
  if (manifest.scope !== '/') issues.push('manifest.scope should be "/"');
  if (!manifest.display || !['standalone', 'fullscreen', 'minimal-ui'].includes(manifest.display)) {
    issues.push('manifest.display must be standalone, fullscreen, or minimal-ui');
  }

  const icons = manifest.icons ?? [];
  const has192 = icons.some((i) => i.sizes === '192x192' && i.purpose !== 'maskable');
  const has512 = icons.some((i) => i.sizes === '512x512' && i.purpose !== 'maskable');
  const hasMaskable = icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable');
  const hasCombinedAnyMaskable = icons.some((i) => String(i.purpose || '').includes('any') && String(i.purpose || '').includes('maskable'));

  if (!has192) issues.push('Missing 192x192 any icon');
  if (!has512) issues.push('Missing 512x512 any icon');
  if (!hasMaskable) issues.push('Missing separate 512x512 maskable icon');
  if (hasCombinedAnyMaskable) issues.push('Icon combines "any" and "maskable" purposes in one entry');

  return {
    valid: issues.length === 0,
    issues,
  };
}
