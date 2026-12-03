// Transactional email (verification, password reset) through Resend's HTTP API.
// Turns on when RESEND_API_KEY is set; MAIL_FROM picks the sender ("Name <addr@domain>").
// Without a key, emails are printed to the server log instead, which is handy in development.

module.exports = function createMailer() {
  const KEY = process.env.RESEND_API_KEY || '';
  const FROM = process.env.MAIL_FROM || 'Hack Yap <noreply@hackyap.com>';
  const enabled = !!KEY;

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /** One-button email: heading, a line of text, a button, and the raw link as a fallback. */
  function layout({ heading, text, button, url, foot, footLink }) {
    const html = `<!doctype html><html><body style="margin:0;background:#000;padding:32px 12px;font-family:-apple-system,Segoe UI,Inter,Roboto,sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center">
<table role="presentation" width="100%" style="max-width:460px;background:#0a0a0a;border:1px solid #222;border-radius:18px" cellspacing="0" cellpadding="0"><tr><td style="padding:34px 30px">
<div style="font-weight:900;font-size:18px;color:#fff;letter-spacing:-.02em;margin-bottom:22px">Hack Yap</div>
<h1 style="margin:0 0 10px;font-size:22px;color:#f4f4f7">${esc(heading)}</h1>
<p style="margin:0 0 24px;font-size:15px;line-height:1.5;color:#a1a1aa">${esc(text)}</p>
<a href="${esc(url)}" style="display:inline-block;background:#f2f2f5;color:#000;text-decoration:none;font-weight:600;font-size:15px;padding:13px 22px;border-radius:12px">${esc(button)}</a>
<p style="margin:26px 0 0;font-size:12px;line-height:1.5;color:#71717a">Button not working? Paste this into your browser:<br><span style="color:#7ce4ff;word-break:break-all">${esc(url)}</span></p>
<p style="margin:18px 0 0;font-size:12px;color:#71717a">${esc(foot)}${footLink ? ` <a href="${esc(footLink.url)}" style="color:#a1a1aa">${esc(footLink.text)}</a>` : ''}</p>
</td></tr></table></td></tr></table></body></html>`;
    const plain = `${heading}\n\n${text}\n\n${button}: ${url}\n\n${foot}${footLink ? ` ${footLink.text}: ${footLink.url}` : ''}\n`;
    return { html, text: plain };
  }

  async function send(to, subject, body, headers) {
    if (!enabled) { console.log(`[mail disabled] to=${to} subject="${subject}"\n${body.text}`); return true; }
    try {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: FROM, to: [to], subject, html: body.html, text: body.text, ...(headers ? { headers } : {}) }),
        signal: AbortSignal.timeout(10000),
      });
      if (!r.ok) { console.error(`mail to ${to} failed: ${r.status} ${(await r.text()).slice(0, 200)}`); return false; }
      return true;
    } catch (e) { console.error(`mail to ${to} failed: ${e.message}`); return false; }
  }

  return {
    enabled,
    /** "X pinged you" style alert. `unsub` = one-click unsubscribe URL (also sent as List-Unsubscribe). */
    notify: (to, { subject, heading, text, url, unsub }) => send(to, subject, layout({
      heading, text, button: 'Open Hack Yap', url,
      foot: 'You get this because you weren’t online.', footLink: { text: 'Turn these emails off', url: unsub },
    }), { 'List-Unsubscribe': `<${unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }),
    verify: (to, url) => send(to, 'Confirm your email for Hack Yap', layout({
      heading: 'Confirm your email', text: 'Tap the button to confirm this is your email address. The link works for 24 hours.',
      button: 'Confirm email', url, foot: 'If you didn’t sign up for Hack Yap, you can ignore this email.',
    })),
    reset: (to, url) => send(to, 'Reset your Hack Yap password', layout({
      heading: 'Reset your password', text: 'Someone (hopefully you) asked to reset your Hack Yap password. The link works for 1 hour and can be used once.',
      button: 'Choose a new password', url, foot: 'If you didn’t ask for this, ignore this email. Your password stays the same.',
    })),
  };
};
