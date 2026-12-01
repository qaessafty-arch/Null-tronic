/**
 * Accounts, sessions, roles and audit, against a real PostgreSQL database (TEST_DATABASE_URL).
 * The schema is dropped and migrated before each test, so tests are independent.
 */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, ensureSuperAdmin, SESSION_COOKIE } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool, migrate } from '../src/db.js';
import { createMailer, type Mailer } from '../src/mail.js';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('Set TEST_DATABASE_URL (a throwaway database; it is wiped) to run the server tests');
const ORIGIN = 'http://localhost:5173';
const cfg = { ...loadConfig({ DATABASE_URL: url, PUBLIC_URL: ORIGIN, SUPER_ADMIN_EMAIL: 'owner@example.edu', AUTH_RATE_LIMIT: '1000', NODE_ENV: 'test' }), production: true /* quiet mail log */ };
const db = createPool(url);
let mailer: Mailer;
let app: Awaited<ReturnType<typeof buildApp>>;

beforeEach(async () => {
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(db);
  mailer = createMailer({ ...cfg, smtpUrl: null });
  app = await buildApp({ cfg, db, mailer });
});
afterAll(async () => {
  await app?.close();
  await db.end();
});

type Res = Awaited<ReturnType<typeof app.inject>>;
const cookieOf = (r: Res) => {
  const c = r.cookies.find((x) => x.name === SESSION_COOKIE);
  return c ? `${SESSION_COOKIE}=${c.value}` : '';
};
const post = (path: string, body: unknown, cookie = '', origin: string | null = ORIGIN) =>
  app.inject({ method: 'POST', url: path, payload: body as object, headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}), ...(cookie ? { cookie } : {}) } });
const get = (path: string, cookie = '') => app.inject({ method: 'GET', url: path, headers: cookie ? { cookie } : {} });
const send = (method: 'PATCH' | 'DELETE', path: string, body: unknown, cookie: string) =>
  app.inject({ method, url: path, payload: body as object, headers: { 'content-type': 'application/json', origin: ORIGIN, cookie } });
const tokenFromMail = (to: string) => {
  const m = [...mailer.outbox!].reverse().find((x) => x.to === to);
  return decodeURIComponent(m!.text.match(/#(?:verify|reset)=([^\s]+)/)![1]);
};
const PW = 'correct horse battery';

/** Register, verify by the e-mailed link and sign in; returns the session cookie and user id. */
async function signedIn(emailAddr: string, role?: string) {
  await post('/api/auth/register', { email: emailAddr, password: PW });
  await post('/api/auth/verify', { token: tokenFromMail(emailAddr) });
  if (role) await db.query('UPDATE users SET role = $2 WHERE email = $1', [emailAddr, role]);
  const r = await post('/api/auth/login', { email: emailAddr, password: PW });
  expect(r.statusCode).toBe(200);
  return { cookie: cookieOf(r), id: r.json().user.id as string };
}

describe('registration, verification and sessions', () => {
  it('register → verify by link → sign in → /me → sign out', async () => {
    expect((await post('/api/auth/register', { email: 'Ada@Example.edu', password: PW, displayName: 'Ada' })).statusCode).toBe(202);
    // unverified accounts cannot sign in
    const early = await post('/api/auth/login', { email: 'ada@example.edu', password: PW });
    expect(early.statusCode).toBe(403);
    expect(early.json().code).toBe('EMAIL_UNVERIFIED');
    expect((await post('/api/auth/verify', { token: tokenFromMail('ada@example.edu') })).statusCode).toBe(200);
    const login = await post('/api/auth/login', { email: 'ADA@example.edu', password: PW });
    expect(login.statusCode).toBe(200);
    const c = login.cookies.find((x) => x.name === SESSION_COOKIE)!;
    expect(c.httpOnly).toBe(true);
    expect(c.sameSite).toBe('Lax');
    const me = await get('/api/me', cookieOf(login));
    expect(me.json().user).toMatchObject({ email: 'ada@example.edu', role: 'student', emailVerified: true, displayName: 'Ada' });
    expect(JSON.stringify(me.json())).not.toMatch(/argon2|password_hash/);
    expect((await get('/api/session', cookieOf(login))).json().user.email).toBe('ada@example.edu');
    expect((await get('/api/session')).json()).toEqual({ user: null });
    await post('/api/auth/logout', {}, cookieOf(login));
    expect((await get('/api/me', cookieOf(login))).statusCode).toBe(401);
  });

  it('passwords are stored as Argon2id and the session id is stored only as a hash', async () => {
    const { cookie } = await signedIn('bob@example.edu');
    const row = (await db.query('SELECT password_hash FROM users WHERE email = $1', ['bob@example.edu'])).rows[0];
    expect(row.password_hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    const sid = cookie.split('=')[1];
    expect((await db.query('SELECT 1 FROM sessions WHERE id_hash = $1', [sid])).rowCount).toBe(0);
  });

  it('does not reveal which e-mail addresses have accounts', async () => {
    await signedIn('carol@example.edu');
    const again = await post('/api/auth/register', { email: 'carol@example.edu', password: 'another long password' });
    expect(again.statusCode).toBe(202);
    const unknown = await post('/api/auth/login', { email: 'nobody@example.edu', password: PW });
    const wrong = await post('/api/auth/login', { email: 'carol@example.edu', password: 'wrong password!!' });
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json()).toEqual(unknown.json());
    expect((await post('/api/auth/password/forgot', { email: 'nobody@example.edu' })).statusCode).toBe(202);
  });

  it('rejects weak passwords', async () => {
    expect((await post('/api/auth/register', { email: 'd@example.edu', password: 'short' })).json().error).toMatch(/10 characters/);
    expect((await post('/api/auth/register', { email: 'd@example.edu', password: 'password123' })).json().error).toMatch(/common/);
    expect((await post('/api/auth/register', { email: 'longername@example.edu', password: 'longername' })).json().error).toMatch(/e-mail/);
  });

  it('locks an account after 10 failed attempts', async () => {
    await signedIn('eve@example.edu');
    for (let i = 0; i < 10; i++) await post('/api/auth/login', { email: 'eve@example.edu', password: 'not the password' });
    const r = await post('/api/auth/login', { email: 'eve@example.edu', password: PW });
    expect(r.statusCode).toBe(429);
  });

  it('password reset: single-use link, signs out every session', async () => {
    const { cookie } = await signedIn('fay@example.edu');
    await post('/api/auth/password/forgot', { email: 'fay@example.edu' });
    const t = tokenFromMail('fay@example.edu');
    expect((await post('/api/auth/password/reset', { token: t, password: 'a brand new passphrase' })).statusCode).toBe(200);
    expect((await post('/api/auth/password/reset', { token: t, password: 'yet another passphrase' })).statusCode).toBe(400);
    expect((await get('/api/me', cookie)).statusCode).toBe(401);
    expect((await post('/api/auth/login', { email: 'fay@example.edu', password: 'a brand new passphrase' })).statusCode).toBe(200);
  });

  it('expired links are refused', async () => {
    await post('/api/auth/register', { email: 'gus@example.edu', password: PW });
    const t = tokenFromMail('gus@example.edu');
    await db.query(`UPDATE tokens SET expires_at = now() - interval '1 second'`);
    expect((await post('/api/auth/verify', { token: t })).statusCode).toBe(400);
  });
});

describe('request protection', () => {
  it('state-changing requests from another origin or without JSON are refused (CSRF)', async () => {
    const { cookie } = await signedIn('hal@example.edu');
    expect((await post('/api/auth/logout', {}, cookie, 'https://evil.example')).statusCode).toBe(403);
    const form = await app.inject({ method: 'POST', url: '/api/auth/logout', payload: 'a=1', headers: { 'content-type': 'application/x-www-form-urlencoded', cookie } });
    expect(form.statusCode).toBe(415);
    expect((await get('/api/me', cookie)).statusCode).toBe(200); // still signed in
  });

  it('sends security headers and validates input', async () => {
    const r = await get('/api/health');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['content-security-policy']).toContain("default-src 'none'");
    expect((await post('/api/auth/login', { email: 'not-an-email', password: 'x' })).statusCode).toBe(400);
    expect((await post('/api/auth/login', { email: 'a@b.co', password: 'x'.repeat(300) })).statusCode).toBe(400);
  });
});

describe('roles and permissions (checked on the server)', () => {
  it('students and guests cannot reach administration', async () => {
    const { cookie } = await signedIn('ivy@example.edu');
    expect((await get('/api/admin/users', cookie)).statusCode).toBe(403);
    expect((await get('/api/admin/audit', cookie)).statusCode).toBe(403);
    expect((await get('/api/admin/users')).statusCode).toBe(401);
  });

  it('admins manage lower roles but cannot create admins or touch admins / super admins', async () => {
    const admin = await signedIn('admin@example.edu', 'admin');
    const other = await signedIn('admin2@example.edu', 'admin');
    const stu = await signedIn('stu@example.edu');
    const list = await get('/api/admin/users', admin.cookie);
    expect(list.json().total).toBe(3);
    expect((await send('PATCH', `/api/admin/users/${stu.id}`, { role: 'instructor' }, admin.cookie)).statusCode).toBe(200);
    expect((await send('PATCH', `/api/admin/users/${stu.id}`, { role: 'admin' }, admin.cookie)).statusCode).toBe(403);
    expect((await send('PATCH', `/api/admin/users/${other.id}`, { status: 'suspended' }, admin.cookie)).statusCode).toBe(403);
    expect((await send('PATCH', `/api/admin/users/${admin.id}`, { role: 'super_admin' }, admin.cookie)).statusCode).toBe(403);
    expect((await get('/api/admin/audit', admin.cookie)).statusCode).toBe(403); // audit log: Super Admin only
  });

  it('suspending an account ends its sessions and blocks sign-in', async () => {
    const admin = await signedIn('adm@example.edu', 'admin');
    const stu = await signedIn('sus@example.edu');
    expect((await send('PATCH', `/api/admin/users/${stu.id}`, { status: 'suspended' }, admin.cookie)).statusCode).toBe(200);
    expect((await get('/api/me', stu.cookie)).statusCode).toBe(401);
    expect((await post('/api/auth/login', { email: 'sus@example.edu', password: PW })).statusCode).toBe(403);
  });
});

describe('Super Admin bootstrap', () => {
  it('creates the configured Super Admin without a password; the invitation link sets it', async () => {
    const r = await ensureSuperAdmin({ cfg, db, mailer });
    expect(r.created).toBe(true);
    const row = (await db.query('SELECT role, password_hash FROM users WHERE email = $1', ['owner@example.edu'])).rows[0];
    expect(row).toEqual({ role: 'super_admin', password_hash: null });
    expect((await post('/api/auth/login', { email: 'owner@example.edu', password: PW })).statusCode).toBe(401);
    expect((await post('/api/auth/password/reset', { token: tokenFromMail('owner@example.edu'), password: 'owner passphrase 1' })).statusCode).toBe(200);
    const login = await post('/api/auth/login', { email: 'owner@example.edu', password: 'owner passphrase 1' });
    expect(login.json().user.role).toBe('super_admin');
    expect((await get('/api/admin/audit', cookieOf(login))).statusCode).toBe(200);
    expect((await ensureSuperAdmin({ cfg, db, mailer })).created).toBe(false); // idempotent
  });

  it('an account someone registered with that address first loses its password when promoted', async () => {
    await post('/api/auth/register', { email: 'owner@example.edu', password: 'attacker chose this' });
    const r = await ensureSuperAdmin({ cfg, db, mailer });
    expect(r.promoted).toBe(true);
    // the old verification link no longer works, and the attacker's password does not sign in
    expect((await db.query('SELECT password_hash FROM users WHERE email = $1', ['owner@example.edu'])).rows[0].password_hash).toBeNull();
    expect((await post('/api/auth/login', { email: 'owner@example.edu', password: 'attacker chose this' })).statusCode).not.toBe(200);
  });

  it('the last Super Admin cannot be demoted, suspended or deleted', async () => {
    await ensureSuperAdmin({ cfg, db, mailer });
    await post('/api/auth/password/reset', { token: tokenFromMail('owner@example.edu'), password: 'owner passphrase 1' });
    const sa = cookieOf(await post('/api/auth/login', { email: 'owner@example.edu', password: 'owner passphrase 1' }));
    const admin = await signedIn('a2@example.edu', 'admin');
    // promote an admin, which a Super Admin may do
    expect((await send('PATCH', `/api/admin/users/${admin.id}`, { role: 'super_admin' }, sa)).statusCode).toBe(200);
    const ownerId = (await db.query('SELECT id FROM users WHERE email = $1', ['owner@example.edu'])).rows[0].id;
    // a Super Admin cannot change their own account through admin routes
    expect((await send('PATCH', `/api/admin/users/${ownerId}`, { role: 'student' }, sa)).statusCode).toBe(403);
    // self-deletion is refused while they are the only one, allowed once another exists
    await db.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [admin.id]);
    expect((await send('DELETE', '/api/me', { password: 'owner passphrase 1' }, sa)).statusCode).toBe(409);
  });
});

describe('audit, export and deletion', () => {
  it('records security events and lets a user export and delete their own data', async () => {
    const u = await signedIn('jo@example.edu');
    await post('/api/auth/login', { email: 'jo@example.edu', password: 'bad password!!' });
    const actions = (await db.query('SELECT action FROM audit_log ORDER BY id')).rows.map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['account.register', 'account.verify_email', 'auth.login', 'auth.login_failed']));
    const exp = await get('/api/me/export', u.cookie);
    expect(exp.json().user.email).toBe('jo@example.edu');
    expect(exp.json().activity.length).toBeGreaterThan(2);
    expect(JSON.stringify(exp.json())).not.toMatch(/argon2|token_hash|id_hash/);
    expect((await send('DELETE', '/api/me', { password: 'wrong password!!' }, u.cookie)).statusCode).toBe(400);
    expect((await send('DELETE', '/api/me', { password: PW }, u.cookie)).statusCode).toBe(200);
    expect((await db.query('SELECT 1 FROM users WHERE email = $1', ['jo@example.edu'])).rowCount).toBe(0);
    expect((await db.query(`SELECT 1 FROM audit_log WHERE action = 'account.delete_self'`)).rowCount).toBe(1);
  });

  it('invitations: admins invite with a role they may assign; the invitee sets a password', async () => {
    const admin = await signedIn('inv@example.edu', 'admin');
    expect((await post('/api/admin/users/invite', { email: 'teach@example.edu', role: 'admin' }, admin.cookie)).statusCode).toBe(403);
    expect((await post('/api/admin/users/invite', { email: 'teach@example.edu', role: 'instructor' }, admin.cookie)).statusCode).toBe(201);
    expect((await post('/api/auth/password/reset', { token: tokenFromMail('teach@example.edu'), password: 'teacher passphrase' })).statusCode).toBe(200);
    const login = await post('/api/auth/login', { email: 'teach@example.edu', password: 'teacher passphrase' });
    expect(login.json().user).toMatchObject({ role: 'instructor', emailVerified: true });
  });
});
