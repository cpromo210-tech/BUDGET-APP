// Tests for the accounts server. Run: node worker/test.mjs   (uses Node's built-in SQLite as a stand-in for D1)
import { DatabaseSync } from 'node:sqlite';
import { api } from './index.js';
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const raw = new DatabaseSync(':memory:');
const stmt = (sql) => ({ sql, args: [], bind(...a) { this.args = a; return this; },
  async first() { return raw.prepare(this.sql).get(...this.args) || null; },
  async run() { raw.prepare(this.sql).run(...this.args); return { success: true }; } });
const DB = { prepare: stmt, async batch(list) { for (const s of list) raw.prepare(s.sql).run(...s.args); } };
const CID = '929282963557-g4vne9gr0i9kpa0r1q2lueojjcfuth0c.apps.googleusercontent.com';
const google = (tok) => async (u) => {
  const t = decodeURIComponent(u.split('id_token=')[1]);
  const map = { goodtoken_aaaaaaaaaaaaaa: { aud: CID, iss: 'https://accounts.google.com', exp: String(Date.now() / 1000 + 600), sub: '123', email: 'a@b.c', given_name: 'Pat' },
    wrongaud_aaaaaaaaaaaaaaa: { aud: 'other', iss: 'accounts.google.com', exp: String(Date.now() / 1000 + 600), sub: '9' },
    expired_aaaaaaaaaaaaaaaa: { aud: CID, iss: 'accounts.google.com', exp: '1', sub: '9' } };
  return map[t] ? { ok: true, json: async () => map[t] } : { ok: false, json: async () => ({}) };
};
const call = async (method, path, body, token, origin = 'https://getbymoney.com') => {
  const headers = new Headers({ 'content-type': 'application/json' }); if (token) headers.set('authorization', 'Bearer ' + token); if (origin) headers.set('origin', origin);
  const req = new Request('https://getbymoney.com' + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const r = await api(req, { DB }, new URL(req.url), google());
  return { status: r.status, body: await r.json() };
};
const plan = (n) => JSON.stringify({ months: [{ income: [], bills: [] }], junEnd: n, setupDone: true });

let r = await call('POST', '/api/signin', { credential: 'wrongaud_aaaaaaaaaaaaaaa' }); ok(r.status === 401, 'token made for another app is refused');
r = await call('POST', '/api/signin', { credential: 'expired_aaaaaaaaaaaaaaaa' }); ok(r.status === 401, 'expired token is refused');
r = await call('POST', '/api/signin', { credential: 'goodtoken_aaaaaaaaaaaaaa' }, null, 'https://evil.example'); ok(r.status === 403, 'other websites cannot sign in for Getby');
r = await call('POST', '/api/signin', { credential: 'goodtoken_aaaaaaaaaaaaaa' }); const tok = r.body.token;
ok(r.status === 200 && /^[a-f0-9]{64}$/.test(tok) && r.body.name === 'Pat' && r.body.plan === null, 'Google sign-in works and starts with no plan');
r = await call('GET', '/api/plan', null, null); ok(r.status === 401, 'no token, no plan');
r = await call('GET', '/api/plan', null, tok); ok(r.status === 404, 'nothing stored yet');
r = await call('PUT', '/api/plan', { data: plan(100), base: 0 }, tok); ok(r.status === 200 && r.body.ver === 1, 'first backup saves as version 1');
r = await call('PUT', '/api/plan', { data: plan(200), base: 0 }, tok); ok(r.status === 409 && r.body.ver === 1, 'an older device cannot overwrite a newer copy by accident');
r = await call('PUT', '/api/plan', { data: plan(200), base: 1 }, tok); ok(r.status === 200 && r.body.ver === 2, 'next backup is version 2');
r = await call('PUT', '/api/plan', { data: '{"x":1}', base: 2 }, tok); ok(r.status === 400, 'something that is not a plan is refused');
r = await call('PUT', '/api/plan', { data: 'x'.repeat(1000001), base: 2 }, tok); ok(r.status === 413, 'oversized data is refused');
r = await call('GET', '/api/plan', null, tok); ok(r.status === 200 && JSON.parse(r.body.data).junEnd === 200 && r.body.ver === 2, 'the plan comes back exactly');
const r2 = await call('POST', '/api/signin', { credential: 'goodtoken_aaaaaaaaaaaaaa' }); ok(r2.body.plan && r2.body.plan.ver === 2 && r2.body.token !== tok, 'signing in on a second phone finds the saved plan');
r = await call('POST', '/api/name', { name: 'Patty' }, tok); r = await call('POST', '/api/signin', { credential: 'goodtoken_aaaaaaaaaaaaaa' }); ok(r.body.name === 'Patty', 'their chosen name is kept');
r = await call('POST', '/api/signout', null, tok); r = await call('GET', '/api/plan', null, tok); ok(r.status === 401, 'signing out ends that phone\'s session');
r = await call('GET', '/api/plan', null, r2.body.token); ok(r.status === 200, 'the other phone stays signed in');
r = await call('DELETE', '/api/account', null, r2.body.token); ok(r.status === 200, 'delete my account');
ok(!raw.prepare('SELECT * FROM plans').get() && !raw.prepare('SELECT * FROM users').get() && !raw.prepare('SELECT * FROM sessions').get(), 'nothing is left after delete');
console.log(fails ? '\n' + fails + ' FAILED' : '\nALL PASS'); process.exit(fails ? 1 : 0);
