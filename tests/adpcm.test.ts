// IMA-ADPCM clip codec tests: size win + speech-quality SNR guard.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeAdpcmWavBase64,
  decodeAdpcmWav,
  isAdpcmWav,
  encodeWavBase64,
} from '../src/lib/audioEngine.ts';

function speechLike(seconds: number, sampleRate = 16000): Int16Array {
  // Voiced-speech-like: 120Hz fundamental harmonics (1/h rolloff) with
  // a syllable-rate amplitude envelope, level like normalized clips.
  const n = Math.floor(seconds * sampleRate);
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    let s = 0;
    for (let h = 1; h <= 12; h++) s += Math.sin(2 * Math.PI * 120 * h * t) / h;
    out[i] = Math.max(-32768, Math.min(32767, Math.round(s * 6000 * (0.7 + 0.3 * Math.sin(2 * Math.PI * 2 * t)))));
  }
  return out;
}

function b64Bytes(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

test('adpcm clip is ~4x smaller than PCM WAV', () => {
  const pcm = speechLike(10);
  const wavBytes = b64Bytes(encodeWavBase64([pcm], 16000)).length;
  const adpcmBytes = b64Bytes(encodeAdpcmWavBase64([pcm], 16000)).length;
  assert.ok(adpcmBytes < wavBytes / 3.5, `adpcm ${adpcmBytes} vs wav ${wavBytes}`);
  assert.ok(adpcmBytes < 10 * 8500, 'under ~8.5KB/s');
});

test('adpcm roundtrip preserves speech (SNR > 20dB)', () => {
  const pcm = speechLike(5);
  const decoded = decodeAdpcmWav(b64Bytes(encodeAdpcmWavBase64([pcm], 16000)));
  assert.ok(decoded);
  assert.equal(decoded.sampleRate, 16000);
  const n = Math.min(pcm.length, decoded.samples.length);
  let sig = 0;
  let noise = 0;
  for (let i = 0; i < n; i++) {
    sig += pcm[i] * pcm[i];
    const d = pcm[i] - decoded.samples[i];
    noise += d * d;
  }
  const snr = 10 * Math.log10(sig / Math.max(1, noise));
  assert.ok(snr > 20, `SNR ${snr.toFixed(1)}dB`);
});

test('adpcm detection rejects PCM WAV (old clips untouched)', () => {
  const pcm = speechLike(1);
  assert.equal(isAdpcmWav(b64Bytes(encodeWavBase64([pcm], 16000))), false);
  assert.equal(decodeAdpcmWav(b64Bytes(encodeWavBase64([pcm], 16000))), null);
  assert.equal(isAdpcmWav(b64Bytes(encodeAdpcmWavBase64([pcm], 16000))), true);
});

test('adpcm silence stays silent, short clip survives', () => {
  const silence = new Int16Array(16000);
  const dec = decodeAdpcmWav(b64Bytes(encodeAdpcmWavBase64([silence], 16000)));
  assert.ok(dec);
  let peak = 0;
  for (const s of dec.samples) peak = Math.max(peak, Math.abs(s));
  assert.ok(peak < 200, `silence peak ${peak}`);
  const short = speechLike(0.4);
  const dec2 = decodeAdpcmWav(b64Bytes(encodeAdpcmWavBase64([short], 16000)));
  assert.ok(dec2 && dec2.samples.length >= short.length);
});
