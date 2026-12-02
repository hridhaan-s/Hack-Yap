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
  [wa, wb, wc].forEach((w) => w.close());
  console.log('done');
})().catch((e) => { console.error(e); process.exit(1); });
