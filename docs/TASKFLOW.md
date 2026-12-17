# Taskflow, Controls & Haptic Grammar

Interactive visual version (clickable Sitemap + 7 swimlane step-by-step flows):
open [`sitemap-and-flows.html`](sitemap-and-flows.html) in any browser.

## The user's job

> *"I'm at or heading to a stop in Hanoi. When is **my** bus coming, and do I walk or wait?"*

Opposite-side bays (e.g. `64 Giải Phóng` vs `17 Giải Phóng`, 6 m apart) serve completely
different routes, so the nearest-stops list is an intentional choice — the watch never silently
auto-picks a bay without showing the stop name and serving routes.

## Shallow 2-level navigation flow

```text
Watchface Quick Launch / C AppGlance / Complication
  └─ (First launch only: 1-time Gesture Card)
      └─ STOPS (GPS Nearest ⇄ Long-UP: Saved Home/Work Stops)
           │  SELECT (or PT2/PR2 tap)          ▲ BACK (exits app from STOPS)
           ▼                                   │
          BUS (3-zone hero: Live / Stale / Arrived / No-Live / Pin-Miss)
           └─ END (Hết xe hôm nay · 05:00 ngày mai)
```

## Button & optional touch map

| Screen | `UP` / `DOWN` | `SELECT` | `Long-SELECT` | `BACK` |
|---|---|---|---|---|
| **STOPS** | Choose stop (`Long-UP`: toggle Saved Commute Stops) | Open stop → `BUS` | Show Locating / GPS card | Exit cleanly to PebbleOS |
| **BUS** | Cycle routes at stop (stays unlocked even when pinned) | **Prod:** Force Refresh (`50 ms` ack) · **Demo:** cycle `live → stale → arrived → no-live → end` | Pin / unpin current route (`100 ms` buzz, persisted) | Return to `STOPS` |
| **FIRST-RUN** | Dismiss → `STOPS` | Dismiss → `STOPS` | — | Exit to PebbleOS |
| **END** | — | Retry poll (demo: return to `BUS`) | — | Return to `STOPS` |
| **Any** | — | — | `Long-DOWN` (500 ms): Light/Dark override | — |

On **Pebble Time 2 (`emery`)** and **Pebble Round 2 (`gabbro`)**, `TouchService` / Gesture
Recognizers can progressively allow tapping a stop row or swiping buses while preserving 100%
4-button parity on all 7 watches.

## 7 Core Commuter Task Flows

1. **Morning Commute (Pinned `32`):** Glance watchface Complication or hold Quick Launch → confirm `64 Giải Phóng` (`[32] ▸ 10p · 03A, 28`) → `SELECT` → adaptive poll (`30 s` → `15 s`) + C `AppGlance` `{time_until}` slice → `2p` double-buzz heads-up → `0p` triple-buzz `ARRIVED` (+ optional PT2/PR2 chime) → rolls to next bus after 45 s.
2. **Opposite-Side Stop Rescue (`21A`):** Between Bay 157 (`64 Giải Phóng`) and Bay 170 (`17 Giải Phóng`, 6 m across street), sibling route preview disambiguates immediately; if the wrong bay is opened while `21A` is pinned, `PIN MISS` flags `"Không có tuyến 21A"` with working `BACK` / `UP` / `DOWN`.
3. **Pin & Browse Routes on Wrist:** On `BUS`, right-edge pagination pips (`1/5`) cue scrollable routes → `DOWN ×2` to `[28] ▸ Nước Ngầm` → `Long-SELECT` pins `28` to flash with visible square pin glyph & `100 ms` pulse → `UP`/`DOWN` still lets you peek at `08BCT ▸ Đông Mỹ`.
4. **Pre-Departure Check Indoors (No GPS):** Open inside apartment/office → cached `STOPS` renders instantly (`Đang định vị…`) → `Long-UP` flips to Saved Commute Stops (`Nhà · 64 GP`) → `SELECT` queries `partremained` directly by `StationID` (no GPS) + drops a Local Timeline Pin `2p` reminder so you can exit back to your watchface while finishing coffee.
5. **Poor Signal & Stale Recovery:** After `>30 s` without a reply, top-right flips to an inverted high-contrast `[Cũ 1p]` badge and freezes the hero number; `>120 s` updates band line 2 to `"Dữ liệu 2 phút trước"`; tapping `SELECT` retries immediately and restores `Đến HH:MM`.
6. **Late Night & Low-Frequency Route (`No Live` / `End`):** Un-dispatched `FleetOver` routes (`E08`) stay visible as `—` / `"Chưa có xe · mỗi ~15p"`; after ~22:30 when service ends across all routes, `END` shows `"Hết xe hôm nay · Chuyến đầu 05:00 ngày mai"`.
7. **One-Time Setup Inside Official Pebble App (`config.html`):** Install single `.pbw` → approve scoped `manifestVersion: 2` permissions (`Location`, `Internet/proxy`, optional `Timeline`) → open bundled `config.html` → live-search 5,580 cached Hanoi stops via `Pebble.sendMessage()` → save 3 commute stops, alert lead, and Auto sunrise/sunset theme with instant watch sync.

## Haptic buzz grammar & adaptive polling

- **Refresh ack:** `50 ms` soft tick
- **Pin / unpin route:** `100 ms` crisp pulse
- **2-minute heads-up:** `150–100–150 ms` double pulse (amplitude-tuned on PebbleOS v4.9.135+)
- **Bus arrived (`0p`):** `100–80–100–80–200 ms` triple pulse (+ optional Speaker chime on PT2/PR2, respects Quiet Time)

| ETA window | PKJS / plugin poll | Data age | Watch freshness state |
|---|---|---|---|
| `≤ 3 min` | every `15 s` | `≤ 30 s` | **Fresh:** `Đến HH:MM` (or `HH:MM` on 144×168); ticks on `MINUTE_UNIT` |
| `4–10 min` | every `30 s` | `31–120 s` | **Stale:** inverted `[Cũ 1p]` badge; countdown frozen |
| `> 10 min` / No live | every `60 s` | `> 120 s` | **Offline:** `[Cũ Np]` + band line 2 `"Dữ liệu N phút trước"` |

## State matrix

| State | Top-left | Top-right | Hero | Band line 1 | Band line 2 | Watch C demo |
|---|---|---|---|---|---|---|
| Live fresh | Stop name | `Đến 17:50` (`17:50`) | `10p` + pips | `[32] ▸ Giáp Bát` | `Sau đó 32 ▸ 24p` | ✅ |
| Live stale | Stop name | `[Cũ 2p]` badge | `10p` frozen | `[32] 📌 ▸ Giáp Bát` | `Dữ liệu 2 phút trước` | ✅ |
| Arrived | Stop name | `Bây giờ` | `0p` | `[32] ▸ Giáp Bát` | `Xe đã đến điểm dừng` | ✅ |
| No live | Stop name | `Chưa có xe` | `—` | `[E08] ▸ Times City` | `Chưa có xe · mỗi ~15p` | ✅ |
| Pin miss | Stop name | `—` | `—` | `[21A] 📌 ▸ —` | `Không có tuyến 21A` | ✅ |
| End of service | — | — | Icon + title | `Hết xe hôm nay` | `Chuyến đầu 05:00 ngày mai` | ✅ |
| Locating / No GPS | `Điểm gần` | `Đang định vị…` / `Chưa có GPS` | Cached stops | Name + dist | Inline prompt / `Long-UP` saved | target PKJS |
