'use strict';
/* Call experience layer, on top of the WebRTC engine in app.js (`Call`).
   - Renders the whole in-call screen (replaces app.js renderCallView): auto-fit grid with animated
     absolute layout, screen-share stage + filmstrip, speaker view, 1:1 FaceTime-style self view,
     floating glass dock, in-call header, floating mini call pill.
   - Pre-join lobby (preview, mic meter, devices), ringing (incoming/outgoing/missed), join/leave chimes,
     reactions + raise hand, chat beside the call, keyboard shortcuts.
   Hooks called by app.js: init, onEvent, onState, onJoin, onLeave, afterRender.
   Overrides (by reassigning app.js globals, no edits there): renderCallView, renderCallPill, Call.join. */

const CallX = {
  REACTS: ['👍', '❤️', '😂', '🎉', '🔥', '👏'],
  incoming: new Map(),      // ringId -> incoming ring
  shown: null,              // ringId on screen
  out: new Map(),           // userId -> { user } rings I started in my current call
  prev: null,               // cids in my call at the last call.state (null = take a baseline)
  hands: new Set(),         // cids with a raised hand in my call
  active: null, speakSince: new Map(), activeAt: 0, big: null,
  layoutMode: store.get('cx.layout', 'speaker'),
  chat: store.get('cx.chat', false),
  hyChat: store.get('cx.hychat', true),
  scene: store.get('cx.scene', 'aurora'),
  ac: null, ringLoop: null, backLoop: null, ro: null, dockSig: '', pillSig: '',

  // ================================================================== hooks
  init() {
    // app.js's socket switch falls through from `default` into `notif`: ignore those empty calls
    if (typeof Social !== 'undefined' && !Social.__cxSafe) {
      const orig = Social.onNotif;
      Social.onNotif = function (n) { if (n) return orig.call(this, n); };
      Social.__cxSafe = true;
    }
    const fx = document.createElement('div'); fx.id = 'cxFx'; document.body.appendChild(fx);
    const warm = () => { try { this.audio().resume?.(); } catch {} };
    document.addEventListener('pointerdown', warm, { capture: true, passive: true });
    document.addEventListener('keydown', (e) => this.onKey(e));
    window.addEventListener('resize', () => { this.applyChat(); this.layout(); });
    setInterval(() => this.tickSpeaker(), 150);
    setInterval(() => this.tickSecond(), 1000);
    setInterval(() => this.tickLevels(), 90);
    const qs = new URLSearchParams(location.search);
    const id = Number(qs.get('open'));
    if (id && qs.get('answer') === '1') this.deepLink(id);
  },

  onEvent(m) {
    switch (m.t) {
      case 'callx.incoming': return this.onIncoming(m);
      case 'callx.ringend': return this.onRingEnd(m);
      case 'callx.missed': return this.onMissed(m);
      case 'callx.ringstatus': return this.onRingStatus(m);
      case 'callx.react': return this.onReact(m);
      case 'callx.hands':
        if (m.channelId === Call.channelId) { this.hands = new Set(m.hands); this.paintHands(); }
        return;
    }
  },

  onState(m) {
    if (m.channelId !== Call.channelId) return;
    const now = new Set(m.members.map((x) => x.cid));
    if (this.prev) {
      const joined = [...now].some((c) => !this.prev.has(c) && c !== S.cid);
      const left = [...this.prev].some((c) => !now.has(c) && c !== S.cid);
      if (joined) this.chime('join'); else if (left) this.chime('leave');
    }
    this.prev = now;
    for (const mm of m.members) this.out.delete(mm.userId);
    for (const c of [...this.hands]) if (!now.has(c)) this.hands.delete(c);
    this.syncRingback(); this.paintTop(); this.paintHands();
  },

  onJoin(channelId) {
    this.prev = null; this.hands.clear(); this.out.clear(); this.active = null; this.speakSince.clear();
    this.stopRing();
    const c = channel(channelId);
    if (c && c.dm && (S.calls[channelId] || []).length <= 1) send({ t: 'callx.ring', channelId });
    this.chime('self');
  },

  onLeave() {
    this.prev = null; this.hands.clear(); this.out.clear(); this.active = null;
    this.syncRingback();
    $('#app .main')?.classList.remove('call-chat');
    this.closePop();
    this.paintPill();
  },

  afterRender() {}, // the call view is rendered here now (see render)

  // ================================================================== call screen
  render() {
    const el = $('#callView'), main = $('#app .main'); if (!el || !main) return;
    const huddle = this.inHuddle();
    if (huddle && this.roomTeam !== S.team) { this.roomTeam = S.team; S.view = 'call'; }
    if (huddle && S.view === 'call' && Call.channelId !== S.channel) {
      main.classList.add('call-mode');
      this.paintPill();
      this.roomLobby(el);
      this.applyChat();
      return;
    }
    const show = !!(S.view === 'call' && Call.channelId && Call.channelId === S.channel && !FM.open);
    main.classList.toggle('call-mode', show);
    this.paintPill();
    if (!show) {
      if (el.innerHTML) el.innerHTML = '';
      this.ro?.disconnect(); this.ro = null;
      main.classList.remove('call-chat');
      return;
    }
    if (!$('.cx-call', el) || el.dataset.ch !== String(Call.channelId)) this.skeleton(el);
    this.update(el);
  },

  inHuddle() { return typeof isHuddle === 'function' && isHuddle() && !!S.channel && !FM.open; },
  SCENES: [['aurora', 'Aurora'], ['grid', 'Grid'], ['stars', 'Stars'], ['waves', 'Waves'], ['off', 'Off']],
  sceneHTML() { return `<div class="hy-bg scene-${esc(this.scene)}" aria-hidden="true"><i></i><i></i><i></i></div>`; },
  setScene(k) { this.scene = k; store.set('cx.scene', k); $$('#callView .hy-bg').forEach((b) => { b.className = `hy-bg scene-${k}`; }); },
  scenePicker(anchor) {
    const m = this.pop(anchor, `<div class="cx-mh">Room background</div>${this.SCENES.map(([k, l]) => `<button class="cx-mi ${this.scene === k ? 'on' : ''}" data-scene="${k}"><span class="hy-sw scene-${k}"></span><span>${l}</span></button>`).join('')}`);
    m.onclick = (e) => { const b = e.target.closest('[data-scene]'); if (!b) return; this.setScene(b.dataset.scene); this.closePop(); };
  },
  /** Huddle join screen: who's in, join (with the device preview), or just chat. */
  roomLobby(el) {
    const c = channel(S.channel); if (!c) return;
    const inCall = S.calls[c.id] || [];
    const online = [...S.members.values()].filter((u) => u.online);
    const sig = JSON.stringify([c.id, inCall.map((p) => p.userId), online.map((u) => u.id), this.scene]);
    if (el.dataset.lobby === sig && $('.hy-lobby', el)) return;
    el.dataset.lobby = sig; el.dataset.ch = '';
    this.ro?.disconnect(); this.ro = null;
    const people = inCall.length ? inCall.map((p) => user(p.userId)) : online;
    el.innerHTML = `<div class="cx-call hy-lobby">${this.sceneHTML()}
      <header class="cx-head"><span class="cx-sp"></span>
        <button class="cx-chip" data-cx="scene" title="Room background">${icon('sparkle', 14)}<span>Background</span></button>
        <button class="cx-chip" data-cx="chat" title="Chat">${icon('chat', 14)}<span>Chat</span></button></header>
      <div class="hy-lobby-in">
        <span class="hy-kick mono">huddle room</span>
        <h1>${esc(teamOf(S.team)?.name || 'Huddle')}</h1>
        ${people.length ? `<div class="hy-faces">${people.slice(0, 8).map((u) => avatar(u)).join('')}</div>` : ''}
        <p class="hy-sub">${inCall.length ? `${inCall.length} in the room right now` : online.length > 1 ? `${online.length} online, nobody’s in the room yet` : 'Nobody’s in the room yet. Start it and share the link.'}</p>
        <div class="hy-acts"><button class="hy-join" data-cx="join">${icon('phone', 18)} ${inCall.length ? 'Join room' : 'Start the room'}</button>
          <button class="hy-ghost" data-cx="invite">${icon('link', 16)} Copy invite link</button></div>
        <p class="hy-fine">You’ll check your mic and camera first. Share your screen, play music, chat on the side.</p>
      </div></div>`;
    el.onclick = (e) => {
      const a = e.target.closest('[data-cx]')?.dataset.cx; if (!a) return;
      if (a === 'join') return Call.join(c.id);
      if (a === 'invite') return copyHuddleLink();
      if (a === 'scene') return this.scenePicker(e.target.closest('[data-cx]'));
      if (a === 'chat') return this.toggleChat();
    };
  },
  chatOn() { return this.inHuddle() ? this.hyChat !== false : this.chat; },

  skeleton(el) {
    el.dataset.lobby = '';
    el.dataset.ch = String(Call.channelId);
    this.dockSig = '';
    const roomy = this.inHuddle();
    el.innerHTML = `<div class="cx-call ${roomy ? 'hy-room' : ''}">${roomy ? this.sceneHTML() : ''}
      <header class="cx-head">
        <button class="cx-ib" data-cx="back" title="Back to chat">${icon('chevron', 18)}</button>
        <div class="cx-title"><b id="cxName"></b><span class="cx-sub"><span class="live-dot"></span><span class="cv-time" id="cvTime">0:00</span><span class="cx-dot">·</span><span id="cxCount"></span></span></div>
        <span class="cx-qual" id="cxQual" title="Connection"><i></i><i></i><i></i></span>
        <span class="cv-net" id="cvNet"></span>
        <span class="cx-ringing" id="cxRinging"></span>
        <span class="cx-sp"></span>
        <button class="cx-chip" data-cx="ring" title="Ring people into this call">${icon('bell', 14)}<span>Ring</span></button>
        <button class="cx-chip cx-lay" data-cx="layout" title="Speaker view / grid"></button>
        ${roomy ? `<button class="cx-chip" data-cx="invite" title="Copy invite link">${icon('link', 14)}<span>Invite</span></button>
        <button class="cx-chip" data-cx="scene" title="Room background">${icon('sparkle', 14)}<span>Background</span></button>` : ''}
        <button class="cx-chip cx-q" data-cx="keys" title="Keyboard shortcuts">?</button>
      </header>
      ${channel(Call.channelId)?.dm ? '' : '<div class="hy-music" id="hyMusic"></div>'}
      <div class="cx-stage"></div>
      <div class="cx-dock-wrap"><div class="cx-dock" id="cxDock"></div></div>
    </div>`;
    el.onclick = (e) => this.onClick(e);
    el.ondblclick = (e) => { const v = e.target.closest('.tile video'); if (v) (v.requestFullscreen?.() || v.webkitEnterFullscreen?.()); };
    this.ro?.disconnect();
    this.ro = new ResizeObserver(() => this.layout());
    this.ro.observe($('.cx-stage', el));
  },

  update(el) {
    const c = channel(Call.channelId);
    const tiles = Call.tiles();
    const people = tiles.filter((t) => t.kind === 'person');
    $('#cxName', el).textContent = c ? (c.dm ? c.name : '#' + c.name) : '';
    $('#cxCount', el).textContent = `${people.length} in call`;
    $('.cx-lay', el).innerHTML = this.layoutMode === 'speaker' ? `${icon('people', 14)}<span>Grid</span>` : `${icon('maximize', 14)}<span>Speaker</span>`;
    $('[data-cx="ring"]', el).title = c?.dm ? 'Ring again' : 'Ring people into this call';
    this.paintDock();

    // ---- tiles: keyed, so video elements are never recreated
    const stage = $('.cx-stage', el);
    if (Call.focus && !tiles.some((t) => t.key === Call.focus)) Call.focus = null;
    const keep = new Set();
    for (const t of tiles) {
      keep.add(t.key);
      let d = $$('.tile', stage).find((x) => x.dataset.key === t.key && !x.classList.contains('cx-gone'));
      if (!d) {
        d = document.createElement('div');
        d.className = `tile cx-tile ${t.kind}`;
        d.dataset.key = t.key;
        if (t.kind === 'person') d.dataset.cid = t.cid;
        d.innerHTML = `<div class="cx-av"><i class="cx-lvl"></i>${t.kind === 'person' ? avatar(t.user) : `<span class="cx-wait">${icon('screen', 26)}<small>Connecting to screen…</small></span>`}</div>
          <div class="cx-name"></div>
          <div class="tile-acts"><button data-focus="${esc(t.key)}" title="Spotlight">${icon('maximize', 14)}</button><button data-tpip="${esc(t.key)}" title="Picture-in-picture">${icon('pip', 14)}</button></div>`;
        stage.appendChild(d);
        requestAnimationFrame(() => requestAnimationFrame(() => d.classList.add('in')));
      }
      d.classList.toggle('has-video', !!t.stream);
      d.classList.toggle('mirror', t.me && t.kind === 'person');
      d.classList.toggle('me', !!t.me);
      d.classList.toggle('pinned', Call.focus === t.key);
      let v = $('video', d);
      if (t.stream) {
        if (!v) { v = document.createElement('video'); v.autoplay = true; v.playsInline = true; v.muted = true; v.dataset.stream = t.key; d.prepend(v); }
        if (v.srcObject !== t.stream) { v.srcObject = t.stream; v.play?.().catch(() => {}); }
      } else if (v) { v.srcObject = null; v.remove(); }
      const first = esc(t.user.name.split(' ')[0]);
      const name = t.kind === 'screen' ? `${icon('screen', 13)}<span>${t.me ? 'Your' : first + '’s'} screen</span>`
        : `${t.muted ? `<span class="m">${icon('micOff', 13)}</span>` : ''}<span>${t.me ? 'You' : first}</span>`;
      const nm = $('.cx-name', d); if (nm.innerHTML !== name) nm.innerHTML = name;
      d.classList.toggle('muted', !!t.muted);
    }
    for (const d of $$('.tile', stage)) if (!keep.has(d.dataset.key) && !d.classList.contains('cx-gone')) {
      d.classList.add('cx-gone'); d.classList.remove('in');
      const v = $('video', d); setTimeout(() => { if (v) v.srcObject = null; d.remove(); }, 350);
    }
    this.pickBig(tiles);
    this.paintMusic();
    this.applyChat();
    this.paintTop(); this.paintHands();
    this.layout();
    Call.paintSpeaking();
    paintQuality();
    this.tickSecond();
  },

  /** Which tile gets the big stage: a pin, else a screen share, else (speaker view, 3+) the active speaker. */
  pickBig(tiles = Call.tiles()) {
    const people = tiles.filter((t) => t.kind === 'person');
    let big = null, self = null;
    if (Call.focus) big = Call.focus;
    else if (tiles.filter((t) => t.kind === 'screen').length === 1) big = tiles.find((t) => t.kind === 'screen').key;
    else if (people.length >= 3) {
      if (!this.active || !people.some((p) => p.cid === this.active)) this.active = (people.find((p) => !p.me) || people[0]).cid;
      if (this.layoutMode === 'speaker') big = 'cam:' + this.active;
    } else if (people.length === 2 && tiles.length === 2) {
      // 1:1 FaceTime style: the other person fills the stage, you float in the corner
      const other = people.find((p) => !p.me);
      if (other && other.stream) { big = other.key; self = people.find((p) => p.me)?.key || null; }
    }
    this.big = big; this.selfKey = self;
    const stage = $('#callView .cx-stage');
    if (stage) for (const d of $$('.tile.person', stage)) d.classList.toggle('cx-active', people.length >= 3 && d.dataset.cid === this.active);
  },

  /** Absolute, animated layout: tiles glide between grid / stage / filmstrip positions. */
  layout() {
    const stage = $('#callView .cx-stage'); if (!stage) return;
    const W = stage.clientWidth, H = stage.clientHeight; if (!W || !H) return;
    const phone = W < 600, gap = phone ? 6 : 10;
    const els = $$('.tile', stage).filter((e) => !e.classList.contains('cx-gone'));
    const put = (e, x, y, w, h) => {
      e.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
      e.style.width = Math.round(w) + 'px'; e.style.height = Math.round(h) + 'px';
      e.classList.toggle('small', w < 230 || h < 140);
    };
    const big = this.big && els.find((e) => e.dataset.key === this.big);
    els.forEach((e) => e.classList.remove('cx-big', 'cx-strip', 'cx-self'));
    // two or more screens shared (nothing pinned): every screen gets the big area, side by side; faces go in a strip
    const screens = els.filter((e) => e.classList.contains('screen'));
    if (!Call.focus && screens.length >= 2) {
      stage.classList.add('mode-stage');
      const faces = els.filter((e) => !screens.includes(e));
      let sh = faces.length ? Math.round(Math.min(110, Math.max(64, H * 0.16))) : 0;
      let sw = faces.length ? Math.min(sh * 1.6, (W - gap * (faces.length - 1)) / faces.length) : 0;
      if (faces.length && sw < sh) sh = Math.max(50, sw);
      const top = H - (faces.length ? sh + gap : 0), n = screens.length;
      let best = null;
      for (let cols = 1; cols <= n; cols++) {
        const rows = Math.ceil(n / cols), cw = (W - gap * (cols - 1)) / cols, ch = (top - gap * (rows - 1)) / rows;
        const tw = Math.min(cw, ch * 1.78), area = tw * tw / 1.78;
        if (!best || area > best.area + 1) best = { cols, rows, cw, ch, area };
      }
      const tw = best.cw, th = best.ch, y0 = (top - (best.rows * th + (best.rows - 1) * gap)) / 2;
      screens.forEach((e, i) => {
        e.classList.add('cx-big');
        const r = Math.floor(i / best.cols), c = i % best.cols, inRow = r === best.rows - 1 ? n - r * best.cols : best.cols;
        const x0 = (W - (inRow * tw + (inRow - 1) * gap)) / 2;
        put(e, x0 + c * (tw + gap), y0 + r * (th + gap), tw, th);
      });
      const total = faces.length * sw + (faces.length - 1) * gap;
      faces.forEach((e, i) => { e.classList.add('cx-strip'); put(e, (W - total) / 2 + i * (sw + gap), H - sh, sw, sh); });
      return;
    }
    stage.classList.toggle('mode-stage', !!big && els.length > 1);
    if (big && els.length > 1) {
      big.classList.add('cx-big');
      const selfEl = this.selfKey && els.find((e) => e.dataset.key === this.selfKey);
      if (selfEl && els.length === 2) {
        put(big, 0, 0, W, H);
        const sw = Math.max(110, Math.min(W * (phone ? 0.3 : 0.22), 300)), sh = phone ? sw * 1.33 : sw * 0.625;
        selfEl.classList.add('cx-self');
        put(selfEl, W - sw - 12, H - sh - 12, sw, sh);
        return;
      }
      const rest = els.filter((e) => e !== big);
      let sh = Math.round(Math.min(132, Math.max(76, H * 0.19)));
      let sw = Math.min(sh * 1.6, (W - gap * (rest.length - 1)) / rest.length);
      if (sw < sh) sh = Math.max(54, sw);
      const total = rest.length * sw + (rest.length - 1) * gap;
      put(big, 0, 0, W, H - sh - gap);
      rest.forEach((e, i) => { e.classList.add('cx-strip'); put(e, (W - total) / 2 + i * (sw + gap), H - sh, sw, sh); });
      return;
    }
    const n = els.length; if (!n) return;
    let best = null;
    for (let cols = 1; cols <= n; cols++) {
      const rows = Math.ceil(n / cols);
      const cw = (W - gap * (cols - 1)) / cols, ch = (H - gap * (rows - 1)) / rows;
      const tw = Math.min(cw, ch * 1.6), area = tw * tw / 1.6;
      if (!best || area > best.area + 1) best = { cols, rows, cw, ch, area };
    }
    const { cols, rows, cw, ch } = best;
    // fill the cell edge to edge, but keep faces sane: between 2:1 and 1:1 (9:16 on a phone in one column)
    let tw = cw, th = Math.min(ch, cw * (cols === 1 && phone ? 1.78 : 1));
    if (th < tw / 2) tw = th * 2;
    const blockH = rows * th + (rows - 1) * gap, y0 = (H - blockH) / 2;
    els.forEach((e, i) => {
      const r = Math.floor(i / cols), c = i % cols;
      const inRow = r === rows - 1 ? n - r * cols : cols;
      const x0 = (W - (inRow * tw + (inRow - 1) * gap)) / 2;
      put(e, x0 + c * (tw + gap), y0 + r * (th + gap), tw, th);
    });
  },

  paintDock() {
    const dock = $('#cxDock'); if (!dock) return;
    const up = this.hands.has(S.cid);
    const sig = JSON.stringify([Call.muted, !!Call.cam, Call.sharing, up, this.chatOn(), Call.deaf, window.innerWidth > 1100]);
    if (sig === this.dockSig) return;
    this.dockSig = sig;
    const b = (c, ic, label, tip, cls = '') => `<button class="cx-db ${cls}" data-c="${c}" aria-label="${label}" data-tip="${tip}">${ic}<span>${label}</span></button>`;
    dock.innerHTML =
      b('mute', icon(Call.muted ? 'micOff' : 'mic', 22), Call.muted ? 'Unmute' : 'Mute', `${Call.muted ? 'Unmute' : 'Mute'} · M`, Call.muted ? 'off' : '') +
      b('cam', icon(Call.cam ? 'video' : 'videoOff', 22), 'Camera', `Camera ${Call.cam ? 'off' : 'on'} · V`, Call.cam ? 'on' : 'off') +
      b('share', icon('screen', 22), Call.sharing ? 'Stop' : 'Share', `${Call.sharing ? 'Stop sharing' : 'Share screen'} · S`, Call.sharing ? 'on blue' : 'nomob') +
      b('react', icon('smile', 22), 'React', 'Reactions') +
      b('hand', icon('hand', 22), up ? 'Lower' : 'Hand', `${up ? 'Lower' : 'Raise'} hand · H`, up ? 'on amber' : '') +
      b('chat', icon('chat', 22), 'Chat', window.innerWidth > 1100 ? `${this.chatOn() ? 'Hide' : 'Show'} chat beside the call` : 'Switch to chat', this.chatOn() && window.innerWidth > 1100 ? 'on' : '') +
      b('more', icon('dots', 22), 'More', 'Devices, layout, pop out', Call.deaf ? 'off' : '') +
      b('leave', icon('hangup', 26), 'Leave', 'Leave call', 'red');
  },

  onClick(e) {
    const f = e.target.closest('[data-focus]');
    if (f) { Call.focus = Call.focus === f.dataset.focus ? null : f.dataset.focus; return this.render(); }
    const pp = e.target.closest('[data-tpip]');
    if (pp) return popOut(pp.closest('.tile').querySelector('video'));
    const c = e.target.closest('[data-c]')?.dataset.c;
    if (c) {
      const btn = e.target.closest('[data-c]');
      return ({
        mute: () => Call.toggleMute(), cam: () => Call.toggleCam(), share: () => (Call.sharing ? Call.stopShare() : Call.share()),
        react: () => this.reactTray(btn), hand: () => this.react('✋'), chat: () => this.toggleChat(), more: () => this.moreMenu(btn), leave: () => Call.leave(),
      })[c]?.();
    }
    const x = e.target.closest('[data-cx]');
    if (x) {
      const a = x.dataset.cx;
      if (a === 'back') { S.view = 'chat'; renderHeader(); return this.render(); }
      if (a === 'ring') return this.ringPicker(x);
      if (a === 'layout') return this.setLayout(this.layoutMode === 'speaker' ? 'grid' : 'speaker');
      if (a === 'keys') return this.keysHelp(x);
      if (a === 'scene') return this.scenePicker(x);
      if (a === 'invite') return copyHuddleLink();
      return;
    }
    // tap a tile to spotlight it (tap again to go back)
    const t = e.target.closest('.cx-stage .tile');
    if (t && $$('#callView .cx-stage .tile').length > 1 && !t.classList.contains('cx-self')) {
      Call.focus = Call.focus === t.dataset.key ? null : t.dataset.key; this.render();
    }
  },

  setLayout(mode) { this.layoutMode = mode; store.set('cx.layout', mode); this.render(); },

  toggleChat() {
    if (window.innerWidth <= 1100) { S.view = 'chat'; renderHeader(); this.render(); return; }
    if (this.inHuddle()) { this.hyChat = !this.chatOn(); store.set('cx.hychat', this.hyChat); }
    else { this.chat = !this.chat; store.set('cx.chat', this.chat); }
    if (this.chatOn() && S.inspector) setInspector(false); // three columns beside a call is too many
    this.dockSig = '';
    this.render();
    if (this.chatOn()) { scrollBottom(true); $('#input')?.focus(); }
  },

  /** Music bar inside the call: the channel's Frequency, right there in the room. */
  paintMusic() {
    const el = $('#hyMusic'); if (!el) return;
    const key = `c:${Call.channelId}`, tuned = FM.key === key;
    const st = tuned ? FM.st : FM.onair.get(key);
    const cur = st?.current;
    const sig = JSON.stringify([key, tuned, cur?.id, !!st?.paused, (st?.listeners || []).length]);
    if (el.dataset.sig === sig) return;
    el.dataset.sig = sig;
    el.innerHTML = cur
      ? `${FM.art(cur, 'hy-art')}<div class="hy-t"><b>${esc(cur.title)}</b><span>${esc(cur.artist)}${st.listeners?.length ? ` · ${st.listeners.length} listening` : ''}${st.paused ? ' · paused' : ''}</span></div>
        ${tuned ? `<button class="hy-mb" data-hm="toggle" title="${st.paused ? 'Play' : 'Pause'}">${icon(st.paused ? 'play' : 'pause', 16)}</button>
          <button class="hy-mb" data-hm="next" title="Skip">${icon('skip', 16)}</button>
          <button class="hy-mb" data-hm="lyrics" title="Lyrics and queue">${icon('music', 15)}</button>`
        : `<button class="hy-tune" data-hm="tune">${icon('volume', 14)} Tune in</button>`}
        <button class="hy-mb" data-hm="add" title="Add a song">${icon('plus', 16)}</button>`
      : `<span class="hy-none">${icon('music', 15)} No music in the room</span><button class="hy-tune" data-hm="add">${icon('plus', 14)} Put on a song</button>`;
    el.onclick = (e) => {
      const a = e.target.closest('[data-hm]')?.dataset.hm; if (!a) return;
      if (a === 'tune') { FM.tune(key); return; }
      if (a === 'toggle') return FM.toggle();
      if (a === 'next') return FM.ctl('next');
      if (a === 'lyrics') return FM.setNP(true);
      if (a === 'add') { if (FM.key !== key) FM.tune(key); FM.show('search'); }
    };
  },

  applyChat() {
    const main = $('#app .main'); if (!main) return;
    main.classList.toggle('call-chat', !!(this.chatOn() && (Call.channelId || this.inHuddle()) && window.innerWidth > 1100 && main.classList.contains('call-mode')));
  },

  // ================================================================== floating mini pill (when you're elsewhere)
  paintPill() {
    let el = $('#cxPill');
    const main = $('#app .main');
    const show = !!(Call.channelId && channel(Call.channelId) && !(main && main.classList.contains('call-mode')));
    if (!show) { if (el) { el.classList.remove('show'); el.dataset.sig = ''; } return; }
    if (!el) {
      el = document.createElement('div'); el.id = 'cxPill'; el.className = 'cx-pill';
      el.onclick = (e) => {
        const a = e.target.closest('[data-p]')?.dataset.p;
        if (a === 'mute') return Call.toggleMute();
        if (a === 'leave') return Call.leave();
        S.view = 'call';
        if (FM.open) FM.hide();
        if (S.channel === Call.channelId) { renderHeader(); renderCallView(); } else openChannel(Call.channelId);
      };
      document.body.appendChild(el);
    }
    const c = channel(Call.channelId), ms = S.calls[Call.channelId] || [];
    const sig = JSON.stringify([c.name, ms.map((m) => m.cid), Call.muted]);
    if (el.dataset.sig !== sig) {
      el.dataset.sig = sig;
      el.innerHTML = `<span class="cx-pill-av">${ms.slice(0, 3).map((m) => `<span class="cx-pa" data-cid="${esc(m.cid)}">${avatar(user(m.userId))}</span>`).join('')}</span>
        <span class="cx-pill-t"><b>${c.dm ? '' : '#'}${esc(c.name)}</b><small><span class="live-dot"></span><span id="cxPillTime">${clock((Date.now() - Call.startedAt) / 1000)}</span> · ${ms.length}</small></span>
        <button class="cx-pb ${Call.muted ? 'off' : ''}" data-p="mute" title="${Call.muted ? 'Unmute' : 'Mute'} (M)">${icon(Call.muted ? 'micOff' : 'mic', 16)}</button>
        <button class="cx-pb red" data-p="leave" title="Leave">${icon('hangup', 17)}</button>`;
      Call.paintSpeaking();
    }
    requestAnimationFrame(() => { if (Call.channelId && !$('#app .main')?.classList.contains('call-mode')) el.classList.add('show'); });
  },

  tickSecond() {
    if (!Call.channelId) return;
    const pt = $('#cxPillTime'); if (pt) pt.textContent = clock((Date.now() - Call.startedAt) / 1000);
    const q = $('#cxQual');
    if (q) {
      const ps = [...Call.peers.values()];
      const lv = !ps.length ? 0 : ps.some((p) => p.state === 'failed' || p.state === 'disconnected') ? 1 : Math.min(...ps.map((p) => p.q?.level || 3));
      q.className = 'cx-qual l' + lv;
    }
  },

  /** Avatar "audio ring" follows each person's live level. */
  tickLevels() {
    if (!Call.channelId) return;
    const stage = $('#callView .cx-stage'); if (!stage) return;
    for (const d of $$('.tile.person:not(.has-video)', stage)) {
      const m = Call.meters.get(d.dataset.cid === S.cid ? 'me' : d.dataset.cid);
      let lvl = 0;
      if (m && !(d.dataset.cid === S.cid && Call.muted)) {
        m.an.getByteTimeDomainData(m.buf);
        let sum = 0; for (const v of m.buf) { const x = (v - 128) / 128; sum += x * x; }
        lvl = Math.min(1, Math.sqrt(sum / m.buf.length) * 6);
      }
      d.style.setProperty('--lvl', lvl.toFixed(2));
    }
  },

  // ================================================================== active speaker
  tickSpeaker() {
    if (!Call.channelId) return;
    const t = Date.now();
    for (const cid of Call.speaking) if (!this.speakSince.has(cid)) this.speakSince.set(cid, t);
    for (const cid of [...this.speakSince.keys()]) if (!Call.speaking.has(cid)) this.speakSince.delete(cid);
    const members = (S.calls[Call.channelId] || []).map((m) => m.cid);
    // dominant speaker: someone else talking for 400 ms+; each pick holds at least 1.5 s
    let best = null, since = Infinity;
    for (const [cid, s] of this.speakSince) if (cid !== S.cid && members.includes(cid) && t - s > 400 && s < since) { best = cid; since = s; }
    if (best && best !== this.active && t - this.activeAt > 1500) {
      this.active = best; this.activeAt = t;
      const prevBig = this.big;
      this.pickBig();
      if (this.big !== prevBig) this.layout();
    }
  },

  // ================================================================== popovers
  pop(anchor, html, cls = '') {
    this.closePop();
    const m = document.createElement('div');
    m.className = 'cx-pop ' + cls; m.innerHTML = html;
    document.body.appendChild(m);
    const r = anchor.getBoundingClientRect(), W = window.innerWidth, H = window.innerHeight;
    m.style.left = Math.max(8, Math.min(r.left + r.width / 2 - m.offsetWidth / 2, W - m.offsetWidth - 8)) + 'px';
    m.style.top = (r.top > H / 2 ? Math.max(8, r.top - m.offsetHeight - 10) : Math.min(H - m.offsetHeight - 8, r.bottom + 8)) + 'px';
    m.style.transformOrigin = r.top > H / 2 ? '50% 100%' : '50% 0';
    requestAnimationFrame(() => m.classList.add('show'));
    this.popEl = m;
    setTimeout(() => {
      this.popOff = (e) => { if (!m.contains(e.target) && !anchor.contains(e.target)) this.closePop(); };
      document.addEventListener('pointerdown', this.popOff, true);
    }, 0);
    return m;
  },
  closePop() {
    if (this.popOff) document.removeEventListener('pointerdown', this.popOff, true);
    this.popOff = null; this.popEl?.remove(); this.popEl = null;
  },

  reactTray(anchor) {
    const m = this.pop(anchor, this.REACTS.map((e) => `<button class="cx-emo-b" data-e="${e}">${e}</button>`).join(''), 'cx-tray');
    m.onclick = (e) => {
      const b = e.target.closest('[data-e]'); if (!b) return;
      this.react(b.dataset.e);
      b.classList.remove('pulse'); void b.offsetWidth; b.classList.add('pulse');
    };
  },
  react(emoji) { if (Call.channelId) send({ t: 'callx.react', channelId: Call.channelId, emoji }); },

  async moreMenu(anchor) {
    let list = [];
    try { list = await navigator.mediaDevices.enumerateDevices(); } catch {}
    const opts = (kind, cur) => list.filter((d) => d.kind === kind).map((d, i) => `<option value="${esc(d.deviceId)}" ${d.deviceId === cur ? 'selected' : ''}>${esc(d.label || `${kind.replace('input', '').replace('output', '')} ${i + 1}`)}</option>`).join('');
    const outOk = 'setSinkId' in HTMLMediaElement.prototype;
    const m = this.pop(anchor, `
      <div class="cx-pick-h">Devices</div>
      <label class="cx-sel">${icon('mic', 15)}<select data-k="mic"><option value="">System default mic</option>${opts('audioinput', Call.dev.mic)}</select></label>
      <label class="cx-sel">${icon('video', 15)}<select data-k="cam"><option value="">System default camera</option>${opts('videoinput', Call.dev.cam)}</select></label>
      ${outOk ? `<label class="cx-sel">${icon('volume', 15)}<select data-k="out"><option value="">System default speaker</option>${opts('audiooutput', Call.dev.out)}</select></label>` : ''}
      <hr>
      <button class="cx-mi" data-m="deaf">${icon(Call.deaf ? 'headOff' : 'headphones', 16)}<span>${Call.deaf ? 'Undeafen' : 'Deafen'}</span><kbd>D</kbd></button>
      <button class="cx-mi" data-m="layout">${icon(this.layoutMode === 'speaker' ? 'people' : 'maximize', 16)}<span>${this.layoutMode === 'speaker' ? 'Grid view' : 'Speaker view'}</span></button>
      <button class="cx-mi" data-m="pip">${icon('pip', 16)}<span>${Call.pipWin ? 'Close floating window' : 'Pop out call'}</span></button>
      <button class="cx-mi cx-mob" data-m="share">${icon('screen', 16)}<span>${Call.sharing ? 'Stop sharing' : 'Share screen'}</span><kbd>S</kbd></button>
      <button class="cx-mi" data-m="keys">${icon('code', 16)}<span>Keyboard shortcuts</span><kbd>?</kbd></button>`, 'cx-more');
    $$('select[data-k]', m).forEach((s) => s.onchange = () => Call.setDevice(s.dataset.k, s.value));
    m.onclick = (e) => {
      const a = e.target.closest('[data-m]')?.dataset.m; if (!a) return;
      this.closePop();
      ({ deaf: () => Call.toggleDeaf(), layout: () => this.setLayout(this.layoutMode === 'speaker' ? 'grid' : 'speaker'), pip: () => Call.popCall(),
        share: () => (Call.sharing ? Call.stopShare() : Call.share()), keys: () => this.keysHelp(anchor) })[a]?.();
    };
  },

  ringPicker(anchor) {
    const c = channel(Call.channelId); if (!c) return;
    if (c.dm) { send({ t: 'callx.ring', channelId: c.id }); return; }
    const here = new Set((S.calls[c.id] || []).map((m) => m.userId));
    const people = [...S.members.values()].filter((u) => u.id !== S.me.id && !here.has(u.id))
      .sort((a, b) => (b.online ? 1 : 0) - (a.online ? 1 : 0) || a.name.localeCompare(b.name));
    const m = this.pop(anchor, `<div class="cx-pick-h">Ring into #${esc(c.name)}</div>
      <div class="cx-pick-l">${people.map((u) => `<label class="cx-pick-r"><input type="checkbox" value="${u.id}">${avatar(u)}<span><b>${esc(u.name)}</b><small>${u.online ? '<i class="cx-on"></i>online' : '@' + esc(u.handle)}${this.out.has(u.id) ? ' · ringing' : ''}</small></span></label>`).join('')
        || '<div class="cx-pick-e">Everyone’s already here.</div>'}</div>
      ${people.length ? `<button class="cx-pick-go" disabled>${icon('phone', 15)} Ring</button>` : ''}`, 'cx-pick');
    const go = $('.cx-pick-go', m);
    const sel = () => $$('input:checked', m).map((i) => Number(i.value));
    m.onchange = () => { const n = sel().length; if (go) { go.disabled = !n; go.innerHTML = `${icon('phone', 15)} Ring${n ? ' ' + n : ''}`; } };
    if (go) go.onclick = () => { const ids = sel(); if (!ids.length) return; send({ t: 'callx.ring', channelId: c.id, userIds: ids }); this.closePop(); };
  },

  keysHelp(anchor) {
    const rows = [['M', 'Mute / unmute'], ['V', 'Camera on / off'], ['S', 'Share screen / stop'], ['D', 'Deafen'], ['H', 'Raise / lower hand'], ['Esc', 'Leave spotlight']];
    this.pop(anchor, `<div class="cx-pick-h">Shortcuts</div>${rows.map(([k, t]) => `<div class="cx-key"><kbd>${k}</kbd><span>${t}</span></div>`).join('')}`, 'cx-keys');
  },

  onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (this.shown || $('.cx-lobby')) return; // overlays own the keyboard
    if (!Call.channelId) return;
    const k = e.key.toLowerCase();
    if (k === 'escape') {
      if (this.popEl) return this.closePop();
      if ($('#stage')?.classList.contains('show')) return $('#stageClose').click();
      if (Call.focus) { Call.focus = null; e.preventDefault(); return this.render(); }
      return;
    }
    if ($('#scrim')?.classList.contains('show')) return;
    if (e.key === '?') { const a = $('#callView [data-cx="keys"]'); if (a) this.keysHelp(a); return; }
    const act = { m: () => Call.toggleMute(), v: () => Call.toggleCam(), s: () => (Call.sharing ? Call.stopShare() : Call.share()), d: () => Call.toggleDeaf(), h: () => this.react('✋') }[k];
    if (act) { e.preventDefault(); act(); }
  },

  // ================================================================== pre-join lobby
  async lobby(channelId) {
    const c = channel(channelId);
    if (!c) return CallX._join(channelId);
    this.closeLobby();
    const st = this.lob = { id: channelId, mic: store.get('cx.lobbyMic', true), cam: store.get('cx.lobbyCam', false), stream: null, raf: 0, an: null };
    const here = S.calls[channelId] || [];
    const el = document.createElement('div');
    el.className = 'cx-lobby';
    el.innerHTML = `<div class="cx-lobby-card" role="dialog" aria-label="Join call">
      <div class="cx-prev">
        <video autoplay playsinline muted></video>
        <div class="cx-prev-av">${avatar(S.me)}</div>
        <div class="cx-prev-ctl">
          <button class="cx-db" data-l="mic"></button>
          <button class="cx-db" data-l="cam"></button>
        </div>
        <div class="cx-meter"><i></i></div>
        <div class="cx-prev-msg"></div>
      </div>
      <div class="cx-lobby-side">
        <div class="cx-lobby-k">${c.dm ? 'Call' : 'Voice channel'}</div>
        <h2>${c.dm ? esc(c.name) : '#' + esc(c.name)}</h2>
        <div class="cx-lobby-here">${here.length ? `<span class="cx-stack">${here.slice(0, 4).map((m) => avatar(user(m.userId))).join('')}</span><span>${esc(here.slice(0, 2).map((m) => user(m.userId).name.split(' ')[0]).join(', '))}${here.length > 2 ? ` +${here.length - 2}` : ''} ${here.length === 1 ? 'is' : 'are'} in the call</span>` : `<span>${c.dm ? 'They’ll get a ring when you join.' : 'Nobody’s here yet. You’ll be first.'}</span>`}</div>
        <label class="cx-sel">${icon('mic', 15)}<select data-k="mic"><option value="">System default mic</option></select></label>
        <label class="cx-sel">${icon('video', 15)}<select data-k="cam"><option value="">System default camera</option></select></label>
        <label class="cx-sel cx-out">${icon('volume', 15)}<select data-k="out"><option value="">System default speaker</option></select></label>
        <button class="cx-join">${icon('phone', 17)} ${here.length ? 'Join call' : 'Start call'}</button>
        <button class="cx-cancel">Cancel</button>
        <div class="cx-lobby-hint"><kbd>Enter</kbd> join · <kbd>Esc</kbd> cancel</div>
      </div></div>`;
    document.body.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    if (!('setSinkId' in HTMLMediaElement.prototype)) $('.cx-out', el).remove();

    const paint = () => {
      const mb = $('[data-l="mic"]', el), cb = $('[data-l="cam"]', el);
      mb.className = 'cx-db ' + (st.mic ? '' : 'off'); mb.innerHTML = icon(st.mic ? 'mic' : 'micOff', 22); mb.title = st.mic ? 'Join muted' : 'Join with mic on';
      cb.className = 'cx-db ' + (st.cam ? 'on' : 'off'); cb.innerHTML = icon(st.cam ? 'video' : 'videoOff', 22); cb.title = st.cam ? 'Join with camera off' : 'Join with camera on';
      $('.cx-prev', el).classList.toggle('has-video', !!(st.cam && st.stream?.getVideoTracks().length));
    };
    const fill = async () => {
      let list = []; try { list = await navigator.mediaDevices.enumerateDevices(); } catch {}
      const kinds = { mic: 'audioinput', cam: 'videoinput', out: 'audiooutput' };
      for (const [k, kind] of Object.entries(kinds)) {
        const s = $(`select[data-k="${k}"]`, el); if (!s) continue;
        const first = s.options[0].outerHTML;
        s.innerHTML = first + list.filter((d) => d.kind === kind && d.deviceId).map((d, i) => `<option value="${esc(d.deviceId)}" ${d.deviceId === Call.dev[k] ? 'selected' : ''}>${esc(d.label || `${k} ${i + 1}`)}</option>`).join('');
      }
    };
    const stop = () => { st.stream?.getTracks().forEach((t) => t.stop()); st.stream = null; cancelAnimationFrame(st.raf); };
    const acquire = async () => {
      stop();
      const msg = $('.cx-prev-msg', el); msg.textContent = '';
      const video = st.cam ? { width: { ideal: 1280 }, height: { ideal: 720 }, ...(Call.dev.cam ? { deviceId: { exact: Call.dev.cam } } : {}) } : false;
      try { st.stream = await navigator.mediaDevices.getUserMedia({ audio: Call.audioConstraints(), video }); }
      catch {
        try { st.stream = await navigator.mediaDevices.getUserMedia({ audio: true }); if (st.cam) { st.cam = false; msg.textContent = 'Camera unavailable'; } }
        catch { msg.textContent = 'Microphone blocked. Allow it in your browser to talk.'; }
      }
      if (this.lob !== st) return stop();
      $('video', el).srcObject = st.stream;
      paint(); fill();
      const tr = st.stream?.getAudioTracks()[0];
      if (tr) {
        const ctx = this.audio(); ctx.resume?.();
        const an = ctx.createAnalyser(); an.fftSize = 512; ctx.createMediaStreamSource(new MediaStream([tr])).connect(an);
        const buf = new Uint8Array(an.fftSize), bar = $('.cx-meter i', el);
        const loop = () => {
          an.getByteTimeDomainData(buf);
          let sum = 0; for (const v of buf) { const x = (v - 128) / 128; sum += x * x; }
          bar.style.transform = `scaleX(${st.mic ? Math.min(1, Math.sqrt(sum / buf.length) * 5) : 0})`;
          st.raf = requestAnimationFrame(loop);
        };
        loop();
      }
    };
    st.stop = stop;
    const join = async () => {
      store.set('cx.lobbyMic', st.mic); store.set('cx.lobbyCam', st.cam);
      const wantMic = st.mic, wantCam = st.cam;
      this.closeLobby();
      await CallX._join(channelId);
      if (Call.channelId !== channelId) return;
      if (!wantMic && !Call.muted) Call.toggleMute();
      if (wantCam && !Call.cam) Call.toggleCam();
    };
    el.onclick = (e) => {
      if (e.target === el || e.target.closest('.cx-cancel')) return this.closeLobby();
      if (e.target.closest('.cx-join')) return join();
      const l = e.target.closest('[data-l]')?.dataset.l;
      if (l === 'mic') { st.mic = !st.mic; paint(); }
      if (l === 'cam') { st.cam = !st.cam; paint(); acquire(); }
    };
    $$('select', el).forEach((s) => s.onchange = () => {
      Call.dev[s.dataset.k] = s.value; store.set('devices', Call.dev);
      if (s.dataset.k !== 'out') acquire();
    });
    el.onkeydown = (e) => {
      if (e.key === 'Escape') this.closeLobby();
      if (e.key === 'Enter' && e.target.tagName !== 'SELECT') { e.preventDefault(); join(); }
    };
    paint();
    setTimeout(() => $('.cx-join', el)?.focus({ preventScroll: true }), 60);
    acquire();
  },
  closeLobby() {
    const st = this.lob; this.lob = null;
    st?.stop?.();
    const el = $('.cx-lobby'); if (!el) return;
    el.classList.remove('show'); el.classList.add('out');
    setTimeout(() => el.remove(), 280);
  },

  // ================================================================== ringing: incoming
  onIncoming(m) {
    if (Call.channelId === m.channelId) { send({ t: 'callx.answer', channelId: m.channelId }); return; }
    this.incoming.set(m.ringId, { ...m, at: Date.now() });
    setTimeout(() => { if (this.incoming.has(m.ringId)) this.onRingEnd({ ringId: m.ringId, status: 'missed', local: true }); }, (m.expiresIn || 30000) + 4000);
    this.showNext();
    if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
      try {
        const n = new Notification(`${m.from.name} is calling`, { body: m.dm ? 'Hack Yap audio call' : `#${m.channelName}`, tag: 'ring' + m.channelId, requireInteraction: true, icon: m.from.avatar || '/favicon.svg' });
        n.onclick = () => { window.focus(); n.close(); };
        this.incoming.get(m.ringId).notif = n;
      } catch {}
    }
  },

  showNext() {
    if (this.shown && this.incoming.has(this.shown)) return;
    const r = [...this.incoming.values()].pop();
    $('#cxRing')?.remove();
    if (!r) { this.shown = null; this.stopRing(); return; }
    this.shown = r.ringId;
    const el = document.createElement('div');
    el.id = 'cxRing'; el.className = 'cx-ring'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', `Incoming call from ${r.from.name}`);
    el.innerHTML = `<div class="cx-ring-card">
      <div class="cx-ring-kind">${icon('phone', 13)} ${r.dm ? 'Hack Yap audio call' : 'Ringing you into a call'}</div>
      <div class="cx-ring-av"><i></i><i></i><i></i>${avatar(r.from)}</div>
      <div class="cx-ring-name">${esc(r.from.name)}</div>
      <div class="cx-ring-sub">${r.dm ? '@' + esc(r.from.handle || '') : `#${esc(r.channelName)}${r.teamName ? ' · ' + esc(r.teamName) : ''}`}</div>
      <div class="cx-ring-acts">
        <div><button class="cx-rb no" data-r="no" aria-label="Decline">${icon('hangup', 34)}</button><span>Decline</span></div>
        <div><button class="cx-rb yes" data-r="yes" aria-label="Accept">${icon('phone', 30)}</button><span>Accept</span></div>
      </div></div>`;
    document.body.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    el.onclick = (e) => {
      const a = e.target.closest('[data-r]')?.dataset.r; if (!a) return;
      a === 'yes' ? this.accept(r) : this.decline(r);
    };
    el.onkeydown = (e) => { if (e.key === 'Escape') this.decline(r); };
    setTimeout(() => $('.cx-rb.yes', el)?.focus({ preventScroll: true }), 50);
    this.startRing();
  },

  closeIncoming(ringId, how) {
    const r = this.incoming.get(ringId);
    if (r?.notif) try { r.notif.close(); } catch {}
    this.incoming.delete(ringId);
    if (this.shown === ringId) {
      const el = $('#cxRing'); this.shown = null;
      if (el) { el.classList.remove('show'); el.classList.add(how === 'yes' ? 'out-yes' : 'out'); setTimeout(() => { el.remove(); this.showNext(); }, 320); }
      else this.showNext();
    }
    if (!this.incoming.size) this.stopRing();
  },

  async accept(r) {
    send({ t: 'callx.answer', channelId: r.channelId });
    this.closeIncoming(r.ringId, 'yes');
    try { this.audio().resume?.(); } catch {}
    if (!(await this.goTo(r.channelId, r.teamId))) return toast('Couldn’t open that call');
    Call.join(r.channelId, { direct: true });
  },
  decline(r) {
    send({ t: 'callx.decline', channelId: r.channelId });
    this.closeIncoming(r.ringId);
  },

  async goTo(channelId, teamId) {
    if (!channel(channelId)) {
      if (teamId && S.teams.some((t) => t.id === teamId)) { if (S.team !== teamId) await openTeam(teamId); }
      else await loadDMs();
    }
    if (!channel(channelId) && !teamId) {
      for (const t of S.teams) {
        const d = await api(`/api/teams/${t.id}`).catch(() => null);
        if (d && d.channels.some((c) => c.id === channelId)) { await openTeam(t.id); break; }
      }
    }
    if (!channel(channelId)) return false;
    if (S.channel !== channelId) await openChannel(channelId);
    return true;
  },

  onRingEnd(m) {
    const r = this.incoming.get(m.ringId); if (!r) return;
    this.closeIncoming(m.ringId);
    if (m.status === 'missed' && m.local) this.onMissed({ from: r.from, channelId: r.channelId, dm: r.dm, channelName: r.channelName, ringId: r.ringId });
  },

  onMissed(m) {
    if (m.ringId && this.missedShown === m.ringId) return;
    this.missedShown = m.ringId;
    $$('.cx-missed').forEach((x) => x.remove());
    const el = document.createElement('div');
    el.className = 'cx-missed';
    el.innerHTML = `<span class="cx-missed-i">${icon('phone', 15)}</span>${avatar(m.from)}<div><b>Missed call</b><small>${esc(m.from?.name || 'Someone')}${m.dm ? '' : ' · #' + esc(m.channelName || '')}</small></div>
      <button class="cx-chip green" data-a="back">${icon('phone', 13)} ${m.dm ? 'Call back' : 'Join'}</button><button class="icon-btn" data-a="x">${icon('x', 14)}</button>`;
    document.body.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    const close = () => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); };
    el.onclick = async (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
      close();
      if (a === 'back' && await this.goTo(m.channelId)) Call.join(m.channelId, { direct: true });
    };
    setTimeout(close, 15000);
  },

  async deepLink(id) {
    // boot opens the channel itself; then offer a one-tap join (browsers need a gesture for audio)
    for (let i = 0; i < 60 && !(channel(id) && S.channel === id); i++) await new Promise((r) => setTimeout(r, 250));
    if (!channel(id) || Call.channelId === id) return;
    const c = channel(id);
    const live = (S.calls[id] || []).length;
    const el = document.createElement('div');
    el.className = 'cx-missed cx-deeplink';
    el.innerHTML = `<span class="cx-missed-i ${live ? 'live' : ''}">${icon('phone', 15)}</span><div><b>${live ? 'Call in progress' : 'Call ended'}</b><small>${c.dm ? esc(c.name) : '#' + esc(c.name)}${live ? ` · ${live} in call` : ''}</small></div>
      <button class="cx-chip green" data-a="join">${icon('phone', 13)} ${live ? 'Join call' : 'Call back'}</button><button class="icon-btn" data-a="x">${icon('x', 14)}</button>`;
    document.body.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    const close = () => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); };
    el.onclick = (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
      close();
      if (a === 'join') Call.join(id, { direct: true });
    };
    setTimeout(close, 45000);
  },

  // ================================================================== ringing: outgoing
  onRingStatus(m) {
    if (m.channelId !== Call.channelId) return;
    if (m.status === 'none') return toast('Nobody to ring');
    const u = m.user || {}, name = (u.name || 'Someone').split(' ')[0];
    if (m.status === 'ringing') this.out.set(u.id, { user: u });
    else {
      const was = this.out.delete(u.id);
      const msg = { declined: `${name} declined`, missed: `${name} didn’t answer`, limited: `Already rang ${name}. Try again in a few seconds` }[m.status];
      if (msg && (was || m.status === 'limited')) toast(msg);
    }
    this.syncRingback(); this.paintTop();
  },

  paintTop() {
    const el = $('#cxRinging'); if (!el) return;
    const names = [...this.out.values()].map((o) => (o.user.name || 'Someone').split(' ')[0]);
    el.classList.toggle('show', !!names.length);
    el.innerHTML = names.length ? `<i></i>Ringing ${esc(names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(' & '))}…` : '';
  },

  syncRingback() {
    const c = channel(Call.channelId);
    const want = !!(Call.channelId && this.out.size && c?.dm && (S.calls[Call.channelId] || []).length <= 1);
    if (want && !this.backLoop) {
      const beep = () => this.tones([[440, 0, 1.1], [480, 0, 1.1]], 0.03, 'sine');
      beep(); this.backLoop = setInterval(beep, 3000);
    } else if (!want && this.backLoop) { clearInterval(this.backLoop); this.backLoop = null; }
  },

  // ================================================================== sound
  audio() { return this.ac || (this.ac = new (window.AudioContext || window.webkitAudioContext)()); },
  /** notes: [[freq, start, dur]] */
  tones(notes, gain = 0.08, type = 'sine') {
    try {
      const ctx = this.audio(); if (ctx.state === 'suspended') ctx.resume?.();
      const t0 = ctx.currentTime + 0.02;
      for (const [f, at, dur] of notes) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = type; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t0 + at);
        g.gain.exponentialRampToValueAtTime(gain, t0 + at + 0.03);
        g.gain.setValueAtTime(gain, t0 + at + Math.max(0.03, dur - 0.12));
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + dur);
        o.connect(g); g.connect(ctx.destination);
        o.start(t0 + at); o.stop(t0 + at + dur + 0.05);
      }
    } catch {}
  },
  chime(kind) {
    if (typeof Social !== 'undefined' && Social.muted) return;
    if (kind === 'join') this.tones([[587, 0, 0.16], [880, 0.09, 0.22]], 0.06, 'triangle');
    else if (kind === 'leave') this.tones([[784, 0, 0.16], [523, 0.09, 0.24]], 0.05, 'triangle');
    else if (kind === 'self') this.tones([[523, 0, 0.14], [659, 0.07, 0.14], [784, 0.14, 0.24]], 0.045, 'triangle');
    else if (kind === 'hand') this.tones([[988, 0, 0.18], [1319, 0.1, 0.3]], 0.04, 'sine');
  },
  startRing() {
    if (this.ringLoop) return;
    const burst = () => {
      // soft two-tone, ~1 s on / 2 s off
      this.tones([[659, 0, 0.45], [988, 0, 0.45], [784, 0.5, 0.5], [1175, 0.5, 0.5]], 0.05, 'sine');
      try { navigator.vibrate?.([400, 150, 400]); } catch {}
    };
    burst(); this.ringLoop = setInterval(burst, 3000);
  },
  stopRing() {
    if (this.ringLoop) { clearInterval(this.ringLoop); this.ringLoop = null; try { navigator.vibrate?.(0); } catch {} }
  },

  // ================================================================== reactions + hands
  onReact(m) {
    if (m.channelId !== Call.channelId) return;
    if (m.hands) this.hands = new Set(m.hands);
    if (m.emoji === '✋') {
      if (m.hand && m.cid !== S.cid) { this.chime('hand'); toast(`${user(m.userId).name.split(' ')[0]} raised their hand`); }
      this.paintHands();
      if (!m.hand) return;
    }
    this.float(m.emoji, m.cid, m.userId);
  },

  float(emoji, cid, userId) {
    const fx = $('#cxFx'); if (!fx) return;
    const view = $('#callView');
    const tile = view && $$('.tile[data-cid]', view).find((t) => t.dataset.cid === cid);
    let x, y;
    if (tile && tile.offsetParent) { const r = tile.getBoundingClientRect(); x = r.left + r.width / 2; y = r.top + r.height * 0.72; }
    else {
      const anchor = (view && $('.cx-dock', view)) || $('#cxPill');
      const r = (anchor && anchor.offsetParent ? anchor : document.body).getBoundingClientRect();
      x = r.left + r.width / 2; y = r.top;
    }
    const el = document.createElement('div');
    el.className = 'cx-float';
    el.style.cssText = `left:${x + (Math.random() - 0.5) * 50}px;top:${y}px;--dx:${(Math.random() - 0.5) * 120}px;--rot:${(Math.random() - 0.5) * 40}deg`;
    el.innerHTML = `<span class="e">${esc(emoji)}</span>${cid === S.cid ? '' : `<span class="n">${esc(user(userId).name.split(' ')[0])}</span>`}`;
    fx.appendChild(el);
    setTimeout(() => el.remove(), 2600);
    while (fx.children.length > 40) fx.firstChild.remove();
  },

  paintHands() {
    const view = $('#callView');
    if (view) $$('.tile[data-cid]', view).forEach((t) => {
      const up = this.hands.has(t.dataset.cid);
      let b = $('.cx-hand', t);
      if (up && !b) { b = document.createElement('span'); b.className = 'cx-hand'; b.innerHTML = icon('hand', 16); t.appendChild(b); }
      if (!up && b) b.remove();
      t.classList.toggle('cx-hand-up', up);
    });
    this.paintDock();
  },
};

// ---- take over the call screen + floating pill + join (app.js stays untouched)
CallX._join = (id) => CallX.__origJoin.call(Call, id);
CallX.__origJoin = Call.join;
Call.join = function (channelId, opts) {
  if ((opts && opts.direct) || this.channelId === channelId || !navigator.mediaDevices) return CallX._join(channelId);
  return CallX.lobby(channelId);
};
const __cxOrigPill = renderCallPill;
renderCallView = function () { CallX.render(); };
renderCallPill = function () { __cxOrigPill(); CallX.paintPill(); };
