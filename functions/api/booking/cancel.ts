// POST /api/booking/cancel { id, token }
import { safeEqual } from '../../../shared/normalize.ts';
import { json, originAllowed } from '../../lib/http.ts';

interface Env { DB?: D1Database; ALLOWED_ORIGIN?: string }

export const onRequestPost = async ({ request, env }: { request: Request; env: Env }) => {
  if (!env.DB) return json({ error: 'unavailable' }, 503);
  if (!originAllowed(request, env.ALLOWED_ORIGIN)) return json({ error: 'forbidden' }, 403);

  let body: { id?: string; token?: string };
  try { body = await request.json(); } catch { return json({ error: 'bad_request' }, 400); }
  const id = typeof body.id === 'string' ? body.id : '';
  const token = typeof body.token === 'string' ? body.token : '';
  if (!id || !token) return json({ error: 'bad_request' }, 400);

  const row = await env.DB.prepare(
    'SELECT id, manage_token, status, scheduled_at, payment_status FROM appointments WHERE id = ?1',
  ).bind(id).first<{ id: string; manage_token: string; status: string; scheduled_at: string; payment_status: string }>();
  if (!row) return json({ error: 'not_found' }, 404);
  if (!safeEqual(token, row.manage_token)) return json({ error: 'forbidden' }, 403);
  if (!['booked', 'pending_payment'].includes(row.status)) return json({ error: 'not_cancellable' }, 409);
  if (Date.parse(row.scheduled_at) <= Date.now()) return json({ error: 'too_late' }, 409);

  const nowIso = new Date().toISOString();
  await env.DB.prepare(
    "UPDATE appointments SET status = 'cancelled', updated_at = ?2 WHERE id = ?1",
  ).bind(id, nowIso).run();

  try {
    await env.DB.prepare(
      `INSERT OR IGNORE INTO events (event_id, name, schema_version, occurred_at, received_at, source,
         page_path, properties_json, consent_analytics, consent_marketing)
       VALUES (?1, 'appointment_cancelled', 1, ?2, ?2, 'server', '/reservar/', ?3, 0, 0)`,
    ).bind(crypto.randomUUID(), nowIso, JSON.stringify({ booking_id: id, by: 'customer' })).run();
  } catch { /* best-effort */ }

  return json({ ok: true, status: 'cancelled', refundManual: row.payment_status === 'paid' });
};
