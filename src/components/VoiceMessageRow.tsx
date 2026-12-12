import React from 'react';
import { Bell, Download, Play, Radio, Square } from 'lucide-react';
import type { VoiceMessage } from '../types';

interface VoiceMessageRowProps {
  message: VoiceMessage;
  currentUserId: string;
  isPlaying: boolean;
  progress: number;
  onTogglePlay: (message: VoiceMessage) => void;
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(1, Math.round(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

// Deterministic per-sender color so who sent a voice is obvious at a glance.
const SENDER_COLORS = [
  '#f97316', '#06b6d4', '#8b5cf6', '#22c55e', '#ec4899',
  '#eab308', '#3b82f6', '#14b8a6', '#f43f5e', '#84cc16',
];

export function senderColor(senderId: string): string {
  let hash = 0;
  for (let i = 0; i < senderId.length; i++) {
    hash = (hash * 31 + senderId.charCodeAt(i)) >>> 0;
  }
  return SENDER_COLORS[hash % SENDER_COLORS.length];
}

function formatClock(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export const VoiceMessageRow: React.FC<VoiceMessageRowProps> = React.memo(({
  message,
  currentUserId,
  isPlaying,
  progress,
  onTogglePlay,
}) => {
  const isOwn = message.senderId === currentUserId;
  const accent = senderColor(message.senderId);
  const bars =
    message.waveform && message.waveform.length > 0
      ? message.waveform
      : [0.24, 0.48, 0.72, 0.35, 0.85, 0.62, 0.4, 0.75, 0.52, 0.3, 0.68, 0.9, 0.55, 0.38, 0.6, 0.44, 0.78, 0.5, 0.32, 0.65, 0.42, 0.28];

  const activeBarCutoff = Math.floor(progress * bars.length);

  const routeLabel =
    message.targetType === 'direct'
      ? message.targetUserId === currentUserId
        ? 'to You'
        : `to @${message.targetUserId}`
      : `in ${message.channelCode}`;

  return (
    <div
      className={`group flex items-center gap-2.5 rounded-xl border px-2.5 py-1.5 transition-colors ${
        isPlaying
          ? 'bg-orange-50/70 dark:bg-zinc-900'
          : isOwn
            ? 'bg-white dark:bg-zinc-900/70 hover:bg-zinc-50 dark:hover:bg-zinc-900'
            : 'bg-white dark:bg-zinc-900/95'
      }`}
      style={{
        borderColor: isPlaying ? accent : `${accent}66`,
        borderLeftWidth: 3,
        borderLeftColor: accent,
      }}
    >
      <button
        type="button"
        onClick={() => onTogglePlay(message)}
        aria-label={isPlaying ? `Stop voice from ${message.senderName}` : `Play voice from ${message.senderName}`}
        className={`min-h-[40px] min-w-[40px] h-10 w-10 shrink-0 rounded-lg flex items-center justify-center transition-all cursor-pointer active:scale-95 ${
          isPlaying
            ? 'bg-orange-500 text-zinc-950 shadow-sm shadow-orange-500/20'
            : isOwn
              ? 'bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 hover:bg-zinc-200 dark:hover:bg-zinc-700'
              : 'bg-orange-500/15 text-orange-600 dark:text-orange-400 hover:bg-orange-500/25'
        }`}
      >
        {isPlaying ? (
          <Square className="w-4 h-4 fill-current" />
        ) : (
          <Play className="w-4 h-4 fill-current translate-x-0.5" />
        )}
      </button>

      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0 text-[13px] leading-tight">
            <span className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">
              {isOwn ? `${message.senderName} (You)` : message.senderName}
            </span>
            <span
              className="font-mono text-[11px] font-semibold shrink-0"
              style={{ color: accent }}
            >
              @{message.senderId}
            </span>
            <span className="text-xs text-zinc-500 dark:text-zinc-400 truncate hidden sm:inline">
              {routeLabel}
            </span>
            {message.kind === 'live-archive' ? (
              <span title="Live Mic / Hold Speak clip" className="inline-flex items-center">
                <Radio className="w-3 h-3 text-orange-500 dark:text-orange-400 shrink-0" />
              </span>
            ) : (
              <span title="Voice Rec" className="inline-flex items-center">
                <Bell className="w-3 h-3 text-amber-500 dark:text-amber-400 shrink-0" />
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 text-[11px] leading-tight text-zinc-500 dark:text-zinc-400 font-mono shrink-0">
            <span>{formatDuration(message.durationMs)}</span>
            <span aria-hidden="true">·</span>
            <span>{formatClock(message.createdAt)}</span>
            {isOwn && message.targetType === 'direct' && (
              <span
                className={message.heardAt ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-zinc-400 dark:text-zinc-500'}
                title={message.heardAt ? `Heard ${formatClock(message.heardAt)}` : 'Delivered, not heard yet'}
              >
                {message.heardAt ? `✓✓ Heard ${formatClock(message.heardAt)}` : '✓ Delivered'}
              </span>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => onTogglePlay(message)}
          className="mt-1 w-full h-4 flex items-center gap-[2px] cursor-pointer focus:outline-none"
          aria-label="Waveform playback control"
        >
          {bars.map((amp, idx) => {
            const played = isPlaying && idx <= activeBarCutoff;
            const heightPct = Math.max(18, Math.round(amp * 100));
            return (
              <span
                key={idx}
                className={`flex-1 rounded-full transition-colors ${
                  played
                    ? 'bg-orange-500 dark:bg-orange-400'
                    : isPlaying
                      ? 'bg-zinc-300 dark:bg-zinc-700'
                      : isOwn
                        ? 'bg-zinc-300 dark:bg-zinc-600 group-hover:bg-zinc-400 dark:group-hover:bg-zinc-500'
                        : 'bg-orange-500/45 group-hover:bg-orange-500/70'
                }`}
                style={{ height: `${heightPct}%` }}
              />
            );
          })}
        </button>
      </div>
      <a
        href={`${message.audioUrl}${message.audioUrl.includes('?') ? '&' : '?'}download=1`}
        download
        aria-label="Download voice clip"
        title="Download voice"
        className="shrink-0 h-8 w-8 rounded-lg flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
        onClick={(e) => e.stopPropagation()}
      >
        <Download className="w-4 h-4" />
      </a>
    </div>
  );
});
