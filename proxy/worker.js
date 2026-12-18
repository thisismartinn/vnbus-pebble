/**
 * HanoiBus — Cloudflare Worker HTTPS -> HTTP proxy for timbus.vn
 *
 * Why: timbus.vn only serves plain HTTP and requires Referer + X-Requested-With
 * headers, while Pebble Mobile App 2.0+ (iOS ATS) requires HTTPS.
 * Deploy on Cloudflare's free tier (100k req/day):
 *
 *   cd proxy && npx wrangler deploy
 *
 * Endpoints:
 *   GET /                                     -> health check
 *   GET /nearby?lat=21.0049&lng=105.8412      -> fast GPS nearby stops via searcharound (5m edge cache)
 *   GET /eta?stationId=157                    -> live TimBus partremained JSON (10s edge cache)
 *   GET /stops                                -> full stop catalog fallback (12h edge cache)
 */

const TIMBUS_BASE = 'http://timbus.vn/Engine/Business';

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

function normalizeStops(rows, refLat, refLng) {
  return rows
    .filter((r) => r && r.Geo && r.Geo.Lat && r.Geo.Lng)
    .map((r) => {
      const lat = Number(r.Geo.Lat);
      const lng = Number(r.Geo.Lng);
      const dist =
        typeof refLat === 'number' && typeof refLng === 'number'
          ? haversineMeters(refLat, refLng, lat, lng)
          : Math.round(Number(r.Distance || 0));
      return {
        id: r.ObjectID,
        name: (r.Name || '').trim(),
        lat,
        lng,
        dist,
        routes: (r.FleetOver || '')
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean)
      };
    })
    .sort((a, b) => a.dist - b.dist);
}

async function fetchNearby(lat, lng, dis) {
  const body = `act=searcharound&lng=${encodeURIComponent(lng)}&lat=${encodeURIComponent(lat)}&typ=2&dis=${encodeURIComponent(dis)}`;
  const res = await fetch(`${TIMBUS_BASE}/Search/action.ashx`, {
    method: 'POST',
    headers: TIMBUS_HEADERS,
    body
  });
  const json = await res.json();
  const rows = json && json.dt && Array.isArray(json.dt.Data) ? json.dt.Data : [];
  return normalizeStops(rows, lat, lng);
}

async function fetchStops() {
  const res = await fetch(`${TIMBUS_BASE}/Search/action.ashx`, {
    method: 'POST',
    headers: TIMBUS_HEADERS,
    body: 'act=searchfull&typ=2&key='
  });
  const json = await res.json();
  const rows = json && json.dt && Array.isArray(json.dt.Data) ? json.dt.Data : [];
  return { count: rows.length, stops: normalizeStops(rows) };
}

async function fetchEta(stationId) {
  const res = await fetch(`${TIMBUS_BASE}/Vehicle/action.ashx`, {
    method: 'POST',
    headers: TIMBUS_HEADERS,
    body: `act=partremained&State=true&StationID=${encodeURIComponent(stationId)}&FleetOver=`
  });
  return res.json();
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders('no-store') });
    }

    const cache = caches.default;

    try {
      // Fast GPS nearby stops endpoint using timbus.vn's native searcharound API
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

        // Quantize coordinates to ~50m grid for shared edge caching
        const qLat = lat.toFixed(4);
        const qLng = lng.toFixed(4);
        const cacheUrl = `${url.origin}/nearby?lat=${qLat}&lng=${qLng}&dis=${dis}&route=${encodeURIComponent(route)}`;
        const cacheKey = new Request(cacheUrl, { method: 'GET' });
        const cached = await cache.match(cacheKey);
        if (cached) return cached;

        let stops = await fetchNearby(lat, lng, dis);
        if (route) {
          stops = stops.filter((s) => s.routes.some((r) => r.toUpperCase() === route));
        }
        // Automatically expand radius if nothing found nearby
        if (stops.length === 0 && dis < 3000) {
          stops = await fetchNearby(lat, lng, 3000);
          if (route) {
            stops = stops.filter((s) => s.routes.some((r) => r.toUpperCase() === route));
          }
        }

        const payload = { count: stops.length, stops: stops.slice(0, 15) };
        const resp = new Response(JSON.stringify(payload), {
          headers: corsHeaders(stops.length > 0 ? 'public, max-age=300' : 'no-store')
        });
        if (stops.length > 0) {
          ctx.waitUntil(cache.put(cacheKey, resp.clone()));
        }
        return resp;
      }

      if (url.pathname === '/stops') {
        const cacheKey = new Request(url.toString(), { method: 'GET' });
        const cached = await cache.match(cacheKey);
        if (cached) return cached;

        const payload = await fetchStops();
        if (payload.count === 0) {
          return new Response(JSON.stringify({ error: 'Upstream returned 0 stops', ...payload }), {
            status: 502,
            headers: corsHeaders('no-store')
          });
        }
        const resp = new Response(JSON.stringify(payload), {
          headers: corsHeaders('public, max-age=43200')
        });
        ctx.waitUntil(cache.put(cacheKey, resp.clone()));
        return resp;
      }

      if (url.pathname === '/eta') {
        const stationId = url.searchParams.get('stationId');
        if (!stationId || !/^\d+$/.test(stationId)) {
          return new Response(JSON.stringify({ error: 'Invalid stationId' }), {
            status: 400,
            headers: corsHeaders('no-store')
          });
        }
        const cacheKey = new Request(url.toString(), { method: 'GET' });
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

      return new Response(JSON.stringify({ service: 'hanoibus-proxy', ok: true, version: 3 }), {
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
