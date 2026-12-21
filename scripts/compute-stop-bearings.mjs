#!/usr/bin/env node
// Appends a travel-bearing octant (0=N,1=NE,2=E,3=SE,4=S,5=SW,6=W,7=NW) as the 10th element of every
// stop row in data/{hanoi,hcmc}-stops.json, derived from the stop order of each route variant in
// data/{city}-route-stops.json (vector stop -> next stop, last stop uses previous -> stop; vectors from all
// variants serving the stop are averaged). Stops that no variant covers get no 10th element, and the
// watch falls back to the legacy up/down triangle for them. Idempotent: re-running replaces element [9].
//
//   node scripts/compute-stop-bearings.mjs [hanoi|hcmc ...]
import { readFileSync, writeFileSync } from 'node:fs';
const cities = process.argv.slice(2).length ? process.argv.slice(2) : ['hanoi', 'hcmc'];
const OCT = (rad) => Math.round((((rad * 180) / Math.PI) % 360 + 360) % 360 / 45) % 8; // rad: 0 = north, clockwise

for (const city of cities) {
  const stopsPath = new URL(`../data/${city}-stops.json`, import.meta.url);
  const rsPath = new URL(`../data/${city}-route-stops.json`, import.meta.url);
  const stops = JSON.parse(readFileSync(stopsPath, 'utf8'));
  const seqs = JSON.parse(readFileSync(rsPath, 'utf8'));
  const byId = new Map(stops.map((r) => [r[0], r]));
  const acc = new Map(); // id -> {x,y,n}
  const add = (a, b) => {
    const A = byId.get(a), B = byId.get(b);
    if (!A || !B || a === b) return;
    const dy = B[2] - A[2];
    const dx = (B[3] - A[3]) * Math.cos(((A[2] + B[2]) / 2) * Math.PI / 180);
    const len = Math.hypot(dx, dy);
    if (len < 1e-5) return; // < ~1 m: same pole, no direction
    const e = acc.get(a) || { x: 0, y: 0, n: 0 };
    e.x += dx / len; e.y += dy / len; e.n++;
    acc.set(a, e);
  };
  for (const ids of Object.values(seqs)) {
    for (let i = 0; i < ids.length; i++) {
      if (i + 1 < ids.length) add(ids[i], ids[i + 1]);
      else if (i > 0) { // terminus: direction of arrival
        const A = byId.get(ids[i - 1]), B = byId.get(ids[i]);
        if (A && B) {
          const dy = B[2] - A[2], dx = (B[3] - A[3]) * Math.cos(((A[2] + B[2]) / 2) * Math.PI / 180);
          const len = Math.hypot(dx, dy);
          if (len >= 1e-5) { const e = acc.get(ids[i]) || { x: 0, y: 0, n: 0 }; e.x += dx / len; e.y += dy / len; e.n++; acc.set(ids[i], e); }
        }
      }
    }
  }
  let covered = 0;
  for (const r of stops) {
    r.length = Math.min(r.length, 9);
    const e = acc.get(r[0]);
    // ambiguous (variants pointing opposite ways cancel out): leave unknown
    if (e && Math.hypot(e.x, e.y) / e.n >= 0.5) { r[9] = OCT(Math.atan2(e.x, e.y)); covered++; }
  }
  // JSON.stringify turns holes into null; rows shorter than 10 stay as they were
  writeFileSync(stopsPath, JSON.stringify(stops));
  console.log(`${city}: ${covered}/${stops.length} stops got a bearing (${((100 * covered) / stops.length).toFixed(0)}%)`);
}
