<div align="center">

![VoiceBeam](assets/banner.gif)

### Your voice, out of their speaker — instantly.

**VoiceBeam** is a direct voice-relay app. Claim a unique `@ID`, add your friends, and speak or ring
straight out of their phone's speaker — **even when the app is completely closed**.
No call screen. No answer button. The app stays where it is; the sound simply comes out,
like a speaker box in the room.

🌐 **Live app:** https://voicebeam.hossainabirdev.workers.dev
📱 **Android APK (v0.1.3):** https://github.com/hossainabirdev/VoiceBeam/releases/download/v0.1.3/VoiceBeam.apk

</div>

---

## ✨ What it does

| | |
|---|---|
| 🆔 **Direct `@ID` routing** | Every user claims a unique `@ID`. Friends you accept can reach you directly — no phone numbers. |
| 🔊 **Auto-pass voice** | Hold to speak, release to send. Your voice plays out of their speaker at max boost — app open, backgrounded, or fully closed. |
| 🔔 **Ring Ping** | Send a ring instead of a voice. Six built-in tones — Soft Chime, Water Ripple, Air Breeze, Light Ping, Crystal Tap, Soft Doorbell — the selected tone plays once, loudly, then stops by itself. |
| 🎙️ **Talk Live** | Real-time live voice streaming between two online devices. |
| 👥 **Friends & channels** | Friend requests, a contact inbox, and group channels. |
| 📥 **Voice inbox** | Every clip is saved — replay anything you missed. |
| 🛡️ **Permission wizard** | Guided setup for notifications, autostart, battery and background-run permissions so closed-app wake-up actually works on strict OEM phones (Oppo/ColorOS, Xiaomi, Vivo…). |
| 📲 **Web + Android** | Installable PWA for any browser, plus a native Android app (Capacitor) for true closed-app loud playback. |

## 🚀 How closed-app auto-pass works

A pure PWA cannot play audio when closed — a service worker can only show a notification.
VoiceBeam solves this with a native Android layer:

```mermaid
flowchart LR
    A[📱 Sender<br/>hold to speak / ring] -->|WebSocket / HTTPS| B[☁️ Cloudflare Worker<br/>VoiceRelayDO]
    B -->|app open: WebSocket| C[🔊 Instant playback]
    B -->|app closed: FCM high-priority<br/>data push| D[🤖 Android foreground<br/>service]
    D --> E[🔊 Selected tone / voice clip<br/>auto-plays at max volume]
```

1. **App open** → voice streams over WebSocket and plays instantly.
2. **App closed** → the Worker sends a high-priority, data-only FCM push. A native Kotlin
   foreground service wakes up, boosts the speaker, and plays the voice clip or the selected
   ring tone once — no call UI, no tap needed. Closed-app delivery lands in about 1–2 seconds.

## 🧱 Tech stack

- **Frontend:** React 19 · Vite · Tailwind CSS v4 · installable PWA (`vite-plugin-pwa`)
- **Backend:** Cloudflare Worker + SQLite **Durable Object** (`VoiceRelayDO`) — accounts, friends,
  channels, clips and push tokens all live in one stateful relay; WebSocket for live voice,
  VAPID Web Push for the browser
- **Android:** Capacitor 9 shell + hand-written Kotlin (`VoiceBeamMessagingService`,
  `VoicePlaybackForegroundService`, `VoiceBeamNativePlugin`) — FCM wake-up, speaker boost,
  bundled tone audio in `res/raw`
- **Push:** Firebase Cloud Messaging (data-only, high priority) — Firebase is only the postman;
  no Firebase database, auth or hosting
- **CI:** GitHub Actions builds the APK; Cloudflare Workers Builds deploys the Worker on every push

## 📁 Project structure

```
VoiceBeam/
├── src/                  # React app (UI, audio engine, native bridge, service worker)
│   ├── components/       # Auth, inbox, settings, permission wizard…
│   └── lib/              # audioEngine (tones), nativeBridge (FCM token), api
├── worker/index.ts       # Cloudflare Worker + VoiceRelayDO (SQLite Durable Object)
├── native/android/       # Kotlin native layer, copied into the Capacitor project at build
│   └── app/src/main/
│       ├── java/dev/hossainabir/voicebeam/   # FCM service, playback service, plugin
│       └── res/raw/      # Bundled ring tones (tone_*.wav)
├── scripts/apply-native.mjs   # Copies native/ into android/ during cap sync
├── .github/workflows/    # "Build Android APK" (manual dispatch)
├── assets/               # App icon, splash, README banner
└── wrangler.jsonc        # Worker + Durable Object bindings
```

## 🛠️ Getting started

### Web app (Cloudflare)

```bash
npm install
npm run dev        # local development (Express + Vite)
npm run build      # production build
npx wrangler dev   # preview with the real Worker runtime
```

Deploy by connecting this repo to **Cloudflare Workers Builds** (build command `npm run build`,
deploy command `npx wrangler deploy`), or run `npm run deploy` yourself.

**Worker secrets** (Cloudflare dashboard → your Worker → Settings → Variables and secrets,
**Production** environment):

| Secret | Purpose |
|---|---|
| `SESSION_SECRET` | Session cookie signing |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Browser Web Push |
| `FCM_SERVICE_ACCOUNT` | Firebase service-account JSON — lets the Worker send FCM pushes |

> ⚠️ The service-account JSON is a **server secret**. Never commit it, never share it,
> and never screenshot it.

### Android app

The APK is built by GitHub Actions — no local Android SDK needed:

1. Add the `GOOGLE_SERVICES_JSON` secret in GitHub (repo → Settings → Secrets → Actions)
   containing your Firebase `google-services.json` for package `dev.hossainabir.voicebeam`.
2. Go to **Actions → Build Android APK → Run workflow**.
3. Download the `voicebeam-apk` artifact, or attach `VoiceBeam.apk` to a GitHub Release
   for a direct download link.

> 🔑 **Two Firebase files, two places:** the *service-account JSON* goes to the Cloudflare
> Worker secret (server sends), `google-services.json` goes into the Android app (phone receives).
> Mixing them up is the #1 setup mistake.

### Phone setup (important!)

For closed-app wake-up, the phone must let VoiceBeam run in the background. The in-app
**Permission Wizard** walks through it, but on strict OEM phones also check manually:

- **Autostart / Auto-launch:** ON
- **Run in background / Allow background activity:** ON
- **Battery:** Unrestricted / Don't optimize
- **Notifications:** Allowed

## ⚠️ Known limitations

- **iOS:** closed-app loud auto-play is not available yet (needs VoIP push + CallKit).
  The web version works while open.
- **Web/PWA:** with the tab closed you get a notification only — browsers cannot auto-play audio.
- **Force-stop:** if the user force-stops the app, Android blocks FCM wake-up until it is opened again.
- **Google Play services required** for FCM delivery; Android 8+ for the APK.
- **Internet required** on both sides. Pushes expire after 60 seconds offline
  (the clip still waits in the inbox).

## 🗺️ Roadmap

- [ ] Token heartbeat — self-healing push registration
- [ ] Quiet hours & per-friend mute
- [ ] iOS VoIP push + CallKit
- [ ] Play Store release

## 👤 Author

Built by **Abir Hossain** — [@hossainabirdev](https://github.com/hossainabirdev)

<div align="center">

*Direct @ID routing · Max speaker boost · Offline push wake-up*

</div>
