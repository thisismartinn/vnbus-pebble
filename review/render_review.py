#!/usr/bin/env python3
"""Render the UI review evidence sheet and the proposed-fix sheet.

Evidence uses the real emulator captures (screenshots-native/).
Proposal screens are drawn at 2x with the same type/colour roles, so they
can be compared with the native captures without opening Figma.

Run: python3 review/render_review.py
"""
import math
import pathlib
from PIL import Image, ImageDraw, ImageFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOT = ROOT / 'screenshots-native'
OUT = ROOT

# --- fonts ----------------------------------------------------------------
# Arial Narrow (the old stand-in) has no Vietnamese precomposed glyphs on
# macOS; Helvetica Neue Condensed does, and its metrics are close to Gothic.
F_BOLD = '/System/Library/Fonts/Supplemental/Arial Bold.ttf'   # sheet labels
F_REG = '/System/Library/Fonts/Supplemental/Arial.ttf'         # sheet body
F_NB = ('/System/Library/Fonts/HelveticaNeue.ttc', 4)          # Condensed Bold
F_N = ('/System/Library/Fonts/HelveticaNeue.ttc', 0)           # Regular
F_BLACK = ('/System/Library/Fonts/HelveticaNeue.ttc', 9)       # Condensed Black

_fonts = {}
def font(spec, size):
    if isinstance(spec, tuple):
        path, index = spec
    else:
        path, index = spec, 0
    key = (path, index, size)
    if key not in _fonts:
        _fonts[key] = ImageFont.truetype(path, size, index=index)
    return _fonts[key]

# --- palette ----------------------------------------------------------------
BLUE = (0, 85, 170)
WHITE = (255, 255, 255)
BLACK = (0, 0, 0)
GRAY = (170, 170, 170)          # GColorLightGray
DARKGRAY = (85, 85, 85)         # GColorDarkGray
BG = (20, 22, 26)
PANEL = (28, 31, 37)
LABEL = (174, 182, 194)
RED = (229, 83, 75)
GREEN = (63, 185, 80)


def text(d, xy, s, f, fill, anchor='la'):
    d.text(xy, s, font=f, fill=fill, anchor=anchor)


def fit_text(d, s, f, maxw):
    if d.textlength(s, font=f) <= maxw:
        return s
    while s and d.textlength(s + '…', font=f) > maxw:
        s = s[:-1]
    return s.rstrip() + '…'


def chip(d, x, y, h, label, f, bg, fg, pad=12):
    w = d.textlength(label, font=f) + pad * 2
    d.rectangle([x, y, x + w, y + h], fill=bg)
    text(d, (x + w / 2, y + h / 2), label, f, fg, 'mm')
    return w


def tri(d, cx, cy, size, up, fill):
    if up:
        pts = [(cx, cy - size / 2), (cx - size / 2, cy + size / 2), (cx + size / 2, cy + size / 2)]
    else:
        pts = [(cx, cy + size / 2), (cx - size / 2, cy - size / 2), (cx + size / 2, cy - size / 2)]
    d.polygon(pts, fill=fill)


def bus_icon(d, x, y, w, h, color):
    sw = max(4, w // 12)
    d.rounded_rectangle([x + sw, y + sw, x + w - sw, y + h - sw],
                        radius=min(w, h) // 6, outline=color, width=sw)
    winY = y + sw * 3
    winH = h // 4
    winW = (w - 3 * sw) // 2
    d.rectangle([x + 2 * sw, winY, x + 2 * sw + winW, winY + winH], fill=color)
    d.rectangle([x + 3 * sw + winW, winY, x + 3 * sw + 2 * winW, winY + winH], fill=color)
    d.rectangle([x + 2 * sw, y + h * 2 // 3, x + w - 2 * sw, y + h * 2 // 3 + sw], fill=color)
    cy = y + h - 3 * sw
    for cx in (x + 3 * sw, x + w - 3 * sw):
        d.ellipse([cx - sw, cy - sw, cx + sw, cy + sw], fill=color)
        d.ellipse([cx - sw, y + h - sw - 1, cx + sw, y + h + sw - 1], fill=color)


def pin_icon(d, cx, cy, s, color, hole):
    # map pin: a round head with a hole, tapering to a point
    r = s * 0.38
    top = cy - s * 0.28
    d.ellipse([cx - r, top - r, cx + r, top + r], fill=color)
    d.polygon([(cx - r * 0.95, top + r * 0.20), (cx + r * 0.95, top + r * 0.20),
               (cx, cy + s * 0.55)], fill=color)
    d.ellipse([cx - r * 0.30, top - r * 0.30, cx + r * 0.30, top + r * 0.30], fill=hole)


def round_inset(y0, y1, size):
    r = size / 2
    def ins(y):
        dy = abs(y - r)
        return r - math.sqrt(max(0.0, r * r - dy * dy))
    return max(ins(y0), ins(y1))


def badge(d, x, y, n, r=18, color=RED):
    d.ellipse([x - r, y - r, x + r, y + r], fill=color, outline=WHITE, width=3)
    text(d, (x, y), str(n), font(F_BOLD, 22), WHITE, 'mm')


# ===========================================================================
# Proposal screens (drawn at 2x native size)
# ===========================================================================

def draw_stops_emery():
    W, H = 400, 456
    img = Image.new('RGBA', (W, H), WHITE)
    d = ImageDraw.Draw(img)
    text(d, (12, 4), 'Điểm gần', font(F_NB, 36), BLACK)
    text(d, (W - 12, 10), '±8 m · 3s', font(F_N, 28), DARKGRAY, 'ra')
    rows = [
        ('64 Giải Phóng', '31 m'),
        ('17 Giải Phóng', '6 m'),
        ('Tạ Quang Bửu', '250 m'),
        ('ĐH Bách khoa Hà Nội', '320 m'),
        ('Trần Đại Nghĩa', '410 m'),
    ]
    y, selH, unselH = 76, 128, 56
    for i, (name, dist) in enumerate(rows):
        h = selH if i == 0 else unselH
        dist_f = font(F_N, 28)
        dist_w = d.textlength(dist, font=dist_f)
        max_name = W - 16 - 16 - dist_w - 14
        name = fit_text(d, name, font(F_N, 36), max_name)
        if i == 0:
            d.rectangle([0, y, W, y + h], fill=BLUE)
            text(d, (16, y + 8), name, font(F_NB, 36), WHITE)
            text(d, (W - 16, y + 14), dist, dist_f, WHITE, 'ra')
            cy = y + 68
            cw = chip(d, 16, cy, 44, '32', font(F_NB, 36), WHITE, BLUE, pad=12)
            tri(d, 16 + cw + 10 + 18, cy + 22, 36, True, WHITE)
            text(d, (16 + cw + 10 + 36 + 10, cy + 2), '10p', font(F_NB, 36), WHITE)
        else:
            text(d, (16, y + 8), name, font(F_N, 36), BLACK)
            text(d, (W - 16, y + 12), dist, dist_f, DARKGRAY, 'ra')
        y += h
    return img


def draw_stops_gabbro():
    S = 520
    img = Image.new('RGBA', (S, S), WHITE)
    d = ImageDraw.Draw(img)
    text(d, (S / 2, 36), 'Điểm gần', font(F_NB, 36), BLACK, 'mm')
    text(d, (S / 2, 84), '±8 m · 3s', font(F_N, 28), DARKGRAY, 'mm')
    rows = [
        ('64 Giải Phóng', '31 m'),
        ('17 Giải Phóng', '6 m'),
        ('Tạ Quang Bửu', '250 m'),
        ('Phương Mai', '320 m'),
        ('Trần Đại Nghĩa', '410 m'),
    ]
    y, selH, unselH = 124, 116, 50
    for i, (name, dist) in enumerate(rows):
        h = selH if i == 0 else unselH
        inset = round_inset(y, y + h, S)
        dist_f = font(F_N, 28)
        dist_w = d.textlength(dist, font=dist_f)
        max_name = S - 2 * (inset + 16) - dist_w - 14
        name = fit_text(d, name, font(F_N, 36), max_name)
        if i == 0:
            d.rectangle([0, y, S, y + h], fill=BLUE)
            text(d, (inset + 16, y + 6), name, font(F_NB, 36), WHITE)
            text(d, (S - inset - 16, y + 12), dist, dist_f, WHITE, 'ra')
            cy = y + 58
            cw = chip(d, inset + 16, cy, 44, '32', font(F_NB, 36), WHITE, BLUE, pad=12)
            tri(d, inset + 16 + cw + 10 + 18, cy + 22, 36, True, WHITE)
            text(d, (inset + 16 + cw + 10 + 36 + 10, cy + 2), '10p', font(F_NB, 36), WHITE)
        else:
            text(d, (inset + 16, y + 6), name, font(F_N, 36), BLACK)
            text(d, (S - inset - 16, y + 10), dist, dist_f, DARKGRAY, 'ra')
        y += h
    mask = Image.new('L', (S, S), 0)
    ImageDraw.Draw(mask).ellipse([0, 0, S - 1, S - 1], fill=255)
    out = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    out.paste(img, (0, 0), mask)
    return out


def draw_bus_emery(stale=False):
    W, H = 400, 456
    img = Image.new('RGBA', (W, H), WHITE)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W, 256], fill=BLUE)
    text(d, (12, 4), '64 Giải Phóng', font(F_NB, 36), WHITE)
    text(d, (W - 12, 10), 'Cũ 2p' if stale else 'Đến 17:50', font(F_N, 28),
         GRAY if stale else WHITE, 'ra')
    # hero
    hero_f = font(F_BLACK, 84)
    hero = '10p'
    tw = d.textlength(hero, font=hero_f)
    iconW, iconH, gap = 96, 112, 40
    groupW = tw + gap + iconW
    gx = (W - groupW) / 2
    text(d, (gx, 158), hero, hero_f, WHITE, 'ls')
    bus_icon(d, gx + tw + gap, 128 - iconH / 2, iconW, iconH, WHITE)
    # band
    d.rectangle([0, 256, W, H], fill=WHITE)
    y1 = 292
    dest_f = font(F_NB, 44)
    dest = 'Giáp Bát'
    dest_w = d.textlength(dest, font=dest_f)
    cw = d.textlength('32', font=font(F_NB, 44)) + 28
    pin_w, tri_w = 26, 40
    group_w = cw + 8 + pin_w + 8 + tri_w + 8 + dest_w
    gx = (W - group_w) / 2
    chip(d, gx, y1, 56, '32', font(F_NB, 44), BLACK, WHITE, pad=14)
    pin_icon(d, gx + cw + 8 + pin_w / 2, y1 + 30, pin_w, BLACK, WHITE)
    tri(d, gx + cw + 8 + pin_w + 8 + tri_w / 2, y1 + 28, tri_w, True, BLACK)
    text(d, (gx + cw + 8 + pin_w + 8 + tri_w + 8, y1 + 2), dest, dest_f, BLACK)
    d.rectangle([80, 364, W - 80, 368], fill=BLACK)
    if stale:
        text(d, (W / 2, 388), 'Dữ liệu 2 phút trước', font(F_N, 28), DARKGRAY, 'ma')
    else:
        lab_f = font(F_N, 28)
        r_f = font(F_NB, 36)
        m_f = font(F_NB, 36)
        lab, route, mins = 'Sau đó', '32', '24p'
        lw = d.textlength(lab, font=lab_f)
        rw = d.textlength(route, font=r_f)
        mw = d.textlength(mins, font=m_f)
        triS = 24
        tw2 = lw + 8 + rw + 6 + triS + 6 + mw
        sx = (W - tw2) / 2
        text(d, (sx, 388), lab, lab_f, BLACK, 'la')
        text(d, (sx + lw + 8, 384), route, r_f, BLACK, 'la')
        tri(d, sx + lw + 8 + rw + 6 + triS / 2, 404, triS, True, BLACK)
        text(d, (sx + lw + 8 + rw + 6 + triS + 6, 384), mins, m_f, BLACK, 'la')
    return img


# ===========================================================================
# Sheets
# ===========================================================================

def paste_panel(sheet, img, x, y, h):
    w = round(img.width * h / img.height)
    resized = img.resize((w, h), Image.LANCZOS)
    sheet.paste(resized, (x, y), resized)
    return w


def evidence_sheet():
    W, H = 1900, 930
    img = Image.new('RGB', (W, H), BG)
    d = ImageDraw.Draw(img)
    text(d, (60, 26), 'TimBus VN — UI review: what the native render exposed', font(F_BOLD, 42), WHITE)
    text(d, (60, 82), 'Real PebbleOS captures. Red = still needs a fix; green = keep.', font(F_REG, 22), LABEL)

    panels = [
        ('GABBRO · STOPS 260×260', SHOT / 'gabbro-stops.png', 460),
        ('EMERY · STOPS 200×228', SHOT / 'emery-stops.png', 460),
        ('EMERY · BUS — LIVE', SHOT / 'emery-bus-live.png', 460),
        ('EMERY · BUS — NO LIVE', SHOT / 'emery-bus-nolive.png', 460),
    ]
    xs = [60, 556, 995, 1434]
    for (label, path, h), x in zip(panels, xs):
        text(d, (x, 116), label, font(F_BOLD, 19), LABEL)
        im = Image.open(path).convert('RGBA')
        paste_panel(img, im, x, 140, h)

    # callout badges (positions relative to each panel)
    badge(d, 290, 162, 1)
    badge(d, 112, 552, 2)
    badge(d, 574, 258, 3)
    badge(d, 930, 240, 4)
    badge(d, 1360, 410, 5)
    badge(d, 1188, 444, 6)
    badge(d, 1768, 205, 7)

    # legend
    col1 = [
        ('1', 'Top bar is outside the circle.'),
        ('', '“Điểm gần” and “GPS ±8 m” are invisible on gabbro.'),
        ('2', 'Bottom row is clipped by the bezel.'),
        ('', '“410 m” reads “!10 m” at the left edge.'),
    ]
    col2 = [
        ('3', 'Distance (24 px) outranks the stop name (18 px).'),
        ('', 'The secondary datum dominates the row.'),
        ('4', 'No overflow rule for real names.'),
        ('', 'Tested: a 35-char name overlaps the ETA row / bezel.'),
    ]
    col3 = [
        ('5', '“4,4 km” is bus distance, not walk distance,'),
        ('', 'and it is the boldest secondary text in the band.'),
        ('6', '▲/▼ have no legend.'),
        ('', 'A first-time user cannot decode direction.'),
    ]
    col4 = [
        ('7', 'On no-live, the top-right slot is a bare clock.'),
        ('', '“17:39” reads like an ETA but is “now”.'),
        ('8', 'No data age anywhere.'),
        ('', 'A stale countdown still looks live.'),
    ]
    y0 = 640
    for x, items in zip(xs, [col1, col2, col3, col4]):
        yy = y0
        for n, s in items:
            if n:
                badge(d, x + 12, yy + 10, n, r=13)
                text(d, (x + 34, yy), s, font(F_REG, 18), WHITE)
            else:
                text(d, (x + 34, yy), s, font(F_REG, 18), LABEL)
            yy += 26
    text(d, (60, 852), 'KEEP ·  one hero number · blue only for the selected row · chip → destination → quiet “Sau đó” row · real renderer in the loop.',
         font(F_BOLD, 20), GREEN)
    text(d, (60, 888), 'Full findings, priorities and test matrix: UI-REVIEW.md', font(F_REG, 17), LABEL)

    img.save(OUT / 'ui-review.png')
    return img


def proposal_sheet():
    W, H = 1900, 930
    img = Image.new('RGB', (W, H), BG)
    d = ImageDraw.Draw(img)
    text(d, (60, 26), 'TimBus VN — proposed fixes', font(F_BOLD, 42), WHITE)
    text(d, (60, 82), 'Same three-zone system; stronger hierarchy, safe areas, freshness and pin state.', font(F_REG, 22), LABEL)

    stops_e = draw_stops_emery()
    stops_g = draw_stops_gabbro()
    bus_live = draw_bus_emery(False)
    bus_stale = draw_bus_emery(True)
    panels = [
        ('STOPS · EMERY', stops_e, 460, 'Name first; distance secondary; ETA under the name. Long names get an ellipsis.'),
        ('STOPS · GABBRO', stops_g, 460, 'Two-line top bar in the safe cap; per-row insets keep every row inside the bezel.'),
        ('BUS · LIVE', bus_live, 460, 'Stop name + ETA in the top bar; pin glyph; band is bus-only (km removed).'),
        ('BUS · STALE', bus_stale, 460, 'Age replaces the clock; countdown freezes. No extra screen.'),
    ]
    xs = [60, 499, 995, 1434]
    for (label, im, h, cap), x in zip(panels, xs):
        text(d, (x, 116), label, font(F_BOLD, 19), LABEL)
        w = paste_panel(img, im, x, 140, h)
        # caption
        words = cap.split()
        lines, line = [], ''
        for word in words:
            test = (line + ' ' + word).strip()
            if d.textlength(test, font=font(F_REG, 18)) <= w:
                line = test
            else:
                lines.append(line)
                line = word
        if line:
            lines.append(line)
        for j, ln in enumerate(lines):
            text(d, (x, 620 + j * 24), ln, font(F_REG, 18), LABEL)

    text(d, (60, 760), 'P0 — before real data', font(F_BOLD, 24), WHITE)
    text(d, (60, 796), 'round safe area · text overflow · pin correctness · freshness/age · arrived state · no-fix/offline states',
         font(F_REG, 20), LABEL)
    text(d, (60, 838), 'P1 — next design pass', font(F_BOLD, 24), WHITE)
    text(d, (60, 874), 'stops hierarchy · top-bar semantics · start/first-run flow · pin affordance · direction legend',
         font(F_REG, 20), LABEL)

    img.save(OUT / 'ui-proposal.png')
    return img


if __name__ == '__main__':
    evidence_sheet()
    proposal_sheet()
    print('wrote ui-review.png and ui-proposal.png')
