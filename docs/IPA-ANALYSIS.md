# IPA analysis — Tìm Buýt 6.1 (TimBus iOS)

How the official iOS app finds Hanoi bus routes/stops and how it tries to track buses
live. Findings are separated into **observed** (read directly from the binary/database/
network), **derived** (computed from those observations), **inferred** (best explanation)
and **unknowns**, following the REA habit of keeping evidence addresses.

**Artifact:** `TimBuyt.ipa` (31,606,128 B, sha256 `4fd66cfd…0ebe4642`) →
`Payload/TimBuyt.app`; `TimBuyt` arm64 Mach-O 12,787,376 B
(sha256 `a3237b69…178f81b6`, mtime 2025-01-27), `bus.s3db` 1,306,624 B
(sha256 `ce654161…6eaa8043`, mtime 2025-01-24). Bundle
`com.binhanh.TimBuyt`, version 6.1 build 61, Swift + ObjC, ATS
`NSAllowsArbitraryLoads = true`. The app is stripped; no decompiler/device were available.
Method: `unzip`, `strings`, `otool -ov`, `dyld_info -fixups`, `swift-demangle`, small
Capstone scripts (call/xref maps), `sqlite3`, live `curl` probes. Evidence addresses are
VM addresses in this exact binary (`__TEXT` file offset = VA − `0x100000000`).

**Companion guide (plain-language data flow + recipes):** [`HOW-IT-WORKS.md`](HOW-IT-WORKS.md).

## 1. Answer in one table

| Need | What this iOS app does | Status |
|---|---|---|
| Stops, routes, stop→route lists, directions, polylines | **Bundled offline** SQLite `bus.s3db` (3,346 stations, 121 fleets, 8,103 stop-of-fleet rows, 240 polylines) | Present in app; no network needed |
| Route/DB refresh | Legacy HTTP host `http://timbus.vn:9149/SearchBuyt/` (`GetDataUpdate`, `UpdateInfo`, …) | Host now returns nothing useful; no website API in binary |
| Live bus tracking ("xe sắp tới") | Legacy `HTTPGetIncomingBus`: GET `…:9149/SearchBuyt/VehicleState?…` built from `RequestInfo` | **Dead**: returns HTTP 200 with a 2-byte body `""` |
| Website live API (`/Engine/Business/…/action.ashx`) | **Not present** in this binary (no URL/action literals found) | — |

The app has **no** fallback to the website's `action.ashx` endpoints. In this build,
route data is offline and live data depends entirely on the legacy `:9149` service.

## 2. Route & stop data — observed

`bus.s3db` (SQLite, bundled, Android-style metadata table) is the app's static network:

| Table | Rows | Columns (key ones) |
|---|---|---|
| `Stations` | 3,346 | `StationID`, `PointName`, `LatLng` (CSV `lat,lng`), `ListRoutePass` (CSV route codes), `StreetID` |
| `Fleet` | 121 | `fleetId`, `code` (route number), `name` (two termini), `frequence`, `busCount`, `trajectoryGo`, `trajectoryReturn`, `chartTime`, … |
| `StationOfFleet` | 8,103 | `FleetID`, `StationID`, `Orders`, `Direction` (0 = 4,031 rows, 1 = 4,072 rows) |
| `FleetPolyline` | 240 | `FleetID`, `Direction`, `Name` (`Chiều về`=0, `Chiều đi`=1, 120 each), `Polyline` (Google encoded) |
| `BusStopLinker` | 4,098 | `FK_BusStopID`, `FK_NextBusStopID` |
| `Streets` / `Tickets` / `Enterprise` | 997 / 25 / 19 | lookup/extra data |

Example: `StationID 157` → `" Đại học Bách Khoa"`, `21.0049171447754,105.841201782227`,
routes `03A,21A,21B,25,28,32,41`. Website stop `157` on 15 Dec 2026 is the same place
(` Đại học Bách Khoa - 64 Giải Phóng`), but its `FleetOver` is
`03A,08B,08BCT,21A,21B,25,28,32,41,E08` — so IDs overlap while lists/sets differ
(snapshot age/variants). Treat the DB as a dated offline snapshot, not live truth.

**Inferred:** stop search, nearest-stop lookup and route-detail screens read this DB
locally (SQL strings and `DatabaseManager`/`DatabaseRawParser` strings exist); refresh
classes `HTTPGetDataUpdate` / `HTTPGetBusRoute` and URLs such as
`http://timbus.vn:9149/SearchBuyt/GetDataUpdate` (`0x100780cb0`) and
`…/UpdateInfo` (`0x100780ce0`) belong to the same retired legacy host. No code or string
for `Engine/Business/*/action.ashx`, `partremained`, `searchfull` or `searcharound` was
found in the binary.

## 3. Live tracking path in the binary — observed/derived

Call chain: `HomeViewController.getIncomingBusWithStopPoint` (ObjC imp `0x100200b4c`,
thunk calls helper `0x1001ffbb4`; a second builder sits at `0x1000cbd5c`) constructs
`HTTPGetIncomingBus.RequestInfo`, then calls `0x100218358`.

**`HTTPGetIncomingBus.RequestInfo`** (class metadata `0x100788080`, `objc_meta.txt`
≈ line 100840) — 64-byte Swift object:

| Offset | Field | Size | Meaning (observed/inferred) |
|---|---|---|---|
| 0x10 | `clientID` | 8 B | integer client id from SwiftyUserDefaults (`Defaults[.ClientID]` string at `0x100782030`; accessor stub `0x100656218`) |
| 0x18 | `stop` | 8 B | stop id |
| 0x20 | `code` | 16 B (String) | route code string built from route list and passed through `String.replacingOccurrences` (`0x100656dd0`) |
| 0x30 | `vehiclePlate` | 16 B (String) | zeroed = empty string in this path |

**`HTTPGetIncomingBus` wrapper** (metadata `0x100788050`): `timeoutInterval` = 30.0 s at
+0x10, `cryptoType` = 1 at +0x18, `request` = the `RequestInfo` at +0x20 (allocated in
`0x100218358`; 0x403e000000000000 = 30.0, byte 1 at +0x18).

**URL builder** (`0x10021cd04`; sibling `0x10021c664` for other verbs; closure
`0x10022ad70` receives a Swift `Dictionary<String,String>` and passes it in):

1. `0x100223cf8`: builds `key=value`; both strings are percent-encoded with
   `addingPercentEncoding(withAllowedCharacters:)` using only `-._~`
   (`CharacterSet(charactersIn: "-._~")` at `0x100223d80`), then appended.
2. `0x100223714`: iterates the dictionary and collects encoded pairs.
3. `0x10021ce48`: joins pairs with `"&"` (`Sequence.joined(separator:)`,
   `0x1006568cc`, separator `0x26`).
4. Base URL literal `http://timbus.vn:9149/SearchBuyt/` (`0x100780bd0`) + endpoint
   literal `VehicleState` (`0x100774c38`) + `?` + query. If the base URL is empty the app
   traps: `"API address did not set"` (`0x100780c20`), `"TimBuyt/HTTPAPI.swift"` line
   `0xa9` = **169**.
5. `URL(string:)` → `URLRequest(url:cachePolicy:timeoutInterval:)` (`0x100655b4c`) with
   timeout **60.0 s** (`0x404e000000000000`), then `httpMethod = "GET"` (`0x100655b28`).
6. When the non-zero flag from `cryptoType` is set it logs `"Url request get: "`
   (`0x10078b370`) + `url.absoluteString` (`0x100655cf0`); for the VehicleState call the
   flag passed into this builder is 0. No encryption of the request is done in the builder.

**Derived wire template** (query order is dictionary order, i.e. unspecified):

```http
GET /SearchBuyt/VehicleState?clientID=<int>&stop=<int>&code=<urlencoded>&vehiclePlate=<urlencoded> HTTP/1.1
Host: timbus.vn:9149
```

Key names are **inferred** from the `RequestInfo` field names; the serializer's
dictionary keys could not be proven statically in the stripped build. `code` is a string
(route list assembled from the stop's routes, sanitized with `replacingOccurrences`;
exactly which whitespace/replacement was not resolved).

**Response model:** `HTTPGetIncomingBus.ResponseInfo` (`0x1007880d0`) has
`incomingBusList`; each element is `SVRIncomingBus` (metadata `0x100781ce0`):
`plate` (String, plate), `fleetCode` (String), `distance` (8 B), `estimateTime` (8 B),
`stationName` (String), `velocity` (8 B), `coordinate` (16 B), `direction` (1 B),
`isArrived` (1 B). This is the shape the app expects from `VehicleState`; the parser/
decoder itself was not traced.

**RxSwift pipeline** (`0x100218358`): `Observable.just` → `flatMap` → `do(onNext:)` →
`filter` → URLRequest → `flatMap` → `observeOn(MainScheduler.instance)` → `subscribe`
(plus `PublishSubject` in the wrapper), i.e. a normal async request with retries/
observers. `TrackingManager` (`0x100786fe0`) and `incomingBus`/`incomingBusList`
accessors exist in the same Swift metadata.

### Live probes

| Probe (18 Dec 2026) | Result |
|---|---|
| `GET http://timbus.vn:9149/SearchBuyt/VehicleState?clientID=1&stop=157&code=25&vehiclePlate=` (also with `&cryptoType=1`) | HTTP 200, `Content-Length: 2`, `Content-Type: application/json; charset=utf-8`, `Server: Microsoft-HTTPAPI/2.0`, body `""` |
| `POST http://timbus.vn/Engine/Business/Vehicle/action.ashx` `act=partremained&State=true&StationID=157&FleetOver=` | HTTP 200, 52 B: `{"success":true,"st":false,"dt":1,"msg":"Construct"}` |
| `POST http://timbus.vn/Engine/Business/Search/action.ashx` `act=searchfull&typ=2&key=` / `act=searcharound&lng=105.8412&lat=21.0049&typ=2&dis=1000` | same 52 B `st:false, dt:1` reply; occasional request timeouts |

On **15 Dec 2026** the website endpoints did return live data (see
`../data/timbus-live-sample.json`: `partremained` for stop 157 returned five buses with
`Fleet`, `FleetCode`, `BienKiemSoat`, `PartRemained` metres, `TimeRemained` seconds,
`Speed: 0`; `searchfull` returned 5,580 stops / 1.6 MB). Note `msg:"Construct"` was also
present in the good 15 Dec payload — the failure signal on 18 Dec is `st:false, dt:1`.
HTTPS on `timbus.vn` answers 404; the homepage intermittently timed out. The server is
therefore unreliable day to day; the watchapp must degrade on `st:false`/empty/timeout
and show data age instead of pretending the last value is live.

## 4. Observations vs derivations vs inferences vs unknowns

**Observed:** bundled DB schema/counts/rows; `RequestInfo`/`ResponseInfo`/`SVRIncomingBus`
field names; legacy base URL and `VehicleState` literal; strict `-._~` percent-encoding;
`&` joining; GET method; 60 s `URLRequest` timeout / 30 s wrapper timeout; `"API address
did not set"` guard; `:9149` returns `""`; website endpoints returned data on 15 Dec and
`st:false,dt:1` on 18 Dec.

**Derived:** exact GET wire template above; no request-body parameters; no website API
fallback exists in this build.

**Inferred:** dictionary keys equal the field names (`clientID`, `stop`, `code`,
`vehiclePlate`); `clientID` is an integer from `Defaults[.ClientID]`; the retired
`:9149` service was the app's only live source and is now dead/migrated; `cryptoType`
is not needed to formulate the request (the builder performed no crypto for this call).

**Unknown / not proven:** the dictionary construction that turns `RequestInfo` fields
into query keys (Swift dictionary internals in stripped code); exact runtime values of
`stop`/`code` (which routes get joined); whether the old server ever required a valid
`clientID`/plate or returned the same `SVRIncomingBus` JSON; response decoding/any crypto
on the response path; whether the live website API is the intended successor (it is not
referenced in the IPA). These do not block the watchapp: the website API is an HTTP
source with a working 15 Dec capture, and the legacy endpoint cannot be validated
because it returns an empty body.

## 5. Reproduce

```bash
# static data (no network)
sqlite3 Payload/TimBuyt.app/bus.s3db \
  "select StationID,PointName,LatLng,ListRoutePass from Stations where StationID=157;"
sqlite3 Payload/TimBuyt.app/bus.s3db \
  "select count(*) from Stations; select count(*) from Fleet; select count(*) from StationOfFleet;"

# legacy live endpoint (dead)
curl -sS -i 'http://timbus.vn:9149/SearchBuyt/VehicleState?clientID=1&stop=157&code=25&vehiclePlate='

# website live endpoint (worked 15 Dec 2026; returned st:false on 18 Dec 2026)
curl -sS 'http://timbus.vn/Engine/Business/Vehicle/action.ashx' \
  --data 'act=partremained&State=true&StationID=157&FleetOver='
```

Key addresses for follow-up in this binary: `0x100200b4c` (`getIncomingBusWithStopPoint`),
`0x1000cbd5c` / `0x1001ffbb4` (RequestInfo builders), `0x100218358` (HTTPGetIncomingBus
pipeline), `0x10022ad70` (map closure), `0x10021cd04` (URLRequest builder),
`0x100223714` / `0x100223cf8` (query encoding), `0x100780bd0` (base URL),
`0x100774c38` (`VehicleState`), `0x100780c20` (fatal guard), `0x100782030`
(`Defaults[.ClientID]` name).

## 6. Do we need the Android APK?

**Not to finish this finding.** This IPA answers the question completely for the iOS
build: routes/stops are offline in `bus.s3db`, and live tracking uses a retired legacy
endpoint. An APK of the current Tìm Buýt (or another Hanoi app) would only be an
*optional* cross-check to see whether a newer build points at another live API — useful
because the legacy iOS endpoint is empty and the website API was not returning data on
18 Dec 2026. Nothing in the watchapp plan should wait on it.
