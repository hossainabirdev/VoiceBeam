import React, { useState } from 'react';
import { Eye, EyeOff, Lock, User } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AuthUser } from '../types';
import { VoiceBeamMark } from './AcousticVisuals';
import { PWAInstallButton } from './PWAInstallButton';

interface AuthScreenProps {
  onAuthenticated: (user: AuthUser) => void;
  defaultChannel: string;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  onAuthenticated,
  defaultChannel,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>('register');
  const [userId, setUserId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanId = userId
      .trim()
      .toUpperCase()
      .replace(/^@+/, '')
      .replace(/[^A-Z0-9_-]/g, '');

    if (cleanId.length < 3 || cleanId.length > 20) {
      setError('User ID must be 3–20 characters (letters, numbers, _ or -).');
      return;
    }

    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    setIsSubmitting(true);
    try {
      const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const payload =
        mode === 'register'
          ? {
              userId: cleanId,
              displayName: displayName.trim() || cleanId,
              password,
              channelCode: defaultChannel,
            }
          : {
              userId: cleanId,
              password,
            };

      const res = await apiFetch(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      const data = (await res.json()) as { user?: AuthUser; error?: string };
      if (!res.ok || !data.user) {
        setError(data.error || 'Authentication failed. Please try again.');
        setIsSubmitting(false);
        return;
      }

      onAuthenticated(data.user);
    } catch {
      setError('Could not reach server. Check your internet connection.');
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-dvh w-full flex flex-col bg-zinc-950 acoustic-grill text-zinc-100">
      <header className="h-14 border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur-md px-4 sm:px-6 flex items-center justify-between max-w-5xl w-full mx-auto">
        <div className="font-display text-lg font-extrabold tracking-tight text-zinc-100 flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <VoiceBeamMark className="w-7 h-7 shrink-0" />
          <span>VoiceBeam</span>
        </div>
        <PWAInstallButton />
      </header>

      <main className="flex-1 flex flex-col items-center justify-center px-4 py-8">
        <div className="w-full max-w-md rounded-3xl border border-zinc-800 bg-zinc-900/95 p-6 sm:p-8 shadow-2xl shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
          <div className="mb-6">
            <h1 className="font-display text-2xl font-bold text-zinc-100 text-balance">
              {mode === 'register' ? 'Claim your VoiceBeam ID' : 'Sign in to VoiceBeam'}
            </h1>
            <p className="mt-1.5 text-sm text-zinc-400 leading-relaxed">
              Your User ID identifies your device so anyone can speak directly out of your phone speaker.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-1 rounded-xl bg-zinc-950 p-1 border border-zinc-800 mb-5">
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                mode === 'register'
                  ? 'bg-zinc-800 text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Create Account
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                mode === 'login'
                  ? 'bg-zinc-800 text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Sign In
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Unique User ID
              </label>
              <div className="flex items-center rounded-xl border border-zinc-700 bg-zinc-950 focus-within:border-orange-500">
                <span className="pl-3.5 font-mono text-sm font-bold text-orange-400">@</span>
                <input
                  type="text"
                  required
                  value={userId}
                  onChange={(e) => setUserId(e.target.value.toUpperCase())}
                  maxLength={20}
                  autoComplete="username"
                  placeholder="USER_01"
                  className="w-full min-h-[44px] bg-transparent px-2 py-2.5 font-mono text-sm font-semibold text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
                />
              </div>
            </div>

            {mode === 'register' && (
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Display Name
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    maxLength={32}
                    placeholder="My Phone"
                    className="w-full min-h-[44px] rounded-xl border border-zinc-700 bg-zinc-950 pl-10 pr-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-orange-500 focus:outline-none"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  maxLength={128}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  placeholder="At least 6 characters"
                  className="w-full min-h-[44px] rounded-xl border border-zinc-700 bg-zinc-950 pl-10 pr-11 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-orange-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[38px] min-w-[38px] flex items-center justify-center text-zinc-400 hover:text-zinc-200 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {error && (
              <p role="alert" className="text-xs text-amber-400 bg-amber-950/50 border border-amber-500/30 rounded-xl px-3.5 py-2.5">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full min-h-[48px] rounded-xl bg-orange-500 py-3 text-sm font-bold text-zinc-950 hover:bg-orange-400 active:scale-[0.99] transition-all cursor-pointer disabled:opacity-60"
            >
              {isSubmitting
                ? 'Please wait...'
                : mode === 'register'
                  ? 'Create Account & Connect'
                  : 'Sign In & Connect'}
            </button>
          </form>
        </div>

        <p className="mt-5 text-xs text-zinc-500 text-center max-w-md">
          Direct @ID routing · Max speaker boost · Offline push wake-up
        </p>
      </main>
    </div>
  );
};
