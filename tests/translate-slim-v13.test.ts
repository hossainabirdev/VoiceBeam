import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { TRANSLATE_LANGUAGES, filterTranslateLanguages, isTranslateLanguageCode } from '../src/lib/voiceTranslate';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('v13 slim: exactly top 12 languages', () => {
  assert.deepEqual(TRANSLATE_LANGUAGES.map((l) => l.code),
    ['en','bn','es','hi','ur','ar','fr','de','pt','ru','zh','ja']);
  assert.equal(isTranslateLanguageCode('ko'), false);
  assert.equal(filterTranslateLanguages('bangla')[0]?.code, 'bn');
  assert.equal(filterTranslateLanguages('korean').length, 0);
});

test('v13 slim: unbundled language-id, no bundled model dep, ABI filters', () => {
  const apply = read('scripts/apply-native.mjs');
  assert.match(apply, /play-services-mlkit-language-id:17\.0\.0/);
  assert.doesNotMatch(apply, /implementation 'com\.google\.mlkit:language-id:/);
  assert.match(apply, /abiFilters "arm64-v8a", "armeabi-v7a"/);
  assert.doesNotMatch(apply, /x86_64/);
  assert.match(apply, /useLegacyPackaging = true/);
});

test('v13 slim: workflow APK size gate 20MB + version 0.1.14', () => {
  const wf = read('.github/workflows/voicebeam-android-apk.yml');
  assert.match(wf, /APK size gate \(max 20 MB\)/);
  assert.match(wf, /20971520/);
  assert.match(read('worker/index.ts'), /LATEST_APK_VERSION = '0\.1\.14'/);
  assert.match(read('server.ts'), /latestVersion: '0\.1\.14'/);
  assert.match(read('README.md'), /12 top languages/);
});

test('v13 polish: download progress -> ready state, honest failure', () => {
  const panel = read('src/components/ContactInboxPanel.tsx');
  assert.match(panel, /Downloading language pack/);
  assert.match(panel, /Ready — works offline now/);
  assert.match(panel, /Download failed — original voice will play/);
  assert.match(panel, /animate-spin/);
  const plugin = read('native/android/app/src/main/java/dev/hossainabir/voicebeam/VoiceBeamNativePlugin.kt');
  assert.match(plugin, /put\("ready", ready\)/);
  const engine = read('native/android/app/src/main/java/dev/hossainabir/voicebeam/VoiceTranslateEngine.kt');
  assert.match(engine, /downloadModelIfNeeded\(\)/);
  assert.doesNotMatch(engine, /ko-KR|id-ID/);
});
