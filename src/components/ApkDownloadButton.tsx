import React from 'react';
import { Download } from 'lucide-react';
import { isNativeCapacitor } from '../lib/nativeBridge';
import { APK_DOWNLOAD_URL } from '../lib/appVersion';

/** Separate Android APK download — web/PWA visitors only, never inside the APK. */
export const ApkDownloadButton: React.FC = () => {
  if (isNativeCapacitor()) return null;
  return (
    <a
      href={APK_DOWNLOAD_URL}
      target="_blank"
      rel="noreferrer"
      aria-label="Download Android APK"
      title="Download Android APK"
      className="min-h-[38px] min-w-[38px] sm:min-h-[42px] flex items-center justify-center gap-1.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-100/80 dark:bg-zinc-900 px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-800 active:scale-[0.95] transition-all whitespace-nowrap shrink-0 cursor-pointer"
    >
      <Download className="w-3.5 h-3.5 text-orange-500 shrink-0" />
      <span className="sm:hidden">APK</span>
      <span className="hidden sm:inline">Download Android APK</span>
    </a>
  );
};
