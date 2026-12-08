// Shared booking maintenance helpers.
import { BOOKING_PAYMENT } from '../../shared/booking.ts';

/**
 * Cancel pending_payment bookings older than the payment hold window.
 * "Sin abono no hay reserva": the slot must free itself if payment never arrives.
 */
export async function expirePendingBookings(db: D1Database, now = Date.now()): Promise<number> {
  const cutoff = new Date(now - BOOKING_PAYMENT.holdMinutes * 60 * 1000).toISOString();
  const nowIso = new Date(now).toISOString();
  const res = await db.prepare(
    "UPDATE appointments SET status = 'cancelled', updated_at = ?1 WHERE status = 'pending_payment' AND created_at < ?2",
  ).bind(nowIso, cutoff).run();
  return res.meta?.changes ?? 0;
}
