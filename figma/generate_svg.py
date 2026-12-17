#!/usr/bin/env python3
"""Generate Figma-ready layered SVGs for TimBus VN across all Pebble display classes.

Design rules mirrored 1:1 with timbus-watch/src/c/timbus-watch.c:
- True Pebble logical pixel sizes:
    emery (200x228 color), basalt (144x168 color), flint/aplite/diorite (144x168 B&W),
    chalk (180x180 round color), gabbro (260x260 round color).
- ZERO rounded corners on screen: every rectangular screen frame, route chip,
  stale badge, divider, pagination pip, and bus icon uses sharp 90-degree geometry (rx=0).
  (Round watch frames are physical circles because the display hardware is round.)
- Exact Pebble 64-colour palette:
    #0055AA (GColorCobaltBlue), #55AAFF (GColorPictonBlue dark accent),
    #555555 (GColorDarkGray), #AAAAAA (GColorLightGray), #FFFFFF, #000000.
- Fonts: Renaissance (14/18/24) for all text; Montserrat Black (42/30) for hero minutes.
- Round safe-area insets (per-row chord math) for BOTH Gabbro 260x260 and Chalk 180x180.

Run: python3 figma/generate_svg.py
"""
import html
import math
import pathlib
from PIL import ImageFont

OUT = pathlib.Path(__file__).parent
FONTS = OUT.parent / 'fonts'
REN = {
    (sz, b): FONTS / f'renaissance_{sz:02d}{"_bold" if b else ""}.ttf'
    for sz in (14, 18, 24, 28)
    for b in (False, True)
}
MONT = FONTS / 'Montserrat-Black.ttf'

_cache = {}
def measure(text, size, bold=True, hero=False):
    path = str(MONT if hero else REN[(size, bold)])
    key = (path, size)
    if key not in _cache:
        _cache[key] = ImageFont.truetype(path, size)
    return _cache[key].getlength(text)


# Exact Pebble 64-colour palette
BLUE       = '#0055AA'  # GColorCobaltBlue (7.3:1 with white)
DARKACCENT = '#55AAFF'  # GColorPictonBlue (~8.5:1 on black)
LIGHTGRAY  = '#AAAAAA'  # GColorLightGray (9.0:1 on black)
DARKGRAY   = '#555555'  # GColorDarkGray (7.46:1 on white)
WHITE      = '#FFFFFF'
BLACK      = '#000000'


def esc(s):
    return html.escape(s, quote=True)


def round_inset(y0, y1, size, is_round):
    if not is_round:
        return 0.0
    r = size / 2.0
    d = max(abs(y0 - r), abs(y1 - r))
    if d >= r:
        return r
    return r - math.sqrt(r * r - d * d)


def fit_text(s, max_w, size, bold=False):
    if measure(s, size, bold) <= max_w:
        return s
    ell = '…'
    ell_w = measure(ell, size, bold)
    out = s
    while out and measure(out, size, bold) + ell_w > max_w:
        out = out[:-1]
    return out.rstrip() + ell


def txt(x, y, s, size, bold=True, fill=WHITE, anchor='start', hero=False):
    fam = "'Montserrat', sans-serif" if hero else f"'Renaissance {size}', sans-serif"
    w = '900' if hero else ('700' if bold else '400')
    return (
        f'<text x="{x:.1f}" y="{y:.1f}" font-family="{fam}" font-size="{size}" '
        f'font-weight="{w}" fill="{fill}" text-anchor="{anchor}">{esc(s)}</text>'
    )


def rect(x, y, w, h, fill):
    # Strictly sharp 90-degree corners (no rx/ry)
    return f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" fill="{fill}"/>'


def stroke_rect(x, y, w, h, stroke, sw=1):
    return (
        f'<rect x="{x + sw/2:.1f}" y="{y + sw/2:.1f}" '
        f'width="{max(0.5, w - sw):.1f}" height="{max(0.5, h - sw):.1f}" '
        f'fill="none" stroke="{stroke}" stroke-width="{sw}"/>'
    )


def right_arrow(x, cy, size, fill):
    half = max(3.0, size / 2.0)
    pts = f'{x:.1f},{cy - half:.1f} {x:.1f},{cy + half:.1f} {x + size - 1:.1f},{cy:.1f}'
    return f'<polygon points="{pts}" fill="{fill}"/>'


def pin_glyph(x, cy, size, fg, bg):
    head = max(6.0, (size * 2) / 3.0)
    top = cy - size / 2.0
    hole = max(2.0, head / 3.0)
    hoff = (head - hole) / 2.0
    stem_w = 2.0 if head >= 8 else 1.0
    stem_h = max(3.0, size - head)
    return (
        '<g id="pin-glyph">'
        + rect(x, top, head, head, fg)
        + rect(x + hoff, top + hoff, hole, hole, bg)
        + rect(x + (head - stem_w) / 2.0, top + head, stem_w, stem_h, fg)
        + '</g>'
    )


def bus_icon(x, y, w, h, fg, bg):
    # Crisp square-cornered bus icon matching draw_bus_icon() in timbus-watch.c
    sw = max(2.0, int(w // 10))
    wheel_h = sw + 1
    wheel_w = sw * 2
    body_h = h - wheel_h
    inner_x = x + sw
    inner_w = w - 2 * sw
    pad = sw
    win_y = y + sw + pad
    win_h = int(body_h * 0.30)
    win_gap = sw
    win_w = (inner_w - 2 * pad - win_gap) / 2.0
    belt_y = y + int(body_h * 0.62)
    lamp_s = sw + 1
    lamp_y = max(belt_y + sw + 1, y + body_h - sw - pad - lamp_s)
    wheel_y = y + body_h
    return (
        '<g id="bus-icon">'
        + rect(x, y, w, body_h, fg)
        + rect(x + sw, y + sw, w - 2 * sw, body_h - 2 * sw, bg)
        + rect(inner_x + pad, win_y, win_w, win_h, fg)
        + rect(inner_x + pad + win_w + win_gap, win_y, win_w, win_h, fg)
        + rect(inner_x + pad, belt_y, inner_w - 2 * pad, sw, fg)
        + rect(inner_x + pad, lamp_y, lamp_s, lamp_s, fg)
        + rect(inner_x + inner_w - pad - lamp_s, lamp_y, lamp_s, lamp_s, fg)
        + rect(x + sw, wheel_y, wheel_w, wheel_h, fg)
        + rect(x + w - sw - wheel_w, wheel_y, wheel_w, wheel_h, fg)
        + '</g>'
    )


def chip(x, y, h, label, size, bg, fg, pad_x=6, bold=True):
    w = measure(label, size, bold) + pad_x * 2
    # Visual vertical center inside sharp rectangle
    ty = y + h / 2.0 + size * 0.34
    svg = (
        '<g id="chip">'
        + rect(x, y, w, h, bg)
        + txt(x + w / 2.0, ty, label, size, bold, fg, 'middle')
        + '</g>'
    )
    return svg, w


def palette(theme):
    """theme: 'blue' | 'dark' | 'bw' | 'bw-dark'"""
    if theme == 'blue':
        return dict(bg=BLUE, fg=WHITE, bandbg=WHITE, bandfg=BLACK,
                    surface=WHITE, surfacefg=BLACK, muted=DARKGRAY,
                    divider=BLACK, accent=BLUE, selbg=BLUE, selfg=WHITE)
    if theme == 'dark':
        return dict(bg=BLACK, fg=WHITE, bandbg=BLACK, bandfg=LIGHTGRAY,
                    surface=BLACK, surfacefg=WHITE, muted=LIGHTGRAY,
                    divider=DARKGRAY, accent=DARKACCENT, selbg=BLUE, selfg=WHITE)
    if theme == 'bw-dark':
        return dict(bg=BLACK, fg=WHITE, bandbg=BLACK, bandfg=WHITE,
                    surface=BLACK, surfacefg=WHITE, muted=WHITE,
                    divider=WHITE, accent=WHITE, selbg=WHITE, selfg=BLACK)
    # 'bw' light
    return dict(bg=WHITE, fg=BLACK, bandbg=WHITE, bandfg=BLACK,
                surface=WHITE, surfacefg=BLACK, muted=BLACK,
                divider=BLACK, accent=BLACK, selbg=BLACK, selfg=WHITE)


def platform_spec(plat):
    if plat == 'gabbro':
        return dict(w=260, h=260, round=True, big=True, smallRect=False,
                    topH=56, bandY=144, heroPx=42, bandPx=24, bandSmPx=18, topPx=18,
                    iconW=48, iconH=54)
    if plat == 'chalk':
        return dict(w=180, h=180, round=True, big=False, smallRect=False,
                    topH=44, bandY=102, heroPx=30, bandPx=18, bandSmPx=14, topPx=14,
                    iconW=32, iconH=38)
    if plat in ('flint', 'basalt'):
        return dict(w=144, h=168, round=False, big=False, smallRect=True,
                    topH=22, bandY=86, heroPx=30, bandPx=18, bandSmPx=14, topPx=14,
                    iconW=40, iconH=46)
    # emery
    return dict(w=200, h=228, round=False, big=True, smallRect=False,
                topH=26, bandY=128, heroPx=42, bandPx=24, bandSmPx=18, topPx=18,
                iconW=48, iconH=54)


# --- Bus Screen ---------------------------------------------------------------
def bus_screen(plat, theme, state='live', pinned=False, route='32', dest='Giáp Bát',
               stop_name='64 Giải Phóng', nbus=5, bus_idx=0):
    sp = platform_spec(plat)
    c = palette(theme)
    w, h = sp['w'], sp['h']
    is_round, big, smallRect = sp['round'], sp['big'], sp['smallRect']
    topH, bandY = sp['topH'], sp['bandY']
    heroPx, bandPx, bandSmPx, topPx = sp['heroPx'], sp['bandPx'], sp['bandSmPx'], sp['topPx']
    iconW, iconH = sp['iconW'], sp['iconH']

    pinMiss = (state == 'pinmiss')
    stale = (state == 'stale')
    arrived = (state == 'arrived')
    noLive = (state == 'nolive') or pinMiss
    isPinned = pinned or pinMiss

    out = [f'<g id="background">{rect(0, 0, w, h, c["bg"])}</g>']

    # --- Zone 1: Top bar ---
    if pinMiss:
        right = '—'
    elif stale:
        right = 'Cũ 2p'
    elif arrived:
        right = 'Bây giờ'
    elif noLive:
        right = 'Chưa có' if smallRect else 'Chưa có xe'
    else:
        right = '17:50' if smallRect else 'Đến 17:50'

    top_parts = []
    if is_round:
        y1 = 16 if big else 12
        y2 = 36 if big else 27
        ins1 = round_inset(y1 + 3, y1 + topPx, w, True) + 6
        label1 = fit_text(stop_name, w - 2 * ins1, topPx, True)
        top_parts.append(txt(w / 2.0, y1 + topPx * 0.82, label1, topPx, True, c['fg'], 'middle'))
        if stale:
            bh = 16
            bw = measure(right, 14, False) + 10
            s_chip, _ = chip((w - bw) / 2.0, y2 + 1, bh, right, 14, c['fg'], c['bg'], pad_x=5, bold=False)
            top_parts.append(s_chip)
        else:
            ins2 = round_inset(y2 + 2, y2 + 15, w, True) + 6
            label2 = fit_text(right, w - 2 * ins2, 14, False)
            top_parts.append(txt(w / 2.0, y2 + 14 * 0.82, label2, 14, False, c['fg'], 'middle'))
    else:
        pad = 4 if smallRect else 6
        if stale:
            bh = 18 if big else 16
            rw = measure(right, 14, False) + 10
            s_chip, _ = chip(w - pad - rw, 4 if big else 2, bh, right, 14, c['fg'], c['bg'], pad_x=5, bold=False)
            top_parts.append(s_chip)
        else:
            rw = measure(right, 14, False) + 4
            top_parts.append(txt(w - pad, (2 if smallRect else 5) + 14 * 0.82, right, 14, False, c['fg'], 'end'))
        lw = max(40, w - pad * 2 - rw - 6)
        label1 = fit_text(stop_name, lw, topPx, True)
        top_parts.append(txt(pad, 2 + topPx * 0.82, label1, topPx, True, c['fg'], 'start'))
    out.append(f'<g id="top-bar">{"".join(top_parts)}</g>')

    # --- Zone 2: Hero + Bus Icon + Pagination pips ---
    midCY = (topH + bandY) / 2.0
    hero_parts = []
    showPips = (not pinMiss and nbus > 1)
    pipReserve = (8 if big else 10) if showPips else 0
    if noLive:
        numW = heroPx * 1.25
        gap = (18 if big else 8) if is_round else (10 if smallRect else 18)
        gx = (w - pipReserve - (numW + gap + iconW)) / 2.0
        hero_parts.append(rect(gx, midCY - 3, numW, 6, c['fg']))
    else:
        num = '0p' if arrived else '10p'
        numW = measure(num, heroPx, True, hero=True)
        gap = (18 if big else 8) if is_round else (10 if smallRect else 18)
        gx = (w - pipReserve - (numW + gap + iconW)) / 2.0
        hero_parts.append(txt(gx, midCY + heroPx * 0.34, num, heroPx, True, c['fg'], 'start', hero=True))
    hero_parts.append(bus_icon(gx + numW + gap, midCY - iconH / 2.0, iconW, iconH, c['fg'], c['bg']))

    if not pinMiss and nbus > 1:
        dot = 4 if big else 3
        step = 8 if big else 6
        ph = (nbus - 1) * step + dot
        py0 = midCY - ph / 2.0
        pip_x = w - round_inset(py0, py0 + ph, w, is_round) - dot - (6 if is_round else 4)
        pips = []
        for i in range(nbus):
            py = py0 + i * step
            if i == bus_idx:
                pips.append(rect(pip_x, py, dot, dot, c['fg']))
            else:
                pips.append(stroke_rect(pip_x, py, dot, dot, c['fg'], 1))
        hero_parts.append(f'<g id="pagination-pips">{"".join(pips)}</g>')
    out.append(f'<g id="hero">{"".join(hero_parts)}</g>')

    # --- Zone 3: Band (bus-only, no km, chord-clamped) ---
    band_parts = [rect(0, bandY, w, h - bandY, c['bandbg'])]
    if c['bg'] == c['bandbg']:
        div_ins = round_inset(bandY, bandY + 2, w, is_round)
        band_parts.append(rect(div_ins, bandY, w - 2 * div_ins, 2, c['divider']))

    bandH = h - bandY - ((16 if big else 10) if is_round else 4)
    line1H = bandPx + 6
    line2H = 20 if big else 16
    hasLine2 = True
    ruleGap = 12 if big else 9
    totalH = line1H + (ruleGap + line2H if hasLine2 else 0)
    y1 = max(bandY + 6, bandY + (bandH - totalH) / 2.0)

    r_label = route
    d_label = '—' if pinMiss else dest
    ins1 = round_inset(y1, y1 + line1H, w, is_round) + (4 if smallRect else 6)
    avail_w = w - 2 * ins1

    chip_pad = 7 if big else 5
    cw = measure(r_label, bandPx, True) + chip_pad * 2
    pin_s = 14 if big else 11
    pin_w = ((pin_s * 2) / 3.0 + 5) if isPinned else 0
    arr_s = 12 if big else 9
    gap_c = 6 if big else 5
    fixed_w = cw + gap_c + pin_w + arr_s + gap_c

    destPx = bandPx
    dw = measure(d_label, destPx, True)
    if fixed_w + dw > avail_w:
        destPx = bandSmPx
        dw = measure(d_label, destPx, True)
    max_dw = max(20.0, avail_w - fixed_w)
    d_fitted = fit_text(d_label, max_dw, destPx, True)
    shown_dw = measure(d_fitted, destPx, True)
    gw = fixed_w + shown_dw
    gx2 = max(ins1, ins1 + (avail_w - gw) / 2.0)

    cx = gx2
    c_svg, c_w = chip(cx, y1, line1H, r_label, bandPx, c['bandfg'], c['bandbg'], pad_x=chip_pad, bold=True)
    band_parts.append(c_svg)
    cx += c_w + gap_c
    if isPinned:
        band_parts.append(pin_glyph(cx, y1 + line1H / 2.0, pin_s, c['bandfg'], c['bandbg']))
        cx += pin_w
    band_parts.append(right_arrow(cx, y1 + line1H / 2.0, arr_s, c['bandfg']))
    cx += arr_s + gap_c
    band_parts.append(txt(cx, y1 + line1H / 2.0 + destPx * 0.34, d_fitted, destPx, True, c['bandfg'], 'start'))

    if hasLine2:
        y2 = y1 + line1H + ruleGap
        ins2 = round_inset(y2, y2 + line2H, w, is_round) + (6 if smallRect else 8)
        rule_w = max(40.0, (w - 2 * ins2) * 0.75)
        band_parts.append(rect((w - rule_w) / 2.0, y2 - ruleGap / 2.0, rule_w, 1, c['divider']))
        box_w = w - 2 * ins2
        if pinMiss:
            msg = fit_text(f'Không có tuyến {r_label}', box_w, 14, False)
            band_parts.append(txt(w / 2.0, y2 + 14 * 0.85, msg, 14, False, c['bandfg'], 'middle'))
        elif stale:
            msg = fit_text('Dữ liệu 2 phút trước', box_w, 14, False)
            band_parts.append(txt(w / 2.0, y2 + 14 * 0.85, msg, 14, False, c['muted'], 'middle'))
        elif state == 'nolive':
            msg = 'Mỗi ~15p' if smallRect else 'Chưa có xe · mỗi ~15p'
            band_parts.append(txt(w / 2.0, y2 + 14 * 0.85, fit_text(msg, box_w, 14, False), 14, False, c['bandfg'], 'middle'))
        elif arrived:
            msg = 'Xe đã đến!' if smallRect else 'Xe đã đến điểm dừng'
            band_parts.append(txt(w / 2.0, y2 + 14 * 0.85, fit_text(msg, box_w, 14, False), 14, False, c['bandfg'], 'middle'))
        else:
            lab, mins = 'Sau đó', '24p'
            subPx = 18 if big else 14
            lw = measure(lab, 14, False)
            rw = measure(r_label, subPx, True)
            mw = measure(mins, subPx, True)
            a2 = 9 if big else 7
            tw = lw + 5 + rw + 4 + a2 + 4 + mw
            sx = max(ins2, ins2 + (box_w - tw) / 2.0)
            by = y2 + (15 if big else 12)
            band_parts.append(txt(sx, by, lab, 14, False, c['bandfg'], 'start'))
            band_parts.append(txt(sx + lw + 5, by, r_label, subPx, True, c['bandfg'], 'start'))
            band_parts.append(right_arrow(sx + lw + 5 + rw + 4, y2 + line2H / 2.0 - 1, a2, c['bandfg']))
            band_parts.append(txt(sx + lw + 5 + rw + 4 + a2 + 4, by, mins, subPx, True, c['bandfg'], 'start'))

    out.append(f'<g id="band">{"".join(band_parts)}</g>')
    return ''.join(out)


# --- Stops Screen (Name-first hierarchy, round safe-area insets) --------------
STOPS_DATA = [
    ('64 Giải Phóng',         '31 m',  '32',  '10p', '· 03A, 28'),
    ('17 Giải Phóng',         '6 m',   '21A', '9p',  '· 26, 21B'),
    ('Tạ Quang Bửu',          '250 m', '26',  '7p',  '· 31, 23'),
    ('Bệnh viện Lao khoa TƯ', '320 m', '23',  '6p',  '· 99'),
    ('Trần Đại Nghĩa',        '410 m', '31',  '12p', '· 26'),
]


def stops_screen(plat, theme):
    sp = platform_spec(plat)
    c = palette(theme)
    w, h = sp['w'], sp['h']
    is_round, big, smallRect = sp['round'], sp['big'], sp['smallRect']
    topPx = sp['topPx']

    out = [f'<g id="background">{rect(0, 0, w, h, c["surface"])}</g>']

    # Top bar
    top_parts = []
    if is_round:
        y1 = 16 if big else 12
        y2 = 36 if big else 27
        top_parts.append(txt(w / 2.0, y1 + topPx * 0.82, 'Điểm gần', topPx, True, c['surfacefg'], 'middle'))
        top_parts.append(txt(w / 2.0, y2 + 14 * 0.82, '±8 m · 3s', 14, False, c['muted'], 'middle'))
    else:
        pad = 4 if smallRect else 6
        status = '±8m · 3s' if smallRect else '±8 m · 3s'
        top_parts.append(txt(pad, 2 + topPx * 0.82, 'Điểm gần', topPx, True, c['surfacefg'], 'start'))
        top_parts.append(txt(w - pad, (2 if smallRect else 5) + 14 * 0.82, status, 14, False, c['muted'], 'end'))
    out.append(f'<g id="top-bar">{"".join(top_parts)}</g>')

    # Row metrics matching timbus-watch.c
    if is_round and big:
        listY0, selH, unselH, vis_count = 58, 58, 26, 5
    elif is_round:
        listY0, selH, unselH, vis_count = 46, 44, 21, 4
    elif smallRect:
        listY0, selH, unselH, vis_count = 22, 46, 22, 5
    else:
        listY0, selH, unselH, vis_count = 28, 62, 28, 5

    totalH = selH + (vis_count - 1) * unselH
    availH = h - listY0 - ((32 if big else 24) if is_round else 4)
    y = listY0 + max(0, (availH - totalH) // 2)

    namePx = 18 if big else 14
    pad_x = 5 if smallRect else 8
    rows_svg = []

    for i in range(vis_count):
        name, dist, route, mins, extra = STOPS_DATA[i]
        sel = (i == 0)
        rowH = selH if sel else unselH
        r_parts = []
        if sel:
            r_parts.append(rect(0, y, w, rowH, c['selbg']))

        ins = round_inset(y, y + rowH, w, is_round)
        lx = ins + pad_x
        rx = w - ins - pad_x
        inner_w = rx - lx

        name_c = c['selfg'] if sel else c['surfacefg']
        dist_c = c['selfg'] if sel else c['muted']
        dist_w = measure(dist, 14, False) + 4
        name_w = max(24.0, inner_w - dist_w - 10)
        fitted_name = fit_text(name, name_w, namePx, sel)

        if sel:
            line1_y = y + (4 if big else 2)
        else:
            line1_y = y + (rowH - namePx) / 2.0
        base1 = line1_y + namePx * 0.82
        r_parts.append(txt(lx, base1, fitted_name, namePx, sel, name_c, 'start'))
        r_parts.append(txt(rx, base1 - (1 if big else 0), dist, 14, False, dist_c, 'end'))

        if sel:
            chip_px = 18 if big else 14
            chipH = 24 if big else 18
            sy = y + (30 if big else 22)
            cx = lx
            c_svg, cw = chip(cx, sy, chipH, route, chip_px, c['selfg'], c['selbg'],
                             pad_x=(6 if big else 4), bold=True)
            r_parts.append(c_svg)
            cx += cw + 5
            arr_s = 10 if big else 8
            r_parts.append(right_arrow(cx, sy + chipH / 2.0, arr_s, c['selfg']))
            cx += arr_s + 5
            r_parts.append(txt(cx, sy + chipH / 2.0 + chip_px * 0.34, mins, chip_px, True, c['selfg'], 'start'))
            mw = measure(mins, chip_px, True)
            if big and rx - (cx + mw + 6) >= 36:
                ex = cx + mw + 6
                ex_fit = fit_text(extra, rx - ex, 14, False)
                r_parts.append(txt(ex, sy + chipH / 2.0 + 14 * 0.34, ex_fit, 14, False, c['selfg'], 'start'))

        rows_svg.append(f'<g id="row-{i}{"-selected" if sel else ""}">{"".join(r_parts)}</g>')
        y += rowH

    out.append(f'<g id="stops-list">{"".join(rows_svg)}</g>')
    return ''.join(out)


# --- Start / Locating Card & End Screen --------------------------------------
def start_screen(plat, theme):
    sp = platform_spec(plat)
    c = palette(theme)
    w, h = sp['w'], sp['h']
    big = sp['big']
    iconW, iconH = (44, 50) if big else (34, 40)
    titlePx = 18 if big else 14
    subPx = 14
    totalH = iconH + 10 + titlePx * 2 + 12 + subPx * 2
    y = (h - totalH) / 2.0
    parts = [
        rect(0, 0, w, h, c['surface']),
        bus_icon((w - iconW) / 2.0, y, iconW, iconH, c['accent'], c['surface']),
    ]
    y += iconH + 10
    parts.append(txt(w / 2.0, y + titlePx * 0.85, 'Tìm điểm dừng', titlePx, True, c['surfacefg'], 'middle'))
    parts.append(txt(w / 2.0, y + titlePx * 2.05, 'gần nhất', titlePx, True, c['surfacefg'], 'middle'))
    y += titlePx * 2 + 14
    parts.append(txt(w / 2.0, y + subPx * 0.85, 'GPS ±8 m · 64 Giải Phóng', subPx, False, c['muted'], 'middle'))
    return ''.join(parts)


def end_screen(plat, theme):
    sp = platform_spec(plat)
    c = palette(theme)
    w, h = sp['w'], sp['h']
    big = sp['big']
    iconW, iconH = (44, 50) if big else (34, 40)
    titlePx = 18 if big else 14
    subPx = 18 if big else 14
    titlec = c['accent'] if theme == 'dark' else c['fg']
    totalH = iconH + 10 + titlePx + 12 + subPx * 2
    y = (h - totalH) / 2.0
    parts = [
        rect(0, 0, w, h, c['bg']),
        bus_icon((w - iconW) / 2.0, y, iconW, iconH, titlec, c['bg']),
    ]
    y += iconH + 10
    parts.append(txt(w / 2.0, y + titlePx * 0.85, 'Hết xe hôm nay', titlePx, True, titlec, 'middle'))
    y += titlePx + 14
    parts.append(txt(w / 2.0, y + subPx * 0.85, 'Chuyến đầu 05:00', subPx, False, c['fg'], 'middle'))
    parts.append(txt(w / 2.0, y + subPx * 2.05, 'ngày mai', subPx, False, c['fg'], 'middle'))
    return ''.join(parts)


# --- Frame wrapper (ZERO rounded corners on rectangular screens!) ------------
def frame(name, w, h, inner, round_=False):
    clipid = f'clip-{name}'
    if round_:
        clip = f'<clipPath id="{clipid}"><circle cx="{w/2}" cy="{h/2}" r="{w/2}"/></clipPath>'
    else:
        # Sharp 90-degree rectangular screen — NO rounded corners
        clip = f'<clipPath id="{clipid}"><rect x="0" y="0" width="{w}" height="{h}"/></clipPath>'
    return clip, f'<g id="{name}" clip-path="url(#{clipid})">{inner}</g>'


SCREENS = []
def add(name, plat, inner):
    sp = platform_spec(plat)
    clip, g = frame(name, sp['w'], sp['h'], inner, sp['round'])
    SCREENS.append((name, sp['w'], sp['h'], clip, g, sp['round']))


# Row 1 — Emery (200x228, Large Color) — Complete state flow
add('emery-stops',    'emery', stops_screen('emery', 'blue'))
add('emery-bus',      'emery', bus_screen('emery', 'blue', 'live'))
add('emery-stale',    'emery', bus_screen('emery', 'blue', 'stale', pinned=True))
add('emery-arrived',  'emery', bus_screen('emery', 'blue', 'arrived'))
add('emery-nolive',   'emery', bus_screen('emery', 'blue', 'nolive'))
add('emery-pinmiss',  'emery', bus_screen('emery', 'blue', 'pinmiss', pinned=True, route='21A'))
add('emery-end',      'emery', end_screen('emery', 'blue'))
add('emery-start',    'emery', start_screen('emery', 'blue'))

# Row 2 — Dark Theme + Small Rectangular (144x168: Basalt Color & Flint/Aplite/Diorite B&W)
add('emery-dark-bus',   'emery',  bus_screen('emery', 'dark', 'live', route='08BCT', dest='Đông Mỹ', bus_idx=4))
add('emery-dark-stops', 'emery',  stops_screen('emery', 'dark'))
add('basalt-bus',       'basalt', bus_screen('basalt', 'blue', 'live'))
add('basalt-stops',     'basalt', stops_screen('basalt', 'blue'))
add('flint-bus',        'flint',  bus_screen('flint', 'bw', 'live'))
add('flint-stops',      'flint',  stops_screen('flint', 'bw'))
add('flint-dark-bus',   'flint',  bus_screen('flint', 'bw-dark', 'live'))

# Row 3 — Round Displays (Chalk 180x180 & Gabbro 260x260)
add('chalk-bus',       'chalk',  bus_screen('chalk', 'blue', 'live'))
add('chalk-stops',     'chalk',  stops_screen('chalk', 'blue'))
add('gabbro-bus',      'gabbro', bus_screen('gabbro', 'blue', 'live'))
add('gabbro-stops',    'gabbro', stops_screen('gabbro', 'blue'))
add('gabbro-dark-bus', 'gabbro', bus_screen('gabbro', 'dark', 'live', pinned=True))

# Write individual per-screen Figma SVGs
for name, w, h, clip, g, round_ in SCREENS:
    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">'
        f'<defs>{clip}</defs>{g}</svg>'
    )
    (OUT / f'{name}.svg').write_text(svg, encoding='utf-8')

# Combined Figma artboard sheet (drag onto a Figma canvas)
labels = {
    'emery-stops':      'EMERY · STOPS',
    'emery-bus':        'EMERY · BUS LIVE',
    'emery-stale':      'EMERY · STALE (PINNED)',
    'emery-arrived':    'EMERY · ARRIVED',
    'emery-nolive':     'EMERY · NO LIVE BUS',
    'emery-pinmiss':    'EMERY · PIN MISS',
    'emery-end':        'EMERY · END',
    'emery-start':      'EMERY · LOCATING',
    'emery-dark-bus':   'EMERY · DARK (08BCT)',
    'emery-dark-stops': 'EMERY · DARK STOPS',
    'basalt-bus':       'BASALT · BUS',
    'basalt-stops':     'BASALT · STOPS',
    'flint-bus':        'FLINT/APLITE · BUS',
    'flint-stops':      'FLINT/APLITE · STOPS',
    'flint-dark-bus':   'FLINT · DARK BUS',
    'chalk-bus':        'CHALK 180 · BUS',
    'chalk-stops':      'CHALK 180 · STOPS',
    'gabbro-bus':       'GABBRO 260 · BUS',
    'gabbro-stops':     'GABBRO 260 · STOPS',
    'gabbro-dark-bus':  'GABBRO 260 · DARK',
}

rows = [
    ['emery-stops', 'emery-bus', 'emery-stale', 'emery-arrived', 'emery-nolive', 'emery-pinmiss', 'emery-end', 'emery-start'],
    ['emery-dark-bus', 'emery-dark-stops', 'basalt-bus', 'basalt-stops', 'flint-bus', 'flint-stops', 'flint-dark-bus'],
    ['chalk-bus', 'chalk-stops', 'gabbro-bus', 'gabbro-stops', 'gabbro-dark-bus'],
]
byname = {n: (w, h, c, g, r) for n, w, h, c, g, r in SCREENS}

M = 48
GAP = 36
LABH = 26
ROW_GAP = 44

row_widths = [sum(byname[n][0] for n in row) + GAP * (len(row) - 1) for row in rows]
row_heights = [max(byname[n][1] for n in row) for row in rows]
W = M * 2 + max(row_widths)
H = 84 + sum(LABH + rh for rh in row_heights) + ROW_GAP * (len(rows) - 1) + M

parts = [
    f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">',
    rect(0, 0, W, H, '#14161A'),
    txt(M, 42, 'TimBus VN — All Pebble Platforms (1:1 px, zero rounded corners)', 28, True, WHITE, 'start'),
    txt(M, 66, 'Emery 200×228 · Basalt/Flint/Aplite/Diorite 144×168 · Chalk 180×180 · Gabbro 260×260', 14, False, '#AEB6C2', 'start'),
]

y = 84
for row in rows:
    x = M
    rowH = max(byname[n][1] for n in row)
    for n in row:
        w, h, clip, g, is_round = byname[n]
        parts.append(f'<defs>{clip}</defs>')
        parts.append(txt(x, y + 18, labels[n], 14, True, '#AEB6C2', 'start'))
        # Subtle 1px hairline border around each screen frame for visibility on dark canvas (still sharp 90deg / circle)
        if is_round:
            border = f'<circle cx="{w/2}" cy="{h/2}" r="{w/2}" fill="none" stroke="#2C323B" stroke-width="1"/>'
        else:
            border = f'<rect x="0" y="0" width="{w}" height="{h}" fill="none" stroke="#2C323B" stroke-width="1"/>'
        parts.append(f'<g transform="translate({x},{y + LABH})">{g}{border}</g>')
        x += w + GAP
    y += LABH + rowH + ROW_GAP

parts.append('</svg>')
(OUT / 'timbus-all-screens.svg').write_text(''.join(parts), encoding='utf-8')
print(f'wrote {len(SCREENS)} screens + sheet ({W} x {H})')
