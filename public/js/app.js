'use strict';
/* Frequency client. Plain JS, no build step.
   Sections: utils · state · api/ws · rendering · chat · calls · music · palette/sheets · boot */

// ====================================================================== utils
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const initial = (s) => (String(s || '?').trim()[0] || '?').toUpperCase();
const pad = (n) => String(n).padStart(2, '0');
const clock = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${pad(s % 60)}`; };
const timeOf = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dayKey = (ms) => new Date(ms).toDateString();
function dayLabel(ms) {
  const d = new Date(ms), t = new Date();
  const y = new Date(); y.setDate(t.getDate() - 1);
  if (d.toDateString() === t.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', ...(d.getFullYear() !== t.getFullYear() ? { year: 'numeric' } : {}) });
}
const store = {
  get: (k, d = null) => { try { const v = localStorage.getItem('freq.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem('freq.' + k, JSON.stringify(v)); } catch {} },
};

const ICONS = {
  hash: '<path d="M5 9h14M5 15h14M10 4 8 20M16 4l-2 16"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>',
  hangup: '<path d="M12 9c-3.3 0-6.3 1-8.6 2.7-.6.4-.7 1.2-.3 1.8l1.4 1.9c.4.5 1.1.7 1.7.4l2.3-1.1c.5-.2.8-.7.8-1.2V12c1.7-.5 3.7-.5 5.4 0v1.5c0 .5.3 1 .8 1.2l2.3 1.1c.6.3 1.3.1 1.7-.4l1.4-1.9c.4-.6.3-1.4-.3-1.8C18.3 10 15.3 9 12 9z" fill="currentColor" stroke="none"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  micOff: '<path d="M3 3l18 18M9 9v2a3 3 0 0 0 5.1 2.1M15 9.3V6a3 3 0 0 0-5.9-.8"/><path d="M17 16.9A7 7 0 0 1 5 11M19 11a7 7 0 0 1-.4 2.3M12 18v3"/>',
  screen: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  play: '<path d="M7 4.5v15a1 1 0 0 0 1.5.9l12-7.5a1 1 0 0 0 0-1.7l-12-7.5A1 1 0 0 0 7 4.5z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none"/>',
  skip: '<path d="M4 5v14l8-7zM12 5v14l8-7z" fill="currentColor" stroke="none"/>',
  sidebar: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M15 4v16"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14a4 4 0 0 0 7 0M9 9.5h.01M15 9.5h.01"/>',
  send: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  volume: '<path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  people: '<circle cx="9" cy="8" r="3.2"/><path d="M3 19c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5"/><circle cx="17" cy="9" r="2.4"/><path d="M16 13.6c2.7.2 5 2 5 5.4"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  status: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  code: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>',
  github: '<path d="M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/>',
  pip: '<rect x="2" y="4" width="20" height="16" rx="2"/><rect x="12" y="12" width="8" height="6" rx="1" fill="currentColor"/>',
  star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>',
  fork: '<circle cx="6" cy="5" r="2"/><circle cx="18" cy="5" r="2"/><circle cx="12" cy="19" r="2"/><path d="M6 7v2a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3V7M12 12v5"/>',
};
const icon = (n, s = 18) => `<svg class="icon" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[n] || ''}</svg>`;
const avatar = (u, extra = '') => u?.avatar
  ? `<span class="avatar ${extra}" style="--c:${esc(u.color || '#8e8e93')};background:url('${esc(u.avatar)}') center/cover"></span>`
  : `<span class="avatar ${extra}" style="--c:${esc(u?.color || '#8e8e93')}">${esc(initial(u?.name))}</span>`;

function toast(text, ms = 2600) {
  const el = document.createElement('div');
  el.className = 'toast'; el.textContent = text;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.style.transition = 'opacity .3s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, ms);
}

// ====================================================================== state
const S = {
  me: null, cid: null, offset: 0,
  teams: [], team: null, channels: [], members: new Map(),
  channel: null, messages: new Map(), hasMore: new Map(),
  unread: new Map(), mentions: new Map(), teamUnread: new Map(),
  typing: new Map(), calls: {},
  inspector: store.get('inspector', true),
};
const serverNow = () => Date.now() + S.offset;
const user = (id) => S.members.get(id) || (S.me && S.me.id === id ? S.me : { id, name: 'Someone', handle: 'unknown', color: '#8e8e93' });
const channel = (id) => S.channels.find((c) => c.id === id);
const teamOf = (id) => S.teams.find((t) => t.id === id);

// ====================================================================== api + socket
async function api(url, opts = {}) {
  const r = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts, body: opts.body && JSON.stringify(opts.body) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { location.href = '/login'; throw new Error('Signed out'); }
  if (!r.ok) throw new Error(j.error || 'Something went wrong.');
  return j;
}

let ws, wsRetry = 0, wsReady = false;
function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onopen = () => { wsRetry = 0; wsReady = true; $('#conn').classList.remove('show'); };
  ws.onmessage = (e) => { try { onEvent(JSON.parse(e.data)); } catch (err) { console.error(err); } };
  ws.onclose = () => {
    wsReady = false;
    if (Call.channelId) Call.leave(true);
    $('#conn').classList.add('show');
    setTimeout(async () => { connect(); if (S.team) await openTeam(S.team, true); }, Math.min(8000, 600 * 2 ** wsRetry++));
  };
}
function send(obj) {
  if (!wsReady) { toast('Offline, reconnecting…'); return false; }
  ws.send(JSON.stringify(obj)); return true;
}

function onEvent(m) {
  switch (m.t) {
    case 'hello': S.cid = m.cid; S.offset = m.serverNow - Date.now(); FM.onConnect(); break;
    case 'fm.state': case 'fm.onair': case 'fm.onair.all': FM.onEvent(m); break;
    case 'msg': onMessage(m); break;
    case 'typing': onTyping(m); break;
    case 'react': {
      const list = S.messages.get(m.channelId);
      const msg = list && list.find((x) => x.id === m.messageId);
      if (msg) { msg.reactions = m.reactions; if (m.channelId === S.channel) renderFeed({ keep: true }); }
      break;
    }
    case 'presence': {
      const u = S.members.get(m.userId);
      if (u) { u.online = m.online; renderMembers(); }
      break;
    }
    case 'member':
      if (m.teamId === S.team) { S.members.set(m.user.id, { ...m.user, online: m.online }); renderMembers(); }
      break;
    case 'user': {
      const u = S.members.get(m.user.id);
      if (u) Object.assign(u, m.user);
      if (S.me.id === m.user.id) Object.assign(S.me, m.user);
      renderMembers(); renderRail();
      break;
    }
    case 'channel':
      if (m.teamId === S.team && !channel(m.channel.id)) { S.channels.push(m.channel); renderChannels(); }
      break;
    case 'call.state':
      if (m.members.length) S.calls[m.channelId] = m.members; else delete S.calls[m.channelId];
      renderChannels(); renderHeader(); renderInspector(); renderCallPill();
      break;
    case 'call.peers': Call.onPeers(m.peers); break;
    case 'call.signal': Call.onSignal(m.from, m.data); break;
    case 'call.left': Call.drop(m.cid); break;
    case 'toast': toast(m.text); break;
  }
}

// ====================================================================== shell
function renderShell() {
  $('#app').className = 'app' + (S.inspector ? ' inspector-open' : '');
  $('#app').innerHTML = `
    <nav class="rail" id="rail"></nav>
    <aside class="sidebar">
      <div class="team-head"><h2 id="teamName"></h2>
        <button class="icon-btn" id="teamMenu" title="Team">${icon('chevron')}</button></div>
      <button class="search-btn" id="searchBtn">${icon('search', 15)} Jump to… <span class="kbd">Ctrl K</span></button>
      <div class="side-scroll">
        <div id="fmNavSlot" style="margin-top:6px"></div>
        <div class="side-sec">Channels <button class="icon-btn" id="newChannel" title="New channel">${icon('plus', 14)}</button></div>
        <div id="channels"></div>
        <div id="onair"></div>
        <div class="side-sec" id="memberHead">Members</div>
        <div id="members"></div>
      </div>
      <div id="callPill"></div>
    </aside>
    <section class="main">
      <section id="fm"></section>
      <header class="ch-head" id="chHead"></header>
      <div class="feed" id="feed"></div>
      <button class="jump" id="jump">${icon('chevron', 14)} New messages</button>
      <div class="typing" id="typing"></div>
      <div class="composer-wrap">
        <div class="slash" id="slash"></div>
        <div class="composer">
          <textarea id="input" rows="1" placeholder="Message" spellcheck="true"></textarea>
          <div class="composer-bar">
            <button class="icon-btn" id="codeBtn" title="Code block">${icon('code', 17)}</button>
            <button class="icon-btn" id="musicBtn" title="Frequency (music)">${icon('music', 17)}</button>
            <button class="icon-btn" id="repoBtn" title="Share a GitHub repo">${icon('github', 17)}</button>
            <span class="hint"><b>Enter</b> to send · <b>Shift Enter</b> new line · <b>/</b> commands</span>
            <button class="send" id="send" title="Send">${icon('send', 16)}</button>
          </div>
        </div>
      </div>
    </section>
    <aside class="inspector"><div class="inspector-scroll" id="inspector"></div></aside>
    <div class="fm-bar" id="fmBar"></div>`;

  $('#searchBtn').onclick = openPalette;
  $('#newChannel').onclick = sheetNewChannel;
  $('#teamMenu').onclick = (e) => teamMenu(e.currentTarget);
  $('#jump').onclick = () => scrollBottom(true);
  $('#feed').addEventListener('scroll', onFeedScroll);
  bindComposer();
}

function renderRail() {
  const rail = $('#rail'); if (!rail) return;
  rail.innerHTML = S.teams.map((t) => {
    const n = S.teamUnread.get(t.id) || 0;
    return `<button class="team-btn ${t.id === S.team ? 'active' : ''}" data-team="${t.id}" style="--c:${esc(t.color)}" title="${esc(t.name)}">${esc(initial(t.name))}${n ? `<span class="dot">${n > 99 ? '99+' : n}</span>` : ''}</button>`;
  }).join('') + `<button class="rail-add" id="addTeam" title="Create or join a team">${icon('plus')}</button>
    <div class="rail-spacer"></div>
    <button class="me-btn" id="meBtn" title="${esc(S.me.name)}">${avatar(S.me)}<span class="presence ${wsReady ? 'on' : ''}"></span></button>`;
  $$('.team-btn', rail).forEach((b) => b.onclick = () => openTeam(Number(b.dataset.team)));
  $('#addTeam').onclick = sheetTeam;
  $('#meBtn').onclick = (e) => meMenu(e.currentTarget);
}

function renderChannels() {
  const el = $('#channels'); if (!el) return;
  el.innerHTML = S.channels.map((c) => {
    const unread = S.unread.get(c.id) || 0, ment = S.mentions.get(c.id) || 0;
    const inCall = (S.calls[c.id] || []).length;
    const music = FM.channelLive(c.id);
    const cls = ['ch', c.id === S.channel && !FM.open ? 'active' : '', unread ? 'unread' : ''].join(' ');
    const live = inCall ? `<span class="live">${icon('volume', 13)}${inCall}</span>` : music ? `<span class="live">${icon('music', 12)}</span>` : '';
    return `<button class="${cls}" data-ch="${c.id}"><span class="hash">#</span><span class="name">${esc(c.name)}</span>${live}${ment ? `<span class="badge">${ment}</span>` : ''}</button>`;
  }).join('');
  $$('.ch', el).forEach((b) => b.onclick = () => openChannel(Number(b.dataset.ch)));
  updateTitle();
}

function renderMembers() {
  const el = $('#members'); if (!el) return;
  const list = [...S.members.values()].sort((a, b) => (b.online - a.online) || a.name.localeCompare(b.name));
  const on = list.filter((u) => u.online).length;
  $('#memberHead').textContent = `Members · ${on} online`;
  el.innerHTML = list.map((u) => `
    <a class="member ${u.online ? '' : 'offline'}" title="@${esc(u.handle)} · open profile" href="/${esc(u.handle)}" target="_blank">
      <span style="position:relative">${avatar(u)}<span class="presence ${u.online ? 'on' : ''}"></span></span>
      <div><div>${esc(u.name)}${u.id === S.me.id ? ' <span style="color:var(--label-3)">(you)</span>' : ''}</div>${u.status ? `<div class="st">${esc(u.status)}</div>` : ''}</div>
    </a>`).join('');
}

function renderHeader() {
  const c = channel(S.channel), el = $('#chHead'); if (!c || !el) return;
  const inCall = (S.calls[c.id] || []).length;
  const mine = Call.channelId === c.id;
  el.innerHTML = `
    <button class="icon-btn menu-toggle" id="navToggle">${icon('menu')}</button>
    <h1><span class="hash">#</span>${esc(c.name)}</h1>
    <div class="topic">${esc(c.topic || '')}</div>
    <div class="tools">
      <button class="btn ${mine ? 'btn-secondary' : 'btn-secondary'} join-call ${inCall && !mine ? 'live' : ''}" id="callBtn">
        ${icon(mine ? 'hangup' : 'phone', 15)} ${mine ? 'Leave' : inCall ? `Join · ${inCall}` : 'Call'}</button>
      <button class="icon-btn ${S.inspector ? 'on' : ''}" id="inspBtn" title="Details">${icon('sidebar')}</button>
    </div>`;
  $('#callBtn').onclick = () => (mine ? Call.leave() : Call.join(c.id));
  $('#inspBtn').onclick = () => setInspector(!S.inspector);
  $('#navToggle').onclick = () => $('#app').classList.toggle('nav-open');
  $('#input').placeholder = `Message #${c.name}`;
}

function setInspector(open) {
  S.inspector = open; store.set('inspector', open);
  $('#app').classList.toggle('inspector-open', open);
  renderHeader();
}

function renderCallPill() {
  const el = $('#callPill'); if (!el) return;
  if (!Call.channelId || !channel(Call.channelId)) { el.innerHTML = ''; return; }
  el.innerHTML = `<div class="call-pill" id="cp">${icon('volume', 15)} #${esc(channel(Call.channelId).name)}<span id="callTimer">${clock((Date.now() - Call.startedAt) / 1000)}</span></div>`;
  $('#cp').onclick = () => openChannel(Call.channelId);
}
setInterval(() => { const t = $('#callTimer'); if (t && Call.channelId) t.textContent = clock((Date.now() - Call.startedAt) / 1000); }, 1000);

function updateTitle() {
  let n = 0; for (const v of S.unread.values()) n += v;
  for (const v of S.teamUnread.values()) n += v;
  document.title = n ? `(${n}) Frequency` : 'Frequency';
}

// ====================================================================== teams + channels
async function openTeam(id, refresh = false) {
  const data = await api(`/api/teams/${id}`).catch((e) => { toast(e.message); return null; });
  if (!data) return;
  if (S.team !== id) { S.messages.clear(); S.hasMore.clear(); S.unread.clear(); S.mentions.clear(); }
  S.team = id; store.set('team', id);
  S.teamUnread.delete(id);
  S.channels = data.channels;
  S.members = new Map(data.members.map((u) => [u.id, u]));
  S.calls = data.calls;
  S.offset = data.serverNow - Date.now();
  $('#teamName').textContent = teamOf(id)?.name || '';
  renderRail(); renderMembers();
  const saved = store.get('ch.' + id);
  const ch = refresh && channel(S.channel) ? S.channel : channel(saved) ? saved : S.channels[0]?.id;
  if (refresh) S.messages.delete(ch);
  await openChannel(ch);
  FM.renderSide();
}

async function openChannel(id) {
  if (!channel(id)) return;
  FM.hide();
  S.channel = id; store.set('ch.' + S.team, id);
  S.unread.delete(id); S.mentions.delete(id);
  $('#app').classList.remove('nav-open');
  renderChannels(); renderHeader(); renderTyping(); renderCallPill();
  if (!S.messages.has(id)) {
    $('#feed').innerHTML = '';
    const r = await api(`/api/channels/${id}/messages`).catch(() => ({ messages: [] }));
    S.messages.set(id, r.messages);
    S.hasMore.set(id, r.messages.length >= 60);
  }
  if (S.channel !== id) return;
  renderFeed();
  scrollBottom(true);
  renderInspector();
  $('#input').focus();
}

// ====================================================================== markdown
const htmlCache = new Map();
function md(src, mentionsMe) {
  const out = [];
  const parts = String(src).split(/```([\w+#.-]*)[ \t]*\n?([\s\S]*?)```/g);
  for (let i = 0; i < parts.length; i++) {
    if (i % 3 === 0) { if (parts[i].trim() || parts[i].includes('\n')) out.push(inline(parts[i].replace(/^\n+|\n+$/g, ''), mentionsMe)); }
    else if (i % 3 === 1) {
      const lang = parts[i] || '', code = parts[i + 1].replace(/\n$/, '');
      let html = esc(code);
      try {
        if (window.hljs) html = lang && hljs.getLanguage(lang) ? hljs.highlight(code, { language: lang }).value : hljs.highlightAuto(code).value;
      } catch {}
      out.push(`<div class="code"><div class="code-head">${esc(lang || 'code')}<button data-copy>${icon('copy', 13)} Copy</button></div><pre><code>${html}</code></pre></div>`);
      i++;
    }
  }
  return out.join('');
}
function inline(text, mentionsMe) {
  if (!text) return '';
  const emojiOnly = /^\s*(\p{Extended_Pictographic}️?\s*){1,3}$/u.test(text);
  if (emojiOnly) return `<p class="big-emoji">${esc(text.trim())}</p>`;
  const codes = [];
  let s = esc(text).replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  s = s
    .replace(/(^|\n)&gt; ?([^\n]*)/g, '$1<blockquote>$2</blockquote>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,!?:;]|$)/g, '$1<em>$2</em>')
    .replace(/~~([^~\n]+)~~/g, '<s>$1</s>')
    .replace(/\bhttps?:\/\/[^\s<]+[^\s<.,:;"')\]!?]/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`)
    .replace(/(^|[^\w/])@([a-z0-9_]{2,20})\b/g, (_, p, h) => {
      const known = [...S.members.values()].some((u) => u.handle === h) || h === 'here';
      if (!known) return `${p}@${h}`;
      return `${p}<span class="mention ${h === S.me.handle || h === 'here' ? 'me' : ''}">@${h}</span>`;
    })
    .replace(/\n/g, '<br>')
    .replace(/\u0000(\d+)\u0000/g, (_, n) => `<code class="inline">${codes[n]}</code>`);
  return `<p>${s}</p>`;
}
const mentionsMe = (body) => new RegExp(`(^|[^\\w/])@(${S.me.handle}|here)\\b`).test(body);
const ytIds = (body) => [...new Set([...String(body).matchAll(/(?:youtu\.be\/|[?&]v=|\/shorts\/)([A-Za-z0-9_-]{11})/g)].map((m) => m[1]))].slice(0, 2);

// ====================================================================== feed
function messageHTML(m, prev) {
  const u = user(m.userId);
  const first = !prev || prev.userId !== m.userId || m.at - prev.at > 5 * 60 * 1000 || dayKey(prev.at) !== dayKey(m.at);
  const key = m.id + ':' + m.body.length;
  let body = htmlCache.get(key);
  if (!body) { body = md(m.body); if (m.id > 0) htmlCache.set(key, body); }
  const yt = ytIds(m.body).map((id) => `<button class="yt-chip" data-yt="${id}"><img src="https://i.ytimg.com/vi/${id}/mqdefault.jpg" alt=""><span><b>Play on your frequency</b><br><span style="color:var(--label-3)">Ad-free, synced for anyone tuned in</span></span></button>`).join('');
  const reacts = Object.entries(m.reactions || {}).map(([e, ids]) =>
    `<button class="reaction ${ids.includes(S.me.id) ? 'me' : ''}" data-react="${esc(e)}" title="${esc(ids.map((i) => user(i).name).join(', '))}">${esc(e)} ${ids.length}</button>`).join('');
  const repos = ghRepos(m.body).map((r) => `<a class="repo-card" data-repo="${esc(r)}" href="https://github.com/${esc(r)}" target="_blank" rel="noopener">${repoCardInner(r)}</a>`).join('');
  return `<div class="msg ${first ? 'first' : ''} ${m.pending ? 'pending' : ''} ${mentionsMe(m.body) && m.userId !== S.me.id ? 'mentioned' : ''}" data-id="${m.id}">
    ${first ? avatar(u) : `<div class="gutter">${timeOf(m.at)}</div>`}
    <div>
      ${first ? `<div class="meta"><a class="who-link" href="/${esc(u.handle)}" target="_blank"><b>${esc(u.name)}</b></a><span class="handle">@${esc(u.handle)}</span><time>${timeOf(m.at)}</time></div>` : ''}
      <div class="body">${body}</div>${yt}${repos}
      ${reacts ? `<div class="reactions">${reacts}</div>` : ''}
    </div>
    ${m.pending ? '' : `<div class="msg-tools">${['👍', '🔥', '😂', '👀', '✅', '🚀'].map((e) => `<button data-react="${e}" title="React">${e}</button>`).join('')}<button data-copytext title="Copy text">${icon('copy', 14)}</button></div>`}
  </div>`;
}

// ---- GitHub repo cards
const repoCache = new Map();
const LANG_COLORS = { JavaScript: '#f1e05a', TypeScript: '#3178c6', Python: '#3572A5', Go: '#00ADD8', Rust: '#dea584', Java: '#b07219', 'C++': '#f34b7d', C: '#555', 'C#': '#178600', Kotlin: '#A97BFF', Swift: '#F05138', HTML: '#e34c26', CSS: '#563d7c', Shell: '#89e051', Ruby: '#701516', Dart: '#00B4AB', Nix: '#7e7eff', Svelte: '#ff3e00', Vue: '#41b883' };
const NOT_REPOS = new Set(['orgs', 'settings', 'marketplace', 'features', 'topics', 'sponsors', 'login', 'about', 'pricing', 'explore', 'notifications', 'new', 'apps']);
function ghRepos(body) {
  const out = new Set();
  for (const m of String(body).matchAll(/https?:\/\/github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9_.-]{1,100})/g)) {
    const repo = m[2].replace(/\.git$/, '');
    if (!NOT_REPOS.has(m[1].toLowerCase())) out.add(`${m[1]}/${repo}`);
  }
  return [...out].slice(0, 3);
}
function repoCardInner(full) {
  const r = repoCache.get(full);
  if (!r || r === 'loading') return `<span class="rc-top">${icon('github', 15)}<b>${esc(full)}</b></span><span class="rc-desc">Loading repo…</span>`;
  if (r === 'missing') return `<span class="rc-top">${icon('github', 15)}<b>${esc(full)}</b></span><span class="rc-desc">Private or not found</span>`;
  const ago = (() => { const s = (Date.now() - new Date(r.updated)) / 1000; for (const [n, u] of [[31536000, 'y'], [2592000, 'mo'], [86400, 'd'], [3600, 'h'], [60, 'm']]) if (s >= n) return `${Math.floor(s / n)}${u} ago`; return 'just now'; })();
  return `<span class="rc-top"><img src="${esc(r.owner_avatar)}" alt=""><b>${esc(r.owner)}/<span>${esc(r.name)}</span></b></span>
    <span class="rc-desc">${esc(r.description || 'No description')}</span>
    <span class="rc-meta">${r.language ? `<span><i style="background:${LANG_COLORS[r.language] || '#8e8e93'}"></i>${esc(r.language)}</span>` : ''}
      <span>${icon('star', 12)} ${r.stars}</span><span>${icon('fork', 12)} ${r.forks}</span><span>pushed ${ago}</span></span>`;
}
function hydrateRepos() {
  for (const el of $$('.repo-card[data-repo]')) {
    const full = el.dataset.repo;
    if (repoCache.has(full)) { el.innerHTML = repoCardInner(full); continue; }
    repoCache.set(full, 'loading');
    const [o, n] = full.split('/');
    api(`/api/gh/repo/${o}/${n}`).then((r) => repoCache.set(full, r)).catch(() => repoCache.set(full, 'missing'))
      .finally(() => $$(`.repo-card[data-repo="${CSS.escape(full)}"]`).forEach((x) => (x.innerHTML = repoCardInner(full))));
  }
}

function renderFeed({ keep = false } = {}) {
  const feed = $('#feed'); const c = channel(S.channel); if (!feed || !c) return;
  const list = S.messages.get(S.channel) || [];
  const atBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80;
  const prevH = feed.scrollHeight, prevTop = feed.scrollTop;
  let html = '';
  if (!S.hasMore.get(S.channel)) {
    html += `<div class="feed-start"><div class="big">#</div><h3>Welcome to #${esc(c.name)}</h3><p>${esc(c.topic || 'This is the very beginning of the channel.')}</p></div>`;
  }
  let prev = null;
  for (const m of list) {
    if (!prev || dayKey(prev.at) !== dayKey(m.at)) html += `<div class="day">${dayLabel(m.at)}</div>`;
    html += messageHTML(m, prev);
    prev = m;
  }
  feed.innerHTML = html;
  hydrateRepos();
  if (keep) feed.scrollTop = atBottom ? feed.scrollHeight : prevTop + (feed.scrollHeight - prevH) * 0;
  else if (atBottom) feed.scrollTop = feed.scrollHeight;
}

$('#app').addEventListener('click', (e) => {
  const r = e.target.closest('[data-react]');
  if (r) { const id = Number(r.closest('.msg')?.dataset.id); if (id > 0) send({ t: 'react', messageId: id, emoji: r.dataset.react }); return; }
  const cp = e.target.closest('[data-copy]');
  if (cp) { navigator.clipboard.writeText(cp.closest('.code').querySelector('code').innerText); cp.innerHTML = `${icon('check', 13)} Copied`; setTimeout(() => cp.innerHTML = `${icon('copy', 13)} Copy`, 1400); return; }
  const ct = e.target.closest('[data-copytext]');
  if (ct) { const id = Number(ct.closest('.msg').dataset.id); const m = (S.messages.get(S.channel) || []).find((x) => x.id === id); if (m) { navigator.clipboard.writeText(m.body); toast('Copied'); } return; }
  const yt = e.target.closest('[data-yt]');
  if (yt) { FM.playQuery(`https://youtu.be/${yt.dataset.yt}`); return; }
});

function scrollBottom(force) {
  const feed = $('#feed'); if (!feed) return;
  if (force) feed.scrollTop = feed.scrollHeight;
  $('#jump').classList.remove('show');
}
let loadingOlder = false;
async function onFeedScroll() {
  const feed = $('#feed');
  if (feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80) $('#jump').classList.remove('show');
  if (feed.scrollTop < 120 && !loadingOlder && S.hasMore.get(S.channel)) {
    loadingOlder = true;
    const ch = S.channel, list = S.messages.get(ch) || [];
    const first = list.find((m) => m.id > 0);
    const r = await api(`/api/channels/${ch}/messages?before=${first ? first.id : 0}`).catch(() => ({ messages: [] }));
    if (ch === S.channel) {
      S.messages.set(ch, [...r.messages, ...list]);
      S.hasMore.set(ch, r.messages.length >= 60);
      const h = feed.scrollHeight, top = feed.scrollTop;
      renderFeed();
      feed.scrollTop = top + (feed.scrollHeight - h);
    }
    loadingOlder = false;
  }
}

function onMessage(m) {
  const msg = m.message;
  if (m.teamId !== S.team) {
    if (msg.userId !== S.me.id) { S.teamUnread.set(m.teamId, (S.teamUnread.get(m.teamId) || 0) + 1); renderRail(); updateTitle(); }
    return;
  }
  const list = S.messages.get(msg.channelId);
  if (list) {
    const i = m.nonce ? list.findIndex((x) => x.nonce === m.nonce) : -1;
    if (i >= 0) list[i] = msg; else list.push(msg);
  }
  const t = S.typing.get(msg.channelId); if (t && t.has(msg.userId)) { clearTimeout(t.get(msg.userId)); t.delete(msg.userId); renderTyping(); }
  if (msg.channelId === S.channel) {
    const feed = $('#feed');
    const atBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 120;
    renderFeed({ keep: true });
    if (atBottom || msg.userId === S.me.id) scrollBottom(true);
    else $('#jump').classList.add('show');
    if (document.hidden && msg.userId !== S.me.id) { S.unread.set(msg.channelId, (S.unread.get(msg.channelId) || 0) + 1); updateTitle(); }
  } else if (msg.userId !== S.me.id) {
    S.unread.set(msg.channelId, (S.unread.get(msg.channelId) || 0) + 1);
    if (mentionsMe(msg.body)) S.mentions.set(msg.channelId, (S.mentions.get(msg.channelId) || 0) + 1);
    renderChannels();
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.channel) { S.unread.delete(S.channel); updateTitle(); } });

// ====================================================================== typing
function onTyping(m) {
  const map = S.typing.get(m.channelId) || new Map();
  clearTimeout(map.get(m.userId));
  map.set(m.userId, setTimeout(() => { map.delete(m.userId); renderTyping(); }, 4000));
  S.typing.set(m.channelId, map);
  renderTyping();
}
function renderTyping() {
  const el = $('#typing'); if (!el) return;
  const ids = [...(S.typing.get(S.channel) || new Map()).keys()];
  if (!ids.length) { el.innerHTML = ''; return; }
  const names = ids.map((i) => user(i).name.split(' ')[0]);
  const txt = names.length === 1 ? `${names[0]} is typing` : names.length === 2 ? `${names[0]} and ${names[1]} are typing` : 'Several people are typing';
  el.innerHTML = `<span class="dots"><i></i><i></i><i></i></span>${esc(txt)}`;
}

// ====================================================================== composer
const COMMANDS = [
  { cmd: '/music', arg: '<song or link>', desc: 'Play it on your frequency' },
  { cmd: '/call', arg: '', desc: 'Join this channel’s call' },
  { cmd: '/status', arg: '<text>', desc: 'Set your status' },
  { cmd: '/shrug', arg: '[text]', desc: '¯\\_(ツ)_/¯' },
  { cmd: '/theme', arg: 'light | dark | system', desc: 'Change appearance' },
];
let slashIdx = 0;
function bindComposer() {
  const input = $('#input'), sendBtn = $('#send');
  let lastTyping = 0;
  const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(260, input.scrollHeight) + 'px'; sendBtn.classList.toggle('ready', !!input.value.trim()); };
  input.addEventListener('input', () => {
    grow(); renderSlash();
    if (input.value.trim() && !input.value.startsWith('/') && Date.now() - lastTyping > 2500) { lastTyping = Date.now(); send({ t: 'typing', channelId: S.channel }); }
  });
  input.addEventListener('keydown', (e) => {
    const slash = $('#slash');
    if (slash.classList.contains('show')) {
      const items = $$('div', slash);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); slashIdx = (slashIdx + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; renderSlash(); return; }
      if (e.key === 'Tab' || (e.key === 'Enter' && !input.value.includes(' '))) { e.preventDefault(); items[slashIdx]?.click(); return; }
      if (e.key === 'Escape') { slash.classList.remove('show'); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      if (/^```/.test(input.value) && !/```\s*$/.test(input.value.slice(3))) return; // inside an open code fence: newline
      e.preventDefault(); submit();
    }
  });
  sendBtn.onclick = submit;
  $('#codeBtn').onclick = () => { insertAtCursor('```\n', '\n```'); };
  $('#musicBtn').onclick = () => FM.show('search');
  $('#repoBtn').onclick = sheetRepos;

  function submit() {
    const text = input.value.trim();
    if (!text) return;
    if (text.startsWith('/') && runCommand(text)) { input.value = ''; grow(); renderSlash(); return; }
    const nonce = Math.random().toString(36).slice(2);
    if (!send({ t: 'msg', channelId: S.channel, body: text, nonce })) return;
    const list = S.messages.get(S.channel) || [];
    list.push({ id: -Date.now(), nonce, channelId: S.channel, userId: S.me.id, body: text, at: serverNow(), reactions: {}, pending: true });
    S.messages.set(S.channel, list);
    input.value = ''; grow(); renderFeed(); scrollBottom(true);
  }
  function insertAtCursor(before, after = '') {
    const s = input.selectionStart, e = input.selectionEnd, v = input.value;
    input.value = v.slice(0, s) + before + v.slice(s, e) + after + v.slice(e);
    input.selectionStart = input.selectionEnd = s + before.length + (e - s);
    input.focus(); grow();
  }
}
function renderSlash() {
  const input = $('#input'), el = $('#slash');
  const v = input.value;
  if (!v.startsWith('/') || v.includes(' ')) { el.classList.remove('show'); return; }
  const list = COMMANDS.filter((c) => c.cmd.startsWith(v.toLowerCase()));
  if (!list.length) { el.classList.remove('show'); return; }
  slashIdx = Math.min(slashIdx, list.length - 1);
  el.innerHTML = list.map((c, i) => `<div class="${i === slashIdx ? 'on' : ''}" data-cmd="${c.cmd}"><code>${c.cmd}</code> <span>${esc(c.arg)}</span><span style="margin-left:auto">${esc(c.desc)}</span></div>`).join('');
  el.classList.add('show');
  $$('div', el).forEach((d) => d.onclick = () => { input.value = d.dataset.cmd + ' '; el.classList.remove('show'); input.focus(); input.dispatchEvent(new Event('input')); });
}
function runCommand(text) {
  const [cmd, ...rest] = text.split(' ');
  const arg = rest.join(' ').trim();
  switch (cmd.toLowerCase()) {
    case '/music': if (!arg) { FM.show('search'); return true; } FM.playQuery(arg); return true;
    case '/call': Call.join(S.channel); return true;
    case '/status': setStatus(arg); return true;
    case '/theme': setTheme(['light', 'dark'].includes(arg) ? arg : null); return true;
    case '/shrug': send({ t: 'msg', channelId: S.channel, body: `${arg ? arg + ' ' : ''}¯\\\\_(ツ)\\_/¯`, nonce: 'x' + Date.now() }); return true;
  }
  return false;
}
async function setStatus(text) {
  await api('/api/me', { method: 'PATCH', body: { status: text } }).catch((e) => toast(e.message));
  toast(text ? `Status set: ${text}` : 'Status cleared');
}
function setTheme(t) {
  if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
  store.set('theme', t); try { if (t) localStorage.setItem('freq.theme', t); else localStorage.removeItem('freq.theme'); } catch {}
  toast(`Appearance: ${t ? t[0].toUpperCase() + t.slice(1) : 'System'}`);
}

// ====================================================================== inspector
function renderInspector() {
  const el = $('#inspector'); if (!el || !S.channel) return;
  const c = channel(S.channel);
  const callMembers = S.calls[c.id] || [];
  const mine = Call.channelId === c.id;

  let call = `<div class="card"><h4>${callMembers.length ? '<span class="live-dot"></span>' : ''}Voice · #${esc(c.name)}</h4>`;
  if (callMembers.length) {
    call += `<div class="participants">${callMembers.map((p) => {
      const u = user(p.userId);
      return `<div class="pt" data-cid="${p.cid}"><div class="flags">${p.muted ? icon('micOff', 13) : ''}${p.sharing ? `<span style="color:var(--blue)">${icon('screen', 13)}</span>` : ''}</div>${avatar(u)}<div class="name">${esc(u.name.split(' ')[0])}</div></div>`;
    }).join('')}</div>`;
  } else call += `<div class="empty">No one’s here yet. Start a call and your team can drop in.</div>`;
  const shares = mine ? Call.videos() : [];
  call += shares.map((s) => `<div class="screen-thumb" data-stage="${s.key}"><video autoplay playsinline muted data-vid="${s.key}"></video><span>${esc(s.label)}</span>
    <button class="pip-btn" data-pip="${s.key}" title="Pop out (picture-in-picture)">${icon('pip', 14)} PiP</button></div>`).join('');
  call += mine
    ? `<div class="call-ctl">
        <button class="cbtn ${Call.muted ? 'on' : ''}" id="cMute" title="${Call.muted ? 'Unmute' : 'Mute'}">${icon(Call.muted ? 'micOff' : 'mic')}</button>
        <button class="cbtn ${Call.sharing ? 'on' : ''}" id="cShare" title="Share screen">${icon('screen')}</button>
        <button class="cbtn red" id="cLeave" title="Leave">${icon('hangup')}</button></div>`
    : `<div class="call-ctl"><button class="cbtn green" id="cJoin">${icon('phone', 16)} ${callMembers.length ? 'Join call' : 'Start call'}</button></div>`;
  call += '</div>';

  const music = FM.channelCardHTML(c);

  const online = [...S.members.values()].filter((u) => u.online);
  const people = `<div class="card"><h4>${icon('people', 12)} Online · ${online.length}</h4>${online.map((u) =>
    `<div class="member">${avatar(u)}<div><div>${esc(u.name)}</div><div class="st">${esc(u.status || '@' + u.handle)}</div></div></div>`).join('') || '<div class="empty">Just you for now.</div>'}</div>`;

  el.innerHTML = call + music + people;

  // wire up
  $('#cJoin') && ($('#cJoin').onclick = () => Call.join(c.id));
  $('#cMute') && ($('#cMute').onclick = () => Call.toggleMute());
  $('#cShare') && ($('#cShare').onclick = () => (Call.sharing ? Call.stopShare() : Call.share()));
  $('#cLeave') && ($('#cLeave').onclick = () => Call.leave());
  $$('video[data-vid]', el).forEach((v) => { v.srcObject = Call.streamFor(v.dataset.vid); });
  $$('[data-stage]', el).forEach((d) => d.onclick = (e) => { if (!e.target.closest('[data-pip]')) openStage(d.dataset.stage); });
  $$('[data-pip]', el).forEach((b) => b.onclick = () => popOut(b.closest('.screen-thumb').querySelector('video')));
  FM.wireChannelCard();
  Call.paintSpeaking();
}

/** Picture-in-picture: a floating, always-on-top window for a screen share. */
async function popOut(video) {
  if (!video || !video.srcObject) return toast('Nothing to pop out yet');
  if (!document.pictureInPictureEnabled) return toast('Your browser doesn’t support picture-in-picture');
  try {
    if (document.pictureInPictureElement === video) return document.exitPictureInPicture();
    if (video.paused) await video.play();
    await video.requestPictureInPicture();
  } catch (e) { toast('Couldn’t open picture-in-picture'); }
}
function openStage(key) {
  $('#stageVideo').srcObject = Call.streamFor(key);
  $('#stage').classList.add('show');
}
$('#stagePip') && ($('#stagePip').onclick = () => popOut($('#stageVideo')));
$('#stageClose').onclick = () => { $('#stage').classList.remove('show'); $('#stageVideo').srcObject = null; };

// ====================================================================== calls (WebRTC mesh, perfect negotiation)
const ICE = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];
const Call = {
  channelId: null, local: null, screen: null, peers: new Map(), muted: false, sharing: false, startedAt: 0,
  ctx: null, meters: new Map(), speaking: new Set(),

  async join(channelId) {
    if (this.channelId === channelId) return;
    if (this.channelId) this.leave();
    try {
      this.local = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
    } catch {
      toast('Microphone blocked. Allow it in your browser to join calls.'); return;
    }
    this.ctx = this.ctx || new AudioContext();
    this.ctx.resume?.();
    this.channelId = channelId; this.muted = false; this.sharing = false; this.startedAt = Date.now();
    this.meter('me', this.local);
    send({ t: 'call.join', channelId, muted: false });
    if (!S.inspector) setInspector(true);
    renderHeader(); renderInspector(); renderCallPill();
  },

  leave(silent) {
    if (!this.channelId) return;
    if (!silent) send({ t: 'call.leave' });
    for (const cid of [...this.peers.keys()]) this.drop(cid);
    this.local?.getTracks().forEach((t) => t.stop());
    this.screen?.getTracks().forEach((t) => t.stop());
    this.local = this.screen = null; this.channelId = null; this.sharing = false;
    this.meters.clear(); this.speaking.clear();
    renderHeader(); renderInspector(); renderCallPill();
  },

  onPeers(peers) { for (const cid of peers) this.peer(cid); },

  peer(cid) {
    if (this.peers.has(cid)) return this.peers.get(cid);
    const pc = new RTCPeerConnection({ iceServers: ICE });
    const p = { pc, polite: Number(S.cid) < Number(cid), makingOffer: false, ignoreOffer: false, audio: null, video: null, screenSender: null };
    this.peers.set(cid, p);
    this.local?.getTracks().forEach((t) => pc.addTrack(t, this.local));
    if (this.screen) p.screenSender = pc.addTrack(this.screen.getVideoTracks()[0], this.screen);

    pc.onnegotiationneeded = async () => {
      try { p.makingOffer = true; await pc.setLocalDescription(); this.signal(cid, { description: pc.localDescription }); }
      catch (e) { console.warn(e); } finally { p.makingOffer = false; }
    };
    pc.onicecandidate = ({ candidate }) => { if (candidate) this.signal(cid, { candidate }); };
    pc.oniceconnectionstatechange = () => { if (pc.iceConnectionState === 'failed') pc.restartIce?.(); };
    pc.ontrack = ({ track, streams }) => {
      const stream = streams[0] || new MediaStream([track]);
      if (track.kind === 'audio') {
        if (!p.audio) { p.audio = document.createElement('audio'); p.audio.autoplay = true; $('#audio').appendChild(p.audio); }
        p.audio.srcObject = stream;
        this.meter(cid, stream);
      } else {
        p.video = new MediaStream([track]);
        const clear = () => { if (p.video && p.video.getVideoTracks()[0] === track) { p.video = null; renderInspector(); } };
        track.onended = clear;
        stream.onremovetrack = clear;
        renderInspector();
      }
    };
    return p;
  },

  async onSignal(from, data) {
    if (!this.channelId) return;
    const p = this.peer(from), pc = p.pc;
    try {
      if (data.description) {
        const d = data.description;
        const collision = d.type === 'offer' && (p.makingOffer || pc.signalingState !== 'stable');
        p.ignoreOffer = !p.polite && collision;
        if (p.ignoreOffer) return;
        await pc.setRemoteDescription(d);
        if (d.type === 'offer') { await pc.setLocalDescription(); this.signal(from, { description: pc.localDescription }); }
      } else if (data.candidate) {
        try { await pc.addIceCandidate(data.candidate); } catch (e) { if (!p.ignoreOffer) console.warn(e); }
      }
    } catch (e) { console.warn('signal', e); }
  },

  signal(to, data) { send({ t: 'call.signal', to, data: JSON.parse(JSON.stringify(data)) }); },

  drop(cid) {
    const p = this.peers.get(cid); if (!p) return;
    p.pc.close(); p.audio?.remove();
    this.peers.delete(cid); this.meters.delete(cid); this.speaking.delete(cid);
    renderInspector();
  },

  toggleMute() {
    this.muted = !this.muted;
    this.local?.getAudioTracks().forEach((t) => (t.enabled = !this.muted));
    send({ t: 'call.update', muted: this.muted });
    renderInspector();
  },

  async share() {
    try { this.screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false }); }
    catch { return; }
    const track = this.screen.getVideoTracks()[0];
    track.onended = () => this.stopShare();
    for (const p of this.peers.values()) p.screenSender = p.pc.addTrack(track, this.screen);
    this.sharing = true;
    send({ t: 'call.update', sharing: true });
    renderInspector();
  },

  stopShare() {
    if (!this.screen) return;
    for (const p of this.peers.values()) { if (p.screenSender) { try { p.pc.removeTrack(p.screenSender); } catch {} p.screenSender = null; } }
    this.screen.getTracks().forEach((t) => t.stop());
    this.screen = null; this.sharing = false;
    send({ t: 'call.update', sharing: false });
    renderInspector();
  },

  videos() {
    const out = [];
    if (this.screen) out.push({ key: 'me', label: 'Your screen' });
    for (const [cid, p] of this.peers) if (p.video) {
      const m = (S.calls[this.channelId] || []).find((x) => x.cid === cid);
      out.push({ key: cid, label: `${m ? user(m.userId).name.split(' ')[0] : 'Someone'}’s screen` });
    }
    return out;
  },
  streamFor(key) { return key === 'me' ? this.screen : this.peers.get(key)?.video || null; },

  meter(key, stream) {
    if (!this.ctx || !stream.getAudioTracks().length) return;
    try {
      const src = this.ctx.createMediaStreamSource(stream);
      const an = this.ctx.createAnalyser(); an.fftSize = 512;
      src.connect(an);
      this.meters.set(key, { an, buf: new Uint8Array(an.fftSize) });
    } catch (e) { console.warn(e); }
  },
  tick() {
    if (!this.channelId) return;
    let changed = false;
    for (const [key, m] of this.meters) {
      m.an.getByteTimeDomainData(m.buf);
      let sum = 0; for (const v of m.buf) { const x = (v - 128) / 128; sum += x * x; }
      const loud = Math.sqrt(sum / m.buf.length) > 0.035 && !(key === 'me' && this.muted);
      const k = key === 'me' ? S.cid : key;
      if (loud !== this.speaking.has(k)) { loud ? this.speaking.add(k) : this.speaking.delete(k); changed = true; }
    }
    if (changed) this.paintSpeaking();
  },
  paintSpeaking() { $$('.pt[data-cid]').forEach((el) => el.classList.toggle('speaking', this.speaking.has(el.dataset.cid))); },
};
setInterval(() => Call.tick(), 110);
window.addEventListener('beforeunload', () => { if (Call.channelId) send({ t: 'call.leave' }); });

// ====================================================================== palette, menus, sheets
function closeScrim() { const s = $('#scrim'); s.classList.remove('show'); s.innerHTML = ''; }
$('#scrim').addEventListener('mousedown', (e) => { if (e.target.id === 'scrim') closeScrim(); });

function openPalette() {
  const s = $('#scrim');
  s.innerHTML = `<div class="palette"><input id="pq" placeholder="Search channels, teams, people and actions" autocomplete="off"><div class="results" id="pr"></div></div>`;
  s.classList.add('show');
  const q = $('#pq'); let idx = 0, items = [];
  const actions = [
    { label: 'Open Frequency (music)', icon: 'music', run: () => FM.show() },
    { label: 'Search music', icon: 'search', run: () => FM.show('search') },
    { label: 'Start or join call in this channel', icon: 'phone', run: () => Call.join(S.channel) },
    { label: 'Invite people', icon: 'link', run: sheetInvite },
    { label: 'Create channel', icon: 'plus', run: sheetNewChannel },
    { label: 'Create or join a team', icon: 'people', run: sheetTeam },
    { label: 'Set status', icon: 'status', run: sheetStatus },
    { label: 'Edit profile', icon: 'user', run: sheetProfile },
    { label: 'Share a GitHub repo', icon: 'github', run: sheetRepos },
    { label: 'Toggle dark mode', icon: 'moon', run: () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark') },
    { label: 'Sign out', icon: 'logout', run: signOut },
  ];
  const draw = () => {
    const t = q.value.toLowerCase().trim();
    const m = (s) => s.toLowerCase().includes(t);
    items = [
      ...S.channels.filter((c) => m(c.name)).map((c) => ({ group: 'Channels', html: `${icon('hash', 16)} ${esc(c.name)}<small>${esc(teamOf(S.team)?.name || '')}</small>`, run: () => openChannel(c.id) })),
      ...S.teams.filter((x) => x.id !== S.team && m(x.name)).map((x) => ({ group: 'Teams', html: `<span class="avatar" style="--c:${esc(x.color)};border-radius:6px">${esc(initial(x.name))}</span> ${esc(x.name)}<small>Switch team</small>`, run: () => openTeam(x.id) })),
      ...[...S.members.values()].filter((u) => t && (m(u.name) || m(u.handle))).map((u) => ({ group: 'People', html: `${avatar(u)} ${esc(u.name)}<small>@${esc(u.handle)} · mention</small>`, run: () => { const i = $('#input'); i.value += `@${u.handle} `; i.focus(); } })),
      ...actions.filter((a) => m(a.label)).map((a) => ({ group: 'Actions', html: `${icon(a.icon, 16)} ${esc(a.label)}`, run: a.run })),
    ];
    idx = Math.min(idx, Math.max(0, items.length - 1));
    let g = '', html = '';
    items.forEach((it, i) => { if (it.group !== g) { g = it.group; html += `<div class="group">${g}</div>`; } html += `<div class="item ${i === idx ? 'on' : ''}" data-i="${i}">${it.html}</div>`; });
    $('#pr').innerHTML = html || '<div class="group">No results</div>';
    $$('.item', $('#pr')).forEach((el) => { el.onmousemove = () => { if (idx !== +el.dataset.i) { idx = +el.dataset.i; draw(); } }; el.onclick = () => { closeScrim(); items[+el.dataset.i].run(); }; });
    $('.item.on', $('#pr'))?.scrollIntoView({ block: 'nearest' });
  };
  q.oninput = () => { idx = 0; draw(); };
  q.onkeydown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); idx = Math.min(items.length - 1, idx + 1); draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); idx = Math.max(0, idx - 1); draw(); }
    else if (e.key === 'Enter') { e.preventDefault(); const it = items[idx]; closeScrim(); it?.run(); }
    else if (e.key === 'Escape') closeScrim();
  };
  draw(); q.focus();
}
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('#scrim').classList.contains('show') ? closeScrim() : openPalette(); }
  else if (e.key === 'Escape') { if ($('#stage').classList.contains('show')) $('#stageClose').click(); else if ($('.menu')) $('.menu').remove(); else closeScrim(); }
  else if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault();
    const i = S.channels.findIndex((c) => c.id === S.channel);
    const n = S.channels[(i + (e.key === 'ArrowDown' ? 1 : -1) + S.channels.length) % S.channels.length];
    if (n) openChannel(n.id);
  }
});

function sheet(html, onMount) {
  const s = $('#scrim');
  s.innerHTML = `<div class="sheet">${html}</div>`;
  s.classList.add('show');
  onMount?.($('.sheet', s));
  $('.sheet input', s)?.focus();
  $$('[data-close]', s).forEach((b) => b.onclick = closeScrim);
}

function sheetNewChannel() {
  sheet(`<h3>New channel</h3><p class="sub">Channels are where your team talks about a topic.</p>
    <form id="f"><div class="field"><label>Name</label><input class="input" id="n" placeholder="e.g. ctf-night" maxlength="30"></div>
    <div class="field"><label>Topic <span style="color:var(--label-3)">(optional)</span></label><input class="input" id="tp" placeholder="What’s it for?"></div>
    <div class="err" id="err"></div><div class="row"><button type="button" class="btn btn-secondary" data-close>Cancel</button><button class="btn btn-primary">Create</button></div></form>`, (el) => {
    $('#f', el).onsubmit = async (e) => {
      e.preventDefault();
      try {
        const r = await api(`/api/teams/${S.team}/channels`, { method: 'POST', body: { name: $('#n', el).value, topic: $('#tp', el).value } });
        if (!channel(r.channel.id)) S.channels.push(r.channel);
        closeScrim(); renderChannels(); openChannel(r.channel.id);
      } catch (x) { $('#err', el).textContent = x.message; }
    };
  });
}

function sheetInvite() {
  const t = teamOf(S.team); if (!t) return;
  const link = `${location.origin}/join/${t.invite}`;
  sheet(`<h3>Invite to ${esc(t.name)}</h3><p class="sub">Anyone with this link can join the team.</p>
    <div class="copy-row"><input class="input" readonly value="${esc(link)}"><button class="btn btn-primary" id="cp">Copy</button></div>
    <div class="row"><button class="btn btn-secondary" data-close>Done</button></div>`, (el) => {
    $('#cp', el).onclick = () => { navigator.clipboard.writeText(link); $('#cp', el).textContent = 'Copied'; };
    $('input', el).select();
  });
}

function sheetTeam() {
  let mode = 'create';
  const draw = (el) => {
    el.innerHTML = `<h3>${mode === 'create' ? 'Create a team' : 'Join a team'}</h3><p class="sub">${mode === 'create' ? 'A new space with #general, #build-log and #lounge.' : 'Paste an invite link or code.'}</p>
      <div class="seg" style="margin-bottom:14px"><button type="button" class="${mode === 'create' ? 'on' : ''}" data-m="create">Create</button><button type="button" class="${mode === 'join' ? 'on' : ''}" data-m="join">Join</button></div>
      <form id="f"><input class="input" id="v" placeholder="${mode === 'create' ? 'Team name' : 'frequency.chat/join/abc1234'}">
      <div class="err" id="err"></div><div class="row"><button type="button" class="btn btn-secondary" data-close>Cancel</button><button class="btn btn-primary">${mode === 'create' ? 'Create' : 'Join'}</button></div></form>`;
    $$('[data-m]', el).forEach((b) => b.onclick = () => { mode = b.dataset.m; draw(el); });
    $$('[data-close]', el).forEach((b) => b.onclick = closeScrim);
    $('#v', el).focus();
    $('#f', el).onsubmit = async (e) => {
      e.preventDefault();
      try {
        const r = mode === 'create'
          ? await api('/api/teams', { method: 'POST', body: { name: $('#v', el).value } })
          : await api('/api/teams/join', { method: 'POST', body: { code: $('#v', el).value } });
        const me = await api('/api/me'); S.teams = me.teams;
        closeScrim(); await openTeam(r.teamId);
        toast(mode === 'create' ? 'Team created. Invite people from the team menu.' : `Joined ${r.name}`);
      } catch (x) { $('#err', el).textContent = x.message; }
    };
  };
  sheet('', draw);
}

function sheetStatus() {
  const presets = ['🛠 Building', '🎧 Deep focus', '🐛 Debugging', '📚 Studying', '🍜 Food break', '🌙 Off for the night'];
  sheet(`<h3>Set a status</h3><p class="sub">Let your team know what you’re up to.</p>
    <form id="f"><input class="input" id="st" maxlength="60" value="${esc(S.me.status || '')}" placeholder="What are you working on?">
    <div style="display:flex;flex-wrap:wrap;gap:6px">${presets.map((p) => `<button type="button" class="btn btn-secondary" style="height:30px;font-size:13px;padding:0 12px" data-p="${esc(p)}">${esc(p)}</button>`).join('')}</div>
    <div class="row"><button type="button" class="btn btn-secondary" id="clr">Clear</button><button class="btn btn-primary">Save</button></div></form>`, (el) => {
    $$('[data-p]', el).forEach((b) => b.onclick = () => { $('#st', el).value = b.dataset.p; });
    $('#clr', el).onclick = () => { setStatus(''); closeScrim(); };
    $('#f', el).onsubmit = (e) => { e.preventDefault(); setStatus($('#st', el).value.trim()); closeScrim(); };
  });
}

const BANNERS = [['', 'Default'], ['aurora', 'Aurora'], ['sunset', 'Sunset'], ['midnight', 'Midnight'], ['terminal', 'Terminal'], ['vapor', 'Vapor']];
const COLORS = ['#0A84FF', '#30D158', '#FF9F0A', '#FF375F', '#BF5AF2', '#64D2FF', '#FFD60A', '#5E5CE6'];
async function sheetProfile() {
  const [p, cfg] = await Promise.all([api('/api/me/profile'), fetch('/api/config').then((r) => r.json()).catch(() => ({}))]);
  let color = p.color;
  sheet(`<h3>Edit profile</h3><p class="sub">Your page lives at <a href="/${esc(p.handle)}" target="_blank">${esc(location.host)}/${esc(p.handle)}</a></p>
    <form id="f" class="profile-form">
      <div class="pf-row">${avatar(p, 'pf-av')}<div class="swatches" id="sw">${COLORS.map((c) => `<button type="button" data-c="${c}" style="background:${c}" class="${c === color ? 'on' : ''}"></button>`).join('')}</div></div>
      <div class="field"><label>Name</label><input class="input" id="name" maxlength="40" value="${esc(p.name)}"></div>
      <div class="field"><label>Bio</label><textarea class="input" id="bio" maxlength="200" rows="3" placeholder="what are you building?">${esc(p.bio)}</textarea></div>
      <div class="pf-2"><div class="field"><label>Location</label><input class="input" id="loc" maxlength="40" value="${esc(p.location)}" placeholder="Delhi, India"></div>
        <div class="field"><label>Website</label><input class="input" id="web" value="${esc(p.website)}" placeholder="https://…"></div></div>
      <div class="field"><label>GitHub</label>
        <div class="pf-gh"><span>github.com/</span><input class="input" id="gh" value="${esc(p.github)}" placeholder="username" spellcheck="false"></div>
        <label class="pf-check"><input type="checkbox" id="ghav" ${p.avatar && p.avatar.includes('githubusercontent') ? 'checked' : ''}> Use my GitHub picture</label>
        ${cfg.github ? `<a class="btn btn-secondary pf-oauth" href="/auth/github?mode=link">${icon('github', 15)} Verify with GitHub sign-in</a>` : ''}</div>
      <div class="field"><label>Banner</label><div class="seg">${BANNERS.map(([k, l]) => `<button type="button" data-b="${k}" class="${(p.banner || '') === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div class="err" id="err"></div>
      <div class="row"><button type="button" class="btn btn-secondary" data-close>Cancel</button><button class="btn btn-primary" id="save">Save</button></div>
    </form>`, (el) => {
    let banner = p.banner || '';
    $('#sw', el).onclick = (e) => { const c = e.target.dataset.c; if (!c) return; color = c; $$('#sw button', el).forEach((b) => b.classList.toggle('on', b.dataset.c === c)); $('.pf-av', el).style.setProperty('--c', c); };
    $$('[data-b]', el).forEach((b) => b.onclick = () => { banner = b.dataset.b; $$('[data-b]', el).forEach((x) => x.classList.toggle('on', x === b)); });
    $('#f', el).onsubmit = async (e) => {
      e.preventDefault();
      $('#save', el).disabled = true;
      try {
        const r = await api('/api/me', { method: 'PATCH', body: { name: $('#name', el).value, bio: $('#bio', el).value, location: $('#loc', el).value,
          website: $('#web', el).value.trim(), github: $('#gh', el).value.trim(), useGithubAvatar: $('#ghav', el).checked, color, banner } });
        Object.assign(S.me, r.user);
        const m = S.members.get(S.me.id); if (m) Object.assign(m, r.user);
        closeScrim(); renderRail(); renderMembers(); renderFeed({ keep: true });
        toast('Profile saved');
      } catch (x) { $('#err', el).textContent = x.message; $('#save', el).disabled = false; }
    };
  });
}
async function sheetRepos() {
  sheet(`<h3>Share a repo</h3><p class="sub">Posts a live repo card in #${esc(channel(S.channel)?.name || '')}.</p>
    <input class="input" id="rq" placeholder="Filter your repos, or paste any github.com link">
    <div class="repo-pick" id="rl"><div class="empty" style="padding:14px;color:var(--label-3)">Loading…</div></div>
    <div class="row"><button type="button" class="btn btn-secondary" data-close>Close</button></div>`, async (el) => {
    let repos = [];
    const draw = () => {
      const t = $('#rq', el).value.trim().toLowerCase();
      if (/github\.com\//.test(t)) { $('#rl', el).innerHTML = `<button class="rp" data-url="${esc($('#rq', el).value.trim())}">${icon('github', 16)}<div><b>Share this link</b><span>${esc($('#rq', el).value.trim())}</span></div></button>`; }
      else $('#rl', el).innerHTML = repos.filter((r) => !t || r.name.toLowerCase().includes(t) || r.description.toLowerCase().includes(t)).slice(0, 40)
        .map((r) => `<button class="rp" data-url="${esc(r.url)}">${icon('github', 16)}<div><b>${esc(r.name)}</b><span>${esc(r.description || r.language || '')}</span></div><small>${icon('star', 12)} ${r.stars}</small></button>`).join('')
        || `<div class="empty" style="padding:14px;color:var(--label-3)">No repos match.</div>`;
      $$('.rp', el).forEach((b) => b.onclick = () => { send({ t: 'msg', channelId: S.channel, body: b.dataset.url, nonce: 'gh' + Date.now() }); closeScrim(); });
    };
    $('#rq', el).oninput = draw;
    try { repos = (await api('/api/gh/myrepos')).repos; draw(); }
    catch (x) {
      $('#rl', el).innerHTML = `<div class="empty" style="padding:14px">${esc(x.message)} <a href="#" id="lk">Open profile settings</a><br><span style="color:var(--label-3)">You can still paste any github.com link above.</span></div>`;
      $('#lk', el).onclick = (e) => { e.preventDefault(); sheetProfile(); };
    }
  });
}

function popMenu(anchor, html, place = 'right') {
  $('.menu')?.remove();
  const m = document.createElement('div'); m.className = 'menu'; m.innerHTML = html;
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  if (place === 'right') { m.style.left = r.right + 10 + 'px'; m.style.top = Math.max(10, r.bottom - m.offsetHeight) + 'px'; }
  else { m.style.left = r.left - m.offsetWidth + r.width + 'px'; m.style.top = r.bottom + 6 + 'px'; }
  setTimeout(() => document.addEventListener('mousedown', function off(e) { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('mousedown', off); } }), 0);
  return m;
}
function meMenu(anchor) {
  const theme = document.documentElement.dataset.theme || 'system';
  const m = popMenu(anchor, `
    <div class="who">${avatar(S.me)}<div><b>${esc(S.me.name)}</b><small>@${esc(S.me.handle)}${S.me.status ? ' · ' + esc(S.me.status) : ''}</small></div></div><hr>
    <div class="mi" data-a="profile">${icon('user', 16)} Edit profile</div>
    <div class="mi" data-a="view">${icon('link', 16)} View my page · /${esc(S.me.handle)}</div>
    <div class="mi" data-a="status">${icon('status', 16)} Set status</div>
    <div class="mi" data-a="theme">${icon('moon', 16)} Appearance: ${theme[0].toUpperCase() + theme.slice(1)}</div><hr>
    <div class="mi danger" data-a="out">${icon('logout', 16)} Sign out</div>`);
  m.onclick = (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
    m.remove();
    if (a === 'status') sheetStatus();
    if (a === 'profile') sheetProfile();
    if (a === 'view') window.open(`/${S.me.handle}`, '_blank');
    if (a === 'theme') setTheme(theme === 'system' ? 'dark' : theme === 'dark' ? 'light' : null);
    if (a === 'out') signOut();
  };
}
function teamMenu(anchor) {
  const m = popMenu(anchor, `
    <div class="mi" data-a="invite">${icon('link', 16)} Invite people</div>
    <div class="mi" data-a="channel">${icon('plus', 16)} New channel</div>
    <div class="mi" data-a="team">${icon('people', 16)} Create or join another team</div>`, 'below');
  m.onclick = (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
    m.remove();
    ({ invite: sheetInvite, channel: sheetNewChannel, team: sheetTeam })[a]();
  };
}
async function signOut() {
  if (Call.channelId) Call.leave();
  await api('/api/logout', { method: 'POST' }).catch(() => {});
  location.href = '/';
}

// ====================================================================== boot
(async function boot() {
  const me = await fetch('/api/me').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!me) { location.href = '/login'; return; }
  if (!me.teams.length) { location.href = '/signup'; return; }
  S.me = me.user; S.teams = me.teams;
  renderShell();
  FM.init();
  connect();
  const saved = store.get('team');
  await openTeam(S.teams.some((t) => t.id === saved) ? saved : S.teams[0].id);
  const b = $('#boot'); b.style.opacity = '0'; setTimeout(() => b.remove(), 400);
  const qs = new URLSearchParams(location.search);
  if (qs.get('edit') === 'profile') sheetProfile();
  if (qs.get('tune')) { FM.tune(qs.get('tune')); FM.show(); }
  if (qs.get('gh') === 'linked') toast('GitHub linked ✓');
  if (qs.get('gh') === 'taken') toast('That GitHub account is linked to someone else');
  if (qs.toString()) history.replaceState(null, '', '/app');
})();
