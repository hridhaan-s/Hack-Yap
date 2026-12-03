'use strict';
/* Canvases: Slack-style live docs. A block editor (contentEditable per block, light markdown per block, never raw HTML),
   live per-block sync over WS with presence, a sidebar list, a Details card and templates.
   Globals from app.js used at call time: S, $, $$, esc, icon, avatar, api, send, toast, sheet, closeScrim, popMenu, user,
   channel, openChannel, uploadBlob, serverNow, openLightbox, wsReady. */

const Canvas = (() => {
  // ------------------------------------------------------------------ icons + constants
  const XI = {
    grip: '<circle cx="9" cy="6" r="1.3" fill="currentColor" stroke="none"/><circle cx="15" cy="6" r="1.3" fill="currentColor" stroke="none"/><circle cx="9" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="9" cy="18" r="1.3" fill="currentColor" stroke="none"/><circle cx="15" cy="18" r="1.3" fill="currentColor" stroke="none"/>',
    toc: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
    share: '<path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>',
    unlock: '<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/>',
    md: '<rect x="2" y="5" width="20" height="14" rx="2.5"/><path d="M6 15V9l2.5 3L11 9v6M15 9v6M13 13l2 2 2-2"/>',
    dup: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
    up: '<path d="m6 15 6-6 6 6"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    swap: '<path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/>',
  };
  const xi = (n, s = 16) => XI[n] ? `<svg class="icon" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${XI[n]}</svg>` : icon(n, s);

  /** Canvas + callout icons (SVG line icons; stored by key, never emoji). Keep keys in sync with canvases.js ICONS. */
  const CV_ICONS = {
    doc: ['<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>', '#a1a1a6'],
    rocket: ['<path d="M5 15c-1.5 1.3-2 5-2 5s3.7-.5 5-2c.7-.8.7-2.1-.1-2.9a2.1 2.1 0 0 0-2.9-.1z"/><path d="M12 15l-3-3a22 22 0 0 1 2-3.9A12.9 12.9 0 0 1 22 2c0 2.7-.8 7.5-6 11a22.4 22.4 0 0 1-4 2z"/><path d="M9 12H4s.6-3 2-4c1.6-1.1 5 0 5 0M12 15v5s3-.6 4-2c1.1-1.6 0-5 0-5"/>', '#ff6b5e'],
    calendar: ['<rect x="3" y="5" width="18" height="16" rx="2.5"/><path d="M3 10h18M8 3v4M16 3v4"/>', '#ff453a'],
    bolt: ['<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>', '#ffd60a'],
    bug: ['<rect x="8" y="6" width="8" height="14" rx="4"/><path d="M19 7l-3 2M5 7l3 2M19 19l-3-2M5 19l3-2M20 13h-4M4 13h4M10 4l1 2M14 4l-1 2"/>', '#30d158'],
    chart: ['<path d="M3 3v18h18"/><path d="m7 15 4-4 3 3 6-6"/>', '#64d2ff'],
    bulb: ['<path d="M9 18h6M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.3h6c0-1 .4-1.8 1-2.3A7 7 0 0 0 12 2z"/>', '#ffd60a'],
    check: ['<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>', '#30d158'],
    target: ['<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>', '#ff375f'],
    wrench: ['<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z"/>', '#a1a1a6'],
    box: ['<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/>', '#ff9f0a'],
    flame: ['<path d="M12 22c4 0 7-2.7 7-7 0-4-3-6-4-9-1 2-2 3-3.5 3.5C11 7 11 4 9 2c0 4-4 6.5-4 12 0 4.3 3 8 7 8z"/>', '#ff6b35'],
    flask: ['<path d="M9 3h6M10 3v6L4.5 18.5A1.7 1.7 0 0 0 6 21h12a1.7 1.7 0 0 0 1.5-2.5L14 9V3"/><path d="M7 15h10"/>', '#bf5af2'],
    palette: ['<path d="M12 22a10 10 0 1 1 10-10c0 3-2.5 4-4.5 4H15a2 2 0 0 0-1.5 3.3A1.6 1.6 0 0 1 12 22z"/><circle cx="7.5" cy="11" r="1.2" fill="currentColor"/><circle cx="12" cy="7" r="1.2" fill="currentColor"/><circle cx="16.5" cy="11" r="1.2" fill="currentColor"/>', '#ff7ac6'],
    megaphone: ['<path d="M3 11v3a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1z"/><path d="M15 8a5 5 0 0 1 0 8M18 5a9 9 0 0 1 0 14"/>', '#ff9f0a'],
    map: ['<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>', '#66d4cf'],
    flag: ['<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>', '#ff453a'],
    chat: ['<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>', '#0a84ff'],
    book: ['<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/>', '#c9a77c'],
    layers: ['<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>', '#7d7aff'],
    alert: ['<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>', '#ff9f0a'],
    star: ['<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>', '#ffd60a'],
    code: ['<path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14"/>', '#64d2ff'],
    terminal: ['<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="m7 9 3 3-3 3M12 15h5"/>', '#30d158'],
    heart: ['<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21.2l8.8-8.8a5.5 5.5 0 0 0 0-7.8z"/>', '#ff375f'],
    globe: ['<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>', '#0a84ff'],
    info: ['<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>', '#0a84ff'],
    lock: ['<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', '#a1a1a6'],
  };
  const cvKey = (k, d = 'doc') => (CV_ICONS[k] ? k : d);
  /** SVG for an icon key; the tile around it picks up the accent through --ic. */
  const cvIcon = (k, s = 18, d = 'doc') => { const key = cvKey(k, d); return `<svg class="icon cv-ic" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${CV_ICONS[key][0]}</svg>`; };
  const icColor = (k, d = 'doc') => CV_ICONS[cvKey(k, d)][1];
  const cvTile = (k, cls = 'cv-tile', s = 18) => `<span class="${cls}" style="--ic:${icColor(k)}">${cvIcon(k, s)}</span>`;

  const KINDS = [
    { k: 'p', label: 'Text', hint: 'Just start writing', g: 'Aa', kw: 'text paragraph plain' },
    { k: 'h1', label: 'Heading 1', hint: 'Big section title', g: 'H1', kw: 'heading title h1 #' },
    { k: 'h2', label: 'Heading 2', hint: 'Medium heading', g: 'H2', kw: 'heading subtitle h2 ##' },
    { k: 'h3', label: 'Heading 3', hint: 'Small heading', g: 'H3', kw: 'heading h3 ###' },
    { k: 'ul', label: 'Bulleted list', hint: 'Type - then space', g: '•', kw: 'bullet list ul unordered -' },
    { k: 'ol', label: 'Numbered list', hint: 'Type 1. then space', g: '1.', kw: 'numbered list ol ordered 1.' },
    { k: 'todo', label: 'Checklist', hint: 'Tasks with an assignee', g: '[ ]', kw: 'todo task check checklist []' },
    { k: 'quote', label: 'Quote', hint: 'Type > then space', g: '>', kw: 'quote blockquote >' },
    { k: 'callout', label: 'Callout', hint: 'Highlighted note with an icon', g: '', svg: 'bulb', kw: 'callout note info tip warning' },
    { k: 'code', label: 'Code', hint: 'Type ``` for a code block', g: '</>', kw: 'code snippet pre ```' },
    { k: 'divider', label: 'Divider', hint: 'Type --- for a line', g: '—', kw: 'divider line hr rule ---' },
    { k: 'image', label: 'Image', hint: 'Upload, paste or drop', g: '▣', kw: 'image picture photo upload screenshot' },
    { k: 'table', label: 'Table', hint: 'Rows and columns', g: '▦', kw: 'table grid rows columns' },
  ];
  const KIND = Object.fromEntries(KINDS.map((x) => [x.k, x]));
  const TEXTY = new Set(['p', 'h1', 'h2', 'h3', 'ul', 'ol', 'todo', 'quote', 'callout']);
  const PH = { p: 'Type / for blocks, or just write', h1: 'Heading 1', h2: 'Heading 2', h3: 'Heading 3', ul: 'List', ol: 'List', todo: 'To-do', quote: 'Quote', callout: 'Write a callout', image: 'Add a caption' };
  const PT = (() => { try { const d = document.createElement('div'); d.contentEditable = 'plaintext-only'; return d.contentEditable === 'plaintext-only'; } catch { return false; } })();
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || '');

  // ------------------------------------------------------------------ state
  const st = {
    list: new Map(),       // canvasId -> meta (current team + DMs seen)
    byChannel: new Map(),  // channelId -> canvasId | null (null = checked: none)
    team: undefined, templates: null, deepLink: null, wasReady: false, loadingCh: new Set(),
  };
  let O = null; // the open canvas

  const now = () => (typeof serverNow === 'function' ? serverNow() : Date.now());
  const ago = (t) => {
    const s = Math.max(0, (now() - t) / 1000);
    if (s < 45) return 'just now';
    if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    if (s < 7 * 86400) return `${Math.floor(s / 86400)}d ago`;
    return new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
  };
  const newId = () => 'b' + Date.now().toString(36).slice(-6) + Math.random().toString(36).slice(2, 9);
  const linkOf = (id) => `${location.origin}/app?canvas=${id}`;
  const whereOf = (cv) => {
    if (!cv.channelId) return '';
    if (cv.dm) { const c = channel(cv.channelId); return c ? c.name : 'Direct message'; }
    return `#${cv.channelName || channel(cv.channelId)?.name || 'channel'}`;
  };
  const firstName = (u) => (u?.id === S.me?.id ? 'you' : String(u?.name || 'Someone').split(' ')[0]);

  // ------------------------------------------------------------------ light markdown: render (escaped) + serialize (from DOM)
  function rich(text) {
    if (!text) return '';
    const keep = [];
    const stash = (html) => { keep.push(html); return `\u0000${keep.length - 1}\u0000`; };
    let s = esc(text)
      .replace(/`([^`\n]+)`/g, (_, c) => stash(`<code>${c}</code>`))
      .replace(/\[([^\]\n]+)\]\(((?:https?:\/\/|\/)[^\s)]*)\)/g, (_, t, u) => stash(`<a href="${u}" target="_blank" rel="noopener noreferrer">${t}</a>`))
      .replace(/\bhttps?:\/\/[^\s<]+[^\s<.,:;"')\]!?]/g, (u) => stash(`<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`));
    s = s
      .replace(/\*\*([^*\n]+?)\*\*/g, '<b>$1</b>')
      .replace(/(^|[^\w*])\*([^*\s](?:[^*\n]*?[^*\s])?)\*(?![\w*])/g, '$1<i>$2</i>')
      .replace(/(^|[^\w])_([^_\s](?:[^_\n]*?[^_\s])?)_(?!\w)/g, '$1<i>$2</i>')
      .replace(/~~([^~\n]+)~~/g, '<s>$1</s>')
      .replace(/(^|[^\w/])@([a-z0-9_]{2,20})\b/g, (m, p, h) => ([...S.members.values()].some((u) => u.handle === h) || h === S.me?.handle)
        ? `${p}<span class="cv-mention${h === S.me?.handle ? ' me' : ''}">@${h}</span>` : m)
      .replace(/\n/g, '<br>');
    s = s.replace(/\u0000(\d+)\u0000/g, (_, n) => keep[n]);
    return s + (text.endsWith('\n') ? '<br>' : '');
  }
  function serNode(root) {
    let out = '';
    const wrap = (inner, w) => {
      if (!inner.trim()) return inner;
      const m = inner.match(/^(\s*)([\s\S]*?)(\s*)$/);
      return `${m[1]}${w}${m[2]}${w}${m[3]}`;
    };
    const inner = (n) => { const save = out; out = ''; walk(n); const r = out; out = save; return r; };
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) { out += c.nodeValue.replace(/​/g, '').replace(/ /g, ' '); continue; }
        if (c.nodeType !== 1) continue;
        const tag = c.nodeName;
        if (tag === 'BR') { out += '\n'; continue; }
        if (c.classList?.contains('cv-mention')) { out += c.textContent; continue; }
        if (tag === 'CODE') { const t = c.textContent.replace(/​/g, ''); out += t ? '`' + t.replace(/`/g, '') + '`' : ''; continue; }
        if (tag === 'A') {
          const t = inner(c), href = c.getAttribute('href') || '';
          out += !href ? t : t === href ? href : `[${t.replace(/[[\]]/g, '')}](${href})`;
          continue;
        }
        if ((tag === 'DIV' || tag === 'P') && out && !out.endsWith('\n')) out += '\n';
        const fw = c.style && (c.style.fontWeight === 'bold' || Number(c.style.fontWeight) >= 600);
        const w = tag === 'B' || tag === 'STRONG' || fw ? '**' : tag === 'I' || tag === 'EM' ? '*' : tag === 'S' || tag === 'STRIKE' || tag === 'DEL' ? '~~' : '';
        out += w ? wrap(inner(c), w) : inner(c);
      }
    };
    walk(root);
    return out;
  }
  function ser(el) {
    let s = serNode(el);
    if (el.lastChild?.nodeName === 'BR' && s.endsWith('\n')) s = s.slice(0, -1);
    return s.replace(/\*\*\*\*/g, '');
  }
  /** Plain text of a plaintext block (code, table cell). */
  function plain(el) {
    let out = '';
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) out += c.nodeValue.replace(/​/g, '');
        else if (c.nodeName === 'BR') out += '\n';
        else if (c.nodeType === 1) { if ((c.nodeName === 'DIV' || c.nodeName === 'P') && out && !out.endsWith('\n')) out += '\n'; walk(c); }
      }
    };
    walk(el);
    if (el.lastChild?.nodeName === 'BR' && out.endsWith('\n')) out = out.slice(0, -1);
    return out;
  }
  const stripMd = (s) => String(s || '').replace(/\*\*|~~|`/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/(^|\W)[*_](\S)/g, '$1$2').replace(/(\S)[*_](\W|$)/g, '$1$2');

  // ------------------------------------------------------------------ caret helpers (offsets count characters, <br> = 1)
  function fragLen(f) {
    let n = 0;
    const w = (x) => { for (const c of x.childNodes) { if (c.nodeType === 3) n += c.nodeValue.replace(/​/g, '').length; else if (c.nodeName === 'BR') n++; else w(c); } };
    w(f); return n;
  }
  function caretOff(el) {
    const s = getSelection(); if (!s.rangeCount || !el.contains(s.anchorNode)) return -1;
    const r = s.getRangeAt(0), pre = document.createRange();
    pre.selectNodeContents(el); pre.setEnd(r.startContainer, r.startOffset);
    return fragLen(pre.cloneContents());
  }
  function textLen(el) { return fragLen(el); }
  function pointAt(el, off) {
    let n = Math.max(0, off), res = null;
    const w = (x) => {
      for (const c of x.childNodes) {
        if (res) return;
        if (c.nodeType === 3) {
          const v = c.nodeValue, real = v.replace(/​/g, '').length;
          if (n <= real) { let i = 0, k = 0; while (k < n && i < v.length) { if (v[i] !== '​') k++; i++; } res = [c, i]; return; }
          n -= real;
        } else if (c.nodeName === 'BR') {
          if (n === 0) { res = [x, [...x.childNodes].indexOf(c)]; return; }
          n--;
        } else if (c.nodeType === 1) w(c);
      }
    };
    w(el);
    return res || [el, el.childNodes.length];
  }
  function setCaret(el, off) {
    const s = getSelection(), r = document.createRange();
    if (off === 'end' || off == null) { r.selectNodeContents(el); r.collapse(false); }
    else { const [node, o] = pointAt(el, off); r.setStart(node, o); r.collapse(true); }
    s.removeAllRanges(); s.addRange(r);
  }
  function splitAtCaret(el) {
    const s = getSelection(); const r = s.getRangeAt(0);
    const a = document.createRange(); a.selectNodeContents(el); a.setEnd(r.startContainer, r.startOffset);
    const b = document.createRange(); b.selectNodeContents(el); b.setStart(r.endContainer, r.endOffset);
    const fa = document.createElement('div'); fa.appendChild(a.cloneContents());
    const fb = document.createElement('div'); fb.appendChild(b.cloneContents());
    return [ser(fa), ser(fb)];
  }
  const caretRect = () => {
    const s = getSelection(); if (!s.rangeCount) return null;
    const r = s.getRangeAt(0).cloneRange();
    let rect = r.getClientRects()[0];
    if (!rect) { const span = document.createElement('span'); span.textContent = '​'; r.insertNode(span); rect = span.getBoundingClientRect(); const p = span.parentNode; span.remove(); p?.normalize?.(); }
    return rect;
  };
  function onEdgeLine(el, top) {
    const len = textLen(el);
    if (!len) return true;
    const off = caretOff(el);
    if (top && off === 0) return true;
    if (!top && off >= len) return true;
    const s = getSelection(); if (!s.rangeCount) return false;
    const rect = s.getRangeAt(0).getClientRects()[0];
    if (!rect) return false;
    const box = el.getBoundingClientRect(), lh = parseFloat(getComputedStyle(el).lineHeight) || 22;
    return top ? rect.top - box.top < lh * 0.8 : box.bottom - rect.bottom < lh * 0.8;
  }

  // ------------------------------------------------------------------ boot + data
  function init() {
    const id = Number(new URLSearchParams(location.search).get('canvas'));
    if (id) st.deepLink = id;
    setInterval(watch, 600);
    setInterval(() => { if (O) paintMeta(); renderSidebar(); }, 30000);
    window.addEventListener('keydown', onGlobalKey, true);
    window.addEventListener('beforeunload', () => { if (O) flushAll(); });
  }
  /** No team-change hook in app.js: watch S.team and the socket. */
  function watch() {
    if (typeof S === 'undefined' || !S.me) return;
    if (S.team && S.team !== st.team) { st.team = S.team; loadList(); }
    const ready = typeof wsReady !== 'undefined' && wsReady;
    if (ready && !st.wasReady && O && !O.loading) rejoin();
    st.wasReady = ready;
    if (st.deepLink && S.team && document.getElementById('boot') == null) { const d = st.deepLink; st.deepLink = null; open(d); }
  }
  async function loadList() {
    const team = S.team;
    const r = await api(`/api/canvases?teamId=${team}`).catch(() => null);
    if (!r || team !== S.team) return;
    for (const [id, cv] of st.list) if (cv.teamId === team) st.list.delete(id);
    for (const c of S.channels) st.byChannel.set(c.id, null);
    for (const cv of r.canvases) { st.list.set(cv.id, cv); if (cv.kind === 'channel' && cv.channelId) st.byChannel.set(cv.channelId, cv.id); }
    renderSidebar(); refreshCard();
  }
  async function templates() {
    if (!st.templates) st.templates = (await api('/api/canvases/templates').catch(() => ({ templates: [] }))).templates;
    return st.templates;
  }
  function upsertMeta(cv) {
    const old = st.list.get(cv.id);
    for (const [ch, id] of st.byChannel) if (id === cv.id && (cv.kind !== 'channel' || cv.channelId !== ch)) st.byChannel.set(ch, null);
    st.list.set(cv.id, { ...old, ...cv });
    if (cv.kind === 'channel' && cv.channelId) st.byChannel.set(cv.channelId, cv.id);
  }

  // ------------------------------------------------------------------ sidebar
  function renderSidebar() {
    const el = document.getElementById('canvasSlot'); if (!el || !S.team) return;
    const all = [...st.list.values()].filter((c) => c.teamId === S.team).sort((a, b) => b.updatedAt - a.updatedAt);
    const list = all.slice(0, 6);
    el.innerHTML = `<div class="side-sec">Canvases <button class="icon-btn" id="cvSideAdd" title="New canvas">${icon('plus', 14)}</button></div>
      <div class="cv-side">${list.map((c) => `<button class="ch cv-srow ${O?.id === c.id ? 'active' : ''}" data-cv="${c.id}" title="${esc(c.title)}">
        ${cvTile(c.icon, 'cv-se', 14)}<span class="name">${esc(c.title)}</span>
        ${c.locked ? `<span class="cv-sl">${icon('lock', 11)}</span>` : ''}${c.kind === 'channel' ? `<span class="cv-sch">${esc(whereOf(c))}</span>` : ''}</button>`).join('')
        || `<button class="ch cv-srow cv-sempty" id="cvSideNew"><span class="cv-se">${icon('plus', 13)}</span><span class="name">Start a canvas</span></button>`}
        ${all.length > list.length ? `<button class="ch cv-srow cv-smore" id="cvSideAll"><span class="cv-se">${icon('dots', 13)}</span><span class="name">All canvases · ${all.length}</span></button>` : ''}</div>`;
    $('#cvSideAdd', el).onclick = () => createSheet({ standalone: true });
    $('#cvSideNew', el) && ($('#cvSideNew', el).onclick = () => createSheet({ standalone: true }));
    $('#cvSideAll', el) && ($('#cvSideAll', el).onclick = allSheet);
    $$('[data-cv]', el).forEach((b) => b.onclick = () => { document.getElementById('app')?.classList.remove('nav-open'); open(Number(b.dataset.cv)); });
  }
  function allSheet() {
    const all = [...st.list.values()].filter((c) => c.teamId === S.team).sort((a, b) => b.updatedAt - a.updatedAt);
    sheet(`<div class="cv-all"><div class="cv-sh-head"><h3>Canvases</h3><button class="icon-btn" data-close>${icon('x', 16)}</button></div>
      <input class="input" id="cvAllQ" placeholder="Filter canvases" autocomplete="off">
      <div class="cv-all-list" id="cvAllL"></div>
      <div class="row"><button class="btn btn-primary" id="cvAllNew">${icon('plus', 14)} New canvas</button></div></div>`, (el) => {
      const draw = () => {
        const t = $('#cvAllQ', el).value.toLowerCase().trim();
        $('#cvAllL', el).innerHTML = all.filter((c) => !t || c.title.toLowerCase().includes(t) || whereOf(c).toLowerCase().includes(t)).map((c) => `
          <button class="cv-arow" data-cv="${c.id}">${cvTile(c.icon)}<span class="cv-atxt"><b>${esc(c.title)}</b>
          <small>${c.kind === 'channel' ? `${esc(whereOf(c))} canvas` : c.channelId ? `In ${esc(whereOf(c))}` : 'Workspace canvas'} · edited ${esc(ago(c.updatedAt))}${c.updatedBy ? ` by ${esc(firstName(c.updatedBy))}` : ''}</small></span>
          ${c.locked ? icon('lock', 13) : ''}</button>`).join('') || '<div class="empty">Nothing matches.</div>';
        $$('[data-cv]', el).forEach((b) => b.onclick = () => { closeScrim(); open(Number(b.dataset.cv)); });
      };
      $('#cvAllQ', el).oninput = draw; draw();
      $('#cvAllNew', el).onclick = () => createSheet({ standalone: true });
    });
  }

  // ------------------------------------------------------------------ details-panel card
  function cardHTML(c) {
    if (!c) return '';
    const id = st.byChannel.get(c.id);
    const cv = id ? st.list.get(id) : null;
    const inner = id === undefined
      ? '<div class="cv-cskel"></div>'
      : cv
        ? `<button class="cv-crow" data-open="${cv.id}">${cvTile(cv.icon)}<span class="cv-atxt"><b>${esc(cv.title)}</b>
            <small>${cv.updatedBy ? `Edited by ${esc(firstName(cv.updatedBy))} · ` : ''}${esc(ago(cv.updatedAt))}${cv.locked ? ' · read-only' : ''}</small></span>${cv.locked ? icon('lock', 13) : icon('chevron', 13)}</button>
           <button class="btn btn-secondary cv-cbtn" data-open="${cv.id}">${icon('canvas', 14)} Open canvas</button>`
        : `<div class="empty">Plans, notes and checklists that stay pinned to ${c.dm ? 'this conversation' : 'this channel'}. Everyone here can edit live.</div>
           <button class="btn btn-secondary cv-cbtn" data-new>${icon('plus', 14)} Create canvas</button>`;
    return `<div class="card cv-card" data-ch="${c.id}"><h4>${icon('canvas', 12)} Canvas</h4>${inner}</div>`;
  }
  function wireCard(c) {
    const el = document.querySelector('#inspector .cv-card'); if (!el || !c) return;
    $$('[data-open]', el).forEach((b) => b.onclick = () => open(Number(b.dataset.open)));
    $('[data-new]', el) && ($('[data-new]', el).onclick = () => createSheet({ channelId: c.id }));
    if (S.team && st.team !== S.team) { st.team = S.team; loadList(); }
    if (st.byChannel.get(c.id) === undefined && !st.loadingCh.has(c.id)) {
      st.loadingCh.add(c.id);
      api(`/api/canvases/channel/${c.id}`).then((r) => {
        st.byChannel.set(c.id, r.canvas ? r.canvas.id : null);
        if (r.canvas) upsertMeta(r.canvas);
        refreshCard();
      }).catch(() => {}).finally(() => st.loadingCh.delete(c.id));
    }
  }
  function refreshCard() {
    const el = document.querySelector('#inspector .cv-card'); if (!el) return;
    const c = channel(Number(el.dataset.ch)); if (!c) return;
    const tmp = document.createElement('div'); tmp.innerHTML = cardHTML(c);
    if (tmp.firstElementChild) { el.replaceWith(tmp.firstElementChild); wireCard(c); }
  }

  // ------------------------------------------------------------------ create
  async function openForChannel(channelId) {
    channelId = Number(channelId || S.channel);
    if (!channelId) return;
    let id = st.byChannel.get(channelId);
    if (id === undefined) {
      const r = await api(`/api/canvases/channel/${channelId}`).catch((e) => { toast(e.message); return null; });
      if (!r) return;
      id = r.canvas ? r.canvas.id : null;
      st.byChannel.set(channelId, id);
      if (r.canvas) upsertMeta(r.canvas);
    }
    if (id) open(id); else createSheet({ channelId });
  }
  async function createSheet({ channelId = null, standalone = false } = {}) {
    const tpl = await templates();
    const c = channelId ? channel(channelId) : null;
    let pick = 'blank', ico = '';
    const chans = (S.channels || []).map((x) => `<option value="${x.id}">#${esc(x.name)}</option>`).join('');
    sheet(`<div class="cv-new">
      <div class="cv-sh-head"><h3>${standalone ? 'New canvas' : `Canvas for ${c?.dm ? esc(c.name) : '#' + esc(c?.name || 'channel')}`}</h3><button class="icon-btn" data-close>${icon('x', 16)}</button></div>
      <p class="sub">${standalone ? 'A doc for the whole workspace. Everyone in it can edit live.' : 'Pinned to the conversation. Everyone here can edit it live.'}</p>
      <div class="cv-tpls" role="listbox" aria-label="Templates">${tpl.map((t) => `<button type="button" class="cv-tpl ${t.key === pick ? 'on' : ''}" data-t="${t.key}" role="option">
        ${cvTile(t.icon, 'cv-tpl-e', 20)}<b>${esc(t.name)}</b><small>${esc(t.desc)}</small></button>`).join('')}</div>
      <form id="cvNewF" autocomplete="off">
        <div class="cv-new-row"><button type="button" class="cv-emoji-pick" id="cvNewE" title="Choose an icon" aria-label="Choose an icon"></button>
          <input class="input" id="cvNewT" maxlength="80" placeholder="Title"></div>
        ${standalone && chans ? `<div class="field"><label for="cvNewC">Belongs to <span class="mt-opt">(optional)</span></label>
          <select class="input" id="cvNewC"><option value="">No channel · whole workspace</option>${chans}</select></div>` : ''}
        <div class="err" id="cvNewErr"></div>
        <div class="row"><button type="button" class="btn btn-secondary" data-close>Cancel</button><button class="btn btn-primary" id="cvNewGo">Create canvas</button></div>
      </form></div>`, (el) => {
      const title = $('#cvNewT', el), eb = $('#cvNewE', el);
      const defTitle = () => {
        const t = tpl.find((x) => x.key === pick);
        if (pick === 'blank') return standalone ? 'Untitled' : (c?.dm ? 'Our canvas' : `#${c?.name || 'channel'} canvas`);
        return t?.name || 'Untitled';
      };
      const paint = () => {
        $$('[data-t]', el).forEach((b) => b.classList.toggle('on', b.dataset.t === pick));
        eb.dataset.icon = ico || tpl.find((x) => x.key === pick)?.icon || 'doc'; eb.style.setProperty('--ic', icColor(eb.dataset.icon)); eb.innerHTML = cvIcon(eb.dataset.icon, 22);
        title.placeholder = defTitle();
      };
      $$('[data-t]', el).forEach((b) => b.onclick = () => { pick = b.dataset.t; paint(); });
      eb.onclick = () => iconMenu(eb, (k) => { ico = k; paint(); }, eb.dataset.icon);
      paint();
      setTimeout(() => title.focus(), 50);
      $('#cvNewF', el).onsubmit = async (e) => {
        e.preventDefault();
        const go = $('#cvNewGo', el); go.disabled = true;
        const body = { template: pick, title: title.value.trim() || defTitle(), icon: eb.dataset.icon };
        if (standalone) Object.assign(body, { standalone: true, teamId: S.team, channelId: Number($('#cvNewC', el)?.value) || null });
        else body.channelId = channelId;
        try {
          const r = await api('/api/canvases', { method: 'POST', body });
          upsertMeta(r.canvas);
          closeScrim(); renderSidebar(); refreshCard();
          open(r.canvas.id);
          if (r.existing) toast('This conversation already has a canvas');
        } catch (x) { $('#cvNewErr', el).textContent = x.message; go.disabled = false; }
      };
    });
  }
  function iconMenu(anchor, onPick, current) {
    const m = popMenu(anchor, `<div class="cv-mlabel">Icon</div><div class="cv-icons">${Object.keys(CV_ICONS).map((k) =>
      `<button type="button" data-ic="${k}" class="${k === current ? 'on' : ''}" title="${k}" aria-label="${k}" style="--ic:${CV_ICONS[k][1]}">${cvIcon(k, 18)}</button>`).join('')}</div>`, 'below');
    m.classList.add('cv-imenu');
    $$('[data-ic]', m).forEach((b) => b.onclick = () => { m.remove(); onPick(b.dataset.ic); });
  }

  // ------------------------------------------------------------------ open / close the panel
  async function open(id) {
    id = Number(id);
    if (O && O.id === id) { O.wrap.classList.add('show'); return; }
    if (O) close(true);
    const wrap = document.createElement('div');
    wrap.className = 'cv-wrap';
    wrap.innerHTML = `<div class="cv-back"></div><section class="cv-panel" role="dialog" aria-modal="true" aria-label="Canvas">
      <header class="cv-top">
        <button class="icon-btn" data-a="close" title="Close (Esc)">${icon('x', 18)}</button>
        <div class="cv-crumb"><span class="cv-crumb-e"></span><span class="cv-crumb-t"></span><span class="cv-crumb-w"></span></div>
        <div class="cv-faces"></div>
        <button class="icon-btn cv-toc-btn" data-a="toc" title="Contents">${xi('toc', 18)}</button>
        <button class="icon-btn" data-a="link" title="Copy link">${icon('link', 17)}</button>
        <button class="btn btn-secondary cv-share" data-a="share">${xi('share', 15)}<span>Share</span></button>
        <button class="icon-btn" data-a="more" title="More">${icon('dots', 18)}</button>
      </header>
      <div class="cv-lockbar" hidden></div>
      <div class="cv-scroll"><div class="cv-grid">
        <article class="cv-page">
          <div class="cv-cover"><button class="cv-emoji" data-a="emoji" title="Change icon" aria-label="Change icon"></button></div>
          <h1 class="cv-title" spellcheck="true"></h1>
          <div class="cv-meta"></div>
          <div class="cv-doc"><div class="cv-skel"><i></i><i></i><i></i><i></i></div></div>
          <div class="cv-tail" data-a="tail"></div>
        </article>
        <nav class="cv-toc" aria-label="Contents"></nav>
      </div></div>
    </section>`;
    document.body.appendChild(wrap);
    requestAnimationFrame(() => wrap.classList.add('show'));
    O = {
      id, wrap, meta: st.list.get(id) || null, blocks: new Map(), comments: new Map(), viewers: [], els: new Map(),
      doc: $('.cv-doc', wrap), focusId: null, dirty: new Set(), inflight: new Map(), timers: new Map(), loading: true, buffer: [],
      sentFocus: null, lastCell: null, slash: null,
    };
    wire(wrap);
    if (O.meta) paintHead();
    send({ t: 'canvas.join', canvasId: id });
    let r;
    try { r = await api(`/api/canvases/${id}`); }
    catch (e) { toast(e.message || 'Couldn’t open that canvas'); if (O?.id === id) close(); return; }
    if (!O || O.id !== id) return;
    load(r);
    renderSidebar();
  }
  function load(r) {
    O.meta = r.canvas; upsertMeta(r.canvas);
    O.blocks = new Map(r.blocks.map((b) => [b.id, b]));
    O.comments = new Map();
    for (const c of r.comments) { if (!O.comments.has(c.blockId)) O.comments.set(c.blockId, []); O.comments.get(c.blockId).push(c); }
    O.viewers = r.viewers || [];
    O.loading = false;
    renderDoc();
    paintHead();
    const buf = O.buffer; O.buffer = [];
    for (const m of buf) onEvent(m);
    if (!O.blocks.size || (O.blocks.size === 1 && !first().text && O.meta.canEdit)) setTimeout(() => focusBlock(first()?.id, 'end'), 60);
  }
  async function rejoin() {
    if (!O) return;
    flushAll();
    send({ t: 'canvas.join', canvasId: O.id });
    const r = await api(`/api/canvases/${O.id}`).catch(() => null);
    if (!r || !O) return;
    O.meta = r.canvas; O.comments = new Map();
    for (const c of r.comments) { if (!O.comments.has(c.blockId)) O.comments.set(c.blockId, []); O.comments.get(c.blockId).push(c); }
    const seen = new Set();
    for (const b of r.blocks) { seen.add(b.id); applyRemote(b, false); }
    for (const id of [...O.blocks.keys()]) if (!seen.has(id) && !O.dirty.has(id)) dropLocal(id);
    reflow(); paintHead(); paintComments();
  }
  function close(silent) {
    if (!O) return;
    flushAll();
    send({ t: 'canvas.leave', canvasId: O.id });
    const w = O.wrap;
    O = null;
    w.classList.remove('show');
    setTimeout(() => w.remove(), 260);
    $('.cv-slash')?.remove();
    if (!silent) { renderSidebar(); refreshCard(); }
  }
  function onGlobalKey(e) {
    if (!O || e.key !== 'Escape') return;
    if (O.slash) { e.stopPropagation(); closeSlash(); return; }
    if (document.querySelector('.menu') || document.querySelector('#scrim.show')) return;
    e.stopPropagation();
    if (document.activeElement && O.wrap.contains(document.activeElement) && document.activeElement.isContentEditable) { document.activeElement.blur(); return; }
    close();
  }

  // ------------------------------------------------------------------ header + meta
  function paintHead() {
    if (!O || !O.meta) return;
    const cv = O.meta, w = O.wrap;
    $('.cv-crumb-e', w).innerHTML = cvIcon(cv.icon, 15); $('.cv-crumb-e', w).style.setProperty('--ic', icColor(cv.icon));
    $('.cv-crumb-t', w).textContent = cv.title;
    $('.cv-crumb-w', w).textContent = whereOf(cv) ? `· ${whereOf(cv)}` : '';
    const eb = $('.cv-emoji', w);
    eb.innerHTML = cvIcon(cv.icon, 34); eb.style.setProperty('--ic', icColor(cv.icon)); eb.disabled = !cv.canRename;
    const t = $('.cv-title', w);
    if (document.activeElement !== t) t.textContent = cv.title;
    if (cv.canRename) { t.contentEditable = PT ? 'plaintext-only' : 'true'; t.removeAttribute('aria-readonly'); }
    else { t.contentEditable = 'false'; t.setAttribute('aria-readonly', 'true'); }
    const lb = $('.cv-lockbar', w);
    lb.hidden = !cv.locked;
    lb.innerHTML = cv.locked ? `${icon('lock', 13)}<span>${cv.canEdit ? 'Locked for others. You can still edit as a manager.' : `Read-only. Locked by ${esc(cv.lockedBy ? cv.lockedBy.name : 'a manager')}.`}</span>` : '';
    w.classList.toggle('ro', !cv.canEdit);
    paintMeta(); paintFaces(); renderToc();
  }
  function paintMeta() {
    if (!O?.meta) return;
    const cv = O.meta, where = whereOf(cv);
    $('.cv-meta', O.wrap).innerHTML = `${where ? `<a href="#" class="cv-where" data-a="where">${cv.dm ? icon('user', 12) : cv.channelPrivate ? icon('lock', 12) : ''}${esc(where)}</a><span class="cv-dot">·</span>` : `<span>Workspace canvas</span><span class="cv-dot">·</span>`}
      <span>Last edited by ${cv.updatedBy ? `${avatar(cv.updatedBy)} <b>${esc(cv.updatedBy.id === S.me.id ? 'you' : cv.updatedBy.name)}</b>` : '<b>someone</b>'} · ${esc(ago(cv.updatedAt))}</span>
      ${cv.locked ? `<span class="cv-dot">·</span><span class="cv-lockchip">${icon('lock', 11)} Locked</span>` : ''}`;
  }
  function paintFaces() {
    if (!O) return;
    const seen = new Map();
    for (const v of O.viewers) if (!seen.has(v.user.id)) seen.set(v.user.id, v);
    const list = [...seen.values()].sort((a, b) => (a.user.id === S.me.id) - (b.user.id === S.me.id));
    const shown = list.slice(0, 5);
    $('.cv-faces', O.wrap).innerHTML = list.length > 1 || (list.length === 1 && list[0].user.id !== S.me.id)
      ? shown.map((v) => `<span class="cv-face" title="${esc(v.user.id === S.me.id ? 'You' : v.user.name)}${v.blockId ? ' · editing' : ' · viewing'}" style="--rc:${esc(v.user.color || '#8e8e93')}">${avatar(v.user)}</span>`).join('')
        + (list.length > 5 ? `<span class="cv-face more">+${list.length - 5}</span>` : '') + `<span class="cv-live">LIVE</span>`
      : '';
    paintRemote();
  }
  function paintRemote() {
    if (!O) return;
    for (const el of O.doc.querySelectorAll('.cv-remote')) { el.classList.remove('cv-remote'); el.style.removeProperty('--rc'); $('.cv-tag', el)?.remove(); }
    for (const v of O.viewers) {
      if (v.cid === S.cid || !v.blockId) continue;
      const el = O.els.get(v.blockId); if (!el || el.classList.contains('cv-remote')) continue;
      el.classList.add('cv-remote'); el.style.setProperty('--rc', v.user.color || '#0a84ff');
      const tag = document.createElement('span'); tag.className = 'cv-tag'; tag.textContent = v.user.name.split(' ')[0];
      el.appendChild(tag);
    }
  }
  function renderToc() {
    if (!O) return;
    const hs = order().map((id) => O.blocks.get(id)).filter((b) => b && /^h[123]$/.test(b.type) && stripMd(b.text).trim());
    const nav = $('.cv-toc', O.wrap);
    O.wrap.classList.toggle('has-toc', hs.length >= 2);
    nav.innerHTML = hs.length >= 2 ? `<div class="cv-toc-h">On this page</div>` + hs.map((b) => `<a href="#" class="cv-toc-${b.type}" data-goto="${esc(b.id)}">${esc(stripMd(b.text))}</a>`).join('') : '';
    $$('[data-goto]', nav).forEach((a) => a.onclick = (e) => { e.preventDefault(); goto(a.dataset.goto); });
  }
  function goto(id) {
    const el = O?.els.get(id); if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el.classList.add('cv-flash'); setTimeout(() => el.classList.remove('cv-flash'), 1200);
  }
  async function patch(body) {
    if (!O) return null;
    try { const r = await api(`/api/canvases/${O.id}`, { method: 'PATCH', body }); upsertMeta(r.canvas); if (O && O.id === r.canvas.id) { O.meta = r.canvas; paintHead(); } renderSidebar(); return r.canvas; }
    catch (e) { toast(e.message); if (O) paintHead(); return null; }
  }

  // ------------------------------------------------------------------ panel wiring
  function wire(w) {
    $('.cv-back', w).onclick = () => close();
    $('.cv-top', w).onclick = (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a; if (!a || !O?.meta) return;
      if (a === 'close') close();
      if (a === 'link') copyLink();
      if (a === 'share') shareMenu(e.target.closest('[data-a]'));
      if (a === 'more') moreMenu(e.target.closest('[data-a]'));
      if (a === 'toc') tocMenu(e.target.closest('[data-a]'));
    };
    $('.cv-emoji', w).onclick = (e) => { if (O?.meta?.canRename) iconMenu(e.currentTarget, (k) => patch({ icon: k }), O.meta.icon); };
    $('.cv-meta', w).onclick = (e) => {
      if (!e.target.closest('[data-a="where"]')) return;
      e.preventDefault();
      const cv = O.meta;
      if (cv.channelId && channel(cv.channelId)) { close(); openChannel(cv.channelId); }
    };
    const t = $('.cv-title', w);
    t.onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); t.blur(); const f = first(); if (f && O.meta.canEdit) focusBlock(f.id, 'start'); }
      if (e.key === 'Escape') { t.textContent = O.meta.title; t.blur(); }
    };
    t.onblur = () => {
      const v = t.textContent.replace(/\s+/g, ' ').trim();
      if (!O?.meta) return;
      if (!v) { t.textContent = O.meta.title; return; }
      if (v !== O.meta.title) patch({ title: v.slice(0, 80) });
    };
    t.onpaste = (e) => { e.preventDefault(); document.execCommand('insertText', false, (e.clipboardData.getData('text/plain') || '').replace(/\s+/g, ' ')); };
    $('.cv-tail', w).onclick = () => {
      if (!O?.meta?.canEdit) return;
      const last = O.blocks.get(order().slice(-1)[0]);
      if (last && last.type === 'p' && !last.text) return focusBlock(last.id, 'end');
      insertAfter(last?.id || null, { type: 'p' });
    };
    const d = O.doc;
    d.addEventListener('input', onInput);
    d.addEventListener('keydown', onKey);
    d.addEventListener('paste', onPaste);
    d.addEventListener('focusin', onFocusIn);
    d.addEventListener('focusout', onFocusOut);
    d.addEventListener('click', onClick);
    d.addEventListener('pointerdown', onPointerDown);
    d.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files') && O?.meta?.canEdit) { e.preventDefault(); d.classList.add('drop'); } });
    d.addEventListener('dragleave', () => d.classList.remove('drop'));
    d.addEventListener('drop', (e) => {
      d.classList.remove('drop');
      const files = [...(e.dataTransfer?.files || [])].filter((f) => /^image\//.test(f.type));
      if (!files.length || !O?.meta?.canEdit) return;
      e.preventDefault();
      const target = e.target.closest?.('.cv-b')?.dataset.id || order().slice(-1)[0] || null;
      let after = target;
      for (const f of files.slice(0, 6)) { const id = newId(); insertAfter(after, { id, type: 'image', text: '', data: {} }, false); uploadInto(id, f); after = id; }
    });
    $('.cv-scroll', w).addEventListener('scroll', () => { if (O?.slash) closeSlash(); }, { passive: true });
  }
  function copyLink() {
    const url = linkOf(O.id);
    (navigator.clipboard?.writeText(url) || Promise.reject()).then(() => toast('Link copied')).catch(() => { prompt('Copy this link', url); });
  }
  function shareMenu(anchor) {
    const cv = O.meta;
    const target = cv.channelId || S.channel;
    const tc = target ? channel(target) : null;
    const m = popMenu(anchor, `
      <div class="mi" data-s="copy">${icon('link', 16)} Copy link</div>
      ${tc ? `<div class="mi" data-s="post">${icon('chat', 16)} Share in ${esc(tc.dm ? tc.name : '#' + tc.name)}</div>` : ''}
      <div class="mi" data-s="md">${xi('md', 16)} Copy as Markdown</div>
      <hr><div class="cv-mnote">${cv.channelId ? `Anyone who can see ${esc(whereOf(cv))} can open and edit this.` : 'Everyone in this workspace can open and edit this.'}</div>`, 'below');
    m.onclick = (e) => {
      const s = e.target.closest('[data-s]')?.dataset.s; if (!s) return;
      m.remove();
      if (s === 'copy') copyLink();
      if (s === 'md') navigator.clipboard?.writeText(toMarkdown()).then(() => toast('Copied as Markdown')).catch(() => toast('Couldn’t copy'));
      if (s === 'post' && tc) {
        if (send({ t: 'msg', channelId: target, body: `**${cv.title}** · canvas\n${linkOf(cv.id)}`, nonce: 'cv' + Date.now() })) toast(`Shared in ${tc.dm ? tc.name : '#' + tc.name}`);
      }
    };
  }
  function moreMenu(anchor) {
    const cv = O.meta;
    const m = popMenu(anchor, `
      ${cv.canRename ? `<div class="mi" data-m="rename">${icon('edit', 16)} Rename</div><div class="mi" data-m="emoji">${cvIcon(cv.icon, 16)} Change icon</div>` : ''}
      ${cv.canLock ? `<div class="mi" data-m="lock">${cv.locked ? xi('unlock', 16) + ' Unlock editing' : icon('lock', 16) + ' Lock (read-only)'}</div>` : ''}
      ${!cv.dm && cv.canRename ? `<div class="mi" data-m="move">${icon('hash', 16)} ${cv.channelId ? 'Move or unpin' : 'Add to a channel'}</div>` : ''}
      <div class="mi" data-m="md">${xi('md', 16)} Copy as Markdown</div>
      ${cv.channelId && channel(cv.channelId) ? `<div class="mi" data-m="go">${icon('chat', 16)} Go to ${esc(whereOf(cv))}</div>` : ''}
      ${cv.canDelete ? `<hr><div class="mi danger" data-m="del">${icon('trash', 16)} Delete canvas</div>` : ''}
      <hr><div class="cv-mnote">Created by ${esc(cv.creator ? cv.creator.name : 'someone')} · ${esc(new Date(cv.createdAt).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }))}</div>`, 'below');
    m.onclick = (e) => {
      const a = e.target.closest('[data-m]')?.dataset.m; if (!a) return;
      m.remove();
      if (a === 'rename') { const t = $('.cv-title', O.wrap); t.focus(); setCaret(t, 'end'); }
      if (a === 'emoji') iconMenu($('.cv-emoji', O.wrap), (k) => patch({ icon: k }), cv.icon);
      if (a === 'lock') patch({ locked: !cv.locked }).then((x) => x && toast(x.locked ? 'Locked. Only managers can edit now.' : 'Unlocked. Everyone can edit again.'));
      if (a === 'md') navigator.clipboard?.writeText(toMarkdown()).then(() => toast('Copied as Markdown')).catch(() => toast('Couldn’t copy'));
      if (a === 'go') { const ch = cv.channelId; close(); openChannel(ch); }
      if (a === 'move') moveSheet();
      if (a === 'del') confirmDelete();
    };
  }
  function moveSheet() {
    const cv = O.meta;
    sheet(`<div class="cv-sh-head"><h3>Where this canvas lives</h3><button class="icon-btn" data-close>${icon('x', 16)}</button></div>
      <p class="sub">Linking a private channel limits the canvas to its members. Pinned canvases open from the channel header.</p>
      <form id="cvMv"><div class="field"><label for="cvMvC">Channel</label><select class="input" id="cvMvC"><option value="">No channel · whole workspace</option>${S.channels.map((c) => `<option value="${c.id}" ${c.id === cv.channelId ? 'selected' : ''}>#${esc(c.name)}${c.private ? ' (private)' : ''}</option>`).join('')}</select></div>
      <label class="cv-pin"><input type="checkbox" id="cvMvP" ${cv.kind === 'channel' ? 'checked' : ''}> <span><b>Pin as the channel’s canvas</b><small>One per channel. It opens from the header button.</small></span></label>
      <div class="err" id="cvMvE"></div>
      <div class="row"><button type="button" class="btn btn-secondary" data-close>Cancel</button><button class="btn btn-primary">Save</button></div></form>`, (el) => {
      const sel = $('#cvMvC', el), pin = $('#cvMvP', el);
      const sync = () => { pin.disabled = !sel.value; if (!sel.value) pin.checked = false; };
      sel.onchange = sync; sync();
      $('#cvMv', el).onsubmit = async (e) => {
        e.preventDefault();
        try {
          const r = await api(`/api/canvases/${cv.id}`, { method: 'PATCH', body: { channelId: Number(sel.value) || null, pin: pin.checked } });
          upsertMeta(r.canvas); if (O && O.id === r.canvas.id) { O.meta = r.canvas; paintHead(); }
          closeScrim(); renderSidebar(); refreshCard(); toast('Canvas moved');
        } catch (x) { $('#cvMvE', el).textContent = x.message; }
      };
    });
  }
  function confirmDelete() {
    const cv = O.meta;
    sheet(`<h3>Delete “${esc(cv.title)}”?</h3><p class="sub">Every block and comment goes too, for everyone. This can’t be undone.</p>
      <div class="row"><button class="btn btn-secondary" data-close>Keep it</button><button class="btn cv-danger" id="cvDelGo">${icon('trash', 14)} Delete canvas</button></div>`, (el) => {
      $('#cvDelGo', el).onclick = async () => {
        try {
          await api(`/api/canvases/${cv.id}`, { method: 'DELETE' });
          closeScrim(); forget(cv.id); toast('Canvas deleted');
        } catch (e) { toast(e.message); }
      };
    });
  }
  function forget(id) {
    const cv = st.list.get(id);
    st.list.delete(id);
    if (cv?.channelId && st.byChannel.get(cv.channelId) === id) st.byChannel.set(cv.channelId, null);
    if (O && O.id === id) { O.dirty.clear(); close(); }
    renderSidebar(); refreshCard();
  }
  function tocMenu(anchor) {
    const hs = order().map((id) => O.blocks.get(id)).filter((b) => /^h[123]$/.test(b.type) && stripMd(b.text).trim());
    const m = popMenu(anchor, hs.length ? hs.map((b) => `<div class="mi cv-toc-${b.type}" data-goto="${esc(b.id)}">${esc(stripMd(b.text))}</div>`).join('') : '<div class="cv-mnote">Add headings to build a table of contents.</div>', 'below');
    m.classList.add('cv-tocmenu');
    m.onclick = (e) => { const g = e.target.closest('[data-goto]'); if (g) { m.remove(); goto(g.dataset.goto); } };
  }
  function toMarkdown() {
    let n = 0;
    return `# ${O.meta.title}\n\n` + order().map((id) => {
      const b = O.blocks.get(id);
      if (b.type !== 'ol') n = 0;
      switch (b.type) {
        case 'h1': return `# ${b.text}`;
        case 'h2': return `## ${b.text}`;
        case 'h3': return `### ${b.text}`;
        case 'ul': return `- ${b.text}`;
        case 'ol': return `${++n}. ${b.text}`;
        case 'todo': return `- [${b.data.checked ? 'x' : ' '}] ${b.text}${b.data.assignee ? ` (@${user(b.data.assignee).handle})` : ''}`;
        case 'quote': return b.text.split('\n').map((l) => `> ${l}`).join('\n');
        case 'callout': return `> **Note:** ${b.text}`;
        case 'code': return '```' + (b.data.lang || '') + '\n' + b.text + '\n```';
        case 'divider': return '---';
        case 'image': return b.data.url ? `![${b.text}](${location.origin}${b.data.url})` : '';
        case 'table': {
          const rows = b.data.rows || [];
          if (!rows.length) return '';
          const line = (r) => `| ${r.map((c) => c.replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ')} |`;
          return [line(rows[0]), `| ${rows[0].map(() => '---').join(' | ')} |`, ...rows.slice(1).map(line)].join('\n');
        }
        default: return b.text;
      }
    }).join('\n\n') + '\n';
  }

  // ------------------------------------------------------------------ document model
  const order = () => [...O.blocks.values()].sort((a, b) => a.pos - b.pos || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((b) => b.id);
  const first = () => O.blocks.get(order()[0]);
  function neighbor(id, dir) { const o = order(), i = o.indexOf(id); return i < 0 ? null : O.blocks.get(o[i + dir]) || null; }
  function localPos(afterId) {
    const o = order().map((id) => O.blocks.get(id));
    if (!o.length) return 1024;
    if (!afterId) return o[0].pos - 1024;
    const i = o.findIndex((b) => b.id === afterId);
    if (i < 0) return o[o.length - 1].pos + 1024;
    return o[i + 1] ? (o[i].pos + o[i + 1].pos) / 2 : o[i].pos + 1024;
  }
  const editableOf = (id) => O.els.get(id)?.querySelector('.cv-x, .cv-cell');

  function renderDoc() {
    O.doc.innerHTML = '';
    O.els.clear();
    for (const id of order()) { const el = blockEl(O.blocks.get(id)); O.els.set(id, el); O.doc.appendChild(el); }
    numberLists(); paintRemote(); paintComments(); renderToc();
  }
  function blockEl(b) {
    const ro = !O.meta?.canEdit;
    const el = document.createElement('div');
    el.className = `cv-b cv-t-${b.type}${b.type === 'todo' && b.data.checked ? ' done' : ''}`;
    el.dataset.id = b.id;
    const ce = ro ? 'false' : 'true';
    const ph = PH[b.type] || '';
    const x = (cls = '') => `<div class="cv-x ${cls}" contenteditable="${ce}" data-ph="${esc(ph)}" spellcheck="true">${rich(b.text)}</div>`;
    let body = '';
    switch (b.type) {
      case 'ul': body = `<span class="cv-mk">•</span>${x()}`; break;
      case 'ol': body = `<span class="cv-mk cv-num">1.</span>${x()}`; break;
      case 'todo': {
        const a = b.data.assignee ? user(b.data.assignee) : null;
        body = `<button class="cv-check ${b.data.checked ? 'on' : ''}" data-act="check" ${ro ? 'disabled' : ''} aria-label="${b.data.checked ? 'Mark not done' : 'Mark done'}">${icon('check', 13)}</button>${x()}
          <button class="cv-assign ${a ? 'has' : ''}" data-act="assign" ${ro ? 'disabled' : ''} title="${a ? `Assigned to ${esc(a.name)}` : 'Assign'}">${a ? `${avatar(a)}<span>${esc(a.name.split(' ')[0])}</span>` : icon('user', 14)}</button>`;
        break;
      }
      case 'callout': body = `<button class="cv-cemoji" data-act="cemoji" ${ro ? 'disabled' : ''} title="Change icon" aria-label="Change icon" style="--ic:${icColor(b.data.icon, 'bulb')}">${cvIcon(b.data.icon, 19, 'bulb')}</button>${x()}`; break;
      case 'code': body = `<div class="cv-codebox"><div class="cv-codehead"><input class="cv-lang" value="${esc(b.data.lang || '')}" placeholder="plain text" maxlength="20" spellcheck="false" ${ro ? 'disabled' : ''} aria-label="Language">
          <button data-act="copycode">${icon('copy', 13)} Copy</button></div>
          <pre class="cv-x cv-code" contenteditable="${ro ? 'false' : PT ? 'plaintext-only' : 'true'}" spellcheck="false" data-ph="// code">${hl(b.text, b.data.lang)}</pre></div>`; break;
      case 'divider': body = '<hr class="cv-hr">'; break;
      case 'image': body = b.data.url
        ? `<figure class="cv-fig cv-sz-${b.data.size || 'l'}"><img src="${esc(b.data.url)}" alt="${esc(stripMd(b.text))}" loading="lazy" data-act="zoom" ${b.data.w && b.data.h ? `width="${b.data.w}" height="${b.data.h}"` : ''}>
            <figcaption>${x('cv-cap')}</figcaption></figure>`
        : `<button class="cv-upload" data-act="upload" ${ro ? 'disabled' : ''}>${xi('image', 20)}<b>${b.data.uploading ? 'Uploading…' : 'Add an image'}</b><small>${b.data.uploading ? '' : 'Click to upload, or paste / drop one'}</small>${b.data.uploading ? '<i class="cv-prog"></i>' : ''}</button>`; break;
      case 'table': {
        const rows = b.data.rows || [['', '']];
        body = `<div class="cv-tblw"><table class="cv-tbl"><tbody>${rows.map((r, ri) => `<tr>${r.map((c, ci) => `<td><div class="cv-cell" contenteditable="${ro ? 'false' : PT ? 'plaintext-only' : 'true'}" data-r="${ri}" data-c="${ci}">${esc(c)}</div></td>`).join('')}</tr>`).join('')}</tbody></table></div>
          ${ro ? '' : `<div class="cv-tblctl"><button data-act="tr+">${icon('plus', 12)} Row</button><button data-act="tc+">${icon('plus', 12)} Column</button><button data-act="tr-">− Row</button><button data-act="tc-">− Column</button></div>`}`;
        break;
      }
      default: body = x();
    }
    el.innerHTML = `${ro ? '' : `<div class="cv-gut"><button class="cv-add" data-act="add" title="Add a block below" tabindex="-1">${icon('plus', 15)}</button><button class="cv-handle" data-act="handle" title="Drag to move · click for options" tabindex="-1">${xi('grip', 15)}</button></div>`}
      <div class="cv-body">${body}</div><button class="cv-cmt" data-act="cmt" title="Comment" tabindex="-1">${icon('chat', 14)}<span></span></button>`;
    return el;
  }
  function hl(code, lang) {
    if (!code) return '';
    try {
      if (window.hljs && code.length < 20000) {
        const l = lang && hljs.getLanguage(lang) ? lang : null;
        return (l ? hljs.highlight(code, { language: l }) : hljs.highlightAuto(code)).value + (code.endsWith('\n') ? '\n' : '');
      }
    } catch {}
    return esc(code) + (code.endsWith('\n') ? '\n' : '');
  }
  function numberLists() {
    let n = 0;
    for (const id of order()) {
      const b = O.blocks.get(id);
      if (b.type !== 'ol') { n = 0; continue; }
      n++;
      const mk = O.els.get(id)?.querySelector('.cv-num');
      if (mk) mk.textContent = `${n}.`;
    }
  }
  /** Bring DOM order in line with pos order, moving as little as possible (and never losing the caret). */
  function reflow() {
    const want = order();
    const active = document.activeElement, holder = active && O.doc.contains(active) ? active : null;
    const off = holder && holder.isContentEditable ? caretOff(holder) : -1;
    let moved = false;
    want.forEach((id, i) => {
      const el = O.els.get(id); if (!el) return;
      const at = O.doc.children[i];
      if (at !== el) { O.doc.insertBefore(el, at || null); moved = true; }
    });
    if (moved && holder && document.activeElement !== holder) { holder.focus(); if (off >= 0) setCaret(holder, off); }
    numberLists(); renderToc();
  }
  function replaceEl(id) {
    const b = O.blocks.get(id), old = O.els.get(id);
    const el = blockEl(b);
    if (old) old.replaceWith(el); else O.doc.appendChild(el);
    O.els.set(id, el);
    if (O.focusId === id) el.classList.add('focus');
    numberLists(); paintRemote(); paintComments(); renderToc();
    return el;
  }
  function focusBlock(id, where = 'end') {
    if (!id || !O) return;
    const el = O.els.get(id);
    if (!el) return;
    const x = el.querySelector('.cv-x, .cv-cell');
    if (!x) { el.scrollIntoView({ block: 'nearest' }); return; }
    x.focus({ preventScroll: true });
    try { setCaret(x, where === 'start' ? 0 : where === 'end' ? 'end' : where); } catch {}
    const r = x.getBoundingClientRect(), sc = $('.cv-scroll', O.wrap).getBoundingClientRect();
    if (r.top < sc.top + 60 || r.bottom > sc.bottom - 40) x.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  // ------------------------------------------------------------------ sync out
  function queue(id, delay = 250) {
    if (!O) return;
    O.dirty.add(id);
    clearTimeout(O.timers.get(id));
    O.timers.set(id, setTimeout(() => flush(id), delay));
    O.meta.updatedAt = now(); O.meta.updatedBy = S.me;
  }
  function flush(id) {
    if (!O) return;
    clearTimeout(O.timers.get(id)); O.timers.delete(id);
    if (!O.dirty.has(id)) return;
    O.dirty.delete(id);
    const b = O.blocks.get(id); if (!b) return;
    const data = { ...b.data }; delete data.uploading;
    if (sendOp({ k: 'upsert', block: { id: b.id, type: b.type, text: b.text, data } })) O.inflight.set(id, (O.inflight.get(id) || 0) + 1);
    paintMeta();
  }
  function flushAll() { if (O) for (const id of [...O.dirty]) flush(id); }
  function sendOp(op) {
    if (!O) return false;
    return send({ t: 'canvas.op', canvasId: O.id, op });
  }

  // ------------------------------------------------------------------ local structural edits
  function insertAfter(afterId, partial, focus = true, where = 'start') {
    const b = { id: partial.id || newId(), type: partial.type || 'p', text: partial.text || '', data: partial.data || defaultData(partial.type), pos: localPos(afterId), version: 0 };
    if (afterId) flush(afterId);
    O.blocks.set(b.id, b);
    const el = blockEl(b);
    O.els.set(b.id, el);
    const prevEl = afterId ? O.els.get(afterId) : null;
    if (prevEl) prevEl.after(el); else O.doc.prepend(el);
    reflow();
    const data = { ...b.data }; delete data.uploading;
    if (sendOp({ k: 'insert', after: afterId, block: { id: b.id, type: b.type, text: b.text, data } })) O.inflight.set(b.id, (O.inflight.get(b.id) || 0) + 1);
    if (focus) focusBlock(b.id, where);
    return b;
  }
  function defaultData(type) {
    if (type === 'todo') return { checked: false };
    if (type === 'callout') return { icon: 'bulb' };
    if (type === 'code') return { lang: '' };
    if (type === 'table') return { rows: [['', '', ''], ['', '', ''], ['', '', '']] };
    return {};
  }
  function removeBlock(id) {
    if (!O.blocks.has(id)) return;
    clearTimeout(O.timers.get(id)); O.dirty.delete(id);
    dropLocal(id);
    sendOp({ k: 'delete', blockId: id });
    if (!O.blocks.size) insertAfter(null, { type: 'p' });
  }
  function dropLocal(id) {
    O.blocks.delete(id);
    O.els.get(id)?.remove(); O.els.delete(id);
    numberLists(); renderToc();
  }
  function convert(id, type, { text, focus = true, where = 'end' } = {}) {
    const b = O.blocks.get(id); if (!b) return;
    const was = b.type;
    b.type = type;
    if (text !== undefined) b.text = text;
    const keep = type === 'todo' ? { checked: !!b.data.checked, assignee: b.data.assignee } : type === 'callout' ? { icon: cvKey(b.data.icon, 'bulb') } : type === 'image' ? b.data : type === 'table' ? (b.data.rows ? b.data : defaultData('table')) : type === 'code' ? { lang: b.data.lang || '' } : {};
    b.data = { ...defaultData(type), ...keep };
    if (type === 'divider' || type === 'table') b.text = '';
    if (was === 'table' && type !== 'table') b.text = (b.text || '');
    replaceEl(id);
    queue(id, 0);
    if (focus) focusBlock(id, where);
  }
  function move(id, afterId) {
    if (id === afterId) return;
    flushAll();
    const b = O.blocks.get(id); if (!b) return;
    O.blocks.delete(id);
    b.pos = localPos(afterId);
    O.blocks.set(id, b);
    reflow();
    sendOp({ k: 'move', blockId: id, after: afterId });
  }
  function duplicate(id) {
    const b = O.blocks.get(id); if (!b) return;
    flush(id);
    insertAfter(id, { type: b.type, text: b.text, data: JSON.parse(JSON.stringify(b.data)) }, true, 'end');
  }

  // ------------------------------------------------------------------ editor events
  const blockOf = (node) => node?.closest?.('.cv-b');
  function onFocusIn(e) {
    const bel = blockOf(e.target); if (!bel) return;
    const id = bel.dataset.id;
    clearTimeout(O.blurT);
    if (O.focusId && O.focusId !== id) O.els.get(O.focusId)?.classList.remove('focus');
    O.focusId = id;
    bel.classList.add('focus');
    if (e.target.classList.contains('cv-cell')) O.lastCell = { id, r: Number(e.target.dataset.r), c: Number(e.target.dataset.c) };
    if (O.sentFocus !== id) { O.sentFocus = id; send({ t: 'canvas.focus', canvasId: O.id, blockId: id }); }
  }
  function onFocusOut(e) {
    const bel = blockOf(e.target); if (!bel || !O) return;
    const id = bel.dataset.id;
    flush(id);
    const b = O.blocks.get(id);
    if (b?.type === 'code' && e.target.classList.contains('cv-code')) {
      const pre = e.target;
      setTimeout(() => { if (document.activeElement !== pre && O?.blocks.get(id)) pre.innerHTML = hl(O.blocks.get(id).text, O.blocks.get(id).data.lang); }, 0);
    }
    clearTimeout(O.blurT);
    O.blurT = setTimeout(() => {
      if (!O) return;
      const a = document.activeElement;
      if (a && O.doc.contains(a)) return;
      O.els.get(O.focusId)?.classList.remove('focus');
      O.focusId = null;
      if (O.sentFocus) { O.sentFocus = null; send({ t: 'canvas.focus', canvasId: O.id, blockId: null }); }
    }, 160);
  }

  function onInput(e) {
    if (!O?.meta?.canEdit) return;
    const t = e.target, bel = blockOf(t); if (!bel) return;
    if (t.classList.contains('cv-lang')) { const b = O.blocks.get(bel.dataset.id); b.data.lang = t.value.replace(/[^\w+#.-]/g, ''); queue(b.id, 600); return; }
    const id = bel.dataset.id, b = O.blocks.get(id); if (!b) return;
    if (t.classList.contains('cv-cell')) { readTable(id); queue(id); return; }
    if (b.type === 'code') { b.text = plain(t); queue(id); return; }
    if (!t.classList.contains('cv-x')) return;
    if (e.inputType === 'insertText' || e.inputType === 'insertCompositionText') {
      if (b.type === 'p' && shortcut(id, t)) return;
      inlineAuto(t, e.data);
    }
    b.text = ser(t);
    if (!b.text && t.innerHTML) t.innerHTML = '';
    queue(id);
    slashInput(id, t, e);
    if (/^h[123]$/.test(b.type)) { clearTimeout(O.tocT); O.tocT = setTimeout(renderToc, 400); }
  }
  /** Markdown block shortcuts typed at the start of a paragraph. */
  function shortcut(id, el) {
    const raw = el.textContent.replace(/​/g, '').replace(/ /g, ' ');
    const off = caretOff(el);
    const rules = [[/^### $/, 'h3'], [/^## $/, 'h2'], [/^# $/, 'h1'], [/^[-*+] $/, 'ul'], [/^1[.)] $/, 'ol'], [/^\[ ?\] $/, 'todo'], [/^\[x\] $/i, 'todo', { checked: true }], [/^> $/, 'quote'], [/^! $/, 'callout']];
    for (const [re, type, extra] of rules) {
      const pre = raw.slice(0, off);
      if (!re.test(pre)) continue;
      const md = ser(el);
      const rest = md.slice(pre.length);
      const b = O.blocks.get(id);
      b.data = { ...defaultData(type), ...(extra || {}) };
      convert(id, type, { text: rest, where: 'start' });
      closeSlash();
      return true;
    }
    if (raw === '```' && off === 3) { convert(id, 'code', { text: '', where: 'start' }); closeSlash(); return true; }
    if (raw === '---' && off === 3) {
      convert(id, 'divider', { focus: false });
      const nx = neighbor(id, 1);
      if (nx && nx.type === 'p' && !nx.text) focusBlock(nx.id, 'start'); else insertAfter(id, { type: 'p' });
      return true;
    }
    return false;
  }
  /** **bold**, *italic*, `code`, ~~strike~~ turn into formatting as you type the closing marker. */
  function inlineAuto(el, ch) {
    if (!ch || !/[*`~_]/.test(ch)) return false;
    const s = getSelection(); if (!s.isCollapsed) return false;
    const node = s.anchorNode;
    if (!node || node.nodeType !== 3 || !el.contains(node)) return false;
    if (node.parentElement !== el && node.parentElement.closest('code, a')) return false;
    const before = node.nodeValue.slice(0, s.anchorOffset);
    const rules = [[/\*\*([^*\s](?:[^*]*?[^*\s])?)\*\*$/, 'b'], [/~~([^~\s](?:[^~]*?[^~\s])?)~~$/, 's'], [/`([^`]+)`$/, 'code'],
      [/(?<![*\w])\*([^*\s](?:[^*]*?[^*\s])?)\*$/, 'i'], [/(?<![_\w])_([^_\s](?:[^_]*?[^_\s])?)_$/, 'i']];
    for (const [re, tag] of rules) {
      const m = before.match(re); if (!m) continue;
      const start = before.length - m[0].length;
      const r = document.createRange(); r.setStart(node, start); r.setEnd(node, s.anchorOffset); r.deleteContents();
      const f = document.createElement(tag); f.textContent = m[1];
      r.insertNode(f);
      const z = document.createTextNode('​');
      f.after(z);
      const c = document.createRange(); c.setStart(z, 1); c.collapse(true); s.removeAllRanges(); s.addRange(c);
      return true;
    }
    return false;
  }

  function onKey(e) {
    if (!O?.meta?.canEdit) return;
    const t = e.target, bel = blockOf(t); if (!bel) return;
    const id = bel.dataset.id, b = O.blocks.get(id); if (!b) return;
    const mod = e.metaKey || e.ctrlKey;
    if (O.slash && slashKey(e)) return;
    if (t.classList.contains('cv-lang')) { if (e.key === 'Enter') { e.preventDefault(); focusBlock(id, 'end'); } return; }
    if (t.classList.contains('cv-cell')) return cellKey(e, id, t);
    if (!t.classList.contains('cv-x')) return;

    if (mod && !e.shiftKey && !e.altKey) {
      const k = e.key.toLowerCase();
      if (b.type === 'code' && k !== 'enter') return;
      if (k === 'b') { e.preventDefault(); document.execCommand('bold'); return; }
      if (k === 'i') { e.preventDefault(); document.execCommand('italic'); return; }
      if (k === 'e') { e.preventDefault(); wrapCode(); return; }
      if (k === 'k') { e.preventDefault(); linkPrompt(t); return; }
      if (k === 'd') { e.preventDefault(); duplicate(id); return; }
    }
    if (mod && e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      const o = order(), i = o.indexOf(id);
      if (e.key === 'ArrowUp' && i > 0) move(id, o[i - 2] || null);
      if (e.key === 'ArrowDown' && i < o.length - 1) move(id, o[i + 1]);
      focusBlock(id, caretOff(t));
      return;
    }

    if (b.type === 'code') {
      if (e.key === 'Tab') { e.preventDefault(); document.execCommand('insertText', false, '  '); return; }
      if (e.key === 'Enter' && (mod || e.shiftKey)) { e.preventDefault(); flush(id); const nx = neighbor(id, 1); if (nx && nx.type === 'p' && !nx.text) focusBlock(nx.id, 'start'); else insertAfter(id, { type: 'p' }); return; }
      if (e.key === 'Enter') { e.preventDefault(); document.execCommand('insertText', false, '\n'); return; }
      if (e.key === 'Backspace' && !b.text && caretOff(t) === 0) { e.preventDefault(); convert(id, 'p', { text: '' }); return; }
      if (e.key === 'ArrowDown' && onEdgeLine(t, false) && !neighbor(id, 1)) { e.preventDefault(); insertAfter(id, { type: 'p' }); return; }
    } else if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault(); document.execCommand('insertLineBreak'); return;
    } else if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      if (b.type === 'image') { insertAfter(id, { type: 'p' }); return; }
      const empty = !ser(t).trim();
      if (empty && ['ul', 'ol', 'todo', 'quote', 'callout', 'h1', 'h2', 'h3'].includes(b.type)) { convert(id, 'p', { text: '' }); return; }
      const [a, rest] = splitAtCaret(t);
      const cont = ['ul', 'ol', 'todo'].includes(b.type) ? b.type : 'p';
      if (!a && rest) {
        // caret at the start: open a fresh line above, keep typing here
        const prev = neighbor(id, -1);
        insertAfter(prev ? prev.id : null, { type: cont === b.type ? cont : 'p' }, false);
        focusBlock(id, 'start');
        return;
      }
      b.text = a; t.innerHTML = rich(a); queue(id, 0);
      insertAfter(id, { type: cont, text: rest, data: cont === 'todo' ? { checked: false } : undefined }, true, 'start');
      return;
    }

    if (e.key === 'Backspace' && getSelection().isCollapsed && caretOff(t) === 0) {
      if (b.type === 'image') return;
      if (b.type !== 'p') { e.preventDefault(); convert(id, 'p', { where: 'start' }); return; }
      const prev = neighbor(id, -1);
      if (!prev) { if (!b.text && neighbor(id, 1)) { e.preventDefault(); const nx = neighbor(id, 1); removeBlock(id); focusBlock(nx.id, 'start'); } return; }
      e.preventDefault();
      if (!TEXTY.has(prev.type) && prev.type !== 'code') {
        if (!b.text) { removeBlock(id); focusBlock(prev.id, 'end'); } else removeBlock(prev.id);
        return;
      }
      const pel = editableOf(prev.id);
      const at = pel ? textLen(pel) : 0;
      flush(prev.id);
      prev.text = prev.type === 'code' ? prev.text + stripMd(b.text) : prev.text + b.text;
      removeBlock(id);
      replaceEl(prev.id); queue(prev.id, 0);
      focusBlock(prev.id, at);
      return;
    }
    if (e.key === 'Delete' && getSelection().isCollapsed && caretOff(t) >= textLen(t)) {
      const nx = neighbor(id, 1); if (!nx) return;
      e.preventDefault();
      if (!TEXTY.has(nx.type)) { removeBlock(nx.id); return; }
      const at = caretOff(t);
      b.text = ser(t) + nx.text;
      removeBlock(nx.id);
      replaceEl(id); queue(id, 0); focusBlock(id, at);
      return;
    }
    if ((e.key === 'ArrowUp' || e.key === 'ArrowLeft') && !e.shiftKey && getSelection().isCollapsed) {
      if (e.key === 'ArrowUp' ? onEdgeLine(t, true) : caretOff(t) === 0) {
        let p = neighbor(id, -1); while (p && !editableOf(p.id)) p = neighbor(p.id, -1);
        if (p) { e.preventDefault(); focusBlock(p.id, 'end'); }
      }
    }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowRight') && !e.shiftKey && getSelection().isCollapsed) {
      if (e.key === 'ArrowDown' ? onEdgeLine(t, false) : caretOff(t) >= textLen(t)) {
        let n = neighbor(id, 1); while (n && !editableOf(n.id)) n = neighbor(n.id, 1);
        if (n) { e.preventDefault(); focusBlock(n.id, 'start'); }
      }
    }
    if (e.key === 'Tab' && ['ul', 'ol', 'todo', 'p'].includes(b.type)) {
      e.preventDefault();
      let n = e.shiftKey ? neighbor(id, -1) : neighbor(id, 1);
      while (n && !editableOf(n.id)) n = e.shiftKey ? neighbor(n.id, -1) : neighbor(n.id, 1);
      if (n) focusBlock(n.id, 'end');
    }
  }
  function wrapCode() {
    const s = getSelection(); if (!s.rangeCount) return;
    const r = s.getRangeAt(0);
    const txt = r.toString();
    const c = document.createElement('code'); c.textContent = txt || 'code';
    r.deleteContents(); r.insertNode(c);
    const z = document.createTextNode('​'); c.after(z);
    const n = document.createRange(); n.setStart(z, 1); n.collapse(true); s.removeAllRanges(); s.addRange(n);
    c.closest('.cv-x')?.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'formatCode' }));
  }
  function linkPrompt(el) {
    const s = getSelection(); if (!s.rangeCount) return;
    const saved = s.getRangeAt(0).cloneRange();
    const m = popMenu(el, `<form class="cv-linkf"><input class="input" placeholder="Paste a link" value="https://" spellcheck="false"><button class="btn btn-primary">Link</button></form>`, 'below');
    const rr = saved.getBoundingClientRect();
    if (rr.width || rr.height) { m.style.left = Math.max(8, Math.min(rr.left, innerWidth - m.offsetWidth - 8)) + 'px'; m.style.top = rr.bottom + 8 + 'px'; }
    const inp = $('input', m); inp.focus(); inp.select();
    $('form', m).onsubmit = (e) => {
      e.preventDefault();
      let url = inp.value.trim();
      m.remove();
      if (!url || url === 'https://') return;
      if (!/^(https?:\/\/|\/)/i.test(url)) url = 'https://' + url;
      el.focus();
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(saved);
      if (saved.collapsed) document.execCommand('insertHTML', false, `<a href="${esc(url)}">${esc(url)}</a>&#8203;`);
      else document.execCommand('createLink', false, url);
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'formatLink' }));
    };
  }

  // ---- paste: plain text, multi-line markdown becomes blocks, images upload
  function onPaste(e) {
    if (!O?.meta?.canEdit) return;
    const t = e.target.closest?.('.cv-x, .cv-cell'), bel = blockOf(e.target); if (!t || !bel) return;
    const id = bel.dataset.id, b = O.blocks.get(id);
    const files = [...(e.clipboardData?.files || [])].filter((f) => /^image\//.test(f.type));
    if (files.length && !t.classList.contains('cv-cell') && b.type !== 'code') {
      e.preventDefault();
      let after = id;
      const replaceSelf = b.type === 'p' && !b.text;
      for (const f of files.slice(0, 6)) {
        const nid = newId();
        insertAfter(after, { id: nid, type: 'image', text: '', data: {} }, false);
        uploadInto(nid, f); after = nid;
      }
      if (replaceSelf) removeBlock(id);
      return;
    }
    e.preventDefault();
    const text = (e.clipboardData?.getData('text/plain') || '').replace(/\r\n?/g, '\n');
    if (!text) return;
    if (t.classList.contains('cv-cell') || b.type === 'code' || !text.includes('\n')) { document.execCommand('insertText', false, text); return; }
    const parsed = parseMd(text);
    if (!parsed.length) return;
    const [a, rest] = splitAtCaret(t);
    let after = id;
    if (TEXTY.has(parsed[0].type) && (parsed[0].type === b.type || parsed[0].type === 'p')) {
      b.text = a + parsed.shift().text;
    } else b.text = a;
    replaceEl(id); queue(id, 0);
    if (b.type === 'p' && !b.text && parsed.length) { const p0 = parsed.shift(); b.type = p0.type; b.text = p0.text; b.data = p0.data; replaceEl(id); queue(id, 0); }
    let last = id;
    for (const p of parsed.slice(0, 300)) { last = insertAfter(after, p, false).id; after = last; }
    if (rest) { const lb = O.blocks.get(last); if (TEXTY.has(lb.type)) { lb.text += rest; replaceEl(last); queue(last, 0); } else last = insertAfter(last, { type: 'p', text: rest }, false).id; }
    focusBlock(last, 'end');
  }
  function parseMd(text) {
    const out = [];
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const fence = l.match(/^```([\w+#.-]*)\s*$/);
      if (fence) {
        const code = []; i++;
        while (i < lines.length && !/^```\s*$/.test(lines[i])) code.push(lines[i++]);
        out.push({ type: 'code', text: code.join('\n'), data: { lang: fence[1] || '' } });
        continue;
      }
      if (!l.trim()) continue;
      let m;
      if ((m = l.match(/^(#{1,3})\s+(.*)$/))) out.push({ type: 'h' + m[1].length, text: m[2] });
      else if ((m = l.match(/^\s*[-*+]\s+\[([ xX])\]\s*(.*)$/))) out.push({ type: 'todo', text: m[2], data: { checked: m[1] !== ' ' } });
      else if ((m = l.match(/^\s*[-*+]\s+(.*)$/))) out.push({ type: 'ul', text: m[1] });
      else if ((m = l.match(/^\s*\d+[.)]\s+(.*)$/))) out.push({ type: 'ol', text: m[1] });
      else if ((m = l.match(/^>\s?(.*)$/))) out.push({ type: 'quote', text: m[1] });
      else if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l)) out.push({ type: 'divider', text: '' });
      else out.push({ type: 'p', text: l });
    }
    return out.map((b) => ({ ...b, data: b.data || defaultData(b.type) }));
  }

  // ---- slash menu
  function slashInput(id, el, e) {
    const off = caretOff(el);
    if (O.slash) {
      if (O.slash.id !== id) return closeSlash();
      const txt = el.textContent.replace(/​/g, '');
      if (off <= O.slash.at || txt[O.slash.at] !== '/') return closeSlash();
      const qy = txt.slice(O.slash.at + 1, off);
      if (/\s/.test(qy) || qy.length > 20) return closeSlash();
      O.slash.q = qy; O.slash.i = 0; drawSlash();
      return;
    }
    if (e.data !== '/') return;
    const txt = el.textContent.replace(/​/g, '');
    const at = off - 1;
    if (at < 0 || txt[at] !== '/' || (at > 0 && !/\s/.test(txt[at - 1]))) return;
    O.slash = { id, at, q: '', i: 0 };
    drawSlash();
  }
  function slashItems() {
    const qy = (O.slash?.q || '').toLowerCase();
    return KINDS.filter((k) => !qy || k.label.toLowerCase().includes(qy) || k.kw.includes(qy));
  }
  function drawSlash() {
    const items = slashItems();
    let m = $('.cv-slash');
    if (!items.length) { m?.remove(); if (O.slash && O.slash.q.length > 3) closeSlash(); return; }
    if (!m) { m = document.createElement('div'); m.className = 'cv-slash'; document.body.appendChild(m); m.addEventListener('mousedown', (e) => e.preventDefault()); }
    O.slash.i = Math.min(O.slash.i, items.length - 1);
    m.innerHTML = `<div class="cv-slash-h">${O.slash.q ? `Blocks matching “${esc(O.slash.q)}”` : 'Basic blocks'}</div>` + items.map((k, i) => `<div class="cv-si ${i === O.slash.i ? 'on' : ''}" data-k="${k.k}">
      <span class="cv-sg">${k.svg ? cvIcon(k.svg, 16) : esc(k.g)}</span><span class="cv-stxt"><b>${esc(k.label)}</b><small>${esc(k.hint)}</small></span></div>`).join('');
    $$('.cv-si', m).forEach((el, i) => { el.onmousemove = () => { if (O.slash.i !== i) { O.slash.i = i; drawSlash(); } }; el.onclick = () => pickSlash(el.dataset.k); });
    const r = caretRect() || O.els.get(O.slash.id)?.getBoundingClientRect();
    if (r) {
      const W = innerWidth, H = innerHeight, mw = m.offsetWidth, mh = m.offsetHeight;
      let top = r.bottom + 8; if (top + mh > H - 10) top = Math.max(10, r.top - mh - 8);
      m.style.left = Math.max(8, Math.min(r.left - 6, W - mw - 8)) + 'px'; m.style.top = top + 'px';
    }
    $('.cv-si.on', m)?.scrollIntoView({ block: 'nearest' });
  }
  function closeSlash() { if (O) O.slash = null; $('.cv-slash')?.remove(); }
  function slashKey(e) {
    const items = slashItems();
    if (e.key === 'ArrowDown') { e.preventDefault(); O.slash.i = (O.slash.i + 1) % Math.max(1, items.length); drawSlash(); return true; }
    if (e.key === 'ArrowUp') { e.preventDefault(); O.slash.i = (O.slash.i - 1 + items.length) % Math.max(1, items.length); drawSlash(); return true; }
    if ((e.key === 'Enter' || e.key === 'Tab') && items.length) { e.preventDefault(); pickSlash(items[O.slash.i].k); return true; }
    if (e.key === 'Escape') { e.preventDefault(); closeSlash(); return true; }
    return false;
  }
  function pickSlash(type) {
    const sl = O.slash; if (!sl) return;
    closeSlash();
    const el = editableOf(sl.id), b = O.blocks.get(sl.id);
    if (!el || !b) return;
    // remove the "/query" text
    const end = sl.at + 1 + sl.q.length;
    const r = document.createRange();
    const [n1, o1] = pointAt(el, sl.at), [n2, o2] = pointAt(el, end);
    r.setStart(n1, o1); r.setEnd(n2, o2); r.deleteContents();
    b.text = ser(el);
    if (!b.text) el.innerHTML = '';
    if (!b.text.trim() && b.type === 'p') {
      if (type === 'image') { convert(sl.id, 'image', { text: '', focus: false }); pickImage(sl.id); return; }
      if (type === 'divider') { convert(sl.id, 'divider', { focus: false }); const nx = neighbor(sl.id, 1); if (nx && nx.type === 'p' && !nx.text) focusBlock(nx.id, 'start'); else insertAfter(sl.id, { type: 'p' }); return; }
      convert(sl.id, type, { text: '', where: 'start' });
      return;
    }
    queue(sl.id, 0);
    const nb = insertAfter(sl.id, { type }, type !== 'image' && type !== 'divider');
    if (type === 'image') pickImage(nb.id);
    if (type === 'divider') insertAfter(nb.id, { type: 'p' });
  }

  // ---- clicks: checkboxes, assignees, callout emoji, uploads, tables, comments, block menu
  function onClick(e) {
    const a = e.target.closest('[data-act]');
    const link = e.target.closest('.cv-x a[href]');
    if (link && (e.metaKey || e.ctrlKey || !O.meta.canEdit || document.activeElement !== link.closest('.cv-x'))) { e.preventDefault(); window.open(link.href, '_blank', 'noopener'); return; }
    if (!a) return;
    const bel = blockOf(a); if (!bel) return;
    const id = bel.dataset.id, b = O.blocks.get(id); if (!b) return;
    const act = a.dataset.act;
    if (act === 'zoom') { if (typeof openLightbox === 'function') openLightbox(b.data.url); return; }
    if (act === 'copycode') { navigator.clipboard?.writeText(b.text).then(() => toast('Code copied')); return; }
    if (act === 'cmt') { commentsMenu(a, id); return; }
    if (!O.meta.canEdit) return;
    if (act === 'check') { b.data.checked = !b.data.checked; a.classList.toggle('on', b.data.checked); bel.classList.toggle('done', b.data.checked); queue(id, 0); return; }
    if (act === 'assign') { assignMenu(a, id); return; }
    if (act === 'cemoji') { iconMenu(a, (k) => { b.data.icon = k; a.innerHTML = cvIcon(k, 19); a.style.setProperty('--ic', icColor(k)); queue(id, 0); }, b.data.icon); return; }
    if (act === 'upload') { pickImage(id); return; }
    if (act === 'add') { const nb = insertAfter(id, { type: 'p' }); const el = editableOf(nb.id); if (el) { document.execCommand('insertText', false, '/'); } return; }
    if (act === 'handle') { if (!O.dragMoved) blockMenu(a, id); return; }
    if (/^t[rc][+-]$/.test(act)) { tableEdit(id, act); return; }
  }
  function assignMenu(anchor, id) {
    const b = O.blocks.get(id);
    const c = O.meta.channelId ? channel(O.meta.channelId) : null;
    const people = (c?.dm ? c.members : [...S.members.values()]).slice().sort((x, y) => (y.id === S.me.id) - (x.id === S.me.id) || x.name.localeCompare(y.name));
    const m = popMenu(anchor, `<input class="input cv-pq" placeholder="Assign to…" autocomplete="off"><div class="cv-people"></div>
      ${b.data.assignee ? `<hr><div class="mi" data-u="0">${icon('x', 16)} Unassign</div>` : ''}`, 'below');
    m.classList.add('cv-assignmenu');
    const draw = () => {
      const t = $('.cv-pq', m).value.toLowerCase().trim();
      $('.cv-people', m).innerHTML = people.filter((u) => !t || u.name.toLowerCase().includes(t) || u.handle.includes(t)).slice(0, 30)
        .map((u) => `<div class="mi" data-u="${u.id}">${avatar(u)} ${esc(u.name)}${u.id === S.me.id ? ' <small>(you)</small>' : ''}</div>`).join('') || '<div class="cv-mnote">No one matches.</div>';
    };
    $('.cv-pq', m).oninput = draw; draw(); $('.cv-pq', m).focus();
    m.onclick = (e) => {
      const u = e.target.closest('[data-u]'); if (!u) return;
      m.remove();
      const uid = Number(u.dataset.u);
      if (uid) b.data.assignee = uid; else delete b.data.assignee;
      replaceEl(id); queue(id, 0);
      if (uid && uid !== S.me.id) toast(`Assigned to ${user(uid).name.split(' ')[0]}`);
    };
  }
  function blockMenu(anchor, id) {
    const b = O.blocks.get(id);
    const turn = KINDS.filter((k) => !['image', 'divider', 'table'].includes(k.k) && k.k !== b.type && TEXTY.has(b.type) || (b.type === 'code' && k.k === 'p'));
    const m = popMenu(anchor, `
      ${turn.length ? `<div class="cv-mlabel">Turn into</div><div class="cv-turn">${turn.map((k) => `<button data-turn="${k.k}" title="${esc(k.label)}"><span>${k.svg ? cvIcon(k.svg, 13) : esc(k.g)}</span>${esc(k.label)}</button>`).join('')}</div><hr>` : ''}
      <div class="mi" data-b="cmt">${icon('chat', 16)} Comment</div>
      <div class="mi" data-b="dup">${xi('dup', 16)} Duplicate</div>
      <div class="mi" data-b="up">${xi('up', 16)} Move up</div>
      <div class="mi" data-b="down">${xi('down', 16)} Move down</div>
      ${b.type === 'image' && b.data.url ? `<div class="mi" data-b="size">${icon('maximize', 16)} Size: ${{ s: 'Small', m: 'Medium', l: 'Large' }[b.data.size || 'l']}</div><div class="mi" data-b="replace">${xi('swap', 16)} Replace image</div><div class="mi" data-b="unimg">${icon('x', 16)} Remove image</div>` : ''}
      <hr><div class="mi danger" data-b="del">${icon('trash', 16)} Delete</div>`, 'right');
    m.classList.add('cv-bmenu');
    m.onclick = (e) => {
      const tb = e.target.closest('[data-turn]');
      if (tb) { m.remove(); const txt = b.type === 'code' ? b.text : undefined; convert(id, tb.dataset.turn, { text: txt }); return; }
      const a = e.target.closest('[data-b]')?.dataset.b; if (!a) return;
      m.remove();
      const o = order(), i = o.indexOf(id);
      if (a === 'dup') duplicate(id);
      if (a === 'del') { const nx = neighbor(id, 1) || neighbor(id, -1); removeBlock(id); if (nx) focusBlock(nx.id, 'end'); }
      if (a === 'up' && i > 0) move(id, o[i - 2] || null);
      if (a === 'down' && i < o.length - 1) move(id, o[i + 1]);
      if (a === 'cmt') commentsMenu(O.els.get(id).querySelector('.cv-cmt'), id);
      if (a === 'size') { b.data.size = { l: 'm', m: 's', s: 'l' }[b.data.size || 'l']; replaceEl(id); queue(id, 0); }
      if (a === 'replace') pickImage(id);
      if (a === 'unimg') { b.data = {}; replaceEl(id); queue(id, 0); }
    };
  }

  // ---- drag to reorder (pointer events: mouse + touch)
  function onPointerDown(e) {
    const h = e.target.closest('.cv-handle'); if (!h || !O.meta.canEdit || e.button > 0) return;
    const bel = blockOf(h), id = bel.dataset.id;
    const sx = e.clientX, sy = e.clientY;
    let ghost = null, line = null, target;
    O.dragMoved = false;
    h.setPointerCapture?.(e.pointerId);
    const scroller = $('.cv-scroll', O.wrap);
    let raf = null, lastY = sy;
    const autoscroll = () => {
      const r = scroller.getBoundingClientRect();
      if (lastY < r.top + 50) scroller.scrollTop -= 12; else if (lastY > r.bottom - 50) scroller.scrollTop += 12;
      raf = requestAnimationFrame(autoscroll);
    };
    const moveH = (ev) => {
      lastY = ev.clientY;
      if (!O.dragMoved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
      if (!O.dragMoved) {
        O.dragMoved = true;
        flushAll();
        bel.classList.add('cv-dragging');
        ghost = document.createElement('div'); ghost.className = 'cv-ghost';
        ghost.textContent = stripMd(O.blocks.get(id)?.text || '') || KIND[O.blocks.get(id)?.type]?.label || 'Block';
        document.body.appendChild(ghost);
        line = document.createElement('div'); line.className = 'cv-dropline'; O.doc.appendChild(line);
        raf = requestAnimationFrame(autoscroll);
      }
      ev.preventDefault();
      ghost.style.transform = `translate(${ev.clientX + 12}px, ${ev.clientY - 14}px)`;
      const els = order().map((x) => O.els.get(x)).filter(Boolean);
      target = undefined;
      for (const el of els) { const r = el.getBoundingClientRect(); if (ev.clientY < r.top + r.height / 2) { target = el; break; } }
      const dr = O.doc.getBoundingClientRect();
      const y = target ? target.getBoundingClientRect().top - dr.top - 2 : (els.length ? els[els.length - 1].getBoundingClientRect().bottom - dr.top + 1 : 0);
      line.style.top = y + 'px';
    };
    const up = () => {
      h.removeEventListener('pointermove', moveH); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up);
      cancelAnimationFrame(raf);
      ghost?.remove(); line?.remove(); bel.classList.remove('cv-dragging');
      if (O?.dragMoved) {
        const o = order();
        const ti = target ? o.indexOf(target.dataset.id) : o.length;
        const afterId = ti > 0 ? o[ti - 1] : null;
        if (afterId !== id && o[ti] !== id) move(id, afterId);
        setTimeout(() => { if (O) O.dragMoved = false; }, 0);
      }
    };
    h.addEventListener('pointermove', moveH);
    h.addEventListener('pointerup', up);
    h.addEventListener('pointercancel', up);
  }

  // ---- images
  function pickImage(id) {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = () => { if (inp.files[0]) uploadInto(id, inp.files[0]); };
    inp.click();
  }
  async function uploadInto(id, file) {
    if (!O) return;
    const cid = O.id;
    const b = O.blocks.get(id); if (!b) return;
    if (file.size > 25 * 1024 * 1024) { toast('Images can be up to 25 MB'); return; }
    if (b.type !== 'image') { b.type = 'image'; b.text = ''; }
    b.data = { ...b.data, uploading: true }; replaceEl(id);
    let w = 0, h = 0;
    try { const bm = await createImageBitmap(file); w = bm.width; h = bm.height; bm.close?.(); } catch {}
    try {
      const up = await uploadBlob(file, file.name || 'image.png', {
        w, h, onProgress: (p) => { const bar = O?.els.get(id)?.querySelector('.cv-prog'); if (bar) bar.style.setProperty('--p', `${Math.round(p * 100)}%`); },
      });
      if (!O || O.id !== cid || !O.blocks.get(id)) return;
      const nb = O.blocks.get(id);
      nb.data = { uploadId: up.id, url: up.url, w: up.w || w, h: up.h || h, size: nb.data.size };
      replaceEl(id); queue(id, 0);
    } catch (x) {
      toast(x.message || 'Upload failed');
      if (O?.blocks.get(id)) { delete O.blocks.get(id).data.uploading; replaceEl(id); }
    }
  }

  // ---- tables
  function readTable(id) {
    const b = O.blocks.get(id), el = O.els.get(id);
    const rows = [...el.querySelectorAll('tr')].map((tr) => [...tr.querySelectorAll('.cv-cell')].map((c) => plain(c)));
    b.data.rows = rows;
  }
  function tableEdit(id, act) {
    const b = O.blocks.get(id); readTable(id);
    const rows = b.data.rows, cols = rows[0]?.length || 1;
    const lc = O.lastCell?.id === id ? O.lastCell : { r: rows.length - 1, c: cols - 1 };
    if (act === 'tr+') { if (rows.length >= 40) return toast('Tables can have up to 40 rows'); rows.splice(lc.r + 1, 0, Array(cols).fill('')); lc.r++; }
    if (act === 'tc+') { if (cols >= 12) return toast('Tables can have up to 12 columns'); rows.forEach((r) => r.splice(lc.c + 1, 0, '')); lc.c++; }
    if (act === 'tr-') { if (rows.length <= 1) return removeBlock(id); rows.splice(lc.r, 1); lc.r = Math.min(lc.r, rows.length - 1); }
    if (act === 'tc-') { if (cols <= 1) return removeBlock(id); rows.forEach((r) => r.splice(lc.c, 1)); lc.c = Math.min(lc.c, cols - 2); }
    replaceEl(id); queue(id, 0);
    focusCell(id, lc.r, lc.c);
  }
  function focusCell(id, r, c, where = 'end') {
    const cell = O.els.get(id)?.querySelector(`.cv-cell[data-r="${r}"][data-c="${c}"]`);
    if (cell) { cell.focus(); setCaret(cell, where); }
    return !!cell;
  }
  function cellKey(e, id, cell) {
    const r = Number(cell.dataset.r), c = Number(cell.dataset.c);
    const b = O.blocks.get(id); const rows = b.data.rows || [], cols = rows[0]?.length || 1;
    if (e.key === 'Tab') {
      e.preventDefault();
      let nr = r, nc = c + (e.shiftKey ? -1 : 1);
      if (nc >= cols) { nc = 0; nr++; } if (nc < 0) { nc = cols - 1; nr--; }
      if (nr >= rows.length) { readTable(id); b.data.rows.push(Array(cols).fill('')); replaceEl(id); queue(id, 0); }
      if (nr >= 0) focusCell(id, nr, nc);
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (r + 1 >= rows.length) { readTable(id); if (b.data.rows.length < 40) { b.data.rows.push(Array(cols).fill('')); replaceEl(id); queue(id, 0); } }
      focusCell(id, Math.min(r + 1, b.data.rows.length - 1), c);
      return;
    }
    if (e.key === 'ArrowUp' && onEdgeLine(cell, true)) { e.preventDefault(); if (!focusCell(id, r - 1, c)) { const p = neighbor(id, -1); if (p) focusBlock(p.id, 'end'); } return; }
    if (e.key === 'ArrowDown' && onEdgeLine(cell, false)) { e.preventDefault(); if (!focusCell(id, r + 1, c)) { const n = neighbor(id, 1); if (n) focusBlock(n.id, 'start'); else insertAfter(id, { type: 'p' }); } }
  }

  // ---- comments
  function paintComments() {
    if (!O) return;
    for (const [id, el] of O.els) {
      const n = (O.comments.get(id) || []).length;
      const btn = el.querySelector('.cv-cmt'); if (!btn) continue;
      btn.classList.toggle('has', n > 0);
      btn.querySelector('span').textContent = n ? String(n) : '';
    }
  }
  function commentsMenu(anchor, blockId) {
    const m = popMenu(anchor, '<div class="cv-cbox"></div>', 'below');
    m.classList.add('cv-cmenu');
    m.dataset.block = blockId;
    drawComments(m);
  }
  function drawComments(m) {
    const id = m.dataset.block, list = O.comments.get(id) || [];
    const b = O.blocks.get(id);
    $('.cv-cbox', m).innerHTML = `<div class="cv-chead">${icon('chat', 13)} Comments${b && stripMd(b.text) ? ` on “${esc(stripMd(b.text).slice(0, 40))}${stripMd(b.text).length > 40 ? '…' : ''}”` : ''}</div>
      <div class="cv-clist">${list.map((c) => `<div class="cv-c">${avatar(c.user)}<div class="cv-cb"><div><b>${esc(c.user.name)}</b> <small>${esc(ago(c.at))}</small>
        ${c.user.id === S.me.id || O.meta.canDelete ? `<button class="cv-cdel" data-del="${c.id}" title="Delete">${icon('x', 12)}</button>` : ''}</div><p>${rich(c.body)}</p></div></div>`).join('') || '<div class="cv-mnote">No comments yet. Start the thread.</div>'}</div>
      <form class="cv-cform"><textarea class="input" rows="1" placeholder="Add a comment" maxlength="2000"></textarea><button class="btn btn-primary" title="Send">${icon('send', 14)}</button></form>`;
    const ta = $('textarea', m);
    ta.focus();
    ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('form', m).requestSubmit(); } };
    ta.oninput = () => { ta.style.height = 'auto'; ta.style.height = Math.min(120, ta.scrollHeight) + 'px'; };
    $('form', m).onsubmit = async (e) => {
      e.preventDefault();
      const body = ta.value.trim(); if (!body) return;
      ta.value = '';
      try { await api(`/api/canvases/${O.id}/comments`, { method: 'POST', body: { blockId: id, body } }); } catch (x) { toast(x.message); ta.value = body; }
    };
    $$('[data-del]', m).forEach((bt) => bt.onclick = async () => { try { await api(`/api/canvases/${O.id}/comments/${bt.dataset.del}`, { method: 'DELETE' }); } catch (x) { toast(x.message); } });
    const cl = $('.cv-clist', m); cl.scrollTop = cl.scrollHeight;
  }

  // ------------------------------------------------------------------ sync in
  /** Apply a block from the server. Never clobbers the block being typed in (it has pending local changes that win). */
  function applyRemote(nb, own) {
    const cur = O.blocks.get(nb.id);
    if (!cur) {
      O.blocks.set(nb.id, nb);
      const el = blockEl(nb); O.els.set(nb.id, el); O.doc.appendChild(el);
      reflow(); paintRemote(); paintComments();
      return;
    }
    const posChanged = cur.pos !== nb.pos;
    cur.pos = nb.pos;
    if (own) { cur.version = Math.max(cur.version || 0, nb.version); if (posChanged) reflow(); return; }
    if (nb.version <= (cur.version || 0) && !posChanged) return;
    cur.version = Math.max(cur.version || 0, nb.version);
    if (O.dirty.has(nb.id) || (O.inflight.get(nb.id) || 0) > 0) { if (posChanged) reflow(); return; }
    const sameShape = cur.type === nb.type;
    const editing = document.activeElement && O.els.get(nb.id)?.contains(document.activeElement) ? document.activeElement : null;
    cur.type = nb.type; cur.text = nb.text; cur.data = nb.data;
    if (editing && sameShape && editing.classList.contains('cv-x') && TEXTY.has(nb.type)) {
      // re-render text in place, keep caret
      const off = caretOff(editing);
      editing.innerHTML = rich(nb.text);
      setCaret(editing, Math.min(off, textLen(editing)));
      const el = O.els.get(nb.id);
      if (nb.type === 'todo') { el.classList.toggle('done', !!nb.data.checked); el.querySelector('.cv-check')?.classList.toggle('on', !!nb.data.checked); }
    } else if (editing && editing.classList.contains('cv-cell') && sameShape) {
      const r = editing.dataset.r, c = editing.dataset.c, off = caretOff(editing);
      replaceEl(nb.id);
      const cell = O.els.get(nb.id).querySelector(`.cv-cell[data-r="${r}"][data-c="${c}"]`);
      if (cell) { cell.focus(); setCaret(cell, Math.min(off, textLen(cell))); }
    } else if (editing && editing.classList.contains('cv-code') && sameShape) {
      const off = caretOff(editing);
      editing.textContent = nb.text;
      setCaret(editing, Math.min(off, nb.text.length));
    } else {
      replaceEl(nb.id);
      if (editing) focusBlock(nb.id, 'end');
    }
    if (posChanged) reflow();
    if (/^h[123]$/.test(nb.type)) renderToc();
  }
  function onEvent(m) {
    switch (m.t) {
      case 'canvas.meta': {
        upsertMeta(m.canvas);
        if (O && O.id === m.canvas.id) {
          const lockFlip = O.meta && O.meta.canEdit !== m.canvas.canEdit;
          O.meta = m.canvas;
          if (lockFlip) { flushAll(); renderDoc(); }
          paintHead();
        }
        renderSidebar(); refreshCard();
        return;
      }
      case 'canvas.unpinned': {
        if (st.byChannel.get(m.channelId) === m.canvasId) st.byChannel.set(m.channelId, null);
        refreshCard();
        return;
      }
      case 'canvas.deleted': {
        const wasOpen = O && O.id === m.canvasId;
        forget(m.canvasId);
        if (wasOpen) toast('This canvas was deleted');
        return;
      }
    }
    if (!O || m.canvasId !== O.id) return;
    if (O.loading) { O.buffer.push(m); return; }
    switch (m.t) {
      case 'canvas.presence': O.viewers = m.viewers || []; paintFaces(); break;
      case 'canvas.block': {
        const own = m.cid && m.cid === S.cid;
        if (own) { const n = (O.inflight.get(m.block.id) || 1) - 1; if (n > 0) O.inflight.set(m.block.id, n); else O.inflight.delete(m.block.id); }
        applyRemote(m.block, own);
        if (m.at && m.by && (!O.meta.updatedAt || m.at >= O.meta.updatedAt - 2000)) { O.meta.updatedAt = m.at; O.meta.updatedBy = m.by === S.me.id ? S.me : (O.viewers.find((v) => v.user.id === m.by)?.user || user(m.by)); paintMeta(); }
        break;
      }
      case 'canvas.blockDeleted': {
        if (!O.blocks.has(m.blockId)) break;
        const wasFocus = O.focusId === m.blockId && document.activeElement && O.els.get(m.blockId)?.contains(document.activeElement);
        const nx = wasFocus ? (neighbor(m.blockId, -1) || neighbor(m.blockId, 1)) : null;
        clearTimeout(O.timers.get(m.blockId)); O.dirty.delete(m.blockId); O.inflight.delete(m.blockId);
        dropLocal(m.blockId);
        O.comments.delete(m.blockId);
        if (nx) focusBlock(nx.id, 'end');
        break;
      }
      case 'canvas.positions': {
        if (m.cid && m.cid === S.cid && Object.keys(m.pos).length === 1) { const [k, v] = Object.entries(m.pos)[0]; const b = O.blocks.get(k); if (b) b.pos = v; reflow(); break; }
        for (const [k, v] of Object.entries(m.pos || {})) { const b = O.blocks.get(k); if (b) b.pos = v; }
        reflow();
        break;
      }
      case 'canvas.comment': {
        if (m.comment) { const c = m.comment; if (!O.comments.has(c.blockId)) O.comments.set(c.blockId, []); const l = O.comments.get(c.blockId); if (!l.some((x) => x.id === c.id)) l.push(c); }
        if (m.deleted) for (const l of O.comments.values()) { const i = l.findIndex((x) => x.id === m.deleted); if (i >= 0) l.splice(i, 1); }
        paintComments();
        const menu = document.querySelector('.menu.cv-cmenu');
        if (menu && (menu.dataset.block === m.comment?.blockId || menu.dataset.block === m.blockId)) {
          const ta = $('textarea', menu), draft = ta?.value || '';
          drawComments(menu);
          if (draft) $('textarea', menu).value = draft;
        }
        break;
      }
      case 'canvas.error': {
        if (m.gone) { toast('You don’t have access to that canvas'); forget(O.id); break; }
        clearTimeout(O.errT);
        O.errT = setTimeout(() => toast(m.error || 'Couldn’t save that change'), 50);
        if (/locked/i.test(m.error || '')) rejoin();
        break;
      }
    }
  }

  return { init, onEvent, openForChannel, open, cardHTML, wireCard, _state: () => ({ st, O }) };
})();
