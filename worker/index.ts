import { DurableObject } from 'cloudflare:workers';

export interface Env {
  ASSETS: Fetcher;
  RELAY: DurableObjectNamespace<VoiceRelayDO>;
  SESSION_SECRET?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
}

type VoiceTargetType = 'all' | 'channel' | 'direct';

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

function normalizeChannelCode(raw: string): string {
  return (
    raw
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '')
      .slice(0, 24) || 'LOBBY-1'
  );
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

export class VoiceRelayDO extends DurableObject<Env> {
  private sql: SqlStorage;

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
      CREATE TABLE IF NOT EXISTS audio_clips (
        id TEXT PRIMARY KEY,
        data BLOB NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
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

  private getMessagesForUser(userId: string, channelCode: string): VoiceMessageRecord[] {
    const rows = this.sql
      .exec<MessageRow>(
        `SELECT * FROM messages
         WHERE target_type = 'all'
            OR (target_type = 'direct' AND (sender_id = ? OR target_user_id = ?))
            OR (target_type = 'channel' AND channel_code = ?)
         ORDER BY created_at DESC LIMIT 50`,
        userId,
        userId,
        channelCode
      )
      .toArray()
      .reverse();
    return rows.map((r) => this.rowToMessage(r));
  }

  private buildUserDirectory() {
    const onlineByUser = new Map<string, WsAttachment>();
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as WsAttachment | null;
      if (att?.userId) {
        onlineByUser.set(att.userId, att);
      }
    }

    const accounts = this.sql.exec<AccountRow>('SELECT * FROM accounts').toArray();
    const subs = new Set(
      this.sql
        .exec<{ user_id: string }>('SELECT user_id FROM subscriptions')
        .toArray()
        .map((s) => s.user_id)
    );

    const list = accounts.map((acc) => {
      const active = onlineByUser.get(acc.user_id);
      return {
        userId: acc.user_id,
        displayName: active?.displayName || acc.display_name,
        online: Boolean(active),
        isTalking: Boolean(active?.isTalking),
        hasPush: subs.has(acc.user_id),
        channelCode: active?.channelCode || acc.channel_code || 'LOBBY-1',
        lastSeenAt: active ? Date.now() : acc.last_seen_at || 0,
      };
    });

    list.sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      return b.lastSeenAt - a.lastSeenAt;
    });
    return list;
  }

  private broadcastDirectory(): void {
    const payload = JSON.stringify({
      type: 'users:update',
      users: this.buildUserDirectory(),
    });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(payload);
      } catch {
        // ignore closed sockets
      }
    }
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
      const matches =
        targetType === 'all' ||
        (targetType === 'direct' &&
          (att.userId === options?.targetUserId || att.userId === options?.senderId)) ||
        (targetType === 'channel' && att.channelCode === channelCode);
      if (matches) {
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

      const att: WsAttachment = {
        userId: account.user_id,
        displayName: account.display_name,
        channelCode: account.channel_code || 'LOBBY-1',
        isTalking: false,
      };

      this.ctx.acceptWebSocket(serverWs, [account.user_id]);
      serverWs.serializeAttachment(att);

      this.sql.exec(
        'UPDATE accounts SET last_seen_at = ? WHERE user_id = ?',
        Date.now(),
        account.user_id
      );

      serverWs.send(
        JSON.stringify({
          type: 'session:init',
          userId: account.user_id,
          channelCode: att.channelCode,
          users: this.buildUserDirectory(),
          messages: this.getMessagesForUser(account.user_id, att.channelCode),
        })
      );
      this.broadcastDirectory();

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
      const cleanChannel = normalizeChannelCode(String(body.channelCode || 'LOBBY-1'));
      const pwHash = await hashPassword(body.password);
      const now = Date.now();

      this.sql.exec(
        'INSERT INTO accounts (user_id, display_name, password_hash, channel_code, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)',
        cleanId,
        cleanName,
        pwHash,
        cleanChannel,
        now,
        now
      );

      const token = await signSessionToken(cleanId, this.getSessionSecret());
      this.broadcastDirectory();

      return Response.json(
        {
          user: {
            userId: cleanId,
            displayName: cleanName,
            channelCode: cleanChannel,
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
      const nextChannel =
        typeof body.channelCode === 'string' && body.channelCode.trim()
          ? normalizeChannelCode(body.channelCode)
          : account.channel_code;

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

      this.broadcastDirectory();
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

    if (pathname === '/api/users' && request.method === 'GET') {
      return Response.json({ users: this.buildUserDirectory() });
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
      const cleanChannel = normalizeChannelCode(
        String(body.channelCode || account.channel_code || 'LOBBY-1')
      );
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
      this.broadcastDirectory();
      return Response.json({ ok: true, userId: account.user_id, channelCode: cleanChannel });
    }

    if (pathname === '/api/push/unsubscribe' && request.method === 'POST') {
      this.sql.exec('DELETE FROM subscriptions WHERE user_id = ?', account.user_id);
      this.broadcastDirectory();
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

      const cleanChannel = normalizeChannelCode(
        String(body.channelCode || account.channel_code || 'LOBBY-1')
      );
      const cleanTargetType: VoiceTargetType =
        body.targetType === 'direct' || body.targetType === 'all' ? body.targetType : 'channel';
      const cleanTargetUserId =
        cleanTargetType === 'direct' && body.targetUserId
          ? normalizeUserId(String(body.targetUserId)) || undefined
          : undefined;

      if (cleanTargetType === 'direct' && !cleanTargetUserId) {
        return Response.json({ error: 'Select a valid target User ID.' }, { status: 400 });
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
        if (cleanTargetType === 'all') return true;
        if (cleanTargetType === 'direct') return s.user_id === cleanTargetUserId;
        return s.channel_code === cleanChannel;
      });

      let pushSent = 0;
      if (targetSubs.length > 0) {
        const vapid = await this.getVapidPair();
        const scopeLabel =
          cleanTargetType === 'direct'
            ? 'Direct Voice'
            : cleanTargetType === 'all'
              ? 'Broadcast'
              : cleanChannel;
        const pushPayload = JSON.stringify({
          type: 'voice:push',
          msgId,
          channelCode: cleanChannel,
          targetType: cleanTargetType,
          targetUserId: cleanTargetUserId,
          senderId: account.user_id,
          senderName: `${account.display_name} (@${account.user_id})`,
          scopeLabel,
          durationSec: Math.max(1, Math.round(durationMs / 1000)),
          audioUrl,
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

      return Response.json({ ok: true, message: record, pushSent });
    }

    if (pathname === '/api/voice/ping' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        channelCode?: string;
        targetType?: string;
        targetUserId?: string;
      };

      const cleanChannel = normalizeChannelCode(
        String(body.channelCode || account.channel_code || 'LOBBY-1')
      );
      const cleanTargetType: VoiceTargetType =
        body.targetType === 'direct' || body.targetType === 'all' ? body.targetType : 'channel';
      const cleanTargetUserId =
        cleanTargetType === 'direct' && body.targetUserId
          ? normalizeUserId(String(body.targetUserId)) || undefined
          : undefined;

      if (cleanTargetType === 'direct' && !cleanTargetUserId) {
        return Response.json({ error: 'Select a valid target User ID.' }, { status: 400 });
      }

      const now = Date.now();
      this.broadcastTargeted(
        cleanTargetType,
        cleanChannel,
        {
          type: 'ring:alert',
          senderId: account.user_id,
          senderName: account.display_name,
          targetType: cleanTargetType,
          targetUserId: cleanTargetUserId,
          channelCode: cleanChannel,
          createdAt: now,
        },
        { targetUserId: cleanTargetUserId, senderId: account.user_id }
      );

      const allSubs = this.sql.exec<SubRow>('SELECT * FROM subscriptions').toArray();
      const targetSubs = allSubs.filter((s) => {
        if (s.user_id === account.user_id) return false;
        if (cleanTargetType === 'all') return true;
        if (cleanTargetType === 'direct') return s.user_id === cleanTargetUserId;
        return s.channel_code === cleanChannel;
      });

      let pushSent = 0;
      if (targetSubs.length > 0) {
        const vapid = await this.getVapidPair();
        const scopeLabel =
          cleanTargetType === 'direct'
            ? 'Direct Ring'
            : cleanTargetType === 'all'
              ? 'Broadcast Ring'
              : cleanChannel;
        const pushPayload = JSON.stringify({
          type: 'ring:push',
          msgId: `ring-${now}`,
          channelCode: cleanChannel,
          targetType: cleanTargetType,
          targetUserId: cleanTargetUserId,
          senderId: account.user_id,
          senderName: `${account.display_name} (@${account.user_id})`,
          scopeLabel,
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

      return Response.json({ ok: true, pushSent });
    }

    if (pathname.startsWith('/api/audio/') && request.method === 'GET') {
      const filename = pathname.slice('/api/audio/'.length);
      if (!/^[a-zA-Z0-9_-]+\.wav$/.test(filename)) {
        return new Response(null, { status: 400 });
      }
      const msgId = filename.slice(0, -4);
      const msg = this.sql
        .exec<MessageRow>('SELECT * FROM messages WHERE id = ?', msgId)
        .toArray()[0];

      if (msg) {
        const allowed =
          msg.target_type === 'all' ||
          (msg.target_type === 'direct' &&
            (msg.sender_id === account.user_id || msg.target_user_id === account.user_id)) ||
          (msg.target_type === 'channel' && msg.channel_code === account.channel_code);
        if (!allowed) {
          return new Response(null, { status: 403 });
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

    if (pathname === '/api/messages' && request.method === 'DELETE') {
      const ch = normalizeChannelCode(
        url.searchParams.get('channel') || account.channel_code || 'LOBBY-1'
      );
      this.sql.exec(
        `DELETE FROM messages
         WHERE (target_type = 'direct' AND (sender_id = ? OR target_user_id = ?))
            OR (target_type = 'all' AND sender_id = ?)
            OR (target_type = 'channel' AND channel_code = ?)`,
        account.user_id,
        account.user_id,
        account.user_id,
        ch
      );
      this.sql.exec('DELETE FROM audio_clips WHERE id NOT IN (SELECT id FROM messages)');

      for (const ws of this.ctx.getWebSockets()) {
        const att = ws.deserializeAttachment() as WsAttachment | null;
        if (!att) continue;
        try {
          ws.send(
            JSON.stringify({
              type: 'messages:sync',
              messages: this.getMessagesForUser(att.userId, att.channelCode),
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
      const nextChannel = normalizeChannelCode(String(data.channelCode || att.channelCode));
      att.channelCode = nextChannel;
      ws.serializeAttachment(att);

      this.sql.exec(
        'UPDATE accounts SET channel_code = ?, last_seen_at = ? WHERE user_id = ?',
        nextChannel,
        Date.now(),
        att.userId
      );

      ws.send(
        JSON.stringify({
          type: 'session:init',
          userId: att.userId,
          channelCode: nextChannel,
          users: this.buildUserDirectory(),
          messages: this.getMessagesForUser(att.userId, nextChannel),
        })
      );
      this.broadcastDirectory();
      return;
    }

    if (type === 'ptt:start') {
      att.isTalking = true;
      ws.serializeAttachment(att);

      const targetType: VoiceTargetType =
        data.targetType === 'direct' || data.targetType === 'all'
          ? data.targetType
          : 'channel';
      const targetUserId =
        targetType === 'direct' && data.targetUserId
          ? normalizeUserId(String(data.targetUserId)) || undefined
          : undefined;

      this.broadcastTargeted(
        targetType,
        att.channelCode,
        {
          type: 'live:start',
          senderId: att.userId,
          senderName: att.displayName,
          targetType,
          targetUserId,
          startedAt: Date.now(),
        },
        { targetUserId, senderId: att.userId, excludeWs: ws }
      );
      this.broadcastDirectory();
      return;
    }

    if (type === 'ptt:chunk') {
      if (typeof data.pcmBase64 !== 'string') return;
      const targetType: VoiceTargetType =
        data.targetType === 'direct' || data.targetType === 'all'
          ? data.targetType
          : 'channel';
      const targetUserId =
        targetType === 'direct' && data.targetUserId
          ? normalizeUserId(String(data.targetUserId)) || undefined
          : undefined;

      this.broadcastTargeted(
        targetType,
        att.channelCode,
        {
          type: 'live:chunk',
          senderId: att.userId,
          senderName: att.displayName,
          targetType,
          targetUserId,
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
        data.targetType === 'direct' || data.targetType === 'all'
          ? data.targetType
          : 'channel';
      const targetUserId =
        targetType === 'direct' && data.targetUserId
          ? normalizeUserId(String(data.targetUserId)) || undefined
          : undefined;

      this.broadcastTargeted(
        targetType,
        att.channelCode,
        {
          type: 'live:stop',
          senderId: att.userId,
          senderName: att.displayName,
          targetType,
          targetUserId,
        },
        { targetUserId, senderId: att.userId, excludeWs: ws }
      );
      this.broadcastDirectory();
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
        this.broadcastTargeted(
          'all',
          att.channelCode,
          {
            type: 'live:stop',
            senderId: att.userId,
            senderName: att.displayName,
          },
          { senderId: att.userId }
        );
      }
      this.broadcastDirectory();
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
