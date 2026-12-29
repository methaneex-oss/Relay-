import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  buildRepoMemoryArgs,
  executeLocalRepoTool,
  getLocalRepoDiff,
  getLocalRepoInstructions,
  getLocalRepoLog,
  getLocalRepoStatus,
  isSecretRelativePath,
  isValidGitRef,
  listLocalRepoTree,
  readLocalRepoFile,
  resolveConfinedRepoPath,
  searchLocalRepo,
} from './localRepoTools.mjs';

const CLI_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'agentbridge.mjs');

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: number | string | null;
  result?: {
    protocolVersion?: string;
    tools?: Array<{ name: string }>;
    resources?: Array<{ uri: string }>;
    prompts?: Array<{ name: string }>;
    contents?: Array<{ uri: string; text: string }>;
    messages?: Array<{ role: string; content: { type: string; text: string } }>;
    content?: Array<{ type: string; text: string }>;
    isError?: boolean;
  };
  error?: { code: number; message: string };
}

function makeTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rf-repo-test-'));
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'node_modules', 'pkg'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'sample-target', scripts: { dev: 'vite', test: 'node --test' } }));
  fs.writeFileSync(path.join(dir, 'src', 'app.ts'), 'export const greeting = "hello relayforge";\n');
  fs.writeFileSync(path.join(dir, 'node_modules', 'pkg', 'index.js'), 'module.exports = "hello relayforge";\n');
  fs.writeFileSync(path.join(dir, '.env'), 'SECRET_KEY=super-secret-value\n');
  fs.writeFileSync(path.join(dir, '.env.example'), 'SECRET_KEY=\n');
  fs.writeFileSync(path.join(dir, 'private.pem'), '-----BEGIN PRIVATE KEY-----\n');

  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rf-outside-'));
  const outsideFile = path.join(outsideDir, 'leak.txt');
  fs.writeFileSync(outsideFile, 'outside secret');
  fs.symlinkSync(outsideFile, path.join(dir, 'escape-link.txt'));

  spawnSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  spawnSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
  spawnSync('git', ['config', 'user.name', 'Test'], { cwd: dir, stdio: 'ignore' });
  spawnSync('git', ['add', 'package.json', 'src/app.ts', '.env.example'], { cwd: dir, stdio: 'ignore' });
  spawnSync('git', ['commit', '-m', 'init sample target'], { cwd: dir, stdio: 'ignore' });

  return {
    dir,
    outsideDir,
    cleanup() {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.rmSync(outsideDir, { recursive: true, force: true });
    },
  };
}

function sendJsonRpcSequence(
  child: ChildProcessWithoutNullStreams,
  messages: Array<Record<string, unknown>>
): Promise<JsonRpcResponse[]> {
  return new Promise((resolve, reject) => {
    const responses: JsonRpcResponse[] = [];
    const expectedIds = messages.filter((m) => 'id' in m).map((m) => m.id);
    const rl = readline.createInterface({ input: child.stdout });
    const timer = setTimeout(() => {
      rl.close();
      child.kill();
      reject(new Error(`Timed out waiting for MCP responses. Got: ${JSON.stringify(responses)}`));
    }, 8000);

    rl.on('line', (line) => {
      if (!line.trim()) return;
      responses.push(JSON.parse(line) as JsonRpcResponse);
      if (responses.length >= expectedIds.length) {
        clearTimeout(timer);
        rl.close();
        child.stdin.end();
        resolve(responses);
      }
    });

    for (const msg of messages) {
      child.stdin.write(`${JSON.stringify(msg)}\n`);
    }
  });
}

test('isSecretRelativePath blocks credential files while allowing .env.example', () => {
  assert.equal(isSecretRelativePath('.env'), true);
  assert.equal(isSecretRelativePath('.env.local'), true);
  assert.equal(isSecretRelativePath('keys/prod.pem'), true);
  assert.equal(isSecretRelativePath('android.keystore'), true);
  assert.equal(isSecretRelativePath('.git/config'), true);
  assert.equal(isSecretRelativePath('.env.example'), false);
  assert.equal(isSecretRelativePath('src/app.ts'), false);
});

test('localRepoTools confine reads to caller repo and block traversal, symlinks, and secrets', () => {
  const repo = makeTempRepo();
  try {
    const status = getLocalRepoStatus(repo.dir);
    assert.equal(status.isGitRepo, true);
    assert.equal(status.git?.branch, 'main');
    assert.equal(status.git?.headMessage, 'init sample target');
    assert.ok(status.detectedStack.includes('node'));
    assert.deepEqual(status.packageScripts, ['dev', 'test']);

    const tree = listLocalRepoTree(repo.dir);
    assert.equal(tree.ok, true);
    assert.ok('files' in tree && Array.isArray(tree.files));
    const files = (tree as { ok: true; files: string[] }).files;
    assert.ok(files.includes('src/app.ts'));
    assert.ok(files.includes('.env.example'));
    assert.ok(!files.includes('.env'));
    assert.ok(!files.some((f) => f.includes('node_modules')));

    const readOk = readLocalRepoFile(repo.dir, { filePath: 'src/app.ts' });
    assert.equal(readOk.ok, true);
    const readContent = (readOk as { ok: true; content: string }).content;
    assert.ok(readContent.includes('hello relayforge'));

    assert.equal(resolveConfinedRepoPath(repo.dir, '../outside.txt', { mustExist: false }).ok, false);
    assert.equal(resolveConfinedRepoPath(repo.dir, '/etc/passwd', { mustExist: false }).ok, false);
    assert.equal(readLocalRepoFile(repo.dir, { filePath: '.env' }).ok, false);
    assert.equal(readLocalRepoFile(repo.dir, { filePath: 'private.pem' }).ok, false);
    assert.equal(readLocalRepoFile(repo.dir, { filePath: 'escape-link.txt' }).ok, false);

    const search = searchLocalRepo(repo.dir, { query: 'hello relayforge' });
    assert.equal(search.ok, true);
    const searchHits = (search as { ok: true; count: number; hits: Array<{ file: string }> }).hits;
    assert.equal((search as { ok: true; count: number }).count, 1);
    assert.equal(searchHits[0].file, 'src/app.ts');

    const mem = buildRepoMemoryArgs(repo.dir, { title: 'API style', content: 'Use REST JSON', type: 'decision' });
    assert.equal(mem.ok, true);
    const wmArgs = (mem as { ok: true; writeMemoryArgs: { tags: string[]; content: string } }).writeMemoryArgs;
    assert.ok(wmArgs.tags.some((t) => t.startsWith('repo:')));
    assert.ok(wmArgs.tags.includes('branch:main'));
    assert.ok(wmArgs.content.includes('@ main'));

    const toolRes = executeLocalRepoTool(repo.dir, 'relayforge_local_agents');
    assert.ok(toolRes && !toolRes.isError);
  } finally {
    repo.cleanup();
  }
});

test('mcp-stdio works offline with zero token against caller current repo', async () => {
  const repo = makeTempRepo();
  try {
    const child = spawn(process.execPath, [CLI_PATH, 'mcp-stdio', '--cwd', repo.dir], {
      env: { PATH: process.env.PATH || '' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const res = await sendJsonRpcSequence(child, [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'relayforge_repo_status', arguments: {} } },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'relayforge_repo_read', arguments: { filePath: '.env' } } },
    ]);

    assert.equal(res[0].result?.protocolVersion, '2025-03-26');
    const names = (res[1].result?.tools ?? []).map((t) => t.name);
    assert.ok(names.includes('relayforge_repo_status'));
    assert.ok(names.includes('relayforge_repo_read'));
    assert.ok(names.includes('relayforge_repo_search'));
    assert.ok(!names.includes('relayforge_save_repo_note'));

    const statusPayload = JSON.parse(res[2].result?.content?.[0]?.text ?? '{}') as { cwd: string; git: { branch: string } };
    assert.equal(statusPayload.cwd, fs.realpathSync(repo.dir));
    assert.equal(statusPayload.git.branch, 'main');
    assert.equal(res[3].result?.isError, true);
  } finally {
    repo.cleanup();
  }
});

test('mcp-stdio merges local current-repo tools with remote RelayForge /api/mcp and saves repo-tagged notes', async () => {
  const repo = makeTempRepo();
  const capturedCalls: Array<{ name: string; arguments: { tags: string[]; content: string } }> = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const msg = JSON.parse(body) as {
        id: number | string | null;
        method: string;
        params?: { name: string; arguments: { tags: string[]; content: string } };
      };
      if (msg.method === 'tools/list') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: msg.id,
            result: { tools: [{ name: 'write_memory', description: 'Write memory', inputSchema: { type: 'object', properties: {} } }] },
          })
        );
        return;
      }
      if (msg.method === 'tools/call' && msg.params) {
        capturedCalls.push(msg.params);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: msg.id,
            result: { content: [{ type: 'text', text: JSON.stringify({ saved: true }) }] },
          })
        );
        return;
      }
      res.writeHead(202).end();
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const child = spawn(process.execPath, [CLI_PATH, 'mcp-stdio', '--cwd', repo.dir], {
      env: {
        PATH: process.env.PATH || '',
        RELAYFORGE_URL: baseUrl,
        RELAYFORGE_TOKEN: 'rly_test_token',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const res = await sendJsonRpcSequence(child, [
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'relayforge_save_repo_note',
          arguments: { title: 'Test decision', content: 'Keep API stateless' },
        },
      },
    ]);

    const toolNames = (res[0].result?.tools ?? []).map((t) => t.name);
    assert.ok(toolNames.includes('relayforge_repo_status'));
    assert.ok(toolNames.includes('relayforge_save_repo_note'));
    assert.ok(toolNames.includes('write_memory'));
    assert.equal(capturedCalls.length, 1);
    assert.equal(capturedCalls[0].name, 'write_memory');
    assert.ok(capturedCalls[0].arguments.tags.includes('branch:main'));
    assert.ok(capturedCalls[0].arguments.content.includes('Keep API stateless'));
  } finally {
    server.close();
    repo.cleanup();
  }
});

test('localRepoTools diff, log, and instructions strip secrets and reject unsafe git refs', () => {
  const repo = makeTempRepo();
  try {
    fs.writeFileSync(path.join(repo.dir, 'AGENTS.md'), '# Sample rules\nAlways keep changes small.\n');
    fs.writeFileSync(path.join(repo.dir, 'src', 'app.ts'), 'export const greeting = "hello agents";\n');
    // Stage a tracked .env change to confirm diff strips secret sections
    spawnSync('git', ['add', '-f', '.env'], { cwd: repo.dir, stdio: 'ignore' });
    spawnSync('git', ['commit', '-m', 'track env fixture'], { cwd: repo.dir, stdio: 'ignore' });
    fs.writeFileSync(path.join(repo.dir, '.env'), 'SECRET_KEY=leaked-new-secret\n');

    assert.equal(isValidGitRef('HEAD~1'), true);
    assert.equal(isValidGitRef('main...HEAD'), true);
    assert.equal(isValidGitRef('--output=/tmp/evil'), false);
    assert.equal(isValidGitRef('HEAD; rm -rf /'), false);

    const diffBad = getLocalRepoDiff(repo.dir, { ref: '--stat' });
    assert.equal(diffBad.ok, false);

    const diff = getLocalRepoDiff(repo.dir, {});
    assert.equal(diff.ok, true);
    if (diff.ok) {
      const diffText = diff.diff ?? '';
      const redacted = diff.redactedFiles ?? [];
      assert.ok(diffText.includes('hello agents'));
      assert.ok(!diffText.includes('leaked-new-secret'));
      assert.ok(redacted.includes('.env'));
    }

    const log = getLocalRepoLog(repo.dir, { limit: 5 });
    assert.equal(log.ok, true);
    if (log.ok) {
      assert.equal(log.count, 2);
      assert.equal(log.commits[0].subject, 'track env fixture');
    }

    const instr = getLocalRepoInstructions(repo.dir);
    assert.equal(instr.ok, true);
    assert.equal(instr.count, 1);
    assert.equal(instr.files[0].path, 'AGENTS.md');
    assert.ok(instr.files[0].content.includes('Always keep changes small.'));
  } finally {
    repo.cleanup();
  }
});

test('mcp-stdio exposes local resources and prompts offline', async () => {
  const repo = makeTempRepo();
  try {
    fs.writeFileSync(path.join(repo.dir, 'CLAUDE.md'), 'Use TypeScript strict mode.\n');
    const child = spawn(process.execPath, [CLI_PATH, 'mcp-stdio', '--cwd', repo.dir], {
      env: { PATH: process.env.PATH || '' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const res = await sendJsonRpcSequence(child, [
      { jsonrpc: '2.0', id: 1, method: 'resources/list' },
      { jsonrpc: '2.0', id: 2, method: 'resources/read', params: { uri: 'relayforge://repo/instructions' } },
      { jsonrpc: '2.0', id: 3, method: 'prompts/list' },
      { jsonrpc: '2.0', id: 4, method: 'prompts/get', params: { name: 'relayforge_ground_repo', arguments: { task: 'add tests' } } },
    ]);

    assert.ok((res[0].result?.resources ?? []).some((r) => r.uri === 'relayforge://repo/status'));
    assert.ok((res[1].result?.contents?.[0]?.text ?? '').includes('Use TypeScript strict mode.'));
    assert.ok((res[2].result?.prompts ?? []).some((p) => p.name === 'relayforge_ground_repo'));
    assert.ok((res[3].result?.messages?.[0]?.content?.text ?? '').includes('add tests'));
  } finally {
    repo.cleanup();
  }
});

test('init merges configs safely without writing secrets and doctor reports repo health', () => {
  const repo = makeTempRepo();
  try {
    // Seed existing .mcp.json to verify init preserves other servers
    fs.writeFileSync(
      path.join(repo.dir, '.mcp.json'),
      JSON.stringify({ mcpServers: { existing_tool: { command: 'echo', args: ['hi'] } } }, null, 2)
    );

    const initRes = spawnSync(
      process.execPath,
      [CLI_PATH, 'init', '--cwd', repo.dir, '--client', 'all', '--url', 'https://relay.example.dev', '--token', 'rly_SHOULD_NOT_BE_WRITTEN'],
      { encoding: 'utf8', shell: false }
    );
    assert.equal(initRes.status, 0);

    const mcpJsonRaw = fs.readFileSync(path.join(repo.dir, '.mcp.json'), 'utf8');
    assert.ok(!mcpJsonRaw.includes('rly_SHOULD_NOT_BE_WRITTEN'));
    const mcpJson = JSON.parse(mcpJsonRaw) as {
      mcpServers: { existing_tool: unknown; relayforge: { env: { RELAYFORGE_TOKEN: string; RELAYFORGE_URL: string } } };
    };
    assert.ok(mcpJson.mcpServers.existing_tool);
    assert.equal(mcpJson.mcpServers.relayforge.env.RELAYFORGE_URL, 'https://relay.example.dev');
    assert.equal(mcpJson.mcpServers.relayforge.env.RELAYFORGE_TOKEN, '${RELAYFORGE_TOKEN}');

    const codexToml = fs.readFileSync(path.join(repo.dir, '.codex', 'config.toml'), 'utf8');
    assert.ok(codexToml.includes('[mcp_servers.relayforge]'));
    assert.ok(!codexToml.includes('rly_SHOULD_NOT_BE_WRITTEN'));

    // Re-running without --force skips existing entries cleanly
    const secondRun = spawnSync(process.execPath, [CLI_PATH, 'init', '--cwd', repo.dir, '--client', 'claude'], {
      encoding: 'utf8',
      shell: false,
    });
    const secondParsed = JSON.parse(secondRun.stdout) as { results: Array<{ action: string }> };
    assert.equal(secondParsed.results[0].action, 'skipped');

    const doctorRes = spawnSync(process.execPath, [CLI_PATH, 'doctor', '--cwd', repo.dir], {
      encoding: 'utf8',
      shell: false,
    });
    assert.equal(doctorRes.status, 0);
    const report = JSON.parse(doctorRes.stdout) as {
      repo: { branch: string };
      configFiles: { mcpJsonRepo: boolean; codexConfigRepo: boolean };
      agents: Array<{ id: string }>;
    };
    assert.equal(report.repo.branch, 'main');
    assert.equal(report.configFiles.mcpJsonRepo, true);
    assert.equal(report.configFiles.codexConfigRepo, true);
    assert.ok(report.agents.some((a) => a.id === 'antigravity'));
    assert.ok(report.agents.some((a) => a.id === 'cursor'));
  } finally {
    repo.cleanup();
  }
});
