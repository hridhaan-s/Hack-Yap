// Unit tests for auth.js: runs the module in-process on an in-memory database with Google/GitHub
// responses faked, and captures the emails it would send.   node test/auth.js
process.env.GOOGLE_CLIENT_ID = 'gid'; process.env.GOOGLE_CLIENT_SECRET = 'gsecret';
process.env.GITHUB_CLIENT_ID = 'hid'; process.env.GITHUB_CLIENT_SECRET = 'hsecret';
process.env.RESEND_API_KEY = 'test-key'; // "sent" through the faked Resend API below
process.env.PUBLIC_URL = 'https://hackyap.test';
process.env.NOTIFY_EMAIL_DELAY_MS = '0';
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { Readable } = require('node:stream');

let failed = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) failed++; };

// ---- capture "sent" emails
const mails = [], mailJson = [];
const realLog = console.log;
console.error = () => {};
const lastLink = (kind) => { const m = [...mails].reverse().find((x) => x.includes(`/${kind}?token=`)); return m && m.match(new RegExp(`/${kind}\\?token=([\\w-]+)`))[1]; };

// ---- minimal stand-ins for server.js helpers
const db = new DatabaseSync(':memory:');
db.exec(`PRAGMA foreign_keys = ON;
CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, handle TEXT UNIQUE NOT NULL, name TEXT NOT NULL, pass_hash TEXT NOT NULL, salt TEXT NOT NULL,
  color TEXT NOT NULL, status TEXT DEFAULT '', created_at INTEGER NOT NULL, github TEXT DEFAULT '', github_id INTEGER, github_email TEXT DEFAULT '', avatar_url TEXT DEFAULT '');
CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL);
CREATE TABLE notifications (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, kind TEXT NOT NULL, actor_id INTEGER, channel_id INTEGER, message_id INTEGER,
  body TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, read_at INTEGER);`);
const online = new Set();
const q = (sql) => db.prepare(sql);
const now = () => Date.now();
const hashPassword = (pw, salt = crypto.randomBytes(16).toString('hex')) => ({ salt, hash: crypto.scryptSync(pw, salt, 64).toString('hex') });
const checkPassword = (pw, salt, hash) => crypto.timingSafeEqual(crypto.scryptSync(pw, salt, 64), Buffer.from(hash, 'hex'));
const newSession = (uid) => { const t = crypto.randomBytes(16).toString('hex'); q('INSERT INTO sessions VALUES (?, ?, ?)').run(t, uid, now()); return t; };
const sessionCookie = (t, maxAge = 2592000) => `freq_session=${t}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(';').map((p) => p.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
const userFromReq = (req) => { const t = cookies(req).freq_session; return t ? q('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?').get(t) || null : null; };
const send = (res, status, body, headers = {}) => { res.status = status; res.body = body; Object.assign(res.headers, headers); };
const readJson = (req) => Promise.resolve(req.json || {});

// pre-existing user (before auth.js migrations), unverified
const pre = hashPassword('oldpassword1');
q('INSERT INTO users (email, handle, name, pass_hash, salt, color, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('squat@x.io', 'squatter', 'Squat', pre.hash, pre.salt, '#0A84FF', now());
// pre-existing user whose email GitHub already verified → migration marks verified
q(`INSERT INTO users (email, handle, name, pass_hash, salt, color, created_at, github, github_id, github_email) VALUES (?, ?, ?, ?, ?, ?, ?, 'oldgh', 555, 'old@x.io')`).run('old@x.io', 'oldgh', 'Old', pre.hash, pre.salt, '#0A84FF', now());

// ---- fake Google + GitHub
let googleUser = null, githubUser = null;
global.fetch = async function (url) {
  const u = String(url);
  const j = (o) => ({ ok: true, status: 200, json: async () => o, text: async () => JSON.stringify(o) });
  if (u.startsWith('https://api.resend.com/emails')) {
    const b = JSON.parse(arguments[1].body); mailJson.push(b);
    mails.push(`[mail] to=${b.to[0]} subject="${b.subject}"\n${b.text}`);
    return j({ id: 'm' + mails.length });
  }
  if (u.startsWith('https://oauth2.googleapis.com/token')) return j({ access_token: 'g-at' });
  if (u.startsWith('https://openidconnect.googleapis.com/v1/userinfo')) return j(googleUser);
  if (u.startsWith('https://github.com/login/oauth/access_token')) return j({ access_token: 'h-at' });
  if (u.startsWith('https://api.github.com/user/emails')) return j(githubUser.email ? [{ email: githubUser.email, primary: true, verified: true }] : []);
  if (u.startsWith('https://api.github.com/user')) return j({ id: githubUser.id, login: githubUser.login, name: githubUser.name, avatar_url: '' });
  throw new Error('unexpected fetch ' + u);
};
const github = require('../github')({ now });
const auth = require('../auth')({ db, q, now, hashPassword, checkPassword, newSession, sessionCookie, cookies, userFromReq,
  originOf: () => 'https://hackyap.test', RESERVED: new Set(['admin', 'app']), COLORS: ['#0A84FF'], AVATARS: ['wizard', 'crown'], teamsFor: () => [], github, send, readJson,
  isOnline: (id) => online.has(id) });

// ---- request helper
async function call(method, path, { body, cookie = '', ip = '1.1.1.1' } = {}) {
  const req = Object.assign(Readable.from([]), { method, url: path, headers: { cookie, 'x-forwarded-for': ip }, json: body, socket: {} });
  const res = { status: 0, body: null, headers: {}, writeHead(s, h) { this.status = s; Object.assign(this.headers, h); }, end() {} };
  const handled = await auth.route(req, res, new URL(path, 'http://x'));
  const set = [].concat(res.headers['Set-Cookie'] || []);
  const sess = set.map((c) => c.split(';')[0]).find((c) => c.startsWith('freq_session=') && c !== 'freq_session=');
  return { handled, status: res.status, body: res.body, location: res.headers.Location, set, cookie: sess || '' };
}
/** Full OAuth round trip: start → (provider) → callback with the state cookie. */
async function oauth(provider, { mode = '', next = '', cookie = '' } = {}) {
  const qs = new URLSearchParams({ ...(mode ? { mode } : {}), ...(next ? { next } : {}) });
  const start = await call('GET', `/auth/${provider}?${qs}`, { cookie });
  const state = new URL(start.location).searchParams.get('state');
  const jar = start.set.map((c) => c.split(';')[0]).join('; ');
  return call('GET', `/auth/${provider}/callback?code=abc&state=${state}`, { cookie: [jar, cookie].filter(Boolean).join('; ') });
}
const user = (where, v) => q(`SELECT * FROM users WHERE ${where} = ?`).get(v);

(async () => {
  ok(user('email', 'old@x.io').email_verified === 1, 'migration: GitHub-verified email counts as verified');
  ok(user('email', 'squat@x.io').email_verified === 0, 'migration: other existing users start unverified');

  // ---- email signup + verification
  const s = await call('POST', '/api/signup', { body: { email: 'Ada@X.io', password: 'hunter2hunter2', name: 'Ada', handle: 'ada' } });
  ok(s.status === 200 && s.cookie, 'signup returns a session');
  ok(user('handle', 'ada').email_verified === 0, 'new email account starts unverified');
  const vtok = lastLink('verify');
  ok(!!vtok && mails.at(-1).includes('to=ada@x.io'), 'verification email sent');
  const v = await call('GET', `/verify?token=${vtok}`, { cookie: s.cookie });
  ok(v.location === '/app?auth=verified' && user('handle', 'ada').email_verified === 1, 'verify link confirms the email');
  ok((await call('GET', `/verify?token=${vtok}`)).location === '/login?auth=badlink', 'verify link is single-use');
  ok((await call('POST', '/api/signup', { body: { email: 'ada@x.io', password: 'hunter2hunter2', name: 'A', handle: 'ada2' } })).status === 409, 'duplicate email rejected');

  // ---- login + rate limit
  ok((await call('POST', '/api/login', { body: { email: 'ada', password: 'hunter2hunter2' } })).status === 200, 'login by handle');
  ok((await call('POST', '/api/login', { body: { email: 'ada@x.io', password: 'nope' } })).status === 401, 'wrong password rejected');
  let last;
  for (let i = 0; i < 12; i++) last = await call('POST', '/api/login', { body: { email: 'victim@x.io', password: 'guess' + i }, ip: '9.9.9.9' });
  ok(last.status === 429, 'login attempts per account are rate limited');

  // ---- forgot / reset
  const f = await call('POST', '/api/auth/forgot', { body: { email: 'nobody@x.io' } });
  ok(f.status === 200, 'forgot answers the same for unknown emails');
  const before = mails.length;
  await call('POST', '/api/auth/forgot', { body: { email: 'squat@x.io' } });
  const rtok = lastLink('reset');
  ok(mails.length === before + 1 && !!rtok, 'reset email sent for a real account');
  const other = await call('POST', '/api/login', { body: { email: 'squat@x.io', password: 'oldpassword1' } });
  ok((await call('POST', '/api/auth/reset', { body: { token: rtok, password: 'short' } })).status === 400, 'reset rejects short passwords (token still usable)');
  const r = await call('POST', '/api/auth/reset', { body: { token: rtok, password: 'brandnewpass1' } });
  ok(r.status === 200 && r.cookie, 'reset sets the new password and signs in');
  ok(!userFromReq({ headers: { cookie: other.cookie } }), 'reset signs out other sessions');
  ok(user('email', 'squat@x.io').email_verified === 1, 'reset proves the email → verified');
  ok((await call('POST', '/api/auth/reset', { body: { token: rtok, password: 'another1pass' } })).status === 400, 'reset link is single-use');

  // ---- Google: new user → onboarding
  googleUser = { sub: 'g-1', email: 'Grace@Gmail.com', email_verified: true, name: 'Grace H', picture: 'https://pic' };
  let g = await oauth('google', { next: '/join/abc1234' });
  ok(g.cookie && g.location.startsWith('/signup?onboard=1&next=%2Fjoin%2Fabc1234'), 'Google new user → signed in, sent to onboarding with invite kept');
  const grace = user('google_id', 'g-1');
  ok(grace && grace.email === 'grace@gmail.com' && grace.email_verified === 1 && grace.has_password === 0 && grace.onboarded === 0, 'Google account created verified, no password, needs onboarding');
  const acct = await call('GET', '/api/auth/account', { cookie: g.cookie });
  ok(acct.body.google.linked && !acct.body.onboarded, 'account endpoint reflects Google link');
  ok((await call('POST', '/api/auth/onboard', { cookie: g.cookie, body: { name: 'Grace', handle: 'ada', color: '#0A84FF' } })).status === 409, 'onboarding refuses a taken handle');
  ok((await call('POST', '/api/auth/onboard', { cookie: g.cookie, body: { name: 'Grace', handle: 'grace' } })).status === 200 && user('handle', 'grace').onboarded === 1, 'onboarding sets handle');
  g = await oauth('google');
  ok(g.cookie && g.location === '/signup' && user('handle', 'grace').id === grace.id, 'Google returning user → same account');
  ok((await call('POST', '/api/login', { body: { email: 'grace', password: 'x'.repeat(10) } })).body.error.includes('Google'), 'password login explains the account uses Google');
  ok((await call('POST', '/api/auth/unlink', { cookie: g.cookie, body: { provider: 'google' } })).status === 400, 'cannot unlink the only sign-in method');
  ok((await call('POST', '/api/auth/password', { cookie: g.cookie, body: { password: 'gracepass12' } })).status === 200, 'Google user can set a password without a current one');
  ok((await call('POST', '/api/auth/unlink', { cookie: g.cookie, body: { provider: 'google' } })).status === 200 && !user('handle', 'grace').google_id, 'unlink works once a password exists');

  // ---- Google: email matches a VERIFIED account → links
  googleUser = { sub: 'g-2', email: 'ada@x.io', email_verified: true, name: 'Ada' };
  g = await oauth('google');
  ok(g.cookie && user('handle', 'ada').google_id === 'g-2', 'Google links to existing verified account by email');

  // ---- Google: email matches an UNVERIFIED account → refuse (pre-hijack protection)
  const sq = await call('POST', '/api/signup', { body: { email: 'victim@gmail.com', password: 'attackerpw1', name: 'Mallory', handle: 'mallory' } });
  googleUser = { sub: 'g-3', email: 'victim@gmail.com', email_verified: true, name: 'Victim' };
  g = await oauth('google');
  ok(!g.cookie && g.location.startsWith('/login?auth=exists&p=google'), 'Google does NOT sign into an unverified account with the same email');
  ok(!user('handle', 'mallory').google_id, '…and does not link it');

  // ---- Google: unverified Google email → no account
  googleUser = { sub: 'g-4', email: 'x@y.io', email_verified: false };
  g = await oauth('google');
  ok(!g.cookie && g.location.includes('auth=noemail'), 'Google email not verified by Google → refused');

  // ---- state checks
  const bad = await call('GET', '/auth/google/callback?code=abc&state=forged', { cookie: 'oauth_state=other' });
  ok(!bad.cookie && bad.location.includes('auth=failed'), 'forged OAuth state rejected');
  ok((await call('GET', '/auth/google?next=https://evil.com')).set.some((c) => c.startsWith('oauth_next=;')), 'open redirect: external next is dropped');

  // ---- GitHub: link from settings, then taken by someone else
  githubUser = { id: 42, login: 'ada-codes', name: 'Ada', email: 'ada-gh@x.io' };
  const ada = await call('POST', '/api/login', { body: { email: 'ada', password: 'hunter2hunter2' } });
  let h = await oauth('github', { mode: 'link', cookie: ada.cookie });
  ok(h.location === '/app?auth=linked&p=github' && user('handle', 'ada').github_id === 42, 'GitHub linked from settings');
  const gr = await call('POST', '/api/login', { body: { email: 'grace', password: 'gracepass12' } });
  h = await oauth('github', { mode: 'link', cookie: gr.cookie });
  ok(h.location === '/app?auth=taken&p=github', 'GitHub already linked elsewhere → taken');
  h = await oauth('github');
  ok(h.cookie && userFromReq({ headers: { cookie: h.cookie } }).handle === 'ada', 'GitHub sign-in → linked account');
  githubUser = { id: 77, login: 'newbie', name: 'New Bee', email: null };
  h = await oauth('github');
  ok(!h.cookie && h.location.includes('auth=noemail'), 'GitHub without a verified email → refused');
  githubUser = { id: 78, login: 'admin', name: 'Admin Person', email: 'boss@x.io' };
  h = await oauth('github');
  const boss = user('github_id', 78);
  ok(h.cookie && boss && boss.handle !== 'admin' && boss.onboarded === 0, 'GitHub new user gets a non-reserved handle + onboarding');

  // ---- password change signs out other sessions
  const a1 = await call('POST', '/api/login', { body: { email: 'ada', password: 'hunter2hunter2' } });
  const a2 = await call('POST', '/api/login', { body: { email: 'ada', password: 'hunter2hunter2' } });
  ok((await call('POST', '/api/auth/password', { cookie: a1.cookie, body: { current: 'wrong', password: 'newpass12345' } })).status === 400, 'password change needs the current password');
  ok((await call('POST', '/api/auth/password', { cookie: a1.cookie, body: { current: 'hunter2hunter2', password: 'newpass12345' } })).status === 200, 'password changed');
  ok(userFromReq({ headers: { cookie: a1.cookie } }) && !userFromReq({ headers: { cookie: a2.cookie } }), 'change keeps this device, signs out the others');

  // ---- email for pings / @mentions
  const adaU = user('handle', 'ada'), graceU = user('handle', 'grace'), sqU = user('email', 'squat@x.io'), mal = user('handle', 'mallory');
  const tick = () => new Promise((r) => setTimeout(r, 20));
  let nid = 0;
  /** Fake a notification like server.js notifyUser() and let the (0 ms) email timer run. */
  async function notif(to, kind, from, body = '', { read = false } = {}) {
    const id = Number(q('INSERT INTO notifications (user_id, kind, actor_id, body, created_at) VALUES (?, ?, ?, ?, ?)').run(to, kind, from.id, body, now()).lastInsertRowid);
    if (read) q('UPDATE notifications SET read_at = 1 WHERE id = ?').run(id);
    const before = mailJson.length;
    auth.onNotify(to, kind, { id, kind, actor: { id: from.id, name: from.name }, channelName: 'general', body }, { link: `/app?dm=${from.id}` });
    await tick();
    return mailJson.length > before ? mailJson.at(-1) : null;
  }
  let e = await notif(adaU.id, 'ping', graceU, 'standup?');
  ok(e && e.to[0] === 'ada@x.io' && e.subject === 'Grace pinged you on Hack Yap' && e.text.includes('standup?'), 'ping while away → email');
  ok(e && e.text.includes('https://hackyap.test/app?dm=') && /^<https:\/\/hackyap\.test\/email\/unsubscribe\?u=\d+&k=[\w-]{32}&t=ping>$/.test(e.headers['List-Unsubscribe']), 'email links to the app + has one-click unsubscribe');
  ok(!(await notif(adaU.id, 'ping', graceU, 'again')), 'second ping from the same person within 10 min → no email');
  ok(!!(await notif(adaU.id, 'ping', sqU)), 'ping from someone else → email');
  online.add(adaU.id);
  ok(!(await notif(adaU.id, 'ping', mal)), 'online (tab open) → no email');
  online.delete(adaU.id);
  ok(!(await notif(adaU.id, 'ping', mal, '', { read: true })), 'already read in the app → no email');
  ok(!(await notif(mal.id, 'ping', adaU)), 'unconfirmed email → no email');
  ok(!(await notif(sqU.id, 'mention', adaU, 'hey @squatter')), '@mention emails are off by default');
  const sqLogin = await call('POST', '/api/login', { body: { email: 'squat@x.io', password: 'brandnewpass1' } });
  const pr = await call('POST', '/api/auth/prefs', { cookie: sqLogin.cookie, body: { emailMentions: true } });
  ok(pr.body.account.notify.mentions === true, 'prefs: turn on @mention emails');
  e = await notif(sqU.id, 'mention', adaU, 'hey @squatter look');
  ok(e && e.subject === 'Ada mentioned you in #general', '@mention email once enabled');
  ok(!(await notif(sqU.id, 'reaction', adaU, '🔥 nice')), 'reactions never email');
  const unsub = e.headers['List-Unsubscribe'].slice(1, -1).replace('https://hackyap.test', '').replace('t=mention', 't=ping');
  ok((await call('GET', unsub.replace(/k=[\w-]+/, 'k=forged'))).status === 400 && user('id', sqU.id).email_pings === 1, 'forged unsubscribe link rejected');
  ok((await call('GET', unsub.replace(/u=\d+/, `u=${adaU.id}`))).status === 400, 'unsubscribe key only works for its own user');
  ok((await call('POST', unsub)).status === 200 && user('id', sqU.id).email_pings === 0, 'one-click unsubscribe turns ping emails off');
  ok(!(await notif(sqU.id, 'ping', graceU)), '…and then no ping emails');

  // ---- avatars (upstream's character presets)
  const sa = await call('POST', '/api/signup', { body: { email: 'pic@x.io', password: 'picpicpic1', name: 'Pic', handle: 'pic', avatarPreset: 'wizard' } });
  ok(sa.status === 200 && user('handle', 'pic').avatar_url === '/avatars/wizard.svg', 'signup keeps the chosen character avatar');
  googleUser = { sub: 'g-pic', email: 'photo@gmail.com', email_verified: true, name: 'Photo', picture: 'https://lh3/photo' };
  g = await oauth('google');
  ok(user('google_id', 'g-pic').avatar_url === 'https://lh3/photo', 'Google photo becomes the starting avatar');
  await call('POST', '/api/auth/onboard', { cookie: g.cookie, body: { name: 'Photo', handle: 'photo', avatarPreset: 'crown' } });
  ok(user('google_id', 'g-pic').avatar_url === '/avatars/crown.svg', 'onboarding can switch to a character');

  // ---- account deletion severs Google/GitHub
  const delId = user('google_id', 'g-pic').id;
  q(`UPDATE users SET email = ?, handle = ? WHERE id = ?`).run(`deleted-${delId}@deleted.invalid`, `deleted-${delId}`, delId); // what server.js does
  auth.forget(delId);
  const gone = user('id', delId);
  ok(!gone.google_id && !gone.github_id && !gone.email_verified && !gone.has_password && !gone.email_pings, 'forget() unlinks providers and stops email');
  g = await oauth('google');
  ok(user('google_id', 'g-pic').id !== delId, 'Google sign-in after deletion makes a fresh account, not the deleted one');

  realLog(failed ? `\n${failed} FAILED` : '\nall auth tests passed');
  process.exitCode = failed ? 1 : 0;
})();
