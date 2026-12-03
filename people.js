// People: rich Slack-style profiles (pronouns, long status, contact, manager, "about me").
// Mounted by server.js: require('./people')({ ...moduleApi(), teamAdmin }).route(req, res, url, me, readJson) -> handled?
// Name, short status, avatar, website, location and GitHub stay on the users table (/api/me owns name/status/avatar/github).

const USER_COLS = 'id, email, handle, name, color, status, avatar_url, github, bio, location, website, banner, created_at';

/** Text fields: [column, max length]. */
const TEXT = [
  ['pronouns', 30], ['pronunciation', 60], ['status_emoji', 16], ['status_message', 500], ['phone', 40],
  ['school', 80], ['fav_channels', 160], ['fav_food', 100], ['fav_artists', 160], ['fav_activities', 200], ['fav_tools', 200],
];
const URLS = [['scrapbook', 200]];

module.exports = function createPeople(api) {
  const { db, q, now, publicUser, sharesTeam, teamsFor } = api;

  db.exec(`CREATE TABLE IF NOT EXISTS user_profiles (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, updated_at INTEGER NOT NULL DEFAULT 0)`);
  // add-only migrations, so new fields can land on existing databases
  {
    const have = new Set(db.prepare('PRAGMA table_info(user_profiles)').all().map((c) => c.name));
    const want = [...TEXT, ...URLS].map(([c]) => [c, "TEXT NOT NULL DEFAULT ''"])
      .concat([['birthday', "TEXT NOT NULL DEFAULT ''"], ['timezone', "TEXT NOT NULL DEFAULT ''"],
        ['show_email', 'INTEGER NOT NULL DEFAULT 0'], ['manager_user_id', 'INTEGER']]);
    for (const [c, t] of want) if (!have.has(c)) db.exec(`ALTER TABLE user_profiles ADD COLUMN ${c} ${t}`);
  }

  function send(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  }
  const userRow = (id) => q(`SELECT ${USER_COLS} FROM users WHERE id = ?`).get(id) || null;
  const profileRow = (id) => q('SELECT * FROM user_profiles WHERE user_id = ?').get(id) || null;
  const canSee = (viewer, target) => viewer === target || sharesTeam(viewer, target);
  const validTz = (tz) => {
    tz = String(tz || '').trim().slice(0, 64);
    if (!tz) return '';
    try { return new Intl.DateTimeFormat('en-US', { timeZone: tz }).resolvedOptions().timeZone; } catch { return null; }
  };
  /** "MM-DD" or "YYYY-MM-DD" (a real calendar date). Returns '' for empty, null for invalid. */
  function validBirthday(v) {
    v = String(v || '').trim();
    if (!v) return '';
    const m = v.match(/^(?:(\d{4})-)?(\d{2})-(\d{2})$/);
    if (!m) return null;
    const y = m[1] ? Number(m[1]) : 2000, mo = Number(m[2]), d = Number(m[3]);
    if (m[1] && (y < 1900 || y > new Date().getFullYear())) return null;
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
    return v;
  }
  const cleanText = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max);

  /** Who someone reports to, and who reports to them, limited to people the viewer can see. */
  function peopleShape(targetId, prof, viewerId) {
    let manager = null;
    if (prof?.manager_user_id) {
      const m = userRow(prof.manager_user_id);
      if (m && canSee(viewerId, m.id)) manager = publicUser(m);
    }
    const reports = q(`SELECT u.id, u.handle, u.name, u.color, u.status, u.avatar_url, u.github FROM user_profiles p
      JOIN users u ON u.id = p.user_id WHERE p.manager_user_id = ? ORDER BY u.name LIMIT 50`).all(targetId)
      .filter((u) => canSee(viewerId, u.id)).map(publicUser);
    return { manager, reports };
  }

  function fullProfile(targetId, viewerId) {
    const u = userRow(targetId);
    if (!u) return null;
    const p = profileRow(targetId) || {};
    const self = viewerId === targetId;
    const profile = { timezone: p.timezone || '', showEmail: !!p.show_email };
    for (const [c] of [...TEXT, ...URLS]) profile[c] = p[c] || '';
    // birthdays: the year is private, only its owner sees it
    profile.birthday = self ? (p.birthday || '') : String(p.birthday || '').replace(/^\d{4}-/, '');
    const shared = self ? [] : teamsFor(viewerId).filter((t) => q('SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ?').get(t.id, targetId))
      .map((t) => ({ id: t.id, name: t.name }));
    const joined = q('SELECT MIN(joined_at) AS at FROM team_members WHERE user_id = ?').get(targetId)?.at;
    return {
      self,
      user: {
        ...publicUser(u), bio: u.bio || '', location: u.location || '', website: u.website || '', banner: u.banner || '',
        createdAt: u.created_at, startedAt: joined || u.created_at,
        ...(self || p.show_email ? { email: u.email } : {}),
      },
      profile: { ...profile, managerId: p.manager_user_id || null },
      ...peopleShape(targetId, p, viewerId),
      sharedTeams: shared,
    };
  }

  async function patchMe(me, b) {
    const sets = {};
    for (const [c, max] of TEXT) if (c in b) sets[c] = cleanText(b[c], max);
    for (const [c, max] of URLS) if (c in b) {
      const v = String(b[c] || '').trim();
      if (v && (v.length > max || !/^https?:\/\/[^\s<>"'`]+\.[^\s<>"'`]+$/i.test(v))) return { error: `${c[0].toUpperCase() + c.slice(1)} must be an http:// or https:// link.` };
      sets[c] = v;
    }
    if ('birthday' in b) { const v = validBirthday(b.birthday); if (v === null) return { error: 'Birthday must be a real date (MM-DD or YYYY-MM-DD).' }; sets.birthday = v; }
    if ('timezone' in b) { const v = validTz(b.timezone); if (v === null) return { error: 'Unknown time zone.' }; sets.timezone = v; }
    if ('showEmail' in b) sets.show_email = b.showEmail ? 1 : 0;
    if ('managerId' in b) {
      const id = b.managerId == null || b.managerId === '' ? null : Number(b.managerId);
      if (id !== null) {
        if (!Number.isInteger(id) || id === me.id) return { error: 'Pick someone else as your manager.' };
        if (!userRow(id) || !sharesTeam(me.id, id)) return { error: 'Your manager has to be in one of your workspaces.' };
      }
      sets.manager_user_id = id;
    }
    // website + location live on users (shared with /api/me and the public page)
    const userSets = {};
    if ('website' in b) {
      const w = String(b.website || '').trim();
      if (w && !/^https?:\/\/[^\s<>"]{3,200}$/i.test(w)) return { error: 'Website must start with http:// or https://' };
      userSets.website = w;
    }
    if ('location' in b) userSets.location = cleanText(b.location, 40);

    q('INSERT OR IGNORE INTO user_profiles (user_id, updated_at) VALUES (?, ?)').run(me.id, now());
    const cols = Object.keys(sets);
    if (cols.length) q(`UPDATE user_profiles SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE user_id = ?`).run(...cols.map((c) => sets[c]), now(), me.id);
    const ucols = Object.keys(userSets);
    if (ucols.length) q(`UPDATE users SET ${ucols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...ucols.map((c) => userSets[c]), me.id);
    return { ok: true };
  }

  async function route(req, res, url, me, readJson) {
    const p = url.pathname;
    if (!p.startsWith('/api/people/')) return false;

    if (p === '/api/people/me' && req.method === 'PATCH') {
      const b = await readJson(req);
      if (!b || typeof b !== 'object' || Array.isArray(b)) { send(res, 400, { error: 'Send a JSON object.' }); return true; }
      const r = await patchMe(me, b);
      if (r.error) { send(res, 400, { error: r.error }); return true; }
      send(res, 200, { ok: true, ...fullProfile(me.id, me.id) });
      return true;
    }

    const m = p.match(/^\/api\/people\/(me|\d+|@?[a-z0-9_]{2,20})$/i);
    if (m && req.method === 'GET') {
      let id;
      if (m[1] === 'me') id = me.id;
      else if (/^\d+$/.test(m[1])) id = Number(m[1]);
      else id = q('SELECT id FROM users WHERE handle = ?').get(m[1].replace(/^@/, '').toLowerCase())?.id;
      // strangers get the same answer as "no such person"
      if (!id || !canSee(me.id, id)) { send(res, 404, { error: 'No one by that name here.' }); return true; }
      const out = fullProfile(id, me.id);
      if (!out) { send(res, 404, { error: 'No one by that name here.' }); return true; }
      send(res, 200, out);
      return true;
    }
    send(res, 404, { error: 'Not found' });
    return true;
  }

  return { route };
};
