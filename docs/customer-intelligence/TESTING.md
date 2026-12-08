# Testing

## Unit + handler tests (no dependencies, Node 22+)

```bash
npm test    # node --test tests/
```

Coverage (16 tests):

- `tests/events.test.ts` — taxonomy whitelist, server-only events rejected from browsers,
  UUID/timestamp validation, PII-shaped prop stripping, 20-key cap.
- `tests/collect.test.ts` — consent gate (telemetry dropped without analytics consent,
  `consent_updated` accepted and both consent rows written), marketing click-id stripping,
  cross-origin rejection, dedupe-safe insert path.
- `tests/normalize.test.ts` — E.164 normalization (Peru default, +34 international, invalid),
  email normalization, SHA-256 vector, device classification.
- `tests/meta.test.ts` — config gating, hashed user_data, disabled adapter no-op.

## Local end-to-end smoke test

Verified 2026-12-03: `wrangler pages dev dist --d1=DB --compatibility-date=2026-05-25`,
schema applied to local D1, two identical POSTs to `/api/collect` → 204/204 and exactly
**1** row in `events` (dedupe), 1 visitor, 1 session.

Repro script: `/tmp/ci-smoke.sh` (ephemeral). Recreate from DEPLOYMENT.md steps.

## Manual acceptance checks

| Criterion | Status |
|---|---|
| Site builds, functionality intact | ✅ 16 pages build |
| Events captured when authorized | ✅ handler + local E2E |
| Visitor/session ids work | ✅ unique per browser/session |
| Duplicate events prevented | ✅ UNIQUE(event_id), E2E |
| Consent withdrawal stops tracking | ✅ unit test (server gate) |
| Booking vs contact clicks distinguishable | ✅ separate taxonomy |
| Meta test events deduped when credentials available | ⏳ pending credentials |
| No PII in logs/URLs | ✅ sanitizer + hashed-only user_data |
| Integrations independently disableable | ✅ env flags |
| Migrations reversible | ✅ forward-only policy documented |
