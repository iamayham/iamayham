// Draws every profile card twice (light and dark) into profile/cards/ and writes README.md.
// Cards are plain SVG with CSS keyframes only, because GitHub shows them as images.
import { readFile, writeFile, mkdir, rm, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import path from 'node:path';
import sharp from 'sharp';
import subsetFont from 'subset-font';
import * as simpleIcons from 'simple-icons';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const require = createRequire(import.meta.url);
const config = JSON.parse(await readFile(path.join(here, 'config.json'), 'utf8'));
const cardsDir = path.join(here, 'cards');

// ---------------------------------------------------------------- colours

const THEMES = {
  // GitHub's own contribution greens, on GitHub's neutral greys
  light: {
    name: 'light',
    card: '#FFFFFF', border: '#D0D7DE', text: '#1F2328', muted: '#57606A',
    levels: ['#EBEDF0', '#9BE9A8', '#40C463', '#30A14E', '#216E39'],
    accent: '#1A7F37', strong: '#1A7F37', other: '#D0D7DE', sweep: '#FFFFFF', glow: '#1F2328',
  },
  dark: {
    name: 'dark',
    card: '#0D1117', border: '#30363D', text: '#E6EDF3', muted: '#B1BAC4',
    levels: ['#161B22', '#0E4429', '#006D32', '#26A641', '#39D353'],
    accent: '#39D353', strong: '#39D353', other: '#30363D', sweep: '#D2FFD9', glow: '#AFF5B4',
  },
};

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const toHex = (rgb) => '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
function ramp(stops, n) {
  // n colours spread evenly along the given stops
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = (i / (n - 1)) * (stops.length - 1);
    const a = Math.floor(t), b = Math.min(stops.length - 1, a + 1), f = t - a;
    const A = hex(stops[a]), B = hex(stops[b]);
    out.push(toHex(A.map((v, k) => v + (B[k] - v) * f)));
  }
  return out;
}
// the face is drawn in neutral greys (7 shades, weak -> strong); everything else is green
THEMES.light.face = ramp(['#D0D7DE', '#8C959F', '#57606A', '#24292F'], 7);
THEMES.dark.face = THEMES.light.face; // same shades in dark mode, so the face never looks like a negative

// ---------------------------------------------------------------- helpers

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fmt = (n) => Number(n).toLocaleString('en-US');
const r2 = (n) => Math.round(n * 100) / 100;
const CHAR_W = 0.6; // JetBrains Mono advance width, in em

function seeded(seedText) {
  let a = parseInt(createHash('sha1').update(seedText).digest('hex').slice(0, 8), 16);
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function wrap(text, maxChars, maxLines) {
  const words = String(text).split(/\s+/);
  const lines = [''];
  for (const w of words) {
    const cur = lines[lines.length - 1];
    if (!cur) lines[lines.length - 1] = w;
    else if ((cur + ' ' + w).length <= maxChars) lines[lines.length - 1] = cur + ' ' + w;
    else lines.push(w);
  }
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = kept[maxLines - 1].slice(0, maxChars - 1).replace(/\s+\S*$/, '') + '…';
    return kept;
  }
  return lines;
}

const dayMs = 86400000;
const parseDay = (s) => new Date(s + 'T00:00:00Z');
const isoDay = (d) => d.toISOString().slice(0, 10);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const niceDay = (s) => { const d = parseDay(s); return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`; };
function niceRange(a, b) {
  if (!a) return 'No streak yet';
  if (a === b) return niceDay(a);
  const A = parseDay(a), B = parseDay(b);
  const left = `${MONTHS[A.getUTCMonth()]} ${A.getUTCDate()}`;
  return A.getUTCFullYear() === B.getUTCFullYear() ? `${left} – ${niceDay(b)}` : `${niceDay(a)} – ${niceDay(b)}`;
}

// ---------------------------------------------------------------- font

const fontFiles = {
  400: require.resolve('@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2'),
  700: require.resolve('@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff2'),
};
const fontBuffers = {};
for (const [w, f] of Object.entries(fontFiles)) fontBuffers[w] = await readFile(f);

async function fontCss(chars) {
  const text = [...new Set([...chars, ' '])].join('');
  let css = '';
  for (const w of [400, 700]) {
    const sub = await subsetFont(fontBuffers[w], text, { targetFormat: 'woff2' });
    css += `@font-face{font-family:'JBM';font-weight:${w};src:url(data:font/woff2;base64,${sub.toString('base64')}) format('woff2');}`;
  }
  return css;
}

// ---------------------------------------------------------------- icons

const iconIndex = new Map();
for (const [key, icon] of Object.entries(simpleIcons)) {
  if (key.startsWith('si') && icon && icon.path) iconIndex.set(icon.title.toLowerCase().replace(/[^a-z0-9]/g, ''), icon);
}
const LINE_ICONS = {
  java: '<path d="M6 10h10v4.5a4.5 4.5 0 0 1-4.5 4.5h-1A4.5 4.5 0 0 1 6 14.5z"/><path d="M16 11.5h1.2a2.3 2.3 0 0 1 0 4.6H16"/><path d="M9.5 3.5c-1.2 1.3 1.2 2.2 0 3.7"/><path d="M12.7 3.5c-1.2 1.3 1.2 2.2 0 3.7"/><path d="M5 21h13"/>',
  linkedin: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 10.5V17"/><path d="M8 7.2v.1"/><path d="M12 17v-6.5"/><path d="M12 13.2a2.6 2.6 0 0 1 5 0V17"/>',
  email: '<rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="M3.5 7l8.5 6 8.5-6"/>',
  generic: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 9h6v6H9z"/>',
};
const ICON_ALIASES = { email: 'email', mail: 'email', linkedin: 'linkedin', java: 'java' };

function icon(name, x, y, size, color) {
  const key = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  const s = size / 24;
  const si = ICON_ALIASES[key] ? null : iconIndex.get(key);
  if (si) return `<path transform="translate(${x} ${y}) scale(${r2(s)})" fill="${color}" d="${si.path}"/>`;
  const line = LINE_ICONS[ICON_ALIASES[key]] || LINE_ICONS.generic;
  return `<g transform="translate(${x} ${y}) scale(${r2(s)})" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${line}</g>`;
}

// ---------------------------------------------------------------- data

let data = null;
try { data = JSON.parse(await readFile(path.join(here, 'data', 'github.json'), 'utf8')); } catch { data = null; }
const SAMPLE = !data;

function sampleData() {
  const rnd = seeded('sample:' + config.username);
  const today = new Date(isoDay(new Date()) + 'T00:00:00Z');
  const start = new Date(today.getTime() - (52 * 7 + today.getUTCDay()) * dayMs);
  const calendar = [];
  let mood = 0.5;
  for (let d = start; d <= today; d = new Date(d.getTime() + dayMs)) {
    mood = Math.min(0.92, Math.max(0.15, mood + (rnd() - 0.5) * 0.25));
    const weekend = d.getUTCDay() === 0 || d.getUTCDay() === 6;
    const active = rnd() < mood * (weekend ? 0.6 : 1);
    calendar.push({ date: isoDay(d), count: active ? 1 + Math.floor(rnd() * rnd() * 14) : 0 });
  }
  return {
    sample: true,
    login: config.username,
    stats: { commits: 640, prs: 38, issues: 17, stars: 24, repos: 15, followers: 12 },
    totalContributions: calendar.reduce((a, d) => a + d.count, 0),
    calendar,
    languages: [
      { name: 'TypeScript', size: 420000 }, { name: 'PHP', size: 260000 }, { name: 'JavaScript', size: 190000 },
      { name: 'CSS', size: 80000 }, { name: 'Java', size: 30000 }, { name: 'HTML', size: 20000 },
    ],
  };
}
if (SAMPLE) {
  data = sampleData();
  console.log('render: no profile/data/github.json, so the cards use sample data and say so.');
}

function streaks(calendar) {
  let best = { len: 0, start: null, end: null }, run = { len: 0, start: null };
  for (const d of calendar) {
    if (d.count > 0) {
      if (!run.len) run.start = d.date;
      run.len++;
      if (run.len > best.len) best = { len: run.len, start: run.start, end: d.date };
    } else run = { len: 0, start: null };
  }
  // current streak: ends today, or yesterday if today has nothing yet
  let i = calendar.length - 1;
  if (i >= 0 && calendar[i].count === 0) i--;
  let cur = { len: 0, start: null, end: null };
  if (i >= 0 && calendar[i].count > 0) {
    cur.end = calendar[i].date;
    while (i >= 0 && calendar[i].count > 0) { cur.len++; cur.start = calendar[i].date; i--; }
  }
  return { best, cur };
}

function levelsFor(calendar) {
  const nz = calendar.map((d) => d.count).filter((c) => c > 0).sort((a, b) => a - b);
  const q = (p) => nz.length ? nz[Math.min(nz.length - 1, Math.floor(p * nz.length))] : 1;
  const [q1, q2, q3] = [q(0.25), q(0.5), q(0.75)];
  return calendar.map((d) => d.count === 0 ? 0 : d.count <= q1 ? 1 : d.count <= q2 ? 2 : d.count <= q3 ? 3 : 4);
}

function languagePercents(langs) {
  const top = langs.slice(0, 4);
  const rest = langs.slice(4).reduce((a, l) => a + l.size, 0);
  const items = top.map((l) => ({ name: l.name, size: l.size }));
  if (rest > 0) items.push({ name: 'Other', size: rest });
  const total = items.reduce((a, l) => a + l.size, 0);
  if (!total) return [];
  // largest remainder, so the squares add up to exactly 100
  const raw = items.map((l) => (l.size / total) * 100);
  const pct = raw.map(Math.floor);
  let left = 100 - pct.reduce((a, b) => a + b, 0);
  raw.map((v, i) => [v - Math.floor(v), i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { pct[i]++; left--; } });
  return items.map((l, i) => ({ ...l, pct: pct[i] })).filter((l) => l.pct > 0);
}

// ---------------------------------------------------------------- card builder

class Card {
  constructor(id, w, h, theme, { period = 12, sample = false, label }) {
    Object.assign(this, { id, w, h, theme, period, sample, label });
    this.chars = new Set();
    this.css = [];
    this.delays = new Map();
    this.body = [];
  }
  text(x, y, str, { size = 16, weight = 400, fill = this.theme.text, anchor = 'start', cls = '', extra = '' } = {}) {
    for (const ch of String(str)) this.chars.add(ch);
    return `<text x="${r2(x)}" y="${r2(y)}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}"${cls ? ` class="${cls}"` : ''}${extra}>${esc(str)}</text>`;
  }
  // a CSS class for an animation delay, rounded to 20 ms so the class list stays short
  d(seconds) {
    const k = Math.max(0, Math.round(seconds * 50));
    const name = 'd' + k;
    this.delays.set(name, k / 50);
    return name;
  }
  add(...parts) { this.body.push(...parts); }
  async svg() {
    const t = this.theme;
    if (this.sample) {
      const label = 'Sample data';
      const lw = label.length * 24 * CHAR_W + 42;
      this.add(`<g class="fade ${this.d(0)}"><rect x="${r2(this.w - lw - 24)}" y="22" width="${r2(lw)}" height="36" rx="8" fill="${t.levels[0]}" stroke="${t.border}"/>`,
        `<rect x="${r2(this.w - lw - 10)}" y="33" width="14" height="14" rx="3" fill="${t.accent}"/>`,
        this.text(this.w - 36, 48, label, { size: 24, fill: t.text, anchor: 'end' }), '</g>');
    }
    const P = this.period;
    const delayCss = [...this.delays].map(([n, s]) => `.${n}{animation-delay:${s}s}`).join('');
    const font = await fontCss(this.chars);
    const style = [
      font,
      `text{font-family:'JBM',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}`,
      `.p,.flip,.drop,.fade,.lit{transform-box:fill-box;transform-origin:center}`,
      `.p{animation:pop ${P}s cubic-bezier(.3,1.4,.5,1) infinite backwards}`,
      `.fade{animation:fade ${P}s ease-out infinite backwards}`,
      `.flip{animation:flip ${P}s ease-out infinite backwards}`,
      `.drop{animation:drop ${P}s cubic-bezier(.3,1.3,.6,1) infinite backwards}`,
      `@keyframes pop{0%{opacity:0;transform:scale(.2)}3%{opacity:1;transform:scale(1)}88%{opacity:1;transform:scale(1)}93%{opacity:0;transform:scale(.2)}100%{opacity:0;transform:scale(.2)}}`,
      `@keyframes fade{0%{opacity:0}5%{opacity:1}88%{opacity:1}93%{opacity:0}100%{opacity:0}}`,
      `@keyframes flip{0%{opacity:0;transform:scaleX(0)}4%{opacity:1;transform:scaleX(1)}88%{opacity:1;transform:scaleX(1)}93%{opacity:0;transform:scaleX(0)}100%{opacity:0;transform:scaleX(0)}}`,
      `@keyframes drop{0%{opacity:0;transform:translateY(-70px)}4%{opacity:1;transform:translateY(0)}88%{opacity:1;transform:translateY(0)}93%{opacity:0;transform:translateY(-12px)}100%{opacity:0;transform:translateY(-70px)}}`,
      ...this.css,
      delayCss,
      `@media (prefers-reduced-motion:reduce){*{animation:none!important}}`,
    ].join('\n');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${this.h}" viewBox="0 0 ${this.w} ${this.h}" role="img" aria-labelledby="title">
<title id="title">${esc(this.label)}</title>
<style>
${style}
</style>
<rect x="0.5" y="0.5" width="${this.w - 1}" height="${this.h - 1}" rx="14" fill="${t.card}" stroke="${t.border}"/>
${this.body.join('\n')}
</svg>
`;
  }
}

// ---------------------------------------------------------------- avatar

const FACE_GRID = Math.min(96, Math.max(16, Number(config.avatar?.grid) || 64));

async function readAvatar() {
  const N = FACE_GRID;
  const file = path.join(here, config.avatar?.file || 'avatar.jpg');
  try { await access(file); } catch { return null; }
  const img = sharp(file).rotate();
  const meta = await img.metadata();
  const side = Math.min(meta.width, meta.height);
  const c = config.avatar?.crop || {};
  const size = Math.max(16, Math.round(side * (c.size ?? 1)));
  const left = Math.min(meta.width - size, Math.max(0, Math.round((meta.width - size) / 2 + (c.left ?? 0) * side)));
  const top = Math.min(meta.height - size, Math.max(0, Math.round((meta.height - size) / 2 + (c.top ?? 0) * side)));
  const { data: px } = await sharp(file).rotate().extract({ left, top, width: size, height: size })
    .flatten({ background: '#ffffff' }).resize(N, N, { kernel: 'lanczos3' }).removeAlpha().raw()
    .toBuffer({ resolveWithObject: true });
  const cells = [];
  for (let i = 0; i < N * N; i++) cells.push([px[i * 3], px[i * 3 + 1], px[i * 3 + 2]]);
  // background colour: the median of the border pixels
  const border = cells.filter((_, i) => i < N || i >= N * N - N || i % N === 0 || i % N === N - 1);
  const med = [0, 1, 2].map((k) => border.map((p) => p[k]).sort((a, b) => a - b)[border.length >> 1]);
  const lum = (p) => (0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]) / 255;
  const bgLum = lum(med);
  const lightSource = bgLum > 0.5;
  const dist = (p) => Math.hypot(p[0] - med[0], p[1] - med[1], p[2] - med[2]);
  const isBg = cells.map((p) => dist(p) < 38);
  // rank the non-background squares into 7 steps
  const value = cells.map((p) => lightSource ? 1 - lum(p) : Math.abs(lum(p) - bgLum)); // high = far from the background
  const vals = value.filter((_, i) => !isBg[i]).sort((a, b) => a - b);
  const step = (v) => {
    if (!vals.length) return 0;
    let lo = 0, hi = vals.length; while (lo < hi) { const m = (lo + hi) >> 1; if (vals[m] < v) lo = m + 1; else hi = m; }
    return Math.min(6, Math.floor((lo / vals.length) * 7));
  };
  return { n: N, lightSource, cells: cells.map((_, i) => isBg[i] ? -1 : step(value[i])) };
}

// ---------------------------------------------------------------- pixel font (5x7)

const FONT = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '10001', '11001', '10101', '10011', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '10101', '01010'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
};

// ---------------------------------------------------------------- cards

// Every card is 800 wide and shown full width, so on a phone the text stays readable.
// Smallest text is 22 units (about 10 px on a phone), body text 26 and up.
const W = 800, PAD = 32;
const T = { title: 34, big: 38, body: 26, small: 27, tiny: 25 };

function titleRow(c, label, right) {
  const t = c.theme;
  c.add(`<rect x="${PAD}" y="30" width="18" height="18" rx="4" fill="${t.accent}"/>`, c.text(PAD + 32, 48, label, { size: T.title, weight: 700 }));
  if (right) c.add(c.text(W - PAD, 47, right, { size: T.small, fill: t.muted, anchor: 'end' }));
}

function shortRange(a, b) {
  if (!a) return 'none right now';
  const A = parseDay(a), B = parseDay(b);
  const left = `${MONTHS[A.getUTCMonth()]} ${A.getUTCDate()}`;
  if (a === b) return left;
  if (A.getUTCFullYear() === B.getUTCFullYear() && A.getUTCMonth() === B.getUTCMonth()) return `${left} – ${B.getUTCDate()}`;
  return `${left} – ${MONTHS[B.getUTCMonth()]} ${B.getUTCDate()}`;
}

async function header(theme, avatar) {
  const roleLines = config.role.includes(' | ')
    ? config.role.split(' | ').map((part, i, all) => (i < all.length - 1 ? `${part} |` : part))
    : wrap(config.role, 40, 2);
  const faceS = 300, fx = PAD, fy = PAD;
  const roleY = fy + faceS + 54;
  const h = roleY + (roleLines.length - 1) * 42 + 34;
  const c = new Card('header', W, h, theme, { period: 13, label: `${config.fullName || config.headerName}: ${config.role}${config.location ? `, ${config.location}` : ''}` });
  const t = theme;
  // face
  const N = avatar ? avatar.n : FACE_GRID;
  const pitch = faceS / N, cell = r2(pitch * 0.84), rx = r2(pitch * 0.2);
  const faceCells = avatar ? avatar.cells : new Array(N * N).fill(-1);
  for (let i = 0; i < N * N; i++) {
    const x = i % N, y = Math.floor(i / N);
    const s = faceCells[i];
    const fill = s < 0 ? t.levels[0] : t.face[s];
    c.add(`<rect x="${r2(fx + x * pitch)}" y="${r2(fy + y * pitch)}" width="${cell}" height="${cell}" rx="${rx}" fill="${fill}" class="p ${c.d((x + y) * (1.9 / (2 * N)))}"/>`);
  }
  if (!avatar) c.add(c.text(fx + faceS / 2, fy + faceS / 2, 'add profile/avatar.jpg', { size: T.small, fill: t.muted, anchor: 'middle', cls: 'fade' }));

  // name on a contribution grid
  const name = String(config.headerName || config.username).toUpperCase().slice(0, 8);
  const nameW = name.length * 6 - 1;
  const gx = fx + faceS + 28, gw0 = W - PAD - gx;
  const cols = Math.max(31, nameW + 2), rows = 11;
  const gp = r2(gw0 / cols), gc = r2(gp * 0.8), gy = fy + 6;
  const nx = Math.max(0, Math.floor((cols - nameW) / 2)), ny = 2;
  const on = new Set();
  [...name].forEach((ch, k) => {
    const g = FONT[ch] || FONT[' '];
    g.forEach((row, ry) => [...row].forEach((v, rx2) => { if (v === '1') on.add(`${nx + k * 6 + rx2},${ny + ry}`); }));
  });
  const rnd = seeded('grid:' + name);
  const lv = t.levels;
  const nameFill = t.name === 'dark' ? t.levels[4] : t.levels[3];
  for (let L = 0; L < 5; L++) {
    c.css.push(`@keyframes g${L}{0%,6%{fill:${lv[L]}}14%,90%{fill:${lv[0]}}96%,100%{fill:${lv[L]}}}`);
    c.css.push(`@keyframes n${L}{0%,7%{fill:${lv[L]}}11%,90%{fill:${nameFill}}96%,100%{fill:${lv[L]}}}`);
    c.css.push(`.g${L}{animation:g${L} ${c.period}s ease-in-out infinite backwards}.n${L}{animation:n${L} ${c.period}s ease-in-out infinite backwards}`);
  }
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const r = rnd();
    const L = r < 0.38 ? 0 : r < 0.62 ? 1 : r < 0.8 ? 2 : r < 0.93 ? 3 : 4;
    const isName = on.has(`${x},${y}`);
    const delay = isName ? (x - nx) * 0.055 : x * 0.02;
    c.add(`<rect x="${r2(gx + x * gp)}" y="${r2(gy + y * gp)}" width="${gc}" height="${gc}" rx="2" fill="${isName ? nameFill : lv[0]}" class="${isName ? 'n' : 'g'}${L} ${c.d(delay)}"/>`);
  }
  const gw = r2(cols * gp), gh = r2(rows * gp);
  c.add(`<defs><linearGradient id="sw" x1="0" x2="1"><stop offset="0" stop-color="${t.sweep}" stop-opacity="0"/><stop offset=".5" stop-color="${t.sweep}" stop-opacity="${t.name === 'dark' ? 0.32 : 0.55}"/><stop offset="1" stop-color="${t.sweep}" stop-opacity="0"/></linearGradient>`,
    `<clipPath id="gclip"><rect x="${gx}" y="${gy}" width="${gw}" height="${gh}" rx="4"/></clipPath></defs>`,
    `<g clip-path="url(#gclip)"><rect class="sweep" x="${gx - 140}" y="${gy}" width="120" height="${gh}" fill="url(#sw)" opacity="0"/></g>`);
  c.css.push(`.sweep{animation:sweep ${c.period}s ease-in-out infinite}`,
    `@keyframes sweep{0%,40%{opacity:0;transform:translateX(0)}43%{opacity:1}60%{opacity:1;transform:translateX(${r2(gw + 160)}px)}61%,100%{opacity:0;transform:translateX(${r2(gw + 160)}px)}}`);
  // location and handle beside the face
  const infoY = gy + gh + 56;
  [config.location, `@${config.username}`].filter(Boolean).forEach((line, i) => {
    const y = infoY + i * 44;
    c.add(`<g class="fade ${c.d(1.8 + i * 0.15)}"><rect x="${gx}" y="${y - 17}" width="16" height="16" rx="3.5" fill="${i === 0 ? t.accent : t.levels[2]}"/>`,
      c.text(gx + 28, y, line, { size: T.body, fill: t.text }), '</g>');
  });
  // role under the face, full width
  roleLines.forEach((line, i) => c.add(c.text(PAD, roleY + i * 42, line, { size: 30, weight: 700, cls: `fade ${c.d(1.5 + i * 0.15)}` })));
  return c;
}

async function about(theme) {
  const items = config.about || [];
  const msgChars = Math.floor((W - PAD - (PAD + 60) - 8) / (T.body * CHAR_W));
  const rows = items.map((it) => wrap(it.message, msgChars, 2));
  const top = 112;
  const heights = rows.map((r) => 40 + r.length * 36 + 22);
  const h = top + heights.reduce((a, b) => a + b, 0) - 10;
  const c = new Card('about', W, h, theme, { period: 12, label: `About ${config.fullName}: ` + items.map((i) => i.message).join('; ') });
  const t = theme;
  [t.levels[4], t.levels[3], t.levels[2]].forEach((col, i) => c.add(`<rect x="${PAD + i * 26}" y="30" width="16" height="16" rx="4" fill="${col}"/>`));
  c.add(c.text(PAD + 92, 45, 'git log', { size: T.small, fill: t.muted }));
  c.add(`<line x1="${PAD}" y1="70" x2="${W - PAD}" y2="70" stroke="${t.border}"/>`);
  const gxL = PAD + 14;
  const ys = [];
  let y = top;
  rows.forEach((r, i) => { ys.push(y); y += heights[i]; });
  const y0 = ys[0] - 8, y1 = ys[ys.length - 1] - 8;
  const len = Math.max(1, y1 - y0);
  if (items.length > 1) c.add(`<line x1="${gxL}" y1="${y0}" x2="${gxL}" y2="${y1}" stroke="${t.levels[2]}" stroke-width="4" stroke-linecap="round" class="branch"/>`);
  const step = 0.55;
  c.css.push(`.branch{stroke-dasharray:${len};animation:branch ${c.period}s linear infinite}`,
    `@keyframes branch{0%{stroke-dashoffset:${len}}${r2(((0.3 + (items.length - 1) * step) / c.period) * 100)}%,89%{stroke-dashoffset:0}94%,100%{stroke-dashoffset:${len}}}`);
  items.forEach((it, i) => {
    const yy = ys[i];
    const hash = createHash('sha1').update(it.message).digest('hex').slice(0, 7);
    const d = 0.3 + i * step;
    c.add(`<rect x="${gxL - 11}" y="${yy - 19}" width="22" height="22" rx="5" fill="${i === 0 ? t.accent : t.levels[3]}" class="p ${c.d(d)}"/>`);
    const x = PAD + 60;
    const parts = [c.text(x, yy, hash, { size: 24, weight: 700, fill: t.accent }),
      c.text(x + 8 * 24 * CHAR_W, yy, `· ${it.date}`, { size: T.small, fill: t.muted })];
    rows[i].forEach((line, k) => parts.push(c.text(x, yy + 42 + k * 36, line, { size: T.body })));
    c.add(`<g class="fade ${c.d(d + 0.08)}">${parts.join('')}</g>`);
  });
  return c;
}

async function stack(theme) {
  const tools = (config.stack || []).slice(0, 16);
  const per = 4, gap = 14, tile = (W - 2 * PAD - gap * (per - 1)) / per, tileH = 118;
  const rows = Math.ceil(tools.length / per);
  const c = new Card('stack', W, 86 + rows * (tileH + gap) + 18, theme, { period: 12, label: `Tech stack: ${tools.join(', ')}` });
  const t = theme;
  titleRow(c, 'Stack', `${tools.length} tools`);
  tools.forEach((name, i) => {
    const x = PAD + (i % per) * (tile + gap), y = 86 + Math.floor(i / per) * (tileH + gap);
    const fsz = Math.min(22, Math.floor((tile - 14) / (name.length * CHAR_W)));
    const label = fsz >= 17 ? name : name.slice(0, Math.floor((tile - 14) / (17 * CHAR_W)) - 1) + '…';
    c.add(`<g class="flip ${c.d(0.15 + i * 0.1)}"><rect x="${r2(x)}" y="${y}" width="${r2(tile)}" height="${tileH}" rx="10" fill="${t.levels[0]}" stroke="${t.border}"/>`,
      icon(name, r2(x + tile / 2 - 22), y + 16, 44, t.levels[4]),
      c.text(x + tile / 2, y + tileH - 20, label, { size: Math.max(17, fsz), weight: 700, anchor: 'middle' }), '</g>');
  });
  return c;
}

async function stats(theme) {
  const s = data.stats;
  const items = [['Commits', s.commits], ['PRs', s.prs], ['Issues', s.issues], ['Stars', s.stars], ['Repos', s.repos]];
  const c = new Card('stats', W, 480, theme, { period: 12, sample: SAMPLE, label: 'GitHub stats: ' + items.map(([k, v]) => `${k} ${v}`).join(', ') + (SAMPLE ? ' (sample data)' : '') });
  const t = theme;
  titleRow(c, 'Stats');
  c.add(c.text(PAD, 92, 'commits: last 12 months', { size: T.small, fill: t.muted }));
  const max = Math.max(1, ...items.map(([, v]) => v));
  const maxBlocks = 7, bs = 26, bg = 5, base = 400;
  const spacing = (W - 2 * PAD) / items.length;
  items.forEach(([label, v], i) => {
    const blocks = v <= 0 ? 0 : Math.max(1, Math.round(1 + (maxBlocks - 1) * Math.log10(v + 1) / Math.log10(max + 1)));
    const cx = PAD + spacing * i + spacing / 2;
    for (let b = 0; b < blocks; b++) {
      const shade = t.levels[Math.min(4, 1 + Math.floor((b / maxBlocks) * 4))];
      for (let k = 0; k < 2; k++) {
        c.add(`<rect x="${r2(cx - bs - bg / 2 + k * (bs + bg))}" y="${base - (b + 1) * (bs + bg)}" width="${bs}" height="${bs}" rx="5" fill="${shade}" class="drop ${c.d(0.2 + i * 0.18 + b * 0.13 + k * 0.04)}"/>`);
      }
    }
    const topY = base - blocks * (bs + bg) - 16;
    c.add(c.text(cx, topY, fmt(v), { size: T.big, weight: 700, anchor: 'middle', cls: `fade ${c.d(0.3 + i * 0.18 + blocks * 0.13)}` }));
    c.add(`<line x1="${r2(cx - 50)}" y1="${base + 8}" x2="${r2(cx + 50)}" y2="${base + 8}" stroke="${t.border}" stroke-width="2"/>`);
    c.add(c.text(cx, base + 46, label, { size: T.body, fill: t.muted, anchor: 'middle' }));
  });
  return c;
}

async function languages(theme) {
  const langs = languagePercents(data.languages || []);
  const c = new Card('languages', W, 470, theme, { period: 12, sample: SAMPLE, label: 'Top languages: ' + langs.map((l) => `${l.name} ${l.pct}%`).join(', ') + (SAMPLE ? ' (sample data)' : '') });
  const t = theme;
  const palette = [t.levels[4], t.levels[3], t.levels[2], t.levels[1], t.other];
  titleRow(c, 'Languages');
  c.add(c.text(PAD, 92, '1 square = 1% of my code', { size: T.small, fill: t.muted }));
  const colors = [];
  langs.forEach((l, i) => { for (let k = 0; k < l.pct; k++) colors.push(l.name === 'Other' ? t.other : palette[i]); });
  while (colors.length < 100) colors.push(t.levels[0]);
  const gx = PAD, gy = 124, p = 32, s = 27;
  for (let i = 0; i < 100; i++) {
    const x = i % 10, y = Math.floor(i / 10);
    c.add(`<rect x="${gx + x * p}" y="${gy + y * p}" width="${s}" height="${s}" rx="5" fill="${colors[i]}" class="p ${c.d(0.2 + i * 0.022)}"/>`);
  }
  const lx = gx + 10 * p + 34;
  langs.forEach((l, i) => {
    const y = gy + 30 + i * 62;
    const maxC = Math.floor((W - PAD - lx - 40 - 4 * 30 * CHAR_W) / (28 * CHAR_W));
    c.add(`<g class="fade ${c.d(0.4 + i * 0.25)}"><rect x="${lx}" y="${y - 22}" width="24" height="24" rx="5" fill="${l.name === 'Other' ? t.other : palette[i]}"/>`,
      c.text(lx + 38, y, l.name.length > maxC ? l.name.slice(0, maxC - 1) + '…' : l.name, { size: 28 }),
      c.text(W - PAD, y, `${l.pct}%`, { size: 28, weight: 700, anchor: 'end' }), '</g>');
  });
  if (!langs.length) c.add(c.text(W / 2, 260, 'No language data yet', { size: T.body, fill: t.muted, anchor: 'middle' }));
  return c;
}

async function streak(theme) {
  const cal = data.calendar || [];
  const lv = levelsFor(cal);
  const { best, cur } = streaks(cal);
  const total = data.totalContributions ?? cal.reduce((a, d) => a + d.count, 0);
  const c = new Card('streak', W, 460, theme, { period: 14, sample: SAMPLE,
    label: `Contributions: ${total} in the last year. Current streak ${cur.len} days. Longest streak ${best.len} days.` + (SAMPLE ? ' (sample data)' : '') });
  const t = theme;
  titleRow(c, 'Streak');
  const first = cal.length ? parseDay(cal[0].date) : new Date();
  const offset = first.getUTCDay();
  const weeks = Math.max(1, Math.ceil((cal.length + offset) / 7));
  const gx = PAD + 54, gy = 124;
  const p = r2((W - PAD - gx) / weeks), s = r2(p * 0.8);
  const bestStart = best.start ? cal.findIndex((d) => d.date === best.start) : -1;
  const stepS = best.len ? Math.min(0.12, 4 / best.len) : 0;
  const litAt = 2.2;
  let prevMonth = -1, lastLabelCol = -10;
  const minGap = Math.ceil((3 * T.small * CHAR_W + 8) / p);
  ['Mon', 'Wed', 'Fri'].forEach((d, i) => c.add(c.text(gx - 8, gy + (1 + i * 2) * p + s, d, { size: 22, fill: t.muted, anchor: 'end' })));
  const lit = [];
  cal.forEach((d, i) => {
    const idx = i + offset, col = Math.floor(idx / 7), row = idx % 7;
    const day = parseDay(d.date);
    if (row === 0 || i === 0) {
      const m = day.getUTCMonth();
      if (m !== prevMonth && m % 2 === 0 && col - lastLabelCol >= minGap && col <= weeks - 3) { c.add(c.text(gx + col * p, gy - 12, MONTHS[m], { size: T.tiny, fill: t.muted })); lastLabelCol = col; }
      prevMonth = m;
    }
    const x = r2(gx + col * p), y = r2(gy + row * p);
    c.add(`<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="2" fill="${t.levels[lv[i]]}" class="p ${c.d(col * 0.028 + row * 0.01)}"/>`);
    if (bestStart >= 0 && i >= bestStart && i < bestStart + best.len) lit.push([x, y, i - bestStart]);
  });
  const glow = t.glow;
  lit.forEach(([x, y, k]) => c.add(`<rect x="${r2(x - 1)}" y="${r2(y - 1)}" width="${r2(s + 2)}" height="${r2(s + 2)}" rx="2.5" fill="${t.accent}" stroke="${glow}" stroke-width="1.2" class="lit ${c.d(litAt + k * stepS)}"/>`));
  c.css.push(`.lit{animation:lit ${c.period}s ease-out infinite backwards}`,
    `@keyframes lit{0%{opacity:0;transform:scale(.6)}2%{opacity:1;transform:scale(1.25)}4%{opacity:1;transform:scale(1)}86%{opacity:1;transform:scale(1)}91%,100%{opacity:0;transform:scale(1)}}`);
  // legend
  const legY = gy + 7 * p + 26;
  const tw = (str) => str.length * T.tiny * CHAR_W;
  const lx0 = PAD;
  c.add(c.text(lx0, legY + 16, 'Less', { size: T.tiny, fill: t.muted }));
  const sq0 = lx0 + tw('Less') + 12;
  t.levels.forEach((col, i) => c.add(`<rect x="${r2(sq0 + i * 24)}" y="${legY}" width="19" height="19" rx="3.5" fill="${col}"/>`));
  const moreX = sq0 + 5 * 24 + 8;
  c.add(c.text(moreX, legY + 16, 'More', { size: T.tiny, fill: t.muted }));
  const litX = moreX + tw('More') + 36;
  c.add(`<g class="fade ${c.d(litAt)}"><rect x="${r2(litX)}" y="${legY}" width="19" height="19" rx="3.5" fill="${t.accent}" stroke="${glow}" stroke-width="1.2"/>`,
    c.text(litX + 31, legY + 16, 'longest streak', { size: T.tiny, fill: t.muted }), '</g>');
  // numbers, in three columns under the calendar
  const blocks = [
    ['Contributions', fmt(total), 'last 12 months'],
    ['Current streak', `${cur.len} ${cur.len === 1 ? 'day' : 'days'}`, shortRange(cur.start, cur.end)],
    ['Longest streak', `${best.len} ${best.len === 1 ? 'day' : 'days'}`, shortRange(best.start, best.end)],
  ];
  const top = legY + 50;
  c.add(`<line x1="${PAD}" y1="${top}" x2="${W - PAD}" y2="${top}" stroke="${t.border}"/>`);
  const colW = (W - 2 * PAD) / 3;
  blocks.forEach(([k, v, sub], i) => {
    const x = PAD + i * colW;
    c.add(`<g class="fade ${c.d(0.5 + i * 0.3)}">`, c.text(x, top + 40, k, { size: T.tiny, fill: t.muted }),
      c.text(x, top + 86, v, { size: T.big, weight: 700, fill: i === 2 ? t.accent : t.text }),
      c.text(x, top + 124, sub, { size: T.tiny, fill: t.muted }), '</g>');
  });
  c.h = top + 152;
  return c;
}

async function projectsHeading(theme) {
  const c = new Card('projects', W, 100, theme, { period: 12, label: 'Projects' });
  const t = theme;
  for (let i = 0; i < 4; i++) c.add(`<rect x="${PAD + i * 24}" y="34" width="18" height="18" rx="4" fill="${t.levels[4 - i]}" class="p ${c.d(i * 0.12)}"/>`);
  c.add(c.text(PAD + 112, 52, 'Projects', { size: T.title, weight: 700, cls: `fade ${c.d(0.3)}` }));
  c.add(c.text(W - PAD, 51, 'tap one to open it', { size: T.small, fill: t.muted, anchor: 'end', cls: `fade ${c.d(0.5)}` }));
  return c;
}

async function project(theme, p, i) {
  const descChars = Math.floor((W - 2 * PAD) / (T.body * CHAR_W));
  const desc = wrap(p.description, descChars, 2);
  const by = 120 + desc.length * 38 + 30;
  const c = new Card(`project-${i + 1}`, W, by + 34, theme, { period: 12, label: `${p.name}: ${p.description} (${p.language})` });
  const t = theme;
  for (let k = 0; k < 6; k++) {
    const L = 1 + ((k * 7 + i * 3) % 4);
    c.add(`<rect x="${PAD + k * 22}" y="30" width="16" height="16" rx="3.5" fill="${t.levels[L]}" class="p ${c.d(k * 0.06)}"/>`);
  }
  c.add(c.text(W - PAD, 48, '↗', { size: 30, fill: t.accent, anchor: 'end' }));
  c.add(`<g class="fade ${c.d(0.5)}">`, c.text(PAD, 96, p.name.length > 34 ? p.name.slice(0, 33) + '…' : p.name, { size: T.title, weight: 700 }), '</g>');
  desc.forEach((line, k) => c.add(c.text(PAD, 140 + k * 38, line, { size: T.body, fill: t.muted, cls: `fade ${c.d(0.65 + k * 0.1)}` })));
  c.add(`<g class="fade ${c.d(0.9)}"><rect x="${PAD}" y="${by - 17}" width="18" height="18" rx="4" fill="${t.accent}"/>`, c.text(PAD + 28, by, p.language, { size: T.small, weight: 700 }), '</g>');
  let x = PAD + 28 + p.language.length * T.small * CHAR_W + 24;
  (p.tags || []).filter((tag) => tag.toLowerCase() !== String(p.language).toLowerCase()).slice(0, 3).forEach((tag, k) => {
    const w = tag.length * T.tiny * CHAR_W + 24;
    if (x + w > W - PAD) return;
    c.add(`<g class="fade ${c.d(1 + k * 0.1)}"><rect x="${r2(x)}" y="${by - 26}" width="${r2(w)}" height="34" rx="7" fill="${t.levels[0]}" stroke="${t.border}"/>`,
      c.text(x + w / 2, by - 2, tag, { size: T.tiny, fill: t.text, anchor: 'middle' }), '</g>');
    x += w + 10;
  });
  return c;
}

const LINK_META = {
  instagram: { label: 'Instagram', icon: 'Instagram', href: (v) => v },
  github: { label: 'GitHub', icon: 'GitHub', href: (v) => v },
  linkedin: { label: 'LinkedIn', icon: 'linkedin', href: (v) => v },
  email: { label: 'Email', icon: 'email', href: (v) => (v.startsWith('mailto:') ? v : `mailto:${v}`) },
};
function linkList() {
  return Object.entries(config.links || {}).filter(([k, v]) => LINK_META[k] && v).map(([k, v]) => ({ key: k, ...LINK_META[k], url: LINK_META[k].href(v) }));
}

async function linkButton(theme, l, i) {
  const c = new Card(`link-${l.key}`, 400, 130, theme, { period: 12, label: l.label });
  const t = theme;
  c.add(`<rect x="24" y="29" width="72" height="72" rx="14" fill="${t.levels[0]}" stroke="${t.border}" class="p ${c.d(0.1 + i * 0.15)}"/>`,
    `<g class="p ${c.d(0.2 + i * 0.15)}">${icon(l.icon, 40, 45, 40, t.levels[4])}</g>`,
    c.text(118, 78, l.label, { size: 36, weight: 700, cls: `fade ${c.d(0.35 + i * 0.15)}` }),
    c.text(376, 78, '→', { size: 34, fill: t.accent, anchor: 'end', cls: `fade ${c.d(0.5 + i * 0.15)}` }));
  return c;
}

async function footer(theme) {
  const c = new Card('footer', W, 250, theme, { period: 12, label: 'git push origin main. Everything up-to-date.' });
  const t = theme;
  const cmd = 'git push origin main';
  const fs = 30;
  const cmdW = (cmd.length + 2) * fs * CHAR_W;
  c.add(`<defs><clipPath id="type"><rect class="typing" x="${PAD}" y="30" width="${r2(cmdW + 20)}" height="50"/></clipPath></defs>`);
  c.add(`<g clip-path="url(#type)">`, c.text(PAD, 66, '$', { size: fs, weight: 700, fill: t.accent }), c.text(PAD + 36, 66, cmd, { size: fs, weight: 700 }), '</g>');
  c.css.push(`.typing{transform-box:fill-box;transform-origin:left center;animation:type ${c.period}s steps(${cmd.length + 2}) infinite}`,
    `@keyframes type{0%{transform:scaleX(0)}12%,89%{transform:scaleX(1)}93%,100%{transform:scaleX(0)}}`);
  const bp = 30, bsz = 25, by = 100;
  const n = Math.floor((W - 2 * PAD - 80) / bp);
  for (let k = 0; k < n; k++) c.add(`<rect x="${PAD + k * bp}" y="${by}" width="${bsz}" height="${bsz}" rx="4.5" fill="${t.levels[Math.min(4, 1 + Math.floor((k / n) * 4))]}" class="p ${c.d(1.5 + k * 0.07)}"/>`);
  c.add(c.text(W - PAD, by + 21, '100%', { size: T.small, weight: 700, fill: t.muted, anchor: 'end', cls: `fade ${c.d(3.7)}` }));
  c.add(`<g class="fade ${c.d(3.9)}">`, c.text(PAD, 180, 'Everything up-to-date', { size: 30, weight: 700, fill: t.accent }),
    c.text(PAD, 220, 'built from squares · updates every day', { size: T.small, fill: t.muted }), '</g>');
  return c;
}

// ---------------------------------------------------------------- write

const avatar = await readAvatar();
if (!avatar) console.log('render: no avatar found, so the header shows an empty grid. Put your photo at profile/' + (config.avatar?.file || 'avatar.jpg'));

await rm(cardsDir, { recursive: true, force: true });
await mkdir(cardsDir, { recursive: true });

const links = linkList();
const builders = [
  ['header', (th) => header(th, avatar)],
  ['about', about],
  ['stack', stack],
  ['stats', stats],
  ['languages', languages],
  ['streak', streak],
  ['projects', projectsHeading],
  ...(config.projects || []).slice(0, 4).map((p, i) => [`project-${i + 1}`, (th) => project(th, p, i)]),
  ...links.map((l, i) => [`link-${l.key}`, (th) => linkButton(th, l, i)]),
  ['footer', footer],
];
const labels = {};
for (const [id, build] of builders) {
  for (const th of Object.values(THEMES)) {
    const card = await build(th);
    labels[id] = card.label;
    await writeFile(path.join(cardsDir, `${id}-${th.name}.svg`), await card.svg());
  }
}

// Fixed widths: wide screens show the cards at a sensible size, and GitHub's max-width:100% shrinks them to fit a phone.
const CARD_W = '600', LINK_W = '296';
const pic = (id, width, alt) => `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${id}-dark.svg"><img alt="${esc(alt)}" src="profile/cards/${id}-light.svg" width="${width}"></picture>`;
const projects = (config.projects || []).slice(0, 4);
const readme = `<!-- Made by profile/render.mjs. Edit profile/config.json, not this file. -->
<div align="center">

${pic('header', CARD_W, labels.header)}

${pic('about', CARD_W, labels.about)}

${pic('stack', CARD_W, labels.stack)}

${pic('stats', CARD_W, labels.stats)}

${pic('languages', CARD_W, labels.languages)}

${pic('streak', CARD_W, labels.streak)}

${pic('projects', CARD_W, 'Projects')}

${projects.map((p, i) => `<a href="${esc(p.url)}">${pic(`project-${i + 1}`, CARD_W, labels[`project-${i + 1}`])}</a>`).join('\n\n')}

${links.map((l, i) => `<a href="${esc(l.url)}">${pic(`link-${l.key}`, LINK_W, l.label)}</a>` + (i % 2 ? '\n\n' : ' ')).join('').trim()}

${pic('footer', CARD_W, labels.footer)}

</div>
`;
await writeFile(path.join(root, 'README.md'), readme);
console.log(`render: wrote ${builders.length * 2} cards to profile/cards and README.md${SAMPLE ? ' (sample data)' : ''}.`);
