// Minimal, dependency-free client for the VinBus web API that powers
// https://maps.vinbus.vn (backend: https://vbservice-api.vinbus.vn).
//
// Everything here runs on plain Web APIs (fetch + WebCrypto), so the same file
// works in Node 18+, Cloudflare Workers and browsers. It is meant for light,
// personal use: static route/terminus data is cached, live polls are left to
// the caller (the website itself polls a station every 20 s).

export const VINBUS_API = 'https://vbservice-api.vinbus.vn';
export const VINBUS_WEB_ORIGIN = 'https://maps.vinbus.vn';
// The frontend ships this key to every visitor in https://maps.vinbus.vn/env.js
// (window.userEnvironment.decryptKey). Responses are hex(16-byte IV || AES-256-CBC ciphertext).
export const VINBUS_WEB_KEY = 'ViNbus2o21#K3(y)th3BUSNiElectric';
export const DEFAULT_REGION = 'hn';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const keyCache = new Map();

function hexToBytes(hex) {
  if (typeof hex !== 'string' || hex.length % 2 !== 0) throw new Error('Invalid hex payload');
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

async function importKey(keyText) {
  let p = keyCache.get(keyText);
  if (!p) {
    p = crypto.subtle.importKey('raw', encoder.encode(keyText), { name: 'AES-CBC' }, false, ['decrypt']);
    keyCache.set(keyText, p);
  }
  return p;
}

/** Decrypt one hex payload from the VinBus API into a JS value. */
export async function decryptPayload(hex, keyText = VINBUS_WEB_KEY) {
  const bytes = hexToBytes(hex);
  const iv = bytes.subarray(0, 16);
  const ciphertext = bytes.subarray(16);
  const key = await importKey(keyText);
  const plain = await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, key, ciphertext);
  const text = decoder.decode(plain);
  try { return JSON.parse(text); } catch { return text; }
}

export function haversineMetres(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** "(A) BX Giáp Bát" -> "BX Giáp Bát" */
export function cleanStopLabel(name) {
  return String(name || '').replace(/^\s*\([AB]\)\s*/i, '').trim();
}

function fallbackTerminus(routeName, direction) {
  const parts = String(routeName || '').split(/\s+-\s+/);
  if (parts.length < 2) return '';
  return direction === 0 ? parts[0].trim() : parts[parts.length - 1].trim();
}

export class Vinbus {
  /**
   * @param {object} [opts]
   * @param {string} [opts.region]  region code, default "hn"
   * @param {string} [opts.baseUrl]
   * @param {string} [opts.key]
   * @param {typeof fetch} [opts.fetch]
   */
  constructor({ region = DEFAULT_REGION, baseUrl = VINBUS_API, key = VINBUS_WEB_KEY, fetch: fetchImpl } = {}) {
    this.region = region;
    this.baseUrl = baseUrl;
    this.key = key;
    this.fetch = fetchImpl || ((...args) => globalThis.fetch(...args));
    this._cache = new Map();
  }

  _cacheGet(key) {
    const hit = this._cache.get(key);
    if (!hit) return undefined;
    if (hit.expires <= Date.now()) { this._cache.delete(key); return undefined; }
    return hit.value;
  }

  _cacheSet(key, value, ttlMs) {
    this._cache.set(key, { value, expires: Date.now() + ttlMs });
    return value;
  }

  async _cached(key, ttlMs, load) {
    const hit = this._cacheGet(key);
    if (hit !== undefined) return hit;
    const value = await load();
    return this._cacheSet(key, value, ttlMs);
  }

  async _request(path, { method = 'GET', body, region } = {}) {
    const headers = { Origin: VINBUS_WEB_ORIGIN, Referer: `${VINBUS_WEB_ORIGIN}/`, Accept: '*/*' };
    const res = await this.fetch(this.baseUrl + path, { method, headers, body });
    const text = await res.text();
    let payload;
    try {
      const parsed = JSON.parse(text);
      payload = typeof parsed === 'string' ? await decryptPayload(parsed, this.key) : parsed;
    } catch {
      payload = text;
    }
    if (!res.ok) {
      const message = (payload && typeof payload === 'object' && (payload.message || payload.error)) || String(payload || '').slice(0, 200);
      const err = new Error(`VinBus ${res.status}: ${message}`);
      err.status = res.status;
      err.payload = payload;
      throw err;
    }
    return payload;
  }

  // ---- static / slow-changing data -------------------------------------------------

  async listRegions() {
    return this._cached('regions', 24 * 3600e3, () => this._request('/client/route/regions'));
  }

  async listRoutes(region = this.region) {
    return this._cached(`routes:${region}`, 3600e3, () =>
      this._request(`/client/route/list?regionCode=${encodeURIComponent(region)}`));
  }

  async routeDetail(routeId, region = this.region) {
    return this._request(`/client/route/detail?routeId=${encodeURIComponent(routeId)}&regionCode=${encodeURIComponent(region)}`);
  }

  async stationDetail(stationId, region = this.region) {
    return this._request(`/client/station/detail?stationId=${encodeURIComponent(stationId)}&regionCode=${encodeURIComponent(region)}`);
  }

  /**
   * Nearest stops for a GPS fix, sorted by real haversine distance (the server leaves distanceToUser at 0).
   * VinBus lists the same physical pole under two ids (internal vs city feed, 0.3–0.5 m apart) and the
   * estimate endpoint merges the cluster anyway, so stops within `dedupeWithin` metres are collapsed and
   * their route lists unioned. Opposite sides of a street (tens of metres apart) are never merged.
   */
  async stationsNear(lat, lng, { radius = 600, region = this.region, dedupe = true, dedupeWithin = 1.5 } = {}) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new Error('lat and lng must be numbers');
    const rows = await this._request(
      `/client/station/near?lat=${lat}&lng=${lng}&r=${encodeURIComponent(radius)}&regionCode=${encodeURIComponent(region)}`);
    const sorted = (Array.isArray(rows) ? rows : [])
      .map((s) => ({ ...s, mergedStationIds: [s.stationId], distanceM: Math.round(haversineMetres(lat, lng, s.lat, s.lng)) }))
      .sort((a, b) => a.distanceM - b.distanceM || (b.isInternalStation ? 1 : 0) - (a.isInternalStation ? 1 : 0));
    if (!dedupe) return sorted;
    const kept = [];
    for (const s of sorted) {
      const twin = kept.find((k) => haversineMetres(k.lat, k.lng, s.lat, s.lng) <= dedupeWithin);
      if (!twin) { kept.push(s); continue; }
      twin.mergedStationIds.push(s.stationId);
      twin.arrRouteNo = [...new Set([...(twin.arrRouteNo || []), ...(s.arrRouteNo || [])])];
    }
    return kept;
  }

  /** Scheduled departure times (seconds after midnight) for a route; weekday is 0–6 (0 = Sunday). */
  async routeTimeline(routeId, weekday, region = this.region) {
    return this._request(
      `/client/route/timeline?routeId=${encodeURIComponent(routeId)}&regionCode=${encodeURIComponent(region)}&weekday=${encodeURIComponent(weekday)}`);
  }

  // ---- live data ---------------------------------------------------------------------

  /**
   * Raw per-route live estimate for one stop.
   * group=1 is the route-grouped view the website's station page uses.
   * isInternalStation matters for the stop clusters in the centre (use the flag from /station/near).
   */
  async estimateGrouped(stationId, { isInternalStation = false, group = 1, region = this.region } = {}) {
    const q = new URLSearchParams({
      regionCode: region,
      stationId: String(stationId),
      group: String(group),
      isInternalStation: isInternalStation ? '1' : '0',
    });
    return this._request(`/client/station/estimate_bus_to_station?${q}`);
  }

  /** Single live vehicle, including lat/lng and heading (deg). */
  async busDetail({ stationId, routeId, busId, region = this.region }) {
    const q = new URLSearchParams({ regionCode: region, stationId: String(stationId), routeId: String(routeId), busId: String(busId) });
    return this._request(`/client/station/bus_detail?${q}`);
  }

  /** Map of direction (0/1) -> terminus name for a route, cached 24 h. */
  async terminusFor(routeId, region = this.region) {
    const key = `terminus:${region}:${routeId}`;
    const hit = this._cacheGet(key);
    if (hit) return hit;
    const out = {};
    try {
      const detail = await this.routeDetail(routeId, region);
      const last = new Map();
      for (const s of detail.stations || []) {
        const d = s.stationDirection ?? s.direction ?? 0;
        const cur = last.get(d);
        if (!cur || s.stationOrder > cur.stationOrder) last.set(d, s);
      }
      for (const [d, s] of last) out[d] = cleanStopLabel(s.stationName);
    } catch { /* fall through to the route-name heuristic */ }
    if (!out[0] || !out[1]) {
      try {
        const list = await this.listRoutes(region);
        const meta = list.find((r) => r.routeId === routeId || r.id === routeId);
        for (const d of [0, 1]) if (!out[d]) out[d] = fallbackTerminus(meta?.routeName, d);
      } catch { /* keep whatever we have */ }
    }
    return this._cacheSet(key, out, 24 * 3600e3);
  }

  /**
   * Normalised arrivals for a stop, shaped for the watch UI.
   * Every live vehicle is returned (VinBus gives several per route, so a "next after" slot works).
   */
  async arrivals(stationId, { isInternalStation = false, region = this.region, group = 1, withTerminus = true } = {}) {
    const grouped = await this.estimateGrouped(stationId, { isInternalStation, group, region });
    if (!Array.isArray(grouped)) throw new Error('Unexpected VinBus estimate payload');

    const routes = [];
    for (const g of grouped) {
      const direction = g.direction ?? (g.list || []).find((b) => b.type === 0)?.direction ?? 0;
      const terminus = withTerminus ? await this.terminusFor(g.routeId, region) : {};
      const buses = (g.list || [])
        .filter((b) => b.type === 0 && Number.isFinite(b.time))
        .map((b) => ({
          busId: b.busId,
          plate: b.vehicleNumber || b.busId,
          seconds: b.time,
          minutes: Math.max(0, Math.round(b.time / 60)),
          metres: Math.round(b.distance ?? 0),
          speedKmh: Math.round((b.speed ?? 0) * 10) / 10,
          direction: b.direction ?? direction,
          lastUpdateTime: b.lastUpdateTime ?? null,
          currentStationId: b.currentStationId ?? null,
          nextStationId: b.nextStationId ?? null,
        }))
        .sort((a, b) => a.seconds - b.seconds)
        .map((b, i, all) => ({ ...b, afterSeconds: all[i + 1]?.seconds ?? null }));

      routes.push({
        routeId: g.routeId,
        routeNo: g.routeNo,
        routeName: g.routeName,
        direction,
        arrow: direction === 0 ? 'up' : 'down',
        terminus: terminus[direction] || fallbackTerminus(g.routeName, direction),
        color: g.color || null,
        headway: g.headway || null,
        operationTime: g.operationTime || null,
        statusCode: g.statusCode ?? null, // 0 = running with live vehicles, 1 = finished for today (see message)
        message: g.message || null,       // e.g. "Last trip departed at 21:00", "This route is not working today"
        routeType: g.routeType ?? null,
        isInternalRoute: !!g.isInternalRoute,
        live: buses.length > 0,
        next: buses[0] || null,
        after: buses[1] || null,
        buses,
      });
    }

    // Live routes first (soonest bus first), then idle routes in upstream order.
    routes.sort((a, b) => {
      if (a.live !== b.live) return a.live ? -1 : 1;
      if (a.live) return a.buses[0].seconds - b.buses[0].seconds;
      return 0;
    });

    const arrivals = routes
      .flatMap((r) => r.buses.map((b) => ({
        routeNo: r.routeNo,
        routeId: r.routeId,
        direction: r.direction,
        arrow: r.arrow,
        terminus: r.terminus,
        color: r.color,
        ...b,
      })))
      .sort((a, b) => a.seconds - b.seconds);

    return {
      stationId: Number(stationId),
      region,
      group,
      fetchedAt: new Date().toISOString(),
      routes,
      arrivals,
    };
  }
}

export default Vinbus;
