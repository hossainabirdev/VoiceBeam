import React, { useEffect, useState } from 'react';
import {
  Check,
  Hash,
  LogOut,
  MessageSquare,
  Plus,
  Search,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  ChannelSummary,
  FriendRequestEntry,
  UserDirectoryEntry,
  UserLookupResult,
  VoiceMessage,
  VoiceTargetType,
} from '../types';

interface ContactInboxPanelProps {
  currentUserId: string;
  channelCode: string;
  friends: UserDirectoryEntry[];
  incomingRequests: FriendRequestEntry[];
  outgoingRequests: FriendRequestEntry[];
  channels: ChannelSummary[];
  messages: VoiceMessage[];
  targetType: VoiceTargetType;
  targetUserId: string;
  prefillLookupId?: string;
  prefillChannelCode?: string;
  onSelectTarget: (type: VoiceTargetType, targetId: string) => void;
  onLookupUser: (userId: string) => Promise<{ user?: UserLookupResult; error?: string }>;
  onSendFriendRequest: (userId: string) => Promise<{ ok: boolean; status?: string; error?: string }>;
  onAcceptFriendRequest: (userId: string) => Promise<{ ok: boolean; error?: string }>;
  onDeclineFriendRequest: (userId: string) => Promise<void>;
  onRemoveFriend: (userId: string) => Promise<void>;
  onCreateChannel: (code: string) => Promise<{ ok: boolean; channelCode?: string; error?: string }>;
  onJoinChannel: (code: string) => Promise<{ ok: boolean; channelCode?: string; error?: string }>;
  onLeaveChannel: (code: string) => Promise<void>;
}

function formatShortTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export const ContactInboxPanel: React.FC<ContactInboxPanelProps> = ({
  currentUserId,
  channelCode,
  friends,
  incomingRequests,
  outgoingRequests,
  channels,
  messages,
  targetType,
  targetUserId,
  prefillLookupId,
  prefillChannelCode,
  onSelectTarget,
  onLookupUser,
  onSendFriendRequest,
  onAcceptFriendRequest,
  onDeclineFriendRequest,
  onRemoveFriend,
  onCreateChannel,
  onJoinChannel,
  onLeaveChannel,
}) => {
  const [searchId, setSearchId] = useState('');
  const [searching, setSearching] = useState(false);
  const [requestBusy, setRequestBusy] = useState(false);
  const [lookupResult, setLookupResult] = useState<UserLookupResult | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackOk, setFeedbackOk] = useState<string | null>(null);

  const [showChannelForm, setShowChannelForm] = useState(false);
  const [channelInput, setChannelInput] = useState('');
  const [channelBusy, setChannelBusy] = useState(false);
  const [channelError, setChannelError] = useState<string | null>(null);

  const normalizeInputId = (raw: string) =>
    raw
      .trim()
      .toUpperCase()
      .replace(/^@+/, '')
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 20);

  const normalizeInputChannel = (raw: string) =>
    raw
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '')
      .slice(0, 24);

  useEffect(() => {
    if (!prefillLookupId) return;
    const clean = normalizeInputId(prefillLookupId);
    if (!clean || clean === currentUserId) return;
    setSearchId(clean);
    setFeedbackError(null);
    setFeedbackOk(null);
    void onLookupUser(clean).then((res) => {
      if (res.user) {
        setLookupResult(res.user);
      } else {
        setFeedbackError(res.error || `No account exists with exact username @${clean}.`);
      }
    });
  }, [prefillLookupId, currentUserId, onLookupUser]);

  useEffect(() => {
    if (!prefillChannelCode) return;
    const clean = normalizeInputChannel(prefillChannelCode);
    if (!clean) return;
    setChannelInput(clean);
    setShowChannelForm(true);
  }, [prefillChannelCode]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeInputId(searchId);
    setFeedbackError(null);
    setFeedbackOk(null);
    setLookupResult(null);

    if (clean.length < 3) {
      setFeedbackError('Enter the exact real username (at least 3 characters).');
      return;
    }
    if (clean === currentUserId) {
      setFeedbackError('That is your own username.');
      return;
    }

    const existingFriend = friends.find((f) => f.userId === clean);
    if (existingFriend) {
      onSelectTarget('direct', existingFriend.userId);
      setSearchId('');
      return;
    }

    setSearching(true);
    try {
      const res = await onLookupUser(clean);
      if (res.user) {
        setLookupResult(res.user);
      } else {
        setFeedbackError(res.error || `No account exists with exact username @${clean}.`);
      }
    } finally {
      setSearching(false);
    }
  };

  const handleSendRequest = async (uid: string) => {
    setRequestBusy(true);
    setFeedbackError(null);
    setFeedbackOk(null);
    try {
      const res = await onSendFriendRequest(uid);
      if (!res.ok) {
        setFeedbackError(res.error || 'Could not send friend request.');
        return;
      }
      if (res.status === 'accepted') {
        setLookupResult(null);
        setSearchId('');
        onSelectTarget('direct', uid);
      } else {
        setLookupResult((prev) =>
          prev ? { ...prev, relationStatus: 'outgoing_pending' } : prev
        );
        setFeedbackOk(`Friend request sent to @${uid}. Voice unlocks after they accept.`);
      }
    } finally {
      setRequestBusy(false);
    }
  };

  const handleAcceptLookup = async (uid: string) => {
    setRequestBusy(true);
    setFeedbackError(null);
    try {
      const res = await onAcceptFriendRequest(uid);
      if (res.ok) {
        setLookupResult(null);
        setSearchId('');
        onSelectTarget('direct', uid);
      } else {
        setFeedbackError(res.error || 'Could not accept friend request.');
      }
    } finally {
      setRequestBusy(false);
    }
  };

  const handleCancelOrDeclineLookup = async (uid: string) => {
    setRequestBusy(true);
    try {
      await onDeclineFriendRequest(uid);
      setLookupResult((prev) => (prev ? { ...prev, relationStatus: 'none' } : prev));
      setFeedbackOk(null);
    } finally {
      setRequestBusy(false);
    }
  };

  const handleChannelSubmit = async (mode: 'join' | 'create') => {
    const clean = normalizeInputChannel(channelInput);
    setChannelError(null);
    if (mode === 'create' && clean.length < 4) {
      setChannelError('Channel name must be 4–24 characters (letters, numbers, or -).');
      return;
    }
    if (mode === 'join' && clean.length < 3) {
      setChannelError('Enter the exact full channel name.');
      return;
    }

    setChannelBusy(true);
    try {
      const res = mode === 'create' ? await onCreateChannel(clean) : await onJoinChannel(clean);
      if (!res.ok) {
        setChannelError(res.error || 'Could not open channel.');
        return;
      }
      setChannelInput('');
      setShowChannelForm(false);
      onSelectTarget('channel', res.channelCode || clean);
    } finally {
      setChannelBusy(false);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Exact Real Username Search */}
      <div className="shrink-0 p-4 border-b border-zinc-200 dark:border-zinc-800/80 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-sm font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <Users className="w-4 h-4 text-orange-500" />
            <span>Private Friends &amp; Rooms</span>
          </h2>
          <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
            {friends.length} {friends.length === 1 ? 'friend' : 'friends'}
          </span>
        </div>

        <form onSubmit={handleSearch} className="flex items-center gap-2">
          <div className="flex-1 min-w-0 flex items-center rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 focus-within:border-orange-500">
            <span className="pl-3 font-mono text-xs font-bold text-orange-600 dark:text-orange-400">
              @
            </span>
            <input
              type="text"
              value={searchId}
              onChange={(e) => {
                setSearchId(e.target.value.toUpperCase());
                setFeedbackError(null);
                setFeedbackOk(null);
              }}
              placeholder="Exact username (e.g. USER_01)"
              maxLength={20}
              aria-label="Search exact real username"
              className="w-full min-h-[42px] bg-transparent px-1.5 py-2 font-mono text-xs font-semibold text-zinc-950 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={searching}
            className="min-h-[42px] px-3.5 rounded-xl bg-zinc-900 dark:bg-zinc-800 text-xs font-semibold text-white dark:text-zinc-100 hover:bg-zinc-800 dark:hover:bg-zinc-700 flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-60"
          >
            <Search className="w-3.5 h-3.5" />
            <span>{searching ? 'Finding...' : 'Find'}</span>
          </button>
        </form>

        {feedbackError && (
          <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-500/30 rounded-xl px-3 py-2">
            {feedbackError}
          </p>
        )}

        {feedbackOk && (
          <p className="text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-500/30 rounded-xl px-3 py-2">
            {feedbackOk}
          </p>
        )}

        {lookupResult && (
          <div className="flex items-center justify-between gap-2.5 rounded-xl border border-orange-500/50 bg-orange-50 dark:bg-orange-500/10 px-3 py-2.5">
            <div className="min-w-0">
              <p className="text-xs font-bold text-zinc-950 dark:text-zinc-100 truncate">
                {lookupResult.displayName}
              </p>
              <p className="font-mono text-[11px] text-orange-600 dark:text-orange-400">
                @{lookupResult.userId} ·{' '}
                {lookupResult.relationStatus === 'accepted'
                  ? lookupResult.online
                    ? 'Friend · Online'
                    : 'Friend'
                  : lookupResult.relationStatus === 'outgoing_pending'
                    ? 'Request Pending'
                    : lookupResult.relationStatus === 'incoming_pending'
                      ? 'Sent You Request'
                      : 'Exact Match Found'}
              </p>
            </div>

            {lookupResult.relationStatus === 'accepted' ? (
              <button
                type="button"
                onClick={() => {
                  onSelectTarget('direct', lookupResult.userId);
                  setLookupResult(null);
                  setSearchId('');
                }}
                className="min-h-[36px] px-3 rounded-lg bg-orange-500 text-xs font-bold text-zinc-950 hover:bg-orange-400 flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <UserCheck className="w-3.5 h-3.5" />
                <span>Open Voice</span>
              </button>
            ) : lookupResult.relationStatus === 'outgoing_pending' ? (
              <button
                type="button"
                disabled={requestBusy}
                onClick={() => void handleCancelOrDeclineLookup(lookupResult.userId)}
                className="min-h-[36px] px-3 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 shrink-0 cursor-pointer disabled:opacity-60"
              >
                Cancel Request
              </button>
            ) : lookupResult.relationStatus === 'incoming_pending' ? (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={requestBusy}
                  onClick={() => void handleAcceptLookup(lookupResult.userId)}
                  className="min-h-[36px] px-3 rounded-lg bg-orange-500 text-xs font-bold text-zinc-950 hover:bg-orange-400 cursor-pointer disabled:opacity-60"
                >
                  Accept
                </button>
                <button
                  type="button"
                  disabled={requestBusy}
                  onClick={() => void handleCancelOrDeclineLookup(lookupResult.userId)}
                  aria-label="Decline request"
                  className="min-h-[36px] min-w-[36px] rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={requestBusy}
                onClick={() => void handleSendRequest(lookupResult.userId)}
                className="min-h-[36px] px-3 rounded-lg bg-orange-500 text-xs font-bold text-zinc-950 hover:bg-orange-400 flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-60"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>{requestBusy ? 'Sending...' : 'Add Friend'}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Scrollable Requests, Friends & Private Channels */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-4">
        {/* Incoming Friend Requests */}
        {incomingRequests.length > 0 && (
          <div className="space-y-1.5">
            <p className="px-1 text-[11px] font-bold uppercase tracking-wider text-orange-600 dark:text-orange-400">
              Friend Requests ({incomingRequests.length})
            </p>
            {incomingRequests.map((req) => (
              <div
                key={req.userId}
                className="flex items-center justify-between gap-2 rounded-2xl border border-orange-500/40 bg-orange-50/80 dark:bg-orange-500/10 px-3 py-2.5"
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold text-zinc-950 dark:text-zinc-100 truncate">
                    {req.displayName}
                  </p>
                  <p className="font-mono text-[11px] text-orange-600 dark:text-orange-400">
                    @{req.userId} wants to talk
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void onAcceptFriendRequest(req.userId).then((r) => r.ok && onSelectTarget('direct', req.userId))}
                    className="min-h-[34px] px-2.5 rounded-xl bg-orange-500 text-xs font-bold text-zinc-950 hover:bg-orange-400 flex items-center gap-1 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Accept</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void onDeclineFriendRequest(req.userId)}
                    aria-label={`Decline @${req.userId}`}
                    className="min-h-[34px] min-w-[34px] rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-500 hover:text-red-600 dark:hover:text-red-400 flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Sent Pending Requests */}
        {outgoingRequests.length > 0 && (
          <div className="space-y-1.5">
            <p className="px-1 text-[11px] font-bold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
              Pending Approval ({outgoingRequests.length})
            </p>
            {outgoingRequests.map((req) => (
              <div
                key={req.userId}
                className="flex items-center justify-between gap-2 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/60 px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-200 truncate">
                    {req.displayName}{' '}
                    <span className="font-mono text-orange-600 dark:text-orange-400">
                      @{req.userId}
                    </span>
                  </p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Waiting for accept before voice unlocks
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void onDeclineFriendRequest(req.userId)}
                  className="min-h-[30px] px-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 text-[11px] font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 shrink-0 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Accepted Friends */}
        <div className="space-y-1.5">
          <p className="px-1 text-[11px] font-bold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
            Accepted Friends
          </p>
          {friends.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-zinc-300 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/50 p-4 text-center space-y-1.5">
              <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                No accepted friends yet
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                Search someone&apos;s exact <span className="font-mono">@username</span> above and send a friend request. Voice unlocks once they accept.
              </p>
            </div>
          ) : (
            friends.map((u) => {
              const active = targetType === 'direct' && targetUserId === u.userId;
              const threadMsgs = messages.filter(
                (m) =>
                  m.targetType === 'direct' &&
                  ((m.senderId === currentUserId && m.targetUserId === u.userId) ||
                    (m.senderId === u.userId && m.targetUserId === currentUserId))
              );
              const lastMsg = threadMsgs[threadMsgs.length - 1];

              return (
                <div
                  key={u.userId}
                  className={`group flex items-center gap-2 rounded-2xl border transition-colors ${
                    active
                      ? 'border-orange-500 bg-orange-50 dark:bg-orange-500/15'
                      : 'border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-zinc-950/70 hover:bg-zinc-50 dark:hover:bg-zinc-900'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectTarget('direct', u.userId)}
                    className="flex-1 min-w-0 flex items-center justify-between gap-2.5 px-3.5 py-3 text-left cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-bold text-zinc-950 dark:text-zinc-100 truncate">
                          {u.displayName}
                        </span>
                        <span className="font-mono text-xs text-orange-600 dark:text-orange-400 shrink-0">
                          @{u.userId}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400 truncate">
                        {lastMsg
                          ? `${lastMsg.senderId === currentUserId ? 'You' : u.displayName}: ${Math.max(1, Math.round(lastMsg.durationMs / 1000))}s voice`
                          : u.isTalking
                            ? 'Speaking live now'
                            : u.online
                              ? 'Online now'
                              : u.hasPush
                                ? 'Push alerts ready'
                                : 'Offline'}
                      </p>
                    </div>

                    <div className="flex flex-col items-end shrink-0 gap-0.5">
                      {lastMsg && (
                        <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                          {formatShortTime(lastMsg.createdAt)}
                        </span>
                      )}
                      <span
                        className={`text-[11px] font-medium ${
                          u.isTalking || u.online
                            ? 'text-orange-600 dark:text-orange-400'
                            : 'text-zinc-400 dark:text-zinc-500'
                        }`}
                      >
                        {u.isTalking ? 'Live' : u.online ? 'Online' : `${threadMsgs.length} clips`}
                      </span>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => void onRemoveFriend(u.userId)}
                    aria-label={`Unfriend @${u.userId}`}
                    className="mr-2 min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Private Channels (Create or Exact Full Name Join Only) */}
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between px-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
              Private Channels ({channels.length})
            </p>
            <button
              type="button"
              onClick={() => {
                setShowChannelForm((v) => !v);
                setChannelError(null);
              }}
              className="text-xs font-semibold text-orange-600 dark:text-orange-400 hover:underline flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{showChannelForm ? 'Close' : 'Join / Create'}</span>
            </button>
          </div>

          {showChannelForm && (
            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-3 space-y-2.5">
              <div className="flex items-center rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 focus-within:border-orange-500">
                <Hash className="w-3.5 h-3.5 text-orange-500 ml-3 shrink-0" />
                <input
                  type="text"
                  value={channelInput}
                  onChange={(e) => {
                    setChannelInput(e.target.value.toUpperCase());
                    setChannelError(null);
                  }}
                  maxLength={24}
                  placeholder="Exact full channel name"
                  aria-label="Exact full channel name"
                  className="w-full min-h-[40px] bg-transparent px-2 py-1.5 font-mono text-xs font-semibold uppercase text-zinc-950 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:outline-none"
                />
              </div>

              {channelError && (
                <p className="text-xs text-amber-700 dark:text-amber-300">{channelError}</p>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={channelBusy}
                  onClick={() => void handleChannelSubmit('join')}
                  className="min-h-[38px] rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-semibold text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-60"
                >
                  Join Exact
                </button>
                <button
                  type="button"
                  disabled={channelBusy}
                  onClick={() => void handleChannelSubmit('create')}
                  className="min-h-[38px] rounded-xl bg-orange-500 text-xs font-bold text-zinc-950 hover:bg-orange-400 cursor-pointer disabled:opacity-60"
                >
                  Create New
                </button>
              </div>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Channels stay hidden—no one can browse or auto-enter without the exact name.
              </p>
            </div>
          )}

          {channels.length === 0 ? (
            !showChannelForm && (
              <div className="rounded-2xl border border-dashed border-zinc-300 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/50 p-3.5 text-center space-y-1">
                <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  No joined channels
                </p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Tap <strong>Join / Create</strong> above to create a room or join by exact full name.
                </p>
              </div>
            )
          ) : (
            channels.map((ch) => {
              const active = targetType === 'channel' && channelCode === ch.code;
              const chMsgs = messages.filter(
                (m) => m.targetType === 'channel' && m.channelCode === ch.code
              );
              const lastChMsg = chMsgs[chMsgs.length - 1];

              return (
                <div
                  key={ch.code}
                  className={`flex items-center gap-2 rounded-2xl border transition-colors ${
                    active
                      ? 'border-orange-500 bg-orange-50 dark:bg-orange-500/15'
                      : 'border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-zinc-950/70 hover:bg-zinc-50 dark:hover:bg-zinc-900'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectTarget('channel', ch.code)}
                    className="flex-1 min-w-0 flex items-center justify-between gap-2.5 px-3.5 py-2.5 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center shrink-0">
                        <Hash className="w-4 h-4 text-orange-500" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-zinc-950 dark:text-zinc-100 truncate">
                          {ch.code}
                        </p>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                          {lastChMsg
                            ? `${lastChMsg.senderName}: ${Math.max(1, Math.round(lastChMsg.durationMs / 1000))}s voice`
                            : `${ch.memberCount} ${ch.memberCount === 1 ? 'member' : 'members'}`}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 text-xs font-mono text-zinc-500 dark:text-zinc-400 shrink-0">
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>{chMsgs.length}</span>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => void onLeaveChannel(ch.code)}
                    aria-label={`Leave channel #${ch.code}`}
                    title="Leave channel"
                    className="mr-2 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer shrink-0"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
