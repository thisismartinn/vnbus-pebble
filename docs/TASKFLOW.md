# Taskflow & functions

## The user's job

> "I'm at/near a stop in Hanoi. When is **my** bus coming?"

Opposite-side stops serve different routes, so the nearest-stops list is a
required choice — the app must never silently auto-pick a stop.

## Flow

```
open app
  └─ START (locating) ──GPS fix──▶ STOPS ──SELECT──▶ BUS ──▼0──▶ ARRIVED
                                   ▲  │                │  cycling
                                   └──┴── BACK ────────┘  buses / demo states
                                        END (no more buses today) ──SELECT──▶ BUS
```

| Screen | Shows | UP/DOWN | SELECT | Long-SELECT | BACK |
|---|---|---|---|---|---|
| START | "Tìm điểm dừng gần nhất", GPS line | — | → STOPS (auto-advances ~6 s in demo) | — | — |
| STOPS | 5 nearest stops; selected row bundles soonest bus `[route] ▲ Np` | choose stop | open stop | → START (demo) | → START |
| BUS | Hero `Np` + bus icon; top-right ETA; band `[route] ▲ destination`, "Sau đó …" row | cycle buses (disabled while pinned) | demo: cycle live → arrived → no-live → END | pin/unpin current route as "my bus" (persisted, vibrates) | → STOPS |
| END | "Hết xe hôm nay · Chuyến đầu 05:00 ngày mai" | — | → BUS (demo reset) | — | → BUS |
| any | — | — | — | long-DOWN: light/dark theme | one step back |

The demo's SELECT-cycling on BUS and auto-advance on START are demo drivers;
in production those states arrive from the phone and the SPLASH is replaced by
opening directly on STOPS with cached data (see `UI-REVIEW.md` P1.11).

## State matrix (target spec; demo implements the marked states)

| State | Top-left | Top-right | Hero | Band line 1 | Band line 2 | Demo |
|---|---|---|---|---|---|---|
| Locating | area/stop | "Đang định vị" | — | cached list | data age | partial |
| Live, fresh | stop | "Đến 17:50" | `10p` | `[32] ▲ Giáp Bát` | `Sau đó 32 ▲ 24p` | ✅ |
| Live, stale | stop | "Cũ 2p" | `10p` frozen | `[32] ▲ Giáp Bát` | "Dữ liệu 2 phút trước" | proposed |
| No live bus | stop | "Chưa có xe" | — | `[32] ▲ Giáp Bát` | "Chưa có xe · mỗi ~15p" | ✅ |
| Arrived | stop | "Bây giờ" | `0p` | `[32] ▲ Giáp Bát` | "Xe đã đến điểm dừng" | partial |
| Pinned route absent | stop | "—" | — | pinned route | "Không có tuyến 21A ở điểm này" | buggy* |
| End of service | stop | "—" | — | "Hết xe hôm nay" | "Chuyến đầu 05:00 ngày mai" | ✅ |
| No GPS / no stops / proxy down | one-line message + retry hint, cached data with age; never a blank screen | | | | | proposed |

\* Known demo bug: pin-miss copy hardcodes route 32 — `UI-REVIEW.md` P0.3.

## Data flow (target)

```
Watch (C) ──AppMessage──▶ PebbleKit JS on phone ──HTTPS──▶ proxy ──HTTP──▶ timbus.vn
   ▲                          ├─ GPS fix (phone geolocation)
   └── step-like messages ────┤ ├─ cached 5,580-stop list → haversine → nearest stops
                              └─ partremained per stop → [{route, mins, metres, dest}]
```

- Phone caches the full stop list (1.6 MB) — TimBus has no geo/nearby endpoint.
- AppMessage inbox is tiny (124 B class), so buses arrive one message at a
  time; the watch counts down locally between polls.
- Pinned route is stored on the watch (`persist_write_string`) and honoured
  on every stop: if the stop serves it, that bus is shown; if not, pin-miss.

## Function inventory

- Nearest-stops list (5) with distances; selected row shows soonest bus.
- Per-stop bus list: countdown, direction triangle, destination, vehicle
  distance (`4,4 km` in demo; proposed de-emphasis/removal), next bus after.
- ETA clock ("Đến 17:50") derived from now + countdown.
- States: live / arrived / no-live / end-of-service (+ proposed stale,
  pin-miss, no-GPS, no-stops, proxy-down).
- Pin/unpin "my bus" route, persisted across launches.
- Light/dark theme (demo gesture; production: phone setting).
- All seven platforms: aplite, basalt, chalk, diorite, emery, flint, gabbro.
