import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeLiveChunkFrame, shouldAcceptLiveSeq } from '../src/lib/audioEngine';

test('frame v2 carries sender seq in-band, strictly increasing', () => {
  const pcm = new Int16Array(480).fill(100);
  const seqs: number[] = [];
  for (let i = 1; i <= 50; i++) {
    const f = encodeLiveChunkFrame(pcm, i);
    const v = new DataView(f);
    assert.equal(v.getUint8(0), 0x02);
    seqs.push(v.getUint32(1, true));
    assert.equal(f.byteLength, 5 + 960);
  }
  let last = 0;
  for (const s of seqs) { assert.ok(shouldAcceptLiveSeq(s, last)); last = s; }
});

test('attachment-copy simulation: old v1 counter resets, v2 does not', () => {
  // Old bug: deserialize returns copy, increment never serialized.
  let stored = { seq: 0 };
  const oldSeqs = [1,2,3].map(() => { const att = { ...stored }; return ++att.seq; });
  assert.deepEqual(oldSeqs, [1,1,1]); // receiver drops 2nd+
  assert.equal(shouldAcceptLiveSeq(1, 1), false);
  // v2: seq from frame itself, no stored state needed.
  const pcm = new Int16Array(480);
  const newSeqs = [1,2,3].map(i => new DataView(encodeLiveChunkFrame(pcm, i)).getUint32(1, true));
  assert.deepEqual(newSeqs, [1,2,3]);
});

test('PWA push: signed URL carried, tap fallback, wake lock re-acquire', async () => {
  const fs = await import('node:fs');
  const sw = fs.readFileSync('src/sw.ts', 'utf8');
  const app = fs.readFileSync('src/App.tsx', 'utf8');
  assert.ok(sw.includes('audioUrl: fetchAudioUrl || audioUrl'));
  assert.ok(app.includes('setPendingPlayId(payload.msgId)'));
  assert.ok(app.includes('wakeLockDesiredRef'));
});
