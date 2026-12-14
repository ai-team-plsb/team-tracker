import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { config, resolveOwner } from './config.js';
import { gh, ghAll, mapLimit, getRateLimit } from './github.js';
import { toCsv } from './csv.js';

const DAY = 86_400_000;
// YYYY-MM-DD in the server's local timezone, so "today" matches the team's clock rather than UTC
const localDay = (d) => { const x = new Date(d); return new Date(x - x.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };
const opts = () => ({ token: config.token });

// ---------- Which repos to track ----------
export async function listRepos() {
  await resolveOwner(gh);
  const { owner, team, repos, ownerType } = config;
  let list;
  if (repos.length) {
    list = await mapLimit(repos, config.concurrency, async (name) => {
      const full = name.includes('/') ? name : `${owner}/${name}`;
      return (await gh(`/repos/${full}`, opts())).data;
    });
  } else if (ownerType === 'user') {
    // Authenticated listing: includes private repos and repos you collaborate on
    list = config.token
      ? await ghAll('/user/repos', { ...opts(), params: { affiliation: config.affiliation, sort: 'pushed' } })
      : await ghAll(`/users/${owner}/repos`, { ...opts(), params: { type: 'owner' } });
  } else if (team) {
    list = await ghAll(`/orgs/${owner}/teams/${team}/repos`, opts());
  } else {
    list = await ghAll(`/orgs/${owner}/repos`, { ...opts(), params: { type: 'all' } });
  }
  return list.filter((r) => !(config.skipArchived && r.archived) && !(config.skipForks && r.fork));
}

// ---------- Per-repo metrics ----------
function statusFor(pushedAt, now) {
  if (!pushedAt) return 'stale';
  const age = (now - new Date(pushedAt)) / DAY;
  if (age <= config.activeDays) return 'active';
  if (age <= config.staleDays) return 'quiet';
  return 'stale';
}

// Map a git name / login to the canonical person from people.json
const person = (who) => (who && config.aliases[who.toLowerCase()]) || who;
const ignored = (who) => !who || config.ignore.has(who.toLowerCase());

// Commits since window start, newest first, deduped by sha. Default branch first so a
// commit already merged is attributed to it; other branches tag commits with `branch`.
async function windowCommits(repo, sinceIso) {
  const base = `/repos/${repo.full_name}`;
  const fetchBranch = (sha) => ghAll(`${base}/commits`, { ...opts(), params: { sha, since: sinceIso } }, { max: 500 });
  const main = await fetchBranch(repo.default_branch);
  let capped = main.length >= 500;
  const seen = new Set(main.map((c) => c.sha));
  const all = [...main];
  if (config.allBranches) {
    const branches = (await ghAll(`${base}/branches`, opts(), { max: 100 }))
      .map((b) => b.name)
      .filter((n) => n !== repo.default_branch)
      .slice(0, config.maxBranches);
    for (const name of branches) {
      const list = await fetchBranch(name);
      capped ||= list.length >= 500;
      for (const c of list) if (!seen.has(c.sha)) { seen.add(c.sha); all.push({ ...c, branch: name }); }
    }
  }
  all.sort((a, b) => (b.commit.author?.date || '').localeCompare(a.commit.author?.date || ''));
  return { commits: all, capped };
}

async function repoMetrics(repo, sinceIso, now) {
  const base = `/repos/${repo.full_name}`;
  const [{ commits, capped }, openPulls, recentClosed] = await Promise.all([
    windowCommits(repo, sinceIso),
    ghAll(`${base}/pulls`, { ...opts(), params: { state: 'open' } }, { max: 300 }),
    gh(`${base}/pulls`, { ...opts(), params: { state: 'closed', sort: 'updated', direction: 'desc', per_page: 100 } })
      .then((r) => r.data),
  ]);

  const since = new Date(sinceIso);
  const merged = recentClosed.filter((p) => p.merged_at && new Date(p.merged_at) >= since);
  const allPulls = [...openPulls, ...recentClosed];
  const openedInWindow = allPulls.filter((p) => new Date(p.created_at) >= since);

  const authorOf = (c) => person(c.author?.login || c.commit?.author?.name || 'unknown');
  const prAuthor = (p) => person(p.user?.login);
  // Commit authors + PR authors (opened or merged in window), so PR-only contributors still show up
  const contributors = {};
  const contributor = (who) => (contributors[who] ??= { login: who, count: 0, prs: new Set() });
  for (const c of commits) if (!ignored(authorOf(c))) contributor(authorOf(c)).count++;
  for (const p of [...openedInWindow, ...merged]) if (!ignored(prAuthor(p))) contributor(prAuthor(p)).prs.add(p.number);

  const last = commits[0];
  const oldestOpenPr = openPulls.reduce((a, p) => (!a || p.created_at < a ? p.created_at : a), null);

  return {
    name: repo.name,
    fullName: repo.full_name,
    url: repo.html_url,
    private: repo.private,
    language: repo.language,
    defaultBranch: repo.default_branch,
    pushedAt: repo.pushed_at,
    daysSincePush: repo.pushed_at ? Math.max(0, Math.floor((now - new Date(repo.pushed_at)) / DAY)) : null,
    status: statusFor(repo.pushed_at, now),
    commits: commits.length,
    commitsCapped: capped,
    contributors: Object.values(contributors)
      .map((c) => ({ login: c.login, count: c.count, prs: c.prs.size }))
      .sort((a, b) => b.count + b.prs - (a.count + a.prs)),
    openPrs: openPulls.length,
    draftPrs: openPulls.filter((p) => p.draft).length,
    oldestOpenPrDays: oldestOpenPr ? Math.floor((now - new Date(oldestOpenPr)) / DAY) : null,
    prsOpened: openedInWindow.length,
    prsMerged: merged.length,
    openIssues: Math.max(0, (repo.open_issues_count || 0) - openPulls.length),
    lastCommit: last
      ? {
          sha: last.sha.slice(0, 7),
          message: (last.commit.message || '').split('\n')[0].slice(0, 120),
          author: authorOf(last),
          date: last.commit.author?.date,
          url: last.html_url,
          branch: last.branch || null,
        }
      : null,
    // Raw items for the activity feed / daily chart (trimmed in final payload)
    _commits: commits.map((c) => ({
      type: 'push',
      repo: repo.name,
      who: authorOf(c),
      date: c.commit.author?.date,
      text: (c.commit.message || '').split('\n')[0].slice(0, 120),
      url: c.html_url,
      branch: c.branch || null,
    })),
    _prs: [
      ...openedInWindow.map((p) => ({ type: 'pr_opened', repo: repo.name, who: prAuthor(p), date: p.created_at, text: `#${p.number} ${p.title}`, url: p.html_url })),
      ...merged.map((p) => ({ type: 'pr_merged', repo: repo.name, who: prAuthor(p), date: p.merged_at, text: `#${p.number} ${p.title}`, url: p.html_url })),
    ],
  };
}

// ---------- Full collection ----------
export async function collect({ days = config.days } = {}) {
  const now = new Date();
  const sinceIso = new Date(now - days * DAY).toISOString();
  const repos = await listRepos();

  const errors = [];
  const metrics = (
    await mapLimit(repos, config.concurrency, async (r) => {
      try {
        return await repoMetrics(r, sinceIso, now);
      } catch (e) {
        errors.push({ repo: r.full_name, error: e.message });
        return null;
      }
    })
  ).filter(Boolean);

  // Activity feed + daily commit counts
  const events = metrics.flatMap((m) => [...m._commits, ...m._prs]).filter((e) => e.date);
  events.sort((a, b) => (a.date < b.date ? 1 : -1));

  const daily = {};
  for (let d = days - 1; d >= 0; d--) daily[localDay(now - d * DAY)] = 0;
  for (const e of events) if (e.type === 'push') {
    const k = localDay(e.date);
    if (k in daily) daily[k]++;
  }

  // Per-person rollup
  const people = {};
  const bump = (who, field) => {
    if (ignored(who)) return;
    people[who] ??= { login: who, commits: 0, prsOpened: 0, prsMerged: 0, repos: new Set(), lastActive: null, byDay: {} };
    people[who][field]++;
  };
  for (const e of events) {
    const field = e.type === 'push' ? 'commits' : e.type === 'pr_opened' ? 'prsOpened' : 'prsMerged';
    bump(e.who, field);
    const p = people[e.who];
    if (p) {
      p.repos.add(e.repo);
      if (!p.lastActive || e.date > p.lastActive) p.lastActive = e.date;
      // Per-day breakdown (local dates, same as the daily chart) so the dashboard can filter by date range
      const d = (p.byDay[localDay(e.date)] ??= { commits: 0, prsOpened: 0, prsMerged: 0, repos: new Set(), last: null });
      d[field]++;
      d.repos.add(e.repo);
      if (!d.last || e.date > d.last) d.last = e.date;
    }
  }

  const repoRows = metrics
    .map(({ _commits, _prs, ...m }) => m)
    .sort((a, b) => (b.pushedAt || '').localeCompare(a.pushedAt || ''));

  const totals = {
    repos: repoRows.length,
    active: repoRows.filter((r) => r.status === 'active').length,
    quiet: repoRows.filter((r) => r.status === 'quiet').length,
    stale: repoRows.filter((r) => r.status === 'stale').length,
    commits: repoRows.reduce((s, r) => s + r.commits, 0),
    prsOpened: repoRows.reduce((s, r) => s + r.prsOpened, 0),
    prsMerged: repoRows.reduce((s, r) => s + r.prsMerged, 0),
    openPrs: repoRows.reduce((s, r) => s + r.openPrs, 0),
    openIssues: repoRows.reduce((s, r) => s + r.openIssues, 0),
    contributors: Object.keys(people).length,
  };

  return {
    generatedAt: now.toISOString(),
    owner: config.owner,
    team: config.ownerType === 'org' ? config.team || null : null,
    mode: config.ownerType,
    days,
    since: sinceIso,
    totals,
    daily: Object.entries(daily).map(([date, commits]) => ({ date, commits })),
    repos: repoRows,
    people: Object.values(people)
      .map((p) => ({
        ...p,
        repos: [...p.repos].sort(),
        byDay: Object.fromEntries(Object.entries(p.byDay).map(([k, d]) => [k, { ...d, repos: [...d.repos] }])),
      }))
      .sort((a, b) => b.commits + b.prsMerged - (a.commits + a.prsMerged)),
    activity: events.slice(0, 200),
    errors,
    rateLimit: getRateLimit(),
  };
}

// ---------- Cache + snapshots ----------
const cache = new Map(); // days -> { at, data }

export async function getSummary({ days = config.days, refresh = false } = {}) {
  const hit = cache.get(days);
  if (!refresh && hit && Date.now() - hit.at < config.cacheMinutes * 60_000) return { ...hit.data, cached: true };
  const data = await collect({ days });
  cache.set(days, { at: Date.now(), data });
  await saveSnapshot(data).catch((e) => console.warn('Snapshot save failed:', e.message));
  return { ...data, cached: false };
}

export function repoCsv(summary) {
  return toCsv(summary.repos, [
    ['repo', (r) => r.fullName],
    ['status', (r) => r.status],
    ['days_since_push', (r) => r.daysSincePush],
    ['last_push', (r) => r.pushedAt],
    [`commits_${summary.days}d`, (r) => r.commits],
    [`prs_opened_${summary.days}d`, (r) => r.prsOpened],
    [`prs_merged_${summary.days}d`, (r) => r.prsMerged],
    ['open_prs', (r) => r.openPrs],
    ['oldest_open_pr_days', (r) => r.oldestOpenPrDays],
    ['open_issues', (r) => r.openIssues],
    ['contributors', (r) => r.contributors.map((c) => `${c.login}(${c.count}${c.prs ? `+${c.prs}pr` : ''})`).join(' ')],
    ['last_commit', (r) => r.lastCommit?.message],
    ['last_commit_by', (r) => r.lastCommit?.author],
    ['url', (r) => r.url],
  ]);
}

export async function saveSnapshot(data) {
  await mkdir(config.snapshotDir, { recursive: true });
  const stamp = data.generatedAt.slice(0, 10);
  const base = path.join(config.snapshotDir, `${stamp}_${data.days}d`);
  await writeFile(`${base}.json`, JSON.stringify(data, null, 2));
  await writeFile(`${base}.csv`, repoCsv(data));
  return base;
}
