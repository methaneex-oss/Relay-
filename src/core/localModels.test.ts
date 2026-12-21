import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildHuggingFaceDownloadUrl,
  estimateRamRequirementGb,
  extractOpenAiStreamDelta,
  extractQuantizationLabel,
  formatBytesCompact,
  isAllowedGgufDownloadUrl,
  isValidHuggingFaceRepoId,
  normalizeOpenAiV1Base,
  parseHfModelSearchResponse,
  parseHfRepoFilesResponse,
  parseOpenAiModelsResponse,
  validateLocalEndpointUrl,
} from './localModels';

test('isValidHuggingFaceRepoId allows valid owner/repo and rejects traversal', () => {
  assert.equal(isValidHuggingFaceRepoId('Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF'), true);
  assert.equal(isValidHuggingFaceRepoId('../etc/passwd'), false);
  assert.equal(isValidHuggingFaceRepoId('no-slash'), false);
  assert.equal(isValidHuggingFaceRepoId('owner/repo/extra'), false);
});

test('extractQuantizationLabel and formatBytesCompact format GGUF metadata', () => {
  assert.equal(extractQuantizationLabel('qwen2.5-coder-1.5b-instruct-q4_k_m.gguf'), 'Q4_K_M');
  assert.equal(extractQuantizationLabel('model-IQ4_XS.gguf'), 'IQ4_XS');
  assert.equal(formatBytesCompact(400 * 1024 * 1024), '400 MB');
  assert.equal(formatBytesCompact(4.7 * 1024 ** 3), '4.70 GB');
  assert.equal(estimateRamRequirementGb(1024 ** 3), 1.8);
});

test('buildHuggingFaceDownloadUrl constructs safe direct URLs and rejects invalid inputs', () => {
  const url = buildHuggingFaceDownloadUrl(
    'Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF',
    'qwen2.5-coder-1.5b-instruct-q4_k_m.gguf'
  );
  assert.equal(
    url,
    'https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF/resolve/main/qwen2.5-coder-1.5b-instruct-q4_k_m.gguf?download=true'
  );
  assert.equal(isAllowedGgufDownloadUrl(url!), true);
  assert.equal(buildHuggingFaceDownloadUrl('Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF', '../secret.gguf'), null);
  assert.equal(isAllowedGgufDownloadUrl('https://evil.example.com/model.gguf'), false);
});

test('parseHfModelSearchResponse and parseHfRepoFilesResponse sort Q4_K_M first', () => {
  const repos = parseHfModelSearchResponse([
    { id: 'Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF', author: 'Qwen', downloads: 50000, likes: 400, tags: ['gguf'] },
    { id: 'invalid', downloads: 1 },
  ]);
  assert.equal(repos.length, 1);
  assert.equal(repos[0].id, 'Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF');

  const files = parseHfRepoFilesResponse('Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF', [
    { path: 'README.md', size: 1200 },
    { path: 'model-q8_0.gguf', size: 1.6 * 1024 ** 3 },
    { path: 'model-q4_k_m.gguf', size: 1.1 * 1024 ** 3 },
    { path: 'huge-q4_k_m.gguf', size: 4.5 * 1024 ** 3 },
  ]);
  assert.equal(files.length, 3);
  assert.equal(files[0].filename, 'model-q4_k_m.gguf');
  assert.equal(files[0].browserWasmFeasible, true);
  assert.equal(files[1].browserWasmFeasible, false);
});

test('validateLocalEndpointUrl allows loopback HTTP and requires HTTPS remotely', () => {
  assert.equal(validateLocalEndpointUrl('http://127.0.0.1:8080/v1').ok, true);
  assert.equal(validateLocalEndpointUrl('http://localhost:11434/v1').ok, true);
  assert.equal(validateLocalEndpointUrl('http://remote-host.example.com/v1').ok, false);
  assert.equal(validateLocalEndpointUrl('https://remote-host.example.com/v1').ok, true);
  assert.equal(validateLocalEndpointUrl('http://user:pass@127.0.0.1:8080/v1').ok, false);
  assert.equal(normalizeOpenAiV1Base('http://127.0.0.1:8080/'), 'http://127.0.0.1:8080/v1');
});

test('parseOpenAiModelsResponse and extractOpenAiStreamDelta parse llama.cpp formats', () => {
  assert.deepEqual(
    parseOpenAiModelsResponse({ data: [{ id: 'qwen-1.5b' }, { id: 'llama-3.2' }] }),
    ['qwen-1.5b', 'llama-3.2']
  );
  assert.equal(
    extractOpenAiStreamDelta('data: {"choices":[{"delta":{"content":"Hello"}}]}'),
    'Hello'
  );
  assert.equal(extractOpenAiStreamDelta('data: [DONE]'), '');
});
