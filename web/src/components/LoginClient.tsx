'use client';

import { useState } from 'react';
import { ArrowRight, Lock, Server, ShieldCheck, AlertCircle } from 'lucide-react';

interface LoginClientProps {
  oauthConfigured: boolean;
  localUnlockAvailable: boolean;
  defaultGuildId: string | null;
  initialError: string | null;
}

const ERROR_TEXT: Record<string, string> = {
  oauth_not_configured: 'Discord OAuth2 client secret is not configured yet.',
  invalid_oauth_state: 'Session check expired. Please try signing in again.',
  oauth_token_failed: 'Could not complete sign-in with Discord.',
  forbidden_guild_admin: 'Your Discord account does not have Administrator / Manage Server permission in the target guild.',
  no_manageable_server: 'No server found where you hold Administrator permission.',
};

export default function LoginClient({
  oauthConfigured,
  localUnlockAvailable,
  defaultGuildId,
  initialError,
}: LoginClientProps) {
  const [guildId, setGuildId] = useState(defaultGuildId ?? '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(
    initialError ? ERROR_TEXT[initialError] || initialError : null,
  );

  async function handleLocalLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/local-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guildId: guildId.trim() }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setError(json.error || 'Could not unlock console');
        setLoading(false);
        return;
      }
      window.location.href = '/';
    } catch {
      setError('Network error while connecting to dashboard server.');
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#090a0d] px-4 py-12">
      <div className="w-full max-w-md space-y-6">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/10 bg-[#14171f]">
            <ShieldCheck className="h-5 w-5 text-zinc-200" strokeWidth={1.75} />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-zinc-100">
              SANU Control Console
            </h1>
            <p className="text-xs text-zinc-400">
              Server configuration, live Discord panels, and permanent Neon media
            </p>
          </div>
        </div>

        <div className="card-obsidian p-6 space-y-5">
          {error && (
            <div className="flex items-start gap-2.5 rounded-lg border border-rose-500/25 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
          )}

          {oauthConfigured ? (
            <div className="space-y-3">
              <p className="text-sm text-zinc-300">
                Sign in with your Discord administrator account to manage server channels, products,
                media assets, and music controls.
              </p>
              <a href="/api/auth/discord" className="btn-primary w-full py-2.5">
                <Lock className="h-4 w-4" />
                <span>Continue with Discord</span>
                <ArrowRight className="h-4 w-4" />
              </a>
            </div>
          ) : localUnlockAvailable ? (
            <form onSubmit={handleLocalLogin} className="space-y-4">
              <div className="rounded-lg border border-white/8 bg-[#0e1015] px-3.5 py-2.5 text-xs text-zinc-400">
                Local host workspace session detected. Access is restricted strictly to{' '}
                <code className="font-mono text-zinc-200">127.0.0.1</code> /{' '}
                <code className="font-mono text-zinc-200">localhost</code>. Add{' '}
                <code className="font-mono text-zinc-200">DISCORD_CLIENT_SECRET</code> in{' '}
                <code className="font-mono text-zinc-200">.env</code> when hosting remotely.
              </div>

              <div className="space-y-1.5">
                <label className="flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                  <Server className="h-3.5 w-3.5 text-zinc-400" />
                  <span>Target Discord Server ID</span>
                </label>
                <input
                  type="text"
                  className="input-obsidian font-mono text-xs"
                  placeholder="1413825293007917087"
                  value={guildId}
                  onChange={(e) => setGuildId(e.target.value)}
                  required
                />
              </div>

              <button type="submit" disabled={loading} className="btn-primary w-full py-2.5">
                <Lock className="h-4 w-4" />
                <span>{loading ? 'Unlocking console...' : 'Unlock Local Admin Console'}</span>
              </button>
            </form>
          ) : (
            <p className="text-sm text-rose-300">
              Authentication is not configured for production. Set{' '}
              <code className="font-mono">DISCORD_CLIENT_SECRET</code> in environment variables.
            </p>
          )}
        </div>

        <p className="text-center text-xs text-zinc-500">
          Connected to Neon PostgreSQL &amp; SANU Bot Bridge
        </p>
      </div>
    </div>
  );
}
