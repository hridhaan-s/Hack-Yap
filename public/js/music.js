/* Hack Premium (/music): a full-screen, OLED-black music app on top of Frequency.
   Plays through your personal frequency (u:<you>), so history, autoplay radio, lyrics, queue and
   "friends can tune in" all keep working exactly like in Hack Yap. */
(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get: (k, d) => { try { const v = localStorage.getItem('hp.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set: (k, v) => { try { localStorage.setItem('hp.' + k, JSON.stringify(v)); } catch {} },
  };
  const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const fmt = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const clean = (t) => String(t || '').replace(/\s*[([](official|lyric|lyrics|audio|video|visualizer|hd|4k|music video)[^)\]]*[)\]]/gi, '').trim();

  // ------------------------------------------------------------------ icons (stroke SVG, no emoji)
  const P = {
    home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    lib: '<path d="M4 4v16M9 4v16M14 4l6 16"/>',
    play: '<path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z" fill="currentColor" stroke="none"/>',
    pause: '<rect x="6" y="4" width="4" height="16" rx="1.2" fill="currentColor" stroke="none"/><rect x="14" y="4" width="4" height="16" rx="1.2" fill="currentColor" stroke="none"/>',
    next: '<path d="M5 5v14l10-7z" fill="currentColor" stroke="none"/><path d="M19 5v14"/>',
    prev: '<path d="M19 5v14L9 12z" fill="currentColor" stroke="none"/><path d="M5 5v14"/>',
    shuffle: '<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>',
    repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
    repeat1: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/><path d="M11 10h1v4"/>',
    heart: '<path d="M12 20s-7.5-4.6-9.3-9.2C1.4 7.5 3.6 4 7.1 4c2 0 3.6 1.1 4.9 2.8C13.3 5.1 14.9 4 16.9 4c3.5 0 5.7 3.5 4.4 6.8C19.5 15.4 12 20 12 20z"/>',
    heartF: '<path d="M12 20s-7.5-4.6-9.3-9.2C1.4 7.5 3.6 4 7.1 4c2 0 3.6 1.1 4.9 2.8C13.3 5.1 14.9 4 16.9 4c3.5 0 5.7 3.5 4.4 6.8C19.5 15.4 12 20 12 20z" fill="currentColor"/>',
    queue: '<path d="M3 6h13M3 12h13M3 18h8"/><path d="M17 15v6l5-3z" fill="currentColor" stroke="none"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
    vol: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>',
    vol0: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="m17 9 5 6M22 9l-5 6"/>',
    expand: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    back: '<path d="m15 18-6-6 6-6"/>',
    fwd: '<path d="m9 18 6-6-6-6"/>',
    more: '<circle cx="5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    radio: '<circle cx="12" cy="12" r="2"/><path d="M16.2 7.8a6 6 0 0 1 0 8.4M7.8 16.2a6 6 0 0 1 0-8.4M19 5a10 10 0 0 1 0 14M5 19A10 10 0 0 1 5 5"/>',
    sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
    next2: '<path d="M4 6h10M4 12h10M4 18h6M18 9v10M14 15l4 4 4-4"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
    trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    exit: '<path d="M10 17l-5-5 5-5M5 12h12M14 4h5a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-5"/>',
    sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 3v4M17 5h4M5 17v4M3 19h4"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    import: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
    note: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    fire: '<path d="M12 22c4 0 7-3 7-7 0-4-3-6-4-9-1 2-2 3-4 3 0-3-1-5-3-7 0 4-5 7-5 13 0 4 4 7 9 7z"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20a7 7 0 0 1 14 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 13.5a7 7 0 0 1 4 6.5"/>',
  };
  const icon = (n, s) => `<svg viewBox="0 0 24 24" ${s ? `width="${s}" height="${s}"` : ''} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${P[n] || ''}</svg>`;

  // ------------------------------------------------------------------ state
  const S = {
    me: null, teams: [], home: null, liked: new Set(), playlists: [],
    st: null, offset: 0, key: 'me', cid: null,
    view: { name: 'home' }, hist: [], fwd: [],
    panel: store.get('panel', null), np: false,
    vol: store.get('vol', 80), muted: false, repeat1: false,
    fx: store.get('fx', { bass: 0, reverb: 0, eightD: false }),
    lyrics: null, lyricsFor: null, recs: null, recSeed: null, previews: null,
    people: new Map(), channels: new Map(), onair: new Map(), sleepAt: 0, sleepEnd: false,
    topOrder: null,
  };
  const serverNow = () => Date.now() + S.offset;

  async function api(path, opts = {}) {
    const r = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) { const e = new Error('signed out'); e.status = 401; throw e; }
    if (!r.ok) throw new Error(j.error || 'Something went wrong.');
    return j;
  }
  let toastT;
  function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), 2200); }

  // ------------------------------------------------------------------ socket + frequency control
  let ws, wsOk = false, retry = 0;
  function connect() {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    ws.onopen = () => { wsOk = true; retry = 0; };
    ws.onmessage = (e) => { try { onEvent(JSON.parse(e.data)); } catch (err) { console.error(err); } };
    ws.onclose = () => { wsOk = false; setTimeout(connect, Math.min(8000, 600 * 2 ** retry++)); };
  }
  function send(o) { if (!wsOk) { toast('Reconnecting…'); return false; } ws.send(JSON.stringify(o)); return true; }
  function onEvent(m) {
    if (m.t === 'hello') { S.cid = m.cid; S.offset = m.serverNow - Date.now(); send({ t: 'fm.tune', key: S.key, quiet: true }); send({ t: 'fm.onair.list' }); return; }
    if (m.t === 'fm.state') {
      if (m.state.key !== keyFull()) return;
      S.offset = m.state.serverNow - Date.now();
      const prevId = S.st?.current?.id;
      S.st = m.state;
      sync(prevId !== S.st.current?.id);
      if (prevId !== S.st.current?.id) { S.lyrics = null; S.lyricsFor = null; if (S.panel === 'lyrics' || S.np) loadLyrics(); }
      renderBar(); renderPanel(); renderNp(); markPlaying();
      return;
    }
    if (m.t === 'fm.onair') { S.onair.set(m.room.key, m.room); if (S.view.name === 'home') renderFriends(); return; }
    if (m.t === 'fm.onair.all') { S.onair = new Map(m.rooms.map((r) => [r.key, r])); if (S.view.name === 'home') renderFriends(); return; }
    if (m.t === 'fm.gone' && m.key !== 'me' && m.key === S.key) { toast('That frequency ended'); tune('me'); }
    if (m.t === 'toast') toast(m.text);
  }
  const keyFull = () => (S.key === 'me' ? `u:${S.me?.id}` : S.key);
  const mine = () => S.key === 'me';
  function tune(key) { S.key = key; S.st = null; send({ t: 'fm.tune', key }); renderBar(); }
  function ctl(action, extra = {}) { unlock(); send({ t: 'fm.ctl', key: S.key, action, ...extra }); }
  function playList(list, i = 0, { shuffled = false } = {}) {
    list = list.filter(Boolean);
    if (!list.length) return;
    unlock();
    let first = list[i], rest = [...list.slice(i + 1), ...list.slice(0, i)];
    if (shuffled) { const all = shuffle(list); first = all[0]; rest = all.slice(1); }
    send({ t: 'fm.play', key: S.key, track: slim(first), queue: rest.slice(0, 199).map(slim) });
  }
  const slim = (t) => ({ id: t.id, src: t.src, url: t.url, title: t.title, artist: t.artist, duration: t.duration, art: t.art });
  function enqueue(list, next) { unlock(); send({ t: 'fm.enqueue', key: S.key, tracks: list.map(slim), next: !!next }); toast(next ? 'Playing next' : `Added ${list.length > 1 ? list.length + ' songs' : ''} to queue`.replace('  ', ' ')); }

  // ------------------------------------------------------------------ audio engine
  let audio, ctx, nodes, needTap = false;
  function unlock() {
    if (!audio) {
      audio = new Audio(); audio.preload = 'auto'; audio.volume = S.muted ? 0 : S.vol / 100;
      audio.addEventListener('loadedmetadata', () => sync(true));
      audio.addEventListener('ended', () => {
        if (!S.st?.current) return;
        if (S.sleepEnd) { S.sleepEnd = false; ctl('pause'); toast('Sleep timer: goodnight'); return; }
        if (S.repeat1) { ctl('seek', { pos: 0 }); return; }
        ctl('ended', { id: S.st.current.id });
      });
      audio.addEventListener('error', () => {
        if (!audio.dataset.id || audio.dataset.err === audio.dataset.id) return;
        audio.dataset.err = audio.dataset.id; toast('Couldn’t play that one, skipping'); setTimeout(() => ctl('next'), 800);
      });
      audio.addEventListener('playing', () => { needTap = false; renderBar(); });
    }
    if (!ctx) {
      try {
        ctx = new AudioContext();
        const src = ctx.createMediaElementSource(audio);
        const bass = ctx.createBiquadFilter(); bass.type = 'lowshelf'; bass.frequency.value = 110;
        const pan = ctx.createStereoPanner(), dry = ctx.createGain(), wet = ctx.createGain(), master = ctx.createGain();
        const verb = ctx.createConvolver(); verb.buffer = impulse(3.2, 2.6);
        src.connect(bass); bass.connect(pan); pan.connect(dry); pan.connect(verb); verb.connect(wet); dry.connect(master); wet.connect(master); master.connect(ctx.destination);
        const lfo = ctx.createOscillator(); lfo.frequency.value = 0.13; const depth = ctx.createGain(); depth.gain.value = 0;
        lfo.connect(depth); depth.connect(pan.pan); lfo.start();
        nodes = { bass, wet, dry, depth }; applyFx();
      } catch (e) { console.warn('audio graph', e); }
    }
    ctx?.resume?.();
    if (needTap) { needTap = false; sync(true); }
  }
  function impulse(sec, decay) {
    const len = ctx.sampleRate * sec, b = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay); }
    return b;
  }
  function applyFx() {
    store.set('fx', S.fx);
    if (!nodes) return;
    const t = ctx.currentTime, f = S.fx;
    nodes.bass.gain.setTargetAtTime(f.bass, t, 0.05);
    nodes.wet.gain.setTargetAtTime((f.reverb / 100) * 0.9, t, 0.05);
    nodes.dry.gain.setTargetAtTime(1 - (f.reverb / 100) * 0.35, t, 0.05);
    nodes.depth.gain.setTargetAtTime(f.eightD ? 0.9 : 0, t, 0.1);
  }
  const expected = () => { const s = S.st; if (!s) return 0; return s.paused ? s.pausedPos : ((serverNow() - s.startedAt) / 1000) * s.rate; };
  const position = () => (audio && audio.readyState >= 1 && !audio.paused ? audio.currentTime : expected());
  const duration = () => (audio && isFinite(audio.duration) && audio.duration) || S.st?.current?.duration || 0;
  function sync(force) {
    const s = S.st;
    if (!audio) { if (s?.current && !s.paused) { needTap = true; } return; }
    if (!s || !s.current) { if (!audio.paused) audio.pause(); return; }
    if (audio.dataset.id !== s.current.id) {
      audio.dataset.id = s.current.id; audio.src = `/api/fm/stream/${encodeURIComponent(s.current.id)}`; audio.load();
      mediaSession();
    }
    audio.preservesPitch = false; audio.webkitPreservesPitch = false;
    if (audio.playbackRate !== s.rate) audio.playbackRate = s.rate;
    if (audio.readyState >= 1) {
      const want = expected(), dur = audio.duration || s.current.duration || Infinity;
      if ((force || Math.abs(audio.currentTime - want) > 1.5) && want < dur - 0.5) { try { audio.currentTime = want; } catch {} }
    }
    if (s.paused) { if (!audio.paused) audio.pause(); }
    else if (audio.paused && audio.readyState >= 1) audio.play().catch(() => { needTap = true; renderBar(); });
  }
  function mediaSession() {
    const c = S.st?.current; if (!c || !('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({ title: c.title, artist: c.artist, album: 'Hack Premium', artwork: c.art ? [{ src: c.art, sizes: '512x512' }] : [] });
    for (const [k, fn] of [['play', () => ctl('play')], ['pause', () => ctl('pause')], ['nexttrack', () => ctl('next')], ['previoustrack', () => ctl('prev')]]) { try { navigator.mediaSession.setActionHandler(k, fn); } catch {} }
  }
  function setVol(v) { S.vol = Math.round(v); S.muted = false; store.set('vol', S.vol); if (audio) audio.volume = S.vol / 100; renderVol(); }
  function togglePlay() {
    const waking = !audio || needTap;
    unlock();
    if (waking && S.st?.current && !S.st.paused) { sync(true); return; }
    if (!S.st?.current) { const h = S.home; const list = h?.top?.length ? h.top : h?.favorites?.length ? h.favorites : h?.recent || []; if (list.length) playList(list, 0, { shuffled: true }); else go({ name: 'search' }); return; }
    ctl(S.st.paused ? 'play' : 'pause');
  }

  // ------------------------------------------------------------------ likes / playlists
  async function like(t) {
    try {
      const r = await api('/api/fm/like', { method: 'POST', body: { track: slim(t) } });
      if (r.liked) { S.liked.add(t.id); S.home?.favorites.unshift(t); } else { S.liked.delete(t.id); if (S.home) S.home.favorites = S.home.favorites.filter((x) => x.id !== t.id); }
      toast(r.liked ? 'Added to Liked Songs' : 'Removed from Liked Songs');
      $$(`[data-like="${CSS.escape(t.id)}"]`).forEach((b) => { b.classList.toggle('on', r.liked); b.innerHTML = icon(r.liked ? 'heartF' : 'heart'); });
      renderSide();
      if (S.view.name === 'liked') render();
    } catch (e) { toast(e.message); }
  }
  async function refreshLib() { try { const l = await api('/api/fm/library'); S.playlists = l.playlists; renderSide(); } catch {} }
  async function addToPlaylist(pid, tracks) {
    try { await api(`/api/fm/playlists/${pid}/tracks`, { method: 'POST', body: { tracks: tracks.map(slim) } }); toast('Added to playlist'); refreshLib(); } catch (e) { toast(e.message); }
  }
  function modal(html, onOpen) {
    const bg = document.createElement('div'); bg.className = 'modal-bg'; bg.innerHTML = `<div class="modal">${html}</div>`;
    bg.addEventListener('mousedown', (e) => { if (e.target === bg) bg.remove(); });
    document.body.appendChild(bg); onOpen?.(bg, () => bg.remove());
    return bg;
  }
  function newPlaylist(withTracks) {
    modal(`<h3>New playlist</h3><p>Give it a name. You can add songs from anywhere with the ··· menu.</p>
      <form><input id="plName" maxlength="60" placeholder="Late night coding" autofocus><div class="row2"><button type="button" class="btn ghost" data-x>Cancel</button><button class="btn">Create</button></div></form>`, (bg, close) => {
      $('[data-x]', bg).onclick = close; setTimeout(() => $('#plName', bg).focus(), 30);
      $('form', bg).onsubmit = async (e) => {
        e.preventDefault();
        try { const r = await api('/api/fm/playlists', { method: 'POST', body: { name: $('#plName', bg).value } }); close(); if (withTracks) await addToPlaylist(r.id, withTracks); await refreshLib(); go({ name: 'playlist', id: r.id }); }
        catch (err) { toast(err.message); }
      };
    });
  }
  function importPlaylist() {
    modal(`<h3>Import a playlist</h3><p>Paste a YouTube, YouTube Music or SoundCloud playlist link. It stays in sync whenever you hit refresh.</p>
      <form><input id="plUrl" placeholder="https://music.youtube.com/playlist?list=…" autofocus><div class="row2"><button type="button" class="btn ghost" data-x>Cancel</button><button class="btn">Import</button></div></form>`, (bg, close) => {
      $('[data-x]', bg).onclick = close; setTimeout(() => $('#plUrl', bg).focus(), 30);
      $('form', bg).onsubmit = async (e) => {
        e.preventDefault(); const b = $('button.btn:not(.ghost)', bg); b.textContent = 'Importing…'; b.disabled = true;
        try { const r = await api('/api/fm/playlists/import', { method: 'POST', body: { url: $('#plUrl', bg).value } }); close(); await refreshLib(); toast('Imported'); if (r.id) go({ name: 'playlist', id: r.id }); }
        catch (err) { toast(err.message); b.textContent = 'Import'; b.disabled = false; }
      };
    });
  }

  // ------------------------------------------------------------------ menus
  let popEl;
  function closePop() { popEl?.remove(); popEl = null; }
  function pop(anchor, html, cls = '') {
    closePop();
    const el = document.createElement('div'); el.className = `pop ${cls}`; el.innerHTML = html; document.body.appendChild(el);
    const r = anchor.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
    let x = Math.min(window.innerWidth - w - 10, Math.max(10, r.right - w)), y = r.bottom + 6;
    if (y + h > window.innerHeight - 10) y = Math.max(10, r.top - h - 6);
    el.style.left = x + 'px'; el.style.top = y + 'px';
    popEl = el; return el;
  }
  function trackMenu(anchor, t, ctx2 = {}) {
    const pls = S.playlists.filter((p) => !p.source_url);
    const el = pop(anchor, `
      <button data-a="next">${icon('next2')}Play next</button>
      <button data-a="queue">${icon('queue')}Add to queue</button>
      <button data-a="radio">${icon('radio')}Start song radio</button>
      <hr><button data-a="like">${icon(S.liked.has(t.id) ? 'heartF' : 'heart')}${S.liked.has(t.id) ? 'Remove from Liked Songs' : 'Save to Liked Songs'}</button>
      <h5>Add to playlist</h5><button data-a="newpl">${icon('plus')}New playlist</button>
      ${pls.slice(0, 8).map((p) => `<button data-pl="${p.id}">${icon('list')}${esc(p.name)}</button>`).join('')}
      ${ctx2.playlist ? `<hr><button data-a="rm">${icon('trash')}Remove from this playlist</button>` : ''}
      ${t.artist ? `<hr><button data-a="artist">${icon('user')}Go to ${esc(t.artist)}</button>` : ''}
      <button data-a="open">${icon('link')}Open on ${t.src === 'soundcloud' ? 'SoundCloud' : 'YouTube'}</button>`);
    el.onclick = async (e) => {
      const b = e.target.closest('button'); if (!b) return; closePop();
      if (b.dataset.pl) return addToPlaylist(b.dataset.pl, [t]);
      switch (b.dataset.a) {
        case 'next': return enqueue([t], true);
        case 'queue': return enqueue([t]);
        case 'radio': return go({ name: 'mix', seed: t, title: `${clean(t.title)} Radio`, sub: `Songs like ${clean(t.title)} by ${t.artist}` });
        case 'like': return like(t);
        case 'newpl': return newPlaylist([t]);
        case 'artist': return go({ name: 'artist', artist: t.artist, seed: t });
        case 'open': return window.open(t.url, '_blank', 'noopener');
        case 'rm': try { await api(`/api/fm/playlists/${ctx2.playlist}/tracks?track=${encodeURIComponent(t.id)}`, { method: 'DELETE' }); toast('Removed'); refreshLib(); render(); } catch (err) { toast(err.message); } return;
      }
    };
  }

  // ------------------------------------------------------------------ covers
  function cover(x, cls = '') {
    if (x === 'liked') return `<div class="cov liked ${cls}">${icon('heartF')}</div>`;
    if (Array.isArray(x)) {
      const arts = [...new Set(x.map((t) => t?.art).filter(Boolean))];
      if (arts.length >= 4) return `<div class="cov grid4 ${cls}">${arts.slice(0, 4).map((a) => `<img src="${esc(a)}" alt="" loading="lazy">`).join('')}</div>`;
      x = arts[0] || '';
    }
    if (x && typeof x === 'object') x = x.art;
    return x ? `<div class="cov ${cls}"><img src="${esc(x)}" alt="" loading="lazy" onerror="this.remove()"></div>` : `<div class="cov gen ${cls}" style="background:linear-gradient(135deg,#1d1d20,#2c2c30)">${icon('note')}</div>`;
  }
  const MIX_TINTS = ['#f2c46b', '#64d2ff', '#ff6482', '#30d158', '#bf5af2', '#ff9f0a'];

  // ------------------------------------------------------------------ navigation
  function go(v, { replace = false } = {}) {
    if (!replace) { S.hist.push(S.view); S.fwd = []; }
    S.view = v; closePop(); render(); $('#main').scrollTop = 0;
  }
  function back() { if (!S.hist.length) return; S.fwd.push(S.view); S.view = S.hist.pop(); render(); }
  function forward() { if (!S.fwd.length) return; S.hist.push(S.view); S.view = S.fwd.pop(); render(); }

  // ------------------------------------------------------------------ sidebar
  function renderSide() {
    const v = S.view.name;
    const h = S.home || {};
    const items = [
      { k: 'liked', name: 'Liked Songs', sub: `Playlist · ${S.liked.size} songs`, cov: cover('liked') },
      ...(h.onRepeat?.length ? [{ k: 'repeat', name: 'On Repeat', sub: 'Your week, on a loop', cov: cover(h.onRepeat) }] : []),
      ...S.playlists.map((p) => ({ k: 'pl' + p.id, id: p.id, name: p.name, sub: `${p.source_url ? 'Synced' : 'Playlist'} · ${p.count} songs`, cov: cover(p.art) })),
    ];
    $('#side').innerHTML = `
      <div class="box">
        <div class="brand"><img src="/assets/logo-mark.svg" alt=""><b>Hack<span>Premium</span></b></div>
        <nav class="nav">
          <button data-go="home" class="${v === 'home' ? 'on' : ''}">${icon('home')}Home</button>
          <button data-go="search" class="${v === 'search' ? 'on' : ''}">${icon('search')}Search</button>
          <button data-go="library" class="${v === 'library' ? 'on' : ''}">${icon('lib')}Library</button>
        </nav>
      </div>
      <div class="box lib">
        <div class="lib-head"><span>Your library</span><span style="display:flex;gap:2px"><button class="ib" data-act="import" title="Import a playlist">${icon('import')}</button><button class="ib" data-act="newpl" title="New playlist">${icon('plus')}</button></span></div>
        <div class="lib-list">${items.map((it) => `<button class="li ${(v === 'playlist' && S.view.id === it.id) || v === it.k ? 'on' : ''}" data-lib="${it.k}" ${it.id ? `data-id="${it.id}"` : ''}>${it.cov}<div><b>${esc(it.name)}</b><small>${esc(it.sub)}</small></div></button>`).join('')}</div>
        <div class="side-foot"><a href="/app">${icon('exit')}Back to Hack Yap</a></div>
      </div>`;
  }

  // ------------------------------------------------------------------ views
  function topBar(title = '', extra = '') {
    return `<div class="top" id="top"><button class="ib" data-act="back" title="Back" ${S.hist.length ? '' : 'style="opacity:.35"'}>${icon('back')}</button><button class="ib" data-act="fwd" title="Forward" ${S.fwd.length ? '' : 'style="opacity:.35"'}>${icon('fwd')}</button>
      ${extra || `<span class="ttl">${esc(title)}</span>`}<span class="sp"></span>
      <a class="me-chip" href="/app" title="Back to Hack Yap"><img src="${esc(S.me?.avatar || '')}" alt="">${esc((S.me?.name || '').split(' ')[0])}</a></div>`;
  }
  function render() {
    renderSide();
    const v = S.view, m = $('#main');
    if (v.name === 'home') m.innerHTML = homeView();
    else if (v.name === 'search') { m.innerHTML = searchView(); const i = $('#q'); i.value = v.q || ''; if (!v.q) i.focus(); if (v.q && !v.results) runSearch(v.q); }
    else if (v.name === 'library') m.innerHTML = libraryView();
    else m.innerHTML = collectionShell();
    wireMain();
    if (v.name === 'home') { renderFriends(); renderRecs(); renderPreviews(); }
    if (['liked', 'repeat', 'top', 'recent', 'jump', 'playlist', 'mix', 'artist'].includes(v.name)) loadCollection();
    markPlaying();
  }
  function wireMain() {
    const m = $('#main'), top = $('#top');
    m.onscroll = () => top?.classList.toggle('solid', m.scrollTop > 40);
  }

  // ---------- home
  function greet() { const h = new Date().getHours(); return h < 5 ? 'Still up' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : h < 22 ? 'Good evening' : 'Late night'; }
  function homeView() {
    const h = S.home || {}, first = (S.me?.name || '').split(' ')[0];
    const fresh = !h.recent?.length && !h.favorites?.length;
    const mixes = (h.artists || []).filter((a) => a.seed).slice(0, 6);
    const quick = [
      { k: 'liked', name: 'Liked Songs', cov: cover('liked'), list: h.favorites },
      ...(h.onRepeat?.length ? [{ k: 'repeat', name: 'On Repeat', cov: cover(h.onRepeat), list: h.onRepeat }] : []),
      ...(h.top?.length ? [{ k: 'top', name: 'Your Top Songs', cov: cover(h.top), list: h.top }] : []),
      ...mixes.slice(0, 2).map((a, i) => ({ k: 'mix', i, name: `${a.name} Mix`, cov: cover(a.art) })),
      ...S.playlists.slice(0, 3).map((p) => ({ k: 'pl', id: p.id, name: p.name, cov: cover(p.art) })),
      ...(h.recent?.length ? [{ k: 'recent', name: 'Recently Played', cov: cover(h.recent), list: h.recent }] : []),
    ].slice(0, 8);
    const top = S.topOrder || h.top || [];
    const stats = h.stats?.plays ? `<b>${h.stats.plays}</b> plays and <b>${h.stats.tracks}</b> songs this month` : 'Your music, your crew, one tab.';
    return `${topBar('Home')}
      <div class="hello"><div class="hello-glow"></div><h1>${greet()}${first ? `, ${esc(first)}` : ''}</h1><p>${stats}</p>
        <div class="chips"><button class="chip on">All</button><button class="chip" data-go="liked">Liked</button>${h.onRepeat?.length ? '<button class="chip" data-go="repeat">On Repeat</button>' : ''}<button class="chip" data-act="discover">Discover</button><button class="chip" data-act="shuffleall">Shuffle my music</button></div>
      </div>
      ${fresh ? `<div class="empty"><h3>Let’s get your music going</h3><p>Search anything, paste a YouTube or SoundCloud link, or import a playlist. The more you play, the better this page gets.</p><button class="btn" data-go="search">${icon('search')}Find a song</button> <button class="btn ghost" data-act="import">${icon('import')}Import playlist</button></div>` : ''}
      ${quick.length > 1 ? `<div class="quick">${quick.map((q, i) => `<button class="qk" data-quick="${i}">${q.cov}<b>${esc(q.name)}</b><span class="play" data-qplay="${i}">${icon('play')}</span></button>`).join('')}</div>` : ''}
      <div id="friendsSec"></div>
      ${top.length ? `<section class="sec"><div class="sec-h"><div><small>Last 30 days</small><h2>Your top songs</h2></div><div class="act"><button class="pill" data-act="reshuffle">${icon('shuffle')}Reshuffle</button><button class="pill gold" data-act="playtop">${icon('play')}Play all</button></div></div>
        <div class="picks" id="picks">${picksHTML(top)}</div></section>` : ''}
      <section class="sec" id="recSec"></section>
      ${mixes.length ? `<section class="sec"><div class="sec-h"><div><small>Made for ${esc(first || 'you')}</small><h2>Your mixes</h2></div></div>
        <div class="row">${mixes.map((a, i) => `<button class="card" data-mix="${i}"><div class="cov">${a.art ? `<img src="${esc(a.art)}" alt="" loading="lazy">` : ''}<div class="mix-tint" style="background:${MIX_TINTS[i % 6]}55"></div><span class="mix-label">Mix ${i + 1}</span><div class="mix-bar" style="background:${MIX_TINTS[i % 6]}"></div></div><b>${esc(a.name)} Mix</b><small>${esc(a.name)} and songs like theirs, fresh every time</small><span class="play">${icon('play')}</span></button>`).join('')}</div></section>` : ''}
      ${h.onRepeat?.length ? rowSec('This week', 'On repeat', h.onRepeat, 'repeat') : ''}
      ${h.artists?.length ? `<section class="sec"><div class="sec-h"><div><small>Who you play most</small><h2>Your favourite artists</h2></div></div>
        <div class="row">${h.artists.map((a, i) => `<button class="card round" data-artist="${i}">${cover(a.art)}<b>${esc(a.name)}</b><small>${a.plays} plays</small></button>`).join('')}</div></section>` : ''}
      ${h.favorites?.length ? rowSec('Saved by you', 'Liked songs', h.favorites.slice(0, 20), 'liked') : ''}
      ${h.jumpBack?.length ? rowSec('It’s been a while', 'Jump back in', h.jumpBack, 'jump') : ''}
      <section class="sec" id="prevSec"></section>
      ${h.recent?.length ? rowSec('Pick up where you left off', 'Recently played', h.recent, 'recent') : ''}
      <div style="height:20px"></div>`;
  }
  function picksHTML(list) {
    return list.slice(0, 20).map((t, i) => `<button class="pick" data-tid="${esc(t.id)}" data-pick="${i}"><span class="n">${i + 1}</span>${cover(t)}<div><b>${esc(clean(t.title))}</b><small>${esc(t.artist)}</small></div><em>${t.plays ? `${t.plays}×` : fmt(t.duration)}</em></button>`).join('');
  }
  function rowSec(small, title, list, more) {
    S._rows = S._rows || {}; S._rows[more] = list;
    return `<section class="sec"><div class="sec-h"><div><small>${esc(small)}</small><h2>${esc(title)}</h2></div><div class="act">${more ? `<button class="pill" data-go="${more}">Show all</button>` : ''}</div></div>
      <div class="row">${list.map((t, i) => cardHTML(t, `data-row="${more}" data-i="${i}"`)).join('')}</div></section>`;
  }
  const cardHTML = (t, attrs) => `<button class="card" data-tid="${esc(t.id)}" ${attrs}>${cover(t)}<b>${esc(clean(t.title))}</b><small>${esc(t.artist || '')}</small><span class="play">${icon('play')}</span></button>`;

  function renderFriends() {
    const box = $('#friendsSec'); if (!box) return;
    const meKey = `u:${S.me?.id}`;
    const rooms = [...S.onair.values()].filter((r) => r.key !== meKey && r.current && !r.paused);
    if (!rooms.length) { box.innerHTML = ''; return; }
    box.innerHTML = `<section class="sec"><div class="sec-h"><div><small>Live on Hack Yap</small><h2>Friends listening now</h2></div></div>
      <div class="friends">${rooms.slice(0, 12).map((r) => {
        const u = r.ownerId && S.people.get(r.ownerId), ch = r.channelId && S.channels.get(r.channelId);
        const who = u ? u.name : ch ? `#${ch.name}` : 'A frequency';
        return `<button class="fr" data-tune="${esc(r.key)}">${cover(r.current.art)}${u?.avatar ? `<img class="who" src="${esc(u.avatar)}" alt="">` : ''}<div><i>${S.key === r.key ? 'You’re tuned in' : `${who} · ${r.listeners.length} listening`}</i><b>${esc(clean(r.current.title))}</b><small>${esc(r.current.artist)}</small></div></button>`;
      }).join('')}</div></section>`;
  }
  async function renderRecs(reseed) {
    const box = $('#recSec'); if (!box) return;
    const h = S.home || {};
    const pool = [...(h.onRepeat || []), ...(h.top || []), ...(h.favorites || []).slice(0, 20), ...(h.recent || []).slice(0, 10)].filter((t) => t.id.startsWith('yt:'));
    if (!pool.length) { box.innerHTML = ''; return; }
    if (!S.recs || reseed) {
      const options = pool.filter((t) => t.id !== S.recSeed?.id);
      S.recSeed = options[Math.floor(Math.random() * options.length)] || pool[0];
      S.recs = 'loading';
      const seed = S.recSeed;
      api(`/api/fm/radio/${encodeURIComponent(seed.id)}`).then((r) => {
        if (S.recSeed !== seed) return;
        const known = new Set([...(h.top || []), ...(h.favorites || [])].map((t) => t.id));
        const fresh = r.results.filter((t) => !known.has(t.id));
        S.recs = (fresh.length >= 6 ? fresh : r.results).slice(0, 18); renderRecs();
      }).catch(() => { S.recs = []; renderRecs(); });
    }
    const head = `<div class="sec-h"><div><small>Because you play ${esc(clean(S.recSeed.title))}</small><h2>Recommended for you</h2></div><div class="act"><button class="pill" data-act="reseed">${icon('shuffle')}Something else</button>${Array.isArray(S.recs) && S.recs.length ? `<button class="pill gold" data-act="playrecs">${icon('play')}Play</button>` : ''}</div></div>`;
    if (S.recs === 'loading') box.innerHTML = head + `<div class="row">${'<div class="skel-card"><div class="skel"></div><div class="skel"></div></div>'.repeat(7)}</div>`;
    else if (!S.recs.length) box.innerHTML = '';
    else { S._rows = S._rows || {}; S._rows.recs = S.recs; box.innerHTML = head + `<div class="row">${S.recs.map((t, i) => cardHTML(t, `data-row="recs" data-i="${i}"`)).join('')}</div>`; }
    markPlaying();
  }
  async function renderPreviews() {
    const box = $('#prevSec'); if (!box) return;
    if (!S.previews) {
      box.innerHTML = `<div class="sec-h"><div><small>New to you</small><h2>Fresh finds</h2></div></div><div class="row">${'<div class="skel-card"><div class="skel"></div><div class="skel"></div></div>'.repeat(7)}</div>`;
      try { S.previews = (await api('/api/fm/previews')).items || []; } catch { S.previews = []; }
      if (!$('#prevSec')) return;
    }
    if (!S.previews.length) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="sec-h"><div><small>New to you · tap to play the full song</small><h2>Fresh finds</h2></div><div class="act"><button class="pill" data-act="morefinds">${icon('sparkle')}More</button></div></div>
      <div class="row">${S.previews.map((p, i) => `<button class="card" data-find="${i}">${cover(p.art)}<b>${esc(p.title)}</b><small>${esc(p.artist)} · ${esc(p.reason || '')}</small><span class="play">${icon('play')}</span></button>`).join('')}</div>`;
  }

  // ---------- search
  function searchView() {
    const v = S.view;
    return `${topBar('', `<div class="search-top">${icon('search')}<input id="q" placeholder="What do you want to play?" autocomplete="off" spellcheck="false"></div>`)}
      <div id="results">${v.results ? resultsHTML(v.results) : browseHTML()}</div>`;
  }
  const GENRES = [['Lo-fi beats', '#5e5ce6', 'note'], ['Coding focus', '#30d158', 'sparkle'], ['Bollywood hits', '#ff375f', 'fire'], ['Punjabi', '#ff9f0a', 'fire'], ['Hip-hop', '#bf5af2', 'mic'], ['Indie', '#64d2ff', 'note'], ['Synthwave', '#ff6482', 'sparkle'], ['Chill', '#0a84ff', 'moon'], ['Workout', '#ff453a', 'fire'], ['Acoustic', '#a2845e', 'note'], ['Phonk', '#8e8e93', 'radio'], ['Jazz', '#d4a017', 'note']];
  function browseHTML() {
    const recentQ = store.get('recentQ', []);
    return `<div class="browse">${recentQ.length ? `<h3>Recent searches</h3><div class="chips" style="margin-bottom:26px">${recentQ.map((q) => `<button class="chip" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>` : ''}
      <h3>Browse</h3><div class="tiles">${GENRES.map(([n, c, ic]) => `<button class="tile" data-q="${esc(n)}" style="background:${c}">${esc(n)}${icon(ic)}</button>`).join('')}</div>
      <p class="hint">Tip: paste any <code>youtube.com</code>, <code>music.youtube.com</code> or <code>soundcloud.com</code> link to play it straight away.</p></div>`;
  }
  let searchSeq = 0;
  async function runSearch(qs) {
    qs = qs.trim(); if (!qs) { S.view.results = null; $('#results').innerHTML = browseHTML(); return; }
    S.view.q = qs;
    const seq = ++searchSeq;
    $('#results').innerHTML = `<div class="res"><div class="skel" style="height:240px;border-radius:16px"></div><div>${'<div class="skel" style="height:50px;margin-bottom:8px"></div>'.repeat(5)}</div></div>`;
    try {
      const r = await api(`/api/fm/search?q=${encodeURIComponent(qs)}`);
      if (seq !== searchSeq || S.view.name !== 'search') return;
      S.view.results = r.results;
      store.set('recentQ', [qs, ...store.get('recentQ', []).filter((x) => x.toLowerCase() !== qs.toLowerCase())].slice(0, 8));
      $('#results').innerHTML = resultsHTML(r.results); markPlaying();
    } catch (e) { if (seq === searchSeq) $('#results').innerHTML = `<div class="empty"><h3>Search hiccup</h3><p>${esc(e.message)}</p></div>`; }
  }
  function resultsHTML(list) {
    if (!list.length) return `<div class="empty"><h3>No results</h3><p>Try different words, or paste a link.</p></div>`;
    const [b, ...rest] = list;
    S._rows = S._rows || {}; S._rows.search = list;
    return `<div class="res"><div><h3>Top result</h3><button class="best" data-row="search" data-i="0" data-tid="${esc(b.id)}">${cover(b)}<b>${esc(clean(b.title))}</b><small>${esc(b.artist)}<span class="tag">${b.src === 'soundcloud' ? 'SoundCloud' : b.src === 'ytmusic' ? 'Song' : 'Video'}</span></small><span class="play">${icon('play')}</span></button></div>
      <div><h3>Songs</h3>${rest.slice(0, 6).map((t, i) => trRow(t, i + 2, 'search', { compact: true })).join('')}</div></div>
      ${rest.length > 6 ? `<div class="sec" style="margin-top:30px"><div class="sec-h"><div><h2>More</h2></div></div><div class="row">${rest.slice(6).map((t, i) => cardHTML(t, `data-row="search" data-i="${i + 7}"`)).join('')}</div></div>` : ''}`;
  }

  // ---------- library
  function libraryView() {
    const h = S.home || {};
    const cards = [
      `<button class="card" data-go="liked">${cover('liked')}<b>Liked Songs</b><small>${S.liked.size} songs</small><span class="play">${icon('play')}</span></button>`,
      ...(h.onRepeat?.length ? [`<button class="card" data-go="repeat">${cover(h.onRepeat)}<b>On Repeat</b><small>Your week, on a loop</small></button>`] : []),
      ...(h.top?.length ? [`<button class="card" data-go="top">${cover(h.top)}<b>Your Top Songs</b><small>Last 30 days</small></button>`] : []),
      ...(h.recent?.length ? [`<button class="card" data-go="recent">${cover(h.recent)}<b>Recently Played</b><small>${h.recent.length} songs</small></button>`] : []),
      ...S.playlists.map((p) => `<button class="card" data-pl="${p.id}">${cover(p.art)}<b>${esc(p.name)}</b><small>${p.source_url ? 'Synced playlist' : 'Playlist'} · ${p.count} songs</small></button>`),
    ];
    return `${topBar('Library')}<div class="hello"><h1>Your library</h1><p>Everything you’ve saved, made and played.</p>
      <div class="chips"><button class="chip" data-act="newpl">${'New playlist'}</button><button class="chip" data-act="import">Import from YouTube or SoundCloud</button></div></div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:6px;padding:0 16px 40px">${cards.join('')}</div>`;
  }

  // ---------- collections (liked, top, playlist, mix, artist…)
  function collectionShell() {
    return `${topBar('')}<div id="coll"><div class="hero"><div class="cov skel"></div><div><small>&nbsp;</small><h1 class="skel" style="width:340px;height:60px"></h1></div></div></div>`;
  }
  async function loadCollection() {
    const v = S.view, h = S.home || {};
    let c;
    try {
      if (v.name === 'liked') c = { kind: 'Playlist', title: 'Liked Songs', cov: 'liked', tracks: h.favorites || [], sub: `${(h.favorites || []).length} songs you saved` };
      else if (v.name === 'repeat') c = { kind: 'Made for you', title: 'On Repeat', tracks: h.onRepeat || [], sub: 'The songs you can’t stop playing this week' };
      else if (v.name === 'top') c = { kind: 'Made for you', title: 'Your Top Songs', tracks: h.top || [], sub: 'Your most played, last 30 days' };
      else if (v.name === 'recent') c = { kind: 'History', title: 'Recently Played', tracks: h.recent || [], sub: 'Everything you played lately' };
      else if (v.name === 'jump') c = { kind: 'Made for you', title: 'Jump Back In', tracks: h.jumpBack || [], sub: 'Old favourites you haven’t played in a while' };
      else if (v.name === 'playlist') {
        const p = await api(`/api/fm/playlists/${v.id}`);
        c = { kind: p.source_url ? 'Synced playlist' : 'Playlist', title: p.name, tracks: p.tracks, sub: `${p.tracks.length} songs`, playlist: p.id, source: p.source_url };
      } else if (v.name === 'mix') {
        if (!v.tracks) { const r = await api(`/api/fm/radio/${encodeURIComponent(v.seed.id)}`); v.tracks = [...(v.seed.url ? [v.seed] : []), ...r.results]; }
        c = { kind: 'Mix', title: v.title, tracks: v.tracks, sub: v.sub, cov: v.cover };
      } else if (v.name === 'artist') {
        if (!v.tracks) { const r = await api(`/api/fm/search?q=${encodeURIComponent(v.artist)}`); v.tracks = r.results; }
        const art = (h.artists || []).find((a) => a.name === v.artist)?.art || v.tracks[0]?.art;
        c = { kind: 'Artist', title: v.artist, tracks: v.tracks, sub: `Top songs and videos`, round: true, cov: art, artist: true };
      }
    } catch (e) { $('#coll').innerHTML = `<div class="empty"><h3>Couldn’t load that</h3><p>${esc(e.message)}</p></div>`; return; }
    if (S.view !== v) return;
    S._coll = c;
    if (v.autoplay && !v.played && c.tracks.length) { v.played = true; playList(c.tracks, 0); }
    S._rows = S._rows || {}; S._rows.coll = c.tracks;
    const tot = c.tracks.reduce((a, t) => a + (t.duration || 0), 0);
    const covX = c.cov === 'liked' ? 'liked' : c.cov || (c.tracks.length >= 4 ? c.tracks : c.tracks[0]);
    const bgArt = c.cov && c.cov !== 'liked' ? c.cov : c.tracks[0]?.art;
    $('#top .ttl').textContent = c.title;
    $('#coll').innerHTML = `<div class="hero ${c.round ? 'round' : ''}">${bgArt ? `<div class="hero-bg"><img src="${esc(bgArt)}" alt=""></div>` : c.cov === 'liked' ? '<div class="hero-bg" style="background:linear-gradient(180deg,#5a3f10,#0b0b0c)"></div>' : ''}
        ${cover(covX)}<div><small>${esc(c.kind)}</small><h1>${esc(c.title)}</h1><p>${esc(c.sub || '')}${c.tracks.length ? ` · <b>${c.tracks.length} songs</b>, ${Math.round(tot / 60)} min` : ''}</p></div></div>
      <div class="acts">${c.tracks.length ? `<button class="play" data-act="cplay" title="Play">${icon('play')}</button><button class="ib" data-act="cshuffle" title="Shuffle play">${icon('shuffle')}</button><button class="ib" data-act="cqueue" title="Add all to queue">${icon('queue')}</button>` : ''}
        ${c.artist && c.tracks[0] ? `<button class="pill" data-act="artistradio">${icon('radio')}Artist radio</button>` : ''}
        ${c.source ? `<button class="pill" data-act="sync">${icon('repeat')}Refresh from source</button>` : ''}
        ${c.playlist ? `<button class="ib" data-act="delpl" title="Delete playlist">${icon('trash')}</button>` : ''}</div>
      ${c.tracks.length ? `<div class="tracks"><div class="th"><span style="text-align:center">#</span><span>Title</span><span class="al">Source</span><span></span><span class="d">${icon('clock', 16)}</span><span></span></div>
        ${c.tracks.map((t, i) => trRow(t, i + 1, 'coll')).join('')}</div>` : `<div class="empty"><h3>Nothing here yet</h3><p>${v.name === 'liked' ? 'Tap the heart on any song to save it here.' : 'Add songs with the ··· menu on any track.'}</p><button class="btn" data-go="search">${icon('search')}Find songs</button></div>`}
      <div style="height:30px"></div>`;
    markPlaying();
  }
  function trRow(t, n, row, { compact } = {}) {
    const liked = S.liked.has(t.id);
    return `<div class="tr" data-tid="${esc(t.id)}" data-row="${row}" data-i="${n - 1}">
      ${compact ? '' : `<span class="n"><span>${n}</span><span class="eq"><i></i><i></i><i></i></span><span class="pi">${icon('play')}</span></span>`}
      <span class="t">${cover(t)}<div><b>${esc(clean(t.title))}</b><small>${t.artist ? `<a href="#" data-artistname="${esc(t.artist)}">${esc(t.artist)}</a>` : ''}</small></div></span>
      ${compact ? '' : `<span class="al">${t.src === 'soundcloud' ? 'SoundCloud' : t.src === 'ytmusic' ? 'YouTube Music' : 'YouTube'}</span>`}
      <button class="ib hb ${liked ? 'on' : ''}" data-like="${esc(t.id)}" title="Like">${icon(liked ? 'heartF' : 'heart')}</button>
      <span class="d">${t.duration ? fmt(t.duration) : ''}</span>
      <button class="ib mb" data-menu title="More">${icon('more')}</button></div>`;
  }
  function markPlaying() {
    const id = S.st?.current?.id, paused = !S.st || S.st.paused;
    $$('[data-tid]').forEach((el) => el.classList.toggle('playing', !!id && el.dataset.tid === id));
    document.body.classList.toggle('paused', paused);
  }

  // ------------------------------------------------------------------ player bar
  function renderBar() {
    const s = S.st, c = s?.current, bar = $('#bar');
    if (!c) {
      bar.innerHTML = `<div class="now"></div><div class="ctl"><div class="ctl-btns"><button class="play" data-act="toggle" title="Play">${icon('play')}</button></div><div class="bar-empty">${S.key === 'me' ? 'Nothing playing. Pick something, or hit play to shuffle your favourites.' : 'This frequency is quiet right now.'}</div></div><div class="right">${S.key !== 'me' ? `<button class="pill" data-act="leave">${icon('exit')}Back to my music</button>` : ''}</div>`;
      return;
    }
    const liked = S.liked.has(c.id), playing = !s.paused;
    const others = (s.listeners || []).filter((id) => id !== S.me.id).length;
    const owner = s.ownerId && s.ownerId !== S.me.id ? S.people.get(s.ownerId) : null;
    bar.innerHTML = `
      <div class="now">${cover(c)}<div><b data-act="np">${esc(clean(c.title))}</b><small>${c.artist ? `<a href="#" data-artistname="${esc(c.artist)}">${esc(c.artist)}</a>` : ''}</small></div>
        <button class="ib ${liked ? 'on' : ''}" data-like="${esc(c.id)}" title="Like">${icon(liked ? 'heartF' : 'heart')}</button></div>
      <div class="ctl"><div class="ctl-btns">
          <button class="ib sm" data-act="shuffleq" title="Shuffle queue">${icon('shuffle')}</button>
          <button class="ib" data-act="prev" title="Previous">${icon('prev')}</button>
          <button class="play ${needTap ? 'pulse' : ''}" data-act="toggle" title="${playing ? 'Pause' : 'Play'} (Space)">${icon(playing && !needTap ? 'pause' : 'play')}</button>
          <button class="ib" data-act="next" title="Next">${icon('next')}</button>
          <button class="ib sm ${S.repeat1 ? 'on' : ''}" data-act="repeat" title="Repeat this song">${icon(S.repeat1 ? 'repeat1' : 'repeat')}${S.repeat1 ? '<span class="dot"></span>' : ''}</button>
        </div>
        <div class="prog"><span id="tCur">${fmt(position())}</span><div class="slider" id="seek"><div class="tk"><div class="fl" id="seekFill"></div></div><div class="kn" id="seekKnob"></div></div><span id="tDur">${fmt(duration())}</span></div></div>
      <div class="right">
        ${owner ? `<span class="listen">${icon('radio')}With ${esc(owner.name.split(' ')[0])}</span><button class="pill hide-sm" data-act="leave">Leave</button>` : others ? `<span class="listen hide-sm">${icon('users')}${others} tuned in</span>` : ''}
        <button class="ib hide-sm ${S.panel === 'lyrics' ? 'on' : ''}" data-act="lyrics" title="Lyrics">${icon('mic')}</button>
        <button class="ib ${S.panel === 'queue' ? 'on' : ''}" data-act="queue" title="Queue">${icon('queue')}</button>
        <button class="ib hide-sm ${S.fx.bass || S.fx.reverb || S.fx.eightD || s.rate !== 1 || S.sleepAt || S.sleepEnd ? 'on' : ''}" data-act="fx" title="Sound, speed and sleep timer">${icon('sliders')}</button>
        <button class="ib hide-sm" data-act="mute" title="Mute" id="volIc">${icon(S.muted || !S.vol ? 'vol0' : 'vol')}</button>
        <div class="slider vol" id="vol"><div class="tk"><div class="fl" id="volFill"></div></div><div class="kn" id="volKnob"></div></div>
        <button class="ib hide-sm" data-act="np" title="Now playing (F)">${icon('expand')}</button>
      </div>`;
    renderVol(); tick();
  }
  function renderVol() {
    const v = S.muted ? 0 : S.vol;
    for (const id of ['vol']) { const f = $(`#${id}Fill`), k = $(`#${id}Knob`); if (f) f.style.width = v + '%'; if (k) k.style.left = v + '%'; }
    const ic = $('#volIc'); if (ic) ic.innerHTML = icon(S.muted || !S.vol ? 'vol0' : 'vol');
  }
  function tick() {
    if (!S.st?.current) return;
    const pos = position(), dur = duration(), pct = dur ? Math.min(100, (pos / dur) * 100) : 0;
    if (!dragging) {
      for (const pre of ['seek', 'npSeek']) { const f = $(`#${pre}Fill`), k = $(`#${pre}Knob`); if (f) f.style.width = pct + '%'; if (k) k.style.left = pct + '%'; }
      for (const [a, b] of [['tCur', 'tDur'], ['npCur', 'npDur']]) { const x = $('#' + a), y = $('#' + b); if (x) x.textContent = fmt(pos); if (y) y.textContent = fmt(dur); }
    }
    syncLyrics(pos);
    if (S.sleepAt && Date.now() > S.sleepAt) { S.sleepAt = 0; if (!S.st.paused) ctl('pause'); toast('Sleep timer: goodnight'); renderBar(); }
  }
  setInterval(tick, 250);
  setInterval(() => { if (S.st?.current && audio && !audio.paused) sync(false); }, 4000);

  // sliders (seek + volume), pointer-driven
  let dragging = null;
  document.addEventListener('pointerdown', (e) => {
    const sl = e.target.closest('.slider'); if (!sl) return;
    e.preventDefault(); dragging = sl; sl.classList.add('drag'); sl.setPointerCapture?.(e.pointerId); slide(e);
  });
  document.addEventListener('pointermove', (e) => { if (dragging) slide(e); });
  document.addEventListener('pointerup', (e) => {
    if (!dragging) return;
    const sl = dragging, f = frac(sl, e); dragging = null; sl.classList.remove('drag');
    if (sl.id === 'seek' || sl.id === 'npSeek') ctl('seek', { pos: f * duration() });
    else if (sl.dataset.fx) { applyFx(); renderBar(); }
  });
  const frac = (sl, e) => { const r = sl.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); };
  function slide(e) {
    const sl = dragging, f = frac(sl, e), fill = $('.fl', sl), knob = $('.kn', sl);
    fill.style.width = f * 100 + '%'; knob.style.left = f * 100 + '%';
    if (sl.id === 'vol') setVol(f * 100);
    else if (sl.id === 'seek' || sl.id === 'npSeek') { const t = $(sl.id === 'seek' ? '#tCur' : '#npCur'); if (t) t.textContent = fmt(f * duration()); }
    else if (sl.dataset.fx === 'bass') { S.fx.bass = Math.round(f * 12); applyFx(); $('#fxBassV').textContent = `+${S.fx.bass} dB`; }
    else if (sl.dataset.fx === 'reverb') { S.fx.reverb = Math.round(f * 100); applyFx(); $('#fxRevV').textContent = `${S.fx.reverb}%`; }
  }

  // ------------------------------------------------------------------ side panel: queue + lyrics
  function setPanel(p) { S.panel = S.panel === p ? null : p; store.set('panel', S.panel); if (S.panel === 'lyrics') loadLyrics(); renderPanel(); renderBar(); }
  function renderPanel() {
    const el = $('#panel');
    if (!S.panel) { el.hidden = true; return; }
    el.hidden = false;
    const s = S.st, c = s?.current;
    if (S.panel === 'queue') {
      const q = s?.queue || [];
      el.innerHTML = `<div class="pn-h">Queue<span style="display:flex;gap:2px">${q.length ? `<button class="ib" data-act="clearq" title="Clear queue">${icon('trash')}</button>` : ''}<button class="ib" data-act="closepanel">${icon('x')}</button></span></div>
        <div class="pn-b">${c ? `<h4>Now playing</h4><div class="qi cur">${cover(c)}<div><b>${esc(clean(c.title))}</b><small>${esc(c.artist)}</small></div></div>` : ''}
          ${q.length ? `<h4>Next up</h4>${q.map((t, i) => `<div class="qi" draggable="true" data-qi="${i}">${cover(t)}<div><b>${esc(clean(t.title))}</b><small>${esc(t.artist)}</small></div><button class="ib x" data-qrm="${i}" title="Remove">${icon('x')}</button></div>`).join('')}` : `<div class="lyr-none">Queue’s empty.${s?.radio ? ' Autoplay will keep similar songs coming.' : ''}</div>`}
          <div class="auto"><div><b>Autoplay</b>Keep playing similar songs when the queue ends</div><button class="sw ${s?.radio ? 'on' : ''}" data-act="autoplay" aria-label="Autoplay"></button></div></div>`;
      wireQueueDrag(el);
    } else {
      el.innerHTML = `<div class="pn-h">Lyrics<button class="ib" data-act="closepanel">${icon('x')}</button></div><div class="pn-b" id="lyrBox">${lyricsHTML()}</div>`;
    }
  }
  function wireQueueDrag(el) {
    let from = null;
    $$('.qi[draggable]', el).forEach((it) => {
      it.ondragstart = () => { from = Number(it.dataset.qi); };
      it.ondragover = (e) => { e.preventDefault(); it.classList.add('over'); };
      it.ondragleave = () => it.classList.remove('over');
      it.ondrop = (e) => { e.preventDefault(); it.classList.remove('over'); const to = Number(it.dataset.qi); if (from !== null && from !== to) ctl('move', { from, to }); from = null; };
    });
  }
  async function loadLyrics() {
    const c = S.st?.current; if (!c || S.lyricsFor === c.id) return;
    S.lyricsFor = c.id; S.lyrics = 'loading'; paintLyrics();
    try { const r = await api(`/api/fm/lyrics/${encodeURIComponent(c.id)}`); if (S.lyricsFor === c.id) S.lyrics = r; }
    catch { if (S.lyricsFor === c.id) S.lyrics = { synced: null, plain: null }; }
    paintLyrics();
  }
  function lyricsHTML() {
    const l = S.lyrics;
    if (!S.st?.current) return '<div class="lyr-none">Play something to see lyrics.</div>';
    if (!l || l === 'loading') return '<div class="lyr-none"><div class="spin" style="margin:0 auto"></div></div>';
    if (l.synced) return `<div class="lyr">${l.synced.map((x, i) => `<p data-lt="${x.t}" data-li="${i}">${esc(x.line) || '·'}</p>`).join('')}</div>`;
    if (l.plain) return `<div class="lyr plain">${l.plain.split('\n').map((x) => `<p>${esc(x) || '&nbsp;'}</p>`).join('')}</div>`;
    return '<div class="lyr-none">No lyrics found for this one. Just vibe.</div>';
  }
  function paintLyrics() { const a = $('#lyrBox'); if (a) a.innerHTML = lyricsHTML(); const b = $('#npLyr'); if (b) b.innerHTML = lyricsHTML(); renderNpLayout(); }
  let lastLine = -1;
  function syncLyrics(pos) {
    const l = S.lyrics; if (!l?.synced) return;
    let idx = -1; for (let i = 0; i < l.synced.length; i++) { if (l.synced[i].t <= pos + 0.25) idx = i; else break; }
    if (idx === lastLine && $('.lyr p.on')) return;
    lastLine = idx;
    for (const box of [$('#lyrBox'), $('#npLyr')]) {
      if (!box) continue;
      $$('.lyr p', box).forEach((p, i) => { p.classList.toggle('on', i === idx); p.classList.toggle('past', i < idx); });
      const on = $('.lyr p.on', box);
      if (on && !box.matches(':hover')) box.scrollTo({ top: on.offsetTop - box.clientHeight * 0.38, behavior: 'smooth' });
    }
  }

  // ------------------------------------------------------------------ full screen now playing
  function openNp(on = !S.np) { S.np = on; $('#np').hidden = !on; if (on) { loadLyrics(); renderNp(true); } }
  function renderNpLayout() { const b = $('#npBody'); if (b) b.classList.toggle('nolyr', !(S.lyrics && S.lyrics !== 'loading' && (S.lyrics.synced || S.lyrics.plain))); }
  function renderNp(full) {
    if (!S.np) return;
    const el = $('#np'), s = S.st, c = s?.current;
    if (!c) { el.innerHTML = `<div class="np-top"><button class="ib" data-act="np">${icon('down')}</button></div><div class="lyr-none">Nothing playing.</div>`; return; }
    el.classList.toggle('paused', s.paused);
    if (!full && el.dataset.id === c.id) {
      // light update
      const pb = $('#npPlay'); if (pb) pb.innerHTML = icon(!s.paused && !needTap ? 'pause' : 'play');
      const lk = $('#npLike'); if (lk) { const on = S.liked.has(c.id); lk.classList.toggle('on', on); lk.innerHTML = icon(on ? 'heartF' : 'heart'); }
      const rp = $('#npRep'); if (rp) { rp.classList.toggle('on', S.repeat1); rp.innerHTML = icon(S.repeat1 ? 'repeat1' : 'repeat'); }
      return;
    }
    el.dataset.id = c.id;
    const nextUp = s.queue?.[0];
    el.innerHTML = `<div class="np-bg"><img src="${esc(c.art)}" alt=""><img src="${esc(c.art)}" alt=""></div>
      <div class="np-top"><button class="ib" data-act="np" title="Close (Esc)">${icon('down')}</button><span class="sp">Playing from Hack Premium<b>${S.key === 'me' ? 'Your frequency' : 'A friend’s frequency'}</b></span><button class="ib" data-act="npmenu" title="More">${icon('more')}</button></div>
      <div class="np-body" id="npBody">
        <div class="np-left">${cover(c, 'np-art')}
          <div class="np-meta"><div><b>${esc(clean(c.title))}</b><small>${esc(c.artist)}</small></div><button class="ib ${S.liked.has(c.id) ? 'on' : ''}" id="npLike" data-like="${esc(c.id)}">${icon(S.liked.has(c.id) ? 'heartF' : 'heart')}</button></div>
          <div class="prog"><span id="npCur">0:00</span><div class="slider" id="npSeek"><div class="tk"><div class="fl" id="npSeekFill"></div></div><div class="kn" id="npSeekKnob"></div></div><span id="npDur">${fmt(duration())}</span></div>
          <div class="np-ctl"><button class="ib" data-act="shuffleq" title="Shuffle queue">${icon('shuffle')}</button><button class="ib big" data-act="prev">${icon('prev')}</button>
            <button class="play" id="npPlay" data-act="toggle">${icon(!s.paused && !needTap ? 'pause' : 'play')}</button>
            <button class="ib big" data-act="next">${icon('next')}</button><button class="ib ${S.repeat1 ? 'on' : ''}" id="npRep" data-act="repeat">${icon(S.repeat1 ? 'repeat1' : 'repeat')}</button></div>
          ${nextUp ? `<div class="qi" style="background:rgba(255,255,255,.06)">${cover(nextUp)}<div><small>Up next</small><b>${esc(clean(nextUp.title))}</b></div></div>` : ''}
        </div>
        <div class="np-lyr" id="npLyr">${lyricsHTML()}</div>
      </div>`;
    renderNpLayout(); lastLine = -1; tick();
  }

  // ------------------------------------------------------------------ FX / speed / sleep popover
  function fxMenu(anchor) {
    const s = S.st, rate = s?.rate || 1;
    const sleepLabel = S.sleepEnd ? 'End of song' : S.sleepAt ? `${Math.max(1, Math.round((S.sleepAt - Date.now()) / 60000))} min left` : 'Off';
    const el = pop(anchor, `<h5>Sound</h5>
      <div class="fxr"><span>Bass</span><div class="slider" data-fx="bass"><div class="tk"><div class="fl" style="width:${(S.fx.bass / 12) * 100}%"></div></div><div class="kn" style="left:${(S.fx.bass / 12) * 100}%"></div></div><em id="fxBassV" style="font-style:normal;width:44px;text-align:right;color:var(--tx3);font-size:12px">+${S.fx.bass} dB</em></div>
      <div class="fxr"><span>Space</span><div class="slider" data-fx="reverb"><div class="tk"><div class="fl" style="width:${S.fx.reverb}%"></div></div><div class="kn" style="left:${S.fx.reverb}%"></div></div><em id="fxRevV" style="font-style:normal;width:44px;text-align:right;color:var(--tx3);font-size:12px">${S.fx.reverb}%</em></div>
      <div class="fxr"><span>8D audio</span><span style="flex:1"></span><button class="sw ${S.fx.eightD ? 'on' : ''}" data-fxa="8d"></button></div>
      <hr><h5>Speed ${mine() ? '' : '(changes it for everyone tuned in)'}</h5>
      <div class="seg">${[[0.8, 'Slowed'], [0.9, '0.9×'], [1, 'Normal'], [1.1, '1.1×'], [1.25, 'Sped up']].map(([r, l]) => `<button data-rate="${r}" class="${Math.abs(rate - r) < 0.01 ? 'on' : ''}">${l}</button>`).join('')}</div>
      <hr><h5>Sleep timer · ${sleepLabel}</h5>
      <div class="seg">${[[15, '15m'], [30, '30m'], [60, '1h'], ['end', 'Song end'], [0, 'Off']].map(([m, l]) => `<button data-sleep="${m}">${l}</button>`).join('')}</div>
      <hr><button data-fxa="reset">${icon('repeat')}Reset sound</button>`, 'fx');
    el.onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.fxa === '8d') { S.fx.eightD = !S.fx.eightD; b.classList.toggle('on', S.fx.eightD); unlock(); applyFx(); }
      else if (b.dataset.fxa === 'reset') { S.fx = { bass: 0, reverb: 0, eightD: false }; applyFx(); ctl('rate', { rate: 1 }); closePop(); toast('Sound reset'); }
      else if (b.dataset.rate) { ctl('rate', { rate: Number(b.dataset.rate) }); $$('[data-rate]', el).forEach((x) => x.classList.toggle('on', x === b)); }
      else if (b.dataset.sleep !== undefined) {
        const v = b.dataset.sleep;
        S.sleepEnd = v === 'end'; S.sleepAt = v === 'end' || v === '0' ? 0 : Date.now() + Number(v) * 60000;
        toast(v === '0' ? 'Sleep timer off' : v === 'end' ? 'Stopping after this song' : `Pausing in ${v === '60' ? '1 hour' : v + ' minutes'}`); closePop();
      }
      renderBar();
    };
  }

  // ------------------------------------------------------------------ click handling (one delegated listener)
  function rowList(name) { return name === 'coll' ? S._coll?.tracks : (S._rows || {})[name]; }
  document.addEventListener('click', async (e) => {
    const t = e.target;
    if (popEl && !popEl.contains(t) && !t.closest('[data-menu],[data-act="fx"],[data-act="npmenu"]')) closePop();
    const a = t.closest('[data-artistname]');
    if (a) { e.preventDefault(); e.stopPropagation(); if (S.np) openNp(false); return go({ name: 'artist', artist: a.dataset.artistname }); }
    const lk = t.closest('[data-like]');
    if (lk) { e.stopPropagation(); const id = lk.dataset.like; const tr = findTrack(id); if (tr) like(tr); return; }
    const mb = t.closest('[data-menu]');
    if (mb) { e.stopPropagation(); const row = mb.closest('[data-tid]'); const tr = findTrack(row.dataset.tid); if (tr) trackMenu(mb, tr, { playlist: S._coll?.playlist && S.view.name === 'playlist' ? S._coll.playlist : null }); return; }
    const qrm = t.closest('[data-qrm]'); if (qrm) return ctl('remove', { index: Number(qrm.dataset.qrm) });
    const lyr = t.closest('.lyr p[data-lt]'); if (lyr) return ctl('seek', { pos: Number(lyr.dataset.lt) });

    const g = t.closest('[data-go]'); if (g) { if (S.np) openNp(false); return go({ name: g.dataset.go }); }
    const lib = t.closest('[data-lib]');
    if (lib) { const k = lib.dataset.lib; return k.startsWith('pl') ? go({ name: 'playlist', id: Number(lib.dataset.id) }) : go({ name: k }); }
    const pl = t.closest('[data-pl]'); if (pl && !t.closest('.pop')) return go({ name: 'playlist', id: Number(pl.dataset.pl) });
    const q = t.closest('[data-q]'); if (q) { S.view.q = q.dataset.q; S.view.results = null; $('#q').value = q.dataset.q; return runSearch(q.dataset.q); }
    const tn = t.closest('[data-tune]'); if (tn) { tune(tn.dataset.tune); toast('Tuned in. You’re listening together.'); return; }
    const fd = t.closest('[data-find]');
    if (fd) {
      const p = S.previews[Number(fd.dataset.find)];
      toast(`Finding ${p.title}…`);
      try { const r = await api(`/api/fm/search?q=${encodeURIComponent(`${p.title} ${p.artist}`)}`); if (r.results[0]) playList([r.results[0]]); else toast('Couldn’t find the full song'); } catch (err) { toast(err.message); }
      return;
    }
    const qk = t.closest('[data-quick]');
    if (qk) {
      const item = quickItems()[Number(qk.dataset.quick)]; if (!item) return;
      if (t.closest('[data-qplay]') && item.list?.length) return playList(item.list, 0, { shuffled: item.k === 'liked' });
      if (item.k === 'mix') return openMix(item.i);
      if (item.k === 'pl') return go({ name: 'playlist', id: item.id });
      return go({ name: item.k });
    }
    const mx = t.closest('[data-mix]'); if (mx) return openMix(Number(mx.dataset.mix), !!t.closest('.play'));
    const ar = t.closest('[data-artist]'); if (ar) { const a2 = S.home.artists[Number(ar.dataset.artist)]; return go({ name: 'artist', artist: a2.name }); }
    const pk = t.closest('[data-pick]'); if (pk) return playList(S.topOrder || S.home.top, Number(pk.dataset.pick));
    const row = t.closest('[data-row][data-i]');
    if (row && !t.closest('.ib')) {
      const list = rowList(row.dataset.row); if (!list) return;
      const i = Number(row.dataset.i);
      if (row.dataset.row === 'search' && S.view.name === 'search') return playList([list[i]]); // autoplay radio continues from here
      return playList(list, i);
    }

    const act = t.closest('[data-act]'); if (!act) return;
    const c = S._coll;
    switch (act.dataset.act) {
      case 'toggle': return togglePlay();
      case 'next': return ctl('next');
      case 'prev': return ctl('prev');
      case 'repeat': S.repeat1 = !S.repeat1; toast(S.repeat1 ? 'Repeating this song' : 'Repeat off'); renderBar(); renderNp(); return;
      case 'shuffleq': { const qq = S.st?.queue || []; if (qq.length < 2) return toast('Add more songs to shuffle'); ctl('clear'); setTimeout(() => send({ t: 'fm.enqueue', key: S.key, tracks: shuffle(qq).map(slim) }), 80); return toast('Queue shuffled'); }
      case 'queue': return setPanel('queue');
      case 'lyrics': return setPanel('lyrics');
      case 'closepanel': S.panel = null; store.set('panel', null); renderPanel(); renderBar(); return;
      case 'clearq': return ctl('clear');
      case 'autoplay': return ctl('radio', { on: !S.st?.radio });
      case 'fx': return fxMenu(act);
      case 'mute': S.muted = !S.muted; if (audio) audio.volume = S.muted ? 0 : S.vol / 100; renderVol(); return;
      case 'np': return openNp();
      case 'npmenu': if (S.st?.current) trackMenu(act, S.st.current); return;
      case 'leave': return tune('me');
      case 'back': return back();
      case 'fwd': return forward();
      case 'newpl': return newPlaylist();
      case 'import': return importPlaylist();
      case 'reshuffle': {
        S.topOrder = shuffle(S.home.top);
        const box = $('#picks'); box.classList.remove('shuffle-anim'); void box.offsetWidth; box.innerHTML = picksHTML(S.topOrder); box.classList.add('shuffle-anim'); markPlaying();
        return;
      }
      case 'playtop': return playList(S.topOrder || S.home.top, 0);
      case 'reseed': return renderRecs(true);
      case 'playrecs': return Array.isArray(S.recs) && playList(S.recs, 0);
      case 'discover': $('#recSec')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return renderRecs(true);
      case 'shuffleall': { const h = S.home; const all = [...new Map([...(h.favorites || []), ...(h.top || []), ...(h.recent || [])].map((x) => [x.id, x])).values()]; return all.length ? (playList(all, 0, { shuffled: true }), toast('Shuffling your music')) : toast('Play or like a few songs first'); }
      case 'morefinds': S.previews = null; return renderPreviews();
      case 'cplay': return c && playList(c.tracks, 0);
      case 'cshuffle': return c && playList(c.tracks, 0, { shuffled: true });
      case 'cqueue': return c && enqueue(c.tracks);
      case 'artistradio': return c && go({ name: 'mix', seed: c.tracks[0], title: `${c.title} Radio`, sub: `${c.title} and artists like them`, cover: c.cov });
      case 'sync': try { toast('Refreshing…'); await api(`/api/fm/playlists/${c.playlist}/sync`, { method: 'POST' }); toast('Up to date'); refreshLib(); loadCollection(); } catch (err) { toast(err.message); } return;
      case 'delpl': if (!confirmDelete(c.title)) return; try { await api(`/api/fm/playlists/${c.playlist}`, { method: 'DELETE' }); toast('Playlist deleted'); await refreshLib(); go({ name: 'library' }, { replace: true }); } catch (err) { toast(err.message); } return;
    }
  });
  function confirmDelete(name) { return window.confirm(`Delete “${name}”? This can’t be undone.`); }

  function quickItems() {
    const h = S.home || {}, mixes = (h.artists || []).filter((a) => a.seed).slice(0, 6);
    return [
      { k: 'liked', list: h.favorites },
      ...(h.onRepeat?.length ? [{ k: 'repeat', list: h.onRepeat }] : []),
      ...(h.top?.length ? [{ k: 'top', list: h.top }] : []),
      ...mixes.slice(0, 2).map((a, i) => ({ k: 'mix', i })),
      ...S.playlists.slice(0, 3).map((p) => ({ k: 'pl', id: p.id })),
      ...(h.recent?.length ? [{ k: 'recent', list: h.recent }] : []),
    ].slice(0, 8);
  }
  function openMix(i, autoplay) {
    const a = (S.home.artists || []).filter((x) => x.seed)[i]; if (!a) return;
    const seed = findTrack(a.seed) || { id: a.seed, title: a.name, artist: a.name };
    go({ name: 'mix', seed, title: `${a.name} Mix`, sub: `${a.name} and songs like theirs`, cover: a.art, autoplay });
  }
  function findTrack(id) {
    const h = S.home || {};
    const pools = [S.st?.current ? [S.st.current] : [], S.st?.queue || [], S._coll?.tracks || [], ...Object.values(S._rows || {}), h.favorites || [], h.top || [], h.recent || [], h.onRepeat || [], h.jumpBack || [], Array.isArray(S.recs) ? S.recs : []];
    for (const p of pools) { const t = (p || []).find((x) => x && x.id === id); if (t) return t; }
    return null;
  }

  // search input
  let sT;
  document.addEventListener('input', (e) => {
    if (e.target.id !== 'q') return;
    clearTimeout(sT); const v = e.target.value;
    sT = setTimeout(() => runSearch(v), /^https?:/.test(v) ? 50 : 500);
  });
  document.addEventListener('keydown', (e) => {
    if (e.target.id === 'q' && e.key === 'Enter') { clearTimeout(sT); runSearch(e.target.value); return; }
    if (e.target.closest('input, textarea')) return;
    if (e.key === 'Escape') { if (popEl) return closePop(); if ($('.modal-bg')) return $('.modal-bg').remove(); if (S.np) return openNp(false); }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === ' ') { e.preventDefault(); togglePlay(); }
    else if (e.key === 'ArrowRight' && e.shiftKey) ctl('next');
    else if (e.key === 'ArrowLeft' && e.shiftKey) ctl('prev');
    else if (e.key === 'ArrowRight') ctl('seek', { pos: position() + 10 });
    else if (e.key === 'ArrowLeft') ctl('seek', { pos: Math.max(0, position() - 10) });
    else if (e.key === 'ArrowUp') { e.preventDefault(); setVol(Math.min(100, S.vol + 5)); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setVol(Math.max(0, S.vol - 5)); }
    else if (k === 'l' && S.st?.current) like(S.st.current);
    else if (k === 'f') openNp();
    else if (k === 'q') setPanel('queue');
    else if (k === 'y') setPanel('lyrics');
    else if (k === 'm') { S.muted = !S.muted; if (audio) audio.volume = S.muted ? 0 : S.vol / 100; renderVol(); }
    else if (k === '/') { e.preventDefault(); go({ name: 'search' }); }
  });

  // ------------------------------------------------------------------ people (for "friends listening")
  async function loadPeople() {
    for (const t of S.teams.slice(0, 12)) {
      try {
        const b = await api(`/api/teams/${t.id}`);
        for (const u of b.members || []) S.people.set(u.id, u);
        for (const c of b.channels || []) S.channels.set(c.id, c);
      } catch {}
    }
    if (S.view.name === 'home') renderFriends();
  }

  // ------------------------------------------------------------------ boot
  function gate() {
    document.body.innerHTML = `<div class="gate"><div><img src="/assets/logo-mark.svg" alt=""><h1>Hack <span>Premium</span></h1>
      <p>Your music, your crew’s frequencies, lyrics and mixes. In one OLED-black tab.</p>
      <div class="btns"><a class="btn" href="/signup">Sign up free</a><a class="btn ghost" href="/login">Sign in</a></div></div></div>`;
  }
  async function boot() {
    let me;
    try { me = await api('/api/me'); } catch (e) { if (e.status === 401) return gate(); $('#main').innerHTML = `<div class="empty"><h3>Can’t reach Hack Yap</h3><p>${esc(e.message)}</p></div>`; return; }
    S.me = me.user; S.teams = me.teams || [];
    try { S.home = await api('/api/fm/home'); } catch { S.home = { favorites: [], top: [], onRepeat: [], recent: [], jumpBack: [], artists: [], playlists: [], stats: {} }; }
    S.liked = new Set(S.home.likedIds || []); S.playlists = S.home.playlists || [];
    render(); renderBar(); renderPanel();
    connect(); loadPeople();
    // first user gesture unlocks audio (browsers block autoplay)
    const first = (e) => { if (e.target.closest?.('[data-act="toggle"]')) return; unlock(); document.removeEventListener('pointerdown', first); document.removeEventListener('keydown', first); };
    document.addEventListener('pointerdown', first); document.addEventListener('keydown', first);
    // refresh home stats every few minutes so top songs stay current
    setInterval(async () => { try { const h = await api('/api/fm/home'); S.home = h; S.liked = new Set(h.likedIds || []); if (S.view.name === 'home' && !document.hidden && $('#main').scrollTop < 50) { S.topOrder = null; render(); } } catch {} }, 5 * 60 * 1000);
  }
  boot();
})();
