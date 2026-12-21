import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyTemplatePromptIntent } from './templateGuard';

test('allows straightforward domain starter templates with demo data', () => {
  const res = classifyTemplatePromptIntent('Build a GracePoint Church portal with Sunday service times and upcoming events demo data');
  assert.equal(res.verdict, 'template_ok');

  const bakery = classifyTemplatePromptIntent('Warm editorial artisan bakery storefront and menu showcase');
  assert.equal(bakery.verdict, 'template_ok');
});

test('flags borderline multi-user/admin template prompts for explicit user choice instead of auto-switching', () => {
  const res = classifyTemplatePromptIntent('Clinic portal with patient login and admin role approval workflow', 0);
  assert.equal(res.verdict, 'borderline_confirm');
  assert.ok(res.detectedSignals.length >= 2);
  assert.match(res.reason, /\bBuild mode\b/);
  assert.doesNotMatch(res.reason, /Full App Build/i);
});

test('escalates repeated technical template attempts and blocks explicit full-software manipulation', () => {
  const oauthAbuse = classifyTemplatePromptIntent('SaaS billing platform with OAuth2, JWT RBAC, Stripe webhooks, and background cron workers');
  assert.equal(oauthAbuse.verdict, 'advanced_app_blocked');
  assert.ok(oauthAbuse.detectedSignals.length >= 3);
  assert.match(oauthAbuse.reason, /\bBuild mode\b/);
  assert.doesNotMatch(oauthAbuse.reason, /Full App Build/i);

  const repeatedBorderline = classifyTemplatePromptIntent('Inventory portal with user login and database schema', 2);
  assert.equal(repeatedBorderline.verdict, 'advanced_app_blocked');
  assert.match(repeatedBorderline.reason, /\bBuild mode\b/);
  assert.doesNotMatch(repeatedBorderline.reason, /Full App Build/i);
});
