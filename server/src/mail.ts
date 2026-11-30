import nodemailer from 'nodemailer';
import type { Config } from './config.js';

export interface Mail {
  to: string;
  subject: string;
  text: string;
}
export interface Mailer {
  send(m: Mail): Promise<void>;
  /** messages kept by the in-memory mailer (development and tests) */
  outbox?: Mail[];
  kind: 'smtp' | 'memory';
}

/**
 * SMTP when SMTP_URL is set (works with any provider: Gmail/Workspace, Microsoft 365, SendGrid,
 * Mailgun, Amazon SES, a university relay…). Without it, messages are kept in memory and, outside
 * production, printed to the console so links can be followed during development.
 */
export function createMailer(cfg: Config): Mailer {
  if (cfg.smtpUrl) {
    const t = nodemailer.createTransport(cfg.smtpUrl);
    return { kind: 'smtp', send: async (m) => void (await t.sendMail({ from: cfg.mailFrom, ...m })) };
  }
  const outbox: Mail[] = [];
  return {
    kind: 'memory',
    outbox,
    async send(m) {
      outbox.push(m);
      if (outbox.length > 200) outbox.shift();
      if (!cfg.production) console.log(`[mail to ${m.to}] ${m.subject}\n${m.text}\n`);
    },
  };
}
