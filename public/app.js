const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const state = {
  days: Number(new URLSearchParams(location.search).get('days')) || null,
  status: 'all',
  query: '',
  sort: { key: 'daysSincePush', asc: true },
  data: null,
};

function ago(iso) {
  if (!iso) return '—';
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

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
    const qs = new URLSearchParams({ days: state.days });
    if (refresh) qs.set('refresh', '1');
    const res = await fetch(`/api/summary?${qs}`);
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || res.statusText);
    state.data = body;
    const errs = body.errors?.length ? `${body.errors.length} repo(s) could not be read:\n` + body.errors.map((e) => `• ${e.repo}: ${e.error}`).join('\n') : '';
    showAlert(errs);
    render();
  } catch (e) {
    showAlert(`Could not load data: ${e.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = '↻ Refresh';
  }
}

function render() {
  const d = state.data;
  $('#scope').textContent = `${d.owner}${d.mode === 'user' ? ' · your repos + collaborations' : ''}${d.team ? ` · team ${d.team}` : ''} · last ${d.days} days`;
  $('#csv').href = `/api/export.csv?days=${d.days}`;
  document.querySelectorAll('#days button').forEach((b) => b.classList.toggle('on', Number(b.dataset.days) === d.days));
  renderKpis(d.totals);
  renderChart(d.daily);
  renderRepos();
  renderPeople(d.people);
  renderFeed(d.activity);
  const rl = d.rateLimit ? ` · GitHub API ${d.rateLimit.remaining}/${d.rateLimit.limit} left` : '';
  $('#foot').textContent = `Updated ${new Date(d.generatedAt).toLocaleString()}${d.cached ? ' (cached)' : ''}${rl}`;
}

function renderKpis(t) {
  const items = [
    [t.repos, 'Repos tracked'],
    [t.active, `Active (≤ ${state.activeDays ?? 7}d)`],
    [t.stale, 'Stale'],
    [t.commits, 'Commits'],
    [t.prsMerged, 'PRs merged'],
    [t.openPrs, 'Open PRs'],
    [t.contributors, 'Contributors'],
  ];
  $('#kpis').innerHTML = items.map(([v, l]) => `<div class="kpi"><div class="v">${v}</div><div class="l">${esc(l)}</div></div>`).join('');
}

function renderChart(daily) {
  const max = Math.max(1, ...daily.map((x) => x.commits));
  const every = daily.length > 16 ? Math.ceil(daily.length / 10) : 1;
  $('#chart').innerHTML = daily.map((x, i) => {
    const h = Math.round((x.commits / max) * 100);
    const label = i % every === 0 || i === daily.length - 1 ? x.date.slice(5) : '';
    return `<div class="col" title="${x.date}: ${x.commits} commits">
      <div class="cnt">${x.commits || ''}</div>
      <div class="bar ${x.commits ? '' : 'zero'}" style="height:${h}%"></div>
      <div class="lbl">${label}&nbsp;</div></div>`;
  }).join('');
  $('#chart-note').textContent = 'default branches only';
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
      <td><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.name)}</a>${r.private ? '<span class="lock" title="Private">🔒</span>' : ''}
        ${r.language ? `<div class="muted" style="font-size:12px">${esc(r.language)}</div>` : ''}</td>
      <td><span class="pill"><span class="dot ${r.status}"></span>${r.status}</span></td>
      <td class="num">${r.daysSincePush === null ? '—' : r.daysSincePush === 0 ? 'today' : r.daysSincePush + 'd'}</td>
      <td class="num">${r.commits}${r.commitsCapped ? '+' : ''}</td>
      <td class="num">${r.prsMerged}</td>
      <td class="num">${r.openPrs}${r.oldestOpenPrDays > 7 ? ` <span class="warn" title="Oldest open PR">(${r.oldestOpenPrDays}d)</span>` : ''}</td>
      <td class="num">${r.openIssues}</td>
      <td><div class="avatars">${r.contributors.slice(0, 4).map((c) => `<span class="tag">${esc(c.login)} ${c.count}</span>`).join('')}</div></td>
      <td class="msg">${r.lastCommit ? `<a href="${esc(r.lastCommit.url)}" target="_blank" rel="noopener">${esc(r.lastCommit.message)}</a><div style="font-size:12px">${esc(r.lastCommit.author)} · ${ago(r.lastCommit.date)}</div>` : '<span class="muted">No commits in window</span>'}</td>
    </tr>`).join('') : `<tr><td colspan="9" class="empty">No repos match.</td></tr>`;
}

function renderPeople(people) {
  $('#people tbody').innerHTML = people.length ? people.map((p) => `
    <tr>
      <td>${esc(p.login)}</td>
      <td class="num">${p.commits}</td>
      <td class="num">${p.prsOpened}</td>
      <td class="num">${p.prsMerged}</td>
      <td class="num" title="${esc(p.repos.join(', '))}">${p.repos.length}</td>
      <td class="num">${ago(p.lastActive)}</td>
    </tr>`).join('') : `<tr><td colspan="6" class="empty">No activity in this window.</td></tr>`;
}

function renderFeed(items) {
  const icon = { push: '⬆', pr_opened: '⇄', pr_merged: '✔' };
  $('#feed').innerHTML = items.length ? items.slice(0, 100).map((e) => `
    <li>
      <span class="ic" title="${e.type}">${icon[e.type] || '•'}</span>
      <span class="t"><b>${esc(e.who)}</b> <span class="muted">${esc(e.repo)}</span> — <a href="${esc(e.url)}" target="_blank" rel="noopener">${esc(e.text)}</a></span>
      <span class="when">${ago(e.date)}</span>
    </li>`).join('') : '<li class="empty">Nothing yet.</li>';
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
$('#refresh').addEventListener('click', () => load(true));

(async () => {
  try {
    const cfg = await (await fetch('/api/config')).json();
    state.days ??= cfg.days;
    state.activeDays = cfg.activeDays;
    if (cfg.problems?.length) showAlert(cfg.problems.join('\n') + '\n→ Copy .env.example to .env and fill it in, then restart.');
    if (!cfg.owner && cfg.mode === 'org') return;
  } catch { /* server down */ }
  load();
})();
