# spectral-hr

One web page ([index.html](index.html)) for the spectral heart-rate tracker
from [zephyr-poc-app](../bringup/zephyr-poc-app)
([spectral_hr.c](../bringup/zephyr-poc-app/src/max/spectral_hr.c)) on its own.
The main view is the heart rate over time on the left and the FFT on the right:
the power spectrum of the last 8 s, before and after motion notching, with the
tracker's choice marked. Below that are the last 60 s as a spectrogram with the
tracked path, and the accelerometer spectrum that decides what gets notched.

Click the heart-rate chart, or use **Inspect second**, to look at the
spectrum of any earlier second.

It's published on GitHub Pages at `/spectral-hr/` (see
[.github/workflows/pages.yml](../../.github/workflows/pages.yml)). To run it
locally, serve this folder over http (`python3 -m http.server`) and open
`http://localhost:8000`. Web Serial only works over https or on localhost.

## Inputs

These work the same as in [hr-algo-compare](../hr-algo-compare):

- **Connect USB** (Chrome or Edge): connects to the board in bench mode
  (`raw,` / `mc,` / `status:` lines). Motion removal needs the
  accelerometer, so it only works with the Sense build. The board's own
  spectral number from its status line is drawn as a dashed line.
- **Load CSV**: loads a recording with an `ir` column at 100 Hz, plus optional
  `ax,ay,az` in m/s². You can also pass `?csv=<url>` to load one when the
  page opens.
- **Save CSV**: saves everything received as `ir,red,ax,ay,az`.

## Keeping it in sync with the firmware

The block between `BEGIN-ALGO` and `END-ALGO` is copied from
hr-algo-compare's port of `spectral_hr.c`. If you change the algorithm, update
the firmware, hr-algo-compare and this page together. With a live board,
**Board reports** shows "page − board", which should read 0 once both have
been running for about 10 s.
