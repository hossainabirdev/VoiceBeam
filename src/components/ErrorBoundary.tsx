import React from 'react';

interface State {
  hasError: boolean;
}

/** Last-resort crash screen: a render bug must never leave a blank app. */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: unknown) {
    // Visible in console/logcat for diagnosis; never swallowed silently.
    console.error('[VoiceBeam] render crash:', error);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-zinc-50 px-6 text-center dark:bg-zinc-950">
        <div className="text-2xl font-extrabold text-zinc-900 dark:text-zinc-50">VoiceBeam</div>
        <p className="max-w-xs text-sm text-zinc-600 dark:text-zinc-400">
          Something went wrong on this screen. Your account and voice inbox are safe — reload to
          continue.
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="rounded-full bg-orange-500 px-6 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-orange-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500"
        >
          Reload VoiceBeam
        </button>
      </div>
    );
  }
}
