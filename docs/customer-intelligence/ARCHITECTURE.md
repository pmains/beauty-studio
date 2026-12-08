# Architecture

## 1. Technical audit (2026-12-03, verified in repo)

| Area | Finding |
|---|---|
| Framework | Astro 6.x, `output: 'static'`, 16 static pages, content collections for services/locations |
| Hosting | Cloudflare Pages, project `noemi-parrales-beauty-studio`, deployed from GitHub Actions on push to `main` (`wrangler pages deploy dist/`) |
| Analytics | **None.** No GA4, no Meta Pixel, no TikTok pixel, no tag manager in `src/` or `public/` |
| Cookies / storage | **None.** No cookie code, no localStorage usage before this phase |
| Booking | **None.** WhatsApp deep links (`wa.me`) + tel: + mailto only; no booking form or calendar |
| WhatsApp | Single number +51 986 448 568 via `studio.whatsappUrl` in `src/data/services.json`, prefilled message |
| Customer records | **None.** No database, no CRM, no D1/KV bindings |
| Social | Instagram/Facebook links in footer + JSON-LD only; no platform integrations |
| Privacy | **No policy page, no consent mechanism** before this phase |
| API/server | No functions directory before this phase; site is pure static |
| Ad tags | None in current site (older WordPress site had GA4 `G-QKZ2L5LWRK` / Ads `AW-11281243737`; not carried over) |

Implication: Phase 2 was built from scratch on Cloudflare Pages Functions + D1. Nothing
existing was replaced; the static site and deploy pipeline are untouched.

## 2. System design

```
Browser (static Astro site)
 ├─ ConsentBanner (localStorage ci_consent_v1)  ── Spanish UI, no pre-consent tracking
 ├─ tracker.ts (first-party, no third-party scripts)
 │    ├─ visitor UUID (localStorage), session UUID (sessionStorage, 30-min idle rotation)
 │    ├─ first/last-touch UTM + click ids (fbclid/gclid/ttclid, _fbp/_fbc) *marketing consent only*
 │    ├─ events: page/service/pricing/gallery views, whatsapp/phone/instagram clicks
 │    └─ sendBeacon batch → POST /api/collect
 │
Cloudflare Pages Functions
 ├─ /api/collect  (browser events; origin check; validation; consent gate; D1 batch)
 │    └─ optional Meta CAPI forwarding (marketing consent + META_CAPI_ENABLED)
 └─ /api/admin/events (server conversions; Authorization: Bearer $EVENT_API_TOKEN)
 │
Cloudflare D1 (binding DB)
 └─ visitors, sessions, events, consents, customers, customer_identifiers,
    appointments, transactions, campaigns, attribution, audience_segments,
    audience_members, platform_sync, event_delivery_log
```

## 3. Design decisions

- **First-party only for Phase 2.** No third-party tag loads on the page; ad platforms receive
  server-side events only, and only with marketing consent plus explicit enablement.
- **One event model, adapters per platform.** `shared/events.ts` is the single taxonomy;
  Meta/Google/TikTok adapters map onto it (Meta implemented, disabled by default).
- **Consent gates server-side too.** `/api/collect` drops all telemetry without analytics
  consent; marketing identifiers are stripped from the session row without marketing consent.
  Consent is enforced in one place regardless of client behavior.
- **Dedupe by `event_id` (UUID) enforced by D1 UNIQUE index** — re-sent batches are safe.
- **PII separated from telemetry.** Events carry pseudonymous ids only; names/emails/phones
  live in `customers`/`customer_identifiers` with hashed lookups (Phase 4 population).
- **Failure mode:** collection never breaks the site. Endpoint returns 204 even on internal
  errors; tracker is best-effort; no retries that could storm.

## 4. Known limitations (current)

- No rate limiting on `/api/collect` yet (origin + size + shape checks only). Recommended:
  Cloudflare WAF rate-limit rule (1 req/10s per IP) before scaling ads.
- Session attribution captures first-touch UTMs at session creation and stores them on the
  session row; multi-session first/last-touch attribution tables are populated in Phase 4.
- Server conversions currently land in `events` only — appointment/transaction linkage is Phase 4.
- `fbc` is constructed from `fbclid` when the Meta cookie is absent (documented Meta convention).
- Cloudflare Pages local runtime caps compatibility date at 2026-05-25 on wrangler 4.93; pass
  `--compatibility-date=2026-05-25` for local dev.
