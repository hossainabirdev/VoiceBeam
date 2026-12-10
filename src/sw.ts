export {};

interface ManifestEntry {
  url: string;
  revision?: string | null;
}

interface SWNotificationAction {
  action: string;
  title: string;
}

interface SWNotificationOptions {
  body?: string;
  icon?: string;
  badge?: string;
  tag?: string;
  renotify?: boolean;
  requireInteraction?: boolean;
  vibrate?: number[];
  data?: Record<string, unknown>;
  actions?: SWNotificationAction[];
}

interface SWClient {
  id: string;
  url: string;
  visibilityState?: string;
  focus?: () => Promise<SWClient>;
  postMessage: (message: unknown) => void;
}

interface SWExtendableEvent extends Event {
  waitUntil: (promise: Promise<unknown>) => void;
}

interface SWFetchEvent extends Event {
  request: Request;
  respondWith: (response: Promise<Response> | Response) => void;
}

interface SWPushEvent extends SWExtendableEvent {
  data?: {
    json: () => unknown;
    text: () => string;
  } | null;
}

interface SWNotificationEvent extends SWExtendableEvent {
  action: string;
  notification: {
    data?: Record<string, unknown>;
    close: () => void;
  };
}

interface SWScope {
  __WB_MANIFEST?: Array<ManifestEntry | string>;
  location: Location;
  skipWaiting: () => Promise<void>;
  clients: {
    claim: () => Promise<void>;
    matchAll: (options?: { type?: string; includeUncontrolled?: boolean }) => Promise<SWClient[]>;
    openWindow: (url: string) => Promise<SWClient | null>;
  };
  registration: {
    showNotification: (title: string, options?: SWNotificationOptions) => Promise<void>;
  };
  addEventListener: (
    type: string,
    listener: (event: any) => void
  ) => void;
}

declare global {
  interface Window {
    __WB_MANIFEST?: Array<ManifestEntry | string>;
  }
}

const sw = self as unknown as SWScope;
const CACHE_NAME = 'voxbeam-shell-v2';
const AUDIO_CACHE = 'voxbeam-audio-v2';

const manifestEntries = self.__WB_MANIFEST || [];
const precacheUrls = manifestEntries
  .map((entry) => (typeof entry === 'string' ? entry : entry.url))
  .filter(Boolean);

sw.addEventListener('install', (event: SWExtendableEvent) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const baseUrls = ['/', '/chime.wav', '/pwa-192x192.png', '/icon.svg', ...precacheUrls];
      const unique = Array.from(new Set(baseUrls));
      await Promise.allSettled(unique.map((u) => cache.add(u)));
      await sw.skipWaiting();
    })()
  );
});

sw.addEventListener('activate', (event: SWExtendableEvent) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME && key !== AUDIO_CACHE)
          .map((key) => caches.delete(key))
      );
      await sw.clients.claim();
    })()
  );
});

sw.addEventListener('fetch', (event: SWFetchEvent) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== sw.location.origin) return;
  if (url.pathname.startsWith('/ws')) return;

  if (url.pathname.startsWith('/api/audio/')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(AUDIO_CACHE);
        const cached = await cache.match(req);
        if (cached) return cached;
        const fresh = await fetch(req);
        if (fresh.ok) {
          cache.put(req, fresh.clone());
        }
        return fresh;
      })()
    );
    return;
  }

  if (url.pathname.startsWith('/api/')) {
    return;
  }

  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const network = await fetch(req);
          const cache = await caches.open(CACHE_NAME);
          cache.put(req, network.clone());
          return network;
        } catch {
          const cache = await caches.open(CACHE_NAME);
          const fallback = await cache.match('/');
          return fallback || Response.error();
        }
      })()
    );
    return;
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(req);
      if (cached) return cached;
      try {
        const fresh = await fetch(req);
        if (fresh.ok && fresh.status === 200) {
          cache.put(req, fresh.clone());
        }
        return fresh;
      } catch {
        return cached || Response.error();
      }
    })()
  );
});

sw.addEventListener('push', (event: SWPushEvent) => {
  event.waitUntil(
    (async () => {
      let data: {
        type?: string;
        msgId?: string;
        channelCode?: string;
        scopeLabel?: string;
        senderName?: string;
        durationSec?: number;
        audioUrl?: string;
      } = {};

      try {
        if (event.data) {
          data = event.data.json() as typeof data;
        }
      } catch {
        // fallback defaults
      }

      const isRing = data.type === 'ring:push';
      const channelCode = data.channelCode || '';
      const scopeLabel = data.scopeLabel || channelCode || 'Direct Voice';
      const senderName = data.senderName || 'Friend';
      const durationSec = data.durationSec || 1;
      const audioUrl = data.audioUrl || '';
      const msgId = data.msgId || '';

      // Pre-cache audio immediately in background so playback is instant
      if (audioUrl) {
        try {
          const audioCache = await caches.open(AUDIO_CACHE);
          await audioCache.add(audioUrl);
        } catch {
          // ignore if offline or transient error
        }
      }

      const windowClients = await sw.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      const hasVisibleClient = windowClients.some(
        (c) => c.visibilityState === 'visible'
      );

      // Notify backgrounded or closed clients
      if (!hasVisibleClient) {
        await sw.registration.showNotification(`${senderName} · ${scopeLabel}`, {
          body: isRing
            ? 'Ringing your VoiceBeam speaker — Tap to respond live'
            : `Voice message (${durationSec}s) — Tap to hear now`,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          tag: `voxbeam-${channelCode || 'direct'}-${msgId}`,
          renotify: true,
          requireInteraction: true,
          vibrate: isRing ? [300, 100, 300, 100, 420] : [220, 80, 220, 80, 320],
          data: {
            msgId,
            channelCode,
            audioUrl,
          },
          actions: [
            { action: 'play', title: isRing ? 'Open VoiceBeam' : 'Play Voice' },
          ],
        });
      }

      // Also notify any open background tabs so they can auto-play if audio session is active
      for (const client of windowClients) {
        client.postMessage({
          type: isRing ? 'sw:incoming-ring' : 'sw:incoming-push',
          msgId,
          channelCode,
          audioUrl,
          senderName,
        });
      }
    })()
  );
});

sw.addEventListener('notificationclick', (event: SWNotificationEvent) => {
  event.notification.close();
  const data = event.notification.data || {};
  const channelCode = String(data.channelCode || '');
  const msgId = String(data.msgId || '');
  const audioUrl = String(data.audioUrl || '');

  const targetUrl = channelCode
    ? `/?channel=${encodeURIComponent(channelCode)}&play=${encodeURIComponent(msgId)}`
    : `/?play=${encodeURIComponent(msgId)}`;

  event.waitUntil(
    (async () => {
      const windowClients = await sw.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      for (const client of windowClients) {
        if (client.focus) {
          await client.focus();
        }
        client.postMessage({
          type: 'sw:play-voice',
          msgId,
          channelCode,
          audioUrl,
        });
        return;
      }

      await sw.clients.openWindow(targetUrl);
    })()
  );
});
