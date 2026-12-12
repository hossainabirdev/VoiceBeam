/**
 * Per-friend temporary mute isolation.
 * Muting ONE friend suppresses only that sender's voice (direct and
 * channel). Everyone else is unaffected. Ring Ping is never muted
 * (enforced at call sites, which simply do not consult this helper).
 */
export interface MuteEntry {
  userId: string;
  mutedUntil?: number | null;
}

export function isSenderMutedIn(
  friends: ReadonlyArray<MuteEntry>,
  senderId: string | undefined | null,
  nowMs: number
): boolean {
  if (!senderId) return false;
  const entry = friends.find((f) => f.userId === senderId);
  return Boolean(entry?.mutedUntil && entry.mutedUntil > nowMs);
}
