import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const vt = readFileSync('src/lib/voiceTranslate.ts', 'utf8');
const worker = readFileSync('worker/index.ts', 'utf8');

test('v33 voice list is Auto/Male/Female only', () => {
  assert.match(vt, /export type TranslateVoicePref = 'auto' \| 'male' \| 'female';/);
  assert.doesNotMatch(vt, /male-in|female-in|male-bd|female-bd/);
  const options = vt.match(/\{ id: '(auto|male|female)'/g) || [];
  assert.equal(options.length, 3);
});

test('v33 old stored voice prefs migrate to male/female', () => {
  assert.match(vt, /raw\.startsWith\('male'\)\) return 'male'/);
  assert.match(vt, /raw\.startsWith\('female'\)\) return 'female'/);
});

test('v33 site download routes to worker', () => {
  assert.match(worker, /url\.pathname\.startsWith\('\/download\/'\)/);
  assert.match(worker, /releases\/latest\/download\/VoiceBeam\.apk/);
});

test('v33 version 0.1.18', () => {
  assert.match(worker, /LATEST_APK_VERSION = '0\.1\.18'/);
});

test('v33 top-12 languages mapped end to end', () => {
  const kt = readFileSync('native/android/app/src/main/java/dev/hossainabir/voicebeam/VoiceTranslateEngine.kt', 'utf8');
  const ladder = readFileSync('worker/translateLadder.ts', 'utf8');
  for (const code of ['en','bn','es','hi','ur','ar','fr','de','pt','ru','zh','ja']) {
    assert.match(vt, new RegExp(`code: '${code}'`), `picker ${code}`);
    assert.match(vt, new RegExp(`${code}: '[a-z]{2}-[A-Z]{2}'`), `web locale ${code}`);
    assert.match(kt, new RegExp(`"${code}" -> Locale\\("${code}", "[A-Z]{2}"\\)`), `native locale ${code}`);
    assert.ok(ladder.includes(`'${code}'`), `ladder ${code}`);
  }
});
