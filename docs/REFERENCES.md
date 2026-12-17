# References

## Official Pebble documentation (RePebble developer guides — verified Dec 2026)

- [Recommended Guidelines and Patterns](https://developer.repebble.com/guides/design-and-interaction/recommended/)
  — glanceability, canonical font ladder, colour semantics, direct feedback, preserving state
  (bus-timetable example), caching data with age.
- [Round App Design](https://developer.repebble.com/guides/design-and-interaction/in-the-round)
  & [Round App UI](https://developer.repebble.com/guides/user-interfaces/round-app-ui)
  — circular safe-area insets and `graphics_text_attributes_enable_screen_text_flow`.
- [Using and Writing Plugins (Mobile App 2.0+)](https://developer.repebble.com/guides/plugins/preview/)
  — `plugin.js` inside a `.pbw`, watchface Complications (`preferences/complications`),
  built-in `weather/location` sunrise/sunset, bundled `configPage` (`config.html`) with live
  `Pebble.sendMessage()`, and `manifestVersion: 2` `usesPermissions`.
- [Local Timeline Pins](https://developer.repebble.com/guides/pebble-timeline/timeline-local-pins/)
  — `Pebble.insertTimelinePin()` / `deleteTimelinePin()` directly from PKJS/Plugin with no
  cloud timeline server or API key.
- [AppGlance C API](https://developer.repebble.com/guides/user-interfaces/appglance-c/)
  & [AppGlance in PebbleKit JS](https://developer.repebble.com/guides/user-interfaces/appglance-pebblekit-js/)
  — live `{time_until}` launcher countdowns via C `app_glance_reload()` (note: PKJS
  `Pebble.appGlanceReload()` is unsupported in Pebble App 2.0).
- [Touch](https://developer.repebble.com/guides/events-and-services/touch/)
  & [Speaker](https://developer.repebble.com/guides/events-and-services/speaker/)
  — Pebble Time 2 / Round 2 progressive enhancement APIs.
- [PebbleOS Changelog (up to v4.48.1)](https://ndocs.repebble.com/pebbleos-changelog)
  & [Pebble Mobile App Changelog](https://ndocs.repebble.com/changelog)
  — 128 KB Emery/Gabbro binaries, 1 MB app cap, per-segment vibration amplitude, multi-language packs, OS Dark Mode.
- [System Fonts](https://developer.repebble.com/guides/app-resources/system-fonts)
  & [Custom Fonts Tutorial](https://developer.repebble.com/tutorials/watchface-tutorial/part2)
  — `fonts_load_custom_font`, `targetPlatforms` resource filtering.

Adoption/deviation mapping: [PHILOSOPHY.md](PHILOSOPHY.md).

## Upstream design source

- **PebbleOpenNav** (`thisismartinn/pebble-open-nav`) — three-zone layout lineage
  (`design/WATCH_LAYOUT.md` v4) adapted for transit hierarchy and sharp 90° geometry.

## Data source

- TimBus/Transerco website endpoints, reverse-engineered (`hypnguyen1209/timbus-api`);
  verified live 15 Dec 2026, samples in [`../data/timbus-live-sample.json`](../data/timbus-live-sample.json).
  HTTP-only, hence the planned ~30-line Cloudflare Worker HTTPS proxy.
- World Bank Hanoi GTFS (CC-BY) noted as scheduled-data fallback only (stop IDs differ).

## Fonts

- **Renaissance** — metrically compatible Raster Gothic Condensed remake (`pebble-dev/renaissance`);
  dual-licensed WTFPL / CC0 1.0 (`../fonts/Renaissance-LICENSE.md`).
- **Montserrat Black** — hero minutes (`42`/`30`); SIL OFL 1.1 (`../fonts/Montserrat-OFL.txt`).
- Vietnamese diacritics: team-provided Vietnamese Renaissance font pack swaps in 1:1.

## In this repo

- [`sitemap-and-flows.html`](sitemap-and-flows.html) — interactive Sitemap, 7 Task Flows, Vision & 2026 API Spec.
- [`../FEASIBILITY.md`](../FEASIBILITY.md) — live TimBus probe results & 2026 SDK addendum.
- [`../UI-REVIEW.md`](../UI-REVIEW.md) — retrospective, resolved P0/P1 fixes, and test matrix.
