# vitals-algo

A web page ([index.html](index.html)) for testing the wrist's derived vitals:

- **Respiration rate** from the PPG (and IMU on the XIAO Sense)
- **Estimated core temperature** (ECTemp) and the **Physiological Strain Index** (PSI),
  from heart rate

It runs the same algorithms as the
[zephyr-poc-app](../bringup/zephyr-poc-app) firmware on the samples the board
streams, and draws the board's own numbers dashed next to the page's. The algorithms are
in [vitals.js](vitals.js), the reference version of the firmware's
[src/vitals/](../bringup/zephyr-poc-app/src/vitals). The file describes every step and
cites the papers.

It's published on GitHub Pages at `/vitals/`. Locally, serve this folder over http
(`python3 -m http.server`) and open `http://localhost:8000`. Web Serial needs https or
localhost.

## Inputs

- **Connect USB** (Chrome or Edge): the zephyr-poc-app board, using the same bench
  protocol as the HR pages (see [bench.h](../bringup/zephyr-poc-app/src/max/bench.h)).
  Flash the current firmware: older builds don't send the gyro, the skin readings or
  the board's respiration and core-temperature numbers.
- **Load CSV**: a recording saved by this page. Recordings from the HR pages also load
  (`ir` column). They have no heart-rate column, so the page can't compute core
  temperature from them. `?csv=<url>` loads one when the page opens.

## Recording a session

1. Connect, then wait 32 s with the wrist still before respiration appears.
2. Type a marker (for example `paced 10/min`, `stairs start`, `oral 37.2`) and press
   **Mark** (or Enter) at each change. Markers are saved in the CSV and drawn on every
   chart.
3. **New baseline** restarts the PSI baseline on the page and the board (bench command
   `B`). Press it at the start of the resting period.
4. **Save CSV** writes every sample as
   `ppg,slot2,ax,ay,az,gx,gy,gz,hr,skin_temp,skin_res,marker`. The `hr`, skin and marker
   columns are filled only on the rows where that reading arrived.

Suggested protocols:

- **Respiration, paced:** seated and still, breathe to a metronome at 6, 10, 15 and 20
  breaths/min, 2 minutes each, with a marker at each change. Then 2 minutes of normal
  breathing while someone counts.
- **Respiration, motion:** walk or move the arm for a minute. The reading should go to
  `--` (wrist moving), not to a wrong number.
- **Core temperature trend:** 10 minutes of rest (press New baseline at the start), then
  20-30 minutes on a bike or stairs, then recovery. Take an oral or tympanic reading
  before and after and enter it as a marker. Those references check the trend only. A
  temperature pill is the only real accuracy reference.

## What the page shows

- **Respiration over time:** the fused estimate (solid), the board's published value
  (dashed), each series' own estimate (grey dots, shown only for series clean enough to
  be candidates), and grey bands where the wrist was moving.
- **Each series:** for the inspected second (click the chart), each series' rate,
  quality (the share of 5-40/min power in its peak), and whether it went into the fused
  value.
- **Core temperature:** the page's estimate with ±1 sd, and the board's estimate.
- **PSI:** shaded from "high" (7) upward.

## Testing

[devices/biometric-wrist/tests/vitals](../../devices/biometric-wrist/tests/vitals) replays
a CSV through both vitals.js and the firmware's C, and fails if they differ. Run it on
every recording you rely on: `make compare CSV=rec.csv`.
