// Scheduled meets: plan a call in a channel or DM, RSVP, reminders (10 min before + at start), .ics export.
// Mounted by server.js: require('./meets')(moduleApi()).route(req, res, url, me, readJson) -> handled?

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const USER_COLS = 'u.id, u.handle, u.name, u.color, u.status, u.avatar_url, u.github';

module.exports = function createMeets(api) {
  const { db, q, now, publicUser, channelInfo, channelAccess, audience, notifyUser, conns, emit } = api;

  db.exec(`
  CREATE TABLE IF NOT EXISTS meets (
    id INTEGER PRIMARY KEY, channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    creator_id INTEGER NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    starts_at INTEGER NOT NULL, duration_min INTEGER NOT NULL, created_at INTEGER NOT NULL, cancelled_at INTEGER,
    reminded10 INTEGER NOT NULL DEFAULT 0, reminded0 INTEGER NOT NULL DEFAULT 0, tz TEXT NOT NULL DEFAULT '');
  CREATE INDEX IF NOT EXISTS meets_by_start ON meets(starts_at);
  CREATE INDEX IF NOT EXISTS meets_by_channel ON meets(channel_id, starts_at);
  CREATE TABLE IF NOT EXISTS meet_rsvps (
    meet_id INTEGER NOT NULL REFERENCES meets(id) ON DELETE CASCADE, user_id INTEGER NOT NULL,
    status TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (meet_id, user_id));`);

  // ------------------------------------------------------------ helpers
  function send(res, status, body, headers = {}) {
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    res.end(JSON.stringify(body));
  }
  const validTz = (tz) => {
    tz = String(tz || '').slice(0, 64);
    if (!tz) return '';
    try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch { return ''; }
  };
  /** "today at 3:30 PM", "tomorrow at 10:00 AM", "Thu, Dec 10 at 9:00 PM" in the creator's time zone. */
  function humanTime(ms, tz) {
    const zone = validTz(tz) || 'UTC';
    const day = (t) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
    const time = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' }).format(ms);
    const target = day(ms);
    let label;
    if (target === day(now())) label = 'today';
    else if (target === day(now() + DAY)) label = 'tomorrow';
    else label = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric' }).format(ms);
    return `${label} at ${time}${zone === 'UTC' && !validTz(tz) ? ' UTC' : ''}`;
  }
  const userRow = (id) => q(`SELECT ${USER_COLS} FROM users u WHERE u.id = ?`).get(id);
  const getMeet = (id) => q('SELECT * FROM meets WHERE id = ?').get(Number(id)) || null;

  function baseShape(m) {
    const ch = channelInfo(m.channel_id);
    const dm = ch?.kind === 'dm';
    const creator = userRow(m.creator_id);
    const rsvps = { yes: [], maybe: [], no: [] };
    const statusBy = {};
    for (const r of q(`SELECT r.status AS rsvp, ${USER_COLS} FROM meet_rsvps r JOIN users u ON u.id = r.user_id WHERE r.meet_id = ? ORDER BY r.at`).all(m.id)) {
      if (!rsvps[r.rsvp]) continue;
      rsvps[r.rsvp].push(publicUser(r));
      statusBy[r.id] = r.rsvp;
    }
    const t = now(), end = m.starts_at + m.duration_min * MIN;
    return {
      shape: {
        id: m.id, channelId: m.channel_id, channelName: dm ? '' : (q('SELECT name FROM channels WHERE id = ?').get(m.channel_id)?.name || ''),
        dm, teamId: dm ? null : ch?.team_id ?? null, title: m.title, description: m.description, startsAt: m.starts_at, durationMin: m.duration_min,
        creator: creator ? publicUser(creator) : { id: m.creator_id, handle: 'unknown', name: 'Someone', color: '#8e8e93', status: '', avatar: '', github: '' },
        rsvps, myRsvp: null, live: !m.cancelled_at && t >= m.starts_at && t < end, cancelled: !!m.cancelled_at, createdAt: m.created_at,
      },
      statusBy,
    };
  }
  function meetShape(m, viewerId) {
    const { shape, statusBy } = baseShape(m);
    shape.myRsvp = statusBy[viewerId] || null;
    return shape;
  }
  /** Send the meet to every open socket that can see its channel, each with their own myRsvp. */
  function broadcastMeet(m) {
    const { shape, statusBy } = baseShape(m);
    const who = new Set(audience(m.channel_id));
    for (const c of conns.values()) if (who.has(c.user.id)) emit(c.ws, { t: 'meet', meet: { ...shape, myRsvp: statusBy[c.user.id] || null } });
  }
  function broadcastDeleted(m) {
    const who = new Set(audience(m.channel_id));
    for (const c of conns.values()) if (who.has(c.user.id)) emit(c.ws, { t: 'meet', deleted: m.id, channelId: m.channel_id });
  }
  const attendees = (meetId) => q(`SELECT user_id FROM meet_rsvps WHERE meet_id = ? AND status IN ('yes', 'maybe')`).all(meetId).map((r) => r.user_id);
  function notifyMany(ids, m, detail, actorId) {
    for (const uid of [...new Set(ids)].slice(0, 500)) {
      try { notifyUser(uid, 'meet', { actorId, channelId: m.channel_id, body: `${m.title} · ${detail}` }); } catch (e) { console.error('meet notify', e); }
    }
  }

  /** Validate the editable fields. Returns { error } or the clean values. `partial` = only check fields present. */
  function clean(b, partial) {
    const out = {};
    if (!partial || 'title' in b) {
      const title = String(b.title ?? '').replace(/\s+/g, ' ').trim();
      if (!title) return { error: 'Give the meet a title.' };
      if (title.length > 80) return { error: 'Titles can be up to 80 characters.' };
      out.title = title;
    }
    if (!partial || 'description' in b) {
      const d = String(b.description ?? '').trim();
      if (d.length > 1000) return { error: 'Descriptions can be up to 1000 characters.' };
      out.description = d;
    }
    if (!partial || 'startsAt' in b) {
      const s = Number(b.startsAt);
      if (!Number.isFinite(s) || s <= 0) return { error: 'Pick a date and time.' };
      if (s < now() - 5 * MIN) return { error: 'That time is in the past.' };
      if (s > now() + 365 * DAY) return { error: 'Meets can be scheduled up to a year ahead.' };
      out.startsAt = Math.round(s);
    }
    if (!partial || 'durationMin' in b) {
      const d = Number(b.durationMin);
      if (!Number.isInteger(d) || d < 5 || d > 480) return { error: 'Duration must be 5 to 480 minutes.' };
      out.durationMin = d;
    }
    return out;
  }

  // ------------------------------------------------------------ iCalendar
  const icsDate = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const icsText = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');
  /** Fold content lines at 75 octets (RFC 5545 §3.1), never splitting a UTF-8 character. */
  function fold(line) {
    const out = [];
    let cur = '', bytes = 0, limit = 75;
    for (const ch of line) {
      const n = Buffer.byteLength(ch);
      if (bytes + n > limit) { out.push(cur); cur = ' '; bytes = 1; limit = 75; }
      cur += ch; bytes += n;
    }
    out.push(cur);
    return out.join('\r\n');
  }
  function originOf(req) {
    const proto = String(req.headers['x-forwarded-proto'] || (req.socket.encrypted ? 'https' : 'http')).split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(',')[0].trim();
    return `${/^https?$/.test(proto) ? proto : 'http'}://${host.replace(/[^\w.:\-[\]]/g, '')}`;
  }
  function ics(m, req) {
    const origin = originOf(req);
    const host = origin.replace(/^https?:\/\//, '').replace(/:\d+$/, '') || 'hackyap';
    const s = meetShape(m, 0);
    const where = s.dm ? 'Hack Yap DM' : `Hack Yap #${s.channelName}`;
    const link = `${origin}/app?open=${m.channel_id}`;
    const lines = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Hack Yap//Meets//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      `UID:meet-${m.id}@${host}`,
      `DTSTAMP:${icsDate(now())}`,
      `CREATED:${icsDate(m.created_at)}`,
      `DTSTART:${icsDate(m.starts_at)}`,
      `DTEND:${icsDate(m.starts_at + m.duration_min * MIN)}`,
      `SUMMARY:${icsText(m.title)}`,
      `DESCRIPTION:${icsText(`${m.description ? m.description + '\n\n' : ''}Join on Hack Yap: ${link}`)}`,
      `LOCATION:${icsText(`${where} · ${link}`)}`,
      `URL:${link}`,
      `STATUS:${m.cancelled_at ? 'CANCELLED' : 'CONFIRMED'}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(m.title)}`, 'TRIGGER:-PT10M', 'END:VALARM',
      'END:VEVENT', 'END:VCALENDAR',
    ];
    return lines.map(fold).join('\r\n') + '\r\n';
  }

  // ------------------------------------------------------------ reminders
  function remindAudience(m) {
    const no = new Set(q(`SELECT user_id FROM meet_rsvps WHERE meet_id = ? AND status = 'no'`).all(m.id).map((r) => r.user_id));
    return audience(m.channel_id).filter((u) => !no.has(u));
  }
  function tick() {
    const t = now();
    let due;
    try {
      due = q(`SELECT * FROM meets WHERE cancelled_at IS NULL AND starts_at <= ? AND starts_at >= ? AND (reminded10 = 0 OR reminded0 = 0)`)
        .all(t + 10 * MIN, t - 2 * MIN);
    } catch (e) { console.error('meets tick', e); return; }
    for (const m of due) {
      try {
        if (m.starts_at > t && !m.reminded10) {
          // claim the flag first so a crash mid-send can never double-notify
          if (q('UPDATE meets SET reminded10 = 1 WHERE id = ? AND reminded10 = 0').run(m.id).changes === 1) {
            const mins = Math.max(1, Math.ceil((m.starts_at - t) / MIN));
            notifyMany(remindAudience(m), m, `starts in ${mins} min`, m.creator_id);
          }
        } else if (m.starts_at <= t && !m.reminded0) {
          q('UPDATE meets SET reminded10 = 1 WHERE id = ?').run(m.id);
          if (q('UPDATE meets SET reminded0 = 1 WHERE id = ? AND reminded0 = 0').run(m.id).changes === 1) {
            notifyMany(remindAudience(m), m, 'starting now, tap to join', m.creator_id);
            broadcastMeet(getMeet(m.id));
          }
        }
      } catch (e) { console.error('meet reminder', m.id, e); }
    }
  }
  const timer = setInterval(tick, 20 * 1000);
  timer.unref?.();
  setTimeout(tick, 3000).unref?.();

  // ------------------------------------------------------------ routes
  async function route(req, res, url, me, readJson) {
    const p = url.pathname;
    if (p !== '/api/meets' && !p.startsWith('/api/meets/')) return false;

    if (p === '/api/meets' && req.method === 'GET') {
      const t = now();
      const channelId = Number(url.searchParams.get('channelId') || 0) || null;
      if (channelId && !channelAccess(me.id, channelId)) { send(res, 403, { error: 'No access.' }); return true; }
      const rows = q(`SELECT m.* FROM meets m JOIN channels c ON c.id = m.channel_id
        WHERE m.cancelled_at IS NULL AND m.starts_at + m.duration_min * 60000 > ? AND m.starts_at < ?
          AND (? IS NULL OR m.channel_id = ?)
          AND ((c.kind = 'dm' AND EXISTS (SELECT 1 FROM dm_members d WHERE d.channel_id = c.id AND d.user_id = ?))
            OR (c.kind != 'dm' AND EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = c.team_id AND tm.user_id = ?)
                AND (c.is_private = 0 OR EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = ?))))
        ORDER BY m.starts_at, m.id LIMIT 200`).all(t - 15 * MIN, t + 30 * DAY, channelId, channelId, me.id, me.id, me.id);
      send(res, 200, { meets: rows.map((m) => meetShape(m, me.id)), serverNow: t });
      return true;
    }

    if (p === '/api/meets' && req.method === 'POST') {
      const b = await readJson(req);
      const channelId = Number(b.channelId);
      if (!channelId || !channelAccess(me.id, channelId)) { send(res, 403, { error: 'You can’t schedule in that conversation.' }); return true; }
      const v = clean(b, false);
      if (v.error) { send(res, 400, { error: v.error }); return true; }
      const recent = q('SELECT COUNT(*) AS n FROM meets WHERE creator_id = ? AND created_at > ?').get(me.id, now() - 10 * MIN).n;
      if (recent >= 30) { send(res, 429, { error: 'That’s a lot of meets. Try again in a few minutes.' }); return true; }
      const tz = validTz(b.tz);
      const r = q(`INSERT INTO meets (channel_id, creator_id, title, description, starts_at, duration_min, created_at, tz)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(channelId, me.id, v.title, v.description, v.startsAt, v.durationMin, now(), tz);
      const id = Number(r.lastInsertRowid);
      q('INSERT INTO meet_rsvps (meet_id, user_id, status, at) VALUES (?, ?, ?, ?)').run(id, me.id, 'yes', now());
      const m = getMeet(id);
      notifyMany(audience(channelId).filter((u) => u !== me.id), m, `${me.name} scheduled it for ${humanTime(m.starts_at, tz)}`, me.id);
      broadcastMeet(m);
      send(res, 200, { meet: meetShape(m, me.id) });
      return true;
    }

    const mm = p.match(/^\/api\/meets\/(\d+)(\/rsvp|\/ics)?$/);
    if (!mm) { send(res, 404, { error: 'Unknown endpoint.' }); return true; }
    const m = getMeet(mm[1]);
    if (!m || !channelAccess(me.id, m.channel_id)) { send(res, 404, { error: 'Meet not found.' }); return true; }
    const sub = mm[2] || '';

    if (sub === '/ics' && req.method === 'GET') {
      const name = (m.title.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'meet') + '.ics';
      res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' });
      res.end(ics(m, req));
      return true;
    }

    if (sub === '/rsvp' && req.method === 'POST') {
      if (m.cancelled_at) { send(res, 409, { error: 'This meet was cancelled.' }); return true; }
      if (m.starts_at + m.duration_min * MIN < now()) { send(res, 409, { error: 'This meet has ended.' }); return true; }
      const status = String((await readJson(req)).status || '');
      if (!['yes', 'maybe', 'no'].includes(status)) { send(res, 400, { error: 'RSVP must be yes, maybe or no.' }); return true; }
      q(`INSERT INTO meet_rsvps (meet_id, user_id, status, at) VALUES (?, ?, ?, ?)
        ON CONFLICT(meet_id, user_id) DO UPDATE SET status = excluded.status, at = excluded.at`).run(m.id, me.id, status, now());
      broadcastMeet(m);
      send(res, 200, { meet: meetShape(m, me.id) });
      return true;
    }

    if (!sub && req.method === 'GET') { send(res, 200, { meet: meetShape(m, me.id), serverNow: now() }); return true; }

    if (!sub && req.method === 'PATCH') {
      if (m.creator_id !== me.id) { send(res, 403, { error: 'Only the person who scheduled this can edit it.' }); return true; }
      if (m.cancelled_at) { send(res, 409, { error: 'This meet was cancelled.' }); return true; }
      const b = await readJson(req);
      const v = clean(b, true);
      if (v.error) { send(res, 400, { error: v.error }); return true; }
      const next = { title: v.title ?? m.title, description: v.description ?? m.description, startsAt: v.startsAt ?? m.starts_at, durationMin: v.durationMin ?? m.duration_min };
      const moved = next.startsAt !== m.starts_at;
      const tz = validTz(b.tz) || m.tz;
      q(`UPDATE meets SET title = ?, description = ?, starts_at = ?, duration_min = ?, tz = ?,
          reminded10 = CASE WHEN ? THEN 0 ELSE reminded10 END, reminded0 = CASE WHEN ? THEN 0 ELSE reminded0 END WHERE id = ?`)
        .run(next.title, next.description, next.startsAt, next.durationMin, tz, moved ? 1 : 0, moved ? 1 : 0, m.id);
      const fresh = getMeet(m.id);
      if (moved) notifyMany(attendees(m.id).filter((u) => u !== me.id), fresh, `rescheduled to ${humanTime(fresh.starts_at, tz)}`, me.id);
      broadcastMeet(fresh);
      send(res, 200, { meet: meetShape(fresh, me.id) });
      return true;
    }

    if (!sub && req.method === 'DELETE') {
      if (m.creator_id !== me.id) { send(res, 403, { error: 'Only the person who scheduled this can cancel it.' }); return true; }
      if (!m.cancelled_at) {
        q('UPDATE meets SET cancelled_at = ? WHERE id = ?').run(now(), m.id);
        notifyMany(attendees(m.id).filter((u) => u !== me.id), m, `cancelled by ${me.name}`, me.id);
        broadcastDeleted(m);
      }
      send(res, 200, { ok: true });
      return true;
    }

    send(res, 405, { error: 'Method not allowed.' });
    return true;
  }

  return { route, _tick: tick };
};
