// Overhead data feeds, shared by the Firebase functions (index.js) and the local dev server (../server.js).
// Each getter returns a JSON string, cached briefly in memory.

const UA = 'Overhead/1.0 (personal live sky viewer)';
const R_KM = 6371.0088;
const rad = d => d * Math.PI / 180;
export function distKm(aLat, aLon, bLat, bLon) {
  const dLat = rad(bLat - aLat), dLon = rad(bLon - aLon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

const cache = new Map();
async function cached(key, ms, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ms) return hit.v;
  if (hit?.p) return hit.p; // a fetch for this key is already in flight
  const p = fn().then(v => { cache.set(key, { t: Date.now(), v }); return v; })
    .catch(e => { cache.delete(key); if (hit) return hit.v; throw e; });
  cache.set(key, { ...(hit || { t: 0 }), p });
  if (cache.size > 300) cache.delete(cache.keys().next().value);
  return p;
}
async function getJSON(url, timeout = 10000) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(timeout) });
  if (!r.ok) throw new Error(`${new URL(url).host} HTTP ${r.status}`);
  return r.json();
}

// ——— Aircraft (adsb.fi, fallback adsb.lol) ———
const AC_FEEDS = [
  { name: 'adsb.fi', url: (la, lo, nm) => `https://opendata.adsb.fi/api/v2/lat/${la}/lon/${lo}/dist/${nm}`, list: j => j.aircraft },
  { name: 'adsb.lol', url: (la, lo, nm) => `https://api.adsb.lol/v2/point/${la}/${lo}/${nm}`, list: j => j.ac },
];
export function getAircraft(lat, lon, nm) {
  return cached(`ac:${lat.toFixed(3)},${lon.toFixed(3)},${nm}`, 2500, async () => {
    let lastErr;
    for (const feed of AC_FEEDS) {
      try {
        const j = await getJSON(feed.url(lat.toFixed(4), lon.toFixed(4), nm), 8000);
        return JSON.stringify({ now: Date.now(), source: feed.name, ac: feed.list(j) || [] });
      } catch (e) { lastErr = e; }
    }
    throw lastErr;
  });
}

// ——— Trains (Amtraker: Amtrak, VIA Rail, Brightline) ———
const COMPASS = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315 };
const allTrains = () => cached('amtraker', 60000, () => getJSON('https://api-v3.amtraker.com/v3/trains', 20000));

export async function getTrains(lat, lon, maxKm = 600) {
  const all = await allTrains();
  const out = [];
  for (const list of Object.values(all)) for (const t of list) {
    if (typeof t.lat !== 'number' || typeof t.lon !== 'number' || t.trainState !== 'Active') continue;
    const km = distKm(lat, lon, t.lat, t.lon);
    if (km > maxKm) continue;
    const st = t.stations || [];
    const nextIdx = st.findIndex(s => s.status === 'Enroute' || s.status === 'Station');
    const next = st[nextIdx];
    const prev = nextIdx > 0 ? st[nextIdx - 1] : null;
    const delayMin = next?.arr && next?.schArr ? Math.round((new Date(next.arr) - new Date(next.schArr)) / 60000) : null;
    out.push({
      id: t.trainID, km, provider: t.provider, route: t.routeName, num: t.trainNum, lat: t.lat, lon: t.lon,
      heading: COMPASS[t.heading] ?? null, headingTxt: t.heading, mph: t.velocity ?? null, color: t.iconColor,
      from: { code: t.origCode, name: t.origName }, to: { code: t.destCode, name: t.destName },
      next: next ? { code: next.code, name: next.name, arr: next.arr || next.dep, status: next.status, platform: next.platform || '' } : null,
      prev: prev ? { code: prev.code, name: prev.name, dep: prev.dep || prev.arr } : null,
      delayMin, status: (t.statusMsg || '').trim(), updated: t.lastValTS, stops: st.length, stopIdx: nextIdx,
    });
  }
  out.sort((a, b) => a.km - b.km);
  return JSON.stringify({ now: Date.now(), source: 'Amtraker', trains: out.slice(0, 40) });
}

// ——— Weather balloons (SondeHub: radiosondes, landing predictions, launch sites) ———
const sites = () => cached('sondesites', 24 * 3600e3, () => getJSON('https://api.v2.sondehub.org/sites', 20000));

export function getBalloons(lat, lon, maxKm = 600) {
  const key = `sondes:${lat.toFixed(1)},${lon.toFixed(1)}`;
  return cached(key, 15000, async () => {
    const raw = await getJSON(`https://api.v2.sondehub.org/sondes?lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}&distance=${Math.round(maxKm * 1000)}&last=10800`, 15000);
    const now = Date.now();
    const balloons = Object.values(raw || {}).map(s => ({
      id: s.serial, type: s.subtype || s.type, maker: s.manufacturer, lat: s.lat, lon: s.lon, alt: s.alt,
      vv: s.vel_v ?? null, vh: s.vel_h ?? null, heading: s.heading ?? null, temp: s.temp ?? null, humidity: s.humidity ?? null,
      pressure: s.pressure ?? null, time: s.datetime, freq: s.frequency ?? s.tx_frequency ?? null, km: distKm(lat, lon, s.lat, s.lon),
      heard: s.uploader_callsign || null,
    })).filter(b => typeof b.lat === 'number' && now - new Date(b.time) < 3 * 3600e3).sort((a, b) => a.km - b.km).slice(0, 25);

    // Landing predictions for balloons still flying (one request for all of them).
    const flying = balloons.filter(b => now - new Date(b.time) < 20 * 60e3 && b.alt > 500);
    if (flying.length) {
      try {
        const preds = await getJSON(`https://api.v2.sondehub.org/predictions?vehicles=${flying.map(b => encodeURIComponent(b.id)).join(',')}`, 12000);
        for (const p of preds || []) {
          const b = balloons.find(x => x.id === p.vehicle); if (!b) continue;
          let path = []; try { path = JSON.parse(p.data || '[]'); } catch {}
          const land = path[path.length - 1];
          b.pred = { burstAlt: p.burst_altitude ?? null, descending: !!p.descending, landLat: land?.lat ?? null, landLon: land?.lon ?? null,
            landTime: land?.time ? new Date(land.time * 1000).toISOString() : null };
        }
      } catch {}
    }

    // Nearest launch sites and their schedules.
    let near = [];
    try {
      const all = await sites();
      near = Object.values(all).filter(s => Array.isArray(s.position)).map(s => ({
        id: s.station, name: (s.station_name || '').replace(/\s*\(.*\)\s*$/, ''), lat: s.position[1], lon: s.position[0],
        times: s.times || [], burstAlt: s.burst_altitude ?? null, km: distKm(lat, lon, s.position[1], s.position[0]),
      })).sort((a, b) => a.km - b.km).slice(0, 3);
    } catch {}
    return JSON.stringify({ now, source: 'SondeHub', balloons, sites: near });
  });
}

// ——— Traffic cameras (NYC DOT, Caltrans) ———
// Each source is a full list cached for an hour; the page refreshes the camera images itself.
const CAM_SOURCES = [
  {
    name: 'NYC DOT', box: [40.45, -74.3, 40.95, -73.65],
    load: async () => (await getJSON('https://webcams.nyctmc.org/api/cameras', 20000))
      .filter(c => c.isOnline === 'true' || c.isOnline === true)
      .map(c => ({ id: 'nyc-' + c.id, name: c.name, area: c.area, lat: +c.latitude, lon: +c.longitude, img: c.imageUrl, every: 2 })),
  },
  ...Array.from({ length: 12 }, (_, i) => {
    const d = i + 1, dd = String(d).padStart(2, '0');
    return {
      name: 'Caltrans', box: [32.4, -124.5, 42.1, -114.1],
      load: async () => ((await getJSON(`https://cwwp2.dot.ca.gov/data/d${d}/cctv/cctvStatusD${dd}.json`, 30000)).data || [])
        .map(x => x.cctv).filter(c => c?.inService === 'true' && c.imageData?.static?.currentImageURL)
        .map(c => ({
          id: `ct${d}-${c.index}`, name: c.location.locationName.replace(/^\S+\s+--\s+/, ''),
          area: [c.location.nearbyPlace, c.location.county && c.location.county + ' County'].filter(Boolean).join(', '),
          lat: +c.location.latitude, lon: +c.location.longitude, road: c.location.route, dir: c.location.direction,
          img: c.imageData.static.currentImageURL, video: c.imageData.streamingVideoURL || null,
          every: Math.max(1, +c.imageData.static.currentImageUpdateFrequency || 5),
        })),
    };
  }),
];
const inBox = (lat, lon, [s, w, n, e], padDeg = 0.6) => lat >= s - padDeg && lat <= n + padDeg && lon >= w - padDeg && lon <= e + padDeg;

export async function getCams(lat, lon, maxKm = 40) {
  const lists = await Promise.all(CAM_SOURCES.map((s, i) => !inBox(lat, lon, s.box) ? [] :
    cached('cams:' + i, 3600e3, s.load).then(l => l.map(c => ({ ...c, src: s.name }))).catch(() => [])));
  const cams = [];
  for (const l of lists) for (const c of l) {
    if (!isFinite(c.lat) || !isFinite(c.lon)) continue;
    const km = distKm(lat, lon, c.lat, c.lon);
    if (km <= maxKm) cams.push({ ...c, km: Math.round(km * 100) / 100 });
  }
  cams.sort((a, b) => a.km - b.km);
  const max = 1200;
  return JSON.stringify({ now: Date.now(), cams: cams.slice(0, max), capped: cams.length > max, sources: ['NYC DOT', 'Caltrans'] });
}

// ——— Webcams (Windy Webcams API v3; key in the WINDY_KEY secret / env var) ———
// Windy pages 50 at a time; the area is cached for 10 minutes on a ~5 km grid.
export async function getWebcams(lat, lon, maxKm = 40) {
  const key = process.env.WINDY_KEY;
  if (!key) throw new Error('Webcams need a Windy key');
  const km = Math.min(250, Math.ceil(maxKm));
  const glat = Math.round(lat * 20) / 20, glon = Math.round(lon * 20) / 20;
  const list = await cached(`windy:${glat},${glon},${km}`, 600e3, async () => {
    const out = [];
    for (let offset = 0; offset < 300; offset += 50) {
      const url = `https://api.windy.com/webcams/api/v3/webcams?nearby=${glat},${glon},${km}&limit=50&offset=${offset}&include=images,location,player,urls`;
      const r = await fetch(url, { headers: { 'x-windy-api-key': key, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error(`Windy HTTP ${r.status}`);
      const j = await r.json();
      out.push(...(j.webcams || []));
      if (out.length >= (j.total || 0) || !(j.webcams || []).length) break;
    }
    return out.filter(w => w.status === 'active' && w.location && w.images?.current).map(w => {
      const L = w.location, parts = w.title.split(/\s*[:›]\s*/);
      return {
        id: 'w' + w.webcamId, name: parts.length > 1 ? parts.slice(1).join(' · ') : w.title, place: parts.length > 1 ? parts[0] : '',
        area: [L.city, L.region_code?.replace(/^US\./, '') || L.region].filter(Boolean).join(', '),
        lat: L.latitude, lon: L.longitude, img: w.images.current.preview, thumb: w.images.current.thumbnail,
        daylight: w.images.daylight?.preview || null, player: w.player?.day || null,
        link: w.urls?.detail || `https://windy.com/webcams/${w.webcamId}`, provider: w.urls?.provider || null,
        updated: Date.parse(w.lastUpdatedOn) || null, views: w.viewCount || 0, src: 'Windy',
      };
    });
  });
  const cams = [];
  for (const c of list) {
    const d = distKm(lat, lon, c.lat, c.lon);
    if (d <= maxKm) cams.push({ ...c, km: Math.round(d * 100) / 100 });
  }
  cams.sort((a, b) => a.km - b.km);
  return JSON.stringify({ now: Date.now(), cams, capped: list.length >= 300, sources: ['Windy'] });
}

// ——— License-plate readers (DeFlock, from OpenStreetMap) ———
// DeFlock publishes OSM's ALPR nodes as 20° tiles. Readers within 40 m of each other (one per lane) become one site.
const alprTile = key => cached('alpr:' + key, 6 * 3600e3, () => getJSON(`https://cdn.deflock.me/regions/${key}.json`, 30000));
export async function getAlpr(lat, lon, maxKm = 40) {
  const dLat = maxKm / 111, dLon = maxKm / (111 * Math.max(0.2, Math.cos(rad(lat))));
  const keys = new Set();
  for (const a of [lat - dLat, lat + dLat]) for (const o of [lon - dLon, lon + dLon])
    keys.add(`${Math.floor(a / 20) * 20}/${Math.floor(o / 20) * 20}`);
  const tiles = await Promise.all([...keys].map(k => alprTile(k).catch(e => (e.message.includes('404') ? [] : Promise.reject(e)))));
  const near = [];
  for (const t of tiles) for (const n of t) {
    const km = distKm(lat, lon, n.lat, n.lon);
    if (km <= maxKm) near.push({ ...n, km });
  }
  near.sort((a, b) => a.km - b.km);
  const sites = [];
  let capped = false;
  for (const n of near) {
    const tg = n.tags || {};
    const dir = String(tg.direction ?? tg['camera:direction'] ?? '').split(/[;,]/).map(parseFloat).filter(isFinite);
    const s = sites.find(x => Math.abs(x.lat - n.lat) < 0.0004 && Math.abs(x.lon - n.lon) < 0.0005 && distKm(x.lat, x.lon, n.lat, n.lon) < 0.04);
    if (s) { s.count++; for (const d of dir) if (!s.dirs.includes(d)) s.dirs.push(d); if (!s.photo && tg.wikimedia_commons) s.photo = tg.wikimedia_commons; continue; }
    if (sites.length >= 2500) { capped = true; continue; }
    sites.push({
      id: String(n.id), lat: n.lat, lon: n.lon, km: Math.round(n.km * 100) / 100, count: 1, dirs: dir,
      maker: tg.manufacturer || tg['surveillance:manufacturer'] || tg.brand || null, operator: tg.operator || null,
      photo: tg.wikimedia_commons || null,
    });
  }
  return JSON.stringify({ now: Date.now(), source: 'DeFlock / OpenStreetMap', total: near.length, capped, sites });
}

// ——— Public sensors: weather stations (METAR), river gauges (USGS), tides (NOAA), air quality (Sensor.Community) ———
const iso = s => s && !isNaN(new Date(s)) ? new Date(s).toISOString() : null;
async function weatherStations(lat, lon, km) {
  const d = Math.min(3, km / 111 + 0.1), e = d / Math.max(0.2, Math.cos(rad(lat)));
  const j = await getJSON(`https://aviationweather.gov/api/data/metar?bbox=${(lat - d).toFixed(2)},${(lon - e).toFixed(2)},${(lat + d).toFixed(2)},${(lon + e).toFixed(2)}&format=json`);
  return (j || []).map(m => ({
    id: 'wx-' + m.icaoId, kind: 'weather', name: (m.name || m.icaoId).replace(/, US$/, ''), code: m.icaoId, lat: m.lat, lon: m.lon,
    updated: iso(m.reportTime) || (m.obsTime ? new Date(m.obsTime * 1000).toISOString() : null),
    r: { temp: m.temp, dewp: m.dewp, wdir: m.wdir, wspd: m.wspd, wgst: m.wgst, visib: m.visib, altim: m.altim, wx: m.wxString || null,
      cover: m.cover || null, cat: m.fltCat || null, raw: m.rawOb },
    link: `https://aviationweather.gov/data/metar/?id=${m.icaoId}&hours=6`,
  }));
}
const USGS_PARAMS = { '00065': ['stage', 'ft'], '00060': ['flow', 'ft³/s'], '00010': ['waterTemp', '°C'], '62614': ['lake', 'ft'], '62615': ['lake', 'ft'],
  '00062': ['lake', 'ft'], '62620': ['lake', 'ft'], '63160': ['elev', 'ft'], '72019': ['depthToWater', 'ft'], '72020': ['storage', 'acre-ft'] };
// USGS Water Data OGC API (fast: ~1 s for a metro area); the legacy NWIS service below (often 30–45 s) is the fallback.
const USGS_OGC = 'https://api.waterdata.usgs.gov/ogcapi/v0/collections/';
const USGS_UNIT = u => ({ 'ft^3/s': 'ft³/s', degC: '°C', 'acre-ft': 'acre-ft' }[u] || u);
const USGS_ABBR = { C: 'Creek', CK: 'Creek', CR: 'Creek', R: 'River', RV: 'River', NR: 'near', A: 'at', AT: 'at', AB: 'above', BL: 'below', BLW: 'below', TRIB: 'Tributary', L: 'Lake', LK: 'Lake',
  RES: 'Reservoir', SL: 'Slough', NF: 'North Fork', SF: 'South Fork', EF: 'East Fork', WF: 'West Fork', MF: 'Middle Fork', BR: 'Branch', DIV: 'Diversion', HWY: 'Highway', CYN: 'Canyon', CN: 'Canyon', BAY: 'Bay' };
function usgsName(n) {
  return String(n).split(/\s+/).map((w, i, a) => {
    const u = w.toUpperCase().replace(/[.,]$/, '');
    if (i === a.length - 1 && /^[A-Z]{2}$/.test(u)) return u; // state
    if (USGS_ABBR[u] && !(i === 0 && u.length === 1)) return USGS_ABBR[u];
    if (i > 0 && /^(AT|NEAR|ABOVE|BELOW|AND|OF|THE)$/.test(u)) return u.toLowerCase();
    return /^[A-Z]{2,}\d|^\d|^[NSEW]{1,2}$|^(US|USGS|I-\d+)$/.test(u) ? u : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  }).join(' ');
}
const USGS_TYPE = t => /well/i.test(t) ? 'Groundwater well' : /lake|reservoir/i.test(t) ? 'Lake / reservoir' : /estuary/i.test(t) ? 'Estuary gauge' : /spring/i.test(t) ? 'Spring' : /canal|ditch|diversion/i.test(t) ? 'Canal gauge' : 'Stream gauge';
async function riverGauges(lat, lon, km) {
  try { return await usgsOgc(lat, lon, km); } catch (e) { console.warn('USGS OGC failed, using NWIS:', e.message); return usgsNwis(lat, lon, km); }
}
async function usgsOgc(lat, lon, km) {
  const b = bbox(lat, lon, km).map(v => v.toFixed(4)).join(',');
  const since = new Date(Date.now() - 12 * 3600e3).toISOString().slice(0, 19) + 'Z';
  const [latest, locs, series] = await Promise.all([
    getJSON(`${USGS_OGC}latest-continuous/items?bbox=${b}&limit=20000&f=json&properties=monitoring_location_id,parameter_code,time,value,unit_of_measure`, 25000),
    cached('usgs-locs:' + b, 24 * 3600e3, () => getJSON(`${USGS_OGC}monitoring-locations/items?bbox=${b}&limit=20000&f=json&properties=monitoring_location_name,site_type`, 25000)),
    getJSON(`${USGS_OGC}continuous/items?bbox=${b}&parameter_code=00065,00060,62614,72019&datetime=${since}/..&limit=50000&f=json&properties=monitoring_location_id,parameter_code,time,value`, 25000).catch(() => null),
  ]);
  const meta = new Map((locs.features || []).map(f => [f.id, f.properties]));
  const fresh = Date.now() - 3 * 864e5, sites = new Map();
  for (const f of latest.features || []) {
    const p = f.properties, k = USGS_PARAMS[p.parameter_code], v = parseFloat(p.value), t = Date.parse(p.time);
    if (!k || !isFinite(v) || v <= -999 || !(t > fresh) || !f.geometry) continue;
    let s = sites.get(p.monitoring_location_id);
    if (!s) {
      const m = meta.get(p.monitoring_location_id) || {}, code = p.monitoring_location_id.replace(/^USGS-/, '');
      s = { id: 'usgs-' + code, kind: 'river', src: 'USGS', type: USGS_TYPE(m.site_type || ''), name: usgsName(m.monitoring_location_name || code), code,
        lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], r: {}, u: {}, series: {}, updated: null, _t: {}, link: `https://waterdata.usgs.gov/monitoring-location/${p.monitoring_location_id}/` };
      sites.set(p.monitoring_location_id, s);
    }
    if (s._t[k[0]] > t) continue; // keep the newest series for each quantity
    s._t[k[0]] = t; s.r[k[0]] = v; s.u[k[0]] = USGS_UNIT(p.unit_of_measure) || k[1];
    const iso = new Date(t).toISOString(); if (!s.updated || iso > s.updated) s.updated = iso;
  }
  const pts = new Map();
  for (const f of series?.features || []) {
    const p = f.properties, k = USGS_PARAMS[p.parameter_code]?.[0], v = parseFloat(p.value);
    if (!k || !isFinite(v) || v <= -999 || !sites.has(p.monitoring_location_id)) continue;
    const key = p.monitoring_location_id + '|' + k;
    (pts.get(key) || pts.set(key, []).get(key)).push([Date.parse(p.time), v]);
  }
  for (const [key, a] of pts) {
    const [id, k] = key.split('|'), s = sites.get(id);
    a.sort((x, y) => x[0] - y[0]);
    const step = Math.max(1, Math.floor(a.length / 48));
    s.series[k] = a.filter((_, i) => i % step === 0 || i === a.length - 1);
  }
  for (const s of sites.values()) delete s._t;
  return [...sites.values()].filter(s => Object.keys(s.r).some(k => k !== 'waterTemp')); // level or flow, not temperature alone
}
async function usgsNwis(lat, lon, km) {
  const d = Math.min(1.5, km / 111 + 0.05), e = d / Math.max(0.2, Math.cos(rad(lat)));
  const j = await getJSON(`https://waterservices.usgs.gov/nwis/iv/?format=json&bBox=${(lon - e).toFixed(4)},${(lat - d).toFixed(4)},${(lon + e).toFixed(4)},${(lat + d).toFixed(4)}&parameterCd=${Object.keys(USGS_PARAMS).join(',')}&siteStatus=active&period=PT12H`, 45000);
  const sites = new Map();
  for (const t of j?.value?.timeSeries || []) {
    const si = t.sourceInfo, code = si.siteCode?.[0]?.value, g = si.geoLocation?.geogLocation;
    const p = USGS_PARAMS[t.variable?.variableCode?.[0]?.value];
    const vals = (t.values?.[0]?.value || []).map(v => [Date.parse(v.dateTime), parseFloat(v.value)]).filter(([a, b]) => isFinite(a) && isFinite(b) && b > -999);
    if (!code || !g || !p || !vals.length) continue;
    let s = sites.get(code);
    if (!s) {
      const name = si.siteName.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase()).replace(/\b(Ny|Nj|Ct|Pa|Ca|Us|Usgs)\b/g, m => m.toUpperCase()).replace(/\bAt\b/g, 'at').replace(/\bNear\b/g, 'near');
      s = { id: 'usgs-' + code, kind: 'river', src: 'USGS', name, code, lat: g.latitude, lon: g.longitude, r: {}, u: {}, series: {}, updated: null, link: `https://waterdata.usgs.gov/monitoring-location/${code}/` };
      sites.set(code, s);
    }
    const step = Math.max(1, Math.floor(vals.length / 48));
    s.r[p[0]] = vals[vals.length - 1][1]; s.u[p[0]] = p[1];
    s.series[p[0]] = vals.filter((_, i) => i % step === 0 || i === vals.length - 1).map(([a, b]) => [a, b]);
    const last = new Date(vals[vals.length - 1][0]).toISOString();
    if (!s.updated || last > s.updated) s.updated = last;
  }
  for (const s of sites.values()) // what kind of site this is
    s.type = s.r.depthToWater != null && s.r.stage == null && s.r.flow == null ? 'Groundwater well'
      : (s.r.lake != null || s.r.storage != null) && s.r.flow == null ? 'Lake / reservoir' : /\b(lake|reservoir)\b/i.test(s.name) ? 'Lake / reservoir' : 'Stream gauge';
  return [...sites.values()];
}
const tideStations = () => cached('coops-stations', 24 * 3600e3, async () =>
  (await getJSON('https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations.json?type=waterlevels', 30000)).stations
    .map(s => ({ id: s.id, name: s.name, state: s.state, lat: s.lat, lon: s.lng })));
async function tides(lat, lon, km) {
  const near = (await tideStations()).map(s => ({ ...s, km: distKm(lat, lon, s.lat, s.lon) })).filter(s => s.km <= km).sort((a, b) => a.km - b.km).slice(0, 25);
  const ymd = new Date(Date.now() - 864e5).toISOString().slice(0, 10).replace(/-/g, '');
  const base = 'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?datum=MLLW&units=english&time_zone=gmt&format=json&application=Overhead';
  return Promise.all(near.map(s => cached('tide:' + s.id, 6 * 60e3, async () => {
    const [wl, hl, recent] = await Promise.all([
      getJSON(`${base}&station=${s.id}&product=water_level&date=latest`).catch(() => null),
      getJSON(`${base}&station=${s.id}&product=predictions&interval=hilo&begin_date=${ymd}&range=72`).catch(() => null),
      getJSON(`${base}&station=${s.id}&product=predictions&interval=30&begin_date=${ymd}&range=72`).catch(() => null),
    ]);
    const gmt = t => Date.parse(t.replace(' ', 'T') + ':00Z');
    const last = wl?.data?.[0];
    const now = Date.now();
    const hilo = (hl?.predictions || []).map(p => ({ t: new Date(gmt(p.t)).toISOString(), v: +p.v, type: p.type })).filter(p => Date.parse(p.t) > now - 7 * 3600e3).slice(0, 5);
    const pred = (recent?.predictions || []).map(p => [gmt(p.t), +p.v]).filter(([t]) => t > now - 12 * 3600e3 && t < now + 12 * 3600e3);
    return {
      id: 'tide-' + s.id, kind: 'tide', src: 'NOAA', type: 'Tide station', name: s.name + (s.state ? ', ' + s.state : ''), code: s.id, lat: s.lat, lon: s.lon,
      updated: last ? new Date(gmt(last.t)).toISOString() : null,
      r: { level: last ? +last.v : null }, hilo, series: { pred },
      link: `https://tidesandcurrents.noaa.gov/stationhome.html?id=${s.id}`,
    };
  })));
}
async function airSensors(lat, lon, km) {
  const j = await getJSON(`https://data.sensor.community/airrohr/v1/filter/area=${lat.toFixed(3)},${lon.toFixed(3)},${Math.min(km, 50)}`, 15000);
  const by = new Map();
  for (const m of j || []) {
    const loc = m.location || {}, k = loc.id;
    if (!k || loc.indoor === 1 || loc.indoor === '1') continue;
    let s = by.get(k);
    if (!s) { s = { id: 'air-' + k, kind: 'air', name: `Air sensor ${k}`, code: String(k), lat: +loc.latitude, lon: +loc.longitude, r: {}, updated: null, link: `https://maps.sensor.community/#14/${loc.latitude}/${loc.longitude}` }; by.set(k, s); }
    for (const v of m.sensordatavalues || []) {
      const key = { P2: 'pm25', P1: 'pm10', temperature: 'temp', humidity: 'humidity', pressure: 'pressure' }[v.value_type];
      if (key) s.r[key] = parseFloat(v.value);
    }
    const t = iso(m.timestamp?.replace(' ', 'T') + 'Z');
    if (t && (!s.updated || t > s.updated)) s.updated = t;
  }
  return [...by.values()].filter(s => s.r.pm25 != null || s.r.temp != null);
}

// Each source is cached on its own; a slow one (USGS can take 20 s+) is left running and shows up on the next poll.
export async function getSensors(lat, lon, maxKm = 40) {
  return gather('sensors', { weather: weatherStations, air: airSensors }, lat, lon, maxKm);
}
async function gather(name, parts, lat, lon, maxKm, slow = {}) {
  const errors = [], pending = [];
  const key = `${lat.toFixed(2)},${lon.toFixed(2)},${maxKm}`;
  const res = await Promise.all(Object.entries(parts).map(([k, fn]) => {
    const p = cached(`${name}:${k}:${key}`, slow[k] || 120e3, () => fn(lat, lon, maxKm));
    const late = new Promise(r => setTimeout(() => r(null), 9000));
    return Promise.race([p, late]).then(v => { if (v === null) pending.push(k); return v || []; })
      .catch(e => { errors.push(`${k}: ${e.message}`); return []; });
  }));
  const sensors = res.flat().filter(s => isFinite(s.lat) && isFinite(s.lon))
    .map(s => ({ ...s, km: Math.round(distKm(lat, lon, s.lat, s.lon) * 100) / 100 })).filter(s => s.km <= maxKm)
    .sort((a, b) => a.km - b.km);
  return JSON.stringify({ now: Date.now(), sensors, errors, pending });
}

// ——— Water: every live level / flow gauge we can find ———
// USGS (streams, lakes, wells), NOAA tide stations, NOAA NWPS river forecast gauges (flood category),
// UK Environment Agency, Environment and Climate Change Canada. All keyless.
const bbox = (lat, lon, km, max = 1.5) => { const d = Math.min(max, km / 111 + 0.05), e = d / Math.max(0.2, Math.cos(rad(lat))); return [lon - e, lat - d, lon + e, lat + d]; };
const NWPS_CAT = { action: 'Action stage', minor: 'Minor flooding', moderate: 'Moderate flooding', major: 'Major flooding', no_flooding: 'No flooding' };
async function nwpsGauges(lat, lon, km) {
  const [w, s, e, n] = bbox(lat, lon, km);
  const j = await getJSON(`https://api.water.noaa.gov/nwps/v1/gauges?bbox.xmin=${w.toFixed(3)}&bbox.ymin=${s.toFixed(3)}&bbox.xmax=${e.toFixed(3)}&bbox.ymax=${n.toFixed(3)}&srid=EPSG_4326`, 20000);
  return (j.gauges || j || []).map(g => {
    const o = g.status?.observed || {}, f = g.status?.forecast || {};
    const ok = v => typeof v === 'number' && v > -999;
    const r = {}, u = {};
    if (ok(o.primary)) { const k = /ft|m$/i.test(o.primaryUnit) ? 'stage' : 'flow'; r[k] = o.primary; u[k] = o.primaryUnit; }
    if (ok(o.secondary)) { r.flow = /kcfs/i.test(o.secondaryUnit) ? o.secondary * 1000 : o.secondary; u.flow = /kcfs|cfs/i.test(o.secondaryUnit) ? 'ft³/s' : o.secondaryUnit; }
    return {
      id: 'nwps-' + g.lid, kind: /tide/i.test(g.name) ? 'tide' : 'river', src: 'NOAA NWPS', type: /tide/i.test(g.name) ? 'Tide gauge' : 'River forecast gauge',
      name: g.name.replace(/\s+/g, ' ').trim(), code: g.lid, lat: g.latitude, lon: g.longitude, r, u,
      flood: NWPS_CAT[o.floodCategory] || null, floodFcst: ok(f.primary) ? { v: f.primary, unit: f.primaryUnit, cat: NWPS_CAT[f.floodCategory] || null, t: f.validTime } : null,
      updated: o.validTime && !o.validTime.startsWith('0001') ? o.validTime : null,
      link: `https://water.noaa.gov/gauges/${g.lid.toLowerCase()}`,
    };
  }).filter(g => Object.keys(g.r).length);
}
const ukLatest = () => cached('ea:latest', 10 * 60e3, async () => {
  const j = await getJSON('https://environment.data.gov.uk/flood-monitoring/data/readings?latest', 30000);
  const by = new Map(); // station reference -> {level, flow, t}
  for (const x of j.items || []) {
    const m = String(x.measure || '').split('/').pop(), ref = m.split('-')[0], v = typeof x.value === 'number' ? x.value : Array.isArray(x.value) ? x.value[0] : null;
    if (v == null) continue;
    const s = by.get(ref) || {}; by.set(ref, s);
    const k = /-flow-/.test(m) ? 'flow' : /-level-/.test(m) ? (/tidal/i.test(m) ? 'level' : 'stage') : null;
    if (!k || (s[k] != null && !/-stage-/.test(m))) continue;
    s[k] = v; s[k + 'U'] = /m3_s|m3\/s/i.test(m) ? 'm³/s' : 'm'; s.t = x.dateTime;
  }
  return by;
});
async function ukGauges(lat, lon, km) {
  if (lat < 49.8 || lat > 56 || lon < -6.5 || lon > 2) return []; // England only
  const [st, latest] = await Promise.all([
    getJSON(`https://environment.data.gov.uk/flood-monitoring/id/stations?lat=${lat.toFixed(3)}&long=${lon.toFixed(3)}&dist=${Math.round(km)}`, 20000), ukLatest()]);
  return (st.items || []).filter(s => typeof s.lat === 'number').map(s => {
    const v = latest.get(s.stationReference) || {}, r = {}, u = {};
    for (const k of ['stage', 'level', 'flow']) if (v[k] != null) { r[k === 'level' ? 'stage' : k] = v[k]; u[k === 'level' ? 'stage' : k] = v[k + 'U']; }
    return {
      id: 'ea-' + s.stationReference, kind: v.level != null ? 'tide' : 'river', src: 'Environment Agency', type: v.level != null ? 'Tidal level' : v.flow != null && v.stage == null ? 'Flow gauge' : 'River level',
      name: [s.riverName, s.label].filter(Boolean).filter((x, i, a) => i === 0 || !String(a[0]).includes(x)).join(' at ') || s.label, code: s.stationReference,
      lat: s.lat, lon: s.long, r, u, updated: v.t || null, link: `https://check-for-flooding.service.gov.uk/station/${s.RLOIid || s.stationReference}`,
    };
  }).filter(s => Object.keys(s.r).length);
}
async function caGauges(lat, lon, km) {
  if (lat < 41.5) return []; // Canada only
  const [w, s, e, n] = bbox(lat, lon, km);
  const since = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 19) + 'Z';
  const j = await getJSON(`https://api.weather.gc.ca/collections/hydrometric-realtime/items?bbox=${w.toFixed(3)},${s.toFixed(3)},${e.toFixed(3)},${n.toFixed(3)}&datetime=${since}/..&limit=10000&f=json&properties=STATION_NUMBER,STATION_NAME,DATETIME,LEVEL,DISCHARGE`, 25000);
  const by = new Map();
  for (const f of j.features || []) {
    const p = f.properties, [x, y] = f.geometry?.coordinates || [];
    let g = by.get(p.STATION_NUMBER);
    if (!g) {
      const name = String(p.STATION_NAME).toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase()).replace(/\b(At|Near|Above|Below)\b/g, m => m.toLowerCase());
      g = { id: 'ca-' + p.STATION_NUMBER, kind: 'river', src: 'Water Survey of Canada', type: 'Stream gauge', name, code: p.STATION_NUMBER, lat: y, lon: x, r: {}, u: {}, series: { stage: [], flow: [] }, updated: null,
        link: `https://wateroffice.ec.gc.ca/report/real_time_e.html?stn=${p.STATION_NUMBER}` };
      by.set(p.STATION_NUMBER, g);
    }
    const t = Date.parse(p.DATETIME);
    if (p.LEVEL != null) g.series.stage.push([t, p.LEVEL]);
    if (p.DISCHARGE != null) g.series.flow.push([t, p.DISCHARGE]);
  }
  for (const g of by.values()) for (const k of ['stage', 'flow']) {
    const a = g.series[k].sort((p, q) => p[0] - q[0]);
    if (!a.length) { delete g.series[k]; continue; }
    g.r[k] = a[a.length - 1][1]; g.u[k] = k === 'flow' ? 'm³/s' : 'm';
    const t = new Date(a[a.length - 1][0]).toISOString(); if (!g.updated || t > g.updated) g.updated = t;
  }
  return [...by.values()].filter(g => Object.keys(g.r).length);
}
export async function getWater(lat, lon, maxKm = 40) {
  const json = await gather('water', { usgs: riverGauges, tide: tides, nwps: nwpsGauges, uk: ukGauges, ca: caGauges }, lat, lon, maxKm, { usgs: 300e3, nwps: 300e3, uk: 300e3, ca: 300e3 });
  // NWPS gauges mostly sit on USGS or NOAA tide sites: fold their flood status into that site instead of listing it twice
  const j = JSON.parse(json), list = j.sensors, out = [];
  const others = list.filter(s => !s.id.startsWith('nwps-'));
  for (const g of list.filter(s => s.id.startsWith('nwps-'))) {
    const twin = others.find(s => distKm(g.lat, g.lon, s.lat, s.lon) < 0.6);
    if (twin) { twin.flood = g.flood; twin.floodFcst = g.floodFcst; twin.nwps = g.link; } else out.push(g);
  }
  j.sensors = [...others, ...out].sort((a, b) => a.km - b.km);
  return JSON.stringify(j);
}

// ——— Radio: broadcast stations, NOAA Weather Radio, ham repeaters, web SDR receivers ———
// Licensed stations come from Wikidata (call sign, frequency, location); live streams from Radio Browser,
// matched by call sign (US list) or found by its own geo search. Repeaters: HearHam. Receivers: KiwiSDR + Receiverbook.
const RB_HOSTS = ['https://de1.api.radio-browser.info', 'https://all.api.radio-browser.info'];
async function rbJSON(path, timeout) {
  let lastErr;
  for (const h of RB_HOSTS) { try { return await getJSON(h + path, timeout); } catch (e) { lastErr = e; } }
  throw lastErr;
}
const CALL_RE = /\b([KW][A-Z]{2,3})(?:[- ](?:FM|AM|LP|LP-FM|HD\d?))?\b/;
const callBase = s => (String(s || '').toUpperCase().match(/^([KWCX][A-Z0-9]{2,4})/) || [])[1] || null;
const subChannel = n => /\bHD ?[2-9]\b|HD[2-9]/i.test(n);
function rbStream(x) {
  return {
    name: x.name.trim(), stream: x.url_resolved || x.url, hls: !!x.hls, codec: x.codec || '', bitrate: x.bitrate || 0,
    home: x.homepage || '', logo: x.favicon || '', tags: (x.tags || '').split(',').filter(Boolean).slice(0, 4), rb: x.stationuuid,
    clicks: x.clickcount || 0, secure: /^https:/.test(x.url_resolved || x.url),
  };
}
const streamScore = s => (s.secure ? 1e6 : 0) + (subChannel(s.name) ? 0 : 5e5) + s.clicks;
// call sign -> streams, built from Radio Browser's whole US list (about 12,000 stations)
const usStreams = () => cached('rb:us', 12 * 3600e3, async () => {
  const list = await rbJSON('/json/stations/bycountrycodeexact/US?hidebroken=true&limit=100000', 60000);
  const idx = new Map();
  for (const x of list) {
    const m = (x.name || '').toUpperCase().match(CALL_RE);
    if (!m) continue;
    const s = rbStream(x);
    (idx.get(m[1]) || idx.set(m[1], []).get(m[1])).push(s);
  }
  for (const a of idx.values()) a.sort((p, q) => streamScore(q) - streamScore(p));
  return idx;
});
function wdStations(lat, lon, km) {
  const glat = Math.round(lat * 10) / 10, glon = Math.round(lon * 10) / 10, r = Math.min(120, Math.ceil(km / 10) * 10 + 10);
  return cached(`wd:${glat},${glon},${r}`, 24 * 3600e3, async () => {
    const q = `SELECT ?s ?sLabel ?call ?freq ?coord ?web ?article ?city WHERE {
      SERVICE wikibase:around { ?s wdt:P625 ?coord. bd:serviceParam wikibase:center "Point(${glon} ${glat})"^^geo:wktLiteral; wikibase:radius "${r}". }
      ?s wdt:P31/wdt:P279* wd:Q14350.
      OPTIONAL { ?s wdt:P2317 ?call. } OPTIONAL { ?s wdt:P2144 ?freq. } OPTIONAL { ?s wdt:P856 ?web. }
      OPTIONAL { ?s wdt:P1408 ?c. ?c rdfs:label ?city. FILTER(LANG(?city) = "en") }
      OPTIONAL { ?article schema:about ?s; schema:isPartOf <https://en.wikipedia.org/>. }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
    } LIMIT 1500`;
    const r2 = await fetch('https://query.wikidata.org/sparql?query=' + encodeURIComponent(q),
      { headers: { 'User-Agent': UA, Accept: 'application/sparql-results+json' }, signal: AbortSignal.timeout(25000) });
    if (!r2.ok) throw new Error(`Wikidata HTTP ${r2.status}`);
    const rows = (await r2.json()).results.bindings;
    const by = new Map();
    for (const b of rows) {
      const id = b.s.value.split('/').pop();
      const m = b.coord.value.match(/Point\(([-\d.eE]+) ([-\d.eE]+)\)/);
      if (!m) continue;
      let st = by.get(id);
      if (!st) by.set(id, st = { qid: id, name: b.sLabel?.value || id, lat: +m[2], lon: +m[1] });
      st.call ??= b.call?.value; st.web ??= b.web?.value; st.wiki ??= b.article?.value; st.city ??= b.city?.value;
      if (b.freq && st.freq == null) st.freq = +b.freq.value;
    }
    return [...by.values()].filter(s => !/^Q\d+$/.test(s.name));
  });
}
const rbNear = (lat, lon, km) => {
  const glat = Math.round(lat * 20) / 20, glon = Math.round(lon * 20) / 20, r = Math.ceil(km / 5) * 5;
  return cached(`rbgeo:${glat},${glon},${r}`, 6 * 3600e3, () =>
    rbJSON(`/json/stations/search?geo_lat=${glat}&geo_long=${glon}&geo_distance=${r * 1000}&limit=400&hidebroken=true&order=clickcount&reverse=true`, 20000));
};
function fmtFreq(f) {
  if (f == null || !isFinite(f)) return null;
  if (f > 300) return { v: f, unit: 'kHz', band: 'AM' };          // AM stations are stored in kHz
  if (f >= 162 && f < 163) return { v: f, unit: 'MHz', band: 'WX' }; // NOAA Weather Radio
  return { v: f, unit: 'MHz', band: 'FM' };
}
// "KJazz 88.1", "KNBR 680 AM": the dial position, when a stream's name has it
function freqFromName(n) {
  const m = String(n || '').match(/(?:^|[^\d.])(8[89]|9\d|10[0-7])\.(\d)(?![\d.]|\s*kbps)/i);
  if (m) return fmtFreq(+`${m[1]}.${m[2]}`);
  const a = String(n || '').match(/\b(5[4-9]\d|[6-9]\d\d|1[0-6]\d\d|1700)\s*AM\b|\bAM\s*(5[4-9]\d|[6-9]\d\d|1[0-6]\d\d|1700)\b/i);
  return a ? fmtFreq(+(a[1] || a[2])) : null;
}
async function broadcast(lat, lon, km) {
  const [wd, near, idx] = await Promise.all([
    wdStations(lat, lon, km).catch(() => []),
    rbNear(lat, lon, km).catch(() => []),
    usStreams().catch(() => new Map()),
  ]);
  const out = [], used = new Set();
  for (const s of wd) {
    const base = callBase(s.call || s.name);
    let f = fmtFreq(s.freq);
    const weather = f?.band === 'WX' || /weather radio/i.test(s.name);
    let streams = base && idx.get(base) || [];
    // KXXX and KXXX-FM can be different stations: prefer a stream whose name has this frequency
    if (f && streams.length > 1) {
      const fs = String(f.v).replace(/\.0$/, '');
      streams = [...streams].sort((a, b) => (b.name.includes(fs) ? 1 : 0) - (a.name.includes(fs) ? 1 : 0));
    }
    const pick0 = (f && streams.find(x => x.secure && x.name.includes(String(f.v).replace(/\.0$/, '')))) || streams.find(x => x.secure) || streams[0] || null;
    const pick = pick0;
    if (pick) used.add(pick.rb);
    f ??= freqFromName(pick?.name);
    out.push({
      id: 'b' + s.qid, kind: weather ? 'weather' : 'broadcast', name: s.call || s.name, title: s.name !== (s.call || s.name) ? s.name : '',
      lat: s.lat, lon: s.lon, freq: f, city: s.city || '', web: s.web || pick?.home || '', wiki: s.wiki || '',
      wikidata: `https://www.wikidata.org/wiki/${s.qid}`, stream: pick, alt: streams.filter(x => x !== pick).slice(0, 2),
    });
  }
  for (const x of near) {
    if (used.has(x.stationuuid) || typeof x.geo_lat !== 'number') continue;
    const s = rbStream(x), m = s.name.toUpperCase().match(CALL_RE);
    // a geotagged stream of a station Wikidata already placed: attach it instead of adding a second dot
    const twin = m && out.find(o => o.kind === 'broadcast' && callBase(o.name) === m[1]);
    if (twin) { if (!twin.stream) twin.stream = s; continue; }
    used.add(x.stationuuid);
    out.push({ id: 'r' + x.stationuuid, kind: 'stream', name: s.name, title: '', lat: x.geo_lat, lon: x.geo_long, freq: freqFromName(s.name),
      city: x.state || '', web: s.home, wiki: '', stream: s, alt: [] });
  }
  return out;
}

const repeaterList = () => cached('hearham', 24 * 3600e3, async () => {
  const list = await getJSON('https://hearham.com/api/repeaters/v1', 90000);
  return list.filter(r => isFinite(+r.latitude) && isFinite(+r.longitude) && +r.latitude).map(r => ({
    id: 'h' + r.id, kind: 'repeater', name: r.callsign, lat: +r.latitude, lon: +r.longitude,
    freq: { v: r.frequency / 1e6, unit: 'MHz' }, offset: r.offset ? r.offset / 1e6 : 0,
    tone: r.encode || '', toneIn: r.decode || '', mode: String(r.mode || '').trim(), group: String(r.group || '').trim(),
    node: r.internet_node || '', city: r.city || '', power: r.power && r.power !== 'unknown' ? r.power : '',
    note: String(r.description || '').slice(0, 400), on: r.operational !== 0, link: `https://hearham.com/repeaters/${r.id}`,
  }));
});

const kiwiList = () => cached('kiwisdr', 3600e3, async () => {
  const r = await fetch('http://rx.linkfanel.net/kiwisdr_com.js', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`KiwiSDR list HTTP ${r.status}`);
  const s = await r.text();
  const list = JSON.parse(s.slice(s.indexOf('['), s.lastIndexOf(']') + 1).replace(/,\s*([\]}])/g, '$1'));
  return list.filter(k => k.offline !== 'yes' && k.status === 'active').map(k => {
    const m = String(k.gps || '').match(/\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)/);
    if (!m) return null;
    const [lo, hi] = String(k.bands || '0-30000000').split('-').map(Number);
    return { id: 'k' + k.id, kind: 'sdr', name: k.name.replace(/\s+/g, ' ').trim(), lat: +m[1], lon: +m[2], url: k.url, type: 'KiwiSDR',
      city: k.loc || '', antenna: k.antenna || '', users: +k.users || 0, max: +k.users_max || 0,
      bands: `${(lo / 1e6).toFixed(0)}–${(hi / 1e6).toFixed(0)} MHz` };
  }).filter(Boolean);
});
const owrxList = () => cached('receiverbook', 3600e3, async () => {
  const r = await fetch('https://www.receiverbook.de/map?type=openwebrx', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`Receiverbook HTTP ${r.status}`);
  const m = (await r.text()).match(/var receivers = (\[.*?\]);\s*\n/s);
  if (!m) throw new Error('Receiverbook format changed');
  const out = [];
  for (const g of JSON.parse(m[1])) {
    const [lon, lat] = g.location?.coordinates || [];
    if (!isFinite(lat) || !isFinite(lon)) continue;
    g.receivers.forEach((x, i) => out.push({ id: 'o' + (x.url || g.label + i).replace(/\W+/g, ''), kind: 'sdr', name: x.label || g.label,
      lat: lat + i * 0.0004, lon, url: x.url, type: x.type || 'OpenWebRX', city: g.label !== x.label ? g.label : '', antenna: '', bands: '' }));
  }
  return out;
});

// Airports and their radio frequencies (tower, ground, ATIS, CTAF…) from OurAirports (public domain), refreshed daily.
// There's no free live ATC audio API: cards link to LiveATC's search for the airport, and to a nearby web SDR.
function parseCSV(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}
const OA = 'https://davidmegginson.github.io/ourairports-data/';
const FREQ_RANK = t => { const i = ['TWR', 'CTAF', 'CTAF/UNICOM', 'UNICOM', 'AFIS', 'ATF', 'INFO', 'A/G', 'GND', 'ATIS'].indexOf(t); return i < 0 ? 50 : i; };
const airportList = () => cached('ourairports', 24 * 3600e3, async () => {
  const get = async f => { const r = await fetch(OA + f, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(40000) }); if (!r.ok) throw new Error(`OurAirports HTTP ${r.status}`); return parseCSV(await r.text()); };
  const [fr, ap] = await Promise.all([get('airport-frequencies.csv'), get('airports.csv')]);
  const freqs = new Map();
  for (const [, ref, , type, desc, mhz] of fr.slice(1)) {
    const v = parseFloat(mhz); if (!ref || !(v > 2)) continue;
    const t = String(type || '').trim().toUpperCase() || 'RADIO';
    (freqs.get(ref) || freqs.set(ref, []).get(ref)).push({ t, d: String(desc || '').trim(), f: v });
  }
  const out = [];
  for (const a of ap.slice(1)) {
    const [id, ident, type, name, la, lo, elev, , country, , city, sched, icao, iata, gps, , home, wiki] = a;
    const fq = freqs.get(id) || [];
    if (type === 'closed' || (!fq.length && type !== 'large_airport' && type !== 'medium_airport')) continue;
    fq.sort((x, y) => FREQ_RANK(x.t) - FREQ_RANK(y.t) || x.f - y.f);
    const code = icao || gps || ident;
    out.push({
      id: 'a' + ident, kind: 'atc', name: code, title: name, city, lat: +la, lon: +lo, type: type.replace(/_/g, ' '), iata: iata || null, sched: sched === 'yes', elev: elev ? +elev : null,
      freq: fq.length ? { v: fq[0].f, unit: 'MHz', band: 'AIR' } : null, freqs: fq.slice(0, 16), towered: fq.some(x => x.t === 'TWR'),
      liveatc: `https://www.liveatc.net/search/?icao=${encodeURIComponent(code)}`, web: home || null, wiki: wiki || null,
      link: `https://ourairports.com/airports/${encodeURIComponent(ident)}/`, country,
    });
  }
  return out;
});

export async function getRadio(lat, lon, maxKm = 40) {
  const near = list => list.filter(x => distKm(lat, lon, x.lat, x.lon) <= maxKm);
  const errors = [];
  const guard = (p, name) => p.catch(e => { errors.push(`${name}: ${e.message || e}`); return []; });
  const [bc, rep, kiwi, owrx, atc] = await Promise.all([
    guard(broadcast(lat, lon, maxKm), 'stations'),
    guard(repeaterList().then(near), 'repeaters'),
    guard(kiwiList().then(near), 'KiwiSDR'),
    guard(owrxList().then(near), 'OpenWebRX'),
    guard(airportList().then(near), 'airports'),
  ]);
  const stations = [...near(bc), ...rep, ...kiwi, ...owrx, ...atc];
  if (!stations.length && errors.length === 5) throw new Error(errors.join('; '));
  return JSON.stringify({ now: Date.now(), stations, errors, sources: ['Wikidata', 'Radio Browser', 'HearHam', 'KiwiSDR', 'Receiverbook', 'OurAirports'] });
}

// ——— Satellite orbits fallback (/api/tle?group=visual|stations) ———
// The app gets orbits from CelesTrak in the browser. When CelesTrak is down (or blocks the visitor), it asks here for
// the two small groups instead. CelesTrak blocks Google Cloud addresses, so these come one by one from
// tle.ivanstanojevic.me (a keyless mirror of the public catalog), cached for 6 hours. IDs are CelesTrak's
// "visual" (~150 brightest objects) and "stations" groups as of 2026-12-17.
const TLE_GROUPS = {
  stations: [25544, 36086, 48274, 49044, 53239, 54216, 66515, 66906, 67683, 68837, 69049],
  visual: [694, 733, 877, 2802, 3230, 3597, 3669, 4327, 5118, 5560, 5730, 6153, 6155, 8459, 10114, 10967, 11267, 11574, 11672, 12139, 12465, 12904, 13068, 13154, 13403, 13553, 13819, 14208, 14699, 14820, 15483, 15772, 15945, 16182, 16496, 16719, 16792, 16882, 16908, 17567, 17589, 17590, 17912, 17973, 18153, 18187, 18749, 18958, 19046, 19120, 19210, 19257, 19573, 19574, 19650, 20261, 20262, 20323, 20443, 20465, 20466, 20511, 20580, 20625, 20663, 20666, 20775, 21088, 21397, 21422, 21423, 21574, 21610, 21819, 21876, 21938, 21949, 22219, 22220, 22236, 22285, 22286, 22566, 22626, 22803, 22830, 23087, 23088, 23343, 23405, 23561, 23705, 24298, 24883, 25400, 25407, 25544, 25732, 25860, 25861, 25876, 25977, 25994, 26070, 26474, 27386, 27422, 27424, 27432, 27597, 27601, 28059, 28353, 28415, 28480, 28499, 28931, 28932, 29228, 29507, 31114, 31598, 31792, 31793, 33504, 37731, 38341, 39358, 39679, 39766, 41038, 41337, 42758, 43641, 43682, 46265, 48274, 48865, 52794, 54149, 57800, 59588, 61045, 61046, 61047, 61048, 61049, 63772, 66004, 66515, 67232, 69589, 69590, 69591],
};
export function getTle(group) {
  const ids = TLE_GROUPS[group];
  if (!ids) return Promise.reject(new Error('unknown group'));
  return cached(`tle:${group}`, 6 * 3600e3, async () => {
    const out = [], queue = [...ids];
    await Promise.all(Array.from({ length: 12 }, async () => {
      for (let id; (id = queue.shift()) != null;) {
        try {
          const j = await getJSON(`https://tle.ivanstanojevic.me/api/tle/${id}`, 8000);
          if (j?.line1 && j?.line2) out.push({ norad: id, name: String(j.name || id).replace(/\s*\[.*\]\s*$/, ''), l1: j.line1, l2: j.line2 });
        } catch {}
      }
    }));
    if (!out.length) throw new Error('no orbits available');
    return { now: Date.now(), source: 'tle.ivanstanojevic.me', tles: out.sort((a, b) => ids.indexOf(a.norad) - ids.indexOf(b.norad)) };
  });
}

// ——— Wildlife (/api/wildlife?lat&lon&km) ———
// Recent wildlife sightings from iNaturalist (keyless): the 200 newest of the past 7 days within the radius,
// animals only (birds, mammals, reptiles, amphibians, fish, mollusks, insects, spiders), wild, with a photo.
// Locations of sensitive species are obscured by iNaturalist itself (marked `obscured`).
const INAT_TAXA = 'Aves,Mammalia,Reptilia,Amphibia,Actinopterygii,Mollusca,Arachnida,Insecta';
const INAT_FIELDS = 'id,uri,observed_on,time_observed_at,place_guess,quality_grade,geojson,positional_accuracy,obscured,user.login,taxon.name,taxon.preferred_common_name,taxon.iconic_taxon_name,taxon.wikipedia_url,photos.url,photos.attribution';
export function getWildlife(lat, lon, km) {
  const r = Math.min(50, Math.max(2, Math.round(km)));
  const la = Math.round(lat * 50) / 50, lo = Math.round(lon * 50) / 50; // ~2 km grid, so nearby visitors share a cache entry
  return cached(`wild:${la},${lo},${r}`, 10 * 60e3, async () => {
    const d1 = new Date(Date.now() - 7 * 86400e3).toISOString().slice(0, 10);
    const q = new URLSearchParams({ lat: la, lng: lo, radius: r, d1, iconic_taxa: INAT_TAXA, captive: 'false', photos: 'true',
      order_by: 'observed_on', order: 'desc', per_page: '200', fields: INAT_FIELDS });
    const j = await getJSON(`https://api.inaturalist.org/v2/observations?${q}`, 20000);
    const animals = [];
    for (const o of j.results || []) {
      const c = o.geojson?.coordinates, t = o.taxon;
      if (!c || !t) continue;
      const ph = o.photos?.[0];
      animals.push({
        id: o.id, lat: c[1], lon: c[0], name: t.preferred_common_name || t.name, sci: t.name, group: t.iconic_taxon_name,
        when: o.time_observed_at || o.observed_on, dateOnly: !o.time_observed_at, place: o.place_guess || '', user: o.user?.login || '',
        grade: o.quality_grade, acc: o.positional_accuracy ?? null, obscured: !!o.obscured, uri: o.uri, wiki: t.wikipedia_url || null,
        photo: ph?.url ? ph.url.replace('/square.', '/medium.') : null, credit: ph?.attribution || '',
      });
    }
    return { now: Date.now(), source: 'iNaturalist', total: j.total_results || animals.length, capped: (j.total_results || 0) > animals.length, animals };
  });
}

// ——— Public safety: 911 / dispatch calls and reported crimes from city open-data portals ———
// There is no national feed, so each supported city has its own adapter. Most portals publish local
// "floating" times with no offset, so each source names its time zone.
function tzOffsetMs(t, tz) { // the zone's UTC offset at instant t
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(t)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(t / 1000) * 1000;
}
const localToUtc = (s, tz) => { // '2026-12-20T11:28:11.000' (local) -> ms
  const g = Date.parse(String(s).slice(0, 19) + 'Z'); if (isNaN(g)) return null;
  return g - tzOffsetMs(g - tzOffsetMs(g, tz), tz);
};
const utcToLocal = (t, tz) => new Date(t + tzOffsetMs(t, tz)).toISOString().slice(0, 19); // ms -> local floating string
const num = v => { const n = parseFloat(v); return isFinite(n) && n !== 0 ? n : null; };
const SAFETY_CALL_H = 24, SAFETY_CRIME_D = 14;

const socrata = (host, id, q) => getJSON(`https://${host}/resource/${id}.json?${new URLSearchParams(q)}`, 25000);
async function arcgis(url, where, fields, order, max = 4) { // pages through an ArcGIS feature layer
  const out = [];
  for (let page = 0; page < max; page++) {
    const q = new URLSearchParams({ where, outFields: fields, orderByFields: order, returnGeometry: 'false', resultOffset: String(page * 2000), resultRecordCount: '2000', f: 'json' });
    const j = await getJSON(`${url}/query?${q}`, 25000);
    if (j.error) throw new Error(j.error.message || 'ArcGIS error');
    out.push(...(j.features || []).map(f => f.attributes));
    if (!j.exceededTransferLimit && (j.features || []).length < 2000) break;
  }
  return out;
}
const arcLocal = ms => new Date(ms).toISOString().slice(0, 19); // ArcGIS dates here hold local wall time
const MSP = 'https://services.arcgis.com/afSMGVsC7QlRK1kZ/ArcGIS/rest/services';
const sfAddr = s => String(s || '').replace(/\s*\\\s*/g, ' & ');

const SAFETY_SOURCES = [
  { key: 'msp911', kind: 'call', city: 'Minneapolis', tz: 'America/Chicago', box: [44.88, -93.33, 45.06, -93.19], ttl: 5 * 60e3,
    name: 'Minneapolis 911 incidents', link: 'https://www.minneapolismn.gov/government/government-data/datasource/911-incidents-reported',
    async load(since) {
      const rows = await arcgis(`${MSP}/Incidents_Reported_911/FeatureServer/0`, `Response_Date >= TIMESTAMP '${since.replace('T', ' ')}'`,
        'Master_Incident_Number,Agency_Type,is_911_Call,Initial_Problem,Problem__Final_,Final_Priority,Response_Date,Call_Disposition,Latitude,Longitude,Neighborhood__GIS_', 'Response_Date DESC', 2);
      return rows.map(r => ({ id: r.Master_Incident_Number, lat: num(r.Latitude), lon: num(r.Longitude), local: arcLocal(r.Response_Date),
        type: r.Problem__Final_ || r.Initial_Problem, was: r.Initial_Problem !== r.Problem__Final_ ? r.Initial_Problem : null,
        agency: /fire/i.test(r.Agency_Type) ? 'Minneapolis Fire' : 'Minneapolis Police', area: r.Neighborhood__GIS_, priority: r.Final_Priority, status: r.Call_Disposition || null }));
    } },
  { key: 'sfcalls', kind: 'call', city: 'San Francisco', tz: 'America/Los_Angeles', box: [37.70, -122.52, 37.83, -122.35], ttl: 3 * 60e3,
    name: 'SF police calls for service (real-time)', link: 'https://data.sfgov.org/d/gnap-fj3t',
    async load(since) {
      const rows = await socrata('data.sf.gov', 'gnap-fj3t', { $where: `received_datetime >= '${since}' AND sensitive_call = false`, $order: 'received_datetime DESC', $limit: 6000,
        $select: 'cad_number,received_datetime,onscene_datetime,close_datetime,call_type_original_desc,call_type_final_desc,priority_final,agency,disposition,intersection_name,intersection_point,analysis_neighborhood' });
      return rows.map(r => ({ id: r.cad_number, lat: r.intersection_point?.coordinates?.[1], lon: r.intersection_point?.coordinates?.[0], local: r.received_datetime,
        type: r.call_type_final_desc || r.call_type_original_desc, was: r.call_type_final_desc && r.call_type_original_desc !== r.call_type_final_desc ? r.call_type_original_desc : null,
        agency: r.agency || 'SF Police', addr: sfAddr(r.intersection_name), area: r.analysis_neighborhood, priority: r.priority_final,
        status: r.close_datetime ? 'Closed' : r.onscene_datetime ? 'On scene' : 'Open' }));
    } },
  { key: 'seafire', kind: 'call', city: 'Seattle', tz: 'America/Los_Angeles', box: [47.49, -122.44, 47.74, -122.22], ttl: 3 * 60e3,
    name: 'Seattle Fire real-time 911', link: 'https://data.seattle.gov/d/kzjm-xkqj',
    async load(since) {
      const rows = await socrata('data.seattle.gov', 'kzjm-xkqj', { $where: `datetime >= '${since}'`, $order: 'datetime DESC', $limit: 3000 });
      return rows.map(r => ({ id: r.incident_number, lat: num(r.latitude), lon: num(r.longitude), local: r.datetime, type: r.type, agency: 'Seattle Fire', addr: r.address }));
    } },
  { key: 'cincalls', kind: 'call', city: 'Cincinnati', tz: 'America/New_York', box: [39.05, -84.72, 39.23, -84.36], ttl: 10 * 60e3,
    name: 'Cincinnati police calls for service', link: 'https://data.cincinnati-oh.gov/d/y8vb-stgi',
    async load(since) {
      const rows = await socrata('data.cincinnati-oh.gov', 'y8vb-stgi', { $where: `calldatetime >= '${since}'`, $order: 'calldatetime DESC', $limit: 5000 });
      return rows.map(r => ({ id: r.cadnumber, lat: num(r.lat_x), lon: num(r.lon_x), local: r.calldatetime, type: r.problemtypedescription, agency: 'Cincinnati Police',
        addr: r.addressx, area: r.snaneighborhood, status: /not required/i.test(r.responsetype || '') ? 'No dispatch' : null }));
    } },
  { key: 'mococalls', kind: 'call', city: 'Montgomery County, MD', tz: 'America/New_York', box: [38.93, -77.53, 39.36, -76.88], ttl: 10 * 60e3,
    name: 'Montgomery County police dispatched calls', link: 'https://data.montgomerycountymd.gov/d/98cc-bc7d',
    async load(since) {
      const rows = await socrata('data.montgomerycountymd.gov', '98cc-bc7d', { $where: `start_time >= '${since}'`, $order: 'start_time DESC', $limit: 5000,
        $select: 'incident_id,start_time,end_time,priority,initial_type,close_type,address,city,latitude,longitude' });
      return rows.map(r => ({ id: r.incident_id, lat: num(r.latitude), lon: num(r.longitude), local: r.start_time, type: r.close_type || r.initial_type,
        was: r.close_type && r.initial_type !== r.close_type ? r.initial_type : null, agency: 'Montgomery County Police',
        addr: String(r.address || '').replace(/\s+/g, ' ').replace(/\bBLK\b/, 'block of'), area: titleWords(r.city), priority: r.priority, status: r.end_time ? 'Closed' : 'Open' }));
    } },

  { key: 'mspcrime', kind: 'crime', city: 'Minneapolis', tz: 'America/Chicago', box: [44.88, -93.33, 45.06, -93.19], ttl: 30 * 60e3,
    name: 'Minneapolis crime data (NIBRS)', link: 'https://opendata.minneapolismn.gov/',
    async load(since) {
      const rows = await arcgis(`${MSP}/Crime_Data/FeatureServer/0`, `Reported_Date >= TIMESTAMP '${since.replace('T', ' ')}'`,
        'Case_Number,Type,Reported_Date,Occurred_Date,NIBRS_Crime_Against,Offense_Category,Offense,Address,Neighborhood,Latitude,Longitude', 'Reported_Date DESC', 4);
      return rows.map((r, i) => ({ id: `${r.Case_Number}-${r.Offense}-${i}`, lat: num(r.Latitude), lon: num(r.Longitude), local: arcLocal(r.Reported_Date),
        type: r.Offense, group: r.Offense_Category, against: r.NIBRS_Crime_Against, agency: 'Minneapolis Police', addr: blockAddr(r.Address), area: r.Neighborhood, caseNo: r.Case_Number }));
    } },
  { key: 'sfcrime', kind: 'crime', city: 'San Francisco', tz: 'America/Los_Angeles', box: [37.70, -122.52, 37.83, -122.35], ttl: 30 * 60e3,
    name: 'SF police incident reports', link: 'https://data.sfgov.org/d/wg3w-h783',
    async load(since) {
      const rows = await socrata('data.sf.gov', 'wg3w-h783', { $where: `incident_datetime >= '${since}' AND latitude IS NOT NULL`, $order: 'incident_datetime DESC', $limit: 8000,
        $select: 'incident_id,incident_number,incident_datetime,incident_category,incident_subcategory,incident_description,intersection,analysis_neighborhood,latitude,longitude,resolution' });
      const seen = new Set();
      return rows.filter(r => !/^(lost|found) (property|person)|lost property/i.test(`${r.incident_category}, ${r.incident_description}`) && !seen.has(r.incident_id) && seen.add(r.incident_id)).map(r => ({ id: r.incident_id, lat: num(r.latitude), lon: num(r.longitude), local: r.incident_datetime,
        type: r.incident_description, group: r.incident_category, agency: 'SF Police', addr: sfAddr(r.intersection), area: r.analysis_neighborhood, caseNo: r.incident_number, status: r.resolution }));
    } },
  { key: 'seacrime', kind: 'crime', city: 'Seattle', tz: 'America/Los_Angeles', box: [47.49, -122.44, 47.74, -122.22], ttl: 30 * 60e3,
    name: 'Seattle police crime reports', link: 'https://data.seattle.gov/d/tazs-3rd5',
    async load(since) {
      const rows = await socrata('data.seattle.gov', 'tazs-3rd5', { $where: `offense_date >= '${since}' AND latitude != 'REDACTED'`, $order: 'offense_date DESC', $limit: 8000,
        $select: 'offense_id,report_number,offense_date,nibrs_crime_against_category,offense_category,nibrs_offense_code_description,block_address,neighborhood,latitude,longitude' });
      return rows.filter(r => !/not reportable/i.test(r.nibrs_offense_code_description || '')).map(r => ({ id: r.offense_id, lat: num(r.latitude), lon: num(r.longitude), local: r.offense_date, type: r.nibrs_offense_code_description,
        group: r.offense_category, against: r.nibrs_crime_against_category, agency: 'Seattle Police', addr: blockAddr(r.block_address), area: r.neighborhood !== '-' ? titleWords(r.neighborhood) : '', caseNo: r.report_number }));
    } },
  { key: 'chicrime', kind: 'crime', city: 'Chicago', tz: 'America/Chicago', box: [41.64, -87.94, 42.03, -87.52], ttl: 60 * 60e3,
    name: 'Chicago police crime reports', link: 'https://data.cityofchicago.org/d/ijzp-q8t2', lagNote: 'Chicago publishes crimes about a week after they happen.',
    async load(since) {
      const rows = await socrata('data.cityofchicago.org', 'ijzp-q8t2', { $where: `date >= '${since}' AND latitude IS NOT NULL`, $order: 'date DESC', $limit: 12000,
        $select: 'id,case_number,date,primary_type,description,block,location_description,latitude,longitude,arrest,domestic' });
      return rows.map(r => ({ id: r.id, lat: num(r.latitude), lon: num(r.longitude), local: r.date, type: `${r.primary_type}: ${r.description}`, group: r.primary_type,
        agency: 'Chicago Police', addr: blockAddr(r.block), place: titleWords(r.location_description), caseNo: r.case_number, status: r.arrest ? 'Arrest made' : null, domestic: !!r.domestic }));
    } },
];
function titleWords(s) { return String(s || '').toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase()); }
function blockAddr(s) { // '014XX N CALIFORNIA AVE' / '0037XX ALDRICH AVE N' / '1XX BLOCK OF MAIN ST' -> '1400 block of N California Ave'
  s = String(s || '').trim(); if (!s) return '';
  const m = s.match(/^0*(\d*)XX\s+(?:BLOCK OF\s+)?(.*)$/i);
  if (m) return `${(m[1] || '0') + '00'} block of ${titleWords(m[2])}`;
  return titleWords(s.replace(/\bBLOCK OF\b/i, 'block of'));
}

// Plain-language labels and a rough category, from dispatcher codes and offense names.
const SAFETY_WORDS = [[/\bPI\b/g, 'injury crash'], [/\bPD\b/g, 'property-damage crash'], [/\bw\/\s*/gi, 'with '], [/\bTRAF\b/gi, 'traffic'], [/\bVEH\b/gi, 'vehicle'],
  [/\bSUSP\b/gi, 'suspicious'], [/\bPERS\b/gi, 'person'], [/\bCIRC\b/gi, 'circumstances'], [/\bASLT\b/gi, 'assault'], [/\bDV\b/g, 'domestic violence'], [/\bALRM\b/gi, 'alarm'],
  [/\bMV\b/g, 'motor vehicle'], [/\bINFO\b/gi, 'information'], [/\bDIST\b/gi, 'disturbance'], [/\bINV\b/gi, 'investigation'], [/\bINJ\b/gi, 'injury'], [/\bAMB\b/gi, 'ambulance']];
function plainLabel(s) {
  let t = String(s || '').replace(/\s*\([PFEM]{1,3}\)\s*$/i, '').replace(/[_]+/g, ' ').trim();
  const caps = t === t.toUpperCase();
  for (const [re, w] of SAFETY_WORDS) t = t.replace(re, w);
  t = t.replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ').trim();
  if (caps) t = t.toLowerCase();
  return t ? t[0].toUpperCase() + t.slice(1) : 'Incident';
}
function safetyCat(x) {
  const s = `${x.label} | ${x.type} | ${x.group || ''}`.toLowerCase();
  if (/person down|down (outside|inside)|man down/.test(s)) return 'medical';
  if (/crash|collision|personal injury|\baccident\b|hit (and|&) run|\bh&r\b|\bmvi\b/.test(s)) return 'traffic';
  if (/shot|shoot|gun|firearm|weapon|stab|homicide|murder|assault|robbery|carjack|fight|kidnap|rape|sex offense|domestic|battery|threat|hostage|human trafficking/.test(s) || /person/i.test(x.against || '')) return 'violent';
  if (/\bfire\b|smoke|fire alarm|alarm bell|illegal burn|co detector|carbon monoxide|gas (odor|leak)|natural gas|hazmat|explosion|electrical|wires down|arson/.test(s)) return 'fire';
  if (/medic|aid response|\bems\b|sick|injur(?!y crash)|unconscious|breath|overdose|cardiac|seizure(?! order)|\bfall|bleed|ambulance|chest pain|diabet|stroke|unresponsive|welfare|mental|suicid/.test(s)) return 'medical';
  if (/theft|burglar|stolen|larceny|vandal|shoplift|fraud|property|break-?in|trespass|damage|embezzle|forgery|counterfeit|swindle|identity/.test(s) || /property/i.test(x.against || '')) return 'property';
  if (/traffic|\btow|parking|\bdui\b|\bdwi\b|reckless driv|driving|motor vehicle/.test(s)) return 'traffic';
  return 'other';
}

export async function getSafety(lat, lon, km) {
  const near = SAFETY_SOURCES.filter(s => inBox(lat, lon, s.box, km / 111 + 0.05));
  const now = Date.now();
  const results = await Promise.all(near.map(s => cached('safety:' + s.key, s.ttl, async () => {
    const since = utcToLocal(now - (s.kind === 'call' ? SAFETY_CALL_H * 3600e3 : SAFETY_CRIME_D * 86400e3), s.tz);
    const rows = await s.load(since);
    const out = [];
    for (const r of rows) {
      const lat2 = num(r.lat), lon2 = num(r.lon), t = r.local && localToUtc(r.local, s.tz);
      if (lat2 == null || lon2 == null || !t || t > now + 3600e3) continue;
      out.push({ ...r, lat: lat2, lon: lon2, local: undefined, when: new Date(t).toISOString(), label: plainLabel(r.type), was: r.was ? plainLabel(r.was) : undefined,
        cat: safetyCat({ ...r, label: plainLabel(r.type) }), kind: s.kind, city: s.city, src: s.key, id: `${s.key}:${r.id}` });
    }
    return { at: Date.now(), rows: out };
  }).then(v => ({ s, ...v }), e => ({ s, err: String(e.message || e) }))));
  const incidents = [], sources = [];
  for (const r of results) {
    const rows = (r.rows || []).filter(x => distKm(lat, lon, x.lat, x.lon) <= km);
    const newest = r.rows?.length ? r.rows.reduce((a, x) => x.when > a ? x.when : a, '') : null;
    sources.push({ key: r.s.key, kind: r.s.kind, city: r.s.city, name: r.s.name, link: r.s.link, newest, count: rows.length, error: r.err || undefined, note: r.s.lagNote });
    incidents.push(...rows);
  }
  incidents.sort((a, b) => b.when.localeCompare(a.when));
  const MAX = 2500;
  return { now, sources, covered: near.length > 0, total: incidents.length, capped: incidents.length > MAX, incidents: incidents.slice(0, MAX),
    cities: [...new Set(SAFETY_SOURCES.map(s => s.city))] };
}

// ——— Shared helpers for the event layers ———
async function getText(url, timeout = 15000, accept = '*/*') {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: accept }, signal: AbortSignal.timeout(timeout) });
  if (!r.ok) throw new Error(`${new URL(url).host} HTTP ${r.status}`);
  return r.text();
}
async function getBuf(url, timeout = 20000) {
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(timeout) });
  if (!r.ok) throw new Error(`${new URL(url).host} HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}
async function pool(items, n, fn) { // run fn over items, n at a time
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]).catch(() => null); } }));
  return out;
}
const xmlAttrs = s => Object.fromEntries([...s.matchAll(/(\w+)='([^']*)'|(\w+)="([^"]*)"/g)].map(m => [m[1] || m[3], decodeXml(m[2] ?? m[4])]));
const decodeXml = s => String(s).replace(/&(amp|lt|gt|quot|apos|#39|#x27|#\d+);/g, (m, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", '#x27': "'" }[e] ?? (e[0] === '#' ? String.fromCharCode(+e.slice(1)) : m)));
// Douglas-Peucker on [lon, lat] rings, then rounded, so polygons stay small.
function simplify(pts, tol) {
  if (pts.length < 5) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop(); let best = 0, idx = -1;
    const [ax, ay] = pts[a], [bx, by] = pts[b], dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1e-12;
    for (let i = a + 1; i < b; i++) {
      const t = Math.max(0, Math.min(1, ((pts[i][0] - ax) * dx + (pts[i][1] - ay) * dy) / L));
      const ex = ax + t * dx - pts[i][0], ey = ay + t * dy - pts[i][1], d = ex * ex + ey * ey;
      if (d > best) { best = d; idx = i; }
    }
    if (idx > 0 && best > tol * tol) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]).map(([x, y]) => [Math.round(x * 1e4) / 1e4, Math.round(y * 1e4) / 1e4]);
}
function geoRings(geom, tol = 0.003) { // GeoJSON Polygon/MultiPolygon -> outer rings only
  if (!geom) return [];
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
  return polys.map(p => simplify(p[0], tol)).filter(r => r.length >= 4);
}
function ringsBox(rings) { let s = 90, w = 180, n = -90, e = -180; for (const r of rings) for (const [x, y] of r) { if (y < s) s = y; if (y > n) n = y; if (x < w) w = x; if (x > e) e = x; } return [s, w, n, e]; }
function ringsCenter(rings) { const [s, w, n, e] = ringsBox(rings); return { lat: (s + n) / 2, lon: (w + e) / 2 }; }
function boxNear(box, lat, lon, km) { // does a [s,w,n,e] box come within km of the point?
  const cy = Math.max(box[0], Math.min(box[2], lat)), cx = Math.max(box[1], Math.min(box[3], lon));
  return distKm(lat, lon, cy, cx) <= km;
}
function pointInRings(rings, lat, lon) {
  for (const r of rings) { let inside = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside; } if (inside) return true; }
  return false;
}

// ——— Traffic events: crashes, stalls, hazards, roadwork (state/city feeds) ———
const TZ_ABBR = { CST: '-06:00', CDT: '-05:00', EST: '-05:00', EDT: '-04:00', PST: '-08:00', PDT: '-07:00', MST: '-07:00', MDT: '-06:00' };
function trafficKind(s) {
  s = String(s).toLowerCase();
  return /crash|collision|accident|1179|1180|1181|1182|1183/.test(s) ? 'crash' : /roadwork|construction|work zone|maint/.test(s) ? 'roadwork'
    : /closure|closed|sigalert/.test(s) ? 'closure' : /stall|disabled|stalled|1125.*veh|car fire|veh fire/.test(s) && !/hazard/.test(s) ? 'stall'
    : /hazard|debris|animal|object|flood|ice|spill|signal|pedestrian|wrong way|1125/.test(s) ? 'hazard' : 'other';
}
const TRAFFIC_SOURCES = [
  { key: 'mndot', name: 'MnDOT freeway incidents', link: 'https://511mn.org', box: [43.5, -97.3, 49.4, -89.5], ttl: 60e3,
    async load() {
      const xml = (await import('node:zlib')).gunzipSync(await getBuf('https://data.dot.state.mn.us/iris_xml/incident.xml.gz')).toString('utf8');
      return [...xml.matchAll(/<incident\s([^>]*)\/>/g)].map(m => xmlAttrs(m[1])).filter(a => a.cleared !== 'true').map(a => {
        const d = a.event_date.match(/\w+ (\w+) (\d+) ([\d:]+) (\w+) (\d+)/);
        const when = d ? new Date(`${d[1]} ${d[2]} ${d[5]} ${d[3]} GMT${(TZ_ABBR[d[4]] || '-06:00').replace(':', '')}`).toISOString() : null;
        const lanes = (a.impact || '').length, blocked = (a.impact.match(/[!?]/g) || []).length;
        const what = { INCIDENT_CRASH: 'Crash', INCIDENT_STALL: 'Stalled vehicle', INCIDENT_HAZARD: 'Hazard', INCIDENT_ROADWORK: 'Roadwork' }[a.event_type] || titleWords(a.event_type.replace(/^INCIDENT_/, ''));
        return { id: a.name, lat: +a.lat, lon: +a.lon, when, label: what, kind: trafficKind(what), road: `${a.road} ${a.dir}`.trim(), where: a.location ? `at ${a.location}` : '',
          detail: [a.detail && titleWords(a.detail), a.lane_code && a.lane_code !== 'Mainline' ? titleWords(a.lane_code) : '', lanes ? (blocked ? `${blocked} of ${lanes} lanes affected` : 'Lanes open') : ''].filter(Boolean).join(' · '),
          agency: 'MnDOT', confirmed: a.confirmed === 'true', camera: a.camera || null };
      });
    } },
  { key: 'chp', name: 'California Highway Patrol incidents', link: 'https://cad.chp.ca.gov', box: [32.5, -124.5, 42.0, -114.1], ttl: 60e3,
    async load() {
      const xml = await getText('https://media.chp.ca.gov/sa_xml/sa.xml', 20000);
      const out = [];
      for (const m of xml.matchAll(/<Log ID\s*=\s*"([^"]+)">([\s\S]*?)<\/Log>/g)) {
        const g = tag => (m[2].match(new RegExp(`<${tag}>"?([^<"]*)"?</${tag}>`)) || [])[1] || '';
        const ll = g('LATLON').split(':'); if (ll.length !== 2 || !+ll[0]) continue;
        const t = g('LogTime').match(/(\w+ \d+ \d+)\s+(\d+):(\d+)(AM|PM)/);
        let when = null;
        if (t) { const h = (+t[2] % 12) + (t[4] === 'PM' ? 12 : 0); const loc = new Date(`${t[1]} ${String(h).padStart(2, '0')}:${t[3]}:00 GMT`).toISOString().slice(0, 19); when = new Date(localToUtc(loc, 'America/Los_Angeles')).toISOString(); }
        const type = g('LogType').replace(/^[\w-]+?-(?=[A-Za-z])/, '');
        const details = [...m[2].matchAll(/<IncidentDetail>"?([^<"]*)"?<\/IncidentDetail>/g)].map(x => x[1].replace(/^\[\d+\]\s*/, '').replace(/\s*\[(Shared|Notification)\]\s*/gi, ' ').trim()).filter(Boolean).slice(0, 3);
        out.push({ id: m[1], lat: +ll[0] / 1e6, lon: -ll[1] / 1e6, when, label: chpLabel(type), kind: trafficKind(g('LogType')), road: titleWords(g('Location')), where: g('LocationDesc') ? titleWords(g('LocationDesc')) : '',
          detail: titleWords(g('Area')), notes: details.map(d => d.length > 160 ? d.slice(0, 157) + '…' : d), agency: 'CHP', code: g('LogType') });
      }
      return out;
    } },
  { key: 'austin', name: 'Austin real-time traffic incidents', link: 'https://data.austintexas.gov/d/dx9v-zd7x', box: [30.0, -98.1, 30.6, -97.5], ttl: 2 * 60e3,
    async load() {
      const since = new Date(Date.now() - 12 * 3600e3).toISOString().slice(0, 19);
      const rows = await socrata('data.austintexas.gov', 'dx9v-zd7x', { $where: `traffic_report_status = 'ACTIVE' AND published_date >= '${since}'`, $limit: 500 });
      return rows.map(r => ({ id: r.traffic_report_id, lat: num(r.latitude), lon: num(r.longitude), when: r.published_date, label: titleWords(r.issue_reported), kind: trafficKind(r.issue_reported),
        road: titleWords(r.address), detail: '', agency: titleWords(String(r.agency || '').trim()) }));
    } },
];
function chpLabel(s) {
  const t = s.replace(/\bTrfc\b/gi, 'Traffic').replace(/\bUnkn\b/gi, 'unknown').replace(/\bInj\b/gi, 'injuries').replace(/\bEnrt\b/gi, 'en route').replace(/\bVeh\b/gi, 'vehicle').replace(/\bSig\b/gi, 'signal').replace(/1141/g, 'ambulance');
  return t.replace(/-/g, ', ').replace(/\s+/g, ' ').trim();
}
export async function getTraffic(lat, lon, km) {
  const near = TRAFFIC_SOURCES.filter(s => inBox(lat, lon, s.box, km / 111));
  const res = await Promise.all(near.map(s => cached('traffic:' + s.key, s.ttl, () => s.load()).then(rows => ({ s, rows }), e => ({ s, err: String(e.message || e) }))));
  const events = [];
  for (const r of res) for (const x of r.rows || []) if (isFinite(x.lat) && isFinite(x.lon) && distKm(lat, lon, x.lat, x.lon) <= km) events.push({ ...x, id: `${r.s.key}:${x.id}`, src: r.s.key });
  return { now: Date.now(), covered: near.length > 0, sources: res.map(r => ({ key: r.s.key, name: r.s.name, link: r.s.link, error: r.err })), events };
}

// ——— Wildfires: US interagency incidents + perimeters (WFIGS), elsewhere NASA EONET ———
const WFIGS = 'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services';
const usFires = () => cached('wfigs', 10 * 60e3, async () => {
  const pts = await getJSON(`${WFIGS}/WFIGS_Incident_Locations_Current/FeatureServer/0/query?${new URLSearchParams({ where: "FireOutDateTime IS NULL AND IncidentTypeCategory IN ('WF','RX','CX')",
    outFields: 'UniqueFireIdentifier,IncidentName,IncidentTypeCategory,IncidentSize,DiscoveryAcres,PercentContained,FireDiscoveryDateTime,ModifiedOnDateTime_dt,POOCounty,POOState,FireCause,TotalIncidentPersonnel,IncidentShortDescription,FireBehaviorGeneral',
    outSR: '4326', f: 'json', resultRecordCount: '4000' })}`, 30000);
  const per = await getJSON(`${WFIGS}/WFIGS_Interagency_Perimeters_Current/FeatureServer/0/query?${new URLSearchParams({ where: '1=1',
    outFields: 'attr_UniqueFireIdentifier,poly_IncidentName,poly_GISAcres,poly_PolygonDateTime,attr_PercentContained,attr_IncidentTypeCategory,attr_FireDiscoveryDateTime,attr_POOState',
    outSR: '4326', maxAllowableOffset: '0.002', geometryPrecision: '4', f: 'geojson' })}`, 30000).catch(() => ({ features: [] }));
  const perim = new Map(per.features.map(f => [f.properties.attr_UniqueFireIdentifier, f]));
  const fires = [];
  for (const f of pts.features || []) {
    const a = f.attributes, g = f.geometry; if (!g) continue;
    const p = perim.get(a.UniqueFireIdentifier); perim.delete(a.UniqueFireIdentifier);
    fires.push({ id: a.UniqueFireIdentifier, lat: g.y, lon: g.x, name: titleWords(a.IncidentName), type: a.IncidentTypeCategory === 'RX' ? 'Prescribed burn' : a.IncidentTypeCategory === 'CX' ? 'Complex' : 'Wildfire',
      acres: p?.properties.poly_GISAcres ?? a.IncidentSize ?? a.DiscoveryAcres ?? null, contained: a.PercentContained, started: a.FireDiscoveryDateTime ? new Date(a.FireDiscoveryDateTime).toISOString() : null,
      updated: a.ModifiedOnDateTime_dt ? new Date(a.ModifiedOnDateTime_dt).toISOString() : null, where: [titleWords(a.POOCounty) && `${titleWords(a.POOCounty)} County`, String(a.POOState || '').replace(/^US-/, '')].filter(Boolean).join(', '),
      cause: a.FireCause, crew: a.TotalIncidentPersonnel, behavior: a.FireBehaviorGeneral, note: a.IncidentShortDescription,
      rings: p ? geoRings(p.geometry, 0.0015) : [], src: 'WFIGS', link: `https://inciweb.wildfire.gov/` });
  }
  for (const p of perim.values()) { // perimeters whose point record is gone
    const rings = geoRings(p.geometry, 0.0015); if (!rings.length) continue;
    const c = ringsCenter(rings), q = p.properties;
    fires.push({ id: q.attr_UniqueFireIdentifier, ...c, name: titleWords(q.poly_IncidentName), type: q.attr_IncidentTypeCategory === 'RX' ? 'Prescribed burn' : 'Wildfire', acres: q.poly_GISAcres,
      contained: q.attr_PercentContained, started: q.attr_FireDiscoveryDateTime ? new Date(q.attr_FireDiscoveryDateTime).toISOString() : null, updated: q.poly_PolygonDateTime ? new Date(q.poly_PolygonDateTime).toISOString() : null,
      where: String(q.attr_POOState || '').replace(/^US-/, ''), rings, src: 'WFIGS', link: 'https://inciweb.wildfire.gov/' });
  }
  return fires;
});
const worldFires = () => cached('eonet-fires', 30 * 60e3, async () => {
  const j = await getJSON('https://eonet.gsfc.nasa.gov/api/v3/events?category=wildfires&status=open&days=21', 25000);
  return (j.events || []).map(e => {
    const g = e.geometry?.[e.geometry.length - 1]; if (!g || g.type !== 'Point') return null;
    return { id: e.id, lat: g.coordinates[1], lon: g.coordinates[0], name: e.title.replace(/,\s*[^,]*$/, '') || e.title, type: /prescribed|rx\b/i.test(e.title) ? 'Prescribed burn' : 'Wildfire',
      acres: g.magnitudeUnit === 'acres' ? g.magnitudeValue : null, started: e.geometry[0]?.date, updated: g.date, where: e.title.split(',').slice(1).join(',').trim(), rings: [], src: 'NASA EONET', link: e.sources?.[0]?.url || e.link };
  }).filter(Boolean);
});
const inUS = (lat, lon) => (lat > 24 && lat < 50 && lon > -125 && lon < -66) || (lat > 51 && lon < -129) || (lat > 18 && lat < 23 && lon < -154);
export async function getFires(lat, lon, km) {
  const [us, world] = await Promise.all([usFires().catch(() => null), worldFires().catch(() => [])]);
  const reach = Math.max(km, 160); // a big fire 100 miles away still matters (smoke, evacuations)
  const stale = f => (f.acres == null || f.acres < 5) && f.updated && Date.now() - new Date(f.updated) > 10 * 86400e3; // small fires nobody has touched in 10 days
  const fires = [...(us || []), ...world.filter(f => !inUS(f.lat, f.lon))].filter(f => !stale(f)).filter(f => (f.rings.length ? boxNear(ringsBox(f.rings), lat, lon, reach) : distKm(lat, lon, f.lat, f.lon) <= reach));
  return { now: Date.now(), error: us ? undefined : 'US fire data unavailable', fires };
}

// ——— Hazards: earthquakes (USGS), NWS warnings with their areas, SPC storm reports, GDACS disasters ———
const quakes = () => cached('usgs-quakes', 2 * 60e3, async () => {
  const [day, week] = await Promise.all(['all_day', '2.5_week'].map(f => getJSON(`https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/${f}.geojson`, 20000).catch(() => ({ features: [] }))));
  const m = new Map();
  for (const f of [...week.features, ...day.features]) { const p = f.properties, c = f.geometry.coordinates;
    m.set(f.id, { id: 'eq:' + f.id, kind: 'quake', lat: c[1], lon: c[0], depth: c[2], mag: p.mag, title: p.place || p.title, when: new Date(p.time).toISOString(), felt: p.felt, alert: p.alert, tsunami: !!p.tsunami, sig: p.sig, link: p.url, magType: p.magType, status: p.status }); }
  return [...m.values()];
});
const NWS = 'https://api.weather.gov';
const nwsState = (lat, lon) => cached(`nwspt:${lat.toFixed(1)},${lon.toFixed(1)}`, 30 * 86400e3, async () => {
  const j = await getJSON(`${NWS}/points/${lat.toFixed(3)},${lon.toFixed(3)}`, 10000).catch(() => null);
  return j?.properties?.relativeLocation?.properties?.state || null;
});
const zoneGeom = ugc => cached('zone:' + ugc, 30 * 86400e3, async () => {
  const kind = ugc[2] === 'C' ? 'county' : 'forecast';
  const j = await getJSON(`${NWS}/zones/${kind}/${ugc}`, 15000).catch(() => null);
  return j ? geoRings(j.geometry, 0.004) : null;
});
const HAZ_SKIP = /small craft|gale|marine|rip current|beach hazards|air quality|test|hazardous seas|low water|brisk wind|lake wind|hydrologic outlook|special marine/i;
function alertGroup(ev) {
  ev = ev.toLowerCase();
  return /tornado/.test(ev) ? 'tornado' : /thunderstorm|severe/.test(ev) ? 'storm' : /flood|surge|tsunami/.test(ev) ? 'flood' : /hurricane|tropical|typhoon/.test(ev) ? 'tropical'
    : /winter|snow|ice|blizzard|freez|frost|cold|chill/.test(ev) ? 'winter' : /fire|red flag/.test(ev) ? 'fire' : /heat/.test(ev) ? 'heat' : /wind|dust/.test(ev) ? 'wind' : 'other';
}
async function nwsAlerts(lat, lon, km) {
  const d = km / 111, e = d / Math.max(0.2, Math.cos(lat * Math.PI / 180));
  const states = [...new Set((await Promise.all([[0, 0], [d, 0], [-d, 0], [0, e], [0, -e]].map(([a, b]) => nwsState(lat + a, lon + b)))).filter(Boolean))];
  if (!states.length) return [];
  const j = await cached('nwsalerts:' + states.sort().join(','), 2 * 60e3, () => getJSON(`${NWS}/alerts/active?status=actual&area=${states.join(',')}`, 20000));
  const out = [];
  for (const f of j.features || []) {
    const p = f.properties; if (HAZ_SKIP.test(p.event)) continue;
    let rings = geoRings(f.geometry, 0.003);
    if (!rings.length) { const ugcs = (p.geocode?.UGC || []).slice(0, 80); rings = (await pool(ugcs, 8, zoneGeom)).filter(Boolean).flat(); }
    if (!rings.length || !boxNear(ringsBox(rings), lat, lon, km)) continue;
    const c = pointInRings(rings, lat, lon) ? { lat, lon } : ringsCenter(rings);
    out.push({ id: 'nws:' + p.id, kind: 'alert', group: alertGroup(p.event), event: p.event, title: p.headline || p.event, severity: p.severity, urgency: p.urgency, certainty: p.certainty,
      when: p.sent, onset: p.onset || p.effective, ends: p.ends || p.expires, sender: p.senderName, area: p.areaDesc, here: pointInRings(rings, lat, lon),
      text: String(p.description || '').replace(/\n(?!\n)/g, ' ').slice(0, 900), instruction: String(p.instruction || '').replace(/\n(?!\n)/g, ' ').slice(0, 400),
      rings, ...c, link: `https://forecast.weather.gov/MapClick.php?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}` });
  }
  return out;
}
const spcReports = () => cached('spc', 5 * 60e3, async () => {
  const out = [], now = new Date();
  for (const [file, back] of [['today', 0], ['yesterday', 1]]) {
    const csv = await getText(`https://www.spc.noaa.gov/climo/reports/${file}_filtered.csv`, 15000).catch(() => '');
    const conv = new Date(now.getTime() - (now.getUTCHours() < 12 ? 86400e3 : 0) - back * 86400e3); // SPC "day" runs 12Z to 12Z
    let type = 'tornado';
    for (const line of csv.split('\n')) {
      if (/^Time,F_Scale/.test(line)) { type = 'tornado'; continue; } if (/^Time,Speed/.test(line)) { type = 'wind'; continue; } if (/^Time,Size/.test(line)) { type = 'hail'; continue; }
      const c = line.match(/^(\d{4}),([^,]*),(.*?),([^,]*),([A-Z]{2}),([\d.-]+),([\d.-]+),(.*)$/); if (!c) continue;
      const hh = +c[1].slice(0, 2), mm = +c[1].slice(2), day = new Date(Date.UTC(conv.getUTCFullYear(), conv.getUTCMonth(), conv.getUTCDate() + (hh < 12 ? 1 : 0), hh, mm));
      out.push({ id: `spc:${type}:${c[1]}:${c[6]},${c[7]}`, kind: 'report', group: type, lat: +c[6], lon: +c[7], when: day.toISOString(), title: `${type === 'tornado' ? 'Tornado' : type === 'hail' ? 'Hail' : 'Damaging wind'} report`,
        size: c[2] === 'UNK' ? null : c[2], place: `${titleWords(c[3])}, ${titleWords(c[4])} County, ${c[5]}`, text: c[8].replace(/\s*\(\w+\)\s*$/, ''), link: `https://www.spc.noaa.gov/climo/reports/${file}.html` });
    }
  }
  return out;
});
const gdacs = () => cached('gdacs', 15 * 60e3, async () => {
  const from = new Date(Date.now() - 14 * 86400e3).toISOString().slice(0, 10);
  const j = await getJSON(`https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC;FL;VO;DR&alertlevel=Green;Orange;Red&fromdate=${from}`, 25000);
  const T = { TC: ['tropical', 'Tropical cyclone'], FL: ['flood', 'Flood'], VO: ['volcano', 'Volcano'], DR: ['drought', 'Drought'] };
  return (j.features || []).filter(f => f.properties.iscurrent !== 'false').map(f => { const p = f.properties, c = f.geometry.coordinates;
    return { id: `gdacs:${p.eventtype}:${p.eventid}`, kind: 'gdacs', group: T[p.eventtype]?.[0] || 'other', lat: c[1], lon: c[0], title: p.name || p.description, event: T[p.eventtype]?.[1] || p.eventtype,
      level: p.alertlevel, when: p.fromdate, ends: p.todate, place: p.country, text: p.htmldescription || '', link: p.url?.report }; });
});
export async function getHazards(lat, lon, km) {
  const [eq, alerts, reports, global] = await Promise.all([quakes().catch(() => null), nwsAlerts(lat, lon, km).catch(e => { console.warn('nws', e.message); return null; }), spcReports().catch(() => []), gdacs().catch(() => [])]);
  const events = [
    ...(eq || []).filter(q => distKm(lat, lon, q.lat, q.lon) <= Math.max(km, q.mag >= 4.5 ? 400 : q.mag >= 3 ? 150 : 0)),
    ...(alerts || []),
    ...reports.filter(r => distKm(lat, lon, r.lat, r.lon) <= Math.max(km, 150)),
    ...global.filter(g => distKm(lat, lon, g.lat, g.lon) <= Math.max(km, g.group === 'tropical' || g.group === 'drought' ? 800 : 300)),
  ];
  return { now: Date.now(), errors: [!eq && 'earthquakes', !alerts && 'NWS alerts'].filter(Boolean), events };
}

// ——— Ocean buoys: NOAA NDBC latest observations ———
const ndbcStations = () => cached('ndbc-st', 24 * 3600e3, async () => {
  const xml = await getText('https://www.ndbc.noaa.gov/activestations.xml', 20000);
  return new Map([...xml.matchAll(/<station\s([^>]*)\/?>/g)].map(m => xmlAttrs(m[1])).map(a => [a.id.toUpperCase(), a]));
});
const ndbcLatest = () => cached('ndbc-obs', 5 * 60e3, async () => {
  const [txt, st] = await Promise.all([getText('https://www.ndbc.noaa.gov/data/latest_obs/latest_obs.txt', 20000), ndbcStations().catch(() => new Map())]);
  const out = [];
  for (const line of txt.split('\n')) {
    if (!line || line[0] === '#') continue;
    const c = line.trim().split(/\s+/); if (c.length < 22) continue;
    const v = i => c[i] === 'MM' ? null : +c[i], s = st.get(c[0].toUpperCase()) || {};
    const t = Date.UTC(+c[3], c[4] - 1, +c[5], +c[6], +c[7]);
    if (Date.now() - t > 6 * 3600e3) continue; // stale stations
    out.push({ id: c[0], lat: +c[1], lon: +c[2], when: new Date(t).toISOString(), name: decodeXml(s.name || '').trim() || `Station ${c[0]}`, type: s.type || 'buoy', owner: s.owner || '',
      r: { wdir: v(8), wspd: v(9), gust: v(10), wvht: v(11), dpd: v(12), apd: v(13), mwd: v(14), pres: v(15), ptdy: v(16), atmp: v(17), wtmp: v(18), dewp: v(19), vis: v(20), tide: v(21) },
      link: `https://www.ndbc.noaa.gov/station_page.php?station=${c[0].toLowerCase()}` });
  }
  return out;
});
export async function getBuoys(lat, lon, km) {
  const all = await ndbcLatest();
  const reach = Math.max(km, 120); // buoys sit offshore; reach out to the nearest ones
  return { now: Date.now(), buoys: all.filter(b => distKm(lat, lon, b.lat, b.lon) <= reach) };
}

// ——— Presence: who is viewing right now (unique browsers, coarse locations only) ———
// Each open page sends a heartbeat every 30 s while visible. Only a rounded position (~10 km) and the
// place name the viewer chose are kept, never exact coordinates; entries older than ACTIVE_MS are ignored.
export const ACTIVE_MS = 75e3;
const memStore = { m: new Map(), async put(id, v) { this.m.set(id, v); }, async del(id) { this.m.delete(id); },
  async active(since) { for (const [k, v] of this.m) if (v.at < since - 600e3) this.m.delete(k); return [...this.m.entries()].filter(([, v]) => v.at >= since).map(([id, v]) => ({ id, ...v })); } };
export function presenceLabel(label, lat, lon) {
  const l = String(label || '').replace(/[<>"`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
  return !l || /^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/.test(l) ? `≈ ${lat.toFixed(1)}, ${lon.toFixed(1)}` : l; // typed coordinates get rounded too
}
export async function presence(q, lat, lon, store = memStore) {
  const id = String(q.id || '');
  if (!/^[a-z0-9]{8,32}$/i.test(id)) throw new Error('bad id');
  const rl = Math.round(lat * 10) / 10, ro = Math.round(lon * 10) / 10;
  if (q.leave === '1') await store.del(id);
  else await store.put(id, { at: Date.now(), lat: rl, lon: ro, label: presenceLabel(q.label, rl, ro) });
  const rows = await store.active(Date.now() - ACTIVE_MS).catch(() => []);
  const all = q.leave === '1' ? rows.filter(r => r.id !== id) : rows.some(r => r.id === id) ? rows : [...rows, { id, lat: rl, lon: ro, label: presenceLabel(q.label, rl, ro) }];
  const places = new Map();
  for (const r of all) {
    const key = `${r.label}|${r.lat},${r.lon}`;
    const p = places.get(key) || { label: r.label, lat: r.lat, lon: r.lon, n: 0, you: false };
    p.n++; if (r.id === id) p.you = true; places.set(key, p);
  }
  return { now: Date.now(), count: all.length, places: [...places.values()].sort((a, b) => b.you - a.you || b.n - a.n || a.label.localeCompare(b.label)) };
}
