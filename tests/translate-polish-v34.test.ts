import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { prosodyChunks, translateLocaleFor } from '../src/lib/voiceTranslate.ts';
import { chunkForTranslate, cleanRepeatedText, runTranslateLadder, type AiRun } from '../worker/translateLadder.ts';

test('v34 prosody: question/exclaim lift pitch, statement flat', () => {
  const c = prosodyChunks('Hello friend. Are you ok? Great!');
  assert.equal(c.length, 3);
  assert.equal(c[0].pitchDelta, 0);
  assert.ok(c[1].pitchDelta > 0 && c[2].pitchDelta > c[1].pitchDelta);
});

test('v34 cleanup: punctuation tidy, meaning kept', () => {
  assert.equal(cleanRepeatedText('Hello  friend !!  How are you ?').text, 'Hello friend! How are you?');
});

test('v34 Arabic target accepts Arabic script (not wrong-script)', async () => {
  const script = [
    { text: 'Hello my friend', transcription_info: { language: 'en', language_probability: 0.95 } },
    { translated_text: 'مرحبا يا صديقي' },
  ];
  let i = 0;
  const run: AiRun = async () => script[Math.min(i++, script.length - 1)];
  const res = await runTranslateLadder({ candidates: [new Uint8Array(10)], targetLang: 'ar', aiRun: run });
  assert.equal(res.ok, true);
  assert.equal(res.translatedText, 'مرحبا يا صديقي');
});

test('v34 five focus languages mapped', () => {
  assert.equal(translateLocaleFor('bn'), 'bn-BD');
  assert.equal(translateLocaleFor('hi'), 'hi-IN');
  assert.equal(translateLocaleFor('ur'), 'ur-PK');
  assert.equal(translateLocaleFor('es'), 'es-ES');
  assert.equal(translateLocaleFor('ar'), 'ar-SA');
});

test('v34 settings compact: short summary, 3-col voice grid', () => {
  const s = readFileSync('src/components/SettingsModal.tsx', 'utf8');
  assert.match(s, /English to your language only/);
  assert.match(s, /grid grid-cols-3/);
  assert.doesNotMatch(s, /ON shows the globe on every friend card/);
});

test('v34 long voice: no truncation, sentence chunks cover all', async () => {
  const sentence = 'This is a long voice message sentence number X. ';
  const long = Array.from({ length: 80 }, (_, i) => sentence.replace('X', String(i))).join('');
  const chunks = chunkForTranslate(long);
  assert.ok(chunks.length > 1 && chunks.every((c) => c.length <= 1200));
  assert.ok(chunks.join(' ').includes('number 79'));
  let calls = 0;
  const run: AiRun = async (model) => {
    calls++;
    return calls === 1
      ? { text: long, transcription_info: { language: 'en', language_probability: 0.95 } }
      : { translated_text: 'অনুবাদ অংশ।' };
  };
  const res = await runTranslateLadder({ candidates: [new Uint8Array(10)], targetLang: 'bn', aiRun: run });
  assert.equal(res.ok, true);
  assert.equal(calls, 1 + chunks.length);
});
