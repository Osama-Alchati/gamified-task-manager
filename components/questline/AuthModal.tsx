'use client';

import { signIn, signOut } from 'next-auth/react';
import { useState } from 'react';
import type { AuthSessionInfo } from '@/lib/questline/types';

interface Props {
  open: boolean;
  session: AuthSessionInfo | undefined;
  onClose: () => void;
}

export default function AuthModal({ open, session, onClose }: Props) {
  const [busy, setBusy] = useState<string | null>(null);

  if (!open) return null;

  const authenticated = Boolean(session?.authenticated && session.user);
  const providers = session?.providers ?? { github: false, google: false };
  const hasAnyProvider = providers.github || providers.google;

  const handleSignIn = async (provider: 'github' | 'google') => {
    setBusy(provider);
    try {
      await signIn(provider, { redirectTo: window.location.pathname });
    } finally {
      setBusy(null);
    }
  };

  const handleSignOut = async () => {
    setBusy('signout');
    try {
      await signOut({ redirectTo: window.location.pathname });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className="ql-modal-bg"
      role="dialog"
      aria-modal="true"
      aria-label="Account and Sync"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ql-modal ql-auth-modal">
        <div className="ql-modal-head">
          <h2>{authenticated ? 'Account & Cloud Sync' : 'Sign in or Play as Guest'}</h2>
          <button type="button" className="x" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </div>

        {authenticated && session?.user ? (
          <div className="ql-modal-sec">
            <div className="ql-auth-profile">
              <div className="ql-auth-avatar" aria-hidden="true">
                {session.user.name.slice(0, 1).toUpperCase()}
              </div>
              <div className="ql-auth-meta">
                <strong>{session.user.name}</strong>
                <span>{session.user.email}</span>
              </div>
            </div>
            <p className="ql-auth-note">
              ☁️ Signed in — your worlds, tasks, XP, and streaks sync automatically to PostgreSQL.
            </p>
            <div className="ql-auth-actions">
              <button
                type="button"
                className="ql-danger"
                disabled={busy !== null}
                onClick={() => void handleSignOut()}
              >
                {busy === 'signout' ? 'Signing out...' : 'Sign out'}
              </button>
            </div>
          </div>
        ) : (
          <div className="ql-modal-sec">
            <p className="ql-auth-note">
              {session?.mode === 'demo'
                ? '🧪 Running in local demo mode. Set AUTH_SECRET and OAuth credentials in .env to enable multi-user accounts.'
                : '💾 Playing in Guest Mode — your worlds and XP are saved locally on this device. Sign in to sync across devices.'}
            </p>

            <div className="ql-auth-providers">
              <button
                type="button"
                className="ql-auth-btn"
                disabled={!providers.github || busy !== null}
                onClick={() => void handleSignIn('github')}
              >
                {busy === 'github'
                  ? 'Redirecting to GitHub...'
                  : providers.github
                    ? 'Continue with GitHub'
                    : 'GitHub OAuth (not configured yet)'}
              </button>

              <button
                type="button"
                className="ql-auth-btn"
                disabled={!providers.google || busy !== null}
                onClick={() => void handleSignIn('google')}
              >
                {busy === 'google'
                  ? 'Redirecting to Google...'
                  : providers.google
                    ? 'Continue with Google'
                    : 'Google OAuth (not configured yet)'}
              </button>
            </div>

            {!hasAnyProvider && (
              <p className="ql-auth-hint">
                Add <code>AUTH_GITHUB_ID</code> / <code>AUTH_GITHUB_SECRET</code> or{' '}
                <code>AUTH_GOOGLE_ID</code> / <code>AUTH_GOOGLE_SECRET</code> to your private{' '}
                <code>.env</code> to activate OAuth sign-in.
              </p>
            )}
          </div>
        )}

        <div className="ql-modal-foot">
          <button type="button" onClick={onClose}>
            {authenticated ? 'Done' : 'Continue as Guest'}
          </button>
        </div>
      </div>
    </div>
  );
}
