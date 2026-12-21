import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PUBLIC_FAQ_ENTRIES,
  filterFaqEntries,
  formatPublicHashRoute,
  parsePublicHashRoute,
} from './publicSite';

test('parsePublicHashRoute resolves public screens cleanly and defaults to overview', () => {
  assert.deepEqual(parsePublicHashRoute(''), { screen: 'overview' });
  assert.deepEqual(parsePublicHashRoute('#overview'), { screen: 'overview' });
  assert.deepEqual(parsePublicHashRoute('#/platform'), { screen: 'platform' });
  assert.deepEqual(parsePublicHashRoute('#security'), { screen: 'security' });
  assert.deepEqual(parsePublicHashRoute('#FAQ'), { screen: 'faq' });
  assert.deepEqual(parsePublicHashRoute('#signin'), { screen: 'auth', authMode: 'login' });
  assert.deepEqual(parsePublicHashRoute('#signup'), { screen: 'auth', authMode: 'register' });
  assert.deepEqual(parsePublicHashRoute('#unknown-route'), { screen: 'overview' });
});

test('formatPublicHashRoute formats deterministic hash targets', () => {
  assert.equal(formatPublicHashRoute('overview'), '#overview');
  assert.equal(formatPublicHashRoute('platform'), '#platform');
  assert.equal(formatPublicHashRoute('security'), '#security');
  assert.equal(formatPublicHashRoute('faq'), '#faq');
  assert.equal(formatPublicHashRoute('auth', 'login'), '#signin');
  assert.equal(formatPublicHashRoute('auth', 'register'), '#signup');
});

test('filterFaqEntries filters accurately by category and search query and includes all-models guidance', () => {
  const allEntries = filterFaqEntries(PUBLIC_FAQ_ENTRIES, 'all', '');
  assert.equal(allEntries.length, PUBLIC_FAQ_ENTRIES.length);

  const modelEntries = filterFaqEntries(PUBLIC_FAQ_ENTRIES, 'models', '');
  assert.ok(modelEntries.length >= 2);
  assert.ok(modelEntries.some((item) => /All models and providers are supported/i.test(item.answer)));

  const searchEntries = filterFaqEntries(PUBLIC_FAQ_ENTRIES, 'all', 'vercel');
  assert.equal(searchEntries.length, 1);
  assert.equal(searchEntries[0].id, 'export-hosting');

  const emptyEntries = filterFaqEntries(PUBLIC_FAQ_ENTRIES, 'security', 'nonexistent-xyz');
  assert.equal(emptyEntries.length, 0);
});
