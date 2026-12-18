// =============================================================================
// HanoiBus — PebbleKit JS (Standalone .pbw, zero separate companion app)
// Runs inside the official Pebble mobile app (iOS & Android).
//
// Features:
//   - GPS nearest-stops discovery over cached 5,580 Hanoi TimBus stops
//   - GPS-dynamic Saved Routes resolution (Outbound = Tuyen di, Inbound = Tuyen ve)
//   - Live TimBus partremained ETAs via HTTPS proxy (with demo fallback)
//   - Local Timeline Pin 2m reminders using bundled bus_pin.pdc icon
//   - Settings page (config.html) for proxy URL, demo mode, and alert lead time
// =============================================================================

var HANOI_BOUNDS = { minLat: 20.53, maxLat: 21.40, minLng: 105.28, maxLng: 106.05 };
var DEFAULT_PROXY_URL = 'https://hanoibus-proxy.martin-e0b.workers.dev';
var CACHE_KEY_STOPS = 'hb_stops_v2';
var CACHE_KEY_CFG   = 'hb_cfg_v2';
var STOPS_TTL_MS    = 24 * 60 * 60 * 1000; // 24 hours

// Default configuration (can be overridden in Pebble App settings page)
var cfg = {
  proxyUrl: DEFAULT_PROXY_URL,
  demoMode: false,
  alertMin: 2
};

// Built-in Hanoi Bach Khoa / Giai Phong demo dataset for offline/emulator testing
var DEMO_STOPS = [
  { id: 157, name: '64 Giai Phong',  dist: 60,  dir: 0, lat: 21.00492, lng: 105.84120, nextRoute: '32',  nextMin: 5,  routes: ['03A','08B','08BCT','21A','25','28','32','41','E08'] },
  { id: 170, name: '17 Giai Phong',  dist: 85,  dir: 1, lat: 21.00492, lng: 105.84155, nextRoute: '21A', nextMin: 9,  routes: ['21A','21B','26'] },
  { id: 171, name: 'Ta Quang Buu',   dist: 190, dir: 0, lat: 21.00380, lng: 105.84510, nextRoute: '32',  nextMin: 10, routes: ['03A','08B','08BCT','25','28','32','41'] },
  { id: 185, name: 'Phuong Mai',     dist: 310, dir: 0, lat: 21.00120, lng: 105.84110, nextRoute: '107', nextMin: 12, routes: ['107','32','28'] }
];

var DEMO_ETAS = {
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

function loadConfig() {
  try {
    var raw = localStorage.getItem(CACHE_KEY_CFG);
    if (raw) {
      var parsed = JSON.parse(raw);
      if (typeof parsed.proxyUrl === 'string' && parsed.proxyUrl.trim()) {
        cfg.proxyUrl = parsed.proxyUrl.trim().replace(/\/+$/, '');
      }
      if (typeof parsed.demoMode === 'boolean') cfg.demoMode = parsed.demoMode;
      if (typeof parsed.alertMin === 'number') cfg.alertMin = parsed.alertMin;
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

function shortenDestName(dest) {
  if (!dest) return '';
  var s = dest.replace(/\s+/g, ' ').trim();
  s = s
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/\s*\([^)]*$/g, '')
    .replace(/^(?:Bến\s+xe|BX)\s+/i, '')
    .replace(/^Điểm\s+trung\s+chuyển\s+/i, 'ĐTC ')
    .replace(/Làng\s+văn\s+hóa(?:\s+du\s+lịch)?(?:\s+các\s+dân\s+tộc(?:\s+VN|\s+Việt\s+Nam)?)?/gi, 'Làng VH')
    .replace(/Khu\s+đô\s+thị\s+mới/gi, 'KĐT')
    .replace(/Khu\s+đô\s+thị/gi, 'KĐT')
    .replace(/Khu\s+công\s+nghiệp/gi, 'KCN')
    .replace(/Khu\s+công\s+nghệ\s+cao/gi, 'CNC')
    .replace(/Khu\s+tập\s+thể/gi, 'KTT')
    .replace(/Trung\s+tâm\s+Thương\s+mại/gi, 'TTTM')
    .replace(/Sân\s+vận\s+động\s+Quốc\s+gia/gi, 'SVĐ QG')
    .replace(/Sân\s+vận\s+động/gi, 'SVĐ')
    .replace(/Trường\s+Đại\s+học/gi, 'ĐH')
    .replace(/Đại\s+học/gi, 'ĐH')
    .replace(/Học\s+viện/gi, 'HV')
    .replace(/Bệnh\s+viện/gi, 'BV')
    .replace(/Công\s+viên/gi, 'CV')
    .replace(/Bến\s+xe/gi, 'BX')
    .replace(/Trung\s+tâm/gi, 'TT')
    .replace(/Thị\s+trấn/gi, 'TT.')
    .replace(/Thị\s+xã/gi, 'TX.')
    .replace(/Sân\s+bay\s+Nội\s+Bài/gi, 'SB Nội Bài')
    .replace(/Việt\s+Nam/gi, 'VN')
    .replace(/Hà\s+Nội/gi, 'HN')
    .replace(/\s+/g, ' ')
    .trim();
  if (s.length > 20 && s.indexOf(' - ') !== -1) {
    s = s.split(' - ')[0].trim();
  }
  return sliceUtf8(s, 30);
}

// Parse TimBus FleetCode e.g. "32 (Về Bến xe Giáp Bát)" -> { dir: 2, dest: "Giáp Bát" }
function parseFleetCode(fleetCode) {
  var dir = 1; // Outbound (Đi)
  var dest = '';
  if (!fleetCode) return { dir: dir, dest: dest };
  var m = fleetCode.match(/\((.+)\)/);
  if (m && m[1]) {
    var inner = m[1].trim();
    if (/^Về\s/i.test(inner)) {
      dir = 2; // Inbound (Về)
      inner = inner.replace(/^Về\s+/i, '');
    } else if (/^Đi\s/i.test(inner)) {
      dir = 1;
      inner = inner.replace(/^Đi\s+/i, '');
    }
    dest = shortenDestName(inner);
  }
  return { dir: dir, dest: dest || shortenDestName(fleetCode) };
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
  return out.replace(/[,-]\s*$/, '').trim();
}

function shortenStopName(name) {
  if (!name) return '';
  var s = name.replace(/\s+/g, ' ').trim();
  // 1. Strip parentheticals, pole suffixes, and verbose TimBus boilerplate prefixes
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

  // 2. Standard, immediately readable Vietnamese transit abbreviations
  var rules = [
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
  for (var i = 0; i < rules.length; i++) {
    s = s.replace(rules[i][0], rules[i][1]);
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

  // 4. Split " - " when long (preserving "Ngã 3/4 A - B" intersections)
  if (s.length > 22 && s.indexOf(' - ') !== -1 && !/^(?:↔\s+|ĐD\s+)?Ngã\s+[34tưba]/i.test(s)) {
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
  if (s.length > 22 && s.indexOf(',') !== -1) {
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
  return sliceUtf8(s, 42);
}

var lastCatalog = null;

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
      cb(new Error('HTTP ' + xhr.status));
    }
  };
  xhr.onerror = function () { cb(new Error('Network error')); };
  xhr.ontimeout = function () { cb(new Error('Timeout')); };
  xhr.send();
}

function fetchNearbyStops(lat, lng, route, cb) {
  if (!cfg.proxyUrl) {
    cb(new Error('No proxy URL'));
    return;
  }
  var url = cfg.proxyUrl + '/nearby?lat=' + encodeURIComponent(lat.toFixed(5)) +
            '&lng=' + encodeURIComponent(lng.toFixed(5)) + '&dis=1500';
  if (route) {
    url += '&route=' + encodeURIComponent(route);
  }
  httpGetJson(url, function (err, data) {
    if (!err && data && Array.isArray(data.stops)) {
      cb(null, data.stops);
      return;
    }
    cb(err || new Error('Bad nearby payload'));
  }, 12000);
}

function fetchAllStops(cb) {
  if (lastCatalog && lastCatalog.length > 500) {
    cb(null, lastCatalog);
    return;
  }
  try {
    var cached = localStorage.getItem(CACHE_KEY_STOPS);
    if (cached) {
      var obj = JSON.parse(cached);
      if (obj && obj.ts && (Date.now() - obj.ts) < STOPS_TTL_MS && obj.stops && obj.stops.length > 500) {
        lastCatalog = obj.stops;
        cb(null, obj.stops);
        return;
      }
    }
  } catch (e) {}

  if (!cfg.proxyUrl) {
    cb(null, null);
    return;
  }

  httpGetJson(cfg.proxyUrl + '/stops', function (err, data) {
    if (err || !data || !Array.isArray(data.stops) || data.stops.length === 0) {
      cb(err || new Error('Bad stops payload'));
      return;
    }
    if (data.source !== 'fallback' && data.stops.length > 500) {
      lastCatalog = data.stops;
      try {
        localStorage.setItem(CACHE_KEY_STOPS, JSON.stringify({ ts: Date.now(), stops: data.stops }));
      } catch (e) {}
    }
    cb(null, data.stops);
  }, 20000);
}

var etaCache = {};
var ETA_CACHE_TTL_MS = 12000;
var nearbySearchSeq = 0;

// Per-route Hanoi schedule & TimBus GPS table generated from data/hanoi-routes.json
// Tuple: [openMinICT, closeMinICT, hasTimbusGps (1=Transerco, 0=non-Transerco)]
var HANOI_ROUTES = {"01":[300,1260,1],"02":[300,1350,1],"02TC":[300,1350,1],"03A":[303,1263,1],"03B":[300,1200,1],"04":[300,1260,1],"04CT":[300,1260,1],"05":[300,1285,1],"06A":[300,1260,1],"06B":[300,1260,1],"06C":[300,1260,1],"06D":[325,1200,1],"06E":[315,1305,1],"07":[300,1355,1],"08A":[300,1325,0],"08ACT":[300,1325,0],"08B":[300,1250,0],"08BCT":[300,1250,0],"09A":[300,1295,0],"09B":[300,1290,0],"100":[300,1270,1],"101A":[300,1275,1],"101B":[305,1160,1],"102":[300,1280,1],"103A":[302,1200,1],"103B":[308,1210,1],"104":[300,1260,1],"105":[300,1260,1],"106":[300,1260,1],"107":[300,1250,1],"108":[265,1260,1],"108TC":[300,1260,1],"109":[300,1260,1],"11":[300,1320,1],"110":[300,1170,1],"111":[270,1220,1],"112":[285,1216,1],"113":[300,1200,1],"114":[300,1260,1],"115":[315,1230,1],"116":[290,1260,1],"117":[330,1230,1],"118":[300,1250,0],"119":[300,1230,1],"11CT":[300,1320,1],"12":[300,1260,1],"122":[300,1260,0],"122TC":[300,1260,0],"123":[300,1260,0],"124":[300,1260,0],"125":[300,1230,0],"126":[300,1200,0],"13":[300,1266,1],"142":[300,1260,0],"143":[300,1320,0],"144":[300,1260,0],"146":[300,1260,0],"146CT":[300,1260,0],"15":[300,1265,1],"157":[300,1200,0],"157TC":[300,1275,0],"158":[300,1260,0],"159":[300,1260,0],"16":[280,1280,1],"160":[300,1200,0],"161":[300,1200,0],"162":[320,1170,0],"163":[300,1140,0],"17":[300,1320,1],"19":[300,1295,0],"20A":[275,1247,1],"20ATC":[280,1190,1],"20B":[300,1204,1],"21A":[300,1260,0],"21B":[300,1260,0],"22A":[300,1320,1],"22B":[300,1320,1],"23":[300,1260,1],"23CT":[300,1260,1],"24":[300,1320,1],"25":[309,1260,1],"26":[300,1320,1],"27":[300,1260,1],"28":[300,1267,1],"29":[300,1260,1],"30":[300,1260,1],"30CT":[300,1260,1],"31":[300,1260,1],"31CT":[300,1260,1],"32":[300,1350,1],"32TC":[300,1350,1],"33":[300,1275,1],"34":[290,1355,1],"35A":[300,1260,1],"35B":[305,1260,1],"36":[300,1260,1],"37":[300,1290,0],"38":[300,1260,1],"39":[300,1260,1],"40":[300,1320,1],"40CT":[300,1320,1],"41":[300,1262,1],"42":[300,1260,0],"43":[300,1260,0],"46":[300,1260,0],"47A":[300,1290,1],"47B":[300,1245,1],"48":[300,1290,1],"49":[300,1260,0],"50":[300,1260,1],"51":[300,1260,0],"52":[306,1267,1],"52CT":[306,1267,1],"53A":[312,1290,1],"53B":[300,1250,1],"54":[270,1260,1],"55":[320,1250,1],"56A":[330,1240,1],"56B":[290,1120,1],"57":[285,1275,0],"58":[300,1260,0],"59":[300,1260,0],"60A":[300,1260,0],"60B":[300,1290,0],"61":[300,1260,0],"62":[300,1260,1],"63":[300,1305,1],"64":[300,1260,0],"65":[300,1260,0],"66":[300,1230,1],"67":[285,1235,1],"69":[300,1260,1],"71":[300,1170,0],"72":[300,1260,0],"74":[300,1230,0],"83":[300,1110,1],"84":[300,1265,1],"85":[300,1270,1],"86":[315,1330,1],"86CT":[315,1330,1],"87":[300,1350,1],"88":[300,1210,1],"89":[300,1246,1],"90":[330,1350,1],"91":[300,1290,1],"92":[270,1260,1],"93":[305,1245,1],"94":[305,1290,1],"95":[300,1265,1],"96":[300,1260,1],"97":[300,1260,1],"98":[300,1260,1],"99":[300,1270,1],"BRT01":[300,1320,1],"E01":[300,1260,0],"E02":[300,1330,0],"E03":[300,1260,0],"E04":[300,1290,0],"E05":[300,1290,0],"E06":[300,1290,0],"E06TC":[300,1260,0],"E07":[300,1290,0],"E07TC":[300,1260,0],"E08":[300,1270,0],"E08TC":[300,1270,0],"E09":[300,1290,0],"E09TC":[300,1290,0],"E11":[300,1265,0],"E11CT":[300,1265,0]};

function formatMinutesHHMM(mins) {
  var h = Math.floor(mins / 60) % 24;
  var m = mins % 60;
  return h + ':' + (m < 10 ? '0' : '') + m;
}

// Classify why live TimBus returned 0 buses at a stop (ONLY called when dt is empty):
//   reason 0 (nextMin -3): Closed / out of operating hours (with exact earliest resume time)
//   reason 1 (nextMin -2): Open stop, but only non-GPS operators (VinBus / private fleets)
//   reason 2 (nextMin -4): Open GPS stop, temporarily no approaching bus on route right now
function classifyEmptyStop(stopRoutes, filterRoute, nowMs) {
  var ict = new Date((nowMs || Date.now()) + 7 * 60 * 60 * 1000);
  var nowMin = ict.getUTCHours() * 60 + ict.getUTCMinutes();
  var dow = ict.getUTCDay(); // 0=Sun, 5=Fri, 6=Sat
  var isWeekendZone = (dow === 0 || dow === 6 || (dow === 5 && nowMin >= 1020));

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
    var info = HANOI_ROUTES[code] || HANOI_ROUTES[base] || [300, 1260, 1];
    var openMin = info[0];
    var closeMin = info[1];
    var hasGps = info[2] === 1;
    var isCt = (code.length > 2 && code.slice(-2) === 'CT');

    if (openMin < earliestOpen) earliestOpen = openMin;
    if (!isCt && openMin < earliestNonCtOpen) earliestNonCtOpen = openMin;

    var isOpen = (nowMin >= openMin && nowMin < closeMin) && (!isCt || isWeekendZone);
    if (isOpen) {
      openCount++;
      if (hasGps) {
        openGpsCount++;
        if (nowMin >= closeMin - 20) closingSoonGpsCount++;
      }
    }
  }

  var resumeMin = (earliestNonCtOpen < 1440) ? earliestNonCtOpen : ((earliestOpen < 1440) ? earliestOpen : 300);
  var resumeStr = formatMinutesHHMM(resumeMin);

  if (openCount === 0) {
    return { reason: 0, nextMin: -3, resumeStr: resumeStr };
  }
  if (openGpsCount === 0) {
    return { reason: 1, nextMin: -2, resumeStr: '' };
  }
  if (closingSoonGpsCount === openGpsCount && openCount === openGpsCount) {
    return { reason: 0, nextMin: -3, resumeStr: resumeStr };
  }
  return { reason: 2, nextMin: -4, resumeStr: '' };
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

function fetchStopEtasLive(stationId, cb, bypassCache) {
  if (cfg.demoMode || !cfg.proxyUrl) {
    var demo = DEMO_ETAS[stationId] || DEMO_ETAS[157];
    cb(null, demo);
    return;
  }
  var key = String(stationId);
  var cached = !bypassCache ? etaCache[key] : null;
  if (cached && (Date.now() - cached.ts) < ETA_CACHE_TTL_MS) {
    var ageSec = Math.floor((Date.now() - cached.ts) / 1000);
    var adjusted = [];
    for (var c = 0; c < cached.etas.length; c++) {
      var item = cached.etas[c];
      adjusted.push({
        route: item.route,
        dest: item.dest,
        sec: Math.max(0, item.sec - ageSec),
        dir: item.dir,
        outDest: item.outDest,
        inDest: item.inDest
      });
    }
    cb(null, adjusted);
    return;
  }
  httpGetJson(cfg.proxyUrl + '/eta?stationId=' + encodeURIComponent(stationId), function (err, data) {
    if (!err && data && data.success === true && data.st === false && data.dt === null) {
      cb(null, []);
      return;
    }
    if (err || !data || data.st !== true || !Array.isArray(data.dt)) {
      cb(err || new Error('Bad ETA payload'));
      return;
    }
    var list = [];
    for (var i = 0; i < data.dt.length; i++) {
      var row = data.dt[i];
      var sec = parseInt(row.TimeRemained, 10);
      if (isNaN(sec) || sec < 0) continue;
      var parsed = parseFleetCode(row.FleetCode);
      list.push({
        route: String(row.Fleet || '').trim(),
        dest: parsed.dest,
        sec: sec,
        dir: parsed.dir,
        outDest: parsed.dir === 1 ? parsed.dest : '',
        inDest:  parsed.dir === 2 ? parsed.dest : ''
      });
    }
    list.sort(function (a, b) { return a.sec - b.sec; });
    if (list.length > 0) {
      etaCache[key] = { ts: Date.now(), etas: list };
    }
    cb(null, list);
  }, 10000);
}

function sendStopsToWatch(stops, gpsLoc, gpsAcc) {
  var count = Math.min(stops.length, 10);
  if (count === 0) {
    enqueueMessage({ Status: 3 }); // Not available (outside Hanoi)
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

function sendEtasToWatch(stopId, stopName, stopDir, etas, stopRoutes, filterRoute) {
  var count = Math.min(etas.length, 10);
  var pollSec = (count > 0 && etas[0].sec <= 180) ? 15 : 30;
  if (count === 0) {
    var cls = classifyEmptyStop(stopRoutes, filterRoute);
    enqueueMessage({
      Status: 0,
      EtaStopId: stopId,
      EtaStopName: stopName,
      EtaStopDir: stopDir || 0,
      EtaCount: 0,
      EtaDir: cls.reason,
      StopRoutes: (cls.reason === 0) ? cls.resumeStr : formatStopRoutes(stopRoutes),
      PollSec: 30
    });
    return;
  }
  for (var i = 0; i < count; i++) {
    var b = etas[i];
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
      EtaDir: b.dir || 1,
      EtaOutDest: b.outDest || '',
      EtaInDest: b.inDest || '',
      PollSec: pollSec
    });
  }
}

var lastNearbyStops = [];

function handleFindStops() {
  var seq = ++nearbySearchSeq;
  if (cfg.demoMode || !cfg.proxyUrl) {
    sendStopsToWatch(DEMO_STOPS, '64 Giai Phong', 8);
    return;
  }
  navigator.geolocation.getCurrentPosition(
    function (pos) {
      if (seq !== nearbySearchSeq) return;
      var lat = pos.coords.latitude;
      var lng = pos.coords.longitude;
      var acc = Math.round(pos.coords.accuracy || 10);
      if (!inHanoi(lat, lng)) {
        enqueueMessage({ Status: 3 }); // Not available
        return;
      }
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
            dir: (i % 2),
            routes: st.routes || [],
            nextRoute: '',
            nextMin: -1
          });
        }
        ranked.sort(function (a, b) { return a.dist - b.dist; });
        var top = ranked.slice(0, 10);
        if (top.length === 0) {
          enqueueMessage({ Status: 3 });
          return;
        }
        lastNearbyStops = top;

        // Fetch real live next-bus ETAs for ALL nearby stops in 2 parallel waves
        // (never substitute static alphabetical route[0] as an upcoming bus).
        // Soft-demote confirmed "No live GPS" stops below live stops before initial
        // render so the watch opens directly on the closest live stop with zero mid-scroll jumping.
        var nearestLabel = (top[0].dist <= 300) ? top[0].name : '';
        var listSent = false;
        var wave1Stops = top.slice(0, Math.min(5, top.length));
        var wave2Stops = top.slice(wave1Stops.length);
        var wave1Done = 0;

        function sortBucket(s) {
          if (s.nextMin >= 0) return 0;   // Live GPS bus approaching
          if (s.nextMin === -1) return 1; // Still fetching (Wave 2 / slow)
          if (s.nextMin === -4) return 2; // Open GPS stop, no approaching bus right now
          if (s.nextMin === -3) return 3; // Closed / service ended for now
          return 4;                       // Open non-GPS stop (VinBus / private fleet) -> bottom
        }

        function flushInitialList() {
          if (seq !== nearbySearchSeq || listSent) return;
          clearTimeout(sendInitialTimer);
          listSent = true;
          top.sort(function (a, b) {
            var ba = sortBucket(a);
            var bb = sortBucket(b);
            if (ba !== bb) return ba - bb;
            return a.dist - b.dist;
          });
          lastNearbyStops = top;
          sendStopsToWatch(top, nearestLabel, acc);
        }

        var sendInitialTimer = setTimeout(flushInitialList, 1500);

        function applyPreview(stopObj, err, etas) {
          if (seq !== nearbySearchSeq) return;
          if (!err && Array.isArray(etas)) {
            if (etas.length > 0) {
              stopObj.nextRoute = etas[0].route;
              stopObj.nextMin = (etas[0].sec <= 30) ? 0 : Math.max(1, Math.round(etas[0].sec / 60));
              stopObj.dir = (etas[0].dir === 2) ? 1 : 0;
            } else {
              var cls = classifyEmptyStop(stopObj.routes, '');
              stopObj.nextMin = cls.nextMin; // -3=closed, -2=no GPS, -4=no bus now
              stopObj.nextRoute = (cls.nextMin === -3) ? cls.resumeStr : '';
            }
          }
          if (listSent && stopObj.nextMin !== -1) {
            var curIdx = top.indexOf(stopObj);
            if (curIdx !== -1) {
              sendStopPreviewPatch(curIdx, stopObj);
            }
          }
        }

        function startWave2() {
          for (var j = 0; j < wave2Stops.length; j++) {
            (function (stopObj) {
              fetchStopEtasLive(stopObj.id, function (e, etas) {
                applyPreview(stopObj, e, etas);
              });
            })(wave2Stops[j]);
          }
        }

        for (var k = 0; k < wave1Stops.length; k++) {
          (function (stopObj) {
            fetchStopEtasLive(stopObj.id, function (e, etas) {
              applyPreview(stopObj, e, etas);
              wave1Done++;
              if (wave1Done === wave1Stops.length && seq === nearbySearchSeq) {
                flushInitialList();
                startWave2();
              }
            });
          })(wave1Stops[k]);
        }
      }

      fetchNearbyStops(lat, lng, '', function (err, stops) {
        if (!err && stops && stops.length > 0) {
          deliver(stops);
          return;
        }
        fetchAllStops(function (err2, catalog) {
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
  if (cfg.demoMode || !cfg.proxyUrl) {
    var best = DEMO_STOPS[0];
    for (var i = 0; i < DEMO_STOPS.length; i++) {
      if (DEMO_STOPS[i].routes.indexOf(route) !== -1) {
        best = DEMO_STOPS[i];
        break;
      }
    }
    var etas = (DEMO_ETAS[best.id] || DEMO_ETAS[157]).filter(function (e) {
      if (e.route !== route) return true;
      return (e.dir & dirMask) !== 0;
    });
    sendEtasToWatch(best.id, best.name, best.dir, etas, best.routes, route);
    return;
  }

  navigator.geolocation.getCurrentPosition(
    function (pos) {
      var lat = pos.coords.latitude;
      var lng = pos.coords.longitude;
      if (!inHanoi(lat, lng)) {
        enqueueMessage({ Status: 3 });
        return;
      }

      function pickAndSend(list) {
        var candidates = [];
        for (var i = 0; i < list.length; i++) {
          var st = list[i];
          if (!st.routes || st.routes.indexOf(route) !== -1) {
            candidates.push({
              id: st.id,
              name: shortenStopName(st.name),
              dist: typeof st.dist === 'number' ? Math.round(st.dist) : haversineMeters(lat, lng, st.lat, st.lng),
              dir: 0,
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
        lastNearbyStops = [chosen];
        fetchStopEtasLive(chosen.id, function (etaErr, etas) {
          if (etaErr) {
            enqueueMessage({ Status: 1 });
            return;
          }
          var filtered = etas.filter(function (e) {
            if (e.route !== route) return true;
            return (e.dir & dirMask) !== 0;
          });
          sendEtasToWatch(chosen.id, chosen.name, chosen.dir, filtered, chosen.routes, route);
        }, true);
      }

      fetchNearbyStops(lat, lng, route, function (err, stops) {
        if (!err && stops && stops.length > 0) {
          pickAndSend(stops);
          return;
        }
        fetchAllStops(function (err2, catalog) {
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

function handleFetchStopEta(stopId, force) {
  var stopName = '';
  var stopDir = 0;
  var stopRoutes = [];
  for (var n = 0; n < lastNearbyStops.length; n++) {
    if (lastNearbyStops[n].id === stopId) {
      stopName = lastNearbyStops[n].name;
      stopDir = lastNearbyStops[n].dir || 0;
      stopRoutes = lastNearbyStops[n].routes || [];
      break;
    }
  }
  if (!stopName && lastCatalog) {
    for (var k = 0; k < lastCatalog.length; k++) {
      if (lastCatalog[k].id === stopId) {
        stopName = shortenStopName(lastCatalog[k].name);
        stopDir = k % 2;
        stopRoutes = lastCatalog[k].routes || [];
        break;
      }
    }
  }
  if (!stopName) {
    for (var i = 0; i < DEMO_STOPS.length; i++) {
      if (DEMO_STOPS[i].id === stopId) {
        stopName = DEMO_STOPS[i].name;
        stopDir = DEMO_STOPS[i].dir;
        stopRoutes = DEMO_STOPS[i].routes || [];
        break;
      }
    }
  }
  fetchStopEtasLive(stopId, function (err, etas) {
    if (err) {
      enqueueMessage({ Status: 1 }); // Offline
      return;
    }
    sendEtasToWatch(stopId, stopName, stopDir, etas, stopRoutes);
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
  var arrivalMs = Date.now() + etaSec * 1000;
  var reminderTime = new Date(Math.max(Date.now() + 15000, arrivalMs - cfg.alertMin * 60 * 1000));
  var tlStop = toTimelineStop(stopName);
  var tlDest = shortenDestName(dest || '');
  var subtitle = tlDest ? ('to ' + tlDest) : tlStop;
  var body = tlDest ? ('At ' + tlStop) : ('Bus ' + route + ' at ' + tlStop);
  var pin = {
    id: 'hanoibus-' + route,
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
  try {
    Pebble.deleteTimelinePin('hanoibus-' + route, function () {
      console.log('Deleted local Timeline pin for bus ' + route);
    }, function () {});
  } catch (e) {}
}

Pebble.addEventListener('ready', function () {
  loadConfig();
  enqueueMessage({ JSReady: 1, ConfigAlertMin: cfg.alertMin });
});

Pebble.addEventListener('appmessage', function (e) {
  var p = e.payload || {};
  var cmd = p.Cmd;
  if (cmd === 1) {
    handleFindStops();
  } else if (cmd === 2 || cmd === 4) {
    handleFetchStopEta(p.StopId || 157, cmd === 4);
  } else if (cmd === 3) {
    handleFindSavedRoute(p.QueryRoute || '32', p.QueryDirMask || 3);
  } else if (cmd === 5) {
    handleScheduleTimelinePin(p.PinRoute || '32', p.PinStopName || 'Hanoi', p.PinDest || '', p.PinEtaSec || 300);
  } else if (cmd === 6) {
    handleDeleteTimelinePin(p.PinRoute || '');
  }
});

// Settings page (bundled data-URI config.html so zero external hosting is needed)
Pebble.addEventListener('showConfiguration', function () {
  var state = encodeURIComponent(JSON.stringify(cfg));
  var html = '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>HanoiBus Settings</title>' +
    '<style>body{font-family:-apple-system,sans-serif;margin:0;padding:20px;background:#f5f5f5;color:#111}' +
    '.card{background:#fff;border:1px solid #ddd;padding:16px;margin-bottom:14px}' +
    'h1{margin:0 0 6px;font-size:20px}label{display:block;font-weight:600;font-size:13px;margin:12px 0 4px}' +
    'input[type=url],input[type=number]{width:100%;box-sizing:border-box;padding:10px;border:1px solid #bbb;font-size:14px}' +
    'button{width:100%;padding:12px;background:#0055AA;color:#fff;border:none;font-size:15px;font-weight:700;cursor:pointer}' +
    '.hint{font-size:12px;color:#555;margin-top:4px}</style></head><body>' +
    '<div class="card"><h1>HanoiBus</h1><div class="hint">Live Hanoi bus ETAs for Pebble.</div></div>' +
    '<div class="card"><label>HTTPS TimBus Proxy URL</label>' +
    '<input id="proxy" type="url" placeholder="' + DEFAULT_PROXY_URL + '">' +
    '<div class="hint">Pre-configured to HanoiBus Cloudflare Worker. Leave blank to reset to default.</div>' +
    '<label>Arrival alert lead time (minutes)</label>' +
    '<input id="alertMin" type="number" min="1" max="10" value="2">' +
    '<label><input id="demo" type="checkbox"> Use built-in Hanoi demo data (offline / outside Hanoi)</label></div>' +
    '<button id="save">Save Settings</button>' +
    '<script>var c=JSON.parse(decodeURIComponent("' + state + '"));' +
    'document.getElementById("proxy").value=c.proxyUrl||"";' +
    'document.getElementById("alertMin").value=c.alertMin||2;' +
    'document.getElementById("demo").checked=c.demoMode===true;' +
    'document.getElementById("save").onclick=function(){var out={proxyUrl:document.getElementById("proxy").value.trim(),alertMin:parseInt(document.getElementById("alertMin").value,10)||2,demoMode:document.getElementById("demo").checked};' +
    'document.location="pebblejs://close#"+encodeURIComponent(JSON.stringify(out));};</script></body></html>';
  Pebble.openURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
});

Pebble.addEventListener('webviewclosed', function (e) {
  if (!e || !e.response) return;
  try {
    var next = JSON.parse(decodeURIComponent(e.response));
    if (typeof next.proxyUrl === 'string') {
      var trimmed = next.proxyUrl.trim().replace(/\/+$/, '');
      cfg.proxyUrl = trimmed || DEFAULT_PROXY_URL;
    }
    if (typeof next.demoMode === 'boolean') cfg.demoMode = next.demoMode;
    if (typeof next.alertMin === 'number') cfg.alertMin = Math.max(1, Math.min(10, next.alertMin));
    saveConfig();
    enqueueMessage({ ConfigAlertMin: cfg.alertMin });
  } catch (err) {
    console.log('Config parse error: ' + err);
  }
});
