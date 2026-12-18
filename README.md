# HanoiBus (`vnbus-pebble`)

**Live Hanoi bus arrivals on PebbleOS** — a single standalone `.pbw` inside the official Pebble mobile app (iOS & Android, zero separate companion app).

Light-mode-only UI faithful to [`figma/HanoiBus.fig`](figma/HanoiBus.fig), built with native PebbleOS System Gothic typography (full support for Pebble Vietnamese language packs), zero rounded rectangular chrome, crisp vector `↔` opposite-stop & official `pebble-dev` Flag/Floppy icons, real-time upcoming bus previews across all nearby stops, GPS-dynamic Saved Routes, native Pebble `ActionMenu`, and smooth stock animations across all 7 Pebble platforms (`flint`, `emery`, `gabbro`, `aplite`, `basalt`, `chalk`, `diorite`).

![HanoiBus real Pebble QEMU emulator screenshots across all platforms](store/screenshots-overview.png)

## Features & App Flow

- **Smart Boot Routing:**
  - `0` saved routes → opens straight into **Finding bus stops nearby** → **Bus stops**.
  - `≥ 1` saved routes → opens straight into **Saved routes** (Row 0 `Find nearby...` jumps to nearby search).
- **Live Nearby Stops & Instant Previews:**
  - Ranks all 4,440 verified Hanoi TimBus stops by GPS distance and fetches live upcoming bus previews (`60 m · (32) in 5m`, `Now`, or `No live GPS`) across all 10 nearest stops in parallel.
  - Stops serving non-TimBus operators (e.g. Route `49`, VinBus `E01–E11`, CNG routes) cleanly display **`No live GPS`** along with the served route numbers (`Routes: 49`) during Hanoi operating hours (`05:00–22:30 ICT`), and **`No bus for now`** overnight.
- **Route-Only Saving (Both Directions, GPS-Dynamic):**
  - Saving a route stores **both directions** (*Tuyến đi* = **Outbound**, *Tuyến về* = **Inbound**) in watch flash.
  - Selecting a saved route checks GPS and jumps straight to the closest bay serving your active direction(s).
  - Long-press `SELECT` on a saved route (or `SELECT` on the tracker) to open the native Pebble `ActionMenu` and remove either direction (`Remove Outbound (<dest>)`, `Remove Inbound (<dest>)`, or `Remove route <X>`). Removing the last saved route cleanly transitions to nearby stops with no ghost `Saved routes` screen on `BACK`.
- **Enlarged Live Tracker & Stock Pebble Animations:**
  - Enlarged Hero ETA with a `2.5`-row **Next up** scroll peek cue (`DOWN`/`UP` smoothly collapses the hero in `200ms` ease-out to browse up to 10 live buses and promotes any focused bus on `SELECT`).
  - `SELECT` on **Upcoming** opens the native `ActionMenu` (`Refresh now`, `Pin (<route>)` / `Unpin`, `Save this route` / direction removals) with stock `Pinned` and `Saved` confirmation screens.
  - Auto-refreshes in the background while counting down locally off the watch clock (`in 5m → 4m → 3m`), with haptic alerts before arrival and clean `Offline` fallback.
  - **Pin to Timeline** explicitly creates a Local Timeline Pin + reminder using the published `BUS_PIN` bus icon (`Unpin` deletes it), and exiting updates `AppGlance` in the Pebble launcher.

## Quickstart (Build & Emulator)

```bash
cd app
pebble build                                   # builds all 7 platforms -> build/app.pbw
pebble install --emulator flint                # Pebble 2 Duo  (144×168 B&W)
pebble install --emulator emery                # Pebble Time 2 (200×228 Colour)
pebble install --emulator gabbro               # Pebble Round 2 (260×260 Round Colour)
```

### Button Map

| Screen | `UP` / `DOWN` | `SELECT` | `Long-SELECT` | `BACK` |
|---|---|---|---|---|
| **Saved routes** | Browse `Find nearby...` & saved routes | Locate closest bay (or jump to nearby search) | Remove Outbound / Inbound / Route (`ActionMenu`) | Exit |
| **Bus stops** | Browse nearby stops with live bus previews | Open live tracker | — | Back / Exit |
| **Upcoming** | Collapse hero & scroll `Next up` | Open `ActionMenu` (or promote focused `Next up` bus) | — | Back |
| **Offline / No live GPS** | — | Open `ActionMenu` (`Retry` / `Saved routes`) | — | Back |

## Live TimBus API Proxy (Serverless — No Live Computer Needed)

Hanoi's official `timbus.vn` endpoint only serves plain HTTP, while iOS / Pebble Mobile App 2.0+ requires HTTPS. Deploy [`proxy/worker.js`](proxy/worker.js) once to **Cloudflare Workers' free serverless tier** (100,000 requests/day free, 24/7):

```bash
cd proxy
npx wrangler deploy
```

Then either:
- Paste your `https://hanoibus-proxy.<your-subdomain>.workers.dev` URL into the **HanoiBus Settings** page inside the Pebble app, **or**
- Set `DEFAULT_PROXY_URL` in [`app/src/pkjs/index.js`](app/src/pkjs/index.js) and rebuild so it is bundled directly inside `hanoibus.pbw`.

Demo mode can also be toggled in **HanoiBus Settings** for offline/emulator testing.

## VinBus Live Data (explored, not yet wired)

TimBus has no live data for several Hanoi operators (`E01–E11`, Metro 2A & 3, `OCT/OCP`, route `49`, CNG `142–163`). VinBus's public map API does cover all 176 Hanoi routes and returns every approaching vehicle per route. Learnings, endpoint reference, a working client, terminal tracker, proxy and a real capture live in [`v-data/`](v-data/README.md):

```bash
node v-data/track.mjs --lat 21.0049 --lng 105.8412      # nearest stops
node v-data/track.mjs --station 160705 --watch          # live arrivals every 20 s
node v-data/local-server.mjs                            # proxy on :8787
```

## CI, Draft Releases & Pebble Appstore Publishing

- **Automated Builds & Draft Releases ([`.github/workflows/build.yml`](.github/workflows/build.yml)):** Every push to `hn-bus` (or `v*` tag) installs `pebble-tool` + the latest Pebble SDK, builds `hanoibus.pbw` across all 7 platforms, uploads it as a build artifact, and creates a **Draft GitHub Release**.
- **Pebble Appstore Publishing ([`.github/workflows/publish.yml`](.github/workflows/publish.yml)):** Manual `workflow_dispatch` workflow using `pebble publish` (GitHub OIDC via `id-token: write`, or optional `PEBBLE_FIREBASE_ID_TOKEN` secret) with bundled store icons (`store/icon-80.png`, `store/icon-144.png`) and per-platform screenshots (`store/screenshots/*.png`). See [`store/README.md`](store/README.md) for the Unlisted testing setup.

## Repo Map

| Path | What |
|---|---|
| [`app/`](app/) | Pebble watchapp: modular C (`hanoibus.h`, `main.c`, `storage.c`, `ui_draw.c`, `comm.c`, `windows_start.c`, `window_tracker.c`), PKJS (`src/pkjs/index.js`), launcher & `publishedMedia` `BUS_PIN` icons |
| [`proxy/`](proxy/) | Serverless Cloudflare Worker HTTPS→HTTP proxy for `timbus.vn` (`worker.js` `v5.4`, `wrangler.toml`) |
| [`data/`](data/) | Full 4,440-stop Hanoi TimBus catalog (`hanoi-stops.json`) and live payload reference |
| [`v-data/`](v-data/README.md) | VinBus live-data learnings & guide, Node client/CLI tracker, Cloudflare Worker proxy, real capture (`sample-live.json`) |
| [`store/`](store/) | Pebble Appstore icons (`icon-48.png`, `icon-80.png`, `icon-144.png`), `banner-720x320.png`, and per-platform emulator screenshots (`screenshots/<platform>_*.png`) |
| [`scripts/`](scripts/) | Repeatable QEMU emulator screenshot generator (`capture-store-screenshots.py`) |
| [`.github/workflows/`](.github/workflows/) | `build.yml` (CI + Draft Releases) and `publish.yml` (Pebble Appstore publish via `pebble publish`) |
| [`figma/HanoiBus.fig`](figma/HanoiBus.fig) | Finalized Figma source file for `asterix`, `obelix`, and `getafix` |
| [`docs/`](docs/) | Architecture, design tokens, task flows, feasibility notes, and interactive sitemap (historical design snapshot + Tìm Buýt IPA notes archived in tag `archive/design`) |

## Branches

- **`hn-bus`** (default): HanoiBus watchapp for Hanoi (`timbus.vn`).
- **`hcmc-bus`**: Ho Chi Minh City bus branch (`EBMS`).
- **`archive/design`** (tag): Archived design branch snapshot including `docs/IPA-ANALYSIS.md` and `docs/HOW-IT-WORKS.md`.

## Licence

Code and docs: MIT (see [`LICENSE`](LICENSE)). System text uses PebbleOS built-in Gothic fonts. TimBus data remains Transerco's; this is an independent community app.
