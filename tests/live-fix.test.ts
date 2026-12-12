import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VoiceTrafficCoordinator } from '../src/lib/voiceQueue';

test('stuck clip watchdog frees queued live voice', () => {
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const played: number[] = [];
  let liveStarted = false;
  const c = new VoiceTrafficCoordinator({
    onStartClip: () => {},
    onStartLive: () => { liveStarted = true; },
    onPlayLiveChunk: (_pcm, seq) => played.push(seq),
    onEndLive: () => {},
    getLiveRemainingMs: () => 0,
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length as never; },
    clearTimer: () => {},
  });
  c.enqueueClip({ id: 'c1', message: { id: 'c1' } as never, cue: 'alert', clearAfter: false });
  c.startLive({ sessionId: 's1', senderId: 'u1', senderName: 'U', mode: 'live', targetType: 'direct', sampleRate: 24000, startedAt: Date.now() });
  c.pushLiveChunk(new Int16Array([100, 200]), 1, { sessionId: 's1' });
  assert.equal(liveStarted, false);
  const watchdog = timers.find((t) => t.ms === 20000);
  assert.ok(watchdog, 'clip watchdog scheduled');
  watchdog.fn();
  assert.equal(liveStarted, true);
  assert.deepEqual(played, [1]);
});

test('mic prompt state does not block recording; live chunks not gated on audioArmed', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.ok(!app.includes("setMicPromptKind('explain');\n        return;"));
  assert.ok(!/audioArmedRef\.current &&\s*\n\s*rxSenderId/.test(app));
  assert.ok(!/audioArmedRef\.current &&\s*\n\s*data\.senderId !== authUserId/.test(app));
});
