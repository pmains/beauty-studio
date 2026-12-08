import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost } from '../functions/api/booking/create.ts';
import { addDays, limaDateString, limaWeekday, toUtcIso } from '../shared/booking.ts';

function fakeDb() {
  const runs: Array<{ sql: string; args: unknown[] }> = [];
  const db = {
    prepare(sql: string) {
      const stmt: Record<string, unknown> = {};
      stmt.bind = (...args: unknown[]) => { stmt.args = args; return stmt; };
      stmt.first = async () => (sql.includes('COUNT(*)') ? { n: 0 } : null);
      stmt.all = async () => ({ results: [] });
      stmt.run = async () => { runs.push({ sql, args: (stmt.args as unknown[]) ?? [] }); return { success: true }; };
      return stmt;
    },
    async batch() { return []; },
  };
  return { db, runs };
}
function nextOpenDate(): string {
  let d = addDays(limaDateString(), 1);
  while (limaWeekday(d) === 0) d = addDays(d, 1);
  return d;
}
function payload(optIn: boolean) {
  const date = nextOpenDate();
  return {
    service: 'cejas', serviceItem: 'Diseño', date, time: toUtcIso(date, 540),
    name: 'Ana Torres', phone: '987654321', email: 'ana@example.com', notes: '',
    website: '', startedAt: Date.now() - 3000, turnstileToken: 'x', marketingOptIn: optIn,
  };
}
function req(p: unknown) {
  return new Request('https://noemiparralesbeautystudio.com/api/booking/create', {
    method: 'POST', headers: { origin: 'https://noemiparralesbeautystudio.com', 'content-type': 'application/json' },
    body: JSON.stringify(p),
  });
}

test('marketing opt-in true: appointment flagged and consent recorded as granted', async () => {
  const { db, runs } = fakeDb();
  const res = await onRequestPost({ request: req(payload(true)), env: { DB: db as never, TURNSTILE_BYPASS: 'true' } });
  assert.equal(res.status, 200);
  const appt = runs.find((r) => r.sql.includes('INSERT INTO appointments'))!;
  assert.equal(appt.args[13], 1);
  const consent = runs.find((r) => r.sql.includes('INSERT INTO consents'))!;
  assert.equal(consent.args[0], 1);
});

test('marketing opt-in absent: defaults to 0 and consent denied row', async () => {
  const { db, runs } = fakeDb();
  const p = payload(false);
  delete (p as Record<string, unknown>).marketingOptIn;
  const res = await onRequestPost({ request: req(p), env: { DB: db as never, TURNSTILE_BYPASS: 'true' } });
  assert.equal(res.status, 200);
  const appt = runs.find((r) => r.sql.includes('INSERT INTO appointments'))!;
  assert.equal(appt.args[13], 0);
  const consent = runs.find((r) => r.sql.includes('INSERT INTO consents'))!;
  assert.equal(consent.args[0], 0);
});
