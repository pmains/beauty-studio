// Admin booking management. Authorization: Bearer $EVENT_API_TOKEN
import { isAdminRequest, type AdminEnv } from '../../lib/admin-auth.ts';
import { json } from '../../lib/http.ts';

type Env = AdminEnv & { DB?: D1Database }

type Row = {
  id: string; service: string; service_item: string; scheduled_at: string; duration_minutes: number;
  status: string; price_pen: number; payment_status: string; payment_reference: string | null;
  customer_name: string; customer_phone_e164: string; customer_email: string | null; notes: string | null;
  created_at: string; ab_variant?: string | null;
};

async function insertEvent(db: D1Database, name: string, props: Record<string, unknown>) {
  const nowIso = new Date().toISOString();
  await db.prepare(
    `INSERT OR IGNORE INTO events (event_id, name, schema_version, occurred_at, received_at, source,
       page_path, properties_json, consent_analytics, consent_marketing)
     VALUES (?1, ?2, 1, ?3, ?3, 'server', '/admin/', ?4, 0, 0)`,
  ).bind(crypto.randomUUID(), name, nowIso, JSON.stringify(props)).run();
}

export const onRequestGet = async ({ request, env }: { request: Request; env: Env }) => {
  if (!env.DB) return json({ error: 'unavailable' }, 503);
  if (!(await isAdminRequest(env, request))) return json({ error: 'unauthorized' }, 401);
  const url = new URL(request.url);
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  const fromParam = url.searchParams.get('from') ?? '';
  const toParam = url.searchParams.get('to') ?? '';
  const from = dateRe.test(fromParam) ? fromParam : new Date().toISOString().slice(0, 10);
  const to = dateRe.test(toParam) ? toParam : '2999-12-31';
  const rows = await env.DB.prepare(
    `SELECT id, service, service_item, scheduled_at, duration_minutes, status, price_pen,
            payment_status, payment_reference, customer_name, customer_phone_e164, customer_email,
            notes, marketing_opt_in, created_at, ab_variant
     FROM appointments WHERE scheduled_at >= ?1 AND scheduled_at < ?2
     ORDER BY scheduled_at ASC LIMIT 500`,
  ).bind(from, to + 'T99').all<Row>();
  return json({ appointments: rows.results ?? [] });
};

export const onRequestPost = async ({ request, env }: { request: Request; env: Env }) => {
  if (!env.DB) return json({ error: 'unavailable' }, 503);
  if (!(await isAdminRequest(env, request))) return json({ error: 'unauthorized' }, 401);
  let body: { id?: string; action?: string; paymentReference?: string };
  try { body = await request.json(); } catch { return json({ error: 'bad_request' }, 400); }
  const id = typeof body.id === 'string' ? body.id : '';
  const action = typeof body.action === 'string' ? body.action : '';
  if (!id || !action) return json({ error: 'bad_request' }, 400);

  const row = await env.DB.prepare(
    'SELECT id, status, payment_status, price_pen, service, ab_variant FROM appointments WHERE id = ?1',
  ).bind(id).first<{ id: string; status: string; payment_status: string; price_pen: number | null; service: string | null; ab_variant: string | null }>();
  if (!row) return json({ error: 'not_found' }, 404);

  const nowIso = new Date().toISOString();
  const db = env.DB;

  if (action === 'confirm_payment') {
    const ref = typeof body.paymentReference === 'string' ? body.paymentReference.slice(0, 100) : null;
    await db.prepare(
      `UPDATE appointments SET status = 'booked', payment_status = 'paid', payment_reference = ?2, updated_at = ?3
       WHERE id = ?1`,
    ).bind(id, ref, nowIso).run();
    await insertEvent(db, 'booking_complete', {
      booking_id: id, service: row.service, price_pen: row.price_pen,
      ...(row.ab_variant ? { ab_variant: row.ab_variant } : {}),
    });
  } else if (action === 'mark_attended') {
    await db.prepare(
      "UPDATE appointments SET status = 'attended', updated_at = ?2 WHERE id = ?1",
    ).bind(id, nowIso).run();
    await insertEvent(db, 'appointment_attended', {
      booking_id: id, service: row.service, price_pen: row.price_pen,
      ...(row.ab_variant ? { ab_variant: row.ab_variant } : {}),
    });
  } else if (action === 'no_show') {
    await db.prepare(
      "UPDATE appointments SET status = 'no_show', updated_at = ?2 WHERE id = ?1",
    ).bind(id, nowIso).run();
  } else if (action === 'cancel') {
    await db.prepare(
      "UPDATE appointments SET status = 'cancelled', updated_at = ?2 WHERE id = ?1",
    ).bind(id, nowIso).run();
    await insertEvent(db, 'appointment_cancelled', { booking_id: id, by: 'studio' });
  } else {
    return json({ error: 'bad_action' }, 400);
  }

  const updated = await db.prepare(
    `SELECT id, service, service_item, scheduled_at, duration_minutes, status, price_pen,
            payment_status, payment_reference, customer_name, customer_phone_e164, customer_email, notes
     FROM appointments WHERE id = ?1`,
  ).bind(id).first();
  return json({ ok: true, appointment: updated });
};
