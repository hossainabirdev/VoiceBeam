import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadTranslatePrefs, translateFailureMessage, translateOutcomeBadge } from '../src/lib/voiceTranslate';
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

test('fix1 server STT: Whisper detects source language (Bangla included)', () => {
  const worker = read('worker/index.ts') + read('worker/translateLadder.ts');
  assert.match(worker, /WHISPER_MODEL = '@cf\/openai\/whisper-large-v3-turbo'/);
  assert.match(worker, /TRANSLATE_MODEL = '@cf\/meta\/m2m100-1\.2b'/);
  assert.match(worker, /transcription_info/);
  assert.match(read('wrangler.jsonc'), /"ai": \{ "binding": "AI" \}/);
});

test('fix2 no silent fallback: reason messages, badges, same-language', () => {
  assert.match(
    translateFailureMessage('server-unavailable'),
    /Original voice — translation server unavailable/
  );
  assert.match(
    translateFailureMessage('same-language', 'bn', 'bn'),
    /already in বাংলা/
  );
  assert.match(translateFailureMessage('no-speech', 'es', 'bn'),
    /not clear enough.*heard: Español/);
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
    'Original · took too long' // v23 badge names the failure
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

test('fix4 picker: server translation, no packs to download', () => {
  const panel = read('src/components/ContactInboxPanel.tsx');
  assert.match(panel, /Ready — server translation on/);
  assert.doesNotMatch(panel, /Download translation \+ recognition packs/);
  const bridge = read('src/lib/nativeBridge.ts');
  assert.doesNotMatch(bridge, /getNativeTranslatePackStatus|downloadNativeTranslatePacks/);
});

test('fix5 server failure reasons surface honestly', () => {
  assert.match(translateFailureMessage('rate-limited'), /Original voice/);
  assert.match(translateFailureMessage('unauthorized'), /Original voice/);
  assert.match(translateFailureMessage(undefined), /Original voice —/);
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
