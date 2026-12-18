/**
 * HanoiBus — Cloudflare Worker HTTPS -> HTTP proxy for timbus.vn (v4)
 *
 * Why: timbus.vn only serves plain HTTP and requires Referer + X-Requested-With
 * headers, while Pebble Mobile App 2.0+ (iOS ATS) requires HTTPS.
 * Deploy on Cloudflare's free tier (100k req/day):
 *
 *   cd proxy && npx wrangler deploy
 *
 * Endpoints:
 *   GET /                                     -> health check
 *   GET /nearby?lat=21.0049&lng=105.8412      -> GPS nearby stops (cached catalog -> searcharound -> outage fallback)
 *   GET /eta?stationId=157                    -> live TimBus partremained JSON (10s edge cache)
 *   GET /stops                                -> full stop catalog (24h edge cache)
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

// Compact fallback catalog of real verified TimBus ObjectIDs ([id, name, lat, lng, fleetOver])
// Used ONLY when timbus.vn/Engine/Business/Search/action.ashx is down (dt:3 / timeout),
// so live /eta?stationId=... keeps working without interruption.
const FALLBACK_STOPS_RAW = [[157,"Đại học Bách Khoa - 64 Giải Phóng",21.004917,105.8412,"03A,08B,08BCT,21A,21B,25,28,32,41,E08"],[170,"17 Giải Phóng - ĐH Bách Khoa Hà Nội",21.004917,105.84155,"21A,21B,26"],[171,"Đại Học Bách Khoa - 17 Giải Phóng",21.004917,105.841519,"03A,08B,08BCT,25,28,32,41,E08"],[1816,"Aeon Mall Long Biên",21.02685,105.8992,"40,40CT,52,55"],[5934,"BX Mỹ Đình - E01",21.028117,105.778433,"E01"],[583,"Gần ngã 3 Phạm Hùng - Đình Thôn (Hướng đi Khuất Duy Tiến)-cột trước",21.022916,105.778559,"103A,103B,21B,29,30,E01"],[585,"Nhà CT5 KĐT Sông Đà Mỹ Đình - Phạm Hùng",21.018608,105.781261,"103A,103B,157,21B,29,30,30CT,33,35A,39,60A,60B,74,84,87,88,E01,E03,E05"],[586,"Nhà CT5-D KĐT Mỹ Đình - Phạm Hùng",21.014733,105.784233,"103A,103B,21B,33,35A,39,50,60A,60B,87,E01,E03,E05"],[587,"Bảo tàng Hà Nội - Phạm Hùng",21.011267,105.78705,"103A,103B,21B,35A,39,50,60A,60B,87,E01,E03,E05"],[588,"Ngã 4 Phạm Hùng - Khuất Duy Tiến (Trung tâm Hội nghị Quốc Gia)",21.006767,105.790683,"103A,103B,21B,35A,39,50,60A,60B,87,E01,E03"],[259,"246 Khuất Duy Tiến",21.00321,105.793575,"103A,103B,21B,39,E01,E09"],[2827,"39 - 41 Khuất Duy Tiến",20.998017,105.7978,"21B,22A,39,E01,E09"],[260,"Quận uỷ Thanh Xuân - Số 9 Khuất Duy Tiến",20.994726,105.800373,"21B,22A,39,E01,E09"],[4072,"Trước số 277 Nguyễn Trãi - Bách hóa giày Thượng Đình",20.99335,105.806233,"01,02,02TC,105,161,19,21A,21B,27,29,60A,E01,E04,E09"],[541,"Công ty thuốc lá Thăng Long - 235 Nguyễn Trãi",20.995383,105.809083,"01,02,02TC,161,19,21A,21B,27,68,E01,E04,E09"],[5763,"Ga Thượng Đình - Nguyễn Trãi",20.997884,105.812827,"01,02,02TC,05,161,19,21A,21B,27,E01,E04,E09"],[5856,"129T Nguyễn Trãi - Cầu vượt đi bộ Royal City",20.999474,105.815186,"01,02,02TC,161,19,21A,21B,27,68,E01,E04,E09"],[3603,"Số 65 Nguyễn Trãi - Đối diện chợ Ngã Tư Sở",21.001783,105.81875,"104,19,E01,E04"],[5194,"223 - 225 Trường Chinh",21.00145,105.82615,"16,19,24,E01,E04"],[812,"Đối diện 196 Trường Chinh",21.000231,105.830223,"16,19,24,E01,E04"],[815,"83A Trường Chinh",20.998417,105.838267,"16,19,24,E01,E04"],[81,"197 Đại La - Qua Phố Vọng",20.997033,105.84345,"03B,08A,08ACT,19,24,32TC,E01,E04,E08"],[6393,"87 Đại La",20.99605,105.847717,"03B,19,24,32TC,E01,E04,E08"],[5768,"32 Minh Khai",20.995717,105.850611,"03B,19,24,32TC,38,52,52CT,E01,E03,E04,E08"],[406,"218-220 Minh Khai",20.995254,105.854645,"03B,19,24,32TC,38,52,52CT,E01,E03,E04,E08"],[407,"308 Minh Khai (Gần cầu Mai Động)",20.995689,105.86089,"03B,19,24,32TC,38,52,52CT,E01,E03,E04,E08"],[408,"386-388 Minh Khai",20.996742,105.863851,"03B,158,159,19,24,32TC,47B,47BB,52,52CT,E01,E04,E08"],[409,"Viện kinh tế và kỹ thuật dệt may - 478 Minh Khai",20.997837,105.867065,"03B,158,159,19,24,32TC,47B,47BB,51,52,52CT,E01,E03,E04,E08"],[1815,"Đối diện Aeon Mall Long Biên (Cột điện T4A/2A-B đường Cổ Linh)",21.02545,105.8998,"158,47B,47BB,52,52CT,98,E01,E03,E10"],[5922,"42 Ngọc Trì",21.022387,105.906884,"69,E01,E03,E10"],[5452,"Đối diện Trường cấp 1A Thạch Bàn-Cổ Linh",21.018583,105.9121,"69,E01,E03,E10"],[5923,"ĐD Tòa nhà Techno Park",20.989567,105.940833,"E01,E03"],[5924,"Đại học VinUni",20.991417,105.945583,"E01,E02,E10"],[5925,"KTX Đại học VinUni",20.9899,105.94855,"E01,E02,E10"],[5926,"139 Hải Âu 2",20.992233,105.955183,"E01,E02,E10"],[5927,"Điểm đỗ xe OCP - E01",20.991867,105.960617,"E01"],[5928,"152 Hải Âu 2",20.992383,105.955183,"E01,E02,E10"],[5929,"ĐD KTX Đại học VinUni",20.9896,105.948933,"E01,E02,E10"],[5930,"ĐD Đại học VinUni",20.991567,105.945667,"E01,E02,E10"],[5931,"Tòa nhà S2.15",20.990817,105.94385,"E01,E03"],[5932,"Tòa nhà Techno Park",20.9893,105.941183,"E01,E03"],[5488,"Trước tường rào Trường cấp 1A Thạch Bàn-Cổ Lỉnh",21.018817,105.91225,"69,E01,E03,E10"],[5933,"Mầm Non Hoa Mai-Ngọc Trì",21.022757,105.906392,"69,E01,E03,E10"],[400,"423 Minh Khai",20.998066,105.866648,"158,159,E01,E03,E04,E08"],[401,"259 Minh Khai",20.997135,105.863982,"03B,158,159,19,24,32TC,47B,47BB,52,52CT,E01,E03,E04,E08"],[402,"199 Minh Khai",20.995868,105.86028,"03B,19,24,32TC,38,52,52CT,E01,E03,E04,E08"],[403,"161 Minh Khai",20.995607,105.855016,"03B,19,24,32TC,38,52,52CT,E01,E03,E04,E08"],[404,"Chợ Mơ - 5 Minh Khai",20.996117,105.850632,"03B,19,24,32TC,38,52,52CT,E01,E03,E04,E08"],[82,"66 Đại La",20.99641,105.848051,"03B,19,24,32TC,E01,E04,E08"],[5921,"Tập thể A10 128C Đại La",20.9974,105.843833,"03B,08A,08ACT,19,24,32TC,99,E01,E04,E08"],[816,"86 Trường Chinh",20.998655,105.838451,"16,19,24,E01,E04"],[813,"Đối diện Bảo tàng phòng không không quân - Trường Chinh",21.000219,105.83106,"16,19,24,E01,E04"],[814,"Platform dành riêng cho xe buýt trước nhà 604 Trường Chinh",21.002817,105.821867,"144,16,19,24,84,E01,E04"],[533,"Tòa nhà King Palace - 108 Nguyễn Trãi",20.999511,105.814686,"01,02,02TC,161,19,21A,21B,27,68,E01,E04,E09"],[4423,"Chợ Thượng Đình - 224 Nguyễn Trãi",20.997767,105.8121,"01,02,02TC,05,161,19,21B,60B,E01,E04,E09"],[534,"322 Nguyễn Trãi",20.995933,105.80925,"01,02,02TC,161,19,21A,21B,27,E01,E04,E09"],[535,"386 Nguyễn Trãi - Cục Sở hữu trí tuệ",20.993505,105.805667,"01,02,02TC,161,19,21A,21B,27,60A,E01,E04,E09"],[261,"90 Khuất Duy Tiến",20.995767,105.80025,"21B,22A,39,E01,E09"],[2828,"162 Khuất Duy Tiến (đối diện khu dân cư 11 - Tổ dân phố 32 phường Thanh Xuân Bắc).",20.998192,105.798329,"21B,22A,39,E01,E09"],[262,"Đối diện 289A Khuất Duy Tiến - Vinaconex1",21.003867,105.79375,"103A,103B,21B,39,E01,E09"],[573,"Ngã 4 Phạm Hùng - Khuất Duy Tiến (Đối diện Trung tâm Hội nghị Quốc Gia)",21.006867,105.791233,"103A,103B,21B,35A,39,50,60A,60B,87,E01,E03,E05"],[574,"Qua 130m Doanh trại Bộ chỉ huy quân sự HN - 99A Phạm Hùng",21.012767,105.786467,"103A,103B,21B,35A,39,50,60A,60B,87,E01,E03,E05"],[575,"Tòa nhà Landmark 72 - đường Phạm Hùng",21.015587,105.784246,"103A,103B,21B,33,35A,39,50,60A,60B,87,E01,E03,E05"],[576,"Đối diện nhà CT5 KĐT Sông Đà Mỹ Đình - Phạm Hùng",21.01885,105.781517,"103A,103B,157,21B,29,30,30CT,33,35A,39,60A,60B,74,84,87,88,E01,E03,E05"],[577,"Qua ngã 3 Phạm Hùng - Đình Thôn (Hướng đi Phạm Văn Đồng)",21.0229,105.779033,"103A,103B,157,21B,29,30,30CT,33,35A,39,60A,60B,74,84,87,88,E01,E03,E05"],[578,"Đối diện Bến xe khách Mỹ Đình - Phạm Hùng (cột trước)",21.02718,105.779238,"09B,09BCT,109,16,21B,29,33,34,3737,39,46,53B,60A,60B,64,6969,74,E01,E03,E05"],[5958,"Mỹ Đình (Hàm Nghi) - E03",21.0375,105.759767,"E03"],[5113,"Qua ngã 3 Nguyễn Đồng Chi, Hàm Nghi 50m",21.0351,105.764367,"84,E03"],[1808,"Hè trước Đơn nguyên 2 KTX Mỹ Đình - đường Hàm Nghi",21.034089,105.767019,"05,104,E03"],[1810,"Vịnh xén hè xe buýt đối diện tòa nhà Sun Square - đường Nguyễn Hoàng",21.033122,105.770829,"05,104,97,E03"],[1812,"Vịnh xén hè xe buýt đối diện tòa nhà PT2 - KĐT Phú Mỹ - đường Nguyễn Hoàng",21.03085,105.774533,"05,104,97,E03"],[1814,"Trước 100m ngã 4 Nguyễn Hoàng - Phạm Hùng (đối diện công ty CP Sông Đà 9)",21.029024,105.777105,"05,104,84,97,E03"],[742,"Đối diện 220 Trần Duy Hưng",21.00671,105.794815,"107,35A,50,60A,60B,E03,E07"],[737,"113 Trần Duy Hưng - Bộ KHCN",21.00985,105.798983,"05,107,35A,50,60B,E03,E07"],[738,"Đại học Lao động & Xã hội - 43 Trần Duy Hưng",21.012598,105.802057,"105,107,35A,50,51,84,E03,E07"],[471,"KTX Đại học Giao thông Vận tải - 99 Nguyễn Chí Thanh",21.0182,105.807417,"107,161,27,35A,50,E03,E07"],[249,"57A Huỳnh Thúc Kháng",21.019183,105.809612,"09B,09BCT,12,26,35A,E03"],[250,"7 Huỳnh Thúc Kháng - Cạnh Đài Truyền hình Hà Nội",21.017233,105.813565,"09B,09BCT,12,26,35A,E03"],[669,"Trạm biến áp F3 Thành Công - 171 Thái Hà",21.0158,105.81605,"12,26,30,30CT,35A,E03"],[670,"131 Thái Hà",21.013142,105.819777,"12,26,35A,E03"],[671,"3 Thái Hà - Bể bơi Thái Hà",21.009983,105.822983,"12,26,35A,E03"],[67,"251 Chùa Bộc",21.008733,105.825617,"12,144,21A,21B,23,26,35A,51,E03"],[6446,"19-21 Chùa Bộc",21.006484,105.830521,"12,144,21A,21B,23,26,35A,51,E03"],[589,"Siêu thị Uni mart - 8 Phạm Ngọc Thạch",21.007683,105.833017,"144,21A,21B,26,35A,51,E03"],[590,"B10 Tập thể Kim Liên (Đối diện ngõ 46B Phạm Ngọc Thạch)",21.009096,105.834791,"144,21A,21B,26,35A,51,E03"],[79,"65 Đại Cồ Việt",21.0079,105.846167,"142,26,35A,51,E03"],[40,"216-218 Bạch Mai",21.003993,105.850976,"08A,08ACT,36,38,52,52CT,E03"],[41,"368-370 Bạch Mai",21.000067,105.8505,"36,38,52,52CT,E03"],[42,"512-514 Bạch Mai",20.996831,105.850003,"36,38,52,52CT,E03"],[5949,"Khu biệt thự Ngọc Trai 06",20.995833,105.948367,"E03"],[5950,"KBT Sao Biển 06",20.997667,105.953433,"E03"],[5951,"TMDV Sao Biển 11",20.995683,105.956083,"E03"],[5952,"ĐD TTTM Vincom OceanPark",20.993933,105.9584,"E03"],[5953,"Điểm đỗ xe OCP - E03",20.991867,105.960617,"E03"],[5954,"TTTM Vincom OceanPark",20.993967,105.9586,"E03"],[5955,"TMDV Sao Biển 11A",20.996333,105.955433,"E03"],[5956,"KBT Sao Biển 01",20.998167,105.952983,"E03"],[5957,"KBT Ngọc Trai 08",20.9962,105.9483,"E03"],[37,"Chợ Mơ - 459D Bạch Mai",20.996898,105.850125,"36,38,52,52CT,E03"],[38,"327 Bạch Mai",21.00102,105.850695,"36,38,52,52CT,E03"],[39,"215 Bạch Mai",21.00431,105.851118,"08A,08ACT,36,38,52,52CT,E03"],[80,"120 Đại Cồ Việt",21.008083,105.845472,"142,35A,51,E03"],[591,"101A2 TT Trung Tự - Phạm Ngọc Thạch",21.009733,105.835433,"144,21A,21B,26,35A,51,E03"],[6493,"88 Phạm Ngọc Thạch",21.006833,105.831817,"21A,21B,26,51,E03"],[69,"Số 10 Chùa Bộc - Học viện Ngân Hàng",21.007485,105.828726,"12,144,21A,21B,23,26,35A,51,E03"],[4896,"54-56 Thái Hà",21.010683,105.822333,"12,26,35A,E03"],[673,"176 Thái Hà",21.0131,105.82,"12,26,35A,E03"],[674,"Rạp chiếu phim Quốc Gia - Thái Hà",21.015898,105.816072,"12,26,30,30CT,35A,E03"],[247,"Đối diện Đài Truyền hình Hà Nội - 5 Huỳnh Thúc Kháng",21.017017,105.814233,"09B,09BCT,12,26,35A,E03"],[248,"20 Huỳnh Thúc Kháng",21.0195,105.809125,"09B,09BCT,12,26,35A,E03"],[478,"Trung tâm y tế dự phòng HN - 70 Nguyễn Chí Thanh",21.018205,105.807047,"107,161,27,35A,50,E03,E07"],[739,"Đối diện Trường Đại học Lao động & Xã Hội - 48 Trần Duy Hưng",21.012417,105.801367,"105,107,35A,50,E03,E07"],[740,"Đối diện Bộ Khoa học & Công nghệ - 146 Trần Duy Hưng",21.010167,105.798767,"05,107,35A,50,60B,E03,E07"],[741,"220 Trần Duy Hưng",21.00725,105.794817,"107,35A,50,60A,60B,E03,E07"],[1813,"Cục Đăng Kiểm Việt Nam - đường Nguyễn Hoàng",21.029037,105.778123,"05,104,84,97,E03"],[1811,"36 Nguyễn Hoàng",21.03103,105.774691,"05,104,97,E03"],[1809,"Vịnh xén hè xe buýt trước tòa nhà Sun Square - đường Nguyễn Hoàng",21.033335,105.770705,"05,104,97,E03"],[1807,"Số 4 Hàm Nghi",21.034341,105.766792,"05,104,E03"],[5114,"Trước ngã 3 Nguyễn Đồng Chi, Hàm Nghi 100m",21.0348,105.764533,"84,E03"]];

let memCatalog = null;
let memCatalogTs = 0;
let searchCooldownUntil = 0;
const CATALOG_TTL_MS = 12 * 60 * 60 * 1000;
const SEARCH_COOLDOWN_MS = 60 * 1000;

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

function getFallbackCatalog() {
  return FALLBACK_STOPS_RAW.map(([id, name, lat, lng, fleet]) => ({
    id,
    name,
    lat,
    lng,
    routes: fleet ? fleet.split(',').map((x) => x.trim()).filter(Boolean) : []
  }));
}

async function postTimbusJson(path, body, timeoutMs = 4000) {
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

async function fetchLiveCatalog(cache, ctx, origin) {
  if (memCatalog && Date.now() - memCatalogTs < CATALOG_TTL_MS) {
    return memCatalog;
  }
  const cacheKey = new Request(`${origin}/stops`, { method: 'GET' });
  const cached = await cache.match(cacheKey);
  if (cached) {
    try {
      const data = await cached.json();
      if (data && Array.isArray(data.stops) && data.stops.length > 100) {
        memCatalog = data.stops;
        memCatalogTs = Date.now();
        return memCatalog;
      }
    } catch {}
  }

  if (Date.now() < searchCooldownUntil) {
    return null;
  }

  try {
    const json = await postTimbusJson('Search/action.ashx', 'act=searchfull&typ=2&key=', 4000);
    const rows = json && json.st === true && json.dt && Array.isArray(json.dt.Data) ? json.dt.Data : [];
    if (rows.length > 100) {
      const stops = normalizeStops(rows);
      memCatalog = stops;
      memCatalogTs = Date.now();
      const resp = new Response(JSON.stringify({ count: stops.length, stops }), {
        headers: corsHeaders('public, max-age=43200')
      });
      ctx.waitUntil(cache.put(cacheKey, resp));
      return stops;
    }
    searchCooldownUntil = Date.now() + SEARCH_COOLDOWN_MS;
  } catch {
    searchCooldownUntil = Date.now() + SEARCH_COOLDOWN_MS;
  }
  return null;
}

async function fetchSearchAround(lat, lng, dis) {
  if (Date.now() < searchCooldownUntil) {
    return [];
  }
  try {
    const body = `act=searcharound&lng=${encodeURIComponent(lng)}&lat=${encodeURIComponent(lat)}&typ=2&dis=${encodeURIComponent(dis)}`;
    const json = await postTimbusJson('Search/action.ashx', body, 4000);
    const rows = json && json.st === true && json.dt && Array.isArray(json.dt.Data) ? json.dt.Data : [];
    if (rows.length === 0) {
      searchCooldownUntil = Date.now() + SEARCH_COOLDOWN_MS;
    }
    return normalizeStops(rows, lat, lng);
  } catch {
    searchCooldownUntil = Date.now() + SEARCH_COOLDOWN_MS;
    return [];
  }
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
        const cacheUrl = `${url.origin}/nearby?lat=${qLat}&lng=${qLng}&dis=${dis}&route=${encodeURIComponent(route)}`;
        const cacheKey = new Request(cacheUrl, { method: 'GET' });
        const cached = await cache.match(cacheKey);
        if (cached) return cached;

        let stops = [];
        let source = 'timbus-catalog';
        let upstreamSearchOk = false;

        // Tier 1: Cached full TimBus 5,580-stop catalog (fastest & most reliable)
        const catalog = await fetchLiveCatalog(cache, ctx, url.origin);
        if (catalog && catalog.length > 0) {
          upstreamSearchOk = true;
          stops = filterNearbyFromList(catalog, lat, lng, dis, route);
          if (stops.length === 0 && dis < 3000) {
            stops = filterNearbyFromList(catalog, lat, lng, 3000, route);
          }
        } else {
          // Tier 2: Direct TimBus searcharound
          source = 'timbus-searcharound';
          stops = await fetchSearchAround(lat, lng, dis);
          if (route) {
            stops = stops.filter((s) => s.routes.some((r) => r.toUpperCase() === route));
          }
          if (stops.length > 0) {
            upstreamSearchOk = true;
          } else {
            // Tier 3: Built-in verified TimBus ObjectID fallback during timbus.vn Search outage
            source = 'fallback';
            const fb = getFallbackCatalog();
            stops = filterNearbyFromList(fb, lat, lng, dis, route);
            if (stops.length === 0) {
              stops = filterNearbyFromList(fb, lat, lng, 5000, route);
            }
          }
        }

        const payload = {
          count: stops.length,
          source,
          upstreamSearchOk,
          stops: stops.slice(0, 15)
        };
        const resp = new Response(JSON.stringify(payload), {
          headers: corsHeaders(upstreamSearchOk && stops.length > 0 ? 'public, max-age=300' : 'no-store')
        });
        if (upstreamSearchOk && stops.length > 0) {
          ctx.waitUntil(cache.put(cacheKey, resp.clone()));
        }
        return resp;
      }

      if (url.pathname === '/stops') {
        const catalog = await fetchLiveCatalog(cache, ctx, url.origin);
        if (catalog && catalog.length > 0) {
          return new Response(JSON.stringify({ count: catalog.length, source: 'timbus-catalog', stops: catalog }), {
            headers: corsHeaders('public, max-age=43200')
          });
        }
        const fb = getFallbackCatalog();
        return new Response(
          JSON.stringify({
            count: fb.length,
            source: 'fallback',
            upstreamSearchOk: false,
            warning: 'timbus.vn Search/action.ashx is currently returning dt:3; serving fallback stops.',
            stops: fb
          }),
          { headers: corsHeaders('no-store') }
        );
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

      return new Response(JSON.stringify({ service: 'hanoibus-proxy', ok: true, version: 4 }), {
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
