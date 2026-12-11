import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { PushNotifications, type ActionPerformed, type PushNotificationSchema, type Token } from '@capacitor/push-notifications';
import { apiFetch } from './api';
import type { VoiceTargetType } from '../types';

export type RuntimePlatform = 'android' | 'ios' | 'web';

export interface NativeIncomingActionPayload {
  action: 'reply_live' | 'play_clip' | 'incoming_ring' | 'dismiss';
  msgId?: string;
  senderId?: string;
  senderName?: string;
  targetType?: VoiceTargetType;
  channelCode?: string;
  audioUrl?: string;
  toneId?: string;
}

export interface VoiceBeamNativePlugin {
  checkPermissionsStatus(): Promise<{ permissions: Record<string, string> }>;
  requestPermission(options: { id: string }): Promise<{ state: string; opened?: boolean }>;
  openPermissionSettings(options: { id: string }): Promise<{ opened: boolean }>;
  getFcmToken(): Promise<{ token: string | null }>;
  getVoipToken(): Promise<{ token: string | null }>;
  getPendingLaunchAction(): Promise<NativeIncomingActionPayload | null>;
  stopIncomingAlert(): Promise<void>;
  setKeepScreenOn(options: { enabled: boolean }): Promise<{ active: boolean }>;
  addListener(
    eventName: 'incomingVoiceAction',
    listenerFunc: (payload: NativeIncomingActionPayload) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'fcmTokenUpdated',
    listenerFunc: (payload: { token: string }) => void
  ): Promise<PluginListenerHandle>;
}

export const VoiceBeamNative = registerPlugin<VoiceBeamNativePlugin>('VoiceBeamNative');

export const INCOMING_VOICE_CHANNEL_ID = 'voicebeam_incoming_voice';
const FCM_TOKEN_STORAGE_KEY = 'voicebeam_native_fcm_token';
const VOIP_TOKEN_STORAGE_KEY = 'voicebeam_native_voip_token';
const FCM_SYNC_STATE_KEY = 'voicebeam_native_fcm_sync_state';
const FCM_SYNC_AT_KEY = 'voicebeam_native_fcm_sync_at';

export type NativePushSyncState = 'idle' | 'pending' | 'confirmed' | 'failed';

export function getRuntimePlatform(): RuntimePlatform {
  const p = Capacitor.getPlatform();
  if (p === 'android') return 'android';
  if (p === 'ios') return 'ios';
  return 'web';
}

export function isNativeCapacitor(): boolean {
  return Capacitor.isNativePlatform();
}

export function getStoredNativeTokens(): { fcmToken: string | null; voipToken: string | null } {
  try {
    return {
      fcmToken: localStorage.getItem(FCM_TOKEN_STORAGE_KEY),
      voipToken: localStorage.getItem(VOIP_TOKEN_STORAGE_KEY),
    };
  } catch {
    return { fcmToken: null, voipToken: null };
  }
}

export function getNativePushSyncStatus(): {
  state: NativePushSyncState;
  updatedAt: number | null;
} {
  try {
    const raw = localStorage.getItem(FCM_SYNC_STATE_KEY);
    const state: NativePushSyncState =
      raw === 'confirmed' || raw === 'failed' || raw === 'pending' ? raw : 'idle';
    const rawAt = Number(localStorage.getItem(FCM_SYNC_AT_KEY) || '');
    return {
      state,
      updatedAt: Number.isFinite(rawAt) && rawAt > 0 ? rawAt : null,
    };
  } catch {
    return { state: 'idle', updatedAt: null };
  }
}

function setNativePushSyncState(state: NativePushSyncState): void {
  const now = Date.now();
  try {
    localStorage.setItem(FCM_SYNC_STATE_KEY, state);
    if (state === 'confirmed' || state === 'failed') {
      localStorage.setItem(FCM_SYNC_AT_KEY, String(now));
    }
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('voicebeam:fcm-sync', { detail: { state, updatedAt: now } })
    );
  }
}

async function postPushRegisterOnce(
  token: string,
  platform: 'android' | 'ios'
): Promise<boolean> {
  try {
    const res = await apiFetch('/api/push/register', {
      method: 'POST',
      body: JSON.stringify({ token, platform }),
    });
    if (!res.ok) return false;
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean };
    return Boolean(data.ok);
  } catch {
    return false;
  }
}

async function uploadNativePushToken(token: string): Promise<boolean> {
  if (!token || !isNativeCapacitor()) return false;
  const platform = getRuntimePlatform();
  if (platform !== 'android' && platform !== 'ios') return false;

  setNativePushSyncState('pending');
  let ok = await postPushRegisterOnce(token, platform);
  if (!ok) {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    ok = await postPushRegisterOnce(token, platform);
  }
  setNativePushSyncState(ok ? 'confirmed' : 'failed');
  return ok;
}

export async function retryUploadNativePushToken(): Promise<boolean> {
  if (!isNativeCapacitor()) return false;
  setNativePushSyncState('pending');
  // Always fetch a FRESH native token first. The stored token can be stale
  // (reinstall/token rotation), and re-uploading it forever keeps a dead
  // token on the server. Stored token is only a fallback.
  let token: string | null = null;
  try {
    const res = await VoiceBeamNative.getFcmToken();
    if (res?.token) {
      token = res.token;
      try {
        localStorage.setItem(FCM_TOKEN_STORAGE_KEY, token);
      } catch {
        // ignore
      }
      window.dispatchEvent(new CustomEvent('voicebeam:fcm-token', { detail: { token } }));
    }
  } catch {
    // ignore — fall back to stored token below
  }
  if (!token) {
    token = getStoredNativeTokens().fcmToken;
  }
  if (!token) {
    setNativePushSyncState('failed');
    return false;
  }
  return uploadNativePushToken(token);
}

export async function unregisterNativePushToken(): Promise<void> {
  if (!isNativeCapacitor()) return;
  const { fcmToken } = getStoredNativeTokens();
  setNativePushSyncState('idle');
  try {
    await apiFetch('/api/push/unregister', {
      method: 'POST',
      body: JSON.stringify(fcmToken ? { token: fcmToken } : {}),
    });
  } catch {
    // ignore transient offline/network error
  }
}

function storeFcmToken(token: string): void {
  if (!token) return;
  try {
    localStorage.setItem(FCM_TOKEN_STORAGE_KEY, token);
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new CustomEvent('voicebeam:fcm-token', { detail: { token } }));
  void uploadNativePushToken(token);
}

export interface NativeBridgeCallbacks {
  onIncomingAction: (payload: NativeIncomingActionPayload) => void;
}

export async function ensureNativeNotificationChannel(): Promise<void> {
  if (!isNativeCapacitor() || getRuntimePlatform() !== 'android') return;
  try {
    await PushNotifications.createChannel({
      id: INCOMING_VOICE_CHANNEL_ID,
      name: 'Incoming Voice & Rings',
      description: 'Urgent full-screen incoming voice clips and rings that bypass silent/DND.',
      importance: 5,
      visibility: 1,
      sound: 'default',
      vibration: true,
      lights: true,
    });
  } catch {
    // channel may already exist or plugin unavailable
  }
}

export async function registerNativePushIfPermitted(): Promise<string | null> {
  if (!isNativeCapacitor()) return null;
  try {
    await ensureNativeNotificationChannel();
    const perm = await PushNotifications.checkPermissions();
    if (perm.receive === 'granted') {
      await PushNotifications.register();
    }
    const nativeTokenRes = await VoiceBeamNative.getFcmToken().catch(() => ({ token: null }));
    if (nativeTokenRes.token) {
      storeFcmToken(nativeTokenRes.token);
      return nativeTokenRes.token;
    }
    if (getRuntimePlatform() === 'ios') {
      const voipRes = await VoiceBeamNative.getVoipToken().catch(() => ({ token: null }));
      if (voipRes.token) {
        try {
          localStorage.setItem(VOIP_TOKEN_STORAGE_KEY, voipRes.token);
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore native plugin errors
  }
  const existing = getStoredNativeTokens().fcmToken;
  if (existing) {
    void uploadNativePushToken(existing);
  } else {
    setNativePushSyncState('failed');
  }
  return existing;
}

function mapPushDataToAction(
  data: Record<string, unknown> | undefined,
  actionId?: string
): NativeIncomingActionPayload | null {
  if (!data) return null;
  const type = String(data.type || '');
  const targetType: VoiceTargetType = data.targetType === 'channel' ? 'channel' : 'direct';
  const senderId = typeof data.senderId === 'string' ? data.senderId : undefined;
  const senderName = typeof data.senderName === 'string' ? data.senderName : undefined;
  const channelCode = typeof data.channelCode === 'string' ? data.channelCode : undefined;
  const audioUrl = typeof data.audioUrl === 'string' ? data.audioUrl : undefined;
  const msgId = typeof data.msgId === 'string' ? data.msgId : undefined;
  const toneId = typeof data.toneId === 'string' ? data.toneId : undefined;

  if (actionId === 'dismiss' || type === 'cancel') {
    return { action: 'dismiss', msgId, senderId, targetType, channelCode };
  }
  if (actionId === 'reply_live' || type === 'ring' || type === 'ring:push') {
    return {
      action: actionId === 'reply_live' ? 'reply_live' : 'incoming_ring',
      msgId,
      senderId,
      senderName,
      targetType,
      channelCode,
      toneId,
    };
  }
  if (audioUrl || type === 'voice' || type === 'voice:push') {
    return {
      action: 'play_clip',
      msgId,
      senderId,
      senderName,
      targetType,
      channelCode,
      audioUrl,
    };
  }
  return null;
}

export function initNativeBridge(callbacks: NativeBridgeCallbacks): () => void {
  if (!isNativeCapacitor()) {
    return () => {};
  }

  const handles: PluginListenerHandle[] = [];
  let disposed = false;

  (async () => {
    await ensureNativeNotificationChannel();

    try {
      const hReg = await PushNotifications.addListener('registration', (token: Token) => {
        if (!disposed && token.value) {
          storeFcmToken(token.value);
        }
      });
      handles.push(hReg);

      const hRx = await PushNotifications.addListener(
        'pushNotificationReceived',
        (notification: PushNotificationSchema) => {
          if (disposed) return;
          const mapped = mapPushDataToAction(
            notification.data as Record<string, unknown> | undefined
          );
          if (mapped) {
            callbacks.onIncomingAction(mapped);
          }
        }
      );
      handles.push(hRx);

      const hAct = await PushNotifications.addListener(
        'pushNotificationActionPerformed',
        (event: ActionPerformed) => {
          if (disposed) return;
          const mapped = mapPushDataToAction(
            event.notification?.data as Record<string, unknown> | undefined,
            event.actionId
          );
          if (mapped) {
            callbacks.onIncomingAction(mapped);
          }
        }
      );
      handles.push(hAct);
    } catch {
      // ignore if PushNotifications plugin isn't registered
    }

    try {
      const hNativeAction = await VoiceBeamNative.addListener(
        'incomingVoiceAction',
        (payload: NativeIncomingActionPayload) => {
          if (!disposed && payload) {
            callbacks.onIncomingAction(payload);
          }
        }
      );
      handles.push(hNativeAction);

      const hNativeToken = await VoiceBeamNative.addListener(
        'fcmTokenUpdated',
        (payload: { token: string }) => {
          if (!disposed && payload?.token) {
            storeFcmToken(payload.token);
          }
        }
      );
      handles.push(hNativeToken);

      const pending = await VoiceBeamNative.getPendingLaunchAction();
      if (!disposed && pending) {
        callbacks.onIncomingAction(pending);
      }
    } catch {
      // custom VoiceBeamNative plugin not attached in pure web preview
    }

    await registerNativePushIfPermitted();
  })();

  return () => {
    disposed = true;
    for (const h of handles) {
      void h.remove();
    }
  };
}
