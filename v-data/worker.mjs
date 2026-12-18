// vnbus-proxy — tiny read-only HTTPS proxy in front of the VinBus web API.
//
// It decrypts and flattens upstream payloads so the watch/PKJS (or anything
// else) only has to speak plain JSON:
//
//   GET /health
//   GET /near?lat=<lat>&lng=<lng>&r=600&region=hn
//   GET /arrivals?stationId=<id>&internal=0|1&region=hn
//   GET /routes?region=hn
//
// Deploy:  cd v-data && npx wrangler deploy
// Local:   node v-data/local-server.mjs   (http://localhost:8787)
// Optional shared secret: set env.PROXY_TOKEN (wrangler secret put PROXY_TOKEN)
// then call with ?token=<value> or header X-Proxy-Token.

import { Vinbus, DEFAULT_REGION } from './client.mjs';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Proxy-Token',
};

const vinbus = new Vinbus({ region: DEFAULT_REGION });

// TTL cache living in the isolate: keeps upstream traffic light for personal use.
const ttlCache = new Map();
async function cached(key, ttlMs, load) {
  const hit = ttlCache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  const value = await load();
  ttlCache.set(key, { value, expires: Date.now() + ttlMs });
  return value;
}

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS, ...headers },
  });
}

function authorise(request, env) {
  if (!env?.PROXY_TOKEN) return true;
  const url = new URL(request.url);
  return url.searchParams.get('token') === env.PROXY_TOKEN || request.headers.get('X-Proxy-Token') === env.PROXY_TOKEN;
}

function regionOf(url) {
  return url.searchParams.get('region') || DEFAULT_REGION;
}

export default {
  async fetch(request, env = {}) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
    if (!authorise(request, env)) return json({ error: 'unauthorized' }, 401);

    try {
      switch (url.pathname) {
        case '/health':
          return json({ ok: true, service: 'vnbus-proxy', time: new Date().toISOString() });

        case '/near': {
          const lat = Number(url.searchParams.get('lat'));
          const lng = Number(url.searchParams.get('lng'));
          if (!url.searchParams.has('lat') || !url.searchParams.has('lng') || !Number.isFinite(lat) || !Number.isFinite(lng)) {
            return json({ error: 'lat and lng query parameters are required' }, 400);
          }
          const radius = Math.min(3000, Math.max(50, Number(url.searchParams.get('r')) || 600));
          const region = regionOf(url);
          const stops = await cached(`near:${region}:${lat.toFixed(4)}:${lng.toFixed(4)}:${radius}`, 60e3,
            () => vinbus.stationsNear(lat, lng, { radius, region }));
          return json({ lat, lng, radius, region, fetchedAt: new Date().toISOString(), stops },
            200, { 'Cache-Control': 'public, max-age=60' });
        }

        case '/arrivals': {
          const stationId = Number(url.searchParams.get('stationId'));
          if (!url.searchParams.has('stationId') || !Number.isFinite(stationId)) {
            return json({ error: 'stationId query parameter is required' }, 400);
          }
          const region = regionOf(url);
          const internalParam = url.searchParams.get('internal');
          let isInternalStation = internalParam === '1' || internalParam === 'true';
          if (internalParam === null) {
            const detail = await cached(`station:${region}:${stationId}`, 3600e3, () => vinbus.stationDetail(stationId, region));
            isInternalStation = !!detail?.stationInfo?.isInternalStation;
          }
          const limit = Math.max(5, Math.min(25, Number(url.searchParams.get('ttl')) || 15));
          const result = await cached(`arrivals:${region}:${stationId}:${isInternalStation ? 1 : 0}`, limit * 1000,
            () => vinbus.arrivals(stationId, { isInternalStation, region }));
          return json({ ...result, isInternalStation }, 200, { 'Cache-Control': `public, max-age=${limit}` });
        }

        case '/routes': {
          const region = regionOf(url);
          const routes = await cached(`routes:${region}`, 3600e3, () => vinbus.listRoutes(region));
          return json({ region, routes }, 200, { 'Cache-Control': 'public, max-age=3600' });
        }

        default:
          return json({ error: 'not found', endpoints: ['/health', '/near?lat=&lng=', '/arrivals?stationId=', '/routes'] }, 404);
      }
    } catch (err) {
      return json({ error: String(err?.message || err) }, 502);
    }
  },
};
