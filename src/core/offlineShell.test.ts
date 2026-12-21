import assert from 'node:assert/strict';
import test from 'node:test';
import {
  completeOfflineToken,
  createDefaultOfflineState,
  executeOfflineShellLine,
  normalizeVfsPath,
  syncFilesIntoOfflineState,
  tokenizeCommand,
} from './offlineShell';

test('normalizeVfsPath resolves relative, parent, root, and home paths safely', () => {
  assert.equal(normalizeVfsPath('/workspace', 'src/app.ts'), '/workspace/src/app.ts');
  assert.equal(normalizeVfsPath('/workspace/src', '../README.md'), '/workspace/README.md');
  assert.equal(normalizeVfsPath('/workspace', '../../../../../etc/passwd'), '/etc/passwd');
  assert.equal(normalizeVfsPath('/tmp', '~/notes.txt'), '/workspace/notes.txt');
});

test('tokenizeCommand handles quotes, escapes, and environment variable expansion', () => {
  const tokens = tokenizeCommand('echo "hello $USER" \'raw $USER\' a\\ b', { USER: 'alice' });
  assert.deepEqual(tokens, ['echo', 'hello alice', 'raw $USER', 'a b']);
});

test('offline shell supports mkdir, echo redirection, append, cat, grep, wc, and pipes', () => {
  let state = createDefaultOfflineState();
  let res = executeOfflineShellLine('mkdir -p app/src && cd app/src', state);
  assert.equal(res.exitCode, 0);
  assert.equal(res.state.cwd, '/workspace/app/src');
  state = res.state;

  res = executeOfflineShellLine('echo "alpha line" > notes.txt && echo "beta match" >> notes.txt', state);
  assert.equal(res.exitCode, 0);
  state = res.state;

  res = executeOfflineShellLine('cat notes.txt | grep -i match | wc -l', state);
  assert.equal(res.exitCode, 0);
  assert.equal(res.stdout.trim(), '1');
});

test('offline shell rejects destructive rm on root and reports unavailable native binaries honestly', () => {
  const state = createDefaultOfflineState();
  const rmRoot = executeOfflineShellLine('rm -rf /workspace', state);
  assert.equal(rmRoot.exitCode, 1);
  assert.match(rmRoot.stderr, /refusing to remove/i);

  const gitRes = executeOfflineShellLine('git status', state);
  assert.equal(gitRes.exitCode, 127);
  assert.match(gitRes.stderr, /Online Sandbox/i);
});

test('offline shell validates JSON and exposes evalJsCode for node -e', () => {
  let state = createDefaultOfflineState();
  state = executeOfflineShellLine('echo \'{"ok":true}\' > data.json', state).state;
  const jsonOk = executeOfflineShellLine('json data.json', state);
  assert.equal(jsonOk.exitCode, 0);
  assert.match(jsonOk.stdout, /"ok": true/);

  const jsRes = executeOfflineShellLine('node -e "console.log(40+2)"', state);
  assert.equal(jsRes.exitCode, 0);
  assert.equal(jsRes.evalJsCode, 'console.log(40+2)');
});

test('syncFilesIntoOfflineState imports text files and skips traversal/binary files', () => {
  const state = createDefaultOfflineState();
  const synced = syncFilesIntoOfflineState(state, [
    { path: 'src/index.ts', content: 'export const x = 1;\n' },
    { path: '../secret.txt', content: 'nope' },
    { path: 'image.png', content: 'base64', isBinary: true },
  ]);
  assert.equal(synced.syncedCount, 1);
  assert.equal(synced.skippedCount, 2);
  assert.equal(synced.state.files['/workspace/src/index.ts']?.content, 'export const x = 1;\n');
  assert.equal(synced.state.files['/workspace/../secret.txt'], undefined);
});

test('completeOfflineToken completes builtin commands and filenames', () => {
  const state = createDefaultOfflineState();
  assert.equal(completeOfflineToken('mk', state), 'mkdir');
  assert.equal(completeOfflineToken('cat RE', state), 'cat README.md');
});

test('offline shell supports Linux aliases, || fallback, cd -, sort/uniq/sed/diff, and man', () => {
  let state = createDefaultOfflineState();

  const aliasRes = executeOfflineShellLine('alias gs="echo hi" && gs', state);
  assert.equal(aliasRes.exitCode, 0);
  state = aliasRes.state;

  const orRes = executeOfflineShellLine('cat missing.txt || echo fallback', state);
  assert.equal(orRes.stdout.trim(), 'fallback');
  assert.equal(orRes.exitCode, 0);

  let cdRes = executeOfflineShellLine('mkdir sub && cd sub && cd -', state);
  assert.equal(cdRes.state.cwd, '/workspace');
  assert.equal(cdRes.stdout.trim(), '/workspace');
  state = cdRes.state;

  state = executeOfflineShellLine('echo "b" > a.txt && echo "a" >> a.txt && echo "a" >> a.txt', state).state;
  const sortUniq = executeOfflineShellLine('cat a.txt | sort | uniq -c', state);
  assert.match(sortUniq.stdout, /2 a/);
  assert.match(sortUniq.stdout, /1 b/);

  const sedRes = executeOfflineShellLine('echo "foo bar foo" | sed "s/foo/baz/g"', state);
  assert.equal(sedRes.stdout.trim(), 'baz bar baz');

  state = executeOfflineShellLine('echo "hello world" > b.txt', state).state;
  const diffRes = executeOfflineShellLine('diff a.txt b.txt', state);
  assert.equal(diffRes.exitCode, 1);
  assert.match(diffRes.stdout, /\+ hello world/);

  const manRes = executeOfflineShellLine('man grep', state);
  assert.equal(manRes.exitCode, 0);
  assert.match(manRes.stdout, /GREP\(1\)/);

  const coloredLs = executeOfflineShellLine('ls', state, { color: true });
  assert.match(coloredLs.stdout, /\x1b\[1;32mhello\.js\x1b\[0m/);
});

