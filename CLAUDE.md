# Team Tracker — Claude Code context

Tracks pushes (commits), pull requests and progress across a **personal GitHub account's** repos (owned + collaborator, via `/user/repos`), for Pepper Labs. Org mode (`OWNER_TYPE=org`, optional `GITHUB_TEAM`) also supported.
Local dashboard + snapshot CLI. **Zero npm dependencies** — Node 18+ built-ins only (`fetch`, `node:http`). Keep it that way unless there's a strong reason.

## Commands
- `npm run check` — verify token, list repos that will be tracked
- `npm start` — dashboard at http://localhost:3000
- `npm run dev` — same, auto-restart on file change
- `npm run snapshot` / `npm run snapshot -- 30` — collect once, print summary, save JSON + CSV to `data/snapshots/`
- `npm run build:site` — build the static GitHub Pages copy into `dist/` (data for 7/14/30d, encrypted with the dashboard password)

## Layout
- `server.js` — HTTP server: cookie-session login (`/login`, `/api/login`, `/api/logout`; on when `DASHBOARD_PASSWORD` set), `/api/config`, `/api/summary?days=&refresh=1`, `/api/export.csv?days=`, static `public/`
- `src/config.js` — `.env` loader + typed config; `resolveOwner()` fills owner from token login in personal mode. All settings documented in `.env.example`
- `src/github.js` — `gh()` single request, `ghAll()` paginated, `mapLimit()` concurrency, rate-limit capture
- `src/tracker.js` — `listRepos()` (explicit list → personal `/user/repos?affiliation=` → org team → org), `repoMetrics()`, `collect()` aggregates totals/daily/people/activity, in-memory cache, `saveSnapshot()`
- `src/csv.js` — CSV writer (UTF-8 BOM for Excel)
- `public/` — vanilla HTML/CSS/JS dashboard + `login.html`, no build step
- `scripts/` — `snapshot.js`, `check.js`, `build-site.js`
- `docs/Team-Tracker-PRD-Architecture.docx` — PRD + architecture document (update when behaviour changes)
- `public/static-data.js` — static mode (`window.TT_STATIC`, injected by the build): decrypts `data.enc.json` in the browser (PBKDF2 → AES-GCM), stores the derived key, not the password
- `.github/workflows/pages.yml` — hourly build + deploy to GitHub Pages. Secrets: `TRACKER_TOKEN`, `DASHBOARD_USER`, `DASHBOARD_PASSWORD`

## Two ways to run
- **Local / server** (`npm start`): live API, cookie-session login
- **GitHub Pages** (Actions): static, data refreshed hourly. Pages can't keep secrets, so all data is published only encrypted. Keep public asset paths relative (site lives under `/team-tracker/`)

## How metrics are defined
- **Commits**: commits on all branches since window start, deduped by sha (default branch first; others tagged with `branch`). `ALL_BRANCHES=false` = default only. Capped at 500/branch, shown as `500+`
- **PRs opened / merged**: from open PRs + last 100 closed PRs per repo, filtered to window
- **Open issues**: `open_issues_count` minus open PRs
- **Status**: active = pushed ≤ `ACTIVE_DAYS`, quiet = ≤ `STALE_DAYS`, else stale (any branch push counts)
- **People**: rollup of commit authors + PR authors (GitHub login, else git author name), merged via `people.json` aliases; `ignore` logins (e.g. `claude`) are left out of People/contributors but still count in repo commits

## API cost
~4 requests per repo + 1 per extra branch per refresh (+ pagination). 5000/hr with a token. Cache = `CACHE_MINUTES`. The Pages build collects 3 windows (7/14/30d) per run.

## Conventions
- ESM (`"type": "module"`), async/await, no TypeScript
- Escape all GitHub-sourced strings in the dashboard (`esc()` in `public/app.js`)
- User is on Windows — keep scripts cross-platform (no bash-only npm scripts, use `path.join`)
- Never commit `.env` or snapshot data

## Backlog / ideas
- History view: read `data/snapshots/*.json` to chart week-over-week trends per repo
- Weekly digest to Telegram / Slack / email (scheduled `npm run snapshot` + webhook)
- Per-repo drill-down page (PR review time, open PR age, CI status via checks API)
- Milestone / project-board progress (% issues closed per milestone)
