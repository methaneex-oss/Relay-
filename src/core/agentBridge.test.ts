import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAdapterCliArgs,
  buildBridgeDaemonCommand,
  buildBridgeJobPrompt,
  buildDefaultLaneBranch,
  buildHandoffSummary,
  buildLlamaLaunchCommand,
  canTransitionBridgeJobStatus,
  computeWorkerOnlineStatus,
  sanitizeAdapterList,
  sanitizeBranchSlug,
} from './agentBridge';

test('sanitizeAdapterList keeps unique allowlisted adapters only', () => {
  assert.deepEqual(
    sanitizeAdapterList(['claude_code', 'rm -rf /', 'openai_codex', 'claude_code', 'llama_cpp', 42]),
    ['claude_code', 'openai_codex', 'llama_cpp']
  );
});

test('computeWorkerOnlineStatus classifies online, stale, and offline thresholds', () => {
  const now = Date.parse('2026-12-19T12:00:00.000Z');
  assert.equal(computeWorkerOnlineStatus('2026-12-19T11:59:45.000Z', now), 'online');
  assert.equal(computeWorkerOnlineStatus('2026-12-19T11:59:00.000Z', now), 'stale');
  assert.equal(computeWorkerOnlineStatus('2026-12-19T11:55:00.000Z', now), 'offline');
  assert.equal(computeWorkerOnlineStatus('not-a-date', now), 'offline');
});

test('canTransitionBridgeJobStatus blocks terminal state mutations', () => {
  assert.equal(canTransitionBridgeJobStatus('queued', 'claimed'), true);
  assert.equal(canTransitionBridgeJobStatus('claimed', 'running'), true);
  assert.equal(canTransitionBridgeJobStatus('running', 'completed'), true);
  assert.equal(canTransitionBridgeJobStatus('completed', 'running'), false);
  assert.equal(canTransitionBridgeJobStatus('cancelled', 'queued'), false);
  assert.equal(canTransitionBridgeJobStatus('failed', 'completed'), false);
});

test('buildAdapterCliArgs builds safe argv arrays without shell wrappers', () => {
  assert.deepEqual(
    buildAdapterCliArgs({ adapterId: 'claude_code', prompt: 'Fix auth bug', modelName: 'sonnet' }),
    { binary: 'claude', args: ['-p', 'Fix auth bug', '--model', 'sonnet'] }
  );
  assert.deepEqual(
    buildAdapterCliArgs({ adapterId: 'openai_codex', prompt: 'Add unit tests' }),
    { binary: 'codex', args: ['exec', 'Add unit tests'] }
  );
  assert.deepEqual(
    buildAdapterCliArgs({ adapterId: 'gemini_cli', prompt: 'Review PR', modelName: 'gemini-2.5-pro' }),
    { binary: 'gemini', args: ['-p', 'Review PR', '-m', 'gemini-2.5-pro'] }
  );
  assert.equal(buildAdapterCliArgs({ adapterId: 'llama_cpp', prompt: 'Hello' }), null);
});

test('sanitizeBranchSlug and buildDefaultLaneBranch reject unsafe characters', () => {
  assert.equal(sanitizeBranchSlug('../feat API!!'), 'feat-api');
  assert.equal(buildDefaultLaneBranch('claude_code', 'Auth UI'), 'agent/claude-auth-ui');
});

test('buildBridgeJobPrompt and buildHandoffSummary preserve cross-agent context', () => {
  const summary = buildHandoffSummary({
    laneLabel: 'Architect',
    adapterId: 'claude_code',
    branchName: 'agent/claude-arch',
    changedFiles: ['src/auth.ts', 'server.ts'],
    outputText: 'Defined JWT session contract and middleware.',
  });
  const combined = buildBridgeJobPrompt('Implement login UI', summary);
  assert.match(combined, /Architect \(Claude Code\)/);
  assert.match(combined, /src\/auth\.ts/);
  assert.match(combined, /Implement login UI/);
});

test('CLI command builders derive origin dynamically', () => {
  const daemonCmd = buildBridgeDaemonCommand({
    origin: 'https://builder.example.com/',
    adapters: ['claude_code', 'openai_codex'],
    worktree: true,
  });
  assert.match(daemonCmd, /AGENTBRIDGE_URL="https:\/\/builder\.example\.com"/);
  assert.match(daemonCmd, /--adapters claude_code,openai_codex/);
  assert.match(daemonCmd, /--worktree/);

  const llamaCmd = buildLlamaLaunchCommand({
    repoId: 'Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF',
    filename: 'qwen2.5-coder-1.5b-instruct-q4_k_m.gguf',
    port: 8080,
    contextSize: 8192,
  });
  assert.match(llamaCmd, /--repo "Qwen\/Qwen2\.5-Coder-1\.5B-Instruct-GGUF"/);
  assert.match(llamaCmd, /--port 8080/);
});
