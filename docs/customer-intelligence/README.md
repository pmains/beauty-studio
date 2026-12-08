# Customer Intelligence & Retargeting — Documentation

**Project:** Noemi Parrales Beauty Studio, Piura, Perú
**Started:** 2026-12-03
**Owner:** Peter Mains (authorization required for external changes)

This folder is the persistent record for the first-party customer intelligence system.
Read `PLAN.md` first; it tracks phase status and open approvals.

| Document | Contents |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | Audit findings, system design, data flow |
| [EVENT-TAXONOMY.md](EVENT-TAXONOMY.md) | Canonical events and mapping rules |
| [DATABASE.md](DATABASE.md) | D1 schema, migrations, identity model |
| [CONSENT-AND-PRIVACY.md](CONSENT-AND-PRIVACY.md) | Consent gates, Law 29733 obligations, open legal questions |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Cloudflare setup, env vars, rollback |
| [TESTING.md](TESTING.md) | Test suite and local smoke test |
| [AUDIENCE-SEGMENTS.md](AUDIENCE-SEGMENTS.md) | Segment definitions, lookbacks, platform sync |
| [BOOKING.md](BOOKING.md) | Appointment booking, Yape reservation fee, bot protection, admin |
| [VENDOR-RESEARCH.md](VENDOR-RESEARCH.md) | MAID/identity-resolution provider questions (Phase 6) |
| [PLAN.md](PLAN.md) | Phased plan, status, approvals pending |

## Quick reference

- Ingestion endpoint: `POST /api/collect` (browser, consent-gated)
- Server conversions: `POST /api/admin/events` (bearer token)
- Database: Cloudflare D1, binding `DB`, schema in `migrations/0001_init.sql`
- Tracker: `src/scripts/tracker.ts` (loaded by `src/components/Analytics.astro`)
- Consent banner: `src/components/ConsentBanner.astro`; policy at `/privacidad/`
- Tests: `npm test` (16 tests, no external deps)
