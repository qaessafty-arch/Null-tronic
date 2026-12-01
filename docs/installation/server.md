# Accounts server

The desktop and offline app work without it. The server adds accounts, roles and the audit log
(roadmap Phase 6); projects, courses and the AI tutor build on it in later phases.

## What it does

| Area | Implementation |
|---|---|
| Passwords | Argon2id (m = 19 MiB, t = 2, p = 1, OWASP); 10–256 characters, common passwords and the e-mail refused |
| Sessions | random 256-bit id in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` in production); only its SHA-256 is stored; 14 days |
| E-mail links | verification (48 h), password reset (1 h), invitation (72 h); single use, stored hashed |
| Brute force | 10 requests/min per IP on sign-in, sign-up and reset; account locked 15 min after 10 failures |
| Enumeration | sign-up, sign-in and reset answer the same for unknown addresses |
| CSRF | state-changing requests must be JSON and come from an allowed origin (`APP_ORIGINS`) |
| Roles | Super Admin, Administrator, Instructor, Student, Guest, checked on the server for every request (`server/src/rbac.ts`) |
| Rules | Administrators manage Instructors, Students and Guests only; only Super Admins create Administrators; nobody manages their own role; the last Super Admin cannot be demoted, suspended or deleted |
| Audit | every sign-in, failure, lock, reset, role or status change, invitation, export and deletion |
| Your data | download all of it as JSON; delete your account (password required) |
| Headers | CSP, `nosniff`, `no-referrer`, frame denial, HSTS over HTTPS |

## First start and the Super Admin

Set `SUPER_ADMIN_EMAIL`. On start the server creates that account **without a password** and sends a
one-time link (72 h) to choose one. Without `SMTP_URL` the link is printed once on the server console.
If an account with that address already exists, it is promoted and its password is cleared, so only
the owner of the mailbox can set a new one.

## Run it

```bash
# with Docker (app + server + PostgreSQL)
cp .env.example .env    # fill in PUBLIC_URL, SUPER_ADMIN_EMAIL, POSTGRES_PASSWORD, SMTP_URL
docker compose up -d --build

# without Docker
cd server && npm ci
DATABASE_URL=postgres://user:pass@host/db SUPER_ADMIN_EMAIL=you@example.edu PUBLIC_URL=http://localhost:5173 npm run dev
NTCS_SERVER_URL=http://127.0.0.1:8787 npm --prefix frontend run dev   # proxies /api to the server
```

The app looks for a server only when one is configured: the page served by this server carries
`<meta name="ntcs-api">`, or a build sets `VITE_API_URL`. The desktop app and static hosting make no
requests. `STATIC_DIR=frontend/dist` makes the server serve the web app on the same address, the simplest
production setup (first-party cookies, one TLS certificate). Any host that runs a container and
PostgreSQL works: a university server, Render, Railway, Fly.io, a cloud VM.

## Settings

| Variable | Meaning |
|---|---|
| `DATABASE_URL` | PostgreSQL connection (required) |
| `PUBLIC_URL` | address of the app, used in e-mailed links |
| `APP_ORIGINS` | allowed browser origins, comma-separated (default `PUBLIC_URL`) |
| `SUPER_ADMIN_EMAIL` | the Super Admin account |
| `SMTP_URL`, `MAIL_FROM` | mail transport; without it, mail is not delivered |
| `STATIC_DIR` | serve the built web app |
| `COOKIE_SECURE` | `true` behind HTTPS (default in production) |
| `REQUIRE_EMAIL_VERIFICATION` | `false` to allow sign-in before confirming the address |
| `SESSION_DAYS`, `AUTH_RATE_LIMIT`, `PORT`, `HOST` | tuning |

## Backups

Back up the database daily, for example `pg_dump --format=custom "$DATABASE_URL" > ntcs-$(date +%F).dump`,
keep copies off the server, and test a restore (`pg_restore --clean -d "$DATABASE_URL" file.dump`).

## Tests

`TEST_DATABASE_URL=postgres://…/throwaway npm test` in `server/` — the database is wiped. CI runs them
against a PostgreSQL service container.
