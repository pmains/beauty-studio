// Booking notifications. Fire-and-forget: failures are logged, never block bookings.
// Providers: 'resend' (HTTP API) or 'smtp' (app-password via Cloudflare TCP sockets).
// SMTP requires the nodejs_compat compatibility flag on the Pages project.
import { formatLimaDate, formatLimaTime } from '../../shared/booking.ts';

export interface NotifyEnv {
  /** Comma-separated provider chain, e.g. "webhook,smtp" or "resend". */
  NOTIFY_PROVIDER?: string;
  /** Local relay endpoint (Windows machine behind Cloudflare Tunnel). */
  NOTIFY_WEBHOOK_URL?: string;
  /** Shared HMAC secret for the relay. */
  NOTIFY_WEBHOOK_SECRET?: string;
  /** HTTP provider API key (Resend-compatible). */
  NOTIFY_API_KEY?: string;
  /** Comma-separated recipients. */
  NOTIFY_EMAILS?: string;
  /** Sender, e.g. "Noemi Parrales <citas@noemiparralesbeautystudio.com>". */
  NOTIFY_FROM?: string;
  NOTIFY_API_URL?: string;
  /** SMTP settings (used when NOTIFY_PROVIDER=smtp). */
  SMTP_HOST?: string;
  SMTP_PORT?: string;
  SMTP_USER?: string;
  SMTP_PASS?: string;
  ADMIN_APP_URL?: string;
}

export interface BookingNotice {
  id: string;
  serviceItem: string;
  scheduledAt: string;
  durationMinutes: number;
  pricePen: number;
  customerName: string;
  customerPhone: string;
  customerEmail?: string | null;
  notes?: string | null;
  paymentPending: boolean;
}

function recipients(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));
}

export type NotifyProvider = 'webhook' | 'smtp' | 'resend';

export function resolveProviders(env: NotifyEnv): NotifyProvider[] {
  const smtpReady = Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS);
  const resendReady = Boolean(env.NOTIFY_API_KEY);
  const webhookReady = Boolean(env.NOTIFY_WEBHOOK_URL && env.NOTIFY_WEBHOOK_SECRET);
  const requested = (env.NOTIFY_PROVIDER ?? '')
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  const available: Record<NotifyProvider, boolean> = { webhook: webhookReady, smtp: smtpReady, resend: resendReady };
  if (requested.length > 0) {
    return requested.filter((p): p is NotifyProvider => p in available && available[p]);
  }
  // Auto: prefer webhook, then smtp, then resend.
  const chain: NotifyProvider[] = [];
  if (webhookReady) chain.push('webhook');
  if (smtpReady) chain.push('smtp');
  if (resendReady) chain.push('resend');
  return chain;
}

export function buildNotification(env: NotifyEnv, b: BookingNotice): { subject: string; text: string; to: string[] } | null {
  const to = recipients(env.NOTIFY_EMAILS);
  if (to.length === 0) return null;
  const code = b.id.slice(0, 8).toUpperCase();
  const when = `${formatLimaDate(b.scheduledAt)} · ${formatLimaTime(b.scheduledAt)} (hora Lima)`;
  const estado = b.paymentPending
    ? 'Pago pendiente — confirmar adelanto S/20 (Yape/Plin/Sip) en la agenda'
    : 'Confirmada';
  const adminUrl = (env.ADMIN_APP_URL || 'https://noemiparralesbeautystudio.com') + '/admin/';
  const subject = `Nueva reserva: ${b.serviceItem} — ${formatLimaDate(b.scheduledAt)} ${formatLimaTime(b.scheduledAt)}`;
  const text = [
    'Nueva reserva — Noemi Parrales Beauty Studio',
    '',
    `Servicio: ${b.serviceItem}`,
    `Fecha: ${when}`,
    `Duración: ${b.durationMinutes} min · Precio: S/ ${b.pricePen}`,
    `Cliente: ${b.customerName} — ${b.customerPhone}`,
    b.customerEmail ? `Correo: ${b.customerEmail}` : '',
    `Estado: ${estado}`,
    `Código: ${code}`,
    b.notes ? `Notas: ${b.notes}` : '',
    '',
    `Agenda: ${adminUrl}`,
    `WhatsApp del cliente: https://wa.me/${b.customerPhone.replace('+', '')}`,
  ].filter(Boolean).join('\n');
  return { subject, text, to };
}

export type NotifyResult = 'sent' | 'skipped' | 'failed';

/** Parse "Name <email>" or "email" into worker-mailer's address shape. */
function parseAddress(raw: string): { name?: string; email: string } {
  const match = raw.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  if (match) return { name: match[1] || undefined, email: match[2]!.trim() };
  return { email: raw.trim() };
}

async function sendViaResend(env: NotifyEnv, msg: { subject: string; text: string; to: string[] }): Promise<NotifyResult> {
  try {
    const res = await fetch(env.NOTIFY_API_URL || 'https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${env.NOTIFY_API_KEY}` },
      body: JSON.stringify({ from: env.NOTIFY_FROM, to: msg.to, subject: msg.subject, text: msg.text }),
    });
    if (!res.ok) {
      console.error('notify: provider rejected', res.status, (await res.text()).slice(0, 200));
      return 'failed';
    }
    return 'sent';
  } catch (err) {
    console.error('notify: request failed', String(err).slice(0, 200));
    return 'failed';
  }
}

async function sendViaWebhook(env: NotifyEnv, msg: { subject: string; text: string; to: string[] }): Promise<NotifyResult> {
  try {
    const body = JSON.stringify({ to: msg.to, subject: msg.subject, text: msg.text });
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(env.NOTIFY_WEBHOOK_SECRET!),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const signatureBytes = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(timestamp + '.' + body));
    const signature = Array.from(new Uint8Array(signatureBytes)).map((b) => b.toString(16).padStart(2, '0')).join('');
    const res = await fetch(env.NOTIFY_WEBHOOK_URL!, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-notify-timestamp': timestamp,
        'x-notify-signature': 'v1=' + signature,
      },
      body,
    });
    if (!res.ok) {
      console.error('notify: webhook rejected', res.status, (await res.text()).slice(0, 200));
      return 'failed';
    }
    return 'sent';
  } catch (err) {
    console.error('notify: webhook failed', String(err).slice(0, 200));
    return 'failed';
  }
}

async function sendViaSmtp(env: NotifyEnv, msg: { subject: string; text: string; to: string[] }): Promise<NotifyResult> {
  const port = Number(env.SMTP_PORT || 587);
  try {
    const { WorkerMailer } = await import('worker-mailer');
    const mailer = await WorkerMailer.connect({
      credentials: { username: env.SMTP_USER!, password: env.SMTP_PASS! },
      authType: 'plain',
      host: env.SMTP_HOST!,
      port,
      secure: true,
    });
    await mailer.send({
      from: parseAddress(env.NOTIFY_FROM || env.SMTP_USER!),
      to: msg.to.map((email) => ({ email })),
      subject: msg.subject,
      text: msg.text,
    });
    return 'sent';
  } catch (err) {
    console.error('notify: smtp failed', String(err).slice(0, 300));
    return 'failed';
  }
}

export async function sendBookingNotification(env: NotifyEnv, b: BookingNotice): Promise<NotifyResult> {
  const message = buildNotification(env, b);
  if (!message) return 'skipped';
  const providers = resolveProviders(env);
  if (providers.length === 0) return 'skipped';
  let attempted = false;
  for (const provider of providers) {
    attempted = true;
    const result = provider === 'webhook'
      ? await sendViaWebhook(env, message)
      : provider === 'smtp'
        ? await sendViaSmtp(env, message)
        : await sendViaResend(env, message);
    if (result === 'sent') return 'sent';
  }
  return attempted ? 'failed' : 'skipped';
}
