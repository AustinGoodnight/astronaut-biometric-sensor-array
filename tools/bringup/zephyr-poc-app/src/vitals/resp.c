/* Respiration rate. See resp.h; every step is described in tools/vitals-algo/vitals.js
 * (makeResp), which this file follows line for line. Constants have the same names. */

#include "resp.h"

#include <math.h>
#include <string.h>

#define FS            RESP_FS
#define TICK          100      /* samples per estimate (1 s) */
#define LA            25       /* beat = highest point within +-0.25 s */
#define REFRACT       33       /* min samples between beats (180 bpm) */
#define AMP_MIN_FRAC  0.3f     /* a peak below this x the recent median pulse isn't a beat */
#define AMP_DECAY     0.8f     /* each rejection shrinks the remembered pulses by this */
#define IBI_MIN       0.33f
#define IBI_MAX       1.5f
#define IBI_DEV       0.3f     /* beat interval > 30 % off the recent median = artifact */
#define NBEAT         128
#define RS_HZ         4
#define WIN           128      /* 32 s at 4 Hz */
#define DECIM         25       /* IMU 100 Hz -> 4 Hz */
#define NFFT          512
#define K_LO          11       /* 5.2 breaths/min */
#define K_HI          85       /* 39.8 breaths/min */
#define PEAK_HALF     4
#define NPW           (K_HI + PEAK_HALF + 1)
#define Q_MIN         0.3f
#define AGREE         3.0f
#define MIN_BEATS     16
#define MAX_BAD_FRAC  0.25f
#define MOVE_ACC      0.3f     /* m/s^2, std of |accel| over a second */
#define MOVE_GYR      0.2f     /* rad/s, mean |gyro| over a second */
#define MOVE_MAX_SEC  2
#define HOLD_SEC      10
#define RING          64
#define NAMP          5
#define NIBI          7
#define BIN_BRPM      ((float)RS_HZ / NFFT * 60.0f)

#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif

/* ---- the 0.7-3.5 Hz bandpass from src/max/bandpass.h, in plain C (TDF-II) ---- */
static const float bp_coef[2][5] = {
    {0.006867866f, 0.013735731f, 0.006867866f, -1.786023501f, 0.820363944f},
    {1.0f, -2.0f, 1.0f, -1.948065846f, 0.950479924f},
};
struct bp { float z[4]; };

static float bp_step(struct bp *f, float x)
{
    for (int s = 0; s < 2; s++) {
        const float *c = bp_coef[s];
        float y = c[0] * x + f->z[2 * s];

        f->z[2 * s] = c[1] * x - c[3] * y + f->z[2 * s + 1];
        f->z[2 * s + 1] = c[2] * x - c[4] * y;
        x = y;
    }
    return x;
}

struct beat {
    uint32_t idx;      /* sample index of the peak */
    float frac;        /* + this fraction of a sample (parabolic fit) */
    float ibi;         /* s since the previous beat */
    bool good, ir_ok;
    float v[5];        /* RIIV g, RIAV g, RIFV, RIIV IR, RIAV IR */
};

static struct {
    uint32_t n;
    bool started;
    float g0, ir0;
    struct bp bpG, bpIr;
    float ringY[RING], ringG[RING], ringIr[RING], ringIrF[RING];
    bool ringSlot2[RING];
    /* the beat being built */
    float sumG, sumIr, minY, irMax, irMin;
    uint32_t cnt;
    bool slot2All;
    bool havePeak;
    uint32_t lastPeak;
    float lastFrac;
    float amps[NAMP];
    int nAmps;
    float ibis[NIBI];
    int nIbis;
    struct beat beats[NBEAT];
    int beatHead, beatCount;
    /* IMU, decimated to 4 Hz */
    float acc[3][WIN], gyr[3][WIN];
    bool accOk[WIN], gyrOk[WIN];
    int imuHead, imuCount;
    int decN, decAccN, decGyrN;
    float decAcc[3], decGyr[3];
    /* this second's motion */
    int secAccN, secGyrN;
    float secAccRef, secAccS, secAccSS, secGyrS;
    uint8_t moving[32];
    uint32_t ticks;
    int32_t lastValidTick;
    bool pubValid;
    float pub;
} st;

/* scratch, static so nothing big lands on the work queue's stack */
static float hann[WIN];
static float fre[NFFT], fim[NFFT];
static float series[3][WIN];
static float pw[NPW];
static int sel[NBEAT];
static bool hannReady;

/* Median of up to 7 values (copies, so the history keeps its order). */
static float median(const float *a, int n)
{
    float s[NIBI];

    memcpy(s, a, n * sizeof(float));
    for (int i = 1; i < n; i++) {
        float v = s[i];
        int j = i - 1;

        while (j >= 0 && s[j] > v) {
            s[j + 1] = s[j];
            j--;
        }
        s[j + 1] = v;
    }
    return n % 2 ? s[(n - 1) / 2] : 0.5f * (s[n / 2 - 1] + s[n / 2]);
}

void resp_reset(void)
{
    memset(&st, 0, sizeof(st));
    st.lastValidTick = -1000000;
    if (!hannReady) {
        for (int i = 0; i < WIN; i++) {
            hann[i] = 0.5f - 0.5f * cosf(2.0f * (float)M_PI * i / (WIN - 1));
        }
        hannReady = true;
    }
}

static void start_beat(float y, float irf)
{
    st.sumG = 0;
    st.sumIr = 0;
    st.cnt = 0;
    st.minY = y;
    st.irMax = st.irMin = irf;
    st.slot2All = true;
}

static float clampf(float v, float lo, float hi)
{
    return v < lo ? lo : v > hi ? hi : v;
}

/* Sample c is now LA samples old: add it to the current beat and test it for a peak. */
static void candidate(uint32_t c)
{
    unsigned ci = c % RING;
    float yc = st.ringY[ci];

    st.sumG += st.ringG[ci] - st.g0;
    st.sumIr += st.ringIr[ci] - st.ir0;
    st.cnt++;
    if (!st.ringSlot2[ci]) {
        st.slot2All = false;
    }
    if (yc < st.minY) {
        st.minY = yc;
    }
    float f = st.ringIrF[ci];

    if (f > st.irMax) {
        st.irMax = f;
    }
    if (f < st.irMin) {
        st.irMin = f;
    }
    if (!(yc > 0)) {
        return;
    }
    for (uint32_t k = c - LA; k < c; k++) {
        if (!(yc > st.ringY[k % RING])) {
            return;
        }
    }
    for (uint32_t k = c + 1; k <= c + LA; k++) {
        if (!(yc >= st.ringY[k % RING])) {
            return;
        }
    }
    if (st.havePeak && c - st.lastPeak < REFRACT) {
        return;
    }
    float amp = yc - st.minY;

    if (st.nAmps >= 3 && amp < AMP_MIN_FRAC * median(st.amps, st.nAmps)) {
        for (int k = 0; k < st.nAmps; k++) {
            st.amps[k] *= AMP_DECAY;
        }
        return;
    }
    if (st.nAmps == NAMP) {
        memmove(st.amps, st.amps + 1, (NAMP - 1) * sizeof(float));
        st.nAmps--;
    }
    st.amps[st.nAmps++] = amp;

    float a = st.ringY[(c - 1) % RING], d = st.ringY[(c + 1) % RING];
    float den = a - 2 * yc + d;
    float frac = clampf(den != 0 ? 0.5f * (a - d) / den : 0, -0.5f, 0.5f);

    if (st.havePeak) {
        float ibi = ((float)(c - st.lastPeak) + (frac - st.lastFrac)) / FS;
        bool plausible = ibi >= IBI_MIN && ibi <= IBI_MAX;
        bool good = plausible;

        if (good && st.nIbis >= 3) {
            float m = median(st.ibis, st.nIbis);

            good = fabsf(ibi - m) <= IBI_DEV * m;
        }
        if (plausible) {
            if (st.nIbis == NIBI) {
                memmove(st.ibis, st.ibis + 1, (NIBI - 1) * sizeof(float));
                st.nIbis--;
            }
            st.ibis[st.nIbis++] = ibi;
        }
        struct beat *B = &st.beats[st.beatHead];

        B->idx = c;
        B->frac = frac;
        B->ibi = ibi;
        B->good = good;
        B->ir_ok = st.slot2All;
        B->v[RESP_RIIV_G] = st.sumG / st.cnt;
        B->v[RESP_RIAV_G] = amp;
        B->v[RESP_RIFV] = ibi;
        B->v[RESP_RIIV_IR] = st.sumIr / st.cnt;
        B->v[RESP_RIAV_IR] = st.irMax - st.irMin;
        st.beatHead = (st.beatHead + 1) % NBEAT;
        if (st.beatCount < NBEAT) {
            st.beatCount++;
        }
    }
    st.havePeak = true;
    st.lastPeak = c;
    st.lastFrac = frac;
    start_beat(yc, st.ringIrF[ci]);
}

static void imu_sample(const float *acc, const float *gyr)
{
    if (acc != NULL) {
        for (int a = 0; a < 3; a++) {
            st.decAcc[a] += acc[a];
        }
        st.decAccN++;
        float m0 = sqrtf(acc[0] * acc[0] + acc[1] * acc[1] + acc[2] * acc[2]);

        if (st.secAccN == 0) {
            st.secAccRef = m0;
        }
        float m = m0 - st.secAccRef;

        st.secAccN++;
        st.secAccS += m;
        st.secAccSS += m * m;
    }
    if (gyr != NULL) {
        for (int a = 0; a < 3; a++) {
            st.decGyr[a] += gyr[a];
        }
        st.decGyrN++;
        st.secGyrN++;
        st.secGyrS += sqrtf(gyr[0] * gyr[0] + gyr[1] * gyr[1] + gyr[2] * gyr[2]);
    }
    if (++st.decN < DECIM) {
        return;
    }
    bool okA = st.decAccN == DECIM, okG = st.decGyrN == DECIM;

    for (int a = 0; a < 3; a++) {
        st.acc[a][st.imuHead] = okA ? st.decAcc[a] / DECIM : 0;
        st.gyr[a][st.imuHead] = okG ? st.decGyr[a] / DECIM : 0;
        st.decAcc[a] = 0;
        st.decGyr[a] = 0;
    }
    st.accOk[st.imuHead] = okA;
    st.gyrOk[st.imuHead] = okG;
    st.imuHead = (st.imuHead + 1) % WIN;
    if (st.imuCount < WIN) {
        st.imuCount++;
    }
    st.decN = st.decAccN = st.decGyrN = 0;
}

/* Same radix-2 FFT as the page (twiddles by recurrence). */
static void fft(float *re, float *im)
{
    const int n = NFFT;

    for (int i = 1, j = 0; i < n; i++) {
        int bit = n >> 1;

        for (; j & bit; bit >>= 1) {
            j ^= bit;
        }
        j ^= bit;
        if (i < j) {
            float t = re[i]; re[i] = re[j]; re[j] = t;
            t = im[i]; im[i] = im[j]; im[j] = t;
        }
    }
    for (int len = 2; len <= n; len <<= 1) {
        float ang = -2.0f * (float)M_PI / len, wr = cosf(ang), wi = sinf(ang);

        for (int i = 0; i < n; i += len) {
            float cr = 1, ci = 0;

            for (int j = 0; j < len / 2; j++) {
                int a = i + j, b = a + len / 2;
                float tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;

                re[b] = re[a] - tr; im[b] = im[a] - ti;
                re[a] += tr; im[a] += ti;
                float ncr = cr * wr - ci * wi;

                ci = cr * wi + ci * wr;
                cr = ncr;
            }
        }
    }
}

/* Add the detrended, windowed power spectrum of one 128-sample series to pw. */
static void add_power(const float *x)
{
    const float xm = (WIN - 1) / 2.0f;
    float ym = 0, sxy = 0, sxx = 0;

    for (int i = 0; i < WIN; i++) {
        ym += x[i];
    }
    ym /= WIN;
    for (int i = 0; i < WIN; i++) {
        sxy += (i - xm) * (x[i] - ym);
        sxx += (i - xm) * (i - xm);
    }
    float slope = sxy / sxx;

    memset(fre, 0, sizeof(fre));
    memset(fim, 0, sizeof(fim));
    for (int i = 0; i < WIN; i++) {
        fre[i] = (x[i] - ym - slope * (i - xm)) * hann[i];
    }
    fft(fre, fim);
    for (int k = 0; k < NPW; k++) {
        pw[k] += fre[k] * fre[k] + fim[k] * fim[k];
    }
}

/* Strongest frequency of nx series (their powers summed) into rr[s] / q[s]. */
static void series_estimate(struct resp_status *T, int s, int nx)
{
    memset(pw, 0, sizeof(pw));
    for (int i = 0; i < nx; i++) {
        add_power(series[i]);
    }
    int kp = K_LO;
    float tot = 0;

    for (int k = K_LO; k <= K_HI; k++) {
        tot += pw[k];
        if (pw[k] > pw[kp]) {
            kp = k;
        }
    }
    if (!(tot > 0)) {
        return;
    }
    float inPeak = 0;
    int lo = kp - PEAK_HALF < K_LO ? K_LO : kp - PEAK_HALF;
    int hi = kp + PEAK_HALF > K_HI ? K_HI : kp + PEAK_HALF;

    for (int k = lo; k <= hi; k++) {
        inPeak += pw[k];
    }
    float a = pw[kp - 1], b = pw[kp], c = pw[kp + 1], d = a - 2 * b + c;
    float delta = clampf(d != 0 ? 0.5f * (a - c) / d : 0, -0.5f, 0.5f);

    T->has_rr[s] = true;
    T->rr[s] = (kp + delta) * BIN_BRPM;
    T->q[s] = inPeak / tot;
}

static void tick(struct resp_status *T)
{
    memset(T, 0, sizeof(*T));
    T->reason = RESP_WARMING;

    bool mv = false;

    if (st.secAccN >= 50) {
        float mean = st.secAccS / st.secAccN;
        float var = st.secAccSS / st.secAccN - mean * mean;

        if (sqrtf(var > 0 ? var : 0) > MOVE_ACC) {
            mv = true;
        }
    }
    if (st.secGyrN >= 50 && st.secGyrS / st.secGyrN > MOVE_GYR) {
        mv = true;
    }
    st.secAccN = st.secGyrN = 0;
    st.secAccRef = st.secAccS = st.secAccSS = st.secGyrS = 0;
    st.moving[st.ticks % 32] = mv;
    st.ticks++;
    T->moving = mv;
    for (uint32_t k = 0; k < (st.ticks < 32 ? st.ticks : 32); k++) {
        T->moving_sec += st.moving[k];
    }

    if (st.ticks >= 32) {
        /* Beat times relative to the newest sample the detector has finished with. */
        const uint32_t endIdx = st.n - 1 - LA;
        const float g0t = -(WIN - 1) / (float)RS_HZ;   /* window start, s before endIdx */
        int nsel = 0;
        int beats = 0, bad = 0;
        bool irOk = true;

        for (int k = 0; k < st.beatCount; k++) {
            int bi = (st.beatHead - st.beatCount + k + NBEAT) % NBEAT;
            const struct beat *B = &st.beats[bi];
            float t = (-(float)(int32_t)(endIdx - B->idx) + B->frac) / FS;

            if (t >= g0t && t <= 0) {
                beats++;
                if (B->good) {
                    sel[nsel++] = bi;
                    irOk = irOk && B->ir_ok;
                } else {
                    bad++;
                }
            }
        }
        T->beats = (uint8_t)beats;
        T->bad = (uint8_t)bad;
        irOk = irOk && nsel > 0;

        if (nsel >= MIN_BEATS && bad <= MAX_BAD_FRAC * beats) {
            for (int s = 0; s < 5; s++) {
                if ((s == RESP_RIIV_IR || s == RESP_RIAV_IR) && !irOk) {
                    continue;
                }
                float *x = series[0];
                int j = 0;

                for (int i = 0; i < WIN; i++) {
                    float tg = g0t + (float)i / RS_HZ;
#define BT(m) ((-(float)(int32_t)(endIdx - st.beats[sel[m]].idx) + st.beats[sel[m]].frac) / FS)
                    while (j < nsel - 1 && BT(j + 1) <= tg) {
                        j++;
                    }
                    if (tg <= BT(0)) {
                        x[i] = st.beats[sel[0]].v[s];
                    } else if (j >= nsel - 1) {
                        x[i] = st.beats[sel[nsel - 1]].v[s];
                    } else {
                        float ta = BT(j), tb = BT(j + 1);
                        float va = st.beats[sel[j]].v[s], vb = st.beats[sel[j + 1]].v[s];

                        x[i] = va + (vb - va) * (tg - ta) / (tb - ta);
                    }
#undef BT
                }
                series_estimate(T, s, 1);
            }
        }
        if (st.imuCount >= WIN) {
            for (int which = 0; which < 2; which++) {
                const bool *ok = which ? st.gyrOk : st.accOk;
                float (*rings)[WIN] = which ? st.gyr : st.acc;
                bool all = true;

                for (int i = 0; i < WIN; i++) {
                    all = all && ok[i];
                }
                if (!all) {
                    continue;
                }
                for (int a = 0; a < 3; a++) {
                    for (int i = 0; i < WIN; i++) {
                        series[a][i] = rings[a][(st.imuHead + i) % WIN];
                    }
                }
                series_estimate(T, which ? RESP_GYR : RESP_ACC, 3);
            }
        }

        if (beats - bad < MIN_BEATS) {
            T->reason = RESP_FEW_BEATS;
        } else if (bad > MAX_BAD_FRAC * beats) {
            T->reason = RESP_IRREGULAR;
        } else if (T->moving_sec > MOVE_MAX_SEC) {
            T->reason = RESP_MOVING;
        } else {
            float cand[RESP_NSERIES];
            int candS[RESP_NSERIES], nc = 0;

            for (int s = 0; s < RESP_NSERIES; s++) {
                if (T->has_rr[s] && T->q[s] >= Q_MIN) {
                    candS[nc] = s;
                    cand[nc++] = T->rr[s];
                }
            }
            float m = nc >= 2 ? median(cand, nc) : 0;
            float w = 0, sum = 0;
            int agree = 0;

            for (int i = 0; i < nc; i++) {
                if (fabsf(cand[i] - m) <= AGREE) {
                    agree++;
                }
            }
            if (agree < 2) {
                T->reason = RESP_DISAGREE;
            } else {
                for (int i = 0; i < nc; i++) {
                    if (fabsf(cand[i] - m) <= AGREE) {
                        int s = candS[i];

                        T->used_mask |= 1u << s;
                        w += T->q[s];
                        sum += T->q[s] * T->rr[s];
                    }
                }
                T->fused = sum / w;
                T->valid = true;
                T->reason = RESP_OK;
            }
        }
    }
    int32_t tk = (int32_t)st.ticks - 1;

    if (T->valid) {
        st.pubValid = true;
        st.pub = T->fused;
        st.lastValidTick = tk;
    } else if (tk - st.lastValidTick > HOLD_SEC) {
        st.pubValid = false;
    }
    T->published_valid = st.pubValid;
    T->published = st.pub;
}

bool resp_add_sample(float ppg, const float *slot2, const float *acc, const float *gyr,
                     struct resp_status *out)
{
    if (!st.started) {
        st.started = true;
        st.g0 = ppg;
        st.ir0 = slot2 != NULL ? *slot2 : 0;
    }
    unsigned i = st.n % RING;

    st.ringY[i] = -bp_step(&st.bpG, ppg - st.g0);
    st.ringG[i] = ppg;
    st.ringIr[i] = slot2 != NULL ? *slot2 : 0;
    st.ringIrF[i] = bp_step(&st.bpIr, slot2 != NULL ? *slot2 - st.ir0 : 0);
    st.ringSlot2[i] = slot2 != NULL;
    if (st.n >= 2 * LA) {
        candidate(st.n - LA);
    }
    imu_sample(acc, gyr);
    st.n++;
    if (st.n % TICK) {
        return false;
    }
    tick(out);
    return true;
}

bool resp_latest(float *rr)
{
    if (!st.pubValid) {
        return false;
    }
    *rr = st.pub;
    return true;
}

const char *resp_reason_name(enum resp_reason r)
{
    static const char *const names[] = {
        "ok", "warming", "few-beats", "irregular", "moving", "disagree",
    };

    return (unsigned)r < sizeof(names) / sizeof(names[0]) ? names[r] : "?";
}
