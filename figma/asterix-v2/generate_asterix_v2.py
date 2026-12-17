#!/usr/bin/env python3
"""
Generate pixel-exact Figma-ready SVGs matched 1:1 to HanoiBus asterix/light track1.

Exact measurements extracted from uploaded 144x168 track1:
- Canvas: 144x168, sharp 90 deg corners (zero rx on rectangular frames/bars/pills)
- Top bar: y=0..20 (height 20), #000000
  - Up arrow ▲: x=4..14, y=5..15 (10x10)
  - Title: x=17, baseline y=15, Renaissance 18 Bold 15px
  - Bus icon: exact 10x12 pixel vector at x=130..139, y=4..15
- Subheader: Upcoming (x=5, y=36, Renaissance 18 Bold 14px) | 8:38AM (x=139, y=36, Regular 14px)
- Hero block:
  - Circle: cx=30, cy=69, r=26 (52x52 exact, x=4..56, y=43..95)
  - Route digits: Montserrat Black (900) 27px
  - ETA ("in 10m"): x=65, y=67, Renaissance 24 Regular 22px
  - Dest ("to Giáp Bát"): x=65, y=87, Renaissance 18 Regular 14px
- Divider: y=103, 1px solid #000000
- Next up block:
  - Label: x=5, Renaissance 14 Regular 12px
  - Small circle: r=11 (22x22 exact, cx=15), route Renaissance 14 Bold 12px
  - Dest: x=31, Renaissance 14 Regular 12px; ETA: x=139 right-aligned Bold 12px
"""

import os
from pathlib import Path

OUT_DIR = Path(__file__).resolve().parent

FONT_R14 = "'Renaissance 14', 'Barlow Condensed', sans-serif"
FONT_R18 = "'Renaissance 18', 'Barlow Condensed', sans-serif"
FONT_R24 = "'Renaissance 24', 'Barlow Condensed', sans-serif"
FONT_MON = "'Montserrat', 'Arial Black', sans-serif"

LIGHT = dict(bg="#FFFFFF", fg="#000000", bar_bg="#000000", bar_fg="#FFFFFF", badge_bg="#000000", badge_fg="#FFFFFF", muted="#000000")
COLOR = dict(bg="#FFFFFF", fg="#000000", bar_bg="#0055AA", bar_fg="#FFFFFF", badge_bg="#0055AA", badge_fg="#FFFFFF", muted="#555555")


def esc(s: str) -> str:
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def mini_bus_exact(x: int, y: int, fg: str) -> str:
    """Exact 10x12 pixel-traced bus icon from track1 (default x=130, y=4)."""
    return f"""
    <g id="icon-bus-mini" transform="translate({x},{y})">
      <path fill-rule="evenodd" d="M0 0h10v11H0V0zm1 1v9h8V1H1z" fill="{fg}"/>
      <rect x="2" y="2" width="2" height="3" fill="{fg}"/>
      <rect x="5" y="2" width="3" height="3" fill="{fg}"/>
      <path d="M2 7h6v2H7V8H3v1H2V7z" fill="{fg}"/>
      <rect x="1" y="11" width="2" height="1" fill="{fg}"/>
      <rect x="7" y="11" width="2" height="1" fill="{fg}"/>
    </g>"""


def big_bus_sharp(x: int, y: int, fg: str, bg: str, alert: bool = False) -> str:
    """40x46 sharp 90-deg front-view bus icon matching the mini bus geometry."""
    badge = ""
    if alert:
        badge = f"""
      <g id="error-badge">
        <rect x="30" y="-4" width="16" height="16" fill="{fg}"/>
        <text x="38" y="9" font-family="{FONT_R18}" font-size="14" font-weight="700" fill="{bg}" text-anchor="middle">!</text>
      </g>"""
    return f"""
    <g id="icon-bus-hero" transform="translate({x},{y})">
      <path fill-rule="evenodd" d="M0 0h40v42H0V0zm4 4v34h32V4H4z" fill="{fg}"/>
      <rect x="8" y="8" width="10" height="12" fill="{fg}"/>
      <rect x="22" y="8" width="10" height="12" fill="{fg}"/>
      <rect x="8" y="25" width="24" height="4" fill="{fg}"/>
      <rect x="8" y="32" width="4" height="4" fill="{fg}"/>
      <rect x="28" y="32" width="4" height="4" fill="{fg}"/>
      <rect x="4" y="42" width="8" height="4" fill="{fg}"/>
      <rect x="28" y="42" width="8" height="4" fill="{fg}"/>{badge}
    </g>"""


def pin_glyph(x: int, y: int, fg: str, bg: str) -> str:
    """Crisp 8x12 sharp pushpin icon for the top bar."""
    return f"""
    <g id="icon-pin" transform="translate({x},{y})">
      <rect x="0" y="0" width="8" height="8" fill="{fg}"/>
      <rect x="2" y="2" width="4" height="4" fill="{bg}"/>
      <rect x="3" y="8" width="2" height="4" fill="{fg}"/>
    </g>"""


def top_bar(stop_name: str, p: dict, down: bool = False, pinned: bool = False) -> str:
    tri = "4,5 14,5 9,15" if down else "4,15 9,5 14,15"
    pin_svg = pin_glyph(118, 4, p["bar_fg"], p["bar_bg"]) if pinned else ""
    return f"""
    <g id="top-bar">
      <rect id="top-bar-bg" x="0" y="0" width="144" height="20" fill="{p['bar_bg']}"/>
      <polygon id="dir-arrow" points="{tri}" fill="{p['bar_fg']}"/>
      <text id="stop-name" x="17" y="15" font-family="{FONT_R18}" font-size="15" font-weight="700" fill="{p['bar_fg']}">{esc(stop_name)}</text>{pin_svg}{mini_bus_exact(130, 4, p['bar_fg'])}
    </g>"""


def hero_circle(route: str, p: dict) -> str:
    wide = len(route) > 3
    if wide:
        return f"""
    <g id="hero-route-badge">
      <rect x="4" y="51" width="56" height="36" fill="{p['badge_bg']}"/>
      <text x="32" y="75" font-family="{FONT_MON}" font-size="15" font-weight="900" fill="{p['badge_fg']}" text-anchor="middle">{esc(route)}</text>
    </g>"""
    fs = 27 if len(route) <= 2 else 20
    ty = 78 if len(route) <= 2 else 76
    return f"""
    <g id="hero-route-badge">
      <circle cx="30" cy="69" r="26" fill="{p['badge_bg']}"/>
      <text x="30" y="{ty}" font-family="{FONT_MON}" font-size="{fs}" font-weight="900" fill="{p['badge_fg']}" text-anchor="middle">{esc(route)}</text>
    </g>"""


def small_badge(x: int, cy: int, route: str, bg: str, fg: str) -> str:
    if len(route) > 3:
        w = max(40, len(route) * 7 + 8)
        return f"""
      <rect x="{x}" y="{cy - 9}" width="{w}" height="18" fill="{bg}"/>
      <text x="{x + w / 2:.1f}" y="{cy + 4.5}" font-family="{FONT_R14}" font-size="12" font-weight="700" fill="{fg}" text-anchor="middle">{esc(route)}</text>"""
    fs = 14 if len(route) <= 2 else 11
    dy = 5 if len(route) <= 2 else 4
    return f"""
      <circle cx="{x + 11}" cy="{cy}" r="11" fill="{bg}"/>
      <text x="{x + 11}" y="{cy + dy}" font-family="{FONT_R14}" font-size="{fs}" font-weight="700" fill="{fg}" text-anchor="middle">{esc(route)}</text>"""


def wrap_svg(frame_id: str, w: int, h: int, body: str, clip_round: bool = False) -> str:
    clip_id = f"clip-{frame_id.replace('/', '-')}"
    clip_shape = f'<circle cx="{w // 2}" cy="{h // 2}" r="{w // 2}"/>' if clip_round else f'<rect width="{w}" height="{h}"/>'
    return f"""<svg width="{w}" height="{h}" viewBox="0 0 {w} {h}" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <clipPath id="{clip_id}">{clip_shape}</clipPath>
  </defs>
  <g id="{frame_id}" clip-path="url(#{clip_id})">{body}
  </g>
</svg>
"""


# =============================================================================
# 1. asterix/busstops/action-menu (Native PebbleOS SELECT ActionMenu)
# =============================================================================
def screen_action_menu(p: dict = LIGHT) -> str:
    return f"""
    <rect id="bg" width="144" height="168" fill="{p['bg']}"/>
    <g id="action-rail">
      <rect x="0" y="0" width="20" height="168" fill="{p['bar_bg']}"/>
      <rect id="dot-1" x="8" y="38" width="4" height="4" fill="{p['bar_fg']}"/>
      <rect id="dot-2-active" x="6" y="75" width="8" height="8" fill="{p['bar_fg']}"/>
      <rect id="dot-3" x="8" y="116" width="4" height="4" fill="{p['bar_fg']}"/>
    </g>
    <g id="action-item-1">
      <text x="28" y="45" font-family="{FONT_R18}" font-size="16" font-weight="400" fill="{p['fg']}">Refresh now</text>
    </g>
    <g id="action-item-2-selected">
      <rect x="20" y="61" width="124" height="36" fill="{p['bar_bg']}"/>
      <text x="28" y="85" font-family="{FONT_R18}" font-size="18" font-weight="700" fill="{p['bar_fg']}">Pin bus 32</text>
    </g>
    <g id="action-item-3">
      <text x="28" y="123" font-family="{FONT_R18}" font-size="16" font-weight="400" fill="{p['fg']}">Save 64 GP</text>
    </g>
    <g id="action-footer">
      <rect x="20" y="149" width="124" height="1" fill="{p['fg']}"/>
      <text x="82" y="162" font-family="{FONT_R14}" font-size="12" font-weight="400" fill="{p['muted']}" text-anchor="middle">Bus 32 · 64 Giai Phong</text>
    </g>"""


# =============================================================================
# 2. asterix/busstops/multi-route (Next up Focus + 5-Char 08BCT Badge)
# =============================================================================
def screen_multi_route(p: dict = LIGHT) -> str:
    return f"""
    <rect id="bg" width="144" height="168" fill="{p['bg']}"/>{top_bar('64 Giai Phong', p)}
    <g id="upcoming-header">
      <text x="5" y="36" font-family="{FONT_R18}" font-size="14" font-weight="700" fill="{p['fg']}">Upcoming</text>
      <text x="139" y="36" font-family="{FONT_R18}" font-size="14" font-weight="400" fill="{p['muted']}" text-anchor="end">8:38AM</text>
    </g>{hero_circle('32', p)}
    <g id="hero-eta">
      <text x="65" y="67" font-family="{FONT_R24}" font-size="22" font-weight="400" fill="{p['fg']}">in 10m</text>
      <text x="65" y="87" font-family="{FONT_R18}" font-size="14" font-weight="400" fill="{p['muted']}">to Giáp Bát</text>
    </g>
    <rect id="divider" x="0" y="103" width="144" height="1" fill="{p['fg']}"/>
    <g id="next-up-header">
      <text x="5" y="116" font-family="{FONT_R14}" font-size="12" font-weight="400" fill="{p['muted']}">Next up</text>
      <text x="139" y="116" font-family="{FONT_R14}" font-size="11" font-weight="400" fill="{p['muted']}" text-anchor="end">SELECT: track</text>
    </g>
    <g id="next-row-1-selected">
      <rect x="0" y="120" width="144" height="24" fill="{p['bar_bg']}"/>{small_badge(4, 132, '03A', p['bar_fg'], p['bar_bg'])}
      <text x="31" y="136" font-family="{FONT_R14}" font-size="12" font-weight="700" fill="{p['bar_fg']}">to Giáp Bát</text>
      <text x="139" y="136" font-family="{FONT_R14}" font-size="12" font-weight="700" fill="{p['bar_fg']}" text-anchor="end">13m</text>
    </g>
    <g id="next-row-2-wide-code">{small_badge(4, 156, '08BCT', p['badge_bg'], p['badge_fg'])}
      <text x="50" y="160" font-family="{FONT_R14}" font-size="12" font-weight="400" fill="{p['fg']}">to Đông Mỹ</text>
      <text x="139" y="160" font-family="{FONT_R14}" font-size="12" font-weight="700" fill="{p['fg']}" text-anchor="end">31m</text>
    </g>"""


# =============================================================================
# 3. asterix/busstops/pinned (Pinned Bus Mode via SELECT -> Pin bus 32)
# =============================================================================
def screen_pinned(p: dict = LIGHT) -> str:
    return f"""
    <rect id="bg" width="144" height="168" fill="{p['bg']}"/>{top_bar('64 Giai Phong', p, pinned=True)}
    <g id="upcoming-header-pinned">
      <rect id="pinned-pill" x="5" y="25" width="44" height="13" fill="{p['bar_bg']}"/>
      <text x="27" y="35" font-family="{FONT_R14}" font-size="11" font-weight="700" fill="{p['bar_fg']}" text-anchor="middle">PINNED</text>
      <text x="139" y="36" font-family="{FONT_R18}" font-size="14" font-weight="400" fill="{p['muted']}" text-anchor="end">8:38AM</text>
    </g>{hero_circle('32', p)}
    <g id="hero-eta">
      <text x="65" y="67" font-family="{FONT_R24}" font-size="22" font-weight="400" fill="{p['fg']}">in 10m</text>
      <text x="65" y="87" font-family="{FONT_R18}" font-size="14" font-weight="400" fill="{p['muted']}">to Giáp Bát</text>
    </g>
    <rect id="divider" x="0" y="103" width="144" height="1" fill="{p['fg']}"/>
    <text id="next-up-label" x="5" y="117" font-family="{FONT_R14}" font-size="12" font-weight="400" fill="{p['muted']}">Next up (32)</text>
    <g id="next-row-1">{small_badge(4, 132, '32', p['badge_bg'], p['badge_fg'])}
      <text x="31" y="136" font-family="{FONT_R14}" font-size="12" font-weight="400" fill="{p['fg']}">to Giáp Bát</text>
      <text x="139" y="136" font-family="{FONT_R14}" font-size="12" font-weight="700" fill="{p['fg']}" text-anchor="end">24m</text>
    </g>
    <g id="next-row-2">{small_badge(4, 156, '03A', p['badge_bg'], p['badge_fg'])}
      <text x="31" y="160" font-family="{FONT_R14}" font-size="12" font-weight="400" fill="{p['fg']}">Other: Giáp Bát</text>
      <text x="139" y="160" font-family="{FONT_R14}" font-size="12" font-weight="700" fill="{p['fg']}" text-anchor="end">13m</text>
    </g>"""


# =============================================================================
# 4. asterix/busstops/pin-miss (Opposite Bay / No Live Bus for Pinned Route)
# =============================================================================
def screen_pin_miss(p: dict = LIGHT) -> str:
    return f"""
    <rect id="bg" width="144" height="168" fill="{p['bg']}"/>{top_bar('17 Giai Phong', p, down=True)}
    <g id="upcoming-header">
      <text x="5" y="36" font-family="{FONT_R18}" font-size="14" font-weight="700" fill="{p['fg']}">Pinned bus</text>
      <text x="139" y="36" font-family="{FONT_R18}" font-size="14" font-weight="400" fill="{p['muted']}" text-anchor="end">8:38AM</text>
    </g>{hero_circle('32', p)}
    <g id="hero-status">
      <text x="65" y="66" font-family="{FONT_R18}" font-size="18" font-weight="700" fill="{p['fg']}">Not here</text>
      <text x="65" y="86" font-family="{FONT_R18}" font-size="14" font-weight="400" fill="{p['muted']}">Other side?</text>
    </g>
    <rect id="divider" x="0" y="103" width="144" height="1" fill="{p['fg']}"/>
    <text id="next-up-label" x="5" y="117" font-family="{FONT_R14}" font-size="12" font-weight="400" fill="{p['muted']}">Routes at this bay</text>
    <g id="next-row-1">{small_badge(4, 132, '21A', p['badge_bg'], p['badge_fg'])}
      <text x="31" y="136" font-family="{FONT_R14}" font-size="12" font-weight="400" fill="{p['fg']}">to Yên Nghĩa</text>
      <text x="139" y="136" font-family="{FONT_R14}" font-size="12" font-weight="700" fill="{p['fg']}" text-anchor="end">9m</text>
    </g>
    <g id="next-row-2">{small_badge(4, 156, '26', p['badge_bg'], p['badge_fg'])}
      <text x="31" y="160" font-family="{FONT_R14}" font-size="12" font-weight="400" fill="{p['fg']}">to SVĐ Quốc gia</text>
      <text x="139" y="160" font-family="{FONT_R14}" font-size="12" font-weight="700" fill="{p['fg']}" text-anchor="end">16m</text>
    </g>"""


# =============================================================================
# 5. asterix/busstops/saved (Saved Commute Stops — Indoors / No GPS)
# =============================================================================
def screen_saved(p: dict = LIGHT) -> str:
    return f"""
    <rect id="bg" width="144" height="168" fill="{p['bg']}"/>
    <g id="saved-header">
      <text x="5" y="15" font-family="{FONT_R18}" font-size="15" font-weight="700" fill="{p['fg']}">Saved stops</text>
      <text x="139" y="15" font-family="{FONT_R14}" font-size="12" font-weight="400" fill="{p['muted']}" text-anchor="end">3 stops</text>
      <rect x="0" y="21" width="144" height="1" fill="{p['fg']}"/>
    </g>
    <g id="saved-row-1-selected">
      <rect x="0" y="22" width="144" height="52" fill="{p['bar_bg']}"/>
      <text x="7" y="40" font-family="{FONT_R18}" font-size="15" font-weight="700" fill="{p['bar_fg']}">★ Home · 64 GP</text>
      <circle cx="19" cy="58" r="10" fill="{p['bar_fg']}"/>
      <text x="19" y="62" font-family="{FONT_R14}" font-size="12" font-weight="700" fill="{p['bar_bg']}" text-anchor="middle">32</text>
      <text x="34" y="62" font-family="{FONT_R18}" font-size="14" font-weight="400" fill="{p['bar_fg']}">in 10m · no GPS</text>
    </g>
    <g id="saved-row-2">
      <text x="7" y="96" font-family="{FONT_R18}" font-size="15" font-weight="400" fill="{p['fg']}">★ Work · Láng Hạ</text>
    </g>
    <g id="saved-row-3">
      <text x="7" y="124" font-family="{FONT_R18}" font-size="15" font-weight="400" fill="{p['fg']}">★ Parents · Kim Mã</text>
    </g>
    <g id="saved-footer">
      <rect x="0" y="145" width="144" height="1" fill="{p['fg']}"/>
      <text x="72" y="160" font-family="{FONT_R14}" font-size="12" font-weight="400" fill="{p['muted']}" text-anchor="middle">Hold UP: Nearby GPS</text>
    </g>"""


# =============================================================================
# 6-8. asterix/error/* (No GPS, Phone Offline, No Stops Nearby)
# =============================================================================
def screen_error(title: str, line1: str, line2: str, foot: str, p: dict = LIGHT) -> str:
    return f"""
    <rect id="bg" width="144" height="168" fill="{p['bg']}"/>{big_bus_sharp(52, 20, p['fg'], p['bg'], alert=True)}
    <g id="error-copy">
      <text x="72" y="88" font-family="{FONT_R18}" font-size="17" font-weight="700" fill="{p['fg']}" text-anchor="middle">{esc(title)}</text>
      <text x="72" y="109" font-family="{FONT_R14}" font-size="13" font-weight="400" fill="{p['muted']}" text-anchor="middle">{esc(line1)}</text>
      <text x="72" y="125" font-family="{FONT_R14}" font-size="13" font-weight="400" fill="{p['muted']}" text-anchor="middle">{esc(line2)}</text>
    </g>
    <g id="error-action-bar">
      <rect x="0" y="144" width="144" height="24" fill="{p['bar_bg']}"/>
      <text x="72" y="160" font-family="{FONT_R14}" font-size="13" font-weight="700" fill="{p['bar_fg']}" text-anchor="middle">{esc(foot)}</text>
    </g>"""


# =============================================================================
# 9. obelix/light/track1 (200x228 Emery 64-colour #0055AA — Light Only)
# =============================================================================
def screen_obelix_track1() -> str:
    p = COLOR
    return f"""
    <rect id="bg" width="200" height="228" fill="{p['bg']}"/>
    <g id="top-bar">
      <rect x="0" y="0" width="200" height="28" fill="{p['bar_bg']}"/>
      <polygon points="7,20 13,8 19,20" fill="{p['bar_fg']}"/>
      <text x="24" y="20" font-family="{FONT_R18}" font-size="18" font-weight="700" fill="{p['bar_fg']}">64 Giai Phong</text>{mini_bus_exact(182, 8, p['bar_fg'])}
    </g>
    <g id="upcoming-header">
      <text x="8" y="48" font-family="{FONT_R18}" font-size="16" font-weight="700" fill="{p['fg']}">Upcoming</text>
      <text x="192" y="48" font-family="{FONT_R18}" font-size="16" font-weight="400" fill="{p['muted']}" text-anchor="end">8:38AM</text>
    </g>
    <g id="hero-route-badge">
      <circle cx="42" cy="94" r="34" fill="{p['badge_bg']}"/>
      <text x="42" y="106" font-family="{FONT_MON}" font-size="34" font-weight="900" fill="{p['badge_fg']}" text-anchor="middle">32</text>
    </g>
    <g id="hero-eta">
      <text x="88" y="92" font-family="{FONT_R24}" font-size="28" font-weight="400" fill="{p['fg']}">in 10m</text>
      <text x="88" y="116" font-family="{FONT_R18}" font-size="17" font-weight="400" fill="{p['muted']}">to Giáp Bát</text>
    </g>
    <rect id="divider" x="0" y="140" width="200" height="1" fill="{p['fg']}"/>
    <text id="next-up-label" x="8" y="159" font-family="{FONT_R14}" font-size="14" font-weight="400" fill="{p['muted']}">Next up</text>
    <g id="next-row-1">
      <circle cx="22" cy="180" r="13" fill="#000000"/>
      <text x="22" y="185" font-family="{FONT_R14}" font-size="13" font-weight="700" fill="#FFFFFF" text-anchor="middle">03A</text>
      <text x="42" y="185" font-family="{FONT_R18}" font-size="15" font-weight="400" fill="#000000">to Giáp Bát</text>
      <text x="192" y="185" font-family="{FONT_R18}" font-size="15" font-weight="700" fill="#000000" text-anchor="end">13m</text>
    </g>
    <g id="next-row-2">
      <rect x="9" y="200" width="46" height="20" fill="#000000"/>
      <text x="32" y="214" font-family="{FONT_R14}" font-size="13" font-weight="700" fill="#FFFFFF" text-anchor="middle">08BCT</text>
      <text x="62" y="215" font-family="{FONT_R18}" font-size="15" font-weight="400" fill="#000000">to Đông Mỹ</text>
      <text x="192" y="215" font-family="{FONT_R18}" font-size="15" font-weight="700" fill="#000000" text-anchor="end">31m</text>
    </g>"""


# =============================================================================
# 10. getafix/light/track1 (260x260 Round 2 — Light Only)
# =============================================================================
def screen_getafix_track1() -> str:
    p = COLOR
    return f"""
    <rect id="bg" width="260" height="260" fill="{p['bg']}"/>
    <g id="round-top-cap">
      <rect x="0" y="0" width="260" height="54" fill="{p['bar_bg']}"/>
      <text x="130" y="27" font-family="{FONT_R18}" font-size="17" font-weight="700" fill="{p['bar_fg']}" text-anchor="middle">▲ 64 Giai Phong</text>
      <text x="130" y="45" font-family="{FONT_R14}" font-size="14" font-weight="400" fill="{p['bar_fg']}" text-anchor="middle">Upcoming · 8:38AM</text>
    </g>
    <g id="hero-route-badge">
      <circle cx="72" cy="102" r="31" fill="{p['badge_bg']}"/>
      <text x="72" y="113" font-family="{FONT_MON}" font-size="30" font-weight="900" fill="{p['badge_fg']}" text-anchor="middle">32</text>
    </g>
    <g id="hero-eta">
      <text x="114" y="100" font-family="{FONT_R24}" font-size="28" font-weight="400" fill="{p['fg']}">in 10m</text>
      <text x="114" y="122" font-family="{FONT_R18}" font-size="16" font-weight="400" fill="{p['muted']}">to Giáp Bát</text>
    </g>
    <rect id="divider" x="14" y="144" width="232" height="1" fill="{p['fg']}"/>
    <text id="next-up-label" x="130" y="162" font-family="{FONT_R14}" font-size="13" font-weight="400" fill="{p['muted']}" text-anchor="middle">Next up</text>
    <g id="next-row-1">
      <circle cx="48" cy="182" r="12" fill="#000000"/>
      <text x="48" y="186" font-family="{FONT_R14}" font-size="12" font-weight="700" fill="#FFFFFF" text-anchor="middle">03A</text>
      <text x="68" y="187" font-family="{FONT_R18}" font-size="15" font-weight="400" fill="#000000">to Giáp Bát</text>
      <text x="216" y="187" font-family="{FONT_R18}" font-size="15" font-weight="700" fill="#000000" text-anchor="end">13m</text>
    </g>
    <g id="next-row-2">
      <circle cx="58" cy="214" r="12" fill="#000000"/>
      <text x="58" y="218" font-family="{FONT_R14}" font-size="12" font-weight="700" fill="#FFFFFF" text-anchor="middle">28</text>
      <text x="77" y="219" font-family="{FONT_R18}" font-size="15" font-weight="400" fill="#000000">to Nước Ngầm</text>
      <text x="206" y="219" font-family="{FONT_R18}" font-size="15" font-weight="700" fill="#000000" text-anchor="end">14m</text>
    </g>"""


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    # Remove deprecated SVGs if present
    for old_name in ("asterix-busstops-stale-pill.svg", "asterix-dark-track1.svg"):
        old_path = OUT_DIR / old_name
        if old_path.exists():
            old_path.unlink()

    screens = [
        ("asterix-busstops-action-menu.svg", "asterix/busstops/action-menu", 144, 168, screen_action_menu(LIGHT), False),
        ("asterix-busstops-multi-route.svg", "asterix/busstops/multi-route", 144, 168, screen_multi_route(LIGHT), False),
        ("asterix-busstops-pinned.svg",      "asterix/busstops/pinned",      144, 168, screen_pinned(LIGHT),      False),
        ("asterix-busstops-pin-miss.svg",    "asterix/busstops/pin-miss",    144, 168, screen_pin_miss(LIGHT),    False),
        ("asterix-busstops-saved.svg",       "asterix/busstops/saved",       144, 168, screen_saved(LIGHT),       False),
        ("asterix-error-nogps.svg",          "asterix/error/nogps",          144, 168, screen_error("Location off", "Enable GPS in", "Pebble app", "Hold UP: Saved stops", LIGHT), False),
        ("asterix-error-offline.svg",        "asterix/error/offline",        144, 168, screen_error("Phone offline", "Check Bluetooth", "& Pebble app", "SELECT: Retry", LIGHT), False),
        ("asterix-error-nostops.svg",        "asterix/error/nostops",        144, 168, screen_error("No stops nearby", "TimBus covers", "Hanoi stops", "SELECT: Retry", LIGHT), False),
        ("obelix-light-track1.svg",          "obelix/light/track1",          200, 228, screen_obelix_track1(),      False),
        ("getafix-light-track1.svg",         "getafix/light/track1",         260, 260, screen_getafix_track1(),     True),
    ]

    for fname, fid, w, h, body, is_round in screens:
        svg = wrap_svg(fid, w, h, body, clip_round=is_round)
        (OUT_DIR / fname).write_text(svg, encoding="utf-8")

    # Build combined drag-and-drop Figma board (3 clean rows, light-only)
    board_w, board_h = 1060, 800
    board_parts = [f'<rect width="{board_w}" height="{board_h}" fill="#E5E5E5"/>']
    board_parts.append(f'<text x="32" y="34" font-family="{FONT_R18}" font-size="18" font-weight="700" fill="#111111">HanoiBus · asterix/light Missing Screens (Light Mode Only · Exact track1 Match)</text>')

    row1 = screens[0:5]   # 5 core new asterix/light screens
    row2 = screens[5:8]   # 3 error variants
    row3 = screens[8:10]  # obelix/light + getafix/light

    clip_defs = []

    def place_row(items, start_y, gap_x=56):
        cx = 32
        for fname, fid, w, h, body, is_round in items:
            cid = f"bclip-{fid.replace('/', '-')}"
            cshape = f'<circle cx="{w // 2}" cy="{h // 2}" r="{w // 2}"/>' if is_round else f'<rect width="{w}" height="{h}"/>'
            clip_defs.append(f'<clipPath id="{cid}">{cshape}</clipPath>')
            board_parts.append(f'<text x="{cx}" y="{start_y - 8}" font-family="monospace" font-size="10" font-weight="700" fill="#333333">{fid}</text>')
            outline = f'<circle cx="{cx + w // 2}" cy="{start_y + h // 2}" r="{w // 2 + 0.5}" stroke="#999999" stroke-width="1" fill="none"/>' if is_round else f'<rect x="{cx - 0.5}" y="{start_y - 0.5}" width="{w + 1}" height="{h + 1}" stroke="#999999" stroke-width="1" fill="none"/>'
            board_parts.append(f'<g id="{fid}" transform="translate({cx},{start_y})" clip-path="url(#{cid})">{body}\n</g>')
            board_parts.append(outline)
            cx += w + gap_x

    place_row(row1, 72, gap_x=56)
    board_parts.append(f'<text x="32" y="274" font-family="{FONT_R18}" font-size="15" font-weight="700" fill="#111111">Error / Empty Template Variants (144×168 · also used after &gt;2m offline)</text>')
    place_row(row2, 304, gap_x=56)
    board_parts.append(f'<text x="32" y="502" font-family="{FONT_R18}" font-size="15" font-weight="700" fill="#111111">Colour &amp; Round Hardware Adaptations (obelix/light 200×228 · getafix/light 260×260)</text>')
    place_row(row3, 530, gap_x=64)

    board_svg = (
        f'<svg width="{board_w}" height="{board_h}" viewBox="0 0 {board_w} {board_h}" fill="none" xmlns="http://www.w3.org/2000/svg">\n'
        f'  <defs>\n    ' + "\n    ".join(clip_defs) + '\n  </defs>\n  '
        + "\n  ".join(board_parts)
        + "\n</svg>\n"
    )
    (OUT_DIR / "asterix-v2-figma-board.svg").write_text(board_svg, encoding="utf-8")
    print(f"Generated {len(screens)} individual SVGs + asterix-v2-figma-board.svg in {OUT_DIR}")


if __name__ == "__main__":
    main()
