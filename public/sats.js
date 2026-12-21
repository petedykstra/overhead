// Overhead — satellite engine. Orbital elements from CelesTrak, positions computed in the browser
// with SGP4 (satellite.js). Exposes window.SatLayer for app.js.
import { json2satrec, twoline2satrec } from './vendor/satellite-js/io.js';
import { propagate, gstime } from './vendor/satellite-js/propagation.js';
import { eciToGeodetic, eciToEcf, ecfToLookAngles } from './vendor/satellite-js/transforms.js';
import { sunPos } from './vendor/satellite-js/sun.js';
import { shadowFraction } from './vendor/satellite-js/shadow.js';
import { jday } from './vendor/satellite-js/ext.js';

const RAD = Math.PI / 180, DEG = 180 / Math.PI, KM_PER_AU = 149597870.7;
// "stations" = crewed stations and visiting craft; "visual" = the ~150 brightest objects (naked-eye candidates);
// "active" = every active satellite (~17,000, most of them Starlink). The two small groups load first so the
// layer appears quickly; the full catalog follows and is merged in.
const SMALL_GROUPS = ['stations', 'visual'];
const TLE_TTL_MS = 6 * 3600e3;          // small groups, kept in localStorage
const ACTIVE_TTL_MS = 12 * 3600e3;      // the full catalog (~7 MB), kept in the Cache API
// CelesTrak refuses a second download of a group from one address within its 2-hour update cycle (HTTP 403),
// so a cached copy is always preferred, and a stale one is used when the download is refused.
const ACTIVE_URL = 'https://celestrak.org/NORAD/elements/gp.php?GROUP=active&FORMAT=json';

const store = {
  get(k) { try { return JSON.parse(localStorage.getItem('oh:' + k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem('oh:' + k, JSON.stringify(v)); } catch {} },
};

let sats = []; // { id, norad, name, objectId, rec, period, incl, group, cat }
let loadedAt = 0, fullState = 'idle', fullError = '';
const byNorad = new Map();

// CelesTrak first; when it's down or slow, the app's own /api/tle (orbits from a mirror), then any stale copy.
async function fetchGroup(group) {
  const cached = store.get('tle:' + group);
  const fromCache = () => { if (!source || cached.src === 'CelesTrak') source = cached.src || 'CelesTrak'; return cached.d; };
  if (cached && Date.now() - cached.t < TLE_TTL_MS) return fromCache();
  const tries = [
    async () => {
      const r = await fetch(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${group}&FORMAT=json`, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error(r.status);
      const d = await r.json();
      if (!Array.isArray(d) || !d.length) throw new Error('bad data');
      source = 'CelesTrak';
      return [d, 'CelesTrak'];
    },
    async () => {
      const base = window.OVERHEAD_API || '';
      const r = await fetch(`${base}/api/tle?group=${group}&lat=0&lon=0${base ? '&via=' + encodeURIComponent(location.hostname) : ''}`, { signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error(r.status);
      const d = (await r.json()).tles;
      if (!Array.isArray(d) || !d.length) throw new Error('bad data');
      if (source !== 'CelesTrak') source = 'public TLE mirror';
      return [d, 'public TLE mirror'];
    },
  ];
  for (const t of tries) {
    try { const [d, src] = await t(); store.set('tle:' + group, { t: Date.now(), d, src }); return d; } catch {}
  }
  if (cached) return fromCache(); // stale elements are still good for days
  throw new Error('orbits unavailable');
}
let source = '';
async function fetchActive() {
  const box = 'caches' in self ? await caches.open('overhead-tle').catch(() => null) : null;
  const hit = box && await box.match(ACTIVE_URL).catch(() => null);
  const age = hit ? Date.now() - +(hit.headers.get('x-saved') || 0) : Infinity;
  if (hit && age < ACTIVE_TTL_MS) return hit.json();
  try {
    const r = await fetch(ACTIVE_URL, { signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw new Error(r.status === 403 ? 'CelesTrak allows one full download every 2 hours' : 'HTTP ' + r.status);
    const text = await r.text();
    const d = JSON.parse(text);
    if (!Array.isArray(d) || !d.length) throw new Error('bad data');
    box?.put(ACTIVE_URL, new Response(text, { headers: { 'content-type': 'application/json', 'x-saved': String(Date.now()) } })).catch(() => {});
    return d;
  } catch (e) {
    if (hit) return hit.json();
    throw e;
  }
}

// Rough category from the group and the object's name, for the satellite filter.
const CAT_RULES = [
  ['starlink', /^STARLINK/],
  ['oneweb', /^ONEWEB/],
  ['nav', /NAVSTAR|^GPS |GLONASS|COSMOS 2[45]\d\d \(GLONASS|GALILEO|GSAT0|BEIDOU|^QZS|IRNSS|NAVIC/],
  ['weather', /^NOAA|^GOES|METEOR|METOP|FENGYUN|^FY-|HIMAWARI|^DMSP|SUOMI NPP|JPSS|^MTG|METEOSAT|ELEKTRO|^GK-?2A|INSAT-3D/],
];
function category(o, group) {
  if (group === 'stations') return 'station';
  for (const [c, re] of CAT_RULES) if (re.test(o.OBJECT_NAME)) return c;
  return group === 'visual' ? 'bright' : 'other';
}
function add(list, group) {
  let n = 0;
  for (let o of list) {
    if (o.l1) { // two-line elements (from the fallback); make it look like CelesTrak's JSON for the rest
      const rec = twoline2satrec(o.l1, o.l2);
      o = { NORAD_CAT_ID: o.norad, OBJECT_NAME: o.name, OBJECT_ID: '', MEAN_MOTION: rec.no * 1440 / (2 * Math.PI), INCLINATION: rec.inclo * DEG, _rec: rec };
    }
    const prev = byNorad.get(o.NORAD_CAT_ID);
    if (prev) continue; // stations and visual load first, so they keep their group
    try {
      const rec = o._rec || json2satrec(o);
      if (rec.error) continue;
      const s = { id: 'sat:' + o.NORAD_CAT_ID, norad: o.NORAD_CAT_ID, name: o.OBJECT_NAME, objectId: o.OBJECT_ID, rec,
        period: 1440 / o.MEAN_MOTION, incl: o.INCLINATION, group, bright: group === 'visual', cat: category(o, group) };
      byNorad.set(o.NORAD_CAT_ID, s); sats.push(s); n++;
    } catch {}
  }
  return n;
}

async function load() {
  const lists = await Promise.all(SMALL_GROUPS.map(g => fetchGroup(g).then(d => [g, d]).catch(() => [g, []])));
  for (const [group, list] of lists) add(list, group);
  loadedAt = Date.now();
  if (!sats.length) throw new Error('No satellite data');
  return sats.length;
}
let fullDone = null;
function loadFull() { // the ~17,000 active satellites: only when a filter needs more than the bright ones
  if (!fullDone) fullState = 'pending';
  fullDone ||= fetchActive().then(list => {
    add(list, 'active');
    fullState = 'ok'; loadedAt = Date.now();
    window.dispatchEvent(new Event('satlayer-updated'));
  }).catch(e => {
    fullState = 'error'; fullError = String(e.message || e);
    window.dispatchEvent(new Event('satlayer-updated'));
    setTimeout(() => { fullDone = null; fullState = 'pending'; loadFull(); }, 30 * 60e3); // try again later
  });
  return fullDone;
}

const observer = me => ({ latitude: me.lat * RAD, longitude: me.lon * RAD, height: (me.altM || 0) / 1000 });

// Full state of one satellite as seen from `me` at `date`.
function look(sat, me, date, withExtras = true) {
  const pv = propagate(sat.rec, date);
  if (!pv || !pv.position || isNaN(pv.position.x)) return null;
  const g = gstime(date);
  const la = ecfToLookAngles(observer(me), eciToEcf(pv.position, g));
  const out = { az: la.azimuth * DEG % 360, el: la.elevation * DEG, rangeKm: la.rangeSat };
  if (!withExtras) return out;
  const geo = eciToGeodetic(pv.position, g);
  const v = pv.velocity;
  out.altKm = geo.height;
  out.lat = geo.latitude * DEG;
  out.lon = geo.longitude * DEG;
  out.speedKms = Math.hypot(v.x, v.y, v.z);
  out.sunlit = shadowFraction(sunPos(jday(date)).rsun, pv.position) < 0.5;
  return out;
}

// Every satellite currently at or above `minEl` degrees.
function scan(me, date, minEl, keep) {
  const res = [];
  for (const s of sats) {
    if (keep && !keep(s)) continue;
    const l = look(s, me, date, false);
    if (l && l.el >= minEl) res.push(s);
  }
  return res;
}

// Point on the ground directly below the satellite.
function ground(sat, date) {
  const pv = propagate(sat.rec, date);
  if (!pv || !pv.position || isNaN(pv.position.x)) return null;
  const geo = eciToGeodetic(pv.position, gstime(date));
  return { lat: geo.latitude * DEG, lon: ((geo.longitude * DEG + 540) % 360) - 180, altKm: geo.height };
}
// Every satellite whose ground point is within `km` of `me` (great-circle).
function scanOver(me, date, km, keep) {
  const res = [], la = me.lat * Math.PI / 180, c = Math.cos(km / 6371.0088);
  for (const s of sats) {
    if (keep && !keep(s)) continue;
    const gp = ground(s, date); if (!gp) continue;
    const lb = gp.lat * Math.PI / 180, dl = (gp.lon - me.lon) * Math.PI / 180;
    if (Math.sin(la) * Math.sin(lb) + Math.cos(la) * Math.cos(lb) * Math.cos(dl) >= c) res.push(s);
  }
  return res;
}
// Ground track from `fromS` to `toS` seconds around `date`.
function groundPath(sat, date, fromS = -60, toS = 300, stepS = 10) {
  const pts = [];
  for (let t = fromS; t <= toS; t += stepS) { const gp = ground(sat, new Date(date.getTime() + t * 1000)); if (gp) pts.push(gp); }
  return pts;
}

// Sky path (az/el) from `fromS` to `toS` seconds around `date`, for drawing the pass.
function path(sat, me, date, fromS = -60, toS = 300, stepS = 15) {
  const pts = [];
  for (let t = fromS; t <= toS; t += stepS) {
    const l = look(sat, me, new Date(date.getTime() + t * 1000), false);
    if (l) pts.push({ t, az: l.az, el: l.el });
  }
  return pts;
}

// Elevation of the Sun at the observer, degrees (for "visible to the naked eye" = sky dark + satellite sunlit).
function sunElevation(me, date) {
  const r = sunPos(jday(date)).rsun;
  const eci = { x: r.x * KM_PER_AU, y: r.y * KM_PER_AU, z: r.z * KM_PER_AU };
  return ecfToLookAngles(observer(me), eciToEcf(eci, gstime(date))).elevation * DEG;
}

// Direction the ground track is heading (degrees from north).
function groundTrack(sat, date) {
  const a = propagate(sat.rec, date), b = propagate(sat.rec, new Date(date.getTime() + 10000));
  if (!a?.position || !b?.position) return null;
  const ga = eciToGeodetic(a.position, gstime(date)), gb = eciToGeodetic(b.position, gstime(new Date(date.getTime() + 10000)));
  const y = Math.sin(gb.longitude - ga.longitude) * Math.cos(gb.latitude);
  const x = Math.cos(ga.latitude) * Math.sin(gb.latitude) - Math.sin(ga.latitude) * Math.cos(gb.latitude) * Math.cos(gb.longitude - ga.longitude);
  return (Math.atan2(y, x) * DEG + 360) % 360;
}

window.SatLayer = { load, loadFull, look, scan, scanOver, ground, groundPath, path, sunElevation, groundTrack, get count() { return sats.length; }, get loadedAt() { return loadedAt; },
  get fullState() { return fullState; }, get fullError() { return fullError; }, get source() { return source; } };
window.dispatchEvent(new Event('satlayer-ready'));
