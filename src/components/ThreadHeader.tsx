import React from 'react';
import { ArrowLeft, Ear, Hash, Trash2 } from 'lucide-react';
import type { ChannelSummary, UserDirectoryEntry, VoiceTargetType } from '../types';

export interface ThreadHeaderProps {
  targetType: VoiceTargetType;
  selectedFriend: UserDirectoryEntry | undefined;
  selectedChannel: ChannelSummary | undefined;
  displayWsStatus: 'connecting' | 'connected' | 'reconnecting';
  audioArmed: boolean;
  scopedMessageCount: number;
  onBack: () => void;
  onClearThread: () => void;
}

export const ThreadHeader = React.memo(function ThreadHeader(props: ThreadHeaderProps) {
  const { targetType, selectedFriend, selectedChannel, displayWsStatus, audioArmed, scopedMessageCount, onBack, onClearThread } = props;
  return (
    <div className="shrink-0 px-3 sm:px-5 py-2.5 sm:py-3 border-b border-zinc-200 dark:border-zinc-800/80 flex items-center justify-between gap-2 bg-white dark:bg-zinc-950/40">
      <div className="min-w-0 flex items-center gap-2">
        <button
          type="button"
          onClick={onBack}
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
        {scopedMessageCount > 0 && (
          <button
            type="button"
            onClick={() => void onClearThread()}
            aria-label="Clear conversation clips"
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-zinc-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 active:scale-[0.95] transition-all cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );
});
