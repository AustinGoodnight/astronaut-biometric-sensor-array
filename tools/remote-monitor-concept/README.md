# remote-monitor-concept

A design concept for the remote-monitoring app. Every page runs on simulated
data; nothing connects to a board yet. Plain HTML, CSS and JS with no build
step.

Serve the folder instead of opening the files directly. The pages load
`shared.js` and `shared.css`, which browsers block from `file://`:

```bash
python3 -m http.server 8765 --directory tools/remote-monitor-concept
```

Then open http://localhost:8765.

## Pages

| Page | File | What it's for |
|---|---|---|
| Live | `index.html` | The walk in progress. Map on the left; on the right, four views of the same cards: Overview, Biometric, Environment (the suit team's board) and Devices |
| History | `history.html` | List of past walks; each opens a summary (time in zone, alerts) and a replay with a scrubber that moves the map and every graph together |
| Coverage | `coverage.html` | RF signal from every walk, averaged in 50 m squares on the map, plus signal against distance |
| Settings | `settings.html` | Range limits, alert delay, stale and lost timeouts, number font |
| Dev: Diagnostics | `diagnostics.html` | Raw sensor data over a direct Bluetooth or USB link. Puts the board into a diagnostic mode that stops RF packets, so it can't run during a walk |
| Dev: Components | `components.html` | The building blocks on their own |

`index.html` → End walk opens the History summary for the latest walk.

## Live overview

The Overview view is meant to fit a laptop screen without scrolling:

- **Top box:** the strain score on the left and a one-line condition on the
  right, plus walk time. The condition line names the worst reading, or a
  lost board.
- **Grouped cards:** heart and breathing; heat (core, skin, sweat); suit air
  (CO2, O2, air temp, humidity, particulates). Each card's pill shows its
  worst reading, and a stale reading greys out on its own.
- **Movement:** distance from base, walked,
  steps, climbed, and distance per 5 minutes.
- **Link and boards** sits at the bottom: signal, then each board's last
  packet, packet loss and battery. It gets a red outline when a board drops.

The Biometric and Environment views use the same groups as wide cards, each
with a gauge, a trend and the related readings beside it, and also fit
without scrolling:

- **Biometric:** heart and breathing (heart rate trend), heat (core temp
  trend, skin, sweat), and movement.
- **Environment:** breathing air (CO2 trend, O2), comfort (air temp and vent
  loop, humidity, particulates).

The Devices view keeps a full card per board.

Every view ends with the same joined pair, Movement and Link and boards, so
position and link health are always on screen.

The strain score is the Physiological Strain Index (Moran et al., 1998): 0 to
10, half from heart rate rise and half from core temp rise above resting
values, which are set in Settings. The top box also shows which half is
driving it ("effort" or "heat").

## Two boards, one RF link

The suit team's environment board (O2, CO2, suit air temperature, humidity,
particulates) shares our RF link. Live treats it as a second device:

- Each board has its own last-packet time, packet loss and battery. If one
  board goes quiet, only its cards grey out.
- Until the suit board's first packet arrives, its cards are replaced by a
  "not seen yet" card, so the page works with our board alone.
- The Devices view shows a card per board (plus the base station) with a
  drawing, battery, firmware, signal, and every sensor's state.

History and Coverage include the suit board too. In the simulated walks it
joins from walk 11, so older walks show "No suit board on this walk". History
graphs each board's metrics with that board's own lost-packet gaps, and alerts
name which board dropped. Coverage has a wrist/suit switch, since each board
has its own signal on the shared link.

The suit board's sensor list, parts and ranges come from their project brief
and are guesses until confirmed with that team.

## Missing data

Live tells two failures apart:

- **Sensor stale:** packets still arrive, but one sensor says its reading
  isn't fresh. Only that card greys out.
- **Link lost:** no packets at all. Every card greys out, the headline counts
  up, and the map shows the last known position.

Use the Sim menu in Live's top bar to see each one, per board. History shows the same split
on its graphs: a plain tint where a sensor was stale, hatching where no
packets arrived.

The real packet doesn't carry per-sensor freshness flags, a sequence number
or battery level yet. This concept only shows how the UI would use them.

## Code

- `shared.js`: settings and ranges (saved in `localStorage`), nav, gauge,
  trend, linear meter, dot matrix, joined cards, terrain and map drawing, and
  the simulated walks used by History and Coverage.
- `shared.css`: colour tokens, type, cards, pills, gauge and trend styles.

Text is sentence case only; nothing is set in all caps.

## Ranges

Good, watch and alert bands default to `DEFAULT_RANGES` in `shared.js` and
can be changed on the Settings page. They are placeholders. Set them from
the mission's medical limits before this becomes the real app.
