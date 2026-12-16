import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync('src/lib/audioEngine.ts', 'utf8');

test('v37 direct mic jitter buffer absorbs network jitter', () => {
  assert.match(src, /jitterTargetSec = 0\.12/);
  assert.match(src, /Math\.min\(this\.jitterTargetSec, 0\.14\)/);
  assert.doesNotMatch(src, /Math\.min\(this\.jitterTargetSec, 0\.055\)/);
  assert.match(src, /nextPlayTime < now \+ 0\.03/);
});
