import React, { useEffect, useState } from 'react';
import {
  BellRing,
  Check,
  ChevronDown,
  Hash,
  LogOut,
  MessageSquare,
  Mic,
  Plus,
  Radio,
  Search,
  Shield,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { ToggleSwitch } from './ToggleSwitch';
import type {
  ChannelInvite,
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
  activeRingUserId?: string;
  isUploading?: boolean;
  prefillLookupId?: string;
  prefillChannelCode?: string;
  onSelectTarget: (type: VoiceTargetType, targetId: string) => void;
  onQuickVoice: (userId: string) => void;
  onQuickRing: (
    userId: string
  ) => Promise<{ ok: boolean; status?: string; stopped?: boolean; error?: string }>;
  onQuickLive: (userId: string) => void;
  onLookupUser: (userId: string) => Promise<{ user?: UserLookupResult; error?: string }>;
  onSendFriendRequest: (userId: string) => Promise<{ ok: boolean; status?: string; error?: string }>;
  onAcceptFriendRequest: (userId: string) => Promise<{ ok: boolean; error?: string }>;
  onDeclineFriendRequest: (userId: string) => Promise<void>;
  onRemoveFriend: (userId: string) => Promise<void>;
  onCreateChannel: (code: string) => Promise<{ ok: boolean; channelCode?: string; error?: string }>;
  onJoinChannel: (
    code: string
  ) => Promise<{ ok: boolean; channelCode?: string; pending?: boolean; error?: string }>;
  onLeaveChannel: (code: string) => Promise<void>;
  myChannelInvites?: ChannelInvite[];
  onRefreshChannels?: () => Promise<void>;
  onChannelAdminAction?: (
    action: 'kick' | 'role' | 'invite' | 'respond' | 'mode' | 'delete',
    payload: Record<string, string>
  ) => Promise<{ ok: boolean; channelCode?: string; error?: string }>;
}

function getInitials(displayName: string, userId: string): string {
  const source = (displayName || userId || '?').trim();
  const words = source.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0] || ''}${words[1][0] || ''}`.toUpperCase();
  }
  const clean = source.replace(/[^a-zA-Z0-9]/g, '');
  if (clean.length >= 2) return clean.slice(0, 2).toUpperCase();
  return (clean[0] || userId[0] || '?').toUpperCase();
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

function formatLastSeen(user: UserDirectoryEntry, nowMs: number): string {
  if (user.isTalking || user.online) {
    return 'Active now';
  }
  const ts = Number(user.lastSeenAt || 0);
  if (!Number.isFinite(ts) || ts <= 0) {
    return 'Last seen —';
  }
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return 'Last seen just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Last seen ${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `Last seen ${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `Last seen ${diffDays}d ago`;
  try {
    return `Last seen ${new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric' })}`;
  } catch {
    return 'Last seen earlier';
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
  activeRingUserId,
  isUploading = false,
  prefillLookupId,
  prefillChannelCode,
  onSelectTarget,
  onQuickVoice,
  onQuickRing,
  onQuickLive,
  onLookupUser,
  onSendFriendRequest,
  onAcceptFriendRequest,
  onDeclineFriendRequest,
  onRemoveFriend,
  onCreateChannel,
  onJoinChannel,
  onLeaveChannel,
  myChannelInvites = [],
  onRefreshChannels,
  onChannelAdminAction,
}) => {
  const [searchId, setSearchId] = useState('');
  const [searching, setSearching] = useState(false);
  const [requestBusyId, setRequestBusyId] = useState<string | null>(null);
  const [ringBusyId, setRingBusyId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [confirmLeaveCode, setConfirmLeaveCode] = useState<string | null>(null);
  const [lookupResult, setLookupResult] = useState<UserLookupResult | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackOk, setFeedbackOk] = useState<string | null>(null);

  const [manageCode, setManageCode] = useState<string | null>(null);
  const [inviteInputs, setInviteInputs] = useState<Record<string, string>>({});
  const [adminBusy, setAdminBusy] = useState(false);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [adminOk, setAdminOk] = useState<string | null>(null);
  const [confirmKickKey, setConfirmKickKey] = useState<string | null>(null);
  const [confirmDeleteCode, setConfirmDeleteCode] = useState<string | null>(null);

  const [showChannelForm, setShowChannelForm] = useState(false);
  const [channelInput, setChannelInput] = useState('');
  const [channelBusy, setChannelBusy] = useState(false);
  const [channelError, setChannelError] = useState<string | null>(null);

  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30000);
    return () => window.clearInterval(timer);
  }, []);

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

  const showTimedOk = (msg: string) => {
    setFeedbackError(null);
    setFeedbackOk(msg);
  };

  const handleClearSearch = () => {
    setSearchId('');
    setLookupResult(null);
    setFeedbackError(null);
    setFeedbackOk(null);
  };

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
    setRequestBusyId(uid);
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
        showTimedOk(`Friend request sent to @${uid}. Voice unlocks after they accept.`);
      }
    } finally {
      setRequestBusyId(null);
    }
  };

  const handleAcceptRequest = async (uid: string) => {
    setRequestBusyId(uid);
    setFeedbackError(null);
    try {
      const res = await onAcceptFriendRequest(uid);
      if (res.ok) {
        if (lookupResult?.userId === uid) {
          setLookupResult(null);
          setSearchId('');
        }
        onSelectTarget('direct', uid);
      } else {
        setFeedbackError(res.error || 'Could not accept friend request.');
      }
    } finally {
      setRequestBusyId(null);
    }
  };

  const handleDeclineOrCancel = async (uid: string, fromLookup = false) => {
    setRequestBusyId(uid);
    setFeedbackError(null);
    try {
      await onDeclineFriendRequest(uid);
      if (fromLookup || lookupResult?.userId === uid) {
        setLookupResult((prev) =>
          prev && prev.userId === uid ? { ...prev, relationStatus: 'none' } : prev
        );
      }
      setFeedbackOk(null);
    } finally {
      setRequestBusyId(null);
    }
  };

  const handleRingClick = async (uid: string) => {
    if (ringBusyId) return;
    setRingBusyId(uid);
    setFeedbackError(null);
    try {
      const res = await onQuickRing(uid);
      if (!res.ok) {
        setFeedbackError(res.error || `Could not ring @${uid}.`);
      } else if (res.status) {
        showTimedOk(res.status);
      }
    } finally {
      setRingBusyId(null);
    }
  };

  const handleConfirmRemoveFriend = async (uid: string) => {
    setRequestBusyId(uid);
    try {
      await onRemoveFriend(uid);
      setConfirmRemoveId((curr) => (curr === uid ? null : curr));
    } finally {
      setRequestBusyId(null);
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
      if ('pending' in res && res.pending) {
        showTimedOk(`Join request sent to #${clean}. An admin must approve it.`);
        return;
      }
      onSelectTarget('channel', res.channelCode || clean);
    } finally {
      setChannelBusy(false);
    }
  };

  const handleConfirmLeaveChannel = async (code: string) => {
    setChannelBusy(true);
    try {
      await onLeaveChannel(code);
      setConfirmLeaveCode((curr) => (curr === code ? null : curr));
    } finally {
      setChannelBusy(false);
    }
  };

  const runChannelAdminAction = async (
    action: 'kick' | 'role' | 'invite' | 'respond' | 'mode' | 'delete',
    payload: Record<string, string>,
    okMsg?: string
  ) => {
    if (!onChannelAdminAction) return;
    setAdminBusy(true);
    setAdminError(null);
    setAdminOk(null);
    try {
      const res = await onChannelAdminAction(action, payload);
      if (!res.ok) {
        setAdminError(res.error || 'Channel action failed.');
        return;
      }
      if (okMsg) setAdminOk(okMsg);
      setConfirmKickKey(null);
      setConfirmDeleteCode(null);
    } finally {
      setAdminBusy(false);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* 1. Search Bar First */}
      <div className="shrink-0 p-3 sm:p-4 border-b border-zinc-200 dark:border-zinc-800/80 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-sm font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-2 min-w-0">
            <Users className="w-4 h-4 text-orange-500 shrink-0" />
            <span className="truncate">Voice Inbox</span>
          </h2>
          <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 shrink-0 tabular-nums">
            {friends.length} {friends.length === 1 ? 'friend' : 'friends'} · {channels.length}{' '}
            {channels.length === 1 ? 'room' : 'rooms'}
          </p>
        </div>

        <form onSubmit={handleSearch} className="flex items-center gap-2">
          <div className="flex-1 min-w-0 flex items-center rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 focus-within:border-orange-500">
            <span className="pl-2.5 sm:pl-3 font-mono text-xs font-bold text-orange-600 dark:text-orange-400 select-none">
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
              placeholder="Find @username"
              maxLength={20}
              aria-label="Search exact real username"
              className="w-full min-h-[42px] bg-transparent px-1.5 py-2 font-mono text-xs font-semibold text-zinc-950 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:outline-none"
            />
            {(searchId.length > 0 || lookupResult) && (
              <button
                type="button"
                onClick={handleClearSearch}
                aria-label="Clear username search"
                className="min-h-[36px] min-w-[36px] mr-0.5 flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <button
            type="submit"
            disabled={searching}
            className="min-h-[42px] px-3 sm:px-3.5 rounded-xl bg-zinc-900 dark:bg-zinc-800 text-xs font-semibold text-white dark:text-zinc-100 hover:bg-zinc-800 dark:hover:bg-zinc-700 active:scale-[0.97] transition-all flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-60"
          >
            <Search className="w-3.5 h-3.5" />
            <span>{searching ? 'Finding...' : 'Find'}</span>
          </button>
        </form>

        {feedbackError && (
          <div className="flex items-center justify-between gap-2 text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-500/30 rounded-xl px-3 py-2">
            <span className="min-w-0">{feedbackError}</span>
            <button
              type="button"
              onClick={() => setFeedbackError(null)}
              aria-label="Dismiss notice"
              className="shrink-0 text-amber-600 dark:text-amber-300 hover:opacity-75 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {feedbackOk && (
          <div className="flex items-center justify-between gap-2 text-xs text-orange-800 dark:text-orange-200 bg-orange-50 dark:bg-orange-500/15 border border-orange-300 dark:border-orange-500/35 rounded-xl px-3 py-2">
            <span className="min-w-0 font-medium">{feedbackOk}</span>
            <button
              type="button"
              onClick={() => setFeedbackOk(null)}
              aria-label="Dismiss status"
              className="shrink-0 text-orange-600 dark:text-orange-300 hover:opacity-75 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {lookupResult && (
          <div className="flex items-center justify-between gap-2.5 rounded-2xl border border-orange-500/50 bg-orange-50 dark:bg-orange-500/10 p-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-orange-500/20 border border-orange-500/40 text-orange-700 dark:text-orange-300 font-display text-xs font-extrabold flex items-center justify-center shrink-0">
                {getInitials(lookupResult.displayName, lookupResult.userId)}
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-zinc-950 dark:text-zinc-100 truncate">
                  {lookupResult.displayName}
                </p>
                <p className="font-mono text-[11px] text-orange-600 dark:text-orange-400 truncate">
                  @{lookupResult.userId} ·{' '}
                  {lookupResult.relationStatus === 'accepted'
                    ? lookupResult.online
                      ? 'Friend · Online'
                      : 'Friend'
                    : lookupResult.relationStatus === 'outgoing_pending'
                      ? 'Request Pending'
                      : lookupResult.relationStatus === 'incoming_pending'
                        ? 'Sent You Request'
                        : 'Account Found'}
                </p>
              </div>
            </div>

            {lookupResult.relationStatus === 'accepted' ? (
              <button
                type="button"
                onClick={() => {
                  onSelectTarget('direct', lookupResult.userId);
                  handleClearSearch();
                }}
                className="min-h-[38px] px-3 rounded-xl bg-orange-500 text-xs font-bold text-zinc-950 hover:bg-orange-400 flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <UserCheck className="w-3.5 h-3.5" />
                <span>Open</span>
              </button>
            ) : lookupResult.relationStatus === 'outgoing_pending' ? (
              <button
                type="button"
                disabled={requestBusyId === lookupResult.userId}
                onClick={() => void handleDeclineOrCancel(lookupResult.userId, true)}
                className="min-h-[38px] px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 shrink-0 cursor-pointer disabled:opacity-60"
              >
                Cancel
              </button>
            ) : lookupResult.relationStatus === 'incoming_pending' ? (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={requestBusyId === lookupResult.userId}
                  onClick={() => void handleAcceptRequest(lookupResult.userId)}
                  className="min-h-[38px] px-3 rounded-xl bg-orange-500 text-xs font-bold text-zinc-950 hover:bg-orange-400 cursor-pointer disabled:opacity-60"
                >
                  Accept
                </button>
                <button
                  type="button"
                  disabled={requestBusyId === lookupResult.userId}
                  onClick={() => void handleDeclineOrCancel(lookupResult.userId, true)}
                  aria-label="Decline friend request"
                  className="min-h-[38px] min-w-[38px] rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 flex items-center justify-center cursor-pointer disabled:opacity-60"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={requestBusyId === lookupResult.userId}
                onClick={() => void handleSendRequest(lookupResult.userId)}
                className="min-h-[38px] px-3 rounded-xl bg-orange-500 text-xs font-bold text-zinc-950 hover:bg-orange-400 flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-60"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>{requestBusyId === lookupResult.userId ? 'Sending...' : 'Add Friend'}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* 2. Scrollable Serial Inbox: Friend Requests -> Friends List -> Private Channels */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-4">
        {/* Pending Friend Requests (Incoming + Outgoing) */}
        {(incomingRequests.length > 0 || outgoingRequests.length > 0) && (
          <div className="space-y-2">
            {incomingRequests.length > 0 && (
              <div className="space-y-1.5">
                <p className="px-1 text-[11px] font-bold uppercase tracking-wider text-orange-600 dark:text-orange-400">
                  Friend Requests ({incomingRequests.length})
                </p>
                {incomingRequests.map((req) => (
                  <div
                    key={req.userId}
                    className="flex items-center justify-between gap-2 rounded-2xl border border-orange-500/40 bg-orange-50/80 dark:bg-orange-500/10 p-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-orange-500/20 border border-orange-500/40 text-orange-700 dark:text-orange-300 font-display text-xs font-extrabold flex items-center justify-center shrink-0">
                        {getInitials(req.displayName, req.userId)}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-zinc-950 dark:text-zinc-100 truncate">
                          {req.displayName}
                        </p>
                        <p className="font-mono text-[11px] text-orange-600 dark:text-orange-400 truncate">
                          @{req.userId} · Wants to talk
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={requestBusyId === req.userId}
                        onClick={() => void handleAcceptRequest(req.userId)}
                        className="min-h-[36px] px-2.5 rounded-xl bg-orange-500 text-xs font-bold text-zinc-950 hover:bg-orange-400 active:scale-[0.97] transition-all flex items-center gap-1 cursor-pointer disabled:opacity-60"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Accept</span>
                      </button>
                      <button
                        type="button"
                        disabled={requestBusyId === req.userId}
                        onClick={() => void handleDeclineOrCancel(req.userId)}
                        aria-label={`Decline @${req.userId}`}
                        className="min-h-[36px] min-w-[36px] rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-500 hover:text-red-600 dark:hover:text-red-400 flex items-center justify-center cursor-pointer disabled:opacity-60"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {outgoingRequests.length > 0 && (
              <div className="space-y-1.5">
                <p className="px-1 text-[11px] font-bold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                  Sent Requests ({outgoingRequests.length})
                </p>
                {outgoingRequests.map((req) => (
                  <div
                    key={req.userId}
                    className="flex items-center justify-between gap-2 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/60 p-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 font-display text-xs font-bold flex items-center justify-center shrink-0">
                        {getInitials(req.displayName, req.userId)}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-200 truncate">
                          {req.displayName}{' '}
                          <span className="font-mono text-orange-600 dark:text-orange-400">
                            @{req.userId}
                          </span>
                        </p>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                          Pending approval
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={requestBusyId === req.userId}
                      onClick={() => void handleDeclineOrCancel(req.userId)}
                      className="min-h-[34px] px-2.5 rounded-xl border border-zinc-300 dark:border-zinc-700 text-[11px] font-semibold text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 shrink-0 cursor-pointer disabled:opacity-60"
                    >
                      Cancel
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 3. Friends List — Consistent Layout Per Friend */}
        <div className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
              Friends ({friends.length})
            </p>
            {friends.length > 0 && (
              <p className="text-[11px] text-zinc-400 dark:text-zinc-500 tabular-nums">
                {friends.filter((f) => f.online || f.isTalking).length} online
              </p>
            )}
          </div>

          {friends.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-zinc-300 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/50 p-4 text-center space-y-1.5">
              <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                No accepted friends yet
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                Search someone&apos;s exact <span className="font-mono">@username</span> above to add
                them. Quick Voice, Ring, and Live controls unlock here once accepted.
              </p>
            </div>
          ) : (
            friends.map((u) => {
              const active = targetType === 'direct' && targetUserId === u.userId;
              const isRinging = activeRingUserId === u.userId;
              const isRingBusy = ringBusyId === u.userId;
              const isConfirmingRemove = confirmRemoveId === u.userId;

              const threadMsgs = messages.filter(
                (m) =>
                  m.targetType === 'direct' &&
                  ((m.senderId === currentUserId && m.targetUserId === u.userId) ||
                    (m.senderId === u.userId && m.targetUserId === currentUserId))
              );
              const lastMsg = threadMsgs[threadMsgs.length - 1];

              const statusLabel = u.isTalking
                ? 'Speaking live'
                : u.online
                  ? 'Online'
                  : 'Offline';
              const lastSeenLabel = formatLastSeen(u, nowMs);

              return (
                <div
                  key={u.userId}
                  className={`rounded-2xl border p-3 space-y-2.5 transition-colors ${
                    active
                      ? 'border-orange-500 bg-orange-50/75 dark:bg-orange-500/12'
                      : 'border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-zinc-950/70'
                  }`}
                >
                  {/* Row Identity: Avatar + Name + Online Status + Last Seen + Unfriend */}
                  <div className="flex items-start gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectTarget('direct', u.userId)}
                      className="flex-1 min-w-0 flex items-start gap-2.5 text-left cursor-pointer rounded-xl p-0.5 -m-0.5 hover:bg-zinc-100/70 dark:hover:bg-zinc-900/60 active:scale-[0.99] transition-all"
                    >
                      <div
                        className={`w-10 h-10 rounded-xl border font-display text-xs font-extrabold flex items-center justify-center shrink-0 ${
                          u.isTalking
                            ? 'bg-orange-500 text-zinc-950 border-orange-400'
                            : u.online
                              ? 'bg-orange-500/15 text-orange-600 dark:text-orange-400 border-orange-500/40'
                              : 'bg-zinc-100 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800'
                        }`}
                      >
                        {getInitials(u.displayName, u.userId)}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 min-w-0">
                          <span className="font-display text-sm font-bold text-zinc-950 dark:text-zinc-100 truncate max-w-full">
                            {u.displayName}
                          </span>
                          <span className="font-mono text-[11px] font-semibold text-orange-600 dark:text-orange-400 truncate max-w-full">
                            @{u.userId}
                          </span>
                        </div>

                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] tabular-nums">
                          <span
                            className={`font-semibold ${
                              u.isTalking || u.online
                                ? 'text-orange-600 dark:text-orange-400'
                                : 'text-zinc-500 dark:text-zinc-400'
                            }`}
                          >
                            {statusLabel}
                          </span>
                          <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">
                            ·
                          </span>
                          <span className="text-zinc-500 dark:text-zinc-400">{lastSeenLabel}</span>
                        </div>

                        <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400 truncate tabular-nums">
                          {lastMsg
                            ? `${lastMsg.senderId === currentUserId ? 'You' : u.displayName}: ${Math.max(1, Math.round(lastMsg.durationMs / 1000))}s voice · ${formatShortTime(lastMsg.createdAt)}${threadMsgs.length > 1 ? ` · ${threadMsgs.length} clips` : ''}`
                            : u.hasPush
                              ? 'Wake-up push ready · Tap to open thread'
                              : 'Tap to open voice thread'}
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setConfirmRemoveId((curr) => (curr === u.userId ? null : u.userId))
                      }
                      aria-label={`Remove @${u.userId}`}
                      title={`Remove @${u.userId}`}
                      className={`min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl transition-colors cursor-pointer shrink-0 ${
                        isConfirmingRemove
                          ? 'bg-red-500/15 text-red-600 dark:text-red-400'
                          : 'text-zinc-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {isConfirmingRemove && (
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-red-300 dark:border-red-500/40 bg-red-50 dark:bg-red-950/40 px-2.5 py-2">
                      <span className="text-[11px] font-medium text-red-700 dark:text-red-300 truncate">
                        Remove @{u.userId}?
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={requestBusyId === u.userId}
                          onClick={() => void handleConfirmRemoveFriend(u.userId)}
                          className="min-h-[32px] px-2.5 rounded-lg bg-red-600 text-[11px] font-bold text-white hover:bg-red-500 cursor-pointer disabled:opacity-60"
                        >
                          {requestBusyId === u.userId ? 'Removing...' : 'Remove'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRemoveId(null)}
                          className="min-h-[32px] px-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Quick Actions in Consistent Order: Voice (Primary), Ring (Secondary), Live (Secondary) */}
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      disabled={isUploading}
                      onClick={() => onQuickVoice(u.userId)}
                      className="min-h-[42px] px-2 rounded-xl bg-orange-500 hover:bg-orange-400 text-zinc-950 text-xs font-bold active:scale-[0.97] transition-all flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer shadow-xs shadow-orange-500/15 disabled:opacity-60"
                    >
                      <Mic className="w-3.5 h-3.5 shrink-0" />
                      <span>Voice</span>
                    </button>

                    <button
                      type="button"
                      disabled={(isUploading && !isRinging) || isRingBusy}
                      onClick={() => void handleRingClick(u.userId)}
                      className={`min-h-[42px] px-2 rounded-xl border text-xs font-semibold active:scale-[0.97] transition-all flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60 ${
                        isRinging
                          ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300 font-bold'
                          : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                      }`}
                    >
                      {isRinging ? (
                        <>
                          <X className="w-3.5 h-3.5 shrink-0" />
                          <span>Stop</span>
                        </>
                      ) : (
                        <>
                          <BellRing className="w-3.5 h-3.5 text-orange-500 shrink-0" />
                          <span>{isRingBusy ? 'Ringing...' : 'Ring'}</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={isUploading}
                      onClick={() => onQuickLive(u.userId)}
                      className="min-h-[42px] px-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-semibold active:scale-[0.97] transition-all flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60"
                    >
                      <Radio className="w-3.5 h-3.5 text-orange-500 shrink-0" />
                      <span>Live</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* 3b. Channel Invites */}
        {myChannelInvites.length > 0 && (
          <div className="space-y-2 pt-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 dark:text-zinc-500 px-1">
              Channel Invites ({myChannelInvites.length})
            </p>
            {myChannelInvites.map((inv) => (
              <div
                key={inv.code}
                className="rounded-2xl border border-orange-300 dark:border-orange-500/40 bg-orange-50/70 dark:bg-orange-500/10 p-2.5 space-y-2"
              >
                <p className="text-xs text-zinc-800 dark:text-zinc-200 min-w-0">
                  <span className="font-bold">#{inv.code}</span>{' '}
                  <span className="text-zinc-500 dark:text-zinc-400">
                    invited by @{inv.invitedBy}
                  </span>
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={adminBusy}
                    onClick={() =>
                      void runChannelAdminAction(
                        'respond',
                        { code: inv.code, kind: 'invite', respondAction: 'accept' },
                        `Joined #${inv.code}.`
                      )
                    }
                    className="min-h-[36px] rounded-xl bg-orange-500 text-xs font-bold text-zinc-950 hover:bg-orange-400 cursor-pointer disabled:opacity-60"
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    disabled={adminBusy}
                    onClick={() =>
                      void runChannelAdminAction('respond', {
                        code: inv.code,
                        kind: 'invite',
                        respondAction: 'decline',
                      })
                    }
                    className="min-h-[36px] rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-semibold text-zinc-700 dark:text-zinc-300 cursor-pointer disabled:opacity-60"
                  >
                    Decline
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 4. Private Channels */}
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
              className="min-h-[32px] px-1.5 text-xs font-semibold text-orange-600 dark:text-orange-400 hover:underline flex items-center gap-1 cursor-pointer"
            >
              {showChannelForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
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
                {channelInput.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setChannelInput('');
                      setChannelError(null);
                    }}
                    aria-label="Clear channel name"
                    className="min-h-[34px] min-w-[34px] mr-0.5 flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {channelError && (
                <p className="text-xs text-amber-700 dark:text-amber-300">{channelError}</p>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={channelBusy}
                  onClick={() => void handleChannelSubmit('join')}
                  className="min-h-[40px] rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-semibold text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-60"
                >
                  Join Exact
                </button>
                <button
                  type="button"
                  disabled={channelBusy}
                  onClick={() => void handleChannelSubmit('create')}
                  className="min-h-[40px] rounded-xl bg-orange-500 text-xs font-bold text-zinc-950 hover:bg-orange-400 cursor-pointer disabled:opacity-60"
                >
                  Create New
                </button>
              </div>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Channels stay hidden—no one can browse or enter without the exact name.
              </p>
            </div>
          )}

          {adminError && (
            <p className="text-xs text-amber-700 dark:text-amber-300 px-1">{adminError}</p>
          )}
          {adminOk && (
            <p className="text-xs text-emerald-700 dark:text-emerald-300 px-1">{adminOk}</p>
          )}

          {channels.length === 0 ? (
            !showChannelForm && (
              <div className="rounded-2xl border border-dashed border-zinc-300 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/50 p-3.5 text-center space-y-1">
                <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  No joined channels
                </p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Tap <strong>Join / Create</strong> above to create a room or join by exact full
                  name.
                </p>
              </div>
            )
          ) : (
            channels.map((ch) => {
              const active = targetType === 'channel' && channelCode === ch.code;
              const isConfirmingLeave = confirmLeaveCode === ch.code;
              const chMsgs = messages.filter(
                (m) => m.targetType === 'channel' && m.channelCode === ch.code
              );
              const lastChMsg = chMsgs[chMsgs.length - 1];

              return (
                <div
                  key={ch.code}
                  className={`rounded-2xl border p-2.5 space-y-2 transition-colors ${
                    active
                      ? 'border-orange-500 bg-orange-50/75 dark:bg-orange-500/12'
                      : 'border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-zinc-950/70'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectTarget('channel', ch.code)}
                      className="flex-1 min-w-0 flex items-center justify-between gap-2.5 text-left cursor-pointer rounded-xl p-0.5 -m-0.5 hover:bg-zinc-100/70 dark:hover:bg-zinc-900/60 active:scale-[0.99] transition-all"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-10 h-10 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900 flex items-center justify-center shrink-0">
                          <Hash className="w-4 h-4 text-orange-500" />
                        </div>
                        <div className="min-w-0">
                          <p className="font-display text-sm font-bold text-zinc-950 dark:text-zinc-100 truncate">
                            {ch.code}
                          </p>
                          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate tabular-nums">
                            {lastChMsg
                              ? `${lastChMsg.senderName}: ${Math.max(1, Math.round(lastChMsg.durationMs / 1000))}s voice`
                              : `${ch.memberCount} ${ch.memberCount === 1 ? 'member' : 'members'}`}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 text-xs font-mono text-zinc-500 dark:text-zinc-400 shrink-0 tabular-nums">
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span>{chMsgs.length}</span>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setManageCode((curr) => (curr === ch.code ? null : ch.code));
                        setAdminError(null);
                        setAdminOk(null);
                        if (manageCode !== ch.code) void onRefreshChannels?.();
                      }}
                      aria-label={`Manage channel #${ch.code}`}
                      title="Members & channel control"
                      className={`min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl transition-colors cursor-pointer shrink-0 ${
                        manageCode === ch.code
                          ? 'bg-orange-500/15 text-orange-600 dark:text-orange-400'
                          : 'text-zinc-400 hover:text-orange-600 dark:hover:text-orange-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                      }`}
                    >
                      <ChevronDown
                        className={`w-4 h-4 transition-transform ${manageCode === ch.code ? 'rotate-180' : ''}`}
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setConfirmLeaveCode((curr) => (curr === ch.code ? null : ch.code))
                      }
                      aria-label={`Leave channel #${ch.code}`}
                      title="Leave channel"
                      className={`min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl transition-colors cursor-pointer shrink-0 ${
                        isConfirmingLeave
                          ? 'bg-red-500/15 text-red-600 dark:text-red-400'
                          : 'text-zinc-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                      }`}
                    >
                      <LogOut className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {isConfirmingLeave && (
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-red-300 dark:border-red-500/40 bg-red-50 dark:bg-red-950/40 px-2.5 py-2">
                      <span className="text-[11px] font-medium text-red-700 dark:text-red-300 truncate">
                        Leave #{ch.code}?
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={channelBusy}
                          onClick={() => void handleConfirmLeaveChannel(ch.code)}
                          className="min-h-[32px] px-2.5 rounded-lg bg-red-600 text-[11px] font-bold text-white hover:bg-red-500 cursor-pointer disabled:opacity-60"
                        >
                          Leave
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmLeaveCode(null)}
                          className="min-h-[32px] px-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  {manageCode === ch.code && (
                    <div className="space-y-2.5 border-t border-zinc-200 dark:border-zinc-800 pt-2.5">
                      {/* Join mode */}
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                            Approval needed to join
                          </p>
                          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                            {ch.joinMode === 'approval'
                              ? 'Join requests wait for admin approval'
                              : 'Anyone with the exact name can join'}
                          </p>
                        </div>
                        <ToggleSwitch
                          checked={ch.joinMode === 'approval'}
                          disabled={
                            adminBusy || (ch.myRole !== 'owner' && ch.myRole !== 'admin')
                          }
                          ariaLabel={`Approval needed to join #${ch.code}`}
                          onClick={() =>
                            void runChannelAdminAction('mode', {
                              code: ch.code,
                              joinMode: ch.joinMode === 'approval' ? 'open' : 'approval',
                            })
                          }
                        />
                      </div>

                      {/* Members */}
                      <div className="space-y-1">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                          Members ({ch.memberCount})
                        </p>
                        {(ch.members || []).map((m) => {
                          const iAmAdmin = ch.myRole === 'owner' || ch.myRole === 'admin';
                          const kickKey = `${ch.code}:${m.userId}`;
                          return (
                            <div key={m.userId} className="space-y-1">
                              <div className="flex items-center gap-2 min-w-0 py-0.5">
                                <div className="flex-1 min-w-0">
                                  <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                                    {m.displayName}
                                    {m.userId === currentUserId ? ' (you)' : ''}
                                  </p>
                                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                                    @{m.userId}
                                  </p>
                                </div>
                                <span
                                  className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                    m.role === 'owner'
                                      ? 'bg-orange-500/15 text-orange-700 dark:text-orange-300'
                                      : m.role === 'admin'
                                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                        : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400'
                                  }`}
                                >
                                  {(m.role === 'owner' || m.role === 'admin') && (
                                    <Shield className="w-3 h-3" />
                                  )}
                                  {m.role === 'owner'
                                    ? 'Owner'
                                    : m.role === 'admin'
                                      ? 'Admin'
                                      : 'Member'}
                                </span>
                                {iAmAdmin && m.role !== 'owner' && m.userId !== currentUserId && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={adminBusy}
                                      onClick={() =>
                                        void runChannelAdminAction('role', {
                                          code: ch.code,
                                          userId: m.userId,
                                          role: m.role === 'admin' ? 'member' : 'admin',
                                        })
                                      }
                                      className="shrink-0 min-h-[32px] px-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 cursor-pointer disabled:opacity-60"
                                    >
                                      {m.role === 'admin' ? 'Remove admin' : 'Make admin'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={adminBusy}
                                      onClick={() =>
                                        setConfirmKickKey((curr) =>
                                          curr === kickKey ? null : kickKey
                                        )
                                      }
                                      className="shrink-0 min-h-[32px] px-2 rounded-lg border border-red-300 dark:border-red-500/40 bg-white dark:bg-zinc-900 text-[11px] font-semibold text-red-600 dark:text-red-400 cursor-pointer disabled:opacity-60"
                                    >
                                      Kick
                                    </button>
                                  </>
                                )}
                              </div>
                              {confirmKickKey === kickKey && (
                                <div className="flex items-center justify-between gap-2 rounded-xl border border-red-300 dark:border-red-500/40 bg-red-50 dark:bg-red-950/40 px-2.5 py-2">
                                  <span className="text-[11px] font-medium text-red-700 dark:text-red-300 truncate">
                                    Kick @{m.userId} from #{ch.code}?
                                  </span>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <button
                                      type="button"
                                      disabled={adminBusy}
                                      onClick={() =>
                                        void runChannelAdminAction(
                                          'kick',
                                          { code: ch.code, userId: m.userId },
                                          `Kicked @${m.userId}.`
                                        )
                                      }
                                      className="min-h-[32px] px-2.5 rounded-lg bg-red-600 text-[11px] font-bold text-white hover:bg-red-500 cursor-pointer disabled:opacity-60"
                                    >
                                      Kick
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmKickKey(null)}
                                      className="min-h-[32px] px-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {/* Pending join requests (admins) */}
                      {(ch.myRole === 'owner' || ch.myRole === 'admin') &&
                        (ch.pendingRequests || []).length > 0 && (
                          <div className="space-y-1">
                            <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                              Join Requests ({(ch.pendingRequests || []).length})
                            </p>
                            {(ch.pendingRequests || []).map((r) => (
                              <div
                                key={r.userId}
                                className="flex items-center gap-2 min-w-0 py-0.5"
                              >
                                <div className="flex-1 min-w-0">
                                  <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                                    {r.displayName}
                                  </p>
                                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                                    @{r.userId}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  disabled={adminBusy}
                                  onClick={() =>
                                    void runChannelAdminAction(
                                      'respond',
                                      {
                                        code: ch.code,
                                        kind: 'request',
                                        userId: r.userId,
                                        respondAction: 'accept',
                                      },
                                      `Approved @${r.userId}.`
                                    )
                                  }
                                  className="shrink-0 min-h-[32px] px-2.5 rounded-lg bg-emerald-600 text-[11px] font-bold text-white hover:bg-emerald-500 cursor-pointer disabled:opacity-60"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  disabled={adminBusy}
                                  onClick={() =>
                                    void runChannelAdminAction('respond', {
                                      code: ch.code,
                                      kind: 'request',
                                      userId: r.userId,
                                      respondAction: 'decline',
                                    })
                                  }
                                  className="shrink-0 min-h-[32px] px-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 cursor-pointer disabled:opacity-60"
                                >
                                  Decline
                                </button>
                              </div>
                            ))}
                          </div>
                        )}

                      {/* Invite by @ID (admins) */}
                      {(ch.myRole === 'owner' || ch.myRole === 'admin') && (
                        <div className="flex items-center gap-2">
                          <div className="flex-1 min-w-0 flex items-center rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 focus-within:border-orange-500">
                            <span className="pl-2.5 text-xs font-bold text-orange-500 shrink-0">
                              @
                            </span>
                            <input
                              type="text"
                              value={inviteInputs[ch.code] || ''}
                              onChange={(e) =>
                                setInviteInputs((prev) => ({
                                  ...prev,
                                  [ch.code]: normalizeInputId(e.target.value),
                                }))
                              }
                              maxLength={20}
                              placeholder="Invite by @ID"
                              aria-label={`Invite user to #${ch.code} by ID`}
                              className="w-full min-w-0 min-h-[38px] bg-transparent px-1.5 py-1.5 text-xs font-semibold text-zinc-950 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:outline-none"
                            />
                          </div>
                          <button
                            type="button"
                            disabled={adminBusy || !(inviteInputs[ch.code] || '')}
                            onClick={() => {
                              const target = inviteInputs[ch.code] || '';
                              void runChannelAdminAction(
                                'invite',
                                { code: ch.code, userId: target },
                                `Invite sent to @${target}.`
                              ).then(() =>
                                setInviteInputs((prev) => ({ ...prev, [ch.code]: '' }))
                              );
                            }}
                            className="shrink-0 min-h-[38px] px-3 rounded-xl bg-orange-500 text-xs font-bold text-zinc-950 hover:bg-orange-400 cursor-pointer disabled:opacity-60 flex items-center gap-1"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                            Invite
                          </button>
                        </div>
                      )}

                      {/* Delete channel (creator only) */}
                      {ch.isCreator &&
                        (confirmDeleteCode === ch.code ? (
                          <div className="flex items-center justify-between gap-2 rounded-xl border border-red-300 dark:border-red-500/40 bg-red-50 dark:bg-red-950/40 px-2.5 py-2">
                            <span className="text-[11px] font-medium text-red-700 dark:text-red-300 truncate">
                              Delete #{ch.code} for everyone?
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={adminBusy}
                                onClick={() =>
                                  void runChannelAdminAction(
                                    'delete',
                                    { code: ch.code },
                                    `Deleted #${ch.code}.`
                                  )
                                }
                                className="min-h-[32px] px-2.5 rounded-lg bg-red-600 text-[11px] font-bold text-white hover:bg-red-500 cursor-pointer disabled:opacity-60"
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteCode(null)}
                                className="min-h-[32px] px-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={adminBusy}
                            onClick={() => setConfirmDeleteCode(ch.code)}
                            className="w-full min-h-[36px] rounded-xl border border-red-300 dark:border-red-500/40 bg-white dark:bg-zinc-900 text-xs font-semibold text-red-600 dark:text-red-400 cursor-pointer disabled:opacity-60 flex items-center justify-center gap-1.5"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete Channel
                          </button>
                        ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
