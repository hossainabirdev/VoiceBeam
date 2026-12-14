/*!
 * © 2026 Md. Abir Hossain — All Rights Reserved.
 * VoiceBeam — proprietary work of Md. Abir Hossain (github.com/hossainabirdev).
 * Fingerprint: VB-COPYRIGHT-2026-ABIR-HOSSAIN-350a6a72-ee20-4b02-93cf-bf019e92237e
 * No copying, modification, renaming, rebranding, porting to another
 * language, hosting, selling or redistribution without written permission.
 */

// Truthful voice ack chain (direct clips):
//   Sent      — server accepted the clip (NOT delivered yet)
//   Delivered — receiver DEVICE acked: clip reached the device ready
//   Heard     — receiver acked AFTER first loud play actually finished
//   Removed   — after receiver's second manual play finished
// Acks are idempotent on the server and retried here with backoff,
// persisted in localStorage so a killed app still delivers its ack
// on next open. No ack is ever fabricated locally.

export type AckPhase = 'delivered' | 'first' | 'final';

export interface PendingAck {
  id: string;
  phase: AckPhase;
  attempts: number;
  nextAt: number;
}

export type VoiceAckState = 'sending' | 'sent' | 'delivered' | 'heard';

/** Sender-visible state from server timestamps only. Server accept
 *  alone is 'sent' — never 'delivered' without a device ack. */
export function voiceAckState(m: {
  localStatus?: string;
  deliveredAt?: number;
  heardAt?: number;
}): VoiceAckState {
  if (m.heardAt) return 'heard';
  if (m.deliveredAt) return 'delivered';
  if (m.localStatus === 'sending' || m.localStatus === 'queued') return 'sending';
  return 'sent';
}

/** Legal forward transitions. Duplicate/backward acks are no-ops. */
export function canAckTransition(
  current: { deliveredAt?: number; heardAt?: number },
  phase: AckPhase
): boolean {
  if (phase === 'delivered') return !current.deliveredAt && !current.heardAt;
  if (phase === 'first') return !current.heardAt;
  // final removal only after Heard — never straight from Sent/Delivered
  return Boolean(current.heardAt);
}

export function ackBackoffMs(attempts: number): number {
  return Math.min(60000, 1000 * 2 ** Math.min(attempts, 6));
}

const STORAGE_KEY = 'voicebeam_pending_acks_v1';

export function loadPendingAcks(
  storage: Pick<Storage, 'getItem'> | null = safeStorage()
): PendingAck[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as PendingAck[]) : [];
    return Array.isArray(parsed)
      ? parsed.filter(
          (a) => a && typeof a.id === 'string' && ['delivered', 'first', 'final'].includes(a.phase)
        )
      : [];
  } catch {
    return [];
  }
}

export function savePendingAcks(
  acks: PendingAck[],
  storage: Pick<Storage, 'setItem'> | null = safeStorage()
): void {
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(acks.slice(-100)));
  } catch (err) {
    console.warn('[VoiceBeam] pending ack persist failed', err);
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** Dedupe by id+phase only; phases flush in enqueue order so the
 *  server sees delivered -> first -> final for the same clip. */
export function enqueueAck(acks: PendingAck[], id: string, phase: AckPhase, now = Date.now()): PendingAck[] {
  // Keep earlier phases: server requires Heard before final removal,
  // so a queued 'first' must still be sent ahead of 'final'.
  const kept = acks;
  if (kept.some((a) => a.id === id && a.phase === phase)) return kept;
  return [...kept, { id, phase, attempts: 0, nextAt: now }];
}

export type AckSender = (ack: PendingAck) => Promise<boolean>;

/** Flush due acks; failures stay queued with backoff, never dropped
 *  silently. Returns the remaining queue. */
export async function flushAcks(
  acks: PendingAck[],
  send: AckSender,
  now = Date.now()
): Promise<PendingAck[]> {
  const remaining: PendingAck[] = [];
  for (const ack of acks) {
    if (ack.nextAt > now) {
      remaining.push(ack);
      continue;
    }
    let ok = false;
    try {
      ok = await send(ack);
    } catch (err) {
      console.warn('[VoiceBeam] ack send failed, will retry', ack.phase, ack.id, err);
    }
    if (!ok) {
      const attempts = ack.attempts + 1;
      remaining.push({ ...ack, attempts, nextAt: now + ackBackoffMs(attempts) });
    }
  }
  return remaining;
}

/* © Md. Abir Hossain — VoiceBeam — VB-COPYRIGHT-2026-ABIR-HOSSAIN-350a6a72-ee20-4b02-93cf-bf019e92237e — do not remove */
