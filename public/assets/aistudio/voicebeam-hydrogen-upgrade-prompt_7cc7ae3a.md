# VoiceBeam — Hydrogen Upgrade Prompt (closed-app loud voice delivery)

Paste this into Google AI Studio (Hydrogen) to upgrade the existing VoiceBeam app.
Saved 10 Dec 2026. The app already exists (GitHub repo + Cloudflare Worker live);
this prompt upgrades it — it does not rebuild from scratch.

---

ROLE: You are upgrading VoiceBeam, an instant voice relay app. The web app already
exists and works (Cloudflare Worker backend, GitHub repo). Your job is to UPGRADE it
so voice and ring reach the other phone LOUDLY and INSTANTLY even when the app is
fully closed, the screen is off, or Do Not Disturb is on — with only internet. It
must feel like an incoming phone call. No user tap needed to hear it.

CURRENT APP (do not break): @username accounts (no email), exact-username search,
friend request → accept → private thread, Direct Mic / Hold Speak / Voice Alert /
Ring Ping, Max loudness + Loud On + Push toggles, Recent Voice Clips with auto-clear
after play, Cloudflare Worker backend, D1 database. Live at
voicebeam.hossainabirdev.workers.dev.

THE UPGRADE — HOW TO BUILD IT:

1. Keep all existing web UI and Worker API. Wrap the web app with Capacitor (one
   codebase, Android + iOS). The WebView loads the existing web app so all UI, auth
   and friend logic is reused; add native plumbing only.

2. Push delivery (server): in the Cloudflare Worker, store each device's push token
   per user inside the VoiceRelayDO's SQLite storage (the repo uses a Durable
   Object, NOT D1 — do NOT add D1). On every voice clip and every ring, send a
   HIGH-PRIORITY data push via FCM (firebase-admin) to ALL of the receiver's
   devices, with sender @username + clip URL + type (voice / ring / cancel).
   Also send a cancel push when the sender cancels, so a ringing phone stops.
   NOTE: `web-push` (VAPID) already exists in package.json for the PWA push path
   — keep it for web/PWA; FCM is added only for the native Capacitor path.

3. Android (the main target — must work with the app killed, screen off, DND on):
   - @capacitor/push-notifications for FCM.
   - A native messaging service that turns the data push into a CallStyle
     full-screen notification with the user's ringtone (STREAM_RING), looping
     sound + strong vibration, and a full-screen incoming-voice screen with
     Reply Live / Dismiss.
   - A foreground service (mediaPlayback/microphone) that keeps the voice path
     alive when the screen is off and plays the received clip at max volume
     automatically.
   - Notification channel for incoming voice with max importance, sound,
     vibration, bypass DND.

4. iOS: VoIP push + CallKit incoming-call screen; APNs payload must include sound.
   Note clearly in code comments where Apple approval (Critical Alerts
   entitlement) would be needed.

5. PERMISSION WIZARD — FIRST RUN, BEFORE THE INBOX: ask for EVERY permission one
   by one, each with one plain sentence why, and if denied show a button that
   opens the exact system settings page:
   - Android: Notifications (POST_NOTIFICATIONS), Microphone, Ignore battery
     optimization, Autostart, Full-screen intent (USE_FULL_SCREEN_INTENT —
     Android 14+ revokes it by default, so auto-open the settings toggle on
     first run), Do Not Disturb access (so it can ring loudly even in silent /
     DND mode), Background running / foreground service.
   - iOS: Notifications, Microphone, Background App Refresh.
   - PC/web: Notifications + Microphone.
   Do not let the user reach the inbox until notifications + microphone are
   granted or explicitly skipped. Also add a Settings → Permissions hub showing
   every permission state with a fix button.

6. RULES: do NOT change the @username system, the friend request/accept flow,
   private channels, or Worker URLs. Do NOT add Firebase Auth or Realtime DB —
   auth stays @username + password on the Worker; FCM is only for push delivery.
   Keep voice clips short (max ~30s), keep auto-clear after play.

7. DELIVERABLES: every file changed/added (list them at the end),
   capacitor.config, AndroidManifest entries, the Worker push endpoints +
   push-token storage inside VoiceRelayDO (SQLite), the permission wizard UI,
   and the exact commands to build the Android APK/AAB (npx cap sync, Android
   Studio build) + Worker deploy command. NOTE: src/App.tsx is one ~110KB file —
   do NOT rewrite it wholesale; add the Capacitor/permission code in separate
   modules and wire it in minimally. Also add TESTING.md with the closed-app
   test: install on a real phone, force-close the app, screen off, send voice
   from a second account — it MUST ring loudly; repeat with Do Not Disturb on;
   repeat with the app closed for 1 hour.

CRITICAL RULE: change only what is asked, nothing else. At the end list every
changed file.
