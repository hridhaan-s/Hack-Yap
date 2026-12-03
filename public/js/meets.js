'use strict';
/* Scheduled meets: plan a call in a channel or DM, RSVP, reminders, add to calendar.
   Uses app.js globals at call time: S, api, $, $$, esc, icon, avatar, toast, sheet, closeScrim, channel,
   openTeam, openChannel, loadDMs, serverNow, timeOf, Call. */

const MEET_MIN = 60 * 1000;
const MEET_ICON = {
  edit: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  pin: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
};
const meetIcon = (n, s = 16) => MEET_ICON[n]
  ? `<svg class="icon" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${MEET_ICON[n]}</svg>`
  : icon(n, s);

const Meets = {
  list: new Map(),   // id -> meet (upcoming, every channel/DM I can see)
  loaded: false,
  deepLink: null,

  // ================================================================ boot + data
  init() {
    // read the deep link now: boot() clears the query string once the team has opened
    const id = Number(new URLSearchParams(location.search).get('meet'));
    if (id) this.deepLink = id;
    this.load().then(() => {
      if (this.deepLink) { const d = this.deepLink; this.deepLink = null; setTimeout(() => this.openDetail(d), 600); }
    });
    setInterval(() => this.tick(), 30 * 1000);
    setInterval(() => this.load(), 5 * 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.load(); });
  },
  async load() {
    const r = await api('/api/meets?scope=upcoming').catch(() => null);
    if (!r) return;
    this.list = new Map(r.meets.map((m) => [m.id, m]));
    this.loaded = true;
    this.refresh();
  },
  tick() {
    const t = this.now();
    for (const [id, m] of this.list) if (this.endsAt(m) < t - 15 * MEET_MIN) this.list.delete(id);
    this.refresh();
  },
  onEvent(m) {
    if (m.deleted) {
      const old = this.list.get(m.deleted);
      this.list.delete(m.deleted);
      const open = this.openSheet();
      if (open && Number(open.dataset.id) === m.deleted) {
        if (old) this.drawDetail(open, { ...old, cancelled: true, live: false });
        else closeScrim();
      }
    } else if (m.meet) {
      if (m.meet.cancelled) this.list.delete(m.meet.id); else this.list.set(m.meet.id, m.meet);
      const open = this.openSheet();
      if (open && Number(open.dataset.id) === m.meet.id) this.drawDetail(open, m.meet);
    }
    this.refresh();
  },
  refresh() {
    this.renderSidebar();
    this.refreshCard();
    const open = this.openSheet();
    if (open) { const m = this.list.get(Number(open.dataset.id)); if (m) this.drawDetail(open, m); }
  },

  // ================================================================ time helpers
  now() { return typeof serverNow === 'function' ? serverNow() : Date.now(); },
  endsAt(m) { return m.startsAt + m.durationMin * MEET_MIN; },
  isLive(m) { const t = this.now(); return !m.cancelled && t >= m.startsAt && t < this.endsAt(m); },
  canJoin(m) { const t = this.now(); return !m.cancelled && t >= m.startsAt - 10 * MEET_MIN && t < this.endsAt(m); },
  upcoming(channelId) {
    const t = this.now();
    return [...this.list.values()]
      .filter((m) => !m.cancelled && this.endsAt(m) > t && (!channelId || m.channelId === channelId))
      .sort((a, b) => a.startsAt - b.startsAt || a.id - b.id);
  },
  /** "in 12 min", "Today 3:30 PM", "Tomorrow 10:00 AM", "Thu 9:00 PM", "Dec 12, 9:00 PM" */
  rel(m) {
    const t = this.now();
    if (this.isLive(m)) return `Live · ends ${timeOf(this.endsAt(m))}`;
    const diff = m.startsAt - t;
    if (diff <= 0) return 'Starting now';
    if (diff < 60 * MEET_MIN) return `in ${Math.max(1, Math.ceil(diff / MEET_MIN))} min`;
    const d = new Date(m.startsAt), today = new Date(t);
    const tomorrow = new Date(t); tomorrow.setDate(today.getDate() + 1);
    if (d.toDateString() === today.toDateString()) return `Today ${timeOf(m.startsAt)}`;
    if (d.toDateString() === tomorrow.toDateString()) return `Tomorrow ${timeOf(m.startsAt)}`;
    if (diff < 6 * 24 * 60 * MEET_MIN) return `${d.toLocaleDateString([], { weekday: 'short' })} ${timeOf(m.startsAt)}`;
    return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${timeOf(m.startsAt)}`;
  },
  range(m) {
    const s = new Date(m.startsAt), e = new Date(this.endsAt(m));
    const day = s.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', ...(s.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
    if (s.toDateString() === e.toDateString()) return `${day} · ${timeOf(m.startsAt)} – ${timeOf(this.endsAt(m))}`;
    return `${day} · ${timeOf(m.startsAt)} – ${e.toLocaleDateString([], { weekday: 'short' })} ${timeOf(this.endsAt(m))}`;
  },
  dur(min) {
    if (min < 60) return `${min} min`;
    const h = Math.floor(min / 60), r = min % 60;
    return r ? `${h} h ${r} min` : `${h} hour${h > 1 ? 's' : ''}`;
  },
  /** Plain text: "#general" or the DM person's name. */
  where(m) {
    if (!m.dm) return `#${m.channelName || 'channel'}`;
    const c = typeof channel === 'function' ? channel(m.channelId) : null;
    return c?.name || 'Direct message';
  },
  whereOf(channelId) {
    const c = channel(channelId);
    if (!c) return 'this conversation';
    return c.dm ? c.name : `#${c.name}`;
  },
  dateTile(m) {
    const d = new Date(m.startsAt);
    return `<span class="mt-date ${this.isLive(m) ? 'live' : ''}"><small>${esc(d.toLocaleDateString([], { month: 'short' }))}</small><b>${d.getDate()}</b></span>`;
  },
  rsvpLabel: { yes: 'Going', maybe: 'Maybe', no: 'Can’t go' },

  // ================================================================ actions
  async join(m) {
    try {
      if (!m.dm && m.teamId && m.teamId !== S.team && S.teams.some((t) => t.id === m.teamId)) await openTeam(m.teamId);
      if (m.dm && !S.dms.some((d) => d.id === m.channelId)) await loadDMs();
      if (!channel(m.channelId)) return toast('You can’t open that conversation');
      closeScrim();
      if (S.channel !== m.channelId) await openChannel(m.channelId);
      Call.join(m.channelId);
    } catch (e) { toast(e.message || 'Couldn’t join'); }
  },
  async rsvp(m, status) {
    try {
      const r = await api(`/api/meets/${m.id}/rsvp`, { method: 'POST', body: { status } });
      this.list.set(r.meet.id, r.meet);
      this.refresh();
    } catch (e) { toast(e.message); }
  },
  async openChannelOf(m) {
    if (!m.dm && m.teamId && m.teamId !== S.team && S.teams.some((t) => t.id === m.teamId)) await openTeam(m.teamId);
    if (m.dm && !S.dms.some((d) => d.id === m.channelId)) await loadDMs();
    closeScrim();
    if (channel(m.channelId)) openChannel(m.channelId);
  },

  // ================================================================ sidebar
  renderSidebar() {
    const el = $('#meetsSlot'); if (!el) return;
    const list = this.upcoming().slice(0, 4);
    if (!list.length) { el.innerHTML = ''; return; }
    el.innerHTML = `<div class="side-sec">Upcoming <button class="icon-btn" id="mtSideAdd" title="Schedule a meet">${icon('plus', 14)}</button></div>
      <div class="mt-side">${list.map((m) => {
        const live = this.isLive(m);
        return `<div class="mt-row ${live ? 'live' : ''}" data-meet="${m.id}" role="button" tabindex="0">
          ${live ? '<span class="mt-pulse"></span>' : `<span class="mt-ico">${icon('calendar', 14)}</span>`}
          <span class="mt-txt"><span class="mt-title">${esc(m.title)}</span>
            <span class="mt-sub">${live ? '<span class="mt-badge">LIVE</span> ' : ''}${esc(this.where(m))}${live ? '' : ` · ${esc(this.rel(m))}`}</span></span>
          ${live ? `<button class="mt-join" data-join="${m.id}">Join</button>` : ''}
        </div>`;
      }).join('')}</div>`;
    $('#mtSideAdd', el).onclick = () => this.openScheduler(S.channel);
    $$('.mt-row', el).forEach((r) => {
      const open = () => this.openDetail(Number(r.dataset.meet));
      r.onclick = (e) => { if (e.target.closest('[data-join]')) return; open(); };
      r.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } };
    });
    $$('[data-join]', el).forEach((b) => b.onclick = (e) => { e.stopPropagation(); const m = this.list.get(Number(b.dataset.join)); if (m) this.join(m); });
  },

  // ================================================================ details-panel card
  cardHTML(c) {
    if (!c) return '';
    const list = this.upcoming(c.id).slice(0, 3);
    const rows = list.map((m) => {
      const live = this.isLive(m);
      const going = m.rsvps.yes.length;
      const mine = m.myRsvp ? `<span class="mt-chip ${m.myRsvp}">${esc(this.rsvpLabel[m.myRsvp])}</span>` : '<span class="mt-chip none">RSVP</span>';
      return `<div class="mt-item" data-meet="${m.id}" role="button" tabindex="0">${this.dateTile(m)}
        <span class="mt-txt"><span class="mt-title">${esc(m.title)}</span>
          <span class="mt-sub">${live ? '<span class="mt-live-t">Live now</span>' : esc(this.rel(m))} · ${going} going</span></span>
        ${live ? `<button class="mt-join" data-join="${m.id}">Join</button>` : mine}</div>`;
    }).join('');
    return `<div class="card mt-card" data-ch="${c.id}"><h4>${icon('calendar', 12)} Meets</h4>
      ${rows || `<div class="empty">Nothing scheduled. Plan a call and everyone ${c.dm ? 'here' : 'in the channel'} gets a reminder.</div>`}
      <button class="btn btn-secondary mt-sched">${icon('plus', 14)} Schedule a meet</button></div>`;
  },
  wireCard(c) {
    const el = $('#inspector .mt-card'); if (!el || !c) return;
    $('.mt-sched', el).onclick = () => this.openScheduler(c.id);
    $$('.mt-item', el).forEach((r) => {
      const open = () => this.openDetail(Number(r.dataset.meet));
      r.onclick = (e) => { if (e.target.closest('[data-join]')) return; open(); };
      r.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } };
    });
    $$('[data-join]', el).forEach((b) => b.onclick = (e) => { e.stopPropagation(); const m = this.list.get(Number(b.dataset.join)); if (m) this.join(m); });
  },
  refreshCard() {
    const el = $('#inspector .mt-card'); if (!el) return;
    const c = channel(Number(el.dataset.ch)); if (!c) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = this.cardHTML(c);
    if (tmp.firstElementChild) { el.replaceWith(tmp.firstElementChild); this.wireCard(c); }
  },

  // ================================================================ scheduler
  openScheduler(channelId, existing) {
    channelId = Number(existing?.channelId || channelId || S.channel);
    if (!channelId || (!existing && !channel(channelId))) return toast('Open a channel or DM first');
    const where = existing ? this.where(existing) : this.whereOf(channelId);
    const nextHalf = () => { const d = new Date(this.now()); d.setSeconds(0, 0); d.setMinutes(d.getMinutes() < 30 ? 30 : 60); return d; };
    const start = existing ? new Date(existing.startsAt) : nextHalf();
    const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const PRESETS = [15, 30, 45, 60, 90];
    let duration = existing ? existing.durationMin : 30;
    let custom = !PRESETS.includes(duration);
    const tonight = new Date(this.now()); tonight.setHours(21, 0, 0, 0);
    const tonightOk = tonight.getTime() - this.now() > 2 * MEET_MIN;

    sheet(`<div class="mt-sched-sheet">
      <h3>${existing ? 'Edit meet' : 'Schedule a meet'}</h3>
      <p class="sub">${icon(channel(channelId)?.dm || existing?.dm ? 'user' : 'hash', 14)} <b>${esc(where)}</b> · everyone here gets a reminder 10 min before</p>
      <form id="mtF" autocomplete="off">
        <div class="field"><label for="mtTitle">Title</label><input class="input" id="mtTitle" maxlength="80" placeholder="Standup, design review, game night…" value="${esc(existing?.title || '')}"></div>
        <div class="field"><label>When</label>
          <div class="mt-quick">
            <button type="button" class="mt-pill" data-q="15">In 15 min</button>
            <button type="button" class="mt-pill" data-q="tonight" ${tonightOk ? '' : 'disabled'}>Tonight 9 PM</button>
            <button type="button" class="mt-pill" data-q="tomorrow">Tomorrow 10 AM</button>
          </div>
          <div class="mt-dt"><input class="input" type="date" id="mtDate" value="${ymd(start)}" min="${ymd(new Date(this.now()))}" aria-label="Date">
            <input class="input" type="time" id="mtTime" value="${hm(start)}" step="300" aria-label="Time"></div>
          <div class="mt-hint" id="mtHint"></div>
        </div>
        <div class="field"><label>Duration</label>
          <div class="mt-quick" id="mtDur">${PRESETS.map((d) => `<button type="button" class="mt-pill" data-d="${d}">${d < 60 ? d + ' min' : d === 60 ? '1 h' : '1.5 h'}</button>`).join('')}
            <button type="button" class="mt-pill" data-d="custom">Custom</button></div>
          <div class="mt-custom" id="mtCustomWrap" hidden><input class="input" type="number" id="mtCustom" min="5" max="480" step="5" value="${duration}"> <span>minutes</span></div>
        </div>
        <div class="field"><label for="mtDesc">Description <span class="mt-opt">(optional)</span></label>
          <textarea class="input mt-desc" id="mtDesc" maxlength="1000" rows="3" placeholder="Agenda, links, what to bring">${esc(existing?.description || '')}</textarea></div>
        <div class="err" id="mtErr"></div>
        <div class="row"><button type="button" class="btn btn-secondary" data-close>Cancel</button><button class="btn btn-primary" id="mtGo">${existing ? 'Save' : 'Schedule'}</button></div>
      </form></div>`, (el) => {
      const dateI = $('#mtDate', el), timeI = $('#mtTime', el), hint = $('#mtHint', el);
      const when = () => { const t = new Date(`${dateI.value}T${timeI.value || '00:00'}`).getTime(); return Number.isFinite(t) ? t : NaN; };
      const paintDur = () => {
        $$('[data-d]', el).forEach((b) => b.classList.toggle('on', custom ? b.dataset.d === 'custom' : Number(b.dataset.d) === duration));
        $('#mtCustomWrap', el).hidden = !custom;
      };
      const paintHint = () => {
        const t = when();
        if (!Number.isFinite(t)) { hint.textContent = ''; return; }
        const fake = { startsAt: t, durationMin: custom ? Number($('#mtCustom', el).value) || duration : duration };
        hint.textContent = t < this.now() - 5 * MEET_MIN ? 'That’s in the past' : `${this.range(fake)} · ${this.rel(fake)}`;
        hint.classList.toggle('bad', t < this.now() - 5 * MEET_MIN);
        $$('[data-q]', el).forEach((b) => b.classList.remove('on'));
      };
      const setWhen = (d) => { dateI.value = ymd(d); timeI.value = hm(d); paintHint(); };
      $$('[data-q]', el).forEach((b) => b.onclick = () => {
        const d = new Date(this.now());
        if (b.dataset.q === '15') { d.setSeconds(0, 0); d.setMinutes(d.getMinutes() + 15); }
        else if (b.dataset.q === 'tonight') d.setHours(21, 0, 0, 0);
        else { d.setDate(d.getDate() + 1); d.setHours(10, 0, 0, 0); }
        setWhen(d); b.classList.add('on');
      });
      $$('[data-d]', el).forEach((b) => b.onclick = () => {
        if (b.dataset.d === 'custom') { custom = true; paintDur(); $('#mtCustom', el).focus(); }
        else { custom = false; duration = Number(b.dataset.d); paintDur(); }
        paintHint();
      });
      dateI.oninput = timeI.oninput = $('#mtCustom', el).oninput = paintHint;
      paintDur(); paintHint();
      $('#mtTitle', el).focus();
      $('#mtF', el).onsubmit = async (e) => {
        e.preventDefault();
        const err = $('#mtErr', el), go = $('#mtGo', el);
        const title = $('#mtTitle', el).value.trim(), startsAt = when();
        const durationMin = custom ? Math.round(Number($('#mtCustom', el).value)) : duration;
        if (!title) { err.textContent = 'Give the meet a title.'; $('#mtTitle', el).focus(); return; }
        if (!Number.isFinite(startsAt)) { err.textContent = 'Pick a date and time.'; return; }
        if (startsAt < this.now() - 5 * MEET_MIN) { err.textContent = 'That time is in the past.'; return; }
        if (!(durationMin >= 5 && durationMin <= 480)) { err.textContent = 'Duration must be 5 to 480 minutes.'; return; }
        const body = { title, description: $('#mtDesc', el).value.trim(), startsAt, durationMin, tz: Intl.DateTimeFormat().resolvedOptions().timeZone };
        go.disabled = true; err.textContent = '';
        try {
          const r = existing
            ? await api(`/api/meets/${existing.id}`, { method: 'PATCH', body })
            : await api('/api/meets', { method: 'POST', body: { ...body, channelId } });
          this.list.set(r.meet.id, r.meet);
          closeScrim();
          this.refresh();
          toast(existing ? 'Meet updated' : `Scheduled · ${this.rel(r.meet)}`);
        } catch (x) { err.textContent = x.message; go.disabled = false; }
      };
    });
  },

  // ================================================================ detail sheet
  openSheet() { return $('#scrim.show .mt-detail'); },
  async openDetail(id) {
    let m = this.list.get(id);
    if (!m) {
      const r = await api(`/api/meets/${id}`).catch((e) => { toast(e.message); return null; });
      if (!r) return;
      m = r.meet;
    }
    sheet(`<div class="mt-detail" data-id="${m.id}"></div>`, (el) => this.drawDetail($('.mt-detail', el), m));
  },
  drawDetail(el, m) {
    const live = this.isLive(m), mine = m.creator.id === S.me.id, ended = this.endsAt(m) < this.now();
    const group = (key, label) => m.rsvps[key].length
      ? `<div class="mt-group"><div class="mt-glabel">${label} · ${m.rsvps[key].length}</div><div class="mt-people">${m.rsvps[key].map((u) =>
        `<span class="mt-person" title="@${esc(u.handle)}">${avatar(u)}<span>${esc(u.id === S.me.id ? 'You' : u.name.split(' ')[0])}</span></span>`).join('')}</div></div>` : '';
    const confirming = el.dataset.confirm === '1';
    el.innerHTML = `
      <div class="mt-dhead">${this.dateTile(m)}<div class="mt-dtitle">
        <h3>${esc(m.title)}</h3>
        <div class="mt-status">${m.cancelled ? '<span class="mt-badge red">Cancelled</span>' : live ? '<span class="mt-badge">LIVE</span>' : ended ? '<span class="mt-badge dim">Ended</span>' : `<span class="mt-when">${esc(this.rel(m))}</span>`}</div>
      </div><button class="icon-btn" data-close title="Close">${icon('x', 16)}</button></div>
      <div class="mt-facts">
        <div>${meetIcon('clock', 15)}<span>${esc(this.range(m))}<small>${esc(this.dur(m.durationMin))}</small></span></div>
        <div>${icon(m.dm ? 'user' : 'hash', 15)}<span><a href="#" class="mt-where">${esc(this.where(m))}</a></span></div>
        <div>${avatar(m.creator)}<span>Scheduled by ${esc(mine ? 'you' : m.creator.name)}</span></div>
      </div>
      ${m.description ? `<div class="mt-descv">${esc(m.description)}</div>` : ''}
      ${m.cancelled || ended ? '' : `<div class="seg mt-rsvp" role="group" aria-label="RSVP">
        ${['yes', 'maybe', 'no'].map((s) => `<button class="${m.myRsvp === s ? 'on' : ''}" data-rsvp="${s}">${s === 'yes' ? icon('check', 14) + ' ' : ''}${this.rsvpLabel[s]}</button>`).join('')}</div>`}
      <div class="mt-attend">${group('yes', 'Going') + group('maybe', 'Maybe') + group('no', 'Can’t go') || '<div class="empty">No replies yet.</div>'}</div>
      <div class="mt-actions">
        ${m.cancelled ? '' : `<button class="btn mt-joinbtn" id="mtJoin" ${this.canJoin(m) ? '' : 'disabled'} title="${this.canJoin(m) ? '' : 'Opens 10 minutes before the start'}">${icon('phone', 15)} ${live ? 'Join call' : this.canJoin(m) ? 'Join call' : 'Join opens 10 min before'}</button>`}
        <a class="btn btn-secondary" href="/api/meets/${m.id}/ics" download>${icon('download', 15)} Add to calendar</a>
      </div>
      ${mine && !m.cancelled && !ended ? (confirming
        ? `<div class="mt-confirm"><span>Cancel this meet? Everyone going gets notified.</span><button class="btn btn-secondary" id="mtKeep">Keep it</button><button class="btn mt-danger" id="mtYes">Cancel meet</button></div>`
        : `<div class="mt-owner"><button class="btn btn-secondary" id="mtEdit">${meetIcon('edit', 14)} Edit</button><button class="btn btn-secondary mt-danger-t" id="mtCancel">${icon('trash', 14)} Cancel meet</button></div>`) : ''}`;

    $$('[data-close]', el).forEach((b) => b.onclick = closeScrim);
    $('.mt-where', el).onclick = (e) => { e.preventDefault(); this.openChannelOf(m); };
    $$('[data-rsvp]', el).forEach((b) => b.onclick = () => { if (m.myRsvp !== b.dataset.rsvp) this.rsvp(m, b.dataset.rsvp); });
    $('#mtJoin', el) && ($('#mtJoin', el).onclick = () => this.join(m));
    $('#mtEdit', el) && ($('#mtEdit', el).onclick = () => this.openScheduler(m.channelId, m));
    $('#mtCancel', el) && ($('#mtCancel', el).onclick = () => { el.dataset.confirm = '1'; this.drawDetail(el, m); });
    $('#mtKeep', el) && ($('#mtKeep', el).onclick = () => { el.dataset.confirm = ''; this.drawDetail(el, m); });
    $('#mtYes', el) && ($('#mtYes', el).onclick = async () => {
      try {
        await api(`/api/meets/${m.id}`, { method: 'DELETE' });
        this.list.delete(m.id);
        closeScrim(); this.refresh(); toast('Meet cancelled');
      } catch (x) { toast(x.message); }
    });
  },
};
