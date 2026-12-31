import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequest } from '../functions/_middleware.ts';

const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36';
const BOT_UA = 'Googlebot/2.1 (+http://www.google.com/bot.html)';

function harness() {
  const captured: Array<{ sql: string; args: unknown[] }> = [];
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          const stmt = { sql, args, run: async () => ({ success: true }) };
          captured.push(stmt);
          return stmt;
        },
      };
    },
  };
  const pending: Array<Promise<unknown>> = [];
  const env = {
    ASSETS: { fetch: async () => new Response('<html>alt</html>', { status: 200 }) },
    DB: db,
  };
  const ctx = (path: string, init: { ua?: string; method?: string; cookie?: string } = {}) => ({
    request: new Request('https://example.com' + path, {
      method: init.method ?? 'GET',
      headers: {
        'user-agent': init.ua ?? UA,
        ...(init.cookie ? { cookie: init.cookie } : {}),
      },
    }),
    env,
    next: async () => new Response('<html>page</html>', { status: 200 }),
    waitUntil: (p: Promise<unknown>) => pending.push(p),
  });
  const settle = async () => { await Promise.all(pending); pending.length = 0; };
  return { captured, ctx, settle };
}

test('direct alternate visit increments anonymous landing counter', async () => {
  const h = harness();
  const res = await onRequest(h.ctx('/alternates/a/'));
  await h.settle();
  assert.equal(res.status, 200);
  assert.equal(h.captured.length, 1);
  assert.match(h.captured[0]!.sql, /INSERT INTO page_hits/);
  assert.equal(h.captured[0]!.args[1], 'a');
  assert.match(String(h.captured[0]!.args[0]), /^\d{4}-\d{2}-\d{2}$/);
});

test('alternate visit with existing assignment cookie still counts', async () => {
  const h = harness();
  await onRequest(h.ctx('/alternates/b/', { cookie: 'ab_home=b' }));
  await h.settle();
  assert.equal(h.captured.length, 1);
  assert.equal(h.captured[0]!.args[1], 'b');
});

test('homepage with test off counts as control', async () => {
  const h = harness();
  await onRequest(h.ctx('/'));
  await h.settle();
  assert.equal(h.captured.length, 1);
  assert.equal(h.captured[0]!.args[1], 'control');
});

test('bot traffic and non-GET requests are not counted', async () => {
  const h = harness();
  await onRequest(h.ctx('/', { ua: BOT_UA }));
  await onRequest(h.ctx('/alternates/a/', { ua: BOT_UA }));
  await onRequest(h.ctx('/', { method: 'POST' }));
  await h.settle();
  assert.equal(h.captured.length, 0);
});

test('missing DB binding does not break responses', async () => {
  const captured: string[] = [];
  const env = {
    ASSETS: { fetch: async () => new Response('alt', { status: 200 }) },
  };
  const res = await onRequest({
    request: new Request('https://example.com/alternates/a/', { headers: { 'user-agent': UA } }),
    env,
    next: async () => new Response('page', { status: 200 }),
  });
  assert.equal(res.status, 200);
  assert.equal(captured.length, 0);
});
