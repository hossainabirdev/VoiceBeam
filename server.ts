import express, { type Request, type Response, type NextFunction } from 'express';
import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import * as webPush from 'web-push';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(__dirname, '.data');
const AUDIO_DIR = path.join(DATA_DIR, 'audio');
const VAPID_FILE = path.join(DATA_DIR, 'vapid.json');
const STORE_FILE = path.join(DATA_DIR, 'store.json');

fs.mkdirSync(AUDIO_DIR, { recursive: true });

// Signing key from env with in-memory fallback
const SESSION_SECRET =
  process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_COOKIE_NAME = 'voxbeam_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days

type VoiceTargetType = 'channel' | 'direct';

interface AccountRecord {
  userId: string;
  displayName: string;
  passwordHash: string;
  channelCode: string;
  createdAt: number;
  lastSeenAt: number;
}

interface PushSubRecord {
  userId: string;
  displayName: string;
  channelCode: string;
  subscription: webPush.PushSubscription;
  updatedAt: number;
}

interface PushTokenRecord {
  token: string;
  userId: string;
  platform: 'android' | 'ios';
  updatedAt: number;
}

interface VoiceMessageRecord {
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

interface FriendshipRecord {
  pairKey: string;
  fromId: string;
  toId: string;
  status: 'pending' | 'accepted';
  createdAt: number;
  updatedAt: number;
}

interface ChannelRecord {
  code: string;
  creatorId: string;
  createdAt: number;
  members: string[];
}

interface StoreData {
  accounts: Record<string, AccountRecord>;
  friendships: Record<string, FriendshipRecord>;
  channels: Record<string, ChannelRecord>;
  messages: VoiceMessageRecord[];
  subscriptions: Record<string, PushSubRecord>;
  pushTokens: Record<string, PushTokenRecord>;
}

function loadVapidKeys(): { publicKey: string; privateKey: string } {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    return {
      publicKey: process.env.VAPID_PUBLIC_KEY,
      privateKey: process.env.VAPID_PRIVATE_KEY,
    };
  }
  if (fs.existsSync(VAPID_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf-8'));
      if (parsed.publicKey && parsed.privateKey) {
        return parsed;
      }
    } catch {
      // Regenerate if corrupted
    }
  }
  const keys = webPush.generateVAPIDKeys();
  fs.writeFileSync(VAPID_FILE, JSON.stringify(keys, null, 2));
  return keys;
}

const vapidKeys = loadVapidKeys();
webPush.setVapidDetails(
  'mailto:support@voxbeam.app',
  vapidKeys.publicKey,
  vapidKeys.privateKey
);

function loadStore(): StoreData {
  if (fs.existsSync(STORE_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf-8'));
      return {
        accounts: parsed.accounts || {},
        friendships: parsed.friendships || {},
        channels: parsed.channels || {},
        messages: Array.isArray(parsed.messages) ? parsed.messages : [],
        subscriptions: parsed.subscriptions || {},
        pushTokens: parsed.pushTokens || {},
      };
    } catch {
      // fallback to empty
    }
  }
  return {
    accounts: {},
    friendships: {},
    channels: {},
    messages: [],
    subscriptions: {},
    pushTokens: {},
  };
}

const store: StoreData = loadStore();

function persistStore(): void {
  try {
    fs.writeFileSync(STORE_FILE, JSON.stringify(store, null, 2));
  } catch (err) {
    console.error('Failed to persist store:', err);
  }
}

function normalizeChannelCode(raw: string): string | null {
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 24);
  if (cleaned.length < 3) return null;
  return cleaned;
}

function normalizeUserId(raw: string): string | null {
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/^@+/, '')
    .replace(/[^A-Z0-9_-]/g, '');
  if (cleaned.length < 3 || cleaned.length > 20) return null;
  return cleaned;
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  const expected = Buffer.from(hexHash, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

function signSessionToken(userId: string): string {
  const exp = Date.now() + SESSION_TTL_MS;
  const payload = Buffer.from(JSON.stringify({ userId, exp }), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token: string): { userId: string } | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      userId?: string;
      exp?: number;
    };
    if (!parsed.userId || !parsed.exp || Date.now() > parsed.exp) return null;
    if (!store.accounts[parsed.userId]) return null;
    return { userId: parsed.userId };
  } catch {
    return null;
  }
}

function signClipToken(msgId: string, ttlMs = 10 * 60 * 1000): string {
  const exp = Date.now() + ttlMs;
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`clip:${msgId}:${exp}`)
    .digest('base64url');
  return `${exp}.${sig}`;
}

function verifyClipToken(token: string, msgId: string): boolean {
  if (!token || !msgId || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const exp = Number(parts[0]);
  const sig = parts[1];
  if (!Number.isFinite(exp) || !sig || Date.now() > exp) return false;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`clip:${msgId}:${exp}`)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  return sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
}

function hasAnyPushForUser(userId: string): boolean {
  if (store.subscriptions[userId]) return true;
  return Object.values(store.pushTokens).some((t) => t.userId === userId);
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

function getAuthenticatedAccount(req: http.IncomingMessage): AccountRecord | null {
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    const verified = verifySessionToken(cookieToken);
    if (verified && store.accounts[verified.userId]) {
      return store.accounts[verified.userId];
    }
  }
  return null;
}

function toPublicUser(acc: AccountRecord) {
  return {
    userId: acc.userId,
    displayName: acc.displayName,
    channelCode: acc.channelCode,
    createdAt: acc.createdAt,
    lastSeenAt: acc.lastSeenAt,
  };
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    (typeof req.headers.origin === 'string' && req.headers.origin.startsWith('https://'));

  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];

  if (isHttps) {
    attrs.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }

  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    (typeof req.headers.origin === 'string' && req.headers.origin.startsWith('https://'));

  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
  ];

  if (isHttps) {
    attrs.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }

  res.setHeader('Set-Cookie', attrs.join('; '));
}

function pruneAudioFiles(): void {
  try {
    const referencedIds = new Set<string>(store.messages.map((m) => m.id));
    const files = fs.readdirSync(AUDIO_DIR);
    for (const file of files) {
      const id = path.basename(file, path.extname(file));
      if (!referencedIds.has(id)) {
        const resolved = path.resolve(AUDIO_DIR, file);
        if (resolved.startsWith(AUDIO_DIR + path.sep)) {
          fs.unlinkSync(resolved);
        }
      }
    }
  } catch {
    // ignore cleanup errors
  }
}

function getPairKey(a: string, b: string): string {
  return a < b ? `${a}::${b}` : `${b}::${a}`;
}

function getFriendship(a: string, b: string): FriendshipRecord | undefined {
  if (!a || !b || a === b) return undefined;
  return store.friendships[getPairKey(a, b)];
}

function areFriends(a: string, b: string): boolean {
  return getFriendship(a, b)?.status === 'accepted';
}

function isChannelMember(userId: string, channelCode: string): boolean {
  if (!userId || !channelCode) return false;
  const ch = store.channels[channelCode];
  return Boolean(ch && ch.members.includes(userId));
}

function getChannelsForUser(userId: string) {
  return Object.values(store.channels)
    .filter((ch) => ch.members.includes(userId))
    .map((ch) => ({
      code: ch.code,
      memberCount: ch.members.length,
      isCreator: ch.creatorId === userId,
    }))
    .sort((a, b) => a.code.localeCompare(b.code));
}

interface ConnectedClient {
  ws: WebSocket;
  userId: string;
  displayName: string;
  channelCode: string;
  isTalking: boolean;
  joinedAt: number;
}

const clients = new Map<WebSocket, ConnectedClient>();

function buildFriendsStateForUser(ownerId: string) {
  const onlineByUser = new Map<string, ConnectedClient>();
  for (const client of clients.values()) {
    if (client.ws.readyState === WebSocket.OPEN) {
      onlineByUser.set(client.userId, client);
    }
  }

  const friends: Array<{
    userId: string;
    displayName: string;
    online: boolean;
    isTalking: boolean;
    hasPush: boolean;
    channelCode: string;
    lastSeenAt: number;
  }> = [];
  const incoming: Array<{ userId: string; displayName: string; createdAt: number }> = [];
  const outgoing: Array<{ userId: string; displayName: string; createdAt: number }> = [];

  for (const f of Object.values(store.friendships)) {
    if (f.fromId !== ownerId && f.toId !== ownerId) continue;
    const otherId = f.fromId === ownerId ? f.toId : f.fromId;
    const acc = store.accounts[otherId];
    if (!acc) continue;

    if (f.status === 'accepted') {
      const active = onlineByUser.get(acc.userId);
      friends.push({
        userId: acc.userId,
        displayName: active?.displayName || acc.displayName,
        online: Boolean(active),
        isTalking: Boolean(active?.isTalking),
        hasPush: hasAnyPushForUser(acc.userId),
        channelCode: '',
        lastSeenAt: active ? Date.now() : acc.lastSeenAt || 0,
      });
    } else if (f.toId === ownerId) {
      incoming.push({
        userId: acc.userId,
        displayName: acc.displayName,
        createdAt: f.createdAt,
      });
    } else {
      outgoing.push({
        userId: acc.userId,
        displayName: acc.displayName,
        createdAt: f.createdAt,
      });
    }
  }

  friends.sort((a, b) => {
    if (a.online !== b.online) return a.online ? -1 : 1;
    return b.lastSeenAt - a.lastSeenAt;
  });
  incoming.sort((a, b) => b.createdAt - a.createdAt);
  outgoing.sort((a, b) => b.createdAt - a.createdAt);

  return { friends, incoming, outgoing };
}

function getMessagesForUser(userId: string): VoiceMessageRecord[] {
  const joinedChannels = new Set(
    Object.values(store.channels)
      .filter((ch) => ch.members.includes(userId))
      .map((ch) => ch.code)
  );
  return store.messages
    .filter((m) => {
      if (m.targetType === 'direct') {
        const peerId = m.senderId === userId ? m.targetUserId : m.senderId;
        return Boolean(
          (m.senderId === userId || m.targetUserId === userId) &&
            peerId &&
            areFriends(userId, peerId)
        );
      }
      return joinedChannels.has(m.channelCode);
    })
    .slice(-60);
}

function canUserAccessMessage(
  user: AccountRecord,
  m: VoiceMessageRecord
): boolean {
  if (m.targetType === 'direct') {
    const peerId = m.senderId === user.userId ? m.targetUserId : m.senderId;
    return Boolean(
      (m.senderId === user.userId || m.targetUserId === user.userId) &&
        peerId &&
        areFriends(user.userId, peerId)
    );
  }
  return isChannelMember(user.userId, m.channelCode);
}

function canClientReceive(
  client: ConnectedClient,
  targetType: VoiceTargetType,
  channelCode: string,
  targetUserId?: string,
  senderId?: string
): boolean {
  if (client.ws.readyState !== WebSocket.OPEN) return false;
  if (targetType === 'direct') {
    if (!targetUserId || !senderId || !areFriends(senderId, targetUserId)) return false;
    return client.userId === targetUserId || client.userId === senderId;
  }
  return (
    Boolean(channelCode) &&
    isChannelMember(client.userId, channelCode)
  );
}

function broadcastFriendsForAffected(userIds?: string[]): void {
  const filterSet = userIds ? new Set(userIds) : null;
  for (const client of clients.values()) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    if (filterSet && !filterSet.has(client.userId)) continue;
    const state = buildFriendsStateForUser(client.userId);
    client.ws.send(
      JSON.stringify({
        type: 'users:update',
        users: state.friends,
        incomingRequests: state.incoming,
        outgoingRequests: state.outgoing,
      })
    );
  }
}

function broadcastDirectory(changedUserId?: string): void {
  if (!changedUserId) {
    broadcastFriendsForAffected();
    return;
  }
  const affected: string[] = [changedUserId];
  for (const f of Object.values(store.friendships)) {
    if (f.fromId === changedUserId) affected.push(f.toId);
    else if (f.toId === changedUserId) affected.push(f.fromId);
  }
  broadcastFriendsForAffected(affected);
}

function broadcastTargeted(
  targetType: VoiceTargetType,
  channelCode: string,
  payload: unknown,
  options?: { targetUserId?: string; senderId?: string; excludeWs?: WebSocket }
): number {
  const serialized = JSON.stringify(payload);
  let recipientCount = 0;
  for (const client of clients.values()) {
    if (options?.excludeWs && client.ws === options.excludeWs) continue;
    if (
      canClientReceive(
        client,
        targetType,
        channelCode,
        options?.targetUserId,
        options?.senderId
      )
    ) {
      client.ws.send(serialized);
      if (!options?.senderId || client.userId !== options.senderId) {
        recipientCount += 1;
      }
    }
  }
  return recipientCount;
}

interface FcmServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

let fcmAccessCache: { token: string; expiresAt: number; clientEmail: string } | null = null;

function parseFcmServiceAccount(): FcmServiceAccount | null {
  const raw = process.env.FCM_SERVICE_ACCOUNT;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<FcmServiceAccount>;
    if (
      typeof parsed.project_id === 'string' &&
      parsed.project_id &&
      typeof parsed.client_email === 'string' &&
      parsed.client_email &&
      typeof parsed.private_key === 'string' &&
      parsed.private_key
    ) {
      return {
        project_id: parsed.project_id,
        client_email: parsed.client_email,
        private_key: parsed.private_key.replace(/\\n/g, '\n'),
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function getFcmAccessToken(sa: FcmServiceAccount): Promise<string | null> {
  const nowMs = Date.now();
  if (
    fcmAccessCache &&
    fcmAccessCache.clientEmail === sa.client_email &&
    fcmAccessCache.expiresAt - 60_000 > nowMs
  ) {
    return fcmAccessCache.token;
  }

  const nowSec = Math.floor(nowMs / 1000);
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claimsB64 = Buffer.from(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: nowSec,
      exp: nowSec + 3600,
    })
  ).toString('base64url');
  const unsigned = `${headerB64}.${claimsB64}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  const sigB64 = signer.sign(sa.private_key).toString('base64url');
  const jwt = `${unsigned}.${sigB64}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${encodeURIComponent(jwt)}`,
  });
  if (!tokenRes.ok) return null;
  const json = (await tokenRes.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!json.access_token) return null;
  fcmAccessCache = {
    token: json.access_token,
    expiresAt: nowMs + (Number(json.expires_in) || 3600) * 1000,
    clientEmail: sa.client_email,
  };
  return json.access_token;
}

function getTargetPushTokens(
  senderId: string,
  targetType: VoiceTargetType,
  channelCode: string,
  targetUserId?: string
): PushTokenRecord[] {
  return Object.values(store.pushTokens).filter((row) => {
    if (row.userId === senderId) return false;
    if (targetType === 'direct') {
      return row.userId === targetUserId && areFriends(senderId, row.userId);
    }
    return Boolean(channelCode) && isChannelMember(row.userId, channelCode);
  });
}

async function dispatchFcmDataPush(
  tokens: PushTokenRecord[],
  dataPayload: Record<string, string>
): Promise<number> {
  if (tokens.length === 0) return 0;
  const sa = parseFcmServiceAccount();
  if (!sa) return 0;

  let accessToken: string | null = null;
  try {
    accessToken = await getFcmAccessToken(sa);
  } catch {
    return 0;
  }
  if (!accessToken) return 0;

  let sent = 0;
  let removedAny = false;
  await Promise.all(
    tokens.map(async (row) => {
      try {
        const res = await fetch(
          `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/messages:send`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              message: {
                token: row.token,
                data: dataPayload,
                android: { priority: 'HIGH', ttl: '60s' },
                apns: {
                  headers: { 'apns-priority': '10', 'apns-push-type': 'background' },
                  payload: { aps: { 'content-available': 1, sound: 'default' } },
                },
              },
            }),
          }
        );
        if (res.ok) {
          sent += 1;
          return;
        }
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: { status?: string; message?: string; details?: Array<{ errorCode?: string }> };
        };
        const fcmCode = errBody.error?.details?.find((d) => typeof d.errorCode === 'string')?.errorCode || '';
        const errMsg = (errBody.error?.message || '').toLowerCase();
        const statusStr = (errBody.error?.status || '').toUpperCase();
        if (
          res.status === 404 ||
          statusStr === 'NOT_FOUND' ||
          fcmCode === 'UNREGISTERED' ||
          fcmCode === 'NOT_REGISTERED' ||
          fcmCode === 'INVALID_REGISTRATION' ||
          fcmCode === 'NotRegistered' ||
          fcmCode === 'InvalidRegistration' ||
          (res.status === 400 &&
            (fcmCode === 'INVALID_ARGUMENT' ||
              errMsg.includes('registration token is not a valid') ||
              errMsg.includes('not a valid fcm registration token')))
        ) {
          delete store.pushTokens[row.token];
          removedAny = true;
        }
      } catch {
        // ignore transient network errors
      }
    })
  );
  if (removedAny) persistStore();
  return sent;
}

async function dispatchWebPush(message: VoiceMessageRecord, signedRelUrl: string): Promise<number> {
  const targets = Object.entries(store.subscriptions).filter(([, sub]) => {
    if (sub.userId === message.senderId) return false;
    if (message.targetType === 'direct') {
      return (
        sub.userId === message.targetUserId &&
        areFriends(message.senderId, sub.userId)
      );
    }
    return isChannelMember(sub.userId, message.channelCode);
  });

  if (targets.length === 0) return 0;

  const durationSec = Math.max(1, Math.round(message.durationMs / 1000));
  const scopeLabel =
    message.targetType === 'direct'
      ? 'Direct Voice'
      : message.channelCode;

  const payload = JSON.stringify({
    type: 'voice:push',
    kind: message.kind,
    msgId: message.id,
    channelCode: message.channelCode,
    targetType: message.targetType,
    targetUserId: message.targetUserId,
    senderId: message.senderId,
    senderName: `${message.senderName} (@${message.senderId})`,
    scopeLabel,
    durationSec,
    audioUrl: message.audioUrl,
    signedAudioUrl: signedRelUrl,
    createdAt: message.createdAt,
  });

  let sentCount = 0;
  let removedAny = false;

  await Promise.all(
    targets.map(async ([key, subRecord]) => {
      try {
        await webPush.sendNotification(subRecord.subscription, payload, {
          urgency: 'high',
          TTL: 120,
        });
        sentCount += 1;
      } catch (err: unknown) {
        const statusCode =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? (err as { statusCode?: number }).statusCode
            : undefined;
        if (statusCode === 404 || statusCode === 410) {
          delete store.subscriptions[key];
          removedAny = true;
        }
      }
    })
  );

  if (removedAny) {
    persistStore();
  }
  return sentCount;
}

interface RecentRingRecord {
  id: string;
  senderId: string;
  senderName: string;
  targetType: VoiceTargetType;
  targetUserId?: string;
  channelCode: string;
  toneId: string;
  toneLabel: string;
  createdAt: number;
}

let recentRings: RecentRingRecord[] = [];
const livePushCooldown = new Map<string, number>();

function getRecentRingsForUser(userId: string): RecentRingRecord[] {
  const cutoff = Date.now() - 90_000;
  recentRings = recentRings.filter((r) => r.createdAt >= cutoff);
  return recentRings.filter((r) => {
    if (r.senderId === userId) return false;
    if (r.targetType === 'direct') {
      return r.targetUserId === userId && areFriends(r.senderId, userId);
    }
    return Boolean(r.channelCode && isChannelMember(userId, r.channelCode));
  });
}

async function dispatchLiveCallPush(
  sender: AccountRecord,
  mode: 'live' | 'ptt',
  targetType: VoiceTargetType,
  channelCode: string,
  targetUserId?: string
): Promise<void> {
  const scopeKey = `${sender.userId}->${targetType}:${targetUserId || channelCode}`;
  const now = Date.now();
  const prevSent = livePushCooldown.get(scopeKey) || 0;
  if (now - prevSent < 12_000) return;

  const targets = Object.entries(store.subscriptions).filter(([, sub]) => {
    if (sub.userId === sender.userId) return false;
    if (targetType === 'direct') {
      return sub.userId === targetUserId && areFriends(sender.userId, sub.userId);
    }
    return isChannelMember(sub.userId, channelCode);
  });
  if (targets.length === 0) return;

  livePushCooldown.set(scopeKey, now);

  const scopeLabel = targetType === 'direct' ? 'Live Voice' : channelCode;
  const payload = JSON.stringify({
    type: 'live:push',
    mode,
    msgId: `live-${now}`,
    channelCode,
    targetType,
    targetUserId,
    senderId: sender.userId,
    senderName: `${sender.displayName} (@${sender.userId})`,
    scopeLabel,
    createdAt: now,
  });

  let removedAny = false;
  await Promise.all(
    targets.map(async ([key, subRecord]) => {
      try {
        await webPush.sendNotification(subRecord.subscription, payload, {
          urgency: 'high',
          TTL: 45,
        });
      } catch (err: unknown) {
        const statusCode =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? (err as { statusCode?: number }).statusCode
            : undefined;
        if (statusCode === 404 || statusCode === 410) {
          delete store.subscriptions[key];
          removedAny = true;
        }
      }
    })
  );
  if (removedAny) {
    persistStore();
  }
}

function verifyOriginOrCsrfHeader(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }

  const customHeader = req.headers['x-requested-with'];
  if (customHeader === 'VoiceBeam' || customHeader === 'VoxBeam') {
    next();
    return;
  }

  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) {
        next();
        return;
      }
    } catch {
      // fall through to 403
    }
  }

  res.status(403).json({ error: 'Cross-site request blocked' });
}

interface AuthedRequest extends Request {
  authUser?: AccountRecord;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const account = getAuthenticatedAccount(req);
  if (!account) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  req.authUser = account;
  next();
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '15mb' }));
  app.use('/api', verifyOriginOrCsrfHeader);

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      connectedClients: clients.size,
      registeredAccounts: Object.keys(store.accounts).length,
    });
  });

  app.get('/api/push/vapid-key', (_req, res) => {
    res.json({ publicKey: vapidKeys.publicKey });
  });

  app.get('/api/auth/me', (req, res) => {
    const account = getAuthenticatedAccount(req);
    if (!account) {
      res.status(401).json({ error: 'Not signed in' });
      return;
    }
    res.json({ user: toPublicUser(account) });
  });

  app.post('/api/auth/register', (req, res) => {
    const { userId, displayName, password } = req.body || {};
    const cleanId = normalizeUserId(String(userId || ''));
    if (!cleanId) {
      res.status(400).json({
        error: 'User ID must be 3 to 20 characters (letters, numbers, _ or -).',
      });
      return;
    }

    if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }

    if (store.accounts[cleanId]) {
      res.status(409).json({
        error: `User ID @${cleanId} is already registered. Choose another ID or sign in.`,
      });
      return;
    }

    const cleanName = String(displayName || cleanId).trim().slice(0, 32) || cleanId;
    const now = Date.now();

    const account: AccountRecord = {
      userId: cleanId,
      displayName: cleanName,
      passwordHash: hashPassword(password),
      channelCode: '',
      createdAt: now,
      lastSeenAt: now,
    };

    store.accounts[cleanId] = account;
    persistStore();

    const token = signSessionToken(cleanId);
    setSessionCookie(req, res, token);

    res.status(201).json({ user: toPublicUser(account) });
  });

  app.post('/api/auth/login', (req, res) => {
    const { userId, password } = req.body || {};
    const cleanId = normalizeUserId(String(userId || ''));
    if (!cleanId || typeof password !== 'string') {
      res.status(400).json({ error: 'Enter your User ID and password.' });
      return;
    }

    const account = store.accounts[cleanId];
    if (!account || !verifyPassword(password, account.passwordHash)) {
      res.status(401).json({ error: 'Invalid User ID or password.' });
      return;
    }

    account.lastSeenAt = Date.now();
    persistStore();

    const token = signSessionToken(account.userId);
    setSessionCookie(req, res, token);

    res.json({ user: toPublicUser(account) });
  });

  app.post('/api/auth/logout', (req, res) => {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.post('/api/auth/profile', requireAuth, (req: AuthedRequest, res) => {
    const account = req.authUser!;
    const { displayName, channelCode } = req.body || {};

    if (typeof displayName === 'string' && displayName.trim()) {
      account.displayName = displayName.trim().slice(0, 32);
    }
    if (typeof channelCode === 'string') {
      const requested = normalizeChannelCode(channelCode);
      if (requested && isChannelMember(account.userId, requested)) {
        account.channelCode = requested;
      } else if (!channelCode.trim()) {
        account.channelCode = '';
      }
    }
    account.lastSeenAt = Date.now();

    if (store.subscriptions[account.userId]) {
      store.subscriptions[account.userId].displayName = account.displayName;
      store.subscriptions[account.userId].channelCode = account.channelCode;
      store.subscriptions[account.userId].updatedAt = Date.now();
    }

    for (const client of clients.values()) {
      if (client.userId === account.userId) {
        client.displayName = account.displayName;
        client.channelCode = account.channelCode;
      }
    }

    persistStore();
    broadcastDirectory(account.userId);
    res.json({ user: toPublicUser(account) });
  });

  app.get('/api/friends', requireAuth, (req: AuthedRequest, res) => {
    const account = req.authUser!;
    res.json(buildFriendsStateForUser(account.userId));
  });

  app.get('/api/users/lookup', requireAuth, (req: AuthedRequest, res) => {
    const account = req.authUser!;
    const cleanId = normalizeUserId(String(req.query.id || ''));
    if (!cleanId) {
      res.status(400).json({ error: 'Enter the exact real username (3–20 characters).' });
      return;
    }
    if (cleanId === account.userId) {
      res.status(400).json({ error: 'That is your own username.' });
      return;
    }
    const found = store.accounts[cleanId];
    if (!found) {
      res.status(404).json({ error: `No account exists with exact username @${cleanId}.` });
      return;
    }

    const rel = getFriendship(account.userId, cleanId);
    const relationStatus = !rel
      ? 'none'
      : rel.status === 'accepted'
        ? 'accepted'
        : rel.fromId === account.userId
          ? 'outgoing_pending'
          : 'incoming_pending';

    let online = false;
    let isTalking = false;
    if (relationStatus === 'accepted') {
      for (const client of clients.values()) {
        if (client.ws.readyState === WebSocket.OPEN && client.userId === cleanId) {
          online = true;
          if (client.isTalking) isTalking = true;
        }
      }
    }

    res.json({
      user: {
        userId: found.userId,
        displayName: found.displayName,
        relationStatus,
        ...(relationStatus === 'accepted'
          ? {
              online,
              isTalking,
              hasPush: hasAnyPushForUser(found.userId),
            }
          : {}),
      },
    });
  });

  app.post('/api/friends/request', requireAuth, (req: AuthedRequest, res) => {
    const account = req.authUser!;
    const cleanId = normalizeUserId(String(req.body?.userId || ''));
    if (!cleanId) {
      res.status(400).json({ error: 'Enter the exact real username (3–20 characters).' });
      return;
    }
    if (cleanId === account.userId) {
      res.status(400).json({ error: 'You cannot send a friend request to yourself.' });
      return;
    }
    const found = store.accounts[cleanId];
    if (!found) {
      res.status(404).json({ error: `No account exists with exact username @${cleanId}.` });
      return;
    }

    const key = getPairKey(account.userId, cleanId);
    const existing = store.friendships[key];
    const now = Date.now();

    if (existing) {
      if (existing.status === 'accepted') {
        res.json({ ok: true, status: 'accepted', ...buildFriendsStateForUser(account.userId) });
        return;
      }
      if (existing.toId === account.userId) {
        // Mutual request: auto-accept incoming request
        existing.status = 'accepted';
        existing.updatedAt = now;
        persistStore();
        broadcastFriendsForAffected([account.userId, cleanId]);
        res.json({ ok: true, status: 'accepted', ...buildFriendsStateForUser(account.userId) });
        return;
      }
      res.json({ ok: true, status: 'outgoing_pending', ...buildFriendsStateForUser(account.userId) });
      return;
    }

    store.friendships[key] = {
      pairKey: key,
      fromId: account.userId,
      toId: cleanId,
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    };
    persistStore();
    broadcastFriendsForAffected([account.userId, cleanId]);
    res.json({ ok: true, status: 'outgoing_pending', ...buildFriendsStateForUser(account.userId) });
  });

  app.post('/api/friends/accept', requireAuth, (req: AuthedRequest, res) => {
    const account = req.authUser!;
    const cleanId = normalizeUserId(String(req.body?.userId || ''));
    if (!cleanId) {
      res.status(400).json({ error: 'Invalid username.' });
      return;
    }
    const key = getPairKey(account.userId, cleanId);
    const existing = store.friendships[key];
    if (!existing || existing.status !== 'pending' || existing.toId !== account.userId) {
      res.status(404).json({ error: 'No pending friend request from that user.' });
      return;
    }
    existing.status = 'accepted';
    existing.updatedAt = Date.now();
    persistStore();
    broadcastFriendsForAffected([account.userId, cleanId]);
    res.json({ ok: true, ...buildFriendsStateForUser(account.userId) });
  });

  app.post('/api/friends/decline', requireAuth, (req: AuthedRequest, res) => {
    const account = req.authUser!;
    const cleanId = normalizeUserId(String(req.body?.userId || ''));
    if (!cleanId) {
      res.status(400).json({ error: 'Invalid username.' });
      return;
    }
    const key = getPairKey(account.userId, cleanId);
    const existing = store.friendships[key];
    if (existing && existing.status === 'pending') {
      delete store.friendships[key];
      persistStore();
      broadcastFriendsForAffected([account.userId, cleanId]);
    }
    res.json({ ok: true, ...buildFriendsStateForUser(account.userId) });
  });

  app.delete('/api/friends/:userId', requireAuth, (req: AuthedRequest, res) => {
    const account = req.authUser!;
    const cleanId = normalizeUserId(String(req.params.userId || ''));
    if (!cleanId) {
      res.status(400).json({ error: 'Invalid username.' });
      return;
    }
    const key = getPairKey(account.userId, cleanId);
    if (store.friendships[key]) {
      delete store.friendships[key];
      persistStore();
      broadcastFriendsForAffected([account.userId, cleanId]);
    }
    res.json({ ok: true, ...buildFriendsStateForUser(account.userId) });
  });

  app.get('/api/channels', requireAuth, (req: AuthedRequest, res) => {
    const account = req.authUser!;
    res.json({ channels: getChannelsForUser(account.userId) });
  });

  app.post('/api/channels/create', requireAuth, (req: AuthedRequest, res) => {
    const account = req.authUser!;
    const cleanCode = normalizeChannelCode(String(req.body?.code || ''));
    if (!cleanCode || cleanCode.length < 4) {
      res.status(400).json({ error: 'Channel name must be 4–24 characters (letters, numbers, or -).' });
      return;
    }
    if (store.channels[cleanCode]) {
      res.status(409).json({
        error: `Channel #${cleanCode} already exists. Use "Join Exact Channel" to join it.`,
      });
      return;
    }
    store.channels[cleanCode] = {
      code: cleanCode,
      creatorId: account.userId,
      createdAt: Date.now(),
      members: [account.userId],
    };
    account.channelCode = cleanCode;
    for (const client of clients.values()) {
      if (client.userId === account.userId) {
        client.channelCode = cleanCode;
      }
    }
    persistStore();
    res.status(201).json({
      ok: true,
      channelCode: cleanCode,
      channels: getChannelsForUser(account.userId),
    });
  });

  app.post('/api/channels/join', requireAuth, (req: AuthedRequest, res) => {
    const account = req.authUser!;
    const cleanCode = normalizeChannelCode(String(req.body?.code || ''));
    if (!cleanCode) {
      res.status(400).json({ error: 'Enter the exact full channel name.' });
      return;
    }
    const ch = store.channels[cleanCode];
    if (!ch) {
      res.status(404).json({
        error: `No channel found with exact name #${cleanCode}.`,
      });
      return;
    }
    if (!ch.members.includes(account.userId)) {
      ch.members.push(account.userId);
    }
    account.channelCode = cleanCode;
    for (const client of clients.values()) {
      if (client.userId === account.userId) {
        client.channelCode = cleanCode;
      }
    }
    persistStore();
    res.json({
      ok: true,
      channelCode: cleanCode,
      channels: getChannelsForUser(account.userId),
    });
  });

  app.post('/api/channels/leave', requireAuth, (req: AuthedRequest, res) => {
    const account = req.authUser!;
    const cleanCode = normalizeChannelCode(String(req.body?.code || ''));
    if (!cleanCode) {
      res.status(400).json({ error: 'Invalid channel name.' });
      return;
    }
    const ch = store.channels[cleanCode];
    if (ch) {
      ch.members = ch.members.filter((m) => m !== account.userId);
      if (ch.members.length === 0) {
        delete store.channels[cleanCode];
      }
    }
    const remaining = getChannelsForUser(account.userId);
    const nextCode = account.channelCode === cleanCode ? (remaining[0]?.code || '') : account.channelCode;
    account.channelCode = nextCode;
    for (const client of clients.values()) {
      if (client.userId === account.userId) {
        client.channelCode = nextCode;
      }
    }
    persistStore();
    res.json({
      ok: true,
      channelCode: nextCode,
      channels: remaining,
    });
  });

  app.post('/api/push/subscribe', requireAuth, (req: AuthedRequest, res) => {
    const account = req.authUser!;
    const { channelCode, subscription } = req.body || {};
    if (!subscription?.endpoint) {
      res.status(400).json({ error: 'Missing required subscription endpoint' });
      return;
    }
    const requested = normalizeChannelCode(String(channelCode || account.channelCode || ''));
    const cleanChannel = requested && isChannelMember(account.userId, requested) ? requested : '';

    store.subscriptions[account.userId] = {
      userId: account.userId,
      displayName: account.displayName,
      channelCode: cleanChannel,
      subscription,
      updatedAt: Date.now(),
    };

    persistStore();
    broadcastDirectory(account.userId);
    res.json({ ok: true, userId: account.userId, channelCode: cleanChannel });
  });

  app.post('/api/push/unsubscribe', requireAuth, (req: AuthedRequest, res) => {
    const account = req.authUser!;
    delete store.subscriptions[account.userId];
    persistStore();
    broadcastDirectory(account.userId);
    res.json({ ok: true });
  });

  app.post('/api/push/register', requireAuth, (req: AuthedRequest, res) => {
    const account = req.authUser!;
    const cleanToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (cleanToken.length < 16 || cleanToken.length > 4096) {
      res.status(400).json({ error: 'Invalid push token' });
      return;
    }
    const cleanPlatform: 'android' | 'ios' = req.body?.platform === 'ios' ? 'ios' : 'android';
    store.pushTokens[cleanToken] = {
      token: cleanToken,
      userId: account.userId,
      platform: cleanPlatform,
      updatedAt: Date.now(),
    };
    persistStore();
    broadcastDirectory(account.userId);
    res.json({ ok: true, userId: account.userId, platform: cleanPlatform });
  });

  app.post('/api/push/unregister', requireAuth, (req: AuthedRequest, res) => {
    const account = req.authUser!;
    const cleanToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (cleanToken) {
      if (store.pushTokens[cleanToken]?.userId === account.userId) {
        delete store.pushTokens[cleanToken];
      }
    } else {
      for (const [k, row] of Object.entries(store.pushTokens)) {
        if (row.userId === account.userId) delete store.pushTokens[k];
      }
    }
    persistStore();
    broadcastDirectory(account.userId);
    res.json({ ok: true });
  });

  app.post('/api/voice/send', requireAuth, async (req: AuthedRequest, res) => {
    const account = req.authUser!;
    const {
      id,
      channelCode,
      targetType,
      targetUserId,
      durationMs,
      audioBase64,
      kind,
      waveform,
    } = req.body || {};

    if (!audioBase64 || typeof audioBase64 !== 'string') {
      res.status(400).json({ error: 'Invalid voice payload' });
      return;
    }

    const cleanTargetType: VoiceTargetType =
      targetType === 'direct' ? 'direct' : 'channel';
    const cleanChannel =
      cleanTargetType === 'channel'
        ? normalizeChannelCode(String(channelCode || account.channelCode || '')) || ''
        : '';
    const cleanTargetUserId =
      cleanTargetType === 'direct' && targetUserId
        ? normalizeUserId(String(targetUserId)) || undefined
        : undefined;

    if (cleanTargetType === 'direct') {
      if (!cleanTargetUserId) {
        res.status(400).json({ error: 'Select a valid target username.' });
        return;
      }
      if (!store.accounts[cleanTargetUserId]) {
        res.status(404).json({ error: `Username @${cleanTargetUserId} does not exist.` });
        return;
      }
      if (!areFriends(account.userId, cleanTargetUserId)) {
        res.status(403).json({
          error: `Send a friend request and wait for @${cleanTargetUserId} to accept before talking.`,
        });
        return;
      }
    } else {
      if (!cleanChannel || !isChannelMember(account.userId, cleanChannel)) {
        res.status(403).json({
          error: 'Create or join this channel by exact name before sending voice here.',
        });
        return;
      }
    }

    const msgId =
      typeof id === 'string' && /^[a-zA-Z0-9_-]{6,64}$/.test(id)
        ? id
        : crypto.randomUUID();

    const duplicate = store.messages.find((m) => m.id === msgId);
    if (duplicate) {
      res.json({ ok: true, message: duplicate, pushSent: 0 });
      return;
    }

    const base64Data = audioBase64.includes(',')
      ? audioBase64.split(',')[1]
      : audioBase64;
    const audioBuffer = Buffer.from(base64Data, 'base64');

    if (audioBuffer.length < 44 || audioBuffer.length > 10 * 1024 * 1024) {
      res.status(400).json({ error: 'Audio buffer out of allowed bounds' });
      return;
    }

    const filePath = path.resolve(AUDIO_DIR, `${msgId}.wav`);
    if (!filePath.startsWith(AUDIO_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid message path' });
      return;
    }
    fs.writeFileSync(filePath, audioBuffer);

    const targetAccount = cleanTargetUserId
      ? store.accounts[cleanTargetUserId]
      : undefined;

    const record: VoiceMessageRecord = {
      id: msgId,
      channelCode: cleanChannel,
      targetType: cleanTargetType,
      targetUserId: cleanTargetUserId,
      targetName: targetAccount?.displayName || cleanTargetUserId,
      senderId: account.userId,
      senderName: account.displayName,
      durationMs: Math.max(200, Number(durationMs) || 1000),
      createdAt: Date.now(),
      audioUrl: `/api/audio/${msgId}.wav`,
      kind: kind === 'live-archive' ? 'live-archive' : 'voice',
      waveform: Array.isArray(waveform)
        ? waveform.slice(0, 32).map((n) => Math.max(0.08, Math.min(1, Number(n) || 0.2)))
        : [],
    };

    store.messages = [...store.messages, record].slice(-120);
    persistStore();
    pruneAudioFiles();

    broadcastTargeted(
      cleanTargetType,
      cleanChannel,
      { type: 'voice:message', message: record },
      { targetUserId: cleanTargetUserId, senderId: account.userId }
    );

    const clipSig = signClipToken(msgId);
    const signedRelUrl = `${record.audioUrl}?clipSig=${encodeURIComponent(clipSig)}`;
    const baseOrigin = `${req.protocol}://${req.get('host') || `localhost:${PORT}`}`;
    const fullClipUrl = `${baseOrigin}${signedRelUrl}`;

    const pushSent = await dispatchWebPush(record, signedRelUrl);
    const clipSeconds = Math.max(1, Math.round(record.durationMs / 1000));
    const fcmTokens = getTargetPushTokens(
      account.userId,
      cleanTargetType,
      cleanChannel,
      cleanTargetUserId
    );
    const fcmSent = await dispatchFcmDataPush(fcmTokens, {
      type: 'voice',
      from: `@${account.userId}`,
      senderId: account.userId,
      senderName: `${account.displayName} (@${account.userId})`,
      msgId,
      clipUrl: fullClipUrl,
      audioUrl: signedRelUrl,
      clipSeconds: String(clipSeconds),
      targetType: cleanTargetType,
      channelCode: cleanChannel,
    });

    res.json({ ok: true, message: record, pushSent, fcmSent });
  });

  app.post('/api/voice/ping', requireAuth, async (req: AuthedRequest, res) => {
    const account = req.authUser!;
    const { id, channelCode, targetType, targetUserId, toneId, cancel } = req.body || {};

    const toneLabels: Record<string, string> = {
      chime: 'Soft Chime',
      ripple: 'Water Ripple',
      breeze: 'Air Breeze',
      pulse: 'Light Ping',
      spark: 'Crystal Tap',
      trill: 'Soft Doorbell',
    };
    const cleanToneId =
      typeof toneId === 'string' && toneId in toneLabels ? toneId : 'chime';
    const cleanToneLabel = toneLabels[cleanToneId];

    const cleanTargetType: VoiceTargetType =
      targetType === 'direct' ? 'direct' : 'channel';
    const cleanChannel =
      cleanTargetType === 'channel'
        ? normalizeChannelCode(String(channelCode || account.channelCode || '')) || ''
        : '';
    const cleanTargetUserId =
      cleanTargetType === 'direct' && targetUserId
        ? normalizeUserId(String(targetUserId)) || undefined
        : undefined;

    if (cleanTargetType === 'direct') {
      if (!cleanTargetUserId) {
        res.status(400).json({ error: 'Select a valid target username.' });
        return;
      }
      if (!areFriends(account.userId, cleanTargetUserId)) {
        res.status(403).json({
          error: `Friend request must be accepted by @${cleanTargetUserId} before ringing.`,
        });
        return;
      }
    } else {
      if (!cleanChannel || !isChannelMember(account.userId, cleanChannel)) {
        res.status(403).json({
          error: 'Create or join this channel by exact name before ringing.',
        });
        return;
      }
    }

    const now = Date.now();
    const ringId =
      typeof id === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(id)
        ? id
        : `ring-${now}`;

    if (cancel) {
      recentRings = recentRings.filter((r) => r.id !== ringId && r.senderId !== account.userId);
      broadcastTargeted(
        cleanTargetType,
        cleanChannel,
        {
          type: 'ring:cancel',
          msgId: ringId,
          senderId: account.userId,
          targetType: cleanTargetType,
          targetUserId: cleanTargetUserId,
          channelCode: cleanChannel,
          createdAt: now,
        },
        { targetUserId: cleanTargetUserId, senderId: account.userId }
      );
      const fcmTokens = getTargetPushTokens(
        account.userId,
        cleanTargetType,
        cleanChannel,
        cleanTargetUserId
      );
      const fcmSent = await dispatchFcmDataPush(fcmTokens, {
        type: 'cancel',
        from: `@${account.userId}`,
        senderId: account.userId,
        msgId: ringId,
        clipUrl: '',
        clipSeconds: '0',
        targetType: cleanTargetType,
        channelCode: cleanChannel,
      });
      res.json({ ok: true, id: ringId, onlineDelivered: 0, pushSent: 0, fcmSent });
      return;
    }

    const ringRecord: RecentRingRecord = {
      id: ringId,
      senderId: account.userId,
      senderName: account.displayName,
      targetType: cleanTargetType,
      targetUserId: cleanTargetUserId,
      channelCode: cleanChannel,
      toneId: cleanToneId,
      toneLabel: cleanToneLabel,
      createdAt: now,
    };
    recentRings = [...recentRings.filter((r) => now - r.createdAt < 90_000), ringRecord].slice(-50);

    const onlineDelivered = broadcastTargeted(
      cleanTargetType,
      cleanChannel,
      {
        type: 'ring:alert',
        msgId: ringId,
        ...ringRecord,
      },
      { targetUserId: cleanTargetUserId, senderId: account.userId }
    );

    const targets = Object.entries(store.subscriptions).filter(([, sub]) => {
      if (sub.userId === account.userId) return false;
      if (cleanTargetType === 'direct') {
        return sub.userId === cleanTargetUserId && areFriends(account.userId, sub.userId);
      }
      return isChannelMember(sub.userId, cleanChannel);
    });

    let pushSent = 0;
    let removedAny = false;
    if (targets.length > 0) {
      const scopeLabel =
        cleanTargetType === 'direct'
          ? 'Direct Ring'
          : cleanChannel;
      const payload = JSON.stringify({
        type: 'ring:push',
        msgId: ringId,
        channelCode: cleanChannel,
        targetType: cleanTargetType,
        targetUserId: cleanTargetUserId,
        senderId: account.userId,
        senderName: `${account.displayName} (@${account.userId})`,
        scopeLabel,
        toneId: cleanToneId,
        toneLabel: cleanToneLabel,
        createdAt: now,
      });

      await Promise.all(
        targets.map(async ([key, subRecord]) => {
          try {
            await webPush.sendNotification(subRecord.subscription, payload, {
              urgency: 'high',
              TTL: 60,
            });
            pushSent += 1;
          } catch (err: unknown) {
            const statusCode =
              typeof err === 'object' && err !== null && 'statusCode' in err
                ? (err as { statusCode?: number }).statusCode
                : undefined;
            if (statusCode === 404 || statusCode === 410) {
              delete store.subscriptions[key];
              removedAny = true;
            }
          }
        })
      );
      if (removedAny) {
        persistStore();
      }
    }

    const fcmTokens = getTargetPushTokens(
      account.userId,
      cleanTargetType,
      cleanChannel,
      cleanTargetUserId
    );
    const fcmSent = await dispatchFcmDataPush(fcmTokens, {
      type: 'ring',
      from: `@${account.userId}`,
      senderId: account.userId,
      senderName: `${account.displayName} (@${account.userId})`,
      msgId: ringId,
      clipUrl: '',
      clipSeconds: '0',
      targetType: cleanTargetType,
      channelCode: cleanChannel,
      toneId: cleanToneId,
    });

    res.json({ ok: true, id: ringId, onlineDelivered, pushSent, fcmSent, toneId: cleanToneId });
  });

  app.post('/api/voice/cancel', requireAuth, async (req: AuthedRequest, res) => {
    const account = req.authUser!;
    const { id, msgId, channelCode, targetType, targetUserId } = req.body || {};

    const cleanTargetType: VoiceTargetType =
      targetType === 'direct' ? 'direct' : 'channel';
    const cleanChannel =
      cleanTargetType === 'channel'
        ? normalizeChannelCode(String(channelCode || account.channelCode || '')) || ''
        : '';
    const cleanTargetUserId =
      cleanTargetType === 'direct' && targetUserId
        ? normalizeUserId(String(targetUserId)) || undefined
        : undefined;

    if (cleanTargetType === 'direct') {
      if (!cleanTargetUserId || !areFriends(account.userId, cleanTargetUserId)) {
        res.status(403).json({ error: 'Invalid target user.' });
        return;
      }
    } else if (!cleanChannel || !isChannelMember(account.userId, cleanChannel)) {
      res.status(403).json({ error: 'Invalid channel.' });
      return;
    }

    const rawId = msgId || id || '';
    const cancelId =
      typeof rawId === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(rawId)
        ? rawId
        : `cancel-${Date.now()}`;

    recentRings = recentRings.filter((r) => r.id !== cancelId && r.senderId !== account.userId);

    broadcastTargeted(
      cleanTargetType,
      cleanChannel,
      {
        type: 'ring:cancel',
        msgId: cancelId,
        senderId: account.userId,
        targetType: cleanTargetType,
        targetUserId: cleanTargetUserId,
        channelCode: cleanChannel,
        createdAt: Date.now(),
      },
      { targetUserId: cleanTargetUserId, senderId: account.userId }
    );

    const fcmTokens = getTargetPushTokens(
      account.userId,
      cleanTargetType,
      cleanChannel,
      cleanTargetUserId
    );
    const fcmSent = await dispatchFcmDataPush(fcmTokens, {
      type: 'cancel',
      from: `@${account.userId}`,
      senderId: account.userId,
      msgId: cancelId,
      clipUrl: '',
      clipSeconds: '0',
      targetType: cleanTargetType,
      channelCode: cleanChannel,
    });

    res.json({ ok: true, msgId: cancelId, fcmSent });
  });

  app.get('/api/audio/:filename', (req, res) => {
    const account = getAuthenticatedAccount(req);
    const safeName = path.basename(req.params.filename);
    if (!/^[a-zA-Z0-9_-]+\.wav$/.test(safeName)) {
      res.status(400).end();
      return;
    }
    const msgId = path.basename(safeName, '.wav');
    const msg = store.messages.find((m) => m.id === msgId);
    const clipSig = typeof req.query.clipSig === 'string' ? req.query.clipSig : '';

    if (account) {
      if (msg && !canUserAccessMessage(account, msg)) {
        res.status(403).end();
        return;
      }
    } else if (!verifyClipToken(clipSig, msgId)) {
      res.status(401).end();
      return;
    }

    const filePath = path.resolve(AUDIO_DIR, safeName);
    if (!filePath.startsWith(AUDIO_DIR + path.sep) || !fs.existsSync(filePath)) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    fs.createReadStream(filePath).pipe(res);
  });

  app.delete('/api/messages', requireAuth, (req: AuthedRequest, res) => {
    const account = req.authUser!;
    const channelCode = normalizeChannelCode(String(req.query.channel || account.channelCode || ''));
    const peerId = req.query.peer ? normalizeUserId(String(req.query.peer)) : null;

    store.messages = store.messages.filter((m) => {
      if (peerId) {
        if (
          m.targetType === 'direct' &&
          ((m.senderId === account.userId && m.targetUserId === peerId) ||
            (m.senderId === peerId && m.targetUserId === account.userId))
        ) {
          return false;
        }
        return true;
      }
      if (m.targetType === 'direct') {
        return true;
      }
      if (channelCode && isChannelMember(account.userId, channelCode)) {
        return m.channelCode !== channelCode;
      }
      return true;
    });
    persistStore();
    pruneAudioFiles();
    for (const client of clients.values()) {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(
          JSON.stringify({
            type: 'messages:sync',
            messages: getMessagesForUser(client.userId),
          })
        );
      }
    }
    res.json({ ok: true });
  });

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    const pathname = new URL(req.url || '/', 'http://localhost').pathname;
    if (pathname === '/ws') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    }
  });

  wss.on('connection', (ws, req) => {
    const account = getAuthenticatedAccount(req);
    if (!account) {
      ws.close(4001, 'Authentication required');
      return;
    }

    const validChannel =
      account.channelCode && isChannelMember(account.userId, account.channelCode)
        ? account.channelCode
        : '';

    const initialClient: ConnectedClient = {
      ws,
      userId: account.userId,
      displayName: account.displayName,
      channelCode: validChannel,
      isTalking: false,
      joinedAt: Date.now(),
    };
    clients.set(ws, initialClient);

    account.lastSeenAt = Date.now();
    persistStore();

    const friendsState = buildFriendsStateForUser(account.userId);
    ws.send(
      JSON.stringify({
        type: 'session:init',
        userId: account.userId,
        channelCode: initialClient.channelCode,
        users: friendsState.friends,
        incomingRequests: friendsState.incoming,
        outgoingRequests: friendsState.outgoing,
        channels: getChannelsForUser(account.userId),
        messages: getMessagesForUser(account.userId),
        recentRings: getRecentRingsForUser(account.userId),
      })
    );
    broadcastDirectory(account.userId);

    ws.on('message', (rawData) => {
      try {
        const data = JSON.parse(rawData.toString());
        if (!data || typeof data.type !== 'string') return;

        const client = clients.get(ws);
        if (!client) return;

        if (data.type === 'join') {
          const requested = normalizeChannelCode(String(data.channelCode || ''));
          const nextChannel =
            requested && isChannelMember(client.userId, requested) ? requested : '';
          client.channelCode = nextChannel;
          account.channelCode = nextChannel;
          account.lastSeenAt = Date.now();
          persistStore();

          const state = buildFriendsStateForUser(client.userId);
          ws.send(
            JSON.stringify({
              type: 'session:init',
              userId: client.userId,
              channelCode: nextChannel,
              users: state.friends,
              incomingRequests: state.incoming,
              outgoingRequests: state.outgoing,
              channels: getChannelsForUser(client.userId),
              messages: getMessagesForUser(client.userId),
            })
          );
          broadcastDirectory(client.userId);
          return;
        }

        if (data.type === 'ptt:start') {
          const targetType: VoiceTargetType =
            data.targetType === 'direct' ? 'direct' : 'channel';
          const targetUserId =
            targetType === 'direct' && data.targetUserId
              ? normalizeUserId(String(data.targetUserId)) || undefined
              : undefined;
          const activeChannel =
            targetType === 'channel'
              ? normalizeChannelCode(String(data.channelCode || client.channelCode || '')) || ''
              : '';

          if (targetType === 'direct') {
            if (!targetUserId || !areFriends(client.userId, targetUserId)) return;
          } else {
            if (!activeChannel || !isChannelMember(client.userId, activeChannel)) return;
          }

          const liveMode = data.mode === 'ptt' ? 'ptt' : 'live';
          client.isTalking = true;
          broadcastTargeted(
            targetType,
            activeChannel,
            {
              type: 'live:start',
              mode: liveMode,
              senderId: client.userId,
              senderName: client.displayName,
              targetType,
              targetUserId,
              channelCode: activeChannel,
              startedAt: Date.now(),
            },
            { targetUserId, senderId: client.userId, excludeWs: ws }
          );
          const senderAcc = store.accounts[client.userId];
          if (senderAcc) {
            void dispatchLiveCallPush(senderAcc, liveMode, targetType, activeChannel, targetUserId);
          }
          broadcastDirectory(client.userId);
          return;
        }

        if (data.type === 'ptt:chunk') {
          if (typeof data.pcmBase64 !== 'string') return;
          const targetType: VoiceTargetType =
            data.targetType === 'direct' ? 'direct' : 'channel';
          const targetUserId =
            targetType === 'direct' && data.targetUserId
              ? normalizeUserId(String(data.targetUserId)) || undefined
              : undefined;
          const activeChannel =
            targetType === 'channel'
              ? normalizeChannelCode(String(data.channelCode || client.channelCode || '')) || ''
              : '';

          if (targetType === 'direct') {
            if (!targetUserId || !areFriends(client.userId, targetUserId)) return;
          } else {
            if (!activeChannel || !isChannelMember(client.userId, activeChannel)) return;
          }

          broadcastTargeted(
            targetType,
            activeChannel,
            {
              type: 'live:chunk',
              senderId: client.userId,
              senderName: client.displayName,
              targetType,
              targetUserId,
              channelCode: activeChannel,
              pcmBase64: data.pcmBase64,
              sampleRate: Number(data.sampleRate) || 16000,
              seq: Number(data.seq) || 0,
            },
            { targetUserId, senderId: client.userId, excludeWs: ws }
          );
          return;
        }

        if (data.type === 'ptt:stop') {
          client.isTalking = false;
          const targetType: VoiceTargetType =
            data.targetType === 'direct' ? 'direct' : 'channel';
          const targetUserId =
            targetType === 'direct' && data.targetUserId
              ? normalizeUserId(String(data.targetUserId)) || undefined
              : undefined;
          const activeChannel =
            targetType === 'channel'
              ? normalizeChannelCode(String(data.channelCode || client.channelCode || '')) || ''
              : '';

          if (
            (targetType === 'direct' && targetUserId && areFriends(client.userId, targetUserId)) ||
            (targetType === 'channel' && activeChannel && isChannelMember(client.userId, activeChannel))
          ) {
            broadcastTargeted(
              targetType,
              activeChannel,
              {
                type: 'live:stop',
                senderId: client.userId,
                senderName: client.displayName,
                targetType,
                targetUserId,
                channelCode: activeChannel,
              },
              { targetUserId, senderId: client.userId, excludeWs: ws }
            );
          }
          broadcastDirectory(client.userId);
          return;
        }

        if (data.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
        }
      } catch {
        // Ignore malformed packets
      }
    });

    ws.on('close', () => {
      const client = clients.get(ws);
      if (client) {
        clients.delete(ws);
        const acc = store.accounts[client.userId];
        if (acc) {
          acc.lastSeenAt = Date.now();
          persistStore();
        }

        if (client.isTalking) {
          for (const other of clients.values()) {
            if (other.ws.readyState !== WebSocket.OPEN) continue;
            const sharedChannel =
              client.channelCode && isChannelMember(other.userId, client.channelCode);
            if (areFriends(client.userId, other.userId) || sharedChannel) {
              other.ws.send(
                JSON.stringify({
                  type: 'live:stop',
                  senderId: client.userId,
                  senderName: client.displayName,
                })
              );
            }
          }
        }
        broadcastDirectory(client.userId);
      }
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        allowedHosts: true,
        ws: {
          server: httpServer,
          path: '/__vite_ws',
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`VoiceBeam server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Server failed to start:', err);
  process.exit(1);
});
