import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { translateFailureMessage } from '../src/lib/voiceTranslate';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const KT = 'native/android/app/src/main/java/dev/hossainabir/voicebeam';

test('v16 server translate endpoint: auth, access, rate limit, AI models', () => {
  const worker = read('worker/index.ts') + read('worker/translateLadder.ts');
  assert.match(worker, /pathname === '\/api\/voice\/translate'/);
  assert.match(worker, /@cf\/openai\/whisper-large-v3-turbo/);
  assert.match(worker, /@cf\/meta\/m2m100-1\.2b/);
  assert.match(worker, /canUserAccessMessage\(authAcc\.user_id, msg\)/);
  assert.match(worker, /verifyClipToken\(sig, clipId/);
  assert.match(worker, /checkRateLimit\(rateKey, 240, 60 \* 60 \* 1000\)/); // v23: cache-first, AI runs only
  assert.match(worker, /msg\.kind !== 'voice'/);
  assert.match(worker, /reason: 'server-unavailable'/);
  assert.match(worker, /reason: 'same-language'/);
  assert.match(read('wrangler.jsonc'), /"ai": \{ "binding": "AI" \}/);
  assert.doesNotMatch(worker, /GEMINI|GROQ|api[_-]?key/i);
});

test('v16 native slim: no ML Kit, server call, TTS pitch match kept', () => {
  const engine = read(`${KT}/VoiceTranslateEngine.kt`);
  assert.doesNotMatch(engine, /com\.google\.mlkit|SpeechRecognizer/);
  assert.match(engine, /requestServerTranslation/);
  assert.match(engine, /estimatePitchHz/);
  assert.match(engine, /setPitch\(match\.pitch\)/);
  const apply = read('scripts/apply-native.mjs');
  assert.doesNotMatch(apply, /implementation 'com\.google\.mlkit:translate:/);
  const wf = read('.github/workflows/voicebeam-android-apk.yml');
  assert.match(wf, /APK size gate \(max 10 MB\)/);
  assert.match(wf, /10485760/);
});

test('v16 failure reasons are user-visible, original plays', () => {
  assert.match(translateFailureMessage('server-unavailable'), /Original voice — translation server unavailable/);
  assert.match(translateFailureMessage('rate-limited'), /limit reached/);
  assert.match(translateFailureMessage('same-language', 'bn', 'bn'), /already in বাংলা/);
});

test('v16 version 0.1.18 surfaces', () => {
  assert.match(read('worker/index.ts'), /LATEST_APK_VERSION = '0\.1\.18'/);
  assert.match(read('server.ts'), /latestVersion: '0\.1\.18'/);
});
