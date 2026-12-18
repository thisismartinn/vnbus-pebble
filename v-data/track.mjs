#!/usr/bin/env node
// Personal VinBus tracker for the terminal (Hanoi + Ho Chi Minh City).
//
//   node v-data/track.mjs --lat 21.0049 --lng 105.8412            Hanoi nearest stops (auto-detected)
//   node v-data/track.mjs --lat 10.7671 --lng 106.6948            HCMC nearest stops (auto-detected)
//   node v-data/track.mjs --station 160705                        Hanoi live arrivals once
//   node v-data/track.mjs --station 26 --region hcm               HCMC EBMS stop live arrivals
//   node v-data/track.mjs --station 139929 --region hcm --watch   HCMC internal stop (poll every 20 s)
//   node v-data/track.mjs --lat 10.7671 --lng 106.6948 --pick 1 --watch
//   node v-data/track.mjs --station 7274 --region hcm --json      raw normalised JSON
//
// Options: --interval <seconds> (default 20, like maps.vinbus.vn), --r <metres> (default 600),
//          --internal 0|1 (auto-detected from the stop's detail when omitted), --region hn|hcm

import { Vinbus, DEFAULT_REGION, detectRegion } from './client.mjs';

const HELP = `VinBus tracker — live Hanoi & HCMC bus arrivals from the public maps.vinbus.vn API

Usage:
  node v-data/track.mjs --lat <lat> --lng <lng> [--r 600]        list nearest stops (auto-detects hn/hcm)
  node v-data/track.mjs --station <id> [--region hcm] [--watch]  live arrivals for one stop
  node v-data/track.mjs --lat <lat> --lng <lng> --pick <n>       nearest stop #n, live arrivals
  node v-data/track.mjs ... --json                               print normalised JSON

Examples:
  node v-data/track.mjs --lat 21.0049 --lng 105.8412             Hanoi (Bách Khoa)
  node v-data/track.mjs --lat 10.7671 --lng 106.6948             HCMC (Quận 1)
  node v-data/track.mjs --station 26 --region hcm                HCMC EBMS stop 26
  node v-data/track.mjs --station 139929 --region hcm            HCMC VinBus internal stop

Options:
  --watch             keep polling (default every 20 s, Ctrl-C to stop)
  --interval <sec>    poll interval in watch mode (default 20)
  --internal 0|1      override isInternalStation (auto-detected when omitted)
  --region <code>     region code: hn or hcm (auto-detected for --lat/--lng, default ${DEFAULT_REGION})
  -h, --help          show this help
`;

function parseArgs(argv) {
  const out = {};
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
  return out;
}

const opts = parseArgs(process.argv.slice(2));
if (opts.help) { console.log(HELP); process.exit(0); }

const hasLatLng = Number.isFinite(Number(opts.lat)) && Number.isFinite(Number(opts.lng)) && opts.lat !== undefined && opts.lng !== undefined;
const region = opts.region
  ? String(opts.region)
  : (hasLatLng ? detectRegion(Number(opts.lat), Number(opts.lng), DEFAULT_REGION) : DEFAULT_REGION);
const vb = new Vinbus({ region });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function pad(s, n) { return String(s ?? '').padEnd(n); }
function padStart(s, n) { return String(s ?? '').padStart(n); }
function fmtSecs(sec) {
  if (!Number.isFinite(sec)) return '';
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}p ${String(s % 60).padStart(2, '0')}s`;
}
function fmtDist(metres) {
  if (!Number.isFinite(metres)) return '';
  return metres >= 1000 ? `${(metres / 1000).toFixed(1)} km` : `${metres} m`;
}
function fmtClock(d = new Date()) {
  return d.toLocaleTimeString('en-GB', { hour12: false });
}
function ageSeconds(iso) {
  const t = Date.parse(iso || '');
  return Number.isFinite(t) ? Math.max(0, Math.round((Date.now() - t) / 1000)) : null;
}
function arrowGlyph(a) { return a === 'up' ? '▲' : '▼'; }

async function printNearest(lat, lng) {
  const radius = Math.min(3000, Math.max(50, Number(opts.r) || 600));
  const stops = await vb.stationsNear(lat, lng, { radius, region });
  console.log(`Nearest stops to ${lat}, ${lng} (region=${region}, r=${radius} m) — ${stops.length} found\n`);
  console.log(` #  ${pad('DIST', 7)}${pad('ID', 8)}${pad('STOP', 50)}  ROUTES`);
  stops.forEach((s, i) => {
    const routes = (s.arrRouteNo || []).join(', ');
    const tag = s.isInternalStation ? ' ·internal' : '';
    console.log(`${padStart(i + 1, 2)}  ${pad(`${s.distanceM} m`, 7)}${pad(s.stationId, 8)}${pad(s.stationName.trim(), 50)}  ${routes}${tag}`);
    if (s.stationAddress && s.stationAddress !== s.stationName.trim()) console.log(`    ${' '.repeat(57)}${s.stationAddress}`);
  });
  console.log(`\nPoll one:  node v-data/track.mjs --station <ID> --region ${region} [--watch]`);
  console.log(`Or pick:   add --pick <#> to a --lat/--lng command`);
  return stops;
}

async function resolveStop(stationId) {
  let meta = null;
  try { meta = (await vb.stationDetail(stationId, region)).stationInfo; } catch { /* keep going */ }
  return meta;
}

async function pollOnce(stationId, isInternalStation, meta) {
  const result = await vb.arrivals(stationId, { isInternalStation, region });
  if (opts.json) { console.log(JSON.stringify({ stop: meta, isInternalStation, ...result }, null, 2)); return; }

  const name = meta?.stationName?.trim() || `Station ${stationId}`;
  const addr = meta?.stationAddress && meta.stationAddress !== meta.stationName ? ` · ${meta.stationAddress}` : '';
  const liveRoutes = result.routes.filter((r) => r.live);
  const idleRoutes = result.routes.filter((r) => !r.live);

  console.log(`${stationId} (${region}) · ${name}${addr}`);
  console.log(`${fmtClock()} · ${liveRoutes.length} live route(s), ${idleRoutes.length} idle · fetched ${result.fetchedAt}`);
  console.log('');

  if (result.arrivals.length) {
    console.log(`  #  ${pad('ROUTE', 7)}${pad('NEXT', 9)}${pad('AFTER', 9)}${pad('DIST', 8)}${pad('SPEED', 8)}${pad('PLATE', 12)}${pad('AGE', 6)}DIR  TERMINUS`);
    result.arrivals.forEach((b, i) => {
      const after = b.afterSeconds != null ? fmtSecs(b.afterSeconds) : '';
      const age = b.lastUpdateTime ? `${ageSeconds(b.lastUpdateTime)}s` : '';
      console.log(
        `${padStart(i + 1, 3)}  ${pad(b.routeNo, 7)}${pad(fmtSecs(b.seconds), 9)}${pad(after, 9)}` +
        `${pad(fmtDist(b.metres), 8)}${pad(`${Math.round(b.speedKmh)} km/h`, 8)}${pad(b.plate, 12)}${pad(age, 6)}` +
        `${arrowGlyph(b.arrow)}    ${b.terminus}`,
      );
    });
  } else {
    console.log('  No live buses reported for this stop right now.');
  }

  if (idleRoutes.length) {
    console.log('\n  IDLE ROUTES');
    for (const r of idleRoutes) {
      let note = r.message || (r.statusCode === 1 ? 'finished for today' : '');
      if (r.scheduled && r.scheduled.length > 0) {
        const s0 = r.scheduled[0];
        const schedText = s0.departureTime
          ? `next scheduled ${s0.departureTime} (${fmtSecs(s0.seconds)})`
          : `next scheduled in ${fmtSecs(s0.seconds)}`;
        note = note ? `${schedText} · ${note}` : schedText;
      }
      console.log(`  ${pad(r.routeNo, 7)}${arrowGlyph(r.arrow)} ${pad(r.terminus, 36)}  ${note}`.trimEnd());
    }
  }
  console.log('');
}

async function main() {
  let stationId = opts.station !== undefined ? Number(opts.station) : NaN;

  if (!Number.isFinite(stationId)) {
    if (!hasLatLng) { console.error(HELP); process.exit(2); }
    const lat = Number(opts.lat), lng = Number(opts.lng);
    if (opts.pick === undefined) { await printNearest(lat, lng); return; }
    const stops = await vb.stationsNear(lat, lng, { radius: Math.min(3000, Math.max(50, Number(opts.r) || 600)), region });
    const pick = Number(opts.pick);
    if (!Number.isInteger(pick) || pick < 1 || pick > stops.length) {
      console.error(`--pick must be 1..${stops.length}`);
      process.exit(2);
    }
    stationId = stops[pick - 1].stationId;
  }

  const meta = await resolveStop(stationId);
  let internal = opts.internal !== undefined
    ? (String(opts.internal) === '1' || String(opts.internal) === 'true')
    : (meta ? !!meta.isInternalStation : stationId >= 100000);

  if (!opts.watch) {
    await pollOnce(stationId, internal, meta);
    return;
  }

  const intervalMs = Math.max(10, Number(opts.interval) || 20) * 1000;
  let stopping = false;
  process.on('SIGINT', () => { stopping = true; console.log('\nStopped.'); process.exit(0); });
  while (!stopping) {
    if (process.stdout.isTTY) process.stdout.write('\x1b[2J\x1b[H');
    try {
      await pollOnce(stationId, internal, meta);
    } catch (err) {
      console.error(`poll failed: ${err.message}`);
    }
    console.log(`next poll in ${Math.round(intervalMs / 1000)} s — Ctrl-C to stop`);
    await sleep(intervalMs);
  }
}

main().catch((err) => {
  console.error(`error: ${err.message}`);
  process.exit(1);
});
