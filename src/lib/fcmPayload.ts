export const FCM_RESERVED_DATA_KEYS = new Set([
  'from',
  'message_type',
  'notification',
  'collapse_key',
]);

/**
 * Strips reserved FCM keys (`from`, `message_type`, `notification`,
 * `collapse_key`, `google.*`, `gcm.*`), automatically migrating `from`
 * to `fromId` when `fromId` is absent.
 */
export function sanitizeFcmDataPayload(
  raw: Record<string, string | undefined | null>
): Record<string, string> {
  const clean: Record<string, string> = {};
  if (typeof raw.from === 'string' && raw.from && !raw.fromId) {
    clean.fromId = raw.from;
  }
  for (const [key, val] of Object.entries(raw)) {
    const lower = key.toLowerCase();
    if (
      FCM_RESERVED_DATA_KEYS.has(lower) ||
      lower.startsWith('google.') ||
      lower.startsWith('gcm.')
    ) {
      continue;
    }
    if (val !== undefined && val !== null) {
      clean[key] = String(val);
    }
  }
  return clean;
}

export function buildFcmV1DataMessage(
  deviceToken: string,
  dataPayload: Record<string, string | undefined | null>,
  ttlSeconds = 60,
  collapseKey?: string
) {
  const cleanData = sanitizeFcmDataPayload(dataPayload);
  return {
    message: {
      token: deviceToken,
      data: cleanData,
      android: {
        priority: 'HIGH' as const,
        ttl: `${ttlSeconds}s`,
        direct_boot_ok: true,
        ...(collapseKey ? { collapse_key: collapseKey } : {}),
      },
      apns: {
        headers: {
          'apns-priority': '10',
          'apns-push-type': 'background',
        },
        payload: {
          aps: {
            'content-available': 1,
          },
        },
      },
    },
  };
}
