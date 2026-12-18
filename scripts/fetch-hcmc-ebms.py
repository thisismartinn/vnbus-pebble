#!/usr/bin/env python3
"""Fetch and normalize official Ho Chi Minh City bus data from EBMS (buyttphcm.com.vn).

Live mode (default, intended to run from Vietnam or an unblocked IP):
    python3 scripts/fetch-hcmc-ebms.py --out-dir data

Offline snapshot mode (bootstrapping from an EBMS static dataset JSON / JSON.GZ):
    python3 scripts/fetch-hcmc-ebms.py --from-snapshot /path/to/ebms_snapshot.json.gz --out-dir data

Outputs:
    data/hcmc-stops.json       Compact 9-tuple stop catalog compatible with HanoiBus
    data/hcmc-routes.json      Normalized HCMC route & variant metadata
    data/hcmc-route-stops.json Ordered stop sequences per (routeId:varId)
    data/hcmc-meta.json        Provenance, counts, bounds, endpoints, and SHA-256 checksums
"""

from __future__ import annotations

import argparse
import datetime as dt
import gzip
import hashlib
import json
import math
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.request
from collections import defaultdict
from pathlib import Path
from typing import Any

EBMS_BASE = "https://apicms.ebms.vn"
PORTAL_URL = "https://buyttphcm.com.vn/Route"

EBMS_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    ),
    "Referer": "https://buyttphcm.com.vn/",
    "Origin": "https://buyttphcm.com.vn",
    "Accept": "application/json",
}

EBMS_ENDPOINTS = {
    "base": EBMS_BASE,
    "getAllRoutes": f"{EBMS_BASE}/businfo/getallroute",
    "getRouteById": f"{EBMS_BASE}/businfo/getroutebyid/{{routeId}}",
    "getVarsByRoute": f"{EBMS_BASE}/businfo/getvarsbyroute/{{routeId}}",
    "getStopsByVar": f"{EBMS_BASE}/businfo/getstopsbyvar/{{routeId}}/{{varId}}",
    "getStopsInBounds": f"{EBMS_BASE}/businfo/getstopsinbounds/{{minLng}}/{{minLat}}/{{maxLng}}/{{maxLat}}",
    "predictByStopId": f"{EBMS_BASE}/prediction/predictbystopid/{{stopId}}",
    "predictByStopCode": f"{EBMS_BASE}/prediction/predictbystopcode/{{stopCode}}",
    "predictNextStops": f"{EBMS_BASE}/prediction/{{routeId}}/{{varId}}/{{stopId}}/predictnextstops/{{limit}}",
}

MAINLAND_FILTER = {"minLat": 10.20, "maxLat": 11.70, "minLng": 105.90, "maxLng": 107.75}
CON_DAO_FILTER = {"minLat": 8.55, "maxLat": 8.85, "minLng": 106.45, "maxLng": 106.80}

# Runtime / app validation bounds documented in hcmc-meta.json
MAINLAND_META_BOUNDS = {"minLat": 10.30, "maxLat": 11.60, "minLng": 106.00, "maxLng": 107.65}
CON_DAO_META_BOUNDS = {"minLat": 8.60, "maxLat": 8.80, "minLng": 106.50, "maxLng": 106.75}


class CloudflareWafError(RuntimeError):
    """Raised when apicms.ebms.vn returns a Cloudflare WAF 403 challenge/block page."""


def clean_text(value: Any, field: str = "name") -> str:
    """Normalize Unicode to NFC, fix Excel tab-paste artifacts, and strip control chars."""
    if value is None:
        return ""
    s = unicodedata.normalize("NFC", str(value))
    if "\t" in s:
        parts = [p.strip() for p in s.split("\t") if p.strip()]
        if field == "street":
            s = parts[-1] if parts else ""
        elif parts and re.match(r"^[A-Z]{2,4}-\d+$", parts[0]) and len(parts) > 1:
            s = parts[1]
        else:
            s = parts[0] if parts else ""
    s = re.sub(r"[\x00-\x1f\x7f]+", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    a = max(0.0, min(1.0, a))
    return 2.0 * r * math.asin(math.sqrt(a))


def is_valid_coord(lat: Any, lng: Any) -> tuple[bool, str]:
    try:
        la = float(lat)
        ln = float(lng)
    except (TypeError, ValueError):
        return False, ""
    if not (math.isfinite(la) and math.isfinite(ln)) or (la == 0.0 and ln == 0.0):
        return False, ""
    if (
        MAINLAND_FILTER["minLat"] <= la <= MAINLAND_FILTER["maxLat"]
        and MAINLAND_FILTER["minLng"] <= ln <= MAINLAND_FILTER["maxLng"]
    ):
        return True, "mainland"
    if (
        CON_DAO_FILTER["minLat"] <= la <= CON_DAO_FILTER["maxLat"]
        and CON_DAO_FILTER["minLng"] <= ln <= CON_DAO_FILTER["maxLng"]
    ):
        return True, "condao"
    return False, ""


def parse_routes_field(raw_routes: Any) -> list[str]:
    if not raw_routes:
        return []
    if isinstance(raw_routes, str):
        items = [clean_text(x, "route") for x in raw_routes.split(",")]
    elif isinstance(raw_routes, (list, tuple, set)):
        items = [clean_text(x, "route") for x in raw_routes]
    else:
        items = []
    return sorted({x for x in items if x})


def first_present(obj: dict[str, Any], *keys: str, default: Any = None) -> Any:
    for k in keys:
        if k in obj and obj[k] is not None:
            return obj[k]
    return default


def http_get_json(path: str, timeout: float = 20.0, retries: int = 3) -> Any:
    url = f"{EBMS_BASE}{path}"
    last_err: Exception | None = None
    for attempt in range(retries):
        req = urllib.request.Request(url, headers=EBMS_HEADERS, method="GET")
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                body = resp.read().decode("utf-8", errors="replace").strip()
                return json.loads(body) if body else None
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", errors="replace")
            if exc.code == 403 and ("cloudflare" in body.lower() or "attention required" in body.lower()):
                raise CloudflareWafError(
                    f"HTTP 403 from Cloudflare WAF when requesting {url}. "
                    "apicms.ebms.vn blocks non-Vietnam/datacenter IPs; run this script from Vietnam "
                    "or pass --from-snapshot <path.json|path.json.gz>."
                ) from exc
            last_err = exc
        except Exception as exc:  # noqa: BLE001
            last_err = exc
        if attempt + 1 < retries:
            time.sleep(0.8 * (attempt + 1))
    raise RuntimeError(f"GET {url} failed after {retries} attempts: {last_err}")


def fetch_live_raw(delay: float, max_route_id: int) -> dict[str, Any]:
    """Crawl live routes, variants, stops, and cross-references from apicms.ebms.vn."""
    print(f"Fetching live HCMC transit catalog from {EBMS_BASE} ...")
    route_stubs = http_get_json("/businfo/getallroute", timeout=25.0)
    route_ids: list[int] = []
    if isinstance(route_stubs, list) and route_stubs:
        for item in route_stubs:
            if isinstance(item, dict):
                rid = first_present(item, "RouteId", "routeId", "id")
                if rid is not None:
                    route_ids.append(int(rid))
        route_ids = sorted(set(route_ids))
    else:
        print(f"getallroute returned empty; scanning RouteId 1..{max_route_id} ...")
        misses = 0
        for rid in range(1, max_route_id + 1):
            info = http_get_json(f"/businfo/getroutebyid/{rid}", timeout=15.0, retries=2)
            if isinstance(info, dict) and first_present(info, "RouteId", "routeId", "id"):
                route_ids.append(rid)
                misses = 0
            else:
                misses += 1
                if misses >= 150:
                    break
            if delay > 0:
                time.sleep(delay)

    if not route_ids:
        raise RuntimeError("No routes returned by apicms.ebms.vn")

    print(f"Discovered {len(route_ids)} routes; downloading metadata, variants, and ordered stops ...")
    stops_by_id: dict[int, dict[str, Any]] = {}

    # Seed stops from wide bounding box covering mainland HCMC + Con Dao
    try:
        bbox_stops = http_get_json("/businfo/getstopsinbounds/106.00/8.60/107.65/11.60", timeout=60.0)
        if isinstance(bbox_stops, list):
            for s in bbox_stops:
                if isinstance(s, dict):
                    sid = first_present(s, "StopId", "id")
                    if sid is not None:
                        stops_by_id[int(sid)] = dict(s)
            print(f"Seeded {len(stops_by_id)} stops from getstopsinbounds")
    except CloudflareWafError:
        raise
    except Exception as exc:  # noqa: BLE001
        print(f"Warning: getstopsinbounds failed ({exc}); continuing with per-variant stops.")

    routes: list[dict[str, Any]] = []
    variants: list[dict[str, Any]] = []
    cross_refs: list[dict[str, Any]] = []

    for idx, rid in enumerate(route_ids, start=1):
        r_detail = http_get_json(f"/businfo/getroutebyid/{rid}", timeout=20.0)
        if not isinstance(r_detail, dict) or not first_present(r_detail, "RouteId", "routeId", "id"):
            continue
        routes.append(r_detail)
        rno = clean_text(first_present(r_detail, "RouteNo", "routeNo", "no", default=""), "route")

        vars_raw = http_get_json(f"/businfo/getvarsbyroute/{rid}", timeout=20.0)
        if isinstance(vars_raw, list):
            for v in vars_raw:
                if not isinstance(v, dict):
                    continue
                vid = first_present(v, "RouteVarId", "varId", "id")
                if vid is None:
                    continue
                variants.append(v)
                stops_raw = http_get_json(f"/businfo/getstopsbyvar/{rid}/{int(vid)}", timeout=20.0)
                if isinstance(stops_raw, list):
                    for order_idx, st in enumerate(stops_raw):
                        if not isinstance(st, dict):
                            continue
                        sid = first_present(st, "StopId", "id")
                        if sid is None:
                            continue
                        sid_int = int(sid)
                        existing = stops_by_id.get(sid_int)
                        if existing is None:
                            entry = dict(st)
                            entry["_routes_set"] = set(parse_routes_field(first_present(st, "Routes", "routes")))
                            if rno:
                                entry["_routes_set"].add(rno)
                            stops_by_id[sid_int] = entry
                        else:
                            rset = existing.setdefault(
                                "_routes_set",
                                set(parse_routes_field(first_present(existing, "Routes", "routes"))),
                            )
                            rset.update(parse_routes_field(first_present(st, "Routes", "routes")))
                            if rno:
                                rset.add(rno)
                        cross_refs.append(
                            {
                                "routeId": int(rid),
                                "varId": int(vid),
                                "stopId": sid_int,
                                "orderIndex": order_idx,
                            }
                        )
                if delay > 0:
                    time.sleep(delay)
        if idx % 25 == 0 or idx == len(route_ids):
            print(f"  crawled {idx}/{len(route_ids)} routes ({len(stops_by_id)} stops so far)")
        if delay > 0:
            time.sleep(delay)

    stops_out: list[dict[str, Any]] = []
    for sid_int, st in sorted(stops_by_id.items()):
        rset = st.pop("_routes_set", None)
        if rset is not None:
            st["routes"] = sorted(rset)
        stops_out.append(st)

    now_iso = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    today_tag = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d-%H%M")
    return {
        "datasetVersion": f"ebms-{today_tag}",
        "upstreamSnapshotAt": now_iso,
        "routes": routes,
        "variants": variants,
        "stops": stops_out,
        "crossRefs": cross_refs,
    }


def load_snapshot_raw(snapshot_path: Path) -> dict[str, Any]:
    if not snapshot_path.is_file():
        raise FileNotFoundError(f"Snapshot file not found: {snapshot_path}")
    if snapshot_path.name.endswith(".gz"):
        with gzip.open(snapshot_path, "rt", encoding="utf-8") as fh:
            doc = json.load(fh)
    else:
        with snapshot_path.open("r", encoding="utf-8") as fh:
            doc = json.load(fh)

    ts_raw = doc.get("datasetCreatedAt")
    snapshot_iso = ""
    if isinstance(ts_raw, (int, float)) and ts_raw > 0:
        sec = ts_raw / 1000.0 if ts_raw > 1e11 else float(ts_raw)
        snapshot_iso = dt.datetime.fromtimestamp(sec, dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    elif isinstance(ts_raw, str) and ts_raw.strip():
        snapshot_iso = ts_raw.strip()

    return {
        "datasetVersion": str(doc.get("datasetVersion") or f"snapshot-{snapshot_path.stem}"),
        "upstreamSnapshotAt": snapshot_iso or dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "routes": doc.get("routes") or [],
        "variants": doc.get("variants") or [],
        "stops": doc.get("stops") or [],
        "crossRefs": doc.get("crossRefs") or [],
    }


def extract_short_addr_hint(addr: str, raw_name: str) -> str:
    if not addr or addr.lower() == raw_name.lower():
        return ""
    a = re.sub(r"\s*\([^)]*\)", "", addr).strip()
    if not a or a.lower() == raw_name.lower():
        return ""
    if re.match(r"^(?:đối\s+diện|đd)\b", a, re.IGNORECASE):
        return "↔"
    m_hn = re.match(r"^Hàm\s+[Nn]ghi\s+(\d+[A-Z]?)\b", a)
    if m_hn:
        return m_hn.group(1)
    a_clean = re.sub(r"^(?:số\s+nhà|số)\s+", "", a, flags=re.IGNORECASE).strip()
    m_num = re.match(
        r"^((?:Kế\s+|Trụ\s+điện\s+)?[A-Z]?\d+[A-Z0-9/\-]*(?:\s*Bis)?)\b",
        a_clean,
        re.IGNORECASE,
    )
    if m_num and len(m_num.group(1)) <= 12:
        hint = m_num.group(1).strip()
    elif 1 <= len(a_clean) <= 18:
        hint = a_clean
    else:
        return ""
    if not hint or hint.lower() in raw_name.lower():
        return ""
    return hint


def normalize_dataset(raw: dict[str, Any], dataset_version_override: str | None = None) -> dict[str, Any]:
    # 1. Normalize routes & variants
    routes_map: dict[int, dict[str, Any]] = {}
    for r in raw["routes"]:
        rid_val = first_present(r, "id", "RouteId", "routeId")
        if rid_val is None:
            continue
        rid = int(rid_val)
        rno = clean_text(first_present(r, "no", "routeNo", "RouteNo", default=""), "route")
        rname = clean_text(first_present(r, "name", "RouteName", "routeName", default=""), "name")
        rtype = clean_text(first_present(r, "type", "Type", default=""), "name")
        op = clean_text(first_present(r, "op", "operationTime", "OperationTime", default=""), "name")
        headway = clean_text(first_present(r, "headway", "Headway", default=""), "name")
        dist_raw = first_present(r, "dist", "distanceMeters", "Distance", default=0)
        dist_m = int(round(float(dist_raw))) if dist_raw is not None else 0
        routes_map[rid] = {
            "id": rid,
            "no": rno,
            "name": rname,
            "type": rtype,
            "op": op,
            "headway": headway,
            "dist": dist_m,
            "outDest": "",
            "inDest": "",
            "vars": [],
        }

    vars_by_route: dict[int, list[dict[str, Any]]] = defaultdict(list)
    var_dir_lookup: dict[tuple[int, int], int] = {}
    seen_vars: set[tuple[int, int]] = set()
    for v in raw["variants"]:
        rid_val = first_present(v, "routeId", "RouteId")
        vid_val = first_present(v, "id", "RouteVarId", "varId")
        if rid_val is None or vid_val is None:
            continue
        rid = int(rid_val)
        vid = int(vid_val)
        if rid not in routes_map or (rid, vid) in seen_vars:
            continue
        seen_vars.add((rid, vid))
        is_out = bool(first_present(v, "out", "isOutbound", "Outbound", default=True))
        start_s = clean_text(first_present(v, "start", "startStop", "StartStop", default=""), "name")
        end_s = clean_text(first_present(v, "end", "endStop", "EndStop", default=""), "name")
        short_s = clean_text(
            first_present(v, "short", "shortName", "RouteVarShortName", default=""),
            "name",
        )
        v_dist_raw = first_present(v, "dist", "distanceMeters", "Distance", default=0)
        v_min_raw = first_present(v, "min", "runningTimeMinutes", "RunningTime", default=0)
        v_entry = {
            "id": vid,
            "out": is_out,
            "start": start_s,
            "end": end_s,
            "short": short_s,
            "dist": int(round(float(v_dist_raw))) if v_dist_raw is not None else 0,
            "min": int(round(float(v_min_raw))) if v_min_raw is not None else 0,
        }
        vars_by_route[rid].append(v_entry)
        var_dir_lookup[(rid, vid)] = 1 if is_out else 2

    routes_out: list[dict[str, Any]] = []
    for rid in sorted(routes_map):
        rec = routes_map[rid]
        vs = sorted(vars_by_route.get(rid, []), key=lambda x: x["id"])
        out_v = next((v for v in vs if v["out"]), vs[0] if vs else None)
        in_v = next((v for v in vs if not v["out"]), None)
        rec["outDest"] = (out_v["short"] or out_v["end"]) if out_v else ""
        rec["inDest"] = (in_v["short"] or in_v["end"]) if in_v else ""
        rec["vars"] = vs
        routes_out.append(rec)

    # 2. Aggregate per-stop direction masks and route sets from crossRefs
    stop_dir_mask: dict[int, int] = defaultdict(int)
    stop_xref_routes: dict[int, set[str]] = defaultdict(set)
    for xr in raw["crossRefs"]:
        rid_val = first_present(xr, "routeId", "RouteId")
        vid_val = first_present(xr, "varId", "RouteVarId", "id")
        sid_val = first_present(xr, "stopId", "StopId")
        if rid_val is None or vid_val is None or sid_val is None:
            continue
        rid = int(rid_val)
        vid = int(vid_val)
        sid = int(sid_val)
        d = var_dir_lookup.get((rid, vid), 0)
        if d:
            stop_dir_mask[sid] |= d
        if rid in routes_map and routes_map[rid]["no"]:
            stop_xref_routes[sid].add(routes_map[rid]["no"])

    # 3. Clean & filter stops
    valid_stops: list[dict[str, Any]] = []
    raw_dropped = 0
    zones_set: set[str] = set()
    mainland_count = 0
    condao_count = 0

    for st in raw["stops"]:
        sid_val = first_present(st, "id", "StopId")
        if sid_val is None:
            raw_dropped += 1
            continue
        sid = int(sid_val)
        lat = first_present(st, "lat", "Lat")
        lng = first_present(st, "lng", "Lng")
        coord_ok, region = is_valid_coord(lat, lng)
        if not coord_ok:
            raw_dropped += 1
            continue

        routes_set = set(parse_routes_field(first_present(st, "routes", "Routes")))
        routes_set.update(stop_xref_routes.get(sid, set()))
        if not routes_set:
            raw_dropped += 1
            continue

        raw_name = clean_text(first_present(st, "name", "Name", default=""), "name")
        if not raw_name:
            raw_dropped += 1
            continue

        addr = clean_text(first_present(st, "addressNo", "AddressNo", "addr", default=""), "addr")
        street = clean_text(first_present(st, "street", "Street", default=""), "street")
        code = clean_text(first_present(st, "code", "Code", default=""), "code")
        zone = clean_text(first_present(st, "zone", "Zone", default=""), "zone")

        if addr.lower() == raw_name.lower():
            addr = ""
        if street.lower() == raw_name.lower():
            street = ""
        if zone:
            zones_set.add(zone)

        if region == "mainland":
            mainland_count += 1
        else:
            condao_count += 1

        valid_stops.append(
            {
                "id": sid,
                "raw_name": raw_name,
                "display_name": raw_name,
                "lat": round(float(lat), 6),
                "lng": round(float(lng), 6),
                "routes_csv": ",".join(sorted(routes_set)),
                "code": code,
                "dir_mask": stop_dir_mask.get(sid, 0) or 3,
                "addr": addr,
                "street": street,
                "region": region,
            }
        )

    valid_stops.sort(key=lambda s: s["id"])
    valid_stop_ids = {s["id"] for s in valid_stops}

    # 4. Spatial same-name stop disambiguation (within 250m)
    by_lower_name: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for s in valid_stops:
        by_lower_name[s["raw_name"].lower()].append(s)

    needs_disambig: set[int] = set()
    nearby_peers: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for grp in by_lower_name.values():
        if len(grp) < 2:
            continue
        for i in range(len(grp)):
            for j in range(i + 1, len(grp)):
                if haversine_meters(grp[i]["lat"], grp[i]["lng"], grp[j]["lat"], grp[j]["lng"]) < 250.0:
                    needs_disambig.add(grp[i]["id"])
                    needs_disambig.add(grp[j]["id"])
                    nearby_peers[grp[i]["id"]].append(grp[j])
                    nearby_peers[grp[j]["id"]].append(grp[i])

    for s in valid_stops:
        if s["id"] not in needs_disambig:
            continue
        raw_name = s["raw_name"]
        hint = extract_short_addr_hint(s["addr"], raw_name)
        if hint == "↔":
            if not re.match(r"^(?:↔|Đối\s+diện)\b", raw_name, re.IGNORECASE):
                s["display_name"] = f"↔ {raw_name}"
        elif hint:
            s["display_name"] = f"{raw_name} · {hint}"

    # Second pass: if a disambiguated group still collides within 250m, append street when distinct
    for s in valid_stops:
        if s["id"] not in needs_disambig:
            continue
        peers = nearby_peers.get(s["id"], [])
        cur_low = s["display_name"].lower()
        still_collides = any(p["display_name"].lower() == cur_low for p in peers)
        if still_collides and s["street"] and s["street"].lower() not in s["raw_name"].lower():
            if s["street"].lower() not in cur_low:
                s["display_name"] = f"{s['display_name']} · {s['street']}"

    disambiguated_count = sum(1 for s in valid_stops if s["display_name"] != s["raw_name"])

    stops_tuples = [
        [
            s["id"],
            s["display_name"],
            s["lat"],
            s["lng"],
            s["routes_csv"],
            s["code"],
            s["dir_mask"],
            s["addr"],
            s["street"],
        ]
        for s in valid_stops
    ]

    # 5. Build ordered route-stops mapping (routeId:varId -> [stopId, ...])
    grouped_xrefs: dict[tuple[int, int], list[tuple[int, int]]] = defaultdict(list)
    for xr in raw["crossRefs"]:
        rid_val = first_present(xr, "routeId", "RouteId")
        vid_val = first_present(xr, "varId", "RouteVarId", "id")
        sid_val = first_present(xr, "stopId", "StopId")
        ord_val = first_present(xr, "orderIndex", "OrderIndex", default=0)
        if rid_val is None or vid_val is None or sid_val is None:
            continue
        rid = int(rid_val)
        vid = int(vid_val)
        sid = int(sid_val)
        if (rid, vid) not in var_dir_lookup or sid not in valid_stop_ids:
            continue
        grouped_xrefs[(rid, vid)].append((int(ord_val), sid))

    route_stops_out: dict[str, list[int]] = {}
    total_links = 0
    for rid, vid in sorted(grouped_xrefs):
        seq = [sid for _, sid in sorted(grouped_xrefs[(rid, vid)], key=lambda t: t[0])]
        route_stops_out[f"{rid}:{vid}"] = seq
        total_links += len(seq)

    mainland_stops = [s for s in valid_stops if s["region"] == "mainland"]
    condao_stops = [s for s in valid_stops if s["region"] == "condao"]

    actual_mainland = {
        "minLat": min(s["lat"] for s in mainland_stops) if mainland_stops else 0.0,
        "maxLat": max(s["lat"] for s in mainland_stops) if mainland_stops else 0.0,
        "minLng": min(s["lng"] for s in mainland_stops) if mainland_stops else 0.0,
        "maxLng": max(s["lng"] for s in mainland_stops) if mainland_stops else 0.0,
    }
    actual_condao = {
        "minLat": min(s["lat"] for s in condao_stops) if condao_stops else 0.0,
        "maxLat": max(s["lat"] for s in condao_stops) if condao_stops else 0.0,
        "minLng": min(s["lng"] for s in condao_stops) if condao_stops else 0.0,
        "maxLng": max(s["lng"] for s in condao_stops) if condao_stops else 0.0,
    }

    dataset_version = dataset_version_override or raw["datasetVersion"]
    generated_at = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    meta = {
        "schemaVersion": "1.0",
        "city": "HCMC",
        "datasetVersion": dataset_version,
        "source": EBMS_BASE,
        "sourcePortal": PORTAL_URL,
        "upstreamSnapshotAt": raw["upstreamSnapshotAt"],
        "generatedAt": generated_at,
        "stopsTupleSchema": ["id", "name", "lat", "lng", "routes", "code", "dirMask", "addr", "street"],
        "counts": {
            "stops": len(stops_tuples),
            "rawStopsDropped": raw_dropped,
            "routes": len(routes_out),
            "variants": sum(len(r["vars"]) for r in routes_out),
            "routeStopLinks": total_links,
            "disambiguatedStops": disambiguated_count,
            "mainlandStops": mainland_count,
            "conDaoStops": condao_count,
            "zonesCount": len(zones_set),
        },
        "bounds": {
            "mainland": MAINLAND_META_BOUNDS,
            "conDao": CON_DAO_META_BOUNDS,
            "actualMainland": actual_mainland,
            "actualConDao": actual_condao,
        },
        "ebmsEndpoints": EBMS_ENDPOINTS,
    }

    return {
        "stops": stops_tuples,
        "routes": routes_out,
        "route_stops": route_stops_out,
        "meta": meta,
    }


def atomic_write_bytes(path: Path, payload: bytes) -> str:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.parent / f".tmp-{path.name}-{os.getpid()}"
    with tmp_path.open("wb") as fh:
        fh.write(payload)
    os.replace(tmp_path, path)
    return hashlib.sha256(payload).hexdigest()


def write_outputs(result: dict[str, Any], out_dir: Path) -> None:
    stops_bytes = json.dumps(result["stops"], ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    routes_bytes = json.dumps(result["routes"], ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    rstop_bytes = json.dumps(result["route_stops"], ensure_ascii=False, separators=(",", ":")).encode("utf-8")

    stops_path = out_dir / "hcmc-stops.json"
    routes_path = out_dir / "hcmc-routes.json"
    rstop_path = out_dir / "hcmc-route-stops.json"
    meta_path = out_dir / "hcmc-meta.json"

    sha_map = {
        "hcmc-stops.json": atomic_write_bytes(stops_path, stops_bytes),
        "hcmc-routes.json": atomic_write_bytes(routes_path, routes_bytes),
        "hcmc-route-stops.json": atomic_write_bytes(rstop_path, rstop_bytes),
    }
    bytes_map = {
        "hcmc-stops.json": len(stops_bytes),
        "hcmc-routes.json": len(routes_bytes),
        "hcmc-route-stops.json": len(rstop_bytes),
    }

    meta = result["meta"]
    meta["sha256"] = sha_map
    meta["bytes"] = bytes_map
    meta_bytes = (json.dumps(meta, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    atomic_write_bytes(meta_path, meta_bytes)

    c = meta["counts"]
    print(
        f"Wrote HCMC database to {out_dir}/:\n"
        f"  hcmc-stops.json       {c['stops']} stops ({bytes_map['hcmc-stops.json']:,} B, "
        f"{c['disambiguatedStops']} disambiguated, {c['rawStopsDropped']} dropped)\n"
        f"  hcmc-routes.json      {c['routes']} routes / {c['variants']} variants "
        f"({bytes_map['hcmc-routes.json']:,} B)\n"
        f"  hcmc-route-stops.json {len(result['route_stops'])} sequences / {c['routeStopLinks']} links "
        f"({bytes_map['hcmc-route-stops.json']:,} B)\n"
        f"  hcmc-meta.json        manifest & SHA-256 checksums ({len(meta_bytes):,} B)"
    )


def main() -> int:
    ap = argparse.ArgumentParser(description="Build normalized HCMCBus database from EBMS.")
    ap.add_argument("--out-dir", default="data", help="Output directory (default: data)")
    ap.add_argument("--delay", type=float, default=0.1, help="Delay between live API requests in seconds")
    ap.add_argument("--max-route-id", type=int, default=600, help="Fallback max route ID scan limit")
    ap.add_argument("--from-snapshot", help="Build offline from an EBMS snapshot JSON or .json.gz file")
    ap.add_argument("--dataset-version", help="Override datasetVersion in hcmc-meta.json")
    args = ap.parse_args()

    try:
        if args.from_snapshot:
            raw = load_snapshot_raw(Path(args.from_snapshot))
        else:
            raw = fetch_live_raw(delay=args.delay, max_route_id=args.max_route_id)
    except CloudflareWafError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    except Exception as exc:  # noqa: BLE001
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    result = normalize_dataset(raw, dataset_version_override=args.dataset_version)
    write_outputs(result, Path(args.out_dir))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
