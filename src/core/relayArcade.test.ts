import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyRunTaskState,
  createArcadeState,
  formatElapsedDuration,
  stepArcadeState,
} from './relayArcade';

test('formatElapsedDuration formats seconds, minutes, and hours cleanly', () => {
  const start = '2026-12-18T10:00:00.000Z';
  assert.equal(formatElapsedDuration(start, '2026-12-18T10:00:42.000Z'), '42s');
  assert.equal(formatElapsedDuration(start, '2026-12-18T10:07:04.000Z'), '7m 4s');
  assert.equal(formatElapsedDuration(start, '2026-12-18T10:03:00.000Z'), '3m');
  assert.equal(formatElapsedDuration(start, '2026-12-18T11:15:00.000Z'), '1h 15m');
  assert.equal(formatElapsedDuration('invalid', '2026-12-18T11:15:00.000Z'), '');
});

test('classifyRunTaskState maps backend statuses to done, active, pending, or failed', () => {
  assert.equal(classifyRunTaskState('accepted'), 'done');
  assert.equal(classifyRunTaskState('integrated'), 'done');
  assert.equal(classifyRunTaskState('running'), 'active');
  assert.equal(classifyRunTaskState('assigned'), 'active');
  assert.equal(classifyRunTaskState('failed'), 'failed');
  assert.equal(classifyRunTaskState('cancelled'), 'failed');
  assert.equal(classifyRunTaskState('queued'), 'pending');
  assert.equal(classifyRunTaskState(undefined), 'pending');
});

test('stepArcadeState moves paddle within bounds, increments score on player hit, and ends after max misses', () => {
  const initial = createArcadeState(400, 128, 12);
  assert.equal(initial.status, 'playing');
  assert.equal(initial.snow.length, 12);

  // Clamp paddle inside horizontal bounds
  const clampedRight = stepArcadeState(initial, { dt: 0.016, targetPlayerX: 9999 });
  assert.ok(clampedRight.playerX < 400);

  // Bounce off bottom player paddle increments score and rally
  const readyHit = {
    ...initial,
    playerX: 200,
    ballX: 200,
    ballY: initial.height - 19,
    ballVx: 40,
    ballVy: 180,
  };
  const afterHit = stepArcadeState(readyHit, { dt: 0.016, targetPlayerX: 200 });
  assert.equal(afterHit.score, 1);
  assert.equal(afterHit.rally, 1);
  assert.ok(afterHit.ballVy < 0);

  // Missing the ball 3 times triggers gameover
  let state = {
    ...initial,
    playerX: 40,
    ballX: 350,
    ballY: initial.height + 10,
    ballVy: 150,
    missed: 2,
  };
  state = stepArcadeState(state, { dt: 0.016 });
  assert.equal(state.missed, 3);
  assert.equal(state.status, 'gameover');
});
