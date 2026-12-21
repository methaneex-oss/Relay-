import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAndroidAssetLinksPayload,
  isValidAndroidPackageName,
  parseSha256Fingerprints,
  shouldRegisterServiceWorkerAtLocation,
  shouldServiceWorkerBypassPath,
  validatePwaManifestShape,
} from './pwa';

test('service worker bypasses API, preview, hosted, ws, and assetlinks routes', () => {
  assert.equal(shouldServiceWorkerBypassPath('/api/auth/status'), true);
  assert.equal(shouldServiceWorkerBypassPath('/preview/sbx_1/'), true);
  assert.equal(shouldServiceWorkerBypassPath('/hosted/proj_1/index.html'), true);
  assert.equal(shouldServiceWorkerBypassPath('/ws/runs/run_1'), true);
  assert.equal(shouldServiceWorkerBypassPath('/.well-known/assetlinks.json'), true);

  assert.equal(shouldServiceWorkerBypassPath('/'), false);
  assert.equal(shouldServiceWorkerBypassPath('/index.html'), false);
  assert.equal(shouldRegisterServiceWorkerAtLocation('/'), true);
  assert.equal(shouldRegisterServiceWorkerAtLocation('/hosted/proj_1/'), false);
});

test('Android package name and SHA-256 fingerprint parsing reject invalid values without hardcoding', () => {
  assert.equal(isValidAndroidPackageName(''), false);
  assert.equal(isValidAndroidPackageName('singleword'), false);
  assert.equal(isValidAndroidPackageName('com.example.agentbridge'), true);
  assert.equal(isValidAndroidPackageName('org.my_team.bridge2'), true);

  const validFp = 'ab:cd:ef:01:23:45:67:89:ab:cd:ef:01:23:45:67:89:ab:cd:ef:01:23:45:67:89:ab:cd:ef:01:23:45:67:89';
  const validFp2 = '11:22:33:44:55:66:77:88:99:00:AA:BB:CC:DD:EE:FF:11:22:33:44:55:66:77:88:99:00:AA:BB:CC:DD:EE:FF';
  const parsed = parseSha256Fingerprints(`${validFp}, invalid-fp\n${validFp.toUpperCase()};${validFp2}`);
  assert.deepEqual(parsed, [validFp.toUpperCase(), validFp2]);
});

test('buildAndroidAssetLinksPayload returns empty array when unconfigured and valid TWA statement when configured', () => {
  assert.deepEqual(buildAndroidAssetLinksPayload({}), []);
  assert.deepEqual(
    buildAndroidAssetLinksPayload({ packageName: 'com.example.app', sha256Fingerprints: 'bad' }),
    []
  );

  const fp = 'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99';
  const links = buildAndroidAssetLinksPayload({
    packageName: 'com.acme.agentbridge',
    sha256Fingerprints: fp,
  });
  assert.equal(links.length, 1);
  assert.deepEqual(links[0], {
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: 'com.acme.agentbridge',
      sha256_cert_fingerprints: [fp],
    },
  });
});

test('validatePwaManifestShape validates required manifest fields, short_name length, and icon separation', () => {
  const valid = validatePwaManifestShape({
    id: '/',
    name: 'Universal Agent Bridge',
    short_name: 'AgentBridge',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    icons: [
      { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/pwa-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  });
  assert.equal(valid.valid, true);
  assert.deepEqual(valid.issues, []);

  const invalid = validatePwaManifestShape({
    id: '/',
    name: 'Universal Agent Bridge',
    short_name: 'Universal Agent Bridge',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    icons: [{ src: '/pwa-512x512.png', sizes: '512x512', purpose: 'any maskable' }],
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.issues.some((i) => i.includes('exceeds 12 characters')));
  assert.ok(invalid.issues.some((i) => i.includes('combines "any" and "maskable"')));
});
