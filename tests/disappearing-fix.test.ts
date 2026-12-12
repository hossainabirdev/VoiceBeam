import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canAutoClearAfterPlay, isReceiverOfDirectClip } from '../src/lib/disappearing.ts';

const direct = { targetType: 'direct' as const, senderId: 'ALIF', targetUserId: 'MR_ABIR' };

test('receiver completed playback may delete direct clip', () => {
  assert.equal(isReceiverOfDirectClip('MR_ABIR', direct), true);
  assert.equal(canAutoClearAfterPlay('MR_ABIR', direct), true);
});

test('sender click/replay never deletes or clears own clip', () => {
  assert.equal(isReceiverOfDirectClip('ALIF', direct), false);
  assert.equal(canAutoClearAfterPlay('ALIF', direct), false);
});

test('third party and routing-less payload never delete', () => {
  assert.equal(isReceiverOfDirectClip('OTHER', direct), false);
  assert.equal(
    isReceiverOfDirectClip('MR_ABIR', { targetType: 'direct', senderId: 'ALIF' }),
    false
  );
  assert.equal(canAutoClearAfterPlay('MR_ABIR', { targetType: 'direct', senderId: 'ALIF' }), false);
});

test('channel clip: no server delete, receiver local clear only', () => {
  const ch = { targetType: 'channel' as const, senderId: 'ALIF' };
  assert.equal(isReceiverOfDirectClip('MR_ABIR', ch), false);
  assert.equal(canAutoClearAfterPlay('MR_ABIR', ch), true);
  assert.equal(canAutoClearAfterPlay('ALIF', ch), false);
});

test('worker heard endpoint is receiver-only and sender-proof', () => {
  const worker = readFileSync(new URL('../worker/index.ts', import.meta.url), 'utf8');
  assert.match(worker, /row\.sender_id === account\.user_id \|\| row\.target_user_id !== account\.user_id/);
  assert.match(worker, /Only the receiver can clear this voice/);
});

test('native tone fallback never reports heard', () => {
  const kt = readFileSync(
    new URL(
      '../native/android/app/src/main/java/dev/hossainabir/voicebeam/VoicePlaybackForegroundService.kt',
      import.meta.url
    ),
    'utf8'
  );
  const toneFn = kt.slice(kt.indexOf('private fun playSelectedToneOnce'), kt.indexOf('private fun decodeAdpcmWavInPlace'));
  assert.equal(toneFn.includes('reportHeardAndFinish'), false);
  assert.match(kt, /setOnCompletionListener \{[\s\S]*?reportHeardAndFinish\(\)/);
});

test('heard indicator: heard_at tombstone, WS event, sender tick', () => {
  const worker = readFileSync(new URL('../worker/index.ts', import.meta.url), 'utf8');
  assert.match(worker, /ALTER TABLE messages ADD COLUMN heard_at INTEGER/);
  assert.match(worker, /UPDATE messages SET heard_at = \? WHERE id = \?/);
  assert.match(worker, /type: 'voice:heard', id: msgId, heardAt/);
  assert.match(worker, /DELETE FROM audio_clips WHERE id = \?/);
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /data\.type === 'voice:heard'/);
  const row = readFileSync(new URL('../src/components/VoiceMessageRow.tsx', import.meta.url), 'utf8');
  assert.match(row, /Heard/);
  assert.match(row, /Delivered/);
});
