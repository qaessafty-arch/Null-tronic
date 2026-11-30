import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { z } from 'zod';
import type { Config } from './config.js';
import type { Db } from './db.js';
import type { Mailer } from './mail.js';
import { audit } from './audit.js';
import { can, canAssign, canManage, permissionsOf, ROLES, type Permission, type Role } from './rbac.js';
import { hashPassword, newToken, passwordProblem, sha256, verifyPassword } from './security.js';

export const SESSION_COOKIE = 'ntcs_session';
const LOCK_AFTER = 10;
const LOCK_MINUTES = 15;
const TOKEN_HOURS: Record<'verify' | 'reset' | 'invite', number> = { verify: 48, reset: 1, invite: 72 };

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  password_hash: string | null;
  role: Role;
  status: 'active' | 'suspended';
  email_verified_at: Date | null;
  failed_logins: number;
  locked_until: Date | null;
  created_at: Date;
}
type SessionUser = Pick<UserRow, 'id' | 'email' | 'display_name' | 'role' | 'status' | 'email_verified_at'>;

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser | null;
  }
}

/** Public view of an account: never the hash, counters or tokens. */
const publicUser = (u: SessionUser & { created_at?: Date }) => ({
  id: u.id,
  email: u.email,
  displayName: u.display_name,
  role: u.role,
  status: u.status,
  emailVerified: !!u.email_verified_at,
  permissions: permissionsOf(u.role),
  ...(u.created_at ? { createdAt: u.created_at } : {}),
});

const email = z.string().trim().toLowerCase().max(254).email();
const password = z.string().min(1).max(256);

export interface Deps {
  cfg: Config;
  db: Db;
  mailer: Mailer;
}

export async function buildApp({ cfg, db, mailer }: Deps) {
  const app = Fastify({ logger: false, trustProxy: true, bodyLimit: 64 * 1024 });
  await app.register(cookie);
  await app.register(rateLimit, { global: true, max: 300, timeWindow: '1 minute' });
  app.decorateRequest('user', null);

  // ── security headers on every response
  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    if (req.url.startsWith('/api/')) {
      reply.header('Cache-Control', 'no-store');
      reply.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    } else {
      // the web app (when this server serves it): same policy as the desktop build
      reply.header('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
      reply.header('X-Frame-Options', 'DENY');
    }
    if (cfg.cookieSecure) reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    return payload;
  });

  // ── CSRF defence for cookie-authenticated, state-changing requests: JSON only and an allowed Origin
  app.addHook('onRequest', async (req, reply) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
    const origin = req.headers.origin;
    if (origin && !cfg.appOrigins.includes(origin.replace(/\/+$/, ''))) return reply.code(403).send({ error: 'origin not allowed' });
    const ct = req.headers['content-type'] ?? '';
    if (req.method !== 'DELETE' && !ct.startsWith('application/json')) return reply.code(415).send({ error: 'JSON required' });
  });

  // ── CORS for the configured app origins (credentials allowed only for those)
  app.addHook('onRequest', async (req, reply) => {
    const origin = req.headers.origin?.replace(/\/+$/, '');
    if (origin && cfg.appOrigins.includes(origin)) {
      reply.header('Access-Control-Allow-Origin', origin);
      reply.header('Access-Control-Allow-Credentials', 'true');
      reply.header('Vary', 'Origin');
      if (req.method === 'OPTIONS') {
        reply.header('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE');
        reply.header('Access-Control-Allow-Headers', 'Content-Type');
        return reply.code(204).send();
      }
    }
  });

  // ── session lookup
  app.addHook('preHandler', async (req) => {
    const sid = req.cookies[SESSION_COOKIE];
    if (!sid) return;
    const r = await db.query<SessionUser>(
      `UPDATE sessions s SET last_seen_at = now() FROM users u
        WHERE s.id_hash = $1 AND s.expires_at > now() AND u.id = s.user_id AND u.status = 'active'
        RETURNING u.id, u.email, u.display_name, u.role, u.status, u.email_verified_at`,
      [sha256(sid)],
    );
    req.user = r.rows[0] ?? null;
  });

  const actor = (req: FastifyRequest) => (req.user ? { id: req.user.id, email: req.user.email } : null);
  const requireUser = (req: FastifyRequest, reply: FastifyReply): SessionUser | null => {
    if (!req.user) {
      void reply.code(401).send({ error: 'sign in required' });
      return null;
    }
    return req.user;
  };
  const requirePermission = (req: FastifyRequest, reply: FastifyReply, p: Permission): SessionUser | null => {
    const u = requireUser(req, reply);
    if (!u) return null;
    if (!can(u.role, p)) {
      void reply.code(403).send({ error: 'not permitted' });
      return null;
    }
    return u;
  };
  const parse = <T>(schema: z.ZodType<T>, body: unknown, reply: FastifyReply): T | null => {
    const r = schema.safeParse(body);
    if (!r.success) {
      void reply.code(400).send({ error: 'invalid input', issues: r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
      return null;
    }
    return r.data;
  };

  async function issueToken(userId: string, purpose: 'verify' | 'reset' | 'invite'): Promise<string> {
    const t = newToken();
    await db.query(`UPDATE tokens SET used_at = now() WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL`, [userId, purpose]);
    await db.query(`INSERT INTO tokens (token_hash, user_id, purpose, expires_at) VALUES ($1, $2, $3, now() + make_interval(hours => $4))`, [sha256(t), userId, purpose, TOKEN_HOURS[purpose]]);
    return t;
  }
  async function consumeToken(token: string, purposes: ('verify' | 'reset' | 'invite')[]): Promise<{ user_id: string; purpose: string } | null> {
    const r = await db.query<{ user_id: string; purpose: string }>(
      `UPDATE tokens SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() AND purpose = ANY($2) RETURNING user_id, purpose`,
      [sha256(token), purposes],
    );
    return r.rows[0] ?? null;
  }
  const link = (path: string, token: string) => `${cfg.publicUrl}/#${path}=${encodeURIComponent(token)}`;

  async function startSession(reply: FastifyReply, req: FastifyRequest, userId: string) {
    const sid = newToken();
    await db.query(`INSERT INTO sessions (id_hash, user_id, expires_at, ip, user_agent) VALUES ($1, $2, now() + make_interval(days => $3), $4, $5)`, [sha256(sid), userId, cfg.sessionDays, req.ip, (req.headers['user-agent'] ?? '').slice(0, 300)]);
    reply.setCookie(SESSION_COOKIE, sid, { httpOnly: true, secure: cfg.cookieSecure, sameSite: 'lax', path: '/', maxAge: cfg.sessionDays * 86400 });
  }

  const authLimit = { config: { rateLimit: { max: cfg.authRateLimit, timeWindow: '1 minute' } } };

  // ───────────────────────────── health
  app.get('/api/health', async () => ({ ok: true, mail: mailer.kind }));

  // ───────────────────────────── registration and verification
  app.post('/api/auth/register', authLimit, async (req, reply) => {
    const b = parse(z.object({ email, password, displayName: z.string().trim().max(80).default('') }), req.body, reply);
    if (!b) return;
    const problem = passwordProblem(b.password, b.email);
    if (problem) return reply.code(400).send({ error: problem });
    const existing = await db.query<UserRow>('SELECT * FROM users WHERE email = $1', [b.email]);
    if (existing.rows[0]) {
      // same answer whether or not the address is registered (no account enumeration); tell the owner instead
      await mailer.send({ to: b.email, subject: 'Sign-up attempt', text: 'Someone tried to create an account with this address, which already has one. If it was you, sign in or reset your password.' });
      return reply.code(202).send({ ok: true });
    }
    const hash = await hashPassword(b.password);
    const ins = await db.query<UserRow>(`INSERT INTO users (email, display_name, password_hash, role, email_verified_at) VALUES ($1, $2, $3, 'student', $4) RETURNING *`, [b.email, b.displayName, hash, cfg.requireEmailVerification ? null : new Date()]);
    const u = ins.rows[0];
    await audit(db, { id: u.id, email: u.email }, 'account.register', { type: 'user', id: u.id }, req.ip);
    if (cfg.requireEmailVerification) {
      const t = await issueToken(u.id, 'verify');
      await mailer.send({ to: u.email, subject: 'Confirm your e-mail address', text: `Open this link to confirm your address (valid 48 hours):\n${link('verify', t)}` });
    }
    return reply.code(202).send({ ok: true });
  });

  app.post('/api/auth/verify', authLimit, async (req, reply) => {
    const b = parse(z.object({ token: z.string().min(10).max(200) }), req.body, reply);
    if (!b) return;
    const t = await consumeToken(b.token, ['verify']);
    if (!t) return reply.code(400).send({ error: 'This link is invalid or has expired.' });
    await db.query('UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()), updated_at = now() WHERE id = $1', [t.user_id]);
    await audit(db, { id: t.user_id, email: '' }, 'account.verify_email', { type: 'user', id: t.user_id }, req.ip);
    return { ok: true };
  });

  // ───────────────────────────── sign in / out
  app.post('/api/auth/login', authLimit, async (req, reply) => {
    const b = parse(z.object({ email, password }), req.body, reply);
    if (!b) return;
    const u = (await db.query<UserRow>('SELECT * FROM users WHERE email = $1', [b.email])).rows[0];
    const generic = () => reply.code(401).send({ error: 'E-mail or password is incorrect.' });
    if (u?.locked_until && u.locked_until > new Date()) {
      await verifyPassword(null, b.password); // same cost as a real attempt
      await audit(db, { id: u.id, email: u.email }, 'auth.login_locked', { type: 'user', id: u.id }, req.ip);
      return reply.code(429).send({ error: `Too many failed attempts. Try again after ${LOCK_MINUTES} minutes or reset your password.` });
    }
    const ok = await verifyPassword(u?.password_hash ?? null, b.password);
    if (!u || !ok) {
      if (u) {
        const failed = u.failed_logins + 1;
        await db.query(`UPDATE users SET failed_logins = $2, locked_until = CASE WHEN $2 >= ${LOCK_AFTER} THEN now() + interval '${LOCK_MINUTES} minutes' ELSE locked_until END WHERE id = $1`, [u.id, failed]);
        await audit(db, { id: u.id, email: u.email }, 'auth.login_failed', { type: 'user', id: u.id }, req.ip, { failed });
      }
      return generic();
    }
    if (u.status !== 'active') {
      await audit(db, { id: u.id, email: u.email }, 'auth.login_suspended', { type: 'user', id: u.id }, req.ip);
      return reply.code(403).send({ error: 'This account is suspended. Contact an administrator.' });
    }
    if (cfg.requireEmailVerification && !u.email_verified_at) return reply.code(403).send({ error: 'Confirm your e-mail address first (check your inbox).', code: 'EMAIL_UNVERIFIED' });
    await db.query('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = $1', [u.id]);
    await startSession(reply, req, u.id);
    await audit(db, { id: u.id, email: u.email }, 'auth.login', { type: 'user', id: u.id }, req.ip);
    return { user: publicUser(u) };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const sid = req.cookies[SESSION_COOKIE];
    if (sid) await db.query('DELETE FROM sessions WHERE id_hash = $1', [sha256(sid)]);
    if (req.user) await audit(db, actor(req), 'auth.logout', { type: 'user', id: req.user.id }, req.ip);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  // ───────────────────────────── password reset / invitation / change
  app.post('/api/auth/password/forgot', authLimit, async (req, reply) => {
    const b = parse(z.object({ email }), req.body, reply);
    if (!b) return;
    const u = (await db.query<UserRow>('SELECT * FROM users WHERE email = $1', [b.email])).rows[0];
    if (u && u.status === 'active') {
      const t = await issueToken(u.id, 'reset');
      await mailer.send({ to: u.email, subject: 'Reset your password', text: `Open this link to choose a new password (valid 1 hour):\n${link('reset', t)}\n\nIf you did not ask for this, ignore this message.` });
      await audit(db, { id: u.id, email: u.email }, 'auth.password_reset_requested', { type: 'user', id: u.id }, req.ip);
    }
    return reply.code(202).send({ ok: true }); // same answer for unknown addresses
  });

  app.post('/api/auth/password/reset', authLimit, async (req, reply) => {
    const b = parse(z.object({ token: z.string().min(10).max(200), password }), req.body, reply);
    if (!b) return;
    const pre = (await db.query<UserRow>(`SELECT u.* FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = $1 AND t.used_at IS NULL AND t.expires_at > now() AND t.purpose IN ('reset','invite')`, [sha256(b.token)])).rows[0];
    if (!pre) return reply.code(400).send({ error: 'This link is invalid or has expired.' });
    const problem = passwordProblem(b.password, pre.email);
    if (problem) return reply.code(400).send({ error: problem });
    const t = await consumeToken(b.token, ['reset', 'invite']);
    if (!t) return reply.code(400).send({ error: 'This link is invalid or has expired.' });
    // following an e-mailed link proves control of the address
    await db.query('UPDATE users SET password_hash = $2, failed_logins = 0, locked_until = NULL, email_verified_at = COALESCE(email_verified_at, now()), updated_at = now() WHERE id = $1', [t.user_id, await hashPassword(b.password)]);
    await db.query('DELETE FROM sessions WHERE user_id = $1', [t.user_id]); // sign out everywhere
    await audit(db, { id: pre.id, email: pre.email }, t.purpose === 'invite' ? 'auth.invite_accepted' : 'auth.password_reset', { type: 'user', id: pre.id }, req.ip);
    return { ok: true };
  });

  app.post('/api/auth/password/change', authLimit, async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    const b = parse(z.object({ current: password, next: password }), req.body, reply);
    if (!b) return;
    const row = (await db.query<UserRow>('SELECT * FROM users WHERE id = $1', [me.id])).rows[0];
    if (!(await verifyPassword(row.password_hash, b.current))) return reply.code(400).send({ error: 'Current password is incorrect.' });
    const problem = passwordProblem(b.next, me.email);
    if (problem) return reply.code(400).send({ error: problem });
    await db.query('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [me.id, await hashPassword(b.next)]);
    const sid = req.cookies[SESSION_COOKIE]!;
    await db.query('DELETE FROM sessions WHERE user_id = $1 AND id_hash <> $2', [me.id, sha256(sid)]); // other devices signed out
    await audit(db, actor(req), 'auth.password_change', { type: 'user', id: me.id }, req.ip);
    return { ok: true };
  });

  // ───────────────────────────── my account
  // who is signed in, without an error status when nobody is (used by the app at start-up)
  app.get('/api/session', async (req) => ({ user: req.user ? publicUser(req.user) : null }));

  app.get('/api/me', async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    return { user: publicUser(me) };
  });

  app.get('/api/me/export', async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    const user = (await db.query('SELECT id, email, display_name, role, status, email_verified_at, created_at, updated_at FROM users WHERE id = $1', [me.id])).rows[0];
    const sessions = (await db.query('SELECT created_at, last_seen_at, expires_at, ip, user_agent FROM sessions WHERE user_id = $1 ORDER BY created_at', [me.id])).rows;
    const activity = (await db.query('SELECT at, action, ip, detail FROM audit_log WHERE actor_id = $1 OR target_id = $1 ORDER BY at', [me.id])).rows;
    await audit(db, actor(req), 'account.export', { type: 'user', id: me.id }, req.ip);
    reply.header('Content-Disposition', 'attachment; filename="ntcs-account-export.json"');
    return { exportedAt: new Date().toISOString(), user, sessions, activity };
  });

  app.delete('/api/me', async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    const b = parse(z.object({ password }), req.body, reply);
    if (!b) return;
    const row = (await db.query<UserRow>('SELECT * FROM users WHERE id = $1', [me.id])).rows[0];
    if (!(await verifyPassword(row.password_hash, b.password))) return reply.code(400).send({ error: 'Password is incorrect.' });
    if (me.role === 'super_admin' && (await countSuperAdmins()) <= 1) return reply.code(409).send({ error: 'The last Super Admin cannot delete their account. Appoint another Super Admin first.' });
    await db.query('DELETE FROM users WHERE id = $1', [me.id]);
    await audit(db, actor(req), 'account.delete_self', { type: 'user', id: me.id }, req.ip);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  const countSuperAdmins = async () => Number((await db.query(`SELECT count(*) FROM users WHERE role = 'super_admin' AND status = 'active'`)).rows[0].count);

  // ───────────────────────────── administration
  app.get('/api/admin/users', async (req, reply) => {
    const me = requirePermission(req, reply, 'users.read');
    if (!me) return;
    const q = parse(z.object({ q: z.string().max(100).optional(), role: z.enum(ROLES).optional(), status: z.enum(['active', 'suspended']).optional(), page: z.coerce.number().int().min(1).max(10000).default(1) }), req.query, reply);
    if (!q) return;
    const where: string[] = [];
    const args: unknown[] = [];
    if (q.q) where.push(`(email ILIKE $${args.push(`%${q.q.replace(/[%_\\]/g, (c) => '\\' + c)}%`)} OR display_name ILIKE $${args.length})`);
    if (q.role) where.push(`role = $${args.push(q.role)}`);
    if (q.status) where.push(`status = $${args.push(q.status)}`);
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = Number((await db.query(`SELECT count(*) FROM users ${w}`, args)).rows[0].count);
    const rows = (await db.query<UserRow>(`SELECT * FROM users ${w} ORDER BY created_at DESC LIMIT 50 OFFSET $${args.push((q.page - 1) * 50)}`, args)).rows;
    return { total, page: q.page, users: rows.map((u) => ({ ...publicUser(u), createdAt: u.created_at, manageable: canManage(me, u) })) };
  });

  app.patch('/api/admin/users/:id', async (req, reply) => {
    const me = requirePermission(req, reply, 'users.manage');
    if (!me) return;
    const id = parse(z.string().uuid(), (req.params as { id: string }).id, reply);
    const b = parse(z.object({ role: z.enum(ROLES).optional(), status: z.enum(['active', 'suspended']).optional() }).refine((x) => x.role || x.status, 'nothing to change'), req.body, reply);
    if (!id || !b) return;
    const target = (await db.query<UserRow>('SELECT * FROM users WHERE id = $1', [id])).rows[0];
    if (!target) return reply.code(404).send({ error: 'not found' });
    if (!canManage(me, target)) return reply.code(403).send({ error: 'You cannot change this account.' });
    if (b.role && !canAssign(me, b.role)) return reply.code(403).send({ error: `You cannot assign the role ${b.role}.` });
    if (target.role === 'super_admin' && ((b.role && b.role !== 'super_admin') || b.status === 'suspended') && (await countSuperAdmins()) <= 1) return reply.code(409).send({ error: 'At least one active Super Admin must remain.' });
    const up = await db.query<UserRow>('UPDATE users SET role = COALESCE($2, role), status = COALESCE($3, status), updated_at = now() WHERE id = $1 RETURNING *', [id, b.role ?? null, b.status ?? null]);
    if (b.status === 'suspended') await db.query('DELETE FROM sessions WHERE user_id = $1', [id]);
    await audit(db, actor(req), 'admin.user_update', { type: 'user', id }, req.ip, { email: target.email, from: { role: target.role, status: target.status }, to: b });
    return { user: publicUser(up.rows[0]) };
  });

  app.delete('/api/admin/users/:id', async (req, reply) => {
    const me = requirePermission(req, reply, 'users.manage');
    if (!me) return;
    const id = parse(z.string().uuid(), (req.params as { id: string }).id, reply);
    if (!id) return;
    const target = (await db.query<UserRow>('SELECT * FROM users WHERE id = $1', [id])).rows[0];
    if (!target) return reply.code(404).send({ error: 'not found' });
    if (!canManage(me, target)) return reply.code(403).send({ error: 'You cannot delete this account.' });
    if (target.role === 'super_admin' && (await countSuperAdmins()) <= 1) return reply.code(409).send({ error: 'At least one active Super Admin must remain.' });
    await db.query('DELETE FROM users WHERE id = $1', [id]);
    await audit(db, actor(req), 'admin.user_delete', { type: 'user', id }, req.ip, { email: target.email, role: target.role });
    return { ok: true };
  });

  app.post('/api/admin/users/invite', async (req, reply) => {
    const me = requirePermission(req, reply, 'users.manage');
    if (!me) return;
    const b = parse(z.object({ email, role: z.enum(ROLES), displayName: z.string().trim().max(80).default('') }), req.body, reply);
    if (!b) return;
    if (!canAssign(me, b.role)) return reply.code(403).send({ error: `You cannot assign the role ${b.role}.` });
    const exists = (await db.query('SELECT 1 FROM users WHERE email = $1', [b.email])).rows[0];
    if (exists) return reply.code(409).send({ error: 'An account with this e-mail already exists.' });
    const u = (await db.query<UserRow>('INSERT INTO users (email, display_name, role) VALUES ($1, $2, $3) RETURNING *', [b.email, b.displayName, b.role])).rows[0];
    const t = await issueToken(u.id, 'invite');
    await mailer.send({ to: u.email, subject: 'You have been invited to NULL-TECH Circuit Studio', text: `${me.email} invited you as ${b.role}. Choose your password here (valid 72 hours):\n${link('reset', t)}` });
    await audit(db, actor(req), 'admin.user_invite', { type: 'user', id: u.id }, req.ip, { email: u.email, role: b.role });
    return reply.code(201).send({ user: publicUser(u) });
  });

  app.get('/api/admin/audit', async (req, reply) => {
    const me = requirePermission(req, reply, 'audit.read');
    if (!me) return;
    const q = parse(z.object({ page: z.coerce.number().int().min(1).max(100000).default(1), action: z.string().max(60).optional() }), req.query, reply);
    if (!q) return;
    const args: unknown[] = [];
    const w = q.action ? `WHERE action LIKE $${args.push(q.action.replace(/[%_\\]/g, (c) => '\\' + c) + '%')}` : '';
    const rows = (await db.query(`SELECT id, at, actor_email, action, target_type, target_id, ip, detail FROM audit_log ${w} ORDER BY id DESC LIMIT 100 OFFSET $${args.push((q.page - 1) * 100)}`, args)).rows;
    return { page: q.page, entries: rows };
  });

  // optionally serve the built web app from the same origin (simplest deployment: one address, cookies first-party)
  if (cfg.staticDir) {
    const { default: fastifyStatic } = await import('@fastify/static');
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    // the page tells the app that accounts are available on this origin
    const indexHtml = readFileSync(join(cfg.staticDir, 'index.html'), 'utf8').replace('<head>', '<head>\n    <meta name="ntcs-api" content="same-origin" />');
    const sendIndex = (reply: FastifyReply) => reply.header('Cache-Control', 'no-cache').type('text/html; charset=utf-8').send(indexHtml);
    app.get('/', async (_req, reply) => sendIndex(reply));
    app.get('/index.html', async (_req, reply) => sendIndex(reply));
    await app.register(fastifyStatic, { root: cfg.staticDir, index: false, maxAge: '1h', setHeaders: (res, file) => { if (file.endsWith('sw.js') || file.endsWith('index.html')) res.header('Cache-Control', 'no-cache'); else if (file.includes('/assets/')) res.header('Cache-Control', 'public, max-age=31536000, immutable'); } });
    app.setNotFoundHandler((req, reply) => (req.url.startsWith('/api/') ? reply.code(404).send({ error: 'not found' }) : sendIndex(reply)));
  }

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: err.message });
    console.error(err);
    return reply.code(500).send({ error: 'internal error' });
  });

  return app;
}

/**
 * Make sure the configured Super Admin exists. A new account gets no password: a single-use
 * invitation link is mailed (or printed on the server console when no mail transport is set,
 * since whoever reads that console controls the server anyway).
 */
export async function ensureSuperAdmin({ cfg, db, mailer }: Deps): Promise<{ created: boolean; promoted: boolean; inviteLink: string | null }> {
  if (!cfg.superAdminEmail) return { created: false, promoted: false, inviteLink: null };
  const parsed = email.safeParse(cfg.superAdminEmail);
  if (!parsed.success) throw new Error('SUPER_ADMIN_EMAIL is not a valid e-mail address');
  const addr = parsed.data;
  const existing = (await db.query<UserRow>('SELECT * FROM users WHERE email = $1', [addr])).rows[0];
  if (existing && existing.role === 'super_admin' && existing.status === 'active') return { created: false, promoted: false, inviteLink: null };
  let u: UserRow;
  if (existing) {
    // Whoever registered this address may not be its owner, so the old password and sessions are
    // discarded: only the person who receives the invitation at this address can set a password.
    u = (await db.query<UserRow>(`UPDATE users SET role = 'super_admin', status = 'active', password_hash = NULL, failed_logins = 0, locked_until = NULL, updated_at = now() WHERE id = $1 RETURNING *`, [existing.id])).rows[0];
    await db.query('DELETE FROM sessions WHERE user_id = $1', [u.id]);
    await db.query(`UPDATE tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, [u.id]);
    await audit(db, null, 'system.super_admin_promoted', { type: 'user', id: u.id }, null, { email: addr, from: existing.role });
  } else {
    u = (await db.query<UserRow>(`INSERT INTO users (email, display_name, role) VALUES ($1, 'Super Admin', 'super_admin') RETURNING *`, [addr])).rows[0];
    await audit(db, null, 'system.super_admin_created', { type: 'user', id: u.id }, null, { email: addr });
  }
  const t = newToken();
  await db.query(`INSERT INTO tokens (token_hash, user_id, purpose, expires_at) VALUES ($1, $2, 'invite', now() + interval '72 hours')`, [sha256(t), u.id]);
  const inviteLink = `${cfg.publicUrl}/#reset=${encodeURIComponent(t)}`;
  await mailer.send({ to: addr, subject: 'Your Super Admin account for NULL-TECH Circuit Studio', text: `Choose your password here (valid 72 hours):\n${inviteLink}` });
  return { created: !existing, promoted: !!existing, inviteLink };
}
