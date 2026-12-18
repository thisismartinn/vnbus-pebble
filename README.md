# TimBuyt (`vnbus-pebble`)

**Live Hanoi & Ho Chi Minh City bus arrivals on PebbleOS** — a single standalone `.pbw` inside the official Pebble mobile app (iOS & Android, zero separate companion app).

Light-mode-only UI faithful to [`figma/HanoiBus.fig`](figma/HanoiBus.fig), built with native PebbleOS System Gothic typography (full support for Pebble Vietnamese language packs), zero rounded rectangular chrome, crisp vector `↔` opposite-stop & official `pebble-dev` Flag/Floppy icons, real-time upcoming bus previews across all nearby stops, per-city GPS-dynamic Saved Routes, native Pebble `ActionMenu`, and smooth stock animations across all 7 Pebble platforms (`flint`, `emery`, `gabbro`, `aplite`, `basalt`, `chalk`, `diorite`).

![TimBuyt real Pebble QEMU emulator screenshots across all platforms](store/screenshots-overview.png)

## Features & App Flow

- **Dual-City Auto Detection (Hanoi & HCMC):**
  - Automatically detects your city from GPS on launch (`Hanoi` — **4,584 stops, 181 routes**; `Ho Chi Minh City` — **5,990 stops, 186 routes**, including Mainland & Côn Đảo) with a manual `Auto / Hanoi / Ho Chi Minh City` selector in Settings.
  - Same-side-safe `VB:<id>` stop deduplication merges overlapping VinBus internal poles into their physical TimBus/EBMS stops (`153` in Hanoi, `135` in HCMC) and queries both live feeds in parallel, eliminating duplicate stop rows.
  - **Smart Boot Routing:** `0` saved routes in the active city → opens straight into **Finding bus stops nearby** → **Bus stops**; `≥ 1` saved routes → opens **Saved routes** (tagged `Hanoi` or `HCMC`, with Row 0 `Find nearby...`).
- **VinBus Primary + TimBus / EBMS Fallbacks & Low-Data Architecture:**
  - Live ETAs query `vbservice-api.vinbus.vn` first (covering Transerco, Liên Ninh, VinBus electric `E01–E11`, `Metro 2A/3`, `NIA`, `MRT1`, `SWB1`, `TIA`, `TGC1`, and city fleets) with automatic fallback to `timbus.vn` (Hanoi) and `apicms.ebms.vn` (HCMC + phone-side `CF_WAF_403` bypass).
  - Ranks nearest stops strictly by GPS distance (only soft-demoting unscheduled `No live GPS` stops), pre-filters closed/non-GPS stops locally from bundled schedules (`0` preview requests overnight), caches `/nearby` hits for `5 min / 40 m`, and fetches live previews in 2 compact `/etas` batch waves (`60 m · 32 in 5m`, `Now`, or `No bus for now` / `Opens 5:00` / `No live GPS`).
- **Per-City Route Saving (Both Directions, GPS-Dynamic):**
  - Saved routes are partitioned per city (`Hanoi` and `HCMC`) in watch flash and store **both directions** (*Tuyến đi* = **Outbound**, *Tuyến về* = **Inbound**).
  - Selecting a saved route checks GPS and jumps straight to the closest bay serving your active direction(s).
  - Long-press `SELECT` on a saved route (or `SELECT` on the tracker) to open the native Pebble `ActionMenu` (`Remove Outbound (<dest>)`, `Remove Inbound (<dest>)`, or `Remove route <X>`). Removing the last saved route cleanly skips `Saved routes` on `BACK`.
- **Enlarged Live Tracker & Stock Pebble Animations:**
  - Enlarged Hero ETA with a `2.5`-row **Next up** scroll peek cue (`DOWN`/`UP` smoothly collapses the hero in `200ms` ease-out to browse up to 10 live buses and promotes any focused bus on `SELECT`).
  - `SELECT` on **Upcoming** opens the native `ActionMenu` (`Refresh now`, `Pin (<route>)` / `Unpin`, `Save this route` / direction removals) with stock `Pinned` and `Saved` confirmation screens.
  - Auto-refreshes adaptively (`15 s / 30 s / 45 s / 60 s`) using compact `/eta?compact=1` payloads while counting down locally off the watch clock (`in 5m → 4m → 3m`), with haptic alerts before arrival and clean `Offline` fallback.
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

## Unified Live API Proxy (Serverless Cloudflare Worker)

Deploy [`proxy/worker.js`](proxy/worker.js) (`v6.1`) once to **Cloudflare Workers' free serverless tier** (100,000 requests/day free, 24/7). One Worker serves both **Hanoi (`hn`)** and **Ho Chi Minh City (`hcm`)** using `vbservice-api.vinbus.vn` as primary live ETA upstream (zero Cloudflare WAF 403 block on HCMC, parallel `VB:<id>` alias merging, batch `/etas`, `&compact=1`, and overnight fallback guard) with automatic `timbus.vn` and `apicms.ebms.vn` fallbacks:

```bash
cd proxy
npx wrangler deploy
```

Settings inside the Pebble mobile app expose **City** (`Auto / Hanoi / Ho Chi Minh City`) and **Arrival alert lead time**, while **HTTPS Proxy URL** and **Demo mode** live inside the collapsed **Advanced** section (pre-configured to `DEFAULT_PROXY_URL` in [`app/src/pkjs/index.js`](app/src/pkjs/index.js)).

## CI, Draft Releases & Pebble Appstore Publishing

- **Automated Builds & Draft Releases ([`.github/workflows/build.yml`](.github/workflows/build.yml)):** Every push to `main` (or `v*` tag) installs `pebble-tool` + the latest Pebble SDK, builds `timbuyt.pbw` across all 7 platforms, uploads it as a build artifact, and creates a **Draft GitHub Release**.
- **Pebble Appstore Publishing ([`.github/workflows/publish.yml`](.github/workflows/publish.yml)):** Manual `workflow_dispatch` workflow using `pebble publish` (GitHub OIDC via `id-token: write`, or optional `PEBBLE_FIREBASE_ID_TOKEN` secret) with bundled store icons (`store/icon-80.png`, `store/icon-144.png`) and per-platform screenshots (`store/screenshots/*.png`). See [`store/README.md`](store/README.md) for the Unlisted testing setup.

## Repo Map

| Path | What |
|---|---|
| [`app/`](app/) | Pebble watchapp: modular C (`hanoibus.h`, `main.c`, `storage.c`, `ui_draw.c`, `comm.c`, `windows_start.c`, `window_tracker.c`), PKJS (`src/pkjs/index.js`), launcher & `publishedMedia` `BUS_PIN` icons |
| [`proxy/`](proxy/) | Unified Cloudflare Worker v6.1 (`worker.js`, `wrangler.toml`) serving `hn` + `hcm` via VinBus + TimBus/EBMS |
| [`data/`](data/) | Unified catalogs (`hanoi-stops.json`, `hanoi-routes.json`, `hcmc-stops.json`, `hcmc-routes.json`, `schedules.json`) and live payload samples |
| [`v-data/`](v-data/README.md) | VinBus AES-256-CBC live-data learnings & guide, Node client/CLI tracker, and live HN/HCMC captures |
| [`store/`](store/) | Pebble Appstore icons (`icon-48.png`, `icon-80.png`, `icon-144.png`), `banner-720x320.png`, and per-platform emulator screenshots (`screenshots/<platform>_*.png`) |
| [`scripts/`](scripts/) | Catalog builders/validators (`integrate-vinbus.mjs`, `fetch-hcmc-ebms.py`, `validate-hcmc-db.py`, `build-schedules.py`) & QEMU screenshot generator (`capture-store-screenshots.py`) |
| [`.github/workflows/`](.github/workflows/) | `build.yml` (CI + Draft Releases) and `publish.yml` (Pebble Appstore publish via `pebble publish`) |
| [`figma/HanoiBus.fig`](figma/HanoiBus.fig) | Finalized Figma source file for `asterix`, `obelix`, and `getafix` |
| [`docs/`](docs/) | Architecture, HCMC database guide ([`HCMC-DATABASE.md`](docs/HCMC-DATABASE.md)), task flows, feasibility notes, and interactive sitemap (design snapshot archived in tag `archive/design`) |

## Branches & Tags

- **`main`** (default): Unified **TimBuyt** watchapp (Hanoi + HCMC + VinBus).
- **`archive/design`** (tag): Archived design branch snapshot including `docs/IPA-ANALYSIS.md` and `docs/HOW-IT-WORKS.md`.

## Licence

Code and docs: MIT (see [`LICENSE`](LICENSE)). System text uses PebbleOS built-in Gothic fonts. Transit data remains Transerco's, HCMC MCPT's, and VinBus's; this is an independent community app.
