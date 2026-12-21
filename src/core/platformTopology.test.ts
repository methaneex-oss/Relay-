import test from 'node:test';
import assert from 'node:assert/strict';
import {
  describeHostingTopology,
  describeSandboxExecutionTopology,
  describeWorkspaceStorageTopology,
  getCredentialSetupGuides,
  isLocalRequestHost,
} from './platformTopology';
import type { PlatformTopology } from './types';

function makeTopology(overrides: Partial<PlatformTopology> = {}): PlatformTopology {
  return {
    checkedAt: '2026-12-02T00:00:00.000Z',
    requestHost: 'localhost:3000',
    isLocalhost: true,
    workspaceStorage: {
      driver: 'local_disk_only',
      configured: false,
      ephemeralWarning: true,
      lastSyncedAt: null,
      lastError: null,
    },
    sandboxExecution: {
      driver: 'subprocess',
      dockerAvailable: false,
      remoteRunnerConfigured: false,
      gitAvailable: true,
      isolationSummary: 'subprocess',
    },
    previewRuntime: {
      mode: 'authenticated_localhost_proxy',
      ttlMinutes: 120,
      note: 'Proxy',
    },
    cronExecution: {
      driver: 'server_poller_15s_and_webhook',
      stopsWhenContainerSleeps: true,
      note: 'Poller',
    },
    hosting: {
      builtInPathTemplate: '/hosted/:projectId/',
      customDomainReady: false,
      customDomainNote: 'Localhost only',
    },
    integrations: {
      emailConfigured: false,
      oauthProvidersConfigured: [],
      oauthProvidersUnconfigured: ['google', 'github'],
    },
    ...overrides,
  };
}

test('isLocalRequestHost accurately identifies loopback and public hosts', () => {
  assert.equal(isLocalRequestHost('localhost:3000'), true);
  assert.equal(isLocalRequestHost('127.0.0.1:3000'), true);
  assert.equal(isLocalRequestHost('studio.example.com'), false);
  assert.equal(isLocalRequestHost('ais-dev-abc.run.app'), false);
});

test('describeWorkspaceStorageTopology clearly warns on local disk only and confirms postgres backup', () => {
  const localDesc = describeWorkspaceStorageTopology(makeTopology());
  assert.equal(localDesc.tone, 'amber');
  assert.match(localDesc.summary, /RELAY_PERSIST_DATABASE_URL/);

  const pgDesc = describeWorkspaceStorageTopology(
    makeTopology({
      workspaceStorage: {
        driver: 'postgres',
        configured: true,
        ephemeralWarning: false,
        lastSyncedAt: '2026-12-02T00:10:00.000Z',
        lastError: null,
      },
    })
  );
  assert.equal(pgDesc.tone, 'emerald');
  assert.match(pgDesc.label, /PostgreSQL/);
});

test('describeSandboxExecutionTopology explains port reservation for subprocess sandboxes', () => {
  const subDesc = describeSandboxExecutionTopology(makeTopology());
  assert.match(subDesc.summary, /PORT=4100/);
  assert.match(subDesc.driverLabel, /Subprocess/);
});

test('describeHostingTopology disables CNAME expectation on localhost and enables on public host', () => {
  const localHost = describeHostingTopology(makeTopology(), 'prj_123');
  assert.equal(localHost.customDomainApplicable, false);
  assert.equal(localHost.builtInPath, '/hosted/prj_123/');

  const publicHost = describeHostingTopology(
    makeTopology({
      requestHost: 'relay.example.com',
      isLocalhost: false,
      hosting: {
        builtInPathTemplate: '/hosted/:projectId/',
        customDomainReady: true,
        customDomainNote: 'Ready',
      },
    }),
    'prj_123'
  );
  assert.equal(publicHost.customDomainApplicable, true);
  assert.match(publicHost.customDomainSummary, /relay\.example\.com/);
});

test('getCredentialSetupGuides returns structured non-empty setup instructions', () => {
  const guides = getCredentialSetupGuides();
  assert.ok(guides.length >= 5);
  assert.ok(guides.some((g) => g.id === 'gemini' && g.url.includes('aistudio.google.com')));
  assert.ok(guides.every((g) => g.steps.length >= 2));
});
