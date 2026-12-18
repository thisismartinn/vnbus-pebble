/**
 * HanoiBus — Cloudflare Worker HTTPS -> HTTP proxy for timbus.vn (v5)
 *
 * Architecture:
 *   - Stop catalog (4,440 verified Hanoi TimBus StationIDs): loaded once from
 *     data/hanoi-stops.json (GitHub raw) and cached 24h in Cloudflare edge cache
 *     + Worker RAM, answering /nearby in < 5ms even when timbus.vn Search is down.
 *   - Live bus ETAs (/eta?stationId=...): proxied live to timbus.vn's fast
 *     Vehicle/action.ashx (partremained) with 10s edge cache.
 *
 * Deploy on Cloudflare's free tier (100k req/day):
 *   Paste into Cloudflare Workers editor -> Deploy, or run `cd proxy && npx wrangler deploy`.
 *
 * Endpoints:
 *   GET /                                     -> health check (version: 5)
 *   GET /nearby?lat=21.0287&lng=105.8176      -> GPS nearby stops across all 4,440 Hanoi stops
 *   GET /eta?stationId=452                    -> live TimBus partremained JSON (10s edge cache)
 *   GET /stops                                -> full 4,440-stop catalog (24h edge cache)
 */

const TIMBUS_BASE = 'http://timbus.vn/Engine/Business';
const CATALOG_URL = 'https://raw.githubusercontent.com/thisismartinn/vnbus-pebble/build/data/hanoi-stops.json';
const CACHE_VER = 'v5';

// Required by timbus.vn (without Referer + X-Requested-With it returns st:false, dt:1)
const TIMBUS_HEADERS = {
  'Accept': 'application/json, text/javascript, */*; q=0.01',
  'Accept-Language': 'vi-VN,vi;q=0.9,en;q=0.8',
  'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
  'Origin': 'http://timbus.vn',
  'Referer': 'http://timbus.vn/',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'X-Requested-With': 'XMLHttpRequest'
};

let memCatalog = null;
let memCatalogTs = 0;
const CATALOG_TTL_MS = 12 * 60 * 60 * 1000;

function corsHeaders(cacheControl) {
  return {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': cacheControl
  };
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function unpackCompactStops(raw) {
  return raw.map(([id, name, lat, lng, fleet]) => ({
    id,
    name,
    lat,
    lng,
    routes: fleet ? fleet.split(',').map((x) => x.trim()).filter(Boolean) : []
  }));
}

function filterNearbyFromList(list, lat, lng, dis, route) {
  const scored = [];
  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    if (route && !s.routes.some((r) => r.toUpperCase() === route)) continue;
    const dist = haversineMeters(lat, lng, s.lat, s.lng);
    if (dist <= dis) {
      scored.push({
        id: s.id,
        name: s.name,
        lat: s.lat,
        lng: s.lng,
        dist,
        routes: s.routes
      });
    }
  }
  scored.sort((a, b) => a.dist - b.dist);
  return scored;
}

async function postTimbusJson(path, body, timeoutMs = 8000) {
  const res = await fetch(`${TIMBUS_BASE}/${path}`, {
    method: 'POST',
    headers: TIMBUS_HEADERS,
    body,
    signal: AbortSignal.timeout(timeoutMs)
  });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { st: false, error: 'Non-JSON upstream response', status: res.status };
  }
}

async function loadCatalog(cache, ctx, origin) {
  if (memCatalog && memCatalog.length > 1000 && Date.now() - memCatalogTs < CATALOG_TTL_MS) {
    return { stops: memCatalog, source: 'hanoi-catalog-mem' };
  }

  const cacheKey = new Request(`${origin}/_catalog_${CACHE_VER}`, { method: 'GET' });
  const cached = await cache.match(cacheKey);
  if (cached) {
    try {
      const raw = await cached.json();
      if (Array.isArray(raw) && raw.length > 1000) {
        memCatalog = unpackCompactStops(raw);
        memCatalogTs = Date.now();
        return { stops: memCatalog, source: 'hanoi-catalog-edge' };
      }
    } catch {}
  }

  // Primary: 4,440 verified Hanoi TimBus stops from repo snapshot
  try {
    const res = await fetch(CATALOG_URL, {
      headers: { 'Accept': 'application/json', 'User-Agent': 'HanoiBus-Worker/5' },
      signal: AbortSignal.timeout(8000)
    });
    if (res.ok) {
      const text = await res.text();
      const raw = JSON.parse(text);
      if (Array.isArray(raw) && raw.length > 1000) {
        memCatalog = unpackCompactStops(raw);
        memCatalogTs = Date.now();
        ctx.waitUntil(
          cache.put(cacheKey, new Response(text, { headers: corsHeaders('public, max-age=86400') }))
        );
        return { stops: memCatalog, source: 'hanoi-catalog' };
      }
    }
  } catch {}

  // Secondary fallback: live timbus.vn searchfull (if TimBus Search is online)
  try {
    const json = await postTimbusJson('Search/action.ashx', 'act=searchfull&typ=2&key=', 5000);
    const rows = json && json.st === true && json.dt && Array.isArray(json.dt.Data) ? json.dt.Data : [];
    if (rows.length > 100) {
      const stops = rows
        .filter((r) => r && r.Geo && r.Geo.Lat && r.Geo.Lng)
        .map((r) => ({
          id: r.ObjectID,
          name: (r.Name || '').trim(),
          lat: Number(r.Geo.Lat),
          lng: Number(r.Geo.Lng),
          routes: (r.FleetOver || '').split(',').map((x) => x.trim()).filter(Boolean)
        }));
      memCatalog = stops;
      memCatalogTs = Date.now();
      return { stops, source: 'timbus-live' };
    }
  } catch {}

  return { stops: [], source: 'empty' };
}

async function fetchEta(stationId) {
  return postTimbusJson(
    'Vehicle/action.ashx',
    `act=partremained&State=true&StationID=${encodeURIComponent(stationId)}&FleetOver=`,
    8000
  );
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders('no-store') });
    }

    const cache = caches.default;

    try {
      if (url.pathname === '/nearby') {
        const lat = Number(url.searchParams.get('lat'));
        const lng = Number(url.searchParams.get('lng'));
        const dis = Math.min(5000, Math.max(300, Number(url.searchParams.get('dis') || 1500)));
        const route = (url.searchParams.get('route') || '').trim().toUpperCase();
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          return new Response(JSON.stringify({ error: 'Invalid lat/lng' }), {
            status: 400,
            headers: corsHeaders('no-store')
          });
        }

        const qLat = lat.toFixed(4);
        const qLng = lng.toFixed(4);
        const cacheKey = new Request(
          `${url.origin}/nearby?v=${CACHE_VER}&lat=${qLat}&lng=${qLng}&dis=${dis}&route=${encodeURIComponent(route)}`,
          { method: 'GET' }
        );
        const cached = await cache.match(cacheKey);
        if (cached) return cached;

        const { stops: catalog, source } = await loadCatalog(cache, ctx, url.origin);
        let stops = filterNearbyFromList(catalog, lat, lng, dis, route);
        if (stops.length === 0 && dis < 3000) {
          stops = filterNearbyFromList(catalog, lat, lng, 3000, route);
        }

        const payload = {
          count: stops.length,
          catalogSize: catalog.length,
          source,
          stops: stops.slice(0, 15)
        };
        const resp = new Response(JSON.stringify(payload), {
          headers: corsHeaders(stops.length > 0 ? 'public, max-age=300' : 'no-store')
        });
        if (stops.length > 0) {
          ctx.waitUntil(cache.put(cacheKey, resp.clone()));
        }
        return resp;
      }

      if (url.pathname === '/stops') {
        const { stops: catalog, source } = await loadCatalog(cache, ctx, url.origin);
        if (catalog.length === 0) {
          return new Response(JSON.stringify({ error: 'Catalog unavailable', count: 0, stops: [] }), {
            status: 502,
            headers: corsHeaders('no-store')
          });
        }
        return new Response(JSON.stringify({ count: catalog.length, source, stops: catalog }), {
          headers: corsHeaders('public, max-age=43200')
        });
      }

      if (url.pathname === '/eta') {
        const stationId = url.searchParams.get('stationId');
        if (!stationId || !/^\d+$/.test(stationId)) {
          return new Response(JSON.stringify({ error: 'Invalid stationId' }), {
            status: 400,
            headers: corsHeaders('no-store')
          });
        }
        const cacheKey = new Request(`${url.origin}/eta?v=${CACHE_VER}&stationId=${stationId}`, { method: 'GET' });
        const cached = await cache.match(cacheKey);
        if (cached) return cached;

        const payload = await fetchEta(stationId);
        if (!payload || payload.st !== true || !Array.isArray(payload.dt)) {
          return new Response(JSON.stringify({ error: 'Upstream ETA rejected', upstream: payload }), {
            status: 502,
            headers: corsHeaders('no-store')
          });
        }
        const resp = new Response(JSON.stringify(payload), {
          headers: corsHeaders('public, max-age=10')
        });
        ctx.waitUntil(cache.put(cacheKey, resp.clone()));
        return resp;
      }

      return new Response(JSON.stringify({ service: 'hanoibus-proxy', ok: true, version: 5 }), {
        headers: corsHeaders('no-store')
      });
    } catch (err) {
      return new Response(JSON.stringify({ error: String(err) }), {
        status: 502,
        headers: corsHeaders('no-store')
      });
    }
  }
};
