import React, { useCallback, useEffect, useState } from 'react';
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
  openSystemSettingsForPermission,
  requestPermissionStep,
  type PermissionId,
  type PermissionState,
} from '../lib/permissions';

interface PermissionsHubSectionProps {
  onSubscribeWebPush?: () => Promise<boolean>;
  onOpenWizard?: () => void;
}

export const PermissionsHubSection: React.FC<PermissionsHubSectionProps> = ({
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
    background_service: 'prompt',
    background_app_refresh: 'prompt',
  });
  const [helpBanner, setHelpBanner] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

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
    void refresh();
  }, [refresh]);

  const handleFix = async (id: PermissionId) => {
    setHelpBanner(null);
    const current = statuses[id];
    const def = defs.find((d) => d.id === id);

    if (current === 'denied' || def?.requiresSystemSettingsScreen) {
      const res = await openSystemSettingsForPermission(id);
      if (!res.openedNative) {
        setHelpBanner(res.instructions);
      } else {
        setHelpBanner('Opened system settings — toggle it on, then tap Refresh.');
      }
      return;
    }

    const req = await requestPermissionStep(id, { onSubscribeWebPush });
    await refresh();
    if (req.webHelp) {
      setHelpBanner(req.webHelp);
    } else if (req.settingsOpened) {
      setHelpBanner('Opened system settings — toggle it on, then tap Refresh.');
    }
  };

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-display text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
          <SlidersHorizontal className="w-3.5 h-3.5 text-orange-500" />
          <span>Permissions Hub ({platform.toUpperCase()})</span>
        </h3>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={checking}
            className="min-h-[30px] px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${checking ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          {onOpenWizard && (
            <button
              type="button"
              onClick={onOpenWizard}
              className="min-h-[30px] px-2.5 rounded-lg bg-orange-500/15 border border-orange-500/40 text-[11px] font-semibold text-orange-700 dark:text-orange-300 hover:bg-orange-500/25 cursor-pointer"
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
          return (
            <div key={def.id} className="p-3.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  {ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  ) : (
                    <ShieldAlert
                      className={`w-3.5 h-3.5 shrink-0 ${
                        denied ? 'text-red-500' : 'text-amber-500'
                      }`}
                    />
                  )}
                  <p className="text-sm font-semibold truncate">{def.title}</p>
                </div>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 leading-snug">
                  {def.reason}
                </p>
              </div>

              <button
                type="button"
                onClick={() => void handleFix(def.id)}
                className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1 shrink-0 cursor-pointer ${
                  ok
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-orange-500 text-zinc-950 hover:bg-orange-400'
                }`}
              >
                {ok ? (
                  <span>Granted</span>
                ) : (
                  <>
                    {(denied || (def.requiresSystemSettingsScreen && isNativeCapacitor())) && (
                      <ExternalLink className="w-3 h-3" />
                    )}
                    <span>Fix</span>
                  </>
                )}
              </button>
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
