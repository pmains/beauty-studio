import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost } from '../functions/api/collect.ts';

const UUID = '123e4567-e89b-42d3-a456-426614174000';

function fakeDb() {
  const captured: Array<{ sql: string; args: unknown[] }> = [];
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          const stmt = { sql, args, run: async () => ({}) };
          captured.push(stmt);
          return stmt;
        },
      };
    },
    async batch(stmts: unknown[]) {
      return stmts.map(() => ({ success: true }));
    },
  };
  return { db, captured };
}

function makeRequest(payload: unknown) {
  return new Request('http://localhost:4321/api/collect', {
    method: 'POST',
    headers: { origin: 'http://localhost:4321', 'user-agent': 'Mozilla/5.0 (iPhone)' },
    body: JSON.stringify(payload),
  });
}

function basePayload(overrides: Record<string, unknown> = {}) {
  return {
    visitorId: UUID,
    sessionId: UUID,
    consent: { analytics: false, marketing: false },
    session: { landingPath: '/', referrer: 'https://instagram.com/', fbclid: 'abc', utmSource: 'ig' },
    events: [
      { eventId: UUID, name: 'page_view', ts: new Date().toISOString(), page: '/' },
    ],
    ...overrides,
  };
}

test('drops telemetry and stores nothing but consent when analytics is denied', async () => {
  const { db, captured } = fakeDb();
  await onRequestPost({ request: makeRequest(basePayload()), env: { DB: db as never }, waitUntil: () => {} });
  const eventInserts = captured.filter((s) => s.sql.includes('INSERT OR IGNORE INTO events'));
  assert.equal(eventInserts.length, 0);
});

test('accepts consent_updated even when analytics is denied, and records both categories', async () => {
  const { db, captured } = fakeDb();
  const payload = basePayload({
    events: [{ eventId: UUID, name: 'consent_updated', ts: new Date().toISOString(), page: '/', props: { analytics: false, marketing: false } }],
  });
  await onRequestPost({ request: makeRequest(payload), env: { DB: db as never }, waitUntil: () => {} });
  assert.equal(captured.filter((s) => s.sql.includes('INSERT OR IGNORE INTO events')).length, 1);
  assert.equal(captured.filter((s) => s.sql.includes('INSERT INTO consents')).length, 2);
});

test('accepts page_view with analytics consent and stores events with dedupe-safe insert', async () => {
  const { db, captured } = fakeDb();
  const payload = basePayload({ consent: { analytics: true, marketing: false } });
  await onRequestPost({ request: makeRequest(payload), env: { DB: db as never }, waitUntil: () => {} });
  const eventInserts = captured.filter((s) => s.sql.includes('INSERT OR IGNORE INTO events'));
  assert.equal(eventInserts.length, 1);
  assert.equal(eventInserts[0]!.args[1], 'page_view');
});

test('strips marketing click ids from session when marketing consent is absent', async () => {
  const { db, captured } = fakeDb();
  await onRequestPost({ request: makeRequest(basePayload({ consent: { analytics: true, marketing: false } })), env: { DB: db as never }, waitUntil: () => {} });
  const sessionInsert = captured.find((s) => s.sql.includes('INSERT INTO sessions'));
  assert.ok(sessionInsert);
  // fbclid is bound at position 11 (1-based) in the sessions insert
  assert.equal(sessionInsert!.args[10], null);
});

test('rejects cross-origin posts', async () => {
  const { db } = fakeDb();
  const request = new Request('http://localhost:4321/api/collect', {
    method: 'POST',
    headers: { origin: 'https://evil.example', 'user-agent': 'Mozilla/5.0' },
    body: JSON.stringify(basePayload({ consent: { analytics: true, marketing: false } })),
  });
  const res = await onRequestPost({ request, env: { DB: db as never }, waitUntil: () => {} });
  assert.equal(res.status, 403);
});
