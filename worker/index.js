// Getby accounts: optional Google sign-in plus one backup copy of each person's plan.
// Everything that is not /api/ is the static app (index.html and friends).
const CLIENT_ID = '929282963557-g4vne9gr0i9kpa0r1q2lueojjcfuth0c.apps.googleusercontent.com';
const ORIGINS = ['https://getbymoney.com', 'http://localhost:8787'];
const MAX_PLAN = 1000000, MAX_REPORT_PLAN = 200000, MAX_BODY = 1200000;
// A login lasts while it is used: 90 days without opening Getby, or one year in all, and it ends.
const IDLE_DAYS = 90, MAX_DAYS = 365;
// Daily limits per connection (sign-in) or per person (saves, name). Far above normal use, low enough to stop a flood.
const LIMITS = { signin: 40, save: 1500, name: 60 };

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
    db.prepare('CREATE TABLE IF NOT EXISTS admins (user_id TEXT PRIMARY KEY)'),
    db.prepare('CREATE TABLE IF NOT EXISTS hits (k TEXT NOT NULL, day INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (k, day))')
  ]);
  ready = true;
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
}
function hex(buf) { return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join(''); }
async function sha(s) { return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))); }

// Google's own check of the sign-in token. Only tokens made for Getby's client ID are accepted.
async function verifyGoogle(credential, fetcher) {
  if (typeof credential !== 'string' || credential.length < 20 || credential.length > 5000) return null;
  const r = await fetcher('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(credential));
  if (!r.ok) return null;
  const t = await r.json();
  if (t.aud !== CLIENT_ID) return null;
  if (t.iss !== 'accounts.google.com' && t.iss !== 'https://accounts.google.com') return null;
  if (!(Number(t.exp) * 1000 > Date.now())) return null;
  if (!t.sub) return null;
  return { id: 'g:' + t.sub, email: String(t.email || '').slice(0, 200), name: String(t.given_name || t.name || '').slice(0, 60) };
}

// ---- problem reports ----
// Anyone may send one, signed in or not. Only people listed in the admins table can read them.
const DAY = 86400000, KINDS = ['numbers', 'broken', 'idea', 'other'], STATUS = ['new', 'looking', 'fixed'];
const PLAN_DAYS = 30, REPORT_DAYS = 180, PER_IP = 8, PER_DAY = 300;
const text = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, n);
// Counts one use of `what` for `key` today and says whether it is still under the daily limit. Keys are hashed, never raw addresses.
async function underLimit(db, what, key) {
  const day = Math.floor(Date.now() / DAY), k = what + ':' + (await sha(day + '|' + key)).slice(0, 24);
  const r = await db.prepare('INSERT INTO hits (k, day, n) VALUES (?, ?, 1) ON CONFLICT(k, day) DO UPDATE SET n = hits.n + 1 RETURNING n').bind(k, day).first();
  return !r || r.n <= LIMITS[what];
}
// Keep the promise on the privacy page: numbers in reports go after 30 days, whole reports after 180,
// connection fingerprints after a day, and logins that ran out. Runs every day by itself, and after each report.
async function cleanup(db) {
  const now = Date.now();
  await db.batch([
    db.prepare('UPDATE reports SET plan = NULL WHERE plan IS NOT NULL AND created < ?').bind(now - PLAN_DAYS * DAY),
    db.prepare('UPDATE reports SET ip = NULL WHERE ip IS NOT NULL AND created < ?').bind(now - DAY),
    db.prepare('DELETE FROM reports WHERE created < ?').bind(now - REPORT_DAYS * DAY),
    db.prepare('DELETE FROM sessions WHERE seen < ? OR created < ?').bind(now - IDLE_DAYS * DAY, now - MAX_DAYS * DAY),
    db.prepare('DELETE FROM hits WHERE day < ?').bind(Math.floor(now / DAY) - 1)
  ]);
}
async function isAdmin(db, id) { return !!(await db.prepare('SELECT user_id FROM admins WHERE user_id = ?').bind(id).first()); }
function newId() { const s = '23456789ABCDEFGHJKMNPQRSTVWXYZ'; return [...crypto.getRandomValues(new Uint8Array(6))].map(b => s[b % s.length]).join(''); }

async function addReport(req, env, db, u, ctx) {
  let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad' }, 400); }
  const msg = text(b && b.msg, 2000);
  if (msg.length < 3) return json({ error: 'empty' }, 400);
  const now = Date.now();
  // A one-day fingerprint of the connection, only to stop floods. The address itself is never stored.
  const ip = (await sha(Math.floor(now / DAY) + '|' + (req.headers.get('cf-connecting-ip') || ''))).slice(0, 24);
  const mine = await db.prepare('SELECT COUNT(*) AS n FROM reports WHERE ip = ? AND created > ?').bind(ip, now - DAY).first();
  const all = await db.prepare('SELECT COUNT(*) AS n FROM reports WHERE created > ?').bind(now - DAY).first();
  if (mine.n >= PER_IP || all.n >= PER_DAY) return json({ error: 'many' }, 429);
  let info = ''; try { info = JSON.stringify(b.info || {}).slice(0, 6000); } catch (e) {}
  let plan = null;
  if (typeof b.plan === 'string' && b.plan.length <= MAX_REPORT_PLAN) { try { const s = JSON.parse(b.plan); if (s && Array.isArray(s.months)) plan = b.plan; } catch (e) {} }
  const kind = KINDS.includes(b.kind) ? b.kind : 'other', id = newId(), key = hex(crypto.getRandomValues(new Uint8Array(16)));
  await db.prepare('INSERT INTO reports (id, key_hash, user_id, created, kind, msg, contact, info, plan, ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, await sha(key), u ? u.id : null, now, kind, msg, text(b.contact, 120), info, plan, ip).run();
  await cleanup(db);
  const mail = tellOwner(env, { id, kind, msg, hasPlan: !!plan });
  if (ctx && ctx.waitUntil) ctx.waitUntil(mail); else await mail;
  return json({ id, key });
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
async function reportStatus(req, db) {
  let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad' }, 400); }
  const out = [];
  for (const x of (Array.isArray(b && b.items) ? b.items : []).slice(0, 10)) {
    if (!x || typeof x.id !== 'string' || typeof x.key !== 'string') continue;
    const r = await db.prepare('SELECT id, status, reply, replied FROM reports WHERE id = ? AND key_hash = ?').bind(x.id.slice(0, 12), await sha(x.key.slice(0, 64))).first();
    if (r) out.push({ id: r.id, status: r.status, reply: r.reply || '', replied: r.replied || 0 });
  }
  return json({ items: out });
}
async function inbox(req, db, path, method) {
  if (path === '/api/inbox' && method === 'GET') {
    const r = await db.prepare('SELECT id, created, kind, msg, contact, info, status, reply, replied, user_id IS NOT NULL AS signed, plan IS NOT NULL AS has_plan FROM reports ORDER BY created DESC LIMIT 100').bind().all();
    return json({ items: r.results });
  }
  let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad' }, 400); }
  if (!b || typeof b !== 'object') return json({ error: 'bad' }, 400);
  const id = String(b.id || '').slice(0, 12);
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

async function who(req, db) {
  const m = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.get('authorization') || '');
  if (!m) return null;
  const hash = await sha(m[1]);
  const s = await db.prepare('SELECT user_id, created, seen FROM sessions WHERE hash = ?').bind(hash).first();
  if (!s) return null;
  const now = Date.now();
  if (now - (s.seen || 0) > IDLE_DAYS * DAY || now - (s.created || 0) > MAX_DAYS * DAY) {
    await db.prepare('DELETE FROM sessions WHERE hash = ?').bind(hash).run();
    return null;
  }
  if (now - (s.seen || 0) > DAY) await db.prepare('UPDATE sessions SET seen = ? WHERE hash = ?').bind(now, hash).run();
  return { id: s.user_id, hash };
}

export async function api(req, env, url, fetcher = fetch, ctx = null) {
  const db = env.DB;
  await schema(db);
  const path = url.pathname, method = req.method;
  const origin = req.headers.get('origin');
  if (method !== 'GET' && origin && !ORIGINS.includes(origin)) return json({ error: 'origin' }, 403);
  // Turn away oversized bodies before reading them.
  if (Number(req.headers.get('content-length') || 0) > MAX_BODY) return json({ error: 'size' }, 413);

  if (path === '/api/signin' && method === 'POST') {
    if (!(await underLimit(db, 'signin', req.headers.get('cf-connecting-ip') || ''))) return json({ error: 'many' }, 429);
    let body; try { body = await req.json(); } catch (e) { return json({ error: 'bad' }, 400); }
    const g = await verifyGoogle(body && body.credential, fetcher);
    if (!g) return json({ error: 'google' }, 401);
    const now = Date.now();
    const old = await db.prepare('SELECT name FROM users WHERE id = ?').bind(g.id).first();
    if (old) await db.prepare('UPDATE users SET email = ?, seen = ? WHERE id = ?').bind(g.email, now, g.id).run();
    else await db.prepare('INSERT INTO users (id, email, name, created, seen) VALUES (?, ?, ?, ?, ?)').bind(g.id, g.email, g.name, now, now).run();
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    await db.prepare('INSERT INTO sessions (hash, user_id, created, seen) VALUES (?, ?, ?, ?)').bind(await sha(token), g.id, now, now).run();
    const p = await db.prepare('SELECT ver, updated FROM plans WHERE user_id = ?').bind(g.id).first();
    return json({ token, name: old ? old.name : g.name, email: g.email, admin: await isAdmin(db, g.id), plan: p ? { ver: p.ver, updated: p.updated } : null });
  }

  const u = await who(req, db);
  if (path === '/api/report' && method === 'POST') return addReport(req, env, db, u, ctx);
  if (path === '/api/report/status' && method === 'POST') return reportStatus(req, db);
  if (!u) return json({ error: 'signin' }, 401);

  // Everyone who is not an admin gets the same answer as for a page that does not exist.
  if (path.startsWith('/api/inbox')) return (await isAdmin(db, u.id)) ? inbox(req, db, path, method) : json({ error: 'none' }, 404);
  if (path === '/api/me' && method === 'GET') {
    const admin = await isAdmin(db, u.id);
    const n = admin ? await db.prepare("SELECT COUNT(*) AS n FROM reports WHERE status = 'new'").bind().first() : null;
    return json({ admin, fresh: n ? n.n : 0 });
  }
  if (path === '/api/name' && method === 'POST') {
    if (!(await underLimit(db, 'name', u.id))) return json({ error: 'many' }, 429);
    let body; try { body = await req.json(); } catch (e) { return json({ error: 'bad' }, 400); }
    await db.prepare('UPDATE users SET name = ? WHERE id = ?').bind(String(body && body.name || '').slice(0, 60), u.id).run();
    return json({ ok: true });
  }
  if (path === '/api/plan' && method === 'GET') {
    const p = await db.prepare('SELECT data, ver, updated FROM plans WHERE user_id = ?').bind(u.id).first();
    return p ? json({ data: p.data, ver: p.ver, updated: p.updated }) : json({ none: true }, 404);
  }
  if (path === '/api/plan' && method === 'PUT') {
    if (!(await underLimit(db, 'save', u.id))) return json({ error: 'many' }, 429);
    let body; try { body = await req.json(); } catch (e) { return json({ error: 'bad' }, 400); }
    const data = body && body.data;
    if (typeof data !== 'string' || !data || data.length > MAX_PLAN) return json({ error: 'size' }, 413);
    try { const s = JSON.parse(data); if (!s || !Array.isArray(s.months)) throw 0; } catch (e) { return json({ error: 'plan' }, 400); }
    // One atomic step: it only writes if the plan is still the version this device last saw.
    const now = Date.now(), force = body.force ? 1 : 0, base = Number(body.base) || 0;
    const done = await db.prepare('INSERT INTO plans (user_id, data, ver, updated) VALUES (?, ?, 1, ?) ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, ver = plans.ver + 1, updated = excluded.updated WHERE plans.ver = ? OR ? = 1 RETURNING ver')
      .bind(u.id, data, now, base, force).first();
    if (!done){
      const cur = await db.prepare('SELECT ver FROM plans WHERE user_id = ?').bind(u.id).first();
      return json({ error: 'newer', ver: cur ? cur.ver : 0 }, 409);
    }
    return json({ ver: done.ver, updated: now });
  }
  if (path === '/api/signout' && method === 'POST') {
    await db.prepare('DELETE FROM sessions WHERE hash = ?').bind(u.hash).run();
    return json({ ok: true });
  }
  if (path === '/api/account' && method === 'DELETE') {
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
  // The daily timer set in wrangler.jsonc.
  async scheduled(event, env, ctx) {
    await schema(env.DB);
    ctx.waitUntil(cleanup(env.DB));
  }
};
export { cleanup };
