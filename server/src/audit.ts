import type { Db } from './db.js';

export interface Actor {
  id: string;
  email: string;
}

/** Append one audit entry. Never throws into the request: a failed audit write is logged instead. */
export async function audit(db: Db, actor: Actor | null, action: string, target?: { type: string; id: string } | null, ip?: string | null, detail: Record<string, unknown> = {}): Promise<void> {
  try {
    await db.query('INSERT INTO audit_log (actor_id, actor_email, action, target_type, target_id, ip, detail) VALUES ($1,$2,$3,$4,$5,$6,$7)', [actor?.id ?? null, actor?.email ?? null, action, target?.type ?? null, target?.id ?? null, ip ?? null, JSON.stringify(detail)]);
  } catch (e) {
    console.error('audit write failed', action, (e as Error).message);
  }
}
