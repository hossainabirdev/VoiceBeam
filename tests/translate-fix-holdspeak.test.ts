import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  candidateRecognitionLocales,
  candidateSourceCodes,
  languageIdConfident,
  loadTranslatePrefs,
  normalizeRecognizerConfidence,
  recognitionLocaleFor,
  summarizePackStatus,
  transcriptionAmbiguous,
  translateFailureMessage,
  translateOutcomeBadge,
  translationConfident,
} from '../src/lib/voiceTranslate';
import {
  HOLD_SPEAK_CAPTURE_GAIN,
  LOUDNESS_MAX_GAIN,
  LOUDNESS_PEAK_CEILING,
  LOUDNESS_TARGET_RMS,
  loudnessGainForClip,
  normalizeClipChunks,
  softLimitSample,
} from '../src/lib/audioEngine';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const KT = 'native/android/app/src/main/java/dev/hossainabir/voicebeam';

test('fix1 explicit source language: candidate locales, Bangla first', () => {
  assert.equal(recognitionLocaleFor('bn'), 'bn-BD');
  assert.equal(recognitionLocaleFor('hi'), 'hi-IN');
  assert.equal(recognitionLocaleFor('ko'), null);
  // Target en: likely sources first, target last (same-language label).
  assert.deepEqual(candidateSourceCodes('en').slice(0, 4),
    ['bn', 'hi', 'ur', 'es']);
  assert.equal(candidateSourceCodes('en').at(-1), 'en'); // target last
  assert.deepEqual(candidateRecognitionLocales('en').slice(0, 4),
    ['bn-BD', 'hi-IN', 'ur-PK', 'es-ES']);
  // Target bn: Bangla still tried last so same-language is labelled.
  const forBn = candidateSourceCodes('bn');
  assert.equal(forBn[forBn.length - 1], 'bn');
  assert.equal(forBn[0], 'hi');
  assert.equal(candidateSourceCodes('bn').length, 12); // top12 kept
  const engine = read(`${KT}/VoiceTranslateEngine.kt`);
  assert.match(engine, /putExtra\(RecognizerIntent\.EXTRA_LANGUAGE, locale\)/);
  assert.match(engine, /checkRecognitionSupport\(/);
  assert.match(engine, /triggerModelDownload\(/);
  assert.match(engine, /ModelDownloadListener/);
  assert.match(engine, /EXTRA_ENABLE_LANGUAGE_DETECTION/);
  assert.match(engine, /EXTRA_ENABLE_LANGUAGE_SWITCH/);
  assert.match(engine, /LANGUAGE_SWITCH_BALANCED/);
  assert.match(engine, /onLanguageDetection/);
  assert.match(engine, /DETECTED_LANGUAGE/);
  assert.match(engine, /recognition-pack-missing/);
  assert.match(engine, /"bn" to "bn-BD"/);
});

test('fix2 no silent fallback: reason messages, badges, same-language', () => {
  assert.match(
    translateFailureMessage('recognition-pack-missing'),
    /Original voice — speech-recognition language pack is not downloaded/
  );
  assert.match(
    translateFailureMessage('same-language', 'bn', 'bn'),
    /already in বাংলা/
  );
  assert.match(translateFailureMessage('low-confidence', 'es', 'bn'),
    /not confident enough \(heard: Español/);
  assert.match(translateFailureMessage(undefined), /Original voice —/);
  assert.equal(
    translateOutcomeBadge({ spoken: true, sourceLang: 'es', targetLang: 'bn' }),
    'Translated es → bn'
  );
  assert.equal(
    translateOutcomeBadge({ spoken: false, targetLang: 'bn', reason: 'same-language' }),
    'Original · already bn'
  );
  assert.equal(
    translateOutcomeBadge({ spoken: false, targetLang: 'bn', reason: 'timeout' }),
    'Original · not translated'
  );
  const app = read('src/App.tsx');
  assert.match(app, /translateNotice/);
  assert.match(app, /translateFailureMessage\(/);
  assert.match(app, /showOutcome\(\{ spoken: false, targetLang: translateTarget, reason: 'timeout' \}\)/);
  const row = read('src/components/VoiceMessageRow.tsx');
  assert.match(row, /translateOutcomeBadge\(translateOutcome\)/);
  const fgs = read(`${KT}/VoicePlaybackForegroundService.kt`);
  assert.match(fgs, /showTranslateFailureNotice/);
  assert.match(fgs, /Original voice — \$detail/);
});

test('fix3 closed-app: native mirror, UI opens OFF, FGS uses mirror', () => {
  assert.deepEqual(loadTranslatePrefs(), {}); // web UI always OFF on open
  const engine = read(`${KT}/VoiceTranslateEngine.kt`);
  assert.match(engine, /KEY_TRANSLATE_PREFS = "translate_session_prefs_json"/);
  assert.match(engine, /putString\(KEY_TRANSLATE_PREFS, json\.toString\(\)\)\.commit\(\)/);
  assert.match(engine, /fun persistedPrefs\(context: Context\)/);
  assert.match(engine, /fun targetFor\(context: Context, senderId: String\?\)/);
  assert.match(engine, /remove\(KEY_TRANSLATE_PREFS\)\.commit\(\)/);
  const plugin = read(`${KT}/VoiceBeamNativePlugin.kt`);
  assert.match(plugin, /clearSessionPrefs\(context\)/); // UI open clears
  assert.match(plugin, /setSessionPrefs\(context, prefs\)/);
  const fgs = read(`${KT}/VoicePlaybackForegroundService.kt`);
  assert.match(fgs, /targetFor\(applicationContext, item\.senderId\)/);
  assert.match(fgs, /item\.targetType == "direct"/); // emergency/channel excluded
  const inbox = read('src/components/ContactInboxPanel.tsx');
  assert.match(inbox, /syncNativeTranslatePrefs\(\{\}\)/); // inbox mount clears
});

test('fix4 picker: both pack statuses + download action', () => {
  const summary = summarizePackStatus({
    targetLang: 'bn',
    translateReady: true,
    recognitionInstalled: [],
    recognitionPending: [],
    recognitionDownloadable: ['bn-BD', 'es-ES'],
    sdk: 34,
    recognizerAvailable: true,
  });
  assert.equal(summary.ready, false); // translation alone is not ready
  assert.match(summary.translateLabel, /Translation pack: ready/);
  assert.match(summary.recognitionLabel, /not downloaded \(bn-BD, es-ES\)/);
  assert.deepEqual(summary.downloadableLocales, ['bn-BD', 'es-ES']);
  const ready = summarizePackStatus({
    targetLang: 'bn', translateReady: true,
    recognitionInstalled: ['es-ES'], recognitionPending: [],
    recognitionDownloadable: [], sdk: 33, recognizerAvailable: true,
  });
  assert.equal(ready.ready, true);
  const old = summarizePackStatus({
    targetLang: 'bn', translateReady: true,
    recognitionInstalled: ['es-ES'], recognitionPending: [],
    recognitionDownloadable: [], sdk: 32, recognizerAvailable: false,
  });
  assert.equal(old.ready, false);
  assert.match(old.recognitionLabel, /Android 13\+/);
  const inbox = read('src/components/ContactInboxPanel.tsx');
  assert.match(inbox, /summary\.translateLabel/);
  assert.match(inbox, /summary\.recognitionLabel/);
  assert.match(inbox, /Download translation \+ recognition packs/);
  assert.match(inbox, /downloadNativeTranslatePacks\(code\)/);
  const bridge = read('src/lib/nativeBridge.ts');
  assert.match(bridge, /getTranslatePackStatus/);
  assert.match(bridge, /downloadTranslatePacks/);
  const plugin = read(`${KT}/VoiceBeamNativePlugin.kt`);
  assert.match(plugin, /fun getTranslatePackStatus\(call: PluginCall\)/);
  assert.match(plugin, /fun downloadTranslatePacks\(call: PluginCall\)/);
});

test('fix5 confidence sane: -1/NaN/>1 unknown, gates still decide', () => {
  assert.equal(normalizeRecognizerConfidence(-1), null);
  assert.equal(normalizeRecognizerConfidence(Number.NaN), null);
  assert.equal(normalizeRecognizerConfidence(1.7), null);
  assert.equal(normalizeRecognizerConfidence(undefined), null);
  assert.equal(normalizeRecognizerConfidence(0), 0);
  assert.equal(normalizeRecognizerConfidence(0.8), 0.8);
  // Unknown score does not hard-fail; low real score does.
  assert.equal(translationConfident(-1, 'es', 'bn'), true);
  assert.equal(translationConfident(0.4, 'es', 'bn'), false);
  assert.equal(translationConfident(0.9, 'bn', 'bn'), false); // same lang
  assert.equal(transcriptionAmbiguous(['hola', 'hello'], [-1, -1]), false);
  assert.equal(transcriptionAmbiguous(['hola', 'hello'], [0.62, 0.58]), true);
  assert.equal(languageIdConfident(0.9, 0.05), true);
  assert.equal(languageIdConfident(0.6, 0.55), false);
  assert.equal(languageIdConfident(-1), false);
  const engine = read(`${KT}/VoiceTranslateEngine.kt`);
  assert.match(engine, /fun saneConfidence\(raw: Float\?\): Float\?/);
});

test('holdspeak loudness gain: quiet boosted, loud unchanged, ceiling', () => {
  assert.equal(LOUDNESS_TARGET_RMS, 0.16);
  // Quiet clip (voiced RMS 0.02, peak 0.08): boosted toward target.
  const quietGain = loudnessGainForClip(0.02, 0.08);
  assert.ok(quietGain > 5 && quietGain <= LOUDNESS_MAX_GAIN, `gain ${quietGain}`);
  assert.ok(Math.abs(0.02 * quietGain - LOUDNESS_TARGET_RMS) < 0.02);
  // Very quiet: capped, never explodes the noise floor.
  assert.equal(loudnessGainForClip(0.005, 0.02), LOUDNESS_MAX_GAIN);
  // Loud clip already at/above target: unchanged.
  assert.equal(loudnessGainForClip(0.16, 0.7), 1);
  assert.equal(loudnessGainForClip(0.3, 0.95), 1);
  // Near-silence / invalid: unchanged.
  assert.equal(loudnessGainForClip(0.001, 0.01), 1);
  assert.equal(loudnessGainForClip(Number.NaN, 0.5), 1);
  // Peak ceiling: one pop does not keep quiet speech faint (gain >= 1,
  // limiter absorbs), and peak*gain stays within limiter headroom
  // unless the floor of 1 applies.
  const popGain = loudnessGainForClip(0.02, 0.9);
  assert.ok(popGain >= 1);
  assert.ok(0.9 * popGain <= LOUDNESS_PEAK_CEILING + 0.001);
  // Limiter ceiling: output always below full scale, no hard clip.
  for (const x of [0.5, 0.75, 1, 1.4, 3, 10, -10]) {
    assert.ok(Math.abs(softLimitSample(x)) < 1, `softLimit ${x}`);
  }
  assert.equal(softLimitSample(0.5), 0.5); // linear for normal voice
});

test('holdspeak normalize: quiet clip reaches loud RMS, peak limited', () => {
  const rate = 24000;
  const quiet = new Int16Array(rate);
  for (let i = 0; i < quiet.length; i++) {
    quiet[i] = Math.round(0.03 * 32768 * Math.sin((2 * Math.PI * 300 * i) / rate));
  }
  const [out] = normalizeClipChunks([quiet]);
  let sq = 0;
  let peak = 0;
  for (const v of out) {
    sq += (v / 32768) ** 2;
    peak = Math.max(peak, Math.abs(v));
  }
  const rms = Math.sqrt(sq / out.length);
  assert.ok(rms > 0.08, `quiet Hold Speak clip boosted, rms ${rms.toFixed(3)}`);
  assert.ok(peak <= 32767, `peak ${peak} not clipped`);
  // Capture-side makeup + normalized fallback + native gain wiring.
  assert.equal(HOLD_SPEAK_CAPTURE_GAIN, 2.2);
  const app = read('src/App.tsx');
  assert.match(app, /HOLD_SPEAK_CAPTURE_GAIN/);
  assert.match(app, /createDynamicsCompressor\(\)/);
  assert.match(app, /normalizeClipChunks\(\[pcm24\]\)/);
  const fgs = read(`${KT}/VoicePlaybackForegroundService.kt`);
  assert.match(fgs, /normalizeWavLoudnessInPlace\(playFile\)/);
  assert.match(fgs, /voicedRms >= 0\.16 \* 0\.9/); // loud unchanged native
});
