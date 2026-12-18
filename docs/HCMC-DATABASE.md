# HCMCBus Database & Transfer Guide (`hcmc-bus`)

> **Status:** Prepared on branch `hcmc-bus` (merged cleanly with `hn-bus` with **zero modifications** to HanoiBus files so future `git merge hn-bus` / `git rebase hn-bus` stays conflict-free).
> **Data Sources:** Official HCMC Public Transit Portal [`https://buyttphcm.com.vn/Route`](https://buyttphcm.com.vn/Route) (`https://apicms.ebms.vn`) merged with the live encrypted VinBus public map API (`https://vbservice-api.vinbus.vn`, `regionCode=hcm`) via [`v-data/`](../v-data/README.md) and [`scripts/integrate-vinbus.mjs`](../scripts/integrate-vinbus.mjs).

---

## 1. File Inventory

| File | Contents | Size / Count |
|---|---|---|
| [`data/hcmc-stops.json`](../data/hcmc-stops.json) | Minified 9-tuple stop catalog compatible with HanoiBus (`data/hanoi-stops.json`) | **5,997 stops** (`680,083 B`) — 5,959 mainland (HCMC + Bình Dương + Bà Rịa–Vũng Tàu) + 38 Côn Đảo; 5,920 EBMS + 77 `VB-INT` VinBus-only (`>= 100000`); 3,501 disambiguated |
| [`data/hcmc-routes.json`](../data/hcmc-routes.json) | Normalized route & variant metadata (`id`, `no`, `name`, `op`, `headway`, `outDest`, `inDest`, `vars[]`, `vbId`, `vbNo`) | **186 routes / 347 variants** (`102,776 B`) — 169 matched to VinBus + 5 VinBus-only (`62-6`, `164`, `GIH1`, `TGC1`, `TIA`) |
| [`data/hcmc-route-stops.json`](../data/hcmc-route-stops.json) | Ordered `stopId` sequence per `"<routeId>:<varId>"` | **347 sequences / 14,230 links** (`69,971 B`) |
| [`data/hcmc-meta.json`](../data/hcmc-meta.json) | Manifest with schema, counts, mainland/Côn Đảo bounds, EBMS + `vinbus` summaries, SHA-256 digests | Full provenance (`ebms-20261112-0525` + VinBus live) |
| [`data/hcmc-live-sample.json`](../data/hcmc-live-sample.json) | Sample EBMS `predictbystopid` & `getstopsinbounds` payloads + ready-to-use `demo_stops` / `demo_etas` | District 1 (`KTX Trần Hưng Đạo`, `Ga Bến Thành`, `Hàm Nghi`, `ĐH Bách Khoa`) |
| [`v-data/`](../v-data/README.md) | Dual-city (`hn` + `hcm`) VinBus WebCrypto AES-256-CBC client, CLI tracker, standalone worker, and live HCMC capture ([`sample-live-hcm.json`](../v-data/sample-live-hcm.json)) | Auto-detects region from coords (`hn` / `hcm`) |
| [`scripts/fetch-hcmc-ebms.py`](../scripts/fetch-hcmc-ebms.py) | Stdlib-only EBMS live crawler & offline snapshot normalizer | Live (`https://apicms.ebms.vn`) or `--from-snapshot` |
| [`scripts/integrate-vinbus.mjs`](../scripts/integrate-vinbus.mjs) | Dual-city (`--city hcm \| hn`) VinBus catalog & route integrator | Enriches `vbId`/`vbNo`, appends `VB-INT` stops & VinBus-only routes |
| [`scripts/validate-hcmc-db.py`](../scripts/validate-hcmc-db.py) | Integrity, NFC/control-char, SHA-256, Pebble C limits, `8b` VinBus checks, and 10-point Haversine validator | Exits `0` only on full pass |
| [`proxy/worker-hcmc.js`](../proxy/worker-hcmc.js) | Drop-in Cloudflare Worker v2.0 (`/nearby`, `/stops`, `/routes`, `/eta`) with VinBus live primary + EBMS fallback | Dual output (`etas[]` + `dt[]`) + `routes[].scheduled`; no CF 403 block |

### `data/hcmc-stops.json` Tuple Schema
Indexes `[0..4]` are a 1:1 drop-in match for `data/hanoi-stops.json`; indexes `[5..8]` add HCMC-specific metadata:

```json
[26, "KTX Trần Hưng Đạo · 135", 10.767064, 106.694824, "01,139,152,45,53,56,75,86,88", "Q1 137", 3, "135", "Trần Hưng Đạo"]
```

| Index | Field | Type | Notes |
|---|---|---|---|
| `0` | `id` | `int` | EBMS `StopId` (`< 100000`, `isInternalStation=0` on VinBus) or VinBus internal station ID (`>= 100000`, `code="VB-INT"`, `isInternalStation=1`); unique, sorted ascending, fits `int32_t` |
| `1` | `name` | `string` | NFC-normalized display name; disambiguated with `↔ ` or ` · <hint>` where identical names are `< 250 m` apart |
| `2` | `lat` | `float` | Latitude rounded to 6 d.p. |
| `3` | `lng` | `float` | Longitude rounded to 6 d.p. |
| `4` | `routes` | `string` | Comma-separated sorted route numbers (all `<= 9` UTF-8 bytes) |
| `5` | `code` | `string` | Official stop pole code (e.g. `"Q1 137"`, `"BX14"`, `"BTN"`) or `"VB-INT"` for VinBus-only internal stations |
| `6` | `dirMask` | `int` | Bitmask from `crossRefs` + `variants`: `1` = Outbound (`Đi`), `2` = Inbound (`Về`), `3` = Both |
| `7` | `addr` | `string` | Address / bay number (`""` when identical to raw stop name) |
| `8` | `street` | `string` | Street name (`""` when identical to raw stop name) |

---

## 2. Hanoi (`timbus.vn`) vs HCMC (`buyttphcm.com.vn` / `apicms.ebms.vn`) + VinBus (`vbservice-api.vinbus.vn`)

| Aspect | HanoiBus (`timbus.vn` + `vinbus`) | HCMCBus (`apicms.ebms.vn` + `vinbus`) |
|---|---|---|
| **Transport / TLS** | TimBus HTTP-only; VinBus HTTPS-native | **Both HTTPS-native** (`vbservice-api.vinbus.vn` & `apicms.ebms.vn`) |
| **WAF / Blocking** | TimBus requires `Referer` + `X-Requested-With`; VinBus works globally | EBMS has Cloudflare WAF `403` on datacenter IPs, **solved by VinBus** (`vbservice-api.vinbus.vn` answers globally with zero Cloudflare blocks). [`proxy/worker-hcmc.js`](../proxy/worker-hcmc.js) uses VinBus primary live ETA and keeps `CF_WAF_403` + `directUrl` on explicit/fallback EBMS failures |
| **Live ETA endpoints** | `POST .../Vehicle/action.ashx` (`act=partremained`) or VinBus `regionCode=hn` | Primary: VinBus `GET /client/station/estimate_bus_to_station?regionCode=hcm&stationId={id}&group=1&isInternalStation={0\|1}` (AES-256-CBC hex payload). Fallback: `GET https://apicms.ebms.vn/prediction/predictbystopid/{stopId}` |
| **Stop ID compatibility** | TimBus `StationID` works directly on VinBus (`isInternalStation=0`); `>= 100000` needs `isInternalStation=1` | **Same direct equivalence:** EBMS `StopId` (`< 100000`) works directly on VinBus with `isInternalStation=0`; `VB-INT` (`>= 100000`) uses `isInternalStation=1` |
| **Vehicles & schedules** | 1 live bus per route-dir on TimBus; VinBus also emits `type===1` scheduled departures | **Multi-bus** on both VinBus (`buses[]`) & EBMS (`arrs[]`). VinBus `type === 1` (`routes[].scheduled`) is kept separate from live `etas[]`/`dt[]` so idle stops do not spoof moving buses |
| **Direction IDs** | `FleetCode` `(Đi ...)` / `(Về ...)` on TimBus; `direction=1/0` on VinBus | VinBus unified: `direction === 1` Outbound (`dir=1`), `direction === 0` Inbound (`dir=2`), or `dir=1` when `inDest` is empty. EBMS fallback resolves `r` (`routeId`) + `v` (`varId`) via `hcmc-routes.json` `vars[].out` |
| **Special lines & VinBus-only routes** | `Metro 2A`, `Metro 3`, `NIA`, `E10`, `E11TC`, `OCP1/2`, `OCT1/2`, `SMC1` | Includes **`MRT1`** (`vbNo="MRT01"`), **`SWB1`** (`vbNo="Water Bus 01"`), and VinBus-only routes **`62-6`**, **`164`**, **`GIH1`**, **`TGC1`** (The Global City), **`TIA`** (TSN Terminal T3). Stale EBMS `"Chưa khai thác"` flags ignored |
| **Same-name stops** | Opposite-side stops usually carry street/prefix | **3,501 disambiguated** `< 250 m` clusters (`↔ ` or ` · <bay/addr>`, e.g. all 16 bays of `Trạm Trung chuyển trên đường Hàm Nghi`) |
| **Geographic bounds** | Single Hanoi box (`20.53..21.40, 105.28..106.05`) | Expanded 2025/2026 network: **Mainland** (`10.30..11.60, 106.00..107.65`, covering HCMC, Bình Dương, Bà Rịa–Vũng Tàu) + **Côn Đảo** (`8.60..8.80, 106.50..106.75`) |
| **Data cleanliness** | Raw TimBus strings clean UTF-8 | Normalized NFC (`cleanText` + `cleanStopLabel`), stripping tabs, control chars, and stray trailing dots |

---

## 3. Refreshing the Database

### Full Live Refresh (EBMS + VinBus)
```bash
# 1. Refresh EBMS base catalog (from Vietnam or unblocked IP)
python3 scripts/fetch-hcmc-ebms.py --out-dir data

# 2. Enrich routes & merge live VinBus HCMC stops/routes (Tan Son Nhat T3, Global City, etc.)
node scripts/integrate-vinbus.mjs --city hcm --data-dir data --out-dir data

# 3. Validate integrity, SHA-256 digests, Pebble C limits, and geo probes
python3 scripts/validate-hcmc-db.py
```

### Offline EBMS Snapshot + Live VinBus Refresh
```bash
python3 scripts/fetch-hcmc-ebms.py --from-snapshot /path/to/ebms_static_dataset.json.gz --out-dir data
node scripts/integrate-vinbus.mjs --city hcm --data-dir data --out-dir data
python3 scripts/validate-hcmc-db.py
```

You can also test VinBus integration against Hanoi into a temporary output directory without modifying `data/hanoi-stops.json`:
```bash
node scripts/integrate-vinbus.mjs --city hn --data-dir data --out-dir /tmp/hn-vinbus-test
```

The pipeline applies NFC normalization, strips control/tab/trailing-dot artifacts, drops zero-coord/zero-route stubs (`492` dropped from EBMS), computes `dirMask` from `crossRefs`, disambiguates `< 250 m` same-name clusters, enriches VinBus `vbId`/`vbNo` links, integrates missing VinBus stops (`VB-INT`) and routes, writes all JSON outputs atomically, and updates SHA-256 checksums in `data/hcmc-meta.json`.

---

## 4. HanoiBus → HCMCBus Transfer Playbook

When HanoiBus UX is stable on `hn-bus`, converting it to **HCMCBus** takes only targeted swaps:

1. **Pull latest HanoiBus cleanly onto `hcmc-bus`:**
   ```bash
   git checkout hcmc-bus
   git merge hn-bus
   ```
2. **Deploy or swap the Cloudflare Worker (`proxy/worker-hcmc.js` v2.0):**
   - Deploy `proxy/worker-hcmc.js` (e.g. `hcmcbus-proxy.<subdomain>.workers.dev`) or copy it over `proxy/worker.js` on this branch.
   - `/eta` queries `vbservice-api.vinbus.vn` directly inside Cloudflare Workers (with 15s edge cache + WebCrypto AES-256-CBC decryption + automatic EBMS fallback) and emits both rich `etas[]` (+ `routes[].scheduled`) and HanoiBus-compatible `dt[]`, so the watch C app needs **zero wire-protocol changes** to boot on HCMC data with live global ETAs.
   - `/nearby` returns `isInternal: true` for `VB-INT` stops (`>= 100000`). PKJS should pass `&internal=1` on `/eta` when `stop.isInternal` (or `stop.id >= 100000`), though the worker also detects `stationId >= 100000` automatically.
3. **Update PKJS (`app/src/pkjs/index.js`):**
   - Replace `inHanoi(lat, lng)` / `HANOI_BOUNDS` with `inHcmcBounds(lat, lng)` covering both `mainland` (`10.30..11.60, 106.00..107.65`) and `conDao` (`8.60..8.80, 106.50..106.75`) from `data/hcmc-meta.json`.
   - Point `DEFAULT_PROXY_URL` to your deployed `hcmcbus-proxy` URL and bump storage keys (`hb_stops_v2` → `hcb_stops_v1`, `hb_cfg_v2` → `hcb_cfg_v1`).
   - Replace `DEMO_STOPS` / `DEMO_ETAS` with `demo_stops` / `demo_etas` from [`data/hcmc-live-sample.json`](../data/hcmc-live-sample.json).
   - Update `fetchStopEtasLive(stationId)` to consume `data.etas` (or existing `data.dt`), optionally render `routes[].scheduled` when no live buses are en route, and retain `CF_WAF_403` direct phone fallback to `GET https://apicms.ebms.vn/prediction/predictbystopid/${stationId}` if EBMS fallback is triggered from an unblocked VN client.
   - Port `shortenStopName` / `shortenDestName` from `proxy/worker-hcmc.js` so offline `/stops` fallback preserves ` · <bay>` suffixes.
   - Update Timeline Pin IDs (`hanoibus-` → `hcmcbus-`), fallback label `'Hanoi'` → `'HCMC'`, and settings HTML title (`HanoiBus Settings` → `HCMCBus Settings`).
4. **Update Watchapp Branding & Metadata (`app/package.json` & `src/c/`):**
   - Generate a fresh Pebble app UUID in `package.json`, rename `shortName` / `longName` / `displayName` to `HCMCBus`, and add `vbservice-api.vinbus.vn` (and optionally `apicms.ebms.vn`) to `usesPermissions` `Internet.domains`.
   - Update user-facing `"Not in Hanoi"` text in `app/src/c/windows_start.c` (and store assets/screenshots) to `"Not in HCMC"`.

