/* Hack Yap — account: sign-in methods (email/password, Google, GitHub), email confirmation, sessions.
   Globals from app.js: $, $$, esc, icon, api, toast, sheet, closeScrim. Server side lives in auth.js. */
const Account = (() => {
  const GOOGLE = '<svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.2-.1-2.3-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.2-.1-2.3-.4-3.5z"/></svg>';

  function row(iconHtml, title, sub, action) {
    return `<div class="acct-row"><span class="acct-ic">${iconHtml}</span><div class="acct-txt"><b>${title}</b><small>${sub}</small></div><div class="acct-act">${action}</div></div>`;
  }

  async function open() {
    let a;
    try { a = await api('/api/auth/account'); } catch (x) { toast(x.message); return; }
    const emailSub = a.emailVerified ? `${esc(a.email)} · <span class="acct-ok">confirmed</span>` : `${esc(a.email)} · <span class="acct-warn">not confirmed</span>`;
    const emailAct = a.emailVerified || !a.mail ? '' : `<button class="btn btn-secondary btn-sm" data-act="resend">Resend link</button>`;
    const pwSub = a.hasPassword ? 'You can sign in with your email and password.' : 'No password yet. You sign in with Google or GitHub.';
    const pwAct = `<button class="btn btn-secondary btn-sm" data-act="pw">${a.hasPassword ? 'Change' : 'Set password'}</button>`;
    const prov = (key, name, ic, info, detail) => {
      if (!info.enabled && !info.linked) return '';
      const act = info.linked
        ? `<button class="btn btn-secondary btn-sm" data-unlink="${key}">Unlink</button>`
        : `<a class="btn btn-secondary btn-sm" href="/auth/${key}?mode=link">Link</a>`;
      return row(ic, name, info.linked ? `Linked${detail ? ' · ' + esc(detail) : ''}` : `Sign in with ${name} too`, act);
    };
    sheet(`<h3>${icon('lock', 18)} Sign-in &amp; security</h3><p class="sub">How you get into Hack Yap.</p>
      <div class="acct">
        ${row(icon('at', 18), 'Email', emailSub, emailAct)}
        ${row(icon('lock', 18), 'Password', pwSub, pwAct)}
        ${prov('google', 'Google', GOOGLE, a.google, a.google.email)}
        ${prov('github', 'GitHub', icon('github', 18), a.github, a.github.login && '@' + a.github.login)}
      </div>
      ${a.mail ? `<div class="acct-notify"><b>Email me when I’m away and someone…</b>
        <label class="pf-check"><input type="checkbox" id="nPing" ${a.notify.pings ? 'checked' : ''}> pings me</label>
        <label class="pf-check"><input type="checkbox" id="nMention" ${a.notify.mentions ? 'checked' : ''}> @mentions me</label>
        ${a.emailVerified ? '' : '<small>Confirm your email first. We only send these to confirmed addresses.</small>'}</div>` : ''}
      <div id="pwBox"></div>
      <div class="err" id="err"></div>
      <div class="row"><button type="button" class="btn btn-secondary" id="others">Sign out other devices</button><button type="button" class="btn btn-primary" data-close>Done</button></div>`, (el) => {
      const err = $('#err', el);
      $('[data-act="resend"]', el)?.addEventListener('click', async (e) => {
        e.target.disabled = true;
        try { await api('/api/auth/verify/resend', { method: 'POST' }); toast(`Sent. Check ${a.email}`); } catch (x) { err.textContent = x.message; e.target.disabled = false; }
      });
      $$('[data-unlink]', el).forEach((b) => b.onclick = async () => {
        const which = b.dataset.unlink;
        if (!confirm(`Unlink ${which === 'google' ? 'Google' : 'GitHub'}? You won’t be able to sign in with it any more.`)) return;
        try { await api('/api/auth/unlink', { method: 'POST', body: { provider: which } }); toast('Unlinked'); closeScrim(); open(); } catch (x) { err.textContent = x.message; }
      });
      $$('#nPing, #nMention', el).forEach((cb) => cb.onchange = async () => {
        try {
          await api('/api/auth/prefs', { method: 'POST', body: { emailPings: $('#nPing', el).checked, emailMentions: $('#nMention', el).checked } });
          toast('Saved');
        } catch (x) { err.textContent = x.message; }
      });
      $('#others', el).onclick = async () => {
        try { await api('/api/auth/signout-others', { method: 'POST' }); toast('Signed out everywhere else'); } catch (x) { err.textContent = x.message; }
      };
      $('[data-act="pw"]', el).onclick = () => {
        $('#pwBox', el).innerHTML = `<form id="pwf" class="acct-pw">
          ${a.hasPassword ? '<div class="field"><label>Current password</label><input class="input" id="cur" type="password" autocomplete="current-password" required></div>' : ''}
          <div class="field"><label>New password</label><input class="input" id="nw" type="password" autocomplete="new-password" minlength="8" required></div>
          <div class="row"><button class="btn btn-primary" id="pwGo">Save password</button></div></form>`;
        $('#pwBox input', el).focus();
        $('#pwf', el).onsubmit = async (e) => {
          e.preventDefault();
          err.textContent = '';
          try {
            await api('/api/auth/password', { method: 'POST', body: { current: $('#cur', el)?.value || '', password: $('#nw', el).value } });
            toast('Password saved. Other devices were signed out.'); closeScrim();
          } catch (x) { err.textContent = x.message; }
        };
      };
    });
  }

  /** On app start: toasts for ?auth=… results, and a gentle nudge if the email isn't confirmed yet. */
  async function boot(qs) {
    const P = { google: 'Google', github: 'GitHub' }[qs.get('p')] || 'Account';
    const code = qs.get('auth');
    if (code === 'linked') toast(`${P} linked ✓`);
    if (code === 'taken') toast(`That ${P} account is linked to someone else`, 4000);
    if (code === 'verified') toast('Email confirmed ✓');
    try {
      const a = await api('/api/auth/account');
      const key = 'freq.verifyNag', last = Number(localStorage.getItem(key) || 0);
      if (!a.emailVerified && a.mail && !S.me?.guest && code !== 'verified' && Date.now() - last > 24 * 3600e3) {
        localStorage.setItem(key, String(Date.now()));
        setTimeout(() => toast(`Confirm your email: we sent a link to ${a.email}. Resend it from Sign-in & security.`, 6000), 1500);
      }
    } catch {}
  }

  return { open, boot };
})();
