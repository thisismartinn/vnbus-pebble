# TimBuyt Data Pipeline & Accuracy Model

Technical breakdown of how TimBuyt loads stops, routes, schedules, and live bus arrivals across **Hanoi (`hn`)** and **Ho Chi Minh City (`hcm`)** — designed for high accuracy on the wrist, zero separate companion app, low watch battery draw, and minimal Cloudflare Workers Free Tier usage.

## 1. End-to-End Architecture

```mermaid
flowchart LR
  Watch["Pebble Watch (C)<br/>All 7 platforms<br/>On-demand 1s tick + dirty redraws"]
  PKJS["Pebble Mobile App (PKJS / ES5)<br/>GPS + 5m/40m /nearby cache<br/>Schedule precheck + EWMA smoother"]
  Worker["Cloudflare Worker v6.3<br/>10s edge cache (elapsed-adjusted)<br/>HN dual-feed fusion + fallbacks"]
  VinBus["vbservice-api.vinbus.vn<br/>AES-256-CBC primary (HN + HCMC)"]
  TimBus["timbus.vn<br/>partremained (HN fusion + fallback)"]
  EBMS["apicms.ebms.vn<br/>HCMC fallback (+ phone WAF bypass)"]
  GH["GitHub raw JSON catalogs<br/>12h edge cache"]

  Watch <-->|"BLE AppMessage<br/>(compact dicts)"| PKJS
  PKJS -->|"GET /nearby, /etas, /eta?compact=1"| Worker
  Worker -->|"AES-256-CBC decrypt<br/>(primary + VB: aliases)"| VinBus
  Worker -.->|"Parallel 2.0s timeout<br/>(HN /eta only, non-internal)"| TimBus
  Worker -.->|"Fallback only"| EBMS
  Worker -->|"hanoi-*.json / hcmc-*.json"| GH
```

- **Standalone `.pbw`:** Watch C binary + ES5 PebbleKit JS (`app/src/pkjs/index.js`) run inside the official Pebble mobile app (iOS & Android).
- **Single Worker endpoint:** `proxy/worker.js` (`v6.3`) handles HTTPS/ATS compliance, AES-256-CBC decryption of VinBus responses, stop-alias fan-out, Hanoi dual-feed fusion, and regional fallbacks.

## 2. Unified Dual-City Catalog & Stop Deduplication

| City | Stops | Routes | Merged `VB:<id>` Aliases | Sources |
|---|---:|---:|---:|---|
| **Hanoi (`hn`)** | 4,584 | 181 | 153 | TimBus + VinBus HN (`E01–E11`, `Metro 2A/3`, `NIA`, `OCT*`, `OCP*`, `SMC1`) |
| **Ho Chi Minh City (`hcm`)** | 5,990 | 186 | 135 | EBMS + VinBus HCMC (`MRT1`, `SWB1`, `TIA`, `TGC1`, mainland + Côn Đảo) |

- **Same-side `VB:<id>` merging (`scripts/integrate-vinbus.mjs`):** Overlapping VinBus internal poles are folded into their physical TimBus/EBMS stop via a `VB:<id>` alias suffix in the compact stop tuple rather than emitted as duplicate rows. At runtime, the Worker queries the physical pole **and** all merged `VB:<id>` aliases in parallel, then deduplicates buses by `(route, dir, plate)` (or 15 s time bucket when plate is empty).
- **Schedule table (`data/schedules.json` → `SCHEDULES` in PKJS):** Generated from both route catalogs as `[openMinICT, closeMinICT, hasLiveGps]` so PKJS distinguishes closed overnight routes, routes with no live GPS feed, and live routes with zero buses right now.
- **Destination & stop normalization:** `shortenDestName()` and `shortenStopName()` run symmetrically in both `proxy/worker.js` and `app/src/pkjs/index.js` — fixing HCMC `"Lượt đi/về: A - B"` reversals, en-dash splits (`32TC`), airport terminals (`Nhà ga T1`/`T2`), redundant hub prefixes (`Bãi đỗ xe`, `BĐX`, `Điểm đỗ xe`, `BX`, `TTTM`, `Nội khu`, `Đường`), and converting opposite-side prefixes (`Đối diện`, `ĐD `) to the `↔ ` token drawn as a crisp vector `⇄` icon on the watch.

## 3. Live ETA Loading & Accuracy Model

### Why single-source VinBus drifted from Transerco (`Tìm Buýt`)
A live benchmark across 10 Hanoi stops (34 matched vehicles + 60 s motion trace) explained the 2–5 minute gaps observed on-street:

| Feed | Observed Behavior | Avg Implied Speed | Avg 60 s Drift | Weakness |
|---|---|---:|---:|---|
| **VinBus (`estimate_bus_to_station`)** | Mostly static segment speeds; HTTPS-native, covers all fleets | `19.9 km/h` | `24.4 s` | **Optimistic by 2–5 min** in Hanoi traffic congestion |
| **TimBus (`partremained`)** | Live rolling traffic speed; Transerco routes only | `16.7 km/h` | `91.3 s` | **Wild spikes (±3–4 min)** when paused at a single red light |

Mean `|Δt|` across matched vehicles was `162 s` (`12/34` differed by `≥ 2 min`).

### Layer 1 — Cloudflare Worker v6.3 (`proxy/worker.js`)
1. **Scheduled terminus departures (`type: 1`):** Terminus-adjacent stops (e.g. `Đối diện 311 Kim Mã` `#290`, stop #2 for routes `90` and `107`) often have no live `type: 0` GPS bus en route yet. `parseVinbusScheduledSec()` parses `type: 1` entries from numeric `time`, English/Vietnamese `info` (`"24 min"`, `"12 phút"`, `"1 hour 5 min"`, `"< 1 min"`), or `status` departure clock (`"13:55"` vs `UTC+7`), promoting the next departure within `90 min` (`scheduled: true`). On merged poles, live GPS always supersedes scheduled placeholders.
2. **GPS telemetry lag deduction:** For moving VinBus vehicles (`speed ≥ 5 km/h`), `normalizeVinbusGrouped()` deducts `lastUpdateTime` lag (for ages `1–20 s`), floored at `15 s` remaining so moving buses never jump prematurely into `Arrived`.
3. **Hanoi dual-feed fusion (on `/eta` only):** When `shouldQueryTimbus()` is true (`hn`, non-internal stop, `source=auto`, daytime, serves ≥ 1 non-electric route), the Worker calls TimBus `partremained` **in parallel** with VinBus (`2.0 s` timeout so hiccups never stall). Matched `(route, plate)` pairs are blended via `blendHanoiEtaSec()`:

| Condition | TimBus Weight (`wTB`) | Clamp Range vs `vbSec` | Rationale |
|---|---:|---|---|
| Polyline mismatch (`\|tbDist - vbDist\| ≥ 400 m`, e.g. Route `84`) | `0.80` | `[0.55×, 2.20×]` | Trusts TimBus route geometry & keeps `tbDist` |
| Close bus (`≤ 500 m`) | `0.65` | `[0.60×, max(1.65×, +60s)]` | Prevents red-light inflation right before arrival |
| Urban window (`500–2500 m`) | `0.70` | `[0.60×, 2.00×]` | Tracks live Hanoi congestion closely |
| Far away (`> 2500 m` or unknown) | `0.50` | `[0.65×, 1.75×]` | Anchors long-range highway speeds to VinBus |

   Unmatched live TimBus buses are added when VinBus has no live bus for that `(route, dir)` (replacing any scheduled placeholder) or when TimBus sees a bus `> 30 s` closer. If VinBus fails or returns empty, the already-fetched TimBus payload is reused with **zero extra subrequests**.
4. **Edge cache with elapsed-time compensation:** Responses are cached for `10 s` (`timbuyt-v6.3`) with `fetchedAt` stamped in the body. Cache hits subtract elapsed seconds from both `etas[].sec` and `dt[].TimeRemained` (floored at `35 s` if the cached ETA was `> 45 s`, preventing stale cache hits from triggering `Arrived`).

### Layer 2 — Phone PKJS (`app/src/pkjs/index.js`, strict ES5)
1. **Per-vehicle observed-velocity EWMA (`applyVelocitySmoother`):** Tracks `(ts, dist, sec, vSmooth)` per `(city, stopId, route, plate)` across polls (`5 s ≤ dt ≤ 150 s`, pruned after `5 min`):
   - Computes `vSample = clamp(Δdist / Δt, 1.8, 10.0)` m/s (`6.5–36 km/h`).
   - Red-light pause guard: if `Δdist < 15 m` over `< 35 s`, decays `vSmooth` gently (`0.85×`) instead of collapsing speed to zero.
   - Updates `vSmooth = 0.35 × vSample + 0.65 × prev.vSmooth`.
   - Blends kinematic ETA (`dist / vSmooth`) when `dist ≥ 250 m` (`wKin = 0.25` for Worker-fused buses, `0.40` for VinBus-only routes like `E01–E11` and all HCMC routes).
   - Damps single-poll jumps larger than `±45 s` relative to expected countdown by `50%`.
2. **Watch-side route deduplication (`selectWatchEtas`):** Keeps **one soonest bus per unique `(route, dir)`** (live preferred over scheduled on ties) within the 10-slot watch cap, promotes any saved/filtered route (`filterRoute`) to slot 0 *before* truncating, and keeps 1 follow-up bus (`≥ 90 s` gap) on single-route stops.
3. **8 s PKJS ETA cache:** Lowered from `12 s` to `8 s` so `15 s` near-arrival watch polls always pull fresh upstream data.

### Layer 3 — Watch C Runtime (`app/src/c/`)
- **False-`"Arrived"` guard:** The hero countdown holds at `in 1m` (`31 s`) locally unless the latest live poll already confirmed `sec_left ≤ 45 s`, avoiding premature arrival vibes when a bus stops at the final intersection.
- **Multi-route `"Arrived"` behavior:** Hides `"to <dest>"` once `sec_left ≤ 30 s` and auto-advances to the next upcoming bus after `12 s` (suppressing the departed route for `35 s` so the next poll cannot flash it back).

## 4. Efficiency & Power Budget

### Cloudflare Workers Free Tier
- **0 extra daily invocations:** Dual-feed fusion runs inside the single `/eta` request (still 1 invocation toward the 100,000/day free limit).
- **Subrequest cap (`50/invocation`):** Eligible Hanoi `/eta` requests use 1–2 VinBus requests + 1 TimBus request (2–3 total). `/etas` batch previews stay **100% VinBus-only** (`allowFusion: false`), capped at 8 stops per call.
- **Selective TimBus gating:** Skipped for HCMC, internal `VB-INT` stops, electric/Metro-only stops (`E*`, `OCT*`, `OCP*`, `SMC*`, `NIA`, `METRO`), overnight (`00:30–04:30 ICT`), and `/etas` previews.
- **Stop-list caching & precheck:** `/nearby` results cache in PKJS for `5 min / 40 m`, and bundled `SCHEDULES` resolve closed/non-GPS stops locally with `0` preview requests.

### Watch Battery & Memory
- **On-demand `SECOND_UNIT` tick:** Subscribed via `hb_tick_set_active(true/false)` only while the Tracker window is visible (zero timer wakeups on Saved Routes, Bus Stops, or error screens).
- **Dirty-only LCD redraws:** `hb_tracker_on_second_tick()` only calls `layer_mark_dirty()` when a visible minute bucket (`in 3m → in 2m`, `Arrived`), wall-clock minute, or auto-roll changes (~95% fewer redraws than 60×/min).
- **Adaptive polling cadence:** `15 s` (`≤ 4 min`), `25 s` (`4–10 min`), `45 s` (`10–20 min`), `60 s` (`> 20 min` or empty).
- **`aplite` RAM headroom:** Fits inside `24.0 KB` (`22,332 B` used, `2,244 B` free heap) using zero-heap vector tables, system Gothic/Bitham fonts, shared tuple/menu helpers, direct top-bar title drawing, compact `app_message_open(352, 160)` buffers, and direct-`Layer` lists + lightweight black/white action sheet on `aplite`.
