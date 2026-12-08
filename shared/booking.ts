// Booking rules shared by API, admin and tests.
// Studio operates in America/Lima = UTC-5 year-round (no DST in Peru).

export const STUDIO_UTC_OFFSET_MINUTES = -300;
export const OPEN_MINUTES = 9 * 60; // 09:00 local
export const CLOSE_MINUTES = 18 * 60; // 18:00 local
export const SLOT_STEP_MINUTES = 30;
export const MAX_DAYS_AHEAD = 60;
export const MIN_LEAD_MS = 60 * 60 * 1000; // no bookings inside the next hour
export const MAX_ACTIVE_PER_IP_HOUR = 4;

export const BOOKING_PAYMENT = {
  mode: 'manual' as 'none' | 'manual',
  methods: ['Yape', 'Plin', 'Sip'],
  methodsLabel: 'Yape, Plin o Sip',
  feePen: 20,
  holdMinutes: 180,
  yapeName: 'Betty Noemí Parrales',
  yapePhoneDisplay: '986 448 568',
};

export const CATEGORY_DURATIONS: Record<string, number> = {
  maquillaje: 90,
  pestanas: 90,
  cejas: 45,
  manicura: 60,
  'unas-extension': 105,
  pedicura: 60,
};

const DURATION_OVERRIDES: Record<string, number> = {
  'pestanas|Extensiones': 120,
  'unas-extension|Retiro Acrílicas, Esculpidas y Gel': 45,
};

export function durationFor(slug: string, itemName: string): number {
  return DURATION_OVERRIDES[`${slug}|${itemName}`] ?? CATEGORY_DURATIONS[slug] ?? 60;
}

export function parseDateString(value: unknown): { y: number; m: number; d: number } | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) return null;
  return { y, m, d };
}

/** Weekday for a Lima calendar date: 0=Sunday ... 6=Saturday */
export function limaWeekday(dateStr: string): number {
  const p = parseDateString(dateStr);
  if (!p) return -1;
  return new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
}

export function toUtcIso(dateStr: string, localMinutes: number): string {
  const p = parseDateString(dateStr)!;
  const utcMinutes = localMinutes - STUDIO_UTC_OFFSET_MINUTES;
  return new Date(Date.UTC(p.y, p.m - 1, p.d, 0, utcMinutes)).toISOString();
}

export function limaMinutesOf(iso: string): number {
  const t = new Date(iso).getTime();
  const utc = new Date(t);
  return (utc.getUTCHours() * 60 + utc.getUTCMinutes() + STUDIO_UTC_OFFSET_MINUTES + 1440) % 1440;
}

export function limaDateString(now = Date.now()): string {
  return new Date(now + STUDIO_UTC_OFFSET_MINUTES * 60000).toISOString().slice(0, 10);
}

export function addDays(dateStr: string, days: number): string {
  const p = parseDateString(dateStr)!;
  return new Date(Date.UTC(p.y, p.m - 1, p.d + days)).toISOString().slice(0, 10);
}

export interface BusyRange {
  /** local start minutes */
  start: number;
  /** local end minutes */
  end: number;
}

/** Free start slots for a date. Sunday closed; blocked dates handled by caller. */
export function slotsForDate(dateStr: string, durationMinutes: number, busy: BusyRange[]): string[] {
  if (limaWeekday(dateStr) === 0) return [];
  const slots: string[] = [];
  for (let start = OPEN_MINUTES; start + durationMinutes <= CLOSE_MINUTES; start += SLOT_STEP_MINUTES) {
    const end = start + durationMinutes;
    const overlaps = busy.some((b) => start < b.end && end > b.start);
    if (!overlaps) slots.push(toUtcIso(dateStr, start));
  }
  return slots;
}

export type BookingValidation =
  | { ok: true; scheduledAt: string; durationMinutes: number }
  | { ok: false; code: 'bad_date' | 'bad_time' | 'closed' | 'too_soon' | 'too_far' };

export function validateSlot(dateStr: string, iso: string, durationMinutes: number, now = Date.now()): BookingValidation {
  const p = parseDateString(dateStr);
  if (!p) return { ok: false, code: 'bad_date' };
  const today = limaDateString(now);
  if (dateStr < today) return { ok: false, code: 'too_soon' };
  if (dateStr > addDays(today, MAX_DAYS_AHEAD)) return { ok: false, code: 'too_far' };
  const weekday = limaWeekday(dateStr);
  if (weekday === 0) return { ok: false, code: 'closed' };

  const start = limaMinutesOf(iso);
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return { ok: false, code: 'bad_time' };
  if (start < OPEN_MINUTES || (start - OPEN_MINUTES) % SLOT_STEP_MINUTES !== 0) return { ok: false, code: 'bad_time' };
  if (start + durationMinutes > CLOSE_MINUTES) return { ok: false, code: 'bad_time' };
  if (parsed.getTime() < now + MIN_LEAD_MS) return { ok: false, code: 'too_soon' };
  // The ISO timestamp must fall on the requested Lima date.
  if (new Date(parsed.getTime() + STUDIO_UTC_OFFSET_MINUTES * 60000).toISOString().slice(0, 10) !== dateStr) {
    return { ok: false, code: 'bad_time' };
  }
  return { ok: true, scheduledAt: parsed.toISOString(), durationMinutes };
}

export function formatLimaTime(iso: string): string {
  const t = new Date(iso).getTime() + STUDIO_UTC_OFFSET_MINUTES * 60000;
  const d = new Date(t);
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  const suffix = h >= 12 ? 'p.m.' : 'a.m.';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function formatLimaDate(iso: string): string {
  const t = new Date(iso).getTime() + STUDIO_UTC_OFFSET_MINUTES * 60000;
  const d = new Date(t);
  const days = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  const months = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  return `${days[d.getUTCDay()]} ${d.getUTCDate()} ${months[d.getUTCMonth()]}`;
}
