# VoiceBeam — Instant Cross-Device Voice PWA

VoiceBeam is an installable Progressive Web App (PWA) for instant direct voice streaming, walkie-talkie messaging, user `@ID` accounts, loud speaker playback, and background Web Push notifications.

## Deploying to Cloudflare via GitHub

This repository is pre-configured with `wrangler.jsonc` and a stateful Cloudflare Worker + SQLite Durable Object (`worker/index.ts`) so it runs natively on **Cloudflare Workers** (including the Free tier).

1. **Push this repository to GitHub:**
   ```bash
   git init
   git add .
   git commit -m "Initial VoiceBeam PWA"
   git branch -M main
   git remote add origin https://github.com/<your-username>/<your-repo>.git
   git push -u origin main
   ```

2. **Connect to Cloudflare:**
   - Open **Cloudflare Dashboard → Workers & Pages → Create → Import a repository**.
   - Select your GitHub repository.
   - Set **Build command** to:
     ```
     npm run build
     ```
   - Set **Deploy command** to:
     ```
     npx wrangler deploy
     ```
   - Click **Save and Deploy**.

Cloudflare automatically builds the Vite PWA into `dist/`, bundles `worker/index.ts` with the `VoiceRelayDO` SQLite Durable Object, and enables HTTPS (`wss://` WebSockets, `HttpOnly` cookies, and VAPID Web Push) on your `*.workers.dev` or custom domain.

## Local Development

```bash
npm install
npm run dev
```

Or preview with local Cloudflare Wrangler runtime after building:

```bash
npm run build
npx wrangler dev
```
