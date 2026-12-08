import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hashPassword,
  verifyPasswordHash,
  issueSession,
  verifySession,
  readCookie,
  isAdminRequest,
  sessionUser,
} from '../functions/lib/admin-auth.ts';
import { onRequestPost as login } from '../functions/api/admin/login.ts';

const env = { ADMIN_SESSION_SECRET: 'session-secret' };

test('PBKDF2 hashing round-trips and rejects wrong input', async () => {
  const stored = await hashPassword('correct horse');
  assert.match(stored, /^pbkdf2\$100000\$/);
  assert.equal(await verifyPasswordHash(stored, 'correct horse'), true);
  assert.equal(await verifyPasswordHash(stored, 'wrong'), false);
  assert.equal(await verifyPasswordHash('garbage', 'x'), false);
});

test('sessions carry the username and reject tampering', async () => {
  const now = Date.now();
  const token = (await issueSession(env, 'peter.mains@gmail.com', now))!;
  assert.equal(await verifySession(env, token, now), 'peter.mains@gmail.com');
  const [exp, , sig] = token.split('.');
  const forgedUser = btoa('noemi.parrales@hotmail.com');
  assert.equal(await verifySession(env, `${exp}.${forgedUser}.${sig}`, now), null);
  assert.equal(await verifySession(env, token, now + 13 * 60 * 60 * 1000), null);
});

test('cookie auth: session user, bearer fallback, anonymous rejection', async () => {
  const token = (await issueSession(env, 'peter.mains@gmail.com'))!;
  const req = new Request('https://x.test/api/admin/bookings', { headers: { cookie: `a=1; np_admin=${token}` } });
  assert.equal(readCookie(req, 'np_admin'), token);
  assert.equal(await sessionUser(env, req), 'peter.mains@gmail.com');
  assert.equal(await isAdminRequest(env, req), true);
  const bearer = new Request('https://x.test/api/admin/bookings', { headers: { authorization: 'Bearer machine' } });
  assert.equal(await isAdminRequest({ ...env, EVENT_API_TOKEN: 'machine' }, bearer), true);
  assert.equal(await isAdminRequest(env, new Request('https://x.test/api/admin/bookings')), false);
});

function fakeDb(row: { username: string } & Record<string, unknown>) {
  const db = {
    prepare(_sql: string) {
      const stmt: Record<string, unknown> = { args: [] };
      stmt.bind = (...args: unknown[]) => { stmt.args = args; return stmt; };
      stmt.first = async () => ((stmt.args as unknown[])[0] === row.username ? row : null);
      stmt.run = async () => ({ success: true });
      return stmt;
    },
  };
  return db as unknown as D1Database;
}

const loginReq = (body: unknown, origin = 'https://x.test') => new Request('https://x.test/api/admin/login', {
  method: 'POST',
  headers: { origin, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

test('login: account lookup, cookie issuance, failures', async () => {
  const row = {
    username: 'peter.mains@gmail.com',
    password_hash: await hashPassword('s3cret'),
    display_name: 'Peter',
    role: 'admin',
    disabled: 0,
  };
  const okEnv = { ...env, DB: fakeDb(row) };
  const good = await login({ request: loginReq({ username: 'Peter.Mains@Gmail.com', password: 's3cret' }), env: okEnv });
  assert.equal(good.status, 200);
  const cookie = good.headers.get('set-cookie') ?? '';
  assert.match(cookie, /np_admin=/);
  assert.match(cookie, /HttpOnly/);
  const body = await good.json() as { username: string };
  assert.equal(body.username, 'peter.mains@gmail.com');

  const bad = await login({ request: loginReq({ username: 'peter.mains@gmail.com', password: 'nope' }), env: okEnv });
  assert.equal(bad.status, 401);

  const unknown = await login({ request: loginReq({ username: 'nobody@x.com', password: 's3cret' }), env: okEnv });
  assert.equal(unknown.status, 401);

  const cross = await login({ request: loginReq({ username: 'peter.mains@gmail.com', password: 's3cret' }, 'https://evil.example'), env: okEnv });
  assert.equal(cross.status, 403);
});
