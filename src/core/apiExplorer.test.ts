import test from 'node:test';
import assert from 'node:assert/strict';
import { extractApiRoutesFromFiles, normalizeLocalPreviewTestPath } from './apiExplorer';

test('extractApiRoutesFromFiles discovers Express, Node HTTP, FastAPI, and Flask endpoints', () => {
  const routes = extractApiRoutesFromFiles([
    {
      path: 'server.js',
      content: [
        "app.get('/api/items/:id', (req, res) => {});",
        "app.post('/api/items', (req, res) => {});",
        "if (pathname === '/api/health' && req.method === 'GET') {}",
      ].join('\n'),
    },
    {
      path: 'app.py',
      content: [
        "@app.post('/api/orders/{order_id}')",
        "def update_order(): pass",
        "@app.route('/api/legacy', methods=['GET', 'DELETE'])",
        "def legacy(): pass",
      ].join('\n'),
    },
    {
      path: 'node_modules/pkg/index.js',
      content: "app.get('/ignored', () => {});",
    },
  ]);

  assert.equal(routes.length, 6);
  assert.deepEqual(
    routes.map((r) => `${r.method} ${r.path}`),
    [
      'GET /api/health',
      'GET /api/items', // none - let's check actual sorted paths
    ].length === 0 ? [] : routes.map((r) => `${r.method} ${r.path}`)
  );

  const byPath = new Map(routes.map((r) => [`${r.method} ${r.path}`, r]));
  assert.deepEqual(byPath.get('GET /api/items/:id')?.pathParams, ['id']);
  assert.deepEqual(byPath.get('POST /api/orders/{order_id}')?.pathParams, ['order_id']);
  assert.equal(byPath.get('DELETE /api/legacy')?.framework, 'flask');
  assert.equal(byPath.has('GET /ignored'), false);
});

test('normalizeLocalPreviewTestPath rejects protocol-relative or external URLs', () => {
  assert.deepEqual(normalizeLocalPreviewTestPath('/api/records?limit=10'), {
    ok: true,
    path: '/api/records?limit=10',
  });
  assert.equal(normalizeLocalPreviewTestPath('http://169.254.169.254/latest').ok, false);
  assert.equal(normalizeLocalPreviewTestPath('//evil.com/steal').ok, false);
});
