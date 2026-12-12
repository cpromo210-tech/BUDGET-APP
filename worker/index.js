// Getby accounts: optional Google sign-in plus one backup copy of each person's plan.
// Everything that is not /api/ is the static app (index.html and friends).
const CLIENT_ID = '929282963557-g4vne9gr0i9kpa0r1q2lueojjcfuth0c.apps.googleusercontent.com';
const ORIGINS = ['https://getbymoney.com', 'http://localhost:8787'];
const MAX_PLAN = 1000000;

let ready = false;
async function schema(db) {
  if (ready) return;
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT, name TEXT, created INTEGER, seen INTEGER)'),
    db.prepare('CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created INTEGER, seen INTEGER)'),
    db.prepare('CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id)'),
    db.prepare('CREATE TABLE IF NOT EXISTS plans (user_id TEXT PRIMARY KEY, data TEXT NOT NULL, ver INTEGER NOT NULL, updated INTEGER NOT NULL)')
  ]);
  ready = true;
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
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

async function who(req, db) {
  const m = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.get('authorization') || '');
  if (!m) return null;
  const s = await db.prepare('SELECT user_id, seen FROM sessions WHERE hash = ?').bind(await sha(m[1])).first();
  if (!s) return null;
  const now = Date.now();
  if (now - (s.seen || 0) > 86400000) await db.prepare('UPDATE sessions SET seen = ? WHERE hash = ?').bind(now, await sha(m[1])).run();
  return { id: s.user_id, hash: await sha(m[1]) };
}

export async function api(req, env, url, fetcher = fetch) {
  const db = env.DB;
  await schema(db);
  const path = url.pathname, method = req.method;
  const origin = req.headers.get('origin');
  if (method !== 'GET' && origin && !ORIGINS.includes(origin)) return json({ error: 'origin' }, 403);

  if (path === '/api/signin' && method === 'POST') {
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
    return json({ token, name: old ? old.name : g.name, email: g.email, plan: p ? { ver: p.ver, updated: p.updated } : null });
  }

  const u = await who(req, db);
  if (!u) return json({ error: 'signin' }, 401);

  if (path === '/api/name' && method === 'POST') {
    let body; try { body = await req.json(); } catch (e) { return json({ error: 'bad' }, 400); }
    await db.prepare('UPDATE users SET name = ? WHERE id = ?').bind(String(body && body.name || '').slice(0, 60), u.id).run();
    return json({ ok: true });
  }
  if (path === '/api/plan' && method === 'GET') {
    const p = await db.prepare('SELECT data, ver, updated FROM plans WHERE user_id = ?').bind(u.id).first();
    return p ? json({ data: p.data, ver: p.ver, updated: p.updated }) : json({ none: true }, 404);
  }
  if (path === '/api/plan' && method === 'PUT') {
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
      db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(u.id),
      db.prepare('DELETE FROM users WHERE id = ?').bind(u.id)
    ]);
    return json({ ok: true });
  }
  return json({ error: 'none' }, 404);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try { return await api(req, env, url); }
    catch (e) { return json({ error: 'server' }, 500); }
  }
};
