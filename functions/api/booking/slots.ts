// GET /api/booking/slots?date=YYYY-MM-DD&service=<slug>[&item=<name>]
import {
  CATEGORY_DURATIONS,
  MAX_DAYS_AHEAD,
  addDays,
  durationFor,
  limaDateString,
  limaMinutesOf,
  parseDateString,
  slotsForDate,
  toUtcIso,
} from '../../../shared/booking.ts';
import { findItem, hasCategory } from '../../lib/catalog.ts';
import { json } from '../../lib/http.ts';
import { expirePendingBookings } from '../../lib/booking-db.ts';

interface Env { DB?: D1Database }

export const onRequestGet = async ({ request, env }: { request: Request; env: Env }) => {
  if (!env.DB) return json({ error: 'unavailable' }, 503);
  const url = new URL(request.url);
  const date = url.searchParams.get('date') ?? '';
  const slug = url.searchParams.get('service') ?? '';
  const item = url.searchParams.get('item') ?? '';

  if (!parseDateString(date)) return json({ error: 'bad_date' }, 400);

  // Service is optional: without it, show a generic 60-minute availability window.
  let duration = 60;
  if (slug) {
    if (!hasCategory(slug)) return json({ error: 'bad_service' }, 400);
    duration = CATEGORY_DURATIONS[slug] ?? 60;
    if (item) {
      const found = findItem(slug, item);
      if (!found) return json({ error: 'bad_item' }, 400);
      duration = durationFor(slug, item);
    }
  }

  await expirePendingBookings(env.DB).catch(() => 0);

  const today = limaDateString();
  if (date < today || date > addDays(today, MAX_DAYS_AHEAD)) {
    return json({ date, durationMinutes: duration, slots: [] });
  }

  const blocked = await env.DB.prepare('SELECT 1 AS b FROM blocked_dates WHERE date = ?1').bind(date).first();
  if (blocked) return json({ date, durationMinutes: duration, blocked: true, slots: [] });

  const from = toUtcIso(date, 0);
  const to = toUtcIso(addDays(date, 1), 0);
  const rows = await env.DB.prepare(
    `SELECT scheduled_at, duration_minutes FROM appointments
     WHERE status IN ('booked','pending_payment','attended')
       AND scheduled_at >= ?1 AND scheduled_at < ?2`,
  ).bind(from, to).all<{ scheduled_at: string; duration_minutes: number }>();

  const busy = (rows.results ?? []).map((r) => {
    const start = limaMinutesOf(r.scheduled_at);
    return { start, end: start + (r.duration_minutes || 60) };
  });

  return json({ date, durationMinutes: duration, slots: slotsForDate(date, duration, busy) });
};
