import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Scale, ShieldCheck } from 'lucide-react';
import { api, ApiError, type Me } from '../lib/api';
import { go } from '../lib/router';
import { useAuth } from '../lib/auth';

export function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="auth-wrap">
      <a className="auth-back" href="#/">← Back to home</a>
      <div className="auth-card panel">
        <div className="auth-brand"><div className="brand-mark"><Scale size={22} /></div><div><div className="brand-name">casepilot<span>AI</span></div><div className="brand-sub">LEGAL INTEGRITY PLATFORM</div></div></div>
        {children}
        <p className="auth-foot"><ShieldCheck size={13} /> Authorised ACC personnel only. Activity on this system is logged.</p>
      </div>
    </div>
  );
}

const msg = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');

export function Login({ onDone }: { onDone: (m: Me) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [needTotp, setNeedTotp] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setErr('');
    try { onDone(await api.login(email, password, needTotp ? totp : undefined)); }
    catch (x) {
      if (x instanceof ApiError && x.code === 'MFA_REQUIRED') setNeedTotp(true);
      else { setErr(msg(x)); setPassword(''); setTotp(''); }
    } finally { setBusy(false); }
  }
  return (
    <Shell>
      <h2>Sign in</h2>
      <form onSubmit={submit} className="auth-form">
        <label>Work email<input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} disabled={needTotp} /></label>
        <label>Password<input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} disabled={needTotp} /></label>
        {needTotp && <label>6-digit verification code<input inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required autoFocus value={totp} onChange={(e) => setTotp(e.target.value.replace(/\D/g, ''))} /></label>}
        {err && <div className="auth-error" role="alert">{err}</div>}
        <button className="button button-primary full" disabled={busy}>{busy ? 'Signing in…' : needTotp ? 'Verify' : 'Sign in'}</button>
      </form>
    </Shell>
  );
}

export function ChangePassword({ onDone, onLogout }: { onDone: () => void; onLogout: () => void }) {
  const [cur, setCur] = useState(''); const [next, setNext] = useState(''); const [again, setAgain] = useState('');
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (next !== again) return setErr('The new passwords do not match.');
    setBusy(true); setErr('');
    try { await api.changePassword(cur, next); onDone(); } catch (x) { setErr(msg(x)); } finally { setBusy(false); }
  }
  return (
    <Shell>
      <h2>Choose a new password</h2>
      <p className="auth-note">For your security you must replace your temporary password. Use at least 12 characters; a passphrase works well.</p>
      <form onSubmit={submit} className="auth-form">
        <label>Current password<input type="password" autoComplete="current-password" required value={cur} onChange={(e) => setCur(e.target.value)} /></label>
        <label>New password<input type="password" autoComplete="new-password" minLength={12} required value={next} onChange={(e) => setNext(e.target.value)} /></label>
        <label>Repeat new password<input type="password" autoComplete="new-password" minLength={12} required value={again} onChange={(e) => setAgain(e.target.value)} /></label>
        {err && <div className="auth-error" role="alert">{err}</div>}
        <button className="button button-primary full" disabled={busy}>Update password</button>
        <button type="button" className="button button-outline full" onClick={onLogout}>Sign out</button>
      </form>
    </Shell>
  );
}

export function EnrollMfa({ onDone, onLogout }: { onDone: () => void; onLogout: () => void }) {
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [code, setCode] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { api.mfaSetup().then(setSetup).catch((x) => setErr(msg(x))); }, []);
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr('');
    try { await api.mfaConfirm(code); onDone(); } catch (x) { setErr(msg(x)); } finally { setBusy(false); }
  }
  return (
    <Shell>
      <h2>Set up two-factor authentication</h2>
      <p className="auth-note">Add this account to an authenticator app (Google Authenticator, Microsoft Authenticator, Authy…) using the key below, then enter the 6-digit code it shows.</p>
      {setup && (
        <div className="mfa-key">
          <small>Setup key</small>
          <code>{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
          <a href={setup.otpauthUri}>Open in authenticator app</a>
        </div>
      )}
      <form onSubmit={submit} className="auth-form">
        <label>6-digit code<input inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></label>
        {err && <div className="auth-error" role="alert">{err}</div>}
        <button className="button button-primary full" disabled={busy || !setup}>Confirm and continue</button>
        <button type="button" className="button button-outline full" onClick={onLogout}>Sign out</button>
      </form>
    </Shell>
  );
}

/** Gate for the workspace: walks a signed-in user through forced password change and MFA enrolment. */
export function WorkspaceGate({ children }: { children: (me: Me) => ReactNode }) {
  const { me, booting, accept, refresh, logout } = useAuth();
  useEffect(() => { if (!booting && !me) go('/signin'); }, [booting, me]);
  if (booting) return <Shell><p className="auth-note">Loading…</p></Shell>;
  if (!me) return null;
  if (me.passwordChangeRequired) return <ChangePassword onDone={() => void refresh()} onLogout={() => void logout()} />;
  if (me.mfaEnrollmentRequired) return <EnrollMfa onDone={() => void refresh()} onLogout={() => void logout()} />;
  void accept;
  return <>{children(me)}</>;
}

export function SignInPage() {
  const { me, booting, accept } = useAuth();
  useEffect(() => { if (!booting && me) go('/app'); }, [booting, me]);
  if (booting || me) return <Shell><p className="auth-note">Loading…</p></Shell>;
  return <Login onDone={(m) => { accept(m); go('/app'); }} />;
}
