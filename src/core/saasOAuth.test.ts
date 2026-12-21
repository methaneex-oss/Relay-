import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOAuthAuthorizeUrl,
  isAllowedOAuthOrigin,
  resolveOAuthRedirectUri,
  validateCustomDomain,
} from './saasOAuth';

test('resolveOAuthRedirectUri uses APP_URL when valid and falls back to allowlisted requestOrigin', () => {
  const fromAppUrl = resolveOAuthRedirectUri({
    provider: 'github',
    appUrl: 'https://ais-dev-example.europe-west2.run.app/',
    requestOrigin: 'http://127.0.0.1:3000',
  });
  assert.equal(fromAppUrl.ok, true);
  if (fromAppUrl.ok) {
    assert.equal(fromAppUrl.redirectUri, 'https://ais-dev-example.europe-west2.run.app/api/oauth/github/callback');
  }

  const fromLocal = resolveOAuthRedirectUri({
    provider: 'supabase',
    appUrl: 'MY_APP_URL',
    requestOrigin: 'http://127.0.0.1:3000',
  });
  assert.equal(fromLocal.ok, true);
  if (fromLocal.ok) {
    assert.equal(fromLocal.redirectUri, 'http://127.0.0.1:3000/api/oauth/supabase/callback');
  }

  assert.equal(isAllowedOAuthOrigin('http://169.254.169.254'), false);
  assert.equal(isAllowedOAuthOrigin('https://evil.internal'), false);
});

test('buildOAuthAuthorizeUrl includes PKCE challenge for Supabase and scopes for Stripe/GitHub', () => {
  const supaUrl = new URL(
    buildOAuthAuthorizeUrl({
      provider: 'supabase',
      clientId: 'cid_123',
      redirectUri: 'https://app.example.com/api/oauth/supabase/callback',
      state: 'st_abc',
      codeChallenge: 'chal_xyz',
    })
  );
  assert.equal(supaUrl.searchParams.get('client_id'), 'cid_123');
  assert.equal(supaUrl.searchParams.get('code_challenge'), 'chal_xyz');
  assert.equal(supaUrl.searchParams.get('code_challenge_method'), 'S256');

  const stripeUrl = new URL(
    buildOAuthAuthorizeUrl({
      provider: 'stripe',
      clientId: 'ca_123',
      redirectUri: 'https://app.example.com/api/oauth/stripe/callback',
      state: 'st_def',
    })
  );
  assert.equal(stripeUrl.searchParams.get('scope'), 'read_write');
  assert.equal(stripeUrl.searchParams.get('stripe_landing'), 'login');
});

test('validateCustomDomain accepts valid FQDNs and rejects IPs, local domains, and invalid labels', () => {
  const ok = validateCustomDomain('HTTPS://App.Example.com/some/path');
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.domain, 'app.example.com');

  assert.equal(validateCustomDomain('localhost').ok, false);
  assert.equal(validateCustomDomain('127.0.0.1').ok, false);
  assert.equal(validateCustomDomain('svc.internal').ok, false);
  assert.equal(validateCustomDomain('bad_host.com').ok, false);
  assert.equal(validateCustomDomain('singlelabel').ok, false);
});
