export type VoiceTargetType = 'all' | 'channel' | 'direct';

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
  senderId: string;
  senderName: string;
  targetType: VoiceTargetType;
  targetUserId?: string;
  startedAt: number;
}
