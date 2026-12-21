import type { FileDiffHunk } from './diff';

export type WorkbenchHubId = 'preview' | 'code' | 'backend' | 'publish' | 'activity';
export type MobileSurfaceId = 'chat' | 'preview' | 'code' | 'backend' | 'publish' | 'activity';

export interface SplitDiffRow {
  leftNum: number | null;
  leftText: string;
  leftType: 'context' | 'del' | 'empty';
  rightNum: number | null;
  rightText: string;
  rightType: 'context' | 'add' | 'empty';
}

export interface CommandPaletteEntry {
  id: string;
  group: 'action' | 'hub' | 'file' | 'search' | 'checkpoint';
  title: string;
  subtitle?: string;
  shortcut?: string;
  keywords?: string;
}

/**
 * Maps any desktop workbench hub cleanly onto its exact mobile surface
 * instead of collapsing Publish or Activity into Backend ("Data").
 */
export function resolveMobileSurfaceForHub(hub: WorkbenchHubId): MobileSurfaceId {
  return hub;
}

/**
 * Pairs deleted and added line runs inside a unified diff hunk into aligned
 * left/right split-diff rows.
 */
export function buildSplitDiffRows(hunk: FileDiffHunk): SplitDiffRow[] {
  const rows: SplitDiffRow[] = [];
  const lines = hunk.lines;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (line.type === 'context') {
      rows.push({
        leftNum: line.oldLine,
        leftText: line.text,
        leftType: 'context',
        rightNum: line.newLine,
        rightText: line.text,
        rightType: 'context',
      });
      i += 1;
      continue;
    }

    const dels: typeof lines = [];
    const adds: typeof lines = [];
    while (i < lines.length && lines[i].type === 'del') {
      dels.push(lines[i]);
      i += 1;
    }
    while (i < lines.length && lines[i].type === 'add') {
      adds.push(lines[i]);
      i += 1;
    }

    const count = Math.max(dels.length, adds.length);
    for (let k = 0; k < count; k++) {
      const d = dels[k];
      const a = adds[k];
      rows.push({
        leftNum: d ? d.oldLine : null,
        leftText: d ? d.text : '',
        leftType: d ? 'del' : 'empty',
        rightNum: a ? a.newLine : null,
        rightText: a ? a.text : '',
        rightType: a ? 'add' : 'empty',
      });
    }
  }

  return rows;
}

/**
 * Keeps open editor tabs bounded and ordered without duplicates.
 */
export function upsertOpenFileTab(tabs: string[], nextPath: string, maxTabs = 6): string[] {
  if (!nextPath) return tabs;
  const filtered = tabs.filter((p) => p !== nextPath);
  return [...filtered, nextPath].slice(-Math.max(1, maxTabs));
}

/**
 * Closes a tab and returns the next active file path if the active tab was closed.
 */
export function closeOpenFileTab(
  tabs: string[],
  closePath: string,
  activePath: string
): { tabs: string[]; nextActive: string } {
  const idx = tabs.indexOf(closePath);
  const nextTabs = tabs.filter((p) => p !== closePath);
  if (activePath !== closePath) {
    return { tabs: nextTabs, nextActive: activePath };
  }
  if (nextTabs.length === 0) {
    return { tabs: [], nextActive: '' };
  }
  const fallbackIdx = Math.min(Math.max(0, idx - 1), nextTabs.length - 1);
  return { tabs: nextTabs, nextActive: nextTabs[fallbackIdx] };
}

/**
 * Filters and ranks command-palette items by prefix/substring match.
 */
export function filterCommandPaletteItems<T extends CommandPaletteEntry>(items: T[], rawQuery: string): T[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return items;

  const scored: Array<{ item: T; score: number }> = [];
  for (const item of items) {
    const titleLow = item.title.toLowerCase();
    const subLow = (item.subtitle || '').toLowerCase();
    const keyLow = (item.keywords || '').toLowerCase();

    let score = 0;
    if (titleLow === q) score = 100;
    else if (titleLow.startsWith(q)) score = 80;
    else if (titleLow.includes(q)) score = 60;
    else if (subLow.includes(q)) score = 40;
    else if (keyLow.includes(q)) score = 25;

    if (score > 0) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title));
  return scored.map((s) => s.item);
}

/**
 * Extracts non-empty recent terminal buffer lines for sending context into chat.
 */
export function formatTerminalOutputForChat(lines: string[], maxLines = 40): string {
  const trimmed = lines
    .map((l) => l.replace(/\s+$/g, ''))
    .filter((l, idx, arr) => l.trim().length > 0 || (idx > 0 && arr[idx - 1].trim().length > 0));
  const tail = trimmed.slice(-Math.max(1, maxLines)).join('\n').trim();
  if (!tail) return '';
  return `Here is the recent terminal output from the sandbox — please inspect and fix any errors:\n\`\`\`\n${tail}\n\`\`\``;
}
