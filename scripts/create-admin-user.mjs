#!/usr/bin/env node
// Create or update an admin account.
// Usage: node scripts/create-admin-user.mjs <username> [password] [--display "Name"] [--role admin]
// Prints SQL for: npx wrangler d1 execute <db> --remote --command "..."
// For local sqlite: sqlite3 <file> < generated.sql
import crypto from 'node:crypto';

const args = process.argv.slice(2);
const username = (args[0] || '').trim().toLowerCase();
if (!username || !/^[a-z0-9._@-]{3,64}$/.test(username)) {
  console.error('Usage: node scripts/create-admin-user.mjs <username> [password] [--display "Name"] [--role admin]');
  process.exit(1);
}
let password = args[1] && !args[1].startsWith('--') ? args[1] : '';
if (!password) password = crypto.randomBytes(9).toString('base64url');
const displayIdx = args.indexOf('--display');
const display = displayIdx >= 0 ? (args[displayIdx + 1] || username) : username;
const roleIdx = args.indexOf('--role');
const role = roleIdx >= 0 ? (args[roleIdx + 1] || 'admin') : 'admin';

const ITER = 100000;
const salt = crypto.randomBytes(16);
const hash = crypto.pbkdf2Sync(password, salt, ITER, 32, 'sha256');
const record = 'pbkdf2$' + ITER + '$' + salt.toString('base64') + '$' + hash.toString('base64');
const now = new Date().toISOString();

const sql = `INSERT INTO admin_users (username, password_hash, display_name, role, disabled, created_at, updated_at)
VALUES ('${username}', '${record}', '${display.replace(/'/g, "''")}', '${role}', 0, '${now}', '${now}')
ON CONFLICT(username) DO UPDATE SET password_hash = excluded.password_hash, display_name = excluded.display_name, role = excluded.role, disabled = 0, updated_at = excluded.updated_at;`;

console.log('-- account:', username, '| role:', role);
console.log(sql);
console.error('password (shown once): ' + password);
