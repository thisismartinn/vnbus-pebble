# HanoiBus (`vnbus-pebble`)

**Hanoi bus arrivals on PebbleOS** — a single standalone `.pbw` inside the official Pebble mobile app (iOS & Android, zero separate companion app).

Light-mode-only design faithful to [`figma/HanoiBus.fig`](figma/HanoiBus.fig), built with PebbleOS System Gothic fonts (so Pebble Vietnamese language packs work natively across all screens), zero rounded rectangular chrome, sharp bus launcher & Timeline Pin icons, GPS-dynamic Saved Routes, native Pebble `ActionMenu`, and smooth stock animations across all 7 Pebble platforms (`flint`, `emery`, `gabbro`, `aplite`, `basalt`, `chalk`, `diorite`).

![HanoiBus real Pebble QEMU emulator screenshots](screenshots/emulator/hanoibus-emulator-sheet.png)

## Features & App Flow

- **Smart Boot Routing:**
  - `0` saved routes → opens straight into **Finding bus stops nearby** (`/find`) → **Bus stops**.
  - `≥ 1` saved routes → opens straight into **Saved routes** (first saved route focused; Row 0 `Find nearby...` jumps to `/find`).
- **Route-Only Saving (Both Directions, GPS-Dynamic):**
  - Saving a route stores **both directions** (*Tuyến đi* = **Outbound**, *Tuyến về* = **Inbound**) in watch flash.
  - Selecting a saved route checks GPS and jumps straight to the closest bay serving your active direction(s).
  - Long-press `SELECT` on a saved route (or `SELECT` on the tracker) to open the native Pebble `ActionMenu` and remove either direction (`Remove Outbound (<dest>)`, `Remove Inbound (<dest>)`, or `Remove route <X>`).
- **Live Tracker & Stock Pebble Animations:**
  - `DOWN` / `UP` smoothly collapses the hero (`200ms` ease-out) to browse **Next up** routes and promotes any selected bus to the hero on `SELECT`.
  - `SELECT` on **Upcoming** opens the native `ActionMenu` (`Refresh now`, `Pin (<route>)`, `Save this route` / direction removals) with stock `Pinned` and `Saved` confirmation screens.
  - Auto-refreshes in the background while counting down locally off the watch clock (`in 5m → 4m → 3m`), dropping cleanly to `Offline` if Bluetooth disconnects or polling fails for `> 2 min`.
  - **Pin to Timeline** inserts a Local Timeline Pin with the bundled sharp vector bus icon (`BUS_PIN_PDC`), plus `AppGlance` updates on exit.

## Quickstart (Build & Emulator)

```bash
cd timbus-watch
pebble build                                   # builds all 7 platforms -> build/timbus-watch.pbw
pebble install --emulator flint                # Asterix (144x168 B&W)
pebble install --emulator emery                # Obelix  (200x228 Colour)
pebble install --emulator gabbro               # Getafix (260x260 Round Colour)
```

### Button Map

| Screen | `UP` / `DOWN` | `SELECT` | `Long-SELECT` | `BACK` |
|---|---|---|---|---|
| **Saved routes** | Browse `Find nearby...` & saved routes | Locate closest bay (or jump to `/find`) | Remove Outbound / Inbound / Route (`ActionMenu`) | Exit |
| **Bus stops** | Browse nearby stops | Open live tracker | — | Back / Exit |
| **Upcoming** | Collapse hero & scroll `Next up` | Open `ActionMenu` (or promote focused `Next up` bus) | — | Back |
| **Offline / Error** | — | Open `ActionMenu` (`Retry` / `Saved routes`) | — | Back |

## Live TimBus API Proxy (No Live Computer Needed)

Hanoi's official `timbus.vn` endpoint only serves plain HTTP, while iOS / Pebble Mobile App 2.0+ requires HTTPS. You **do not** need a home server or live computer — deploy [`proxy/worker.js`](proxy/worker.js) once to **Cloudflare Workers' free serverless tier** (100,000 requests/day free, 24/7):

```bash
cd proxy
npx wrangler deploy
```

Then either:
- Paste your `https://hanoibus-proxy.<your-subdomain>.workers.dev` URL into the **HanoiBus Settings** page inside the Pebble app, **or**
- Set `proxyUrl` in [`timbus-watch/src/pkjs/index.js`](timbus-watch/src/pkjs/index.js) and rebuild so it is bundled directly inside `hanoibus.pbw` for all users with zero setup.

Without a proxy URL configured, HanoiBus runs cleanly with its built-in Hanoi (Bách Khoa / Giải Phóng) demo dataset for instant emulator & offline testing.

## CI, Draft Releases & Pebble Appstore Publishing

- **Automated Builds & Draft Releases ([`.github/workflows/build.yml`](.github/workflows/build.yml)):** Every push to `build` or `main` (or `v*` tag) installs `pebble-tool` + the latest Pebble SDK, builds `hanoibus.pbw` across all 7 platforms, uploads it as a build artifact, and creates a **Draft GitHub Release**.
- **Pebble Appstore Publishing ([`.github/workflows/publish.yml`](.github/workflows/publish.yml)):** Manual `workflow_dispatch` workflow using `pebble publish` (GitHub OIDC via `id-token: write`, or optional `PEBBLE_FIREBASE_ID_TOKEN` secret) with bundled store icons (`store/icon-80.png`, `store/icon-144.png`) and all 24 per-platform screenshots (`store/screenshots/*.png`). See [`store/README.md`](store/README.md) for the Unlisted testing setup.

## Repo Map

| Path | What |
|---|---|
| [`timbus-watch/`](timbus-watch/) | Modular C watchapp (`hanoibus.h`, `main.c`, `storage.c`, `ui_draw.c`, `comm.c`, `windows_start.c`, `window_tracker.c`), PKJS (`src/pkjs/index.js`), bus launcher icon & PDC pin icon |
| [`proxy/`](proxy/) | Serverless Cloudflare Worker HTTPS→HTTP proxy for `timbus.vn` (`worker.js`, `wrangler.toml`) |
| [`store/`](store/) | Pebble Appstore icons (`icon-48.png`, `icon-80.png`, `icon-144.png`), `banner-720x320.png`, and 24 per-platform screenshots (`screenshots/<platform>_*.png`) |
| [`scripts/`](scripts/) | Repeatable emulator screenshot generator (`capture-store-screenshots.py`) |
| [`.github/workflows/`](.github/workflows/) | `build.yml` (CI + Draft Releases) and `publish.yml` (Pebble Appstore publish via `pebble publish`) |
| [`screenshots/emulator/`](screenshots/emulator/) | Real Pebble QEMU emulator captures on `flint`, `emery`, and `gabbro` |
| [`figma/HanoiBus.fig`](figma/HanoiBus.fig) | Finalized Figma source file for `asterix`, `obelix`, and `getafix` |
| [`docs/`](docs/) | Architecture, design tokens, task flows, and interactive sitemap |

## Licence

Code and docs: MIT (see [`LICENSE`](LICENSE)). Fonts keep their own licences (Montserrat: SIL OFL 1.1; system text uses PebbleOS built-in Gothic). TimBus data remains Transerco's; this is an independent community app.
