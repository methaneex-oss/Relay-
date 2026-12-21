import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildProjectNextStepStarters,
  countBuildFiles,
  deriveFeaturedTemplates,
  deriveHomePromptStarters,
  deriveTelemetrySuccessPct,
  describeRunErrorRecovery,
  filterStarterTemplates,
  filterWorkspaceProjects,
  formatRuntimeProfileLabel,
  getProjectMonogram,
  getVisualStarterTemplates,
  humanizeEventType,
  humanizeExecutionStatus,
  humanizeIntegrationStatus,
  humanizePreviewStatus,
  humanizeProviderId,
  humanizeReviewStatus,
  humanizeRunStatus,
  humanizeSyncKind,
  humanizeTaskStatus,
  sliceWorkspaceProjects,
} from './formatting';
import { PROJECT_STARTER_TEMPLATES } from './templates';

test('formatRuntimeProfileLabel prefers configured runtime profile name and humanizes unknown slugs', () => {
  const configured = [
    { id: 'node-typescript', name: 'Node 22 + TypeScript' },
    { id: 'python-fastapi', name: 'Python FastAPI' },
  ];
  assert.equal(formatRuntimeProfileLabel('node-typescript', configured), 'Node 22 + TypeScript');
  assert.equal(formatRuntimeProfileLabel('python-fastapi', configured), 'Python FastAPI');
  assert.equal(formatRuntimeProfileLabel('custom-rust-api', configured), 'Custom Rust API');
  assert.equal(formatRuntimeProfileLabel('', configured), 'Web App');
});

test('status and provider humanizers remove raw snake_case enum jargon', () => {
  assert.equal(humanizeRunStatus('stopped_at_limit'), 'Limit Reached');
  assert.equal(humanizeRunStatus('waiting'), 'Paused for Input');
  assert.equal(humanizeReviewStatus('changes_requested'), 'Revisions Requested');
  assert.equal(humanizeExecutionStatus('tests_passed'), 'Checks Passed');
  assert.equal(humanizeExecutionStatus('not_performed'), 'Not Tested Yet');
  assert.equal(humanizeIntegrationStatus('verified_integrated'), 'Verified & Merged');
  assert.equal(humanizePreviewStatus('not_applicable'), 'Not Started');
  assert.equal(humanizePreviewStatus('ready'), 'Live & Ready');
  assert.equal(humanizeTaskStatus('waiting_approval'), 'Waiting for Approval');
  assert.equal(humanizeTaskStatus('integrated'), 'Merged');
  assert.equal(humanizeEventType('integration_paused_takeover'), 'Paused for manual terminal control');
  assert.equal(humanizeEventType('run.started'), 'Build started');
  assert.equal(humanizeEventType('plan.synthesized'), 'Plan Synthesized');
  assert.equal(humanizeSyncKind('roundtable'), 'Team Check-in');
  assert.equal(humanizeSyncKind('contract'), 'Shared Contract');
  assert.equal(humanizeProviderId('openrouter'), 'OpenRouter');
  assert.equal(humanizeProviderId('gemini'), 'Google Gemini');
});

test('countBuildFiles ignores standalone README.md case-insensitively', () => {
  assert.equal(countBuildFiles([{ path: 'README.md' }]), 0);
  assert.equal(countBuildFiles([{ path: 'readme.md' }, { path: 'index.html' }, { path: 'server.js' }]), 2);
});

test('deriveHomePromptStarters maps workspace starter templates to concise clickable prompts', () => {
  const starters = deriveHomePromptStarters(PROJECT_STARTER_TEMPLATES);
  assert.equal(starters.length, 6);
  for (const s of starters) {
    assert.ok(s.label.length > 0);
    assert.ok(s.prompt.length > 20);
  }

  const custom = deriveHomePromptStarters([
    {
      id: 'custom_crm',
      name: 'CRM Workspace (SQLite)',
      tagline: 'Manage leads, pipeline stages, and follow-ups.',
      category: 'saas',
      stackProfileId: 'node-typescript',
      features: ['Pipeline'],
    },
  ]);
  assert.equal(custom[0].label, 'CRM Workspace');
  assert.match(custom[0].prompt, /Manage leads/);
});

test('buildProjectNextStepStarters adapts guidance for blank vs populated projects', () => {
  const emptyStarters = buildProjectNextStepStarters(false);
  const builtStarters = buildProjectNextStepStarters(true);
  assert.equal(emptyStarters.length, 3);
  assert.equal(builtStarters.length, 3);
  assert.notDeepEqual(emptyStarters[0].id, builtStarters[0].id);
});

test('getVisualStarterTemplates excludes blank baseline and filterStarterTemplates filters by category and search', () => {
  const visual = getVisualStarterTemplates(PROJECT_STARTER_TEMPLATES);
  assert.equal(visual.length, 6);
  assert.equal(visual.some((t) => t.id === 'blank'), false);

  const ecom = filterStarterTemplates(PROJECT_STARTER_TEMPLATES, 'ecommerce', '');
  assert.equal(ecom.length, 1);
  assert.equal(ecom[0].id, 'ecommerce_store_app');

  const withSaved = filterStarterTemplates(
    [
      ...PROJECT_STARTER_TEMPLATES,
      {
        id: 'tpl_saved_1',
        name: 'Custom Studio',
        tagline: 'Saved template',
        category: 'landing',
        stackProfileId: 'node-typescript',
        features: ['Saved'],
        isCustom: true,
      },
    ],
    'saved',
    ''
  );
  assert.equal(withSaved.length, 1);
  assert.equal(withSaved[0].id, 'tpl_saved_1');

  const searched = filterStarterTemplates(PROJECT_STARTER_TEMPLATES, 'all', 'promptbench');
  assert.equal(searched.length, 1);
  assert.equal(searched[0].id, 'ai_prompt_studio_app');
});

test('sliceWorkspaceProjects collapses long app lists to 4 unless expanded or searching', () => {
  const items = [1, 2, 3, 4, 5, 6];
  const collapsed = sliceWorkspaceProjects(items, { showAll: false, query: '', limit: 4 });
  assert.deepEqual(collapsed.visible, [1, 2, 3, 4]);
  assert.equal(collapsed.hasMore, true);
  assert.equal(collapsed.hiddenCount, 2);

  const expanded = sliceWorkspaceProjects(items, { showAll: true, query: '', limit: 4 });
  assert.equal(expanded.visible.length, 6);
  assert.equal(expanded.hasMore, true);
  assert.equal(expanded.hiddenCount, 0);

  const searching = sliceWorkspaceProjects(items, { showAll: false, query: 'app', limit: 4 });
  assert.equal(searching.visible.length, 6);
  assert.equal(searching.hasMore, false);
});

test('filterWorkspaceProjects matches case-insensitively on name, goal, and stack', () => {
  const sample = [
    { id: '1', name: 'Invoice Portal', goal: 'Client billing ledger', stack_profile_id: 'node-typescript' },
    { id: '2', name: 'Habit Tracker', goal: 'Daily mobile streaks', stack_profile_id: 'pwa' },
  ];
  assert.equal(filterWorkspaceProjects(sample, '').length, 2);
  assert.equal(filterWorkspaceProjects(sample, 'ledger').length, 1);
  assert.equal(filterWorkspaceProjects(sample, 'HABIT')[0].id, '2');
  assert.equal(filterWorkspaceProjects(sample, 'nonexistent').length, 0);
});

test('getProjectMonogram extracts crisp 1-2 character initials', () => {
  assert.equal(getProjectMonogram('Client Billing Portal'), 'CB');
  assert.equal(getProjectMonogram('HabitTracker'), 'HA');
  assert.equal(getProjectMonogram(''), 'AP');
});

test('deriveFeaturedTemplates prioritizes custom templates, excludes blank, and caps count to 6', () => {
  const customTpl = {
    id: 'tpl_custom_1',
    name: 'Church Portal',
    tagline: 'Community church site',
    category: 'landing' as const,
    stackProfileId: 'node-typescript',
    features: ['Events'],
    isCustom: true,
  };
  const featured = deriveFeaturedTemplates([customTpl, ...PROJECT_STARTER_TEMPLATES], 5);
  assert.equal(featured.length, 5);
  assert.equal(featured[0].id, 'tpl_custom_1');
  assert.equal(featured.some((t) => t.id === 'blank'), false);
});

test('describeRunErrorRecovery translates quota, auth, timeout, and runner failures cleanly', () => {
  const quota = describeRunErrorRecovery('HTTP 429 insufficient_quota', 'quota_exhausted');
  assert.equal(quota.title, 'Provider limit reached');
  assert.equal(quota.suggestModelOrKeySwitch, true);

  const auth = describeRunErrorRecovery('401 Invalid API key provided', null);
  assert.equal(auth.title, 'Provider key needs attention');
  assert.equal(auth.suggestModelOrKeySwitch, true);

  const timeout = describeRunErrorRecovery('Request timed out after 30s', 'timeout');
  assert.equal(timeout.title, 'Temporary provider interruption');
  assert.equal(timeout.suggestModelOrKeySwitch, false);

  const runner = describeRunErrorRecovery('Command failed with exit code 1', 'runner_error');
  assert.equal(runner.title, 'Checks spotted an issue');
  assert.equal(runner.suggestModelOrKeySwitch, false);
});

test('deriveTelemetrySuccessPct computes bounded 0-100 percentage without 9000% scaling bug', () => {
  assert.equal(deriveTelemetrySuccessPct(229, 254, 90), 90);
  assert.equal(deriveTelemetrySuccessPct(58, 65, 89), 89);
  assert.equal(deriveTelemetrySuccessPct(0, 16, 0), 0);
  assert.equal(deriveTelemetrySuccessPct(0, 0, 0.92), 92);
  assert.equal(deriveTelemetrySuccessPct(0, 0, 88), 88);
});


