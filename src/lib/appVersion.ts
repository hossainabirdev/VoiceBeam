import { apiFetch } from './api';
import { VoiceBeamNative, isNativeCapacitor } from './nativeBridge';

// In-app APK update check helpers.
//
// The web UI loads live inside the APK, so the bundle cannot know the
// installed APK version — the native plugin reports it (getAppVersion).
// APKs older than the first build with getAppVersion report "unknown";
// those are at most BASELINE_UNKNOWN_VERSION, so they only get the banner
// when the latest release is newer than that baseline (never nag a user
// who may already be on the baseline build).

export const APK_DOWNLOAD_URL =
  'https://github.com/hossainabirdev/VoiceBeam/releases/latest/download/VoiceBeam.apk';

/** Last APK version without native getAppVersion (v0.1.8). */
export const BASELINE_UNKNOWN_VERSION = '0.1.8';

export const DISMISSED_UPDATE_KEY = 'voicebeam_dismissed_update_version';

/** Latest published APK version from the worker; null on any failure. */
export async function fetchLatestVersion(): Promise<string | null> {
  try {
    const res = await apiFetch('/api/version');
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    return typeof data?.latestVersion === 'string' ? data.latestVersion : null;
  } catch {
    return null;
  }
}

/** Installed APK version; null on web or APKs without getAppVersion. */
export async function getInstalledVersion(): Promise<string | null> {
  if (!isNativeCapacitor()) return null;
  try {
    const r = await VoiceBeamNative.getAppVersion();
    return r?.version ?? null;
  } catch {
    return null;
  }
}

/** Parse "v0.1.8" / "0.1.8" into [0,1,8]; null when unparsable. */
export function parseVersion(raw: string | null | undefined): number[] | null {
  if (!raw) return null;
  const m = String(raw).trim().match(/^v?(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** -1 / 0 / 1 like a comparator; unparsable counts as oldest. */
export function compareVersions(a: string | null | undefined, b: string | null | undefined): number {
  const pa = parseVersion(a) ?? [0, 0, 0];
  const pb = parseVersion(b) ?? [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

export function shouldShowUpdate(
  installed: string | null,
  latest: string | null | undefined,
  dismissedVersion: string | null
): boolean {
  if (!parseVersion(latest)) return false;
  if (dismissedVersion && compareVersions(dismissedVersion, latest) >= 0) return false;
  if (installed && parseVersion(installed)) {
    return compareVersions(latest, installed) > 0;
  }
  // Unknown installed version = APK without getAppVersion (<= baseline).
  return compareVersions(latest, BASELINE_UNKNOWN_VERSION) > 0;
}
