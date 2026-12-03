// Generates workspace/channel emblems in public/emblems/<emblem>-<colour>.svg. Run: node tools/make-emblems.js
const fs = require('fs');
const path = require('path');
const out = path.join(__dirname, '..', 'public', 'emblems');

// colour key -> [background, main, ink]  (same family as the character avatars)
const COLOURS = {
  red: ['#ffe3e6', '#ff3b4e', '#a8102a'], orange: ['#ffeedd', '#ff8a1f', '#a34a00'], yellow: ['#fff6c4', '#ffd60a', '#6e5800'],
  green: ['#dcf6e1', '#2fbf4a', '#11621f'], teal: ['#d9f7f3', '#14b8a6', '#0a5e55'], sky: ['#ddf6ff', '#22b5ee', '#09607f'],
  blue: ['#e0edff', '#1f7bff', '#0a3a92'], indigo: ['#e6e7ff', '#6366f1', '#2c2a85'], purple: ['#ece3ff', '#8b5cf6', '#40188a'],
  pink: ['#fbe3fb', '#e070e0', '#82227f'], rose: ['#ffe4ef', '#ff4f9a', '#9a0f4a'], night: ['#17171b', '#f2f2f7', '#000000'],
};

const W = '#fff';
const EMBLEMS = {
  rocket: (m) => `<path d="M46 62 34 80l13-3ZM74 62l12 18-13-3Z" fill="${m}"/><path d="M60 20c15 11 19 30 14 50H46c-5-20-1-39 14-50Z" fill="${m}"/>
    <circle cx="60" cy="46" r="7.5" fill="${W}"/><path d="M51 72 60 96l9-24Z" fill="${W}"/>`,
  bolt: (m) => `<path d="M67 18 38 66h20l-7 36 32-50H62Z" fill="${m}"/>`,
  planet: (m) => `<circle cx="60" cy="60" r="23" fill="${m}"/><path d="M38 52c-14 6-18 13-15 18 4 8 28 5 50-6s34-25 30-32c-3-5-12-5-23-1" fill="none"/>
    <path d="M50 44a10 10 0 0 1 8-5" fill="none" stroke="${W}" stroke-width="4"/>`,
  laptop: (m) => `<rect x="33" y="30" width="54" height="38" rx="5" fill="${m}"/><rect x="39" y="36" width="42" height="26" rx="2" fill="${W}"/>
    <path d="M24 74h72l-6 12H30Z" fill="${m}"/><path d="M45 44l6 5-6 5M55 56h9" fill="none"/>`,
  terminal: (m) => `<rect x="26" y="28" width="68" height="62" rx="8" fill="${m}"/><rect x="33" y="44" width="54" height="39" rx="3" fill="${W}"/>
    <path d="M40 54l7 6-7 6M52 70h14" fill="none"/><circle cx="35" cy="36" r="2" fill="${W}"/><circle cx="42" cy="36" r="2" fill="${W}"/>`,
  coffee: (m) => `<path d="M34 46h42v20a17 17 0 0 1-17 17h-8a17 17 0 0 1-17-17Z" fill="${m}"/><path d="M76 52h5a8 8 0 0 1 0 16h-6" fill="none"/>
    <path d="M47 24q5 5 0 11M59 22q5 5 0 11" fill="none"/><path d="M40 52h30" stroke="${W}" stroke-width="4"/>`,
  gamepad: (m) => `<path d="M38 44q-14 0-16 20-2 18 9 18 7 0 13-9h32q6 9 13 9 11 0 9-18-2-20-16-20Z" fill="${m}"/>
    <path d="M41 56v12M35 62h12" fill="none"/><circle cx="79" cy="57" r="3.6" fill="${W}"/><circle cx="86" cy="65" r="3.6" fill="${W}"/>`,
  headphones: (m) => `<path d="M32 74V62a28 28 0 0 1 56 0v12" fill="none" stroke-width="10"/><path d="M32 74V62a28 28 0 0 1 56 0v12" fill="none" stroke="${m}" stroke-width="3.6"/>
    <rect x="24" y="60" width="16" height="28" rx="7" fill="${m}"/><rect x="80" y="60" width="16" height="28" rx="7" fill="${m}"/>`,
  flame: (m) => `<path d="M60 18c4 15 24 22 24 45a24 24 0 0 1-48 0c0-13 8-18 8-28 7 4 10 11 10 17 4-9 6-21 6-34Z" fill="${m}"/>
    <path d="M60 58c3 7 11 9 11 17a11 11 0 0 1-22 0c0-7 7-9 11-17Z" fill="${W}"/>`,
  robot: (m, ink) => `<path d="M60 36V26" fill="none"/><circle cx="60" cy="23" r="5" fill="${m}"/><rect x="26" y="52" width="8" height="16" rx="3" fill="${m}"/><rect x="86" y="52" width="8" height="16" rx="3" fill="${m}"/>
    <rect x="33" y="36" width="54" height="48" rx="10" fill="${m}"/><rect x="40" y="45" width="40" height="23" rx="7" fill="${W}"/>
    <circle cx="51" cy="56" r="3.6" fill="${ink}"/><circle cx="69" cy="56" r="3.6" fill="${ink}"/><path d="M50 76h20" fill="none"/>`,
  tent: (m) => `<path d="M60 24 24 88h72Z" fill="${m}"/><path d="M60 54 48 88h24Z" fill="${W}"/><path d="M60 24V12l10 5-10 5" fill="none"/><path d="M16 88h88" fill="none"/>`,
  cube: (m) => `<path d="M60 22 92 40v38L60 96 28 78V40Z" fill="${m}"/><path d="M60 22 92 40 60 58 28 40Z" fill="${W}"/><path d="M60 58v38" fill="none"/>`,
  crown: (m) => `<path d="M26 82V40l17 15 17-27 17 27 17-15v42Z" fill="${m}"/><path d="M26 72h68" fill="none"/>
    <circle cx="60" cy="58" r="5" fill="${W}"/><circle cx="42" cy="64" r="3" fill="${W}"/><circle cx="78" cy="64" r="3" fill="${W}"/>`,
  star: (m) => `<path d="M60 18l12 26 28 3-21 19 6 28-25-14-25 14 6-28-21-19 28-3Z" fill="${m}"/><path d="M53 50l7-14" stroke="${W}" stroke-width="4"/>`,
  music: (m) => `<path d="M50 38l38-10v12l-38 10Z" fill="${m}"/><path d="M50 40v40M88 30v38" fill="none"/>
    <ellipse cx="40" cy="80" rx="11" ry="9" fill="${m}"/><ellipse cx="78" cy="68" rx="11" ry="9" fill="${m}"/>`,
  globe: (m) => `<circle cx="60" cy="60" r="30" fill="${m}"/><path d="M30 60h60M60 30c-13 10-13 50 0 60M60 30c13 10 13 50 0 60M36 44h48M36 76h48" fill="none"/>`,
};

function svg(key, [bg, main, ink]) {
  const dark = bg === '#17171b';
  const fig = EMBLEMS[key](main, ink);
  const stroke = dark ? '#f2f2f7' : ink;
  const halo = dark ? '#3a3a40' : main;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
  <defs>
    <clipPath id="o">${fig.replace(/<[a-z]+[^>]* fill="none"[^>]*\/>/g, '')}</clipPath>
    <pattern id="h" width="3.6" height="3.6" patternUnits="userSpaceOnUse" patternTransform="rotate(30)"><circle cx="1.8" cy="1.8" r="1" fill="${dark ? '#000' : ink}"/></pattern>
    <linearGradient id="f" x1="1" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#fff"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <mask id="m"><rect width="120" height="120" fill="url(#f)"/></mask>
  </defs>
  <rect width="120" height="120" fill="${bg}"/>
  <g fill="none" stroke="${halo}" stroke-width="11" stroke-linejoin="round" stroke-linecap="round" opacity=".55">${fig}</g>
  <g stroke="${stroke}" stroke-width="3.6" stroke-linejoin="round" stroke-linecap="round">${dark ? fig.replace(new RegExp(main, 'g'), '#30d158') : fig}</g>
  <g clip-path="url(#o)" mask="url(#m)"><rect width="120" height="120" fill="url(#h)" opacity=".7"/></g>
</svg>
`;
}

let n = 0;
for (const k of Object.keys(EMBLEMS)) for (const [c, pal] of Object.entries(COLOURS)) { fs.writeFileSync(path.join(out, `${k}-${c}.svg`), svg(k, pal)); n++; }
fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify({ emblems: Object.keys(EMBLEMS), colours: Object.fromEntries(Object.entries(COLOURS).map(([k, v]) => [k, v[1]])) }, null, 1) + '\n');
console.log('wrote', n, 'emblems');
