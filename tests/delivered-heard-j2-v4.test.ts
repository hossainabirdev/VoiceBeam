import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ackBackoffMs,
  canAckTransition,
  enqueueAck,
  flushAcks,
  voiceAckState,
} from '../src/lib/ackQueue';
import { clipPlaybackAttempts } from '../src/lib/audioEngine';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const app = read('src/App.tsx');
const worker = read('worker/index.ts');
const sw = read('src/sw.ts');
const engine = read('src/lib/audioEngine.ts');
const row = read('src/components/VoiceMessageRow.tsx');
const kt = read('native/android/app/src/main/java/dev/hossainabir/voicebeam/VoicePlaybackForegroundService.kt');

test('no Delivered without device ack: server accept is only Sent', () => {
  assert.equal(voiceAckState({}), 'sent');
  assert.equal(voiceAckState({ localStatus: 'sending' }), 'sending');
  assert.equal(voiceAckState({ deliveredAt: 5 }), 'delivered');
  assert.equal(voiceAckState({ deliveredAt: 5, heardAt: 9 }), 'heard');
  assert.doesNotMatch(row, /'✓ Delivered'/);
  assert.match(row, /✓ Sent/);
  assert.match(row, /✓✓ Delivered/);
  assert.match(row, /✓✓ Heard/);
});

test('state machine: final removal only after Heard, duplicates no-op', () => {
  assert.equal(canAckTransition({}, 'delivered'), true);
  assert.equal(canAckTransition({ deliveredAt: 1 }, 'delivered'), false);
  assert.equal(canAckTransition({ deliveredAt: 1 }, 'first'), true);
  assert.equal(canAckTransition({}, 'final'), false);
  assert.equal(canAckTransition({ deliveredAt: 1 }, 'final'), false);
  assert.equal(canAckTransition({ heardAt: 2 }, 'final'), true);
  assert.match(worker, /needsFirst: true/);
  assert.match(worker, /phase === 'delivered'/);
  assert.match(worker, /type: 'voice:delivered'/);
  assert.match(worker, /delivered_at = COALESCE\(delivered_at, \?\)/);
});

test('ack queue: dedupe, supersede, retry with backoff, persist shape', async () => {
  let q = enqueueAck([], 'm1', 'delivered', 1000);
  q = enqueueAck(q, 'm1', 'delivered', 1000);
  assert.equal(q.length, 1);
  q = enqueueAck(q, 'm1', 'first', 1000);
  assert.deepEqual(q.map((a) => a.phase), ['delivered', 'first']);
  let calls = 0;
  const remaining = await flushAcks(q, async () => { calls++; return false; }, 1000);
  assert.equal(calls, 2);
  assert.equal(remaining.length, 2);
  assert.equal(remaining[0].attempts, 1);
  assert.equal(remaining[0].nextAt, 1000 + ackBackoffMs(1));
  const done = await flushAcks(remaining, async () => true, remaining[0].nextAt);
  assert.equal(done.length, 0);
});

test('heard ack only from finished play; stop cannot fake Heard', () => {
  assert.match(engine, /playbackGen\+\+/);
  assert.match(engine, /ctx\.currentTime - startedAt < duration - 0\.2/);
  assert.match(app, /queueAck\(msg\.id, 'first'\)/);
  assert.match(app, /queueAck\(msg\.id, 'final'\)/);
  assert.match(app, /ackDeliveredRef\.current\(incoming\)/);
  assert.match(kt, /postAck\(currentMsgId, "delivered"\)/);
  assert.match(kt, /postAck\(msgId, "first"\)/);
  // tone fallback still never reports heard
  const toneFn = kt.slice(kt.indexOf('playSelectedToneOnce'));
  assert.equal(toneFn.slice(0, 2000).includes('postAck'), false);
});

test('J2 fallback chain: original first, ADPCM then PCM fallbacks', () => {
  const attempts = clipPlaybackAttempts('/api/audio/abc.webm');
  assert.deepEqual(attempts.map((a) => a.label), [
    'webaudio-original',
    'element-original',
    'webaudio-fallback-adpcm',
    'element-fallback-pcm',
    'element-pcm',
  ]);
  assert.match(engine, /decodeAudioDataCompat/);
  assert.match(app, /audioFallbackBase64/);
  assert.match(app, /encodeAdpcmWavBytes\(normalized, VOICE_SAMPLE_RATE\)/); // loudness-normalized fallback, binary upload
  assert.match(worker, /fmt === 'fallback' \|\| fmt === 'fallbackpcm'/);
  assert.match(worker, /__fb/);
  // failures surface, never silent
  assert.match(engine, /lastPlaybackError/);
  assert.match(app, /Voice could not play on this device/);
});

test('PWA delivered ack only after clip fetch succeeds in SW', () => {
  const precache = sw.slice(sw.indexOf('const precacheAudio'));
  assert.ok(precache.indexOf('audioRes.ok') < precache.indexOf("phase: 'delivered'"));
});
