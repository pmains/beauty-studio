# Event taxonomy (schema v1)

Source of truth: `shared/events.ts` (`SCHEMA_VERSION = 1`). Every event has a unique
`eventId` (UUID v4), ISO-8601 `ts`, `page`, sanitized flat `props` (≤20 keys, strings ≤300,
PII-shaped keys/values dropped).

## Browser events (whitelisted on /api/collect)

| Event | Trigger | Meta mapping | Notes |
|---|---|---|---|
| `page_view` | Tracker init / after consent | PageView | Not sent without analytics consent |
| `service_view` | Path matches /manicura/, /pedicura/, /maquillaje/, /cejas/, /pestanas/, /unas-extension/, /services/:slug | ViewContent | `props.service` |
| `pricing_view` | `#precios` section 30% visible | ViewContent | Once per page load |
| `gallery_view` | `#galeria` visible | — | Once per page load |
| `whatsapp_click` | Any `wa.me` link click | Contact | **Not a lead or booking** |
| `phone_click` | `tel:` link click | Contact | **Not a lead** |
| `instagram_click` | Instagram profile link click | — | |
| `booking_start` | Reserved for future booking flow (`window.CI.track`) | InitiateCheckout | No UI yet |
| `consent_updated` | Consent banner decision/change | — | Accepted even when analytics denied |

## Server events (POST /api/admin/events, bearer token)

| Event | Meaning | Conversion | Meta mapping |
|---|---|---|---|
| `booking_complete` | Appointment confirmed by Noemi | yes | Schedule |
| `appointment_attended` | Customer showed up | yes | — |
| `appointment_cancelled` | Cancelled | no | — |
| `purchase` | Payment/service completed | yes | Purchase |
| `returning_customer` | Existing customer rebooks | no | Schedule |

## Rules

1. A WhatsApp click is never classified as a lead, booking or purchase.
2. Only server events with verified source (Noemi's booking record) become conversions.
3. Dedupe: D1 `events.event_id UNIQUE`; re-delivery returns success without duplication.
4. Timestamps outside ±24h of receipt are rejected at ingestion.
5. Attribution models (first-touch, last-non-direct) are computed from stored attribution
   records in Phase 4; platform-reported numbers are reported separately.
6. Reporting currency PEN, timezone America/Lima (Phase 5).

## Adding an event

1. Add to `EVENT_DEFINITIONS` in `shared/events.ts` with `browserAllowed` and optional Meta name.
2. Emit it from the tracker or admin API.
3. Add a test in `tests/events.test.ts`.
4. Bump `SCHEMA_VERSION` only on breaking changes to field meanings.
