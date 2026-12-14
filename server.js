import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { timingSafeEqual } from 'node:crypto';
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
function authorized(req) {
  if (!config.dashPassword) return true;
  const m = /^Basic (.+)$/.exec(req.headers.authorization || '');
  if (!m) return false;
  const [user, ...rest] = Buffer.from(m[1], 'base64').toString().split(':');
  return same(user, config.dashUser) && same(rest.join(':'), config.dashPassword);
}

const server = http.createServer(async (req, res) => {
  if (!authorized(req)) {
    return send(res, 401, 'Login required', 'text/plain', { 'WWW-Authenticate': 'Basic realm="Team Tracker", charset="UTF-8"' });
  }
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname === '/api/config') {
      await resolveOwner(gh).catch(() => {});
      return send(res, 200, {
        owner: config.owner, mode: config.ownerType, team: config.ownerType === 'org' ? config.team || null : null, days: config.days,
        activeDays: config.activeDays, staleDays: config.staleDays,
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
    return send(res, e.status === 401 || e.status === 404 ? e.status : 500, { error: e.message });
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
