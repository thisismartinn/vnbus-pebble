// =============================================================================
// TimBuyt — PebbleKit JS (Standalone .pbw, zero separate companion app)
// Runs inside the official Pebble mobile app (iOS & Android).
//
// Features:
//   - Unified Hanoi (4,584 stops) & Ho Chi Minh City (5,990 stops) catalogs
//   - Auto-detects active city from GPS on launch with manual Settings override
//   - GPS-dynamic Saved Routes partitioned per city (Forward / Return)
//   - Live VinBus primary + TimBus / EBMS fallback ETAs via HTTPS worker
//   - Local Timeline Pin reminders using bundled BUS_PIN icon
// =============================================================================

var HANOI_BOUNDS  = { minLat: 20.53, maxLat: 21.40, minLng: 105.28, maxLng: 106.05 };
var HCMC_MAINLAND = { minLat: 10.30, maxLat: 11.60, minLng: 106.00, maxLng: 107.65 };
var HCMC_CONDAO   = { minLat: 8.60,  maxLat: 8.80,  minLng: 106.50, maxLng: 106.75 };
var DEFAULT_PROXY_URL = 'https://hanoibus-proxy.martin-e0b.workers.dev';
var CACHE_KEYS_STOPS  = { hn: 'tb_stops_hn_v2', hcm: 'tb_stops_hcm_v2' };
var CACHE_KEY_CFG     = 'tb_cfg_v1';
var OLD_CACHE_KEY_CFG = 'hb_cfg_v2';
var CACHE_KEY_NEARBY  = 'tb_nearby_v1';
var STOPS_TTL_MS      = 24 * 60 * 60 * 1000; // 24 hours
var NEARBY_CACHE_TTL_MS   = 5 * 60 * 1000;   // 5 minutes
var NEARBY_CACHE_RADIUS_M = 40;              // 40 m geo-cache radius

// Default configuration (can be overridden in Pebble App Settings)
var cfg = {
  proxyUrl: DEFAULT_PROXY_URL,
  demoMode: false,
  alertMin: 2,
  resumeLastStop: true,
  cityMode: 'auto',   // 'auto' | 'hn' | 'hcm'
  detectedCity: 'hn'  // last GPS-detected city ('hn' | 'hcm')
};
var lastSentWatchCity = -1;

// Built-in Hanoi Bach Khoa / Giai Phong demo dataset for offline/emulator testing
var DEMO_STOPS_HN = [
  { id: 157, name: '64 Giai Phong',  dist: 60,  dir: 0, lat: 21.00492, lng: 105.84120, nextRoute: '32',  nextMin: 5,  routes: ['03A','08B','08BCT','21A','25','28','32','41','E08'] },
  { id: 170, name: '17 Giai Phong',  dist: 85,  dir: 1, lat: 21.00492, lng: 105.84155, nextRoute: '21A', nextMin: 9,  routes: ['21A','21B','26'] },
  { id: 171, name: 'Ta Quang Buu',   dist: 190, dir: 0, lat: 21.00380, lng: 105.84510, nextRoute: '32',  nextMin: 10, routes: ['03A','08B','08BCT','25','28','32','41'] },
  { id: 185, name: 'Phuong Mai',     dist: 310, dir: 0, lat: 21.00120, lng: 105.84110, nextRoute: '107', nextMin: 12, routes: ['107','32','28'] }
];

var DEMO_ETAS_HN = {
  157: [
    { route: '32',    dest: 'Giáp Bát',     sec: 600,  dir: 2, outDest: 'Nhổn',     inDest: 'Giáp Bát' },
    { route: '32',    dest: 'Gia Lâm',      sec: 1080, dir: 1, outDest: 'Nhổn',     inDest: 'Giáp Bát' },
    { route: '03A',   dest: 'Giáp Bát',     sec: 780,  dir: 2, outDest: 'Gia Lâm',  inDest: 'Giáp Bát' },
    { route: '28',    dest: 'Nước Ngầm',    sec: 865,  dir: 2, outDest: 'ĐH Mỏ',    inDest: 'Nước Ngầm' },
    { route: '08BCT', dest: 'Đông Mỹ',      sec: 1440, dir: 1, outDest: 'Đông Mỹ',  inDest: 'Long Biên' }
  ],
  170: [
    { route: '21A',   dest: 'Yên Nghĩa',    sec: 540,  dir: 1, outDest: 'Yên Nghĩa', inDest: 'Giáp Bát' },
    { route: '26',    dest: 'SVĐ Quốc gia', sec: 960,  dir: 1, outDest: 'SVĐ Quốc gia', inDest: 'Mai Động' }
  ],
  171: [
    { route: '32',    dest: 'Nhổn',         sec: 480,  dir: 1, outDest: 'Nhổn',     inDest: 'Giáp Bát' },
    { route: '03A',   dest: 'Gia Lâm',      sec: 840,  dir: 1, outDest: 'Gia Lâm',  inDest: 'Giáp Bát' }
  ],
  185: [
    { route: '107',   dest: 'Hoà Lạc',      sec: 720,  dir: 1, outDest: 'Hoà Lạc',  inDest: 'Kim Mã' },
    { route: '32',    dest: 'Giáp Bát',     sec: 900,  dir: 2, outDest: 'Nhổn',     inDest: 'Giáp Bát' }
  ]
};

// Built-in HCMC District 1 demo dataset (from data/hcmc-live-sample.json)
var DEMO_STOPS_HCM = [
  { id: 26,   name: 'KTX Trần Hưng Đạo · 135', dist: 45,   dir: 0, lat: 10.767064, lng: 106.694824, nextRoute: '88',  nextMin: 3, routes: ['01','139','152','45','53','56','75','86','88'] },
  { id: 8206, name: 'Ga Bến Thành · 2-4',      dist: 383,  dir: 0, lat: 10.770021, lng: 106.696622, nextRoute: '155', nextMin: 6, routes: ['155','156D','156V'] },
  { id: 30,   name: 'ĐTC Hàm Nghi · 1',        dist: 746,  dir: 0, lat: 10.771001, lng: 106.700356, nextRoute: '152', nextMin: 4, routes: ['109','152','52','93'] },
  { id: 506,  name: 'ĐH Bách Khoa',            dist: 4102, dir: 0, lat: 10.772603, lng: 106.657698, nextRoute: '08',  nextMin: 5, routes: ['08','50','59','63-1','94'] }
];

var DEMO_ETAS_HCM = {
  26: [
    { route: '88',  dest: 'Chợ Long Phước', sec: 154, dir: 1, outDest: 'Chợ Long Phước', inDest: 'Bến Thành' },
    { route: '152', dest: 'SB TSN',         sec: 310, dir: 1, outDest: 'SB TSN',         inDest: 'KDC Trung Sơn' },
    { route: '01',  dest: 'Ga Ba Son',      sec: 460, dir: 2, outDest: 'BX Chợ Lớn',     inDest: 'Ga Ba Son' },
    { route: '45',  dest: 'BX Miền Đông',   sec: 680, dir: 1, outDest: 'BX Miền Đông',   inDest: 'ĐH Kinh tế' }
  ],
  8206: [
    { route: '155',  dest: 'Ga Nhà hát TP', sec: 360, dir: 1, outDest: 'Ga Nhà hát TP', inDest: '' },
    { route: '156D', dest: 'BV Mắt TP.HCM', sec: 540, dir: 1, outDest: 'BV Mắt TP.HCM', inDest: '' }
  ],
  30: [
    { route: '152', dest: 'SB TSN', sec: 240, dir: 1, outDest: 'SB TSN', inDest: 'KDC Trung Sơn' },
    { route: '109', dest: 'SB TSN', sec: 480, dir: 1, outDest: 'SB TSN', inDest: 'BX Sài Gòn' }
  ],
  506: [
    { route: '08', dest: 'ĐH Quốc gia', sec: 300, dir: 1, outDest: 'ĐH Quốc gia', inDest: 'BX Quận 8' },
    { route: '50', dest: 'ĐH Quốc gia', sec: 600, dir: 1, outDest: 'ĐH Quốc gia', inDest: 'ĐH Bách khoa' }
  ]
};

function activeCityCode() {
  if (cfg.cityMode === 'hn' || cfg.cityMode === 'hcm') return cfg.cityMode;
  return (cfg.detectedCity === 'hcm') ? 'hcm' : 'hn';
}

function cityToInt(city) {
  return (city === 'hcm') ? 1 : 0;
}

function loadConfig() {
  try {
    var raw = localStorage.getItem(CACHE_KEY_CFG);
    var migrated = false;
    if (!raw) {
      raw = localStorage.getItem(OLD_CACHE_KEY_CFG);
      migrated = !!raw;
    }
    if (raw) {
      var parsed = JSON.parse(raw);
      if (typeof parsed.proxyUrl === 'string' && parsed.proxyUrl.trim()) {
        cfg.proxyUrl = parsed.proxyUrl.trim().replace(/\/+$/, '');
      }
      if (typeof parsed.demoMode === 'boolean') cfg.demoMode = parsed.demoMode;
      if (typeof parsed.alertMin === 'number') cfg.alertMin = parsed.alertMin;
      if (typeof parsed.resumeLastStop === 'boolean') cfg.resumeLastStop = parsed.resumeLastStop;
      if (parsed.cityMode === 'auto' || parsed.cityMode === 'hn' || parsed.cityMode === 'hcm') {
        cfg.cityMode = parsed.cityMode;
      }
      if (parsed.detectedCity === 'hn' || parsed.detectedCity === 'hcm') {
        cfg.detectedCity = parsed.detectedCity;
      }
      if (migrated) saveConfig();
    }
  } catch (e) {}
}

function saveConfig() {
  try { localStorage.setItem(CACHE_KEY_CFG, JSON.stringify(cfg)); } catch (e) {}
}

// Sequential AppMessage queue (prevents Pebble outbox collisions)
var msgQueue = [];
var msgBusy = false;

function enqueueMessage(dict) {
  msgQueue.push(dict);
  if (!msgBusy) pumpQueue();
}

function pumpQueue() {
  if (msgQueue.length === 0) {
    msgBusy = false;
    return;
  }
  msgBusy = true;
  var next = msgQueue.shift();
  Pebble.sendAppMessage(
    next,
    function () { pumpQueue(); },
    function (err) {
      console.log('AppMessage send failed: ' + JSON.stringify(err));
      pumpQueue();
    }
  );
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  var R = 6371000;
  var dLat = (lat2 - lat1) * Math.PI / 180;
  var dLon = (lon2 - lon1) * Math.PI / 180;
  var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
          Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
          Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function inHanoi(lat, lng) {
  return lat >= HANOI_BOUNDS.minLat && lat <= HANOI_BOUNDS.maxLat &&
         lng >= HANOI_BOUNDS.minLng && lng <= HANOI_BOUNDS.maxLng;
}

function inHcmc(lat, lng) {
  var inMainland = lat >= HCMC_MAINLAND.minLat && lat <= HCMC_MAINLAND.maxLat &&
                   lng >= HCMC_MAINLAND.minLng && lng <= HCMC_MAINLAND.maxLng;
  var inConDao = lat >= HCMC_CONDAO.minLat && lat <= HCMC_CONDAO.maxLat &&
                 lng >= HCMC_CONDAO.minLng && lng <= HCMC_CONDAO.maxLng;
  return inMainland || inConDao;
}

function detectCityFromCoords(lat, lng) {
  if (inHanoi(lat, lng)) return 'hn';
  if (inHcmc(lat, lng)) return 'hcm';
  return null;
}

var TRANSIT_ABBREV_RULES = [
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

function shortenDestName(dest) {
  if (!dest) return '';
  var s = String(dest);
  if (s.normalize) s = s.normalize('NFC');
  s = s.replace(/\s+/g, ' ').trim();
  if (/^Lượt\s+(?:đi|về)\s*:\s*/i.test(s)) {
    s = s.replace(/^Lượt\s+(?:đi|về)\s*:\s*/i, '').trim();
    var lparts = s.split(/\s+[-–—]\s+/);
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
  for (var i = 0; i < TRANSIT_ABBREV_RULES.length; i++) {
    s = s.replace(TRANSIT_ABBREV_RULES[i][0], TRANSIT_ABBREV_RULES[i][1]);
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
  return sliceUtf8(s, 30);
}

// Parse TimBus FleetCode e.g. "32 (Về Bến xe Giáp Bát)" -> { dir: 2, dest: "Giáp Bát" }
function parseFleetCode(fleetCode) {
  var dir = 1; // Forward (Đi)
  var dest = '';
  if (!fleetCode) return { dir: dir, dest: dest };
  var m = fleetCode.match(/\((.+)\)/);
  if (m && m[1]) {
    var inner = m[1].trim();
    if (/^Về\s/i.test(inner)) {
      dir = 2; // Return (Về)
      inner = inner.replace(/^Về\s+/i, '');
    } else if (/^Đi\s/i.test(inner)) {
      dir = 1;
      inner = inner.replace(/^Đi\s+/i, '');
    }
    dest = shortenDestName(inner);
  }
  return { dir: dir, dest: dest || shortenDestName(fleetCode) };
}

function utf8ByteLength(str) {
  if (!str) return 0;
  var bytes = 0;
  for (var i = 0; i < str.length; i++) {
    var code = str.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else bytes += 3;
  }
  return bytes;
}

function sliceUtf8(str, maxBytes) {
  if (!str) return '';
  var out = '';
  var bytes = 0;
  var cut = false;
  for (var i = 0; i < str.length; i++) {
    var code = str.charCodeAt(i);
    var charBytes = code < 0x80 ? 1 : (code < 0x800 ? 2 : 3);
    if (bytes + charBytes > maxBytes) { cut = true; break; }
    out += str.charAt(i);
    bytes += charBytes;
  }
  out = out.trim();
  if (cut) {
    var sp = out.lastIndexOf(' ');
    if (sp > out.length * 0.55) out = out.slice(0, sp).trim();
  }
  return out.replace(/[,–—-]\s*$/, '').trim();
}

function shortenStopName(name) {
  if (!name) return '';
  var s = String(name);
  if (s.normalize) s = s.normalize('NFC');
  s = s.replace(/\s+/g, ' ').trim();

  // Preserve trailing " · <bay/disambiguator>" so disambiguated same-name stops remain distinct
  var suffix = '';
  var sepIdx = s.lastIndexOf(' · ');
  if (sepIdx !== -1) {
    suffix = s.slice(sepIdx);
    s = s.slice(0, sepIdx).trim();
  }

  // 1. Strip pole suffixes & verbose boilerplate prefixes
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

  // 2. Standard readable Vietnamese transit abbreviations
  for (var i = 0; i < TRANSIT_ABBREV_RULES.length; i++) {
    s = s.replace(TRANSIT_ABBREV_RULES[i][0], TRANSIT_ABBREV_RULES[i][1]);
  }
  s = s.replace(/^↔\s+(?:Số\s+nhà|Số)\s+/i, '↔ ');
  s = s.replace(/\s+/g, ' ').trim();

  // 3. If still long, strip filler prepositions & generic building prefixes
  if (s.length >= 16) {
    s = s
      .replace(/^(?:Cạnh|Gần|Trước|Sau|Qua)\s+/i, '')
      .replace(/\bSố\s+nhà\s+/gi, '')
      .replace(/\bTòa\s+nhà\s+/gi, '')
      .replace(/\s+\d+\s*m\b/gi, '')
      .trim();
  }

  if (s.length > 24 && s.indexOf(' -> ') !== -1) {
    s = s.split(' -> ')[0].trim();
  }

  // 4. Split " - " when long (preserving "Ngã 3/4 A - B" intersections)
  if (s.length > 24 && s.indexOf(' - ') !== -1 && !/^(?:↔\s+|ĐD\s+)?Ngã\s+[34tưba]/i.test(s)) {
    var parts = s.split(' - ');
    var head = parts[0].trim();
    var tail = parts[parts.length - 1].trim();
    if (/^\d/.test(tail)) {
      s = tail;
    } else if (head.length <= 24) {
      s = head;
    } else {
      s = tail.length < head.length ? tail : head;
    }
  }

  // 5. Split ", " when long: keep numbered street or primary landmark before comma
  if (s.length > 24 && s.indexOf(',') !== -1) {
    var cparts = s.split(',');
    var cleaned = [];
    for (var j = 0; j < cparts.length; j++) {
      var p = cparts[j].trim();
      if (p) cleaned.push(p);
    }
    if (cleaned.length >= 2) {
      var numbered = '';
      for (var k = 0; k < cleaned.length; k++) {
        if (/^\d+[A-Z]?\s+\S/i.test(cleaned[k]) && cleaned[k].length <= 24) {
          numbered = cleaned[k];
          break;
        }
      }
      if (numbered) {
        s = (/^↔\s/.test(cleaned[0]) && !/^↔\s/.test(numbered)) ? ('↔ ' + numbered) : numbered;
      } else if (cleaned[0].length >= 6) {
        s = cleaned[0];
      }
    }
  }

  // 6. Final compacting if still > 22 chars
  if (s.length > 22) {
    s = s
      .replace(/\bĐường\s+vào\s+/gi, '')
      .replace(/\bLối\s+vào\s+/gi, '')
      .replace(/\bTrước\s+cổng\s+/gi, 'Cổng ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  if (s.length > 0) {
    s = s.charAt(0).toUpperCase() + s.slice(1);
  }
  if (!suffix) {
    return sliceUtf8(s, 42);
  }
  var suffixBytes = utf8ByteLength(suffix);
  var baseBudget = Math.max(12, 42 - suffixBytes);
  var trimmedBase = utf8ByteLength(s) > baseBudget ? sliceUtf8(s, baseBudget) : s;
  var combined = (trimmedBase + suffix).trim();
  return utf8ByteLength(combined) <= 42 ? combined : sliceUtf8(combined, 42);
}

var lastCatalog = { hn: null, hcm: null };

function httpGetJson(url, cb, timeoutMs) {
  var xhr = new XMLHttpRequest();
  xhr.open('GET', url, true);
  xhr.timeout = timeoutMs || 10000;
  xhr.onload = function () {
    if (xhr.status >= 200 && xhr.status < 300) {
      try {
        cb(null, JSON.parse(xhr.responseText));
      } catch (e) {
        cb(e);
      }
    } else {
      var err = new Error('HTTP ' + xhr.status);
      err.status = xhr.status;
      try { err.body = JSON.parse(xhr.responseText); } catch (ignore) {}
      cb(err);
    }
  };
  xhr.onerror = function () { cb(new Error('Network error')); };
  xhr.ontimeout = function () { cb(new Error('Timeout')); };
  xhr.send();
}

var nearbyCache = {};

function getCachedNearby(city, lat, lng, routeNorm, nowMs) {
  var now = nowMs || Date.now();
  var key = city + ':' + routeNorm;
  var entry = nearbyCache[key];
  if (!entry && !routeNorm) {
    try {
      var raw = localStorage.getItem(CACHE_KEY_NEARBY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && parsed.city === city && !parsed.route) {
          nearbyCache[key] = parsed;
          entry = parsed;
        }
      }
    } catch (e) {}
  }
  if (!entry || !Array.isArray(entry.stops) || entry.stops.length === 0) return null;
  if ((now - entry.ts) >= NEARBY_CACHE_TTL_MS) return null;
  if (haversineMeters(lat, lng, entry.lat, entry.lng) > NEARBY_CACHE_RADIUS_M) return null;

  var fresh = [];
  for (var i = 0; i < entry.stops.length; i++) {
    var s = entry.stops[i];
    if (!s) continue;
    fresh.push({
      id: s.id,
      name: s.name,
      lat: s.lat,
      lng: s.lng,
      dist: haversineMeters(lat, lng, s.lat, s.lng),
      dir: s.dir || 0,
      code: s.code || '',
      isInternal: Boolean(s.isInternal),
      routes: s.routes ? s.routes.slice(0) : []
    });
  }
  fresh.sort(function (a, b) { return a.dist - b.dist; });
  return fresh;
}

function saveCachedNearby(city, lat, lng, routeNorm, stops) {
  if (!Array.isArray(stops) || stops.length === 0) return;
  var key = city + ':' + routeNorm;
  var entry = {
    ts: Date.now(),
    city: city,
    route: routeNorm,
    lat: lat,
    lng: lng,
    stops: stops
  };
  nearbyCache[key] = entry;
  if (!routeNorm) {
    try { localStorage.setItem(CACHE_KEY_NEARBY, JSON.stringify(entry)); } catch (e) {}
  }
}

function clearCachedNearby() {
  nearbyCache = {};
  try { localStorage.removeItem(CACHE_KEY_NEARBY); } catch (e) {}
}

function fetchNearbyStops(city, lat, lng, route, cb) {
  var c = (city === 'hcm') ? 'hcm' : 'hn';
  var routeNorm = route ? String(route).trim().toUpperCase() : '';
  var cached = getCachedNearby(c, lat, lng, routeNorm);
  if (cached) {
    cb(null, cached);
    return;
  }
  if (!cfg.proxyUrl) {
    cb(new Error('No proxy URL'));
    return;
  }
  var url = cfg.proxyUrl + '/nearby?city=' + encodeURIComponent(c) +
            '&lat=' + encodeURIComponent(lat.toFixed(5)) +
            '&lng=' + encodeURIComponent(lng.toFixed(5)) + '&dis=1500';
  if (route) {
    url += '&route=' + encodeURIComponent(route);
  }
  httpGetJson(url, function (err, data) {
    if (!err && data && Array.isArray(data.stops)) {
      saveCachedNearby(c, lat, lng, routeNorm, data.stops);
      cb(null, data.stops);
      return;
    }
    cb(err || new Error('Bad nearby payload'));
  }, 12000);
}

function unpackStopRow(row) {
  if (!Array.isArray(row)) return row;
  var id = row[0];
  var code = row[5] || '';
  var dm = (typeof row[6] === 'number') ? row[6] : 3;
  var fleet = row[4] ? String(row[4]).split(',') : [];
  var routes = [];
  for (var i = 0; i < fleet.length; i++) {
    var trimmed = fleet[i].trim();
    if (trimmed) routes.push(trimmed);
  }
  return {
    id: id,
    name: shortenStopName(row[1] || ''),
    lat: Number(row[2]),
    lng: Number(row[3]),
    routes: routes,
    code: code,
    isInternal: (code === 'VB-INT') || (Number(id) >= 100000),
    // dir byte: bit0 = legacy down flag; bits1-4 = bearing octant+1 (0 = unknown)
    dir: ((dm === 2) ? 1 : 0) | ((typeof row[9] === 'number' && row[9] >= 0 && row[9] < 8) ? ((row[9] + 1) << 1) : 0)
  };
}

function fetchAllStops(city, cb) {
  var c = (city === 'hcm') ? 'hcm' : 'hn';
  if (lastCatalog[c] && lastCatalog[c].length > 500) {
    cb(null, lastCatalog[c]);
    return;
  }
  var cacheKey = CACHE_KEYS_STOPS[c];
  try {
    var cached = localStorage.getItem(cacheKey);
    if (cached) {
      var obj = JSON.parse(cached);
      if (obj && obj.ts && (Date.now() - obj.ts) < STOPS_TTL_MS && obj.stops && obj.stops.length > 500) {
        lastCatalog[c] = obj.stops;
        cb(null, obj.stops);
        return;
      }
    }
  } catch (e) {}

  if (!cfg.proxyUrl) {
    cb(null, null);
    return;
  }

  httpGetJson(cfg.proxyUrl + '/stops?city=' + encodeURIComponent(c), function (err, data) {
    if (err || !data || !Array.isArray(data.stops) || data.stops.length === 0) {
      cb(err || new Error('Bad stops payload'));
      return;
    }
    var unpacked = [];
    for (var i = 0; i < data.stops.length; i++) {
      unpacked.push(unpackStopRow(data.stops[i]));
    }
    if (data.source !== 'fallback' && unpacked.length > 500) {
      lastCatalog[c] = unpacked;
      try {
        localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), stops: unpacked }));
      } catch (e) {}
    }
    cb(null, unpacked);
  }, 20000);
}

var etaCache = {};
var ETA_CACHE_TTL_MS = 8000;
var etaTrackMap = {};
var nearbySearchSeq = 0;

// Per-city schedule & live-GPS table generated from data/hanoi-routes.json + data/hcmc-routes.json
// Tuple: [openMinICT, closeMinICT, hasLiveGps (1=VinBus/TimBus/EBMS live, 0=none)]
var SCHEDULES = {"hcm":{"01":[300,1320,1],"03":[240,1260,1],"04":[300,1320,1],"05":[290,1070,1],"06":[295,1260,1],"07":[240,1200,1],"08":[270,1320,1],"08_TC":[372,453,1],"09":[225,1170,1],"10":[285,1260,1],"100":[285,1260,1],"101":[300,1230,1],"102":[270,1140,1],"103":[300,1230,1],"104":[270,1320,1],"107":[285,1200,1],"109":[330,1335,1],"110":[285,1200,1],"122":[285,1170,1],"126":[285,1200,1],"127":[300,1200,1],"128":[300,1200,1],"13":[240,1185,1],"139":[285,1320,1],"14":[240,1230,1],"140":[300,1260,1],"141":[300,1170,1],"145":[270,1230,1],"146":[285,1230,1],"148":[285,1260,1],"15":[285,1260,1],"150":[240,1320,1],"151":[240,1200,1],"152":[300,1320,1],"153":[300,1350,1],"154":[305,1330,1],"155":[300,1320,1],"156D":[305,1325,1],"156V":[300,1320,1],"157":[300,1325,1],"158":[300,1320,1],"159":[300,1320,1],"16":[300,1140,1],"160":[300,1320,1],"161":[300,1325,1],"162":[300,1325,1],"163D":[300,1320,1],"163V":[300,1320,1],"164":[300,1320,1],"164D":[300,1320,1],"164V":[300,1320,1],"165":[300,1320,1],"166":[300,1320,1],"167D":[300,1320,1],"167V":[305,1325,1],"168D":[300,1320,1],"168V":[305,1325,1],"169D":[305,1325,1],"169V":[300,1320,1],"170":[300,1320,1],"171":[300,1200,1],"172":[240,1290,1],"173":[255,1140,1],"179":[300,1390,1],"18":[270,1320,1],"180":[300,1260,1],"19":[300,1215,1],"20":[260,1275,1],"22":[260,1260,1],"23":[240,1230,1],"24":[240,1230,1],"25":[270,1260,1],"27":[285,1260,1],"28":[285,1230,1],"29":[300,1170,1],"30":[300,1320,1],"31":[300,1320,1],"32":[240,1260,1],"33":[270,1320,1],"34":[285,1320,1],"36":[285,1320,1],"38":[300,1320,1],"39":[300,1320,1],"41":[300,1160,1],"43":[285,1320,1],"44":[300,1320,1],"45":[285,1320,1],"46":[300,1140,1],"47":[240,1140,1],"48":[270,1200,1],"50":[330,1110,1],"52":[310,1095,1],"53":[285,1320,1],"55":[300,1320,1],"56":[300,1260,1],"57":[300,1110,1],"58":[285,1260,1],"59":[290,1140,1],"60-1":[285,1110,1],"60-15":[300,1050,1],"60-18":[360,990,1],"60-2":[300,1110,1],"60-3":[285,1080,1],"60-5":[300,1085,1],"60-7":[270,1230,1],"61":[285,1140,1],"61-2":[335,1095,1],"61-3":[330,1060,1],"61-37":[1145,1175,1],"61-38":[368,970,1],"61-39":[355,1035,1],"61-4":[300,1125,1],"61-51":[367,1200,1],"61-52":[0,1025,1],"61-53":[385,965,1],"61-55":[445,1005,1],"61-67":[430,995,1],"61-68":[0,1105,1],"61-70":[360,1110,1],"61-73":[372,980,1],"61-77":[340,1200,1],"61-8":[270,1200,1],"61-9":[315,1070,1],"62":[285,1260,1],"62-1":[310,1110,1],"62-10":[233,1103,1],"62-11":[315,990,1],"62-2":[230,1135,1],"62-5":[240,1140,1],"62-6":[320,865,1],"62-7":[290,1020,1],"62-8":[270,1170,1],"62-9":[195,1140,1],"63-1":[285,1095,1],"64":[300,1260,1],"65":[270,1320,1],"67":[240,1350,1],"68":[300,1140,1],"69":[300,1200,1],"70":[240,1265,1],"70-1":[180,1140,1],"70-2":[175,1140,1],"71":[300,1230,1],"72":[280,1155,1],"72-1":[240,1380,1],"72-2B":[160,1410,1],"72-2C":[0,1410,1],"72-4":[260,1020,1],"73":[270,1140,1],"74":[210,1260,1],"75":[240,1040,1],"76":[285,1320,1],"77":[300,1200,1],"78":[300,1200,1],"79":[270,1200,1],"81":[240,1260,1],"84":[280,1170,1],"85":[275,1230,1],"86":[300,1140,1],"87":[300,1230,1],"88":[285,1320,1],"89":[300,1320,1],"90":[270,1200,1],"91":[270,1260,1],"93":[255,1320,1],"94":[240,1140,1],"99":[300,1170,1],"D4":[300,1320,1],"DL01":[0,1380,1],"DL02":[540,1050,1],"DL03":[480,1350,1],"DL04":[540,960,1],"DL05":[480,1320,1],"DL06":[480,1140,1],"GIH1":[300,1260,1],"HS-01":[355,1039,1],"HS-02":[355,1045,1],"HS-03":[372,1025,1],"HS-04":[360,1042,1],"HS-05":[365,1038,1],"HS-06":[360,1031,1],"HS-07":[375,1030,1],"MRT1":[300,1320,1],"SWB1":[430,1100,1],"TGC1":[390,1230,1],"TIA":[270,1475,1]},"hn":{"01":[300,1260,1],"02":[300,1350,1],"02TC":[300,1350,1],"03A":[303,1263,1],"03B":[300,1200,1],"04":[300,1260,1],"04CT":[300,1260,1],"05":[300,1285,1],"06A":[300,1260,1],"06B":[300,1260,1],"06C":[300,1260,1],"06D":[325,1200,1],"06E":[315,1305,1],"07":[300,1355,1],"08A":[300,1325,1],"08ACT":[300,1325,1],"08B":[300,1250,1],"08BCT":[300,1250,1],"09A":[300,1295,1],"09ACT":[300,1295,1],"09B":[300,1290,1],"09BCT":[300,1290,1],"100":[300,1270,1],"101A":[300,1275,1],"101B":[305,1160,1],"102":[300,1280,1],"103A":[302,1200,1],"103B":[308,1210,1],"104":[300,1260,1],"105":[300,1260,1],"106":[300,1260,1],"107":[300,1250,1],"108":[265,1260,1],"108TC":[300,1260,1],"109":[300,1260,1],"11":[300,1320,1],"110":[300,1170,1],"111":[270,1220,1],"112":[285,1216,1],"113":[300,1200,1],"114":[300,1260,1],"115":[315,1230,1],"116":[290,1260,1],"117":[330,1230,1],"118":[300,1250,1],"119":[300,1230,1],"11CT":[300,1320,1],"12":[300,1260,1],"122":[300,1260,1],"122TC":[300,1260,1],"123":[300,1260,1],"124":[300,1260,1],"125":[300,1230,1],"126":[300,1200,1],"13":[300,1266,1],"142":[300,1260,1],"143":[300,1320,1],"144":[300,1260,1],"146":[300,1260,1],"146CT":[300,1260,1],"15":[300,1265,1],"157":[300,1275,1],"157TC":[300,1275,0],"158":[300,1260,1],"159":[300,1260,1],"16":[280,1280,1],"160":[300,1200,1],"161":[300,1200,1],"162":[320,1170,1],"163":[300,1140,1],"17":[300,1320,1],"19":[300,1295,1],"20A":[275,1247,1],"20ATC":[280,1190,1],"20B":[300,1204,1],"21A":[300,1260,1],"21B":[300,1260,1],"22A":[300,1320,1],"22B":[300,1320,1],"23":[300,1260,1],"23CT":[300,1260,1],"24":[300,1320,1],"25":[309,1260,1],"26":[300,1320,1],"27":[300,1260,1],"28":[300,1267,1],"29":[300,1260,1],"30":[300,1260,1],"30CT":[300,1260,1],"31":[300,1260,1],"31CT":[300,1260,1],"32":[300,1350,1],"32TC":[300,1350,1],"33":[300,1275,1],"34":[290,1355,1],"35A":[300,1260,1],"35B":[305,1260,1],"36":[300,1260,1],"37":[300,1290,1],"38":[300,1260,1],"39":[300,1260,1],"40":[300,1320,1],"40CT":[300,1320,1],"41":[300,1262,1],"42":[300,1260,1],"43":[300,1260,1],"46":[300,1260,1],"47A":[300,1290,1],"47B":[300,1245,1],"48":[300,1290,1],"49":[300,1260,1],"50":[300,1260,1],"51":[300,1260,1],"52":[306,1267,1],"52CT":[306,1267,1],"53A":[312,1290,1],"53B":[300,1250,1],"54":[270,1260,1],"55":[320,1250,1],"56A":[330,1240,1],"56B":[290,1120,1],"57":[300,1275,1],"58":[300,1185,1],"59":[300,1260,1],"60A":[300,1260,1],"60B":[300,1290,1],"61":[300,1260,1],"62":[300,1260,1],"63":[300,1305,1],"64":[300,1260,1],"65":[300,1260,1],"66":[300,1230,1],"67":[285,1235,1],"69":[300,1260,1],"71":[300,1170,0],"72":[300,1260,1],"74":[300,1230,1],"83":[300,1110,1],"84":[300,1265,1],"85":[300,1270,1],"86":[315,1330,1],"86CT":[315,1330,1],"87":[300,1350,1],"88":[300,1210,1],"89":[300,1246,1],"90":[330,1350,1],"91":[300,1290,1],"92":[270,1260,1],"93":[305,1245,1],"94":[305,1290,1],"95":[300,1265,1],"96":[300,1260,1],"97":[300,1260,1],"98":[300,1260,1],"99":[300,1270,1],"BRT01":[300,1320,1],"E01":[300,1260,1],"E02":[300,1330,1],"E03":[300,1260,1],"E04":[300,1290,1],"E05":[300,1290,1],"E06":[300,1290,1],"E06TC":[300,1260,1],"E07":[300,1290,1],"E07TC":[300,1260,1],"E08":[300,1270,1],"E08TC":[300,1270,0],"E09":[300,1290,1],"E09TC":[300,1290,0],"E10":[300,1320,1],"E11":[300,1295,1],"E11CT":[300,1265,0],"E11TC":[300,1295,1],"Metro 2A":[330,1320,1],"Metro 3":[330,1320,1],"NIA":[300,1540,1],"OCP1":[300,1439,1],"OCP2":[360,1439,1],"OCT1":[360,1439,1],"OCT2":[365,1439,1],"SMC1":[300,1330,1]}};

function formatMinutesHHMM(mins) {
  var h = Math.floor(mins / 60) % 24;
  var m = mins % 60;
  return h + ':' + (m < 10 ? '0' : '') + m;
}

// Classify why live ETA returned 0 moving buses at a stop:
//   reason 0 (nextMin -3): Closed / out of operating hours (with exact earliest resume time)
//   reason 1 (nextMin -2): Open stop, but routes lack live GPS feed
//   reason 2 (nextMin -4): Open GPS stop, temporarily no approaching bus on route right now
function classifyEmptyStop(city, stopRoutes, filterRoute, vbRoutes, nowMs) {
  var c = (city === 'hcm') ? 'hcm' : 'hn';
  var table = SCHEDULES[c] || SCHEDULES.hn;
  var ict = new Date((nowMs || Date.now()) + 7 * 60 * 60 * 1000);
  var nowMin = ict.getUTCHours() * 60 + ict.getUTCMinutes();
  var dow = ict.getUTCDay(); // 0=Sun, 5=Fri, 6=Sat
  var isWeekendZone = (dow === 0 || dow === 6 || (dow === 5 && nowMin >= 1020));

  var vbByRoute = {};
  var hasScheduledWait = false;
  if (vbRoutes && vbRoutes.length > 0) {
    for (var v = 0; v < vbRoutes.length; v++) {
      var vr = vbRoutes[v];
      if (!vr || !vr.route) continue;
      var vrKey = String(vr.route).trim().toUpperCase();
      vbByRoute[vrKey] = vr;
      if (vr.scheduled && vr.scheduled.length > 0) {
        if (!filterRoute || vrKey === String(filterRoute).trim().toUpperCase()) {
          hasScheduledWait = true;
        }
      }
    }
  }

  var list = [];
  if (filterRoute) {
    list = [filterRoute];
  } else if (stopRoutes && stopRoutes.length > 0) {
    list = stopRoutes;
  }

  if (list.length === 0) {
    if (nowMin >= 300 && nowMin < 1260) {
      return { reason: 2, nextMin: -4, resumeStr: '' };
    }
    return { reason: 0, nextMin: -3, resumeStr: '5:00' };
  }

  var openCount = 0;
  var openGpsCount = 0;
  var closingSoonGpsCount = 0;
  var earliestOpen = 1440;
  var earliestNonCtOpen = 1440;

  for (var i = 0; i < list.length; i++) {
    var code = String(list[i] || '').trim().toUpperCase();
    if (!code) continue;
    var base = code.replace(/(CT|TC)$/, '');
    var info = table[code] || table[base] || [300, 1260, 1];
    var openMin = info[0];
    var closeMin = info[1];
    var hasGps = (info[2] === 1) || !!vbByRoute[code];
    var isCt = (c === 'hn' && code.length > 2 && code.slice(-2) === 'CT');

    if (openMin < earliestOpen) earliestOpen = openMin;
    if (!isCt && openMin < earliestNonCtOpen) earliestNonCtOpen = openMin;

    // Handle past-midnight closing times (e.g. NIA 05:00-01:40 => [300, 1540], TIA 04:30-00:35 => [270, 1475])
    var effNow = (closeMin > 1440 && nowMin < closeMin - 1440) ? (nowMin + 1440) : nowMin;
    var isOpen = (effNow >= openMin && effNow < closeMin) && (!isCt || isWeekendZone);
    if (isOpen) {
      openCount++;
      if (hasGps) {
        openGpsCount++;
        if (effNow >= closeMin - 20) closingSoonGpsCount++;
      }
    }
  }

  var resumeMin = (earliestNonCtOpen < 1440) ? earliestNonCtOpen : ((earliestOpen < 1440) ? earliestOpen : 300);
  var resumeStr = formatMinutesHHMM(resumeMin);

  if (openCount === 0) {
    return { reason: 0, nextMin: -3, resumeStr: resumeStr };
  }
  if (openGpsCount === 0 && !hasScheduledWait) {
    return { reason: 1, nextMin: -2, resumeStr: '' };
  }
  if (!hasScheduledWait && closingSoonGpsCount === openGpsCount && openCount === openGpsCount) {
    return { reason: 0, nextMin: -3, resumeStr: resumeStr };
  }
  return { reason: 2, nextMin: -4, resumeStr: '' };
}

// Conservative schedule pre-filter for Bus stops list previews:
// skips live Worker requests only when every route is strictly outside [open-10m, close+15m]
// or every open route is confirmed to lack live GPS. Returns null if unknown/open.
function precheckStopForPreview(city, stopRoutes, nowMs) {
  var c = (city === 'hcm') ? 'hcm' : 'hn';
  var table = SCHEDULES[c] || SCHEDULES.hn;
  if (!stopRoutes || stopRoutes.length === 0) return null;

  var ict = new Date((nowMs || Date.now()) + 7 * 60 * 60 * 1000);
  var nowMin = ict.getUTCHours() * 60 + ict.getUTCMinutes();
  var dow = ict.getUTCDay();
  var isWeekendZone = (dow === 0 || dow === 6 || (dow === 5 && nowMin >= 1020));

  var openBufCount = 0;
  var openBufGpsCount = 0;
  var earliestOpen = 1440;
  var earliestNonCtOpen = 1440;

  for (var i = 0; i < stopRoutes.length; i++) {
    var code = String(stopRoutes[i] || '').trim().toUpperCase();
    if (!code) continue;
    var base = code.replace(/(CT|TC)$/, '');
    var info = table[code] || table[base];
    if (!info) return null;

    var openMin = info[0];
    var closeMin = info[1];
    var hasGps = (info[2] === 1);
    var isCt = (c === 'hn' && code.length > 2 && code.slice(-2) === 'CT');

    if (openMin < earliestOpen) earliestOpen = openMin;
    if (!isCt && openMin < earliestNonCtOpen) earliestNonCtOpen = openMin;

    var bufOpen = openMin - 10;
    var bufClose = closeMin + 15;
    var effNow = (bufClose > 1440 && nowMin < bufClose - 1440) ? (nowMin + 1440) : nowMin;
    var afterOpen = (effNow >= bufOpen) || (bufOpen < 0 && nowMin >= 1440 + bufOpen);
    var isOpenBuf = afterOpen && (effNow < bufClose) && (!isCt || isWeekendZone);
    if (isOpenBuf) {
      openBufCount++;
      if (hasGps) openBufGpsCount++;
    }
  }

  if (openBufCount === 0) {
    var resumeMin = (earliestNonCtOpen < 1440) ? earliestNonCtOpen : ((earliestOpen < 1440) ? earliestOpen : 300);
    return { nextMin: -3, nextRoute: formatMinutesHHMM(resumeMin) };
  }
  if (openBufGpsCount === 0) {
    return { nextMin: -2, nextRoute: '' };
  }
  return null;
}

function formatStopRoutes(routes) {
  if (!routes || !routes.length) return '';
  var out = '';
  for (var i = 0; i < routes.length; i++) {
    var r = String(routes[i] || '').trim();
    if (!r) continue;
    var sep = out ? ', ' : '';
    if (out.length + sep.length + r.length > 28) {
      if (out && out.length + 3 <= 32) out += '...';
      break;
    }
    out += sep + r;
  }
  return out;
}

function normalizeEbmsDirect(rawPreds) {
  var list = [];
  if (!Array.isArray(rawPreds)) return list;
  for (var i = 0; i < rawPreds.length; i++) {
    var g = rawPreds[i];
    if (!g) continue;
    var routeNo = String(g.rNo || '').trim();
    if (!routeNo) continue;
    var varId = Number(g.v);
    var dir = (varId === 2) ? 2 : 1;
    var rName = String(g.rN || '');
    var parts = rName.split(/\s+-\s+/);
    var inDest = parts.length >= 2 ? shortenDestName(parts[0]) : '';
    var outDest = parts.length >= 2 ? shortenDestName(parts[parts.length - 1]) : '';
    var predDest = shortenDestName(g.vN || '');
    var dest = predDest || (dir === 2 ? inDest : outDest);
    var arrs = Array.isArray(g.arrs) ? g.arrs : [];
    for (var j = 0; j < arrs.length; j++) {
      var a = arrs[j];
      if (!a) continue;
      var sec = Math.round(Number(a.t));
      if (isNaN(sec) || sec < 0) continue;
      list.push({
        route: routeNo,
        dest: dest,
        sec: sec,
        dir: dir,
        outDest: outDest || (dir === 1 ? dest : ''),
        inDest: inDest || (dir === 2 ? dest : ''),
        dist: Math.round(Number(a.d) || 0),
        speed: Math.round(Number(a.s) || 0),
        plate: String(a.v || '').trim(),
        fused: false,
        scheduled: false
      });
    }
  }
  list.sort(function (a, b) { return a.sec - b.sec; });
  return list;
}

function parseEtaPayload(data) {
  if (!data) return null;
  if (Array.isArray(data.etas)) {
    var rich = [];
    for (var i = 0; i < data.etas.length; i++) {
      var e = data.etas[i];
      if (!e) continue;
      var sec = parseInt(e.sec, 10);
      if (isNaN(sec) || sec < 0) continue;
      rich.push({
        route: String(e.route || '').trim(),
        dest: shortenDestName(e.dest || ''),
        sec: sec,
        dir: e.dir || 1,
        outDest: shortenDestName(e.outDest || ''),
        inDest: shortenDestName(e.inDest || ''),
        dist: Math.round(Number(e.dist) || 0),
        speed: Math.round(Number(e.speed) || 0),
        plate: String(e.plate || '').trim(),
        fused: Boolean(e.fused),
        scheduled: Boolean(e.scheduled)
      });
    }
    rich.sort(function (a, b) { return a.sec - b.sec; });
    return { etas: rich, vbRoutes: Array.isArray(data.routes) ? data.routes : [] };
  }
  if (data.success === true && data.st === false && data.dt === null) {
    return { etas: [], vbRoutes: Array.isArray(data.routes) ? data.routes : [] };
  }
  if (data.st === true && Array.isArray(data.dt)) {
    var list = [];
    for (var k = 0; k < data.dt.length; k++) {
      var row = data.dt[k];
      var rSec = parseInt(row.TimeRemained, 10);
      if (isNaN(rSec) || rSec < 0) continue;
      var parsed = parseFleetCode(row.FleetCode);
      var outD = row.outDest ? shortenDestName(row.outDest) : (parsed.dir === 1 ? parsed.dest : '');
      var inD = row.inDest ? shortenDestName(row.inDest) : (parsed.dir === 2 ? parsed.dest : '');
      list.push({
        route: String(row.Fleet || '').trim(),
        dest: parsed.dest,
        sec: rSec,
        dir: parsed.dir,
        outDest: outD,
        inDest: inD,
        dist: Math.round(Number(row.PartRemained) || 0),
        speed: Math.round(Number(row.Speed) || 0),
        plate: String(row.BienKiemSoat || '').trim(),
        fused: Boolean(row.fused),
        scheduled: Boolean(row.scheduled)
      });
    }
    list.sort(function (a, b) { return a.sec - b.sec; });
    return { etas: list, vbRoutes: Array.isArray(data.routes) ? data.routes : [] };
  }
  return null;
}

function clampNum(v, lo, hi) {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

// Per-vehicle observed-velocity EWMA smoother (calibrates VinBus-only routes & dampens jitter)
function applyVelocitySmoother(city, stopId, etas, nowMs) {
  if (!Array.isArray(etas) || etas.length === 0) return etas;
  var tNow = (typeof nowMs === 'number' && !isNaN(nowMs)) ? nowMs : Date.now();
  var keys = Object.keys(etaTrackMap);
  for (var p = 0; p < keys.length; p++) {
    if (tNow - etaTrackMap[keys[p]].ts > 300000) {
      delete etaTrackMap[keys[p]];
    }
  }
  for (var i = 0; i < etas.length; i++) {
    var e = etas[i];
    if (!e || e.scheduled) continue;
    var plate = String(e.plate || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
    var dist = Number(e.dist) || 0;
    if (!plate || dist <= 0) continue;

    var key = city + ':' + String(stopId) + ':' + String(e.route || '').trim().toUpperCase() + ':' + plate;
    var prev = etaTrackMap[key];
    var dt = prev ? (tNow - prev.ts) / 1000 : 0;

    if (!prev || dt < 5 || dt > 150 || dist > prev.dist + 250) {
      var initV = e.sec > 0 ? clampNum(dist / e.sec, 1.8, 10.0) : 4.5;
      etaTrackMap[key] = {
        ts: tNow,
        dist: dist,
        sec: e.sec,
        vSmooth: initV,
        samples: 1
      };
      continue;
    }

    var dd = Math.max(0, prev.dist - dist);
    var vSample;
    if (dd < 15 && dt < 35) {
      vSample = Math.max(1.8, prev.vSmooth * 0.85);
    } else {
      vSample = clampNum(dd / dt, 1.8, 10.0);
    }
    var vSmooth = 0.35 * vSample + 0.65 * prev.vSmooth;

    var blendedSec = e.sec;
    if (prev.samples >= 1 && dist >= 250) {
      var kinSec = Math.round(dist / vSmooth);
      var wKin = e.fused ? 0.25 : 0.40;
      blendedSec = Math.round((1 - wKin) * e.sec + wKin * kinSec);
    }

    var expected = Math.max(0, prev.sec - dt);
    var jump = blendedSec - expected;
    var finalSec = blendedSec;
    if (Math.abs(jump) > 45) {
      var sign = jump >= 0 ? 1 : -1;
      finalSec = Math.round(expected + sign * (45 + (Math.abs(jump) - 45) * 0.5));
    }
    finalSec = Math.round(clampNum(finalSec, 0, 7200));

    etaTrackMap[key] = {
      ts: tNow,
      dist: dist,
      sec: finalSec,
      vSmooth: vSmooth,
      samples: prev.samples + 1
    };
    e.sec = finalSec;
  }

  etas.sort(function (a, b) {
    var d = (a.sec || 0) - (b.sec || 0);
    if (d !== 0) return d;
    return (a.scheduled ? 1 : 0) - (b.scheduled ? 1 : 0);
  });
  return etas;
}

function fetchStopEtasLive(city, stationId, isInternal, cb, bypassCache) {
  var c = (city === 'hcm') ? 'hcm' : 'hn';
  if (cfg.demoMode || !cfg.proxyUrl) {
    var demoMap = (c === 'hcm') ? DEMO_ETAS_HCM : DEMO_ETAS_HN;
    var demoFallback = (c === 'hcm') ? DEMO_ETAS_HCM[26] : DEMO_ETAS_HN[157];
    cb(null, demoMap[stationId] || demoFallback, []);
    return;
  }
  var key = c + ':' + String(stationId);
  var cached = !bypassCache ? etaCache[key] : null;
  if (cached && (Date.now() - cached.ts) < ETA_CACHE_TTL_MS) {
    var ageSec = Math.floor((Date.now() - cached.ts) / 1000);
    var adjusted = [];
    for (var idx = 0; idx < cached.etas.length; idx++) {
      var item = cached.etas[idx];
      adjusted.push({
        route: item.route,
        dest: item.dest,
        sec: Math.max(0, item.sec - ageSec),
        dir: item.dir,
        outDest: item.outDest,
        inDest: item.inDest,
        dist: item.dist || 0,
        speed: item.speed || 0,
        plate: item.plate || '',
        fused: Boolean(item.fused),
        scheduled: Boolean(item.scheduled)
      });
    }
    cb(null, adjusted, cached.vbRoutes || []);
    return;
  }
  var url = cfg.proxyUrl + '/eta?city=' + encodeURIComponent(c) +
            '&stationId=' + encodeURIComponent(stationId) +
            (isInternal ? '&internal=1' : '') + '&compact=1';
  httpGetJson(url, function (err, data) {
    if (!err) {
      var parsed = parseEtaPayload(data);
      if (parsed) {
        var nowMs = Date.now();
        applyVelocitySmoother(c, stationId, parsed.etas, nowMs);
        etaCache[key] = { ts: nowMs, etas: parsed.etas, vbRoutes: parsed.vbRoutes };
        cb(null, parsed.etas, parsed.vbRoutes);
        return;
      }
      cb(new Error('Bad ETA payload'));
      return;
    }
    // HCMC phone-side fallback if datacenter IP hit EBMS Cloudflare WAF
    if (c === 'hcm' && err.body && err.body.code === 'CF_WAF_403' && err.body.directUrl) {
      httpGetJson(err.body.directUrl, function (dErr, rawPreds) {
        if (dErr || !Array.isArray(rawPreds)) {
          cb(dErr || err);
          return;
        }
        var nowMs = Date.now();
        var list = normalizeEbmsDirect(rawPreds);
        applyVelocitySmoother(c, stationId, list, nowMs);
        etaCache[key] = { ts: nowMs, etas: list, vbRoutes: [] };
        cb(null, list, []);
      }, 10000);
      return;
    }
    cb(err);
  }, 10000);
}

function etaListToPreviewEntry(etas, vbRoutes) {
  if (etas && etas.length > 0) {
    return {
      r: etas[0].route,
      s: etas[0].sec,
      d: etas[0].dir || 1,
      n: etas.length
    };
  }
  var hasSched = 0;
  var liveRoutes = [];
  if (Array.isArray(vbRoutes)) {
    for (var i = 0; i < vbRoutes.length; i++) {
      var vr = vbRoutes[i];
      if (!vr || !vr.route) continue;
      if (liveRoutes.indexOf(vr.route) === -1) liveRoutes.push(vr.route);
      if (Array.isArray(vr.scheduled) && vr.scheduled.length > 0) hasSched = 1;
    }
  }
  return { r: '', s: -1, d: 0, n: 0, sched: hasSched, liveRoutes: liveRoutes };
}

function fetchBatchPreviewEtas(city, stops, cb) {
  var c = (city === 'hcm') ? 'hcm' : 'hn';
  if (!stops || stops.length === 0) {
    cb(null, {});
    return;
  }
  var ids = [];
  for (var i = 0; i < stops.length; i++) {
    ids.push(String(stops[i].id));
  }
  var url = cfg.proxyUrl + '/etas?city=' + encodeURIComponent(c) +
            '&ids=' + ids.join(',') + '&mode=preview';
  httpGetJson(url, function (err, data) {
    if (!err && data && data.results && typeof data.results === 'object') {
      cb(null, data.results);
      return;
    }
    // Graceful fallback if deployed Worker is < v6.1
    var fallbackMap = {};
    var pending = stops.length;
    for (var j = 0; j < stops.length; j++) {
      (function (stObj) {
        fetchStopEtasLive(c, stObj.id, stObj.isInternal, function (e, etas, vbRoutes) {
          if (!e && Array.isArray(etas)) {
            fallbackMap[String(stObj.id)] = etaListToPreviewEntry(etas, vbRoutes);
          } else {
            fallbackMap[String(stObj.id)] = { err: 1 };
          }
          pending--;
          if (pending === 0) cb(null, fallbackMap);
        });
      })(stops[j]);
    }
  }, 10000);
}

function isApliteWatch() {
  try {
    if (Pebble && typeof Pebble.getActiveWatchInfo === 'function') {
      var info = Pebble.getActiveWatchInfo();
      if (info && info.platform) return info.platform === 'aplite';
    }
  } catch (e) {}
  return true;
}

function cleanPackField(s) {
  return String(s === undefined || s === null ? '' : s).replace(/[\x1e\x1f]/g, ' ');
}

function sendStopsToWatch(stops, gpsLoc, gpsAcc) {
  var count = Math.min(stops.length, 10);
  if (count === 0) {
    enqueueMessage({ Status: 3 }); // Not available (outside covered cities)
    return;
  }
  if (!isApliteWatch()) {
    var chunk = '';
    var chunkStart = 0;
    var firstChunk = true;
    for (var k = 0; k < count; k++) {
      var st = stops[k];
      var rec = [
        cleanPackField(st.id),
        cleanPackField(st.name),
        cleanPackField(st.dist),
        cleanPackField(st.dir || 0),
        cleanPackField(st.nextRoute || ''),
        cleanPackField((typeof st.nextMin === 'number') ? st.nextMin : -1)
      ].join('\x1f');
      var candidate = chunk ? (chunk + '\x1e' + rec) : rec;
      if (chunk && utf8ByteLength(candidate) > 340) {
        var pmsg = { Status: 0, StopCount: count, StopIdx: chunkStart, StopPack: chunk };
        if (firstChunk) {
          pmsg.GpsLoc = gpsLoc || stops[0].name;
          pmsg.GpsAcc = gpsAcc || 8;
          firstChunk = false;
        }
        enqueueMessage(pmsg);
        chunk = rec;
        chunkStart = k;
      } else {
        chunk = candidate;
      }
    }
    if (chunk) {
      var lastMsg = { Status: 0, StopCount: count, StopIdx: chunkStart, StopPack: chunk };
      if (firstChunk) {
        lastMsg.GpsLoc = gpsLoc || stops[0].name;
        lastMsg.GpsAcc = gpsAcc || 8;
      }
      enqueueMessage(lastMsg);
    }
    return;
  }
  for (var i = 0; i < count; i++) {
    var s = stops[i];
    var msg = {
      Status: 0,
      StopCount: count,
      StopIdx: i,
      StopId: s.id,
      StopName: s.name,
      StopDist: s.dist,
      StopDir: s.dir || 0,
      StopNextRoute: s.nextRoute || '',
      StopNextMin: (typeof s.nextMin === 'number') ? s.nextMin : -1
    };
    if (i === 0) {
      msg.GpsLoc = gpsLoc || s.name;
      msg.GpsAcc = gpsAcc || 8;
    }
    enqueueMessage(msg);
  }
}

function sendStopPreviewPatch(idx, stop) {
  enqueueMessage({
    Status: 0,
    StopIdx: idx,
    StopId: stop.id,
    StopDir: stop.dir || 0,
    StopNextRoute: stop.nextRoute || '',
    StopNextMin: (typeof stop.nextMin === 'number') ? stop.nextMin : -1
  });
}

// Keep one soonest bus per unique (route, dir) so busy stops show every serving route
// without duplicate route badges crowding out 90/107. On single-route stops, include 1
// follow-up bus spaced >= 90s later so commuters still see the backup bus.
function selectWatchEtas(etas, filterRoute, maxCount) {
  var cap = maxCount || 10;
  if (!Array.isArray(etas) || etas.length === 0) return [];
  var sorted = etas.slice(0);
  sorted.sort(function (a, b) {
    var d = (a.sec || 0) - (b.sec || 0);
    if (d !== 0) return d;
    return (a.scheduled ? 1 : 0) - (b.scheduled ? 1 : 0);
  });

  var seen = {};
  var lastSecByKey = {};
  var primary = [];
  var extras = [];
  for (var i = 0; i < sorted.length; i++) {
    var e = sorted[i];
    if (!e || !e.route) continue;
    var key = String(e.route).trim().toUpperCase() + '|' + (e.dir || 1);
    if (!seen[key]) {
      seen[key] = true;
      lastSecByKey[key] = e.sec || 0;
      primary.push(e);
    } else if ((e.sec || 0) - lastSecByKey[key] >= 90) {
      lastSecByKey[key] = e.sec || 0;
      extras.push(e);
    }
  }

  // Guarantee a saved/filtered route makes the watch cut even at a 13+ route hub
  var fNorm = filterRoute ? String(filterRoute).trim().toUpperCase() : '';
  if (fNorm) {
    for (var j = 1; j < primary.length; j++) {
      if (String(primary[j].route).trim().toUpperCase() === fNorm) {
        var hit = primary.splice(j, 1)[0];
        primary.unshift(hit);
        break;
      }
    }
  }

  var out = primary.slice(0, cap);
  if (out.length === 1 && extras.length > 0 && cap >= 2) {
    out.push(extras[0]);
  }
  return out;
}

// Earliest live follow-up bus for the hero's (route, dir) spaced >= 90s later
function findHeroFollowupSec(etas, hero) {
  if (!Array.isArray(etas) || !hero || !hero.route) return 0;
  var rNorm = String(hero.route).trim().toUpperCase();
  var hDir = hero.dir || 1;
  var hSec = hero.sec || 0;
  var best = 0;
  for (var i = 0; i < etas.length; i++) {
    var e = etas[i];
    if (!e || e.scheduled || !e.route) continue;
    if (String(e.route).trim().toUpperCase() !== rNorm) continue;
    if ((e.dir || 1) !== hDir) continue;
    var s = e.sec || 0;
    if (s >= hSec + 90 && (best === 0 || s < best)) best = s;
  }
  return best;
}

function sendEtasToWatch(city, stopId, stopName, stopDir, etas, stopRoutes, filterRoute, vbRoutes) {
  var selected = selectWatchEtas(etas, filterRoute, 10);
  var count = selected.length;
  var pollSec = 60;
  if (count > 0) {
    var lead = selected[0].sec;
    if (lead <= 240) pollSec = 15;
    else if (lead <= 600) pollSec = 25;
    else if (lead <= 1200) pollSec = 45;
    else pollSec = 60;
  }
  if (count === 0) {
    var cls = classifyEmptyStop(city, stopRoutes, filterRoute, vbRoutes);
    enqueueMessage({
      Status: 0,
      EtaStopId: stopId,
      EtaStopName: stopName,
      EtaStopDir: stopDir || 0,
      EtaCount: 0,
      EtaDir: cls.reason,
      StopRoutes: (cls.reason === 0) ? cls.resumeStr : formatStopRoutes(stopRoutes),
      PollSec: 60
    });
    return;
  }
  var heroNextSec = (!selected[0].scheduled) ? findHeroFollowupSec(etas, selected[0]) : 0;
  if (!isApliteWatch()) {
    var chunk = '';
    var chunkStart = 0;
    var firstChunk = true;
    for (var k = 0; k < count; k++) {
      var bk = selected[k];
      var dk = (bk.dir || 1) | (bk.scheduled ? 4 : 0);
      var rec = [
        cleanPackField(bk.route),
        cleanPackField(bk.dest),
        cleanPackField(bk.sec),
        cleanPackField(dk),
        cleanPackField(bk.outDest || ''),
        cleanPackField(bk.inDest || '')
      ].join('\x1f');
      var candidate = chunk ? (chunk + '\x1e' + rec) : rec;
      if (chunk && utf8ByteLength(candidate) > 320) {
        var emsg = {
          Status: 0,
          EtaStopId: stopId,
          EtaStopName: stopName,
          EtaStopDir: stopDir || 0,
          EtaCount: count,
          EtaIdx: chunkStart,
          PollSec: pollSec,
          EtaPack: chunk
        };
        if (firstChunk) {
          emsg.EtaNextSec = heroNextSec;
          firstChunk = false;
        }
        enqueueMessage(emsg);
        chunk = rec;
        chunkStart = k;
      } else {
        chunk = candidate;
      }
    }
    if (chunk) {
      var lastEmsg = {
        Status: 0,
        EtaStopId: stopId,
        EtaStopName: stopName,
        EtaStopDir: stopDir || 0,
        EtaCount: count,
        EtaIdx: chunkStart,
        PollSec: pollSec,
        EtaPack: chunk
      };
      if (firstChunk) {
        lastEmsg.EtaNextSec = heroNextSec;
      }
      enqueueMessage(lastEmsg);
    }
    return;
  }
  for (var i = 0; i < count; i++) {
    var b = selected[i];
    var etaDir = (b.dir || 1) | (b.scheduled ? 4 : 0);
    enqueueMessage({
      Status: 0,
      EtaStopId: stopId,
      EtaStopName: stopName,
      EtaStopDir: stopDir || 0,
      EtaCount: count,
      EtaIdx: i,
      EtaRoute: b.route,
      EtaDest: b.dest,
      EtaSec: b.sec,
      EtaDir: etaDir,
      EtaOutDest: b.outDest || '',
      EtaInDest: b.inDest || '',
      EtaNextSec: (i === 0 ? heroNextSec : 0),
      PollSec: pollSec
    });
  }
}

var lastNearbyStops = [];
var lastNearbyCity = 'hn';

function syncWatchCity(city) {
  var codeInt = cityToInt(city);
  if (codeInt !== lastSentWatchCity) {
    lastSentWatchCity = codeInt;
    enqueueMessage({ ConfigCity: codeInt });
  }
}

function resolveCityForGps(lat, lng) {
  var gpsCity = detectCityFromCoords(lat, lng);
  if (cfg.cityMode === 'hn') {
    return (gpsCity === 'hn') ? 'hn' : null;
  }
  if (cfg.cityMode === 'hcm') {
    return (gpsCity === 'hcm') ? 'hcm' : null;
  }
  // Auto mode
  if (gpsCity) {
    if (cfg.detectedCity !== gpsCity) {
      cfg.detectedCity = gpsCity;
      saveConfig();
    }
    syncWatchCity(gpsCity);
    return gpsCity;
  }
  return null;
}

function handleFindStops() {
  var seq = ++nearbySearchSeq;
  var curCity = activeCityCode();
  if (cfg.demoMode || !cfg.proxyUrl) {
    syncWatchCity(curCity);
    lastNearbyCity = curCity;
    if (curCity === 'hcm') {
      lastNearbyStops = DEMO_STOPS_HCM.slice(0);
      sendStopsToWatch(DEMO_STOPS_HCM, 'KTX Trần Hưng Đạo', 8);
    } else {
      lastNearbyStops = DEMO_STOPS_HN.slice(0);
      sendStopsToWatch(DEMO_STOPS_HN, '64 Giai Phong', 8);
    }
    return;
  }
  navigator.geolocation.getCurrentPosition(
    function (pos) {
      if (seq !== nearbySearchSeq) return;
      var lat = pos.coords.latitude;
      var lng = pos.coords.longitude;
      var acc = Math.round(pos.coords.accuracy || 10);
      var city = resolveCityForGps(lat, lng);
      if (!city) {
        enqueueMessage({ Status: 3 }); // Not available
        return;
      }
      lastNearbyCity = city;
      enqueueMessage({ GpsAcc: acc });

      function deliver(rawStops) {
        if (seq !== nearbySearchSeq) return;
        var ranked = [];
        for (var i = 0; i < rawStops.length; i++) {
          var st = rawStops[i];
          var d = typeof st.dist === 'number' ? Math.round(st.dist) : haversineMeters(lat, lng, st.lat, st.lng);
          ranked.push({
            id: st.id,
            name: shortenStopName(st.name),
            dist: d,
            dir: (typeof st.dir === 'number') ? st.dir : 0,
            isInternal: Boolean(st.isInternal) || (st.code === 'VB-INT') || (Number(st.id) >= 100000),
            routes: st.routes || [],
            nextRoute: '',
            nextMin: -1,
            skipFetch: false
          });
        }
        ranked.sort(function (a, b) { return a.dist - b.dist; });
        var top = ranked.slice(0, 10);
        if (top.length === 0) {
          enqueueMessage({ Status: 3 });
          return;
        }
        lastNearbyStops = top;

        // Precheck schedules locally so closed/non-GPS stops resolve with 0 preview requests
        var toFetch = [];
        for (var p = 0; p < top.length; p++) {
          var pre = precheckStopForPreview(city, top[p].routes);
          if (pre) {
            top[p].nextMin = pre.nextMin;
            top[p].nextRoute = pre.nextRoute;
            top[p].skipFetch = true;
          } else {
            toFetch.push(top[p]);
          }
        }

        // Preserve strict distance ordering; only soft-demote confirmed non-GPS stops (-2)
        function sortBucket(s) {
          return (s.nextMin === -2) ? 1 : 0;
        }

        var nearestLabel = (top[0].dist <= 300) ? top[0].name : '';
        var listSent = false;
        var sendInitialTimer = null;

        function flushInitialList() {
          if (seq !== nearbySearchSeq || listSent) return;
          if (sendInitialTimer) clearTimeout(sendInitialTimer);
          listSent = true;
          top.sort(function (a, b) {
            var ba = sortBucket(a);
            var bb = sortBucket(b);
            if (ba !== bb) return ba - bb;
            return a.dist - b.dist;
          });
          lastNearbyStops = top;
          sendStopsToWatch(top, nearestLabel, acc);
          // Lazily warm full stop catalog after preview waves so first opposite-stop jump is instant
          if (!cfg.demoMode && cfg.proxyUrl && !(lastCatalog[city] && lastCatalog[city].length > 500)) {
            setTimeout(function () {
              fetchAllStops(city, function () {});
            }, 2500);
          }
        }

        if (toFetch.length === 0) {
          flushInitialList();
          return;
        }

        var wave1Stops = toFetch.slice(0, Math.min(5, toFetch.length));
        var wave2Stops = toFetch.slice(wave1Stops.length);
        sendInitialTimer = setTimeout(flushInitialList, 1500);

        function applySingleLivePreview(stopObj, err, etas, vbRoutes) {
          if (seq !== nearbySearchSeq) return;
          if (!err && Array.isArray(etas)) {
            if (etas.length > 0) {
              stopObj.nextRoute = etas[0].route;
              stopObj.nextMin = (etas[0].sec <= 30) ? 0 : Math.max(1, Math.round(etas[0].sec / 60));
              if (!(stopObj.dir & 0x1E)) stopObj.dir = (etas[0].dir === 2) ? 1 : 0;
            } else {
              var cls = classifyEmptyStop(city, stopObj.routes, '', vbRoutes);
              stopObj.nextMin = cls.nextMin; // -3=closed, -2=no GPS, -4=no bus now
              stopObj.nextRoute = (cls.nextMin === -3) ? cls.resumeStr : '';
            }
          }
          if (listSent && stopObj.nextMin !== -1) {
            var curIdx = top.indexOf(stopObj);
            if (curIdx !== -1) sendStopPreviewPatch(curIdx, stopObj);
          }
        }

        function applyBatchResults(stopsSubset, resultsMap) {
          if (seq !== nearbySearchSeq) return;
          for (var j = 0; j < stopsSubset.length; j++) {
            var stopObj = stopsSubset[j];
            var res = resultsMap ? resultsMap[String(stopObj.id)] : null;
            if (!res || res.err) {
              (function (so) {
                fetchStopEtasLive(city, so.id, so.isInternal, function (e, etas, vbRoutes) {
                  applySingleLivePreview(so, e, etas, vbRoutes);
                });
              })(stopObj);
              continue;
            }
            if (res.r && typeof res.s === 'number' && res.s >= 0) {
              stopObj.nextRoute = res.r;
              stopObj.nextMin = (res.s <= 30) ? 0 : Math.max(1, Math.round(res.s / 60));
              if (!(stopObj.dir & 0x1E)) stopObj.dir = (res.d === 2) ? 1 : 0;
            } else {
              var vbRoutes = [];
              var lr = Array.isArray(res.liveRoutes) ? res.liveRoutes : [];
              for (var li = 0; li < lr.length; li++) {
                vbRoutes.push({
                  route: lr[li],
                  scheduled: res.sched ? [{ sec: 600, min: 10 }] : []
                });
              }
              var cls = classifyEmptyStop(city, stopObj.routes, '', vbRoutes);
              stopObj.nextMin = cls.nextMin;
              stopObj.nextRoute = (cls.nextMin === -3) ? cls.resumeStr : '';
            }
            if (listSent && stopObj.nextMin !== -1) {
              var curIdx = top.indexOf(stopObj);
              if (curIdx !== -1) sendStopPreviewPatch(curIdx, stopObj);
            }
          }
        }

        fetchBatchPreviewEtas(city, wave1Stops, function (err1, map1) {
          if (seq !== nearbySearchSeq) return;
          if (!err1 && map1) applyBatchResults(wave1Stops, map1);
          flushInitialList();
          if (wave2Stops.length > 0) {
            fetchBatchPreviewEtas(city, wave2Stops, function (err2, map2) {
              if (seq !== nearbySearchSeq) return;
              if (!err2 && map2) applyBatchResults(wave2Stops, map2);
            });
          }
        });
      }

      fetchNearbyStops(city, lat, lng, '', function (err, stops) {
        if (!err && stops && stops.length > 0) {
          deliver(stops);
          return;
        }
        fetchAllStops(city, function (err2, catalog) {
          if (err2 || !catalog) {
            enqueueMessage({ Status: 1 }); // Offline
            return;
          }
          var nearby = [];
          for (var i = 0; i < catalog.length; i++) {
            var d = haversineMeters(lat, lng, catalog[i].lat, catalog[i].lng);
            if (d <= 2000) {
              nearby.push({
                id: catalog[i].id,
                name: catalog[i].name,
                lat: catalog[i].lat,
                lng: catalog[i].lng,
                dist: d,
                dir: catalog[i].dir || 0,
                isInternal: Boolean(catalog[i].isInternal),
                routes: catalog[i].routes || []
              });
            }
          }
          deliver(nearby);
        });
      });
    },
    function () {
      enqueueMessage({ Status: 2 }); // Location off
    },
    { timeout: 12000, maximumAge: 5000, enableHighAccuracy: true }
  );
}

// GPS-dynamic resolution for Saved Routes: find closest stop serving `route`
function handleFindSavedRoute(route, dirMask) {
  var curCity = activeCityCode();
  var routeNorm = String(route || '').trim().toUpperCase();
  if (cfg.demoMode || !cfg.proxyUrl) {
    var dStops = (curCity === 'hcm') ? DEMO_STOPS_HCM : DEMO_STOPS_HN;
    var dEtasMap = (curCity === 'hcm') ? DEMO_ETAS_HCM : DEMO_ETAS_HN;
    var best = dStops[0];
    for (var i = 0; i < dStops.length; i++) {
      if (dStops[i].routes.indexOf(route) !== -1) {
        best = dStops[i];
        break;
      }
    }
    var dEtas = (dEtasMap[best.id] || dEtasMap[dStops[0].id] || []).filter(function (e) {
      if (String(e.route).toUpperCase() !== routeNorm) return true;
      return (e.dir & dirMask) !== 0;
    });
    sendEtasToWatch(curCity, best.id, best.name, best.dir, dEtas, best.routes, route, []);
    return;
  }

  navigator.geolocation.getCurrentPosition(
    function (pos) {
      var lat = pos.coords.latitude;
      var lng = pos.coords.longitude;
      var city = resolveCityForGps(lat, lng);
      if (!city) {
        enqueueMessage({ Status: 3 });
        return;
      }

      function pickAndSend(list) {
        var candidates = [];
        for (var i = 0; i < list.length; i++) {
          var st = list[i];
          var hasRoute = !st.routes || st.routes.indexOf(route) !== -1;
          if (!hasRoute && st.routes) {
            for (var r = 0; r < st.routes.length; r++) {
              if (String(st.routes[r]).toUpperCase() === routeNorm) {
                hasRoute = true;
                break;
              }
            }
          }
          if (hasRoute) {
            candidates.push({
              id: st.id,
              name: shortenStopName(st.name),
              dist: typeof st.dist === 'number' ? Math.round(st.dist) : haversineMeters(lat, lng, st.lat, st.lng),
              dir: (typeof st.dir === 'number') ? st.dir : 0,
              isInternal: Boolean(st.isInternal) || (st.code === 'VB-INT') || (Number(st.id) >= 100000),
              routes: st.routes || [route]
            });
          }
        }
        candidates.sort(function (a, b) { return a.dist - b.dist; });
        if (candidates.length === 0) {
          enqueueMessage({ Status: 4 }); // No bus
          return;
        }
        var chosen = candidates[0];
        lastNearbyCity = city;
        lastNearbyStops = [chosen];
        fetchStopEtasLive(city, chosen.id, chosen.isInternal, function (etaErr, etas, vbRoutes) {
          if (etaErr) {
            enqueueMessage({ Status: 1 });
            return;
          }
          var filtered = etas.filter(function (e) {
            if (String(e.route).toUpperCase() !== routeNorm) return true;
            return (e.dir & dirMask) !== 0;
          });
          sendEtasToWatch(city, chosen.id, chosen.name, chosen.dir, filtered, chosen.routes, route, vbRoutes);
        }, true);
      }

      fetchNearbyStops(city, lat, lng, route, function (err, stops) {
        if (!err && stops && stops.length > 0) {
          pickAndSend(stops);
          return;
        }
        fetchAllStops(city, function (err2, catalog) {
          if (err2 || !catalog) {
            enqueueMessage({ Status: 1 });
            return;
          }
          pickAndSend(catalog);
        });
      });
    },
    function () {
      enqueueMessage({ Status: 2 }); // Location off
    },
    { timeout: 12000, maximumAge: 5000, enableHighAccuracy: true }
  );
}

// Long-press UP/DOWN on the watch: find the stop on the other side of the road and open it.
// Opposite = within 160 m (Hanoi's opposite-lane stops are often 90-160 m apart), shares a route, travel
// bearing differs by >= 135 deg; an exact 180 deg match beats a slightly nearer 135 deg one. Falls back to
// the legacy up/down flag within 100 m when a bearing is unknown.
function handleOppositeStop(stopId) {
  var city = lastNearbyCity || activeCityCode();
  if (cfg.demoMode || !cfg.proxyUrl) {
    var demoStops = (city === 'hcm') ? DEMO_STOPS_HCM : DEMO_STOPS_HN;
    findOppositeStop(city, stopId, demoStops);
    return;
  }
  // fetchAllStops answers from memory when the catalog is already loaded, otherwise downloads it first
  fetchAllStops(city, function (err, catalog) {
    findOppositeStop(city, stopId, (!err && catalog) ? catalog : (lastCatalog[city] || []));
  });
}

function findOppositeStop(city, stopId, cat) {
  var me = null;
  var k;
  for (k = 0; k < cat.length; k++) { if (cat[k].id === stopId) { me = cat[k]; break; } }
  if (!me) { enqueueMessage({ Status: 6 }); return; }
  var myBr = ((me.dir >> 1) & 15) - 1;
  var best = null, bestD = 1e9;
  for (k = 0; k < cat.length; k++) {
    var c = cat[k];
    if (c.id === me.id) continue;
    var d = haversineMeters(me.lat, me.lng, c.lat, c.lng);
    if (d > 160) continue;
    var shared = false;
    for (var a = 0; a < c.routes.length && !shared; a++) {
      for (var b2 = 0; b2 < me.routes.length; b2++) { if (c.routes[a] === me.routes[b2]) { shared = true; break; } }
    }
    if (!shared) continue;
    var cBr = ((c.dir >> 1) & 15) - 1;
    var ok;
    if (myBr >= 0 && cBr >= 0) {
      var diff = Math.abs(myBr - cBr);
      if (diff > 4) diff = 8 - diff;
      ok = diff >= 3;
      if (ok && diff === 3) d += 40;
    } else {
      ok = d <= 100 && ((c.dir & 1) !== (me.dir & 1));
    }
    if (ok && d < bestD) { best = c; bestD = d; }
  }
  if (!best) { enqueueMessage({ Status: 6 }); return; }
  handleFetchStopEta(best.id, true);
}

function handleFetchStopEta(stopId, force) {
  var city = lastNearbyCity || activeCityCode();
  var stopName = '';
  var stopDir = 0;
  var stopRoutes = [];
  var isInternal = Number(stopId) >= 100000;
  for (var n = 0; n < lastNearbyStops.length; n++) {
    if (lastNearbyStops[n].id === stopId) {
      stopName = lastNearbyStops[n].name;
      stopDir = lastNearbyStops[n].dir || 0;
      stopRoutes = lastNearbyStops[n].routes || [];
      isInternal = Boolean(lastNearbyStops[n].isInternal) || isInternal;
      break;
    }
  }
  var cat = lastCatalog[city];
  if (!stopName && cat) {
    for (var k = 0; k < cat.length; k++) {
      if (cat[k].id === stopId) {
        stopName = shortenStopName(cat[k].name);
        stopDir = cat[k].dir || 0;
        stopRoutes = cat[k].routes || [];
        isInternal = Boolean(cat[k].isInternal) || isInternal;
        break;
      }
    }
  }
  if (!stopName) {
    var dStops = (city === 'hcm') ? DEMO_STOPS_HCM : DEMO_STOPS_HN;
    for (var i = 0; i < dStops.length; i++) {
      if (dStops[i].id === stopId) {
        stopName = dStops[i].name;
        stopDir = dStops[i].dir;
        stopRoutes = dStops[i].routes || [];
        break;
      }
    }
  }
  fetchStopEtasLive(city, stopId, isInternal, function (err, etas, vbRoutes) {
    if (err) {
      enqueueMessage({ Status: 1 }); // Offline
      return;
    }
    sendEtasToWatch(city, stopId, stopName, stopDir, etas, stopRoutes, '', vbRoutes);
  }, !!force);
}

// System UI (Timeline Pins) lacks U+2194 (↔), so convert to readable "ĐD " + keep concise
function toTimelineStop(stopName) {
  var s = shortenStopName(stopName || '');
  s = s.replace(/^↔\s*/, 'ĐD ');
  return sliceUtf8(s, 28);
}

// Local Timeline Pin reminder (Pebble App 2.0+, zero cloud server, uses publishedMedia BUS_PIN icon)
function handleScheduleTimelinePin(route, stopName, dest, etaSec) {
  if (typeof Pebble.insertTimelinePin !== 'function') return;
  var city = lastNearbyCity || activeCityCode();
  var arrivalMs = Date.now() + etaSec * 1000;
  var reminderTime = new Date(Math.max(Date.now() + 15000, arrivalMs - cfg.alertMin * 60 * 1000));
  var tlStop = toTimelineStop(stopName);
  var tlDest = shortenDestName(dest || '');
  var subtitle = tlDest ? ('to ' + tlDest) : tlStop;
  var body = tlDest ? ('At ' + tlStop) : ('Bus ' + route + ' at ' + tlStop);
  var pin = {
    id: 'timbuyt-' + city + '-' + route,
    time: new Date(arrivalMs).toISOString(),
    layout: {
      type: 'genericPin',
      title: 'Bus ' + route,
      subtitle: subtitle,
      body: body,
      tinyIcon: 'app://images/BUS_PIN',
      smallIcon: 'app://images/BUS_PIN',
      largeIcon: 'app://images/BUS_PIN'
    },
    reminders: [
      {
        time: reminderTime.toISOString(),
        layout: {
          type: 'genericReminder',
          title: 'Bus ' + route + ' in ' + cfg.alertMin + 'm',
          locationName: tlStop,
          tinyIcon: 'app://images/BUS_PIN'
        }
      }
    ]
  };
  try {
    Pebble.insertTimelinePin(pin, function () {
      console.log('Inserted local Timeline pin for bus ' + route);
    }, function (e) {
      console.log('Local Timeline pin skipped: ' + JSON.stringify(e));
    });
  } catch (e) {}
}

function handleDeleteTimelinePin(route) {
  if (!route || typeof Pebble.deleteTimelinePin !== 'function') return;
  var city = lastNearbyCity || activeCityCode();
  try {
    Pebble.deleteTimelinePin('timbuyt-' + city + '-' + route, function () {
      console.log('Deleted local Timeline pin for bus ' + route);
    }, function () {});
  } catch (e) {}
}

Pebble.addEventListener('ready', function () {
  loadConfig();
  var cityInt = cityToInt(activeCityCode());
  lastSentWatchCity = cityInt;
  enqueueMessage({
    JSReady: 1,
    ConfigAlertMin: cfg.alertMin,
    ConfigResumeLast: cfg.resumeLastStop ? 1 : 0,
    ConfigCity: cityInt
  });
});

Pebble.addEventListener('appmessage', function (e) {
  var p = e.payload || {};
  var cmd = p.Cmd;
  if (cmd === 1) {
    handleFindStops();
  } else if (cmd === 2 || cmd === 4) {
    var fallbackId = activeCityCode() === 'hcm' ? 26 : 157;
    handleFetchStopEta(p.StopId || fallbackId, cmd === 4);
  } else if (cmd === 3) {
    handleFindSavedRoute(p.QueryRoute || '32', p.QueryDirMask || 3);
  } else if (cmd === 5) {
    var fallbackStop = (activeCityCode() === 'hcm') ? 'HCMC' : 'Hanoi';
    handleScheduleTimelinePin(p.PinRoute || '32', p.PinStopName || fallbackStop, p.PinDest || '', p.PinEtaSec || 300);
  } else if (cmd === 6) {
    handleDeleteTimelinePin(p.PinRoute || '');
  } else if (cmd === 7) {
    handleOppositeStop(p.StopId || 0);
  }
});

// Settings page (bundled data-URI config.html so zero external hosting is needed)
Pebble.addEventListener('showConfiguration', function () {
  var customProxy = (cfg.proxyUrl && cfg.proxyUrl !== DEFAULT_PROXY_URL) ? cfg.proxyUrl : '';
  var uiCfg = {
    cityMode: cfg.cityMode,
    alertMin: cfg.alertMin,
    resumeLastStop: cfg.resumeLastStop,
    proxyUrl: customProxy,
    demoMode: cfg.demoMode
  };
  var state = encodeURIComponent(JSON.stringify(uiCfg));
  var html = '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>TimBuyt Settings</title>' +
    '<style>body{font-family:-apple-system,sans-serif;margin:0;padding:20px;background:#f5f5f5;color:#111}' +
    '.card{background:#fff;border:1px solid #ddd;padding:16px;margin-bottom:14px}' +
    'h1{margin:0 0 6px;font-size:20px}label{display:block;font-weight:600;font-size:13px;margin:12px 0 4px}' +
    'select,input[type=url],input[type=number]{width:100%;box-sizing:border-box;padding:10px;border:1px solid #bbb;font-size:14px;background:#fff}' +
    'button{width:100%;padding:12px;background:#0055AA;color:#fff;border:none;font-size:15px;font-weight:700;cursor:pointer}' +
    '.hint{font-size:12px;color:#555;margin-top:4px}' +
    'details{margin-top:14px;border-top:1px solid #eee;padding-top:10px}' +
    'summary{font-size:13px;font-weight:600;color:#444;cursor:pointer}</style></head><body>' +
    '<div class="card"><h1>TimBuyt</h1><div class="hint">Live Hanoi & Ho Chi Minh City bus ETAs for Pebble.</div></div>' +
    '<div class="card">' +
    '<label>City</label>' +
    '<select id="cityMode"><option value="auto">Auto (detect by GPS)</option><option value="hn">Hanoi</option><option value="hcm">Ho Chi Minh City</option></select>' +
    '<div class="hint">Saved routes are kept separate per city.</div>' +
    '<label>Arrival alert lead time (minutes)</label>' +
    '<input id="alertMin" type="number" min="1" max="10" value="2">' +
    '<label><input id="resumeLast" type="checkbox"> Resume last stop on reopen</label>' +
    '<div class="hint">Reopen your last tracked stop if launched within 15 minutes.</div>' +
    '<details><summary>Advanced</summary>' +
    '<label>Custom Proxy URL</label>' +
    '<input id="proxy" type="url" placeholder="Insert custom proxy URL here">' +
    '<div class="hint">Optional. Leave blank to use the built-in server.</div>' +
    '<label><input id="demo" type="checkbox"> Use built-in demo data (offline / emulator)</label>' +
    '</details></div>' +
    '<button id="save">Save Settings</button>' +
    '<script>var c=JSON.parse(decodeURIComponent("' + state + '"));' +
    'document.getElementById("cityMode").value=c.cityMode||"auto";' +
    'document.getElementById("alertMin").value=c.alertMin||2;' +
    'document.getElementById("resumeLast").checked=c.resumeLastStop!==false;' +
    'document.getElementById("proxy").value=c.proxyUrl||"";' +
    'document.getElementById("demo").checked=c.demoMode===true;' +
    'document.getElementById("save").onclick=function(){var out={cityMode:document.getElementById("cityMode").value,alertMin:parseInt(document.getElementById("alertMin").value,10)||2,resumeLastStop:document.getElementById("resumeLast").checked,proxyUrl:document.getElementById("proxy").value.trim(),demoMode:document.getElementById("demo").checked};' +
    'document.location="pebblejs://close#"+encodeURIComponent(JSON.stringify(out));};</script></body></html>';
  Pebble.openURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
});

Pebble.addEventListener('webviewclosed', function (e) {
  if (!e || !e.response) return;
  try {
    var next = JSON.parse(decodeURIComponent(e.response));
    if (next.cityMode === 'auto' || next.cityMode === 'hn' || next.cityMode === 'hcm') {
      cfg.cityMode = next.cityMode;
    }
    if (typeof next.proxyUrl === 'string') {
      var trimmed = next.proxyUrl.trim().replace(/\/+$/, '');
      cfg.proxyUrl = trimmed || DEFAULT_PROXY_URL;
    }
    if (typeof next.demoMode === 'boolean') cfg.demoMode = next.demoMode;
    if (typeof next.alertMin === 'number') cfg.alertMin = Math.max(1, Math.min(10, next.alertMin));
    if (typeof next.resumeLastStop === 'boolean') cfg.resumeLastStop = next.resumeLastStop;
    saveConfig();
    clearCachedNearby();
    etaCache = {};
    var cityInt = cityToInt(activeCityCode());
    lastSentWatchCity = cityInt;
    enqueueMessage({
      ConfigAlertMin: cfg.alertMin,
      ConfigResumeLast: cfg.resumeLastStop ? 1 : 0,
      ConfigCity: cityInt
    });
  } catch (err) {
    console.log('Config parse error: ' + err);
  }
});
