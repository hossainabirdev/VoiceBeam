import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { brandFromName } from '../src/lib/nativeBridge';

test('xiaomi brand detection covers Xiaomi/Redmi/POCO/MIUI/HyperOS', () => {
  for (const name of ['Xiaomi', 'Redmi Note 13', 'POCO X6', 'miui', 'HyperOS']) {
    assert.equal(brandFromName(name), 'xiaomi', name);
  }
  assert.notEqual(brandFromName('Samsung'), 'xiaomi');
});

test('xiaomi push wiring present: diagnostics, deep links, last-push record, version bump', () => {
  const plugin = readFileSync('native/android/app/src/main/java/dev/hossainabir/voicebeam/VoiceBeamNativePlugin.kt', 'utf8');
  assert.match(plugin, /getPushDiagnostics/);
  assert.match(plugin, /xiaomi_autostart/);
  assert.match(plugin, /com\.miui\.securitycenter/);
  const svc = readFileSync('native/android/app/src/main/java/dev/hossainabir/voicebeam/VoiceBeamMessagingService.kt', 'utf8');
  assert.match(svc, /KEY_LAST_PUSH_AT/);
  assert.match(svc, /IMPORTANCE_HIGH/);
  const hub = readFileSync('src/components/PermissionsHubSection.tsx', 'utf8');
  assert.match(hub, /OEM_GUIDES\[brand\]/);
  assert.match(hub, /Push status/);
  const worker = readFileSync('worker/index.ts', 'utf8');
  assert.match(worker, /LATEST_APK_VERSION = '0\.1\.15'/);
  assert.match(worker, /priority: 'HIGH'/);
  const inbox = readFileSync('src/components/ContactInboxPanel.tsx', 'utf8');
  assert.match(inbox, /scroll down for more friends/);
  assert.doesNotMatch(inbox, /Top 3 shown — search above for others/);
});

import { OEM_GUIDES } from '../src/lib/oemGuide';
test('all major brands detected + guide exists', () => {
  assert.equal(brandFromName('samsung SM-A155F'), 'samsung');
  assert.equal(brandFromName('OPPO CPH2531'), 'oppo');
  assert.equal(brandFromName('realme RMX'), 'oppo');
  assert.equal(brandFromName('vivo V29'), 'vivo');
  assert.equal(brandFromName('iQOO Z9'), 'vivo');
  assert.equal(brandFromName('Infinix X6833'), 'infinix');
  assert.equal(brandFromName('TECNO KI7'), 'infinix');
  assert.equal(brandFromName('HUAWEI nova'), 'huawei');
  assert.equal(brandFromName('HONOR X9'), 'huawei');
  assert.equal(brandFromName('OnePlus Nord'), 'oneplus');
  assert.equal(brandFromName('Google Pixel'), 'generic');
  for (const g of Object.values(OEM_GUIDES)) {
    assert.ok(g.title.length > 0 && g.steps.length >= 4);
  }
});

import { canAckTransition, voiceAckState } from '../src/lib/ackQueue';
test('closed-app chain: no fake Delivered/Heard, ack order enforced', () => {
  assert.equal(voiceAckState({}), 'sent');
  assert.equal(voiceAckState({ deliveredAt: 1 }), 'delivered');
  assert.equal(voiceAckState({ deliveredAt: 1, heardAt: 2 }), 'heard');
  assert.equal(canAckTransition({}, 'delivered'), true);
  assert.equal(canAckTransition({ deliveredAt: 1 }, 'delivered'), false);
  assert.equal(canAckTransition({ heardAt: 2 }, 'final'), true);
  assert.equal(canAckTransition({}, 'final'), false);
  const svc = readFileSync('native/android/app/src/main/java/dev/hossainabir/voicebeam/VoicePlaybackForegroundService.kt', 'utf8');
  // Delivered only after download, Heard only on completion, ack persisted
  assert.ok(svc.indexOf('downloaded = true') < svc.indexOf('postAck(currentMsgId, "delivered")'));
  assert.match(svc, /setOnCompletionListener[\s\S]*reportHeardAndFinish/);
  assert.match(svc, /KEY_PENDING_ACKS/);
  assert.match(svc, /flushPendingAcks/);
  const msg = readFileSync('native/android/app/src/main/java/dev/hossainabir/voicebeam/VoiceBeamMessagingService.kt', 'utf8');
  assert.match(msg, /startForegroundService/);
  assert.match(msg, /showFallbackNotification/);
});
