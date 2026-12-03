#!/usr/bin/env node
/* Writes a synthetic 20-minute wrist recording in the vitals page's CSV format, with the
 * true breathing rate in an extra rr_true column. Deterministic (fixed seed).
 *
 *   node gen_synthetic.js out.csv
 *
 * What's in it (all at 100 Hz):
 *   0-10 min    resting, HR 70, paced breathing at 6, 10, 15, 20 and 8 breaths/min (2 min each)
 *   10-11 min   walking: accelerometer and gyro swing at 1.8 Hz, motion artifact in the
 *               PPG, HR 95 (the respiration estimate should go to "--")
 *   11-13 min   still again, HR 80, 12 breaths/min
 *   13-20 min   still wrist, HR ramps 80 -> 150 (a bike, say), 24 breaths/min
 * Breathing shows up in the PPG as baseline (RIIV), pulse amplitude (RIAV) and beat
 * timing (RIFV), plus a tiny wrist movement in the IMU. The hr column carries the
 * profile's HR once a second, standing in for the board's published heart rate.
 *
 * This is a test signal for the algorithm and the C/JS comparison, not a physiological
 * model: real wrist modulation depths vary a lot between people and placements.
 */
'use strict';
const fs = require('fs');

const FS = 100;
let seed = 12345;
function rand() { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296; }
function gauss() { let u = 0; while (u === 0) u = rand(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand()); }

function profile(t) {
  const m = t / 60;
  if (m < 10) return { hr: 70, rr: [6, 10, 15, 20, 8][Math.floor(m / 2)], walk: false, mark: m % 2 === 0 ? `paced ${[6, 10, 15, 20, 8][Math.floor(m / 2)]}/min` : '' };
  if (m < 11) return { hr: 95, rr: 18, walk: true, mark: m === 10 ? 'walking' : '' };
  if (m < 13) return { hr: 80, rr: 12, walk: false, mark: m === 11 ? 'still, 12/min' : '' };
  return { hr: 80 + 70 * Math.min(1, (m - 13) / 6), rr: 24, walk: false, mark: m === 13 ? 'bike, 24/min' : '' };
}

/* One pulse: a sharp systolic dip and a small dicrotic one, phase 0..1. */
function pulse(ph) {
  const g = (c, w) => Math.exp(-0.5 * ((ph - c) / w) ** 2);
  return g(0.15, 0.06) + 0.35 * g(0.45, 0.08);
}

const out = fs.createWriteStream(process.argv[2] || 'synthetic.csv');
out.write('ppg,slot2,ax,ay,az,gx,gy,gz,hr,skin_temp,skin_res,marker,rr_true\n');
const N = 20 * 60 * FS;
let beatPh = 0, brPh = 0, drift = 0, lastMark = '';
for (let i = 0; i < N; i++) {
  const t = i / FS, P = profile(t);
  brPh += P.rr / 60 / FS;
  const br = Math.sin(2 * Math.PI * brPh);
  beatPh += (P.hr + 3 * br) / 60 / FS;                       // RSA: +-3 bpm with breathing
  const ph = beatPh % 1;
  drift += 0.02 * gauss();                                   // slow random baseline wander
  const walkPh = 2 * Math.PI * 1.8 * t;
  const art = P.walk ? 0.004 * Math.sin(walkPh) + 0.002 * Math.sin(2 * walkPh + 1) : 0;
  const dcG = 100000 * (1 + 0.0015 * br + 0.00002 * drift + art);
  const dcIr = 60000 * (1 + 0.0020 * br + 0.00002 * drift + art);
  const ampMod = 1 + 0.12 * br;
  const ppg = Math.round(dcG * (1 - 0.003 * ampMod * pulse(ph)) + 15 * gauss());
  const slot2 = Math.round(dcIr * (1 - 0.0012 * ampMod * pulse(ph)) + 15 * gauss());
  const acc = [0.3 + 0.004 * br, -0.2, 9.79 + 0.003 * br].map(v => v + 0.01 * gauss());
  const gyr = [0.002 * br, 0.0015 * br, 0].map(v => v + 0.003 * gauss());
  if (P.walk) {
    acc[0] += 2.5 * Math.sin(walkPh); acc[1] += 1.2 * Math.sin(2 * walkPh); acc[2] += 1.5 * Math.cos(walkPh);
    gyr[0] += 1.2 * Math.sin(walkPh); gyr[2] += 0.6 * Math.cos(walkPh);
  }
  const hr = i % FS === 0 ? Math.round(P.hr) : '';
  const st = i % 200 === 0 ? (33.5 + 0.5 * Math.min(1, Math.max(0, (t / 60 - 13) / 7))).toFixed(2) : '';
  const res = i % 200 === 0 ? Math.round(450 - (t / 60 > 13 ? 150 * Math.min(1, (t / 60 - 13) / 7) : 0)) : '';
  let mark = '';
  if (P.mark && P.mark !== lastMark && i % FS === 0) { mark = P.mark; lastMark = P.mark; }
  out.write(`${ppg},${slot2},${acc.map(v => v.toFixed(2)).join(',')},${gyr.map(v => v.toFixed(3)).join(',')},${hr},${st},${res},${mark},${P.walk ? '' : P.rr}\n`);
}
out.end();
