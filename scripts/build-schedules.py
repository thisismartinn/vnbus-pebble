#!/usr/bin/env python3
"""Build compact data/schedules.json for both Hanoi (hn) and HCMC (hcm).

Reads:
  - data/hanoi-stops.json, data/hanoi-routes.json (post integrate-vinbus.mjs --city hn)
  - data/hcmc-stops.json,  data/hcmc-routes.json
  - Optional Wikipedia table fallback for Hanoi routes whose VinBus metadata omits `op`

Output (data/schedules.json):
  {
    "hn":  { "<routeNo>": [openMinICT, closeMinICT, hasLiveGps], ... },
    "hcm": { "<routeNo>": [openMinICT, closeMinICT, hasLiveGps], ... }
  }
  closeMinICT > 1440 indicates past-midnight service (e.g. 05:00 - 01:40 -> [300, 1540]).
"""

from __future__ import annotations

import json
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT_PATH = DATA / "schedules.json"

WIKI_API = (
    "https://vi.wikipedia.org/w/api.php?action=query"
    "&titles=Danh_s%C3%A1ch_tuy%E1%BA%BFn_xe_bu%C3%BDt_H%C3%A0_N%E1%BB%99i"
    "&prop=revisions&rvprop=content&rvslots=main&format=json"
)

# Verified Transerco routes (tracked via TimBus fallback when outside VinBus)
TRANSERCO_BASE_ROUTES = {
    "01", "03A", "03B", "11", "23", "31", "36", "40", "52", "100", "108",
    "13", "16", "20A", "20B", "24", "28", "29", "53A", "53B", "67", "92", "97", "110", "111",
    "07", "25", "27", "34", "35A", "35B", "41", "55", "56A", "56B", "109",
    "06D", "06E", "22A", "22B", "32", "84", "85", "103A", "103B", "117", "119",
    "15", "17", "54", "63", "83", "90", "93", "95", "96", "112",
    "47A", "47B", "48", "69", "94",
    "06A", "06B", "06C", "12", "33", "62", "101A", "101B", "104", "113", "115",
    "04", "05", "26", "30", "38", "39", "50", "87", "88", "98", "99", "106",
    "02", "66", "68", "86", "89", "91", "102", "105", "107", "114", "116", "BRT01",
}

TIME_RE = re.compile(r"(\d{1,2})\s*[:hH]\s*(\d{2})\s*[-–—]\s*(\d{1,2})\s*[:hH]\s*(\d{2})")


def parse_op_range(op_str: str) -> tuple[int, int] | None:
    if not op_str:
        return None
    times = TIME_RE.findall(op_str)
    if not times:
        return None
    opens = [int(a) * 60 + int(b) for a, b, c, d in times]
    closes = []
    for a, b, c, d in times:
        om = int(a) * 60 + int(b)
        cm = int(c) * 60 + int(d)
        if cm < om and cm <= 300:
            # Past-midnight service (e.g. 05:00 - 01:40 or 04:30 - 00:35)
            cm += 1440
        elif cm == om:
            # Single-trip timetable placeholder (e.g. 19:05 - 19:05)
            cm += 30
        closes.append(cm)
    return (min(opens), max(closes))


def clean_wiki(s: str) -> str:
    s = re.sub(r"<ref[^>]*>.*?</ref>", "", s, flags=re.S)
    s = re.sub(r"<ref[^/>]*/>", "", s)
    s = re.sub(r"<br\s*/?>", " / ", s, flags=re.I)
    s = re.sub(r"<[^>]+>", "", s)
    s = re.sub(r"\[\[([^|\]]+\|)?([^\]]+)\]\]", r"\2", s)
    s = s.replace("'''", "").replace("''", "").replace("&nbsp;", " ")
    return re.sub(r"\s+", " ", s).strip()


def fetch_wiki_hanoi_hours() -> dict[str, tuple[int, int]]:
    req = urllib.request.Request(WIKI_API, headers={"User-Agent": "TimBuyt-Catalog/1.0"})
    raw = urllib.request.urlopen(req, timeout=20).read().decode("utf-8")
    data = json.loads(raw)
    page = next(iter(data["query"]["pages"].values()))
    active_text = page["revisions"][0]["slots"]["main"]["*"].split("== Các tuyến đã dừng hoạt động ==")[0]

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
                raw_cell = cur_row[cell_i]
                cell_i += 1
                m = re.match(r"^([^|\[\{]+)\|(.*)$", raw_cell)
                if m and any(k in m.group(1) for k in ("=", "style", "rowspan", "colspan")):
                    attrs, val = m.group(1), m.group(2)
                else:
                    attrs, val = "", raw_cell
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
        for v in vals[1:]:
            parsed = parse_op_range(v)
            if parsed:
                for c in codes:
                    hours[c] = parsed
                break
    return hours


def build_city(
    stops_file: Path,
    routes_file: Path,
    fallback_hours: dict[str, tuple[int, int]] | None,
    all_have_gps: bool,
) -> dict[str, list[int]]:
    stops = json.loads(stops_file.read_text(encoding="utf-8"))
    routes = json.loads(routes_file.read_text(encoding="utf-8"))

    by_no: dict[str, dict] = {}
    for r in routes:
        no = str(r.get("no", "")).strip()
        if no:
            by_no[no.upper()] = r

    all_nos: dict[str, str] = {}
    for r in routes:
        no = str(r.get("no", "")).strip()
        if no:
            all_nos[no.upper()] = no
    for s in stops:
        if len(s) > 4 and s[4]:
            for item in str(s[4]).split(","):
                no = item.strip()
                if no and no.upper() not in all_nos:
                    all_nos[no.upper()] = no

    out: dict[str, list[int]] = {}
    for up, canonical in sorted(all_nos.items()):
        rec = by_no.get(up)
        rng = parse_op_range(rec.get("op", "") if rec else "")
        if not rng and fallback_hours:
            base = re.sub(r"(CT|TC)$", "", up)
            rng = fallback_hours.get(up) or fallback_hours.get(base)
        if not rng:
            rng = (300, 1260)

        if all_have_gps:
            has_gps = 1
        else:
            base = re.sub(r"(CT|TC)$", "", up)
            in_vinbus = bool(rec and rec.get("source") == "vinbus")
            in_transerco = up in TRANSERCO_BASE_ROUTES or base in TRANSERCO_BASE_ROUTES
            has_gps = 1 if (in_vinbus or in_transerco) else 0

        out[canonical] = [rng[0], rng[1], has_gps]
    return out


def main() -> int:
    # Seed fallback hours from saved snapshot if present, else fetch Wikipedia
    wiki_hours: dict[str, tuple[int, int]] = {}
    snap = Path("/tmp/hn-wiki-hours.json")
    if snap.exists():
        raw_snap = json.loads(snap.read_text(encoding="utf-8"))
        if isinstance(raw_snap, dict):
            for k, v in raw_snap.items():
                if isinstance(v, list) and len(v) >= 2:
                    wiki_hours[k.upper()] = (int(v[0]), int(v[1]))
    try:
        fetched = fetch_wiki_hanoi_hours()
        wiki_hours.update(fetched)
    except Exception as exc:
        print(f"Note: Wikipedia fetch skipped ({exc}); using cached snapshot.", file=sys.stderr)

    hn = build_city(DATA / "hanoi-stops.json", DATA / "hanoi-routes.json", wiki_hours, all_have_gps=False)
    hcm = build_city(DATA / "hcmc-stops.json", DATA / "hcmc-routes.json", None, all_have_gps=True)

    payload = {"hn": hn, "hcm": hcm}
    OUT_PATH.write_text(json.dumps(payload, separators=(",", ":"), sort_keys=True, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {OUT_PATH.relative_to(ROOT)} ({OUT_PATH.stat().st_size} bytes)")
    print(f"  HN:   {len(hn)} routes ({sum(v[2] for v in hn.values())} with live GPS)")
    print(f"  HCMC: {len(hcm)} routes ({sum(v[2] for v in hcm.values())} with live GPS)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
