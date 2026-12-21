# TimBuyt (`vnbus-pebble`)

**Live Hanoi & Ho Chi Minh City bus arrivals on PebbleOS** — a standalone `.pbw` inside the official Pebble mobile app (iOS & Android, zero separate companion app).

Designed with native PebbleOS language in mind across all 7 Pebble platforms (`flint`, `emery`, `gabbro`, `aplite`, `basalt`, `chalk`, `diorite`).

![TimBuyt real Pebble QEMU emulator screenshots across all platforms](store/screenshots-overview.png)

## Highlights

- **Dual-city auto-detection:** `Hanoi` (**4,584 stops · 181 routes**) & `HCMC` (**5,990 stops · 186 routes**, mainland + Côn Đảo) with `VB:<id>` alias merging and manual `Auto / Hanoi / Ho Chi Minh City` override in Settings.
- **Accurate live ETAs:** VinBus primary (`vbservice-api.vinbus.vn`) + **Hanoi dual-feed fusion** with Transerco TimBus (`partremained`, `v6.3`) + `type: 1` scheduled terminus departures + PKJS per-vehicle velocity EWMA smoothing + `timbus.vn` / `apicms.ebms.vn` fallbacks.
- **Low-data & battery-friendly:** `5 min / 40 m` `/nearby` cache, local overnight schedule precheck, VinBus-only `/etas` batch previews, elapsed-adjusted `10 s` edge cache, adaptive `15s/25s/45s/60s` polling, on-demand `SECOND_UNIT` tick, and dirty-only LCD redraws.
- **Per-city Saved Routes & Timeline Pins:** Saves both directions (*Forward* / *Return*) per city with GPS-dynamic nearest-bay lookup, explicit Timeline Pin reminders (`BUS_PIN` icon), and launcher `AppGlance` updates.

For full technical details (API flow, dual-feed math, EWMA smoothing, Cloudflare Free Tier & battery budgets), see [`docs/DATA-PIPELINE.md`](docs/DATA-PIPELINE.md).

## Quickstart

```bash
cd app
pebble build                     # builds all 7 platforms -> build/app.pbw
pebble install --emulator flint  # Pebble 2 Duo   (144×168 B&W)
pebble install --emulator emery  # Pebble Time 2  (200×228 Colour)
pebble install --emulator gabbro # Pebble Round 2 (260×260 Round Colour)
```

### Cloudflare Worker Proxy (`v6.3`)

One free-tier serverless Worker serves both cities (`100k` requests/day, zero extra invocations for dual-feed fusion):

```bash
cd proxy
npx wrangler deploy
```

Settings in the Pebble phone app expose **City** and **Arrival alert lead time**; custom **Proxy URL** and **Demo mode** live under **Advanced** (default points to `DEFAULT_PROXY_URL` in [`app/src/pkjs/index.js`](app/src/pkjs/index.js)).

## Button Map

| Screen | `UP` / `DOWN` | `SELECT` | `Long-SELECT` |
|---|---|---|---|
| **Saved routes** | Browse `Find nearby...` & saved routes | Locate nearest bay / find nearby | Remove Forward / Return / Route |
| **Bus stops** | Browse nearby stops & live previews | Open live tracker | — |
| **Upcoming** | Collapse hero & scroll `Next up` | Open `ActionMenu` (or promote focused bus) | — |
| **Upcoming** (not Pebble Classic) | Hold `UP`/`DOWN` = fast scroll. At the top, double-tap `UP` = quick refresh and hold `UP` (~0.8 s) = jump to the opposite-side stop; at the bottom, hold `DOWN` does the same jump (only when the list is resting there, not mid-scroll) | — | — |
| **Offline / Empty** | — | `Retry` / `Saved routes` | — |

## Repo Map

| Path | Description |
|---|---|
| [`app/`](app/) | Watchapp C source (`hanoibus.h`, `main.c`, `storage.c`, `ui_draw.c`, `comm.c`, `windows_start.c`, `window_tracker.c`), ES5 PKJS (`src/pkjs/index.js`), and icons |
| [`proxy/`](proxy/) | Cloudflare Worker `v6.3` (`worker.js`, `wrangler.toml`) — VinBus + HN TimBus fusion + EBMS fallback |
| [`data/`](data/) | Unified catalogs (`hanoi-*.json`, `hcmc-*.json`, `schedules.json`) and sample captures |
| [`scripts/`](scripts/) | Catalog builders/validators (`integrate-vinbus.mjs`, `fetch-hcmc-ebms.py`, `validate-hcmc-db.py`, `build-schedules.py`) & screenshot tool |
| [`docs/`](docs/) | [`DATA-PIPELINE.md`](docs/DATA-PIPELINE.md), [`HCMC-DATABASE.md`](docs/HCMC-DATABASE.md), [`ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`DESIGN.md`](docs/DESIGN.md), [`TASKFLOW.md`](docs/TASKFLOW.md), [`sitemap-and-flows.html`](docs/sitemap-and-flows.html) |
| [`store/`](store/) | Appstore icons, banner, and per-platform QEMU screenshots |
| [`.github/workflows/`](.github/workflows/) | `build.yml` (7-platform CI + Draft Releases on `main`/`v*`) & `publish.yml` (Pebble Appstore publish) |
| [`figma/HanoiBus.fig`](figma/HanoiBus.fig) | Source Figma file (`asterix`, `obelix`, `getafix`) |
| [`v-data/`](v-data/README.md) | VinBus AES-256-CBC notes, CLI tracker, and live HN/HCMC captures |

## Licence

MIT (see [`LICENSE`](LICENSE)). Uses built-in PebbleOS system fonts. Transit data belongs to Transerco, HCMC MCPT, and VinBus; independent community app.
