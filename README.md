# vnbus-pebble

Hanoi bus departures on PebbleOS: GPS → nearest stops → countdown to your bus,
from live TimBus/Transerco data. One glanceable screen, three zones
(top bar / hero number / band), no map, no menus.

Prototype/demo status: the watchapp in `timbus-watch/` is a fully buildable,
emulator-verified demo with hardcoded data captured live from TimBus on
15 Dec 2026. The real GPS/proxy/polling plumbing is designed but not yet
implemented — see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

![Native emulator flow](native-flow.png)

## Quickstart

```bash
cd timbus-watch
pebble build                                   # all 7 platforms -> build/timbus-watch.pbw
pebble install --emulator emery --pypkjs build/timbus-watch.pbw
pebble emu-button --emulator emery click select   # START -> STOPS -> BUS -> ARRIVED -> NO-LIVE -> END
pebble screenshot --emulator emery shot.png
```

A prebuilt bundle is at `timbus-demo.pbw` (open it with the Pebble phone app to sideload).
Full instructions: [timbus-watch/DEMO.md](timbus-watch/DEMO.md).

Buttons: UP/DOWN browse stops or buses · SELECT advances · BACK goes back ·
long-SELECT pins/unpins "my bus" route (persisted) · long-DOWN toggles light/dark.

## Design in one paragraph

Steel blue `#0055AA` means "the important thing" (selected row, brand canvas) —
never green, which reads as traffic/go. Text is **Renaissance** at canonical
Pebble sizes (14/18/24); hero minutes are **Montserrat Black** (42 large /
30 small). Direction is a triangle: ▲ chiều đi / ▼ chiều về. Data freshness is
shown in the top bar instead of Connecting/Disconnected screens.

## Repo map

| Path | What |
|---|---|
| `timbus-watch/` | C watchapp + PKJS stub; builds for aplite, basalt, chalk, diorite, emery, flint, gabbro |
| `timbus-watch/DEMO.md` | Build, emulator, sideload instructions; button map |
| `mockup.html` | Interactive browser mockup (platform/theme/screen switchers) |
| `figma/` | Figma-ready layered SVGs at true Pebble pixel sizes + `generate_svg.py` |
| `fonts/` | Renaissance + Montserrat Black sources and licences |
| `data/timbus-live-sample.json` | Raw TimBus payloads captured 15 Dec 2026 |
| `screenshots/`, `screenshots-native/` | Mockup renders and real emulator captures |
| `review/` | UI-review renderer + long-name stress-test captures |
| `FEASIBILITY.md` | Feasibility study, architecture rationale, contrast analysis |
| `UI-REVIEW.md` | Retrospective: P0/P1 fix list, state matrix, copy deck, test plan |

## Docs

- [docs/PHILOSOPHY.md](docs/PHILOSOPHY.md) — Pebble app philosophy and how vnbus-pebble applies it
- [docs/TASKFLOW.md](docs/TASKFLOW.md) — user taskflow, screens/states, button map, data flow
- [docs/DESIGN.md](docs/DESIGN.md) — geometry, colour, typography, icons, round safe area
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — C + PebbleKit JS, TimBus endpoints, proxy, AppMessage budget
- [docs/REFERENCES.md](docs/REFERENCES.md) — official Pebble guides and upstream sources

## Licence

Code and docs: MIT (see `LICENSE`). Fonts keep their own licences
(Renaissance: WTFPL/CC0 dual; Montserrat: SIL OFL 1.1 — files in `fonts/`).
TimBus data remains Transerco's; this is an independent prototype.
