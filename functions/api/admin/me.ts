// GET /api/admin/me -> current session identity
import { sessionUser, type AdminEnv } from '../../lib/admin-auth.ts';
import { json } from '../../lib/http.ts';

type Env = AdminEnv & { DB?: D1Database };

export const onRequestGet = async ({ request, env }: { request: Request; env: Env }) => {
  const username = await sessionUser(env, request);
  if (!username) return json({ error: 'unauthorized' }, 401);
  let displayName = username;
  if (env.DB) {
    const row = await env.DB.prepare('SELECT display_name FROM admin_users WHERE username = ?1').bind(username).first<{ display_name: string }>();
    if (row) displayName = row.display_name;
  }
  return json({ username, displayName });
};
