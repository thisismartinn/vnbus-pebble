# TimBus VN — Figma-ready files

Figma's native `.fig` format is proprietary/binary, so these SVGs are the editable source:
drag `timbus-all-screens.svg` (or any single-screen SVG) onto a Figma canvas and it lands
as **named groups with editable text and vector shapes** (`top-bar`, `hero`, `bus-icon`,
`pagination-pips`, `band`, `stops-list`, `chip`, `pin-glyph`) at true 1:1 Pebble pixel sizes.

## Rules

- **Zero rounded corners on screen:** rectangular displays (Emery, Basalt, Flint/Aplite/Diorite),
  route chips, stale badges, dividers, pagination pips, and the bus icon all use sharp 90°
  geometry (`rx=0` / `GCornerNone`). Only physically circular watches (Chalk 180×180, Gabbro 260×260)
  use a circular screen clip.
- **Exact Pebble 64-colour palette:**
  - `#0055AA` (`GColorCobaltBlue`) — light-theme canvas & selected row (7.3:1 with white)
  - `#55AAFF` (`GColorPictonBlue`) — dark-theme accent (~8.5:1 on black)
  - `#555555` (`GColorDarkGray`) — muted text on white & dark-theme zone divider
  - `#AAAAAA` (`GColorLightGray`) — muted/band text on black
  - `#FFFFFF` / `#000000` — surface & 1-bit B&W platforms (zero dithering)
- **Canonical Pebble fonts:** Renaissance `14` / `18` / `24` for text and Montserrat Black
  `42` (large) / `30` (small) for hero minutes. Swap in your Vietnamese Renaissance pack 1:1.

## Files

- `timbus-all-screens.svg` — all 20 screens across every Pebble display class on one Figma sheet
  (preview: `preview-sheet.png`)
- **Row 1 — Emery (200×228 color):** `emery-stops`, `emery-bus`, `emery-stale`, `emery-arrived`,
  `emery-nolive`, `emery-pinmiss`, `emery-end`, `emery-start`
- **Row 2 — Dark + Small Rect (144×168):** `emery-dark-bus`, `emery-dark-stops`, `basalt-bus`,
  `basalt-stops`, `flint-bus`, `flint-stops`, `flint-dark-bus`
- **Row 3 — Round (180×180 & 260×260):** `chalk-bus`, `chalk-stops`, `gabbro-bus`, `gabbro-stops`,
  `gabbro-dark-bus`
- `generate_svg.py` — regenerates every SVG (`python3 figma/generate_svg.py`)

## Import into Figma

1. Open your Figma file and drag `figma/timbus-all-screens.svg` (or any individual `.svg`) onto the canvas.
2. Each watch screen imports as a named frame/group at true Pebble pixel dimensions (`200×228`, `144×168`, `180×180`, `260×260`).
3. Save as `.fig` if you need a local binary archive.
