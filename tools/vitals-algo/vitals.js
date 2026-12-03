/* Respiration rate and core temperature / PSI: the reference JavaScript of the firmware's
 * src/vitals/resp.c and src/vitals/ectemp.c (tools/bringup/zephyr-poc-app). Keep the two in
 * step: devices/biometric-wrist/tests/vitals/ replays a CSV through both and fails if they
 * drift apart.
 *
 * Plain JS, no DOM: the page (index.html) loads it with <script src>, node loads it with
 * require() for the tests.
 *
 * ---- Respiration (makeResp) -------------------------------------------------------
 * Breathing modulates the wrist PPG three ways (Karlen et al. 2013, IEEE TBME 60(7)):
 *   RIIV  intensity: the baseline (blood volume) rises and falls with each breath
 *   RIAV  amplitude: pulse height shrinks on inspiration
 *   RIFV  frequency: beats come faster on inspiration (respiratory sinus arrhythmia)
 * Beats are found on slot 1 (green). Each beat gives one value per series; RIIV and RIAV
 * are taken from both slot 1 and slot 2 (IR) when slot 2 is lit. The wrist IMU adds two
 * more series (accelerometer, gyroscope) from the tiny arm movement of breathing.
 * Once a second, each series over the last 32 s is resampled to 4 Hz, and its strongest
 * frequency in 5-40 breaths/min is taken with a quality score (how much of the band's
 * power sits in that peak). The series that are clean enough and agree (within 3
 * breaths/min of their median) are averaged, weighted by quality: Karlen's "smart
 * fusion", extended to more inputs. If the wrist moved in the last 32 s, or the beats are
 * too few or too irregular, there's no reading.
 *
 * ---- Core temperature (makeEctemp) ------------------------------------------------
 * ECTemp (Buller et al. 2013, Physiol. Meas. 34:781): a one-variable Kalman filter that
 * treats each minute's mean heart rate as a noisy observation of core temperature:
 *   CT[t]  = CT[t-1] + process noise (variance 0.022^2 per minute)
 *   HR[t]  = -4.5714 CT^2 + 384.4286 CT - 7887.1 + observation noise (18.88^2)
 *   start  CT = 37.1 C, variance 0
 * PSI (Moran et al. 1998): 5 (CT - CT0) / (39.5 - CT0) + 5 (HR - HR0) / (180 - HR0),
 * with CT0 / HR0 from the first 3 minutes with a heart rate (or after a baseline reset).
 * CT here comes from HR, so PSI is a standard scale for heart-rate strain, not a third
 * independent sensor.
 */
(function (root) {
'use strict';

/* ======================================================================== resp */
const RESP = {
  FS: 100,            // input sample rate (Hz)
  TICK: 100,          // samples per estimate (1 s)
  LA: 25,             // beat detector look-ahead / look-back (samples): a beat is the
                      // highest point within +-0.25 s
  REFRACT: 33,        // minimum samples between beats (180 bpm)
  AMP_MIN_FRAC: 0.3,  // a peak smaller than this x the recent median pulse isn't a beat
  AMP_DECAY: 0.8,     // ...and each such rejection shrinks the remembered pulses by this
  IBI_MIN: 0.33, IBI_MAX: 1.5,   // plausible beat interval (s)
  IBI_DEV: 0.3,       // a beat interval more than 30 % off the recent median is an artifact
  NBEAT: 128,         // beats kept (> 32 s at 180 bpm)
  RS_HZ: 4, WIN: 128, // series resampled to 4 Hz, 32 s window
  DECIM: 25,          // IMU 100 Hz -> 4 Hz
  NFFT: 512,          // zero-padded FFT: 0.47 breaths/min per bin
  K_LO: 11, K_HI: 85, // 5.2 - 39.8 breaths/min
  PEAK_HALF: 4,       // bins either side of the peak counted as "in the peak"
  Q_MIN: 0.3,         // a series needs at least this share of band power in its peak
  AGREE: 3,           // breaths/min from the median to count as agreeing
  MIN_BEATS: 16,      // good beats needed in the 32 s window
  MAX_BAD_FRAC: 0.25, // at most this share of beats may be artifacts
  MOVE_ACC: 0.3,      // m/s^2: std of |accel| over a second above this = moving
  MOVE_GYR: 0.2,      // rad/s: mean |gyro| over a second above this = moving
  MOVE_MAX_SEC: 2,    // moving seconds tolerated in the window
  HOLD_SEC: 10,       // keep publishing the last reading this long after it goes invalid
};
RESP.BIN_BRPM = RESP.RS_HZ / RESP.NFFT * 60;
const SERIES = ['RIIV green', 'RIAV green', 'RIFV', 'RIIV IR', 'RIAV IR', 'accel', 'gyro'];
const S_RIIV_G = 0, S_RIAV_G = 1, S_RIFV = 2, S_RIIV_IR = 3, S_RIAV_IR = 4, S_ACC = 5, S_GYR = 6, NSERIES = 7;
const REASON = ['ok', 'warming', 'few beats', 'irregular beats', 'wrist moving', 'no agreement'];
const R_OK = 0, R_WARM = 1, R_FEW = 2, R_IRREG = 3, R_MOVING = 4, R_DISAGREE = 5;

/* Same 0.7-3.5 Hz bandpass as src/max/bandpass.h (scipy sign convention). */
const BP_COEF = [[0.006867866, 0.013735731, 0.006867866, -1.786023501, 0.820363944],
                 [1.0, -2.0, 1.0, -1.948065846, 0.950479924]];
function makeBp() {
  const z = new Float64Array(4);
  return x => {
    for (let s = 0; s < 2; s++) {
      const c = BP_COEF[s], y = c[0] * x + z[2 * s];
      z[2 * s] = c[1] * x - c[3] * y + z[2 * s + 1];
      z[2 * s + 1] = c[2] * x - c[4] * y;
      x = y;
    }
    return x;
  };
}

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const a = i + j, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}

const HANN = new Float64Array(RESP.WIN);
for (let i = 0; i < RESP.WIN; i++) HANN[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (RESP.WIN - 1));
const fre = new Float64Array(RESP.NFFT), fim = new Float64Array(RESP.NFFT);

/* Add the windowed power spectrum of one 128-sample series to pw[0..K_HI+PEAK_HALF]. */
function addPower(x, pw) {
  const n = RESP.WIN;
  // remove the straight-line trend (least squares), so slow drift doesn't swamp the band
  const xm = (n - 1) / 2;
  let ym = 0; for (let i = 0; i < n; i++) ym += x[i];
  ym /= n;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (i - xm) * (x[i] - ym); sxx += (i - xm) * (i - xm); }
  const slope = sxy / sxx;
  fre.fill(0); fim.fill(0);
  for (let i = 0; i < n; i++) fre[i] = (x[i] - ym - slope * (i - xm)) * HANN[i];
  fft(fre, fim);
  for (let k = 0; k < pw.length; k++) pw[k] += fre[k] * fre[k] + fim[k] * fim[k];
}
/* Strongest breathing frequency in a spectrum, and how much of the band it holds. */
function peakOf(pw) {
  let kp = RESP.K_LO, tot = 0;
  for (let k = RESP.K_LO; k <= RESP.K_HI; k++) { tot += pw[k]; if (pw[k] > pw[kp]) kp = k; }
  if (!(tot > 0)) return { rr: null, q: 0 };
  let inPeak = 0;
  for (let k = Math.max(RESP.K_LO, kp - RESP.PEAK_HALF); k <= Math.min(RESP.K_HI, kp + RESP.PEAK_HALF); k++) inPeak += pw[k];
  const a = pw[kp - 1], b = pw[kp], c = pw[kp + 1], d = a - 2 * b + c;
  let delta = d !== 0 ? 0.5 * (a - c) / d : 0;
  delta = Math.min(0.5, Math.max(-0.5, delta));
  return { rr: (kp + delta) * RESP.BIN_BRPM, q: inPeak / tot };
}
function median(a) {
  const s = Array.from(a).sort((p, q) => p - q), n = s.length;
  return n % 2 ? s[(n - 1) / 2] : 0.5 * (s[n / 2 - 1] + s[n / 2]);
}

function makeResp() {
  const R = RESP, RING = 64;
  let n, g0, ir0, bpG, bpIr, ringY, ringG, ringIr, ringIrF, ringSlot2;
  let sumG, sumIr, cnt, minY, irMax, irMin, slot2All, lastPeak, tLast;
  let amps, ibis, beats, beatHead, beatCount;
  let imu, imuHead, imuCount, dec, decN, decAcc, decGyr;
  let secAccN, secAccRef = 0, secAccS, secAccSS, secGyrN, secGyrS, moving, ticks, lastValidTick, pub, last;

  function reset() {
    n = 0; g0 = null; ir0 = 0; bpG = makeBp(); bpIr = makeBp();
    ringY = new Float64Array(RING); ringG = new Float64Array(RING); ringIr = new Float64Array(RING);
    ringIrF = new Float64Array(RING); ringSlot2 = new Uint8Array(RING);
    startBeat(0, 0);
    lastPeak = -1; tLast = 0; amps = []; ibis = [];
    beats = Array.from({ length: R.NBEAT }, () => ({ t: 0, ibi: 0, good: false, irOk: false, v: new Float64Array(5) }));
    beatHead = 0; beatCount = 0;
    imu = { acc: [0, 1, 2].map(() => new Float64Array(R.WIN)), gyr: [0, 1, 2].map(() => new Float64Array(R.WIN)),
            accOk: new Uint8Array(R.WIN), gyrOk: new Uint8Array(R.WIN) };
    imuHead = 0; imuCount = 0;
    decN = 0; decAcc = [0, 0, 0, 0]; decGyr = [0, 0, 0, 0];   // [x, y, z, samples with data]
    secAccN = secAccS = secAccSS = secGyrN = secGyrS = 0;
    moving = new Uint8Array(32); ticks = 0; lastValidTick = -1e9; pub = null; last = null;
  }
  function startBeat(y, irf) { sumG = 0; sumIr = 0; cnt = 0; minY = y; irMax = irMin = irf; slot2All = true; }

  /* One 100 Hz sample. ppg = slot 1 raw, slot2 = slot 2 raw (pass null when slot 2 is
   * off), acc / gyr = [x,y,z] in m/s^2 and rad/s or null. Returns the estimate on the
   * once-a-second tick, else null. */
  function push(ppg, slot2, acc, gyr) {
    if (g0 === null) { g0 = ppg; ir0 = slot2 == null ? 0 : slot2; }
    const i = n % RING;
    // The pulse is an intensity dip (more blood absorbs more light), so flip it: beats are maxima.
    ringY[i] = -bpG(ppg - g0);
    ringG[i] = ppg;
    ringIr[i] = slot2 == null ? 0 : slot2;
    ringIrF[i] = bpIr(slot2 == null ? 0 : slot2 - ir0);
    ringSlot2[i] = slot2 == null ? 0 : 1;
    if (n >= 2 * R.LA) candidate(n - R.LA);
    imuSample(acc, gyr);
    n++;
    if (n % R.TICK) return null;
    return tick();
  }

  /* Sample c is now LA samples old: add it to the current beat and test it for a peak. */
  function candidate(c) {
    const at = k => ringY[k % RING], yc = at(c), ci = c % RING;
    // Offsets from the first sample keep the sums small (the C port is single precision).
    sumG += ringG[ci] - g0; sumIr += ringIr[ci] - ir0; cnt++;
    if (!ringSlot2[ci]) slot2All = false;
    if (yc < minY) minY = yc;
    const f = ringIrF[ci]; if (f > irMax) irMax = f; if (f < irMin) irMin = f;
    if (!(yc > 0)) return;
    for (let k = c - R.LA; k < c; k++) if (!(yc > at(k))) return;
    for (let k = c + 1; k <= c + R.LA; k++) if (!(yc >= at(k))) return;
    if (lastPeak >= 0 && c - lastPeak < R.REFRACT) return;
    const amp = yc - minY;
    if (amps.length >= 3 && amp < R.AMP_MIN_FRAC * median(amps)) {
      // Shrink the remembered pulses a little on every rejection, so a burst of big motion
      // artifacts can't lock the detector out of normal-sized beats afterwards.
      for (let k = 0; k < amps.length; k++) amps[k] *= R.AMP_DECAY;
      return;
    }
    amps.push(amp); if (amps.length > 5) amps.shift();
    const a = at(c - 1), b = yc, d = at(c + 1), den = a - 2 * b + d;
    let delta = den !== 0 ? 0.5 * (a - d) / den : 0;
    delta = Math.min(0.5, Math.max(-0.5, delta));
    const t = (c + delta) / R.FS;
    if (lastPeak >= 0) {
      const ibi = t - tLast;
      let good = ibi >= R.IBI_MIN && ibi <= R.IBI_MAX;
      if (good && ibis.length >= 3) { const m = median(ibis); good = Math.abs(ibi - m) <= R.IBI_DEV * m; }
      if (ibi >= R.IBI_MIN && ibi <= R.IBI_MAX) { ibis.push(ibi); if (ibis.length > 7) ibis.shift(); }
      const B = beats[beatHead];
      B.t = t; B.ibi = ibi; B.good = good; B.irOk = slot2All;
      B.v[S_RIIV_G] = sumG / cnt; B.v[S_RIAV_G] = amp; B.v[S_RIFV] = ibi;
      B.v[S_RIIV_IR] = sumIr / cnt; B.v[S_RIAV_IR] = irMax - irMin;
      beatHead = (beatHead + 1) % R.NBEAT; if (beatCount < R.NBEAT) beatCount++;
    }
    lastPeak = c; tLast = t;
    startBeat(yc, ringIrF[ci]);
  }

  function imuSample(acc, gyr) {
    if (acc) {
      for (let a = 0; a < 3; a++) decAcc[a] += acc[a];
      decAcc[3]++;
      // |a| relative to this second's first reading, so the variance doesn't cancel badly in float
      const m0 = Math.hypot(acc[0], acc[1], acc[2]);
      if (secAccN === 0) secAccRef = m0;
      const m = m0 - secAccRef; secAccN++; secAccS += m; secAccSS += m * m;
    }
    if (gyr) {
      for (let a = 0; a < 3; a++) decGyr[a] += gyr[a];
      decGyr[3]++;
      secGyrN++; secGyrS += Math.hypot(gyr[0], gyr[1], gyr[2]);
    }
    if (++decN < R.DECIM) return;
    const okA = decAcc[3] === R.DECIM, okG = decGyr[3] === R.DECIM;
    for (let a = 0; a < 3; a++) {
      imu.acc[a][imuHead] = okA ? decAcc[a] / R.DECIM : 0;
      imu.gyr[a][imuHead] = okG ? decGyr[a] / R.DECIM : 0;
    }
    imu.accOk[imuHead] = okA ? 1 : 0; imu.gyrOk[imuHead] = okG ? 1 : 0;
    imuHead = (imuHead + 1) % R.WIN; if (imuCount < R.WIN) imuCount++;
    decN = 0; decAcc = [0, 0, 0, 0]; decGyr = [0, 0, 0, 0];
  }

  function tick() {
    const T = { t: n / R.FS, rr: new Array(NSERIES).fill(null), q: new Array(NSERIES).fill(0),
                used: new Array(NSERIES).fill(false), spectra: new Array(NSERIES).fill(null),
                fused: null, valid: false, reason: R_WARM, beats: 0, bad: 0, moving: false, movingSec: 0, imu: false };
    // this second's motion
    let mv = false;
    if (secAccN >= 50) {
      const mean = secAccS / secAccN, sd = Math.sqrt(Math.max(0, secAccSS / secAccN - mean * mean));
      if (sd > R.MOVE_ACC) mv = true;
      T.imu = true;
    }
    if (secGyrN >= 50 && secGyrS / secGyrN > R.MOVE_GYR) mv = true;
    secAccN = secAccS = secAccSS = secGyrN = secGyrS = 0;
    moving[ticks % 32] = mv ? 1 : 0;
    ticks++;
    T.moving = mv;
    for (let k = 0; k < Math.min(32, ticks); k++) T.movingSec += moving[k];

    if (ticks >= 32) {
      // beat series, resampled onto a 4 Hz grid ending where the detector has caught up to
      const tEnd = (n - 1 - R.LA) / R.FS, g0t = tEnd - (R.WIN - 1) / R.RS_HZ;
      const sel = [];
      for (let k = 0; k < beatCount; k++) {
        const B = beats[(beatHead - beatCount + k + R.NBEAT) % R.NBEAT];
        if (B.t >= g0t && B.t <= tEnd) { T.beats++; if (B.good) sel.push(B); else T.bad++; }
      }
      const irOk = sel.length > 0 && sel.every(B => B.irOk);
      if (sel.length >= R.MIN_BEATS && T.bad <= R.MAX_BAD_FRAC * T.beats) {
        const x = new Float64Array(R.WIN);
        for (let s = 0; s < 5; s++) {
          if ((s === S_RIIV_IR || s === S_RIAV_IR) && !irOk) continue;
          let j = 0;
          for (let i = 0; i < R.WIN; i++) {
            const tg = g0t + i / R.RS_HZ;
            while (j < sel.length - 1 && sel[j + 1].t <= tg) j++;
            if (tg <= sel[0].t) x[i] = sel[0].v[s];
            else if (j >= sel.length - 1) x[i] = sel[sel.length - 1].v[s];
            else { const A = sel[j], B = sel[j + 1]; x[i] = A.v[s] + (B.v[s] - A.v[s]) * (tg - A.t) / (B.t - A.t); }
          }
          seriesEstimate(T, s, [x]);
        }
      }
      // IMU series (the window is the last 128 decimated slots)
      if (imuCount >= R.WIN) {
        for (const [s, rings, ok] of [[S_ACC, imu.acc, imu.accOk], [S_GYR, imu.gyr, imu.gyrOk]]) {
          if (!ok.every(v => v)) continue;
          seriesEstimate(T, s, rings.map(r => { const x = new Float64Array(R.WIN); for (let i = 0; i < R.WIN; i++) x[i] = r[(imuHead + i) % R.WIN]; return x; }));
        }
      }
      // fusion
      if (T.beats - T.bad < R.MIN_BEATS) T.reason = R_FEW;
      else if (T.bad > R.MAX_BAD_FRAC * T.beats) T.reason = R_IRREG;
      else if (T.movingSec > R.MOVE_MAX_SEC) T.reason = R_MOVING;
      else {
        const cand = [];
        for (let s = 0; s < NSERIES; s++) if (T.rr[s] != null && T.q[s] >= R.Q_MIN) cand.push(s);
        const m = cand.length >= 2 ? median(cand.map(s => T.rr[s])) : 0;
        const agree = cand.filter(s => Math.abs(T.rr[s] - m) <= R.AGREE);
        if (agree.length < 2) T.reason = R_DISAGREE;
        else {
          let w = 0, sum = 0;
          for (const s of agree) { T.used[s] = true; w += T.q[s]; sum += T.q[s] * T.rr[s]; }
          T.fused = sum / w; T.valid = true; T.reason = R_OK;
        }
      }
    }
    const tk = ticks - 1;
    if (T.valid) { pub = T.fused; lastValidTick = tk; }
    else if (tk - lastValidTick > R.HOLD_SEC) pub = null;
    T.published = pub;
    last = T;
    return T;
  }
  function seriesEstimate(T, s, xs) {
    const pw = new Float64Array(R.K_HI + R.PEAK_HALF + 1);
    for (const x of xs) addPower(x, pw);
    const p = peakOf(pw);
    T.rr[s] = p.rr; T.q[s] = p.q; T.spectra[s] = pw;
  }

  reset();
  return { push, reset, latest: () => last };
}

/* ====================================================================== ectemp */
const ECT = {
  CT0: 37.1, V0: 0,
  GAMMA: 0.022 * 0.022,          // process variance per minute
  SIGMA: 18.88 * 18.88,          // HR observation variance
  B0: -7887.1, B1: 384.4286, B2: -4.5714,
  CT_MIN: 35.0, CT_MAX: 42.0,    // the HR(CT) curve turns over at 42.05 C
  MIN_VALID_SEC: 30,             // seconds with a heart rate needed for a minute to count
  BASE_MIN: 3,                   // minutes averaged for the PSI baseline
  PSI_CT_MAX: 39.5, PSI_HR_MAX: 180,
};

function makeEctemp() {
  let ct, v, secs, validSecs, hrSum, minutes, baseN, baseHr, hr0, ct0, last;
  function reset() { ct = ECT.CT0; v = ECT.V0; secs = validSecs = 0; hrSum = 0; minutes = 0; resetBaseline(); last = null; }
  function resetBaseline() { baseN = 0; baseHr = 0; hr0 = null; ct0 = null; }
  /* Once a second with that second's published heart rate (null = none). Returns the
   * minute's result every 60th call, else null. */
  function second(hr) {
    secs++;
    if (hr != null && hr > 0) { validSecs++; hrSum += hr; }
    if (secs < 60) return null;
    const M = { minute: ++minutes, hr: null, ct: 0, v: 0, psi: null, hr0, ct0 };
    // predict: core temperature carries over, uncertainty grows
    v += ECT.GAMMA;
    if (validSecs >= ECT.MIN_VALID_SEC) {
      const hr = hrSum / validSecs;
      const c = 2 * ECT.B2 * ct + ECT.B1;                       // slope of HR(CT) here
      const k = v * c / (c * c * v + ECT.SIGMA);
      ct += k * (hr - (ECT.B2 * ct * ct + ECT.B1 * ct + ECT.B0));
      v *= 1 - k * c;
      ct = Math.min(ECT.CT_MAX, Math.max(ECT.CT_MIN, ct));
      M.hr = hr;
      if (hr0 == null) {
        baseHr += hr;
        if (++baseN >= ECT.BASE_MIN) { hr0 = baseHr / baseN; ct0 = ct; }
      } else if (hr0 < ECT.PSI_HR_MAX && ct0 < ECT.PSI_CT_MAX) {
        M.psi = Math.max(0, 5 * (ct - ct0) / (ECT.PSI_CT_MAX - ct0) + 5 * (hr - hr0) / (ECT.PSI_HR_MAX - hr0));
      }
    }
    M.ct = ct; M.v = v; M.hr0 = hr0; M.ct0 = ct0;
    secs = validSecs = 0; hrSum = 0;
    last = M;
    return M;
  }
  reset();
  return { second, reset, resetBaseline, latest: () => last };
}
/* The HR the model expects at a core temperature (for tests and the page's axis). */
function ectempHrAt(ct) { return ECT.B2 * ct * ct + ECT.B1 * ct + ECT.B0; }
const PSI_BANDS = [[5, 'low'], [7, 'moderate'], [9, 'high'], [10.0001, 'very high'], [Infinity, 'extreme']];
function psiBand(p) { for (const [lim, name] of PSI_BANDS) if (p < lim) return name; return 'extreme'; }


/* ======================================================================== CSV */
/* Reads a vitals CSV (the page's Save CSV format) the same way replay.c does.
 *
 * Columns (header names, any order; only ppg, or the HR page's legacy ir, is required):
 *   ppg        slot 1 raw (the HR LED, green on the wrist). Legacy name: ir
 *   slot2      slot 2 raw (IR). Legacy name: red. Treated as "off" when it equals ppg on
 *              every row, which is what the firmware streams when slot 2 is unused.
 *   ax,ay,az   m/s^2, blank = no reading
 *   gx,gy,gz   rad/s, blank = no reading
 *   hr         the board's published heart rate, on the rows where a status line arrived
 *              (once a second); 0 or "-" = no heart rate that second
 *   skin_temp  C, skin_res kOhm, marker text: carried along, not used by the algorithms
 */
function readCsv(text) {
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  const head = lines[0].split(',').map(s => s.trim().toLowerCase());
  const ci = (...names) => { for (const n of names) { const i = head.indexOf(n); if (i >= 0) return i; } return -1; };
  const iP = ci('ppg', 'ir'), iS = ci('slot2', 'red');
  const iA = ['ax', 'ay', 'az'].map(n => ci(n)), iG = ['gx', 'gy', 'gz'].map(n => ci(n));
  const iHr = ci('hr'), iT = ci('skin_temp'), iR = ci('skin_res'), iM = ci('marker');
  if (iP < 0) throw new Error('no ppg (or ir) column');
  const num = s => s === undefined || s.trim() === '' ? null : +s;
  const vec = (c, idx) => {
    if (idx[0] < 0) return null;
    const v = idx.map(i => num(c[i]));
    return v.every(x => x != null && isFinite(x)) ? v : null;
  };
  const rows = [];
  let slot2Differs = false;
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(',');
    const ppg = num(c[iP]); if (ppg == null || !isFinite(ppg)) continue;
    const s2 = iS >= 0 ? num(c[iS]) : null;
    if (s2 != null && s2 !== ppg) slot2Differs = true;
    const hrRaw = iHr >= 0 ? c[iHr] : undefined, hrSet = hrRaw !== undefined && hrRaw.trim() !== '';
    const hrNum = hrSet ? +hrRaw : NaN;
    rows.push({ ppg, slot2: s2, acc: vec(c, iA), gyr: vec(c, iG), hrSet, hr: hrSet && isFinite(hrNum) && hrNum > 0 ? hrNum : null,
                skinTemp: iT >= 0 ? num(c[iT]) : null, skinRes: iR >= 0 ? num(c[iR]) : null, marker: iM >= 0 ? (c[iM] || '').trim() : '' });
  }
  if (!slot2Differs) for (const r of rows) r.slot2 = null;
  return rows;
}

const api = { RESP, SERIES, REASON, makeResp, ECT, makeEctemp, ectempHrAt, psiBand, readCsv };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.Vitals = api;
})(this);
