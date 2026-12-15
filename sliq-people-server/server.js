/* Sliq HR server. Needs Node.js 18 or newer and nothing else.  Start:  node server.js  */
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const Core = require('./core.js');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB = path.join(DIR, 'db.json');
const PAGE = fs.readFileSync(path.join(__dirname, 'app.html'), 'utf8').replace('<head>', '<head><script>window.SERVER=true</script>');

fs.mkdirSync(DIR, { recursive: true });
// A damaged data file stops the server instead of being silently replaced.
let db = fs.existsSync(DB) ? JSON.parse(fs.readFileSync(DB, 'utf8')) : Core.empty();
function save() {
  fs.writeFileSync(DB + '.tmp', JSON.stringify(db), { mode: 0o600 });
  if (fs.existsSync(DB)) fs.copyFileSync(DB, DB + '.previous');
  fs.renameSync(DB + '.tmp', DB);
}

const hash = (pw, salt = crypto.randomBytes(16).toString('hex')) => ({ salt, hash: crypto.scryptSync(pw, salt, 32).toString('hex') });
const matches = (pw, p) => !!p && crypto.timingSafeEqual(Buffer.from(hash(pw, p.salt).hash), Buffer.from(p.hash));
const DUMMY = hash('not-a-real-password');
const goodPassword = v => { const s = String(v || ''); if (s.length < 8 || s.length > 100) bad('Use a password of 8 to 100 characters.'); return s; };
function bad(msg, code = 400) { const e = new Error(msg); e.user = true; e.code = code; throw e; }

const sessions = new Map(), tries = new Map();
const LIFE = 8 * 3600 * 1000;
function session(req) {
  const m = /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || '');
  const s = m && sessions.get(m[1]);
  if (!s) return null;
  const u = db.people.find(p => p.id === s.uid);
  if (Date.now() > s.until || !u || !u.active) { sessions.delete(m[1]); return null; }
  return { ...s, sid: m[1], u };
}
const secure = process.env.HTTPS === '1' ? '; Secure' : '';
function start(res, uid) {
  const sid = crypto.randomBytes(32).toString('hex');
  sessions.set(sid, { uid, until: Date.now() + LIFE });
  res.setHeader('Set-Cookie', `sid=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${LIFE / 1000}${secure}`);
}

const routes = {
  'GET /api/state'(req) {
    const s = session(req);
    return s ? { state: Core.view(db, s.uid) } : { state: null, setup: db.people.length === 0 };
  },
  'POST /api/setup'(req, body, res) {
    if (db.people.length) bad('Setup is already complete.', 403);
    const pw = goodPassword(body.password);
    const p = Core.cleanPerson(db, { name: body.name, email: body.email, title: 'HR Administrator', dept: 'HR', role: 'hr' });
    db.people.push({ id: ++db.seq, active: true, ...p, pass: hash(pw) });
    save(); start(res, db.seq);
    return { message: 'Administrator account created' };
  },
  'POST /api/login'(req, body, res) {
    const email = String(body.email || '').trim().toLowerCase();
    const t = tries.get(email) || { n: 0, until: 0 };
    if (Date.now() < t.until) bad('Too many attempts. Try again in five minutes.', 429);
    const u = db.people.find(p => p.email === email && p.active && p.pass);
    const ok = matches(String(body.password || '').slice(0, 100), u ? u.pass : DUMMY) && u;
    if (!ok) {
      if (++t.n >= 5) { t.n = 0; t.until = Date.now() + 5 * 60000; }
      if (tries.size > 10000) tries.clear();
      tries.set(email, t);
      bad('Wrong email or password.', 401);
    }
    tries.delete(email); start(res, u.id);
    return { message: 'Signed in' };
  },
  'POST /api/logout'(req, body, res) {
    const s = session(req);
    if (s) sessions.delete(s.sid);
    res.setHeader('Set-Cookie', 'sid=; Path=/; Max-Age=0');
    return { message: 'Signed out' };
  },
  'POST /api/action'(req, body) {
    const s = session(req) || bad('Please sign in again.', 401);
    const r = Core.act(db, s.uid, String(body.type), body.payload);
    save();
    return { ...r, state: Core.view(db, s.uid) };
  },
  'POST /api/password'(req, body) {
    const s = session(req) || bad('Please sign in again.', 401);
    const target = db.people.find(p => p.id === Number(body.id || s.uid)) || bad('Employee not found.');
    if (target.id === s.uid) { if (!matches(String(body.old || '').slice(0, 100), s.u.pass)) bad('Your current password is wrong.'); }
    else if (s.u.role !== 'hr') bad('Only HR can set another person\'s password.', 403);
    target.pass = hash(goodPassword(body.password));
    for (const [sid, v] of sessions) if (v.uid === target.id && sid !== s.sid) sessions.delete(sid);
    db.log.unshift({ at: Core.today(), who: s.u.name, what: 'Set password for ' + target.name });
    save();
    return { message: 'Password saved', state: Core.view(db, s.uid) };
  }
};

function send(res, code, type, body) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' });
  res.end(body);
}
const json = (res, code, obj) => send(res, code, 'application/json', JSON.stringify(obj));

http.createServer((req, res) => {
  const url = (req.url || '').split('?')[0];
  if (req.method === 'GET' && url === '/') return send(res, 200, 'text/html; charset=utf-8', PAGE);
  const route = routes[req.method + ' ' + url];
  if (!route) return json(res, 404, { error: 'Not found' });
  // Requiring JSON blocks cross-site form posts.
  if (req.method === 'POST' && !String(req.headers['content-type']).startsWith('application/json')) return json(res, 415, { error: 'JSON only' });
  const chunks = []; let size = 0;
  req.on('data', c => { size += c.length; if (size > 2e6) req.destroy(); else chunks.push(c); });
  req.on('end', () => {
    try {
      let body = {};
      if (chunks.length) { try { body = JSON.parse(Buffer.concat(chunks).toString()) || {}; } catch { bad('Invalid request.'); } }
      json(res, 200, route(req, body, res));
    } catch (e) {
      if (!e.user) console.error(e);
      json(res, e.code || (e.user ? 400 : 500), { error: e.user ? e.message : 'Something went wrong on the server.' });
    }
  });
}).listen(PORT, HOST, () => console.log(`Sliq HR is running. Open http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`));
