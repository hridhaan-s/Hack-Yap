// Frequency server: accounts, teams, channels, real-time chat, call signalling, synced music.
// Run: node server.js   (Node 22.5+, uses the built-in node:sqlite)

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { WebSocketServer } = require('ws');
const webpush = require('web-push');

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
// DMs, uploads and attachments (add-only migrations: safe on existing databases)
{
  const cols = (t) => new Set(db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name));
  if (!cols('channels').has('kind')) db.exec(`ALTER TABLE channels ADD COLUMN kind TEXT NOT NULL DEFAULT 'text'`);
  if (!cols('messages').has('files')) db.exec(`ALTER TABLE messages ADD COLUMN files TEXT NOT NULL DEFAULT ''`);
  for (const [c, t] of [['edited_at', 'INTEGER'], ['deleted_at', 'INTEGER'], ['reply_to', 'INTEGER'], ['thread_root', 'INTEGER'], ['also_channel', 'INTEGER NOT NULL DEFAULT 0']])
    if (!cols('messages').has(c)) db.exec(`ALTER TABLE messages ADD COLUMN ${c} ${t}`);
  for (const [c, t] of [['icon', "TEXT NOT NULL DEFAULT ''"], ['is_private', 'INTEGER NOT NULL DEFAULT 0'], ['created_by', 'INTEGER']])
    if (!cols('channels').has(c)) db.exec(`ALTER TABLE channels ADD COLUMN ${c} ${t}`);
  for (const [c, t] of [['icon', "TEXT NOT NULL DEFAULT ''"], ['visibility', "TEXT NOT NULL DEFAULT 'invite'"], ['description', "TEXT NOT NULL DEFAULT ''"]])
    if (!cols('teams').has(c)) db.exec(`ALTER TABLE teams ADD COLUMN ${c} ${t}`);
  db.exec(`
  CREATE INDEX IF NOT EXISTS messages_thread ON messages(thread_root);
  CREATE TABLE IF NOT EXISTS channel_managers (
    channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    added_by INTEGER, added_at INTEGER NOT NULL, PRIMARY KEY (channel_id, user_id));
  CREATE TABLE IF NOT EXISTS team_badges (
    id INTEGER PRIMARY KEY AUTOINCREMENT, team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    label TEXT NOT NULL, emoji TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT '#0a84ff', created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS member_badges (
    team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    badge_id INTEGER NOT NULL REFERENCES team_badges(id) ON DELETE CASCADE, PRIMARY KEY (team_id, user_id, badge_id));
  CREATE TABLE IF NOT EXISTS channel_members (
    channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    added_at INTEGER NOT NULL, PRIMARY KEY (channel_id, user_id));
  CREATE INDEX IF NOT EXISTS channel_members_by_user ON channel_members(user_id);`);
  db.exec(`
  CREATE TABLE IF NOT EXISTS pins (message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE, channel_id INTEGER NOT NULL, pinned_by INTEGER NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS pins_by_channel ON pins(channel_id);
  CREATE TABLE IF NOT EXISTS saved (user_id INTEGER NOT NULL, message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE, at INTEGER NOT NULL, PRIMARY KEY (user_id, message_id));`);
  db.exec(`
  CREATE TABLE IF NOT EXISTS dm_members (
    channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    last_read INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (channel_id, user_id));
  CREATE INDEX IF NOT EXISTS dm_members_by_user ON dm_members(user_id);
  CREATE TABLE IF NOT EXISTS uploads (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
    file TEXT NOT NULL, w INTEGER DEFAULT 0, h INTEGER DEFAULT 0, created_at INTEGER NOT NULL);`);
  if (!cols('dm_members').has('hidden_at')) db.exec('ALTER TABLE dm_members ADD COLUMN hidden_at INTEGER');
}
// stories (WhatsApp-style status) + notifications
db.exec(`
CREATE TABLE IF NOT EXISTS stories (
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL,
  upload_id TEXT, text TEXT NOT NULL DEFAULT '', bg TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS stories_live ON stories(expires_at);
CREATE TABLE IF NOT EXISTS story_views (
  story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE, viewer_id INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (story_id, viewer_id));
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL, actor_id INTEGER,
  channel_id INTEGER, message_id INTEGER, body TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, read_at INTEGER);
CREATE INDEX IF NOT EXISTS notifications_by_user ON notifications(user_id, id);
`);

// ---- web push (phone/desktop notifications while the app is closed)
db.exec(`CREATE TABLE IF NOT EXISTS push_subs (
  endpoint TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at INTEGER NOT NULL);`);
const VAPID = (() => {
  const f = path.join(DATA_DIR, 'vapid.json');
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch {}
  const k = webpush.generateVAPIDKeys();
  fs.writeFileSync(f, JSON.stringify(k), { mode: 0o600 });
  return k;
})();
webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:noreply@hackyap.app', VAPID.publicKey, VAPID.privateKey);
/** Push to a user's devices, but only when they have no open Hack Yap tab (open tabs notify themselves). */
function pushTo(userId, payload) {
  for (const c of conns.values()) if (c.user.id === userId) return;
  const subs = db.prepare('SELECT * FROM push_subs WHERE user_id = ?').all(userId);
  for (const sub of subs) {
    webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(payload), { TTL: 3600, urgency: payload.urgent ? 'high' : 'normal' })
      .catch((e) => { if (e.statusCode === 404 || e.statusCode === 410) db.prepare('DELETE FROM push_subs WHERE endpoint = ?').run(sub.endpoint); });
  }
}

// ---- ICE servers for calls: STUN always; TURN relay when configured (needed across most home/mobile networks)
//   TURN_URLS=turn:host:3478,turns:host:5349  + TURN_SECRET (coturn use-auth-secret)  or  TURN_USERNAME/TURN_PASSWORD
//   CF_TURN_KEY_ID + CF_TURN_API_TOKEN (Cloudflare Realtime TURN, free tier)
let cfIce = { at: 0, servers: null };
async function iceServers(userId) {
  const list = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
  const urls = String(process.env.TURN_URLS || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (urls.length) {
    if (process.env.TURN_SECRET) {
      const username = `${Math.floor(Date.now() / 1000) + 12 * 3600}:${userId}`;
      list.push({ urls, username, credential: crypto.createHmac('sha1', process.env.TURN_SECRET).update(username).digest('base64') });
    } else if (process.env.TURN_USERNAME) list.push({ urls, username: process.env.TURN_USERNAME, credential: process.env.TURN_PASSWORD || '' });
    else list.push({ urls });
  }
  if (process.env.CF_TURN_KEY_ID && process.env.CF_TURN_API_TOKEN) {
    if (!cfIce.servers || Date.now() - cfIce.at > 6 * 3600e3) {
      try {
        const base = `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(process.env.CF_TURN_KEY_ID)}/credentials`;
        const opts = { method: 'POST', headers: { Authorization: `Bearer ${process.env.CF_TURN_API_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ttl: 86400 }), signal: AbortSignal.timeout(6000) };
        let r = await fetch(`${base}/generate-ice-servers`, opts);
        if (r.status === 404) r = await fetch(`${base}/generate`, opts);
        const j = await r.json();
        const got = Array.isArray(j.iceServers) ? j.iceServers : j.iceServers ? [j.iceServers] : null;
        if (got) cfIce = { at: Date.now(), servers: got };
      } catch (e) { console.warn('[ice] Cloudflare TURN:', e.message); }
    }
    if (cfIce.servers) list.push(...cfIce.servers);
  }
  return list;
}
const hasTurn = () => !!(process.env.TURN_URLS || (process.env.CF_TURN_KEY_ID && process.env.CF_TURN_API_TOKEN));

// DM channels need a team row to satisfy the channels.team_id foreign key; this hidden one never has members.
const DM_TEAM = (() => {
  const t = db.prepare(`SELECT id FROM teams WHERE invite_code = '__dm__'`).get();
  if (t) return t.id;
  return Number(db.prepare(`INSERT INTO teams (name, invite_code, color, created_by, created_at) VALUES ('Direct messages', '__dm__', '#000', 0, ?)`).run(Date.now()).lastInsertRowid);
})();
const UPLOADS = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOADS, { recursive: true });
const UPLOAD_BYTES = Number(process.env.UPLOAD_MB || 25) * 1024 * 1024;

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

/** Illustrated default characters in public/avatars (generated by tools/make-avatars.js). */
const AVATARS = ['beanie', 'cowboy', 'bucket', 'cap', 'wizard', 'bow', 'headphones', 'crown', 'party', 'propeller', 'astro', 'beret'];
const defaultAvatar = (id) => `/avatars/${AVATARS[Math.abs(Number(id) || 0) % AVATARS.length]}.svg`;
const publicUser = (u) => ({ id: u.id, handle: u.handle, name: u.name, color: u.color, status: u.status || '', avatar: u.avatar_url || defaultAvatar(u.id), github: u.github || '' });
const profileFields = (u) => ({ bio: u.bio || '', location: u.location || '', website: u.website || '', banner: u.banner || '' });
const inviteCode = () => crypto.randomBytes(5).toString('base64url').replace(/[-_]/g, 'x').slice(0, 7).toLowerCase();

// ---------------------------------------------------------------- data access

function teamsFor(userId) {
  return q(`SELECT t.id, t.name, t.invite_code AS invite, t.color, t.icon, t.visibility, t.description, m.role FROM teams t
            JOIN team_members m ON m.team_id = t.id WHERE m.user_id = ? ORDER BY m.joined_at`).all(userId);
}
function isMember(teamId, userId) {
  return !!q('SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ?').get(teamId, userId);
}
function channelTeam(channelId) {
  const c = q('SELECT team_id FROM channels WHERE id = ?').get(channelId);
  return c ? c.team_id : null;
}
const channelInfo = (id) => q('SELECT id, team_id, kind, is_private FROM channels WHERE id = ?').get(Number(id)) || null;
const isChannelMember = (channelId, userId) => !!q('SELECT 1 FROM channel_members WHERE channel_id = ? AND user_id = ?').get(channelId, userId);
const chShape = (c) => ({ id: c.id, name: c.name, topic: c.topic || '', icon: c.icon || '', private: !!c.is_private, createdBy: c.created_by || null,
  managers: [...new Set([...(c.created_by ? [c.created_by] : []), ...channelManagers(c.id)])] });
const teamOwner = (teamId, userId) => !!q(`SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ? AND role = 'owner'`).get(teamId, userId);
/** Owners and admins run the workspace. */
const teamAdmin = (teamId, userId) => !!q(`SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ? AND role IN ('owner', 'admin')`).get(teamId, userId);
const roleOf = (teamId, userId) => q('SELECT role FROM team_members WHERE team_id = ? AND user_id = ?').get(teamId, userId)?.role || null;
const channelManagers = (channelId) => q('SELECT user_id FROM channel_managers WHERE channel_id = ?').all(channelId).map((r) => r.user_id);
const BADGE_COLORS = ['#0a84ff', '#30d158', '#ff9f0a', '#ff375f', '#bf5af2', '#64d2ff', '#ffd60a', '#8e8e93'];
function badgeState(teamId) {
  const badges = q('SELECT id, label, emoji AS icon, color FROM team_badges WHERE team_id = ? ORDER BY id').all(teamId);
  const assigned = {};
  for (const r of q('SELECT user_id, badge_id FROM member_badges WHERE team_id = ? ORDER BY badge_id').all(teamId)) (assigned[r.user_id] ||= []).push(r.badge_id);
  return { badges, assigned };
}
const firstChannel = (teamId) => q(`SELECT MIN(id) AS id FROM channels WHERE team_id = ? AND kind != 'dm'`).get(teamId)?.id;
/** Channel managers: the team's owners and whoever created the channel. */
function canManageChannel(userId, channelId) {
  const c = q('SELECT team_id, created_by, kind FROM channels WHERE id = ?').get(channelId);
  if (!c || c.kind === 'dm') return false;
  return teamAdmin(c.team_id, userId) || c.created_by === userId || !!q('SELECT 1 FROM channel_managers WHERE channel_id = ? AND user_id = ?').get(channelId, userId);
}
const dmMembers = (channelId) => q('SELECT user_id FROM dm_members WHERE channel_id = ?').all(channelId).map((r) => r.user_id);
/** Can this user see this channel? Team channels: team members. DMs: the people in it. */
function channelAccess(userId, channelId) {
  const c = channelInfo(channelId);
  if (!c) return false;
  if (c.kind === 'dm') return !!q('SELECT 1 FROM dm_members WHERE channel_id = ? AND user_id = ?').get(c.id, userId);
  if (!isMember(c.team_id, userId)) return false;
  return !c.is_private || isChannelMember(c.id, userId);
}
function sharesTeam(a, b) {
  return !!q('SELECT 1 FROM team_members x JOIN team_members y ON x.team_id = y.team_id WHERE x.user_id = ? AND y.user_id = ?').get(a, b);
}
function dmShape(channelId, userId) {
  const members = q(`SELECT u.id, u.handle, u.name, u.color, u.status, u.avatar_url, u.github FROM dm_members d JOIN users u ON u.id = d.user_id
    WHERE d.channel_id = ?`).all(channelId).map((u) => ({ ...publicUser(u), online: onlineUsers.has(u.id) }));
  const last = q('SELECT body, files, user_id, created_at FROM messages WHERE channel_id = ? ORDER BY id DESC LIMIT 1').get(channelId);
  const me = q('SELECT last_read FROM dm_members WHERE channel_id = ? AND user_id = ?').get(channelId, userId);
  const unread = q('SELECT COUNT(*) AS n FROM messages WHERE channel_id = ? AND created_at > ? AND user_id != ?').get(channelId, me?.last_read || 0, userId).n;
  return { id: channelId, members, unread,
    last: last ? { body: last.body || (last.files ? 'Attachment' : ''), userId: last.user_id, at: last.created_at } : null };
}
// ---- notifications (Activity): mentions, pings, reactions
function notifShape(n) {
  const actor = n.actor_id ? q('SELECT id, handle, name, color, status, avatar_url, github FROM users WHERE id = ?').get(n.actor_id) : null;
  const ch = n.channel_id ? channelInfo(n.channel_id) : null;
  const chName = ch && ch.kind !== 'dm' ? q('SELECT name FROM channels WHERE id = ?').get(ch.id)?.name : null;
  return { id: n.id, kind: n.kind, actor: actor && publicUser(actor), channelId: n.channel_id, channelName: chName, dm: ch?.kind === 'dm',
    teamId: ch && ch.kind !== 'dm' ? ch.team_id : null, messageId: n.message_id, body: n.body, at: n.created_at, read: !!n.read_at };
}
function notifyUser(userId, kind, { actorId = null, channelId = null, messageId = null, body = '' } = {}) {
  const r = q('INSERT INTO notifications (user_id, kind, actor_id, channel_id, message_id, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(userId, kind, actorId, channelId, messageId, String(body).slice(0, 300), now());
  const n = notifShape(q('SELECT * FROM notifications WHERE id = ?').get(Number(r.lastInsertRowid)));
  for (const c of conns.values()) if (c.user.id === userId) emit(c.ws, { t: 'notif', n });
  const who = n.actor?.name || 'Someone';
  const title = kind === 'ping' ? `${who} pinged you` : kind === 'mention' ? `${who} mentioned you${n.channelName ? ` in #${n.channelName}` : ''}`
    : kind === 'reaction' ? `${who} reacted ${n.body.split(' ')[0]}` : kind === 'thread' ? `${who} replied in a thread${n.channelName ? ` in #${n.channelName}` : ''}` : (kind === 'badge' || kind === 'manager') ? `${who} ${n.body}` : who;
  const text = kind === 'reaction' ? n.body.split(' ').slice(1).join(' ') : n.body;
  pushTo(userId, { title, body: text || (kind === 'ping' ? 'Tap to reply' : ''), tag: `n${n.id}`, icon: n.actor?.avatar || '/icons/icon-192.png',
    url: n.channelId ? `/app?open=${n.channelId}&msg=${n.messageId || ''}` : n.actor ? `/app?dm=${n.actor.id}` : '/app', urgent: kind === 'ping' });
}
/** Who can see a channel (user ids). */
function audience(channelId) {
  const c = channelInfo(channelId); if (!c) return [];
  if (c.kind === 'dm') return dmMembers(c.id);
  if (c.is_private) return q(`SELECT cm.user_id FROM channel_members cm JOIN team_members tm ON tm.user_id = cm.user_id AND tm.team_id = ?
    WHERE cm.channel_id = ?`).all(c.team_id, c.id).map((r) => r.user_id);
  return q('SELECT user_id FROM team_members WHERE team_id = ?').all(c.team_id).map((r) => r.user_id);
}
/** @handle, @here (everyone online) and @channel/@everyone (everyone) → notifications. */
function notifyMentions(msg, sender) {
  const body = String(msg.body || '');
  if (!body.includes('@')) return new Set();
  const aud = new Set(audience(msg.channel_id));
  const targets = new Set();
  const handles = [...body.matchAll(/(^|[^\w/])@([a-z0-9_]{2,20})\b/gi)].map((m) => m[2].toLowerCase());
  for (const h of handles) {
    if (h === 'here') for (const u of aud) { if (onlineUsers.has(u)) targets.add(u); }
    else if (h === 'channel' || h === 'everyone') for (const u of aud) targets.add(u);
    else { const u = q('SELECT id FROM users WHERE handle = ?').get(h); if (u && aud.has(u.id)) targets.add(u.id); }
  }
  targets.delete(sender.id);
  for (const u of [...targets].slice(0, 500)) notifyUser(u, 'mention', { actorId: sender.id, channelId: msg.channel_id, messageId: msg.id, body: body.slice(0, 200) });
  return targets;
}

// ---- stories (24 h status)
const STORY_BGS = ['ink', 'sunset', 'ocean', 'mint', 'grape', 'fire', 'mono'];
function storyShape(st, viewerId) {
  const up = st.upload_id ? q('SELECT * FROM uploads WHERE id = ?').get(st.upload_id) : null;
  return { id: st.id, kind: st.kind, url: up ? uploadShape(up).url : null, mime: up?.mime || null, w: up?.w || 0, h: up?.h || 0,
    text: st.text, bg: st.bg, at: st.created_at, expires: st.expires_at,
    viewed: st.user_id === viewerId || !!q('SELECT 1 FROM story_views WHERE story_id = ? AND viewer_id = ?').get(st.id, viewerId),
    views: st.user_id === viewerId ? q('SELECT COUNT(*) AS n FROM story_views WHERE story_id = ?').get(st.id).n : undefined };
}
function storyFeed(userId) {
  const rows = q(`SELECT s.* FROM stories s WHERE s.expires_at > ? AND (s.user_id = ? OR EXISTS (
      SELECT 1 FROM team_members x JOIN team_members y ON x.team_id = y.team_id WHERE x.user_id = ? AND y.user_id = s.user_id))
    ORDER BY s.created_at`).all(now(), userId, userId);
  const by = new Map();
  for (const st of rows) { if (!by.has(st.user_id)) by.set(st.user_id, []); by.get(st.user_id).push(storyShape(st, userId)); }
  const feed = [...by].map(([uid, stories]) => {
    const u = q('SELECT id, handle, name, color, status, avatar_url, github FROM users WHERE id = ?').get(uid);
    return { user: publicUser(u), stories, allViewed: stories.every((x) => x.viewed), latest: stories[stories.length - 1].at };
  });
  return feed.sort((a, b) => (b.user.id === userId) - (a.user.id === userId) || a.allViewed - b.allViewed || b.latest - a.latest);
}
setInterval(() => q('DELETE FROM stories WHERE expires_at < ?').run(Date.now() - 3600e3), 30 * 60 * 1000);

function uploadShape(u) {
  return { id: u.id, name: u.name, mime: u.mime, size: u.size, w: u.w || 0, h: u.h || 0, url: `/files/${u.id}/${encodeURIComponent(u.name)}` };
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
    ? q('SELECT * FROM messages WHERE channel_id = ? AND id < ? AND deleted_at IS NULL AND (thread_root IS NULL OR also_channel = 1) ORDER BY id DESC LIMIT ?').all(channelId, before, limit)
    : q('SELECT * FROM messages WHERE channel_id = ? AND deleted_at IS NULL AND (thread_root IS NULL OR also_channel = 1) ORDER BY id DESC LIMIT ?').all(channelId, limit);
  rows.reverse();
  const reacts = reactionsFor(rows.map((r) => r.id));
  return rows.map((r) => shapeMessage(r, reacts[r.id]));
}
const shapeMessage = (r, reactions = {}) => {
  let files = [];
  if (r.files) { try { files = JSON.parse(r.files); } catch {} }
  let replyTo = null;
  if (r.reply_to) {
    const o = q('SELECT id, user_id, body, files, deleted_at FROM messages WHERE id = ?').get(r.reply_to);
    if (o) replyTo = o.deleted_at ? { id: o.id, deleted: true } : { id: o.id, userId: o.user_id, body: String(o.body || '').slice(0, 160), files: o.files ? (() => { try { return JSON.parse(o.files).length; } catch { return 0; } })() : 0 };
  }
  const pin = q('SELECT pinned_by FROM pins WHERE message_id = ?').get(r.id);
  return { id: r.id, channelId: r.channel_id, userId: r.user_id, body: r.body, kind: r.kind, at: r.created_at, reactions, files,
    editedAt: r.edited_at || null, replyTo, pinnedBy: pin ? pin.pinned_by : null,
    threadRoot: r.thread_root || null, alsoChannel: !!r.also_channel, thread: r.thread_root ? null : threadSummary(r.id),
    threadParent: r.thread_root && r.also_channel ? threadParent(r.thread_root) : undefined };
};
function threadParent(rootId) {
  const p = q('SELECT id, user_id, body, files FROM messages WHERE id = ? AND deleted_at IS NULL').get(rootId);
  return p ? { id: p.id, userId: p.user_id, body: String(p.body || (p.files ? 'Attachment' : '')).slice(0, 120) } : { id: rootId, deleted: true };
}
function threadSummary(rootId) {
  const s = q('SELECT COUNT(*) AS n, MAX(created_at) AS last FROM messages WHERE thread_root = ? AND deleted_at IS NULL').get(rootId);
  if (!s.n) return null;
  const users = q(`SELECT user_id, MAX(id) AS m FROM messages WHERE thread_root = ? AND deleted_at IS NULL GROUP BY user_id ORDER BY m DESC LIMIT 3`).all(rootId).map((r) => r.user_id);
  return { count: s.n, last: s.last, users };
}
/** May this user moderate (delete others' messages in) this channel? Team owners can. */
function canModerate(userId, channelId) {
  const c = channelInfo(channelId);
  return !!c && c.kind !== 'dm' && canManageChannel(userId, c.id);
}

// ---------------------------------------------------------------- HTTP

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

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
    if (p.startsWith('/files/')) return serveUpload(req, res, p);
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
      const preset = AVATARS.includes(b.avatarPreset) ? `/avatars/${b.avatarPreset}.svg` : '';
      const r = q('INSERT INTO users (email, handle, name, pass_hash, salt, color, avatar_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(email, handle, name, hash, salt, color, preset, now());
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

    let m;
    if (await music.route(req, res, url, me, readJson)) return;
    if (await search.route(req, res, url, me, readJson)) return;
    if (await meets.route(req, res, url, me, readJson)) return;
    if (await canvases.route(req, res, url, me, readJson)) return;
    if (await people.route(req, res, url, me, readJson)) return;

    // ---- uploads (attachments, pasted screenshots, profile pictures)
    if (p === '/api/upload' && req.method === 'POST') return handleUpload(req, res, me);

    if (p === '/api/ice' && req.method === 'GET') return send(res, 200, { iceServers: await iceServers(me.id), turn: hasTurn() });

    // ---- push subscriptions
    if (p === '/api/push/key') return send(res, 200, { key: VAPID.publicKey });
    if (p === '/api/push/subscribe' && req.method === 'POST') {
      const sub = (await readJson(req)).subscription || {};
      if (!/^https:\/\//.test(sub.endpoint || '') || !sub.keys?.p256dh || !sub.keys?.auth) return send(res, 400, { error: 'Bad subscription.' });
      q('INSERT OR REPLACE INTO push_subs (endpoint, user_id, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(String(sub.endpoint).slice(0, 1000), me.id, String(sub.keys.p256dh).slice(0, 200), String(sub.keys.auth).slice(0, 100), now());
      return send(res, 200, { ok: true });
    }
    if (p === '/api/push/unsubscribe' && req.method === 'POST') {
      q('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?').run(String((await readJson(req)).endpoint || ''), me.id);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/push/test' && req.method === 'POST') {
      const subs = q('SELECT * FROM push_subs WHERE user_id = ?').all(me.id);
      let sent = 0;
      for (const sub of subs) {
        try { await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify({ title: 'Hack Yap', body: 'Notifications are working.', url: '/app', tag: 'test' })); sent++; }
        catch (e) { if (e.statusCode === 404 || e.statusCode === 410) q('DELETE FROM push_subs WHERE endpoint = ?').run(sub.endpoint); }
      }
      return send(res, 200, { sent });
    }

    // ---- notifications
    if (p === '/api/notifications' && req.method === 'GET') {
      const items = q('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 100').all(me.id).map(notifShape);
      const unread = q('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL').get(me.id).n;
      return send(res, 200, { items, unread });
    }
    if ((m = p.match(/^\/api\/notifications(?:\/(\d+))?$/)) && req.method === 'DELETE') {
      if (m[1]) q('DELETE FROM notifications WHERE id = ? AND user_id = ?').run(Number(m[1]), me.id);
      else q('DELETE FROM notifications WHERE user_id = ?').run(me.id);
      return send(res, 200, { unread: q('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL').get(me.id).n });
    }
    if (p === '/api/notifications/read' && req.method === 'POST') {
      const b = await readJson(req);
      if (Array.isArray(b.ids) && b.ids.length) {
        const ids = b.ids.slice(0, 200).map(Number);
        q(`UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL AND id IN (${ids.map(() => '?').join(',')})`).run(now(), me.id, ...ids);
      } else q('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').run(now(), me.id);
      return send(res, 200, { unread: q('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL').get(me.id).n });
    }

    // ---- stories (24 h status)
    if (p === '/api/stories' && req.method === 'GET') return send(res, 200, { feed: storyFeed(me.id) });
    if (p === '/api/stories' && req.method === 'POST') {
      const b = await readJson(req);
      const kind = ['image', 'video', 'text'].includes(b.kind) ? b.kind : null;
      if (!kind) return send(res, 400, { error: 'Pick a photo, video or text.' });
      const text = String(b.text || '').slice(0, 300);
      let uploadId = null;
      if (kind !== 'text') {
        const up = q('SELECT * FROM uploads WHERE id = ? AND user_id = ?').get(String(b.uploadId || ''), me.id);
        if (!up || !new RegExp(`^${kind}/`).test(up.mime)) return send(res, 400, { error: 'Upload the photo or video first.' });
        uploadId = up.id;
      } else if (!text.trim()) return send(res, 400, { error: 'Write something.' });
      const live = q('SELECT COUNT(*) AS n FROM stories WHERE user_id = ? AND expires_at > ?').get(me.id, now()).n;
      if (live >= 30) return send(res, 429, { error: 'That’s a lot of status. Let some expire first.' });
      const id = crypto.randomBytes(12).toString('hex');
      q('INSERT INTO stories (id, user_id, kind, upload_id, text, bg, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, me.id, kind, uploadId, text, STORY_BGS.includes(b.bg) ? b.bg : 'ink', now(), now() + 24 * 3600e3);
      broadcastToUserTeams(me.id, { t: 'story', userId: me.id });
      return send(res, 200, { story: storyShape(q('SELECT * FROM stories WHERE id = ?').get(id), me.id) });
    }
    let sm;
    if ((sm = p.match(/^\/api\/stories\/([a-f0-9]{24})(\/view|\/viewers)?$/))) {
      const st = q('SELECT * FROM stories WHERE id = ? AND expires_at > ?').get(sm[1], now());
      if (!st || (st.user_id !== me.id && !sharesTeam(me.id, st.user_id))) return send(res, 404, { error: 'That status has expired.' });
      if (sm[2] === '/view' && req.method === 'POST') {
        if (st.user_id !== me.id) q('INSERT OR IGNORE INTO story_views (story_id, viewer_id, at) VALUES (?, ?, ?)').run(st.id, me.id, now());
        return send(res, 200, { ok: true });
      }
      if (sm[2] === '/viewers' && req.method === 'GET') {
        if (st.user_id !== me.id) return send(res, 403, { error: 'Only you can see who viewed your status.' });
        const viewers = q(`SELECT u.id, u.handle, u.name, u.color, u.status, u.avatar_url, u.github, v.at FROM story_views v JOIN users u ON u.id = v.viewer_id
          WHERE v.story_id = ? ORDER BY v.at DESC`).all(st.id).map((u) => ({ user: publicUser(u), at: u.at }));
        return send(res, 200, { viewers });
      }
      if (!sm[2] && req.method === 'DELETE') {
        if (st.user_id !== me.id) return send(res, 403, { error: 'Not yours.' });
        q('DELETE FROM stories WHERE id = ?').run(st.id);
        broadcastToUserTeams(me.id, { t: 'story', userId: me.id });
        return send(res, 200, { ok: true });
      }
    }

    // ---- direct messages
    if (p === '/api/dms' && req.method === 'GET') {
      const ids = q(`SELECT d.channel_id AS id, (SELECT MAX(id) FROM messages WHERE channel_id = d.channel_id) AS lastId, c.created_at
        FROM dm_members d JOIN channels c ON c.id = d.channel_id WHERE d.user_id = ?
          AND (d.hidden_at IS NULL OR EXISTS (SELECT 1 FROM messages x WHERE x.channel_id = d.channel_id AND x.created_at > d.hidden_at AND x.deleted_at IS NULL))
        ORDER BY COALESCE(lastId, 0) DESC, c.created_at DESC`).all(me.id);
      return send(res, 200, { dms: ids.map((r) => dmShape(r.id, me.id)) });
    }
    if (p === '/api/dms' && req.method === 'POST') {
      const b = await readJson(req);
      const others = [...new Set((Array.isArray(b.userIds) ? b.userIds : [b.userId]).map(Number).filter((x) => x && x !== me.id))].slice(0, 9);
      if (!others.length) return send(res, 400, { error: 'Pick someone to message.' });
      for (const o of others) if (!sharesTeam(me.id, o)) return send(res, 403, { error: 'You can only DM people in your teams.' });
      const want = [...others, me.id].sort((a, b2) => a - b2).join(',');
      const existing = q(`SELECT channel_id FROM dm_members GROUP BY channel_id HAVING GROUP_CONCAT(user_id) IS NOT NULL`).all()
        .find((r) => dmMembers(r.channel_id).sort((a, b2) => a - b2).join(',') === want);
      let id = existing?.channel_id;
      if (!id) {
        id = Number(q('INSERT INTO channels (team_id, name, topic, kind, created_at) VALUES (?, ?, ?, ?, ?)').run(DM_TEAM, '', '', 'dm', now()).lastInsertRowid);
        const ins = q('INSERT INTO dm_members (channel_id, user_id, last_read) VALUES (?, ?, ?)');
        for (const u of [...others, me.id]) ins.run(id, u, now());
      }
      q('UPDATE dm_members SET hidden_at = NULL WHERE channel_id = ? AND user_id = ?').run(id, me.id);
      for (const u of [...others, me.id]) for (const c of conns.values()) if (c.user.id === u) emit(c.ws, { t: 'dm', dm: dmShape(id, u) });
      return send(res, 200, { dm: dmShape(id, me.id) });
    }
    if ((m = p.match(/^\/api\/dms\/(\d+)$/)) && req.method === 'DELETE') {
      const id = Number(m[1]);
      if (!q('SELECT 1 FROM dm_members WHERE channel_id = ? AND user_id = ?').get(id, me.id)) return send(res, 404, { error: 'No such conversation.' });
      q('UPDATE dm_members SET hidden_at = ? WHERE channel_id = ? AND user_id = ?').run(now(), id, me.id);
      return send(res, 200, { ok: true });
    }
    if ((m = p.match(/^\/api\/channels\/(\d+)\/read$/)) && req.method === 'POST') {
      const at = Number((await readJson(req)).at) || now();
      q('UPDATE dm_members SET last_read = ? WHERE channel_id = ? AND user_id = ?').run(Math.min(at, now()), Number(m[1]), me.id);
      return send(res, 200, { ok: true });
    }
    if ((m = p.match(/^\/api\/channels\/(\d+)\/files$/)) && req.method === 'GET') {
      const ch = Number(m[1]);
      if (!channelAccess(me.id, ch)) return send(res, 403, { error: 'No access.' });
      const rows = q(`SELECT * FROM messages WHERE channel_id = ? AND deleted_at IS NULL AND (files != '' OR body LIKE '%http%') ORDER BY id DESC LIMIT 300`).all(ch);
      const files = [], links = [], seen = new Set();
      for (const r of rows) {
        const sm = shapeMessage(r);
        for (const f of sm.files || []) files.push({ ...f, messageId: r.id, userId: r.user_id, at: r.created_at });
        for (const u of String(r.body || '').match(/https?:\/\/[^\s<>()]+/g) || []) {
          const url = u.replace(/[.,;:!?'"\]]+$/, '');
          if (seen.has(url)) continue; seen.add(url);
          links.push({ url, messageId: r.id, userId: r.user_id, at: r.created_at });
        }
      }
      return send(res, 200, { files: files.slice(0, 150), links: links.slice(0, 150) });
    }
    if (p === '/api/threads' && req.method === 'GET') {
      // threads I started or replied in, newest activity first
      const roots = q(`SELECT r.*, MAX(x.created_at) AS last_at FROM messages x JOIN messages r ON r.id = x.thread_root
        WHERE x.deleted_at IS NULL AND r.deleted_at IS NULL AND (r.user_id = ? OR r.id IN (SELECT thread_root FROM messages WHERE user_id = ? AND thread_root IS NOT NULL))
        GROUP BY r.id ORDER BY last_at DESC LIMIT 60`).all(me.id, me.id).filter((r) => channelAccess(me.id, r.channel_id));
      return send(res, 200, { threads: roots.map((r) => {
        const ch = channelInfo(r.channel_id);
        const last = q('SELECT * FROM messages WHERE thread_root = ? AND deleted_at IS NULL ORDER BY id DESC LIMIT 2').all(r.id).reverse();
        const cn = q('SELECT name FROM channels WHERE id = ?').get(r.channel_id)?.name;
        return { root: shapeMessage(r), last: last.map((x) => shapeMessage(x)), lastAt: r.last_at, dm: ch.kind === 'dm', teamId: ch.kind === 'dm' ? null : ch.team_id, channelName: ch.kind === 'dm' ? null : cn };
      }) });
    }
    if ((m = p.match(/^\/api\/channels\/(\d+)\/pins$/)) && req.method === 'GET') {
      const ch = Number(m[1]);
      if (!channelAccess(me.id, ch)) return send(res, 403, { error: 'No access.' });
      const rows = q(`SELECT ms.*, p.pinned_by, p.at AS pinned_at FROM pins p JOIN messages ms ON ms.id = p.message_id WHERE p.channel_id = ? AND ms.deleted_at IS NULL ORDER BY p.at DESC LIMIT 100`).all(ch);
      return send(res, 200, { pins: rows.map((r) => ({ ...shapeMessage(r), pinnedAt: r.pinned_at })) });
    }
    if (p === '/api/saved' && req.method === 'GET') {
      const rows = q(`SELECT ms.*, s.at AS saved_at FROM saved s JOIN messages ms ON ms.id = s.message_id WHERE s.user_id = ? AND ms.deleted_at IS NULL ORDER BY s.at DESC LIMIT 200`).all(me.id)
        .filter((r) => channelAccess(me.id, r.channel_id));
      return send(res, 200, { saved: rows.map((r) => {
        const ch = channelInfo(r.channel_id);
        return { ...shapeMessage(r), savedAt: r.saved_at, dm: ch.kind === 'dm', teamId: ch.kind === 'dm' ? null : ch.team_id,
          channelName: ch.kind === 'dm' ? null : q('SELECT name FROM channels WHERE id = ?').get(ch.id).name, user: publicUser(q('SELECT * FROM users WHERE id = ?').get(r.user_id)) };
      }) });
    }
    if (p === '/api/saved' && req.method === 'POST') {
      const id = Number((await readJson(req)).messageId);
      const msg = q('SELECT id, channel_id FROM messages WHERE id = ? AND deleted_at IS NULL').get(id);
      if (!msg || !channelAccess(me.id, msg.channel_id)) return send(res, 404, { error: 'Message not found.' });
      const had = q('SELECT 1 FROM saved WHERE user_id = ? AND message_id = ?').get(me.id, id);
      if (had) q('DELETE FROM saved WHERE user_id = ? AND message_id = ?').run(me.id, id);
      else q('INSERT INTO saved (user_id, message_id, at) VALUES (?, ?, ?)').run(me.id, id, now());
      return send(res, 200, { saved: !had });
    }
    if (p === '/api/saved/ids' && req.method === 'GET') {
      return send(res, 200, { ids: q('SELECT message_id FROM saved WHERE user_id = ?').all(me.id).map((r) => r.message_id) });
    }

    if (p === '/api/me' && req.method === 'GET') return send(res, 200, { user: { ...publicUser(me), email: me.email }, teams: teamsFor(me.id) });

    if (p === '/api/me' && req.method === 'DELETE') {
      const b = await readJson(req);
      const full = q('SELECT * FROM users WHERE id = ?').get(me.id);
      if (!checkPassword(String(b.password || ''), full.salt, full.pass_hash)) return send(res, 401, { error: 'That password isn’t right.' });
      for (const t of teamsFor(me.id)) {
        const owners = q(`SELECT COUNT(*) AS n FROM team_members WHERE team_id = ? AND role = 'owner'`).get(t.id).n;
        const others = q('SELECT COUNT(*) AS n FROM team_members WHERE team_id = ? AND user_id != ?').get(t.id, me.id).n;
        if (t.role === 'owner' && owners <= 1 && others > 0) return send(res, 400, { error: `You’re the only owner of ${t.name}. Make someone else an owner or delete it first.` });
      }
      for (const [cid, c] of conns) if (c.user.id === me.id) { if (c.call) leaveCall(cid); }
      const solo = teamsFor(me.id).filter((t) => q('SELECT COUNT(*) AS n FROM team_members WHERE team_id = ?').get(t.id).n === 1).map((t) => t.id);
      const pw = hashPassword(crypto.randomBytes(24).toString('hex'));
      db.exec('BEGIN');
      try {
        for (const t of solo) q('DELETE FROM teams WHERE id = ?').run(t);
        q('DELETE FROM team_members WHERE user_id = ?').run(me.id);
        for (const tbl of ['sessions', 'stories', 'push_subs', 'notifications', 'saved', 'channel_members', 'channel_managers', 'member_badges'])
          try { q(`DELETE FROM ${tbl} WHERE user_id = ?`).run(me.id); } catch {}
        try { q('DELETE FROM user_profiles WHERE user_id = ?').run(me.id); } catch {}
        q(`UPDATE users SET name = 'Deleted user', handle = ?, email = ?, status = '', avatar_url = '', github = '', bio = '', location = '', website = '', github_id = NULL, banner = '', pass_hash = ?, salt = ? WHERE id = ?`)
          .run(`deleted-${me.id}`, `deleted-${me.id}@deleted.invalid`, pw.hash, pw.salt, me.id);
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); console.error('account delete', e); return send(res, 500, { error: 'Couldn’t delete your account.' }); }
      for (const c of conns.values()) if (c.user.id === me.id) try { c.ws.close(); } catch {}
      res.setHeader('Set-Cookie', 'freq_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax');
      return send(res, 200, { ok: true });
    }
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
      if ('useGithubAvatar' in b && !b.useGithubAvatar && String(next.avatar_url || '').includes('githubusercontent')) next.avatar_url = '';
      if (b.avatarUpload) {
        const u = q('SELECT * FROM uploads WHERE id = ? AND user_id = ?').get(String(b.avatarUpload), me.id);
        if (!u || !/^image\/(png|jpeg|webp|gif)$/.test(u.mime)) return send(res, 400, { error: 'Profile pictures must be PNG, JPG, WebP or GIF.' });
        next.avatar_url = uploadShape(u).url;
      }
      if (b.removeAvatar) next.avatar_url = '';
      if (b.avatarPreset !== undefined) {
        if (!AVATARS.includes(b.avatarPreset)) return send(res, 400, { error: 'Pick one of the characters.' });
        next.avatar_url = `/avatars/${b.avatarPreset}.svg`;
      }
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

    if ((m = p.match(/^\/api\/teams\/(\d+)$/)) && req.method === 'GET') {
      const teamId = Number(m[1]);
      if (!isMember(teamId, me.id)) return send(res, 403, { error: 'Not in this team.' });
      const channels = q(`SELECT id, name, topic, icon, is_private, created_by FROM channels WHERE team_id = ? AND kind != 'dm'
        AND (is_private = 0 OR id IN (SELECT channel_id FROM channel_members WHERE user_id = ?)) ORDER BY id`).all(teamId, me.id).map(chShape);
      const members = q(`SELECT u.id, u.handle, u.name, u.color, u.status, u.avatar_url, u.github, m.role FROM team_members m JOIN users u ON u.id = m.user_id WHERE m.team_id = ? ORDER BY u.name`).all(teamId)
        .map((u) => ({ ...publicUser(u), role: u.role, online: onlineUsers.has(u.id) }));
      const calls = {};
      for (const c of channels) if (callRooms.get(c.id)?.size) calls[c.id] = callMembers(c.id);
      const bs = badgeState(teamId);
      for (const u of members) u.badges = bs.assigned[u.id] || [];
      return send(res, 200, { channels, members, calls, badges: bs.badges, serverNow: now() });
    }
    if ((m = p.match(/^\/api\/teams\/(\d+)\/channels$/)) && req.method === 'POST') {
      const teamId = Number(m[1]);
      if (!isMember(teamId, me.id)) return send(res, 403, { error: 'Not in this team.' });
      const b = await readJson(req);
      const name = String(b.name || '').trim().toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
      if (!name) return send(res, 400, { error: 'Name the channel.' });
      const priv = !!b.private;
      const r = q('INSERT INTO channels (team_id, name, topic, is_private, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(teamId, name, String(b.topic || '').slice(0, 120), priv ? 1 : 0, me.id, now());
      const id = Number(r.lastInsertRowid);
      if (priv) {
        const ins = q('INSERT OR IGNORE INTO channel_members (channel_id, user_id, added_at) VALUES (?, ?, ?)');
        for (const u of new Set([me.id, ...(Array.isArray(b.memberIds) ? b.memberIds.map(Number) : [])])) if (isMember(teamId, u)) ins.run(id, u, now());
      }
      const channel = chShape(q('SELECT * FROM channels WHERE id = ?').get(id));
      if (priv) for (const u of audience(id)) emitUser(u, { t: 'channel', teamId, channel });
      else broadcastTeam(teamId, { t: 'channel', teamId, channel });
      return send(res, 200, { ok: true, channel });
    }
    if ((m = p.match(/^\/api\/channels\/(\d+)$/)) && (req.method === 'PATCH' || req.method === 'DELETE')) {
      const ch = q('SELECT * FROM channels WHERE id = ?').get(Number(m[1]));
      if (!ch || ch.kind === 'dm' || !channelAccess(me.id, ch.id)) return send(res, 404, { error: 'No such channel.' });
      if (!canManageChannel(me.id, ch.id)) return send(res, 403, { error: 'Only the channel creator or a workspace owner can change this.' });
      const before = new Set(audience(ch.id));
      if (req.method === 'DELETE') {
        if (ch.id === firstChannel(ch.team_id)) return send(res, 400, { error: 'The first channel can’t be deleted.' });
        for (const u of before) emitUser(u, { t: 'channel.removed', teamId: ch.team_id, channelId: ch.id });
        kickFromChannel(ch.id, () => true);
        q('DELETE FROM channels WHERE id = ?').run(ch.id);
        return send(res, 200, { ok: true });
      }
      const b = await readJson(req);
      const next = { name: ch.name, topic: ch.topic, icon: ch.icon, is_private: ch.is_private };
      if ('name' in b) { const n = String(b.name || '').trim().toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30); if (!n) return send(res, 400, { error: 'Name the channel.' }); next.name = n; }
      if ('topic' in b) next.topic = String(b.topic || '').slice(0, 120);
      if (b.iconUpload) {
        const u = q('SELECT * FROM uploads WHERE id = ? AND user_id = ?').get(String(b.iconUpload), me.id);
        if (!u || !/^image\/(png|jpeg|webp|gif)$/.test(u.mime)) return send(res, 400, { error: 'Icons must be PNG, JPG, WebP or GIF.' });
        next.icon = uploadShape(u).url;
      }
      if (b.removeIcon) next.icon = '';
      if ('private' in b) {
        if (b.private && ch.id === firstChannel(ch.team_id)) return send(res, 400, { error: 'The first channel stays public so everyone has somewhere to land.' });
        next.is_private = b.private ? 1 : 0;
        if (b.private && !ch.is_private) {
          q('DELETE FROM channel_members WHERE channel_id = ?').run(ch.id);
          const ins = q('INSERT OR IGNORE INTO channel_members (channel_id, user_id, added_at) VALUES (?, ?, ?)');
          for (const u of new Set([me.id, ...(Array.isArray(b.memberIds) ? b.memberIds.map(Number) : [])])) if (isMember(ch.team_id, u)) ins.run(ch.id, u, now());
        }
      }
      q('UPDATE channels SET name = ?, topic = ?, icon = ?, is_private = ? WHERE id = ?').run(next.name, next.topic, next.icon, next.is_private, ch.id);
      syncChannelAudience(ch.id, before);
      return send(res, 200, { ok: true, channel: chShape(q('SELECT * FROM channels WHERE id = ?').get(ch.id)) });
    }
    if ((m = p.match(/^\/api\/channels\/(\d+)\/members$/)) && req.method === 'GET') {
      const ch = channelInfo(Number(m[1]));
      if (!ch || !channelAccess(me.id, ch.id)) return send(res, 404, { error: 'No such channel.' });
      const ids = audience(ch.id);
      const users = ids.length ? q(`SELECT id, handle, name, color, status, avatar_url, github FROM users WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY name`).all(...ids) : [];
      return send(res, 200, { private: !!ch.is_private, members: users.map((u) => ({ ...publicUser(u), online: onlineUsers.has(u.id) })), canManage: canManageChannel(me.id, ch.id) });
    }
    if ((m = p.match(/^\/api\/channels\/(\d+)\/members(?:\/(\d+))?$/)) && (req.method === 'POST' || req.method === 'DELETE')) {
      const ch = channelInfo(Number(m[1]));
      if (!ch || ch.kind === 'dm' || !channelAccess(me.id, ch.id)) return send(res, 404, { error: 'No such channel.' });
      if (!ch.is_private) return send(res, 400, { error: 'Public channels include everyone in the workspace.' });
      const before = new Set(audience(ch.id));
      if (req.method === 'POST') {
        const ids = (await readJson(req)).userIds;
        const ins = q('INSERT OR IGNORE INTO channel_members (channel_id, user_id, added_at) VALUES (?, ?, ?)');
        for (const u of (Array.isArray(ids) ? ids.map(Number) : [])) if (isMember(ch.team_id, u)) ins.run(ch.id, u, now());
      }
      if (req.method === 'DELETE') {
        const target = Number(m[2]);
        if (target !== me.id && !canManageChannel(me.id, ch.id)) return send(res, 403, { error: 'Only the channel creator or a workspace owner can remove people.' });
        q('DELETE FROM channel_members WHERE channel_id = ? AND user_id = ?').run(ch.id, target);
      }
      syncChannelAudience(ch.id, before);
      return send(res, 200, { ok: true, members: audience(ch.id).length });
    }

    // ---- workspace settings, members, discovery
    if ((m = p.match(/^\/api\/teams\/(\d+)$/)) && req.method === 'PATCH') {
      const teamId = Number(m[1]);
      if (!teamAdmin(teamId, me.id)) return send(res, 403, { error: 'Only workspace owners and admins can change this.' });
      const b = await readJson(req);
      const t = q('SELECT * FROM teams WHERE id = ?').get(teamId);
      const next = { name: t.name, description: t.description, icon: t.icon, visibility: t.visibility, invite_code: t.invite_code };
      if ('name' in b) { const n = String(b.name || '').trim().slice(0, 40); if (!n) return send(res, 400, { error: 'Name your workspace.' }); next.name = n; }
      if ('description' in b) next.description = String(b.description || '').slice(0, 200);
      if ('visibility' in b) next.visibility = b.visibility === 'public' ? 'public' : 'invite';
      if (b.iconUpload) {
        const u = q('SELECT * FROM uploads WHERE id = ? AND user_id = ?').get(String(b.iconUpload), me.id);
        if (!u || !/^image\/(png|jpeg|webp|gif)$/.test(u.mime)) return send(res, 400, { error: 'Icons must be PNG, JPG, WebP or GIF.' });
        next.icon = uploadShape(u).url;
      }
      if (b.removeIcon) next.icon = '';
      if (b.resetInvite) next.invite_code = inviteCode();
      q('UPDATE teams SET name = ?, description = ?, icon = ?, visibility = ?, invite_code = ? WHERE id = ?').run(next.name, next.description, next.icon, next.visibility, next.invite_code, teamId);
      const team = { id: teamId, name: next.name, description: next.description, icon: next.icon, visibility: next.visibility, color: t.color, invite: next.invite_code };
      broadcastTeam(teamId, { t: 'team', team });
      return send(res, 200, { ok: true, team });
    }
    if ((m = p.match(/^\/api\/teams\/(\d+)$/)) && req.method === 'DELETE') {
      const teamId = Number(m[1]);
      const t = q('SELECT * FROM teams WHERE id = ?').get(teamId);
      if (!t || t.invite_code === '__dm__' || !isMember(teamId, me.id)) return send(res, 404, { error: 'No such workspace.' });
      if (!teamOwner(teamId, me.id)) return send(res, 403, { error: 'Only owners can delete a workspace.' });
      if (String((await readJson(req)).confirm || '').trim() !== t.name) return send(res, 400, { error: 'Type the workspace name exactly to confirm.' });
      const chans = q('SELECT id FROM channels WHERE team_id = ?').all(teamId).map((r) => r.id);
      for (const ch of chans) kickFromChannel(ch, () => true);
      const members = q('SELECT user_id FROM team_members WHERE team_id = ?').all(teamId).map((r) => r.user_id);
      db.exec('BEGIN');
      try {
        if (chans.length) {
          const qs = chans.map(() => '?').join(',');
          q(`DELETE FROM notifications WHERE channel_id IN (${qs})`).run(...chans);
          q(`DELETE FROM pins WHERE channel_id IN (${qs})`).run(...chans);
          q(`DELETE FROM saved WHERE message_id IN (SELECT id FROM messages WHERE channel_id IN (${qs}))`).run(...chans);
        }
        q('DELETE FROM teams WHERE id = ?').run(teamId);
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); console.error('team delete', e); return send(res, 500, { error: 'Couldn’t delete that workspace.' }); }
      for (const c of conns.values()) if (members.includes(c.user.id)) { c.teams.delete(teamId); emit(c.ws, { t: 'team.removed', teamId, deleted: true }); }
      return send(res, 200, { ok: true });
    }
    if ((m = p.match(/^\/api\/teams\/(\d+)\/members\/(\d+)$/)) && (req.method === 'DELETE' || req.method === 'PATCH')) {
      const teamId = Number(m[1]), target = Number(m[2]);
      if (!isMember(teamId, me.id) || !isMember(teamId, target)) return send(res, 404, { error: 'Not in this workspace.' });
      const owners = q(`SELECT COUNT(*) AS n FROM team_members WHERE team_id = ? AND role = 'owner'`).get(teamId).n;
      const targetOwner = teamOwner(teamId, target);
      if (req.method === 'PATCH') {
        const want = String((await readJson(req)).role || '');
        const role = ['owner', 'admin', 'member'].includes(want) ? want : 'member';
        const iOwn = teamOwner(teamId, me.id), iAdmin = teamAdmin(teamId, me.id);
        // owners can set anything; admins can only move members <-> admins
        if (!iOwn && !(iAdmin && role !== 'owner' && !targetOwner)) return send(res, 403, { error: 'Only owners can change that role.' });
        if (role !== 'owner' && targetOwner && owners <= 1) return send(res, 400, { error: 'A workspace needs at least one owner.' });
        q('UPDATE team_members SET role = ? WHERE team_id = ? AND user_id = ?').run(role, teamId, target);
        broadcastTeam(teamId, { t: 'role', teamId, userId: target, role });
        return send(res, 200, { ok: true });
      }
      if (target !== me.id) {
        const tr = roleOf(teamId, target);
        if (!teamAdmin(teamId, me.id)) return send(res, 403, { error: 'Only owners and admins can remove people.' });
        if (tr !== 'member' && !teamOwner(teamId, me.id)) return send(res, 403, { error: 'Only owners can remove admins and owners.' });
      }
      if (targetOwner && owners <= 1) return send(res, 400, { error: target === me.id ? 'Make someone else an owner before you leave.' : 'Can’t remove the last owner.' });
      const chans = q(`SELECT id FROM channels WHERE team_id = ?`).all(teamId).map((r) => r.id);
      for (const ch of chans) kickFromChannel(ch, (u) => u === target);
      q('DELETE FROM team_members WHERE team_id = ? AND user_id = ?').run(teamId, target);
      q('DELETE FROM member_badges WHERE team_id = ? AND user_id = ?').run(teamId, target);
      if (chans.length) q(`DELETE FROM channel_managers WHERE user_id = ? AND channel_id IN (${chans.map(() => '?').join(',')})`).run(target, ...chans);
      if (chans.length) q(`DELETE FROM channel_members WHERE user_id = ? AND channel_id IN (${chans.map(() => '?').join(',')})`).run(target, ...chans);
      for (const c of conns.values()) if (c.user.id === target) { c.teams.delete(teamId); emit(c.ws, { t: 'team.removed', teamId }); }
      broadcastTeam(teamId, { t: 'member.removed', teamId, userId: target });
      return send(res, 200, { ok: true });
    }
    if ((m = p.match(/^\/api\/channels\/(\d+)\/managers\/(\d+)$/)) && (req.method === 'POST' || req.method === 'DELETE')) {
      const ch = q('SELECT * FROM channels WHERE id = ?').get(Number(m[1])), target = Number(m[2]);
      if (!ch || ch.kind === 'dm' || !channelAccess(me.id, ch.id)) return send(res, 404, { error: 'No such channel.' });
      if (!canManageChannel(me.id, ch.id)) return send(res, 403, { error: 'Only channel managers can do that.' });
      if (req.method === 'POST') {
        if (!channelAccess(target, ch.id)) return send(res, 400, { error: 'They need to be in the channel first.' });
        q('INSERT OR IGNORE INTO channel_managers (channel_id, user_id, added_by, added_at) VALUES (?, ?, ?, ?)').run(ch.id, target, me.id, now());
        if (target !== me.id) notifyUser(target, 'manager', { actorId: me.id, channelId: ch.id, body: `made you a channel manager of #${ch.name}` });
      } else {
        if (ch.created_by === target && target !== me.id && !teamAdmin(ch.team_id, me.id)) return send(res, 403, { error: 'Only admins can remove the channel creator as a manager.' });
        q('DELETE FROM channel_managers WHERE channel_id = ? AND user_id = ?').run(ch.id, target);
        if (ch.created_by === target) q('UPDATE channels SET created_by = NULL WHERE id = ?').run(ch.id);
      }
      const channel = chShape(q('SELECT * FROM channels WHERE id = ?').get(ch.id));
      for (const u of audience(ch.id)) emitUser(u, { t: 'channel', teamId: ch.team_id, channel, updated: true });
      return send(res, 200, { ok: true, channel });
    }
    if ((m = p.match(/^\/api\/teams\/(\d+)\/badges(?:\/(\d+))?$/)) && ['GET', 'POST', 'PATCH', 'DELETE'].includes(req.method)) {
      const teamId = Number(m[1]), bid = m[2] ? Number(m[2]) : null;
      if (!isMember(teamId, me.id)) return send(res, 404, { error: 'Not in this workspace.' });
      if (req.method === 'GET') return send(res, 200, badgeState(teamId));
      if (!teamAdmin(teamId, me.id)) return send(res, 403, { error: 'Only owners and admins can manage badges.' });
      const b = req.method === 'DELETE' ? {} : await readJson(req);
      const label = String(b.label || '').trim().slice(0, 24);
      const emoji = /^[a-z][a-zA-Z0-9]{0,23}$/.test(String(b.icon || '')) ? String(b.icon) : ''; // an SVG icon key, never an emoji
      const color = /^#[0-9a-f]{6}$/i.test(String(b.color || '')) ? String(b.color) : BADGE_COLORS[0];
      if (req.method === 'POST') {
        if (!label) return send(res, 400, { error: 'Give the badge a name.' });
        if (q('SELECT COUNT(*) AS n FROM team_badges WHERE team_id = ?').get(teamId).n >= 30) return send(res, 400, { error: 'That’s a lot of badges. Remove one first.' });
        q('INSERT INTO team_badges (team_id, label, emoji, color, created_at) VALUES (?, ?, ?, ?, ?)').run(teamId, label, emoji, color, now());
      } else {
        const badge = bid && q('SELECT * FROM team_badges WHERE id = ? AND team_id = ?').get(bid, teamId);
        if (!badge) return send(res, 404, { error: 'No such badge.' });
        if (req.method === 'DELETE') q('DELETE FROM team_badges WHERE id = ?').run(bid);
        else q('UPDATE team_badges SET label = ?, emoji = ?, color = ? WHERE id = ?').run(label || badge.label, 'icon' in b ? emoji : badge.emoji, b.color ? color : badge.color, bid);
      }
      const st = badgeState(teamId);
      broadcastTeam(teamId, { t: 'badges', teamId, ...st });
      return send(res, 200, st);
    }
    if ((m = p.match(/^\/api\/teams\/(\d+)\/members\/(\d+)\/badges$/)) && req.method === 'PUT') {
      const teamId = Number(m[1]), target = Number(m[2]);
      if (!isMember(teamId, me.id) || !isMember(teamId, target)) return send(res, 404, { error: 'Not in this workspace.' });
      if (!teamAdmin(teamId, me.id)) return send(res, 403, { error: 'Only owners and admins can give badges.' });
      const ids = (await readJson(req)).badgeIds;
      const valid = new Set(q('SELECT id FROM team_badges WHERE team_id = ?').all(teamId).map((r) => r.id));
      const before = new Set(q('SELECT badge_id FROM member_badges WHERE team_id = ? AND user_id = ?').all(teamId, target).map((r) => r.badge_id));
      q('DELETE FROM member_badges WHERE team_id = ? AND user_id = ?').run(teamId, target);
      const ins = q('INSERT OR IGNORE INTO member_badges (team_id, user_id, badge_id) VALUES (?, ?, ?)');
      const added = [];
      for (const id of (Array.isArray(ids) ? ids.map(Number) : []).slice(0, 6)) if (valid.has(id)) { ins.run(teamId, target, id); if (!before.has(id)) added.push(id); }
      if (added.length && target !== me.id) {
        const lb = q(`SELECT label FROM team_badges WHERE id IN (${added.map(() => '?').join(',')})`).all(...added).map((x) => `the ${x.label} badge`).join(', ');
        notifyUser(target, 'badge', { actorId: me.id, body: `gave you ${lb}` });
      }
      const st = badgeState(teamId);
      broadcastTeam(teamId, { t: 'badges', teamId, ...st });
      return send(res, 200, st);
    }
    if (p === '/api/teams/discover' && req.method === 'GET') {
      const term = `%${String(url.searchParams.get('q') || '').trim().slice(0, 60).replace(/[%_]/g, '')}%`;
      const rows = q(`SELECT t.id, t.name, t.description, t.icon, t.color, COUNT(tm.user_id) AS members,
          MAX(CASE WHEN tm.user_id = ? THEN 1 ELSE 0 END) AS joined
        FROM teams t LEFT JOIN team_members tm ON tm.team_id = t.id
        WHERE t.visibility = 'public' AND t.invite_code != '__dm__' AND (t.name LIKE ? OR t.description LIKE ?)
        GROUP BY t.id ORDER BY members DESC, t.created_at DESC LIMIT 40`).all(me.id, term, term);
      return send(res, 200, { teams: rows.map((r) => ({ ...r, joined: !!r.joined })) });
    }
    if ((m = p.match(/^\/api\/teams\/(\d+)\/join$/)) && req.method === 'POST') {
      const t = q(`SELECT id, name, visibility FROM teams WHERE id = ?`).get(Number(m[1]));
      if (!t || t.visibility !== 'public') return send(res, 404, { error: 'That workspace is invite-only.' });
      if (!isMember(t.id, me.id)) {
        q('INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(t.id, me.id, 'member', now());
        joinTeamSockets(me.id, t.id);
        broadcastTeam(t.id, { t: 'member', teamId: t.id, user: publicUser(me), online: true });
      }
      return send(res, 200, { ok: true, teamId: t.id, name: t.name });
    }

    // ---- threads
    if ((m = p.match(/^\/api\/messages\/(\d+)\/thread$/)) && req.method === 'GET') {
      const root = q('SELECT * FROM messages WHERE id = ? AND deleted_at IS NULL').get(Number(m[1]));
      if (!root || !channelAccess(me.id, root.channel_id)) return send(res, 404, { error: 'Thread not found.' });
      const rows = q('SELECT * FROM messages WHERE thread_root = ? AND deleted_at IS NULL ORDER BY id').all(root.id);
      const reacts = reactionsFor([root.id, ...rows.map((r) => r.id)]);
      return send(res, 200, { root: shapeMessage(root, reacts[root.id]), replies: rows.map((r) => shapeMessage(r, reacts[r.id])) });
    }
    if ((m = p.match(/^\/api\/channels\/(\d+)\/messages$/)) && req.method === 'GET') {
      const channelId = Number(m[1]);
      if (!channelAccess(me.id, channelId)) return send(res, 403, { error: 'No access.' });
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
const pingTimes = new Map();

const github = require('./github')({ now });
const moduleApi = () => ({ db, q, now, publicUser, channelInfo, channelAccess, audience, dmMembers, teamsFor, sharesTeam, uploadShape,
  notifyUser, pushTo, broadcastChannel, broadcastTeam, emit, conns, onlineUsers });
const music = require('./music')({ db, dataDir: DATA_DIR, now, q, teamsFor, channelTeam, conns, emit, broadcastTeam, channelAccess, broadcastChannel });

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
function emitUser(userId, obj) { for (const c of conns.values()) if (c.user.id === userId) emit(c.ws, obj); }
/** Remove matching users from a channel's call (used when they lose access). */
function kickFromChannel(channelId, match) {
  for (const [cid, c] of conns) if (c.call === channelId && match(c.user.id)) { leaveCall(cid); emit(c.ws, { t: 'toast', text: 'You no longer have access to that channel.' }); }
}
/** After a privacy / membership change: tell newcomers about the channel, tell leavers it's gone. */
function syncChannelAudience(channelId, before) {
  const ch = q('SELECT * FROM channels WHERE id = ?').get(channelId);
  const after = new Set(audience(channelId));
  const shape = chShape(ch);
  for (const u of after) emitUser(u, { t: 'channel', teamId: ch.team_id, channel: shape, updated: true });
  for (const u of before) if (!after.has(u)) emitUser(u, { t: 'channel.removed', teamId: ch.team_id, channelId });
  kickFromChannel(channelId, (u) => !after.has(u));
}
/** Send to everyone who can see a channel: its team, or the people in a DM. */
function broadcastChannel(channelId, obj, exceptCid) {
  const c = channelInfo(channelId);
  if (!c) return;
  if (c.kind !== 'dm' && !c.is_private) return broadcastTeam(c.team_id, obj, exceptCid);
  const ids = new Set(audience(c.id)), s = JSON.stringify(obj);
  for (const [cid, cn] of conns) if (cid !== exceptCid && ids.has(cn.user.id) && cn.ws.readyState === 1) cn.ws.send(s);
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
    try { canvases.leaveAll?.(cid); } catch {}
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
  const info = channelInfo(channelId);
  if (!c || !info || !channelAccess(c.user.id, info.id)) return null;
  const dm = info.kind === 'dm';
  return { c, teamId: dm ? null : info.team_id, channelId: info.id, dm };
}

function handle(cid, m) {
  const conn = conns.get(cid);
  if (!conn) return;
  const me = conn.user;
  if (music.handleWs(cid, m)) return;
  if (callx.handleWs(cid, m)) return;
  if (canvases.handleWs(cid, m)) return;

  switch (m.t) {
    case 'msg': {
      const a = access(cid, m.channelId); if (!a) return;
      const body = String(m.body || '').slice(0, 8000);
      const files = (Array.isArray(m.files) ? m.files : []).slice(0, 10)
        .map((id) => q('SELECT * FROM uploads WHERE id = ? AND user_id = ?').get(String(id), me.id)).filter(Boolean).map(uploadShape);
      if (!body.trim() && !files.length) return;
      const parent = Number(m.replyTo) ? q('SELECT id FROM messages WHERE id = ? AND channel_id = ? AND deleted_at IS NULL').get(Number(m.replyTo), a.channelId) : null;
      const troot = Number(m.threadRoot) ? q('SELECT id, user_id FROM messages WHERE id = ? AND channel_id = ? AND deleted_at IS NULL AND thread_root IS NULL').get(Number(m.threadRoot), a.channelId) : null;
      if (Number(m.threadRoot) && !troot) return;
      const r = q('INSERT INTO messages (channel_id, user_id, body, kind, files, reply_to, thread_root, also_channel, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(a.channelId, me.id, body, 'text', files.length ? JSON.stringify(files) : '', parent ? parent.id : null, troot ? troot.id : null, troot && m.alsoChannel ? 1 : 0, now());
      const msg = shapeMessage(q('SELECT * FROM messages WHERE id = ?').get(Number(r.lastInsertRowid)));
      if (a.dm) {
        q('UPDATE dm_members SET last_read = ? WHERE channel_id = ? AND user_id = ?').run(now(), a.channelId, me.id);
        for (const u of dmMembers(a.channelId)) if (u !== me.id) pushTo(u, { title: me.name, body: body || 'Attachment', tag: `dm${a.channelId}`,
          icon: me.avatar_url || '/icons/icon-192.png', url: `/app?open=${a.channelId}`, renotify: true });
      }
      broadcastChannel(a.channelId, { t: 'msg', message: msg, nonce: m.nonce, teamId: a.teamId, dm: a.dm });
      const mentioned = notifyMentions(q('SELECT * FROM messages WHERE id = ?').get(msg.id), me) || new Set();
      if (troot) {
        broadcastChannel(a.channelId, { t: 'thread', channelId: a.channelId, rootId: troot.id, thread: threadSummary(troot.id) });
        const people = new Set([troot.user_id, ...q('SELECT DISTINCT user_id FROM messages WHERE thread_root = ? AND deleted_at IS NULL').all(troot.id).map((x) => x.user_id)]);
        people.delete(me.id);
        for (const u of people) if (!mentioned.has(u) && channelAccess(u, a.channelId))
          notifyUser(u, 'thread', { actorId: me.id, channelId: a.channelId, messageId: troot.id, body: String(body || 'Attachment').slice(0, 180) });
      }
      if (parent) {
        const pa = q('SELECT m.user_id, u.handle FROM messages m JOIN users u ON u.id = m.user_id WHERE m.id = ?').get(parent.id);
        const alreadyMentioned = pa && new RegExp(`(^|[^\\w/])@${pa.handle}\\b`, 'i').test(body);
        if (pa && pa.user_id !== me.id && !alreadyMentioned)
          notifyUser(pa.user_id, 'mention', { actorId: me.id, channelId: a.channelId, messageId: msg.id, body: `Replied: ${String(body || 'Attachment').slice(0, 180)}` });
      }
      return;
    }
    case 'typing': {
      const a = access(cid, m.channelId); if (!a) return;
      broadcastChannel(a.channelId, { t: 'typing', channelId: a.channelId, userId: me.id }, cid);
      return;
    }
    case 'edit': {
      const msg = q('SELECT * FROM messages WHERE id = ? AND deleted_at IS NULL').get(Number(m.messageId));
      if (!msg || msg.user_id !== me.id || !access(cid, msg.channel_id)) return;
      const body = String(m.body || '').slice(0, 8000);
      if (!body.trim() && !msg.files) return;
      if (body === msg.body) return;
      const at = now();
      q('UPDATE messages SET body = ?, edited_at = ? WHERE id = ?').run(body, at, msg.id);
      broadcastChannel(msg.channel_id, { t: 'msg.edit', messageId: msg.id, channelId: msg.channel_id, body, editedAt: at });
      return;
    }
    case 'delete': {
      const msg = q('SELECT * FROM messages WHERE id = ? AND deleted_at IS NULL').get(Number(m.messageId));
      if (!msg || !access(cid, msg.channel_id)) return;
      if (msg.user_id !== me.id && !canModerate(me.id, msg.channel_id)) return;
      q(`UPDATE messages SET deleted_at = ?, body = '', files = '' WHERE id = ?`).run(now(), msg.id);
      q('DELETE FROM pins WHERE message_id = ?').run(msg.id);
      q('DELETE FROM saved WHERE message_id = ?').run(msg.id);
      q('DELETE FROM notifications WHERE message_id = ?').run(msg.id);
      broadcastChannel(msg.channel_id, { t: 'msg.delete', messageId: msg.id, channelId: msg.channel_id });
      return;
    }
    case 'pin': {
      const msg = q('SELECT id, channel_id FROM messages WHERE id = ? AND deleted_at IS NULL').get(Number(m.messageId));
      if (!msg || !access(cid, msg.channel_id)) return;
      const had = q('SELECT 1 FROM pins WHERE message_id = ?').get(msg.id);
      if (had) q('DELETE FROM pins WHERE message_id = ?').run(msg.id);
      else q('INSERT INTO pins (message_id, channel_id, pinned_by, at) VALUES (?, ?, ?, ?)').run(msg.id, msg.channel_id, me.id, now());
      broadcastChannel(msg.channel_id, { t: 'msg.pin', messageId: msg.id, channelId: msg.channel_id, pinnedBy: had ? null : me.id });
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
      else {
        q('INSERT INTO reactions (message_id, user_id, emoji) VALUES (?, ?, ?)').run(msg.id, me.id, emoji);
        const full = q('SELECT user_id, body FROM messages WHERE id = ?').get(msg.id);
        const dupe = q(`SELECT 1 FROM notifications WHERE user_id = ? AND kind = 'reaction' AND actor_id = ? AND message_id = ? AND body LIKE ?`).get(full.user_id, me.id, msg.id, emoji + '%');
        if (full.user_id !== me.id && !dupe) notifyUser(full.user_id, 'reaction', { actorId: me.id, channelId: msg.channel_id, messageId: msg.id, body: `${emoji} ${String(full.body || 'Attachment').slice(0, 120)}` });
      }
      broadcastChannel(a.channelId, { t: 'react', messageId: msg.id, channelId: msg.channel_id, reactions: reactionsFor([msg.id])[msg.id] || {} });
      return;
    }

    case 'ping': {
      const target = Number(m.userId);
      if (!target || target === me.id || !sharesTeam(me.id, target)) return;
      const key = `${me.id}:${target}`, last = pingTimes.get(key) || 0;
      if (now() - last < 15000) { emit(conn.ws, { t: 'toast', text: 'Easy, you just pinged them' }); return; }
      pingTimes.set(key, now());
      notifyUser(target, 'ping', { actorId: me.id, channelId: Number(m.channelId) && channelAccess(target, Number(m.channelId)) ? Number(m.channelId) : null, body: String(m.note || '').slice(0, 140) });
      emit(conn.ws, { t: 'toast', text: 'Pinged' });
      return;
    }

    // ---- calls (WebRTC mesh; the server only relays signalling)
    case 'call.join': {
      const a = access(cid, m.channelId); if (!a) return;
      leaveCall(cid);
      const room = callRooms.get(a.channelId) || new Map();
      const peers = [...room.keys()];
      room.set(cid, { userId: me.id, muted: !!m.muted, sharing: false, cam: false, camStream: '', screenStream: '' });
      callRooms.set(a.channelId, room);
      conn.call = a.channelId;
      emit(conn.ws, { t: 'call.peers', channelId: a.channelId, peers });
      broadcastChannel(a.channelId, { t: 'call.state', channelId: a.channelId, members: callMembers(a.channelId) });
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
      if ('cam' in m) entry.cam = !!m.cam;
      if ('camStream' in m) entry.camStream = String(m.camStream || '').slice(0, 64);
      if ('screenStream' in m) entry.screenStream = String(m.screenStream || '').slice(0, 64);
      broadcastChannel(conn.call, { t: 'call.state', channelId: conn.call, members: callMembers(conn.call) });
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
  broadcastChannel(channelId, { t: 'call.state', channelId, members: callMembers(channelId) });
  broadcastChannel(channelId, { t: 'call.left', channelId, cid });
}

// ---------------------------------------------------------------- uploads
const INLINE = /^(image\/(png|jpeg|gif|webp|avif)|video\/(mp4|webm|quicktime)|audio\/(mpeg|mp4|ogg|webm|wav|x-wav|aac|flac)|application\/pdf)$/;
function handleUpload(req, res, me) {
  const name = (() => { try { return decodeURIComponent(String(req.headers['x-filename'] || 'file')); } catch { return 'file'; } })()
    .replace(/[\\/\0<>:"|?*\u0000-\u001f]/g, '_').slice(0, 120) || 'file';
  const mime = String(req.headers['content-type'] || 'application/octet-stream').split(';')[0].trim().toLowerCase().slice(0, 100);
  const declared = Number(req.headers['content-length'] || 0);
  if (declared > UPLOAD_BYTES) return send(res, 413, { error: `Files can be up to ${Math.round(UPLOAD_BYTES / 1048576)} MB.` });
  const id = crypto.randomBytes(16).toString('hex');
  const ext = (name.match(/\.([a-z0-9]{1,8})$/i) || [, 'bin'])[1].toLowerCase();
  const file = path.join(UPLOADS, `${id}.${ext}`);
  const out = fs.createWriteStream(file);
  let size = 0, aborted = false;
  req.on('data', (chunk) => {
    size += chunk.length;
    if (size > UPLOAD_BYTES && !aborted) { aborted = true; out.destroy(); fs.rm(file, { force: true }, () => {}); send(res, 413, { error: `Files can be up to ${Math.round(UPLOAD_BYTES / 1048576)} MB.` }); req.destroy(); }
  });
  req.pipe(out);
  out.on('finish', () => {
    if (aborted) return;
    if (!size) { fs.rm(file, { force: true }, () => {}); return send(res, 400, { error: 'Empty file.' }); }
    const w = Math.max(0, Math.min(20000, Number(req.headers['x-width']) || 0)), h = Math.max(0, Math.min(20000, Number(req.headers['x-height']) || 0));
    q('INSERT INTO uploads (id, user_id, name, mime, size, file, w, h, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, me.id, name, mime, size, path.basename(file), w, h, now());
    send(res, 200, uploadShape({ id, name, mime, size, w, h }));
  });
  out.on('error', () => { if (!aborted) send(res, 500, { error: 'Upload failed.' }); });
}
/** /files/<id>/<name>: unguessable capability URLs. Only safe media types render inline. */
function serveUpload(req, res, p) {
  const id = (p.match(/^\/files\/([a-f0-9]{32})(?:\/|$)/) || [])[1];
  const u = id && q('SELECT * FROM uploads WHERE id = ?').get(id);
  if (!u) return send(res, 404, 'Not found');
  const full = path.join(UPLOADS, u.file);
  let stat; try { stat = fs.statSync(full); } catch { return send(res, 404, 'Not found'); }
  const inline = INLINE.test(u.mime);
  const headers = {
    'Content-Type': inline ? u.mime : 'application/octet-stream', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(u.name)}`,
    'Cache-Control': 'private, max-age=31536000, immutable', 'Accept-Ranges': 'bytes',
  };
  const r = String(req.headers.range || '').match(/bytes=(\d*)-(\d*)/);
  if (r && (r[1] || r[2])) {
    const start = r[1] ? Number(r[1]) : Math.max(0, stat.size - Number(r[2]));
    const end = r[1] && r[2] ? Math.min(Number(r[2]), stat.size - 1) : stat.size - 1;
    if (start >= stat.size) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }); return res.end(); }
    res.writeHead(206, { ...headers, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${stat.size}` });
    return fs.createReadStream(full, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, 'Content-Length': stat.size });
  fs.createReadStream(full).pipe(res);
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

const search = require('./search')(moduleApi());
const meets = require('./meets')(moduleApi());
const people = require('./people')({ ...moduleApi(), teamAdmin: (t, u) => teamAdmin(t, u) });
const canvases = require('./canvases')({ ...moduleApi(), canManageChannel: (u, c) => canManageChannel(u, c) });
const callx = require('./callx')({ ...moduleApi(), callRooms, callMembers, userById: (id) => q('SELECT id, handle, name, color, status, avatar_url, github FROM users WHERE id = ?').get(id) });

server.listen(PORT, process.env.HOST || '0.0.0.0', () => console.log(`Hack Yap running → http://localhost:${PORT}`));
