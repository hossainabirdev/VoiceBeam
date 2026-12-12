import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const row = readFileSync(new URL('../src/components/VoiceMessageRow.tsx', import.meta.url), 'utf8');

test('clip row shows only sender name, no @id route text', () => {
  assert.ok(row.includes('{message.senderName}'));
  assert.equal(row.includes('@{message.senderId}'), false);
  assert.equal(row.includes('routeLabel'), false);
  assert.equal(row.includes('(You)'), false);
});

test('clip row header wraps on mobile instead of overlapping', () => {
  assert.ok(row.includes('flex flex-wrap items-baseline'));
});
