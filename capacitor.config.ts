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
    SplashScreen: {
      launchShowDuration: 1200,
      launchAutoHide: true,
      backgroundColor: '#09090b',
      androidScaleType: 'CENTER_INSIDE',
      showSpinner: false,
    },
  },
  android: {
    allowMixedContent: false,
    webContentsDebuggingEnabled: false,
    // WebView background behind the web app: without this, a cold start in the
    // APK flashes white before the page paints. Must match the dark theme.
    backgroundColor: '#09090b',
  },
  ios: {
    contentInset: 'automatic',
  },
};

export default config;
