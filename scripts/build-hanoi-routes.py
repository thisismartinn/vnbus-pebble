#!/usr/bin/env python3
"""Build data/hanoi-routes.json with per-route operating hours and TimBus GPS support.

Sources:
  - data/hanoi-stops.json: exact set of 169 Hanoi routes referenced by stops
  - Vietnamese Wikipedia "Danh sách tuyến xe buýt Hà Nội": per-route operating hours
  - Transerco subsidiary roster ("Xe buýt Hà Nội"): routes with live TimBus GPS

Output schema (compact JSON map keyed by route code):
  { "32": [300, 1350, 1], "49": [300, 1260, 0], ... }
  where tuple = [openMinICT, closeMinICT, hasTimbusGps (1=Transerco, 0=non-Transerco)].
"""

from __future__ import annotations

import json
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STOPS_PATH = ROOT / "data" / "hanoi-stops.json"
OUT_PATH = ROOT / "data" / "hanoi-routes.json"

WIKI_API = (
    "https://vi.wikipedia.org/w/api.php?action=query"
    "&titles=Danh_s%C3%A1ch_tuy%E1%BA%BFn_xe_bu%C3%BDt_H%C3%A0_N%E1%BB%99i"
    "&prop=revisions&rvprop=content&rvslots=main&format=json"
)

# Verified Transerco & 9 subsidiary base routes (live GPS reported on timbus.vn)
TRANSERCO_BASE_ROUTES = {
    # Xí nghiệp Xe buýt Hà Nội
    "01", "03A", "03B", "11", "23", "31", "36", "40", "52", "100", "108",
    # Xí nghiệp Xe buýt 10 - 10
    "13", "16", "20A", "20B", "24", "28", "29", "53A", "53B", "67", "92", "97", "110", "111",
    # Công ty Cổ phần Xe Điện Hà Nội
    "07", "25", "27", "34", "35A", "35B", "41", "55", "56A", "56B", "109",
    # Xí nghiệp Xe buýt Cầu Bươu
    "06D", "06E", "22A", "22B", "32", "84", "85", "103A", "103B", "117", "119",
    # Xí nghiệp Xe buýt Yên Viên
    "15", "17", "54", "63", "83", "90", "93", "95", "96", "112",
    # Công ty Cổ phần Vận tải Newway (Transerco subsidiary)
    "47A", "47B", "48", "69", "94",
    # Trung tâm Tân Đạt (Transerco subsidiary)
    "06A", "06B", "06C", "12", "33", "62", "101A", "101B", "104", "113", "115",
    # Xí nghiệp Xe khách Nam Hà Nội
    "04", "05", "26", "30", "38", "39", "50", "87", "88", "98", "99", "106",
    # Xí nghiệp Xe buýt nhanh BRT Hà Nội
    "02", "66", "68", "86", "89", "91", "102", "105", "107", "114", "116", "BRT01",
}

TIME_RE = re.compile(r"(\d{1,2})\s*[:hH]\s*(\d{2})\s*[-–—]\s*(\d{1,2})\s*[:hH]\s*(\d{2})")


def clean_wiki(s: str) -> str:
    s = re.sub(r"<ref[^>]*>.*?</ref>", "", s, flags=re.S)
    s = re.sub(r"<ref[^/>]*/>", "", s)
    s = re.sub(r"<br\s*/?>", " / ", s, flags=re.I)
    s = re.sub(r"<[^>]+>", "", s)
    s = re.sub(r"\[\[([^|\]]+\|)?([^\]]+)\]\]", r"\2", s)
    s = s.replace("'''", "").replace("''", "").replace("&nbsp;", " ")
    return re.sub(r"\s+", " ", s).strip()


def fetch_wikitext() -> str:
    req = urllib.request.Request(WIKI_API, headers={"User-Agent": "HanoiBus-Catalog/1.0"})
    raw = urllib.request.urlopen(req, timeout=20).read().decode("utf-8")
    data = json.loads(raw)
    page = next(iter(data["query"]["pages"].values()))
    return page["revisions"][0]["slots"]["main"]["*"]


def parse_wiki_hours(text: str) -> dict[str, tuple[int, int]]:
    active_text = text.split("== Các tuyến đã dừng hoạt động ==")[0]
    in_table = False
    rowspans: dict[int, list] = {}
    rows: list[list[str]] = []
    cur_row: list[str] | None = None

    def flush_row() -> None:
        nonlocal cur_row
        if not cur_row:
            return
        out: list[str] = []
        col = 0
        cell_i = 0
        while cell_i < len(cur_row) or any(k >= col for k in rowspans):
            if col in rowspans:
                val = rowspans[col][1]
                rowspans[col][0] -= 1
                if rowspans[col][0] <= 0:
                    del rowspans[col]
                out.append(val)
                col += 1
            elif cell_i < len(cur_row):
                raw = cur_row[cell_i]
                cell_i += 1
                m = re.match(r"^([^|\[\{]+)\|(.*)$", raw)
                if m and any(k in m.group(1) for k in ("=", "style", "rowspan", "colspan")):
                    attrs, val = m.group(1), m.group(2)
                else:
                    attrs, val = "", raw
                val_c = clean_wiki(val)
                rs_m = re.search(r'rowspan\s*=\s*"?(\d+)"?', attrs)
                cs_m = re.search(r'colspan\s*=\s*"?(\d+)"?', attrs)
                rs = int(rs_m.group(1)) if rs_m else 1
                cs = int(cs_m.group(1)) if cs_m else 1
                for _ in range(cs):
                    out.append(val_c)
                    if rs > 1:
                        rowspans[col] = [rs - 1, val_c]
                    col += 1
            else:
                break
        rows.append(out)
        cur_row = None

    for line in active_text.splitlines():
        ls = line.strip()
        if ls.startswith("{|"):
            in_table = True
            rowspans = {}
            cur_row = None
            continue
        if ls.startswith("|}"):
            flush_row()
            in_table = False
            continue
        if not in_table:
            continue
        if ls.startswith("|-"):
            flush_row()
            cur_row = []
            continue
        if ls.startswith("!"):
            if cur_row is not None and ("↔" in ls or len(cur_row) > 0):
                cur_row.append(ls[1:])
            continue
        if ls.startswith("|") and not ls.startswith("|+"):
            if cur_row is None:
                cur_row = []
            cur_row.extend(ls[1:].split("||"))
        elif cur_row is not None and len(cur_row) > 0 and ls:
            cur_row[-1] += " " + ls

    hours: dict[str, tuple[int, int]] = {}
    for vals in rows:
        if not vals:
            continue
        codes = re.findall(r"\b(?:BRT\d+|E\d+[A-Z]*|\d{2,3}[A-Z]*)\b", vals[0].upper())
        if not codes:
            continue
        hours_str = ""
        for v in vals[1:]:
            if TIME_RE.search(v):
                hours_str = v
                break
        times = TIME_RE.findall(hours_str)
        if not times:
            continue
        opens = [int(a) * 60 + int(b) for a, b, c, d in times]
        closes = [int(c) * 60 + int(d) for a, b, c, d in times]
        o_m, c_m = min(opens), max(closes)
        if 240 <= o_m <= 720 and 900 <= c_m <= 1440:
            for c in codes:
                hours[c] = (o_m, c_m)
    return hours


def main() -> int:
    stops = json.loads(STOPS_PATH.read_text(encoding="utf-8"))
    cat_routes = sorted(
        {r.strip().upper() for s in stops if s[4] for r in s[4].split(",") if r.strip()}
    )

    wikitext = fetch_wikitext()
    hours = parse_wiki_hours(wikitext)

    out: dict[str, list[int]] = {}
    missing = []
    gps_yes = 0
    gps_no = 0
    for r in cat_routes:
        base = re.sub(r"(CT|TC)$", "", r)
        h = hours.get(r) or hours.get(base)
        if not h:
            missing.append(r)
            h = (300, 1260)
        has_gps = 1 if (r in TRANSERCO_BASE_ROUTES or base in TRANSERCO_BASE_ROUTES) else 0
        if has_gps:
            gps_yes += 1
        else:
            gps_no += 1
        out[r] = [h[0], h[1], has_gps]

    OUT_PATH.write_text(json.dumps(out, separators=(",", ":"), sort_keys=True) + "\n", encoding="utf-8")
    print(f"Wrote {OUT_PATH.relative_to(ROOT)} ({OUT_PATH.stat().st_size} bytes)")
    print(f"Routes: {len(out)} total | {gps_yes} Transerco GPS | {gps_no} non-Transerco | {len(missing)} fallback")
    if missing:
        print("Fallback routes:", missing)
    return 0


if __name__ == "__main__":
    sys.exit(main())
