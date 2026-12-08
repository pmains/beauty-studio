# Audience segments

Definitions stored in `audience_segments` (Phase 4 materialization into `audience_members`).
Lookbacks are marketing windows, not raw retention; membership expires automatically.

| Audience | Lookback | Source | Exclusion |
|---|---:|---|---|
| All website visitors | 90 d | `sessions`/visitors with analytics consent | — |
| Instagram engagement | 180 d | Platform-side audience (not exportable as raw MAIDs) | — |
| Specific service interests | 30 d | `service_view`/`pricing_view` by service | booked that service |
| WhatsApp button clicks | 14 d | `whatsapp_click` | booked |
| Incomplete bookings | 7 d | `booking_start` without `booking_complete` | booked |
| Previous customers | 180 d | `customers` with ≥1 attended appointment | — |
| Lapsed customers | 365 d | last appointment > 180 d ago | — |
| Repeat customers | 365 d | ≥2 attended appointments | — |
| High-value customers | configurable | LTV ≥ threshold (PEN) | — |

## Rules

- Exclude converters from acquisition/booking-reminder campaigns; include in retention campaigns.
- Consent is re-evaluated at sync time; revoked visitors are purged from memberships.
- Minimum platform audience size (typically 100) must be met before activation; small Piura
  audiences may not qualify initially — aggregate across 30–90 d windows.
- Platform sync results recorded in `platform_sync` (status, member_count, error).

## Platform mapping notes

- Meta: Customer List (hashed email/phone) + Website Custom Audience via CAPI events.
  Instagram/Facebook engagement audiences are built inside Ads Manager, not exported.
- Google: remarketing + Customer Match (account eligibility required), Enhanced Conversions.
- TikTok: website audiences + Events API; customer file matching where eligible.
