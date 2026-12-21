export interface DiffLine {
  type: 'context' | 'add' | 'del';
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

export interface FileDiffHunk {
  id: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  header: string;
  lines: DiffLine[];
}

interface RawOp {
  type: 'equal' | 'del' | 'add';
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

function splitLines(text: string): string[] {
  return text === '' ? [] : text.split(/\r?\n/);
}

function computeRawOps(beforeLines: string[], afterLines: string[]): RawOp[] {
  const m = beforeLines.length;
  const n = afterLines.length;

  if (m * n > 2_500_000) {
    const ops: RawOp[] = [];
    for (let i = 0; i < m; i++) ops.push({ type: 'del', oldLine: i + 1, newLine: null, text: beforeLines[i] });
    for (let j = 0; j < n; j++) ops.push({ type: 'add', oldLine: null, newLine: j + 1, text: afterLines[j] });
    return ops;
  }

  const dp: Int32Array[] = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    const row = dp[i];
    const nextRow = dp[i + 1];
    for (let j = n - 1; j >= 0; j--) {
      if (beforeLines[i] === afterLines[j]) {
        row[j] = 1 + nextRow[j + 1];
      } else {
        row[j] = nextRow[j] >= row[j + 1] ? nextRow[j] : row[j + 1];
      }
    }
  }

  const ops: RawOp[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (beforeLines[i] === afterLines[j]) {
      ops.push({ type: 'equal', oldLine: i + 1, newLine: j + 1, text: beforeLines[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: 'del', oldLine: i + 1, newLine: null, text: beforeLines[i] });
      i += 1;
    } else {
      ops.push({ type: 'add', oldLine: null, newLine: j + 1, text: afterLines[j] });
      j += 1;
    }
  }
  while (i < m) {
    ops.push({ type: 'del', oldLine: i + 1, newLine: null, text: beforeLines[i] });
    i += 1;
  }
  while (j < n) {
    ops.push({ type: 'add', oldLine: null, newLine: j + 1, text: afterLines[j] });
    j += 1;
  }
  return ops;
}

/**
 * Generates Git-style unified diff hunks with configurable surrounding context lines.
 */
export function computeUnifiedHunks(before: string, after: string, contextLines = 3): FileDiffHunk[] {
  if (before === after) return [];
  const beforeLines = splitLines(before);
  const afterLines = splitLines(after);
  const ops = computeRawOps(beforeLines, afterLines);

  const changeIndices: number[] = [];
  for (let k = 0; k < ops.length; k++) {
    if (ops[k].type !== 'equal') changeIndices.push(k);
  }
  if (changeIndices.length === 0) return [];

  const ranges: Array<[number, number]> = [];
  let start = Math.max(0, changeIndices[0] - contextLines);
  let end = Math.min(ops.length - 1, changeIndices[0] + contextLines);

  for (let c = 1; c < changeIndices.length; c++) {
    const idx = changeIndices[c];
    const nextStart = Math.max(0, idx - contextLines);
    const nextEnd = Math.min(ops.length - 1, idx + contextLines);
    if (nextStart <= end + 1) {
      end = nextEnd;
    } else {
      ranges.push([start, end]);
      start = nextStart;
      end = nextEnd;
    }
  }
  ranges.push([start, end]);

  return ranges.map(([s, e], idx) => {
    const slice = ops.slice(s, e + 1);
    const lines: DiffLine[] = slice.map((op) => ({
      type: op.type === 'equal' ? 'context' : op.type,
      oldLine: op.oldLine,
      newLine: op.newLine,
      text: op.text,
    }));

    const oldLinesCount = lines.filter((l) => l.type !== 'add').length;
    const newLinesCount = lines.filter((l) => l.type !== 'del').length;
    const firstOld = lines.find((l) => l.oldLine !== null)?.oldLine ?? 0;
    const firstNew = lines.find((l) => l.newLine !== null)?.newLine ?? 0;
    const oldStart = oldLinesCount === 0 ? firstOld : firstOld;
    const newStart = newLinesCount === 0 ? firstNew : firstNew;
    const header = `@@ -${oldStart},${oldLinesCount} +${newStart},${newLinesCount} @@`;

    return {
      id: `hunk_${idx}`,
      oldStart,
      oldLines: oldLinesCount,
      newStart,
      newLines: newLinesCount,
      header,
      lines,
    };
  });
}

function findSequenceAtOrNear(
  haystack: string[],
  needle: string[],
  preferredIndex: number
): number {
  if (needle.length === 0) {
    return Math.max(0, Math.min(preferredIndex, haystack.length));
  }
  const matchesAt = (pos: number): boolean => {
    if (pos < 0 || pos + needle.length > haystack.length) return false;
    for (let k = 0; k < needle.length; k++) {
      if (haystack[pos + k] !== needle[k]) return false;
    }
    return true;
  };

  if (matchesAt(preferredIndex)) return preferredIndex;

  let bestPos = -1;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i <= haystack.length - needle.length; i++) {
    if (matchesAt(i)) {
      const dist = Math.abs(i - preferredIndex);
      if (dist < bestDist) {
        bestDist = dist;
        bestPos = i;
      }
    }
  }
  return bestPos;
}

/**
 * Applies a single Cursor-style Accept or Reject decision for a specific unified diff hunk
 * onto the current active file text, adjusting cleanly for any surrounding line shifts.
 */
export function applyHunkDecision(params: {
  currentText: string;
  before: string;
  after: string;
  hunkId: string;
  decision: 'accept' | 'reject';
}): { ok: true; updatedText: string } | { ok: false; error: string } {
  const hunks = computeUnifiedHunks(params.before, params.after);
  const hunk = hunks.find((h) => h.id === params.hunkId);
  if (!hunk) {
    return { ok: false, error: `Hunk "${params.hunkId}" not found between selected revisions.` };
  }

  const currentLines = splitLines(params.currentText);
  const oldBlock = hunk.lines.filter((l) => l.type !== 'add').map((l) => l.text);
  const newBlock = hunk.lines.filter((l) => l.type !== 'del').map((l) => l.text);

  if (params.decision === 'accept') {
    const preferred = Math.max(0, hunk.oldStart - 1);
    const idx = findSequenceAtOrNear(currentLines, oldBlock, preferred);
    if (idx === -1) {
      const alreadyApplied = findSequenceAtOrNear(currentLines, newBlock, Math.max(0, hunk.newStart - 1));
      if (alreadyApplied !== -1) {
        return { ok: true, updatedText: params.currentText };
      }
      return { ok: false, error: 'Current file diverged around this hunk; cannot apply safely.' };
    }
    const next = [...currentLines.slice(0, idx), ...newBlock, ...currentLines.slice(idx + oldBlock.length)];
    return { ok: true, updatedText: next.join('\n') };
  }

  // Reject: revert newBlock back to oldBlock inside currentText
  const preferred = Math.max(0, hunk.newStart - 1);
  const idx = findSequenceAtOrNear(currentLines, newBlock, preferred);
  if (idx === -1) {
    const alreadyReverted = findSequenceAtOrNear(currentLines, oldBlock, Math.max(0, hunk.oldStart - 1));
    if (alreadyReverted !== -1) {
      return { ok: true, updatedText: params.currentText };
    }
    return { ok: false, error: 'Current file diverged around this hunk; cannot revert safely.' };
  }
  const next = [...currentLines.slice(0, idx), ...oldBlock, ...currentLines.slice(idx + newBlock.length)];
  return { ok: true, updatedText: next.join('\n') };
}
