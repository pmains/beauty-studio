// Server-to-server event ingestion (bookings, attendance, purchases).
// Requires Authorization: Bearer $EVENT_API_TOKEN. Never exposed to browsers.
import { SCHEMA_VERSION, isValidEventName, sanitizeProps } from '../../../shared/events.ts';
import { safeEqual } from '../../../shared/normalize.ts';

interface Env {
  DB?: D1Database;
  EVENT_API_TOKEN?: string;
}

const str = (v: unknown, max = 300): string | null =>
  typeof v === 'string' && v.length > 0 ? v.slice(0, max) : null;

export const onRequestPost = async ({ request, env }: { request: Request; env: Env }) => {
  const auth = request.headers.get('Authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!env.EVENT_API_TOKEN || !token || !safeEqual(token, env.EVENT_API_TOKEN)) {
    return new Response(null, { status: 401 });
  }
  if (!env.DB) return new Response(null, { status: 503 });

  let body: { events?: unknown[]; customerId?: string };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'invalid_json' }, { status: 400 });
  }

  const items = Array.isArray(body.events) ? body.events.slice(0, 50) : [];
  const nowIso = new Date().toISOString();
  const accepted: Array<Record<string, unknown>> = [];
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    if (typeof r.eventId !== 'string' || !/^[0-9a-f-]{36}$/i.test(r.eventId)) continue;
    if (!isValidEventName(r.name, 'server')) continue;
    if (typeof r.ts !== 'string' || Number.isNaN(Date.parse(r.ts))) continue;
    accepted.push({
      eventId: r.eventId,
      name: r.name,
      ts: new Date(r.ts).toISOString(),
      page: str(r.page, 512),
      service: str(r.service),
      props: sanitizeProps(r.props),
    });
  }

  const statements = accepted.map((e) =>
    env.DB!.prepare(
      `INSERT OR IGNORE INTO events (event_id, name, schema_version, occurred_at, received_at, source,
         customer_id, page_path, service, properties_json, consent_analytics, consent_marketing)
       VALUES (?1, ?2, ?3, ?4, ?5, 'server', ?6, ?7, ?8, ?9, 0, 1)`,
    ).bind(
      e.eventId as string, e.name as string, SCHEMA_VERSION, e.ts as string, nowIso,
      str(body.customerId, 64), e.page, e.service, JSON.stringify(e.props),
    ),
  );

  if (statements.length > 0) await env.DB.batch(statements);
  return Response.json({ accepted: statements.length, dropped: items.length - statements.length });
};

export const onRequestGet = async () => new Response(null, { status: 405 });
