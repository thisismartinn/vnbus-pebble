# Philosophy — building a wrist-first Pebble app

**North Star:** *"Wrist-First Transit Glance — Single `.pbw`, Zero Companion App, Phone Stays Pocketed."*

In Hanoi heat, rain, or crowded stops, pulling out a smartphone just to check TimBus is slow
and awkward. `vnbus-pebble` turns a 4-tap phone lookup into a **1.5-second, one-handed wrist
glance**: open via Quick Launch (or glance at a watchface Complication), confirm your stop bay,
read one huge countdown, and let subtle wrist haptics tell you when to step to the curb.

## Core principles

1. **Glanceable, wrist-first.** One main job per screen (*"when is my bus coming, and do I walk
   or wait?"*). No map UI anywhere, no nested menus, no printed button chrome on the face.
2. **Single `.pbw`, zero companion app.** Runs 100% inside the official Pebble mobile app 2.0+
   (iOS & Android) via C watchapp + `plugin.js`/PKJS + bundled `config.html`. Never force users
   to install a separate native phone app.
3. **Cache-first instant open.** Zero blocking splash screen. Open straight on `STOPS` using
   flash-cached nearby stops (or saved Home/Work stops indoors) while GPS refreshes quietly in
   the top bar.
4. **Opposite-side clarity before commitment.** Hanoi stops 3–6 m apart across Giải Phóng serve
   completely different lines. Never silently auto-pick a stop; show stop name first, distance
   right, and bundle pinned/sibling routes (`[32] ▸ 10p · 03A, 28`) inside the selected row.
5. **Freshness is a top-bar property, never a modal wall.** Replace the ETA clock with an
   inverted high-contrast `[Cũ 2p]` badge after 30 s offline and freeze the countdown so the
   watch never lies. No "Connecting…" or "Disconnected" destination screens.
6. **Direct feedback, zero dead modes.** Pinned routes show a visible square pin glyph next to
   the route chip and vibrate once (`100 ms`), while `UP`/`DOWN` stays unlocked so users can
   still peek at other buses without feeling trapped.
7. **Colour must not lie.** Steel blue `#0055AA` (`7.3:1` with white) means brand/selection;
   `#55AAFF` (`~8.5:1` on black) is the dark accent; never green ("traffic/go"), and never gray
   on 1-bit B&W displays.
8. **Sharp 90° pixel-honest craft.** Zero rounded corners on rectangular displays, chips,
   badges, pagination pips, dividers, or the bus icon — crisp at every pixel from `144×168`
   Aplite to `260×260` Gabbro.
9. **Design for the constrained displays first.** Both round (`chalk` 180×180, `gabbro` 260×260)
   and small B&W (`aplite` 24 KB RAM, `flint`/`diorite`) get first-class safe-area chord math,
   platform-filtered fonts, and 2 px zone dividers.
10. **One source of truth.** Watch C code (`timbus-watch.c`), Figma SVG generator
    (`figma/generate_svg.py`), and browser mockup (`mockup.html`) implement the exact same spec.

## Adopted PebbleOS (2026) patterns — and deliberate non-adoptions

| Pattern / API | vnbus-pebble decision |
|---|---|
| Cards (single screen, `UP`/`DOWN` cycles) | **Adopted.** Bus screen is a card with quiet right-edge pagination pips. |
| Watchface Quick Launch | **Adopted.** 1-second launch from any watchface. |
| C `AppGlance` (`app_glance_reload`) | **Adopted (Basalt–Gabbro).** Live `{time_until}` launcher countdown (PKJS `appGlanceReload` is unsupported in Pebble App 2.0). |
| Pebble Plugins (`plugin.js` in `.pbw`) | **Adopted (target).** Feeds watchface Complications, Index 01, and reads built-in `weather/location` sunrise/sunset for Auto Dark Mode. |
| Local Timeline Pins (`insertTimelinePin`) | **Adopted (target).** Drops local `2p` reminder pins with zero cloud server or API key so alerts still fire after exiting the watchapp. |
| Bundled `config.html` (`configPage`) | **Adopted (target).** Replaces legacy Clay; live-searches the cached 5,580 stops via `Pebble.sendMessage()` inside the official Pebble app. |
| Optional Touch & Speaker (`emery`/`gabbro`) | **Progressive enhancement.** Tap stop / swipe bus + gentle arrival chime (respects Quiet Time), with 100% 4-button parity everywhere. |
| `MenuLayer` / `ActionBarLayer` / `StatusBarLayer` | **Not used.** Two shallow levels (`STOPS` → `BUS`), custom 3-zone top bar, unlabelled buttons taught once on a first-run card. |
| Separate iOS/Android companion app | **Explicit non-goal.** Core Devices does not support PebbleKit iOS; single `.pbw` works everywhere. |
| Maps, on-watch search, A→B routing, vehicle `km` | **Explicit non-goals.** Clutter a `144×168` display and belong on the phone. |
