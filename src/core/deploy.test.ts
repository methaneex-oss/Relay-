import test from 'node:test';
import assert from 'node:assert/strict';
import {
  auditDeploymentReadiness,
  buildBrowserQaChecks,
  buildVercelDeployPayload,
  evaluatePreviewResponsiveness,
  filterPreviewConsoleErrors,
  generateDeploymentArtifacts,
  parseHostedSubdomainHost,
  resolveHostedAppMode,
  resolveHostedAppUrl,
  resolvePreviewStartPlan,
  sanitizeVercelProjectName,
  validateGitHubRepoSlug,
} from './deploy';

test('auditDeploymentReadiness detects literal credential strings in non-test source files', () => {
  const issues = auditDeploymentReadiness(
    [
      { path: 'package.json', content: JSON.stringify({ name: 'demo', scripts: { build: 'vite build' } }) },
      { path: 'src/config.ts', content: 'export const KEY = "AIzaSyD1234567890123456789012345";' },
    ],
    ['GEMINI_API_KEY']
  );

  assert.ok(issues.some((i) => i.severity === 'error' && i.code === 'LITERAL_GEMINI_KEY'));
  assert.ok(issues.some((i) => i.code === 'MISSING_ENV_EXAMPLE'));
});

test('generateDeploymentArtifacts creates Vite dist config for Node/Vite projects and Nginx for static', () => {
  const nodeArtifacts = generateDeploymentArtifacts('My SaaS', 'node-typescript', [
    {
      path: 'package.json',
      content: JSON.stringify({ scripts: { build: 'vite build', start: 'node server.js' }, dependencies: { vite: '^8.0.0' } }),
    },
  ]);
  assert.equal(nodeArtifacts.buildCommand, 'npm run build');
  assert.equal(nodeArtifacts.publishDir, 'dist');
  assert.ok(nodeArtifacts.dockerfile.includes('RUN npm run build'));

  const staticArtifacts = generateDeploymentArtifacts('Landing', 'static-docs', [
    { path: 'index.html', content: '<h1>Hello</h1>' },
  ]);
  assert.equal(staticArtifacts.buildCommand, null);
  assert.equal(staticArtifacts.publishDir, '.');
  assert.ok(staticArtifacts.dockerfile.includes('nginx:alpine'));
});

test('resolvePreviewStartPlan detects Vite, static HTML, Python FastAPI, and custom port commands accurately', () => {
  const vitePlan = resolvePreviewStartPlan({
    port: 3205,
    files: [
      {
        path: 'package.json',
        content: JSON.stringify({ scripts: { dev: 'vite', build: 'vite build' }, dependencies: { react: '^19.0.0' } }),
      },
    ],
    hasNodeModules: false,
    profileStartCommand: 'npm start',
  });
  assert.equal(vitePlan.detectedKind, 'vite');
  assert.equal(vitePlan.needsInstall, true);
  assert.ok(vitePlan.command.includes('npm install') && vitePlan.command.includes('vite --port 3205 --host 127.0.0.1'));

  const staticEvenUnderNodeProfile = resolvePreviewStartPlan({
    port: 3206,
    files: [{ path: 'index.html', content: '<h1>App</h1>' }],
    hasNodeModules: false,
    profileStartCommand: 'npm start',
  });
  assert.equal(staticEvenUnderNodeProfile.detectedKind, 'static_html');
  assert.ok(staticEvenUnderNodeProfile.command.includes('python3 -m http.server 3206'));

  const pyPlan = resolvePreviewStartPlan({
    port: 3207,
    files: [{ path: 'main.py', content: 'from fastapi import FastAPI\napp = FastAPI()' }],
    hasNodeModules: false,
  });
  assert.equal(pyPlan.detectedKind, 'python_fastapi');
  assert.ok(pyPlan.command.includes('--port 3207'));

  const customPlan = resolvePreviewStartPlan({
    port: 3208,
    files: [],
    hasNodeModules: false,
    customCommand: 'python3 custom.py --port {port}',
  });
  assert.equal(customPlan.command, 'python3 custom.py --port 3208');
});

test('filterPreviewConsoleErrors ignores benign favicon 404 noise and playwright-cli summary banners while keeping real runtime errors', () => {
  const sample = [
    'Total messages: 2 (Errors: 0, Warnings: 0)',
    '[INFO] App mounted',
    '[ERROR] Failed to load resource: the server responded with a status of 404 (Not Found) http://127.0.0.1:4100/favicon.ico',
    'Uncaught TypeError: Cannot read properties of null (reading "addEventListener")',
    '[ERROR] Failed to fetch /api/tasks',
  ].join('\n');
  assert.deepEqual(filterPreviewConsoleErrors(sample), [
    'Uncaught TypeError: Cannot read properties of null (reading "addEventListener")',
    '[ERROR] Failed to fetch /api/tasks',
  ]);
});

test('evaluatePreviewResponsiveness flags blank screens and 390px mobile horizontal overflow', () => {
  assert.equal(
    evaluatePreviewResponsiveness({
      ok: true,
      consoleErrors: [],
      bodyTextLength: 140,
      mobileOverflowPx: 0,
    }).healthy,
    true
  );

  const blankRes = evaluatePreviewResponsiveness({
    ok: true,
    consoleErrors: [],
    bodyTextLength: 0,
    mobileOverflowPx: 0,
  });
  assert.equal(blankRes.healthy, false);
  assert.ok(blankRes.issues.some((i) => i.includes('blank page')));

  const overflowRes = evaluatePreviewResponsiveness({
    ok: true,
    consoleErrors: [],
    bodyTextLength: 80,
    mobileOverflowPx: 48,
  });
  assert.equal(overflowRes.healthy, false);
  assert.ok(overflowRes.issues.some((i) => i.includes('horizontal overflow')));
});

test('resolveHostedAppMode distinguishes static builds from full-stack Node/Python servers', () => {
  assert.equal(
    resolveHostedAppMode({
      files: [{ path: 'index.html', content: '<h1>Built</h1>' }],
      publishDir: 'dist',
    }).mode,
    'static'
  );

  assert.equal(
    resolveHostedAppMode({
      files: [{ path: 'package.json', content: JSON.stringify({ scripts: { start: 'node server.js' } }) }],
      publishDir: '.',
    }).mode,
    'dynamic_server'
  );

  assert.equal(
    resolveHostedAppMode({
      files: [{ path: 'index.html', content: '<h1>Static Site</h1>' }],
      publishDir: '.',
    }).mode,
    'static'
  );
});

test('validateGitHubRepoSlug and buildVercelDeployPayload sanitize inputs and exclude secret/db files', () => {
  assert.deepEqual(validateGitHubRepoSlug('https://github.com/acme/my-app.git'), {
    ok: true,
    owner: 'acme',
    repo: 'my-app',
  });
  assert.equal(validateGitHubRepoSlug('not-a-repo').ok, false);
  assert.equal(validateGitHubRepoSlug('../bad/repo').ok, false);

  assert.equal(sanitizeVercelProjectName('My Awesome App!!'), 'my-awesome-app');

  const payload = buildVercelDeployPayload({
    projectName: 'Demo App',
    files: [
      { path: 'index.html', content: '<h1>Hi</h1>' },
      { path: '.env', content: 'SECRET=123' },
      { path: '.env.example', content: 'SECRET=' },
      { path: 'app.db', content: 'binary' },
      { path: 'node_modules/x/y.js', content: 'x' },
    ],
  });
  assert.deepEqual(
    payload.files.map((f) => f.file),
    ['index.html', '.env.example']
  );
});

test('resolveHostedAppUrl defaults to Relay path and formats clean subdomains when configured', () => {
  assert.equal(
    resolveHostedAppUrl({ projectId: 'prj_abc123', projectName: 'My CRM App' }),
    '/hosted/prj_abc123/'
  );
  assert.equal(
    resolveHostedAppUrl({ projectId: 'prj_abc123', projectName: 'My CRM App', hostedAppsBaseDomain: '   ' }),
    '/hosted/prj_abc123/'
  );

  const subUrl = resolveHostedAppUrl({
    projectId: 'prj_abc123',
    projectName: 'My CRM App',
    hostedAppsBaseDomain: 'https://apps.relay.dev/',
  });
  assert.equal(subUrl, 'https://my-crm-app--prjabc123.apps.relay.dev/');

  assert.deepEqual(parseHostedSubdomainHost('my-crm-app--prjabc123.apps.relay.dev:3000', 'apps.relay.dev'), {
    compactProjectId: 'prjabc123',
  });
  assert.equal(parseHostedSubdomainHost('evil.otherdomain.com', 'apps.relay.dev'), null);
  assert.equal(parseHostedSubdomainHost('deep.nested--prjabc123.apps.relay.dev', 'apps.relay.dev'), null);
});

test('buildBrowserQaChecks reports broken images, mobile overflow, and zero interactive controls', () => {
  const healthy = buildBrowserQaChecks({
    ok: true,
    title: 'OrderFlow',
    bodyTextLength: 420,
    consoleErrors: [],
    mobileOverflowPx: 0,
    brokenImagesCount: 0,
    interactiveCount: 6,
  });
  assert.equal(healthy.length, 5);
  assert.ok(healthy.every((c) => c.passed));

  const failing = buildBrowserQaChecks({
    ok: true,
    title: 'Broken App',
    bodyTextLength: 100,
    consoleErrors: ['TypeError: undefined is not a function'],
    mobileOverflowPx: 42,
    brokenImagesCount: 2,
    interactiveCount: 0,
  });
  assert.equal(failing.find((c) => c.name === 'Desktop render')?.passed, true);
  assert.equal(failing.find((c) => c.name === 'Mobile 390px layout')?.passed, false);
  assert.equal(failing.find((c) => c.name === 'Runtime console')?.passed, false);
  assert.equal(failing.find((c) => c.name === 'Images & assets')?.passed, false);
  assert.equal(failing.find((c) => c.name === 'Interactive controls')?.passed, false);
});

