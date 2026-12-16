import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const kt = readFileSync('native/android/app/src/main/java/dev/hossainabir/voicebeam/VoiceTranslateEngine.kt', 'utf8');
const vt = readFileSync('src/lib/voiceTranslate.ts', 'utf8');
const app = readFileSync('src/App.tsx', 'utf8');
const worker = readFileSync('worker/index.ts', 'utf8');

test('v35 verified Google TTS male/female codes native + web', () => {
  for (const code of ['bnm','hid','urm','ard','eed','frb','deb','end','jac','rud','ccd']) {
    assert.ok(kt.includes(`"${code}"`), `native male ${code}`);
    assert.ok(vt.includes(`'${code}'`), `web male ${code}`);
  }
  for (const code of ['bnf','hia','cfn','arz','eea','fra','nfh','ena','jab','ruc','ccc','afs']) {
    assert.ok(kt.includes(`"${code}"`), `native female ${code}`);
    assert.ok(vt.includes(`'${code}'`), `web female ${code}`);
  }
  assert.match(kt, /Regex\("-x-\(\[a-z\]\{3\}\)"\)/);
  assert.match(vt, /MALE_TTS_CODES/);
});

test('v35 saved voice pref re-sent to native on app open', () => {
  assert.match(app, /syncNativeTranslateVoicePref\(loadTranslateVoicePref\(\)\)/);
});

test('v35 version 0.1.19', () => {
  assert.match(worker, /LATEST_APK_VERSION = '0\.1\.19'/);
});

test('v35 PWA old-device build target (J2-class Chrome)', () => {
  const vite = readFileSync('vite.config.ts', 'utf8');
  assert.match(vite, /target: 'es2018'/);
  assert.match(vite, /cssTarget: 'chrome80'/);
  const css = readFileSync('src/index.css', 'utf8');
  assert.match(css, /overflow-x: clip/);
  assert.match(css, /prefers-reduced-motion/);
});
