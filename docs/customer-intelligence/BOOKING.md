# Booking system

**Status:** implemented locally, E2E verified 2026-12-07. Not deployed (approval + Turnstile keys pending).

## Flow

1. `/reservar/` — service → date → slot → name/phone → Turnstile → confirm.
2. `POST /api/booking/create` validates and stores an appointment in D1.
3. If payment mode is `manual`: status `pending_payment`, customer gets Yape instructions,
   sends proof via WhatsApp; Noemi confirms in `/admin/` → status `booked`, payment `paid`.
   Without payment: status `booked` immediately.
4. Customer can cancel via `POST /api/booking/cancel` (manage token, shown after booking,
   stored in sessionStorage).
5. `.ics` calendar download generated client-side; WhatsApp proof link prefilled with booking code.

## API

| Endpoint | Notes |
|---|---|
| `GET /api/booking/slots?date&service[&item]` | Free start times (ISO UTC); Sunday/blocked → empty |
| `POST /api/booking/create` | Origin check + honeypot + timing + Turnstile + rate limit |
| `POST /api/booking/cancel` | `{id, token}`; allowed until start time |
| `GET /api/admin/bookings?from&to` | Bearer `EVENT_API_TOKEN`; `/admin/` UI uses this |
| `POST /api/admin/bookings` | `confirm_payment\|mark_attended\|no_show\|cancel` |

## Rules (shared/booking.ts)

- Hours: Mon–Sat 09:00–18:00 America/Lima (UTC-5, no DST). Sunday closed (admin `blocked_dates`
  can close any date; out-of-hours Sundays handled manually).
- Slot grid 30 min; default durations: maquillaje 90, pestañas 90 (Extensiones 120), cejas 45,
  manicura 60, extensiones de uñas 105 (retiro 45), pedicura 60.
- Max 60 days ahead; min lead 1 h; one chair → overlap check + partial unique index on
  `scheduled_at` for active statuses (race-safe).
- Yape fee S/20 (`BOOKING_PAYMENT`), hold 3 h, reference = first 8 chars of booking id.
- Phone stored E.164 (+51 default); email optional; notes ≤500; consent checkbox required.

## Bot protection

- Cloudflare Turnstile (server-verified). Fails closed if secret missing; `TURNSTILE_BYPASS=true`
  for local dev only.
- Honeypot field (`website`), minimum 1.2 s fill time, max 4 bookings/hour/IP (hashed with
  `IP_PEPPER`), origin checks, body caps. Recommended also: Cloudflare WAF rate-limit rule.

## Yape reality check

Yape has **no public merchant API** for verifying P2P transfers. Automated confirmation requires a
payment aggregator that supports Yape (Culqi, Niubiz/Izipay, Mercado Pago) with a business account
and per-transaction fees. `BOOKING_PAYMENT.mode` is designed for a future provider:
`'manual'` today, adapter-based integration later (needs account + credentials + approval).
Never treat an unverified customer screenshot as a paid state in the DB.

## Admin

`/admin/` → **account login** (username = email). Accounts live in D1 `admin_users`
(migration `0002_admin_users.sql`), passwords hashed with PBKDF2-SHA256 (100k iterations).
Successful login sets a 12-hour HMAC-signed **HttpOnly, SameSite=Strict** cookie carrying the
username (`ADMIN_SESSION_SECRET`); logout clears it. Create/update accounts with
`node scripts/create-admin-user.mjs <email> [password] --display "Name"` (prints SQL for
`wrangler d1 execute --remote`, or apply locally with sqlite3). Dev credentials live in
`admin-accounts.txt` (gitignored, 600). Machine clients
(scripts, server conversions) keep using `Authorization: Bearer EVENT_API_TOKEN` — the admin
API accepts either. For production, prefer `ADMIN_PASSWORD_HASH` and add a WAF rate limit on
`/api/admin/login`.

## Deployment additions

- `TURNSTILE_SECRET_KEY` (Pages env, secret) + `PUBLIC_TURNSTILE_SITE_KEY` (build env; already set
  in the deploy workflow). Sitekey: `0x4AAAAAAGlR-UvnpzicHAkM`.
- Local secret handling: user stores the secret in `turnstile.env` (gitignored, chmod 600);
  `node scripts/sync-turnstile-env.mjs` reads it via `node:util.parseEnv` and writes
  `.dev.vars` without printing the value. Production uses the same secret through Pages env vars.
- Widget domains must include `noemiparralesbeautystudio.com`; add the Tailscale preview hostname
  for interactive preview challenges. Headless browsers are correctly challenged (no token → 400).
- `EVENT_API_TOKEN`, optional `IP_PEPPER` (any random string), `TURNSTILE_BYPASS` unset in prod.

## Booking notifications (email)

`functions/lib/notify.ts` sends a Spanish transactional email on every successful booking
(service, Lima date/time, price, client phone/WhatsApp, payment status, code, admin link) to
`NOTIFY_EMAILS` via a Resend-compatible API (`NOTIFY_API_KEY`, `NOTIFY_FROM`). Fire-and-forget:
notification failures never block or lose a booking. Disabled when the key is unset.

- **Webhook relay** (`NOTIFY_PROVIDER=webhook`): POSTs an HMAC-SHA256 signed payload
  (`x-notify-timestamp`, `x-notify-signature`) to `NOTIFY_WEBHOOK_URL`. The relay
  (`tools/mail-relay/`, Node + nodemailer + `cloudflared`) runs on the Windows machine, verifies
  the signature (±5 min window), rate-limits 10/min, and sends via SMTP. Provider chains are
  supported (`NOTIFY_PROVIDER=webhook,resend`) with automatic fallback.
- **SMTP with app password** (`NOTIFY_PROVIDER=smtp`): any mailbox with SMTP auth (PrivateEmail,
  AOL, etc.) via `worker-mailer` over Cloudflare TCP sockets. Secrets: `SMTP_HOST`, `SMTP_PORT`
  (465/587), `SMTP_USER`, `SMTP_PASS`. `NOTIFY_FROM` must match the authenticated mailbox.
  **Requires the `nodejs_compat` compatibility flag** on the Pages project and locally
  (`--compatibility-flags=nodejs_compat`). Port 25 is blocked; 465/587 work.
- **Resend** (fallback): free tier; requires SPF/DKIM records for `noemiparralesbeautystudio.com`
  (DNS lives in Cloudflare). Until verified, only the account owner's address can be emailed.
- **Brevo** (no DNS): verify `peter.mains@gmail.com` as sender; set `NOTIFY_API_URL` to Brevo's
  v3 endpoint and a Brevo-shaped `NOTIFY_API_KEY` (adapter payload conversion needed).
- `ADMIN_APP_URL` controls the agenda link included in the email.

## Tests

`npm test` covers slot math, timezone boundaries (Lima offset), Sunday/holiday rules, lead time,
honeypot/timing/phone validation, Turnstile fail-closed, cross-origin rejection. Local E2E
(2026-12-07): create→pending, duplicate→409, slot removed, admin confirm→paid, wrong token→403,
cancel OK, events `booking_start/booking_complete/appointment_cancelled` written.
