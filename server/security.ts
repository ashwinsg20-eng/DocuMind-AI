/** Who is calling, and how often they may. */
import { createHash } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { getDocument, PasswordException } from 'pdfjs-dist/legacy/build/pdf.mjs';

export interface User {
  id: string;
  email: string;
  /** Whether the address was proven to belong to them. */
  confirmed: boolean;
}

/** Resolves a bearer token to its user, or null when it is not valid. */
export type Verify = (token: string) => Promise<User | null>;

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// Ids become folder names, so nothing but a UUID is accepted.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A service_role or secret key bypasses every Supabase rule and must never reach this app. */
export function isSecretKey(key: string) {
  if (key.startsWith('sb_secret_')) return true;
  try {
    return JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role === 'service_role';
  } catch {
    return false;
  }
}

/** Asks Supabase about the token. Returns null when authentication is not configured. */
export function supabaseVerifier(url?: string, anonKey?: string): Verify | null {
  if (!url || !anonKey) return null;
  if (isSecretKey(anonKey)) throw new Error('The Supabase key in .env is a secret key. Use the public publishable (or anon) key.');
  const known = new Map<string, { user: User; until: number }>();
  return async (token) => {
    const key = createHash('sha256').update(token).digest('hex');
    const hit = known.get(key);
    if (hit && hit.until > Date.now()) return hit.user;
    const res = await fetch(`${url.replace(/\/$/, '')}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
    }).catch(() => {
      throw new HttpError(503, 'Cannot reach the sign-in service');
    });
    if (res.status >= 500) throw new HttpError(503, 'The sign-in service is unavailable');
    if (!res.ok) return null;
    const body = (await res.json()) as { id?: string; email?: string; email_confirmed_at?: string };
    if (!body.id || !UUID.test(body.id)) return null;
    const user = { id: body.id, email: body.email ?? '', confirmed: Boolean(body.email_confirmed_at) };
    // Short, so a revoked session stops working soon after.
    if (known.size > 500) known.clear();
    known.set(key, { user, until: Date.now() + 30_000 });
    return user;
  };
}

/** A fixed one-minute window per key, kept in memory. */
export function limiter(max: number, windowMs = 60_000) {
  const seen = new Map<string, { count: number; reset: number }>();
  return (key: string) => {
    const now = Date.now();
    if (seen.size > 5000) for (const [k, v] of seen) if (v.reset <= now) seen.delete(k);
    let entry = seen.get(key);
    if (!entry || entry.reset <= now) seen.set(key, (entry = { count: 0, reset: now + windowMs }));
    if (++entry.count > max) throw new HttpError(429, 'Too many requests. Wait a minute and try again.');
  };
}

/** Puts the signed-in user on res.locals, or refuses the request. */
export function requireUser(verify: Verify | null, onUser: (user: User) => void) {
  const rejected = limiter(30);
  const requests = limiter(600);
  return async (req: Request, res: Response, next: NextFunction) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' });
    if (!verify) throw new HttpError(503, 'Sign-in is not configured. Add the Supabase settings to .env and restart.');
    const token = req.headers.authorization?.match(/^Bearer ([\w.~+/=-]{8,4096})$/)?.[1];
    const user = token ? await verify(token) : null;
    if (!user) {
      rejected(req.ip ?? '');
      throw new HttpError(401, 'Sign in to continue');
    }
    requests(user.id);
    onUser(user);
    res.locals.user = user;
    next();
  };
}

export const MAX_PAGES = 300;

/** Opens the upload, so that only a real, readable PDF of sensible length is stored. */
export async function checkPdf(data: Buffer): Promise<number> {
  if (data.subarray(0, 5).toString() !== '%PDF-') throw new HttpError(415, 'Only PDF files are supported');
  const task = getDocument({ data: new Uint8Array(data), verbosity: 0 });
  try {
    const pages = (await task.promise).numPages;
    if (pages > MAX_PAGES) throw new HttpError(413, `PDFs may have at most ${MAX_PAGES} pages`);
    return pages;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(415, error instanceof PasswordException ? 'Password-protected PDFs are not supported' : 'This file is not a readable PDF');
  } finally {
    await task.destroy();
  }
}
