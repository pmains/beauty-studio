// Admin authentication: username+password (PBKDF2) -> HMAC-signed HttpOnly session cookie.
// Machine-to-machine auth keeps using EVENT_API_TOKEN (bearer).
import { safeEqual } from '../../shared/normalize.ts';

export interface AdminEnv {
  ADMIN_SESSION_SECRET?: string;
  EVENT_API_TOKEN?: string;
  DB?: D1Database;
}

export interface AdminUserRow {
  username: string;
  password_hash: string;
  display_name: string;
  role: string;
  disabled: number;
}

export const ADMIN_COOKIE = 'np_admin';
const TTL_SECONDS = 12 * 60 * 60;
const PBKDF2_ITERATIONS = 100_000;

// --- Password hashing (format: pbkdf2$iter$saltB64$hashB64) ---
async function pbkdf2Bits(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations, hash: 'SHA-256' },
    key,
    256,
  );
  return new Uint8Array(bits);
}

function b64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

function unb64(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
}

export async function hashPassword(password: string, iterations = PBKDF2_ITERATIONS): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2Bits(password, salt, iterations);
  return `pbkdf2$${iterations}$${b64(salt)}$${b64(hash)}`;
}

export async function verifyPasswordHash(stored: string, password: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations < 1000) return false;
  try {
    const salt = unb64(parts[2]!);
    const expected = unb64(parts[3]!);
    const actual = await pbkdf2Bits(password, salt, iterations);
    if (actual.length !== expected.length) return false;
    return safeEqual(b64(actual), b64(expected));
  } catch {
    return false;
  }
}

export async function findAdminUser(db: D1Database | undefined, username: string): Promise<AdminUserRow | null> {
  if (!db) return null;
  const row = await db.prepare(
    'SELECT username, password_hash, display_name, role, disabled FROM admin_users WHERE username = ?1',
  ).bind(username).first<AdminUserRow>();
  return row ?? null;
}

// --- Sessions ---
async function hmacHex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function issueSession(env: AdminEnv, username: string, now = Date.now()): Promise<string | null> {
  if (!env.ADMIN_SESSION_SECRET) return null;
  const exp = Math.floor(now / 1000) + TTL_SECONDS;
  const payload = exp + '.' + btoa(username);
  const sig = await hmacHex(env.ADMIN_SESSION_SECRET, payload);
  return payload + '.' + sig;
}

export async function verifySession(env: AdminEnv, value: string | undefined, now = Date.now()): Promise<string | null> {
  if (!env.ADMIN_SESSION_SECRET || !value) return null;
  const parts = value.split('.');
  if (parts.length !== 3) return null;
  const [expRaw, userB64, sig] = parts as [string, string, string];
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp * 1000 < now) return null;
  const expected = await hmacHex(env.ADMIN_SESSION_SECRET, expRaw + '.' + userB64);
  if (!safeEqual(sig, expected)) return null;
  try { return atob(userB64); } catch { return null; }
}

export function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get('cookie') ?? '';
  const match = header.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return match ? decodeURIComponent(match[1]!) : undefined;
}

export function sessionCookie(value: string, secure: boolean, maxAge = TTL_SECONDS): string {
  return [
    `${ADMIN_COOKIE}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAge}`,
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

/** True for a valid admin session cookie or machine bearer token. */
export async function isAdminRequest(env: AdminEnv, request: Request): Promise<boolean> {
  const auth = request.headers.get('Authorization') ?? '';
  if (env.EVENT_API_TOKEN && auth.startsWith('Bearer ') && safeEqual(auth.slice(7), env.EVENT_API_TOKEN)) return true;
  return (await verifySession(env, readCookie(request, ADMIN_COOKIE))) !== null;
}

/** Username from a valid session cookie, or null. */
export async function sessionUser(env: AdminEnv, request: Request): Promise<string | null> {
  return verifySession(env, readCookie(request, ADMIN_COOKIE));
}
