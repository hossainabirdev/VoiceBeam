import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../lib/api';
import {
  QUEUE_TTL_MS,
  queueList,
  queuePut,
  queueRemove,
  type QueuedSend,
} from '../lib/offlineQueue';
import type { AuthUser, VoiceMessage } from '../types';

type Setter<T> = React.Dispatch<React.SetStateAction<T>>;

export interface OfflineQueueDeps {
  authUserId: string;
  wsStatus: 'connecting' | 'connected' | 'reconnecting';
  authUserRef: React.MutableRefObject<AuthUser | null>;
  autoClearRef: React.MutableRefObject<boolean>;
  setAuthUser: Setter<AuthUser | null>;
  setMessages: Setter<VoiceMessage[]>;
  setMicError: Setter<string | null>;
  setRingSentNotice: Setter<string | null>;
}

// Offline send queue: voice/ring/panic pressed offline are stored
// on-device and flushed automatically when connection returns.
// Panic goes first. (Extracted from App.tsx, behavior unchanged.)
export function useOfflineQueue(deps: OfflineQueueDeps) {
  const {
    authUserId,
    wsStatus,
    authUserRef,
    autoClearRef,
    setAuthUser,
    setMessages,
    setMicError,
    setRingSentNotice,
  } = deps;
  const [queuedSends, setQueuedSends] = useState<QueuedSend[]>([]);
  // Voice/ring/panic pressed offline are stored on-device and flushed
  // automatically when connection returns. Panic goes first.
  const queueFlushRef = useRef(false);
  const refreshQueue = useCallback(async () => {
    const uid = authUserRef.current?.userId;
    if (!uid) { setQueuedSends([]); return []; }
    const items = await queueList(uid);
    setQueuedSends(items);
    return items;
  }, []);

  const enqueueSend = useCallback(async (item: Omit<QueuedSend, 'ownerId'|'createdAt'|'expiresAt'|'attempts'|'nextAttemptAt'>) => {
    const uid = authUserRef.current?.userId;
    if (!uid) return false;
    const now = Date.now();
    await queuePut({ ...item, ownerId: uid, createdAt: now, expiresAt: now + QUEUE_TTL_MS, attempts: 0, nextAttemptAt: now });
    await refreshQueue();
    return true;
  }, [refreshQueue]);

  const cancelQueuedSend = useCallback(async (id: string) => {
    await queueRemove(id);
    await refreshQueue();
  }, [refreshQueue]);

  const flushQueue = useCallback(async () => {
    if (queueFlushRef.current) return;
    const uid = authUserRef.current?.userId;
    if (!uid || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
    queueFlushRef.current = true;
    try {
      let items = await queueList(uid);
      const now = Date.now();
      for (const item of items) {
        if (item.expiresAt <= now) {
          await queueRemove(item.id);
          setMicError(item.kind === 'panic'
            ? 'Queued emergency alert expired after 24 hours and was removed.'
            : `Queued ${item.kind} to ${item.targetLabel} expired after 24 hours and was removed.`);
        }
      }
      items = (await queueList(uid))
        .filter((i) => i.nextAttemptAt <= Date.now())
        .sort((a, b) => (a.kind === 'panic' ? 0 : 1) - (b.kind === 'panic' ? 0 : 1) || a.createdAt - b.createdAt);
      for (const item of items) {
        if (authUserRef.current?.userId !== uid) break;
        const endpoint = item.kind === 'voice' ? '/api/voice/send' : item.kind === 'ring' ? '/api/voice/ping' : '/api/voice/panic';
        try {
          const res = await apiFetch(endpoint, { method: 'POST', body: JSON.stringify(item.payload) });
          const data = (await res.json().catch(() => ({}))) as { message?: VoiceMessage; error?: string; recipients?: number; pushSent?: number; fcmSent?: number };
          if (res.status === 401) { setAuthUser(null); break; }
          if (res.ok) {
            await queueRemove(item.id);
            if (item.kind === 'voice' && data.message && !autoClearRef.current) {
              setMessages((prev) => prev.some((m) => m.id === data.message!.id) ? prev : [...prev, data.message!].slice(-50));
            }
            setRingSentNotice(item.kind === 'panic'
              ? `Emergency alert sent to ${data.recipients ?? 0} emergency contacts`
              : item.kind === 'ring' ? `Rang ${item.targetLabel}` : `Voice sent to ${item.targetLabel}`);
            window.setTimeout(() => setRingSentNotice(null), 3500);
            continue;
          }
          if (res.status === 429) {
            // Rate limit applies at actual send time: wait, keep queued.
            await queuePut({ ...item, attempts: item.attempts + 1, nextAttemptAt: Date.now() + 60_000 });
            continue;
          }
          if (res.status >= 500) throw new Error('server');
          // Permanent refusal (blocked / not friends / listen-only / no
          // emergency contacts): drop with a clear note, never retry-loop.
          await queueRemove(item.id);
          setMicError(data.error || `Queued ${item.kind} to ${item.targetLabel} could not be sent.`);
        } catch {
          const attempts = item.attempts + 1;
          const backoff = Math.min(5 * 60_000, 5_000 * 2 ** Math.min(attempts, 6));
          await queuePut({ ...item, attempts, nextAttemptAt: Date.now() + backoff });
          break; // connection still bad: stop, retry on next trigger
        }
      }
    } finally {
      queueFlushRef.current = false;
      void refreshQueue();
    }
  }, [refreshQueue]);

  useEffect(() => {
    if (!authUserId) { setQueuedSends([]); return; }
    void refreshQueue().then(() => flushQueue());
    const onOnline = () => void flushQueue();
    const onVisible = () => { if (document.visibilityState === 'visible') void flushQueue(); };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(() => void flushQueue(), 15_000);
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, [authUserId, refreshQueue, flushQueue]);

  useEffect(() => {
    if (wsStatus === 'connected') void flushQueue();
  }, [wsStatus, flushQueue]);

  return { queuedSends, enqueueSend, cancelQueuedSend, flushQueue, refreshQueue };
}
