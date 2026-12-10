import type { CapacitorConfig } from '@capacitor/cli';

/**
 * VoiceBeam Capacitor Wrapper Configuration (Android + iOS)
 *
 * By default, the native WebView loads the live Cloudflare Worker web app directly
 * so @username auth, HttpOnly cookies, WebSockets (/ws), and all Worker API routes
 * work seamlessly with zero backend URL changes.
 *
 * To point to a different Worker or local dev server during testing, set:
 *   CAP_SERVER_URL=https://your-dev-url npx cap sync
 */
const serverUrl = process.env.CAP_SERVER_URL || 'https://voicebeam.hossainabirdev.workers.dev';

const config: CapacitorConfig = {
  appId: 'dev.hossainabir.voicebeam',
  appName: 'VoiceBeam',
  webDir: 'dist',
  server: {
    url: serverUrl,
    cleartext: serverUrl.startsWith('http://'),
    androidScheme: 'https',
    iosScheme: 'https',
  },
  plugins: {
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
  },
  android: {
    allowMixedContent: false,
    webContentsDebuggingEnabled: false,
  },
  ios: {
    contentInset: 'automatic',
  },
};

export default config;
