import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  compareVersions,
  parseVersion,
  shouldShowUpdate,
} from '../src/lib/appVersion';

test('parseVersion accepts v-prefix and plain, rejects junk', () => {
  assert.deepEqual(parseVersion('v0.1.8'), [0, 1, 8]);
  assert.deepEqual(parseVersion('1.2.3'), [1, 2, 3]);
  assert.equal(parseVersion('1.0'), null);
  assert.equal(parseVersion(''), null);
  assert.equal(parseVersion(null), null);
  assert.equal(parseVersion(undefined), null);
});

test('compareVersions orders numerically, not lexicographically', () => {
  assert.equal(compareVersions('0.1.9', '0.1.8'), 1);
  assert.equal(compareVersions('0.1.10', '0.1.9'), 1);
  assert.equal(compareVersions('0.2.0', '0.1.99'), 1);
  assert.equal(compareVersions('1.0.0', '0.9.9'), 1);
  assert.equal(compareVersions('0.1.8', '0.1.8'), 0);
  assert.equal(compareVersions('0.1.7', '0.1.8'), -1);
});

test('banner shows only when latest is newer than installed', () => {
  assert.equal(shouldShowUpdate('0.1.8', '0.1.9', null), true);
  assert.equal(shouldShowUpdate('0.1.9', '0.1.9', null), false);
  assert.equal(shouldShowUpdate('0.1.9', '0.1.8', null), false);
});

test('unknown installed (APK <= v0.1.8) only when latest beats baseline', () => {
  assert.equal(shouldShowUpdate(null, '0.1.8', null), false);
  assert.equal(shouldShowUpdate(null, '0.1.9', null), true);
});

test('dismiss remembers the version, newer release shows again', () => {
  assert.equal(shouldShowUpdate('0.1.8', '0.1.9', '0.1.9'), false);
  assert.equal(shouldShowUpdate('0.1.8', '0.1.10', '0.1.9'), true);
});

test('bad latest never shows', () => {
  assert.equal(shouldShowUpdate('0.1.8', null, null), false);
  assert.equal(shouldShowUpdate('0.1.8', 'junk', null), false);
});
