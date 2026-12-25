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
  getLocalRepoStatus,
  isSecretRelativePath,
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
