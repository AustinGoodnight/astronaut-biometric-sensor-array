/* Shared code for every page of the remote-monitor concept: settings, ranges,
   UI components (gauge, trend, linear meter, dot matrix, joined cards), the
   terrain map, and the simulated walks used by History and Coverage. */

/* ============ small helpers ============ */
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const fmt = (v, dec) => { const s = v.toFixed(dec); if (!dec) return s; const [i, d] = s.split('.'); return `${i}<small>.${d}</small>`; };
const fmtDur = sec => { sec = Math.max(0, Math.round(sec)); const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`; };
const fmtAge = sec => sec < 60 ? `${Math.round(sec)} s` : `${Math.floor(sec / 60)} min ${Math.round(sec % 60)} s`;
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
function rng(seed) { let a = seed >>> 0; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

/* ============ settings ============ */
const DEFAULT_SETTINGS = { alertDelay: 10, staleAfter: 5, lostAfter: 6, sound: false, numFont: 'Plus Jakarta Sans', restHr: 70, restCore: 37.0 };
const SETTINGS = Object.assign({}, DEFAULT_SETTINGS, load('rm.settings', {}));
const saveSettings = () => save('rm.settings', SETTINGS);
const applyFont = () => document.documentElement.style.setProperty('--num-font', `"${SETTINGS.numFont}", var(--font)`);
applyFont();

/* ============ ranges ============
   Zones run low to high. Settings stores only the inner boundaries, so the
   zone order and colours stay fixed. These are placeholders, not medical limits. */
const DEFAULT_RANGES = {
  hr:   { min: 30,  max: 200, dec: 0, unit: 'bpm', zones: [[30,40,'bad'],[40,50,'warn'],[50,120,'good'],[120,160,'warn'],[160,200,'bad']] },
  resp: { min: 0,   max: 40,  dec: 0, unit: 'br/min', zones: [[0,8,'bad'],[8,10,'warn'],[10,24,'good'],[24,30,'warn'],[30,40,'bad']] },
  skin: { min: 26,  max: 40,  dec: 1, unit: '°C', zones: [[26,29,'bad'],[29,31,'warn'],[31,36,'good'],[36,37.5,'warn'],[37.5,40,'bad']] },
  core: { min: 34.5,max: 40,  dec: 1, unit: '°C', zones: [[34.5,35.5,'bad'],[35.5,36.1,'warn'],[36.1,37.8,'good'],[37.8,38.5,'warn'],[38.5,40,'bad']] },
  gsr:  { min: 0,   max: 30,  dec: 1, unit: 'µS', zones: [[0,1,'warn'],[1,12,'good'],[12,20,'warn'],[20,30,'bad']] },
  rssi: { min: -125,max: -55, dec: 0, unit: 'dBm', zones: [[-125,-112,'bad'],[-112,-100,'warn'],[-100,-55,'good']] },
  // suit environment (the other team's board); placeholders from their project brief
  co2:  { min: 0,   max: 8000, dec: 0, unit: 'ppm', zones: [[0,1000,'good'],[1000,5000,'warn'],[5000,8000,'bad']] },
  o2:   { min: 15,  max: 25,  dec: 1, unit: '%', zones: [[15,17,'bad'],[17,19.5,'warn'],[19.5,23.5,'good'],[23.5,25,'warn']] },
  air:  { min: 10,  max: 40,  dec: 1, unit: '°C', zones: [[10,15,'bad'],[15,18,'warn'],[18,27,'good'],[27,32,'warn'],[32,40,'bad']] },
  rh:   { min: 0,   max: 100, dec: 0, unit: '%', zones: [[0,20,'warn'],[20,70,'good'],[70,85,'warn'],[85,100,'bad']] },
  pm:   { min: 0,   max: 100, dec: 0, unit: 'µg/m³', zones: [[0,12,'good'],[12,35,'warn'],[35,100,'bad']] },
  // strain score, 0 to 10, from heart rate and core temp (see strainOf)
  psi:  { min: 0,   max: 10,  dec: 1, unit: 'of 10', zones: [[0,5,'good'],[5,7.5,'warn'],[7.5,10,'bad']] },
};
const boundsOf = R => R.zones.slice(1).map(z => z[0]);
function withBounds(R, b) {
  const zones = R.zones.map((z, i) => [i ? b[i - 1] : R.min, i < R.zones.length - 1 ? b[i] : R.max, z[2]]);
  return { ...R, zones };
}
const RANGES = {};
(function loadRanges() {
  const saved = load('rm.ranges', {});
  for (const k in DEFAULT_RANGES) {
    const b = saved[k];
    RANGES[k] = Array.isArray(b) && b.length === DEFAULT_RANGES[k].zones.length - 1 ? withBounds(DEFAULT_RANGES[k], b) : structuredClone(DEFAULT_RANGES[k]);
  }
})();
const METRICS = {
  hr: { name: 'Heart rate', sub: 'Beats per minute' },
  resp: { name: 'Respiration', sub: 'Breaths per minute' },
  skin: { name: 'Skin temp', sub: 'Wrist, °C' },
  core: { name: 'Core temp', sub: 'Estimated, °C' },
  gsr: { name: 'Perspiration', sub: 'Skin conductance, µS' },
  rssi: { name: 'RF link', sub: 'Signal strength, dBm' },
  co2: { name: 'CO2', sub: 'Helmet, ppm', env: true },
  o2: { name: 'O2', sub: 'Helmet, %', env: true },
  air: { name: 'Suit air temp', sub: 'Helmet, °C', env: true },
  rh: { name: 'Humidity', sub: 'Helmet, relative %', env: true },
  pm: { name: 'Particulates', sub: 'PM2.5, µg/m³', env: true },
  psi: { name: 'Strain', sub: 'From heart rate and core temp' },
};

/* ============ strain score ============
   Physiological Strain Index (Moran et al., 1998): heat and effort on one 0 to 10
   scale. Each half is how far heart rate and core temp have climbed from rest,
   against a ceiling of 180 bpm and 39.5 °C. Resting values come from Settings. */
function strainOf(hr, core) {
  const h = 5 * (hr - SETTINGS.restHr) / (180 - SETTINGS.restHr);
  const c = 5 * (core - SETTINGS.restCore) / (39.5 - SETTINGS.restCore);
  return { psi: clamp(h + c, 0, 10), heart: clamp(h, 0, 5), heat: clamp(c, 0, 5) };
}
const STRAIN_WORD = v => v < 3 ? 'Low' : v < 5 ? 'Light' : v < 7.5 ? 'Moderate' : v < 9 ? 'High' : 'Very high';

/* ============ icons ============
   Thin line icons on a 24 grid, drawn in currentColor. Use <i class="ic" data-ic="heart"></i>. */
const ICONS = {
  heart: '<path d="M12 19.5s-7.5-4.6-7.5-10.1A4.2 4.2 0 0 1 12 7a4.2 4.2 0 0 1 7.5 2.4c0 5.5-7.5 10.1-7.5 10.1z"/>',
  pulse: '<path d="M3 12h4l2.2-5 3.6 10 2.4-5H21"/>',
  lungs: '<path d="M12 4v7.5M12 11.5c-.8 1-1.8 1.5-3 1.5M12 11.5c.8 1 1.8 1.5 3 1.5"/><path d="M9.2 7.2C6 7.2 4 12.5 4 16.8c0 1.8 1 2.7 2.6 2.7 1.8 0 3-1 3-3V8.2"/><path d="M14.8 7.2c3.2 0 5.2 5.3 5.2 9.6 0 1.8-1 2.7-2.6 2.7-1.8 0-3-1-3-3V8.2"/>',
  thermo: '<path d="M10 13.6V5a2 2 0 0 1 4 0v8.6a4 4 0 1 1-4 0z"/><path d="M12 9v7"/>',
  drop: '<path d="M12 3.5s6 6.4 6 10.8a6 6 0 0 1-12 0C6 9.9 12 3.5 12 3.5z"/>',
  wind: '<path d="M3 9h10.5a2.8 2.8 0 1 0-2.8-2.8M3 15h14a2.8 2.8 0 1 1-2.8 2.8M3 12h6"/>',
  bubbles: '<circle cx="8" cy="15" r="4"/><circle cx="16.5" cy="8.5" r="3"/><circle cx="17" cy="17" r="1.6"/>',
  steps: '<path d="M7.5 3.5c-1.6 0-2.5 2-2.5 4.6s1 4.4 2.5 4.4S10 10.7 10 8.1 9.1 3.5 7.5 3.5zM5.4 15.5h4.2v1.3a2.1 2.1 0 0 1-4.2 0zM16.5 6.5c-1.6 0-2.5 2-2.5 4.6s1 4.4 2.5 4.4 2.5-1.8 2.5-4.4-.9-4.6-2.5-4.6zM14.4 18.5h4.2v.3a2.1 2.1 0 0 1-4.2 0z"/>',
  antenna: '<circle cx="12" cy="9.5" r="1.4"/><path d="M8.2 5.8a5.3 5.3 0 0 0 0 7.4M15.8 5.8a5.3 5.3 0 0 1 0 7.4M5.4 3a9.3 9.3 0 0 0 0 13M18.6 3a9.3 9.3 0 0 1 0 13M12 11v9.5"/>',
  chip: '<rect x="6" y="6" width="12" height="12" rx="3"/><path d="M9.5 3v3M14.5 3v3M9.5 18v3M14.5 18v3M3 9.5h3M3 14.5h3M18 9.5h3M18 14.5h3"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
  base: '<path d="M12 3.5 20.5 12 12 20.5 3.5 12z"/>',
  route: '<circle cx="6" cy="18" r="2"/><circle cx="18" cy="6" r="2"/><path d="M8 18h6.5a3.5 3.5 0 0 0 0-7h-5a3.5 3.5 0 0 1 0-7H16"/>',
};
function paintIcons(root = document) {
  root.querySelectorAll('[data-ic]:not([data-painted])').forEach(el => {
    el.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[el.dataset.ic] || ''}</svg>`;
    el.dataset.painted = 1;
  });
}
const ZC = { good: '#4a9e68', warn: '#dca23a', bad: '#e0553f' };
const ZCD = { good: '#74d39b', warn: '#f2b84b', bad: '#ff6a50' };
const LABEL = { good: 'Nominal', warn: 'Watch', bad: 'Alert' };
const zoneOf = (R, v) => { for (const [a, b, z] of R.zones) if (v >= a && v <= b) return z; return v < R.min ? R.zones[0][2] : R.zones.at(-1)[2]; };
const goodOf = R => R.zones.find(z => z[2] === 'good');
const normalText = R => { const [a, b] = goodOf(R); return `Normal ${a} to ${b}`; };

/* ============ nav ============ */
const NAV = [['live', 'Live', 'index.html'], ['history', 'History', 'history.html'], ['coverage', 'Coverage', 'coverage.html'], ['settings', 'Settings', 'settings.html']];
const DEV_PAGES = [['diagnostics', 'Diagnostics', 'diagnostics.html', 'Raw sensor data over a direct Bluetooth or USB link'], ['components', 'Components', 'components.html', 'The building blocks of these pages']];
function renderNav(active) {
  const nav = document.createElement('nav');
  nav.className = 'nav glass';
  const devActive = DEV_PAGES.some(d => d[0] === active);
  nav.innerHTML = `<a class="mark" href="index.html" aria-label="Live"><svg viewBox="0 0 20 20"><path d="M2 12 Q6 4 10 10 T18 8" fill="none" stroke="#151816" stroke-width="2" stroke-linecap="round"/></svg></a>
    ${NAV.map(([k, n, h]) => `<a href="${h}"${k === active ? ' aria-current="page"' : ''}>${n}</a>`).join('')}
    <span class="sep"></span>
    <div class="menu"><button class="dev"${devActive ? ' aria-current="page"' : ''} aria-haspopup="true">Dev ▾</button>
      <div class="pop">${DEV_PAGES.map(([k, n, h, d]) => `<a href="${h}"${k === active ? ' aria-current="page"' : ''}>${n}<small>${d}</small></a>`).join('')}</div></div>`;
  document.body.prepend(nav);
  const menu = nav.querySelector('.menu');
  menu.querySelector('button').addEventListener('click', e => { e.stopPropagation(); menu.classList.toggle('open'); });
  document.addEventListener('click', () => menu.classList.remove('open'));
}

/* ============ half gauge ============ */
function makeGauge(host, R) {
  const cx = 102, cy = 104, r = 84, w = 6;
  const pt = t => { const a = Math.PI * (1 - t); return [cx + r * Math.cos(a), cy - r * Math.sin(a)]; };
  const T = v => (v - R.min) / (R.max - R.min);
  // round caps poke w/2 past each end, so trim each inner end by the cap plus a 4px gap
  const trim = (w / 2 + 2) / r / Math.PI;
  let s = `<svg viewBox="0 0 204 118">`;
  R.zones.forEach(([a, b, z], i) => {
    let t0 = T(a) + (i ? trim : 0), t1 = T(b) - (i < R.zones.length - 1 ? trim : 0);
    if (t1 < t0) t0 = t1 = (t0 + t1) / 2;
    const [x0, y0] = pt(t0), [x1, y1] = pt(t1);
    s += `<path d="M${x0.toFixed(2)},${y0.toFixed(2)} A${r} ${r} 0 0 1 ${x1.toFixed(2)},${y1.toFixed(2)}" fill="none" stroke="${ZC[z]}" stroke-width="${w}" stroke-linecap="round"/>`;
  });
  // tick marker drawn at the left end of the arc and rotated into place; the cream halo separates it from the arc
  s += `<g class="mk"><line x1="8" y1="104" x2="28" y2="104" stroke="#e9e7de" stroke-width="7" stroke-linecap="round"/><line x1="9" y1="104" x2="27" y2="104" stroke="#151816" stroke-width="3" stroke-linecap="round"/></g></svg>`;
  s += `<div class="g-val"><span class="num">--</span><span>${R.unit}</span></div>`;
  s += `<span class="g-end l">${R.min}</span><span class="g-end r">${R.max}</span>`;
  host.innerHTML = s;
  const mk = host.querySelector('.mk'), val = host.querySelector('.g-val .num');
  return {
    set(v) {
      mk.style.transform = `rotate(${clamp(T(v), 0, 1) * 180}deg)`;
      val.innerHTML = fmt(v, R.dec);
      return zoneOf(R, v);
    }
  };
}

/* ============ trend / series ============
   data may contain null (no reading); the line breaks there.
   opts.spans: [{a, b, kind: 'lost' | 'stale'}] index ranges shaded behind the line.
   opts.dot: show the zone-coloured dot on the last reading (default true). */
let _trendId = 0;
function drawTrend(host, data, R, pad, opts = {}) {
  const plot = host.querySelector('.plot');
  const id = host.id || (host.dataset.tid ||= 'tr' + (++_trendId));
  const W = 300, H = 100, [ga, gb] = goodOf(R);
  const vals = data.filter(v => v != null);
  if (!vals.length) { plot.innerHTML = ''; return; }
  let lo = Math.min(...vals, ga) - pad, hi = Math.max(...vals, gb) + pad;
  const n = Math.max(2, data.length);
  const X = i => i / (n - 1) * W, Y = v => H - (v - lo) / (hi - lo) * H;
  let line = '', area = '', seg = [];
  const flush = () => {
    if (seg.length) {
      const p = seg.map(([i, v], k) => `${k ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join('');
      line += p; area += `${p}L${X(seg.at(-1)[0]).toFixed(1)},${H}L${X(seg[0][0]).toFixed(1)},${H}Z`;
    }
    seg = [];
  };
  data.forEach((v, i) => v == null ? flush() : seg.push([i, v]));
  flush();
  // vertical gradient with hard stops at the zone limits: the line and fill change
  // colour wherever the value crosses into watch or alert
  let stops = '';
  [...R.zones].reverse().forEach(([za, zb, z]) => {
    const top = clamp(Y(zb) / H, 0, 1), bot = clamp(Y(za) / H, 0, 1);
    if (bot > top) stops += `<stop offset="${top}" stop-color="${ZC[z]}"/><stop offset="${bot}" stop-color="${ZC[z]}"/>`;
  });
  const spans = (opts.spans || []).map(s => `<span class="span-${s.kind}" style="left:${X(s.a) / W * 100}%;width:${Math.max(.4, (X(s.b) - X(s.a)) / W * 100)}%"></span>`).join('');
  let lastI = data.length - 1; while (lastI > 0 && data[lastI] == null) lastI--;
  const last = data[lastI];
  const showDot = opts.dot !== false && last != null;
  plot.innerHTML = `${spans}<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
      <defs>
        <linearGradient id="${id}-z" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${H}">${stops}</linearGradient>
        <linearGradient id="${id}-f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".45"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
        <mask id="${id}-m" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><path d="${area}" fill="url(#${id}-f)"/></mask>
      </defs>
      <line x1="0" x2="${W}" y1="${Y(gb)}" y2="${Y(gb)}" stroke="currentColor" stroke-dasharray="2 4" opacity=".25" vector-effect="non-scaling-stroke"/>
      <line x1="0" x2="${W}" y1="${Y(ga)}" y2="${Y(ga)}" stroke="currentColor" stroke-dasharray="2 4" opacity=".25" vector-effect="non-scaling-stroke"/>
      <rect width="${W}" height="${H}" fill="url(#${id}-z)" mask="url(#${id}-m)"/>
      <path d="${line}" fill="none" stroke="url(#${id}-z)" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
    </svg>
    <span class="band-l" style="top:${Y(gb) / H * 100}%">${gb}</span>
    <span class="band-l" style="top:${Y(ga) / H * 100}%">${ga}</span>
    ${showDot ? `<span class="dot" style="left:${X(lastI) / W * 100}%;top:${Y(last) / H * 100}%;background:${ZC[zoneOf(R, last)]}"></span>` : ''}`;
}

/* ============ linear meter ============ */
function makeLinear(host, R) {
  const span = R.max - R.min;
  host.innerHTML = `<div class="bar">${R.zones.map(([a, b, z]) => `<i style="flex:${b - a};background:${ZC[z]};opacity:${z === 'good' ? 1 : .8}"></i>`).join('')}<span class="mk"></span></div>
    <div class="ends"><span>${R.min}</span><span>${R.max} ${R.unit}</span></div>`;
  const mk = host.querySelector('.mk');
  return { set(v) { mk.style.left = (clamp((v - R.min) / span, 0, 1) * 100) + '%'; return zoneOf(R, v); } };
}

/* ============ dot matrix (null = no packet) ============ */
function renderMatrix(host, hist, R, rows = 6) {
  host.innerHTML = hist.map(v => {
    if (v == null) return `<div class="gap">${'<i></i>'.repeat(rows)}</div>`;
    const n = Math.round(clamp((v - R.min) / (R.max - R.min), 0, 1) * rows);
    const c = ZCD[zoneOf(R, v)];
    let col = '<div>';
    for (let i = 0; i < rows; i++) col += `<i style="${i < n ? `background:${c}` : ''}"></i>`;
    return col + '</div>';
  }).join('');
}

/* ============ joined cards ============
   Related cards fuse along their whole shared edge. One SVG path per join fills
   the gap behind the cards in the card's colour; each end is cut with a half
   circle, so the outline runs card corner -> half circle -> card corner with no
   kinks and reads as a rounded notch. */
function joinPath(a0, a1, e0, e1, stacked) {
  const P = (along, across) => stacked ? `${along.toFixed(2)},${across.toFixed(2)}` : `${across.toFixed(2)},${along.toFixed(2)}`;
  const h = (a1 - a0) / 2, sw = stacked ? 0 : 1;
  return `M${P(e0, a0 - 2)} L${P(e1, a0 - 2)} L${P(e1, a0)}
    A${h} ${h} 0 0 ${sw} ${P(e1, a1)} L${P(e1, a1 + 2)} L${P(e0, a1 + 2)} L${P(e0, a1)}
    A${h} ${h} 0 0 ${sw} ${P(e0, a0)} Z`;
}
function layoutJoins(container, specs) {
  const svg = container.querySelector('.joins');
  if (!svg) return;
  // the container may scroll: measure from the top of its content, not its visible box
  const box = container.getBoundingClientRect(), H = container.scrollHeight;
  const cr = { left: box.left, top: box.top - container.scrollTop, width: box.width, height: H };
  svg.style.height = H + 'px';
  svg.setAttribute('viewBox', `0 0 ${cr.width} ${cr.height}`);
  let out = '';
  for (const sp of specs) {
    const A = document.getElementById(sp.a), B = document.getElementById(sp.b);
    if (!A || !B || !A.offsetParent || !B.offsetParent) continue;
    const a = A.getBoundingClientRect(), b = B.getBoundingClientRect();
    const rad = parseFloat(getComputedStyle(A).borderTopLeftRadius) || 0;
    const stacked = b.top >= a.bottom - 1;
    const [lo, hi] = stacked ? [Math.max(a.left, b.left), Math.min(a.right, b.right)] : [Math.max(a.top, b.top), Math.min(a.bottom, b.bottom)];
    if (hi - lo < rad * 2 + 4) continue;
    const base = stacked ? cr.left : cr.top;
    const a0 = stacked ? a.bottom - cr.top : a.right - cr.left, a1 = stacked ? b.top - cr.top : b.left - cr.left;
    out += `<path d="${joinPath(a0, a1, lo + rad - base, hi - rad - base, stacked)}" fill="${getComputedStyle(A).backgroundColor}"/>`;
  }
  svg.innerHTML = out;
}
function watchJoins(container, specs) {
  const run = () => layoutJoins(container, specs);
  new ResizeObserver(run).observe(container);
  document.fonts && document.fonts.ready.then(run);
  return run;
}

/* ============ terrain ============ */
const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
const sm = t => t * t * (3 - 2 * t);
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  const u = sm(xf), v = sm(yf);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y) { let s = 0, amp = .5, f = 1; for (let i = 0; i < 5; i++) { s += amp * vnoise(x * f + 17, y * f - 9); f *= 2.03; amp *= .5; } return s; }
const CRATER = [880, 230];
function elevation(x, y) { // metres; x east, y north of the base station
  let h = 1260 + 260 * fbm(x / 900, y / 900) + 0.06 * x;
  const r = Math.hypot(x - CRATER[0], y - CRATER[1]);
  h += -70 * Math.exp(-((r / 170) ** 2)) + 38 * Math.exp(-(((r - 210) / 55) ** 2));
  return h;
}
/* Signal model: log-distance falloff, minus a shadow when the crater sits
   between the base and the astronaut. Simulated, but it gives Coverage a real
   dead spot to find. */
function rssiModel(x, y) {
  const d = Math.hypot(x, y);
  let r = -40 - 18 * Math.log10(Math.max(d, 5));
  const [cx, cy] = CRATER, t = (x * cx + y * cy) / (d * d || 1);
  if (t > 0 && t < 1) {
    const miss = Math.hypot(x * t - cx, y * t - cy), beyond = d - Math.hypot(cx, cy);
    if (miss < 240 && beyond > -120) r -= 15 * (1 - miss / 240) * clamp((beyond + 120) / 200, 0, 1);
  }
  return r;
}
const dAtRssi = r => 10 ** ((-40 - r) / 18);

function buildPath(wps, seed = 0, per = 80) {
  const pts = [];
  const cr = (p0, p1, p2, p3, t) => { const t2 = t * t, t3 = t2 * t; return .5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3); };
  for (let i = 0; i < wps.length - 1; i++) {
    const p0 = wps[Math.max(0, i - 1)], p1 = wps[i], p2 = wps[i + 1], p3 = wps[Math.min(wps.length - 1, i + 2)];
    for (let k = 0; k < per; k++) {
      const t = k / per, n = pts.length;
      pts.push([cr(p0[0], p1[0], p2[0], p3[0], t) + 14 * (vnoise(n * .05 + seed, 3) - .5), cr(p0[1], p1[1], p2[1], p3[1], t) + 14 * (vnoise(n * .05 + seed, 11) - .5)]);
    }
  }
  return pts;
}
function pathStats(path) {
  const elev = path.map(([x, y]) => elevation(x, y));
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
  let climb = 0; for (let i = 1; i < elev.length; i++) climb += Math.max(0, elev[i] - elev[i - 1]);
  return { elev, cum, climb };
}

/* ============ map view ============ */
const MAPFONT = '"Inter Tight", sans-serif';
function fitView(W, H, vis, pts, pad) {
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const s = Math.min((vis - pad.x * 2) / (maxX - minX || 1), (H - pad.top - pad.bot) / (maxY - minY || 1));
  return { s, w: W, h: H, vis, bx: pad.x + (vis - pad.x * 2 - (maxX - minX) * s) / 2 - minX * s, by: pad.top + (H - pad.top - pad.bot - (maxY - minY) * s) / 2 + maxY * s };
}
const toScr = (view, x, y) => [view.bx + x * view.s, view.by - y * view.s];
const toWorld = (view, px, py) => [(px - view.bx) / view.s, (view.by - py) / view.s];

function sizeCanvases(mapEl) {
  const dpr = Math.min(devicePixelRatio || 1, 2), W = mapEl.clientWidth, H = mapEl.clientHeight;
  mapEl.querySelectorAll('canvas').forEach(c => { c.width = W * dpr; c.height = H * dpr; });
  return { W, H, dpr };
}
function paintTerrain(cv, view) {
  const dpr = cv.width / view.w, W = view.w, H = view.h, s = view.s;
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#111412'; ctx.fillRect(0, 0, W, H);
  const g = 6, gw = Math.ceil(W / g) + 1, gh = Math.ceil(H / g) + 1;
  const F = new Float32Array(gw * gh);
  let lo = 1e9, hi = -1e9;
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    const v = elevation((i * g - view.bx) / s, (view.by - j * g) / s);
    F[j * gw + i] = v; if (v < lo) lo = v; if (v > hi) hi = v;
  }
  const tint = document.createElement('canvas'); tint.width = gw; tint.height = gh;
  const tc = tint.getContext('2d'), img = tc.createImageData(gw, gh);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    const k = j * gw + i, t = (F[k] - lo) / (hi - lo);
    const dx = F[k + (i < gw - 1 ? 1 : 0)] - F[k - (i > 0 ? 1 : 0)], dy = F[k + (j < gh - 1 ? gw : 0)] - F[k - (j > 0 ? gw : 0)];
    const shade = clamp(.5 + (-dx + dy) * .04, 0, 1);
    const base = 15 + t * 14 + (shade - .5) * 14;
    img.data[k * 4] = base + 2; img.data[k * 4 + 1] = base + 3; img.data[k * 4 + 2] = base; img.data[k * 4 + 3] = 255;
  }
  tc.putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = true; ctx.drawImage(tint, 0, 0, gw * g, gh * g);

  const interval = 10, labels = [];
  for (let L = Math.ceil(lo / interval) * interval; L < hi; L += interval) {
    const major = L % 50 === 0, segs = [];
    ctx.beginPath();
    for (let j = 0; j < gh - 1; j++) for (let i = 0; i < gw - 1; i++) {
      const a = F[j * gw + i], b = F[j * gw + i + 1], c = F[(j + 1) * gw + i + 1], d = F[(j + 1) * gw + i];
      const idx = (a > L) << 3 | (b > L) << 2 | (c > L) << 1 | (d > L);
      if (idx === 0 || idx === 15) continue;
      const x = i * g, y = j * g;
      const T = [x + g * (L - a) / (b - a), y], R = [x + g, y + g * (L - b) / (c - b)];
      const Bt = [x + g * (L - d) / (c - d), y + g], Lf = [x, y + g * (L - a) / (d - a)];
      const add = (p, q) => { ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); if (major) segs.push(p); };
      switch (idx) {
        case 1: case 14: add(Lf, Bt); break;
        case 2: case 13: add(Bt, R); break;
        case 3: case 12: add(Lf, R); break;
        case 4: case 11: add(T, R); break;
        case 6: case 9: add(T, Bt); break;
        case 7: case 8: add(T, Lf); break;
        case 5: add(Lf, T); add(Bt, R); break;
        case 10: add(T, R); add(Lf, Bt); break;
      }
    }
    ctx.strokeStyle = major ? 'rgba(232,228,214,.30)' : 'rgba(232,228,214,.11)';
    ctx.lineWidth = major ? 1.1 : .7;
    ctx.stroke();
    if (major) for (let k = 0; k < segs.length; k += 37) {
      const [px, py] = segs[k];
      if (px < 40 || px > view.vis - 40 || py < 80 || py > H - 60) continue;
      if (labels.some(([lx, ly]) => Math.hypot(lx - px, ly - py) < 170)) continue;
      labels.push([px, py]);
      ctx.font = `500 11px ${MAPFONT}`;
      const txt = L + ' m', tw = ctx.measureText(txt).width;
      ctx.fillStyle = '#151816'; ctx.fillRect(px - tw / 2 - 3, py - 7, tw + 6, 14);
      ctx.fillStyle = 'rgba(232,228,214,.55)'; ctx.fillText(txt, px - tw / 2, py + 4);
    }
  }
  ctx.strokeStyle = 'rgba(232,228,214,.035)'; ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = view.bx % 100; x < W; x += 100) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
  for (let y = view.by % 100; y < H; y += 100) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
  ctx.stroke();
}
function updateScale(view) {
  const bar = document.getElementById('scaleBar'), lbl = document.getElementById('scaleLbl');
  if (!bar) return;
  const nice = [50, 100, 200, 250, 500, 1000].find(m => m * view.s > 70) || 1000;
  bar.style.width = (nice * view.s) + 'px';
  lbl.textContent = nice >= 1000 ? nice / 1000 + ' km' : nice + ' m';
}
function roundRect(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
function tag(c, x, y, t, bg, fg) {
  c.font = `600 12px ${MAPFONT}`; const w = c.measureText(t).width;
  roundRect(c, x, y - 11, w + 16, 22, 7); c.fillStyle = bg; c.fill(); c.fillStyle = fg; c.fillText(t, x + 8, y + 4);
}
function drawBase(ctx, view) {
  const [bx, by] = toScr(view, 0, 0);
  ctx.save(); ctx.translate(bx, by); ctx.rotate(Math.PI / 4);
  roundRect(ctx, -9, -9, 18, 18, 4); ctx.fillStyle = '#e9e7de'; ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#151816'; ctx.beginPath(); ctx.arc(bx, by, 3, 0, 7); ctx.fill();
  tag(ctx, bx + 18, by + 4, 'Base', '#e9e7de', '#151816');
}
function drawRings(ctx, view, labels = true) {
  const [bx, by] = toScr(view, 0, 0);
  ctx.setLineDash([3, 5]); ctx.lineWidth = 1;
  for (const [r, col] of [[-80, 'rgba(116,211,155,.45)'], [-90, 'rgba(116,211,155,.3)'], [-100, 'rgba(242,184,75,.35)'], [-112, 'rgba(255,106,80,.35)']]) {
    const rad = dAtRssi(r) * view.s;
    ctx.strokeStyle = col; ctx.beginPath(); ctx.arc(bx, by, rad, 0, Math.PI * 2); ctx.stroke();
    if (labels) { ctx.font = `500 11px ${MAPFONT}`; ctx.fillStyle = col.replace(/[\d.]+\)$/, '.9)'); const a = -2.35; ctx.fillText(r + ' dBm', bx + rad * Math.cos(a) - 18, by + rad * Math.sin(a) - 4); }
  }
  ctx.setLineDash([]);
}
function strokePath(ctx, view, pts, from = 0, to = pts.length - 1) {
  ctx.beginPath();
  for (let i = from; i <= to; i++) { const [px, py] = toScr(view, ...pts[i]); i === from ? ctx.moveTo(px, py) : ctx.lineTo(px, py); }
}
function drawAstronaut(ctx, x, y, tms, label, state = 'live') {
  if (state === 'lost') {
    ctx.setLineDash([3, 3]); ctx.lineWidth = 2; ctx.strokeStyle = '#8f918a';
    ctx.beginPath(); ctx.arc(x, y, 10, 0, 7); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = '#8f918a'; ctx.beginPath(); ctx.arc(x, y, 3, 0, 7); ctx.fill();
    tag(ctx, x + 16, y - 14, label, '#3a3f3b', '#ecebe4');
    return;
  }
  const pulse = (tms / 1600) % 1;
  ctx.beginPath(); ctx.arc(x, y, 8 + pulse * 22, 0, 7); ctx.fillStyle = `rgba(255,90,54,${.35 * (1 - pulse)})`; ctx.fill();
  ctx.beginPath(); ctx.arc(x, y, 9, 0, 7); ctx.fillStyle = '#ff5a36'; ctx.fill();
  ctx.lineWidth = 3; ctx.strokeStyle = '#111412'; ctx.stroke();
  ctx.beginPath(); ctx.arc(x, y, 3, 0, 7); ctx.fillStyle = '#fff'; ctx.fill();
  tag(ctx, x + 16, y - 14, label, '#ff5a36', '#fff');
}

/* ============ simulated walks (History, Coverage) ============ */
const ROUTES = [
  [[0,0],[160,120],[380,170],[600,60],[720,-150],[960,-250],[1210,-170],[1350,40],[1320,260],[1140,380]],
  [[0,0],[-60,180],[40,380],[260,460],[480,420],[560,240],[420,90],[180,20],[20,-10]],
  [[0,0],[200,-60],[420,-220],[700,-300],[900,-160],[880,40],[640,120],[300,60],[40,10]],
  [[0,0],[150,60],[400,120],[640,180],[760,330],[1000,450],[1200,330],[1150,120]],
];
function makeSession(n) {
  const r = rng(n * 977 + 3);
  const route = ROUTES[n % ROUTES.length];
  const wps = route.map(([x, y], i) => i ? [x + (r() - .5) * 90, y + (r() - .5) * 90] : [0, 0]);
  const path = buildPath(wps, n * 13.7, 56);
  const { elev, cum, climb } = pathStats(path);
  const N = path.length, total = cum[N - 1];
  const speed = .95 + r() * .3;
  const dur = total / speed, dt = dur / (N - 1);
  const effort = .8 + r() * .7, heat = .4 + r() * 1.1;
  const data = { hr: [], resp: [], skin: [], core: [], gsr: [], rssi: [], co2: [], o2: [], air: [], rh: [], pm: [] };
  // suit environment board (the suit team's): only on walks 11 and later, with its own
  // random stream so adding it doesn't change the wrist data
  const hasSuit = n >= 11, rs = rng(n * 331 + 7), vent = .6 + rs() * .8;
  const suitLost = [], rssiSuit = [];
  let co2S = 750, airS = 23, rhS = 50, suitRun = 0;
  const lost = [], stale = { hr: Array(N).fill(false), gsr: Array(N).fill(false) };
  const nsw = Math.floor(r() * 3);
  for (let w = 0; w < nsw; w++) {
    const k = r() < .65 ? 'hr' : 'gsr', a = 20 + Math.floor(r() * (N - 80)), len = 8 + Math.floor(r() * 25);
    for (let i = a; i < a + len; i++) stale[k][i] = true;
  }
  // slope over ~15 samples and first-order smoothing, so the body responds to the climb rather than to GPS jitter
  let hrS = 82, respS = 16, coreS = 37.0, lostRun = 0;
  for (let i = 0; i < N; i++) {
    const j = Math.max(0, i - 15), slope = clamp((elev[i] - elev[j]) / Math.max(1, cum[i] - cum[j]), -.2, .2), f = i / (N - 1);
    hrS += ((70 + 12 * effort + f * 8 + Math.max(0, slope) * 260 * effort) - hrS) * .08;
    const hr = clamp(hrS + (r() - .5) * 3, 45, 190);
    respS += ((14 + Math.max(0, slope) * 45 * effort + (hrS - 85) * .08) - respS) * .1;
    const resp = clamp(respS + (r() - .5) * 1, 6, 40);
    coreS += ((37.0 + heat * f * .95) - coreS) * .2;
    const core = coreS + (r() - .5) * .03;
    const skin = 33.4 - .7 * f + (r() - .5) * .15;
    const gsr = clamp(3 + 9 * f * effort + heat * 3 * f + (r() - .5) * .6, .5, 29);
    const [x, y] = path[i];
    const rssi = rssiModel(x, y) + (r() - .5) * 6;
    let isLost;
    if (lostRun > 0) { lostRun--; isLost = true; }
    else { isLost = r() < (rssi < -114 ? .75 : rssi < -108 ? .25 : .01); if (isLost && rssi < -105 && r() < .35) lostRun = 2 + Math.floor(r() * 6); }
    lost.push(isLost);
    const put = (k, v) => data[k].push(isLost || (stale[k] && stale[k][i]) ? null : v);
    put('hr', hr); put('resp', resp); put('skin', skin); put('core', core); put('gsr', gsr); put('rssi', rssi);

    const work = clamp((hrS - 80) / 40, 0, 1), rSuit = rssi - 3 + (rs() - .5) * 4;
    co2S += ((650 + work * 700 / vent + f * 500 / vent) - co2S) * .08;
    airS += ((23 + work * 3 + f * 2) - airS) * .05;
    rhS += ((50 + work * 12 + f * 16) - rhS) * .04;
    let sl;
    if (!hasSuit) sl = true;
    else if (suitRun > 0) { suitRun--; sl = true; }
    else { sl = rs() < (rSuit < -114 ? .75 : rSuit < -108 ? .25 : .012); if (sl && rSuit < -105 && rs() < .35) suitRun = 2 + Math.floor(rs() * 6); }
    suitLost.push(sl); rssiSuit.push(sl ? null : rSuit);
    const putS = (k, v) => data[k].push(sl ? null : v);
    putS('co2', co2S + (rs() - .5) * 40);
    putS('o2', 20.8 - (co2S - 400) / 20000 + (rs() - .5) * .05);
    putS('air', airS + (rs() - .5) * .15);
    putS('rh', clamp(rhS + (rs() - .5) * 1.5, 0, 100));
    putS('pm', clamp(5 + (rs() - .5) * 3 + (rs() < .01 ? 25 : 0), 0, 100));
  }
  const date = new Date(2026, 10, 18 - (15 - n) * 3, 8 + (n % 4), (n * 17) % 60);
  const s = { n, title: `Walk ${n}`, date, dur, dt, N, path, elev, cum, climb, total, data, lost, stale, hasSuit, suitLost, rssiSuit, steps: Math.round(total / .71) };
  s.alerts = computeAlerts(s);
  return s;
}
/* An alert is a run of out-of-range readings that lasts at least the alert delay
   from Settings, or a stretch with no packets longer than the link-lost time. */
function computeAlerts(s) {
  const ev = [], need = Math.max(1, Math.ceil(SETTINGS.alertDelay / s.dt));
  for (const k in s.data) {
    const R = RANGES[k], d = s.data[k];
    let a = -1;
    const close = end => {
      if (a >= 0 && end - a >= need) {
        let worst = 'warn', peak = d[a];
        for (let i = a; i < end; i++) {
          if (zoneOf(R, d[i]) === 'bad') worst = 'bad';
          const [ga, gb] = goodOf(R), dev = v => v < ga ? ga - v : v - gb;
          if (dev(d[i]) > dev(peak)) peak = d[i];
        }
        ev.push({ i: a, end, k, z: worst, v: peak });
      }
      a = -1;
    };
    for (let i = 0; i < d.length; i++) {
      const out = d[i] != null && zoneOf(R, d[i]) !== 'good';
      if (out && a < 0) a = i;
      if (!out && a >= 0) close(i);
    }
    close(d.length);
  }
  // link alerts per board: 'link' is the wrist board, 'suitlink' the suit board
  for (const [mask, k] of [[s.lost, 'link'], [s.hasSuit ? s.suitLost : null, 'suitlink']]) {
    if (!mask) continue;
    let a = -1;
    for (let i = 0; i <= s.N; i++) {
      const l = i < s.N && mask[i];
      if (l && a < 0) a = i;
      if (!l && a >= 0) { if ((i - a) * s.dt >= SETTINGS.lostAfter) ev.push({ i: a, end: i, k, z: 'bad' }); a = -1; }
    }
  }
  // a value hovering on a limit crosses it again and again: merge alerts of the
  // same kind that are less than a minute apart into one
  ev.sort((x, y) => x.k.localeCompare(y.k) || x.i - y.i);
  const merged = [], gap = 60 / s.dt;
  for (const e of ev) {
    const p = merged.at(-1);
    if (p && p.k === e.k && e.i - p.end < gap) {
      p.end = e.end;
      if (e.z === 'bad') p.z = 'bad';
      if (e.v != null) { const [ga, gb] = goodOf(RANGES[e.k]), dev = v => v < ga ? ga - v : v - gb; if (dev(e.v) > dev(p.v)) p.v = e.v; }
    } else merged.push({ ...e });
  }
  return merged.sort((x, y) => x.i - y.i);
}
function spansOf(mask, kind) {
  const out = []; let a = -1;
  for (let i = 0; i <= mask.length; i++) {
    const on = i < mask.length && mask[i];
    if (on && a < 0) a = i;
    if (!on && a >= 0) { out.push({ a, b: i, kind }); a = -1; }
  }
  return out;
}
const isLinkAlert = k => k === 'link' || k === 'suitlink';
const alertName = k => k === 'link' ? 'No packets, wrist board' : k === 'suitlink' ? 'No packets, suit board' : METRICS[k].name;
let _sessions = null;
function getSessions() { return _sessions ||= Array.from({ length: 8 }, (_, i) => makeSession(14 - i)); }
const fmtDate = d => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const fmtTime = d => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
