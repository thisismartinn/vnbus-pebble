#!/usr/bin/env node
/**
 * Integrate live VinBus route & stop metadata into the structured HCMCBus
 * (or HanoiBus) JSON database.
 *
 * Usage:
 *   node scripts/integrate-vinbus.mjs --city hcm --data-dir data --out-dir data
 *   node scripts/integrate-vinbus.mjs --city hn  --data-dir data --out-dir /tmp/hn-db
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Vinbus, cleanStopLabel, cleanText, haversineMetres } from '../v-data/client.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const HCMC_DETAIL_ROUTES = new Set(['62-6', '164', 'GIH1', 'TGC1', 'TIA', '179', '180', 'D4']);
const HCMC_ADDED_ROUTES = new Set(['62-6', '164', 'GIH1', 'TGC1', 'TIA']);
const HCMC_CITY_DEDUPE_ROUTES = new Set(['62-6', '164', '179', '180', 'D4']);
const HCMC_ALIASES = {
  MRT01: 'MRT1',
  'Water Bus 01': 'SWB1',
};
const HCMC_EXCLUDED = new Set(['10010']); // VinBus internal test stub ("Hỗ trợ kĩ thuật")

const HANOI_EXCLUDED = new Set(['19.']);
const HANOI_ONLY_CANDIDATES = new Set([
  'Metro 2A',
  'Metro 3',
  'E10',
  'E11TC',
  'NIA',
  'OCP1',
  'OCP2',
  'OCT1',
  'OCT2',
  'SMC1',
  '09ACT',
  '09BCT',
]);

function parseArgs(argv) {
  const out = { city: 'hcm', dataDir: 'data', outDir: 'data', delay: 200 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const eq = a.indexOf('=');
    const key = (eq >= 0 ? a.slice(2, eq) : a.slice(2)).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    if (eq >= 0) { out[key] = a.slice(eq + 1); continue; }
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) { out[key] = next; i++; }
    else out[key] = true;
  }
  out.delay = Math.max(0, Number(out.delay) || 200);
  return out;
}

function isValidCoord(lat, lng, city) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return false;
  if (city === 'hn') {
    return lat >= 20.50 && lat <= 21.45 && lng >= 105.25 && lng <= 106.10;
  }
  const mainland = lat >= 10.20 && lat <= 11.70 && lng >= 105.90 && lng <= 107.75;
  const conDao = lat >= 8.55 && lat <= 8.85 && lng >= 106.45 && lng <= 106.80;
  return mainland || conDao;
}

function parseVinbusAddress(rawAddr, rawName) {
  const cleaned = cleanStopLabel(rawAddr);
  if (!cleaned || cleaned.toLowerCase() === rawName.toLowerCase()) {
    return { addr: '', street: '' };
  }
  const parts = cleaned.split(',').map((p) => cleanStopLabel(p)).filter(Boolean);
  let addr = '';
  let street = '';
  if (parts.length >= 2) {
    if (!/^(?:Phường|Xã|Thị\s+trấn|Quận|Huyện|TP\.|Thành\s+phố)\b/i.test(parts[0])) {
      addr = parts[0];
    }
    for (let i = 1; i < parts.length; i++) {
      if (!/^(?:Phường|Xã|Thị\s+trấn|Quận|Huyện|TP\.|Thành\s+phố)\b/i.test(parts[i])) {
        street = parts[i];
        break;
      }
    }
  } else if (parts.length === 1) {
    if (/^Đường\s+/i.test(parts[0])) street = parts[0];
    else addr = parts[0];
  }
  if (addr.toLowerCase() === rawName.toLowerCase()) addr = '';
  if (street.toLowerCase() === rawName.toLowerCase()) street = '';
  return { addr, street };
}

function extractShortAddrHint(addr, rawName) {
  if (!addr || addr.toLowerCase() === rawName.toLowerCase()) return '';
  const a = addr.replace(/\s*\([^)]*\)/g, '').trim();
  if (!a || a.toLowerCase() === rawName.toLowerCase()) return '';
  if (/^(?:đối\s+diện|đd)\b/i.test(a)) return '↔';
  const mHn = a.match(/^Hàm\s+[Nn]ghi\s+(\d+[A-Z]?)\b/);
  if (mHn) return mHn[1];
  const aClean = a.replace(/^(?:số\s+nhà|số)\s+/i, '').trim();
  const mNum = aClean.match(/^((?:Kế\s+|Trụ\s+điện\s+)?[A-Z]?\d+[A-Z0-9/\-]*(?:\s*Bis)?)\b/i);
  let hint = '';
  if (mNum && mNum[1].length <= 12) hint = mNum[1].trim();
  else if (aClean.length >= 1 && aClean.length <= 18) hint = aClean;
  if (!hint || rawName.toLowerCase().includes(hint.toLowerCase())) return '';
  return hint;
}

function atomicWrite(filePath, contentStr) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const buf = Buffer.from(contentStr, 'utf8');
  const tmpPath = path.join(path.dirname(filePath), `.tmp-${path.basename(filePath)}-${process.pid}`);
  fs.writeFileSync(tmpPath, buf);
  fs.renameSync(tmpPath, filePath);
  return {
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    bytes: buf.length,
  };
}

function buildVariantsAndSequences(detail, stopMapper) {
  const dirs = new Map();
  for (const st of detail.stations || []) {
    const d = st.stationDirection ?? st.direction ?? 0;
    if (!dirs.has(d)) dirs.set(d, []);
    dirs.get(d).push(st);
  }
  for (const list of dirs.values()) {
    list.sort((a, b) => (a.stationOrder ?? 0) - (b.stationOrder ?? 0));
  }

  const orderedDirs = [];
  if (dirs.has(1)) orderedDirs.push([1, true, 1]);
  if (dirs.has(0)) orderedDirs.push([0, dirs.size === 1, dirs.size === 1 ? 1 : 2]);

  const vars = [];
  const sequences = {};
  const singleDir = orderedDirs.length === 1;

  for (const [vbDir, isOut, varId] of orderedDirs) {
    const list = dirs.get(vbDir);
    if (!list || list.length === 0) continue;
    const start = cleanStopLabel(list[0].stationName);
    const end = cleanStopLabel(list[list.length - 1].stationName);
    vars.push({
      id: varId,
      out: isOut,
      start,
      end,
      short: end,
      dist: 0,
      min: 0,
    });

    const seq = [];
    for (const st of list) {
      const mappedId = stopMapper(st, vbDir, singleDir);
      if (mappedId !== null && (seq.length === 0 || seq[seq.length - 1] !== mappedId)) {
        seq.push(mappedId);
      }
    }
    sequences[varId] = seq;
  }

  const outV = vars.find((v) => v.out) || vars[0] || null;
  const inV = vars.find((v) => !v.out) || null;
  return {
    vars,
    sequences,
    outDest: outV ? (outV.short || outV.end) : '',
    inDest: inV ? (inV.short || inV.end) : '',
  };
}

function disambiguateNewStops(stopsMap, newIds) {
  if (newIds.size === 0) return;
  const allStops = [...stopsMap.values()];
  const byBaseName = new Map();
  for (const s of allStops) {
    const key = s.rawName.toLowerCase();
    if (!byBaseName.has(key)) byBaseName.set(key, []);
    byBaseName.get(key).push(s);
  }

  for (const nid of newIds) {
    const s = stopsMap.get(nid);
    if (!s) continue;
    const group = byBaseName.get(s.rawName.toLowerCase()) || [];
    const peers = group.filter(
      (p) => p.id !== s.id && haversineMetres(s.lat, s.lng, p.lat, p.lng) < 250,
    );
    if (peers.length === 0) continue;

    const hint = extractShortAddrHint(s.addr, s.rawName);
    if (hint === '↔') {
      if (!/^(?:↔|Đối\s+diện)\b/i.test(s.rawName)) {
        s.name = `↔ ${s.rawName}`;
      }
    } else if (hint) {
      s.name = `${s.rawName} · ${hint}`;
    }

    const stillCollides = peers.some((p) => p.name.toLowerCase() === s.name.toLowerCase());
    if (stillCollides && s.street && !s.rawName.toLowerCase().includes(s.street.toLowerCase())) {
      if (!s.name.toLowerCase().includes(s.street.toLowerCase())) {
        s.name = `${s.name} · ${s.street}`;
      }
    }

    const stillCollides2 = peers.some((p) => p.name.toLowerCase() === s.name.toLowerCase());
    if (stillCollides2) {
      if (s.dirMask === 1 && !s.name.includes('· Đi')) s.name = `${s.name} · Đi`;
      else if (s.dirMask === 2 && !s.name.includes('· Về')) s.name = `${s.name} · Về`;
      else s.name = `${s.name} · #${String(s.id).slice(-2)}`;
    }
  }
}

function splitNameBaseForGrouping(displayName) {
  let s = cleanText(displayName);
  if (s.startsWith('↔ ')) s = s.slice(2).trim();
  const sep = s.indexOf(' · ');
  if (sep !== -1) s = s.slice(0, sep).trim();
  return s;
}

async function runHcmc({ dataDir, outDir, delay }) {
  const stopsRaw = JSON.parse(fs.readFileSync(path.join(dataDir, 'hcmc-stops.json'), 'utf8'));
  const routesRaw = JSON.parse(fs.readFileSync(path.join(dataDir, 'hcmc-routes.json'), 'utf8'));
  const routeStopsRaw = JSON.parse(fs.readFileSync(path.join(dataDir, 'hcmc-route-stops.json'), 'utf8'));
  const metaRaw = JSON.parse(fs.readFileSync(path.join(dataDir, 'hcmc-meta.json'), 'utf8'));

  const stopsMap = new Map();
  for (const row of stopsRaw) {
    const [id, name, lat, lng, routesCsv, code, dirMask, addr, street] = row;
    stopsMap.set(id, {
      id,
      name: cleanText(name),
      rawName: splitNameBaseForGrouping(name),
      lat: Number(lat),
      lng: Number(lng),
      routes: new Set(String(routesCsv || '').split(',').map((x) => x.trim()).filter(Boolean)),
      code: cleanText(code),
      dirMask: Number(dirMask) || 3,
      addr: cleanText(addr),
      street: cleanText(street),
    });
  }

  const routesMap = new Map();
  const routeByNo = new Map();
  for (const r of routesRaw) {
    routesMap.set(r.id, r);
    routeByNo.set(String(r.no).trim(), r);
  }

  const vb = new Vinbus({ region: 'hcm' });
  console.log('Fetching VinBus HCMC route list...');
  const vbRoutesAll = (await vb.listRoutes('hcm')).filter(
    (r) => !HCMC_EXCLUDED.has(cleanText(r.routeNo)),
  );
  console.log(`Fetched ${vbRoutesAll.length} VinBus HCMC routes (excluded test stub 10010).`);

  // Group VinBus routes by canonical routeNo, preferring internal if duplicate
  const vbByCanonNo = new Map();
  for (const r of vbRoutesAll) {
    const rawNo = cleanText(r.routeNo);
    const canonNo = HCMC_ALIASES[rawNo] || rawNo;
    const prev = vbByCanonNo.get(canonNo);
    if (!prev || (!prev.isInternalRoute && r.isInternalRoute)) {
      vbByCanonNo.set(canonNo, { ...r, rawNo, canonNo });
    }
  }

  let matchedRoutes = 0;
  for (const [canonNo, vr] of vbByCanonNo.entries()) {
    const existing = routeByNo.get(canonNo);
    if (!existing) continue;
    existing.vbId = vr.routeId;
    existing.vbInternal = !!vr.isInternalRoute;
    if (vr.rawNo !== canonNo) {
      existing.vbNo = vr.rawNo;
    }
    matchedRoutes++;
  }

  // Fetch route/detail for the 5 missing routes + 3 VGP internal routes
  const ebmsStopsList = [...stopsMap.values()].filter((s) => s.id < 100000 && s.code !== 'VB-INT');
  const newStopIds = new Set();
  const addedRouteNos = [];

  for (const vr of vbByCanonNo.values()) {
    const canonNo = vr.canonNo;
    if (!HCMC_DETAIL_ROUTES.has(canonNo)) continue;

    if (delay > 0) await sleep(delay);
    console.log(`Fetching VinBus route/detail for ${canonNo} (routeId=${vr.routeId})...`);
    const detail = await vb.routeDetail(vr.routeId, 'hcm');

    const isNewRoute = HCMC_ADDED_ROUTES.has(canonNo);
    const allowCityDedupe = HCMC_CITY_DEDUPE_ROUTES.has(canonNo);

    if (isNewRoute) {
      const existingById = routesMap.get(vr.routeId);
      if (existingById && existingById.no !== canonNo) {
        throw new Error(
          `RouteId collision: VinBus ${canonNo} has routeId=${vr.routeId}, already used by EBMS route ${existingById.no}`,
        );
      }
      if (Buffer.byteLength(canonNo, 'utf8') > 9) {
        throw new Error(`RouteNo ${canonNo} exceeds 9 UTF-8 bytes (Pebble C char route[10])`);
      }
    }

    const { vars, sequences, outDest, inDest } = buildVariantsAndSequences(detail, (st, vbDir, singleDir) => {
      const lat = Number(st.lat);
      const lng = Number(st.lng);
      if (!isValidCoord(lat, lng, 'hcm')) return null;

      const sid = Number(st.stationId);
      const dirBit = singleDir ? 1 : (vbDir === 1 ? 1 : 2);

      // Case 1: exact StopId already present in stopsMap
      if (stopsMap.has(sid)) {
        const existing = stopsMap.get(sid);
        existing.routes.add(canonNo);
        existing.dirMask |= dirBit;
        return existing.id;
      }

      // Case 2: city/EBMS-served routes match nearest EBMS stop within 25 m
      if (allowCityDedupe) {
        let best = null;
        let bestDist = Infinity;
        for (const es of ebmsStopsList) {
          const d = haversineMetres(lat, lng, es.lat, es.lng);
          if (d < bestDist) {
            bestDist = d;
            best = es;
          }
        }
        if (best && bestDist <= 25.0) {
          best.routes.add(canonNo);
          best.dirMask |= dirBit;
          return best.id;
        }
      }

      // Case 3: new VinBus internal stop (>= 100000)
      const cleanName = cleanStopLabel(st.stationName);
      const { addr, street } = parseVinbusAddress(st.stationAddress, cleanName);
      if (stopsMap.has(sid)) {
        const ex = stopsMap.get(sid);
        ex.routes.add(canonNo);
        ex.dirMask |= dirBit;
        return ex.id;
      }
      stopsMap.set(sid, {
        id: sid,
        name: cleanName,
        rawName: cleanName,
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
        routes: new Set([canonNo]),
        code: 'VB-INT',
        dirMask: dirBit,
        addr,
        street,
      });
      newStopIds.add(sid);
      return sid;
    });

    if (isNewRoute) {
      const rRecord = {
        id: vr.routeId,
        no: canonNo,
        name: cleanText(detail.routeName || vr.routeName),
        type: vr.isInternalRoute ? 'VinBus - Điện' : 'Phổ thông',
        op: cleanText(detail.operationTime || vr.operationTime),
        headway: cleanText(detail.headway || vr.headway),
        dist: 0,
        outDest,
        inDest,
        vbId: vr.routeId,
        vbInternal: !!vr.isInternalRoute,
        source: 'vinbus',
        vars,
      };
      routesMap.set(rRecord.id, rRecord);
      routeByNo.set(canonNo, rRecord);
      addedRouteNos.push(canonNo);

      for (const [varIdStr, seq] of Object.entries(sequences)) {
        routeStopsRaw[`${rRecord.id}:${varIdStr}`] = seq;
      }
    }
  }

  // Disambiguate any new VinBus stops within 250 m
  disambiguateNewStops(stopsMap, newStopIds);

  // Sort & serialize outputs
  const stopsOut = [...stopsMap.values()]
    .sort((a, b) => a.id - b.id)
    .map((s) => [
      s.id,
      s.name,
      s.lat,
      s.lng,
      [...s.routes].sort().join(','),
      s.code,
      s.dirMask,
      s.addr,
      s.street,
    ]);

  const routesOut = [...routesMap.values()].sort((a, b) => a.id - b.id);

  const routeStopsSorted = {};
  const sortedKeys = Object.keys(routeStopsRaw).sort((a, b) => {
    const [r1, v1] = a.split(':').map(Number);
    const [r2, v2] = b.split(':').map(Number);
    return r1 - r2 || v1 - v2;
  });
  let totalLinks = 0;
  for (const k of sortedKeys) {
    routeStopsSorted[k] = routeStopsRaw[k];
    totalLinks += routeStopsRaw[k].length;
  }

  const stopsInfo = atomicWrite(path.join(outDir, 'hcmc-stops.json'), JSON.stringify(stopsOut));
  const routesInfo = atomicWrite(path.join(outDir, 'hcmc-routes.json'), JSON.stringify(routesOut));
  const rstopInfo = atomicWrite(path.join(outDir, 'hcmc-route-stops.json'), JSON.stringify(routeStopsSorted));

  const vbIntCount = stopsOut.filter((s) => s[5] === 'VB-INT').length;
  const mainlandCount = stopsOut.filter((s) => s[2] >= 10.0).length;
  const conDaoCount = stopsOut.filter((s) => s[2] < 10.0).length;
  const disambigCount = stopsOut.filter((s) => s[1].startsWith('↔ ') || s[1].includes(' · ')).length;
  const totalVariants = routesOut.reduce((acc, r) => acc + (r.vars ? r.vars.length : 0), 0);

  const mainlandStops = stopsOut.filter((s) => s[2] >= 10.0);
  const conDaoStops = stopsOut.filter((s) => s[2] < 10.0);

  const metaOut = {
    ...metaRaw,
    generatedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    counts: {
      ...metaRaw.counts,
      stops: stopsOut.length,
      routes: routesOut.length,
      variants: totalVariants,
      routeStopLinks: totalLinks,
      disambiguatedStops: disambigCount,
      mainlandStops: mainlandCount,
      conDaoStops: conDaoCount,
    },
    bounds: {
      ...metaRaw.bounds,
      actualMainland: {
        minLat: Math.min(...mainlandStops.map((s) => s[2])),
        maxLat: Math.max(...mainlandStops.map((s) => s[2])),
        minLng: Math.min(...mainlandStops.map((s) => s[3])),
        maxLng: Math.max(...mainlandStops.map((s) => s[3])),
      },
      actualConDao: {
        minLat: Math.min(...conDaoStops.map((s) => s[2])),
        maxLat: Math.max(...conDaoStops.map((s) => s[2])),
        minLng: Math.min(...conDaoStops.map((s) => s[3])),
        maxLng: Math.max(...conDaoStops.map((s) => s[3])),
      },
    },
    vinbus: {
      apiBase: 'https://vbservice-api.vinbus.vn',
      region: 'hcm',
      livePrimary: true,
      matchedRoutes,
      addedRoutes: [...new Set(addedRouteNos)].sort(),
      addedStops: vbIntCount,
      internalStopIdFloor: 100000,
      internalStopCode: 'VB-INT',
      endpoints: {
        listRoutes: 'https://vbservice-api.vinbus.vn/client/route/list?regionCode=hcm',
        routeDetail: 'https://vbservice-api.vinbus.vn/client/route/detail?routeId={routeId}&regionCode=hcm',
        stationsNear: 'https://vbservice-api.vinbus.vn/client/station/near?lat={lat}&lng={lng}&r={radius}&regionCode=hcm',
        estimateByStation: 'https://vbservice-api.vinbus.vn/client/station/estimate_bus_to_station?regionCode=hcm&stationId={stopId}&group=1&isInternalStation={0|1}',
      },
    },
    sha256: {
      'hcmc-stops.json': stopsInfo.sha256,
      'hcmc-routes.json': routesInfo.sha256,
      'hcmc-route-stops.json': rstopInfo.sha256,
    },
    bytes: {
      'hcmc-stops.json': stopsInfo.bytes,
      'hcmc-routes.json': routesInfo.bytes,
      'hcmc-route-stops.json': rstopInfo.bytes,
    },
  };

  atomicWrite(path.join(outDir, 'hcmc-meta.json'), JSON.stringify(metaOut, null, 2) + '\n');

  console.log(
    `HCMC VinBus integration complete -> ${outDir}/\n` +
      `  Stops:       ${stopsOut.length} (+${vbIntCount} VB-INT stops)\n` +
      `  Routes:      ${routesOut.length} (${totalVariants} variants, matched=${matchedRoutes}, added=${metaOut.vinbus.addedRoutes.join(',')})\n` +
      `  Links:       ${totalLinks}`,
  );
}

async function runHanoi({ dataDir, outDir, delay }) {
  const stopsRaw = JSON.parse(fs.readFileSync(path.join(dataDir, 'hanoi-stops.json'), 'utf8'));

  const stopsMap = new Map();
  const timbusRouteNos = new Set();
  for (const row of stopsRaw) {
    const [id, name, lat, lng, routesCsv, code = '', dirMask = 3, addr = '', street = ''] = row;
    const routesSet = new Set(String(routesCsv || '').split(',').map((x) => x.trim()).filter(Boolean));
    for (const rno of routesSet) timbusRouteNos.add(rno);
    stopsMap.set(id, {
      id,
      name: cleanText(name),
      rawName: splitNameBaseForGrouping(name),
      lat: Number(lat),
      lng: Number(lng),
      routes: routesSet,
      code: cleanText(code),
      dirMask: Number(dirMask) || 3,
      addr: cleanText(addr),
      street: cleanText(street),
    });
  }

  const vb = new Vinbus({ region: 'hn' });
  console.log('Fetching VinBus Hanoi route list...');
  const vbRoutesAll = (await vb.listRoutes('hn')).filter(
    (r) => !HANOI_EXCLUDED.has(cleanText(r.routeNo)),
  );
  console.log(`Fetched ${vbRoutesAll.length} VinBus Hanoi routes.`);

  const routesMap = new Map();
  const routeByNo = new Map();
  for (const vr of vbRoutesAll) {
    const rno = cleanText(vr.routeNo);
    const rName = cleanText(vr.routeName);
    const parts = rName.split(/\s+-\s+/);
    const inDest = parts.length >= 2 ? parts[0].trim() : '';
    const outDest = parts.length >= 2 ? parts[parts.length - 1].trim() : '';
    const rec = {
      id: vr.routeId,
      no: rno,
      name: rName,
      type: vr.isInternalRoute ? 'VinBus - Điện' : (vr.routeType === 3 ? 'Metro' : 'Phổ thông'),
      op: cleanText(vr.operationTime),
      headway: cleanText(vr.headway),
      dist: 0,
      outDest,
      inDest,
      vbId: vr.routeId,
      vbInternal: !!vr.isInternalRoute,
      source: 'vinbus',
      vars: [],
    };
    routesMap.set(rec.id, rec);
    routeByNo.set(rno, rec);
  }

  // Also include any TimBus-only route numbers not present in VinBus list
  let syntheticId = 900001;
  for (const rno of [...timbusRouteNos].sort()) {
    if (!routeByNo.has(rno)) {
      const rec = {
        id: syntheticId++,
        no: rno,
        name: rno,
        type: 'TimBus',
        op: '',
        headway: '',
        dist: 0,
        outDest: '',
        inDest: '',
        source: 'timbus',
        vars: [],
      };
      routesMap.set(rec.id, rec);
      routeByNo.set(rno, rec);
    }
  }

  const timbusStopsList = [...stopsMap.values()];
  const newStopIds = new Set();
  const routeStopsOut = {};
  const addedRoutes = [];

  for (const vr of vbRoutesAll) {
    const rno = cleanText(vr.routeNo);
    const missingFromTimbus = !timbusRouteNos.has(rno);
    if (!missingFromTimbus && !HANOI_ONLY_CANDIDATES.has(rno)) continue;

    if (delay > 0) await sleep(delay);
    console.log(`Fetching VinBus HN route/detail for ${rno} (routeId=${vr.routeId})...`);
    const detail = await vb.routeDetail(vr.routeId, 'hn');
    if (missingFromTimbus) addedRoutes.push(rno);

    const { vars, sequences, outDest, inDest } = buildVariantsAndSequences(detail, (st, vbDir, singleDir) => {
      const lat = Number(st.lat);
      const lng = Number(st.lng);
      if (!isValidCoord(lat, lng, 'hn')) return null;
      const sid = Number(st.stationId);
      const dirBit = singleDir ? 1 : (vbDir === 1 ? 1 : 2);

      if (stopsMap.has(sid)) {
        const ex = stopsMap.get(sid);
        ex.routes.add(rno);
        ex.dirMask |= dirBit;
        return ex.id;
      }

      if (sid < 100000) {
        let best = null;
        let bestDist = Infinity;
        for (const ts of timbusStopsList) {
          const d = haversineMetres(lat, lng, ts.lat, ts.lng);
          if (d < bestDist) {
            bestDist = d;
            best = ts;
          }
        }
        if (best && bestDist <= 25.0) {
          best.routes.add(rno);
          best.dirMask |= dirBit;
          return best.id;
        }
      }

      const cleanName = cleanStopLabel(st.stationName);
      const { addr, street } = parseVinbusAddress(st.stationAddress, cleanName);
      if (stopsMap.has(sid)) {
        const ex = stopsMap.get(sid);
        ex.routes.add(rno);
        ex.dirMask |= dirBit;
        return ex.id;
      }
      stopsMap.set(sid, {
        id: sid,
        name: cleanName,
        rawName: cleanName,
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
        routes: new Set([rno]),
        code: sid >= 100000 ? 'VB-INT' : 'VB-CITY',
        dirMask: dirBit,
        addr,
        street,
      });
      newStopIds.add(sid);
      return sid;
    });

    const rec = routesMap.get(vr.routeId);
    rec.vars = vars;
    if (outDest) rec.outDest = outDest;
    if (inDest) rec.inDest = inDest;
    for (const [varIdStr, seq] of Object.entries(sequences)) {
      routeStopsOut[`${rec.id}:${varIdStr}`] = seq;
    }
  }

  disambiguateNewStops(stopsMap, newStopIds);

  const stopsOut = [...stopsMap.values()]
    .sort((a, b) => a.id - b.id)
    .map((s) => [
      s.id,
      s.name,
      s.lat,
      s.lng,
      [...s.routes].sort().join(','),
      s.code,
      s.dirMask,
      s.addr,
      s.street,
    ]);
  const routesOut = [...routesMap.values()].sort((a, b) => a.id - b.id);

  const stopsInfo = atomicWrite(path.join(outDir, 'hanoi-stops.json'), JSON.stringify(stopsOut));
  const routesInfo = atomicWrite(path.join(outDir, 'hanoi-routes.json'), JSON.stringify(routesOut));
  const rstopInfo = atomicWrite(path.join(outDir, 'hanoi-route-stops.json'), JSON.stringify(routeStopsOut));

  const metaOut = {
    schemaVersion: '1.0',
    city: 'HN',
    source: 'timbus.vn + vbservice-api.vinbus.vn',
    generatedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    stopsTupleSchema: ['id', 'name', 'lat', 'lng', 'routes', 'code', 'dirMask', 'addr', 'street'],
    counts: {
      stops: stopsOut.length,
      routes: routesOut.length,
      addedStops: newStopIds.size,
      routeStopLinks: Object.values(routeStopsOut).reduce((a, b) => a + b.length, 0),
    },
    bounds: {
      minLat: 20.53,
      maxLat: 21.40,
      minLng: 105.28,
      maxLng: 106.05,
    },
    vinbus: {
      apiBase: 'https://vbservice-api.vinbus.vn',
      region: 'hn',
      addedRoutes: [...new Set(addedRoutes)].sort(),
      addedStops: newStopIds.size,
    },
    sha256: {
      'hanoi-stops.json': stopsInfo.sha256,
      'hanoi-routes.json': routesInfo.sha256,
      'hanoi-route-stops.json': rstopInfo.sha256,
    },
    bytes: {
      'hanoi-stops.json': stopsInfo.bytes,
      'hanoi-routes.json': routesInfo.bytes,
      'hanoi-route-stops.json': rstopInfo.bytes,
    },
  };
  atomicWrite(path.join(outDir, 'hanoi-meta.json'), JSON.stringify(metaOut, null, 2) + '\n');

  console.log(
    `Hanoi VinBus integration complete -> ${outDir}/\n` +
      `  Stops:  ${stopsOut.length} (+${newStopIds.size} new stops)\n` +
      `  Routes: ${routesOut.length} (added=${metaOut.vinbus.addedRoutes.join(',')})`,
  );
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.city === 'hcm') {
    await runHcmc(opts);
  } else if (opts.city === 'hn') {
    await runHanoi(opts);
  } else {
    console.error(`Unsupported --city ${opts.city} (expected hcm or hn)`);
    process.exit(2);
  }
}

main().catch((err) => {
  console.error(`ERROR: ${err?.stack || err}`);
  process.exit(1);
});
