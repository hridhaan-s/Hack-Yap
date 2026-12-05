'use strict';
/* Frequency: the music side of the app.
   Loaded before app.js; uses app.js globals (S, send, api, $, $$, esc, icon, avatar, toast, store, user, channel, serverNow, clock)
   at call time. app.js calls FM.init(), FM.onEvent(), FM.onConnect(), FM.navHTML(), FM.channelCardHTML(). */

const FM = {
  key: null,            // the frequency we're tuned to ("u:12" or "c:5")
  st: null,             // its synced state from the server
  onair: new Map(),     // key -> summary of every live frequency we can see
  liked: new Set(),
  lib: null,
  open: false,          // Frequency page visible in the main area
  tab: 'foryou',        // foryou | library | search | playlist
  results: [], query: '', searching: false, playlist: null,
  np: false, npTab: 'lyrics',
  lyrics: { id: null, data: null },
  fx: { reverb: 0, bass: 0, eightD: false, preset: 'normal' },
  vol: 80,
  audio: null, ctx: null, n: null,
  needTap: false,

  // ================================================================ setup
  init() {
    Object.assign(ICONS, {
      wave: '<path d="M2 12h2M6 8v8M10 5v14M14 8v8M18 10v4M22 12h-2"/>',
      heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>',
      heartFill: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z" fill="currentColor"/>',
      prev: '<path d="M20 5v14l-8-7zM12 5v14l-8-7z" fill="currentColor" stroke="none"/>',
      queue: '<path d="M3 6h13M3 12h13M3 18h8M17 15l4 3-4 3z"/>',
      quote: '<path d="M4 6h16M4 10h16M4 14h10M4 18h7"/>',
      sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
      radio: '<circle cx="12" cy="12" r="2"/><path d="M16.2 7.8a6 6 0 0 1 0 8.4M7.8 16.2a6 6 0 0 1 0-8.4M19 5a10 10 0 0 1 0 14M5 19A10 10 0 0 1 5 5"/>',
      down: '<path d="m6 9 6 6 6-6"/>',
      dots: '<circle cx="5" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="19" cy="12" r="1.3" fill="currentColor"/>',
      next1: '<path d="M5 12h14M13 6l6 6-6 6"/>',
      list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
      sync: '<path d="M21 12a9 9 0 0 1-15.5 6.2M3 12a9 9 0 0 1 15.5-6.2"/><path d="M21 4v5h-5M3 20v-5h5"/>',
      shuffle: '<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>',
      importPl: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
      pencil: '<path d="M17 3a2.8 2.8 0 0 1 4 4L7.5 20.5 2 22l1.5-5.5z"/>',
      trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>',
      ext: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    });
    this.fx = { ...this.fx, ...store.get('fx', {}) };
    this.vol = store.get('fmvol', 80);
    this.loadLibrary();
    setInterval(() => this.sync(), 1500);
    setInterval(() => this.tick(), 250);
    document.addEventListener('keydown', (e) => {
      if (e.target.closest('input, textarea')) return;
      if (e.key === ' ' && (this.open || this.np) && this.st?.current) { e.preventDefault(); this.toggle(); }
      if (e.key === 'Escape' && $('#fmPrev')) this.closePreviews();
      else if (e.key === 'Escape' && this.np) this.setNP(false);
    });
  },

  onConnect() {
    send({ t: 'fm.onair.list' });
    if (!this.key) this.key = store.get('fmkey', null); // stay tuned across reloads
    if (this.key) send({ t: 'fm.tune', key: this.key, quiet: true });
  },

  onEvent(m) {
    if (m.t === 'fm.state') {
      const prevId = this.st?.current?.id, prevKey = this.st?.key;
      S.offset = m.state.serverNow - Date.now();
      this.st = m.state; this.key = m.state.key;
      if (this.open && this.tab === 'playlist' && prevKey !== m.state.key) this.renderView(); // "Play" vs "Play for everyone"
      if (m.state.current?.id !== prevId) this.markPlaying();
      this.onair.set(m.state.key, { ...m.state, current: m.state.current });
      if (m.state.current?.id !== prevId) { this.lyrics = { id: null, data: null }; if (this.np) this.loadLyrics(); }
      this.sync(); this.renderBar(); this.renderNP(); this.renderSide();
      if (typeof CallX !== 'undefined') CallX.paintMusic?.();
      if (this.open && this.tab === 'foryou') this.renderView();
    } else if (m.t === 'fm.gone') {
      if (this.key === m.key) this.untune();
    } else if (m.t === 'fm.onair') {
      this.onair.set(m.room.key, m.room);
      this.renderSide(); renderChannels(); renderInspector();
      if (typeof CallX !== 'undefined') CallX.paintMusic?.();
      if (this.open && this.tab === 'foryou') this.renderOnAir();
    } else if (m.t === 'fm.onair.all') {
      this.onair = new Map(m.rooms.map((r) => [r.key, r]));
      this.renderSide(); renderChannels(); renderInspector();
    }
  },

  // ================================================================ labels
  myKey() { return `u:${S.me.id}`; },
  label(key) {
    if (!key) return '';
    if (key === this.myKey()) return 'Your frequency';
    const [k, id] = key.split(':');
    if (k === 'c') { const c = channel(Number(id)); return c?.dm ? `DM with ${c.name}` : `#${c?.name || 'channel'} frequency`; }
    return `${user(Number(id)).name.split(' ')[0]}’s frequency`;
  },
  live(r) { return r && r.current && !r.paused; },
  channelLive(channelId) { return this.live(this.onair.get(`c:${channelId}`)); },

  // ================================================================ actions (all go through the server so everyone stays in sync)
  async ensureTuned() {
    this.unlock();
    if (!this.key) this.tune('me');
  },
  tune(key) {
    this.unlock();
    send({ t: 'fm.tune', key });
    if (key === 'me') key = this.myKey();
    this.key = key; store.set('fmkey', key);
    this.sync(true);
  },
  untune() {
    send({ t: 'fm.untune' });
    this.key = null; this.st = null; store.set('fmkey', null);
    if (this.audio) { this.audio.pause(); this.audio.removeAttribute('src'); delete this.audio.dataset.id; this.audio.load(); }
    this.renderBar(); this.setNP(false); this.renderSide();
  },
  async play(track, queue) {
    await this.ensureTuned();
    send({ t: 'fm.play', key: this.key || 'me', track, ...(queue ? { queue } : {}) });
  },
  async enqueue(track, next) {
    await this.ensureTuned();
    send({ t: 'fm.enqueue', key: this.key || 'me', track, next: !!next });
    toast(next ? 'Playing next' : 'Added to queue');
  },
  ctl(action, extra = {}) { if (this.key) send({ t: 'fm.ctl', key: this.key, action, ...extra }); },
  toggle() {
    if (this.needTap) { this.unlock(); return; } // the room is already playing; this tap just unblocks audio here
    this.unlock(); if (this.st?.current) this.ctl(this.st.paused ? 'play' : 'pause');
  },
  /** Is the frequency we're on shared with others (a channel, or a friend's)? */
  shared() { return !!this.key && this.key !== this.myKey(); },
  phone() { return matchMedia('(max-width: 640px)').matches; },
  ago(ts) {
    if (!ts) return 'never';
    const s = Math.max(0, (serverNow() - ts) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    return `${Math.floor(s / 86400)}d ago`;
  },
  /** Mirrors the server's playlistUrl(): YouTube/YT Music playlists + albums, SoundCloud sets and likes. */
  isPlaylistLink(q) {
    let u; try { u = new URL(String(q).trim()); } catch { return false; }
    const h = u.hostname.toLowerCase();
    if (/(^|\.)soundcloud\.com$/.test(h)) return /^\/[\w-]+\/(sets\/[^/]+|likes|tracks|popular-tracks|reposts)\/?/.test(u.pathname);
    if (!/(^|\.)(youtube\.com|youtu\.be)$/.test(h)) return false;
    const list = u.searchParams.get('list') || '';
    if (/^RD/.test(list)) return !!u.searchParams.get('v');
    return /^[\w-]{10,64}$/.test(list) || (/^music\.youtube\.com$/.test(h) && /^\/browse\/[\w-]+$/.test(u.pathname));
  },
  srcOfUrl(u) { return /soundcloud/.test(u || '') ? 'soundcloud' : /music\.youtube/.test(u || '') ? 'ytmusic' : 'youtube'; },
  shuffled(list) { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; },
  /** popMenu, kept inside the viewport on small screens. */
  menu(anchor, html) {
    const m = popMenu(anchor, html, 'below');
    const r = m.getBoundingClientRect();
    if (r.left < 8) m.style.left = '8px';
    if (r.right > innerWidth - 8) m.style.left = Math.max(8, innerWidth - 8 - r.width) + 'px';
    if (r.bottom > innerHeight - 8) m.style.top = Math.max(8, anchor.getBoundingClientRect().top - r.height - 6) + 'px';
    return m;
  },
  /** Play a list from the top on frequency `key` (defaults to whatever we're tuned to). */
  async playList(list, { shuffle = false, key } = {}) {
    if (!list?.length) return;
    const l = shuffle ? this.shuffled(list) : list;
    if (key && key !== this.key) this.tune(key);
    await this.play(l[0], l.slice(1, 200));
    if (this.shared()) toast(`Playing for everyone on ${this.label(this.key)}`);
  },
  async like(track) {
    const r = await api('/api/fm/like', { method: 'POST', body: { track } }).catch((e) => { toast(e.message); return null; });
    if (!r) return;
    r.liked ? this.liked.add(track.id) : this.liked.delete(track.id);
    toast(r.liked ? 'Added to Liked songs' : 'Removed from Liked songs');
    this.renderBar(); this.renderNP();
    this.loadLibrary();
  },
  async loadLibrary() {
    this.lib = await api('/api/fm/library').catch(() => this.lib);
    if (this.lib) this.liked = new Set(this.lib.likes.map((t) => t.id));
    if (this.open && this.tab !== 'search') this.renderView();
  },

  /** Play straight from text: a link or a search ("/music never gonna"). */
  async playQuery(q) {
    toast('Searching…');
    const r = await api(`/api/fm/search?q=${encodeURIComponent(q)}`).catch((e) => { toast(e.message); return null; });
    if (!r || !r.results.length) { if (r) toast('Nothing found'); return; }
    this.play(r.results[0], r.results.length > 1 && /^https?:/.test(q) ? r.results.slice(1) : undefined);
    toast(`Playing ${r.results[0].title}`);
  },

  // ================================================================ audio engine
  unlock() {
    if (!this.audio) {
      const a = new Audio();
      a.preload = 'auto';
      a.volume = this.vol / 100;
      a.addEventListener('loadedmetadata', () => this.sync(true));
      a.addEventListener('ended', () => { if (this.st?.current) this.ctl('ended', { id: this.st.current.id }); });
      a.addEventListener('error', () => {
        if (!a.dataset.id || a.dataset.err === a.dataset.id) return;
        a.dataset.err = a.dataset.id;
        toast('Couldn’t play that one, skipping');
        setTimeout(() => this.ctl('next'), 800);
      });
      this.audio = a;
    }
    if (!this.ctx) {
      try {
        const ctx = new AudioContext();
        const src = ctx.createMediaElementSource(this.audio);
        const bass = ctx.createBiquadFilter(); bass.type = 'lowshelf'; bass.frequency.value = 110;
        const pan = ctx.createStereoPanner();
        const dry = ctx.createGain(), wet = ctx.createGain(), master = ctx.createGain();
        const verb = ctx.createConvolver(); verb.buffer = this.impulse(ctx, 3.2, 2.6);
        src.connect(bass); bass.connect(pan); pan.connect(dry); pan.connect(verb); verb.connect(wet);
        dry.connect(master); wet.connect(master); master.connect(ctx.destination);
        const lfo = ctx.createOscillator(); lfo.frequency.value = 0.13;
        const depth = ctx.createGain(); depth.gain.value = 0;
        lfo.connect(depth); depth.connect(pan.pan); lfo.start();
        this.ctx = ctx; this.n = { bass, pan, dry, wet, master, depth };
        this.applyFx();
      } catch (e) { console.warn('audio graph', e); }
    }
    this.ctx?.resume?.();
    if (this.needTap) { this.needTap = false; this.sync(true); this.renderBar(); }
  },
  impulse(ctx, seconds, decay) {
    const len = ctx.sampleRate * seconds, buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  },
  applyFx() {
    if (!this.n) return;
    const t = this.ctx.currentTime, f = this.fx;
    this.n.bass.gain.setTargetAtTime(f.bass, t, 0.05);
    const w = f.reverb / 100;
    this.n.wet.gain.setTargetAtTime(w * 0.9, t, 0.05);
    this.n.dry.gain.setTargetAtTime(1 - w * 0.35, t, 0.05);
    this.n.depth.gain.setTargetAtTime(f.eightD ? 0.9 : 0, t, 0.1);
    store.set('fx', f);
  },
  expected() {
    const s = this.st; if (!s) return 0;
    return s.paused ? s.pausedPos : ((serverNow() - s.startedAt) / 1000) * s.rate;
  },
  sync(force) {
    const s = this.st, a = this.audio;
    if (!a) return;
    if (!s || !s.current) { if (!a.paused) a.pause(); return; }
    if (a.dataset.id !== s.current.id) {
      a.dataset.id = s.current.id;
      a.src = `/api/fm/stream/${encodeURIComponent(s.current.id)}`;
      a.load();
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({ title: s.current.title, artist: s.current.artist, artwork: s.current.art ? [{ src: s.current.art, sizes: '512x512' }] : [] });
        for (const [k, fn] of [['play', () => this.ctl('play')], ['pause', () => this.ctl('pause')], ['nexttrack', () => this.ctl('next')], ['previoustrack', () => this.ctl('prev')]]) {
          try { navigator.mediaSession.setActionHandler(k, fn); } catch {}
        }
      }
    }
    a.preservesPitch = false; a.mozPreservesPitch = false; a.webkitPreservesPitch = false;
    if (a.playbackRate !== s.rate) a.playbackRate = s.rate;
    if (a.readyState >= 1) {
      const want = this.expected();
      const dur = a.duration || s.current.duration || Infinity;
      if ((force || Math.abs(a.currentTime - want) > 1.5) && want < dur - 0.5) { try { a.currentTime = want; } catch {} }
    }
    if (s.paused) { if (!a.paused) a.pause(); }
    else if (a.paused && a.readyState >= 1) {
      a.play().then(() => { this.needTap = false; }).catch(() => { if (!this.needTap) { this.needTap = true; this.renderBar(); } });
    }
  },
  setVolume(v) { this.vol = v; store.set('fmvol', v); if (this.audio) this.audio.volume = v / 100; },

  // ================================================================ tick: progress bars + lyric highlight
  tick() {
    const s = this.st; if (!s?.current) return;
    const pos = this.audio && this.audio.readyState >= 1 && !this.audio.paused ? this.audio.currentTime : this.expected();
    const dur = (this.audio && isFinite(this.audio.duration) && this.audio.duration) || s.current.duration || 0;
    for (const el of $$('[data-fm-fill]')) el.style.width = dur ? `${Math.min(100, (pos / dur) * 100)}%` : '0%';
    for (const el of $$('[data-fm-now]')) el.textContent = clock(pos);
    for (const el of $$('[data-fm-dur]')) el.textContent = dur ? clock(dur) : '–:––';
    const lines = this.lyrics.data?.synced;
    if (lines && this.np && this.npTab === 'lyrics') {
      let i = -1; for (let k = 0; k < lines.length; k++) { if (lines[k].t <= pos + 0.25) i = k; else break; }
      const box = $('#fmLyr'); if (!box) return;
      if (box.dataset.i !== String(i)) {
        box.dataset.i = i;
        $$('.lyr', box).forEach((el, k) => { el.classList.toggle('on', k === i); el.classList.toggle('past', k < i); });
        const on = $$('.lyr', box)[i];
        if (on && !box.matches(':hover')) box.scrollTo({ top: on.offsetTop - box.clientHeight * 0.38, behavior: 'smooth' });
      }
    }
  },

  // ================================================================ pieces of HTML
  art(t, cls = '') { return `<span class="fm-art ${cls}" style="${t?.art ? `background-image:url('${esc(t.art)}')` : ''}"></span>`; },
  srcBadge(src) { return `<span class="fm-src fm-src-${esc(src)}">${({ ytmusic: 'YT Music', youtube: 'YouTube', soundcloud: 'SoundCloud' })[src] || esc(src)}</span>`; },
  row(t, i, ctx) {
    return `<div class="fm-row ${this.st?.current?.id === t.id ? 'playing' : ''}" data-i="${i}" data-ctx="${ctx}" data-id="${esc(t.id)}">
      <span class="fm-num">${this.st?.current?.id === t.id ? icon('wave', 14) : i + 1}</span>
      ${this.art(t)}
      <div class="fm-meta"><b>${esc(t.title)}</b><span>${esc(t.artist || 'Unknown artist')} ${this.srcBadge(t.src)}</span></div>
      <span class="fm-dur">${t.duration ? clock(t.duration) : ''}</span>
      <div class="fm-acts">
        <button class="icon-btn" data-a="like" title="Like">${icon(this.liked.has(t.id) ? 'heartFill' : 'heart', 16)}</button>
        <button class="icon-btn" data-a="next" title="Play next">${icon('next1', 16)}</button>
        <button class="icon-btn" data-a="queue" title="Add to queue">${icon('queue', 16)}</button>
        <button class="icon-btn" data-a="more" title="More">${icon('dots', 16)}</button>
      </div>
    </div>`;
  },
  markPlaying() {
    const id = this.st?.current?.id;
    $$('.fm-row[data-id]').forEach((el) => {
      const on = el.dataset.id === id;
      if (on === el.classList.contains('playing')) return;
      el.classList.toggle('playing', on);
      $('.fm-num', el).innerHTML = on ? icon('wave', 14) : String(Number(el.dataset.i) + 1);
    });
  },
  wireRows(root, lists) {
    $$('.fm-row', root).forEach((el) => {
      const list = lists[el.dataset.ctx] || [];
      const t = list[Number(el.dataset.i)]; if (!t) return;
      el.onclick = (e) => {
        const a = e.target.closest('[data-a]')?.dataset.a;
        if (a === 'like') return this.like(t);
        if (a === 'next') return this.enqueue(t, true);
        if (a === 'queue') return this.enqueue(t, false);
        if (a === 'more') return this.trackMenu(e.target.closest('[data-a]'), t, el.dataset.ctx);
        // click a row: play it; in lists (liked, playlist) the rest becomes the queue
        const rest = el.dataset.ctx === 'search' ? undefined : list.slice(Number(el.dataset.i) + 1);
        this.play(t, rest);
      };
    });
  },
  trackMenu(anchor, t, ctx) {
    const pls = (this.lib?.playlists || []).filter((p) => !(ctx === 'pl' && p.id === this.playlist?.id));
    const inPl = ctx === 'pl' && this.playlist;
    const m = this.menu(anchor, `
      ${this.phone() ? `<div class="mi" data-a="next">${icon('next1', 16)} Play next</div><div class="mi" data-a="queue">${icon('queue', 16)} Add to queue</div>` : ''}
      ${S.channel && channel(S.channel) ? `<div class="mi" data-a="share">${icon('send', 16)} Share to #${esc(channel(S.channel).name)}</div>` : ''}
      <div class="mi" data-a="radio">${icon('radio', 16)} Start radio from this</div><hr>
      ${pls.map((p) => `<div class="mi" data-pl="${p.id}">${icon('list', 16)} Add to ${esc(p.name)}</div>`).join('')}
      <div class="mi" data-a="newpl">${icon('plus', 16)} New playlist…</div>
      ${inPl ? `<hr><div class="mi danger" data-a="unpl">${icon('trash', 16)} Remove from ${esc(this.playlist.name)}</div>` : ''}`);
    m.onclick = async (e) => {
      const el = e.target.closest('[data-a],[data-pl]'); if (!el) return;
      m.remove();
      if (el.dataset.a === 'next') return this.enqueue(t, true);
      if (el.dataset.a === 'queue') return this.enqueue(t, false);
      if (el.dataset.a === 'unpl') {
        const id = this.playlist.id;
        await api(`/api/fm/playlists/${id}/tracks?track=${encodeURIComponent(t.id)}`, { method: 'DELETE' }).catch((x) => toast(x.message));
        if (this.playlist?.id === id) this.playlist.tracks = this.playlist.tracks.filter((x) => x.id !== t.id);
        toast('Removed from playlist'); this.loadLibrary(); if (this.open && this.tab === 'playlist') this.renderView();
        return;
      }
      if (el.dataset.pl) { await api(`/api/fm/playlists/${el.dataset.pl}/tracks`, { method: 'POST', body: { track: t } }); toast('Added to playlist'); this.loadLibrary(); return; }
      if (el.dataset.a === 'share') send({ t: 'msg', channelId: S.channel, body: `Now playing: ${t.title} · ${t.artist}\n${t.url}`, nonce: 'fm' + Date.now() });
      if (el.dataset.a === 'radio') { const r = await api(`/api/fm/radio/${encodeURIComponent(t.id)}`).catch(() => null); this.play(t, r?.results || []); toast('Radio started'); }
      if (el.dataset.a === 'newpl') this.newPlaylist(t);
    };
  },
  newPlaylist(t) {
    sheet(`<h3>New playlist</h3><p class="sub">Give it a name.</p>
      <form id="f"><input class="input" id="n" maxlength="60" placeholder="3am debugging"><div class="err" id="err"></div>
      <div class="row"><button type="button" class="btn btn-secondary" data-close>Cancel</button><button class="btn btn-primary">Create</button></div></form>`, (el) => {
      $('#f', el).onsubmit = async (e) => {
        e.preventDefault();
        try {
          const p = await api('/api/fm/playlists', { method: 'POST', body: { name: $('#n', el).value } });
          if (t) await api(`/api/fm/playlists/${p.id}/tracks`, { method: 'POST', body: { track: t } });
          closeScrim(); toast(`Created ${p.name}`); this.loadLibrary();
        } catch (x) { $('#err', el).textContent = x.message; }
      };
    });
  },

  // ================================================================ sidebar bits (called by app.js)
  navHTML() {
    return `<button class="ch fm-nav ${this.open ? 'active' : ''}" id="fmNav"><span class="hash">${icon('wave', 15)}</span><span class="name">Frequency</span>${this.live(this.st) ? '<span class="eq"><i></i><i></i><i></i></span>' : ''}</button>`;
  },
  renderSide() {
    const nav = $('#fmNavSlot'); if (nav) { nav.innerHTML = this.navHTML(); $('#fmNav').onclick = () => this.show(); }
    const el = $('#onair'); if (!el) return;
    const rooms = [...this.onair.values()].filter((r) => r.kind === 'user' && r.ownerId !== S.me.id && r.current && (!r.paused || r.listeners.length));
    el.innerHTML = rooms.length ? `<div class="side-sec">On air</div>` + rooms.map((r) => {
      const u = user(r.ownerId);
      return `<button class="onair ${this.key === r.key ? 'tuned' : ''}" data-key="${r.key}" title="Tune into ${esc(u.name)}">
        <span style="position:relative">${avatar(u)}${!r.paused ? '<span class="eq mini"><i></i><i></i><i></i></span>' : ''}</span>
        <div><b>${esc(u.name.split(' ')[0])}</b><span>${esc(r.current.title)}</span></div>
        ${r.listeners.length > 1 ? `<small>${r.listeners.length}</small>` : ''}</button>`;
    }).join('') : '';
    $$('.onair', el).forEach((b) => b.onclick = () => { this.tune(b.dataset.key); toast(`Tuned into ${this.label(b.dataset.key)}`); });
  },
  channelCardHTML(c) {
    const key = `c:${c.id}`, r = this.onair.get(key), tuned = this.key === key;
    let h = `<div class="card fm-card"><h4>${icon('wave', 12)} ${c.dm ? 'Listen together' : `#${esc(c.name)} frequency`}</h4>`;
    if (r && r.current) {
      h += `<div class="fm-mini">${this.art(r.current)}<div><b>${esc(r.current.title)}</b><span>${esc(r.current.artist)}</span></div></div>
        <div class="fm-listeners">${(r.listeners || []).map((id) => avatar(user(id))).join('')}<span>${r.listeners?.length || 0} tuned in${r.paused ? ' · paused' : ''}</span></div>`;
    } else h += `<div class="empty">Nobody’s on this frequency yet. Tune in and play something for the whole channel.</div>`;
    h += `<div class="call-ctl"><button class="cbtn green" id="fmChTune" data-key="${key}">${tuned ? `${icon('check', 15)} Tuned in` : `${icon('radio', 15)} ${r?.current ? 'Tune in' : 'Start it'}`}</button></div></div>`;
    return h;
  },
  wireChannelCard() {
    const b = $('#fmChTune'); if (!b) return;
    b.onclick = () => {
      const key = b.dataset.key;
      if (this.key === key) { this.show('search'); return; }
      this.tune(key);
      if (!this.onair.get(key)?.current) this.show('search');
    };
  },

  // ================================================================ player bar
  renderBar() {
    const el = $('#fmBar'); if (!el) return;
    const s = this.st;
    if (!this.key || !s) { el.classList.remove('show'); el.innerHTML = ''; return; }
    el.classList.add('show');
    const t = s.current;
    const others = (s.listeners || []).filter((id) => id !== S.me.id);
    el.innerHTML = `
      <div class="fm-bar-prog"><i data-fm-fill></i></div>
      <div class="fm-bar-left" id="fmBarOpen">
        ${t ? this.art(t, 'lg') : `<span class="fm-art lg empty">${icon('wave', 20)}</span>`}
        <div class="fm-meta"><b>${t ? esc(t.title) : 'Nothing playing'}</b>
          <span class="fm-freq">${icon('radio', 12)} ${esc(this.label(this.key))}${others.length ? ` · ${others.length} tuned in` : ''}</span></div>
        ${t ? `<button class="icon-btn" data-a="like" title="Like">${icon(this.liked.has(t.id) ? 'heartFill' : 'heart', 16)}</button>` : ''}
      </div>
      <div class="fm-bar-mid">
        <div class="fm-ctl">
          <button class="icon-btn" data-a="prev" title="Previous">${icon('prev', 16)}</button>
          <button class="fm-play ${this.needTap ? 'tap' : ''}" data-a="toggle" title="${this.needTap ? 'Tap to listen' : 'Play/Pause'}">${icon(!t || s.paused || this.needTap ? 'play' : 'pause', 18)}</button>
          <button class="icon-btn" data-a="next" title="Next">${icon('skip', 16)}</button>
        </div>
        <div class="fm-scrub-row"><span data-fm-now>0:00</span><div class="fm-scrub" data-scrub><i data-fm-fill></i></div><span data-fm-dur>–:––</span></div>
      </div>
      <div class="fm-bar-right">
        ${this.needTap ? `<button class="btn btn-primary fm-tap" data-a="unlock">${icon('play', 13)} Tap to listen</button>` : ''}
        ${s.rate !== 1 ? `<span class="fm-pill">${s.rate}×</span>` : ''}
        <span class="fm-ppl">${others.slice(0, 4).map((id) => avatar(user(id))).join('')}</span>
        <button class="icon-btn" data-a="lyrics" title="Lyrics">${icon('quote', 17)}</button>
        <button class="icon-btn" data-a="queue" title="Queue">${icon('queue', 17)}</button>
        <button class="icon-btn" data-a="fx" title="Sound">${icon('sliders', 17)}</button>
        <input type="range" class="fm-vol" min="0" max="100" value="${this.vol}" title="Volume">
        <button class="icon-btn" data-a="leave" title="Leave frequency">${icon('x', 16)}</button>
      </div>`;
    el.onclick = (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (!a) {
        // desktop: the left side opens Now Playing; phones: the whole mini-player does (except its controls)
        if (t && (e.target.closest('#fmBarOpen') || (this.phone() && !e.target.closest('[data-scrub], input')))) this.setNP(true);
        return;
      }
      if (a === 'like' && t) this.like(t);
      if (a === 'toggle') this.toggle();
      if (a === 'prev') this.ctl('prev');
      if (a === 'next') this.ctl('next');
      if (a === 'unlock') this.unlock();
      if (a === 'leave') this.untune();
      if (['lyrics', 'queue', 'fx'].includes(a)) { this.npTab = a; this.setNP(true); }
    };
    $('.fm-vol', el).oninput = (e) => this.setVolume(Number(e.target.value));
    this.wireScrub(el);
    this.tick();
  },
  wireScrub(root) {
    $$('[data-scrub]', root).forEach((bar) => bar.onclick = (e) => {
      const r = bar.getBoundingClientRect();
      const dur = (this.audio && isFinite(this.audio.duration) && this.audio.duration) || this.st?.current?.duration;
      if (dur) this.ctl('seek', { pos: ((e.clientX - r.left) / r.width) * dur });
    });
  },

  // ================================================================ now playing
  setNP(open) {
    this.np = open;
    let el = $('#fmNP');
    if (!open) { el?.classList.remove('show'); return; }
    if (!el) { el = document.createElement('div'); el.id = 'fmNP'; el.className = 'fm-np'; document.body.appendChild(el); }
    requestAnimationFrame(() => el.classList.add('show'));
    this.renderNP();
    if (this.npTab === 'lyrics') this.loadLyrics();
  },
  async loadLyrics() {
    const t = this.st?.current; if (!t || this.lyrics.id === t.id) return;
    this.lyrics = { id: t.id, data: null };
    const d = await api(`/api/fm/lyrics/${encodeURIComponent(t.id)}`).catch(() => ({ synced: null, plain: null }));
    if (this.lyrics.id !== t.id) return;
    this.lyrics.data = d;
    if (this.np && this.npTab === 'lyrics') this.renderNP();
  },
  renderNP() {
    const el = $('#fmNP'); if (!el || !this.np) return;
    const s = this.st, t = s?.current;
    if (!t) { el.innerHTML = `<div class="fm-np-empty"><button class="icon-btn fm-np-close" data-a="close">${icon('down', 22)}</button><p>Nothing playing on ${esc(this.label(this.key))}.</p></div>`; el.onclick = (e) => { if (e.target.closest('[data-a=close]')) this.setNP(false); }; return; }
    const others = (s.listeners || []).filter((id) => id !== S.me.id);
    let right = '';
    if (this.npTab === 'lyrics') {
      const d = this.lyrics.data;
      right = !d ? `<div class="fm-np-note">Finding lyrics…</div>`
        : d.synced ? `<div class="fm-lyrics" id="fmLyr">${d.synced.map((l, i) => `<p class="lyr" data-t="${l.t}">${esc(l.line) || '♪'}</p>`).join('')}</div>`
        : d.plain ? `<div class="fm-lyrics plain">${esc(d.plain).replace(/\n/g, '<br>')}</div>`
        : `<div class="fm-np-note">No lyrics for this one. Hum along.</div>`;
    } else if (this.npTab === 'queue') {
      right = `<div class="fm-q-head"><b>Up next</b>
          <button class="fm-chip ${s.radio ? 'on' : ''}" data-a="radio">${icon('radio', 13)} Radio ${s.radio ? 'on' : 'off'}</button>
          ${s.queue.length ? `<button class="fm-chip" data-a="clear">Clear</button>` : ''}</div>
        <div class="fm-q">${s.queue.length ? s.queue.map((q, i) => `<div class="fm-qi">${this.art(q)}<div class="fm-meta"><b>${esc(q.title)}</b><span>${esc(q.artist)}</span></div>
          <button class="icon-btn" data-rm="${i}" title="Remove">${icon('x', 14)}</button></div>`).join('')
          : `<div class="fm-np-note">${s.radio ? 'Queue’s empty, so radio will pick something similar next.' : 'Queue’s empty.'}</div>`}</div>`;
    } else {
      const P = this.presets();
      right = `<div class="fm-fx">
        <div class="fm-presets">${Object.entries(P).map(([k, p]) => `<button class="fm-chip ${this.fx.preset === k ? 'on' : ''}" data-preset="${k}">${p.label}</button>`).join('')}</div>
        <label>Speed <b>${s.rate}×</b><input type="range" min="0.5" max="1.6" step="0.05" value="${s.rate}" data-fx="rate"></label>
        <p class="fm-hint">Speed changes for everyone on ${esc(this.label(this.key))}. Pitch moves with it, like real sped-up edits.</p>
        <label>Reverb <b>${this.fx.reverb}%</b><input type="range" min="0" max="100" value="${this.fx.reverb}" data-fx="reverb"></label>
        <label>Bass <b>${this.fx.bass > 0 ? '+' : ''}${this.fx.bass} dB</b><input type="range" min="-6" max="14" value="${this.fx.bass}" data-fx="bass"></label>
        <label class="fm-switch">8D audio <input type="checkbox" ${this.fx.eightD ? 'checked' : ''} data-fx="eightD"></label>
        <p class="fm-hint">Reverb, bass and 8D only change what you hear.</p></div>`;
    }
    el.innerHTML = `
      <div class="fm-np-bg" style="background-image:url('${esc(t.art)}')"></div>
      <button class="icon-btn fm-np-close" data-a="close" title="Close">${icon('down', 22)}</button>
      <div class="fm-np-grid tab-${this.npTab}">
        <div class="fm-np-left">
          <div class="fm-disc ${s.paused ? '' : 'spin'}"><div class="vinyl" style="--art:url('${esc(t.art)}')"></div>${this.art(t, 'xl')}</div>
          <h2>${esc(t.title)}</h2>
          <p class="fm-np-artist">${esc(t.artist || 'Unknown artist')} ${this.srcBadge(t.src)}</p>
          <p class="fm-freq">${icon('radio', 13)} ${esc(this.label(this.key))} ${others.length ? `· ${others.map((id) => esc(user(id).name.split(' ')[0])).join(', ')} tuned in` : ''}</p>
          <div class="fm-scrub big" data-scrub><i data-fm-fill></i></div>
          <div class="fm-times"><span data-fm-now>0:00</span><span data-fm-dur>–:––</span></div>
          <div class="fm-ctl big">
            <button class="icon-btn" data-a="like">${icon(this.liked.has(t.id) ? 'heartFill' : 'heart', 22)}</button>
            <button class="icon-btn" data-a="prev">${icon('prev', 24)}</button>
            <button class="fm-play big" data-a="toggle">${icon(s.paused || this.needTap ? 'play' : 'pause', 26)}</button>
            <button class="icon-btn" data-a="next">${icon('skip', 24)}</button>
            <button class="icon-btn" data-a="more">${icon('dots', 22)}</button>
          </div>
        </div>
        <div class="fm-np-right">
          <div class="seg fm-tabs">${[['lyrics', 'Lyrics'], ['queue', 'Up next'], ['fx', 'Sound']].map(([k, l]) => `<button class="${this.npTab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}</div>
          <div class="fm-np-pane">${right}</div>
        </div>
      </div>`;
    el.onclick = (e) => {
      const tab = e.target.closest('[data-tab]')?.dataset.tab;
      if (tab) { this.npTab = tab; this.renderNP(); if (tab === 'lyrics') this.loadLyrics(); return; }
      const line = e.target.closest('.lyr'); if (line) { this.ctl('seek', { pos: Number(line.dataset.t) }); return; }
      const rm = e.target.closest('[data-rm]'); if (rm) { this.ctl('remove', { index: Number(rm.dataset.rm) }); return; }
      const pr = e.target.closest('[data-preset]'); if (pr) { this.setPreset(pr.dataset.preset); return; }
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'close') this.setNP(false);
      if (a === 'toggle') this.toggle();
      if (a === 'prev') this.ctl('prev');
      if (a === 'next') this.ctl('next');
      if (a === 'like') this.like(t);
      if (a === 'more') this.trackMenu(e.target.closest('[data-a]'), t);
      if (a === 'radio') this.ctl('radio', { on: !s.radio });
      if (a === 'clear') this.ctl('clear');
    };
    $$('[data-fx]', el).forEach((inp) => {
      const k = inp.dataset.fx;
      if (k === 'rate') {
        inp.oninput = () => { inp.previousElementSibling.textContent = `${inp.value}×`; };
        inp.onchange = () => { this.fx.preset = 'custom'; this.ctl('rate', { rate: Number(inp.value) }); };
      } else if (k === 'eightD') {
        inp.onchange = () => { this.unlock(); this.fx.eightD = inp.checked; this.fx.preset = 'custom'; this.applyFx(); };
      } else {
        inp.oninput = () => {
          this.unlock();
          this.fx[k] = Number(inp.value); this.fx.preset = 'custom';
          inp.previousElementSibling.textContent = k === 'bass' ? `${this.fx.bass > 0 ? '+' : ''}${this.fx.bass} dB` : `${this.fx.reverb}%`;
          this.applyFx();
        };
      }
    });
    this.wireScrub(el);
    this.tick();
  },
  presets() {
    return {
      normal: { label: 'Normal', rate: 1, reverb: 0, bass: 0, eightD: false },
      sped: { label: 'Sped up', rate: 1.25, reverb: 0, bass: 0, eightD: false },
      nightcore: { label: 'Nightcore', rate: 1.35, reverb: 8, bass: 3, eightD: false },
      slowed: { label: 'Slowed + reverb', rate: 0.85, reverb: 55, bass: 2, eightD: false },
      bass: { label: 'Bass boosted', rate: 1, reverb: 0, bass: 11, eightD: false },
      eight: { label: '8D', rate: 1, reverb: 25, bass: 2, eightD: true },
    };
  },
  setPreset(k) {
    const p = this.presets()[k]; if (!p) return;
    this.unlock();
    this.fx = { reverb: p.reverb, bass: p.bass, eightD: p.eightD, preset: k };
    this.applyFx();
    if (this.st && this.st.rate !== p.rate) this.ctl('rate', { rate: p.rate });
    this.renderNP();
    toast(`${p.label}${p.rate !== 1 ? ` · ${p.rate}× for everyone tuned in` : ''}`);
  },

  // ================================================================ the Frequency page
  show(tab) {
    this.open = true;
    if (tab) this.tab = tab;
    $('.main').classList.add('fm-mode');
    S.channel && renderChannels();
    this.renderSide();
    this.renderView();
    if (this.tab === 'search') setTimeout(() => $('#fmQ')?.focus(), 50);
    if (this.tab === 'foryou') this.loadLibrary();
  },
  hide() {
    if (!this.open) return;
    this.open = false;
    $('.main')?.classList.remove('fm-mode');
    this.renderSide();
  },
  renderView() {
    const el = $('#fm'); if (!el || !this.open) return;
    const tuned = this.key ? this.label(this.key) : 'not tuned in';
    el.innerHTML = `
      <div class="fm-top">
        <button class="icon-btn menu-toggle" onclick="document.getElementById('app').classList.toggle('nav-open')">${icon('menu')}</button>
        <h1>Frequency</h1>
        <span class="fm-status ${this.live(this.st) ? 'live' : ''}">${this.live(this.st) ? '<span class="eq mini"><i></i><i></i><i></i></span>' : icon('radio', 13)} ${esc(tuned)}</span>
        <a class="fm-premium" href="/music" title="Open the full-screen music player">${icon('headphones', 14)}Hack Premium</a>
      </div>
      <form class="fm-search" id="fmSearch">${icon('search', 17)}
        <input id="fmQ" placeholder="Songs, artists, or paste a link or playlist" value="${esc(this.query)}" autocomplete="off" enterkeyhint="search">
        ${this.searching ? '<span class="fm-spin"></span>' : '<span class="kbd">Enter</span>'}
      </form>
      <div class="fm-tabbar">
        ${[['foryou', 'For you'], ['library', 'Library']].map(([k, l]) => `<button class="fm-chip ${this.tab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}
        ${this.results.length || this.tab === 'search' ? `<button class="fm-chip ${this.tab === 'search' ? 'on' : ''}" data-tab="search">Results</button>` : ''}
      </div>
      <div class="fm-body" id="fmBody"></div>`;
    $('#fmSearch').onsubmit = (e) => { e.preventDefault(); this.search($('#fmQ').value); };
    $$('[data-tab]', el).forEach((b) => b.onclick = () => { this.tab = b.dataset.tab; this.renderView(); });
    const body = $('#fmBody');
    if (this.tab === 'search') this.renderResults(body);
    else if (this.tab === 'library') this.renderLibrary(body);
    else if (this.tab === 'playlist') this.renderPlaylist(body);
    else this.renderForYou(body);
  },
  async search(q) {
    q = q.trim(); if (!q) return;
    this.query = q; this.searching = true; this.tab = 'search'; this.results = [];
    this.renderView();
    try { this.results = (await api(`/api/fm/search?q=${encodeURIComponent(q)}`)).results; }
    catch (e) { toast(e.message); this.results = []; }
    this.searching = false;
    if (this.open) this.renderView();
  },
  renderResults(body) {
    const pl = this.isPlaylistLink(this.query);
    const banner = pl ? `<div class="fm-plbanner">
        <span class="fm-plbanner-ic">${icon('list', 20)}</span>
        <div><b>That’s a playlist</b><span>${this.srcBadge(this.srcOfUrl(this.query))} Import it into your library and keep it synced.</span></div>
        <button class="btn btn-primary" id="fmImpQ" ${this.importing ? 'disabled' : ''}>${this.importing ? '<span class="fm-spin"></span> Importing…' : `${icon('importPl', 14)} Import as playlist`}</button>
      </div>` : '';
    const wireBanner = () => { const b = $('#fmImpQ'); if (b) b.onclick = () => this.importPlaylist(this.query); };
    if (this.searching) { body.innerHTML = banner + `<div class="fm-loading">${Array.from({ length: 6 }, () => '<div class="fm-skel"></div>').join('')}</div>`; return wireBanner(); }
    if (!this.results.length) { body.innerHTML = banner + `<div class="fm-empty">${this.query ? (pl ? 'Couldn’t preview the tracks here, but you can still try importing it.' : 'Nothing found. Try another search or paste a link.') : 'Search for anything.'}</div>`; return wireBanner(); }
    body.innerHTML = banner + `${pl ? `<h3 class="fm-h">In this playlist <button class="fm-link" id="fmPlayRes">${icon('play', 12)} Play all</button></h3>` : ''}<div class="fm-list">${this.results.map((t, i) => this.row(t, i, pl ? 'searchpl' : 'search')).join('')}</div>`;
    wireBanner();
    $('#fmPlayRes') && ($('#fmPlayRes').onclick = () => this.playList(this.results));
    this.wireRows(body, { search: this.results, searchpl: this.results });
  },
  /** Import a playlist link into the library. Resolves to the new playlist (or null). */
  async importPlaylist(url) {
    if (this.importing) return null;
    this.importing = true;
    if (this.open && this.tab === 'search') this.renderView();
    toast('Importing playlist… big ones can take a minute');
    let r = null;
    try {
      r = await api('/api/fm/playlists/import', { method: 'POST', body: { url } });
      toast(`Imported ${r.name} · ${r.count} songs`);
    } catch (e) { toast(e.message, 4500); }
    this.importing = false;
    await this.loadLibrary();
    if (r) await this.openPlaylist(r.id);
    else if (this.open && this.tab === 'search') this.renderView();
    return r;
  },
  importSheet() {
    sheet(`<h3>Import a playlist</h3>
      <p class="sub">Paste a playlist link. It stays linked to the original, so you can sync it whenever it changes.</p>
      <form id="f" class="fm-imp">
        <input class="input" id="u" type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://music.youtube.com/playlist?list=…">
        <div class="fm-imp-srcs">${this.srcBadge('ytmusic')} playlists &amp; albums ${this.srcBadge('youtube')} playlists ${this.srcBadge('soundcloud')} sets &amp; likes</div>
        <div class="err" id="err"></div>
        <div class="row"><button type="button" class="btn btn-secondary" data-close>Cancel</button><button class="btn btn-primary" id="go">${icon('importPl', 14)} Import</button></div>
      </form>`, (el) => {
      const inp = $('#u', el), go = $('#go', el), err = $('#err', el);
      inp.oninput = () => { err.textContent = ''; };
      $('#f', el).onsubmit = async (e) => {
        e.preventDefault();
        const url = inp.value.trim();
        if (!this.isPlaylistLink(url)) { err.textContent = 'That doesn’t look like a playlist link. Try a YouTube / YT Music playlist or album, or a SoundCloud set.'; return; }
        go.disabled = true; inp.disabled = true;
        go.innerHTML = '<span class="fm-spin"></span> Importing…';
        err.textContent = '';
        try {
          const r = await api('/api/fm/playlists/import', { method: 'POST', body: { url } });
          closeScrim(); toast(`Imported ${r.name} · ${r.count} songs`);
          await this.loadLibrary(); this.openPlaylist(r.id);
        } catch (x) {
          if (!el.isConnected) return toast(x.message, 4500);
          err.textContent = x.message; go.disabled = false; inp.disabled = false; go.innerHTML = `${icon('importPl', 14)} Import`;
        }
      };
    });
  },
  async openPlaylist(id) {
    const p = await api(`/api/fm/playlists/${id}`).catch((e) => { toast(e.message); return null; });
    if (!p) return;
    this.playlist = p; this.tab = 'playlist';
    if (!this.open) this.show(); else this.renderView();
    $('#fmBody')?.scrollTo(0, 0);
  },
  renderForYou(body) {
    const L = this.lib || { history: [], likes: [] };
    body.innerHTML = `
      <button class="fm-previews" id="fmPrevBtn">
        <span class="stack">${(L.history.slice(0, 3).length ? L.history.slice(0, 3) : [{}, {}, {}]).map((t) => this.art(t)).join('')}</span>
        <span><b>Previews</b><small>15 songs picked for you · 30 s each</small></span>
        <span class="fm-play">${icon('play', 18)}</span>
      </button>
      <div id="fmOnAir"></div>
      ${L.history.length ? `<h3 class="fm-h">Jump back in</h3><div class="fm-grid">${L.history.slice(0, 12).map((t, i) => `<button class="fm-tile" data-h="${i}">${this.art(t, 'sq')}<b>${esc(t.title)}</b><span>${esc(t.artist)}</span></button>`).join('')}</div>` : ''}
      ${L.likes.length ? `<h3 class="fm-h">Liked songs <button class="fm-link" data-go="library">See all</button></h3><div class="fm-list">${L.likes.slice(0, 6).map((t, i) => this.row(t, i, 'likes')).join('')}</div>` : ''}
      ${!L.history.length && !L.likes.length ? `<div class="fm-empty big">${icon('wave', 28)}<b>Start your frequency</b>Search above, paste a link, or tune into a friend who’s on air.</div>` : ''}`;
    $('#fmPrevBtn').onclick = () => this.openPreviews();
    $$('[data-h]', body).forEach((b) => b.onclick = () => this.play(L.history[Number(b.dataset.h)]));
    $$('[data-go]', body).forEach((b) => b.onclick = () => { this.tab = b.dataset.go; this.renderView(); });
    this.wireRows(body, { likes: L.likes });
    this.renderOnAir();
  },
  renderOnAir() {
    const el = $('#fmOnAir'); if (!el) return;
    const rooms = [...this.onair.values()].filter((r) => r.current && (r.kind === 'channel' ? !!channel(r.channelId) : true) && (!r.paused || r.listeners.length));
    if (!rooms.length) { el.innerHTML = ''; return; }
    el.innerHTML = `<h3 class="fm-h">On air now</h3><div class="fm-air">${rooms.map((r) => {
      const who = r.kind === 'channel' ? `<span class="fm-air-ch">#</span><b>${esc(channel(r.channelId)?.name || '')}</b>` : `${avatar(user(r.ownerId))}<b>${r.ownerId === S.me.id ? 'You' : esc(user(r.ownerId).name.split(' ')[0])}</b>`;
      const tuned = this.key === r.key;
      return `<div class="fm-air-card">${this.art(r.current, 'sq')}<div class="fm-air-who">${who}${!r.paused ? '<span class="eq mini"><i></i><i></i><i></i></span>' : ''}</div>
        <div class="fm-meta"><b>${esc(r.current.title)}</b><span>${esc(r.current.artist)} · ${r.listeners.length} tuned in</span></div>
        <button class="btn ${tuned ? 'btn-secondary' : 'btn-primary'} fm-tune" data-key="${r.key}">${tuned ? 'Tuned in' : 'Tune in'}</button></div>`;
    }).join('')}</div>`;
    $$('.fm-tune', el).forEach((b) => b.onclick = () => { if (this.key !== b.dataset.key) { this.tune(b.dataset.key); toast(`Tuned into ${this.label(b.dataset.key)}`); } });
  },
  renderLibrary(body) {
    const L = this.lib || { likes: [], playlists: [] };
    body.innerHTML = `
      <h3 class="fm-h first">Playlists <button class="fm-link" id="fmImpPl2">${icon('importPl', 13)} Import playlist</button></h3>
      <div class="fm-libgrid">
        <button class="fm-pl liked" data-liked>${icon('heartFill', 26)}<b>Liked songs</b><span>${L.likes.length} songs</span></button>
        ${L.playlists.map((p) => `<button class="fm-pl" data-pl="${p.id}">${this.art(p, 'sq')}<b>${esc(p.name)}</b><span>${p.source_url ? `${icon('sync', 11)} ` : ''}${p.count} songs</span></button>`).join('')}
        <button class="fm-pl add" id="fmImpPl">${icon('importPl', 26)}<b>Import playlist</b><span>YouTube, YT Music, SoundCloud</span></button>
        <button class="fm-pl add" id="fmNewPl">${icon('plus', 26)}<b>New playlist</b><span>&nbsp;</span></button>
      </div>
      <h3 class="fm-h">Liked songs ${L.likes.length ? `<button class="fm-link" id="fmPlayLiked">${icon('play', 12)} Play all</button>` : ''}</h3>
      <div class="fm-list">${L.likes.map((t, i) => this.row(t, i, 'likes')).join('') || '<div class="fm-empty">Hit the heart on any song and it lands here.</div>'}</div>`;
    $('#fmNewPl').onclick = () => this.newPlaylist();
    $('#fmImpPl').onclick = $('#fmImpPl2').onclick = () => this.importSheet();
    $('#fmPlayLiked') && ($('#fmPlayLiked').onclick = () => this.play(L.likes[0], L.likes.slice(1)));
    $$('[data-pl]', body).forEach((b) => b.onclick = () => this.openPlaylist(b.dataset.pl));
    $('[data-liked]', body).onclick = () => $('#fmPlayLiked')?.scrollIntoView({ behavior: 'smooth' });
    this.wireRows(body, { likes: L.likes });
  },
  renderPlaylist(body) {
    const p = this.playlist; if (!p) { this.tab = 'library'; return this.renderView(); }
    const shared = this.shared(), ch = S.channel && channel(S.channel), syncing = this.syncingId === p.id;
    const mins = Math.round(p.tracks.reduce((a, t) => a + (t.duration || 0), 0) / 60);
    const len = mins ? ` · ${mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} min`}` : '';
    const has = p.tracks.length > 0;
    body.innerHTML = `
      <button class="fm-back" id="fmPlBack">${icon('chevron', 14)} Library</button>
      <div class="fm-plhead">${this.art(p.tracks[0] || {}, 'xl')}<div class="fm-plinfo">
        <small>${p.source_url ? 'Synced playlist' : 'Playlist'}</small>
        <h2>${esc(p.name)}</h2>
        <span class="fm-plmeta">${p.tracks.length} songs${len}</span>
        ${p.source_url ? `<span class="fm-plsrc">${this.srcBadge(this.srcOfUrl(p.source_url))}
          <a href="${esc(p.source_url)}" target="_blank" rel="noopener noreferrer" title="Open the original">${icon('ext', 12)} Source</a>
          <span class="fm-synced">${syncing ? 'Syncing…' : `Synced ${this.ago(p.synced_at)}`}</span></span>` : ''}
        <div class="fm-plbtns">
          ${has ? `<button class="btn btn-primary" id="fmPlPlay" title="${shared ? `Plays on ${esc(this.label(this.key))} for everyone tuned in` : 'Play'}">${icon('play', 14)} ${shared ? 'Play for everyone' : 'Play'}</button>
          <button class="btn btn-secondary fm-sq" id="fmPlShuf" title="Shuffle play">${icon('shuffle', 15)}<span>Shuffle</span></button>` : ''}
          ${p.source_url ? `<button class="btn btn-secondary fm-sq" id="fmPlSync" ${syncing ? 'disabled' : ''} title="Sync with the original">${syncing ? '<span class="fm-spin"></span>' : icon('sync', 15)}<span>${syncing ? 'Syncing' : 'Sync'}</span></button>` : ''}
          <button class="btn btn-secondary fm-sq fm-icon-only" id="fmPlMore" title="More">${icon('dots', 16)}</button>
        </div>
        ${has && shared ? `<p class="fm-plnote">${icon('radio', 12)} On ${esc(this.label(this.key))} · ${(this.st?.listeners || []).length} tuned in. <button class="fm-link inline" id="fmPlMe">Play just for me</button></p>`
          : has && ch && this.key !== `c:${ch.id}` ? `<p class="fm-plnote">${icon('radio', 12)} <button class="fm-link inline" id="fmPlCh">Play for everyone in #${esc(ch.name)}</button></p>` : ''}
      </div></div>
      <div class="fm-list">${p.tracks.map((t, i) => this.row(t, i, 'pl')).join('') || `<div class="fm-empty">${p.source_url ? 'Nothing here yet. Hit Sync to pull the tracks in.' : 'Empty. Add songs from the ⋯ menu on any track.'}</div>`}</div>`;
    $('#fmPlBack').onclick = () => { this.tab = 'library'; this.renderView(); };
    const on = (id, fn) => { const b = $(id, body); if (b) b.onclick = fn; };
    on('#fmPlPlay', () => this.playList(p.tracks));
    on('#fmPlShuf', () => this.playList(p.tracks, { shuffle: true }));
    on('#fmPlSync', () => this.syncPlaylist(p.id));
    on('#fmPlMe', () => this.playList(p.tracks, { key: this.myKey() }));
    on('#fmPlCh', () => this.playList(p.tracks, { key: `c:${ch.id}` }));
    on('#fmPlMore', (e) => this.playlistMenu(e.currentTarget, p));
    this.wireRows(body, { pl: p.tracks });
  },
  async syncPlaylist(id) {
    if (this.syncingId) return;
    this.syncingId = id;
    if (this.open && this.tab === 'playlist') this.renderView();
    try {
      const r = await api(`/api/fm/playlists/${id}/sync`, { method: 'POST' });
      const bits = [r.added && `${r.added} new`, r.removed && `${r.removed} removed`].filter(Boolean);
      toast(bits.length ? `Synced · ${bits.join(', ')}` : 'Already up to date');
    } catch (e) { toast(e.message, 4500); }
    this.syncingId = null;
    const p = await api(`/api/fm/playlists/${id}`).catch(() => null);
    if (p && this.playlist?.id === id) this.playlist = p;
    this.loadLibrary();
    if (this.open && this.tab === 'playlist') this.renderView();
  },
  playlistMenu(anchor, p) {
    const m = this.menu(anchor, `
      ${p.tracks.length ? `<div class="mi" data-a="queue">${icon('queue', 16)} Add all to queue</div><hr>` : ''}
      <div class="mi" data-a="rename">${icon('pencil', 16)} Rename…</div>
      ${p.source_url ? `<div class="mi" data-a="copy">${icon('link', 16)} Copy source link</div>` : ''}
      <hr><div class="mi danger" data-a="del">${icon('trash', 16)} Delete playlist</div>`);
    m.onclick = async (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
      m.remove();
      if (a === 'queue') { await this.ensureTuned(); send({ t: 'fm.enqueue', key: this.key || 'me', tracks: p.tracks.slice(0, 200) }); toast(`Queued ${Math.min(200, p.tracks.length)} songs`); }
      if (a === 'copy') { navigator.clipboard?.writeText(p.source_url).then(() => toast('Link copied'), () => toast(p.source_url)); }
      if (a === 'rename') sheet(`<h3>Rename playlist</h3><form id="f"><input class="input" id="n" maxlength="60" value="${esc(p.name)}"><div class="err" id="err"></div>
          <div class="row"><button type="button" class="btn btn-secondary" data-close>Cancel</button><button class="btn btn-primary">Save</button></div></form>`, (el) => {
          $('#n', el).select();
          $('#f', el).onsubmit = async (ev) => {
            ev.preventDefault();
            try {
              const r = await api(`/api/fm/playlists/${p.id}`, { method: 'PATCH', body: { name: $('#n', el).value } });
              closeScrim(); if (this.playlist?.id === p.id) this.playlist.name = r.name;
              this.loadLibrary(); this.renderView();
            } catch (x) { $('#err', el).textContent = x.message; }
          };
        });
      if (a === 'del') sheet(`<h3>Delete “${esc(p.name)}”?</h3><p class="sub">${p.tracks.length} songs. ${p.source_url ? 'The original stays where it is; you can import it again any time.' : 'This can’t be undone.'}</p>
          <div class="row"><button type="button" class="btn btn-secondary" data-close>Cancel</button><button class="btn btn-primary fm-danger" id="del">Delete</button></div>`, (el) => {
          $('#del', el).onclick = async () => {
            try {
              await api(`/api/fm/playlists/${p.id}`, { method: 'DELETE' });
              closeScrim(); toast('Playlist deleted');
              this.playlist = null; this.tab = 'library'; this.loadLibrary(); this.renderView();
            } catch (x) { toast(x.message); }
          };
        });
    };
  },

  // ================================================================ previews (30 s clips, Deezer)
  async openPreviews() {
    const el = document.createElement('div'); el.id = 'fmPrev'; el.className = 'fm-np show fm-prev';
    el.innerHTML = `<div class="fm-np-empty"><span class="fm-spin"></span><p>Picking songs for you…</p></div>`;
    document.body.appendChild(el);
    const r = await api('/api/fm/previews').catch(() => ({ items: [] }));
    if (!$('#fmPrev')) return;
    if (!r.items.length) { el.innerHTML = `<div class="fm-np-empty"><p>Couldn’t load previews right now.</p><button class="btn btn-secondary" onclick="FM.closePreviews()">Close</button></div>`; return; }
    this.prev = { items: r.items, i: 0, audio: new Audio() };
    this.prev.audio.volume = this.vol / 100;
    this.prev.audio.addEventListener('ended', () => this.prevStep(1));
    if (this.audio && !this.audio.paused) { this.prev.ducked = true; this.audio.volume = Math.min(this.audio.volume, 0.12); }
    this.renderPrev();
  },
  closePreviews() {
    if (this.prev) { this.prev.audio.pause(); if (this.prev.ducked && this.audio) this.audio.volume = this.vol / 100; }
    this.prev = null; $('#fmPrev')?.remove();
  },
  prevStep(d) {
    const p = this.prev; if (!p) return;
    p.i = (p.i + d + p.items.length) % p.items.length;
    this.renderPrev();
  },
  renderPrev() {
    const p = this.prev, it = p.items[p.i], el = $('#fmPrev');
    p.audio.src = it.preview; p.audio.play().catch(() => {});
    el.innerHTML = `
      <div class="fm-np-bg" style="background-image:url('${esc(it.art)}')"></div>
      <button class="icon-btn fm-np-close" data-a="close">${icon('down', 22)}</button>
      <div class="fm-prev-card">
        <div class="fm-prev-count">${p.i + 1} / ${p.items.length}</div>
        <div class="fm-disc spin"><div class="vinyl" style="--art:url('${esc(it.art)}')"></div><span class="fm-art xl" style="background-image:url('${esc(it.art)}')"></span></div>
        <h2>${esc(it.title)}</h2><p class="fm-np-artist">${esc(it.artist)}</p>
        <p class="fm-freq">${icon('wave', 13)} ${esc(it.reason)}</p>
        <div class="fm-scrub big"><i id="fmPrevFill"></i></div>
        <div class="fm-ctl big">
          <button class="icon-btn" data-a="back" title="Previous">${icon('prev', 24)}</button>
          <button class="btn btn-secondary" data-a="queue">${icon('queue', 15)} Queue</button>
          <button class="btn btn-primary" data-a="full">${icon('play', 14)} Full song</button>
          <button class="icon-btn" data-a="skip" title="Next">${icon('skip', 24)}</button>
        </div>
        <p class="fm-hint">← → to skip · Esc to close</p>
      </div>`;
    el.onclick = async (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
      if (a === 'close') return this.closePreviews();
      if (a === 'skip') return this.prevStep(1);
      if (a === 'back') return this.prevStep(-1);
      const r = await api(`/api/fm/search?q=${encodeURIComponent(`${it.artist} ${it.title}`)}`).catch((x) => { toast(x.message); return null; });
      const t = r?.results?.[0]; if (!t) { toast('Couldn’t find the full song'); return; }
      if (a === 'queue') { this.enqueue(t); this.prevStep(1); }
      if (a === 'full') { this.closePreviews(); this.play(t); }
    };
    clearInterval(this.prevTimer);
    this.prevTimer = setInterval(() => {
      if (!this.prev) return clearInterval(this.prevTimer);
      const f = $('#fmPrevFill'); if (f) f.style.width = `${(this.prev.audio.currentTime / (this.prev.audio.duration || 30)) * 100}%`;
    }, 200);
  },
};
document.addEventListener('keydown', (e) => {
  if (!FM.prev || e.target.closest('input, textarea')) return;
  if (e.key === 'ArrowRight') FM.prevStep(1);
  if (e.key === 'ArrowLeft') FM.prevStep(-1);
});
