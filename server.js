import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { timingSafeEqual, randomBytes } from 'node:crypto';
import { config, configProblems, resolveOwner, ROOT } from './src/config.js';
import { getSummary, repoCsv } from './src/tracker.js';
import { gh, getRateLimit } from './src/github.js';

const PUBLIC = path.join(ROOT, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

const send = (res, code, body, type = 'application/json; charset=utf-8', extra = {}) => {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', ...extra });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};

const parseDays = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 90 ? n : config.days;
};

const same = (a, b) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
// ---------- Login sessions (cookie-based, in memory — a restart signs everyone out) ----------
const COOKIE = 'tt_session';
const sessions = new Map(); // token -> expiresAt
const SESSION_MS = { short: 12 * 3600e3, long: 30 * 86400e3 };
const failures = new Map(); // ip -> { count, first }
const MAX_FAILS = 5, LOCK_MS = 15 * 60e3;

const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k).map(([k, ...v]) => [k, v.join('=')]));
const isHttps = (req) => req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https';
const clientIp = (req) => req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress;

function authorized(req) {
  if (!config.dashPassword) return true;
  const token = cookies(req)[COOKIE];
  const exp = token && sessions.get(token);
  if (!exp) return false;
  if (exp < Date.now()) { sessions.delete(token); return false; }
  return true;
}

function sessionCookie(req, token, maxAgeMs) {
  const parts = [`${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (maxAgeMs != null) parts.push(`Max-Age=${Math.floor(maxAgeMs / 1000)}`);
  if (isHttps(req)) parts.push('Secure');
  return parts.join('; ');
}

function readJson(req, limit = 10_000) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > limit) { reject(Object.assign(new Error('Body too large'), { status: 413 })); req.destroy(); } });
    req.on('end', () => { try { resolve(JSON.parse(raw || '{}')); } catch { reject(Object.assign(new Error('Invalid JSON'), { status: 400 })); } });
    req.on('error', reject);
  });
}

async function handleLogin(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  if (!String(req.headers['content-type'] || '').startsWith('application/json')) return send(res, 415, { error: 'Expected JSON' });
  const ip = clientIp(req);
  let f = failures.get(ip);
  if (f && Date.now() - f.first > LOCK_MS) { failures.delete(ip); f = null; }
  if (f?.count >= MAX_FAILS) {
    return send(res, 429, { error: `Too many attempts. Try again in ${Math.ceil((f.first + LOCK_MS - Date.now()) / 60000)} min.` });
  }
  const { username = '', password = '', remember = false } = await readJson(req);
  const ok = config.dashPassword && same(String(username), config.dashUser) && same(String(password), config.dashPassword);
  if (!ok) {
    f ??= { count: 0, first: Date.now() };
    f.count++;
    failures.set(ip, f);
    await new Promise((r) => setTimeout(r, 600)); // slow down guessing
    return send(res, 401, { error: f.count >= MAX_FAILS ? 'Too many attempts. Try again in 15 min.' : 'Incorrect username or password.' });
  }
  failures.delete(ip);
  const token = randomBytes(32).toString('hex');
  const ttl = remember ? SESSION_MS.long : SESSION_MS.short;
  sessions.set(token, Date.now() + ttl);
  return send(res, 200, { ok: true }, undefined, { 'Set-Cookie': sessionCookie(req, token, remember ? ttl : null) });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    // Public routes: login page + login/logout API
    if (url.pathname === '/login') {
      if (!config.dashPassword || authorized(req)) return send(res, 302, '', 'text/plain', { Location: '/' });
      return send(res, 200, await readFile(path.join(PUBLIC, 'login.html')), TYPES['.html']);
    }
    if (url.pathname === '/static-data.js') {
      return send(res, 200, await readFile(path.join(PUBLIC, 'static-data.js')), TYPES['.js']);
    }
    if (url.pathname === '/api/login') return await handleLogin(req, res);
    if (url.pathname === '/api/logout') {
      if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
      const token = cookies(req)[COOKIE];
      if (token) sessions.delete(token);
      return send(res, 200, { ok: true }, undefined, { 'Set-Cookie': sessionCookie(req, '', 0) });
    }
    if (!authorized(req)) {
      if (url.pathname.startsWith('/api/')) return send(res, 401, { error: 'Login required' });
      const next = url.pathname + url.search;
      return send(res, 302, '', 'text/plain', { Location: next === '/' ? '/login' : `/login?next=${encodeURIComponent(next)}` });
    }
    if (url.pathname === '/api/config') {
      await resolveOwner(gh).catch(() => {});
      return send(res, 200, {
        owner: config.owner, mode: config.ownerType, auth: !!config.dashPassword, team: config.ownerType === 'org' ? config.team || null : null, days: config.days,
        activeDays: config.activeDays, staleDays: config.staleDays, allBranches: config.allBranches,
        problems: configProblems(), rateLimit: getRateLimit(),
      });
    }
    if (url.pathname === '/api/summary') {
      const problems = configProblems().filter((p) => p.startsWith('GITHUB_OWNER') || (config.ownerType === 'user' && !config.owner && p.startsWith('GITHUB_TOKEN')));
      if (problems.length) return send(res, 400, { error: problems.join('; ') });
      const data = await getSummary({ days: parseDays(url.searchParams.get('days')), refresh: url.searchParams.has('refresh') });
      return send(res, 200, data);
    }
    if (url.pathname === '/api/export.csv') {
      const data = await getSummary({ days: parseDays(url.searchParams.get('days')) });
      const name = `team-tracker_${data.generatedAt.slice(0, 10)}_${data.days}d.csv`;
      return send(res, 200, repoCsv(data), 'text/csv; charset=utf-8', { 'Content-Disposition': `attachment; filename="${name}"` });
    }

    // Static files
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file = path.resolve(PUBLIC, rel);
    if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, { error: 'Forbidden' });
    const buf = await readFile(file).catch(() => null);
    if (!buf) return send(res, 404, { error: 'Not found' });
    return send(res, 200, buf, TYPES[path.extname(file)] || 'application/octet-stream');
  } catch (e) {
    console.error(e);
    return send(res, [400, 401, 404, 413].includes(e.status) ? e.status : 500, { error: e.message });
  }
});

// Start on PORT; if it's taken, try the next ports automatically.
function start(port, triesLeft = 10) {
  server.once('error', (e) => {
    if (e.code === 'EADDRINUSE' && triesLeft > 0) {
      console.warn(`Port ${port} is busy, trying ${port + 1}…`);
      start(port + 1, triesLeft - 1);
    } else {
      console.error(`Could not start server: ${e.message}`);
      process.exit(1);
    }
  });
  server.listen(port);
}
server.once('listening', () => {
    server.removeAllListeners('error');
    const port = server.address().port;
    console.log(`\nTeam Tracker running → http://localhost:${port}\n`);
    const scope = config.repos.length ? `${config.repos.length} listed repos`
      : config.ownerType === 'user' ? `personal account repos (${config.affiliation})`
      : config.team ? `team "${config.team}" in ${config.owner}` : `all repos in ${config.owner}`;
    console.log(`Tracking ${scope}`);
    console.log(config.dashPassword ? `Login: ${config.dashUser} / (DASHBOARD_PASSWORD)` : '⚠ No DASHBOARD_PASSWORD set — set one before publishing online');
    for (const p of configProblems()) console.warn('⚠ ' + p);
});
start(config.port);
