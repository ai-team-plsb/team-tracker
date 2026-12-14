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

## What you see
- **KPIs**: repos tracked, active, stale, commits, PRs merged, open PRs, contributors
- **Commits per day** across all repos
- **Repositories**: status (active / quiet / stale), last push, commits, PRs, issues, who's working on it, latest commit — sortable and filterable
- **People**: commits and PRs per collaborator
- **Recent activity**: pushes, PRs opened, PRs merged

## Working on it with Claude Code
Open the folder in Claude Code — `CLAUDE.md` gives it the project context and a backlog of next features.
