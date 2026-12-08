import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { resolveProviders, sendBookingNotification } from '../functions/lib/notify.ts';

const booking = {
  id: '26eca1f0-0000-4000-8000-000000000000',
  serviceItem: 'Extensiones',
  scheduledAt: '2026-12-10T14:30:00.000Z',
  durationMinutes: 120,
  pricePen: 80,
  customerName: 'Maria Perez',
  customerPhone: '+51986448568',
  notes: null,
  paymentPending: true,
};

test('resolveProviders: explicit chain filtered by availability', () => {
  assert.deepEqual(resolveProviders({}), []);
  assert.deepEqual(
    resolveProviders({ NOTIFY_PROVIDER: 'webhook,smtp', NOTIFY_WEBHOOK_URL: 'https://x', NOTIFY_WEBHOOK_SECRET: 's' }),
    ['webhook'],
  );
  assert.deepEqual(
    resolveProviders({ NOTIFY_WEBHOOK_URL: 'https://x', NOTIFY_WEBHOOK_SECRET: 's', SMTP_HOST: 'h', SMTP_USER: 'u', SMTP_PASS: 'p' }),
    ['webhook', 'smtp'],
  );
  assert.deepEqual(resolveProviders({ NOTIFY_API_KEY: 'k' }), ['resend']);
});

test('webhook: HMAC signature matches and payload is bounded', async () => {
  const secret = 'test-secret';
  const calls: Array<{ headers: Record<string, string>; body: string }> = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    calls.push({ headers: init.headers as Record<string, string>, body: String(init.body) });
    return new Response('{"ok":true}', { status: 200 });
  }) as typeof fetch;
  try {
    const result = await sendBookingNotification(
      { NOTIFY_PROVIDER: 'webhook', NOTIFY_WEBHOOK_URL: 'https://relay.example/send', NOTIFY_WEBHOOK_SECRET: secret, NOTIFY_EMAILS: 'a@b.com,c@d.org' },
      booking,
    );
    assert.equal(result, 'sent');
    assert.equal(calls.length, 1);
    const { headers, body } = calls[0]!;
    const ts = headers['x-notify-timestamp']!;
    const expected = 'v1=' + crypto.createHmac('sha256', secret).update(ts + '.' + body).digest('hex');
    assert.equal(headers['x-notify-signature'], expected);
    const payload = JSON.parse(body);
    assert.deepEqual(payload.to, ['a@b.com', 'c@d.org']);
    assert.match(payload.subject, /Nueva reserva/);
  } finally {
    globalThis.fetch = original;
  }
});

test('chain: falls back to next provider when the first fails', async () => {
  const urls: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string) => {
    urls.push(String(url));
    if (String(url).includes('relay.example')) return new Response('down', { status: 502 });
    return new Response('{"id":"email_1"}', { status: 200 });
  }) as typeof fetch;
  try {
    const result = await sendBookingNotification(
      {
        NOTIFY_PROVIDER: 'webhook,resend',
        NOTIFY_WEBHOOK_URL: 'https://relay.example/send',
        NOTIFY_WEBHOOK_SECRET: 's',
        NOTIFY_API_KEY: 're_test',
        NOTIFY_EMAILS: 'a@b.com',
      },
      booking,
    );
    assert.equal(result, 'sent');
    assert.deepEqual(urls.map((u) => (u.includes('relay.example') ? 'webhook' : 'resend')), ['webhook', 'resend']);
  } finally {
    globalThis.fetch = original;
  }
});
