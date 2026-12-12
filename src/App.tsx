import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  BellOff,
  BellRing,
  Clock,
  Download,
  Ear,
  Hash,
  Mic,
  MicOff,
  Moon,
  Radio,
  Send,
  Settings,
  Share2,
  Siren,
  Sun,
  Trash2,
  User,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AcousticMeter, VoiceBeamMark } from './components/AcousticVisuals';
import { ToggleSwitch } from './components/ToggleSwitch';
import { AuthScreen } from './components/AuthScreen';
import { ContactInboxPanel } from './components/ContactInboxPanel';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import type { LastFcmSendStatus } from './components/SettingsModal';

const PermissionWizard = React.lazy(() =>
  import('./components/PermissionWizard').then((m) => ({ default: m.PermissionWizard }))
);
const SettingsModal = React.lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);
import { VoiceMessageRow, senderColor } from './components/VoiceMessageRow';
import {
  QUEUE_TTL_MS,
  queueList,
  queuePut,
  queueRemove,
  type QueuedSend,
} from './lib/offlineQueue';
import { useTheme } from './hooks/useTheme';
import { useWebPush } from './hooks/useWebPush';
import { apiFetch, apiFetchRetry } from './lib/api';
import {
  VoiceBeamNative,
  initNativeBridge,
  isNativeCapacitor,
  unregisterNativePushToken,
} from './lib/nativeBridge';
import { hasCompletedInitialPermissions } from './lib/permissions';
import {
  CAPTURE_WORKLET_SOURCE,
  CaptureProcessor,
  RING_TONES,
  decodeLiveChunkFrame,
  encodeLiveChunkFrame,
  liveSessionHash,
  computeWaveformBars,
  createTestVoiceWavBase64,
  encodeWavBase64,
  encodeAdpcmWavBase64,
  normalizeClipChunks,
  normalizeRingToneId,
  voiceEngine,
} from './lib/audioEngine';
import type {
  AuthUser,
  ChannelInvite,
  ChannelSummary,
  FriendRequestEntry,
  LiveSpeaker,
  QuietHoursSettings,
  RingToneId,
  UserDirectoryEntry,
  UserLookupResult,
  VoiceMessage,
  VoiceTargetType,
} from './types';

function getUrlChannelParam(): string {
  const params = new URLSearchParams(window.location.search);
  const urlChannel = params.get('channel');
  if (!urlChannel) return '';
  return urlChannel
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 24);
}

function getUrlDirectParam(): string {
  const params = new URLSearchParams(window.location.search);
  const directId = params.get('to') || params.get('call');
  if (!directId) return '';
  return directId
    .trim()
    .toUpperCase()
    .replace(/^@+/, '')
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 20);
}

type PendingInvite =
  | { kind: 'friend'; code: string }
  | { kind: 'channel'; code: string };

const PENDING_INVITE_KEY = 'voicebeam_pending_invite';

function readPendingInvite(): PendingInvite | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const invite = params.get('invite');
    if (invite && invite.length <= 512) {
      const pending: PendingInvite = { kind: 'friend', code: invite };
      localStorage.setItem(PENDING_INVITE_KEY, JSON.stringify(pending));
      return pending;
    }
    const channel = getUrlChannelParam();
    if (channel) {
      const pending: PendingInvite = { kind: 'channel', code: channel };
      localStorage.setItem(PENDING_INVITE_KEY, JSON.stringify(pending));
      return pending;
    }
    const raw = localStorage.getItem(PENDING_INVITE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PendingInvite;
      if (
        (parsed.kind === 'friend' && typeof parsed.code === 'string' && parsed.code) ||
        (parsed.kind === 'channel' && typeof parsed.code === 'string' && parsed.code)
      ) {
        return parsed;
      }
    }
  } catch {
    // storage unavailable: invite simply will not persist across login
  }
  return null;
}

function clearPendingInviteStorage() {
  try {
    localStorage.removeItem(PENDING_INVITE_KEY);
  } catch {
    // ignore
  }
}

export default function App() {
  const { theme, setTheme, toggleTheme } = useTheme();
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [channelCode, setChannelCode] = useState<string>('');

  const [targetType, setTargetType] = useState<VoiceTargetType>('direct');
  const [targetUserId, setTargetUserId] = useState<string>('');
  const [mobilePane, setMobilePane] = useState<'inbox' | 'thread'>('inbox');
  const [prefillLookupId, setPrefillLookupId] = useState<string>('');
  const [prefillChannelCode, setPrefillChannelCode] = useState<string>('');

  const [wsStatus, setWsStatus] = useState<'connecting' | 'connected' | 'reconnecting'>('connecting');
  // Debounced status for display: brief drops keep the last stable label so
  // the header never flickers/jumps; "Reconnecting..." shows only after 1.5s.
  const [showReconnecting, setShowReconnecting] = useState(false);
  useEffect(() => {
    if (wsStatus !== 'reconnecting') {
      setShowReconnecting(false);
      return;
    }
    const t = window.setTimeout(() => setShowReconnecting(true), 1500);
    return () => window.clearTimeout(t);
  }, [wsStatus]);
  const displayWsStatus =
    wsStatus === 'reconnecting' && !showReconnecting ? 'connected' : wsStatus;
  const [friends, setFriends] = useState<UserDirectoryEntry[]>([]);
  const [incomingRequests, setIncomingRequests] = useState<FriendRequestEntry[]>([]);
  const [outgoingRequests, setOutgoingRequests] = useState<FriendRequestEntry[]>([]);
  const [channels, setChannels] = useState<ChannelSummary[]>([]);
  const [myChannelInvites, setMyChannelInvites] = useState<ChannelInvite[]>([]);
  const [messages, setMessages] = useState<VoiceMessage[]>([]);
  const [liveSpeaker, setLiveSpeaker] = useState<LiveSpeaker | null>(null);
  const [incomingRing, setIncomingRing] = useState<{
    senderId: string;
    senderName: string;
    targetType: VoiceTargetType;
    channelCode?: string;
    toneId?: RingToneId;
    toneLabel?: string;
  } | null>(null);
  const [incomingAlert, setIncomingAlert] = useState<VoiceMessage | null>(null);
  const [incomingPanic, setIncomingPanic] = useState<{
    senderId: string;
    senderName: string;
  } | null>(null);
  const [emergencyContacts, setEmergencyContacts] = useState<string[]>([]);
  const [emergencyEnabled, setEmergencyEnabled] = useState(false);
  const [quietHours, setQuietHours] = useState<QuietHoursSettings>({
    enabled: false,
    startMin: 23 * 60,
    endMin: 7 * 60,
    tzOffsetMin: -new Date().getTimezoneOffset(),
  });
  const [busyMode, setBusyMode] = useState(false);
  const [busyReply, setBusyReply] = useState<{
    senderId: string;
    senderName: string;
  } | null>(null);
  const [pendingInvite, setPendingInvite] = useState<PendingInvite | null>(() =>
    readPendingInvite()
  );
  const [invitePreview, setInvitePreview] = useState<{
    userId: string;
    displayName: string;
    relationStatus: string;
  } | null>(null);
  const [invitePromptError, setInvitePromptError] = useState<string | null>(null);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [sessionLoaded, setSessionLoaded] = useState(false);

  const [txMode, setTxMode] = useState<'live' | 'ptt' | 'note' | 'ring'>('live');
  const [selectedRingTone, setSelectedRingTone] = useState<RingToneId>(() => {
    try {
      return normalizeRingToneId(localStorage.getItem('voicebeam_ring_tone'));
    } catch {
      return 'chime';
    }
  });
  const [isRecording, setIsRecording] = useState(false);
  const [recordingMs, setRecordingMs] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [ringSentNotice, setRingSentNotice] = useState<string | null>(null);
  const [activeSentRing, setActiveSentRing] = useState<{
    id: string;
    targetLabel: string;
    targetType: VoiceTargetType;
    targetUserId?: string;
    channelCode: string;
  } | null>(null);

  const [audioArmed, setAudioArmed] = useState(false);
  const [lockStandby, setLockStandby] = useState<boolean>(() => {
    try {
      return localStorage.getItem('voicebeam_lock_standby') === 'true';
    } catch {
      return false;
    }
  });
  const [dismissedPushBanner, setDismissedPushBanner] = useState(false);
  // Received Voice Volume 0-100% (default 85). One setting governs every
  // playback path: open app, closed app (synced to native storage), PWA.
  const [receivedVolume, setReceivedVolume] = useState<number>(() => {
    try {
      const raw = localStorage.getItem('voicebeam_received_volume');
      if (raw !== null) {
        const saved = Number(raw);
        if (saved >= 0 && saved <= 100) return Math.round(saved);
      }
      return 85;
    } catch {
      return 85;
    }
  });
  const [autoClearPlayed, setAutoClearPlayed] = useState(true);
  const [sentGain, setSentGain] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('voicebeam_sent_gain'));
      return saved >= 0.5 && saved <= 3 ? saved : 1.8;
    } catch {
      return 1.8;
    }
  });
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [wakeLockError, setWakeLockError] = useState<string | null>(null);
  const [lastFcmSend, setLastFcmSend] = useState<LastFcmSendStatus | null>(null);
  const [queuedSends, setQueuedSends] = useState<QueuedSend[]>([]);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [playProgress, setPlayProgress] = useState(0);
  const [pendingPlayId, setPendingPlayId] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('play');
  });

  const [settingsOpen, setSettingsOpen] = useState(
    () => new URLSearchParams(window.location.search).get('settings') === '1'
  );
  const [updateAvailable, setUpdateAvailable] = useState(false);

  useEffect(() => {
    const onUpdate = () => setUpdateAvailable(true);
    window.addEventListener('voicebeam:update-available', onUpdate);
    return () => window.removeEventListener('voicebeam:update-available', onUpdate);
  }, []);
  const [forceWizardOpen, setForceWizardOpen] = useState(false);
  const [wizardDoneForUser, setWizardDoneForUser] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const sentRingTimerRef = useRef<number | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const audioArmedRef = useRef(audioArmed);
  const lockStandbyRef = useRef(lockStandby);
  const autoClearRef = useRef(autoClearPlayed);
  const sentGainRef = useRef(sentGain);
  const lastMicUiRef = useRef(0);
  const lastLiveRxAtRef = useRef<Map<string, number>>(new Map());
  // Current incoming live session, for binary chunk frames (which carry
  // only a session hash + seq + PCM; identity comes from live:start).
  const liveRxRef = useRef<{ sessionId: string; hash: number; senderId: string } | null>(null);
  // Live sessions (Direct Mic / Hold Speak) whose audio this device
  // already played live. The archive clip saved at session end carries
  // the same liveSessionId and must NOT auto-play again on this device.
  const heardLiveSessionsRef = useRef<Set<string>>(new Set());
  const liveSessionIdRef = useRef<string>('');
  const playedPushIdsRef = useRef<Set<string>>(new Set());
  // True when a clip is the archive copy of a live session already heard
  // here. Session-id match is exact; the recent-live window is a
  // fallback for senders on older builds that send no session id.
  const isHeardLiveClip = (clip: {
    kind?: string;
    liveSessionId?: string;
    senderId?: string;
  }): boolean => {
    if (clip.kind !== 'live-archive') return false;
    if (clip.liveSessionId && heardLiveSessionsRef.current.has(clip.liveSessionId)) {
      return true;
    }
    if (!clip.liveSessionId && clip.senderId) {
      return Date.now() - (lastLiveRxAtRef.current.get(clip.senderId) || 0) < 20000;
    }
    return false;
  };
  // Single-play guard: the same voice/ring/panic can arrive via WS, web
  // push (SW) and native FCM. Whichever path claims the id first plays;
  // every other path stays silent. This kills the double-play.
  const claimPlayback = (key: string | undefined | null): boolean => {
    if (!key) return true;
    if (playedPushIdsRef.current.has(key)) return false;
    playedPushIdsRef.current.add(key);
    if (playedPushIdsRef.current.size > 300) {
      const oldest = playedPushIdsRef.current.values().next().value;
      if (oldest) playedPushIdsRef.current.delete(oldest);
    }
    return true;
  };
  // In the APK with the app hidden/closed, native FCM playback is the one
  // that sounds — web must not also play. App open (visible): web plays
  // once at normal volume and native stays silent (foreground flag).
  const nativeWillPlay = (): boolean =>
    isNativeCapacitor() &&
    typeof document !== 'undefined' &&
    document.visibilityState === 'hidden';
  const clearedIdsRef = useRef<Set<string>>(
    (() => {
      try {
        const raw = localStorage.getItem('voicebeam_cleared_ids');
        const parsed = raw ? (JSON.parse(raw) as unknown) : [];
        return new Set(
          Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
        );
      } catch {
        return new Set<string>();
      }
    })()
  );
  const urlParamsHandledRef = useRef(false);

  // Recording & latest-state refs
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<AudioNode | null>(null);
  // Warm mic cache: reopening getUserMedia on every Hold Speak press
  // took 300-800ms and cut the first syllable. After a recording the
  // stream+context stay warm for 30s (tracks live, nothing captured —
  // the capture node is disconnected), so the next press sounds in
  // <50ms. Stopped on timeout, page hide, or cancel.
  const warmMicRef = useRef<{ stream: MediaStream; ctx: AudioContext; timer: number } | null>(null);
  const stoppingRef = useRef(false);
  const pcmChunksRef = useRef<Int16Array[]>([]);
  const liveBatchRef = useRef<Int16Array[]>([]);
  const liveSeqRef = useRef(0);
  const recordStartRef = useRef(0);
  const recordTimerRef = useRef<number | null>(null);
  const isRecordingRef = useRef(false);
  const recordingIntentRef = useRef(false);
  const txModeRef = useRef(txMode);
  const targetTypeRef = useRef(targetType);
  const targetUserIdRef = useRef(targetUserId);
  const channelCodeRef = useRef(channelCode);
  const authUserRef = useRef(authUser);
  authUserRef.current = authUser;
  const authUserId = authUser?.userId || '';
  const friendsRef = useRef(friends);
  const channelsRef = useRef(channels);
  const quietHoursRef = useRef(quietHours);
  const busyModeRef = useRef(busyMode);
  const feedBottomRef = useRef<HTMLDivElement | null>(null);

  const currentUserId = authUser?.userId || '';
  const currentDisplayName = authUser?.displayName || '';

  // ---- Offline send queue -------------------------------------------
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

  const {
    isSupported: pushSupported,
    permission: pushPermission,
    isSubscribed: pushSubscribed,
    isLoading: pushLoading,
    error: pushError,
    subscribe: subscribePush,
    unsubscribe: unsubscribePush,
  } = useWebPush(Boolean(authUser), channelCode, currentUserId);

  useEffect(() => {
    audioArmedRef.current = audioArmed;
  }, [audioArmed]);

  useEffect(() => {
    lockStandbyRef.current = lockStandby;
    try {
      localStorage.setItem('voicebeam_lock_standby', String(lockStandby));
    } catch {
      // ignore storage quota
    }
  }, [lockStandby]);

  useEffect(() => {
    voiceEngine.setReceivedVolume(receivedVolume);
    try {
      localStorage.setItem('voicebeam_received_volume', String(receivedVolume));
    } catch {
      // ignore storage quota
    }
    // Keep native (closed-app) playback at the same user-chosen level.
    if (isNativeCapacitor()) {
      void VoiceBeamNative.setReceivedVolume({ percent: receivedVolume }).catch(() => {});
    }
  }, [receivedVolume]);

  useEffect(() => {
    autoClearRef.current = autoClearPlayed;
  }, [autoClearPlayed]);

  useEffect(() => {
    sentGainRef.current = sentGain;
    try {
      localStorage.setItem('voicebeam_sent_gain', String(sentGain));
    } catch {
      // ignore storage quota
    }
  }, [sentGain]);

  useEffect(() => {
    txModeRef.current = txMode;
  }, [txMode]);

  useEffect(() => {
    targetTypeRef.current = targetType;
    targetUserIdRef.current = targetUserId;
    channelCodeRef.current = channelCode;
  }, [targetType, targetUserId, channelCode]);

  useEffect(() => {
    friendsRef.current = friends;
    channelsRef.current = channels;
  }, [friends, channels]);

  useEffect(() => {
    quietHoursRef.current = quietHours;
  }, [quietHours]);

  useEffect(() => {
    busyModeRef.current = busyMode;
  }, [busyMode]);

  // Busy reply banner auto-dismisses.
  useEffect(() => {
    if (!busyReply) return;
    const t = window.setTimeout(() => setBusyReply(null), 6000);
    return () => window.clearTimeout(t);
  }, [busyReply]);

  // Quiet hours: voice + ring land silently, no speaker blast.
  // Emergency panic always overrides.
  const isQuietNow = useCallback((): boolean => {
    const q = quietHoursRef.current;
    if (!q.enabled || q.startMin === q.endMin) return false;
    const now = new Date();
    const localMin = now.getHours() * 60 + now.getMinutes();
    if (q.startMin < q.endMin) {
      return localMin >= q.startMin && localMin < q.endMin;
    }
    return localMin >= q.startMin || localMin < q.endMin;
  }, []);

  // Temporary per-contact mute: sender's VOICE clips/live never auto-play
  // while muted (clip lands silently in inbox). Ring Ping is NOT muted —
  // ringtone still plays normally, even closed-app.
  const isSenderMuted = useCallback((senderId?: string): boolean => {
    if (!senderId) return false;
    const f = friendsRef.current.find((x) => x.userId === senderId);
    return Boolean(f?.mutedUntil && f.mutedUntil > Date.now());
  }, []);

  const markClipCleared = useCallback((msgId: string) => {
    if (!msgId) return;
    clearedIdsRef.current.add(msgId);
    try {
      const latest = Array.from(clearedIdsRef.current).slice(-200);
      localStorage.setItem('voicebeam_cleared_ids', JSON.stringify(latest));
    } catch {
      // ignore storage failures
    }
    setMessages((prev) => prev.filter((m) => m.id !== msgId));
  }, []);

  // Disappearing voice (direct only): once the RECEIVER has listened, the
  // clip is deleted server-side for both sides. The sender replaying their
  // own clip never triggers this (senderId check), channel clips excluded.
  const deleteHeardDirectClip = useCallback(
    (msg: { id: string; targetType: VoiceTargetType; senderId: string; targetUserId?: string }) => {
      const me = authUserRef.current;
      if (!me) return;
      if (msg.targetType !== 'direct') return;
      if (msg.senderId === me.userId) return;
      if (msg.targetUserId && msg.targetUserId !== me.userId) return;
      setMessages((prev) => prev.filter((m) => m.id !== msg.id));
      setIncomingAlert((curr) => (curr?.id === msg.id ? null : curr));
      void apiFetch('/api/voice/heard', {
        method: 'POST',
        body: JSON.stringify({ id: msg.id }),
      }).catch(() => {
        // Server copy may remain until next play; local list already clean.
      });
    },
    []
  );

  // Verify existing HttpOnly session on boot
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiFetch('/api/auth/me');
        if (res.ok) {
          const data = (await res.json()) as { user?: AuthUser };
          if (active && data.user) {
            setAuthUser(data.user);
          }
        }
      } catch {
        // stay signed out
      } finally {
        if (active) setAuthChecking(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!authUser) return;
    const url = new URL(window.location.href);
    if (channelCode) {
      url.searchParams.set('channel', channelCode);
    } else {
      url.searchParams.delete('channel');
    }
    window.history.replaceState({}, '', url.toString());
  }, [authUser, channelCode]);

  const refreshFriends = useCallback(async () => {
    if (!authUserRef.current) return;
    try {
      const res = await apiFetch('/api/friends');
      if (res.ok) {
        const data = (await res.json()) as {
          friends?: UserDirectoryEntry[];
          incoming?: FriendRequestEntry[];
          outgoing?: FriendRequestEntry[];
        };
        if (Array.isArray(data.friends)) setFriends(data.friends);
        if (Array.isArray(data.incoming)) setIncomingRequests(data.incoming);
        if (Array.isArray(data.outgoing)) setOutgoingRequests(data.outgoing);
      }
    } catch {
      // ignore offline
    }
  }, []);

  // Auto-arm loud background speaker on first user interaction once signed in
  useEffect(() => {
    if (!authUser) return;
    let unlocked = false;
    const armOnce = () => {
      if (unlocked || audioArmedRef.current) return;
      unlocked = true;
      void voiceEngine
        .enableBackgroundSession(`@${authUser.userId}`, lockStandbyRef.current)
        .then((ok) => {
          if (ok) {
            setAudioArmed(true);
          }
        });
    };

    window.addEventListener('pointerdown', armOnce, { once: true });
    window.addEventListener('keydown', armOnce, { once: true });
    return () => {
      window.removeEventListener('pointerdown', armOnce);
      window.removeEventListener('keydown', armOnce);
    };
  }, [authUser]);

  const handlePlayMessage = useCallback(
    async (message: VoiceMessage, clearAfter = false) => {
      if (playingId === message.id) {
        voiceEngine.stopAudioPlayback();
        setPlayingId(null);
        setPlayProgress(0);
        return;
      }

      setPlayingId(message.id);
      setPlayProgress(0);
      await voiceEngine.unlockContext();
      await voiceEngine.playAudioUrl(
        message.audioUrl,
        (prog) => setPlayProgress(prog),
        () => {
          setPlayingId((curr) => (curr === message.id ? null : curr));
          setPlayProgress(0);
          deleteHeardDirectClip(message);
          if (clearAfter && autoClearRef.current) {
            markClipCleared(message.id);
          }
        },
        () => {
          setPlayingId((curr) => (curr === message.id ? null : curr));
          setPlayProgress(0);
          setIncomingAlert(message);
        }
      );
    },
    [playingId, markClipCleared, deleteHeardDirectClip]
  );

  useEffect(() => {
    if (!authUser || !pendingPlayId || messages.length === 0) return;
    const match = messages.find((m) => m.id === pendingPlayId);
    if (!match) return;

    setPendingPlayId(null);
    if (match.targetType === 'direct') {
      const peerId = match.senderId === authUser.userId ? match.targetUserId : match.senderId;
      if (peerId && friendsRef.current.some((f) => f.userId === peerId)) {
        setTargetType('direct');
        setTargetUserId(peerId);
        setMobilePane('thread');
      }
    } else if (match.channelCode && channelsRef.current.some((c) => c.code === match.channelCode)) {
      setChannelCode(match.channelCode);
      setTargetType('channel');
      setMobilePane('thread');
    }

    const url = new URL(window.location.href);
    url.searchParams.delete('play');
    window.history.replaceState({}, '', url.toString());

    void handlePlayMessage(match, true);
  }, [authUser, pendingPlayId, messages, handlePlayMessage]);

  useEffect(() => {
    if (!authUser || !('serviceWorker' in navigator)) return;

    const onSwMessage = (event: MessageEvent) => {
      const payload = event.data as {
        type?: string;
        kind?: string;
        msgId?: string;
        targetType?: VoiceTargetType;
        senderId?: string;
        channelCode?: string;
        audioUrl?: string;
        senderName?: string;
        toneId?: string;
        toneLabel?: string;
        liveSessionId?: string;
      };
      if (!payload || !payload.type) return;

      if (payload.type === 'sw:cancel-ring') {
        setIncomingRing(null);
        voiceEngine.stopAudioPlayback();
        if (isNativeCapacitor()) {
          void VoiceBeamNative.stopIncomingAlert().catch(() => {});
        }
        return;
      }

      if (payload.type === 'sw:incoming-panic') {
        if (!claimPlayback(payload.msgId ? `panic:${payload.msgId}` : null)) return;
        navigator.vibrate?.([400, 100, 400, 100, 400, 100, 600]);
        if (!nativeWillPlay()) void voiceEngine.playEmergencyTone();
        setIncomingPanic({
          senderId: payload.senderId || '',
          senderName: payload.senderName || 'Friend',
        });
        return;
      }

      if (payload.type === 'sw:incoming-ring') {
        if (!claimPlayback(payload.msgId ? `ring:${payload.msgId}` : null)) return;
        const toneId = normalizeRingToneId(payload.toneId);
        if (!isQuietNow()) {
          navigator.vibrate?.([220, 70, 220, 70, 220]);
          if (!nativeWillPlay()) void voiceEngine.playRingBell(toneId);
        }
        const tType: VoiceTargetType = payload.targetType === 'channel' ? 'channel' : 'direct';
        setIncomingRing({
          senderId: payload.senderId || '',
          senderName: payload.senderName || 'Friend',
          targetType: tType,
          channelCode: payload.channelCode,
          toneId,
          toneLabel: payload.toneLabel,
        });
        return;
      }

      if (payload.type === 'sw:incoming-live' || payload.type === 'sw:open-live') {
        if (payload.targetType === 'channel' && payload.channelCode) {
          setChannelCode(payload.channelCode);
          setTargetType('channel');
          setTargetUserId('');
        } else if (payload.senderId) {
          setTargetType('direct');
          setTargetUserId(payload.senderId);
        }
        setMobilePane('thread');
        navigator.vibrate?.([220, 70, 220]);
        if (payload.type === 'sw:open-live' && !audioArmedRef.current) {
          void voiceEngine
            .enableBackgroundSession(`@${authUser.userId}`, lockStandbyRef.current)
            .then((ok) => {
              if (ok) setAudioArmed(true);
            });
        }
        if (audioArmedRef.current || payload.type === 'sw:open-live') {
          void voiceEngine.playCue('rx-start');
        }
        return;
      }

      if (payload.type === 'sw:play-voice' && payload.audioUrl) {
        const playKey = payload.msgId || 'push-clip';
        if (payload.msgId) playedPushIdsRef.current.add(payload.msgId);
        if (payload.targetType === 'channel' && payload.channelCode) {
          setChannelCode(payload.channelCode);
          setTargetType('channel');
          setTargetUserId('');
        } else if (payload.senderId) {
          setTargetType('direct');
          setTargetUserId(payload.senderId);
        }
        setMobilePane('thread');
        setPlayingId(playKey);
        setPlayProgress(0);
        void voiceEngine.unlockContext().then(() => {
          void voiceEngine.playAudioUrl(
            payload.audioUrl!,
            (p) => setPlayProgress(p),
            () => {
              setPlayingId((curr) => (curr === playKey ? null : curr));
              setPlayProgress(0);
              if (payload.msgId && payload.senderId) {
                deleteHeardDirectClip({
                  id: payload.msgId,
                  targetType: payload.targetType === 'channel' ? 'channel' : 'direct',
                  senderId: payload.senderId,
                });
              }
              if (autoClearRef.current && payload.msgId) {
                markClipCleared(payload.msgId);
              }
            },
            () => {
              if (payload.msgId) {
                playedPushIdsRef.current.delete(payload.msgId);
                setPendingPlayId(payload.msgId);
              }
              setPlayingId((curr) => (curr === playKey ? null : curr));
              setPlayProgress(0);
            }
          );
        });
      } else if (
        payload.type === 'sw:incoming-push' &&
        payload.audioUrl &&
        payload.msgId &&
        !playedPushIdsRef.current.has(payload.msgId)
      ) {
        const msgId = payload.msgId;
        playedPushIdsRef.current.add(msgId);
        // Own echo never plays. Archive copy of a live session already
        // heard live on this device stays silent (it remains in the
        // inbox; auto-clear removes it like a heard clip).
        if (payload.senderId === authUser.userId) return;
        if (
          isHeardLiveClip({
            kind: payload.kind,
            liveSessionId: payload.liveSessionId,
            senderId: payload.senderId,
          })
        ) {
          if (autoClearRef.current) {
            markClipCleared(msgId);
            if (payload.senderId) {
              deleteHeardDirectClip({
                id: msgId,
                targetType: payload.targetType === 'channel' ? 'channel' : 'direct',
                senderId: payload.senderId,
              });
            }
          }
          return;
        }
        if (nativeWillPlay()) return; // native FCM plays it closed-app
        setPlayingId(msgId);
        setPlayProgress(0);
        const prep = audioArmedRef.current
          ? voiceEngine.playCue(payload.kind === 'voice' ? 'alert' : 'rx-start')
          : Promise.resolve();
        void prep.then(() => {
          void voiceEngine.playAudioUrl(
            payload.audioUrl!,
            (p) => setPlayProgress(p),
            () => {
              setPlayingId((curr) => (curr === msgId ? null : curr));
              setPlayProgress(0);
              if (payload.senderId) {
                deleteHeardDirectClip({
                  id: msgId,
                  targetType: payload.targetType === 'channel' ? 'channel' : 'direct',
                  senderId: payload.senderId,
                });
              }
              if (autoClearRef.current) {
                markClipCleared(msgId);
              }
            },
            () => {
              playedPushIdsRef.current.delete(msgId);
              setPlayingId((curr) => (curr === msgId ? null : curr));
              setPlayProgress(0);
            }
          );
        });
      }
    };

    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', onSwMessage);
    };
  }, [authUser, markClipCleared, deleteHeardDirectClip, isQuietNow]);

  // Native Capacitor bridge (FCM / CallStyle / iOS CallKit actions)
  useEffect(() => {
    if (!authUser) {
      setWizardDoneForUser(false);
      return;
    }
    setWizardDoneForUser(hasCompletedInitialPermissions(authUser.userId));

    return initNativeBridge({
      onIncomingAction: (payload) => {
        if (payload.action === 'open_settings') {
          setSettingsOpen(true);
          return;
        }
        if (payload.action === 'dismiss') {
          setIncomingRing(null);
          voiceEngine.stopAudioPlayback();
          return;
        }

        if (payload.targetType === 'channel' && payload.channelCode) {
          setChannelCode(payload.channelCode);
          setTargetType('channel');
          setTargetUserId('');
        } else if (payload.senderId) {
          setTargetType('direct');
          setTargetUserId(payload.senderId);
        }
        setMobilePane('thread');

        if (payload.action === 'reply_live') {
          setTxMode('live');
          setIncomingRing(null);
          if (!audioArmedRef.current) {
            void voiceEngine
              .enableBackgroundSession(`@${authUser.userId}`, lockStandbyRef.current)
              .then((ok) => {
                if (ok) setAudioArmed(true);
              });
          }
          return;
        }

        if (payload.action === 'incoming_panic') {
          if (!claimPlayback(payload.msgId ? `panic:${payload.msgId}` : null)) return;
          navigator.vibrate?.([400, 100, 400, 100, 400, 100, 600]);
          setIncomingPanic({
            senderId: payload.senderId || '',
            senderName: payload.senderName || 'Friend',
          });
          void voiceEngine.playEmergencyTone();
          return;
        }

        if (payload.action === 'incoming_ring') {
          const toneId = normalizeRingToneId(payload.toneId);
          setIncomingRing({
            senderId: payload.senderId || '',
            senderName: payload.senderName || 'Friend',
            targetType: payload.targetType === 'channel' ? 'channel' : 'direct',
            channelCode: payload.channelCode,
            toneId,
          });
          if (!isQuietNow() && claimPlayback(payload.msgId ? `ring:${payload.msgId}` : null)) {
            void voiceEngine.playRingBell(toneId);
          }
          return;
        }

        if (payload.action === 'play_clip' && payload.audioUrl) {
          const clipId = payload.msgId || `native-${Date.now()}`;
          setPlayingId(clipId);
          setPlayProgress(0);
          void voiceEngine.unlockContext().then(() => {
            void voiceEngine.playAudioUrl(
              payload.audioUrl!,
              (p) => setPlayProgress(p),
              () => {
                setPlayingId((curr) => (curr === clipId ? null : curr));
                setPlayProgress(0);
                if (payload.msgId && payload.senderId) {
                  deleteHeardDirectClip({
                    id: payload.msgId,
                    targetType: payload.targetType === 'channel' ? 'channel' : 'direct',
                    senderId: payload.senderId,
                  });
                }
                if (autoClearRef.current && payload.msgId) {
                  markClipCleared(payload.msgId);
                }
              },
              () => {
                setPlayingId((curr) => (curr === clipId ? null : curr));
                setPlayProgress(0);
              }
            );
          });
        }
      },
    });
  }, [authUser, markClipCleared, deleteHeardDirectClip, isQuietNow]);

  // Authenticated WebSocket connection
  useEffect(() => {
    if (!authUserId) return;
    let disposed = false;
    let attempt = 0;

    const connect = () => {
      if (disposed) return;
      setWsStatus(attempt === 0 ? 'connecting' : 'reconnecting');

      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${window.location.host}/ws?binaryLive=1`);
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        attempt = 0;
        setWsStatus('connected');

        if (pingTimerRef.current) window.clearInterval(pingTimerRef.current);
        pingTimerRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25000);
      };

      ws.onmessage = (event) => {
        if (event.data instanceof ArrayBuffer) {
          const frame = decodeLiveChunkFrame(event.data);
          const rx = liveRxRef.current;
          if (!frame || !rx || frame.sessionHash !== rx.hash) return;
          if (
            audioArmedRef.current &&
            rx.senderId !== authUserId &&
            !isSenderMuted(rx.senderId) &&
            !isQuietNow() &&
            !busyModeRef.current
          ) {
            lastLiveRxAtRef.current.set(rx.senderId, Date.now());
            if (rx.sessionId) {
              heardLiveSessionsRef.current.add(rx.sessionId);
              if (heardLiveSessionsRef.current.size > 100) {
                const oldest = heardLiveSessionsRef.current.values().next().value;
                if (oldest) heardLiveSessionsRef.current.delete(oldest);
              }
            }
            voiceEngine.playLivePcm(frame.pcm, frame.seq, 16000);
          }
          return;
        }
        try {
          const data = JSON.parse(event.data);
          if (!data || typeof data.type !== 'string') return;

          if (data.type === 'session:init') {
            const nextFriends = (Array.isArray(data.users) ? data.users : []) as UserDirectoryEntry[];
            const nextIncoming = (
              Array.isArray(data.incomingRequests) ? data.incomingRequests : []
            ) as FriendRequestEntry[];
            const nextOutgoing = (
              Array.isArray(data.outgoingRequests) ? data.outgoingRequests : []
            ) as FriendRequestEntry[];
            const nextChannels = (
              Array.isArray(data.channels) ? data.channels : []
            ) as ChannelSummary[];
            const nextChannelCode =
              typeof data.channelCode === 'string' &&
              nextChannels.some((c) => c.code === data.channelCode)
                ? data.channelCode
                : nextChannels[0]?.code || '';

            setSessionLoaded(true);
            setFriends(nextFriends);
            setIncomingRequests(nextIncoming);
            setOutgoingRequests(nextOutgoing);
            setChannels(nextChannels);
            setMyChannelInvites(
              Array.isArray(data.myInvites) ? (data.myInvites as ChannelInvite[]) : []
            );
            setChannelCode(nextChannelCode);
            if (data.quietHours && typeof data.quietHours === 'object') {
              setQuietHours(data.quietHours as QuietHoursSettings);
            }
            if (typeof data.busyMode === 'boolean') {
              setBusyMode(data.busyMode);
            }
            if (typeof data.bio === 'string' || typeof data.avatarColor === 'string') {
              setAuthUser((prev) => {
                if (!prev) return prev;
                const nextDisplayName =
                  typeof data.displayName === 'string' && data.displayName
                    ? data.displayName
                    : prev.displayName;
                const nextBio = typeof data.bio === 'string' ? data.bio : prev.bio;
                const nextAvatarColor =
                  typeof data.avatarColor === 'string' ? data.avatarColor : prev.avatarColor;
                // Preserve identity when nothing changed — a new object here
                // used to retrigger the WebSocket effect and loop reconnects.
                if (
                  nextDisplayName === prev.displayName &&
                  nextBio === prev.bio &&
                  nextAvatarColor === prev.avatarColor
                ) {
                  return prev;
                }
                return {
                  ...prev,
                  displayName: nextDisplayName,
                  bio: nextBio,
                  avatarColor: nextAvatarColor,
                };
              });
            }
            if (Array.isArray(data.emergencyContacts)) {
              setEmergencyContacts(
                (data.emergencyContacts as unknown[]).filter(
                  (id): id is string => typeof id === 'string'
                )
              );
            }
            if (typeof data.emergencyEnabled === 'boolean') {
              setEmergencyEnabled(data.emergencyEnabled);
            }

            const incomingMsgs = (Array.isArray(data.messages) ? data.messages : []) as VoiceMessage[];
            setMessages(
              autoClearRef.current
                ? incomingMsgs.filter((m) => !clearedIdsRef.current.has(m.id))
                : incomingMsgs
            );

            // Handle deep-link ?to= or ?channel= or ?ring=1 or ?live=1 safely (never auto-adds or auto-joins)
            if (!urlParamsHandledRef.current) {
              urlParamsHandledRef.current = true;
              const urlTo = getUrlDirectParam();
              const urlChannel = getUrlChannelParam();
              const searchParams = new URLSearchParams(window.location.search);
              const isRingLink = searchParams.get('ring') === '1';
              const isLiveLink = searchParams.get('live') === '1';
              const ringFrom = searchParams.get('from') || urlTo;
              const ringTone = normalizeRingToneId(searchParams.get('tone'));
              const ringToneLabel = RING_TONES.find((t) => t.id === ringTone)?.label;

              if (urlTo && urlTo !== authUserId) {
                const matchedFriend = nextFriends.find((f) => f.userId === urlTo);
                if (matchedFriend) {
                  setTargetType('direct');
                  setTargetUserId(urlTo);
                  setMobilePane('thread');
                  if (isRingLink) {
                    setIncomingRing({
                      senderId: matchedFriend.userId,
                      senderName: matchedFriend.displayName,
                      targetType: 'direct',
                      toneId: ringTone,
                      toneLabel: ringToneLabel,
                    });
                    navigator.vibrate?.([220, 70, 220, 70, 220]);
                    void voiceEngine.playRingBell(ringTone);
                  }
                } else {
                  setPrefillLookupId(urlTo);
                  setMobilePane('inbox');
                }
              } else if (urlChannel) {
                if (nextChannels.some((c) => c.code === urlChannel)) {
                  setChannelCode(urlChannel);
                  setTargetType('channel');
                  setTargetUserId('');
                  setMobilePane('thread');
                  if (isRingLink) {
                    const matchedFriend = nextFriends.find((f) => f.userId === ringFrom);
                    setIncomingRing({
                      senderId: ringFrom || '',
                      senderName: matchedFriend?.displayName || ringFrom || 'Channel member',
                      targetType: 'channel',
                      channelCode: urlChannel,
                      toneId: ringTone,
                      toneLabel: ringToneLabel,
                    });
                    navigator.vibrate?.([220, 70, 220, 70, 220]);
                    void voiceEngine.playRingBell(ringTone);
                  }
                } else {
                  setPrefillChannelCode(urlChannel);
                  setMobilePane('inbox');
                }
              } else if (isRingLink) {
                setIncomingRing({
                  senderId: ringFrom || '',
                  senderName: ringFrom || 'Friend',
                  targetType: 'direct',
                  toneId: ringTone,
                  toneLabel: ringToneLabel,
                });
                navigator.vibrate?.([220, 70, 220, 70, 220]);
                void voiceEngine.playRingBell(ringTone);
              }

              if (isRingLink || isLiveLink) {
                const cleanUrl = new URL(window.location.href);
                cleanUrl.searchParams.delete('ring');
                cleanUrl.searchParams.delete('live');
                cleanUrl.searchParams.delete('from');
                cleanUrl.searchParams.delete('tone');
                window.history.replaceState({}, '', cleanUrl.toString());
              }
            }

            // Deliver recent rings & very recent unheard alerts on wake-up / reconnect
            const rings = Array.isArray(data.recentRings)
              ? (data.recentRings as Array<{
                  senderId: string;
                  senderName: string;
                  targetType: VoiceTargetType;
                  channelCode?: string;
                  toneId?: string;
                  toneLabel?: string;
                  createdAt: number;
                }>)
              : [];
            if (rings.length > 0) {
              const latestRing = rings[rings.length - 1];
              const ringKey = `${latestRing.senderId}-${latestRing.createdAt}`;
              if (!playedPushIdsRef.current.has(ringKey)) {
                playedPushIdsRef.current.add(ringKey);
                const toneId = normalizeRingToneId(latestRing.toneId);
                navigator.vibrate?.([220, 70, 220, 70, 220]);
                setIncomingRing({
                  senderId: latestRing.senderId,
                  senderName: latestRing.senderName || latestRing.senderId,
                  targetType: latestRing.targetType === 'channel' ? 'channel' : 'direct',
                  channelCode: latestRing.channelCode,
                  toneId,
                  toneLabel: latestRing.toneLabel,
                });
                if (audioArmedRef.current || voiceEngine.isReady()) {
                  void voiceEngine.playRingBell(toneId);
                }
              }
            }

            const recentCutoff = Date.now() - 120_000;
            const missedAlerts = incomingMsgs.filter(
              (m) =>
                m.senderId !== authUserId &&
                !isSenderMuted(m.senderId) &&
                !isQuietNow() &&
                !busyModeRef.current &&
                m.kind === 'voice' &&
                m.createdAt >= recentCutoff &&
                !clearedIdsRef.current.has(m.id) &&
                !playedPushIdsRef.current.has(m.id)
            );
            if (missedAlerts.length > 0) {
              const latestMissed = missedAlerts[missedAlerts.length - 1];
              setIncomingAlert(latestMissed);
              if (audioArmedRef.current || voiceEngine.isReady()) {
                playedPushIdsRef.current.add(latestMissed.id);
                setPlayingId(latestMissed.id);
                setPlayProgress(0);
                void voiceEngine.playCue('alert').then(() => {
                  void voiceEngine.playAudioUrl(
                    latestMissed.audioUrl,
                    (prog) => setPlayProgress(prog),
                    () => {
                      setPlayingId((curr) => (curr === latestMissed.id ? null : curr));
                      setPlayProgress(0);
                      setIncomingAlert((curr) => (curr?.id === latestMissed.id ? null : curr));
                      if (autoClearRef.current) {
                        markClipCleared(latestMissed.id);
                      }
                    },
                    () => {
                      playedPushIdsRef.current.delete(latestMissed.id);
                      setPlayingId((curr) => (curr === latestMissed.id ? null : curr));
                      setPlayProgress(0);
                      setIncomingAlert(latestMissed);
                    }
                  );
                });
              }
            }
            return;
          }

          if (data.type === 'users:update') {
            if (Array.isArray(data.users)) {
              const updatedFriends = data.users as UserDirectoryEntry[];
              setFriends(updatedFriends);
              if (
                targetTypeRef.current === 'direct' &&
                targetUserIdRef.current &&
                !updatedFriends.some((f) => f.userId === targetUserIdRef.current)
              ) {
                setTargetUserId('');
                setMobilePane('inbox');
              }
            }
            if (Array.isArray(data.incomingRequests)) {
              setIncomingRequests(data.incomingRequests as FriendRequestEntry[]);
            }
            if (Array.isArray(data.outgoingRequests)) {
              setOutgoingRequests(data.outgoingRequests as FriendRequestEntry[]);
            }
            return;
          }

          if (data.type === 'voice:deleted' && data.id) {
            setMessages((prev) => prev.filter((m) => m.id !== data.id));
            setIncomingAlert((curr) => (curr?.id === data.id ? null : curr));
            return;
          }

          if (data.type === 'messages:sync') {
            const incomingMsgs = (Array.isArray(data.messages) ? data.messages : []) as VoiceMessage[];
            setMessages(
              autoClearRef.current
                ? incomingMsgs.filter((m) => !clearedIdsRef.current.has(m.id))
                : incomingMsgs
            );
            return;
          }

          if (data.type === 'busy:reply') {
            if (data.senderId && data.senderId !== authUserId) {
              setBusyReply({
                senderId: data.senderId,
                senderName: data.senderName || data.senderId,
              });
              if (audioArmedRef.current) {
                void voiceEngine.playCue('tx-end');
              }
            }
            return;
          }

          if (data.type === 'panic:alert') {
            if (data.senderId && data.senderId !== authUserId) {
              if (!claimPlayback(data.msgId ? `panic:${data.msgId}` : null)) return;
              navigator.vibrate?.([400, 100, 400, 100, 400, 100, 600]);
              setIncomingPanic({
                senderId: data.senderId,
                senderName: data.senderName || data.senderId,
              });
              if (!nativeWillPlay()) void voiceEngine.playEmergencyTone();
              void refreshFriends();
            }
            return;
          }

          if (data.type === 'live:start') {
            const tType: VoiceTargetType = data.targetType === 'channel' ? 'channel' : 'direct';
            if (tType === 'direct' && !friendsRef.current.some((f) => f.userId === data.senderId)) {
              return;
            }
            if (
              tType === 'channel' &&
              (!data.channelCode || !channelsRef.current.some((c) => c.code === data.channelCode))
            ) {
              return;
            }

            setLiveSpeaker({
              mode: data.mode === 'ptt' ? 'ptt' : 'live',
              senderId: data.senderId,
              senderName: data.senderName,
              targetType: tType,
              targetUserId: data.targetUserId,
              channelCode: data.channelCode,
              startedAt: data.startedAt || Date.now(),
            });
            voiceEngine.resetLiveBuffer();
            liveRxRef.current = {
              sessionId: String(data.liveSessionId || ''),
              hash: liveSessionHash(String(data.liveSessionId || '')),
              senderId: String(data.senderId || ''),
            };
            if (data.senderId !== authUserId) {
              if (!isSenderMuted(data.senderId) && !isQuietNow() && !busyModeRef.current) {
                navigator.vibrate?.([140, 60, 140]);
                if (audioArmedRef.current) {
                  void voiceEngine.playCue('rx-start');
                }
              }
              void refreshFriends();
            }
            return;
          }

          if (data.type === 'live:chunk') {
            const tType: VoiceTargetType = data.targetType === 'channel' ? 'channel' : 'direct';
            if (tType === 'direct' && !friendsRef.current.some((f) => f.userId === data.senderId)) {
              return;
            }
            if (
              tType === 'channel' &&
              (!data.channelCode || !channelsRef.current.some((c) => c.code === data.channelCode))
            ) {
              return;
            }

            if (
              audioArmedRef.current &&
              data.senderId !== authUserId &&
              !isSenderMuted(data.senderId) &&
              !isQuietNow() &&
              !busyModeRef.current &&
              data.pcmBase64
            ) {
              lastLiveRxAtRef.current.set(data.senderId, Date.now());
              if (data.liveSessionId) {
                heardLiveSessionsRef.current.add(String(data.liveSessionId));
                if (heardLiveSessionsRef.current.size > 100) {
                  const oldest = heardLiveSessionsRef.current.values().next().value;
                  if (oldest) heardLiveSessionsRef.current.delete(oldest);
                }
              }
              void voiceEngine.playLivePcmChunk(data.pcmBase64, data.sampleRate || 16000, Number(data.seq) || 0);
            }
            return;
          }

          if (data.type === 'live:stop') {
            if (liveRxRef.current?.senderId === data.senderId) liveRxRef.current = null;
            setLiveSpeaker((curr) => (curr?.senderId === data.senderId ? null : curr));
            if (
              audioArmedRef.current &&
              data.senderId !== authUserId &&
              !isSenderMuted(data.senderId) &&
              !isQuietNow() &&
              !busyModeRef.current
            ) {
              void voiceEngine.playCue('rx-end');
            }
            return;
          }

          if (data.type === 'ring:cancel') {
            setIncomingRing(null);
            voiceEngine.stopAudioPlayback();
            if (isNativeCapacitor()) {
              void VoiceBeamNative.stopIncomingAlert().catch(() => {});
            }
            return;
          }

          if (data.type === 'ring:alert') {
            if (data.senderId && data.senderId !== authUserId) {
              const tType: VoiceTargetType = data.targetType === 'channel' ? 'channel' : 'direct';
              if (tType === 'direct' && !friendsRef.current.some((f) => f.userId === data.senderId)) {
                return;
              }
              if (
                tType === 'channel' &&
                (!data.channelCode || !channelsRef.current.some((c) => c.code === data.channelCode))
              ) {
                return;
              }

              // Busy mode: ring lands silently too; sender already got
              // the busy auto-reply from the server.
              if (busyModeRef.current) return;
              if (!claimPlayback(data.msgId ? `ring:${data.msgId}` : null)) return;
              const toneId = normalizeRingToneId(data.toneId);
              if (!isQuietNow()) navigator.vibrate?.([180, 70, 180]);
              setIncomingRing({
                senderId: data.senderId,
                senderName: data.senderName || data.senderId,
                targetType: tType,
                channelCode: data.channelCode,
                toneId,
                toneLabel: typeof data.toneLabel === 'string' ? data.toneLabel : undefined,
              });
              if (!isQuietNow() && !nativeWillPlay()) void voiceEngine.playRingBell(toneId);
              void refreshFriends();
            }
            return;
          }

          if (data.type === 'voice:message' && data.message) {
            const incoming = data.message as VoiceMessage;
            if (incoming.senderId !== authUserId) {
              if (
                incoming.targetType === 'direct' &&
                !friendsRef.current.some((f) => f.userId === incoming.senderId)
              ) {
                return;
              }
              if (
                incoming.targetType === 'channel' &&
                !channelsRef.current.some((c) => c.code === incoming.channelCode)
              ) {
                return;
              }
            }

            setMessages((prev) => {
              if (prev.some((m) => m.id === incoming.id)) return prev;
              return [...prev, incoming].slice(-50);
            });

            // Archive copy of a live session already heard live here:
            // never auto-play it a second time, on any path.
            const heardLiveClip =
              incoming.senderId !== authUserId && isHeardLiveClip(incoming);
            if (heardLiveClip) {
              playedPushIdsRef.current.add(incoming.id);
              if (autoClearRef.current) {
                markClipCleared(incoming.id);
                deleteHeardDirectClip(incoming);
              }
            }
            if (nativeWillPlay() && incoming.senderId !== authUserId) {
              // Native closed-app playback owns this clip; don't replay
              // it from the missed-alert path when the app reopens.
              playedPushIdsRef.current.add(incoming.id);
            }

            if (
              incoming.senderId !== authUserId &&
              !isSenderMuted(incoming.senderId) &&
              !isQuietNow() &&
              !busyModeRef.current &&
              !heardLiveClip &&
              !nativeWillPlay()
            ) {
              navigator.vibrate?.([240, 70, 240, 70, 280]);
              setIncomingAlert(incoming);

              if (!playedPushIdsRef.current.has(incoming.id)) {
                playedPushIdsRef.current.add(incoming.id);
                setPlayingId(incoming.id);
                setPlayProgress(0);
                const prep =
                  audioArmedRef.current || voiceEngine.isReady()
                    ? voiceEngine.playCue(incoming.kind === 'voice' ? 'alert' : 'rx-start')
                    : Promise.resolve();
                void prep.then(() => {
                  void voiceEngine.playAudioUrl(
                    incoming.audioUrl,
                    (prog) => setPlayProgress(prog),
                    () => {
                      setPlayingId((curr) => (curr === incoming.id ? null : curr));
                      setPlayProgress(0);
                      setIncomingAlert((curr) => (curr?.id === incoming.id ? null : curr));
                      deleteHeardDirectClip(incoming);
                      if (autoClearRef.current) {
                        markClipCleared(incoming.id);
                      }
                    },
                    () => {
                      playedPushIdsRef.current.delete(incoming.id);
                      setPlayingId((curr) => (curr === incoming.id ? null : curr));
                      setPlayProgress(0);
                      setIncomingAlert(incoming);
                    }
                  );
                });
              }
            }
            return;
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = (ev) => {
        if (pingTimerRef.current) {
          window.clearInterval(pingTimerRef.current);
          pingTimerRef.current = null;
        }
        if (disposed) return;
        if (ev.code === 4001) {
          setAuthUser(null);
          return;
        }
        setWsStatus('reconnecting');
        if (document.visibilityState === 'hidden' && !lockStandbyRef.current) {
          return;
        }
        attempt += 1;
        const delay = Math.min(5000, 1000 * attempt);
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };
    };

    const onVisibilityChange = () => {
      if (disposed) return;
      if (document.visibilityState === 'hidden') {
        if (!isRecordingRef.current && !lockStandbyRef.current) {
          voiceEngine.suspendIfIdle();
          if (reconnectTimerRef.current) {
            window.clearTimeout(reconnectTimerRef.current);
            reconnectTimerRef.current = null;
          }
        }
      } else {
        void refreshFriends();
        const state = wsRef.current?.readyState;
        if (state === undefined || state === WebSocket.CLOSED || state === WebSocket.CLOSING) {
          if (reconnectTimerRef.current) {
            window.clearTimeout(reconnectTimerRef.current);
            reconnectTimerRef.current = null;
          }
          attempt = 0;
          connect();
        }
      }
    };

    connect();
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      if (pingTimerRef.current) window.clearInterval(pingTimerRef.current);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [authUserId, refreshFriends, markClipCleared, deleteHeardDirectClip, isSenderMuted, isQuietNow]);

  useEffect(() => {
    feedBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, targetType, targetUserId, channelCode]);

  // Invite link prompt: works logged-in, and after login when the link was
  // opened logged-out (pending invite survives in localStorage).
  useEffect(() => {
    if (!authUser || !pendingInvite || !sessionLoaded) return;
    if (pendingInvite.kind === 'channel') {
      if (channelsRef.current.some((c) => c.code === pendingInvite.code)) {
        // Already a member (e.g. normal reload with ?channel=): no prompt.
        clearPendingInviteStorage();
        setPendingInvite(null);
      }
      return;
    }
    let active = true;
    void (async () => {
      try {
        const res = await apiFetch('/api/invites/friend/preview', {
          method: 'POST',
          body: JSON.stringify({ code: pendingInvite.code }),
        });
        const data = (await res.json()) as {
          user?: { userId: string; displayName: string; relationStatus: string };
          error?: string;
        };
        if (!active) return;
        if (res.ok && data.user) {
          if (data.user.relationStatus === 'accepted') {
            clearPendingInviteStorage();
            setPendingInvite(null);
            setTargetType('direct');
            setTargetUserId(data.user.userId);
            setMobilePane('thread');
            return;
          }
          setInvitePreview(data.user);
          setInvitePromptError(null);
        } else {
          setInvitePreview(null);
          setInvitePromptError(data.error || 'This invite link is invalid or expired.');
        }
      } catch {
        if (active) setInvitePromptError('Could not check this invite link.');
      }
    })();
    return () => {
      active = false;
    };
  }, [authUser, pendingInvite, channels, sessionLoaded]);

  const dismissPendingInvite = () => {
    clearPendingInviteStorage();
    setPendingInvite(null);
    setInvitePreview(null);
    setInvitePromptError(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('invite');
    window.history.replaceState({}, '', url.toString());
  };

  const acceptPendingInvite = async () => {
    if (!pendingInvite || inviteBusy) return;
    setInviteBusy(true);
    try {
      if (pendingInvite.kind === 'friend') {
        const res = await apiFetch('/api/invites/friend/accept', {
          method: 'POST',
          body: JSON.stringify({ code: pendingInvite.code }),
        });
        const data = (await res.json()) as {
          status?: string;
          friends?: UserDirectoryEntry[];
          incoming?: FriendRequestEntry[];
          outgoing?: FriendRequestEntry[];
          error?: string;
        };
        if (!res.ok) {
          setInvitePromptError(data.error || 'Could not use this invite link.');
          return;
        }
        if (Array.isArray(data.friends)) setFriends(data.friends);
        if (Array.isArray(data.incoming)) setIncomingRequests(data.incoming);
        if (Array.isArray(data.outgoing)) setOutgoingRequests(data.outgoing);
        const ownerId = invitePreview?.userId;
        dismissPendingInvite();
        if (data.status === 'accepted' && ownerId) {
          setTargetType('direct');
          setTargetUserId(ownerId);
          setMobilePane('thread');
        } else {
          setMobilePane('inbox');
          setRingSentNotice('Friend request sent from invite link');
          window.setTimeout(() => setRingSentNotice(null), 3500);
        }
      } else {
        const res = await handleJoinChannel(pendingInvite.code);
        if (!res.ok) {
          setInvitePromptError(res.error || 'Could not join this channel.');
          return;
        }
        const code = pendingInvite.code;
        dismissPendingInvite();
        if (res.pending) {
          setMobilePane('inbox');
          setRingSentNotice(`Join request sent to #${code}. An admin must approve it.`);
          window.setTimeout(() => setRingSentNotice(null), 4000);
        } else {
          setChannelCode(res.channelCode || code);
          setTargetType('channel');
          setTargetUserId('');
          setMobilePane('thread');
        }
      }
    } finally {
      setInviteBusy(false);
    }
  };

  const toggleArmSpeaker = async () => {
    if (audioArmed) {
      voiceEngine.disableBackgroundSession();
      setAudioArmed(false);
      return;
    }
    const ok = await voiceEngine.enableBackgroundSession(
      `@${currentUserId}`,
      lockStandbyRef.current
    );
    setAudioArmed(ok);
    if (ok) {
      await voiceEngine.playCue('rx-start');
    }
  };

  const toggleLockStandby = async () => {
    if (!authUser) return;
    const next = !lockStandby;
    setLockStandby(next);
    if (next) {
      const ok = await voiceEngine.enableBackgroundSession(`@${authUser.userId}`, true);
      setAudioArmed(ok);
      if (!ok) {
        setLockStandby(false);
      }
    } else if (audioArmedRef.current) {
      await voiceEngine.enableBackgroundSession(`@${authUser.userId}`, false);
    }
  };

  const toggleWakeLock = async () => {
    setWakeLockError(null);
    if (isNativeCapacitor()) {
      const next = !wakeLockActive;
      try {
        const res = await VoiceBeamNative.setKeepScreenOn({ enabled: next });
        setWakeLockActive(Boolean(res?.active));
      } catch {
        setWakeLockError('Could not update Keep Screen Awake on this device.');
      }
      return;
    }

    if (wakeLockActive && wakeLockRef.current) {
      try {
        await wakeLockRef.current.release();
      } catch {
        // ignore
      }
      wakeLockRef.current = null;
      setWakeLockActive(false);
      return;
    }

    const nav = navigator as unknown as {
      wakeLock?: {
        request: (
          type: 'screen'
        ) => Promise<{
          release: () => Promise<void>;
          addEventListener: (ev: string, fn: () => void) => void;
        }>;
      };
    };
    if (!nav.wakeLock) {
      setWakeLockError('Screen Wake Lock is not supported in this browser.');
      return;
    }

    try {
      const sentinel = await nav.wakeLock.request('screen');
      sentinel.addEventListener('release', () => {
        setWakeLockActive(false);
        wakeLockRef.current = null;
      });
      wakeLockRef.current = sentinel;
      setWakeLockActive(true);
    } catch {
      setWakeLockActive(false);
      setWakeLockError('Browser blocked Screen Wake Lock. Keep tab focused and try again.');
    }
  };

  const stopWarmMic = () => {
    if (!warmMicRef.current) return;
    window.clearTimeout(warmMicRef.current.timer);
    warmMicRef.current.stream.getTracks().forEach((t) => t.stop());
    void warmMicRef.current.ctx.close().catch(() => {});
    warmMicRef.current = null;
  };

  const cleanupRecordingGraph = (keepWarm = false) => {
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current = null;
    }
    const stream = mediaStreamRef.current;
    const ctx = recordCtxRef.current;
    mediaStreamRef.current = null;
    recordCtxRef.current = null;
    if (
      keepWarm &&
      stream &&
      ctx &&
      stream.getTracks().some((t) => t.readyState === 'live')
    ) {
      stopWarmMic();
      const timer = window.setTimeout(stopWarmMic, 30000);
      warmMicRef.current = { stream, ctx, timer };
      return;
    }
    if (ctx) void ctx.close().catch(() => {});
    if (stream) stream.getTracks().forEach((t) => t.stop());
  };

  const isTargetAuthorized = (): boolean => {
    if (targetTypeRef.current === 'direct') {
      return Boolean(
        targetUserIdRef.current &&
          friendsRef.current.some((f) => f.userId === targetUserIdRef.current)
      );
    }
    return Boolean(
      channelCodeRef.current &&
        channelsRef.current.some((c) => c.code === channelCodeRef.current)
    );
  };

  const startRecording = async () => {
    if (isRecordingRef.current || recordingIntentRef.current || !authUser) return;
    setMicError(null);

    if (!isTargetAuthorized()) {
      setMobilePane('inbox');
      setMicError(
        targetTypeRef.current === 'direct'
          ? 'Find an exact username and get your friend request accepted first.'
          : 'Create or join a private channel by exact name first.'
      );
      return;
    }
    if (targetTypeRef.current === 'channel') {
      const ch = channelsRef.current.find((c) => c.code === channelCodeRef.current);
      if (ch && ch.canSpeak === false) {
        setMicError('Listen-only channel — only admins can speak here.');
        return;
      }
    }
    // Direct Mic is live-only and cannot be queued. Offline, say so
    // clearly and point to the queueable modes instead of failing silent.
    if (
      txModeRef.current === 'live' &&
      ((typeof navigator !== 'undefined' && !navigator.onLine) ||
        wsRef.current?.readyState !== WebSocket.OPEN)
    ) {
      setMicError('Direct Mic needs live connection. Use Hold Speak or Voice Rec — it will queue and send when net returns.');
      return;
    }

    recordingIntentRef.current = true;
    stoppingRef.current = false;

    // Arm the receiver immediately at press, before the mic opens:
    // ptt:start goes out first so the other phone is already listening
    // when the first chunk lands (press-to-first-sound).
    const isStreamingMode = txModeRef.current === 'ptt' || txModeRef.current === 'live';
    liveSessionIdRef.current = isStreamingMode
      ? typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `live-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
      : '';
    if (isStreamingMode && wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'ptt:start',
          mode: txModeRef.current === 'ptt' ? 'ptt' : 'live',
          liveSessionId: liveSessionIdRef.current,
          targetType: targetTypeRef.current,
          targetUserId: targetUserIdRef.current,
          channelCode: channelCodeRef.current,
        })
      );
    }

    try {
      if (!audioArmedRef.current) {
        const armed = await voiceEngine.enableBackgroundSession(
          `@${authUser.userId}`,
          lockStandbyRef.current
        );
        if (armed) setAudioArmed(true);
      }
      if (!recordingIntentRef.current) return;

      // Reuse the warm mic (30s window) when available — this is what
      // makes Hold Speak start instantly instead of cutting syllables.
      let stream: MediaStream;
      let ctx: AudioContext;
      const warm = warmMicRef.current;
      if (warm && warm.stream.getTracks().some((t) => t.readyState === 'live')) {
        window.clearTimeout(warm.timer);
        warmMicRef.current = null;
        stream = warm.stream;
        ctx = warm.ctx;
        if (ctx.state === 'suspended') await ctx.resume();
      } else {
        stopWarmMic();
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            // Browser AGC OFF: CaptureProcessor runs its own slow AGC.
            // Stacked AGCs pumped and squashed the voice.
            autoGainControl: false,
          },
        });
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        ctx = new AudioCtx({ latencyHint: 'interactive' });
      }
      if (!recordingIntentRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        void ctx.close().catch(() => {});
        return;
      }
      mediaStreamRef.current = stream;
      recordCtxRef.current = ctx;

      const source = ctx.createMediaStreamSource(stream);
      const capture = new CaptureProcessor(ctx.sampleRate);

      pcmChunksRef.current = [];
      liveBatchRef.current = [];
      liveSeqRef.current = 0;
      recordStartRef.current = Date.now();
      isRecordingRef.current = true;

      setIsRecording(true);
      setRecordingMs(0);
      setMicLevel(0.1);
      if (isStreamingMode) void voiceEngine.playCue('tx-start');

      const handleInput = (input: Float32Array) => {
        if (!isRecordingRef.current) return;

        const now = performance.now();
        if (now - lastMicUiRef.current >= 90) {
          lastMicUiRef.current = now;
          let peak = 0;
          for (let i = 0; i < input.length; i += 8) {
            const abs = Math.abs(input[i]);
            if (abs > peak) peak = abs;
          }
          setMicLevel(Math.min(1, peak * 2.2));
        }

        const downsampled = capture.process(input, sentGainRef.current);

        pcmChunksRef.current.push(downsampled);
        if (txModeRef.current === 'live' && pcmChunksRef.current.length > 1400) {
          pcmChunksRef.current.shift();
        }

        if (txModeRef.current === 'ptt' || txModeRef.current === 'live') {
          liveBatchRef.current.push(downsampled);
          let batchSamples = 0;
          for (const b of liveBatchRef.current) batchSamples += b.length;

          // 320 samples = 20ms live chunks, binary WS frame (no
          // base64/JSON): lower packetization latency, ~30% fewer
          // bytes than the old 30ms base64 JSON chunks.
          if (batchSamples >= 320 && wsRef.current?.readyState === WebSocket.OPEN) {
            const merged = new Int16Array(batchSamples);
            let offset = 0;
            for (const b of liveBatchRef.current) {
              merged.set(b, offset);
              offset += b.length;
            }
            liveBatchRef.current = [];
            liveSeqRef.current++;
            wsRef.current.send(encodeLiveChunkFrame(merged));
          }
        }
      };

      // Capture on the audio thread via AudioWorklet (ScriptProcessor
      // ran on the main thread — UI jank punched gaps into voice).
      // Fallback to ScriptProcessor where worklets are unavailable.
      let wired = false;
      try {
        const ctxAny = ctx as AudioContext & { __vbWorklet?: boolean };
        if (ctx.audioWorklet && !ctxAny.__vbWorklet) {
          const blob = new Blob([CAPTURE_WORKLET_SOURCE], { type: 'application/javascript' });
          const url = URL.createObjectURL(blob);
          try {
            await ctx.audioWorklet.addModule(url);
          } finally {
            URL.revokeObjectURL(url);
          }
          ctxAny.__vbWorklet = true;
        }
        if (ctx.audioWorklet) {
          const node = new AudioWorkletNode(ctx, 'voicebeam-capture');
          node.port.onmessage = (ev: MessageEvent<Float32Array>) => handleInput(ev.data);
          source.connect(node);
          processorRef.current = node;
          wired = true;
        }
      } catch {
        wired = false;
      }
      if (!wired) {
        const processor = ctx.createScriptProcessor(1024, 1, 1);
        processor.onaudioprocess = (ev) =>
          handleInput(ev.inputBuffer.getChannelData(0).slice());
        source.connect(processor);
        const muteGain = ctx.createGain();
        muteGain.gain.value = 0;
        processor.connect(muteGain);
        muteGain.connect(ctx.destination);
        processorRef.current = processor;
      }

      recordTimerRef.current = window.setInterval(() => {
        const elapsed = Date.now() - recordStartRef.current;
        setRecordingMs(elapsed);
        if (txModeRef.current !== 'live' && elapsed >= 30000) {
          void stopAndSendRecording();
        }
      }, 100);
    } catch {
      recordingIntentRef.current = false;
      if (isStreamingMode && wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'ptt:stop',
            liveSessionId: liveSessionIdRef.current,
            targetType: targetTypeRef.current,
            targetUserId: targetUserIdRef.current,
            channelCode: channelCodeRef.current,
          })
        );
      }
      cleanupRecordingGraph();
      isRecordingRef.current = false;
      setIsRecording(false);
      setMicLevel(0);
      setMicError('Microphone permission is required to speak live.');
    }
  };

  const stopAndSendRecording = async (cancel = false) => {
    recordingIntentRef.current = false;
    if (!isRecordingRef.current || stoppingRef.current) return;
    stoppingRef.current = true;
    // Release tail (Hold Speak): keep capturing 120ms after release so
    // the last syllable is not clipped off mid-word.
    if (!cancel && txModeRef.current === 'ptt') {
      await new Promise((r) => window.setTimeout(r, 120));
    }
    isRecordingRef.current = false;

    const elapsedMs = Date.now() - recordStartRef.current;
    const capturedChunks = [...pcmChunksRef.current];
    const modeAtStop = txModeRef.current;
    const routeType = targetTypeRef.current;
    const routeTargetId = targetUserIdRef.current;
    const routeChannel = channelCodeRef.current;

    if (modeAtStop === 'ptt' || modeAtStop === 'live') {
      if (liveBatchRef.current.length > 0 && wsRef.current?.readyState === WebSocket.OPEN) {
        let batchSamples = 0;
        for (const b of liveBatchRef.current) batchSamples += b.length;
        const merged = new Int16Array(batchSamples);
        let offset = 0;
        for (const b of liveBatchRef.current) {
          merged.set(b, offset);
          offset += b.length;
        }
        liveSeqRef.current++;
        wsRef.current.send(encodeLiveChunkFrame(merged));
      }
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'ptt:stop',
            liveSessionId: liveSessionIdRef.current,
            targetType: routeType,
            targetUserId: routeTargetId,
            channelCode: routeChannel,
          })
        );
      }
      void voiceEngine.playCue('tx-end');
    }

    // Keep the mic warm 30s for an instant next press (not on cancel).
    cleanupRecordingGraph(!cancel);
    setIsRecording(false);
    setMicLevel(0);
    setRecordingMs(0);

    if (cancel || elapsedMs < 350 || capturedChunks.length === 0) {
      if (!cancel && elapsedMs < 350 && modeAtStop === 'ptt') {
        setMicError('Hold a little longer to speak live.');
        window.setTimeout(() => setMicError(null), 1800);
      }
      return;
    }

    // Loudness-normalize + trim dead air so every clip arrives at the
    // same perceived level and starts speaking immediately.
    const normalizedChunks = normalizeClipChunks(capturedChunks);
    const audioBase64 = encodeAdpcmWavBase64(normalizedChunks, 16000);
    const waveform = computeWaveformBars(normalizedChunks, 28);
    const msgId =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    const voicePayload = {
      id: msgId,
      channelCode: routeChannel,
      targetType: routeType,
      targetUserId: routeTargetId,
      durationMs: elapsedMs,
      audioBase64,
      kind: modeAtStop === 'note' ? 'voice' : 'live-archive',
      liveSessionId: modeAtStop === 'note' ? undefined : liveSessionIdRef.current || undefined,
      waveform,
    };
    const queueThisVoice = async () => {
      const queued = await enqueueSend({
        id: msgId,
        kind: 'voice',
        payload: voicePayload,
        targetLabel: routeType === 'direct' && routeTargetId ? `@${routeTargetId}` : `#${routeChannel}`,
        targetType: routeType,
        targetUserId: routeType === 'direct' ? routeTargetId : undefined,
        channelCode: routeType === 'channel' ? routeChannel : undefined,
        durationMs: elapsedMs,
      });
      if (queued) {
        setRingSentNotice('No connection — voice saved, will send automatically when net returns.');
        window.setTimeout(() => setRingSentNotice(null), 4000);
      } else {
        setMicError('Could not deliver voice clip. Check your internet connection.');
      }
    };
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      await queueThisVoice();
      return;
    }
    setIsUploading(true);
    try {
      const res = await apiFetchRetry('/api/voice/send', {
        method: 'POST',
        body: JSON.stringify(voicePayload),
      });
      if (res.status === 401) {
        setAuthUser(null);
        return;
      }
      const data = (await res.json().catch(() => ({}))) as {
        message?: VoiceMessage;
        pushSent?: number;
        fcmSent?: number;
        error?: string;
      };
      if (!res.ok) {
        if (res.status >= 500 || res.status === 429) {
          await queueThisVoice();
          return;
        }
        setMicError(data.error || 'Voice could not be sent.');
        return;
      }
      setLastFcmSend({
        fcmSent: Number(data.fcmSent ?? 0),
        pushSent: Number(data.pushSent ?? 0),
        targetLabel: routeType === 'direct' && routeTargetId ? `@${routeTargetId}` : `#${routeChannel}`,
        kind: 'voice',
        at: Date.now(),
      });
      if (data.message && !autoClearRef.current) {
        setMessages((prev) => {
          if (prev.some((m) => m.id === data.message!.id)) return prev;
          return [...prev, data.message!].slice(-50);
        });
      }
    } catch {
      await queueThisVoice();
    } finally {
      setIsUploading(false);
    }
  };

  useEffect(() => {
    if (!authUser) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        setSettingsOpen(false);
        setUpdateAvailable(false);
        return;
      }
      if (e.code !== 'Space' || e.repeat) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (settingsOpen) return;
      if (txModeRef.current !== 'ptt') return;
      e.preventDefault();
      void startRecording();
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      if (txModeRef.current !== 'ptt') return;
      if (isRecordingRef.current || recordingIntentRef.current) {
        e.preventDefault();
        void stopAndSendRecording();
      }
    };

    const onWindowBlur = () => {
      if (txModeRef.current === 'ptt' && (isRecordingRef.current || recordingIntentRef.current)) {
        void stopAndSendRecording();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [authUser, settingsOpen]);

  const handleUpdateProfile = async (
    nextDisplayName: string,
    bio?: string,
    avatarColor?: string
  ) => {
    try {
      const res = await apiFetch('/api/auth/profile', {
        method: 'POST',
        body: JSON.stringify({
          displayName: nextDisplayName,
          channelCode,
          bio,
          avatarColor,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { user?: AuthUser };
        if (data.user) {
          setAuthUser(data.user);
        }
      }
    } catch {
      // ignore if offline
    }
  };

  const handleDeleteAccount = async (
    password: string
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await apiFetch('/api/auth/delete-account', {
        method: 'POST',
        body: JSON.stringify({ password }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) return { ok: false, error: data.error || 'Could not delete account.' };
    } catch {
      return { ok: false, error: 'Network error. Check connection and try again.' };
    }
    // Account is gone server-side: clear local state like a logout.
    voiceEngine.disableBackgroundSession();
    setAudioArmed(false);
    void unregisterNativePushToken().catch(() => {});
    try {
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith('voicebeam')) localStorage.removeItem(key);
      }
    } catch { /* storage unavailable */ }
    urlParamsHandledRef.current = false;
    setSettingsOpen(false);
    setAuthUser(null);
    setMessages([]);
    setFriends([]);
    setIncomingRequests([]);
    setOutgoingRequests([]);
    setChannels([]);
    setChannelCode('');
    setTargetUserId('');
    setMobilePane('inbox');
    return { ok: true };
  };

  const handleLogout = async () => {
    if (isRecordingRef.current) {
      await stopAndSendRecording(true);
    }
    voiceEngine.disableBackgroundSession();
    setAudioArmed(false);
    await unregisterNativePushToken();
    try {
      await apiFetch('/api/auth/logout', { method: 'POST', body: '{}' });
    } catch {
      // ignore
    }
    urlParamsHandledRef.current = false;
    setAuthUser(null);
    setMessages([]);
    setFriends([]);
    setIncomingRequests([]);
    setOutgoingRequests([]);
    setChannels([]);
    setChannelCode('');
    setTargetUserId('');
    setMobilePane('inbox');
  };

  const handleLookupUser = useCallback(
    async (uid: string): Promise<{ user?: UserLookupResult; error?: string }> => {
      try {
        const res = await apiFetch(`/api/users/lookup?id=${encodeURIComponent(uid)}`);
        const data = (await res.json()) as { user?: UserLookupResult; error?: string };
        if (!res.ok || !data.user) {
          return { error: data.error || `No account exists with exact username @${uid}.` };
        }
        return { user: data.user };
      } catch {
        return { error: 'Network error while searching username.' };
      }
    },
    []
  );

  const applyFriendsPayload = (data: {
    friends?: UserDirectoryEntry[];
    incoming?: FriendRequestEntry[];
    outgoing?: FriendRequestEntry[];
  }) => {
    if (Array.isArray(data.friends)) setFriends(data.friends);
    if (Array.isArray(data.incoming)) setIncomingRequests(data.incoming);
    if (Array.isArray(data.outgoing)) setOutgoingRequests(data.outgoing);
  };

  const handleSendFriendRequest = async (
    uid: string
  ): Promise<{ ok: boolean; status?: string; error?: string }> => {
    try {
      const res = await apiFetch('/api/friends/request', {
        method: 'POST',
        body: JSON.stringify({ userId: uid }),
      });
      const data = (await res.json()) as {
        status?: string;
        friends?: UserDirectoryEntry[];
        incoming?: FriendRequestEntry[];
        outgoing?: FriendRequestEntry[];
        error?: string;
      };
      if (!res.ok) {
        return { ok: false, error: data.error || 'Could not send friend request.' };
      }
      applyFriendsPayload(data);
      return { ok: true, status: data.status };
    } catch {
      return { ok: false, error: 'Network error while sending friend request.' };
    }
  };

  const handleAcceptFriendRequest = async (
    uid: string
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await apiFetch('/api/friends/accept', {
        method: 'POST',
        body: JSON.stringify({ userId: uid }),
      });
      const data = (await res.json()) as {
        friends?: UserDirectoryEntry[];
        incoming?: FriendRequestEntry[];
        outgoing?: FriendRequestEntry[];
        error?: string;
      };
      if (!res.ok) {
        return { ok: false, error: data.error || 'Could not accept friend request.' };
      }
      applyFriendsPayload(data);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error while accepting friend request.' };
    }
  };

  const handleSendTestVoiceClip = async () => {
    if (!authUser || isUploading) return;
    setMicError(null);

    if (!isTargetAuthorized()) {
      setMobilePane('inbox');
      setMicError(
        targetTypeRef.current === 'direct'
          ? 'Find an exact username and get your friend request accepted first.'
          : 'Create or join a private channel by exact name first.'
      );
      return;
    }

    if (!audioArmedRef.current) {
      const armed = await voiceEngine.enableBackgroundSession(`@${authUser.userId}`, lockStandbyRef.current);
      if (armed) setAudioArmed(true);
    }

    setIsUploading(true);
    try {
      void voiceEngine.playCue('tx-end');
      const audioBase64 = createTestVoiceWavBase64(16000);
      const waveform = [0.3, 0.7, 0.9, 0.8, 0.6, 0.9, 0.7, 0.5, 0.8, 0.9, 0.6, 0.4];
      const msgId = crypto.randomUUID ? crypto.randomUUID() : `msg-${Date.now()}`;

      const res = await apiFetchRetry('/api/voice/send', {
        method: 'POST',
        body: JSON.stringify({
          id: msgId,
          channelCode,
          targetType,
          targetUserId: targetType === 'direct' ? targetUserId : undefined,
          durationMs: 1200,
          audioBase64,
          kind: 'voice',
          waveform,
        }),
      });

      if (res.status === 401) {
        setAuthUser(null);
        return;
      }
      const data = (await res.json().catch(() => ({}))) as {
        message?: VoiceMessage;
        pushSent?: number;
        fcmSent?: number;
        error?: string;
      };
      if (!res.ok) {
        setMicError(data.error || 'Test voice could not be sent.');
        return;
      }
      setLastFcmSend({
        fcmSent: Number(data.fcmSent ?? 0),
        pushSent: Number(data.pushSent ?? 0),
        targetLabel: targetType === 'direct' ? `@${targetUserId}` : `#${channelCode}`,
        kind: 'voice',
        at: Date.now(),
      });
      if (data.message && !autoClearRef.current) {
        setMessages((prev) => {
          if (prev.some((m) => m.id === data.message!.id)) return prev;
          return [...prev, data.message!].slice(-50);
        });
      }
      setRingSentNotice('Sent test voice clip successfully!');
      window.setTimeout(() => setRingSentNotice(null), 3000);
    } catch {
      setMicError('Could not deliver test voice clip.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleDeclineFriendRequest = async (uid: string) => {
    try {
      const res = await apiFetch('/api/friends/decline', {
        method: 'POST',
        body: JSON.stringify({ userId: uid }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          friends?: UserDirectoryEntry[];
          incoming?: FriendRequestEntry[];
          outgoing?: FriendRequestEntry[];
        };
        applyFriendsPayload(data);
      }
    } catch {
      // ignore
    }
  };

  const handleRemoveFriend = async (uid: string) => {
    try {
      const res = await apiFetch(`/api/friends/${encodeURIComponent(uid)}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        const data = (await res.json()) as {
          friends?: UserDirectoryEntry[];
          incoming?: FriendRequestEntry[];
          outgoing?: FriendRequestEntry[];
        };
        applyFriendsPayload(data);
        if (targetType === 'direct' && targetUserId === uid) {
          setTargetUserId('');
          setMobilePane('inbox');
        }
      }
    } catch {
      // ignore
    }
  };

  const handleMuteFriend = async (
    uid: string,
    hours: number
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await apiFetch('/api/friends/mute', {
        method: 'POST',
        body: JSON.stringify({ userId: uid, hours }),
      });
      const data = (await res.json()) as {
        friends?: UserDirectoryEntry[];
        incoming?: FriendRequestEntry[];
        outgoing?: FriendRequestEntry[];
        error?: string;
      };
      if (!res.ok) return { ok: false, error: data.error || 'Could not mute.' };
      applyFriendsPayload(data);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error while muting.' };
    }
  };

  const handleUnmuteFriend = async (
    uid: string
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await apiFetch('/api/friends/unmute', {
        method: 'POST',
        body: JSON.stringify({ userId: uid }),
      });
      const data = (await res.json()) as {
        friends?: UserDirectoryEntry[];
        incoming?: FriendRequestEntry[];
        outgoing?: FriendRequestEntry[];
        error?: string;
      };
      if (!res.ok) return { ok: false, error: data.error || 'Could not unmute.' };
      applyFriendsPayload(data);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error while unmuting.' };
    }
  };

  const handleBlockUser = async (
    uid: string
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await apiFetch('/api/users/block', {
        method: 'POST',
        body: JSON.stringify({ userId: uid }),
      });
      const data = (await res.json()) as {
        friends?: UserDirectoryEntry[];
        incoming?: FriendRequestEntry[];
        outgoing?: FriendRequestEntry[];
        error?: string;
      };
      if (!res.ok) return { ok: false, error: data.error || 'Could not block.' };
      applyFriendsPayload(data);
      setMessages((prev) => prev.filter((m) => m.senderId !== uid));
      if (targetTypeRef.current === 'direct' && targetUserIdRef.current === uid) {
        setTargetUserId('');
        setMobilePane('inbox');
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error while blocking.' };
    }
  };

  const handleReportUser = async (
    uid: string,
    reason: string
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await apiFetch('/api/users/report', {
        method: 'POST',
        body: JSON.stringify({ userId: uid, reason }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) return { ok: false, error: data.error || 'Could not report.' };
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error while reporting.' };
    }
  };

  const handlePanic = async (): Promise<{ ok: boolean; error?: string }> => {
    const panicClientId =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `panic-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const queuePanic = async () => {
      await enqueueSend({
        id: panicClientId,
        kind: 'panic',
        payload: { id: panicClientId },
        targetLabel: 'Emergency contacts',
        targetType: 'direct',
      });
      setRingSentNotice('No connection — emergency alert queued, will send first when net returns.');
      window.setTimeout(() => setRingSentNotice(null), 5000);
      return { ok: true };
    };
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return queuePanic();
    }
    try {
      const res = await apiFetch('/api/voice/panic', {
        method: 'POST',
        body: JSON.stringify({ id: panicClientId }),
      });
      const data = (await res.json()) as {
        recipients?: number;
        onlineDelivered?: number;
        pushSent?: number;
        fcmSent?: number;
        error?: string;
        code?: string;
      };
      if (!res.ok) {
        if (res.status >= 500) return queuePanic();
        if (data.code === 'no_emergency_contacts') setSettingsOpen(true);
        setMicError(data.error || 'Emergency alert could not be sent.');
        return { ok: false, error: data.error };
      }
      setRingSentNotice(
        `Emergency alert sent to ${data.recipients ?? 0} emergency contact${data.recipients === 1 ? '' : 's'}`
      );
      window.setTimeout(() => setRingSentNotice(null), 4000);
      return { ok: true };
    } catch {
      return queuePanic();
    }
  };

  const handleToggleEmergencyEnabled = async (enabled: boolean) => {
    setEmergencyEnabled(enabled);
    try {
      const res = await apiFetch('/api/settings/emergency-button', {
        method: 'POST',
        body: JSON.stringify({ enabled }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        emergencyEnabled?: boolean;
      };
      if (res.ok && typeof data.emergencyEnabled === 'boolean') {
        setEmergencyEnabled(data.emergencyEnabled);
      }
    } catch {
      // Keep optimistic state; next session:init re-syncs from server.
    }
  };

  const handleSaveEmergencyContacts = async (
    contactIds: string[]
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await apiFetch('/api/settings/emergency-contacts', {
        method: 'POST',
        body: JSON.stringify({ contactIds: contactIds.slice(0, 5) }),
      });
      const data = (await res.json()) as {
        emergencyContacts?: string[];
        error?: string;
      };
      if (!res.ok) return { ok: false, error: data.error || 'Could not save.' };
      if (Array.isArray(data.emergencyContacts)) {
        setEmergencyContacts(data.emergencyContacts);
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error while saving.' };
    }
  };

  const handleQuietHoursChange = async (next: QuietHoursSettings) => {
    const withTz = { ...next, tzOffsetMin: -new Date().getTimezoneOffset() };
    setQuietHours(withTz);
    try {
      const res = await apiFetch('/api/settings/quiet-hours', {
        method: 'POST',
        body: JSON.stringify(withTz),
      });
      if (res.ok) {
        const data = (await res.json()) as { quietHours?: QuietHoursSettings };
        if (data.quietHours) setQuietHours(data.quietHours);
      }
    } catch {
      // local state stays; server copy updates on next change
    }
  };

  const handleToggleBusyMode = async (enabled: boolean) => {
    setBusyMode(enabled);
    try {
      const res = await apiFetch('/api/settings/busy-mode', {
        method: 'POST',
        body: JSON.stringify({ enabled }),
      });
      if (res.ok) {
        const data = (await res.json()) as { busyMode?: boolean };
        if (typeof data.busyMode === 'boolean') setBusyMode(data.busyMode);
      }
    } catch {
      // local state stays; server copy updates on next toggle
    }
  };

  const handleCreateChannel = async (
    code: string
  ): Promise<{ ok: boolean; channelCode?: string; error?: string }> => {
    try {
      const res = await apiFetch('/api/channels/create', {
        method: 'POST',
        body: JSON.stringify({ code }),
      });
      const data = (await res.json()) as {
        channelCode?: string;
        channels?: ChannelSummary[];
        myInvites?: ChannelInvite[];
        error?: string;
      };
      if (!res.ok || !data.channelCode) {
        return { ok: false, error: data.error || 'Could not create channel.' };
      }
      if (Array.isArray(data.channels)) setChannels(data.channels);
      if (Array.isArray(data.myInvites)) setMyChannelInvites(data.myInvites);
      setChannelCode(data.channelCode);
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'join', channelCode: data.channelCode }));
      }
      return { ok: true, channelCode: data.channelCode };
    } catch {
      return { ok: false, error: 'Network error while creating channel.' };
    }
  };

  const handleJoinChannel = async (
    code: string
  ): Promise<{ ok: boolean; channelCode?: string; pending?: boolean; error?: string }> => {
    try {
      const res = await apiFetch('/api/channels/join', {
        method: 'POST',
        body: JSON.stringify({ code }),
      });
      const data = (await res.json()) as {
        channelCode?: string;
        pending?: boolean;
        channels?: ChannelSummary[];
        myInvites?: ChannelInvite[];
        error?: string;
      };
      if (!res.ok) {
        return { ok: false, error: data.error || 'No channel exists with that exact name.' };
      }
      if (Array.isArray(data.channels)) setChannels(data.channels);
      if (Array.isArray(data.myInvites)) setMyChannelInvites(data.myInvites);
      if (data.pending) {
        return { ok: true, pending: true };
      }
      if (!data.channelCode) {
        return { ok: false, error: data.error || 'No channel exists with that exact name.' };
      }
      setChannelCode(data.channelCode);
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'join', channelCode: data.channelCode }));
      }
      return { ok: true, channelCode: data.channelCode };
    } catch {
      return { ok: false, error: 'Network error while joining channel.' };
    }
  };

  const handleLeaveChannel = async (code: string) => {
    try {
      const res = await apiFetch('/api/channels/leave', {
        method: 'POST',
        body: JSON.stringify({ code }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          channelCode?: string;
          channels?: ChannelSummary[];
          myInvites?: ChannelInvite[];
        };
        if (Array.isArray(data.myInvites)) setMyChannelInvites(data.myInvites);
        const remaining = Array.isArray(data.channels) ? data.channels : [];
        const nextCode = typeof data.channelCode === 'string' ? data.channelCode : '';
        setChannels(remaining);
        setChannelCode(nextCode);
        setMessages((prev) =>
          prev.filter((m) => !(m.targetType === 'channel' && m.channelCode === code))
        );
        if (targetType === 'channel' && channelCode === code) {
          setTargetType('direct');
          setTargetUserId('');
          setMobilePane('inbox');
        }
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'join', channelCode: nextCode }));
        }
      }
    } catch {
      // ignore
    }
  };

  const applyChannelsState = (data: {
    channels?: ChannelSummary[];
    myInvites?: ChannelInvite[];
  }) => {
    if (Array.isArray(data.channels)) setChannels(data.channels);
    if (Array.isArray(data.myInvites)) setMyChannelInvites(data.myInvites);
  };

  const handleRefreshChannels = async () => {
    try {
      const res = await apiFetch('/api/channels');
      if (res.ok) {
        applyChannelsState(
          (await res.json()) as { channels?: ChannelSummary[]; myInvites?: ChannelInvite[] }
        );
      }
    } catch {
      // ignore
    }
  };

  const handleChannelAdminAction = async (
    action: 'kick' | 'role' | 'invite' | 'respond' | 'mode' | 'speakmode' | 'delete',
    payload: Record<string, string>
  ): Promise<{ ok: boolean; channelCode?: string; error?: string }> => {
    try {
      const res = await apiFetch(`/api/channels/${action}`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        channelCode?: string;
        channels?: ChannelSummary[];
        myInvites?: ChannelInvite[];
        error?: string;
      };
      if (!res.ok) {
        return { ok: false, error: data.error || 'Channel action failed.' };
      }
      applyChannelsState(data);
      // Accepting an invite / deleting the open channel changes the active room.
      if (
        (action === 'delete' || (action === 'respond' && payload.kind === 'invite')) &&
        typeof data.channelCode === 'string'
      ) {
        const nextCode = data.channelCode;
        setChannelCode(nextCode);
        if (nextCode) {
          setTargetType('channel');
          setTargetUserId('');
        } else if (targetType === 'channel') {
          setTargetType('direct');
          setTargetUserId('');
          setMobilePane('inbox');
        }
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'join', channelCode: nextCode }));
        }
      }
      return { ok: true, channelCode: data.channelCode };
    } catch {
      return { ok: false, error: 'Network error during channel action.' };
    }
  };

  const handleClearCurrentThread = async () => {
    try {
      if (targetType === 'direct' && targetUserId) {
        await apiFetch(`/api/messages?peer=${encodeURIComponent(targetUserId)}`, {
          method: 'DELETE',
        });
        setMessages((prev) =>
          prev.filter(
            (m) =>
              !(
                m.targetType === 'direct' &&
                ((m.senderId === currentUserId && m.targetUserId === targetUserId) ||
                  (m.senderId === targetUserId && m.targetUserId === currentUserId))
              )
          )
        );
      } else if (targetType === 'channel' && channelCode) {
        await apiFetch(`/api/messages?channel=${encodeURIComponent(channelCode)}`, {
          method: 'DELETE',
        });
        setMessages((prev) =>
          prev.filter((m) => !(m.targetType === 'channel' && m.channelCode === channelCode))
        );
      }
    } catch {
      // ignore
    }
  };

  const sendRingToTarget = async (
    overrideType?: VoiceTargetType,
    overrideUserId?: string
  ): Promise<{ ok: boolean; status?: string; error?: string }> => {
    if (!authUser || isUploading) {
      return { ok: false, error: 'Already sending another alert.' };
    }
    const effectiveType = overrideType ?? targetType;
    const effectiveUserId =
      effectiveType === 'direct' ? (overrideUserId ?? targetUserId) : '';
    const effectiveChannel = channelCode;

    const selectedCh = channelsRef.current.find((c) => c.code === effectiveChannel);
    const authorized =
      effectiveType === 'direct'
        ? Boolean(effectiveUserId && friendsRef.current.some((f) => f.userId === effectiveUserId))
        : Boolean(effectiveChannel && selectedCh && selectedCh.canSpeak !== false);

    setMicError(null);
    setRingSentNotice(null);

    if (!authorized) {
      setMobilePane('inbox');
      const errMsg =
        effectiveType === 'direct'
          ? 'Friend request must be accepted before ringing.'
          : selectedCh && selectedCh.canSpeak === false
            ? 'Listen-only channel — only admins can ring here.'
            : 'Create or join a private channel by exact name first.';
      setMicError(errMsg);
      return { ok: false, error: errMsg };
    }

    if (!audioArmedRef.current) {
      const armed = await voiceEngine.enableBackgroundSession(
        `@${authUser.userId}`,
        lockStandbyRef.current
      );
      if (armed) setAudioArmed(true);
    }

    const ringClientId =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `ring-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const ringPayload = {
      id: ringClientId,
      channelCode: effectiveChannel,
      targetType: effectiveType,
      targetUserId: effectiveType === 'direct' ? effectiveUserId : undefined,
      toneId: selectedRingTone,
    };
    const ringLabel = effectiveType === 'direct' ? `@${effectiveUserId}` : `#${effectiveChannel}`;
    const queueThisRing = async () => {
      await enqueueSend({
        id: ringClientId,
        kind: 'ring',
        payload: ringPayload,
        targetLabel: ringLabel,
        targetType: effectiveType,
        targetUserId: effectiveType === 'direct' ? effectiveUserId : undefined,
        channelCode: effectiveType === 'channel' ? effectiveChannel : undefined,
      });
      const statusLabel = `No connection — ring to ${ringLabel} queued, will send when net returns.`;
      setRingSentNotice(statusLabel);
      window.setTimeout(() => setRingSentNotice(null), 4000);
      return { ok: true, status: statusLabel };
    };
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      void voiceEngine.playCue('ring-out');
      return queueThisRing();
    }
    setIsUploading(true);
    try {
      void voiceEngine.playCue('ring-out');
      const res = await apiFetch('/api/voice/ping', {
        method: 'POST',
        body: JSON.stringify(ringPayload),
      });
      if (res.status === 401) {
        setAuthUser(null);
        return { ok: false, error: 'Session expired.' };
      }
      const data = (await res.json().catch(() => ({}))) as {
        id?: string;
        onlineDelivered?: number;
        pushSent?: number;
        fcmSent?: number;
        error?: string;
      };
      if (!res.ok) {
        if (res.status >= 500 || res.status === 429) return queueThisRing();
        const errMsg = data.error || 'Could not ring this target.';
        setMicError(errMsg);
        return { ok: false, error: errMsg };
      }
      const targetLabel =
        effectiveType === 'direct' ? `@${effectiveUserId}` : `#${effectiveChannel}`;
      const onlineCount = Number(data.onlineDelivered || 0);
      const pushCount = Number(data.pushSent || 0) + Number(data.fcmSent || 0);
      setLastFcmSend({
        fcmSent: Number(data.fcmSent ?? 0),
        pushSent: Number(data.pushSent ?? 0),
        targetLabel,
        kind: 'ring',
        at: Date.now(),
      });
      let statusLabel = `Rang ${targetLabel}`;
      if (onlineCount > 0 && pushCount > 0) {
        statusLabel = `Rang ${targetLabel} (speaker + push)`;
      } else if (onlineCount > 0) {
        statusLabel = `Rang ${targetLabel}'s live speaker`;
      } else if (pushCount > 0) {
        statusLabel = `Sent wake-up ring push to ${targetLabel}`;
      } else {
        statusLabel = `${targetLabel} is offline (no push enabled)`;
      }
      setRingSentNotice(statusLabel);
      if (data.id) {
        setActiveSentRing({
          id: data.id,
          targetLabel,
          targetType: effectiveType,
          targetUserId: effectiveType === 'direct' ? effectiveUserId : undefined,
          channelCode: effectiveChannel,
        });
        if (sentRingTimerRef.current) window.clearTimeout(sentRingTimerRef.current);
        sentRingTimerRef.current = window.setTimeout(() => {
          setActiveSentRing(null);
        }, 15000);
      }
      window.setTimeout(() => setRingSentNotice(null), 3500);
      return { ok: true, status: statusLabel };
    } catch {
      return queueThisRing();
    } finally {
      setIsUploading(false);
    }
  };

  const handleSendRing = async () => {
    await sendRingToTarget();
  };

  const handleCancelRing = async () => {
    const current = activeSentRing;
    if (!current) return;
    setActiveSentRing(null);
    if (sentRingTimerRef.current) {
      window.clearTimeout(sentRingTimerRef.current);
      sentRingTimerRef.current = null;
    }
    try {
      await apiFetch('/api/voice/cancel', {
        method: 'POST',
        body: JSON.stringify({
          msgId: current.id,
          targetType: current.targetType,
          targetUserId: current.targetUserId,
          channelCode: current.channelCode,
        }),
      });
      setRingSentNotice(`Stopped ring for ${current.targetLabel}`);
      window.setTimeout(() => setRingSentNotice(null), 2000);
    } catch {
      // ignore transient errors
    }
  };

  const handleQuickVoice = async (userId: string) => {
    if (!authUser || isUploading) return;
    if (!friendsRef.current.some((f) => f.userId === userId)) return;
    if (isRecordingRef.current) {
      await stopAndSendRecording(false);
    }
    targetTypeRef.current = 'direct';
    targetUserIdRef.current = userId;
    txModeRef.current = 'note';
    setTargetType('direct');
    setTargetUserId(userId);
    setTxMode('note');
    setMicError(null);
    setMobilePane('thread');
    await startRecording();
  };

  const handleQuickRing = async (
    userId: string
  ): Promise<{ ok: boolean; status?: string; stopped?: boolean; error?: string }> => {
    if (!authUser) return { ok: false, error: 'Sign in required.' };
    if (!friendsRef.current.some((f) => f.userId === userId)) {
      return { ok: false, error: 'Friend request must be accepted before ringing.' };
    }
    if (activeSentRing?.targetType === 'direct' && activeSentRing.targetUserId === userId) {
      await handleCancelRing();
      return { ok: true, stopped: true, status: `Stopped ring for @${userId}` };
    }
    if (isRecordingRef.current) {
      await stopAndSendRecording(false);
    }
    targetTypeRef.current = 'direct';
    targetUserIdRef.current = userId;
    txModeRef.current = 'ring';
    setTargetType('direct');
    setTargetUserId(userId);
    setTxMode('ring');
    setMicError(null);
    return await sendRingToTarget('direct', userId);
  };

  const handleQuickLive = async (userId: string) => {
    if (!authUser || isUploading) return;
    if (!friendsRef.current.some((f) => f.userId === userId)) return;
    if (isRecordingRef.current) {
      await stopAndSendRecording(false);
    }
    targetTypeRef.current = 'direct';
    targetUserIdRef.current = userId;
    txModeRef.current = 'live';
    setTargetType('direct');
    setTargetUserId(userId);
    setTxMode('live');
    setMicError(null);
    setMobilePane('thread');
    await startRecording();
  };

  const cycleReceivedVolume = () => {
    const next = receivedVolume < 60 ? 85 : receivedVolume < 95 ? 100 : 50;
    setReceivedVolume(next);
    voiceEngine.setReceivedVolume(next);
    void voiceEngine.playLoudTestTone();
  };

  if (authChecking) {
    return (
      <div className="min-h-dvh w-full flex flex-col items-center justify-center bg-zinc-50 dark:bg-zinc-950 acoustic-grill text-zinc-950 dark:text-zinc-100 gap-3 pt-safe pb-safe">
        <VoiceBeamMark className="w-9 h-9" />
        <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
          Checking account session...
        </p>
      </div>
    );
  }

  if (!authUser) {
    return (
      <AuthScreen
        theme={theme}
        onToggleTheme={toggleTheme}
        onAuthenticated={(user) => {
          setAuthUser(user);
        }}
      />
    );
  }

  if (forceWizardOpen || !wizardDoneForUser) {
    return (
      <React.Suspense
        fallback={
          <div className="flex min-h-dvh items-center justify-center bg-zinc-50 text-sm font-semibold text-zinc-500 dark:bg-zinc-950 dark:text-zinc-400">
            Loading setup…
          </div>
        }
      >
      <PermissionWizard
        userId={authUser.userId}
        onSubscribeWebPush={subscribePush}
        onComplete={() => {
          setWizardDoneForUser(true);
          setForceWizardOpen(false);
        }}
      />
      </React.Suspense>
    );
  }

  const activeFriends = friends.filter((u) => u.userId !== currentUserId);
  const selectedFriend = activeFriends.find((u) => u.userId === targetUserId);
  const selectedChannel = channels.find((c) => c.code === channelCode);
  const listenOnlyBlocked =
    targetType === 'channel' &&
    selectedChannel?.speakMode === 'listen_only' &&
    selectedChannel.canSpeak === false;
  const hasSelectedTarget =
    (targetType === 'direct' && Boolean(selectedFriend)) ||
    (targetType === 'channel' && Boolean(selectedChannel));

  const scopedMessages = messages.filter((m) => {
    if (targetType === 'direct') {
      if (!selectedFriend) return false;
      return (
        m.targetType === 'direct' &&
        ((m.senderId === currentUserId && m.targetUserId === selectedFriend.userId) ||
          (m.senderId === selectedFriend.userId && m.targetUserId === currentUserId))
      );
    }
    if (!selectedChannel) return false;
    return m.targetType === 'channel' && m.channelCode === selectedChannel.code;
  });

  const targetSummary =
    targetType === 'direct'
      ? selectedFriend
        ? `${selectedFriend.displayName} (@${selectedFriend.userId})`
        : 'Select an accepted friend'
      : selectedChannel
        ? `Channel #${selectedChannel.code}`
        : 'Join or create a channel';

  const formattedRecSec = (recordingMs / 1000).toFixed(1);

  return (
    <div className="h-dvh w-full flex flex-col bg-zinc-50 dark:bg-zinc-950 text-zinc-950 dark:text-zinc-100 overflow-hidden">
      <OfflineIndicator />

      <header className="shrink-0 pt-safe border-b border-zinc-200 dark:border-zinc-800/80 bg-white/95 dark:bg-zinc-950/95 backdrop-blur-md z-30">
        <div className="max-w-6xl mx-auto min-h-14 py-1.5 px-2.5 sm:px-6 flex items-center justify-between gap-1.5 sm:gap-2">
          <a
            href={channelCode ? `/?channel=${encodeURIComponent(channelCode)}` : '/'}
            className="font-display text-base sm:text-lg font-extrabold tracking-tight text-zinc-950 dark:text-zinc-100 whitespace-nowrap shrink-0 flex items-center gap-1.5 sm:gap-2 active:opacity-80 transition-opacity"
          >
            <VoiceBeamMark className="w-6 h-6 shrink-0" />
            <span>VoiceBeam</span>
            {queuedSends.length > 0 && (
              <span
                title="Waiting for connection — will send automatically"
                className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-500/40 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300"
              >
                <Clock className="w-3 h-3" />
                {queuedSends.length} waiting
              </span>
            )}
          </a>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <PWAInstallButton />

            {!isNativeCapacitor() && (
              <a
                href="https://github.com/hossainabirdev/VoiceBeam/releases/latest/download/VoiceBeam.apk"
                target="_blank"
                rel="noreferrer"
                aria-label="Download Android APK"
                title="Download Android APK"
                className="min-h-[38px] min-w-[38px] sm:min-h-[42px] flex items-center justify-center gap-1.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-100/80 dark:bg-zinc-900 px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-800 active:scale-[0.95] transition-all whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-orange-500 shrink-0" />
                <span className="hidden sm:inline">Download Android APK</span>
              </a>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="min-h-[38px] min-w-[38px] sm:min-h-[42px] sm:min-w-[42px] flex items-center justify-center rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-100/80 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800 active:scale-[0.95] transition-all cursor-pointer shrink-0"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Open Settings"
              className="min-h-[38px] min-w-[38px] sm:min-h-[42px] flex items-center justify-center gap-1.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-100/80 dark:bg-zinc-900 px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-800 active:scale-[0.95] transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              <User className="w-3.5 h-3.5 text-orange-500 shrink-0 hidden sm:inline" />
              <span className="font-mono font-semibold text-orange-600 dark:text-orange-400 hidden min-[420px]:inline">
                @{currentUserId}
              </span>
              <Settings className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" />
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 min-h-0 max-w-6xl w-full mx-auto flex flex-col lg:grid lg:grid-cols-12 lg:gap-6 lg:px-6 lg:py-5 overflow-hidden">
        {/* Left Sidebar on Desktop / Mobile Inbox View */}
        <aside
          className={`${
            mobilePane === 'inbox' ? 'flex' : 'hidden lg:flex'
          } flex-1 lg:flex-none min-h-0 flex-col lg:col-span-5 lg:rounded-3xl lg:border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-zinc-900/60 overflow-hidden shadow-xs dark:shadow-none`}
        >
          <ContactInboxPanel
            currentUserId={currentUserId}
            channelCode={channelCode}
            friends={activeFriends}
            incomingRequests={incomingRequests}
            outgoingRequests={outgoingRequests}
            channels={channels}
            messages={messages}
            targetType={targetType}
            targetUserId={targetUserId}
            activeRingUserId={
              activeSentRing?.targetType === 'direct' ? activeSentRing.targetUserId : undefined
            }
            isUploading={isUploading}
            prefillLookupId={prefillLookupId}
            prefillChannelCode={prefillChannelCode}
            onSelectTarget={(t, targetId) => {
              if (
                isRecordingRef.current &&
                (t !== targetTypeRef.current ||
                  (t === 'direct'
                    ? targetId !== targetUserIdRef.current
                    : targetId !== channelCodeRef.current))
              ) {
                void stopAndSendRecording(false);
              }
              if (t === 'channel') {
                setChannelCode(targetId);
                setTargetType('channel');
                setTargetUserId('');
                if (wsRef.current?.readyState === WebSocket.OPEN) {
                  wsRef.current.send(JSON.stringify({ type: 'join', channelCode: targetId }));
                }
              } else {
                setTargetType('direct');
                setTargetUserId(targetId);
              }
              setMicError(null);
              setMobilePane('thread');
            }}
            onQuickVoice={(userId) => void handleQuickVoice(userId)}
            onQuickRing={handleQuickRing}
            onQuickLive={(userId) => void handleQuickLive(userId)}
            onLookupUser={handleLookupUser}
            onSendFriendRequest={handleSendFriendRequest}
            onAcceptFriendRequest={handleAcceptFriendRequest}
            onDeclineFriendRequest={handleDeclineFriendRequest}
            onRemoveFriend={handleRemoveFriend}
            onMuteFriend={handleMuteFriend}
            onUnmuteFriend={handleUnmuteFriend}
            onBlockUser={handleBlockUser}
            onReportUser={handleReportUser}
            onPanic={handlePanic}
            emergencyContactIds={emergencyContacts}
            emergencyEnabled={emergencyEnabled}
            onSetupEmergency={() => setSettingsOpen(true)}
            onCreateChannel={handleCreateChannel}
            onJoinChannel={handleJoinChannel}
            onLeaveChannel={handleLeaveChannel}
            myChannelInvites={myChannelInvites}
            onRefreshChannels={handleRefreshChannels}
            onChannelAdminAction={handleChannelAdminAction}
          />
        </aside>

        {/* Right Console on Desktop / Active Thread + Transceiver on Mobile */}
        <section
          className={`${
            mobilePane === 'thread' ? 'flex' : 'hidden lg:flex'
          } flex-1 min-h-0 flex-col lg:col-span-7 lg:rounded-3xl lg:border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-zinc-900/40 overflow-hidden shadow-xs dark:shadow-none`}
        >
          {/* Thread Header */}
          <div className="shrink-0 px-3 sm:px-5 py-2.5 sm:py-3 border-b border-zinc-200 dark:border-zinc-800/80 flex items-center justify-between gap-2 bg-white dark:bg-zinc-950/40">
            <div className="min-w-0 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setMobilePane('inbox')}
                aria-label="Back to friends & channels"
                className="lg:hidden min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 active:scale-[0.95] transition-all cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>

              <div className="min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  {targetType === 'channel' && selectedChannel && (
                    <Hash className="w-4 h-4 text-orange-500 shrink-0" />
                  )}
                  <h1 className="font-display text-sm sm:text-base font-bold text-zinc-950 dark:text-zinc-100 truncate">
                    {targetType === 'direct'
                      ? selectedFriend
                        ? selectedFriend.displayName
                        : 'Private Voice Inbox'
                      : selectedChannel
                        ? `Room ${selectedChannel.code}`
                        : 'Private Channels'}
                  </h1>
                  {targetType === 'direct' && selectedFriend && (
                    <span className="font-mono text-xs text-orange-600 dark:text-orange-400 shrink-0">
                      @{selectedFriend.userId}
                    </span>
                  )}
                  {targetType === 'channel' &&
                    selectedChannel?.speakMode === 'listen_only' && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-zinc-100 dark:bg-zinc-800 px-2 py-0.5 text-[10px] font-bold text-zinc-600 dark:text-zinc-300 shrink-0">
                        <Ear className="w-3 h-3" />
                        Listen-only
                      </span>
                    )}
                </div>
                <p className="text-[11px] leading-[15px] h-[15px] text-zinc-500 dark:text-zinc-400 truncate">
                  {displayWsStatus === 'connected'
                    ? targetType === 'direct' && selectedFriend
                      ? selectedFriend.isTalking
                        ? 'Speaking live now'
                        : selectedFriend.online
                          ? 'Online · Loud speaker relay ready'
                          : selectedFriend.hasPush
                            ? 'Offline · Push alerts ready'
                            : 'Offline'
                      : audioArmed
                        ? 'Loud speaker ready'
                        : 'Tap anywhere to arm speaker'
                    : displayWsStatus === 'connecting'
                      ? 'Connecting...'
                      : 'Reconnecting...'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {scopedMessages.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleClearCurrentThread()}
                  aria-label="Clear conversation clips"
                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-zinc-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 active:scale-[0.95] transition-all cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {/* Closed-App Push Wake-Up Opt-In Banner (Web/PWA only; APK uses native FCM) */}
          {!isNativeCapacitor() && pushSupported && !pushSubscribed && pushPermission !== 'denied' && !dismissedPushBanner && (
            <div className="shrink-0 mx-3 sm:mx-4 mt-3 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-100/90 dark:bg-zinc-900/80 px-3 sm:px-4 py-2.5 flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-lg bg-orange-500/15 border border-orange-500/30 flex items-center justify-center shrink-0">
                  <Bell className="w-3.5 h-3.5 text-orange-600 dark:text-orange-400" />
                </div>
                <p className="text-xs text-zinc-700 dark:text-zinc-300 truncate">
                  Web Push alerts wake your phone for incoming rings &amp; voice when closed.
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <ToggleSwitch
                  checked={false}
                  disabled={pushLoading}
                  onClick={() => void subscribePush()}
                  ariaLabel="Closed-app alerts off — tap to turn on"
                />
                <button
                  type="button"
                  onClick={() => setDismissedPushBanner(true)}
                  aria-label="Dismiss closed-app alerts prompt"
                  className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-200 dark:hover:bg-zinc-800 active:scale-[0.95] transition-all cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* New version banner (PWA update) */}
          {updateAvailable && (
            <div className="shrink-0 mx-4 mt-3 rounded-2xl border border-orange-500/50 bg-orange-50 dark:bg-orange-500/15 px-4 py-3 flex items-center justify-between gap-3" role="status">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-orange-950 dark:text-orange-100 truncate">
                  New VoiceBeam version available
                </p>
                <p className="text-xs text-orange-700 dark:text-orange-300/90">
                  Reload when you are ready — nothing is lost
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const fn = (window as unknown as { __vbUpdateSW?: () => Promise<void> }).__vbUpdateSW;
                    if (fn) void fn();
                    else window.location.reload();
                  }}
                  className="min-h-[36px] rounded-xl bg-orange-500 px-3.5 text-xs font-bold text-white hover:bg-orange-600 active:scale-[0.97] transition-all cursor-pointer"
                >
                  Reload
                </button>
                <button
                  type="button"
                  onClick={() => setUpdateAvailable(false)}
                  aria-label="Dismiss update notice"
                  className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-200 dark:hover:bg-zinc-800 active:scale-[0.95] transition-all cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Busy auto-reply banner */}
          {busyReply && (
            <div className="shrink-0 mx-4 mt-3 rounded-2xl border border-amber-500/50 bg-amber-50 dark:bg-amber-500/15 px-4 py-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-amber-950 dark:text-amber-100 truncate">
                  {busyReply.senderName} (@{busyReply.senderId}) is busy
                </p>
                <p className="text-xs text-amber-700 dark:text-amber-300/90">
                  Your voice is in their inbox — they will hear it later
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBusyReply(null)}
                aria-label="Dismiss busy reply"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-amber-700 dark:text-amber-200 hover:bg-amber-500/20 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Emergency Panic Banner — overrides mute + quiet hours */}
          {incomingPanic && (
            <div className="shrink-0 mx-4 mt-3 rounded-2xl border border-red-500/60 bg-red-50 dark:bg-red-500/15 px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-red-500/20 border border-red-500/40 flex items-center justify-center shrink-0">
                  <Siren className="w-4 h-4 text-red-600 dark:text-red-400" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-red-950 dark:text-red-100 truncate">
                    Emergency from {incomingPanic.senderName}
                    {incomingPanic.senderId ? ` (@${incomingPanic.senderId})` : ''}
                  </p>
                  <p className="text-xs text-red-700 dark:text-red-300/90">
                    They pressed the emergency button — check on them now
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {incomingPanic.senderId &&
                  friends.some((f) => f.userId === incomingPanic.senderId) && (
                    <button
                      type="button"
                      onClick={() => {
                        setTargetType('direct');
                        setTargetUserId(incomingPanic.senderId);
                        setMobilePane('thread');
                        setIncomingPanic(null);
                      }}
                      className="min-h-[40px] rounded-xl bg-red-600 px-3 text-xs font-bold text-white whitespace-nowrap cursor-pointer"
                    >
                      Open
                    </button>
                  )}
                <button
                  type="button"
                  onClick={() => setIncomingPanic(null)}
                  aria-label="Dismiss emergency alert"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-red-700 dark:text-red-200 hover:bg-red-500/20 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Live Incoming Speaker Banner */}
          {liveSpeaker && liveSpeaker.senderId !== currentUserId && (
            <div className="shrink-0 mx-4 mt-3 rounded-2xl border border-orange-500/50 bg-orange-50 dark:bg-orange-500/15 px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-orange-500/20 border border-orange-500/40 flex items-center justify-center shrink-0">
                  <Radio className="w-4 h-4 text-orange-600 dark:text-orange-400" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-orange-950 dark:text-orange-100 truncate">
                    {liveSpeaker.senderName} (@{liveSpeaker.senderId}) ·{' '}
                    {liveSpeaker.mode === 'ptt' ? 'Hold Speak' : 'Direct Mic'} ·{' '}
                    {liveSpeaker.targetType === 'direct'
                      ? 'Direct to you'
                      : `Room ${liveSpeaker.channelCode || channelCode}`}
                  </p>
                  <p className="text-xs text-orange-700 dark:text-orange-300/90">
                    {audioArmed
                      ? 'Playing loudly on your speaker'
                      : 'Tap Unmute to hear voice now'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {liveSpeaker.targetType === 'direct' &&
                  (targetType !== 'direct' || targetUserId !== liveSpeaker.senderId) && (
                    <button
                      type="button"
                      onClick={() => {
                        setTargetType('direct');
                        setTargetUserId(liveSpeaker.senderId);
                        setMobilePane('thread');
                      }}
                      className="min-h-[38px] rounded-xl border border-orange-500/40 bg-white dark:bg-zinc-900 px-3 text-xs font-semibold text-orange-700 dark:text-orange-300 whitespace-nowrap cursor-pointer"
                    >
                      Open Inbox
                    </button>
                  )}
                {!audioArmed && (
                  <button
                    type="button"
                    onClick={() => void toggleArmSpeaker()}
                    className="min-h-[38px] rounded-xl bg-orange-500 px-3 text-xs font-semibold text-zinc-950 whitespace-nowrap cursor-pointer"
                  >
                    Unmute
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Incoming Voice Rec Banner */}
          {incomingAlert && (
            <div className="shrink-0 mx-4 mt-3 rounded-2xl border border-orange-500/50 bg-orange-50 dark:bg-orange-500/15 px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-orange-500/20 border border-orange-500/40 flex items-center justify-center shrink-0">
                  <Bell className="w-4 h-4 text-orange-600 dark:text-orange-400" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-orange-950 dark:text-orange-100 truncate">
                    Voice Rec from {incomingAlert.senderName} (@{incomingAlert.senderId})
                  </p>
                  <p className="text-xs text-orange-700 dark:text-orange-300/90">
                    {playingId === incomingAlert.id
                      ? 'Playing loudly on your speaker...'
                      : `${Math.max(1, Math.round(incomingAlert.durationMs / 1000))}s urgent voice clip — Tap Play Loudly`}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    if (incomingAlert.targetType === 'channel' && incomingAlert.channelCode) {
                      setChannelCode(incomingAlert.channelCode);
                      setTargetType('channel');
                      setTargetUserId('');
                    } else {
                      setTargetType('direct');
                      setTargetUserId(incomingAlert.senderId);
                    }
                    setMobilePane('thread');
                    if (playingId === incomingAlert.id) {
                      voiceEngine.stopAudioPlayback();
                      setPlayingId(null);
                      setPlayProgress(0);
                    } else {
                      void voiceEngine
                        .enableBackgroundSession(`@${currentUserId}`, lockStandbyRef.current)
                        .then((ok) => {
                          if (ok) setAudioArmed(true);
                          void handlePlayMessage(incomingAlert, true).then(() => {
                            setIncomingAlert((curr) => (curr?.id === incomingAlert.id ? null : curr));
                          });
                        });
                    }
                  }}
                  className="min-h-[38px] rounded-xl bg-orange-500 px-3 text-xs font-semibold text-zinc-950 whitespace-nowrap cursor-pointer"
                >
                  {playingId === incomingAlert.id ? 'Stop' : 'Play Loudly'}
                </button>
                <button
                  type="button"
                  onClick={() => setIncomingAlert(null)}
                  aria-label="Dismiss voice rec"
                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-orange-700 dark:text-orange-200 hover:bg-orange-500/20 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Incoming Ring Banner */}
          {incomingRing && (
            <div className="shrink-0 mx-4 mt-3 rounded-2xl border border-amber-500/50 bg-amber-50 dark:bg-amber-500/15 px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center shrink-0">
                  <BellRing className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-amber-950 dark:text-amber-100 truncate">
                    {incomingRing.senderName}
                    {incomingRing.senderId ? ` (@${incomingRing.senderId})` : ''} sent{' '}
                    {incomingRing.toneLabel || 'a ring alert'}
                  </p>
                  <p className="text-xs text-amber-700 dark:text-amber-300/90">
                    Tap Reply Live to talk back right away
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {incomingRing.senderId && (
                  <button
                    type="button"
                    onClick={() => {
                      if (incomingRing.targetType === 'channel' && incomingRing.channelCode) {
                        setChannelCode(incomingRing.channelCode);
                        setTargetType('channel');
                        setTargetUserId('');
                        if (wsRef.current?.readyState === WebSocket.OPEN) {
                          wsRef.current.send(
                            JSON.stringify({ type: 'join', channelCode: incomingRing.channelCode })
                          );
                        }
                      } else {
                        setTargetType('direct');
                        setTargetUserId(incomingRing.senderId);
                      }
                      setMobilePane('thread');
                      setTxMode('live');
                      setIncomingRing(null);
                      voiceEngine.stopAudioPlayback();
                      if (isNativeCapacitor()) {
                        void VoiceBeamNative.stopIncomingAlert().catch(() => {});
                      }
                      if (!audioArmedRef.current) {
                        void toggleArmSpeaker();
                      }
                    }}
                    className="min-h-[38px] rounded-xl bg-amber-500 px-3 text-xs font-semibold text-zinc-950 whitespace-nowrap cursor-pointer"
                  >
                    Reply Live
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setIncomingRing(null);
                    voiceEngine.stopAudioPlayback();
                    if (isNativeCapacitor()) {
                      void VoiceBeamNative.stopIncomingAlert().catch(() => {});
                    }
                  }}
                  aria-label="Dismiss ring alert"
                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-amber-700 dark:text-amber-200 hover:bg-amber-500/20 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Scoped Voice Inbox Messages */}
          <div className="flex-1 min-h-0 overflow-y-auto px-2.5 sm:px-5 py-2.5 sm:py-4 space-y-1.5 sm:space-y-2.5 bg-zinc-50/70 dark:bg-transparent">
            {queuedSends.length > 0 && (
              <div className="space-y-1.5 pb-1">
                {queuedSends.map((q) => {
                  const accent = q.kind === 'panic' ? '#ef4444' : senderColor(currentUserId);
                  return (
                    <div
                      key={q.id}
                      className={`flex items-center gap-2.5 rounded-xl border px-2.5 py-1.5 ${
                        q.kind === 'panic'
                          ? 'bg-red-50 dark:bg-red-950/40'
                          : 'bg-amber-50/70 dark:bg-zinc-900/80'
                      }`}
                      style={{ borderColor: `${accent}66`, borderLeftWidth: 3, borderLeftColor: accent }}
                    >
                      {q.kind === 'panic' ? (
                        <Siren className="w-4 h-4 text-red-500 shrink-0" />
                      ) : (
                        <Clock className="w-4 h-4 text-amber-500 shrink-0" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                          {q.kind === 'panic'
                            ? 'Emergency alert'
                            : q.kind === 'ring'
                              ? `Ring to ${q.targetLabel}`
                              : `Voice to ${q.targetLabel}`}
                          {q.durationMs ? ` · ${Math.max(1, Math.round(q.durationMs / 1000))}s` : ''}
                        </p>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                          Waiting for connection… will send automatically
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void cancelQueuedSend(q.id)}
                        aria-label="Cancel queued send"
                        title="Cancel"
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 active:scale-95 transition-all cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            {scopedMessages.length > 0 && (
              <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400 pb-1">
                <span>Recent Voice Clips</span>
                <button
                  type="button"
                  onClick={() => setAutoClearPlayed((v) => !v)}
                  className="text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:text-orange-500 transition-colors cursor-pointer"
                >
                  {autoClearPlayed ? 'Auto-clear after play: On' : 'Auto-clear after play: Off'}
                </button>
              </div>
            )}

            {!hasSelectedTarget ? (
              <div className="h-full min-h-[180px] flex flex-col items-center justify-center text-center px-6 py-6">
                <div className="w-12 h-12 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 flex items-center justify-center mb-3.5">
                  <Radio className="w-5 h-5 text-orange-500" />
                </div>
                <h2 className="font-display text-lg font-bold text-zinc-950 dark:text-zinc-100">
                  No open voice room selected
                </h2>
                <p className="mt-1.5 max-w-sm text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  Search a friend&apos;s exact real <span className="font-mono">@username</span> to send a friend request, or create/join a private channel by its exact name.
                </p>
                <button
                  type="button"
                  onClick={() => setMobilePane('inbox')}
                  className="lg:hidden mt-4 min-h-[44px] rounded-xl bg-orange-500 px-4 py-2 text-xs font-bold text-zinc-950 cursor-pointer"
                >
                  Open Friends &amp; Channels
                </button>
              </div>
            ) : scopedMessages.length === 0 ? (
              <div className="h-full min-h-[180px] flex flex-col items-center justify-center text-center px-6 py-6">
                <div className="w-12 h-12 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 flex items-center justify-center mb-3.5">
                  <Mic className="w-5 h-5 text-orange-500" />
                </div>
                <h2 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-100">
                  {targetType === 'direct' && selectedFriend
                    ? `Private thread with @${selectedFriend.userId}`
                    : `Room #${selectedChannel?.code}`}
                </h2>
                <p className="mt-1.5 max-w-sm text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  Speak live or send a voice rec below—clips play straight out of their speaker and auto-clear after listening once.
                </p>
              </div>
            ) : (
              scopedMessages.map((msg) => (
                <VoiceMessageRow
                  key={msg.id}
                  message={msg}
                  currentUserId={currentUserId}
                  isPlaying={playingId === msg.id}
                  progress={playingId === msg.id ? playProgress : 0}
                  onTogglePlay={(m) => void handlePlayMessage(m, true)}
                />
              ))
            )}
            <div ref={feedBottomRef} />
          </div>

          {/* Bottom Transceiver Deck */}
          <div className="shrink-0 border-t border-zinc-200 dark:border-zinc-800/90 bg-zinc-100/95 dark:bg-zinc-900/95 acoustic-grill px-3 sm:px-4 pt-2.5 sm:pt-3 pb-safe">
            {targetType === 'channel' &&
              selectedChannel?.speakMode === 'listen_only' &&
              selectedChannel.canSpeak === false && (
                <div className="mb-2.5 flex items-center gap-2 rounded-xl border border-zinc-200 dark:border-zinc-700/80 bg-white dark:bg-zinc-950/90 px-3 py-2 text-xs text-zinc-600 dark:text-zinc-300">
                  <Ear className="w-4 h-4 text-orange-500 shrink-0" />
                  <span className="min-w-0">
                    Listen-only channel — only admins can speak or ring here.
                  </span>
                </div>
              )}

            {/* Compact Speaker / Boost / Push Quick Controls */}
            <div className="mb-2.5 flex items-center gap-1.5 sm:gap-2">
              <div className="flex-1 min-w-0 min-h-[40px] flex items-center justify-between gap-2 rounded-xl border border-zinc-200 dark:border-zinc-700/80 bg-white dark:bg-zinc-950/90 px-2.5 sm:px-3 py-1.5 text-xs">
                <span className="text-zinc-500 dark:text-zinc-400 shrink-0">To:</span>
                <span className="font-semibold text-orange-600 dark:text-orange-400 truncate flex-1">
                  {targetSummary}
                </span>
              </div>

              <button
                type="button"
                onClick={cycleReceivedVolume}
                title="Received voice volume — tap to change"
                className="min-h-[40px] px-2.5 flex items-center justify-center rounded-xl border border-zinc-200 dark:border-zinc-700/80 bg-white dark:bg-zinc-950/90 text-xs font-mono font-semibold text-orange-600 dark:text-orange-400 hover:bg-zinc-50 dark:hover:bg-zinc-800 active:scale-[0.96] transition-all cursor-pointer whitespace-nowrap shrink-0"
              >
                {receivedVolume}%
              </button>

              <button
                type="button"
                onClick={() => void toggleArmSpeaker()}
                aria-label={audioArmed ? 'Speaker armed' : 'Arm speaker'}
                className={`min-h-[40px] min-w-[40px] px-2.5 flex items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold active:scale-[0.96] transition-all cursor-pointer shrink-0 ${
                  audioArmed
                    ? 'border-orange-500/60 bg-orange-500/15 text-orange-700 dark:text-orange-300'
                    : 'border-zinc-200 dark:border-zinc-700/80 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800'
                }`}
              >
                {audioArmed ? (
                  <Volume2 className="w-4 h-4 text-orange-500" />
                ) : (
                  <VolumeX className="w-4 h-4 text-zinc-400" />
                )}
                <span className="hidden sm:inline">{audioArmed ? 'Loud On' : 'Muted'}</span>
              </button>

              <button
                type="button"
                onClick={() => void toggleLockStandby()}
                title="Keep audio awake when phone screen sleeps or locks"
                aria-label={lockStandby ? 'Sleep standby active' : 'Enable sleep standby'}
                className={`min-h-[40px] min-w-[40px] px-2.5 flex items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold active:scale-[0.96] transition-all cursor-pointer shrink-0 ${
                  lockStandby
                    ? 'border-orange-500/60 bg-orange-500/15 text-orange-700 dark:text-orange-300'
                    : 'border-zinc-200 dark:border-zinc-700/80 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800'
                }`}
              >
                <Radio className={`w-4 h-4 ${lockStandby ? 'text-orange-500' : 'text-zinc-400'}`} />
                <span className="hidden sm:inline">{lockStandby ? 'Sleep On' : 'Sleep'}</span>
              </button>

              {!isNativeCapacitor() && (
                <button
                  type="button"
                  onClick={() => {
                    if (pushSubscribed) {
                      void unsubscribePush();
                    } else {
                      void subscribePush();
                    }
                  }}
                  disabled={pushLoading}
                  aria-label="Toggle closed-app push notifications"
                  className={`min-h-[40px] min-w-[40px] px-2.5 flex items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold active:scale-[0.96] transition-all cursor-pointer shrink-0 ${
                    pushSubscribed
                      ? 'border-orange-500/40 bg-white dark:bg-zinc-800 text-orange-600 dark:text-orange-400'
                      : 'border-zinc-200 dark:border-zinc-700/80 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800'
                  }`}
                >
                  {pushSubscribed ? (
                    <Bell className="w-4 h-4" />
                  ) : (
                    <BellOff className="w-4 h-4 text-zinc-400" />
                  )}
                  <span className="hidden sm:inline">{pushSubscribed ? 'Push On' : 'Push'}</span>
                </button>
              )}
            </div>

            {/* 4-Mode Transmission Switcher */}
            <div className="space-y-1.5 mb-2.5">
              <div className="grid grid-cols-4 gap-0.5 rounded-xl bg-zinc-200/80 dark:bg-zinc-950 p-1 border border-zinc-300/70 dark:border-zinc-800">
                {(
                  [
                    { id: 'live', label: 'Direct Mic' },
                    { id: 'ptt', label: 'Hold Speak' },
                    { id: 'note', label: 'Voice Rec' },
                    { id: 'ring', label: 'Ring Ping' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    disabled={isRecording && txMode !== m.id}
                    onClick={() => {
                      if (!isRecording) {
                        setMicError(null);
                        setTxMode(m.id);
                      }
                    }}
                    className={`min-h-[36px] px-1 sm:px-2.5 rounded-lg text-[10.5px] min-[360px]:text-[11px] sm:text-xs font-semibold active:scale-[0.97] transition-all whitespace-nowrap truncate ${
                      txMode === m.id
                        ? 'bg-white dark:bg-zinc-800 text-orange-600 dark:text-orange-300 shadow-xs cursor-pointer'
                        : isRecording
                          ? 'text-zinc-400 dark:text-zinc-600 cursor-not-allowed'
                          : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-200 cursor-pointer'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            {(micError || (!isNativeCapacitor() && pushError)) && (
              <p className="mb-2 text-xs text-amber-700 dark:text-amber-400 text-center">
                {micError || pushError}
              </p>
            )}

            {txMode !== 'ring' && hasSelectedTarget && (
              <div className="mb-2 flex items-center justify-center">
                <button
                  type="button"
                  onClick={() => void handleSendTestVoiceClip()}
                  disabled={isUploading}
                  className="max-w-full px-3 py-1.5 rounded-xl border border-orange-500/40 bg-orange-500/10 text-xs font-bold text-orange-600 dark:text-orange-400 hover:bg-orange-500/25 active:scale-[0.98] transition-all cursor-pointer flex items-center gap-1.5 shadow-xs disabled:opacity-60"
                >
                  <Send className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{isUploading ? 'Sending...' : '⚡ Send Test Voice (No Mic Needed)'}</span>
                </button>
              </div>
            )}

            {/* Primary Focal Anchor */}
            {!hasSelectedTarget ? (
              <div className="py-3 text-center space-y-1">
                <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Voice locked until you select an accepted friend or join a private channel
                </p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Use exact <span className="font-mono">@username</span> search or Channel Join / Create on the left.
                </p>
              </div>
            ) : txMode === 'live' ? (
              <div className="flex flex-col items-center py-1.5">
                <div className="mb-2 h-6 flex items-center justify-center gap-3">
                  <AcousticMeter level={micLevel} active={isRecording} />
                  {isRecording && (
                    <span className="font-mono text-xs font-semibold text-orange-600 dark:text-orange-400">
                      {formattedRecSec}s
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  disabled={listenOnlyBlocked && !isRecording}
                  onClick={() => {
                    if (isRecording) {
                      void stopAndSendRecording();
                    } else {
                      void startRecording();
                    }
                  }}
                  className={`w-full max-w-xs min-h-[54px] rounded-2xl px-5 text-sm font-bold transition-all flex items-center justify-center gap-3 cursor-pointer shadow-lg ${
                    isRecording
                      ? 'bg-red-500 text-white hover:bg-red-400 shadow-red-500/20'
                      : 'bg-orange-500 text-zinc-950 hover:bg-orange-400 active:scale-[0.98] shadow-orange-500/20'
                  } disabled:opacity-50 disabled:cursor-not-allowed`}
                >
                  {isRecording ? (
                    <>
                      <MicOff className="w-5 h-5" />
                      <span>Mute Direct Mic ({formattedRecSec}s)</span>
                    </>
                  ) : (
                    <>
                      <Mic className="w-5 h-5" />
                      <span>{listenOnlyBlocked ? 'Listen-only — admins only' : 'Open Direct Mic'}</span>
                    </>
                  )}
                </button>
                <p className="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400 text-center">
                  {isUploading
                    ? 'Saving & sending offline push...'
                    : isRecording
                      ? `Live open mic to ${targetSummary} — tap again to stop`
                      : 'Hands-free open mic: streams live as you speak & saves a clip on stop'}
                </p>
              </div>
            ) : txMode === 'ptt' ? (
              <div className="flex flex-col items-center py-1">
                <div className="relative flex items-center justify-center">
                  {isRecording && (
                    <span
                      className="absolute inset-0 rounded-full bg-orange-500/25 pointer-events-none transition-transform duration-75"
                      style={{
                        transform: `scale(${1 + micLevel * 0.45})`,
                      }}
                    />
                  )}
                  <button
                    type="button"
                    disabled={listenOnlyBlocked && !isRecording}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      void startRecording();
                    }}
                    onPointerUp={() => {
                      void stopAndSendRecording();
                    }}
                    onPointerCancel={() => {
                      void stopAndSendRecording();
                    }}
                    onLostPointerCapture={() => {
                      void stopAndSendRecording();
                    }}
                    onContextMenu={(e) => e.preventDefault()}
                    style={{ touchAction: 'none' }}
                    aria-label="Hold to speak live"
                    className={`relative z-10 h-20 w-20 sm:h-22 sm:w-22 rounded-full flex flex-col items-center justify-center select-none transition-all cursor-pointer ${
                      isRecording
                        ? 'bg-orange-500 text-zinc-950 scale-95 shadow-lg shadow-orange-500/30'
                        : 'bg-zinc-900 dark:bg-zinc-800 hover:bg-zinc-800 dark:hover:bg-zinc-700 text-white dark:text-zinc-100 border border-zinc-700 shadow-lg'
                    }`}
                  >
                    <Mic className="w-6 h-6" />
                    <span className="mt-1 text-[11px] font-bold tracking-tight">
                      {isRecording ? `${formattedRecSec}s` : listenOnlyBlocked ? 'OFF' : 'HOLD'}
                    </span>
                  </button>
                </div>
                <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400 text-center">
                  {isUploading
                    ? 'Sending push wake-up...'
                    : isRecording
                      ? `Walkie-talkie live to ${targetSummary} — release to send`
                      : 'Walkie-talkie PTT: hold button (or Spacebar) to talk live, release to end'}
                </p>
              </div>
            ) : txMode === 'note' ? (
              <div className="flex flex-col items-center py-1.5">
                <div className="mb-2 h-6 flex items-center justify-center gap-3">
                  <AcousticMeter level={micLevel} active={isRecording} />
                  {isRecording && (
                    <span className="font-mono text-xs font-semibold text-orange-600 dark:text-orange-400">
                      {formattedRecSec}s
                    </span>
                  )}
                </div>
                <div className="w-full flex items-center justify-center gap-3">
                  {isRecording ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void stopAndSendRecording(true)}
                        aria-label="Cancel recording"
                        className="min-h-[48px] min-w-[48px] h-13 w-13 rounded-2xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-700 flex items-center justify-center cursor-pointer"
                      >
                        <X className="w-5 h-5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void stopAndSendRecording(false)}
                        className="flex-1 max-w-xs min-h-[54px] rounded-2xl bg-orange-500 px-5 text-sm font-bold text-zinc-950 hover:bg-orange-400 active:scale-[0.98] transition-all flex items-center justify-center gap-2.5 cursor-pointer"
                      >
                        <Send className="w-4 h-4" />
                        <span>Send Voice Rec ({formattedRecSec}s)</span>
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void startRecording()}
                      disabled={isUploading || listenOnlyBlocked}
                      className="w-full max-w-xs min-h-[54px] rounded-2xl bg-orange-500 px-5 text-sm font-bold text-zinc-950 hover:bg-orange-400 active:scale-[0.98] transition-all flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-60"
                    >
                      <Mic className="w-5 h-5" />
                      <span>{listenOnlyBlocked ? 'Listen-only — admins only' : isUploading ? 'Delivering...' : 'Record Voice Rec'}</span>
                    </button>
                  )}
                </div>
                <p className="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400 text-center">
                  {isRecording
                    ? 'Recording privately — tap Send to chime, wake & auto-play loudly (or X to cancel)'
                    : 'Record first (cancelable), then send an urgent alert that auto-plays loudly'}
                </p>
              </div>
            ) : (
              <div className="flex flex-col items-center py-1.5 space-y-2.5">
                <div className="w-full max-w-md space-y-1.5">
                  <div className="flex items-center justify-between px-0.5 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    <span>Alert tone (tap to preview)</span>
                    <span className="font-mono text-amber-600 dark:text-amber-400">
                      {RING_TONES.find((t) => t.id === selectedRingTone)?.label}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 min-[360px]:grid-cols-3 gap-1.5 max-h-[126px] overflow-y-auto pr-1 [scrollbar-width:thin]">
                    {RING_TONES.map((tone) => {
                      const active = selectedRingTone === tone.id;
                      return (
                        <button
                          key={tone.id}
                          type="button"
                          onClick={() => {
                            setSelectedRingTone(tone.id);
                            try {
                              localStorage.setItem('voicebeam_ring_tone', tone.id);
                            } catch {
                              // ignore storage failures
                            }
                            if (!audioArmedRef.current && authUser) {
                              void voiceEngine
                                .enableBackgroundSession(`@${authUser.userId}`, lockStandbyRef.current)
                                .then((ok) => {
                                  if (ok) setAudioArmed(true);
                                });
                            }
                            void voiceEngine.playRingBell(tone.id);
                          }}
                          className={`min-h-[36px] px-2 py-1.5 rounded-xl border text-left active:scale-[0.97] transition-all cursor-pointer flex items-center justify-between gap-1 ${
                            active
                              ? 'border-amber-500 bg-amber-500/15 text-amber-900 dark:text-amber-200'
                              : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950/80 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800'
                          }`}
                        >
                          <span className="text-[11px] font-semibold truncate">{tone.label}</span>
                          <Volume2
                            className={`w-3 h-3 shrink-0 ${
                              active ? 'text-amber-500' : 'text-zinc-400 dark:text-zinc-500'
                            }`}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="w-full max-w-md flex flex-wrap min-[380px]:flex-nowrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSendRing()}
                    disabled={isUploading || listenOnlyBlocked}
                    className="flex-1 min-w-[160px] min-h-[50px] rounded-2xl bg-amber-500 px-3.5 sm:px-4 text-sm font-bold text-zinc-950 hover:bg-amber-400 active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer shadow-lg shadow-amber-500/20 disabled:opacity-60"
                  >
                    <BellRing className="w-4 h-4 shrink-0" />
                    <span className="truncate">
                      {isUploading
                        ? 'Ringing...'
                        : ringSentNotice
                          ? ringSentNotice
                          : `Send ${RING_TONES.find((t) => t.id === selectedRingTone)?.label || 'Ring'} Alert`}
                    </span>
                  </button>
                  {activeSentRing && (
                    <button
                      type="button"
                      onClick={() => void handleCancelRing()}
                      title="Stop ringing on receiver device"
                      className="min-h-[50px] px-3 rounded-2xl border border-red-500/60 bg-red-500/15 text-xs font-bold text-red-700 dark:text-red-300 hover:bg-red-500/25 active:scale-[0.97] transition-all flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Stop Ring</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={listenOnlyBlocked}
                    onClick={() => setTxMode('live')}
                    title="Switch to Direct Mic to talk right after ringing"
                    className="min-h-[50px] px-3 sm:px-3.5 rounded-2xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-semibold text-zinc-800 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 active:scale-[0.97] transition-all flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <Mic className="w-3.5 h-3.5 text-orange-500" />
                    <span>Talk Live</span>
                  </button>
                </div>

              </div>
            )}
          </div>
        </section>
      </main>

      {settingsOpen && (
        <React.Suspense fallback={null}>
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        userId={currentUserId}
        displayName={currentDisplayName}
        channelCode={channelCode}
        theme={theme}
        onSetTheme={setTheme}
        receivedVolume={receivedVolume}
        onChangeReceivedVolume={(pct) => {
          setReceivedVolume(pct);
          voiceEngine.setReceivedVolume(pct);
        }}
        sentGain={sentGain}
        onChangeSentGain={setSentGain}
        audioArmed={audioArmed}
        onToggleAudioArmed={() => void toggleArmSpeaker()}
        lockStandby={lockStandby}
        onToggleLockStandby={() => void toggleLockStandby()}
        onTestSpeaker={() => {
          void voiceEngine
            .enableBackgroundSession(`@${currentUserId}`, lockStandbyRef.current)
            .then((ok) => {
              if (ok) setAudioArmed(true);
              void voiceEngine.playLoudTestTone();
            });
        }}
        autoClearPlayed={autoClearPlayed}
        onToggleAutoClear={() => setAutoClearPlayed((v) => !v)}
        pushSubscribed={pushSubscribed}
        pushPermission={pushPermission}
        pushError={pushError}
        onTogglePush={() => {
          if (pushSubscribed) {
            void unsubscribePush();
          } else {
            void subscribePush();
          }
        }}
        wakeLockActive={wakeLockActive}
        wakeLockError={wakeLockError}
        onToggleWakeLock={() => void toggleWakeLock()}
        lastFcmSend={lastFcmSend}
        bio={authUser?.bio || ''}
        avatarColor={authUser?.avatarColor || ''}
        onSaveProfile={(nextName, nextBio, nextColor) => {
          void handleUpdateProfile(nextName, nextBio, nextColor);
        }}
        onLogout={() => void handleLogout()}
        onDeleteAccount={handleDeleteAccount}
        onSubscribeWebPush={subscribePush}
        onOpenPermissionWizard={() => {
          setSettingsOpen(false);
          setForceWizardOpen(true);
        }}
        quietHours={quietHours}
        onChangeQuietHours={(next) => void handleQuietHoursChange(next)}
        busyMode={busyMode}
        onToggleBusyMode={(enabled) => void handleToggleBusyMode(enabled)}
        friends={friends}
        emergencyContacts={emergencyContacts}
        emergencyEnabled={emergencyEnabled}
        onToggleEmergencyEnabled={(enabled) =>
          void handleToggleEmergencyEnabled(enabled)
        }
        onSaveEmergencyContacts={handleSaveEmergencyContacts}
        onFriendsChanged={() => void refreshFriends()}
      />
        </React.Suspense>
      )}

      {/* Invite link prompt (friend / channel) */}
      {pendingInvite &&
        sessionLoaded &&
        (pendingInvite.kind === 'channel' ||
          invitePreview ||
          invitePromptError) && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 dark:bg-black/75 backdrop-blur-sm p-0 sm:p-4">
            <div className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-2xl text-zinc-950 dark:text-zinc-100 p-5 space-y-4 pb-safe">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-orange-500/15 border border-orange-500/30 flex items-center justify-center shrink-0">
                  {pendingInvite.kind === 'channel' ? (
                    <Hash className="w-5 h-5 text-orange-500" />
                  ) : (
                    <Share2 className="w-5 h-5 text-orange-500" />
                  )}
                </div>
                <div className="min-w-0">
                  <h2 className="font-display text-base font-bold truncate">
                    {pendingInvite.kind === 'channel'
                      ? `Join #${pendingInvite.code}?`
                      : invitePreview
                        ? `Add @${invitePreview.userId}?`
                        : 'Invite link'}
                  </h2>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {pendingInvite.kind === 'channel'
                      ? 'You opened a channel invite link.'
                      : invitePreview
                        ? `${invitePreview.displayName} invited you to connect on VoiceBeam.`
                        : 'This invite could not be used.'}
                  </p>
                </div>
              </div>
              {invitePromptError && (
                <p className="text-xs text-amber-700 dark:text-amber-300">{invitePromptError}</p>
              )}
              {invitePreview?.relationStatus === 'blocked' && (
                <p className="text-xs text-amber-700 dark:text-amber-300">
                  You blocked this user. Unblock them in Settings first.
                </p>
              )}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={dismissPendingInvite}
                  className="min-h-[44px] rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-sm font-semibold text-zinc-700 dark:text-zinc-300 cursor-pointer"
                >
                  Not now
                </button>
                <button
                  type="button"
                  disabled={
                    inviteBusy ||
                    Boolean(invitePromptError) ||
                    invitePreview?.relationStatus === 'blocked'
                  }
                  onClick={() => void acceptPendingInvite()}
                  className="min-h-[44px] rounded-xl bg-orange-500 text-sm font-bold text-zinc-950 hover:bg-orange-400 cursor-pointer disabled:opacity-60"
                >
                  {inviteBusy
                    ? 'Working...'
                    : pendingInvite.kind === 'channel'
                      ? 'Join Channel'
                      : invitePreview?.relationStatus === 'incoming_pending'
                        ? 'Accept Friend'
                        : 'Add Friend'}
                </button>
              </div>
            </div>
          </div>
        )}
    </div>
  );
}
