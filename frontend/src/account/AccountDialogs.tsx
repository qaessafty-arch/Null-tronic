import { useEffect, useState, type FormEvent } from 'react';
import { Dialog, Field } from '../components/Dialog';
import { log, store } from '../state/store';
import { api, ApiError, hasPermission, refreshAccount, ROLE_LABEL, setUser, useAccount, type AccountUser, type Role } from './api';

type Mode = 'signin' | 'register' | 'forgot' | 'reset' | 'settings';

/** Read and clear a one-time link (#verify=… or #reset=…) from the address bar. */
export function takeLinkToken(): { kind: 'verify' | 'reset'; token: string } | null {
  const m = location.hash.match(/^#(verify|reset)=(.+)$/);
  if (!m) return null;
  history.replaceState(null, '', location.pathname + location.search);
  return { kind: m[1] as 'verify' | 'reset', token: decodeURIComponent(m[2]) };
}

let pendingReset: string | null = null;
/** Open the account dialog to choose a new password with a token from an e-mailed link. */
export function openReset(token: string) {
  pendingReset = token;
  store.set({ dialog: 'account' });
}

const errText = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message);

function Status({ msg }: { msg: { ok: boolean; text: string } | null }) {
  if (!msg) return null;
  return (
    <div className={`finding ${msg.ok ? 'st-valid' : 'st-error'}`} role={msg.ok ? 'status' : 'alert'}>
      <span>{msg.text}</span>
    </div>
  );
}

export function AccountDialog() {
  const { server, user } = useAccount();
  const [mode, setMode] = useState<Mode>(() => (pendingReset ? 'reset' : user ? 'settings' : 'signin'));
  const [resetToken] = useState(() => {
    const t = pendingReset;
    pendingReset = null;
    return t;
  });
  const [emailAddr, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (server === 'unknown') void refreshAccount();
  }, [server]);
  useEffect(() => {
    if (user && (mode === 'signin' || mode === 'register')) setMode('settings');
  }, [user, mode]);

  const run = async (f: () => Promise<string | void>) => {
    setBusy(true);
    setMsg(null);
    try {
      const ok = await f();
      if (ok) setMsg({ ok: true, text: ok });
    } catch (e) {
      setMsg({ ok: false, text: errText(e) });
    } finally {
      setBusy(false);
    }
  };
  const go = (m: Mode) => {
    setMode(m);
    setMsg(null);
    setPw('');
    setPw2('');
  };

  if (server === 'offline')
    return (
      <Dialog title="Account">
        <p>Accounts need the NULL-TECH server, which this copy of the app cannot reach.</p>
        <p className="note">Everything else works without an account: projects are saved as files and in this browser. Ask your administrator for the server address, or see docs/installation/server.md to run one.</p>
        <div className="btn-row"><button className="btn btn-sm" onClick={() => void refreshAccount()}>Try again</button></div>
      </Dialog>
    );

  const submit = (e: FormEvent, f: () => Promise<string | void>) => {
    e.preventDefault();
    if (!busy) void run(f);
  };
  const stop = (e: React.KeyboardEvent) => e.stopPropagation(); // typing must not trigger editor shortcuts

  if (mode === 'settings' && user) return <Settings user={user} />;

  return (
    <Dialog title={{ signin: 'Sign in', register: 'Create an account', forgot: 'Reset your password', reset: 'Choose a new password', settings: 'Account' }[mode]}>
      <form className="account-form" onKeyDown={stop} onSubmit={(e) => submit(e, async () => {
        if (mode === 'signin') {
          const r = await api<{ user: AccountUser }>('POST', '/api/auth/login', { email: emailAddr, password: pw });
          setUser(r.user);
          log('info', `Signed in as ${r.user.email}`, true);
          store.set({ dialog: null });
          return;
        }
        if (mode === 'register') {
          if (pw !== pw2) throw new Error('The two passwords are different.');
          await api('POST', '/api/auth/register', { email: emailAddr, password: pw, displayName: name });
          go('signin');
          return 'Check your inbox and open the confirmation link, then sign in.';
        }
        if (mode === 'forgot') {
          await api('POST', '/api/auth/password/forgot', { email: emailAddr });
          return 'If an account exists for this address, a reset link is on its way (valid 1 hour).';
        }
        if (mode === 'reset') {
          if (pw !== pw2) throw new Error('The two passwords are different.');
          await api('POST', '/api/auth/password/reset', { token: resetToken, password: pw });
          go('signin');
          return 'Password set. You can sign in now.';
        }
      })}>
        {(mode === 'signin' || mode === 'register' || mode === 'forgot') && (
          <Field label="E-mail"><input type="email" autoComplete="email" required value={emailAddr} onChange={(e) => setEmail(e.target.value)} autoFocus /></Field>
        )}
        {mode === 'register' && <Field label="Name (shown to your instructors)"><input autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></Field>}
        {(mode === 'signin' || mode === 'register' || mode === 'reset') && (
          <Field label={mode === 'signin' ? 'Password' : 'New password'} hint={mode === 'signin' ? undefined : 'At least 10 characters. A few unrelated words make a strong, memorable password.'}>
            <input type="password" autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} required value={pw} onChange={(e) => setPw(e.target.value)} />
          </Field>
        )}
        {(mode === 'register' || mode === 'reset') && <Field label="Repeat the password"><input type="password" autoComplete="new-password" required value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>}
        <Status msg={msg} />
        <div className="btn-row">
          <button type="submit" className="btn btn-primary" disabled={busy}>{{ signin: 'Sign in', register: 'Create account', forgot: 'Send reset link', reset: 'Set password', settings: '' }[mode]}</button>
        </div>
        <div className="account-links">
          {mode !== 'signin' && <button type="button" className="link-btn" onClick={() => go('signin')}>Sign in</button>}
          {mode !== 'register' && mode !== 'reset' && <button type="button" className="link-btn" onClick={() => go('register')}>Create an account</button>}
          {mode !== 'forgot' && mode !== 'reset' && <button type="button" className="link-btn" onClick={() => go('forgot')}>Forgot your password?</button>}
        </div>
      </form>
    </Dialog>
  );
}

function Settings({ user }: { user: AccountUser }) {
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [delPw, setDelPw] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const act = async (f: () => Promise<string>) => {
    setMsg(null);
    try {
      setMsg({ ok: true, text: await f() });
    } catch (e) {
      setMsg({ ok: false, text: errText(e) });
    }
  };
  return (
    <Dialog title="Account" footer={<><button className="btn" onClick={() => void act(async () => { await api('POST', '/api/auth/logout', {}); setUser(null); store.set({ dialog: null }); return 'Signed out.'; })}>Sign out</button><button className="btn btn-primary" onClick={() => store.set({ dialog: null })}>Close</button></>}>
      <div onKeyDown={(e) => e.stopPropagation()}>
        <table className="mini"><tbody>
          <tr><td>E-mail</td><td>{user.email}</td></tr>
          <tr><td>Name</td><td>{user.displayName || '—'}</td></tr>
          <tr><td>Role</td><td>{ROLE_LABEL[user.role]}</td></tr>
        </tbody></table>
        {hasPermission(user, 'users.read') && <div className="btn-row"><button className="btn btn-sm" onClick={() => store.set({ dialog: 'admin' })}>Open administration</button></div>}
        <Status msg={msg} />
        <h4>Change password</h4>
        <form onSubmit={(e) => { e.preventDefault(); void act(async () => { await api('POST', '/api/auth/password/change', { current: cur, next }); setCur(''); setNext(''); return 'Password changed. Other devices were signed out.'; }); }}>
          <div className="row2">
            <Field label="Current password"><input type="password" autoComplete="current-password" required value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
            <Field label="New password" hint="At least 10 characters"><input type="password" autoComplete="new-password" required value={next} onChange={(e) => setNext(e.target.value)} /></Field>
          </div>
          <button type="submit" className="btn btn-sm">Change password</button>
        </form>
        <h4>Your data</h4>
        <p className="note">Download everything the server stores about your account: profile, sessions and activity.</p>
        <div className="btn-row"><a className="btn btn-sm" href={`${(import.meta.env.VITE_API_URL as string | undefined) ?? ''}/api/me/export`} download>Download my data (JSON)</a></div>
        <h4>Delete account</h4>
        <p className="note">Permanently deletes your account. The audit log keeps a record that it happened.</p>
        <form className="row2" onSubmit={(e) => { e.preventDefault(); if (confirm('Delete your account permanently?')) void act(async () => { await api('DELETE', '/api/me', { password: delPw }); setUser(null); return 'Account deleted.'; }); }}>
          <Field label="Confirm with your password"><input type="password" autoComplete="current-password" required value={delPw} onChange={(e) => setDelPw(e.target.value)} /></Field>
          <button type="submit" className="btn btn-sm danger">Delete my account</button>
        </form>
      </div>
    </Dialog>
  );
}

interface AuditEntry { id: number; at: string; actor_email: string | null; action: string; target_id: string | null; ip: string | null; detail: Record<string, unknown> }

/** Administration: users (Administrators and Super Admins) and the audit log (Super Admin). */
export function AdminDialog() {
  const { user } = useAccount();
  const [tab, setTab] = useState<'users' | 'audit'>('users');
  const [users, setUsers] = useState<AccountUser[]>([]);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState('');
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [invite, setInvite] = useState<{ email: string; role: Role }>({ email: '', role: 'student' });

  const load = async () => {
    try {
      const r = await api<{ users: AccountUser[]; total: number }>('GET', `/api/admin/users?q=${encodeURIComponent(q)}`);
      setUsers(r.users);
      setTotal(r.total);
    } catch (e) {
      setMsg({ ok: false, text: errText(e) });
    }
  };
  useEffect(() => {
    if (tab === 'users') void load();
    else api<{ entries: AuditEntry[] }>('GET', '/api/admin/audit').then((r) => setAudit(r.entries), (e) => setMsg({ ok: false, text: errText(e) }));
  }, [tab]);

  if (!user || !hasPermission(user, 'users.read')) return <Dialog title="Administration"><p>Sign in with an administrator account to open this page.</p></Dialog>;
  const assignable: Role[] = user.role === 'super_admin' ? ['super_admin', 'admin', 'instructor', 'student', 'guest'] : ['instructor', 'student', 'guest'];
  const change = async (u: AccountUser, patch: Partial<Pick<AccountUser, 'role' | 'status'>>) => {
    setMsg(null);
    try {
      await api('PATCH', `/api/admin/users/${u.id}`, patch);
      setMsg({ ok: true, text: `${u.email} updated.` });
      await load();
    } catch (e) {
      setMsg({ ok: false, text: errText(e) });
    }
  };
  return (
    <Dialog title="Administration" wide="xl">
      <div className="seg lesson-pick" role="group" aria-label="Administration section">
        <button className={tab === 'users' ? 'on' : ''} aria-pressed={tab === 'users'} onClick={() => setTab('users')}>Users ({total})</button>
        {hasPermission(user, 'audit.read') && <button className={tab === 'audit' ? 'on' : ''} aria-pressed={tab === 'audit'} onClick={() => setTab('audit')}>Audit log</button>}
      </div>
      <Status msg={msg} />
      {tab === 'users' ? (
        <div onKeyDown={(e) => e.stopPropagation()}>
          <form className="row2" onSubmit={(e) => { e.preventDefault(); void load(); }}>
            <Field label="Search by e-mail or name"><input value={q} onChange={(e) => setQ(e.target.value)} /></Field>
          </form>
          <div className="admin-table">
            <table className="grid-table">
              <thead><tr><th>E-mail</th><th>Name</th><th>Role</th><th>Status</th><th>Verified</th><th>Created</th><th /></tr></thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td>{u.email}</td>
                    <td>{u.displayName || '—'}</td>
                    <td>
                      {u.manageable ? (
                        <select value={u.role} aria-label={`Role of ${u.email}`} onChange={(e) => void change(u, { role: e.target.value as Role })}>
                          {[...new Set([u.role, ...assignable])].map((r) => <option key={r} value={r} disabled={!assignable.includes(r)}>{ROLE_LABEL[r]}</option>)}
                        </select>
                      ) : ROLE_LABEL[u.role]}
                    </td>
                    <td>{u.status === 'active' ? 'Active' : <span className="st-error">Suspended</span>}</td>
                    <td>{u.emailVerified ? 'Yes' : 'No'}</td>
                    <td>{u.createdAt ? new Date(u.createdAt).toLocaleDateString() : ''}</td>
                    <td className="num">
                      {u.manageable && <button className="btn btn-sm" onClick={() => void change(u, { status: u.status === 'active' ? 'suspended' : 'active' })}>{u.status === 'active' ? 'Suspend' : 'Reactivate'}</button>}{' '}
                      {u.manageable && <button className="btn btn-sm danger" onClick={() => { if (confirm(`Delete ${u.email} permanently?`)) void api('DELETE', `/api/admin/users/${u.id}`).then(load, (e) => setMsg({ ok: false, text: errText(e) })); }}>Delete</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h4>Invite someone</h4>
          <form className="row2" onSubmit={(e) => { e.preventDefault(); setMsg(null); api('POST', '/api/admin/users/invite', invite).then(() => { setMsg({ ok: true, text: `Invitation sent to ${invite.email}.` }); setInvite({ email: '', role: invite.role }); void load(); }, (er) => setMsg({ ok: false, text: errText(er) })); }}>
            <Field label="E-mail"><input type="email" required value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} /></Field>
            <Field label="Role">
              <select value={invite.role} onChange={(e) => setInvite({ ...invite, role: e.target.value as Role })}>{assignable.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
            </Field>
            <button type="submit" className="btn btn-primary btn-sm invite-btn">Send invitation</button>
          </form>
        </div>
      ) : (
        <div className="admin-table">
          <table className="grid-table">
            <thead><tr><th>Time</th><th>Who</th><th>Action</th><th>Target</th><th>IP</th><th>Detail</th></tr></thead>
            <tbody>
              {audit.map((a) => (
                <tr key={a.id}>
                  <td className="mono">{new Date(a.at).toLocaleString()}</td>
                  <td>{a.actor_email ?? 'system'}</td>
                  <td className="mono">{a.action}</td>
                  <td className="mono">{a.target_id?.slice(0, 8) ?? ''}</td>
                  <td className="mono">{a.ip ?? ''}</td>
                  <td className="mono">{Object.keys(a.detail).length ? JSON.stringify(a.detail) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Dialog>
  );
}
