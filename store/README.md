# HanoiBus — Pebble Appstore Assets

Assets ready for uploading HanoiBus to the **Pebble Appstore** ([`https://appstore-api.repebble.com/dashboard`](https://appstore-api.repebble.com/dashboard)) or via `pebble publish` / [`.github/workflows/publish.yml`](../.github/workflows/publish.yml).

## Icons & Banner

| File | Size | Purpose |
|---|---|---|
| [`icon-48.png`](icon-48.png) | `48×48` | Legacy / compact list icon |
| [`icon-80.png`](icon-80.png) | `80×80` | Pebble Appstore `iconSmall` (`--icon-small`) |
| [`icon-144.png`](icon-144.png) | `144×144` | Pebble Appstore `iconLarge` (`--icon-large`) |
| [`banner-720x320.png`](banner-720x320.png) | `720×320` | Pebble Appstore header banner |

## Per-Platform Screenshots (`screenshots/`)

24 native-resolution emulator captures (4 screens × 6 verified Pebble platforms) named with the exact `<platform>_<name>.png` underscore format required by `pebble publish --screenshots`:

- `basalt` (`144×168` Colour — Pebble Time / Time Steel)
- `chalk` (`180×180` Round Colour — Pebble Time Round)
- `diorite` (`144×168` B&W — Pebble 2)
- `emery` (`200×228` Colour — Pebble Time 2)
- `flint` (`144×168` B&W — Pebble 2 Duo)
- `gabbro` (`260×260` Round Colour — Pebble Round 2)

*(Note: `aplite` / Pebble Classic is currently `23.6 KB` against Pebble Classic's `24 KB` total app RAM limit and will need a small RAM trim pass before capturing `aplite` screenshots.)*

To regenerate all 24 screenshots at any time:

```bash
uv run --with pillow python3 scripts/capture-store-screenshots.py
```

## Publishing as an Unlisted App (To Get the Real Thumbnail in Pebble Mobile App)

Sideloaded `.pbw` files always show a grey placeholder in the Pebble mobile app because thumbnails come from the Appstore API. To get your real thumbnail right away without listing publicly:

1. **First-time listing (recommended via Dashboard so you can set Unlisted immediately):**
   - Open [`https://appstore-api.repebble.com/dashboard`](https://appstore-api.repebble.com/dashboard) and sign in.
   - Create a new watchapp named **HanoiBus** (Category: **Daily**), set visibility to **Unlisted**, and upload:
     - `timbus-watch/build/hanoibus.pbw` (or download from the latest Draft GitHub Release)
     - `store/icon-80.png`, `store/icon-144.png`, `store/banner-720x320.png`
     - `store/screenshots/*.png`
   - Install HanoiBus on your phone using its direct Unlisted Appstore link — the Pebble phone app will now show the real bus icon & screenshots.

2. **Automated future updates via GitHub Actions (`.github/workflows/publish.yml`):**
   - Link `thisismartinn/vnbus-pebble` for GitHub OIDC on the Pebble Developer Dashboard (no secret required — the workflow requests an OIDC token via `id-token: write`), **or** add a `PEBBLE_FIREBASE_ID_TOKEN` repository secret.
   - Go to **GitHub → Actions → Publish HanoiBus to Pebble Appstore → Run workflow**.
   - Updating an existing Unlisted app preserves its **Unlisted** visibility until you flip it public in the dashboard.
