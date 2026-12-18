#!/usr/bin/env python3
"""Validate generated HCMCBus database files in data/ for completeness, integrity, and Pebble C limits."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import sys
import unicodedata
from pathlib import Path
from typing import Any


def haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    a = max(0.0, min(1.0, a))
    return 2.0 * r * math.asin(math.sqrt(a))


def check_strings_clean(obj: Any, path: str, issues: list[str]) -> None:
    if isinstance(obj, str):
        if obj != unicodedata.normalize("NFC", obj):
            issues.append(f"Non-NFC string at {path}: {obj!r}")
        if any(ord(c) < 32 or ord(c) == 127 for c in obj):
            issues.append(f"Control character at {path}: {obj!r}")
    elif isinstance(obj, list):
        for i, item in enumerate(obj):
            check_strings_clean(item, f"{path}[{i}]", issues)
    elif isinstance(obj, dict):
        for k, v in obj.items():
            check_strings_clean(k, f"{path}.{k}(key)", issues)
            check_strings_clean(v, f"{path}.{k}", issues)


def main() -> int:
    ap = argparse.ArgumentParser(description="Validate HCMCBus static database and live sample JSON files.")
    ap.add_argument("--data-dir", default="data", help="Data directory (default: data)")
    args = ap.parse_args()

    data_dir = Path(args.data_dir)
    files = {
        "stops": data_dir / "hcmc-stops.json",
        "routes": data_dir / "hcmc-routes.json",
        "route_stops": data_dir / "hcmc-route-stops.json",
        "meta": data_dir / "hcmc-meta.json",
        "sample": data_dir / "hcmc-live-sample.json",
    }

    errors: list[str] = []
    loaded: dict[str, Any] = {}

    # 1. Valid UTF-8 JSON parsing
    for key, path in files.items():
        if not path.is_file():
            errors.append(f"Missing required file: {path}")
            continue
        try:
            raw_bytes = path.read_bytes()
            loaded[key] = json.loads(raw_bytes.decode("utf-8"))
        except Exception as exc:  # noqa: BLE001
            errors.append(f"Failed parsing {path} as UTF-8 JSON: {exc}")

    if len(loaded) != len(files):
        for e in errors:
            print(f"FAIL: {e}", file=sys.stderr)
        return 1

    stops = loaded["stops"]
    routes = loaded["routes"]
    route_stops = loaded["route_stops"]
    meta = loaded["meta"]
    sample = loaded["sample"]

    # 2. SHA-256 digests & counts vs hcmc-meta.json
    for fname in ("hcmc-stops.json", "hcmc-routes.json", "hcmc-route-stops.json"):
        raw = (data_dir / fname).read_bytes()
        digest = hashlib.sha256(raw).hexdigest()
        expected_sha = meta.get("sha256", {}).get(fname)
        if digest != expected_sha:
            errors.append(f"SHA-256 mismatch for {fname}: got {digest}, meta has {expected_sha}")
        expected_bytes = meta.get("bytes", {}).get(fname)
        if expected_bytes is not None and len(raw) != expected_bytes:
            errors.append(f"Byte-size mismatch for {fname}: got {len(raw)}, meta has {expected_bytes}")

    counts = meta.get("counts", {})
    total_variants = sum(len(r.get("vars", [])) for r in routes)
    total_links = sum(len(v) for v in route_stops.values())
    if counts.get("stops") != len(stops):
        errors.append(f"counts.stops mismatch: {counts.get('stops')} != {len(stops)}")
    if counts.get("routes") != len(routes):
        errors.append(f"counts.routes mismatch: {counts.get('routes')} != {len(routes)}")
    if counts.get("variants") != total_variants:
        errors.append(f"counts.variants mismatch: {counts.get('variants')} != {total_variants}")
    if counts.get("routeStopLinks") != total_links:
        errors.append(f"counts.routeStopLinks mismatch: {counts.get('routeStopLinks')} != {total_links}")

    # 3. Minimum completeness floors
    if len(stops) < 5950:
        errors.append(f"Stops below floor (5950): {len(stops)}")
    if len(routes) < 186:
        errors.append(f"Routes below floor (186): {len(routes)}")
    if total_variants < 345:
        errors.append(f"Variants below floor (345): {total_variants}")
    if total_links < 14000:
        errors.append(f"Route-stop links below floor (14000): {total_links}")

    # 4. Schema validation for every stop tuple
    mainland = meta["bounds"]["mainland"]
    condao = meta["bounds"]["conDao"]
    prev_id = 0
    stop_by_id: dict[int, list[Any]] = {}
    for idx, s in enumerate(stops):
        if not isinstance(s, list) or len(s) != 9:
            errors.append(f"stops[{idx}] is not a 9-element tuple: {s!r}")
            continue
        sid, name, lat, lng, routes_csv, code, dir_mask, addr, street = s
        if not isinstance(sid, int) or sid <= 0 or sid > 2147483647:
            errors.append(f"stops[{idx}] invalid int32 StopId: {sid!r}")
        if sid <= prev_id:
            errors.append(f"stops[{idx}] not strictly sorted by id ({sid} <= {prev_id})")
        prev_id = sid
        if sid in stop_by_id:
            errors.append(f"Duplicate StopId: {sid}")
        stop_by_id[sid] = s
        if not isinstance(name, str) or not name.strip():
            errors.append(f"stops[{idx}] (id={sid}) empty name")
        if not isinstance(lat, (int, float)) or not isinstance(lng, (int, float)) or not (math.isfinite(lat) and math.isfinite(lng)):
            errors.append(f"stops[{idx}] (id={sid}) non-finite coords: {lat}, {lng}")
        elif lat == 0 or lng == 0:
            errors.append(f"stops[{idx}] (id={sid}) zero coords")
        else:
            in_main = mainland["minLat"] <= lat <= mainland["maxLat"] and mainland["minLng"] <= lng <= mainland["maxLng"]
            in_cd = condao["minLat"] <= lat <= condao["maxLat"] and condao["minLng"] <= lng <= condao["maxLng"]
            if not (in_main or in_cd):
                errors.append(f"stops[{idx}] (id={sid}) out of HCMC bounds: ({lat}, {lng})")
        if not isinstance(routes_csv, str) or not routes_csv.strip():
            errors.append(f"stops[{idx}] (id={sid}) empty routesCsv")
        if dir_mask not in (1, 2, 3):
            errors.append(f"stops[{idx}] (id={sid}) invalid dirMask: {dir_mask!r}")
        if not all(isinstance(x, str) for x in (code, addr, street)):
            errors.append(f"stops[{idx}] (id={sid}) code/addr/street must be strings")
        elif "VB:" in code and not re.match(r"^(?:[^|]+\|)?VB:\d+(?:,\d+)*$", code):
            errors.append(f"stops[{idx}] (id={sid}) malformed VB alias code: {code!r}")

    # 5. Zero NFD / zero control chars across all strings
    string_issues: list[str] = []
    check_strings_clean(stops, "hcmc-stops", string_issues)
    check_strings_clean(routes, "hcmc-routes", string_issues)
    check_strings_clean(meta, "hcmc-meta", string_issues)
    check_strings_clean(route_stops, "hcmc-route-stops", string_issues)
    check_strings_clean(sample, "hcmc-live-sample", string_issues)
    if string_issues:
        errors.extend(string_issues[:15])
        if len(string_issues) > 15:
            errors.append(f"... and {len(string_issues) - 15} more Unicode/control-char issues")

    # 6. 100% referential integrity & 7. Pebble C routeNo length <= 9 UTF-8 bytes
    valid_route_nos: set[str] = set()
    variant_keys: set[str] = set()
    route_by_no: dict[str, dict[str, Any]] = {}
    for r in routes:
        rno = r.get("no", "")
        if not rno:
            errors.append(f"Route id={r.get('id')} has empty routeNo")
        if len(rno.encode("utf-8")) > 9:
            errors.append(f"RouteNo exceeds 9 UTF-8 bytes (char route[10]): {rno!r}")
        valid_route_nos.add(rno)
        route_by_no[rno] = r
        for v in r.get("vars", []):
            variant_keys.add(f"{r['id']}:{v['id']}")

    for s in stops:
        for rno in [x.strip() for x in s[4].split(",") if x.strip()]:
            if rno not in valid_route_nos:
                errors.append(f"Stop {s[0]} references unknown route {rno!r}")

    for k, seq in route_stops.items():
        if k not in variant_keys:
            errors.append(f"hcmc-route-stops key {k!r} missing from hcmc-routes.json")
        if not isinstance(seq, list) or len(seq) == 0:
            errors.append(f"hcmc-route-stops[{k!r}] is empty")
        for sid in seq:
            if sid not in stop_by_id:
                errors.append(f"hcmc-route-stops[{k!r}] references missing stopId {sid}")

    for vk in sorted(variant_keys):
        if vk not in route_stops or len(route_stops[vk]) == 0:
            errors.append(f"Variant {vk!r} has missing or empty stop sequence in hcmc-route-stops.json")

    # 8. Spot checks on cleaned/disambiguated edge cases
    for dirty_id in (8391, 8412, 8659):
        st = stop_by_id.get(dirty_id)
        if not st or "\t" in st[1] or "\t" in st[8]:
            errors.append(f"Dirty stop {dirty_id} was not properly cleaned: {st!r}")
    if stop_by_id.get(8412, [None, ""])[1] != "Phố Thương mại - Đồng Khởi":
        errors.append(f"Stop 8412 unexpected name: {stop_by_id.get(8412)!r}")
    if not stop_by_id.get(90, [None, ""])[1].startswith("Nhà sách Minh Khai"):
        errors.append(f"Stop 90 unexpected name: {stop_by_id.get(90)!r}")
    if stop_by_id.get(7803, [None, ""])[1] != "↔ Ba Son":
        errors.append(f"Stop 7803 expected '↔ Ba Son', got {stop_by_id.get(7803)!r}")
    if stop_by_id.get(1094, [None, ""])[1] != "Ba Son · 2":
        errors.append(f"Stop 1094 expected 'Ba Son · 2', got {stop_by_id.get(1094)!r}")
    if stop_by_id.get(898, [None, ""])[1] == stop_by_id.get(1013, [None, ""])[1]:
        errors.append(f"Stops 898 & 1013 were not disambiguated: {stop_by_id.get(898)!r}")
    if stop_by_id.get(7003, [None, ""])[1] != "Ga Bến Thành":
        errors.append(f"Stop 7003 expected 'Ga Bến Thành' (no redundant suffix), got {stop_by_id.get(7003)!r}")

    ham_nghi = [s for s in stops if s[1].startswith("Trạm Trung chuyển trên đường Hàm Nghi")]
    if len(ham_nghi) != 16 or len({s[1] for s in ham_nghi}) != 16:
        errors.append(f"Hàm Nghi hub disambiguation failed: count={len(ham_nghi)}, unique={len({s[1] for s in ham_nghi})}")

    r152 = route_by_no.get("152")
    if not r152 or "Bến Thành" not in r152["name"]:
        errors.append(f"Route 152 missing or not NFC: {r152!r}")
    else:
        v_map = {v["id"]: v for v in r152["vars"]}
        if 73 not in v_map or not v_map[73]["out"] or v_map[73]["short"] != "Sân bay Tân Sơn Nhất":
            errors.append(f"Route 152 var 73 mismatch: {v_map.get(73)!r}")
        if 74 not in v_map or v_map[74]["out"] or v_map[74]["short"] != "Khu dân cư Trung Sơn":
            errors.append(f"Route 152 var 74 mismatch: {v_map.get(74)!r}")

    # 8b. VinBus integration checks
    if "10010" in route_by_no:
        errors.append("Test stub route '10010' must be excluded from hcmc-routes.json")
    for vrno in ("62-6", "164", "GIH1", "TGC1", "TIA"):
        vr = route_by_no.get(vrno)
        if not vr:
            errors.append(f"Missing VinBus integrated route: {vrno!r}")
        elif not vr.get("vars") or not any(f"{vr['id']}:{v['id']}" in route_stops for v in vr["vars"]):
            errors.append(f"VinBus route {vrno!r} missing variant stop sequence")

    for tia_id in (139836, 139837, 139838):
        st = stop_by_id.get(tia_id)
        if not st:
            errors.append(f"Missing TIA airport shuttle stop {tia_id}")
        else:
            if st[5] != "VB-INT" or st[0] < 100000:
                errors.append(f"TIA stop {tia_id} expected code VB-INT and id>=100000, got {st!r}")
            if st[1].endswith(".") or "TIA" not in st[4]:
                errors.append(f"TIA stop {tia_id} malformed name/routes: {st!r}")

    for vb_check in ("D4", "180", "179", "MRT1", "SWB1"):
        r_obj = route_by_no.get(vb_check)
        if not r_obj or not isinstance(r_obj.get("vbId"), int):
            errors.append(f"Route {vb_check!r} missing vbId annotation: {r_obj!r}")
    if route_by_no.get("MRT1", {}).get("vbNo") != "MRT01":
        errors.append(f"MRT1 missing vbNo='MRT01': {route_by_no.get('MRT1')!r}")
    if route_by_no.get("SWB1", {}).get("vbNo") != "Water Bus 01":
        errors.append(f"SWB1 missing vbNo='Water Bus 01': {route_by_no.get('SWB1')!r}")

    vb_meta = meta.get("vinbus", {})
    if (
        vb_meta.get("region") != "hcm"
        or vb_meta.get("livePrimary") is not True
        or sorted(vb_meta.get("addedRoutes", [])) != ["164", "62-6", "GIH1", "TGC1", "TIA"]
        or vb_meta.get("addedStops", 0) < 55
    ):
        errors.append(f"Invalid vinbus metadata in hcmc-meta.json: {vb_meta!r}")

    # 9. Haversine nearest-stop checks across 10 real HCMC + expanded-city coordinates
    probes = [
        ("Chợ Bến Thành", 10.7725, 106.6980, 300.0),
        ("KTX Trần Hưng Đạo", 10.7671, 106.6948, 300.0),
        ("ĐH Bách Khoa", 10.7721, 106.6579, 300.0),
        ("BX Chợ Lớn", 10.7514, 106.6512, 300.0),
        ("Sân bay Tân Sơn Nhất", 10.8150, 106.6635, 300.0),
        ("Suối Tiên", 10.8659, 106.8027, 300.0),
        ("Thủ Dầu Một", 10.9804, 106.6519, 300.0),
        ("Côn Đảo", 8.6862, 106.6087, 300.0),
        ("TSN Terminal T3", 10.8111, 106.6533, 50.0),
        ("The Global City", 10.7984, 106.7728, 50.0),
    ]
    probe_results: list[str] = []
    for label, plat, plng, max_dist_m in probes:
        best_dist = float("inf")
        best_stop = None
        for s in stops:
            d = haversine_meters(plat, plng, s[2], s[3])
            if d < best_dist:
                best_dist = d
                best_stop = s
        if best_dist > max_dist_m or best_stop is None:
            errors.append(f"Probe '{label}' ({plat}, {plng}) found no stop within {max_dist_m:.0f}m (nearest={best_dist:.1f}m)")
        else:
            probe_results.append(f"  {label:22s} -> {best_dist:5.1f}m  [{best_stop[0]}] {best_stop[1]} ({best_stop[4]})")

    if errors:
        print(f"VALIDATION FAILED ({len(errors)} errors):", file=sys.stderr)
        for err in errors:
            print(f"  FAIL: {err}", file=sys.stderr)
        return 1

    print(
        f"PASS: HCMCBus database validated successfully!\n"
        f"  Stops:       {len(stops)} ({counts['mainlandStops']} mainland, {counts['conDaoStops']} Con Dao, "
        f"{counts['disambiguatedStops']} disambiguated)\n"
        f"  Routes:      {len(routes)} ({total_variants} variants, {total_links} route-stop links)\n"
        f"  SHA-256:     stops={meta['sha256']['hcmc-stops.json'][:12]}... "
        f"routes={meta['sha256']['hcmc-routes.json'][:12]}... "
        f"links={meta['sha256']['hcmc-route-stops.json'][:12]}...\n"
        f"  Edge checks: NFC=OK, CtrlChars=0, Int32StopIDs=OK, RouteNoBytes<=9=OK, "
        f"HamNghiHub=16/16, Route152Vars=73/74\n"
        f"  Nearest-stop probes (<= 300m):"
    )
    for line in probe_results:
        print(line)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
