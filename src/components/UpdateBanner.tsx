import { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';
import { isNativeCapacitor, openExternalUrl } from '../lib/nativeBridge';
import {
  APK_DOWNLOAD_URL,
  DISMISSED_UPDATE_KEY,
  fetchLatestVersion,
  getInstalledVersion,
  shouldShowUpdate,
} from '../lib/appVersion';

/**
 * Small in-app APK update banner. APK only — on web/PWA the header
 * already has a Download APK button and the web UI is always latest.
 * Checks the worker once per app open; dismiss remembers the version.
 * Hidden while voice is active so it never interrupts.
 */
export function UpdateBanner({ voiceBusy }: { voiceBusy: boolean }) {
  const [latest, setLatest] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(() => {
    try {
      return localStorage.getItem(DISMISSED_UPDATE_KEY);
    } catch {
      return null;
    }
  });
  const [installed, setInstalled] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    if (!isNativeCapacitor()) return;
    let cancelled = false;
    (async () => {
      try {
        const [latestVersion, nativeVersion] = await Promise.all([
          fetchLatestVersion(),
          getInstalledVersion(), // null on older APK without getAppVersion
        ]);
        if (cancelled) return;
        setLatest(latestVersion);
        setInstalled(nativeVersion);
      } finally {
        if (!cancelled) setChecked(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!checked || voiceBusy || !shouldShowUpdate(installed, latest, dismissed)) {
    return null;
  }

  return (
    <div
      className="shrink-0 mx-3 sm:mx-4 mt-3 rounded-2xl border border-orange-500/50 bg-orange-50 dark:bg-orange-500/15 px-3 sm:px-4 py-2.5 flex items-center justify-between gap-2.5"
      role="status"
    >
      <p className="text-xs sm:text-sm font-semibold text-orange-950 dark:text-orange-100 truncate">
        New version v{latest} available
      </p>
      <div className="flex items-center gap-1.5 shrink-0">
        <a
          href={APK_DOWNLOAD_URL}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => {
            if (isNativeCapacitor()) {
              e.preventDefault();
              void openExternalUrl(APK_DOWNLOAD_URL).then((opened) => {
                if (!opened) window.location.assign(APK_DOWNLOAD_URL);
              });
            }
          }}
          className="min-h-[32px] inline-flex items-center gap-1.5 rounded-xl bg-orange-500 px-3 text-xs font-bold text-white hover:bg-orange-600 active:scale-[0.97] transition-all"
        >
          <Download className="w-3.5 h-3.5" />
          Update
        </a>
        <button
          type="button"
          onClick={() => {
            setDismissed(latest);
            try {
              if (latest) localStorage.setItem(DISMISSED_UPDATE_KEY, latest);
            } catch {
              // storage unavailable — banner just hides for this session
            }
          }}
          aria-label="Dismiss update notice"
          className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-200 dark:hover:bg-zinc-800 active:scale-[0.95] transition-all cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
