/* Hack Yap — spaces: channel + workspace icons, private channels, workspace settings, discovery, threads.
   Globals from app.js: S, $, $$, esc, icon, avatar, api, send, toast, sheet, closeScrim, popMenu, user, channel, teamOf,
   openTeam, openChannel, renderChannels, renderRail, renderHeader, renderFeed, renderInspector, uploadBlob, md, filesHTML, timeOf, dayLabel. */
const Spaces = (() => {
  const GRADS = [
    ['#ff375f', '#ff9f0a'], ['#5e5ce6', '#bf5af2'], ['#0a84ff', '#64d2ff'], ['#30d158', '#a8ff60'],
    ['#ff9f0a', '#ffd60a'], ['#1c1c1e', '#3a3a3c'], ['#bf5af2', '#ff375f'], ['#00c7be', '#0a84ff'],
  ];
  /** Render an SVG glyph (from ICONS) to an Image, cached, for drawing on canvas. */
  const glyphCache = new Map();
  function glyphImage(key, onload) {
    if (glyphCache.has(key)) return glyphCache.get(key);
    const img = new Image();
    img.onload = onload;
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${(ICONS[key] || '').replace(/fill="currentColor"/g, 'fill="#fff"')}</svg>`);
    glyphCache.set(key, img);
    return img;
  }
  const ago = (t) => { const s = Math.max(0, (Date.now() + S.offset - t) / 1000); return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`; };

  // ------------------------------------------------------------------ icons (render helpers used by app.js)
  /** Square-ish icon for a channel (custom image, or # / lock glyph). */
  function chIcon(c, size = 16) {
    if (c?.icon) return `<img class="ch-ico" src="${esc(c.icon)}" alt="" style="width:${size}px;height:${size}px">`;
    return c?.private ? icon('lock', size - 2) : '#';
  }
  /** Workspace badge for the rail and headers. */
  function teamBadge(t) {
    return t?.icon ? `<img class="team-ico" src="${esc(t.icon)}" alt="">` : esc((String(t?.name || '?').trim()[0] || '?').toUpperCase());
  }

  // ------------------------------------------------------------------ roles + badges
  const ROLE = { owner: ['Owner', '#ff9f0a'], admin: ['Admin', '#bf5af2'] };
  const BCOLORS = ['#0a84ff', '#30d158', '#ff9f0a', '#ff375f', '#bf5af2', '#64d2ff', '#ffd60a', '#8e8e93'];
  const badgeById = (id) => (S.badges || []).find((b) => b.id === id);
  const chip = (label, color, glyph = '', title = '') => `<span class="ubadge" style="--b:${esc(color)}" title="${esc(title || label)}">${glyph && ICONS[glyph] ? icon(glyph, 11) : ''}${esc(label)}</span>`;
  /** Badges to show next to a name: workspace role, channel manager (in that channel), custom badges. */
  function badgesHTML(userId, channelId, { max = 3, compact = false } = {}) {
    const u = S.members.get(userId); if (!u) return '';
    const out = [];
    if (ROLE[u.role]) out.push(chip(ROLE[u.role][0], ROLE[u.role][1], '', `Workspace ${ROLE[u.role][0].toLowerCase()}`));
    const c = channelId && S.channels.find((x) => x.id === channelId);
    if (c && (c.managers || []).includes(userId)) out.push(chip('Manager', '#30d158', '', `Manages #${c.name}`));
    for (const id of u.badges || []) { const b = badgeById(id); if (b) out.push(compact && ICONS[b.icon] ? `<span class="ubadge emo" style="--b:${esc(b.color)}" title="${esc(b.label)}">${icon(b.icon, 11)}</span>` : chip(b.label, b.color, b.icon)); }
    if (!out.length) return '';
    const more = out.length > max ? `<span class="ubadge more" title="${out.length - max} more">+${out.length - max}</span>` : '';
    return `<span class="ubadges">${out.slice(0, max).join('')}${more}</span>`;
  }
  const isAdmin = () => ['owner', 'admin'].includes(teamOf(S.team)?.role);
  const canManage = (c) => !!c && !c.dm && (isAdmin() || (c.managers || []).includes(S.me.id));

  // ------------------------------------------------------------------ icon studio: crop an upload or make one from a glyph + gradient
  function iconStudio({ title, name, current, onSave, onRemove }) {
    const st = { mode: 'make', glyph: GLYPH_KEYS[0], text: '', grad: 0, img: null, gif: null, zoom: 1, x: 0, y: 0 };
    const SIZE = 512;
    sheet(`<h3>${esc(title)}</h3><p class="sub">Upload a picture or make one. It shows in the sidebar, header and search.</p>
      <div class="studio">
        <div class="studio-prev"><canvas id="stC" width="${SIZE}" height="${SIZE}"></canvas><div class="studio-hint" id="stHint">Drag to move</div></div>
        <div class="studio-side">
          <div class="seg"><button type="button" data-sm="make">Make one</button><button type="button" data-sm="upload">Upload</button></div>
          <div id="stMake">
            <label class="studio-l">Symbol</label>
            <div class="glyphs">${GLYPH_KEYS.map((g) => `<button type="button" data-g="${g}" title="${g}">${icon(g, 17)}</button>`).join('')}</div>
            <input class="input" id="stG" maxlength="2" placeholder="Or type 1–2 letters">
            <label class="studio-l">Colour</label>
            <div class="grads">${GRADS.map((g, i) => `<button type="button" data-gr="${i}" style="background:linear-gradient(135deg,${g[0]},${g[1]})"></button>`).join('')}</div>
          </div>
          <div id="stUp" hidden>
            <button type="button" class="btn btn-secondary" id="stPick">${icon('camera', 15)} Choose image</button>
            <label class="studio-l">Zoom</label><input type="range" id="stZ" min="1" max="4" step="0.01" value="1">
            <p class="studio-note">PNG, JPG, WebP or GIF. GIFs stay animated (centre-cropped).</p>
            <input type="file" id="stF" accept="image/png,image/jpeg,image/webp,image/gif" hidden>
          </div>
        </div>
      </div>
      <div class="err" id="err"></div>
      <div class="row">${current && onRemove ? `<button type="button" class="btn btn-secondary danger-txt" id="stRm" style="margin-right:auto">Remove</button>` : ''}
        <button type="button" class="btn btn-secondary" data-close>Cancel</button><button type="button" class="btn btn-primary" id="stSave">Save</button></div>`, (el) => {
      const cv = $('#stC', el), cx = cv.getContext('2d');
      const draw = () => {
        cx.clearRect(0, 0, SIZE, SIZE);
        if (st.mode === 'make') {
          const g = GRADS[st.grad], gr = cx.createLinearGradient(0, 0, SIZE, SIZE);
          gr.addColorStop(0, g[0]); gr.addColorStop(1, g[1]);
          cx.fillStyle = gr; cx.fillRect(0, 0, SIZE, SIZE);
          // subtle scanlines for the hacky vibe
          cx.fillStyle = 'rgba(0,0,0,.07)'; for (let y = 0; y < SIZE; y += 6) cx.fillRect(0, y, SIZE, 2);
          cx.shadowColor = 'rgba(0,0,0,.35)'; cx.shadowBlur = 24; cx.shadowOffsetY = 8;
          if (st.text) {
            cx.font = `700 ${st.text.length > 1 ? 210 : 280}px ui-monospace, "JetBrains Mono", Menlo, monospace`;
            cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillStyle = '#fff';
            cx.fillText(st.text, SIZE / 2, SIZE / 2 + 10);
          } else {
            const g = glyphImage(st.glyph, draw);
            if (g.complete && g.naturalWidth) cx.drawImage(g, SIZE * 0.2, SIZE * 0.2, SIZE * 0.6, SIZE * 0.6);
          }
          cx.shadowColor = 'transparent';
        } else if (st.img) {
          const b = st.img, side = Math.min(b.width, b.height) / st.zoom;
          const sx = Math.max(0, Math.min(b.width - side, (b.width - side) / 2 + st.x)), sy = Math.max(0, Math.min(b.height - side, (b.height - side) / 2 + st.y));
          st.x = sx - (b.width - side) / 2; st.y = sy - (b.height - side) / 2;
          cx.drawImage(b, sx, sy, side, side, 0, 0, SIZE, SIZE);
        } else {
          cx.fillStyle = '#0b0b0c'; cx.fillRect(0, 0, SIZE, SIZE);
          cx.fillStyle = '#636366'; cx.font = '600 40px system-ui'; cx.textAlign = 'center'; cx.fillText('Choose an image', SIZE / 2, SIZE / 2);
        }
        $$('[data-sm]', el).forEach((b) => b.classList.toggle('on', b.dataset.sm === st.mode));
        $$('[data-g]', el).forEach((b) => b.classList.toggle('on', !st.text && b.dataset.g === st.glyph));
        $$('[data-gr]', el).forEach((b) => b.classList.toggle('on', Number(b.dataset.gr) === st.grad));
        $('#stMake', el).hidden = st.mode !== 'make'; $('#stUp', el).hidden = st.mode !== 'upload';
        $('#stHint', el).style.opacity = st.mode === 'upload' && st.img && !st.gif ? 1 : 0;
      };
      // seed glyph from the name's first letter for a nice default
      if (name && !current) { const ch = String(name).replace(/[^a-z0-9]/gi, '')[0]; if (ch) st.text = ch.toUpperCase(); }
      $$('[data-sm]', el).forEach((b) => b.onclick = () => { st.mode = b.dataset.sm; draw(); if (st.mode === 'upload' && !st.img) $('#stF', el).click(); });
      $$('[data-g]', el).forEach((b) => b.onclick = () => { st.glyph = b.dataset.g; st.text = ''; $('#stG', el).value = ''; draw(); });
      $('#stG', el).oninput = (e) => { st.text = e.target.value.replace(/[^\x21-\x7e]/g, '').slice(0, 2).toUpperCase(); draw(); };
      $$('[data-gr]', el).forEach((b) => b.onclick = () => { st.grad = Number(b.dataset.gr); draw(); });
      $('#stPick', el).onclick = () => $('#stF', el).click();
      $('#stF', el).onchange = async (e) => {
        const f = e.target.files[0]; if (!f) return;
        if (f.size > 8 * 1024 * 1024) { $('#err', el).textContent = 'That image is over 8 MB.'; return; }
        try { st.img = await createImageBitmap(f); st.gif = f.type === 'image/gif' ? f : null; st.zoom = 1; st.x = st.y = 0; $('#stZ', el).value = 1; st.mode = 'upload'; draw(); }
        catch { $('#err', el).textContent = 'Couldn’t read that image.'; }
      };
      $('#stZ', el).oninput = (e) => { st.zoom = Number(e.target.value); draw(); };
      let drag = null;
      cv.onpointerdown = (e) => { if (st.mode !== 'upload' || !st.img) return; drag = { x: e.clientX, y: e.clientY, ox: st.x, oy: st.y }; cv.setPointerCapture(e.pointerId); };
      cv.onpointermove = (e) => {
        if (!drag) return;
        const k = (Math.min(st.img.width, st.img.height) / st.zoom) / cv.getBoundingClientRect().width;
        st.x = drag.ox - (e.clientX - drag.x) * k; st.y = drag.oy - (e.clientY - drag.y) * k; draw();
      };
      cv.onpointerup = () => { drag = null; };
      cv.onwheel = (e) => { if (st.mode !== 'upload' || !st.img) return; e.preventDefault(); st.zoom = Math.max(1, Math.min(4, st.zoom - e.deltaY / 400)); $('#stZ', el).value = st.zoom; draw(); };
      $('#stRm', el) && ($('#stRm', el).onclick = async () => { try { await onRemove(); closeScrim(); } catch (x) { $('#err', el).textContent = x.message; } });
      $('#stSave', el).onclick = async () => {
        const btn = $('#stSave', el); btn.disabled = true; btn.textContent = 'Saving…';
        try {
          let blob;
          if (st.mode === 'upload' && st.gif && st.zoom === 1 && !st.x && !st.y) blob = st.gif;
          else if (st.mode === 'upload' && !st.img) throw new Error('Choose an image first.');
          else blob = await new Promise((r) => cv.toBlob(r, 'image/webp', 0.92));
          const up = await uploadBlob(blob, blob.type === 'image/gif' ? 'icon.gif' : 'icon.webp');
          await onSave(up.id);
          closeScrim();
        } catch (x) { $('#err', el).textContent = x.message || 'Upload failed'; btn.disabled = false; btn.textContent = 'Save'; }
      };
      draw();
    });
  }

  // ------------------------------------------------------------------ member picker (for private channels)
  function pickerHTML(exclude = new Set()) {
    const list = [...S.members.values()].filter((u) => u.id !== S.me.id && !exclude.has(u.id)).sort((a, b) => a.name.localeCompare(b.name));
    if (!list.length) return `<div class="empty">Everyone in the workspace is already here.</div>`;
    return `<input class="input pk-q" placeholder="Search people">
      <div class="picker">${list.map((u) => `<label class="pk" data-n="${esc((u.name + ' ' + u.handle).toLowerCase())}"><input type="checkbox" value="${u.id}">${avatar(u)}<span><b>${esc(u.name)}</b><small>@${esc(u.handle)}</small></span><i class="pk-tick">${icon('check', 14)}</i></label>`).join('')}</div>`;
  }
  function wirePicker(el) {
    const qi = $('.pk-q', el);
    if (qi) qi.oninput = () => { const v = qi.value.toLowerCase(); $$('.pk', el).forEach((p) => p.hidden = !p.dataset.n.includes(v)); };
    return () => $$('.pk input:checked', el).map((x) => Number(x.value));
  }

  // ------------------------------------------------------------------ new channel (public / private)
  function newChannel() {
    let priv = false;
    sheet(`<h3>New channel</h3><p class="sub">Channels are where your team talks about a topic.</p>
      <form id="f">
        <div class="nc-head"><div class="nc-ico" id="ncIco">#</div>
          <div class="field" style="flex:1;margin:0"><label>Name</label><input class="input" id="n" placeholder="e.g. ctf-night" maxlength="30" autocomplete="off"></div></div>
        <div class="field"><label>Topic <span style="color:var(--label-3)">(optional)</span></label><input class="input" id="tp" placeholder="What’s it for?"></div>
        <div class="priv-opts">
          <button type="button" class="priv-opt on" data-p="0">${icon('hash', 18)}<span><b>Public</b><small>Everyone in the workspace can find and join</small></span></button>
          <button type="button" class="priv-opt" data-p="1">${icon('lock', 18)}<span><b>Private</b><small>Only people you add can see it</small></span></button>
        </div>
        <div id="pk" hidden><label class="studio-l">Add people</label>${pickerHTML()}</div>
        <div class="err" id="err"></div><div class="row"><button type="button" class="btn btn-secondary" data-close>Cancel</button><button class="btn btn-primary">Create</button></div></form>`, (el) => {
      const picked = wirePicker(el);
      $$('[data-p]', el).forEach((b) => b.onclick = () => {
        priv = b.dataset.p === '1';
        $$('[data-p]', el).forEach((x) => x.classList.toggle('on', x === b));
        $('#pk', el).hidden = !priv; $('#ncIco', el).innerHTML = priv ? icon('lock', 18) : '#';
      });
      $('#f', el).onsubmit = async (e) => {
        e.preventDefault();
        try {
          const r = await api(`/api/teams/${S.team}/channels`, { method: 'POST', body: { name: $('#n', el).value, topic: $('#tp', el).value, private: priv, memberIds: priv ? picked() : [] } });
          upsertChannel(r.channel);
          closeScrim(); openChannel(r.channel.id);
          toast(priv ? 'Private channel created. Only the people you added can see it.' : `#${r.channel.name} created`);
        } catch (x) { $('#err', el).textContent = x.message; }
      };
    });
  }

  function upsertChannel(ch) {
    const i = S.channels.findIndex((x) => x.id === ch.id);
    if (i >= 0) S.channels[i] = { ...S.channels[i], ...ch }; else S.channels.push(ch);
    S.channels.sort((a, b) => a.id - b.id);
    renderChannels();
    if (S.channel === ch.id) { renderHeader(); renderInspector(); }
  }

  // ------------------------------------------------------------------ channel details (about / members / settings)
  async function channelSheet(id, tab = 'about') {
    const c = channel(id); if (!c || c.dm) return;
    const info = await api(`/api/channels/${id}/members`).catch((x) => { toast(x.message); return null; });
    if (!info) return;
    const first = Math.min(...S.channels.map((x) => x.id)) === c.id;
    const draw = (el) => {
      const cc = channel(id) || c;
      const manage = info.canManage;
      el.innerHTML = `
        <div class="cs-head">
          <button class="cs-ico ${manage ? 'editable' : ''}" id="csIco" ${manage ? 'title="Change icon"' : 'disabled'}>${cc.icon ? `<img src="${esc(cc.icon)}" alt="">` : cc.private ? icon('lock', 26) : '<span>#</span>'}${manage ? `<span class="cs-cam">${icon('camera', 14)}</span>` : ''}</button>
          <div><h3>${cc.private ? icon('lock', 16) + ' ' : '#'}${esc(cc.name)}</h3><p class="sub">${cc.private ? 'Private channel' : 'Public channel'} · ${info.members.length} ${info.members.length === 1 ? 'member' : 'members'}</p></div>
          <button class="icon-btn" data-close style="margin-left:auto">${icon('x', 16)}</button>
        </div>
        <div class="seg cs-tabs"><button data-tab="about" class="${tab === 'about' ? 'on' : ''}">About</button><button data-tab="members" class="${tab === 'members' ? 'on' : ''}">Members</button>${manage ? `<button data-tab="settings" class="${tab === 'settings' ? 'on' : ''}">Settings</button>` : ''}</div>
        <div class="cs-body">${tab === 'about' ? aboutHTML(cc, manage) : tab === 'members' ? membersHTML(cc, info) : settingsHTML(cc, first)}</div>
        <div class="err" id="err"></div>`;
      $$('[data-close]', el).forEach((b) => b.onclick = closeScrim);
      $$('[data-tab]', el).forEach((b) => b.onclick = () => { tab = b.dataset.tab; draw(el); });
      if (manage) $('#csIco', el).onclick = () => iconStudio({
        title: `Icon for #${cc.name}`, name: cc.name, current: cc.icon,
        onSave: async (uploadId) => { const r = await api(`/api/channels/${id}`, { method: 'PATCH', body: { iconUpload: uploadId } }); upsertChannel(r.channel); toast('Channel icon updated'); },
        onRemove: async () => { const r = await api(`/api/channels/${id}`, { method: 'PATCH', body: { removeIcon: true } }); upsertChannel(r.channel); },
      });
      const err = (x) => { $('#err', el).textContent = x.message; };
      // about
      $('#csTopic', el) && ($('#csTopic', el).onchange = async (e) => { try { const r = await api(`/api/channels/${id}`, { method: 'PATCH', body: { topic: e.target.value } }); upsertChannel(r.channel); toast('Topic updated'); } catch (x) { err(x); } });
      $('#csLeave', el) && ($('#csLeave', el).onclick = async () => {
        try { await api(`/api/channels/${id}/members/${S.me.id}`, { method: 'DELETE' }); closeScrim(); removeChannel(id); toast(`You left #${cc.name}`); } catch (x) { err(x); }
      });
      // members
      $$('[data-mgr]', el).forEach((b) => b.onclick = async () => {
        try {
          const r = await api(`/api/channels/${id}/managers/${b.dataset.mgr}`, { method: b.dataset.on ? 'DELETE' : 'POST', body: {} });
          upsertChannel(r.channel); const me = await api(`/api/channels/${id}/members`); info.canManage = me.canManage; draw(el);
        } catch (x) { err(x); }
      });
      $$('[data-rm]', el).forEach((b) => b.onclick = async () => {
        try { await api(`/api/channels/${id}/members/${b.dataset.rm}`, { method: 'DELETE' }); info.members = info.members.filter((u) => u.id !== Number(b.dataset.rm)); draw(el); } catch (x) { err(x); }
      });
      if ($('#csAdd', el)) {
        const picked = wirePicker(el);
        $('#csAdd', el).onclick = async () => {
          const ids = picked(); if (!ids.length) return;
          try { await api(`/api/channels/${id}/members`, { method: 'POST', body: { userIds: ids } }); const r = await api(`/api/channels/${id}/members`); info.members = r.members; draw(el); toast(`Added ${ids.length}`); } catch (x) { err(x); }
        };
      }
      // settings
      $('#csName', el) && ($('#csName', el).onchange = async (e) => { try { const r = await api(`/api/channels/${id}`, { method: 'PATCH', body: { name: e.target.value } }); upsertChannel(r.channel); draw(el); } catch (x) { err(x); } });
      $('#csPriv', el) && ($('#csPriv', el).onclick = async () => {
        if (!cc.private) { closeScrim(); return makePrivate(id); }
        try { const r = await api(`/api/channels/${id}`, { method: 'PATCH', body: { private: false } }); upsertChannel(r.channel); info.private = false; const m = await api(`/api/channels/${id}/members`); info.members = m.members; draw(el); toast(`#${cc.name} is public now`); } catch (x) { err(x); }
      });
      $('#csDel', el) && ($('#csDel', el).onclick = (e) => {
        const b = e.currentTarget;
        if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Click again to delete forever'; return; }
        api(`/api/channels/${id}`, { method: 'DELETE' }).then(() => { closeScrim(); removeChannel(id); toast(`#${cc.name} deleted`); }).catch(err);
      });
    };
    sheet('', (el) => { el.classList.add('cs-sheet'); draw(el); });
  }
  function aboutHTML(c, manage) {
    return `<div class="field"><label>Topic</label>${manage ? `<input class="input" id="csTopic" maxlength="120" value="${esc(c.topic || '')}" placeholder="What’s it for?">` : `<div class="cs-text">${esc(c.topic || 'No topic yet.')}</div>`}</div>
      <div class="cs-facts">${c.createdBy ? `<div>${icon('user', 14)} Created by <b>${esc(user(c.createdBy).name)}</b></div>` : ''}
        <div>${icon(c.private ? 'lock' : 'globe', 14)} ${c.private ? 'Only members can see messages, calls and files here.' : 'Anyone in the workspace can read and join.'}</div>
        ${(c.managers || []).length ? `<div>${icon('star', 14)} Managed by ${(c.managers || []).map((id) => `<b>${esc(user(id).name.split(' ')[0])}</b>`).join(', ')}</div>` : ''}</div>
      ${c.private ? `<button class="btn btn-secondary danger-txt" id="csLeave">${icon('logout', 14)} Leave channel</button>` : ''}`;
  }
  function membersHTML(c, info) {
    const inIds = new Set(info.members.map((u) => u.id));
    const mg = new Set(c.managers || []);
    const sorted = [...info.members].sort((a, b) => mg.has(b.id) - mg.has(a.id));
    return `<div class="cs-members">${sorted.map((u) => `<div class="cs-m">${avatar(u)}<span><b>${esc(u.name)}${u.id === S.me.id ? ' <small>(you)</small>' : ''} ${badgesHTML(u.id, c.id, { compact: true })}</b><small>@${esc(u.handle)}</small></span>
        ${info.canManage ? `<button class="btn btn-secondary btn-sm ${mg.has(u.id) ? 'on-mgr' : ''}" data-mgr="${u.id}" data-on="${mg.has(u.id) ? 1 : ''}" title="${mg.has(u.id) ? 'Remove as channel manager' : 'Channel managers can edit, moderate and add people'}">${icon('star', 12)} ${mg.has(u.id) ? 'Manager' : 'Make manager'}</button>` : ''}
        ${c.private && info.canManage && u.id !== S.me.id ? `<button class="btn btn-secondary btn-sm" data-rm="${u.id}">Remove</button>` : ''}</div>`).join('')}</div>
      ${c.private ? `<div class="cs-add"><label class="studio-l">Add people</label>${pickerHTML(inIds)}${[...S.members.keys()].some((k) => !inIds.has(k)) ? `<button class="btn btn-primary" id="csAdd">Add to channel</button>` : ''}</div>`
        : `<p class="studio-note">Public channels include everyone in the workspace.</p>`}`;
  }
  function settingsHTML(c, first) {
    return `<div class="field"><label>Name</label><input class="input" id="csName" maxlength="30" value="${esc(c.name)}"></div>
      <div class="cs-row"><span>${icon(c.private ? 'lock' : 'globe', 16)}<span><b>${c.private ? 'Private channel' : 'Public channel'}</b><small>${first ? 'The first channel always stays public.' : c.private ? 'Make it visible to the whole workspace.' : 'Hide it from everyone you don’t add.'}</small></span></span>
        ${first ? '' : `<button class="btn btn-secondary" id="csPriv">${c.private ? 'Make public' : 'Make private'}</button>`}</div>
      ${first ? '' : `<button class="btn btn-secondary danger-txt" id="csDel">${icon('trash', 14)} Delete channel</button>`}`;
  }
  function makePrivate(id) {
    const c = channel(id);
    sheet(`<h3>${icon('lock', 18)} Make #${esc(c.name)} private</h3><p class="sub">Choose who keeps access. Everyone else loses it straight away, including the history.</p>
      ${pickerHTML()}<div class="err" id="err"></div>
      <div class="row"><button class="btn btn-secondary" data-close>Cancel</button><button class="btn btn-primary" id="go">Make private</button></div>`, (el) => {
      const picked = wirePicker(el);
      $('#go', el).onclick = async () => {
        try { const r = await api(`/api/channels/${id}`, { method: 'PATCH', body: { private: true, memberIds: picked() } }); upsertChannel(r.channel); closeScrim(); toast(`#${c.name} is private now`); }
        catch (x) { $('#err', el).textContent = x.message; }
      };
    });
  }
  function removeChannel(id) {
    S.channels = S.channels.filter((c) => c.id !== id);
    S.messages.delete(id);
    if (thread && thread.channelId === id) closeThread();
    renderChannels();
    if (S.channel === id && S.channels[0]) openChannel(S.channels[0].id);
  }

  // ------------------------------------------------------------------ workspace settings
  async function teamSettings(tab = 'general') {
    const t = teamOf(S.team); if (!t) return;
    const owner = ['owner', 'admin'].includes(t.role), realOwner = t.role === 'owner';
    const draw = (el) => {
      const tt = teamOf(S.team);
      const link = `${location.origin}/join/${tt.invite}`;
      const members = [...S.members.values()].sort((a, b) => (b.role === 'owner') - (a.role === 'owner') || a.name.localeCompare(b.name));
      el.innerHTML = `
        <div class="cs-head">
          <button class="cs-ico team ${owner ? 'editable' : ''}" id="tsIco" style="--c:${esc(tt.color)}" ${owner ? '' : 'disabled'}>${tt.icon ? `<img src="${esc(tt.icon)}" alt="">` : `<span>${esc((tt.name[0] || '?').toUpperCase())}</span>`}${owner ? `<span class="cs-cam">${icon('camera', 14)}</span>` : ''}</button>
          <div><h3>${esc(tt.name)}</h3><p class="sub">${tt.visibility === 'public' ? `${icon('globe', 12)} Public · anyone can find and join` : `${icon('lock', 12)} Invite-only`} · ${S.members.size} members</p></div>
          <button class="icon-btn" data-close style="margin-left:auto">${icon('x', 16)}</button>
        </div>
        <div class="seg cs-tabs"><button data-tab="general" class="${tab === 'general' ? 'on' : ''}">General</button><button data-tab="people" class="${tab === 'people' ? 'on' : ''}">People</button><button data-tab="badges" class="${tab === 'badges' ? 'on' : ''}">Badges</button></div>
        <div class="cs-body">${tab === 'general' ? `
          ${owner ? `<div class="field"><label>Name</label><input class="input" id="tsName" maxlength="40" value="${esc(tt.name)}"></div>
          <div class="field"><label>Description</label><textarea class="input" id="tsDesc" maxlength="200" rows="2" placeholder="What’s this workspace about? Shown in Discover.">${esc(tt.description || '')}</textarea></div>
          <label class="studio-l">Who can join</label>
          <div class="priv-opts">
            <button type="button" class="priv-opt ${tt.visibility !== 'public' ? 'on' : ''}" data-v="invite">${icon('lock', 18)}<span><b>Invite-only</b><small>Hidden. People need your invite link.</small></span></button>
            <button type="button" class="priv-opt ${tt.visibility === 'public' ? 'on' : ''}" data-v="public">${icon('globe', 18)}<span><b>Public</b><small>Listed in Discover. Anyone can join.</small></span></button>
          </div>` : `<div class="cs-text">${esc(tt.description || 'No description.')}</div>`}
          <label class="studio-l">Invite link</label>
          <div class="copy-row"><input class="input" readonly value="${esc(link)}"><button class="btn btn-primary" id="tsCopy">Copy</button></div>
          ${owner ? `<button class="btn btn-secondary btn-sm" id="tsReset">${icon('link', 13)} Reset link (old one stops working)</button>` : ''}
          <hr class="cs-hr"><button class="btn btn-secondary danger-txt" id="tsLeave">${icon('logout', 14)} Leave workspace</button>
          ${realOwner ? `<div class="danger-zone"><b>${icon('trash', 14)} Delete workspace</b><small>Deletes every channel, message, file link and call history in ${esc(tt.name)}. This can’t be undone.</small>
            <div class="bdg-form"><input class="input" id="tsDelName" placeholder="Type ${esc(tt.name)} to confirm" autocomplete="off"><button class="btn btn-danger" id="tsDel" disabled>Delete</button></div></div>` : ''}`
        : tab === 'people' ? `<div class="cs-members">${members.map((u) => `<div class="cs-m">${avatar(u)}<span><b>${esc(u.name)}${u.id === S.me.id ? ' <small>(you)</small>' : ''}</b><small>@${esc(u.handle)}</small>${badgesHTML(u.id, null, { max: 6 })}</span>
            ${owner ? `<button class="btn btn-secondary btn-sm" data-give="${u.id}" title="Badges">${icon('star', 12)}</button>` : ''}
            ${owner && u.id !== S.me.id && (realOwner || u.role !== 'owner') ? `<select class="role-sel" data-role="${u.id}">${['member', 'admin', ...(realOwner ? ['owner'] : [])].map((r) => `<option value="${r}" ${u.role === r ? 'selected' : ''}>${r[0].toUpperCase() + r.slice(1)}</option>`).join('')}</select>` : ''}
            ${owner && u.id !== S.me.id && (realOwner || u.role === 'member') ? `<button class="btn btn-secondary btn-sm danger-txt" data-kick="${u.id}">Remove</button>` : ''}</div>`).join('')}</div>
          <p class="studio-note"><b>Owners</b> control everything. <b>Admins</b> manage settings, channels, people and badges. <b>Channel managers</b> run a single channel.</p>`
        : badgesTabHTML(owner)}
        </div><div class="err" id="err"></div>`;
      $$('[data-close]', el).forEach((b) => b.onclick = closeScrim);
      $$('[data-tab]', el).forEach((b) => b.onclick = () => { tab = b.dataset.tab; draw(el); });
      const err = (x) => { $('#err', el).textContent = x.message; };
      const patch = async (body, msg) => { try { const r = await api(`/api/teams/${S.team}`, { method: 'PATCH', body }); applyTeam(r.team); draw(el); if (msg) toast(msg); } catch (x) { err(x); } };
      if (owner) $('#tsIco', el).onclick = () => iconStudio({
        title: `Icon for ${tt.name}`, name: tt.name, current: tt.icon,
        onSave: async (uploadId) => { const r = await api(`/api/teams/${S.team}`, { method: 'PATCH', body: { iconUpload: uploadId } }); applyTeam(r.team); toast('Workspace icon updated'); },
        onRemove: async () => { const r = await api(`/api/teams/${S.team}`, { method: 'PATCH', body: { removeIcon: true } }); applyTeam(r.team); },
      });
      $('#tsName', el) && ($('#tsName', el).onchange = (e) => patch({ name: e.target.value }, 'Renamed'));
      $('#tsDesc', el) && ($('#tsDesc', el).onchange = (e) => patch({ description: e.target.value }, 'Description saved'));
      $$('[data-v]', el).forEach((b) => b.onclick = () => patch({ visibility: b.dataset.v }, b.dataset.v === 'public' ? 'Now listed in Discover' : 'Invite-only now'));
      $('#tsCopy', el) && ($('#tsCopy', el).onclick = (e) => { navigator.clipboard.writeText(link); e.target.textContent = 'Copied'; });
      $('#tsReset', el) && ($('#tsReset', el).onclick = () => patch({ resetInvite: true }, 'New invite link made'));
      $('#tsDelName', el) && ($('#tsDelName', el).oninput = (e) => { $('#tsDel', el).disabled = e.target.value.trim() !== tt.name; });
      $('#tsDel', el) && ($('#tsDel', el).onclick = async () => {
        try { await api(`/api/teams/${S.team}`, { method: 'DELETE', body: { confirm: $('#tsDelName', el).value.trim() } }); closeScrim(); await dropTeam(tt.id); toast(`${tt.name} was deleted`); } catch (x) { err(x); }
      });
      $('#tsLeave', el) && ($('#tsLeave', el).onclick = async (e) => {
        const b = e.currentTarget;
        if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = `Click again to leave ${tt.name}`; return; }
        try { await api(`/api/teams/${S.team}/members/${S.me.id}`, { method: 'DELETE' }); closeScrim(); await dropTeam(S.team); toast(`You left ${tt.name}`); } catch (x) { err(x); }
      });
      $$('select[data-role]', el).forEach((b) => b.onchange = async () => {
        try { await api(`/api/teams/${S.team}/members/${b.dataset.role}`, { method: 'PATCH', body: { role: b.value } }); const u = S.members.get(Number(b.dataset.role)); if (u) u.role = b.value; draw(el); toast('Role updated'); } catch (x) { err(x); draw(el); }
      });
      $$('[data-give]', el).forEach((b) => b.onclick = () => giveBadges(b, Number(b.dataset.give), () => draw(el)));
      wireBadgesTab(el, () => draw(el), err);
      $$('[data-kick]', el).forEach((b) => b.onclick = async () => {
        if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Sure?'; return; }
        try { await api(`/api/teams/${S.team}/members/${b.dataset.kick}`, { method: 'DELETE' }); S.members.delete(Number(b.dataset.kick)); draw(el); } catch (x) { err(x); }
      });
    };
    sheet('', (el) => { el.classList.add('cs-sheet'); draw(el); });
  }
  const IDEAS = [['trophy', 'CTF champ'], ['brain', 'Mentor'], ['bolt', 'Core team'], ['palette', 'Designer'], ['bug', 'Bug hunter'], ['rocket', 'Shipper'], ['sprout', 'New here'], ['mega', 'Organiser']];
  let badgeEdit = null; // { id?, label, icon, color }
  function badgesTabHTML(admin) {
    const list = S.badges || [];
    const count = (id) => [...S.members.values()].filter((u) => (u.badges || []).includes(id)).length;
    const f = badgeEdit || { label: '', icon: 'bolt', color: BCOLORS[0] };
    return `<p class="studio-note" style="margin-top:0">Custom badges show next to names everywhere: messages, member lists, calls. Make them mean something.</p>
      <div class="bdg-list">${list.map((b) => `<div class="bdg-row ${badgeEdit?.id === b.id ? 'editing' : ''}">${chip(b.label, b.color, b.icon)}<small>${count(b.id)} ${count(b.id) === 1 ? 'person' : 'people'}</small>
        ${admin ? `<button class="icon-btn" data-bedit="${b.id}" title="Edit badge">${icon('edit', 14)}</button><button class="icon-btn" data-bdel="${b.id}" title="Delete badge">${icon('trash', 14)}</button>` : ''}</div>`).join('') || '<div class="empty">No badges yet.</div>'}</div>
      ${admin ? `<div class="bdg-new"><label class="studio-l">${f.id ? 'Edit badge' : 'New badge'}</label>
        <div class="bdg-form"><span class="bdg-prev">${chip(f.label || 'Preview', f.color, f.icon)}</span><input class="input" id="bLab" maxlength="24" value="${esc(f.label)}" placeholder="e.g. Core team, Mentor, CTF champ">
        <button class="btn btn-primary" id="bAdd">${f.id ? 'Save' : 'Add'}</button>${f.id ? `<button class="btn btn-secondary" id="bCancel">Cancel</button>` : ''}</div>
        <div class="glyphs bdg-icons">${GLYPH_KEYS.map((g) => `<button type="button" data-bi="${g}" class="${f.icon === g ? 'on' : ''}" title="${g}">${icon(g, 15)}</button>`).join('')}</div>
        <div class="grads bdg-colors">${BCOLORS.map((c) => `<button type="button" data-bc="${c}" class="${f.color === c ? 'on' : ''}" style="background:${c}"></button>`).join('')}</div>
        ${f.id ? '' : `<div class="bdg-ideas">${IDEAS.map(([g, l]) => `<button type="button" data-idea="${g}|${l}">${icon(g, 13)} ${l}</button>`).join('')}</div>`}</div>` : ''}`;
  }
  function wireBadgesTab(el, redraw, err) {
    if (!$('#bAdd', el)) return;
    const f = badgeEdit || (badgeEdit = { label: '', icon: 'bolt', color: BCOLORS[0] });
    const prev = () => { $('.bdg-prev', el).innerHTML = chip(f.label || 'Preview', f.color, f.icon); };
    $('#bLab', el).oninput = (e) => { f.label = e.target.value; prev(); };
    $$('[data-bc]', el).forEach((b) => b.onclick = () => { f.color = b.dataset.bc; $$('[data-bc]', el).forEach((x) => x.classList.toggle('on', x === b)); prev(); });
    $$('[data-bi]', el).forEach((b) => b.onclick = () => { f.icon = b.dataset.bi; $$('[data-bi]', el).forEach((x) => x.classList.toggle('on', x === b)); prev(); });
    $$('[data-idea]', el).forEach((b) => b.onclick = () => { const [g, l] = b.dataset.idea.split('|'); f.icon = g; f.label = l; redraw(); });
    $('#bCancel', el) && ($('#bCancel', el).onclick = () => { badgeEdit = null; redraw(); });
    $$('[data-bedit]', el).forEach((b) => b.onclick = () => { const x = badgeById(Number(b.dataset.bedit)); badgeEdit = { id: x.id, label: x.label, icon: x.icon || 'bolt', color: x.color }; redraw(); });
    $('#bAdd', el).onclick = async () => {
      try {
        const body = { label: f.label, icon: f.icon, color: f.color };
        const r = f.id ? await api(`/api/teams/${S.team}/badges/${f.id}`, { method: 'PATCH', body }) : await api(`/api/teams/${S.team}/badges`, { method: 'POST', body });
        toast(f.id ? 'Badge updated' : 'Badge created. Give it out from People.');
        badgeEdit = null; applyBadges(r); redraw();
      } catch (x) { err(x); }
    };
    $$('[data-bdel]', el).forEach((b) => b.onclick = async () => {
      if (!b.dataset.sure) { b.dataset.sure = 1; b.classList.add('danger-txt'); b.title = 'Click again to delete'; return; }
      try { applyBadges(await api(`/api/teams/${S.team}/badges/${b.dataset.bdel}`, { method: 'DELETE' })); if (badgeEdit?.id === Number(b.dataset.bdel)) badgeEdit = null; redraw(); } catch (x) { err(x); }
    });
  }
  function giveBadges(anchor, uid, done) {
    const u = S.members.get(uid); if (!u) return;
    const list = S.badges || [];
    if (!list.length) { toast('Create a badge first in the Badges tab'); return; }
    const mine = new Set(u.badges || []);
    const menu = popMenu(anchor, `<div class="who"><b>Badges for ${esc(u.name.split(' ')[0])}</b></div><hr>${list.map((b) =>
      `<div class="mi bdg-mi ${mine.has(b.id) ? 'on' : ''}" data-b="${b.id}">${chip(b.label, b.color, b.icon)}<span class="bdg-check">${icon('check', 14)}</span></div>`).join('')}`, 'below');
    menu.onclick = async (e) => {
      const it = e.target.closest('[data-b]'); if (!it) return;
      const id = Number(it.dataset.b);
      mine.has(id) ? mine.delete(id) : mine.add(id);
      it.classList.toggle('on', mine.has(id));
      try { applyBadges(await api(`/api/teams/${S.team}/members/${uid}/badges`, { method: 'PUT', body: { badgeIds: [...mine] } })); done(); } catch (x) { toast(x.message); }
    };
  }
  function applyBadges(st, teamId = S.team) {
    if (teamId !== S.team) return;
    S.badges = st.badges;
    for (const u of S.members.values()) u.badges = st.assigned[u.id] || [];
    renderFeed({ keep: true }); typeof renderMembers === 'function' && renderMembers();
  }
  function applyTeam(team) {
    const t = teamOf(team.id); if (!t) return;
    Object.assign(t, team);
    renderRail();
    if (team.id === S.team) $('#teamName').textContent = t.name;
  }
  async function dropTeam(id) {
    S.teams = S.teams.filter((t) => t.id !== id);
    if (S.team === id) { if (S.teams[0]) await openTeam(S.teams[0].id); else location.href = '/app'; }
    renderRail();
  }

  // ------------------------------------------------------------------ discover public workspaces
  function discoverHTML() {
    return `<div class="disc"><div class="disc-q">${icon('search', 15)}<input class="input" id="dq" placeholder="Search public workspaces" autocomplete="off"></div><div class="disc-list" id="dl"><div class="empty">Loading…</div></div></div>`;
  }
  function wireDiscover(el) {
    let timer = 0, seq = 0;
    const load = async () => {
      const my = ++seq;
      const r = await api(`/api/teams/discover?q=${encodeURIComponent($('#dq', el).value)}`).catch(() => ({ teams: [] }));
      if (my !== seq) return;
      $('#dl', el).innerHTML = r.teams.length ? r.teams.map((t) => `<div class="disc-it">
          <span class="disc-ico" style="--c:${esc(t.color)}">${teamBadge(t)}</span>
          <span class="disc-txt"><b>${esc(t.name)}</b><small>${esc(t.description || 'No description')}</small><em>${icon('people', 11)} ${t.members} ${t.members === 1 ? 'member' : 'members'}</em></span>
          <button class="btn ${t.joined ? 'btn-secondary' : 'btn-primary'} btn-sm" data-join="${t.id}" data-joined="${t.joined ? 1 : ''}">${t.joined ? 'Open' : 'Join'}</button></div>`).join('')
        : `<div class="empty">${$('#dq', el).value ? 'No public workspaces match that.' : 'No public workspaces yet. Make yours public in workspace settings.'}</div>`;
      $$('[data-join]', el).forEach((b) => b.onclick = async () => {
        const id = Number(b.dataset.join);
        try {
          if (!b.dataset.joined) { await api(`/api/teams/${id}/join`, { method: 'POST', body: {} }); const me = await api('/api/me'); S.teams = me.teams; toast('Joined'); }
          closeScrim(); await openTeam(id);
        } catch (x) { toast(x.message); }
      });
    };
    $('#dq', el).oninput = () => { clearTimeout(timer); timer = setTimeout(load, 180); };
    load();
  }

  // ------------------------------------------------------------------ threads
  let thread = null; // { rootId, channelId, root, replies }
  function threadSummaryHTML(m) {
    const t = m.thread; if (!t || !t.count) return '';
    return `<button class="thread-chip" data-thread="${m.id}"><span class="tc-avs">${t.users.map((id) => avatar(user(id))).join('')}</span>
      <b>${t.count} ${t.count === 1 ? 'reply' : 'replies'}</b><span class="tc-last">Last reply ${ago(t.last)}</span><span class="tc-view">View thread ${icon('chevron', 12)}</span></button>`;
  }
  function threadRefHTML(m) {
    if (!(m.threadRoot && m.alsoChannel)) return '';
    const p = m.threadParent;
    return `<div class="thread-ref">replied to a thread: <button data-thread="${m.threadRoot}">${p && !p.deleted ? esc(p.body || 'a message') : 'a deleted message'}</button></div>`;
  }
  function tMsgHTML(m, root) {
    const u = user(m.userId);
    const reacts = Object.entries(m.reactions || {}).map(([e, ids]) => `<button class="reaction ${ids.includes(S.me.id) ? 'me' : ''}" data-react="${esc(e)}">${esc(e)} ${ids.length}</button>`).join('');
    return `<div class="msg first t-msg ${root ? 't-root' : ''}" data-id="${m.id}">${avatar(u)}<div>
      <div class="meta"><b>${esc(u.name)}</b><span class="handle">@${esc(u.handle)}</span><time>${timeOf(m.at)}</time></div>
      ${m.body ? `<div class="body">${md(m.body)}${m.editedAt ? ' <span class="edited">(edited)</span>' : ''}</div>` : ''}${filesHTML(m.files)}
      ${reacts ? `<div class="reactions">${reacts}</div>` : ''}${m.alsoChannel ? `<div class="t-also">${icon('check', 11)} Also sent to the channel</div>` : ''}</div>
      <div class="msg-tools">${['👍', '🔥', '😂', '✅'].map((e) => `<button data-react="${e}">${e}</button>`).join('')}
        ${m.userId === S.me.id && m.body ? `<button data-tact="edit" title="Edit">${icon('edit', 15)}</button>` : ''}
        ${m.userId === S.me.id || canManage(channel(m.channelId)) ? `<button data-tact="delete" title="Delete">${icon('trash', 15)}</button>` : ''}</div></div>`;
  }
  function threadAction(btn) {
    const row = btn.closest('.t-msg'), id = Number(row.dataset.id);
    const m = [thread.root, ...thread.replies].find((x) => x && x.id === id); if (!m) return;
    if (btn.dataset.tact === 'delete') {
      if (!btn.dataset.sure) { btn.dataset.sure = 1; btn.classList.add('danger-txt'); btn.title = 'Click again to delete'; setTimeout(() => { delete btn.dataset.sure; btn.classList.remove('danger-txt'); }, 3000); return; }
      send({ t: 'delete', messageId: id }); return;
    }
    const body = $('.body', row); if (!body) return;
    body.innerHTML = `<textarea class="t-edit">${esc(m.body)}</textarea><div class="t-edit-bar"><button class="btn btn-secondary btn-sm" data-te="cancel">Cancel</button><button class="btn btn-primary btn-sm" data-te="save">Save</button></div>`;
    const ta = $('textarea', body); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
    const save = () => { const v = ta.value.trim(); if (v && v !== m.body) send({ t: 'edit', messageId: id, body: v }); paintThread(); };
    ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); } if (e.key === 'Escape') { e.stopPropagation(); paintThread(); } };
    body.onclick = (e) => { const b = e.target.closest('[data-te]'); if (!b) return; b.dataset.te === 'save' ? save() : paintThread(); };
  }
  function paintThread({ scroll = false } = {}) {
    const el = $('#threadPanel'); if (!el) return;
    if (!thread) { el.classList.remove('open'); $('#app')?.classList.remove('thread-open'); return; }
    const c = channel(thread.channelId);
    const list = $('#tpList', el);
    const atBottom = !list || list.scrollHeight - list.scrollTop - list.clientHeight < 80;
    if (!$('#tpIn', el)) {
      el.innerHTML = `<div class="tp-head"><div><b>Thread</b><small id="tpWhere"></small></div><button class="icon-btn" id="tpClose" title="Close (Esc)">${icon('x', 16)}</button></div>
        <div class="tp-list" id="tpList"></div>
        <form class="tp-comp" id="tpForm"><textarea id="tpIn" rows="1" placeholder="Reply…"></textarea>
          <div class="th-bar"><label class="tp-also"><input type="checkbox" id="tpAlso"> Also send to <span id="tpCh"></span></label><button class="send ready" title="Send">${icon('send', 15)}</button></div></form>`;
      $('#tpClose', el).onclick = closeThread;
      el.addEventListener('click', (e) => { const b = e.target.closest('[data-tact]'); if (b) threadAction(b); });
      const inp = $('#tpIn', el);
      inp.oninput = () => { inp.style.height = 'auto'; inp.style.height = Math.min(160, inp.scrollHeight) + 'px'; };
      inp.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#tpForm', el).requestSubmit(); } if (e.key === 'Escape') closeThread(); };
      $('#tpForm', el).onsubmit = (e) => {
        e.preventDefault();
        const body = inp.value.trim(); if (!body || !thread) return;
        if (!send({ t: 'msg', channelId: thread.channelId, body, threadRoot: thread.rootId, alsoChannel: $('#tpAlso', el).checked, nonce: 'th' + Date.now() })) return toast('Reconnecting…');
        inp.value = ''; inp.style.height = 'auto'; $('#tpAlso', el).checked = false;
      };
    }
    $('#tpWhere', el).textContent = c ? (c.dm ? c.name : `#${c.name}`) : '';
    $('#tpCh', el).textContent = c ? (c.dm ? 'the chat' : `#${c.name}`) : 'the channel';
    const n = thread.replies.length;
    $('#tpList', el).innerHTML = (thread.root ? tMsgHTML(thread.root, true) : '') + `<div class="tp-count"><span>${n ? `${n} ${n === 1 ? 'reply' : 'replies'}` : 'No replies yet'}</span></div>`
      + thread.replies.map((m) => tMsgHTML(m)).join('');
    el.classList.add('open'); $('#app').classList.add('thread-open');
    const l = $('#tpList', el); if (scroll || atBottom) l.scrollTop = l.scrollHeight;
  }
  async function openThread(rootId) {
    const r = await api(`/api/messages/${rootId}/thread`).catch((x) => { toast(x.message); return null; });
    if (!r) return;
    thread = { rootId: r.root.id, channelId: r.root.channelId, root: r.root, replies: r.replies };
    if (!$('#threadPanel')) { const p = document.createElement('aside'); p.id = 'threadPanel'; p.className = 'thread-panel'; $('#app').appendChild(p); }
    paintThread({ scroll: true });
    setTimeout(() => $('#tpIn')?.focus(), 60);
  }
  function closeThread() { thread = null; paintThread(); }

  /** Called from onMessage. Returns true when the message is a thread-only reply (keep it out of the feed). */
  function onMessage(m) {
    const msg = m.message;
    if (!msg.threadRoot) return false;
    if (thread && thread.rootId === msg.threadRoot) {
      const i = m.nonce ? thread.replies.findIndex((x) => x.nonce === m.nonce) : -1;
      if (i < 0 && !thread.replies.some((x) => x.id === msg.id)) thread.replies.push(msg);
      paintThread({ scroll: msg.userId === S.me.id });
    }
    return !msg.alsoChannel;
  }
  function onEvent(m) {
    if (m.t === 'thread') {
      const root = (S.messages.get(m.channelId) || []).find((x) => x.id === m.rootId);
      if (root) { root.thread = m.thread; if (m.channelId === S.channel) renderFeed({ keep: true }); }
      if (thread && thread.root && thread.rootId === m.rootId) thread.root.thread = m.thread;
      return true;
    }
    if (m.t === 'channel.removed') {
      const had = S.channels.some((c) => c.id === m.channelId);
      if (m.teamId === S.team && had) { const c = channel(m.channelId); removeChannel(m.channelId); toast(`You no longer have access to #${c?.name || 'a channel'}`); }
      return true;
    }
    if (m.t === 'team') { applyTeam(m.team); return true; }
    if (m.t === 'badges') { applyBadges(m, m.teamId); return true; }
    if (m.t === 'team.removed') { if (S.teams.some((t) => t.id === m.teamId)) { const t = teamOf(m.teamId); dropTeam(m.teamId); toast(m.deleted ? `${t?.name || 'A workspace'} was deleted` : `You were removed from ${t?.name || 'a workspace'}`); } return true; }
    if (m.t === 'member.removed') { if (m.teamId === S.team) { S.members.delete(m.userId); typeof renderMembers === 'function' && renderMembers(); } return true; }
    if (m.t === 'role') {
      const u = m.teamId === S.team && S.members.get(m.userId); if (u) u.role = m.role;
      if (m.userId === S.me.id) { const t = teamOf(m.teamId); if (t) t.role = m.role; if (m.role !== 'member') toast(`You’re now a workspace ${m.role}`); }
      if (m.teamId === S.team) { renderFeed({ keep: true }); typeof renderMembers === 'function' && renderMembers(); }
      return true;
    }
    return false;
  }
  /** Keep the thread panel in sync with edits / deletes / reactions. */
  function onUpdate(m) {
    if (!thread) return;
    const all = [thread.root, ...thread.replies].filter(Boolean);
    const x = all.find((y) => y.id === m.messageId);
    if (m.t === 'msg.delete' && m.messageId === thread.rootId) { closeThread(); toast('That thread was deleted'); return; }
    if (!x) return;
    if (m.t === 'react') x.reactions = m.reactions;
    if (m.t === 'msg.edit') { x.body = m.body; x.editedAt = m.editedAt; }
    if (m.t === 'msg.delete') thread.replies = thread.replies.filter((y) => y.id !== m.messageId);
    paintThread();
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && thread && !$('#scrim.show')) closeThread(); });

  return { badgesHTML, canManage, isAdmin, chIcon, teamBadge, iconStudio, newChannel, channelSheet, teamSettings, discoverHTML, wireDiscover, upsertChannel,
    openThread, closeThread, onMessage, onEvent, onUpdate, threadSummaryHTML, threadRefHTML, get thread() { return thread; } };
})();
