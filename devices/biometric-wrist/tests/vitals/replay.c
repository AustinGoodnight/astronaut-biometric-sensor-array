/* Replays a vitals CSV through the firmware's C algorithms (src/vitals/resp.c and
 * ectemp.c in tools/bringup/zephyr-poc-app) on a PC, printing the same lines as
 * replay.js so compare.js can diff the two.
 *
 *   ./build/replay rec.csv > c.txt
 *
 * Reads the CSV exactly as csv.js does: columns by header name, ppg (or legacy ir)
 * required, slot2 (or red) treated as off if it equals ppg on every row. */

#include <ctype.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "ectemp.h"
#include "resp.h"

#define MAXCOL 32

struct row {
    float ppg, slot2;
    bool hasS2, hasAcc, hasGyr, hrSet;
    float acc[3], gyr[3], hr;
};

static int col(char **head, int n, const char *a, const char *b)
{
    for (int i = 0; i < n; i++) {
        if (strcmp(head[i], a) == 0 || (b && strcmp(head[i], b) == 0)) {
            return i;
        }
    }
    return -1;
}

/* Split in place on commas; returns the field count. Keeps empty fields. */
static int split(char *s, char **f)
{
    int n = 0;

    f[n++] = s;
    for (; *s && n < MAXCOL; s++) {
        if (*s == ',') {
            *s = 0;
            f[n++] = s + 1;
        } else if (*s == '\r' || *s == '\n') {
            *s = 0;
            break;
        }
    }
    return n;
}

static bool num(char **f, int nf, int i, float *out)
{
    if (i < 0 || i >= nf) {
        return false;
    }
    char *s = f[i];

    while (isspace((unsigned char)*s)) {
        s++;
    }
    if (!*s) {
        return false;
    }
    char *end;
    double v = strtod(s, &end);

    if (end == s || !isfinite(v)) {
        return false;
    }
    *out = (float)v;
    return true;
}

int main(int argc, char **argv)
{
    if (argc < 2) {
        fprintf(stderr, "usage: %s rec.csv\n", argv[0]);
        return 2;
    }
    FILE *fp = fopen(argv[1], "r");

    if (!fp) {
        perror(argv[1]);
        return 2;
    }
    static char line[4096];
    char *head[MAXCOL], *f[MAXCOL];

    if (!fgets(line, sizeof(line), fp)) {
        return 2;
    }
    int nh = split(line, head);

    for (int i = 0; i < nh; i++) {
        for (char *p = head[i]; *p; p++) {
            *p = (char)tolower((unsigned char)*p);
        }
        while (*head[i] == ' ') {
            head[i]++;
        }
    }
    int iP = col(head, nh, "ppg", "ir"), iS = col(head, nh, "slot2", "red");
    int iA[3] = {col(head, nh, "ax", NULL), col(head, nh, "ay", NULL), col(head, nh, "az", NULL)};
    int iG[3] = {col(head, nh, "gx", NULL), col(head, nh, "gy", NULL), col(head, nh, "gz", NULL)};
    int iHr = col(head, nh, "hr", NULL);

    if (iP < 0) {
        fprintf(stderr, "no ppg (or ir) column\n");
        return 2;
    }

    size_t cap = 1 << 16, n = 0;
    struct row *rows = malloc(cap * sizeof(*rows));
    bool slot2Differs = false;

    while (fgets(line, sizeof(line), fp)) {
        int nf = split(line, f);
        struct row r = {0};

        if (!num(f, nf, iP, &r.ppg)) {
            continue;
        }
        r.hasS2 = num(f, nf, iS, &r.slot2);
        if (r.hasS2 && r.slot2 != r.ppg) {
            slot2Differs = true;
        }
        r.hasAcc = iA[0] >= 0 && num(f, nf, iA[0], &r.acc[0]) && num(f, nf, iA[1], &r.acc[1]) &&
                   num(f, nf, iA[2], &r.acc[2]);
        r.hasGyr = iG[0] >= 0 && num(f, nf, iG[0], &r.gyr[0]) && num(f, nf, iG[1], &r.gyr[1]) &&
                   num(f, nf, iG[2], &r.gyr[2]);
        if (iHr >= 0 && iHr < nf) {
            const char *s = f[iHr];

            while (isspace((unsigned char)*s)) {
                s++;
            }
            r.hrSet = *s != 0;
            if (!num(f, nf, iHr, &r.hr) || !(r.hr > 0)) {
                r.hr = 0;
            }
        }
        if (n == cap) {
            cap *= 2;
            rows = realloc(rows, cap * sizeof(*rows));
        }
        rows[n++] = r;
    }
    fclose(fp);

    resp_reset();
    ectemp_reset();
    for (size_t i = 0; i < n; i++) {
        const struct row *r = &rows[i];
        struct resp_status T;
        struct ectemp_minute M;
        bool s2 = slot2Differs && r->hasS2;

        if (resp_add_sample(r->ppg, s2 ? &r->slot2 : NULL, r->hasAcc ? r->acc : NULL,
                            r->hasGyr ? r->gyr : NULL, &T)) {
            printf("r %zu ", (i + 1) / RESP_FS);
            if (T.valid) {
                printf("%.2f", T.fused);
            } else {
                printf("-");
            }
            printf(" %d ", (int)T.reason);
            if (T.published_valid) {
                printf("%.2f", T.published);
            } else {
                printf("-");
            }
            for (int s = 0; s < RESP_NSERIES; s++) {
                if (T.has_rr[s]) {
                    printf(" %.2f", T.rr[s]);
                } else {
                    printf(" -");
                }
            }
            printf("\n");
        }
        if (r->hrSet && ectemp_add_second(r->hr > 0, r->hr, &M)) {
            printf("e %u %.3f ", (unsigned)M.minute, M.ct);
            if (M.has_psi) {
                printf("%.2f\n", M.psi);
            } else {
                printf("-\n");
            }
        }
    }
    free(rows);
    return 0;
}
