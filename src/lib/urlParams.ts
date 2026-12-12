// URL parameter + pending-invite helpers (extracted from App.tsx).

export function getUrlChannelParam(): string {
  const params = new URLSearchParams(window.location.search);
  const urlChannel = params.get('channel');
  if (!urlChannel) return '';
  return urlChannel
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 24);
}

export function getUrlDirectParam(): string {
  const params = new URLSearchParams(window.location.search);
  const directId = params.get('to') || params.get('call');
  if (!directId) return '';
  return directId
    .trim()
    .toUpperCase()
    .replace(/^@+/, '')
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 20);
}

export type PendingInvite =
  | { kind: 'friend'; code: string }
  | { kind: 'channel'; code: string };

const PENDING_INVITE_KEY = 'voicebeam_pending_invite';

export function readPendingInvite(): PendingInvite | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const invite = params.get('invite');
    if (invite && invite.length <= 512) {
      const pending: PendingInvite = { kind: 'friend', code: invite };
      localStorage.setItem(PENDING_INVITE_KEY, JSON.stringify(pending));
      return pending;
    }
    const channel = getUrlChannelParam();
    if (channel) {
      const pending: PendingInvite = { kind: 'channel', code: channel };
      localStorage.setItem(PENDING_INVITE_KEY, JSON.stringify(pending));
      return pending;
    }
    const raw = localStorage.getItem(PENDING_INVITE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PendingInvite;
      if (
        (parsed.kind === 'friend' && typeof parsed.code === 'string' && parsed.code) ||
        (parsed.kind === 'channel' && typeof parsed.code === 'string' && parsed.code)
      ) {
        return parsed;
      }
    }
  } catch {
    // storage unavailable: invite simply will not persist across login
  }
  return null;
}

export function clearPendingInviteStorage() {
  try {
    localStorage.removeItem(PENDING_INVITE_KEY);
  } catch {
    // ignore
  }
}
