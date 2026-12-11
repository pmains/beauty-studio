// POST /api/contact — website contact form. Validated, rate-limited, delivered via the mail relay.
import { normalizeEmail, sha256Hex } from '../../shared/normalize.ts';
import { clientIp, json, originAllowed } from '../lib/http.ts';
import { sendRelayEmail, type MailEnv } from '../lib/mail.ts';
import { verifyTurnstile, type TurnstileEnv } from '../lib/turnstile.ts';

interface Env extends MailEnv, TurnstileEnv {
  DB?: D1Database;
  CONTACT_TO?: string;
  IP_PEPPER?: string;
  ALLOWED_ORIGIN?: string;
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const MAX_PER_HOUR = 3;

export const onRequestPost = async ({ request, env, waitUntil }: { request: Request; env: Env; waitUntil?: (p: Promise<unknown>) => void }) => {
  if (!originAllowed(request, env.ALLOWED_ORIGIN)) return json({ error: 'forbidden' }, 403);
  let body: Record<string, unknown>;
  try {
    const text = await request.text();
    if (text.length > 8192) return json({ error: 'too_large' }, 413);
    body = JSON.parse(text);
  } catch {
    return json({ error: 'bad_request' }, 400);
  }

  if (str(body.website, 64)) return json({ error: 'rejected' }, 400);
  const startedAt = typeof body.startedAt === 'number' ? body.startedAt : 0;
  if (!startedAt || Date.now() - startedAt < 1500) return json({ error: 'rejected' }, 400);

  const captcha = await verifyTurnstile(env, str(body.turnstileToken, 2048) || undefined, clientIp(request));
  if (captcha === 'misconfigured') return json({ error: 'captcha_unavailable' }, 503);
  if (captcha !== 'ok') return json({ error: 'captcha' }, 400);

  const name = str(body.name, 100);
  const email = normalizeEmail(str(body.email, 254));
  const message = str(body.message, 2000);
  if (name.length < 2) return json({ error: 'bad_name' }, 400);
  if (!email) return json({ error: 'bad_email' }, 400);
  if (message.length < 10) return json({ error: 'bad_message' }, 400);

  const db = env.DB;
  if (!db) return json({ error: 'unavailable' }, 503);
  const ipHash = await sha256Hex(`${clientIp(request) ?? 'unknown'}|${env.IP_PEPPER ?? 'noemi'}`);
  const hourAgo = new Date(Date.now() - 3600_000).toISOString();
  const recent = await db.prepare(
    'SELECT COUNT(*) AS n FROM contact_messages WHERE ip_hash = ?1 AND created_at > ?2',
  ).bind(ipHash, hourAgo).first<{ n: number }>();
  if ((recent?.n ?? 0) >= MAX_PER_HOUR) return json({ error: 'rate_limited' }, 429);

  const id = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  await db.prepare(
    'INSERT INTO contact_messages (id, name, email, message, ip_hash, delivered, created_at) VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6)',
  ).bind(id, name, email, message, ipHash, nowIso).run();

  const to = [env.CONTACT_TO || 'peter.mains@gmail.com'];
  const text = [
    'Mensaje desde el formulario del sitio',
    '',
    `Nombre: ${name}`,
    `Correo: ${email}`,
    '',
    message,
    '',
    `Hora: ${nowIso}`,
  ].join('\n');
  const deliver = sendRelayEmail(env, to, `Contacto web: ${name}`, text).then(async (result) => {
    if (result === 'sent') {
      await db.prepare('UPDATE contact_messages SET delivered = 1 WHERE id = ?1').bind(id).run().catch(() => {});
    }
  });
  if (waitUntil) waitUntil(deliver); else await deliver;

  return json({ ok: true });
};

export const onRequestGet = async () => new Response(null, { status: 405 });
