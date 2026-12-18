/**
 * TimBuyt — Unified Cloudflare Worker for Hanoi & Ho Chi Minh City (v6.0)
 *
 * Serves both regions from one Worker endpoint:
 *   - Hanoi (hn): 4,737 stops & 181 routes (TimBus + VinBus HN)
 *   - Ho Chi Minh City (hcm): 5,997 stops & 186 routes (EBMS + VinBus HCM)
 *
 * Live ETA architecture:
 *   - Primary (HN & HCMC): VinBus API (https://vbservice-api.vinbus.vn, HTTPS-native,
 *     zero Cloudflare blocking, AES-256-CBC decrypted in-Worker, 15s edge cache).
 *     Covers Transerco, Liên Ninh, VinBus electric E01-E11, CNG, Metro & HCMC routes.
 *   - Automatic fallback: TimBus (timbus.vn) for Hanoi; EBMS (apicms.ebms.vn) for HCMC
 *     (returning CF_WAF_403 + directUrl if datacenter IP is blocked).
 *
 * Endpoints:
 *   GET /                                              -> health check (version: 6.0)
 *   GET /nearby?lat=...&lng=...&dis=1500[&city=auto|hn|hcm][&route=...]
 *                                                      -> GPS nearby stops (auto-detects city)
 *   GET /eta?stationId=...[&city=hn|hcm][&internal=0|1][&source=auto|vinbus|legacy]
 *                                                      -> live ETAs (VinBus primary + fallback)
 *   GET /stops[?city=hn|hcm]                           -> full stop catalog (12h edge cache)
 *   GET /routes[?city=hn|hcm]                          -> full route catalog (12h edge cache)
 */

const RAW_BASE = 'https://raw.githubusercontent.com/thisismartinn/vnbus-pebble/main/data';
const CACHE_VER = 'timbuyt-v6.0';

const TIMBUS_BASE = 'http://timbus.vn/Engine/Business';
const EBMS_BASE = 'https://apicms.ebms.vn';
const VINBUS_BASE = 'https://vbservice-api.vinbus.vn';
const VINBUS_ORIGIN = 'https://maps.vinbus.vn';
const VINBUS_WEB_KEY = 'ViNbus2o21#K3(y)th3BUSNiElectric';

const CITY_CFG = {
  hn: {
    code: 'hn',
    stopsUrl: `${RAW_BASE}/hanoi-stops.json`,
    routesUrl: `${RAW_BASE}/hanoi-routes.json`,
    minStops: 1000
  },
  hcm: {
    code: 'hcm',
    stopsUrl: `${RAW_BASE}/hcmc-stops.json`,
    routesUrl: `${RAW_BASE}/hcmc-routes.json`,
    minStops: 1000
  }
};

const HANOI_BOUNDS = { minLat: 20.53, maxLat: 21.40, minLng: 105.28, maxLng: 106.05 };
const HCMC_MAINLAND_BOUNDS = { minLat: 10.30, maxLat: 11.60, minLng: 106.00, maxLng: 107.65 };
const HCMC_CONDAO_BOUNDS = { minLat: 8.60, maxLat: 8.80, minLng: 106.50, maxLng: 106.75 };

const TIMBUS_HEADERS = {
  Accept: 'application/json, text/javascript, */*; q=0.01',
  'Accept-Language': 'vi-VN,vi;q=0.9,en;q=0.8',
  'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
  Origin: 'http://timbus.vn',
  Referer: 'http://timbus.vn/',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'X-Requested-With': 'XMLHttpRequest'
};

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

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();
let vbKeyPromise = null;

const CATALOG_TTL_MS = 12 * 60 * 60 * 1000;
const memState = {
  hn: { catalog: null, byId: null, catalogTs: 0, routesRaw: null, routeIndex: null, routesTs: 0 },
  hcm: { catalog: null, byId: null, catalogTs: 0, routesRaw: null, routeIndex: null, routesTs: 0 }
};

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

export function inHanoiBounds(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return (
    lat >= HANOI_BOUNDS.minLat &&
    lat <= HANOI_BOUNDS.maxLat &&
    lng >= HANOI_BOUNDS.minLng &&
    lng <= HANOI_BOUNDS.maxLng
  );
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

export function detectCity(lat, lng, requestedCity) {
  const req = (requestedCity || '').trim().toLowerCase();
  if (req === 'hn' || req === 'hcm') return req;
  if (inHanoiBounds(lat, lng)) return 'hn';
  if (inHcmcBounds(lat, lng)) return 'hcm';
  return null;
}

const STOP_ABBREV_RULES = [
  [/Trạm\s+Trung\s+chuyển\s+trên\s+đường\s+/gi, 'ĐTC '],
  [/Trạm\s+Trung\s+chuyển\s+/gi, 'ĐTC '],
  [/Điểm\s+trung\s+chuyển/gi, 'ĐTC'],
  [/Điểm\s+đầu\s+cuối\s+/gi, 'ĐĐC '],
  [/Trung\s+tâm\s+Thương\s+mại/gi, 'TTTM'],
  [/Đài\s+Truyền\s+hình/gi, 'Đài TH'],
  [/Sân\s+bay\s+Tân\s+Sơn\s+Nhất/gi, 'SB TSN'],
  [/Sân\s+bay\s+Nội\s+Bài/gi, 'SB Nội Bài'],
  [/Khu\s+công\s+nghệ\s+cao/gi, 'KCNC'],
  [/Khu\s+chế\s+xuất\s+/gi, 'KCX '],
  [/Khu\s+công\s+nghiệp/gi, 'KCN'],
  [/Khu\s+đô\s+thị/gi, 'KĐT'],
  [/Khu\s+dân\s+cư/gi, 'KDC'],
  [/Khu\s+tập\s+thể/gi, 'KTT'],
  [/Tập\s+thể/gi, 'TT'],
  [/Bến\s+xe\s+buýt\s+/gi, 'BX '],
  [/Bến\s+xe\s+/gi, 'BX '],
  [/Bến\s+xe\b/gi, 'BX'],
  [/Vòng\s+xoay\s+/gi, 'VX '],
  [/Giáo\s+dục\s+thường\s+xuyên/gi, 'GDTX'],
  [/Tòa\s+án\s+Nhân\s+dân/gi, 'TAND'],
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
  [/Sân\s+vận\s+động/gi, 'SVĐ'],
  [/Ủy\s+ban\s+Nhân\s+dân/gi, 'UBND'],
  [/Cửa\s+hàng\s+xăng\s+dầu/gi, 'Cây xăng'],
  [/Vật\s+liệu\s+xây\s+dựng/gi, 'VLXD'],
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
  [/Của\s+hàng/gi, 'CH'],
  [/Thành\s+phố/gi, 'TP'],
  [/Hồ\s+Chí\s+Minh/gi, 'HCM'],
  [/Hà\s+Nội/gi, 'HN'],
  [/Việt\s+Nam/gi, 'VN'],
  [/Thể\s+dục\s+thể\s+thao/gi, 'TDTT'],
  [/Đa\s+khoa/gi, 'ĐK'],
  [/Quốc\s+gia/gi, 'QG']
];

export function shortenStopName(name, maxBytes = 44) {
  if (!name) return '';
  let s = String(name).normalize('NFC').replace(/\s+/g, ' ').trim();

  // Preserve trailing " · <bay/disambiguator>" so same-name pairs never collide after trimming
  let suffix = '';
  const sepIdx = s.lastIndexOf(' · ');
  if (sepIdx !== -1) {
    suffix = s.slice(sepIdx);
    s = s.slice(0, sepIdx).trim();
  }

  s = s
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

  if (s.length > 26) {
    s = s.replace(/\s*\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
  }

  for (let i = 0; i < STOP_ABBREV_RULES.length; i++) {
    s = s.replace(STOP_ABBREV_RULES[i][0], STOP_ABBREV_RULES[i][1]);
  }
  s = s.replace(/^↔\s+(?:Số\s+nhà|Số)\s+/i, '↔ ');
  s = s.replace(/\s+/g, ' ').trim();

  if (s.length >= 16) {
    s = s
      .replace(/^(?:Cạnh|Gần|Trước|Sau|Qua)\s+/i, '')
      .replace(/\bSố\s+nhà\s+/gi, '')
      .replace(/\bTòa\s+nhà\s+/gi, '')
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
      s = /^\d/.test(tail) ? tail : head.length <= 24 ? head : tail.length < head.length ? tail : head;
    }
  }

  if (s.length > 24 && s.indexOf(',') !== -1) {
    const parts = s.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const numbered = parts.find((p) => /^\d+[A-Z]?\s+\S/i.test(p) && p.length <= 24);
      if (numbered) {
        s = /^↔\s/.test(parts[0]) && !/^↔\s/.test(numbered) ? `↔ ${numbered}` : numbered;
      } else if (parts[0].length >= 6) {
        s = parts[0];
      }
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

export function shortenDestName(dest, maxBytes = 32) {
  if (!dest) return '';
  let s = String(dest).normalize('NFC').replace(/\s+/g, ' ').trim();
  s = s.replace(/\s*\([^)]*\)/g, '');
  for (let i = 0; i < STOP_ABBREV_RULES.length; i++) {
    s = s.replace(STOP_ABBREV_RULES[i][0], STOP_ABBREV_RULES[i][1]);
  }
  s = s.replace(/^(?:BX|ĐTC)\s+/i, (m) => m.toUpperCase()).replace(/\s+/g, ' ').trim();
  if (s.length > 22 && s.indexOf(' - ') !== -1) {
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
    if (entry.vbId !== null) byVbId[entry.vbId] = entry;
    if (entry.no) byNo[entry.no.toUpperCase()] = entry;
    if (entry.vbNo) byNo[entry.vbNo.toUpperCase()] = entry;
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

export function parseTimbusFleetCode(fc) {
  const raw = String(fc || '');
  const open = raw.indexOf('(');
  if (open !== -1) {
    let close = raw.lastIndexOf(')');
    if (close <= open) close = raw.length;
    const inside = raw.slice(open + 1, close).trim();
    const m = inside.match(/^(Đi|Về|Chiều\s+đi|Chiều\s+về)\s+(.+)$/i);
    if (m) {
      return {
        dir: /về/i.test(m[1]) ? 2 : 1,
        dest: shortenDestName(m[2].trim())
      };
    }
    return { dir: 1, dest: shortenDestName(inside) };
  }
  return { dir: 1, dest: shortenDestName(raw) };
}

export function normalizeTimbusDt(dtArray, routeIndex) {
  const etas = [];
  if (!Array.isArray(dtArray)) return { etas: [], dt: [] };
  for (let i = 0; i < dtArray.length; i++) {
    const row = dtArray[i];
    const sec = parseInt(row.TimeRemained, 10);
    if (!Number.isFinite(sec) || sec < 0) continue;
    const routeNo = String(row.Fleet || '').trim();
    if (!routeNo) continue;
    const parsed = parseTimbusFleetCode(row.FleetCode);
    const rMeta = routeIndex && routeIndex.byNo ? routeIndex.byNo[routeNo.toUpperCase()] : null;
    const outDest = (rMeta && rMeta.outDest) || (parsed.dir === 1 ? parsed.dest : '');
    const inDest = (rMeta && rMeta.inDest) || (parsed.dir === 2 ? parsed.dest : '');
    etas.push({
      route: routeNo,
      routeId: rMeta ? rMeta.id : null,
      dir: parsed.dir,
      dest: parsed.dest,
      outDest,
      inDest,
      sec,
      dist: Math.round(Number(row.PartRemained) || 0),
      speed: Math.round(Number(row.Speed) || 0),
      plate: String(row.BienKiemSoat || '').trim()
    });
  }
  etas.sort((a, b) => a.sec - b.sec);
  return { etas, dt: dtArray };
}

export function normalizeEbmsPredictions(rawPreds, routeIndex) {
  const etas = [];
  if (!Array.isArray(rawPreds)) return { etas: [], dt: [] };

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
    if (vMeta) dir = vMeta.out ? 1 : 2;
    else if (varId === 2) dir = 2;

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
      etas.push({
        route: routeNo,
        routeId,
        varId,
        dir,
        dest,
        outDest,
        inDest,
        sec,
        dist: Math.round(Number(a.d) || 0),
        speed: Math.round(Number(a.s) || 0),
        plate: String(a.v || '').trim()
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

    const outDest = (rMeta && rMeta.outDest) || fallbackOut;
    const inDest = (rMeta && rMeta.inDest) || fallbackIn;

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
  for (let i = 0; i < stops.length; i++) m.set(stops[i].id, stops[i]);
  return m;
}

async function loadCatalog(city, cache, ctx, origin) {
  const cfg = CITY_CFG[city] || CITY_CFG.hn;
  const mem = memState[cfg.code];

  if (mem.catalog && mem.catalog.length >= cfg.minStops && Date.now() - mem.catalogTs < CATALOG_TTL_MS) {
    return { stops: mem.catalog, byId: mem.byId, source: `${cfg.code}-catalog-mem` };
  }

  const cacheKey = new Request(`${origin}/_${cfg.code}_catalog_${CACHE_VER}`, { method: 'GET' });
  const cached = await cache.match(cacheKey);
  if (cached) {
    try {
      const raw = await cached.json();
      if (Array.isArray(raw) && raw.length >= cfg.minStops) {
        mem.catalog = unpackCompactStops(raw);
        mem.byId = indexCatalogById(mem.catalog);
        mem.catalogTs = Date.now();
        return { stops: mem.catalog, byId: mem.byId, source: `${cfg.code}-catalog-edge` };
      }
    } catch {}
  }

  try {
    const res = await fetch(cfg.stopsUrl, {
      headers: { Accept: 'application/json', 'User-Agent': 'TimBuyt-Worker/6.0' },
      signal: AbortSignal.timeout(8000)
    });
    if (res.ok) {
      const text = await res.text();
      const raw = JSON.parse(text);
      if (Array.isArray(raw) && raw.length >= cfg.minStops) {
        mem.catalog = unpackCompactStops(raw);
        mem.byId = indexCatalogById(mem.catalog);
        mem.catalogTs = Date.now();
        ctx.waitUntil(
          cache.put(cacheKey, new Response(text, { headers: corsHeaders('public, max-age=86400') }))
        );
        return { stops: mem.catalog, byId: mem.byId, source: `${cfg.code}-catalog` };
      }
    }
  } catch {}

  return { stops: [], byId: null, source: 'empty' };
}

async function loadRoutes(city, cache, ctx, origin) {
  const cfg = CITY_CFG[city] || CITY_CFG.hn;
  const mem = memState[cfg.code];

  if (mem.routesRaw && mem.routeIndex && Date.now() - mem.routesTs < CATALOG_TTL_MS) {
    return { routes: mem.routesRaw, index: mem.routeIndex, source: `${cfg.code}-routes-mem` };
  }

  const cacheKey = new Request(`${origin}/_${cfg.code}_routes_${CACHE_VER}`, { method: 'GET' });
  const cached = await cache.match(cacheKey);
  if (cached) {
    try {
      const raw = await cached.json();
      if (Array.isArray(raw) && raw.length > 50) {
        mem.routesRaw = raw;
        mem.routeIndex = buildRouteIndex(raw);
        mem.routesTs = Date.now();
        return { routes: raw, index: mem.routeIndex, source: `${cfg.code}-routes-edge` };
      }
    } catch {}
  }

  try {
    const res = await fetch(cfg.routesUrl, {
      headers: { Accept: 'application/json', 'User-Agent': 'TimBuyt-Worker/6.0' },
      signal: AbortSignal.timeout(8000)
    });
    if (res.ok) {
      const text = await res.text();
      const raw = JSON.parse(text);
      if (Array.isArray(raw) && raw.length > 50) {
        mem.routesRaw = raw;
        mem.routeIndex = buildRouteIndex(raw);
        mem.routesTs = Date.now();
        ctx.waitUntil(
          cache.put(cacheKey, new Response(text, { headers: corsHeaders('public, max-age=86400') }))
        );
        return { routes: raw, index: mem.routeIndex, source: `${cfg.code}-routes` };
      }
    }
  } catch {}

  return { routes: [], index: { byId: {}, byVbId: {}, byNo: {} }, source: 'empty' };
}

async function fetchVinbusArrivals(city, stationId, isInternalStation) {
  const q = new URLSearchParams({
    regionCode: city === 'hcm' ? 'hcm' : 'hn',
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

async function fetchTimbusEta(stationId) {
  const res = await fetch(`${TIMBUS_BASE}/Vehicle/action.ashx`, {
    method: 'POST',
    headers: TIMBUS_HEADERS,
    body: `act=partremained&State=true&StationID=${encodeURIComponent(stationId)}&FleetOver=`,
    signal: AbortSignal.timeout(8000)
  });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { st: false, error: 'Non-JSON upstream response', status: res.status };
  }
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
        const cityParam = url.searchParams.get('city') || 'auto';

        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          return new Response(JSON.stringify({ error: 'Invalid lat/lng' }), {
            status: 400,
            headers: corsHeaders('no-store')
          });
        }

        const city = detectCity(lat, lng, cityParam);
        if (!city) {
          return new Response(
            JSON.stringify({ city: null, count: 0, catalogSize: 0, source: 'out-of-bounds', stops: [] }),
            { headers: corsHeaders('public, max-age=300') }
          );
        }

        const qLat = lat.toFixed(4);
        const qLng = lng.toFixed(4);
        const cacheKey = new Request(
          `${url.origin}/nearby?v=${CACHE_VER}&city=${city}&lat=${qLat}&lng=${qLng}&dis=${dis}&route=${encodeURIComponent(route)}`,
          { method: 'GET' }
        );
        const cached = await cache.match(cacheKey);
        if (cached) return cached;

        const { stops: catalog, source } = await loadCatalog(city, cache, ctx, url.origin);
        let stops = filterNearbyFromList(catalog, lat, lng, dis, route);
        if (stops.length === 0 && dis < 3000) {
          stops = filterNearbyFromList(catalog, lat, lng, 3000, route);
        }

        const payload = {
          city,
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
        const city = (url.searchParams.get('city') || 'hn').trim().toLowerCase() === 'hcm' ? 'hcm' : 'hn';
        const { stops: catalog, source } = await loadCatalog(city, cache, ctx, url.origin);
        if (catalog.length === 0) {
          return new Response(JSON.stringify({ error: 'Catalog unavailable', city, count: 0, stops: [] }), {
            status: 502,
            headers: corsHeaders('no-store')
          });
        }
        return new Response(JSON.stringify({ city, count: catalog.length, source, stops: catalog }), {
          headers: corsHeaders('public, max-age=43200')
        });
      }

      if (url.pathname === '/routes') {
        const city = (url.searchParams.get('city') || 'hn').trim().toLowerCase() === 'hcm' ? 'hcm' : 'hn';
        const { routes, source } = await loadRoutes(city, cache, ctx, url.origin);
        if (routes.length === 0) {
          return new Response(JSON.stringify({ error: 'Routes unavailable', city, count: 0, routes: [] }), {
            status: 502,
            headers: corsHeaders('no-store')
          });
        }
        return new Response(JSON.stringify({ city, count: routes.length, source, routes }), {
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

        const city = (url.searchParams.get('city') || 'hn').trim().toLowerCase() === 'hcm' ? 'hcm' : 'hn';
        const sourceParam = (url.searchParams.get('source') || 'auto').toLowerCase();
        const internalParam = url.searchParams.get('internal');
        const sidNum = Number(stationId);

        const [routeData, catalogData] = await Promise.all([
          loadRoutes(city, cache, ctx, url.origin),
          internalParam === null ? loadCatalog(city, cache, ctx, url.origin) : Promise.resolve({ byId: null })
        ]);

        let isInternal = false;
        if (internalParam !== null) {
          isInternal = internalParam === '1' || internalParam === 'true';
        } else {
          const catStop = catalogData.byId ? catalogData.byId.get(sidNum) : null;
          isInternal = catStop ? Boolean(catStop.isInternal) : sidNum >= 100000;
        }

        const cacheKey = new Request(
          `${url.origin}/eta?v=${CACHE_VER}&city=${city}&stationId=${stationId}&source=${encodeURIComponent(sourceParam)}&internal=${isInternal ? 1 : 0}`,
          { method: 'GET' }
        );
        const cached = await cache.match(cacheKey);
        if (cached) return cached;

        let vinbusEmptyOk = false;

        // 1. VinBus primary (both HN & HCMC) unless caller forced legacy upstream
        if (sourceParam !== 'legacy' && sourceParam !== 'timbus' && sourceParam !== 'ebms') {
          try {
            const vb = await fetchVinbusArrivals(city, stationId, isInternal);
            if (vb.ok && vb.data.length > 0) {
              const { etas, dt, routes } = normalizeVinbusGrouped(vb.data, routeData.index);
              const body = {
                success: true,
                st: true,
                city,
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
                city,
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

        // 2. Legacy fallback: TimBus (HN) or EBMS (HCMC)
        if (city === 'hn') {
          let tbPayload;
          try {
            tbPayload = await fetchTimbusEta(stationId);
          } catch (err) {
            tbPayload = { st: false, error: String(err) };
          }

          if (tbPayload && tbPayload.success === true && tbPayload.st === false && tbPayload.dt === null) {
            const body = {
              success: true,
              st: true,
              city: 'hn',
              source: 'timbus-fallback',
              isInternalStation: false,
              etas: [],
              dt: [],
              routes: [],
              msg: 'No live buses'
            };
            const resp = new Response(JSON.stringify(body), { headers: corsHeaders('public, max-age=10') });
            ctx.waitUntil(cache.put(cacheKey, resp.clone()));
            return resp;
          }

          if (tbPayload && tbPayload.st === true && Array.isArray(tbPayload.dt)) {
            const { etas, dt } = normalizeTimbusDt(tbPayload.dt, routeData.index);
            const body = {
              success: true,
              st: true,
              city: 'hn',
              source: 'timbus-fallback',
              isInternalStation: false,
              etas,
              dt,
              routes: [],
              ...(etas.length === 0 ? { msg: 'No live buses' } : {})
            };
            const resp = new Response(JSON.stringify(body), { headers: corsHeaders('public, max-age=10') });
            ctx.waitUntil(cache.put(cacheKey, resp.clone()));
            return resp;
          }

          if (vinbusEmptyOk) {
            const body = {
              success: true,
              st: true,
              city: 'hn',
              source: 'vinbus',
              isInternalStation: isInternal,
              etas: [],
              dt: [],
              routes: [],
              msg: 'No live buses'
            };
            const resp = new Response(JSON.stringify(body), { headers: corsHeaders('public, max-age=15') });
            ctx.waitUntil(cache.put(cacheKey, resp.clone()));
            return resp;
          }

          return new Response(
            JSON.stringify({ error: 'Upstream ETA rejected', city: 'hn', upstream: tbPayload }),
            { status: 502, headers: corsHeaders('no-store') }
          );
        }

        // HCMC fallback: EBMS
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
            city: 'hcm',
            source: 'vinbus',
            isInternalStation: isInternal,
            etas: [],
            dt: [],
            routes: [],
            msg: 'No live buses'
          };
          const resp = new Response(JSON.stringify(body), { headers: corsHeaders('public, max-age=15') });
          ctx.waitUntil(cache.put(cacheKey, resp.clone()));
          return resp;
        }

        if (upstream.blocked) {
          return new Response(
            JSON.stringify({
              error: 'Upstream EBMS blocked by Cloudflare WAF',
              city: 'hcm',
              code: 'CF_WAF_403',
              directUrl: upstream.directUrl
            }),
            { status: 502, headers: corsHeaders('no-store') }
          );
        }

        if (!upstream.ok) {
          return new Response(
            JSON.stringify({ error: 'Upstream EBMS prediction rejected', city: 'hcm', upstream }),
            { status: 502, headers: corsHeaders('no-store') }
          );
        }

        const { etas, dt } = normalizeEbmsPredictions(upstream.data, routeData.index);
        const body = {
          success: true,
          st: true,
          city: 'hcm',
          source: 'ebms-fallback',
          isInternalStation: false,
          etas,
          dt,
          routes: [],
          ...(etas.length === 0 ? { msg: 'No live buses' } : {})
        };
        const resp = new Response(JSON.stringify(body), { headers: corsHeaders('public, max-age=10') });
        ctx.waitUntil(cache.put(cacheKey, resp.clone()));
        return resp;
      }

      return new Response(
        JSON.stringify({
          service: 'timbuyt-proxy',
          ok: true,
          version: '6.0',
          cities: ['hn', 'hcm'],
          upstreams: ['vbservice-api.vinbus.vn', 'timbus.vn', 'apicms.ebms.vn']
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
