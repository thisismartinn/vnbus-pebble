#!/usr/bin/env python3
"""Generate Figma-ready layered SVGs for the TimBus VN Pebble screens.
True Pebble logical pixel sizes (emery 200x228, flint 144x168, gabbro 260x260).
Fonts: Renaissance for all text (canonical Pebble sizes 14/18/24/28 only) and
Montserrat Black for the hero minutes (42 large / 30 small).
Run: python3 figma/generate_svg.py
"""
import html, pathlib
from PIL import ImageFont

OUT = pathlib.Path(__file__).parent
FONTS = OUT.parent / 'fonts'
REN = {(sz, b): FONTS / f'renaissance_{sz:02d}{"_bold" if b else ""}.ttf'
       for sz in (14, 18, 24, 28) for b in (False, True)}
MONT = FONTS / 'Montserrat-Black.ttf'
_cache = {}
def measure(text, size, bold=True, hero=False):
    path = str(MONT if hero else REN[(size, bold)])
    key = (path, size)
    if key not in _cache: _cache[key] = ImageFont.truetype(path, size)
    return _cache[key].getlength(text)

BLUE = '#0055AA'; BRIGHT = '#5555AA'; GRAY = '#AAAAAA'; WHITE = '#FFFFFF'; BLACKC = '#000000'

def esc(s): return html.escape(s, quote=True)
def txt(x, y, s, size, bold=True, fill=WHITE, anchor='start', hero=False):
    fam = "'Montserrat', sans-serif" if hero else f"'Renaissance {size}', sans-serif"
    w = '900' if hero else ('700' if bold else '400')
    return (f'<text x="{x:.1f}" y="{y:.1f}" font-family="{fam}" font-size="{size}" '
            f'font-weight="{w}" fill="{fill}" text-anchor="{anchor}">{esc(s)}</text>')
def rect(x, y, w, h, fill, rx=0):
    return f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" rx="{rx}" fill="{fill}"/>'
def tri(cx, cy, size, up, fill):
    if up: pts = f'{cx:.1f},{cy-size/2:.1f} {cx-size/2:.1f},{cy+size/2:.1f} {cx+size/2:.1f},{cy+size/2:.1f}'
    else: pts = f'{cx:.1f},{cy+size/2:.1f} {cx-size/2:.1f},{cy-size/2:.1f} {cx+size/2:.1f},{cy-size/2:.1f}'
    return f'<polygon points="{pts}" fill="{fill}"/>'
def bus_icon(x, y, w, h, color):
    sw = max(2, w/12); winW = (w - 2*sw - 3*sw)/2; winY = y + sw*2 + sw
    return ''.join([
        f'<rect x="{x+sw:.1f}" y="{y+sw:.1f}" width="{w-2*sw:.1f}" height="{h-2*sw:.1f}" rx="{min(w,h)/6:.1f}" fill="none" stroke="{color}" stroke-width="{sw:.1f}"/>',
        rect(x+2*sw, winY, winW, h/4, color),
        rect(x+2*sw+sw+winW, winY, winW, h/4, color),
        rect(x+2*sw, y + h*2/3 + sw, w-4*sw, sw, color),
        f'<circle cx="{x+3*sw:.1f}" cy="{y+h-3*sw:.1f}" r="{sw:.1f}" fill="{color}"/>',
        f'<circle cx="{x+w-3*sw:.1f}" cy="{y+h-3*sw:.1f}" r="{sw:.1f}" fill="{color}"/>',
        f'<circle cx="{x+3*sw:.1f}" cy="{y+h-2:.1f}" r="{sw:.1f}" fill="{color}"/>',
        f'<circle cx="{x+w-3*sw:.1f}" cy="{y+h-2:.1f}" r="{sw:.1f}" fill="{color}"/>',
    ])
def chip(x, y, h, label, size, bg, fg):
    w = measure(label, size, True) + 14
    s = rect(x, y, w, h, bg, rx=5)
    s += txt(x + w/2, y + h/2 + size*0.36, label, size, True, fg, 'middle')
    return s, w

def bus_screen(w, h, topH, bandY, heroPx, bandPx, topPx, iconW, iconH, theme, state, prefix):
    """theme: 'blue'|'dark'|'bw' ; state: 'live'|'nolive'|'arrived'"""
    if theme == 'blue': bg, fg, bandbg, bandfg = BLUE, WHITE, WHITE, BLACKC
    elif theme == 'dark': bg, fg, bandbg, bandfg = BLACKC, WHITE, BLACKC, GRAY
    else: bg, fg, bandbg, bandfg = WHITE, BLACKC, WHITE, BLACKC
    big = heroPx >= 40
    out = [rect(0, 0, w, h, bg)]
    # top bar
    if w >= 260:  # gabbro two centred lines
        out.append(txt(w/2, 20, 'Bách Khoa', topPx, True, fg, 'middle'))
        right = 'Đến 14:30' if state == 'live' else '14:20'
        out.append(txt(w/2, 42, right, topPx, False, fg, 'middle'))
    else:
        out.append(txt(4, topPx - 2, 'Bách Khoa', topPx, True, fg, 'start'))
        if w > 144:
            right = 'Đến 14:30' if state == 'live' else '14:20'
            out.append(txt(w - 4, topPx - 2, right, topPx, False, fg, 'end'))
    # hero
    midCY = (topH + bandY) / 2
    if state == 'nolive':
        numW = heroPx * 1.5
        gx = (w - (numW + 20 + iconW)) / 2
        out.append(rect(gx, midCY - 3, numW, 6, fg))
    else:
        num = '0' if state == 'arrived' else '10p'
        numW = measure(num, heroPx, True, hero=True)
        gx = (w - (numW + 20 + iconW)) / 2
        out.append(txt(gx, midCY + heroPx*0.36, num, heroPx, True, fg, 'start', hero=True))
    out.append(bus_icon(gx + numW + 20, midCY - iconH/2, iconW, iconH, fg))
    # band
    out.append(rect(0, bandY, w, h - bandY, bandbg))
    bandH = h - bandY
    line1H = bandPx + 10
    has2 = state in ('live', 'nolive', 'arrived')
    line2H = 22 if big else 18
    totalH = line1H + (10 + line2H if has2 else 0)
    y1 = bandY + (bandH - totalH) / 2
    dest = 'Giáp Bát'
    km = '4,4 km' if (state == 'live' and w > 144) else ''
    cw = measure('32', bandPx, True) + 14
    destPx = bandPx; kmPx = 18 if big else 14
    def band_w(dpx, kpx, kmtxt):
        d_ = measure(dest, dpx, True); k_ = measure(kmtxt, kpx, True) if kmtxt else 0
        return cw + 8 + bandPx + 8 + d_ + (10 + k_ if kmtxt else 0), d_, k_
    gw, dw, kw = band_w(destPx, kmPx, km)
    # Fit rule mirrors the watch: keep dest at band size; shrink (canonical
    # ladder only) solely when the group would pass 4 px from the bezel.
    while gw > w - 8 and destPx > 14:
        destPx = 18 if destPx > 18 else 14
        gw, dw, kw = band_w(destPx, kmPx, km)
    if gw > w - 8 and km:
        km = ''
        gw, dw, kw = band_w(destPx, kmPx, km)
    gx2 = (w - gw) / 2
    chip_svg, _ = chip(gx2, y1, line1H, '32', bandPx, bandfg, bandbg)
    out.append(chip_svg)
    out.append(tri(gx2 + cw + 8 + bandPx/2, y1 + line1H/2, bandPx, True, bandfg))
    out.append(txt(gx2 + cw + 16 + bandPx, y1 + line1H/2 + destPx*0.36, dest, destPx, True, bandfg, 'start'))
    if km:
        out.append(txt(gx2 + cw + 22 + bandPx + dw, y1 + line1H/2 + kmPx*0.36, km, kmPx, True, bandfg, 'start'))
    if has2:
        y2 = y1 + line1H + 10
        out.append(rect(w/5, y2 - 5, w*3/5, 2, bandfg))
        if state == 'live':
            lab, mins = 'Sau đó', '24p'
            subPx = 18 if big else 14
            lw = measure(lab, topPx, False); rw = measure('32', subPx, True); mw = measure(mins, subPx, True)
            triS = 14 if big else 11
            tw = lw + 8 + rw + 6 + triS + 6 + mw
            sx = (w - tw) / 2
            out.append(txt(sx, y2 + line2H - 4, lab, topPx, False, bandfg, 'start'))
            out.append(txt(sx + lw + 8, y2 + line2H - 4, '32', subPx, True, bandfg, 'start'))
            out.append(tri(sx + lw + 14 + rw + triS/2, y2 + line2H/2, triS, True, bandfg))
            out.append(txt(sx + lw + 20 + rw + triS, y2 + line2H - 4, mins, subPx, True, bandfg, 'start'))
        else:
            sub = 'Chưa có xe · mỗi ~15p' if state == 'nolive' else 'Vừa đến điểm dừng!'
            out.append(txt(w/2, y2 + line2H - 4, sub, 18 if big else 14, True, bandfg, 'middle'))
    return ''.join(out)

STOPS = [('31 m','64 Giải Phóng',True),('6 m','17 Giải Phóng',False),('250 m','Tạ Quang Bửu',False),
         ('320 m','Phương Mai',False),('410 m','Trần Đại Nghĩa',False)]
def stops_screen(w, h, topH, theme, prefix):
    dark = theme == 'dark'
    bg = WHITE if theme == 'blue' else BLACKC
    fg = BLACKC if theme == 'blue' else WHITE
    selbg = BLUE if theme != 'bw' else (WHITE if dark else BLACKC)
    selfg = WHITE if theme != 'bw' else (BLACKC if dark else WHITE)
    if theme == 'bw': bg, fg = (BLACKC, WHITE) if dark else (WHITE, BLACKC)
    out = [rect(0, 0, w, h, bg)]
    if w >= 260:
        out.append(txt(w/2, 24, 'Điểm gần', 18, True, fg, 'middle'))
        out.append(txt(w/2, 44, 'GPS ±8 m', 18, False, fg, 'middle'))
    else:
        tpx = 18 if w > 144 else 14
        out.append(txt(4, topH - 4, 'Điểm gần', tpx, True, fg, 'start'))
        out.append(txt(w - 4, topH - 4, 'GPS ±8 m', tpx, False, fg, 'end'))
    small = w <= 144
    namePx = 18 if w > 144 else 14
    unselH = 24 if small else namePx + 10
    selH = 46 if small else namePx + 18 + 26
    totalH = selH + (len(STOPS)-1)*unselH
    y = topH + max(0, (h - topH - totalH) // 2)
    for i, (dist, name, first) in enumerate(STOPS):
        sel = i == 0
        rowH = selH if sel else unselH
        if sel: out.append(rect(0, y, w, rowH, selbg))
        tc = selfg if sel else fg
        if small:
            distF = 14; nameF = 14
            dw = measure(dist, distF, True); nw = measure(name, nameF, sel)
            gw = dw + nw + 12 + (18 if sel else 0)
            sx = (w - gw) / 2
            if sel: out.append(tri(sx + 6, y + rowH/2 - 2, 12, True, tc).replace(
                f'points=', 'points='))  # placeholder, replaced below
            out.append(txt(sx + (18 if sel else 0), y + rowH/2 + distF*0.36, dist, distF, True, tc, 'start'))
            out.append(txt(sx + (18 if sel else 0) + dw + 12, y + rowH/2 + nameF*0.36, name, nameF, sel, tc, 'start'))
            if sel:
                # right-pointing marker (overwrites the placeholder triangle visually not needed: draw small right tri)
                out.append(f'<polygon points="{sx+3:.1f},{y+rowH/2-6:.1f} {sx+3:.1f},{y+rowH/2+6:.1f} {sx+11:.1f},{y+rowH/2:.1f}" fill="{tc}"/>')
        else:
            xOff = 18 if w >= 260 else 6
            if sel: out.append(f'<polygon points="{xOff+2:.1f},{y+10:.1f} {xOff+2:.1f},{y+22:.1f} {xOff+10:.1f},{y+16:.1f}" fill="{tc}"/>')
            out.append(txt(xOff + 20, y + 24, dist, 24 if sel else 18, True, tc, 'start'))
            out.append(txt(xOff + 86, y + 23, name, 18, sel, tc, 'start'))
            if sel:
                sy = y + namePx + 16
                chip_svg, cwd = chip(xOff + 86, sy, 24, '32', 18, selfg, selbg)
                out.append(chip_svg)
                out.append(tri(xOff + 86 + cwd + 17, sy + 12, 18, True, selfg))
                out.append(txt(xOff + 92 + cwd + 26, sy + 18, '10p', 18, True, selfg, 'start'))
        y += rowH
    return ''.join(out)

def start_screen(w, h, theme):
    dark = theme == 'dark'
    bg = WHITE if theme == 'blue' else BLACKC
    if theme == 'bw': bg = BLACKC if dark else WHITE
    titlec = WHITE if dark else BLACKC
    iconc = '#5555AA' if (dark and theme != 'bw') else ('#0055AA' if theme == 'blue' else titlec)
    big = w > 144
    iconW, iconH = (44, 52) if big else (36, 42)
    bandPx = 24 if big else 18; topPx = 18 if big else 14
    totalH = iconH + 2 + bandPx*2 + 16 + topPx*2
    y = (h - totalH) / 2
    parts = [rect(0, 0, w, h, bg), bus_icon((w-iconW)/2, y, iconW, iconH, iconc)]
    y += iconH + 2
    parts.append(txt(w/2, y + bandPx*0.9, 'Tìm điểm dừng', bandPx, True, titlec, 'middle'))
    parts.append(txt(w/2, y + bandPx*0.9 + bandPx*1.25, 'gần nhất', bandPx, True, titlec, 'middle'))
    y += bandPx*2 + 16
    s1 = 14
    for cand in (18, 14):
        if cand <= topPx: s1 = cand
        if measure('GPS ±8 m · ĐH Bách Khoa, 64', s1, False) * 1.12 <= w - 24: break
    parts.append(txt(w/2, y + s1*0.9, 'GPS ±8 m · ĐH Bách Khoa, 64', s1, False, titlec, 'middle'))
    parts.append(txt(w/2, y + s1*0.9 + s1*1.25, 'Giải Phóng', s1, False, titlec, 'middle'))
    return ''.join(parts)

def end_screen(w, h, theme):
    dark = theme == 'dark'
    bg = BLUE if theme == 'blue' else BLACKC
    if theme == 'bw': bg = BLACKC if dark else WHITE
    titlec = ('#5555AA' if dark else WHITE) if theme != 'bw' else (WHITE if dark else BLACKC)
    subc = WHITE if theme != 'bw' else titlec
    big = w > 144
    iconW, iconH = (44, 52) if big else (36, 42)
    bandPx = 24 if big else 18; topPx = 18 if big else 14
    y = (h - (iconH + 2 + bandPx + 10 + topPx*2)) / 2
    parts = [rect(0, 0, w, h, bg), bus_icon((w-iconW)/2, y, iconW, iconH, titlec)]
    y += iconH + 2
    parts.append(txt(w/2, y + bandPx*0.9, 'Hết xe hôm nay', bandPx, True, titlec, 'middle'))
    y += bandPx + 10
    parts.append(txt(w/2, y + topPx*0.9, 'Chuyến đầu 05:00', topPx, False, subc, 'middle'))
    parts.append(txt(w/2, y + topPx*0.9 + topPx*1.25, 'ngày mai', topPx, False, subc, 'middle'))
    return ''.join(parts)

def frame(name, w, h, inner, round_=False):
    clipid = f'clip-{name}'
    if round_:
        clip = f'<clipPath id="{clipid}"><circle cx="{w/2}" cy="{h/2}" r="{w/2}"/></clipPath>'
        shp = f'<circle cx="{w/2}" cy="{h/2}" r="{w/2}"/>'
    else:
        clip = f'<clipPath id="{clipid}"><rect x="0" y="0" width="{w}" height="{h}" rx="16"/></clipPath>'
        shp = f'<rect x="0" y="0" width="{w}" height="{h}" rx="16"/>'
    return clip, f'<g id="{name}" clip-path="url(#{clipid})">{inner}</g>'

SCREENS = []
def add(name, w, h, inner, round_=False):
    clip, g = frame(name, w, h, inner, round_)
    SCREENS.append((name, w, h, clip, g, round_))

add('emery-bus', 200, 228, bus_screen(200,228,24,128,42,24,18,48,56,'blue','live','e'))
add('emery-stops', 200, 228, stops_screen(200,228,24,'blue','e'))
add('emery-start', 200, 228, start_screen(200,228,'blue'))
add('emery-nolive', 200, 228, bus_screen(200,228,24,128,42,24,18,48,56,'blue','nolive','e'))
add('emery-arrived', 200, 228, bus_screen(200,228,24,128,42,24,18,48,56,'blue','arrived','e'))
add('emery-end', 200, 228, end_screen(200,228,'blue'))
add('emery-dark-bus', 200, 228, bus_screen(200,228,24,128,42,24,18,48,56,'dark','live','d'))
add('flint-bus', 144, 168, bus_screen(144,168,20,85,30,18,14,44,52,'bw','live','f'))
add('flint-stops', 144, 168, stops_screen(144,168,20,'bw','f'))
add('gabbro-bus', 260, 260, bus_screen(260,260,45,140,42,24,18,48,56,'blue','live','g'), round_=True)
add('gabbro-stops', 260, 260, stops_screen(260,260,45,'blue','g'), round_=True)

# individual files
for name, w, h, clip, g, round_ in SCREENS:
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">'
           f'<defs>{clip}</defs>{g}</svg>')
    (OUT / f'{name}.svg').write_text(svg, encoding='utf-8')

# combined sheet (one Figma page: drag this file onto the canvas)
labels = {'emery-start':'START','emery-stops':'STOPS','emery-bus':'BUS — LIVE','emery-nolive':'BUS — NO LIVE BUS',
          'emery-arrived':'BUS — ARRIVED','emery-end':'END','emery-dark-bus':'BUS — DARK',
          'flint-bus':'FLINT BUS (B&W)','flint-stops':'FLINT STOPS','gabbro-bus':'GABBRO BUS','gabbro-stops':'GABBRO STOPS'}
row1 = ['emery-start','emery-stops','emery-bus','emery-nolive','emery-arrived','emery-end']
row2 = ['emery-dark-bus','flint-bus','flint-stops','gabbro-bus','gabbro-stops']
byname = {n:(w,h,c,g) for n,w,h,c,g,r in SCREENS}
M = 48; GAP = 40; LABH = 30
W = M*2 + sum(byname[n][0] for n in row1) + GAP*(len(row1)-1)
H = 60 + LABH + 228 + 40 + LABH + 260 + 48
parts = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">',
         f'<rect x="0" y="0" width="{W}" height="{H}" fill="#14161A"/>',
         txt(M, 40, 'TimBus VN — Pebble screens (true Pebble pixel sizes)', 28, True, WHITE, 'start')]
for row, y0 in [(row1, 60), ('x', 0)]:
    pass
y = 60
for row in (row1, row2):
    x = M
    rowH = max(byname[n][1] for n in row)
    for n in row:
        w, h, clip, g = byname[n]
        parts.append(f'<defs>{clip}</defs>')
        parts.append(txt(x, y + 20, labels[n], 14, True, '#AEB6C2', 'start'))
        parts.append(f'<g transform="translate({x},{y+LABH})">{g}</g>')
        x += w + GAP
    y += LABH + rowH + 40
parts.append('</svg>')
(OUT / 'timbus-all-screens.svg').write_text(''.join(parts), encoding='utf-8')
print('wrote', len(SCREENS), 'screens + sheet', W, 'x', H)
