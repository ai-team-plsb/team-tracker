# Team Tracker

See pushes, pull requests and progress across all the repos on your personal GitHub account, including repos you collaborate on, on one page. It also works for GitHub organizations (`OWNER_TYPE=org`).


## Setup (Windows)

1. Install Node.js 18 or newer: https://nodejs.org (check with `node -v`)
2. Unzip into your project folder, e.g. `C:\Users\User\Documents\Pepperlabs\team tracker`
3. Create a GitHub token: GitHub → Settings → Developer settings → Personal access tokens → **Tokens (classic)** → Generate new token. Tick `repo`.
   Use a classic token: fine-grained tokens can't see repos that other people added you to.
4. In the folder:
   ```
   copy .env.example .env
   ```
   Open `.env` and paste your token into `GITHUB_TOKEN`. That's all you need: it tracks every repo you own plus every repo you're a collaborator on.
   To track only some repos, list them in `GITHUB_REPOS` (e.g. `web-app,friend/api`).
5. Check it works:
   ```
   npm run check
   ```
6. Start the dashboard:
   ```
   npm start
   ```
   Open http://localhost:3000

No `npm install` needed — there are no dependencies.

## Daily snapshot
```
npm run snapshot          # uses DAYS from .env
npm run snapshot -- 30    # 30-day window
```
Saves `data/snapshots/YYYY-MM-DD_14d.json` and `.csv` (opens in Excel).
To run it every day automatically: Windows Task Scheduler → Create Basic Task → Action "Start a program" →
Program `npm.cmd`, Arguments `run snapshot`, Start in = this folder.

## Publish on GitHub Pages

The workflow in `.github/workflows/pages.yml` collects data every hour and publishes the dashboard to
`https://<user>.github.io/team-tracker/`. The data is **encrypted with the dashboard password** before
publishing — the token never leaves GitHub Secrets, and the published file is unreadable without the password.

1. Repo **Settings → Secrets and variables → Actions → New repository secret**:
   - `TRACKER_TOKEN` — classic token with `repo` scope (same as `GITHUB_TOKEN` in `.env`)
   - `DASHBOARD_USER` / `DASHBOARD_PASSWORD` — the sign-in for the site
2. **Settings → Pages → Source: GitHub Actions**
3. **Actions → Publish dashboard → Run workflow** (afterwards it runs hourly and on every push to `main`)

Optional repository *variables*: `OWNER_TYPE`, `GITHUB_OWNER`, `REPO_AFFILIATION`, `GITHUB_REPOS`.
Changing the password signs everyone out. GitHub pauses scheduled workflows after 60 days with no commits —
re-enable it from the Actions tab if that happens.

## What you see
- **KPIs**: repos tracked, active, stale, commits, PRs merged, open PRs, contributors
- **Commits per day** across all repos
- **Repositories**: status (active / quiet / stale), last push, commits, PRs, issues, who's working on it, latest commit — sortable and filterable
- **People**: commits and PRs per collaborator
- **Recent activity**: pushes, PRs opened, PRs merged

## Working on it with Claude Code
Open the folder in Claude Code — `CLAUDE.md` gives it the project context and a backlog of next features.
