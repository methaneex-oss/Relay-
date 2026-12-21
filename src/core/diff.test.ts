import test from 'node:test';
import assert from 'node:assert/strict';
import { applyHunkDecision, computeUnifiedHunks } from './diff';

test('computeUnifiedHunks separates distant edits and applyHunkDecision accepts or rejects selectively', () => {
  const before = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n');
  const afterLines = before.split('\n');
  afterLines[1] = 'line 2 UPDATED_TOP';
  afterLines[17] = 'line 18 UPDATED_BOTTOM';
  const after = afterLines.join('\n');

  const hunks = computeUnifiedHunks(before, after, 2);
  assert.equal(hunks.length, 2);
  assert.equal(hunks[0].id, 'hunk_0');
  assert.equal(hunks[1].id, 'hunk_1');
  assert.ok(hunks[0].lines.some((l) => l.type === 'del' && l.text === 'line 2'));
  assert.ok(hunks[0].lines.some((l) => l.type === 'add' && l.text === 'line 2 UPDATED_TOP'));

  // Reject only hunk_0 from currentText = after -> leaves hunk_1 accepted!
  const rejFirst = applyHunkDecision({
    currentText: after,
    before,
    after,
    hunkId: 'hunk_0',
    decision: 'reject',
  });
  assert.equal(rejFirst.ok, true);
  if (rejFirst.ok) {
    assert.ok(rejFirst.updatedText.includes('line 2\n'));
    assert.ok(!rejFirst.updatedText.includes('UPDATED_TOP'));
    assert.ok(rejFirst.updatedText.includes('line 18 UPDATED_BOTTOM'));
  }

  // Accept only hunk_1 onto currentText = before -> leaves top untouched!
  const accSecond = applyHunkDecision({
    currentText: before,
    before,
    after,
    hunkId: 'hunk_1',
    decision: 'accept',
  });
  assert.equal(accSecond.ok, true);
  if (accSecond.ok) {
    assert.ok(accSecond.updatedText.includes('line 2\n'));
    assert.ok(accSecond.updatedText.includes('line 18 UPDATED_BOTTOM'));
  }
});

test('applyHunkDecision handles multi-line insertions shifting line offsets cleanly', () => {
  const before = ['a1', 'a2', 'a3', 'b1', 'b2', 'b3', 'b4', 'b5', 'c1', 'c2'].join('\n');
  const after = ['a1', 'a2_inserted_1', 'a2_inserted_2', 'a2', 'a3', 'b1', 'b2', 'b3', 'b4', 'b5', 'c1', 'c2_new'].join('\n');

  const hunks = computeUnifiedHunks(before, after, 1);
  assert.equal(hunks.length, 2);

  // Accept hunk_0 first, then accept hunk_1 (shifted +2 lines!)
  const step1 = applyHunkDecision({ currentText: before, before, after, hunkId: 'hunk_0', decision: 'accept' });
  assert.equal(step1.ok, true);
  if (step1.ok) {
    const step2 = applyHunkDecision({ currentText: step1.updatedText, before, after, hunkId: 'hunk_1', decision: 'accept' });
    assert.equal(step2.ok, true);
    if (step2.ok) {
      assert.equal(step2.updatedText, after);
    }
  }
});
