import { DurableObject } from 'cloudflare:workers';

export interface Env {
  ASSETS: Fetcher;
  RELAY: DurableObjectNamespace<VoiceRelayDO>;
  SESSION_SECRET?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  FCM_SERVICE_ACCOUNT?: string;
}

type VoiceTargetType = 'channel' | 'direct';

type AccountRow = {
  user_id: string;
  display_name: string;
  password_hash: string;
  channel_code: string;
  created_at: number;
  last_seen_at: number;
};

type SubRow = {
  user_id: string;
  display_name: string;
  channel_code: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  updated_at: number;
};

type PushTokenRow = {
  token: string;
  user_id: string;
  platform: string;
  updated_at: number;
};

type MessageRow = {
  id: string;
  channel_code: string;
  target_type: VoiceTargetType;
  target_user_id: string | null;
  target_name: string | null;
  sender_id: string;
  sender_name: string;
  duration_ms: number;
  created_at: number;
  audio_url: string;
  kind: 'voice' | 'live-archive';
  waveform: string;
};

type FriendshipRow = {
  pair_key: string;
  from_id: string;
  to_id: string;
  status: 'pending' | 'accepted';
  created_at: number;
  updated_at: number;
};

type ChannelRow = {
  code: string;
  creator_id: string;
  created_at: number;
  join_mode?: string;
};

type ChannelMemberRow = {
  channel_code: string;
  user_id: string;
  joined_at: number;
  role?: string;
};

type ChannelRequestRow = {
  channel_code: string;
  user_id: string;
  kind: 'request' | 'invite';
  invited_by: string | null;
  status: 'pending' | 'accepted' | 'declined';
  created_at: number;
};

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

interface WsAttachment {
  userId: string;
  displayName: string;
  channelCode: string;
  isTalking: boolean;
}

interface VapidKeyPair {
  publicKey: string;
  privateJwk: JsonWebKey;
}

const SESSION_COOKIE_NAME = 'voxbeam_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30;

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str: string): Uint8Array {
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  const b64 = (str + pad).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return `pbkdf2:${toBase64Url(salt)}:${toBase64Url(new Uint8Array(bits))}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2') return false;
  const salt = fromBase64Url(parts[1]);
  const expected = fromBase64Url(parts[2]);

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return timingSafeEqual(new Uint8Array(bits), expected);
}

async function signSessionToken(userId: string, secret: string): Promise<string> {
  const exp = Date.now() + SESSION_TTL_MS;
  const payloadBytes = new TextEncoder().encode(JSON.stringify({ userId, exp }));
  const payload = toBase64Url(payloadBytes);
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return `${payload}.${toBase64Url(new Uint8Array(sigBuf))}`;
}

async function verifySessionToken(
  token: string,
  secret: string
): Promise<{ userId: string } | null> {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const expectedSig = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload))
  );
  const actualSig = fromBase64Url(sig);
  if (!timingSafeEqual(actualSig, expectedSig)) return null;

  try {
    const json = new TextDecoder().decode(fromBase64Url(payload));
    const parsed = JSON.parse(json) as { userId?: string; exp?: number };
    if (!parsed.userId || !parsed.exp || Date.now() > parsed.exp) return null;
    return { userId: parsed.userId };
  } catch {
    return null;
  }
}

async function signClipToken(
  msgId: string,
  secret: string,
  ttlMs = 10 * 60 * 1000
): Promise<string> {
  const exp = Date.now() + ttlMs;
  const msg = `clip:${msgId}:${exp}`;
  const sig = await hmacSha256(
    new TextEncoder().encode(secret),
    new TextEncoder().encode(msg)
  );
  return `${exp}.${toBase64Url(sig)}`;
}

async function verifyClipToken(
  token: string,
  msgId: string,
  secret: string
): Promise<boolean> {
  if (!token || !msgId || !secret) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const exp = Number(parts[0]);
  const sig = parts[1];
  if (!Number.isFinite(exp) || !sig || Date.now() > exp) return false;
  try {
    const expected = await hmacSha256(
      new TextEncoder().encode(secret),
      new TextEncoder().encode(`clip:${msgId}:${exp}`)
    );
    const actual = fromBase64Url(sig);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function parseCookies(cookieHeader: string | null): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try {
        result[k] = decodeURIComponent(v);
      } catch {
        result[k] = v;
      }
    }
  }
  return result;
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

async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(keyBytes),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, toArrayBuffer(data));
  return new Uint8Array(sig);
}

async function hkdfExpand(
  prk: Uint8Array,
  info: Uint8Array,
  length: number
): Promise<Uint8Array> {
  const input = new Uint8Array(info.length + 1);
  input.set(info, 0);
  input[info.length] = 1;
  const full = await hmacSha256(prk, input);
  return full.slice(0, length);
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const a of arrays) total += a.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

async function generateVapidPair(): Promise<VapidKeyPair> {
  const kp = (await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  )) as CryptoKeyPair;
  const rawPub = new Uint8Array((await crypto.subtle.exportKey('raw', kp.publicKey)) as ArrayBuffer);
  const privateJwk = (await crypto.subtle.exportKey('jwk', kp.privateKey)) as JsonWebKey;
  return {
    publicKey: toBase64Url(rawPub),
    privateJwk,
  };
}

async function sendWebPushNotification(
  sub: { endpoint: string; p256dh: string; auth: string },
  payloadText: string,
  vapid: VapidKeyPair
): Promise<number> {
  const endpointUrl = new URL(sub.endpoint);
  const aud = `${endpointUrl.protocol}//${endpointUrl.host}`;
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;

  const headerB64 = toBase64Url(
    new TextEncoder().encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))
  );
  const claimsB64 = toBase64Url(
    new TextEncoder().encode(
      JSON.stringify({ aud, exp, sub: 'mailto:support@voicebeam.app' })
    )
  );
  const unsigned = `${headerB64}.${claimsB64}`;

  const signingKey = await crypto.subtle.importKey(
    'jwk',
    vapid.privateJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  const jwtSig = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      signingKey,
      new TextEncoder().encode(unsigned)
    )
  );
  const jwt = `${unsigned}.${toBase64Url(jwtSig)}`;

  // RFC 8291 aes128gcm payload encryption
  const uaPublic = fromBase64Url(sub.p256dh);
  const authSecret = fromBase64Url(sub.auth);
  const salt = crypto.getRandomValues(new Uint8Array(16));

  const asKp = (await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  )) as CryptoKeyPair;
  const asPublic = new Uint8Array(
    (await crypto.subtle.exportKey('raw', asKp.publicKey)) as ArrayBuffer
  );

  const uaKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(uaPublic),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const sharedBits = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'ECDH', public: uaKey } as unknown as SubtleCryptoDeriveKeyAlgorithm,
      asKp.privateKey,
      256
    )
  );

  const enc = new TextEncoder();
  const prkKey = await hmacSha256(authSecret, sharedBits);
  const keyInfo = concatBytes(enc.encode('WebPush: info\0'), uaPublic, asPublic);
  const ikm = await hkdfExpand(prkKey, keyInfo, 32);

  const prk = await hmacSha256(salt, ikm);
  const cek = await hkdfExpand(prk, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdfExpand(prk, enc.encode('Content-Encoding: nonce\0'), 12);

  const plainBytes = enc.encode(payloadText);
  const padded = concatBytes(plainBytes, new Uint8Array([2]));

  const aesKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(cek),
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  );
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(nonce) },
      aesKey,
      toArrayBuffer(padded)
    )
  );

  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096, false);
  const idLen = new Uint8Array([asPublic.length]);
  const body = concatBytes(salt, rs, idLen, asPublic, ciphertext);

  const pushRes = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '120',
      Urgency: 'high',
      Authorization: `vapid t=${jwt}, k=${vapid.publicKey}`,
    },
    body: toArrayBuffer(body),
  });

  return pushRes.status;
}

interface FcmServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

interface FcmAccessTokenCache {
  token: string;
  expiresAt: number;
  clientEmail: string;
}

function parseFcmServiceAccount(raw?: string): FcmServiceAccount | null {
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
        private_key: parsed.private_key,
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function importPemPrivateKey(pem: string): Promise<CryptoKey> {
  const cleanPem = pem
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const derBytes = fromBase64(cleanPem);
  return crypto.subtle.importKey(
    'pkcs8',
    toArrayBuffer(derBytes),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
}

async function getFcmAccessToken(
  sa: FcmServiceAccount,
  cache: FcmAccessTokenCache | null
): Promise<{ token: string; expiresAt: number } | null> {
  const nowMs = Date.now();
  if (cache && cache.clientEmail === sa.client_email && cache.expiresAt - 60_000 > nowMs) {
    return { token: cache.token, expiresAt: cache.expiresAt };
  }

  const nowSec = Math.floor(nowMs / 1000);
  const headerB64 = toBase64Url(
    new TextEncoder().encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  );
  const claimsB64 = toBase64Url(
    new TextEncoder().encode(
      JSON.stringify({
        iss: sa.client_email,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: 'https://oauth2.googleapis.com/token',
        iat: nowSec,
        exp: nowSec + 3600,
      })
    )
  );
  const unsigned = `${headerB64}.${claimsB64}`;
  const signingKey = await importPemPrivateKey(sa.private_key);
  const sigBuf = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    signingKey,
    new TextEncoder().encode(unsigned)
  );
  const jwt = `${unsigned}.${toBase64Url(new Uint8Array(sigBuf))}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${encodeURIComponent(jwt)}`,
  });
  if (!tokenRes.ok) {
    return null;
  }
  const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!tokenJson.access_token) {
    return null;
  }
  const expiresAt = nowMs + (Number(tokenJson.expires_in) || 3600) * 1000;
  return { token: tokenJson.access_token, expiresAt };
}

async function sendFcmV1DataMessage(
  sa: FcmServiceAccount,
  accessToken: string,
  deviceToken: string,
  dataPayload: Record<string, string>
): Promise<{ ok: boolean; removeToken: boolean }> {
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
          token: deviceToken,
          data: dataPayload,
          android: {
            priority: 'HIGH',
            ttl: '60s',
          },
          apns: {
            headers: {
              'apns-priority': '10',
              'apns-push-type': 'background',
            },
            payload: {
              aps: {
                'content-available': 1,
                sound: 'default',
              },
            },
          },
        },
      }),
    }
  );

  if (res.ok) {
    return { ok: true, removeToken: false };
  }

  const errBody = (await res.json().catch(() => ({}))) as {
    error?: {
      status?: string;
      message?: string;
      details?: Array<{ errorCode?: string }>;
    };
  };
  const fcmCode = errBody.error?.details?.find((d) => typeof d.errorCode === 'string')?.errorCode || '';
  const errMsg = (errBody.error?.message || '').toLowerCase();
  const statusStr = (errBody.error?.status || '').toUpperCase();

  const isDeadToken =
    res.status === 404 ||
    statusStr === 'NOT_FOUND' ||
    fcmCode === 'UNREGISTERED' ||
    fcmCode === 'NOT_REGISTERED' ||
    fcmCode === 'INVALID_REGISTRATION' ||
    fcmCode === 'NotRegistered' ||
    fcmCode === 'InvalidRegistration' ||
    (res.status === 400 &&
      (errMsg.includes('registration token is not a valid') ||
        errMsg.includes('not a valid fcm registration token')));

  console.log('[FCM] send error status=', res.status, 'code=', fcmCode, 'msg=', errBody.error?.message || '');
  return { ok: false, removeToken: isDeadToken };
}

export class VoiceRelayDO extends DurableObject<Env> {
  private sql: SqlStorage;
  private fcmTokenCache: FcmAccessTokenCache | null = null;
  private livePushCooldown = new Map<string, number>();
  private recentRings: Array<{
    id: string;
    senderId: string;
    senderName: string;
    targetType: VoiceTargetType;
    targetUserId?: string;
    channelCode: string;
    toneId: string;
    toneLabel: string;
    createdAt: number;
  }> = [];

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS kv (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS accounts (
        user_id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        channel_code TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS subscriptions (
        user_id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        channel_code TEXT NOT NULL,
        endpoint TEXT NOT NULL,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        channel_code TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_user_id TEXT,
        target_name TEXT,
        sender_id TEXT NOT NULL,
        sender_name TEXT NOT NULL,
        duration_ms INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        audio_url TEXT NOT NULL,
        kind TEXT NOT NULL,
        waveform TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS friendships (
        pair_key TEXT PRIMARY KEY,
        from_id TEXT NOT NULL,
        to_id TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS channels (
        code TEXT PRIMARY KEY,
        creator_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        join_mode TEXT NOT NULL DEFAULT 'open'
      );
      CREATE TABLE IF NOT EXISTS channel_members (
        channel_code TEXT NOT NULL,
        user_id TEXT NOT NULL,
        joined_at INTEGER NOT NULL,
        role TEXT NOT NULL DEFAULT 'member',
        PRIMARY KEY (channel_code, user_id)
      );
      CREATE TABLE IF NOT EXISTS channel_requests (
        channel_code TEXT NOT NULL,
        user_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        invited_by TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at INTEGER NOT NULL,
        PRIMARY KEY (channel_code, user_id, kind)
      );
      CREATE TABLE IF NOT EXISTS audio_clips (
        id TEXT PRIMARY KEY,
        data BLOB NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS push_tokens (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        platform TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_push_tokens_user ON push_tokens(user_id);
    `);
    // Channel-admin migrations for existing databases. ADD COLUMN throws
    // when the column already exists — that is expected and ignored.
    try {
      this.sql.exec("ALTER TABLE channels ADD COLUMN join_mode TEXT NOT NULL DEFAULT 'open'");
    } catch {
      // column already present
    }
    try {
      this.sql.exec("ALTER TABLE channel_members ADD COLUMN role TEXT NOT NULL DEFAULT 'member'");
    } catch {
      // column already present
    }
  }

  private getTargetPushTokens(
    senderId: string,
    targetType: VoiceTargetType,
    channelCode: string,
    targetUserId?: string
  ): PushTokenRow[] {
    const all = this.sql.exec<PushTokenRow>('SELECT * FROM push_tokens').toArray();
    return all.filter((row) => {
      if (row.user_id === senderId) return false;
      if (targetType === 'direct') {
        return row.user_id === targetUserId && this.areFriends(senderId, row.user_id);
      }
      return Boolean(channelCode) && this.isChannelMember(row.user_id, channelCode);
    });
  }

  private async dispatchFcmDataPush(
    tokens: PushTokenRow[],
    dataPayload: Record<string, string>
  ): Promise<number> {
    if (tokens.length === 0) {
      console.log('[FCM] dispatch: no tokens for target');
      return 0;
    }
    const sa = parseFcmServiceAccount(this.env.FCM_SERVICE_ACCOUNT);
    if (!sa) {
      console.log('[FCM] dispatch: service account missing/unparsable');
      return 0;
    }

    let access;
    try {
      access = await getFcmAccessToken(sa, this.fcmTokenCache);
    } catch (err) {
      console.log('[FCM] dispatch: access token fetch threw', err);
      return 0;
    }
    if (!access) {
      console.log('[FCM] dispatch: access token null (oauth non-OK or no access_token)');
      return 0;
    }

    this.fcmTokenCache = {
      token: access.token,
      expiresAt: access.expiresAt,
      clientEmail: sa.client_email,
    };

    let sent = 0;
    await Promise.all(
      tokens.map(async (row) => {
        try {
          const res = await sendFcmV1DataMessage(sa, access!.token, row.token, dataPayload);
          if (res.ok) {
            sent += 1;
          } else {
            console.log('[FCM] dispatch: send failed for a token, removeToken=', res.removeToken);
            if (res.removeToken) {
              this.sql.exec('DELETE FROM push_tokens WHERE token = ?', row.token);
            }
          }
        } catch (err) {
          console.log('[FCM] dispatch: send threw for a token', err);
        }
      })
    );
    console.log('[FCM] dispatch: tokens=', tokens.length, 'sent=', sent);
    return sent;
  }

  private getRecentRingsForUser(userId: string) {
    const cutoff = Date.now() - 90_000;
    this.recentRings = this.recentRings.filter((r) => r.createdAt >= cutoff);
    return this.recentRings.filter((r) => {
      if (r.senderId === userId) return false;
      if (r.targetType === 'direct') {
        return r.targetUserId === userId && this.areFriends(r.senderId, userId);
      }
      return Boolean(r.channelCode && this.isChannelMember(userId, r.channelCode));
    });
  }

  private async dispatchLiveCallPush(
    sender: AccountRow,
    mode: 'live' | 'ptt',
    targetType: VoiceTargetType,
    channelCode: string,
    targetUserId?: string
  ): Promise<void> {
    const scopeKey = `${sender.user_id}->${targetType}:${targetUserId || channelCode}`;
    const now = Date.now();
    const prevSent = this.livePushCooldown.get(scopeKey) || 0;
    if (now - prevSent < 12_000) return;

    const allSubs = this.sql.exec<SubRow>('SELECT * FROM subscriptions').toArray();
    const targetSubs = allSubs.filter((s) => {
      if (s.user_id === sender.user_id) return false;
      if (targetType === 'direct') {
        return s.user_id === targetUserId && this.areFriends(sender.user_id, s.user_id);
      }
      return this.isChannelMember(s.user_id, channelCode);
    });
    if (targetSubs.length === 0) return;

    this.livePushCooldown.set(scopeKey, now);
    const vapid = await this.getVapidPair();
    const scopeLabel = targetType === 'direct' ? 'Live Voice' : channelCode;
    const payload = JSON.stringify({
      type: 'live:push',
      mode,
      msgId: `live-${now}`,
      channelCode,
      targetType,
      targetUserId,
      senderId: sender.user_id,
      senderName: `${sender.display_name} (@${sender.user_id})`,
      scopeLabel,
      createdAt: now,
    });

    await Promise.all(
      targetSubs.map(async (sub) => {
        try {
          const status = await sendWebPushNotification(sub, payload, vapid);
          if (status === 404 || status === 410) {
            this.sql.exec('DELETE FROM subscriptions WHERE user_id = ?', sub.user_id);
          }
        } catch {
          // ignore transient push delivery errors
        }
      })
    );
  }

  private getPairKey(a: string, b: string): string {
    return a < b ? `${a}::${b}` : `${b}::${a}`;
  }

  private getFriendship(a: string, b: string): FriendshipRow | undefined {
    if (!a || !b || a === b) return undefined;
    return this.sql
      .exec<FriendshipRow>('SELECT * FROM friendships WHERE pair_key = ?', this.getPairKey(a, b))
      .toArray()[0];
  }

  private areFriends(a: string, b: string): boolean {
    return this.getFriendship(a, b)?.status === 'accepted';
  }

  private isChannelMember(userId: string, channelCode: string): boolean {
    if (!userId || !channelCode) return false;
    const row = this.sql
      .exec<{ user_id: string }>(
        'SELECT user_id FROM channel_members WHERE channel_code = ? AND user_id = ?',
        channelCode,
        userId
      )
      .toArray()[0];
    return Boolean(row);
  }

  private getChannelRow(code: string): ChannelRow | null {
    if (!code) return null;
    return (
      this.sql.exec<ChannelRow>('SELECT * FROM channels WHERE code = ?', code).toArray()[0] ||
      null
    );
  }

  /** 'owner' for the creator, else the stored role, else null if not a member. */
  private getChannelRole(
    userId: string,
    channel: ChannelRow
  ): 'owner' | 'admin' | 'member' | null {
    if (!userId || !channel) return null;
    if (channel.creator_id === userId) return 'owner';
    const row = this.sql
      .exec<ChannelMemberRow>(
        'SELECT * FROM channel_members WHERE channel_code = ? AND user_id = ?',
        channel.code,
        userId
      )
      .toArray()[0];
    if (!row) return null;
    return row.role === 'admin' ? 'admin' : 'member';
  }

  private isChannelAdmin(userId: string, channel: ChannelRow): boolean {
    const role = this.getChannelRole(userId, channel);
    return role === 'owner' || role === 'admin';
  }

  private getChannelsForUser(userId: string) {
    const joinedRows = this.sql
      .exec<ChannelRow>(
        `SELECT c.*
         FROM channels c
         INNER JOIN channel_members m ON c.code = m.channel_code
         WHERE m.user_id = ?
         ORDER BY c.code ASC`,
        userId
      )
      .toArray();

    return joinedRows.map((ch) => {
      const memberRows = this.sql
        .exec<{ user_id: string; role: string | null; display_name: string | null }>(
          `SELECT m.user_id, m.role, a.display_name
           FROM channel_members m
           LEFT JOIN accounts a ON a.user_id = m.user_id
           WHERE m.channel_code = ?
           ORDER BY m.joined_at ASC
           LIMIT 100`,
          ch.code
        )
        .toArray();
      const myRole = this.getChannelRole(userId, ch) || 'member';
      const pendingRequests =
        myRole === 'owner' || myRole === 'admin'
          ? this.sql
              .exec<{ user_id: string; display_name: string | null; created_at: number }>(
                `SELECT r.user_id, a.display_name, r.created_at
                 FROM channel_requests r
                 LEFT JOIN accounts a ON a.user_id = r.user_id
                 WHERE r.channel_code = ? AND r.kind = 'request' AND r.status = 'pending'
                 ORDER BY r.created_at ASC
                 LIMIT 100`,
                ch.code
              )
              .toArray()
              .map((r) => ({
                userId: r.user_id,
                displayName: r.display_name || r.user_id,
                createdAt: r.created_at,
              }))
          : [];
      return {
        code: ch.code,
        memberCount: memberRows.length || 1,
        isCreator: ch.creator_id === userId,
        myRole,
        joinMode: ch.join_mode === 'approval' ? 'approval' : 'open',
        members: memberRows.map((m) => ({
          userId: m.user_id,
          displayName: m.display_name || m.user_id,
          role:
            m.user_id === ch.creator_id ? 'owner' : m.role === 'admin' ? 'admin' : 'member',
        })),
        pendingRequests,
      };
    });
  }

  private getMyChannelInvites(userId: string) {
    return this.sql
      .exec<{
        channel_code: string;
        invited_by: string | null;
        inviter_name: string | null;
        created_at: number;
      }>(
        `SELECT r.channel_code, r.invited_by, a.display_name AS inviter_name, r.created_at
         FROM channel_requests r
         INNER JOIN channels c ON c.code = r.channel_code
         LEFT JOIN accounts a ON a.user_id = r.invited_by
         WHERE r.user_id = ? AND r.kind = 'invite' AND r.status = 'pending'
         ORDER BY r.created_at ASC
         LIMIT 100`,
        userId
      )
      .toArray()
      .map((r) => ({
        code: r.channel_code,
        invitedBy: r.invited_by || '',
        invitedByName: r.inviter_name || r.invited_by || '',
        createdAt: r.created_at,
      }));
  }

  private channelsStateForUser(userId: string) {
    return {
      channels: this.getChannelsForUser(userId),
      myInvites: this.getMyChannelInvites(userId),
    };
  }

  private getSessionSecret(): string {
    if (this.env.SESSION_SECRET) return this.env.SESSION_SECRET;
    const row = this.sql
      .exec<{ value: string }>('SELECT value FROM kv WHERE key = ?', 'session_secret')
      .toArray()[0];
    if (row?.value) return row.value;
    const fresh = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    this.sql.exec('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', 'session_secret', fresh);
    return fresh;
  }

  private async getVapidPair(): Promise<VapidKeyPair> {
    const row = this.sql
      .exec<{ value: string }>('SELECT value FROM kv WHERE key = ?', 'vapid_pair')
      .toArray()[0];
    if (row?.value) {
      return JSON.parse(row.value) as VapidKeyPair;
    }
    const generated = await generateVapidPair();
    this.sql.exec(
      'INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)',
      'vapid_pair',
      JSON.stringify(generated)
    );
    return generated;
  }

  private async getAuthAccount(request: Request): Promise<AccountRow | null> {
    const cookies = parseCookies(request.headers.get('Cookie'));
    const token = cookies[SESSION_COOKIE_NAME];
    if (!token) return null;
    const verified = await verifySessionToken(token, this.getSessionSecret());
    if (!verified) return null;
    const row = this.sql
      .exec<AccountRow>('SELECT * FROM accounts WHERE user_id = ?', verified.userId)
      .toArray()[0];
    return row || null;
  }

  private toPublicUser(acc: AccountRow) {
    return {
      userId: acc.user_id,
      displayName: acc.display_name,
      channelCode: acc.channel_code,
      createdAt: acc.created_at,
      lastSeenAt: acc.last_seen_at,
    };
  }

  private buildSessionCookieHeader(request: Request, token: string, maxAgeSec: number): string {
    const url = new URL(request.url);
    const isHttps =
      url.protocol === 'https:' ||
      request.headers.get('x-forwarded-proto') === 'https';

    const attrs = [
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
      'Path=/',
      'HttpOnly',
      `Max-Age=${maxAgeSec}`,
    ];
    if (isHttps) {
      attrs.push('SameSite=None', 'Secure', 'Partitioned');
    } else {
      attrs.push('SameSite=Lax');
    }
    return attrs.join('; ');
  }

  private verifyCsrf(request: Request): boolean {
    if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') {
      return true;
    }
    const hdr = request.headers.get('x-requested-with');
    if (hdr === 'VoiceBeam' || hdr === 'VoxBeam') return true;

    const origin = request.headers.get('origin');
    const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
    if (origin && host) {
      try {
        if (new URL(origin).host === host) return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  private rowToMessage(r: MessageRow): VoiceMessageRecord {
    let waveform: number[] = [];
    try {
      waveform = JSON.parse(r.waveform) as number[];
    } catch {
      waveform = [];
    }
    return {
      id: r.id,
      channelCode: r.channel_code,
      targetType: r.target_type,
      targetUserId: r.target_user_id || undefined,
      targetName: r.target_name || undefined,
      senderId: r.sender_id,
      senderName: r.sender_name,
      durationMs: r.duration_ms,
      createdAt: r.created_at,
      audioUrl: r.audio_url,
      kind: r.kind,
      waveform,
    };
  }

  private getMessagesForUser(userId: string): VoiceMessageRecord[] {
    const rows = this.sql
      .exec<MessageRow>('SELECT * FROM messages ORDER BY created_at DESC LIMIT 120')
      .toArray()
      .reverse();

    return rows
      .filter((r) => this.canUserAccessMessage(userId, r))
      .slice(-60)
      .map((r) => this.rowToMessage(r));
  }

  private canUserAccessMessage(userId: string, m: MessageRow): boolean {
    if (m.target_type === 'direct') {
      const peerId = m.sender_id === userId ? m.target_user_id : m.sender_id;
      return Boolean(
        (m.sender_id === userId || m.target_user_id === userId) &&
          peerId &&
          this.areFriends(userId, peerId)
      );
    }
    return Boolean(m.channel_code) && this.isChannelMember(userId, m.channel_code);
  }

  private canClientReceive(
    att: WsAttachment,
    targetType: VoiceTargetType,
    channelCode: string,
    targetUserId?: string,
    senderId?: string
  ): boolean {
    if (targetType === 'direct') {
      if (!targetUserId || !senderId || !this.areFriends(senderId, targetUserId)) return false;
      return att.userId === targetUserId || att.userId === senderId;
    }
    return Boolean(channelCode) && this.isChannelMember(att.userId, channelCode);
  }

  private buildFriendsStateForUser(ownerId: string) {
    const onlineByUser = new Map<string, WsAttachment>();
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as WsAttachment | null;
      if (att?.userId) {
        onlineByUser.set(att.userId, att);
      }
    }

    const fRows = this.sql
      .exec<FriendshipRow>(
        'SELECT * FROM friendships WHERE from_id = ? OR to_id = ?',
        ownerId,
        ownerId
      )
      .toArray();

    const subs = new Set([
      ...this.sql
        .exec<{ user_id: string }>('SELECT user_id FROM subscriptions')
        .toArray()
        .map((s) => s.user_id),
      ...this.sql
        .exec<{ user_id: string }>('SELECT DISTINCT user_id FROM push_tokens')
        .toArray()
        .map((s) => s.user_id),
    ]);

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

    for (const f of fRows) {
      const otherId = f.from_id === ownerId ? f.to_id : f.from_id;
      const acc = this.sql
        .exec<AccountRow>('SELECT * FROM accounts WHERE user_id = ?', otherId)
        .toArray()[0];
      if (!acc) continue;

      if (f.status === 'accepted') {
        const active = onlineByUser.get(acc.user_id);
        friends.push({
          userId: acc.user_id,
          displayName: active?.displayName || acc.display_name,
          online: Boolean(active),
          isTalking: Boolean(active?.isTalking),
          hasPush: subs.has(acc.user_id),
          channelCode: '',
          lastSeenAt: active ? Date.now() : acc.last_seen_at || 0,
        });
      } else if (f.to_id === ownerId) {
        incoming.push({
          userId: acc.user_id,
          displayName: acc.display_name,
          createdAt: f.created_at,
        });
      } else {
        outgoing.push({
          userId: acc.user_id,
          displayName: acc.display_name,
          createdAt: f.created_at,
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

  private broadcastFriendsForAffected(userIds?: string[]): void {
    const filterSet = userIds ? new Set(userIds) : null;
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as WsAttachment | null;
      if (!att) continue;
      if (filterSet && !filterSet.has(att.userId)) continue;
      const state = this.buildFriendsStateForUser(att.userId);
      try {
        ws.send(
          JSON.stringify({
            type: 'users:update',
            users: state.friends,
            incomingRequests: state.incoming,
            outgoingRequests: state.outgoing,
          })
        );
      } catch {
        // ignore closed sockets
      }
    }
  }

  private broadcastDirectory(changedUserId?: string): void {
    if (!changedUserId) {
      this.broadcastFriendsForAffected();
      return;
    }
    const rows = this.sql
      .exec<{ from_id: string; to_id: string }>(
        'SELECT from_id, to_id FROM friendships WHERE from_id = ? OR to_id = ?',
        changedUserId,
        changedUserId
      )
      .toArray();
    const affected = [changedUserId];
    for (const r of rows) {
      affected.push(r.from_id === changedUserId ? r.to_id : r.from_id);
    }
    this.broadcastFriendsForAffected(affected);
  }

  private broadcastTargeted(
    targetType: VoiceTargetType,
    channelCode: string,
    payload: unknown,
    options?: { targetUserId?: string; senderId?: string; excludeWs?: WebSocket }
  ): void {
    const serialized = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      if (options?.excludeWs && ws === options.excludeWs) continue;
      const att = ws.deserializeAttachment() as WsAttachment | null;
      if (!att) continue;
      if (
        this.canClientReceive(
          att,
          targetType,
          channelCode,
          options?.targetUserId,
          options?.senderId
        )
      ) {
        try {
          ws.send(serialized);
        } catch {
          // ignore closed sockets
        }
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname;

    // WebSocket Upgrade
    if (pathname === '/ws' && request.headers.get('Upgrade') === 'websocket') {
      const account = await this.getAuthAccount(request);
      if (!account) {
        return new Response('Authentication required', { status: 401 });
      }

      const pair = new WebSocketPair();
      const [clientWs, serverWs] = Object.values(pair);

      const validChannel =
        account.channel_code && this.isChannelMember(account.user_id, account.channel_code)
          ? account.channel_code
          : '';

      const att: WsAttachment = {
        userId: account.user_id,
        displayName: account.display_name,
        channelCode: validChannel,
        isTalking: false,
      };

      this.ctx.acceptWebSocket(serverWs, [account.user_id]);
      serverWs.serializeAttachment(att);

      this.sql.exec(
        'UPDATE accounts SET last_seen_at = ? WHERE user_id = ?',
        Date.now(),
        account.user_id
      );

      const friendsState = this.buildFriendsStateForUser(account.user_id);
      serverWs.send(
        JSON.stringify({
          type: 'session:init',
          userId: account.user_id,
          channelCode: att.channelCode,
          users: friendsState.friends,
          incomingRequests: friendsState.incoming,
          outgoingRequests: friendsState.outgoing,
          channels: this.getChannelsForUser(account.user_id),
          myInvites: this.getMyChannelInvites(account.user_id),
          messages: this.getMessagesForUser(account.user_id),
          recentRings: this.getRecentRingsForUser(account.user_id),
        })
      );
      this.broadcastDirectory(account.user_id);

      return new Response(null, { status: 101, webSocket: clientWs });
    }

    if (!this.verifyCsrf(request)) {
      return Response.json({ error: 'Cross-site request blocked' }, { status: 403 });
    }

    if (pathname === '/api/health' && request.method === 'GET') {
      const countRow = this.sql
        .exec<{ cnt: number }>('SELECT COUNT(*) as cnt FROM accounts')
        .toArray()[0];
      return Response.json({
        ok: true,
        connectedClients: this.ctx.getWebSockets().length,
        registeredAccounts: countRow?.cnt || 0,
      });
    }

    if (pathname === '/api/push/vapid-key' && request.method === 'GET') {
      const vapid = await this.getVapidPair();
      return Response.json({ publicKey: vapid.publicKey });
    }

    if (pathname === '/api/auth/me' && request.method === 'GET') {
      const acc = await this.getAuthAccount(request);
      if (!acc) return Response.json({ error: 'Not signed in' }, { status: 401 });
      return Response.json({ user: this.toPublicUser(acc) });
    }

    if (pathname === '/api/auth/register' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        userId?: string;
        displayName?: string;
        password?: string;
        channelCode?: string;
      };
      const cleanId = normalizeUserId(String(body.userId || ''));
      if (!cleanId) {
        return Response.json(
          { error: 'User ID must be 3 to 20 characters (letters, numbers, _ or -).' },
          { status: 400 }
        );
      }
      if (typeof body.password !== 'string' || body.password.length < 6 || body.password.length > 128) {
        return Response.json(
          { error: 'Password must be at least 6 characters.' },
          { status: 400 }
        );
      }
      const existing = this.sql
        .exec<{ user_id: string }>('SELECT user_id FROM accounts WHERE user_id = ?', cleanId)
        .toArray()[0];
      if (existing) {
        return Response.json(
          { error: `User ID @${cleanId} is already registered. Choose another ID or sign in.` },
          { status: 409 }
        );
      }

      const cleanName = String(body.displayName || cleanId).trim().slice(0, 32) || cleanId;
      const pwHash = await hashPassword(body.password);
      const now = Date.now();

      this.sql.exec(
        'INSERT INTO accounts (user_id, display_name, password_hash, channel_code, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)',
        cleanId,
        cleanName,
        pwHash,
        '',
        now,
        now
      );

      const token = await signSessionToken(cleanId, this.getSessionSecret());

      return Response.json(
        {
          user: {
            userId: cleanId,
            displayName: cleanName,
            channelCode: '',
            createdAt: now,
            lastSeenAt: now,
          },
        },
        {
          status: 201,
          headers: {
            'Set-Cookie': this.buildSessionCookieHeader(
              request,
              token,
              Math.floor(SESSION_TTL_MS / 1000)
            ),
          },
        }
      );
    }

    if (pathname === '/api/auth/login' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        userId?: string;
        password?: string;
      };
      const cleanId = normalizeUserId(String(body.userId || ''));
      if (!cleanId || typeof body.password !== 'string') {
        return Response.json({ error: 'Enter your User ID and password.' }, { status: 400 });
      }
      const acc = this.sql
        .exec<AccountRow>('SELECT * FROM accounts WHERE user_id = ?', cleanId)
        .toArray()[0];
      if (!acc || !(await verifyPassword(body.password, acc.password_hash))) {
        return Response.json({ error: 'Invalid User ID or password.' }, { status: 401 });
      }

      const now = Date.now();
      this.sql.exec('UPDATE accounts SET last_seen_at = ? WHERE user_id = ?', now, acc.user_id);
      acc.last_seen_at = now;

      const token = await signSessionToken(acc.user_id, this.getSessionSecret());
      return Response.json(
        { user: this.toPublicUser(acc) },
        {
          headers: {
            'Set-Cookie': this.buildSessionCookieHeader(
              request,
              token,
              Math.floor(SESSION_TTL_MS / 1000)
            ),
          },
        }
      );
    }

    if (pathname === '/api/auth/logout' && request.method === 'POST') {
      return Response.json(
        { ok: true },
        {
          headers: {
            'Set-Cookie': this.buildSessionCookieHeader(request, '', 0),
          },
        }
      );
    }

    if (pathname.startsWith('/api/audio/') && request.method === 'GET') {
      const filename = pathname.slice('/api/audio/'.length);
      if (!/^[a-zA-Z0-9_-]+\.wav$/.test(filename)) {
        return new Response(null, { status: 400 });
      }
      const msgId = filename.slice(0, -4);
      const authAcc = await this.getAuthAccount(request);
      const clipSig = url.searchParams.get('clipSig') || '';
      const msg = this.sql
        .exec<MessageRow>('SELECT * FROM messages WHERE id = ?', msgId)
        .toArray()[0];

      if (authAcc) {
        if (msg && !this.canUserAccessMessage(authAcc.user_id, msg)) {
          return new Response(null, { status: 403 });
        }
      } else {
        const validSig = await verifyClipToken(clipSig, msgId, this.getSessionSecret());
        if (!validSig) {
          return new Response(null, { status: 401 });
        }
      }

      const clip = this.sql
        .exec<{ data: ArrayBuffer }>('SELECT data FROM audio_clips WHERE id = ?', msgId)
        .toArray()[0];
      if (!clip?.data) {
        return new Response(null, { status: 404 });
      }
      return new Response(clip.data, {
        headers: {
          'Content-Type': 'audio/wav',
          'Cache-Control': 'private, max-age=86400',
        },
      });
    }

    // Authenticated routes below
    const account = await this.getAuthAccount(request);
    if (!account) {
      return Response.json({ error: 'Authentication required' }, { status: 401 });
    }

    if (pathname === '/api/auth/profile' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        displayName?: string;
        channelCode?: string;
      };
      const nextName =
        typeof body.displayName === 'string' && body.displayName.trim()
          ? body.displayName.trim().slice(0, 32)
          : account.display_name;

      let nextChannel = account.channel_code;
      if (typeof body.channelCode === 'string') {
        const requested = normalizeChannelCode(body.channelCode);
        if (requested && this.isChannelMember(account.user_id, requested)) {
          nextChannel = requested;
        } else if (!body.channelCode.trim()) {
          nextChannel = '';
        }
      }

      const now = Date.now();
      this.sql.exec(
        'UPDATE accounts SET display_name = ?, channel_code = ?, last_seen_at = ? WHERE user_id = ?',
        nextName,
        nextChannel,
        now,
        account.user_id
      );
      this.sql.exec(
        'UPDATE subscriptions SET display_name = ?, channel_code = ?, updated_at = ? WHERE user_id = ?',
        nextName,
        nextChannel,
        now,
        account.user_id
      );

      for (const ws of this.ctx.getWebSockets(account.user_id)) {
        const att = ws.deserializeAttachment() as WsAttachment | null;
        if (att) {
          att.displayName = nextName;
          att.channelCode = nextChannel;
          ws.serializeAttachment(att);
        }
      }

      this.broadcastDirectory(account.user_id);
      return Response.json({
        user: {
          userId: account.user_id,
          displayName: nextName,
          channelCode: nextChannel,
          createdAt: account.created_at,
          lastSeenAt: now,
        },
      });
    }

    if (pathname === '/api/friends' && request.method === 'GET') {
      return Response.json(this.buildFriendsStateForUser(account.user_id));
    }

    if (pathname === '/api/users/lookup' && request.method === 'GET') {
      const cleanId = normalizeUserId(String(url.searchParams.get('id') || ''));
      if (!cleanId) {
        return Response.json(
          { error: 'Enter the exact real username (3–20 characters).' },
          { status: 400 }
        );
      }
      if (cleanId === account.user_id) {
        return Response.json({ error: 'That is your own username.' }, { status: 400 });
      }
      const found = this.sql
        .exec<AccountRow>('SELECT * FROM accounts WHERE user_id = ?', cleanId)
        .toArray()[0];
      if (!found) {
        return Response.json(
          { error: `No account exists with exact username @${cleanId}.` },
          { status: 404 }
        );
      }

      const rel = this.getFriendship(account.user_id, cleanId);
      const relationStatus = !rel
        ? 'none'
        : rel.status === 'accepted'
          ? 'accepted'
          : rel.from_id === account.user_id
            ? 'outgoing_pending'
            : 'incoming_pending';

      let online = false;
      let isTalking = false;
      let hasPush = false;
      if (relationStatus === 'accepted') {
        for (const ws of this.ctx.getWebSockets(cleanId)) {
          const att = ws.deserializeAttachment() as WsAttachment | null;
          if (att?.userId === cleanId) {
            online = true;
            if (att.isTalking) isTalking = true;
          }
        }
        const subRow = this.sql
          .exec<{ user_id: string }>('SELECT user_id FROM subscriptions WHERE user_id = ?', cleanId)
          .toArray()[0];
        hasPush = Boolean(subRow);
      }

      return Response.json({
        user: {
          userId: found.user_id,
          displayName: found.display_name,
          relationStatus,
          ...(relationStatus === 'accepted' ? { online, isTalking, hasPush } : {}),
        },
      });
    }

    if (pathname === '/api/friends/request' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as { userId?: string };
      const cleanId = normalizeUserId(String(body.userId || ''));
      if (!cleanId) {
        return Response.json(
          { error: 'Enter the exact real username (3–20 characters).' },
          { status: 400 }
        );
      }
      if (cleanId === account.user_id) {
        return Response.json(
          { error: 'You cannot send a friend request to yourself.' },
          { status: 400 }
        );
      }
      const found = this.sql
        .exec<{ user_id: string }>('SELECT user_id FROM accounts WHERE user_id = ?', cleanId)
        .toArray()[0];
      if (!found) {
        return Response.json(
          { error: `No account exists with exact username @${cleanId}.` },
          { status: 404 }
        );
      }

      const key = this.getPairKey(account.user_id, cleanId);
      const existing = this.getFriendship(account.user_id, cleanId);
      const now = Date.now();

      if (existing) {
        if (existing.status === 'accepted') {
          return Response.json({
            ok: true,
            status: 'accepted',
            ...this.buildFriendsStateForUser(account.user_id),
          });
        }
        if (existing.to_id === account.user_id) {
          this.sql.exec(
            'UPDATE friendships SET status = ?, updated_at = ? WHERE pair_key = ?',
            'accepted',
            now,
            key
          );
          this.broadcastFriendsForAffected([account.user_id, cleanId]);
          return Response.json({
            ok: true,
            status: 'accepted',
            ...this.buildFriendsStateForUser(account.user_id),
          });
        }
        return Response.json({
          ok: true,
          status: 'outgoing_pending',
          ...this.buildFriendsStateForUser(account.user_id),
        });
      }

      this.sql.exec(
        'INSERT INTO friendships (pair_key, from_id, to_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        key,
        account.user_id,
        cleanId,
        'pending',
        now,
        now
      );
      this.broadcastFriendsForAffected([account.user_id, cleanId]);
      return Response.json({
        ok: true,
        status: 'outgoing_pending',
        ...this.buildFriendsStateForUser(account.user_id),
      });
    }

    if (pathname === '/api/friends/accept' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as { userId?: string };
      const cleanId = normalizeUserId(String(body.userId || ''));
      if (!cleanId) {
        return Response.json({ error: 'Invalid username.' }, { status: 400 });
      }
      const key = this.getPairKey(account.user_id, cleanId);
      const existing = this.getFriendship(account.user_id, cleanId);
      if (!existing || existing.status !== 'pending' || existing.to_id !== account.user_id) {
        return Response.json(
          { error: 'No pending friend request from that user.' },
          { status: 404 }
        );
      }
      this.sql.exec(
        'UPDATE friendships SET status = ?, updated_at = ? WHERE pair_key = ?',
        'accepted',
        Date.now(),
        key
      );
      this.broadcastFriendsForAffected([account.user_id, cleanId]);
      return Response.json({ ok: true, ...this.buildFriendsStateForUser(account.user_id) });
    }

    if (pathname === '/api/friends/decline' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as { userId?: string };
      const cleanId = normalizeUserId(String(body.userId || ''));
      if (!cleanId) {
        return Response.json({ error: 'Invalid username.' }, { status: 400 });
      }
      const key = this.getPairKey(account.user_id, cleanId);
      const existing = this.getFriendship(account.user_id, cleanId);
      if (existing && existing.status === 'pending') {
        this.sql.exec('DELETE FROM friendships WHERE pair_key = ?', key);
        this.broadcastFriendsForAffected([account.user_id, cleanId]);
      }
      return Response.json({ ok: true, ...this.buildFriendsStateForUser(account.user_id) });
    }

    if (pathname.startsWith('/api/friends/') && request.method === 'DELETE') {
      const rawId = decodeURIComponent(pathname.slice('/api/friends/'.length));
      const cleanId = normalizeUserId(rawId);
      if (!cleanId) {
        return Response.json({ error: 'Invalid username.' }, { status: 400 });
      }
      const key = this.getPairKey(account.user_id, cleanId);
      const existing = this.getFriendship(account.user_id, cleanId);
      if (existing) {
        this.sql.exec('DELETE FROM friendships WHERE pair_key = ?', key);
        this.broadcastFriendsForAffected([account.user_id, cleanId]);
      }
      return Response.json({ ok: true, ...this.buildFriendsStateForUser(account.user_id) });
    }

    if (pathname === '/api/channels' && request.method === 'GET') {
      return Response.json(this.channelsStateForUser(account.user_id));
    }

    if (pathname === '/api/channels/create' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as { code?: string };
      const cleanCode = normalizeChannelCode(String(body.code || ''));
      if (!cleanCode || cleanCode.length < 4) {
        return Response.json(
          { error: 'Channel name must be 4–24 characters (letters, numbers, or -).' },
          { status: 400 }
        );
      }
      const existing = this.sql
        .exec<ChannelRow>('SELECT * FROM channels WHERE code = ?', cleanCode)
        .toArray()[0];
      if (existing) {
        return Response.json(
          { error: `Channel #${cleanCode} already exists. Use "Join Exact Channel" to join it.` },
          { status: 409 }
        );
      }

      const now = Date.now();
      this.sql.exec(
        'INSERT INTO channels (code, creator_id, created_at) VALUES (?, ?, ?)',
        cleanCode,
        account.user_id,
        now
      );
      this.sql.exec(
        'INSERT INTO channel_members (channel_code, user_id, joined_at, role) VALUES (?, ?, ?, ?)',
        cleanCode,
        account.user_id,
        now,
        'admin'
      );
      this.sql.exec(
        'UPDATE accounts SET channel_code = ? WHERE user_id = ?',
        cleanCode,
        account.user_id
      );
      for (const ws of this.ctx.getWebSockets(account.user_id)) {
        const att = ws.deserializeAttachment() as WsAttachment | null;
        if (att) {
          att.channelCode = cleanCode;
          ws.serializeAttachment(att);
        }
      }
      return Response.json(
        {
          ok: true,
          channelCode: cleanCode,
          ...this.channelsStateForUser(account.user_id),
        },
        { status: 201 }
      );
    }

    if (pathname === '/api/channels/join' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as { code?: string };
      const cleanCode = normalizeChannelCode(String(body.code || ''));
      if (!cleanCode) {
        return Response.json({ error: 'Enter the exact full channel name.' }, { status: 400 });
      }
      const existing = this.sql
        .exec<ChannelRow>('SELECT * FROM channels WHERE code = ?', cleanCode)
        .toArray()[0];
      if (!existing) {
        return Response.json(
          { error: `No channel found with exact name #${cleanCode}.` },
          { status: 404 }
        );
      }
      if (
        existing.join_mode === 'approval' &&
        !this.isChannelMember(account.user_id, cleanCode)
      ) {
        this.sql.exec(
          `INSERT INTO channel_requests (channel_code, user_id, kind, invited_by, status, created_at)
           VALUES (?, ?, 'request', NULL, 'pending', ?)
           ON CONFLICT(channel_code, user_id, kind)
           DO UPDATE SET status = 'pending', created_at = excluded.created_at`,
          cleanCode,
          account.user_id,
          Date.now()
        );
        return Response.json({
          ok: true,
          pending: true,
          channelCode: '',
          ...this.channelsStateForUser(account.user_id),
        });
      }
      this.sql.exec(
        'INSERT OR IGNORE INTO channel_members (channel_code, user_id, joined_at) VALUES (?, ?, ?)',
        cleanCode,
        account.user_id,
        Date.now()
      );
      this.sql.exec(
        'DELETE FROM channel_requests WHERE channel_code = ? AND user_id = ?',
        cleanCode,
        account.user_id
      );
      this.sql.exec(
        'UPDATE accounts SET channel_code = ? WHERE user_id = ?',
        cleanCode,
        account.user_id
      );
      for (const ws of this.ctx.getWebSockets(account.user_id)) {
        const att = ws.deserializeAttachment() as WsAttachment | null;
        if (att) {
          att.channelCode = cleanCode;
          ws.serializeAttachment(att);
        }
      }
      return Response.json({
        ok: true,
        channelCode: cleanCode,
        ...this.channelsStateForUser(account.user_id),
      });
    }

    if (pathname === '/api/channels/leave' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as { code?: string };
      const cleanCode = normalizeChannelCode(String(body.code || ''));
      if (!cleanCode) {
        return Response.json({ error: 'Invalid channel name.' }, { status: 400 });
      }
      this.sql.exec(
        'DELETE FROM channel_members WHERE channel_code = ? AND user_id = ?',
        cleanCode,
        account.user_id
      );
      this.sql.exec(
        'DELETE FROM channel_requests WHERE channel_code = ? AND user_id = ?',
        cleanCode,
        account.user_id
      );
      const cntRow = this.sql
        .exec<{ cnt: number }>(
          'SELECT COUNT(*) as cnt FROM channel_members WHERE channel_code = ?',
          cleanCode
        )
        .toArray()[0];
      if (!cntRow || cntRow.cnt === 0) {
        this.sql.exec('DELETE FROM channel_requests WHERE channel_code = ?', cleanCode);
        this.sql.exec('DELETE FROM channels WHERE code = ?', cleanCode);
      }

      const remaining = this.getChannelsForUser(account.user_id);
      const nextCode =
        account.channel_code === cleanCode ? remaining[0]?.code || '' : account.channel_code;

      this.sql.exec(
        'UPDATE accounts SET channel_code = ? WHERE user_id = ?',
        nextCode,
        account.user_id
      );
      for (const ws of this.ctx.getWebSockets(account.user_id)) {
        const att = ws.deserializeAttachment() as WsAttachment | null;
        if (att) {
          att.channelCode = nextCode;
          ws.serializeAttachment(att);
        }
      }
      return Response.json({
        ok: true,
        channelCode: nextCode,
        channels: remaining,
        myInvites: this.getMyChannelInvites(account.user_id),
      });
    }

    if (
      pathname.startsWith('/api/channels/') &&
      request.method === 'POST' &&
      ['kick', 'role', 'invite', 'respond', 'mode', 'delete'].includes(
        pathname.slice('/api/channels/'.length)
      )
    ) {
      const action = pathname.slice('/api/channels/'.length);
      const body = (await request.json().catch(() => ({}))) as {
        code?: string;
        userId?: string;
        role?: string;
        kind?: string;
        respondAction?: string;
        joinMode?: string;
      };
      const cleanCode = normalizeChannelCode(String(body.code || ''));
      if (!cleanCode) {
        return Response.json({ error: 'Invalid channel name.' }, { status: 400 });
      }
      const channel = this.getChannelRow(cleanCode);
      if (!channel) {
        return Response.json({ error: `No channel found with exact name #${cleanCode}.` }, { status: 404 });
      }
      const myRole = this.getChannelRole(account.user_id, channel);
      const state = () => this.channelsStateForUser(account.user_id);

      if (action === 'delete') {
        if (channel.creator_id !== account.user_id) {
          return Response.json({ error: 'Only the channel creator can delete it.' }, { status: 403 });
        }
        const memberIds = this.sql
          .exec<{ user_id: string }>(
            'SELECT user_id FROM channel_members WHERE channel_code = ?',
            cleanCode
          )
          .toArray()
          .map((r) => r.user_id);
        this.sql.exec('DELETE FROM channel_requests WHERE channel_code = ?', cleanCode);
        this.sql.exec('DELETE FROM channel_members WHERE channel_code = ?', cleanCode);
        this.sql.exec('DELETE FROM channels WHERE code = ?', cleanCode);
        for (const uid of memberIds) {
          const acc = this.sql
            .exec<AccountRow>('SELECT * FROM accounts WHERE user_id = ?', uid)
            .toArray()[0];
          if (acc && acc.channel_code === cleanCode) {
            const next = this.getChannelsForUser(uid)[0]?.code || '';
            this.sql.exec('UPDATE accounts SET channel_code = ? WHERE user_id = ?', next, uid);
            for (const ws of this.ctx.getWebSockets(uid)) {
              const att = ws.deserializeAttachment() as WsAttachment | null;
              if (att && att.channelCode === cleanCode) {
                att.channelCode = next;
                ws.serializeAttachment(att);
              }
            }
          }
        }
        const remaining = this.getChannelsForUser(account.user_id);
        return Response.json({
          ok: true,
          channelCode: remaining[0]?.code || '',
          channels: remaining,
          myInvites: this.getMyChannelInvites(account.user_id),
        });
      }

      if (action === 'respond' && body.kind === 'invite') {
        // Invitee responds to their own invite.
        const invite = this.sql
          .exec<ChannelRequestRow>(
            `SELECT * FROM channel_requests
             WHERE channel_code = ? AND user_id = ? AND kind = 'invite' AND status = 'pending'`,
            cleanCode,
            account.user_id
          )
          .toArray()[0];
        if (!invite) {
          return Response.json({ error: 'No pending invite for this channel.' }, { status: 404 });
        }
        if (body.respondAction === 'accept') {
          this.sql.exec(
            'INSERT OR IGNORE INTO channel_members (channel_code, user_id, joined_at) VALUES (?, ?, ?)',
            cleanCode,
            account.user_id,
            Date.now()
          );
          this.sql.exec(
            `UPDATE channel_requests SET status = 'accepted'
             WHERE channel_code = ? AND user_id = ? AND kind = 'invite'`,
            cleanCode,
            account.user_id
          );
          this.sql.exec(
            'UPDATE accounts SET channel_code = ? WHERE user_id = ?',
            cleanCode,
            account.user_id
          );
          for (const ws of this.ctx.getWebSockets(account.user_id)) {
            const att = ws.deserializeAttachment() as WsAttachment | null;
            if (att) {
              att.channelCode = cleanCode;
              ws.serializeAttachment(att);
            }
          }
          return Response.json({ ok: true, channelCode: cleanCode, ...state() });
        }
        this.sql.exec(
          `UPDATE channel_requests SET status = 'declined'
           WHERE channel_code = ? AND user_id = ? AND kind = 'invite'`,
          cleanCode,
          account.user_id
        );
        return Response.json({ ok: true, channelCode: '', ...state() });
      }

      // Every remaining action needs channel admin.
      if (myRole !== 'owner' && myRole !== 'admin') {
        return Response.json({ error: 'Only channel admins can do this.' }, { status: 403 });
      }

      if (action === 'mode') {
        const joinMode = body.joinMode === 'approval' ? 'approval' : 'open';
        this.sql.exec('UPDATE channels SET join_mode = ? WHERE code = ?', joinMode, cleanCode);
        return Response.json({ ok: true, channelCode: cleanCode, ...state() });
      }

      const targetId = normalizeUserId(String(body.userId || ''));
      if (!targetId) {
        return Response.json({ error: 'Enter a valid @ID.' }, { status: 400 });
      }

      if (action === 'invite') {
        if (targetId === account.user_id) {
          return Response.json({ error: 'You are already in this channel.' }, { status: 400 });
        }
        const target = this.sql
          .exec<AccountRow>('SELECT * FROM accounts WHERE user_id = ?', targetId)
          .toArray()[0];
        if (!target) {
          return Response.json({ error: `No account found for @${targetId}.` }, { status: 404 });
        }
        if (this.isChannelMember(targetId, cleanCode)) {
          return Response.json({ error: `@${targetId} is already a member.` }, { status: 409 });
        }
        // If they already asked to join, inviting = approving.
        const pendingReq = this.sql
          .exec<ChannelRequestRow>(
            `SELECT * FROM channel_requests
             WHERE channel_code = ? AND user_id = ? AND kind = 'request' AND status = 'pending'`,
            cleanCode,
            targetId
          )
          .toArray()[0];
        if (pendingReq) {
          this.sql.exec(
            'INSERT OR IGNORE INTO channel_members (channel_code, user_id, joined_at) VALUES (?, ?, ?)',
            cleanCode,
            targetId,
            Date.now()
          );
          this.sql.exec(
            `UPDATE channel_requests SET status = 'accepted'
             WHERE channel_code = ? AND user_id = ? AND kind = 'request'`,
            cleanCode,
            targetId
          );
          return Response.json({ ok: true, channelCode: cleanCode, ...state() });
        }
        this.sql.exec(
          `INSERT INTO channel_requests (channel_code, user_id, kind, invited_by, status, created_at)
           VALUES (?, ?, 'invite', ?, 'pending', ?)
           ON CONFLICT(channel_code, user_id, kind)
           DO UPDATE SET status = 'pending', invited_by = excluded.invited_by,
                         created_at = excluded.created_at`,
          cleanCode,
          targetId,
          account.user_id,
          Date.now()
        );
        return Response.json({ ok: true, channelCode: cleanCode, ...state() });
      }

      if (action === 'respond' && body.kind === 'request') {
        const req = this.sql
          .exec<ChannelRequestRow>(
            `SELECT * FROM channel_requests
             WHERE channel_code = ? AND user_id = ? AND kind = 'request' AND status = 'pending'`,
            cleanCode,
            targetId
          )
          .toArray()[0];
        if (!req) {
          return Response.json({ error: 'No pending join request from that user.' }, { status: 404 });
        }
        if (body.respondAction === 'accept') {
          this.sql.exec(
            'INSERT OR IGNORE INTO channel_members (channel_code, user_id, joined_at) VALUES (?, ?, ?)',
            cleanCode,
            targetId,
            Date.now()
          );
          this.sql.exec(
            `UPDATE channel_requests SET status = 'accepted'
             WHERE channel_code = ? AND user_id = ? AND kind = 'request'`,
            cleanCode,
            targetId
          );
        } else {
          this.sql.exec(
            `UPDATE channel_requests SET status = 'declined'
             WHERE channel_code = ? AND user_id = ? AND kind = 'request'`,
            cleanCode,
            targetId
          );
        }
        return Response.json({ ok: true, channelCode: cleanCode, ...state() });
      }

      // kick / role act on an existing member; creator is untouchable.
      if (targetId === channel.creator_id) {
        return Response.json({ error: 'The channel creator cannot be removed or demoted.' }, { status: 403 });
      }
      if (!this.isChannelMember(targetId, cleanCode)) {
        return Response.json({ error: `@${targetId} is not a member of this channel.` }, { status: 404 });
      }

      if (action === 'kick') {
        if (targetId === account.user_id) {
          return Response.json({ error: 'Use Leave to remove yourself.' }, { status: 400 });
        }
        this.sql.exec(
          'DELETE FROM channel_members WHERE channel_code = ? AND user_id = ?',
          cleanCode,
          targetId
        );
        this.sql.exec(
          'DELETE FROM channel_requests WHERE channel_code = ? AND user_id = ?',
          cleanCode,
          targetId
        );
        const target = this.sql
          .exec<AccountRow>('SELECT * FROM accounts WHERE user_id = ?', targetId)
          .toArray()[0];
        if (target && target.channel_code === cleanCode) {
          const next = this.getChannelsForUser(targetId)[0]?.code || '';
          this.sql.exec('UPDATE accounts SET channel_code = ? WHERE user_id = ?', next, targetId);
          for (const ws of this.ctx.getWebSockets(targetId)) {
            const att = ws.deserializeAttachment() as WsAttachment | null;
            if (att && att.channelCode === cleanCode) {
              att.channelCode = next;
              ws.serializeAttachment(att);
            }
          }
        }
        return Response.json({ ok: true, channelCode: cleanCode, ...state() });
      }

      if (action === 'role') {
        const role = body.role === 'admin' ? 'admin' : 'member';
        this.sql.exec(
          'UPDATE channel_members SET role = ? WHERE channel_code = ? AND user_id = ?',
          role,
          cleanCode,
          targetId
        );
        return Response.json({ ok: true, channelCode: cleanCode, ...state() });
      }

      return Response.json({ error: 'Unknown channel action.' }, { status: 400 });
    }

    if (pathname === '/api/push/subscribe' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        channelCode?: string;
        subscription?: {
          endpoint?: string;
          keys?: { p256dh?: string; auth?: string };
        };
      };
      if (
        !body.subscription?.endpoint ||
        !body.subscription?.keys?.p256dh ||
        !body.subscription?.keys?.auth
      ) {
        return Response.json({ error: 'Missing required subscription fields' }, { status: 400 });
      }
      const requested = normalizeChannelCode(String(body.channelCode || account.channel_code || ''));
      const cleanChannel =
        requested && this.isChannelMember(account.user_id, requested) ? requested : '';
      this.sql.exec(
        `INSERT OR REPLACE INTO subscriptions (user_id, display_name, channel_code, endpoint, p256dh, auth, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        account.user_id,
        account.display_name,
        cleanChannel,
        body.subscription.endpoint,
        body.subscription.keys.p256dh,
        body.subscription.keys.auth,
        Date.now()
      );
      this.broadcastDirectory(account.user_id);
      return Response.json({ ok: true, userId: account.user_id, channelCode: cleanChannel });
    }

    if (pathname === '/api/push/unsubscribe' && request.method === 'POST') {
      this.sql.exec('DELETE FROM subscriptions WHERE user_id = ?', account.user_id);
      this.broadcastDirectory(account.user_id);
      return Response.json({ ok: true });
    }

    if (pathname === '/api/push/register' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        token?: string;
        platform?: string;
      };
      const cleanToken = typeof body.token === 'string' ? body.token.trim() : '';
      if (cleanToken.length < 16 || cleanToken.length > 4096) {
        return Response.json({ error: 'Invalid push token' }, { status: 400 });
      }
      const cleanPlatform = body.platform === 'ios' ? 'ios' : 'android';
      this.sql.exec(
        `INSERT INTO push_tokens (token, user_id, platform, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(token) DO UPDATE SET
           user_id = excluded.user_id,
           platform = excluded.platform,
           updated_at = excluded.updated_at`,
        cleanToken,
        account.user_id,
        cleanPlatform,
        Date.now()
      );
      this.broadcastDirectory(account.user_id);
      return Response.json({ ok: true, userId: account.user_id, platform: cleanPlatform });
    }

    if (pathname === '/api/push/unregister' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as { token?: string };
      const cleanToken = typeof body.token === 'string' ? body.token.trim() : '';
      if (cleanToken) {
        this.sql.exec(
          'DELETE FROM push_tokens WHERE user_id = ? AND token = ?',
          account.user_id,
          cleanToken
        );
      } else {
        this.sql.exec('DELETE FROM push_tokens WHERE user_id = ?', account.user_id);
      }
      this.broadcastDirectory(account.user_id);
      return Response.json({ ok: true });
    }

    if (pathname === '/api/voice/send' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        id?: string;
        channelCode?: string;
        targetType?: string;
        targetUserId?: string;
        durationMs?: number;
        audioBase64?: string;
        kind?: string;
        waveform?: number[];
      };

      if (!body.audioBase64 || typeof body.audioBase64 !== 'string') {
        return Response.json({ error: 'Invalid voice payload' }, { status: 400 });
      }

      const cleanTargetType: VoiceTargetType =
        body.targetType === 'direct' ? 'direct' : 'channel';
      const cleanChannel =
        cleanTargetType === 'channel'
          ? normalizeChannelCode(String(body.channelCode || account.channel_code || '')) || ''
          : '';
      const cleanTargetUserId =
        cleanTargetType === 'direct' && body.targetUserId
          ? normalizeUserId(String(body.targetUserId)) || undefined
          : undefined;

      if (cleanTargetType === 'direct') {
        if (!cleanTargetUserId) {
          return Response.json({ error: 'Select a valid target username.' }, { status: 400 });
        }
        const targetExists = this.sql
          .exec<{ user_id: string }>('SELECT user_id FROM accounts WHERE user_id = ?', cleanTargetUserId)
          .toArray()[0];
        if (!targetExists) {
          return Response.json(
            { error: `Username @${cleanTargetUserId} does not exist.` },
            { status: 404 }
          );
        }
        if (!this.areFriends(account.user_id, cleanTargetUserId)) {
          return Response.json(
            {
              error: `Send a friend request and wait for @${cleanTargetUserId} to accept before talking.`,
            },
            { status: 403 }
          );
        }
      } else {
        if (!cleanChannel || !this.isChannelMember(account.user_id, cleanChannel)) {
          return Response.json(
            { error: 'Create or join this channel by exact name before sending voice here.' },
            { status: 403 }
          );
        }
      }

      const msgId =
        typeof body.id === 'string' && /^[a-zA-Z0-9_-]{6,64}$/.test(body.id)
          ? body.id
          : crypto.randomUUID();

      const dup = this.sql
        .exec<MessageRow>('SELECT * FROM messages WHERE id = ?', msgId)
        .toArray()[0];
      if (dup) {
        return Response.json({ ok: true, message: this.rowToMessage(dup), pushSent: 0 });
      }

      const b64 = body.audioBase64.includes(',')
        ? body.audioBase64.split(',')[1]
        : body.audioBase64;
      const audioBytes = fromBase64(b64);
      if (audioBytes.length < 44 || audioBytes.length > 2 * 1024 * 1024) {
        return Response.json({ error: 'Audio buffer out of allowed bounds' }, { status: 400 });
      }

      const now = Date.now();
      this.sql.exec(
        'INSERT OR REPLACE INTO audio_clips (id, data, created_at) VALUES (?, ?, ?)',
        msgId,
        toArrayBuffer(audioBytes),
        now
      );

      const targetAcc = cleanTargetUserId
        ? this.sql
            .exec<{ display_name: string }>(
              'SELECT display_name FROM accounts WHERE user_id = ?',
              cleanTargetUserId
            )
            .toArray()[0]
        : undefined;

      const waveformArr = Array.isArray(body.waveform)
        ? body.waveform.slice(0, 32).map((n) => Math.max(0.08, Math.min(1, Number(n) || 0.2)))
        : [];
      const kind: 'voice' | 'live-archive' =
        body.kind === 'live-archive' ? 'live-archive' : 'voice';
      const durationMs = Math.max(200, Number(body.durationMs) || 1000);
      const audioUrl = `/api/audio/${msgId}.wav`;

      this.sql.exec(
        `INSERT INTO messages (id, channel_code, target_type, target_user_id, target_name, sender_id, sender_name, duration_ms, created_at, audio_url, kind, waveform)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        msgId,
        cleanChannel,
        cleanTargetType,
        cleanTargetUserId || null,
        targetAcc?.display_name || cleanTargetUserId || null,
        account.user_id,
        account.display_name,
        durationMs,
        now,
        audioUrl,
        kind,
        JSON.stringify(waveformArr)
      );

      // Keep latest 100 clips to stay lightweight in SQLite
      this.sql.exec(
        `DELETE FROM messages WHERE id NOT IN (SELECT id FROM messages ORDER BY created_at DESC LIMIT 100)`
      );
      this.sql.exec(
        `DELETE FROM audio_clips WHERE id NOT IN (SELECT id FROM messages)`
      );

      const record: VoiceMessageRecord = {
        id: msgId,
        channelCode: cleanChannel,
        targetType: cleanTargetType,
        targetUserId: cleanTargetUserId,
        targetName: targetAcc?.display_name || cleanTargetUserId,
        senderId: account.user_id,
        senderName: account.display_name,
        durationMs,
        createdAt: now,
        audioUrl,
        kind,
        waveform: waveformArr,
      };

      this.broadcastTargeted(
        cleanTargetType,
        cleanChannel,
        { type: 'voice:message', message: record },
        { targetUserId: cleanTargetUserId, senderId: account.user_id }
      );

      // Dispatch Web Push to offline/subscribed targets
      const allSubs = this.sql.exec<SubRow>('SELECT * FROM subscriptions').toArray();
      const targetSubs = allSubs.filter((s) => {
        if (s.user_id === account.user_id) return false;
        if (cleanTargetType === 'direct') {
          return (
            s.user_id === cleanTargetUserId &&
            this.areFriends(account.user_id, s.user_id)
          );
        }
        return this.isChannelMember(s.user_id, cleanChannel);
      });

      const clipSig = await signClipToken(msgId, this.getSessionSecret());
      const signedRelUrl = `${audioUrl}?clipSig=${encodeURIComponent(clipSig)}`;
      const fullClipUrl = new URL(signedRelUrl, request.url).toString();

      let pushSent = 0;
      if (targetSubs.length > 0) {
        const vapid = await this.getVapidPair();
        const scopeLabel =
          cleanTargetType === 'direct'
            ? 'Direct Voice'
            : cleanChannel;
        const pushPayload = JSON.stringify({
          type: 'voice:push',
          kind,
          msgId,
          channelCode: cleanChannel,
          targetType: cleanTargetType,
          targetUserId: cleanTargetUserId,
          senderId: account.user_id,
          senderName: `${account.display_name} (@${account.user_id})`,
          scopeLabel,
          durationSec: Math.max(1, Math.round(durationMs / 1000)),
          audioUrl,
          signedAudioUrl: signedRelUrl,
          createdAt: now,
        });

        await Promise.all(
          targetSubs.map(async (sub) => {
            try {
              const status = await sendWebPushNotification(sub, pushPayload, vapid);
              if (status >= 200 && status < 300) {
                pushSent += 1;
              } else if (status === 404 || status === 410) {
                this.sql.exec('DELETE FROM subscriptions WHERE user_id = ?', sub.user_id);
              }
            } catch {
              // ignore transient push delivery errors
            }
          })
        );
      }

      const clipSeconds = Math.max(1, Math.round(durationMs / 1000));
      const fcmTokens = this.getTargetPushTokens(
        account.user_id,
        cleanTargetType,
        cleanChannel,
        cleanTargetUserId
      );
      const fcmSent = await this.dispatchFcmDataPush(fcmTokens, {
        type: 'voice',
        fromId: `@${account.user_id}`,
        senderId: account.user_id,
        senderName: `${account.display_name} (@${account.user_id})`,
        msgId,
        clipUrl: fullClipUrl,
        audioUrl: signedRelUrl,
        clipSeconds: String(clipSeconds),
        targetType: cleanTargetType,
        channelCode: cleanChannel,
      });

      return Response.json({ ok: true, message: record, pushSent, fcmSent });
    }

    if (pathname === '/api/voice/ping' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        id?: string;
        channelCode?: string;
        targetType?: string;
        targetUserId?: string;
        toneId?: string;
        cancel?: boolean;
      };

      const toneLabels: Record<string, string> = {
        pop: 'Pop',
        cbchime: 'Chime',
        ding: 'Ding',
        bubble: 'Bubble',
        ping: 'Ping',
        triple: 'Triple',
        whistle: 'Whistle',
        bell: 'Bell',
        sparkle: 'Sparkle',
        alert: 'Alert',
        melody: 'Melody',
        knock: 'Knock',
        chirp: 'Chirp',
        chime: 'Soft Chime',
        ripple: 'Water Ripple',
        breeze: 'Air Breeze',
        pulse: 'Light Ping',
        spark: 'Crystal Tap',
        trill: 'Soft Doorbell',
        bird: 'Morning Bird',
      };
      const cleanToneId =
        typeof body.toneId === 'string' && body.toneId in toneLabels ? body.toneId : 'chime';
      const cleanToneLabel = toneLabels[cleanToneId];

      const cleanTargetType: VoiceTargetType =
        body.targetType === 'direct' ? 'direct' : 'channel';
      const cleanChannel =
        cleanTargetType === 'channel'
          ? normalizeChannelCode(String(body.channelCode || account.channel_code || '')) || ''
          : '';
      const cleanTargetUserId =
        cleanTargetType === 'direct' && body.targetUserId
          ? normalizeUserId(String(body.targetUserId)) || undefined
          : undefined;

      if (cleanTargetType === 'direct') {
        if (!cleanTargetUserId) {
          return Response.json({ error: 'Select a valid target username.' }, { status: 400 });
        }
        if (!this.areFriends(account.user_id, cleanTargetUserId)) {
          return Response.json(
            {
              error: `Friend request must be accepted by @${cleanTargetUserId} before ringing.`,
            },
            { status: 403 }
          );
        }
      } else {
        if (!cleanChannel || !this.isChannelMember(account.user_id, cleanChannel)) {
          return Response.json(
            { error: 'Create or join this channel by exact name before ringing.' },
            { status: 403 }
          );
        }
      }

      const now = Date.now();
      const ringId =
        typeof body.id === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(body.id)
          ? body.id
          : `ring-${now}`;
      const isCancel = Boolean(body.cancel);

      if (isCancel) {
        this.recentRings = this.recentRings.filter((r) => r.id !== ringId && r.senderId !== account.user_id);
        this.broadcastTargeted(
          cleanTargetType,
          cleanChannel,
          {
            type: 'ring:cancel',
            msgId: ringId,
            senderId: account.user_id,
            targetType: cleanTargetType,
            targetUserId: cleanTargetUserId,
            channelCode: cleanChannel,
            createdAt: now,
          },
          { targetUserId: cleanTargetUserId, senderId: account.user_id }
        );
        const fcmTokens = this.getTargetPushTokens(
          account.user_id,
          cleanTargetType,
          cleanChannel,
          cleanTargetUserId
        );
        const fcmSent = await this.dispatchFcmDataPush(fcmTokens, {
          type: 'cancel',
          fromId: `@${account.user_id}`,
          senderId: account.user_id,
          msgId: ringId,
          clipUrl: '',
          clipSeconds: '0',
          targetType: cleanTargetType,
          channelCode: cleanChannel,
        });
        return Response.json({ ok: true, pushSent: 0, fcmSent });
      }

      this.recentRings = [
        ...this.recentRings.filter((r) => now - r.createdAt < 90_000),
        {
          id: ringId,
          senderId: account.user_id,
          senderName: account.display_name,
          targetType: cleanTargetType,
          targetUserId: cleanTargetUserId,
          channelCode: cleanChannel,
          toneId: cleanToneId,
          toneLabel: cleanToneLabel,
          createdAt: now,
        },
      ].slice(-50);

      this.broadcastTargeted(
        cleanTargetType,
        cleanChannel,
        {
          type: 'ring:alert',
          msgId: ringId,
          senderId: account.user_id,
          senderName: account.display_name,
          targetType: cleanTargetType,
          targetUserId: cleanTargetUserId,
          channelCode: cleanChannel,
          toneId: cleanToneId,
          toneLabel: cleanToneLabel,
          createdAt: now,
        },
        { targetUserId: cleanTargetUserId, senderId: account.user_id }
      );

      const allSubs = this.sql.exec<SubRow>('SELECT * FROM subscriptions').toArray();
      const targetSubs = allSubs.filter((s) => {
        if (s.user_id === account.user_id) return false;
        if (cleanTargetType === 'direct') {
          return (
            s.user_id === cleanTargetUserId &&
            this.areFriends(account.user_id, s.user_id)
          );
        }
        return this.isChannelMember(s.user_id, cleanChannel);
      });

      let pushSent = 0;
      if (targetSubs.length > 0) {
        const vapid = await this.getVapidPair();
        const scopeLabel =
          cleanTargetType === 'direct'
            ? 'Direct Ring'
            : cleanChannel;
        const pushPayload = JSON.stringify({
          type: 'ring:push',
          msgId: ringId,
          channelCode: cleanChannel,
          targetType: cleanTargetType,
          targetUserId: cleanTargetUserId,
          senderId: account.user_id,
          senderName: `${account.display_name} (@${account.user_id})`,
          scopeLabel,
          toneId: cleanToneId,
          toneLabel: cleanToneLabel,
          createdAt: now,
        });

        await Promise.all(
          targetSubs.map(async (sub) => {
            try {
              const status = await sendWebPushNotification(sub, pushPayload, vapid);
              if (status >= 200 && status < 300) {
                pushSent += 1;
              } else if (status === 404 || status === 410) {
                this.sql.exec('DELETE FROM subscriptions WHERE user_id = ?', sub.user_id);
              }
            } catch {
              // ignore transient push delivery errors
            }
          })
        );
      }

      const fcmTokens = this.getTargetPushTokens(
        account.user_id,
        cleanTargetType,
        cleanChannel,
        cleanTargetUserId
      );
      const fcmSent = await this.dispatchFcmDataPush(fcmTokens, {
        type: 'ring',
        fromId: `@${account.user_id}`,
        senderId: account.user_id,
        senderName: `${account.display_name} (@${account.user_id})`,
        msgId: ringId,
        clipUrl: '',
        clipSeconds: '0',
        targetType: cleanTargetType,
        channelCode: cleanChannel,
        toneId: cleanToneId,
      });

      return Response.json({ ok: true, id: ringId, pushSent, fcmSent, toneId: cleanToneId });
    }

    if (pathname === '/api/voice/cancel' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        id?: string;
        msgId?: string;
        channelCode?: string;
        targetType?: string;
        targetUserId?: string;
      };
      const cleanTargetType: VoiceTargetType =
        body.targetType === 'direct' ? 'direct' : 'channel';
      const cleanChannel =
        cleanTargetType === 'channel'
          ? normalizeChannelCode(String(body.channelCode || account.channel_code || '')) || ''
          : '';
      const cleanTargetUserId =
        cleanTargetType === 'direct' && body.targetUserId
          ? normalizeUserId(String(body.targetUserId)) || undefined
          : undefined;

      if (cleanTargetType === 'direct') {
        if (!cleanTargetUserId || !this.areFriends(account.user_id, cleanTargetUserId)) {
          return Response.json({ error: 'Invalid target user.' }, { status: 403 });
        }
      } else if (!cleanChannel || !this.isChannelMember(account.user_id, cleanChannel)) {
        return Response.json({ error: 'Invalid channel.' }, { status: 403 });
      }

      const rawId = body.msgId || body.id || '';
      const cancelId =
        typeof rawId === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(rawId)
          ? rawId
          : `cancel-${Date.now()}`;

      this.recentRings = this.recentRings.filter((r) => r.id !== cancelId && r.senderId !== account.user_id);

      this.broadcastTargeted(
        cleanTargetType,
        cleanChannel,
        {
          type: 'ring:cancel',
          msgId: cancelId,
          senderId: account.user_id,
          targetType: cleanTargetType,
          targetUserId: cleanTargetUserId,
          channelCode: cleanChannel,
          createdAt: Date.now(),
        },
        { targetUserId: cleanTargetUserId, senderId: account.user_id }
      );

      const fcmTokens = this.getTargetPushTokens(
        account.user_id,
        cleanTargetType,
        cleanChannel,
        cleanTargetUserId
      );
      const fcmSent = await this.dispatchFcmDataPush(fcmTokens, {
        type: 'cancel',
        fromId: `@${account.user_id}`,
        senderId: account.user_id,
        msgId: cancelId,
        clipUrl: '',
        clipSeconds: '0',
        targetType: cleanTargetType,
        channelCode: cleanChannel,
      });

      return Response.json({ ok: true, msgId: cancelId, fcmSent });
    }

    if (pathname === '/api/messages' && request.method === 'DELETE') {
      const ch = normalizeChannelCode(
        url.searchParams.get('channel') || account.channel_code || ''
      );
      const peer = url.searchParams.get('peer');
      const cleanPeer = peer ? normalizeUserId(peer) : null;

      if (cleanPeer) {
        this.sql.exec(
          `DELETE FROM messages
           WHERE target_type = 'direct'
             AND ((sender_id = ? AND target_user_id = ?) OR (sender_id = ? AND target_user_id = ?))`,
          account.user_id,
          cleanPeer,
          cleanPeer,
          account.user_id
        );
      } else if (ch && this.isChannelMember(account.user_id, ch)) {
        this.sql.exec(
          `DELETE FROM messages
           WHERE target_type = 'channel' AND channel_code = ?`,
          ch
        );
      }
      this.sql.exec('DELETE FROM audio_clips WHERE id NOT IN (SELECT id FROM messages)');

      for (const ws of this.ctx.getWebSockets()) {
        const att = ws.deserializeAttachment() as WsAttachment | null;
        if (!att) continue;
        try {
          ws.send(
            JSON.stringify({
              type: 'messages:sync',
              messages: this.getMessagesForUser(att.userId),
            })
          );
        } catch {
          // ignore
        }
      }
      return Response.json({ ok: true });
    }

    return Response.json({ error: 'Not found' }, { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') return;
    const att = ws.deserializeAttachment() as WsAttachment | null;
    if (!att) return;

    let data: Record<string, unknown>;
    try {
      data = JSON.parse(message) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = typeof data.type === 'string' ? data.type : '';
    if (!type) return;

    if (type === 'join') {
      const requested = normalizeChannelCode(String(data.channelCode || ''));
      const nextChannel =
        requested && this.isChannelMember(att.userId, requested) ? requested : '';
      att.channelCode = nextChannel;
      ws.serializeAttachment(att);

      this.sql.exec(
        'UPDATE accounts SET channel_code = ?, last_seen_at = ? WHERE user_id = ?',
        nextChannel,
        Date.now(),
        att.userId
      );

      const friendsState = this.buildFriendsStateForUser(att.userId);
      ws.send(
        JSON.stringify({
          type: 'session:init',
          userId: att.userId,
          channelCode: nextChannel,
          users: friendsState.friends,
          incomingRequests: friendsState.incoming,
          outgoingRequests: friendsState.outgoing,
          channels: this.getChannelsForUser(att.userId),
          messages: this.getMessagesForUser(att.userId),
        })
      );
      this.broadcastDirectory(att.userId);
      return;
    }

    if (type === 'ptt:start') {
      const targetType: VoiceTargetType =
        data.targetType === 'direct' ? 'direct' : 'channel';
      const targetUserId =
        targetType === 'direct' && data.targetUserId
          ? normalizeUserId(String(data.targetUserId)) || undefined
          : undefined;
      const activeChannel =
        targetType === 'channel'
          ? normalizeChannelCode(String(data.channelCode || att.channelCode || '')) || ''
          : '';

      if (targetType === 'direct') {
        if (!targetUserId || !this.areFriends(att.userId, targetUserId)) return;
      } else {
        if (!activeChannel || !this.isChannelMember(att.userId, activeChannel)) return;
      }

      const liveMode = data.mode === 'ptt' ? 'ptt' : 'live';
      att.isTalking = true;
      ws.serializeAttachment(att);

      this.broadcastTargeted(
        targetType,
        activeChannel,
        {
          type: 'live:start',
          mode: liveMode,
          senderId: att.userId,
          senderName: att.displayName,
          targetType,
          targetUserId,
          channelCode: activeChannel,
          startedAt: Date.now(),
        },
        { targetUserId, senderId: att.userId, excludeWs: ws }
      );
      const senderAcc = this.sql
        .exec<AccountRow>('SELECT * FROM accounts WHERE user_id = ?', att.userId)
        .toArray()[0];
      if (senderAcc) {
        void this.dispatchLiveCallPush(senderAcc, liveMode, targetType, activeChannel, targetUserId);
      }
      this.broadcastDirectory(att.userId);
      return;
    }

    if (type === 'ptt:chunk') {
      if (typeof data.pcmBase64 !== 'string') return;
      const targetType: VoiceTargetType =
        data.targetType === 'direct' ? 'direct' : 'channel';
      const targetUserId =
        targetType === 'direct' && data.targetUserId
          ? normalizeUserId(String(data.targetUserId)) || undefined
          : undefined;
      const activeChannel =
        targetType === 'channel'
          ? normalizeChannelCode(String(data.channelCode || att.channelCode || '')) || ''
          : '';

      if (targetType === 'direct') {
        if (!targetUserId || !this.areFriends(att.userId, targetUserId)) return;
      } else {
        if (!activeChannel || !this.isChannelMember(att.userId, activeChannel)) return;
      }

      this.broadcastTargeted(
        targetType,
        activeChannel,
        {
          type: 'live:chunk',
          senderId: att.userId,
          senderName: att.displayName,
          targetType,
          targetUserId,
          channelCode: activeChannel,
          pcmBase64: data.pcmBase64,
          sampleRate: Number(data.sampleRate) || 16000,
          seq: Number(data.seq) || 0,
        },
        { targetUserId, senderId: att.userId, excludeWs: ws }
      );
      return;
    }

    if (type === 'ptt:stop') {
      att.isTalking = false;
      ws.serializeAttachment(att);

      const targetType: VoiceTargetType =
        data.targetType === 'direct' ? 'direct' : 'channel';
      const targetUserId =
        targetType === 'direct' && data.targetUserId
          ? normalizeUserId(String(data.targetUserId)) || undefined
          : undefined;
      const activeChannel =
        targetType === 'channel'
          ? normalizeChannelCode(String(data.channelCode || att.channelCode || '')) || ''
          : '';

      if (
        (targetType === 'direct' && targetUserId && this.areFriends(att.userId, targetUserId)) ||
        (targetType === 'channel' && activeChannel && this.isChannelMember(att.userId, activeChannel))
      ) {
        this.broadcastTargeted(
          targetType,
          activeChannel,
          {
            type: 'live:stop',
            senderId: att.userId,
            senderName: att.displayName,
            targetType,
            targetUserId,
            channelCode: activeChannel,
          },
          { targetUserId, senderId: att.userId, excludeWs: ws }
        );
      }
      this.broadcastDirectory(att.userId);
      return;
    }

    if (type === 'ping') {
      ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const att = ws.deserializeAttachment() as WsAttachment | null;
    if (att) {
      this.sql.exec(
        'UPDATE accounts SET last_seen_at = ? WHERE user_id = ?',
        Date.now(),
        att.userId
      );
      if (att.isTalking) {
        const payload = JSON.stringify({
          type: 'live:stop',
          senderId: att.userId,
          senderName: att.displayName,
        });
        for (const other of this.ctx.getWebSockets()) {
          try {
            other.send(payload);
          } catch {
            // ignore
          }
        }
      }
      this.broadcastDirectory(att.userId);
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/') || url.pathname === '/ws') {
      const id = env.RELAY.idFromName('global-relay-v1');
      const stub = env.RELAY.get(id);
      return stub.fetch(request);
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
