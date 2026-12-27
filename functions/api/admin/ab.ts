// A/B homepage performance summary (admin only).
// Traffic metrics come from first-party events (analytics-consented visitors);
// bookings come from the appointments table (all bookings, consent-independent).
import { isAdminRequest, type AdminEnv } from '../../lib/admin-auth.ts';
import { json } from '../../lib/http.ts';

type Env = AdminEnv & { DB?: D1Database };

type ApptAgg = { variant: string; bookings: number; paid: number; attended: number; cancelled: number };
type EventAgg = { variant: string; name: string; n: number; visitors: number };

const LABELS: Record<string, string> = {
  control: 'Actual (control)',
  a: 'Variante A · Reserva directa',
  b: 'Variante B · Elige tu servicio',
  '': 'Sin variante',
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const onRequestGet = async ({ request, env }: { request: Request; env: Env }) => {
  if (!env.DB) return json({ error: 'unavailable' }, 503);
  if (!(await isAdminRequest(env, request))) return json({ error: 'unauthorized' }, 401);

  const url = new URL(request.url);
  const today = new Date().toISOString().slice(0, 10);
  const defaultFrom = new Date(Date.now() - 29 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const fromParam = url.searchParams.get('from') ?? '';
  const toParam = url.searchParams.get('to') ?? '';
  const from = DATE_RE.test(fromParam) ? fromParam : defaultFrom;
  const to = DATE_RE.test(toParam) ? toParam : today;
  const startIso = from + 'T00:00:00.000Z';
  const endDate = new Date(Date.parse(to + 'T00:00:00.000Z') + 24 * 60 * 60 * 1000).toISOString();

  const appts = await env.DB.prepare(
    `SELECT COALESCE(ab_variant, '') AS variant,
            COUNT(*) AS bookings,
            SUM(CASE WHEN payment_status = 'paid' THEN 1 ELSE 0 END) AS paid,
            SUM(CASE WHEN status = 'attended' THEN 1 ELSE 0 END) AS attended,
            SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled
     FROM appointments
     WHERE created_at >= ?1 AND created_at < ?2
     GROUP BY COALESCE(ab_variant, '')`,
  ).bind(startIso, endDate).all<ApptAgg>();

  const events = await env.DB.prepare(
    `SELECT COALESCE(json_extract(properties_json, '$.ab_variant'), '') AS variant,
            name,
            COUNT(*) AS n,
            COUNT(DISTINCT visitor_id) AS visitors
     FROM events
     WHERE name IN ('page_view', 'whatsapp_click')
       AND occurred_at >= ?1 AND occurred_at < ?2
     GROUP BY 1, 2`,
  ).bind(startIso, endDate).all<EventAgg>();

  const buckets = new Map<string, {
    key: string; label: string; visitors: number; pageViews: number; whatsappClicks: number;
    bookings: number; paid: number; attended: number; cancelled: number;
  }>();
  for (const key of ['control', 'a', 'b', '']) {
    buckets.set(key, {
      key, label: LABELS[key] ?? key,
      visitors: 0, pageViews: 0, whatsappClicks: 0,
      bookings: 0, paid: 0, attended: 0, cancelled: 0,
    });
  }

  for (const row of appts.results ?? []) {
    const b = buckets.get(row.variant) ?? buckets.get('')!;
    b.bookings = Number(row.bookings) || 0;
    b.paid = Number(row.paid) || 0;
    b.attended = Number(row.attended) || 0;
    b.cancelled = Number(row.cancelled) || 0;
  }
  for (const row of events.results ?? []) {
    const b = buckets.get(row.variant) ?? buckets.get('')!;
    if (row.name === 'page_view') {
      b.pageViews = Number(row.n) || 0;
      b.visitors = Math.max(b.visitors, Number(row.visitors) || 0);
    } else if (row.name === 'whatsapp_click') {
      b.whatsappClicks = Number(row.n) || 0;
    }
  }

  const order = ['control', 'a', 'b', ''];
  const variants = order.map((k) => buckets.get(k)!).filter((v) => v.key !== '' || v.bookings || v.pageViews || v.whatsappClicks);

  return json({ range: { from, to }, variants });
};

export const onRequestPost = async () => json({ error: 'method_not_allowed' }, 405);
