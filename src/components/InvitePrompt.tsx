import { Hash, Share2 } from 'lucide-react';
import type { PendingInvite } from '../lib/urlParams';

export interface InvitePreview {
  userId: string;
  displayName: string;
  relationStatus: string;
}

export interface InvitePromptProps {
  pendingInvite: PendingInvite | null;
  sessionLoaded: boolean;
  invitePreview: InvitePreview | null;
  invitePromptError: string | null;
  inviteBusy: boolean;
  dismissPendingInvite: () => void;
  acceptPendingInvite: () => Promise<void>;
}

export function InvitePrompt(props: InvitePromptProps) {
  const { pendingInvite, sessionLoaded, invitePreview, invitePromptError, inviteBusy, dismissPendingInvite, acceptPendingInvite } = props;
  return (
    <>
      {/* Invite link prompt (friend / channel) */}
      {pendingInvite &&
      sessionLoaded &&
      (pendingInvite.kind === 'channel' ||
        invitePreview ||
        invitePromptError) && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 dark:bg-black/75 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-2xl text-zinc-950 dark:text-zinc-100 p-5 space-y-4 pb-safe">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-orange-500/15 border border-orange-500/30 flex items-center justify-center shrink-0">
                {pendingInvite.kind === 'channel' ? (
                  <Hash className="w-5 h-5 text-orange-500" />
                ) : (
                  <Share2 className="w-5 h-5 text-orange-500" />
                )}
              </div>
              <div className="min-w-0">
                <h2 className="font-display text-base font-bold truncate">
                  {pendingInvite.kind === 'channel'
                    ? `Join #${pendingInvite.code}?`
                    : invitePreview
                      ? `Add @${invitePreview.userId}?`
                      : 'Invite link'}
                </h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {pendingInvite.kind === 'channel'
                    ? 'You opened a channel invite link.'
                    : invitePreview
                      ? `${invitePreview.displayName} invited you to connect on VoiceBeam.`
                      : 'This invite could not be used.'}
                </p>
              </div>
            </div>
            {invitePromptError && (
              <p className="text-xs text-amber-700 dark:text-amber-300">{invitePromptError}</p>
            )}
            {invitePreview?.relationStatus === 'blocked' && (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                You blocked this user. Unblock them in Settings first.
              </p>
            )}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={dismissPendingInvite}
                className="min-h-[44px] rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-sm font-semibold text-zinc-700 dark:text-zinc-300 cursor-pointer"
              >
                Not now
              </button>
              <button
                type="button"
                disabled={
                  inviteBusy ||
                  Boolean(invitePromptError) ||
                  invitePreview?.relationStatus === 'blocked'
                }
                onClick={() => void acceptPendingInvite()}
                className="min-h-[44px] rounded-xl bg-orange-500 text-sm font-bold text-zinc-950 hover:bg-orange-400 cursor-pointer disabled:opacity-60"
              >
                {inviteBusy
                  ? 'Working...'
                  : pendingInvite.kind === 'channel'
                    ? 'Join Channel'
                    : invitePreview?.relationStatus === 'incoming_pending'
                      ? 'Accept Friend'
                      : 'Add Friend'}
              </button>
            </div>
          </div>
        </div>
        )}
    </>
  );
}
