#ifndef RESP_H
#define RESP_H

/* Respiration rate from the wrist PPG (and IMU, when there is one).
 *
 * Breathing modulates the PPG three ways (Karlen et al. 2013, IEEE TBME 60(7)):
 *   RIIV  baseline intensity    RIAV  pulse amplitude    RIFV  beat timing (RSA)
 * Beats are found on slot 1; RIIV/RIAV are also taken from slot 2 when it's lit. The IMU
 * adds the arm's tiny breathing movement (accelerometer, gyroscope). Once a second each
 * series over the last 32 s gives its strongest frequency in 5-40 breaths/min and a
 * quality score; the clean ones that agree are averaged. No reading while the wrist
 * moves, or with too few / too irregular beats.
 *
 * Reference implementation and the description of every step:
 * tools/vitals-algo/vitals.js (makeResp). The two are compared sample-for-sample by
 * devices/biometric-wrist/tests/vitals/. Plain C, no Zephyr, so it builds on a PC too. */

#include <stdbool.h>
#include <stdint.h>

#define RESP_FS        100   /* input sample rate (Hz) */
#define RESP_NSERIES   7

/* Series order (same as vitals.js SERIES) */
enum {
    RESP_RIIV_G, RESP_RIAV_G, RESP_RIFV, RESP_RIIV_IR, RESP_RIAV_IR, RESP_ACC, RESP_GYR,
};

enum resp_reason {
    RESP_OK, RESP_WARMING, RESP_FEW_BEATS, RESP_IRREGULAR, RESP_MOVING, RESP_DISAGREE,
};

struct resp_status {
    bool valid;                     /* this second's fused estimate is good */
    float fused;                    /* breaths/min (when valid) */
    enum resp_reason reason;
    bool published_valid;           /* what goes out: the last good estimate, held 10 s */
    float published;
    bool has_rr[RESP_NSERIES];      /* each series' own estimate */
    float rr[RESP_NSERIES];
    float q[RESP_NSERIES];          /* share of band power in its peak, 0-1 */
    uint8_t used_mask;              /* bit per series that went into the fused value */
    uint8_t beats, bad;             /* beats in the 32 s window, and how many were artifacts */
    uint8_t moving_sec;             /* seconds of the last 32 with the wrist moving */
    bool moving;                    /* this second */
};

/* Forget everything (new session). */
void resp_reset(void);

/* One 100 Hz sample. slot2 is NULL when slot 2 is off; acc (m/s^2) and gyr (rad/s) are
 * [x,y,z] or NULL. Returns true once a second (every 100 calls) with *out filled. */
bool resp_add_sample(float ppg, const float *slot2, const float *acc, const float *gyr,
                     struct resp_status *out);

/* The published rate (breaths/min); false if there is none. */
bool resp_latest(float *rr);

const char *resp_reason_name(enum resp_reason r);

#endif /* RESP_H */
