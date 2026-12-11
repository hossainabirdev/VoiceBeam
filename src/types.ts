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
  | 'accepted';

export interface AuthUser {
  userId: string;
  displayName: string;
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

export interface ChannelSummary {
  code: string;
  memberCount: number;
  isCreator: boolean;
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
