# TimBus VN — UI review & fix log

Reviewed against the native emulator captures (15 Dec 2026) and updated in the second pass
(17 Dec 2026) across `timbus-watch/src/c/timbus-watch.c`, `timbus-watch/package.json`,
`figma/generate_svg.py`, and `mockup.html`.

> **Status (17 Dec 2026 — resolved in C, Figma SVGs & `mockup.html`):**
> - **Hard visual rule applied:** **Zero rounded corners on screen** (`GCornerNone` / `rx=0` on rectangular displays, route chips, stale badges, pagination pips, dividers, and the thick-stroke bus icon).
> - **All P0 layout/platform bugs fixed + newly caught bugs resolved:**
>   1. **Chalk (`180×180` round):** fixed `S_round && S_big` → `S_round` (two-line top cap `y=12/27`), per-row `round_inset()`, 4-row scrolling Stops viewport, enabled `screen_text_flow`, dropped `km` so `[32]` never clips.
>   2. **Gabbro (`260×260` round):** moved Stops & Bus top bars inside the top cap (`y=16/36`) and applied `round_inset()` to every row & band line (`410 m` no longer clipped).
>   3. **144×168 rectangular (`aplite`, `basalt`, `diorite`, `flint`):** removed the `xOff` rect that erased `"31"` on the selected Stops row; restored the hidden top-right ETA/freshness slot (`17:50` / `[Cu 2p]`).
>   4. **B&W & Dark mode zone separation:** added a 2 px horizon divider at `S_bandY` whenever hero and band share a background (`col_bg() == col_bandbg()`).
>   5. **Exact 64-colour palette fixes (correcting two bugs in the original review below):** replaced `#5555AA` (3.27:1) and non-palette `#7777CC` (P1.15) with `GColorPictonBlue` (`#55AAFF`, ~8.5:1 on black); replaced low-contrast gray-on-blue `Cũ 2p` (`3.1:1`) with an inverted high-contrast square badge `[Cũ 2p]`.
>   6. **Aplite 24 KB RAM protection:** added `targetPlatforms` font filtering in `package.json` (4 fonts on small watches, 5 on `emery`/`gabbro`), conditional `#if IS_BIG_PLATFORM` loading, `128/64` Aplite AppMessage buffers, and added `—`/`…` to `characterRegex`.
>   7. **Hierarchy, overflow, direction & ergonomics:** name-first Stops with trailing ellipsis + sibling route preview (`· 03A, 28`); dropped vehicle `km`; fixed `draw_chip` centering/width and clamped 5-char routes (`08BCT`) + long termini; replaced `▲`/`▼` with right chevron `▸`; added square pin glyph, dynamic `s_pin` pin-miss, unlocked `UP`/`DOWN` browsing while pinned, right-edge pagination pips, `0p` arrived hero, direct `STOPS` launch, `BACK` → `window_stack_pop(true)` exit, `MINUTE_UNIT` ticking, and C `AppGlance` (`app_glance_reload`).
> - **Remaining (next milestone — phone/proxy plumbing):** PKJS/`plugin.js` live `fetch()`, GPS, bundled `config.html` (`configPage`), Local Timeline Pins, Vietnamese Renaissance font pack swap, and native emulator re-capture on all 7 platforms.

![Updated Figma sheet — 20 screens, zero rounded corners](figma/preview-sheet.png)

---

## Historical 15 Dec 2026 review evidence

![UI review — what the native render exposed](ui-review.png)

![Proposed fixes](ui-proposal.png)

---

## 1. What could have improved (and what I'd do differently)

### 1.1 Trust the native renderer earlier

The browser mockup was useful for layout exploration, but it could not show:

- GPath triangle geometry (the ▲/▼ bug)
- glyph coverage (`—` was tofu in the old hero font)
- the round mask (gabbro's top bar is outside the circle)
- real font metrics (the `10p` unit looked fine in CSS, wrong on the watch)

All four were found only after the app was built for the emulator. The native screenshot
harness should have existed before the first polish pass. It is now the source of truth.

### 1.2 Annotate the exact element when giving feedback

“The `p` on the 3rd screen is too small” took two rounds because the first fix changed the
stops-screen chip, not the bus hero. A numbered callout on the screenshot would have removed
the ambiguity. The review sheet uses that format now.

### 1.3 Design the constrained platform first

Gabbro (260×260 round) and chalk (180×180 round) are not rectangular layouts with a circular
clip. The current gabbro stops screen proves it:

- “Điểm gần” and “GPS ±8 m” are drawn at `y = 2` and are **completely outside the circle**.
- The last row (“410 m”) is clipped by the bezel and reads “!10 m”.

Round should be the first target, then scaled up. A safe-area model belongs in the layout
constants, not in a post-hoc `if (S_round)`.

### 1.4 Stress-test with real strings

The demo uses short ASCII names (`64 Giai Phong`). Real TimBus names are longer and taller:
`ĐH Bách khoa Hà Nội – 1 Đại Cồ Việt`, `Bệnh viện Lao khoa TƯ`, `Khu đô thị Times City`.
The C code draws names with `GTextOverflowModeWordWrap` in a **24 px-high box** and no
ellipsis. A 35-character test name wraps to three lines and collides with the ETA row on
emery; on gabbro it runs past the bezel. The Figma sheet uses Vietnamese, the app uses
ASCII — so the two are not testing the same thing.

### 1.5 One source of truth

There are three implementations of the same UI: the C app, `mockup.html`, and the SVG/Figma
generator. They already disagree: the Figma gabbro stops screen uses a **two-line centred**
top bar at `y = 24/44`; the C app draws a **left/right** bar at `y = 2`. Neither has a full
safe-area model. Generate the design file from the same layout spec as the app (or diff the
native screenshots against it) so the divergence is visible.

### 1.6 Colour roles, not just a palette

“Blue = important” on the stops screen and “blue = canvas” on the bus screen are both
defensible, but the first stops screen flooded the whole canvas with blue. Write the roles
down before drawing screens:

| Role | Colour | Used for |
|---|---|---|
| Canvas | `#0055AA` | bus screen background (brand) |
| Surface | white | band, stops list |
| Emphasis | `#0055AA` | selected row, chip inversion, icon |
| Muted | `#555555` / `#AAAAAA` | secondary text on white / black |
| Status | white / gray text | freshness, stale, no-live |

The user’s principle — **blue only on the important element** — is now correct on stops.
The bus screen’s blue canvas is the exception, because the hero is the only content there.

### 1.7 Every screen must earn its place

The Start screen is a splash that auto-advances after 6 s. It delays the first useful screen
and is a “connecting screen” in disguise. Open directly on Stops with cached data and a
locating state in the top bar; keep the branded start only as a first-run/onboarding card.

### 1.8 Modes need visible state

Long-SELECT pins a route, but nothing on screen says a route is pinned. When pinned, UP/DOWN
silently do nothing. A mode without an indicator is a trap. Add a pin glyph, a one-time hint,
and a confirmation (vibration + “Đã ghim 32”).

### 1.9 Freshness is UI, not an error screen

The user asked for data age instead of Connecting/Disconnected screens. The app has no age
anywhere, and on no-live the top-right slot shows a bare clock (`17:39`) that reads like an
ETA. The top bar is the status surface: it should show ETA when fresh, age when stale, and a
state word when there is no ETA.

### 1.10 Don’t inherit the navigation app’s hierarchy

PebbleOpenNav’s hero is remaining distance. A transit stop list’s primary datum is the stop
**name** plus the ETA; the distance is a sorting key. The current stops row makes distance
24 px bold and the name 18 px — the secondary datum dominates. That hierarchy was copied
from the nav app without re-deriving it for this task.

---

## 2. What still needs fixing

### P0 — correctness, before real data

| # | Issue | Evidence | Fix |
|---|---|---|---|
| 1 | **Round safe area** | Gabbro top bar invisible; last row clipped (“!10 m”); chalk untested | Per-row circle insets; top bar inside the safe cap; verify gabbro + chalk |
| 2 | **Text overflow** | Confirmed with a 35-char name: emery wraps into the ETA row; gabbro runs past the bezel | `fit_text`/ellipsis for one-line rows; grow the row only when it is explicitly sized for two lines; band drops km before dest |
| 3 | **Pin correctness** | Pin-miss hardcodes `32`/`Giáp Bát`; stops row shows `buses[0]`, not the pinned route; UP/DOWN silent when pinned | Use `s_pin` everywhere; show pinned bus or “không có tuyến”; pin glyph + hint |
| 4 | **Freshness/age** | No age; no-live top-right is a bare clock; countdown can look live when stale | Top-right = ETA when fresh, “Cũ 2p” when stale; freeze countdown; no extra screen |
| 5 | **Arrived state** | Hero “0” without a unit; top-right current clock; band “Vua den diem dung!” | “0p” or “Đến”; top-right “Bây giờ”; band “Xe đã đến”; vibrate |
| 6 | **Empty/error states** | No GPS, no stops, permission denied, proxy down have no UI | One-line message + retry hint; keep cached data with age; never a blank screen |
| 7 | **Round text flow** | Only the band destination uses `screen_text_flow`; stops rows do not | Apply insets or text flow to every round text box |
| 8 | **Small-round icon** | 33×39 bus icon may merge windows/wheels on chalk | Simplified icon for small round; test chalk |

**Long-name stress test (confirmed, not theoretical).** I rebuilt the demo with the first
stop name replaced by `DH Bach Khoa Ha Noi 1 Dai Co Viet` (35 characters):

| Emery | Gabbro |
|---|---|
| ![Long name on emery](review/long-name-emery.png) | ![Long name on gabbro](review/long-name-gabbro.png) |

On emery the name wraps to three lines and collides with the `[32] ▲ 10p` row; on gabbro it
runs past the circle edge. `GTextOverflowModeWordWrap` in a fixed 24 px box is the wrong
primitive. Use trailing ellipsis for one-line rows, and only allow two lines when the row is
explicitly sized for them.

### P1 — hierarchy & semantics

| # | Issue | Fix |
|---|---|---|
| 9 | **Stops row hierarchy** | Name primary (18 bold), distance secondary (14, right), ETA under the name; selected row white on blue |
| 10 | **Top-bar semantics** | Bus screen: stop short name, not just the area; one meaning per slot (ETA / age / status) |
| 11 | **Start flow** | Remove the auto-advancing splash; open Stops with cached data; first-run card with gestures |
| 12 | **Pin affordance** | Pin glyph next to the chip; one-time hint; confirmation; allow browsing while pinned or show a hint |
| 13 | **Direction legend** | First-run “▲ chiều đi · ▼ chiều về”; optionally micro “đi/về” on big screens only |
| 14 | **Band distance** | Remove km or de-emphasise to 14 px; it is vehicle distance, not walk distance, and the user said it is irrelevant while waiting |
| 15 | **Dark contrast** | `#5555AA` on black is 3.27:1; use `#7777CC` for small text, keep `#5555AA` for large titles/icons |
| 16 | **Chip radius / spacing** | 2 px radius, consistent 8 px padding; optional polish |
| 17 | **Theme default** | Long-DOWN is a demo gesture; in production follow a phone setting or persist it; show a hint |
| 18 | **Vietnamese metrics** | Test the font pack with `ế/ộ/ữ`; line heights may need +1–2 px |

---

## 3. Proposed specs

**Font rule (applies to every spec below):** Renaissance for all text and Montserrat Black
for the hero minutes only. Sizes follow the Pebble guideline ladder — 14 / 18 / 24 / 28 for
text, 30 / 42 for hero numbers; no intermediate sizes.

### 3.1 Stops screen (emery 200×228)

```
top bar 24 px
  left   “Điểm gần”         Renaissance 18 Bold   x 6, y 3
  right  “±8 m · 3s”        Renaissance 14        x 194, y 4, right
         “±8 m · cũ 2p”     Renaissance 14, gray  when age > 30 s

list y 28–224
  selected row 64 px, blue
    name      18 Bold white     x 8, y + 6
    distance  14 white          right, y + 8
    ETA row   y + 30
      [32] chip 22 px, white bg / blue text
      ▲ 14
      “10p” 18 Bold white
  unselected rows 28 px, white
    name      18 Regular black  x 8, y + 4
    distance  14 DarkGray       right, y + 4
```

- Ellipsis for unselected names; the selected row may grow to 72 px and wrap to two lines.
- No ETA on unselected rows — the selected row is the only one that bundles it.
- Small 144×168: selected 50, unselected 24; name 14 Bold, distance 14, ETA 14.
- Round 260: top bar two centred lines at y 18/38; list y 60–220; selected 60,
  unselected 26; per-row insets; content width ≥ 160 at the bottom.
- Round 180: top bar two centred lines at y 12/26; list y 36–170; selected 48,
  unselected 22; insets; test on chalk.

**Why name-first:** the user chooses a stop by name; the distance confirms it. With long
Vietnamese names, a 24 px distance gutter steals the width the name needs. If you prefer the
number-first scan, keep the 24 px gutter but raise the name to 24 Bold and add ellipsis —
the three levels must still be distinct (distance > name > ETA by size or weight, not all 18).

### 3.2 Bus screen (emery 200×228)

```
top bar 24 px
  left   stop short name      Renaissance 18 Bold   e.g. “64 Giải Phóng”
  right  “Đến 17:50”          Renaissance 18        fresh
         “Cũ 2p”              Renaissance 14, gray  stale
         “Chưa có xe”         Renaissance 14        no-live
         “Bây giờ”            Renaissance 14        arrived
         “—”                  Renaissance 14        pin miss

hero 24–128
  “10p” Montserrat Black 42 + bus icon 48×56, centred as a group

band 128–228
  [32]  pin glyph  ▲  Giáp Bát      24 Bold
  ────────────────────────────────  rule
  Sau đó  32  ▲  24p               18 / 14
```

- The band is **bus-only**. The km is removed; if it must stay, put it at 14 px gray and drop
  the pin glyph first — chip + pin + triangle + destination + km does not fit at 200 px.
- Pin glyph sits between the chip and the triangle; it means “this route is my bus”.
- “Sau đó” is quiet: plain route text, smaller triangle, smaller type.
- Direction: ▲/▼ are kept, but the first-run card teaches them.

### 3.3 Freshness rules

- Store `s_last_update` and `s_age = now - s_last_update`.
- `age ≤ 30 s`: show the ETA clock; countdown ticks.
- `30 s < age ≤ 120 s`: top-right “Cũ 1p” (gray); countdown **freezes** at the last value.
- `age > 120 s`: “Cũ 3p”; band second line “Dữ liệu 3 phút trước”; hero still shows the last
  known value but the age makes it honest.
- No separate Connecting/Disconnected screen. The user’s principle holds: freshness is a
  property, not a destination.

### 3.4 Round safe-area model

For a circle of radius `r` and a row spanning `y0..y1`:

```c
static int round_inset(int y0, int y1, int r) {
  int cy = r;
  int a = abs(y0 - cy), b = abs(y1 - cy);
  int d = a > b ? a : b;
  int half = sqrt(r*r - d*d);   // integer sqrt on watch
  return r - half;
}
```

Use the inset for the **text boxes** only; keep row backgrounds full-bleed so the blue band
still reaches the bezel. Top bar on 260: two centred lines at y 18/38 (not 2/23). Top bar on
180: y 12/26. Add gabbro + chalk to the screenshot harness.

### 3.5 State matrix

| State | Top-left | Top-right | Hero | Band line 1 | Band line 2 |
|---|---|---|---|---|---|
| Locating | area / stop | “Đang định vị” | — | cached list | “Dữ liệu cũ Np” |
| Live fresh | stop | “Đến 17:50” | 10p | [32] ▲ Giáp Bát | Sau đó 32 ▲ 24p |
| Live stale | stop | “Cũ 2p” | 10p frozen | [32] ▲ Giáp Bát | Dữ liệu 2 phút trước |
| No live | stop | “Chưa có xe” | — | [32] ▲ Giáp Bát | Chưa có xe · mỗi ~15p |
| Arrived | stop | “Bây giờ” | 0p / Đến | [32] ▲ Giáp Bát | Xe đã đến điểm dừng |
| Pin miss | stop | “—” | — | [21A] ▲ — | Không có tuyến 21A ở điểm này |
| End | stop | “—” | — | Hết xe hôm nay | Chuyến đầu 05:00 ngày mai |
| No GPS | “Chưa có GPS” | “—” | — | Bật vị trí trên điện thoại | Đang dùng dữ liệu cũ Np |
| No stops | “Không tìm thấy” | “—” | — | Không có điểm dừng gần đây | Thử lại |
| Proxy down | stop | “Cũ 2p” | frozen | last data | Không kết nối · dữ liệu cũ |

### 3.6 Copy deck (Vietnamese; the demo keeps ASCII until the font pack is installed)

| Key | Copy |
|---|---|
| stops title | Điểm gần |
| accuracy fresh | ±8 m · 3s |
| accuracy stale | ±8 m · cũ 2p |
| eta | Đến 17:50 |
| stale | Cũ 2p |
| no live | Chưa có xe |
| no live sub | Chưa có xe · mỗi ~15p |
| next | Sau đó |
| arrived | Xe đã đến điểm dừng |
| now | Bây giờ |
| pin miss | Không có tuyến 21A ở điểm này |
| end | Hết xe hôm nay |
| first bus | Chuyến đầu 05:00 ngày mai |
| locating | Đang định vị… |
| permission | Bật vị trí trên điện thoại |
| no stops | Không có điểm dừng gần đây |
| retry | Thử lại |
| pin hint | Giữ SELECT để ghim tuyến |
| pinned | Đã ghim 32 |
| direction legend | ▲ chiều đi · ▼ chiều về |
| stale data | Dữ liệu 2 phút trước |

---

## 4. Test plan

**Platforms:** aplite, basalt, chalk, diorite, emery, flint, gabbro.

**States:** locating, stops fresh, stops stale, stops no-fix, bus live, bus arrived,
bus no-live, bus pin-miss, bus stale, end, no stops, proxy down.

**Strings to test (worst case):**

- `ĐH Bách khoa Hà Nội – 1 Đại Cồ Việt`
- `Bệnh viện Lao khoa TƯ`
- `Khu đô thị Times City`
- `Bến xe Giáp Bát`
- `Trần Đại Nghĩa`
- 3-digit minutes (`120p`), 0 min, missing km, pinned route absent
- Vietnamese diacritics on every line (`ế`, `ộ`, `ữ`, `đ`)

**Checks:**

- No text outside the circle on gabbro/chalk.
- No clipped descenders (`p`, `ạ`, `ộ`).
- No overlap between chip / destination / km / pin.
- Top bar text visible at the top of the circle.
- Selected row readable in light, dark, and B&W.
- All buttons still work after the layout changes.

**Harness:** extend `shoot-native.sh` with chalk and aplite/diorite; add a `LONG_STRINGS`
fixture build; capture the 12 states above on the three most constrained platforms first.

---

## 5. Suggested order

1. **P0.1 + P0.2 + P0.3** — round safe area, overflow, pin correctness. One build, verify all
   seven platforms, especially gabbro and chalk.
2. **P0.4 + P0.5 + P0.6** — freshness, arrived, empty/error states. Mostly behavior and copy;
   verify the state matrix.
3. **P1.9 + P1.10** — stops hierarchy and top-bar semantics. Design sign-off before code.
4. **P1.11 + P1.12 + P1.13** — start/first-run flow, pin affordance, direction legend.
5. **P2** — chip radius, dark contrast, icon simplification, Vietnamese font-pack metrics.
6. **Figma** — update `figma/generate_svg.py` with the safe-area and overflow rules, then
   regenerate `timbus-all-screens.svg`; keep it as the editable source, not a separate layout.

---

## 6. What to keep

- One screen, three zones: top bar / hero number / band.
- Blue only for the selected row on stops; white canvas elsewhere.
- Band hierarchy: chip → destination → rule → quiet “Sau đó” row.
- `10p` as one token at hero size, baseline-aligned with the digits.
- The native screenshot harness; it caught the triangles, tofu, and round clipping.
- ASCII placeholder discipline in the demo; the Figma sheet’s Vietnamese strings are the
  right place to test the real font metrics.

The design language is already good. The remaining work is not a restyle — it is making the
same language survive real strings, round screens, stale data, and missing data.
