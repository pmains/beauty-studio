// Canonical event taxonomy — single source of truth for website, API and adapters.
// Version: bump SCHEMA_VERSION on breaking field changes.

export const SCHEMA_VERSION = 1;

export type EventSource = 'browser' | 'server' | 'import';

export interface EventDefinition {
  description: string;
  /** A conversion for reporting purposes (booking/purchase), never inferred from clicks. */
  conversion?: boolean;
  /** Meta standard event mapping, used by the CAPI adapter. */
  meta?: string;
  browserAllowed: boolean;
}

export const EVENT_DEFINITIONS: Record<string, EventDefinition> = {
  page_view: { description: 'Página vista', browserAllowed: true, meta: 'PageView' },
  service_view: { description: 'Servicio específico visto', browserAllowed: true, meta: 'ViewContent' },
  pricing_view: { description: 'Precios vistos', browserAllowed: true, meta: 'ViewContent' },
  gallery_view: { description: 'Galería vista', browserAllowed: true },
  whatsapp_click: { description: 'Clic en botón de WhatsApp (no es un lead confirmado)', browserAllowed: true, meta: 'Contact' },
  phone_click: { description: 'Clic en botón de llamada (no es un lead confirmado)', browserAllowed: true, meta: 'Contact' },
  instagram_click: { description: 'Clic a perfil de Instagram', browserAllowed: true },
  booking_start: { description: 'Inicio de reserva', browserAllowed: true, meta: 'InitiateCheckout' },
  booking_cta_click: { description: 'Clic en un botón o enlace hacia la reserva (no es una reserva)', browserAllowed: true },
  page_engagement: { description: 'Tiempo visible y profundidad de scroll al salir de la página', browserAllowed: true },
  booking_complete: { description: 'Reserva confirmada', browserAllowed: false, conversion: true, meta: 'Schedule' },
  appointment_attended: { description: 'Cliente asistió a su cita', browserAllowed: false, conversion: true },
  appointment_cancelled: { description: 'Cita cancelada', browserAllowed: false },
  purchase: { description: 'Pago o servicio completado', browserAllowed: false, conversion: true, meta: 'Purchase' },
  returning_customer: { description: 'Cliente existente reserva de nuevo', browserAllowed: false, meta: 'Schedule' },
  consent_updated: { description: 'Preferencias de privacidad actualizadas', browserAllowed: true },
};

export const BROWSER_EVENT_NAMES = Object.entries(EVENT_DEFINITIONS)
  .filter(([, def]) => def.browserAllowed)
  .map(([name]) => name);

export const SERVER_EVENT_NAMES = Object.entries(EVENT_DEFINITIONS)
  .filter(([, def]) => !def.browserAllowed)
  .map(([name]) => name);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROP_KEY_RE = /^[a-z][a-z0-9_]{0,39}$/;
const EMAIL_LIKE_RE = /[^\s@]+@[^\s@]+\.[^\s@]+/;

const FORBIDDEN_PROP_KEYS = new Set([
  'email', 'correo', 'phone', 'telefono', 'telefono_e164', 'name', 'nombre',
  'full_name', 'address', 'direccion', 'document', 'dni', 'message', 'mensaje',
]);

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

export function isValidEventName(name: unknown, source: EventSource = 'browser'): boolean {
  if (typeof name !== 'string' || !(name in EVENT_DEFINITIONS)) return false;
  if (source === 'browser') return EVENT_DEFINITIONS[name].browserAllowed;
  return true;
}

/** Flat, size-capped, PII-free event properties. Drops forbidden keys rather than rejecting the batch. */
export function sanitizeProps(props: unknown): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (!props || typeof props !== 'object' || Array.isArray(props)) return out;
  let count = 0;
  for (const [key, raw] of Object.entries(props as Record<string, unknown>)) {
    if (count >= 20) break;
    if (!PROP_KEY_RE.test(key) || FORBIDDEN_PROP_KEYS.has(key)) continue;
    let value: string | number | boolean;
    if (typeof raw === 'string') {
      if (raw.length > 300 || EMAIL_LIKE_RE.test(raw)) continue;
      value = raw;
    } else if (typeof raw === 'number') {
      if (!Number.isFinite(raw)) continue;
      value = raw;
    } else if (typeof raw === 'boolean') {
      value = raw;
    } else {
      continue;
    }
    out[key] = value;
    count += 1;
  }
  return out;
}

export interface IncomingEvent {
  eventId: string;
  name: string;
  ts: string;
  page?: string;
  props?: Record<string, string | number | boolean>;
}

export type ValidationResult =
  | { ok: true; value: IncomingEvent }
  | { ok: false; reason: string };

export function validateBrowserEvent(raw: unknown, now = Date.now()): ValidationResult {
  if (!raw || typeof raw !== 'object') return { ok: false, reason: 'not_object' };
  const r = raw as Record<string, unknown>;
  if (!isUuid(r.eventId)) return { ok: false, reason: 'bad_event_id' };
  if (!isValidEventName(r.name, 'browser')) return { ok: false, reason: 'bad_event_name' };
  if (typeof r.ts !== 'string') return { ok: false, reason: 'bad_timestamp' };
  const ts = Date.parse(r.ts);
  if (Number.isNaN(ts) || Math.abs(now - ts) > 24 * 60 * 60 * 1000) {
    return { ok: false, reason: 'timestamp_out_of_range' };
  }
  const page = typeof r.page === 'string' ? r.page.slice(0, 512) : undefined;
  return {
    ok: true,
    value: {
      eventId: r.eventId,
      name: r.name as string,
      ts: new Date(ts).toISOString(),
      page,
      props: sanitizeProps(r.props),
    },
  };
}

/** Map a sanitized browser event to a Meta standard event name, if any. */
export function metaEventName(name: string): string | null {
  return EVENT_DEFINITIONS[name]?.meta ?? null;
}
