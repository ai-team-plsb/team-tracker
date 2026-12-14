import { isStatic, loadBundle, signOut } from './static-data.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const state = {
  days: Number(new URLSearchParams(location.search).get('days')) || null,
  status: 'all',
  query: '',
  sort: { key: 'daysSincePush', asc: true },
  data: null,
  range: { from: null, to: null }, // People date filter (YYYY-MM-DD, same days as the chart)
};

function ago(iso) {
  if (!iso) return '—';
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

// Session expired or server restarted → back to the login page
function toLogin() {
  location.href = isStatic ? 'login.html' : `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
}

// ---------- Data source: local server API, or the encrypted bundle published to GitHub Pages ----------
class AuthError extends Error {}
let bundle = null;
const api = {
  async config() {
    if (isStatic) {
      bundle = await loadBundle();
      if (!bundle) throw new AuthError();
      return bundle.config;
    }
    const res = await fetch('/api/config');
    if (res.status === 401) throw new AuthError();
    return res.json();
  },
  async summary(days, refresh) {
    if (isStatic) {
      if (refresh || !bundle) bundle = await loadBundle();
      if (!bundle) throw new AuthError();
      return bundle.windows[days] || bundle.windows[bundle.config.days];
    }
    const qs = new URLSearchParams({ days });
    if (refresh) qs.set('refresh', '1');
    const res = await fetch(`/api/summary?${qs}`);
    if (res.status === 401) throw new AuthError();
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || res.statusText);
    return body;
  },
};

function showAlert(msg) {
  const el = $('#alert');
  el.hidden = !msg;
  el.textContent = msg || '';
}

async function load(refresh = false) {
  const btn = $('#refresh');
  btn.disabled = true;
  btn.textContent = refresh ? 'Fetching…' : 'Loading…';
  try {
    const body = await api.summary(state.days, refresh);
    state.data = body;
    const errs = body.errors?.length ? `${body.errors.length} repo(s) could not be read:\n` + body.errors.map((e) => `• ${e.repo}: ${e.error}`).join('\n') : '';
    showAlert(errs);
    render();
  } catch (e) {
    if (e instanceof AuthError) return toLogin();
    showAlert(`Could not load data: ${e.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = '↻ Refresh';
  }
}

function render() {
  const d = state.data;
  $('#scope').textContent = `${d.owner}${d.mode === 'user' ? ' · your repos + collaborations' : ''}${d.team ? ` · team ${d.team}` : ''} · last ${d.days} days`;
  if (isStatic) {
    // No server to generate the CSV, so it ships inside the published data
    URL.revokeObjectURL($('#csv').href);
    $('#csv').href = URL.createObjectURL(new Blob([d.csv], { type: 'text/csv;charset=utf-8' }));
    $('#csv').download = `team-tracker_${d.generatedAt.slice(0, 10)}_${d.days}d.csv`;
  } else {
    $('#csv').href = `/api/export.csv?days=${d.days}`;
  }
  document.querySelectorAll('#days button').forEach((b) => b.classList.toggle('on', Number(b.dataset.days) === d.days));
  renderKpis(d.totals);
  renderChart(d.daily);
  renderRepos();
  clampRange();
  renderPeople();
  renderFeed(d.activity);
  const rl = d.rateLimit ? ` · GitHub API ${d.rateLimit.remaining}/${d.rateLimit.limit} left` : '';
  $('#foot').textContent = `Updated ${new Date(d.generatedAt).toLocaleString()}${isStatic ? ' · refreshes hourly' : d.cached ? ' (cached)' : ''}${rl}`;
}

const ICONS = {
  repo: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5v14z"/><path d="M6.5 17A2.5 2.5 0 0 0 4 19.5 2.5 2.5 0 0 0 6.5 22H20v-5"/>',
  pulse: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  pause: '<circle cx="12" cy="12" r="10"/><path d="M10 15V9M14 15V9"/>',
  commit: '<circle cx="12" cy="12" r="4"/><path d="M1.05 12H7M17 12h5.95"/>',
  merge: '<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M6 21V9a9 9 0 0 0 9 9"/>',
  pr: '<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M13 6h3a2 2 0 0 1 2 2v7M6 9v12"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  push: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
};
const svg = (name, size = 18) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;

// Stable colour per name, for avatars and language dots
const hue = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
const initials = (s) => String(s).replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

function renderKpis(t) {
  const items = [
    [t.repos, 'Repos tracked', 'repo', ''],
    [t.active, `Active (≤ ${state.activeDays ?? 7}d)`, 'pulse', 'green'],
    [t.stale, 'Stale', 'pause', 'slate'],
    [t.commits, 'Commits', 'commit', ''],
    [t.prsMerged, 'PRs merged', 'merge', 'purple'],
    [t.openPrs, 'Open PRs', 'pr', 'amber'],
    [t.contributors, 'Contributors', 'users', 'teal'],
  ];
  $('#kpis').innerHTML = items.map(([v, l, ic, tone]) => `<div class="kpi"><div class="ico ${tone}">${svg(ic)}</div><div><div class="v">${v}</div><div class="l">${esc(l)}</div></div></div>`).join('');
}

function renderChart(daily) {
  const max = Math.max(1, ...daily.map((x) => x.commits));
  const every = daily.length > 16 ? Math.ceil(daily.length / 10) : 1;
  $('#chart').innerHTML = daily.map((x, i) => {
    const h = Math.round((x.commits / max) * 100);
    const label = i % every === 0 || i === daily.length - 1 ? x.date.slice(5) : '';
    const sel = state.range.from === x.date && state.range.to === x.date;
    return `<div class="col${sel ? ' sel' : ''}" data-date="${x.date}" title="${x.date}: ${x.commits} commits · click to filter People">
      <div class="cnt">${x.commits || ''}</div>
      <div class="bar ${x.commits ? '' : 'zero'}" style="height:${h}%"></div>
      <div class="lbl">${label}&nbsp;</div></div>`;
  }).join('');
  const total = daily.reduce((n, x) => n + x.commits, 0);
  $('#chart-note').textContent = `${total} commits over ${daily.length} days · ${state.allBranches === false ? 'default branches only' : 'all branches'} · click a bar to filter People`;
  $('#chart').classList.toggle('picked', !!state.range.from && state.range.from === state.range.to);
}

function renderRepos() {
  const { key, asc } = state.sort;
  const q = state.query.toLowerCase();
  const rows = state.data.repos
    .filter((r) => state.status === 'all' || r.status === state.status)
    .filter((r) => !q || r.name.toLowerCase().includes(q) || (r.language || '').toLowerCase().includes(q))
    .sort((a, b) => {
      const av = a[key] ?? Infinity, bv = b[key] ?? Infinity;
      const c = typeof av === 'string' ? av.localeCompare(bv) : av - bv;
      return asc ? c : -c;
    });

  document.querySelectorAll('#repos th[data-sort]').forEach((th) => {
    th.classList.toggle('sorted', th.dataset.sort === key);
    th.classList.toggle('asc', th.dataset.sort === key && asc);
  });

  $('#repos tbody').innerHTML = rows.length ? rows.map((r) => `
    <tr>
      <td><a class="repo-name" href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.name)}</a>${r.private ? '<span class="lock" title="Private">🔒</span>' : ''}
        ${r.language ? `<div class="repo-lang"><span class="lang-dot" style="background:hsl(${hue(r.language)} 60% 50%)"></span>${esc(r.language)}</div>` : ''}</td>
      <td><span class="badge ${r.status}"><span class="dot"></span>${r.status}</span></td>
      <td class="num">${r.daysSincePush === null ? '—' : r.daysSincePush === 0 ? 'Today' : r.daysSincePush + 'd ago'}</td>
      <td class="num">${r.commits}${r.commitsCapped ? '+' : ''}</td>
      <td class="num">${r.prsMerged}</td>
      <td class="num">${r.openPrs}${r.oldestOpenPrDays > 7 ? ` <span class="warn" title="Oldest open PR">(${r.oldestOpenPrDays}d)</span>` : ''}</td>
      <td class="num">${r.openIssues}</td>
      <td><div class="avatars">${r.contributors.slice(0, 4).map((c) => `<span class="tag" title="${c.count} commits · ${c.prs || 0} PRs">${esc(c.login)}${c.count ? `<b>${c.count}</b>` : ''}${c.prs ? `<b class="pr">${c.prs} PR</b>` : ''}</span>`).join('')}${r.contributors.length > 4 ? `<span class="tag muted" title="${esc(r.contributors.slice(4).map((c) => c.login).join(', '))}">+${r.contributors.length - 4}</span>` : ''}</div></td>
      <td class="msg">${r.lastCommit ? `<a href="${esc(r.lastCommit.url)}" title="${esc(r.lastCommit.message)}" target="_blank" rel="noopener">${esc(r.lastCommit.message)}</a><div class="sub-line">${esc(r.lastCommit.author)} · ${ago(r.lastCommit.date)}${r.lastCommit.branch ? ` · <span class="branch">${esc(r.lastCommit.branch)}</span>` : ''}</div>` : '<span class="muted">No commits in window</span>'}</td>
    </tr>`).join('') : `<tr><td colspan="9" class="empty">No repositories match.</td></tr>`;
}

// ---------- People date filter ----------
const windowDays = () => state.data?.daily.map((x) => x.date) || [];

// Drop a range that no longer fits the loaded window (e.g. after switching 30d → 7d)
function clampRange() {
  const days = windowDays();
  const { from, to } = state.range;
  if ((from && from < days[0]) || (to && to > days.at(-1))) state.range = { from: null, to: null };
}

function setRange(from, to) {
  if (from && to && from > to) [from, to] = [to, from];
  state.range = { from: from || null, to: to || null };
  renderPeople();
  renderChart(state.data.daily);
}

// Sum a person's per-day breakdown over the selected range
function peopleInRange() {
  const { from, to } = state.range;
  if (!from && !to) return state.data.people;
  return state.data.people.map((p) => {
    const r = { login: p.login, commits: 0, prsOpened: 0, prsMerged: 0, repos: new Set(), lastActive: null };
    for (const [day, d] of Object.entries(p.byDay || {})) {
      if ((from && day < from) || (to && day > to)) continue;
      r.commits += d.commits; r.prsOpened += d.prsOpened; r.prsMerged += d.prsMerged;
      d.repos.forEach((x) => r.repos.add(x));
      if (!r.lastActive || d.last > r.lastActive) r.lastActive = d.last;
    }
    return { ...r, repos: [...r.repos].sort() };
  }).filter((p) => p.commits + p.prsOpened + p.prsMerged > 0)
    .sort((a, b) => b.commits + b.prsMerged - (a.commits + a.prsMerged));
}

function renderRangeControls() {
  const days = windowDays();
  const { from, to } = state.range;
  for (const id of ['#people-from', '#people-to']) { $(id).min = days[0]; $(id).max = days.at(-1); }
  $('#people-from').value = from || '';
  $('#people-to').value = to || '';
  const today = days.at(-1), yesterday = days.at(-2), week = days.at(-7);
  const preset = !from && !to ? 'all'
    : from === today && to === today ? 'today'
    : from === yesterday && to === yesterday ? 'yesterday'
    : from === week && to === today ? '7' : null;
  document.querySelectorAll('#people-preset button').forEach((b) => b.classList.toggle('on', b.dataset.preset === preset));
  $('.range').classList.toggle('on', !!(from || to));
  const fmt = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  $('#people-sub').textContent = !from && !to ? `Contributors in the last ${state.data.days} days`
    : (from || days[0]) === (to || today) ? `Contributors on ${fmt(from || to)}`
    : `Contributors from ${fmt(from || days[0])} to ${fmt(to || today)}`;
}

function renderPeople() {
  renderRangeControls();
  const people = peopleInRange();
  const max = Math.max(1, ...people.map((p) => p.commits));
  $('#people tbody').innerHTML = people.length ? people.map((p) => `
    <tr>
      <td><div class="person"><span class="avatar" style="background:hsl(${hue(p.login)} 55% 45%)">${esc(initials(p.login))}</span>${esc(p.login)}</div></td>
      <td class="num"><div class="meter"><i style="width:${Math.round((p.commits / max) * 60)}px"></i>${p.commits}</div></td>
      <td class="num">${p.prsOpened}</td>
      <td class="num">${p.prsMerged}</td>
      <td class="num" title="${esc(p.repos.join(', '))}">${p.repos.length}</td>
      <td class="num muted">${ago(p.lastActive)}</td>
    </tr>`).join('') : `<tr><td colspan="6" class="empty">No activity in this date range.</td></tr>`;
}

function renderFeed(items) {
  const kind = { push: ['push', 'pushed to'], pr_opened: ['pr', 'opened a PR in'], pr_merged: ['check', 'merged a PR in'] };
  $('#feed').innerHTML = items.length ? items.slice(0, 100).map((e) => {
    const [ic, verb] = kind[e.type] || ['push', 'updated'];
    return `
    <li>
      <span class="ic ${esc(e.type)}" title="${esc(e.type)}">${svg(ic, 15)}</span>
      <div class="t">
        <div class="head"><b>${esc(e.who)}</b> ${verb} <b>${esc(e.repo)}</b>${e.branch ? ` <span class="branch">${esc(e.branch)}</span>` : ''}</div>
        <a class="text" href="${esc(e.url)}" target="_blank" rel="noopener" title="${esc(e.text)}">${esc(e.text)}</a>
      </div>
      <span class="when">${ago(e.date)}</span>
    </li>`;
  }).join('') : '<li class="empty">Nothing yet.</li>';
}

// ---------- Wire up ----------
document.querySelectorAll('#days button').forEach((b) => b.addEventListener('click', () => {
  state.days = Number(b.dataset.days);
  history.replaceState(null, '', `?days=${state.days}`);
  load();
}));
document.querySelectorAll('#status-filter button').forEach((b) => b.addEventListener('click', () => {
  state.status = b.dataset.status;
  document.querySelectorAll('#status-filter button').forEach((x) => x.classList.toggle('on', x === b));
  renderRepos();
}));
document.querySelectorAll('#repos th[data-sort]').forEach((th) => th.addEventListener('click', () => {
  const k = th.dataset.sort;
  state.sort = state.sort.key === k ? { key: k, asc: !state.sort.asc } : { key: k, asc: k === 'name' || k === 'daysSincePush' || k === 'status' };
  renderRepos();
}));
$('#search').addEventListener('input', (e) => { state.query = e.target.value; renderRepos(); });
document.querySelectorAll('#people-preset button').forEach((b) => b.addEventListener('click', () => {
  if (!state.data) return;
  const days = windowDays(), today = days.at(-1);
  const p = b.dataset.preset;
  if (p === 'all') setRange(null, null);
  else if (p === 'today') setRange(today, today);
  else if (p === 'yesterday') setRange(days.at(-2), days.at(-2));
  else setRange(days.at(-Number(p)) || days[0], today);
}));
for (const id of ['#people-from', '#people-to']) {
  $(id).addEventListener('change', () => state.data && setRange($('#people-from').value, $('#people-to').value));
}
$('#chart').addEventListener('click', (e) => {
  const col = e.target.closest('.col');
  if (!col || !state.data) return;
  const d = col.dataset.date;
  // Clicking the selected day again clears the filter
  if (state.range.from === d && state.range.to === d) setRange(null, null);
  else setRange(d, d);
});
$('#refresh').addEventListener('click', () => load(true));
$('#logout').addEventListener('click', async () => {
  if (isStatic) signOut();
  else await fetch('/api/logout', { method: 'POST' }).catch(() => {});
  location.href = isStatic ? 'login.html' : '/login';
});

(async () => {
  try {
    const cfg = await api.config();
    $('#logout').hidden = !cfg.auth;
    if (isStatic && !bundle.windows[state.days]) state.days = null; // only the published windows exist
    state.days ??= cfg.days;
    state.activeDays = cfg.activeDays;
    state.allBranches = cfg.allBranches;
    if (cfg.problems?.length) showAlert(cfg.problems.join('\n') + '\n→ Copy .env.example to .env and fill it in, then restart.');
    if (!cfg.owner && cfg.mode === 'org') return;
  } catch (e) {
    if (e instanceof AuthError) return toLogin();
    /* server down */
  }
  load();
})();
