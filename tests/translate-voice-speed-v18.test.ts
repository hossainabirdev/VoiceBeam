import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read=(p:string)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const worker=read('worker/index.ts')+read('worker/translateLadder.ts');
const engine=read('native/android/app/src/main/java/dev/hossainabir/voicebeam/VoiceTranslateEngine.kt');
const plugin=read('native/android/app/src/main/java/dev/hossainabir/voicebeam/VoiceBeamNativePlugin.kt');
const inbox=read('src/components/ContactInboxPanel.tsx');

test('v30 transcribe-only + cache',()=>{
  assert.match(worker,/task: 'transcribe'/);
  assert.doesNotMatch(worker,/task: 'translate'/);
  assert.match(worker,/translate_cache/);
  assert.match(worker,/cached: true/);
});
test('v18 gender voice + indian english',()=>{
  assert.match(engine,/Locale\("en", "IN"\)/);
  assert.match(engine,/genderScore/);
  assert.match(engine,/sender male -> male voice/);
  assert.match(engine,/pitchHz >= 160f/);
});
test('v30 fast path: no pitch wait, prefetch + deadline',()=>{
  assert.doesNotMatch(engine,/pitchFuture/);
  assert.match(engine,/prefetchTranslation/);
  assert.match(engine,/HARD_CAP_MS = 9_000L/);
});
test('v18 closed-app stays, open turns off',()=>{
  assert.match(plugin,/clearSessionPrefs\(context\)/);
  assert.match(inbox,/resetSessionTranslatePrefs\(\)/);
  assert.match(engine,/persistedPrefs/);
});
test('v18 version 0.1.18',()=>{
  assert.match(worker,/LATEST_APK_VERSION = '0\.1\.18'/);
});
test('v18 settings globe toggle default off',()=>{
  const vt=read('src/lib/voiceTranslate.ts');
  const settings=read('src/components/SettingsModal.tsx');
  assert.match(vt,/let globeVisible = false/);
  assert.match(settings,/Show translate globe button/);
  assert.match(settings,/setTranslateGlobeVisible\(!globeVisible\)/);
  assert.match(inbox,/translateNative && globeVisible/);
});
test('v18 accent not american',()=>{
  assert.match(engine,/Locale\("bn", "BD"\)/);
  assert.doesNotMatch(engine,/Locale\("en", "US"\)/);
});
test('v18 picker no search, smooth scroll list',()=>{
  assert.doesNotMatch(inbox,/Search language/);
  assert.match(inbox,/TRANSLATE_LANGUAGES\.map/);
  assert.match(inbox,/overscroll-contain touch-pan-y/);
});
test('v18 repetition guard',()=>{
  assert.match(worker,/cleanRepeatedText/);
  assert.match(worker,/condition_on_previous_text: false/);
  assert.match(worker,/low-confidence/);
});
test('v18 pwa web translate',()=>{
  const vt=read('src/lib/voiceTranslate.ts');
  const app=read('src/App.tsx');
  assert.match(vt,/webTranslateAndSpeak/);
  assert.match(vt,/en-IN/);
  assert.match(vt,/bn-BD/);
  assert.match(app,/webTranslateAndSpeak\(msg\.audioUrl/);
});
test('v18 voice choices + tone prosody',()=>{
  const vt=read('src/lib/voiceTranslate.ts');
  const settings=read('src/components/SettingsModal.tsx');
  assert.match(vt,/TRANSLATE_VOICE_OPTIONS/);
  assert.match(vt,/previewTranslateVoice/);
  assert.match(settings,/Translate voice/);
  assert.match(engine,/angry\/urgent\/excited\/happy/);
  assert.match(engine,/sad\/calm/);
  assert.match(engine,/setVoicePref/);
});
test('v18 sequential voice queue one by one in order', async () => {
  const { VoiceTrafficCoordinator } = await import('../src/lib/voiceQueue.ts');
  const started: string[] = [];
  const c = new VoiceTrafficCoordinator({
    onStartClip: (t: any) => started.push(t.id),
    onStartLive: () => {}, onPlayLiveChunk: () => {}, onEndLive: () => {},
    getLiveRemainingMs: () => 0,
  } as any);
  const mk = (id: string) => ({ id, message: { id }, cue: 'alert', clearAfter: false } as any);
  c.enqueueClip(mk('a')); c.enqueueClip(mk('b')); c.enqueueClip(mk('c'));
  c.enqueueClip(mk('b')); // duplicate never drops/duplicates queue
  assert.deepEqual(started, ['a']); // no overlap
  c.completeClip('c'); // out-of-order complete ignored
  assert.deepEqual(started, ['a']);
  c.heartbeatClip('a');
  c.completeClip('a');
  assert.deepEqual(started, ['a', 'b']);
  c.completeClip('b');
  assert.deepEqual(started, ['a', 'b', 'c']);
  const svc = read('native/android/app/src/main/java/dev/hossainabir/voicebeam/VoicePlaybackForegroundService.kt');
  assert.match(svc, /playbackQueue\.addLast\(item\)/); // closed-app FIFO
  assert.match(svc, /playbackQueue\.removeFirst\(\)/);
  assert.match(svc, /acquire\(180_000L\)/);
});
test('v18 language catch detect badge same uncertain',()=>{
  assert.match(worker,/detectScriptLang/);
  assert.doesNotMatch(worker,/reason: 'language-uncertain'/); // v25 ensure ladder
  assert.match(worker,/language_probability/);
  assert.match(worker,/reason: 'same-language', sourceLang/);
  const vt=read('src/lib/voiceTranslate.ts');
  assert.match(vt,/Translated \$\{from\}\$\{outcome\.targetLang\}/);
  assert.match(vt,/language-uncertain/);
});
test('v18 code-switching mixed language',()=>{
  assert.match(worker,/detectMixedLang/);
  assert.match(worker,/\+en`/);
  assert.match(worker,/source_lang: source\.split\('\+'\)\[0\]/);
});
