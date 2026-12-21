import test from 'node:test';
import assert from 'node:assert/strict';
import { computeUnifiedHunks } from './diff';
import {
  buildSplitDiffRows,
  closeOpenFileTab,
  filterCommandPaletteItems,
  formatTerminalOutputForChat,
  resolveMobileSurfaceForHub,
  upsertOpenFileTab,
  type CommandPaletteEntry,
} from './workbench';

test('resolveMobileSurfaceForHub maps every hub cleanly without collapsing publish/activity to backend', () => {
  assert.equal(resolveMobileSurfaceForHub('preview'), 'preview');
  assert.equal(resolveMobileSurfaceForHub('code'), 'code');
  assert.equal(resolveMobileSurfaceForHub('backend'), 'backend');
  assert.equal(resolveMobileSurfaceForHub('publish'), 'publish');
  assert.equal(resolveMobileSurfaceForHub('activity'), 'activity');
});

test('buildSplitDiffRows pairs deletions and additions side by side with empty padding when asymmetric', () => {
  const before = ['const a = 1;', 'const b = 2;', 'const c = 3;'].join('\n');
  const after = ['const a = 1;', 'const b = 20;', 'const b2 = 21;', 'const c = 3;'].join('\n');
  const hunks = computeUnifiedHunks(before, after, 1);
  assert.equal(hunks.length, 1);

  const rows = buildSplitDiffRows(hunks[0]);
  assert.equal(rows[0].leftType, 'context');
  assert.equal(rows[0].rightType, 'context');
  assert.equal(rows[1].leftType, 'del');
  assert.equal(rows[1].leftText, 'const b = 2;');
  assert.equal(rows[1].rightType, 'add');
  assert.equal(rows[1].rightText, 'const b = 20;');
  assert.equal(rows[2].leftType, 'empty');
  assert.equal(rows[2].rightType, 'add');
  assert.equal(rows[2].rightText, 'const b2 = 21;');
  assert.equal(rows[3].leftType, 'context');
});

test('upsertOpenFileTab deduplicates and bounds open editor tabs', () => {
  let tabs = ['index.html', 'src/App.tsx'];
  tabs = upsertOpenFileTab(tabs, 'index.html', 3);
  assert.deepEqual(tabs, ['src/App.tsx', 'index.html']);

  tabs = upsertOpenFileTab(tabs, 'src/a.ts', 3);
  tabs = upsertOpenFileTab(tabs, 'src/b.ts', 3);
  assert.deepEqual(tabs, ['index.html', 'src/a.ts', 'src/b.ts']);
});

test('closeOpenFileTab falls back cleanly when active tab closes', () => {
  const closedActive = closeOpenFileTab(['a.ts', 'b.ts', 'c.ts'], 'b.ts', 'b.ts');
  assert.deepEqual(closedActive.tabs, ['a.ts', 'c.ts']);
  assert.equal(closedActive.nextActive, 'a.ts');

  const closedInactive = closeOpenFileTab(['a.ts', 'b.ts'], 'a.ts', 'b.ts');
  assert.deepEqual(closedInactive.tabs, ['b.ts']);
  assert.equal(closedInactive.nextActive, 'b.ts');

  const closedLast = closeOpenFileTab(['a.ts'], 'a.ts', 'a.ts');
  assert.deepEqual(closedLast.tabs, []);
  assert.equal(closedLast.nextActive, '');
});

test('filterCommandPaletteItems prioritizes prefix title matches before subtitle/keyword matches', () => {
  const items: CommandPaletteEntry[] = [
    { id: '1', group: 'file', title: 'src/utils/preview.ts', subtitle: 'Helper' },
    { id: '2', group: 'hub', title: 'Preview', subtitle: 'Live application preview' },
    { id: '3', group: 'action', title: 'Toggle Terminal', keywords: 'shell pty console' },
  ];

  const prev = filterCommandPaletteItems(items, 'preview');
  assert.equal(prev[0].id, '2');
  assert.equal(prev[1].id, '1');

  const shell = filterCommandPaletteItems(items, 'pty');
  assert.equal(shell.length, 1);
  assert.equal(shell[0].id, '3');
});

test('formatTerminalOutputForChat returns empty string on blank lines and wraps non-empty tail', () => {
  assert.equal(formatTerminalOutputForChat(['   ', '']), '');
  const formatted = formatTerminalOutputForChat(['line 1', 'TypeError: x is undefined', 'at App.tsx:10']);
  assert.ok(formatted.includes('TypeError: x is undefined'));
  assert.ok(formatted.startsWith('Here is the recent terminal output'));
});
