# Consent & privacy

## Consent model

Two independent categories, stored in `localStorage.ci_consent_v1` and mirrored server-side in
`consents` (append-only):

| Category | Enables |
|---|---|
| `analytics` | First-party page/service/gallery events, session identification |
| `marketing` | Storing fbclid/gclid/ttclid/_fbp/_fbc, server-side platform forwarding, audiences |

Marketing implies analytics in the banner UI (checkbox coupling). Defaults are **off** until an
explicit choice. Before any choice: no events are sent at all; the banner is the only UI.

## Enforcement points

1. **Client**: tracker refuses to queue anything except `consent_updated` without analytics consent;
   click-id capture is skipped without marketing consent.
2. **Server** (`/api/collect`): re-checks the consent snapshot on every batch; drops all telemetry
   except `consent_updated` when analytics is false; binds `NULL` for ad identifiers when marketing
   is false; records consent rows for both categories on `consent_updated`.
3. **Adapters**: Meta CAPI forwarding happens only when marketing consent AND
   `META_CAPI_ENABLED=true` AND credentials present.

Withdrawal: user changes/clears consent → `ci:consent` event → `consent_updated` sent →
server stores granted=0 → subsequent batches carry false and are stripped or dropped.
No backfill of past events is performed.

## Law 29733 (Perú) — implemented items

- Spanish-language privacy policy at `/privacidad/`, linked from banner and footer.
- Purpose limitation: telemetry vs. contact handling documented separately.
- Consent history with policy version (`2026-12-03`) and timestamps.
- Data minimization: no fingerprinting, no precise location, coarse device/browser only.
- ARCO rights + revocation channel (email) documented in policy.

## Open legal questions — flag for Peruvian counsel

1. Whether analytics cookies/storage used solely for site improvement require prior consent under
   Reglamento de la Ley 29733 (we conservatively require it).
2. Cross-border transfer formalities for Cloudflare (US) and ad platforms; adequacy/consent basis.
3. Retention schedule sign-off (currently: 90d audiences, 14 months aggregates, customer data while
   relationship exists + legal retention).
4. Whether `_fbp`/`_fbc` cookies set by Meta's own pixel (if ever enabled browser-side) require a
   separate cookie disclosure beyond the current policy.
5. Bank of existing customer data imported from WhatsApp/Instagram: legal basis for processing
   (existing relationship) and required notice.

## Retention (configurable constants)

- Events/telemetry: 14 months (aggregate reporting), raw clickstream 90 days recommended.
- Consent records: retained as long as needed for auditability (never deleted with telemetry).
- Customer records: while commercial relationship exists + 5 years (accounting).
