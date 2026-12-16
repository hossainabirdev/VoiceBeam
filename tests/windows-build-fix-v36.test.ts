import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const lock = readFileSync('windows/src-tauri/Cargo.lock', 'utf8');

function lockVersion(name: string): string {
  const match = lock.match(new RegExp(`name = "${name}"\\nversion = "([^"]+)"`));
  assert.ok(match, `${name} present in Cargo.lock`);
  return match[1];
}

test('v36 Cargo.lock: app version bumped, dependency versions untouched', () => {
  // The v35 global 0.1.18 -> 0.1.19 replace also rewrote the
  // find-msvc-tools dependency, whose 0.1.19 does not exist on
  // crates.io, breaking `cargo build --locked` on Windows CI.
  assert.equal(lockVersion('voicebeam-windows'), '0.1.19');
  assert.equal(lockVersion('find-msvc-tools'), '0.1.18');
});
