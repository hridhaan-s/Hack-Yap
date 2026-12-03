// Call extras: ringing (incoming/outgoing/missed), in-call reactions and raise hand.
// handleWs(cid, m) -> true when the message was ours (types starting with "callx.").
// Rings and hands live in memory only: they are ephemeral by design.
const crypto = require('node:crypto');

const RING_MS = 30_000;          // how long a ring lasts before it's "missed"
const RING_COOLDOWN_MS = 20_000; // same target + channel at most once per 20 s
const REACT_WINDOW_MS = 1000, REACT_MAX = 5;
const EMOJIS = new Set(['👍', '❤️', '😂', '🎉', '🔥', '👏', '✋']);

module.exports = function createCallX(api) {
  const { q, publicUser, channelInfo, channelAccess, audience, dmMembers, pushTo, emit, conns, callRooms, callMembers, userById } = api;

  /** `${channelId}:${userId}` -> ring */
  const rings = new Map();
  /** `${channelId}:${userId}` -> last ring time (rate limit) */
  const lastRing = new Map();
  /** channelId -> Set(cid) with a raised hand */
  const hands = new Map();
  /** cid -> recent reaction timestamps */
  const reactLog = new Map();

  const toUser = (userId, obj) => { for (const c of conns.values()) if (c.user.id === userId) emit(c.ws, obj); };
  const toRoom = (channelId, obj) => {
    const room = callRooms.get(channelId); if (!room) return;
    for (const cid of room.keys()) { const c = conns.get(cid); if (c) emit(c.ws, obj); }
  };
  const inCallUsers = (channelId) => new Set(callMembers(channelId).map((m) => m.userId));
  const handList = (channelId) => [...(hands.get(channelId) || [])];

  function endRing(r, status) {
    const key = `${r.channelId}:${r.target}`;
    if (rings.get(key) !== r) return;
    rings.delete(key);
    clearTimeout(r.timer);
    // every tab of the person being rung stops ringing
    toUser(r.target, { t: 'callx.ringend', channelId: r.channelId, ringId: r.ringId, status });
    if (status === 'missed') toUser(r.target, { t: 'callx.missed', channelId: r.channelId, ringId: r.ringId, from: r.from, dm: r.dm, channelName: r.channelName });
    // tell the caller (whichever of their tabs is in this call; fall back to the one that rang)
    const target = userById(r.target);
    const msg = { t: 'callx.ringstatus', channelId: r.channelId, ringId: r.ringId, status, user: target ? publicUser(target) : { id: r.target } };
    let told = false;
    for (const c of conns.values()) if (c.user.id === r.fromId && c.call === r.channelId) { emit(c.ws, msg); told = true; }
    if (!told) { const c = conns.get(r.fromCid); if (c) emit(c.ws, msg); }
  }

  function ring(cid, m) {
    const conn = conns.get(cid);
    const channelId = Number(m.channelId);
    const info = channelInfo(channelId);
    if (!conn || !info || conn.call !== info.id || !channelAccess(conn.user.id, info.id)) return;
    const me = conn.user;
    const dm = info.kind === 'dm';
    const allowed = new Set(audience(info.id));
    const here = inCallUsers(info.id);
    let wanted = dm ? dmMembers(info.id) : (Array.isArray(m.userIds) ? m.userIds.slice(0, 100).map(Number) : []);
    wanted = [...new Set(wanted)].filter((u) => u && u !== me.id && allowed.has(u) && !here.has(u) && channelAccess(u, info.id));
    const row = q('SELECT c.name, t.name AS team, t.id AS team_id FROM channels c LEFT JOIN teams t ON t.id = c.team_id WHERE c.id = ?').get(info.id) || {};
    const from = publicUser(me);
    const channelName = dm ? me.name : row.name || '';
    const t = Date.now();
    const out = [];
    for (const target of wanted) {
      const key = `${info.id}:${target}`;
      const u = userById(target);
      if (!u) continue;
      if (rings.has(key)) { out.push({ user: publicUser(u), status: 'ringing' }); continue; }
      if (t - (lastRing.get(key) || 0) < RING_COOLDOWN_MS) { out.push({ user: publicUser(u), status: 'limited' }); continue; }
      lastRing.set(key, t);
      const r = { ringId: crypto.randomBytes(6).toString('hex'), channelId: info.id, target, fromId: me.id, fromCid: cid, from, dm, channelName, at: t };
      r.timer = setTimeout(() => endRing(r, 'missed'), RING_MS);
      rings.set(key, r);
      toUser(target, { t: 'callx.incoming', channelId: info.id, ringId: r.ringId, from, dm, channelName, teamId: dm ? null : row.team_id, teamName: dm ? '' : row.team || '', expiresIn: RING_MS });
      pushTo(target, { title: `📞 ${me.name} is calling`, body: dm ? 'Tap to answer' : `in #${row.name}`, url: `/app?open=${info.id}&answer=1`,
        urgent: true, renotify: true, tag: 'ring' + info.id, icon: me.avatar_url || '/icons/icon-192.png' });
      out.push({ user: publicUser(u), status: 'ringing', ringId: r.ringId });
    }
    for (const o of out) emit(conn.ws, { t: 'callx.ringstatus', channelId: info.id, ringId: o.ringId || null, status: o.status, user: o.user });
    if (!out.length) emit(conn.ws, { t: 'callx.ringstatus', channelId: info.id, status: 'none' });
  }

  /** Who should stop ringing / lose a raised hand, after joins and leaves. */
  function sweep() {
    for (const r of [...rings.values()]) {
      const room = callRooms.get(r.channelId);
      if (!room || !room.size) { endRing(r, 'cancelled'); continue; }
      if (inCallUsers(r.channelId).has(r.target)) endRing(r, 'answered');
    }
    for (const [channelId, set] of hands) {
      const room = callRooms.get(channelId);
      let changed = false;
      for (const cid of [...set]) if (!room || !room.has(cid)) { set.delete(cid); changed = true; }
      if (!set.size) hands.delete(channelId);
      if (changed && room) toRoom(channelId, { t: 'callx.hands', channelId, hands: handList(channelId) });
    }
    const t = Date.now();
    for (const [k, at] of lastRing) if (t - at > RING_COOLDOWN_MS) lastRing.delete(k);
    for (const [cid] of reactLog) if (!conns.has(cid)) reactLog.delete(cid);
  }
  setInterval(sweep, 1000).unref?.();

  function react(cid, m) {
    const conn = conns.get(cid);
    const channelId = Number(m.channelId);
    if (!conn || !conn.call || conn.call !== channelId) return;
    const emoji = String(m.emoji || '');
    if (!EMOJIS.has(emoji)) return;
    const t = Date.now();
    const log = (reactLog.get(cid) || []).filter((x) => t - x < REACT_WINDOW_MS);
    if (log.length >= REACT_MAX) { reactLog.set(cid, log); return; }
    log.push(t); reactLog.set(cid, log);
    let hand;
    if (emoji === '✋') {
      const set = hands.get(channelId) || new Set();
      hand = 'up' in m ? !!m.up : !set.has(cid);
      if (hand) set.add(cid); else set.delete(cid);
      if (set.size) hands.set(channelId, set); else hands.delete(channelId);
    }
    toRoom(channelId, { t: 'callx.react', channelId, cid, userId: conn.user.id, emoji, ...(hand !== undefined ? { hand } : {}), hands: handList(channelId) });
  }

  return {
    handleWs(cid, m) {
      const type = String(m && m.t || '');
      // watch (but don't consume) the core call messages, so rings end and hands sync right away
      if (type === 'call.join' || type === 'call.leave') {
        setImmediate(() => {
          sweep();
          const c = conns.get(cid);
          if (type === 'call.join' && c && c.call) emit(c.ws, { t: 'callx.hands', channelId: c.call, hands: handList(c.call) });
        });
        return false;
      }
      if (!type.startsWith('callx.')) return false;
      const conn = conns.get(cid);
      if (!conn) return true;
      switch (type) {
        case 'callx.ring': ring(cid, m); break;
        case 'callx.decline': case 'callx.answer': {
          const r = rings.get(`${Number(m.channelId)}:${conn.user.id}`);
          if (r) endRing(r, type === 'callx.decline' ? 'declined' : 'answered');
          break;
        }
        case 'callx.cancel': { // caller hangs up the ring without leaving
          for (const r of [...rings.values()]) if (r.channelId === Number(m.channelId) && r.fromId === conn.user.id) endRing(r, 'cancelled');
          break;
        }
        case 'callx.react': react(cid, m); break;
        case 'callx.hands': {
          const ch = Number(m.channelId);
          if (conn.call === ch) emit(conn.ws, { t: 'callx.hands', channelId: ch, hands: handList(ch) });
          break;
        }
      }
      return true;
    },
  };
};
