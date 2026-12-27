// POST /api/booking/create
import {
  BOOKING_PAYMENT,
  MAX_ACTIVE_PER_IP_HOUR,
  MAX_DAYS_AHEAD,
  addDays,
  durationFor,
  limaDateString,
  limaMinutesOf,
  parseDateString,
  toUtcIso,
  validateSlot,
} from '../../../shared/booking.ts';
import { normalizeEmail, normalizePhoneE164, safeEqual, sha256Hex } from '../../../shared/normalize.ts';
import { findItem } from '../../lib/catalog.ts';
import { expirePendingBookings } from '../../lib/booking-db.ts';
import { clientIp, json, originAllowed } from '../../lib/http.ts';
import { verifyTurnstile, type TurnstileEnv } from '../../lib/turnstile.ts';
import { sendBookingNotification, type NotifyEnv } from '../../lib/notify.ts';

interface Env extends TurnstileEnv, NotifyEnv {
  DB?: D1Database;
  EVENT_API_TOKEN?: string;
  IP_PEPPER?: string;
  ALLOWED_ORIGIN?: string;
  META_CAPI_ENABLED?: string;
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function manageToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const onRequestPost = async ({ request, env, waitUntil }: { request: Request; env: Env; waitUntil?: (p: Promise<unknown>) => void }) => {
  if (!env.DB) return json({ error: 'unavailable' }, 503);
  if (!originAllowed(request, env.ALLOWED_ORIGIN)) return json({ error: 'forbidden' }, 403);

  let body: Record<string, unknown>;
  try {
    const text = await request.text();
    if (text.length > 8192) return json({ error: 'too_large' }, 413);
    body = JSON.parse(text);
  } catch {
    return json({ error: 'bad_request' }, 400);
  }

  // Bot traps: hidden honeypot + minimum form-fill time.
  if (str(body.website, 100)) return json({ error: 'rejected' }, 400);
  const startedAt = typeof body.startedAt === 'number' ? body.startedAt : 0;
  const elapsed = Date.now() - startedAt;
  if (!startedAt || elapsed < 1200 || elapsed > 3 * 60 * 60 * 1000) return json({ error: 'rejected' }, 400);

  const captcha = await verifyTurnstile(env, str(body.turnstileToken, 2048) || undefined, clientIp(request));
  if (captcha === 'misconfigured') return json({ error: 'captcha_unavailable' }, 503);
  if (captcha !== 'ok') return json({ error: 'captcha' }, 400);

  const slug = str(body.service, 60);
  const itemName = str(body.serviceItem, 120);
  const date = str(body.date, 10);
  const requestedTime = str(body.time, 40);
  const abRaw = str(body.abVariant, 20);
  const abVariant = ['control', 'a', 'b'].includes(abRaw) ? abRaw : '';

  const found = findItem(slug, itemName);
  if (!found) return json({ error: 'bad_service' }, 400);
  const duration = durationFor(slug, itemName);

  if (!parseDateString(date)) return json({ error: 'bad_date' }, 400);
  const today = limaDateString();
  if (date < today || date > addDays(today, MAX_DAYS_AHEAD)) return json({ error: 'bad_date' }, 400);

  const slot = validateSlot(date, requestedTime, duration);
  if (!slot.ok) return json({ error: 'bad_slot', reason: slot.code }, 400);

  const blocked = await env.DB.prepare('SELECT 1 AS b FROM blocked_dates WHERE date = ?1').bind(date).first();
  if (blocked) return json({ error: 'closed' }, 409);

  const name = str(body.name, 100);
  if (name.length < 2) return json({ error: 'bad_name' }, 400);
  const phone = normalizePhoneE164(str(body.phone, 30));
  if (!phone) return json({ error: 'bad_phone' }, 400);
  const emailRaw = str(body.email, 254);
  const email = emailRaw ? normalizeEmail(emailRaw) : null;
  if (emailRaw && !email) return json({ error: 'bad_email' }, 400);
  const notes = str(body.notes, 500);
  const marketingOptIn = body.marketingOptIn === true;

  await expirePendingBookings(env.DB).catch(() => 0);

  const ip = clientIp(request) ?? 'unknown';
  const ipHash = await sha256Hex(`${ip}|${env.IP_PEPPER ?? 'noemi'}`);

  const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const recent = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM appointments WHERE created_ip_hash = ?1 AND created_at > ?2',
  ).bind(ipHash, hourAgo).first<{ n: number }>();
  if ((recent?.n ?? 0) >= MAX_ACTIVE_PER_IP_HOUR) return json({ error: 'rate_limited' }, 429);

  // Overlap check against live bookings (covers differing durations; unique index covers races).
  const dayStart = toUtcIso(date, 0);
  const dayEnd = toUtcIso(addDays(date, 1), 0);
  const dayRows = await env.DB.prepare(
    `SELECT scheduled_at, duration_minutes FROM appointments
     WHERE status IN ('booked','pending_payment','attended')
       AND scheduled_at >= ?1 AND scheduled_at < ?2`,
  ).bind(dayStart, dayEnd).all<{ scheduled_at: string; duration_minutes: number }>();
  const startMin = limaMinutesOf(slot.scheduledAt);
  const endMin = startMin + duration;
  const clash = (dayRows.results ?? []).some((r) => {
    const b = limaMinutesOf(r.scheduled_at);
    return startMin < b + (r.duration_minutes || 60) && endMin > b;
  });
  if (clash) return json({ error: 'slot_taken' }, 409);

  const manualPayment = BOOKING_PAYMENT.mode === 'manual';
  const status = manualPayment ? 'pending_payment' : 'booked';
  const paymentStatus = manualPayment ? 'pending' : 'none';
  const nowIso = new Date().toISOString();
  const id = crypto.randomUUID();
  const token = manageToken();

  try {
    await env.DB.prepare(
      `INSERT INTO appointments (id, service, service_item, scheduled_at, duration_minutes, status,
         price_pen, payment_status, payment_method, customer_name, customer_phone_e164, customer_email,
         notes, marketing_opt_in, manage_token, created_ip_hash, created_at, updated_at, ab_variant)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?17, ?18)`,
    ).bind(
      id, slug, itemName, slot.scheduledAt, duration, status,
      found.price, paymentStatus, manualPayment ? 'yape' : null,
      name, phone, email, notes, marketingOptIn ? 1 : 0, token, ipHash, nowIso,
      abVariant || null,
    ).run();
    await env.DB.prepare(
      `INSERT INTO consents (visitor_id, customer_id, category, granted, basis, policy_version, created_at)
       VALUES (NULL, NULL, 'marketing', ?1, 'booking_form', '2026-12-08', ?2)`,
    ).bind(marketingOptIn ? 1 : 0, nowIso).run();
  } catch (err) {
    if (String(err).includes('UNIQUE')) return json({ error: 'slot_taken' }, 409);
    console.error('booking insert failed', String(err).slice(0, 300));
    return json({ error: 'unavailable' }, 503);
  }

  const variantProp = abVariant ? { ab_variant: abVariant } : {};
  const events: Array<{ name: string; props: Record<string, unknown> }> = [
    { name: 'booking_start', props: { booking_id: id, service: slug, price_pen: found.price, ...variantProp } },
  ];
  if (status === 'booked') {
    events.push({ name: 'booking_complete', props: { booking_id: id, service: slug, price_pen: found.price, ...variantProp } });
  }
  try {
    await env.DB.batch(events.map((e) => env.DB!.prepare(
      `INSERT OR IGNORE INTO events (event_id, name, schema_version, occurred_at, received_at, source,
         page_path, service, properties_json, consent_analytics, consent_marketing)
       VALUES (?1, ?2, 1, ?3, ?3, 'server', '/reservar/', ?4, ?5, 0, 0)`,
    ).bind(crypto.randomUUID(), e.name, nowIso, slug, JSON.stringify(e.props))));
  } catch { /* events are best-effort; booking already stored */ }

  const notice = () => sendBookingNotification(env, {
    id,
    serviceItem: itemName,
    scheduledAt: slot.scheduledAt,
    durationMinutes: duration,
    pricePen: found.price,
    customerName: name,
    customerPhone: phone,
    customerEmail: email,
    notes: notes || null,
    paymentPending: manualPayment,
  });
  if (waitUntil) waitUntil(notice()); else await notice();

  const waProof = manualPayment
    ? `https://wa.me/51986448568?text=${encodeURIComponent(
        `Hola Noemi, acabo de reservar para ${itemName} el ${date} a las ${slot.scheduledAt}. Mi código de reserva es ${id.slice(0, 8).toUpperCase()}. Adjunto mi comprobante de pago (Yape, Plin o Sip).`,
      )}`
    : null;

  return json({
    ok: true,
    booking: {
      id,
      status,
      scheduledAt: slot.scheduledAt,
      service: slug,
      serviceItem: itemName,
      pricePen: found.price,
      durationMinutes: duration,
      manageToken: token,
    },
    payment: manualPayment
      ? {
          mode: 'manual',
          method: 'mobile-wallet',
          methods: BOOKING_PAYMENT.methods,
          methodsLabel: BOOKING_PAYMENT.methodsLabel,
          feePen: BOOKING_PAYMENT.feePen,
          yapeName: BOOKING_PAYMENT.yapeName,
          yapePhoneDisplay: BOOKING_PAYMENT.yapePhoneDisplay,
          holdMinutes: BOOKING_PAYMENT.holdMinutes,
          whatsappProofUrl: waProof,
        }
      : null,
  });
};
