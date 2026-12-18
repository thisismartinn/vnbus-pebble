# v-data — VinBus Hanoi & HCMC live data: learnings, guide, client & proxy

Everything learned on 18 Dec 2026 while exploring how HanoiBus & HCMCBus (`vnbus-pebble`)
can track buses from the public VinBus map at <https://maps.vinbus.vn/hn> and
<https://maps.vinbus.vn/hcm>. It contains the working dual-city client, a terminal tracker,
an HTTPS proxy for PKJS, real captured samples for both cities, and this write-up.

On `hn-bus`, `v-data/` fills the TimBus `No live GPS` gap (`E01–E11`, Metro 2A/3, `OCT`/`OCP`,
route `49`, CNG `142–163`). On `hcmc-bus`, VinBus (`regionCode=hcm`) also bypasses the
Cloudflare WAF blocking `apicms.ebms.vn` outside Vietnam, adds missing electric/airport/river
routes (`TIA`, `TGC1`, `GIH1`, `164`, `62-6`), and accepts HCMC EBMS `StopId`s directly with
`isInternalStation=0`.

**Status: verified live for both Hanoi (`hn`) and Ho Chi Minh City (`hcm`).**
- **Hanoi:** Stop `160705` (Đối diện cổng Parabol ĐH Bách Khoa – 64 Giải Phóng) and TimBus
  `StationID=157` returned 11 routes and live vehicles with `isInternalStation=0/1`.
- **HCMC:** EBMS `StopId=7274` (Sân khấu Sen Hồng, Q1) returned 26 route groups and 20 live
  vehicles; VinBus internal stop `139929` (Vinhomes Grand Park) returned live `D4`/`180`;
  `139836` (`TIA` TSN T3) returned live scheduled departures (`scheduled[]`).

> **Use it like a person, not a scraper.** This is unofficial interoperability with the same
> unauthenticated API the public map uses. The "encryption" is not access control — the key
> is shipped to every visitor in `env.js`. Poll no faster than the website does (20 s per
> stop), use the caches, don't republish bulk data, and expect the API to change without
> notice. Use it with proper, good faith usage.

## Contents

| File | What |
|---|---|
| `README.md` | This document: all findings, endpoint reference (HN + HCMC), guides, caveats, probe log |
| `client.mjs` | Zero-dependency `Vinbus` client: decrypt, auto `detectRegion(lat, lng)`, NFC cleaning, scheduled departures, `toWatchEtaPayload()` |
| `track.mjs` | Terminal tracker: nearest stops (auto-detects `hn`/`hcm`), live arrivals, `--watch`, `--json` |
| `worker.mjs` | Cloudflare Worker handler: `/health`, `/near`, `/nearby`, `/arrivals`, `/eta`, `/routes`, TTL cache, optional `PROXY_TOKEN` |
| `local-server.mjs` | Runs `worker.mjs` on `localhost:8787` for testing / LAN |
| `wrangler.toml` | Worker deploy config |
| `sample-live.json` | Real Hanoi capture (`stationId=160705`, `regionCode=hn`) |
| `sample-live-hcm.json` | Real HCMC capture (`7274` EBMS city ID, `139929` VGP internal, `139836` TSN `TIA`) |

No build step and no npm install — Node 18+ only.

---

## 1. Quick start

```bash
# from the repo root (vnbus-pebble/)

# Nearest stops to a GPS fix (region auto-detected: hn or hcm)
node v-data/track.mjs --lat 21.0049 --lng 105.8412             # Hanoi (Bách Khoa)
node v-data/track.mjs --lat 10.7671 --lng 106.6948             # HCMC (Quận 1)

# Live arrivals for one stop (one poll)
node v-data/track.mjs --station 160705                         # Hanoi internal cluster
node v-data/track.mjs --station 157 --region hn                # Hanoi TimBus StationID directly
node v-data/track.mjs --station 7274 --region hcm              # HCMC EBMS StopId directly
node v-data/track.mjs --station 139929 --region hcm --watch    # HCMC VinBus internal stop

# Nearest stop #2 from a GPS fix, live arrivals
node v-data/track.mjs --lat 10.7671 --lng 106.6948 --pick 2

# Machine-readable (normalised shape for the watch)
node v-data/track.mjs --station 7274 --region hcm --json

# Proxy for PKJS / phone / LAN
node v-data/local-server.mjs                 # http://localhost:8787
cd v-data && npx wrangler deploy             # optional: Cloudflare Workers
```

CLI options: `--lat`, `--lng`, `--station <id>`, `--pick <n>` (1-based), `--watch`,
`--interval <sec>` (default 20), `--r <metres>` (default 600), `--internal 0|1` (auto-detected
from station detail or `id >= 100000` when omitted), `--region hn|hcm` (auto-detected from
`--lat`/`--lng`, default `hn`), `--json`, `--help`.

Sample output:

```
160705 (hn) · Đối diện cổng Parabol ĐH Bách Khoa - 64 Giải Phóng · Đối diện cổng Parabol ĐH Bách Khoa - 62 Giải Phóng
22:23:07 · 3 live route(s), 8 idle · fetched 2026-12-18T15:23:07.324Z

  #  ROUTE  NEXT     AFTER    DIST    SPEED   PLATE       AGE   DIR  TERMINUS
  1  32     0p 44s   3p 27s   380 m   0 km/h  29F05200    5s    ▲    BX Giáp Bát
  2  32     3p 27s   27p 05s  1.4 km  8 km/h  29F05281    9s    ▲    BX Giáp Bát
  3  21B    3p 46s            1.2 km  15 km/h 29E29066    9s    ▲    UBND xã Duyên Thái
  4  21A    4p 11s   33p 14s  1.3 km  17 km/h 29E55927    7s    ▲    BX Giáp Bát
  5  32     27p 05s           9.6 km  31 km/h 29F05192    7s    ▲    BX Giáp Bát
  6  21A    33p 14s           12.7 km 20 km/h 29E55940    220s  ▲    BX Giáp Bát

  IDLE ROUTES
  25     ▼ BX Giáp Bát                           Last trip departed at 21:00
  28     ▲ Bến xe Nước Ngầm                      Last trip departed at 21:30
  ...
```

`NEXT` / `AFTER` are server ETAs in `minutes p seconds s` for the next two vehicles **on the
same route**; `AGE` is seconds since that vehicle's `lastUpdateTime` (watch it — one bus was
already 220 s stale).

---

## 2. How the VinBus web map works (discovery notes)

1. `https://maps.vinbus.vn/hn` is an Angular SPA served by nginx. `index.html` loads
   `env.js` *before* the app bundle with the comment "Runtime config (decrypt key)".
2. `env.js` contains:

   ```js
   window.userEnvironment = { decryptKey: "ViNbus2o21#K3(y)th3BUSNiElectric" };
   ```

3. At capture time `index.html` referenced `main-7RJJBCKH.js`, which lazy-loads
   `chunk-TZHL67V6.js` (home module) and shares `chunk-4TKL4TU6.js` (vendor + CryptoJS +
   API client + app services). File names are content-hashed and change on deploy.
4. Inside `chunk-4TKL4TU6.js`:

   ```js
   var r5 = { production: true, serverUrl: "https://vbservice-api.vinbus.vn", decryptKey: "" };
   var Hx = window.userEnvironment; Hx && Object.assign(r5, Hx);
   ```

   An HTTP interceptor prefixes `serverUrl` for relative URLs. There is **no auth token,
   cookie or API key**.
5. Every response (including 4xx/5xx error bodies) is a JSON string of hex:
   `hex(16-byte IV ‖ AES-256-CBC(PKCS#7) ciphertext)`, key = UTF-8 bytes of `decryptKey`
   (32 chars → AES-256), plaintext = JSON (sometimes a plain string). Decrypt code:

   ```js
   const bytes = hexToBytes(hex);
   const iv = bytes.subarray(0, 16);
   const plain = await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, key, bytes.subarray(16));
   JSON.parse(new TextDecoder().decode(plain));
   ```

   `client.mjs` does exactly this with WebCrypto; no CryptoJS needed.
6. Requests need no special headers. Sending `Origin: https://maps.vinbus.vn` +
   `Referer: https://maps.vinbus.vn/` is enough; CORS preflight allows only that web origin
   (irrelevant to Workers/PKJS/native clients, harmless to mimic).
7. The website polls live data at a fixed cadence: **20 s** for the station-detail page
   (`setInterval(..., 2e4)`), **30 s** for the navigation multi-stop feed.

---

## 3. Endpoint reference

Base URL: `https://vbservice-api.vinbus.vn`. Region codes from `/client/route/regions`:
`hn` (Hà Nội, id 2), `hcm` (1), `pq` (4), `nt` (12), `qn` (14). All paths below are `GET`
unless noted; all responses are encrypted (hex string) unless marked plain.

| Endpoint | Purpose / notes |
|---|---|
| `/client/route/regions` | Region list: `id`, `code`, `title`, bounding `region`, `centralPoint`, `allowBuyTicket` |
| `/client/route/list?regionCode=hn` | All routes: `id`, `routeId`, `routeNo`, `routeName`, `routeType`, `operationTime`, `headway`, `normalTicket`, `fareMin/Max`, `isInternalRoute`, `routeAlerts[]`, … |
| `/client/route/detail?routeId=32&regionCode=hn` | `stations[]` (`stationOrder`, `stationDirection`, `stationName`, coords, `stationType`), `timeTableIn/Out`, `outBoundDescription`, `inBoundDescription`, `orgs`, fares, `forwardRouteId`/`backwardRouteId` (null on route 32) |
| `/client/route/timeline?routeId=32&regionCode=hn&weekday=0..6` | Scheduled departures: `timeTableOut`, `timeTableIn`, `timeTableOutFull`, `timeTableInFull` (comma-separated seconds after midnight; 138 entries for route 32). `weekday` 0–6 accepted, 7/8 → 400. 0 is likely Sunday (not verified against a calendar) |
| `/client/station/near?lat=&lng=&r=600&regionCode=hn` | Nearby stops (`r` metres). Fields: `stationId`, `stationName`, `stationAddress`, `lat`, `lng`, `isInternalStation`, `referCityStationId`, `arrRouteNo[]`, `distanceToUser` (always 0 — compute haversine yourself) |
| `/client/station/detail?stationId=&regionCode=hn` | `stationInfo` (`isInternalStation`, coords, name) + `allRouteThroughStation[]` (`routeId`, `routeNo`, `direction`, `order`) |
| `/client/station/estimate_bus_to_station?regionCode=hn&stationId=&group=1&isInternalStation=0\|1` | **Live arrivals**, grouped per route (`group=1`) or flat vehicles (`group=0`). The one to use |
| `/client/station/bus_detail?regionCode=hn&stationId=&routeId=&busId=` | One live vehicle: adds `lat`, `lng`, `deg` (heading), `routeStatus`, `routeNo`, `routeName`, `departureTime` |
| `/client/station/estimate_bus_to_station_multi` `POST` multipart (`regionCode`, `data`) | Exists in the bundle; all tested `data` shapes → 400 `{"errorCode":"BAD_REQUEST","message":"Dữ liệu truyền lên không đúng format"}`. Not needed |
| `/client/station/bus_coordinates?busId=` | In the bundle but currently `404 Route ... not found`. Use `bus_detail` for coordinates |
| `/client/navigation` `POST` JSON `{startPoint, endPoint, regionCode, maxWay:4, maxRoute, ignoreTime:1, filterRouteType}` | Journey planner in the bundle. **Not probed** |
| `/client/geo_coding/search` `POST` `{regionCode, content}` / `/client/geo_coding/reverse?lat=&lng=` | Address search. Returned **plain** (not decrypted) in the bundle code. **Not probed** |
| `/client/system/stores?regionCode=hn` | Ticket stores. **Not probed** |

### 3.1 `estimate_bus_to_station` — the live endpoint

`group=1` (default, what the station page uses) returns an array of route groups:

```jsonc
{
  "id": 194, "routeId": 32, "routeNo": "32",
  "routeName": "Bến xe Giáp Bát - Nhổn",
  "direction": 0,                 // 0 = outbound (▲), 1 = inbound (▼)
  "color": "#34b67a",
  "headway": "5 - 8 - 10 - 20",
  "operationTime": "",
  "isInternalRoute": false, "routeType": 1, "isFirstStation": false,
  "statusCode": 0,                // 0 = running + live buses, 1 = finished for today
  "message": "Every day there are 138 trip",   // or "Last trip departed at 21:00", …
  "secondsPerTrip": 720,
  "list": [
    {
      "id": 1408517, "busId": "29F05167", "vehicleNumber": "29F05167",
      "speed": 27.99,             // km/h
      "distance": 171.9,          // metres remaining to this stop
      "time": 20,                 // ETA seconds (server model)
      "lastUpdateTime": "2026-12-18T22:16:28+07:00",
      "type": 0,                  // 0 = live vehicle; 1 = placeholder (ignore for countdowns)
      "direction": 0, "routeType": 1,
      "currentStationId": 328, "nextStationId": 157
    }
    // … more live vehicles of the SAME route, then possibly placeholders
  ]
}
```

- **Multiple vehicles per route** are returned (route 32 had 5 at one point) → the "Sau đó"
  next-bus slot is real data, not extrapolation.
- When no bus is live, `list` holds placeholders like
  `{"vehicleNumber":" Expected time ","speed":-1,"info":"Last trip","status":"22:14 ","type":1,"routeType":1}`
  and `statusCode: 1` with a `message` (`"Last trip departed at 21:00"`,
  `"Over operation time, no more bus"`, `"This route is not working today"`). Some routes
  return Vietnamese messages (`"Đã hết giờ hoạt động"`, `"Không có xe"`,
  `"Chuyến cuối xuất bến lúc 20:50"`). Treat `type === 1` as "no live vehicle" and use
  `message` as the reason.
- `statusCode` was `0` (live), `1` (finished/temporarily no buses) or `undefined` on a route
  that is "not working today".
- Some internal routes put a human sentence in `message` even while live
  (`"Xe đến trong 8 phút 50 giây (🟢)"`); the `list` entries are still authoritative.
- **`group=0`** returns a flat array of live vehicles `{id, busId, routeId, vehicleNumber,
  speed, distance, time, lastUpdateTime, type, direction, currentStationId, nextStationId,
  routeType}` with **no** route name/number, direction label, colour or per-route status
  metadata. `group=1` is strictly more useful; `group=0` was only observed for comparison.
- `isInternalStation` should match the stop's flag from `/station/near` or `/station/detail`;
  the client auto-detects it in `track.mjs` and the proxy. At non-internal stops (e.g. 634)
  the flag was 0 and irrelevant. At `isInternalStation: true` stops the server pools the
  whole stop cluster (see §5).
- Only **one** stop's estimate is needed at a time; `group=1` already returns both
  directions of the cluster when applicable, and every route serving it.

### 3.2 Deriving direction labels (`▲` / `▼` + terminus)

Across both Hanoi and HCMC, VinBus labels the two ends of `routeName` (`A - B`) consistently:
- `direction: 1` is **Outbound** (`outDest`, heading toward 2nd terminus `B`, e.g. Hanoi `32` → `Nhổn`, HCMC `01` → `BX Chợ Lớn`, HCMC `152` → `SB TSN`)
- `direction: 0` is **Inbound** (`inDest`, heading toward 1st terminus `A`, e.g. Hanoi `32` → `BX Giáp Bát`, HCMC `01` → `Ga Ba Son`, HCMC `152` → `KDC Trung Sơn`)

*(Note: in `v-data` raw JSON, `arrow` keeps `'up'` for `direction === 0` and `'down'` for `direction === 1` for backwards compatibility, while `outDest` / `inDest` and `toWatchEtaPayload()` map `dir: 1` Outbound / `dir: 2` Inbound consistently with HanoiBus and HCMCBus.)*

The terminus for each direction comes from `/client/route/detail`:

1. Group `stations[]` by `stationDirection`.
2. Take the station with the **highest `stationOrder`** in each direction.
3. Strip `(A) ` / `(B) ` prefixes and stray trailing periods.

Fallback if `route/detail` fails: split `routeName` on ` - ` — direction 0 takes the first
part (`A`), direction 1 the last part (`B`). Cached 24 h per route in `client.mjs`.

**Direct city `StationID` / `StopId` equivalence:** Both Hanoi TimBus IDs (e.g. `157`, `171`, `452`)
and HCMC EBMS `StopId`s (e.g. `26`, `506`, `7274`, `7790`) work directly on VinBus
`estimate_bus_to_station` with `isInternalStation=0`. VinBus-only internal IDs (`>= 100000`,
such as HCMC `TIA` `139836` or VGP `139929`) require `isInternalStation=1`.

### 3.3 Schedules (fallback only)

`/client/route/timeline` gives scheduled departure times per weekday as seconds after
midnight (`18000` = 05:00). `route/detail` also embeds `timeTableIn`/`timeTableOut` and
`operationTime` (e.g. E01 `05:00-21:00`, Metro 2A `05:30 - 22:00`). Some shuttle routes such
as HCMC `TIA` also return upcoming scheduled departures (`type: 1`, `"Lịch xuất bến"`,
numeric `time >= 0`). `client.mjs` collects those separately into `scheduled[]` so they
never mix into live `buses[]`.

---

## 4. Coverage (`hn` & `hcm`, 18 Dec 2026)

### Hanoi (`regionCode=hn`) — 176 routes
- `routeType: 1` (bus): 173 routes (33 flagged `isInternalRoute: true`)
- `routeType: 3` (metro): 2 — **Metro 2A** Cát Linh – Hà Đông, **Metro 3** Nhổn – Ga Hà Nội
- `routeType: 6`: 1 — **NIA** Tuyến Nội Khu Sân Bay T1–T2
- VinBus electric & special: **E01–E11**, `E06TC`/`E07TC`/`E11TC`, **OCT1/OCT2**, **OCP1/OCP2**, **NIA**, **SMC1**, **43**, **49**, **BRT01**, CNG **142–163**, plus city routes **01–163**.

### Ho Chi Minh City (`regionCode=hcm`) — 178 routes
- **17 internal routes** (`isInternalRoute: true`), including VinBus electric **D4**, **179**, **180**, **TGC1** (The Global City), **TIA** (TSN T1–T2–T3 shuttle), **GIH1** (Suối Tiên – GIHUB), plus **32, 33, 38, 45, 53, 64, 93, 127, 140, 148, 150**.
- **Metro & Waterbus:** **MRT01** (`routeId=384`, `routeType=2`, matches EBMS `MRT1`) and **Water Bus 01** (`routeId=10951`, `routeType=101`, matches EBMS `SWB1`).
- **5 routes missing from the static EBMS dump:** **`62-6`**, **`164`**, **`GIH1`**, **`TGC1`**, **`TIA`** (plus internal Vinhomes Grand Park stops on **`179`**, **`180`**, **`D4`**). *(Test stub `10010` "Hỗ trợ kĩ thuật" is excluded during DB integration.)*
- Live ETA verified for both EBMS city stops (`7274` with `isInternalStation=0`: 20 live vehicles across 26 route groups) and VinBus internal stops (`139929` VGP, `139836` TSN `TIA`).

---

## 5. Stop model quirks (important for the nearest-stop UI)

- **Duplicate poles.** The same physical pole appears under two ids, 0.3–0.5 m apart:
  an "internal" record and a city-feed record, with different route lists. Examples near
  Bách Khoa (21.0049, 105.8412):

  | ids | distance apart | names |
  |---|---|---|
  | `160705` + `110600` | 0.3 m | Đối diện cổng Parabol ĐH Bách Khoa – 64 Giải Phóng / Đối diện Đại học Bách Khoa HN |
  | `110606` + `160729` | 0.3 m | Đại học Bách Khoa Hà Nội / Gần cổng Parabol ĐH Bách Khoa – 17 Giải Phóng |
  | `110599` + `160375` | 0.5 m | Khách sạn Kim Liên (both) |
  | `110605` + `160643` | 0.3 m | Đối diện Bệnh viện Bạch Mai / 175-177 Giải Phóng |

  Calling the estimate endpoint on `160705` returns the **union** of routes for the
  cluster (11 routes: 03A, 25, 28, 32, 41, 142, E08, 08B, 08BCT, 21A, 21B); `110600` returned
  the same 11. `110606` returned 9 routes for its cluster.
- **`client.stationsNear()` collapses duplicates within 1.5 m** by default (`dedupe: true`,
  `dedupeWithin: 1.5`), unions `arrRouteNo`, and records `mergedStationIds`. Raw rows are
  available with `dedupe: false`.
- **Opposite sides of the street stay distinct** — the two sides at Bách Khoa are 33–48 m
  apart with opposite route directions (e.g. stop `160192` is the other side of `160705`:
  08B dir 0 vs dir 1, 25 dir 0 vs dir 1, 32 dir 1 vs dir 0). Never auto-merge by name;
  always let the user confirm the side (same "wrong-side trap" as the TimBus design).
- **`distanceToUser` is always 0** from `/station/near` — the clients here compute haversine
  (`haversineMetres()` in `client.mjs`).
- `isInternalStation` stops: the estimate returns pooled routes of the cluster, each with
  its own `direction`; a single stop id can therefore list routes from both sides. Use
  `route.direction` / `bus.direction` for the arrow and terminus, not the stop id alone.

---

## 6. Normalised shape (`/arrivals` and `--json`)

```jsonc
{
  "stationId": 160705,
  "region": "hn",
  "group": 1,
  "fetchedAt": "2026-12-18T15:23:07.324Z",
  "isInternalStation": true,          // added by proxy; CLI --json wraps stop/isInternalStation around it
  "stop": { "stationId": 160705, "stationName": "…", "stationAddress": "…", "lat": 21.004917, "lng": 105.8412, "isInternalStation": true }, // CLI --json only
  "routes": [
    {
      "routeId": 32, "routeNo": "32", "routeName": "Bến xe Giáp Bát - Nhổn",
      "direction": 0, "arrow": "up",          // "up" = ▲ (dir 0), "down" = ▼ (dir 1)
      "terminus": "BX Giáp Bát",
      "color": "#34b67a", "headway": "5 - 8 - 10 - 20", "operationTime": "",
      "statusCode": 0, "message": "Every day there are 138 trip",
      "routeType": 1, "isInternalRoute": false,
      "live": true,
      "next":  { "busId": "29F05200", "plate": "29F05200", "seconds": 44, "minutes": 1, "metres": 380, "speedKmh": 0, "direction": 0, "lastUpdateTime": "…", "currentStationId": 328, "nextStationId": 157, "afterSeconds": 207 },
      "after": { "seconds": 207, "…": "…" },
      "buses": [ /* every live vehicle of this route, soonest first, each with afterSeconds */ ]
    }
  ],
  "arrivals": [ /* all live vehicles across routes, sorted by seconds, each with routeNo/routeId/direction/arrow/terminus/color */ ]
}
```

- `routes` ordering: live routes first (soonest bus first), then idle routes in upstream
  order.
- `minutes = max(0, round(seconds / 60))` (matches the watch's integer "p" hero);
  `seconds` is exact and should drive the local countdown.
- `metres = round(distance)`, `speedKmh = round(speed × 10) / 10`, `plate` = upstream
  `vehicleNumber`.
- `afterSeconds` = ETA of the next vehicle on the **same route**, or `null` — this is what
  fills the "Sau đó" row.
- `lastUpdateTime` is ISO-8601 with `+07:00`. Compute age against the phone clock; treat
  age > 30 s (UI-REVIEW threshold) as stale. Do not trust a vehicle whose timestamp stops
  advancing.

---

## 7. Proxy guide

`worker.mjs` is a read-only HTTPS proxy (runs as a Cloudflare Worker or via
`local-server.mjs`). It exists to (a) decrypt + flatten, (b) cache so watch/PKJS refreshes
don't multiply upstream calls, and (c) give the phone one stable JSON shape. It is
independent of the repo-root `proxy/worker.js` (the `hanoibus-proxy` TimBus worker); its
worker name is `vnbus-proxy`.

```bash
# local
node v-data/local-server.mjs                       # http://localhost:8787
# deploy (free Workers plan is enough)
cd v-data && npx wrangler deploy
# optional shared secret
cd v-data && npx wrangler secret put PROXY_TOKEN
```

| Route | Query | Returns |
|---|---|---|
| `GET /health` | — | `{ ok, service, regions: ["hn", "hcm"], time }` |
| `GET /near` | `lat`, `lng`, `r=600`, `region` (auto-detected) | `{ lat, lng, radius, region, fetchedAt, stops[] }` (deduped, `distanceM`, `mergedStationIds`, `cityStationId`, `arrRouteNo`) |
| `GET /nearby` | `lat`, `lng`, `dis=600`, `route=`, `region` (auto-detected) | `{ count, region, source: "vinbus", stops[] }` (`id`, `name`, `lat`, `lng`, `dist`, `dir`, `isInternal`, `cityStationId`, `routes`) |
| `GET /arrivals` | `stationId`, `internal=0\|1` (auto if omitted), `ttl=15`, `region=hn` | `{ ...normalised arrivals, isInternalStation }` |
| `GET /eta` | `stationId`, `internal=0\|1` (auto if omitted), `ttl=15`, `region=hn` | `{ success, st, source: "vinbus", region, etas[], dt[], routes[] }` (watch/PKJS format) |
| `GET /routes` | `region=hn` | `{ region, routes }` |

- Auto-region detection: omitting `region` on `/near` or `/nearby` uses `detectRegion(lat, lng)` (`hn` for Hanoi, `hcm` for Greater HCMC + Côn Đảo).
- CORS is `*`; only `GET` (+ `OPTIONS`) allowed. If `PROXY_TOKEN` is set, pass
  `?token=…` or `X-Proxy-Token: …`.
- Caching (in-isolate TTL map, also sent as `Cache-Control`): `/arrivals` & `/eta` 15 s per
  stop+internal flag (upstream hit at most once per 15 s; the website uses 20 s polls),
  `/near` & `/nearby` 60 s per rounded 4-decimal coordinate + radius, `/routes` and terminus
  details 1 h–24 h in `client.mjs`.
- Verified locally: `/near` and `/nearby` auto-detected both `hn` and `hcm`; `/eta` returned
  watch-ready `etas[]` & `dt[]` for Hanoi `157`/`160705` and HCMC `7274`/`139929`.

---

## 8. Wiring it into HanoiBus (`app/` + `proxy/`, plan)

The upstream API is HTTPS, so no transport proxy is strictly required — but the Worker is
the clean seam. Where the current HanoiBus app (branch `hn-bus`, HEAD `dfb0027`) stands:

- `app/src/pkjs/index.js` already talks to `cfg.proxyUrl` (default
  `https://hanoibus-proxy.martin-e0b.workers.dev`, the TimBus worker in `proxy/worker.js`):
  `GET /nearby?lat&lng&dis=1500` (stops from `data/hanoi-stops.json`, 4,440 TimBus station
  ids), `GET /stops`, and `GET /eta?stationId=` every ~10 s while tracking. Results are
  mapped by `route`, `dest`, `sec`, `dir` and sent to the watch over AppMessages
  (`StopIdx/StopCount/StopId/StopName/StopDist/StopNextRoute/StopNextMin/…`,
  `EtaIdx/EtaCount/EtaStopId/EtaPollSec/…` — see `app/src/c/comm.c` and `app/package.json`).
- TimBus has **no live data** for VinBus E01–E11, Metro 2A/3, OCT/OCP, route 49 or CNG
  142–163, which is why the current app shows `No live GPS` (or `No bus for now` overnight)
  for stops serving only those operators. That is the gap `v-data` fills.
- **Stop ids differ** between the two systems (TimBus `StationID` vs VinBus `stationId`;
  VinBus also has duplicate internal/city ids for the same pole, see §5). Joining them
  needs coordinate proximity (~10–20 m) + name check, or simply show VinBus stops as their
  own source in the nearby list. Don't assume an id match.

Suggested integration path (not implemented here):

1. Add the VinBus routes to the existing Worker (or deploy `v-data/worker.mjs` as a second
   worker, e.g. `https://vnbus-proxy.<subdomain>.workers.dev`): `/near` → deduped VinBus
   stops; `/arrivals?stationId=&internal=` → normalised arrivals. Keep both behind the same
   `cfg.proxyUrl` setting or add a second URL setting in the PKJS config page.
2. In `app/src/pkjs/index.js`, for each nearby stop ask TimBus `/eta` and VinBus `/arrivals`
   (only when the stop is near a VinBus station, cached ~20 s like the website) and merge
   the lists: TimBus `TimeRemained`/`PartRemained`/`Fleet` ↔ VinBus `seconds`/`metres`/`routeNo`.
   Prefer VinBus rows for routes TimBus doesn't return; keep TimBus rows where it does.
3. Extend the watch side (`app/src/c/comm.c`, `windows_start.c`, `window_tracker.c`,
   `hanoibus.h`) with the extra fields/states (or map VinBus into the existing ETA slots):
   - header: `{poll, count, stopId, age, state}` with state ∈ live / no-live / end-of-day /
     stale;
   - one message per live vehicle `{route, minutes, seconds, metres, dir, dest}` (AppMessage
     inbox min is ~124 B on older models, so keep messages step-like);
   - multi-vehicle routes come straight from VinBus — `buses[1]`/`afterSeconds` fills the
     "Next up" list without extrapolating;
   - idle routes → End/no-live state from `statusCode` + `message`; first bus tomorrow from
     `operationTime` or `/client/route/timeline`.
4. Screen mapping: `arrivals[0]` → hero minutes (`minutes`, ticked down locally from
   `seconds`); band → `routeNo` chip + ▲/▼ + `terminus` (+ `metres` km cross-check); HTTP
   failure or `lastUpdateTime` age > 30 s → age in the top bar, frozen countdown.
5. `bus_detail` can later power a map/heading debug view (it returns `lat`, `lng`, `deg`,
   `speed`); `bus_coordinates` is currently 404, so don't use it.

---

## 9. Caveats, risks & etiquette

- **Unofficial, unauthenticated API** with no SLA; endpoints/keys can change on any deploy
  (bundle names are already content-hashed). The proxy isolates changes to one file.
- **Personal, low-volume use**: poll a stop no faster than every 20 s; prefer the proxy
  cache; don't download or republish the full dataset; attribute VinBus/the operator in
  any store listing.
- **Night hours produce placeholders**, not live buses: `type: 1`, `statusCode: 1`,
  `message: "Last trip departed at HH:MM"` (English) or Vietnamese variants. The End screen
  should use that message plus the first scheduled departure.
- **ETA quality**: `time` is a server estimate; `distance` is metres to the stop and
  `speed` is km/h. Some vehicles had stale `lastUpdateTime` (113 s and 220 s old were
  seen). Use `lastUpdateTime` for freshness rather than assuming every poll is current.
- **Stop side matters**: even though internal stops pool both directions, the other side
  of the street has its own id 33–48 m away. Keep the nearest-stop list + confirmation.
- **Timezone**: upstream timestamps are `+07:00`; convert to epoch for age math.
- **`weekday` mapping** in `/route/timeline` (0–6) is assumed 0 = Sunday; verify before
  relying on it for schedules.
- Not probed / unknown: exact `data` format for `estimate_bus_to_station_multi`,
  weekday mapping, `/client/navigation`, `/client/geo_coding/*`, `/client/system/stores`,
  daytime live coverage of E01–E11 / Metro 2A & 3, rate limiting behaviour, whether
  `decryptKey` rotates.

---

## 10. Probe log — 18 Dec 2026 (ICT, UTC+7)

| Time (approx.) | Probe | Result |
|---|---|---|
| 22:15 | `GET maps.vinbus.vn/hn`, `env.js` | 200; decrypt key published in `env.js`; bundles `main-7RJJBCKH.js`, `chunk-TZHL67V6.js`, `chunk-4TKL4TU6.js` |
| 22:15 | `GET /client/route/regions` | 200, 5 regions decrypted (`hn, hcm, pq, nt, qn`) |
| 22:15 | `GET /client/route/list?regionCode=hn` | 176 routes, decrypted |
| 22:15 | `GET /client/station/near?lat=21.004917&lng=105.841202&r=400&regionCode=hn` | 9 stops; `distanceToUser: 0` on all |
| 22:16 | `GET /client/station/estimate_bus_to_station?...stationId=160705&group=1&isInternalStation=0` | 11 route groups; route 32 had 5 live buses (20 s, 260 s, 417 s, 465 s, 1951 s); others idle placeholders |
| 22:16 | same `group=0` | 8 flat vehicles; no route metadata |
| 22:16 | `GET /client/route/detail?routeId=32&regionCode=hn` | 64 stations; dir 0 → `(A) BX Giáp Bát`, dir 1 → `(B) Nhổn` |
| 22:16 | `GET /client/station/bus_detail?...routeId=32&busId=29F05167` | live `lat`/`lng`/`deg`/speed returned |
| 22:16 | `GET /client/station/bus_coordinates?busId=29F05167` | 404 route not found |
| 22:16 | `POST /client/station/estimate_bus_to_station_multi` with 4 `data` formats | all 400 `BAD_REQUEST` "Dữ liệu truyền lên không đúng format" (encrypted error body decrypted) |
| 22:17 | `GET /client/route/timeline?routeId=32&...&weekday=0/1/7/8` | 0,1 OK; 7,8 → 400 |
| 22:18–22:22 | stop 634, 160705, 110600, 160192 | 634: 3 routes idle; 160705 & 110600: identical 11-route cluster; 160192 (other side): 6 routes with opposite directions |
| 22:20–22:23 | CLI + local Worker (`/health`, `/near`, `/arrivals`, `/routes`) | all verified; `/arrivals` cache returns identical `fetchedAt` on repeat |
| 22:40–22:48 | HCMC live probe (`regionCode=hcm`) | 178 routes (17 internal); EBMS `StopId=7274` (`isInternalStation=0`) returned 26 route groups / 20 live vehicles; VGP `139929` (`D4`/`180` live); TSN `139836` (`TIA` `scheduled[]`); integrated via `scripts/integrate-vinbus.mjs` |

Comparison at ~22:20: TimBus website API `act=partremained` returned
`{"success":true,"st":false,"dt":1,"msg":"Construct"}`; VinBus returned live vehicles.

---

## 11. Possible next steps

- Wire VinBus into `proxy/worker.js` + `app/src/pkjs/index.js` and the C watch UI so the
  `No live GPS` routes (E01–E11, Metro 2A/3, OCT/OCP, 49, CNG 142–163) get live arrivals
  (details in §8).
- Probe at daytime (~08:00–18:00) to verify E01–E11 / Metro 2A & 3 live data and capture a
  daytime sample.
- Find the `estimate_bus_to_station_multi` payload format if one-request multi-stop polling
  becomes worth it (per-stop `/arrivals` is sufficient for the watch).
- Verify `/client/route/timeline` weekday mapping and decide whether to surface schedule
  fallback.
- Match VinBus stops to the existing 4,440-stop TimBus catalog by coordinates + name and
  cache the mapping in `data/` if a single merged nearby list is wanted.
