import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const vt = readFileSync('src/lib/voiceTranslate.ts', 'utf8');
const panel = readFileSync('src/components/ContactInboxPanel.tsx', 'utf8');
const settings = readFileSync('src/components/SettingsModal.tsx', 'utf8');

test('v38 tray persists translate prefs and globe across restarts', () => {
  assert.match(vt, /isTrayTranslatePersistent/);
  assert.match(vt, /VoiceBeamWindowsTray/);
  assert.match(vt, /voicebeam_translate_tray_prefs/);
  assert.match(vt, /voicebeam_translate_tray_globe/);
  // Inbox auto-off reset must not wipe the tray choice
  assert.match(panel, /claimTranslateSessionReset\(\) && !isTrayTranslatePersistent\(\)/);
});

test('v38 web TTS attempts speak even when voice list omits target voice', () => {
  // WebView2 getVoices() can omit installed SAPI voices; giving up
  // before speaking made tray translate silently play original.
  assert.doesNotMatch(vt, /if \(!voice && targetLang !== 'en'\)/);
});

test('v38 self-test tests the picked language, not hardcoded English', () => {
  assert.match(settings, /runTranslateSelfTest\(loadLastTranslatePick\(\) \|\| 'bn'\)/);
  assert.doesNotMatch(settings, /runTranslateSelfTest\('en'\)/);
});
