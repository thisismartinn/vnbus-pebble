# How Tìm Buýt finds data and tracks buses live — handoff guide

This is the practical guide to the data behind Hanoi's TimBus/Transerco buses, as used
by the official iOS app (**Tìm Buýt 6.1**, bundle `com.binhanh.TimBuyt`) and the
`timbus.vn` website. Use it to finish or debug `vnbus-pebble`.

Evidence and binary addresses: [`IPA-ANALYSIS.md`](IPA-ANALYSIS.md). Captured live
payloads: [`../data/timbus-live-sample.json`](../data/timbus-live-sample.json).

## 1. TL;DR

| Question | Answer |
|---|---|
| Where do stops and routes come from? | The iOS app ships them **offline** in `bus.s3db` (3,346 stops, 121 routes, stop→route lists, both directions, polylines). No network needed. |
| How does the iOS app track a bus live? | It calls a **legacy HTTP API**: `GET http://timbus.vn:9149/SearchBuyt/VehicleState?clientID=…&stop=…&code=…&vehiclePlate=…`. |
| Does that still work? | **No.** Probed 18 Dec 2026: HTTP 200 with a 2-byte body `""`. The service is retired/migrated. |
| What does work instead? | The website's API: `http://timbus.vn/Engine/Business/Vehicle/action.ashx` with `act=partremained&State=true&StationID=<id>&FleetOver=` → per-route next bus with `TimeRemained` (s), `PartRemained` (m), plate. Verified live **15 Dec 2026**. |
| Is it reliable? | **No.** On 18 Dec 2026 every probed website action returned `{"success":true,"st":false,"dt":1,"msg":"Construct"}` (52 B, no data); homepage intermittently timed out; HTTPS 404s. The 15 Dec sample also contained `msg:"Construct"` — the failure signal is `st:false` with no data. |
| Does the app fall back to the website API? | **No** — no `action.ashx`/`partremained` strings exist in the iOS binary. |
| Do we need an Android APK? | Not to finish this analysis. Optional only to check whether a newer Android build calls a different live endpoint. |

## 2. Static data: stops, routes, directions

In iOS, `Payload/TimBuyt.app/bus.s3db` is a SQLite snapshot. Core tables:

```sql
-- 3,346 rows
Stations(StationID, StreetID, ListRoutePass, PointName, LatLng, searchText)
-- LatLng is a "lat,lng" string; ListRoutePass is comma-separated route codes
-- 121 rows
Fleet(fleetId, enterpriseId, code, name, frequence, busCount, trajectoryGo, trajectoryReturn, ...)
-- 8,103 rows: route <-> stop, order and direction
StationOfFleet(FleetID, StationID, Orders, Direction)   -- Direction 0/1
-- 240 rows: one encoded polyline per route-direction (120 each)
FleetPolyline(FleetID, Name, Direction, Polyline)        -- 0="Chiều về", 1="Chiều đi"
-- 4,098 rows
BusStopLinker(FK_BusStopID, FK_NextBusStopID)
-- supporting: Streets (997), Tickets (25), Enterprise (19), Organism, District
```

Example (`StationID 157`, Bách Khoa):

```
StationID=157  PointName=" Đại học Bách Khoa"  LatLng="21.0049171447754,105.841201782227"
ListRoutePass="03A,21A,21B,25,28,32,41"
```

The website's own stop entry for `157` lists
`03A,08B,08BCT,21A,21B,25,28,32,41,E08` — stop IDs overlap, but route lists/counts
differ between the app's snapshot and the live site. Do not assume the DB is current,
and do not assume the live set is identical.

How the iOS app finds things:
- **Offline lookup** from `bus.s3db` (stops, routes, nearest/stop detail). The legacy
  host also had DB refresh calls (`…:9149/SearchBuyt/GetDataUpdate`, `…/UpdateInfo`) —
  same dead host, no evidence of a newer update source in this build.
- On the **website**, stop/route search is `POST
  http://timbus.vn/Engine/Business/Search/action.ashx`:
  - `act=searchfull&typ=2&key=<query>` → stops (empty key returns all ~5,580 stops,
    ~1.6 MB, ~0.3 s on 15 Dec 2026). `typ=1` searches routes.
  - `act=searcharound&lng=<lng>&lat=<lat>&typ=2&dis=<metres>` → nearby stops (present
    in `transerco2.js`; not verified returning data — on 18 Dec everything was
    `st:false`). Keep offline haversine as the watchapp's dependable path.
  - `act=fleetdetail&fid=<fleetId>` → route detail.
  - Stop result fields: `ObjectID`, `Name`/`PrivateName`, `Street`, `FleetOver`
    (CSV routes), `Geo.Lat`, `Geo.Lng`, `NameNoSign`.
- At runtime in this iOS build there is **no nearby endpoint**: it relies on the bundled
  DB. (An earlier note that the website had no nearby action was wrong; the JS has
  `searcharound`, but it is unavailable whenever the API returns `st:false`.)

## 3. Live tracking: the two paths

### 3.1 What the iOS app calls (now dead)

`HomeViewController.getIncomingBusWithStopPoint` builds a 64-byte `RequestInfo`:

| Field | Value in this path |
|---|---|
| `clientID` | integer from `SwiftyUserDefaults` (`Defaults[.ClientID]`) |
| `stop` | stop id |
| `code` | route code string (from the stop's routes, sanitized) |
| `vehiclePlate` | empty string |

It then builds (via `URLSession`/RxSwift, timeout 60 s on the request, 30 s wrapper):

```http
GET http://timbus.vn:9149/SearchBuyt/VehicleState?clientID=<int>&stop=<int>&code=<urlencoded>&vehiclePlate=<urlencoded>
```

- Query keys/values are percent-encoded with allowed set `-._~`; pairs joined with `&`.
- Query key names above are inferred from the `RequestInfo` field names; exact key
  order is unspecified (dictionary order).
- Expected response model in the app: `ResponseInfo.incomingBusList[*]` with `plate`,
  `fleetCode`, `distance`, `estimateTime`, `stationName`, `velocity`, `coordinate`,
  `direction`, `isArrived`.
- Live probe (18 Dec 2026): HTTP 200, `Content-Length: 2`, body `""`
  (`Server: Microsoft-HTTPAPI/2.0`). So this path yields no data.

### 3.2 What the website does (the working source on 15 Dec 2026)

From `transerco2.js` (`SearchUI.vehicleOverStationTimer`):

```http
POST http://timbus.vn/Engine/Business/Vehicle/action.ashx
Content-Type: application/x-www-form-urlencoded

act=partremained&State=true&StationID=<stop id>&FleetOver=
```

- Sent every **5,000 ms** while the "Xe sắp tới điểm dừng" popup is open (website
  cadence; the watch should poll more slowly).
- `State` is `true` on the first poll, then `false` (the site's `timer.st` flag —
  treated by the server as a fresh-request/first-poll flag; not documented).
- `FleetOver` = comma-separated route codes to show (e.g. `25,32`), or **empty** when
  every route at the stop is selected.
- Success: `st: true`, `dt` = array, one **next approaching bus per route-direction**:

```json
{
  "BienKiemSoat": "29F05192",
  "Fleet": "32",
  "FleetCode": "32 (Về Bến xe Giáp Bát)",
  "PartRemained": 4400,
  "TimeRemained": 609,
  "Speed": 0
}
```

| Field | Meaning |
|---|---|
| `Fleet` | route code (`25`, `32`, `03A`, …) |
| `FleetCode` | route + direction/terminus label; `(Đi …)` = outbound, `(Về …)` = inbound (maps to ▲/▼) |
| `BienKiemSoat` | licence plate |
| `PartRemained` | metres remaining to this stop |
| `TimeRemained` | seconds remaining to this stop (server-computed ETA model) |
| `Speed` | always 0 in observations — do not use it |

- No arrivals: either `st:false` or `dt:[]`. On 18 Dec 2026 all actions returned
  `{"success":true,"st":false,"dt":1,"msg":"Construct"}` (52 B) — treat any non-list
  `dt` or `st:false` as "no live data", not as zero buses.
- Only one vehicle per route-direction is returned (no "next after").
- `searchfull` (`typ=2`) returns the live stop list; the 15 Dec payload is in
  `data/timbus-live-sample.json` alongside the `partremained` capture.

## 4. What this means for the watchapp (vnbus-pebble)

1. **Routes/stops**: use `bus.s3db` (or a one-time cached `searchfull` dump) as the
   offline network. GPS is only for haversine-sorting `Stations.LatLng`; no map.
2. **Nearest stops**: sort by haversine distance to the 3,346 stops; show the nearest
   5 with routes so the user can pick the correct side of the street (never auto-pick).
3. **Live ETA**: PKJS/proxy calls `partremained` for the selected stop id (same IDs
   across DB and website for sampled stops like 157), maps `Fleet`→route,
   `TimeRemained`→minutes, `PartRemained`→km, parses `(Đi`/`(Về` from `FleetCode` for
   ▲/▼, and sends step-like per-bus AppMessages to the watch.
4. **Freshness**: countdown runs locally between polls; label data age in the top bar
   when the server goes quiet/`st:false`/times out; never show a stale number as live.
   Website polls every 5 s; watch-side UI-review thresholds are fresh ≤30 s, stale >30 s.
5. **Transport**: website API is HTTP-only (HTTPS → 404) → HTTPS proxy from PKJS to
   `timbus.vn`; cache stop list and last `partremained` response in the proxy so
   temporary `st:false` replies do not wipe the screen instantly.
6. **Failure states**: distinguish "no live buses" (fresh response, empty list) from
   "server unavailable" (st:false/timeout, show age + stale countdown).
7. **Don't rely on `searcharound`** even though it exists in the site JS: it was not
   verified live and depends on the same unreliable host.

## 5. Recipes

### 5.1 Nearest stops from the offline DB (Python)

```python
import math, sqlite3

def haversine(lat1, lon1, lat2, lon2):
    R = 6371000
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = math.radians(lat2 - lat1), math.radians(lon2 - lon1)
    a = math.sin(dp/2)**2 + math.cos(p1)*math.cos(p2)*math.sin(dl/2)**2
    return 2*R*math.asin(math.sqrt(a))

def nearest_stops(db, lat, lng, k=5):
    con = sqlite3.connect(db)
    rows = []
    for sid, name, ll, routes in con.execute(
            "select StationID, PointName, LatLng, ListRoutePass from Stations"):
        la, ln = map(float, ll.split(','))
        rows.append((haversine(lat, lng, la, ln), sid, name.strip(), routes))
    return sorted(rows)[:k]
# nearest_stops('bus.s3db', 21.0049, 105.8412)
```

### 5.2 Live buses for a stop (Python, matches the website call)

```python
import json, urllib.parse, urllib.request

def live_buses(station_id, fleet_over=''):
    body = urllib.parse.urlencode({
        'act': 'partremained', 'State': 'true',
        'StationID': str(station_id), 'FleetOver': fleet_over,
    }).encode()
    req = urllib.request.Request(
        'http://timbus.vn/Engine/Business/Vehicle/action.ashx', data=body,
        headers={'Content-Type': 'application/x-www-form-urlencoded'})
    with urllib.request.urlopen(req, timeout=15) as r:
        res = json.loads(r.read().decode('utf-8'))
    if not res.get('st') or not isinstance(res.get('dt'), list):
        return []  # no live data / server unavailable (e.g. st:false, dt:1)
    out = []
    for b in res['dt']:
        code = b.get('FleetCode', '')
        out.append({
            'route': b.get('Fleet'),
            'label': code,
            'direction': 'go' if '(Đi ' in code else ('back' if '(Về ' in code else '?'),
            'plate': b.get('BienKiemSoat'),
            'metres': b.get('PartRemained'),
            'minutes': round(b.get('TimeRemained', 0) / 60),
        })
    return out
```

### 5.3 Shell checks

```bash
# Website live (worked 15 Dec 2026; returned st:false on 18 Dec 2026)
curl -sS 'http://timbus.vn/Engine/Business/Vehicle/action.ashx' \
  --data 'act=partremained&State=true&StationID=157&FleetOver='

# Full stop list (when the API is up)
curl -sS 'http://timbus.vn/Engine/Business/Search/action.ashx' \
  --data 'act=searchfull&typ=2&key='

# Old iOS endpoint (returns "" — dead)
curl -sS -i 'http://timbus.vn:9149/SearchBuyt/VehicleState?clientID=1&stop=157&code=25&vehiclePlate='
```

## 6. Status log & open items

- **15 Dec 2026** — website `searchfull` and `partremained` returned live data for stop
  157 (5 buses: 03A→767 s, 32→609 s, 41→1872 s, 28→865 s, 25→1232 s; sample committed).
- **18 Dec 2026** — iOS `:9149` endpoint returns `""`; website APIs return
  `st:false, dt:1` (`msg:"Construct"`) for partremained/searchfull/searcharound; site
  homepage intermittently times out; HTTPS 404s. Re-probe before blaming the watchapp.
- **Not needed / optional:** an Android APK of the current Tìm Buýt could show whether
  a newer app uses a different live endpoint. Take it only as a cross-check; the
  watchapp should treat live data as best-effort and cache/degrade carefully.
- **Still unproven:** exact dictionary key names in the legacy request (inferred from
  `RequestInfo`), runtime values of `stop`/`code`, response decoding on the old server.
  None of these can be validated while `:9149` returns an empty body.
