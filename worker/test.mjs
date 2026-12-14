// Tests for the accounts server. Run: node worker/test.mjs   (uses Node's built-in SQLite as a stand-in for D1)
import { DatabaseSync } from 'node:sqlite';
import { api } from './index.js';
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const raw = new DatabaseSync(':memory:');
const stmt = (sql) => ({ sql, args: [], bind(...a) { this.args = a; return this; },
  async first() { return raw.prepare(this.sql).get(...this.args) || null; },
  async all() { return { results: raw.prepare(this.sql).all(...this.args) }; },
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
let ip = '1.1.1.1', env = { DB };
const call = async (method, path, body, token, origin = 'https://getbymoney.com') => {
  const headers = new Headers({ 'content-type': 'application/json' }); if (token) headers.set('authorization', 'Bearer ' + token); if (origin) headers.set('origin', origin); headers.set('cf-connecting-ip', ip);
  const req = new Request('https://getbymoney.com' + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const r = await api(req, env, new URL(req.url), google());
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
// ---- problem reports ----
r = await call('POST', '/api/report', { msg: '  ' }); ok(r.status === 400, 'an empty report is refused');
r = await call('POST', '/api/report', { msg: 'hi there' }, null, 'https://evil.example'); ok(r.status === 403, 'other websites cannot send reports');
r = await call('POST', '/api/report', { kind: 'numbers', msg: 'My <b>rent</b> is wrong', contact: 'x@y.z', info: { v: 'B21' }, plan: plan(55) }); const rep = r.body;
ok(r.status === 200 && /^[2-9A-Z]{6}$/.test(rep.id) && /^[a-f0-9]{32}$/.test(rep.key), 'anyone can send a report without an account');
r = await call('POST', '/api/report', { kind: 'zzz', msg: 'bad plan', plan: '{"x":1}' }); ok(raw.prepare('SELECT kind, plan FROM reports WHERE id = ?').get(r.body.id).kind === 'other' && raw.prepare('SELECT plan FROM reports WHERE id = ?').get(r.body.id).plan === null, 'junk in place of numbers is dropped');
ok(!JSON.stringify(raw.prepare('SELECT * FROM reports').all()).includes('1.1.1.1'), 'the sender\'s address is never stored');
r = await call('GET', '/api/inbox'); ok(r.status === 401, 'the inbox needs a sign-in');
const own = (await call('POST', '/api/signin', { credential: 'goodtoken_aaaaaaaaaaaaaa' })).body; ok(own.admin === false, 'a normal person is not the owner');
r = await call('GET', '/api/inbox', null, own.token); const r3 = await call('POST', '/api/inbox/plan', { id: rep.id }, own.token); ok(r.status === 404 && r3.status === 404, 'a signed-in person who is not the owner cannot see any report');
r = await call('POST', '/api/inbox', { id: rep.id, status: 'fixed' }, own.token); ok(r.status === 404 && raw.prepare('SELECT status FROM reports WHERE id = ?').get(rep.id).status === 'new', 'or change one');
raw.prepare("INSERT INTO admins SELECT id FROM users WHERE email = 'a@b.c'").run();
r = await call('GET', '/api/me', null, own.token); ok(r.body.admin === true && r.body.fresh === 2, 'the owner sees how many are new');
r = await call('GET', '/api/inbox', null, own.token); const it = r.body.items.find(x => x.id === rep.id); ok(r.body.items.length === 2 && it.msg.includes('<b>rent') && it.has_plan === 1 && !('plan' in it) && !('key_hash' in it), 'the owner reads the reports');
r = await call('POST', '/api/inbox/plan', { id: rep.id }, own.token); ok(JSON.parse(r.body.plan).junEnd === 55, 'and the numbers, when they were included');
await call('POST', '/api/inbox', { id: rep.id, status: 'fixed', reply: 'Fixed. Open Getby again.' }, own.token);
r = await call('POST', '/api/report/status', { items: [{ id: rep.id, key: rep.key }, { id: rep.id, key: 'wrong' }] }); ok(r.body.items.length === 1 && r.body.items[0].status === 'fixed' && /Open Getby/.test(r.body.items[0].reply), 'the sender sees the reply, only with their own key');
for (let i = 0; i < 6; i++) await call('POST', '/api/report', { msg: 'flood ' + i }); r = await call('POST', '/api/report', { msg: 'one too many' }); ok(r.status === 429, 'one connection cannot flood the inbox');
ip = '2.2.2.2'; r = await call('POST', '/api/report', { msg: 'someone else' }); ok(r.status === 200, 'other people still can');
raw.prepare('UPDATE reports SET created = ? WHERE id = ?').run(Date.now() - 31 * 86400000, rep.id); await call('POST', '/api/report', { msg: 'later' }); ok(raw.prepare('SELECT plan FROM reports WHERE id = ?').get(rep.id).plan === null, 'included numbers are deleted after 30 days');
raw.prepare('UPDATE reports SET created = ? WHERE id = ?').run(Date.now() - 181 * 86400000, rep.id); await call('POST', '/api/report', { msg: 'much later' }); ok(!raw.prepare('SELECT id FROM reports WHERE id = ?').get(rep.id), 'old reports are deleted after 180 days');
r = await call('POST', '/api/report', { msg: 'from my account', plan: plan(1) }, own.token); await call('DELETE', '/api/account', null, own.token); ok(!raw.prepare('SELECT id FROM reports WHERE id = ?').get(r.body.id), 'deleting an account deletes its reports too');
env = { DB, OWNER_EMAIL: 'o@o.o', MAIL: { send() { throw new Error('mail down'); } } }; ip = '3.3.3.3'; r = await call('POST', '/api/report', { msg: 'mail is down' }); ok(r.status === 200, 'a report is kept even if the email cannot be sent');
// ---- Phase 1: logins end, daily cleanup, limits, sizes ----
env = { DB }; ip = '4.4.4.4';
const DAYMS = 86400000, fresh = async () => (await call('POST', '/api/signin', { credential: 'goodtoken_aaaaaaaaaaaaaa' })).body.token;
let t1 = await fresh(); raw.prepare('UPDATE sessions SET seen = ? WHERE user_id = (SELECT id FROM users LIMIT 1)').run(Date.now() - 91 * DAYMS);
r = await call('GET', '/api/me', null, t1); ok(r.status === 401 && !raw.prepare('SELECT hash FROM sessions').get(), 'a login not used for 90 days ends and is deleted');
t1 = await fresh(); raw.prepare('UPDATE sessions SET created = ?, seen = ?').run(Date.now() - 366 * DAYMS, Date.now());
r = await call('GET', '/api/me', null, t1); ok(r.status === 401, 'no login lasts more than a year, even if used every day');
t1 = await fresh(); r = await call('GET', '/api/me', null, t1); ok(r.status === 200, 'a fresh login works');
raw.prepare("INSERT OR IGNORE INTO admins SELECT id FROM users WHERE email = 'a@b.c'").run();
r = await call('POST', '/api/inbox', null, t1); ok(r.status === 400, 'an empty request to the inbox is refused, not a server error');
r = await call('POST', '/api/report', { msg: 'big numbers', plan: JSON.stringify({ months: [], pad: 'x'.repeat(200001) }) }); ok(r.status === 200 && raw.prepare('SELECT plan FROM reports WHERE id = ?').get(r.body.id).plan === null, 'numbers over 200 KB are not kept in a report');
{ const headers = new Headers({ 'content-type': 'application/json', origin: 'https://getbymoney.com', 'content-length': '5000000', authorization: 'Bearer ' + t1 });
  const req = new Request('https://getbymoney.com/api/plan', { method: 'PUT', headers, body: '{}' }); const x = await api(req, env, new URL(req.url), google());
  ok(x.status === 413 && x.headers.get('x-content-type-options') === 'nosniff', 'a huge upload is turned away before it is read'); }
ip = '5.5.5.5'; let n429 = 0; for (let i = 0; i < 45; i++) { const x = await call('POST', '/api/signin', { credential: 'expired_aaaaaaaaaaaaaaaa' }); if (x.status === 429) n429++; }
ok(n429 === 5, 'one connection gets 40 sign-in tries a day'); ip = '6.6.6.6'; r = await call('POST', '/api/signin', { credential: 'goodtoken_aaaaaaaaaaaaaa' }); ok(r.status === 200, 'others still can sign in');
r = await call('PUT', '/api/plan', { data: plan(7), base: 0, force: 1 }, t1); ok(r.status === 200, 'normal saving works');
raw.prepare("UPDATE hits SET n = 1500 WHERE k LIKE 'save:%'").run(); r = await call('PUT', '/api/plan', { data: plan(8), base: 0, force: 1 }, t1); ok(r.status === 429, 'a runaway device is stopped at 1500 saves a day');
{ const { cleanup } = await import('./index.js'); const now = Date.now();
  raw.prepare("INSERT INTO reports (id, key_hash, created, msg, plan, ip) VALUES ('OLDNUM', 'k', ?, 'm', '{}', 'x')").run(now - 31 * DAYMS);
  raw.prepare("INSERT INTO reports (id, key_hash, created, msg) VALUES ('OLDALL', 'k', ?, 'm')").run(now - 181 * DAYMS);
  raw.prepare("INSERT INTO hits (k, day, n) VALUES ('old', 1, 1)").run(); raw.prepare('UPDATE sessions SET seen = ? WHERE hash = (SELECT hash FROM sessions LIMIT 1)').run(now - 100 * DAYMS);
  const before = raw.prepare('SELECT COUNT(*) AS n FROM sessions').get().n;
  await cleanup(DB);
  const o = raw.prepare("SELECT plan, ip FROM reports WHERE id = 'OLDNUM'").get();
  ok(o.plan === null && o.ip === null && !raw.prepare("SELECT id FROM reports WHERE id = 'OLDALL'").get() && !raw.prepare("SELECT k FROM hits WHERE k = 'old'").get() && raw.prepare('SELECT COUNT(*) AS n FROM sessions').get().n === before - 1,
    'the daily cleanup removes old numbers, old reports, old counters and run-out logins without any new report'); }
console.log(fails ? '\n' + fails + ' FAILED' : '\nALL PASS'); process.exit(fails ? 1 : 0);
