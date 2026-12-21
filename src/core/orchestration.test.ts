import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applySurgicalEdit,
  assembleContextManifest,
  autoSelectDreamTeamRoutes,
  buildAssistantChatSystemPrompt,
  buildExecutionDisciplineDirectives,
  buildRepoOutline,
  buildSessionStateCheckpoint,
  classifyTestExecution,
  computeTaskCheckoutRevision,
  computeTaskRecoveryResetStatus,
  deriveChatTitleFromPrompt,
  deriveProjectTitleFromPrompt,
  deriveUniqueProjectName,
  detectChatActionIntent,
  detectIntegrationConflict,
  detectProjectLanguages,
  evaluateBuildToolEnforcement,
  extractAgentInstructions,
  extractSymbolsForFile,
  findBlockedDependentTasks,
  formatNumberedLines,
  getDispatchableTasks,
  invalidateStaleReviews,
  nextCancelStage,
  normalizeExecutionDiscipline,
  parseContextMentions,
  parseTestOutputCounts,
  resolveDisciplineModelSettings,
  resolvePromotedProjectGoal,
  resolveVerificationCommandForFiles,
  searchFileLines,
  threeWayMergeText,
  validateTaskGraph,
} from './orchestration';
import type { MemoryItem, ModelCatalogEntry, ReviewRecord, RoleTemplate, RuntimeProfile, TaskNode } from './types';

function makeTask(overrides: Partial<TaskNode>): TaskNode {
  return {
    id: 't1',
    runId: 'run1',
    title: 'Task 1',
    description: 'Do work',
    acceptanceCriteria: 'Works',
    roleId: 'backend',
    assignedAgentId: 'agent1',
    branchName: 'agent/t1',
    baseRevisionId: 'rev1',
    outputRevisionId: null,
    dependencies: [],
    status: 'proposed',
    leaseOwner: null,
    leaseExpiresAt: null,
    attemptCount: 0,
    idempotencyKey: 'idem-t1',
    contextManifest: null,
    resultSummary: '',
    unresolvedIssues: [],
    ...overrides,
  };
}

test('validateTaskGraph rejects cycles, missing tasks, and unknown agents', () => {
  const validAgents = new Set(['a1', 'a2']);
  const cyclic = [
    makeTask({ id: 't1', title: 'One', assignedAgentId: 'a1', dependencies: ['t2'] }),
    makeTask({ id: 't2', title: 'Two', assignedAgentId: 'a2', dependencies: ['t1'] }),
  ];
  const resCycle = validateTaskGraph(cyclic, validAgents);
  assert.equal(resCycle.valid, false);
  assert.ok(resCycle.errors.some((e) => e.includes('cycle')));

  const missingAgent = [makeTask({ id: 't1', assignedAgentId: 'missing' })];
  const resAgent = validateTaskGraph(missingAgent, validAgents);
  assert.equal(resAgent.valid, false);
});

test('getDispatchableTasks enforces join semantics across all prerequisite tasks', () => {
  const t1 = makeTask({ id: 't1', status: 'accepted' });
  const t2 = makeTask({ id: 't2', status: 'running' });
  const t3Join = makeTask({ id: 't3', status: 'proposed', dependencies: ['t1', 't2'] });
  const t4Ready = makeTask({ id: 't4', status: 'proposed', dependencies: ['t1'] });

  const ready = getDispatchableTasks([t1, t2, t3Join, t4Ready], 5);
  assert.deepEqual(ready.map((t) => t.id), ['t4']);

  const t5Waiting = makeTask({ id: 't5', status: 'waiting_dependency', dependencies: ['t1', 't2'] });
  assert.deepEqual(getDispatchableTasks([t1, t2, t5Waiting], 5), []);

  const t2Done = makeTask({ id: 't2', status: 'integrated' });
  const readyAfterJoin = getDispatchableTasks([t1, t2Done, t3Join, t5Waiting], 5);
  assert.deepEqual(readyAfterJoin.map((t) => t.id), ['t3', 't5']);
});

test('invalidateStaleReviews marks v1 approval stale when task produces v2', () => {
  const reviews: ReviewRecord[] = [
    {
      id: 'revw1',
      runId: 'r1',
      taskId: 't1',
      revisionId: 'rev-v1',
      reviewerAgentId: 'reviewer-1',
      decision: 'approved',
      summary: 'Looks good on v1',
      evidence: [],
      isStale: false,
      createdAt: '2026-11-24T00:00:00Z',
    },
  ];
  const updated = invalidateStaleReviews(reviews, 't1', 'rev-v2');
  assert.equal(updated[0].isStale, true);
});

test('detectIntegrationConflict catches overlapping edits on diverged base revisions', () => {
  const clean = detectIntegrationConflict({
    taskBaseRevisionId: 'rev1',
    activeProjectRevisionId: 'rev2',
    taskChangedPaths: ['src/ui.tsx'],
    interveningChangedPaths: ['server/api.ts'],
  });
  assert.equal(clean.hasConflict, false);

  const conflict = detectIntegrationConflict({
    taskBaseRevisionId: 'rev1',
    activeProjectRevisionId: 'rev2',
    taskChangedPaths: ['src/ui.tsx', 'server/api.ts'],
    interveningChangedPaths: ['server/api.ts'],
  });
  assert.equal(conflict.hasConflict, true);
  assert.deepEqual(conflict.conflictingPaths, ['server/api.ts']);
});

test('classifyTestExecution never reports tests_passed when 0 tests were discovered', () => {
  const zeroExitNoTests = classifyTestExecution({
    exitCode: 0,
    testsDiscovered: 0,
    testsPassed: 0,
    testsFailed: 0,
    timedOut: false,
    command: 'echo ok',
    outputExcerpt: 'ok',
  });
  assert.equal(zeroExitNoTests, 'no_tests_discovered');

  const counts = parseTestOutputCounts('# tests 8\n# pass 8\n# fail 0\n');
  assert.deepEqual(counts, { discovered: 8, passed: 8, failed: 0 });
  assert.equal(
    classifyTestExecution({
      exitCode: 0,
      testsDiscovered: counts.discovered,
      testsPassed: counts.passed,
      testsFailed: counts.failed,
      timedOut: false,
      command: 'npm test',
      outputExcerpt: '',
    }),
    'tests_passed'
  );
});

test('assembleContextManifest respects token budgets and records coverage gaps', () => {
  const mems: MemoryItem[] = [
    {
      id: 'm1',
      workspaceId: 'w1',
      projectId: 'p1',
      runId: null,
      agentId: null,
      scope: 'project_persistent',
      type: 'requirement',
      title: 'Strict Auth',
      content: 'All endpoints must verify bearer token.',
      sourceType: 'user',
      sourceRef: 'setup',
      sourceRevisionId: 'rev1',
      confidence: 1,
      verified: true,
      pinned: true,
      archived: false,
      supersededBy: null,
      tags: [],
      createdBy: 'u1',
      createdAt: '2026-11-24T00:00:00Z',
      updatedAt: '2026-11-24T00:00:00Z',
    },
  ];
  const files = [
    { path: 'small.ts', content: 'export const x = 1;' },
    { path: 'huge.ts', content: 'x'.repeat(10000) },
  ];
  const { manifest, selectedFiles } = assembleContextManifest({
    baseRevisionId: 'rev1',
    files,
    memories: mems,
    tokenBudget: 800,
    memoryTokenBudget: 200,
  });
  assert.deepEqual(selectedFiles.map((f) => f.path), ['small.ts']);
  assert.deepEqual(manifest.retrievedMemoryIds, ['m1']);
  assert.ok(manifest.coverageGaps.some((g) => g.includes('huge.ts')));
});

test('nextCancelStage progresses deterministically through cancellation lifecycle', () => {
  assert.equal(nextCancelStage('none'), 'requested');
  assert.equal(nextCancelStage('requested'), 'stopping_dispatch');
  assert.equal(nextCancelStage('stopping_dispatch'), 'handling_inflight');
  assert.equal(nextCancelStage('handling_inflight'), 'cancelled');
});

test('computeTaskCheckoutRevision advances dependent tasks and conflict rebases to active revision', () => {
  const dependentFresh = makeTask({
    id: 't2',
    baseRevisionId: 'rev-initial',
    dependencies: ['t1'],
    attemptCount: 0,
    status: 'proposed',
  });
  assert.equal(
    computeTaskCheckoutRevision({ task: dependentFresh, activeProjectRevisionId: 'rev-after-t1' }),
    'rev-after-t1'
  );

  const reviewRetry = makeTask({
    id: 't1',
    baseRevisionId: 'rev-t1-draft',
    dependencies: [],
    attemptCount: 1,
    status: 'revision_required',
  });
  assert.equal(
    computeTaskCheckoutRevision({ task: reviewRetry, activeProjectRevisionId: 'rev-main-other', conflictRebase: false }),
    'rev-t1-draft'
  );

  assert.equal(
    computeTaskCheckoutRevision({ task: reviewRetry, activeProjectRevisionId: 'rev-main-other', conflictRebase: true }),
    'rev-main-other'
  );
});

test('detectProjectLanguages identifies polyglot repositories across Node, Python, and C/C++ Make', () => {
  const profiles: RuntimeProfile[] = [
    {
      id: 'node-typescript',
      name: 'Node',
      manifestFiles: ['package.json'],
      extensions: ['.ts', '.js'],
      buildCommand: 'npm run build',
      testCommand: 'npm test',
      startCommand: 'npm start',
      defaultPort: 3000,
      previewType: 'web',
      verificationStatus: 'verified_in_container',
      notes: '',
    },
    {
      id: 'python',
      name: 'Python',
      manifestFiles: ['requirements.txt'],
      extensions: ['.py'],
      buildCommand: 'python3 -m compileall .',
      testCommand: 'python3 -m unittest',
      startCommand: '',
      defaultPort: 8000,
      previewType: 'web',
      verificationStatus: 'verified_in_container',
      notes: '',
    },
    {
      id: 'c-cpp-make',
      name: 'C/C++ Make',
      manifestFiles: ['Makefile'],
      extensions: ['.c', '.cpp'],
      buildCommand: 'make',
      testCommand: 'make test',
      startCommand: './app',
      defaultPort: 0,
      previewType: 'cli',
      verificationStatus: 'verified_in_container',
      notes: '',
    },
    {
      id: 'static-docs',
      name: 'Static',
      manifestFiles: ['README.md'],
      extensions: ['.md'],
      buildCommand: '',
      testCommand: '',
      startCommand: '',
      defaultPort: 8080,
      previewType: 'web',
      verificationStatus: 'verified_in_container',
      notes: '',
    },
  ];

  const polyglot = detectProjectLanguages(
    [
      { path: 'README.md' },
      { path: 'web/package.json' },
      { path: 'worker/engine.py' },
      { path: 'native/Makefile' },
      { path: 'native/fastmath.c' },
    ],
    profiles
  );
  assert.deepEqual(
    polyglot.map((p) => p.id),
    ['node-typescript', 'c-cpp-make', 'python']
  );

  const docsOnly = detectProjectLanguages([{ path: 'README.md' }], profiles);
  assert.deepEqual(docsOnly.map((p) => p.id), ['static-docs']);
});

test('parseTestOutputCounts parses Go, Rust, PHP, Ruby, Maven, .NET, CTest, and TAP outputs', () => {
  assert.deepEqual(
    parseTestOutputCounts('test result: ok. 4 passed; 0 failed; 0 ignored;\ntest result: FAILED. 2 passed; 1 failed; 0 ignored;'),
    { discovered: 7, passed: 6, failed: 1 }
  );
  assert.deepEqual(
    parseTestOutputCounts('=== RUN   TestAdd\n--- PASS: TestAdd (0.00s)\n--- FAIL: TestDiv (0.00s)\nFAIL'),
    { discovered: 2, passed: 1, failed: 1 }
  );
  assert.deepEqual(
    parseTestOutputCounts('[INFO] Tests run: 5, Failures: 1, Errors: 0, Skipped: 0'),
    { discovered: 5, passed: 4, failed: 1 }
  );
  assert.deepEqual(parseTestOutputCounts('OK (9 tests, 18 assertions)'), { discovered: 9, passed: 9, failed: 0 });
  assert.deepEqual(parseTestOutputCounts('10 examples, 2 failures'), { discovered: 10, passed: 8, failed: 2 });
  assert.deepEqual(parseTestOutputCounts('Passed!  - Failed:     0, Passed:     6, Skipped:     0, Total:     6'), {
    discovered: 6,
    passed: 6,
    failed: 0,
  });
  assert.deepEqual(parseTestOutputCounts('100% tests passed, 0 tests failed out of 4'), {
    discovered: 4,
    passed: 4,
    failed: 0,
  });
  assert.deepEqual(parseTestOutputCounts('1..3\nok 1 - add works\nok 2 - mul works\nnot ok 3 - edge case\n'), {
    discovered: 3,
    passed: 2,
    failed: 1,
  });
});

test('applySurgicalEdit enforces exact unique matches unless replaceAll is set', () => {
  const src = 'const a = 1;\nconst b = 2;\nconst a2 = 1;\n';
  const missing = applySurgicalEdit(src, 'const z = 9;', 'const z = 10;');
  assert.equal(missing.ok, false);

  const ambig = applySurgicalEdit(src, '= 1;', '= 99;');
  assert.equal(ambig.ok, false);

  const unique = applySurgicalEdit(src, 'const b = 2;', 'const b = 42;');
  assert.equal(unique.ok, true);
  if (unique.ok) {
    assert.ok(unique.content.includes('const b = 42;'));
    assert.equal(unique.replacements, 1);
  }

  const all = applySurgicalEdit(src, '= 1;', '= 99;', true);
  assert.equal(all.ok, true);
  if (all.ok) {
    assert.equal(all.replacements, 2);
  }
});

test('threeWayMergeText merges non-overlapping edits cleanly and flags overlapping conflicts', () => {
  const base = 'line 1\nline 2\nline 3\nline 4\nline 5';
  const ours = 'line 1 edited\nline 2\nline 3\nline 4\nline 5';
  const theirs = 'line 1\nline 2\nline 3\nline 4\nline 5 edited';

  const cleanMerge = threeWayMergeText(base, ours, theirs);
  assert.equal(cleanMerge.ok, true);
  if (cleanMerge.ok) {
    assert.equal(cleanMerge.merged, 'line 1 edited\nline 2\nline 3\nline 4\nline 5 edited');
  }

  const conflictingTheirs = 'line 1 other edit\nline 2\nline 3\nline 4\nline 5';
  const conflictRes = threeWayMergeText(base, ours, conflictingTheirs);
  assert.equal(conflictRes.ok, false);
});

test('formatNumberedLines, searchFileLines, buildRepoOutline, and extractAgentInstructions work accurately', () => {
  const code = 'export function greet(name: string) {\n  return `hi ${name}`;\n}\n\nexport class AppService {}\n';
  const numbered = formatNumberedLines(code, 2, 2);
  assert.equal(numbered.totalLines, 6);
  assert.equal(numbered.startLine, 2);
  assert.equal(numbered.endLine, 3);
  assert.ok(numbered.text.includes('2|   return'));

  const hits = searchFileLines([{ path: 'src/app.ts', content: code }], 'AppService');
  assert.deepEqual(hits, [{ path: 'src/app.ts', line: 5, text: 'export class AppService {}' }]);

  const outline = buildRepoOutline([
    {
      path: 'src/app.tsx',
      content: [
        '/* function ignoredInComment() {} */',
        '// class IgnoredLineComment {}',
        'export interface UserDto { id: string }',
        'export type Role = "admin" | "member";',
        'export const VERSION = 1;',
        'export function greet(name: string) {',
        '  function localHelper() { return name; }',
        '  return localHelper();',
        '}',
        'export class AppService {}',
        'app.get("/api/health", () => {});',
      ].join('\n'),
    },
  ]);
  assert.deepEqual(outline[0].symbols, ['UserDto', 'Role', 'VERSION', 'greet', 'AppService', 'GET /api/health']);

  const instr = extractAgentInstructions(
    [{ path: 'AGENTS.md', content: 'Always write node:test coverage.' }],
    'Use strict TypeScript.'
  );
  assert.ok(instr.includes('Use strict TypeScript.'));
  assert.ok(instr.includes('Always write node:test coverage.'));
});

test('autoSelectDreamTeamRoutes assigns diverse providers across builder and adversarial reviewer', () => {
  const models: ModelCatalogEntry[] = [
    {
      routeId: 'c1:claude-sonnet-4-5',
      connectionId: 'c1',
      connectionLabel: 'Anthropic Key',
      providerId: 'anthropic',
      providerModelId: 'claude-sonnet-4-5',
      displayName: 'Claude Sonnet 4.5',
      developer: 'anthropic',
      description: '',
      contextLength: 200000,
      inputPricePerM: '3',
      outputPricePerM: '15',
      pricingCategory: 'paid',
      additionalFees: {},
      capabilities: { tools: true, structuredOutput: true, reasoning: true, vision: true, streaming: true },
      observedLatencyMs: 600,
      available: true,
      fetchedAt: '',
    },
    {
      routeId: 'c2:gemini-4-hydrogen',
      connectionId: 'c2',
      connectionLabel: 'Gemini Key',
      providerId: 'gemini',
      providerModelId: 'gemini-4-hydrogen',
      displayName: 'Gemini 4 Hydrogen',
      developer: 'Google',
      description: '',
      contextLength: 1000000,
      inputPricePerM: null,
      outputPricePerM: null,
      pricingCategory: 'unknown',
      additionalFees: {},
      capabilities: { tools: true, structuredOutput: true, reasoning: true, vision: true, streaming: true },
      observedLatencyMs: 500,
      available: true,
      fetchedAt: '',
    },
  ];
  const roles: RoleTemplate[] = [
    { id: 'coordinator', name: 'Coordinator', description: '', defaultTools: ['list_files'], requiredCapabilities: ['structuredOutput'], defaultPrompt: '' },
    { id: 'fullstack', name: 'Full-Stack', description: '', defaultTools: ['edit_file'], requiredCapabilities: ['tools'], defaultPrompt: '' },
    { id: 'backend', name: 'Backend', description: '', defaultTools: ['edit_file'], requiredCapabilities: ['tools'], defaultPrompt: '' },
    { id: 'review', name: 'Reviewer', description: '', defaultTools: ['read_file'], requiredCapabilities: ['structuredOutput'], defaultPrompt: '' },
  ];
  const team = autoSelectDreamTeamRoutes({
    models,
    roles,
    weights: {
      planning: { label: 'Planning', description: '', weights: { reasoning: 30, context128k: 25, structuredOutput: 30 } },
      coding: { label: 'Coding', description: '', weights: { tools: 35, structuredOutput: 20, lowLatency: 15 } },
      reviewing: { label: 'Reviewing', description: '', weights: { structuredOutput: 35, reasoning: 20 } },
    },
    crossModelAdversarial: true,
  });

  assert.equal(team.length, 4);
  const builder = team.find((a) => a.roleIds.includes('fullstack'))!;
  const reviewer = team.find((a) => a.roleIds.includes('review'))!;
  assert.notEqual(builder.providerId, reviewer.providerId);
});

test('extractSymbolsForFile extracts line-numbered symbols across Python, Go, Rust, and SQL', () => {
  const pySyms = extractSymbolsForFile(
    'app.py',
    '@app.get("/health")\nasync def health():\n    return {"ok": True}\nclass AuthService:\n    def verify(self):\n        pass\n'
  );
  assert.ok(pySyms.some((s) => s.includes('GET /health@L1')));
  assert.ok(pySyms.some((s) => s.includes('class AuthService@L4')));
  assert.ok(pySyms.some((s) => s.includes('.verify@L5')));

  const goSyms = extractSymbolsForFile('repo.go', 'type Repo struct {}\nfunc (r *Repo) Load() {}\nfunc Init() {}\n');
  assert.ok(goSyms.some((s) => s.includes('struct Repo@L1')));
  assert.ok(goSyms.some((s) => s.includes('Repo.Load@L2')));

  const rsSyms = extractSymbolsForFile('lib.rs', 'pub struct Engine {}\npub async fn start_engine() {}\n');
  assert.ok(rsSyms.some((s) => s.includes('struct Engine@L1')));
  assert.ok(rsSyms.some((s) => s.includes('fn start_engine@L2')));

  const sqlSyms = extractSymbolsForFile('schema.sql', 'CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY);');
  assert.ok(sqlSyms.some((s) => s.includes('TABLE users@L1')));
});

test('parseContextMentions parses slash commands, @file, @symbol, @memory, and @web cleanly', () => {
  const parsed = parseContextMentions('/plan Review @src/App.tsx @symbol:verifyToken @memory:"Auth Spec" @web please');
  assert.equal(parsed.slashCommand, 'plan');
  assert.deepEqual(parsed.filePaths, ['src/App.tsx']);
  assert.deepEqual(parsed.symbolNames, ['verifyToken']);
  assert.deepEqual(parsed.memoryQueries, ['Auth Spec']);
  assert.equal(parsed.includeWebHint, true);
});

test('buildSessionStateCheckpoint preserves files, failing command excerpts, and open issues before compaction', () => {
  const ckpt = buildSessionStateCheckpoint({
    runId: 'run_abc',
    modifiedFiles: ['src/App.tsx', 'server.ts'],
    commands: [
      { command: 'npm test', status: 'tests_failed', outputExcerpt: 'AssertionError: expected 200 got 500' },
      { command: 'npm run lint', status: 'tests_passed', outputExcerpt: '0 errors' },
    ],
    tasks: [
      { title: 'Fix API', status: 'revision_required', unresolvedIssues: ['Handle missing token'] },
      { title: 'Add UI', status: 'integrated' },
    ],
    decisions: ['Use parameterized SQL queries'],
  });
  assert.equal(ckpt.runId, 'run_abc');
  assert.ok(ckpt.summaryMarkdown.includes('src/App.tsx'));
  assert.ok(ckpt.summaryMarkdown.includes('AssertionError: expected 200 got 500'));
  assert.ok(ckpt.summaryMarkdown.includes('Handle missing token'));
  assert.ok(ckpt.summaryMarkdown.includes('Use parameterized SQL queries'));
});

test('deriveChatTitleFromPrompt, deriveProjectTitleFromPrompt, and deriveUniqueProjectName produce clean titles without collisions', () => {
  assert.equal(deriveChatTitleFromPrompt('hi'), 'hi');
  assert.equal(deriveChatTitleFromPrompt('/plan @src/App.tsx How does auth work?'), 'How does auth work?');
  assert.equal(
    deriveProjectTitleFromPrompt('Please build me an inventory API and dashboard with SQLite'),
    'Inventory API and Dashboard'
  );
  assert.equal(deriveProjectTitleFromPrompt('   '), 'Workspace Project');

  assert.equal(deriveUniqueProjectName('Team Ops Portal', ['Other App']), 'Team Ops Portal');
  assert.equal(deriveUniqueProjectName('Team Ops Portal', ['Team Ops Portal']), 'Team Ops Portal 2');
  assert.equal(
    deriveUniqueProjectName('Team Ops Portal', ['team ops portal', 'Team Ops Portal 2']),
    'Team Ops Portal 3'
  );
});

test('findBlockedDependentTasks propagates direct and transitive dependency failures while ignoring satisfied deps', () => {
  const tasks: TaskNode[] = [
    makeTask({ id: 't1', title: 'Setup DB', status: 'failed' }),
    makeTask({ id: 't2', title: 'Healthy Base', status: 'integrated' }),
    makeTask({ id: 't3', title: 'Build API', status: 'proposed', dependencies: ['t1', 't2'] }),
    makeTask({ id: 't4', title: 'Build UI', status: 'ready', dependencies: ['t3'] }),
    makeTask({ id: 't5', title: 'Docs', status: 'proposed', dependencies: ['t2'] }),
    makeTask({ id: 't6', title: 'Orphan', status: 'proposed', dependencies: ['missing_task'] }),
  ];

  const blocked = findBlockedDependentTasks(tasks);
  assert.deepEqual(
    blocked.map((b) => ({ taskId: b.taskId, blockingTaskId: b.blockingTaskId })),
    [
      { taskId: 't3', blockingTaskId: 't1' },
      { taskId: 't4', blockingTaskId: 't1' },
      { taskId: 't6', blockingTaskId: 'missing_task' },
    ]
  );
});

test('resolveVerificationCommandForFiles avoids npm placeholder errors, handles build fallback, Python compileall, and Makefile', () => {
  const nodeProfile = { id: 'node-typescript', testCommand: 'npm test', buildCommand: 'npm run build' };
  const pyProfile = { id: 'python', testCommand: 'python3 -m unittest discover', buildCommand: 'python3 -m compileall .' };
  const cProfile = { id: 'c-cpp-make', testCommand: 'make test', buildCommand: 'make' };

  // npm init placeholder test without build script -> skip
  const placeholderOnly = resolveVerificationCommandForFiles({
    profile: nodeProfile,
    dir: '.',
    files: [{ path: 'package.json', content: JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }) }],
  });
  assert.equal(placeholderOnly.kind, 'skip');
  assert.equal(placeholderOnly.command, null);

  // placeholder test + valid build + deps without node_modules -> install && npm run build
  const buildFallback = resolveVerificationCommandForFiles({
    profile: nodeProfile,
    dir: 'web',
    files: [
      {
        path: 'web/package.json',
        content: JSON.stringify({
          scripts: { test: 'echo "Error: no test specified" && exit 1', build: 'vite build' },
          dependencies: { react: '^19.0.0' },
        }),
      },
    ],
    hasNodeModules: false,
  });
  assert.equal(buildFallback.kind, 'build');
  assert.equal(buildFallback.command, 'npm install --no-audit --no-fund && npm run build');

  // real node test script + node_modules present -> npm test
  const realNodeTest = resolveVerificationCommandForFiles({
    profile: nodeProfile,
    dir: '.',
    files: [
      {
        path: 'package.json',
        content: JSON.stringify({
          scripts: { test: 'node --test' },
          devDependencies: { tsx: '^4.0.0' },
        }),
      },
    ],
    hasNodeModules: true,
  });
  assert.equal(realNodeTest.kind, 'tests');
  assert.equal(realNodeTest.command, 'npm test');

  // Python app without tests -> compileall; with test_*.py -> unittest discover
  const pyNoTests = resolveVerificationCommandForFiles({
    profile: pyProfile,
    dir: '.',
    files: [{ path: 'app.py', content: 'print("hello")' }],
  });
  assert.equal(pyNoTests.kind, 'build');
  assert.equal(pyNoTests.command, 'python3 -m compileall .');

  const pyWithTests = resolveVerificationCommandForFiles({
    profile: pyProfile,
    dir: '.',
    files: [{ path: 'app.py', content: 'x = 1' }, { path: 'tests/test_app.py', content: 'import unittest' }],
  });
  assert.equal(pyWithTests.kind, 'tests');
  assert.equal(pyWithTests.command, 'python3 -m unittest discover');

  // Makefile without vs with test target
  const cNoTestTarget = resolveVerificationCommandForFiles({
    profile: cProfile,
    dir: '.',
    files: [{ path: 'Makefile', content: 'all:\n\tgcc main.c -o app\n' }],
  });
  assert.equal(cNoTestTarget.kind, 'build');
  assert.equal(cNoTestTarget.command, 'make');

  const cWithTestTarget = resolveVerificationCommandForFiles({
    profile: cProfile,
    dir: '.',
    files: [{ path: 'Makefile', content: 'all:\n\tgcc main.c -o app\ntest:\n\t./app\n' }],
  });
  assert.equal(cWithTestTarget.kind, 'tests');
  assert.equal(cWithTestTarget.command, 'make test');
});

test('execution discipline normalization, model settings, directives, and recovery reset statuses work cleanly', () => {
  assert.equal(normalizeExecutionDiscipline('strict_adhesion'), 'strict_adhesion');
  assert.equal(normalizeExecutionDiscipline('ai_reasoning'), 'ai_reasoning');
  assert.equal(normalizeExecutionDiscipline('both'), 'both');
  assert.equal(normalizeExecutionDiscipline('invalid_value'), 'both');

  assert.deepEqual(resolveDisciplineModelSettings('strict_adhesion', 'gemini-3.1-flash-lite'), {
    temperature: 0.1,
    geminiThinkingBudget: 0,
  });
  assert.deepEqual(resolveDisciplineModelSettings('ai_reasoning', 'gemini-4-hydrogen'), {
    temperature: 0.4,
    geminiThinkingBudget: 4096,
  });
  assert.deepEqual(resolveDisciplineModelSettings('both', 'gpt-5'), {
    temperature: 0.2,
    geminiThinkingBudget: null,
  });

  assert.ok(buildExecutionDisciplineDirectives('strict_adhesion', 'worker').includes('STRICT PROMPT ADHESION'));
  assert.ok(buildExecutionDisciplineDirectives('ai_reasoning', 'coordinator').includes('DEEP AI REASONING'));
  assert.ok(buildExecutionDisciplineDirectives('both', 'reviewer').includes('BOTH'));

  assert.equal(computeTaskRecoveryResetStatus('integrated'), null);
  assert.equal(computeTaskRecoveryResetStatus('integrated', true), null);
  assert.equal(computeTaskRecoveryResetStatus('accepted'), null);
  assert.equal(computeTaskRecoveryResetStatus('ready'), null);
  assert.equal(computeTaskRecoveryResetStatus('ready', true), 'waiting_dependency');
  assert.equal(computeTaskRecoveryResetStatus('failed'), 'ready');
  assert.equal(computeTaskRecoveryResetStatus('failed', false), 'ready');
  assert.equal(computeTaskRecoveryResetStatus('failed', true), 'waiting_dependency');
  assert.equal(computeTaskRecoveryResetStatus('waiting_dependency', true), 'waiting_dependency');
  assert.equal(computeTaskRecoveryResetStatus('waiting_dependency', false), 'ready');
  assert.equal(computeTaskRecoveryResetStatus('cancelled'), 'ready');
  assert.equal(computeTaskRecoveryResetStatus('revision_required'), 'ready');
  assert.equal(computeTaskRecoveryResetStatus('running'), 'ready');
});

test('detectChatActionIntent routes build/project commands to build while keeping questions and snippets in chat', () => {
  // Questions & snippets stay in chat
  assert.equal(detectChatActionIntent('Who are you?', { hasHistory: false }), 'chat');
  assert.equal(detectChatActionIntent('What is pho', { hasHistory: true }), 'chat');
  assert.equal(detectChatActionIntent('What is python and write me a script', { hasHistory: false }), 'chat');
  assert.equal(detectChatActionIntent('How do you build a PHP task manager?', { hasHistory: false }), 'chat');
  assert.equal(detectChatActionIntent('Write me a quick regex function for email validation', { hasHistory: false }), 'chat');
  assert.equal(detectChatActionIntent('Build a task manager example only in chat without creating a project', { hasHistory: false }), 'chat');

  // Explicit project-promotion commands promote to build
  assert.equal(detectChatActionIntent('make it a project', { hasHistory: true }), 'promote_to_build');
  assert.equal(detectChatActionIntent('make it a project', { hasHistory: false }), 'promote_to_build');
  assert.equal(detectChatActionIntent('turn this into a project', { hasHistory: true }), 'promote_to_build');
  assert.equal(detectChatActionIntent('Can you create a project from this?', { hasHistory: true }), 'promote_to_build');
  assert.equal(detectChatActionIntent('build it', { hasHistory: true }), 'promote_to_build');
  assert.equal(detectChatActionIntent('yes build this now', { hasHistory: true }), 'promote_to_build');

  // Imperative & polite app-building prompts auto-route to direct_build on Home (or promote_to_build inside a project)
  assert.equal(detectChatActionIntent('Build me a PHP task manager app with JSON storage', { hasHistory: false }), 'direct_build');
  assert.equal(detectChatActionIntent('Can you build me a PHP task manager app?', { hasHistory: false }), 'direct_build');
  assert.equal(detectChatActionIntent('Create a church website with events and sermons', { hasHistory: false }), 'direct_build');
  assert.equal(detectChatActionIntent('Build me a PHP task manager app', { hasHistory: true, inProject: true }), 'promote_to_build');
});

test('buildAssistantChatSystemPrompt enforces Universal Agent Bridge identity and read-only chat honesty', () => {
  const homePrompt = buildAssistantChatSystemPrompt({ activeModelId: 'baidu/ernie-5.5-flash-preview:free' });
  assert.ok(homePrompt.includes('Universal Agent Bridge'));
  assert.ok(homePrompt.includes('NEVER introduce yourself as an underlying vendor model'));
  assert.ok(homePrompt.includes('CANNOT create projects, write files to the workspace'));

  const projPrompt = buildAssistantChatSystemPrompt({
    projectContext: { name: 'Church App', goal: 'Build responsive site' },
  });
  assert.ok(projPrompt.includes('Church App'));
  assert.ok(projPrompt.includes('Build responsive site'));

  const resolvedGoal = resolvePromotedProjectGoal(
    'make it a project',
    [
      { role: 'user', content: 'Who are you?' },
      { role: 'assistant', content: 'I am Universal Agent Bridge.' },
      { role: 'user', content: 'Build me a PHP task manager app with JSON persistence' },
      { role: 'assistant', content: 'Here is a preview...' },
    ],
    'Who are you?'
  );
  assert.equal(resolvedGoal, 'Build me a PHP task manager app with JSON persistence');
});

test('evaluateBuildToolEnforcement nudges and fails zero-tool prose exits in build mode while allowing plan mode', () => {
  assert.equal(
    evaluateBuildToolEnforcement({
      mode: 'plan',
      toolCallsCount: 0,
      fileMutationsInAttempt: 0,
      proseNudgesUsed: 0,
      isLastTurn: false,
    }).action,
    'allow_finish'
  );

  const firstNudge = evaluateBuildToolEnforcement({
    mode: 'build',
    toolCallsCount: 0,
    fileMutationsInAttempt: 0,
    proseNudgesUsed: 0,
    isLastTurn: false,
  });
  assert.equal(firstNudge.action, 'nudge');

  const exhaustedFail = evaluateBuildToolEnforcement({
    mode: 'build',
    toolCallsCount: 0,
    fileMutationsInAttempt: 0,
    proseNudgesUsed: 2,
    isLastTurn: false,
  });
  assert.equal(exhaustedFail.action, 'fail');

  const mutatedNudge = evaluateBuildToolEnforcement({
    mode: 'build',
    toolCallsCount: 0,
    fileMutationsInAttempt: 2,
    proseNudgesUsed: 0,
    isLastTurn: false,
  });
  assert.equal(mutatedNudge.action, 'nudge');

  const mutatedLastTurn = evaluateBuildToolEnforcement({
    mode: 'build',
    toolCallsCount: 0,
    fileMutationsInAttempt: 2,
    proseNudgesUsed: 2,
    isLastTurn: true,
  });
  assert.equal(mutatedLastTurn.action, 'allow_finish');
});



