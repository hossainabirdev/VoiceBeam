import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export type PushPermissionState = NotificationPermission | 'unsupported';

export function useWebPush(
  isAuthenticated: boolean,
  channelCode: string,
  userId: string
) {
  const [permission, setPermission] = useState<PushPermissionState>('default');
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isSupported =
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window;

  useEffect(() => {
    if (!isSupported) {
      setPermission('unsupported');
      return;
    }
    setPermission(Notification.permission);

    if (!isAuthenticated || !userId) return;

    let cancelled = false;
    (async () => {
      try {
        const reg = await navigator.serviceWorker.ready;
        const existing = await reg.pushManager.getSubscription();
        if (!cancelled && existing) {
          setIsSubscribed(true);
          await apiFetch('/api/push/subscribe', {
            method: 'POST',
            body: JSON.stringify({
              channelCode,
              subscription: existing.toJSON(),
            }),
          });
        }
      } catch {
        // ignore silent sync error
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isSupported, isAuthenticated, channelCode, userId]);

  const subscribe = useCallback(async (): Promise<boolean> => {
    if (!isAuthenticated) return false;
    if (!isSupported) {
      setError('Web Push is not supported in this browser. On iOS, install to Home Screen first.');
      return false;
    }

    setIsLoading(true);
    setError(null);

    try {
      const perm = await Notification.requestPermission();
      setPermission(perm);
      if (perm !== 'granted') {
        setError('Notification permission was denied. Enable it in browser settings to receive closed-app alerts.');
        setIsLoading(false);
        return false;
      }

      const keyRes = await apiFetch('/api/push/vapid-key');
      if (!keyRes.ok) throw new Error('Failed to retrieve VAPID public key');
      const { publicKey } = (await keyRes.json()) as { publicKey: string };

      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        const appServerKey = urlBase64ToUint8Array(publicKey);
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: appServerKey.buffer as ArrayBuffer,
        });
      }

      const saveRes = await apiFetch('/api/push/subscribe', {
        method: 'POST',
        body: JSON.stringify({
          channelCode,
          subscription: sub.toJSON(),
        }),
      });

      if (!saveRes.ok) throw new Error('Failed to register push subscription');

      setIsSubscribed(true);
      setIsLoading(false);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Push setup failed');
      setIsLoading(false);
      return false;
    }
  }, [isAuthenticated, isSupported, channelCode]);

  const unsubscribe = useCallback(async () => {
    if (!isSupported || !isAuthenticated) return;
    setIsLoading(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await sub.unsubscribe();
      }
      await apiFetch('/api/push/unsubscribe', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setIsSubscribed(false);
    } catch {
      // ignore
    } finally {
      setIsLoading(false);
    }
  }, [isSupported, isAuthenticated]);

  return {
    isSupported,
    permission,
    isSubscribed,
    isLoading,
    error,
    subscribe,
    unsubscribe,
  };
}
