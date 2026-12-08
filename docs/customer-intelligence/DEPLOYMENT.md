# Deployment & operations

## Current pipeline (unchanged)

GitHub Actions on push to `main` → `npm ci && npm run build` → `wrangler pages deploy dist/`.
Pages Functions in `functions/` are bundled automatically by `wrangler pages deploy`.
**Do not push without explicit request.**

## One-time setup (requires approval; all Cloudflare account changes)

1. **Create D1 database**
   ```bash
   npx wrangler d1 create noemi-ci
   ```
2. **Apply schema**
   ```bash
   npx wrangler d1 execute noemi-ci --remote --file=migrations/0001_init.sql
   ```
3. **Bind to Pages**: Cloudflare dashboard → Pages → `noemi-parrales-beauty-studio` → Settings →
   Functions → D1 database bindings → variable `DB` → database `noemi-ci` (Production + Preview).
   Redeploy for the binding to take effect.
4. **Secrets/vars** (Settings → Environment variables):
   - `EVENT_API_TOKEN` (secret; `openssl rand -hex 32`)
   - `META_CAPI_ENABLED` = `false` until Phase 3 sign-off
   - `META_PIXEL_ID`, `META_CAPI_TOKEN`, `META_TEST_EVENT_CODE` only when activating Meta
   - optional `ALLOWED_ORIGIN`

No wrangler.toml is required; bindings live in the Pages project so `pages deploy` stays valid.

## Local development

```bash
npm run build
npx wrangler pages dev dist --d1=DB --compatibility-date=2026-05-25
```

The compatibility-date flag is required while the installed wrangler (4.93) ships an older
workerd (max 2026-05-25). Astro dev (`npm run dev`) does not serve `/api/collect`; use the
wrangler command above for end-to-end checks.

## Operating checks

- Failed writes/forwards: `event_delivery_log` + worker logs (silent 204 to clients by design).
- Verify ingestion: `npx wrangler d1 execute noemi-ci --remote --command "SELECT name, COUNT(*) FROM events GROUP BY name"`
- Rate limiting: recommended Cloudflare WAF rule on `/api/collect` (e.g. 30 req/min/IP) before
  running paid traffic. Not yet configured (account change → approval).

## Rollback

- Code: revert the commit; Pages keeps previous deployments (dashboard → Deployments → Rollback).
- Schema: forward-only migrations; write a compensating migration. D1 restore from Cloudflare
  backup requires dashboard action.
- Kill switch: set `META_CAPI_ENABLED=false`; remove the `DB` binding to disable persistence
  (collect then no-ops).
