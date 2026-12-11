import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import { getRuntimePlatform, isNativeCapacitor } from '../lib/nativeBridge';
import {
  checkAllPermissions,
  getPlatformPermissions,
  isPermissionConfirmed,
  isUnqueryablePermission,
  markPermissionConfirmed,
  openSystemSettingsForPermission,
  requestPermissionStep,
  type PermissionId,
  type PermissionState,
} from '../lib/permissions';

interface PermissionsHubSectionProps {
  open?: boolean;
  onSubscribeWebPush?: () => Promise<boolean>;
  onOpenWizard?: () => void;
}

export const PermissionsHubSection: React.FC<PermissionsHubSectionProps> = ({
  open = true,
  onSubscribeWebPush,
  onOpenWizard,
}) => {
  const platform = getRuntimePlatform();
  const defs = getPlatformPermissions(platform);

  const [statuses, setStatuses] = useState<Record<PermissionId, PermissionState>>({
    notifications: 'prompt',
    microphone: 'prompt',
    full_screen_intent: 'prompt',
    dnd_access: 'prompt',
    battery_optimization: 'prompt',
    autostart: 'prompt',
    background_app_refresh: 'prompt',
  });
  const [helpBanner, setHelpBanner] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [busyId, setBusyId] = useState<PermissionId | null>(null);
  const actionInFlightRef = useRef(false);

  const refresh = useCallback(async () => {
    setChecking(true);
    try {
      const next = await checkAllPermissions(platform);
      setStatuses(next);
    } finally {
      setChecking(false);
    }
  }, [platform]);

  useEffect(() => {
    if (!open) return;
    void refresh();

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void refresh();
      }
    };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [open, refresh]);

  const handleAction = async (id: PermissionId) => {
    if (actionInFlightRef.current) return;
    actionInFlightRef.current = true;
    setBusyId(id);
    setHelpBanner(null);

    try {
      const current = statuses[id];
      const def = defs.find((d) => d.id === id);

      if (current === 'denied' || (def?.requiresSystemSettingsScreen && isNativeCapacitor())) {
        const res = await openSystemSettingsForPermission(id);
        if (!res.openedNative) {
          setHelpBanner(res.instructions);
        } else {
          setHelpBanner('Opened system settings — update the toggle, then return to refresh.');
        }
        return;
      }

      const req = await requestPermissionStep(id, { onSubscribeWebPush });
      await refresh();
      if (req.webHelp) {
        setHelpBanner(req.webHelp);
      } else if (req.settingsOpened) {
        setHelpBanner('Opened system settings — update the toggle, then return to refresh.');
      }
    } finally {
      actionInFlightRef.current = false;
      setBusyId(null);
    }
  };

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
          <SlidersHorizontal className="w-3.5 h-3.5 text-orange-500 shrink-0" />
          <span>Permissions ({platform.toUpperCase()})</span>
        </h3>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={checking}
            className="min-h-[32px] px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 active:scale-[0.97] transition-all flex items-center gap-1 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3 h-3 ${checking ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          {onOpenWizard && (
            <button
              type="button"
              onClick={onOpenWizard}
              className="min-h-[32px] px-2.5 rounded-lg bg-orange-500/15 border border-orange-500/40 text-[11px] font-semibold text-orange-700 dark:text-orange-300 hover:bg-orange-500/25 active:scale-[0.97] transition-all cursor-pointer"
            >
              Run Wizard
            </button>
          )}
        </div>
      </div>

      <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 divide-y divide-zinc-200 dark:divide-zinc-800/80">
        {defs.map((def) => {
          const st = statuses[def.id];
          const ok = st === 'granted';
          const denied = st === 'denied';
          const isSystemScreen = Boolean(def.requiresSystemSettingsScreen && isNativeCapacitor());
          const statusLabel = ok
            ? isPermissionConfirmed(def.id)
              ? 'Enabled'
              : 'Granted'
            : denied
              ? 'Denied'
              : 'Not set';

          return (
            <div key={def.id} className="p-3 sm:p-3.5 flex items-center justify-between gap-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  {ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  ) : (
                    <ShieldAlert
                      className={`w-3.5 h-3.5 shrink-0 ${
                        denied ? 'text-red-500' : 'text-amber-500'
                      }`}
                    />
                  )}
                  <p className="text-sm font-semibold leading-tight">{def.title}</p>
                  <span
                    className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                      ok
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : denied
                          ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                          : 'bg-zinc-200/80 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300'
                    }`}
                  >
                    {statusLabel}
                  </span>
                </div>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 leading-snug">
                  {def.reason}
                </p>
              </div>

              {ok ? (
                def.id === 'autostart' ? null : (
                  <span className="min-h-[32px] px-2.5 rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-semibold inline-flex items-center shrink-0">
                    Granted
                  </span>
                )
              ) : (
                <div className="flex flex-col items-stretch gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={busyId === def.id}
                  onClick={() => void handleAction(def.id)}
                  className="min-h-[34px] px-3 rounded-xl bg-orange-500 hover:bg-orange-400 active:scale-[0.97] text-zinc-950 text-xs font-semibold flex items-center gap-1 shrink-0 transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  {(denied || isSystemScreen) && <ExternalLink className="w-3 h-3 shrink-0" />}
                  <span>
                    {busyId === def.id
                      ? 'Opening...'
                      : denied || isSystemScreen
                        ? 'Open Settings'
                        : 'Allow'}
                  </span>
                </button>
                {isUnqueryablePermission(def.id) && (
                  <button
                    type="button"
                    onClick={() => {
                      // Android/OEM cannot report autostart state; remember
                      // the user's confirmation instead of re-asking.
                      markPermissionConfirmed(def.id);
                      void refresh();
                    }}
                    className="min-h-[30px] px-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold active:scale-[0.97] transition-all cursor-pointer whitespace-nowrap"
                  >
                    I Enabled It
                  </button>
                )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {helpBanner && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-900 dark:text-amber-200">
          {helpBanner}
        </div>
      )}
    </section>
  );
};
