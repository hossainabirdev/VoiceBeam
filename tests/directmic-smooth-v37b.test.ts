import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync('src/lib/audioEngine.ts', 'utf8');

test('v37b mobile sender capture uses precomputed resample kernel', () => {
  // Integer ratio (48k -> 24k) kernel built once, no per-sample trig
  assert.match(src, /Number\.isInteger\(this\.ratio\)/);
  assert.match(src, /this\.kernel = k/);
  assert.match(src, /buf\[pos \+ d\] \* this\.kernel\[d \+ SINC_HALF_TAPS\]/);
  // Non-integer ratios keep the exact sinc path
  assert.match(src, /v = sincSample\(buf, pos, this\.cutoff\)/);
  // No number[] push growth in the capture hot loop
  assert.doesNotMatch(src, /outSamples\.push/);
});

test('v37b keeps v37 receiver jitter buffer', () => {
  assert.match(src, /jitterTargetSec = 0\.12/);
  assert.match(src, /Math\.min\(this\.jitterTargetSec, 0\.14\)/);
  assert.match(src, /nextPlayTime < now \+ 0\.03/);
});
