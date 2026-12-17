# Design system

Geometry derives from upstream PebbleOpenNav `WATCH_LAYOUT.md` v4 (three zones),
refined across all 7 Pebble platforms for transit-specific hierarchy, circular safe areas,
and **strictly zero rounded corners on screen**. Audit history: [`../UI-REVIEW.md`](../UI-REVIEW.md).

## Hard visual rule: zero rounded corners on screen

Every rectangular screen frame, route chip, inverted stale badge (`[Cũ 2p]`), selection bar,
horizon divider, pagination pip, and the bus icon uses sharp 90° corners (`GCornerNone` in C,
no `rx`/`ry` in Figma SVGs). Only physically round displays (`chalk` 180×180 and `gabbro`
260×260) use a circular screen mask.

## Platforms & size classes

| Platform | Display | Colour | Size class | Bundled fonts | Top bar (`S_topH`) | Band (`S_bandY`) | Bus icon |
|---|---|---|---|---|---|---|---|
| `emery` (Time 2) | 200×228 | 64-colour | large rect | 5 (`14/18/18b/24b/m42`) | 26 px | 128 px | 48×54 |
| `gabbro` (Round 2) | 260×260 round | 64-colour | large round | 5 (`14/18/18b/24b/m42`) | 56 px (y=16/36) | 144 px | 48×54 |
| `chalk` (Time Round) | 180×180 round | 64-colour | small round | 4 (`14/14b/18b/m30`) | 44 px (y=12/27) | 102 px | 32×38 |
| `basalt` (Time/Steel) | 144×168 | 64-colour | small rect | 4 (`14/14b/18b/m30`) | 22 px | 86 px | 40×46 |
| `flint` / `diorite` / `aplite` | 144×168 | 1-bit B&W | small rect | 4 (`14/14b/18b/m30`) | 22 px | 86 px | 40×46 |

Fonts are filtered per size class with `targetPlatforms` in `timbus-watch/package.json` so
`aplite` stays safely inside its 24 KB RAM budget (binary + 4 fonts + 128 B AppMessage inbox).

## Three zones

- **Top bar** — shown on **all 7 platforms** (including 144×168):
  - **Stops:** left `"Điểm gần"` (`18b`/`14b`), right `"±8 m · 3s"` (`14` muted; compact `"±8m · 3s"` on 144×168).
  - **Bus:** left stop short name (`"64 Giải Phóng"`, ellipsized), right status:
    - Fresh: `"Đến 17:50"` (large/round) or `"17:50"` (144×168)
    - Stale (`>30 s`): high-contrast inverted sharp badge `[Cũ 2p]` (white bg / blue text on light colour; inverted B&W on 1-bit & dark — never low-contrast gray-on-blue)
    - Arrived: `"Bây giờ"` · No live: `"Chưa có xe"` / `"Chưa có"` · Pin miss: `"—"`
  - On **both** `gabbro` and `chalk`, the top bar switches to two centred lines inside the top circular cap (`y=16/36` Gabbro, `y=12/27` Chalk).
- **Middle / hero** — countdown as one token (`10p`, arrived `0p`, no-live sharp horizontal dash `—`) in **Montserrat Black** (`42`/`30`), paired with the crisp square-cornered bus icon. When a stop has multiple approaching buses, quiet vertical `3×3`/`4×4` **pagination pips** sit along the right edge (filled = current bus, 1 px hollow outline = other buses), and hero centring reserves space for them so they never crowd on 144×168 or Chalk.
- **Band** — contrasting block (`y = S_bandY..h`) with a 2 px horizon rule whenever hero and band share a background (all 1-bit B&W screens and dark mode):
  - Line 1 (bus-only, vehicle `km` removed): `[route]` sharp chip + optional square pin glyph + right chevron `▸` + terminus (`24b`/`18b`, stepping down one rung to `18b`/`14b` before trailing ellipsis so 5-char routes like `08BCT` and long names never clip).
  - 1 px rule + Line 2: `"Sau đó 32 ▸ 24p"`, `"Dữ liệu 2 phút trước"`, `"Xe đã đến điểm dừng"`, `"Chưa có xe · mỗi ~15p"`, or `"Không có tuyến <s_pin>"`.

### Stops screen (name-first hierarchy)

- White canvas (light) / black (dark); steel blue `#0055AA` **only** on the selected row (inverted black/white on 1-bit B&W).
- **Primary datum = stop name** (left, `18`/`14`, bold when selected, trailing ellipsis); **secondary datum = distance** (right, `14`, muted when unselected).
- The selected row bundles the **pinned route** (if set, with square pin glyph, or `"Không có"` if absent) or the soonest bus (`[32] ▸ 10p`), plus a quiet sibling route preview (`· 03A, 28`) on large screens to resolve opposite-side stops 3–6 m apart.

## Exact Pebble 64-colour palette

Only exact 2-bit-per-channel (`00/55/AA/FF`) Pebble palette colours are used — zero dithering on colour watches, strictly black/white on 1-bit watches:

| Role | Hex / Pebble constant | Contrast & usage |
|---|---|---|
| Brand canvas & emphasis (light) | `#0055AA` (`GColorCobaltBlue`) | Bus screen light bg, selected stops row, light start icon (7.3:1 with white) |
| Dark accent (dark, colour) | `#55AAFF` (`GColorPictonBlue`) | Dark-theme emphasis/icons (~8.5:1 on black; replaces low-contrast `#5555AA` and non-palette `#7777CC`) |
| Surface | `#FFFFFF` / `#000000` | Band & stops canvas per theme |
| Muted text (light) / dark divider | `#555555` (`GColorDarkGray`) | Secondary text on white (7.46:1), 2 px dark-mode horizon rule |
| Muted text (dark) | `#AAAAAA` (`GColorLightGray`) | Secondary & band text on black (9.0:1); never placed on `#0055AA` |
| 1-bit B&W (`aplite`/`diorite`/`flint`) | `#000000` / `#FFFFFF` only | Same layout, 2 px solid horizon divider, zero checkerboard gray |

Green is never used: it implies traffic/go semantics that do not apply to a bus countdown.

## Typography

- **Renaissance** for all text (`14` / `18` / `24`); **Montserrat Black** (`30` / `42`) for hero minutes only. No system fonts in the C app.
- `characterRegex` includes `[\x20-\x7E\xA0-\xFF\u2014\u2026]` (covers `±`, `·`, `—`, `…`) for text and `[0-9p]` for hero numbers.
- Vietnamese: bundled Renaissance lacks compound-tone precomposed glyphs (`ế`, `ộ`, `ữ`, `ơ`, `ư`), so the C demo uses ASCII strings until the Vietnamese Renaissance pack swaps in 1:1; Figma SVGs and `mockup.html` already verify full Vietnamese copy.

## Iconography

- **Direction:** sharp filled right chevron `▸` drawn procedurally without per-frame `GPath` heap allocations — communicates "toward terminus" cleanly with zero legend (replacing ambiguous `▲`/`▼` which conflicted with Pebble UP/DOWN paging and Transerco's arbitrary `Đi`/`Về` labels).
- **Bus icon:** thick-stroke square-cornered front-view silhouette drawn via outer fill + inner cutout (`GCornerNone`), two windshield panes, horizontal bumper, small square headlights, and distinct rectangular tires below the chassis (`48×54`, `40×46`, `32×38`).
- **Pin glyph:** sharp geometric square head with inner cutout + stem next to the route chip whenever `s_pin` is active.

## Round displays (`gabbro` 260×260 & `chalk` 180×180)

Every text row and band line computes its exact circular chord inset with integer `round_inset(y0, y1, size)` (`r − ⌊√(r² − d²)⌋`) while keeping selection bars and zone fills full-bleed to the bezel. `chalk` uses a 4-row scrolling Stops viewport (`y = 46..156`) so the bottom row stays wide and legible; `gabbro` fits all 5 rows cleanly (`y = 58..224`). Both round platforms enable `graphics_text_attributes_enable_screen_text_flow`.

## Single source of truth

`timbus-watch/src/c/timbus-watch.c`, `figma/generate_svg.py` (20 screens in `figma/timbus-all-screens.svg`), and `mockup.html` share the exact same platform geometry, colour tokens, sharp-corner rules, and round chord math.
