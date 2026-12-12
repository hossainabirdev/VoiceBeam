export type VoiceTargetType = 'channel' | 'direct';

export type RingToneId =
  | 'pop'
  | 'cbchime'
  | 'ding'
  | 'bubble'
  | 'ping'
  | 'triple'
  | 'whistle'
  | 'bell'
  | 'sparkle'
  | 'alert'
  | 'melody'
  | 'knock'
  | 'chirp'
  | 'chime'
  | 'ripple'
  | 'breeze'
  | 'pulse'
  | 'spark'
  | 'trill'
  | 'bird';

export type FriendRelationStatus =
  | 'none'
  | 'outgoing_pending'
  | 'incoming_pending'
  | 'accepted'
  | 'blocked';

export interface AuthUser {
  userId: string;
  displayName: string;
  bio?: string;
  avatarColor?: string;
  channelCode: string;
  createdAt: number;
  lastSeenAt: number;
}

export interface UserDirectoryEntry {
  userId: string;
  displayName: string;
  online: boolean;
  isTalking: boolean;
  hasPush: boolean;
  channelCode: string;
  lastSeenAt: number;
  /** Epoch ms until which this contact's voice is muted for me; null = not muted. */
  mutedUntil?: number | null;
  bio?: string;
  avatarColor?: string;
}

export interface UserLookupResult {
  userId: string;
  displayName: string;
  relationStatus: FriendRelationStatus;
  online?: boolean;
  isTalking?: boolean;
  hasPush?: boolean;
}

export interface FriendRequestEntry {
  userId: string;
  displayName: string;
  createdAt: number;
}

export type ChannelRole = 'owner' | 'admin' | 'member';

export interface ChannelMemberEntry {
  userId: string;
  displayName: string;
  role: ChannelRole;
}

export interface ChannelPendingRequest {
  userId: string;
  displayName: string;
  createdAt: number;
}

export interface ChannelInvite {
  code: string;
  invitedBy: string;
  invitedByName: string;
  createdAt: number;
}

export interface ChannelSummary {
  code: string;
  memberCount: number;
  isCreator: boolean;
  myRole?: ChannelRole;
  joinMode?: 'open' | 'approval';
  speakMode?: 'normal' | 'listen_only';
  canSpeak?: boolean;
  members?: ChannelMemberEntry[];
  pendingRequests?: ChannelPendingRequest[];
}

export interface VoiceMessage {
  id: string;
  channelCode: string;
  targetType: VoiceTargetType;
  targetUserId?: string;
  targetName?: string;
  senderId: string;
  senderName: string;
  durationMs: number;
  createdAt: number;
  audioUrl: string;
  kind: 'voice' | 'live-archive';
  // Links a live-archive clip to the Direct Mic / Hold Speak session it
  // was recorded from, so a receiver who already heard it live does not
  // hear the clip copy auto-play again.
  liveSessionId?: string;
  heardAt?: number;
  waveform: number[];
}

export interface PeerDevice {
  userId: string;
  displayName: string;
  isTalking: boolean;
  online: boolean;
}

export interface LiveSpeaker {
  mode?: 'live' | 'ptt';
  senderId: string;
  senderName: string;
  targetType: VoiceTargetType;
  targetUserId?: string;
  channelCode?: string;
  startedAt: number;
}

export interface BlockedUserEntry {
  userId: string;
  displayName: string;
  createdAt: number;
}

export interface QuietHoursSettings {
  enabled: boolean;
  /** Minutes from midnight in the user's timezone. */
  startMin: number;
  endMin: number;
  /** Minutes east of UTC (Dhaka = +360). */
  tzOffsetMin: number;
}
