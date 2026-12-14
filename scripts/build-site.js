// Builds a static, password-encrypted copy of the dashboard into dist/ (for GitHub Pages).
// Usage: npm run build:site
// Data for each window (7/14/30d) is collected, then encrypted with AES-256-GCM using a key
// derived (PBKDF2-SHA256) from DASHBOARD_USER + DASHBOARD_PASSWORD. The browser decrypts it
// after sign-in, so the published file is unreadable without the password.
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { randomBytes, pbkdf2Sync, createCipheriv, createHash } from 'node:crypto';
import path from 'node:path';
import { config, configProblems, resolveOwner, ROOT } from '../src/config.js';
import { collect, repoCsv } from '../src/tracker.js';
import { gh } from '../src/github.js';

const WINDOWS = [7, 14, 30];
const ITERATIONS = 250_000;
const PUBLIC = path.join(ROOT, 'public');
const DIST = path.join(ROOT, 'dist');

const problems = configProblems();
problems.forEach((p) => console.warn('⚠ ' + p));
if (!config.token || (config.ownerType === 'org' && !config.owner)) process.exit(1);
if (!config.dashPassword) {
  console.error('DASHBOARD_PASSWORD is required — the published data is encrypted with it.');
  process.exit(1);
}

await resolveOwner(gh);
const windows = {};
for (const days of WINDOWS) {
  console.log(`Collecting ${days}-day activity…`);
  const data = await collect({ days });
  windows[days] = { ...data, cached: false, csv: repoCsv(data) };
  if (data.errors.length) console.warn(`  ${data.errors.length} repo(s) failed:`, data.errors.map((e) => e.repo).join(', '));
}

const bundle = {
  config: {
    owner: config.owner, mode: config.ownerType, team: config.ownerType === 'org' ? config.team || null : null,
    days: WINDOWS.includes(config.days) ? config.days : 14,
    activeDays: config.activeDays, staleDays: config.staleDays, allBranches: config.allBranches, problems: [], auth: true,
  },
  windows,
};

// Encrypt: key = PBKDF2(user \n password, salt); ciphertext has the 16-byte GCM tag appended (WebCrypto format).
// The salt is stable per site so a signed-in browser's stored key keeps working after each hourly rebuild;
// the IV is fresh every build.
const salt = createHash('sha256').update(`team-tracker:${config.owner}:${config.dashUser}`).digest().subarray(0, 16);
const iv = randomBytes(12);
const key = pbkdf2Sync(`${config.dashUser}\n${config.dashPassword}`, salt, ITERATIONS, 32, 'sha256');
const cipher = createCipheriv('aes-256-gcm', key, iv);
const ct = Buffer.concat([cipher.update(JSON.stringify(bundle), 'utf8'), cipher.final(), cipher.getAuthTag()]);
const payload = { v: 1, kdf: 'PBKDF2-SHA256', iterations: ITERATIONS, salt: salt.toString('base64'), iv: iv.toString('base64'), data: ct.toString('base64'), generatedAt: new Date().toISOString() };

// Copy the dashboard and switch it to static mode
await rm(DIST, { recursive: true, force: true });
await mkdir(DIST, { recursive: true });
const STATIC_FLAG = '<script>window.TT_STATIC = true;</script>';
for (const file of ['index.html', 'login.html', 'app.js', 'static-data.js', 'style.css']) {
  let body = await readFile(path.join(PUBLIC, file), 'utf8');
  if (file.endsWith('.html')) body = body.replace('</head>', `  ${STATIC_FLAG}\n</head>`);
  await writeFile(path.join(DIST, file), body);
}
await writeFile(path.join(DIST, 'data.enc.json'), JSON.stringify(payload));
await writeFile(path.join(DIST, '.nojekyll'), '');

console.log(`\nBuilt ${path.relative(ROOT, DIST)}/ — ${(ct.length / 1024).toFixed(0)} KB encrypted data, ${WINDOWS.join('/')}-day windows`);
