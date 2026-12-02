// Frequency server: accounts, teams, channels, real-time chat, call signalling, synced music.
// Run: node server.js   (Node 22.5+, uses the built-in node:sqlite)

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT || 4100);
const PUBLIC = path.join(__dirname, 'public');
const DATA_DIR = process.env.DATA_DIR || __dirname;
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'frequency.db'));

// ---------------------------------------------------------------- schema

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, handle TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL, pass_hash TEXT NOT NULL, salt TEXT NOT NULL,
  color TEXT NOT NULL, status TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS teams (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, invite_code TEXT UNIQUE NOT NULL,
  color TEXT NOT NULL, created_by INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS team_members (
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member', joined_at INTEGER NOT NULL, PRIMARY KEY (team_id, user_id));
CREATE TABLE IF NOT EXISTS channels (
  id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  name TEXT NOT NULL, topic TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY, channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id), body TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'text',
  created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS messages_by_channel ON messages(channel_id, id);
CREATE TABLE IF NOT EXISTS reactions (
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL, emoji TEXT NOT NULL, PRIMARY KEY (message_id, user_id, emoji));
`);

// profile + GitHub columns (added after v0.1; ALTER only when missing)
{
  const have = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
  for (const [col, type] of [['bio', "TEXT DEFAULT ''"], ['location', "TEXT DEFAULT ''"], ['website', "TEXT DEFAULT ''"], ['github', "TEXT DEFAULT ''"],
    ['github_id', 'INTEGER'], ['github_email', "TEXT DEFAULT ''"], ['avatar_url', "TEXT DEFAULT ''"], ['banner', "TEXT DEFAULT ''"]]) {
    if (!have.has(col)) db.exec(`ALTER TABLE users ADD COLUMN ${col} ${type}`);
  }
}
const RESERVED = new Set(['app', 'signup', 'login', 'join', 'api', 'ws', 'css', 'js', 'assets', 'auth', 'settings', 'admin', 'help', 'docs',
  'about', 'static', 'frequency', 'favicon', 'u', 'me', 'team', 'teams', 'here', 'everyone', 'channel', 'root', 'support', 'privacy', 'terms']);

const COLORS = ['#0A84FF', '#30D158', '#FF9F0A', '#FF375F', '#BF5AF2', '#64D2FF', '#FFD60A', '#5E5CE6'];
const now = () => Date.now();
const q = (sql) => db.prepare(sql);

// ---------------------------------------------------------------- auth helpers

function hashPassword(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(pw, salt, 64).toString('hex') };
}
function checkPassword(pw, salt, hash) {
  const h = crypto.scryptSync(pw, salt, 64);
  return crypto.timingSafeEqual(h, Buffer.from(hash, 'hex'));
}
function newSession(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  q('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)').run(token, userId, now());
  return token;
}
function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function userFromReq(req) {
  const t = cookies(req).freq_session;
  if (!t) return null;
  return q(`SELECT u.id, u.email, u.handle, u.name, u.color, u.status, u.bio, u.location, u.website, u.github, u.github_id, u.avatar_url, u.banner
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?`).get(t) || null;
}
const sessionCookie = (token, maxAge = 60 * 60 * 24 * 30) =>
  `freq_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`;

const publicUser = (u) => ({ id: u.id, handle: u.handle, name: u.name, color: u.color, status: u.status || '', avatar: u.avatar_url || '', github: u.github || '' });
const profileFields = (u) => ({ bio: u.bio || '', location: u.location || '', website: u.website || '', banner: u.banner || '' });
const inviteCode = () => crypto.randomBytes(5).toString('base64url').replace(/[-_]/g, 'x').slice(0, 7).toLowerCase();

// ---------------------------------------------------------------- data access

function teamsFor(userId) {
  return q(`SELECT t.id, t.name, t.invite_code AS invite, t.color, m.role FROM teams t
            JOIN team_members m ON m.team_id = t.id WHERE m.user_id = ? ORDER BY m.joined_at`).all(userId);
}
function isMember(teamId, userId) {
  return !!q('SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ?').get(teamId, userId);
}
function channelTeam(channelId) {
  const c = q('SELECT team_id FROM channels WHERE id = ?').get(channelId);
  return c ? c.team_id : null;
}
function createTeam(name, userId) {
  const r = q('INSERT INTO teams (name, invite_code, color, created_by, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(name, inviteCode(), COLORS[Math.floor(Math.random() * COLORS.length)], userId, now());
  const teamId = Number(r.lastInsertRowid);
  q('INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(teamId, userId, 'owner', now());
  const ins = q('INSERT INTO channels (team_id, name, topic, created_at) VALUES (?, ?, ?, ?)');
  ins.run(teamId, 'general', 'Say hi. Ship things.', now());
  ins.run(teamId, 'build-log', 'What did you ship today?', now());
  ins.run(teamId, 'lounge', 'Music, calls and hanging out', now());
  return teamId;
}
function reactionsFor(ids) {
  if (!ids.length) return {};
  const rows = q(`SELECT message_id, emoji, user_id FROM reactions WHERE message_id IN (${ids.map(() => '?').join(',')})`).all(...ids);
  const out = {};
  for (const r of rows) {
    const m = (out[r.message_id] ||= {});
    (m[r.emoji] ||= []).push(r.user_id);
  }
  return out;
}
function messagesPage(channelId, before, limit = 60) {
  const rows = before
    ? q('SELECT * FROM messages WHERE channel_id = ? AND id < ? ORDER BY id DESC LIMIT ?').all(channelId, before, limit)
    : q('SELECT * FROM messages WHERE channel_id = ? ORDER BY id DESC LIMIT ?').all(channelId, limit);
  rows.reverse();
  const reacts = reactionsFor(rows.map((r) => r.id));
  return rows.map((r) => shapeMessage(r, reacts[r.id]));
}
const shapeMessage = (r, reactions = {}) => ({
  id: r.id, channelId: r.channel_id, userId: r.user_id, body: r.body, kind: r.kind, at: r.created_at, reactions,
});

// ---------------------------------------------------------------- HTTP

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

function send(res, status, body, headers = {}) {
  const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(status, { 'Content-Type': isObj ? 'application/json' : 'text/plain', ...headers });
  res.end(isObj ? JSON.stringify(body) : body);
}
function readJson(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { resolve({}); } });
  });
}
function serveFile(res, file) {
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, 'Not found');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

const PAGES = { '/': 'index.html', '/signup': 'signup.html', '/login': 'signup.html', '/app': 'app.html' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;

  if (!p.startsWith('/api/')) {
    if (PAGES[p]) return serveFile(res, path.join(PUBLIC, PAGES[p]));
    if (p.startsWith('/join/')) return serveFile(res, path.join(PUBLIC, 'signup.html'));
    if (p === '/auth/github') return githubStart(req, res, url);
    if (p === '/auth/github/callback') return githubCallback(req, res, url);
    const ph = p.match(/^\/@?([a-z0-9_]{2,20})\/?$/i);
    if (ph && !RESERVED.has(ph[1].toLowerCase()) && q('SELECT 1 FROM users WHERE handle = ?').get(ph[1].toLowerCase()))
      return serveFile(res, path.join(PUBLIC, 'profile.html'));
    const file = path.normalize(path.join(PUBLIC, p));
    if (!file.startsWith(PUBLIC)) return send(res, 403, 'Forbidden');
    return serveFile(res, file);
  }

  try {
    // ---- auth
    if (p === '/api/signup' && req.method === 'POST') {
      const b = await readJson(req);
      const email = String(b.email || '').trim().toLowerCase();
      const name = String(b.name || '').trim().slice(0, 40);
      const handle = String(b.handle || '').trim().toLowerCase();
      const pw = String(b.password || '');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return send(res, 400, { error: 'Enter a valid email.' });
      if (!/^[a-z0-9_]{2,20}$/.test(handle)) return send(res, 400, { error: 'Handle: 2–20 letters, numbers or _.' });
      if (RESERVED.has(handle)) return send(res, 409, { error: `@${handle} is reserved.` });
      if (!name) return send(res, 400, { error: 'Add your name.' });
      if (pw.length < 8) return send(res, 400, { error: 'Password needs at least 8 characters.' });
      if (q('SELECT 1 FROM users WHERE email = ?').get(email)) return send(res, 409, { error: 'That email already has an account.' });
      if (q('SELECT 1 FROM users WHERE handle = ?').get(handle)) return send(res, 409, { error: `@${handle} is taken.` });
      const { salt, hash } = hashPassword(pw);
      const color = COLORS.includes(b.color) ? b.color : COLORS[0];
      const r = q('INSERT INTO users (email, handle, name, pass_hash, salt, color, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(email, handle, name, hash, salt, color, now());
      const token = newSession(Number(r.lastInsertRowid));
      return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(token) });
    }
    if (p === '/api/handle' && req.method === 'GET') {
      const h = String(url.searchParams.get('h') || '').toLowerCase();
      const valid = /^[a-z0-9_]{2,20}$/.test(h);
      return send(res, 200, { valid, available: valid && !RESERVED.has(h) && !q('SELECT 1 FROM users WHERE handle = ?').get(h) });
    }
    if (p === '/api/login' && req.method === 'POST') {
      const b = await readJson(req);
      const u = q('SELECT * FROM users WHERE email = ? OR handle = ?').get(String(b.email || '').toLowerCase(), String(b.email || '').toLowerCase());
      if (!u || !checkPassword(String(b.password || ''), u.salt, u.pass_hash)) return send(res, 401, { error: 'Wrong email or password.' });
      return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(newSession(u.id)) });
    }
    if (p === '/api/logout' && req.method === 'POST') {
      const t = cookies(req).freq_session;
      if (t) q('DELETE FROM sessions WHERE token = ?').run(t);
      return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', 0) });
    }

    if (p === '/api/invite' && req.method === 'GET') {
      const t = q('SELECT name, color FROM teams WHERE invite_code = ?').get(String(url.searchParams.get('code') || ''));
      return t ? send(res, 200, t) : send(res, 404, { error: 'Invalid invite.' });
    }

    if (p === '/api/config') return send(res, 200, { github: github.oauthEnabled });
    let pm;
    if ((pm = p.match(/^\/api\/u\/([a-z0-9_]{2,20})$/i)) && req.method === 'GET') {
      const u = q(`SELECT id, handle, name, color, status, bio, location, website, github, avatar_url, banner, created_at FROM users WHERE handle = ?`).get(pm[1].toLowerCase());
      if (!u) return send(res, 404, { error: 'No one here yet.' });
      const viewer = userFromReq(req);
      const out = { ...publicUser(u), ...profileFields(u), joined: u.created_at, online: onlineUsers.has(u.id), me: viewer?.id === u.id };
      const fm = music.onAir(u.id, viewer?.id);
      if (fm) out.nowPlaying = fm;
      if (u.github) {
        out.gh = await github.user(u.github).catch(() => null);
        out.repos = (await github.repos(u.github).catch(() => [])).sort((a, b) => b.stars - a.stars || new Date(b.updated) - new Date(a.updated)).slice(0, 6);
      }
      return send(res, 200, out);
    }

    // ---- everything below needs a session
    const me = userFromReq(req);
    if (!me) return send(res, 401, { error: 'Not signed in.' });

    if (await music.route(req, res, url, me, readJson)) return;

    if (p === '/api/me' && req.method === 'GET') return send(res, 200, { user: { ...publicUser(me), email: me.email }, teams: teamsFor(me.id) });

    if (p === '/api/me' && req.method === 'PATCH') {
      const b = await readJson(req);
      const next = { ...me };
      if ('status' in b) next.status = String(b.status || '').slice(0, 60);
      if ('name' in b) { const n = String(b.name || '').trim().slice(0, 40); if (!n) return send(res, 400, { error: 'Name can’t be empty.' }); next.name = n; }
      if ('bio' in b) next.bio = String(b.bio || '').slice(0, 200);
      if ('location' in b) next.location = String(b.location || '').slice(0, 40);
      if ('banner' in b) next.banner = /^[a-z0-9-]{0,20}$/.test(String(b.banner)) ? String(b.banner) : '';
      if ('color' in b && COLORS.includes(b.color)) next.color = b.color;
      if ('website' in b) {
        const w = String(b.website || '').trim();
        if (w && !/^https?:\/\/[^\s<>"]{3,200}$/i.test(w)) return send(res, 400, { error: 'Website must start with http:// or https://' });
        next.website = w;
      }
      if ('github' in b) {
        const login = String(b.github || '').trim().replace(/^@/, '').replace(/^https?:\/\/github\.com\//i, '').replace(/\/.*$/, '');
        if (login) {
          const g = await github.user(login).catch((e) => ({ error: e.message }));
          if (!g || g.error) return send(res, 400, { error: g?.error || `No GitHub user called ${login}.` });
          next.github = g.login;
          if (b.useGithubAvatar) next.avatar_url = g.avatar;
        } else { next.github = ''; next.github_id = null; if (String(me.avatar_url).includes('githubusercontent')) next.avatar_url = ''; }
      }
      if ('useGithubAvatar' in b && !b.useGithubAvatar && !('github' in b && b.github)) next.avatar_url = '';
      q(`UPDATE users SET status = ?, name = ?, bio = ?, location = ?, website = ?, github = ?, github_id = ?, avatar_url = ?, color = ?, banner = ? WHERE id = ?`)
        .run(next.status || '', next.name, next.bio || '', next.location || '', next.website || '', next.github || '', next.github_id ?? null, next.avatar_url || '', next.color, next.banner || '', me.id);
      broadcastToUserTeams(me.id, { t: 'user', user: publicUser(next) });
      return send(res, 200, { ok: true, user: { ...publicUser(next), ...profileFields(next) } });
    }
    if (p === '/api/me/profile' && req.method === 'GET') return send(res, 200, { ...publicUser(me), ...profileFields(me), email: me.email });

    let gm;
    if ((gm = p.match(/^\/api\/gh\/repo\/([^/]+)\/([^/]+)$/))) {
      const r = await github.repo(gm[1], gm[2]).catch((e) => ({ error: e.message }));
      return send(res, r && !r.error ? 200 : r?.error ? 502 : 404, r || { error: 'Repo not found.' });
    }
    if (p === '/api/gh/myrepos') {
      if (!me.github) return send(res, 400, { error: 'Link your GitHub in your profile first.' });
      return send(res, 200, { repos: await github.repos(me.github).catch(() => []) });
    }

    if (p === '/api/teams' && req.method === 'POST') {
      const b = await readJson(req);
      const name = String(b.name || '').trim().slice(0, 40);
      if (!name) return send(res, 400, { error: 'Name your team.' });
      const id = createTeam(name, me.id);
      joinTeamSockets(me.id, id);
      return send(res, 200, { ok: true, teamId: id });
    }
    if (p === '/api/teams/join' && req.method === 'POST') {
      const b = await readJson(req);
      const code = String(b.code || '').trim().toLowerCase().replace(/.*\/join\//, '');
      const t = q('SELECT id, name FROM teams WHERE invite_code = ?').get(code);
      if (!t) return send(res, 404, { error: 'No team with that invite code.' });
      if (!isMember(t.id, me.id)) {
        q('INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(t.id, me.id, 'member', now());
        joinTeamSockets(me.id, t.id);
        broadcastTeam(t.id, { t: 'member', teamId: t.id, user: publicUser(me), online: true });
      }
      return send(res, 200, { ok: true, teamId: t.id, name: t.name });
    }

    let m;
    if ((m = p.match(/^\/api\/teams\/(\d+)$/)) && req.method === 'GET') {
      const teamId = Number(m[1]);
      if (!isMember(teamId, me.id)) return send(res, 403, { error: 'Not in this team.' });
      const channels = q('SELECT id, name, topic FROM channels WHERE team_id = ? ORDER BY id').all(teamId);
      const members = q(`SELECT u.id, u.handle, u.name, u.color, u.status, u.avatar_url, u.github, m.role FROM team_members m JOIN users u ON u.id = m.user_id WHERE m.team_id = ? ORDER BY u.name`).all(teamId)
        .map((u) => ({ ...publicUser(u), role: u.role, online: onlineUsers.has(u.id) }));
      const calls = {};
      for (const c of channels) if (callRooms.get(c.id)?.size) calls[c.id] = callMembers(c.id);
      return send(res, 200, { channels, members, calls, serverNow: now() });
    }
    if ((m = p.match(/^\/api\/teams\/(\d+)\/channels$/)) && req.method === 'POST') {
      const teamId = Number(m[1]);
      if (!isMember(teamId, me.id)) return send(res, 403, { error: 'Not in this team.' });
      const b = await readJson(req);
      const name = String(b.name || '').trim().toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
      if (!name) return send(res, 400, { error: 'Name the channel.' });
      const r = q('INSERT INTO channels (team_id, name, topic, created_at) VALUES (?, ?, ?, ?)').run(teamId, name, String(b.topic || '').slice(0, 120), now());
      const channel = { id: Number(r.lastInsertRowid), name, topic: String(b.topic || '') };
      broadcastTeam(teamId, { t: 'channel', teamId, channel });
      return send(res, 200, { ok: true, channel });
    }
    if ((m = p.match(/^\/api\/channels\/(\d+)\/messages$/)) && req.method === 'GET') {
      const channelId = Number(m[1]);
      const teamId = channelTeam(channelId);
      if (!teamId || !isMember(teamId, me.id)) return send(res, 403, { error: 'No access.' });
      const before = Number(url.searchParams.get('before') || 0) || null;
      return send(res, 200, { messages: messagesPage(channelId, before) });
    }

    return send(res, 404, { error: 'Unknown endpoint.' });
  } catch (e) {
    console.error(e);
    return send(res, 500, { error: 'Server error.' });
  }
});

// ---------------------------------------------------------------- real-time

const wss = new WebSocketServer({ noServer: true });
/** cid -> { ws, user, teams:Set } */
const conns = new Map();
/** userId -> count of open sockets */
const onlineUsers = new Map();
/** channelId -> Map(cid -> { userId, muted, sharing }) */
const callRooms = new Map();
let cidSeq = 0;

const github = require('./github')({ now });
const music = require('./music')({ db, dataDir: DATA_DIR, now, q, teamsFor, channelTeam, conns, emit, broadcastTeam });

server.on('upgrade', (req, socket, head) => {
  const user = userFromReq(req);
  if (!user || !req.url.startsWith('/ws')) { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => onConnect(ws, user));
});

function emit(ws, obj) { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); }
function broadcastTeam(teamId, obj, exceptCid) {
  const s = JSON.stringify(obj);
  for (const [cid, c] of conns) if (cid !== exceptCid && c.teams.has(teamId) && c.ws.readyState === 1) c.ws.send(s);
}
function broadcastToUserTeams(userId, obj) {
  for (const t of teamsFor(userId)) broadcastTeam(t.id, obj);
}
function joinTeamSockets(userId, teamId) {
  for (const c of conns.values()) if (c.user.id === userId) c.teams.add(teamId);
}
const callMembers = (channelId) => [...(callRooms.get(channelId) || new Map())].map(([cid, v]) => ({ cid, ...v }));

function onConnect(ws, user) {
  const cid = String(++cidSeq);
  const teams = new Set(teamsFor(user.id).map((t) => t.id));
  conns.set(cid, { ws, user, teams });
  const wasOnline = onlineUsers.has(user.id);
  onlineUsers.set(user.id, (onlineUsers.get(user.id) || 0) + 1);
  emit(ws, { t: 'hello', cid, serverNow: now() });
  if (!wasOnline) for (const teamId of teams) broadcastTeam(teamId, { t: 'presence', userId: user.id, online: true });

  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    try { handle(cid, m); } catch (e) { console.error('ws handler', e); }
  });
  ws.on('close', () => {
    leaveCall(cid);
    music.untune(cid);
    conns.delete(cid);
    const n = (onlineUsers.get(user.id) || 1) - 1;
    if (n <= 0) {
      onlineUsers.delete(user.id);
      for (const teamId of teams) broadcastTeam(teamId, { t: 'presence', userId: user.id, online: false });
    } else onlineUsers.set(user.id, n);
  });
}

setInterval(() => {
  for (const c of conns.values()) {
    if (!c.ws.isAlive) { c.ws.terminate(); continue; }
    c.ws.isAlive = false; c.ws.ping();
  }
}, 25000);

function access(cid, channelId) {
  const c = conns.get(cid);
  const teamId = channelTeam(Number(channelId));
  if (!c || !teamId || !c.teams.has(teamId)) return null;
  return { c, teamId, channelId: Number(channelId) };
}

function handle(cid, m) {
  const conn = conns.get(cid);
  if (!conn) return;
  const me = conn.user;
  if (music.handleWs(cid, m)) return;

  switch (m.t) {
    case 'msg': {
      const a = access(cid, m.channelId); if (!a) return;
      const body = String(m.body || '').slice(0, 8000);
      if (!body.trim()) return;
      const r = q('INSERT INTO messages (channel_id, user_id, body, kind, created_at) VALUES (?, ?, ?, ?, ?)').run(a.channelId, me.id, body, 'text', now());
      const msg = shapeMessage(q('SELECT * FROM messages WHERE id = ?').get(Number(r.lastInsertRowid)));
      broadcastTeam(a.teamId, { t: 'msg', message: msg, nonce: m.nonce, teamId: a.teamId });
      return;
    }
    case 'typing': {
      const a = access(cid, m.channelId); if (!a) return;
      broadcastTeam(a.teamId, { t: 'typing', channelId: a.channelId, userId: me.id }, cid);
      return;
    }
    case 'react': {
      const msg = q('SELECT id, channel_id FROM messages WHERE id = ?').get(Number(m.messageId));
      if (!msg) return;
      const a = access(cid, msg.channel_id); if (!a) return;
      const emoji = String(m.emoji || '').slice(0, 16);
      if (!emoji) return;
      const has = q('SELECT 1 FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').get(msg.id, me.id, emoji);
      if (has) q('DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').run(msg.id, me.id, emoji);
      else q('INSERT INTO reactions (message_id, user_id, emoji) VALUES (?, ?, ?)').run(msg.id, me.id, emoji);
      broadcastTeam(a.teamId, { t: 'react', messageId: msg.id, channelId: msg.channel_id, reactions: reactionsFor([msg.id])[msg.id] || {} });
      return;
    }

    // ---- calls (WebRTC mesh; the server only relays signalling)
    case 'call.join': {
      const a = access(cid, m.channelId); if (!a) return;
      leaveCall(cid);
      const room = callRooms.get(a.channelId) || new Map();
      const peers = [...room.keys()];
      room.set(cid, { userId: me.id, muted: !!m.muted, sharing: false });
      callRooms.set(a.channelId, room);
      conn.call = a.channelId;
      emit(conn.ws, { t: 'call.peers', channelId: a.channelId, peers });
      broadcastTeam(a.teamId, { t: 'call.state', channelId: a.channelId, members: callMembers(a.channelId) });
      return;
    }
    case 'call.leave': leaveCall(cid); return;
    case 'call.signal': {
      const target = conns.get(String(m.to));
      if (!target || target.call !== conn.call || !conn.call) return;
      emit(target.ws, { t: 'call.signal', from: cid, userId: me.id, data: m.data });
      return;
    }
    case 'call.update': {
      const room = conn.call && callRooms.get(conn.call);
      const entry = room && room.get(cid);
      if (!entry) return;
      if ('muted' in m) entry.muted = !!m.muted;
      if ('sharing' in m) entry.sharing = !!m.sharing;
      broadcastTeam(channelTeam(conn.call), { t: 'call.state', channelId: conn.call, members: callMembers(conn.call) });
      return;
    }

  }
}

function leaveCall(cid) {
  const conn = conns.get(cid);
  if (!conn || !conn.call) return;
  const channelId = conn.call;
  const room = callRooms.get(channelId);
  conn.call = null;
  if (!room) return;
  room.delete(cid);
  if (!room.size) callRooms.delete(channelId);
  const teamId = channelTeam(channelId);
  broadcastTeam(teamId, { t: 'call.state', channelId, members: callMembers(channelId) });
  broadcastTeam(teamId, { t: 'call.left', channelId, cid });
}

// ---------------------------------------------------------------- GitHub sign-in / link
function originOf(req) {
  const proto = req.headers['x-forwarded-proto'] || (req.socket.encrypted ? 'https' : 'http');
  return `${proto}://${req.headers['x-forwarded-host'] || req.headers.host}`;
}
function githubStart(req, res, url) {
  if (!github.oauthEnabled) { res.writeHead(302, { Location: '/login?gh=off' }); return res.end(); }
  const mode = url.searchParams.get('mode') === 'link' ? 'link' : 'login';
  const { url: to, state } = github.authorizeUrl(originOf(req), mode);
  res.writeHead(302, { Location: to, 'Set-Cookie': `gh_state=${state}; HttpOnly; SameSite=Lax; Path=/auth; Max-Age=600` });
  res.end();
}
async function githubCallback(req, res, url) {
  const state = url.searchParams.get('state') || '';
  const back = (to, cookie) => { res.writeHead(302, { Location: to, ...(cookie ? { 'Set-Cookie': cookie } : {}) }); res.end(); };
  if (!github.oauthEnabled || !state || cookies(req).gh_state !== state) return back('/login?gh=failed');
  let g;
  try { g = await github.exchange(String(url.searchParams.get('code') || ''), originOf(req)); } catch { return back('/login?gh=failed'); }
  const me = userFromReq(req);
  const save = (id) => q('UPDATE users SET github = ?, github_id = ?, github_email = ?, avatar_url = CASE WHEN avatar_url = \'\' THEN ? ELSE avatar_url END WHERE id = ?')
    .run(g.login, g.id, g.email || '', g.avatar, id);
  if (state.endsWith('.link') && me) {
    const taken = q('SELECT id FROM users WHERE github_id = ? AND id != ?').get(g.id, me.id);
    if (taken) return back('/app?gh=taken');
    save(me.id);
    return back('/app?gh=linked');
  }
  let u = q('SELECT id FROM users WHERE github_id = ?').get(g.id) || (g.email && q('SELECT id FROM users WHERE email = ?').get(g.email));
  if (!u) {
    if (!g.email) return back('/signup?gh=noemail');
    let handle = g.login.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 20);
    if (handle.length < 2) handle = `gh_${g.id}`.slice(0, 20);
    for (let i = 2; RESERVED.has(handle) || q('SELECT 1 FROM users WHERE handle = ?').get(handle); i++) handle = `${handle.slice(0, 17)}${i}`;
    const { salt, hash } = hashPassword(crypto.randomBytes(24).toString('hex'));
    const r = q('INSERT INTO users (email, handle, name, pass_hash, salt, color, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(g.email, handle, g.name.slice(0, 40), hash, salt, COLORS[Math.floor(Math.random() * COLORS.length)], now());
    u = { id: Number(r.lastInsertRowid) };
  }
  save(u.id);
  return back(teamsFor(u.id).length ? '/app' : '/signup', sessionCookie(newSession(u.id)));
}

server.listen(PORT, process.env.HOST || '0.0.0.0', () => console.log(`Frequency running → http://localhost:${PORT}`));
