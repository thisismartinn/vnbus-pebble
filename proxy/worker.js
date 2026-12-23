/**
 * TimBuyt — Unified Cloudflare Worker for Hanoi & Ho Chi Minh City (v6.6)
 *
 * Serves both regions from one Worker endpoint:
 *   - Hanoi (hn): 4,584 stops & 181 routes (TimBus + VinBus HN, 153 merged VB aliases)
 *   - Ho Chi Minh City (hcm): 5,990 stops & 186 routes (EBMS + VinBus HCM, 135 merged VB aliases)
 *
 * Live ETA architecture:
 *   - Primary (HN & HCMC): VinBus API (https://vbservice-api.vinbus.vn, HTTPS-native,
 *     zero Cloudflare blocking, AES-256-CBC decrypted in-Worker, 10s edge cache w/ elapsed deduction).
 *     Queries primary stop + any merged `VB:<id>` aliases in parallel & deduplicates live buses.
 *     Includes next scheduled terminus departure (`type: 1`) when a route has no live bus en route yet.
 *   - Dual-feed fusion (HN `/eta` only): queries TimBus `partremained` in parallel (2.0s timeout,
 *     skipped overnight / internal / electric-only stops / `/etas` batch previews) and applies a
 *     distance-aware clamped blend to capture Hanoi traffic speeds without red-light whip-saw.
 *   - Automatic fallback: TimBus (timbus.vn) for Hanoi; EBMS (apicms.ebms.vn) for HCMC
 *     (skipped overnight 00:30–04:30 ICT when VinBus confirms no service).
 *
 * Endpoints:
 *   GET /                                              -> health check (version: 6.6)
 *   GET /nearby?lat=...&lng=...&dis=1500[&city=auto|hn|hcm][&route=...]
 *                                                      -> GPS nearby stops (auto-detects city)
 *   GET /eta?stationId=...[&city=hn|hcm][&internal=0|1][&source=auto|vinbus|legacy][&compact=1]
 *                                                      -> live ETAs (VinBus primary + HN fusion + fallback)
 *   GET /etas?ids=id1,id2,...[&city=hn|hcm][&mode=preview][&source=auto]
 *                                                      -> batch up to 8 stops per invocation (VinBus-only preview)
 *   GET /stops[?city=hn|hcm]                           -> full stop catalog (12h edge cache)
 *   GET /routes[?city=hn|hcm]                          -> full route catalog (12h edge cache)
 */

const RAW_BASE = 'https://raw.githubusercontent.com/thisismartinn/vnbus-pebble/main/data';
const CACHE_VER = 'timbuyt-v6.6';
const ETA_CACHE_TTL_SEC = 10;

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
  return out.replace(/[,–—-]\s*$/, '').trim();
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
  [/Làng\s+văn\s+hóa(?:\s+du\s+lịch)?(?:\s+các\s+dân\s+tộc(?:\s+VN|\s+Việt\s+Nam)?)?/gi, 'Làng VH'],
  [/Sân\s+vận\s+động\s+Quốc\s+gia/gi, 'SVĐ QG'],
  [/Văn\s+phòng\s+(?:công\s+ty|Cty)\s+xe\s+buýt/gi, 'VP'],
  [/Nhà\s+ở\s+an\s+sinh\s+xã\s+hội/gi, 'NOXH'],
  [/Khu\s+du\s+lịch(?:\s+sinh\s+thái)?/gi, 'KDL'],
  [/Khu\s+Tái\s+[Đđ]ịnh\s+[Cc]ư/gi, 'KTĐC'],
  [/Khu\s+Liên\s+cơ\s+quan/gi, 'Khu LCQ'],
  [/Cụm\s+Công\s+nghiệp/gi, 'CCN'],
  [/Công\s+viên\s+phần\s+mềm/gi, 'CVPM'],
  [/Khu\s+công\s+nghệ\s+cao/gi, 'KCNC'],
  [/Khu\s+chế\s+xuất\s+/gi, 'KCX '],
  [/Khu\s+công\s+nghiệp/gi, 'KCN'],
  [/Khu\s+đô\s+thị\s+mới/gi, 'KĐT'],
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
  [/chính\s+sách\s+và\s+phát\s+triển/gi, 'CS&PT'],
  [/Tài\s+nguyên\s+và\s+môi\s+trường/gi, 'TN&MT'],
  [/Trường\s+Đại\s+học/gi, 'ĐH'],
  [/Đại\s+học/gi, 'ĐH'],
  [/Trường\s+Cao\s+đẳng/gi, 'CĐ'],
  [/Cao\s+đẳng/gi, 'CĐ'],
  [/Học\s+viện/gi, 'HV'],
  [/Trường\s+Trung\s+học\s+Phổ\s+thông/gi, 'THPT'],
  [/Trường\s+Trung\s+học\s+cơ\s+sở/gi, 'THCS'],
  [/Trường\s+THPT/gi, 'THPT'],
  [/Trường\s+THCS/gi, 'THCS'],
  [/Tr[uư]+ờng\s+THCS/gi, 'THCS'],  // catalog typo "Truường"
  [/Trường\s+Tiểu\s+học/gi, 'TH'],
  [/Trường\s+Mầm\s+non/gi, 'MN'],
  [/Bệnh\s+viện\s+Bệnh\s+Nhiệt\s+đới/gi, 'BV Nhiệt đới'],
  [/B[ệe]n[h]?\s+vi[ệêe]n/gi, 'BV'],  // typo-tolerant (catalog has "Bện viện", "Bệnh viên")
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
  [/Trung\s+ương/gi, 'TW'],
  [/\bcơ\s+sở\s+(\d+)/gi, 'CS$1'],
  [/Trung\s+tâm/gi, 'TT'],
  [/Quốc\s+lộ/gi, 'QL'],
  [/Tỉnh\s+lộ/gi, 'TL'],
  [/Đại\s+lộ/gi, 'ĐL'],
  [/Thị\s+trấn/gi, 'TT.'],
  [/Thị\s+xã/gi, 'TX.'],
  [/Đối\s+diện/gi, '↔'],
  [/^ĐD\s+/i, '↔ '],
  [/Cửa\s+hàng/gi, 'CH'],
  [/Của\s+hàng/gi, 'CH'],
  [/Thành\s+phố\s+Thủ\s+Đức/gi, 'Thủ Đức'],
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
  if (/^Lượt\s+(?:đi|về)\s*:\s*/i.test(s)) {
    s = s.replace(/^Lượt\s+(?:đi|về)\s*:\s*/i, '').trim();
    const lparts = s.split(/\s+[-–—]\s+/);
    if (lparts.length >= 2) s = lparts[lparts.length - 1].trim();
  }
  if (/Ga\s+Hàng\s+Không\s+Quốc\s+Nội/i.test(s)) return 'Nhà ga T1';
  if (/Ga\s+Hàng\s+Không\s+Quốc\s+Tế/i.test(s)) return 'Nhà ga T2';
  if (/^Trung\s+tâm\s+thành\s+phố$/i.test(s)) return 'Trung tâm TP';

  s = s.replace(/\s*\([^)]*\)/g, '').replace(/\s*\([^)]*$/g, '').trim();
  s = s
    .replace(/^(?:Điểm\s+đỗ\s+xe(?:\s+buýt)?|Bãi\s+đỗ\s+xe(?:\s+buýt)?|BĐX|Bến\s+trả|Điểm\s+đầu\s+cuối|ĐĐC|Bến\s+xe(?:\s+buýt)?|BX|Nội\s+khu|Đường)\s+/i, '')
    .replace(/^Phân\s+khu\s+/i, 'PK ')
    .replace(/^(?:Trung\s+tâm\s+Thương\s+mại|TTTM)\s+(?=Aeon\s+Mall)/i, '');
  for (let i = 0; i < STOP_ABBREV_RULES.length; i++) {
    s = s.replace(STOP_ABBREV_RULES[i][0], STOP_ABBREV_RULES[i][1]);
  }
  s = s
    .replace(/Kinh\s+tế\s+Quốc\s+dân/gi, 'KTQD')
    .replace(/Quản\s+lý\s+và\s+Công\s+nghệ/gi, 'QL&CN')
    .replace(/^(?:BX|ĐĐC|BĐX)\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (s.length > 20 && /\s+[-–—]\s+/.test(s)) {
    s = s.split(/\s+[-–—]\s+/)[0].trim();
  }
  if (s.length > 0) {
    s = s.charAt(0).toUpperCase() + s.slice(1);
  }
  return sliceUtf8(s, maxBytes);
}

export function unpackCompactStops(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map((row) => {
    const [id, name, lat, lng, fleet, code, dirMask, addr, street, bearing] = row;
    const dm = typeof dirMask === 'number' ? dirMask : 3;
    const cd = code || '';
    let cleanCode = cd;
    let vbIds = [];
    const vbMatch = cd.match(/(?:^|\|)VB:(\d+(?:,\d+)*)$/);
    if (vbMatch) {
      vbIds = vbMatch[1].split(',').map(Number).filter((n) => Number.isFinite(n) && n > 0);
      cleanCode = cd.slice(0, vbMatch.index);
    }
    return {
      id,
      name: shortenStopName(name),
      rawName: name || '',
      lat: Number(lat),
      lng: Number(lng),
      routes: fleet ? String(fleet).split(',').map((x) => x.trim()).filter(Boolean) : [],
      code: cleanCode,
      vbIds,
      isInternal: cleanCode === 'VB-INT' || Number(id) >= 100000,
      dirMask: dm,
      // dir byte: bit0 = legacy down flag; bits1-4 = bearing octant+1 (0 = unknown)
      dir: (dm === 2 ? 1 : 0) | (Number.isInteger(bearing) && bearing >= 0 && bearing < 8 ? (bearing + 1) << 1 : 0),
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

export function parseVinbusScheduledSec(b, nowMs = Date.now()) {
  if (!b || typeof b !== 'object') return null;
  if (b.time !== undefined && b.time !== null && b.time !== '') {
    const t = Math.round(Number(b.time));
    if (Number.isFinite(t) && t >= 0) return t;
  }
  const info = String(b.info || '').trim();
  if (info) {
    if (/^<\s*1\s*(?:m|min|phút)/i.test(info) || /sắp\s+đến|arriving/i.test(info)) {
      return 30;
    }
    const hm = info.match(/(\d+)\s*(?:hours|hour|hrs|hr|giờ|h)(?:\s+(\d+)\s*(?:minutes|minute|mins|min|phút|m))?/i);
    if (hm) {
      const hrs = parseInt(hm[1], 10);
      const mins = hm[2] ? parseInt(hm[2], 10) : 0;
      if (Number.isFinite(hrs) && Number.isFinite(mins)) return hrs * 3600 + mins * 60;
    }
    const mm = info.match(/(\d+)\s*(?:minutes|minute|mins|min|phút|m)\b/i);
    if (mm) {
      const mins = parseInt(mm[1], 10);
      if (Number.isFinite(mins) && mins >= 0) return mins * 60;
    }
    const sm = info.match(/(\d+)\s*(?:seconds|second|secs|sec|giây|s)\b/i);
    if (sm) {
      const secs = parseInt(sm[1], 10);
      if (Number.isFinite(secs) && secs >= 0) return secs;
    }
  }
  const st = String(b.status || '').trim();
  const tm = st.match(/^(\d{1,2}):(\d{2})$/);
  if (tm) {
    const h = parseInt(tm[1], 10);
    const m = parseInt(tm[2], 10);
    if (h >= 0 && h < 24 && m >= 0 && m < 60) {
      const curIctMin = (((Math.floor(nowMs / 60000) + 420) % 1440) + 1440) % 1440;
      let diffMin = h * 60 + m - curIctMin;
      if (diffMin < -720) diffMin += 1440;
      if (diffMin >= 0 && diffMin <= 180) return diffMin * 60;
    }
  }
  return null;
}

// ---- HCMC ETA bias correction (data/hcmc-eta-bias.json, fitted by scripts/eta-fit-bias.mjs) ----
// VinBus predictions run optimistic (bus arrives later) and the gap grows with horizon. The table holds
// median(actual / predicted) per predicted-horizon band; missing/empty table = no change.
let ETA_BIAS = null;
let etaBiasTs = 0;
export function setEtaBias(t) { ETA_BIAS = t && Array.isArray(t.all) ? t : null; }
export function isHcmcOffPeak(nowMs = Date.now()) {
  const ictMin = (((Math.floor(nowMs / 60000) + 420) % 1440) + 1440) % 1440;
  return ictMin >= 1200 || ictMin < 390; // 20:00 - 06:30 ICT
}
export function applyEtaBias(routeNo, sec, nowMs = Date.now()) {
  if (!ETA_BIAS || !(sec > 90)) return sec; // close to the stop: leave untouched (alerts / "Arrived")
  const own = ETA_BIAS.routes && ETA_BIAS.routes[routeNo];
  const offPeak = isHcmcOffPeak(nowMs);
  const base = (offPeak && Array.isArray(ETA_BIAS.offPeak) && ETA_BIAS.offPeak.length)
    ? ETA_BIAS.offPeak
    : (!offPeak && Array.isArray(ETA_BIAS.peak) && ETA_BIAS.peak.length)
      ? ETA_BIAS.peak
      : ETA_BIAS.all;
  const pts = [{ sec: 0, ratio: 1 }, { sec: 90, ratio: 1 }];
  const len = Math.max(ETA_BIAS.all.length, base.length);
  for (let i = 0; i < len; i++) {
    const p = (own && own[i]) || base[i] || ETA_BIAS.all[i];
    if (p && Number.isFinite(p.sec) && Number.isFinite(p.ratio) && p.sec > pts[pts.length - 1].sec) pts.push(p);
  }
  let r = pts[pts.length - 1].ratio;
  for (let i = 1; i < pts.length; i++) {
    if (sec <= pts[i].sec) {
      const a = pts[i - 1], b = pts[i];
      r = a.ratio + ((b.ratio - a.ratio) * (sec - a.sec)) / (b.sec - a.sec);
      break;
    }
  }
  r = Math.min(1.4, Math.max(0.8, r));
  return Math.round(sec * r);
}
const ETA_BIAS_RETRY_MS = 5 * 60 * 1000;
let etaBiasPromise = null;
let etaBiasRetryAfter = 0;
export async function loadEtaBias(cache, ctx, origin) {
  const now = Date.now();
  if (ETA_BIAS && now - etaBiasTs < CATALOG_TTL_MS) return;
  if (!ETA_BIAS && now < etaBiasRetryAfter) return;
  if (now - etaBiasTs < CATALOG_TTL_MS && now < etaBiasRetryAfter) return;
  if (etaBiasPromise) return etaBiasPromise;
  etaBiasPromise = (async () => {
    const cacheKey = (cache && origin)
      ? new Request(`${origin}/_hcmc_eta_bias_${CACHE_VER}`, { method: 'GET' })
      : null;
    if (cacheKey) {
      try {
        const cached = await cache.match(cacheKey);
        if (cached) {
          const data = await cached.json();
          if (data && Array.isArray(data.all)) {
            setEtaBias(data);
            etaBiasTs = Date.now();
            etaBiasRetryAfter = 0;
            return;
          }
        }
      } catch {}
    }
    try {
      const res = await fetch(`${RAW_BASE}/hcmc-eta-bias.json`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(4000) });
      if (res.ok) {
        const text = await res.text();
        setEtaBias(JSON.parse(text));
        etaBiasTs = Date.now();
        etaBiasRetryAfter = 0;
        if (cacheKey && ctx && typeof ctx.waitUntil === 'function') {
          ctx.waitUntil(
            cache.put(cacheKey, new Response(text, { headers: corsHeaders('public, max-age=43200') }))
          );
        }
        return;
      }
      etaBiasRetryAfter = Date.now() + ETA_BIAS_RETRY_MS;
    } catch {
      etaBiasRetryAfter = Date.now() + ETA_BIAS_RETRY_MS;
    } finally {
      etaBiasPromise = null;
    }
  })();
  return etaBiasPromise;
}

export function normalizeVinbusGrouped(grouped, routeIndex, nowMs = Date.now(), isHcmcBias = false) {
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

    const nameParts = String(g.routeName || '').normalize('NFC').split(/\s+[-–—]\s+/);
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

      if (b.type === 0) {
        const rawSec = Math.round(Number(b.time));
        if (!Number.isFinite(rawSec) || rawSec < 0) continue;
        const speedKmh = Math.round(Number(b.speed) || 0);
        let sec = rawSec;
        if (b.lastUpdateTime && speedKmh >= 5) {
          const updMs = Date.parse(b.lastUpdateTime);
          if (Number.isFinite(updMs)) {
            const gpsAge = Math.round((nowMs - updMs) / 1000);
            if (gpsAge > 0 && gpsAge <= 20) {
              sec = rawSec - Math.min(gpsAge, Math.max(0, rawSec - 15));
            }
          }
        }
        if (isHcmcBias) sec = applyEtaBias(routeNo, sec, nowMs);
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
          speed: speedKmh,
          plate: String(b.vehicleNumber || b.busId || '').trim(),
          lastUpdateTime: b.lastUpdateTime || null,
          scheduled: false
        });
      } else if (b.type === 1) {
        const sec = parseVinbusScheduledSec(b, nowMs);
        if (sec === null || !Number.isFinite(sec) || sec < 0) continue;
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

    if (liveVehicles.length > 0) {
      for (let j = 0; j < liveVehicles.length; j++) {
        liveVehicles[j].afterSeconds =
          j + 1 < liveVehicles.length ? liveVehicles[j + 1].sec : null;
        etas.push(liveVehicles[j]);
      }
    } else if (scheduled.length > 0 && scheduled[0].sec <= 5400) {
      // Terminus-adjacent stops (e.g. 311 Kim Ma for routes 90 & 107) often have no GPS bus en route yet;
      // promote the next scheduled departure within 90 min so the route stays visible continuously.
      const s0 = scheduled[0];
      etas.push({
        route: routeNo,
        routeId: rMeta ? rMeta.id : rawRouteId,
        dir,
        dest,
        outDest,
        inDest,
        sec: s0.sec,
        dist: 0,
        speed: -1,
        plate: '',
        lastUpdateTime: null,
        scheduled: true,
        departureTime: s0.departureTime || null,
        afterSeconds: scheduled.length > 1 ? scheduled[1].sec : null
      });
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

  etas.sort((a, b) => a.sec - b.sec || (a.scheduled ? 1 : 0) - (b.scheduled ? 1 : 0));

  const dt = etas.map((e) => ({
    Fleet: e.route,
    FleetCode: `${e.route} (${e.dir === 2 ? 'Về' : 'Đi'} ${e.dest})`,
    TimeRemained: e.sec,
    PartRemained: e.dist,
    Speed: e.speed,
    BienKiemSoat: e.plate,
    dir: e.dir,
    outDest: e.outDest,
    inDest: e.inDest,
    scheduled: Boolean(e.scheduled)
  }));

  return { etas, dt, routes };
}

export function mergeVinbusOutputs(outputs) {
  const valid = Array.isArray(outputs) ? outputs.filter(Boolean) : [];
  if (valid.length === 0) return { etas: [], dt: [], routes: [] };
  if (valid.length === 1) return valid[0];

  const etaMap = new Map();
  const routeMap = new Map();
  const liveGroups = new Set();

  for (let o = 0; o < valid.length; o++) {
    const out = valid[o];
    const outEtas = Array.isArray(out.etas) ? out.etas : [];
    for (let i = 0; i < outEtas.length; i++) {
      const e = outEtas[i];
      if (!e || !e.route) continue;
      const rKey = String(e.route).trim().toUpperCase();
      const gk = `${rKey}|${e.dir || 1}`;
      if (!e.scheduled) liveGroups.add(gk);
      const plateKey = e.plate ? String(e.plate).trim().toUpperCase() : '';
      const dedupeKey = e.scheduled
        ? `${gk}|SCHED`
        : plateKey
          ? `${gk}|P:${plateKey}`
          : `${gk}|T:${Math.round(Number(e.sec || 0) / 15)}`;
      const prev = etaMap.get(dedupeKey);
      if (!prev || Number(e.sec) < Number(prev.sec)) {
        etaMap.set(dedupeKey, { ...e });
      }
    }

    const outRoutes = Array.isArray(out.routes) ? out.routes : [];
    for (let j = 0; j < outRoutes.length; j++) {
      const r = outRoutes[j];
      if (!r || !r.route) continue;
      const rk = `${String(r.route).trim().toUpperCase()}|${r.dir || 1}`;
      const prevR = routeMap.get(rk);
      if (!prevR) {
        routeMap.set(rk, { ...r, scheduled: Array.isArray(r.scheduled) ? r.scheduled.slice() : [] });
      } else {
        const mergedSched =
          prevR.scheduled && prevR.scheduled.length > 0
            ? prevR.scheduled
            : Array.isArray(r.scheduled)
              ? r.scheduled.slice()
              : [];
        routeMap.set(rk, {
          ...prevR,
          live: Boolean(prevR.live || r.live),
          outDest: prevR.outDest || r.outDest || '',
          inDest: prevR.inDest || r.inDest || '',
          statusCode: prevR.statusCode ?? r.statusCode ?? null,
          message: prevR.message || r.message || null,
          scheduled: mergedSched
        });
      }
    }
  }

  // Drop scheduled fallback entries whenever another merged pole has a live GPS vehicle for the same route+dir
  const etas = [...etaMap.values()]
    .filter((e) => !e.scheduled || !liveGroups.has(`${String(e.route).trim().toUpperCase()}|${e.dir || 1}`))
    .sort((a, b) => a.sec - b.sec || (a.scheduled ? 1 : 0) - (b.scheduled ? 1 : 0));

  const byGroup = new Map();
  for (let i = 0; i < etas.length; i++) {
    const gk = `${String(etas[i].route).trim().toUpperCase()}|${etas[i].dir || 1}`;
    if (!byGroup.has(gk)) byGroup.set(gk, []);
    byGroup.get(gk).push(i);
  }
  for (const indices of byGroup.values()) {
    for (let k = 0; k < indices.length; k++) {
      etas[indices[k]].afterSeconds = k + 1 < indices.length ? etas[indices[k + 1]].sec : null;
    }
  }

  const dt = etas.map((e) => ({
    Fleet: e.route,
    FleetCode: `${e.route} (${e.dir === 2 ? 'Về' : 'Đi'} ${e.dest})`,
    TimeRemained: e.sec,
    PartRemained: e.dist,
    Speed: e.speed,
    BienKiemSoat: e.plate,
    dir: e.dir,
    outDest: e.outDest,
    inDest: e.inDest,
    scheduled: Boolean(e.scheduled)
  }));

  return { etas, dt, routes: [...routeMap.values()] };
}

export function isVietnamOvernight(nowMs = Date.now()) {
  const ictMin = (((Math.floor(nowMs / 60000) + 420) % 1440) + 1440) % 1440;
  return ictMin >= 30 && ictMin < 270; // 00:30 - 04:30 ICT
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
      headers: { Accept: 'application/json', 'User-Agent': 'TimBuyt-Worker/6.1' },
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
      headers: { Accept: 'application/json', 'User-Agent': 'TimBuyt-Worker/6.1' },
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

async function fetchTimbusEta(stationId, timeoutMs = 6000) {
  const res = await fetch(`${TIMBUS_BASE}/Vehicle/action.ashx`, {
    method: 'POST',
    headers: TIMBUS_HEADERS,
    body: `act=partremained&State=true&StationID=${encodeURIComponent(stationId)}&FleetOver=`,
    signal: AbortSignal.timeout(timeoutMs)
  });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { st: false, error: 'Non-JSON upstream response', status: res.status };
  }
}

export function shouldQueryTimbus(
  city,
  isInternal,
  sourceParam,
  catStop,
  nowMs = Date.now(),
  allowFusion = false
) {
  if (!allowFusion || city !== 'hn' || isInternal || sourceParam !== 'auto' || isVietnamOvernight(nowMs)) {
    return false;
  }
  if (!catStop || !Array.isArray(catStop.routes) || catStop.routes.length === 0) {
    return true;
  }
  return catStop.routes.some((r) => !/^(?:E\d+|OCT\d*|OCP\d*|SMC\d*|NIA|METRO)/i.test(String(r || '').trim()));
}

export function blendHanoiEtaSec(vbSec, tbSec, vbDist, tbDist) {
  const dist = tbDist > 0 ? tbDist : vbDist;
  let wTB;
  let lo;
  let hi;
  if (vbDist > 0 && tbDist > 0 && Math.abs(tbDist - vbDist) >= 400) {
    // Polyline distance mismatch (e.g. Route 84): lean strongly toward TimBus route geometry
    wTB = 0.80;
    lo = vbSec * 0.55;
    hi = vbSec * 2.20;
  } else if (dist > 0 && dist <= 500) {
    // Very close bus: protect against single red-light inflation
    wTB = 0.65;
    lo = vbSec * 0.60;
    hi = Math.max(vbSec * 1.65, vbSec + 60);
  } else if (dist > 0 && dist <= 2500) {
    // Urban decision window: lean toward TimBus live rolling traffic speeds
    wTB = 0.70;
    lo = vbSec * 0.60;
    hi = vbSec * 2.00;
  } else {
    // Far away (> 2.5 km) or unknown distance: balance TimBus with smoother VinBus segment speeds
    wTB = 0.50;
    lo = vbSec * 0.65;
    hi = vbSec * 1.75;
  }
  const tbClamped = Math.max(lo, Math.min(hi, tbSec));
  return Math.max(0, Math.round(wTB * tbClamped + (1 - wTB) * vbSec));
}

export function fuseHanoiEtas(vbOutput, tbOutput) {
  if (!tbOutput || !Array.isArray(tbOutput.etas) || tbOutput.etas.length === 0) {
    return { ...vbOutput, fusedCount: 0 };
  }
  const normPlate = (p) => String(p || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
  const tbByPlate = new Map();
  const tbByGroup = new Map();

  for (let i = 0; i < tbOutput.etas.length; i++) {
    const tb = tbOutput.etas[i];
    if (!tb || !tb.route) continue;
    const rKey = String(tb.route).trim().toUpperCase();
    const gk = `${rKey}|${tb.dir || 1}`;
    const pk = normPlate(tb.plate);
    if (pk) {
      const pKey = `${rKey}|${pk}`;
      if (!tbByPlate.has(pKey)) tbByPlate.set(pKey, { idx: i, item: tb });
    }
    if (!tbByGroup.has(gk)) tbByGroup.set(gk, []);
    tbByGroup.get(gk).push({ idx: i, item: tb });
  }
  for (const list of tbByGroup.values()) {
    list.sort((a, b) => a.item.sec - b.item.sec);
  }

  const matchedTbIdx = new Set();
  const earliestVbLiveByGroup = new Map();
  const vbEtas = Array.isArray(vbOutput.etas) ? vbOutput.etas : [];

  for (let i = 0; i < vbEtas.length; i++) {
    const e = vbEtas[i];
    if (!e || e.scheduled || !e.route) continue;
    const gk = `${String(e.route).trim().toUpperCase()}|${e.dir || 1}`;
    if (!earliestVbLiveByGroup.has(gk) || e.sec < earliestVbLiveByGroup.get(gk)) {
      earliestVbLiveByGroup.set(gk, e.sec);
    }
  }

  let fusedCount = 0;
  const outEtas = [];

  for (let i = 0; i < vbEtas.length; i++) {
    const e = vbEtas[i];
    if (!e || !e.route) continue;
    const rKey = String(e.route).trim().toUpperCase();
    const gk = `${rKey}|${e.dir || 1}`;

    if (!e.scheduled) {
      const pk = normPlate(e.plate);
      const match = pk ? tbByPlate.get(`${rKey}|${pk}`) : null;
      if (match) {
        matchedTbIdx.add(match.idx);
        const tb = match.item;
        const sec = blendHanoiEtaSec(e.sec, tb.sec, e.dist, tb.dist);
        const dist = (e.dist > 0 && tb.dist > 0 && Math.abs(tb.dist - e.dist) >= 400)
          ? tb.dist
          : (e.dist || tb.dist);
        outEtas.push({
          ...e,
          sec,
          dist,
          fused: true
        });
        fusedCount++;
      } else {
        outEtas.push({ ...e });
      }
    } else {
      const gList = tbByGroup.get(gk);
      const hasUnmatchedLiveTb = gList
        ? gList.some((m) => !matchedTbIdx.has(m.idx) && m.item.sec <= 5400)
        : false;
      if (!hasUnmatchedLiveTb) {
        outEtas.push({ ...e });
      }
    }
  }

  for (let i = 0; i < tbOutput.etas.length; i++) {
    if (matchedTbIdx.has(i)) continue;
    const tb = tbOutput.etas[i];
    if (!tb || !tb.route || tb.sec > 5400) continue;
    const gk = `${String(tb.route).trim().toUpperCase()}|${tb.dir || 1}`;
    const vbLiveSec = earliestVbLiveByGroup.get(gk);
    if (vbLiveSec === undefined || tb.sec < vbLiveSec - 30) {
      outEtas.push({
        ...tb,
        scheduled: false,
        fused: false
      });
    }
  }

  outEtas.sort((a, b) => a.sec - b.sec || (a.scheduled ? 1 : 0) - (b.scheduled ? 1 : 0));

  const byGroup = new Map();
  for (let i = 0; i < outEtas.length; i++) {
    const gk = `${String(outEtas[i].route).trim().toUpperCase()}|${outEtas[i].dir || 1}`;
    if (!byGroup.has(gk)) byGroup.set(gk, []);
    byGroup.get(gk).push(i);
  }
  for (const indices of byGroup.values()) {
    for (let k = 0; k < indices.length; k++) {
      outEtas[indices[k]].afterSeconds = k + 1 < indices.length ? outEtas[indices[k + 1]].sec : null;
    }
  }

  const dt = outEtas.map((e) => ({
    Fleet: e.route,
    FleetCode: `${e.route} (${e.dir === 2 ? 'Về' : 'Đi'} ${e.dest})`,
    TimeRemained: e.sec,
    PartRemained: e.dist,
    Speed: e.speed,
    BienKiemSoat: e.plate,
    dir: e.dir,
    outDest: e.outDest,
    inDest: e.inDest,
    fused: Boolean(e.fused),
    scheduled: Boolean(e.scheduled)
  }));

  return {
    etas: outEtas,
    dt,
    routes: Array.isArray(vbOutput.routes) ? vbOutput.routes : [],
    fusedCount
  };
}

export function adjustBodyForElapsed(body, elapsedSec) {
  if (!body || typeof body !== 'object' || !elapsedSec || elapsedSec <= 0) return body;
  const dec = (orig) => {
    const n = Number(orig);
    if (!Number.isFinite(n)) return orig;
    const floor = n > 45 ? 35 : 0;
    return Math.max(floor, Math.round(n - elapsedSec));
  };
  return {
    ...body,
    etas: Array.isArray(body.etas) ? body.etas.map((e) => ({ ...e, sec: dec(e.sec) })) : body.etas,
    dt: Array.isArray(body.dt) ? body.dt.map((d) => ({ ...d, TimeRemained: dec(d.TimeRemained) })) : body.dt
  };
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

export function formatEtaCompactBody(body) {
  if (!body || typeof body !== 'object') return body;
  const out = {
    success: body.success,
    st: body.st,
    city: body.city,
    source: body.source,
    isInternalStation: Boolean(body.isInternalStation),
    etas: Array.isArray(body.etas) ? body.etas : []
  };
  if (body.msg) out.msg = body.msg;
  if (out.etas.length === 0 && Array.isArray(body.routes) && body.routes.length > 0) {
    out.routes = body.routes.map((r) => ({
      route: r.route,
      live: Boolean(r.live),
      scheduled:
        Array.isArray(r.scheduled) && r.scheduled.length > 0
          ? [{ min: r.scheduled[0].min, departureTime: r.scheduled[0].departureTime || '' }]
          : []
    }));
  }
  return out;
}

export function formatEtasPreviewEntry(result) {
  if (!result || result.status !== 200 || !result.body) {
    return { err: 1 };
  }
  const etas = Array.isArray(result.body.etas) ? result.body.etas : [];
  if (etas.length > 0) {
    return {
      r: etas[0].route,
      s: etas[0].sec,
      d: etas[0].dir || 1,
      n: etas.length
    };
  }
  const routes = Array.isArray(result.body.routes) ? result.body.routes : [];
  let hasScheduled = 0;
  const liveRoutes = [];
  for (let i = 0; i < routes.length; i++) {
    const r = routes[i];
    if (!r || !r.route) continue;
    if (liveRoutes.indexOf(r.route) === -1) liveRoutes.push(r.route);
    if (Array.isArray(r.scheduled) && r.scheduled.length > 0) hasScheduled = 1;
  }
  return {
    r: '',
    s: -1,
    d: 0,
    n: 0,
    sched: hasScheduled,
    liveRoutes
  };
}

async function resolveSingleStationEta({
  city,
  stationId,
  sourceParam,
  internalParam,
  routeIndex,
  catStop,
  cache,
  ctx,
  origin,
  allowFusion = false,
  nowMs = Date.now()
}) {
  const sidNum = Number(stationId);
  let isInternal = false;
  if (internalParam !== null && internalParam !== undefined) {
    isInternal = internalParam === '1' || internalParam === 'true';
  } else {
    isInternal = catStop ? Boolean(catStop.isInternal) : sidNum >= 100000;
  }

  const doFuse = shouldQueryTimbus(city, isInternal, sourceParam, catStop, nowMs, allowFusion);
  const cacheKey = new Request(
    `${origin}/eta?v=${CACHE_VER}&city=${city}&stationId=${stationId}&source=${encodeURIComponent(sourceParam)}&internal=${isInternal ? 1 : 0}&fuse=${doFuse ? 1 : 0}`,
    { method: 'GET' }
  );
  const cached = await cache.match(cacheKey);
  if (cached) {
    try {
      const body = await cached.clone().json();
      const elapsedSec = body.fetchedAt
        ? Math.max(0, Math.min(20, Math.round((nowMs - Number(body.fetchedAt)) / 1000)))
        : 0;
      const adjusted = elapsedSec > 0 ? adjustBodyForElapsed(body, elapsedSec) : body;
      return {
        status: 200,
        body: adjusted,
        maxAge: Math.max(1, ETA_CACHE_TTL_SEC - elapsedSec)
      };
    } catch {}
  }

  let vinbusEmptyOk = false;
  let prefetchedTb = undefined;

  // 1. VinBus primary (both HN & HCMC), querying primary + merged VB aliases (+ HN TimBus fusion) in parallel
  if (sourceParam !== 'legacy' && sourceParam !== 'timbus' && sourceParam !== 'ebms') {
    const vbQueries = [{ id: String(stationId), internal: isInternal }];
    const vbIds = catStop && Array.isArray(catStop.vbIds) ? catStop.vbIds : [];
    for (let i = 0; i < vbIds.length; i++) {
      const vid = String(vbIds[i]);
      if (vid !== String(stationId)) {
        vbQueries.push({ id: vid, internal: true });
      }
    }

    const vbPromise = Promise.all(
      vbQueries.map((q) =>
        fetchVinbusArrivals(city, q.id, q.internal).catch((err) => ({ ok: false, error: String(err) }))
      )
    );
    const tbPromise = doFuse ? fetchTimbusEta(stationId, 2000).catch(() => null) : Promise.resolve(undefined);

    const biasPromise = city === 'hcm' ? loadEtaBias(cache, ctx, origin).catch(() => {}) : Promise.resolve();
    const [vbResults, tbRes] = await Promise.all([vbPromise, tbPromise, biasPromise]);
    prefetchedTb = tbRes;

    let anyOk = false;
    const normalizedList = [];
    for (let i = 0; i < vbResults.length; i++) {
      const vb = vbResults[i];
      if (!vb || !vb.ok) continue;
      anyOk = true;
      if (vb.data.length > 0) {
        normalizedList.push(normalizeVinbusGrouped(vb.data, routeIndex, nowMs, city === 'hcm'));
      }
    }

    if (normalizedList.length > 0) {
      let merged = mergeVinbusOutputs(normalizedList);
      let source = 'vinbus';
      if (prefetchedTb && prefetchedTb.st === true && Array.isArray(prefetchedTb.dt)) {
        const tbNorm = normalizeTimbusDt(prefetchedTb.dt, routeIndex);
        const fused = fuseHanoiEtas(merged, tbNorm);
        merged = { etas: fused.etas, dt: fused.dt, routes: fused.routes };
        if (fused.fusedCount > 0) {
          source = 'vinbus+timbus';
        }
      }
      const { etas, dt, routes } = merged;
      const body = {
        success: true,
        st: true,
        city,
        source,
        isInternalStation: isInternal,
        fetchedAt: nowMs,
        etas,
        dt,
        routes,
        ...(etas.length === 0 ? { msg: 'No live buses' } : {})
      };
      const cacheResp = new Response(JSON.stringify(body), {
        headers: corsHeaders(`public, max-age=${ETA_CACHE_TTL_SEC}`)
      });
      ctx.waitUntil(cache.put(cacheKey, cacheResp));
      return { status: 200, body, maxAge: ETA_CACHE_TTL_SEC };
    }

    if (anyOk) vinbusEmptyOk = true;

    if (sourceParam === 'vinbus' || isInternal || (vinbusEmptyOk && isVietnamOvernight(nowMs))) {
      const body = {
        success: true,
        st: true,
        city,
        source: 'vinbus',
        isInternalStation: isInternal,
        fetchedAt: nowMs,
        etas: [],
        dt: [],
        routes: [],
        msg: 'No live buses'
      };
      if (vinbusEmptyOk) {
        const cacheResp = new Response(JSON.stringify(body), {
          headers: corsHeaders(`public, max-age=${ETA_CACHE_TTL_SEC}`)
        });
        ctx.waitUntil(cache.put(cacheKey, cacheResp));
      }
      return { status: 200, body, maxAge: ETA_CACHE_TTL_SEC };
    }
  }

  // 2. Legacy fallback: TimBus (HN) or EBMS (HCMC)
  if (city === 'hn') {
    let tbPayload;
    if (prefetchedTb !== undefined) {
      tbPayload = prefetchedTb;
    } else {
      try {
        tbPayload = await fetchTimbusEta(stationId);
      } catch (err) {
        tbPayload = { st: false, error: String(err) };
      }
    }

    if (tbPayload && tbPayload.success === true && tbPayload.st === false && tbPayload.dt === null) {
      const body = {
        success: true,
        st: true,
        city: 'hn',
        source: 'timbus-fallback',
        isInternalStation: false,
        fetchedAt: nowMs,
        etas: [],
        dt: [],
        routes: [],
        msg: 'No live buses'
      };
      const cacheResp = new Response(JSON.stringify(body), { headers: corsHeaders(`public, max-age=${ETA_CACHE_TTL_SEC}`) });
      ctx.waitUntil(cache.put(cacheKey, cacheResp));
      return { status: 200, body, maxAge: ETA_CACHE_TTL_SEC };
    }

    if (tbPayload && tbPayload.st === true && Array.isArray(tbPayload.dt)) {
      const { etas, dt } = normalizeTimbusDt(tbPayload.dt, routeIndex);
      const body = {
        success: true,
        st: true,
        city: 'hn',
        source: 'timbus-fallback',
        isInternalStation: false,
        fetchedAt: nowMs,
        etas,
        dt,
        routes: [],
        ...(etas.length === 0 ? { msg: 'No live buses' } : {})
      };
      const cacheResp = new Response(JSON.stringify(body), { headers: corsHeaders(`public, max-age=${ETA_CACHE_TTL_SEC}`) });
      ctx.waitUntil(cache.put(cacheKey, cacheResp));
      return { status: 200, body, maxAge: ETA_CACHE_TTL_SEC };
    }

    if (vinbusEmptyOk) {
      const body = {
        success: true,
        st: true,
        city: 'hn',
        source: 'vinbus',
        isInternalStation: isInternal,
        fetchedAt: nowMs,
        etas: [],
        dt: [],
        routes: [],
        msg: 'No live buses'
      };
      const cacheResp = new Response(JSON.stringify(body), { headers: corsHeaders(`public, max-age=${ETA_CACHE_TTL_SEC}`) });
      ctx.waitUntil(cache.put(cacheKey, cacheResp));
      return { status: 200, body, maxAge: ETA_CACHE_TTL_SEC };
    }

    return {
      status: 502,
      body: { error: 'Upstream ETA rejected', city: 'hn', upstream: tbPayload },
      maxAge: 0
    };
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
    const cacheResp = new Response(JSON.stringify(body), { headers: corsHeaders('public, max-age=15') });
    ctx.waitUntil(cache.put(cacheKey, cacheResp));
    return { status: 200, body, maxAge: 15 };
  }

  if (upstream.blocked) {
    return {
      status: 502,
      body: {
        error: 'Upstream EBMS blocked by Cloudflare WAF',
        city: 'hcm',
        code: 'CF_WAF_403',
        directUrl: upstream.directUrl
      },
      maxAge: 0
    };
  }

  if (!upstream.ok) {
    return {
      status: 502,
      body: { error: 'Upstream EBMS prediction rejected', city: 'hcm', upstream },
      maxAge: 0
    };
  }

  const { etas, dt } = normalizeEbmsPredictions(upstream.data, routeIndex);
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
  const cacheResp = new Response(JSON.stringify(body), { headers: corsHeaders('public, max-age=10') });
  ctx.waitUntil(cache.put(cacheKey, cacheResp));
  return { status: 200, body, maxAge: 10 };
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
        const compactParam = url.searchParams.get('compact') === '1';
        const sidNum = Number(stationId);

        const [routeData, catalogData] = await Promise.all([
          loadRoutes(city, cache, ctx, url.origin),
          loadCatalog(city, cache, ctx, url.origin)
        ]);
        const catStop = catalogData.byId ? catalogData.byId.get(sidNum) : null;

        const result = await resolveSingleStationEta({
          city,
          stationId,
          sourceParam,
          internalParam,
          routeIndex: routeData.index,
          catStop,
          cache,
          ctx,
          origin: url.origin,
          allowFusion: true
        });

        if (result.status !== 200) {
          return new Response(JSON.stringify(result.body), {
            status: result.status,
            headers: corsHeaders('no-store')
          });
        }

        const outBody = compactParam ? formatEtaCompactBody(result.body) : result.body;
        return new Response(JSON.stringify(outBody), {
          headers: corsHeaders(`public, max-age=${result.maxAge || ETA_CACHE_TTL_SEC}`)
        });
      }

      if (url.pathname === '/etas') {
        const rawIds = (url.searchParams.get('ids') || '')
          .split(',')
          .map((x) => x.trim())
          .filter((x) => /^\d+$/.test(x));
        const uniqueIds = [...new Set(rawIds)];
        if (uniqueIds.length === 0 || uniqueIds.length > 8) {
          return new Response(
            JSON.stringify({ error: 'ids must list 1 to 8 numeric stationIds' }),
            { status: 400, headers: corsHeaders('no-store') }
          );
        }

        const city = (url.searchParams.get('city') || 'hn').trim().toLowerCase() === 'hcm' ? 'hcm' : 'hn';
        const sourceParam = (url.searchParams.get('source') || 'auto').toLowerCase();
        const mode = (url.searchParams.get('mode') || '').trim().toLowerCase();

        const [routeData, catalogData] = await Promise.all([
          loadRoutes(city, cache, ctx, url.origin),
          loadCatalog(city, cache, ctx, url.origin)
        ]);

        const settled = await Promise.all(
          uniqueIds.map((stationId) => {
            const catStop = catalogData.byId ? catalogData.byId.get(Number(stationId)) : null;
            return resolveSingleStationEta({
              city,
              stationId,
              sourceParam,
              internalParam: null,
              routeIndex: routeData.index,
              catStop,
              cache,
              ctx,
              origin: url.origin,
              allowFusion: false
            });
          })
        );

        const results = Object.create(null);
        for (let i = 0; i < uniqueIds.length; i++) {
          const sid = uniqueIds[i];
          const res = settled[i];
          if (mode === 'preview') {
            results[sid] = formatEtasPreviewEntry(res);
          } else {
            results[sid] = res.status === 200 && res.body ? formatEtaCompactBody(res.body) : { err: 1 };
          }
        }

        return new Response(
          JSON.stringify({
            city,
            version: '6.6',
            results
          }),
          { headers: corsHeaders(`public, max-age=${ETA_CACHE_TTL_SEC}`) }
        );
      }

      return new Response(
        JSON.stringify({
          service: 'timbuyt-proxy',
          ok: true,
          version: '6.6',
          cities: ['hn', 'hcm'],
          endpoints: ['/nearby', '/eta', '/etas', '/stops', '/routes'],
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
