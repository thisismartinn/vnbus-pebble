#!/usr/bin/env node
// ETA ground-truth logger (HCMC / HN). Polls VinBus (and optionally EBMS) at a polite rate and
// appends one JSON line per live bus per poll. `eta-backtest.mjs` then derives actual arrival
// times and scores predictions.
//
//   node scripts/eta-logger.mjs --out eta-log.jsonl --minutes 120
//   node scripts/eta-logger.mjs --stops 7274,26 --interval 20 --ebms     (run --ebms from a Vietnam IP)
//
// Etiquette: maps.vinbus.vn polls 1 stop / 20 s per visitor. Defaults: 6 stops, one request every
// interval/stops seconds (~18/min total). Do not raise without a reason.
import { Vinbus } from '../v-data/client.mjs';
import { appendFileSync } from 'node:fs';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => {
  if (v.startsWith('--')) a.push([v.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]);
  return a;
}, []));
// Central HCMC EBMS stop ids (busy, many routes): Sen Hong, KTX Tran Hung Dao, + extras
const STOPS = String(args.stops || '7274,26,7273,7275,7276,7277').split(',').map(Number);
const INTERVAL = Math.max(15, Number(args.interval || 20));
const MINUTES = Number(args.minutes || 60);
const OUT = String(args.out || 'eta-log.jsonl');
const REGION = String(args.region || 'hcm');
const vb = new Vinbus({ region: REGION });
const end = Date.now() + MINUTES * 60000;
const gap = (INTERVAL * 1000) / STOPS.length;
let polls = 0, errs = 0, lines = 0;

async function pollVinbus(stop) {
  const t0 = Date.now();
  const grouped = await vb.estimateGrouped(stop, { isInternalStation: false, region: REGION });
  const rows = [];
  for (const g of grouped || []) for (const b of g.list || []) {
    if (b.type !== 0 || !Number.isFinite(b.time)) continue;
    rows.push({ src: 'vb', ts: t0, stop, route: String(g.routeNo), dir: b.direction ?? g.direction ?? 0,
      plate: String(b.vehicleNumber || b.busId || ''), sec: Math.round(b.time), m: Math.round(b.distance || 0),
      kmh: Math.round((b.speed || 0) * 10) / 10, upd: b.lastUpdateTime || null });
  }
  return rows;
}
async function pollEbms(stop) {
  const t0 = Date.now();
  const res = await fetch(`https://apicms.ebms.vn/prediction/predictbystopid/${stop}`, {
    headers: { Origin: 'https://buyttphcm.com.vn', Referer: 'https://buyttphcm.com.vn/' } });
  if (!res.ok) throw new Error('EBMS HTTP ' + res.status);
  const data = await res.json();
  const rows = [];
  for (const g of data || []) for (const a of g.arrs || []) {
    if (a.sts !== 0 || !Number.isFinite(a.t)) continue;
    rows.push({ src: 'ebms', ts: t0, stop, route: String(g.rNo), dir: g.v, plate: String(a.v || ''),
      sec: Math.round(a.t), m: Math.round(a.d || 0), kmh: Math.round(a.s || 0), upd: a.dts || null });
  }
  return rows;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
console.error(`logging ${STOPS.length} stops every ${INTERVAL}s for ${MINUTES} min -> ${OUT}`);
let i = 0;
while (Date.now() < end) {
  const stop = STOPS[i++ % STOPS.length];
  for (const [name, fn] of [['vb', pollVinbus], ...(args.ebms ? [['ebms', pollEbms]] : [])]) {
    try {
      const rows = await fn(stop);
      polls++;
      if (rows.length) { appendFileSync(OUT, rows.map((r) => JSON.stringify(r)).join('\n') + '\n'); lines += rows.length; }
    } catch (e) { errs++; if (errs < 5 || errs % 20 === 0) console.error(`[${name} ${stop}] ${e.message}`); }
  }
  if (polls % 30 === 0) console.error(`${new Date().toISOString()} polls=${polls} lines=${lines} errs=${errs}`);
  await sleep(gap);
}
console.error(`done polls=${polls} lines=${lines} errs=${errs}`);
