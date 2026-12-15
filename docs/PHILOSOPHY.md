# Philosophy — building a Pebble app

vnbus-pebble follows Pebble's own design guidance (see
[REFERENCES.md](REFERENCES.md)) and one hard product constraint set by its user:
**no map UI anywhere**. Everything below is either adopted from Pebble guidance
or a deliberate, documented deviation.

## Pebble principles we build on

1. **Glanceable, wrist-first.** Keep layouts simple; show only what is
   immediately required; optimise for the shortest possible look. A bus
   countdown is read in seconds, often mid-conversation.
2. **One main job per screen.** Priority goes to the most common purpose.
   Here: *"my bus arrives in Np"*. Everything else is subordinate or hidden.
3. **Type carries the hierarchy.** Use larger fonts for the most important
   data (Pebble guidance: ~28px for primary items, minimum ~18px for smaller
   ones). vnbus-pebble uses the canonical ladder only — 14/18/24 text,
   30/42 hero numbers — never invented intermediate sizes.
4. **Preserve state for repetitive tasks.** Pebble's guide literally uses a
   bus-timetable example: learn the user's usual journey. vnbus-pebble
   persists the pinned route ("my bus") and is designed to restore the last
   stop instead of restarting from zero.
5. **Direct feedback.** Every input gets immediate visual (or haptic)
   confirmation. A mode with no visible indicator — e.g. a pinned route with
   silently dead UP/DOWN buttons — is a trap; it needs a glyph and a hint.
6. **Cache + age, don't block.** When the phone, Bluetooth, or network is
   unavailable, keep showing cached data *with its age* rather than a blocking
   error screen. vnbus-pebble takes this further: freshness is a property of
   the top bar (ETA clock when fresh, "Cũ 2p" when stale), never a separate
   Connecting…/Disconnected destination screen.
7. **Colour must not lie.** Avoid colours with a pre-conceived meaning that
   does not apply (Pebble guidance). Green implies "go / complete / traffic
   clear" — wrong for a countdown — so vnbus-pebble uses steel blue
   `#0055AA`, and blue only on the important element (selected row, brand
   canvas on the bus screen).
8. **Design for the constrained display first.** Round Pebble displays are
   not rectangles with a circular clip. Top bars and rows need a safe-area
   model (per-row circle insets) designed in from the start — the most
   expensive lesson of this project (see `UI-REVIEW.md` P0.1).
9. **The native renderer is the truth.** A browser mockup cannot show GPath
   geometry, glyph coverage, the round mask, or real font metrics. Every
   design iteration ends in emulator screenshots on the real platforms.
10. **One source of truth.** Watch C code, browser mockup, and design files
    must derive from one layout spec; otherwise they silently diverge
    (they did — see `UI-REVIEW.md` §1.5).

## Adopted Pebble patterns — and deliberate non-adoptions

From Pebble's *Recommended Guidelines and Patterns*:

| Pattern | vnbus decision |
|---|---|
| Cards (single screen, UP/DOWN scrolls a data set) | **Adopted.** The bus screen is a card: UP/DOWN cycles buses at the stop. |
| MenuLayer lists | Not used. One level only: stops → buses. No navigation tree. |
| ActionBarLayer | Not used. Buttons stay unlabelled on the face (no on-watch-face instructions); gestures are taught on a first-run card and in `DEMO.md`. |
| StatusBarLayer | Not used. The custom top bar already carries status (ETA/freshness). |
| Modal dialogs / action menus | Not used for connectivity. Stale/no-live are states, not destinations. |
| Phone-side configuration | Pinned route set on the watch (long-SELECT), not via a config web page. Theme follows a phone setting in production (demo: long-DOWN). |
| Vibration feedback | Reserved for pin confirmation and bus arrival, per guidance. |

## vnbus-specific design commitments

- **Three zones, one screen:** top bar (context/status) / hero (the number) /
  band (which bus, where to). Inherited from PebbleOpenNav layout v4.
- **The stop name is the primary datum** in lists; distance is a sorting key,
  ETA is the reward. (The demo's current distance-first row is flagged P1 in
  `UI-REVIEW.md`.)
- **Minimal, abbreviated text:** `10p`, `4,4 km`, `Sau đó`. Vietnamese
  diacritics ship via the team's font pack; the demo uses ASCII placeholders.
- **Direction without words:** ▲ chiều đi / ▼ chiều về triangles next to the
  route, taught once on a first-run card.
- **Waiting changes what matters:** on the bus screen, location/distance are
  irrelevant; countdown + ETA clock + arrival moment are everything.
