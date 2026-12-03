// Canvases: Slack-style live docs. One canvas per channel/DM, plus standalone team canvases.
// Blocks are stored one row each with a fractional `pos`; edits sync over WS per block (last write wins + version).
// Mounted by server.js: require('./canvases')({ ...moduleApi(), canManageChannel }) -> { route, handleWs }

const USER_COLS = 'u.id, u.handle, u.name, u.color, u.status, u.avatar_url, u.github';
const TYPES = new Set(['p', 'h1', 'h2', 'h3', 'ul', 'ol', 'todo', 'quote', 'callout', 'code', 'divider', 'image', 'table']);
const MAX_TEXT = 20000;
const MAX_BLOCKS = 2000;
const BLOCK_ID = /^[A-Za-z0-9_-]{4,24}$/;
// Canvas + callout icons are SVG keys drawn by the client (public/js/canvas.js CV_ICONS). Never emoji.
const ICONS = new Set(['doc', 'rocket', 'calendar', 'bolt', 'bug', 'chart', 'bulb', 'check', 'target', 'wrench', 'box', 'flame',
  'flask', 'palette', 'megaphone', 'map', 'flag', 'chat', 'book', 'layers', 'alert', 'star', 'code', 'terminal', 'heart', 'globe', 'info', 'lock']);
const iconKey = (v, d) => (ICONS.has(String(v || '')) ? String(v) : d);

// ------------------------------------------------------------ templates
let bseq = 0;
const bid = () => `t${Date.now().toString(36)}${(bseq++ % 1296).toString(36).padStart(2, '0')}${Math.random().toString(36).slice(2, 6)}`;
const B = (type, text = '', data = {}) => ({ id: bid(), type, text, data });
const TEMPLATES = {
  blank: { name: 'Blank', icon: 'doc', desc: 'Start from nothing', blocks: () => [B('p')] },
  brief: {
    name: 'Project brief', icon: 'rocket', desc: 'Goals, scope, owners and milestones', blocks: () => [
      B('callout', 'One line on what this project is and why it matters.', { icon: 'bulb' }),
      B('h2', 'Problem'), B('p', 'What hurts today? Who feels it?'),
      B('h2', 'Goals'), B('ul', 'Ship a working v1'), B('ul', 'Make it fast'),
      B('h2', 'Non-goals'), B('ul', 'Things we are deliberately not doing'),
      B('h2', 'Milestones'),
      B('table', '', { rows: [['Milestone', 'Owner', 'Due'], ['Prototype', '', ''], ['Beta', '', ''], ['Launch', '', '']] }),
      B('h2', 'Open questions'), B('todo', 'Decide on the stack', { checked: false }),
    ],
  },
  meeting: {
    name: 'Meeting notes', icon: 'calendar', desc: 'Agenda, notes, decisions, action items', blocks: () => [
      B('p', '**Date:** \n**Attendees:** '),
      B('h2', 'Agenda'), B('ol', 'Updates'), B('ol', 'Discussion'),
      B('h2', 'Notes'), B('ul', ''),
      B('h2', 'Decisions'), B('callout', 'Write down what was decided, so nobody has to remember.', { icon: 'check' }),
      B('h2', 'Action items'), B('todo', '', { checked: false }),
    ],
  },
  hackathon: {
    name: 'Hackathon plan', icon: 'bolt', desc: 'Idea, team, stack, timeline, demo', blocks: () => [
      B('callout', 'Build something you would actually use. Ship before you sleep.', { icon: 'bolt' }),
      B('h2', 'The idea'), B('p', 'One sentence pitch.'),
      B('h2', 'Team'),
      B('table', '', { rows: [['Who', 'Role', 'Owns'], ['', 'Frontend', ''], ['', 'Backend', ''], ['', 'Design + demo', '']] }),
      B('h2', 'Stack'), B('code', 'frontend: \nbackend: \nhosting: ', { lang: 'yaml' }),
      B('h2', 'Timeline'), B('todo', 'Hour 0: scope it down', { checked: false }), B('todo', 'Hour 6: something runs end to end', { checked: false }),
      B('todo', 'Hour 20: feature freeze, polish', { checked: false }), B('todo', 'Hour 23: record the demo', { checked: false }),
      B('h2', 'Demo script'), B('ol', 'Problem in one line'), B('ol', 'Live demo'), B('ol', 'What is next'),
    ],
  },
  bugs: {
    name: 'Bug triage', icon: 'bug', desc: 'Repro, severity, owners, fixes', blocks: () => [
      B('callout', 'P0 = broken for everyone · P1 = broken for some · P2 = annoying', { icon: 'alert' }),
      B('h2', 'Open bugs'),
      B('table', '', { rows: [['Bug', 'Severity', 'Owner', 'Status'], ['', 'P1', '', 'New'], ['', 'P2', '', 'New']] }),
      B('h2', 'Repro steps'), B('ol', ''),
      B('h2', 'Logs'), B('code', '', { lang: 'text' }),
      B('h2', 'Fixes'), B('todo', '', { checked: false }),
    ],
  },
  weekly: {
    name: 'Weekly update', icon: 'chart', desc: 'Shipped, in progress, blockers, next', blocks: () => [
      B('p', '**Week of** '),
      B('h2', 'Shipped'), B('ul', ''),
      B('h2', 'In progress'), B('ul', ''),
      B('h2', 'Blockers'), B('callout', 'Anything slowing you down? Say it here.', { icon: 'flag' }),
      B('h2', 'Next week'), B('todo', '', { checked: false }),
    ],
  },
};

module.exports = function createCanvases(api) {
  const { db, q, now, publicUser, channelInfo, channelAccess, audience, notifyUser, conns, emit, canManageChannel } = api;

  db.exec(`
  CREATE TABLE IF NOT EXISTS canvases (
    id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    channel_id INTEGER REFERENCES channels(id) ON DELETE CASCADE, kind TEXT NOT NULL DEFAULT 'channel',
    title TEXT NOT NULL, emoji TEXT NOT NULL DEFAULT 'doc', creator_id INTEGER NOT NULL, locked INTEGER NOT NULL DEFAULT 0,
    locked_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, updated_by INTEGER);
  CREATE UNIQUE INDEX IF NOT EXISTS canvases_one_per_channel ON canvases(channel_id) WHERE kind = 'channel';
  CREATE INDEX IF NOT EXISTS canvases_by_team ON canvases(team_id, updated_at);
  CREATE TABLE IF NOT EXISTS canvas_blocks (
    canvas_id INTEGER NOT NULL REFERENCES canvases(id) ON DELETE CASCADE, id TEXT NOT NULL, pos REAL NOT NULL,
    type TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', data TEXT NOT NULL DEFAULT '{}', version INTEGER NOT NULL DEFAULT 1,
    updated_by INTEGER, updated_at INTEGER NOT NULL, PRIMARY KEY (canvas_id, id));
  CREATE INDEX IF NOT EXISTS canvas_blocks_pos ON canvas_blocks(canvas_id, pos);
  CREATE TABLE IF NOT EXISTS canvas_comments (
    id INTEGER PRIMARY KEY, canvas_id INTEGER NOT NULL REFERENCES canvases(id) ON DELETE CASCADE, block_id TEXT NOT NULL,
    user_id INTEGER NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS canvas_comments_by ON canvas_comments(canvas_id, block_id);`);

  // ------------------------------------------------------------ helpers
  function send(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  }
  const getCanvas = (id) => q('SELECT * FROM canvases WHERE id = ?').get(Number(id)) || null;
  const userRow = (id) => (id ? q(`SELECT ${USER_COLS} FROM users u WHERE u.id = ?`).get(id) : null);
  const isTeamMember = (teamId, userId) => !!q('SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ?').get(teamId, userId);
  const isTeamOwner = (teamId, userId) => !!q(`SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ? AND role = 'owner'`).get(teamId, userId);

  /** Can this user see (and so, unless locked, edit) the canvas? Channel canvases follow channelAccess. */
  function canView(userId, cv) {
    if (!cv) return false;
    if (cv.channel_id) return channelAccess(userId, cv.channel_id);
    return isTeamMember(cv.team_id, userId);
  }
  /** Lock / rename / delete. Channel canvas: channel managers (rename + delete also the creator; in DMs the creator does all). */
  function perms(userId, cv) {
    if (cv.kind === 'channel') {
      const ch = channelInfo(cv.channel_id);
      const dm = ch?.kind === 'dm';
      const manager = canManageChannel(userId, cv.channel_id);
      const creator = cv.creator_id === userId;
      const canLock = manager || (dm && creator);
      const canManage = manager || creator;
      return { canLock, canRename: canManage, canDelete: canManage, canEdit: !cv.locked || canLock };
    }
    const owner = isTeamOwner(cv.team_id, userId) || cv.creator_id === userId;
    return { canLock: owner, canRename: owner, canDelete: owner, canEdit: !cv.locked || owner };
  }
  /** User ids that may see the canvas. */
  function canvasAudience(cv) {
    if (cv.channel_id) return audience(cv.channel_id);
    return q('SELECT user_id FROM team_members WHERE team_id = ?').all(cv.team_id).map((r) => r.user_id);
  }
  function shape(cv, viewerId) {
    const ch = cv.channel_id ? channelInfo(cv.channel_id) : null;
    const editor = userRow(cv.updated_by);
    const creator = userRow(cv.creator_id);
    const lockedBy = cv.locked ? userRow(cv.locked_by) : null;
    const out = {
      id: cv.id, kind: cv.kind, teamId: ch?.kind === 'dm' ? null : cv.team_id, channelId: cv.channel_id || null, dm: ch?.kind === 'dm',
      channelName: ch && ch.kind !== 'dm' ? (q('SELECT name FROM channels WHERE id = ?').get(ch.id)?.name || '') : '',
      channelPrivate: !!ch?.is_private,
      title: cv.title, icon: iconKey(cv.emoji, 'doc'), locked: !!cv.locked, lockedBy: lockedBy ? publicUser(lockedBy) : null,
      creator: creator ? publicUser(creator) : null, createdAt: cv.created_at, updatedAt: cv.updated_at,
      updatedBy: editor ? publicUser(editor) : null,
      blockCount: q('SELECT COUNT(*) AS n FROM canvas_blocks WHERE canvas_id = ?').get(cv.id).n,
    };
    if (viewerId) Object.assign(out, perms(viewerId, cv));
    return out;
  }
  function blockShape(r) {
    let data = {};
    try { data = JSON.parse(r.data || '{}'); } catch {}
    return { id: r.id, type: r.type, text: r.text, data, pos: r.pos, version: r.version, by: r.updated_by, at: r.updated_at };
  }
  const blocksOf = (canvasId) => q('SELECT * FROM canvas_blocks WHERE canvas_id = ? ORDER BY pos, id').all(canvasId).map(blockShape);

  const str = (v, n) => String(v ?? '').replace(/\r\n?/g, '\n').slice(0, n);
  const oneLine = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  /** Whitelist block data per type. Never stores raw HTML; text is light markdown rendered (escaped) on the client. */
  function cleanData(type, d, canvasId) {
    d = d && typeof d === 'object' ? d : {};
    const out = {};
    if (type === 'todo') {
      out.checked = !!d.checked;
      const a = Number(d.assignee);
      if (a && Number.isInteger(a)) out.assignee = a;
    }
    if (type === 'callout') out.icon = iconKey(d.icon, 'bulb');
    if (type === 'code') out.lang = String(d.lang || '').replace(/[^\w+#.-]/g, '').slice(0, 20);
    if (type === 'ol' && Number.isInteger(Number(d.start)) && Number(d.start) > 1) out.start = Math.min(9999, Number(d.start));
    if (type === 'image') {
      const up = d.uploadId ? q('SELECT id, name, mime, w, h FROM uploads WHERE id = ?').get(String(d.uploadId)) : null;
      if (up && /^image\//.test(up.mime || '')) {
        out.uploadId = up.id; out.url = `/files/${up.id}/${encodeURIComponent(up.name)}`;
        out.w = Number(up.w) || Number(d.w) || 0; out.h = Number(up.h) || Number(d.h) || 0;
      }
      if (['s', 'm', 'l'].includes(d.size)) out.size = d.size;
    }
    if (type === 'table') {
      let rows = Array.isArray(d.rows) ? d.rows.slice(0, 40) : [];
      const cols = Math.max(1, Math.min(12, Math.max(...rows.map((r) => (Array.isArray(r) ? r.length : 0)), 1)));
      rows = rows.map((r) => Array.from({ length: cols }, (_, i) => str(Array.isArray(r) ? r[i] : '', 1000)));
      if (!rows.length) rows = [['', ''], ['', '']];
      out.rows = rows;
    }
    void canvasId;
    return out;
  }
  function cleanBlock(b, canvasId) {
    if (!b || typeof b !== 'object') return null;
    const id = String(b.id || '');
    const type = String(b.type || 'p');
    if (!BLOCK_ID.test(id) || !TYPES.has(type)) return null;
    const text = type === 'divider' || type === 'table' ? '' : str(b.text, MAX_TEXT);
    return { id, type, text, data: cleanData(type, b.data, canvasId) };
  }
  /** Fractional position right after `afterId` (null = at the top). Renumbers when the gap gets too small. */
  function posAfter(canvasId, afterId, skipId) {
    const list = q('SELECT id, pos FROM canvas_blocks WHERE canvas_id = ? ORDER BY pos, id').all(canvasId).filter((r) => r.id !== skipId);
    if (!list.length) return { pos: 1024 };
    if (!afterId) return { pos: list[0].pos - 1024 };
    let i = list.findIndex((r) => r.id === afterId);
    if (i < 0) i = list.length - 1; // unknown anchor: append
    const lo = list[i].pos, next = list[i + 1];
    if (!next) return { pos: lo + 1024 };
    if (next.pos - lo < 1e-6) return { renumber: true };
    return { pos: (lo + next.pos) / 2 };
  }
  function renumber(canvasId) {
    const list = q('SELECT id FROM canvas_blocks WHERE canvas_id = ? ORDER BY pos, id').all(canvasId);
    const up = q('UPDATE canvas_blocks SET pos = ? WHERE canvas_id = ? AND id = ?');
    const out = {};
    list.forEach((r, i) => { up.run((i + 1) * 1024, canvasId, r.id); out[r.id] = (i + 1) * 1024; });
    return out;
  }
  function touch(cv, userId) {
    q('UPDATE canvases SET updated_at = ?, updated_by = ? WHERE id = ?').run(now(), userId, cv.id);
  }
  function createCanvas({ teamId, channelId, kind, title, icon, creatorId, template }) {
    const t = TEMPLATES[template] || TEMPLATES.blank;
    const at = now();
    const r = q(`INSERT INTO canvases (team_id, channel_id, kind, title, emoji, creator_id, created_at, updated_at, updated_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(teamId, channelId || null, kind, title, icon || t.icon, creatorId, at, at, creatorId);
    const id = Number(r.lastInsertRowid);
    const ins = q('INSERT INTO canvas_blocks (canvas_id, id, pos, type, text, data, version, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)');
    t.blocks().forEach((b, i) => {
      const c = cleanBlock(b, id);
      if (c) ins.run(id, c.id, (i + 1) * 1024, c.type, c.text, JSON.stringify(c.data), creatorId, at);
    });
    return getCanvas(id);
  }

  // ------------------------------------------------------------ live: viewers + broadcast
  /** canvasId -> Map(cid -> { userId, blockId, at }) */
  const viewers = new Map();
  const viewerList = (canvasId) => [...(viewers.get(canvasId) || new Map())].map(([cid, v]) => {
    const u = userRow(v.userId);
    return { cid, user: u ? publicUser(u) : { id: v.userId, name: 'Someone', color: '#8e8e93' }, blockId: v.blockId || null };
  });
  /** Send to the open sockets that are viewing this canvas and still have access. */
  function toViewers(cv, obj, exceptCid) {
    const room = viewers.get(cv.id); if (!room || !room.size) return;
    const allowed = new Set(canvasAudience(cv));
    const s = JSON.stringify(obj);
    for (const [cid, v] of room) {
      const c = conns.get(cid);
      if (!c || !allowed.has(v.userId)) { room.delete(cid); continue; }
      if (cid !== exceptCid && c.ws.readyState === 1) c.ws.send(s);
    }
  }
  function sendPresence(cv) { toViewers(cv, { t: 'canvas.presence', canvasId: cv.id, viewers: viewerList(cv.id) }); }
  /** Metadata changed (created, renamed, locked, deleted): every connection whose user can see it, each with their own perms. */
  function broadcastMeta(cv) {
    const allowed = new Set(canvasAudience(cv));
    const cache = new Map();
    for (const c of conns.values()) {
      if (!allowed.has(c.user.id)) continue;
      if (!cache.has(c.user.id)) cache.set(c.user.id, shape(cv, c.user.id));
      emit(c.ws, { t: 'canvas.meta', canvas: cache.get(c.user.id) });
    }
  }
  function broadcastDeleted(cv, who) {
    for (const c of conns.values()) if (who.has(c.user.id)) emit(c.ws, { t: 'canvas.deleted', canvasId: cv.id, channelId: cv.channel_id || null, teamId: cv.team_id });
    viewers.delete(cv.id);
  }
  function leaveAll(cid) {
    for (const [id, room] of viewers) {
      if (room.delete(cid)) {
        const cv = getCanvas(id);
        if (cv) sendPresence(cv);
        if (!room.size) viewers.delete(id);
      }
    }
  }
  // sockets close without telling us: sweep rooms for dead connections
  const sweep = setInterval(() => {
    for (const [id, room] of viewers) {
      let changed = false;
      for (const cid of room.keys()) if (!conns.has(cid)) { room.delete(cid); changed = true; }
      if (!room.size) viewers.delete(id);
      else if (changed) { const cv = getCanvas(id); if (cv) sendPresence(cv); }
    }
  }, 5000);
  sweep.unref?.();

  const notifyAssignee = (cv, me, uid, text) => {
    if (!uid || uid === me.id || !canView(uid, cv)) return;
    try {
      notifyUser(uid, 'mention', { actorId: me.id, channelId: cv.channel_id || null,
        body: `${cv.title}: assigned you “${String(text || 'a task').replace(/[*`_~]/g, '').slice(0, 120)}”` });
    } catch (e) { console.error('canvas notify', e); }
  };

  // rate limit per connection: generous for typing, stops floods
  const rate = new Map();
  function allow(cid) {
    const t = now(), r = rate.get(cid) || { t, n: 0 };
    if (t - r.t > 10000) { r.t = t; r.n = 0; }
    r.n++; rate.set(cid, r);
    return r.n <= 600;
  }

  function op(cid, conn, cv, o) {
    const me = conn.user;
    const p = perms(me.id, cv);
    const fail = (error) => emit(conn.ws, { t: 'canvas.error', canvasId: cv.id, error, blockId: o?.block?.id || o?.blockId || null });
    if (!p.canEdit) return fail('This canvas is locked.');
    const k = String(o?.k || '');
    const at = now();

    if (k === 'upsert' || k === 'insert') {
      const b = cleanBlock(o.block, cv.id);
      if (!b) return fail('Bad block.');
      const cur = q('SELECT * FROM canvas_blocks WHERE canvas_id = ? AND id = ?').get(cv.id, b.id);
      let pos = cur?.pos;
      let renum = null;
      if (!cur) {
        if (q('SELECT COUNT(*) AS n FROM canvas_blocks WHERE canvas_id = ?').get(cv.id).n >= MAX_BLOCKS) return fail('This canvas is full.');
        let r = posAfter(cv.id, o.after ? String(o.after) : null);
        if (r.renumber) { renum = renumber(cv.id); r = posAfter(cv.id, o.after ? String(o.after) : null); }
        pos = r.pos;
        q('INSERT INTO canvas_blocks (canvas_id, id, pos, type, text, data, version, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)')
          .run(cv.id, b.id, pos, b.type, b.text, JSON.stringify(b.data), me.id, at);
      } else {
        q('UPDATE canvas_blocks SET type = ?, text = ?, data = ?, version = version + 1, updated_by = ?, updated_at = ? WHERE canvas_id = ? AND id = ?')
          .run(b.type, b.text, JSON.stringify(b.data), me.id, at, cv.id, b.id);
      }
      if (b.type === 'todo' && b.data.assignee) {
        let prev = null; try { prev = cur ? JSON.parse(cur.data).assignee : null; } catch {}
        if (prev !== b.data.assignee) notifyAssignee(cv, me, b.data.assignee, b.text);
      }
      touch(cv, me.id);
      if (renum) toViewers(cv, { t: 'canvas.positions', canvasId: cv.id, pos: renum });
      const row = q('SELECT * FROM canvas_blocks WHERE canvas_id = ? AND id = ?').get(cv.id, b.id);
      toViewers(cv, { t: 'canvas.block', canvasId: cv.id, block: blockShape(row), cid, by: me.id, at, nonce: o.nonce || null });
      return;
    }
    if (k === 'move') {
      const id = String(o.blockId || '');
      if (!q('SELECT 1 FROM canvas_blocks WHERE canvas_id = ? AND id = ?').get(cv.id, id)) return fail('That block is gone.');
      const after = o.after ? String(o.after) : null;
      if (after === id) return;
      let r = posAfter(cv.id, after, id), renum = null;
      if (r.renumber) { renum = renumber(cv.id); r = posAfter(cv.id, after, id); }
      q('UPDATE canvas_blocks SET pos = ?, updated_by = ?, updated_at = ? WHERE canvas_id = ? AND id = ?').run(r.pos, me.id, at, cv.id, id);
      touch(cv, me.id);
      const pos = renum || {};
      pos[id] = r.pos;
      toViewers(cv, { t: 'canvas.positions', canvasId: cv.id, pos, cid, by: me.id, at });
      return;
    }
    if (k === 'delete') {
      const id = String(o.blockId || '');
      const ok = q('DELETE FROM canvas_blocks WHERE canvas_id = ? AND id = ?').run(cv.id, id).changes;
      if (!ok) return;
      q('DELETE FROM canvas_comments WHERE canvas_id = ? AND block_id = ?').run(cv.id, id);
      if (!q('SELECT 1 FROM canvas_blocks WHERE canvas_id = ? LIMIT 1').get(cv.id)) {
        // never leave a canvas with zero blocks: there must be somewhere to type
        const nb = { id: bid(), type: 'p', text: '', data: {} };
        q('INSERT INTO canvas_blocks (canvas_id, id, pos, type, text, data, version, updated_by, updated_at) VALUES (?, ?, 1024, ?, ?, ?, 1, ?, ?)')
          .run(cv.id, nb.id, nb.type, '', '{}', me.id, at);
        toViewers(cv, { t: 'canvas.block', canvasId: cv.id, block: blockShape(q('SELECT * FROM canvas_blocks WHERE canvas_id = ? AND id = ?').get(cv.id, nb.id)), cid: null, by: me.id, at });
      }
      touch(cv, me.id);
      toViewers(cv, { t: 'canvas.blockDeleted', canvasId: cv.id, blockId: id, cid, by: me.id, at });
      return;
    }
    fail('Unknown edit.');
  }

  function handleWs(cid, m) {
    if (!m || typeof m.t !== 'string' || !m.t.startsWith('canvas.')) return false;
    const conn = conns.get(cid);
    if (!conn) return true;
    if (!allow(cid)) return true;
    const me = conn.user;
    const cv = getCanvas(m.canvasId);
    if (!cv || !canView(me.id, cv)) {
      if (m.t !== 'canvas.leave') emit(conn.ws, { t: 'canvas.error', canvasId: Number(m.canvasId) || null, error: 'Canvas not found.', gone: true });
      if (cv) { viewers.get(cv.id)?.delete(cid); }
      return true;
    }
    switch (m.t) {
      case 'canvas.join': {
        for (const [id, room] of viewers) if (id !== cv.id && room.has(cid)) { room.delete(cid); const o = getCanvas(id); if (o) sendPresence(o); }
        if (!viewers.has(cv.id)) viewers.set(cv.id, new Map());
        viewers.get(cv.id).set(cid, { userId: me.id, blockId: null, at: now() });
        sendPresence(cv);
        break;
      }
      case 'canvas.leave': {
        const room = viewers.get(cv.id);
        if (room?.delete(cid)) { sendPresence(cv); if (!room.size) viewers.delete(cv.id); }
        break;
      }
      case 'canvas.focus': {
        const v = viewers.get(cv.id)?.get(cid); if (!v) break;
        const b = m.blockId ? String(m.blockId).slice(0, 24) : null;
        if (v.blockId === b) break;
        v.blockId = b;
        sendPresence(cv);
        break;
      }
      case 'canvas.op': {
        if (!viewers.get(cv.id)?.has(cid)) { // implicit join so an edit is never lost
          if (!viewers.has(cv.id)) viewers.set(cv.id, new Map());
          viewers.get(cv.id).set(cid, { userId: me.id, blockId: null, at: now() });
        }
        const ops = Array.isArray(m.ops) ? m.ops.slice(0, 50) : [m.op];
        for (const o of ops) { try { op(cid, conn, cv, o); } catch (e) { console.error('canvas op', e); } }
        break;
      }
      default: break;
    }
    return true;
  }

  // ------------------------------------------------------------ routes
  async function route(req, res, url, me, readJson) {
    const p = url.pathname;
    if (p !== '/api/canvases' && !p.startsWith('/api/canvases/')) return false;

    if (p === '/api/canvases/templates' && req.method === 'GET') {
      send(res, 200, { templates: Object.entries(TEMPLATES).map(([key, t]) => ({ key, name: t.name, icon: t.icon, desc: t.desc })) });
      return true;
    }

    // list: a team's canvases I can see (standalone + channel canvases of channels I can open)
    if (p === '/api/canvases' && req.method === 'GET') {
      const teamId = Number(url.searchParams.get('teamId'));
      if (!teamId || !isTeamMember(teamId, me.id)) { send(res, 403, { error: 'No access.' }); return true; }
      const rows = q('SELECT * FROM canvases WHERE team_id = ? ORDER BY updated_at DESC LIMIT 300').all(teamId).filter((cv) => canView(me.id, cv));
      send(res, 200, { canvases: rows.map((cv) => shape(cv, me.id)) });
      return true;
    }

    const byCh = p.match(/^\/api\/canvases\/channel\/(\d+)$/);
    if (byCh && req.method === 'GET') {
      const chId = Number(byCh[1]);
      if (!channelAccess(me.id, chId)) { send(res, 404, { error: 'Channel not found.' }); return true; }
      const cv = q(`SELECT * FROM canvases WHERE channel_id = ? AND kind = 'channel'`).get(chId);
      send(res, 200, { canvas: cv ? shape(cv, me.id) : null });
      return true;
    }

    if (p === '/api/canvases' && req.method === 'POST') {
      const b = await readJson(req);
      const recent = q('SELECT COUNT(*) AS n FROM canvases WHERE creator_id = ? AND created_at > ?').get(me.id, now() - 10 * 60 * 1000).n;
      if (recent >= 40) { send(res, 429, { error: 'That’s a lot of canvases. Try again in a few minutes.' }); return true; }
      const template = TEMPLATES[b.template] ? b.template : 'blank';
      const icon = iconKey(b.icon, '');
      const channelId = Number(b.channelId) || null;
      if (b.standalone) {
        const teamId = Number(b.teamId);
        if (!teamId || !isTeamMember(teamId, me.id)) { send(res, 403, { error: 'You’re not in that workspace.' }); return true; }
        if (channelId) {
          const ch = channelInfo(channelId);
          if (!ch || ch.kind === 'dm' || ch.team_id !== teamId || !channelAccess(me.id, channelId)) { send(res, 403, { error: 'You can’t link that channel.' }); return true; }
        }
        const title = oneLine(b.title, 80) || TEMPLATES[template].name;
        const cv = createCanvas({ teamId, channelId, kind: 'standalone', title: template === 'blank' && !b.title ? 'Untitled' : title, icon, creatorId: me.id, template });
        broadcastMeta(cv);
        send(res, 200, { canvas: shape(cv, me.id) });
        return true;
      }
      if (!channelId || !channelAccess(me.id, channelId)) { send(res, 403, { error: 'You can’t add a canvas there.' }); return true; }
      const existing = q(`SELECT * FROM canvases WHERE channel_id = ? AND kind = 'channel'`).get(channelId);
      if (existing) { send(res, 200, { canvas: shape(existing, me.id), existing: true }); return true; }
      const ch = channelInfo(channelId);
      const chName = ch.kind === 'dm' ? '' : q('SELECT name FROM channels WHERE id = ?').get(channelId)?.name;
      const title = oneLine(b.title, 80) || (template === 'blank' ? (chName ? `#${chName} canvas` : 'Our canvas') : TEMPLATES[template].name);
      let cv;
      try { cv = createCanvas({ teamId: ch.team_id, channelId, kind: 'channel', title, icon, creatorId: me.id, template }); }
      catch { // lost a race with someone else creating it
        const ex = q(`SELECT * FROM canvases WHERE channel_id = ? AND kind = 'channel'`).get(channelId);
        send(res, 200, { canvas: shape(ex, me.id), existing: true }); return true;
      }
      broadcastMeta(cv);
      send(res, 200, { canvas: shape(cv, me.id) });
      return true;
    }

    const mm = p.match(/^\/api\/canvases\/(\d+)(\/comments(?:\/(\d+))?)?$/);
    if (!mm) { send(res, 404, { error: 'Unknown endpoint.' }); return true; }
    const cv = getCanvas(mm[1]);
    if (!cv || !canView(me.id, cv)) { send(res, 404, { error: 'Canvas not found.' }); return true; }
    const sub = mm[2] ? 'comments' : '';

    if (sub === 'comments') {
      if (req.method === 'POST' && !mm[3]) {
        const b = await readJson(req);
        const body = str(b.body, 2000).trim();
        const blockId = String(b.blockId || '');
        if (!body) { send(res, 400, { error: 'Write something first.' }); return true; }
        if (!q('SELECT 1 FROM canvas_blocks WHERE canvas_id = ? AND id = ?').get(cv.id, blockId)) { send(res, 404, { error: 'That block is gone.' }); return true; }
        const r = q('INSERT INTO canvas_comments (canvas_id, block_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)').run(cv.id, blockId, me.id, body, now());
        const c = commentShape(q('SELECT * FROM canvas_comments WHERE id = ?').get(Number(r.lastInsertRowid)));
        toViewers(cv, { t: 'canvas.comment', canvasId: cv.id, comment: c });
        send(res, 200, { comment: c });
        return true;
      }
      if (req.method === 'DELETE' && mm[3]) {
        const c = q('SELECT * FROM canvas_comments WHERE id = ? AND canvas_id = ?').get(Number(mm[3]), cv.id);
        if (!c) { send(res, 404, { error: 'Comment not found.' }); return true; }
        if (c.user_id !== me.id && !perms(me.id, cv).canDelete) { send(res, 403, { error: 'You can only delete your own comments.' }); return true; }
        q('DELETE FROM canvas_comments WHERE id = ?').run(c.id);
        toViewers(cv, { t: 'canvas.comment', canvasId: cv.id, deleted: c.id, blockId: c.block_id });
        send(res, 200, { ok: true });
        return true;
      }
      send(res, 405, { error: 'Method not allowed.' });
      return true;
    }

    if (req.method === 'GET') {
      const comments = q('SELECT * FROM canvas_comments WHERE canvas_id = ? ORDER BY id').all(cv.id).map(commentShape);
      send(res, 200, { canvas: shape(cv, me.id), blocks: blocksOf(cv.id), comments, viewers: viewerList(cv.id), serverNow: now() });
      return true;
    }

    if (req.method === 'PATCH') {
      const b = await readJson(req);
      const pr = perms(me.id, cv);
      if ('locked' in b && !pr.canLock) { send(res, 403, { error: 'Only channel managers can lock this canvas.' }); return true; }
      if (('title' in b || 'icon' in b || 'channelId' in b) && !pr.canRename) { send(res, 403, { error: 'Only the creator or a manager can change this canvas.' }); return true; }
      if ('title' in b) {
        const t = oneLine(b.title, 80);
        if (!t) { send(res, 400, { error: 'Give the canvas a title.' }); return true; }
        q('UPDATE canvases SET title = ? WHERE id = ?').run(t, cv.id);
      }
      if ('icon' in b) {
        if (!ICONS.has(String(b.icon || ''))) { send(res, 400, { error: 'Pick an icon.' }); return true; }
        q('UPDATE canvases SET emoji = ? WHERE id = ?').run(String(b.icon), cv.id);
      }
      if ('locked' in b) q('UPDATE canvases SET locked = ?, locked_by = ? WHERE id = ?').run(b.locked ? 1 : 0, b.locked ? me.id : null, cv.id);
      if ('channelId' in b) {
        // Move a canvas: to another channel, to the whole workspace (null), or pin it as a channel's canvas (pin: true).
        const from = channelInfo(cv.channel_id);
        if (from?.kind === 'dm') { send(res, 400, { error: 'A DM canvas stays in its conversation.' }); return true; }
        const chId = Number(b.channelId) || null;
        if (chId) {
          const ch = channelInfo(chId);
          if (!ch || ch.kind === 'dm' || ch.team_id !== cv.team_id || !channelAccess(me.id, chId)) { send(res, 403, { error: 'You can’t link that channel.' }); return true; }
        }
        let kind = 'standalone';
        if (b.pin && chId) {
          const taken = q(`SELECT id FROM canvases WHERE channel_id = ? AND kind = 'channel' AND id != ?`).get(chId, cv.id);
          if (taken) { send(res, 409, { error: 'That channel already has a canvas.' }); return true; }
          kind = 'channel';
        }
        const before = new Set(canvasAudience(cv));
        q('UPDATE canvases SET channel_id = ?, kind = ? WHERE id = ?').run(chId, kind, cv.id);
        const after = new Set(canvasAudience(getCanvas(cv.id)));
        const lost = new Set([...before].filter((u) => !after.has(u)));
        if (lost.size) broadcastDeleted(cv, lost);
        if (cv.kind === 'channel' && cv.channel_id && cv.channel_id !== chId) {
          // the old channel no longer has a canvas: tell its audience so the header button / card update
          for (const c of conns.values()) if (before.has(c.user.id)) emit(c.ws, { t: 'canvas.unpinned', canvasId: cv.id, channelId: cv.channel_id });
        }
      }
      const fresh = getCanvas(cv.id);
      broadcastMeta(fresh);
      send(res, 200, { canvas: shape(fresh, me.id) });
      return true;
    }

    if (req.method === 'DELETE') {
      if (!perms(me.id, cv).canDelete) { send(res, 403, { error: 'Only the creator or a manager can delete this canvas.' }); return true; }
      const who = new Set(canvasAudience(cv));
      q('DELETE FROM canvas_comments WHERE canvas_id = ?').run(cv.id);
      q('DELETE FROM canvas_blocks WHERE canvas_id = ?').run(cv.id);
      q('DELETE FROM canvases WHERE id = ?').run(cv.id);
      broadcastDeleted(cv, who);
      send(res, 200, { ok: true });
      return true;
    }

    send(res, 405, { error: 'Method not allowed.' });
    return true;
  }
  function commentShape(c) {
    const u = userRow(c.user_id);
    return { id: c.id, blockId: c.block_id, user: u ? publicUser(u) : { id: c.user_id, name: 'Someone', color: '#8e8e93' }, body: c.body, at: c.created_at };
  }

  return { route, handleWs, leaveAll };
};
