import test from 'node:test';
import assert from 'node:assert/strict';
import { extractMentionCandidates, searchCodebaseRanked, tokenizeIdentifierQuery } from './search';

test('tokenizeIdentifierQuery splits camelCase, snake_case, and paths cleanly', () => {
  const tokens = tokenizeIdentifierQuery('src/verifySessionToken_v2.ts');
  assert.ok(tokens.includes('verify'));
  assert.ok(tokens.includes('session'));
  assert.ok(tokens.includes('token'));
  assert.ok(tokens.includes('src'));
});

test('searchCodebaseRanked prioritizes exact symbol & path matches with line excerpts', () => {
  const files = [
    { path: 'README.md', content: '# App Docs\nSome general overview about tokens.' },
    {
      path: 'server/auth.ts',
      content: 'export function verifySessionToken(raw: string) {\n  return raw.startsWith("tok_");\n}\n',
    },
    { path: 'src/utils/math.ts', content: 'export function add(a: number, b: number) { return a + b; }' },
  ];

  const hits = searchCodebaseRanked(files, 'verify session token', 5);
  assert.ok(hits.length >= 1);
  assert.equal(hits[0].path, 'server/auth.ts');
  assert.ok(hits[0].matchedSymbols.includes('verifySessionToken'));
  assert.ok(hits[0].snippets[0].excerpt.includes('verifySessionToken'));
});

test('extractMentionCandidates ranks files, symbols, and memories for @ autocomplete', () => {
  const files = [
    { path: 'server/runner.ts', content: 'export function provisionSandbox() { return true; }' },
    { path: 'src/App.tsx', content: 'export function App() { return null; }' },
  ];
  const memories = [{ id: 'mem_1', title: 'Sandbox isolation architecture', type: 'architecture_note' as const }];

  const hits = extractMentionCandidates(files, memories, 'sandbox', 10);
  assert.ok(hits.some((h) => h.kind === 'symbol' && h.insertText === '@symbol:provisionSandbox'));
  assert.ok(hits.some((h) => h.kind === 'memory' && h.insertText.includes('Sandbox isolation architecture')));
});
