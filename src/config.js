import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Minimal .env loader (no dependencies). Real env vars win over .env values.
function loadDotEnv() {
  const file = path.join(ROOT, '.env');
  if (!existsSync(file)) return;
  for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}
loadDotEnv();

const env = (k, d = '') => (process.env[k] ?? d).toString().trim();
const num = (k, d) => {
  const n = Number(env(k, d));
  return Number.isFinite(n) && n > 0 ? n : d;
};
// people.json (case-insensitive):
//   "aliases": { "git name or login": "GitHub login to show instead" }
//   "ignore":  ["bot-or-tool login"]  — hidden from People/contributors (their commits still count per repo)
function loadPeople() {
  const file = path.join(ROOT, 'people.json');
  const empty = { aliases: {}, ignore: new Set() };
  if (!existsSync(file)) return empty;
  try {
    const { aliases = {}, ignore = [] } = JSON.parse(readFileSync(file, 'utf8'));
    return {
      aliases: Object.fromEntries(Object.entries(aliases).map(([k, v]) => [k.trim().toLowerCase(), String(v).trim()])),
      ignore: new Set(ignore.map((x) => String(x).trim().toLowerCase())),
    };
  } catch (e) {
    console.warn(`⚠ people.json ignored: ${e.message}`);
    return empty;
  }
}
const people = loadPeople();

const bool = (k, d) => {
  const v = env(k, String(d)).toLowerCase();
  return v === 'true' || v === '1' || v === 'yes';
};

export const config = {
  token: env('GITHUB_TOKEN'),
  owner: env('GITHUB_OWNER'),
  ownerType: env('OWNER_TYPE', 'user').toLowerCase() === 'org' ? 'org' : 'user',
  // Personal mode: which repos the token's account can see. owner = yours, collaborator = repos you were invited to
  affiliation: env('REPO_AFFILIATION', 'owner,collaborator'),
  team: env('GITHUB_TEAM'),
  repos: env('GITHUB_REPOS').split(',').map((s) => s.trim()).filter(Boolean),
  skipArchived: bool('SKIP_ARCHIVED', true),
  skipForks: bool('SKIP_FORKS', true),
  // Count commits on every branch (deduped by sha), not just the default branch
  allBranches: bool('ALL_BRANCHES', true),
  maxBranches: num('MAX_BRANCHES', 30),
  aliases: people.aliases,
  ignore: people.ignore,
  days: num('DAYS', 14),
  activeDays: num('ACTIVE_DAYS', 7),
  staleDays: num('STALE_DAYS', 30),
  cacheMinutes: num('CACHE_MINUTES', 5),
  concurrency: num('CONCURRENCY', 4),
  port: num('PORT', 3000),
  // Optional login for the dashboard (needed when published online)
  dashUser: env('DASHBOARD_USER', 'admin'),
  dashPassword: env('DASHBOARD_PASSWORD'),
  snapshotDir: path.join(ROOT, 'data', 'snapshots'),
};

// Fills config.owner with the token's login in personal mode when GITHUB_OWNER is blank
export async function resolveOwner(gh) {
  if (config.owner || config.ownerType !== 'user' || !config.token) return config.owner;
  const { data } = await gh('/user', { token: config.token });
  config.owner = data.login;
  return config.owner;
}

export function configProblems() {
  const p = [];
  if (config.ownerType === 'org' && !config.owner) p.push('GITHUB_OWNER is not set in .env');
  if (!config.token) p.push('GITHUB_TOKEN is not set in .env (personal mode needs it to list your repos)');
  return p;
}
