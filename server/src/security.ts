import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { hash, verify, Algorithm } from '@node-rs/argon2';

/** OWASP Password Storage Cheat Sheet: Argon2id, m = 19 MiB, t = 2, p = 1. */
const ARGON = { algorithm: Algorithm.Argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (pw: string) => hash(pw, ARGON);

export async function verifyPassword(phc: string | null, pw: string): Promise<boolean> {
  if (!phc) {
    // compare against a dummy hash so that unknown accounts take the same time as known ones
    await verify(await dummy(), pw).catch(() => false);
    return false;
  }
  try {
    return await verify(phc, pw);
  } catch {
    return false;
  }
}
let dummyHash: Promise<string> | null = null;
/** A real Argon2id hash with the same parameters, computed once, so failed lookups cost a full verify. */
const dummy = () => (dummyHash ??= hash(randomBytes(16).toString('hex'), ARGON));

/** 256-bit random value, URL-safe. Only its SHA-256 is ever stored. */
export const newToken = () => randomBytes(32).toString('base64url');
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const sameString = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * Password rules (NIST SP 800-63B): length 10–256, no composition rules, not equal to the e-mail
 * or one of the most common passwords.
 */
export function passwordProblem(pw: string, email: string): string | null {
  if (pw.length < 10) return 'Use at least 10 characters.';
  if (pw.length > 256) return 'Use at most 256 characters.';
  const low = pw.toLowerCase();
  if (low === email.toLowerCase() || low === email.split('@')[0].toLowerCase()) return 'The password must not be your e-mail address.';
  if (COMMON.has(low)) return 'This password is too common.';
  return null;
}
const COMMON = new Set(['1234567890', 'password123', 'qwertyuiop', '1q2w3e4r5t', 'password12', 'iloveyou12', '0123456789', 'qwerty1234', 'abcdefghij', 'passw0rd123', 'welcome123', 'admin12345', 'letmein123']);
