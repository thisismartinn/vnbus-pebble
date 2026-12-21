#!/usr/bin/env node
// Scores ETA predictions in an eta-log.jsonl against derived actual arrival times.
//   node scripts/eta-backtest.mjs eta-log.jsonl [--src vb|ebms] [--fuse]
// Actual arrival for a (stop, route, plate) track = the last time it was seen within 150 m
// (or <= 45 s) plus its remaining seconds, clamped to 25 s (derived, noisy by ~+-15 s, which is
// the floor of this method). Tracks that never got within range are dropped (bus turned off route).
import { readFileSync } from 'node:fs';
const file = process.argv[2];
const srcSel = process.argv.includes('--src') ? process.argv[process.argv.indexOf('--src') + 1] : null;
const rows = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const normPlate = (p) => String(p || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
const rawTracks = new Map();
for (const r of rows) {
  if (srcSel && r.src !== srcSel) continue;
  const k = [r.src, r.stop, r.route, r.dir, normPlate(r.plate)].join('|');
  if (!rawTracks.has(k)) rawTracks.set(k, []);
  rawTracks.get(k).push(r);
}
const tracks = [];
for (const obs of rawTracks.values()) {
  obs.sort((a, b) => a.ts - b.ts);
  let cur = [obs[0]];
  for (let i = 1; i < obs.length; i++) {
    const prev = obs[i - 1], o = obs[i];
    if ((o.ts - prev.ts) > 600000 || (prev.sec <= 60 && o.sec > 300)) { tracks.push(cur); cur = [o]; }
    else cur.push(o);
  }
  tracks.push(cur);
}
const buckets = [[0, 120], [120, 300], [300, 600], [600, 900]];
const err = buckets.map(() => []);
const byHour = {};
let used = 0;
for (const obs of tracks) {
  const last = obs[obs.length - 1];
  if (last.m > 150 && last.sec > 45) continue; // never arrived within range
  const arrive = last.ts + Math.min(last.sec, 25) * 1000;
  // dedupe: one observation per 20 s window to avoid weighting dwell
  let lastTs = 0;
  for (const o of obs) {
    if (o.ts - lastTs < 15000) continue; lastTs = o.ts;
    const horizon = (arrive - o.ts) / 1000;
    if (horizon < 0) continue;
    const e = o.sec - horizon; // + = predicted later than actual
    const bi = buckets.findIndex(([a, b]) => horizon >= a && horizon < b);
    if (bi < 0) continue;
    err[bi].push(e); used++;
    const h = new Date(o.ts + 7 * 3600000).getUTCHours();
    (byHour[h] ||= []).push(Math.abs(e));
  }
}
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN; };
console.log(`tracks=${tracks.length} observations=${used}  (err = predicted - actual, seconds)`);
console.log('horizon      n   median|e|   P90|e|   bias(median e)');
buckets.forEach(([a, b], i) => {
  const e = err[i], ab = e.map(Math.abs);
  console.log(`${String(a / 60).padStart(2)}-${String(b / 60).padEnd(2)} min  ${String(e.length).padStart(5)}   ${q(ab, .5).toFixed(0).padStart(6)}s   ${q(ab, .9).toFixed(0).padStart(5)}s   ${q(e, .5).toFixed(0).padStart(6)}s`);
});
console.log('hour(ICT)  n   median|e|');
for (const h of Object.keys(byHour).sort((a, b) => a - b)) console.log(`${String(h).padStart(5)}   ${String(byHour[h].length).padStart(5)}   ${q(byHour[h], .5).toFixed(0)}s`);
