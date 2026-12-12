import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClarityProcessor, CaptureProcessor } from '../src/lib/audioEngine.ts';

const SR = 48000;

function tone(freq: number, amp: number, seconds: number): Float32Array {
  const n = Math.floor(SR * seconds);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return out;
}

function rms(buf: Float32Array, from = 0): number {
  let sq = 0;
  for (let i = from; i < buf.length; i++) sq += buf[i] * buf[i];
  return Math.sqrt(sq / Math.max(1, buf.length - from));
}

function gainDbAt(freq: number): number {
  const input = tone(freq, 0.2, 0.5);
  const out = new ClarityProcessor(SR).process(input);
  const settle = Math.floor(SR * 0.2);
  return 20 * Math.log10(rms(out, settle) / rms(input, settle));
}

test('clarity: mud cut at 300Hz, presence boost at 3kHz', () => {
  const mud = gainDbAt(300);
  const presence = gainDbAt(3000);
  assert.ok(mud < -1.5, `300Hz should be cut, got ${mud.toFixed(2)}dB`);
  assert.ok(presence > 1.5, `3kHz should be boosted, got ${presence.toFixed(2)}dB`);
});

test('clarity: background noise between words is pushed down', () => {
  // Voice bursts (300Hz+3kHz mix, loud) with constant low noise.
  const n = SR; // 1s
  const input = new Float32Array(n);
  let seed = 42;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff - 0.5;
  };
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const voiced = t < 0.3 || t > 0.7;
    input[i] =
      (voiced ? 0.25 * Math.sin(2 * Math.PI * 300 * t) : 0) + rand() * 0.008;
  }
  const out = new ClarityProcessor(SR).process(input);
  const gapIn = rms(input.subarray(SR * 0.45, SR * 0.65));
  const gapOut = rms(out.subarray(SR * 0.45, SR * 0.65));
  const voiceIn = rms(input.subarray(SR * 0.1, SR * 0.28));
  const voiceOut = rms(out.subarray(SR * 0.1, SR * 0.28));
  assert.ok(gapOut < gapIn * 0.6, `noise gap ${gapIn} -> ${gapOut}`);
  assert.ok(voiceOut > voiceIn * 0.6, `voice kept ${voiceIn} -> ${voiceOut}`);
});

test('clarity: hot sibilance is tamed, normal HF untouched', () => {
  const hot = gainDbAt(7000); // amp 0.2 at 7kHz = hot sibilance
  assert.ok(hot < -2, `7kHz hot should be reduced, got ${hot.toFixed(2)}dB`);
});

test('clarity: loud input does not clip through capture chain', () => {
  const cp = new CaptureProcessor(SR);
  const out = cp.process(tone(1000, 0.95, 0.5), 1.8);
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  assert.ok(peak <= 32767, `peak ${peak}`);
  assert.ok(out.length > 7000, 'resampled to ~16kHz');
});

test('clarity: quiet voice survives expander + AGC', () => {
  const cp = new CaptureProcessor(SR);
  // Quiet speech-like: 200Hz + 3kHz at low level, several chunks.
  let last: Int16Array = new Int16Array(0);
  for (let c = 0; c < 20; c++) {
    const chunk = new Float32Array(960);
    for (let i = 0; i < chunk.length; i++) {
      const t = (c * 960 + i) / SR;
      chunk[i] =
        0.03 * Math.sin(2 * Math.PI * 200 * t) +
        0.015 * Math.sin(2 * Math.PI * 3000 * t);
    }
    last = cp.process(chunk, 1.8);
  }
  let sq = 0;
  for (const v of last) sq += (v / 32768) ** 2;
  const level = Math.sqrt(sq / last.length);
  assert.ok(level > 0.03, `quiet voice level ${level.toFixed(4)} should be audible`);
});
