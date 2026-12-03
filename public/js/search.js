'use strict';
/* Universal search (Slack-style): one overlay for messages, people, channels and files.
   Syntax: free text, "exact phrase", from:@handle|me, in:#channel|@handle, has:file|image|link|code|pin,
   before:/after:/on:YYYY-MM-DD, during:today|yesterday|week|month. Server: GET /api/search. */

const SX_ICONS = {
  image: '<rect x="3" y="3" width="18" height="18" rx="2.5"/><circle cx="8.5" cy="8.5" r="1.6"/><path d="m21 15-5-5L5 21"/>',
  pin: '<path d="M12 17v5M8.5 3h7l-1 6.5 3.5 3.5H6l3.5-3.5z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  enter: '<path d="M9 10 4 15l5 5"/><path d="M20 4v7a4 4 0 0 1-4 4H4"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  external: '<path d="M14 3h7v7M10 14 21 3M19 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5"/>',
  sort: '<path d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
};
const sxIcon = (n, s = 16) => (typeof ICONS !== 'undefined' && ICONS[n] && !SX_ICONS[n]) ? icon(n, s)
  : `<svg class="icon" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${SX_ICONS[n] || ''}</svg>`;

const Search = {
  el: null, q: '', tab: 'all', sort: 'relevant', data: null, sel: 0, items: [], ctrl: null, timer: null, busy: false, pop: null, lastFocus: null,
  TABS: [['all', 'All'], ['messages', 'Messages'], ['people', 'People'], ['channels', 'Channels'], ['files', 'Files']],
  RECENT: 'freq.recentSearch',
  ALL_LIMIT: { people: 4, channels: 4, messages: 8, files: 4 },

  // ------------------------------------------------------------ open / close
  open(prefill = '') {
    if (!this.el) this.mount();
    this.lastFocus = document.activeElement;
    this.el.classList.add('show');
    const input = this.input;
    if (prefill || !this.el.dataset.opened) {
      input.value = String(prefill || '');
      this.tab = 'all';
      this.onInput(true);
    } else this.render();
    this.el.dataset.opened = '1';
    requestAnimationFrame(() => { input.focus(); const n = input.value.length; input.setSelectionRange(n, n); });
  },
  close() {
    if (!this.el || !this.el.classList.contains('show')) return;
    this.closePop();
    this.ctrl?.abort(); this.ctrl = null;
    clearTimeout(this.timer); this.timer = null;
    this.setBusy(false);
    this.el.classList.remove('show');
    this.input.blur();
  },
  isOpen() { return !!this.el?.classList.contains('show'); },

  mount() {
    const el = document.createElement('div');
    el.className = 'sx-ov';
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Search');
    el.innerHTML = `<div class="sx">
      <div class="sx-bar">
        <span class="sx-glass">${icon('search', 20)}</span>
        <input class="sx-input" type="search" enterkeyhint="search" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"
          placeholder="Search messages, people, channels and files" aria-label="Search" aria-controls="sxBody">
        <button class="sx-clear" type="button" aria-label="Clear search" hidden>${icon('x', 14)}</button>
        <kbd class="kbd sx-esc">esc</kbd>
        <button class="sx-cancel" type="button">Cancel</button>
      </div>
      <div class="sx-progress"></div>
      <div class="sx-chips" role="toolbar" aria-label="Filters"></div>
      <div class="sx-tabs" role="tablist"></div>
      <div class="sx-body" id="sxBody" role="listbox"></div>
      <div class="sx-foot">
        <span><kbd class="kbd">↑</kbd><kbd class="kbd">↓</kbd> move</span><span><kbd class="kbd">↵</kbd> open</span>
        <span><kbd class="kbd">tab</kbd> switch</span><span><kbd class="kbd">esc</kbd> close</span>
        <button class="sx-sort" type="button" title="Sort results"></button>
      </div>
    </div>`;
    document.body.appendChild(el);
    this.el = el;
    this.panel = $('.sx', el);
    this.input = $('.sx-input', el);
    this.body = $('.sx-body', el);

    el.addEventListener('mousedown', (e) => { if (e.target === el) this.close(); });
    el.addEventListener('keydown', (e) => this.onKey(e));
    this.input.addEventListener('input', () => this.onInput());
    $('.sx-clear', el).onclick = () => { this.input.value = ''; this.onInput(true); this.input.focus(); };
    $('.sx-cancel', el).onclick = () => this.close();
    $('.sx-sort', el).onclick = () => { this.sort = this.sort === 'relevant' ? 'recent' : 'relevant'; this.paintSort(); this.search(); };
    this.paintSort();

    // results: hover selects, click runs (secondary buttons carry data-act)
    this.body.addEventListener('mousemove', (e) => {
      const it = e.target.closest('[data-i]'); if (!it) return;
      const i = Number(it.dataset.i); if (i !== this.sel) { this.sel = i; this.paintSel(false); }
    });
    this.body.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]');
      if (act) { e.stopPropagation(); return this.action(act.dataset.act, act); }
      const it = e.target.closest('[data-i]');
      if (it) this.run(Number(it.dataset.i));
    });
    this.panel.addEventListener('click', (e) => {
      if (this.pop && !e.target.closest('.sx-pop') && !e.target.closest('.sx-chip')) this.closePop();
    });
  },

  // ------------------------------------------------------------ input + fetching
  onInput(now = false) {
    this.q = this.input.value;
    $('.sx-clear', this.el).hidden = !this.q;
    this.paintChips();
    clearTimeout(this.timer);
    if (!this.q.trim()) {
      this.ctrl?.abort(); this.ctrl = null; this.data = null; this.setBusy(false); this.sel = 0; this.render();
      return;
    }
    if (now) this.search(); else this.timer = setTimeout(() => { this.timer = null; this.search(); }, 200);
  },
  async search(more = null) {
    const q = this.q.trim();
    if (!q) return;
    if (more && !this.data) return;
    this.ctrl?.abort();
    const ctrl = this.ctrl = new AbortController();
    const params = new URLSearchParams({
      q, type: more || 'all', limit: String(more ? 30 : 20), offset: String(more ? this.data[more].length : 0),
      sort: this.sort, tz: String(new Date().getTimezoneOffset()),
    });
    this.setBusy(true);
    try {
      const r = await api('/api/search?' + params, { signal: ctrl.signal });
      if (ctrl !== this.ctrl) return;
      if (more) {
        const seen = new Set(this.data[more].map((x) => more === 'files' ? x.messageId + ':' + x.id : x.id));
        this.data[more].push(...r[more].filter((x) => !seen.has(more === 'files' ? x.messageId + ':' + x.id : x.id)));
        this.data.total[more] = r.total[more];
      } else { this.data = r; this.sel = 0; }
      this.render(!!more);
    } catch (e) {
      if (e.name !== 'AbortError' && ctrl === this.ctrl) toast(e.message || 'Search failed');
    } finally {
      if (ctrl === this.ctrl) { this.setBusy(false); this.ctrl = null; }
    }
  },
  setBusy(on) { this.busy = on; this.el?.classList.toggle('busy', on); },
  paintSort() { $('.sx-sort', this.el).innerHTML = `${sxIcon('sort', 13)} ${this.sort === 'relevant' ? 'Most relevant' : 'Newest first'}`; },

  // ------------------------------------------------------------ query helpers
  /** Free-text words in the query (no filters), for client-side highlighting. */
  words() {
    const out = [];
    const re = /([a-z]+):(?:"[^"]*"?|\S*)|"([^"]*)"?|(\S+)/gi;
    let m;
    while ((m = re.exec(this.q))) {
      if (m[1] && ['from', 'in', 'has', 'is', 'before', 'after', 'on', 'during'].includes(m[1].toLowerCase())) continue;
      const w = (m[2] ?? m[3] ?? m[0]).replace(/^[@#]/, '').trim();
      if (w) out.push(w);
    }
    return out;
  },
  /** Escape, then turn \u0001…\u0002 markers into <mark>. */
  hl(s) {
    return esc(s).replace(/\u0001([^\u0001\u0002]*)\u0002/g, '<mark>$1</mark>').replace(/[\u0001\u0002]/g, '');
  },
  /** Highlight the query's words inside a short string (names, channels, file names). */
  mark(s) {
    const ws = this.words().filter((w) => w.length).sort((a, b) => b.length - a.length);
    const raw = String(s ?? '').replace(/[\u0001\u0002]/g, '');
    if (!ws.length) return esc(raw);
    const re = new RegExp('(?<![\\p{L}\\p{N}])(?:' + ws.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'giu');
    return this.hl(raw.replace(re, (x) => '\u0001' + x + '\u0002'));
  },
  tokens() { return this.q.match(/[a-z]+:(?:"[^"]*"?|\S*)/gi) || []; },
  hasToken(tok) { return this.tokens().some((t) => t.toLowerCase() === tok.toLowerCase()); },
  /** Add (or replace same-kind) filter token; toggles has:/is: tokens. */
  setToken(tok, { replace = null, toggle = false } = {}) {
    let v = this.input.value;
    if (toggle && this.hasToken(tok)) {
      v = v.replace(new RegExp(`(^|\\s)${tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s|$)`, 'gi'), ' ');
    } else {
      if (replace) v = v.replace(new RegExp(`(^|\\s)(${replace}):(?:"[^"]*"?|\\S*)`, 'gi'), ' ');
      v = v.trimEnd() + (v.trim() ? ' ' : '') + tok + ' ';
    }
    this.input.value = v.replace(/\s{2,}/g, ' ').replace(/^\s+/, '');
    this.closePop();
    this.onInput(true);
    this.input.focus();
    const n = this.input.value.length; this.input.setSelectionRange(n, n);
  },

  // ------------------------------------------------------------ recent searches
  recent() {
    try { const a = JSON.parse(localStorage.getItem(this.RECENT) || '[]'); return Array.isArray(a) ? a.filter((x) => typeof x === 'string').slice(0, 8) : []; } catch { return []; }
  },
  remember(q = this.q) {
    q = String(q || '').trim(); if (!q) return;
    const list = [q, ...this.recent().filter((x) => x !== q)].slice(0, 8);
    try { localStorage.setItem(this.RECENT, JSON.stringify(list)); } catch {}
  },
  forget(q) {
    const list = q == null ? [] : this.recent().filter((x) => x !== q);
    try { localStorage.setItem(this.RECENT, JSON.stringify(list)); } catch {}
    this.render();
  },

  // ------------------------------------------------------------ filter chips + popovers
  paintChips() {
    const has = (t) => this.hasToken(t);
    const any = (k) => this.tokens().some((t) => t.toLowerCase().startsWith(k + ':'));
    const dateOn = ['on', 'during', 'before', 'after'].some(any);
    const chip = (key, label, ic, on, drop) =>
      `<button type="button" class="sx-chip ${on ? 'on' : ''}" data-chip="${key}">${ic}<span>${label}</span>${drop ? sxIcon('chevron', 12) : ''}</button>`;
    const val = (k) => { const t = this.tokens().find((x) => x.toLowerCase().startsWith(k + ':')); return t ? t.slice(k.length + 1) : ''; };
    $('.sx-chips', this.el).innerHTML =
      chip('from', any('from') ? esc('From ' + val('from')) : 'From', icon('user', 14), any('from'), true) +
      chip('in', any('in') ? esc('In ' + val('in')) : 'In', icon('hash', 14), any('in'), true) +
      chip('has:file', 'Files', icon('clip', 14), has('has:file')) +
      chip('has:image', 'Images', sxIcon('image', 14), has('has:image')) +
      chip('has:link', 'Links', icon('link', 14), has('has:link')) +
      chip('has:code', 'Code', icon('code', 14), has('has:code')) +
      chip('has:pin', 'Pinned', sxIcon('pin', 14), has('has:pin')) +
      chip('date', dateOn ? esc(['on', 'during', 'before', 'after'].filter(any).map((k) => k + ' ' + val(k)).join(', ')) : 'Date', icon('calendar', 14), dateOn, true);
    $$('.sx-chip', this.el).forEach((b) => b.onclick = (e) => {
      e.stopPropagation();
      const k = b.dataset.chip;
      if (k.startsWith('has:')) return this.setToken(k, { toggle: true });
      if (this.pop?.dataset.for === k) return this.closePop();
      this.openPop(k, b);
    });
  },
  people() {
    const map = new Map();
    const add = (u) => { if (u && u.id && u.handle && !map.has(u.id)) map.set(u.id, u); };
    try { for (const u of S.members.values()) add(u); for (const d of S.dms) for (const u of d.members) add(u); } catch {}
    return [...map.values()].sort((a, b) => (b.id === S.me?.id) - (a.id === S.me?.id) || a.name.localeCompare(b.name));
  },
  openPop(kind, anchor) {
    this.closePop();
    const pop = document.createElement('div');
    pop.className = 'sx-pop'; pop.dataset.for = kind;
    let options = [];
    if (kind === 'from') {
      options = this.people().map((u) => ({ tok: u.id === S.me?.id ? 'from:me' : `from:@${u.handle}`, html: `${avatar(u)}<span class="nm">${esc(u.name)}${u.id === S.me?.id ? ' <small>(you)</small>' : ''}</span><small>@${esc(u.handle)}</small>`, key: (u.name + ' ' + u.handle).toLowerCase() }));
    } else if (kind === 'in') {
      const team = (typeof teamOf === 'function' && teamOf(S.team)?.name) || '';
      options = [
        ...(S.channels || []).map((c) => ({ tok: `in:#${c.name}`, html: `${icon('hash', 15)}<span class="nm">${esc(c.name)}</span><small>${esc(team)}</small>`, key: c.name.toLowerCase() })),
        ...(S.dms || []).filter((d) => typeof dmOthers === 'function' && dmOthers(d).length === 1).map((d) => {
          const u = dmOthers(d)[0];
          return { tok: `in:@${u.handle}`, html: `${avatar(u)}<span class="nm">${esc(u.name)}</span><small>DM</small>`, key: (u.name + ' ' + u.handle).toLowerCase() };
        }),
      ];
    }
    if (kind === 'date') {
      const today = new Date();
      const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      pop.innerHTML = `<div class="sx-pop-list">
          ${[['during:today', 'Today'], ['during:yesterday', 'Yesterday'], ['during:week', 'Past 7 days'], ['during:month', 'Past 30 days']]
            .map(([t, l]) => `<button type="button" class="sx-opt" data-tok="${t}">${sxIcon('clock', 15)}<span class="nm">${l}</span><small>${t}</small></button>`).join('')}
        </div>
        <div class="sx-pop-date"><input type="date" max="${iso}" value="${iso}" aria-label="Date">
          <div class="sx-seg"><button type="button" data-d="on">On</button><button type="button" data-d="before">Before</button><button type="button" data-d="after">After</button></div>
        </div>`;
      $$('[data-d]', pop).forEach((b) => b.onclick = () => {
        const v = $('input', pop).value;
        if (/^\d{4}-\d{2}-\d{2}$/.test(v)) this.setToken(`${b.dataset.d}:${v}`, { replace: b.dataset.d === 'on' ? 'on|during|before|after' : `on|during|${b.dataset.d}` });
      });
    } else {
      pop.innerHTML = `<input class="sx-pop-q" placeholder="${kind === 'from' ? 'Find a person' : 'Find a channel or DM'}" autocomplete="off" spellcheck="false">
        <div class="sx-pop-list"></div>`;
      const list = $('.sx-pop-list', pop), pq = $('.sx-pop-q', pop);
      const draw = () => {
        const t = pq.value.trim().toLowerCase();
        const shown = options.filter((o) => !t || o.key.includes(t)).slice(0, 40);
        list.innerHTML = shown.map((o, i) => `<button type="button" class="sx-opt ${i === 0 && t ? 'on' : ''}" data-tok="${esc(o.tok)}">${o.html}</button>`).join('')
          || `<div class="sx-pop-empty">${t ? `Press Enter to use <b>${esc(kind)}:${kind === 'in' && !/^[@#]/.test(t) ? '#' : kind === 'from' && !t.startsWith('@') && t !== 'me' ? '@' : ''}${esc(t)}</b>` : 'Nothing here yet'}</div>`;
      };
      pq.oninput = draw;
      pq.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault(); e.stopPropagation();
          const first = $('.sx-opt', list);
          const t = pq.value.trim().replace(/\s+/g, '');
          if (first) this.setToken(first.dataset.tok, { replace: kind });
          else if (t) this.setToken(`${kind}:${kind === 'in' && !/^[@#]/.test(t) ? '#' : kind === 'from' && !t.startsWith('@') && t !== 'me' ? '@' : ''}${t}`, { replace: kind });
        }
      };
      draw();
    }
    pop.addEventListener('click', (e) => {
      const o = e.target.closest('[data-tok]'); if (!o) return;
      this.setToken(o.dataset.tok, { replace: kind === 'date' ? 'on|during|before|after' : kind });
    });
    this.panel.appendChild(pop);
    const pr = this.panel.getBoundingClientRect(), ar = anchor.getBoundingClientRect();
    const left = Math.max(8, Math.min(ar.left - pr.left, pr.width - pop.offsetWidth - 8));
    pop.style.left = left + 'px'; pop.style.top = (ar.bottom - pr.top + 6) + 'px';
    anchor.classList.add('open');
    this.pop = pop;
    $('.sx-pop-q', pop)?.focus();
  },
  closePop() {
    if (!this.pop) return;
    this.pop.remove(); this.pop = null;
    $$('.sx-chip.open', this.el).forEach((b) => b.classList.remove('open'));
  },

  // ------------------------------------------------------------ keyboard
  onKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      if (this.pop) { this.closePop(); this.input.focus(); } else this.close();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { this.close(); return; } // let the palette open
    if (this.pop && e.target.closest('.sx-pop')) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!this.items.length) return;
      e.preventDefault();
      const n = this.items.length;
      this.sel = (this.sel + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
      this.paintSel(true);
    } else if (e.key === 'Enter' && e.target === this.input) {
      e.preventDefault();
      if (this.timer) { clearTimeout(this.timer); this.timer = null; this.search(); return; }
      if (this.items[this.sel]) this.run(this.sel); else this.remember();
    } else if (e.key === 'Tab' && !e.altKey && !e.ctrlKey && !e.metaKey && this.q.trim()) {
      e.preventDefault();
      const i = this.TABS.findIndex(([k]) => k === this.tab);
      this.setTab(this.TABS[(i + (e.shiftKey ? -1 : 1) + this.TABS.length) % this.TABS.length][0]);
    }
  },
  setTab(t) {
    if (this.tab === t) return;
    this.tab = t; this.sel = 0; this.render();
    this.body.scrollTop = 0;
    $('.sx-tab.on', this.el)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  },
  paintSel(scroll) {
    $$('[data-i]', this.body).forEach((el) => el.classList.toggle('on', Number(el.dataset.i) === this.sel));
    const on = $(`[data-i="${this.sel}"]`, this.body);
    if (on) { this.input.setAttribute('aria-activedescendant', on.id); if (scroll) on.scrollIntoView({ block: 'nearest' }); }
  },
  run(i) {
    const it = this.items[i]; if (!it) return;
    if (it.keep) return it.run();
    if (this.q.trim()) this.remember();
    it.run();
  },
  action(act, el) {
    const d = this.data;
    if (act === 'clear-recent') return this.forget();
    if (act === 'forget') return this.forget(el.dataset.q);
    if (act === 'tab') return this.setTab(el.dataset.tab);
    if (act === 'profile') { this.remember(); return window.open('/' + encodeURIComponent(el.dataset.h), '_blank', 'noopener'); }
    if (act === 'goto' && d) { const f = d.files[Number(el.dataset.f)]; if (f) { this.remember(); this.jump({ id: f.messageId, ...f }); } }
  },

  // ------------------------------------------------------------ actions
  jump(m) {
    this.close();
    const n = { read: true, channelId: m.channelId, messageId: m.id, teamId: m.teamId, dm: !!m.dm };
    if (typeof Social !== 'undefined' && Social.jump) return Social.jump(n);
    if (m.teamId && m.teamId !== S.team) openTeam(m.teamId).then(() => openChannel(m.channelId)); else openChannel(m.channelId);
  },
  openPerson(u) {
    this.close();
    if (u.id === S.me?.id) return window.open('/' + encodeURIComponent(u.handle), '_blank', 'noopener');
    openDM(u.id);
  },
  openChan(c) {
    this.close();
    (c.teamId !== S.team ? openTeam(c.teamId).then(() => openChannel(c.id)) : openChannel(c.id));
  },
  openFile(f) {
    if (/^image\//.test(f.mime) || f.mime === 'application/pdf' || /^video\//.test(f.mime)) { window.open(f.url, '_blank', 'noopener'); return; }
    this.jump({ id: f.messageId, ...f });
  },

  // ------------------------------------------------------------ rendering
  when(ms) {
    const d = new Date(ms), now = new Date();
    if (d.toDateString() === now.toDateString()) return timeOf(ms);
    const y = new Date(now); y.setDate(now.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return 'Yesterday';
    return d.toLocaleDateString([], d.getFullYear() === now.getFullYear() ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
  },
  whereHTML(x) {
    if (x.dm) {
      const names = (x.dmWith || []).map((u) => u.name.split(' ')[0]);
      return `<span class="sx-where">${icon('chat', 12)}${esc(names.length ? names.join(', ') : 'Note to self')}</span>`;
    }
    return `<span class="sx-where">${icon('hash', 12)}${esc(x.channelName || '')}${x.teamName && (S.teams?.length || 0) > 1 ? `<i>${esc(x.teamName)}</i>` : ''}</span>`;
  },
  size(b) { return typeof fmtSize === 'function' ? fmtSize(b) : `${Math.round((b || 0) / 1024)} KB`; },
  fileIcon(f) {
    if (/^image\//.test(f.mime)) return `<span class="sx-thumb"><img src="${esc(f.url)}" alt="" loading="lazy" decoding="async"></span>`;
    const ext = (String(f.name).split('.').pop() || '').slice(0, 4).toUpperCase();
    return `<span class="sx-thumb doc">${icon('file', 18)}<b>${esc(ext)}</b></span>`;
  },

  render(keepSel = false) {
    if (!this.el) return;
    const q = this.q.trim();
    const items = this.items = [];
    const add = (run, extra = {}) => { items.push({ run, ...extra }); return items.length - 1; };
    const row = (i, cls, inner) => `<div class="sx-item ${cls}" id="sx-i${i}" role="option" data-i="${i}">${inner}</div>`;
    $('.sx-tabs', this.el).hidden = !q;
    if (!keepSel) this.sel = 0;

    // ---- empty state: recent searches + cheat-sheet
    if (!q) {
      const rec = this.recent();
      let html = '';
      if (rec.length) {
        html += `<div class="sx-sec"><div class="sx-h"><span>Recent searches</span><button type="button" class="sx-link" data-act="clear-recent">Clear</button></div>`;
        for (const r of rec) {
          const i = add(() => { this.input.value = r; this.onInput(true); }, { keep: true });
          html += row(i, 'sx-recent', `<span class="sx-ic">${sxIcon('clock', 16)}</span><span class="sx-recent-q">${esc(r)}</span>
            <button type="button" class="sx-x" data-act="forget" data-q="${esc(r)}" aria-label="Remove">${icon('x', 12)}</button>`);
        }
        html += '</div>';
      }
      const tips = [
        ['from:@', 'from:@handle', 'Messages from someone (or from:me)'],
        ['in:#', 'in:#channel', 'In a channel, or in:@handle for a DM'],
        ['has:file ', 'has:file', 'Also has:image, has:link, has:code, has:pin'],
        ['"', '"exact phrase"', 'Words in this exact order'],
        ['during:week ', 'during:week', 'today, yesterday, week, month'],
        ['after:', 'before: / after: / on:', 'A date like 2025-06-30'],
      ];
      html += `<div class="sx-sec"><div class="sx-h"><span>Search smarter</span></div><div class="sx-tips">`;
      for (const [ins, code, desc] of tips) {
        const i = add(() => { const v = this.input.value; this.input.value = v + (v && !/\s$/.test(v) ? ' ' : '') + ins; this.onInput(); this.input.focus(); }, { keep: true });
        html += row(i, 'sx-tip', `<code>${esc(code)}</code><span>${esc(desc)}</span>`);
      }
      html += '</div></div>';
      this.body.innerHTML = html;
      this.paintSel(false);
      return;
    }

    // ---- tabs with counts
    const d = this.data;
    const tot = d?.total || {};
    const sum = (tot.messages || 0) + (tot.people || 0) + (tot.channels || 0) + (tot.files || 0);
    const count = (k) => (d ? (k === 'all' ? sum : tot[k] || 0) : '');
    const fmt = (n) => (n === '' ? '' : n > 999 ? '999+' : String(n));
    $('.sx-tabs', this.el).innerHTML = this.TABS.map(([k, l]) =>
      `<button type="button" role="tab" aria-selected="${this.tab === k}" class="sx-tab ${this.tab === k ? 'on' : ''}" data-tab="${k}">${l}${d ? `<span>${fmt(count(k))}</span>` : ''}</button>`).join('');
    $$('.sx-tab', this.el).forEach((b) => b.onclick = () => this.setTab(b.dataset.tab));

    if (!d) {
      this.body.innerHTML = `<div class="sx-skel">${'<div class="sx-sk"><i></i><div><b></b><span></span></div></div>'.repeat(4)}</div>`;
      return;
    }

    const all = this.tab === 'all';
    const show = (g) => all || this.tab === g;
    const lim = (g) => (all ? this.ALL_LIMIT[g] : Infinity);
    let html = '';
    const head = (g, label) => `<div class="sx-h"><span>${label}<em>${fmt(tot[g] || 0)}</em></span>${all && (tot[g] || 0) > this.ALL_LIMIT[g]
      ? `<button type="button" class="sx-link" data-act="tab" data-tab="${g}">See all ${sxIcon('arrow', 12)}</button>` : ''}</div>`;

    if (show('people') && d.people.length) {
      html += `<div class="sx-sec">${head('people', 'People')}`;
      d.people.slice(0, lim('people')).forEach((u) => {
        const i = add(() => this.openPerson(u));
        html += row(i, 'sx-person', `<span class="sx-av">${avatar(u)}<span class="presence ${u.online ? 'on' : ''}"></span></span>
          <div class="sx-main"><div class="sx-line"><b>${this.mark(u.name)}</b><small>@${this.mark(u.handle)}</small>${u.me ? '<small class="sx-you">you</small>' : ''}</div>
          ${u.status ? `<div class="sx-sub">${esc(u.status)}</div>` : ''}</div>
          <div class="sx-acts">${u.me ? '' : `<span class="sx-btn primary">${icon('chat', 13)}Message</span>`}
          <button type="button" class="sx-btn" data-act="profile" data-h="${esc(u.handle)}">Profile</button></div>`);
      });
      html += '</div>';
    }
    if (show('channels') && d.channels.length) {
      html += `<div class="sx-sec">${head('channels', 'Channels')}`;
      d.channels.slice(0, lim('channels')).forEach((c) => {
        const i = add(() => this.openChan(c));
        html += row(i, 'sx-chan', `<span class="sx-ic hash">${icon('hash', 17)}</span>
          <div class="sx-main"><div class="sx-line"><b>${this.mark(c.name)}</b>${c.teamName ? `<small>${esc(c.teamName)}</small>` : ''}</div>
          ${c.topic ? `<div class="sx-sub">${this.mark(c.topic)}</div>` : ''}</div>
          <span class="sx-go">${sxIcon('enter', 14)}</span>`);
      });
      html += '</div>';
    }
    if (show('messages') && d.messages.length) {
      html += `<div class="sx-sec">${head('messages', 'Messages')}`;
      d.messages.slice(0, lim('messages')).forEach((m) => {
        const i = add(() => this.jump(m));
        const files = (m.files || []).slice(0, 4).map((f) => `<span class="sx-fchip">${/^image\//.test(f.mime) ? sxIcon('image', 12) : icon('file', 12)}${esc(f.name)}</span>`).join('');
        const snippet = String(m.snippet || '').trim();
        html += row(i, 'sx-msg', `${avatar(m.user)}
          <div class="sx-main"><div class="sx-line"><b>${esc(m.user?.name || 'Someone')}</b>${this.whereHTML(m)}<time>${esc(this.when(m.at))}</time></div>
          ${snippet ? `<div class="sx-snip">${this.hl(snippet)}</div>` : ''}
          ${files ? `<div class="sx-files">${files}</div>` : ''}</div>`);
      });
      if (!all && d.messages.length < (tot.messages || 0)) {
        const i = add(() => this.search('messages'), { keep: true });
        html += row(i, 'sx-more', `${this.busy ? 'Loading…' : `Load more messages <small>${d.messages.length} of ${fmt(tot.messages)}</small>`}`);
      }
      html += '</div>';
    }
    if (show('files') && d.files.length) {
      html += `<div class="sx-sec">${head('files', 'Files')}`;
      d.files.slice(0, lim('files')).forEach((f, fi) => {
        const i = add(() => this.openFile(f));
        html += row(i, 'sx-file', `${this.fileIcon(f)}
          <div class="sx-main"><div class="sx-line"><b>${this.mark(f.name)}</b></div>
          <div class="sx-sub">${esc(f.user?.name || '')} ${this.whereHTML(f)} · ${esc(this.size(f.size))} · ${esc(this.when(f.at))}</div></div>
          <div class="sx-acts"><button type="button" class="sx-btn" data-act="goto" data-f="${fi}" aria-label="Go to message">${sxIcon('arrow', 13)}<span>Go to message</span></button></div>`);
      });
      if (!all && d.files.length < (tot.files || 0)) {
        const i = add(() => this.search('files'), { keep: true });
        html += row(i, 'sx-more', `Load more files <small>${d.files.length} of ${fmt(tot.files)}</small>`);
      }
      html += '</div>';
    }
    if (!items.length) {
      const g = all ? 'anything' : this.tab;
      html = `<div class="sx-none"><div class="sx-none-ic">${icon('search', 26)}</div><b>No ${esc(g === 'anything' ? 'results' : g)} for “${esc(q)}”</b>
        <span>Check the spelling, drop a filter, or try <code>from:</code>, <code>in:</code> and <code>has:</code>.</span></div>`;
    }
    this.body.innerHTML = html;
    if (this.sel >= items.length) this.sel = Math.max(0, items.length - 1);
    this.paintSel(false);
  },
};
