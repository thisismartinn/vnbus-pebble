# TimBus VN for PebbleOS — Feasibility Study

> **2026 Update (17 Dec 2026):** Live TimBus endpoint findings below remain current. For the
> updated **zero-rounded-corners UI** across all 7 platforms, see [`docs/DESIGN.md`](docs/DESIGN.md)
> and [`figma/preview-sheet.png`](figma/preview-sheet.png). For the **single-`.pbw` / zero-companion-app**
> Pebble Mobile App 2.0+ architecture (`plugin.js` Complications, Local Timeline Pins, bundled
> `config.html` replacing Clay, and C `AppGlance`), see [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
> and [`docs/sitemap-and-flows.html`](docs/sitemap-and-flows.html).

**Ask:** on the watch, find my nearest Hanoi bus stop from GPS, list the buses serving it,
and show how long until each arrives. **Verdict: FEASIBLE — build a single standalone `.pbw`
watchapp whose watch UI is one glanceable screen**, following PebbleOpenNav's three-zone
lineage (top bar / huge countdown + one icon / bus band), with no map, no menus, no printed
button chrome, and no separate iOS/Android companion app.

Deliverables: [`figma/timbus-all-screens.svg`](figma/timbus-all-screens.svg), [`mockup.html`](mockup.html),
[`docs/sitemap-and-flows.html`](docs/sitemap-and-flows.html), [`timbus-watch/`](timbus-watch/),
and [`data/timbus-live-sample.json`](data/timbus-live-sample.json) (raw API payloads, 15 Dec 2026).

## 1. Evidence — TimBus realtime works (tested live, 15 Dec 2026)

TimBus/Transerco has no documented public API, but its website endpoints (reverse-engineered
in `hypnguyen1209/timbus-api`) are still alive:

| Purpose | Endpoint (POST form) | Live result today |
|---|---|---|
| Search stops/routes | `http://timbus.vn/Engine/Business/Search/action.ashx` `act=searchfull&typ=2&key=…` | ✅ stop id, name, coords, routes serving it (`FleetOver`) |
| **Live ETA per stop** | `…/Vehicle/action.ashx` `act=partremained&State=true&StationID=157&FleetOver=` | ✅ per bus: route, direction, `PartRemained` m, `TimeRemained` s, plate |
| All stops (nearest lookup) | same search, empty key | ✅ **5,580 stops, 1.6 MB, 0.3 s**, all with coordinates |

Stop 157 (ĐH Bách Khoa – 64 Giải Phóng), captured twice ~30 min apart, values moved correctly:
32 → 10′ · 4,4 km, 03A → 13′, 28 → 14′, 25 → 21′, 41 → 31′. That is exactly the data the
simple UI needs. Caveats: `Speed` is always 0 (ETA is a server model), and only the next
approaching bus per route-direction is returned. Vietnam has no GTFS-Realtime; the World Bank
Hanoi GTFS (CC-BY) is only a scheduled fallback with mismatched stop IDs. This design is
Hanoi-only — HCMC/BusMap expose no reliable public API.

## 2. Architecture

```
Watch (C) ──AppMessage──▶ PKJS on phone ──HTTPS──▶ proxy ──HTTP──▶ timbus.vn
   ▲                        │  ├─ geolocation → GPS fix
   └── step-like payload ───┘  ├─ haversine over cached stops → nearest (or pinned) stop
      {bus list, poll ms}      └─ partremained → sorted [{route, mins, metres, dest}]
```

- **C watchapp + PebbleKit JS**, like PebbleOpenNav — not Alloy JS (Alloy only supports
  Emery/Gabbro; you want every model, Aplite included).
- **GPS** via PKJS `navigator.geolocation` (`location` capability). The watch shows the
  **3 nearest stops** (distance + routes); SELECT opens one, BACK returns to the list. A
  pinned stop on the phone can skip the list (Start → Bus directly, like a saved destination).
  No GPS fix → Start screen stays with its GPS subtitle, no modal.
- **Opposite-side trap:** Hanoi stops pair across the street (Bách Khoa: 3 m stop serves
  03A/08B/25/28/32/41/E08, the 6 m stop serves 21A/21B/26). Auto-nearest can pick the wrong
  side — which is exactly why the nearest-stops list exists instead of silently auto-picking
  one stop. The band confirms the full stop name before you commit with SELECT.
- **Countdown:** like PebbleOpenNav, the phone suggests a poll interval (`Poll`) and the
  watch counts `TimeRemained` down itself between polls — near arrival poll fast, far away
  poll slowly (saves battery + TimBus load). Vibration: short pulse when the shown bus
  changes, double nudge at 1 min, light tap on arrival. Never overlapping.
- **Nearest-stop data:** no TimBus geo endpoint exists (probed). Phone downloads the 1.6 MB
  stop list once, trims to `[id, lat, lng, routes]` (~350 KB), caches in PKJS `localStorage`,
  haversine-sorts. Verified: resolves to 3 m at Bách Khoa.

### The one real risk: HTTP-only TimBus
`timbus.vn` answers these endpoints over **HTTP only** (HTTPS → 404). PKJS runs inside the
Pebble phone app; modern OS cleartext policies may block it (unverifiable here). Mitigation:
a ~30-line HTTPS proxy (free Cloudflare Worker) forwarding the POST. It can also hold the
stop list, answer nearest-stop queries, and cache `partremained` ~20 s. Day-1 spike: test
direct HTTP from PKJS on iOS+Android; ship the proxy regardless.

### Watch-side constraints
- **AppMessage:** guaranteed min inbox 124 B (modern PebbleOS up to 8 KB). Payload is
  step-like and small: one message per bus in the list
  `{route ≤5 chars, mins, metres, dest ≤90 B}` + header `{stopId, distM, count, poll}` —
  well within limits; the watch caches the list and cycles it locally with ↑/↓.
- **Vietnamese:** the stock Pebble Gothic/Bitham fonts in the (en-locale) emulator render
  compound-tone glyphs (ả, ể, ừ, ơ…) as tofu — verified in `screenshots-native/` — so the
  demo watchapp currently uses ASCII Vietnamese (`Tim diem dung gan nhat`). The real app
  will ship the team's own Vietnamese font pack and use full diacritics from TimBus `Name`;
  strings are isolated in the data table / draw calls, so swapping is mechanical.
- **Platforms/sizes** per PebbleOpenNav: emery+gabbro get the large fonts/icons (Bitham 42,
  Gothic 24 band, icon 48×56); flint/aplite/basalt/diorite keep v2 sizes (Bitham 30,
  Gothic 18 band, icon 44×52); chalk uses the scaled round layout.

## 3. UI — simple, following pebble-open-nav (`mockup.html`, `screenshots/`)

One main screen, three zones, nothing else to learn:

- **Top bar** (24 px emery / 45 px round two-line / 20 px small): left bold = stop area
  (“Bách Khoa”), right = arrival time (`Đến 14:07`, like PebbleOpenNav's ETA). **Freshness lives here, not in
  alarm screens:** when data goes stale the clock is replaced by its age (`2 phút trước`)
  and the hero shows `—` — there is no Connecting…/Disconnected screen at a bus stop.
- **Middle:** the next bus's minutes as the hero number (Bitham 42/30, unit `p` beside it (10p)), 20 px gap, one bus icon (48×56 / 44×52) — the
  direct analogue of distance + turn arrow. ↑/↓ cycle to the previous/next bus at this stop.
- **Band** (contrasting block, Gothic 24/18 Bold centred): the instruction —
  route number as a highlighted headsign chip + direction arrow + terminus only: `32 ▲ Giáp Bát` (▲ chiều đi, ▼ chiều về — from TimBus’s Go/Re lists). (No bus coming: `Chưa có xe sắp tới ở điểm này`.)
- **Nearest stops** (after locating): top bar `Điểm gần · GPS ±8 m`, a list in the middle
  zone — distance + street name, selected row inverted — with its soonest bus (route chip + direction arrow + terminus + minutes) bundled into the highlighted row; this screen has no band. ↑/↓ choose, SELECT opens that stop's buses, BACK returns here.
- **Start** (locating): centred bus icon (blue `#0055AA` on colour platforms), title
  `Tìm điểm dừng gần nhất`, subtitle = GPS line with the nearest stop's full name.
- **End** (no more buses today): full-bleed blue (light) / black-with-bright-blue-title (dark):
  `Hết xe hôm nay` · `Chuyến đầu 05:00 ngày mai`. Shown 10 s, then the app exits.
- **Themes** exactly per their colour tables: colour light = blue `#0055AA` bg, white
  band; colour dark = black, band text `#AAAAAA`; B&W light = white bg with plain white
  band (no checkerboard); B&W dark = black/white. Theme auto-switches at sunrise/sunset
  (phone supplies it, like PebbleOpenNav).

### Waiting for my bus (bus screen + no-live state)

The bus screen is for someone already standing at the stop who knows their route (set on
the phone, like a destination in PebbleOpenNav). So: no distance-to-stop in its top bar
(stop name + clock/age only); the hero counts down the **pinned route+direction** when one
is configured (fallback: soonest bus overall); the band adds the vehicle's remaining
distance as an ETA cross-check (`32 ▲ Giáp Bát · 4,4 km`) and a **next-after slot**
(a mini second row `Sau đó [32] ▲ 24p` — TimBus today returns only one vehicle per
route-direction, so this waits on a second-vehicle source; the UI slot is ready). Arrival is its own moment
(hero `0`, band `Xe vừa đến điểm dừng!`, vibration), then the watch rolls to the next bus.
Screen 4 is now **no-live-vehicle**, distinct from stale data: fresh clock, hero `—`,
band `Chưa có xe · mỗi ~15p` (headway from route frequency).
Staleness (age in the top bar, frozen countdown) only appears when replies actually stop.

### Contrast & type hierarchy on the stops screen (Pebble 64-colour)

Pebble colour is only 64 colours — each channel 00/55/AA/FF. `#0055AA` is an exact palette
colour, so a filled blue screen renders flat with no dithering on colour models, and B&W
models never draw blue at all (mono themes). Measured contrast: white on `#0055AA` = **7.3:1**
(better than PebbleOpenNav's own white-on-`#00AA00` at 3.1:1); selected row black-on-white =
21:1. What does *not* survive the palette is grey text: an opacity-blended colour is not in
the 64, and palette grey `#AAAAAA` on blue is only 3.1:1 (and checkers on 1-bit screens —
the reason PebbleOpenNav's designer dropped the grey band). So hierarchy on this screen is
by **size, weight and inversion only**, per Pebble's Recommended Guidelines (largest type
for the glanceable data, ~28 px, minimum ~18 px): distance `31 m` is the biggest element
per row (24/900 selected, 19/700 unselected), stop name next (18/900 selected, 16/400
unselected), GPS line regular. Verdict: filled blue works for this screen *with* that
hierarchy; if sunlight field-testing disagrees, the fallback is a white base with the
blue reserved for the selection bar — same components, swapped emphasis.

Removed from the earlier (pre-simplification) mockup, deliberately: departure list, route
detail, action menu, ActionBar, hint bars, tap targets. If it needs a menu, it belongs
on the phone.

## 4. Plan & effort

| Phase | Work | Est. |
|---|---|---|
| 0. Spike | PKJS HTTP test iOS+Android; stand up HTTPS proxy; check `ú` in Bitham 42 | 0.5 d |
| 1. Phone side | PKJS: geolocation, nearest/pinned stop, `partremained` polling with `Poll` cadence, compact AppMessage list | 1 d |
| 2. Watchapp | Start → nearest-stops list → bus screen (3 zones) + End/stale variants, countdown prediction, vibrations, light/dark themes, per-platform layouts | 1.5–2 d |
| 3. Field test | Real stop in Hanoi: wrong-side case, stale ETA behaviour, GPS accuracy indoors | 0.5 d |
| 4. Polish | Phone config page (pinned stop, alert lead), app icon/store listing | 0.5 d |

**MVP ≈ 3–4 days.** Deliberately out of v1: map (any kind), search-by-name on the watch,
route planning A→B, second-next bus per route (TimBus doesn't return it), HCMC.

## 5. Risks

- **TimBus endpoint fragility** (no SLA, HTTP, may change/block): proxy isolates it;
  scheduled-GTFS fallback labelled “SCHEDULED” is a later add, not v1.
- **ETA quality:** server model, `Speed` always 0; reviews of Tìm Buýt report stale ETAs.
  Mitigate by showing metres alongside minutes on the phone debug view, freezing the
  countdown prediction after 20 s without a fresh reply (PebbleOpenNav's rule), and showing
  the data age in the top bar instead of pretending stale numbers are live.
- **Bitham `ú` glyph** (see §2) — one emulator/device check in the spike.
- **Legal/ToS:** unofficial endpoint, personal use; keep proxy traffic light and cached.
  Attribute TimBus/Transerco in the store listing.

## 6. Next step

Phase 0 spike (half a day): proxy + PKJS HTTP test on your phone + Bitham glyph check.
Say the word and I'll scaffold the project (C watchapp + PKJS + proxy) from this design.
