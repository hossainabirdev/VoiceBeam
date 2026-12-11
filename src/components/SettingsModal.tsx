import React, { useEffect, useState } from 'react';
import {
  Bell,
  BellOff,
  Check,
  CheckCircle2,
  Copy,
  Hash,
  LogOut,
  Moon,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sun,
  User,
  Volume2,
  X,
} from 'lucide-react';
import type { ThemeMode } from '../hooks/useTheme';
import {
  VoiceBeamNative,
  getNativePushSyncStatus,
  getStoredNativeTokens,
  isNativeCapacitor,
  retryUploadNativePushToken,
  type NativePushSyncState,
} from '../lib/nativeBridge';
import { PermissionsHubSection } from './PermissionsHubSection';

export interface LastFcmSendStatus {
  fcmSent: number;
  pushSent: number;
  targetLabel: string;
  kind: 'voice' | 'ring';
  at: number;
}

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  userId: string;
  displayName: string;
  channelCode: string;
  theme: ThemeMode;
  onSetTheme: (mode: ThemeMode) => void;
  boostLevel: number;
  onChangeBoost: (lvl: number) => void;
  audioArmed: boolean;
  onToggleAudioArmed: () => void;
  lockStandby: boolean;
  onToggleLockStandby: () => void;
  onTestSpeaker: () => void;
  autoClearPlayed: boolean;
  onToggleAutoClear: () => void;
  pushSubscribed: boolean;
  pushPermission: NotificationPermission | 'unsupported';
  pushError: string | null;
  onTogglePush: () => void;
  wakeLockActive: boolean;
  wakeLockError: string | null;
  onToggleWakeLock: () => void;
  lastFcmSend: LastFcmSendStatus | null;
  onSaveProfile: (displayName: string) => void;
  onLogout: () => void;
  onSubscribeWebPush?: () => Promise<boolean>;
  onOpenPermissionWizard?: () => void;
}

function formatClockTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  userId,
  displayName,
  channelCode,
  theme,
  onSetTheme,
  boostLevel,
  onChangeBoost,
  audioArmed,
  onToggleAudioArmed,
  lockStandby,
  onToggleLockStandby,
  onTestSpeaker,
  autoClearPlayed,
  onToggleAutoClear,
  pushSubscribed,
  pushPermission,
  pushError,
  onTogglePush,
  wakeLockActive,
  wakeLockError,
  onToggleWakeLock,
  lastFcmSend,
  onSaveProfile,
  onLogout,
  onSubscribeWebPush,
  onOpenPermissionWizard,
}) => {
  const [nameInput, setNameInput] = useState(displayName);
  const [copiedIdLink, setCopiedIdLink] = useState(false);
  const [copiedRoomLink, setCopiedRoomLink] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [fcmToken, setFcmToken] = useState<string | null>(null);
  const [fcmSyncState, setFcmSyncState] = useState<NativePushSyncState>('idle');
  const [retryingSync, setRetryingSync] = useState(false);

  const isNative = isNativeCapacitor();

  useEffect(() => {
    if (!open) return;

    setNameInput(displayName);
    setSavedNotice(false);
    setFcmToken(getStoredNativeTokens().fcmToken);
    setFcmSyncState(getNativePushSyncStatus().state);

    if (isNative) {
      void VoiceBeamNative.getFcmToken()
        .then((res) => {
          if (res?.token) {
            setFcmToken(res.token);
          }
        })
        .catch(() => {});
    }

    const onToken = () => {
      setFcmToken(getStoredNativeTokens().fcmToken);
    };
    const onSync = () => {
      setFcmSyncState(getNativePushSyncStatus().state);
    };
    window.addEventListener('voicebeam:fcm-token', onToken);
    window.addEventListener('voicebeam:fcm-sync', onSync);
    return () => {
      window.removeEventListener('voicebeam:fcm-token', onToken);
      window.removeEventListener('voicebeam:fcm-sync', onSync);
    };
  }, [open, displayName, isNative]);

  if (!open) return null;

  const directUrl = `${window.location.origin}/?to=${encodeURIComponent(userId)}`;
  const roomUrl = channelCode
    ? `${window.location.origin}/?channel=${encodeURIComponent(channelCode)}`
    : '';

  const handleCopyIdLink = async () => {
    try {
      await navigator.clipboard.writeText(directUrl);
      setCopiedIdLink(true);
      setTimeout(() => setCopiedIdLink(false), 1800);
    } catch {
      // ignore clipboard blocks
    }
  };

  const handleCopyRoomLink = async () => {
    if (!roomUrl) return;
    try {
      await navigator.clipboard.writeText(roomUrl);
      setCopiedRoomLink(true);
      setTimeout(() => setCopiedRoomLink(false), 1800);
    } catch {
      // ignore clipboard blocks
    }
  };

  const handleProfileSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = nameInput.trim().slice(0, 32) || userId;
    onSaveProfile(cleanName);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 1800);
  };

  const handleRetrySync = async () => {
    if (retryingSync) return;
    setRetryingSync(true);
    try {
      await retryUploadNativePushToken();
      setFcmToken(getStoredNativeTokens().fcmToken);
      setFcmSyncState(getNativePushSyncStatus().state);
    } finally {
      setRetryingSync(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 dark:bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-3xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-2xl text-zinc-950 dark:text-zinc-100 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 sm:py-4 border-b border-zinc-200 dark:border-zinc-800">
          <div className="min-w-0">
            <h2 className="font-display text-base sm:text-lg font-bold truncate">
              Settings &amp; Controls
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
              Account, alerts, permissions, audio, and privacy
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-zinc-500 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 active:scale-[0.95] transition-all cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3.5 sm:p-5 space-y-6 pb-safe">
          {/* Section 1: Account */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-orange-500 shrink-0" />
                <span>Account</span>
              </h3>
              <span className="font-mono text-xs font-semibold text-orange-600 dark:text-orange-400 truncate">
                @{userId}
              </span>
            </div>

            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-3.5 sm:p-4 space-y-3.5">
              {/* Theme Switcher */}
              <div className="flex items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-semibold">Appearance</p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Light or Dark display
                  </p>
                </div>
                <div className="grid grid-cols-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => onSetTheme('light')}
                    className={`min-h-[34px] px-2.5 sm:px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer active:scale-[0.97] transition-all ${
                      theme === 'light'
                        ? 'bg-orange-500 text-zinc-950'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-200'
                    }`}
                  >
                    <Sun className="w-3.5 h-3.5" />
                    <span>Light</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSetTheme('dark')}
                    className={`min-h-[34px] px-2.5 sm:px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer active:scale-[0.97] transition-all ${
                      theme === 'dark'
                        ? 'bg-orange-500 text-zinc-950'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-200'
                    }`}
                  >
                    <Moon className="w-3.5 h-3.5" />
                    <span>Dark</span>
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2.5 pt-2.5 border-t border-zinc-200 dark:border-zinc-800/80">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                    Shareable Friend Request Link
                  </p>
                  <p className="text-xs font-mono text-zinc-800 dark:text-zinc-200 truncate mt-0.5">
                    {directUrl}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyIdLink()}
                  className="min-h-[36px] px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-semibold text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 active:scale-[0.97] transition-all flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  {copiedIdLink ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-orange-500" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>

              {channelCode && (
                <div className="flex items-center justify-between gap-2.5 pt-2.5 border-t border-zinc-200 dark:border-zinc-800/80">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400 flex items-center gap-1">
                      <Hash className="w-3 h-3 text-orange-500" />
                      <span>Active Joined Channel</span>
                    </p>
                    <p className="text-xs font-mono font-semibold text-zinc-900 dark:text-zinc-100 truncate mt-0.5">
                      #{channelCode}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyRoomLink()}
                    className="min-h-[36px] px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 active:scale-[0.97] transition-all flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    {copiedRoomLink ? (
                      <Check className="w-3.5 h-3.5 text-orange-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedRoomLink ? 'Copied' : 'Copy Invite'}</span>
                  </button>
                </div>
              )}

              <form
                onSubmit={handleProfileSubmit}
                className="flex items-end gap-2 pt-2.5 border-t border-zinc-200 dark:border-zinc-800/80"
              >
                <div className="flex-1 min-w-0">
                  <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                    Display Name
                  </label>
                  <input
                    type="text"
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    maxLength={32}
                    required
                    className="w-full min-h-[40px] rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-zinc-950 dark:text-zinc-100 focus:border-orange-500 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  className="min-h-[40px] px-3.5 rounded-xl bg-orange-500 text-xs font-bold text-zinc-950 hover:bg-orange-400 active:scale-[0.97] transition-all shrink-0 cursor-pointer"
                >
                  {savedNotice ? 'Saved!' : 'Save'}
                </button>
              </form>
            </div>
          </section>

          {/* Section 2: Push & Wake Alerts */}
          <section className="space-y-3">
            <h3 className="font-display text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
              <Bell className="w-3.5 h-3.5 text-orange-500 shrink-0" />
              <span>Push &amp; Wake Alerts</span>
            </h3>

            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-3.5 sm:p-4 space-y-3.5">
              {isNative ? (
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        {fcmToken ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        ) : (
                          <ShieldAlert className="w-3.5 h-3.5 text-red-500 shrink-0" />
                        )}
                        <p className="text-sm font-semibold">Closed-App Push (FCM)</p>
                      </div>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 leading-snug break-all">
                        {fcmToken
                          ? `Device token: ${fcmToken.slice(0, 14)}…`
                          : 'No FCM token yet — closed-app voice/ring cannot reach this phone.'}
                      </p>
                    </div>
                    <span
                      className={`min-h-[30px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center shrink-0 ${
                        fcmToken
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-red-500/15 text-red-700 dark:text-red-300'
                      }`}
                    >
                      {fcmToken ? 'Registered' : 'Missing'}
                    </span>
                  </div>

                  {/* Server-Verified FCM Registration Status + Tap-to-Retry */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-2">
                    <span
                      className={`text-xs font-semibold ${
                        fcmSyncState === 'confirmed'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : fcmSyncState === 'pending'
                            ? 'text-zinc-600 dark:text-zinc-300'
                            : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {retryingSync || fcmSyncState === 'pending'
                        ? 'Server: checking...'
                        : fcmSyncState === 'confirmed'
                          ? 'Server: confirmed'
                          : 'Server: not confirmed'}
                    </span>

                    <button
                      type="button"
                      disabled={retryingSync}
                      onClick={() => void handleRetrySync()}
                      className={`min-h-[30px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 active:scale-[0.97] transition-all cursor-pointer disabled:opacity-60 ${
                        fcmSyncState === 'confirmed'
                          ? 'border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                          : 'bg-orange-500 text-zinc-950 hover:bg-orange-400'
                      }`}
                    >
                      <RefreshCw className={`w-3 h-3 ${retryingSync ? 'animate-spin' : ''}`} />
                      <span>
                        {fcmSyncState === 'confirmed' ? 'Re-sync' : 'Tap to retry'}
                      </span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">Closed-App Web Push</p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Permission: <span className="font-mono">{pushPermission}</span>
                    </p>
                    {pushError && (
                      <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">{pushError}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={onTogglePush}
                    className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer active:scale-[0.97] transition-all shrink-0 ${
                      pushSubscribed
                        ? 'bg-orange-500 text-zinc-950'
                        : 'border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200'
                    }`}
                  >
                    {pushSubscribed ? <Bell className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />}
                    <span>{pushSubscribed ? 'Enabled' : 'Enable'}</span>
                  </button>
                </div>
              )}

              {/* Last Send fcmSent Readout */}
              <div className="pt-2.5 border-t border-zinc-200 dark:border-zinc-800/80 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                    Last Outgoing FCM Delivery
                  </p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                    {lastFcmSend
                      ? `${lastFcmSend.kind === 'ring' ? 'Ring' : 'Voice'} to ${lastFcmSend.targetLabel} · ${formatClockTime(lastFcmSend.at)}`
                      : 'Send a voice clip or ring to see server fcmSent count'}
                  </p>
                </div>
                <span
                  className={`min-h-[28px] px-2.5 rounded-lg font-mono text-xs font-semibold inline-flex items-center shrink-0 ${
                    !lastFcmSend
                      ? 'bg-zinc-200/80 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400'
                      : lastFcmSend.fcmSent > 0
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {lastFcmSend ? `fcmSent: ${lastFcmSend.fcmSent}` : 'No send'}
                </span>
              </div>

              {/* Keep Screen Awake */}
              <div className="pt-2.5 border-t border-zinc-200 dark:border-zinc-800/80 flex items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-semibold">Keep Screen Awake</p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Prevents screen sleep while VoiceBeam is open
                  </p>
                  {wakeLockError && (
                    <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">
                      {wakeLockError}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onToggleWakeLock}
                  className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold cursor-pointer active:scale-[0.97] transition-all shrink-0 ${
                    wakeLockActive
                      ? 'bg-orange-500 text-zinc-950'
                      : 'border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200'
                  }`}
                >
                  {wakeLockActive ? 'On' : 'Off'}
                </button>
              </div>

              {/* Lock-Screen Standby */}
              <div className="pt-2.5 border-t border-zinc-200 dark:border-zinc-800/80 flex items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-semibold">Lock-Screen Standby</p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {isNative
                      ? 'Keeps audio session alive when locked (FCM still wakes closed apps)'
                      : 'Keeps audio session alive when locked (Web Push still wakes closed apps)'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onToggleLockStandby}
                  className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold cursor-pointer active:scale-[0.97] transition-all shrink-0 ${
                    lockStandby
                      ? 'bg-orange-500 text-zinc-950'
                      : 'border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200'
                  }`}
                >
                  {lockStandby ? 'Standby On' : 'Battery Saver'}
                </button>
              </div>
            </div>
          </section>

          {/* Section 3: Permissions */}
          <PermissionsHubSection
            open={open}
            onSubscribeWebPush={onSubscribeWebPush}
            onOpenWizard={onOpenPermissionWizard}
          />

          {/* Section 4: Audio & Loudness */}
          <section className="space-y-3">
            <h3 className="font-display text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
              <Volume2 className="w-3.5 h-3.5 text-orange-500 shrink-0" />
              <span>Audio &amp; Loudness</span>
            </h3>

            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-3.5 sm:p-4 space-y-3.5">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">Loudness Boost</p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Amplifies incoming voice audio on device speakers
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onTestSpeaker}
                    className="min-h-[34px] rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 text-xs font-semibold text-orange-600 dark:text-orange-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 active:scale-[0.97] transition-all cursor-pointer shrink-0"
                  >
                    Test Sound
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { label: 'Normal 1.5x', val: 1.5 },
                    { label: 'Loud 2.5x', val: 2.5 },
                    { label: 'Max 3.5x', val: 3.5 },
                  ].map((opt) => (
                    <button
                      key={opt.val}
                      type="button"
                      onClick={() => onChangeBoost(opt.val)}
                      className={`min-h-[38px] px-1 rounded-xl border text-[11px] sm:text-xs font-semibold active:scale-[0.97] transition-all cursor-pointer whitespace-nowrap ${
                        Math.abs(boostLevel - opt.val) < 0.2
                          ? 'border-orange-500 bg-orange-500/15 text-orange-700 dark:text-orange-200'
                          : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-2.5 border-t border-zinc-200 dark:border-zinc-800/80 flex items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-semibold">Live Speaker Auto-Play</p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Auto-plays incoming live voice and alerts while the app is open
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onToggleAudioArmed}
                  className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer active:scale-[0.97] transition-all shrink-0 ${
                    audioArmed
                      ? 'bg-orange-500 text-zinc-950'
                      : 'border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200'
                  }`}
                >
                  {audioArmed ? 'Loud On' : 'Muted'}
                </button>
              </div>
            </div>
          </section>

          {/* Section 5: Privacy & Auto-Clear */}
          <section className="space-y-3">
            <h3 className="font-display text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-orange-500 shrink-0" />
              <span>Privacy &amp; Auto-Clear</span>
            </h3>

            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-3.5 sm:p-4 space-y-3.5">
              <div className="flex items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-semibold">Auto-clear after playback</p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Hide incoming clips locally right after they finish playing
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onToggleAutoClear}
                  className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer active:scale-[0.97] transition-all shrink-0 ${
                    autoClearPlayed
                      ? 'bg-orange-500 text-zinc-950'
                      : 'border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200'
                  }`}
                >
                  {autoClearPlayed ? 'On' : 'Off'}
                </button>
              </div>

              <div className="pt-2.5 border-t border-zinc-200 dark:border-zinc-800/80 flex items-start gap-2.5 text-xs text-zinc-600 dark:text-zinc-400">
                <ShieldCheck className="w-4 h-4 text-orange-500 shrink-0 mt-0.5" />
                <p>
                  <strong>Strict Privacy &amp; Auto-Clear:</strong> Accounts are searchable only by exact real <span className="font-mono">@username</span>, voice unlocks only after a friend request is accepted, and private channels are only joined via exact full name.
                </p>
              </div>
            </div>
          </section>

          <button
            type="button"
            onClick={() => {
              onClose();
              onLogout();
            }}
            className="w-full min-h-[46px] rounded-xl border border-red-300 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 text-sm font-semibold text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/60 active:scale-[0.98] flex items-center justify-center gap-2 transition-all cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out of @{userId}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
