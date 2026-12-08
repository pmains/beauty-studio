// First-party event collection endpoint (Cloudflare Pages Function).
// Browser events only; server-side conversions live in /api/admin/events.
import {
  SCHEMA_VERSION,
  metaEventName,
  validateBrowserEvent,
  type IncomingEvent,
} from '../../shared/events.ts';
import { coarseBrowserFamily, coarseDeviceCategory } from '../../shared/normalize.ts';
import { buildMetaUserData, metaConfigFromEnv, sendMetaEvent } from '../lib/meta.ts';
import { originAllowed } from '../lib/http.ts';

interface Env {
  DB?: D1Database;
  META_PIXEL_ID?: string;
  META_CAPI_TOKEN?: string;
  META_CAPI_ENABLED?: string;
  META_TEST_EVENT_CODE?: string;
  ALLOWED_ORIGIN?: string;
}

const MAX_BODY_BYTES = 16384;
const MAX_EVENTS = 20;
const POLICY_VERSION = '2026-12-03';

const str = (v: unknown, max = 300): string | null =>
  typeof v === 'string' && v.length > 0 ? v.slice(0, max) : null;

function readConsent(raw: unknown): { analytics: boolean; marketing: boolean } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return { analytics: r.analytics === true, marketing: r.marketing === true };
}

function readSession(raw: unknown): Record<string, string | null> {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    landing_path: str(r.landingPath, 512),
    referrer: str(r.referrer, 512),
    utm_source: str(r.utmSource),
    utm_medium: str(r.utmMedium),
    utm_campaign: str(r.utmCampaign),
    utm_content: str(r.utmContent),
    utm_term: str(r.utmTerm),
    fbclid: str(r.fbclid),
    gclid: str(r.gclid),
    ttclid: str(r.ttclid),
    fbp: str(r.fbp),
    fbc: str(r.fbc),
    language: str(r.language, 20),
  };
}

export const onRequestPost = async (context: { request: Request; env: Env; waitUntil: (p: Promise<unknown>) => void }) => {
  const { request, env, waitUntil } = context;
  const noStore = { 'cache-control': 'no-store' };

  if (!originAllowed(request, env.ALLOWED_ORIGIN)) return new Response(null, { status: 403, headers: noStore });

  let body: Record<string, unknown>;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return new Response(null, { status: 204, headers: noStore });
    body = JSON.parse(text);
    if (!body || typeof body !== 'object') throw new Error('invalid body');
  } catch {
    return new Response(null, { status: 204, headers: noStore });
  }

  const visitorId = str(body.visitorId, 64);
  const sessionId = str(body.sessionId, 64);
  if (!visitorId || !sessionId) return new Response(null, { status: 204, headers: noStore });

  const consent = readConsent(body.consent);
  const session = readSession(body.session);
  const rawEvents = Array.isArray(body.events) ? body.events.slice(0, MAX_EVENTS) : [];

  const now = Date.now();
  const accepted: IncomingEvent[] = [];
  for (const raw of rawEvents) {
    const result = validateBrowserEvent(raw, now);
    if (!result.ok) continue;
    // Consent gate: without analytics consent, only the consent record itself may be accepted.
    if (!consent.analytics && result.value.name !== 'consent_updated') continue;
    accepted.push(result.value);
  }

  const db = env.DB;
  if (!db) {
    console.error('collect: DB binding missing');
    return new Response(null, { status: 204, headers: noStore });
  }

  const nowIso = new Date(now).toISOString();
  const ua = request.headers.get('User-Agent') ?? '';
  const country = (request as Request & { cf?: { country?: string } }).cf?.country ?? null;
  const device = coarseDeviceCategory(ua);
  const browser = coarseBrowserFamily(ua);
  const consentUpdatedAt = accepted.some((e) => e.name === 'consent_updated') ? nowIso : null;

  const statements: D1PreparedStatement[] = [];

  statements.push(db.prepare(
    `INSERT INTO visitors (id, first_seen_at, last_seen_at, country, locale, device_category, consent_analytics, consent_marketing, consent_updated_at)
     VALUES (?1, ?2, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
     ON CONFLICT(id) DO UPDATE SET
       last_seen_at = excluded.last_seen_at,
       consent_analytics = excluded.consent_analytics,
       consent_marketing = excluded.consent_marketing,
       consent_updated_at = CASE
         WHEN visitors.consent_analytics <> excluded.consent_analytics
           OR visitors.consent_marketing <> excluded.consent_marketing
         THEN excluded.consent_updated_at
         ELSE visitors.consent_updated_at END`,
  ).bind(
    visitorId, nowIso, country, session.language, device,
    consent.analytics ? 1 : 0, consent.marketing ? 1 : 0, consentUpdatedAt,
  ));

  // Marketing identifiers are only retained with marketing consent.
  const retainMarketingIds = consent.marketing;
  statements.push(db.prepare(
    `INSERT INTO sessions (id, visitor_id, started_at, last_seen_at, landing_path, referrer,
       utm_source, utm_medium, utm_campaign, utm_content, utm_term,
       fbclid, gclid, ttclid, fbp, fbc, device_category, browser_family, language)
     VALUES (?1, ?2, ?3, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
     ON CONFLICT(id) DO UPDATE SET last_seen_at = excluded.last_seen_at`,
  ).bind(
    sessionId, visitorId, nowIso, session.landing_path, session.referrer,
    session.utm_source, session.utm_medium, session.utm_campaign, session.utm_content, session.utm_term,
    retainMarketingIds ? session.fbclid : null,
    retainMarketingIds ? session.gclid : null,
    retainMarketingIds ? session.ttclid : null,
    retainMarketingIds ? session.fbp : null,
    retainMarketingIds ? session.fbc : null,
    device, browser, session.language,
  ));

  for (const event of accepted) {
    statements.push(db.prepare(
      `INSERT OR IGNORE INTO events (event_id, name, schema_version, occurred_at, received_at, source,
         visitor_id, session_id, page_path, service, properties_json, consent_analytics, consent_marketing)
       VALUES (?1, ?2, ?3, ?4, ?5, 'browser', ?6, ?7, ?8, ?9, ?10, ?11, ?12)`,
    ).bind(
      event.eventId, event.name, SCHEMA_VERSION, event.ts, nowIso,
      visitorId, sessionId, event.page ?? null,
      typeof event.props?.service === 'string' ? event.props.service : null,
      JSON.stringify(event.props ?? {}),
      consent.analytics ? 1 : 0, consent.marketing ? 1 : 0,
    ));
  }

  if (accepted.some((e) => e.name === 'consent_updated')) {
    for (const category of ['analytics', 'marketing'] as const) {
      statements.push(db.prepare(
        `INSERT INTO consents (visitor_id, category, granted, basis, policy_version, created_at)
         VALUES (?1, ?2, ?3, 'consent_banner', ?4, ?5)`,
      ).bind(visitorId, category, consent[category] ? 1 : 0, POLICY_VERSION, nowIso));
    }
  }

  try {
    await db.batch(statements);
  } catch (err) {
    console.error('collect: db write failed', String(err).slice(0, 300));
    return new Response(null, { status: 204, headers: noStore });
  }

  // Platform forwarding (Phase 3). Skipped unless marketing consent AND adapter enabled.
  if (consent.marketing) {
    const metaCfg = metaConfigFromEnv(env as unknown as Record<string, unknown>);
    if (metaCfg.enabled) {
      const url = request.url;
      const userData = await buildMetaUserData({
        externalId: visitorId,
        fbp: session.fbp ?? undefined,
        fbc: session.fbc ?? undefined,
        clientIp: request.headers.get('CF-Connecting-IP') ?? undefined,
        clientUserAgent: ua,
      });
      const jobs = accepted
        .map((event) => ({ event, metaName: metaEventName(event.name) }))
        .filter((x): x is { event: IncomingEvent; metaName: string } => Boolean(x.metaName))
        .map(async ({ event, metaName }) => {
          const result = await sendMetaEvent(metaCfg, {
            eventName: metaName,
            eventId: event.eventId,
            eventTime: Math.floor(Date.parse(event.ts) / 1000),
            eventSourceUrl: url,
            userData,
            customData: event.props,
          });
          try {
            await db.prepare(
              `INSERT INTO event_delivery_log (event_id, platform, status, attempts, response_code, error, created_at)
               VALUES (?1, 'meta', ?2, 1, ?3, ?4, ?5)`,
            ).bind(event.eventId, result.status, 'code' in result ? result.code : null, 'error' in result ? result.error ?? null : null, new Date().toISOString()).run();
          } catch {
            // delivery logging must never break ingestion
          }
        });
      waitUntil(Promise.all(jobs));
    }
  }

  return new Response(null, { status: 204, headers: noStore });
};

export const onRequestGet = async () => new Response(null, { status: 405, headers: { allow: 'POST' } });
