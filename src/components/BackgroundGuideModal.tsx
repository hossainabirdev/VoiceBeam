import React from 'react';
import { BellRing, Lock, Smartphone, Volume2, X } from 'lucide-react';
import type { PushPermissionState } from '../hooks/useWebPush';

interface BackgroundGuideModalProps {
  open: boolean;
  onClose: () => void;
  audioArmed: boolean;
  wakeLockActive: boolean;
  pushSubscribed: boolean;
  pushPermission: PushPermissionState;
  pushError: string | null;
  boostLevel: number;
  onChangeBoost: (level: number) => void;
  onTestSpeaker: () => void;
  onToggleAudioArmed: () => void;
  onToggleWakeLock: () => void;
  onEnablePush: () => void;
}

export const BackgroundGuideModal: React.FC<BackgroundGuideModalProps> = ({
  open,
  onClose,
  audioArmed,
  wakeLockActive,
  pushSubscribed,
  pushPermission,
  pushError,
  boostLevel,
  onChangeBoost,
  onTestSpeaker,
  onToggleAudioArmed,
  onToggleWakeLock,
  onEnablePush,
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm sm:p-4">
      <div className="w-full max-w-lg max-h-[88vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl">
        <div className="w-10 h-1.5 bg-zinc-700 rounded-full mx-auto mb-4 sm:hidden" />

        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-bold text-zinc-100">
              Background &amp; Screen-Off Modes
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              How instant voice delivery works when locked or closed
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close background guide"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="mt-5 space-y-3">
          <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <Volume2 className="w-5 h-5 text-orange-400 shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-sm font-semibold text-zinc-100">
                    1. Screen-Off Instant Speaker Mode
                  </h3>
                  <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
                    Keeps an active OS Media Session so incoming live voice &amp; voice messages play out loud automatically even when you lock the screen or switch apps.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onToggleAudioArmed}
                className={`min-h-[44px] px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  audioArmed
                    ? 'bg-orange-500 text-zinc-950'
                    : 'bg-zinc-800 text-zinc-200 hover:bg-zinc-700'
                }`}
              >
                {audioArmed ? 'Armed' : 'Arm Speaker'}
              </button>
            </div>

            <div className="mt-3 pt-3 border-t border-zinc-800/80 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center rounded-xl bg-zinc-900 p-1 border border-zinc-800">
                {[
                  { label: 'Normal', val: 1.5 },
                  { label: 'Loud', val: 2.5 },
                  { label: 'Max', val: 3.5 },
                ].map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => onChangeBoost(opt.val)}
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      Math.abs(boostLevel - opt.val) < 0.2
                        ? 'bg-orange-500 text-zinc-950'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={onTestSpeaker}
                className="min-h-[38px] px-3 rounded-xl border border-zinc-700 bg-zinc-900 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                Test Speaker
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <BellRing className="w-5 h-5 text-orange-400 shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-sm font-semibold text-zinc-100">
                    2. App-Closed Web Push Wake-Up
                  </h3>
                  <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
                    When the app is completely closed, our Service Worker wakes your device via high-priority Web Push with vibration &amp; sound, pre-caches the voice clip, and plays it on tap.
                  </p>
                  {pushError && (
                    <p className="text-xs text-amber-400 mt-1.5">{pushError}</p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={onEnablePush}
                disabled={pushSubscribed}
                className={`min-h-[44px] px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  pushSubscribed
                    ? 'bg-zinc-800 text-orange-400'
                    : 'bg-orange-500 text-zinc-950 hover:bg-orange-400'
                }`}
              >
                {pushSubscribed
                  ? 'Active'
                  : pushPermission === 'denied'
                    ? 'Blocked'
                    : 'Enable Push'}
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <Lock className="w-5 h-5 text-zinc-400 shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-sm font-semibold text-zinc-100">
                    3. Keep Screen Awake (Optional)
                  </h3>
                  <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
                    Prevents the display from sleeping while using VoiceBeam as a desk or dashboard walkie-talkie.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onToggleWakeLock}
                className={`min-h-[44px] px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  wakeLockActive
                    ? 'bg-orange-500 text-zinc-950'
                    : 'bg-zinc-800 text-zinc-200 hover:bg-zinc-700'
                }`}
              >
                {wakeLockActive ? 'Awake On' : 'Keep Awake'}
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-800/80 bg-zinc-950/40 p-3.5 flex items-start gap-3">
            <Smartphone className="w-4 h-4 text-zinc-400 shrink-0 mt-0.5" />
            <p className="text-xs text-zinc-400 leading-relaxed">
              Browser note: Mobile operating systems block unprompted audio playback if the app process is killed from memory. Keep VoiceBeam Armed in background for automatic screen-off voice playback, or rely on Web Push alerts when fully closed.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="mt-5 w-full min-h-[44px] rounded-xl bg-zinc-800 py-2.5 text-sm font-semibold text-zinc-100 hover:bg-zinc-700 transition-colors cursor-pointer"
        >
          Done
        </button>
      </div>
    </div>
  );
};
