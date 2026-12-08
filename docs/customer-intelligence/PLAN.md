# Implementation plan & status

**Last updated:** 2026-12-03

## Phase 1 — Audit & architecture ✅ Complete

Findings in ARCHITECTURE.md §1: static Astro on Cloudflare Pages; no analytics, consent,
booking system, database or API layer existed. Nothing reused because nothing existed.

## Phase 2 — First-party tracking ✅ Implemented locally (not deployed)

Delivered:

- `migrations/0001_init.sql` — full relational model (14 tables).
- `shared/events.ts`, `shared/normalize.ts` — taxonomy, validation, PII sanitizer, E.164/hashing.
- `functions/api/collect.ts` — consent-gated ingestion, dedupe, D1 persistence, adapter hook.
- `functions/api/admin/events.ts` — bearer-token server conversions.
- `src/scripts/tracker.ts` — first-party tracker (visitor/session UUIDs, UTMs, click ids,
  view observers, click tracking, sendBeacon, no fingerprinting).
- `src/components/ConsentBanner.astro` — Spanish consent UI (analytics/marketing).
- `src/pages/privacidad.astro` — privacy policy (Law 29733-oriented, counsel review pending).
- Analytics component wired into BaseLayout; footer link; `.dev.vars.example`.
- 16 tests passing; local Pages Functions + D1 E2E verified (dedupe proven).

**Pending approvals:** create D1 + binding + secrets (DEPLOYMENT.md §One-time setup), deploy.
Until deployed, `/api/collect` 404s; tracker fails silently (site unaffected).

## Phase 3 — Advertising integrations 🟡 Scaffolded

Done: shared taxonomy mapping, Meta CAPI adapter with hashed user data, event_id dedupe key,
delivery logging, disabled-by-default env gate.

Next: Meta Pixel decision (browser pixel optional; CAPI preferred), test events in
Business Manager with `META_TEST_EVENT_CODE`, then Google Ads/GA4 + TikTok Events API adapters
reusing `event_delivery_log`. **Requires ad account access + approval. No campaign spend.**

## Phase 4 — Customer intelligence ⬜ Not started

- Booking source of truth: WhatsApp-first, so capture bookings via a simple internal form or
  manual admin entry → `appointments` (+ `booking_complete` server event).
- Identity association: consented phone/email capture at booking → `customer_identifiers`
  (hashed) → link prior visitor ids.
- Attribution jobs: first-touch + last-non-direct from sessions/UTM rows.
- Audience materialization + expiry into `audience_members`.
- Transaction import for LTV.

## Phase 5 — Reporting ⬜ Not started

SQL-backed weekly report (PEN, America/Lima): visitors by source, service interest, WhatsApp
click→booking rate, CAC, ROAS, repeat rate, LTV, audience sizes. Start as a generated
Markdown/HTML artifact before any dashboard spend.

## Phase 6 — Programmatic/MAID ⬜ Research only

See VENDOR-RESEARCH.md. No vendor contacted, nothing purchased. Requires approval before
commercial engagement.

## Decision log pointers

- No third-party tag manager; consent-first, server-side forwarding.
- Tracker stays vendor-free; adapters isolated in `functions/lib/`.
- D1 chosen (SQLite semantics, included in Pages, no extra service).
- Static site output unchanged; functions added alongside `dist/`.
