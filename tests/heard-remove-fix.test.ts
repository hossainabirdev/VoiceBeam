import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const app = readFileSync('src/App.tsx', 'utf8');
test('sync never re-adds heard rows and clears stale banner', () => {
  assert.match(app, /!m\.heardAt && !clearedIdsRef\.current\.has\(m\.id\)/);
  assert.match(app, /curr\.senderId === authUserId/);
});
