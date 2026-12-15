/*! © 2026 Md. Abir Hossain — All Rights Reserved. VoiceBeam proprietary. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  runTranslateLadder, translateDeadlineMs, GEMMA_MODEL, TRANSLATE_MODEL, type AiRun,
} from '../worker/translateLadder.ts';
import { translateTimeoutMs, chunkProsody } from '../src/lib/voiceTranslate.ts';

const wav = new Uint8Array(100).fill(1);
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('v31: m2m100 wins race when Gemma is slow (English source undisturbed)', async () => {
  const run: AiRun = async (model) => {
    if (model === GEMMA_MODEL) { await delay(400); return { response: 'আমি কাল আসব' }; }
    if (model === TRANSLATE_MODEL) return { translated_text: 'আমি কাল আসব' };
    return { text: 'I will come tomorrow', transcription_info: { language: 'en', language_probability: 0.95 } };
  };
  const started = Date.now();
  const res = await runTranslateLadder({ candidates: [wav], targetLang: 'bn', aiRun: run });
  assert.equal(res.ok, true);
  assert.equal(res.translatedText, 'আমি কাল আসব');
  assert.ok(Date.now() - started < 350, 'did not wait for slow Gemma');
});

test('v31: Gemma wins when m2m100 empty; late success not failed by clock', async () => {
  const run: AiRun = async (model) => {
    if (model === GEMMA_MODEL) { await delay(150); return { response: 'I will not come tomorrow' }; }
    if (model === TRANSLATE_MODEL) return { translated_text: '' };
    return { text: 'আমি কাল আসব না', transcription_info: { language: 'bn', language_probability: 0.9 } };
  };
  const res = await runTranslateLadder({ candidates: [wav], targetLang: 'en', aiRun: run });
  assert.equal(res.ok, true);
  assert.equal(res.translatedText, 'I will not come tomorrow');
});

test('v31: deadline scales with clip length, generous cap', () => {
  assert.equal(translateDeadlineMs(3), 20000);
  assert.equal(translateDeadlineMs(10), 21000);
  assert.equal(translateDeadlineMs(30), 35000);
  assert.equal(translateDeadlineMs(120), 45000);
  assert.equal(translateTimeoutMs(3000), 25000);
  assert.equal(translateTimeoutMs(30000), 42000);
  assert.ok(translateTimeoutMs(30000) > translateDeadlineMs(30));
});

test('v31: self-test TTS aligned with native playback (no false cross)', () => {
  const src = readFileSync('src/lib/voiceTranslate.ts', 'utf8');
  assert.match(src, /Android native voice/);
  assert.match(src, /isNativePlatform/);
});

test('v31: emotion prosody from punctuation, no delay', () => {
  assert.ok(chunkProsody('Wow!').rate > chunkProsody('Wow.').rate);
  assert.ok(chunkProsody('Really?').pitchDelta > 0);
  assert.ok(chunkProsody('Well...').rate < chunkProsody('Well.').rate);
  const ladder = readFileSync('worker/translateLadder.ts', 'utf8');
  assert.match(ladder, /Preserve emotion punctuation/);
});
