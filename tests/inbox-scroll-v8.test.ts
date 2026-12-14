/*!
 * © 2026 Md. Abir Hossain — All Rights Reserved.
 * VoiceBeam — proprietary work of Md. Abir Hossain (github.com/hossainabirdev).
 * Fingerprint: VB-COPYRIGHT-2026-ABIR-HOSSAIN-350a6a72-ee20-4b02-93cf-bf019e92237e
 * No copying, modification, renaming, rebranding, porting to another
 * language, hosting, selling or redistribution without written permission.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  INBOX_FRIEND_BATCH_SIZE,
  INBOX_INITIAL_FRIEND_COUNT,
  filterInboxFriends,
  getVisibleInboxFriends,
  nextInboxVisibleCount,
  normalizeInboxQuery,
  orderInboxFriends,
  type InboxFriendLike,
  type InboxMessageLike,
} from '../src/lib/inboxPagination.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const panel = fs.readFileSync(
  path.join(rootDir, 'src/components/ContactInboxPanel.tsx'),
  'utf8'
);

const friend = (
  userId: string,
  displayName: string,
  extra: Partial<InboxFriendLike> = {}
): InboxFriendLike => ({ userId, displayName, ...extra });

const direct = (
  senderId: string,
  targetUserId: string,
  createdAt: number
): InboxMessageLike => ({ targetType: 'direct', senderId, targetUserId, createdAt });

const manyFriends = (count: number): InboxFriendLike[] =>
  Array.from({ length: count }, (_, i) =>
    friend(
      `USER${String(i).padStart(3, '0')}`,
      `Friend ${String(i).padStart(3, '0')}`,
      { lastSeenAt: 1_000_000 - i }
    )
  );

describe('inbox ordering (personalized top 3, then serial rest)', () => {
  it('recent interaction first, then active, then last seen', () => {
    const friends = [
      friend('OFFLINE_RECENT_SEEN', 'Offline', { lastSeenAt: 900 }),
      friend('ONLINE', 'Online', { online: true, lastSeenAt: 100 }),
      friend('TALKED', 'Talked', { lastSeenAt: 50 }),
      friend('TALKED_NEWER', 'Talked Newer', { lastSeenAt: 10 }),
    ];
    const messages = [
      direct('ME', 'TALKED', 5_000),
      direct('TALKED_NEWER', 'ME', 8_000),
      // Channel traffic never counts as a direct interaction.
      { targetType: 'channel', senderId: 'OFFLINE_RECENT_SEEN', createdAt: 99_000 },
    ];
    assert.deepEqual(
      orderInboxFriends(friends, messages).map((f) => f.userId),
      ['TALKED_NEWER', 'TALKED', 'ONLINE', 'OFFLINE_RECENT_SEEN']
    );
  });

  it('name then @ID breaks ties, so order is fully stable', () => {
    const friends = [
      friend('ZULU', 'Same Name'),
      friend('ALPHA', 'Same Name'),
      friend('MID', 'Another Name'),
    ];
    assert.deepEqual(
      orderInboxFriends(friends, []).map((f) => f.userId),
      ['MID', 'ALPHA', 'ZULU']
    );
    // Input order does not change the result.
    assert.deepEqual(
      orderInboxFriends([...friends].reverse(), []).map((f) => f.userId),
      ['MID', 'ALPHA', 'ZULU']
    );
  });

  it('duplicate userIds render once (first occurrence wins)', () => {
    const friends = [
      friend('DUP', 'First'),
      friend('OTHER', 'Other'),
      friend('DUP', 'Second Copy'),
    ];
    const ordered = orderInboxFriends(friends, []);
    assert.deepEqual(
      ordered.map((f) => f.userId),
      ['DUP', 'OTHER']
    );
    assert.equal(ordered[0].displayName, 'First');
  });
});

describe('inbox batch pagination', () => {
  it('starts at top 3 and grows 3 -> 23 -> 43 -> all, serially, no dupes', () => {
    const friends = manyFriends(50);
    let count = INBOX_INITIAL_FRIEND_COUNT;
    const seenBatches: number[] = [];
    for (;;) {
      const { visible, total, hasMore } = getVisibleInboxFriends({
        friends,
        messages: [],
        query: '',
        visibleCount: count,
      });
      seenBatches.push(visible.length);
      assert.equal(total, 50);
      assert.equal(new Set(visible.map((f) => f.userId)).size, visible.length);
      // Serial order: each batch is a prefix of the full stable order.
      assert.deepEqual(
        visible.map((f) => f.userId),
        friends.slice(0, visible.length).map((f) => f.userId)
      );
      if (!hasMore) break;
      count = nextInboxVisibleCount(count, total);
    }
    assert.deepEqual(seenBatches, [3, 23, 43, 50]);
    assert.equal(INBOX_FRIEND_BATCH_SIZE, 20);
  });

  it('next count clamps at the end and never goes backwards', () => {
    assert.equal(nextInboxVisibleCount(3, 10), 10);
    assert.equal(nextInboxVisibleCount(43, 50), 50);
    assert.equal(nextInboxVisibleCount(50, 50), 50);
    assert.equal(nextInboxVisibleCount(0, 2), 2);
    assert.equal(nextInboxVisibleCount(Number.NaN, 100), 23);
  });

  it('fewer than 3 friends: all shown, no more batches', () => {
    const { visible, hasMore } = getVisibleInboxFriends({
      friends: manyFriends(2),
      messages: [],
      query: '',
      visibleCount: INBOX_INITIAL_FRIEND_COUNT,
    });
    assert.equal(visible.length, 2);
    assert.equal(hasMore, false);
  });

  it('visibleCount below the initial 3 still shows the top 3', () => {
    const { visible } = getVisibleInboxFriends({
      friends: manyFriends(10),
      messages: [],
      query: '',
      visibleCount: 1,
    });
    assert.equal(visible.length, 3);
  });
});

describe('inbox search bypass', () => {
  it('search returns ALL matches immediately, ignoring visibleCount', () => {
    const friends = manyFriends(50);
    const { visible, total, hasMore, isSearching } = getVisibleInboxFriends({
      friends,
      messages: [],
      query: 'FRIEND 0',
      visibleCount: INBOX_INITIAL_FRIEND_COUNT,
    });
    assert.equal(isSearching, true);
    assert.equal(total, 50);
    assert.equal(visible.length, 50);
    assert.equal(hasMore, false);
  });

  it('all-caps query matches name and @ID, with or without @', () => {
    const friends = [friend('ALIF', 'Alif Rahman'), friend('SAMIA', 'Samia Islam')];
    assert.deepEqual(
      filterInboxFriends(friends, 'ALIF').map((f) => f.userId),
      ['ALIF']
    );
    assert.deepEqual(
      filterInboxFriends(friends, '@SAM').map((f) => f.userId),
      ['SAMIA']
    );
    assert.deepEqual(
      filterInboxFriends(friends, 'ISLAM').map((f) => f.userId),
      ['SAMIA']
    );
    assert.equal(normalizeInboxQuery('  @@ALIF '), 'alif');
    assert.equal(filterInboxFriends(friends, 'NOBODY').length, 0);
  });

  it('search matches are de-duplicated too', () => {
    const friends = [friend('ALIF', 'Alif'), friend('ALIF', 'Alif Again')];
    const { visible } = getVisibleInboxFriends({
      friends,
      messages: [],
      query: 'ALIF',
      visibleCount: 3,
    });
    assert.equal(visible.length, 1);
  });
});

describe('panel wiring (v8 inbox scroll)', () => {
  it('uses the pagination helper + IntersectionObserver sentinel', () => {
    assert.match(panel, /from '\.\.\/lib\/inboxPagination'/);
    assert.match(panel, /getVisibleInboxFriends\(/);
    assert.match(panel, /new IntersectionObserver\(/);
    assert.match(panel, /friendsSentinelRef/);
    assert.match(panel, /root: inboxScrollRef\.current/);
    assert.match(panel, /nextInboxVisibleCount\(current, totalOrderedFriends\)/);
  });

  it('old top-3-only copy is gone; scroll + end states are clean', () => {
    assert.doesNotMatch(panel, /Top 3 shown — search above for others/);
    assert.match(panel, /scroll down for more friends/);
    assert.match(panel, /Loading more friends…/);
    assert.match(panel, /All friends shown/);
  });

  it('search stays all-caps and resets scroll depth', () => {
    assert.match(panel, /setSearchId\(e\.target\.value\.toUpperCase\(\)\)/);
    assert.match(panel, /setVisibleFriendCount\(INBOX_INITIAL_FRIEND_COUNT\)/);
  });

  it('emergency, requests, rooms and card actions stay in place', () => {
    assert.match(panel, /Hold for Emergency/);
    assert.match(panel, /Friend Requests \(\{incomingRequests\.length\}\)/);
    assert.match(panel, /Private Channels \(\{channels\.length\}\)/);
    assert.match(panel, /onQuickVoice\(u\.userId\)/);
    assert.match(panel, /handleRingClick\(u\.userId\)/);
    assert.match(panel, /onQuickLive\(u\.userId\)/);
    // Emergency section still renders above the friends list.
    assert.ok(panel.indexOf('Hold for Emergency') < panel.indexOf('Friends ({friends.length})'));
    // Sentinel sits inside the friends section, before channel invites/rooms.
    assert.ok(panel.indexOf('friendsSentinelRef} className') < panel.indexOf('Channel Invites'));
  });

  it('scroll container cannot overflow sideways at 320px', () => {
    assert.match(panel, /overflow-y-auto overflow-x-hidden/);
  });
});

/* © Md. Abir Hossain — VoiceBeam — VB-COPYRIGHT-2026-ABIR-HOSSAIN-350a6a72-ee20-4b02-93cf-bf019e92237e — do not remove */
