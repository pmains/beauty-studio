// POST /api/admin/login {username, password} -> HttpOnly session cookie
import { findAdminUser, issueSession, sessionCookie, verifyPasswordHash, type AdminEnv } from '../../lib/admin-auth.ts';
import { json, originAllowed } from '../../lib/http.ts';

type Env = AdminEnv & { ALLOWED_ORIGIN?: string };

export const onRequestPost = async ({ request, env, waitUntil }: { request: Request; env: Env; waitUntil?: (p: Promise<unknown>) => void }) => {
  if (!originAllowed(request, env.ALLOWED_ORIGIN)) return json({ error: 'forbidden' }, 403);
  let body: { username?: string; password?: string };
  try { body = await request.json(); } catch { return json({ error: 'bad_request' }, 400); }
  const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  // Constant-ish delay to blunt trivial brute force; pair with a WAF rate limit in production.
  await new Promise((r) => setTimeout(r, 250));
  if (!username || !password) return json({ error: 'invalid' }, 401);

  const user = await findAdminUser(env.DB, username);
  const ok = user && user.disabled !== 1 ? await verifyPasswordHash(user.password_hash, password) : false;
  if (!ok || !user) return json({ error: 'invalid' }, 401);

  const session = await issueSession(env, user.username);
  if (!session) return json({ error: 'unavailable' }, 503);
  const secure = new URL(request.url).protocol === 'https:';
  const touch = env.DB!
    .prepare('UPDATE admin_users SET last_login_at = ?2 WHERE username = ?1')
    .bind(user.username, new Date().toISOString())
    .run()
    .catch(() => {});
  if (waitUntil) waitUntil(touch);

  return new Response(JSON.stringify({ ok: true, username: user.username, displayName: user.display_name, role: user.role }), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'set-cookie': sessionCookie(session, secure),
    },
  });
};

export const onRequestGet = async () => new Response(null, { status: 405, headers: { allow: 'POST' } });
