# vnbus-pebble (TimBus VN)

Hanoi bus departures on PebbleOS: **single standalone `.pbw` inside the official Pebble mobile app (zero separate iOS/Android companion app)**. GPS/saved stops → name-first bay choice → 3-zone countdown hero → subtle wrist haptics, powered by live TimBus/Transerco data.

Prototype status: the C watchapp in [`timbus-watch/`](timbus-watch/) is updated for all 7 Pebble platforms (`aplite`, `basalt`, `chalk`, `diorite`, `emery`, `flint`, `gabbro`) with hardcoded data captured live from TimBus on 15 Dec 2026, C `AppGlance` support, and a PKJS heartbeat stub. Real GPS, `plugin.js` Complications / Local Pins, bundled `config.html`, and the ~30-line HTTPS proxy are designed in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

![Figma all-platform sheet](figma/preview-sheet.png)

## Quickstart

```bash
cd timbus-watch
pebble build                                   # all 7 platforms -> build/timbus-watch.pbw
pebble install --emulator emery --pypkjs build/timbus-watch.pbw
pebble emu-button --emulator emery click select   # STOPS -> BUS -> STALE -> ARRIVED -> NO-LIVE -> END
pebble screenshot --emulator emery shot.png
```

Full emulator & sideload guide: [timbus-watch/DEMO.md](timbus-watch/DEMO.md).

**Buttons (demo):** Opens straight on `STOPS` · `UP`/`DOWN` browse stops or buses (stays active even when pinned) · `SELECT` opens stop / cycles BUS demo states (production: Force Refresh) · `Long-SELECT` pins/unpins "my bus" route (persisted in flash) · `Long-DOWN` toggles Light/Dark · `BACK` goes back / exits cleanly on `STOPS`.

## Design & 2026 PebbleOS architecture in one paragraph

**Zero rounded corners on screen:** rectangular displays, route chips, inverted stale badges (`[Cũ 2p]`), pagination pips, dividers, and the thick-stroke bus icon all use sharp 90° (`GCornerNone`) geometry. Steel blue `#0055AA` (`GColorCobaltBlue`, 7.3:1 with white) marks the brand canvas & selected row; `#55AAFF` (`GColorPictonBlue`, ~8.5:1 on black) is the dark accent; 1-bit B&W and dark screens draw a 2 px zone divider at `S_bandY`. Text is **Renaissance** (`14/18/24`, filtered per platform in `package.json` for Aplite's 24 KB RAM); hero minutes are **Montserrat Black** (`42`/`30`). Direction is a right chevron `▸` toward the terminus (`[32] ▸ Giáp Bát`). On **Pebble Mobile App 2.0+** & **PebbleOS v4.48+**, everything ships in one `.pbw`: watch C binary + C `AppGlance` (`{time_until}`), `plugin.js` (Watchface Complications, Local Timeline Pins, auto sunrise/sunset theme), and bundled `config.html` (`configPage`, replacing legacy Clay).

## Repo map

| Path | What |
|---|---|
| `timbus-watch/` | C watchapp + PKJS stub; builds for `aplite`, `basalt`, `chalk`, `diorite`, `emery`, `flint`, `gabbro` |
| `timbus-watch/DEMO.md` | Build, emulator, sideload instructions, and button map |
| `figma/` | Figma-ready layered SVGs at 1:1 Pebble pixel sizes (20 screens, zero rounded corners) + `generate_svg.py` |
| `mockup.html` | Interactive browser watch mockup synced 1:1 with `timbus-watch.c` & `figma/` |
| `docs/sitemap-and-flows.html` | Interactive Sitemap, 7 Hanoi Commuter Task Flows, Vision & 2026 API Spec |
| `fonts/` | Renaissance + Montserrat Black sources and licences |
| `data/timbus-live-sample.json` | Raw TimBus payloads captured 15 Dec 2026 |
| `screenshots-native/`, `screenshots/` | Native emulator captures and historical mockup renders |
| `review/` | UI-review renderer + long-name stress-test captures |
| `FEASIBILITY.md` | Original live TimBus probe, contrast analysis, and 2026 SDK addendum |
| `UI-REVIEW.md` | UI audit, P0/P1 fixes (resolved & remaining), state matrix, and test plan |

## Docs

- [docs/PHILOSOPHY.md](docs/PHILOSOPHY.md) — wrist-first vision, Pebble principles, and non-goals
- [docs/TASKFLOW.md](docs/TASKFLOW.md) — 7 Hanoi commuter task flows, button & haptic grammar, state matrix
- [docs/DESIGN.md](docs/DESIGN.md) — sharp 90° geometry, exact 64-colour palette, typography, round chord insets
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — single-`.pbw` Pebble App 2.0+ stack (`plugin.js`, bundled `config.html`, C `AppGlance`, Local Pins, HTTPS proxy)
- [docs/REFERENCES.md](docs/REFERENCES.md) — official 2026 RePebble guides and upstream sources
- [docs/sitemap-and-flows.html](docs/sitemap-and-flows.html) — interactive visual sitemap & commuter task-flow explorer

## Licence

Code and docs: MIT (see `LICENSE`). Fonts keep their own licences
(Renaissance: WTFPL/CC0 dual; Montserrat: SIL OFL 1.1 — files in `fonts/`).
TimBus data remains Transerco's; this is an independent prototype.
