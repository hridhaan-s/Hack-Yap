/* Hack Yap — Threads inbox, Files & links, emoji picker and markdown shortcuts. Globals from app.js. */
const Lay = (() => {
  // ------------------------------------------------------------------ files & links
  async function filesSheet(c) {
    const r = await api(`/api/channels/${c.id}/files`).catch((x) => { toast(x.message); return null; });
    if (!r) return;
    let tab = r.files.length || !r.links.length ? 'files' : 'links';
    const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
    const draw = (el) => {
      el.innerHTML = `<div class="cs-head"><div class="cs-ico">${icon('file', 24)}</div><div><h3>Files &amp; links</h3><p class="sub">${c.dm ? esc(c.name) : '#' + esc(c.name)} · ${r.files.length} files · ${r.links.length} links</p></div><button class="icon-btn" data-close style="margin-left:auto">${icon('x', 16)}</button></div>
        <div class="seg cs-tabs"><button data-t="files" class="${tab === 'files' ? 'on' : ''}">Files</button><button data-t="links" class="${tab === 'links' ? 'on' : ''}">Links</button></div>
        <div class="fl-list">${tab === 'files'
          ? r.files.map((f) => `<a class="fl-it" href="${esc(f.url)}" target="_blank" rel="noopener">
              ${/^image\//.test(f.type || f.mime || '') ? `<img src="${esc(f.url)}" alt="" loading="lazy">` : `<span class="fl-ic">${icon('file', 18)}</span>`}
              <span class="fl-txt"><b>${esc(f.name)}</b><small>${esc(user(f.userId).name)} · ${new Date(f.at).toLocaleDateString([], { month: 'short', day: 'numeric' })}${f.size ? ' · ' + fmtSize(f.size) : ''}</small></span>
              <button class="icon-btn" data-jump="${f.messageId}" title="Show in chat">${icon('chat', 15)}</button></a>`).join('') || '<div class="empty">No files shared here yet. Paste a screenshot or drop a file in the chat.</div>'
          : r.links.map((l) => `<a class="fl-it" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">
              <span class="fl-ic"><img src="https://icons.duckduckgo.com/ip3/${esc(host(l.url))}.ico" alt="" onerror="this.style.display='none'"></span>
              <span class="fl-txt"><b>${esc(host(l.url))}</b><small>${esc(l.url.slice(0, 80))}</small></span>
              <button class="icon-btn" data-jump="${l.messageId}" title="Show in chat">${icon('chat', 15)}</button></a>`).join('') || '<div class="empty">No links shared here yet.</div>'}</div>`;
      $$('[data-close]', el).forEach((b) => b.onclick = closeScrim);
      $$('[data-t]', el).forEach((b) => b.onclick = () => { tab = b.dataset.t; draw(el); });
      $$('[data-jump]', el).forEach((b) => b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); closeScrim(); Social.jump({ read: true, channelId: c.id, messageId: Number(b.dataset.jump), dm: !!c.dm }); });
    };
    sheet('', (el) => { el.classList.add('cs-sheet'); draw(el); });
  }

  // ------------------------------------------------------------------ threads inbox
  async function threadsSheet() {
    const r = await api('/api/threads').catch((x) => { toast(x.message); return null; });
    if (!r) return;
    const ago = (t) => { const s = (Date.now() + S.offset - t) / 1000; return s < 60 ? 'now' : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`; };
    const line = (m) => { const u = user(m.userId); return `<div class="ti-msg">${avatar(u)}<div><b>${esc(u.name)}</b> <time>${timeOf(m.at)}</time><div class="ti-body">${esc((m.body || 'Attachment').slice(0, 220))}</div></div></div>`; };
    sheet(`<div class="cs-head"><div class="cs-ico">${icon('thread', 24)}</div><div><h3>Threads</h3><p class="sub">Conversations you started or replied to</p></div><button class="icon-btn" data-close style="margin-left:auto">${icon('x', 16)}</button></div>
      <div class="ti-list">${r.threads.map((t) => `<button class="ti" data-root="${t.root.id}" data-ch="${t.root.channelId}" data-team="${t.teamId || ''}">
        <div class="ti-where">${t.dm ? icon('chat', 12) + ' Direct message' : `# ${esc(t.channelName || '')}`}<span>${ago(t.lastAt)}</span></div>
        ${line(t.root)}${t.root.thread && t.root.thread.count > t.last.length ? `<div class="ti-more">${t.root.thread.count - t.last.length} more ${t.root.thread.count - t.last.length === 1 ? 'reply' : 'replies'}</div>` : ''}
        <div class="ti-replies">${t.last.map(line).join('')}</div>
        <div class="ti-reply">${icon('reply', 13)} Reply…</div></button>`).join('') || `<div class="empty">No threads yet. Hover a message and hit ${icon('thread', 13)} to start one.</div>`}</div>`, (el) => {
      el.classList.add('cs-sheet', 'ti-sheet');
      $$('[data-root]', el).forEach((b) => b.onclick = async () => {
        closeScrim();
        const team = Number(b.dataset.team);
        if (team && team !== S.team) await openTeam(team);
        if (Number(b.dataset.ch) !== S.channel && channel(Number(b.dataset.ch))) await openChannel(Number(b.dataset.ch));
        Spaces.openThread(Number(b.dataset.root));
      });
    });
  }

  // ------------------------------------------------------------------ composer: formatting toolbar + emoji
  const FMT = [
    ['bold', 'B', 'Bold (Ctrl B)', ['**', '**']], ['italic', 'I', 'Italic (Ctrl I)', ['_', '_']], ['strike', 'S', 'Strikethrough (Ctrl Shift X)', ['~~', '~~']],
    ['sep'], ['link', 'link', 'Link (Ctrl Shift U)', null], ['ol', 'ol', 'Numbered list', null], ['ul', 'ul', 'Bulleted list', null], ['sep'],
    ['quote', 'quote', 'Quote', null], ['code', 'code', 'Code (Ctrl E)', ['`', '`']], ['block', 'block', 'Code block (Ctrl Shift C)', ['```\n', '\n```']],
  ];
  function applyFmt(k) {
    const input = $('#input'); if (!input) return;
    const a = input.selectionStart, b = input.selectionEnd, v = input.value, sel = v.slice(a, b);
    const spec = FMT.find((f) => f[0] === k);
    let out, ca, cb;
    if (spec && spec[3]) {
      const [l, r] = spec[3];
      out = l + (sel || '') + r; ca = a + l.length; cb = ca + sel.length;
    } else if (k === 'link') {
      const url = /^https?:\/\//.test(sel) ? sel : '';
      out = url ? `<${url}>` : `[${sel || 'text'}](https://)`; ca = url ? a + out.length : a + out.length - 9; cb = url ? ca : a + out.length - 1;
      if (!url && !sel) { ca = a + 1; cb = a + 5; }
    } else {
      const ls = v.lastIndexOf('\n', a - 1) + 1;
      const block = v.slice(ls, b).split('\n');
      const pre = k === 'quote' ? () => '> ' : k === 'ul' ? () => '- ' : (i) => `${i + 1}. `;
      out = block.map((ln, i) => pre(i) + ln).join('\n');
      input.setRangeText(out, ls, b, 'end'); input.dispatchEvent(new Event('input')); input.focus(); return;
    }
    input.setRangeText(out, a, b, 'end');
    input.setSelectionRange(ca, cb); input.dispatchEvent(new Event('input')); input.focus();
  }
  /** Ctrl B / I / E, Ctrl Shift X / C / U: markdown shortcuts in the composer. */
  function bindShortcuts() {
    $('#input')?.addEventListener('keydown', (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase(), map = { b: 'bold', i: 'italic', e: 'code' };
      if (!e.shiftKey && map[k]) { e.preventDefault(); applyFmt(map[k]); }
      if (e.shiftKey && k === 'x') { e.preventDefault(); applyFmt('strike'); }
      if (e.shiftKey && k === 'c') { e.preventDefault(); applyFmt('block'); }
      if (e.shiftKey && k === 'u') { e.preventDefault(); applyFmt('link'); }
    });
  }
  function insert(text) {
    const i = $('#input'); i.focus();
    i.setRangeText(text, i.selectionStart, i.selectionEnd, 'end'); i.dispatchEvent(new Event('input'));
  }

  const EMO = {
    'Frequent': '👍 🔥 😂 ✅ 🙏 🚀 💯 👀 ❤️ 🎉 😭 🫡 🤝 💀 🥲 😎'.split(' '),
    'Smileys': '😀 😃 😄 😁 😆 🥹 😅 🤣 🙂 😉 😊 😇 🥰 😍 🤩 😘 😋 😛 😜 🤪 🤨 🧐 🤓 😏 😒 🙄 😬 😮‍💨 😌 😔 😴 🤯 🥳 😤 😡 🤬 😱 😨 🫠 🤔 🫢 🤫 🤐 😶 😐 🙃 🫥 🥺 😢'.split(' '),
    'Hands': '👋 🤚 ✋ 🖖 👌 🤌 🤏 ✌️ 🤞 🫰 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ 👍 👎 ✊ 👊 👏 🙌 🫶 👐 🤲 💪 🦾 ✍️'.split(' '),
    'Hacker': '💻 🖥️ ⌨️ 🖱️ 💾 🧠 🐛 🛠️ ⚙️ 🔧 🔒 🔓 🔑 🛰️ 📡 🤖 👾 🎮 🕹️ 🧪 🔬 📦 🗂️ 📈 📉 🧾 ⚡ 🔋 🌐 🧬 ☕ 🍕 🌙 ⏳ 🏴‍☠️'.split(' '),
    'Symbols': '✨ 💥 💫 ⭐ 🌟 💡 ⚠️ ❌ ⭕ ❓ ❗ 💬 💭 🗯️ 🔔 📌 📎 🏆 🥇 🎯 🎵 🎧 🎤 🎨 🧩 ♻️ 🆗 🆒 🆕 🔝'.split(' '),
  };
  const recent = () => store.get('emo.recent', []);
  function emojiPicker(anchor, onPick) {
    const cats = { 'Recent': recent(), ...EMO };
    const m = popMenu(anchor, `<div class="emo-pick"><div class="emo-tabs">${Object.keys(cats).filter((k) => cats[k].length).map((k, i) => `<button data-cat="${k}" class="${i === 0 ? 'on' : ''}" title="${k}">${icon(({ Recent: 'clock', Frequent: 'star', Smileys: 'smile', Hands: 'hand', Hacker: 'terminal', Symbols: 'sparkle' })[k] || 'smile', 16)}</button>`).join('')}</div>
      <div class="emo-grid">${Object.entries(cats).filter(([, v]) => v.length).map(([k, v]) => `<div class="emo-cat" id="emo-${k}">${esc(k)}</div>${v.map((e) => `<button data-emo="${esc(e)}">${esc(e)}</button>`).join('')}`).join('')}</div></div>`, 'above');
    m.classList.add('emo-menu');
    const r = anchor.getBoundingClientRect();
    m.style.top = Math.max(8, r.top - m.offsetHeight - 8) + 'px';
    m.style.left = Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8)) + 'px';
    m.onclick = (e) => {
      const c = e.target.closest('[data-cat]');
      if (c) { $$('[data-cat]', m).forEach((x) => x.classList.toggle('on', x === c)); $(`#emo-${c.dataset.cat}`, m)?.scrollIntoView({ block: 'start' }); return; }
      const b = e.target.closest('[data-emo]'); if (!b) return;
      const em = b.dataset.emo;
      store.set('emo.recent', [em, ...recent().filter((x) => x !== em)].slice(0, 16));
      onPick(em);
      if (!e.shiftKey) m.remove();
    };
  }

  return { threadsSheet, filesSheet, emojiPicker, applyFmt, bindShortcuts };
})();
