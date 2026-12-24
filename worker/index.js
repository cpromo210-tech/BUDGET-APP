// Getby accounts: optional Google sign-in plus one backup copy of each person's plan.
// Everything that is not /api/ is the static app (index.html and friends).
const CLIENT_ID = '929282963557-g4vne9gr0i9kpa0r1q2lueojjcfuth0c.apps.googleusercontent.com';
const ORIGINS = ['https://getbymoney.com', 'http://localhost:8787'];
const MAX_PLAN = 1000000, MAX_REPORT_PLAN = 200000, MAX_REPORTS = 500, SMALL = 20000, BIG = 2000000;
const IDLE_DAYS = 90, MAX_DAYS = 365;
// Every call the app makes: the biggest body it may send, its limiter in wrangler.jsonc, and whether it works signed out.
// Anything not listed is turned away before the database is touched.
const ROUTES = {
  'POST /api/signin': [SMALL, 'RL_SIGNIN', true], 'POST /api/report': [BIG, 'RL_REPORT', true], 'POST /api/report/status': [SMALL, 'RL_API', true],
  'GET /api/plan': [0, 'RL_API'], 'PUT /api/plan': [BIG, 'RL_API'], 'GET /api/me': [0, 'RL_API'], 'POST /api/name': [SMALL, 'RL_API'],
  'POST /api/signout': [0, 'RL_API'], 'POST /api/signout-all': [0, 'RL_API'], 'DELETE /api/account': [0, 'RL_API'],
  'GET /api/inbox': [0, 'RL_API'], 'POST /api/inbox': [SMALL, 'RL_API'], 'DELETE /api/inbox': [SMALL, 'RL_API'], 'POST /api/inbox/plan': [SMALL, 'RL_API']
};

let ready = false;
async function schema(db) {
  if (ready) return;
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT, name TEXT, created INTEGER, seen INTEGER)'),
    db.prepare('CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created INTEGER, seen INTEGER)'),
    db.prepare('CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id)'),
    db.prepare('CREATE TABLE IF NOT EXISTS plans (user_id TEXT PRIMARY KEY, data TEXT NOT NULL, ver INTEGER NOT NULL, updated INTEGER NOT NULL)'),
    db.prepare("CREATE TABLE IF NOT EXISTS reports (id TEXT PRIMARY KEY, key_hash TEXT NOT NULL, user_id TEXT, created INTEGER NOT NULL, kind TEXT, msg TEXT NOT NULL, contact TEXT, info TEXT, plan TEXT, status TEXT NOT NULL DEFAULT 'new', reply TEXT, replied INTEGER, ip TEXT)"),
    db.prepare('CREATE INDEX IF NOT EXISTS reports_created ON reports(created)'),
    db.prepare('CREATE TABLE IF NOT EXISTS admins (user_id TEXT PRIMARY KEY)')
  ]);
  ready = true;
}

function json(body, status = 200, more = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; frame-ancestors 'none'", ...more } });
}
const many = (secs) => json({ error: 'many' }, 429, { 'retry-after': String(secs) });
function hex(buf) { return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join(''); }
async function sha(s) { return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))); }

// One home or phone line usually owns a whole IPv6 /64, so all of it counts as one connection. IPv4 stays as it is.
function net(ip) {
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (v4 || !ip.includes(':')) return v4 ? v4[1] : ip;
  const [a, b] = ip.split('::').map(x => x ? x.split(':') : []);
  const all = b ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b] : a;
  return all.slice(0, 4).map(x => parseInt(x, 16).toString(16)).join(':') + '::/64';
}
const from = (req) => net(req.headers.get('cf-connecting-ip') || '');
// Cloudflare counts these, not our database. If the counter is missing or broken the call goes through, so no save is lost.
async function limited(counter, key) {
  try { return !!counter && (await counter.limit({ key })).success === false; } catch (e) { return false; }
}
// Reads at most `max` bytes, whatever the sender claims the size is. Gives back a plain object, or the refusal to send.
async function readBody(req, max) {
  const big = () => ({ no: json({ error: 'size' }, 413) }), bad = { no: json({ error: 'bad' }, 400) };
  if (Number(req.headers.get('content-length')) > max) return big();
  if (!req.body) return bad;
  try {
    const rd = req.body.getReader(), dec = new TextDecoder(); let s = '', n = 0;
    for (let c; !(c = await rd.read()).done;) {
      if ((n += c.value.length) > max) { rd.cancel().catch(() => {}); return big(); }
      s += dec.decode(c.value, { stream: true });
    }
    const b = JSON.parse(s + dec.decode());
    return b && typeof b === 'object' && !Array.isArray(b) ? { b } : bad;
  } catch (e) { return bad; }
}

// Google's public signing keys, kept as long as Google says they are good for.
const CERTS = 'https://www.googleapis.com/oauth2/v3/certs', SKEW = 60;
let certs = { keys: [], until: 0, tried: 0 };
async function googleKey(kid, fetcher) {
  const now = Date.now(), find = () => certs.keys.find(k => k && k.kid === kid && k.kty === 'RSA');
  if (now < certs.until) {
    // A key we do not know may be a new one, so look again, but only once a minute: made-up keys cannot make us keep asking.
    if (find() || now - certs.tried < 60000) return find();
  }
  // Each sign-in asks for itself: Cloudflare does not let one request wait on another one's network call.
  const r = await fetcher(CERTS, { signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error('certs');
  const keys = (await r.json()).keys;
  if (!Array.isArray(keys) || !keys.length) throw new Error('certs');
  const age = /max-age=(\d+)/.exec(r.headers.get('cache-control') || '');
  certs = { keys, until: now + (age ? Math.min(Number(age[1]) - (Number(r.headers.get('age')) || 0), 86400) : 300) * 1000, tried: now };
  return find();
}
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const part = (s) => JSON.parse(new TextDecoder().decode(unb64(s)));

// Checks Google's sign-in token here, against Google's public keys. Only tokens made for Getby's client ID are accepted.
// Gives back the person, null for a bad token, or 'down' when Google's keys cannot be reached.
async function verifyGoogle(credential, fetcher) {
  if (typeof credential !== 'string' || credential.length > 5000) return null;
  const p = credential.split('.'), now = Date.now() / 1000;
  let head, t, sig;
  try { head = part(p[0]); t = part(p[1]); sig = unb64(p[2]); } catch (e) { return null; }
  if (p.length !== 3 || !head || !t || head.alg !== 'RS256' || typeof head.kid !== 'string' || head.crit) return null;
  if (t.aud !== CLIENT_ID) return null;
  if (t.iss !== 'accounts.google.com' && t.iss !== 'https://accounts.google.com') return null;
  if (typeof t.exp !== 'number' || t.exp + SKEW <= now) return null;
  if (typeof t.iat !== 'number' || t.iat - SKEW > now) return null;
  if (t.nbf !== undefined && !(t.nbf - SKEW <= now)) return null;
  if (typeof t.sub !== 'string' || !t.sub || t.sub.length > 255) return null;
  let jwk; try { jwk = await googleKey(head.kid, fetcher); } catch (e) { return 'down'; }
  if (!jwk) return null;
  const alg = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e }, alg, false, ['verify']);
  if (!(await crypto.subtle.verify(alg, key, sig, new TextEncoder().encode(p[0] + '.' + p[1])))) return null;
  return { id: 'g:' + t.sub, email: String(t.email || '').slice(0, 200), name: String(t.given_name || t.name || '').slice(0, 60) };
}

// ---- problem reports ----
// Anyone may send one, signed in or not. Only people listed in the admins table can read them.
const DAY = 86400000, KINDS = ['numbers', 'broken', 'idea', 'other'], STATUS = ['new', 'looking', 'fixed'];
const PLAN_DAYS = 30, REPORT_DAYS = 180, PER_IP = 8, PER_DAY = 300;
const text = (v, n) => (typeof v === 'string' ? v : '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, n);
async function isAdmin(db, id) { return !!(await db.prepare('SELECT user_id FROM admins WHERE user_id = ?').bind(id).first()); }
function newId() { const s = '23456789ABCDEFGHJKMNPQRSTVWXYZ'; return [...crypto.getRandomValues(new Uint8Array(6))].map(b => s[b % s.length]).join(''); }

const refused = new Map(); // who hit a cap lately, so asking again does not count the whole inbox again
async function addReport(req, b, env, db, u, ctx) {
  const msg = text(b.msg, 2000);
  if (msg.length < 3) return json({ error: 'empty' }, 400);
  const now = Date.now();
  // A one-day fingerprint of the connection, only to stop floods. The address itself is never stored.
  const ip = (await sha(Math.floor(now / DAY) + '|' + from(req))).slice(0, 24);
  if (refused.get(ip) > now) return many(3600);
  let info = ''; try { info = JSON.stringify(b.info || {}).slice(0, 6000); } catch (e) {}
  let plan = null;
  if (typeof b.plan === 'string' && new TextEncoder().encode(b.plan).length <= MAX_REPORT_PLAN) { try { const s = JSON.parse(b.plan); if (s && Array.isArray(s.months)) plan = b.plan; } catch (e) {} }
  const kind = KINDS.includes(b.kind) ? b.kind : 'other', id = newId(), key = hex(crypto.getRandomValues(new Uint8Array(16)));
  // One step, so a burst cannot slip past the caps. When the inbox is full a new report waits on the sender's device; no unread one is thrown away.
  const done = await db.prepare('INSERT INTO reports (id, key_hash, user_id, created, kind, msg, contact, info, plan, ip) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM reports WHERE created > ? AND ip = ?) < ? AND (SELECT COUNT(*) FROM reports WHERE created > ?) < ? AND (SELECT COUNT(*) FROM reports) < ? RETURNING id')
    .bind(id, await sha(key), u ? u.id : null, now, kind, msg, text(b.contact, 120), info, plan, ip, now - DAY, ip, PER_IP, now - DAY, PER_DAY, MAX_REPORTS).first();
  if (!done) { if (refused.size > 1000) refused.clear(); refused.set(ip, now + 600000); return many(3600); }
  const mail = tellOwner(env, { id, kind, msg, hasPlan: !!plan });
  if (ctx && ctx.waitUntil) ctx.waitUntil(mail); else await mail;
  // plan: false tells the app its numbers were left out (too big, or not a plan). Not sent at all: not mentioned.
  return json({ id, key, plan: b.plan == null ? undefined : !!plan });
}
// Runs once a day (the timer in wrangler.jsonc). Keeps the promises on the privacy page. Never touches plans or users.
async function cleanup(db) {
  const now = Date.now();
  await db.batch([
    db.prepare('UPDATE reports SET plan = NULL WHERE plan IS NOT NULL AND created < ?').bind(now - PLAN_DAYS * DAY),
    db.prepare('UPDATE reports SET ip = NULL WHERE ip IS NOT NULL AND created < ?').bind(now - DAY),
    db.prepare('DELETE FROM reports WHERE created < ?').bind(now - REPORT_DAYS * DAY),
    // Keep the newest 200 answered reports, so old answered ones never block a new one.
    db.prepare("DELETE FROM reports WHERE status = 'fixed' AND id NOT IN (SELECT id FROM reports WHERE status = 'fixed' ORDER BY created DESC LIMIT 200)"),
    // At most 1000 a day, so one run cannot use up the free daily writes. The rest go the next day.
    db.prepare('DELETE FROM sessions WHERE hash IN (SELECT hash FROM sessions WHERE COALESCE(seen, 0) < ? OR created < ? OR NOT EXISTS (SELECT 1 FROM users WHERE users.id = sessions.user_id) LIMIT 1000)').bind(now - IDLE_DAYS * DAY, now - MAX_DAYS * DAY)
  ]);
}
// An email to the owner. Both settings live in Cloudflare, never in this public file. No numbers and no contact details go in the email.
async function tellOwner(env, r) {
  if (!env.MAIL || !env.OWNER_EMAIL) return;
  try {
    const b64 = s => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
    const from = 'reports@getbymoney.com', names = { numbers: 'Numbers look wrong', broken: 'Something is broken', idea: 'Idea', other: 'Other' };
    const body = r.msg + '\n\n' + (r.hasPlan ? 'They included their numbers.' : 'They did not include their numbers.') + '\nRead it and reply in Getby: More, then Reports.\nReport ' + r.id + '\n';
    const raw = ['From: Getby <' + from + '>', 'To: <' + env.OWNER_EMAIL + '>', 'Subject: =?utf-8?B?' + b64('Getby report: ' + names[r.kind]) + '?=',
      'Message-ID: <' + r.id + '.' + Date.now() + '@getbymoney.com>', 'Date: ' + new Date().toUTCString(), 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '',
      b64(body).replace(/(.{76})/g, '$1\r\n')].join('\r\n');
    const { EmailMessage } = await import('cloudflare:email');
    await env.MAIL.send(new EmailMessage(from, env.OWNER_EMAIL, raw));
  } catch (e) { console.log('mail failed', e && e.message); }
}
// The person who sent a report checks on it with the private key their app kept.
async function reportStatus(b, db) {
  const out = [];
  for (const x of (Array.isArray(b.items) ? b.items : []).slice(0, 10)) {
    if (!x || typeof x.id !== 'string' || typeof x.key !== 'string') continue;
    const r = await db.prepare('SELECT id, status, reply, replied FROM reports WHERE id = ? AND key_hash = ?').bind(x.id.slice(0, 12), await sha(x.key.slice(0, 64))).first();
    if (r) out.push({ id: r.id, status: r.status, reply: r.reply || '', replied: r.replied || 0 });
  }
  return json({ items: out });
}
async function inbox(b, db, path, method) {
  if (path === '/api/inbox' && method === 'GET') {
    const r = await db.prepare('SELECT id, created, kind, msg, contact, info, status, reply, replied, user_id IS NOT NULL AS signed, plan IS NOT NULL AS has_plan FROM reports ORDER BY created DESC LIMIT 100').bind().all();
    return json({ items: r.results });
  }
  const id = text(b.id, 12);
  if (path === '/api/inbox/plan' && method === 'POST') {
    const r = await db.prepare('SELECT plan FROM reports WHERE id = ?').bind(id).first();
    return r && r.plan ? json({ plan: r.plan }) : json({ none: true }, 404);
  }
  if (path === '/api/inbox' && method === 'POST') {
    if (STATUS.includes(b.status)) await db.prepare('UPDATE reports SET status = ? WHERE id = ?').bind(b.status, id).run();
    if (typeof b.reply === 'string') await db.prepare('UPDATE reports SET reply = ?, replied = ? WHERE id = ?').bind(text(b.reply, 2000), Date.now(), id).run();
    return json({ ok: true });
  }
  if (path === '/api/inbox' && method === 'DELETE') { await db.prepare('DELETE FROM reports WHERE id = ?').bind(id).run(); return json({ ok: true }); }
  return json({ error: 'none' }, 404);
}

const bearer = (req) => (/^Bearer ([a-f0-9]{64})$/.exec(req.headers.get('authorization') || '') || [])[1];
async function who(req, db) {
  const token = bearer(req);
  if (!token) return null;
  const hash = await sha(token), s = await db.prepare('SELECT user_id, created, seen FROM sessions WHERE hash = ?').bind(hash).first();
  if (!s) return null;
  const now = Date.now();
  // A phone left unused for 90 days is signed out, which limits the damage if it is lost. No sign-in lasts more than a year.
  if (now - (s.seen || 0) > IDLE_DAYS * DAY || (s.created && now - s.created > MAX_DAYS * DAY)) { await db.prepare('DELETE FROM sessions WHERE hash = ?').bind(hash).run(); return null; }
  if (now - (s.seen || 0) > DAY) await db.prepare('UPDATE sessions SET seen = ? WHERE hash = ?').bind(now, hash).run();
  return { id: s.user_id, hash };
}

export async function api(req, env, url, fetcher = fetch, ctx = null) {
  const db = env.DB, path = url.pathname, method = req.method;
  // Everything down to schema() costs no database work.
  const origin = req.headers.get('origin');
  if (origin && !ORIGINS.includes(origin)) return json({ error: 'origin' }, 403);
  const route = ROUTES[method + ' ' + path];
  if (!route) return json({ error: 'none' }, 404);
  const [max, counter, open] = route;
  if (!open && !bearer(req)) return json({ error: 'signin' }, 401);
  if (await limited(env[counter], from(req))) return many(60);
  const { b, no } = max ? await readBody(req, max) : {};
  if (no) return no;

  if (path === '/api/signin') {
    const g = await verifyGoogle(b.credential, fetcher);
    if (g === 'down') return json({ error: 'google-down' }, 503);
    if (!g) return json({ error: 'google' }, 401);
    await schema(db);
    const now = Date.now();
    const old = await db.prepare('SELECT name FROM users WHERE id = ?').bind(g.id).first();
    if (old) await db.prepare('UPDATE users SET email = ?, seen = ? WHERE id = ?').bind(g.email, now, g.id).run();
    else await db.prepare('INSERT INTO users (id, email, name, created, seen) VALUES (?, ?, ?, ?, ?)').bind(g.id, g.email, g.name, now, now).run();
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    await db.prepare('INSERT INTO sessions (hash, user_id, created, seen) VALUES (?, ?, ?, ?)').bind(await sha(token), g.id, now, now).run();
    const p = await db.prepare('SELECT ver, updated FROM plans WHERE user_id = ?').bind(g.id).first();
    return json({ token, name: old ? old.name : g.name, email: g.email, admin: await isAdmin(db, g.id), plan: p ? { ver: p.ver, updated: p.updated } : null });
  }

  await schema(db);
  if (path === '/api/report/status') return reportStatus(b, db);
  const u = await who(req, db);
  if (path === '/api/report') return addReport(req, b, env, db, u, ctx);
  if (!u) return json({ error: 'signin' }, 401);

  // Everyone who is not an admin gets the same answer as for a page that does not exist.
  if (path.startsWith('/api/inbox')) return (await isAdmin(db, u.id)) ? inbox(b, db, path, method) : json({ error: 'none' }, 404);
  if (path === '/api/me' && method === 'GET') {
    const admin = await isAdmin(db, u.id);
    const n = admin ? await db.prepare("SELECT COUNT(*) AS n FROM reports WHERE status = 'new'").bind().first() : null;
    return json({ admin, fresh: n ? n.n : 0 });
  }
  if (path === '/api/name') {
    await db.prepare('UPDATE users SET name = ? WHERE id = ?').bind(text(b.name, 60), u.id).run();
    return json({ ok: true });
  }
  if (path === '/api/plan' && method === 'GET') {
    const p = await db.prepare('SELECT data, ver, updated FROM plans WHERE user_id = ?').bind(u.id).first();
    return p ? json({ data: p.data, ver: p.ver, updated: p.updated }) : json({ none: true }, 404);
  }
  if (path === '/api/plan' && method === 'PUT') {
    if (await limited(env.RL_SAVE, u.id)) return many(60);
    const data = b.data;
    if (typeof data !== 'string' || !data || data.length > MAX_PLAN) return json({ error: 'size' }, 413);
    try { const s = JSON.parse(data); if (!s || !Array.isArray(s.months)) throw 0; } catch (e) { return json({ error: 'plan' }, 400); }
    // One atomic step: it only writes if the plan is still the version this device last saw, and this sign-in was not ended meanwhile (account deleted).
    const now = Date.now(), force = b.force ? 1 : 0, base = typeof b.base === 'number' ? b.base : 0;
    const done = await db.prepare('INSERT INTO plans (user_id, data, ver, updated) SELECT ?, ?, 1, ? WHERE EXISTS (SELECT 1 FROM sessions WHERE hash = ?) ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, ver = plans.ver + 1, updated = excluded.updated WHERE plans.ver = ? OR ? = 1 RETURNING ver')
      .bind(u.id, data, now, u.hash, base, force).first();
    if (!done){
      const cur = await db.prepare('SELECT ver FROM plans WHERE user_id = ?').bind(u.id).first();
      return json({ error: 'newer', ver: cur ? cur.ver : 0 }, 409);
    }
    return json({ ver: done.ver, updated: now });
  }
  if (path === '/api/signout') {
    await db.prepare('DELETE FROM sessions WHERE hash = ?').bind(u.hash).run();
    return json({ ok: true });
  }
  if (path === '/api/signout-all') {
    await db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(u.id).run();
    return json({ ok: true });
  }
  if (path === '/api/account') {
    // All or nothing: a failure undoes every step and throws, so ok is only ever said when it is all gone.
    await db.batch([
      db.prepare('DELETE FROM plans WHERE user_id = ?').bind(u.id),
      db.prepare('DELETE FROM reports WHERE user_id = ?').bind(u.id),
      db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(u.id),
      db.prepare('DELETE FROM users WHERE id = ?').bind(u.id)
    ]);
    return json({ ok: true });
  }
  return json({ error: 'none' }, 404);
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try { return await api(req, env, url, fetch, ctx); }
    catch (e) { return json({ error: 'server' }, 500); }
  },
  async scheduled(event, env) { await schema(env.DB); await cleanup(env.DB); }
};
