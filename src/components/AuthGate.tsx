import type { Session } from '@supabase/supabase-js';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { supabase } from '../lib/supabase';
import { Logo } from './common';

type Mode = 'login' | 'signup' | 'forgot' | 'reset';

const TITLE = { login: 'Sign in', signup: 'Create your account', forgot: 'Reset your password', reset: 'Choose a new password' };
const ACTION = { login: 'Sign in', signup: 'Sign up', forgot: 'Send reset link', reset: 'Save password' };
const MIN_PASSWORD = 8;

/** Everything inside is shown only to a signed-in user. */
export function AuthGate({ children }: { children: (email: string) => ReactNode }) {
  const [session, setSession] = useState<Session | null | undefined>(supabase ? undefined : null);
  const [mode, setMode] = useState<Mode>('login');

  useEffect(() => {
    if (!supabase) return;
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      setSession(next);
      if (event === 'PASSWORD_RECOVERY') setMode('reset');
      if (event === 'SIGNED_OUT') setMode('login');
    });
    return () => data.subscription.unsubscribe();
  }, []);

  if (session === undefined) return <div className="p-6"><div className="skeleton h-10 w-48" /></div>;
  // Keyed by account, so nothing held in memory survives a change of user.
  if (session && mode !== 'reset') return <div key={session.user.id} className="contents">{children(session.user.email ?? '')}</div>;
  return <AuthForm mode={mode} onMode={setMode} />;
}

function AuthForm({ mode, onMode }: { mode: Mode; onMode: (mode: Mode) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const go = (next: Mode) => {
    setError('');
    setNotice('');
    setPassword('');
    onMode(next);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setError('');
    setNotice('');
    const redirectTo = window.location.origin;
    const { data, error: failure } =
      mode === 'login' ? await supabase.auth.signInWithPassword({ email, password })
      : mode === 'signup' ? await supabase.auth.signUp({ email, password, options: { emailRedirectTo: redirectTo } })
      : mode === 'forgot' ? await supabase.auth.resetPasswordForEmail(email, { redirectTo })
      : await supabase.auth.updateUser({ password });
    setBusy(false);
    if (failure) return setError(failure.message);
    // Worded so as not to reveal whether an address has an account.
    if (mode === 'forgot') setNotice('If that address has an account, a reset link is on its way. Open it in this browser.');
    if (mode === 'signup' && data && 'session' in data && !data.session) setNotice('Check your email to confirm your address, then sign in.');
    if (mode === 'reset') go('login');
  };

  const field = 'mt-1 h-10 w-full rounded-lg border border-line bg-paper px-3 text-sm';
  const link = 'font-medium text-accent hover:underline';
  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas p-4">
      <div className="w-full max-w-sm rounded-2xl border border-line bg-paper p-6 shadow-lift">
        <Logo />
        <h1 className="mt-5 text-lg font-semibold tracking-tight">{TITLE[mode]}</h1>
        {!supabase ? (
          <p role="alert" className="mt-3 text-[13px] leading-5 text-muted">
            Sign-in is not set up yet. Copy <code>.env.example</code> to <code>.env</code>, add your Supabase project URL and publishable key, then restart the app.
          </p>
        ) : (
          <form onSubmit={(e) => void submit(e)} className="mt-4 space-y-3 text-[13px]">
            {mode !== 'reset' && (
              <label className="block font-medium">
                Email
                <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={field} />
              </label>
            )}
            {mode !== 'forgot' && (
              <label className="block font-medium">
                {mode === 'reset' ? 'New password' : 'Password'}
                <input type="password" required minLength={mode === 'login' ? undefined : MIN_PASSWORD}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={password}
                  onChange={(e) => setPassword(e.target.value)} className={field} />
              </label>
            )}
            {error && <p role="alert" className="text-xs text-red-800">{error}</p>}
            {notice && <p role="status" className="text-xs text-muted">{notice}</p>}
            <button type="submit" disabled={busy} className="press h-10 w-full rounded-xl bg-accent text-sm font-medium text-white shadow-soft hover:bg-accent-strong">
              {busy ? 'Please wait…' : ACTION[mode]}
            </button>
          </form>
        )}
        {supabase && (
          <div className="mt-4 flex justify-between text-xs">
            {mode === 'login' ? (
              <>
                <button type="button" className={link} onClick={() => go('signup')}>Create account</button>
                <button type="button" className={link} onClick={() => go('forgot')}>Forgot password?</button>
              </>
            ) : mode === 'reset' ? (
              <button type="button" className={link} onClick={() => void supabase!.auth.signOut()}>Cancel</button>
            ) : (
              <button type="button" className={link} onClick={() => go('login')}>Back to sign in</button>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
