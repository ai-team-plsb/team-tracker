// Thin GitHub REST client using built-in fetch (Node 18+).
const API = 'https://api.github.com';

let rateLimit = null;
export const getRateLimit = () => rateLimit;

export class GitHubError extends Error {
  constructor(status, path, body) {
    super(`GitHub ${status} on ${path}: ${body}`);
    this.status = status;
  }
}

export async function gh(path, { token, params = {} } = {}) {
  const url = new URL(API + path);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'team-tracker',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(url, { headers });

  const remaining = res.headers.get('x-ratelimit-remaining');
  if (remaining !== null) {
    rateLimit = {
      remaining: Number(remaining),
      limit: Number(res.headers.get('x-ratelimit-limit')),
      resetAt: new Date(Number(res.headers.get('x-ratelimit-reset')) * 1000).toISOString(),
    };
  }

  // 409 = empty repository (no commits yet). Treat as empty list.
  if (res.status === 409) return { data: [], headers: res.headers };
  if (!res.ok) {
    const text = await res.text();
    let msg = text.slice(0, 300);
    try { msg = JSON.parse(text).message || msg; } catch { /* keep raw */ }
    throw new GitHubError(res.status, path, msg);
  }
  const data = res.status === 204 ? null : await res.json();
  return { data, headers: res.headers };
}

// Follows Link: rel="next" pagination up to `max` items.
export async function ghAll(path, { token, params = {} } = {}, { max = 1000 } = {}) {
  const out = [];
  let page = 1;
  while (out.length < max) {
    const { data, headers } = await gh(path, { token, params: { ...params, per_page: 100, page } });
    if (!Array.isArray(data)) return data;
    out.push(...data);
    const link = headers.get('link') || '';
    if (data.length < 100 || !link.includes('rel="next"')) break;
    page++;
  }
  return out.slice(0, max);
}

// Run async fn over items with a concurrency cap.
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}
