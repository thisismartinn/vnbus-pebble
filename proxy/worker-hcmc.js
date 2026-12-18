/**
 * HCMCBus — Cloudflare Worker adapter (v2.0: VinBus Live Primary + EBMS Fallback)
 *
 * Preserves the exact /nearby, /stops, /routes, and /eta endpoint contract for
 * PebbleKit JS while upgrading live ETAs to VinBus (vbservice-api.vinbus.vn,
 * zero Cloudflare 403 blocking globally) with automatic EBMS fallback.
 *
 * Endpoints:
 *   GET /                                     -> health check (version: 2.0)
 *   GET /nearby?lat=...&lng=...&dis=1500      -> nearby stops across 5,997 HCMC stops (EBMS + VB-INT)
 *   GET /stops                                -> full 5,997-stop catalog (12h edge cache)
 *   GET /routes                               -> full 186-route catalog with VinBus IDs (12h edge cache)
 *   GET /eta?stationId=7274[&source=auto|vinbus|ebms][&internal=0|1]
 *                                             -> live ETAs (VinBus primary 15s cache, EBMS fallback)
 */

const EBMS_BASE = 'https://apicms.ebms.vn';
const VINBUS_BASE = 'https://vbservice-api.vinbus.vn';
const VINBUS_ORIGIN = 'https://maps.vinbus.vn';
const VINBUS_WEB_KEY = 'ViNbus2o21#K3(y)th3BUSNiElectric';

const STOPS_URL = 'https://raw.githubusercontent.com/thisismartinn/vnbus-pebble/hcmc-bus/data/hcmc-stops.json';
const ROUTES_URL = 'https://raw.githubusercontent.com/thisismartinn/vnbus-pebble/hcmc-bus/data/hcmc-routes.json';
const CACHE_VER = 'hcmc-v2.0';

const EBMS_HEADERS = {
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'vi-VN,vi;q=0.9,en;q=0.8',
  Origin: 'https://buyttphcm.com.vn',
  Referer: 'https://buyttphcm.com.vn/',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Cache-Control': 'no-cache'
};

const VINBUS_HEADERS = {
  Accept: '*/*',
  Origin: VINBUS_ORIGIN,
  Referer: `${VINBUS_ORIGIN}/`
};

const VINBUS_ROUTE_ALIASES = {
  MRT01: 'MRT1',
  'WATER BUS 01': 'SWB1'
};

const HCMC_MAINLAND_BOUNDS = { minLat: 10.30, maxLat: 11.60, minLng: 106.00, maxLng: 107.65 };
const HCMC_CONDAO_BOUNDS = { minLat: 8.60, maxLat: 8.80, minLng: 106.50, maxLng: 106.75 };

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();
let vbKeyPromise = null;

let memCatalog = null;
let memCatalogById = null;
let memCatalogTs = 0;
let memRouteIndex = null;
let memRoutesRaw = null;
let memRoutesTs = 0;
const CATALOG_TTL_MS = 12 * 60 * 60 * 1000;

function corsHeaders(cacheControl) {
  return {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': cacheControl
  };
}

export function utf8ByteLength(str) {
  if (!str) return 0;
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

export function sliceUtf8(str, maxBytes) {
  if (!str) return '';
  let out = '';
  let bytes = 0;
  let cut = false;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    let charBytes = 1;
    let step = 1;
    if (code < 0x80) charBytes = 1;
    else if (code < 0x800) charBytes = 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      charBytes = 4;
      step = 2;
    } else charBytes = 3;

    if (bytes + charBytes > maxBytes) {
      cut = true;
      break;
    }
    out += step === 2 ? str.slice(i, i + 2) : str.charAt(i);
    bytes += charBytes;
    if (step === 2) i++;
  }
  out = out.trim();
  if (cut) {
    const sp = out.lastIndexOf(' ');
    if (sp > out.length * 0.55) out = out.slice(0, sp).trim();
  }
  return out.replace(/[,-]\s*$/, '').trim();
}

export function haversineMeters(lat1, lon1, lat2, lon2) {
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

export function inHcmcBounds(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  const inMainland =
    lat >= HCMC_MAINLAND_BOUNDS.minLat &&
    lat <= HCMC_MAINLAND_BOUNDS.maxLat &&
    lng >= HCMC_MAINLAND_BOUNDS.minLng &&
    lng <= HCMC_MAINLAND_BOUNDS.maxLng;
  const inConDao =
    lat >= HCMC_CONDAO_BOUNDS.minLat &&
    lat <= HCMC_CONDAO_BOUNDS.maxLat &&
    lng >= HCMC_CONDAO_BOUNDS.minLng &&
    lng <= HCMC_CONDAO_BOUNDS.maxLng;
  return inMainland || inConDao;
}

const STOP_ABBREV_RULES = [
  [/Trạm\s+Trung\s+chuyển\s+trên\s+đường\s+/gi, 'ĐTC '],
  [/Trạm\s+Trung\s+chuyển\s+/gi, 'ĐTC '],
  [/Điểm\s+trung\s+chuyển\s+/gi, 'ĐTC '],
  [/Điểm\s+đầu\s+cuối\s+/gi, 'ĐĐC '],
  [/Trung\s+tâm\s+Thương\s+mại/gi, 'TTTM'],
  [/Sân\s+bay\s+Tân\s+Sơn\s+Nhất/gi, 'SB TSN'],
  [/Khu\s+công\s+nghệ\s+cao/gi, 'KCNC'],
  [/Khu\s+chế\s+xuất\s+/gi, 'KCX '],
  [/Khu\s+công\s+nghiệp/gi, 'KCN'],
  [/Khu\s+đô\s+thị/gi, 'KĐT'],
  [/Khu\s+dân\s+cư/gi, 'KDC'],
  [/Khu\s+tập\s+thể/gi, 'KTT'],
  [/Bến\s+xe\s+buýt\s+/gi, 'BX '],
  [/Bến\s+xe\s+/gi, 'BX '],
  [/Vòng\s+xoay\s+/gi, 'VX '],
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
  [/Sân\s+vận\s+động/gi, 'SVĐ'],
  [/Ủy\s+ban\s+Nhân\s+dân/gi, 'UBND'],
  [/Cửa\s+hàng\s+xăng\s+dầu/gi, 'Cây xăng'],
  [/Công\s+ty\s+(?:TNHH|CP|cổ\s+phần)\b/gi, 'Cty'],
  [/Công\s+ty\b/gi, 'Cty'],
  [/Ngân\s+hàng/gi, 'NH'],
  [/Siêu\s+thị/gi, 'ST'],
  [/Khách\s+sạn/gi, 'KS'],
  [/Chung\s+cư/gi, 'CC'],
  [/Bưu\s+điện/gi, 'BĐ'],
  [/Trung\s+tâm/gi, 'TT'],
  [/Quốc\s+lộ/gi, 'QL'],
  [/Tỉnh\s+lộ/gi, 'TL'],
  [/Đại\s+lộ/gi, 'ĐL'],
  [/Thị\s+trấn/gi, 'TT.'],
  [/Đối\s+diện/gi, '↔'],
  [/^ĐD\s+/i, '↔ '],
  [/Cửa\s+hàng/gi, 'CH'],
  [/Thành\s+phố/gi, 'TP'],
  [/Hồ\s+Chí\s+Minh/gi, 'HCM'],
  [/Việt\s+Nam/gi, 'VN'],
  [/Thể\s+dục\s+thể\s+thao/gi, 'TDTT'],
  [/Đa\s+khoa/gi, 'ĐK'],
  [/Quốc\s+gia/gi, 'QG']
];

export function shortenStopName(name, maxBytes = 42) {
  if (!name) return '';
  let s = String(name).normalize('NFC').replace(/\s+/g, ' ').trim();

  // Preserve trailing " · <disambiguator>" so same-name pairs never collide after trimming
  let suffix = '';
  const sepIdx = s.lastIndexOf(' · ');
  if (sepIdx !== -1) {
    suffix = s.slice(sepIdx);
    s = s.slice(0, sepIdx).trim();
  }

  for (let i = 0; i < STOP_ABBREV_RULES.length; i++) {
    s = s.replace(STOP_ABBREV_RULES[i][0], STOP_ABBREV_RULES[i][1]);
  }
  s = s.replace(/\s+/g, ' ').trim();

  // Only strip non-semantic parentheticals if base is still long; keep short meaningful ones like (cổng sau)
  if (s.length > 26) {
    s = s.replace(/\s*\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
  }

  if (s.length > 22) {
    s = s
      .replace(/^(?:Cạnh|Gần|Trước|Sau|Qua)\s+/i, '')
      .replace(/\bSố\s+nhà\s+/gi, '')
      .replace(/\bTòa\s+nhà\s+/gi, '')
      .replace(/\bĐường\s+/gi, '')
      .replace(/\s+\d+\s*m\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  if (s.length > 24 && s.indexOf(' -> ') !== -1) {
    s = s.split(' -> ')[0].trim();
  }

  if (s.length > 24 && s.indexOf(' - ') !== -1 && !/^(?:↔\s+)?Ngã\s+[34tưba]/i.test(s)) {
    const parts = s.split(' - ').map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const head = parts[0];
      const tail = parts[parts.length - 1];
      s = head.length <= 24 ? head : tail.length < head.length ? tail : head;
    }
  }

  if (s.length > 0) {
    s = s.charAt(0).toUpperCase() + s.slice(1);
  }

  if (!suffix) {
    return sliceUtf8(s, maxBytes);
  }

  const suffixBytes = utf8ByteLength(suffix);
  const baseBudget = Math.max(12, maxBytes - suffixBytes);
  const trimmedBase = utf8ByteLength(s) > baseBudget ? sliceUtf8(s, baseBudget) : s;
  const combined = (trimmedBase + suffix).trim();
  return utf8ByteLength(combined) <= maxBytes ? combined : sliceUtf8(combined, maxBytes);
}

export function shortenDestName(dest, maxBytes = 30) {
  if (!dest) return '';
  let s = String(dest).normalize('NFC').replace(/\s+/g, ' ').trim();
  s = s.replace(/\s*\([^)]*\)/g, '');
  for (let i = 0; i < STOP_ABBREV_RULES.length; i++) {
    s = s.replace(STOP_ABBREV_RULES[i][0], STOP_ABBREV_RULES[i][1]);
  }
  s = s.replace(/^(?:BX|ĐTC)\s+/i, (m) => m.toUpperCase()).replace(/\s+/g, ' ').trim();
  if (s.length > 20 && s.indexOf(' - ') !== -1) {
    s = s.split(' - ')[0].trim();
  }
  return sliceUtf8(s, maxBytes);
}

export function unpackCompactStops(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map((row) => {
    const [id, name, lat, lng, fleet, code, dirMask, addr, street] = row;
    const dm = typeof dirMask === 'number' ? dirMask : 3;
    const cd = code || '';
    return {
      id,
      name: shortenStopName(name),
      rawName: name || '',
      lat: Number(lat),
      lng: Number(lng),
      routes: fleet ? String(fleet).split(',').map((x) => x.trim()).filter(Boolean) : [],
      code: cd,
      isInternal: cd === 'VB-INT' || Number(id) >= 100000,
      dirMask: dm,
      dir: dm === 2 ? 1 : 0,
      addr: addr || '',
      street: street || ''
    };
  });
}

export function buildRouteIndex(routes) {
  const byId = Object.create(null);
  const byVbId = Object.create(null);
  const byNo = Object.create(null);
  if (!Array.isArray(routes)) return { byId, byVbId, byNo };

  for (let i = 0; i < routes.length; i++) {
    const r = routes[i];
    if (!r) continue;
    const varsMap = Object.create(null);
    const vars = Array.isArray(r.vars) ? r.vars : [];
    for (let j = 0; j < vars.length; j++) {
      const v = vars[j];
      varsMap[v.id] = {
        id: v.id,
        out: Boolean(v.out),
        short: shortenDestName(v.short || v.end || '')
      };
    }
    const entry = {
      id: r.id,
      vbId: typeof r.vbId === 'number' ? r.vbId : null,
      vbNo: r.vbNo ? String(r.vbNo).trim() : '',
      no: String(r.no || '').trim(),
      name: r.name || '',
      outDest: shortenDestName(r.outDest || ''),
      inDest: shortenDestName(r.inDest || ''),
      vars: varsMap
    };
    byId[r.id] = entry;
    if (entry.vbId !== null) {
      byVbId[entry.vbId] = entry;
    }
    if (entry.no) {
      byNo[entry.no.toUpperCase()] = entry;
    }
    if (entry.vbNo) {
      byNo[entry.vbNo.toUpperCase()] = entry;
    }
  }
  return { byId, byVbId, byNo };
}

export function filterNearbyFromList(list, lat, lng, dis, route) {
  const scored = [];
  const routeNorm = (route || '').trim().toUpperCase();
  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    if (routeNorm && !s.routes.some((r) => r.toUpperCase() === routeNorm)) continue;
    const dist = haversineMeters(lat, lng, s.lat, s.lng);
    if (dist <= dis) {
      scored.push({
        id: s.id,
        name: s.name,
        lat: s.lat,
        lng: s.lng,
        dist,
        dir: s.dir || 0,
        code: s.code || '',
        isInternal: Boolean(s.isInternal),
        routes: s.routes
      });
    }
  }
  scored.sort((a, b) => a.dist - b.dist);
  return scored;
}

export function normalizeEbmsPredictions(rawPreds, routeIndex) {
  const etas = [];
  if (!Array.isArray(rawPreds)) {
    return { etas: [], dt: [] };
  }

  for (let i = 0; i < rawPreds.length; i++) {
    const g = rawPreds[i];
    if (!g) continue;
    const routeId = Number(g.r);
    const varId = Number(g.v);
    const rMeta =
      (routeIndex && routeIndex.byId && routeIndex.byId[routeId]) ||
      (routeIndex && routeIndex.byNo && g.rNo && routeIndex.byNo[String(g.rNo).trim().toUpperCase()]) ||
      null;
    const routeNo = String(g.rNo || (rMeta ? rMeta.no : '') || '').trim();
    if (!routeNo) continue;

    const vMeta = rMeta && rMeta.vars ? rMeta.vars[varId] : null;
    let dir = 1;
    if (vMeta) {
      dir = vMeta.out ? 1 : 2;
    } else if (varId === 2) {
      dir = 2;
    }

    const predDest = shortenDestName(g.vN || '');
    const outDest = (rMeta && rMeta.outDest) || (dir === 1 ? predDest : '');
    const inDest = (rMeta && rMeta.inDest) || (dir === 2 ? predDest : '');
    const dest = predDest || (dir === 2 ? inDest : outDest);

    const arrs = Array.isArray(g.arrs) ? g.arrs : [];
    for (let j = 0; j < arrs.length; j++) {
      const a = arrs[j];
      if (!a) continue;
      const sec = Math.round(Number(a.t));
      if (!Number.isFinite(sec) || sec < 0) continue;
      const dist = Math.round(Number(a.d) || 0);
      const speed = Math.round(Number(a.s) || 0);
      const plate = String(a.v || '').trim();
      etas.push({
        route: routeNo,
        routeId,
        varId,
        dir,
        dest,
        outDest,
        inDest,
        sec,
        dist,
        speed,
        plate
      });
    }
  }

  etas.sort((a, b) => a.sec - b.sec);

  const dt = etas.map((e) => ({
    Fleet: e.route,
    FleetCode: `${e.route} (${e.dir === 2 ? 'Về' : 'Đi'} ${e.dest})`,
    TimeRemained: e.sec,
    PartRemained: e.dist,
    Speed: e.speed,
    BienKiemSoat: e.plate,
    dir: e.dir,
    outDest: e.outDest,
    inDest: e.inDest
  }));

  return { etas, dt };
}

export async function decryptVinbusHex(hex) {
  if (typeof hex !== 'string' || hex.length < 34 || hex.length % 2 !== 0) {
    throw new Error('Invalid VinBus hex payload');
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  }
  const iv = bytes.subarray(0, 16);
  const ciphertext = bytes.subarray(16);
  if (!vbKeyPromise) {
    vbKeyPromise = crypto.subtle.importKey(
      'raw',
      utf8Encoder.encode(VINBUS_WEB_KEY),
      { name: 'AES-CBC' },
      false,
      ['decrypt']
    );
  }
  const key = await vbKeyPromise;
  const plain = await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, key, ciphertext);
  const text = utf8Decoder.decode(plain);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export function normalizeVinbusGrouped(grouped, routeIndex) {
  const etas = [];
  const routes = [];
  if (!Array.isArray(grouped)) {
    return { etas: [], dt: [], routes: [] };
  }

  for (let i = 0; i < grouped.length; i++) {
    const g = grouped[i];
    if (!g) continue;
    const rawRouteId = Number(g.routeId);
    const rawNo = String(g.routeNo || '').trim();
    const rawKey = rawNo.toUpperCase();

    const aliasNo = VINBUS_ROUTE_ALIASES[rawKey];
    const rMeta =
      (routeIndex && routeIndex.byVbId && routeIndex.byVbId[rawRouteId]) ||
      (routeIndex && routeIndex.byId && routeIndex.byId[rawRouteId]) ||
      (routeIndex && routeIndex.byNo && rawKey && routeIndex.byNo[rawKey]) ||
      (routeIndex && routeIndex.byNo && aliasNo && routeIndex.byNo[aliasNo.toUpperCase()]) ||
      null;

    const routeNo = (rMeta && rMeta.no) || aliasNo || rawNo;
    if (!routeNo) continue;

    const nameParts = String(g.routeName || '').normalize('NFC').split(/\s+-\s+/);
    const fallbackIn = nameParts.length >= 2 ? shortenDestName(nameParts[0]) : '';
    const fallbackOut = nameParts.length >= 2 ? shortenDestName(nameParts[nameParts.length - 1]) : '';

    const outDest = rMeta ? rMeta.outDest : fallbackOut;
    const inDest = rMeta ? rMeta.inDest : fallbackIn;

    const gDir = Number(g.direction ?? 0);
    const dir = gDir === 1 || !inDest ? 1 : 2;
    const dest = dir === 2 && inDest ? inDest : outDest || fallbackOut || fallbackIn;

    const items = Array.isArray(g.list) ? g.list : [];
    const liveVehicles = [];
    const scheduled = [];

    for (let j = 0; j < items.length; j++) {
      const b = items[j];
      if (!b) continue;
      const sec = Math.round(Number(b.time));
      if (!Number.isFinite(sec) || sec < 0) continue;

      if (b.type === 0) {
        const bDir = (b.direction ?? gDir) === 1 || !inDest ? 1 : 2;
        const bDest = bDir === 2 && inDest ? inDest : outDest || fallbackOut || fallbackIn;
        liveVehicles.push({
          route: routeNo,
          routeId: rMeta ? rMeta.id : rawRouteId,
          dir: bDir,
          dest: bDest,
          outDest,
          inDest,
          sec,
          dist: Math.round(Number(b.distance) || 0),
          speed: Math.round(Number(b.speed) || 0),
          plate: String(b.vehicleNumber || b.busId || '').trim(),
          lastUpdateTime: b.lastUpdateTime || null
        });
      } else if (b.type === 1) {
        scheduled.push({
          sec,
          min: Math.max(0, Math.round(sec / 60)),
          departureTime: String(b.status || '').trim(),
          info: String(b.info || '').trim()
        });
      }
    }

    liveVehicles.sort((a, b) => a.sec - b.sec);
    scheduled.sort((a, b) => a.sec - b.sec);

    for (let j = 0; j < liveVehicles.length; j++) {
      liveVehicles[j].afterSeconds =
        j + 1 < liveVehicles.length ? liveVehicles[j + 1].sec : null;
      etas.push(liveVehicles[j]);
    }

    routes.push({
      route: routeNo,
      routeId: rMeta ? rMeta.id : rawRouteId,
      dir,
      dest,
      outDest,
      inDest,
      live: liveVehicles.length > 0,
      statusCode: g.statusCode ?? null,
      message: g.message ? String(g.message).trim() : null,
      scheduled
    });
  }

  etas.sort((a, b) => a.sec - b.sec);

  const dt = etas.map((e) => ({
    Fleet: e.route,
    FleetCode: `${e.route} (${e.dir === 2 ? 'Về' : 'Đi'} ${e.dest})`,
    TimeRemained: e.sec,
    PartRemained: e.dist,
    Speed: e.speed,
    BienKiemSoat: e.plate,
    dir: e.dir,
    outDest: e.outDest,
    inDest: e.inDest
  }));

  return { etas, dt, routes };
}

function indexCatalogById(stops) {
  const m = new Map();
  for (let i = 0; i < stops.length; i++) {
    m.set(stops[i].id, stops[i]);
  }
  return m;
}

async function loadCatalog(cache, ctx, origin) {
  if (memCatalog && memCatalog.length > 1000 && Date.now() - memCatalogTs < CATALOG_TTL_MS) {
    return { stops: memCatalog, byId: memCatalogById, source: 'hcmc-catalog-mem' };
  }

  const cacheKey = new Request(`${origin}/_hcmc_catalog_${CACHE_VER}`, { method: 'GET' });
  const cached = await cache.match(cacheKey);
  if (cached) {
    try {
      const raw = await cached.json();
      if (Array.isArray(raw) && raw.length > 1000) {
        memCatalog = unpackCompactStops(raw);
        memCatalogById = indexCatalogById(memCatalog);
        memCatalogTs = Date.now();
        return { stops: memCatalog, byId: memCatalogById, source: 'hcmc-catalog-edge' };
      }
    } catch {}
  }

  try {
    const res = await fetch(STOPS_URL, {
      headers: { Accept: 'application/json', 'User-Agent': 'HCMCBus-Worker/2.0' },
      signal: AbortSignal.timeout(8000)
    });
    if (res.ok) {
      const text = await res.text();
      const raw = JSON.parse(text);
      if (Array.isArray(raw) && raw.length > 1000) {
        memCatalog = unpackCompactStops(raw);
        memCatalogById = indexCatalogById(memCatalog);
        memCatalogTs = Date.now();
        ctx.waitUntil(
          cache.put(cacheKey, new Response(text, { headers: corsHeaders('public, max-age=86400') }))
        );
        return { stops: memCatalog, byId: memCatalogById, source: 'hcmc-catalog' };
      }
    }
  } catch {}

  return { stops: [], byId: null, source: 'empty' };
}

async function loadRoutes(cache, ctx, origin) {
  if (memRoutesRaw && memRouteIndex && Date.now() - memRoutesTs < CATALOG_TTL_MS) {
    return { routes: memRoutesRaw, index: memRouteIndex, source: 'hcmc-routes-mem' };
  }

  const cacheKey = new Request(`${origin}/_hcmc_routes_${CACHE_VER}`, { method: 'GET' });
  const cached = await cache.match(cacheKey);
  if (cached) {
    try {
      const raw = await cached.json();
      if (Array.isArray(raw) && raw.length > 50) {
        memRoutesRaw = raw;
        memRouteIndex = buildRouteIndex(raw);
        memRoutesTs = Date.now();
        return { routes: raw, index: memRouteIndex, source: 'hcmc-routes-edge' };
      }
    } catch {}
  }

  try {
    const res = await fetch(ROUTES_URL, {
      headers: { Accept: 'application/json', 'User-Agent': 'HCMCBus-Worker/2.0' },
      signal: AbortSignal.timeout(8000)
    });
    if (res.ok) {
      const text = await res.text();
      const raw = JSON.parse(text);
      if (Array.isArray(raw) && raw.length > 50) {
        memRoutesRaw = raw;
        memRouteIndex = buildRouteIndex(raw);
        memRoutesTs = Date.now();
        ctx.waitUntil(
          cache.put(cacheKey, new Response(text, { headers: corsHeaders('public, max-age=86400') }))
        );
        return { routes: raw, index: memRouteIndex, source: 'hcmc-routes' };
      }
    }
  } catch {}

  return { routes: [], index: { byId: {}, byVbId: {}, byNo: {} }, source: 'empty' };
}

async function fetchVinbusArrivals(stationId, isInternalStation) {
  const q = new URLSearchParams({
    regionCode: 'hcm',
    stationId: String(stationId),
    group: '1',
    isInternalStation: isInternalStation ? '1' : '0'
  });
  const targetUrl = `${VINBUS_BASE}/client/station/estimate_bus_to_station?${q}`;
  const res = await fetch(targetUrl, {
    method: 'GET',
    headers: VINBUS_HEADERS,
    signal: AbortSignal.timeout(8000)
  });
  const text = await res.text();
  let payload;
  try {
    const parsed = JSON.parse(text);
    payload = typeof parsed === 'string' ? await decryptVinbusHex(parsed) : parsed;
  } catch {
    return { ok: false, error: 'Invalid VinBus response', status: res.status };
  }
  if (!res.ok) {
    return { ok: false, error: `VinBus HTTP ${res.status}`, status: res.status, payload };
  }
  return { ok: true, data: Array.isArray(payload) ? payload : [] };
}

async function fetchEbmsPredictions(stationId) {
  const targetUrl = `${EBMS_BASE}/prediction/predictbystopid/${encodeURIComponent(stationId)}`;
  const res = await fetch(targetUrl, {
    method: 'GET',
    headers: EBMS_HEADERS,
    signal: AbortSignal.timeout(8000)
  });
  const text = await res.text();
  if (res.status === 403 || text.toLowerCase().includes('attention required')) {
    return { blocked: true, status: res.status, directUrl: targetUrl };
  }
  if (!res.ok) {
    return { error: `Upstream HTTP ${res.status}`, status: res.status };
  }
  try {
    const json = text.trim() ? JSON.parse(text) : [];
    return { ok: true, data: Array.isArray(json) ? json : [] };
  } catch {
    return { error: 'Non-JSON upstream response', status: res.status };
  }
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

      if (url.pathname === '/routes') {
        const { routes, source } = await loadRoutes(cache, ctx, url.origin);
        if (routes.length === 0) {
          return new Response(JSON.stringify({ error: 'Routes unavailable', count: 0, routes: [] }), {
            status: 502,
            headers: corsHeaders('no-store')
          });
        }
        return new Response(JSON.stringify({ count: routes.length, source, routes }), {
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

        const sourceParam = (url.searchParams.get('source') || 'auto').toLowerCase();
        const internalParam = url.searchParams.get('internal');
        const sidNum = Number(stationId);

        const [routeData, catalogData] = await Promise.all([
          loadRoutes(cache, ctx, url.origin),
          internalParam === null ? loadCatalog(cache, ctx, url.origin) : Promise.resolve({ byId: null })
        ]);

        let isInternal = false;
        if (internalParam !== null) {
          isInternal = internalParam === '1' || internalParam === 'true';
        } else {
          const catStop = catalogData.byId ? catalogData.byId.get(sidNum) : null;
          isInternal = catStop ? Boolean(catStop.isInternal) : sidNum >= 100000;
        }

        const cacheKey = new Request(
          `${url.origin}/eta?v=${CACHE_VER}&stationId=${stationId}&source=${encodeURIComponent(sourceParam)}&internal=${isInternal ? 1 : 0}`,
          { method: 'GET' }
        );
        const cached = await cache.match(cacheKey);
        if (cached) return cached;

        let vinbusEmptyOk = false;

        // 1. VinBus primary (unless caller explicitly requested EBMS)
        if (sourceParam !== 'ebms') {
          try {
            const vb = await fetchVinbusArrivals(stationId, isInternal);
            if (vb.ok && vb.data.length > 0) {
              const { etas, dt, routes } = normalizeVinbusGrouped(vb.data, routeData.index);
              const body = {
                success: true,
                st: true,
                source: 'vinbus',
                isInternalStation: isInternal,
                etas,
                dt,
                routes,
                ...(etas.length === 0 ? { msg: 'No live buses' } : {})
              };
              const resp = new Response(JSON.stringify(body), {
                headers: corsHeaders('public, max-age=15')
              });
              ctx.waitUntil(cache.put(cacheKey, resp.clone()));
              return resp;
            }
            if (vb.ok && vb.data.length === 0) {
              vinbusEmptyOk = true;
            }
          } catch {}

          if (sourceParam === 'vinbus' || isInternal) {
            return new Response(
              JSON.stringify({
                success: true,
                st: true,
                source: 'vinbus',
                isInternalStation: isInternal,
                etas: [],
                dt: [],
                routes: [],
                msg: 'No live buses'
              }),
              { headers: corsHeaders('public, max-age=15') }
            );
          }
        }

        // 2. EBMS fallback (or explicit source=ebms)
        let upstream;
        try {
          upstream = await fetchEbmsPredictions(stationId);
        } catch (err) {
          upstream = { error: String(err) };
        }

        if (!upstream.ok && vinbusEmptyOk) {
          const body = {
            success: true,
            st: true,
            source: 'vinbus',
            isInternalStation: isInternal,
            etas: [],
            dt: [],
            routes: [],
            msg: 'No live buses'
          };
          const resp = new Response(JSON.stringify(body), {
            headers: corsHeaders('public, max-age=15')
          });
          ctx.waitUntil(cache.put(cacheKey, resp.clone()));
          return resp;
        }

        if (upstream.blocked) {
          return new Response(
            JSON.stringify({
              error: 'Upstream EBMS blocked by Cloudflare WAF',
              code: 'CF_WAF_403',
              directUrl: upstream.directUrl
            }),
            { status: 502, headers: corsHeaders('no-store') }
          );
        }

        if (!upstream.ok) {
          return new Response(
            JSON.stringify({ error: 'Upstream EBMS prediction rejected', upstream }),
            { status: 502, headers: corsHeaders('no-store') }
          );
        }

        const { etas, dt } = normalizeEbmsPredictions(upstream.data, routeData.index);
        const body = {
          success: true,
          st: true,
          source: 'ebms',
          isInternalStation: false,
          etas,
          dt,
          ...(etas.length === 0 ? { msg: 'No live buses' } : {})
        };
        const resp = new Response(JSON.stringify(body), {
          headers: corsHeaders('public, max-age=10')
        });
        ctx.waitUntil(cache.put(cacheKey, resp.clone()));
        return resp;
      }

      return new Response(
        JSON.stringify({
          service: 'hcmcbus-proxy',
          ok: true,
          version: '2.0',
          upstreams: ['vbservice-api.vinbus.vn', 'apicms.ebms.vn']
        }),
        { headers: corsHeaders('no-store') }
      );
    } catch (err) {
      return new Response(JSON.stringify({ error: String(err) }), {
        status: 502,
        headers: corsHeaders('no-store')
      });
    }
  }
};
