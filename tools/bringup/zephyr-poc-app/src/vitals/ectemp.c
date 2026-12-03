/* ECTemp core temperature and PSI. See ectemp.h and tools/vitals-algo/vitals.js. */

#include "ectemp.h"

#include <string.h>

/* Buller et al. 2013. The variances are per one-minute step. */
#define CT_START       37.1f
#define V_START        0.0f
#define GAMMA          (0.022f * 0.022f)     /* process variance */
#define SIGMA          (18.88f * 18.88f)     /* heart-rate observation variance */
#define B0             (-7887.1f)
#define B1             384.4286f
#define B2             (-4.5714f)
#define CT_MIN         35.0f
#define CT_MAX         42.0f                 /* HR(CT) turns over at 42.05 C */
#define MIN_VALID_SEC  30
#define BASE_MIN       3
#define PSI_CT_MAX     39.5f
#define PSI_HR_MAX     180.0f

static struct {
    float ct, v;
    int secs, validSecs;
    float hrSum;
    uint32_t minutes;
    int baseN;
    float baseHr;
    bool haveBase;
    float hr0, ct0;
    bool haveLast;
    struct ectemp_minute last;
} st;

void ectemp_reset_baseline(void)
{
    st.baseN = 0;
    st.baseHr = 0;
    st.haveBase = false;
    st.hr0 = st.ct0 = 0;
}

void ectemp_reset(void)
{
    memset(&st, 0, sizeof(st));
    st.ct = CT_START;
    st.v = V_START;
    ectemp_reset_baseline();
}

float ectemp_hr_at(float ct)
{
    return B2 * ct * ct + B1 * ct + B0;
}

bool ectemp_add_second(bool has_hr, float hr, struct ectemp_minute *out)
{
    st.secs++;
    if (has_hr && hr > 0) {
        st.validSecs++;
        st.hrSum += hr;
    }
    if (st.secs < 60) {
        return false;
    }

    struct ectemp_minute M = {.minute = ++st.minutes};

    /* predict: core temperature carries over, its uncertainty grows */
    st.v += GAMMA;
    if (st.validSecs >= MIN_VALID_SEC) {
        float h = st.hrSum / st.validSecs;
        float c = 2 * B2 * st.ct + B1;                 /* slope of HR(CT) here */
        float k = st.v * c / (c * c * st.v + SIGMA);

        st.ct += k * (h - ectemp_hr_at(st.ct));
        st.v *= 1 - k * c;
        st.ct = st.ct < CT_MIN ? CT_MIN : st.ct > CT_MAX ? CT_MAX : st.ct;
        M.has_hr = true;
        M.hr = h;
        if (!st.haveBase) {
            st.baseHr += h;
            if (++st.baseN >= BASE_MIN) {
                st.hr0 = st.baseHr / st.baseN;
                st.ct0 = st.ct;
                st.haveBase = true;
            }
        } else if (st.hr0 < PSI_HR_MAX && st.ct0 < PSI_CT_MAX) {
            float psi = 5 * (st.ct - st.ct0) / (PSI_CT_MAX - st.ct0) +
                        5 * (h - st.hr0) / (PSI_HR_MAX - st.hr0);

            M.has_psi = true;
            M.psi = psi > 0 ? psi : 0;
        }
    }
    M.ct = st.ct;
    M.v = st.v;
    M.has_baseline = st.haveBase;
    M.hr0 = st.hr0;
    M.ct0 = st.ct0;
    st.secs = st.validSecs = 0;
    st.hrSum = 0;
    st.last = M;
    st.haveLast = true;
    *out = M;
    return true;
}

bool ectemp_latest(struct ectemp_minute *out)
{
    if (!st.haveLast) {
        return false;
    }
    *out = st.last;
    return true;
}
