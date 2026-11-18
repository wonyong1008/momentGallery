// 운영자 전시관용 예시 작품(SVG)을 생성한다.
// 외부 이미지를 쓰지 않고 시드 기반 절차적 그림을 직접 만들어 저작권 문제를 피한다.
// 결과는 결정적(deterministic)이므로 몇 번을 실행해도 같은 파일이 나온다.
//   실행: npm run seed:art
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const galleries = JSON.parse(readFileSync(join(here, '../src/data/seed/galleries.json'), 'utf8'));
const outRoot = join(here, '../public/seed');

const W = 800;
const H = 600;

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function makeRng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const r = (min, max) => min + next() * (max - min);
  r.int = (min, max) => Math.floor(r(min, max + 1));
  r.pick = (arr) => arr[Math.floor(next() * arr.length)];
  r.chance = (p) => next() < p;
  return r;
}
const f = (n) => Math.round(n * 10) / 10;
const grad = (id, c1, c2) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>`;
const svg = (defs, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${defs}</defs>${body}</svg>\n`;

function ridge(r, base, amp, step, color, opacity = 1) {
  let d = `M0,${H} L0,${f(base - r(0, amp))}`;
  for (let x = step; x <= W; x += step) d += ` L${x},${f(base - r(0, amp))}`;
  return `<path d="${d} L${W},${H}Z" fill="${color}" opacity="${opacity}"/>`;
}

// ── 풍경 ────────────────────────────────────────────────
const LANDSCAPE = {
  day: [
    { sky: ['#ffd9a0', '#fff3dc'], sun: '#fff7c2', hills: ['#9db4c8', '#6f8fa8', '#4c6b82', '#2f4858'] },
    { sky: ['#8ec5fc', '#e0f4ff'], sun: '#ffffff', hills: ['#a8d5ba', '#7dbb8f', '#4f9a6b', '#2f6f4f'] },
    { sky: ['#74b9ff', '#dff3ff'], sun: '#fff9d6', hills: ['#b7e08a', '#8fcb62', '#62a843', '#3f7d2c'] },
    { sky: ['#ff9a76', '#ffd8a8'], sun: '#fff0b3', hills: ['#c47a6a', '#9c5a57', '#6f3f4a', '#45283a'] },
    { sky: ['#cfd9df', '#f3f6f7'], sun: '#ffffff', hills: ['#c5d0d6', '#a3b3bc', '#7d919c', '#566b77'] },
    { sky: ['#5fa8f5', '#cfeaff'], sun: '#ffffff', hills: ['#a9c7e8', '#7fa6d4', '#5580b8', '#335c94'] },
  ],
  dusk: [
    { sky: ['#f76b1c', '#fad961'], sun: '#fff3b0', hills: ['#d9825b', '#b85c44', '#8a3d33', '#5a2526'] },
    { sky: ['#fc6076', '#ff9a44'], sun: '#ffe9a8', hills: ['#e8b27a', '#d1905a', '#a86a3f', '#74452a'] },
    { sky: ['#f6d365', '#fda085'], sun: '#fffbe0', hills: ['#c9a27e', '#a67c5b', '#7d5a41', '#553b2b'] },
    { sky: ['#6a3093', '#f7a1c4'], sun: '#ffe1ec', hills: ['#a66bb0', '#7d4a94', '#573070', '#371d4d'] },
    { sky: ['#355c7d', '#f8b195'], sun: '#fff1d0', hills: ['#8d7b9c', '#6c5b7b', '#4b3f5c', '#2e2740'] },
    { sky: ['#ee9ca7', '#ffdde1'], sun: '#ffffff', hills: ['#d4a5a5', '#b07f85', '#875c68', '#5c3d4a'] },
  ],
};
function landscape(r, i, opt) {
  const p = LANDSCAPE[opt.palette ?? 'day'][i % 6];
  const sunX = r(160, 640);
  const sunY = r(110, 260);
  let body = `<rect width="${W}" height="${H}" fill="url(#sky)"/>`;
  body += `<circle cx="${f(sunX)}" cy="${f(sunY)}" r="${f(r(70, 110))}" fill="${p.sun}" opacity="0.35"/>`;
  body += `<circle cx="${f(sunX)}" cy="${f(sunY)}" r="${f(r(34, 52))}" fill="${p.sun}"/>`;
  for (let c = 0; c < 3; c++) {
    const cx = r(60, 740);
    const cy = r(60, 200);
    body += `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(r(50, 90))}" ry="${f(r(12, 20))}" fill="#fff" opacity="0.5"/>`;
  }
  body += ridge(r, 330, 150, 80, p.hills[0], 0.8);
  body += ridge(r, 400, 120, 64, p.hills[1]);
  body += ridge(r, 470, 90, 50, p.hills[2]);
  if (i % 2 === 1) {
    body += `<rect y="490" width="${W}" height="110" fill="${p.sky[0]}" opacity="0.75"/>`;
    for (let k = 0; k < 7; k++) {
      const y = 505 + k * 13;
      const x = r(40, 520);
      body += `<rect x="${f(x)}" y="${y}" width="${f(r(120, 260))}" height="3" rx="1.5" fill="#fff" opacity="0.35"/>`;
    }
  } else {
    body += ridge(r, 545, 50, 40, p.hills[3]);
  }
  return svg(grad('sky', p.sky[0], p.sky[1]), body);
}

// ── 도시 야경 ────────────────────────────────────────────
function cityNight(r, i) {
  const skies = [['#0b1026', '#3b2a5c'], ['#101935', '#274472'], ['#1a1033', '#5c2a55'], ['#06141f', '#1f4e5f'], ['#141e30', '#35577d'], ['#0a0a18', '#2a2a4a']];
  const s = skies[i % 6];
  let body = `<rect width="${W}" height="${H}" fill="url(#sky)"/>`;
  for (let k = 0; k < 70; k++) {
    body += `<circle cx="${f(r(0, W))}" cy="${f(r(0, 330))}" r="${f(r(0.6, 1.8))}" fill="#fff" opacity="${f(r(0.3, 0.9))}"/>`;
  }
  const mx = r(120, 680);
  body += `<circle cx="${f(mx)}" cy="${f(r(80, 170))}" r="${f(i % 6 === 1 ? 70 : r(30, 46))}" fill="#fdf6d8"/>`;
  const water = i % 6 === 3;
  const ground = water ? 470 : H;
  let x = -10;
  while (x < W) {
    const bw = r(50, 100);
    const bh = r(110, 250);
    body += `<rect x="${f(x)}" y="${f(ground - bh)}" width="${f(bw)}" height="${f(bh)}" fill="#1c2340" opacity="0.85"/>`;
    x += bw + r(-6, 10);
  }
  x = -20;
  while (x < W) {
    const bw = r(60, 120);
    const bh = r(90, 330);
    const top = ground - bh;
    body += `<rect x="${f(x)}" y="${f(top)}" width="${f(bw)}" height="${f(bh)}" fill="#0c1022"/>`;
    const lit = r.pick(['#ffd166', '#ffe9a8', '#9be7ff']);
    for (let wy = top + 14; wy < ground - 16; wy += 22) {
      for (let wx = x + 10; wx < x + bw - 14; wx += 18) {
        if (r.chance(0.42)) body += `<rect x="${f(wx)}" y="${f(wy)}" width="9" height="12" fill="${lit}" opacity="${f(r(0.6, 1))}"/>`;
      }
    }
    x += bw + r(2, 14);
  }
  if (water) {
    body += `<rect y="${ground}" width="${W}" height="${H - ground}" fill="#0a1430"/>`;
    for (let k = 0; k < 40; k++) {
      body += `<rect x="${f(r(0, W))}" y="${f(r(ground + 6, H - 6))}" width="${f(r(14, 60))}" height="2.5" rx="1" fill="${r.pick(['#ffd166', '#9be7ff', '#ffffff'])}" opacity="${f(r(0.2, 0.6))}"/>`;
    }
  }
  return svg(grad('sky', s[0], s[1]), body);
}

// ── 감성 일러스트 ────────────────────────────────────────
function abstract(r, i) {
  const palettes = [
    ['#fff1e6', '#ffb4a2', '#e5989b', '#b5838d', '#ffcdb2'],
    ['#f1faee', '#a8dadc', '#457b9d', '#e9c46a', '#f4a261'],
    ['#fff0f6', '#fbb1bd', '#ff8fab', '#c9ada7', '#ffe5ec'],
    ['#f8f4e3', '#d4a373', '#ccd5ae', '#e9edc9', '#faedcd'],
    ['#edf6f9', '#83c5be', '#006d77', '#ffddd2', '#e29578'],
    ['#fdf0d5', '#f4978e', '#f8ad9d', '#84a59d', '#f6bd60'],
  ];
  const p = palettes[i % 6];
  let body = `<rect width="${W}" height="${H}" fill="${p[0]}"/>`;
  for (let k = 0; k < 7; k++) {
    const c = p[1 + (k % 4)];
    if (k % 3 === 2) {
      body += `<rect x="${f(r(40, 560))}" y="${f(r(40, 400))}" width="${f(r(120, 260))}" height="${f(r(120, 260))}" rx="${f(r(40, 110))}" fill="${c}" opacity="${f(r(0.55, 0.85))}"/>`;
    } else {
      body += `<circle cx="${f(r(80, 720))}" cy="${f(r(80, 520))}" r="${f(r(50, 150))}" fill="${c}" opacity="${f(r(0.5, 0.85))}"/>`;
    }
  }
  for (let k = 0; k < 4; k++) {
    const y = r(120, 520);
    const a = r(20, 60);
    body += `<path d="M${f(r(-20, 120))},${f(y)} q100,${f(-a)} 200,0 t200,0 t200,0 t200,0" fill="none" stroke="${p[3]}" stroke-width="${f(r(3, 7))}" stroke-linecap="round" opacity="0.7"/>`;
  }
  return svg('', body);
}

// ── 꽃 ──────────────────────────────────────────────────
function flower(r, i) {
  const bgs = ['#fdf6ec', '#fff8d6', '#eef7ee', '#eaf4fb', '#f1eafa', '#fef1e6'];
  const petals = [['#ff8fa3', '#ffc2d1'], ['#ffd166', '#ffe9a8'], ['#ef476f', '#ffd166', '#f78c6b'], ['#74c0fc', '#a5d8ff'], ['#9d4edd', '#c77dff', '#e0aaff'], ['#ff8fa3', '#ffd166', '#74c0fc', '#c77dff']];
  const cols = petals[i % 6];
  const count = [1, 4, 3, 4, 5, 6][i % 6];
  const lean = i % 6 === 3 ? 60 : 0;
  let body = `<rect width="${W}" height="${H}" fill="${bgs[i % 6]}"/><rect y="500" width="${W}" height="100" fill="#b7d7a8"/><rect y="500" width="${W}" height="14" fill="#9cc58c"/>`;
  for (let k = 0; k < count; k++) {
    const x = (W / (count + 1)) * (k + 1) + r(-20, 20);
    const top = r(170, 300) - (count === 1 ? 20 : 0);
    const size = count === 1 ? 78 : r(36, 56);
    const hx = x + lean + r(-10, 10);
    const col = cols[k % cols.length];
    body += `<path d="M${f(x)},520 Q${f(x + lean * 0.2)},${f((520 + top) / 2)} ${f(hx)},${f(top)}" fill="none" stroke="#5a8f4e" stroke-width="${count === 1 ? 10 : 7}" stroke-linecap="round"/>`;
    body += `<ellipse cx="${f(x + 26)}" cy="${f(top + (520 - top) * 0.55)}" rx="30" ry="12" fill="#6fae5e" transform="rotate(-28 ${f(x + 26)} ${f(top + (520 - top) * 0.55)})"/>`;
    body += `<ellipse cx="${f(x - 24)}" cy="${f(top + (520 - top) * 0.7)}" rx="28" ry="11" fill="#7fbf6d" transform="rotate(28 ${f(x - 24)} ${f(top + (520 - top) * 0.7)})"/>`;
    const n = r.int(5, 8);
    for (let a = 0; a < n; a++) {
      const ang = (360 / n) * a;
      body += `<ellipse cx="${f(hx)}" cy="${f(top - size * 0.62)}" rx="${f(size * 0.36)}" ry="${f(size * 0.62)}" fill="${col}" transform="rotate(${f(ang)} ${f(hx)} ${f(top)})"/>`;
    }
    body += `<circle cx="${f(hx)}" cy="${f(top)}" r="${f(size * 0.34)}" fill="#fff3bf"/><circle cx="${f(hx)}" cy="${f(top)}" r="${f(size * 0.2)}" fill="#f4a261"/>`;
  }
  return svg('', body);
}

// ── 바다 ────────────────────────────────────────────────
function seaside(r, i) {
  const skies = [['#7fd3f7', '#e3f6ff'], ['#9bd8f5', '#fdf3d7'], ['#6ec3f4', '#dff4ff'], ['#ff8e6e', '#ffd9a0'], ['#8ecdf0', '#eef9ff'], ['#ffd6a5', '#fff4e0']];
  const seas = [['#2a9df4', '#1167b1'], ['#3fb5e5', '#1b7fb5'], ['#27a4dd', '#0f6aa3'], ['#d96a5b', '#7c3f6b'], ['#2f9bd6', '#155e8f'], ['#5cb8e4', '#2a7fb0']];
  const s = skies[i % 6];
  const horizon = 320;
  let body = `<rect width="${W}" height="${H}" fill="url(#sky)"/>`;
  const sx = r(150, 650);
  body += `<circle cx="${f(sx)}" cy="${f(i % 6 === 3 ? horizon - 10 : r(90, 190))}" r="${f(r(40, 62))}" fill="#fff6c9"/>`;
  for (let c = 0; c < 3; c++) body += `<ellipse cx="${f(r(60, 740))}" cy="${f(r(50, 200))}" rx="${f(r(50, 90))}" ry="${f(r(12, 20))}" fill="#fff" opacity="0.7"/>`;
  if (i % 6 === 2 || i % 6 === 5) {
    const ix = r(450, 620);
    body += `<ellipse cx="${f(ix)}" cy="${horizon + 2}" rx="110" ry="34" fill="#4d9a63"/><rect x="${f(ix - 4)}" y="${horizon - 86}" width="8" height="60" fill="#7a5a3a"/>`;
    for (let a = -2; a <= 2; a++) body += `<ellipse cx="${f(ix + a * 16)}" cy="${horizon - 88 + Math.abs(a) * 6}" rx="26" ry="8" fill="#3f8a4f" transform="rotate(${a * 22} ${f(ix)} ${horizon - 86})"/>`;
  }
  body += `<rect y="${horizon}" width="${W}" height="${H - horizon}" fill="url(#sea)"/>`;
  for (let k = 0; k < 18; k++) {
    const y = r(horizon + 12, 500);
    body += `<rect x="${f(r(0, 700))}" y="${f(y)}" width="${f(r(40, 150))}" height="3" rx="1.5" fill="#fff" opacity="${f(r(0.25, 0.6))}"/>`;
  }
  if (i % 6 === 1 || i % 6 === 4) {
    const bx = r(200, 560);
    const by = horizon + 60;
    body += `<path d="M${f(bx - 46)},${by} h92 l-16,22 h-60z" fill="#7a4a2b"/><rect x="${f(bx - 2)}" y="${by - 96}" width="4" height="96" fill="#5b3a22"/><path d="M${f(bx + 4)},${by - 94} L${f(bx + 54)},${by - 8} H${f(bx + 4)}Z" fill="#fff"/><path d="M${f(bx - 4)},${by - 80} L${f(bx - 40)},${by - 8} H${f(bx - 4)}Z" fill="#ffe3e3"/>`;
  }
  body += `<path d="M0,${H} V${f(r(510, 540))} Q${f(r(200, 400))},${f(r(480, 520))} ${W},${f(r(530, 570))} V${H}Z" fill="#f6e0b5"/>`;
  return svg(grad('sky', s[0], s[1]) + grad('sea', seas[i % 6][0], seas[i % 6][1]), body);
}

// ── 동물 ────────────────────────────────────────────────
function animal(r, i, opt) {
  const species = opt.species[i % opt.species.length];
  const bgs = [['#ffe8cc', '#ffd8a8'], ['#d3f9d8', '#b2f2bb'], ['#e7f5ff', '#a5d8ff'], ['#fff3bf', '#ffec99'], ['#f3d9fa', '#eebefa'], ['#ffe3e3', '#ffc9c9']];
  const furs = { cat: ['#f4a259', '#8d99ae', '#f1dca7', '#5c5470', '#e07a5f', '#3d405b'], dog: ['#c68642', '#f2d0a4', '#8d6e63', '#e0c097'], rabbit: ['#ffffff', '#f1e3d3', '#d7ccc8'], bear: ['#8d6e63', '#a1887f', '#6d4c41'] };
  const fur = furs[species][i % furs[species].length];
  const bg = bgs[i % 6];
  const cx = 400;
  const cy = 330;
  let body = `<rect width="${W}" height="${H}" fill="${bg[0]}"/><circle cx="${cx}" cy="${cy - 20}" r="250" fill="${bg[1]}"/>`;
  if (species === 'cat') {
    body += `<path d="M${cx - 150},${cy - 70} L${cx - 130},${cy - 210} L${cx - 40},${cy - 130}Z" fill="${fur}"/><path d="M${cx + 150},${cy - 70} L${cx + 130},${cy - 210} L${cx + 40},${cy - 130}Z" fill="${fur}"/>`;
    body += `<path d="M${cx - 128},${cy - 100} L${cx - 120},${cy - 175} L${cx - 72},${cy - 130}Z" fill="#ffc9c9"/><path d="M${cx + 128},${cy - 100} L${cx + 120},${cy - 175} L${cx + 72},${cy - 130}Z" fill="#ffc9c9"/>`;
  } else if (species === 'dog') {
    body += `<ellipse cx="${cx - 150}" cy="${cy - 20}" rx="46" ry="110" fill="#5b4636" transform="rotate(14 ${cx - 150} ${cy - 20})"/><ellipse cx="${cx + 150}" cy="${cy - 20}" rx="46" ry="110" fill="#5b4636" transform="rotate(-14 ${cx + 150} ${cy - 20})"/>`;
  } else if (species === 'rabbit') {
    body += `<ellipse cx="${cx - 70}" cy="${cy - 200}" rx="40" ry="120" fill="${fur}" stroke="#d7ccc8" stroke-width="4"/><ellipse cx="${cx + 70}" cy="${cy - 200}" rx="40" ry="120" fill="${fur}" stroke="#d7ccc8" stroke-width="4"/>`;
    body += `<ellipse cx="${cx - 70}" cy="${cy - 195}" rx="18" ry="86" fill="#ffc9c9"/><ellipse cx="${cx + 70}" cy="${cy - 195}" rx="18" ry="86" fill="#ffc9c9"/>`;
  } else {
    body += `<circle cx="${cx - 130}" cy="${cy - 130}" r="56" fill="${fur}"/><circle cx="${cx + 130}" cy="${cy - 130}" r="56" fill="${fur}"/><circle cx="${cx - 130}" cy="${cy - 130}" r="28" fill="#d7b9a8"/><circle cx="${cx + 130}" cy="${cy - 130}" r="28" fill="#d7b9a8"/>`;
  }
  body += `<ellipse cx="${cx}" cy="${cy}" rx="170" ry="150" fill="${fur}"${species === 'rabbit' ? ' stroke="#d7ccc8" stroke-width="4"' : ''}/>`;
  if (species !== 'cat') body += `<ellipse cx="${cx}" cy="${cy + 50}" rx="74" ry="56" fill="#fff8ee"/>`;
  const sleepy = i % 6 === 3;
  for (const dx of [-66, 66]) {
    if (sleepy) body += `<path d="M${cx + dx - 22},${cy - 20} q22,18 44,0" fill="none" stroke="#2b2b2b" stroke-width="7" stroke-linecap="round"/>`;
    else body += `<circle cx="${cx + dx}" cy="${cy - 22}" r="${species === 'cat' ? 22 : 17}" fill="#2b2b2b"/><circle cx="${cx + dx + 6}" cy="${cy - 29}" r="6" fill="#fff"/>`;
  }
  body += `<path d="M${cx - 16},${cy + 22} h32 l-16,18z" fill="${species === 'cat' || species === 'rabbit' ? '#ff8fa3' : '#2b2b2b'}"/>`;
  body += `<path d="M${cx},${cy + 40} v14 M${cx},${cy + 54} q-22,22 -42,4 M${cx},${cy + 54} q22,22 42,4" fill="none" stroke="#2b2b2b" stroke-width="5" stroke-linecap="round"/>`;
  body += `<circle cx="${cx - 112}" cy="${cy + 40}" r="24" fill="#ff8fa3" opacity="0.45"/><circle cx="${cx + 112}" cy="${cy + 40}" r="24" fill="#ff8fa3" opacity="0.45"/>`;
  if (species === 'cat') {
    for (const s of [-1, 1]) for (const dy of [-8, 10]) body += `<path d="M${cx + s * 90},${cy + 36 + dy} l${s * 90},${dy}" stroke="#2b2b2b" stroke-width="3" stroke-linecap="round" opacity="0.6"/>`;
  }
  return svg('', body);
}

// ── 추억의 물건 ──────────────────────────────────────────
function object(r, i) {
  const bgs = [['#f3e9dc', '#c9a27e'], ['#e8ecf1', '#9aa5b1'], ['#f5efe0', '#b08968'], ['#eef1e6', '#a3b18a'], ['#f1e3d3', '#b5838d'], ['#e9edf5', '#8d99ae']];
  const bg = bgs[i % 6];
  let body = `<rect width="${W}" height="${H}" fill="${bg[0]}"/><rect y="430" width="${W}" height="170" fill="${bg[1]}"/><ellipse cx="400" cy="452" rx="250" ry="26" fill="#000" opacity="0.15"/>`;
  const kind = i % 4;
  if (kind === 0) {
    const c = r.pick(['#3d405b', '#5c4033', '#2f3e46']);
    body += `<rect x="330" y="150" width="140" height="50" rx="8" fill="${c}"/><rect x="200" y="190" width="400" height="250" rx="22" fill="${c}"/><rect x="200" y="250" width="400" height="90" fill="#d9c5a0"/><circle cx="400" cy="315" r="96" fill="#1b1b1b"/><circle cx="400" cy="315" r="72" fill="#3a506b"/><circle cx="400" cy="315" r="44" fill="#0b132b"/><circle cx="378" cy="292" r="14" fill="#fff" opacity="0.6"/><rect x="520" y="208" width="52" height="28" rx="6" fill="#f2cc8f"/><circle cx="246" cy="222" r="14" fill="#e07a5f"/>`;
  } else if (kind === 1) {
    const c = r.pick(['#e07a5f', '#457b9d', '#f2cc8f', '#81b29a']);
    body += `<rect x="170" y="170" width="460" height="280" rx="18" fill="#2b2d42"/><rect x="200" y="196" width="400" height="160" rx="10" fill="${c}"/><rect x="230" y="212" width="340" height="34" rx="4" fill="#fff"/><rect x="250" y="226" width="${f(r(120, 260))}" height="5" fill="#8d99ae"/><rect x="270" y="268" width="260" height="70" rx="35" fill="#2b2d42"/><circle cx="320" cy="303" r="26" fill="#fff"/><circle cx="480" cy="303" r="26" fill="#fff"/><circle cx="320" cy="303" r="10" fill="#2b2d42"/><circle cx="480" cy="303" r="10" fill="#2b2d42"/><path d="M250,450 l24,-66 h252 l24,66z" fill="#3d405b"/>`;
  } else if (kind === 2) {
    const c = r.pick(['#ffffff', '#f4e1d2', '#dfe7fd']);
    body += `<ellipse cx="400" cy="440" rx="220" ry="30" fill="#fff"/><ellipse cx="400" cy="436" rx="150" ry="16" fill="#e5e5e5"/><path d="M270,250 h260 q0,180 -130,186 q-130,-6 -130,-186z" fill="${c}"/><ellipse cx="400" cy="250" rx="130" ry="26" fill="#fff"/><ellipse cx="400" cy="254" rx="112" ry="18" fill="#b5651d"/><path d="M528,280 q80,0 70,60 q-10,50 -84,40" fill="none" stroke="${c}" stroke-width="22" stroke-linecap="round"/><path d="M300,330 q100,40 200,0" fill="none" stroke="#e07a5f" stroke-width="8" opacity="0.7"/>`;
    for (const dx of [-40, 0, 40]) body += `<path d="M${400 + dx},210 q-16,-30 0,-56 q16,-26 0,-52" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" opacity="0.8"/>`;
  } else {
    body += `<g transform="rotate(${f(r(-6, 6))} 400 320)"><rect x="190" y="190" width="420" height="270" rx="8" fill="#fffaf0"/><path d="M190,196 L400,350 L610,196" fill="none" stroke="#d4a373" stroke-width="6"/><path d="M190,456 L340,320 M610,456 L460,320" stroke="#e6ccb2" stroke-width="5"/><circle cx="400" cy="352" r="30" fill="#c1121f"/><circle cx="400" cy="352" r="18" fill="#e5383b"/><rect x="520" y="210" width="62" height="74" fill="#a8dadc" stroke="#fff" stroke-width="6"/></g>`;
  }
  return svg('', body);
}

// ── 우리 집 ──────────────────────────────────────────────
function house(r, i) {
  const seasons = [
    { sky: ['#a9def9', '#e4f6ff'], ground: '#9bd38d', crown: '#6fbf73', wall: '#fff3e0', roof: '#e07a5f' },
    { sky: ['#bde0fe', '#fff0f6'], ground: '#b7e4a0', crown: '#ffb7c5', wall: '#fff8e7', roof: '#d1495b' },
    { sky: ['#56ccf2', '#d6f3ff'], ground: '#7bc96f', crown: '#3d9950', wall: '#fffbe6', roof: '#f4a259' },
    { sky: ['#f6a65b', '#ffe0b5'], ground: '#c9a66b', crown: '#e36414', wall: '#fdebd0', roof: '#9a3b2f' },
    { sky: ['#cdd9e5', '#f4f8fb'], ground: '#ffffff', crown: '#e9f1f7', wall: '#f7ede2', roof: '#7a8ba0' },
    { sky: ['#90e0ef', '#f1fbff'], ground: '#a7d98b', crown: '#8fd694', wall: '#fff3e0', roof: '#c8553d' },
  ];
  const s = seasons[i % 6];
  const hx = r(210, 300);
  let body = `<rect width="${W}" height="${H}" fill="url(#sky)"/>`;
  if (i % 6 !== 4) body += `<circle cx="${f(r(560, 700))}" cy="${f(r(80, 130))}" r="44" fill="#fff6c9"/>`;
  body += `<rect y="440" width="${W}" height="160" fill="${s.ground}"/>`;
  const tx = hx + 380;
  body += `<rect x="${f(tx - 14)}" y="300" width="28" height="150" fill="#7a5a3a"/><circle cx="${f(tx)}" cy="250" r="86" fill="${s.crown}"/><circle cx="${f(tx - 56)}" cy="296" r="54" fill="${s.crown}"/><circle cx="${f(tx + 56)}" cy="296" r="54" fill="${s.crown}"/>`;
  body += `<rect x="${f(hx)}" y="260" width="260" height="190" fill="${s.wall}"/><path d="M${f(hx - 30)},264 L${f(hx + 130)},150 L${f(hx + 290)},264Z" fill="${s.roof}"/><rect x="${f(hx + 190)}" y="160" width="30" height="60" fill="${s.roof}"/>`;
  body += `<rect x="${f(hx + 106)}" y="340" width="56" height="110" rx="4" fill="#8d5a3b"/><circle cx="${f(hx + 150)}" cy="398" r="5" fill="#f2cc8f"/>`;
  for (const dx of [28, 182]) body += `<rect x="${f(hx + dx)}" y="300" width="56" height="56" fill="${i % 6 === 3 ? '#ffd166' : '#a5d8ff'}" stroke="#fff" stroke-width="6"/>`;
  const people = [2, 3, 3, 3, 4, 4][i % 6];
  const shirts = ['#e07a5f', '#3d5a80', '#81b29a', '#f2cc8f', '#9d4edd'];
  for (let k = 0; k < people; k++) {
    const px = 150 + k * 78 + r(-8, 8);
    const tall = k < 2 ? 1 : 0.68 + (i % 6 === 5 ? 0.12 : 0);
    const top = 540 - 150 * tall;
    body += `<rect x="${f(px - 24 * tall)}" y="${f(top + 40 * tall)}" width="${f(48 * tall)}" height="${f(110 * tall)}" rx="${f(22 * tall)}" fill="${shirts[k % shirts.length]}"/><circle cx="${f(px)}" cy="${f(top + 20 * tall)}" r="${f(24 * tall)}" fill="#ffd9b3"/>`;
  }
  if (i % 6 === 4) for (let k = 0; k < 60; k++) body += `<circle cx="${f(r(0, W))}" cy="${f(r(0, H))}" r="${f(r(2, 5))}" fill="#fff" opacity="0.9"/>`;
  return svg(grad('sky', s.sky[0], s.sky[1]), body);
}

// ── 우주 ────────────────────────────────────────────────
function space(r, i) {
  const bgs = [['#0b0c2a', '#241a4a'], ['#050518', '#131a3a'], ['#120b2e', '#2c1a4d'], ['#0a0f2c', '#3a1d5c'], ['#04101f', '#0f2f4a'], ['#000010', '#16163a']];
  const b = bgs[i % 6];
  let defs = grad('sky', b[0], b[1]);
  let body = `<rect width="${W}" height="${H}" fill="url(#sky)"/>`;
  const neb = i % 6 === 3 ? 6 : 2;
  for (let k = 0; k < neb; k++) {
    const c = r.pick(['#ff6b9d', '#7b61ff', '#3ec1d3', '#ffb347']);
    defs += `<radialGradient id="n${k}"><stop offset="0" stop-color="${c}" stop-opacity="0.55"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>`;
    body += `<circle cx="${f(r(100, 700))}" cy="${f(r(100, 500))}" r="${f(r(140, 260))}" fill="url(#n${k})"/>`;
  }
  const stars = i % 6 === 1 ? 320 : 150;
  for (let k = 0; k < stars; k++) body += `<circle cx="${f(r(0, W))}" cy="${f(r(0, H))}" r="${f(r(0.5, 2.2))}" fill="#fff" opacity="${f(r(0.3, 1))}"/>`;
  const planet = (px, py, pr, c1, c2, ring, id) => {
    defs += `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>`;
    let out = '';
    if (ring) out += `<ellipse cx="${f(px)}" cy="${f(py)}" rx="${f(pr * 1.9)}" ry="${f(pr * 0.5)}" fill="none" stroke="#f2e2c4" stroke-width="${f(pr * 0.16)}" opacity="0.5" transform="rotate(-18 ${f(px)} ${f(py)})"/>`;
    out += `<circle cx="${f(px)}" cy="${f(py)}" r="${f(pr)}" fill="url(#${id})"/>`;
    if (ring) out += `<path d="M${f(px - pr * 1.9)},${f(py)} A${f(pr * 1.9)},${f(pr * 0.5)} 0 0 0 ${f(px + pr * 1.9)},${f(py)}" fill="none" stroke="#f2e2c4" stroke-width="${f(pr * 0.16)}" transform="rotate(-18 ${f(px)} ${f(py)})"/>`;
    return out;
  };
  const kind = i % 6;
  if (kind === 0) body += planet(400, 300, 120, '#ffcf8b', '#c6603a', true, 'p0');
  else if (kind === 2) body += planet(280, 260, 80, '#f5f3ce', '#9a9a8a', false, 'p0') + planet(540, 360, 46, '#d9e4ff', '#7a86a8', false, 'p1');
  else if (kind === 4) body += planet(400, 310, 140, '#59c3ff', '#1d4e89', false, 'p0') + `<ellipse cx="360" cy="270" rx="60" ry="34" fill="#6fcf97" opacity="0.8"/><ellipse cx="450" cy="360" rx="44" ry="26" fill="#6fcf97" opacity="0.8"/>`;
  else if (kind === 5) {
    body += planet(120, 300, 70, '#fff3b0', '#f9a03f', false, 'p0');
    const cols = [['#c9b29b', '#7d6b5d'], ['#59c3ff', '#1d4e89'], ['#ff8c61', '#b23a48'], ['#ffcf8b', '#c6603a']];
    cols.forEach((c, k) => {
      body += `<ellipse cx="120" cy="300" rx="${170 + k * 130}" ry="${50 + k * 40}" fill="none" stroke="#fff" stroke-width="1.5" opacity="0.25"/>`;
      body += planet(290 + k * 130, 300 + (k % 2 ? 30 : -24), 14 + k * 7, c[0], c[1], k === 3, `q${k}`);
    });
  } else body += planet(r(540, 660), r(120, 200), 44, '#c9b6ff', '#5a3fa0', kind === 3, 'p0');
  return svg(defs, body);
}

// ── 패턴 ────────────────────────────────────────────────
function pattern(r, i) {
  const palettes = [
    ['#264653', '#2a9d8f', '#e9c46a', '#f4a261', '#e76f51'],
    ['#003049', '#d62828', '#f77f00', '#fcbf49', '#eae2b7'],
    ['#5f0f40', '#9a031e', '#fb8b24', '#e36414', '#0f4c5c'],
    ['#ffbe0b', '#fb5607', '#ff006e', '#f4a261', '#fff1d0'],
    ['#03045e', '#0077b6', '#00b4d8', '#90e0ef', '#caf0f8'],
    ['#22223b', '#4a4e69', '#9a8c98', '#f2e9e4', '#e63946'],
  ];
  const p = palettes[i % 6];
  const shapes = [['circle', 'square'], ['circle', 'tri', 'square'], ['half', 'quarter'], ['square', 'circle', 'quarter'], ['square', 'tri', 'half'], ['circle', 'square', 'tri', 'half', 'quarter']][i % 6];
  const T = 200;
  let body = '';
  for (let gy = 0; gy < 3; gy++) {
    for (let gx = 0; gx < 4; gx++) {
      const x = gx * T;
      const y = gy * T;
      const bg = r.pick(p);
      let fg = r.pick(p);
      while (fg === bg) fg = r.pick(p);
      const rot = r.int(0, 3) * 90;
      body += `<g transform="translate(${x} ${y}) rotate(${rot} 100 100)"><rect width="${T}" height="${T}" fill="${bg}"/>`;
      const s = r.pick(shapes);
      if (s === 'circle') body += `<circle cx="100" cy="100" r="${f(r(50, 84))}" fill="${fg}"/>`;
      else if (s === 'square') body += `<rect x="40" y="40" width="120" height="120" fill="${fg}"/><rect x="76" y="76" width="48" height="48" fill="${bg}"/>`;
      else if (s === 'tri') body += `<path d="M0,200 L200,200 L200,0Z" fill="${fg}"/>`;
      else if (s === 'half') body += `<path d="M0,100 A100,100 0 0 1 200,100Z" fill="${fg}"/><path d="M0,200 A100,100 0 0 1 200,200Z" fill="${fg}" opacity="0.7"/>`;
      else body += `<path d="M0,0 H200 A200,200 0 0 1 0,200Z" fill="${fg}"/><path d="M0,0 H100 A100,100 0 0 1 0,100Z" fill="${bg}"/>`;
      body += '</g>';
    }
  }
  return svg('', body);
}

const generators = { landscape, cityNight, abstract, flower, seaside, animal, object, house, space, pattern };

let count = 0;
for (const g of galleries) {
  const gen = generators[g.art.kind];
  if (!gen) throw new Error(`알 수 없는 art.kind: ${g.art.kind} (${g.id})`);
  const dir = join(outRoot, g.id);
  mkdirSync(dir, { recursive: true });
  g.artworks.forEach((_, i) => {
    const rng = makeRng(hash(`${g.id}:${i}`));
    writeFileSync(join(dir, `${i + 1}.svg`), gen(rng, i, g.art));
    count++;
  });
}
console.log(`seed art: ${galleries.length}개 전시관, ${count}개 작품 SVG 생성 → public/seed`);
