#!/usr/bin/env node
// Fits the HCMC ETA bias-correction table from one or more eta-log.jsonl files.
//   node scripts/eta-fit-bias.mjs a.jsonl [b.jsonl ...] [--out data/hcmc-eta-bias.json] [--src vb]
// Same track/actual-arrival derivation as eta-backtest.mjs. For each *predicted* horizon band we take the
// ratio r that minimises the median absolute error |r*pred - actual| (grid 0.80-1.60), shrunk toward 1 by n/(n+20), clamped to [0.8, 1.4]. Per-route entries
// need n >= 30 samples from >= 12 distinct tracks in that band, otherwise the route falls back to the all-routes curve.
import { readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const files = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
const out = opt('--out', 'data/hcmc-eta-bias.json');
const srcSel = opt('--src', 'vb');
const BANDS = [[30, 120], [120, 300], [300, 600], [600, 1080]];
const rows = files.flatMap((f) => readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
const normPlate = (p) => String(p || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
const rawTracks = new Map();
for (const r of rows) {
  if (r.src !== srcSel) continue;
  const k = [r.stop, r.route, r.dir, normPlate(r.plate)].join('|');
  if (!rawTracks.has(k)) rawTracks.set(k, []);
  rawTracks.get(k).push(r);
}
const trips = [];
for (const obs of rawTracks.values()) {
  obs.sort((a, b) => a.ts - b.ts);
  let cur = [obs[0]];
  for (let i = 1; i < obs.length; i++) {
    const prev = obs[i - 1], o = obs[i];
    if ((o.ts - prev.ts) > 600000 || (prev.sec <= 60 && o.sec > 300)) { trips.push(cur); cur = [o]; }
    else cur.push(o);
  }
  trips.push(cur);
}
const samples = []; // {route, trk, pred, ratio}
const arrivedTracks = new Set();
for (const obs of trips) {
  const last = obs[obs.length - 1];
  if (last.m > 150 && last.sec > 45) continue;
  arrivedTracks.add(obs);
  const arrive = last.ts + Math.min(last.sec, 25) * 1000;
  let lastTs = 0;
  for (const o of obs) {
    if (o.ts - lastTs < 15000) continue; lastTs = o.ts;
    const actual = (arrive - o.ts) / 1000;
    if (actual < 10 || o.sec < 30) continue;
    const ictMin = (((Math.floor(o.ts / 60000) + 420) % 1440) + 1440) % 1440;
    const isOffPeak = ictMin >= 1200 || ictMin < 390; // 20:00 - 06:30 ICT
    samples.push({ route: o.route, trk: obs, pred: o.sec, ratio: actual / o.sec, isOffPeak });
  }
}
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
// Optimal for absolute error, not just the median ratio (the two differ when error spread grows with horizon).
const bestRatio = (g) => { let best = 1, bm = Infinity; for (let r = 0.8; r <= 1.6001; r += 0.02) { const m = med(g.map((x) => Math.abs(r * x.pred - x.pred * x.ratio))); if (m < bm) { bm = m; best = r; } } return best; };
const shrink = (r, n) => Math.min(1.4, Math.max(0.8, 1 + (r - 1) * (n / (n + 20))));
const curve = (list, minN, minTracks = 0) => {
  const pts = [];
  for (const [a, b] of BANDS) {
    const g = list.filter((s) => s.pred >= a && s.pred < b);
    if (g.length < minN || new Set(g.map((s) => s.trk)).size < minTracks) { pts.push(null); continue; }
    pts.push({ sec: Math.round(med(g.map((s) => s.pred))), ratio: +shrink(bestRatio(g), g.length).toFixed(3), n: g.length });
  }
  return pts;
};
const all = curve(samples, 30);
const peak = curve(samples.filter((s) => !s.isOffPeak), 30, 12);
const offPeak = curve(samples.filter((s) => s.isOffPeak), 30, 12);
const routes = {};
const byRoute = new Map();
for (const s of samples) { if (!byRoute.has(s.route)) byRoute.set(s.route, []); byRoute.get(s.route).push(s); }
for (const [r, list] of byRoute) {
  const c = curve(list, 30, 12); // per-route needs >= 12 distinct tracks (samples within a track are correlated)
  if (c.some(Boolean)) routes[r] = c;
}
const payload = { version: 1, fitted: new Date().toISOString().slice(0, 10), samples: samples.length, tracks: arrivedTracks.size, all };
if (peak.filter(Boolean).length >= 2) payload.peak = peak;
if (offPeak.filter(Boolean).length >= 2) payload.offPeak = offPeak;
payload.routes = routes;
writeFileSync(out, JSON.stringify(payload) + '\n');
console.log(`samples=${samples.length} tracks=${arrivedTracks.size}`);
console.log('all:', JSON.stringify(all));
if (payload.peak) console.log('peak:', JSON.stringify(payload.peak));
if (payload.offPeak) console.log('offPeak:', JSON.stringify(payload.offPeak));
console.log('routes with own curve:', Object.keys(routes).join(',') || '(none)');
