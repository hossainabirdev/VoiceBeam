import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CaptureProcessor, VOICE_SAMPLE_RATE, shouldAcceptLiveSeq, sniffAudioMime, normalizeClipChunks } from '../src/lib/audioEngine';

function captureClip(inputRate: number, freq = 200, secs = 1, amp = 0.3) {
  const cap = new CaptureProcessor(inputRate); // fresh per recording
  const chunks: Int16Array[] = [];
  const N = Math.floor(inputRate * secs);
  for (let off = 0; off < N; off += 1024) {
    const len = Math.min(1024, N - off);
    const buf = new Float32Array(len);
    for (let i = 0; i < len; i++) buf[i] = amp * Math.sin((2 * Math.PI * freq * (off + i)) / inputRate);
    chunks.push(cap.process(buf, 1.8));
  }
  const total = chunks.reduce((a, c) => a + c.length, 0);
  const merged = new Int16Array(total); let p = 0;
  for (const c of chunks) { merged.set(c, p); p += c.length; }
  let sq = 0; for (const v of merged) sq += (v / 32768) ** 2;
  return { dur: total / VOICE_SAMPLE_RATE, rms: Math.sqrt(sq / total), merged };
}

test('consecutive clips: duration/level stable, no degradation (PC 44.1k + phone 48k)', () => {
  for (const rate of [44100, 48000]) {
    const clips = [captureClip(rate), captureClip(rate), captureClip(rate)];
    for (const c of clips) {
      assert.ok(Math.abs(c.dur - 1) < 0.03, `${rate} dur ${c.dur}`);
      assert.ok(c.rms > 0.15, `${rate} rms ${c.rms} not dull/faint`);
    }
    assert.ok(Math.abs(clips[0].rms - clips[2].rms) < 0.02, 'no consecutive drop');
  }
});

test('wideband: 6kHz consonant energy survives (16kHz dullness gone)', () => {
  const c = captureClip(48000, 6000, 0.5, 0.3);
  assert.ok(c.rms > 0.1, `6kHz rms ${c.rms}`);
});

test('live seq guard drops duplicates/old (slow-motion guard)', () => {
  assert.equal(shouldAcceptLiveSeq(5, 5), false);
  assert.equal(shouldAcceptLiveSeq(4, 5), false);
  assert.equal(shouldAcceptLiveSeq(6, 5), true);
  assert.equal(shouldAcceptLiveSeq(1, 0), true);
});

test('clip mime sniff: webm/ogg/m4a/wav', () => {
  assert.equal(sniffAudioMime(new Uint8Array([0x1a,0x45,0xdf,0xa3,0])).ext, 'webm');
  assert.equal(sniffAudioMime(new Uint8Array([0x4f,0x67,0x67,0x53,0])).ext, 'ogg');
  assert.equal(sniffAudioMime(new Uint8Array([0,0,0,0,0x66,0x74,0x79,0x70])).ext, 'm4a');
  assert.equal(sniffAudioMime(new Uint8Array([0x52,0x49,0x46,0x46])).ext, 'wav');
});

test('normalize: faint clip raised to audible loudness', () => {
  const faint = captureClip(48000, 300, 1, 0.02);
  const [out] = normalizeClipChunks([faint.merged]);
  let sq = 0; for (const v of out) sq += (v / 32768) ** 2;
  assert.ok(Math.sqrt(sq / out.length) > 0.05, 'faint clip normalized up');
});
