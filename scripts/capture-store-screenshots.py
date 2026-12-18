#!/usr/bin/env python3
"""Capture Appstore-ready screenshots for HanoiBus across all 7 Pebble platforms.

Outputs files into store/screenshots/ using the exact underscore naming required
by `pebble publish --screenshots` (e.g. emery_01_upcoming.png, gabbro_02_bus_stops.png),
plus a contact sheet at store/screenshots-overview.png.

During capture, PKJS demoMode is temporarily switched on with Latin-1-clean Hanoi
destinations so stock English emulator firmware renders zero missing-glyph boxes,
then src/pkjs/index.js is restored and the clean production .pbw is rebuilt.
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP_DIR = ROOT / "app"
PKJS_PATH = APP_DIR / "src" / "pkjs" / "index.js"
OUT_DIR = ROOT / "store" / "screenshots"

DEFAULT_PLATFORMS = ["emery", "gabbro", "flint", "basalt", "chalk", "diorite"]
ALL_PLATFORMS = ["emery", "gabbro", "flint", "basalt", "chalk", "diorite", "aplite"]


def run(cmd: list[str], cwd: Path = APP_DIR, check: bool = True) -> subprocess.CompletedProcess:
    proc = subprocess.run(cmd, cwd=str(cwd), capture_output=True, text=True)
    if check and proc.returncode != 0:
        raise RuntimeError(
            f"Command failed ({proc.returncode}): {' '.join(cmd)}\n"
            f"STDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}"
        )
    return proc


def emu_button(platform: str, btn: str, pause: float = 0.8) -> None:
    run(["pebble", "emu-button", "--emulator", platform, "click", btn])
    time.sleep(pause)


def grab(platform: str, dest: Path) -> None:
    run([
        "pebble", "screenshot",
        "--emulator", platform,
        "--no-open",
        "--no-correction",
        str(dest),
    ])
    print(f"  saved {dest.relative_to(ROOT)}")


def capture_platform(platform: str) -> list[Path]:
    print(f"\n=== Capturing {platform} ===")
    run(["pebble", "kill"], check=False)
    Path("/tmp/pb-emulator.json").unlink(missing_ok=True)
    time.sleep(0.6)

    # Fresh emulator wipe so watch boots with zero saved routes -> /find -> Bus stops
    run(["pebble", "wipe"], check=False)
    time.sleep(0.4)

    # Install & boot emulator (pypkjs launches automatically)
    run(["pebble", "install", "--emulator", platform])
    time.sleep(3.0)

    # Grant location permission if supported (SDK 4.44+)
    run(["pebble", "emu-permission", "--emulator", platform, "Location", "grant"], check=False)
    run(["pebble", "emu-set-location", "--emulator", platform, "21.00492", "105.84120"], check=False)
    time.sleep(2.5)

    captured: list[Path] = []

    # 1. Bus stops screen (initial landing after /find)
    p_stops = OUT_DIR / f"{platform}_02_bus_stops.png"
    grab(platform, p_stops)
    captured.append(p_stops)

    # 2. Select first stop -> Upcoming tracker
    emu_button(platform, "select", pause=2.2)
    p_upcoming = OUT_DIR / f"{platform}_01_upcoming.png"
    grab(platform, p_upcoming)
    captured.append(p_upcoming)

    # 3. Down -> Multi-route Next up view
    emu_button(platform, "down", pause=1.0)
    p_multi = OUT_DIR / f"{platform}_03_multi_route.png"
    grab(platform, p_multi)
    captured.append(p_multi)

    # 4. Up -> Select -> ActionMenu -> Down x2 ("Save this route") -> Select
    emu_button(platform, "up", pause=0.8)
    emu_button(platform, "select", pause=0.8)
    emu_button(platform, "down", pause=0.5)
    emu_button(platform, "down", pause=0.5)
    emu_button(platform, "select", pause=2.4)

    # 5. Exit app cleanly then re-install (keeps watch persist) -> boots directly onto Saved routes
    emu_button(platform, "back", pause=0.6)
    emu_button(platform, "back", pause=0.6)
    emu_button(platform, "back", pause=0.6)
    for attempt in range(2):
        try:
            run(["pebble", "install", "--emulator", platform])
            break
        except RuntimeError:
            if attempt == 1:
                raise
            time.sleep(2.0)
    time.sleep(2.5)
    p_saved = OUT_DIR / f"{platform}_04_saved_routes.png"
    grab(platform, p_saved)
    captured.append(p_saved)

    run(["pebble", "kill"], check=False)
    Path("/tmp/pb-emulator.json").unlink(missing_ok=True)
    time.sleep(0.5)
    return captured


def build_overview_sheet(platforms: list[str]) -> None:
    try:
        from PIL import Image, ImageDraw
    except ImportError:
        print("Pillow not installed; skipping overview contact sheet.")
        return

    screens = ["01_upcoming", "02_bus_stops", "03_multi_route", "04_saved_routes"]
    pad = 16
    label_w = 96
    row_gap = 20

    rows = []
    max_w = 0
    total_h = pad
    for plat in platforms:
        imgs = []
        row_h = 0
        row_w = label_w
        for scr in screens:
            p = OUT_DIR / f"{plat}_{scr}.png"
            if p.exists():
                im = Image.open(p).convert("RGBA")
                imgs.append((scr, im))
                row_h = max(row_h, im.height)
                row_w += im.width + pad
        if imgs:
            rows.append((plat, row_h, imgs))
            max_w = max(max_w, row_w)
            total_h += row_h + row_gap

    if not rows:
        return

    canvas = Image.new("RGBA", (max_w + pad, total_h + pad), (242, 244, 248, 255))
    draw = ImageDraw.Draw(canvas)
    y = pad
    for plat, row_h, imgs in rows:
        draw.text((16, y + row_h // 2 - 6), plat, fill=(20, 24, 32, 255))
        x = label_w
        for _, im in imgs:
            # Subtle 1px border around rectangular frames
            bg = Image.new("RGBA", (im.width + 2, im.height + 2), (210, 214, 222, 255))
            canvas.paste(bg, (x - 1, y + (row_h - im.height) // 2 - 1))
            canvas.paste(im, (x, y + (row_h - im.height) // 2), im)
            x += im.width + pad
        y += row_h + row_gap

    sheet_path = ROOT / "store" / "screenshots-overview.png"
    canvas.convert("RGB").save(sheet_path)
    print(f"\nSaved overview sheet: {sheet_path.relative_to(ROOT)}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Capture TimBuyt Appstore screenshots.")
    parser.add_argument(
        "--platforms",
        nargs="+",
        default=DEFAULT_PLATFORMS,
        choices=ALL_PLATFORMS,
        help="Platforms to capture (default: 6 RAM-verified platforms).",
    )
    args = parser.parse_args()

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    orig_pkjs = PKJS_PATH.read_text(encoding="utf-8")

    # Temporary demo build with Latin-1-clean Hanoi names (zero tofu boxes on stock emulator firmware)
    demo_pkjs = (
        orig_pkjs
        .replace("demoMode: false", "demoMode: true", 1)
        .replace("Nước Ngầm", "Kim Mã")
        .replace("Đông Mỹ", "Long Biên")
        .replace("Nhổn", "Gia Lâm")
    )

    try:
        PKJS_PATH.write_text(demo_pkjs, encoding="utf-8")
        print("Building demo-mode .pbw for screenshot capture...")
        run(["pebble", "build"])

        for plat in args.platforms:
            capture_platform(plat)

        build_overview_sheet(ALL_PLATFORMS)
    finally:
        # Always restore clean production PKJS and rebuild production .pbw
        PKJS_PATH.write_text(orig_pkjs, encoding="utf-8")
        run(["pebble", "kill"], check=False)
        Path("/tmp/pb-emulator.json").unlink(missing_ok=True)
        print("\nRestored production src/pkjs/index.js; rebuilding production .pbw...")
        run(["pebble", "build"])
        shutil.copy2(APP_DIR / "build" / "app.pbw", APP_DIR / "build" / "timbuyt.pbw")
        print("Done!")

    return 0


if __name__ == "__main__":
    sys.exit(main())
