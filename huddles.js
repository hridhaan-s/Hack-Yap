// Huddles: temporary rooms anyone can start from the homepage, no account needed.
// A huddle is a team with kind = 'huddle' and a single #huddle channel, so chat, threads, calls,
// screen share, Frequency (c:<channel>) and canvases all work unchanged. People without an account
// join as guests (users.is_guest = 1): a name + a character, no email, no password.
// A huddle is deleted once nobody in it has been online for HUDDLE_IDLE.
const crypto = require('crypto');

module.exports = function createHuddles(x) {
  const { db, q, now, send, readJson, userFromReq, newSession, sessionCookie, hashPassword, AVATARS, COLORS, inviteCode,
    joinTeamSockets, broadcastTeam, publicUser, conns, onlineUsers, emit, kickFromChannel } = x;

  const HUDDLE_IDLE = 3 * 60 * 60 * 1000; // gone 3h after the last person leaves
  const MAX_MEMBERS = 40;
  const GUEST_SESSION = 60 * 60 * 24 * 7;  // 7 days

  // ---- migrations (add-only)
  const cols = (t) => new Set(db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name));
  if (!cols('teams').has('kind')) db.exec(`ALTER TABLE teams ADD COLUMN kind TEXT NOT NULL DEFAULT 'team'`);
  if (!cols('teams').has('active_at')) db.exec('ALTER TABLE teams ADD COLUMN active_at INTEGER');
  if (!cols('users').has('is_guest')) db.exec('ALTER TABLE users ADD COLUMN is_guest INTEGER NOT NULL DEFAULT 0');

  // ---- tiny per-IP rate limiter
  const hits = new Map();
  const clientIp = (req) => String(req.headers['cf-connecting-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket.remoteAddress || '').trim();
  function allow(key, max, windowMs) {
    const t = now(), list = (hits.get(key) || []).filter((x) => t - x < windowMs);
    if (list.length >= max) { hits.set(key, list); return false; }
    list.push(t); hits.set(key, list); return true;
  }
  setInterval(() => { const t = now(); for (const [k, v] of hits) if (!v.some((x) => t - x < 60 * 60 * 1000)) hits.delete(k); }, 10 * 60 * 1000).unref();

  const cleanName = (s, max) => String(s || '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
  const huddleByCode = (code) => q(`SELECT * FROM teams WHERE invite_code = ? AND kind = 'huddle'`).get(String(code || '').toLowerCase());
  const memberCount = (teamId) => q('SELECT COUNT(*) AS n FROM team_members WHERE team_id = ?').get(teamId).n;

  /** Make a guest account + session. Returns { user, cookie }. */
  function makeGuest(name, preset) {
    const rand = crypto.randomBytes(5).toString('hex');
    const { hash, salt } = hashPassword(crypto.randomBytes(24).toString('hex'));
    const avatar = AVATARS.includes(preset) ? `/avatars/${preset}.svg` : '';
    const r = q(`INSERT INTO users (email, handle, name, pass_hash, salt, color, avatar_url, created_at, is_guest)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`)
      .run(`guest-${rand}@guest.invalid`, `g_${rand}`, name, hash, salt, COLORS[Math.floor(Math.random() * COLORS.length)], avatar, now());
    const id = Number(r.lastInsertRowid);
    return { user: q('SELECT * FROM users WHERE id = ?').get(id), cookie: sessionCookie(newSession(id), GUEST_SESSION) };
  }

  /** The signed-in user, or a fresh guest made from the request body. Sends the error itself and returns null on failure. */
  function meOrGuest(req, res, b) {
    const me = userFromReq(req);
    if (me) return { me, cookie: null };
    const name = cleanName(b.guestName, 30);
    if (!name) { send(res, 400, { error: 'What should people call you?' }); return null; }
    if (!allow(`guest:${clientIp(req)}`, 20, 60 * 60 * 1000)) { send(res, 429, { error: 'Too many guests from here. Try again in a bit, or make an account.' }); return null; }
    const g = makeGuest(name, b.avatarPreset);
    return { me: g.user, cookie: g.cookie };
  }

  function info(t, viewer) {
    const members = q(`SELECT u.id, u.handle, u.name, u.color, u.status, u.avatar_url, u.github, u.is_guest FROM team_members m JOIN users u ON u.id = m.user_id
                       WHERE m.team_id = ? ORDER BY m.joined_at LIMIT 12`).all(t.id);
    return { code: t.invite_code, name: t.name, icon: t.icon || '', count: memberCount(t.id), full: memberCount(t.id) >= MAX_MEMBERS,
      online: members.filter((u) => onlineUsers.has(u.id)).length,
      people: members.map((u) => ({ name: u.name, avatar: publicUser(u).avatar, online: onlineUsers.has(u.id) })),
      teamId: viewer && q('SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ?').get(t.id, viewer.id) ? t.id : undefined,
      member: !!viewer && !!q('SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ?').get(t.id, viewer.id),
      signedIn: !!viewer, guest: !!viewer?.is_guest };
  }

  function deleteHuddle(teamId) {
    const chans = q('SELECT id FROM channels WHERE team_id = ?').all(teamId).map((r) => r.id);
    for (const ch of chans) try { kickFromChannel(ch, () => true); } catch {}
    const members = q('SELECT user_id FROM team_members WHERE team_id = ?').all(teamId).map((r) => r.user_id);
    db.exec('BEGIN');
    try {
      if (chans.length) {
        const qs = chans.map(() => '?').join(',');
        for (const sql of [`DELETE FROM notifications WHERE channel_id IN (${qs})`, `DELETE FROM pins WHERE channel_id IN (${qs})`,
          `DELETE FROM saved WHERE message_id IN (SELECT id FROM messages WHERE channel_id IN (${qs}))`]) try { q(sql).run(...chans); } catch {}
      }
      q('DELETE FROM teams WHERE id = ?').run(teamId);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); console.error('huddle delete', e.message); return; }
    for (const c of conns.values()) if (members.includes(c.user.id)) { c.teams.delete(teamId); emit(c.ws, { t: 'team.removed', teamId, deleted: true, huddle: true }); }
  }

  // ---- sweep: keep active huddles alive, delete idle ones
  function sweep() {
    const t = now();
    for (const h of q(`SELECT id, created_at, active_at FROM teams WHERE kind = 'huddle'`).all()) {
      const ids = q('SELECT user_id FROM team_members WHERE team_id = ?').all(h.id).map((r) => r.user_id);
      if (ids.some((id) => onlineUsers.has(id))) q('UPDATE teams SET active_at = ? WHERE id = ?').run(t, h.id);
      else if (t - (h.active_at || h.created_at) > HUDDLE_IDLE) deleteHuddle(h.id);
    }
  }
  setInterval(sweep, 5 * 60 * 1000).unref();

  // ---- routes
  async function route(req, res, url) {
    const p = url.pathname;
    let m;
    if (p === '/api/huddles' && req.method === 'POST') {
      const b = await readJson(req);
      if (!allow(`huddle:${clientIp(req)}`, 8, 60 * 60 * 1000)) return send(res, 429, { error: 'That’s a lot of huddles. Try again in a bit.' }), true;
      const who = meOrGuest(req, res, b); if (!who) return true;
      const me = who.me;
      const name = cleanName(b.name, 40) || `${me.name.split(' ')[0]}’s huddle`;
      const r = q(`INSERT INTO teams (name, invite_code, color, created_by, created_at, kind, active_at, visibility, description) VALUES (?, ?, ?, ?, ?, 'huddle', ?, 'invite', '')`)
        .run(name, inviteCode(), COLORS[Math.floor(Math.random() * COLORS.length)], me.id, now(), now());
      const teamId = Number(r.lastInsertRowid);
      q('INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(teamId, me.id, 'owner', now());
      q('INSERT INTO channels (team_id, name, topic, created_at) VALUES (?, ?, ?, ?)').run(teamId, 'huddle', 'Temporary room. Chat, call and listen together.', now());
      joinTeamSockets(me.id, teamId);
      const t = q('SELECT * FROM teams WHERE id = ?').get(teamId);
      return send(res, 200, { ok: true, teamId, code: t.invite_code }, who.cookie ? { 'Set-Cookie': who.cookie } : undefined), true;
    }
    if ((m = p.match(/^\/api\/huddles\/([a-z0-9]{4,16})$/)) && req.method === 'GET') {
      const t = huddleByCode(m[1]);
      if (!t) return send(res, 404, { error: 'This huddle has ended, or the link is wrong.' }), true;
      return send(res, 200, info(t, userFromReq(req))), true;
    }
    if ((m = p.match(/^\/api\/huddles\/([a-z0-9]{4,16})\/join$/)) && req.method === 'POST') {
      const t = huddleByCode(m[1]);
      if (!t) return send(res, 404, { error: 'This huddle has ended, or the link is wrong.' }), true;
      const b = await readJson(req);
      const signed = userFromReq(req);
      const already = signed && q('SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ?').get(t.id, signed.id);
      if (already) return send(res, 200, { ok: true, teamId: t.id }), true;
      if (memberCount(t.id) >= MAX_MEMBERS) return send(res, 403, { error: 'This huddle is full.' }), true;
      const who = meOrGuest(req, res, b); if (!who) return true;
      q('INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(t.id, who.me.id, 'member', now());
      q('UPDATE teams SET active_at = ? WHERE id = ?').run(now(), t.id);
      joinTeamSockets(who.me.id, t.id);
      broadcastTeam(t.id, { t: 'member', teamId: t.id, user: publicUser(who.me), online: onlineUsers.has(who.me.id) });
      return send(res, 200, { ok: true, teamId: t.id }, who.cookie ? { 'Set-Cookie': who.cookie } : undefined), true;
    }
    return false;
  }

  const isHuddle = (teamId) => !!q(`SELECT 1 FROM teams WHERE id = ? AND kind = 'huddle'`).get(teamId);
  return { route, isHuddle, sweep, deleteHuddle, HUDDLE_IDLE };
};
