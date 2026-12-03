/* Unit tests for src/vitals/ectemp.c (ECTemp core temperature and PSI). No hardware.
 *
 *   make test     (or ./build/test_ectemp)
 */

#include <math.h>
#include <stdio.h>

#include "ectemp.h"

static int failures;

#define CHECK(cond, ...)                                                                  \
    do {                                                                                  \
        if (!(cond)) {                                                                    \
            failures++;                                                                   \
            printf("FAIL %s:%d: ", __FILE__, __LINE__);                                   \
            printf(__VA_ARGS__);                                                          \
            printf("\n");                                                                 \
        }                                                                                 \
    } while (0)

/* Run `minutes` minutes at a steady heart rate; returns the last minute. */
static struct ectemp_minute run(float hr, int minutes)
{
    struct ectemp_minute M = {0};

    for (int m = 0; m < minutes; m++) {
        for (int s = 0; s < 60; s++) {
            ectemp_add_second(hr > 0, hr, &M);
        }
    }
    return M;
}

static void test_curve(void)
{
    /* The observation curve: published constants give these. */
    CHECK(fabsf(ectemp_hr_at(37.0f) - 78.6f) < 0.2f, "HR(37.0) = %.2f, want ~78.6", ectemp_hr_at(37.0f));
    CHECK(fabsf(ectemp_hr_at(39.5f) - 165.2f) < 0.3f, "HR(39.5) = %.2f, want ~165.2", ectemp_hr_at(39.5f));
    /* rising across the whole physiological range */
    for (float ct = 35.0f; ct < 41.9f; ct += 0.1f) {
        CHECK(ectemp_hr_at(ct + 0.1f) > ectemp_hr_at(ct), "HR(CT) not rising at %.1f", ct);
    }
}

static void test_start_and_minutes(void)
{
    struct ectemp_minute M;

    ectemp_reset();
    CHECK(!ectemp_latest(&M), "latest before the first minute");
    for (int s = 0; s < 59; s++) {
        CHECK(!ectemp_add_second(true, 80, &M), "minute ended early at second %d", s + 1);
    }
    CHECK(ectemp_add_second(true, 80, &M), "no result after 60 s");
    CHECK(M.minute == 1 && M.has_hr && fabsf(M.hr - 80) < 1e-3f, "minute 1: %u %d %.2f", (unsigned)M.minute, M.has_hr, M.hr);
    /* starts at 37.1 with zero variance, so the first minute barely moves it */
    CHECK(fabsf(M.ct - 37.1f) < 0.01f, "first minute CT %.3f, want ~37.1", M.ct);
}

static void test_steady_rest(void)
{
    /* At a steady 60 bpm the curve says ~36.6 C; the filter only gets there slowly, so run long. */
    ectemp_reset();
    struct ectemp_minute M = run(60, 600);

    CHECK(fabsf(M.ct - 36.6f) < 0.1f, "steady 60 bpm settles at %.3f, want ~36.6", M.ct);
    CHECK(M.v > 0 && M.v < 0.05f, "variance %.4f should settle small and positive", M.v);
}

static void test_exercise_step(void)
{
    /* 70 -> 150 bpm: CT rises gradually over tens of minutes, never jumps. */
    ectemp_reset();
    struct ectemp_minute M = run(70, 10);
    float prev = M.ct, at10 = 0;

    for (int m = 1; m <= 40; m++) {
        M = run(150, 1);
        CHECK(M.ct >= prev - 1e-4f, "CT fell during exercise at minute %d", m);
        CHECK(M.ct - prev < 0.15f, "CT jumped %.3f C in one minute", M.ct - prev);
        prev = M.ct;
        if (m == 10) {
            at10 = M.ct;
        }
    }
    CHECK(at10 > 37.3f && at10 < 38.5f, "after 10 min at 150 bpm CT %.2f", at10);
    CHECK(M.ct > at10 && M.ct < 39.6f, "after 40 min at 150 bpm CT %.2f (curve: ~39.2 at 150)", M.ct);
}

static void test_missing_hr(void)
{
    /* A minute with < 30 s of heart rate only predicts: CT unchanged, variance grows. */
    ectemp_reset();
    struct ectemp_minute a = run(90, 5), b;

    for (int s = 0; s < 60; s++) {
        ectemp_add_second(s < 29, 200, &b);    /* 29 s of a wild value: must be ignored */
    }
    CHECK(!b.has_hr, "29 s of HR counted as a minute");
    CHECK(fabsf(b.ct - a.ct) < 1e-6f, "CT moved without HR: %.4f -> %.4f", a.ct, b.ct);
    CHECK(b.v > a.v, "variance didn't grow without HR");
}

static void test_psi(void)
{
    struct ectemp_minute M;

    ectemp_reset();
    M = run(70, 2);
    CHECK(!M.has_baseline && !M.has_psi, "baseline before 3 minutes");
    M = run(70, 1);
    CHECK(M.has_baseline && fabsf(M.hr0 - 70) < 1e-3f, "baseline after 3 min: %d %.2f", M.has_baseline, M.hr0);
    CHECK(!M.has_psi, "PSI on the baseline minute");
    M = run(70, 1);
    CHECK(M.has_psi && M.psi < 0.3f, "PSI at rest %.2f, want ~0", M.psi);
    /* HR at 180 alone is 5 points; CT term on top */
    M = run(180, 1);
    CHECK(M.has_psi && M.psi >= 5.0f && M.psi < 6.0f, "PSI after a minute at 180: %.2f", M.psi);
    /* below baseline clamps at 0 */
    M = run(50, 1);
    CHECK(M.has_psi && M.psi >= 0, "PSI negative: %.2f", M.psi);
    /* baseline reset: no PSI for the next 3 minutes, new HR0 */
    ectemp_reset_baseline();
    M = run(90, 3);
    CHECK(M.has_baseline && fabsf(M.hr0 - 90) < 1e-3f && !M.has_psi, "re-baseline: %d %.2f", M.has_baseline, M.hr0);
}

int main(void)
{
    test_curve();
    test_start_and_minutes();
    test_steady_rest();
    test_exercise_step();
    test_missing_hr();
    test_psi();
    if (failures) {
        printf("test_ectemp: %d failure(s)\n", failures);
        return 1;
    }
    printf("test_ectemp: all passed\n");
    return 0;
}
