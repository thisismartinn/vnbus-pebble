# timbus-watch

TimBus VN watchapp for PebbleOS — C watchapp + PebbleKit JS inside a **single standalone `.pbw`** (no separate iOS/Android companion app; runs inside the official Pebble mobile app).

## Building & running

```sh
pebble build                          # build for all 7 targetPlatforms
pebble install --emulator emery       # install on Pebble Time 2 emulator
pebble install --emulator chalk       # install on Pebble Time Round emulator
pebble install --emulator gabbro      # install on Pebble Round 2 emulator
pebble install --phone <ip>           # install to a paired phone
```

## Target platforms (all 7 supported)

| Size class | Platforms | Display | Bundled fonts |
|---|---|---|---|
| Large colour | `emery`, `gabbro` | 200×228 rect, 260×260 round | 5 (`14`, `18`, `18b`, `24b`, `m42`) |
| Small colour | `basalt`, `chalk` | 144×168 rect, 180×180 round | 4 (`14`, `14b`, `18b`, `m30`) |
| Small B&W | `aplite`, `diorite`, `flint` | 144×168 1-bit B&W | 4 (`14`, `14b`, `18b`, `m30`) |

Fonts are filtered per platform in `package.json` (`targetPlatforms`) so Aplite stays safely within its 24 KB RAM limit.

## Project layout

```text
src/c/timbus-watch.c   C watchapp (sharp 90° UI, round chord insets, C AppGlance)
src/pkjs/index.js      PKJS runtime (heartbeat stub -> target: plugin.js + fetch + Local Pins)
resources/fonts/       Renaissance (14/18/24) + Montserrat Black (30/42)
package.json           App metadata, targetPlatforms, filtered font resources, location capability
wscript                Pebble SDK build script
DEMO.md                Emulator walkthrough and button map
```

## Documentation

- Project architecture & 2026 Pebble App 2.0 APIs: [`../docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md)
- Full SDK reference: <https://developer.repebble.com>
