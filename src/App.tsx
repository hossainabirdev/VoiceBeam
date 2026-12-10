import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  BellRing,
  Check,
  ChevronDown,
  Copy,
  Globe,
  Mic,
  MicOff,
  Radio,
  Send,
  Settings2,
  ShieldCheck,
  Trash2,
  User,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AcousticMeter, VoiceBeamMark } from './components/AcousticVisuals';
import { AuthScreen } from './components/AuthScreen';
import { BackgroundGuideModal } from './components/BackgroundGuideModal';
import { ChannelSheet } from './components/ChannelSheet';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { UserDirectorySheet } from './components/UserDirectorySheet';
import { VoiceMessageRow } from './components/VoiceMessageRow';
import { useWebPush } from './hooks/useWebPush';
import { apiFetch } from './lib/api';
import {
  computeWaveformBars,
  downsampleTo16kHz,
  encodeWavBase64,
  int16ToBase64,
  voiceEngine,
} from './lib/audioEngine';
import type {
  AuthUser,
  LiveSpeaker,
  UserDirectoryEntry,
  VoiceMessage,
  VoiceTargetType,
} from './types';

function getInitialChannel(): string {
  const params = new URLSearchParams(window.location.search);
  const urlChannel = params.get('channel');
  if (urlChannel) {
    const clean = urlChannel
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '')
      .slice(0, 24);
    if (clean) return clean;
  }
  return 'LOBBY-1';
}

function getInitialTarget(): { type: VoiceTargetType; userId: string } {
  const params = new URLSearchParams(window.location.search);
  const directId = params.get('to') || params.get('call');
  if (directId) {
    const clean = directId
      .trim()
      .toUpperCase()
      .replace(/^@+/, '')
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 20);
    if (clean) return { type: 'direct', userId: clean };
  }
  return { type: 'all', userId: '' };
}

export default function App() {
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [channelCode, setChannelCode] = useState<string>(() => getInitialChannel());

  const initialTarget = getInitialTarget();
  const [targetType, setTargetType] = useState<VoiceTargetType>(initialTarget.type);
  const [targetUserId, setTargetUserId] = useState<string>(initialTarget.userId);

  const [wsStatus, setWsStatus] = useState<'connecting' | 'connected' | 'reconnecting'>('connecting');
  const [directoryUsers, setDirectoryUsers] = useState<UserDirectoryEntry[]>([]);
  const [messages, setMessages] = useState<VoiceMessage[]>([]);
  const [liveSpeaker, setLiveSpeaker] = useState<LiveSpeaker | null>(null);
  const [incomingRing, setIncomingRing] = useState<{
    senderId: string;
    senderName: string;
    targetType: VoiceTargetType;
  } | null>(null);

  const [txMode, setTxMode] = useState<'live' | 'ptt' | 'note' | 'ring'>('live');
  const [isRecording, setIsRecording] = useState(false);
  const [recordingMs, setRecordingMs] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [ringSentNotice, setRingSentNotice] = useState<string | null>(null);

  const [audioArmed, setAudioArmed] = useState(false);
  const [boostLevel, setBoostLevel] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('voicebeam_boost'));
      return saved === 1.5 || saved === 2.5 || saved === 3.5 ? saved : 3.5;
    } catch {
      return 3.5;
    }
  });
  const [autoClearPlayed, setAutoClearPlayed] = useState(true);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [playProgress, setPlayProgress] = useState(0);
  const [pendingPlayId, setPendingPlayId] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('play');
  });

  const [identitySheetOpen, setIdentitySheetOpen] = useState(false);
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [guideModalOpen, setGuideModalOpen] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const audioArmedRef = useRef(audioArmed);
  const autoClearRef = useRef(autoClearPlayed);
  const playedPushIdsRef = useRef<Set<string>>(new Set());

  // Recording refs
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const pcmChunksRef = useRef<Int16Array[]>([]);
  const liveBatchRef = useRef<Int16Array[]>([]);
  const liveSeqRef = useRef(0);
  const recordStartRef = useRef(0);
  const recordTimerRef = useRef<number | null>(null);
  const isRecordingRef = useRef(false);
  const txModeRef = useRef(txMode);
  const targetTypeRef = useRef(targetType);
  const targetUserIdRef = useRef(targetUserId);
  const feedBottomRef = useRef<HTMLDivElement | null>(null);

  const currentUserId = authUser?.userId || '';
  const currentDisplayName = authUser?.displayName || '';

  const {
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
    voiceEngine.setLoudnessBoost(boostLevel);
    try {
      localStorage.setItem('voicebeam_boost', String(boostLevel));
    } catch {
      // ignore storage quota
    }
  }, [boostLevel]);

  useEffect(() => {
    autoClearRef.current = autoClearPlayed;
  }, [autoClearPlayed]);

  useEffect(() => {
    txModeRef.current = txMode;
  }, [txMode]);

  useEffect(() => {
    targetTypeRef.current = targetType;
    targetUserIdRef.current = targetUserId;
  }, [targetType, targetUserId]);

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
            if (!new URLSearchParams(window.location.search).get('channel')) {
              setChannelCode(data.user.channelCode || 'LOBBY-1');
            }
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
    url.searchParams.set('channel', channelCode);
    window.history.replaceState({}, '', url.toString());
  }, [authUser, channelCode]);

  // Auto-arm loud background speaker on first user interaction once signed in
  useEffect(() => {
    if (!authUser) return;
    let unlocked = false;
    const armOnce = () => {
      if (unlocked || audioArmedRef.current) return;
      unlocked = true;
      void voiceEngine.enableBackgroundSession(`@${authUser.userId}`).then((ok) => {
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
          if (clearAfter && autoClearRef.current) {
            setMessages((prev) => prev.filter((m) => m.id !== message.id));
          }
        }
      );
    },
    [playingId]
  );

  useEffect(() => {
    if (!authUser || !pendingPlayId || messages.length === 0) return;
    const match = messages.find((m) => m.id === pendingPlayId);
    if (!match) return;

    setPendingPlayId(null);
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
        msgId?: string;
        channelCode?: string;
        audioUrl?: string;
        senderName?: string;
      };
      if (!payload || !payload.type) return;

      if (payload.type === 'sw:incoming-ring') {
        navigator.vibrate?.([260, 80, 260]);
        if (audioArmedRef.current) {
          void voiceEngine.playRingBell();
        }
        setIncomingRing({
          senderId: '',
          senderName: payload.senderName || 'Remote User',
          targetType: 'direct',
        });
        return;
      }

      if (payload.type === 'sw:play-voice' && payload.audioUrl) {
        if (payload.msgId) playedPushIdsRef.current.add(payload.msgId);
        setPlayingId(payload.msgId || 'push-clip');
        setPlayProgress(0);
        void voiceEngine.playAudioUrl(
          payload.audioUrl,
          (p) => setPlayProgress(p),
          () => {
            setPlayingId(null);
            setPlayProgress(0);
            if (autoClearRef.current && payload.msgId) {
              setMessages((prev) => prev.filter((m) => m.id !== payload.msgId));
            }
          }
        );
      } else if (
        payload.type === 'sw:incoming-push' &&
        audioArmedRef.current &&
        payload.audioUrl &&
        payload.msgId &&
        !playedPushIdsRef.current.has(payload.msgId)
      ) {
        playedPushIdsRef.current.add(payload.msgId);
        setPlayingId(payload.msgId);
        setPlayProgress(0);
        void voiceEngine.playAudioUrl(
          payload.audioUrl,
          (p) => setPlayProgress(p),
          () => {
            setPlayingId(null);
            setPlayProgress(0);
            if (autoClearRef.current && payload.msgId) {
              setMessages((prev) => prev.filter((m) => m.id !== payload.msgId));
            }
          }
        );
      }
    };

    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', onSwMessage);
    };
  }, [authUser]);

  // Authenticated WebSocket connection
  useEffect(() => {
    if (!authUser) return;
    let disposed = false;
    let attempt = 0;

    const connect = () => {
      if (disposed) return;
      setWsStatus(attempt === 0 ? 'connecting' : 'reconnecting');

      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        attempt = 0;
        setWsStatus('connected');
        ws.send(
          JSON.stringify({
            type: 'join',
            channelCode,
          })
        );

        if (pingTimerRef.current) window.clearInterval(pingTimerRef.current);
        pingTimerRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25000);
      };

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (!data || typeof data.type !== 'string') return;

          if (data.type === 'session:init') {
            setDirectoryUsers(Array.isArray(data.users) ? data.users : []);
            setMessages(Array.isArray(data.messages) ? data.messages : []);
            return;
          }

          if (data.type === 'users:update') {
            setDirectoryUsers(Array.isArray(data.users) ? data.users : []);
            return;
          }

          if (data.type === 'messages:sync') {
            setMessages(Array.isArray(data.messages) ? data.messages : []);
            return;
          }

          if (data.type === 'live:start') {
            setLiveSpeaker({
              senderId: data.senderId,
              senderName: data.senderName,
              targetType: data.targetType || 'channel',
              targetUserId: data.targetUserId,
              startedAt: data.startedAt || Date.now(),
            });
            voiceEngine.resetLiveBuffer();
            if (data.senderId !== authUser.userId) {
              navigator.vibrate?.([140, 60, 140]);
              if (audioArmedRef.current) {
                void voiceEngine.playCue('rx-start');
              }
            }
            return;
          }

          if (data.type === 'live:chunk') {
            if (
              audioArmedRef.current &&
              data.senderId !== authUser.userId &&
              data.pcmBase64
            ) {
              void voiceEngine.playLivePcmChunk(data.pcmBase64, data.sampleRate || 16000);
            }
            return;
          }

          if (data.type === 'live:stop') {
            setLiveSpeaker((curr) => (curr?.senderId === data.senderId ? null : curr));
            if (audioArmedRef.current && data.senderId !== authUser.userId) {
              void voiceEngine.playCue('rx-end');
            }
            return;
          }

          if (data.type === 'ring:alert') {
            if (data.senderId && data.senderId !== authUser.userId) {
              navigator.vibrate?.([260, 80, 260, 80, 320]);
              setIncomingRing({
                senderId: data.senderId,
                senderName: data.senderName || data.senderId,
                targetType: data.targetType || 'channel',
              });
              if (audioArmedRef.current) {
                void voiceEngine.playRingBell();
              }
            }
            return;
          }

          if (data.type === 'voice:message' && data.message) {
            const incoming = data.message as VoiceMessage;
            setMessages((prev) => {
              if (prev.some((m) => m.id === incoming.id)) return prev;
              return [...prev, incoming].slice(-50);
            });

            if (incoming.senderId !== authUser.userId) {
              navigator.vibrate?.([180, 60, 180]);
            }

            if (
              incoming.senderId !== authUser.userId &&
              audioArmedRef.current &&
              incoming.kind === 'voice' &&
              !playedPushIdsRef.current.has(incoming.id)
            ) {
              playedPushIdsRef.current.add(incoming.id);
              setPlayingId(incoming.id);
              setPlayProgress(0);
              void voiceEngine.playCue('rx-start').then(() => {
                void voiceEngine.playAudioUrl(
                  incoming.audioUrl,
                  (prog) => setPlayProgress(prog),
                  () => {
                    setPlayingId((curr) => (curr === incoming.id ? null : curr));
                    setPlayProgress(0);
                    if (autoClearRef.current) {
                      setMessages((prev) => prev.filter((m) => m.id !== incoming.id));
                    }
                  }
                );
              });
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
        attempt += 1;
        const delay = Math.min(5000, 1000 * attempt);
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      if (pingTimerRef.current) window.clearInterval(pingTimerRef.current);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [authUser, channelCode]);

  useEffect(() => {
    feedBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const toggleArmSpeaker = async () => {
    if (audioArmed) {
      voiceEngine.disableBackgroundSession();
      setAudioArmed(false);
      return;
    }
    const ok = await voiceEngine.enableBackgroundSession(`@${currentUserId}`);
    setAudioArmed(ok);
    if (ok) {
      await voiceEngine.playCue('rx-start');
    }
  };

  const toggleWakeLock = async () => {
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
    if (!nav.wakeLock) return;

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
    }
  };

  const cleanupRecordingGraph = () => {
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current = null;
    }
    if (recordCtxRef.current) {
      void recordCtxRef.current.close();
      recordCtxRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
  };

  const startRecording = async () => {
    if (isRecordingRef.current || !authUser) return;
    setMicError(null);

    if (targetTypeRef.current === 'direct' && !targetUserIdRef.current) {
      setDirectoryOpen(true);
      return;
    }

    try {
      if (!audioArmedRef.current) {
        const armed = await voiceEngine.enableBackgroundSession(`@${authUser.userId}`);
        if (armed) setAudioArmed(true);
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      mediaStreamRef.current = stream;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      recordCtxRef.current = ctx;

      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(2048, 1, 1);
      processorRef.current = processor;

      pcmChunksRef.current = [];
      liveBatchRef.current = [];
      liveSeqRef.current = 0;
      recordStartRef.current = Date.now();
      isRecordingRef.current = true;

      setIsRecording(true);
      setRecordingMs(0);
      setMicLevel(0.1);

      const isStreamingMode = txModeRef.current === 'ptt' || txModeRef.current === 'live';
      if (isStreamingMode) {
        void voiceEngine.playCue('tx-start');
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: 'ptt:start',
              targetType: targetTypeRef.current,
              targetUserId: targetUserIdRef.current,
            })
          );
        }
      }

      processor.onaudioprocess = (ev) => {
        if (!isRecordingRef.current) return;
        const input = ev.inputBuffer.getChannelData(0);

        let peak = 0;
        for (let i = 0; i < input.length; i += 8) {
          const abs = Math.abs(input[i]);
          if (abs > peak) peak = abs;
        }
        setMicLevel(Math.min(1, peak * 2.2));

        const downsampled = downsampleTo16kHz(input, ctx.sampleRate);

        pcmChunksRef.current.push(downsampled);
        // Keep bounded (~25s rolling buffer) in Direct Mic mode so offline targets still get push wake-up
        if (txModeRef.current === 'live' && pcmChunksRef.current.length > 320) {
          pcmChunksRef.current.shift();
        }

        if (txModeRef.current === 'ptt' || txModeRef.current === 'live') {
          liveBatchRef.current.push(downsampled);
          let batchSamples = 0;
          for (const b of liveBatchRef.current) batchSamples += b.length;

          if (batchSamples >= 2400 && wsRef.current?.readyState === WebSocket.OPEN) {
            const merged = new Int16Array(batchSamples);
            let offset = 0;
            for (const b of liveBatchRef.current) {
              merged.set(b, offset);
              offset += b.length;
            }
            liveBatchRef.current = [];
            wsRef.current.send(
              JSON.stringify({
                type: 'ptt:chunk',
                targetType: targetTypeRef.current,
                targetUserId: targetUserIdRef.current,
                pcmBase64: int16ToBase64(merged),
                sampleRate: 16000,
                seq: ++liveSeqRef.current,
              })
            );
          }
        }
      };

      source.connect(processor);
      const muteGain = ctx.createGain();
      muteGain.gain.value = 0;
      processor.connect(muteGain);
      muteGain.connect(ctx.destination);

      recordTimerRef.current = window.setInterval(() => {
        const elapsed = Date.now() - recordStartRef.current;
        setRecordingMs(elapsed);
        if (txModeRef.current !== 'live' && elapsed >= 60000) {
          void stopAndSendRecording();
        }
      }, 100);
    } catch {
      cleanupRecordingGraph();
      isRecordingRef.current = false;
      setIsRecording(false);
      setMicLevel(0);
      setMicError('Microphone permission is required to speak live.');
    }
  };

  const stopAndSendRecording = async (cancel = false) => {
    if (!isRecordingRef.current) return;
    isRecordingRef.current = false;

    const elapsedMs = Date.now() - recordStartRef.current;
    const capturedChunks = [...pcmChunksRef.current];
    const modeAtStop = txModeRef.current;
    const routeType = targetTypeRef.current;
    const routeTargetId = targetUserIdRef.current;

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
        wsRef.current.send(
          JSON.stringify({
            type: 'ptt:chunk',
            targetType: routeType,
            targetUserId: routeTargetId,
            pcmBase64: int16ToBase64(merged),
            sampleRate: 16000,
            seq: ++liveSeqRef.current,
          })
        );
      }
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'ptt:stop',
            targetType: routeType,
            targetUserId: routeTargetId,
          })
        );
      }
      void voiceEngine.playCue('tx-end');
    }

    cleanupRecordingGraph();
    setIsRecording(false);
    setMicLevel(0);
    setRecordingMs(0);

    if (cancel || elapsedMs < 350 || capturedChunks.length === 0) {
      return;
    }

    const audioBase64 = encodeWavBase64(capturedChunks, 16000);
    const waveform = computeWaveformBars(capturedChunks, 28);
    const msgId =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    setIsUploading(true);
    try {
      const res = await apiFetch('/api/voice/send', {
        method: 'POST',
        body: JSON.stringify({
          id: msgId,
          channelCode,
          targetType: routeType,
          targetUserId: routeTargetId,
          durationMs: elapsedMs,
          audioBase64,
          kind: modeAtStop === 'note' ? 'voice' : 'live-archive',
          waveform,
        }),
      });
      if (res.status === 401) {
        setAuthUser(null);
        return;
      }
      if (res.ok) {
        const data = (await res.json()) as { message?: VoiceMessage };
        if (data.message && !autoClearRef.current) {
          setMessages((prev) => {
            if (prev.some((m) => m.id === data.message!.id)) return prev;
            return [...prev, data.message!].slice(-50);
          });
        }
      }
    } catch {
      setMicError('Could not deliver voice clip. Check your internet connection.');
    } finally {
      setIsUploading(false);
    }
  };

  useEffect(() => {
    if (!authUser) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (identitySheetOpen || directoryOpen || guideModalOpen) return;
      if (txModeRef.current !== 'ptt') return;
      e.preventDefault();
      void startRecording();
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      if (txModeRef.current !== 'ptt') return;
      if (isRecordingRef.current) {
        e.preventDefault();
        void stopAndSendRecording();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [authUser, identitySheetOpen, directoryOpen, guideModalOpen]);

  const handleUpdateProfile = async (nextDisplayName: string, nextChannel: string) => {
    setChannelCode(nextChannel);
    try {
      const res = await apiFetch('/api/auth/profile', {
        method: 'POST',
        body: JSON.stringify({
          displayName: nextDisplayName,
          channelCode: nextChannel,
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

  const handleLogout = async () => {
    if (isRecordingRef.current) {
      await stopAndSendRecording(true);
    }
    voiceEngine.disableBackgroundSession();
    setAudioArmed(false);
    try {
      await apiFetch('/api/auth/logout', { method: 'POST', body: '{}' });
    } catch {
      // ignore
    }
    setAuthUser(null);
    setMessages([]);
    setDirectoryUsers([]);
  };

  const handleCopyDirectLink = async () => {
    if (!authUser) return;
    const shareUrl = `${window.location.origin}/?to=${encodeURIComponent(authUser.userId)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedInvite(true);
      setTimeout(() => setCopiedInvite(false), 1800);
    } catch {
      setIdentitySheetOpen(true);
    }
  };

  const handleClearMessages = async () => {
    try {
      await apiFetch(`/api/messages?channel=${encodeURIComponent(channelCode)}`, {
        method: 'DELETE',
      });
      setMessages([]);
    } catch {
      // ignore
    }
  };

  const handleSendRing = async () => {
    if (!authUser || isUploading) return;
    setMicError(null);
    setRingSentNotice(null);

    if (targetType === 'direct' && !targetUserId) {
      setDirectoryOpen(true);
      return;
    }

    if (!audioArmedRef.current) {
      const armed = await voiceEngine.enableBackgroundSession(`@${authUser.userId}`);
      if (armed) setAudioArmed(true);
    }

    setIsUploading(true);
    try {
      void voiceEngine.playCue('tx-start');
      const res = await apiFetch('/api/voice/ping', {
        method: 'POST',
        body: JSON.stringify({
          channelCode,
          targetType,
          targetUserId: targetType === 'direct' ? targetUserId : undefined,
        }),
      });
      if (res.status === 401) {
        setAuthUser(null);
        return;
      }
      if (res.ok) {
        setRingSentNotice(
          targetType === 'direct'
            ? `Rang @${targetUserId}`
            : targetType === 'all'
              ? 'Rang everyone'
              : `Rang ${channelCode}`
        );
        window.setTimeout(() => setRingSentNotice(null), 2400);
      }
    } catch {
      setMicError('Could not send ring alert. Check your internet connection.');
    } finally {
      setIsUploading(false);
    }
  };

  const cycleBoostLevel = () => {
    const next = boostLevel <= 1.6 ? 2.5 : boostLevel <= 2.6 ? 3.5 : 1.5;
    setBoostLevel(next);
    voiceEngine.setLoudnessBoost(next);
    void voiceEngine.playLoudTestTone();
  };

  if (authChecking) {
    return (
      <div className="min-h-dvh w-full flex flex-col items-center justify-center bg-zinc-950 acoustic-grill text-zinc-100 gap-3">
        <VoiceBeamMark className="w-9 h-9" />
        <p className="text-xs font-medium text-zinc-400">Checking account session...</p>
      </div>
    );
  }

  if (!authUser) {
    return (
      <AuthScreen
        defaultChannel={channelCode}
        onAuthenticated={(user) => {
          setAuthUser(user);
          if (!new URLSearchParams(window.location.search).get('channel')) {
            setChannelCode(user.channelCode || 'LOBBY-1');
          }
        }}
      />
    );
  }

  const otherUsers = directoryUsers.filter((u) => u.userId !== currentUserId);
  const onlineCount = otherUsers.filter((u) => u.online).length;
  const targetUserObj = otherUsers.find((u) => u.userId === targetUserId);

  const targetSummary =
    targetType === 'all'
      ? `Everyone (${onlineCount + 1} live)`
      : targetType === 'direct'
        ? targetUserObj
          ? `${targetUserObj.displayName} (@${targetUserObj.userId})`
          : targetUserId
            ? `@${targetUserId}`
            : 'Pick a User ID'
        : `Channel ${channelCode}`;

  const formattedRecSec = (recordingMs / 1000).toFixed(1);

  return (
    <div className="h-dvh w-full flex flex-col bg-zinc-950 text-zinc-100 overflow-hidden">
      <OfflineIndicator />

      <header className="shrink-0 h-14 border-b border-zinc-800/80 bg-zinc-950/95 backdrop-blur-md z-30">
        <div className="max-w-6xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-3">
          <a
            href={`/?channel=${encodeURIComponent(channelCode)}`}
            className="font-display text-lg font-extrabold tracking-tight text-zinc-100 whitespace-nowrap shrink-0 flex items-center gap-2.5"
          >
            <VoiceBeamMark className="w-6 h-6 shrink-0" />
            <span>VoiceBeam</span>
          </a>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => setIdentitySheetOpen(true)}
              className="min-h-[44px] flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <User className="w-3.5 h-3.5 text-orange-400 shrink-0" />
              <span className="font-mono font-semibold text-orange-400">
                @{currentUserId}
              </span>
              <Settings2 className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 min-h-0 max-w-6xl w-full mx-auto flex flex-col lg:grid lg:grid-cols-12 lg:gap-8 lg:px-6 lg:py-6 overflow-hidden">
        {/* Voice Feed / Live Incoming Panel */}
        <section className="flex-1 min-h-0 flex flex-col lg:col-span-7 lg:order-2 lg:rounded-3xl lg:border lg:border-zinc-800/90 lg:bg-zinc-900/40 overflow-hidden">
          <div className="shrink-0 px-4 sm:px-5 py-3 border-b border-zinc-800/70 flex items-center justify-between gap-3">
            <div className="min-w-0 flex items-center gap-2 text-xs text-zinc-400 truncate">
              <span className="font-medium text-zinc-200 truncate">
                {currentDisplayName}
              </span>
              <span aria-hidden="true">·</span>
              <span className="whitespace-nowrap">
                {wsStatus === 'connected'
                  ? `${onlineCount} other${onlineCount === 1 ? '' : 's'} online`
                  : wsStatus === 'connecting'
                    ? 'Connecting'
                    : 'Reconnecting'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="whitespace-nowrap">
                {audioArmed ? 'Loud speaker ready' : 'Tap anywhere to arm'}
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={handleCopyDirectLink}
                className="min-h-[40px] flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100 transition-colors cursor-pointer whitespace-nowrap"
              >
                {copiedInvite ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-orange-400" />
                    <span>ID Link Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Share My ID</span>
                  </>
                )}
              </button>
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearMessages}
                  aria-label="Clear voice history"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {liveSpeaker && liveSpeaker.senderId !== currentUserId && (
            <div className="shrink-0 mx-4 mt-3 rounded-2xl border border-orange-500/50 bg-orange-500/15 px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-orange-500/20 border border-orange-500/40 flex items-center justify-center shrink-0">
                  <Radio className="w-4 h-4 text-orange-400" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-orange-100 truncate">
                    {liveSpeaker.senderName} (@{liveSpeaker.senderId}) ·{' '}
                    {liveSpeaker.targetType === 'direct'
                      ? 'Direct to you'
                      : liveSpeaker.targetType === 'all'
                        ? 'To Everyone'
                        : 'Channel'}
                  </p>
                  <p className="text-xs text-orange-300/90">
                    {audioArmed
                      ? 'Playing loudly on your speaker'
                      : 'Tap Unmute to hear voice now'}
                  </p>
                </div>
              </div>
              {!audioArmed && (
                <button
                  type="button"
                  onClick={toggleArmSpeaker}
                  className="min-h-[40px] rounded-xl bg-orange-500 px-3 text-xs font-semibold text-zinc-950 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Unmute
                </button>
              )}
            </div>
          )}

          {incomingRing && (
            <div className="shrink-0 mx-4 mt-3 rounded-2xl border border-amber-500/50 bg-amber-500/15 px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center shrink-0">
                  <BellRing className="w-4 h-4 text-amber-400" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-amber-100 truncate">
                    {incomingRing.senderName}
                    {incomingRing.senderId ? ` (@${incomingRing.senderId})` : ''} rang your speaker
                  </p>
                  <p className="text-xs text-amber-300/90">
                    Tap Reply Live to talk back right away
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {incomingRing.senderId && (
                  <button
                    type="button"
                    onClick={() => {
                      setTargetType('direct');
                      setTargetUserId(incomingRing.senderId);
                      setTxMode('live');
                      setIncomingRing(null);
                    }}
                    className="min-h-[38px] rounded-xl bg-amber-500 px-3 text-xs font-semibold text-zinc-950 whitespace-nowrap cursor-pointer"
                  >
                    Reply Live
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIncomingRing(null)}
                  aria-label="Dismiss ring alert"
                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-amber-200 hover:bg-amber-500/20 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-4 space-y-2.5">
            {messages.length > 0 && (
              <div className="flex items-center justify-between text-xs text-zinc-400 pb-1">
                <span>Recent Voice Alerts</span>
                <button
                  type="button"
                  onClick={() => setAutoClearPlayed((v) => !v)}
                  className="text-xs font-medium text-zinc-300 hover:text-orange-400 transition-colors cursor-pointer"
                >
                  {autoClearPlayed ? 'Auto-clear after play: On' : 'Auto-clear after play: Off'}
                </button>
              </div>
            )}

            {messages.length === 0 ? (
              <div className="h-full min-h-[180px] flex flex-col items-center justify-center text-center px-6 py-6">
                <div className="w-12 h-12 rounded-2xl border border-zinc-800 bg-zinc-900 flex items-center justify-center mb-3.5">
                  <Radio className="w-5 h-5 text-orange-400" />
                </div>
                <h1 className="font-display text-lg font-bold text-zinc-100 text-balance">
                  Signed in as @{currentUserId}
                </h1>
                <p className="mt-1.5 max-w-sm text-sm text-zinc-400 leading-relaxed">
                  Pick a User ID or Everyone below, then speak directly—your voice plays loudly straight out of their phone speaker.
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setDirectoryOpen(true)}
                    className="min-h-[44px] flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 transition-colors cursor-pointer"
                  >
                    <Users className="w-3.5 h-3.5 text-orange-400" />
                    <span>Pick User ID ({otherUsers.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setGuideModalOpen(true)}
                    className="min-h-[44px] flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/60 px-4 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800 transition-colors cursor-pointer"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 text-zinc-400" />
                    <span>Background Setup</span>
                  </button>
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <VoiceMessageRow
                  key={msg.id}
                  message={msg}
                  currentUserId={currentUserId}
                  isPlaying={playingId === msg.id}
                  progress={playingId === msg.id ? playProgress : 0}
                  onTogglePlay={(m) => void handlePlayMessage(m, false)}
                />
              ))
            )}
            <div ref={feedBottomRef} />
          </div>
        </section>

        {/* Left on Desktop / Bottom Thumb-Zone Transceiver Deck on Mobile */}
        <section className="shrink-0 lg:col-span-5 lg:order-1 flex flex-col justify-between border-t border-zinc-800/90 lg:border lg:rounded-3xl bg-zinc-900/90 acoustic-grill px-4 pt-3 pb-safe lg:p-6 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
          {/* Desktop User Directory */}
          <div className="hidden lg:block mb-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-zinc-200 flex items-center gap-2">
                <Users className="w-4 h-4 text-orange-400" />
                <span>Registered Accounts</span>
              </h2>
              <span className="font-mono text-xs text-zinc-400">
                {otherUsers.length} users
              </span>
            </div>
            <div className="mt-2.5 space-y-1.5 max-h-36 overflow-y-auto pr-1">
              <button
                type="button"
                onClick={() => setTargetType('all')}
                className={`w-full flex items-center justify-between rounded-xl border px-3 py-2 text-xs transition-colors cursor-pointer ${
                  targetType === 'all'
                    ? 'border-orange-500 bg-orange-500/15 text-orange-200'
                    : 'border-zinc-800 bg-zinc-950/75 text-zinc-200 hover:bg-zinc-800'
                }`}
              >
                <span className="flex items-center gap-2 font-semibold">
                  <Globe className="w-3.5 h-3.5 text-orange-400" />
                  Everyone (All Devices)
                </span>
                <span className="font-mono text-[11px] text-zinc-400">
                  {onlineCount + 1} live
                </span>
              </button>

              {otherUsers.map((u) => {
                const selected = targetType === 'direct' && targetUserId === u.userId;
                return (
                  <button
                    key={u.userId}
                    type="button"
                    onClick={() => {
                      setTargetType('direct');
                      setTargetUserId(u.userId);
                    }}
                    className={`w-full flex items-center justify-between rounded-xl border px-3 py-2 text-xs transition-colors cursor-pointer ${
                      selected
                        ? 'border-orange-500 bg-orange-500/15 text-orange-100'
                        : 'border-zinc-800 bg-zinc-950/75 text-zinc-200 hover:bg-zinc-800'
                    }`}
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      <span className="font-semibold truncate">{u.displayName}</span>
                      <span className="font-mono text-orange-400 shrink-0">
                        @{u.userId}
                      </span>
                    </span>
                    <span className="text-[11px] text-zinc-400 shrink-0">
                      {u.isTalking ? 'Talking' : u.online ? 'Online' : u.hasPush ? 'Push Ready' : 'Offline'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 1-Tap Quick User Strip (Mobile + Quick Switch) */}
          {otherUsers.length > 0 && (
            <div className="mb-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => setTargetType('all')}
                className={`min-h-[34px] px-3 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  targetType === 'all'
                    ? 'border-orange-500 bg-orange-500/20 text-orange-200'
                    : 'border-zinc-800 bg-zinc-950/80 text-zinc-300 hover:bg-zinc-800'
                }`}
              >
                Everyone
              </button>
              {otherUsers.slice(0, 6).map((u) => {
                const active = targetType === 'direct' && targetUserId === u.userId;
                return (
                  <button
                    key={u.userId}
                    type="button"
                    onClick={() => {
                      setTargetType('direct');
                      setTargetUserId(u.userId);
                    }}
                    className={`min-h-[34px] px-3 rounded-lg border font-mono text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      active
                        ? 'border-orange-500 bg-orange-500/20 text-orange-200'
                        : 'border-zinc-800 bg-zinc-950/80 text-zinc-300 hover:bg-zinc-800'
                    }`}
                  >
                    @{u.userId}
                  </button>
                );
              })}
            </div>
          )}

          {/* Recipient, Boost & Speaker Bar */}
          <div className="mb-2.5 flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setDirectoryOpen(true)}
              className="flex-1 min-w-0 min-h-[44px] flex items-center justify-between gap-2 rounded-xl border border-zinc-700 bg-zinc-950/90 px-3 py-2 text-xs font-medium text-zinc-100 hover:border-zinc-600 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-1.5 min-w-0">
                <span className="text-zinc-400 shrink-0">To:</span>
                <span className="font-semibold text-orange-400 truncate">
                  {targetSummary}
                </span>
              </span>
              <ChevronDown className="w-4 h-4 text-zinc-400 shrink-0" />
            </button>

            <button
              type="button"
              onClick={cycleBoostLevel}
              title="Switch speaker loudness mode"
              className="min-h-[44px] px-2.5 flex items-center justify-center rounded-xl border border-zinc-700 bg-zinc-950/90 text-xs font-mono font-semibold text-orange-400 hover:bg-zinc-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {boostLevel >= 3.4 ? 'Max' : boostLevel >= 2.4 ? 'Loud' : 'Norm'}
            </button>

            <button
              type="button"
              onClick={toggleArmSpeaker}
              aria-label={audioArmed ? 'Speaker armed' : 'Arm speaker'}
              className={`min-h-[44px] min-w-[44px] px-2.5 flex items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer shrink-0 ${
                audioArmed
                  ? 'border-orange-500/50 bg-orange-500/15 text-orange-300'
                  : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
              }`}
            >
              {audioArmed ? (
                <Volume2 className="w-4 h-4 text-orange-400" />
              ) : (
                <VolumeX className="w-4 h-4 text-zinc-400" />
              )}
              <span className="hidden sm:inline">
                {audioArmed ? 'Loud On' : 'Muted'}
              </span>
            </button>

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
              className={`min-h-[44px] min-w-[44px] px-2.5 flex items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer shrink-0 ${
                pushSubscribed
                  ? 'border-zinc-700 bg-zinc-800 text-orange-400'
                  : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
              }`}
            >
              {pushSubscribed ? (
                <Bell className="w-4 h-4" />
              ) : (
                <BellOff className="w-4 h-4 text-zinc-400" />
              )}
              <span className="hidden sm:inline">
                {pushSubscribed ? 'Push On' : 'Push'}
              </span>
            </button>
          </div>

          {/* 4-Mode Transmission Switcher */}
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <div className="grid grid-cols-4 flex-1 rounded-xl bg-zinc-950 p-1 border border-zinc-800">
              {(
                [
                  { id: 'live', label: 'Direct Mic' },
                  { id: 'ptt', label: 'Hold Speak' },
                  { id: 'note', label: 'Voice Alert' },
                  { id: 'ring', label: 'Ring Ping' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    if (!isRecording) setTxMode(m.id);
                  }}
                  className={`min-h-[36px] px-1.5 sm:px-2.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap truncate ${
                    txMode === m.id
                      ? 'bg-zinc-800 text-orange-300'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setGuideModalOpen(true)}
              className="min-h-[36px] px-2 text-xs font-medium text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Setup
            </button>
          </div>

          {(micError || pushError) && (
            <p className="mb-2 text-xs text-amber-400 text-center">
              {micError || pushError}
            </p>
          )}

          {/* Primary Focal Anchor */}
          {txMode === 'live' ? (
            <div className="flex flex-col items-center py-2 lg:py-3">
              <div className="mb-2.5 h-6 flex items-center justify-center gap-3">
                <AcousticMeter level={micLevel} active={isRecording} />
                {isRecording && (
                  <span className="font-mono text-xs font-semibold text-orange-400">
                    {formattedRecSec}s
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  if (isRecording) {
                    void stopAndSendRecording();
                  } else {
                    void startRecording();
                  }
                }}
                className={`w-full max-w-xs min-h-[58px] rounded-2xl px-5 text-sm font-bold transition-all flex items-center justify-center gap-3 cursor-pointer shadow-lg ${
                  isRecording
                    ? 'bg-red-500 text-white hover:bg-red-400 shadow-red-500/20'
                    : 'bg-orange-500 text-zinc-950 hover:bg-orange-400 active:scale-[0.98] shadow-orange-500/20'
                }`}
              >
                {isRecording ? (
                  <>
                    <MicOff className="w-5 h-5" />
                    <span>Stop Live Mic ({formattedRecSec}s)</span>
                  </>
                ) : (
                  <>
                    <Mic className="w-5 h-5" />
                    <span>Speak Live Now</span>
                  </>
                )}
              </button>
              <p className="mt-2 text-xs text-zinc-400 text-center">
                {isUploading
                  ? 'Sending offline push alert...'
                  : isRecording
                    ? `Speaking live straight to ${targetSummary}`
                    : 'Tap once — plays live & pushes wake-up alert if closed'}
              </p>
            </div>
          ) : txMode === 'ptt' ? (
            <div className="flex flex-col items-center py-1 lg:py-3">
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
                  onContextMenu={(e) => e.preventDefault()}
                  style={{ touchAction: 'none' }}
                  aria-label="Hold to speak live"
                  className={`relative z-10 h-22 w-22 sm:h-24 sm:w-24 rounded-full flex flex-col items-center justify-center select-none transition-all cursor-pointer ${
                    isRecording
                      ? 'bg-orange-500 text-zinc-950 scale-95 shadow-lg shadow-orange-500/30'
                      : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border border-zinc-700 shadow-lg'
                  }`}
                >
                  <Mic className="w-7 h-7" />
                  <span className="mt-1 text-[11px] font-bold tracking-tight">
                    {isRecording ? `${formattedRecSec}s` : 'HOLD'}
                  </span>
                </button>
              </div>
              <p className="mt-2 text-xs text-zinc-400 text-center">
                {isUploading
                  ? 'Sending push wake-up...'
                  : isRecording
                    ? `Live to ${targetSummary}`
                    : 'Hold to speak live + send wake-up alert'}
              </p>
            </div>
          ) : txMode === 'note' ? (
            <div className="flex flex-col items-center py-2 lg:py-3">
              <div className="mb-2.5 h-6 flex items-center justify-center gap-3">
                <AcousticMeter level={micLevel} active={isRecording} />
                {isRecording && (
                  <span className="font-mono text-xs font-semibold text-orange-400">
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
                      className="min-h-[48px] min-w-[48px] h-14 w-14 rounded-2xl border border-zinc-700 bg-zinc-800 text-zinc-300 hover:bg-zinc-700 flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void stopAndSendRecording(false)}
                      className="flex-1 max-w-xs min-h-[56px] rounded-2xl bg-orange-500 px-5 text-sm font-bold text-zinc-950 hover:bg-orange-400 active:scale-[0.98] transition-all flex items-center justify-center gap-2.5 cursor-pointer"
                    >
                      <Send className="w-4 h-4" />
                      <span>Send Loud Alert ({formattedRecSec}s)</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => void startRecording()}
                    disabled={isUploading}
                    className="w-full max-w-xs min-h-[56px] rounded-2xl bg-orange-500 px-5 text-sm font-bold text-zinc-950 hover:bg-orange-400 active:scale-[0.98] transition-all flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-60"
                  >
                    <Mic className="w-5 h-5" />
                    <span>{isUploading ? 'Delivering...' : 'Record Loud Voice Alert'}</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center py-2 lg:py-4">
              <button
                type="button"
                onClick={() => void handleSendRing()}
                disabled={isUploading}
                className="w-full max-w-xs min-h-[58px] rounded-2xl bg-amber-500 px-5 text-sm font-bold text-zinc-950 hover:bg-amber-400 active:scale-[0.98] transition-all flex items-center justify-center gap-2.5 cursor-pointer shadow-lg shadow-amber-500/20 disabled:opacity-60"
              >
                <BellRing className="w-5 h-5" />
                <span>
                  {isUploading
                    ? 'Ringing...'
                    : ringSentNotice
                      ? ringSentNotice
                      : 'Ring Their Speaker Now'}
                </span>
              </button>
              <p className="mt-2 text-xs text-zinc-400 text-center">
                Plays an instant loud attention chime &amp; wakes closed phones
              </p>
            </div>
          )}
        </section>
      </main>

      <ChannelSheet
        open={identitySheetOpen}
        userId={currentUserId}
        displayName={currentDisplayName}
        channelCode={channelCode}
        onClose={() => setIdentitySheetOpen(false)}
        onApply={(nextName, nextChan) => {
          void handleUpdateProfile(nextName, nextChan);
        }}
        onLogout={() => void handleLogout()}
      />

      <UserDirectorySheet
        open={directoryOpen}
        onClose={() => setDirectoryOpen(false)}
        currentUserId={currentUserId}
        channelCode={channelCode}
        users={directoryUsers}
        targetType={targetType}
        targetUserId={targetUserId}
        onSelectTarget={(t, uid) => {
          setTargetType(t);
          setTargetUserId(uid || '');
        }}
      />

      <BackgroundGuideModal
        open={guideModalOpen}
        onClose={() => setGuideModalOpen(false)}
        audioArmed={audioArmed}
        wakeLockActive={wakeLockActive}
        pushSubscribed={pushSubscribed}
        pushPermission={pushPermission}
        pushError={pushError}
        boostLevel={boostLevel}
        onChangeBoost={(lvl) => {
          setBoostLevel(lvl);
          voiceEngine.setLoudnessBoost(lvl);
          void voiceEngine.playLoudTestTone();
        }}
        onTestSpeaker={() => {
          void voiceEngine.enableBackgroundSession(`@${currentUserId}`).then((ok) => {
            if (ok) setAudioArmed(true);
            void voiceEngine.playLoudTestTone();
          });
        }}
        onToggleAudioArmed={() => void toggleArmSpeaker()}
        onToggleWakeLock={() => void toggleWakeLock()}
        onEnablePush={() => void subscribePush()}
      />
    </div>
  );
}
