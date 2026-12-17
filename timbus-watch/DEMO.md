# TimBus VN — on-device watchapp demo (all 7 Pebble platforms)

A buildable demo of the sharp 90° (zero rounded corners) 3-zone UI: C watchapp with
hardcoded live TimBus capture data (15 Dec 2026) and a PKJS heartbeat stub. Runs as a
**single standalone `.pbw`** inside the official Pebble mobile app (no separate iOS/Android
companion app). Builds for all seven platforms: `aplite`, `basalt`, `chalk`, `diorite`,
`emery`, `flint`, `gabbro`.

## Build

```bash
pebble build                      # -> build/timbus-watch.pbw (all 7 platforms)
```

## Try it in the emulator

```bash
pebble install --emulator emery --pypkjs build/timbus-watch.pbw
pebble screenshot --emulator emery shot.png
pebble emu-button --emulator emery click select   # STOPS -> BUS -> STALE -> ARRIVED -> NO-LIVE -> END
```

## Button map (demo)

- **Opens directly on `STOPS`** (no 6-second blocking splash).
- **STOPS:** `UP`/`DOWN` select stop · `SELECT` open stop → `BUS` · `Long-SELECT` inspect Locating card · `BACK` exits watchapp cleanly.
- **BUS:** `UP`/`DOWN` cycle buses at the stop (stays active even when a route is pinned) · `SELECT` cycles demo states (`live → stale → arrived → no-live → end`; production: Force Refresh) · `Long-SELECT` pins/unpins current route as "my bus" (persisted in watch flash, 100 ms pulse, visible square pin glyph) · `BACK` returns to `STOPS`.
- **Any screen:** `Long-DOWN` toggles Light / Dark theme (production: auto sunrise/sunset from built-in `weather/location` plugin).

## Put it on a real Pebble

1. Build `build/timbus-watch.pbw` (or copy the prebuilt bundle) to your phone.
2. Open it with the official Pebble app (iOS or Android) to sideload.
3. Open **TimBus VN** from the launcher (or bind it to a Watchface Quick Launch button).

## Device & SDK notes

- **Zero rounded corners:** route chips, stale badges (`[Cu 2p]`), pagination pips, dividers, and the thick-stroke bus icon all use sharp `GCornerNone` geometry.
- **Round safe area:** both `gabbro` (`260×260`) and `chalk` (`180×180`) use two-line top caps (`y=16/36` and `y=12/27`) and per-row circular chord insets (`round_inset()`); `chalk` uses a 4-row scrolling Stops viewport so nothing clips the bezel.
- **Aplite 24 KB RAM budget:** fonts in `package.json` are filtered via `targetPlatforms` (4 fonts on small watches, 5 on `emery`/`gabbro`), and Aplite uses `app_message_open(128, 64)`.
- **C AppGlance:** on exit from a live bus, `app_glance_reload()` registers a live `{time_until(eta)}` countdown slice in the Pebble launcher (Basalt/Chalk/Diorite/Emery/Flint/Gabbro).
- **Fonts & Vietnamese:** bundled Renaissance (`14/18/24`) + Montserrat Black (`42/30`) custom fonts use ASCII placeholders until the Vietnamese font pack replaces them 1:1.
