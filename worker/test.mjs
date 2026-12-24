// Tests for the accounts server. Run: node worker/test.mjs   (uses Node's built-in SQLite as a stand-in for D1)
import { DatabaseSync } from 'node:sqlite';
import worker, { api } from './index.js';
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const raw = new DatabaseSync(':memory:');
let asked = 0; // how many times the database was used
const stmt = (sql) => ({ sql, args: [], bind(...a) { this.args = a; return this; },
  async first() { asked++; return raw.prepare(this.sql).get(...this.args) || null; },
  async all() { asked++; return { results: raw.prepare(this.sql).all(...this.args) }; },
  async run() { asked++; raw.prepare(this.sql).run(...this.args); return { success: true }; } });
const DB = { prepare: stmt, async batch(list) { asked++; raw.exec('BEGIN'); try { for (const s of list) raw.prepare(s.sql).run(...s.args); raw.exec('COMMIT'); } catch (e) { raw.exec('ROLLBACK'); throw e; } } };
const CID = '929282963557-g4vne9gr0i9kpa0r1q2lueojjcfuth0c.apps.googleusercontent.com';
// A stand-in for Google: our own key signs the tokens, and the server is handed the public half where it would fetch Google's.
const b64 = (x) => Buffer.from(x).toString('base64url'), RSA = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
const pair = () => crypto.subtle.generateKey(RSA, true, ['sign', 'verify']), jwk = async (k, kid) => ({ ...(await crypto.subtle.exportKey('jwk', k.publicKey)), kid });
const gk = await pair(), evil = await pair(), secs = () => Math.floor(Date.now() / 1000);
const token = async (claims = {}, head = {}, k = gk) => {
  const p = b64(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT', ...head })) + '.' + b64(JSON.stringify({ aud: CID, iss: 'https://accounts.google.com', iat: secs(), exp: secs() + 600, sub: '123', email: 'a@b.c', given_name: 'Pat', ...claims }));
  return p + '.' + b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', k.privateKey, Buffer.from(p)));
};
let keys = [await jwk(gk, 'k1')], fetches = 0, down = false;
const google = async () => { fetches++; if (down) throw new Error('no route'); return new Response(JSON.stringify({ keys }), { headers: { 'cache-control': 'public, max-age=20000' } }); };
const good = await token(), wrongaud = await token({ aud: 'other' }), expired = await token({ exp: secs() - 120 });
let ip = '1.1.1.1', env = { DB };
const call = async (method, path, body, token, origin = 'https://getbymoney.com') => {
  const headers = new Headers({ 'content-type': 'application/json' }); if (token) headers.set('authorization', 'Bearer ' + token); if (origin) headers.set('origin', origin); headers.set('cf-connecting-ip', ip);
  const req = new Request('https://getbymoney.com' + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const r = await api(req, env, new URL(req.url), google);
  return { status: r.status, body: await r.json(), headers: r.headers };
};
const plan = (n) => JSON.stringify({ months: [{ income: [], bills: [] }], junEnd: n, setupDone: true });

let r = await call('POST', '/api/signin', { credential: wrongaud }); ok(r.status === 401, 'token made for another app is refused');
r = await call('POST', '/api/signin', { credential: expired }); ok(r.status === 401, 'expired token is refused');
r = await call('POST', '/api/signin', { credential: good }, null, 'https://evil.example'); ok(r.status === 403, 'other websites cannot sign in for Getby');
r = await call('POST', '/api/signin', { credential: good }); const tok = r.body.token;
ok(r.status === 200 && /^[a-f0-9]{64}$/.test(tok) && r.body.name === 'Pat' && r.body.plan === null, 'Google sign-in works and starts with no plan');
r = await call('GET', '/api/plan', null, null); ok(r.status === 401, 'no token, no plan');
r = await call('GET', '/api/plan', null, tok); ok(r.status === 404, 'nothing stored yet');
r = await call('PUT', '/api/plan', { data: plan(100), base: 0 }, tok); ok(r.status === 200 && r.body.ver === 1, 'first backup saves as version 1');
r = await call('PUT', '/api/plan', { data: plan(200), base: 0 }, tok); ok(r.status === 409 && r.body.ver === 1, 'an older device cannot overwrite a newer copy by accident');
r = await call('PUT', '/api/plan', { data: plan(200), base: 1 }, tok); ok(r.status === 200 && r.body.ver === 2, 'next backup is version 2');
r = await call('PUT', '/api/plan', { data: '{"x":1}', base: 2 }, tok); ok(r.status === 400, 'something that is not a plan is refused');
r = await call('PUT', '/api/plan', { data: 'x'.repeat(1000001), base: 2 }, tok); ok(r.status === 413, 'oversized data is refused');
r = await call('GET', '/api/plan', null, tok); ok(r.status === 200 && JSON.parse(r.body.data).junEnd === 200 && r.body.ver === 2, 'the plan comes back exactly');
const r2 = await call('POST', '/api/signin', { credential: good }); ok(r2.body.plan && r2.body.plan.ver === 2 && r2.body.token !== tok, 'signing in on a second phone finds the saved plan');
r = await call('POST', '/api/name', { name: 'Patty' }, tok); r = await call('POST', '/api/signin', { credential: good }); ok(r.body.name === 'Patty', 'their chosen name is kept');
r = await call('POST', '/api/signout', null, tok); r = await call('GET', '/api/plan', null, tok); ok(r.status === 401, 'signing out ends that phone\'s session');
r = await call('GET', '/api/plan', null, r2.body.token); ok(r.status === 200, 'the other phone stays signed in');
const old = (await call('POST', '/api/signin', { credential: good })).body.token; raw.prepare('UPDATE sessions SET seen = 0').run();
r = await call('GET', '/api/plan', null, old); ok(r.status === 401, 'a phone unused for 90 days is signed out');
raw.prepare('UPDATE sessions SET seen = ?').run(Date.now()); r = await call('GET', '/api/plan', null, r2.body.token); ok(r.status === 200, 'phones in use stay signed in');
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
const own = (await call('POST', '/api/signin', { credential: good })).body; ok(own.admin === false, 'a normal person is not the owner');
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
raw.prepare('UPDATE reports SET created = ? WHERE id = ?').run(Date.now() - 31 * 86400000, rep.id); await worker.scheduled({}, env); ok(raw.prepare('SELECT plan FROM reports WHERE id = ?').get(rep.id).plan === null, 'included numbers are deleted after 30 days');
raw.prepare('UPDATE reports SET created = ? WHERE id = ?').run(Date.now() - 181 * 86400000, rep.id); await worker.scheduled({}, env); ok(!raw.prepare('SELECT id FROM reports WHERE id = ?').get(rep.id), 'old reports are deleted after 180 days');
r = await call('POST', '/api/report', { msg: 'from my account', plan: plan(1) }, own.token); await call('DELETE', '/api/account', null, own.token); ok(!raw.prepare('SELECT id FROM reports WHERE id = ?').get(r.body.id), 'deleting an account deletes its reports too');
env = { DB, OWNER_EMAIL: 'o@o.o', MAIL: { send() { throw new Error('mail down'); } } }; ip = '3.3.3.3'; r = await call('POST', '/api/report', { msg: 'mail is down' }); ok(r.status === 200, 'a report is kept even if the email cannot be sent');
// ---- server safety, 2026-12-22 ----
env = { DB }; const DAYMS = 86400000, wipe = () => raw.exec('DELETE FROM reports; DELETE FROM sessions; DELETE FROM users; DELETE FROM plans; DELETE FROM admins');
const count = (t) => raw.prepare('SELECT COUNT(*) AS n FROM ' + t).get().n, login = async (sub) => (await call('POST', '/api/signin', { credential: await token({ sub, email: sub + '@x.y' }) })).body.token;
const send = async (method, path, body, headers = {}) => { const req = new Request('https://getbymoney.com' + path, { method, headers: { 'cf-connecting-ip': ip, ...headers }, body, duplex: 'half' }); const x = await api(req, env, new URL(req.url), google); return { status: x.status, body: await x.json(), headers: x.headers }; };
const bigPlan = JSON.stringify({ months: [], pad: 'x'.repeat(200001) });
// S1
wipe(); ip = '4.4.4.4';
r = await call('POST', '/api/report', { msg: 'big numbers', plan: bigPlan }); ok(r.status === 200 && r.body.plan === false && raw.prepare('SELECT msg, plan FROM reports WHERE id = ?').get(r.body.id).plan === null, 'S1 numbers over 200 KB are left out, the message is kept, and the app is told');
r = await call('POST', '/api/report', { msg: 'wide letters', plan: JSON.stringify({ months: [], pad: '\u20ac'.repeat(70000) }) }); ok(r.body.plan === false, 'S1 the 200 KB is real bytes, not letters');
r = await call('POST', '/api/report', { msg: 'ok numbers', plan: plan(5) }); const r4 = await call('POST', '/api/report', { msg: 'no numbers' }); ok(r.body.plan === true && r4.status === 200 && !('plan' in r4.body), 'S1 normal numbers are kept, and a report without numbers says nothing about them');
wipe(); let sent = 0; for (let i = 0; i < 12; i++) { ip = '2001:db8:1:2:' + i.toString(16) + '::' + i; if ((await call('POST', '/api/report', { msg: 'hop ' + i })).status === 200) sent++; }
ok(sent === 8, 'S1 changing address inside one IPv6 home does not get past the cap'); ip = '2001:db8:1:3::1'; r = await call('POST', '/api/report', { msg: 'neighbour' }); ok(r.status === 200, 'S1 the home next door still can');
wipe(); const put = raw.prepare("INSERT INTO reports (id, key_hash, created, msg) VALUES (?, 'k', ?, 'm')"); for (let i = 0; i < 500; i++) put.run('F' + i, Date.now() - 5 * DAYMS);
r = await call('POST', '/api/report', { msg: 'inbox is full' }); ok(r.status === 429 && r.body.error === 'many' && Number(r.headers.get('retry-after')) > 0 && count('reports') === 500, 'S1 a full inbox (500) says try later and no unread report is lost');
raw.prepare("DELETE FROM reports WHERE id = 'F1'").run(); asked = 0; const again = await call('POST', '/api/report', { msg: 'asking again' }); ok(again.status === 429 && asked === 0, 'S1 asking again right after a refusal does not cost a count of the whole inbox'); ip = '4.4.4.5'; r = await call('POST', '/api/report', { msg: 'room again' }); ok(r.status === 200, 'S1 and takes reports again once there is room');
// S1 and S2: nothing below may touch the database
wipe(); let pulled = 0; const pour = () => new ReadableStream({ pull(c) { pulled++; c.enqueue(new Uint8Array(100000).fill(32)); if (pulled > 100) c.close(); } });
asked = 0; r = await send('POST', '/api/report', pour()); ok(r.status === 413 && pulled < 30 && asked === 0, 'S1 a huge upload with no stated size is cut off while reading');
r = await send('POST', '/api/report', '{}', { 'content-length': '5000000' }); ok(r.status === 413 && asked === 0, 'S1 a huge stated size is refused unread');
r = await send('POST', '/api/signin', JSON.stringify({ credential: 'x'.repeat(30000) })); ok(r.status === 413 && asked === 0, 'S2 small calls may only send small bodies');
r = await send('GET', '/api/plan', undefined, { origin: 'https://evil.example' }); ok(r.status === 403 && asked === 0, 'S2 other websites are refused without the database');
r = await send('GET', '/api/nope', undefined, { authorization: 'Bearer ' + 'a'.repeat(64) }); ok(r.status === 404 && asked === 0, 'S2 made-up addresses are refused without the database');
r = await send('GET', '/api/plan'); const r5 = await send('GET', '/api/plan', undefined, { authorization: 'Bearer nonsense' }); ok(r.status === 401 && r5.status === 401 && r5.body.error === 'signin' && asked === 0, 'S2 a missing or misshapen sign-in is refused without the database');
let odd = 0; for (const b of ['null', '[]', '5', '"x"', '{', '[[[[', '{"msg":{"toString":1}}', '{"__proto__":{"msg":"hello"}}']) for (const p of ['/api/report', '/api/signin', '/api/report/status']) { const x = await send('POST', p, b); if (x.status >= 500 || (p === '/api/report' && x.status !== 400)) odd++; } ok(odd === 0 && count('reports') === 0, 'oddly shaped requests are refused, never a crash');
r = await send('GET', '/api/plan'); ok(r.headers.get('x-content-type-options') === 'nosniff' && r.headers.get('cache-control') === 'no-store', 'answers carry the safety headers');
// S3: a stand-in for Cloudflare's counter
const counter = (max) => { const n = {}; return { n, async limit({ key }) { n[key] = (n[key] || 0) + 1; return { success: n[key] <= max }; } }; };
const A = await login('A1'), B = await login('B1'); env = { DB, RL_SAVE: counter(30), RL_SIGNIN: counter(20), RL_REPORT: counter(10), RL_API: counter(300) };
let okd = 0, last; for (let i = 0; i < 35; i++) { last = await call('PUT', '/api/plan', { data: plan(i), force: 1 }, A); if (last.status === 200) okd++; }
ok(okd === 30 && last.status === 429 && last.body.error === 'many' && last.headers.get('retry-after') === '60', 'S3 30 saves a minute, then try again in a minute'); r = await call('PUT', '/api/plan', { data: plan(1), force: 1 }, B); ok(r.status === 200, 'S3 another person can still save');
okd = 0; for (let i = 0; i < 25; i++) { ip = '2001:db8:9:9::' + i.toString(16); last = await call('POST', '/api/signin', { credential: expired }); if (last.status === 401) okd++; } ok(okd === 20 && last.status === 429, 'S3 20 sign-in tries a minute for one IPv6 home');
ip = '8.8.8.8'; r = await call('POST', '/api/signin', { credential: good }); ok(r.status === 200, 'S3 others can still sign in');
asked = 0; env.RL_REPORT = counter(0); r = await call('POST', '/api/report', { msg: 'flood' }); env.RL_API = counter(0); const r6 = await call('GET', '/api/plan', null, A); ok(r.status === 429 && r6.status === 429 && asked === 0, 'S3 reports and other calls are counted too, without the database');
env = { DB }; r = await call('PUT', '/api/plan', { data: plan(2), force: 1 }, A); const broken = { limit() { throw new Error('counter down'); } }; env = { DB, RL_API: broken, RL_SAVE: broken }; const r7 = await call('PUT', '/api/plan', { data: plan(3), force: 1 }, A); ok(r.status === 200 && r7.status === 200, 'S3 a missing or broken counter never blocks a save');
// S4
env = { DB }; ip = '1.2.3.4'; const tryIt = async (c) => (await call('POST', '/api/signin', { credential: c })).status, seg = good.split('.');
ok(await tryIt(await token({}, {}, evil)) === 401, 'S4 a token signed by someone else is refused');
ok(await tryIt(seg[0] + '.' + b64(JSON.stringify({ ...JSON.parse(Buffer.from(seg[1], 'base64url')), sub: 'B1' })) + '.' + seg[2]) === 401, 'S4 changing who a real token is for is refused');
ok(await tryIt(b64('{"alg":"none","kid":"k1"}') + '.' + seg[1] + '.') === 401 && await tryIt(await token({}, { alg: 'none' })) === 401 && await tryIt(await token({}, { alg: 'HS256' })) === 401, 'S4 alg none and any alg but RS256 are refused');
ok(await tryIt(wrongaud) === 401 && await tryIt(await token({ aud: [CID] })) === 401 && await tryIt(await token({ iss: 'https://evil.example' })) === 401, 'S4 wrong app or wrong issuer is refused');
ok(await tryIt(expired) === 401 && await tryIt(await token({ exp: undefined })) === 401 && await tryIt(await token({ iat: secs() + 600 })) === 401 && await tryIt(await token({ nbf: secs() + 600 })) === 401 && await tryIt(await token({ sub: '' })) === 401, 'S4 expired, no expiry, from the future, or nobody is refused');
ok(await tryIt(await token({ exp: secs() - 20 })) === 200 && await tryIt(await token({ iat: secs() + 20 })) === 200, 'S4 a clock 20 seconds off is fine');
r = await call('POST', '/api/signin', { credential: good }); ok(raw.prepare('SELECT user_id FROM sessions ORDER BY rowid DESC').get().user_id === 'g:123', 'S4 accounts keep the same id as before'); ok(fetches === 1, 'S4 Google is asked for its keys once, not at every sign-in');
{ const w = await import('./index.js?s4'), go = async (c) => { const req = new Request('https://getbymoney.com/api/signin', { method: 'POST', body: JSON.stringify({ credential: c }) }); const x = await w.api(req, env, new URL(req.url), google); return { status: x.status, body: await x.json() }; }, real = Date.now;
  down = true; r = await go(good); ok(r.status === 503 && r.body.error === 'google-down', 'S4 when Google is down it says so, and does not say the sign-in is bad'); down = false;
  r = await go(good); fetches = 0; const nk = await pair(), rolled = await token({}, { kid: 'k2' }, nk); let bad = 0; for (let i = 0; i < 20; i++) if ((await go(await token({}, { kid: 'made-up-' + i }))).status === 401) bad++;
  ok(r.status === 200 && bad === 20 && fetches === 0, 'S4 made-up keys cannot make us keep asking Google');
  keys = [...keys, await jwk(nk, 'k2')]; Date.now = () => real() + 61000; r = await go(rolled); Date.now = real; ok(r.status === 200 && fetches === 1, 'S4 a new Google key is picked up');
  const nk3 = await pair(), third = await token({}, { kid: 'k3' }, nk3); keys = [...keys, await jwk(nk3, 'k3')]; Date.now = () => real() + 200000; const two = await Promise.all([go(third), go(third)]); Date.now = real; ok(two.every(x => x.status === 200), 'S4 two people signing in at the same moment as a key change both get in'); }
// S6
wipe(); ip = '7.7.7.7'; const act = await login('A1'), idle = await login('B1'), oldS = await login('C1'), now = Date.now(); for (const t of [act, idle]) await call('PUT', '/api/plan', { data: plan(7), force: 1 }, t);
const setS = async (t, col, v) => raw.prepare('UPDATE sessions SET ' + col + ' = ? WHERE hash = ?').run(v, Buffer.from(await crypto.subtle.digest('SHA-256', Buffer.from(t))).toString('hex'));
await setS(idle, 'seen', now - 91 * DAYMS); await setS(oldS, 'created', now - 366 * DAYMS); raw.prepare("INSERT INTO sessions VALUES ('orphan', 'g:gone', ?, ?)").run(now, now); raw.prepare('UPDATE plans SET updated = 1').run(); raw.prepare('UPDATE users SET seen = 1, created = 1').run();
const addR = raw.prepare("INSERT INTO reports (id, key_hash, created, msg, contact, plan, ip) VALUES (?, 'k', ?, 'm', 'x@y.z', '{}', 'x')"); addR.run('NEW', now); addR.run('D2', now - 2 * DAYMS); addR.run('D31', now - 31 * DAYMS); addR.run('D181', now - 181 * DAYMS);
const live = () => JSON.stringify([raw.prepare('SELECT * FROM plans').all(), raw.prepare('SELECT * FROM users').all()]), before = live(); await worker.scheduled({}, env); const rp = Object.fromEntries(raw.prepare('SELECT * FROM reports').all().map(x => [x.id, x]));
ok(rp.NEW.plan && rp.NEW.ip && rp.D2.plan && !rp.D2.ip && rp.D31 && !rp.D31.plan && !rp.D181, 'S6 the daily cleanup: address code after 1 day, numbers after 30, whole report and email after 180');
ok(count('sessions') === 1 && (await call('GET', '/api/plan', null, act)).status === 200, 'S6 idle, year-old and ownerless sign-ins go, one in use stays'); ok(live() === before && count('plans') === 2 && count('users') === 3, 'S6 plans and people are never touched, however old');
{ wipe(); const add = raw.prepare("INSERT INTO reports (id, key_hash, created, msg, status) VALUES (?, 'k', ?, 'm', ?)"); for (let i = 0; i < 500; i++) add.run('F' + i, Date.now() - 5 * DAYMS - i * 1000, 'fixed'); add.run('OPEN', Date.now() - 9 * DAYMS, 'new'); await worker.scheduled({}, env); ok(count('reports') === 201 && raw.prepare("SELECT 1 FROM reports WHERE id = 'OPEN'").get() && raw.prepare("SELECT 1 FROM reports WHERE id = 'F0'").get(), 'S6 old answered reports make room, unanswered ones always stay'); }
// S7
wipe(); const a1 = await login('A1'), a2 = await login('A1'), b1 = await login('B1'); await call('PUT', '/api/plan', { data: plan(11), base: 0 }, a1); await call('PUT', '/api/plan', { data: plan(22), base: 0 }, b1);
ok(JSON.parse((await call('GET', '/api/plan', null, a2)).body.data).junEnd === 11 && JSON.parse((await call('GET', '/api/plan', null, b1)).body.data).junEnd === 22, 'two people each see only their own plan');
r = await call('POST', '/api/signout-all', null, a1); const gone = [await call('GET', '/api/plan', null, a1), await call('GET', '/api/plan', null, a2)]; ok(r.status === 200 && r.body.ok === true && gone.every(x => x.status === 401 && x.body.error === 'signin'), 'S7 sign out everywhere ends every device of that person');
ok((await call('GET', '/api/plan', null, b1)).status === 200 && count('plans') === 2 && count('users') === 2, 'S7 and leaves other people, plans and accounts alone');
const y = await login('A1'); await setS(y, 'created', now - 364 * DAYMS); r = await call('GET', '/api/plan', null, y); await setS(y, 'created', now - 366 * DAYMS); ok(r.status === 200 && (await call('GET', '/api/plan', null, y)).status === 401, 'S7 no sign-in lasts more than a year, even if used every day');
raw.exec("CREATE TRIGGER stuck BEFORE DELETE ON users BEGIN SELECT RAISE(ABORT, 'disk'); END"); { const a3 = await login('A1'), rq = () => new Request('https://getbymoney.com/api/account', { method: 'DELETE', headers: { authorization: 'Bearer ' + a3 } }), was = live(); let x = await worker.fetch(rq(), env); const t = await x.text(); ok(x.status === 500 && !/disk/.test(t) && live() === was && count('sessions') === 2, 'a failed account delete changes nothing, says so, and leaks no details'); raw.exec('DROP TRIGGER stuck');
  x = await worker.fetch(rq(), env); ok(x.status === 200 && count('plans') === 1 && raw.prepare('SELECT user_id FROM plans').get().user_id === 'g:B1', 'deleting one account leaves the other one whole'); }
{ const a4 = await login('A1'), prep = DB.prepare; DB.prepare = (q) => { if (/^INSERT INTO plans/.test(q)) raw.exec("DELETE FROM sessions WHERE user_id = 'g:A1'"); return prep(q); }; r = await call('PUT', '/api/plan', { data: plan(1), base: 0 }, a4); DB.prepare = prep; ok(r.status !== 200 && count('plans') === 1, 'a save that lands during an account delete does not bring the plan back'); }
console.log(fails ? '\n' + fails + ' FAILED' : '\nALL PASS'); process.exit(fails ? 1 : 0);
