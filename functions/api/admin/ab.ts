// A/B homepage performance summary (admin only).
// Traffic metrics come from first-party events (analytics-consented visitors);
// bookings come from the appointments table (all bookings, consent-independent).
import { isAdminRequest, type AdminEnv } from '../../lib/admin-auth.ts';
import { json } from '../../lib/http.ts';

type Env = AdminEnv & { DB?: D1Database };

type ApptAgg = { variant: string; bookings: number; paid: number; attended: number; cancelled: number };
type ViewAgg = { variant: string; views: number; visitors: number };
type CtaAgg = { variant: string; clicks: number };
type ReservarAgg = { variant: string; visitors: number; views: number };
type EngAgg = { variant: string; n: number; avg_seconds: number | null; avg_scroll: number | null };
type WhatsAgg = { variant: string; n: number };
type HitsAgg = { landing: string; hits: number };

const LABELS: Record<string, string> = {
  control: 'Actual (control)',
  a: 'Variante A · Reserva directa',
  b: 'Variante B · Elige tu servicio',
  '': 'Sin variante',
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const LANDING = "('/','/alternates/a/','/alternates/b/')";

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

  const db = env.DB;
  const [appts, views, cta, reservar, eng, whats, hits] = await Promise.all([
    db.prepare(
      `SELECT COALESCE(ab_variant, '') AS variant,
              COUNT(*) AS bookings,
              SUM(CASE WHEN payment_status = 'paid' THEN 1 ELSE 0 END) AS paid,
              SUM(CASE WHEN status = 'attended' THEN 1 ELSE 0 END) AS attended,
              SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled
       FROM appointments
       WHERE created_at >= ?1 AND created_at < ?2
       GROUP BY COALESCE(ab_variant, '')`,
    ).bind(startIso, endDate).all<ApptAgg>(),
    db.prepare(
      `SELECT COALESCE(json_extract(properties_json, '$.ab_variant'), '') AS variant,
              COUNT(*) AS views,
              COUNT(DISTINCT visitor_id) AS visitors
       FROM events
       WHERE name = 'page_view' AND page_path IN ${LANDING}
         AND occurred_at >= ?1 AND occurred_at < ?2
       GROUP BY 1`,
    ).bind(startIso, endDate).all<ViewAgg>(),
    db.prepare(
      `SELECT COALESCE(json_extract(properties_json, '$.ab_variant'), '') AS variant,
              COUNT(*) AS clicks
       FROM events
       WHERE name = 'booking_cta_click' AND occurred_at >= ?1 AND occurred_at < ?2
       GROUP BY 1`,
    ).bind(startIso, endDate).all<CtaAgg>(),
    db.prepare(
      `SELECT COALESCE(json_extract(properties_json, '$.ab_variant'), '') AS variant,
              COUNT(DISTINCT visitor_id) AS visitors,
              COUNT(*) AS views
       FROM events
       WHERE name = 'page_view' AND page_path LIKE '/reservar%'
         AND occurred_at >= ?1 AND occurred_at < ?2
       GROUP BY 1`,
    ).bind(startIso, endDate).all<ReservarAgg>(),
    db.prepare(
      `SELECT COALESCE(json_extract(properties_json, '$.ab_variant'), '') AS variant,
              COUNT(*) AS n,
              AVG(CAST(json_extract(properties_json, '$.seconds') AS REAL)) AS avg_seconds,
              AVG(CAST(json_extract(properties_json, '$.scroll_pct') AS REAL)) AS avg_scroll
       FROM events
       WHERE name = 'page_engagement' AND page_path IN ${LANDING}
         AND occurred_at >= ?1 AND occurred_at < ?2
       GROUP BY 1`,
    ).bind(startIso, endDate).all<EngAgg>(),
    db.prepare(
      `SELECT COALESCE(json_extract(properties_json, '$.ab_variant'), '') AS variant,
              COUNT(*) AS n
       FROM events
       WHERE name = 'whatsapp_click' AND occurred_at >= ?1 AND occurred_at < ?2
       GROUP BY 1`,
    ).bind(startIso, endDate).all<WhatsAgg>(),
    db.prepare(
      `SELECT landing, SUM(hits) AS hits
       FROM page_hits
       WHERE day >= ?1 AND day <= ?2
       GROUP BY landing`,
    ).bind(from, to).all<HitsAgg>(),
  ]);

  type Bucket = {
    key: string; label: string; landingHits: number; visitors: number; pageViews: number;
    avgSeconds: number | null; avgScroll: number | null;
    bookingClicks: number; reservarVisitors: number; whatsappClicks: number;
    bookings: number; paid: number; attended: number; cancelled: number;
  };
  const buckets = new Map<string, Bucket>();
  for (const key of ['control', 'a', 'b', '']) {
    buckets.set(key, {
      key, label: LABELS[key] ?? key,
      landingHits: 0, visitors: 0, pageViews: 0, avgSeconds: null, avgScroll: null,
      bookingClicks: 0, reservarVisitors: 0, whatsappClicks: 0,
      bookings: 0, paid: 0, attended: 0, cancelled: 0,
    });
  }
  const bucketFor = (variant: string): Bucket => buckets.get(variant) ?? buckets.get('')!;

  for (const row of appts.results ?? []) {
    const b = bucketFor(row.variant);
    b.bookings = Number(row.bookings) || 0;
    b.paid = Number(row.paid) || 0;
    b.attended = Number(row.attended) || 0;
    b.cancelled = Number(row.cancelled) || 0;
  }
  for (const row of views.results ?? []) {
    const b = bucketFor(row.variant);
    b.pageViews = Number(row.views) || 0;
    b.visitors = Number(row.visitors) || 0;
  }
  for (const row of cta.results ?? []) {
    bucketFor(row.variant).bookingClicks = Number(row.clicks) || 0;
  }
  for (const row of reservar.results ?? []) {
    bucketFor(row.variant).reservarVisitors = Number(row.visitors) || 0;
  }
  for (const row of eng.results ?? []) {
    const b = bucketFor(row.variant);
    b.avgSeconds = row.avg_seconds === null ? null : Math.round(Number(row.avg_seconds) * 10) / 10;
    b.avgScroll = row.avg_scroll === null ? null : Math.round(Number(row.avg_scroll));
  }
  for (const row of whats.results ?? []) {
    bucketFor(row.variant).whatsappClicks = Number(row.n) || 0;
  }
  for (const row of hits.results ?? []) {
    bucketFor(row.landing).landingHits = Number(row.hits) || 0;
  }

  const order = ['control', 'a', 'b', ''];
  const variants = order
    .map((k) => buckets.get(k)!)
    .filter((v) => v.key !== '' || v.bookings || v.pageViews || v.whatsappClicks || v.bookingClicks || v.reservarVisitors || v.landingHits);

  return json({ range: { from, to }, variants });
};

export const onRequestPost = async () => json({ error: 'method_not_allowed' }, 405);
