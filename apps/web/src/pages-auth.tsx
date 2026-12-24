import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { PasswordLinkView, RecoveryCodes, TwoFactorSetup } from '@school/shared';
import { renderSVG } from 'uqr';
import { api, toRequestError } from './api.ts';
import { ActionForm, Alert, Field, Loading, Logo } from './ui.tsx';
import { messageFor } from './messages.ts';

const Gate = ({ title, children }: { title: string; children: ReactNode }) => (
  <main className="grid min-h-dvh place-items-center bg-brand-deep px-4 py-10">
    <title>{`${title} · School Management`}</title>
    <div className="w-full max-w-md">
      <div className="mb-6 flex justify-center"><Logo /></div>
      <div className="space-y-5 rounded-2xl bg-white p-6 sm:p-8">
        <h1 className="text-2xl">{title}</h1>
        {children}
      </div>
    </div>
  </main>
);

export const Login = ({ onDone }: { onDone: () => Promise<void> }) => (
  <Gate title="Sign in">
    <ActionForm submit="Sign in" onSend={async (v) => { await api('/auth/login', 'POST', v); await onDone(); }}>
      <Field label="Email"><input name="email" type="email" className="field" autoComplete="username" required /></Field>
      <Field label="Password"><input name="password" type="password" className="field" autoComplete="current-password" required /></Field>
    </ActionForm>
    <Link to="/forgot-password" className="link inline-block py-2">Forgot your password?</Link>
  </Gate>
);

export const VerifyCode = ({ onDone }: { onDone: () => Promise<void> }) => (
  <Gate title="Enter your code">
    <p>Open your authenticator app and type the six digits. A recovery code also works.</p>
    <ActionForm submit="Continue" onSend={async (v) => { await api('/auth/2fa/verify', 'POST', v); await onDone(); }}>
      <Field label="Code"><input name="code" className="field" autoComplete="one-time-code" required minLength={6} /></Field>
    </ActionForm>
  </Gate>
);

let setupRequest: Promise<TwoFactorSetup> | undefined;
export function SetUpTwoFactor({ onDone }: { onDone: () => Promise<void> }) {
  const [setup, setSetup] = useState<TwoFactorSetup>();
  const [error, setError] = useState('');
  const [codes, setCodes] = useState<string[]>();
  useEffect(() => {
    // Asked once: a second request would replace the secret already on screen.
    setupRequest ??= api<TwoFactorSetup>('/auth/2fa/setup', 'POST');
    setupRequest.then(setSetup).catch((err: unknown) => { setupRequest = undefined; setError(messageFor(toRequestError(err))); });
  }, []);
  if (codes) {
    return (
      <Gate title="Keep these recovery codes">
        <p>Each one signs you in once if you lose your phone. Print them or write them down. They are not shown again.</p>
        <ul className="grid grid-cols-2 gap-2 rounded-lg bg-slate-100 p-4 font-mono">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
        <button className="btn w-full" onClick={() => void onDone()}>I have saved them</button>
      </Gate>
    );
  }
  return (
    <Gate title="Protect your account">
      <p>Your account can see or change sensitive records, so it needs a code from your phone as well as a password. Scan this with an authenticator app such as Google Authenticator.</p>
      {error && <Alert>{error}</Alert>}
      {setup ? (
        <>
          <img alt="QR code for your authenticator app" className="mx-auto size-48" src={`data:image/svg+xml;utf8,${encodeURIComponent(renderSVG(setup.uri))}`} />
          <p className="text-sm">Can't scan it? Type this key: <span className="font-mono break-all">{setup.secret}</span></p>
          <ActionForm submit="Turn on" onSend={async (v) => setCodes((await api<RecoveryCodes>('/auth/2fa/enable', 'POST', v)).codes)}>
            <Field label="Six-digit code"><input name="code" className="field" inputMode="numeric" autoComplete="one-time-code" required minLength={6} /></Field>
          </ActionForm>
        </>
      ) : !error && <Loading />}
    </Gate>
  );
}

export const ForgotPassword = () => (
  <Gate title="Reset your password">
    <ActionForm submit="Send the link" done="If that address has an account, a link is on its way. It works for one hour." onSend={(v) => api('/auth/forgot', 'POST', v)}>
      <Field label="Email"><input name="email" type="email" className="field" autoComplete="username" required /></Field>
    </ActionForm>
    <Link to="/" className="link">Back to sign in</Link>
  </Gate>
);

export function SetPassword() {
  const [token] = useState(() => location.hash.slice(1));
  const [view, setView] = useState<PasswordLinkView>();
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  useEffect(() => {
    api<PasswordLinkView>('/auth/link', 'POST', { token }).then(setView).catch(() => setError('This link has expired or was already used. Ask for a new one.'));
  }, [token]);
  return (
    <Gate title="Choose your password">
      {error && <Alert>{error}</Alert>}
      {done ? (
        <><Alert good>Your password is set.</Alert><Link to="/" className="btn w-full">Sign in</Link></>
      ) : view && (
        <>
          <p>Hello {view.name}. Use at least 12 characters. Three or four unrelated words work well.</p>
          <ActionForm submit="Save password" onSend={async (v) => { await api('/auth/password', 'POST', { token, password: v.password }); setDone(true); }}>
            <input type="hidden" autoComplete="username" value={view.email} readOnly />
            <Field label="New password"><input name="password" type="password" className="field" autoComplete="new-password" minLength={12} required /></Field>
          </ActionForm>
        </>
      )}
    </Gate>
  );
}
