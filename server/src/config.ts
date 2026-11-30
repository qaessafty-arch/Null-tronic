/** Server configuration from environment variables. Nothing secret or personal is hard-coded. */
export interface Config {
  port: number;
  host: string;
  databaseUrl: string;
  /** Public base URL of the web app, used in e-mailed links (e.g. https://studio.example.edu). */
  publicUrl: string;
  /** Browser origins allowed to call the API with cookies (comma-separated APP_ORIGINS). */
  appOrigins: string[];
  /** Account created (or promoted) as Super Admin at start-up. */
  superAdminEmail: string | null;
  /** smtp://user:pass@host:587 or smtps://… — when absent, mail is not sent (see mail.ts). */
  smtpUrl: string | null;
  mailFrom: string;
  production: boolean;
  /** Secure cookies (HTTPS). Defaults to true in production. */
  cookieSecure: boolean;
  requireEmailVerification: boolean;
  sessionDays: number;
  /** Requests per minute per IP to the sign-in, sign-up and reset endpoints. */
  authRateLimit: number;
  /** Folder with the built web app (frontend/dist) to serve on the same origin, or null. */
  staticDir: string | null;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === 'production';
  const need = (k: string) => {
    const v = env[k];
    if (!v) throw new Error(`Missing required environment variable ${k}`);
    return v;
  };
  const publicUrl = (env.PUBLIC_URL ?? 'http://localhost:5173').replace(/\/+$/, '');
  return {
    port: Number(env.PORT ?? 8787),
    host: env.HOST ?? '127.0.0.1',
    databaseUrl: need('DATABASE_URL'),
    publicUrl,
    appOrigins: (env.APP_ORIGINS ?? publicUrl).split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean),
    superAdminEmail: env.SUPER_ADMIN_EMAIL?.trim().toLowerCase() || null,
    smtpUrl: env.SMTP_URL || null,
    mailFrom: env.MAIL_FROM ?? 'NULL-TECH Circuit Studio <no-reply@localhost>',
    production,
    cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : production,
    requireEmailVerification: env.REQUIRE_EMAIL_VERIFICATION !== 'false',
    sessionDays: Number(env.SESSION_DAYS ?? 14),
    authRateLimit: Number(env.AUTH_RATE_LIMIT ?? 10),
    staticDir: env.STATIC_DIR || null,
  };
}
