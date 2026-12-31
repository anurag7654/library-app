// main.js — FOLIO Curved Archive Login controller.
// Pure CSS 3D + vanilla JS (zero Three.js, zero GSAP, zero external libraries).
// Synced to FOLIO's design palette (#f5f3ee paper, #702738 wine, #252321 ink,
// #d8f078 lime). Clicking ANY book works like Enter and opens the centered
// Sign In / Register sheet directly.

import { bindAuthWidget } from './authUI.js';

// Claim ownership before authUI.js executes so bindAuthWidget receives onLoginSuccess.
document.documentElement.classList.add('scene-active');

const YEAR_MIN = 1955;
const YEAR_MAX = 1995;
const PERSPECTIVE = 1400;
const COPIES = 3;

const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const FINE_POINTER = window.matchMedia('(pointer: fine)').matches;

// 10 real curated literary/archive editions (no Member Access / New Reader Card tapes).
const TAPES = [
  {
    id: 'valley',
    title: 'The Silent Valley',
    sub: 'VOL. 01 / ARCHIVE',
    code: 'FL-01',
    year: 1958,
    genre: 'DRAMA',
    meta: '1958 · DRAMA · 284 PP',
    primary: '#702738',
    accent: '#252321',
    motif: 'mountains',
  },
  {
    id: 'bluehour',
    title: 'The Blue Hour',
    sub: 'VOL. 02 / ARCHIVE',
    code: 'FL-02',
    year: 1962,
    genre: 'ROMANCE',
    meta: '1962 · ROMANCE · 216 PP',
    primary: '#252321',
    accent: '#702738',
    motif: 'lighthouse',
  },
  {
    id: 'river',
    title: 'River of Salt',
    sub: 'VOL. 03 / ARCHIVE',
    code: 'FL-03',
    year: 1965,
    genre: 'CLASSIC',
    meta: '1965 · CLASSIC · 342 PP',
    primary: '#702738',
    accent: '#956a27',
    motif: 'river',
  },
  {
    id: 'observer',
    title: 'The Glass Observatory',
    sub: 'VOL. 04 / ARCHIVE',
    code: 'FL-04',
    year: 1968,
    genre: 'MYSTERY',
    meta: '1968 · MYSTERY · 258 PP',
    primary: '#201f1d',
    accent: '#702738',
    motif: 'iris',
  },
  {
    id: 'atlas',
    title: 'Atlas of Quiet Rooms',
    sub: 'VOL. 05 / ARCHIVE',
    code: 'FL-05',
    year: 1971,
    genre: 'ESSAYS',
    meta: '1971 · ESSAYS · 312 PP',
    primary: '#702738',
    accent: '#47764e',
    motif: 'arch',
  },
  {
    id: 'almanac',
    title: 'The Winter Almanac',
    sub: 'VOL. 06 / ARCHIVE',
    code: 'FL-06',
    year: 1974,
    genre: 'FOLKLORE',
    meta: '1974 · FOLKLORE · 264 PP',
    primary: '#511c2a',
    accent: '#956a27',
    motif: 'compass',
  },
  {
    id: 'storm',
    title: 'Light in the Storm',
    sub: 'VOL. 07 / ARCHIVE',
    code: 'FL-07',
    year: 1978,
    genre: 'ADVENTURE',
    meta: '1978 · ADVENTURE · 310 PP',
    primary: '#702738',
    accent: '#252321',
    motif: 'storm',
  },
  {
    id: 'tide',
    title: 'The Long Tide',
    sub: 'VOL. 08 / ARCHIVE',
    code: 'FL-08',
    year: 1982,
    genre: 'ESSAYS',
    meta: '1982 · ESSAYS · 196 PP',
    primary: '#252321',
    accent: '#47764e',
    motif: 'rings',
  },
  {
    id: 'war',
    title: 'A Quiet War',
    sub: 'VOL. 09 / ARCHIVE',
    code: 'FL-09',
    year: 1986,
    genre: 'SATIRE',
    meta: '1986 · SATIRE · 238 PP',
    primary: '#47764e',
    accent: '#702738',
    motif: 'grid',
  },
  {
    id: 'door',
    title: 'Red Door Archive',
    sub: 'VOL. 10 / ARCHIVE',
    code: 'FL-10',
    year: 1991,
    genre: 'THRILLER',
    meta: '1991 · THRILLER · 294 PP',
    primary: '#201f1d',
    accent: '#702738',
    motif: 'door',
  },
];

const N = TAPES.length;
const TOTAL = N * COPIES;
const START_IDX = 4; // Atlas of Quiet Rooms centered on load

// ---------------------------------------------------------------------------
// Bespoke duotone screen-print SVG art (spines + 474x900 covers)
// ---------------------------------------------------------------------------

function motifShapes(motif, p, a, w, h) {
  const cx = w / 2;
  const ink = '#252321';
  const cream = '#fffefa';
  const lime = '#d8f078';
  switch (motif) {
    case 'mountains':
      return `
        <circle cx="${cx + w * 0.16}" cy="${h * 0.34}" r="${w * 0.18}" fill="${lime}"/>
        <polygon points="0,${h * 0.78} ${w * 0.34},${h * 0.4} ${w * 0.68},${h * 0.78}" fill="${p}"/>
        <polygon points="${w * 0.28},${h * 0.8} ${w * 0.66},${h * 0.36} ${w * 1.05},${h * 0.8}" fill="${a}" opacity="0.92"/>
        <rect x="0" y="${h * 0.76}" width="${w}" height="${h * 0.24}" fill="${p}"/>
        <rect x="0" y="${h * 0.83}" width="${w}" height="3" fill="${cream}"/>`;
    case 'lighthouse':
      return `
        <rect x="0" y="0" width="${w}" height="${h * 0.62}" fill="${p}" opacity="0.1"/>
        <circle cx="${w * 0.72}" cy="${h * 0.28}" r="${w * 0.13}" fill="${a}"/>
        <circle cx="${w * 0.76}" cy="${h * 0.25}" r="${w * 0.12}" fill="#f0ece5"/>
        <polygon points="${w * 0.34},${h * 0.48} ${w * 1.0},${h * 0.3} ${w * 1.0},${h * 0.56}" fill="${lime}" opacity="0.45"/>
        <polygon points="${w * 0.26},${h * 0.86} ${w * 0.31},${h * 0.46} ${w * 0.39},${h * 0.46} ${w * 0.44},${h * 0.86}" fill="${ink}"/>
        <rect x="${w * 0.29}" y="${h * 0.42}" width="${w * 0.12}" height="${h * 0.045}" fill="${a}"/>
        <rect x="0" y="${h * 0.76}" width="${w}" height="${h * 0.24}" fill="${p}"/>`;
    case 'river':
      return `
        <circle cx="${cx}" cy="${h * 0.32}" r="${w * 0.24}" fill="${a}" opacity="0.9"/>
        <path d="M0 ${h * 0.56} Q ${w * 0.25} ${h * 0.49}, ${cx} ${h * 0.56} T ${w} ${h * 0.56} L${w} ${h} L0 ${h} Z" fill="${p}"/>
        <path d="M0 ${h * 0.68} Q ${w * 0.28} ${h * 0.62}, ${w * 0.55} ${h * 0.68} T ${w} ${h * 0.68}" fill="none" stroke="${cream}" stroke-width="${w * 0.03}"/>
        <path d="M0 ${h * 0.8} Q ${w * 0.3} ${h * 0.74}, ${w * 0.58} ${h * 0.8} T ${w} ${h * 0.8}" fill="none" stroke="${cream}" stroke-width="${w * 0.02}"/>
        <polygon points="${cx - w * 0.14},${h * 0.5} ${cx + w * 0.14},${h * 0.5} ${cx + w * 0.08},${h * 0.56} ${cx - w * 0.08},${h * 0.56}" fill="${ink}"/>`;
    case 'iris':
      return `
        <circle cx="${cx}" cy="${h * 0.5}" r="${w * 0.38}" fill="${p}"/>
        <circle cx="${cx}" cy="${h * 0.5}" r="${w * 0.28}" fill="none" stroke="${cream}" stroke-width="${w * 0.02}"/>
        <circle cx="${cx}" cy="${h * 0.5}" r="${w * 0.18}" fill="${a}"/>
        <circle cx="${cx}" cy="${h * 0.5}" r="${w * 0.08}" fill="${lime}"/>
        <line x1="0" y1="${h * 0.5}" x2="${w}" y2="${h * 0.5}" stroke="${cream}" stroke-width="2" opacity="0.65"/>
        <line x1="${cx}" y1="${h * 0.18}" x2="${cx}" y2="${h * 0.82}" stroke="${cream}" stroke-width="2" opacity="0.65"/>`;
    case 'arch':
      return `
        <rect x="${w * 0.12}" y="${h * 0.14}" width="${w * 0.76}" height="${h * 0.76}" rx="${w * 0.38}" fill="${p}"/>
        <rect x="${w * 0.24}" y="${h * 0.28}" width="${w * 0.52}" height="${h * 0.62}" rx="${w * 0.26}" fill="#f0ece5"/>
        <rect x="${w * 0.36}" y="${h * 0.44}" width="${w * 0.28}" height="${h * 0.46}" rx="${w * 0.14}" fill="${a}"/>
        <circle cx="${cx}" cy="${h * 0.34}" r="${w * 0.06}" fill="${lime}"/>`;
    case 'compass':
      return `
        <circle cx="${cx}" cy="${h * 0.5}" r="${w * 0.36}" fill="none" stroke="${p}" stroke-width="6"/>
        <circle cx="${cx}" cy="${h * 0.5}" r="${w * 0.28}" fill="${p}" opacity="0.12"/>
        <polygon points="${cx},${h * 0.14} ${cx + w * 0.09},${h * 0.5} ${cx},${h * 0.86} ${cx - w * 0.09},${h * 0.5}" fill="${p}"/>
        <polygon points="${w * 0.12},${h * 0.5} ${cx},${h * 0.42} ${w * 0.88},${h * 0.5} ${cx},${h * 0.58}" fill="${a}"/>
        <circle cx="${cx}" cy="${h * 0.5}" r="${w * 0.075}" fill="${lime}" stroke="${ink}" stroke-width="3"/>`;
    case 'storm':
      return `
        <polygon points="${w * 0.28},${h * 0.26} ${w * 0.98},${h * 0.68} ${w * 0.52},${h * 0.92}" fill="${p}" opacity="0.9"/>
        <line x1="${w * 0.12}" y1="${h * 0.12}" x2="${w * 0.02}" y2="${h * 0.88}" stroke="${a}" stroke-width="5"/>
        <line x1="${w * 0.32}" y1="${h * 0.06}" x2="${w * 0.18}" y2="${h * 0.92}" stroke="${ink}" stroke-width="4" opacity="0.75"/>
        <line x1="${w * 0.58}" y1="${h * 0.08}" x2="${w * 0.44}" y2="${h * 0.94}" stroke="${p}" stroke-width="3.5" opacity="0.65"/>
        <line x1="${w * 0.82}" y1="${h * 0.1}" x2="${w * 0.68}" y2="${h * 0.94}" stroke="${ink}" stroke-width="3" opacity="0.55"/>
        <circle cx="${w * 0.28}" cy="${h * 0.26}" r="${w * 0.08}" fill="${lime}"/>`;
    case 'rings':
      return `
        <rect x="0" y="${h * 0.56}" width="${w}" height="${h * 0.44}" fill="${p}"/>
        <circle cx="${cx}" cy="${h * 0.56}" r="${w * 0.36}" fill="${a}"/>
        <circle cx="${cx}" cy="${h * 0.56}" r="${w * 0.26}" fill="${cream}"/>
        <circle cx="${cx}" cy="${h * 0.56}" r="${w * 0.17}" fill="${p}"/>
        <circle cx="${cx}" cy="${h * 0.56}" r="${w * 0.08}" fill="${lime}"/>
        <rect x="0" y="${h * 0.64}" width="${w}" height="4" fill="${cream}"/>
        <rect x="0" y="${h * 0.72}" width="${w}" height="4" fill="${cream}"/>
        <rect x="0" y="${h * 0.8}" width="${w}" height="3" fill="${cream}" opacity="0.7"/>`;
    case 'grid':
      return `
        <rect x="${w * 0.14}" y="${h * 0.18}" width="${w * 0.34}" height="${h * 0.22}" fill="${p}"/>
        <rect x="${w * 0.52}" y="${h * 0.18}" width="${w * 0.34}" height="${h * 0.22}" fill="${ink}"/>
        <rect x="${w * 0.14}" y="${h * 0.44}" width="${w * 0.34}" height="${h * 0.22}" fill="${ink}"/>
        <rect x="${w * 0.52}" y="${h * 0.44}" width="${w * 0.34}" height="${h * 0.22}" fill="${a}"/>
        <rect x="${w * 0.14}" y="${h * 0.7}" width="${w * 0.72}" height="${h * 0.12}" fill="${lime}"/>`;
    case 'door':
    default:
      return `
        <polygon points="0,0 ${w * 0.28},${h * 0.18} ${w * 0.28},${h * 0.82} 0,${h}" fill="${p}" opacity="0.18"/>
        <polygon points="${w},0 ${w * 0.72},${h * 0.18} ${w * 0.72},${h * 0.82} ${w},${h}" fill="${p}" opacity="0.28"/>
        <rect x="${w * 0.28}" y="${h * 0.18}" width="${w * 0.44}" height="${h * 0.64}" fill="${ink}"/>
        <rect x="${w * 0.36}" y="${h * 0.27}" width="${w * 0.28}" height="${h * 0.55}" fill="${a}"/>
        <circle cx="${w * 0.59}" cy="${h * 0.55}" r="${w * 0.028}" fill="${lime}"/>`;
  }
}

function buildCoverInnerSVG(tape) {
  const titleWords = tape.title.toUpperCase().split(' ');
  const mid = Math.ceil(titleWords.length / 2);
  const line1 = titleWords.slice(0, mid).join(' ');
  const line2 = titleWords.slice(mid).join(' ');

  return `
    <rect width="474" height="900" fill="#fffefa"/>
    <rect x="20" y="20" width="434" height="860" fill="none" stroke="${tape.primary}" stroke-width="2" opacity="0.28"/>
    <text x="237" y="72" text-anchor="middle" font-family="Manrope, system-ui, sans-serif" font-size="18" font-weight="700" letter-spacing="4" fill="#702738">A FOLIO EDITION</text>
    <line x1="68" y1="92" x2="406" y2="92" stroke="#702738" stroke-width="1.5" opacity="0.45"/>

    <text x="237" y="164" text-anchor="middle" font-family="Manrope, system-ui, sans-serif" font-size="44" font-weight="800" letter-spacing="-1" fill="#252321">${line1}</text>
    ${line2 ? `<text x="237" y="216" text-anchor="middle" font-family="Manrope, system-ui, sans-serif" font-size="44" font-weight="800" letter-spacing="-1" fill="${tape.primary}">${line2}</text>` : ''}

    <g transform="translate(34, 250)">
      <rect width="406" height="460" fill="#f0ece5"/>
      ${motifShapes(tape.motif, tape.primary, tape.accent, 406, 460)}
      <rect width="406" height="460" fill="none" stroke="#252321" stroke-width="2"/>
    </g>

    <line x1="48" y1="752" x2="426" y2="752" stroke="#252321" stroke-width="1.5" opacity="0.65"/>
    <text x="48" y="800" font-family="Manrope, system-ui, sans-serif" font-size="22" font-weight="700" letter-spacing="2" fill="#252321">${tape.code} · ${tape.year}</text>
    <text x="48" y="832" font-family="Manrope, system-ui, sans-serif" font-size="16" font-weight="700" letter-spacing="3" fill="#702738">${tape.genre}</text>

    <rect x="302" y="776" width="124" height="58" rx="4" fill="#702738"/>
    <text x="364" y="814" text-anchor="middle" font-family="Manrope, system-ui, sans-serif" font-size="18" font-weight="800" letter-spacing="2.5" fill="#d8f078">FOLIO</text>
  `;
}

function buildSpineSVG(tape, idx) {
  const isWine = idx % 3 === 1;
  const isDark = idx % 4 === 3;
  const bg = isWine ? '#702738' : isDark ? '#201f1d' : '#f2ede3';
  const fg = isWine || isDark ? '#fffefa' : '#252321';
  const topBand = isWine ? '#d8f078' : isDark ? '#702738' : tape.primary;
  const badgeStroke = isWine || isDark ? 'rgba(255,254,250,0.65)' : '#252321';
  return `<svg viewBox="0 0 142 840" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="none">
    <rect width="142" height="840" fill="${bg}"/>
    <rect x="0" y="0" width="142" height="16" fill="${topBand}"/>
    <g transform="translate(22, 42)">
      <rect width="98" height="98" fill="${isWine || isDark ? 'rgba(255,254,250,0.1)' : '#e7e1d6'}" stroke="${badgeStroke}" stroke-width="2"/>
      <circle cx="49" cy="49" r="24" fill="${isWine ? '#d8f078' : isDark ? '#702738' : tape.primary}" opacity="0.95"/>
      <circle cx="49" cy="49" r="10" fill="${isWine ? '#201f1d' : '#fffefa'}"/>
    </g>
    <text x="71" y="428" text-anchor="middle" font-family="Manrope, system-ui, sans-serif" font-size="27" font-weight="800" letter-spacing="3" fill="${fg}" transform="rotate(90 71 428)">${tape.title.toUpperCase()}</text>
    <line x1="28" y1="680" x2="114" y2="680" stroke="${badgeStroke}" stroke-width="2" opacity="0.6"/>
    <text x="71" y="722" text-anchor="middle" font-family="Manrope, system-ui, sans-serif" font-size="20" font-weight="700" letter-spacing="2.5" fill="${fg}">${tape.code}</text>
    <rect x="26" y="748" width="90" height="44" rx="3" fill="none" stroke="${badgeStroke}" stroke-width="2"/>
    <text x="71" y="777" text-anchor="middle" font-family="Manrope, system-ui, sans-serif" font-size="18" font-weight="800" letter-spacing="2.5" fill="${isWine ? '#d8f078' : fg}">FOLIO</text>
  </svg>`;
}

function buildCoverSVG(tape) {
  return `<svg viewBox="0 0 474 900" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="none">${buildCoverInnerSVG(tape)}</svg>`;
}

// ---------------------------------------------------------------------------
// DOM references
// ---------------------------------------------------------------------------

const root = document.documentElement;
const preloader = document.getElementById('book-preloader');
const probe = document.querySelector('.shelf-probe');
const viewport = document.getElementById('shelf-viewport');
const stage = document.getElementById('shelf-stage');
const openRing = document.getElementById('open-ring');
const arrowPrev = document.getElementById('arrow-prev');
const arrowNext = document.getElementById('arrow-next');
const capTitle = document.getElementById('cap-title');
const capSub = document.getElementById('cap-sub');
const capMeta = document.getElementById('cap-meta');
const capAction = document.getElementById('cap-action');
const tlWrap = document.getElementById('timeline');
const tlTicks = document.getElementById('timeline-ticks');
const tlDot = document.getElementById('timeline-dot');
const cursorEl = document.getElementById('archive-cursor');
const cursorLabel = document.getElementById('cursor-label');
const detail = document.getElementById('archive-detail');
const detailClose = document.getElementById('detail-close');
const authBookEyebrow = document.getElementById('auth-book-eyebrow');
const loginTitle = document.getElementById('login-title');
const authWidget = detail?.querySelector('.auth-widget');
const successFade = document.getElementById('success-fade');

function syncAuthHeading(tabName) {
  if (!loginTitle) return;
  if (tabName === 'register') loginTitle.textContent = 'Create Account';
  else if (tabName === 'otp') loginTitle.textContent = 'Verify Email';
  else loginTitle.textContent = 'Sign In';
}

// Bind authUI with smooth redirect choreography
if (authWidget) {
  bindAuthWidget(authWidget, {
    onLoginSuccess(redirect) {
      if (successFade) successFade.classList.add('is-active');
      setTimeout(() => {
        window.location.href = redirect || '/';
      }, REDUCED_MOTION ? 0 : 420);
    },
  });

  authWidget.querySelectorAll('[data-auth-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncAuthHeading(btn.dataset.authTab);
    });
  });
}

// ---------------------------------------------------------------------------
// Build 30 3D tape DOM elements (3 loops × 10 real editions)
// ---------------------------------------------------------------------------

const tapeEls = [];
for (let v = 0; v < TOTAL; v++) {
  const idx = v % N;
  const tape = TAPES[idx];
  const el = document.createElement('div');
  el.className = 'tape';
  el.dataset.v = String(v);
  el.dataset.i = String(idx);

  const sp = document.createElement('div');
  sp.className = 'tape-face tape-sp';
  sp.innerHTML = buildSpineSVG(tape, idx);

  const side = document.createElement('div');
  side.className = 'tape-face tape-side';

  const cv = document.createElement('div');
  cv.className = 'tape-face tape-cv';
  cv.innerHTML = buildCoverSVG(tape);

  el.appendChild(sp);
  el.appendChild(side);
  el.appendChild(cv);
  stage.appendChild(el);
  tapeEls.push({ el, sp, side, cv, lift: 0, hover: false, v, idx });
}

// ---------------------------------------------------------------------------
// Timeline ticks (1955–1995)
// ---------------------------------------------------------------------------

const YEAR_SPAN = YEAR_MAX - YEAR_MIN;
for (let y = YEAR_MIN; y <= YEAR_MAX; y++) {
  const pct = ((y - YEAR_MIN) / YEAR_SPAN) * 100;
  const isMajor = (y - YEAR_MIN) % 5 === 0;
  const tick = document.createElement('span');
  tick.className = `tl-tick ${isMajor ? 'is-major' : 'is-minor'}`;
  tick.style.left = `${pct}%`;
  tlTicks.appendChild(tick);

  if (isMajor) {
    const lbl = document.createElement('span');
    const majorIdx = (y - YEAR_MIN) / 5;
    lbl.className = `tl-year${y === YEAR_MIN ? ' is-first' : y === YEAR_MAX ? ' is-last' : ''}${majorIdx % 2 === 1 ? ' is-alt' : ''}`;
    lbl.style.left = `${pct}%`;
    lbl.textContent = String(y);
    tlTicks.appendChild(lbl);
  }
}

// ---------------------------------------------------------------------------
// Arc geometry measurement & precomputed integral table XS
// ---------------------------------------------------------------------------

let H = 360;
let ws = 60;
let d = 190;
let gap = 12;
let U = 468;
let XS = [0];

function measure() {
  H = probe ? probe.getBoundingClientRect().height : Math.min(window.innerHeight * 0.46, window.innerWidth * 0.32);
  H = Math.max(180, H);
  ws = H * 142 / 840;
  d = H * 474 / 900;
  gap = H * 0.036;
  U = window.innerWidth < 768 ? H * 1.05 : H * 1.3;

  root.style.setProperty('--ws', `${ws.toFixed(2)}px`);
  root.style.setProperty('--d', `${d.toFixed(2)}px`);

  XS = [0];
  let acc = 0;
  const maxU = U * 3;
  for (let u = 2; u <= maxU; u += 2) {
    acc += 2 / (1 + Math.pow(u / U, 1.6));
    XS.push(acc);
  }
}

function xsc(u) {
  const abs = Math.abs(u);
  const f = abs / 2;
  const i = Math.min(XS.length - 2, Math.floor(f));
  const frac = f - i;
  const val = XS[i] + (XS[i + 1] - XS[i]) * frac;
  return u < 0 ? -val : val;
}

function scl(u) {
  return 1 / (1 + Math.pow(Math.abs(u) / U, 1.6));
}

function smoothstep(t) {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function bump(r) {
  if (Math.abs(r) < 1) {
    return (r + Math.sin(Math.PI * r) / Math.PI) / 2;
  }
  return r < 0 ? -0.5 : 0.5;
}

function arcLength(r) {
  return r * (ws + gap) + (d - ws + 2.2 * gap) * bump(r);
}

function relIndex(v, sVal) {
  let r = (v - sVal) % TOTAL;
  if (r < -TOTAL / 2) r += TOTAL;
  if (r >= TOTAL / 2) r -= TOTAL;
  return r;
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let s = START_IDX + N;
let T = s;
let activeIdx = -1;
let isDetailOpen = false;
let detailClosing = false;
let dragging = false;
let moved = false;
let dragStartX = 0;
let dragStartT = 0;
let wheelSnapTimer = null;
let mx = window.innerWidth / 2;
let my = window.innerHeight / 2;
let pointerSeen = false;
let curX = mx;
let curY = my;
let tiltX = 0;
let tiltY = 0;
let tlYearCur = TAPES[START_IDX].year;
let activeAnims = [];

// ---------------------------------------------------------------------------
// Caption mask-slide swap (Web Animations API)
// ---------------------------------------------------------------------------

function swapMaskLine(container, text, dir) {
  const oldNodes = Array.from(container.children);
  const next = document.createElement('span');
  next.textContent = text;
  container.appendChild(next);

  if (REDUCED_MOTION || oldNodes.length === 0) {
    oldNodes.forEach((n) => n.remove());
    return;
  }

  const fromY = dir >= 0 ? '105%' : '-105%';
  const toY = dir >= 0 ? '-105%' : '105%';

  next.animate(
    [
      { transform: `translateY(${fromY})` },
      { transform: 'translateY(0%)' },
    ],
    { duration: 600, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', fill: 'both' },
  );

  oldNodes.forEach((old) => {
    const anim = old.animate(
      [
        { transform: getComputedStyle(old).transform || 'translateY(0%)' },
        { transform: `translateY(${toY})` },
      ],
      { duration: 600, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', fill: 'both' },
    );
    anim.onfinish = () => old.remove();
  });
}

function setActiveIndex(idx, dir) {
  if (idx === activeIdx) return;
  activeIdx = idx;
  const tape = TAPES[idx];

  swapMaskLine(capTitle, tape.title, dir);
  swapMaskLine(capSub, tape.sub, dir);
  swapMaskLine(capMeta, tape.meta, dir);
}

// ---------------------------------------------------------------------------
// Detail sheet: EVERY book directly opens Sign In / Register with its poster
// ---------------------------------------------------------------------------

function getCoverRectForTape(tapeEl) {
  if (tapeEl) {
    const rect = tapeEl.cv.getBoundingClientRect();
    if (rect.width > 10 && rect.height > 10) return rect;
    const sRect = tapeEl.sp.getBoundingClientRect();
    if (sRect.width > 4 && sRect.height > 10) return sRect;
  }
  let best = null;
  let bestDist = Infinity;
  for (const t of tapeEls) {
    const r = Math.abs(relIndex(t.v, s));
    if (r < bestDist) {
      bestDist = r;
      best = t;
    }
  }
  if (best) {
    const rect = best.cv.getBoundingClientRect();
    if (rect.width > 10 && rect.height > 10) return rect;
  }
  const W = window.innerWidth;
  const Hh = window.innerHeight;
  return {
    top: Hh * 0.25,
    left: W * 0.4,
    right: W * 0.6,
    bottom: Hh * 0.75,
  };
}

function rectToClip(rect) {
  const W = window.innerWidth;
  const Hh = window.innerHeight;
  const top = Math.max(0, rect.top);
  const left = Math.max(0, rect.left);
  const right = Math.max(0, W - rect.right);
  const bottom = Math.max(0, Hh - rect.bottom);
  return `inset(${top.toFixed(1)}px ${right.toFixed(1)}px ${bottom.toFixed(1)}px ${left.toFixed(1)}px round 4px)`;
}

function cancelDetailAnims() {
  activeAnims.forEach((a) => a.cancel());
  activeAnims = [];
}

function switchAuthTab(tabName) {
  if (!authWidget) return;
  syncAuthHeading(tabName);
  const tabBtn = authWidget.querySelector(`[data-auth-tab="${tabName}"]`);
  if (tabBtn) {
    tabBtn.click();
    return;
  }
  authWidget.dataset.activeView = tabName;
  authWidget.querySelectorAll('[data-auth-view]').forEach((el) => {
    el.hidden = el.dataset.authView !== tabName;
  });
}

function glideToTapeIndex(targetIdx) {
  const curMod = ((Math.round(T) % N) + N) % N;
  let diff = targetIdx - curMod;
  if (diff > N / 2) diff -= N;
  if (diff < -N / 2) diff += N;
  T = Math.round(T) + diff;
}

function openAuthDetail({ tape, tapeEl = null, forceTab = null, instant = false } = {}) {
  if (!detail) return;
  cancelDetailAnims();
  detailClosing = false;
  isDetailOpen = true;

  const sourceRect = getCoverRectForTape(tapeEl);
  T = Math.round(T);
  s = T;
  const resolvedTape = tape || TAPES[((Math.round(s) % N) + N) % N];

  detail.dataset.mode = 'auth';
  detail.classList.add('is-open');
  detail.setAttribute('aria-hidden', 'false');
  detail.scrollTop = 0;

  if (authBookEyebrow) {
    authBookEyebrow.textContent = `${resolvedTape.code} · ${resolvedTape.title.toUpperCase()}`;
  }

  const activeTab = forceTab
    || (authWidget?.dataset.activeView === 'otp' ? 'otp' : null)
    || 'login';
  if (activeTab !== 'otp') {
    switchAuthTab(activeTab);
  } else {
    syncAuthHeading('otp');
  }

  if (instant || REDUCED_MOTION) {
    detail.style.clipPath = 'inset(0px 0px 0px 0px round 0px)';
    return;
  }

  const startClip = rectToClip(sourceRect);
  detail.style.clipPath = startClip;

  const sheetAnim = detail.animate(
    [
      { clipPath: startClip },
      { clipPath: 'inset(0px 0px 0px 0px round 0px)' },
    ],
    { duration: 820, easing: 'cubic-bezier(0.76, 0, 0.18, 1)', fill: 'forwards' },
  );
  activeAnims.push(sheetAnim);

  if (authWidget) {
    const a = authWidget.animate(
      [
        { transform: 'translateY(42px)', opacity: 0.25 },
        { transform: 'translateY(0%)', opacity: 1 },
      ],
      {
        duration: 680,
        delay: 320,
        easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
        fill: 'both',
      },
    );
    activeAnims.push(a);
  }
}

function closeDetail() {
  if (!isDetailOpen || detailClosing) return;
  detailClosing = true;
  cancelDetailAnims();

  if (REDUCED_MOTION) {
    detail.classList.remove('is-open');
    detail.setAttribute('aria-hidden', 'true');
    isDetailOpen = false;
    detailClosing = false;
    return;
  }

  const endClip = rectToClip(getCoverRectForTape(null));
  const anim = detail.animate(
    [
      { clipPath: 'inset(0px 0px 0px 0px round 0px)' },
      { clipPath: endClip },
    ],
    { duration: 680, easing: 'cubic-bezier(0.76, 0, 0.18, 1)', fill: 'forwards' },
  );
  activeAnims.push(anim);
  anim.onfinish = () => {
    detail.classList.remove('is-open');
    detail.setAttribute('aria-hidden', 'true');
    detail.style.clipPath = '';
    cancelDetailAnims();
    isDetailOpen = false;
    detailClosing = false;
  };
}

// ---------------------------------------------------------------------------
// Input handlers
// ---------------------------------------------------------------------------

document.querySelectorAll('[data-open-auth]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.openAuth === 'register' ? 'register' : 'login';
    openAuthDetail({ forceTab: tab });
  });
});

document.querySelectorAll('[data-open-active]').forEach((btn) => {
  btn.addEventListener('click', () => openAuthDetail());
});

capAction?.addEventListener('click', () => openAuthDetail());
openRing?.addEventListener('click', () => openAuthDetail());
detailClose?.addEventListener('click', () => closeDetail());

arrowPrev?.addEventListener('click', () => { T = Math.round(T) - 1; });
arrowNext?.addEventListener('click', () => { T = Math.round(T) + 1; });

// Pointer drag across the curved shelf
viewport.addEventListener('pointerdown', (e) => {
  if (isDetailOpen || e.button !== 0) return;
  dragging = true;
  moved = false;
  dragStartX = e.clientX;
  dragStartT = T;
  viewport.setPointerCapture?.(e.pointerId);
});

viewport.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  const dx = e.clientX - dragStartX;
  if (Math.abs(dx) > 5) moved = true;
  if (moved) {
    T = dragStartT - dx / (ws + gap);
  }
});

function endDrag(e) {
  if (!dragging) return;
  dragging = false;
  viewport.releasePointerCapture?.(e.pointerId);
  if (moved) {
    T = Math.round(T);
  }
}
viewport.addEventListener('pointerup', endDrag);
viewport.addEventListener('pointercancel', endDrag);

// Clicking ANY book works just like Enter: selects that book and opens Sign In / Register directly.
for (const t of tapeEls) {
  t.el.addEventListener('pointerenter', () => { t.hover = true; });
  t.el.addEventListener('pointerleave', () => { t.hover = false; });
  t.el.addEventListener('click', (e) => {
    if (isDetailOpen || moved) return;
    e.stopPropagation();
    const r = relIndex(t.v, s);
    const chosenTape = TAPES[t.idx];
    // Capture source rect BEFORE snapping T/s so the sheet visibly grows from the clicked book!
    openAuthDetail({ tape: chosenTape, tapeEl: t });
    if (Math.abs(r) >= 0.42) {
      T = Math.round(T + r);
      s = T;
      setActiveIndex(t.idx, r >= 0 ? 1 : -1);
    }
  });
}

// Wheel scroll (uses larger axis)
window.addEventListener('wheel', (e) => {
  if (isDetailOpen) return;
  const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
  if (Math.abs(delta) < 1) return;
  e.preventDefault();
  T += (delta / (ws + gap)) * 0.45;
  clearTimeout(wheelSnapTimer);
  wheelSnapTimer = setTimeout(() => {
    T = Math.round(T);
  }, 160);
}, { passive: false });

// Keyboard navigation
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && isDetailOpen) {
    closeDetail();
    return;
  }
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (isDetailOpen) return;

  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    T = Math.round(T) - 1;
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    T = Math.round(T) + 1;
  } else if (e.key === 'Enter') {
    e.preventDefault();
    openAuthDetail();
  }
});

// Timeline click to jump to nearest edition year
tlWrap?.addEventListener('click', (e) => {
  const rect = tlWrap.getBoundingClientRect();
  const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  const yr = YEAR_MIN + frac * YEAR_SPAN;
  let bestIdx = 0;
  let bestDiff = Infinity;
  for (let i = 0; i < N; i++) {
    const diff = Math.abs(TAPES[i].year - yr);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  glideToTapeIndex(bestIdx);
});

// Pointer tracking for cover tilt + custom cursor
window.addEventListener('pointermove', (e) => {
  mx = e.clientX;
  my = e.clientY;
  pointerSeen = true;
});

window.addEventListener('resize', () => {
  measure();
});

// ---------------------------------------------------------------------------
// Single requestAnimationFrame loop
// ---------------------------------------------------------------------------

measure();
setActiveIndex(START_IDX, 1);

let lastTime = performance.now();

function tick(now) {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;

  if (REDUCED_MOTION) {
    s = T;
  } else {
    const kSpring = dragging ? 18 : 5.4;
    s += (T - s) * (1 - Math.exp(-kSpring * dt));
  }

  if (Math.abs(s) > TOTAL * 4) {
    const shift = Math.round(s / N) * N;
    s -= shift;
    T -= shift;
  }

  const rounded = ((Math.round(s) % N) + N) % N;
  if (rounded !== activeIdx) {
    const dir = T >= s ? 1 : -1;
    setActiveIndex(rounded, dir);
  }

  const W = window.innerWidth;
  const Hh = window.innerHeight;
  const cyPx = Hh * (W < 768 ? 0.41 : 0.42);
  const settled = Math.abs(T - s) < 0.28;
  const onCover = !isDetailOpen && settled
    && Math.abs(mx - W / 2) < d * 0.56
    && Math.abs(my - cyPx) < H * 0.54;

  const targetTiltY = onCover
    ? ((mx - W / 2) / (d * 0.55)) * 8
    : ((mx - W / 2) / Math.max(1, W)) * 4;
  const targetTiltX = onCover
    ? -((my - cyPx) / (H / 2)) * 5
    : 0;
  const tiltEase = REDUCED_MOTION ? 1 : 1 - Math.exp(-7 * dt);
  tiltY += (targetTiltY - tiltY) * tiltEase;
  tiltX += (targetTiltX - tiltX) * tiltEase;

  const liftEase = REDUCED_MOTION ? 1 : 1 - Math.exp(-12 * dt);
  for (const t of tapeEls) {
    const r = relIndex(t.v, s);
    const o = smoothstep(Math.max(0, 1 - Math.abs(r)));
    const u = arcLength(r);

    if (Math.abs(u) > U * 1.98) {
      t.el.style.visibility = 'hidden';
      continue;
    }
    t.el.style.visibility = 'visible';

    const sc = scl(u);
    const k = 1 / sc;
    const hoverTarget = t.hover && Math.abs(r) > 0.5 && !isDetailOpen ? 1 : 0;
    t.lift += (hoverTarget - t.lift) * liftEase;

    const z = PERSPECTIVE * (1 - k) + o * H * 0.1;
    const x = xsc(u) * k;
    const y = (H * 0.5 * (1 - sc) * 0.42 + o * H * 0.012 - t.lift * H * 0.05) * k;
    const signU = u < 0 ? -1 : u > 0 ? 1 : 0;
    const rotY = signU * Math.min(1, Math.abs(u) / U) * 26 * (1 - o) - 90 * o + tiltY * o;
    const rotX = tiltX * o;

    t.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, ${z.toFixed(1)}px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg)`;
    t.el.style.zIndex = String(Math.round(3000 + z));

    const spShade = Math.min(0.6, o * 0.5 + (1 - sc) * 0.3);
    const cvShade = (1 - o) * 0.78;
    const sideShade = Math.min(0.62, 0.25 + (1 - sc) * 0.36);
    t.sp.style.setProperty('--shade', spShade.toFixed(3));
    t.cv.style.setProperty('--shade', cvShade.toFixed(3));
    t.side.style.setProperty('--shade', sideShade.toFixed(3));
  }

  if (openRing) {
    const ringScale = isDetailOpen ? 0 : smoothstep(Math.max(0, 1 - Math.abs(T - s) * 3));
    openRing.style.left = `${(W / 2 - d / 2 - 10).toFixed(1)}px`;
    openRing.style.top = `${(cyPx + H * 0.36).toFixed(1)}px`;
    openRing.style.transform = `translate(-50%, -50%) scale(${ringScale.toFixed(3)})`;
    openRing.style.pointerEvents = ringScale > 0.35 ? 'auto' : 'none';
  }

  const fIdx = Math.floor(s);
  const frac = s - fIdx;
  const y0 = TAPES[((fIdx % N) + N) % N].year;
  const y1 = TAPES[(((fIdx + 1) % N) + N) % N].year;
  const targetYear = Math.abs(y1 - y0) > 15 ? (frac < 0.5 ? y0 : y1) : y0 + (y1 - y0) * frac;
  if (REDUCED_MOTION || Math.abs(targetYear - tlYearCur) > 10) {
    tlYearCur = targetYear;
  } else {
    tlYearCur += (targetYear - tlYearCur) * (1 - Math.exp(-14 * dt));
  }
  const pct = ((tlYearCur - YEAR_MIN) / YEAR_SPAN) * 100;
  if (tlDot) tlDot.style.left = `${Math.max(0, Math.min(100, pct)).toFixed(2)}%`;
  if (tlWrap) tlWrap.setAttribute('aria-valuenow', String(Math.round(tlYearCur)));

  if (FINE_POINTER && cursorEl) {
    if (!pointerSeen) {
      cursorEl.style.opacity = '0';
    } else {
      const cEase = REDUCED_MOTION ? 1 : 1 - Math.exp(-16 * dt);
      curX += (mx - curX) * cEase;
      curY += (my - curY) * cEase;
      cursorEl.style.transform = `translate3d(${(curX - 28).toFixed(1)}px, ${(curY - 28).toFixed(1)}px, 0)`;

      const hoveredEl = document.elementFromPoint(mx, my);
      const onControl = hoveredEl?.closest('button, a, .timeline-wrap');
      const onTape = hoveredEl?.closest('.tape');
      const onInput = hoveredEl?.closest('input, textarea, select');

      cursorEl.style.opacity = onInput ? '0' : '1';
      cursorEl.classList.toggle('is-open', onCover && !onControl);
      cursorEl.classList.toggle('is-btn', Boolean(onControl));
      cursorEl.classList.toggle('is-spine', !onCover && !onControl && Boolean(onTape) && !isDetailOpen);

      if (onCover && cursorLabel) {
        cursorLabel.textContent = 'SIGN IN';
      }
    }
  }

  requestAnimationFrame(tick);
}

requestAnimationFrame(tick);

requestAnimationFrame(() => {
  if (preloader) preloader.classList.add('is-hidden');
});

// Auto-open auth sheet when server rendered OTP, Register, error flash, or lockout
(function maybeAutoOpenAuth() {
  if (!authWidget) return;
  const initTab = authWidget.dataset.initialTab || 'login';
  const hasFlash = Boolean(authWidget.querySelector('.flash-message'));
  const hasLockout = Boolean(authWidget.querySelector('#lockout-seconds'));
  const urlTab = new URLSearchParams(window.location.search).get('tab');

  if (initTab === 'otp') {
    openAuthDetail({ forceTab: 'otp', instant: true });
  } else if (initTab === 'register' || urlTab === 'register') {
    openAuthDetail({ forceTab: 'register', instant: true });
  } else if (hasFlash || hasLockout || urlTab === 'login') {
    openAuthDetail({ forceTab: 'login', instant: true });
  }
})();
