# Database (Cloudflare D1)

Schema: `migrations/0001_init.sql` (idempotent, `CREATE TABLE IF NOT EXISTS`). Binding name: `DB`.

## Entities

| Table | Purpose | Key fields |
|---|---|---|
| `visitors` | Pseudonymous visitor | `id` (UUID), consent flags, first/last seen, country |
| `sessions` | Visit session | landing path, referrer, UTMs, click ids (`fbclid/gclid/ttclid/fbp/fbc`), device/browser/language |
| `events` | Canonical event stream | `event_id` UNIQUE, name, occurred/received, source, page, `properties_json` |
| `customers` | Known customers (PII) | name, `email_normalized`, `phone_e164`, acquisition source, LTV (PEN) |
| `customer_identifiers` | Hashed identifier map | type (email/phone/whatsapp/fbp/fbc/external_id), `value_hash` UNIQUE per type |
| `consents` | Append-only consent audit | category (analytics/marketing), granted, basis, policy version, timestamp |
| `appointments` | Booking records | service, scheduled_at, status (booked/attended/cancelled/no_show), price_pen |
| `transactions` | Payments | amount_pen, paid_at, method |
| `campaigns` | Ad campaign registry | platform, platform_campaign_id, objective |
| `attribution` | Observed attribution | model (first_touch/last_non_direct), channel, UTMs |
| `audience_segments` | Segment definitions | definition_json, lookback_days, exclusion_json |
| `audience_members` | Segment membership | visitor/customer, entered_at, expires_at |
| `platform_sync` | Audience sync status per platform | status, member_count, last_synced_at |
| `event_delivery_log` | Server-side delivery observability | platform, status (skipped/sent/failed), code, error |

## Identity model

- Visitor UUID: anonymous, localStorage; not linked to a person until they identify themselves
  (Phase 4 links via consented `customer_identifiers`, e.g. phone hash from a booking).
- Customer UUID: stable across sessions once identified.
- Hashing: SHA-256 hex over normalized values (email lowercased; phone E.164 digits).
  Originals only in `customers` (restricted access), never in event properties or logs.
- Peru default: 9-digit numbers normalize to `+51`; international numbers supported.

## Migrations

Local (wrangler + miniflare):

```bash
npm run build
npx wrangler pages dev dist --d1=DB --compatibility-date=2026-05-25
# in another terminal, apply to the local sqlite:
sqlite3 .wrangler/state/v3/d1/miniflare-D1DatabaseObject/<hash>.sqlite < migrations/0001_init.sql
```

Production (requires approval + Cloudflare auth):

```bash
npx wrangler d1 create noemi-ci           # record database_id
npx wrangler d1 execute noemi-ci --remote --file=migrations/0001_init.sql
```

Rollback: forward-only SQL. Create `migrations/000N_rollback_*.sql` for any destructive change;
never edit an applied migration. Deleting the Pages project or D1 database is reversible only
via Cloudflare backups — require explicit approval.
