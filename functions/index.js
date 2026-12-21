// Overhead feed proxies. The free feeds either send no CORS headers or are too large to send whole,
// so the page reads them through here.
//   /api/aircraft?lat&lon&nm   -> overheadAircraft
//   /api/trains?lat&lon        -> overheadFeeds   (Amtraker: Amtrak, VIA Rail, Brightline near you)
//   /api/balloons?lat&lon      -> overheadFeeds   (SondeHub radiosondes, landing predictions, launch sites)
//   /api/cams|webcams|alpr|sensors|water|radio?lat&lon&km -> overheadFeeds (traffic cams, Windy webcams, plate readers, weather/air sensors, water gauges, radio + airport frequencies)
//   /api/traffic|fires|hazards|buoys?lat&lon&km -> overheadFeeds (road incidents, wildfires + perimeters, quakes/NWS alerts/storm reports/GDACS, NDBC buoys)
//   /api/presence?id&lat&lon&label[&leave=1] -> overheadFeeds (live viewer count + coarse locations, Firestore db "overhead")
//   /api/safety?lat&lon&km  -> overheadFeeds (911/dispatch calls + reported crimes from supported city open-data portals)
// Served at https://overhead-3d550.web.app/api/* (hosting rewrites) and called cross-origin from peterdykstra.com/up.
import { onRequest } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

initializeApp();
let db = null; // Firestore database "overhead" (closed rules; only this function reads or writes it)
const viewers = () => (db ||= getFirestore('overhead')).collection('viewers');
const presenceStore = {
  put: (id, v) => viewers().doc(id).set(v),
  del: id => viewers().doc(id).delete(),
  async active(since) {
    const snap = await viewers().where('at', '>=', since).get();
    if (Math.random() < 0.05) { // now and then, sweep entries that went quiet
      const old = await viewers().where('at', '<', since - 3600e3).limit(200).get();
      if (!old.empty) { const b = db.batch(); old.docs.forEach(d => b.delete(d.ref)); await b.commit(); }
    }
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  },
};
import { getAircraft, getTrains, getBalloons, getCams, getWebcams, getAlpr, getSensors, getWater, getRadio, getTle, getWildlife, getSafety, getTraffic, getFires, getHazards, getBuoys, presence, ACTIVE_MS } from './feeds.js';

const WINDY_KEY = defineSecret('WINDY_KEY'); // Windy Webcams API key

const ALLOWED = [/^https:\/\/(www\.)?peterdykstra\.com$/, /^https:\/\/overhead-3d550\.(web\.app|firebaseapp\.com)$/, /^http:\/\/localhost(:\d+)?$/];

function preflight(req, res) {
  const origin = req.get('origin');
  if (origin && ALLOWED.some(r => r.test(origin))) { res.set('Access-Control-Allow-Origin', origin); res.set('Vary', 'Origin'); }
  if (req.method === 'OPTIONS') { res.set('Access-Control-Allow-Methods', 'GET'); res.status(204).end(); return true; }
  if (req.method !== 'GET') { res.status(405).end(); return true; }
  return false;
}
function latLon(req, res) {
  const lat = parseFloat(req.query.lat), lon = parseFloat(req.query.lon);
  if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) { res.status(400).json({ error: 'bad lat/lon' }); return null; }
  return { lat, lon };
}
async function send(res, p, sMaxAge) {
  try {
    const body = await p;
    res.set('Cache-Control', `public, max-age=0, s-maxage=${sMaxAge}`); // Hosting CDN absorbs repeat requests
    res.type('application/json').send(body);
  } catch (e) {
    res.set('Cache-Control', 'no-store');
    res.status(502).json({ error: String(e.message || e) });
  }
}

const opts = { region: 'us-central1', memory: '256MiB', maxInstances: 5, concurrency: 40 };

export const overheadAircraft = onRequest(opts, async (req, res) => {
  if (preflight(req, res)) return;
  const p = latLon(req, res); if (!p) return;
  const nm = Math.min(100, Math.max(1, Math.round(parseFloat(req.query.nm) || 15)));
  await send(res, getAircraft(p.lat, p.lon, nm), 3);
});

export const overheadFeeds = onRequest({ ...opts, memory: '1GiB', timeoutSeconds: 90, secrets: [WINDY_KEY] }, async (req, res) => {
  if (preflight(req, res)) return;
  const p = latLon(req, res); if (!p) return;
  if (req.path.endsWith('/presence')) {
    try { res.set('Cache-Control', 'no-store'); return res.json(await presence(req.query, p.lat, p.lon, presenceStore)); }
    catch (e) { return res.status(400).json({ error: String(e.message || e) }); }
  }
  if (req.path.endsWith('/tle')) return send(res, getTle(String(req.query.group)), 3600);
  if (req.path.endsWith('/trains')) return send(res, getTrains(p.lat, p.lon), 30);
  if (req.path.endsWith('/balloons')) return send(res, getBalloons(p.lat, p.lon), 15);
  const km = Math.min(80, Math.max(2, parseFloat(req.query.km) || 40));
  if (req.path.endsWith('/webcams')) return send(res, getWebcams(p.lat, p.lon, km), 600);
  if (req.path.endsWith('/cams')) return send(res, getCams(p.lat, p.lon, km), 600);
  if (req.path.endsWith('/alpr')) return send(res, getAlpr(p.lat, p.lon, km), 3600);
  if (req.path.endsWith('/radio')) return send(res, getRadio(p.lat, p.lon, km), 1800);
  if (req.path.endsWith('/sensors')) return send(res, getSensors(p.lat, p.lon, km), 60);
  if (req.path.endsWith('/traffic')) return send(res, getTraffic(p.lat, p.lon, km), 60);
  if (req.path.endsWith('/fires')) return send(res, getFires(p.lat, p.lon, km), 600);
  if (req.path.endsWith('/hazards')) return send(res, getHazards(p.lat, p.lon, km), 120);
  if (req.path.endsWith('/buoys')) return send(res, getBuoys(p.lat, p.lon, km), 300);
  if (req.path.endsWith('/safety')) return send(res, getSafety(p.lat, p.lon, km), 180);
  if (req.path.endsWith('/wildlife')) return send(res, getWildlife(p.lat, p.lon, km), 600);
  if (req.path.endsWith('/water')) return send(res, getWater(p.lat, p.lon, km), 120);
  res.status(404).json({ error: 'unknown feed' });
});
