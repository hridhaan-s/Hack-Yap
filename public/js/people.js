'use strict';
/* People: Slack-style rich profiles. A slide-over panel on the right (full-screen sheet on phones),
   inline status editor and a full "Edit profile" modal. Name/status/avatar/GitHub go through /api/me;
   everything else through /api/people/me. */

Object.assign(ICONS, {
  mail: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m4 7 8 6 8-6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  speaker: '<path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/>',
});

const People = (() => {
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const STATUS_ICONS = ['wrench', 'headphones', 'bug', 'book', 'food', 'moon', 'sun', 'thermo', 'train', 'plane', 'laptop', 'flame', 'coffee', 'rocket', 'party', 'gamepad'];
  /** About-me fields in display order: [key, label, kind]. kind: url | text | channels */
  const ABOUT = [
    ['website', 'Website', 'url'], ['scrapbook', 'Scrapbook', 'url'], ['github', 'GitHub', 'github'], ['school', 'School', 'text'],
    ['birthday', 'Birthday', 'birthday'], ['fav_channels', 'Favorite channels', 'channels'], ['fav_food', 'Favorite food', 'text'],
    ['fav_artists', 'Favorite bands / artists', 'text'], ['location', 'Location', 'location'], ['fav_activities', 'Favorite activities', 'text'],
    ['fav_tools', 'Favorite languages / tools', 'text'],
  ];
  let el = null, cur = null, tick = null, tzChecked = false, reqSeq = 0;

  // ---------------------------------------------------------------- helpers
  const leadEmoji = (s) => String(s || '').match(/^\s*((?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:️|‍|\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator})*)\s*/u);
  function splitStatus(d) {
    const raw = d.user.status || '';
    const m = leadEmoji(raw);
    const title = m ? raw.slice(m[0].length) : raw; // legacy statuses may start with an emoji: drop it
    const key = d.profile.status_emoji;
    return { emoji: title && ICONS[key] ? key : '', title };
  }
  function ago(ms) {
    const diff = Date.now() - ms, day = 864e5;
    const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
    const d = Math.round(diff / day);
    if (Math.abs(d) < 31) return rtf.format(-d, 'day');
    const mo = Math.round(diff / (30.44 * day));
    if (Math.abs(mo) < 12) return rtf.format(-mo, 'month');
    return rtf.format(-Math.round(diff / (365.25 * day)), 'year');
  }
  const longDate = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  function birthdayText(b) {
    const m = String(b || '').match(/^(?:(\d{4})-)?(\d{2})-(\d{2})$/); if (!m) return '';
    const mo = Number(m[2]), dd = Number(m[3]);
    const t = new Date(); t.setHours(0, 0, 0, 0);
    const thisYear = new Date(t.getFullYear(), mo - 1, dd);
    const days = Math.round((thisYear - t) / 864e5);
    let rel = days === 0 ? 'today' : days < 0 && days > -31 ? new Intl.RelativeTimeFormat('en', { numeric: 'auto' }).format(days, 'day')
      : days > 0 && days < 31 ? new Intl.RelativeTimeFormat('en', { numeric: 'auto' }).format(days, 'day') : '';
    return `${MONTHS[mo - 1]} ${dd}${m[1] ? `, ${m[1]}` : ''}${rel ? ` <span class="pp-dim">(${rel})</span>` : ''}`;
  }
  function localTime(tz) {
    if (!tz) return '';
    try {
      const time = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date());
      const off = (z) => { const p = new Intl.DateTimeFormat('en-US', { timeZone: z, timeZoneName: 'longOffset' }).formatToParts(new Date()).find((x) => x.type === 'timeZoneName')?.value || 'GMT';
        const mm = p.match(/([+-])(\d{2}):?(\d{2})?/); return mm ? (mm[1] === '-' ? -1 : 1) * (Number(mm[2]) * 60 + Number(mm[3] || 0)) : 0; };
      const mine = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const d = (off(tz) - off(mine)) / 60;
      const rel = !d ? '' : ` · ${Math.abs(d)}h ${d > 0 ? 'ahead' : 'behind'}`;
      return `${time} local time${rel}`;
    } catch { return ''; }
  }
  const safeUrl = (u) => (/^https?:\/\//i.test(u) ? u : '');
  const prettyUrl = (u) => String(u).replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');
  function channelsHTML(s) {
    return esc(s).replace(/#([a-z0-9_-]{1,40})/gi, (all, name) => {
      const c = (S.channels || []).find((x) => x.name === name.toLowerCase() && !x.dm);
      return c ? `<a href="#" class="pp-ch" data-ch="${c.id}">#${esc(c.name)}</a>` : all;
    });
  }
  const isMe = () => cur && S.me && cur.id === S.me.id;

  // ---------------------------------------------------------------- panel
  function ensure() {
    if (el) return el;
    el = document.createElement('aside');
    el.className = 'pp'; el.setAttribute('aria-label', 'Profile');
    el.innerHTML = `<header class="pp-top"><h2>Profile</h2><button class="pp-x" data-a="close" aria-label="Close profile">${icon('x', 18)}</button></header><div class="pp-body"></div>`;
    document.body.appendChild(el);
    el.addEventListener('click', onClick);
    return el;
  }
  function close() {
    if (!el) return;
    el.classList.remove('show');
    clearInterval(tick); tick = null; cur = null;
  }
  async function open(userId, { edit = false, focus = '' } = {}) {
    userId = Number(userId); if (!userId) return;
    ensure();
    const seq = ++reqSeq;
    if (!cur || cur.id !== userId) {
      const u = user(userId);
      $('.pp-body', el).innerHTML = `<div class="pp-loading">${bigPhoto(u)}<div class="pp-skel"></div><div class="pp-skel short"></div></div>`;
    }
    requestAnimationFrame(() => el.classList.add('show'));
    let d;
    try { d = await api(`/api/people/${userId}`); }
    catch (x) { if (seq === reqSeq) { $('.pp-body', el).innerHTML = `<div class="pp-empty">${esc(x.message)}</div>`; } return; }
    if (seq !== reqSeq) return;
    cur = { id: userId, d };
    if (d.self && !tzChecked) {
      tzChecked = true;
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (!d.profile.timezone && tz) api('/api/people/me', { method: 'PATCH', body: { timezone: tz } }).then((r) => { if (cur?.id === userId) { cur.d = r; render(); } }).catch(() => {});
    }
    render();
    clearInterval(tick);
    tick = setInterval(() => { const t = $('.pp-time', el); if (t && cur) t.textContent = localTime(cur.d.profile.timezone); }, 30000);
    if (edit && d.self) editProfile(focus);
  }

  function bigPhoto(u, editable) {
    const src = avatarSrc(u), own = !isCharacter(src);
    return `<div class="pp-photo" style="--c:${esc(u.color || '#8e8e93')}"><img src="${esc(src)}" alt="">
      ${editable ? `<button class="pp-photo-btn" data-a="photo">${icon('camera', 15)} ${own ? 'Change photo' : 'Upload photo'}</button>` : ''}</div>`;
  }
  const add = (label, a, f = '') => `<button class="pp-add" data-a="${a}"${f ? ` data-f="${f}"` : ''}>${icon('plus', 14)} ${esc(label)}</button>`;
  const secHead = (title, a, f = '') => `<div class="pp-sec-h"><h3>${title}</h3>${isMe() ? `<button class="pp-link" data-a="${a}"${f ? ` data-f="${f}"` : ''}>Edit</button>` : ''}</div>`;

  function personRow(u, role) {
    const live = S.members.get(u.id) || u;
    return `<button class="pp-person" data-a="person" data-uid="${u.id}">
      <span class="pp-pav">${avatar(live)}${live.online ? '<span class="presence on"></span>' : ''}</span>
      <span class="pp-ptxt"><b>${esc(live.name)}</b><small>${esc(live.status || '@' + live.handle)}</small></span>
      ${role ? `<em>${esc(role)}</em>` : ''}</button>`;
  }

  function render() {
    if (!cur || !el) return;
    const d = cur.d, me = d.self, u = { ...d.user, ...(S.members.get(d.user.id) || {}), ...d.user };
    const live = S.members.get(u.id), online = me || !!live?.online;
    const p = d.profile, st = splitStatus(d);
    const lt = localTime(p.timezone);
    const sub = [p.pronouns && `<span>${esc(p.pronouns)}</span>`, p.pronunciation && `<span class="pp-say" title="Name pronunciation">${icon('speaker', 13)} ${esc(p.pronunciation)}</span>`].filter(Boolean).join('<i>·</i>');
    const badges = typeof Spaces !== 'undefined' && Spaces.badgesHTML ? Spaces.badgesHTML(u.id, null, { max: 6 }) : '';

    // contact rows
    const contact = [];
    if (u.email) contact.push(`<div class="pp-row">${icon('mail', 17)}<span><a href="mailto:${esc(u.email)}">${esc(u.email)}</a>${me && !p.showEmail ? '<small>Only you can see this</small>' : ''}</span>
      <button class="pp-mini" data-a="copy" data-v="${esc(u.email)}" title="Copy email">${icon('copy', 14)}</button></div>`);
    if (p.phone) contact.push(`<div class="pp-row">${icon('phone', 17)}<span>${/^[+\d][\d\s().-]{5,}$/.test(p.phone) ? `<a href="tel:${esc(p.phone.replace(/[^\d+]/g, ''))}">${esc(p.phone)}</a>` : esc(p.phone)}</span>
      <button class="pp-mini" data-a="copy" data-v="${esc(p.phone)}" title="Copy">${icon('copy', 14)}</button></div>`);
    else if (me) contact.push(`<div class="pp-row add">${add('Add phone or other contact', 'edit', 'phone')}</div>`);

    // about rows
    const about = ABOUT.map(([k, label, kind]) => {
      const v = k === 'website' || k === 'location' || k === 'github' ? u[k] : p[k];
      if (!v) return me ? `<div class="pp-f">${add('Add ' + label.toLowerCase(), 'edit', k)}</div>` : '';
      let html;
      if (kind === 'url') html = safeUrl(v) ? `<a href="${esc(v)}" target="_blank" rel="noopener noreferrer">${esc(prettyUrl(v))}</a>` : esc(v);
      else if (kind === 'github') html = `<a href="https://github.com/${esc(v)}" target="_blank" rel="noopener noreferrer" class="pp-mono">${icon('github', 13)} ${esc(v)}</a>`;
      else if (kind === 'birthday') html = birthdayText(v);
      else if (kind === 'channels') html = channelsHTML(v);
      else if (kind === 'location') html = `${esc(v)}${lt ? `<div class="pp-dim pp-time">${esc(lt)}</div>` : ''}`;
      else html = esc(v).replace(/\n/g, '<br>');
      return `<div class="pp-f"><label>${esc(label)}</label><div>${html}</div></div>`;
    });
    const started = d.user.startedAt ? `<div class="pp-f"><label>Start date</label><div>${longDate(d.user.startedAt)} <span class="pp-dim">(${ago(d.user.startedAt)})</span></div></div>` : '';

    const peopleRows = [d.manager ? personRow(d.manager, 'Manager') : (me ? `<div class="pp-f">${add('Add manager', 'edit', 'manager')}</div>` : ''),
      ...d.reports.map((r) => personRow(r, 'Reports to ' + (me ? 'you' : u.name.split(' ')[0])))].join('');

    $('.pp-body', el).innerHTML = `
      ${bigPhoto(u, me)}
      <div class="pp-name">
        <h1>${esc(u.name)}</h1>${me ? `<button class="pp-link" data-a="edit">Edit</button>` : ''}
      </div>
      ${sub ? `<div class="pp-sub">${sub}</div>` : ''}
      ${me && (!p.pronunciation || !p.pronouns) ? `<div class="pp-adds">${!p.pronunciation ? add('Add name pronunciation', 'edit', 'pronunciation') : ''}${!p.pronouns ? add('Add pronouns', 'edit', 'pronouns') : ''}</div>` : ''}
      ${u.bio ? `<p class="pp-bio">${esc(u.bio)}</p>` : ''}
      <div class="pp-meta">
        <span class="pp-handle">@${esc(u.handle)}</span>
        <span class="pp-presence ${online ? 'on' : ''}"><i></i>${online ? 'Active' : 'Away'}</span>
        ${lt ? `<span class="pp-dim">${icon('clock', 13)} <span class="pp-time">${esc(lt)}</span></span>` : ''}
      </div>
      ${badges ? `<div class="pp-badges">${badges}</div>` : ''}
      <div class="pp-acts">
        ${me ? `<button class="btn btn-secondary" data-a="edit">${icon('edit', 15)} Edit profile</button>
               <button class="btn btn-secondary" data-a="status">${icon('smile', 15)} ${st.title || p.status_message ? 'Update status' : 'Set status'}</button>`
             : `<button class="btn btn-secondary" data-a="dm">${icon('chat', 15)} Message</button>
               <button class="btn btn-secondary" data-a="ping">${icon('wave', 15)} Ping</button>
               <button class="btn btn-secondary" data-a="call">${icon('phone', 15)} Call</button>`}
        <button class="btn btn-secondary pp-more" data-a="more" aria-label="More">${icon('dots', 16)}</button>
      </div>
      ${st.title || p.status_message ? `<div class="pp-status">
          <span class="pp-st-emoji">${icon(st.emoji || 'chat', 18)}</span>
          <div class="pp-st-txt">${st.title ? `<b>${esc(st.title)}</b>` : ''}${p.status_message ? `<p>${esc(p.status_message)}</p>` : ''}</div>
          ${me ? `<button class="pp-mini" data-a="status" title="Edit status">${icon('edit', 14)}</button>` : ''}
        </div>` : me ? `<div class="pp-status empty">${add('Set a status', 'status')}</div>` : ''}
      ${contact.length ? `<section class="pp-sec pp-contact">${contact.join('')}</section>` : ''}
      ${peopleRows ? `<section class="pp-sec">${secHead('People', 'edit', 'manager')}${peopleRows}</section>` : ''}
      <section class="pp-sec">${secHead('About me', 'edit', 'about')}<div class="pp-fields">${started}${about.join('')}</div></section>
      ${d.sharedTeams.length ? `<p class="pp-foot">${icon('people', 13)} In ${d.sharedTeams.map((t) => `<b>${esc(t.name)}</b>`).join(', ')} with you</p>` : ''}`;
  }

  async function onClick(e) {
    const b = e.target.closest('[data-a]'); if (!b || !cur) { if (b?.dataset.a === 'close') close(); return; }
    const a = b.dataset.a, d = cur.d, uid = d.user.id;
    if (a === 'close') return close();
    if (a === 'edit') return editProfile(b.dataset.f || '');
    if (a === 'status') return editStatus();
    if (a === 'photo') return pickPhoto();
    if (a === 'dm') { if (isPhone()) close(); return openDM(uid); }
    if (a === 'ping') return Social.ping(uid);
    if (a === 'call') {
      if (isPhone()) close();
      await openDM(uid);
      if (S.channel) Call.join(S.channel);
      return;
    }
    if (a === 'person') return open(Number(b.dataset.uid));
    if (a === 'copy') { navigator.clipboard?.writeText(b.dataset.v).then(() => toast('Copied')).catch(() => toast('Couldn’t copy')); return; }
    if (a === 'more') return moreMenu(b);
  }
  const isPhone = () => window.matchMedia('(max-width: 760px)').matches;
  // channel links inside "Favorite channels"
  document.addEventListener('click', (e) => {
    const c = e.target.closest?.('.pp [data-ch]'); if (!c) return;
    e.preventDefault();
    if (isPhone()) close();
    if (typeof openChannel === 'function') openChannel(Number(c.dataset.ch));
  });

  function moreMenu(anchor) {
    const u = cur.d.user, link = `${location.origin}/${u.handle}`;
    const m = popMenu(anchor, `
      <div class="mi" data-m="copy">${icon('link', 16)} Copy link to /${esc(u.handle)}</div>
      <div class="mi" data-m="page">${icon('globe', 16)} View public page</div>
      ${cur.d.self ? '' : `<div class="mi" data-m="mention">${icon('at', 16)} Mention in message</div>`}`, 'below');
    m.onclick = (e) => {
      const a = e.target.closest('[data-m]')?.dataset.m; if (!a) return;
      m.remove();
      if (a === 'copy') navigator.clipboard?.writeText(link).then(() => toast('Link copied')).catch(() => toast(link));
      if (a === 'page') window.open('/' + u.handle, '_blank', 'noopener');
      if (a === 'mention') { const i = $('#input'); if (i) { i.value += `@${u.handle} `; i.focus(); } if (isPhone()) close(); }
    };
  }

  // ---------------------------------------------------------------- photo
  function pickPhoto() {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/png,image/jpeg,image/webp,image/gif';
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      const btn = $('.pp-photo-btn', el); if (btn) { btn.disabled = true; btn.textContent = 'Uploading…'; }
      try {
        const blob = await squareAvatar(f);
        const up = await uploadBlob(blob, 'avatar.webp');
        const r = await api('/api/me', { method: 'PATCH', body: { avatarUpload: up.id } });
        applyMe(r.user);
        await refresh();
        toast('Profile picture updated');
      } catch (x) { toast(x.message || 'Upload failed'); if (btn) { btn.disabled = false; btn.textContent = 'Upload photo'; } }
    };
    inp.click();
  }
  async function refresh() {
    if (!cur) return;
    try { cur.d = await api(`/api/people/${cur.id}`); render(); } catch {}
  }

  // ---------------------------------------------------------------- status editor
  function editStatus() {
    const d = cur.d, st = splitStatus(d);
    let emoji = st.emoji || '';
    sheet(`<h3>Set a status</h3><p class="sub">Short title everywhere, longer message on your profile.</p>
      <form id="pf" class="pe-status">
        <div class="pe-st-row"><button type="button" class="pe-emoji" id="pe-em" title="Pick an icon">${icon(emoji || 'smile', 18)}</button>
          <input class="input" id="pe-title" maxlength="56" placeholder="What’s your status?" value="${esc(st.title)}"></div>
        <div class="pe-emojis">${STATUS_ICONS.map((x) => `<button type="button" data-e="${x}" title="${x}">${icon(x, 17)}</button>`).join('')}<button type="button" data-e="" title="No icon">${icon('x', 15)}</button></div>
        <div class="field"><label>Status message</label><textarea class="input" id="pe-msg" rows="4" maxlength="500" placeholder="Anything longer: what you’re heads-down on, when you’re back, how to reach you…">${esc(d.profile.status_message)}</textarea>
          <small class="pe-count"><span id="pe-n">${d.profile.status_message.length}</span>/500</small></div>
        <div class="err" id="pe-err"></div>
        <div class="row"><button type="button" class="btn btn-secondary" id="pe-clear">Clear status</button><span style="flex:1"></span>
          <button type="button" class="btn btn-secondary" data-close>Cancel</button><button class="btn btn-primary">Save</button></div>
      </form>`, (s) => {
      const em = $('#pe-em', s);
      $$('[data-e]', s).forEach((x) => x.onclick = () => { emoji = x.dataset.e; em.innerHTML = icon(emoji || 'smile', 18); em.classList.toggle('unset', !emoji); });
      em.classList.toggle('unset', !emoji);
      em.onclick = () => $('#pe-title', s).focus();
      $('#pe-msg', s).oninput = (e) => { $('#pe-n', s).textContent = e.target.value.length; };
      const save = async (title, msg, emo) => {
        try {
          const full = title.slice(0, 60);
          const [r] = await Promise.all([api('/api/me', { method: 'PATCH', body: { status: full } }),
            api('/api/people/me', { method: 'PATCH', body: { status_emoji: title ? emo : '', status_message: msg } })]);
          applyMe(r.user); closeScrim(); await refresh();
          toast(title || msg ? 'Status updated' : 'Status cleared');
        } catch (x) { $('#pe-err', s).textContent = x.message; }
      };
      $('#pe-clear', s).onclick = () => save('', '', '');
      $('#pf', s).onsubmit = (e) => { e.preventDefault(); save($('#pe-title', s).value.trim(), $('#pe-msg', s).value.trim(), emoji); };
    });
  }

  // ---------------------------------------------------------------- full editor
  function editProfile(focus = '') {
    if (!cur?.d.self) return;
    const d = cur.d, u = d.user, p = d.profile;
    const [by, bm, bd] = (() => { const m = String(p.birthday).match(/^(?:(\d{4})-)?(\d{2})-(\d{2})$/); return m ? [m[1] || '', Number(m[2]), Number(m[3])] : ['', 0, 0]; })();
    const mates = [...S.members.values()].filter((x) => x.id !== S.me.id).sort((a, b) => a.name.localeCompare(b.name));
    if (d.manager && !mates.some((x) => x.id === d.manager.id)) mates.unshift(d.manager);
    let zones = []; try { zones = Intl.supportedValuesOf('timeZone'); } catch {}
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (p.timezone && !zones.includes(p.timezone)) zones.unshift(p.timezone);
    const f = (key, label, val, { ph = '', max = 80, type = 'text', hint = '' } = {}) =>
      `<div class="field" data-k="${key}"><label for="pe-${key}">${label}</label><input class="input" id="pe-${key}" name="${key}" type="${type}" maxlength="${max}" value="${esc(val)}" placeholder="${esc(ph)}" autocomplete="off">${hint ? `<small class="pe-hint">${hint}</small>` : ''}</div>`;

    sheet(`<div class="pe-head"><h3>Edit your profile</h3><button type="button" class="pp-x" data-close aria-label="Close">${icon('x', 18)}</button></div>
      <form id="pf" class="pe-form" novalidate>
        <div class="pe-scroll">
        <div class="pe-top">
          <div class="pe-left">
            ${f('name', 'Full name', u.name, { max: 40 })}
            ${f('bio', 'What I do', u.bio, { max: 200, ph: 'building a rust CTF toolkit, hacking on robots…' })}
            <div class="pe-2">${f('pronouns', 'Pronouns', p.pronouns, { max: 30, ph: 'she/her, they/them…' })}
            ${f('pronunciation', 'Name pronunciation', p.pronunciation, { max: 60, ph: 'e.g. AY-duh LUV-lace' })}</div>
          </div>
          <div class="pe-photo">${bigPhoto(u)}<button type="button" class="btn btn-secondary btn-sm" id="pe-up">${icon('camera', 14)} Upload</button>
            ${!isCharacter(avatarSrc(u)) ? `<button type="button" class="pp-link pe-rm" id="pe-rm">Remove photo</button>` : ''}</div>
          <div class="field"><label>Or be a character</label>${characterGrid(avatarSrc(u))}</div>
        </div>

        <h4 class="pe-sec">Contact</h4>
        <label class="pe-toggle"><input type="checkbox" id="pe-showEmail" ${p.showEmail ? 'checked' : ''}><span class="pe-sw"></span>
          <span>Show my email on my profile<small>${esc(u.email || '')}</small></span></label>
        ${f('phone', 'Phone or other contact', p.phone, { max: 40, ph: '+1 555 0100, or signal: @you' })}

        <h4 class="pe-sec">People</h4>
        <div class="field" data-k="manager"><label for="pe-manager">Manager</label>
          <select class="input" id="pe-manager"><option value="">No manager</option>${mates.map((x) => `<option value="${x.id}" ${d.manager?.id === x.id ? 'selected' : ''}>${esc(x.name)} (@${esc(x.handle)})</option>`).join('')}</select>
          <small class="pe-hint">Anyone who shares a workspace with you.</small></div>

        <h4 class="pe-sec" data-k="about">About me</h4>
        <div class="pe-2">${f('website', 'Website', u.website, { type: 'url', max: 200, ph: 'https://…' })}
        ${f('scrapbook', 'Scrapbook', p.scrapbook, { type: 'url', max: 200, ph: 'https://scrapbook.hackclub.com/you' })}</div>
        <div class="pe-2"><div class="field" data-k="github"><label for="pe-github">GitHub</label><div class="pe-gh"><span>github.com/</span><input class="input" id="pe-github" value="${esc(u.github)}" placeholder="username" spellcheck="false" autocomplete="off"></div></div>
        ${f('school', 'School', p.school, { max: 80 })}</div>
        <div class="field" data-k="birthday"><label for="pe-bm">Birthday</label><div class="pe-bday">
          <select class="input" id="pe-bm"><option value="">Month</option>${MONTHS.map((m, i) => `<option value="${i + 1}" ${bm === i + 1 ? 'selected' : ''}>${m}</option>`).join('')}</select>
          <input class="input" id="pe-bd" type="number" min="1" max="31" placeholder="Day" value="${bd || ''}">
          <input class="input" id="pe-by" type="number" min="1900" max="${new Date().getFullYear()}" placeholder="Year (optional)" value="${by}"></div>
          <small class="pe-hint">Only the month and day are shown. The year stays private.</small></div>
        ${f('fav_channels', 'Favorite channels', p.fav_channels, { max: 160, ph: '#general, #ctf-night' })}
        <div class="pe-2">${f('fav_food', 'Favorite food', p.fav_food, { max: 100 })}
        ${f('fav_artists', 'Favorite bands / artists', p.fav_artists, { max: 160 })}</div>
        <div class="pe-2">${f('location', 'Location', u.location, { max: 40, ph: 'Delhi, India' })}
        <div class="field" data-k="timezone"><label for="pe-tz">Time zone</label><select class="input" id="pe-tz"><option value="">Not set</option>${zones.map((z) => `<option ${z === p.timezone ? 'selected' : ''}>${esc(z)}</option>`).join('')}</select>
          ${here && here !== p.timezone ? `<button type="button" class="pp-link pe-hint" id="pe-here">Use ${esc(here)}</button>` : ''}</div></div>
        ${f('fav_activities', 'Favorite activities', p.fav_activities, { max: 200, ph: 'hackathons, climbing, speedcubing' })}
        ${f('fav_tools', 'Favorite languages / tools', p.fav_tools, { max: 200, ph: 'rust, neovim, kicad' })}
        </div>
        <div class="pe-foot"><div class="err" id="pe-err"></div>
          <button type="button" class="btn btn-secondary" data-close>Cancel</button><button class="btn btn-primary" id="pe-save">Save changes</button></div>
      </form>`, (s) => {
      s.classList.add('pe-sheet');
      $('#pe-up', s).onclick = () => { closeScrim(); pickPhoto(); };
      $$('[data-char]', s).forEach((b) => b.onclick = async () => {
        try {
          const r = await api('/api/me', { method: 'PATCH', body: { avatarPreset: b.dataset.char } });
          applyMe(r.user);
          $$('[data-char]', s).forEach((x) => x.classList.toggle('on', x === b));
          const ph = $('.pe-photo img', s); if (ph) ph.src = r.user.avatar;
          $('#pe-rm', s)?.remove();
          await refresh();
        } catch (x) { toast(x.message); }
      });
      $('#pe-rm', s) && ($('#pe-rm', s).onclick = async () => {
        try { const r = await api('/api/me', { method: 'PATCH', body: { removeAvatar: true } }); applyMe(r.user); closeScrim(); await refresh(); toast('Photo removed'); }
        catch (x) { toast(x.message); }
      });
      $('#pe-here', s) && ($('#pe-here', s).onclick = () => { $('#pe-tz', s).value = here; });
      const target = focus === 'about' ? $('[data-k="about"]', s) : focus ? $(`[data-k="${focus}"]`, s) : null;
      if (target) {
        setTimeout(() => {
          target.scrollIntoView({ block: 'center' });
          const inp = target.matches('h4') ? $('#pe-website', s) : $('input, select', target);
          inp?.focus({ preventScroll: true });
          target.classList.add('pe-flash');
        }, 30);
      } else $('#pe-name', s).focus();

      $('#pf', s).onsubmit = async (e) => {
        e.preventDefault();
        const err = $('#pe-err', s), btn = $('#pe-save', s); err.textContent = '';
        const v = (k) => $(`#pe-${k}`, s).value.trim();
        const name = v('name'); if (!name) { err.textContent = 'Name can’t be empty.'; $('#pe-name', s).focus(); return; }
        for (const k of ['website', 'scrapbook']) if (v(k) && !/^https?:\/\//i.test(v(k))) { err.textContent = `${k === 'website' ? 'Website' : 'Scrapbook'} must start with http:// or https://`; $(`#pe-${k}`, s).focus(); return; }
        const m = Number($('#pe-bm', s).value), dd = Number($('#pe-bd', s).value), yy = $('#pe-by', s).value.trim();
        let birthday = '';
        if (m || dd) {
          if (!m || !dd) { err.textContent = 'Pick both a month and a day for your birthday.'; return; }
          birthday = `${yy ? yy.padStart(4, '0') + '-' : ''}${pad(m)}-${pad(dd)}`;
        }
        const body = {
          pronouns: v('pronouns'), pronunciation: v('pronunciation'), phone: v('phone'), scrapbook: v('scrapbook'), website: v('website'),
          school: v('school'), birthday, fav_channels: v('fav_channels'), fav_food: v('fav_food'), fav_artists: v('fav_artists'),
          location: v('location'), timezone: $('#pe-tz', s).value, fav_activities: v('fav_activities'), fav_tools: v('fav_tools'),
          showEmail: $('#pe-showEmail', s).checked, managerId: $('#pe-manager', s).value ? Number($('#pe-manager', s).value) : null,
        };
        const meBody = {};
        if (name !== u.name) meBody.name = name;
        if (v('bio') !== (u.bio || '')) meBody.bio = v('bio');
        const gh = v('github').replace(/^@/, '');
        if (gh !== (u.github || '')) meBody.github = gh;
        btn.disabled = true; btn.textContent = 'Saving…';
        try {
          if (Object.keys(meBody).length) { const r = await api('/api/me', { method: 'PATCH', body: meBody }); applyMe(r.user); }
          const r = await api('/api/people/me', { method: 'PATCH', body });
          cur.d = r; render(); closeScrim(); toast('Profile saved');
        } catch (x) { err.textContent = x.message; btn.disabled = false; btn.textContent = 'Save changes'; }
      };
    });
  }

  function init() {
    ensure();
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && el.classList.contains('show') && !$('#scrim').classList.contains('show') && !$('.menu')) close();
    });
  }

  return { init, open, close, refresh };
})();
