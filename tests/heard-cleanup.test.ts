import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const app = readFileSync('src/App.tsx', 'utf8');
const worker = readFileSync('worker/index.ts', 'utf8');
const row = readFileSync('src/components/VoiceMessageRow.tsx', 'utf8');
test('sender heard row removes after brief display', () => {
  assert.match(app, /setTimeout\(\(\) => markClearedRef\.current\(data\.id\), 4000\)/);
  assert.match(worker, /heard_at && r\.sender_id === userId && Date\.now\(\) - r\.heard_at > 10000/);
  assert.match(worker, /DELETE FROM audio_clips WHERE id = \?/);
});

test('mobile clip row wraps time/duration without overlap', () => {
  assert.match(row, /flex flex-wrap items-baseline/);
  assert.match(row, /flex-1 basis-40/);
  assert.match(row, /flex flex-wrap items-center gap-x-1/);
  assert.match(row, /whitespace-nowrap/);
});
