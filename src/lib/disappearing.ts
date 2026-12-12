// Disappearing voice rule: a direct clip is removed ONLY after the
// RECEIVER has actually played it to completion on their device.
// The sender viewing/clicking/replaying their own clip must never
// clear it (locally or server-side), and channel clips never vanish
// on play (24h auto-delete still applies to everything).

export interface DisappearingClipRef {
  targetType: 'direct' | 'channel';
  senderId: string;
  targetUserId?: string;
}

/**
 * True only when `meId` is the direct receiver of someone else's clip.
 * Requires an explicit targetUserId match so payload paths that lack
 * routing info can never delete by accident.
 */
export function isReceiverOfDirectClip(
  meId: string | null | undefined,
  clip: DisappearingClipRef
): boolean {
  if (!meId) return false;
  if (clip.targetType !== 'direct') return false;
  if (!clip.senderId || clip.senderId === meId) return false;
  if (!clip.targetUserId || clip.targetUserId !== meId) return false;
  return true;
}

/**
 * Whether a completed playback may clear the clip from the local list.
 * Same receiver-only rule: the sender's own playback never clears.
 * Channel clips received from others may auto-clear locally (view
 * only) but are never server-deleted by playing.
 */
export function canAutoClearAfterPlay(
  meId: string | null | undefined,
  clip: DisappearingClipRef
): boolean {
  if (!meId) return false;
  if (!clip.senderId || clip.senderId === meId) return false;
  if (clip.targetType === 'direct') {
    return !!clip.targetUserId && clip.targetUserId === meId;
  }
  return true; // channel: local view clear only
}
