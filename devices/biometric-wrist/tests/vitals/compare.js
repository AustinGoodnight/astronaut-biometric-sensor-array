#!/usr/bin/env node
/* Compares the JS (replay.js) and C (replay.c) outputs for the same CSV, and, when the
 * CSV has an rr_true column (gen_synthetic.js), checks the respiration estimate
 * against it.
 *
 *   node compare.js rec.csv js.txt c.txt
 *
 * The C port is single precision and the page is double, so they're allowed to differ
 * slightly: rates within 0.1 breaths/min, core temperature within 0.005 C, PSI within
 * 0.02, and the valid/invalid decision may differ on at most 1 % of seconds (a series
 * quality sitting right at a threshold).
 */
'use strict';
const fs = require('fs');

const [csvPath, jsPath, cPath] = process.argv.slice(2);
const parse = p => fs.readFileSync(p, 'utf8').trim().split('\n').map(l => l.split(' '));
const J = parse(jsPath), C = parse(cPath);
let fail = 0;
const bad = msg => { if (fail < 20) console.log('FAIL ' + msg); fail++; };
const val = s => s === '-' ? null : +s;

if (J.length !== C.length) bad(`line count: js ${J.length}, c ${C.length}`);
let seconds = 0, validDiff = 0, rrMax = 0, ctMax = 0, psiMax = 0;
for (let i = 0; i < Math.min(J.length, C.length); i++) {
  const a = J[i], b = C[i];
  if (a[0] !== b[0] || a[1] !== b[1]) { bad(`line ${i + 1}: "${a.slice(0, 2).join(' ')}" vs "${b.slice(0, 2).join(' ')}"`); continue; }
  if (a[0] === 'r') {
    seconds++;
    const fa = val(a[2]), fb = val(b[2]);
    if ((fa == null) !== (fb == null) || a[3] !== b[3]) { validDiff++; continue; }
    if (fa != null) rrMax = Math.max(rrMax, Math.abs(fa - fb));
  } else {
    ctMax = Math.max(ctMax, Math.abs(+a[2] - +b[2]));
    const pa = val(a[3]), pb = val(b[3]);
    if ((pa == null) !== (pb == null)) bad(`minute ${a[1]}: PSI ${a[3]} vs ${b[3]}`);
    else if (pa != null) psiMax = Math.max(psiMax, Math.abs(pa - pb));
  }
}
if (rrMax > 0.1) bad(`respiration differs by up to ${rrMax.toFixed(3)} breaths/min`);
if (validDiff > 0.01 * seconds) bad(`valid/reason differs on ${validDiff} of ${seconds} seconds`);
if (ctMax > 0.005) bad(`core temperature differs by up to ${ctMax.toFixed(4)} C`);
if (psiMax > 0.02) bad(`PSI differs by up to ${psiMax.toFixed(3)}`);
console.log(`js vs c: ${seconds} s, rr max diff ${rrMax.toFixed(3)}, valid/reason differ on ${validDiff} s, ` +
            `ct max diff ${ctMax.toFixed(4)} C, psi max diff ${psiMax.toFixed(3)}`);

// Accuracy against the synthetic truth, if there is one
const head = fs.readFileSync(csvPath, 'utf8').slice(0, 400).split('\n')[0].split(',');
const iTrue = head.indexOf('rr_true');
if (iTrue >= 0) {
  const truth = [];
  const lines = fs.readFileSync(csvPath, 'utf8').split('\n');
  for (let i = 1; i < lines.length; i += 100) { const c = lines[i].split(','); truth.push(c[iTrue] === '' ? null : +c[iTrue]); }
  // a second counts if the true rate has been constant over the whole 32 s window
  let n = 0, err = 0, errMax = 0, cover = 0, eligible = 0, motionValid = 0;
  for (const a of J) {
    if (a[0] !== 'r') continue;
    const s = +a[1], win = truth.slice(Math.max(0, s - 33), s);
    if (win.length < 33) continue;
    if (win.every(v => v == null)) { if (a[2] !== '-' && truth.slice(s - 3, s).every(v => v == null)) motionValid++; continue; }
    if (!win.every(v => v != null && v === win[0])) continue;
    eligible++;
    if (a[2] === '-') continue;
    cover++; const e = Math.abs(+a[2] - win[0]); err += e; errMax = Math.max(errMax, e); n++;
  }
  const mae = n ? err / n : NaN;
  console.log(`vs truth: ${cover}/${eligible} steady seconds have a reading, MAE ${mae.toFixed(2)}, max ${errMax.toFixed(2)} breaths/min; ` +
              `${motionValid} readings while walking`);
  if (!(mae < 0.5)) bad(`respiration MAE ${mae.toFixed(2)} breaths/min on synthetic data (want < 0.5)`);
  if (errMax > 2) bad(`respiration max error ${errMax.toFixed(2)} breaths/min (want <= 2)`);
  if (cover < 0.9 * eligible) bad(`only ${cover}/${eligible} steady seconds have a reading (want >= 90 %)`);
  if (motionValid > 0) bad(`${motionValid} respiration readings while walking (want 0)`);
}
if (fail) { console.log(`compare: ${fail} failure(s)`); process.exit(1); }
console.log('compare: passed');
