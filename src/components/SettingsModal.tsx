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
  ShieldAlert,
  ShieldCheck,
  Sun,
  User,
  Volume2,
  X,
} from 'lucide-react';
import type { ThemeMode } from '../hooks/useTheme';
import { getStoredNativeTokens, isNativeCapacitor } from '../lib/nativeBridge';
import { PermissionsHubSection } from './PermissionsHubSection';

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
  onToggleWakeLock: () => void;
  onSaveProfile: (displayName: string) => void;
  onLogout: () => void;
  onSubscribeWebPush?: () => Promise<boolean>;
  onOpenPermissionWizard?: () => void;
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
  onToggleWakeLock,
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

  useEffect(() => {
    if (open) {
      setNameInput(displayName);
      setSavedNotice(false);
      // Token is stored at login; read it fresh every time Settings opens.
      setFcmToken(getStoredNativeTokens().fcmToken);
    }
  }, [open, displayName]);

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

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 dark:bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-3xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-2xl text-zinc-950 dark:text-zinc-100 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 flex items-center justify-between gap-4 px-5 py-4 border-b border-zinc-200 dark:border-zinc-800">
          <div>
            <h2 className="font-display text-lg font-bold">Settings &amp; Controls</h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Account, appearance, speaker boost, and push wake-up
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-zinc-500 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* Section 1: Account & Direct Invite */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-orange-500" />
                <span>Account &amp; Private Username</span>
              </h3>
              <span className="font-mono text-xs font-semibold text-orange-600 dark:text-orange-400">
                @{userId}
              </span>
            </div>

            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-4 space-y-3.5">
              <div className="flex items-center justify-between gap-3">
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
                  className="min-h-[38px] px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-semibold text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-1.5 shrink-0 cursor-pointer"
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
                <div className="flex items-center justify-between gap-3 pt-2 border-t border-zinc-200 dark:border-zinc-800/80">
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
                    className="min-h-[38px] px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-1.5 shrink-0 cursor-pointer"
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
                className="flex items-end gap-2.5 pt-2 border-t border-zinc-200 dark:border-zinc-800/80"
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
                    className="w-full min-h-[42px] rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-zinc-950 dark:text-zinc-100 focus:border-orange-500 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  className="min-h-[42px] px-4 rounded-xl bg-orange-500 text-xs font-bold text-zinc-950 hover:bg-orange-400 shrink-0 cursor-pointer"
                >
                  {savedNotice ? 'Saved!' : 'Save Name'}
                </button>
              </form>
            </div>
          </section>

          {/* Section 2: Appearance & Speaker */}
          <section className="space-y-3">
            <h3 className="font-display text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
              <Volume2 className="w-3.5 h-3.5 text-orange-500" />
              <span>Theme &amp; Speaker Audio</span>
            </h3>

            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-4 space-y-4">
              {/* Theme Mode */}
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold">Appearance Theme</p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Switch between Light and Dark mode
                  </p>
                </div>
                <div className="grid grid-cols-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-1">
                  <button
                    type="button"
                    onClick={() => onSetTheme('light')}
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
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
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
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

              {/* Loudness Boost */}
              <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800/80 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold">Loudness Boost</p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Amplifies incoming voice audio on device speakers
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onTestSpeaker}
                    className="min-h-[34px] rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 text-xs font-semibold text-orange-600 dark:text-orange-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer shrink-0"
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
                      className={`min-h-[38px] rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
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

              {/* Speaker Standby & Auto-Clear */}
              <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800/80 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold">Live Speaker Auto-Play</p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Automatically plays incoming live voice and alerts while the app is open
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onToggleAudioArmed}
                    className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer shrink-0 ${
                      audioArmed
                        ? 'bg-orange-500 text-zinc-950'
                        : 'border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200'
                    }`}
                  >
                    {audioArmed ? 'Loud On' : 'Muted'}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold">Lock-Screen Standby</p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      {isNativeCapacitor()
                        ? 'Keeps audio session alive when locked (off by default to save battery; FCM push still wakes closed apps)'
                        : 'Keeps audio session alive when locked (off by default to save battery; Web Push still wakes closed apps)'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onToggleLockStandby}
                    className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer shrink-0 ${
                      lockStandby
                        ? 'bg-orange-500 text-zinc-950'
                        : 'border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200'
                    }`}
                  >
                    {lockStandby ? 'Standby On' : 'Battery Saver'}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold">Auto-clear after playback</p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Hide incoming clips locally right after they finish playing
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onToggleAutoClear}
                    className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer shrink-0 ${
                      autoClearPlayed
                        ? 'bg-orange-500 text-zinc-950'
                        : 'border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200'
                    }`}
                  >
                    {autoClearPlayed ? 'On' : 'Off'}
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* Section 3: Background Push, Wake Lock & Privacy */}
          <section className="space-y-3">
            <h3 className="font-display text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-orange-500" />
              <span>Wake Alerts &amp; Privacy</span>
            </h3>

            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-4 space-y-3.5">
              {isNativeCapacitor() ? (
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      {fcmToken ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      ) : (
                        <ShieldAlert className="w-3.5 h-3.5 text-red-500 shrink-0" />
                      )}
                      <p className="text-sm font-semibold">Closed-App Push Wake Alerts (FCM)</p>
                    </div>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 leading-snug">
                      {fcmToken
                        ? `Native push token registered — ${fcmToken.slice(0, 12)}… (voice/ring reaches this phone even when closed)`
                        : 'No push token yet — closed-app voice/ring cannot reach this phone. Sign out and sign in again.'}
                    </p>
                  </div>
                  <span
                    className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold flex items-center shrink-0 ${
                      fcmToken
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-red-500/15 text-red-700 dark:text-red-300'
                    }`}
                  >
                    {fcmToken ? 'Registered' : 'Missing'}
                  </span>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold">Closed-App Push Wake Alerts</p>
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
                    className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0 ${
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

              <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800/80 flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold">Keep Screen Awake</p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Prevents screen sleep while monitoring inbox live
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onToggleWakeLock}
                  className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer shrink-0 ${
                    wakeLockActive
                      ? 'bg-orange-500 text-zinc-950'
                      : 'border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200'
                  }`}
                >
                  {wakeLockActive ? 'Screen Awake' : 'Keep On'}
                </button>
              </div>

              <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800/80 flex items-start gap-2.5 text-xs text-zinc-600 dark:text-zinc-400">
                <ShieldCheck className="w-4 h-4 text-orange-500 shrink-0 mt-0.5" />
                <p>
                  <strong>Strict Privacy &amp; Auto-Clear:</strong> Accounts are searchable only by exact real <span className="font-mono">@username</span>, voice unlocks only after a friend request is accepted, and private channels are only joined via exact full name. Clips auto-clear right after playback.
                </p>
              </div>
            </div>
          </section>

          {/* Section 4: Permissions Hub */}
          <PermissionsHubSection
            onSubscribeWebPush={onSubscribeWebPush}
            onOpenWizard={onOpenPermissionWizard}
          />

          <button
            type="button"
            onClick={() => {
              onClose();
              onLogout();
            }}
            className="w-full min-h-[46px] rounded-xl border border-red-300 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 text-sm font-semibold text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/60 flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out of @{userId}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
