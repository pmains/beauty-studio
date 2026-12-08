#!/usr/bin/env node
// Set an admin password directly (no copy/paste SQL). Local by default; --remote <db> for Cloudflare.
// Usage:
//   node scripts/set-admin-password.mjs <email> ['password'] [--display "Name"]
//   node scripts/set-admin-password.mjs <email> ['password'] --remote noemi-ci
// Omit the password to generate one (printed once).
import crypto from 'node:crypto';
import readline from 'node:readline';
import { execFileSync } from 'node:child_process';
import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const email = (args[0] || '').trim().toLowerCase();
if (!email || email.startsWith('-') || !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) {
  console.error('Usage: node scripts/set-admin-password.mjs <email> [password] [--display "Name"] [--remote dbname]');
  process.exit(1);
}
const promptIdx = args.indexOf('--prompt');
async function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = () => {};
    rl.question(question, (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer); });
  });
}
const fileIdx = args.indexOf('--password-file');
let password = '';
if (promptIdx >= 0) {
  password = (await askHidden('Contraseña: ')).replace(/\s+$/, '');
  if (!password) { console.error('Empty password.'); process.exit(1); }
} else if (fileIdx >= 0) {
  const path = args[fileIdx + 1];
  if (!path) { console.error('--password-file requires a path'); process.exit(1); }
  password = readFileSync(path, 'utf8').split(/\r?\n/)[0].trim();
  if (!password) { console.error('password file is empty'); process.exit(1); }
} else {
  password = args[1] && !args[1].startsWith('--') ? args[1] : '';
}
const generated = !password;
if (!password) password = crypto.randomBytes(9).toString('base64url');
const displayIdx = args.indexOf('--display');
const display = displayIdx >= 0 ? (args[displayIdx + 1] || email) : email;
const remoteIdx = args.indexOf('--remote');
const remoteDb = remoteIdx >= 0 ? args[remoteIdx + 1] : null;

const ITER = 100000;
const salt = crypto.randomBytes(16);
const hash = crypto.pbkdf2Sync(password, salt, ITER, 32, 'sha256');
const record = 'pbkdf2$' + ITER + '$' + salt.toString('base64') + '$' + hash.toString('base64');
const now = new Date().toISOString();
const sql = `INSERT INTO admin_users (username, password_hash, display_name, role, disabled, created_at, updated_at)
VALUES ('${email}', '${record}', '${display.replace(/'/g, "''")}', 'admin', 0, '${now}', '${now}')
ON CONFLICT(username) DO UPDATE SET password_hash = excluded.password_hash, display_name = excluded.display_name, disabled = 0, updated_at = excluded.updated_at;`;

function findLocalDb() {
  const base = join(process.cwd(), '.wrangler/state/v3/d1');
  const stack = [base];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try { entries = readdirSync(dir); } catch { continue; }
    for (const name of entries) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) stack.push(p);
      else if (name.endsWith('.sqlite') && !name.startsWith('metadata') && !name.endsWith('-wal') && !name.endsWith('-shm')) return p;
    }
  }
  return null;
}

if (remoteDb) {
  execFileSync('npx', ['wrangler', 'd1', 'execute', remoteDb, '--remote', '--command', sql], { stdio: 'inherit' });
  console.log('Applied remotely to', remoteDb);
} else {
  const db = findLocalDb();
  if (!db) { console.error('Local D1 database not found under .wrangler/state/v3/d1'); process.exit(1); }
  execFileSync('sqlite3', [db], { input: sql + '\nselect username, updated_at from admin_users where username=\'' + email + '\';\n', stdio: ['pipe', 'inherit', 'inherit'] });
  console.log('Applied locally:', email);
}
if (generated) console.log('Temporary password: ' + password);
