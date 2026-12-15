/*! © 2026 Md. Abir Hossain — All Rights Reserved. VoiceBeam proprietary. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');

test('v32: arrival cue sounds at enqueue, before AI translation', () => {
  const enqueue = app.indexOf('onEnqueueClip:');
  const cue = app.indexOf('void voiceEngine.playCue(task.cue);', enqueue);
  const prefetch = app.indexOf('prefetchTranslation', enqueue);
  assert.ok(enqueue > -1 && cue > enqueue, 'cue inside onEnqueueClip');
  assert.ok(cue < prefetch, 'cue before translation work starts');
});

test('v32: arrival cue not gated on audio armed (tray/PWA not silent)', () => {
  const enqueue = app.slice(app.indexOf('onEnqueueClip:'), app.indexOf('onStartClip:'));
  assert.ok(!enqueue.includes('audioArmedRef'), 'no armed gate on arrival cue');
  assert.ok(enqueue.includes('arrivalCuedRef'), 'dedupe set used');
});

test('v32: playback turn does not cue again (no double sound)', () => {
  const start = app.slice(app.indexOf('onStartClip:'), app.indexOf('onEnqueueClip:') > app.indexOf('onStartClip:') ? undefined : app.indexOf('const playOriginal'));
  assert.ok(start.includes('arrivalCuedRef.current.has(msg.id)'), 'start checks arrival cue');
});

test('v32: inbox clip stays original; translation is playback layer only', () => {
  const row = readFileSync(new URL('../src/components/VoiceMessageRow.tsx', import.meta.url), 'utf8');
  assert.ok(row.includes('message.audioUrl') && row.includes('download=1'), 'download serves stored original clip');
  assert.ok(!app.includes('message.audioUrl ='), 'stored audioUrl never overwritten by translation');
  assert.ok(app.includes('voiceEngine.playAudioUrl(\n        message.audioUrl'), 'manual replay can play original');
});
