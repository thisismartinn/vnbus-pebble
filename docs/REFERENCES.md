# References

## Official Pebble documentation (RePebble developer guides)

- [Recommended Guidelines and Patterns](https://developer.repebble.com/guides/design-and-interaction/recommended/)
  — simplicity, glanceability, larger fonts for primary data (~28px, min ~18px),
  colour semantics, feedback, preserve state (bus-timetable example), cache
  data with its age, Cards/Menu/ActionBar/StatusBar patterns.
- [Design and Interaction](https://developer.repebble.com/guides/design-and-interaction)
  — guide hub for the above and the patterns below.
- [Round App Design](https://developer.repebble.com/guides/design-and-interaction/in-the-round)
  — designing for circular displays; text flow per row.
- [Round App UI](https://developer.repebble.com/guides/user-interfaces/round-app-ui)
  — implementing round layouts in code (`PBL_ROUND`, bounds-relative `GRect`s).
- [System Fonts](https://developer.repebble.com/guides/app-resources/system-fonts)
  — built-in font keys/sizes (Gothic 14–28, Bitham 30/42, …) that vnbus-pebble's
  canonical size ladder mirrors.
- [Watchface tutorial, part 2 (custom fonts)](https://developer.repebble.com/tutorials/watchface-tutorial/part2)
  — bundling a `.ttf`, `fonts_load_custom_font(resource_get_handle(...))`.
- [Guides table of contents](https://developer.repebble.com/guides/toc)
  — AppMessage, PebbleKit JS, persistent storage, layers (APIs used in
  `docs/ARCHITECTURE.md`).

Adoption/deviation mapping for each recommended pattern:
[PHILOSOPHY.md](PHILOSOPHY.md).

## Upstream design source

- **PebbleOpenNav** (`thisismartinn/pebble-open-nav`) — the layout this app
  follows: `design/WATCH_LAYOUT.md` v4 (three zones, font mapping
  Renaissance→Gothic sizes, Metropolis Black 42/30 hero slots mapped to
  Bitham, colour tables) and `design/figma-layers.txt` (exact layer
  geometry). Not vendored in this repo; consult that repository.
- An earlier internal reference clone (`reference-pebble-navi`) informed the
  feasibility study and is likewise not vendored.

## Data source

- TimBus/Transerco website endpoints, reverse-engineered (community work:
  `hypnguyen1209/timbus-api`); verified live 15 Dec 2026, samples in
  `../data/timbus-live-sample.json`. No official API; HTTP-only, hence the
  planned HTTPS proxy.
- World Bank Hanoi GTFS (CC-BY) noted as scheduled-data fallback only
  (stop IDs do not match TimBus).

## Fonts

- **Renaissance** — metrically compatible Raster Gothic Condensed remake
  (`pebble-dev/renaissance`); dual-licensed WTFPL / CC0 1.0. See
  `../fonts/Renaissance-LICENSE.md`.
- **Montserrat Black** — Gotham-substitute for the hero minutes; SIL Open
  Font License 1.1 (Julieta Ula / Montserrat project). See
  `../fonts/Montserrat-OFL.txt`.
- Vietnamese diacritics: team-provided Vietnamese font pack (pending);
  demo strings are ASCII placeholders.

## In this repo

- `../FEASIBILITY.md` — live TimBus probe results and architecture rationale.
- `../UI-REVIEW.md` — retrospective, P0/P1 fixes, state matrix, copy deck,
  test plan (with `../ui-review.png`, `../ui-proposal.png`, `../review/`).
