# Architecture

## Stack decision

**C watchapp + PebbleKit JS (PKJS)**, mirroring PebbleOpenNav — not Alloy.
Alloy only targets Emery/Gabbro; vnbus-pebble must run on all seven
platforms (aplite, basalt, chalk, diorite, emery, flint, gabbro).

```
Watch (C) ──AppMessage──▶ PKJS on phone ──HTTPS──▶ proxy ──HTTP──▶ timbus.vn
```

## TimBus (verified live, 15 Dec 2026 — see FEASIBILITY.md §1)

TimBus/Transerco has no documented public API; the website endpoints are
HTTP-only (HTTPS 404s in probing), which is why a ~30-line HTTPS proxy is
planned between PKJS and timbus.vn.

| Need | Endpoint (POST form) | Notes |
|---|---|---|
| Stop/route search | `http://timbus.vn/Engine/Business/Search/action.ashx` `act=searchfull&typ=2&key=<q>` | stop id, name, coords, serving routes |
| Live ETA per stop | `…/Vehicle/action.ashx` `act=partremained&State=true&StationID=<id>&FleetOver=` | route, direction, metres remaining, minutes, plate |
| All stops | search with empty key | 5,580 stops, 1.6 MB, ~0.3 s |

Sample payloads: [`../data/timbus-live-sample.json`](../data/timbus-live-sample.json)
(stop 157 ĐH Bách Khoa: 32→10′/4,4 km, 03A→13′, 28→14′, 25→21′, 41→31′).

Constraints that shape the design:

- **No geo/nearby endpoint.** Phone caches the full stop list and
  haversine-sorts by GPS fix. timbus.vn itself is HTTP-only (HTTPS probing
  404s), while phone-side fetch needs HTTPS — hence the proxy.
- `Speed` is always 0 — ETA is a server model, not computed on-device.
- Only the next approaching bus per route-direction is returned; the
  "Sau đó" (next) row needs a second poll or extrapolation.
- Hanoi-only. HCMC/BusMap expose no reliable public API; World Bank Hanoi
  GTFS (CC-BY) is a scheduled-data fallback with mismatched stop IDs.

## Phone ↔ watch messaging

- AppMessage inbox is small (~124 B class), so buses are sent as
  **step-like per-bus messages**, not one big payload.
- The watch decrements the countdown locally (1 s timer) between polls;
  freshness thresholds (fresh ≤30 s, stale >30 s) are a UI-layer proposal
  in `UI-REVIEW.md` §3.3, not yet in the demo.
- Persisted on watch: pinned route (`PERSIST_PIN_ROUTE`). Target spec also
  restores last stop/data (Pebble guidance: preserve state for repetitive tasks).

## Fonts in the build

Renaissance TTFs are converted to Pebble bitmap fonts at build time by the
SDK font generator: pixel height comes from the first integer in the
resource name (`FONT_RENAISSANCE_18_BOLD` → 18 px, `FONT_MONTSERRAT_42_BLACK`
→ 42 px). `characterRegex` trims glyph sets (ASCII + Latin-1 for text;
digits + `p` for hero) → ~31 KB font resources per platform.

## Demo vs target

| Piece | Demo (this repo) | Target |
|---|---|---|
| Bus/stop data | Hardcoded table from the 15 Dec 2026 capture (`src/c/timbus-watch.c`) | Proxy + `partremained` polling |
| GPS / nearest stops | Stub (PKJS heartbeat only, `src/pkjs/`) | Phone geolocation + haversine over cached 5,580 stops |
| Countdown | Static demo minutes; SELECT cycles states | Server minutes, local tick-down, arrived detection |
| Strings | ASCII Vietnamese | Vietnamese font pack (team-provided) |
| Screens | Start/Stops/Bus/End rendered natively, all platforms | Same, plus P0 fixes in `UI-REVIEW.md` (round safe area, overflow ellipsis, pin correctness, freshness, empty/error states) |
| Transport | — | HTTPS proxy (~30 lines) in front of HTTP-only timbus.vn |

## Building & testing

```bash
cd timbus-watch
pebble build                                  # 7 platforms
pebble install --emulator emery --pypkjs build/timbus-watch.pbw
pebble emu-button --emulator emery click select
pebble screenshot --emulator emery out.png
pebble kill                                   # between platforms
```

Screenshot harness: manual `pebble install/screenshot` per platform;
native captures land in `../screenshots-native/`. The emulator is the
source of truth for layout (see `UI-REVIEW.md` §1.1).
