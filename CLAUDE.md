# Team Tracker — Claude Code context

Tracks pushes (commits), pull requests and progress across a **personal GitHub account's** repos (owned + collaborator, via `/user/repos`), for Pepper Labs. Org mode (`OWNER_TYPE=org`, optional `GITHUB_TEAM`) also supported.
Local dashboard + snapshot CLI. **Zero npm dependencies** — Node 18+ built-ins only (`fetch`, `node:http`). Keep it that way unless there's a strong reason.

## Commands
- `npm run check` — verify token, list repos that will be tracked
- `npm start` — dashboard at http://localhost:3000
- `npm run dev` — same, auto-restart on file change
- `npm run snapshot` / `npm run snapshot -- 30` — collect once, print summary, save JSON + CSV to `data/snapshots/`

## Layout
- `server.js` — HTTP server: `/api/config`, `/api/summary?days=&refresh=1`, `/api/export.csv?days=`, static `public/`
- `src/config.js` — `.env` loader + typed config; `resolveOwner()` fills owner from token login in personal mode. All settings documented in `.env.example`
- `src/github.js` — `gh()` single request, `ghAll()` paginated, `mapLimit()` concurrency, rate-limit capture
- `src/tracker.js` — `listRepos()` (explicit list → personal `/user/repos?affiliation=` → org team → org), `repoMetrics()`, `collect()` aggregates totals/daily/people/activity, in-memory cache, `saveSnapshot()`
- `src/csv.js` — CSV writer (UTF-8 BOM for Excel)
- `public/` — vanilla HTML/CSS/JS dashboard, no build step
- `scripts/` — `snapshot.js`, `check.js`

## How metrics are defined
- **Commits**: commits on the default branch since window start (capped at 500/repo, shown as `500+`)
- **PRs opened / merged**: from open PRs + last 100 closed PRs per repo, filtered to window
- **Open issues**: `open_issues_count` minus open PRs
- **Status**: active = pushed ≤ `ACTIVE_DAYS`, quiet = ≤ `STALE_DAYS`, else stale (any branch push counts)
- **People**: rollup of commit authors + PR authors (GitHub login, else git author name)

## API cost
~3 requests per repo per refresh (+ pagination). 5000/hr with a token. Cache = `CACHE_MINUTES`.

## Conventions
- ESM (`"type": "module"`), async/await, no TypeScript
- Escape all GitHub-sourced strings in the dashboard (`esc()` in `public/app.js`)
- User is on Windows — keep scripts cross-platform (no bash-only npm scripts, use `path.join`)
- Never commit `.env` or snapshot data

## Backlog / ideas
- History view: read `data/snapshots/*.json` to chart week-over-week trends per repo
- Commits across all branches (use `/repos/{o}/{r}/branches` + per-branch commits, dedupe by sha)
- Weekly digest to Telegram / Slack / email (scheduled `npm run snapshot` + webhook)
- GitHub Action that runs the snapshot daily and commits CSV to a `tracker-data` repo
- Per-repo drill-down page (PR review time, open PR age, CI status via checks API)
- Map GitHub logins to real names via a `people.json`
- Milestone / project-board progress (% issues closed per milestone)
