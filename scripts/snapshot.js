// Usage: npm run snapshot            (uses DAYS from .env)
//        npm run snapshot -- 30      (30-day window)
import { config, configProblems } from '../src/config.js';
import { collect, saveSnapshot } from '../src/tracker.js';

const days = Number(process.argv[2]) || config.days;
const problems = configProblems();
problems.forEach((p) => console.warn('⚠ ' + p));
if (config.ownerType === 'org' && !config.owner) process.exit(1);
if (config.ownerType === 'user' && !config.token) process.exit(1);

console.log(`Collecting ${days}-day activity (${config.ownerType === 'user' ? 'personal account' : 'org ' + config.owner})…`);
const data = await collect({ days });
const base = await saveSnapshot(data);
const t = data.totals;

console.log(`\nRepos: ${t.repos}  (active ${t.active} · quiet ${t.quiet} · stale ${t.stale})`);
console.log(`Commits: ${t.commits}   PRs opened: ${t.prsOpened}   PRs merged: ${t.prsMerged}   Open PRs: ${t.openPrs}`);
console.log('\nTop repos by commits:');
console.table(
  [...data.repos].sort((a, b) => b.commits - a.commits).slice(0, 10)
    .map((r) => ({ repo: r.name, status: r.status, commits: r.commits, merged: r.prsMerged, openPRs: r.openPrs, lastPush: `${r.daysSincePush ?? '-'}d ago` })),
);
if (data.errors.length) console.warn(`\n${data.errors.length} repo(s) failed:`, data.errors);
console.log(`\nSaved ${base}.json and .csv`);
if (data.rateLimit) console.log(`GitHub rate limit: ${data.rateLimit.remaining}/${data.rateLimit.limit} left`);
