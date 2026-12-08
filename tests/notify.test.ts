import test from 'node:test';
import assert from 'node:assert/strict';
import { buildNotification, sendBookingNotification } from '../functions/lib/notify.ts';

const booking = {
  id: '26eca1f0-0000-4000-8000-000000000000',
  serviceItem: 'Extensiones',
  scheduledAt: '2026-12-10T14:30:00.000Z', // 9:30 a.m. Lima
  durationMinutes: 120,
  pricePen: 80,
  customerName: 'Maria Perez',
  customerPhone: '+51986448568',
  customerEmail: 'pmains@duck.com',
  notes: 'Alergia al acrílico',
  paymentPending: true,
};

test('buildNotification: both recipients, Spanish content, Lima time', () => {
  const msg = buildNotification({ NOTIFY_EMAILS: 'noemi.parrales@hotmail.com, peter.mains@gmail.com' }, booking);
  assert.ok(msg);
  assert.deepEqual(msg.to, ['noemi.parrales@hotmail.com', 'peter.mains@gmail.com']);
  assert.match(msg.subject, /Nueva reserva/);
  assert.match(msg.subject, /9:30 a\.m\./);
  assert.match(msg.text, /Correo: pmains@duck\.com/);
  assert.match(msg.text, /Pago pendiente/);
  assert.match(msg.text, /https:\/\/wa\.me\/51986448568/);
  assert.match(msg.text, /26ECA1F0/);
});

test('buildNotification: filters invalid recipients and returns null when empty', () => {
  assert.equal(buildNotification({ NOTIFY_EMAILS: 'not-an-email' }, booking), null);
  const msg = buildNotification({ NOTIFY_EMAILS: 'a@b.com, bad, c@d.org' }, booking);
  assert.deepEqual(msg?.to, ['a@b.com', 'c@d.org']);
});

test('sendBookingNotification: skipped without API key, sent with mocked provider', async () => {
  assert.equal(await sendBookingNotification({ NOTIFY_EMAILS: 'a@b.com' }, booking), 'skipped');

  const calls: Array<{ url: string; body: string; auth: string | null }> = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), body: String(init.body), auth: (init.headers as Record<string, string>)?.authorization ?? null });
    return new Response('{"id":"email_1"}', { status: 200 });
  }) as typeof fetch;
  try {
    const result = await sendBookingNotification(
      { NOTIFY_API_KEY: 're_test', NOTIFY_EMAILS: 'a@b.com', NOTIFY_FROM: 'Citas <citas@example.com>' },
      booking,
    );
    assert.equal(result, 'sent');
    assert.equal(calls.length, 1);
    assert.ok(calls[0]!.url.includes('api.resend.com'));
    const payload = JSON.parse(calls[0]!.body);
    assert.deepEqual(payload.to, ['a@b.com']);
    assert.equal(payload.from, 'Citas <citas@example.com>');
  } finally {
    globalThis.fetch = original;
  }
});
