import test from 'node:test';
import assert from 'node:assert/strict';
import { validateImageAttachments } from './attachments';

const SAMPLE_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('validateImageAttachments accepts safe PNG/JPEG/WebP payloads and strips data URI prefix', () => {
  const res = validateImageAttachments([
    {
      name: 'ui mockup.png',
      mimeType: 'image/png',
      base64Data: `data:image/png;base64,${SAMPLE_PNG_B64}`,
    },
  ]);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.attachments.length, 1);
    assert.equal(res.attachments[0].name, 'ui_mockup.png');
    assert.equal(res.attachments[0].mimeType, 'image/png');
    assert.equal(res.attachments[0].base64Data, SAMPLE_PNG_B64);
  }
});

test('validateImageAttachments blocks SVG, invalid base64, and oversized lists', () => {
  const svg = validateImageAttachments([
    { name: 'evil.svg', mimeType: 'image/svg+xml', base64Data: SAMPLE_PNG_B64 },
  ]);
  assert.equal(svg.ok, false);

  const badB64 = validateImageAttachments([
    { name: 'bad.png', mimeType: 'image/png', base64Data: 'not!valid!base64' },
  ]);
  assert.equal(badB64.ok, false);

  const tooMany = validateImageAttachments([
    { mimeType: 'image/png', base64Data: SAMPLE_PNG_B64 },
    { mimeType: 'image/png', base64Data: SAMPLE_PNG_B64 },
    { mimeType: 'image/png', base64Data: SAMPLE_PNG_B64 },
    { mimeType: 'image/png', base64Data: SAMPLE_PNG_B64 },
  ]);
  assert.equal(tooMany.ok, false);
});
