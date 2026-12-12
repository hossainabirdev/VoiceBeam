import { useState } from 'react';
import { CheckCircle2, Download, RefreshCw } from 'lucide-react';
import { isNativeCapacitor, openExternalUrl } from '../lib/nativeBridge';
import {
  APK_DOWNLOAD_URL,
  fetchLatestVersion,
  getInstalledVersion,
  shouldShowUpdate,
} from '../lib/appVersion';

type CheckState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'uptodate'; latest: string }
  | { kind: 'update'; latest: string }
  | { kind: 'error' };

/** Settings "Check for update" button — manual check, ignores dismiss. */
export function CheckForUpdate() {
  const [state, setState] = useState<CheckState>({ kind: 'idle' });

  const check = async () => {
    setState({ kind: 'checking' });
    const [latest, installed] = await Promise.all([
      fetchLatestVersion(),
      getInstalledVersion(),
    ]);
    if (!latest) {
      setState({ kind: 'error' });
      return;
    }
    setState(
      shouldShowUpdate(installed, latest, null)
        ? { kind: 'update', latest }
        : { kind: 'uptodate', latest }
    );
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => void check()}
        disabled={state.kind === 'checking'}
        className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 text-xs font-bold text-zinc-800 dark:text-zinc-200 active:scale-[0.97] transition-all cursor-pointer disabled:opacity-60"
      >
        <RefreshCw className={`w-3.5 h-3.5 ${state.kind === 'checking' ? 'animate-spin' : ''}`} />
        Check for update
      </button>
      {state.kind === 'uptodate' && (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="w-3.5 h-3.5" />
          You are up to date (v{state.latest})
        </span>
      )}
      {state.kind === 'update' && (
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
          className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl bg-orange-500 px-3 text-xs font-bold text-white hover:bg-orange-600 active:scale-[0.97] transition-all"
        >
          <Download className="w-3.5 h-3.5" />
          Update to v{state.latest}
        </a>
      )}
      {state.kind === 'error' && (
        <span className="text-xs font-semibold text-red-600 dark:text-red-400">
          Could not check — try again
        </span>
      )}
    </div>
  );
}
