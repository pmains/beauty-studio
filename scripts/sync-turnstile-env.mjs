// Reads turnstile.env / notify.env (never printed) and merges them into .dev.vars.
// Usage: node scripts/sync-turnstile-env.mjs
import { parseEnv } from 'node:util';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const devPath = join(root, '.dev.vars');
let lines = existsSync(devPath) ? readFileSync(devPath, 'utf8').split('\n') : [];
const setKey = (key, value) => {
  const idx = lines.findIndex((l) => l.startsWith(key + '='));
  if (idx >= 0) lines[idx] = key + '=' + value; else lines.push(key + '=' + value);
};

// --- Turnstile ---
const tsPath = join(root, 'turnstile.env');
if (existsSync(tsPath)) {
  const env = parseEnv(readFileSync(tsPath, 'utf8'));
  const secret = env.TURNSTILE_SECRET_KEY || env.SECRET_KEY || env.TURNSTILE_SECRET || env.SECRET;
  if (!secret || !/^\S{20,}$/.test(secret)) {
    console.error('No valid secret found in turnstile.env (expected TURNSTILE_SECRET_KEY or SECRET)');
    process.exit(1);
  }
  const EXPECTED_SITEKEY = '0x4AAAAAAGlR-UvnpzicHAkM';
  if (env.SITE_KEY && env.SITE_KEY !== EXPECTED_SITEKEY) {
    console.warn('Warning: SITE_KEY in turnstile.env does not match the embedded sitekey in reservar.astro');
  }
  setKey('TURNSTILE_SECRET_KEY', secret);
  setKey('TURNSTILE_BYPASS', 'false');
  const ensureRandom = (key) => {
    if (lines.some((l) => l.startsWith(key + '=') && l.length > key.length + 1)) return;
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    setKey(key, Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join(''));
  };
  ensureRandom('EVENT_API_TOKEN');
  ensureRandom('ADMIN_SESSION_SECRET');
  if (!lines.some((l) => l.startsWith('ADMIN_PASSWORD=') && l.length > 'ADMIN_PASSWORD='.length)) {
    setKey('ADMIN_PASSWORD', 'testtoken');
  }
  console.log('Wired TURNSTILE_SECRET_KEY (len ' + secret.length + ') into .dev.vars; bypass disabled.');
}

// --- Email notifications (SMTP or Resend) ---
const mailPath = join(root, 'notify.env');
if (existsSync(mailPath)) {
  const env = parseEnv(readFileSync(mailPath, 'utf8'));
  const allowed = ['NOTIFY_PROVIDER', 'NOTIFY_API_KEY', 'NOTIFY_EMAILS', 'NOTIFY_FROM', 'NOTIFY_API_URL', 'NOTIFY_WEBHOOK_URL', 'NOTIFY_WEBHOOK_SECRET', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'ADMIN_APP_URL', 'ADMIN_PASSWORD', 'ADMIN_PASSWORD_HASH'];
  let n = 0;
  for (const key of allowed) {
    if (env[key] && env[key].length > 0) { setKey(key, env[key]); n += 1; }
  }
  if (n > 0) console.log(`Wired ${n} notification setting(s) into .dev.vars (values hidden).`);
} else {
  console.log('notify.env not present; notification provider remains disabled.');
}

writeFileSync(devPath, lines.join('\n'), { mode: 0o600 });
console.log('.dev.vars written (mode 600).');
