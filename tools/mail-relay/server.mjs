#!/usr/bin/env node
// Mail relay for the Noemi booking notifier.
// Runs on the Windows machine; reachable only through a Cloudflare Tunnel.
// Verifies HMAC-signed requests from the Cloudflare Pages Function, then sends via SMTP.
//
// Env (set as Windows environment variables or in a local .env loaded by your runner):
//   NOTIFY_WEBHOOK_SECRET   shared secret (must match Pages env)
//   SMTP_HOST SMTP_PORT SMTP_SECURE SMTP_USER SMTP_PASS
//   MAIL_FROM               e.g. "Noemi Parrales Beauty Studio <citas@orationmail.com>"
//   PORT (default 8787), BIND (default 127.0.0.1)
import http from 'node:http';
import crypto from 'node:crypto';
import { parseEnv } from 'node:util';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import nodemailer from 'nodemailer';

// Load .env beside the script if present (values never printed).
const root = dirname(fileURLToPath(import.meta.url));
const envPath = join(root, '.env');
if (existsSync(envPath)) {
  const parsed = parseEnv(readFileSync(envPath, 'utf8'));
  for (const [k, v] of Object.entries(parsed)) {
    if (!(k in process.env)) process.env[k] = v;
  }
}

const {
  NOTIFY_WEBHOOK_SECRET,
  SMTP_HOST, SMTP_PORT = '587', SMTP_SECURE = 'false', SMTP_USER, SMTP_PASS,
  PORT = '8787', BIND = '127.0.0.1',
} = process.env;
const MAIL_FROM = process.env.MAIL_FROM || process.env.NOTIFY_FROM;

if (!NOTIFY_WEBHOOK_SECRET) { console.error('NOTIFY_WEBHOOK_SECRET is required'); process.exit(1); }
if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS || !MAIL_FROM) {
  console.error('SMTP_HOST, SMTP_USER, SMTP_PASS and MAIL_FROM are required');
  process.exit(1);
}

const transporter = nodemailer.createTransport({
  host: SMTP_HOST,
  port: Number(SMTP_PORT),
  secure: SMTP_SECURE === 'true',
  auth: { user: SMTP_USER, pass: SMTP_PASS },
});

const WINDOW_SECONDS = 300;
const MAX_PER_MINUTE = 10;
const sentTimes = [];

function safeEqual(a, b) {
  const ba = Buffer.from(a); const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function authorized(req, rawBody) {
  const ts = req.headers['x-notify-timestamp'];
  const sig = req.headers['x-notify-signature'];
  if (typeof ts !== 'string' || typeof sig !== 'string') return false;
  const t = Number(ts);
  if (!Number.isFinite(t) || Math.abs(Date.now() / 1000 - t) > WINDOW_SECONDS) return false;
  const expected = 'v1=' + crypto.createHmac('sha256', NOTIFY_WEBHOOK_SECRET).update(ts + '.' + rawBody).digest('hex');
  return safeEqual(expected, sig);
}

function rateLimited() {
  const cutoff = Date.now() - 60_000;
  while (sentTimes.length && sentTimes[0] < cutoff) sentTimes.shift();
  if (sentTimes.length >= MAX_PER_MINUTE) return true;
  sentTimes.push(Date.now());
  return false;
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end('{"ok":true}');
  }
  if (req.method !== 'POST' || req.url !== '/send') {
    res.writeHead(404); return res.end();
  }
  const chunks = [];
  req.on('data', (c) => { chunks.push(c); if (Buffer.concat(chunks).length > 64 * 1024) req.destroy(); });
  req.on('end', async () => {
    const raw = Buffer.concat(chunks).toString('utf8');
    if (!authorized(req, raw)) { res.writeHead(401); return res.end('unauthorized'); }
    if (rateLimited()) { res.writeHead(429); return res.end('rate limited'); }
    let body;
    try { body = JSON.parse(raw); } catch { res.writeHead(400); return res.end('bad json'); }
    const to = Array.isArray(body.to) ? body.to.filter((x) => typeof x === 'string').slice(0, 10) : [];
    if (to.length === 0 || typeof body.subject !== 'string' || typeof body.text !== 'string') {
      res.writeHead(400); return res.end('bad payload');
    }
    try {
      await transporter.sendMail({
        from: MAIL_FROM,
        to: to.join(', '),
        subject: body.subject.slice(0, 200),
        text: body.text.slice(0, 20_000),
      });
      console.log(new Date().toISOString(), 'sent:', body.subject);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    } catch (err) {
      console.error(new Date().toISOString(), 'smtp error:', String(err).slice(0, 300));
      res.writeHead(502); res.end('smtp failed');
    }
  });
});

server.listen(Number(PORT), BIND, () => {
  console.log(`mail-relay listening on ${BIND}:${PORT}`);
});
