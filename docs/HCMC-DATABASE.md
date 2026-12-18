# HCMCBus Database & Transfer Guide (`hcmc-bus`)

> **Status:** Prepared on branch `hcmc-bus` (rebased cleanly onto `hn-bus` with **zero modifications** to HanoiBus files so future `git merge hn-bus` / `git rebase hn-bus` stays conflict-free).
> **Data Source:** Official HCMC Public Transit Portal [`https://buyttphcm.com.vn/Route`](https://buyttphcm.com.vn/Route) backed by EBMS REST API (`https://apicms.ebms.vn`).

---

## 1. File Inventory

| File | Contents | Size / Count |
|---|---|---|
| [`data/hcmc-stops.json`](../data/hcmc-stops.json) | Minified 9-tuple stop catalog compatible with HanoiBus (`data/hanoi-stops.json`) | **5,920 stops** (`672,377 B`) — 5,882 mainland (HCMC + Bình Dương + Bà Rịa–Vũng Tàu) + 38 Côn Đảo; 3,488 disambiguated |
| [`data/hcmc-routes.json`](../data/hcmc-routes.json) | Normalized route & variant metadata (`id`, `no`, `name`, `op`, `headway`, `outDest`, `inDest`, `vars[]`) | **181 routes / 338 variants** (`95,045 B`) |
| [`data/hcmc-route-stops.json`](../data/hcmc-route-stops.json) | Ordered `stopId` sequence per `"<routeId>:<varId>"` | **338 sequences / 14,089 links** (`69,133 B`) |
| [`data/hcmc-meta.json`](../data/hcmc-meta.json) | Manifest with schema, counts, mainland/Côn Đảo bounds, EBMS endpoints, SHA-256 digests | `2,352 B` (`ebms-20261112-0525`) |
| [`data/hcmc-live-sample.json`](../data/hcmc-live-sample.json) | Sample EBMS `predictbystopid` & `getstopsinbounds` payloads + ready-to-use `demo_stops` / `demo_etas` | District 1 (`KTX Trần Hưng Đạo`, `Ga Bến Thành`, `Hàm Nghi`, `ĐH Bách Khoa`) |
| [`scripts/fetch-hcmc-ebms.py`](../scripts/fetch-hcmc-ebms.py) | Stdlib-only live crawler & offline snapshot normalizer | Live (`https://apicms.ebms.vn`) or `--from-snapshot` |
| [`scripts/validate-hcmc-db.py`](../scripts/validate-hcmc-db.py) | Integrity, NFC/control-char, SHA-256, Pebble C limits, and 8-point Haversine validator | Exits `0` only on full pass |
| [`proxy/worker-hcmc.js`](../proxy/worker-hcmc.js) | Drop-in Cloudflare Worker adapter matching `proxy/worker.js` (`/nearby`, `/stops`, `/routes`, `/eta`) | Dual output (`etas[]` + HanoiBus `dt[]`) |

### `data/hcmc-stops.json` Tuple Schema
Indexes `[0..4]` are a 1:1 drop-in match for `data/hanoi-stops.json`; indexes `[5..8]` add HCMC-specific metadata:

```json
[26, "KTX Trần Hưng Đạo · 135", 10.767064, 106.694824, "01,139,152,45,53,56,75,86,88", "Q1 137", 3, "135", "Trần Hưng Đạo"]
```

| Index | Field | Type | Notes |
|---|---|---|---|
| `0` | `id` | `int` | EBMS `StopId` (unique, sorted ascending, fits `int32_t`) |
| `1` | `name` | `string` | NFC-normalized display name; disambiguated with `↔ ` or ` · <hint>` where identical names are `< 250 m` apart |
| `2` | `lat` | `float` | Latitude rounded to 6 d.p. |
| `3` | `lng` | `float` | Longitude rounded to 6 d.p. |
| `4` | `routes` | `string` | Comma-separated sorted route numbers (all `<= 9` UTF-8 bytes) |
| `5` | `code` | `string` | Official stop pole code (e.g. `"Q1 137"`, `"BX14"`, `"BTN"`) |
| `6` | `dirMask` | `int` | Bitmask from `crossRefs` + `variants`: `1` = Outbound (`Đi`), `2` = Inbound (`Về`), `3` = Both |
| `7` | `addr` | `string` | Address / bay number (`""` when identical to raw stop name) |
| `8` | `street` | `string` | Street name (`""` when identical to raw stop name) |

---

## 2. Hanoi (`timbus.vn`) vs HCMC (`buyttphcm.com.vn` / `apicms.ebms.vn`)

| Aspect | HanoiBus (`timbus.vn`) | HCMCBus (`apicms.ebms.vn`) |
|---|---|---|
| **Transport / TLS** | HTTP-only (`https://` returns 404); proxy required for iOS ATS | **HTTPS-native** (`https://apicms.ebms.vn`) |
| **WAF / Blocking** | Requires `Referer` + `X-Requested-With` headers | **Cloudflare WAF** returns `403` to non-VN / datacenter IPs. [`proxy/worker-hcmc.js`](../proxy/worker-hcmc.js) returns `CF_WAF_403` + `directUrl` on `403` so PKJS on a phone in Vietnam can fall back to direct HTTPS `GET` |
| **Live ETA endpoint** | `POST .../Vehicle/action.ashx` (`act=partremained`) | `GET https://apicms.ebms.vn/prediction/predictbystopid/{stopId}` |
| **Vehicles per route** | 1 approaching bus per route-direction | **Multi-bus `arrs[]`** per `(routeId, varId)` — naturally fills a second-bus `"Sau đó"` slot |
| **Direction IDs** | `FleetCode` text prefix `(Đi ...)` / `(Về ...)` | `r` (`routeId`) + `v` (`varId`). **`varId` is NOT always `1`/`2`** (e.g. Route `152` uses `73`/`74`, Route `75` uses `231`); resolve via `hcmc-routes.json` `vars[].out` |
| **Vehicle speed** | `Speed` is always `0` | Real GPS speed in `arrs[].s` (km/h) alongside `t` (sec), `d` (m), `v` (plate) |
| **Same-name stops** | Opposite-side stops usually carry street/prefix (`Đối diện ...`) | **3,928 stops** share identical raw `Name` within 250 m (e.g. all 16 bays of `Trạm Trung chuyển trên đường Hàm Nghi`). Pre-disambiguated in `hcmc-stops.json` with `↔ ` (triggers watch vector `↔`) and ` · <bay/addr>` |
| **Geographic bounds** | Single Hanoi box (`20.53..21.40, 105.28..106.05`) | Expanded 2025/2026 network: **Mainland** (`10.30..11.60, 106.00..107.65`, covering HCMC, Bình Dương, Bà Rịa–Vũng Tàu) + **Côn Đảo** (`8.60..8.80, 106.50..106.75`) |
| **Special lines & quirks** | Standard buses + BRT/VinBus `E*` | Includes **`MRT1`** (Metro Line 1) and **`SWB1`** (Saigon Waterbus). EBMS leaves stale `"Chưa khai thác"` status on active MRT1/Waterbus/Văn Thánh stops, so the catalog filters by valid coords + routes rather than `Status` |
| **Data cleanliness** | Raw TimBus strings clean UTF-8 | Raw EBMS contains 327 NFD strings and 3 Excel `\t` paste artifacts (`8391`, `8412`, `8659`) — all normalized to clean NFC |

---

## 3. Refreshing the Database

### Live Refresh (Run from Vietnam or an unblocked IP)
```bash
python3 scripts/fetch-hcmc-ebms.py --out-dir data
python3 scripts/validate-hcmc-db.py
```

### Offline Snapshot Refresh
```bash
python3 scripts/fetch-hcmc-ebms.py --from-snapshot /path/to/ebms_static_dataset.json.gz --out-dir data
python3 scripts/validate-hcmc-db.py
```

The crawler applies NFC normalization, strips control/tab artifacts, drops zero-coord/zero-route stubs (`492` dropped in `ebms-20261112-0525`), computes `dirMask` from `crossRefs`, disambiguates `< 250 m` same-name clusters, writes all JSON outputs atomically, and updates SHA-256 checksums in `data/hcmc-meta.json`.

---

## 4. HanoiBus → HCMCBus Transfer Playbook

When HanoiBus UX is stable on `hn-bus`, converting it to **HCMCBus** takes only targeted swaps:

1. **Pull latest HanoiBus cleanly onto `hcmc-bus` (zero merge conflicts expected):**
   ```bash
   git checkout hcmc-bus
   git merge hn-bus
   ```
2. **Deploy or swap the Cloudflare Worker (`proxy/worker-hcmc.js`):**
   - Deploy `proxy/worker-hcmc.js` (e.g. `hcmcbus-proxy.<subdomain>.workers.dev`) or replace `proxy/worker.js` on this branch.
   - Because `worker-hcmc.js` emits both `etas[]` and HanoiBus-compatible `dt[]` on `/eta`, plus identical `/nearby` and `/stops` shapes, the watch C app needs **zero wire-protocol changes** to boot on HCMC data.
3. **Update PKJS (`app/src/pkjs/index.js`):**
   - Replace `inHanoi(lat, lng)` / `HANOI_BOUNDS` with `inHcmcBounds(lat, lng)` covering both `mainland` (`10.30..11.60, 106.00..107.65`) and `conDao` (`8.60..8.80, 106.50..106.75`) from `data/hcmc-meta.json`.
   - Point `DEFAULT_PROXY_URL` to your deployed `hcmcbus-proxy` URL and bump storage keys (`hb_stops_v2` → `hcb_stops_v1`, `hb_cfg_v2` → `hcb_cfg_v1`).
   - Replace `DEMO_STOPS` / `DEMO_ETAS` with `demo_stops` / `demo_etas` from [`data/hcmc-live-sample.json`](../data/hcmc-live-sample.json).
   - Update `fetchStopEtasLive(stationId)` to consume `data.etas` (or existing `data.dt`) and, if the worker returns HTTP `502` with `code === 'CF_WAF_403'`, fall back directly from the phone in Vietnam to `GET https://apicms.ebms.vn/prediction/predictbystopid/${stationId}` (normalizing via the same `normalizeEbmsPredictions` helper).
   - Port `shortenStopName` / `shortenDestName` from `proxy/worker-hcmc.js` so offline `/stops` fallback preserves ` · <bay>` suffixes.
   - Update Timeline Pin IDs (`hanoibus-` → `hcmcbus-`), fallback label `'Hanoi'` → `'HCMC'`, and settings HTML title (`HanoiBus Settings` → `HCMCBus Settings`).
4. **Update Watchapp Branding & Metadata (`app/package.json` & `src/c/`):**
   - Generate a fresh Pebble app UUID in `package.json`, rename `shortName` / `longName` / `displayName` to `HCMCBus`, and add `apicms.ebms.vn` to `usesPermissions` `Internet.domains` if direct phone fallback is enabled.
   - Update user-facing `"Not in Hanoi"` text in `app/src/c/windows_start.c` (and store assets/screenshots) to `"Not in HCMC"`.
