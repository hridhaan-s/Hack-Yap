// Universal search (Slack-style): messages, people, channels and files.
//   GET /api/search?q=…&type=all|messages|people|channels|files&limit=20&offset=0&sort=relevant|recent&tz=<minutes>
// Query syntax: free text, "exact phrase", from:@handle|me, in:#channel|@handle, has:file|image|link|code|pin,
//   is:pinned|saved, before:/after:/on:YYYY-MM-DD, during:today|yesterday|week|month|year|YYYY-MM.
// Messages use SQLite FTS5 (external-content table kept in sync by triggers); LIKE is the fallback.
// Snippets mark matches with \u0001…\u0002; the client escapes first, then wraps them in <mark>.

'use strict';

const MARK_OPEN = '\u0001';
const MARK_CLOSE = '\u0002';
const DAY = 86400000;
const EMPTY = () => ({ messages: [], people: [], channels: [], files: [], total: { messages: 0, people: 0, channels: 0, files: 0 } });

module.exports = function createSearch(api) {
  const { db, q, publicUser, onlineUsers, uploadShape } = api;

  // ------------------------------------------------------------ FTS5 setup (idempotent)
  const TRIGGERS = ['messages_fts_ai', 'messages_fts_ad', 'messages_fts_au'];
  let FTS = false;
  try {
    const had = new Set(db.prepare(`SELECT name FROM sqlite_master WHERE name IN ('messages_fts', ${TRIGGERS.map(() => '?').join(', ')})`)
      .all(...TRIGGERS).map((r) => r.name));
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(body, content='messages', content_rowid='id', tokenize='unicode61 remove_diacritics 2', prefix='2 3');
      CREATE TRIGGER IF NOT EXISTS messages_fts_ai AFTER INSERT ON messages BEGIN
        INSERT INTO messages_fts(rowid, body) VALUES (new.id, new.body);
      END;
      CREATE TRIGGER IF NOT EXISTS messages_fts_ad AFTER DELETE ON messages BEGIN
        INSERT INTO messages_fts(messages_fts, rowid, body) VALUES ('delete', old.id, old.body);
      END;
      CREATE TRIGGER IF NOT EXISTS messages_fts_au AFTER UPDATE OF body ON messages BEGIN
        INSERT INTO messages_fts(messages_fts, rowid, body) VALUES ('delete', old.id, old.body);
        INSERT INTO messages_fts(rowid, body) VALUES (new.id, new.body);
      END;`);
    const fresh = !had.has('messages_fts') || TRIGGERS.some((t) => !had.has(t));
    const indexed = db.prepare('SELECT COUNT(*) AS n FROM messages_fts_docsize').get().n;
    const stored = db.prepare('SELECT COUNT(*) AS n FROM messages').get().n;
    if ((fresh || indexed === 0 || indexed !== stored) && stored > 0) db.exec(`INSERT INTO messages_fts(messages_fts) VALUES ('rebuild')`);
    db.prepare(`SELECT rowid FROM messages_fts WHERE messages_fts MATCH ? LIMIT 1`).all('"probe"');
    FTS = true;
  } catch (e) {
    console.warn('[search] FTS5 unavailable, using LIKE search:', e.message);
    // Triggers that write to a missing FTS table would break every message insert: remove them.
    for (const t of TRIGGERS) { try { db.exec(`DROP TRIGGER IF EXISTS ${t}`); } catch {} }
    FTS = false;
  }

  const hasTable = (name) => !!q(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name);

  // ------------------------------------------------------------ helpers
  const sendJson = (res, status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
  const likeEsc = (s) => String(s).replace(/[\\%_]/g, (c) => '\\' + c);
  const WORDY = /[\p{L}\p{N}]/u;
  const clampInt = (v, lo, hi, d) => { if (v == null || v === '') return d; const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

  /** Split q into text terms, phrases and filters. Never throws. */
  function parse(raw) {
    const out = { terms: [], phrases: [], from: [], in: [], has: new Set(), is: new Set(), after: null, before: null, ranges: [], text: '' };
    const re = /([a-z]+):(?:"([^"]*)"?|(\S*))|"([^"]*)"?|(\S+)/gi;
    let m;
    const parts = [];
    while ((m = re.exec(raw))) {
      if (m[1]) {
        const key = m[1].toLowerCase(), val = (m[2] ?? m[3] ?? '').trim();
        if (['from', 'in', 'has', 'is', 'before', 'after', 'on', 'during'].includes(key)) { if (val) parts.push({ key, val }); continue; }
        parts.push({ word: m[0] });
      } else if (m[4] !== undefined) { if (m[4].trim()) out.phrases.push(m[4].trim().slice(0, 200)); }
      else if (m[5]) parts.push({ word: m[5] });
    }
    for (const p of parts) {
      if (p.word) { const w = p.word.replace(/^[-+]+/, '').slice(0, 100); if (w) out.terms.push(w); continue; }
      const v = p.val.toLowerCase();
      if (p.key === 'from') out.from.push(v);
      else if (p.key === 'in') out.in.push(v);
      else if (p.key === 'has') out.has.add(v.replace(/s$/, '') === 'pin' || v === 'pinned' ? 'pin' : v.replace(/s$/, ''));
      else if (p.key === 'is') out.is.add(v === 'pin' ? 'pinned' : v);
      else if (p.key === 'before' || p.key === 'after') out[p.key] = { val: v };
      else out.ranges.push({ key: p.key, val: v }); // on / during
    }
    out.terms = out.terms.slice(0, 16); out.phrases = out.phrases.slice(0, 6);
    out.text = [...out.terms, ...out.phrases].join(' ').trim();
    return out;
  }

  /** Local-midnight epoch ms for YYYY-MM-DD in the client's timezone (tz = Date#getTimezoneOffset minutes). */
  function dayStart(s, tz) {
    const m = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/.exec(String(s || ''));
    if (!m) return null;
    const y = +m[1], mo = +m[2], d = m[3] ? +m[3] : 1;
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return Date.UTC(y, mo - 1, d) + tz * 60000;
  }
  function todayStart(tz, nowMs) {
    const local = new Date(nowMs - tz * 60000);
    return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) + tz * 60000;
  }
  /** [from, to) time window from before/after/on/during, or null bounds. */
  function timeWindow(p, tz, nowMs) {
    let lo = null, hi = null;
    const tighten = (a, b) => { if (a != null) lo = lo == null ? a : Math.max(lo, a); if (b != null) hi = hi == null ? b : Math.min(hi, b); };
    if (p.after) { const t = dayStart(p.after.val, tz); if (t != null) tighten(t + DAY, null); }
    if (p.before) { const t = dayStart(p.before.val, tz); if (t != null) tighten(null, t); }
    for (const r of p.ranges) {
      const v = r.val, t0 = todayStart(tz, nowMs);
      if (v === 'today') tighten(t0, null);
      else if (v === 'yesterday') tighten(t0 - DAY, t0);
      else if (v === 'week' || v === 'this-week') tighten(t0 - 6 * DAY, null);
      else if (v === 'month' || v === 'this-month') tighten(t0 - 29 * DAY, null);
      else if (v === 'year' || v === 'this-year') tighten(t0 - 364 * DAY, null);
      else if (/^\d{4}-\d{1,2}$/.test(v)) {
        const [y, mo] = v.split('-').map(Number);
        const a = dayStart(v, tz); if (a != null) tighten(a, Date.UTC(mo === 12 ? y + 1 : y, mo === 12 ? 0 : mo, 1) + tz * 60000);
      } else { const t = dayStart(v, tz); if (t != null) tighten(t, t + DAY); }
    }
    return { lo, hi };
  }

  /** FTS5 MATCH expression built only from quoted strings: no operator can leak through. */
  function ftsExpr(p) {
    const quote = (s) => '"' + s.replace(/"/g, '""') + '"';
    const parts = [];
    for (const t of p.terms) if (WORDY.test(t)) parts.push(quote(t.replace(/[\u0000-\u001f]/g, ' ')) + '*');
    for (const ph of p.phrases) if (WORDY.test(ph)) parts.push(quote(ph.replace(/[\u0000-\u001f]/g, ' ')));
    return parts.join(' ');
  }
  /** Terms FTS can't index (emoji, symbols): matched with LIKE instead. */
  const likeOnlyTerms = (p) => [...p.terms.filter((t) => !WORDY.test(t)), ...p.phrases.filter((t) => !WORDY.test(t))];

  /** Own snippet for LIKE results / filter-only searches. */
  function makeSnippet(body, needles, width = 160) {
    const text = String(body || '').replace(/[\u0001\u0002]/g, '').replace(/\s+/g, ' ').trim();
    const ns = [...new Set(needles.map((n) => n.toLowerCase()).filter(Boolean))].sort((a, b) => b.length - a.length);
    const lower = text.toLowerCase();
    let first = -1;
    for (const n of ns) { const i = lower.indexOf(n); if (i >= 0 && (first < 0 || i < first)) first = i; }
    let start = 0;
    if (first > width / 3) start = first - Math.floor(width / 3);
    let piece = text.slice(start, start + width);
    const pre = start > 0 ? '…' : '', post = start + width < text.length ? '…' : '';
    if (ns.length) {
      const re = new RegExp(ns.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi');
      piece = piece.replace(re, (x) => MARK_OPEN + x + MARK_CLOSE);
    }
    return pre + piece + post;
  }

  // ------------------------------------------------------------ the search
  function run(me, params) {
    const raw = String(params.get('q') || '').slice(0, 500);
    const type = ['all', 'messages', 'people', 'channels', 'files'].includes(params.get('type')) ? params.get('type') : 'all';
    const limit = clampInt(params.get('limit'), 1, 50, 20);
    const offset = clampInt(params.get('offset'), 0, 10000, 0);
    const sort = params.get('sort') === 'recent' ? 'recent' : 'relevant';
    const tz = clampInt(params.get('tz'), -900, 900, 0);
    const want = (g) => type === 'all' || type === g;
    const out = EMPTY();
    const p = parse(raw);
    const hasFilters = p.from.length || p.in.length || p.has.size || p.is.size || p.after || p.before || p.ranges.length;
    if (!p.text && !hasFilters) return out;

    // ---- what this user may see
    const myTeams = api.teamsFor(me.id);
    const teamName = new Map(myTeams.map((t) => [t.id, t.name]));
    const chans = new Map();
    for (const c of q(`SELECT c.id, c.name, c.topic, c.team_id, c.kind FROM channels c JOIN team_members tm ON tm.team_id = c.team_id AND tm.user_id = ?
      WHERE c.kind != 'dm' AND (c.is_private = 0 OR c.id IN (SELECT channel_id FROM channel_members WHERE user_id = ?))`).all(me.id, me.id)) chans.set(c.id, c);
    for (const c of q(`SELECT c.id, c.name, c.topic, c.team_id, c.kind FROM channels c JOIN dm_members d ON d.channel_id = c.id AND d.user_id = ?
      WHERE c.kind = 'dm'`).all(me.id)) chans.set(c.id, c);

    const userCache = new Map();
    const userById = (id) => {
      if (!userCache.has(id)) userCache.set(id, q('SELECT id, handle, name, color, status, avatar_url, github FROM users WHERE id = ?').get(id) || null);
      const u = userCache.get(id);
      return u ? publicUser(u) : { id, handle: 'unknown', name: 'Someone', color: '#8e8e93', status: '', avatar: '', github: '' };
    };
    const dmCache = new Map();
    const dmWith = (cid) => {
      if (!dmCache.has(cid)) dmCache.set(cid, q('SELECT user_id FROM dm_members WHERE channel_id = ? AND user_id != ?').all(cid, me.id).map((r) => userById(r.user_id)));
      return dmCache.get(cid);
    };
    const where = (c) => {
      const dm = c.kind === 'dm';
      return { channelId: c.id, channelName: dm ? null : c.name, dm, teamId: dm ? null : c.team_id, teamName: dm ? null : teamName.get(c.team_id) || null };
    };

    // ---- message-level filters (shared by messages and files)
    const conds = ['m.deleted_at IS NULL'];
    const args = [];
    let impossible = false;
    let scope = [...chans.keys()];
    if (p.from.length) {
      const ids = [];
      for (const f of p.from) {
        const h = f.replace(/^@/, '');
        if (h === 'me') { ids.push(me.id); continue; }
        const u = q('SELECT id FROM users WHERE handle = ?').get(h);
        if (u) ids.push(u.id);
      }
      if (!ids.length) impossible = true;
      else { conds.push(`m.user_id IN (${ids.map(() => '?').join(',')})`); args.push(...ids); }
    }
    if (p.in.length) {
      const allowed = new Set();
      for (const v of p.in) {
        if (v.startsWith('@') || (!v.startsWith('#') && ![...chans.values()].some((c) => c.kind !== 'dm' && c.name === v))) {
          const h = v.replace(/^@/, '');
          const u = h === 'me' ? { id: me.id } : q('SELECT id FROM users WHERE handle = ?').get(h);
          if (!u) continue;
          for (const c of chans.values()) {
            if (c.kind !== 'dm') continue;
            const others = dmWith(c.id).map((x) => x.id);
            if (u.id === me.id ? others.length === 0 : others.includes(u.id)) allowed.add(c.id);
          }
        } else {
          const name = v.replace(/^#/, '');
          for (const c of chans.values()) if (c.kind !== 'dm' && c.name === name) allowed.add(c.id);
        }
      }
      scope = scope.filter((id) => allowed.has(id));
    }
    if (!scope.length) impossible = true;
    for (const h of p.has) {
      if (h === 'file' || h === 'attachment') conds.push(`m.files != ''`);
      else if (h === 'image' || h === 'photo' || h === 'img') conds.push(`m.files LIKE '%"mime":"image/%'`);
      else if (h === 'video') conds.push(`m.files LIKE '%"mime":"video/%'`);
      else if (h === 'pdf') conds.push(`m.files LIKE '%"mime":"application/pdf"%'`);
      else if (h === 'link' || h === 'url') conds.push(`(m.body LIKE '%http://%' OR m.body LIKE '%https://%')`);
      else if (h === 'code') conds.push(`m.body LIKE '%\`%'`);
      else if (h === 'pin') { if (hasTable('pins')) conds.push('EXISTS (SELECT 1 FROM pins pn WHERE pn.message_id = m.id)'); else impossible = true; }
      else if (h === 'reaction') { if (hasTable('reactions')) conds.push('EXISTS (SELECT 1 FROM reactions rx WHERE rx.message_id = m.id)'); else impossible = true; }
      else if (h === 'mention') conds.push(`m.body LIKE '%@%'`);
      else impossible = true;
    }
    for (const s of p.is) {
      if (s === 'pinned') { if (hasTable('pins')) conds.push('EXISTS (SELECT 1 FROM pins pn WHERE pn.message_id = m.id)'); else impossible = true; }
      else if (s === 'saved') { if (hasTable('saved')) { conds.push('EXISTS (SELECT 1 FROM saved sv WHERE sv.message_id = m.id AND sv.user_id = ?)'); args.push(me.id); } else impossible = true; }
      else if (s === 'dm') scope = scope.filter((id) => chans.get(id).kind === 'dm');
      else if (s === 'thread' || s === 'reply') conds.push('m.reply_to IS NOT NULL');
      else impossible = true;
    }
    if (!scope.length) impossible = true;
    const win = timeWindow(p, tz, Date.now());
    if (win.lo != null) { conds.push('m.created_at >= ?'); args.push(win.lo); }
    if (win.hi != null) { conds.push('m.created_at < ?'); args.push(win.hi); }
    if (win.lo != null && win.hi != null && win.lo >= win.hi) impossible = true;
    conds.push('m.channel_id IN (SELECT value FROM json_each(?))');
    args.push(JSON.stringify(scope));

    const parseFiles = (s) => { if (!s) return []; try { const a = JSON.parse(s); return Array.isArray(a) ? a.filter((f) => f && f.id).map((f) => uploadShape(f)) : []; } catch { return []; } };

    // ---- messages
    if (want('messages') && !impossible) {
      const fts = FTS ? ftsExpr(p) : '';
      const likeTerms = FTS ? likeOnlyTerms(p) : [...p.terms, ...p.phrases];
      const mc = [...conds], ma = [...args];
      for (const t of likeTerms) { mc.push(`m.body LIKE ? ESCAPE '\\'`); ma.push('%' + likeEsc(t) + '%'); }
      const needles = [...p.terms, ...p.phrases];
      try {
        let rows, total;
        if (fts) {
          const order = sort === 'recent' ? 'm.created_at DESC, m.id DESC' : 'bm25(messages_fts) ASC, m.created_at DESC';
          const base = `FROM messages_fts JOIN messages m ON m.id = messages_fts.rowid WHERE messages_fts MATCH ? AND ${mc.join(' AND ')}`;
          rows = q(`SELECT m.id, m.channel_id, m.user_id, m.body, m.files, m.created_at,
              snippet(messages_fts, 0, char(1), char(2), '…', 28) AS snip ${base} ORDER BY ${order} LIMIT ? OFFSET ?`).all(fts, ...ma, limit, offset);
          total = q(`SELECT COUNT(*) AS n ${base}`).get(fts, ...ma).n;
        } else if (likeTerms.length || hasFilters) {
          const base = `FROM messages m WHERE ${mc.join(' AND ')}`;
          rows = q(`SELECT m.id, m.channel_id, m.user_id, m.body, m.files, m.created_at ${base} ORDER BY m.created_at DESC, m.id DESC LIMIT ? OFFSET ?`).all(...ma, limit, offset);
          total = q(`SELECT COUNT(*) AS n ${base}`).get(...ma).n;
        } else rows = [], total = 0;
        out.total.messages = total;
        out.messages = rows.map((r) => {
          const c = chans.get(r.channel_id);
          let snippet = r.snip != null && likeTerms.length === 0 ? String(r.snip) : makeSnippet(r.body, needles);
          if (snippet.length > 400) snippet = snippet.slice(0, 400) + '…';
          return { id: r.id, ...where(c), dmWith: c.kind === 'dm' ? dmWith(c.id) : [], user: userById(r.user_id), at: r.created_at, snippet, files: parseFiles(r.files) };
        });
      } catch (e) {
        console.warn('[search] message query failed:', e.message);
        out.messages = []; out.total.messages = 0;
      }
    }

    // ---- files (attachments of visible, non-deleted messages)
    if (want('files') && !impossible) {
      const fc = [...conds, `m.files != ''`], fa = [...args];
      for (const t of [...p.terms, ...p.phrases]) { fc.push(`json_extract(j.value, '$.name') LIKE ? ESCAPE '\\'`); fa.push('%' + likeEsc(t) + '%'); }
      if (p.has.has('image') || p.has.has('photo') || p.has.has('img')) fc.push(`json_extract(j.value, '$.mime') LIKE 'image/%'`);
      if (p.has.has('video')) fc.push(`json_extract(j.value, '$.mime') LIKE 'video/%'`);
      if (p.has.has('pdf')) fc.push(`json_extract(j.value, '$.mime') = 'application/pdf'`);
      const base = `FROM messages m, json_each(CASE WHEN json_valid(m.files) AND json_type(m.files) = 'array' THEN m.files ELSE '[]' END) j WHERE ${fc.join(' AND ')}`;
      try {
        const rows = q(`SELECT m.id, m.channel_id, m.user_id, m.created_at, j.value AS f ${base} ORDER BY m.created_at DESC, m.id DESC, j.key ASC LIMIT ? OFFSET ?`).all(...fa, limit, offset);
        out.total.files = q(`SELECT COUNT(*) AS n ${base}`).get(...fa).n;
        out.files = rows.map((r) => {
          let f = null; try { f = JSON.parse(r.f); } catch {}
          if (!f || !f.id) return null;
          const c = chans.get(r.channel_id);
          return { ...uploadShape(f), messageId: r.id, ...where(c), dmWith: c.kind === 'dm' ? dmWith(c.id) : [], user: userById(r.user_id), at: r.created_at };
        }).filter(Boolean);
      } catch (e) {
        console.warn('[search] file query failed:', e.message);
        out.files = []; out.total.files = 0;
      }
    }

    // ---- people and channels: only for free text (filters alone describe messages)
    const words = [...p.terms, ...p.phrases].map((t) => t.toLowerCase().replace(/^[@#]/, '')).filter(Boolean);
    if (want('people') && words.length) {
      const pc = [], pa = [me.id];
      for (const w of words) { pc.push(`(u.handle LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\')`); pa.push(likeEsc(w) + '%', likeEsc(w) + '%', '% ' + likeEsc(w) + '%'); }
      const base = `FROM users u WHERE (u.id = ? OR u.id IN (SELECT y.user_id FROM team_members x JOIN team_members y ON x.team_id = y.team_id WHERE x.user_id = ?)) AND ${pc.join(' AND ')}`;
      const first = words[0];
      try {
        const rows = q(`SELECT u.id, u.handle, u.name, u.color, u.status, u.avatar_url, u.github ${base}
          ORDER BY (u.handle = ?) DESC, (u.handle LIKE ? ESCAPE '\\') DESC, (u.name LIKE ? ESCAPE '\\') DESC, u.name COLLATE NOCASE LIMIT ? OFFSET ?`)
          .all(me.id, ...pa, first, likeEsc(first) + '%', likeEsc(first) + '%', limit, type === 'people' ? offset : 0);
        out.total.people = q(`SELECT COUNT(*) AS n ${base}`).get(me.id, ...pa).n;
        out.people = rows.map((u) => ({ ...publicUser(u), online: onlineUsers.has(u.id), me: u.id === me.id }));
      } catch (e) { console.warn('[search] people query failed:', e.message); }
    }
    if (want('channels') && words.length) {
      const list = [...chans.values()].filter((c) => c.kind !== 'dm')
        .filter((c) => words.every((w) => c.name.toLowerCase().includes(w) || String(c.topic || '').toLowerCase().includes(w)));
      const score = (c) => (c.name.toLowerCase() === words[0] ? 0 : c.name.toLowerCase().startsWith(words[0]) ? 1 : c.name.toLowerCase().includes(words[0]) ? 2 : 3);
      list.sort((a, b) => score(a) - score(b) || a.name.localeCompare(b.name));
      out.total.channels = list.length;
      const o = type === 'channels' ? offset : 0;
      out.channels = list.slice(o, o + limit).map((c) => ({ id: c.id, name: c.name, topic: c.topic || '', teamId: c.team_id, teamName: teamName.get(c.team_id) || null }));
    }
    return out;
  }

  return {
    fts: () => FTS,
    route: async (req, res, url, me) => {
      if (url.pathname !== '/api/search') return false;
      if (req.method !== 'GET') { sendJson(res, 405, { error: 'Use GET.' }); return true; }
      let result;
      try { result = run(me, url.searchParams); }
      catch (e) { console.error('[search]', e); result = EMPTY(); }
      sendJson(res, 200, result);
      return true;
    },
  };
};
