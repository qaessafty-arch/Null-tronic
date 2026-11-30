import { buildApp, ensureSuperAdmin } from './app.js';
import { loadConfig } from './config.js';
import { createPool, migrate } from './db.js';
import { createMailer } from './mail.js';

const cfg = loadConfig();
const db = createPool(cfg.databaseUrl);
const mailer = createMailer(cfg);

const applied = await migrate(db);
if (applied.length) console.log(`database migrations applied: ${applied.join(', ')}`);

const sa = await ensureSuperAdmin({ cfg, db, mailer });
if (sa.created || sa.promoted) {
  console.log(`Super Admin account ${sa.created ? 'created' : 'promoted (password reset)'} for ${cfg.superAdminEmail}.`);
  // without a mail transport the invitation link is shown once, on this console only
  if (mailer.kind === 'memory') console.log(`No SMTP_URL set: open this link to choose the Super Admin password (valid 72 hours):\n${sa.inviteLink}`);
}
if (mailer.kind === 'memory' && cfg.production) console.warn('SMTP_URL is not set: verification and password-reset e-mails cannot be delivered.');

// expired sessions and tokens are removed hourly
setInterval(() => {
  void db.query('DELETE FROM sessions WHERE expires_at < now()').catch(() => {});
  void db.query(`DELETE FROM tokens WHERE expires_at < now() - interval '7 days'`).catch(() => {});
}, 3600_000).unref();

const app = await buildApp({ cfg, db, mailer });
await app.listen({ port: cfg.port, host: cfg.host });
console.log(`NULL-TECH Circuit Studio server on http://${cfg.host}:${cfg.port}`);

for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, () => {
    void app.close().then(() => db.end()).then(() => process.exit(0));
  });
