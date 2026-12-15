# TimBus VN — Figma-ready files

Figma's native `.fig` format is proprietary/binary, so these SVGs are the editable source:
drag any SVG onto a Figma canvas and it lands as **named groups with editable text and
vector shapes** (rects, triangles, bus icon) at true Pebble pixel sizes.

## Files

- `timbus-all-screens.svg` — the whole sheet on one canvas (preview: `preview-sheet.png`)
- One file per screen: `emery-start`, `emery-stops`, `emery-bus`, `emery-nolive`,
  `emery-arrived`, `emery-end`, `emery-dark-bus`, `flint-bus`, `flint-stops`,
  `gabbro-bus`, `gabbro-stops` (200×228 / 144×168 / 260×260, matching the watches)
- `generate_svg.py` — regenerates everything (`python3 figma/generate_svg.py`)

## Import

1. Open your Figma file, drag `timbus-all-screens.svg` (or a single screen) onto the canvas.
2. Each screen is a group named after the screen; inside are plain shapes + text layers.
3. Save the Figma file as `.fig` from Figma when you're happy — that's the binary version.

## Fonts & colours (swap in Figma)

- Text uses **Renaissance** throughout (canonical Pebble sizes 14/18/24/28 only) and
  **Montserrat Black** for the hero minutes (42 large / 30 small). Layer sizes: top 18/14,
  band 24/18, hero 42/30. Source TTFs live in `../fonts/`; swap in your Vietnamese pack
  when ready (families map 1:1 — `Renaissance 14/18/24/28`, `Montserrat`).
- Fills are exact hex: steel blue `#0055AA`, bright blue `#5555AA`, grey `#AAAAAA`,
  white/black. These are native Pebble 64-colour palette values.

Layout/geometry follows the upstream PebbleOpenNav `WATCH_LAYOUT.md` v4
(see `../docs/REFERENCES.md`);
the same screens are implemented in `../timbus-watch/` (C watchapp) and `../mockup.html`.
