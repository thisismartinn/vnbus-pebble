# Design system

Geometry follows upstream PebbleOpenNav `WATCH_LAYOUT.md` v4 (three zones);
see [REFERENCES.md](REFERENCES.md). Retrospective and fix proposals:
[`../UI-REVIEW.md`](../UI-REVIEW.md).

## Platforms & size classes

| Platform | Display | Colour | Size class |
|---|---|---|---|
| emery | 200×228 | colour | large |
| gabbro | 260×260 round | colour | large |
| chalk | 180×180 round | colour | small round |
| basalt | 144×168 | colour | small rect |
| flint | 144×168 | B&W | small rect |
| aplite | 144×168 | B&W | small rect |
| diorite | 144×168 | B&W | small rect |

| Element | Large (emery, gabbro) | Small rect | Small round (chalk) |
|---|---|---|---|
| Hero minutes | 42 | 30 | 30 |
| Band (route/destination) | 24 Bold | 18 Bold | 18 Bold |
| Top bar | 18 Bold / 18 | 14 Bold / 14 | 14 Bold / 14 |
| Bus icon | 48×56 | 44×52 | 33×39 |

## Three zones

- **Top bar** — context left (stop/area, "Điểm gần"), status right (GPS
  accuracy + data age on stops; ETA clock / freshness on bus). On gabbro the
  top bar becomes two centred lines inside the circle's safe cap.
- **Middle/hero** — the minutes as one token (`10p`, Montserrat Black),
  centred as a group with the bus icon, 20 px gap. Counts down on the watch.
- **Band** — contrasting block: `[route]` chip + direction triangle +
  destination (24/18 Bold), a rule, then a quiet "Sau đó" row
  (route ▲ next minutes) or a state line.

Stops screen inverts the system: white canvas (light) / black (dark), with
steel blue **only** on the selected row, which bundles name, distance and
`[route] ▲ Np`. Bus screen canvas is steel blue (light) — the hero is the
only content there.

## Colour roles

| Role | Colour | Used for |
|---|---|---|
| Brand canvas | `#0055AA` | Bus screen background (light theme, colour platforms) |
| Emphasis | `#0055AA` | Selected stops row, bus icon on start |
| Dark accent | `#5555AA` | Dark-theme emphasis (contrast caveat: 3.27:1 on black — `UI-REVIEW.md` P1.15) |
| Surface | white / black | Band, stops list, per theme |
| Muted text | `#AAAAAA` on black, `#555555` on white | Secondary/status text |
| B&W platforms | black/white only | Same layout, 1-bit colours |

Green is never used: it implies traffic/go semantics that do not apply.

## Typography

- **Renaissance** for all text; **Montserrat Black** for hero minutes only
  (the Gotham/Bitham hero slot). No system fonts in the watchapp.
- Canonical Pebble sizes only: text **14 / 18 / 24 / 28**, hero numbers
  **30 / 42**. Per Pebble guidance, primary data gets the large sizes and
  secondary text stays ≥14 (≥18 preferred) — guideline: ~28px for larger
  items, minimum 18px for smaller ones.
- Bundled as custom fonts (`timbus-watch/resources/fonts/`). The SDK derives
  a font's pixel height from the first integer in its resource name
  (`FONT_RENAISSANCE_18_BOLD` → 18px), and glyph sets are trimmed with
  `characterRegex` to keep the pack small (~31 KB resources per platform).
- Vietnamese: the bundled Renaissance cuts lack compound-tone precomposed
  glyphs (ế, ộ, ữ, ạ… tofu). Demo strings are ASCII placeholders; the team's
  Vietnamese font pack replaces them without API changes. Figma layers name
  the Renaissance families so the pack maps 1:1.

## Iconography

- Direction: filled triangles ▲ (chiều đi) / ▼ (chiều về) drawn as GPaths —
  never the ▲▼ text glyphs (unreliable/absent in fonts). First-run legend
  proposed in `UI-REVIEW.md`.
- Bus icon: vector-drawn (body, windows, wheels), 48×56 / 44×52 / 33×39.
- Pin glyph next to the route chip when a route is pinned (proposed,
  `UI-REVIEW.md` P1.12) — pin state must be visible.

## Round displays

Text must fit the circle, not the bounding box. Per-row inset model:
`inset(y) = r − √(r² − (y − cy)²)` over the row's vertical extent; row
backgrounds stay full-bleed, text boxes shrink. Gabbro top bar: two centred
lines at y≈18/38 (260px) / y≈12/26 (180px); the band uses PebbleOS screen
text flow on gabbro. Known demo defects (top bar outside the circle, last
row clipped, long names overflowing) are listed as P0 in `UI-REVIEW.md`.
