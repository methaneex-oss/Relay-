import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildNodeTurnContext,
  canAddFlowEdge,
  clampCanvasZoom,
  computeEdgeBezierPath,
  computeFitViewport,
  isValidGitCommitSha,
  normalizeViewport,
  renderFlowPromptTemplate,
  screenToWorldPoint,
  shouldTriggerDownstreamFlow,
  validateCanvasScheduleInput,
} from './canvasFlow';

test('clampCanvasZoom and normalizeViewport bound camera values safely', () => {
  assert.equal(clampCanvasZoom(0.1), 0.35);
  assert.equal(clampCanvasZoom(4), 1.8);
  assert.equal(clampCanvasZoom(Number.NaN), 1);
  assert.deepEqual(normalizeViewport({ x: 999999, y: -50, zoom: 1.25 }), {
    x: 20000,
    y: -50,
    zoom: 1.25,
  });
});

test('screenToWorldPoint reverses viewport pan and zoom', () => {
  const pt = screenToWorldPoint(400, 275, { x: 100, y: 50, zoom: 1.5 });
  assert.deepEqual(pt, { x: 200, y: 150 });
});

test('computeFitViewport centers node cluster inside viewport', () => {
  const vp = computeFitViewport(
    [
      { posX: 0, posY: 0, width: 340, height: 270 },
      { posX: 500, posY: 120, width: 340, height: 270 },
    ],
    1200,
    700
  );
  assert.ok(vp.zoom >= 0.35 && vp.zoom <= 1.05);
  assert.ok(Number.isFinite(vp.x) && Number.isFinite(vp.y));
});

test('computeEdgeBezierPath handles forward and backward node positions', () => {
  const forward = computeEdgeBezierPath(
    { posX: 0, posY: 0, width: 340, height: 270 },
    { posX: 460, posY: 80, width: 340, height: 270 }
  );
  assert.equal(forward.startX, 340);
  assert.equal(forward.endX, 460);
  assert.ok(forward.d.startsWith('M 340 '));

  const reverse = computeEdgeBezierPath(
    { posX: 500, posY: 0, width: 340, height: 270 },
    { posX: 0, posY: 80, width: 340, height: 270 }
  );
  assert.equal(reverse.startX, 500);
  assert.equal(reverse.endX, 340);
});

test('renderFlowPromptTemplate substitutes placeholders literally without eval', () => {
  const rendered = renderFlowPromptTemplate('From {{source}} ({{branch}})\nFiles: {{files}}\n{{output}}', {
    sourceTitle: 'Claude Architect',
    branchName: 'agent/claude-arch',
    changedFiles: ['src/auth.ts'],
    outputText: 'Added validation ${{1+1}}',
  });
  assert.match(rendered, /From Claude Architect \(agent\/claude-arch\)/);
  assert.match(rendered, /Files: src\/auth\.ts/);
  assert.ok(rendered.includes('Added validation ${{1+1}}'));
});

test('canAddFlowEdge rejects self-loops and duplicates', () => {
  assert.equal(canAddFlowEdge([], 'a', 'a').ok, false);
  assert.equal(canAddFlowEdge([{ sourceNodeId: 'a', targetNodeId: 'b' }], 'a', 'b').ok, false);
  assert.equal(canAddFlowEdge([{ sourceNodeId: 'a', targetNodeId: 'b' }], 'b', 'c').ok, true);
});

test('shouldTriggerDownstreamFlow enforces max recursion depth', () => {
  assert.equal(shouldTriggerDownstreamFlow(0), true);
  assert.equal(shouldTriggerDownstreamFlow(5), true);
  assert.equal(shouldTriggerDownstreamFlow(6), false);
});

test('buildNodeTurnContext skips reverted turns and preserves memory', () => {
  const ctx = buildNodeTurnContext({
    boardMemory: 'Always run tests.',
    nodeNotes: 'Act as reviewer.',
    previousTurns: [
      { turnIndex: 1, prompt: 'Old task', outputText: 'Reverted output', changedFiles: [], status: 'reverted' },
      { turnIndex: 2, prompt: 'Check API', outputText: 'Found 1 bug', changedFiles: ['server.ts'], status: 'completed' },
    ],
  });
  assert.match(ctx, /Always run tests\./);
  assert.match(ctx, /Act as reviewer\./);
  assert.match(ctx, /Found 1 bug/);
  assert.doesNotMatch(ctx, /Reverted output/);
});

test('validateCanvasScheduleInput validates once and recurring schedules', () => {
  const now = new Date('2026-12-20T00:00:00.000Z');
  const onceOk = validateCanvasScheduleInput({
    mode: 'once',
    prompt: 'Run nightly check',
    runAt: '2026-12-20T02:00:00.000Z',
    now,
  });
  assert.equal(onceOk.ok, true);

  const oncePast = validateCanvasScheduleInput({
    mode: 'once',
    prompt: 'Past check',
    runAt: '2026-12-19T00:00:00.000Z',
    now,
  });
  assert.equal(oncePast.ok, false);

  const cronOk = validateCanvasScheduleInput({
    mode: 'recurring',
    prompt: 'Daily review',
    cronExpr: '0 9 * * *',
    now,
  });
  assert.equal(cronOk.ok, true);
  if (cronOk.ok) {
    assert.equal(cronOk.nextRunAt, '2026-12-20T09:00:00.000Z');
  }
});

test('isValidGitCommitSha only accepts 40-char hex SHAs', () => {
  assert.equal(isValidGitCommitSha('a'.repeat(40)), true);
  assert.equal(isValidGitCommitSha('HEAD~1; rm -rf /'), false);
  assert.equal(isValidGitCommitSha('abc123'), false);
});
