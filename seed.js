// Dev seed: creates a demo account + team with a few messages so the app isn't empty.
// Usage: node seed.js   (server must be running on :4100)
const DEMO = { email: 'demo@frequency.test', password: 'freq-demo-pass', name: 'Demo Builder', handle: 'freq', color: '#0A84FF' };
const B = 'http://localhost:4100';
(async () => {
  const post = (p, body, cookie) => fetch(B + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  let r = await post('/api/signup', DEMO);
  if (r.status === 409) r = await post('/api/login', { email: DEMO.email, password: DEMO.password });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  const me = await (await fetch(B + '/api/me', { headers: { cookie } })).json();
  if (!me.teams.length) await post('/api/teams', { name: 'TEAM HR' }, cookie);
  console.log(`Demo login → ${DEMO.email} / ${DEMO.password}`);
})();
