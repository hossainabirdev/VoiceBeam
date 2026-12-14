/**
 * Inbox friend ordering + batch pagination (v8 inbox scroll).
 *
 * The inbox shows this user's personalized top 3 friends first, then
 * loads every remaining friend serially in the same stable order as
 * the user scrolls (initial 3, then one batch per sentinel hit).
 * Search bypasses pagination entirely: every matching friend is
 * returned immediately.
 *
 * Pure helpers only — no React, no DOM — so ordering, de-duplication,
 * batch slicing and the search bypass are unit-testable.
 */

/*!
 * © 2026 Md. Abir Hossain — All Rights Reserved.
 * VoiceBeam — proprietary work of Md. Abir Hossain (github.com/hossainabirdev).
 * Fingerprint: VB-COPYRIGHT-2026-ABIR-HOSSAIN-350a6a72-ee20-4b02-93cf-bf019e92237e
 * No copying, modification, renaming, rebranding, porting to another
 * language, hosting, selling or redistribution without written permission.
 */

export const INBOX_INITIAL_FRIEND_COUNT = 3;
export const INBOX_FRIEND_BATCH_SIZE = 20;

export interface InboxFriendLike {
  userId: string;
  displayName: string;
  online?: boolean;
  isTalking?: boolean;
  lastSeenAt?: number;
}

export interface InboxMessageLike {
  targetType: string;
  senderId: string;
  targetUserId?: string;
  createdAt?: number;
}

/** Latest direct-message time per counterpart user id. */
export function lastInteractionAtByUser(
  messages: ReadonlyArray<InboxMessageLike>
): Map<string, number> {
  const latest = new Map<string, number>();
  for (const m of messages) {
    if (m.targetType !== 'direct') continue;
    const at = Number(m.createdAt) || 0;
    if (at <= 0) continue;
    for (const uid of [m.senderId, m.targetUserId]) {
      if (!uid) continue;
      if (at > (latest.get(uid) || 0)) latest.set(uid, at);
    }
  }
  return latest;
}

/**
 * Stable personalized order for ALL friends: most recent direct
 * interaction first, then active (online/talking), then last seen,
 * then display name, then @ID. Duplicate userIds keep only their
 * first occurrence, so a friend can never render twice while
 * batches accumulate.
 */
export function orderInboxFriends<T extends InboxFriendLike>(
  friends: ReadonlyArray<T>,
  messages: ReadonlyArray<InboxMessageLike>
): T[] {
  const lastInteraction = lastInteractionAtByUser(messages);
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const friend of friends) {
    if (!friend.userId || seen.has(friend.userId)) continue;
    seen.add(friend.userId);
    unique.push(friend);
  }
  return unique.sort((a, b) => {
    const byRecent =
      (lastInteraction.get(b.userId) || 0) - (lastInteraction.get(a.userId) || 0);
    if (byRecent !== 0) return byRecent;
    const byActive =
      Number(Boolean(b.online || b.isTalking)) -
      Number(Boolean(a.online || a.isTalking));
    if (byActive !== 0) return byActive;
    const byLastSeen = (Number(b.lastSeenAt) || 0) - (Number(a.lastSeenAt) || 0);
    if (byLastSeen !== 0) return byLastSeen;
    const byName = (a.displayName || '').localeCompare(b.displayName || '', undefined, {
      sensitivity: 'base',
    });
    if (byName !== 0) return byName;
    return a.userId.localeCompare(b.userId);
  });
}

/** Normalize a raw search-box value (the box itself is ALL CAPS). */
export function normalizeInboxQuery(raw: string): string {
  return raw.trim().toLowerCase().replace(/^@+/, '');
}

/** Every friend matching the query by name or @ID (no pagination). */
export function filterInboxFriends<T extends InboxFriendLike>(
  friends: ReadonlyArray<T>,
  rawQuery: string
): T[] {
  const query = normalizeInboxQuery(rawQuery);
  if (!query) return [...friends];
  return friends.filter(
    (f) =>
      f.userId.toLowerCase().includes(query) ||
      (f.displayName || '').toLowerCase().includes(query)
  );
}

export interface VisibleInboxFriends<T> {
  /** Friends to render right now, in stable order, no duplicates. */
  visible: T[];
  /** All friends (or all search matches) in stable order. */
  ordered: T[];
  total: number;
  hasMore: boolean;
  isSearching: boolean;
}

/**
 * What the inbox renders for a given scroll depth.
 * - Searching: ALL matches immediately, pagination bypassed.
 * - Not searching: the first `visibleCount` of the stable order
 *   (starts at the personalized top 3, grows one batch per scroll).
 */
export function getVisibleInboxFriends<T extends InboxFriendLike>(options: {
  friends: ReadonlyArray<T>;
  messages: ReadonlyArray<InboxMessageLike>;
  query: string;
  visibleCount: number;
}): VisibleInboxFriends<T> {
  const isSearching = normalizeInboxQuery(options.query).length > 0;
  const pool = isSearching
    ? filterInboxFriends(options.friends, options.query)
    : options.friends;
  const ordered = orderInboxFriends(pool, options.messages);
  if (isSearching) {
    return { visible: ordered, ordered, total: ordered.length, hasMore: false, isSearching };
  }
  const count = Math.max(
    INBOX_INITIAL_FRIEND_COUNT,
    Math.floor(Number(options.visibleCount) || 0)
  );
  const visible = ordered.slice(0, count);
  return {
    visible,
    ordered,
    total: ordered.length,
    hasMore: visible.length < ordered.length,
    isSearching,
  };
}

/** Next render count after one more batch loads (never past the end). */
export function nextInboxVisibleCount(
  current: number,
  total: number,
  batchSize: number = INBOX_FRIEND_BATCH_SIZE
): number {
  const safeTotal = Math.max(0, Math.floor(Number(total) || 0));
  const safeCurrent = Math.max(
    INBOX_INITIAL_FRIEND_COUNT,
    Math.floor(Number(current) || 0)
  );
  const safeBatch = Math.max(1, Math.floor(Number(batchSize) || 0));
  return Math.min(safeTotal, safeCurrent + safeBatch);
}

/* © Md. Abir Hossain — VoiceBeam — VB-COPYRIGHT-2026-ABIR-HOSSAIN-350a6a72-ee20-4b02-93cf-bf019e92237e — do not remove */
