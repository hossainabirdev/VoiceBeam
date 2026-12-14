import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const ktDir = join(root, 'native/android/app/src/main/java/dev/hossainabir/voicebeam');

test('no duplicate Kotlin imports in any native file (run #32 root cause)', () => {
  for (const file of readdirSync(ktDir).filter((f) => f.endsWith('.kt'))) {
    const imports = readFileSync(join(ktDir, file), 'utf8')
      .split('\n')
      .filter((l) => l.startsWith('import '))
      .map((l) => l.trim());
    const dupes = imports.filter((v, i) => imports.indexOf(v) !== i);
    assert.deepEqual(dupes, [], `${file} duplicate imports: ${dupes.join(', ')}`);
  }
});

test('version surfaces stay 0.1.14 and size gate present', () => {
  assert.match(readFileSync(join(root, 'worker/index.ts'), 'utf8'), /LATEST_APK_VERSION = '0\.1\.14'/);
  assert.match(readFileSync(join(root, 'server.ts'), 'utf8'), /latestVersion: '0\.1\.14'/);
  assert.match(
    readFileSync(join(root, '.github/workflows/voicebeam-android-apk.yml'), 'utf8'),
    /20971520/
  );
});
