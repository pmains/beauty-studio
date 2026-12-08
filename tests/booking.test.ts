import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  durationFor,
  formatLimaTime,
  limaDateString,
  limaWeekday,
  parseDateString,
  slotsForDate,
  toUtcIso,
  validateSlot,
} from '../shared/booking.ts';
import { onRequestPost } from '../functions/api/booking/create.ts';

test('parseDateString validates real dates', () => {
  assert.deepEqual(parseDateString('2026-12-07'), { y: 2026, m: 12, d: 7 });
  assert.equal(parseDateString('2026-02-30'), null);
  assert.equal(parseDateString('07/12/2026'), null);
  assert.equal(parseDateString(undefined), null);
});

test('limaWeekday: 2026-12-06 is Sunday, 2026-12-07 Monday', () => {
  assert.equal(limaWeekday('2026-12-06'), 0);
  assert.equal(limaWeekday('2026-12-07'), 1);
});

test('durationFor uses category defaults and overrides', () => {
  assert.equal(durationFor('maquillaje', 'Social'), 90);
  assert.equal(durationFor('pestanas', 'Extensiones'), 120);
  assert.equal(durationFor('pestanas', 'Lifting'), 90);
  assert.equal(durationFor('unas-extension', 'Retiro Acrílicas, Esculpidas y Gel'), 45);
  assert.equal(durationFor('desconocido', 'x'), 60);
});

test('slotsForDate: Monday 60-min service from 09:00 to 17:00 start', () => {
  const slots = slotsForDate('2026-12-07', 60, []);
  assert.equal(slots[0], '2026-12-07T14:00:00.000Z'); // 09:00 Lima
  assert.equal(slots[slots.length - 1], '2026-12-07T22:00:00.000Z'); // 17:00 Lima start
  assert.equal(slots.length, 17);
});

test('slotsForDate excludes overlaps and Sundays', () => {
  const busy = [{ start: 540, end: 600 }]; // 09:00–10:00 occupied
  const slots = slotsForDate('2026-12-07', 60, busy);
  assert.ok(!slots.includes('2026-12-07T14:00:00.000Z'));
  assert.equal(slots[0], '2026-12-07T15:00:00.000Z'); // 10:00 Lima, first free start
  assert.equal(slotsForDate('2026-12-06', 60, []).length, 0);
});

test('validateSlot enforces grid, hours, Sunday, lead time and date', () => {
  const now = Date.parse('2026-12-07T12:00:00.000Z'); // 07:00 Lima Monday
  assert.equal(validateSlot('2026-12-06', toUtcIso('2026-12-06', 540), 60, now).ok, false); // Sunday
  assert.equal(validateSlot('2026-12-05', toUtcIso('2026-12-05', 540), 60, now).ok, false); // past
  assert.equal(validateSlot('2026-12-07', toUtcIso('2026-12-07', 545), 60, now).ok, false); // off-grid
  assert.equal(validateSlot('2026-12-07', toUtcIso('2026-12-07', 540), 60, now).ok, true); // 09:00 Lima is >1h away
  assert.equal(validateSlot('2026-12-07', toUtcIso('2026-12-07', 1010), 60, now).ok, false); // off-grid start
  assert.equal(validateSlot('2026-12-07', toUtcIso('2026-12-07', 1020), 90, now).ok, false); // 17:00+90 > 18:00
  assert.equal(validateSlot('2026-12-08', toUtcIso('2026-12-08', 540), 60, now).ok, true);
  const far = addDays('2026-12-07', 61);
  assert.equal(validateSlot(far, toUtcIso(far, 540), 60, now).ok, false);
});

test('formatLimaTime renders Spanish 12h clock', () => {
  assert.equal(formatLimaTime('2026-12-07T14:00:00.000Z'), '9:00 a.m.');
  assert.equal(formatLimaTime('2026-12-07T22:30:00.000Z'), '5:30 p.m.');
});

function fakeBookingDb() {
  const runs: Array<{ sql: string; args: unknown[] }> = [];
  const db = {
    prepare(sql: string) {
      const stmt: Record<string, unknown> = {};
      stmt.bind = (...args: unknown[]) => { stmt.args = args; return stmt; };
      stmt.first = async () => {
        if (sql.includes('blocked_dates')) return null;
        if (sql.includes('COUNT(*)')) return { n: 0 };
        return null;
      };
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
  if (limaWeekday(d) === 0) d = addDays(d, 1);
  return d;
}

function goodPayload(overrides: Record<string, unknown> = {}) {
  const date = nextOpenDate();
  return {
    service: 'cejas',
    serviceItem: 'Diseño',
    date,
    time: toUtcIso(date, 540),
    name: 'Maria Perez',
    phone: '986448568',
    email: '',
    notes: '',
    website: '',
    startedAt: Date.now() - 3000,
    turnstileToken: 'test',
    ...overrides,
  };
}

function makeRequest(payload: unknown) {
  return new Request('https://noemiparralesbeautystudio.com/api/booking/create', {
    method: 'POST',
    headers: { origin: 'https://noemiparralesbeautystudio.com', 'content-type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
    body: JSON.stringify(payload),
  });
}

test('create: valid request yields pending_payment booking with manage token', async () => {
  const { db, runs } = fakeBookingDb();
  const res = await onRequestPost({ request: makeRequest(goodPayload()), env: { DB: db as never, TURNSTILE_BYPASS: 'true' } });
  assert.equal(res.status, 200);
  const body = await res.json() as { booking: { status: string; manageToken: string }; payment: { mode: string } | null };
  assert.equal(body.booking.status, 'pending_payment');
  assert.equal(body.booking.manageToken.length, 48);
  assert.equal(body.payment?.mode, 'manual');
  assert.ok(runs.some((r) => r.sql.includes('INSERT INTO appointments')));
  assert.ok(runs.some((r) => r.sql.includes('INSERT INTO consents')));
});

test('create: rejects honeypot, fast submission and bad phone', async () => {
  const { db } = fakeBookingDb();
  const env = { DB: db as never, TURNSTILE_BYPASS: 'true' };
  assert.equal((await onRequestPost({ request: makeRequest(goodPayload({ website: 'spam' })), env })).status, 400);
  assert.equal((await onRequestPost({ request: makeRequest(goodPayload({ startedAt: Date.now() - 100 })), env })).status, 400);
  assert.equal((await onRequestPost({ request: makeRequest(goodPayload({ phone: 'abc' })), env })).status, 400);
});

test('create: fails closed when Turnstile is not configured', async () => {
  const { db } = fakeBookingDb();
  const res = await onRequestPost({ request: makeRequest(goodPayload()), env: { DB: db as never } });
  assert.equal(res.status, 503);
});

test('create: rejects cross-origin', async () => {
  const { db } = fakeBookingDb();
  const request = new Request('https://noemiparralesbeautystudio.com/api/booking/create', {
    method: 'POST',
    headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
    body: JSON.stringify(goodPayload()),
  });
  const res = await onRequestPost({ request, env: { DB: db as never, TURNSTILE_BYPASS: 'true' } });
  assert.equal(res.status, 403);
});


import { onRequestGet as slotsGet } from '../functions/api/booking/slots.ts';

function fakeSlotsDb() {
  return {
    prepare(_sql: string) {
      const stmt: Record<string, unknown> = {};
      stmt.bind = () => stmt;
      stmt.first = async () => null; // no blocked dates
      stmt.all = async () => ({ results: [] });
      return stmt;
    },
  };
}

const slotReq = (qs: string) => new Request('https://noemiparralesbeautystudio.com/api/booking/slots?' + qs);

test('slots: service optional, defaults to 60-minute window', async () => {
  const date = nextOpenDate();
  const res = await slotsGet({ request: slotReq('date=' + date), env: { DB: fakeSlotsDb() as never } });
  assert.equal(res.status, 200);
  const body = await res.json() as { durationMinutes: number; slots: string[] };
  assert.equal(body.durationMinutes, 60);
  assert.ok(body.slots.length > 0);
});

test('slots: service refines duration (cejas Diseño = 45)', async () => {
  const date = nextOpenDate();
  const res = await slotsGet({
    request: slotReq('date=' + date + '&service=cejas&item=' + encodeURIComponent('Diseño')),
    env: { DB: fakeSlotsDb() as never },
  });
  const body = await res.json() as { durationMinutes: number };
  assert.equal(body.durationMinutes, 45);
});

test('slots: Sunday returns no slots', async () => {
  let d = limaDateString();
  while (limaWeekday(d) !== 0) d = addDays(d, 1);
  const res = await slotsGet({ request: slotReq('date=' + d), env: { DB: fakeSlotsDb() as never } });
  const body = await res.json() as { slots: string[] };
  assert.equal(body.slots.length, 0);
});
