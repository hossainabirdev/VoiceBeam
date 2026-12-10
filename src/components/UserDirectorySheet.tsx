import React, { useState } from 'react';
import { Bell, Globe, Radio, Search, UserCheck, Users, X } from 'lucide-react';
import type { UserDirectoryEntry, VoiceTargetType } from '../types';

interface UserDirectorySheetProps {
  open: boolean;
  onClose: () => void;
  currentUserId: string;
  channelCode: string;
  users: UserDirectoryEntry[];
  targetType: VoiceTargetType;
  targetUserId: string;
  onSelectTarget: (type: VoiceTargetType, userId?: string) => void;
}

export const UserDirectorySheet: React.FC<UserDirectorySheetProps> = ({
  open,
  onClose,
  currentUserId,
  channelCode,
  users,
  targetType,
  targetUserId,
  onSelectTarget,
}) => {
  const [query, setQuery] = useState('');

  if (!open) return null;

  const otherUsers = users.filter((u) => u.userId !== currentUserId);
  const filtered = otherUsers.filter((u) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      u.userId.toLowerCase().includes(q) ||
      u.displayName.toLowerCase().includes(q)
    );
  });

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm sm:p-4">
      <div className="w-full max-w-md max-h-[85vh] flex flex-col rounded-t-3xl sm:rounded-3xl border border-zinc-800 bg-zinc-900 p-5 shadow-2xl">
        <div className="w-10 h-1.5 bg-zinc-700 rounded-full mx-auto mb-3 sm:hidden" />

        <div className="flex items-center justify-between gap-3 shrink-0">
          <div>
            <h2 className="font-display text-lg font-bold text-zinc-100">
              Select Voice Recipient
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Choose Everyone, a Channel, or a specific User ID
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close user directory"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Broadcast & Channel Quick Options */}
        <div className="mt-4 grid grid-cols-2 gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              onSelectTarget('all');
              onClose();
            }}
            className={`min-h-[52px] flex items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
              targetType === 'all'
                ? 'border-orange-500 bg-orange-500/15 text-orange-200'
                : 'border-zinc-800 bg-zinc-950/70 text-zinc-200 hover:bg-zinc-800'
            }`}
          >
            <Globe className="w-4 h-4 text-orange-400 shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-semibold truncate">Everyone</div>
              <div className="text-[11px] text-zinc-400 truncate">All connected phones</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectTarget('channel');
              onClose();
            }}
            className={`min-h-[52px] flex items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
              targetType === 'channel'
                ? 'border-orange-500 bg-orange-500/15 text-orange-200'
                : 'border-zinc-800 bg-zinc-950/70 text-zinc-200 hover:bg-zinc-800'
            }`}
          >
            <Radio className="w-4 h-4 text-orange-400 shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-semibold truncate">{channelCode}</div>
              <div className="text-[11px] text-zinc-400 truncate">Channel group</div>
            </div>
          </button>
        </div>

        {/* Search User ID */}
        <div className="mt-4 relative shrink-0">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by User ID or name..."
            className="w-full min-h-[44px] rounded-xl border border-zinc-800 bg-zinc-950 pl-10 pr-3.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-orange-500 focus:outline-none"
          />
        </div>

        {/* Direct User List */}
        <div className="mt-3 flex-1 min-h-0 overflow-y-auto space-y-2 pr-0.5">
          {filtered.length === 0 ? (
            <div className="py-8 text-center">
              <Users className="w-6 h-6 text-zinc-600 mx-auto mb-2" />
              <p className="text-xs text-zinc-400">
                No other User IDs found yet.
              </p>
              <p className="text-[11px] text-zinc-500 mt-1">
                Open VoiceBeam on another phone to see their ID appear here live.
              </p>
            </div>
          ) : (
            filtered.map((user) => {
              const selected =
                targetType === 'direct' && targetUserId === user.userId;
              return (
                <button
                  key={user.userId}
                  type="button"
                  onClick={() => {
                    onSelectTarget('direct', user.userId);
                    onClose();
                  }}
                  className={`w-full min-h-[56px] flex items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                    selected
                      ? 'border-orange-500 bg-orange-500/15'
                      : 'border-zinc-800 bg-zinc-950/60 hover:bg-zinc-800/80'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-zinc-100 truncate">
                        {user.displayName}
                      </span>
                      <span className="font-mono text-xs text-orange-400 shrink-0">
                        @{user.userId}
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-400 mt-0.5 flex items-center gap-1.5">
                      <span>{user.online ? 'Online now' : 'Offline'}</span>
                      {user.hasPush && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1">
                            <Bell className="w-3 h-3 text-orange-400" />
                            Push ready
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  {selected && (
                    <UserCheck className="w-4 h-4 text-orange-400 shrink-0" />
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
