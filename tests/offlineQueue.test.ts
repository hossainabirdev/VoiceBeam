// VoiceBeam automated tests — offline send queue (localStorage path).
// Guards: queued voice survives, owner isolation, dedupe by id,
// 24h expiry constant matching the server voice-removal rule.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// Minimal localStorage shim (queue falls back to it without IndexedDB).
const store = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

const { queueList, queuePut, queueRemove, QUEUE_TTL_MS } = await import(
  '../src/lib/offlineQueue.ts'
);
type QueuedSend = import('../src/lib/offlineQueue.ts').QueuedSend;

function item(id: string, ownerId: string, createdAt: number): QueuedSend {
  return {
    id,
    ownerId,
    kind: 'voice',
    payload: { clientMessageId: id },
    targetLabel: '@friend',
    targetType: 'direct',
    createdAt,
    expiresAt: createdAt + QUEUE_TTL_MS,
    attempts: 0,
    nextAttemptAt: createdAt,
  };
}

beforeEach(() => store.clear());

test('queue TTL is exactly 24 hours', () => {
  assert.equal(QUEUE_TTL_MS, 24 * 60 * 60 * 1000);
});

test('put + list: owner isolation and oldest-first order', async () => {
  await queuePut(item('b', 'me', 2000));
  await queuePut(item('a', 'me', 1000));
  await queuePut(item('x', 'other', 500));
  const mine = await queueList('me');
  assert.deepEqual(mine.map((i) => i.id), ['a', 'b']);
  assert.deepEqual((await queueList('other')).map((i) => i.id), ['x']);
  assert.deepEqual(await queueList('nobody'), []);
});

test('dedupe: putting same id replaces, never duplicates', async () => {
  await queuePut(item('a', 'me', 1000));
  const retry = { ...item('a', 'me', 1000), attempts: 3 };
  await queuePut(retry);
  const mine = await queueList('me');
  assert.equal(mine.length, 1);
  assert.equal(mine[0].attempts, 3);
});

test('remove: only the named item goes', async () => {
  await queuePut(item('a', 'me', 1000));
  await queuePut(item('b', 'me', 2000));
  await queueRemove('a');
  assert.deepEqual((await queueList('me')).map((i) => i.id), ['b']);
  await queueRemove('missing'); // no crash
});
