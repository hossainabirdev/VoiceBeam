import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const ktDir = join(root, 'native/android/app/src/main/java/dev/hossainabir/voicebeam');

test('exactly one package declaration per Kotlin file (run #34 root cause)', () => {
  for (const file of readdirSync(ktDir).filter((f) => f.endsWith('.kt'))) {
    const packages = readFileSync(join(ktDir, file), 'utf8')
      .split('\n')
      .filter((l) => l.startsWith('package '));
    assert.equal(packages.length, 1, `${file} has ${packages.length} package declarations`);
  }
});

test('no duplicate Kotlin imports and version stays 0.1.17 with 10MB gate', () => {
  for (const file of readdirSync(ktDir).filter((f) => f.endsWith('.kt'))) {
    const imports = readFileSync(join(ktDir, file), 'utf8')
      .split('\n')
      .filter((l) => l.startsWith('import '))
      .map((l) => l.trim());
    const dupes = imports.filter((v, i) => imports.indexOf(v) !== i);
    assert.deepEqual(dupes, [], `${file} duplicate imports: ${dupes.join(', ')}`);
  }
  assert.match(readFileSync(join(root, 'worker/index.ts'), 'utf8'), /LATEST_APK_VERSION = '0\.1\.17'/);
  assert.match(
    readFileSync(join(root, '.github/workflows/voicebeam-android-apk.yml'), 'utf8'),
    /10485760/
  );
});
