# Mail relay (Windows machine)

Receives signed booking notifications from the Cloudflare Pages Function and sends them by
SMTP. Intended to run on the home machine, exposed only through a Cloudflare Tunnel.

## Setup

1. Install Node.js 20+ on the Windows machine.
2. Copy this folder there and run `npm install`.
3. Create a Cloudflare Tunnel: `cloudflared tunnel create mail-relay`, then
   `cloudflared tunnel route dns mail-relay mail-relay.orationmail.com` (or any hostname you own),
   and point it at `http://127.0.0.1:8787`:
   ```yaml
   tunnel: <tunnel-id>
   credentials-file: C:\Users\<you>\.cloudflared\<tunnel-id>.json
   ingress:
     - hostname: mail-relay.orationmail.com
       service: http://127.0.0.1:8787
     - service: http_status:404
   ```
4. Run as a service (NSSM or Task Scheduler "At startup") with env vars set:

   - `NOTIFY_WEBHOOK_SECRET` — same value as the Pages env var (generate: `openssl rand -hex 32`)
   - `SMTP_HOST`, `SMTP_PORT` (587 STARTTLS or 465 SSL), `SMTP_SECURE` (true for 465)
   - `SMTP_USER`, `SMTP_PASS`
   - `MAIL_FROM` — must be an address the SMTP account is allowed to send as

5. Verify: `curl http://127.0.0.1:8787/health` → `{"ok":true}`.

Security notes:
- Bind stays on 127.0.0.1; only the tunnel exposes it.
- Requests must carry a valid HMAC (`x-notify-timestamp` + `x-notify-signature`, ±5 min window).
- Rate limited to 10 sends/minute; 64 KB body cap.
- Never expose SMTP ports to the internet; the relay is the only ingress.
