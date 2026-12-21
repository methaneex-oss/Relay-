import test from 'node:test';
import assert from 'node:assert/strict';
import { formatConcurrencyProfileLabel, sanitizeConnectionLabel, summarizeTeamRoster } from './teamAssembly';

test('summarizeTeamRoster handles empty team gracefully', () => {
  const res = summarizeTeamRoster([], [], []);
  assert.equal(res.totalAgents, 0);
  assert.equal(res.coordinator, null);
  assert.deepEqual(res.specialists, []);
  assert.equal(res.crossModelReady, false);
  assert.equal(res.recommendedWorkers, 1);
});

test('summarizeTeamRoster separates coordinator from specialists and computes diversity', () => {
  const res = summarizeTeamRoster(
    [
      {
        id: 'a1',
        name: 'Builder UI',
        roleIds: ['frontend'],
        modelRouteId: 'r_claude',
        isCoordinator: false,
        tools: ['read_file', 'write_file'],
      },
      {
        id: 'a2',
        name: 'Lead Architect',
        roleIds: ['coordinator', 'planning'],
        modelRouteId: 'r_gemini',
        isCoordinator: true,
        tools: ['list_files', 'submit_task', 'read_file'],
      },
      {
        id: 'a3',
        name: 'QA Reviewer',
        roleIds: ['custom_security_auditor'],
        modelRouteId: 'r_gpt',
        isCoordinator: false,
        tools: ['run_command'],
      },
    ],
    [
      {
        routeId: 'r_gemini',
        displayName: 'Gemini 2.5 Pro',
        connectionLabel: 'Google',
        providerId: 'gemini',
        available: true,
      },
      {
        routeId: 'r_claude',
        displayName: 'Claude Sonnet 4.5',
        connectionLabel: 'Anthropic',
        providerId: 'anthropic',
        available: true,
      },
      {
        routeId: 'r_gpt',
        displayName: 'GPT-5',
        connectionLabel: 'OpenAI',
        providerId: 'openai',
        available: false,
      },
    ],
    [
      { id: 'coordinator', name: 'Lead Coordinator' },
      { id: 'frontend', name: 'Frontend Engineer' },
    ]
  );

  assert.equal(res.totalAgents, 3);
  assert.equal(res.coordinator?.id, 'a2');
  assert.equal(res.coordinator?.primaryRoleLabel, 'Lead Coordinator');
  assert.equal(res.coordinator?.modelDisplayName, 'Gemini 2.5 Pro');
  assert.equal(res.specialists.length, 2);
  assert.equal(res.specialists[0]?.primaryRoleLabel, 'Frontend Engineer');
  assert.equal(res.specialists[1]?.primaryRoleLabel, 'Security Auditor');
  assert.equal(res.distinctModelCount, 3);
  assert.equal(res.distinctProviderCount, 3);
  assert.equal(res.crossModelReady, true);
  assert.equal(res.unavailableCount, 1);
  assert.equal(res.recommendedWorkers, 2);
});

test('summarizeTeamRoster falls back to first agent when no explicit coordinator flag is set', () => {
  const res = summarizeTeamRoster(
    [
      { id: 'x1', name: 'Alpha', roleIds: ['fullstack'], modelRouteId: 'r1', isCoordinator: false },
      { id: 'x2', name: 'Beta', roleIds: ['testing'], modelRouteId: 'r1', isCoordinator: false },
    ],
    [{ routeId: 'r1', displayName: 'Model One', connectionLabel: 'Key A', providerId: 'openai', available: true }]
  );

  assert.equal(res.coordinator?.id, 'x1');
  assert.equal(res.coordinator?.isCoordinator, true);
  assert.equal(res.specialists.length, 1);
  assert.equal(res.crossModelReady, false);
});

test('summarizeTeamRoster marks crossModelReady false when routes are unavailable and masks email connection labels', () => {
  const res = summarizeTeamRoster(
    [
      {
        id: 'u1',
        name: 'Lead',
        roleIds: ['coordinator'],
        modelRouteId: 'missing_1',
        isCoordinator: true,
        connectionLabel: 'personal.user@example.com',
      },
      {
        id: 'u2',
        name: 'Builder',
        roleIds: ['fullstack'],
        modelRouteId: 'missing_2',
        isCoordinator: false,
      },
    ],
    [{ routeId: 'active_only', displayName: 'Active Model', connectionLabel: 'Gemini Key', providerId: 'gemini', available: true }]
  );

  assert.equal(res.crossModelReady, false);
  assert.equal(res.unavailableCount, 2);
  assert.equal(res.coordinator?.connectionLabel, 'Connected Key');
});

test('sanitizeConnectionLabel masks email addresses and keeps non-email labels', () => {
  assert.equal(sanitizeConnectionLabel('user@gmail.com', 'openrouter'), 'OpenRouter Key');
  assert.equal(sanitizeConnectionLabel('user@gmail.com'), 'Connected Key');
  assert.equal(sanitizeConnectionLabel('Workspace Prod Key', 'openai'), 'Workspace Prod Key');
  assert.equal(sanitizeConnectionLabel('', 'anthropic'), 'Anthropic Key');
});

test('formatConcurrencyProfileLabel reflects plan, standard, parallel, and max profiles', () => {
  assert.equal(formatConcurrencyProfileLabel(4, 'plan'), 'Plan');
  assert.equal(formatConcurrencyProfileLabel(2, 'build'), 'Standard (2w)');
  assert.equal(formatConcurrencyProfileLabel(4, 'build'), 'Parallel (4w)');
  assert.equal(formatConcurrencyProfileLabel(10, 'build'), 'Max (10w)');
});
