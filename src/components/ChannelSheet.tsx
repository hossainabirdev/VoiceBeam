import React, { useEffect, useState } from 'react';
import { Check, Copy, LogOut, RefreshCw, X } from 'lucide-react';

interface ChannelSheetProps {
  open: boolean;
  userId: string;
  displayName: string;
  channelCode: string;
  onClose: () => void;
  onApply: (nextDisplayName: string, nextChannel: string) => void;
  onLogout: () => void;
}

function generateChannelCode(): string {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `VB-${num}`;
}

export const ChannelSheet: React.FC<ChannelSheetProps> = ({
  open,
  userId,
  displayName,
  channelCode,
  onClose,
  onApply,
  onLogout,
}) => {
  const [draftName, setDraftName] = useState(displayName);
  const [draftChannel, setDraftChannel] = useState(channelCode);
  const [copiedMode, setCopiedMode] = useState<'id' | 'channel' | null>(null);

  useEffect(() => {
    if (open) {
      setDraftName(displayName);
      setDraftChannel(channelCode);
    }
  }, [open, displayName, channelCode]);

  if (!open) return null;

  const cleanDraftChannel =
    draftChannel
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '')
      .slice(0, 24) || 'LOBBY-1';

  const personalDirectUrl = `${window.location.origin}/?to=${encodeURIComponent(userId)}`;
  const channelShareUrl = `${window.location.origin}/?channel=${encodeURIComponent(cleanDraftChannel)}`;

  const handleCopy = async (mode: 'id' | 'channel') => {
    try {
      await navigator.clipboard.writeText(mode === 'id' ? personalDirectUrl : channelShareUrl);
      setCopiedMode(mode);
      setTimeout(() => setCopiedMode(null), 1800);
    } catch {
      // ignore clipboard restriction
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onApply(
      draftName.trim().slice(0, 32) || userId,
      cleanDraftChannel
    );
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm sm:p-4">
      <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl">
        <div className="w-10 h-1.5 bg-zinc-700 rounded-full mx-auto mb-4 sm:hidden" />

        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-bold text-zinc-100">
              Account &amp; Channel
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Signed in as <span className="font-mono text-orange-400">@{userId}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close account settings"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Display Name
            </label>
            <input
              type="text"
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              maxLength={32}
              placeholder="e.g. Abir Hossain"
              className="w-full min-h-[44px] rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-orange-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Group Channel Code
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={draftChannel}
                onChange={(e) => setDraftChannel(e.target.value.toUpperCase())}
                maxLength={24}
                placeholder="LOBBY-1"
                className="flex-1 min-h-[44px] rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-2.5 font-mono text-sm font-semibold tracking-wider text-zinc-100 placeholder:text-zinc-500 focus:border-orange-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setDraftChannel(generateChannelCode())}
                title="Generate random group channel"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-zinc-700 bg-zinc-800 text-zinc-200 hover:bg-zinc-700 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-xs font-medium text-zinc-200 block">
                  Your Direct Voice Link
                </span>
                <span className="font-mono text-[11px] text-zinc-400 truncate block">
                  /?to={userId}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void handleCopy('id')}
                className="min-h-[36px] flex items-center gap-1.5 rounded-lg bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {copiedMode === 'id' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-orange-400" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy ID Link</span>
                  </>
                )}
              </button>
            </div>

            <div className="border-t border-zinc-800/80 pt-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-xs font-medium text-zinc-200 block">
                  Channel Invite Link
                </span>
                <span className="font-mono text-[11px] text-zinc-400 truncate block">
                  /?channel={cleanDraftChannel}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void handleCopy('channel')}
                className="min-h-[36px] flex items-center gap-1.5 rounded-lg bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {copiedMode === 'channel' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-orange-400" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Room</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => {
                onLogout();
                onClose();
              }}
              className="min-h-[44px] flex items-center justify-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-2.5 text-xs font-semibold text-zinc-300 hover:bg-zinc-800 transition-colors cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
            <button
              type="submit"
              className="flex-1 min-h-[44px] rounded-xl bg-orange-500 py-2.5 text-sm font-semibold text-zinc-950 hover:bg-orange-400 transition-colors cursor-pointer"
            >
              Save Changes
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
