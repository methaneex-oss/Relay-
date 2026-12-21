import test from 'node:test';
import assert from 'node:assert/strict';
import { filterProxyCookies } from '../../server/preview';
import { isAllowedSandboxArtifact } from '../../server/runner';
import { detectTruncatedOutput, scopeProxySetCookies } from './deploy';

test('isAllowedSandboxArtifact correctly ignores temp home and db files', () => {
  assert.equal(isAllowedSandboxArtifact('.uab_tmp_home/config'), false);
  assert.equal(isAllowedSandboxArtifact('app.db'), false);
  assert.equal(isAllowedSandboxArtifact('data/app.db-wal'), false);
  assert.equal(isAllowedSandboxArtifact('.playwright-cli/r1.png'), false);
  assert.equal(isAllowedSandboxArtifact('src/App.tsx'), true);
  assert.equal(isAllowedSandboxArtifact('server.js'), true);
  assert.equal(isAllowedSandboxArtifact('package.json'), true);
});

test('filterProxyCookies strips uab_session while retaining scoped and plain app cookies', () => {
  const scopePrefix = '__uab_app_sess1__';
  const reqHeaders = {
    cookie:
      'uab_session=secret_relay_token_123; __uab_app_sess1__session=app_session_abc; __uab_app_other__session=wrong_app; user_pref=dark',
  };
  const filtered = filterProxyCookies(reqHeaders.cookie, scopePrefix);
  assert.equal(filtered.includes('uab_session'), false);
  assert.equal(filtered.includes('wrong_app'), false);
  assert.equal(filtered.includes('session=app_session_abc'), true);
  assert.equal(filtered.includes('user_pref=dark'), true);
});

test('scopeProxySetCookies scopes child app cookies to mountPath and ignores uab_session', () => {
  const headers = scopeProxySetCookies(
    [
      'sid=abc123; Path=/; HttpOnly; Domain=localhost',
      'uab_session=hijack; Path=/',
    ],
    {
      scopePrefix: '__uab_app_p1__',
      mountPath: '/preview/p1/',
      isHttps: false,
    }
  );

  assert.equal(headers.length, 1);
  assert.match(headers[0], /^__uab_app_p1__sid=abc123/);
  assert.match(headers[0], /Path=\/preview\/p1\//);
  assert.match(headers[0], /SameSite=Lax/);
  assert.equal(headers[0].includes('Domain='), false);
});

test('scopeProxySetCookies applies Secure SameSite=None Partitioned over HTTPS', () => {
  const headers = scopeProxySetCookies(['token=xyz; Path=/'], {
    scopePrefix: '__uab_app_hst_proj1__',
    mountPath: '/hosted/proj1/',
    isHttps: true,
  });
  assert.equal(headers.length, 1);
  assert.match(headers[0], /Secure; SameSite=None; Partitioned/);
});

test('detectTruncatedOutput flags incomplete html/json/js while ignoring braces in strings, regex, and comments', () => {
  assert.equal(detectTruncatedOutput('index.html', '<!DOCTYPE html><html><body><h1>Hello</body></html>'), false);
  assert.equal(detectTruncatedOutput('index.html', '<!DOCTYPE html><html><body><h1>Hello'), true);
  assert.equal(detectTruncatedOutput('package.json', '{"name": "app"}'), false);
  assert.equal(detectTruncatedOutput('package.json', '{"name": "app"'), true);

  const validJsWithStrayTokensInStrings = `
    // comment with unmatched { ( [
    const re = /\\{[a-z]+/;
    const tpl = \`hello \${1 + 2} unmatched (\`;
    const str = "another unmatched { brace";
    export function run() {
      return { ok: true, str, re, tpl };
    }
  `;
  assert.equal(detectTruncatedOutput('server.js', validJsWithStrayTokensInStrings), false);

  const brokenJs = `
    export function run() {
      return { ok: true
  `;
  assert.equal(detectTruncatedOutput('server.ts', brokenJs), true);
});
