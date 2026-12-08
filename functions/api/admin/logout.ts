// POST /api/admin/logout -> clears the session cookie
import { ADMIN_COOKIE } from '../../lib/admin-auth.ts';
import { json, originAllowed } from '../../lib/http.ts';

export const onRequestPost = async ({ request, env }: { request: Request; env: { ALLOWED_ORIGIN?: string } }) => {
  if (!originAllowed(request, env.ALLOWED_ORIGIN)) return json({ error: 'forbidden' }, 403);
  const secure = new URL(request.url).protocol === 'https:';
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'set-cookie': [ADMIN_COOKIE + '=', 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=0', ...(secure ? ['Secure'] : [])].join('; '),
    },
  });
};
