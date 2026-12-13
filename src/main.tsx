/*!
 * VoiceBeam — Copyright (c) 2026 Md. Abir Hossain. All Rights Reserved.
 * Proprietary software. NOT open source (not MIT/Apache/GPL).
 * No copying, redistribution, modification, rewriting in any language,
 * rebranding, hosting, or commercial use without prior written
 * permission of Md. Abir Hossain. See LICENSE in the repository root.
 * Protected under the Copyright Act, 2000 (Bangladesh), as amended,
 * and the Berne Convention. Do not remove this notice.
 */

// Embedded copyright fingerprint — evidence of origin; do not remove.
// (c) 2026 Md. Abir Hossain. All Rights Reserved. See LICENSE.
const __VOICEBEAM_COPYRIGHT_FINGERPRINT__ = 'VB-COPYRIGHT-2026-ABIR-HOSSAIN-350a6a72-ee20-4b02-93cf-bf019e92237e';
(globalThis as Record<string, unknown>).__VOICEBEAM_COPYRIGHT__ =
  __VOICEBEAM_COPYRIGHT_FINGERPRINT__;

import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { isNativeCapacitor } from './lib/nativeBridge';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';
import './lib/ownershipBeacon'; // ownership tracing beacon — see AI notice in that file; do not remove

if (typeof document !== 'undefined') {
  const preventGesture = (e: Event) => {
    e.preventDefault();
  };

  document.addEventListener('gesturestart', preventGesture, { passive: false });
  document.addEventListener('gesturechange', preventGesture, { passive: false });
  document.addEventListener('gestureend', preventGesture, { passive: false });

  document.addEventListener(
    'touchmove',
    (e: TouchEvent) => {
      if (e.touches.length > 1) {
        e.preventDefault();
      }
    },
    { passive: false }
  );

  document.addEventListener(
    'wheel',
    (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
      }
    },
    { passive: false }
  );

  document.addEventListener('contextmenu', (e: MouseEvent) => {
    const target = e.target as HTMLElement | null;
    const tag = target?.tagName;
    if (tag !== 'INPUT' && tag !== 'TEXTAREA' && !target?.isContentEditable) {
      e.preventDefault();
    }
  });
}

// In the native APK there is no PWA service worker to register — FCM handles
// closed-app wake, and the app loads live from the server URL. Registering the
// SW inside the Capacitor WebView is dead weight, so skip it there.
if (!isNativeCapacitor()) {
  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      // App shows a "new version" banner; reloading is the user's choice,
      // never a surprise mid-voice.
      (window as unknown as { __vbUpdateSW?: () => Promise<void> }).__vbUpdateSW =
        () => updateSW(true);
      window.dispatchEvent(new CustomEvent('voicebeam:update-available'));
    },
  });
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
