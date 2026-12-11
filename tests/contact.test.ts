import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost } from '../functions/api/contact.ts';

function fakeDb(count = 0) {
  const runs: Array<{ sql: string; args: unknown[] }> = [];
  const db = {
    prepare(sql: string) {
      const stmt: Record<string, unknown> = {};
      stmt.bind = (...args: unknown[]) => { stmt.args = args; return stmt; };
      stmt.first = async () => (sql.includes('COUNT(*)') ? { n: count } : null);
      stmt.run = async () => { runs.push({ sql, args: (stmt.args as unknown[]) ?? [] }); return { success: true }; };
      return stmt;
    },
  };
  return { db, runs };
}

function req(body: unknown) {
  return new Request('https://noemiparralesbeautystudio.com/api/contact', {
    method: 'POST',
    headers: { origin: 'https://noemiparralesbeautystudio.com', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const good = {
  name: 'Ana Torres', email: 'ana@example.com', message: 'Hola, quisiera información sobre maquillaje de novia.',
  website: '', startedAt: Date.now() - 3000, turnstileToken: 'x',
};

test('contact: valid submission stored and relayed to CONTACT_TO', async () => {
  const { db, runs } = fakeDb(0);
  const calls: Array<{ body: string; headers: Record<string, string> }> = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    calls.push({ body: String(init.body), headers: init.headers as Record<string, string> });
    return new Response('{"ok":true}', { status: 200 });
  }) as typeof fetch;
  try {
    const res = await onRequestPost({
      request: req(good),
      env: {
        DB: db as never, TURNSTILE_BYPASS: 'true',
        NOTIFY_WEBHOOK_URL: 'https://relay.example/send', NOTIFY_WEBHOOK_SECRET: 's',
        CONTACT_TO: 'peter.mains@gmail.com',
      },
    });
    assert.equal(res.status, 200);
    assert.ok(runs.some((r) => r.sql.includes('INSERT INTO contact_messages')));
    assert.equal(calls.length, 1);
    const payload = JSON.parse(calls[0]!.body);
    assert.deepEqual(payload.to, ['peter.mains@gmail.com']);
    assert.match(payload.subject, /Contacto web: Ana Torres/);
    assert.ok(calls[0]!.headers['x-notify-signature']?.startsWith('v1='));
  } finally {
    globalThis.fetch = original;
  }
});

test('contact: rate limit, honeypot and bad email rejected', async () => {
  const env = { TURNSTILE_BYPASS: 'true', NOTIFY_WEBHOOK_URL: 'https://x.test', NOTIFY_WEBHOOK_SECRET: 's' };
  const limited = await onRequestPost({ request: req(good), env: { ...env, DB: fakeDb(3).db as never } });
  assert.equal(limited.status, 429);
  const honey = await onRequestPost({ request: req({ ...good, website: 'spam' }), env: { ...env, DB: fakeDb(0).db as never } });
  assert.equal(honey.status, 400);
  const badEmail = await onRequestPost({ request: req({ ...good, email: 'nope' }), env: { ...env, DB: fakeDb(0).db as never } });
  assert.equal(badEmail.status, 400);
});
