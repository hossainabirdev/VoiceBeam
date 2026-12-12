import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { isNativeCapacitor } from './lib/nativeBridge';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';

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
