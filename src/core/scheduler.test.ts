import test from 'node:test';
import assert from 'node:assert/strict';
import { computeNextCronRun, parseCronExpression, validateProjectJobInput } from './scheduler';

test('parseCronExpression validates 5-field UTC cron syntax and ranges', () => {
  const ok = parseCronExpression('*/15 9-17 * * 1-5');
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.deepEqual([...ok.schedule.minutes], [0, 15, 30, 45]);
    assert.equal(ok.schedule.hours.has(9), true);
    assert.equal(ok.schedule.hours.has(18), false);
    assert.equal(ok.schedule.daysOfWeek.has(1), true);
    assert.equal(ok.schedule.daysOfWeek.has(0), false);
  }

  assert.equal(parseCronExpression('* * * *').ok, false);
  assert.equal(parseCronExpression('65 * * * *').ok, false);
  assert.equal(parseCronExpression('*/0 * * * *').ok, false);
});

test('computeNextCronRun finds exact next UTC occurrence', () => {
  const from = new Date('2026-12-01T10:03:20.000Z');
  const nextFive = computeNextCronRun('*/5 * * * *', from);
  assert.equal(nextFive, '2026-12-01T10:05:00.000Z');

  const nextDaily = computeNextCronRun('30 14 * * *', from);
  assert.equal(nextDaily, '2026-12-01T14:30:00.000Z');

  const nextDayWrap = computeNextCronRun('0 2 * * *', from);
  assert.equal(nextDayWrap, '2026-12-02T02:00:00.000Z');
});

test('validateProjectJobInput validates cron workers and blocks SSRF webhook URLs', () => {
  const cmdJob = validateProjectJobInput({
    name: 'Nightly report',
    cronExpr: '0 0 * * *',
    actionType: 'sandbox_command',
    actionConfig: { command: 'node scripts/report.js' },
  });
  assert.equal(cmdJob.ok, true);

  const httpJob = validateProjectJobInput({
    name: 'Cleanup sweep',
    cronExpr: '*/5 * * * *',
    actionType: 'hosted_http',
    actionConfig: { path: '/api/cron/cleanup', method: 'POST' },
  });
  assert.equal(httpJob.ok, true);

  const ssrfWebhook = validateProjectJobInput({
    name: 'Bad hook',
    cronExpr: '*/5 * * * *',
    actionType: 'external_webhook',
    actionConfig: { url: 'http://169.254.169.254/latest/meta-data', method: 'POST' },
  });
  assert.equal(ssrfWebhook.ok, false);

  const traversalHosted = validateProjectJobInput({
    name: 'Bad path',
    cronExpr: '*/5 * * * *',
    actionType: 'hosted_http',
    actionConfig: { path: '//evil.com/steal', method: 'GET' },
  });
  assert.equal(traversalHosted.ok, false);
});
