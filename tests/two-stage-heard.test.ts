/* © 2026 Md. Abir Hossain — All Rights Reserved. VoiceBeam proprietary. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const app = readFileSync('src/App.tsx', 'utf8');
const worker = readFileSync('worker/index.ts', 'utf8');
test('stage1 heard keeps copy, stage2 manual removes both', () => {
  assert.match(app, /queueAck\(msg\.id, 'first'\)/);
  assert.match(app, /queueAck\(msg\.id, 'final'\)/);
  assert.match(app, /if \(message\.heardAt\) \{\s+finalizeHeardDirectClip/);
  assert.match(worker, /body\.phase === 'final' && row\.heard_at/);
  assert.match(worker, /type: 'voice:deleted', id: msgId/);
  assert.doesNotMatch(worker, /heard_at && r\.sender_id === userId/);
});
