import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGeminiContents,
  createAnthropicStreamAccumulator,
  createGeminiStreamAccumulator,
  createOpenAiStreamAccumulator,
  parseSseChunk,
} from './streaming';

test('parseSseChunk handles split frames, CRLF, comments, and event headers', () => {
  const p1 = parseSseChunk('', ': ping\n\nevent: delta\ndata: {"text":');
  assert.equal(p1.events.length, 0);
  assert.equal(p1.rest, 'event: delta\ndata: {"text":');

  const p2 = parseSseChunk(p1.rest, '"hi"}\r\n\r\ndata: [DONE]\r\n\r\n');
  assert.equal(p2.events.length, 2);
  assert.deepEqual(p2.events[0], { event: 'delta', data: '{"text":"hi"}' });
  assert.deepEqual(p2.events[1], { data: '[DONE]' });
  assert.equal(p2.rest, '');
});

test('createOpenAiStreamAccumulator stitches text deltas and split tool call JSON', () => {
  const acc = createOpenAiStreamAccumulator();
  assert.equal(acc.push({ choices: [{ delta: { content: 'Hello ' } }] }).textDelta, 'Hello ');
  assert.equal(acc.push({ choices: [{ delta: { content: 'world' } }] }).textDelta, 'world');

  acc.push({
    choices: [
      {
        delta: {
          tool_calls: [{ index: 0, id: 'call_1', function: { name: 'edit_file', arguments: '{"path":"src/' } }],
        },
      },
    ],
  });
  acc.push({
    choices: [
      {
        delta: {
          tool_calls: [{ index: 0, function: { arguments: 'app.ts","oldText":"a","newText":"b"}' } }],
        },
      },
    ],
  });
  acc.push({ usage: { prompt_tokens: 120, completion_tokens: 35 } });

  const out = acc.finalize();
  assert.equal(out.text, 'Hello world');
  assert.equal(out.inputTokens, 120);
  assert.equal(out.outputTokens, 35);
  assert.deepEqual(out.toolCalls, [
    {
      id: 'call_1',
      name: 'edit_file',
      arguments: { path: 'src/app.ts', oldText: 'a', newText: 'b' },
    },
  ]);
});

test('createAnthropicStreamAccumulator stitches text_delta and tool_use input_json_delta', () => {
  const acc = createAnthropicStreamAccumulator();
  acc.push({ type: 'message_start', message: { usage: { input_tokens: 80 } } });
  acc.push({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
  assert.equal(acc.push({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Checking ' } }).textDelta, 'Checking ');
  assert.equal(acc.push({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'files.' } }).textDelta, 'files.');
  acc.push({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_9', name: 'read_file' } });
  acc.push({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"path":"README' } });
  acc.push({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '.md"}' } });
  acc.push({ type: 'message_delta', usage: { output_tokens: 42 } });

  const out = acc.finalize();
  assert.equal(out.text, 'Checking files.');
  assert.equal(out.inputTokens, 80);
  assert.equal(out.outputTokens, 42);
  assert.deepEqual(out.toolCalls, [
    {
      id: 'toolu_9',
      name: 'read_file',
      arguments: { path: 'README.md' },
    },
  ]);
});

test('createGeminiStreamAccumulator preserves thoughtSignature and hides thought parts from visible text', () => {
  const acc = createGeminiStreamAccumulator();
  const c1 = acc.pushResponse({
    candidates: [{ content: { parts: [{ thought: true, text: 'Planning files...' }] } }],
    usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 15 },
  });
  assert.equal(c1.textDelta, '');

  const c2 = acc.pushResponse({
    candidates: [
      {
        content: {
          parts: [
            { text: 'Writing index.html now.' },
            {
              functionCall: { id: 'fc_1', name: 'write_file', args: { path: 'index.html', content: '<h1>Hi</h1>' } },
              thoughtSignature: 'sig_abc123',
            },
          ],
        },
      },
    ],
    usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 42 },
  });
  assert.equal(c2.textDelta, 'Writing index.html now.');

  const out = acc.finalize();
  assert.equal(out.text, 'Writing index.html now.');
  assert.equal(out.inputTokens, 100);
  assert.equal(out.outputTokens, 42);
  assert.equal(out.toolCalls.length, 1);
  assert.equal(out.toolCalls[0].thoughtSignature, 'sig_abc123');
  assert.equal(out.rawParts.length, 3);
  assert.equal(out.rawParts[2].thoughtSignature, 'sig_abc123');
});

test('buildGeminiContents replays Gemini rawParts verbatim and adds skip_thought_signature_validator for non-Gemini calls', () => {
  const rawParts = [
    { thought: true, text: 'Thinking...' },
    { functionCall: { name: 'write_file', args: { path: 'app.js' } }, thoughtSignature: 'sig_gemini_xyz' },
  ];
  const contents = buildGeminiContents([
    { role: 'user', content: 'Build app' },
    {
      role: 'assistant',
      content: '',
      providerAdapter: 'gemini',
      rawParts,
      toolCalls: [{ id: '1', name: 'write_file', arguments: { path: 'app.js' }, thoughtSignature: 'sig_gemini_xyz' }],
    },
    { role: 'tool', toolName: 'write_file', content: '{"ok":true}' },
    {
      role: 'assistant',
      content: 'Next check',
      providerAdapter: 'openai_compatible',
      toolCalls: [{ id: '2', name: 'read_file', arguments: { path: 'app.js' } }],
    },
    { role: 'tool', toolName: 'read_file', content: '{"content":"..."}' },
  ]);

  assert.equal(contents.length, 5);
  assert.equal(contents[1].role, 'model');
  assert.deepEqual(contents[1].parts, rawParts);
  assert.equal(contents[2].role, 'user');
  assert.ok(contents[2].parts[0].functionResponse);
  assert.equal(contents[3].role, 'model');
  assert.equal(contents[3].parts[1].thoughtSignature, 'skip_thought_signature_validator');
});

test('buildGeminiContents serializes user image attachments as inlineData parts', () => {
  const contents = buildGeminiContents([
    {
      role: 'user',
      content: 'Clone this UI screenshot',
      attachments: [
        {
          id: 'img_1',
          name: 'ui.png',
          mimeType: 'image/png',
          base64Data: 'iVBORw0KGgo=',
          sizeBytes: 8,
        },
      ],
    },
  ]);

  assert.equal(contents.length, 1);
  assert.equal(contents[0].role, 'user');
  assert.deepEqual(contents[0].parts, [
    { text: 'Clone this UI screenshot' },
    { inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgo=' } },
  ]);
});


