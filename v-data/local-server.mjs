#!/usr/bin/env node
// Run the same handler as worker.mjs on localhost for testing / LAN use.
//   node v-data/local-server.mjs            -> http://localhost:8787
//   PORT=9000 PROXY_TOKEN=secret node v-data/local-server.mjs

import http from 'node:http';
import worker from './worker.mjs';

const port = Number(process.env.PORT || 8787);
const env = { PROXY_TOKEN: process.env.PROXY_TOKEN || '' };

const server = http.createServer(async (req, res) => {
  try {
    const url = `http://localhost:${port}${req.url}`;
    const request = new Request(url, { method: req.method, headers: req.headers });
    const response = await worker.fetch(request, env, {});
    res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: String(err?.message || err) }));
  }
});

server.listen(port, () => {
  console.log(`vnbus-proxy listening on http://localhost:${port}`);
  console.log(`  curl 'http://localhost:${port}/health'`);
  console.log(`  curl 'http://localhost:${port}/arrivals?stationId=160705'`);
});
