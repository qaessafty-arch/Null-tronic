/**
 * Client for the NULL-TECH server (accounts, roles, audit). The app works without it; account
 * features appear when the server answers. Permissions are enforced by the server — the client
 * only hides what the signed-in user cannot do.
 */
import { useSyncExternalStore } from 'react';

const BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, '') ?? '';

/**
 * Is a server configured for this copy of the app? Either the build names one (VITE_API_URL) or the
 * server that delivered the page marked it (<meta name="ntcs-api">). Otherwise (desktop app, static
 * hosting, development without a server) no request is made at all.
 */
export const serverConfigured = () => !!import.meta.env.VITE_API_URL || (typeof document !== 'undefined' && !!document.querySelector('meta[name="ntcs-api"]'));

export type Role = 'super_admin' | 'admin' | 'instructor' | 'student' | 'guest';
export interface AccountUser {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  status: 'active' | 'suspended';
  emailVerified: boolean;
  permissions: string[];
  createdAt?: string;
  manageable?: boolean;
}
export const ROLE_LABEL: Record<Role, string> = { super_admin: 'Super Admin', admin: 'Administrator', instructor: 'Instructor', student: 'Student', guest: 'Guest' };

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

export async function api<T = unknown>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method,
      credentials: 'include',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'The NULL-TECH server cannot be reached.');
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string; issues?: string[] };
  if (!res.ok) throw new ApiError(res.status, data.error ? `${data.error}${data.issues ? ` (${data.issues.join('; ')})` : ''}` : `Request failed (${res.status})`, data.code);
  return data as T;
}

// ── account state shared by the menu and dialogs
interface AccountState {
  server: 'unknown' | 'online' | 'offline';
  user: AccountUser | null;
}
let state: AccountState = { server: 'unknown', user: null };
const listeners = new Set<() => void>();
const setState = (patch: Partial<AccountState>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};
export const useAccount = () => useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => state);
export const setUser = (user: AccountUser | null) => setState({ user });

/** Check whether a server is there and who is signed in. Quiet when there is no server. */
export async function refreshAccount(): Promise<void> {
  if (!serverConfigured()) {
    setState({ server: 'offline', user: null });
    return;
  }
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 3000);
    const h = await fetch(`${BASE}/api/health`, { credentials: 'include', signal: ctl.signal });
    clearTimeout(timer);
    if (!h.ok) throw new Error();
  } catch {
    setState({ server: 'offline', user: null });
    return;
  }
  try {
    const r = await api<{ user: AccountUser | null }>('GET', '/api/session');
    setState({ server: 'online', user: r.user });
  } catch {
    setState({ server: 'online', user: null });
  }
}

export const hasPermission = (u: AccountUser | null, p: string) => !!u && u.permissions.includes(p);
