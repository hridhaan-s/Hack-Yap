'use strict';
/* Social layer: WhatsApp-style Status (24 h stories), Activity notifications, pings and sounds.
   Uses app.js globals at call time: S, api, send, $, $$, esc, icon, avatar, toast, store, sheet, closeScrim,
   openTeam, openChannel, openDM, renderFeed, uploadBlob, updateTitle, user. */

const STORY_BG = {
  ink: 'linear-gradient(160deg, #1c1c1e, #000)',
  sunset: 'linear-gradient(160deg, #ff375f, #ff9f0a)',
  ocean: 'linear-gradient(160deg, #0a84ff, #5e5ce6)',
  mint: 'linear-gradient(160deg, #30d158, #0a7d6e)',
  grape: 'linear-gradient(160deg, #bf5af2, #5e5ce6)',
  fire: 'linear-gradient(160deg, #ff453a, #8b0000)',
  mono: 'linear-gradient(160deg, #3a3a3c, #111)',
};
const ago = (t) => {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

const Social = {
  notifs: [], unread: 0, stories: [], tab: 'all',
  muted: store.get('muteSounds', false),

  async init() {
    await Promise.all([this.loadNotifs(), this.loadStories()]);
    setInterval(() => this.loadStories(), 5 * 60 * 1000);
  },

  // ================================================================ notifications
  async loadNotifs() {
    const r = await api('/api/notifications').catch(() => null);
    if (!r) return;
    this.notifs = r.items; this.unread = r.unread;
    this.paintBell();
  },
  paintBell() {
    const d = $('#bellDot');
    if (d) { d.textContent = this.unread > 99 ? '99+' : this.unread || ''; d.classList.toggle('show', this.unread > 0); }
    const ab = $('#actBadge'); if (ab) { ab.textContent = this.unread > 99 ? '99+' : this.unread; ab.hidden = !this.unread; }
    updateTitle();
  },
  describe(n) {
    const who = `<b>${esc(n.actor?.name || 'Someone')}</b>`;
    const where = n.dm ? 'in your DM' : n.channelName ? `in <b>#${esc(n.channelName)}</b>` : '';
    if (n.kind === 'mention') return `${who} mentioned you ${where}`;
    if (n.kind === 'reaction') return `${who} reacted ${esc(n.body.split(' ')[0])} to your message`;
    if (n.kind === 'ping') return `${who} pinged you`;
    if (n.kind === 'badge' || n.kind === 'manager') return `${who} ${esc(n.body)}`;
    if (n.kind === 'thread') return `${who} replied in a thread ${where}`;
    if (n.kind === 'meet') return `${esc(n.body.split(' · ')[0] || 'Meet')}`;
    return `${who} ${esc(n.kind)}`;
  },
  preview(n) {
    if (n.kind === 'reaction') return n.body.split(' ').slice(1).join(' ');
    if (n.kind === 'meet') return n.body.split(' · ').slice(1).join(' · ');
    if (n.kind === 'badge' || n.kind === 'manager') return '';
    return n.body;
  },
  onNotif(n) {
    this.notifs.unshift(n); this.unread++;
    this.paintBell();
    this.sound(n.kind === 'ping' ? 'ping' : 'pop');
    this.banner(n);
    if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
      try {
        const d = new Notification(this.describe(n).replace(/<[^>]+>/g, ''), { body: this.preview(n) || '', icon: n.actor?.avatar || '/favicon.svg', tag: `n${n.id}` });
        d.onclick = () => { window.focus(); this.jump(n); d.close(); };
      } catch {}
    }
    if ($('#activity')) this.renderActivity();
  },
  /** In-app banner: big and wavy for pings, small for the rest. */
  banner(n) {
    $$('.nbanner').forEach((b) => b.remove());
    const el = document.createElement('div');
    el.className = `nbanner ${n.kind}`;
    el.innerHTML = `${n.kind === 'ping' ? `<span class="nb-wave">${icon('wave', 20)}</span>` : ''}${avatar(n.actor || {})}
      <div class="nb-txt"><span>${this.describe(n)}</span>${this.preview(n) ? `<small>${esc(this.preview(n).slice(0, 90))}</small>` : ''}</div>
      ${n.kind === 'ping' && n.actor ? `<button class="btn btn-primary nb-reply">Reply</button>` : `<button class="btn btn-secondary nb-view">View</button>`}
      <button class="icon-btn nb-x">${icon('x', 14)}</button>`;
    document.body.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    const close = () => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); };
    el.querySelector('.nb-x').onclick = close;
    el.querySelector('.nb-reply, .nb-view').onclick = () => { close(); n.kind === 'ping' ? openDM(n.actor.id) : this.jump(n); };
    setTimeout(close, n.kind === 'ping' ? 9000 : 5500);
  },
  sound(kind) {
    if (this.muted) return;
    try {
      const ctx = this.ac || (this.ac = new AudioContext());
      const notes = kind === 'ping' ? [[880, 0], [1320, 0.12], [1760, 0.24]] : [[740, 0], [990, 0.08]];
      for (const [f, t] of notes) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0, ctx.currentTime + t);
        g.gain.linearRampToValueAtTime(0.12, ctx.currentTime + t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.35);
        o.connect(g); g.connect(ctx.destination);
        o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.4);
      }
    } catch {}
  },
  toggleMute() { this.muted = !this.muted; store.set('muteSounds', this.muted); toast(this.muted ? 'Notification sounds off' : 'Notification sounds on'); this.renderActivity(); },
  ping(userId, note = '') { send({ t: 'ping', userId, note, channelId: S.channel }); },

  openActivity() {
    if ($('#activity')) return this.closeActivity();
    const el = document.createElement('div');
    el.id = 'activity'; el.className = 'activity';
    document.body.appendChild(el);
    const scrim = document.createElement('div'); scrim.className = 'activity-scrim'; scrim.onclick = () => this.closeActivity();
    document.body.appendChild(scrim);
    requestAnimationFrame(() => { el.classList.add('show'); scrim.classList.add('show'); });
    this.renderActivity();
  },
  closeActivity() {
    const el = $('#activity'), sc = $('.activity-scrim');
    el?.classList.remove('show'); sc?.classList.remove('show');
    setTimeout(() => { el?.remove(); sc?.remove(); }, 280);
  },
  renderActivity() {
    const el = $('#activity'); if (!el) return;
    const kinds = { all: null, mention: 'mention', ping: 'ping', reaction: 'reaction', thread: 'thread' };
    const list = this.notifs.filter((n) => !kinds[this.tab] || n.kind === kinds[this.tab]);
    el.innerHTML = `
      <div class="act-head"><h3>Activity</h3>
        <button class="icon-btn" data-a="mute" title="${this.muted ? 'Sounds off' : 'Sounds on'}">${icon(this.muted ? 'headOff' : 'volume', 17)}</button>
        ${this.unread ? `<button class="btn btn-secondary act-read" data-a="read">Mark all read</button>` : ''}
        ${this.notifs.length ? `<button class="icon-btn" data-a="clear" title="Clear all">${icon('trash', 16)}</button>` : ''}
        <button class="icon-btn" data-a="close">${icon('x', 17)}</button></div>
      <div class="seg act-tabs">${[['all', 'All'], ['mention', 'Mentions'], ['thread', 'Threads'], ['ping', 'Pings'], ['reaction', 'Reactions']].map(([k, l]) => `<button class="${this.tab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}</div>
      <div class="act-list">${list.map((n) => `
        <button class="act-item ${n.read ? '' : 'unread'}" data-n="${n.id}">
          <span class="act-av">${avatar(n.actor || {})}<span class="act-kind ${n.kind}">${icon(({ ping: 'wave', reaction: 'heart', thread: 'thread', meet: 'calendar', badge: 'trophy', manager: 'star' })[n.kind] || 'at', 11)}</span></span>
          <span class="act-txt"><span>${this.describe(n)}</span>${this.preview(n) ? `<small>${esc(this.preview(n).slice(0, 120))}</small>` : ''}<em>${ago(n.at)}</em></span>
          <span class="act-del" data-del="${n.id}" title="Remove">${icon('x', 13)}</span>
        </button>`).join('') || `<div class="act-empty">${icon('bell', 28)}<b>All quiet</b><span>Mentions, pings and reactions land here.</span></div>`}</div>`;
    el.onclick = (e) => {
      const tab = e.target.closest('[data-tab]'); if (tab) { this.tab = tab.dataset.tab; return this.renderActivity(); }
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'close') return this.closeActivity();
      if (a === 'mute') return this.toggleMute();
      if (a === 'read') return this.markRead();
      if (a === 'clear') {
        const b = e.target.closest('[data-a]');
        if (!b.dataset.sure) { b.dataset.sure = 1; b.classList.add('danger-txt'); b.title = 'Click again to clear everything'; return; }
        return api('/api/notifications', { method: 'DELETE' }).then((r) => { this.notifs = []; this.unread = r.unread; this.paintBell(); this.renderActivity(); });
      }
      const del = e.target.closest('[data-del]');
      if (del) {
        e.stopPropagation();
        return api(`/api/notifications/${del.dataset.del}`, { method: 'DELETE' }).then((r) => { this.notifs = this.notifs.filter((x) => x.id !== Number(del.dataset.del)); this.unread = r.unread; this.paintBell(); this.renderActivity(); });
      }
      const it = e.target.closest('[data-n]');
      if (it) { const n = this.notifs.find((x) => x.id === Number(it.dataset.n)); if (n) { this.closeActivity(); this.jump(n); } }
    };
  },
  async markRead(ids) {
    const r = await api('/api/notifications/read', { method: 'POST', body: ids ? { ids } : {} }).catch(() => null);
    if (!r) return;
    for (const n of this.notifs) if (!ids || ids.includes(n.id)) n.read = true;
    this.unread = r.unread;
    this.paintBell(); this.renderActivity();
  },
  /** Open where it happened and flash the message. */
  async jump(n) {
    if (!n.read) this.markRead([n.id]);
    if (n.kind === 'ping' && !n.channelId && n.actor) return openDM(n.actor.id);
    if (n.teamId && n.teamId !== S.team && S.teams.some((t) => t.id === n.teamId)) await openTeam(n.teamId);
    if (n.channelId) {
      if (n.dm && !S.dms.some((d) => d.id === n.channelId)) await loadDMs();
      await openChannel(n.channelId);
    }
    if (!n.messageId) return;
    if (n.kind === 'thread' && typeof Spaces !== 'undefined') Spaces.openThread(n.messageId);
    for (let i = 0; i < 8; i++) {
      const el = $(`.msg[data-id="${n.messageId}"]`);
      if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 2200); return; }
      const ch = S.channel, list = S.messages.get(ch) || [];
      if (!S.hasMore.get(ch)) break;
      const first = list.find((m) => m.id > 0);
      const r = await api(`/api/channels/${ch}/messages?before=${first ? first.id : 0}`).catch(() => ({ messages: [] }));
      S.messages.set(ch, [...r.messages, ...list]); S.hasMore.set(ch, r.messages.length >= 60);
      renderFeed();
    }
    toast('That message is too far back to find');
  },

  // ================================================================ status (stories)
  async loadStories() {
    const r = await api('/api/stories').catch(() => null);
    if (!r) return;
    this.stories = r.feed;
    this.renderStories();
  },
  renderStories() {
    const el = $('#stories'); if (!el) return;
    const mine = this.stories.find((f) => f.user.id === S.me.id);
    const others = this.stories.filter((f) => f.user.id !== S.me.id);
    el.innerHTML = `
      <button class="story ${mine ? 'has seen' : ''}" data-u="${S.me.id}" title="${mine ? 'Your status' : 'Add a status'}">
        <span class="ring">${avatar(S.me)}</span><span class="add" data-add>${icon('plus', 11)}</span><span class="nm">You</span></button>
      ${others.map((f) => `<button class="story has ${f.allViewed ? 'seen' : ''}" data-u="${f.user.id}" title="${esc(f.user.name)}">
        <span class="ring">${avatar(f.user)}</span><span class="nm">${esc(f.user.name.split(' ')[0])}</span></button>`).join('')}`;
    el.classList.toggle('only-me', !others.length);
    $$('.story', el).forEach((b) => b.onclick = (e) => {
      const uid = Number(b.dataset.u);
      if (uid === S.me.id && (e.target.closest('[data-add]') || !mine)) return this.compose();
      this.view(uid);
    });
  },

  compose() {
    let kind = null, file = null, bg = 'grape', preview = null;
    sheet(`<h3>New status</h3><p class="sub">Disappears after 24 hours. Your teammates can see it.</p>
      <div class="sc-pick" id="scPick">
        <button type="button" class="sc-opt" data-k="media">${icon('camera', 26)}<b>Photo or video</b><span>From your device</span></button>
        <button type="button" class="sc-opt" data-k="text"><span class="sc-aa">Aa</span><b>Text</b><span>On a colour</span></button>
      </div>
      <div id="scBody"></div>
      <input type="file" id="scFile" accept="image/*,video/*" hidden>`, (el) => {
      const body = $('#scBody', el);
      const drawText = () => {
        body.innerHTML = `<div class="sc-text" style="background:${STORY_BG[bg]}"><textarea id="scT" maxlength="300" placeholder="Type a status"></textarea></div>
          <div class="sc-bgs">${Object.keys(STORY_BG).map((k) => `<button type="button" data-bg="${k}" class="${k === bg ? 'on' : ''}" style="background:${STORY_BG[k]}"></button>`).join('')}</div>
          <div class="row"><button type="button" class="btn btn-secondary" data-close>Cancel</button><button class="btn btn-primary" id="scPost">Post status</button></div>`;
        $$('[data-bg]', body).forEach((b) => b.onclick = () => { bg = b.dataset.bg; const t = $('#scT', body).value; drawText(); $('#scT', body).value = t; });
        $('#scT', body).focus();
        wire();
      };
      const drawMedia = () => {
        const isVid = /^video\//.test(file.type);
        body.innerHTML = `<div class="sc-media">${isVid ? `<video src="${preview}" autoplay muted loop playsinline></video>` : `<img src="${preview}" alt="">`}</div>
          <input class="input" id="scT" maxlength="300" placeholder="Add a caption…">
          <div class="row"><button type="button" class="btn btn-secondary" data-close>Cancel</button><button class="btn btn-primary" id="scPost">Post status</button></div>`;
        wire();
      };
      const wire = () => {
        $$('[data-close]', body).forEach((b) => b.onclick = closeScrim);
        $('#scPost', body).onclick = async () => {
          const btn = $('#scPost', body); btn.disabled = true; btn.textContent = 'Posting…';
          try {
            let payload = { kind, text: $('#scT', body).value.trim(), bg };
            if (kind !== 'text') {
              let w = 0, h = 0;
              if (kind === 'image') { try { const b = await createImageBitmap(file); w = b.width; h = b.height; } catch {} }
              const up = await uploadBlob(file, file.name || `status.${kind === 'image' ? 'jpg' : 'mp4'}`, { w, h, onProgress: (v) => { btn.textContent = `Uploading ${Math.round(v * 100)}%`; } });
              payload.uploadId = up.id;
            }
            await api('/api/stories', { method: 'POST', body: payload });
            closeScrim(); toast('Status posted'); this.loadStories();
          } catch (x) { toast(x.message); btn.disabled = false; btn.textContent = 'Post status'; }
        };
      };
      $$('.sc-opt', el).forEach((b) => b.onclick = () => {
        if (b.dataset.k === 'text') { kind = 'text'; $('#scPick', el).hidden = true; drawText(); }
        else $('#scFile', el).click();
      });
      $('#scFile', el).onchange = (e) => {
        file = e.target.files[0]; if (!file) return;
        if (file.size > 25 * 1048576) return toast('Status files can be up to 25 MB');
        kind = /^video\//.test(file.type) ? 'video' : 'image';
        preview = URL.createObjectURL(file);
        $('#scPick', el).hidden = true; drawMedia();
      };
    });
  },

  /** Full-screen viewer: progress bars, tap to skip, hold to pause, auto-advance to the next person. */
  view(userId, idx) {
    const order = this.stories.map((f) => f.user.id);
    let ui = order.indexOf(userId); if (ui < 0) return;
    let si = idx ?? Math.max(0, this.stories[ui].stories.findIndex((s) => !s.viewed));
    if (si < 0 || userId === S.me.id) si = idx ?? 0;
    const el = document.createElement('div'); el.className = 'sv'; document.body.appendChild(el);
    let timer = null, start = 0, dur = 5000, elapsed = 0, paused = false, raf = 0;
    const close = () => { cancelAnimationFrame(raf); clearTimeout(timer); el.remove(); document.removeEventListener('keydown', onKey); this.renderStories(); };
    const next = () => { const f = this.stories[ui]; if (si < f.stories.length - 1) { si++; show(); } else if (ui < this.stories.length - 1) { ui++; si = 0; show(); } else close(); };
    const prev = () => { if (si > 0) { si--; show(); } else if (ui > 0) { ui--; si = this.stories[ui].stories.length - 1; show(); } else { elapsed = 0; start = performance.now(); } };
    const tick = () => {
      if (!paused) {
        const v = $('video', el);
        const p = v && v.duration ? v.currentTime / v.duration : (elapsed + performance.now() - start) / dur;
        const bar = $('.sv-bar.cur i', el); if (bar) bar.style.width = `${Math.min(100, p * 100)}%`;
        if (!v && p >= 1) return next();
      }
      raf = requestAnimationFrame(tick);
    };
    const show = () => {
      cancelAnimationFrame(raf);
      const f = this.stories[ui], st = f.stories[si], mine = f.user.id === S.me.id;
      elapsed = 0; start = performance.now(); paused = false;
      const media = st.kind === 'image' ? `<img class="sv-media" src="${esc(st.url)}" alt="">`
        : st.kind === 'video' ? `<video class="sv-media" src="${esc(st.url)}" autoplay playsinline></video>`
        : `<div class="sv-text" style="background:${STORY_BG[st.bg] || STORY_BG.ink}"><p>${esc(st.text)}</p></div>`;
      el.innerHTML = `
        <div class="sv-bg" style="${st.kind === 'image' ? `background-image:url('${esc(st.url)}')` : `background:${STORY_BG[st.bg] || '#000'}`}"></div>
        <div class="sv-card">
          <div class="sv-bars">${f.stories.map((_, i) => `<span class="sv-bar ${i < si ? 'done' : i === si ? 'cur' : ''}"><i></i></span>`).join('')}</div>
          <div class="sv-head">${avatar(f.user)}<div><b>${mine ? 'My status' : esc(f.user.name)}</b><span>${ago(st.at)}</span></div>
            ${mine ? `<button class="icon-btn" data-a="del" title="Delete">${icon('trash', 18)}</button>` : ''}
            <button class="icon-btn" data-a="close" title="Close">${icon('x', 20)}</button></div>
          ${media}
          ${st.text && st.kind !== 'text' ? `<div class="sv-cap">${esc(st.text)}</div>` : ''}
          <div class="sv-tap left" data-a="prev"></div><div class="sv-tap right" data-a="next"></div>
          <div class="sv-foot">${mine
            ? `<button class="sv-views" data-a="views">${icon('eye', 16)} ${st.views || 0} view${st.views === 1 ? '' : 's'}</button><button class="sv-views" data-a="add">${icon('plus', 16)} Add</button>`
            : `<form class="sv-reply" id="svReply"><input placeholder="Reply to ${esc(f.user.name.split(' ')[0])}…" maxlength="500"><button class="send ready">${icon('send', 15)}</button></form>`}</div>
        </div>`;
      const v = $('video', el); if (v) { v.onended = next; v.play().catch(() => {}); }
      if (!mine && !st.viewed) { st.viewed = true; f.allViewed = f.stories.every((x) => x.viewed); api(`/api/stories/${st.id}/view`, { method: 'POST', body: {} }).catch(() => {}); }
      const form = $('#svReply', el);
      if (form) {
        const inp = $('input', form);
        inp.onfocus = () => { paused = true; elapsed += performance.now() - start; v?.pause(); };
        inp.onblur = () => { paused = false; start = performance.now(); v?.play().catch(() => {}); };
        form.onsubmit = async (e) => {
          e.preventDefault();
          const txt = inp.value.trim(); if (!txt) return;
          const r = await api('/api/dms', { method: 'POST', body: { userId: f.user.id } }).catch((x) => { toast(x.message); return null; });
          if (!r) return;
          const quote = st.kind === 'text' ? `“${st.text.slice(0, 60)}”` : st.kind === 'video' ? 'video' : 'photo';
          send({ t: 'msg', channelId: r.dm.id, body: `↩️ Replied to your status (${quote}):\n${txt}`, nonce: 'st' + Date.now() });
          inp.value = ''; inp.blur(); toast('Reply sent');
        };
      }
      raf = requestAnimationFrame(tick);
    };
    el.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button, input, form')) return;
      paused = true; elapsed += performance.now() - start; $('video', el)?.pause();
      el.dataset.down = String(performance.now());
    });
    el.addEventListener('pointerup', (e) => {
      if (e.target.closest('button, input, form')) return;
      const held = performance.now() - Number(el.dataset.down || 0);
      paused = false; start = performance.now(); $('video', el)?.play().catch(() => {});
      if (held < 250) { const a = e.target.closest('[data-a]')?.dataset.a; if (a === 'prev') prev(); else if (a === 'next') next(); }
    });
    el.addEventListener('click', async (e) => {
      const a = e.target.closest('button[data-a]')?.dataset.a; if (!a) return;
      const st = this.stories[ui].stories[si];
      if (a === 'close') close();
      if (a === 'add') { close(); this.compose(); }
      if (a === 'del') { await api(`/api/stories/${st.id}`, { method: 'DELETE' }).catch(() => {}); toast('Status deleted'); close(); this.loadStories(); }
      if (a === 'views') {
        paused = true; elapsed += performance.now() - start;
        const r = await api(`/api/stories/${st.id}/viewers`).catch(() => ({ viewers: [] }));
        const panel = document.createElement('div'); panel.className = 'sv-viewers';
        panel.innerHTML = `<div class="svv-head"><b>Seen by ${r.viewers.length}</b><button class="icon-btn" data-x>${icon('x', 16)}</button></div>
          ${r.viewers.map((v) => `<div class="svv">${avatar(v.user)}<div><b>${esc(v.user.name)}</b><span>${ago(v.at)}</span></div></div>`).join('') || '<div class="svv-empty">No views yet</div>'}`;
        $('.sv-card', el).appendChild(panel);
        panel.querySelector('[data-x]').onclick = (ev) => { ev.stopPropagation(); panel.remove(); paused = false; start = performance.now(); };
      }
    });
    const onKey = (e) => { if (e.target.closest?.('input')) return; if (e.key === 'Escape') close(); if (e.key === 'ArrowRight') next(); if (e.key === 'ArrowLeft') prev(); };
    document.addEventListener('keydown', onKey);
    show();
  },
};

// ====================================================================== push notifications + install
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function urlB64(s) {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}
const Push = {
  reg: null, installEvt: null, on: false,
  supported() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; },
  async init() {
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); this.installEvt = e; });
    if (!('serviceWorker' in navigator)) return;
    try { this.reg = await navigator.serviceWorker.register('/sw.js'); } catch (e) { console.warn('sw', e); return; }
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.t === 'open') openFromUrl(e.data.url); });
    if (!this.supported()) return;
    const sub = await this.reg.pushManager.getSubscription().catch(() => null);
    this.on = !!sub && Notification.permission === 'granted';
    if (this.on) this.subscribe(true); // keep the server's copy fresh
    else if (Notification.permission !== 'denied' && !store.get('pushAsked')) setTimeout(() => this.nudge(), 5000);
  },
  async subscribe(silent) {
    if (!this.supported() || !this.reg) {
      if (!silent) toast(isIOS && !isStandalone() ? 'On iPhone: tap Share → Add to Home Screen, then open Hack Yap from there' : 'This browser can’t do push notifications');
      return false;
    }
    const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (perm !== 'granted') { if (!silent) toast('Notifications are blocked. Allow them in your browser’s site settings.'); return false; }
    try {
      const { key } = await api('/api/push/key');
      let sub = await this.reg.pushManager.getSubscription();
      if (!sub) sub = await this.reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64(key) });
      await api('/api/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
      this.on = true;
      if (!silent) toast('Notifications on');
      return true;
    } catch (e) { if (!silent) toast('Couldn’t turn on notifications'); console.warn(e); return false; }
  },
  async off() {
    const sub = await this.reg?.pushManager.getSubscription();
    if (sub) { await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
    this.on = false; toast('Push notifications off');
  },
  async test() {
    const r = await api('/api/push/test', { method: 'POST', body: {} }).catch(() => ({ sent: 0 }));
    toast(r.sent ? 'Test sent: check your notifications' : 'Turn notifications on first');
  },
  async install() {
    if (this.installEvt) { this.installEvt.prompt(); const r = await this.installEvt.userChoice.catch(() => null); if (r?.outcome === 'accepted') toast('Installed'); this.installEvt = null; return; }
    if (isStandalone()) return toast('Already installed');
    toast(isIOS ? 'Tap Share → Add to Home Screen' : 'Use your browser menu → Install Hack Yap');
  },
  nudge() {
    if (this.on || $('.push-nudge')) return;
    const el = document.createElement('div');
    el.className = 'push-nudge';
    el.innerHTML = `<span class="pn-ic">${icon('bell', 20)}</span><div><b>Don’t miss pings</b><span>Get DMs, mentions and pings even when Hack Yap is closed.</span></div>
      <button class="btn btn-primary" data-a="on">Turn on</button><button class="icon-btn" data-a="later" title="Not now">${icon('x', 15)}</button>`;
    document.body.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    const close = () => { store.set('pushAsked', true); el.classList.remove('show'); setTimeout(() => el.remove(), 300); };
    el.onclick = async (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
      if (a === 'on') await this.subscribe();
      close();
    };
  },
  sheet() {
    const perm = 'Notification' in window ? Notification.permission : 'unsupported';
    sheet(`<h3>Notifications</h3><p class="sub">DMs, @mentions, pings and reactions, even when Hack Yap is closed.</p>
      <div class="pn-rows">
        <div class="pn-row"><div><b>Push notifications</b><span>${this.on ? 'On for this device' : perm === 'denied' ? 'Blocked in browser settings' : 'Off'}</span></div>
          ${this.on ? `<button class="btn btn-secondary" data-a="off">Turn off</button>` : `<button class="btn btn-primary" data-a="on">Turn on</button>`}</div>
        <div class="pn-row"><div><b>Sounds</b><span>Chime for pings and mentions while the app is open</span></div><button class="btn btn-secondary" data-a="sound">${Social.muted ? 'Unmute' : 'Mute'}</button></div>
        ${this.on ? `<div class="pn-row"><div><b>Test it</b><span>Sends a notification to this device</span></div><button class="btn btn-secondary" data-a="test">Send test</button></div>` : ''}
        <div class="pn-row"><div><b>Install the app</b><span>${isStandalone() ? 'Installed' : isIOS ? 'iPhone needs this for notifications: Share → Add to Home Screen' : 'Own window, dock icon, opens faster'}</span></div>${isStandalone() ? '' : `<button class="btn btn-secondary" data-a="install">Install</button>`}</div>
      </div>
      <div class="row"><button type="button" class="btn btn-secondary" data-close>Done</button></div>`, (el) => {
      el.onclick = async (e) => {
        const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
        if (a === 'on') await this.subscribe();
        if (a === 'off') await this.off();
        if (a === 'test') return this.test();
        if (a === 'sound') Social.toggleMute();
        if (a === 'install') return this.install();
        closeScrim(); this.sheet();
      };
    });
  },
};

/** Open the chat a notification points at: /app?open=<channelId>&msg=<messageId> or /app?dm=<userId>. */
async function openFromUrl(url) {
  const u = new URL(url, location.origin), q = u.searchParams;
  if (q.get('dm')) return openDM(Number(q.get('dm')));
  const ch = Number(q.get('open')); if (!ch) return;
  let teamId = null;
  if (!S.dms.some((d) => d.id === ch) && !S.channels.some((c) => c.id === ch)) {
    await loadDMs();
    if (!S.dms.some((d) => d.id === ch)) {
      for (const t of S.teams) {
        const r = await api(`/api/teams/${t.id}`).catch(() => null);
        if (r && r.channels.some((c) => c.id === ch)) { teamId = t.id; break; }
      }
    }
  }
  Social.jump({ read: true, channelId: ch, messageId: Number(q.get('msg')) || null, teamId, dm: S.dms.some((d) => d.id === ch) });
}
