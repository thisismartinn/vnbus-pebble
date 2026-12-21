#!/usr/bin/env node
// Fills data/hanoi-route-stops.json with ordered stop sequences from VinBus route details (one key per
// route + direction: "vb<routeId>:<stationDirection>"), so compute-stop-bearings.mjs can derive travel
// bearings for Hanoi. Stations map to catalog ids by exact id, then by "VB:<id,..>" code alias, then by
// nearest catalog stop within 35 m. Existing keys are kept. Then run: node scripts/compute-stop-bearings.mjs hanoi
//   node scripts/fetch-hanoi-route-stops.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { Vinbus } from '../v-data/client.mjs';
const stops = JSON.parse(readFileSync(new URL('../data/hanoi-stops.json', import.meta.url), 'utf8'));
const routes = JSON.parse(readFileSync(new URL('../data/hanoi-routes.json', import.meta.url), 'utf8'));
const outPath = new URL('../data/hanoi-route-stops.json', import.meta.url);
const seqs = JSON.parse(readFileSync(outPath, 'utf8'));
const byId = new Map(stops.map((r) => [r[0], r]));
const alias = new Map();
for (const r of stops) {
  const m = String(r[5] || '').match(/(?:^|\|)VB:(\d+(?:,\d+)*)$/);
  if (m) for (const x of m[1].split(',')) alias.set(Number(x), r[0]);
}
// coarse grid for nearest lookups (0.0005 deg ~ 55 m)
const cell = (la, ln) => `${Math.round(la / 0.0005)},${Math.round(ln / 0.0005)}`;
const grid = new Map();
for (const r of stops) { const k = cell(r[2], r[3]); (grid.get(k) || grid.set(k, []).get(k)).push(r); }
const metres = (a, b, c, d) => Math.hypot((c - a) * 111320, (d - b) * 111320 * Math.cos((a * Math.PI) / 180));
function nearest(lat, lng) {
  let best = null, bd = 35;
  const [ci, cj] = cell(lat, lng).split(',').map(Number);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++)
    for (const r of grid.get(`${ci + i},${cj + j}`) || []) {
      const d = metres(lat, lng, r[2], r[3]);
      if (d < bd) { bd = d; best = r[0]; }
    }
  return best;
}
const v = new Vinbus({ region: 'hn' });
const ids = [...new Set(routes.map((r) => r.vbId).filter(Boolean))];
let added = 0, mapped = 0, total = 0, failed = 0;
async function one(routeId) {
  let d;
  try { d = await v.routeDetail(routeId, 'hn'); } catch { failed++; return; }
  const byDir = new Map();
  for (const s of d.stations || []) {
    const dir = s.stationDirection ?? 0;
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir).push(s);
  }
  for (const [dir, list] of byDir) {
    list.sort((a, b) => a.stationOrder - b.stationOrder);
    const seq = [];
    for (const s of list) {
      total++;
      const sid = Number(s.stationId);
      let id = byId.has(sid) ? sid : alias.get(sid);
      if (id == null) id = nearest(Number(s.lat), Number(s.lng));
      if (id == null) continue;
      mapped++;
      if (seq[seq.length - 1] !== id) seq.push(id);
    }
    if (seq.length >= 2) { seqs[`vb${routeId}:${dir}`] = seq; added++; }
  }
}
const queue = [...ids];
await Promise.all(Array.from({ length: 5 }, async () => { while (queue.length) await one(queue.shift()); }));
writeFileSync(outPath, JSON.stringify(seqs));
console.log(`routes=${ids.length} failed=${failed} sequences added=${added} stations mapped ${mapped}/${total}`);
