# vitals tests

Host tests (no hardware) for the wrist's respiration-rate and core-temperature / PSI
algorithms.

The code under test is the firmware's C in
[tools/bringup/zephyr-poc-app/src/vitals](../../../../tools/bringup/zephyr-poc-app/src/vitals)
(until the wrist firmware moves into `devices/biometric-wrist/firmware/`). It's checked
against the page's JavaScript in
[tools/vitals-algo/vitals.js](../../../../tools/vitals-algo/vitals.js).

Needs a C compiler and node.

```sh
make test                  # everything below on a synthetic recording
make compare CSV=rec.csv   # C vs JS on a real recording saved by the vitals page
make clean
```

| File | What it does |
|---|---|
| `test_ectemp.c` | ECTemp / PSI unit tests: the HR(CT) curve, steady rest settling near 36.6 °C, a 70 → 150 bpm step rising gradually, minutes without heart rate, and PSI baseline / reset |
| `gen_synthetic.js` | Writes a 20-minute synthetic recording with known breathing rates (paced 6-20/min, walking, a heart-rate ramp to 150) in the page's CSV format, plus an `rr_true` column |
| `replay.c`, `replay.js` | Run one CSV through the C and the JS and print one line per second (respiration) and per minute (core temperature, PSI) |
| `compare.js` | Fails if C and JS differ by more than float rounding allows, and, on synthetic data, if respiration misses the truth (MAE ≥ 0.5, any error > 2 breaths/min, < 90 % coverage of steady periods, or any reading while walking) |

The synthetic signal is a test signal, not a physiological model, so passing it says
the code does what it's meant to. It doesn't say the method works on a real wrist:
that needs the recording protocols in [tools/vitals-algo](../../../../tools/vitals-algo).

Build output goes in `build/` (ignored).
