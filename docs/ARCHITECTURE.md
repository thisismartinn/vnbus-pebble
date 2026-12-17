# Architecture (Single `.pbw` · PebbleOS 4.48+ & Pebble App 2.0+)

## Stack decision: zero separate phone companion app

`vnbus-pebble` ships as a **single standalone `.pbw`** installed directly in the official
Pebble mobile app (iOS & Android) — **no separate native iOS or Android companion app**:

- **Why C watchapp + `plugin.js`/PKJS (not Alloy, not PebbleKit iOS):**
  - Supports all **7 Pebble platforms** (`aplite`, `basalt`, `chalk`, `diorite`, `emery`, `flint`, `gabbro`); Alloy targets only Emery/Gabbro.
  - Core Devices' new Pebble mobile app (`libpebble3`) does **not** support PebbleKit iOS, making PKJS + Pebble Plugins the **only** cross-platform (iOS + Android) path.
- **Why the tiny HTTPS proxy still exists:** Pebble watches have no onboard GPS or Wi-Fi (BLE only), and `timbus.vn` endpoints are HTTP-only (HTTPS returns 404). A ~30-line Cloudflare Worker proxy gives iOS ATS compliance, a single whitelisted domain for Mobile App 2.0 `Internet` permissions, and 15–20 s edge caching.

```text
timbus-watch.pbw  (installed in official Pebble Mobile App 2.0+ — iOS & Android)
├── Watch C binary (all 7 platforms, sharp 90° UI)
│   ├── STOPS + BUS 3-zone UI, local MINUTE_UNIT countdown, persist_* cache
│   ├── C AppGlance (app_glance_reload with live {time_until(eta)} launcher countdown)
│   └── Optional: TouchService tap/swipe + Speaker chime (emery/gabbro), amplitude vibes
├── plugin.js + pebble-js-app.js  (runs inside official Pebble phone app)
│   ├── navigator.geolocation + cached 5,580 stops (localStorage) + haversine sort
│   ├── Adaptive fetch() (15s/30s/60s) -> Cloudflare HTTPS Proxy -> HTTP timbus.vn
│   ├── Local Timeline Pins (Pebble.insertTimelinePin) for background 2p reminders
│   ├── Reads built-in weather/location (daily_sunrise / daily_sunset) -> Auto Dark Mode
│   └── Exposes next-bus source to any Watchface Complication & Index 01
└── config.html  (bundled right inside .pbw via "configPage", replacing legacy Clay)
    └── Live Vietnamese stop search over localStorage cache via Pebble.sendMessage()
```

## Critical 2026 PebbleOS & Mobile App 2.0 API notes

1. **`AppGlance` MUST use the C API (`app_glance_reload`):** RePebble docs explicitly state that
   `Pebble.appGlanceReload()` in PKJS is **not supported** in the new Pebble mobile app and its
   callbacks never fire. `timbus-watch.c` therefore registers live `{time_until(eta)}` slices
   directly from C on exit (guarded with `#if !defined(PBL_PLATFORM_APLITE)`).
2. **Bundled `configPage` replaces legacy Clay (Mobile App 2.0 / SDK 4.44+):** Setting
   `"configPage": "config.html"` in `package.json` bundles the settings page inside the `.pbw`
   with real-time two-way `Pebble.sendMessage("plugin" | "pkjs", ...)` messaging — no external
   hosting and no URL query-string limits.
3. **Local Timeline Pins replace the dead Timeline Web API:** `Pebble.insertTimelinePin()` /
   `Pebble.deleteTimelinePin()` insert pins locally from PKJS/Plugin with **no API key, no
   cloud server, and full support for sideloaded `.pbw` builds**. Supports `reminders[]` (for
   2p arrival alerts after exiting the app) and `pluginAction` buttons in plugins.
4. **Scoped Permissions (`manifestVersion: 2`):** Target `package.json` declares `usesPermissions`:
   - `Location` (`required: true`) — nearest Hanoi stops
   - `Internet` (`domains: ["<your-worker>.workers.dev"]`, `required: true`) — live TimBus ETAs
   - `Timeline` (`required: false`) — local 2p arrival reminders
   - `ShowNotifications` (`required: false`) — plugin arrival alerts
5. **PebbleOS v4.9–v4.48.1 Watch C capabilities:**
   - Emery/Gabbro binary limit raised to **128 KB** (v4.33.2); total `.pbw` limit **1 MB** (v4.9.171).
   - **Per-segment vibration amplitude** (v4.9.135+), **TouchService / Gesture Recognizers** (v4.9.171+), and **Speaker API** (v4.9.171+) available as progressive enhancements on PT2/PR2.
   - OS-wide Dark Mode (v4.47.1) leaves third-party app palettes untouched, so theme follows `weather/location` sunrise/sunset + `Long-DOWN` override.

## TimBus endpoints (verified live, 15 Dec 2026 — see `FEASIBILITY.md` §1)

| Need | Endpoint (POST form via HTTPS proxy) | Notes |
|---|---|---|
| Stop/route search | `http://timbus.vn/Engine/Business/Search/action.ashx` `act=searchfull&typ=2&key=<q>` | stop id, name, coords, `FleetOver` |
| Live ETA per stop | `…/Vehicle/action.ashx` `act=partremained&State=true&StationID=<id>&FleetOver=` | route, direction, metres, seconds, plate |
| All stops (weekly cache) | same search with empty key | 5,580 stops, 1.6 MB → ~350 KB trimmed |

Sample payloads: [`../data/timbus-live-sample.json`](../data/timbus-live-sample.json).

## Phone ↔ watch messaging & Aplite 24 KB RAM budget

- **AppMessage:** Aplite opens `app_message_open(128, 64)` (other platforms `512, 128`). Buses
  stream as step-like per-bus messages (`~80–110 B` each) so all 7 models use the exact same wire format.
- **Platform-filtered fonts (`timbus-watch/package.json`):**
  - `emery`, `gabbro`: 5 custom fonts (`14`, `18`, `18b`, `24b`, `Montserrat 42`)
  - `aplite`, `basalt`, `chalk`, `diorite`, `flint`: 4 custom fonts (`14`, `14b`, `18b`, `Montserrat 30`)
  - Conditional `#if IS_BIG_PLATFORM` loading ensures Aplite never allocates unused font tables.
- **Power efficiency:** Watch updates on `tick_timer_service_subscribe(MINUTE_UNIT, ...)` instead
  of 1-second full-screen redraws, and draws icons/arrows with zero per-frame `GPath` allocations.

## Demo vs target status

| Piece | Implemented now (`timbus-watch/`) | Target (next milestone) |
|---|---|---|
| Watch UI (all 7 platforms) | Sharp 90° UI, Chalk/Gabbro round chord insets, name-first Stops, Bus states (`live/stale/arrived/nolive/pinmiss/end`), pagination pips, pin glyph, `BACK` exit, `MINUTE_UNIT` tick, C `AppGlance` | Optional PT2/PR2 Touch tap/swipe, Speaker arrival chime, 1-time First-Run card |
| Fonts & RAM | `targetPlatforms`-filtered Renaissance + Montserrat (`—`/`…` regex included), Aplite `128/64` AppMessage | Drop in Vietnamese Renaissance font pack (1:1 family swap) |
| Phone layer (in `.pbw`) | PKJS `JSReady` heartbeat stub | `plugin.js` (`fetch`, GPS, 5,580-stop cache, Local Pins, Complications, sunrise/sunset theme) + bundled `config.html` + `manifestVersion: 2` permissions |
| Edge transport | — | ~30-line Cloudflare Worker HTTPS proxy with 15–20 s `partremained` cache |

## Building & testing

```bash
cd timbus-watch
pebble build                                  # all 7 platforms
pebble install --emulator emery --pypkjs build/timbus-watch.pbw
pebble emu-button --emulator emery click select
pebble screenshot --emulator emery out.png
pebble kill
```
