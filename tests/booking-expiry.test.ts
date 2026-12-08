import test from 'node:test';
import assert from 'node:assert/strict';
import { expirePendingBookings } from '../functions/lib/booking-db.ts';
import { BOOKING_PAYMENT } from '../shared/booking.ts';

test('expirePendingBookings: cancels only stale pending_payment rows', async () => {
  const runs: Array<{ sql: string; args: unknown[] }> = [];
  const db = {
    prepare(sql: string) {
      const stmt: Record<string, unknown> = {};
      stmt.bind = (...args: unknown[]) => { stmt.args = args; return stmt; };
      stmt.run = async () => { runs.push({ sql, args: (stmt.args as unknown[]) ?? [] }); return { success: true, meta: { changes: 2 } }; };
      return stmt;
    },
  } as unknown as D1Database;

  const now = Date.parse('2026-12-08T00:00:00.000Z');
  const changed = await expirePendingBookings(db, now);
  assert.equal(changed, 2);
  assert.ok(runs[0]!.sql.includes("status = 'pending_payment'"));
  const cutoff = runs[0]!.args[1] as string;
  const expected = new Date(now - BOOKING_PAYMENT.holdMinutes * 60 * 1000).toISOString();
  assert.equal(cutoff, expected);
});
