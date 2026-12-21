import { createScanner } from 'typescript/unstable/ast/scanner';
import { LanguageVariant, SyntaxKind } from 'typescript/unstable/ast';
import { getModelPreferenceRank, scoreModelForSelector } from './catalog';
import type {
  ContextManifest,
  ExecutionDiscipline,
  ExecutionStatus,
  MemoryItem,
  ModelCatalogEntry,
  ModelDiscoveryRules,
  RecommendationSelectorConfig,
  ReviewRecord,
  RoleTemplate,
  RuntimeProfile,
  TaskNode,
  TestEvidence,
} from './types';

export interface GraphValidationResult {
  valid: boolean;
  errors: string[];
}

/**
 * Validates a task DAG: checks missing dependencies, self-dependencies,
 * unknown agent references, and dependency cycles before dispatch.
 */
export function validateTaskGraph(
  tasks: Array<Pick<TaskNode, 'id' | 'title' | 'assignedAgentId' | 'dependencies'>>,
  validAgentIds: Set<string>
): GraphValidationResult {
  const errors: string[] = [];
  const taskMap = new Map(tasks.map((t) => [t.id, t]));

  for (const task of tasks) {
    if (!validAgentIds.has(task.assignedAgentId)) {
      errors.push(`Task "${task.title}" references unknown agent "${task.assignedAgentId}".`);
    }
    for (const depId of task.dependencies) {
      if (depId === task.id) {
        errors.push(`Task "${task.title}" cannot depend on itself.`);
      } else if (!taskMap.has(depId)) {
        errors.push(`Task "${task.title}" depends on missing task "${depId}".`);
      }
    }
  }

  // Kahn's algorithm / DFS cycle detection
  const state = new Map<string, 'visiting' | 'visited'>();
  const hasCycle = (id: string): boolean => {
    const cur = state.get(id);
    if (cur === 'visiting') return true;
    if (cur === 'visited') return false;
    state.set(id, 'visiting');
    const node = taskMap.get(id);
    if (node) {
      for (const dep of node.dependencies) {
        if (taskMap.has(dep) && hasCycle(dep)) {
          return true;
        }
      }
    }
    state.set(id, 'visited');
    return false;
  };

  for (const task of tasks) {
    if (hasCycle(task.id)) {
      errors.push(`Dependency cycle detected involving task "${task.title}" (${task.id}).`);
      break;
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Returns tasks ready to dispatch:
 * - Task status is 'proposed', 'ready', 'revision_required', or 'waiting_dependency'
 * - ALL prerequisite dependencies are in 'accepted' or 'integrated' state (proper join semantics)
 */
export function getDispatchableTasks(tasks: TaskNode[], maxToPick: number): TaskNode[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const satisfiedStates = new Set(['accepted', 'integrated']);
  const ready: TaskNode[] = [];

  for (const task of tasks) {
    if (
      task.status !== 'proposed' &&
      task.status !== 'ready' &&
      task.status !== 'revision_required' &&
      task.status !== 'waiting_dependency'
    ) {
      continue;
    }
    const deps = Array.isArray(task.dependencies) ? task.dependencies : [];
    const depsSatisfied = deps.every((depId) => {
      const dep = byId.get(depId);
      return dep !== undefined && satisfiedStates.has(dep.status);
    });
    if (depsSatisfied) {
      ready.push(task);
    }
  }

  return ready.slice(0, Math.max(0, maxToPick));
}

/**
 * Marks stale approvals/reviews when an artifact moves to a new revision.
 * An approval for v1 MUST NOT carry over to v2.
 */
export function invalidateStaleReviews(
  reviews: ReviewRecord[],
  taskId: string,
  newRevisionId: string
): ReviewRecord[] {
  return reviews.map((rev) => {
    if (rev.taskId === taskId && rev.revisionId !== newRevisionId && !rev.isStale) {
      return { ...rev, isStale: true };
    }
    return rev;
  });
}

/**
 * Detects optimistic version conflicts before integration.
 * Returns null if clean, or conflict reason if active project revision diverged.
 */
export function detectIntegrationConflict(params: {
  taskBaseRevisionId: string | null;
  activeProjectRevisionId: string | null;
  taskChangedPaths: string[];
  interveningChangedPaths: string[];
}): { hasConflict: boolean; conflictingPaths: string[]; reason: string | null } {
  const { taskBaseRevisionId, activeProjectRevisionId, taskChangedPaths, interveningChangedPaths } = params;
  if (!activeProjectRevisionId || taskBaseRevisionId === activeProjectRevisionId) {
    return { hasConflict: false, conflictingPaths: [], reason: null };
  }
  const interveningSet = new Set(interveningChangedPaths);
  const overlapping = taskChangedPaths.filter((p) => interveningSet.has(p));
  if (overlapping.length > 0) {
    return {
      hasConflict: true,
      conflictingPaths: overlapping,
      reason: `Task was based on revision ${taskBaseRevisionId ?? 'initial'}, but active revision ${activeProjectRevisionId} modified overlapping files: ${overlapping.join(', ')}`,
    };
  }
  return {
    hasConflict: false,
    conflictingPaths: [],
    reason: null,
  };
}

/**
 * Computes which base revision a worker task should check out so that:
 * - Fresh tasks (attemptCount === 0, including dependent tasks whose upstream work just integrated)
 *   always check out the latest activeProjectRevisionId and see all integrated teammate code/contracts.
 * - Retries after an integration conflict (conflictRebase === true) advance onto activeProjectRevisionId.
 * - Retries after reviewer changes_requested keep the worker's unmerged baseRevisionId so local edits are preserved.
 */
export function computeTaskCheckoutRevision(params: {
  task: Pick<TaskNode, 'baseRevisionId' | 'dependencies' | 'status' | 'attemptCount'>;
  activeProjectRevisionId: string | null;
  conflictRebase?: boolean;
}): string | null {
  const { task, activeProjectRevisionId, conflictRebase } = params;
  if (conflictRebase || task.attemptCount === 0) {
    return activeProjectRevisionId ?? task.baseRevisionId;
  }
  return task.baseRevisionId ?? activeProjectRevisionId;
}

/**
 * Detects ALL language/runtime stacks present in a project's files (polyglot support).
 * Prioritizes explicit manifest files first, then source file extensions.
 * Excludes static-docs when concrete code runtimes are detected unless no other profile matches.
 */
export function detectProjectLanguages(
  files: Array<{ path: string }>,
  profiles: RuntimeProfile[]
): RuntimeProfile[] {
  if (files.length === 0 || profiles.length === 0) return [];

  const fileNames = new Set(files.map((f) => f.path.split('/').pop() || f.path));
  const matchedIds = new Set<string>();
  const matched: RuntimeProfile[] = [];

  const matchesManifest = (profile: RuntimeProfile): boolean => {
    for (const pattern of profile.manifestFiles) {
      if (pattern.startsWith('*.')) {
        const ext = pattern.slice(1).toLowerCase();
        if (files.some((f) => f.path.toLowerCase().endsWith(ext))) return true;
      } else if (fileNames.has(pattern)) {
        return true;
      }
    }
    return false;
  };

  const matchesExtension = (profile: RuntimeProfile): boolean => {
    if (!profile.extensions || profile.extensions.length === 0) return false;
    return files.some((f) => {
      const lower = f.path.toLowerCase();
      return profile.extensions!.some((ext) => lower.endsWith(ext.toLowerCase()));
    });
  };

  // Pass 1: Manifest matches (strongest signal)
  for (const profile of profiles) {
    if (profile.id === 'static-docs') continue;
    if (!matchedIds.has(profile.id) && matchesManifest(profile)) {
      matchedIds.add(profile.id);
      matched.push(profile);
    }
  }

  // Pass 2: Source extension matches
  for (const profile of profiles) {
    if (profile.id === 'static-docs') continue;
    if (!matchedIds.has(profile.id) && matchesExtension(profile)) {
      // Avoid flagging CMake `cpp` alongside `c-cpp-make` unless CMakeLists.txt matched
      if (profile.id === 'cpp' && matchedIds.has('c-cpp-make')) continue;
      // Prefer `c-cpp-make` for C/C++ source files if no CMakeLists.txt
      matchedIds.add(profile.id);
      matched.push(profile);
    }
  }

  if (matched.length === 0) {
    const staticProfile = profiles.find((p) => p.id === 'static-docs');
    if (staticProfile && (matchesManifest(staticProfile) || matchesExtension(staticProfile))) {
      matched.push(staticProfile);
    } else if (profiles[0]) {
      matched.push(profiles[0]);
    }
  }

  return matched;
}

/**
 * Estimates tokens conservatively (~4 chars per token).
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Assembles bounded context manifest with authorized memories and exact files at baseRevisionId.
 * Prioritizes requirements and approved decisions, tracks coverage gaps if truncated.
 */
export function assembleContextManifest(params: {
  baseRevisionId: string | null;
  files: Array<{ path: string; content: string }>;
  memories: MemoryItem[];
  tokenBudget: number;
  memoryTokenBudget: number;
}): {
  manifest: ContextManifest;
  selectedFiles: Array<{ path: string; content: string }>;
  selectedMemories: MemoryItem[];
} {
  const { baseRevisionId, files, memories, tokenBudget, memoryTokenBudget } = params;

  const priorityOrder: Record<string, number> = {
    requirement: 1,
    approved_decision: 2,
    unresolved_finding: 3,
    architecture_note: 4,
    preference: 5,
    observation: 6,
    assumption: 7,
    lesson: 8,
  };

  const activeMemories = memories
    .filter((m) => !m.archived && !m.supersededBy)
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      const pa = priorityOrder[a.type] ?? 99;
      const pb = priorityOrder[b.type] ?? 99;
      if (pa !== pb) return pa - pb;
      return b.updatedAt.localeCompare(a.updatedAt);
    });

  const selectedMemories: MemoryItem[] = [];
  const coverageGaps: string[] = [];
  let usedMemoryTokens = 0;

  for (const mem of activeMemories) {
    const t = estimateTokens(`${mem.title}\n${mem.content}`);
    if (usedMemoryTokens + t <= memoryTokenBudget) {
      selectedMemories.push(mem);
      usedMemoryTokens += t;
    } else {
      coverageGaps.push(`Memory "${mem.title}" omitted due to memory token budget (${memoryTokenBudget})`);
    }
  }

  const selectedFiles: Array<{ path: string; content: string }> = [];
  let usedFileTokens = 0;
  const remainingFileBudget = Math.max(500, tokenBudget - usedMemoryTokens);

  for (const file of files) {
    const t = estimateTokens(file.content);
    if (usedFileTokens + t <= remainingFileBudget) {
      selectedFiles.push(file);
      usedFileTokens += t;
    } else {
      coverageGaps.push(`File "${file.path}" (${t} est. tokens) omitted or truncated at token budget ${tokenBudget}`);
    }
  }

  return {
    manifest: {
      baseRevisionId,
      suppliedPaths: selectedFiles.map((f) => f.path),
      retrievedMemoryIds: selectedMemories.map((m) => m.id),
      coverageGaps,
      estimatedTokens: usedMemoryTokens + usedFileTokens,
      tokenBudget,
    },
    selectedFiles,
    selectedMemories,
  };
}

/**
 * Classifies command & test output honestly per Spec §26:
 * Exit code 0 with 0 tests discovered MUST report `no_tests_discovered`, never `tests_passed`.
 */
export function classifyTestExecution(evidence: TestEvidence): ExecutionStatus {
  if (evidence.timedOut) return 'timed_out';
  if (evidence.testsFailed > 0) return 'tests_failed';
  if (evidence.exitCode !== 0) return 'command_failed';
  if (evidence.testsDiscovered === 0) return 'no_tests_discovered';
  if (evidence.testsPassed > 0 && evidence.testsFailed === 0) return 'tests_passed';
  return 'no_tests_discovered';
}

/**
 * Parses test runner outputs across languages:
 * node:test, vitest/jest, python unittest/pytest, go test, cargo test (Rust),
 * phpunit, rspec (Ruby), maven surefire (Java/Kotlin), dotnet test (.NET),
 * ctest / GoogleTest / Catch2 (C/C++), and TAP.
 */
export function parseTestOutputCounts(output: string): {
  discovered: number;
  passed: number;
  failed: number;
} {
  // 1. node --test summary: "# tests 12", "# pass 12", "# fail 0"
  const nodeTests = output.match(/# tests\s+(\d+)/i);
  const nodePass = output.match(/# pass\s+(\d+)/i);
  const nodeFail = output.match(/# fail\s+(\d+)/i);
  if (nodeTests) {
    const discovered = Number(nodeTests[1]);
    const passed = nodePass ? Number(nodePass[1]) : 0;
    const failed = nodeFail ? Number(nodeFail[1]) : 0;
    return { discovered, passed, failed };
  }

  // 2. vitest / jest: "Tests: 2 failed, 10 passed, 12 total" or "Tests  12 passed (12)"
  const jestMatch = output.match(/Tests:\s+(?:(\d+)\s+failed,\s*)?(?:(\d+)\s+passed,\s*)?(\d+)\s+total/i);
  if (jestMatch) {
    const failed = jestMatch[1] ? Number(jestMatch[1]) : 0;
    const passed = jestMatch[2] ? Number(jestMatch[2]) : 0;
    const discovered = Number(jestMatch[3]);
    return { discovered, passed, failed };
  }
  const vitestMatch = output.match(/Tests\s+(?:(\d+)\s+failed\s*\|\s*)?(?:(\d+)\s+passed)\s*\((\d+)\)/i);
  if (vitestMatch) {
    const failed = vitestMatch[1] ? Number(vitestMatch[1]) : 0;
    const passed = Number(vitestMatch[2]);
    const discovered = Number(vitestMatch[3]);
    return { discovered, passed, failed };
  }

  // 3. Python unittest: "Ran 5 tests in 0.002s"
  const pyUnittest = output.match(/Ran\s+(\d+)\s+tests?\s+in/i);
  if (pyUnittest) {
    const discovered = Number(pyUnittest[1]);
    const failMatch = output.match(/FAILED\s+\((?:failures=(\d+))?(?:,\s*errors=(\d+))?/i);
    const failed = failMatch ? Number(failMatch[1] ?? 0) + Number(failMatch[2] ?? 0) : 0;
    return { discovered, passed: Math.max(0, discovered - failed), failed };
  }

  // 4. Rust cargo test: "test result: ok. 4 passed; 0 failed; 0 ignored;" (can appear multiple times)
  const cargoMatches = [...output.matchAll(/test result:\s+(?:ok|FAILED)\.\s+(\d+)\s+passed;\s+(\d+)\s+failed;/gi)];
  if (cargoMatches.length > 0) {
    let passed = 0;
    let failed = 0;
    for (const m of cargoMatches) {
      passed += Number(m[1]);
      failed += Number(m[2]);
    }
    return { discovered: passed + failed, passed, failed };
  }

  // 5. Go test (`go test -v`): "--- PASS: TestFoo" / "--- FAIL: TestBar"
  const goPassMatches = output.match(/^---\s+PASS:\s+/gm);
  const goFailMatches = output.match(/^---\s+FAIL:\s+/gm);
  if (goPassMatches || goFailMatches) {
    const passed = goPassMatches?.length ?? 0;
    const failed = goFailMatches?.length ?? 0;
    return { discovered: passed + failed, passed, failed };
  }

  // 6. Java Maven Surefire: "Tests run: 5, Failures: 1, Errors: 0, Skipped: 0"
  const mavenMatches = [...output.matchAll(/Tests run:\s*(\d+),\s*Failures:\s*(\d+),\s*Errors:\s*(\d+)/gi)];
  if (mavenMatches.length > 0) {
    const last = mavenMatches[mavenMatches.length - 1];
    const discovered = Number(last[1]);
    const failed = Number(last[2]) + Number(last[3]);
    return { discovered, passed: Math.max(0, discovered - failed), failed };
  }

  // 7. PHPUnit: "OK (12 tests, 24 assertions)" or "Tests: 12, Assertions: 24, Failures: 1"
  const phpOk = output.match(/OK\s+\((\d+)\s+tests?,\s+\d+\s+assertions?\)/i);
  if (phpOk) {
    const discovered = Number(phpOk[1]);
    return { discovered, passed: discovered, failed: 0 };
  }
  const phpSummary = output.match(/Tests:\s*(\d+),\s*Assertions:\s*\d+(?:,\s*Failures:\s*(\d+))?(?:,\s*Errors:\s*(\d+))?/i);
  if (phpSummary) {
    const discovered = Number(phpSummary[1]);
    const failed = Number(phpSummary[2] ?? 0) + Number(phpSummary[3] ?? 0);
    return { discovered, passed: Math.max(0, discovered - failed), failed };
  }

  // 8. Ruby RSpec: "10 examples, 2 failures"
  const rspecMatch = output.match(/(\d+)\s+examples?,\s+(\d+)\s+failures?/i);
  if (rspecMatch) {
    const discovered = Number(rspecMatch[1]);
    const failed = Number(rspecMatch[2]);
    return { discovered, passed: Math.max(0, discovered - failed), failed };
  }

  // 9. .NET test: "Passed! - Failed: 0, Passed: 6, Skipped: 0, Total: 6" or "Total tests: 6 ... Passed: 6"
  const dotnetMatch = output.match(/Failed:\s*(\d+),\s*Passed:\s*(\d+),\s*Skipped:\s*\d+,\s*Total:\s*(\d+)/i);
  if (dotnetMatch) {
    const failed = Number(dotnetMatch[1]);
    const passed = Number(dotnetMatch[2]);
    const discovered = Number(dotnetMatch[3]);
    return { discovered, passed, failed };
  }

  // 10. CMake CTest: "100% tests passed, 0 tests failed out of 4"
  const ctestMatch = output.match(/\d+%\s+tests\s+passed,\s+(\d+)\s+tests\s+failed\s+out\s+of\s+(\d+)/i);
  if (ctestMatch) {
    const failed = Number(ctestMatch[1]);
    const discovered = Number(ctestMatch[2]);
    return { discovered, passed: Math.max(0, discovered - failed), failed };
  }

  // 11. C/C++ GoogleTest: "[  PASSED  ] 5 tests." / "[  FAILED  ] 1 test"
  const gtestPass = output.match(/\[\s+PASSED\s+\]\s+(\d+)\s+tests?/i);
  const gtestFail = output.match(/\[\s+FAILED\s+\]\s+(\d+)\s+tests?/i);
  if (gtestPass || gtestFail) {
    const passed = gtestPass ? Number(gtestPass[1]) : 0;
    const failed = gtestFail ? Number(gtestFail[1]) : 0;
    return { discovered: passed + failed, passed, failed };
  }

  // 12. C/C++ Catch2: "All tests passed (10 assertions in 3 test cases)" or "test cases: 4 | 3 passed | 1 failed"
  const catchOk = output.match(/All tests passed\s+\(\d+\s+assertions?\s+in\s+(\d+)\s+test cases?\)/i);
  if (catchOk) {
    const discovered = Number(catchOk[1]);
    return { discovered, passed: discovered, failed: 0 };
  }
  const catchMixed = output.match(/test cases:\s*(\d+)\s*\|\s*(\d+)\s+passed(?:\s*\|\s*(\d+)\s+failed)?/i);
  if (catchMixed) {
    const discovered = Number(catchMixed[1]);
    const passed = Number(catchMixed[2]);
    const failed = Number(catchMixed[3] ?? 0);
    return { discovered, passed, failed };
  }

  // 13. Standard TAP output (used by C/C++/Make/Perl/Bats/etc.): "ok 1 - ..." / "not ok 2 - ..."
  const tapOk = output.match(/^ok\s+\d+(?:\s|$)/gm);
  const tapNotOk = output.match(/^not ok\s+\d+(?:\s|$)/gm);
  if (tapOk || tapNotOk) {
    const passed = tapOk?.length ?? 0;
    const failed = tapNotOk?.length ?? 0;
    return { discovered: passed + failed, passed, failed };
  }

  // 14. Pytest summary: "5 passed" / "2 failed, 3 passed"
  const pytestPassed = output.match(/(\d+)\s+passed/i);
  const pytestFailed = output.match(/(\d+)\s+failed/i);
  if (pytestPassed || pytestFailed) {
    const passed = pytestPassed ? Number(pytestPassed[1]) : 0;
    const failed = pytestFailed ? Number(pytestFailed[1]) : 0;
    return { discovered: passed + failed, passed, failed };
  }

  return { discovered: 0, passed: 0, failed: 0 };
}

export type CancelStage = 'none' | 'requested' | 'stopping_dispatch' | 'handling_inflight' | 'cancelled';

export function nextCancelStage(current: CancelStage): CancelStage {
  switch (current) {
    case 'none':
      return 'requested';
    case 'requested':
      return 'stopping_dispatch';
    case 'stopping_dispatch':
      return 'handling_inflight';
    case 'handling_inflight':
      return 'cancelled';
    case 'cancelled':
      return 'cancelled';
  }
}

export type SurgicalEditResult =
  | { ok: true; content: string; replacements: number }
  | { ok: false; error: string };

/**
 * Applies an exact surgical string replacement inside file content (like Claude Code / Cursor Edit tool).
 * Rejects missing targets or ambiguous multiple matches unless replaceAll is true.
 */
export function applySurgicalEdit(
  content: string,
  oldText: string,
  newText: string,
  replaceAll = false
): SurgicalEditResult {
  if (!oldText) {
    return { ok: false, error: 'old_text must be a non-empty string.' };
  }
  if (oldText === newText) {
    return { ok: false, error: 'new_text is identical to old_text.' };
  }

  let count = 0;
  let idx = content.indexOf(oldText);
  while (idx !== -1) {
    count += 1;
    idx = content.indexOf(oldText, idx + oldText.length);
  }

  if (count === 0) {
    return {
      ok: false,
      error: 'old_text not found in file. Re-read the file with read_file to verify exact whitespace and indentation.',
    };
  }
  if (count > 1 && !replaceAll) {
    return {
      ok: false,
      error: `old_text matched ${count} occurrences. Include more surrounding lines for a unique match or pass replace_all: true.`,
    };
  }

  const updated = replaceAll ? content.split(oldText).join(newText) : content.replace(oldText, () => newText);
  return { ok: true, content: updated, replacements: replaceAll ? count : 1 };
}

interface LineHunk {
  baseStart: number;
  baseEnd: number;
  lines: string[];
}

function splitLinesPreserve(text: string): string[] {
  return text === '' ? [] : text.split(/\r?\n/);
}

function computeLineHunks(baseLines: string[], targetLines: string[]): LineHunk[] {
  const m = baseLines.length;
  const n = targetLines.length;
  // Myers/DP LCS alignment for realistic file sizes; guard giant files cleanly
  if (m * n > 2_500_000) {
    return [{ baseStart: 0, baseEnd: m, lines: targetLines }];
  }
  const dp: Int32Array[] = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    const row = dp[i];
    const nextRow = dp[i + 1];
    for (let j = n - 1; j >= 0; j--) {
      if (baseLines[i] === targetLines[j]) {
        row[j] = 1 + nextRow[j + 1];
      } else {
        row[j] = nextRow[j] >= row[j + 1] ? nextRow[j] : row[j + 1];
      }
    }
  }

  const matches: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (baseLines[i] === targetLines[j]) {
      matches.push([i, j]);
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i += 1;
    } else {
      j += 1;
    }
  }
  matches.push([m, n]);

  const hunks: LineHunk[] = [];
  let bCur = 0;
  let tCur = 0;
  for (const [bMatch, tMatch] of matches) {
    if (bCur < bMatch || tCur < tMatch) {
      hunks.push({
        baseStart: bCur,
        baseEnd: bMatch,
        lines: targetLines.slice(tCur, tMatch),
      });
    }
    bCur = bMatch + 1;
    tCur = tMatch + 1;
  }
  return hunks;
}

export type ThreeWayMergeResult =
  | { ok: true; merged: string; conflicts: 0 }
  | { ok: false; merged: ''; conflicts: number };

/**
 * Pure line-level 3-way merge. Merges disjoint edits on the same file cleanly
 * (e.g. Agent A adds routes at top, Agent B adds helper at bottom).
 * Returns ok=false strictly when both branches modify overlapping lines differently.
 */
export function threeWayMergeText(base: string, ours: string, theirs: string): ThreeWayMergeResult {
  if (ours === theirs) return { ok: true, merged: ours, conflicts: 0 };
  if (ours === base) return { ok: true, merged: theirs, conflicts: 0 };
  if (theirs === base) return { ok: true, merged: ours, conflicts: 0 };

  const baseLines = splitLinesPreserve(base);
  const ourHunks = computeLineHunks(baseLines, splitLinesPreserve(ours));
  const theirHunks = computeLineHunks(baseLines, splitLinesPreserve(theirs));

  const out: string[] = [];
  let bIdx = 0;
  let oi = 0;
  let ti = 0;

  const overlaps = (a: LineHunk, b: LineHunk): boolean => {
    if (a.baseStart === a.baseEnd && b.baseStart === b.baseEnd) {
      return a.baseStart === b.baseStart;
    }
    return a.baseStart < b.baseEnd && b.baseStart < a.baseEnd;
  };

  while (oi < ourHunks.length || ti < theirHunks.length) {
    const oh = ourHunks[oi];
    const th = theirHunks[ti];

    if (oh && th && overlaps(oh, th)) {
      if (
        oh.baseStart === th.baseStart &&
        oh.baseEnd === th.baseEnd &&
        oh.lines.length === th.lines.length &&
        oh.lines.every((l, k) => l === th.lines[k])
      ) {
        while (bIdx < oh.baseStart) {
          out.push(baseLines[bIdx++]);
        }
        out.push(...oh.lines);
        bIdx = oh.baseEnd;
        oi += 1;
        ti += 1;
        continue;
      }
      return { ok: false, merged: '', conflicts: 1 };
    }

    const pickOurs = !th || (oh && (oh.baseStart < th.baseStart || (oh.baseStart === th.baseStart && oh.baseEnd <= th.baseEnd)));
    const next = pickOurs ? oh! : th!;
    while (bIdx < next.baseStart) {
      out.push(baseLines[bIdx++]);
    }
    out.push(...next.lines);
    bIdx = Math.max(bIdx, next.baseEnd);
    if (pickOurs) oi += 1;
    else ti += 1;
  }

  while (bIdx < baseLines.length) {
    out.push(baseLines[bIdx++]);
  }

  return { ok: true, merged: out.join('\n'), conflicts: 0 };
}

/**
 * Formats file content with 1-based padded line numbers and optional offset/limit window.
 */
export function formatNumberedLines(
  content: string,
  startLine = 1,
  limit = 250
): { text: string; totalLines: number; startLine: number; endLine: number } {
  const lines = content.split(/\r?\n/);
  const totalLines = lines.length;
  const safeStart = Math.max(1, Math.min(startLine, Math.max(1, totalLines)));
  const safeLimit = Math.max(1, Math.min(limit, 800));
  const endLine = Math.min(totalLines, safeStart + safeLimit - 1);
  const width = String(endLine).length;
  const sliced = lines
    .slice(safeStart - 1, endLine)
    .map((line, i) => `${String(safeStart + i).padStart(width, ' ')}| ${line}`)
    .join('\n');
  return { text: sliced, totalLines, startLine: safeStart, endLine };
}

/**
 * Searches workspace files returning exact file path, 1-based line number, and trimmed line text.
 */
export function searchFileLines(
  files: Array<{ path: string; content: string }>,
  query: string,
  options?: { isRegex?: boolean; pathFilter?: string; maxMatches?: number }
): Array<{ path: string; line: number; text: string }> {
  const q = query.trim();
  if (!q) return [];
  const maxMatches = options?.maxMatches ?? 80;
  const pathFilter = options?.pathFilter?.trim().toLowerCase() || '';

  let matcher: (line: string) => boolean;
  if (options?.isRegex) {
    try {
      const re = new RegExp(q, 'i');
      matcher = (line) => re.test(line);
    } catch {
      const lower = q.toLowerCase();
      matcher = (line) => line.toLowerCase().includes(lower);
    }
  } else {
    const lower = q.toLowerCase();
    matcher = (line) => line.toLowerCase().includes(lower);
  }

  const hits: Array<{ path: string; line: number; text: string }> = [];
  for (const f of files) {
    if (pathFilter && !f.path.toLowerCase().includes(pathFilter)) continue;
    const lines = f.content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (matcher(lines[i])) {
        hits.push({ path: f.path, line: i + 1, text: lines[i].slice(0, 200).trimEnd() });
        if (hits.length >= maxMatches) return hits;
      }
    }
  }
  return hits;
}

export interface RepoOutlineEntry {
  path: string;
  lineCount: number;
  symbols: string[];
}

function extractTsJsSymbols(filePath: string, content: string, maxSymbols = 20): string[] {
  const lower = filePath.toLowerCase();
  const variant = lower.endsWith('.tsx') || lower.endsWith('.jsx') ? LanguageVariant.JSX : LanguageVariant.Standard;
  const scanner = createScanner(true, variant, content);
  const symbols: string[] = [];
  const addSymbol = (label: string) => {
    if (label && !symbols.includes(label) && symbols.length < maxSymbols) {
      symbols.push(label);
    }
  };

  let braceDepth = 0;
  let token = scanner.scan();
  let steps = 0;
  const prevTokens: Array<{ kind: SyntaxKind; text: string }> = [];

  const pushPrev = (kind: SyntaxKind, text: string) => {
    prevTokens.push({ kind, text });
    if (prevTokens.length > 6) prevTokens.shift();
  };

  while (token !== SyntaxKind.EndOfFile && steps++ < 100_000 && symbols.length < maxSymbols) {
    const text = scanner.getTokenText();

    if (token === SyntaxKind.OpenBraceToken) {
      braceDepth += 1;
      pushPrev(token, text);
      token = scanner.scan();
      continue;
    }
    if (token === SyntaxKind.CloseBraceToken) {
      braceDepth = Math.max(0, braceDepth - 1);
      pushPrev(token, text);
      token = scanner.scan();
      continue;
    }

    // Express/router route detection: app.get('/api/...', ...) or router.post("/...", ...)
    if (
      token === SyntaxKind.StringLiteral &&
      prevTokens.length >= 4 &&
      prevTokens[prevTokens.length - 1].kind === SyntaxKind.OpenParenToken &&
      prevTokens[prevTokens.length - 3].kind === SyntaxKind.DotToken &&
      /^(get|post|put|patch|delete)$/i.test(prevTokens[prevTokens.length - 2].text) &&
      /^(app|router|server)$/i.test(prevTokens[prevTokens.length - 4].text)
    ) {
      const routePath = text.slice(1, -1);
      const method = prevTokens[prevTokens.length - 2].text.toUpperCase();
      addSymbol(`${method} ${routePath}`);
    }

    if (braceDepth === 0) {
      if (
        token === SyntaxKind.FunctionKeyword ||
        token === SyntaxKind.ClassKeyword ||
        token === SyntaxKind.InterfaceKeyword ||
        token === SyntaxKind.TypeKeyword ||
        token === SyntaxKind.EnumKeyword
      ) {
        const nextTok = scanner.scan();
        steps += 1;
        if (nextTok === SyntaxKind.AsteriskToken) {
          const afterStar = scanner.scan();
          steps += 1;
          if (afterStar === SyntaxKind.Identifier) {
            addSymbol(scanner.getTokenText());
          }
          token = afterStar;
        } else if (nextTok === SyntaxKind.Identifier) {
          addSymbol(scanner.getTokenText());
          token = nextTok;
        } else {
          token = nextTok;
          continue;
        }
      } else if (
        (token === SyntaxKind.ConstKeyword || token === SyntaxKind.LetKeyword || token === SyntaxKind.VarKeyword) &&
        prevTokens[prevTokens.length - 1]?.kind === SyntaxKind.ExportKeyword
      ) {
        const nextTok = scanner.scan();
        steps += 1;
        if (nextTok === SyntaxKind.Identifier) {
          addSymbol(scanner.getTokenText());
        }
        pushPrev(token, text);
        token = nextTok;
        continue;
      }
    }

    pushPrev(token, text);
    token = scanner.scan();
  }

  return symbols;
}

export function extractSymbolsForFile(filePath: string, content: string, maxSymbols = 24): string[] {
  const ext = filePath.toLowerCase();
  if (/\.(tsx?|jsx?|mjs|cjs|mts|cts)$/.test(ext)) {
    try {
      return extractTsJsSymbols(filePath, content, maxSymbols);
    } catch {
      // Fallback cleanly below
    }
  }

  const lines = content.split(/\r?\n/);
  const symbols: string[] = [];
  const pushSym = (label: string) => {
    const clean = label.trim();
    if (clean && !symbols.includes(clean) && symbols.length < maxSymbols) {
      symbols.push(clean);
    }
  };

  if (/\.py$/.test(ext)) {
    for (let i = 0; i < lines.length && symbols.length < maxSymbols; i++) {
      const line = lines[i];
      const routeMatch = line.match(/^\s*@(?:app|router|bp)\.(get|post|put|patch|delete|route)\(\s*['"]([^'"]+)['"]/i);
      if (routeMatch) {
        pushSym(`${routeMatch[1].toUpperCase()} ${routeMatch[2]}@L${i + 1}`);
        continue;
      }
      const defMatch = line.match(/^(\s*)(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
      if (defMatch) {
        const prefix = defMatch[1].length > 0 ? '.' : '';
        pushSym(`${prefix}${defMatch[2]}@L${i + 1}`);
        continue;
      }
      const clsMatch = line.match(/^\s*class\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (clsMatch) pushSym(`class ${clsMatch[1]}@L${i + 1}`);
    }
    return symbols;
  }

  if (/\.go$/.test(ext)) {
    for (let i = 0; i < lines.length && symbols.length < maxSymbols; i++) {
      const line = lines[i];
      const recvMatch = line.match(/^\s*func\s+\(([^)]+)\)\s*([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
      if (recvMatch) {
        const recvType = recvMatch[1].trim().split(/\s+/).pop()?.replace(/^\*/, '') || '';
        pushSym(`${recvType ? `${recvType}.` : ''}${recvMatch[2]}@L${i + 1}`);
        continue;
      }
      const fnMatch = line.match(/^\s*func\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
      if (fnMatch) {
        pushSym(`${fnMatch[1]}@L${i + 1}`);
        continue;
      }
      const typeMatch = line.match(/^\s*type\s+([A-Za-z_][A-Za-z0-9_]*)\s+(struct|interface)\b/);
      if (typeMatch) pushSym(`${typeMatch[2]} ${typeMatch[1]}@L${i + 1}`);
    }
    return symbols;
  }

  if (/\.rs$/.test(ext)) {
    for (let i = 0; i < lines.length && symbols.length < maxSymbols; i++) {
      const line = lines[i];
      const fnMatch = line.match(/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (fnMatch) {
        pushSym(`fn ${fnMatch[1]}@L${i + 1}`);
        continue;
      }
      const typeMatch = line.match(/^\s*(?:pub(?:\([^)]*\))?\s+)?(struct|enum|trait|impl)\s+(?:<[^>]+>\s*)?([A-Za-z_][A-Za-z0-9_]*)/);
      if (typeMatch) pushSym(`${typeMatch[1]} ${typeMatch[2]}@L${i + 1}`);
    }
    return symbols;
  }

  if (/\.sql$/.test(ext)) {
    for (let i = 0; i < lines.length && symbols.length < maxSymbols; i++) {
      const sqlMatch = lines[i].match(/^\s*CREATE\s+(?:OR\s+REPLACE\s+)?(TABLE|VIEW|INDEX|FUNCTION)\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z_][A-Za-z0-9_."]*)/i);
      if (sqlMatch) pushSym(`${sqlMatch[1].toUpperCase()} ${sqlMatch[2].replace(/"/g, '')}@L${i + 1}`);
    }
    return symbols;
  }

  if (/\.(html?|htm|svg)$/.test(ext)) {
    for (let i = 0; i < lines.length && symbols.length < maxSymbols; i++) {
      const idMatch = lines[i].match(/\bid=["']([A-Za-z_][A-Za-z0-9_-]{1,40})["']/);
      if (idMatch) pushSym(`#${idMatch[1]}@L${i + 1}`);
    }
    return symbols;
  }

  const symbolRegexes = [
    /^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_][A-Za-z0-9_]*)/,
    /^\s*(?:export\s+)?(?:abstract\s+)?class\s+([A-Za-z_][A-Za-z0-9_]*)/,
    /^\s*(?:export\s+)?(?:interface|type)\s+([A-Za-z_][A-Za-z0-9_]*)/,
    /^\s*export\s+(?:const|let)\s+([A-Za-z_][A-Za-z0-9_]*)/,
    /^\s*#{1,3}\s+(.{2,50})$/,
  ];
  for (const line of lines) {
    if (symbols.length >= maxSymbols) break;
    for (const re of symbolRegexes) {
      const m = line.match(re);
      if (m) {
        pushSym(m[1]);
        break;
      }
    }
  }
  return symbols;
}

/**
 * Extracts multi-language structural symbols (functions, classes, interfaces, types, routes, methods)
 * using the TypeScript lexical scanner for TS/JS/TSX/JSX and structural parsers for Python/Go/Rust/SQL/HTML.
 */
export function buildRepoOutline(
  files: Array<{ path: string; content: string }>,
  maxFiles = 80
): RepoOutlineEntry[] {
  return files.slice(0, maxFiles).map((f) => {
    const lines = f.content.split(/\r?\n/);
    const symbols = extractSymbolsForFile(f.path, f.content, 20);
    return { path: f.path, lineCount: lines.length, symbols };
  });
}

export interface ParsedContextMentions {
  slashCommand: string | null;
  cleanedPrompt: string;
  filePaths: string[];
  symbolNames: string[];
  memoryQueries: string[];
  includeWebHint: boolean;
}

export function parseContextMentions(prompt: string): ParsedContextMentions {
  let working = prompt.trim();
  let slashCommand: string | null = null;
  const slashMatch = working.match(/^\/(plan|build|chat|arena|compact|test|review|deploy)\b\s*/i);
  if (slashMatch) {
    slashCommand = slashMatch[1].toLowerCase();
    working = working.slice(slashMatch[0].length).trim();
  }

  const filePaths: string[] = [];
  const symbolNames: string[] = [];
  const memoryQueries: string[] = [];
  let includeWebHint = false;

  const filePattern = /(?:^|\s)@(?:file:)?([A-Za-z0-9_./-]+\.[A-Za-z0-9]{1,10})\b/g;
  let m: RegExpExecArray | null;
  while ((m = filePattern.exec(working)) !== null) {
    if (!filePaths.includes(m[1])) filePaths.push(m[1]);
  }

  const symPattern = /(?:^|\s)@symbol:([A-Za-z_][A-Za-z0-9_.-]*)/g;
  while ((m = symPattern.exec(working)) !== null) {
    if (!symbolNames.includes(m[1])) symbolNames.push(m[1]);
  }

  const memPattern = /(?:^|\s)@memory:("[^"]+"|[A-Za-z0-9_.-]+)/g;
  while ((m = memPattern.exec(working)) !== null) {
    const clean = m[1].replace(/^"|"$/g, '');
    if (!memoryQueries.includes(clean)) memoryQueries.push(clean);
  }

  if (/(?:^|\s)@web\b/i.test(working)) {
    includeWebHint = true;
  }

  return {
    slashCommand,
    cleanedPrompt: working || prompt.trim(),
    filePaths,
    symbolNames,
    memoryQueries,
    includeWebHint,
  };
}

export interface SessionStateCheckpoint {
  runId: string;
  generatedAt: string;
  activeFiles: string[];
  verifiedCommands: string[];
  failedCommands: Array<{ command: string; errorExcerpt: string }>;
  unresolvedIssues: string[];
  completedTasks: string[];
  pendingTasks: string[];
  decisions: string[];
  summaryMarkdown: string;
}

/**
 * Lossless pre-compaction state sink: captures concrete files, failing stack traces,
 * verified commands, and task status before context trimming or run completion.
 */
export function buildSessionStateCheckpoint(params: {
  runId: string;
  modifiedFiles: string[];
  commands: Array<{ command: string; status: string; outputExcerpt: string }>;
  tasks: Array<{ title: string; status: string; unresolvedIssues?: string[] }>;
  decisions?: string[];
}): SessionStateCheckpoint {
  const activeFiles = Array.from(new Set(params.modifiedFiles)).slice(0, 60);
  const verifiedCommands = params.commands
    .filter((c) => c.status === 'tests_passed')
    .map((c) => c.command)
    .slice(-10);
  const failedCommands = params.commands
    .filter((c) => c.status === 'tests_failed' || c.status === 'command_failed' || c.status === 'timed_out')
    .slice(-6)
    .map((c) => ({
      command: c.command,
      errorExcerpt: c.outputExcerpt.trim().slice(-400),
    }));
  const unresolvedIssues = Array.from(
    new Set(params.tasks.flatMap((t) => t.unresolvedIssues ?? []).filter(Boolean))
  ).slice(0, 20);
  const completedTasks = params.tasks
    .filter((t) => t.status === 'integrated' || t.status === 'accepted')
    .map((t) => t.title);
  const pendingTasks = params.tasks
    .filter((t) => !['integrated', 'accepted', 'cancelled'].includes(t.status))
    .map((t) => `${t.title} (${t.status})`);
  const decisions = (params.decisions ?? []).filter(Boolean).slice(0, 12);

  const sections = [
    `## Session State Checkpoint (${params.runId})`,
    activeFiles.length > 0 ? `- **Modified / Active Files**: ${activeFiles.join(', ')}` : '',
    completedTasks.length > 0 ? `- **Completed Tasks**: ${completedTasks.join('; ')}` : '',
    pendingTasks.length > 0 ? `- **Pending / Open Tasks**: ${pendingTasks.join('; ')}` : '',
    verifiedCommands.length > 0 ? `- **Verified Passing Commands**: ${verifiedCommands.join('; ')}` : '',
    failedCommands.length > 0
      ? `- **Recent Failures Preserved**:\n${failedCommands.map((f) => `  - \`${f.command}\`: ${f.errorExcerpt.replace(/\s+/g, ' ')}`).join('\n')}`
      : '',
    unresolvedIssues.length > 0 ? `- **Unresolved Findings**: ${unresolvedIssues.join('; ')}` : '',
    decisions.length > 0 ? `- **Key Decisions**: ${decisions.join('; ')}` : '',
  ].filter(Boolean);

  return {
    runId: params.runId,
    generatedAt: new Date().toISOString(),
    activeFiles,
    verifiedCommands,
    failedCommands,
    unresolvedIssues,
    completedTasks,
    pendingTasks,
    decisions,
    summaryMarkdown: sections.join('\n'),
  };
}

const INSTRUCTION_FILENAMES = ['AGENTS.md', 'CLAUDE.md', '.cursorrules', '.github/copilot-instructions.md'];

/**
 * Discovers project instruction files (AGENTS.md, CLAUDE.md, .cursorrules) and combines
 * them with project-level instruction settings for coordinator and worker prompts.
 */
export function extractAgentInstructions(
  files: Array<{ path: string; content: string }>,
  projectInstructions = ''
): string {
  const parts: string[] = [];
  if (projectInstructions.trim()) {
    parts.push(`[Workspace Instructions]\n${projectInstructions.trim()}`);
  }
  const byLower = new Map(files.map((f) => [f.path.toLowerCase(), f]));
  for (const name of INSTRUCTION_FILENAMES) {
    const match = byLower.get(name.toLowerCase());
    if (match && match.content.trim()) {
      parts.push(`[${match.path}]\n${match.content.trim().slice(0, 6000)}`);
    }
  }
  return parts.join('\n\n');
}

export interface DreamTeamProposal {
  name: string;
  roleIds: string[];
  modelRouteId: string;
  modelDisplayName: string;
  providerId: string;
  connectionLabel: string;
  tools: string[];
  isCoordinator: boolean;
  costHint: string;
  explanation: string;
}

/**
 * Automatically staffs an optimal multi-model Dream Team from all active connected routes.
 * Spreads roles across diverse models/providers when available, and assigns QA/Review
 * to a distinct model/provider (Cross-Model Adversarial Verification) whenever >= 2 exist.
 */
export function autoSelectDreamTeamRoutes(params: {
  models: ModelCatalogEntry[];
  roles: RoleTemplate[];
  weights: Record<string, RecommendationSelectorConfig>;
  discoveryRules?: ModelDiscoveryRules;
  crossModelAdversarial?: boolean;
}): DreamTeamProposal[] {
  const { models, roles, weights, discoveryRules, crossModelAdversarial = true } = params;
  const activePool = models.filter((m) => m.available);
  if (activePool.length === 0) return [];

  const rankFor = (selectorKey: string, role?: RoleTemplate) => {
    const cfg = weights[selectorKey] ?? Object.values(weights)[0];
    return [...activePool]
      .map((m) => ({
        model: m,
        rec: scoreModelForSelector(m, selectorKey, cfg, role),
        prefRank: getModelPreferenceRank(m.providerId, m.providerModelId, discoveryRules),
      }))
      .sort((a, b) => b.rec.score - a.rec.score || a.prefRank - b.prefRank);
  };

  const pickBest = (
    ranked: ReturnType<typeof rankFor>,
    avoidModels: Set<string>,
    avoidProviders: Set<string>
  ) => {
    return (
      ranked.find((r) => !avoidProviders.has(r.model.providerId) && !avoidModels.has(r.model.routeId)) ??
      ranked.find((r) => !avoidModels.has(r.model.routeId)) ??
      ranked[0]
    );
  };

  const toCostHint = (m: ModelCatalogEntry) =>
    m.pricingCategory === 'free'
      ? 'Free ($0/$0)'
      : m.pricingCategory === 'paid' && m.inputPricePerM && m.outputPricePerM
      ? `$${m.inputPricePerM}/$${m.outputPricePerM} per 1M`
      : 'Live route';

  const roleById = (id: string) => roles.find((r) => r.id === id) ?? roles[0];

  const coordRole = roleById('coordinator');
  const coordChoice = rankFor('planning', coordRole)[0];

  const builderRole = roleById('fullstack');
  const builderRanked = rankFor('coding', builderRole);
  const builderChoice =
    activePool.length > 1
      ? pickBest(builderRanked, new Set(), new Set([coordChoice.model.providerId]))
      : builderRanked[0];

  const usedBuilderRoutes = new Set([builderChoice.model.routeId]);
  const usedBuilderProviders = new Set([builderChoice.model.providerId]);

  const proposals: DreamTeamProposal[] = [
    {
      name: 'Lead Architect',
      roleIds: [coordRole?.id ?? 'coordinator'],
      modelRouteId: coordChoice.model.routeId,
      modelDisplayName: coordChoice.model.displayName,
      providerId: coordChoice.model.providerId,
      connectionLabel: coordChoice.model.connectionLabel,
      tools: coordRole?.defaultTools ?? ['list_files', 'read_file', 'search_files', 'publish_contract', 'read_sync_updates'],
      isCoordinator: true,
      costHint: toCostHint(coordChoice.model),
      explanation: `${coordChoice.rec.confidenceLabel}: ${coordChoice.rec.reasons.join('; ')}`,
    },
    {
      name: 'Full-Stack Builder',
      roleIds: [builderRole?.id ?? 'fullstack'],
      modelRouteId: builderChoice.model.routeId,
      modelDisplayName: builderChoice.model.displayName,
      providerId: builderChoice.model.providerId,
      connectionLabel: builderChoice.model.connectionLabel,
      tools: builderRole?.defaultTools ?? ['list_files', 'read_file', 'edit_file', 'write_file', 'grep_search', 'repo_map', 'run_command', 'submit_task'],
      isCoordinator: false,
      costHint: toCostHint(builderChoice.model),
      explanation: `${builderChoice.rec.confidenceLabel}: ${builderChoice.rec.reasons.join('; ')}`,
    },
  ];

  // Add second builder specialization if at least 2 distinct routes exist
  if (activePool.length >= 2) {
    const backendRole = roleById('backend');
    const backendChoice = pickBest(
      rankFor('coding', backendRole),
      usedBuilderRoutes,
      usedBuilderProviders
    );
    usedBuilderRoutes.add(backendChoice.model.routeId);
    usedBuilderProviders.add(backendChoice.model.providerId);
    proposals.push({
      name: 'Systems & Backend',
      roleIds: [backendRole?.id ?? 'backend'],
      modelRouteId: backendChoice.model.routeId,
      modelDisplayName: backendChoice.model.displayName,
      providerId: backendChoice.model.providerId,
      connectionLabel: backendChoice.model.connectionLabel,
      tools: backendRole?.defaultTools ?? ['list_files', 'read_file', 'edit_file', 'write_file', 'grep_search', 'repo_map', 'run_command', 'submit_task'],
      isCoordinator: false,
      costHint: toCostHint(backendChoice.model),
      explanation: `${backendChoice.rec.confidenceLabel}: ${backendChoice.rec.reasons.join('; ')}`,
    });
  }

  const reviewRole = roleById('review');
  const reviewRanked = rankFor('reviewing', reviewRole);
  const reviewChoice = crossModelAdversarial
    ? pickBest(reviewRanked, new Set([builderChoice.model.routeId]), new Set([builderChoice.model.providerId]))
    : reviewRanked[0];

  proposals.push({
    name: 'Adversarial QA Reviewer',
    roleIds: [reviewRole?.id ?? 'review'],
    modelRouteId: reviewChoice.model.routeId,
    modelDisplayName: reviewChoice.model.displayName,
    providerId: reviewChoice.model.providerId,
    connectionLabel: reviewChoice.model.connectionLabel,
    tools: reviewRole?.defaultTools ?? ['list_files', 'read_file', 'grep_search', 'repo_map', 'read_sync_updates'],
    isCoordinator: false,
    costHint: toCostHint(reviewChoice.model),
    explanation:
      reviewChoice.model.routeId !== builderChoice.model.routeId
        ? `Cross-model verification (${reviewChoice.model.displayName} vs ${builderChoice.model.displayName})`
        : `${reviewChoice.rec.confidenceLabel}: ${reviewChoice.rec.reasons.join('; ')}`,
  });

  return proposals;
}

export function deriveChatTitleFromPrompt(prompt: string): string {
  const cleaned = prompt
    .replace(/^\/[a-zA-Z0-9_-]+\s*/, '')
    .replace(/@[a-zA-Z0-9_./:-]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'Quick Chat';
  if (cleaned.length <= 48) return cleaned;
  const cut = cleaned.slice(0, 48);
  const lastSpace = cut.lastIndexOf(' ');
  return `${lastSpace > 20 ? cut.slice(0, lastSpace) : cut}…`;
}

const TITLE_ACRONYMS = new Set(['api', 'ui', 'ux', 'pwa', 'sql', 'sqlite', 'saas', 'ai', 'crm', 'cms', 'erp', 'sdk', 'cli']);
const TITLE_CLAUSE_BREAKS = new Set(['with', 'featuring', 'using', 'including', 'that', 'which', 'where']);
const TITLE_TRAILING_STOPS = new Set([
  'with', 'and', 'or', 'for', 'to', 'of', 'in', 'on', 'at', 'by', 'from', 'as', 'into',
  'the', 'a', 'an', 'via', 'using', 'featuring', 'including', 'that', 'which', 'is', 'are',
]);

export function deriveProjectTitleFromPrompt(prompt: string): string {
  const cleaned = prompt
    .replace(/^\/[a-zA-Z0-9_-]+\s*/, '')
    .replace(/@[a-zA-Z0-9_./:-]+/g, '')
    .replace(/^(?:please\s+|can you\s+|could you\s+|help me\s+|i want to\s+|how (?:should|can|do) (?:i|we|you)\s+|build me\s+|build\s+|create\s+|make\s+|design\s+|generate\s+|develop\s+)+/i, '')
    .replace(/^(a|an|the)\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'Workspace Project';

  const rawWords = cleaned.split(' ').filter(Boolean);
  const picked: string[] = [];
  for (const raw of rawWords) {
    const bare = raw.replace(/^[("'[]+|[)"'\],.!?:;]+$/g, '');
    if (!bare) continue;
    const lower = bare.toLowerCase();
    if (picked.length >= 3 && TITLE_CLAUSE_BREAKS.has(lower)) {
      break;
    }
    picked.push(bare);
    if (picked.length >= 5) break;
  }

  while (picked.length > 1 && TITLE_TRAILING_STOPS.has(picked[picked.length - 1].toLowerCase())) {
    picked.pop();
  }

  if (picked.length === 0) return 'Workspace Project';
  const formatted = picked
    .map((word, idx) => {
      const lower = word.toLowerCase();
      if (TITLE_ACRONYMS.has(lower)) return lower.toUpperCase();
      if (idx > 0 && (lower === 'and' || lower === 'of' || lower === 'for' || lower === 'in')) return lower;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');

  return formatted.length <= 48 ? formatted : `${formatted.slice(0, 45).trimEnd()}…`;
}

export function deriveUniqueProjectName(baseName: string, existingNames: string[]): string {
  const cleanBase = String(baseName || '').trim() || 'Workspace Project';
  const used = new Set(existingNames.map((n) => String(n || '').trim().toLowerCase()).filter(Boolean));
  if (!used.has(cleanBase.toLowerCase())) return cleanBase;
  let suffix = 2;
  while (used.has(`${cleanBase} ${suffix}`.toLowerCase())) {
    suffix += 1;
  }
  return `${cleanBase} ${suffix}`;
}

export interface BlockedTaskPropagation {
  taskId: string;
  blockingTaskId: string;
  blockingTaskTitle: string;
  blockingStatus: TaskNode['status'];
}

const TERMINAL_UNSATISFIED_STATUSES = new Set<TaskNode['status']>(['failed', 'cancelled', 'stopped_at_limit']);
const PENDING_TASK_STATUSES = new Set<TaskNode['status']>(['proposed', 'ready', 'revision_required', 'waiting_dependency']);

/**
 * Finds all pending/ready/revision_required tasks whose direct or transitive dependencies
 * have terminated unsuccessfully ('failed', 'cancelled', or 'stopped_at_limit'),
 * preventing infinite dispatch loops in the task DAG scheduler.
 */
export function findBlockedDependentTasks(tasks: TaskNode[]): BlockedTaskPropagation[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const blockerByTaskId = new Map<string, { id: string; title: string; status: TaskNode['status'] }>();

  for (const t of tasks) {
    if (TERMINAL_UNSATISFIED_STATUSES.has(t.status)) {
      blockerByTaskId.set(t.id, { id: t.id, title: t.title, status: t.status });
    }
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const t of tasks) {
      if (blockerByTaskId.has(t.id)) continue;
      if (!PENDING_TASK_STATUSES.has(t.status)) continue;
      for (const depId of t.dependencies) {
        const depBlocker = blockerByTaskId.get(depId);
        if (depBlocker) {
          blockerByTaskId.set(t.id, depBlocker);
          changed = true;
          break;
        }
        const depNode = byId.get(depId);
        if (!depNode) {
          blockerByTaskId.set(t.id, { id: depId, title: depId, status: 'failed' });
          changed = true;
          break;
        }
      }
    }
  }

  const results: BlockedTaskPropagation[] = [];
  for (const t of tasks) {
    if (!PENDING_TASK_STATUSES.has(t.status)) continue;
    const blocker = blockerByTaskId.get(t.id);
    if (blocker) {
      results.push({
        taskId: t.id,
        blockingTaskId: blocker.id,
        blockingTaskTitle: blocker.title,
        blockingStatus: blocker.status,
      });
    }
  }
  return results;
}

export interface VerificationCommandPlan {
  command: string | null;
  kind: 'tests' | 'build' | 'skip';
  reason?: string;
}

/**
 * Chooses the appropriate post-integration verification command for a runtime profile
 * based on actual files in `dir`, avoiding npm's placeholder `"Error: no test specified"`
 * failure and running compile checks before test suites exist.
 */
export function resolveVerificationCommandForFiles(params: {
  profile: Pick<RuntimeProfile, 'id' | 'testCommand' | 'buildCommand'>;
  dir: string;
  files: Array<{ path: string; content?: string | Buffer; isBinary?: boolean }>;
  hasNodeModules?: boolean;
}): VerificationCommandPlan {
  const { profile, dir, files, hasNodeModules = false } = params;
  const normDir = dir === '.' ? '' : dir.replace(/^\/+|\/+$/g, '') + '/';
  const scoped = normDir
    ? files
        .filter((f) => f.path.startsWith(normDir))
        .map((f) => ({
          path: f.path.slice(normDir.length),
          text: f.isBinary || typeof f.content !== 'string' ? '' : f.content,
        }))
    : files.map((f) => ({
        path: f.path,
        text: f.isBinary || typeof f.content !== 'string' ? '' : f.content,
      }));

  const byLower = new Map(scoped.map((f) => [f.path.toLowerCase(), f.text]));

  if (profile.id === 'node-typescript') {
    const pkgRaw = byLower.get('package.json');
    if (pkgRaw !== undefined) {
      try {
        const pkg = JSON.parse(pkgRaw) as {
          scripts?: Record<string, string>;
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
        };
        const scripts = pkg.scripts ?? {};
        const hasDeps =
          Object.keys(pkg.dependencies ?? {}).length > 0 ||
          Object.keys(pkg.devDependencies ?? {}).length > 0;
        const installPrefix = hasDeps && !hasNodeModules ? 'npm install --no-audit --no-fund && ' : '';
        const testScript = (scripts.test || '').trim();
        const isPlaceholderTest =
          !testScript ||
          /no test specified/i.test(testScript) ||
          /^exit\s+0$/i.test(testScript);

        if (!isPlaceholderTest) {
          return {
            command: `${installPrefix}${profile.testCommand || 'npm test'}`,
            kind: 'tests',
          };
        }
        if (scripts.build && scripts.build.trim()) {
          return {
            command: `${installPrefix}${profile.buildCommand || 'npm run build'}`,
            kind: 'build',
            reason: 'package.json defines a build script without a non-placeholder test script.',
          };
        }
        return {
          command: null,
          kind: 'skip',
          reason: 'package.json does not define tests or a build script yet.',
        };
      } catch {
        return {
          command: null,
          kind: 'skip',
          reason: 'Malformed package.json skipped during test discovery.',
        };
      }
    }

    // Plain JS/TS files without package.json (for example static web script.js alongside index.html)
    const hasPlainNodeTest = scoped.some((f) => /\.(test|spec)\.[cm]?[jt]sx?$/i.test(f.path));
    if (hasPlainNodeTest) {
      return { command: 'node --test', kind: 'tests' };
    }
    return {
      command: null,
      kind: 'skip',
      reason: 'No package.json or JS/TS test files found for Node verification.',
    };
  }

  if (profile.id === 'python') {
    const hasPythonTests = scoped.some(
      (f) =>
        /(?:^|\/)(?:test_[^/]+\.py|[^/]+_test\.py)$/i.test(f.path) ||
        /(?:^|\/)tests?\/[^/]+\.py$/i.test(f.path) ||
        (/\bunittest\.main\b|\bimport\s+unittest\b|\bimport\s+pytest\b/.test(f.text) && f.path.endsWith('.py'))
    );
    if (hasPythonTests && profile.testCommand) {
      return { command: profile.testCommand, kind: 'tests' };
    }
    if (profile.buildCommand) {
      return {
        command: profile.buildCommand,
        kind: 'build',
        reason: 'No Python test files present yet; verifying syntax compilation.',
      };
    }
  }

  if (profile.id === 'c-cpp-make') {
    const makefile = byLower.get('makefile') ?? byLower.get('gnumakefile');
    if (!makefile) {
      return { command: null, kind: 'skip', reason: 'No Makefile present yet.' };
    }
    if (/^test\s*:/m.test(makefile) && profile.testCommand) {
      return { command: profile.testCommand, kind: 'tests' };
    }
    return { command: profile.buildCommand || 'make', kind: 'build' };
  }

  const fallbackCmd = profile.testCommand || profile.buildCommand || null;
  return {
    command: fallbackCmd,
    kind: fallbackCmd ? (profile.testCommand ? 'tests' : 'build') : 'skip',
  };
}

export function normalizeExecutionDiscipline(val: unknown): ExecutionDiscipline {
  if (val === 'strict_adhesion' || val === 'ai_reasoning' || val === 'both') {
    return val;
  }
  return 'both';
}

export function resolveDisciplineModelSettings(
  discipline: ExecutionDiscipline,
  providerModelId: string
): { temperature: number; geminiThinkingBudget: number | null } {
  const lower = (providerModelId || '').toLowerCase();
  const supportsThinkingBudget =
    lower.includes('gemini-2.5') ||
    lower.includes('gemini-3') ||
    lower.includes('gemini-4');

  if (discipline === 'strict_adhesion') {
    return {
      temperature: 0.1,
      geminiThinkingBudget: supportsThinkingBudget ? 0 : null,
    };
  }
  if (discipline === 'ai_reasoning') {
    return {
      temperature: 0.4,
      geminiThinkingBudget: supportsThinkingBudget ? 4096 : null,
    };
  }
  return {
    temperature: 0.2,
    geminiThinkingBudget: supportsThinkingBudget ? 2048 : null,
  };
}

export function buildExecutionDisciplineDirectives(
  discipline: ExecutionDiscipline,
  role: 'coordinator' | 'worker' | 'reviewer'
): string {
  if (discipline === 'strict_adhesion') {
    if (role === 'coordinator') {
      return [
        'EXECUTION MODE — STRICT PROMPT ADHESION:',
        '- Follow every literal requirement, filename, tech stack, schema, and constraint requested by the user.',
        '- Do NOT add unrequested features, extra pages, speculative frameworks, or scope creep.',
      ].join('\n');
    }
    if (role === 'reviewer') {
      return [
        'REVIEW MODE — STRICT PROMPT ADHESION:',
        '- Treat any missing explicit requirement, renamed path/API, or unrequested scope expansion as a high-severity finding.',
      ].join('\n');
    }
    return [
      'EXECUTION MODE — STRICT PROMPT ADHESION:',
      '- Follow the prompt specification, exact file paths, identifiers, UI behavior, and constraints verbatim.',
      '- Do NOT invent unrequested dependencies, extra sections, or alternative designs not asked for.',
    ].join('\n');
  }

  if (discipline === 'ai_reasoning') {
    if (role === 'coordinator') {
      return [
        'EXECUTION MODE — DEEP AI REASONING:',
        '- Reason carefully about architecture boundaries, edge cases, error handling, failure recovery, and verification before finalizing tasks.',
      ].join('\n');
    }
    if (role === 'reviewer') {
      return [
        'REVIEW MODE — DEEP AI REASONING:',
        '- Reason deeply through race conditions, security boundaries, edge cases, and runtime regressions across files.',
      ].join('\n');
    }
    return [
      'EXECUTION MODE — DEEP AI REASONING:',
      '- Think deeply through architecture, edge cases, validation, and runtime invariants before writing code, and verify with thorough tests.',
    ].join('\n');
  }

  // 'both'
  if (role === 'coordinator') {
    return [
      'EXECUTION MODE — BOTH (STRICT PROMPT ADHESION + DEEP AI REASONING):',
      '- Reason deeply about architecture, data flow, edge cases, and testability STRICTLY inside the user\'s exact requirements.',
      '- Never invent unrequested features or rename requested artifacts; ensure every explicit detail in the prompt is covered cleanly.',
    ].join('\n');
  }
  if (role === 'reviewer') {
    return [
      'REVIEW MODE — BOTH (STRICT PROMPT ADHESION + DEEP AI REASONING):',
      '- Verify BOTH strict literal compliance with every prompt requirement/path/contract AND deep correctness (edge cases, runtime bugs, security).',
    ].join('\n');
  }
  return [
    'EXECUTION MODE — BOTH (STRICT PROMPT ADHESION + DEEP AI REASONING):',
    '- Apply deep engineering reasoning to handle edge cases, clean architecture, and reliability while strictly adhering verbatim to every prompt requirement, filename, and constraint.',
  ].join('\n');
}

const RECOVERABLE_TASK_STATUSES = new Set<TaskNode['status']>([
  'failed',
  'stopped_at_limit',
  'cancelled',
  'running',
  'assigned',
  'waiting_dependency',
  'waiting_tool',
  'waiting_approval',
  'review_verification',
  'revision_required',
  'submitted',
  'proposed',
]);

/**
 * Determines whether a task should be reset to 'ready' or 'waiting_dependency' during run state recovery,
 * preserving already-integrated and accepted tasks untouched and respecting unfinished prerequisite tasks.
 */
export function computeTaskRecoveryResetStatus(
  currentStatus: TaskNode['status'],
  hasUnfinishedDependencies = false
): 'ready' | 'waiting_dependency' | null {
  if (currentStatus === 'integrated' || currentStatus === 'accepted') {
    return null;
  }
  if (currentStatus === 'ready') {
    return hasUnfinishedDependencies ? 'waiting_dependency' : null;
  }
  if (!RECOVERABLE_TASK_STATUSES.has(currentStatus)) {
    return null;
  }
  return hasUnfinishedDependencies ? 'waiting_dependency' : 'ready';
}

export type ChatActionIntent = 'chat' | 'promote_to_build' | 'direct_build';

/**
 * Classifies whether a user prompt sent while the composer is in Chat mode is:
 * - 'promote_to_build': explicitly asking to turn the current discussion/code into a project or build it now
 * - 'direct_build': an imperative command to build/create a full app/website/service/project
 * - 'chat': a question, greeting, explanation, architecture discussion, or small snippet request
 */
export function detectChatActionIntent(
  prompt: string,
  context: { hasHistory: boolean; inProject?: boolean }
): ChatActionIntent {
  const raw = (prompt || '').trim();
  if (!raw || raw.startsWith('/')) return 'chat';
  const lower = raw.toLowerCase().replace(/\s+/g, ' ');

  // 1. Explicit project-creation / promote-and-build directives (always trigger project + build!)
  const explicitProjectPromotePatterns = [
    /\b(?:make|turn|convert|save)\s+(?:it|this|that|the\s+(?:code|chat|app|idea|discussion))?\s*(?:into|to|as)?\s*(?:a\s+)?project\b/i,
    /\b(?:create|start|open|setup|set\s+up)\s+(?:a\s+|the\s+)?project\s*(?:for\s+(?:it|this)|from\s+(?:it|this)|now)?\b/i,
    /^(?:please\s+|can you\s+|could you\s+|now\s+|just\s+|ok(?:ay)?[,\s]+|yes[,\s]+)*(?:make|turn)\s+(?:it|this)\s+(?:a\s+)?project\b/i,
  ];
  if (explicitProjectPromotePatterns.some((re) => re.test(lower))) {
    return 'promote_to_build';
  }

  // 2. Short build-followups when conversation already exists (or inside an existing project)
  if (context.hasHistory || context.inProject) {
    const followUpBuildPatterns = [
      /^(?:ok(?:ay)?[,\s]+|yes[,\s]+|yeah[,\s]+|please\s+|now\s+|go ahead(?:\s+and)?\s+|can you\s+)*(?:build|implement|create|generate|write|apply|ship|scaffold)\s+(?:it|this|that|the\s+(?:app|files?|code|project|solution)|these\s+files?)\s*(?:now|please|for real|directly|into\s+(?:a\s+)?project)?[.!?]*$/i,
      /^(?:start|run|launch|trigger)\s+(?:the\s+|a\s+)?build[.!?]*$/i,
    ];
    if (followUpBuildPatterns.some((re) => re.test(lower))) {
      return 'promote_to_build';
    }
  }

  // 3. Questions / explanations / snippet-only requests stay in Chat mode
  const isHowWhatWhyQuestion =
    /^(?:what|who|why|when|where|which|how|explain|describe|compare|summarize|define|tell\s+me|what's|whats|who's|is\s+it|are\s+there|do\s+you|does\s+|did\s+|can\s+you\s+(?:explain|tell|describe|compare|summarize|show))/i.test(
      lower
    );

  const isSnippetOnlyRequest =
    /\b(?:snippet|one-?liner|example\s+only|explain\s+with|in\s+chat|without\s+(?:a\s+|creating\s+a\s+)?project|just\s+show\s+me|write\s+(?:me\s+)?a\s+(?:quick\s+|simple\s+)?(?:function|regex|script|query|command))\b/i.test(
      lower
    );

  if (isHowWhatWhyQuestion || isSnippetOnlyRequest) {
    return 'chat';
  }

  // 4. Direct imperative (or polite "can you build me...") app/project-building prompt
  const directAppBuildPattern =
    /^(?:please\s+|now\s+|let's\s+|(?:can|could|would)\s+you\s+(?:please\s+)?)?(?:build|create|make|develop|scaffold|generate)\s+(?:me\s+|us\s+)?(?:a|an|the|full|complete|working|live)?[\w\s-]{0,60}\b(?:app|application|website|web\s*app|webapp|site|landing\s+page|portfolio|dashboard|platform|portal|store|shop|blog|game|tracker|manager|clone|crm|erp|saas|api|backend|frontend|fullstack|full-stack|service|tool|system)\b/i;

  if (directAppBuildPattern.test(lower)) {
    return context.inProject ? 'promote_to_build' : 'direct_build';
  }

  return 'chat';
}

/**
 * Shared system prompt for Chat mode (Home Quick Chat & Project Chat) ensuring replies speak
 * cleanly as Universal Agent Bridge and never fabricate file writes or pretend Chat can build projects.
 */
export function buildAssistantChatSystemPrompt(params: {
  appName?: string;
  activeModelId?: string;
  projectContext?: {
    name: string;
    goal: string;
    instructions?: string;
    repoMapOutline?: Array<{ path: string; lineCount: number; symbols: string[] }>;
    mentionedFilesContext?: string[];
    rankedHits?: Array<{ path: string; snippets: Array<{ excerpt: string }> }>;
    filePathsSummary?: string[];
  };
}): string {
  const appName = params.appName || 'Universal Agent Bridge';
  const identityBlock = [
    `You are ${appName} (Agent Bridge), an AI multi-agent software engineering platform and workspace assistant.`,
    `IDENTITY RULES:`,
    `- Always speak as ${appName}. NEVER introduce yourself as an underlying vendor model or third-party product (do NOT say "I am ERNIE Bot", "built by Baidu on PaddlePaddle", "I am Claude", "I am Gemini", or "I am ChatGPT").`,
    `- Only mention the active backing model route (${params.activeModelId || 'configured workspace route'}) if the user explicitly asks which model/provider is currently selected, and even then frame it as: "I'm ${appName}, currently running on <model>."`,
    `- Your real capabilities inside ${appName}: conversational Q&A, multi-agent planning & building across languages in isolated branch sandboxes, automated test/build verification, cross-model code review, live app previews, deployments, and automatic failover across connected API keys.`,
    `CHAT MODE BOUNDARIES (STRICT HONESTY):`,
    `- You are currently in read-only Chat mode. In Chat mode you CANNOT create projects, write files to the workspace, run build commands, or launch live previews.`,
    `- NEVER pretend to create a project or write files in chat, NEVER claim "so you can preview it instantly" for plain code blocks, and NEVER ask "Want me to write these files straight into a project?".`,
    `- If the user asks you to create a project or build a multi-file application while in Chat mode, tell them concisely in 1-2 sentences to use Build mode (or click "Create project & build") so the agent team creates the real workspace, writes files, runs tests, and launches a preview.`,
  ].join('\n');

  if (!params.projectContext) {
    return [
      identityBlock,
      `Answer greetings, general questions, architecture discussions, debugging questions, or small code questions directly, accurately, and concisely.`,
    ].join('\n\n');
  }

  const pc = params.projectContext;
  const contextLines = [
    `ACTIVE PROJECT CONTEXT:`,
    `Project Name: ${pc.name}`,
    `Project Goal: ${pc.goal}`,
    pc.instructions ? `Project Instructions: ${pc.instructions}` : '',
    pc.repoMapOutline && pc.repoMapOutline.length > 0
      ? `Repository Outline:\n${pc.repoMapOutline
          .map((r) => `- ${r.path} (${r.lineCount}L)${r.symbols.length ? `: ${r.symbols.slice(0, 8).join(', ')}` : ''}`)
          .join('\n')}`
      : pc.filePathsSummary && pc.filePathsSummary.length > 0
      ? `Current Workspace Files: ${pc.filePathsSummary.slice(0, 30).join(', ')}`
      : '',
    pc.mentionedFilesContext && pc.mentionedFilesContext.length > 0
      ? `Explicitly Referenced Files:\n${pc.mentionedFilesContext.join('\n\n')}`
      : '',
    pc.rankedHits && pc.rankedHits.length > 0
      ? `Relevant Code Excerpts:\n${pc.rankedHits
          .map((h) => `--- ${h.path} ---\n${h.snippets.map((s) => s.excerpt).join('\n')}`)
          .join('\n\n')}`
      : '',
  ].filter(Boolean);

  return [
    identityBlock,
    contextLines.join('\n\n'),
    `Answer questions, brainstorming, and code guidance clearly and concisely, grounded in the actual workspace files above.`,
  ].join('\n\n');
}

/**
 * Resolves the concrete project goal when promoting a quick chat into a real project.
 * If the trigger prompt is a generic command ("make it a project", "build this"), extracts
 * the actual app/feature request from prior user messages in the chat rather than naming the project "It A Project".
 */
export function resolvePromotedProjectGoal(
  triggerPrompt: string,
  chatMessages: Array<{ role: string; content: string }>,
  chatTitle?: string
): string {
  const trimmed = (triggerPrompt || '').trim();
  const isGenericPromoteCommand =
    !trimmed ||
    detectChatActionIntent(trimmed, { hasHistory: true }) === 'promote_to_build';

  if (!isGenericPromoteCommand) {
    return trimmed;
  }

  for (let i = chatMessages.length - 1; i >= 0; i--) {
    const m = chatMessages[i];
    if (m.role !== 'user') continue;
    const content = (m.content || '').trim();
    if (!content) continue;
    if (detectChatActionIntent(content, { hasHistory: false }) !== 'promote_to_build' && content.length >= 6) {
      return content;
    }
  }

  if (chatTitle && chatTitle.trim() && chatTitle.trim().toLowerCase() !== 'quick chat') {
    return chatTitle.trim();
  }

  return trimmed || 'Workspace Project';
}

export interface BuildToolEnforcementResult {
  action: 'allow_finish' | 'nudge' | 'fail';
  message?: string;
}

/**
 * Prevents Build mode agents from silently exiting with plain prose / markdown code blocks
 * instead of actually calling write_file/edit_file, verifying, and calling submit_task.
 */
export function evaluateBuildToolEnforcement(params: {
  mode: 'plan' | 'build';
  toolCallsCount: number;
  fileMutationsInAttempt: number;
  proseNudgesUsed: number;
  maxProseNudges?: number;
  isLastTurn: boolean;
}): BuildToolEnforcementResult {
  if (params.mode !== 'build' || params.toolCallsCount > 0) {
    return { action: 'allow_finish' };
  }

  const maxNudges = params.maxProseNudges ?? 2;
  if (params.fileMutationsInAttempt === 0) {
    if (!params.isLastTurn && params.proseNudgesUsed < maxNudges) {
      return {
        action: 'nudge',
        message:
          'You replied with text without creating or editing any files. In Build mode you MUST use write_file or edit_file to implement the code in your sandbox, verify with run_command, and call submit_task.',
      };
    }
    return {
      action: 'fail',
      message: 'Build agent stopped with prose and made zero file changes in the workspace.',
    };
  }

  if (!params.isLastTurn && params.proseNudgesUsed < maxNudges) {
    return {
      action: 'nudge',
      message: 'Run your verification command with run_command and call submit_task to submit your modified files.',
    };
  }

  return { action: 'allow_finish' };
}

