// Generates the default character avatars in public/avatars/*.svg. Run: node tools/make-avatars.js
const fs = require('fs');
const path = require('path');
const out = path.join(__dirname, '..', 'public', 'avatars');

// [key, label, background, main, ink]
const CHARS = [
  ['beanie', 'Beanie', '#ffe3e6', '#ff3b4e', '#a8102a'],
  ['cowboy', 'Cowboy', '#ffeedd', '#ff8a1f', '#a34a00'],
  ['bucket', 'Bucket hat', '#fff6c4', '#ffd60a', '#6e5800'],
  ['cap', 'Cap', '#dcf6e1', '#2fbf4a', '#11621f'],
  ['wizard', 'Wizard', '#e0edff', '#1f7bff', '#0a3a92'],
  ['bow', 'Bow', '#fbe3fb', '#e070e0', '#82227f'],
  ['headphones', 'Headphones', '#d9f7f3', '#14b8a6', '#0a5e55'],
  ['crown', 'Crown', '#ece3ff', '#8b5cf6', '#40188a'],
  ['party', 'Party hat', '#ffe4ef', '#ff4f9a', '#9a0f4a'],
  ['propeller', 'Propeller', '#ddf6ff', '#22b5ee', '#09607f'],
  ['astro', 'Astronaut', '#e6e7ff', '#6366f1', '#2c2a85'],
  ['beret', 'Beret', '#ffe8df', '#ff6b4a', '#93270f'],
];

const HATS = {
  beanie: (m) => `<path d="M40 50C40 24 80 24 80 50Z" fill="${m}"/><rect x="37" y="43" width="46" height="11" rx="5" fill="${m}"/>
    <path d="M44 45v7M50 45v7M56 45v7M62 45v7M68 45v7M74 45v7" stroke-width="2.4"/><circle cx="60" cy="21" r="6.5" fill="${m}"/>`,
  cowboy: (m) => `<path d="M43 44C42 26 50 21 60 28 70 21 78 26 77 44Z" fill="${m}"/><path d="M26 44c8 8 60 8 68 0" fill="none"/>
    <path d="M24 42c4 10 68 10 72 0-10 4-62 4-72 0Z" fill="${m}"/><path d="M44 39h32" stroke-width="3"/>`,
  bucket: (m) => `<path d="M44 42 47 25Q60 20 73 25L76 42Z" fill="${m}"/><path d="M33 51 40 41H80L87 51Q60 45 33 51Z" fill="${m}"/>
    <path d="M45 35h30" stroke-width="2.4"/>`,
  cap: (m) => `<path d="M41 47C41 25 79 25 79 47Z" fill="${m}"/><path d="M74 44Q94 40 98 48L76 49Z" fill="${m}"/>
    <path d="M60 28V47" stroke-width="2.4"/><circle cx="60" cy="27" r="3" fill="${m}"/>`,
  wizard: (m, ink) => `<path d="M41 44 63 3 79 44Z" fill="${m}"/><ellipse cx="60" cy="44" rx="25" ry="5.5" fill="${m}"/>
    <path d="M62 20l1.6 3.4 3.6.4-2.7 2.4.8 3.6-3.3-1.9-3.2 1.9.8-3.6-2.7-2.4 3.6-.4Z" fill="#fff" stroke-width="1.6"/>
    <path d="M52 33l1 2 2 .3-1.5 1.4.4 2.1-1.9-1-1.9 1 .4-2.1L49 35.3l2.1-.3Z" fill="#fff" stroke-width="1.4"/>`,
  bow: (m) => `<path d="M41 56C37 30 82 28 79 56 76 44 68 39 60 40 52 39 44 44 41 56Z" fill="${m}"/>
    <path d="M70 34 82 26 84 40Z M70 34 62 24 58 36Z" fill="${m}"/><circle cx="70" cy="33" r="4" fill="${m}"/>`,
  headphones: (m) => `<path d="M39 56C38 24 82 24 81 56" fill="none" stroke-width="5"/><path d="M39 56C38 24 82 24 81 56" fill="none" stroke="${m}" stroke-width="2"/>
    <rect x="33" y="47" width="10" height="19" rx="5" fill="${m}"/><rect x="77" y="47" width="10" height="19" rx="5" fill="${m}"/>`,
  crown: (m) => `<path d="M43 42V22l9 9 8-13 8 13 9-9v20Z" fill="${m}"/><path d="M43 37h34" stroke-width="2.4"/>
    <circle cx="60" cy="30" r="2.4" fill="#fff" stroke-width="1.6"/>`,
  party: (m) => `<path d="M46 40 60 6 74 40Z" fill="${m}"/><path d="M50 30 66 22M48 37 70 28" stroke-width="2.4"/>
    <circle cx="60" cy="6" r="5" fill="${m}"/><path d="M44 41c8 3 24 3 32 0" fill="none"/>`,
  propeller: (m) => `<path d="M41 47C41 26 79 26 79 47Z" fill="${m}"/><path d="M60 29V16" stroke-width="3"/>
    <ellipse cx="49" cy="15" rx="11" ry="4" fill="${m}"/><ellipse cx="71" cy="15" rx="11" ry="4" fill="${m}"/><circle cx="60" cy="15" r="3" fill="#fff"/>`,
  astro: (m, ink, bg) => `<circle cx="60" cy="56" r="28" fill="${bg}" fill-opacity=".35" stroke="${m}" stroke-width="7"/>
    <circle cx="60" cy="56" r="28" fill="none"/><circle cx="60" cy="56" r="31.5" fill="none" stroke-width="2.4"/>
    <path d="M60 25V12" stroke-width="3"/><circle cx="60" cy="10" r="4" fill="${m}"/><path d="M45 44q6-8 14-9" fill="none" stroke="#fff" stroke-width="3"/>`,
  beret: (m) => `<path d="M36 44C36 30 58 24 80 33 86 37 84 44 76 45Q56 49 36 44Z" fill="${m}"/><path d="M58 28l3-6" stroke-width="3"/>`,
};

function svg([key, label, bg, main, ink]) {
  const hat = HATS[key](main, ink, bg);
  const figure = `
    <path id="body" d="M16 126C16 94 35 80 60 80S104 94 104 126Z" fill="${main}"/>
    <path d="M52 70v12h16V70" fill="#fff"/>
    <ellipse cx="60" cy="56" rx="17" ry="20" fill="#fff"/>
    ${hat}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" role="img" aria-label="${label}">
  <defs>
    <clipPath id="c"><circle cx="60" cy="60" r="60"/></clipPath>
    <clipPath id="b"><path d="M16 126C16 94 35 80 60 80S104 94 104 126Z"/></clipPath>
    <pattern id="h" width="3.6" height="3.6" patternUnits="userSpaceOnUse" patternTransform="rotate(30)"><circle cx="1.8" cy="1.8" r="1" fill="${ink}"/></pattern>
    <linearGradient id="f" x1="0" x2="1"><stop offset="0" stop-color="#fff"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <mask id="m"><rect x="0" y="0" width="120" height="120" fill="url(#f)"/></mask>
  </defs>
  <g clip-path="url(#c)">
    <rect width="120" height="120" fill="${bg}"/>
    <g transform="translate(60 64) scale(1.2) translate(-60 -62)">
    <g fill="none" stroke="${main}" stroke-width="11" stroke-linejoin="round" stroke-linecap="round" opacity=".55">${figure}</g>
    <g stroke="${ink}" stroke-width="3.4" stroke-linejoin="round" stroke-linecap="round">${figure}</g>
    <g clip-path="url(#b)" mask="url(#m)"><rect x="10" y="78" width="60" height="50" fill="url(#h)"/></g>
    <path d="M16 126C16 94 35 80 60 80S104 94 104 126Z" fill="none" stroke="${ink}" stroke-width="3.4"/>
    </g>
  </g>
</svg>
`;
}

for (const c of CHARS) fs.writeFileSync(path.join(out, `${c[0]}.svg`), svg(c));
fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify(CHARS.map(([key, label]) => ({ key, label })), null, 1) + '\n');
console.log('wrote', CHARS.length, 'avatars');
