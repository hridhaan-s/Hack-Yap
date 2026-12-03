const WebSocket = require('ws');
const B = process.env.FREQ_URL || 'http://localhost:4100';
const rnd = Math.random().toString(36).slice(2, 7);
async function call(path, body, cookie, method) {
  const r = await fetch(B + path, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => ({})), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
function sock(cookie) {
  return new Promise((res) => {
    const ws = new WebSocket((process.env.FREQ_URL || 'http://localhost:4100').replace(/^http/, 'ws') + '/ws', { headers: { cookie } });
    ws.inbox = [];
    ws.on('message', (d) => ws.inbox.push(JSON.parse(d)));
    ws.on('open', () => res(ws));
  });
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const find = (ws, t, f = () => true) => ws.inbox.find((m) => m.t === t && f(m));
(async () => {
  for (const p of ['/', '/signup', '/login', '/app', '/css/base.css', '/js/app.js', '/favicon.svg']) {
    const r = await fetch(B + p); ok(r.status === 200, `GET ${p} → ${r.status}`);
  }
  ok((await fetch(B + '/../server.js')).status !== 200, 'path traversal blocked');
  const a = await call('/api/signup', { email: `a${rnd}@x.io`, password: 'hunter2hunter2', name: 'Ada Test', handle: `ada${rnd}` });
  ok(a.status === 200 && a.cookie.startsWith('freq_session='), 'signup A sets cookie');
  const dup = await call('/api/signup', { email: `a${rnd}@x.io`, password: 'hunter2hunter2', name: 'X', handle: `zz${rnd}` });
  ok(dup.status === 409, 'duplicate email rejected');
  ok((await call('/api/signup', { email: `q${rnd}@x.io`, password: 'short', name: 'X', handle: `qq${rnd}` })).status === 400, 'short password rejected');
  ok((await call(`/api/handle?h=ada${rnd}`)).json.available === false, 'handle check: taken');
  const b = await call('/api/signup', { email: `b${rnd}@x.io`, password: 'hunter2hunter2', name: 'Bob Test', handle: `bob${rnd}` });
  const t = await call('/api/teams', { name: 'Test Team' }, a.cookie);
  ok(t.status === 200 && t.json.teamId, 'A creates team');
  const meA = await call('/api/me', null, a.cookie);
  const invite = meA.json.teams[0].invite;
  ok(!!invite, 'invite code present');
  ok((await call(`/api/invite?code=${invite}`)).json.name === 'Test Team', 'invite preview works without login');
  const j = await call('/api/teams/join', { code: `http://localhost:4100/join/${invite}` }, b.cookie);
  ok(j.status === 200, 'B joins via full invite link');
  const login = await call('/api/login', { email: `bob${rnd}`, password: 'hunter2hunter2' });
  ok(login.status === 200, 'login by handle');
  ok((await call('/api/login', { email: `bob${rnd}`, password: 'wrongwrong' })).status === 401, 'wrong password rejected');
  const team = await call(`/api/teams/${t.json.teamId}`, null, a.cookie);
  ok(team.json.channels.length === 3, 'team has 3 default channels');
  const general = team.json.channels[0].id;
  ok((await call(`/api/channels/${general}/messages`, null, 'freq_session=nope')).status === 401, 'messages need auth');

  const wa = await sock(a.cookie), wb = await sock(b.cookie);
  await wait(200);
  ok(find(wa, 'hello') && find(wb, 'hello'), 'both sockets get hello');
  ok(find(wa, 'presence', (m) => m.online), 'A sees B come online');
  wa.send(JSON.stringify({ t: 'typing', channelId: general }));
  wa.send(JSON.stringify({ t: 'msg', channelId: general, body: 'hello **world** ```js\nconsole.log(1)\n```', nonce: 'n1' }));
  await wait(200);
  ok(find(wb, 'typing'), 'B sees typing');
  const msg = find(wb, 'msg');
  ok(msg && msg.message.body.includes('world'), 'B receives message');
  ok(find(wa, 'msg', (m) => m.nonce === 'n1'), 'A gets echo with nonce');
  wb.send(JSON.stringify({ t: 'react', messageId: msg.message.id, emoji: '🔥' }));
  await wait(150);
  const r = find(wa, 'react');
  ok(r && r.reactions['🔥'] && r.reactions['🔥'].length === 1, 'reaction broadcast');
  const hist = await call(`/api/channels/${general}/messages`, null, b.cookie);
  ok(hist.json.messages.length === 1 && hist.json.messages[0].reactions['🔥'], 'history includes message + reaction');

  // calls
  wa.send(JSON.stringify({ t: 'call.join', channelId: general }));
  await wait(120);
  wb.send(JSON.stringify({ t: 'call.join', channelId: general }));
  await wait(150);
  const peers = find(wb, 'call.peers');
  ok(peers && peers.peers.length === 1, 'B gets A as call peer');
  wb.send(JSON.stringify({ t: 'call.signal', to: peers.peers[0], data: { description: { type: 'offer', sdp: 'x' } } }));
  await wait(120);
  ok(find(wa, 'call.signal', (m) => m.data.description.type === 'offer'), 'signal relayed B → A');
  const cs = wa.inbox.filter((m) => m.t === 'call.state').pop();
  ok(cs && cs.members.length === 2, 'call state shows 2 members');
  wb.send(JSON.stringify({ t: 'call.leave' }));
  await wait(120);
  ok(find(wa, 'call.left'), 'leave broadcast');

  // frequency (music rooms) — no yt-dlp needed for these
  const track = { id: 'yt:dQw4w9WgXcQ', src: 'youtube', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'Test Song', artist: 'Tester', duration: 213, art: '' };
  wa.send(JSON.stringify({ t: 'fm.tune', key: 'me' }));
  await wait(150);
  wa.send(JSON.stringify({ t: 'fm.play', key: 'me', track }));
  await wait(200);
  const st = wa.inbox.filter((m) => m.t === 'fm.state').pop();
  ok(st && st.state.current && st.state.current.id === track.id && !st.state.paused, 'own frequency plays track');
  ok(wb.inbox.some((m) => m.t === 'fm.onair' && m.room.current && m.room.current.id === track.id), 'teammate sees A on air');
  wb.send(JSON.stringify({ t: 'fm.tune', key: st.state.key }));
  await wait(200);
  const sb = wb.inbox.filter((m) => m.t === 'fm.state').pop();
  ok(sb && sb.state.current.id === track.id && sb.state.listeners.length === 2, 'B tunes into A’s frequency');
  wb.send(JSON.stringify({ t: 'fm.ctl', action: 'rate', rate: 1.25 }));
  await wait(150);
  ok(wa.inbox.filter((m) => m.t === 'fm.state').pop().state.rate === 1.25, 'speed change syncs to everyone');
  wb.send(JSON.stringify({ t: 'fm.play', key: st.state.key, track: { ...track, url: 'http://169.254.169.254/' } }));
  await wait(150);
  ok(wa.inbox.filter((m) => m.t === 'fm.state').pop().state.current.url === track.url, 'track with forged URL rejected');
  const like = await call('/api/fm/like', { track }, b.cookie);
  ok(like.json.liked === true, 'like a track');
  const lib = await call('/api/fm/library', null, b.cookie);
  ok(lib.json.likes.length === 1 && lib.json.history.length >= 1, 'library has like + history');
  const bad = await call('/api/fm/search?q=' + encodeURIComponent('http://169.254.169.254/latest'), null, b.cookie);
  ok(bad.status !== 200 || !bad.json.results?.length, 'search refuses non-music links');

  // outsider cannot post
  const c = await call('/api/signup', { email: `c${rnd}@x.io`, password: 'hunter2hunter2', name: 'Eve', handle: `eve${rnd}` });
  const wc = await sock(c.cookie);
  wc.send(JSON.stringify({ t: 'msg', channelId: general, body: 'intruder', nonce: 'z' }));
  await wait(200);
  ok(!wb.inbox.some((m) => m.t === 'msg' && m.message.body === 'intruder'), 'non-member cannot post');
  ok((await call(`/api/channels/${general}/messages`, null, c.cookie)).status === 403, 'non-member cannot read');
  // ---- DMs
  const dm = await call('/api/dms', { userId: meA.json.user.id }, b.cookie);
  ok(dm.status === 200 && dm.json.dm.members.length === 2, 'B opens a DM with A');
  await wait(150);
  ok(wa.inbox.some((x) => x.t === 'dm' && x.dm.id === dm.json.dm.id), 'A is told about the new DM');
  const again = await call('/api/dms', { userId: meA.json.user.id }, b.cookie);
  ok(again.json.dm.id === dm.json.dm.id, 'opening the same DM again reuses it');
  wb.send(JSON.stringify({ t: 'msg', channelId: dm.json.dm.id, body: 'psst', nonce: 'd1' }));
  await wait(200);
  ok(wa.inbox.some((x) => x.t === 'msg' && x.dm && x.message.body === 'psst'), 'A receives the DM');
  ok(!wc.inbox.some((x) => x.t === 'msg' && x.message.body === 'psst'), 'outsider does not receive the DM');
  ok((await call(`/api/channels/${dm.json.dm.id}/messages`, null, c.cookie)).status === 403, 'outsider cannot read the DM');
  ok((await call('/api/dms', { userId: meA.json.user.id }, c.cookie)).status === 403, 'cannot DM someone outside your teams');
  const list = await call('/api/dms', null, a.cookie);
  ok(list.json.dms[0].unread === 1 && list.json.dms[0].last.body === 'psst', 'DM list shows unread + last message');
  await call(`/api/channels/${dm.json.dm.id}/read`, {}, a.cookie);
  ok((await call('/api/dms', null, a.cookie)).json.dms[0].unread === 0, 'mark read clears unread');
  const teamCh = await call(`/api/teams/${t.json.teamId}`, null, a.cookie);
  ok(!teamCh.json.channels.some((x) => x.id === dm.json.dm.id), 'DMs never show up as team channels');

  // ---- uploads + attachments + avatars
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
  const up = await fetch(B + '/api/upload', { method: 'POST', headers: { cookie: a.cookie, 'Content-Type': 'image/png', 'X-Filename': 'shot.png', 'X-Width': '1', 'X-Height': '1' }, body: png });
  const upj = await up.json();
  ok(up.status === 200 && /^\/files\/[a-f0-9]{32}\//.test(upj.url), 'upload a screenshot');
  const got = await fetch(B + upj.url);
  ok(got.status === 200 && got.headers.get('content-type') === 'image/png' && /inline/.test(got.headers.get('content-disposition')), 'image served inline');
  const evil = await (await fetch(B + '/api/upload', { method: 'POST', headers: { cookie: a.cookie, 'Content-Type': 'text/html', 'X-Filename': 'x.html' }, body: '<script>alert(1)</script>' })).json();
  const ev = await fetch(B + evil.url);
  ok(ev.headers.get('content-type') === 'application/octet-stream' && /attachment/.test(ev.headers.get('content-disposition')), 'HTML uploads download instead of rendering');
  ok((await fetch(B + '/api/upload', { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: png })).status === 401, 'upload needs login');
  wa.send(JSON.stringify({ t: 'msg', channelId: general, body: '', files: [upj.id], nonce: 'f1' }));
  await wait(200);
  const fm = wb.inbox.find((x) => x.t === 'msg' && x.message.files && x.message.files.length);
  ok(fm && fm.message.files[0].url === upj.url, 'attachment-only message delivered');
  wb.send(JSON.stringify({ t: 'msg', channelId: general, body: 'steal', files: [upj.id], nonce: 'f2' }));
  await wait(200);
  const stolen = wa.inbox.filter((x) => x.t === 'msg' && x.message.body === 'steal').pop();
  ok(stolen && stolen.message.files.length === 0, 'cannot attach someone else’s upload');
  const av = await call('/api/me', { avatarUpload: upj.id }, a.cookie, 'PATCH');
  ok(av.status === 200 && av.json.user.avatar === upj.url, 'set an uploaded profile picture');
  const keep = await call('/api/me', { bio: 'hi', github: '', useGithubAvatar: false }, a.cookie, 'PATCH');
  ok(keep.json.user.avatar === upj.url, 'saving profile keeps custom picture');

  // ---- notifications: mentions, reactions, pings
  const bHandle = (await call('/api/me', null, b.cookie)).json.user.handle;
  wa.send(JSON.stringify({ t: 'msg', channelId: general, body: `hey @${bHandle} check this`, nonce: 'n-m' }));
  await wait(250);
  ok(wb.inbox.some((x) => x.t === 'notif' && x.n.kind === 'mention' && x.n.body.includes('check this')), 'mention → live notification');
  ok(!wc.inbox.some((x) => x.t === 'notif' && x.n.kind === 'mention'), 'outsider gets no mention');
  wa.send(JSON.stringify({ t: 'msg', channelId: general, body: 'standup in 5 @channel', nonce: 'n-c' }));
  await wait(250);
  ok(wb.inbox.filter((x) => x.t === 'notif' && x.n.kind === 'mention').length === 2, '@channel notifies the team');
  const mine = wa.inbox.filter((x) => x.t === 'msg' && x.message.userId === meA.json.user.id).pop();
  wb.send(JSON.stringify({ t: 'react', messageId: mine.message.id, emoji: '🔥' }));
  await wait(250);
  ok(wa.inbox.some((x) => x.t === 'notif' && x.n.kind === 'reaction' && x.n.body.startsWith('🔥')), 'reaction → notification for the author');
  wb.send(JSON.stringify({ t: 'ping', userId: meA.json.user.id, note: 'you up?' }));
  await wait(200);
  ok(wa.inbox.some((x) => x.t === 'notif' && x.n.kind === 'ping' && x.n.body === 'you up?'), 'ping arrives');
  wb.send(JSON.stringify({ t: 'ping', userId: meA.json.user.id }));
  await wait(200);
  ok(wa.inbox.filter((x) => x.t === 'notif' && x.n.kind === 'ping').length === 1, 'ping spam is rate-limited');
  const cId = (await call('/api/me', null, c.cookie)).json.user.id;
  wb.send(JSON.stringify({ t: 'ping', userId: cId }));
  await wait(150);
  ok(!wc.inbox.some((x) => x.t === 'notif' && x.n.kind === 'ping'), 'cannot ping someone outside your teams');
  const nl = await call('/api/notifications', null, a.cookie);
  ok(nl.json.unread >= 2 && nl.json.items[0].actor.handle === bHandle, 'notification list + unread count');
  ok((await call('/api/notifications/read', {}, a.cookie)).json.unread === 0, 'mark all read');

  // ---- stories (24 h status)
  const st1 = await call('/api/stories', { kind: 'text', text: 'shipping at 3am', bg: 'grape' }, a.cookie);
  ok(st1.status === 200 && st1.json.story.kind === 'text', 'post a text status');
  ok((await call('/api/stories', { kind: 'image', uploadId: evil.id }, a.cookie)).status === 400, 'non-image upload rejected as photo status');
  ok((await call('/api/stories', { kind: 'image', uploadId: upj.id }, a.cookie)).status === 200, 'post a photo status');
  const fb = await call('/api/stories', null, b.cookie);
  const aFeed = fb.json.feed.find((f) => f.user.id === meA.json.user.id);
  ok(aFeed && aFeed.stories.length === 2 && !aFeed.allViewed, 'teammate sees unviewed status');
  ok(!(await call('/api/stories', null, c.cookie)).json.feed.some((f) => f.user.id === meA.json.user.id), 'outsider cannot see status');
  ok((await call(`/api/stories/${st1.json.story.id}/view`, {}, c.cookie)).status === 404, 'outsider cannot view by id');
  await call(`/api/stories/${st1.json.story.id}/view`, {}, b.cookie);
  const views = await call(`/api/stories/${st1.json.story.id}/viewers`, null, a.cookie);
  ok(views.json.viewers.length === 1 && views.json.viewers[0].user.handle === bHandle, 'poster sees who viewed');
  ok((await call(`/api/stories/${st1.json.story.id}/viewers`, null, b.cookie)).status === 403, 'viewers list is private');
  ok((await call(`/api/stories/${st1.json.story.id}`, null, b.cookie, 'DELETE')).status === 403, 'cannot delete someone else’s status');
  ok((await call(`/api/stories/${st1.json.story.id}`, null, a.cookie, 'DELETE')).status === 200, 'delete own status');

  // ---- message options: reply, edit, delete, pin, save, mark unread
  wa.send(JSON.stringify({ t: 'msg', channelId: general, body: 'original thought', nonce: 'o1' }));
  await wait(200);
  const orig = wb.inbox.filter((x) => x.t === 'msg' && x.message.body === 'original thought').pop().message;
  wb.send(JSON.stringify({ t: 'msg', channelId: general, body: 'replying here', replyTo: orig.id, nonce: 'r1' }));
  await wait(200);
  const rep = wa.inbox.filter((x) => x.t === 'msg' && x.message.body === 'replying here').pop();
  ok(rep && rep.message.replyTo && rep.message.replyTo.id === orig.id, 'reply carries a quote of the original');
  ok(wa.inbox.some((x) => x.t === 'notif' && x.n.body.startsWith('Replied: ')), 'author is notified about the reply');
  wb.send(JSON.stringify({ t: 'edit', messageId: orig.id, body: 'hijacked' }));
  await wait(150);
  ok(!wa.inbox.some((x) => x.t === 'msg.edit' && x.messageId === orig.id), 'cannot edit someone else’s message');
  wa.send(JSON.stringify({ t: 'edit', messageId: orig.id, body: 'refined thought' }));
  await wait(150);
  ok(wb.inbox.some((x) => x.t === 'msg.edit' && x.messageId === orig.id && x.body === 'refined thought' && x.editedAt), 'edit broadcast with edited time');
  wb.send(JSON.stringify({ t: 'pin', messageId: orig.id }));
  await wait(150);
  ok(wa.inbox.some((x) => x.t === 'msg.pin' && x.messageId === orig.id && x.pinnedBy), 'pin broadcast');
  ok((await call(`/api/channels/${general}/pins`, null, a.cookie)).json.pins.some((x) => x.id === orig.id), 'pinned list');
  ok((await call(`/api/channels/${general}/pins`, null, c.cookie)).status === 403, 'outsider cannot read pins');
  ok((await call('/api/saved', { messageId: orig.id }, b.cookie)).json.saved === true, 'save a message');
  ok((await call('/api/saved', null, b.cookie)).json.saved[0].id === orig.id, 'saved list');
  ok((await call('/api/saved', { messageId: orig.id }, c.cookie)).status === 404, 'outsider cannot save it');
  wc.send(JSON.stringify({ t: 'delete', messageId: orig.id }));
  wb.send(JSON.stringify({ t: 'delete', messageId: rep.message.id === orig.id ? -1 : orig.id }));
  await wait(150);
  ok(!wa.inbox.some((x) => x.t === 'msg.delete' && x.messageId === orig.id), 'non-author non-owner cannot delete');
  wa.send(JSON.stringify({ t: 'delete', messageId: orig.id }));
  await wait(200);
  ok(wb.inbox.some((x) => x.t === 'msg.delete' && x.messageId === orig.id), 'author deletes; everyone is told');
  const after = await call(`/api/channels/${general}/messages`, null, b.cookie);
  ok(!after.json.messages.some((x) => x.id === orig.id), 'deleted message gone from history');
  ok(after.json.messages.find((x) => x.id === rep.message.id).replyTo.deleted === true, 'reply shows original was deleted');
  ok((await call('/api/saved', null, b.cookie)).json.saved.length === 0, 'deleted message leaves saved list');
  await call(`/api/channels/${dm.json.dm.id}/read`, { at: 1 }, a.cookie);
  ok((await call('/api/dms', null, a.cookie)).json.dms[0].unread >= 1, 'mark unread on a DM');

  // ---- private channels, threads, workspace settings + discovery
  const teamId = t.json.teamId;
  const d = await call('/api/signup', { email: `d${rnd}@x.io`, password: 'hunter2hunter2', name: 'Dee', handle: `dee${rnd}` });
  ok((await call('/api/teams/join', { code: invite }, d.cookie)).status === 200, 'D joins the workspace');
  const wd = await sock(d.cookie);
  await wait(150);
  const pc = await call(`/api/teams/${teamId}/channels`, { name: 'secret-ops', private: true }, a.cookie);
  ok(pc.status === 200 && pc.json.channel.private === true, 'create a private channel');
  const secret = pc.json.channel.id;
  await wait(150);
  ok(!wd.inbox.some((x) => x.t === 'channel' && x.channel.id === secret), 'non-member is not told about the private channel');
  ok(!(await call(`/api/teams/${teamId}`, null, d.cookie)).json.channels.some((x) => x.id === secret), 'private channel hidden from non-member channel list');
  ok((await call(`/api/channels/${secret}/messages`, null, d.cookie)).status === 403, 'non-member cannot read private history');
  const bId = (await call('/api/me', null, b.cookie)).json.user.id;
  const dId = (await call('/api/me', null, d.cookie)).json.user.id;
  ok((await call(`/api/channels/${secret}/members`, { userIds: [bId] }, a.cookie)).status === 200, 'add a member to the private channel');
  await wait(150);
  ok(wb.inbox.some((x) => x.t === 'channel' && x.channel.id === secret), 'added member is told about the channel');
  wa.send(JSON.stringify({ t: 'msg', channelId: secret, body: 'classified zebra', nonce: 's1' }));
  await wait(250);
  ok(wb.inbox.some((x) => x.t === 'msg' && x.message.body === 'classified zebra'), 'member receives private message');
  ok(!wd.inbox.some((x) => x.t === 'msg' && x.message.body === 'classified zebra'), 'non-member does not receive private message');
  const zid = wb.inbox.find((x) => x.t === 'msg' && x.message.body === 'classified zebra').message.id;
  const srD = await call('/api/search?q=zebra', null, d.cookie);
  ok(!(srD.json.messages?.items || srD.json.messages || []).some?.((x) => x.id === zid) && !JSON.stringify(srD.json).includes('secret-ops'), 'search hides private messages + channel from non-members');
  const srB = await call('/api/search?q=zebra', null, b.cookie);
  ok(JSON.stringify(srB.json).includes(`"id":${zid}`), 'search finds private messages for members');
  ok((await call(`/api/channels/${general}`, { private: true }, a.cookie, 'PATCH')).status === 400, 'first channel cannot go private');
  ok((await call(`/api/channels/${secret}`, { name: 'hax' }, d.cookie, 'PATCH')).status === 404, 'non-member cannot rename private channel');
  ok((await call(`/api/channels/${secret}/members/${bId}`, null, b.cookie, 'DELETE')).status === 200, 'member can leave a private channel');
  await wait(150);
  ok(wb.inbox.some((x) => x.t === 'channel.removed' && x.channelId === secret), 'leaver is told the channel is gone');
  // convert public -> private
  const pub = await call(`/api/teams/${teamId}/channels`, { name: 'was-public' }, a.cookie);
  await wait(150);
  ok(wd.inbox.some((x) => x.t === 'channel' && x.channel.id === pub.json.channel.id), 'public channel announced to everyone');
  ok((await call(`/api/channels/${pub.json.channel.id}`, { private: true, memberIds: [] }, a.cookie, 'PATCH')).json.channel.private, 'convert channel to private');
  await wait(150);
  ok(wd.inbox.some((x) => x.t === 'channel.removed' && x.channelId === pub.json.channel.id), 'people outside are told it disappeared');

  // threads
  wa.send(JSON.stringify({ t: 'msg', channelId: general, body: 'thread starter', nonce: 'th0' }));
  await wait(200);
  const root = wb.inbox.filter((x) => x.t === 'msg' && x.message.body === 'thread starter').pop().message;
  wb.send(JSON.stringify({ t: 'msg', channelId: general, body: 'in the thread', threadRoot: root.id, nonce: 'th1' }));
  wd.send(JSON.stringify({ t: 'msg', channelId: general, body: 'also to channel', threadRoot: root.id, alsoChannel: true, nonce: 'th2' }));
  await wait(300);
  ok(wa.inbox.some((x) => x.t === 'thread' && x.rootId === root.id && x.thread.count === 2), 'thread summary broadcast with count');
  ok(wa.inbox.some((x) => x.t === 'notif' && x.n.kind === 'thread'), 'thread starter notified of replies');
  const feed = (await call(`/api/channels/${general}/messages`, null, a.cookie)).json.messages;
  ok(!feed.some((x) => x.body === 'in the thread'), 'thread replies stay out of the channel feed');
  ok(feed.some((x) => x.body === 'also to channel'), '“also send to channel” replies show in the feed');
  ok(feed.find((x) => x.id === root.id).thread.count === 2, 'root carries reply count in history');
  const th = await call(`/api/messages/${root.id}/thread`, null, a.cookie);
  ok(th.json.replies.length === 2 && th.json.root.id === root.id, 'thread endpoint returns root + replies');
  ok((await call(`/api/messages/${root.id}/thread`, null, c.cookie)).status === 404, 'outsider cannot read thread');

  // workspace settings + discovery
  ok((await call(`/api/teams/${teamId}`, { visibility: 'public' }, b.cookie, 'PATCH')).status === 403, 'members cannot change workspace settings');
  const eve = (await call(`/api/teams/discover?q=Test`, null, c.cookie)).json.teams;
  ok(!eve.some((x) => x.id === teamId), 'invite-only workspace hidden from discovery');
  ok((await call(`/api/teams/${teamId}/join`, {}, c.cookie)).status === 404, 'cannot join invite-only workspace without code');
  const upd = await call(`/api/teams/${teamId}`, { visibility: 'public', description: 'we build things' }, a.cookie, 'PATCH');
  ok(upd.status === 200 && upd.json.team.visibility === 'public', 'owner makes the workspace public');
  ok((await call(`/api/teams/discover?q=build`, null, c.cookie)).json.teams.some((x) => x.id === teamId), 'public workspace is discoverable');
  ok((await call(`/api/teams/${teamId}/join`, {}, c.cookie)).status === 200, 'anyone can join a public workspace');
  ok(!(await call(`/api/teams/${teamId}`, null, c.cookie)).json.channels.some((x) => x.id === secret), 'new joiner still cannot see private channels');
  const eveId = (await call('/api/me', null, c.cookie)).json.user.id;
  ok((await call(`/api/teams/${teamId}/members/${eveId}`, null, b.cookie, 'DELETE')).status === 403, 'members cannot kick people');
  ok((await call(`/api/teams/${teamId}/members/${eveId}`, null, a.cookie, 'DELETE')).status === 200, 'owner can remove a member');
  ok((await call(`/api/teams/${teamId}`, null, c.cookie)).status !== 200, 'removed member loses access');

  // ---- roles, channel managers, badges
  const bld = (await call(`/api/teams/${teamId}`, null, a.cookie)).json.channels.find((x) => x.name === 'build-log').id;
  ok((await call(`/api/channels/${bld}`, { topic: 'hax' }, d.cookie, 'PATCH')).status === 403, 'regular member cannot edit a channel');
  ok((await call(`/api/channels/${bld}/managers/${dId}`, {}, b.cookie)).status === 403, 'regular member cannot appoint managers');
  const mgr = await call(`/api/channels/${bld}/managers/${dId}`, {}, a.cookie);
  ok(mgr.status === 200 && mgr.json.channel.managers.includes(dId), 'owner makes D a channel manager');
  ok((await call(`/api/channels/${bld}`, { topic: 'shipping logs' }, d.cookie, 'PATCH')).status === 200, 'channel manager can edit the channel');
  wb.send(JSON.stringify({ t: 'msg', channelId: bld, body: 'spam spam', nonce: 'sp' }));
  await wait(200);
  const spam = wd.inbox.filter((x) => x.t === 'msg' && x.message.body === 'spam spam').pop().message;
  wd.send(JSON.stringify({ t: 'delete', messageId: spam.id }));
  await wait(200);
  ok(wb.inbox.some((x) => x.t === 'msg.delete' && x.messageId === spam.id), 'channel manager can moderate messages');
  ok((await call(`/api/channels/${general}`, { topic: 'nope' }, d.cookie, 'PATCH')).status === 403, 'manager powers stay in their channel');
  ok((await call(`/api/teams/${teamId}/members/${dId}`, { role: 'admin' }, b.cookie, 'PATCH')).status === 403, 'member cannot promote');
  ok((await call(`/api/teams/${teamId}/members/${bId}`, { role: 'admin' }, a.cookie, 'PATCH')).status === 200, 'owner makes B an admin');
  ok((await call(`/api/channels/${general}`, { topic: 'admins run this' }, b.cookie, 'PATCH')).status === 200, 'admin can manage any channel');
  ok((await call(`/api/teams/${teamId}/members/${(await call('/api/me', null, a.cookie)).json.user.id}`, { role: 'member' }, b.cookie, 'PATCH')).status === 403, 'admin cannot demote the owner');
  ok((await call(`/api/teams/${teamId}/badges`, { label: 'Core', icon: 'bolt' }, d.cookie)).status === 403, 'member cannot create badges');
  const bdg = await call(`/api/teams/${teamId}/badges`, { label: 'Core team', icon: 'bolt', color: '#ff9f0a' }, b.cookie);
  ok(bdg.status === 200 && bdg.json.badges.some((x) => x.label === 'Core team'), 'admin creates a badge');
  const bdgId = bdg.json.badges.find((x) => x.label === 'Core team').id;
  ok((await call(`/api/teams/${teamId}/members/${dId}/badges`, { badgeIds: [bdgId, 99999] }, b.cookie, 'PUT')).json.assigned[dId].join() === String(bdgId), 'admin gives D the badge (bogus ids ignored)');
  await wait(150);
  ok(wa.inbox.some((x) => x.t === 'badges' && x.assigned[dId]), 'badge change broadcast to the workspace');
  ok(wd.inbox.some((x) => x.t === 'notif' && x.n.kind === 'badge'), 'D is notified about the badge');
  const boot = (await call(`/api/teams/${teamId}`, null, a.cookie)).json;
  ok(boot.badges.length === 1 && boot.members.find((x) => x.id === dId).badges.includes(bdgId), 'bootstrap carries badges');
  ok((await call(`/api/teams/${teamId}/badges/${bdgId}`, null, b.cookie, 'DELETE')).json.badges.length === 0, 'delete badge');

  // ---- default characters, deletes
  const meAv = (await call('/api/me', null, a.cookie)).json.user;
  ok(/^\/avatars\/[a-z]+\.svg$/.test((await call('/api/me', null, d.cookie)).json.user.avatar), 'everyone gets a character avatar by default');
  ok((await call('/api/me', { avatarPreset: 'wizard' }, a.cookie, 'PATCH')).json.user.avatar === '/avatars/wizard.svg', 'pick a character');
  ok((await call('/api/me', { avatarPreset: '../etc' }, a.cookie, 'PATCH')).status === 400, 'bogus character rejected');
  ok((await call('/avatars/wizard.svg')).status === 200, 'character svg served');
  const dmR = await call('/api/dms', { userIds: [dId] }, a.cookie);
  const dmId = dmR.json.dm.id;
  ok((await call(`/api/dms/${dmId}`, null, a.cookie, 'DELETE')).status === 200, 'close a DM');
  ok(!(await call('/api/dms', null, a.cookie)).json.dms.some((x) => x.id === dmId), 'closed DM is hidden');
  wd.send(JSON.stringify({ t: 'msg', channelId: dmId, body: 'you there?', nonce: 'dmh' }));
  await wait(250);
  ok((await call('/api/dms', null, a.cookie)).json.dms.some((x) => x.id === dmId), 'closed DM comes back on a new message');
  const nBefore = (await call('/api/notifications', null, d.cookie)).json;
  const nList = nBefore.items || [];
  if (nList.length) ok((await call(`/api/notifications/${nList[0].id}`, null, d.cookie, 'DELETE')).status === 200, 'delete one notification');
  ok((await call('/api/notifications', null, d.cookie, 'DELETE')).json.unread === 0, 'clear all notifications');
  const gone = await call('/api/teams', { name: 'Doomed' }, a.cookie);
  const goneId = gone.json.teamId;
  ok((await call(`/api/teams/${goneId}`, { confirm: 'nope' }, a.cookie, 'DELETE')).status === 400, 'workspace delete needs the exact name');
  ok((await call(`/api/teams/${goneId}`, { confirm: 'Doomed' }, b.cookie, 'DELETE')).status !== 200, 'non-member cannot delete a workspace');
  ok((await call(`/api/teams/${goneId}`, { confirm: 'Doomed' }, a.cookie, 'DELETE')).status === 200, 'owner deletes the workspace');
  ok((await call(`/api/teams/${goneId}`, null, a.cookie)).status !== 200, 'deleted workspace is gone');
  ok((await call('/api/me', { password: 'hunter2hunter2' }, a.cookie, 'DELETE')).status === 400, 'sole owner with members cannot delete account');
  const z = await call('/api/signup', { email: `z${rnd}@x.io`, password: 'hunter2hunter2', name: 'Zed', handle: `zed${rnd}`, avatarPreset: 'cap' });
  ok((await call('/api/me', null, z.cookie)).json.user.avatar === '/avatars/cap.svg', 'signup with a chosen character');
  // 400, not 401: the app treats any 401 as "signed out" and would jump to /login instead of showing the error
  ok((await call('/api/me', { password: 'wrongwrong' }, z.cookie, 'DELETE')).status === 400, 'account delete needs the password');
  ok((await call('/api/me', { password: 'hunter2hunter2' }, z.cookie, 'DELETE')).status === 200, 'delete account');
  ok((await call('/api/me', null, z.cookie)).status === 401, 'session is gone after deleting');

  // ---- huddles: temporary rooms, guests without accounts
  const hg = await call('/api/huddles', { name: 'late night', guestName: 'Gus', avatarPreset: 'wizard' });
  ok(hg.status === 200 && hg.cookie.startsWith('freq_session=') && hg.json.code, 'guest starts a huddle with no account');
  const gme = (await call('/api/me', null, hg.cookie)).json;
  ok(gme.user.guest && gme.user.avatar === '/avatars/wizard.svg' && gme.teams.some((t) => t.kind === 'huddle'), 'guest is in the huddle with their character');
  const hinfo = await call(`/api/huddles/${hg.json.code}`);
  ok(hinfo.status === 200 && hinfo.json.name === 'late night' && hinfo.json.count === 1, 'anyone can see a huddle invite');
  const hj = await call(`/api/huddles/${hg.json.code}/join`, { guestName: 'Hana', avatarPreset: 'cap' });
  ok(hj.status === 200 && hj.json.teamId === hg.json.teamId, 'second guest joins by link');
  ok((await call(`/api/huddles/${hg.json.code}/join`, {}, b.cookie)).status === 200, 'signed-in user joins as themselves');
  const hboot = (await call(`/api/teams/${hg.json.teamId}`, null, hj.cookie)).json;
  ok(hboot.channels.length === 1 && hboot.members.length === 3 && hboot.members.some((u) => u.guest), 'huddle has one room and shows guests');
  ok((await call(`/api/teams/${hg.json.teamId}/channels`, { name: 'more' }, hg.cookie)).status === 400, 'huddles cannot add channels');
  ok((await call('/api/teams', { name: 'Guest ws' }, hg.cookie)).status === 403, 'guests cannot create workspaces');
  ok((await call('/api/teams/join', { code: (await call('/api/me', null, b.cookie)).json.teams[0].invite }, hg.cookie)).status === 403, 'guests cannot join workspaces');
  ok(!(await call('/api/teams/discover?q=late', null, b.cookie)).json.teams.some((t) => t.id === hg.json.teamId), 'huddles never show in Discover');
  ok((await call('/api/huddles/zzzzzzz')).status === 404, 'unknown huddle is a 404');
  ok((await call('/api/huddles', { name: 'x' })).status === 400, 'guest needs a name');
  ok((await call(`/api/teams/${hg.json.teamId}`, { confirm: 'late night' }, hg.cookie, 'DELETE')).status === 200, 'host ends the huddle');
  ok((await call(`/api/huddles/${hg.json.code}`)).status === 404, 'ended huddle is gone');
  ok((await call('/api/me', {}, hj.cookie, 'DELETE')).status === 200, 'guest leaves without a password');
  ok((await call('/h/abcdefg')).status === 200 && (await call('/huddle')).status === 200, 'huddle pages served');

  [wa, wb, wc, wd].forEach((w) => w.close());
  console.log('done');
})().catch((e) => { console.error(e); process.exit(1); });
