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
const tracks = new Map();
for (const r of rows) {
  if (r.src !== srcSel) continue;
  const k = [r.stop, r.route, r.dir, r.plate].join('|');
  if (!tracks.has(k)) tracks.set(k, []);
  tracks.get(k).push(r);
}
const samples = []; // {route, pred, ratio}
for (const obs of tracks.values()) {
  obs.sort((a, b) => a.ts - b.ts);
  const last = obs[obs.length - 1];
  if (last.m > 150 && last.sec > 45) continue;
  const arrive = last.ts + Math.min(last.sec, 25) * 1000;
  let lastTs = 0;
  for (const o of obs) {
    if (o.ts - lastTs < 15000) continue; lastTs = o.ts;
    const actual = (arrive - o.ts) / 1000;
    if (actual < 10 || o.sec < 30) continue;
    samples.push({ route: o.route, trk: obs, pred: o.sec, ratio: actual / o.sec });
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
const routes = {};
const byRoute = new Map();
for (const s of samples) { if (!byRoute.has(s.route)) byRoute.set(s.route, []); byRoute.get(s.route).push(s); }
for (const [r, list] of byRoute) {
  const c = curve(list, 30, 12); // per-route needs >= 12 distinct tracks (samples within a track are correlated)
  if (c.some(Boolean)) routes[r] = c;
}
writeFileSync(out, JSON.stringify({ version: 1, fitted: new Date().toISOString().slice(0, 10), samples: samples.length, tracks: tracks.size, all, routes }) + '\n');
console.log(`samples=${samples.length} tracks=${tracks.size}`);
console.log('all:', JSON.stringify(all));
console.log('routes with own curve:', Object.keys(routes).join(',') || '(none)');
