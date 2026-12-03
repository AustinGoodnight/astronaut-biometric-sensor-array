#!/usr/bin/env node
/* Replays a vitals CSV through the page's JavaScript algorithms
 * (tools/vitals-algo/vitals.js) and prints one line per second, in the same format as
 * the C replay (replay.c), so compare.js can diff the two.
 *
 *   node replay.js rec.csv > js.txt
 *
 * Output lines:
 *   r <second> <fused|-> <reason> <published|-> <rr0|-> ... <rr6|->    respiration, every second
 *   e <minute> <ct> <psi|->                                           ECTemp / PSI, every minute
 */
'use strict';
const fs = require('fs');
const path = require('path');
const V = require(path.join(__dirname, '../../../../tools/vitals-algo/vitals.js'));

const rows = V.readCsv(fs.readFileSync(process.argv[2], 'utf8'));
const resp = V.makeResp(), ect = V.makeEctemp();
const f = (v, d) => v == null ? '-' : v.toFixed(d);
const lines = [];
for (const r of rows) {
  const T = resp.push(r.ppg, r.slot2, r.acc, r.gyr);
  if (T) lines.push(`r ${Math.round(T.t)} ${f(T.valid ? T.fused : null, 2)} ${T.reason} ${f(T.published, 2)} ${T.rr.map(v => f(v, 2)).join(' ')}`);
  if (r.hrSet) {
    const M = ect.second(r.hr);
    if (M) lines.push(`e ${M.minute} ${M.ct.toFixed(3)} ${f(M.psi, 2)}`);
  }
}
process.stdout.write(lines.join('\n') + '\n');
