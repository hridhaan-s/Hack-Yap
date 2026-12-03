'use strict';
/* Frequency client. Plain JS, no build step.
   Sections: utils · state · api/ws · rendering · chat · calls · music · palette/sheets · boot */

// ====================================================================== utils
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const initial = (s) => (String(s || '?').trim()[0] || '?').toUpperCase();
const pad = (n) => String(n).padStart(2, '0');
const clock = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${pad(s % 60)}`; };
const timeOf = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dayKey = (ms) => new Date(ms).toDateString();
function dayLabel(ms) {
  const d = new Date(ms), t = new Date();
  const y = new Date(); y.setDate(t.getDate() - 1);
  if (d.toDateString() === t.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', ...(d.getFullYear() !== t.getFullYear() ? { year: 'numeric' } : {}) });
}
const store = {
  get: (k, d = null) => { try { const v = localStorage.getItem('freq.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem('freq.' + k, JSON.stringify(v)); } catch {} },
};

const ICONS = {
  hash: '<path d="M5 9h14M5 15h14M10 4 8 20M16 4l-2 16"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>',
  hangup: '<path d="M12 9c-3.3 0-6.3 1-8.6 2.7-.6.4-.7 1.2-.3 1.8l1.4 1.9c.4.5 1.1.7 1.7.4l2.3-1.1c.5-.2.8-.7.8-1.2V12c1.7-.5 3.7-.5 5.4 0v1.5c0 .5.3 1 .8 1.2l2.3 1.1c.6.3 1.3.1 1.7-.4l1.4-1.9c.4-.6.3-1.4-.3-1.8C18.3 10 15.3 9 12 9z" fill="currentColor" stroke="none"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  micOff: '<path d="M3 3l18 18M9 9v2a3 3 0 0 0 5.1 2.1M15 9.3V6a3 3 0 0 0-5.9-.8"/><path d="M17 16.9A7 7 0 0 1 5 11M19 11a7 7 0 0 1-.4 2.3M12 18v3"/>',
  screen: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  play: '<path d="M7 4.5v15a1 1 0 0 0 1.5.9l12-7.5a1 1 0 0 0 0-1.7l-12-7.5A1 1 0 0 0 7 4.5z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none"/>',
  skip: '<path d="M4 5v14l8-7zM12 5v14l8-7z" fill="currentColor" stroke="none"/>',
  sidebar: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M15 4v16"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14a4 4 0 0 0 7 0M9 9.5h.01M15 9.5h.01"/>',
  send: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  volume: '<path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  people: '<circle cx="9" cy="8" r="3.2"/><path d="M3 19c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5"/><circle cx="17" cy="9" r="2.4"/><path d="M16 13.6c2.7.2 5 2 5 5.4"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  status: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  code: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>',
  github: '<path d="M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/>',
  pip: '<rect x="2" y="4" width="20" height="16" rx="2"/><rect x="12" y="12" width="8" height="6" rx="1" fill="currentColor"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13M9 7V4h6v3"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  reply: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  pin: '<path d="M12 17v5M9 3h6l-1 6 4 4H6l4-4z"/>',
  bookmark: '<path d="M19 21l-7-4.5L5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
  bookmarkFill: '<path d="M19 21l-7-4.5L5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" fill="currentColor"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  unread: '<circle cx="18" cy="6" r="3" fill="currentColor"/><path d="M21 12v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9"/>',
  dots: '<circle cx="5" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="19" cy="12" r="1.4" fill="currentColor"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2.5"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
  wave: '<path d="M7 11.5V5.5a1.5 1.5 0 0 1 3 0V11M10 10V4a1.5 1.5 0 0 1 3 0v6M13 10V5.5a1.5 1.5 0 0 1 3 0V12M16 8.5a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7h-1a7 7 0 0 1-5.7-3L3 14.5a1.5 1.5 0 0 1 2.4-1.8L7 14.5"/>',
  clip: '<path d="m21 11-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l8-8"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  download: '<path d="M12 4v12M6 11l6 6 6-6M5 20h14"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
  at: '<circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"/>',
  video: '<rect x="2" y="6" width="14" height="12" rx="2.5"/><path d="m16 10 6-3.5v11L16 14"/>',
  videoOff: '<path d="M3 3l18 18M10 6h3.5A2.5 2.5 0 0 1 16 8.5V10l6-3.5v11l-3.2-1.9M16 16v-.5A2.5 2.5 0 0 1 13.5 18h-9A2.5 2.5 0 0 1 2 15.5v-7A2.5 2.5 0 0 1 4.5 6"/>',
  headphones: '<path d="M3 14v-2a9 9 0 0 1 18 0v2"/><rect x="2" y="14" width="5" height="7" rx="2"/><rect x="17" y="14" width="5" height="7" rx="2"/>',
  headOff: '<path d="M3 3l18 18M3 14v-2a9 9 0 0 1 14.6-7M21 12v2"/><rect x="2" y="14" width="5" height="7" rx="2"/><path d="M17 17v2a2 2 0 0 0 2 2h1"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  maximize: '<path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/>',
  star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  hash: '<path d="M5 9h14M5 15h14M10 4 8 20M16 4l-2 16"/>',
  thread: '<path d="M4 5h16v10H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>',
  canvas: '<rect x="4" y="3" width="16" height="18" rx="2.5"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  starFill: '<path fill="currentColor" d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  // ---- glyph set for badges, channel/workspace icons and statuses (SVG only, no emoji in the UI)
  bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 21h8M9 17h6"/>',
  brain: '<path d="M9 4a3 3 0 0 0-3 3 3 3 0 0 0-2 5 3 3 0 0 0 2 5 3 3 0 0 0 6 1V5a3 3 0 0 0-3-1zM15 4a3 3 0 0 1 3 3 3 3 0 0 1 2 5 3 3 0 0 1-2 5 3 3 0 0 1-6 1"/>',
  bug: '<rect x="7" y="8" width="10" height="12" rx="5"/><path d="M9 8a3 3 0 0 1 6 0M12 12v8M3 13h4M17 13h4M4 7l3 2M20 7l-3 2M4 19l3-2M20 19l-3-2"/>',
  rocket: '<path d="M12 3c4 2 6 6 6 10l-3 3H9l-3-3c0-4 2-8 6-10z"/><circle cx="12" cy="10" r="2"/><path d="M9 16l-2 5 3-2M15 16l2 5-3-2"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18c1.5 0 2-1 2-2s-1-1.5-1-2.5S14 15 15 15h2a4 4 0 0 0 4-4c0-4.5-4-8-9-8z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7.5" r="1"/>',
  sprout: '<path d="M12 21v-8M12 13c0-4-3-6-7-6 0 4 3 6 7 6zM12 11c0-3 2-5 6-5 0 3-2 5-6 5"/>',
  flame: '<path d="M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-3 2-4 2-6 1 1 2 2 2 4 1-2 1-5 1-8z"/>',
  coffee: '<path d="M4 9h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 10h1.5a2.5 2.5 0 0 1 0 5H17M8 3v3M12 3v3"/>',
  book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 21V5M8 7h7"/>',
  wrench: '<path d="M15 4a5 5 0 0 0-5 6l-6 6a2 2 0 0 0 3 3l6-6a5 5 0 0 0 6-5l-3 3-3-1-1-3z"/>',
  gamepad: '<rect x="2.5" y="7" width="19" height="11" rx="5"/><path d="M7 11v3M5.5 12.5h3"/><circle cx="15.5" cy="11.5" r="1"/><circle cx="18" cy="14" r="1"/>',
  flask: '<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3M7.5 15h9"/>',
  box: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9"/>',
  terminal: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="m7 9 3 3-3 3M12 15h5"/>',
  shield: '<path d="M12 3 5 6v5c0 5 3 8 7 10 4-2 7-5 7-10V6z"/><path d="m9 12 2 2 4-4"/>',
  heart: '<path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z"/>',
  crown: '<path d="m3 8 4 4 5-7 5 7 4-4-2 11H5z"/>',
  sparkle: '<path d="M12 3c.6 4 2.4 5.8 6.5 6.5-4.1.7-5.9 2.5-6.5 6.5-.6-4-2.4-5.8-6.5-6.5C9.6 8.8 11.4 7 12 3zM19 15c.3 1.6 1 2.3 2.5 2.5-1.5.3-2.2 1-2.5 2.5-.3-1.5-1-2.2-2.5-2.5 1.5-.2 2.2-.9 2.5-2.5z"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  laptop: '<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/>',
  hand: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11M11 10V4.5a1.5 1.5 0 0 1 3 0V11M14 10.5V6a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-7 7h-.5a6 6 0 0 1-5-2.7L3 15.5a1.5 1.5 0 0 1 2.5-1.7L8 16"/>',
  plane: '<path d="M10 4a2 2 0 0 1 4 0v5l7 4v2l-7-2v4l2 2v1l-4-1-4 1v-1l2-2v-4l-7 2v-2l7-4z"/>',
  food: '<path d="M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M17 21V3c-2 1-3 4-3 8h3"/>',
  thermo: '<path d="M10 14V5a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0z"/><path d="M12 17v-6"/>',
  party: '<path d="M4 20 8 8l8 8zM8 8c2-2 4-2 6 0M14 4l1 2M19 6l-2 1M18 11l2 1M12 3h.01M20 9h.01M16 2h.01"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3M15 8l2 2"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  cloud: '<path d="M7 18a4 4 0 0 1-.5-8A6 6 0 0 1 18 9a4.5 4.5 0 0 1-.5 9z"/>',
  train: '<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 11h14M9 21l-2-3M15 21l2-3M8.5 14h.01M15.5 14h.01"/>',
  mega: '<path d="M3 10v4h4l8 5V5L7 10zM18 9a4 4 0 0 1 0 6"/>',
  infinity: '<path d="M7 9c-3 0-4 1.5-4 3s1 3 4 3c4 0 6-6 10-6 3 0 4 1.5 4 3s-1 3-4 3c-4 0-6-6-10-6z"/>',
  braces: '<path d="M8 3c-2 0-3 1-3 3v3c0 1.5-1 2-2 3 1 1 2 1.5 2 3v3c0 2 1 3 3 3M16 3c2 0 3 1 3 3v3c0 1.5 1 2 2 3-1 1-2 1.5-2 3v3c0 2-1 3-3 3"/>',
  ghost: '<path d="M5 21V10a7 7 0 0 1 14 0v11l-2.5-2-2.5 2-2-2-2 2-2.5-2z"/><path d="M9.5 10h.01M14.5 10h.01"/>',
  satellite: '<path d="m13 7 4 4M4 13l3 3 9-9-3-3z"/><path d="M8 17l-2 2M16 13a3 3 0 0 1 3 3M16 9a7 7 0 0 1 7 7"/>',
  fork: '<circle cx="6" cy="5" r="2"/><circle cx="18" cy="5" r="2"/><circle cx="12" cy="19" r="2"/><path d="M6 7v2a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3V7M12 12v5"/>',
};
/** SVG glyphs people can pick for badges, channel/workspace icons and statuses. */
const GLYPH_KEYS = ['bolt', 'rocket', 'terminal', 'code', 'braces', 'bug', 'brain', 'cpu', 'laptop', 'flask', 'box', 'wrench', 'shield', 'key',
  'trophy', 'crown', 'target', 'flag', 'star', 'sparkle', 'flame', 'heart', 'palette', 'gamepad', 'headphones', 'music', 'camera', 'book',
  'coffee', 'food', 'moon', 'sun', 'cloud', 'sprout', 'plane', 'train', 'thermo', 'party', 'mega', 'ghost', 'satellite', 'globe', 'infinity', 'hash'];
const icon = (n, s = 18) => `<svg class="icon" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[n] || ''}</svg>`;
/** Illustrated characters everyone can wear instead of a photo (public/avatars). */
const AVATAR_KEYS = ['beanie', 'cowboy', 'bucket', 'cap', 'wizard', 'bow', 'headphones', 'crown', 'party', 'propeller', 'astro', 'beret'];
const AVATAR_NAMES = { beanie: 'Beanie', cowboy: 'Cowboy', bucket: 'Bucket hat', cap: 'Cap', wizard: 'Wizard', bow: 'Bow', headphones: 'Headphones', crown: 'Crown', party: 'Party hat', propeller: 'Propeller', astro: 'Astronaut', beret: 'Beret' };
const avatarSrc = (u) => u?.avatar || `/avatars/${AVATAR_KEYS[Math.abs(Number(u?.id) || 0) % AVATAR_KEYS.length]}.svg`;
const isCharacter = (src) => /^\/avatars\/[a-z]+\.svg$/.test(src || '');
const avatar = (u, extra = '') => `<span class="avatar ${extra}" style="--c:${esc(u?.color || '#8e8e93')};background:url('${esc(avatarSrc(u))}') center/cover"></span>`;
/** Grid of characters; the chosen one gets .on. */
const characterGrid = (current) => `<div class="char-grid">${AVATAR_KEYS.map((k) => `<button type="button" data-char="${k}" title="${AVATAR_NAMES[k]}" class="${current === `/avatars/${k}.svg` ? 'on' : ''}"><img src="/avatars/${k}.svg" alt="${AVATAR_NAMES[k]}"></button>`).join('')}</div>`;

function toast(text, ms = 2600) {
  const el = document.createElement('div');
  el.className = 'toast'; el.textContent = text;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.style.transition = 'opacity .3s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, ms);
}

// ====================================================================== state
const S = {
  me: null, cid: null, offset: 0,
  teams: [], team: null, channels: [], members: new Map(),
  channel: null, messages: new Map(), hasMore: new Map(),
  unread: new Map(), mentions: new Map(), teamUnread: new Map(),
  typing: new Map(), calls: {},
  dms: [], view: 'chat', saved: new Set(), reply: null,
  inspector: store.get('inspector', true),
};
const serverNow = () => Date.now() + S.offset;
function user(id) {
  if (S.me && S.me.id === id) return S.members.get(id) || S.me;
  const m = S.members.get(id); if (m) return m;
  for (const d of S.dms) { const u = d.members.find((x) => x.id === id); if (u) return u; }
  return { id, name: 'Someone', handle: 'unknown', color: '#8e8e93' };
}
const dmOthers = (d) => d.members.filter((u) => u.id !== S.me.id);
const dmName = (d) => dmOthers(d).map((u) => u.name.split(' ')[0]).join(', ') || 'Just you';
/** Team channel or DM, normalised to { id, name, topic, dm? } */
function channel(id) {
  const c = S.channels.find((x) => x.id === id);
  if (c) return c;
  const d = S.dms.find((x) => x.id === id);
  if (!d) return undefined;
  const o = dmOthers(d);
  return { id: d.id, dm: true, members: d.members, name: dmName(d), topic: o.length === 1 ? (o[0].status || '@' + o[0].handle) : `${d.members.length} people` };
}
const teamOf = (id) => S.teams.find((t) => t.id === id);

// ====================================================================== api + socket
async function api(url, opts = {}) {
  const r = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts, body: opts.body && JSON.stringify(opts.body) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { location.href = '/login'; throw new Error('Signed out'); }
  if (!r.ok) throw new Error(j.error || 'Something went wrong.');
  return j;
}

let ws, wsRetry = 0, wsReady = false;
function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onopen = () => { wsRetry = 0; wsReady = true; $('#conn').classList.remove('show'); };
  ws.onmessage = (e) => { try { onEvent(JSON.parse(e.data)); } catch (err) { console.error(err); } };
  ws.onclose = () => {
    wsReady = false;
    if (Call.channelId) Call.leave(true);
    $('#conn').classList.add('show');
    setTimeout(async () => { connect(); if (S.team) await openTeam(S.team, true); }, Math.min(8000, 600 * 2 ** wsRetry++));
  };
}
function send(obj) {
  if (!wsReady) { toast('Offline, reconnecting…'); return false; }
  ws.send(JSON.stringify(obj)); return true;
}

function onEvent(m) {
  switch (m.t) {
    case 'hello': S.cid = m.cid; S.offset = m.serverNow - Date.now(); FM.onConnect(); break;
    case 'fm.state': case 'fm.onair': case 'fm.onair.all': case 'fm.gone': FM.onEvent(m); break;
    case 'msg': onMessage(m); break;
    case 'typing': onTyping(m); break;
    case 'react': {
      const list = S.messages.get(m.channelId);
      const msg = list && list.find((x) => x.id === m.messageId);
      if (msg) { msg.reactions = m.reactions; if (m.channelId === S.channel) renderFeed({ keep: true }); }
      Spaces.onUpdate(m);
      break;
    }
    case 'presence': {
      const u = S.members.get(m.userId);
      if (u) { u.online = m.online; renderMembers(); }
      for (const d of S.dms) for (const x of d.members) if (x.id === m.userId) x.online = m.online;
      renderDMs();
      break;
    }
    case 'dm': {
      const i = S.dms.findIndex((d) => d.id === m.dm.id);
      if (i >= 0) S.dms[i] = { ...S.dms[i], ...m.dm }; else S.dms.unshift(m.dm);
      renderDMs();
      break;
    }
    case 'member':
      if (m.teamId === S.team) { S.members.set(m.user.id, { ...m.user, online: m.online }); renderMembers(); }
      break;
    case 'user': {
      const u = S.members.get(m.user.id);
      if (u) Object.assign(u, m.user);
      if (S.me.id === m.user.id) Object.assign(S.me, m.user);
      renderMembers(); renderRail();
      People.refresh?.();
      break;
    }
    case 'channel':
      if (m.teamId === S.team) Spaces.upsertChannel(m.channel);
      break;
    case 'call.state':
      if (m.members.length) S.calls[m.channelId] = m.members; else delete S.calls[m.channelId];
      renderChannels(); renderDMs(); renderHeader(); renderInspector(); renderCallPill(); renderCallView();
      CallX.onState(m);
      break;
    case 'call.peers': Call.onPeers(m.peers); break;
    case 'call.signal': Call.onSignal(m.from, m.data); break;
    case 'call.left': Call.drop(m.cid); break;
    case 'toast': toast(m.text); break;
    case 'notif': Social.onNotif(m.n); break;
    case 'story': Social.loadStories(); break;
    case 'meet': Meets.onEvent(m); break;
    case 'msg.edit': {
      const x = (S.messages.get(m.channelId) || []).find((y) => y.id === m.messageId);
      if (x) { x.body = m.body; x.editedAt = m.editedAt; if (m.channelId === S.channel && !$('.msg.editing')) renderFeed({ keep: true }); }
      for (const list of S.messages.values()) for (const y of list) if (y.replyTo && y.replyTo.id === m.messageId) y.replyTo.body = m.body.slice(0, 160);
      Spaces.onUpdate(m);
      break;
    }
    case 'msg.delete': {
      const list = S.messages.get(m.channelId);
      if (list) { const i = list.findIndex((y) => y.id === m.messageId); if (i >= 0) list.splice(i, 1); }
      for (const l of S.messages.values()) for (const y of l) if (y.replyTo && y.replyTo.id === m.messageId) y.replyTo = { id: m.messageId, deleted: true };
      S.saved.delete(m.messageId);
      if (S.reply && S.reply.id === m.messageId) setReply(null);
      if (m.channelId === S.channel) renderFeed({ keep: true });
      Spaces.onUpdate(m);
      break;
    }
    case 'msg.pin': {
      const x = (S.messages.get(m.channelId) || []).find((y) => y.id === m.messageId);
      if (x) { x.pinnedBy = m.pinnedBy; if (m.channelId === S.channel) renderFeed({ keep: true }); }
      if (m.channelId === S.channel) renderHeader();
      break;
    }
    default:
      if (String(m.t).startsWith('callx.')) CallX.onEvent(m);
      else if (String(m.t).startsWith('canvas.')) Canvas.onEvent(m);
      else Spaces.onEvent(m);
  }
}

// ====================================================================== shell
function renderShell() {
  $('#app').className = 'app' + (S.inspector ? ' inspector-open' : '');
  $('#app').innerHTML = `
    <nav class="rail" id="rail"></nav>
    <aside class="sidebar">
      <div class="team-head"><h2 id="teamName"></h2>
        <button class="icon-btn bell" id="bellBtn" title="Activity">${icon('bell')}<span class="bell-dot" id="bellDot"></span></button>
        <button class="icon-btn" id="teamMenu" title="Team">${icon('chevron')}</button></div>
      <button class="search-btn" id="searchBtn">${icon('search', 15)} <span>Search everything</span> <span class="kbd">Ctrl G</span></button>
      <div class="stories" id="stories"></div>
      <div class="side-scroll">
        <div id="fmNavSlot"></div>
        <button class="ch" id="threadsNav"><span class="hash">${icon('thread', 14)}</span><span class="name">Threads</span></button>
        <button class="ch" id="savedNav"><span class="hash">${icon('bookmark', 14)}</span><span class="name">Saved</span></button>
        <div id="meetsSlot"></div>
        <div id="canvasSlot"></div>
        <div class="side-sec">Channels <button class="icon-btn" id="newChannel" title="New channel">${icon('plus', 14)}</button></div>
        <div id="channels"></div>
        <div class="side-sec">Direct messages <button class="icon-btn" id="newDM" title="New message">${icon('plus', 14)}</button></div>
        <div id="dms"></div>
        <div id="onair"></div>
        <div class="side-sec" id="memberHead">Members</div>
        <div id="members"></div>
      </div>
      <div id="callPill"></div>
    </aside>
    <div class="nav-scrim" id="navScrim"></div>
    <section class="main">
      <section id="fm"></section>
      <section id="callView"></section>
      <header class="ch-head" id="chHead"></header>
      <div class="feed" id="feed"></div>
      <button class="jump" id="jump">${icon('chevron', 14)} New messages</button>
      <div class="typing" id="typing"></div>
      <div class="composer-wrap">
        <div class="slash" id="slash"></div>
        <div class="composer" id="composer">
          <div class="reply-bar" id="replyBar"></div>
          <div class="tray" id="tray"></div>
          <textarea id="input" rows="1" placeholder="Message" spellcheck="true"></textarea>
          <div class="composer-bar">
            <button class="icon-btn" id="attachBtn" title="Attach files (or paste a screenshot)">${icon('clip', 17)}</button>
            <button class="icon-btn" id="emojiBtn" title="Emoji">${icon('smile', 17)}</button>
            <button class="icon-btn" id="codeBtn" title="Code block">${icon('code', 17)}</button>
            <button class="icon-btn" id="musicBtn" title="Frequency (music)">${icon('music', 17)}</button>
            <button class="icon-btn" id="repoBtn" title="Share a GitHub repo">${icon('github', 17)}</button>
            <span class="hint"><b>Enter</b> send · <b>Shift Enter</b> new line · <b>Ctrl V</b> paste screenshots · <b>/</b> commands</span>
            <button class="send" id="send" title="Send">${icon('send', 16)}</button>
          </div>
          <input type="file" id="fileInput" multiple hidden>
        </div>
      </div>
      <div class="drop" id="drop"><div>${icon('clip', 28)}<b>Drop to attach</b><span>Images, videos, files · up to 25 MB each</span></div></div>
    </section>
    <aside class="inspector"><div class="inspector-head"><b>Details</b><button class="icon-btn" id="inspClose">${icon('x', 16)}</button></div><div class="inspector-scroll" id="inspector"></div></aside>
    <div class="fm-bar" id="fmBar"></div>`;

  $('#searchBtn').onclick = () => Search.open();
  $('#savedNav').onclick = sheetSaved;
  $('#threadsNav').onclick = () => Lay.threadsSheet();
  $('#emojiBtn').onclick = (e) => Lay.emojiPicker(e.currentTarget, (em) => { const i = $('#input'); i.focus(); i.setRangeText(em, i.selectionStart, i.selectionEnd, 'end'); i.dispatchEvent(new Event('input')); });
  Lay.bindShortcuts();
  $('#bellBtn').onclick = () => Social.openActivity();
  $('#newChannel').onclick = sheetNewChannel;
  $('#newDM').onclick = sheetNewDM;
  $('#teamMenu').onclick = (e) => teamMenu(e.currentTarget);
  $('#jump').onclick = () => scrollBottom(true);
  $('#feed').addEventListener('scroll', onFeedScroll);
  $('#navScrim').onclick = () => $('#app').classList.remove('nav-open');
  $('#inspClose').onclick = () => setInspector(false);
  bindComposer();
}

function renderRail() {
  const rail = $('#rail'); if (!rail) return;
  rail.innerHTML = `<a class="rail-logo" href="/" title="Hack Yap"><img src="/favicon.svg" alt="Hack Yap"></a>` + S.teams.map((t) => {
    const n = S.teamUnread.get(t.id) || 0;
    return `<button class="team-btn ${t.id === S.team ? 'active' : ''}" data-team="${t.id}" style="--c:${esc(t.color)}" title="${esc(t.name)}">${Spaces.teamBadge(t)}${n ? `<span class="dot">${n > 99 ? '99+' : n}</span>` : ''}</button>`;
  }).join('') + `<button class="rail-add rail-huddle" id="newHuddle" title="Start a huddle room">${icon('headphones')}</button><button class="rail-add" id="addTeam" title="Create or join a team">${icon('plus')}</button>
    <div class="rail-spacer"></div>
    <button class="me-btn" id="meBtn" title="${esc(S.me.name)}">${avatar(S.me)}<span class="presence ${wsReady ? 'on' : ''}"></span></button>`;
  $$('.team-btn', rail).forEach((b) => b.onclick = () => openTeam(Number(b.dataset.team)));
  $('#addTeam').onclick = S.me.guest ? () => { location.href = '/huddle'; } : sheetTeam;
  $('#newHuddle').onclick = sheetNewHuddle;
  $('#meBtn').onclick = (e) => meMenu(e.currentTarget);
}

const isHuddle = () => teamOf(S.team)?.kind === 'huddle';
const huddleLink = () => `${location.origin}/h/${teamOf(S.team)?.invite || ''}`;
function huddleCardHTML() {
  const owner = teamOf(S.team)?.role === 'owner';
  return `<div class="huddle-card">
    <div class="hc-top">${icon('clock', 14)}<b>Temporary huddle</b></div>
    <p>Gone 3 hours after everyone leaves. Anyone with the link can join, no account needed.</p>
    <div class="hc-row"><button class="btn btn-primary" id="hcCopy">${icon('link', 14)} Copy invite link</button>
      ${owner ? `<button class="icon-btn" id="hcEnd" title="End huddle for everyone">${icon('trash', 15)}</button>` : ''}</div>
  </div>`;
}
async function copyHuddleLink(btn) {
  try { await navigator.clipboard.writeText(huddleLink()); } catch {}
  toast('Invite link copied');
  if (btn) { const h = btn.innerHTML; btn.innerHTML = `${icon('check', 14)} Copied`; setTimeout(() => { btn.innerHTML = h; }, 1600); }
}
function sheetNewHuddle() {
  sheet(`<h3>${icon('headphones', 18)} Start a huddle room</h3><p class="sub">A temporary room with a call, screen sharing, music and chat. Anyone with the link can join, even without an account. It’s gone 3 hours after everyone leaves.</p>
    <form id="f"><div class="field"><label>Name <span style="color:var(--label-3)">(optional)</span></label><input class="input" id="hn" maxlength="40" placeholder="late night build" autocomplete="off"></div>
    <div class="err" id="err"></div><div class="row"><button type="button" class="btn btn-secondary" data-close>Cancel</button><button class="btn btn-primary">Start room</button></div></form>`, (el) => {
    $('#hn', el).focus();
    $('#f', el).onsubmit = async (e) => {
      e.preventDefault();
      try {
        const r = await api('/api/huddles', { method: 'POST', body: { name: $('#hn', el).value } });
        const me = await api('/api/me'); S.teams = me.teams; closeScrim();
        renderRail(); await openTeam(r.teamId); huddleInvite();
      } catch (x) { $('#err', el).textContent = x.message; }
    };
  });
}
function huddleInvite() {
  if (!isHuddle()) return;
  sheet(`<h3>${icon('sparkle', 18)} Your huddle is live</h3><p class="sub">Send this link to your crew. They can join with just a name, no account.</p>
    <div class="hc-link mono">${esc(huddleLink())}</div>
    <div class="row"><button type="button" class="btn btn-secondary" data-close>Later</button><button type="button" class="btn btn-primary" id="hiCopy">${icon('link', 14)} Copy link</button></div>`, (el) => {
    $('#hiCopy', el).onclick = (e) => { copyHuddleLink(e.currentTarget); setTimeout(closeScrim, 500); };
  });
}
function endHuddle() {
  const t = teamOf(S.team); if (!t) return;
  sheet(`<h3>${icon('trash', 18)} End this huddle?</h3><p class="sub">Everyone gets removed and the chat, files and canvas are deleted for good.</p>
    <div class="err" id="err"></div><div class="row"><button type="button" class="btn btn-secondary" data-close>Keep it</button><button type="button" class="btn btn-danger" id="ehGo">End huddle</button></div>`, (el) => {
    $('#ehGo', el).onclick = async () => {
      try { await api(`/api/teams/${t.id}`, { method: 'DELETE', body: { confirm: t.name } }); closeScrim(); }
      catch (x) { $('#err', el).textContent = x.message; }
    };
  });
}
function renderChannels() {
  const el = $('#channels'); if (!el) return;
  el.innerHTML = (isHuddle() ? huddleCardHTML() : '') + S.channels.map((c) => {
    const unread = S.unread.get(c.id) || 0, ment = S.mentions.get(c.id) || 0;
    const inCall = (S.calls[c.id] || []).length;
    const music = FM.channelLive(c.id);
    const cls = ['ch', c.id === S.channel && !FM.open ? 'active' : '', unread ? 'unread' : ''].join(' ');
    const live = inCall ? `<span class="live">${icon('volume', 13)}${inCall}</span>` : music ? `<span class="live">${icon('music', 12)}</span>` : '';
    return `<button class="${cls}" data-ch="${c.id}"><span class="hash ${c.icon ? 'has-ico' : ''}">${Spaces.chIcon(c, 18)}</span><span class="name">${esc(c.name)}</span>${live}${ment ? `<span class="badge">${ment}</span>` : ''}</button>`;
  }).join('');
  $$('.ch', el).forEach((b) => b.onclick = () => openChannel(Number(b.dataset.ch)));
  $('#hcCopy', el) && ($('#hcCopy', el).onclick = (e) => copyHuddleLink(e.currentTarget));
  $('#hcEnd', el) && ($('#hcEnd', el).onclick = endHuddle);
  updateTitle();
}

function renderMembers() {
  const el = $('#members'); if (!el) return;
  const list = [...S.members.values()].sort((a, b) => (b.online - a.online) || a.name.localeCompare(b.name));
  const on = list.filter((u) => u.online).length;
  $('#memberHead').textContent = `Members · ${on} online`;
  el.innerHTML = list.map((u) => `
    <a class="member ${u.online ? '' : 'offline'}" title="@${esc(u.handle)}" href="/${esc(u.handle)}" target="_blank" data-uid="${u.id}">
      <span style="position:relative">${avatar(u)}<span class="presence ${u.online ? 'on' : ''}"></span></span>
      <div><div>${esc(u.name)}${u.id === S.me.id ? ' <span style="color:var(--label-3)">(you)</span>' : ''} ${Spaces.badgesHTML(u.id, S.channel, { compact: true, max: 2 })}</div>${u.status ? `<div class="st">${esc(u.status)}</div>` : ''}</div>
    </a>`).join('');
  $$('.member[data-uid]', el).forEach((a) => a.onclick = (e) => { e.preventDefault(); personMenu(a, Number(a.dataset.uid)); });
}

function personMenu(anchor, uid) {
  const u = user(uid);
  const m = popMenu(anchor, `<div class="who">${avatar(u)}<div><b>${esc(u.name)}</b><small>@${esc(u.handle)}${u.status ? ' · ' + esc(u.status) : ''}</small></div></div><hr>
    ${uid !== S.me.id ? `<div class="mi" data-a="dm">${icon('chat', 16)} Message</div>` : ''}
    <div class="mi" data-a="profile">${icon('user', 16)} View profile</div>
    ${uid !== S.me.id ? `<div class="mi" data-a="ping">${icon('wave', 16)} Ping</div><div class="mi" data-a="mention">${icon('at', 16)} Mention</div>` : ''}`);
  m.onclick = (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
    m.remove();
    if (a === 'dm') openDM(uid);
    if (a === 'ping') Social.ping(uid);
    if (a === 'profile') People.open(uid);
    if (a === 'mention') { const i = $('#input'); i.value += `@${u.handle} `; i.focus(); }
  };
}

// ---- direct messages
function renderDMs() {
  const el = $('#dms'); if (!el) return;
  const list = [...S.dms].sort((a, b) => (b.last?.at || 0) - (a.last?.at || 0));
  el.innerHTML = list.map((d) => {
    const o = dmOthers(d), first = o[0] || S.me;
    const online = o.some((u) => u.online);
    const prev = d.last ? `${d.last.userId === S.me.id ? 'You: ' : ''}${d.last.body}` : 'Say hi';
    const inCall = (S.calls[d.id] || []).length;
    return `<button class="dm ${d.id === S.channel && !FM.open ? 'active' : ''} ${d.unread ? 'unread' : ''}" data-dm="${d.id}">
      <span class="dm-av">${o.length > 1 ? `<span class="stack2">${avatar(o[0])}${avatar(o[1])}</span>` : avatar(first)}${online ? '<span class="presence on"></span>' : ''}</span>
      <span class="dm-txt"><b>${esc(dmName(d))}</b><span>${esc(prev.replace(/\s+/g, ' ').slice(0, 60))}</span></span>
      ${inCall ? `<span class="live">${icon('volume', 13)}</span>` : d.unread ? `<span class="badge">${d.unread > 99 ? '99+' : d.unread}</span>` : ''}
      <span class="dm-x" data-hide="${d.id}" title="Close conversation">${icon('x', 13)}</span></button>`;
  }).join('') || `<div class="side-empty">No DMs yet. Tap a member to message them.</div>`;
  $$('.dm', el).forEach((b) => b.onclick = (e) => {
    const x = e.target.closest('[data-hide]');
    if (x) { e.stopPropagation(); return hideDM(Number(x.dataset.hide)); }
    openChannel(Number(b.dataset.dm));
  });
  updateTitle();
}
async function hideDM(id) {
  try { await api(`/api/dms/${id}`, { method: 'DELETE' }); } catch (x) { return toast(x.message); }
  S.dms = S.dms.filter((d) => d.id !== id); S.messages.delete(id);
  renderDMs();
  if (S.channel === id && S.channels[0]) openChannel(S.channels[0].id);
  toast('Conversation closed. It comes back if someone messages you.');
}
async function loadDMs() {
  const r = await api('/api/dms').catch(() => null);
  if (r) { S.dms = r.dms; renderDMs(); }
}
async function openDM(userId) {
  const r = await api('/api/dms', { method: 'POST', body: { userId } }).catch((e) => { toast(e.message); return null; });
  if (!r) return;
  const i = S.dms.findIndex((d) => d.id === r.dm.id);
  if (i >= 0) S.dms[i] = r.dm; else S.dms.unshift(r.dm);
  renderDMs();
  openChannel(r.dm.id);
}
let readTimer = null;
function markRead(channelId) {
  const d = S.dms.find((x) => x.id === channelId); if (!d) return;
  d.unread = 0; renderDMs();
  clearTimeout(readTimer);
  readTimer = setTimeout(() => api(`/api/channels/${channelId}/read`, { method: 'POST', body: {} }).catch(() => {}), 400);
}
function sheetNewDM() {
  const people = [...S.members.values()].filter((u) => u.id !== S.me.id);
  sheet(`<h3>New message</h3><p class="sub">Message anyone in ${esc(teamOf(S.team)?.name || 'your team')}.</p>
    <input class="input" id="pq" placeholder="Search people" autocomplete="off">
    <div class="repo-pick" id="pl"></div>
    <div class="row"><button type="button" class="btn btn-secondary" data-close>Close</button></div>`, (el) => {
    const draw = () => {
      const t = $('#pq', el).value.toLowerCase();
      $('#pl', el).innerHTML = people.filter((u) => !t || u.name.toLowerCase().includes(t) || u.handle.includes(t))
        .map((u) => `<button class="rp" data-u="${u.id}">${avatar(u)}<div><b>${esc(u.name)}</b><span>@${esc(u.handle)}${u.status ? ' · ' + esc(u.status) : ''}</span></div>${u.online ? '<small style="color:var(--green)">online</small>' : ''}</button>`).join('')
        || `<div class="empty" style="padding:14px;color:var(--label-3)">${people.length ? 'Nobody matches.' : 'Invite people to your team first.'}</div>`;
      $$('[data-u]', el).forEach((b) => b.onclick = () => { closeScrim(); openDM(Number(b.dataset.u)); });
    };
    $('#pq', el).oninput = draw; draw();
  });
}

function renderHeader() {
  const c = channel(S.channel), el = $('#chHead'); if (!c || !el) return;
  const inCall = (S.calls[c.id] || []).length;
  const mine = Call.channelId === c.id;
  const o = c.dm ? dmOthers(S.dms.find((d) => d.id === c.id)) : [];
  el.innerHTML = `
    <button class="icon-btn menu-toggle" id="navToggle" title="Menu">${icon('menu')}</button>
    ${c.dm
      ? `<span class="head-av">${avatar(o[0] || S.me)}${o.some((u) => u.online) ? '<span class="presence on"></span>' : ''}</span><h1>${esc(c.name)}</h1>`
      : `<button class="ch-title" id="chTitle" title="Channel details">${c.icon ? `<img class="head-ico" src="${esc(c.icon)}" alt="">` : `<span class="hash">${c.private ? icon('lock', 17) : '#'}</span>`}<h1>${esc(c.name)}</h1>${icon('chevron', 13)}</button>`}
    <div class="topic">${esc(c.topic || '')}</div>
    <div class="tools">
      ${mine ? `<div class="seg view-seg"><button class="${S.view === 'chat' ? 'on' : ''}" data-view="chat">${icon('chat', 14)}<span>Chat</span></button><button class="${S.view === 'call' ? 'on' : ''}" data-view="call">${icon('video', 14)}<span>Call</span></button></div>` : ''}
      <button class="icon-btn" id="canvasBtn" title="Canvas">${icon('canvas')}</button>
      <button class="icon-btn" id="filesBtn" title="Files &amp; links">${icon('file')}</button>
      <button class="icon-btn" id="pinsBtn" title="Pinned messages">${icon('pin')}</button>
      <button class="icon-btn" id="schedBtn" title="Schedule a meet">${icon('calendar')}</button>
      ${c.dm && o.length === 1 ? `<button class="icon-btn" id="pingBtn" title="Ping ${esc(o[0].name.split(' ')[0])}">${icon('wave')}</button>` : ''}
      <button class="btn btn-secondary join-call ${inCall && !mine ? 'live' : ''} ${mine ? 'leave' : ''}" id="callBtn">
        ${icon(mine ? 'hangup' : 'phone', 15)}<span>${mine ? 'Leave' : inCall ? `Join · ${inCall}` : 'Call'}</span></button>
      <button class="icon-btn ${S.inspector ? 'on' : ''}" id="inspBtn" title="Details">${icon('sidebar')}</button>
      ${S.me.guest ? `<a class="btn btn-primary guest-cta" href="/signup" title="Keep your chats, make workspaces">Sign up</a>` : ''}
    </div>`;
  $('#callBtn').onclick = () => (mine ? Call.leave() : Call.join(c.id));
  $('#pingBtn') && ($('#pingBtn').onclick = () => Social.ping(o[0].id));
  $('#schedBtn').onclick = () => Meets.openScheduler(c.id);
  $('#pinsBtn').onclick = () => sheetPins(c.id);
  $('#canvasBtn').onclick = () => Canvas.openForChannel(c.id);
  $('#filesBtn').onclick = () => Lay.filesSheet(c);

  $('#chTitle') && ($('#chTitle').onclick = () => Spaces.channelSheet(c.id));
  $('#inspBtn').onclick = () => setInspector(!S.inspector);
  $('#navToggle').onclick = () => $('#app').classList.toggle('nav-open');
  $$('[data-view]', el).forEach((b) => b.onclick = () => { S.view = b.dataset.view; renderHeader(); renderCallView(); });
  $('#input').placeholder = c.dm ? `Message ${c.name}` : `Message #${c.name}`;
}

function setInspector(open) {
  S.inspector = open; store.set('inspector', open);
  $('#app').classList.toggle('inspector-open', open);
  renderHeader();
  if (open) renderInspector();
}

function renderCallPill() {
  const el = $('#callPill'); if (!el) return;
  if (!Call.channelId || !channel(Call.channelId)) { el.innerHTML = ''; return; }
  const c = channel(Call.channelId);
  el.innerHTML = `<div class="call-pill" id="cp">${icon('volume', 15)} <span class="cp-name">${c.dm ? '' : '#'}${esc(c.name)}</span><span id="callTimer">${clock((Date.now() - Call.startedAt) / 1000)}</span>
    <button class="cp-btn" id="cpMute" title="${Call.muted ? 'Unmute' : 'Mute'}">${icon(Call.muted ? 'micOff' : 'mic', 15)}</button>
    <button class="cp-btn red" id="cpLeave" title="Leave">${icon('hangup', 15)}</button></div>`;
  $('#cp').onclick = (e) => { if (e.target.closest('.cp-btn')) return; S.view = 'call'; openChannel(Call.channelId); };
  $('#cpMute').onclick = () => Call.toggleMute();
  $('#cpLeave').onclick = () => Call.leave();
}
setInterval(() => { const t = $('#callTimer'); if (t && Call.channelId) t.textContent = clock((Date.now() - Call.startedAt) / 1000); }, 1000);

function updateTitle() {
  let n = 0; for (const v of S.unread.values()) n += v;
  for (const v of S.teamUnread.values()) n += v;
  for (const d of S.dms) n += d.unread || 0;
  n += (typeof Social !== 'undefined' && Social.unread) || 0;
  document.title = n ? `(${n}) Hack Yap` : 'Hack Yap';
}

// ====================================================================== teams + channels
async function openTeam(id, refresh = false) {
  const data = await api(`/api/teams/${id}`).catch((e) => { toast(e.message); return null; });
  if (!data) return;
  if (S.team !== id) { S.messages.clear(); S.hasMore.clear(); S.unread.clear(); S.mentions.clear(); }
  S.team = id; store.set('team', id);
  document.body.classList.toggle('in-huddle', teamOf(id)?.kind === 'huddle');
  S.teamUnread.delete(id);
  S.channels = data.channels;
  S.members = new Map(data.members.map((u) => [u.id, u]));
  S.badges = data.badges || [];
  S.calls = data.calls;
  S.offset = data.serverNow - Date.now();
  $('#teamName').textContent = teamOf(id)?.name || '';
  renderRail(); renderMembers();
  const saved = store.get('ch.' + id);
  const ch = refresh && channel(S.channel) ? S.channel : channel(saved) ? saved : S.channels[0]?.id;
  if (refresh) S.messages.delete(ch);
  await openChannel(ch);
  FM.renderSide();
}

async function openChannel(id) {
  if (!channel(id)) return;
  FM.hide();
  const c = channel(id);
  if (S.channel !== id && Call.channelId !== id) S.view = 'chat';
  S.channel = id;
  if (!c.dm) store.set('ch.' + S.team, id); else markRead(id);
  S.unread.delete(id); S.mentions.delete(id);
  $('#app').classList.remove('nav-open');
  renderChannels(); renderDMs(); renderHeader(); renderTyping(); renderCallPill(); renderCallView();
  if (!S.messages.has(id)) {
    $('#feed').innerHTML = '';
    const r = await api(`/api/channels/${id}/messages`).catch(() => ({ messages: [] }));
    S.messages.set(id, r.messages);
    S.hasMore.set(id, r.messages.length >= 60);
  }
  if (S.channel !== id) return;
  renderFeed();
  scrollBottom(true);
  renderInspector();
  if (window.matchMedia('(hover: hover)').matches) $('#input').focus();
}

// ====================================================================== markdown
const htmlCache = new Map();
function md(src, mentionsMe) {
  const out = [];
  const parts = String(src).split(/```([\w+#.-]*)[ \t]*\n?([\s\S]*?)```/g);
  for (let i = 0; i < parts.length; i++) {
    if (i % 3 === 0) { if (parts[i].trim() || parts[i].includes('\n')) out.push(inline(parts[i].replace(/^\n+|\n+$/g, ''), mentionsMe)); }
    else if (i % 3 === 1) {
      const lang = parts[i] || '', code = parts[i + 1].replace(/\n$/, '');
      let html = esc(code);
      try {
        if (window.hljs) html = lang && hljs.getLanguage(lang) ? hljs.highlight(code, { language: lang }).value : hljs.highlightAuto(code).value;
      } catch {}
      out.push(`<div class="code"><div class="code-head">${esc(lang || 'code')}<button data-copy>${icon('copy', 13)} Copy</button></div><pre><code>${html}</code></pre></div>`);
      i++;
    }
  }
  return out.join('');
}
function inline(text, mentionsMe) {
  if (!text) return '';
  const emojiOnly = /^\s*(\p{Extended_Pictographic}️?\s*){1,3}$/u.test(text);
  if (emojiOnly) return `<p class="big-emoji">${esc(text.trim())}</p>`;
  const codes = [];
  let s = esc(text).replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  s = s
    .replace(/(^|\n)&gt; ?([^\n]*)/g, '$1<blockquote>$2</blockquote>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,!?:;]|$)/g, '$1<em>$2</em>')
    .replace(/~~([^~\n]+)~~/g, '<s>$1</s>')
    .replace(/\bhttps?:\/\/[^\s<]+[^\s<.,:;"')\]!?]/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`)
    .replace(/(^|[^\w/])@([a-z0-9_]{2,20})\b/g, (_, p, h) => {
      const known = [...S.members.values()].some((u) => u.handle === h) || ['here', 'channel', 'everyone'].includes(h);
      if (!known) return `${p}@${h}`;
      return `${p}<span class="mention ${h === S.me.handle || ['here', 'channel', 'everyone'].includes(h) ? 'me' : ''}">@${h}</span>`;
    })
    .replace(/\n/g, '<br>')
    .replace(/\u0000(\d+)\u0000/g, (_, n) => `<code class="inline">${codes[n]}</code>`);
  return `<p>${s}</p>`;
}
const mentionsMe = (body) => new RegExp(`(^|[^\\w/])@(${S.me.handle}|here|channel|everyone)\\b`).test(body);
const ytIds = (body) => [...new Set([...String(body).matchAll(/(?:youtu\.be\/|[?&]v=|\/shorts\/)([A-Za-z0-9_-]{11})/g)].map((m) => m[1]))].slice(0, 2);

// ====================================================================== feed
function messageHTML(m, prev) {
  const u = user(m.userId);
  const first = !prev || prev.userId !== m.userId || m.at - prev.at > 5 * 60 * 1000 || dayKey(prev.at) !== dayKey(m.at) || m.alsoChannel || prev.thread?.count;
  const key = m.id + ':' + m.body.length + ':' + (m.editedAt || 0);
  let body = htmlCache.get(key);
  if (!body) { body = md(m.body); if (m.id > 0) htmlCache.set(key, body); }
  const yt = ytIds(m.body).map((id) => `<button class="yt-chip" data-yt="${id}"><img src="https://i.ytimg.com/vi/${id}/mqdefault.jpg" alt=""><span><b>Play on your frequency</b><br><span style="color:var(--label-3)">Ad-free, synced for anyone tuned in</span></span></button>`).join('');
  const reacts = Object.entries(m.reactions || {}).map(([e, ids]) =>
    `<button class="reaction ${ids.includes(S.me.id) ? 'me' : ''}" data-react="${esc(e)}" title="${esc(ids.map((i) => user(i).name).join(', '))}">${esc(e)} ${ids.length}</button>`).join('');
  const repos = ghRepos(m.body).map((r) => `<a class="repo-card" data-repo="${esc(r)}" href="https://github.com/${esc(r)}" target="_blank" rel="noopener">${repoCardInner(r)}</a>`).join('');
  const rq = m.replyTo ? (m.replyTo.deleted
    ? `<div class="reply-quote gone">${icon('reply', 12)} Original message was deleted</div>`
    : `<button class="reply-quote" data-jumpmsg="${m.replyTo.id}">${icon('reply', 12)}${avatar(user(m.replyTo.userId))}<b>${esc(user(m.replyTo.userId).name.split(' ')[0])}</b><span>${esc(m.replyTo.body || (m.replyTo.files ? 'Attachment' : ''))}</span></button>`) : '';
  return `<div data-uid="${m.userId}" class="msg ${first || m.replyTo ? 'first' : ''} ${m.pending ? 'pending' : ''} ${m.pinnedBy ? 'pinned' : ''} ${mentionsMe(m.body) && m.userId !== S.me.id ? 'mentioned' : ''}" data-id="${m.id}">
    ${first || m.replyTo ? avatar(u) : `<div class="gutter">${timeOf(m.at)}</div>`}
    <div>
      ${m.pinnedBy ? `<div class="pin-flag">${icon('pin', 11)} Pinned by ${m.pinnedBy === S.me.id ? 'you' : esc(user(m.pinnedBy).name.split(' ')[0])}</div>` : ''}
      ${rq}
      ${first || m.replyTo ? `<div class="meta"><a class="who-link" href="/${esc(u.handle)}" target="_blank"><b>${esc(u.name)}</b></a>${Spaces.badgesHTML(u.id, m.channelId)}<span class="handle">@${esc(u.handle)}</span><time>${timeOf(m.at)}</time></div>` : ''}
      ${Spaces.threadRefHTML(m)}${m.body ? `<div class="body">${body}${m.editedAt ? ' <span class="edited" title="Edited ' + esc(new Date(m.editedAt).toLocaleString()) + '">(edited)</span>' : ''}</div>` : ''}${filesHTML(m.files)}${yt}${repos}
      ${reacts ? `<div class="reactions">${reacts}</div>` : ''}${Spaces.threadSummaryHTML(m)}
    </div>
    ${m.pending ? '' : `<div class="msg-tools">${['👍', '🔥', '😂', '✅'].map((e) => `<button data-react="${e}" title="React">${e}</button>`).join('')}
      ${m.threadRoot ? '' : `<button data-msgact="thread" title="Reply in thread">${icon('thread', 15)}</button>`}
      <button data-msgact="reply" title="Quote reply">${icon('reply', 15)}</button>
      ${S.saved.has(m.id) ? `<button data-msgact="save" title="Remove from saved" class="on">${icon('bookmarkFill', 15)}</button>` : `<button data-msgact="save" title="Save for later">${icon('bookmark', 15)}</button>`}
      <button data-msgact="more" title="More">${icon('dots', 15)}</button></div>`}
  </div>`;
}

// ---- message actions (Slack-style ⋯ menu, right-click, long-press)
const msgById = (id) => (S.messages.get(S.channel) || []).find((x) => x.id === id);
const isOwner = () => Spaces.canManage(channel(S.channel));
function msgAction(a, m, anchor) {
  if (a === 'reply') return setReply(m);
  if (a === 'thread') return Spaces.openThread(m.id);
  if (a === 'save') return toggleSave(m);
  if (a === 'more') return msgMenu(anchor, m);
}
function msgMenu(anchor, m) {
  const mine = m.userId === S.me.id;
  const menu = popMenu(anchor, `
    <div class="mi-react">${['👍', '❤️', '🔥', '😂', '😮', '🙏', '✅', '🚀'].map((e) => `<button data-e="${e}">${e}</button>`).join('')}</div><hr>
    ${m.threadRoot ? '' : `<div class="mi" data-a="thread">${icon('thread', 16)} Reply in thread</div>`}
    <div class="mi" data-a="reply">${icon('reply', 16)} Quote reply</div>
    <div class="mi" data-a="save">${icon(S.saved.has(m.id) ? 'bookmarkFill' : 'bookmark', 16)} ${S.saved.has(m.id) ? 'Remove from saved' : 'Save for later'}</div>
    <div class="mi" data-a="pin">${icon('pin', 16)} ${m.pinnedBy ? 'Unpin from channel' : 'Pin to channel'}</div>
    <div class="mi" data-a="unread">${icon('unread', 16)} Mark unread</div><hr>
    ${m.body ? `<div class="mi" data-a="copy">${icon('copy', 16)} Copy text</div>` : ''}
    <div class="mi" data-a="link">${icon('link', 16)} Copy link</div>
    ${mine && m.body !== undefined ? `<hr><div class="mi" data-a="edit">${icon('edit', 16)} Edit message <span class="kbd" style="margin-left:auto">↑</span></div>` : ''}
    ${mine || isOwner() ? `<div class="mi danger" data-a="delete">${icon('trash', 16)} Delete message</div>` : ''}`, 'below');
  menu.classList.add('msg-menu');
  menu.onclick = (e) => {
    const em = e.target.closest('[data-e]')?.dataset.e;
    if (em) { menu.remove(); send({ t: 'react', messageId: m.id, emoji: em }); return; }
    const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
    menu.remove();
    ({
      reply: () => setReply(m),
      thread: () => Spaces.openThread(m.id),
      save: () => toggleSave(m),
      pin: () => send({ t: 'pin', messageId: m.id }),
      unread: () => markUnreadFrom(m),
      copy: () => { navigator.clipboard.writeText(m.body); toast('Copied'); },
      link: () => { navigator.clipboard.writeText(`${location.origin}/app?open=${m.channelId}&msg=${m.id}`); toast('Link copied'); },
      edit: () => startEdit(m),
      delete: () => confirmDelete(m),
    })[a]?.();
  };
}
function setReply(m) {
  S.reply = m ? { id: m.id, channelId: m.channelId } : null;
  const bar = $('#replyBar'); if (!bar) return;
  if (!m) { bar.classList.remove('show'); bar.innerHTML = ''; return; }
  bar.innerHTML = `${icon('reply', 14)}<span>Replying to <b>${esc(user(m.userId).name.split(' ')[0])}</b> <em>${esc((m.body || 'Attachment').slice(0, 90))}</em></span><button class="icon-btn" id="replyX" title="Cancel (Esc)">${icon('x', 14)}</button>`;
  bar.classList.add('show');
  $('#replyX').onclick = () => setReply(null);
  $('#input').focus();
}
async function toggleSave(m) {
  const r = await api('/api/saved', { method: 'POST', body: { messageId: m.id } }).catch((e) => { toast(e.message); return null; });
  if (!r) return;
  r.saved ? S.saved.add(m.id) : S.saved.delete(m.id);
  toast(r.saved ? 'Saved for later' : 'Removed from saved');
  renderFeed({ keep: true });
}
function markUnreadFrom(m) {
  const list = S.messages.get(S.channel) || [];
  const n = list.filter((x) => x.at >= m.at && x.userId !== S.me.id).length || 1;
  const d = S.dms.find((x) => x.id === m.channelId);
  if (d) { d.unread = n; api(`/api/channels/${m.channelId}/read`, { method: 'POST', body: { at: m.at - 1 } }).catch(() => {}); renderDMs(); }
  else { S.unread.set(m.channelId, n); renderChannels(); }
  updateTitle();
  toast('Marked unread from here');
}
function startEdit(m) {
  const el = $(`.msg[data-id="${m.id}"]`); if (!el) return;
  $$('.msg.editing').forEach((x) => x.classList.remove('editing'));
  el.classList.add('editing');
  const host = el.querySelector('.body') || el.querySelector(':scope > div');
  const box = document.createElement('div');
  box.className = 'edit-box';
  box.innerHTML = `<textarea rows="1">${esc(m.body)}</textarea><div class="edit-bar"><span>Esc to cancel · Enter to save</span><button class="btn btn-secondary" data-x>Cancel</button><button class="btn btn-primary" data-s>Save</button></div>`;
  host.replaceWith(box);
  const ta = box.querySelector('textarea');
  const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.min(320, ta.scrollHeight) + 'px'; };
  fit(); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
  const done = () => { el.classList.remove('editing'); renderFeed({ keep: true }); $('#input').focus(); };
  const save = () => {
    const v = ta.value.trim();
    if (!v && !(m.files || []).length) return confirmDelete(m);
    if (v !== m.body) { send({ t: 'edit', messageId: m.id, body: v }); m.body = v; m.editedAt = Date.now(); }
    done();
  };
  ta.oninput = fit;
  ta.onkeydown = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(); }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); save(); }
  };
  box.querySelector('[data-x]').onclick = done;
  box.querySelector('[data-s]').onclick = save;
}
function confirmDelete(m) {
  sheet(`<h3>Delete message?</h3><p class="sub">This can’t be undone. It disappears for everyone.</p>
    <div class="del-preview">${avatar(user(m.userId))}<div><b>${esc(user(m.userId).name)}</b><span>${esc((m.body || 'Attachment').slice(0, 200))}</span></div></div>
    <div class="row"><button type="button" class="btn btn-secondary" data-close>Cancel</button><button class="btn btn-primary danger-btn" id="delGo">Delete</button></div>`, (el) => {
    $('#delGo', el).onclick = () => { send({ t: 'delete', messageId: m.id }); closeScrim(); toast('Message deleted'); };
    $('#delGo', el).focus();
  });
}
function flashMsg(id) {
  const el = $(`.msg[data-id="${id}"]`);
  if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 2200); }
  else Social.jump({ read: true, channelId: S.channel, messageId: id });
}
function msgListSheet(title, sub, items, empty) {
  sheet(`<h3>${title}</h3><p class="sub">${sub}</p><div class="msg-list">${items.map((m) => `
      <button class="ml-item" data-ch="${m.channelId}" data-id="${m.id}" data-team="${m.teamId || ''}" data-dm="${m.dm ? 1 : ''}">
        ${avatar(m.user || user(m.userId))}<div><div class="ml-top"><b>${esc((m.user || user(m.userId)).name)}</b><span>${m.channelName ? '#' + esc(m.channelName) + ' · ' : ''}${new Date(m.at).toLocaleDateString([], { month: 'short', day: 'numeric' })}</span></div>
        <span class="ml-body">${esc((m.body || 'Attachment').slice(0, 220))}</span></div></button>`).join('') || `<div class="ml-empty">${empty}</div>`}</div>
    <div class="row"><button type="button" class="btn btn-secondary" data-close>Close</button></div>`, (el) => {
    $$('.ml-item', el).forEach((b) => b.onclick = () => {
      closeScrim();
      Social.jump({ read: true, channelId: Number(b.dataset.ch), messageId: Number(b.dataset.id), teamId: Number(b.dataset.team) || null, dm: !!b.dataset.dm });
    });
  });
}
async function sheetPins(channelId) {
  const r = await api(`/api/channels/${channelId}/pins`).catch(() => ({ pins: [] }));
  const c = channel(channelId);
  msgListSheet(`${icon('pin', 18)} Pinned`, `In ${c?.dm ? esc(c.name) : '#' + esc(c?.name || '')}`, r.pins, 'Nothing pinned yet. Use ⋯ → Pin to channel on any message.');
}
async function sheetSaved() {
  const r = await api('/api/saved').catch(() => ({ saved: [] }));
  msgListSheet(`${icon('bookmark', 18)} Saved for later`, 'Only you can see this list.', r.saved, 'Nothing saved. Tap the bookmark on any message to keep it here.');
}
// right-click and long-press open the ⋯ menu
document.addEventListener('contextmenu', (e) => {
  const el = e.target.closest('.feed .msg[data-id]');
  if (!el || e.target.closest('a, .edit-box, video, audio') || Number(el.dataset.id) < 0) return;
  e.preventDefault();
  const m = msgById(Number(el.dataset.id)); if (!m) return;
  const anchor = document.createElement('span');
  Object.assign(anchor.style, { position: 'fixed', left: e.clientX + 'px', top: e.clientY + 'px', width: '1px', height: '1px' });
  document.body.appendChild(anchor); msgMenu(anchor, m); setTimeout(() => anchor.remove(), 0);
});
let pressT = null;
document.addEventListener('touchstart', (e) => {
  const el = e.target.closest('.feed .msg[data-id]');
  if (!el || e.target.closest('a, button, .edit-box, video, audio') || Number(el.dataset.id) < 0) return;
  pressT = setTimeout(() => { const m = msgById(Number(el.dataset.id)); if (m) { navigator.vibrate?.(12); msgMenu(el.querySelector('.meta') || el, m); } }, 480);
}, { passive: true });
for (const ev of ['touchend', 'touchmove', 'touchcancel']) document.addEventListener(ev, () => clearTimeout(pressT), { passive: true });

// ---- attachments
const fmtSize = (b) => b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} B`;
function filesHTML(files) {
  if (!files || !files.length) return '';
  const imgs = files.filter((f) => /^image\/(png|jpeg|gif|webp|avif)$/.test(f.mime));
  const vids = files.filter((f) => /^video\//.test(f.mime));
  const auds = files.filter((f) => /^audio\//.test(f.mime));
  const rest = files.filter((f) => !imgs.includes(f) && !vids.includes(f) && !auds.includes(f));
  let h = '';
  if (imgs.length) h += `<div class="att-grid n${Math.min(imgs.length, 4)}">${imgs.map((f) => {
    const ar = f.w && f.h ? `aspect-ratio:${f.w}/${f.h};` : '';
    return `<button class="att-img" data-lightbox="${esc(f.url)}" style="${imgs.length === 1 ? ar : ''}" title="${esc(f.name)}"><img src="${esc(f.url)}" alt="${esc(f.name)}" loading="lazy"></button>`;
  }).join('')}</div>`;
  h += vids.map((f) => `<video class="att-video" src="${esc(f.url)}" controls preload="metadata" playsinline></video>`).join('');
  h += auds.map((f) => `<div class="att-file"><span class="att-ic">${icon('music', 16)}</span><div><b>${esc(f.name)}</b><audio src="${esc(f.url)}" controls preload="none"></audio></div></div>`).join('');
  h += rest.map((f) => {
    const ext = (f.name.match(/\.([a-z0-9]{1,6})$/i) || [, 'file'])[1].toUpperCase();
    return `<a class="att-file" href="${esc(f.url)}" download="${esc(f.name)}"><span class="att-ic ext">${esc(ext)}</span><div><b>${esc(f.name)}</b><span>${fmtSize(f.size)}</span></div>${icon('download', 16)}</a>`;
  }).join('');
  return `<div class="atts">${h}</div>`;
}
function openLightbox(url) {
  const s = $('#scrim');
  s.innerHTML = `<div class="lightbox"><img src="${esc(url)}" alt=""><div class="lb-bar"><a class="btn btn-secondary" href="${esc(url)}" target="_blank" rel="noopener">Open original</a><button class="btn btn-secondary" data-close>Close</button></div></div>`;
  s.classList.add('show', 'dark');
  $$('[data-close]', s).forEach((b) => b.onclick = () => { s.classList.remove('dark'); closeScrim(); });
}

// ---- GitHub repo cards
const repoCache = new Map();
const LANG_COLORS = { JavaScript: '#f1e05a', TypeScript: '#3178c6', Python: '#3572A5', Go: '#00ADD8', Rust: '#dea584', Java: '#b07219', 'C++': '#f34b7d', C: '#555', 'C#': '#178600', Kotlin: '#A97BFF', Swift: '#F05138', HTML: '#e34c26', CSS: '#563d7c', Shell: '#89e051', Ruby: '#701516', Dart: '#00B4AB', Nix: '#7e7eff', Svelte: '#ff3e00', Vue: '#41b883' };
const NOT_REPOS = new Set(['orgs', 'settings', 'marketplace', 'features', 'topics', 'sponsors', 'login', 'about', 'pricing', 'explore', 'notifications', 'new', 'apps']);
function ghRepos(body) {
  const out = new Set();
  for (const m of String(body).matchAll(/https?:\/\/github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9_.-]{1,100})/g)) {
    const repo = m[2].replace(/\.git$/, '');
    if (!NOT_REPOS.has(m[1].toLowerCase())) out.add(`${m[1]}/${repo}`);
  }
  return [...out].slice(0, 3);
}
function repoCardInner(full) {
  const r = repoCache.get(full);
  if (!r || r === 'loading') return `<span class="rc-top">${icon('github', 15)}<b>${esc(full)}</b></span><span class="rc-desc">Loading repo…</span>`;
  if (r === 'missing') return `<span class="rc-top">${icon('github', 15)}<b>${esc(full)}</b></span><span class="rc-desc">Private or not found</span>`;
  const ago = (() => { const s = (Date.now() - new Date(r.updated)) / 1000; for (const [n, u] of [[31536000, 'y'], [2592000, 'mo'], [86400, 'd'], [3600, 'h'], [60, 'm']]) if (s >= n) return `${Math.floor(s / n)}${u} ago`; return 'just now'; })();
  return `<span class="rc-top"><img src="${esc(r.owner_avatar)}" alt=""><b>${esc(r.owner)}/<span>${esc(r.name)}</span></b></span>
    <span class="rc-desc">${esc(r.description || 'No description')}</span>
    <span class="rc-meta">${r.language ? `<span><i style="background:${LANG_COLORS[r.language] || '#8e8e93'}"></i>${esc(r.language)}</span>` : ''}
      <span>${icon('star', 12)} ${r.stars}</span><span>${icon('fork', 12)} ${r.forks}</span><span>pushed ${ago}</span></span>`;
}
function hydrateRepos() {
  for (const el of $$('.repo-card[data-repo]')) {
    const full = el.dataset.repo;
    if (repoCache.has(full)) { el.innerHTML = repoCardInner(full); continue; }
    repoCache.set(full, 'loading');
    const [o, n] = full.split('/');
    api(`/api/gh/repo/${o}/${n}`).then((r) => repoCache.set(full, r)).catch(() => repoCache.set(full, 'missing'))
      .finally(() => $$(`.repo-card[data-repo="${CSS.escape(full)}"]`).forEach((x) => (x.innerHTML = repoCardInner(full))));
  }
}

function renderFeed({ keep = false } = {}) {
  const feed = $('#feed'); const c = channel(S.channel); if (!feed || !c) return;
  const list = S.messages.get(S.channel) || [];
  const atBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80;
  const prevH = feed.scrollHeight, prevTop = feed.scrollTop;
  let html = '';
  if (!S.hasMore.get(S.channel)) {
    if (c.dm) {
      const o = dmOthers(S.dms.find((d) => d.id === c.id));
      html += `<div class="feed-start dm-start">${o.slice(0, 3).map((u) => avatar(u, 'xl')).join('')}<h3>${esc(c.name)}</h3>
        <p>This is the start of your conversation${o.length === 1 ? ` with <b>@${esc(o[0].handle)}</b>` : ''}. Only the people here can see it.</p></div>`;
    } else html += `<div class="feed-start"><div class="big">#</div><h3>Welcome to #${esc(c.name)}</h3><p>${esc(c.topic || 'This is the very beginning of the channel.')}</p></div>`;
  }
  let prev = null;
  for (const m of list) {
    if (!prev || dayKey(prev.at) !== dayKey(m.at)) html += `<div class="day">${dayLabel(m.at)}</div>`;
    html += messageHTML(m, prev);
    prev = m;
  }
  feed.innerHTML = html;
  hydrateRepos();
  if (keep) feed.scrollTop = atBottom ? feed.scrollHeight : prevTop + (feed.scrollHeight - prevH) * 0;
  else if (atBottom) feed.scrollTop = feed.scrollHeight;
}

$('#app').addEventListener('click', (e) => {
  const r = e.target.closest('[data-react]');
  if (r) { const id = Number(r.closest('.msg')?.dataset.id); if (id > 0) send({ t: 'react', messageId: id, emoji: r.dataset.react }); return; }
  const cp = e.target.closest('[data-copy]');
  if (cp) { navigator.clipboard.writeText(cp.closest('.code').querySelector('code').innerText); cp.innerHTML = `${icon('check', 13)} Copied`; setTimeout(() => cp.innerHTML = `${icon('copy', 13)} Copy`, 1400); return; }
  const ma = e.target.closest('[data-msgact]');
  if (ma) { const m = msgById(Number(ma.closest('.msg')?.dataset.id)); if (m) msgAction(ma.dataset.msgact, m, ma); return; }
  const th = e.target.closest('[data-thread]');
  if (th) { Spaces.openThread(Number(th.dataset.thread)); return; }
  const jm = e.target.closest('[data-jumpmsg]');
  if (jm) { flashMsg(Number(jm.dataset.jumpmsg)); return; }
  const ct = e.target.closest('[data-copytext]');
  if (ct) { const id = Number(ct.closest('.msg').dataset.id); const m = (S.messages.get(S.channel) || []).find((x) => x.id === id); if (m) { navigator.clipboard.writeText(m.body); toast('Copied'); } return; }
  const lb = e.target.closest('[data-lightbox]');
  if (lb) { openLightbox(lb.dataset.lightbox); return; }
  const who = e.target.closest('.msg .who-link, .msg > .avatar');
  if (who && !e.ctrlKey && !e.metaKey) { e.preventDefault(); const id = Number(who.closest('.msg').dataset.uid); if (id) People.open(id); return; }
  const yt = e.target.closest('[data-yt]');
  if (yt) { FM.playQuery(`https://youtu.be/${yt.dataset.yt}`); return; }
});

function scrollBottom(force) {
  const feed = $('#feed'); if (!feed) return;
  if (force) feed.scrollTop = feed.scrollHeight;
  $('#jump').classList.remove('show');
}
let loadingOlder = false;
async function onFeedScroll() {
  const feed = $('#feed');
  if (feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80) $('#jump').classList.remove('show');
  if (feed.scrollTop < 120 && !loadingOlder && S.hasMore.get(S.channel)) {
    loadingOlder = true;
    const ch = S.channel, list = S.messages.get(ch) || [];
    const first = list.find((m) => m.id > 0);
    const r = await api(`/api/channels/${ch}/messages?before=${first ? first.id : 0}`).catch(() => ({ messages: [] }));
    if (ch === S.channel) {
      S.messages.set(ch, [...r.messages, ...list]);
      S.hasMore.set(ch, r.messages.length >= 60);
      const h = feed.scrollHeight, top = feed.scrollTop;
      renderFeed();
      feed.scrollTop = top + (feed.scrollHeight - h);
    }
    loadingOlder = false;
  }
}

function onMessage(m) {
  const msg = m.message;
  if (Spaces.onMessage(m)) return; // thread-only reply: lives in the thread panel
  const isDM = !!m.dm;
  if (!isDM && m.teamId !== S.team) {
    if (msg.userId !== S.me.id) { S.teamUnread.set(m.teamId, (S.teamUnread.get(m.teamId) || 0) + 1); renderRail(); updateTitle(); }
    return;
  }
  const here = msg.channelId === S.channel && !FM.open;
  if (isDM) {
    const d = S.dms.find((x) => x.id === msg.channelId);
    if (!d) loadDMs();
    else {
      d.last = { body: msg.body || (msg.files?.length ? 'Attachment' : ''), userId: msg.userId, at: msg.at };
      if (msg.userId !== S.me.id) { if (here && !document.hidden) markRead(d.id); else d.unread = (d.unread || 0) + 1; }
      renderDMs();
    }
    if (msg.userId !== S.me.id && (document.hidden || !here)) notify(`${user(msg.userId).name}`, msg.body || 'Attachment', msg.channelId);
  }
  const list = S.messages.get(msg.channelId);
  if (list) {
    const i = m.nonce ? list.findIndex((x) => x.nonce === m.nonce) : -1;
    if (i >= 0) list[i] = msg; else list.push(msg);
  }
  const t = S.typing.get(msg.channelId); if (t && t.has(msg.userId)) { clearTimeout(t.get(msg.userId)); t.delete(msg.userId); renderTyping(); }
  if (msg.channelId === S.channel) {
    const feed = $('#feed');
    const atBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 120;
    renderFeed({ keep: true });
    if (atBottom || msg.userId === S.me.id) scrollBottom(true);
    else $('#jump').classList.add('show');
    if (!isDM && document.hidden && msg.userId !== S.me.id) { S.unread.set(msg.channelId, (S.unread.get(msg.channelId) || 0) + 1); updateTitle(); }
  } else if (!isDM && msg.userId !== S.me.id) {
    S.unread.set(msg.channelId, (S.unread.get(msg.channelId) || 0) + 1);
    if (mentionsMe(msg.body)) { S.mentions.set(msg.channelId, (S.mentions.get(msg.channelId) || 0) + 1); notify(`${user(msg.userId).name} in #${channel(msg.channelId)?.name}`, msg.body, msg.channelId); }
    renderChannels();
  }
}
/** Desktop notification for DMs and mentions (only if the user allowed them). */
function notify(title, body, channelId) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(title, { body: String(body).slice(0, 140), icon: '/favicon.svg', tag: `ch${channelId}` });
    n.onclick = () => { window.focus(); openChannel(channelId); n.close(); };
  } catch {}
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !S.channel) return;
  S.unread.delete(S.channel);
  if (channel(S.channel)?.dm) markRead(S.channel);
  updateTitle();
});

// ====================================================================== typing
function onTyping(m) {
  const map = S.typing.get(m.channelId) || new Map();
  clearTimeout(map.get(m.userId));
  map.set(m.userId, setTimeout(() => { map.delete(m.userId); renderTyping(); }, 4000));
  S.typing.set(m.channelId, map);
  renderTyping();
}
function renderTyping() {
  const el = $('#typing'); if (!el) return;
  const ids = [...(S.typing.get(S.channel) || new Map()).keys()];
  if (!ids.length) { el.innerHTML = ''; return; }
  const names = ids.map((i) => user(i).name.split(' ')[0]);
  const txt = names.length === 1 ? `${names[0]} is typing` : names.length === 2 ? `${names[0]} and ${names[1]} are typing` : 'Several people are typing';
  el.innerHTML = `<span class="dots"><i></i><i></i><i></i></span>${esc(txt)}`;
}

// ====================================================================== composer
const COMMANDS = [
  { cmd: '/music', arg: '<song or link>', desc: 'Play it on your frequency' },
  { cmd: '/call', arg: '', desc: 'Join this channel’s call' },
  { cmd: '/status', arg: '[text]', desc: 'Post a 24 h status (or set a text status)' },
  { cmd: '/shrug', arg: '[text]', desc: '¯\\_(ツ)_/¯' },
  { cmd: '/dm', arg: '@handle', desc: 'Message someone directly' },
  { cmd: '/ping', arg: '@handle [note]', desc: 'Ping someone' },
];
let slashIdx = 0;
function bindComposer() {
  const input = $('#input'), sendBtn = $('#send');
  let lastTyping = 0;
  const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(260, input.scrollHeight) + 'px'; sendBtn.classList.toggle('ready', !!input.value.trim() || Pending.some((p) => p.upload)); };
  Tray.onChange = grow;
  $('#attachBtn').onclick = () => $('#fileInput').click();
  $('#fileInput').onchange = (e) => { Tray.add([...e.target.files]); e.target.value = ''; input.focus(); };
  input.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (!files.length) return;
    e.preventDefault();
    Tray.add(files.map((f) => (f.name === 'image.png' || !f.name) && /^image\//.test(f.type)
      ? new File([f], `Screenshot ${new Date().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }).replace(/[/:]/g, '-')}.png`, { type: f.type }) : f));
  });
  const main = $('.main'), drop = $('#drop');
  let dragDepth = 0;
  main.addEventListener('dragenter', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { dragDepth++; drop.classList.add('show'); } });
  main.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; drop.classList.remove('show'); } });
  main.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); });
  main.addEventListener('drop', (e) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault(); dragDepth = 0; drop.classList.remove('show');
    Tray.add([...e.dataTransfer.files]);
  });
  input.addEventListener('input', () => {
    grow(); renderSlash();
    if (input.value.trim() && !input.value.startsWith('/') && Date.now() - lastTyping > 2500) { lastTyping = Date.now(); send({ t: 'typing', channelId: S.channel }); }
  });
  input.addEventListener('keydown', (e) => {
    const slash = $('#slash');
    if (slash.classList.contains('show')) {
      const items = $$('div', slash);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); slashIdx = (slashIdx + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; renderSlash(); return; }
      if (e.key === 'Tab' || (e.key === 'Enter' && !input.value.includes(' '))) { e.preventDefault(); items[slashIdx]?.click(); return; }
      if (e.key === 'Escape') { slash.classList.remove('show'); return; }
    }
    if (e.key === 'Escape' && S.reply) { setReply(null); return; }
    if (e.key === 'ArrowUp' && !input.value && !Pending.length) {
      const mine = [...(S.messages.get(S.channel) || [])].reverse().find((x) => x.userId === S.me.id && x.id > 0 && x.body);
      if (mine) { e.preventDefault(); startEdit(mine); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      if (/^```/.test(input.value) && !/```\s*$/.test(input.value.slice(3))) return; // inside an open code fence: newline
      e.preventDefault(); submit();
    }
  });
  sendBtn.onclick = submit;
  $('#codeBtn').onclick = () => { insertAtCursor('```\n', '\n```'); };
  $('#musicBtn').onclick = () => FM.show('search');
  $('#repoBtn').onclick = sheetRepos;

  function submit() {
    const text = input.value.trim();
    if (Pending.some((p) => !p.upload && !p.error)) { toast('Still uploading…'); return; }
    const ready = Pending.filter((p) => p.upload);
    if (!text && !ready.length) return;
    if (text.startsWith('/') && !ready.length && runCommand(text)) { input.value = ''; grow(); renderSlash(); return; }
    const nonce = Math.random().toString(36).slice(2);
    const replyTo = S.reply && S.reply.channelId === S.channel ? S.reply.id : null;
    if (!send({ t: 'msg', channelId: S.channel, body: text, files: ready.map((p) => p.upload.id), replyTo, nonce })) return;
    const list = S.messages.get(S.channel) || [];
    const rp = replyTo ? msgById(replyTo) : null;
    list.push({ id: -Date.now(), nonce, channelId: S.channel, userId: S.me.id, body: text, files: ready.map((p) => p.upload), at: serverNow(), reactions: {}, pending: true,
      replyTo: rp ? { id: rp.id, userId: rp.userId, body: rp.body.slice(0, 160), files: (rp.files || []).length } : null });
    S.messages.set(S.channel, list);
    setReply(null);
    Tray.clear();
    input.value = ''; grow(); renderFeed(); scrollBottom(true);
  }
  function insertAtCursor(before, after = '') {
    const s = input.selectionStart, e = input.selectionEnd, v = input.value;
    input.value = v.slice(0, s) + before + v.slice(s, e) + after + v.slice(e);
    input.selectionStart = input.selectionEnd = s + before.length + (e - s);
    input.focus(); grow();
  }
}
// ---- upload tray (attachments waiting to be sent)
const Pending = [];
function uploadBlob(blob, name, { onProgress, w = 0, h = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', '/api/upload');
    x.setRequestHeader('Content-Type', blob.type || 'application/octet-stream');
    x.setRequestHeader('X-Filename', encodeURIComponent(name));
    if (w && h) { x.setRequestHeader('X-Width', String(w)); x.setRequestHeader('X-Height', String(h)); }
    x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch {} x.status === 200 ? resolve(j) : reject(new Error(j.error || 'Upload failed')); };
    x.onerror = () => reject(new Error('Upload failed'));
    x.send(blob);
  });
}
const Tray = {
  onChange: null,
  add(files) {
    for (const f of files.slice(0, 10 - Pending.length)) {
      if (f.size > 25 * 1048576) { toast(`${f.name} is over 25 MB`); continue; }
      const p = { key: Math.random().toString(36).slice(2), file: f, progress: 0, upload: null, error: null,
        preview: /^(image|video)\//.test(f.type) ? URL.createObjectURL(f) : null };
      Pending.push(p);
      this.start(p);
    }
    if (files.length + Pending.length > 10) toast('Up to 10 files per message');
    this.render();
  },
  async start(p) {
    let w = 0, h = 0;
    if (/^image\//.test(p.file.type)) { try { const bmp = await createImageBitmap(p.file); w = bmp.width; h = bmp.height; bmp.close?.(); } catch {} }
    try {
      p.upload = await uploadBlob(p.file, p.file.name || 'file', { w, h, onProgress: (v) => { p.progress = v; this.paint(p); } });
    } catch (e) { p.error = e.message; toast(`${p.file.name}: ${e.message}`); }
    this.render();
  },
  remove(key) {
    const i = Pending.findIndex((p) => p.key === key);
    if (i >= 0) { if (Pending[i].preview) URL.revokeObjectURL(Pending[i].preview); Pending.splice(i, 1); }
    this.render();
  },
  clear() { for (const p of Pending) if (p.preview) URL.revokeObjectURL(p.preview); Pending.length = 0; this.render(); },
  paint(p) { const bar = $(`[data-tray="${p.key}"] .tp-bar i`); if (bar) bar.style.width = `${Math.round(p.progress * 100)}%`; },
  render() {
    const el = $('#tray'); if (!el) return;
    el.classList.toggle('show', Pending.length > 0);
    el.innerHTML = Pending.map((p) => `<div class="tp ${p.upload ? 'done' : ''} ${p.error ? 'err' : ''}" data-tray="${p.key}">
      ${p.preview && /^image/.test(p.file.type) ? `<img src="${p.preview}" alt="">` : p.preview ? `<video src="${p.preview}" muted></video>` : `<span class="tp-ic">${icon('file', 18)}</span>`}
      <div class="tp-meta"><b>${esc(p.file.name)}</b><span>${p.error ? esc(p.error) : p.upload ? fmtSize(p.file.size) : 'Uploading…'}</span>${!p.upload && !p.error ? `<span class="tp-bar"><i style="width:${Math.round(p.progress * 100)}%"></i></span>` : ''}</div>
      <button class="tp-x" data-rm="${p.key}" title="Remove">${icon('x', 12)}</button></div>`).join('');
    $$('[data-rm]', el).forEach((b) => b.onclick = () => this.remove(b.dataset.rm));
    this.onChange?.();
  },
};

function renderSlash() {
  const input = $('#input'), el = $('#slash');
  const v = input.value;
  if (!v.startsWith('/') || v.includes(' ')) { el.classList.remove('show'); return; }
  const list = COMMANDS.filter((c) => c.cmd.startsWith(v.toLowerCase()));
  if (!list.length) { el.classList.remove('show'); return; }
  slashIdx = Math.min(slashIdx, list.length - 1);
  el.innerHTML = list.map((c, i) => `<div class="${i === slashIdx ? 'on' : ''}" data-cmd="${c.cmd}"><code>${c.cmd}</code> <span>${esc(c.arg)}</span><span style="margin-left:auto">${esc(c.desc)}</span></div>`).join('');
  el.classList.add('show');
  $$('div', el).forEach((d) => d.onclick = () => { input.value = d.dataset.cmd + ' '; el.classList.remove('show'); input.focus(); input.dispatchEvent(new Event('input')); });
}
function runCommand(text) {
  const [cmd, ...rest] = text.split(' ');
  const arg = rest.join(' ').trim();
  switch (cmd.toLowerCase()) {
    case '/music': if (!arg) { FM.show('search'); return true; } FM.playQuery(arg); return true;
    case '/call': Call.join(S.channel); return true;
    case '/status': if (arg) setStatus(arg); else Social.compose(); return true;
    case '/ping': {
      const [h, ...note] = arg.split(' ');
      const u = [...S.members.values()].find((x) => x.handle === (h || '').replace(/^@/, '').toLowerCase());
      if (!u) toast('Who? Try /ping @handle'); else Social.ping(u.id, note.join(' '));
      return true;
    }
    case '/dm': {
      const h = arg.replace(/^@/, '').toLowerCase();
      const u = [...S.members.values()].find((x) => x.handle === h);
      if (!u) toast(h ? `No one called @${h} in this team` : 'Who? Try /dm @handle'); else openDM(u.id);
      return true;
    }
    case '/shrug': send({ t: 'msg', channelId: S.channel, body: `${arg ? arg + ' ' : ''}¯\\\\_(ツ)\\_/¯`, nonce: 'x' + Date.now() }); return true;
  }
  return false;
}
async function setStatus(text) {
  await api('/api/me', { method: 'PATCH', body: { status: text } }).catch((e) => toast(e.message));
  toast(text ? `Status set: ${text}` : 'Status cleared');
}
// ====================================================================== inspector
function renderInspector() {
  const el = $('#inspector'); if (!el || !S.channel) return;
  const c = channel(S.channel); if (!c) return;
  const callMembers = S.calls[c.id] || [];
  const mine = Call.channelId === c.id;

  let call = `<div class="card"><h4>${callMembers.length ? '<span class="live-dot"></span>' : ''}${c.dm ? 'Call' : `Voice · #${esc(c.name)}`}</h4>`;
  if (callMembers.length) {
    call += `<div class="participants">${callMembers.map((p) => {
      const u = user(p.userId);
      return `<div class="pt" data-cid="${p.cid}"><div class="flags">${p.muted ? icon('micOff', 13) : ''}${p.cam ? `<span style="color:var(--green)">${icon('video', 13)}</span>` : ''}${p.sharing ? `<span style="color:var(--blue)">${icon('screen', 13)}</span>` : ''}</div>${avatar(u)}<div class="name">${esc(u.name.split(' ')[0])}</div></div>`;
    }).join('')}</div>`;
  } else call += `<div class="empty">${c.dm ? 'Start a call: voice, camera and screen share.' : 'No one’s here yet. Start a call and your team can drop in.'}</div>`;
  call += mine
    ? `<div class="call-ctl">
        <button class="cbtn ${Call.muted ? 'on' : ''}" id="cMute" title="${Call.muted ? 'Unmute' : 'Mute'}">${icon(Call.muted ? 'micOff' : 'mic')}</button>
        <button class="cbtn ${Call.cam ? 'on' : ''}" id="cCam" title="Camera">${icon(Call.cam ? 'video' : 'videoOff')}</button>
        <button class="cbtn ${Call.sharing ? 'on' : ''}" id="cShare" title="Share screen">${icon('screen')}</button>
        <button class="cbtn red" id="cLeave" title="Leave">${icon('hangup')}</button></div>
        <button class="btn btn-secondary open-call" id="cOpen">${icon('maximize', 14)} Open call view</button>`
    : `<div class="call-ctl"><button class="cbtn green" id="cJoin">${icon('phone', 16)} ${callMembers.length ? 'Join call' : 'Start call'}</button></div>`;
  call += '</div>';

  const music = Canvas.cardHTML(c) + Meets.cardHTML(c) + FM.channelCardHTML(c);

  let people;
  if (c.dm) {
    const o = dmOthers(S.dms.find((d) => d.id === c.id));
    people = o.map((u) => `<div class="card person-card">${avatar(u, 'xl')}<b>${esc(u.name)}</b><span class="h">@${esc(u.handle)}</span>
      ${u.status ? `<span class="st">${esc(u.status)}</span>` : ''}<span class="on-state ${u.online ? 'on' : ''}">${u.online ? 'Online' : 'Offline'}</span>
      <a class="btn btn-secondary" href="/${esc(u.handle)}" target="_blank">${icon('user', 14)} View profile</a></div>`).join('');
  } else {
    const online = [...S.members.values()].filter((u) => u.online);
    people = `<div class="card"><h4>${icon('people', 12)} Online · ${online.length}</h4>${online.map((u) =>
      `<div class="member" data-uid="${u.id}">${avatar(u)}<div><div>${esc(u.name)}</div><div class="st">${esc(u.status || '@' + u.handle)}</div></div></div>`).join('') || '<div class="empty">Just you for now.</div>'}</div>`;
  }

  el.innerHTML = call + music + people;

  $('#cJoin') && ($('#cJoin').onclick = () => Call.join(c.id));
  $('#cMute') && ($('#cMute').onclick = () => Call.toggleMute());
  $('#cCam') && ($('#cCam').onclick = () => Call.toggleCam());
  $('#cShare') && ($('#cShare').onclick = () => (Call.sharing ? Call.stopShare() : Call.share()));
  $('#cLeave') && ($('#cLeave').onclick = () => Call.leave());
  $('#cOpen') && ($('#cOpen').onclick = () => { S.view = 'call'; renderHeader(); renderCallView(); if (window.innerWidth < 1100) setInspector(false); });
  $$('.member[data-uid]', el).forEach((a) => a.onclick = () => personMenu(a, Number(a.dataset.uid)));
  FM.wireChannelCard();
  Meets.wireCard(c);
  Canvas.wireCard(c);
  Call.paintSpeaking();
}

/** Picture-in-picture: a floating, always-on-top window for a screen share. */
async function popOut(video) {
  if (!video || !video.srcObject) return toast('Nothing to pop out yet');
  if (!document.pictureInPictureEnabled) return toast('Your browser doesn’t support picture-in-picture');
  try {
    if (document.pictureInPictureElement === video) return document.exitPictureInPicture();
    if (video.paused) await video.play();
    await video.requestPictureInPicture();
  } catch (e) { toast('Couldn’t open picture-in-picture'); }
}
function openStage(key) {
  $('#stageVideo').srcObject = Call.streamFor(key);
  $('#stage').classList.add('show');
}
$('#stagePip') && ($('#stagePip').onclick = () => popOut($('#stageVideo')));
$('#stageClose').onclick = () => { $('#stage').classList.remove('show'); $('#stageVideo').srcObject = null; };

// ====================================================================== calls (WebRTC mesh, perfect negotiation)
const ICE = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];
const Call = {
  channelId: null, local: null, cam: null, screen: null, peers: new Map(), startedAt: 0, ice: null, iceAt: 0, turn: false, warned: false,
  muted: false, deaf: false, sharing: false, focus: null,
  dev: store.get('devices', { mic: '', cam: '', out: '' }),
  ctx: null, meters: new Map(), speaking: new Set(),

  audioConstraints() { return { echoCancellation: true, noiseSuppression: true, autoGainControl: true, ...(this.dev.mic ? { deviceId: { exact: this.dev.mic } } : {}) }; },

  async join(channelId) {
    if (this.channelId === channelId) { S.view = 'call'; renderHeader(); renderCallView(); return; }
    if (this.channelId) this.leave();
    if (!this.ice || Date.now() - this.iceAt > 3600e3) {
      const r = await api('/api/ice').catch(() => null);
      if (r) { this.ice = r.iceServers; this.turn = r.turn; this.iceAt = Date.now(); }
    }
    try { this.local = await navigator.mediaDevices.getUserMedia({ audio: this.audioConstraints(), video: false }); }
    catch { try { this.local = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { toast('Microphone blocked. Allow it in your browser to join calls.'); return; } }
    this.ctx = this.ctx || new AudioContext();
    this.ctx.resume?.();
    this.channelId = channelId; this.muted = false; this.deaf = false; this.sharing = false; this.startedAt = Date.now(); this.focus = null;
    this.meter('me', this.local);
    send({ t: 'call.join', channelId, muted: false });
    S.view = 'call';
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
    if (S.channel !== channelId) openChannel(channelId);
    renderHeader(); renderInspector(); renderCallPill(); renderCallView();
    CallX.onJoin(channelId);
  },

  leave(silent) {
    if (!this.channelId) return;
    if (!silent) send({ t: 'call.leave' });
    for (const cid of [...this.peers.keys()]) this.drop(cid, true);
    for (const s of [this.local, this.cam, this.screen]) s?.getTracks().forEach((t) => t.stop());
    this.local = this.cam = this.screen = null; this.channelId = null; this.sharing = false; this.deaf = false; this.warned = false;
    this.meters.clear(); this.speaking.clear();
    S.view = 'chat';
    this.closePip();
    renderHeader(); renderInspector(); renderCallPill(); renderCallView();
    CallX.onLeave();
  },

  onPeers(peers) { for (const cid of peers) this.peer(cid); },

  peer(cid) {
    if (this.peers.has(cid)) return this.peers.get(cid);
    const pc = new RTCPeerConnection({ iceServers: this.ice || ICE, iceCandidatePoolSize: 2, bundlePolicy: 'max-bundle' });
    const p = { pc, polite: Number(S.cid) < Number(cid), makingOffer: false, ignoreOffer: false, audio: null, streams: new Map(), camSender: null, screenSender: null,
      state: 'connecting', q: null, since: Date.now(), repairT: null };
    this.peers.set(cid, p);
    this.local?.getTracks().forEach((t) => pc.addTrack(t, this.local));
    if (this.cam) p.camSender = this.tune(pc.addTrack(this.cam.getVideoTracks()[0], this.cam), 'cam');
    if (this.screen) p.screenSender = this.tune(pc.addTrack(this.screen.getVideoTracks()[0], this.screen), 'screen');
    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      p.state = st;
      clearTimeout(p.repairT);
      if (st === 'connected') { p.since = Date.now(); p.failedAt = 0; }
      // a blip (Wi-Fi switch, sleep): give it 2.5 s, then renegotiate network paths
      if (st === 'disconnected') p.repairT = setTimeout(() => { if (pc.connectionState === 'disconnected') pc.restartIce?.(); }, 2500);
      if (st === 'failed') {
        p.failedAt = p.failedAt || Date.now();
        pc.restartIce?.();
        if (!this.turn && !this.warned) {
          this.warned = true;
          const m = (S.calls[this.channelId] || []).find((x) => x.cid === cid);
          toast(`Couldn’t connect to ${m ? user(m.userId).name.split(' ')[0] : 'someone'}. Your server needs a TURN relay (see DEPLOY.md).`, 7000);
        }
      }
      paintQuality();
    };

    pc.onnegotiationneeded = async () => {
      try { p.makingOffer = true; await pc.setLocalDescription(); this.signal(cid, { description: pc.localDescription }); }
      catch (e) { console.warn(e); } finally { p.makingOffer = false; }
    };
    pc.onicecandidate = ({ candidate }) => { if (candidate) this.signal(cid, { candidate }); };
    pc.oniceconnectionstatechange = () => { if (pc.iceConnectionState === 'failed') pc.restartIce?.(); };
    pc.onsignalingstatechange = () => { if (pc.signalingState === 'stable') for (const snd of pc.getSenders()) if (snd.track?.kind === 'video') this.tune(snd, snd === p.screenSender ? 'screen' : 'cam'); };
    pc.ontrack = ({ track, streams }) => {
      const stream = streams[0] || new MediaStream([track]);
      if (track.kind === 'audio') {
        if (!p.audio) { p.audio = document.createElement('audio'); p.audio.autoplay = true; $('#audio').appendChild(p.audio); }
        p.audio.srcObject = stream; p.audio.muted = this.deaf;
        if (this.dev.out && p.audio.setSinkId) p.audio.setSinkId(this.dev.out).catch(() => {});
        this.meter(cid, stream);
      } else {
        p.streams.set(stream.id, stream);
        const clear = () => { if (!stream.getVideoTracks().some((t) => t.readyState === 'live')) { p.streams.delete(stream.id); refreshCall(); } };
        track.onended = clear; stream.onremovetrack = clear;
        refreshCall();
      }
    };
    return p;
  },

  async onSignal(from, data) {
    if (!this.channelId) return;
    const p = this.peer(from), pc = p.pc;
    try {
      if (data.description) {
        const d = data.description;
        const collision = d.type === 'offer' && (p.makingOffer || pc.signalingState !== 'stable');
        p.ignoreOffer = !p.polite && collision;
        if (p.ignoreOffer) return;
        await pc.setRemoteDescription(d);
        if (d.type === 'offer') { await pc.setLocalDescription(); this.signal(from, { description: pc.localDescription }); }
      } else if (data.candidate) {
        try { await pc.addIceCandidate(data.candidate); } catch (e) { if (!p.ignoreOffer) console.warn(e); }
      }
    } catch (e) { console.warn('signal', e); }
  },

  signal(to, data) { send({ t: 'call.signal', to, data: JSON.parse(JSON.stringify(data)) }); },

  drop(cid, quiet) {
    const p = this.peers.get(cid); if (!p) return;
    p.pc.close(); p.audio?.remove();
    this.peers.delete(cid); this.meters.delete(cid); this.speaking.delete(cid);
    if (!quiet) refreshCall();
  },

  toggleMute() {
    if (this.deaf && this.muted) { this.toggleDeaf(); return; }
    this.muted = !this.muted;
    this.local?.getAudioTracks().forEach((t) => (t.enabled = !this.muted));
    send({ t: 'call.update', muted: this.muted });
    refreshCall();
  },
  toggleDeaf() {
    this.deaf = !this.deaf;
    for (const p of this.peers.values()) if (p.audio) p.audio.muted = this.deaf;
    if (this.deaf !== this.muted) { this.muted = this.deaf; this.local?.getAudioTracks().forEach((t) => (t.enabled = !this.muted)); send({ t: 'call.update', muted: this.muted }); }
    toast(this.deaf ? 'Deafened: you can’t hear or be heard' : 'Undeafened');
    refreshCall();
  },

  async toggleCam() {
    if (this.cam) {
      for (const p of this.peers.values()) if (p.camSender) { try { p.pc.removeTrack(p.camSender); } catch {} p.camSender = null; }
      this.cam.getTracks().forEach((t) => t.stop()); this.cam = null;
      send({ t: 'call.update', cam: false, camStream: '' });
      return refreshCall();
    }
    try {
      this.cam = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, ...(this.dev.cam ? { deviceId: { exact: this.dev.cam } } : {}) } });
    } catch { toast('Camera blocked or not found'); return; }
    const track = this.cam.getVideoTracks()[0];
    if (!track) { this.cam.getTracks().forEach((t) => t.stop()); this.cam = null; toast('No camera found'); return; }
    track.onended = () => { if (this.cam) this.toggleCam(); };
    for (const p of this.peers.values()) p.camSender = this.tune(p.pc.addTrack(track, this.cam), 'cam');
    send({ t: 'call.update', cam: true, camStream: this.cam.id });
    refreshCall();
  },

  async share() {
    try { this.screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30 }, width: { ideal: 1920 } }, audio: false }); }
    catch { return; }
    const track = this.screen.getVideoTracks()[0];
    track.contentHint = 'detail';
    track.onended = () => this.stopShare();
    for (const p of this.peers.values()) p.screenSender = this.tune(p.pc.addTrack(track, this.screen), 'screen');
    this.sharing = true; this.focus = 'screen:' + S.cid;
    send({ t: 'call.update', sharing: true, screenStream: this.screen.id });
    S.view = 'call';
    refreshCall(); renderHeader();
  },

  stopShare() {
    if (!this.screen) return;
    for (const p of this.peers.values()) { if (p.screenSender) { try { p.pc.removeTrack(p.screenSender); } catch {} p.screenSender = null; } }
    this.screen.getTracks().forEach((t) => t.stop());
    this.screen = null; this.sharing = false;
    send({ t: 'call.update', sharing: false, screenStream: '' });
    refreshCall();
  },

  /** Bitrate/quality hints: screens stay sharp (text!), cameras stay smooth. */
  tune(sender, kind) {
    try {
      const prm = sender.getParameters();
      if (!prm.encodings || !prm.encodings.length) return sender; // re-applied once negotiation settles
      const e = prm.encodings[0];
      if (kind === 'screen') { e.maxBitrate = 2_500_000; e.maxFramerate = 30; prm.degradationPreference = 'maintain-resolution'; }
      else { e.maxBitrate = 1_200_000; e.maxFramerate = 30; prm.degradationPreference = 'balanced'; }
      e.priority = kind === 'screen' ? 'high' : 'medium';
      sender.setParameters(prm).catch(() => {});
    } catch {}
    return sender;
  },

  /** Every 2 s: round-trip time, packet loss and whether we go direct or through a relay. */
  async measure() {
    if (!this.channelId) return;
    for (const p of this.peers.values()) {
      if (p.pc.connectionState !== 'connected') { p.q = null; continue; }
      try {
        const stats = await p.pc.getStats();
        let rtt = null, lost = 0, recv = 0, relay = false, pairId = null;
        stats.forEach((r) => { if (r.type === 'transport' && r.selectedCandidatePairId) pairId = r.selectedCandidatePairId; });
        stats.forEach((r) => {
          if (r.type === 'candidate-pair' && (r.id === pairId || (!pairId && r.nominated && r.state === 'succeeded'))) {
            rtt = r.currentRoundTripTime;
            const loc = stats.get(r.localCandidateId), rem = stats.get(r.remoteCandidateId);
            relay = loc?.candidateType === 'relay' || rem?.candidateType === 'relay';
          }
          if (r.type === 'inbound-rtp' && r.kind === 'audio') { lost += r.packetsLost || 0; recv += r.packetsReceived || 0; }
        });
        const prev = p.lastLoss || { lost: 0, recv: 0 };
        const dl = lost - prev.lost, dr = recv - prev.recv;
        p.lastLoss = { lost, recv };
        const loss = dr + dl > 0 ? dl / (dr + dl) : 0;
        const ms = rtt != null ? Math.round(rtt * 1000) : null;
        const level = ms == null ? 3 : loss > 0.08 || ms > 450 ? 1 : loss > 0.02 || ms > 220 ? 2 : 3;
        p.q = { ms, loss, relay, level };
      } catch { p.q = null; }
    }
    paintQuality();
  },

  /** Swap microphone / camera without dropping the call. */
  async setDevice(kind, deviceId) {
    this.dev[kind] = deviceId; store.set('devices', this.dev);
    if (kind === 'out') { for (const p of this.peers.values()) p.audio?.setSinkId?.(deviceId).catch(() => {}); return; }
    if (kind === 'mic' && this.local) {
      const fresh = await navigator.mediaDevices.getUserMedia({ audio: this.audioConstraints() }).catch(() => null);
      if (!fresh) return toast('Couldn’t switch microphone');
      const t = fresh.getAudioTracks()[0]; t.enabled = !this.muted;
      for (const p of this.peers.values()) { const snd = p.pc.getSenders().find((x) => x.track?.kind === 'audio'); if (snd) await snd.replaceTrack(t); }
      this.local.getTracks().forEach((x) => x.stop());
      this.local = fresh; this.meters.delete('me'); this.meter('me', fresh);
    }
    if (kind === 'cam' && this.cam) {
      const fresh = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } } }).catch(() => null);
      if (!fresh) return toast('Couldn’t switch camera');
      const t = fresh.getVideoTracks()[0];
      for (const p of this.peers.values()) if (p.camSender) await p.camSender.replaceTrack(t);
      this.cam.getTracks().forEach((x) => x.stop());
      // keep the same stream id the others already know about
      this.cam.getVideoTracks().forEach((x) => this.cam.removeTrack(x)); this.cam.addTrack(t);
      refreshCall();
    }
  },

  /** Everything visible in the call: people tiles + screen shares, with their streams. */
  tiles() {
    const members = S.calls[this.channelId] || [];
    const out = [];
    for (const m of members) {
      const me = m.cid === S.cid;
      const p = this.peers.get(m.cid);
      const cam = me ? this.cam : (m.cam && m.camStream ? p?.streams.get(m.camStream) : null);
      out.push({ key: 'cam:' + m.cid, cid: m.cid, kind: 'person', user: user(m.userId), me, muted: m.muted, stream: cam || null });
      if (m.sharing) {
        const scr = me ? this.screen : (m.screenStream ? p?.streams.get(m.screenStream) : null);
        if (scr) out.push({ key: 'screen:' + m.cid, cid: m.cid, kind: 'screen', user: user(m.userId), me, stream: scr });
      }
    }
    return out;
  },
  streamFor(key) { return this.tiles().find((t) => t.key === key)?.stream || null; },

  meter(key, stream) {
    if (!this.ctx || !stream.getAudioTracks().length) return;
    try {
      const src = this.ctx.createMediaStreamSource(stream);
      const an = this.ctx.createAnalyser(); an.fftSize = 512;
      src.connect(an);
      this.meters.set(key, { an, buf: new Uint8Array(an.fftSize) });
    } catch (e) { console.warn(e); }
  },
  tick() {
    if (!this.channelId) return;
    let changed = false;
    for (const [key, m] of this.meters) {
      m.an.getByteTimeDomainData(m.buf);
      let sum = 0; for (const v of m.buf) { const x = (v - 128) / 128; sum += x * x; }
      const loud = Math.sqrt(sum / m.buf.length) > 0.035 && !(key === 'me' && this.muted);
      const k = key === 'me' ? S.cid : key;
      if (loud !== this.speaking.has(k)) { loud ? this.speaking.add(k) : this.speaking.delete(k); changed = true; }
    }
    if (changed) this.paintSpeaking();
  },
  paintSpeaking() {
    const docs = [document, this.pipWin?.document].filter(Boolean);
    for (const d of docs) $$('[data-cid]', d).forEach((el) => el.classList.toggle('speaking', this.speaking.has(el.dataset.cid)));
  },

  // ---- pop the whole call out into a floating window (Document Picture-in-Picture), or fall back to video PiP
  pipWin: null,
  async popCall() {
    if (this.pipWin) { this.closePip(); return; }
    if (!window.documentPictureInPicture) {
      const v = $('#callView video') || null;
      if (v) return popOut(v);
      return toast('Your browser can’t pop out calls yet (try Chrome)');
    }
    try {
      const w = await documentPictureInPicture.requestWindow({ width: 380, height: 300 });
      this.pipWin = w;
      for (const href of ['/css/base.css', '/css/app.css']) { const l = w.document.createElement('link'); l.rel = 'stylesheet'; l.href = href; w.document.head.appendChild(l); }
      w.document.documentElement.dataset.theme = 'dark';
      w.document.body.className = 'pip-body';
      w.addEventListener('pagehide', () => { this.pipWin = null; renderCallView(); });
      renderPip();
    } catch { toast('Couldn’t open the floating window'); }
  },
  closePip() { try { this.pipWin?.close(); } catch {} this.pipWin = null; },
};
setInterval(() => Call.tick(), 110);
setInterval(() => Call.measure(), 2000);

/** Signal bars + reconnecting badges on tiles, without re-rendering video. */
function paintQuality() {
  const docs = [document, Call.pipWin?.document].filter(Boolean);
  for (const d of docs) $$('.tile[data-cid]', d).forEach((el) => {
    const cid = el.dataset.cid;
    const p = Call.peers.get(cid);
    let badge = el.querySelector('.q-badge');
    if (!badge) { badge = document.createElement('span'); badge.className = 'q-badge'; el.appendChild(badge); }
    if (cid === S.cid || !p) { badge.className = 'q-badge'; badge.innerHTML = ''; return; }
    if (p.state === 'connecting' || p.state === 'new') { badge.className = 'q-badge show warn'; badge.textContent = 'Connecting…'; return; }
    if (p.state === 'disconnected') { badge.className = 'q-badge show warn'; badge.textContent = 'Reconnecting…'; return; }
    if (p.state === 'failed') { badge.className = 'q-badge show bad'; badge.textContent = Call.turn ? 'Reconnecting…' : 'Can’t connect'; return; }
    const q = p.q; if (!q) { badge.className = 'q-badge'; badge.innerHTML = ''; return; }
    badge.className = `q-badge show bars l${q.level}`;
    badge.title = `${q.ms != null ? q.ms + ' ms' : ''}${q.loss ? ` · ${(q.loss * 100).toFixed(1)}% loss` : ''} · ${q.relay ? 'via relay' : 'direct'}`;
    badge.innerHTML = '<i></i><i></i><i></i>';
  });
  const top = $('#cvNet');
  if (top) {
    const ps = [...Call.peers.values()];
    const bad = ps.filter((p) => p.state === 'failed' || p.state === 'disconnected').length;
    const relay = ps.some((p) => p.q?.relay);
    top.textContent = !ps.length ? 'Waiting for others' : bad ? `${bad} reconnecting` : relay ? 'Connected · relay' : 'Connected · direct';
    top.className = 'cv-net ' + (bad ? 'warn' : 'ok');
  }
}
window.addEventListener('beforeunload', () => { if (Call.channelId) send({ t: 'call.leave' }); });

function refreshCall() { renderInspector(); renderCallView(); renderCallPill(); renderHeader(); renderPip(); }

const tileHTML = (t, big) => `<div class="tile ${t.kind} ${t.stream ? 'has-video' : ''} ${t.me && t.kind === 'person' ? 'mirror' : ''} ${big ? 'big' : ''}" data-key="${t.key}" ${t.kind === 'person' ? `data-cid="${t.cid}"` : ''}>
  ${t.stream ? `<video autoplay playsinline muted data-stream="${t.key}"></video>` : `<div class="tile-av">${avatar(t.user)}</div>`}
  <div class="tile-name">${t.kind === 'screen' ? icon('screen', 13) : t.muted ? `<span class="m">${icon('micOff', 13)}</span>` : ''}<span>${t.kind === 'screen' ? `${t.me ? 'Your' : esc(t.user.name.split(' ')[0]) + '’s'} screen` : t.me ? 'You' : esc(t.user.name.split(' ')[0])}</span></div>
  ${t.stream ? `<div class="tile-acts"><button data-focus="${t.key}" title="Focus">${icon('maximize', 14)}</button><button data-tpip="${t.key}" title="Picture-in-picture">${icon('pip', 14)}</button></div>` : ''}
</div>`;

let callSig = '';
function renderCallView() {
  const el = $('#callView'), main = $('.main'); if (!el || !main) return;
  const show = S.view === 'call' && Call.channelId && Call.channelId === S.channel && !FM.open;
  main.classList.toggle('call-mode', !!show);
  if (!show) { if (el.innerHTML) el.innerHTML = ''; callSig = ''; return; }
  const tiles = Call.tiles();
  const screens = tiles.filter((t) => t.kind === 'screen');
  if (Call.focus && !tiles.some((t) => t.key === Call.focus && t.stream)) Call.focus = null;
  const focusKey = Call.focus || screens[0]?.key || null;
  const sig = JSON.stringify([tiles.map((t) => [t.key, !!t.stream, t.muted]), focusKey, Call.muted, Call.deaf, !!Call.cam, Call.sharing, !!Call.pipWin]);
  if (sig === callSig) { Call.paintSpeaking(); return paintQuality(); }
  callSig = sig;
  const c = channel(Call.channelId);
  const focus = focusKey && tiles.find((t) => t.key === focusKey);
  const rest = focus ? tiles.filter((t) => t !== focus) : tiles;
  const n = rest.length;
  el.innerHTML = `
    <div class="cv-top"><span class="live-dot"></span><b>${c?.dm ? esc(c.name) : '#' + esc(c?.name || '')}</b><span class="cv-time" id="cvTime">${clock((Date.now() - Call.startedAt) / 1000)}</span><span class="cv-net" id="cvNet"></span><span class="cv-n">${tiles.filter((t) => t.kind === 'person').length} in call</span></div>
    <div class="cv-stage ${focus ? 'focused' : `grid g${Math.min(n, 9)}`}">
      ${focus ? `<div class="cv-focus">${tileHTML(focus, true)}</div><div class="cv-strip">${rest.map((t) => tileHTML(t)).join('')}</div>` : rest.map((t) => tileHTML(t)).join('')}
    </div>
    <div class="cv-bar">
      <button class="cb ${Call.muted ? 'off' : ''}" data-c="mute" title="${Call.muted ? 'Unmute' : 'Mute'}">${icon(Call.muted ? 'micOff' : 'mic', 20)}<span>${Call.muted ? 'Unmute' : 'Mute'}</span></button>
      <button class="cb ${Call.cam ? 'on' : 'off'}" data-c="cam" title="Camera">${icon(Call.cam ? 'video' : 'videoOff', 20)}<span>Camera</span></button>
      <button class="cb ${Call.sharing ? 'on' : ''}" data-c="share" title="Share screen">${icon('screen', 20)}<span>${Call.sharing ? 'Stop' : 'Share'}</span></button>
      <button class="cb ${Call.deaf ? 'off' : ''}" data-c="deaf" title="Deafen">${icon(Call.deaf ? 'headOff' : 'headphones', 20)}<span>${Call.deaf ? 'Undeafen' : 'Deafen'}</span></button>
      <button class="cb ${Call.pipWin ? 'on' : ''}" data-c="pip" title="Pop out call">${icon('pip', 20)}<span>Pop out</span></button>
      <button class="cb" data-c="dev" title="Devices">${icon('gear', 20)}<span>Devices</span></button>
      <button class="cb red" data-c="leave" title="Leave">${icon('hangup', 22)}<span>Leave</span></button>
    </div>`;
  $$('video[data-stream]', el).forEach((v) => { v.srcObject = Call.streamFor(v.dataset.stream); });
  el.onclick = (e) => {
    const f = e.target.closest('[data-focus]'); if (f) { Call.focus = Call.focus === f.dataset.focus ? null : f.dataset.focus; callSig = ''; return renderCallView(); }
    const pp = e.target.closest('[data-tpip]'); if (pp) return popOut(pp.closest('.tile').querySelector('video'));
    const a = e.target.closest('[data-c]')?.dataset.c; if (!a) return;
    ({ mute: () => Call.toggleMute(), cam: () => Call.toggleCam(), share: () => (Call.sharing ? Call.stopShare() : Call.share()), deaf: () => Call.toggleDeaf(),
      pip: () => Call.popCall(), dev: sheetDevices, leave: () => Call.leave() })[a]?.();
  };
  el.ondblclick = (e) => { const v = e.target.closest('.tile video'); if (v) (v.requestFullscreen?.() || v.webkitEnterFullscreen?.()); };
  Call.paintSpeaking();
  paintQuality();
  CallX.afterRender(el);
}
setInterval(() => { const t = $('#cvTime'); if (t && Call.channelId) t.textContent = clock((Date.now() - Call.startedAt) / 1000); }, 1000);

/** Contents of the floating call window. */
function renderPip() {
  const w = Call.pipWin; if (!w) return;
  if (!Call.channelId) return Call.closePip();
  const tiles = Call.tiles();
  const main = tiles.find((t) => t.kind === 'screen' && t.stream) || tiles.find((t) => t.stream && !t.me) || null;
  const people = tiles.filter((t) => t.kind === 'person');
  w.document.body.innerHTML = `<div class="pip">
    <div class="pip-stage">${main ? tileHTML(main, true) : `<div class="pip-people">${people.map((t) => tileHTML(t)).join('')}</div>`}</div>
    <div class="pip-bar">
      <button class="cb ${Call.muted ? 'off' : ''}" data-c="mute">${icon(Call.muted ? 'micOff' : 'mic', 18)}</button>
      <button class="cb ${Call.cam ? 'on' : 'off'}" data-c="cam">${icon(Call.cam ? 'video' : 'videoOff', 18)}</button>
      <button class="cb ${Call.sharing ? 'on' : ''}" data-c="share">${icon('screen', 18)}</button>
      <button class="cb red" data-c="leave">${icon('hangup', 18)}</button>
    </div></div>`;
  $$('video[data-stream]', w.document).forEach((v) => { v.srcObject = Call.streamFor(v.dataset.stream); });
  w.document.body.onclick = (e) => {
    const a = e.target.closest('[data-c]')?.dataset.c; if (!a) return;
    ({ mute: () => Call.toggleMute(), cam: () => Call.toggleCam(), share: () => (Call.sharing ? Call.stopShare() : Call.share()), leave: () => Call.leave() })[a]?.();
  };
  Call.paintSpeaking();
}

async function sheetDevices() {
  let list = [];
  try { list = await navigator.mediaDevices.enumerateDevices(); } catch {}
  const opts = (kind, cur) => list.filter((d) => d.kind === kind).map((d, i) => `<option value="${esc(d.deviceId)}" ${d.deviceId === cur ? 'selected' : ''}>${esc(d.label || `${kind} ${i + 1}`)}</option>`).join('');
  const outOk = 'setSinkId' in HTMLMediaElement.prototype;
  sheet(`<h3>Devices</h3><p class="sub">Switch without leaving the call.</p>
    <form id="f">
      <div class="field"><label>Microphone</label><select class="input" data-k="mic"><option value="">System default</option>${opts('audioinput', Call.dev.mic)}</select></div>
      <div class="field"><label>Camera</label><select class="input" data-k="cam"><option value="">System default</option>${opts('videoinput', Call.dev.cam)}</select></div>
      ${outOk ? `<div class="field"><label>Speaker</label><select class="input" data-k="out"><option value="">System default</option>${opts('audiooutput', Call.dev.out)}</select></div>` : ''}
      <div class="row"><button type="button" class="btn btn-primary" data-close>Done</button></div></form>`, (el) => {
    $$('select[data-k]', el).forEach((s) => s.onchange = () => Call.setDevice(s.dataset.k, s.value));
  });
}

// ====================================================================== palette, menus, sheets
function closeScrim() { const s = $('#scrim'); s.classList.remove('show'); s.innerHTML = ''; }
$('#scrim').addEventListener('mousedown', (e) => { if (e.target.id === 'scrim') closeScrim(); });

function openPalette() {
  const s = $('#scrim');
  s.innerHTML = `<div class="palette"><input id="pq" placeholder="Search channels, teams, people and actions" autocomplete="off"><div class="results" id="pr"></div></div>`;
  s.classList.add('show');
  const q = $('#pq'); let idx = 0, items = [];
  const actions = [
    { label: 'Open Frequency (music)', icon: 'music', run: () => FM.show() },
    { label: 'Search music', icon: 'search', run: () => FM.show('search') },
    { label: 'Start or join call in this channel', icon: 'phone', run: () => Call.join(S.channel) },
    { label: 'Invite people', icon: 'link', run: sheetInvite },
    { label: 'Create channel', icon: 'plus', run: sheetNewChannel },
    { label: 'Create or join a team', icon: 'people', run: sheetTeam },
    { label: 'Set status', icon: 'status', run: sheetStatus },
    { label: 'Edit profile', icon: 'user', run: sheetProfile },
    { label: 'Share a GitHub repo', icon: 'github', run: sheetRepos },
    { label: 'New direct message', icon: 'chat', run: sheetNewDM },
    { label: 'Search everything', icon: 'search', run: () => Search.open() },
    { label: 'Saved items', icon: 'bookmark', run: sheetSaved },
    { label: 'Pinned in this channel', icon: 'pin', run: () => sheetPins(S.channel) },
    { label: 'Schedule a meet here', icon: 'calendar', run: () => Meets.openScheduler(S.channel) },
    { label: 'Notification settings', icon: 'bell', run: () => Push.sheet() },
    { label: 'Install Hack Yap as an app', icon: 'download', run: () => Push.install() },
    { label: 'Sign out', icon: 'logout', run: signOut },
  ];
  const draw = () => {
    const t = q.value.toLowerCase().trim();
    const m = (s) => s.toLowerCase().includes(t);
    items = [
      ...S.dms.filter((d) => m(dmName(d))).map((d) => ({ group: 'Direct messages', html: `${avatar(dmOthers(d)[0] || S.me)} ${esc(dmName(d))}<small>DM</small>`, run: () => openChannel(d.id) })),
      ...S.channels.filter((c) => m(c.name)).map((c) => ({ group: 'Channels', html: `${icon('hash', 16)} ${esc(c.name)}<small>${esc(teamOf(S.team)?.name || '')}</small>`, run: () => openChannel(c.id) })),
      ...S.teams.filter((x) => x.id !== S.team && m(x.name)).map((x) => ({ group: 'Teams', html: `<span class="avatar" style="--c:${esc(x.color)};border-radius:6px">${esc(initial(x.name))}</span> ${esc(x.name)}<small>Switch team</small>`, run: () => openTeam(x.id) })),
      ...[...S.members.values()].filter((u) => t && u.id !== S.me.id && (m(u.name) || m(u.handle))).map((u) => ({ group: 'People', html: `${avatar(u)} ${esc(u.name)}<small>@${esc(u.handle)} · message</small>`, run: () => openDM(u.id) })),
      ...actions.filter((a) => m(a.label)).map((a) => ({ group: 'Actions', html: `${icon(a.icon, 16)} ${esc(a.label)}`, run: a.run })),
    ];
    idx = Math.min(idx, Math.max(0, items.length - 1));
    let g = '', html = '';
    items.forEach((it, i) => { if (it.group !== g) { g = it.group; html += `<div class="group">${g}</div>`; } html += `<div class="item ${i === idx ? 'on' : ''}" data-i="${i}">${it.html}</div>`; });
    $('#pr').innerHTML = html || '<div class="group">No results</div>';
    $$('.item', $('#pr')).forEach((el) => { el.onmousemove = () => { if (idx !== +el.dataset.i) { idx = +el.dataset.i; draw(); } }; el.onclick = () => { closeScrim(); items[+el.dataset.i].run(); }; });
    $('.item.on', $('#pr'))?.scrollIntoView({ block: 'nearest' });
  };
  q.oninput = () => { idx = 0; draw(); };
  q.onkeydown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); idx = Math.min(items.length - 1, idx + 1); draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); idx = Math.max(0, idx - 1); draw(); }
    else if (e.key === 'Enter') { e.preventDefault(); const it = items[idx]; closeScrim(); it?.run(); }
    else if (e.key === 'Escape') closeScrim();
  };
  draw(); q.focus();
}
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && ['g', 'f'].includes(e.key.toLowerCase()) && !e.shiftKey) { e.preventDefault(); closeScrim(); Search.open(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('#scrim').classList.contains('show') ? closeScrim() : openPalette(); }
  else if (e.key === 'Escape') { if ($('#stage').classList.contains('show')) $('#stageClose').click(); else if ($('.menu')) $('.menu').remove(); else closeScrim(); }
  else if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault();
    const i = S.channels.findIndex((c) => c.id === S.channel);
    const n = S.channels[(i + (e.key === 'ArrowDown' ? 1 : -1) + S.channels.length) % S.channels.length];
    if (n) openChannel(n.id);
  }
});

function sheet(html, onMount) {
  const s = $('#scrim');
  s.innerHTML = `<div class="sheet">${html}</div>`;
  s.classList.add('show');
  onMount?.($('.sheet', s));
  $('.sheet input', s)?.focus();
  $$('[data-close]', s).forEach((b) => b.onclick = closeScrim);
}

function sheetNewChannel() { return Spaces.newChannel(); }
function sheetNewChannelOld() {
  sheet(`<h3>New channel</h3><p class="sub">Channels are where your team talks about a topic.</p>
    <form id="f"><div class="field"><label>Name</label><input class="input" id="n" placeholder="e.g. ctf-night" maxlength="30"></div>
    <div class="field"><label>Topic <span style="color:var(--label-3)">(optional)</span></label><input class="input" id="tp" placeholder="What’s it for?"></div>
    <div class="err" id="err"></div><div class="row"><button type="button" class="btn btn-secondary" data-close>Cancel</button><button class="btn btn-primary">Create</button></div></form>`, (el) => {
    $('#f', el).onsubmit = async (e) => {
      e.preventDefault();
      try {
        const r = await api(`/api/teams/${S.team}/channels`, { method: 'POST', body: { name: $('#n', el).value, topic: $('#tp', el).value } });
        if (!channel(r.channel.id)) S.channels.push(r.channel);
        closeScrim(); renderChannels(); openChannel(r.channel.id);
      } catch (x) { $('#err', el).textContent = x.message; }
    };
  });
}

function sheetInvite() {
  const t = teamOf(S.team); if (!t) return;
  const link = `${location.origin}/join/${t.invite}`;
  sheet(`<h3>Invite to ${esc(t.name)}</h3><p class="sub">Anyone with this link can join the team.</p>
    <div class="copy-row"><input class="input" readonly value="${esc(link)}"><button class="btn btn-primary" id="cp">Copy</button></div>
    <div class="row"><button class="btn btn-secondary" data-close>Done</button></div>`, (el) => {
    $('#cp', el).onclick = () => { navigator.clipboard.writeText(link); $('#cp', el).textContent = 'Copied'; };
    $('input', el).select();
  });
}

function sheetTeam(start) {
  let mode = start || 'discover';
  const draw = (el) => {
    const seg = `<div class="seg" style="margin-bottom:14px"><button type="button" class="${mode === 'discover' ? 'on' : ''}" data-m="discover">${icon('compass', 14)} Discover</button><button type="button" class="${mode === 'create' ? 'on' : ''}" data-m="create">Create</button><button type="button" class="${mode === 'join' ? 'on' : ''}" data-m="join">Join with invite</button></div>`;
    if (mode === 'discover') {
      el.innerHTML = `<h3>Find a workspace</h3><p class="sub">Public workspaces anyone can join. Invite-only ones stay hidden.</p>${seg}${Spaces.discoverHTML()}
        <div class="row"><button type="button" class="btn btn-secondary" data-close>Close</button></div>`;
      $$('[data-m]', el).forEach((b) => b.onclick = () => { mode = b.dataset.m; draw(el); });
      $$('[data-close]', el).forEach((b) => b.onclick = closeScrim);
      Spaces.wireDiscover(el); $('#dq', el).focus();
      return;
    }
    el.innerHTML = `<h3>${mode === 'create' ? 'Create a workspace' : 'Join a workspace'}</h3><p class="sub">${mode === 'create' ? 'A new space with #general, #build-log and #lounge.' : 'Paste an invite link or code.'}</p>
      ${seg}
      <form id="f"><input class="input" id="v" placeholder="${mode === 'create' ? 'Team name' : 'frequency.chat/join/abc1234'}">
      <div class="err" id="err"></div><div class="row"><button type="button" class="btn btn-secondary" data-close>Cancel</button><button class="btn btn-primary">${mode === 'create' ? 'Create' : 'Join'}</button></div></form>`;
    $$('[data-m]', el).forEach((b) => b.onclick = () => { mode = b.dataset.m; draw(el); });
    $$('[data-close]', el).forEach((b) => b.onclick = closeScrim);
    $('#v', el).focus();
    $('#f', el).onsubmit = async (e) => {
      e.preventDefault();
      try {
        const r = mode === 'create'
          ? await api('/api/teams', { method: 'POST', body: { name: $('#v', el).value } })
          : await api('/api/teams/join', { method: 'POST', body: { code: $('#v', el).value } });
        const me = await api('/api/me'); S.teams = me.teams;
        closeScrim(); await openTeam(r.teamId);
        toast(mode === 'create' ? 'Team created. Invite people from the team menu.' : `Joined ${r.name}`);
      } catch (x) { $('#err', el).textContent = x.message; }
    };
  };
  sheet('', draw);
}

function sheetStatus() {
  const presets = [['wrench', 'Building'], ['headphones', 'Deep focus'], ['bug', 'Debugging'], ['book', 'Studying'], ['food', 'Food break'], ['moon', 'Off for the night']];
  sheet(`<h3>Set a status</h3><p class="sub">Let your team know what you’re up to.</p>
    <form id="f"><input class="input" id="st" maxlength="60" value="${esc(S.me.status || '')}" placeholder="What are you working on?">
    <div style="display:flex;flex-wrap:wrap;gap:6px">${presets.map(([g, p]) => `<button type="button" class="btn btn-secondary" style="height:30px;font-size:13px;padding:0 12px;gap:6px" data-p="${esc(p)}">${icon(g, 14)}${esc(p)}</button>`).join('')}</div>
    <div class="row"><button type="button" class="btn btn-secondary" id="clr">Clear</button><button class="btn btn-primary">Save</button></div></form>`, (el) => {
    $$('[data-p]', el).forEach((b) => b.onclick = () => { $('#st', el).value = b.dataset.p; });
    $('#clr', el).onclick = () => { setStatus(''); closeScrim(); };
    $('#f', el).onsubmit = (e) => { e.preventDefault(); setStatus($('#st', el).value.trim()); closeScrim(); };
  });
}

const BANNERS = [['', 'Default'], ['aurora', 'Aurora'], ['sunset', 'Sunset'], ['midnight', 'Midnight'], ['terminal', 'Terminal'], ['vapor', 'Vapor']];
const COLORS = ['#0A84FF', '#30D158', '#FF9F0A', '#FF375F', '#BF5AF2', '#64D2FF', '#FFD60A', '#5E5CE6'];
async function sheetProfile() {
  const [p, cfg] = await Promise.all([api('/api/me/profile'), fetch('/api/config').then((r) => r.json()).catch(() => ({}))]);
  let color = p.color;
  sheet(`<h3>Edit profile</h3><p class="sub">Your page lives at <a href="/${esc(p.handle)}" target="_blank">${esc(location.host)}/${esc(p.handle)}</a></p>
    <form id="f" class="profile-form">
      <div class="pf-photo">${avatar(p, 'pf-av')}<div class="pf-photo-btns">
        <button type="button" class="btn btn-secondary" id="pfUp">${icon('camera', 15)} Upload photo</button>
        ${p.avatar && !isCharacter(p.avatar) ? `<button type="button" class="btn btn-secondary" id="pfRm">Remove photo</button>` : ''}
        <input type="file" id="pfFile" accept="image/png,image/jpeg,image/webp,image/gif" hidden></div></div>
      <div class="field"><label>Or be a character</label>${characterGrid(p.avatar)}</div>
      <div class="field"><label>Name</label><input class="input" id="name" maxlength="40" value="${esc(p.name)}"></div>
      <div class="field"><label>Bio</label><textarea class="input" id="bio" maxlength="200" rows="3" placeholder="what are you building?">${esc(p.bio)}</textarea></div>
      <div class="pf-2"><div class="field"><label>Location</label><input class="input" id="loc" maxlength="40" value="${esc(p.location)}" placeholder="Delhi, India"></div>
        <div class="field"><label>Website</label><input class="input" id="web" value="${esc(p.website)}" placeholder="https://…"></div></div>
      <div class="field"><label>GitHub</label>
        <div class="pf-gh"><span>github.com/</span><input class="input" id="gh" value="${esc(p.github)}" placeholder="username" spellcheck="false"></div>
        <label class="pf-check"><input type="checkbox" id="ghav" ${p.avatar && p.avatar.includes('githubusercontent') ? 'checked' : ''}> Use my GitHub picture</label>
        ${cfg.github ? `<a class="btn btn-secondary pf-oauth" href="/auth/github?mode=link">${icon('github', 15)} Verify with GitHub sign-in</a>` : ''}</div>
      <div class="field"><label>Banner</label><div class="seg">${BANNERS.map(([k, l]) => `<button type="button" data-b="${k}" class="${(p.banner || '') === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div class="err" id="err"></div>
      <div class="row"><button type="button" class="btn btn-secondary" data-close>Cancel</button><button class="btn btn-primary" id="save">Save</button></div>
    </form>`, (el) => {
    let banner = p.banner || '';
    $('#pfUp', el).onclick = () => $('#pfFile', el).click();
    $('#pfRm', el) && ($('#pfRm', el).onclick = async () => {
      const r = await api('/api/me', { method: 'PATCH', body: { removeAvatar: true } }).catch((x) => { toast(x.message); return null; });
      if (r) { applyMe(r.user); closeScrim(); toast('Photo removed. You’re a character again.'); }
    });
    $('#pfFile', el).onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      const btn = $('#pfUp', el); btn.disabled = true; btn.textContent = 'Uploading…';
      try {
        const blob = await squareAvatar(f);
        const up = await uploadBlob(blob, 'avatar.webp');
        const r = await api('/api/me', { method: 'PATCH', body: { avatarUpload: up.id } });
        applyMe(r.user);
        const av = $('.pf-av', el); av.style.background = `url('${r.user.avatar}') center/cover`; av.textContent = '';
        toast('Profile picture updated');
      } catch (x) { toast(x.message || 'Upload failed'); }
      btn.disabled = false; btn.innerHTML = `${icon('camera', 15)} Upload photo`;
    };
    $$('[data-char]', el).forEach((b) => b.onclick = async () => {
      try {
        const r = await api('/api/me', { method: 'PATCH', body: { avatarPreset: b.dataset.char } });
        applyMe(r.user);
        $$('[data-char]', el).forEach((x) => x.classList.toggle('on', x === b));
        $('.pf-av', el).style.background = `url('${r.user.avatar}') center/cover`;
        $('#pfRm', el)?.remove();
      } catch (x) { toast(x.message); }
    });
    $$('[data-b]', el).forEach((b) => b.onclick = () => { banner = b.dataset.b; $$('[data-b]', el).forEach((x) => x.classList.toggle('on', x === b)); });
    $('#f', el).onsubmit = async (e) => {
      e.preventDefault();
      $('#save', el).disabled = true;
      try {
        const r = await api('/api/me', { method: 'PATCH', body: { name: $('#name', el).value, bio: $('#bio', el).value, location: $('#loc', el).value,
          website: $('#web', el).value.trim(), github: $('#gh', el).value.trim(), useGithubAvatar: $('#ghav', el).checked, color, banner } });
        applyMe(r.user);
        closeScrim();
        toast('Profile saved');
      } catch (x) { $('#err', el).textContent = x.message; $('#save', el).disabled = false; }
    };
  });
}
function applyMe(u) {
  Object.assign(S.me, u);
  const m = S.members.get(S.me.id); if (m) Object.assign(m, u);
  renderRail(); renderMembers(); renderFeed({ keep: true }); renderInspector();
}
/** Centre-crop to a square and shrink to 512px WebP (keeps GIFs animated by uploading them as-is). */
async function squareAvatar(file) {
  if (file.type === 'image/gif') return file;
  const bmp = await createImageBitmap(file);
  const side = Math.min(bmp.width, bmp.height), size = Math.min(512, side);
  const c = document.createElement('canvas'); c.width = c.height = size;
  c.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size);
  return new Promise((res) => c.toBlob((b) => res(b), 'image/webp', 0.9));
}

async function sheetRepos() {
  sheet(`<h3>Share a repo</h3><p class="sub">Posts a live repo card in #${esc(channel(S.channel)?.name || '')}.</p>
    <input class="input" id="rq" placeholder="Filter your repos, or paste any github.com link">
    <div class="repo-pick" id="rl"><div class="empty" style="padding:14px;color:var(--label-3)">Loading…</div></div>
    <div class="row"><button type="button" class="btn btn-secondary" data-close>Close</button></div>`, async (el) => {
    let repos = [];
    const draw = () => {
      const t = $('#rq', el).value.trim().toLowerCase();
      if (/github\.com\//.test(t)) { $('#rl', el).innerHTML = `<button class="rp" data-url="${esc($('#rq', el).value.trim())}">${icon('github', 16)}<div><b>Share this link</b><span>${esc($('#rq', el).value.trim())}</span></div></button>`; }
      else $('#rl', el).innerHTML = repos.filter((r) => !t || r.name.toLowerCase().includes(t) || r.description.toLowerCase().includes(t)).slice(0, 40)
        .map((r) => `<button class="rp" data-url="${esc(r.url)}">${icon('github', 16)}<div><b>${esc(r.name)}</b><span>${esc(r.description || r.language || '')}</span></div><small>${icon('star', 12)} ${r.stars}</small></button>`).join('')
        || `<div class="empty" style="padding:14px;color:var(--label-3)">No repos match.</div>`;
      $$('.rp', el).forEach((b) => b.onclick = () => { send({ t: 'msg', channelId: S.channel, body: b.dataset.url, nonce: 'gh' + Date.now() }); closeScrim(); });
    };
    $('#rq', el).oninput = draw;
    try { repos = (await api('/api/gh/myrepos')).repos; draw(); }
    catch (x) {
      $('#rl', el).innerHTML = `<div class="empty" style="padding:14px">${esc(x.message)} <a href="#" id="lk">Open profile settings</a><br><span style="color:var(--label-3)">You can still paste any github.com link above.</span></div>`;
      $('#lk', el).onclick = (e) => { e.preventDefault(); sheetProfile(); };
    }
  });
}

function popMenu(anchor, html, place = 'right') {
  $('.menu')?.remove();
  const m = document.createElement('div'); m.className = 'menu'; m.innerHTML = html;
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  if (place === 'right') { m.style.left = r.right + 10 + 'px'; m.style.top = Math.max(10, r.bottom - m.offsetHeight) + 'px'; }
  else { m.style.left = r.left - m.offsetWidth + r.width + 'px'; m.style.top = r.bottom + 6 + 'px'; }
  // keep it on screen
  const W = window.innerWidth, H = window.innerHeight, mw = m.offsetWidth, mh = m.offsetHeight;
  m.style.left = Math.max(8, Math.min(parseFloat(m.style.left), W - mw - 8)) + 'px';
  if (parseFloat(m.style.top) + mh > H - 8) m.style.top = Math.max(8, r.top - mh - 6) + 'px';
  setTimeout(() => document.addEventListener('mousedown', function off(e) { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('mousedown', off); } }), 0);
  return m;
}
function meMenu(anchor) {
  const theme = document.documentElement.dataset.theme || 'system';
  const m = popMenu(anchor, `
    <div class="who">${avatar(S.me)}<div><b>${esc(S.me.name)}</b><small>@${esc(S.me.handle)}${S.me.status ? ' · ' + esc(S.me.status) : ''}</small></div></div><hr>
    ${S.me.guest ? `<a class="mi guest-mi" href="/signup">${icon('sparkle', 16)} Sign up to keep your chats</a>` : ''}
    <div class="mi" data-a="profile">${icon('user', 16)} Edit profile</div>
    ${S.me.guest ? '' : `<div class="mi" data-a="account">${icon('lock', 16)} Sign-in &amp; security</div>
    <div class="mi" data-a="view">${icon('link', 16)} View my page · /${esc(S.me.handle)}</div>`}
    <div class="mi" data-a="status">${icon('status', 16)} Set status</div>
    <div class="mi" data-a="notif">${icon('bell', 16)} Notifications${Push.on ? ' · on' : ''}</div>
    <div class="mi" data-a="install">${icon('download', 16)} Install app</div><hr>
    ${S.me.guest ? `<div class="mi danger" data-a="delacct">${icon('logout', 16)} Leave and forget me</div>` : `<div class="mi danger" data-a="out">${icon('logout', 16)} Sign out</div>
    <div class="mi danger" data-a="delacct">${icon('trash', 16)} Delete account</div>`}`);
  m.onclick = (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
    m.remove();
    if (a === 'status') sheetStatus();
    if (a === 'profile') People.open(S.me.id, { edit: true });
    if (a === 'account') Account.open();
    if (a === 'view') window.open(`/${S.me.handle}`, '_blank');
    if (a === 'notif') Push.sheet();
    if (a === 'install') Push.install();
    if (a === 'out') signOut();
    if (a === 'delacct') sheetDeleteAccount();
  };
}
function teamMenu(anchor) {
  if (isHuddle()) {
    const owner = teamOf(S.team)?.role === 'owner';
    const hm = popMenu(anchor, `<div class="mi" data-a="invite">${icon('link', 16)} Copy invite link</div>
      ${owner ? `<div class="mi" data-a="settings">${icon('gear', 16)} Rename or change icon</div><div class="mi danger" data-a="end">${icon('trash', 16)} End huddle</div>` : ''}
      ${S.me.guest ? `<hr><a class="mi" href="/signup">${icon('sparkle', 16)} Sign up to keep your chats</a>` : `<hr><div class="mi" data-a="team">${icon('compass', 16)} Your workspaces</div>`}`, 'below');
    hm.onclick = (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
      hm.remove();
      ({ invite: () => copyHuddleLink(), settings: () => Spaces.teamSettings(), end: endHuddle, team: () => sheetTeam() })[a]();
    };
    return;
  }
  const m = popMenu(anchor, `
    <div class="mi" data-a="settings">${icon('gear', 16)} Workspace settings</div>
    <div class="mi" data-a="invite">${icon('link', 16)} Invite people</div>
    <div class="mi" data-a="channel">${icon('plus', 16)} New channel</div><hr>
    <div class="mi" data-a="team">${icon('compass', 16)} Discover or create workspaces</div>`, 'below');
  m.onclick = (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
    m.remove();
    ({ settings: () => Spaces.teamSettings(), invite: sheetInvite, channel: sheetNewChannel, team: () => sheetTeam() })[a]();
  };
}
async function sheetDeleteAccount() {
  if (S.me.guest) {
    return sheet(`<h3>Leave as guest?</h3><p class="sub">You’ll be removed from your huddles and this guest name is gone for good.</p>
      <div class="err" id="err"></div><div class="row"><button type="button" class="btn btn-secondary" data-close>Stay</button><button type="button" class="btn btn-danger" id="glGo">Leave</button></div>`, (el) => {
      $('#glGo', el).onclick = async () => { try { await api('/api/me', { method: 'DELETE', body: {} }); location.href = '/'; } catch (x) { $('#err', el).textContent = x.message; } };
    });
  }
  const acct = await api('/api/auth/account').catch(() => ({ hasPassword: true }));
  const noPw = acct.hasPassword === false;
  sheet(`<h3>${icon('trash', 18)} Delete your account</h3>
    <p class="sub">Your profile, statuses, saved items and sessions are removed for good. Your messages stay in their channels as “Deleted user”, like Slack. Workspaces where you’re the only member are deleted too.</p>
    <form id="f"><div class="field">${noPw ? `<label>Type <b>@${esc(acct.handle)}</b> to confirm</label><input class="input" id="pw" autocomplete="off" spellcheck="false">`
      : '<label>Password</label><input class="input" type="password" id="pw" autocomplete="current-password">'}</div>
    <div class="err" id="err"></div><div class="row"><button type="button" class="btn btn-secondary" data-close>Cancel</button><button class="btn btn-danger">Delete forever</button></div></form>`, (el) => {
    $('#f', el).onsubmit = async (e) => {
      e.preventDefault();
      try { await api('/api/me', { method: 'DELETE', body: noPw ? { confirm: $('#pw', el).value } : { password: $('#pw', el).value } }); location.href = '/'; }
      catch (x) { $('#err', el).textContent = x.message; }
    };
  });
}
async function signOut() {
  if (Call.channelId) Call.leave();
  await api('/api/logout', { method: 'POST' }).catch(() => {});
  location.href = '/';
}

// ====================================================================== boot
(async function boot() {
  const mePromise = fetch('/api/me');
  // every module script (layout, spaces, canvas, people…) must be parsed before the first render
  if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
  const me = await mePromise.then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!me) { location.href = '/login'; return; }
  if (!me.teams.length) { location.href = me.user.guest ? '/huddle' : '/signup'; return; }
  S.me = me.user; S.teams = me.teams;
  document.body.classList.toggle('guest', !!S.me.guest);
  if (window.matchMedia('(max-width: 1100px)').matches) S.inspector = false; // phones/tablets: details start closed
  renderShell();
  FM.init();
  connect();
  loadDMs();
  api('/api/saved/ids').then((r) => { S.saved = new Set(r.ids); }).catch(() => {});
  Social.init();
  Push.init();
  Meets.init();
  CallX.init();
  Canvas.init();
  People.init();
  const saved = store.get('team'), want = Number(new URLSearchParams(location.search).get('team'));
  await openTeam(S.teams.some((t) => t.id === want) ? want : S.teams.some((t) => t.id === saved) ? saved : S.teams[0].id);
  if (new URLSearchParams(location.search).get('fresh')) huddleInvite();
  const b = $('#boot'); b.style.opacity = '0'; setTimeout(() => b.remove(), 400);
  const qs = new URLSearchParams(location.search);
  if (qs.get('edit') === 'profile') People.open(S.me.id, { edit: true });
  if (qs.get('tune')) { FM.tune(qs.get('tune')); FM.show(); }
  if (qs.get('open') || qs.get('dm')) openFromUrl(location.href);
  if (qs.get('gh') === 'linked') toast('GitHub linked');
  if (qs.get('gh') === 'taken') toast('That GitHub account is linked to someone else');
  window.Account?.boot(qs);
  if (qs.toString()) history.replaceState(null, '', '/app');
})();
