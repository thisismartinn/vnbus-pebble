# TimBus VN — on-device demo (PebbleOpenNav-style layout)

A buildable demo of the simplified UI: C watchapp, hardcoded demo data from a live
TimBus capture (15 Dec 2026), PKJS heartbeat stub. All seven platforms build
(aplite/basalt/chalk/diorite/emery/flint/gabbro); emulator-verified screenshots are in
`../screenshots-native/`.

## Build

```bash
pebble build                      # -> build/timbus-watch.pbw (all platforms)
```

## Try it in the emulator

```bash
pebble install --emulator emery --pypkjs build/timbus-watch.pbw
pebble screenshot --emulator emery shot.png
pebble emu-button --emulator emery click select   # START -> STOPS -> BUS -> ARRIVED -> NO-LIVE -> END ...
```

Buttons: UP/DOWN choose stop (stops screen) or cycle buses (bus screen);
SELECT advances (start/stops) and cycles demo states on the bus screen
(live → arrived → no-live → end); BACK goes back one step;
long-SELECT on the bus screen pins/unpins the current route as "my bus" (persisted);
long-DOWN toggles light/dark theme.

## Put it on a real Pebble

1. Copy `build/timbus-watch.pbw` to your phone.
2. Open it with the Pebble app (same flow as PebbleOpenNav's install step 4) and install.
3. Open "TimBus VN" from the watch launcher.

No phone-side setup is needed for the demo (data is built in). The real version replaces
the hardcoded table in `src/c/timbus-watch.c` with GPS + TimBus polling via the HTTPS
proxy (see `../FEASIBILITY.md` §2), and the ASCII Vietnamese strings with the team's own
Vietnamese font pack.

## Notes from device rendering

- The bundled Renaissance cuts lack compound-tone Vietnamese glyphs (rendered as boxes)
  — demo strings are therefore ASCII Vietnamese until the Vietnamese pack is installed.
- Layout constants and colours follow the upstream PebbleOpenNav `WATCH_LAYOUT.md` v4
  (see `../docs/REFERENCES.md`; that repo is not vendored here).
  Fonts are Renaissance throughout (canonical Pebble sizes 14/18/24) with Montserrat Black
  for the hero minutes (42 large / 30 small), `#0055AA` steel-blue accent. Font binaries
  live in `resources/fonts/` and are loaded as custom fonts (`package.json` → `font`
  resources); there are no system-font references in the C code.
