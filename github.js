// GitHub integration: public profile/repo lookups (cached), repo unfurls, and optional OAuth
// ("Sign in with GitHub" / link account). OAuth turns on when GITHUB_CLIENT_ID and
// GITHUB_CLIENT_SECRET are set. GITHUB_TOKEN (optional) raises the API rate limit.

const crypto = require('node:crypto');

module.exports = function createGitHub({ now }) {
  const CLIENT_ID = process.env.GITHUB_CLIENT_ID || '';
  const CLIENT_SECRET = process.env.GITHUB_CLIENT_SECRET || '';
  const TOKEN = process.env.GITHUB_TOKEN || '';
  const oauthEnabled = !!(CLIENT_ID && CLIENT_SECRET);
  const cache = new Map();

  async function gh(path, { ttl = 30 * 60 * 1000, token } = {}) {
    const key = (token ? 'u:' : '') + path;
    const hit = cache.get(key);
    if (hit && now() - hit.at < ttl) return hit.data;
    const r = await fetch(`https://api.github.com${path}`, {
      headers: { 'User-Agent': 'Frequency-chat', Accept: 'application/vnd.github+json', ...(token || TOKEN ? { Authorization: `Bearer ${token || TOKEN}` } : {}) },
      signal: AbortSignal.timeout(7000),
    });
    if (r.status === 404) { cache.set(key, { at: now(), data: null }); return null; }
    if (!r.ok) {
      if (hit) return hit.data; // serve stale on rate limits
      throw new Error(r.status === 403 ? 'GitHub rate limit hit, try again in a bit.' : `GitHub said ${r.status}.`);
    }
    const data = await r.json();
    if (cache.size > 2000) cache.clear();
    cache.set(key, { at: now(), data });
    return data;
  }

  const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
  const REPO = /^[A-Za-z0-9_.-]{1,100}$/;

  const shapeRepo = (r) => r && ({
    full_name: r.full_name, name: r.name, owner: r.owner?.login, owner_avatar: r.owner?.avatar_url, url: r.html_url,
    description: r.description || '', language: r.language || '', stars: r.stargazers_count || 0, forks: r.forks_count || 0,
    issues: r.open_issues_count || 0, updated: r.pushed_at || r.updated_at, topics: (r.topics || []).slice(0, 5), fork: !!r.fork, homepage: r.homepage || '',
  });

  async function user(login) {
    if (!LOGIN.test(login || '')) return null;
    const u = await gh(`/users/${login}`, { ttl: 6 * 3600 * 1000 });
    return u && { login: u.login, id: u.id, avatar: u.avatar_url, name: u.name || '', bio: u.bio || '', followers: u.followers, public_repos: u.public_repos, url: u.html_url, blog: u.blog || '', company: u.company || '' };
  }
  async function repos(login) {
    if (!LOGIN.test(login || '')) return [];
    const list = (await gh(`/users/${login}/repos?per_page=100&sort=pushed`, { ttl: 30 * 60 * 1000 })) || [];
    return list.filter((r) => !r.fork || r.stargazers_count > 0).map(shapeRepo);
  }
  async function repo(owner, name) {
    if (!LOGIN.test(owner || '') || !REPO.test(name || '')) return null;
    return shapeRepo(await gh(`/repos/${owner}/${name}`, { ttl: 30 * 60 * 1000 }));
  }

  // ---------------- OAuth (web flow)
  function authorizeUrl(origin, mode, givenState) {
    const state = givenState || crypto.randomBytes(16).toString('hex') + '.' + mode;
    const u = new URL('https://github.com/login/oauth/authorize');
    u.search = new URLSearchParams({ client_id: CLIENT_ID, redirect_uri: `${origin}/auth/github/callback`, scope: 'read:user user:email', state, allow_signup: 'true' });
    return { url: u.toString(), state };
  }
  async function exchange(code, origin) {
    const r = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, code, redirect_uri: `${origin}/auth/github/callback` }),
      signal: AbortSignal.timeout(8000),
    });
    const j = await r.json();
    if (!j.access_token) throw new Error(j.error_description || 'GitHub sign-in failed.');
    const profile = await gh('/user', { token: j.access_token, ttl: 0 });
    const emails = (await gh('/user/emails', { token: j.access_token, ttl: 0 }).catch(() => [])) || [];
    const primary = emails.find((e) => e.primary && e.verified) || emails.find((e) => e.verified);
    return { id: profile.id, login: profile.login, name: profile.name || profile.login, avatar: profile.avatar_url, email: primary?.email?.toLowerCase() || null };
  }

  return { oauthEnabled, user, repos, repo, authorizeUrl, exchange, LOGIN };
};
