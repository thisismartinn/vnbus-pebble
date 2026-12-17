/**
 * HanoiBus — Cloudflare Worker HTTPS -> HTTP proxy for timbus.vn
 *
 * Why: timbus.vn only serves plain HTTP, while Pebble Mobile App 2.0+ (iOS ATS)
 * requires HTTPS. Deploy this Worker on Cloudflare's free tier (100k req/day):
 *
 *   cd proxy && npx wrangler deploy
 *
 * Endpoints:
 *   GET /stops               -> cached 5,580 Hanoi bus stops (12h edge cache)
 *   GET /eta?stationId=157   -> live TimBus partremained JSON (10s edge cache)
 */

const TIMBUS_BASE = 'http://timbus.vn/Engine/Business';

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
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'act=searchfull&typ=2&key='
  });
  const json = await res.json();
  const rows = (json && json.dt && json.dt.Data) ? json.dt.Data : [];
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
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `act=partremained&State=true&StationID=${encodeURIComponent(stationId)}&FleetOver=`
  });
  return res.json();
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders('no-store') });
    }

    try {
      if (url.pathname === '/stops') {
        const payload = await fetchStops();
        return new Response(JSON.stringify(payload), {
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
        const payload = await fetchEta(stationId);
        return new Response(JSON.stringify(payload), {
          headers: corsHeaders('public, max-age=10')
        });
      }
      return new Response(JSON.stringify({ service: 'hanoibus-proxy', ok: true }), {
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
