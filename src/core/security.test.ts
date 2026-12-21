import test from 'node:test';
import assert from 'node:assert/strict';
import {
  capabilitiesForPreset,
  filterAuthorizedMemories,
  hasCapability,
  redactSecrets,
  resolveSafePath,
  validateExternalEndpointUrl,
} from './security';
import type { MemoryItem } from './types';

test('resolveSafePath blocks traversal, null bytes, and .git metadata tampering', () => {
  const ok = resolveSafePath('/tmp/sandbox1', 'src/app/index.ts');
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.normalizedRelative, 'src/app/index.ts');

  assert.equal(resolveSafePath('/tmp/sandbox1', '../etc/passwd').ok, false);
  assert.equal(resolveSafePath('/tmp/sandbox1', 'src/../../secret').ok, false);
  assert.equal(resolveSafePath('/tmp/sandbox1', '.git/config').ok, false);
  assert.equal(resolveSafePath('/tmp/sandbox1', 'foo\0bar').ok, false);
});

test('validateExternalEndpointUrl blocks loopback, private CIDRs, and metadata endpoints', () => {
  assert.equal(validateExternalEndpointUrl('https://api.openai.com/v1').ok, true);
  assert.equal(validateExternalEndpointUrl('http://127.0.0.1:8080/v1').ok, false);
  assert.equal(validateExternalEndpointUrl('http://localhost:3000').ok, false);
  assert.equal(validateExternalEndpointUrl('http://169.254.169.254/latest/meta-data').ok, false);
  assert.equal(validateExternalEndpointUrl('http://10.0.0.5/v1').ok, false);
  assert.equal(validateExternalEndpointUrl('file:///etc/passwd').ok, false);
});

test('redactSecrets strips provider keys and bearer tokens from error messages', () => {
  const raw = 'Upstream error with key sk-proj-abc1234567890xyz and AIzaSyD9876543210abcdefg and Bearer eyJhbGciOiJIUzI1NiJ9';
  const clean = redactSecrets(raw, ['my-custom-secret-value']);
  assert.ok(!clean.includes('sk-proj-abc1234567890xyz'));
  assert.ok(!clean.includes('AIzaSyD9876543210abcdefg'));
  assert.ok(!clean.includes('eyJhbGciOiJIUzI1NiJ9'));
  assert.ok(clean.includes('[REDACTED_KEY]'));
});

test('filterAuthorizedMemories enforces workspace, project, run, and private agent boundaries', () => {
  const base = {
    workspaceId: 'ws1',
    projectId: 'p1',
    runId: 'r1',
    agentId: 'ag1',
    type: 'observation' as const,
    title: 'Note',
    content: 'Secret note',
    sourceType: 'agent_inference' as const,
    sourceRef: 'turn1',
    sourceRevisionId: null,
    confidence: 0.9,
    verified: false,
    pinned: false,
    archived: false,
    supersededBy: null,
    tags: [],
    createdBy: 'ag1',
    createdAt: '2026-11-24T00:00:00Z',
    updatedAt: '2026-11-24T00:00:00Z',
  };

  const items: MemoryItem[] = [
    { ...base, id: 'm-priv-ag1', scope: 'agent_private', agentId: 'ag1' },
    { ...base, id: 'm-priv-ag2', scope: 'agent_private', agentId: 'ag2' },
    { ...base, id: 'm-proj-p1', scope: 'project_persistent', projectId: 'p1' },
    { ...base, id: 'm-other-ws', scope: 'project_persistent', workspaceId: 'ws2', projectId: 'p1' },
  ];

  const visibleToAg1 = filterAuthorizedMemories(items, {
    workspaceId: 'ws1',
    projectId: 'p1',
    runId: 'r1',
    agentId: 'ag1',
  });
  assert.deepEqual(visibleToAg1.map((i) => i.id), ['m-priv-ag1', 'm-proj-p1']);
});

test('capability presets separate viewer, reviewer, and owner permissions', () => {
  const viewer = capabilitiesForPreset('viewer');
  const reviewer = capabilitiesForPreset('reviewer');
  const owner = capabilitiesForPreset('owner');
  assert.equal(hasCapability(viewer, 'preview:access'), true);
  assert.equal(hasCapability(viewer, 'runs:dispatch'), false);
  assert.equal(hasCapability(reviewer, 'approvals:decide'), true);
  assert.equal(hasCapability(reviewer, 'connections:manage_shared'), false);
  assert.equal(hasCapability(owner, 'workspace:delete'), true);
});
