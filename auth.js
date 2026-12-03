// Accounts: email + password, "Continue with Google", "Continue with GitHub", email verification,
// password reset, linking/unlinking sign-in methods, and rate limits on the sensitive endpoints.
//
// Env:  GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET  → Google sign-in (redirect: <origin>/auth/google/callback)
//       GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET  → GitHub sign-in (see github.js)
//       RESEND_API_KEY / MAIL_FROM               → verification + reset emails (see mailer.js)
//       AUTH_RATE_LIMIT=0                        → turn rate limits off (tests)
//
// Linking rule: a Google/GitHub login is only attached to an existing account by email when that
// account's email is verified. Otherwise someone could sign up with your email first and wait
// for you to "Continue with Google" into their account.

const crypto = require('node:crypto');

module.exports = function createAuth(x) {
  const { db, q, now, hashPassword, checkPassword, newSession, sessionCookie, cookies, userFromReq, originOf, RESERVED, COLORS, teamsFor, github, send, readJson } = x;
  const AVATARS = x.AVATARS || [];
  const isOnline = x.isOnline || (() => false);
  const mail = require('./mailer')();

  // ---------------------------------------------------------------- schema (add-only)
  {
    const have = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
    const add = (c, t) => { if (!have.has(c)) { db.exec(`ALTER TABLE users ADD COLUMN ${c} ${t}`); return true; } return false; };
    if (add('email_verified', 'INTEGER NOT NULL DEFAULT 0')) {
      // Accounts whose email matches the verified email GitHub gave us count as verified already.
      db.exec(`UPDATE users SET email_verified = 1 WHERE github_email != '' AND lower(github_email) = email`);
    }
    add('has_password', 'INTEGER NOT NULL DEFAULT 1');
    add('onboarded', 'INTEGER NOT NULL DEFAULT 1');
    add('google_id', 'TEXT');
    add('google_email', "TEXT DEFAULT ''");
    add('email_pings', 'INTEGER NOT NULL DEFAULT 1');     // email me when someone pings me while I'm away
    add('email_mentions', 'INTEGER NOT NULL DEFAULT 0');  // …or @mentions me
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS users_google_id ON users(google_id) WHERE google_id IS NOT NULL;
      CREATE TABLE IF NOT EXISTS auth_tokens (
        hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        purpose TEXT NOT NULL, email TEXT NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER);
      CREATE INDEX IF NOT EXISTS auth_tokens_user ON auth_tokens(user_id, purpose);
      CREATE TABLE IF NOT EXISTS app_secrets (name TEXT PRIMARY KEY, value TEXT NOT NULL);`);
  }

  const GOOGLE_ID = process.env.GOOGLE_CLIENT_ID || '';
  const GOOGLE_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
  const googleEnabled = !!(GOOGLE_ID && GOOGLE_SECRET);
  const SECURE = process.env.COOKIE_SECURE === '1' ? '; Secure' : '';
  const sessionSet = (userId) => sessionCookie(newSession(userId)) + SECURE;
  const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

  // ---------------------------------------------------------------- rate limits (in memory)
  const LIMITS = process.env.AUTH_RATE_LIMIT !== '0';
  const buckets = new Map();
  /** true if this key is still under `max` hits per `windowMs`; counts the hit. */
  function allow(key, max, windowMs) {
    if (!LIMITS) return true;
    const t = now();
    let b = buckets.get(key);
    if (!b || t > b.reset) { b = { n: 0, reset: t + windowMs }; buckets.set(key, b); }
    b.n++;
    if (buckets.size > 20000) for (const [k, v] of buckets) if (t > v.reset) buckets.delete(k);
    return b.n <= max;
  }
  const clientIp = (req) => String(req.headers['cf-connecting-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket.remoteAddress || '').trim();
  const MIN = 60 * 1000, HOUR = 60 * MIN;
  const tooMany = (res) => send(res, 429, { error: 'Too many attempts. Wait a few minutes and try again.' });

  // ---------------------------------------------------------------- one-time tokens (verify / reset)
  const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
  function issueToken(userId, purpose, email, ttlMs) {
    q('DELETE FROM auth_tokens WHERE user_id = ? AND purpose = ?').run(userId, purpose); // newest link wins
    const raw = crypto.randomBytes(32).toString('base64url');
    q('INSERT INTO auth_tokens (hash, user_id, purpose, email, expires_at) VALUES (?, ?, ?, ?, ?)').run(sha(raw), userId, purpose, email, now() + ttlMs);
    return raw;
  }
  /** Returns the token row if valid (and marks it used), else null. */
  function useToken(raw, purpose) {
    const row = q('SELECT * FROM auth_tokens WHERE hash = ? AND purpose = ?').get(sha(String(raw || '')), purpose);
    if (!row || row.used_at || row.expires_at < now()) return null;
    q('UPDATE auth_tokens SET used_at = ? WHERE hash = ?').run(now(), row.hash);
    return row;
  }
  async function sendVerify(user, origin) {
    const raw = issueToken(user.id, 'verify', user.email, 24 * HOUR);
    return mail.verify(user.email, `${origin}/verify?token=${raw}`);
  }

  // ---------------------------------------------------------------- helpers
  const getUser = (id) => q('SELECT * FROM users WHERE id = ?').get(id);
  function uniqueHandle(base, fallback) {
    let h = String(base || '').toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '').slice(0, 20);
    if (h.length < 2) h = String(fallback).toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20);
    for (let i = 2; RESERVED.has(h) || q('SELECT 1 FROM users WHERE handle = ?').get(h); i++) h = `${h.slice(0, 17)}${i}`;
    return h;
  }
  /** Where to send someone after signing in: an invite link they started from, else the app or onboarding. */
  const safeNext = (s) => (/^\/(join\/[a-z0-9]{3,20}|app)(\?[\w=&%-]*)?$/i.test(String(s || '')) ? String(s) : '');
  function landing(user, next) {
    if (!user.onboarded) return `/signup?onboard=1${next ? `&next=${encodeURIComponent(next)}` : ''}`;
    if (next) return next;
    return teamsFor(user.id).length ? '/app' : '/signup';
  }
  const redirect = (res, to, cookies = []) => { res.writeHead(302, { Location: to, ...(cookies.length ? { 'Set-Cookie': cookies } : {}) }); res.end(); };
  const clearCookie = (name, p = '/auth') => `${name}=; HttpOnly; SameSite=Lax; Path=${p}; Max-Age=0${SECURE}`;

  function accountInfo(u) {
    return {
      email: u.email, emailVerified: !!u.email_verified, hasPassword: !!u.has_password, onboarded: !!u.onboarded,
      handle: u.handle, name: u.name, color: u.color, avatar: u.avatar_url || '', avatars: AVATARS,
      google: { enabled: googleEnabled, linked: !!u.google_id, email: u.google_email || '' },
      github: { enabled: github.oauthEnabled, linked: !!u.github_id, login: u.github_id ? u.github || '' : '' },
      mail: mail.enabled,
      notify: { pings: !!u.email_pings, mentions: !!u.email_mentions },
    };
  }
  /** Sign-in methods left after removing `without`; you can't remove your last one. */
  function methodsLeft(u, without) {
    return [u.has_password ? 'password' : null, u.google_id ? 'google' : null, u.github_id ? 'github' : null].filter((m) => m && m !== without).length;
  }

  // ---------------------------------------------------------------- OAuth (shared)
  function oauthStart(req, res, url, provider, buildUrl) {
    const mode = url.searchParams.get('mode') === 'link' ? 'link' : 'login';
    const state = `${crypto.randomBytes(16).toString('hex')}.${mode}`;
    const next = safeNext(url.searchParams.get('next'));
    redirect(res, buildUrl(state), [
      `oauth_state=${state}; HttpOnly; SameSite=Lax; Path=/auth; Max-Age=600${SECURE}`,
      `oauth_next=${encodeURIComponent(next)}; HttpOnly; SameSite=Lax; Path=/auth; Max-Age=600${SECURE}`,
    ]);
  }

  /**
   * Finish a provider sign-in. `p` = { provider: 'google'|'github', id, email (lowercased, verified by
   * the provider, or null), name, avatar, login? }.
   */
  function oauthFinish(req, res, state, p) {
    const done = [clearCookie('oauth_state'), clearCookie('oauth_next')];
    const next = safeNext(decodeURIComponent(cookies(req).oauth_next || ''));
    const col = p.provider === 'google' ? 'google_id' : 'github_id';
    const id = p.provider === 'google' ? String(p.id) : Number(p.id);
    const saveLink = (userId) => {
      if (p.provider === 'google') q('UPDATE users SET google_id = ?, google_email = ? WHERE id = ?').run(id, p.email || '', userId);
      else q('UPDATE users SET github = ?, github_id = ?, github_email = ? WHERE id = ?').run(p.login, id, p.email || '', userId);
      if (p.avatar) q(`UPDATE users SET avatar_url = ? WHERE id = ? AND avatar_url = ''`).run(p.avatar, userId);
    };
    const me = userFromReq(req);

    // Linking from settings while signed in.
    if (state.endsWith('.link')) {
      if (!me) return redirect(res, '/login', done);
      const owner = q(`SELECT id FROM users WHERE ${col} = ?`).get(id);
      if (owner && owner.id !== me.id) return redirect(res, `/app?auth=taken&p=${p.provider}`, done);
      saveLink(me.id);
      if (p.email && p.email === me.email) q('UPDATE users SET email_verified = 1 WHERE id = ?').run(me.id);
      return redirect(res, `/app?auth=linked&p=${p.provider}`, done);
    }

    // 1. Already linked → sign in.
    let u = q(`SELECT * FROM users WHERE ${col} = ?`).get(id);
    if (u) {
      if (p.provider === 'github') saveLink(u.id); // keep login/email fresh
      return redirect(res, landing(getUser(u.id), next), [...done, sessionSet(u.id)]);
    }
    if (!p.email) return redirect(res, `/login?auth=noemail&p=${p.provider}`, done);

    // 2. An account already uses this email.
    u = q('SELECT * FROM users WHERE email = ?').get(p.email);
    if (u) {
      if (!u.email_verified) {
        // Can't prove that account belongs to the same person. They sign in with the password
        // (or reset it, which proves the email) and then link from settings.
        return redirect(res, `/login?auth=exists&p=${p.provider}&email=${encodeURIComponent(p.email)}`, done);
      }
      saveLink(u.id);
      return redirect(res, landing(getUser(u.id), next), [...done, sessionSet(u.id)]);
    }

    // 3. New person → create the account; they pick a handle on the onboarding step.
    if (!allow(`signup:${clientIp(req)}`, 20, HOUR)) return redirect(res, '/login?auth=slow', done);
    const handle = uniqueHandle(p.login || p.email.split('@')[0], `${p.provider}_${String(p.id).slice(-8)}`);
    const { salt, hash } = hashPassword(crypto.randomBytes(24).toString('hex'));
    const r = q(`INSERT INTO users (email, handle, name, pass_hash, salt, color, created_at, email_verified, has_password, onboarded)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, 0)`)
      .run(p.email, handle, (p.name || handle).slice(0, 40), hash, salt, COLORS[Math.floor(Math.random() * COLORS.length)], now());
    const newId = Number(r.lastInsertRowid);
    saveLink(newId);
    return redirect(res, landing(getUser(newId), next), [...done, sessionSet(newId)]);
  }
  function checkState(req, url) {
    const state = url.searchParams.get('state') || '';
    return state && cookies(req).oauth_state === state ? state : null;
  }

  // ---------------------------------------------------------------- Google
  const GOOGLE_CB = (req) => `${originOf(req)}/auth/google/callback`;
  async function googleCallback(req, res, url) {
    const state = checkState(req, url);
    if (!googleEnabled || !state || url.searchParams.get('error')) return redirect(res, '/login?auth=failed&p=google', [clearCookie('oauth_state')]);
    try {
      const tok = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code: String(url.searchParams.get('code') || ''), client_id: GOOGLE_ID, client_secret: GOOGLE_SECRET, redirect_uri: GOOGLE_CB(req), grant_type: 'authorization_code' }),
        signal: AbortSignal.timeout(8000),
      }).then((r) => r.json());
      if (!tok.access_token) throw new Error(tok.error_description || tok.error || 'no token');
      const g = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${tok.access_token}` }, signal: AbortSignal.timeout(8000) }).then((r) => r.json());
      if (!g.sub) throw new Error('no profile');
      return oauthFinish(req, res, state, {
        provider: 'google', id: g.sub, email: g.email && g.email_verified ? String(g.email).toLowerCase() : null,
        name: g.name || g.given_name || '', avatar: g.picture || '',
      });
    } catch (e) {
      console.error('google sign-in failed:', e.message);
      return redirect(res, '/login?auth=failed&p=google', [clearCookie('oauth_state')]);
    }
  }

  // ---------------------------------------------------------------- GitHub (OAuth calls live in github.js)
  async function githubCallback(req, res, url) {
    const state = checkState(req, url);
    if (!github.oauthEnabled || !state) return redirect(res, '/login?auth=failed&p=github', [clearCookie('oauth_state')]);
    try {
      const g = await github.exchange(String(url.searchParams.get('code') || ''), originOf(req));
      return oauthFinish(req, res, state, { provider: 'github', id: g.id, email: g.email, name: g.name, avatar: g.avatar, login: g.login });
    } catch (e) {
      console.error('github sign-in failed:', e.message);
      return redirect(res, '/login?auth=failed&p=github', [clearCookie('oauth_state')]);
    }
  }

  // ---------------------------------------------------------------- email notifications (pings, @mentions)
  // Sent only when the person has no Hack Yap tab open, after a short delay, and only if the
  // notification is still unread by then. Confirmed emails only; throttled; one-click unsubscribe.
  const SECRET = (() => {
    const row = q(`SELECT value FROM app_secrets WHERE name = 'mail'`).get();
    if (row) return row.value;
    const v = crypto.randomBytes(32).toString('hex');
    q(`INSERT INTO app_secrets (name, value) VALUES ('mail', ?)`).run(v);
    return v;
  })();
  const unsubKey = (uid) => crypto.createHmac('sha256', SECRET).update(`unsub:${uid}`).digest('base64url').slice(0, 32);
  let lastOrigin = '';
  const publicUrl = () => (process.env.PUBLIC_URL || lastOrigin || '').replace(/\/$/, '');
  const DELAY = Number(process.env.NOTIFY_EMAIL_DELAY_MS ?? 60000);
  const PREF = { ping: 'email_pings', mention: 'email_mentions' };

  /** Called by server.js for every notification. `n` = notifShape(), `link` = in-app path. */
  function onNotify(userId, kind, n, { link }) {
    if (!mail.enabled || !PREF[kind] || !publicUrl()) return;
    if (isOnline(userId)) return;
    const t = setTimeout(() => emailNotif(userId, kind, n, link).catch((e) => console.error('notify mail failed', e.message)), DELAY);
    t.unref?.();
  }
  async function emailNotif(userId, kind, n, link) {
    const u = getUser(userId);
    if (!u || !u[PREF[kind]] || !u.email_verified || isOnline(userId)) return false;
    const still = q('SELECT read_at FROM notifications WHERE id = ?').get(n.id);
    if (!still || still.read_at) return false;        // seen in the app already, or deleted
    const actor = n.actor?.id || 0;
    if (!allow(`mail-pair:${userId}:${actor}`, 1, 10 * MIN) || !allow(`mail-user:${userId}`, 10, HOUR)) return false;
    const base = publicUrl();
    const who = n.actor?.name || 'Someone';
    const where = n.channelName ? ` in #${n.channelName}` : n.dm ? ' in a DM' : '';
    const note = String(n.body || '').trim();
    const mailBody = kind === 'ping'
      ? { subject: `${who} pinged you on Hack Yap`, heading: `${who} pinged you 👋`, text: note ? `“${note}”` : 'They want your attention. Jump in when you can.' }
      : { subject: `${who} mentioned you${where}`, heading: `${who} mentioned you${where}`, text: note ? `“${note.length > 240 ? note.slice(0, 240) + '…' : note}”` : 'Open Hack Yap to see the message.' };
    return mail.notify(u.email, { ...mailBody, url: base + link, unsub: `${base}/email/unsubscribe?u=${u.id}&k=${unsubKey(u.id)}&t=${kind}` });
  }

  // ---------------------------------------------------------------- routes
  /** Handles auth pages + API. Returns true if it answered the request. */
  async function route(req, res, url) {
    const p = url.pathname, m = req.method;
    if (!lastOrigin && /^https:/.test(originOf(req))) lastOrigin = originOf(req);

    if (p === '/email/unsubscribe' && (m === 'GET' || m === 'POST')) {
      const uid = Number(url.searchParams.get('u'));
      const given = Buffer.from(String(url.searchParams.get('k') || '')), want = Buffer.from(unsubKey(uid || 0));
      const good = !!uid && given.length === want.length && crypto.timingSafeEqual(given, want) && !!getUser(uid);
      const which = url.searchParams.get('t') === 'mention' ? 'email_mentions' : 'email_pings';
      if (good) q(`UPDATE users SET ${which} = 0 WHERE id = ?`).run(uid);
      if (m === 'POST') return send(res, good ? 200 : 400, good ? { ok: true } : { error: 'Bad link.' }), true;
      res.writeHead(good ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Hack Yap</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#000;color:#e8e8ee;font-family:-apple-system,Segoe UI,Inter,sans-serif;text-align:center;padding:24px">
<div><h1 style="font-size:22px">${good ? 'Done. No more of those emails.' : 'That link doesn’t look right.'}</h1>
<p style="color:#a1a1aa">${good ? `You won’t get emails for ${which === 'email_pings' ? 'pings' : '@mentions'}. Turn them back on any time in Sign-in &amp; security.` : 'Change email settings in Sign-in &amp; security instead.'}</p>
<p><a href="/app" style="color:#7ce4ff">Open Hack Yap</a></p></div>`);
      return true;
    }

    if (p === '/auth/google' && m === 'GET') {
      if (!googleEnabled) return redirect(res, '/login?auth=off&p=google'), true;
      oauthStart(req, res, url, 'google', (state) => {
        const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
        u.search = new URLSearchParams({ client_id: GOOGLE_ID, redirect_uri: GOOGLE_CB(req), response_type: 'code', scope: 'openid email profile', state, prompt: 'select_account' });
        return u.toString();
      });
      return true;
    }
    if (p === '/auth/google/callback' && m === 'GET') return await googleCallback(req, res, url), true;
    if (p === '/auth/github' && m === 'GET') {
      if (!github.oauthEnabled) return redirect(res, '/login?auth=off&p=github'), true;
      oauthStart(req, res, url, 'github', (state) => github.authorizeUrl(originOf(req), 'x', state).url);
      return true;
    }
    if (p === '/auth/github/callback' && m === 'GET') return await githubCallback(req, res, url), true;

    if (p === '/verify' && m === 'GET') {
      const row = useToken(url.searchParams.get('token'), 'verify');
      const u = row && getUser(row.user_id);
      if (!u || u.email !== row.email) return redirect(res, '/login?auth=badlink'), true;
      q('UPDATE users SET email_verified = 1 WHERE id = ?').run(u.id);
      return redirect(res, userFromReq(req) ? '/app?auth=verified' : '/login?auth=verified'), true;
    }

    if (p === '/api/config' && m === 'GET') return send(res, 200, { github: github.oauthEnabled, google: googleEnabled, mail: mail.enabled }), true;

    if (p === '/api/signup' && m === 'POST') {
      if (!allow(`signup:${clientIp(req)}`, 20, HOUR)) return tooMany(res), true;
      const b = await readJson(req);
      const email = String(b.email || '').trim().toLowerCase();
      const name = String(b.name || '').trim().slice(0, 40);
      const handle = String(b.handle || '').trim().toLowerCase();
      const pw = String(b.password || '');
      if (!EMAIL_RE.test(email) || email.length > 200) return send(res, 400, { error: 'Enter a valid email.' }), true;
      if (!/^[a-z0-9_]{2,20}$/.test(handle)) return send(res, 400, { error: 'Handle: 2–20 letters, numbers or _.' }), true;
      if (RESERVED.has(handle)) return send(res, 409, { error: `@${handle} is reserved.` }), true;
      if (!name) return send(res, 400, { error: 'Add your name.' }), true;
      if (pw.length < 8) return send(res, 400, { error: 'Password needs at least 8 characters.' }), true;
      if (pw.length > 200) return send(res, 400, { error: 'That password is too long.' }), true;
      if (q('SELECT 1 FROM users WHERE email = ?').get(email)) return send(res, 409, { error: 'That email already has an account. Sign in, or reset your password.' }), true;
      if (q('SELECT 1 FROM users WHERE handle = ?').get(handle)) return send(res, 409, { error: `@${handle} is taken.` }), true;
      const { salt, hash } = hashPassword(pw);
      const color = COLORS.includes(b.color) ? b.color : COLORS[0];
      const preset = AVATARS.includes(b.avatarPreset) ? `/avatars/${b.avatarPreset}.svg` : '';
      const r = q('INSERT INTO users (email, handle, name, pass_hash, salt, color, avatar_url, created_at, email_verified, has_password, onboarded) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 1)')
        .run(email, handle, name, hash, salt, color, preset, now());
      const id = Number(r.lastInsertRowid);
      sendVerify(getUser(id), originOf(req));
      return send(res, 200, { ok: true, verifySent: true }, { 'Set-Cookie': sessionSet(id) }), true;
    }

    if (p === '/api/login' && m === 'POST') {
      const b = await readJson(req);
      const who = String(b.email || '').trim().toLowerCase();
      const ip = clientIp(req);
      if (!allow(`login-ip:${ip}`, 30, 15 * MIN) || !allow(`login-id:${who}`, 10, 15 * MIN)) return tooMany(res), true;
      const u = q('SELECT * FROM users WHERE email = ? OR handle = ?').get(who, who);
      const pw = String(b.password || '');
      if (!u || pw.length > 200 || !u.has_password || !checkPassword(pw, u.salt, u.pass_hash)) {
        if (u && !u.has_password) {
          const via = [u.google_id ? 'Google' : null, u.github_id ? 'GitHub' : null].filter(Boolean).join(' or ');
          return send(res, 401, { error: `This account signs in with ${via || 'a linked account'}. Use that button, or reset your password to add one.` }), true;
        }
        return send(res, 401, { error: 'Wrong email or password.' }), true;
      }
      return send(res, 200, { ok: true }, { 'Set-Cookie': sessionSet(u.id) }), true;
    }

    if (p === '/api/auth/forgot' && m === 'POST') {
      const b = await readJson(req);
      const email = String(b.email || '').trim().toLowerCase();
      if (!allow(`forgot-ip:${clientIp(req)}`, 10, HOUR) || !allow(`forgot:${email}`, 3, HOUR)) return tooMany(res), true;
      const u = EMAIL_RE.test(email) && q('SELECT * FROM users WHERE email = ? OR handle = ?').get(email, email);
      if (u) {
        const raw = issueToken(u.id, 'reset', u.email, HOUR);
        mail.reset(u.email, `${originOf(req)}/reset?token=${raw}`);
      }
      // Same answer either way, so this can't be used to find out who has an account.
      return send(res, 200, { ok: true }), true;
    }

    if (p === '/api/auth/reset' && m === 'POST') {
      if (!allow(`reset-ip:${clientIp(req)}`, 20, HOUR)) return tooMany(res), true;
      const b = await readJson(req);
      const pw = String(b.password || '');
      if (pw.length < 8) return send(res, 400, { error: 'Password needs at least 8 characters.' }), true;
      if (pw.length > 200) return send(res, 400, { error: 'That password is too long.' }), true;
      const row = useToken(b.token, 'reset');
      const u = row && getUser(row.user_id);
      if (!u || u.email !== row.email) return send(res, 400, { error: 'This reset link has expired or was already used. Ask for a new one.' }), true;
      const { salt, hash } = hashPassword(pw);
      // The reset link proved they own the email. Sign every other device out.
      q('UPDATE users SET pass_hash = ?, salt = ?, has_password = 1, email_verified = 1 WHERE id = ?').run(hash, salt, u.id);
      q('DELETE FROM sessions WHERE user_id = ?').run(u.id);
      return send(res, 200, { ok: true }, { 'Set-Cookie': sessionSet(u.id) }), true;
    }

    // ---- signed-in only below
    if (!p.startsWith('/api/auth/')) return false;
    const me = userFromReq(req);
    if (!me) return send(res, 401, { error: 'Sign in first.' }), true;
    const u = getUser(me.id);

    if (p === '/api/auth/account' && m === 'GET') return send(res, 200, accountInfo(u)), true;

    if (p === '/api/auth/verify/resend' && m === 'POST') {
      if (u.email_verified) return send(res, 200, { ok: true, already: true }), true;
      if (!allow(`verify:${u.id}`, 3, HOUR)) return tooMany(res), true;
      const sent = await sendVerify(u, originOf(req));
      return send(res, sent ? 200 : 502, sent ? { ok: true } : { error: 'Couldn’t send the email. Try again in a bit.' }), true;
    }

    if (p === '/api/auth/onboard' && m === 'POST') {
      if (u.onboarded) return send(res, 200, { ok: true }), true;
      const b = await readJson(req);
      const name = String(b.name || '').trim().slice(0, 40);
      const handle = String(b.handle || '').trim().toLowerCase();
      if (!name) return send(res, 400, { error: 'Add your name.' }), true;
      if (!/^[a-z0-9_]{2,20}$/.test(handle)) return send(res, 400, { error: 'Handle: 2–20 letters, numbers or _.' }), true;
      if (RESERVED.has(handle)) return send(res, 409, { error: `@${handle} is reserved.` }), true;
      if (q('SELECT 1 FROM users WHERE handle = ? AND id != ?').get(handle, u.id)) return send(res, 409, { error: `@${handle} is taken.` }), true;
      const color = COLORS.includes(b.color) ? b.color : u.color;
      // keep the Google/GitHub photo, or switch to one of the built-in characters
      const avatar = AVATARS.includes(b.avatarPreset) ? `/avatars/${b.avatarPreset}.svg` : u.avatar_url || '';
      q('UPDATE users SET name = ?, handle = ?, color = ?, avatar_url = ?, onboarded = 1 WHERE id = ?').run(name, handle, color, avatar, u.id);
      return send(res, 200, { ok: true }), true;
    }

    if (p === '/api/auth/password' && m === 'POST') {
      if (!allow(`pw:${u.id}`, 10, 15 * MIN)) return tooMany(res), true;
      const b = await readJson(req);
      const next = String(b.password || '');
      if (u.has_password && !checkPassword(String(b.current || '').slice(0, 200), u.salt, u.pass_hash)) return send(res, 400, { error: 'Your current password is wrong.' }), true;
      if (next.length < 8) return send(res, 400, { error: 'New password needs at least 8 characters.' }), true;
      if (next.length > 200) return send(res, 400, { error: 'That password is too long.' }), true;
      const { salt, hash } = hashPassword(next);
      q('UPDATE users SET pass_hash = ?, salt = ?, has_password = 1 WHERE id = ?').run(hash, salt, u.id);
      // Keep this device signed in, sign out the rest.
      const keep = cookies(req).freq_session;
      q('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(u.id, keep);
      return send(res, 200, { ok: true }), true;
    }

    if (p === '/api/auth/unlink' && m === 'POST') {
      const b = await readJson(req);
      const which = b.provider === 'google' ? 'google' : b.provider === 'github' ? 'github' : null;
      if (!which) return send(res, 400, { error: 'Unknown provider.' }), true;
      if (methodsLeft(u, which) < 1) return send(res, 400, { error: 'Set a password first, so you can still sign in after unlinking.' }), true;
      if (which === 'google') q(`UPDATE users SET google_id = NULL, google_email = '' WHERE id = ?`).run(u.id);
      else q('UPDATE users SET github_id = NULL WHERE id = ?').run(u.id); // keep the public github handle on the profile
      return send(res, 200, { ok: true, account: accountInfo(getUser(u.id)) }), true;
    }

    if (p === '/api/auth/prefs' && m === 'POST') {
      const b = await readJson(req);
      if ('emailPings' in b) q('UPDATE users SET email_pings = ? WHERE id = ?').run(b.emailPings ? 1 : 0, u.id);
      if ('emailMentions' in b) q('UPDATE users SET email_mentions = ? WHERE id = ?').run(b.emailMentions ? 1 : 0, u.id);
      return send(res, 200, { ok: true, account: accountInfo(getUser(u.id)) }), true;
    }

    if (p === '/api/auth/signout-others' && m === 'POST') {
      q('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(u.id, cookies(req).freq_session);
      return send(res, 200, { ok: true }), true;
    }

    return false;
  }

  /** Account deletion (server.js): sever every way back in and stop all email. */
  function forget(userId) {
    q(`UPDATE users SET google_id = NULL, google_email = '', github_id = NULL, github_email = '', email_verified = 0, has_password = 0,
      email_pings = 0, email_mentions = 0 WHERE id = ?`).run(userId);
    q('DELETE FROM auth_tokens WHERE user_id = ?').run(userId);
  }

  return { forget, route, onNotify, emailNotif, googleEnabled, mailEnabled: mail.enabled, secureSuffix: SECURE };
};
