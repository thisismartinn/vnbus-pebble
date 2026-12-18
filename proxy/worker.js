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
const CATALOG_URL = 'https://raw.githubusercontent.com/thisismartinn/vnbus-pebble/hn-bus/data/hanoi-stops.json';
const CACHE_VER = 'v5.4';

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

function shortenStopName(name) {
  if (!name) return '';
  let s = name.replace(/\s+/g, ' ').trim();
  s = s
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/\s*[-–]\s*cột\s+(trước|sau)\b/gi, '')
    .replace(/^(?:Flatfom|Platform)\s+dành\s+riêng\s+cho\s+xe\s+buýt\s+(?:trước\s+)?(?:nhà\s+)?/i, '')
    .replace(/^Khoảng\s+xén\s+hè\s+/i, '')
    .replace(/^Hè\s+(?:trước|qua|cạnh)\s+/i, '')
    .replace(/^Điểm\s+đón\s+trả\s+khách\s+/i, '')
    .replace(/^Nhà\s+chờ\s+xe\s+buýt\s+/i, '')
    .replace(/^Nhà\s+chờ\s+(?=đối\s+diện\b)/i, '')
    .replace(/^Số\s+nhà\s+/i, '')
    .replace(/^(?:Trước|Qua|Cách|Sau|Gần)\s+\d+\s*m\s+/i, '')
    .replace(/^Cách\s+/i, '')
    .replace(/^(?:Qua|Trước|Sau|Gần|Cạnh)\s+(?=Đối\s+diện\b)/i, '')
    .replace(/^Đối\s+diện\s+(?:qua|trước|sau|gần|cạnh)\s+/i, 'Đối diện ')
    .replace(/\s+\d+\s*m(?=\s*,|\s*$)/gi, '')
    .trim();

  const rules = [
    [/Trung\s+tâm\s+Thương\s+mại/gi, 'TTTM'],
    [/Điểm\s+trung\s+chuyển/gi, 'ĐTC'],
    [/Đài\s+Truyền\s+hình/gi, 'Đài TH'],
    [/Cửa\s+hàng\s+xăng\s+dầu/gi, 'Cây xăng'],
    [/Giáo\s+dục\s+thường\s+xuyên/gi, 'GDTX'],
    [/Tòa\s+án\s+Nhân\s+dân/gi, 'TAND'],
    [/Ủy\s+ban\s+Nhân\s+dân/gi, 'UBND'],
    [/Vật\s+liệu\s+xây\s+dựng/gi, 'VLXD'],
    [/Kinh\s+doanh\s+và\s+Công\s+nghệ/gi, 'KD&CN'],
    [/Trường\s+Đại\s+học/gi, 'ĐH'],
    [/Đại\s+học/gi, 'ĐH'],
    [/Trường\s+Cao\s+đẳng/gi, 'CĐ'],
    [/Cao\s+đẳng/gi, 'CĐ'],
    [/Học\s+viện/gi, 'HV'],
    [/Trường\s+THPT/gi, 'THPT'],
    [/Trường\s+THCS/gi, 'THCS'],
    [/Trường\s+Tiểu\s+học/gi, 'TH'],
    [/Trường\s+Mầm\s+non/gi, 'MN'],
    [/Bệnh\s+viện/gi, 'BV'],
    [/Phòng\s+khám\s+đa\s+khoa/gi, 'PKĐK'],
    [/Công\s+viên/gi, 'CV'],
    [/Nhà\s+văn\s+hóa/gi, 'NVH'],
    [/Khu\s+công\s+nghiệp/gi, 'KCN'],
    [/Khu\s+đô\s+thị/gi, 'KĐT'],
    [/Khu\s+tập\s+thể/gi, 'KTT'],
    [/Tập\s+thể/gi, 'TT'],
    [/Chung\s+cư/gi, 'CC'],
    [/Sân\s+vận\s+động/gi, 'SVĐ'],
    [/Trung\s+tâm/gi, 'TT'],
    [/Bến\s+xe/gi, 'BX'],
    [/Công\s+ty\s+(?:TNHH|CP|cổ\s+phần)\b/gi, 'Cty'],
    [/Công\s+ty\b/gi, 'Cty'],
    [/Ngân\s+hàng/gi, 'NH'],
    [/Siêu\s+thị/gi, 'ST'],
    [/Khách\s+sạn/gi, 'KS'],
    [/Bưu\s+điện/gi, 'BĐ'],
    [/Quốc\s+lộ/gi, 'QL'],
    [/Tỉnh\s+lộ/gi, 'TL'],
    [/Đại\s+lộ/gi, 'ĐL'],
    [/Thị\s+trấn/gi, 'TT.'],
    [/Đối\s+diện/gi, '↔'],
    [/^ĐD\s+/i, '↔ '],
    [/Cửa\s+hàng/gi, 'CH'],
    [/Của\s+hàng/gi, 'CH']
  ];
  for (const [re, rep] of rules) s = s.replace(re, rep);
  s = s.replace(/^↔\s+(?:Số\s+nhà|Số)\s+/i, '↔ ');
  s = s.replace(/\s+/g, ' ').trim();

  if (s.length >= 16) {
    s = s
      .replace(/^(?:Cạnh|Gần|Trước|Sau|Qua)\s+/i, '')
      .replace(/\bSố\s+nhà\s+/gi, '')
      .replace(/\bTòa\s+nhà\s+/gi, '')
      .replace(/\s+\d+\s*m\b/gi, '')
      .trim();
  }

  if (s.length > 22 && s.indexOf(' - ') !== -1 && !/^(?:↔\s+|ĐD\s+)?Ngã\s+[34tưba]/i.test(s)) {
    const parts = s.split(' - ').map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const head = parts[0];
      const tail = parts[parts.length - 1];
      s = /^\d/.test(tail) ? tail : (head.length <= 24 ? head : (tail.length < head.length ? tail : head));
    }
  }

  if (s.length > 22 && s.indexOf(',') !== -1) {
    const parts = s.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const numbered = parts.find((p) => /^\d+[A-Z]?\s+\S/i.test(p) && p.length <= 24);
      if (numbered) {
        s = (/^↔\s/.test(parts[0]) && !/^↔\s/.test(numbered)) ? ('↔ ' + numbered) : numbered;
      } else if (parts[0].length >= 6) {
        s = parts[0];
      }
    }
  }

  if (s.length > 22) {
    s = s
      .replace(/Việt\s+Nam/gi, 'VN')
      .replace(/Hà\s+Nội/gi, 'HN')
      .replace(/Hồ\s+Chí\s+Minh/gi, 'HCM')
      .replace(/\bQuốc\s+gia\b/gi, 'QG')
      .replace(/\bThể\s+dục\s+thể\s+thao\b/gi, 'TDTT')
      .replace(/\bĐa\s+khoa\b/gi, 'ĐK')
      .replace(/\bĐường\s+vào\s+/gi, '')
      .replace(/\bLối\s+vào\s+/gi, '')
      .replace(/\bTrước\s+cổng\s+/gi, 'Cổng ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  if (s.length > 0) {
    s = s.charAt(0).toUpperCase() + s.slice(1);
  }
  return s;
}

function unpackCompactStops(raw) {
  return raw.map(([id, name, lat, lng, fleet]) => ({
    id,
    name: shortenStopName(name),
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
        // TimBus returns {success:true, st:false, dt:null} when 0 live buses are approaching a stop
        if (payload && payload.success === true && payload.st === false && payload.dt === null) {
          const emptyResp = new Response(
            JSON.stringify({ success: true, st: true, dt: [], msg: 'No live buses' }),
            { headers: corsHeaders('public, max-age=10') }
          );
          ctx.waitUntil(cache.put(cacheKey, emptyResp.clone()));
          return emptyResp;
        }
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

      return new Response(JSON.stringify({ service: 'hanoibus-proxy', ok: true, version: '5.4' }), {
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
