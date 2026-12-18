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
 *   GET /                    -> health check
 *   GET /stops               -> cached 5,580 Hanoi bus stops (12h edge cache)
 *   GET /eta?stationId=157   -> live TimBus partremained JSON (10s edge cache)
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

async function fetchStops() {
  const res = await fetch(`${TIMBUS_BASE}/Search/action.ashx`, {
    method: 'POST',
    headers: TIMBUS_HEADERS,
    body: 'act=searchfull&typ=2&key='
  });
  const json = await res.json();
  const rows = (json && json.dt && Array.isArray(json.dt.Data)) ? json.dt.Data : [];
  const stops = rows
    .filter((r) => r.Geo && r.Geo.Lat && r.Geo.Lng)
    .map((r) => ({
      id: r.ObjectID,
      name: (r.Name || '').trim(),
      lat: Number(r.Geo.Lat),
      lng: Number(r.Geo.Lng),
      routes: (r.FleetOver || '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
    }));
  return { count: stops.length, stops };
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
    const cacheKey = new Request(url.toString(), { method: 'GET' });

    try {
      if (url.pathname === '/stops') {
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

      return new Response(JSON.stringify({ service: 'hanoibus-proxy', ok: true, version: 2 }), {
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
