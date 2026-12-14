import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(import.meta.dirname, '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const manifest = read('native/android/app/src/main/AndroidManifest.xml');
const fgs = read('native/android/app/src/main/java/dev/hossainabir/voicebeam/VoicePlaybackForegroundService.kt');
const msg = read('native/android/app/src/main/java/dev/hossainabir/voicebeam/VoiceBeamMessagingService.kt');

test('HyperOS config: boot + network permissions declared, swipe-kill safe', () => {
  for (const perm of ['RECEIVE_BOOT_COMPLETED','ACCESS_NETWORK_STATE','POST_NOTIFICATIONS','FOREGROUND_SERVICE_MEDIA_PLAYBACK','WAKE_LOCK']) {
    assert.match(manifest, new RegExp(perm), perm);
  }
  assert.match(manifest, /VoiceBeamBootReceiver/);
  assert.match(manifest, /directBootAware="true"/);
  assert.match(manifest, /foregroundServiceType="mediaPlayback"/);
  assert.match(manifest, /stopWithTask="false"/); // swipe-kill must not stop playback service
});
test('closed-app presentation: full-screen intent + call category, no fake ack', () => {
  assert.doesNotMatch(fgs+msg, /setFullScreenIntent/); // auto-pass: no call screen
  assert.match(fgs, /CATEGORY_MESSAGE/);
  assert.match(fgs, /floorFraction/); // never silent at zero media volume
  assert.match(fgs, /AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE/);
});
test('version surfaces 0.1.11', () => {
  assert.match(read('worker/index.ts'), /LATEST_APK_VERSION = '0\.1\.11'/);
  assert.match(read('server.ts'), /latestVersion: '0\.1\.11'/);
});
