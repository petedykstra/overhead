// Overhead — tiny zero-dependency dev server.
// Serves ./public and the same /api/* feeds as the Firebase functions (shared code in functions/feeds.js).
//   GET /api/aircraft?lat=..&lon=..&nm=..   GET /api/trains?lat=..&lon=..   GET /api/balloons?lat=..&lon=..
// Run: node server.js   (PORT env var optional, default 5250)

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 5250;
const ROOT = path.join(__dirname, 'public');
const feeds = import('./functions/feeds.js');

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };

function json(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname.startsWith('/api/')) {
    const lat = parseFloat(u.searchParams.get('lat')), lon = parseFloat(u.searchParams.get('lon'));
    if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return json(res, 400, { error: 'bad lat/lon' });
    const f = await feeds;
    try {
      if (u.pathname === '/api/aircraft') {
        const nm = Math.min(100, Math.max(1, Math.round(parseFloat(u.searchParams.get('nm')) || 15)));
        return json(res, 200, await f.getAircraft(lat, lon, nm));
      }
      if (u.pathname === '/api/presence') return json(res, 200, await f.presence(Object.fromEntries(u.searchParams), lat, lon));
      if (u.pathname === '/api/tle') return json(res, 200, await f.getTle(u.searchParams.get('group')));
      if (u.pathname === '/api/trains') return json(res, 200, await f.getTrains(lat, lon));
      if (u.pathname === '/api/balloons') return json(res, 200, await f.getBalloons(lat, lon));
      const km = Math.min(80, Math.max(2, parseFloat(u.searchParams.get('km')) || 40));
      if (u.pathname === '/api/webcams') return json(res, 200, await f.getWebcams(lat, lon, km));
      if (u.pathname === '/api/cams') return json(res, 200, await f.getCams(lat, lon, km));
      if (u.pathname === '/api/alpr') return json(res, 200, await f.getAlpr(lat, lon, km));
      if (u.pathname === '/api/radio') return json(res, 200, await f.getRadio(lat, lon, km));
      if (u.pathname === '/api/sensors') return json(res, 200, await f.getSensors(lat, lon, km));
      for (const [path, fn] of [['traffic', 'getTraffic'], ['fires', 'getFires'], ['hazards', 'getHazards'], ['buoys', 'getBuoys']])
        if (u.pathname === '/api/' + path) return json(res, 200, await f[fn](lat, lon, km));
      if (u.pathname === '/api/safety') return json(res, 200, await f.getSafety(lat, lon, km));
      if (u.pathname === '/api/wildlife') return json(res, 200, await f.getWildlife(lat, lon, km));
      if (u.pathname === '/api/water') return json(res, 200, await f.getWater(lat, lon, km));
      return json(res, 404, { error: 'unknown feed' });
    } catch (e) {
      return json(res, 502, { error: String(e.message || e) });
    }
  }

  let p = decodeURIComponent(u.pathname);
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(ROOT, p));
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
}).listen(PORT, () => console.log(`Overhead running at http://localhost:${PORT}`));
