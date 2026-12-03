#ifndef ECTEMP_H
#define ECTEMP_H

/* Estimated core temperature from heart rate (ECTemp, Buller et al. 2013, Physiol. Meas.
 * 34:781) and the Physiological Strain Index (Moran et al. 1998).
 *
 * ECTemp is a one-variable Kalman filter run once a minute on that minute's mean heart
 * rate: core temperature carries over with a little process noise, and heart rate is a
 * noisy quadratic function of it. It was validated for exertion and heat strain (about
 * +-0.6 C limits of agreement against a temperature pill); at rest it mostly reads
 * ~37 C. Anything that moves heart rate without heating (stress, dehydration, the
 * cardiovascular changes of spaceflight) moves the estimate too.
 *
 * PSI = 5 (CT - CT0) / (39.5 - CT0) + 5 (HR - HR0) / (180 - HR0), on a 0-10 scale, with
 * CT0 / HR0 from the first 3 minutes that have a heart rate (or after
 * ectemp_reset_baseline()). Since CT comes from HR here, PSI is a standard scale for
 * heart-rate strain, not a third independent measurement.
 *
 * Reference implementation: tools/vitals-algo/vitals.js (makeEctemp). Plain C, no
 * Zephyr, so it builds on a PC for devices/biometric-wrist/tests/vitals/. */

#include <stdbool.h>
#include <stdint.h>

struct ectemp_minute {
    uint32_t minute;       /* minutes since reset, 1-based */
    float ct;              /* core temperature estimate, C */
    float v;               /* its variance, C^2 */
    bool has_hr;           /* the minute had >= 30 s of heart rate, so the filter updated */
    float hr;              /* that minute's mean, bpm */
    bool has_baseline;
    float hr0, ct0;        /* PSI baseline */
    bool has_psi;
    float psi;
};

void ectemp_reset(void);

/* Start a new PSI baseline from the next 3 minutes with a heart rate. */
void ectemp_reset_baseline(void);

/* Once a second with that second's published heart rate (has_hr false = none). Returns
 * true at the end of each minute with *out filled. */
bool ectemp_add_second(bool has_hr, float hr, struct ectemp_minute *out);

/* The last completed minute; false before the first one. */
bool ectemp_latest(struct ectemp_minute *out);

/* The heart rate the model expects at a core temperature. */
float ectemp_hr_at(float ct);

#endif /* ECTEMP_H */
