/* Overhead — live aircraft in the sky above you. */
(() => {
  'use strict';

  // ——— Constants & helpers ———
  const R_KM = 6371.0088;
  const KM_PER_NM = 1.852, KM_PER_MI = 1.609344, M_PER_FT = 0.3048;
  const POLL_MS = 5000;
  // Same-origin on localhost and the Firebase site; elsewhere (peterdykstra.com/up) call the Firebase site's API.
  const API = /^(localhost|127\.0\.0\.1|overhead-3d550\.(web\.app|firebaseapp\.com))$/.test(location.hostname)
    ? '/api/aircraft' : 'https://overhead-3d550.web.app/api/aircraft';
  // Firebase's CDN caches API answers for 30 s and can hand a copy made for the Firebase site (no CORS header) to
  // another site, which the browser then blocks. Cross-site calls get their own cache entries.
  window.OVERHEAD_API = API.startsWith('http') ? API.replace(/\/api\/aircraft$/, '') : '';
  const VIA = API.startsWith('http') ? '&via=' + encodeURIComponent(location.hostname) : '';
  const rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI;
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const compass = b => COMPASS[Math.round(((b % 360) + 360) % 360 / 22.5) % 16];
  const titleCase = s => String(s || '').toLowerCase().replace(/\b([a-z])/g, m => m.toUpperCase())
    .replace(/\b(Inc|Llc|Corp|Co|Ltd)\b\.?/g, '').replace(/\s+/g, ' ').trim();

  function distKm(a, b) {
    const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
    return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function bearing(a, b) {
    const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
    const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
    return (deg(Math.atan2(y, x)) + 360) % 360;
  }
  function project(p, km, brg) { // destination point from p, km along bearing
    const d = km / R_KM, t = rad(brg), la = rad(p.lat), lo = rad(p.lon);
    const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(t));
    const lo2 = lo + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
    return { lat: deg(la2), lon: ((deg(lo2) + 540) % 360) - 180 };
  }
  // Angle above the horizon, accounting for Earth's curvature.
  function elevation(km, altFt) {
    if (altFt == null) return null;
    const h = altFt * M_PER_FT / 1000;
    if (km < 0.01) return 90;
    return deg(Math.atan((h - km * km / (2 * R_KM)) / km));
  }

  // ——— Units ———
  const UNITS = {
    imperial: { key: 'imperial', dist: 'mi', km: KM_PER_MI, spd: 'mph', kt: 1.150779, alt: 'ft', ft: 1 },
    metric: { key: 'metric', dist: 'km', km: 1, spd: 'km/h', kt: 1.852, alt: 'm', ft: M_PER_FT },
    aviation: { key: 'aviation', dist: 'nm', km: KM_PER_NM, spd: 'kt', kt: 1, alt: 'ft', ft: 1 },
  };
  const ORDER = ['imperial', 'metric', 'aviation'];

  // ——— State ———
  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem('oh:' + k)) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem('oh:' + k, JSON.stringify(v)); } catch {} },
  };
  const S = {
    me: store.get('me', null),           // {lat, lon, label}
    units: UNITS[store.get('units', 'imperial')] || UNITS.imperial,
    radiusKm: store.get('radiusKm', 15 * KM_PER_MI),
    showGround: store.get('ground', false),
    showPlanes: store.get('showPlanes', true),
    showSats: store.get('showSats', true),
    showTrains: store.get('showTrains', true),
    showBalloons: store.get('showBalloons', true),
    showCams: store.get('showCams', true),
    showWebcams: store.get('showWebcams', true),
    showAlpr: store.get('showAlpr', true),
    showSensors: store.get('showSensors', true),
    showWater: store.get('showWater', true),
    showRadio: store.get('showRadio', true),
    showWildlife: store.get('showWildlife', true),
    wildFilter: store.get('wildFilter', 'all'), // which animals (see WILD_FILTERS)
    showSafety: store.get('showSafety', true),
    showTraffic: store.get('showTraffic', true), showFires: store.get('showFires', true), showHazards: store.get('showHazards', true),
    showBuoys: store.get('showBuoys', true),
    fireFilter: store.get('fireFilter', 'wild'), // wild = wildfires only, all = with prescribed burns
    hazFilter: store.get('hazFilter', 'all'), // see HAZ_FILTERS
    safetyFilter: store.get('safetyFilter', 'all'), // calls, crimes or a category (see SAFETY_FILTERS)
    radioFilter: store.get('radioFilter', 'all'), // which radio kinds (see RADIO_FILTERS)
    iso: store.get('iso', false), isoHead: store.get('isoHead', 0), isoTilt: store.get('isoTilt', 55), // desktop 3D view: camera heading and tilt from straight down
    showMap: store.get('showMap', true), // OpenStreetMap roads/water background (OpenFreeMap); on by default
    satMinEl: store.get('satMinEl', 10),  // degrees above the horizon (sky view)
    satView: store.get('satView', 'over'), // 'over' = placed on the map where they are overhead; 'sky' = whole-sky plot
    satFilter: store.get('satFilter2', 'bright'), // which satellites (see SAT_FILTERS); bright ones by default (the full catalog is ~17,000)
    planes: new Map(),                   // hex -> plane
    sats: new Map(),                     // 'sat:NORAD' -> satellite entry
    selected: null,                      // plane hex or 'sat:NORAD'
    lastOk: 0, source: '', error: '',
    satState: 'idle', satError: '', sunEl: 0,
  };

  // ——— Plane model ———
  function ingest(list, serverNow) {
    const now = performance.now();
    const seen = new Set();
    for (const a of list) {
      if (a.lat == null || a.lon == null || !a.hex) continue;
      const onGround = a.alt_baro === 'ground';
      if (onGround && !S.showGround) continue;
      const age = Math.min(60, a.seen_pos ?? a.seen ?? 0);
      const alt = onGround ? 0 : (typeof a.alt_baro === 'number' ? a.alt_baro : a.alt_geom ?? null);
      const fix = { lat: a.lat, lon: a.lon, t: now - age * 1000 };
      const km0 = distKm(S.me, fix);
      if (km0 > viewKm() * 1.15) continue; // feed radius is a little generous; trim to ours (with margin for motion)
      const hex = a.hex.toLowerCase();
      seen.add(hex);
      let p = S.planes.get(hex);
      if (!p) { p = { hex, trail: [], info: null, el: null, firstSeen: now }; S.planes.set(hex, p); queueLookup(p); }
      const cs = (a.flight || '').trim();
      if (cs && cs !== p.callsign) { p.callsign = cs; if (p.info) queueRoute(p); }
      Object.assign(p, {
        fix, gs: a.gs ?? null, track: a.track ?? a.true_heading ?? a.mag_heading ?? null, alt, onGround,
        vrate: a.baro_rate ?? a.geom_rate ?? 0, reg: a.r || p.reg, type: a.t || p.type, desc: a.desc || p.desc,
        ownOp: a.ownOp || p.ownOp, year: a.year || p.year, cat: a.category || p.cat, squawk: a.squawk,
        emergency: a.emergency && a.emergency !== 'none' ? a.emergency : null, lastSeen: now,
      });
    }
    for (const [hex, p] of S.planes) {
      if (!seen.has(hex) && now - p.lastSeen > 12000) removePlane(p);
    }
  }

  // Dead-reckon the current position from the last fix, speed and track.
  function livePos(p, now = performance.now()) {
    if (!p.fix) return null;
    const dt = Math.min(45, (now - p.fix.t) / 1000);
    if (!p.gs || p.track == null || p.onGround) return { lat: p.fix.lat, lon: p.fix.lon };
    return project(p.fix, p.gs * KM_PER_NM * dt / 3600, p.track);
  }

  function metrics(p, now) {
    const pos = livePos(p, now);
    const km = distKm(S.me, pos);
    const brg = bearing(S.me, pos);
    // Range rate: positive = moving away
    let rate = 0;
    if (p.gs && p.track != null && !p.onGround) rate = p.gs * KM_PER_NM * Math.cos(rad(p.track - brg)); // km/h
    return { pos, km, brg, rate, elev: p.onGround ? null : elevation(km, p.alt) };
  }

  // ——— Lookups (adsbdb for type/owner/route, Planespotters for photos) ———
  const cacheGet = (k, ttlH) => { const v = store.get(k, null); return v && Date.now() - v.t < ttlH * 3600e3 ? v.d : undefined; };
  const cacheSet = (k, d) => store.set(k, { t: Date.now(), d });
  const queue = [];
  let busy = false;
  // Lookups are served nearest-plane-first so the top cards fill in quickly.
  function enqueue(p, fn) { queue.push({ p, fn, n: queue.length }); pump(); }
  async function pump() {
    if (busy) return;
    busy = true;
    while (queue.length) {
      const now = performance.now(), dist = x => S.me && x.p.fix ? distKm(S.me, livePos(x.p, now)) : 1e9;
      queue.sort((a, b) => dist(a) - dist(b) || a.n - b.n);
      const { fn } = queue.shift();
      try { await fn(); } catch {}
      await new Promise(r => setTimeout(r, 180));
    }
    busy = false;
  }
  async function getJSON(url) {
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(r.status);
    return r.json();
  }

  function queueLookup(p) {
    p.info = p.info || {};
    enqueue(p, async () => {
      if (!S.planes.has(p.hex)) return;
      let ac = p.hex.startsWith('~') ? null : cacheGet('ac:' + p.hex, 24 * 7); // ~ = relayed track with no ICAO address
      if (ac === undefined) {
        const j = await getJSON(`https://api.adsbdb.com/v0/aircraft/${p.hex}`).catch(() => undefined);
        if (j === undefined) return;
        const a = j?.response?.aircraft;
        ac = a ? { maker: a.manufacturer, model: a.type, owner: a.registered_owner, ownerFlag: a.registered_owner_operator_flag_code,
          photo: a.url_photo, thumb: a.url_photo_thumbnail } : null;
        cacheSet('ac:' + p.hex, ac);
      }
      p.info.ac = ac;
      renderInfo(p);
    });
    enqueue(p, () => loadPhoto(p));
    queueRoute(p);
  }

  function queueRoute(p) {
    const cs = p.callsign;
    if (!cs || cs === p.reg || /^N\d/.test(cs) || cs.length < 4) return; // private registrations have no routes
    enqueue(p, async () => {
      if (!S.planes.has(p.hex) || p.callsign !== cs) return;
      let rt = cacheGet('rt:' + cs, 12);
      if (rt === undefined) {
        const j = await getJSON(`https://api.adsbdb.com/v0/callsign/${encodeURIComponent(cs)}`).catch(() => undefined);
        if (j === undefined) return;
        const f = j?.response?.flightroute;
        rt = f ? {
          airline: f.airline?.name, iata: f.callsign_iata,
          from: f.origin && { code: f.origin.iata_code || f.origin.icao_code, city: f.origin.municipality, name: f.origin.name },
          to: f.destination && { code: f.destination.iata_code || f.destination.icao_code, city: f.destination.municipality, name: f.destination.name },
        } : null;
        cacheSet('rt:' + cs, rt);
      }
      p.info.route = rt;
      renderInfo(p);
    });
  }

  async function loadPhoto(p) {
    if (!S.planes.has(p.hex)) return;
    let ph = cacheGet('ph:' + p.hex, 24 * 3);
    if (ph === undefined) {
      ph = null;
      try {
        const j = await getJSON(`https://api.planespotters.net/pub/photos/hex/${p.hex}`);
        const x = j?.photos?.[0];
        if (x) ph = { src: x.thumbnail_large?.src || x.thumbnail?.src, link: x.link, credit: x.photographer };
      } catch {}
      cacheSet('ph:' + p.hex, ph);
    }
    if (!ph && p.info.ac?.photo) ph = { src: p.info.ac.photo, link: 'https://www.airport-data.com', credit: 'airport-data.com' };
    p.info.photo = ph;
    renderPhoto(p);
  }

  // ——— Derived labels ———
  function airlineOf(p) {
    const rt = p.info?.route, ac = p.info?.ac;
    if (rt?.airline) return rt.airline;
    const pre = (p.callsign || '').slice(0, 3).toUpperCase();
    if (/^[A-Z]{3}$/.test(pre) && /\d/.test((p.callsign || '').slice(3)) && AIRLINES[pre]) return AIRLINES[pre];
    if (ac?.owner) return titleCase(ac.owner);
    if (p.ownOp) return titleCase(p.ownOp);
    return p.cat === 'A1' || p.cat === 'A7' ? 'Private' : '';
  }
  function makerOf(p) {
    if (p.info?.ac?.maker) return p.info.ac.maker;
    const t = (p.type || '').toUpperCase();
    let best = '', name = '';
    for (const [pre, m] of MAKERS) if (t.startsWith(pre) && pre.length > best.length) { best = pre; name = m; }
    if (name) return name;
    return p.desc ? titleCase(p.desc.split(/[\s-]/)[0]) : '';
  }
  function modelOf(p) {
    const maker = makerOf(p);
    let m = p.info?.ac?.model || (p.desc ? titleCase(p.desc) : '') || p.type || '';
    if (maker && m.toLowerCase().startsWith(maker.toLowerCase())) m = m.slice(maker.length).trim();
    return m.replace(/^[-\s]+/, '').replace(/^([A-Z]?\d{3}[A-Z]*) (\d)/, '$1-$2'); // "787 8" -> "787-8", "A319 114" -> "A319-114"
  }

  // ——— Cards ———
  const SIL_PLANE = '<svg viewBox="0 0 64 64" fill="currentColor"><path d="M32 4c2 0 3 3 3 6v14l22 13v5l-22-6v13l6 5v4l-9-2-9 2v-4l6-5V36L7 42v-5l22-13V10c0-3 1-6 3-6z"/></svg>';
  const SIL_HELI = '<svg viewBox="0 0 64 64" fill="currentColor"><path d="M6 14h52v3H6zM30 17h4v6h-4zM20 24h20c6 0 10 5 10 11s-4 9-10 9H26c-5 0-9-3-10-8L4 34v-4l12 1c1-4 2-7 4-7zM24 46h3v5h-3zM38 46h3v5h-3zM16 51h32v3H16z"/></svg>';
  const ARROW = '<svg class="arrow" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l6 18-6-4-6 4z"/></svg>';

  function makeCard(p) {
    const el = document.createElement('article');
    el.className = 'card';
    el.innerHTML = `
      <div class="photo"><div class="sil">${p.cat === 'A7' ? SIL_HELI : SIL_PLANE}</div><img alt="" referrerpolicy="no-referrer">
        <span class="rank" data-f="rank"></span><a class="credit" data-f="credit" target="_blank" rel="noopener"></a></div>
      <div class="body">
        <div class="title"><span class="cs" data-f="cs"></span><span class="route" data-f="route"></span></div>
        <div class="airline" data-f="airline"></div>
        <div class="model" data-f="model"></div>
        <div class="stats">
          <div class="stat"><div class="k">Distance</div><div class="v" data-f="dist"></div></div>
          <div class="stat"><div class="k">Speed</div><div class="v" data-f="spd"></div></div>
          <div class="stat"><div class="k">Altitude</div><div class="v" data-f="alt"></div></div>
          <div class="stat"><div class="k">Heading</div><div class="v">${ARROW}<span data-f="hdg"></span></div></div>
        </div>
        <div class="look"><span data-f="look"></span><span data-f="trend"></span></div>
      </div>`;
    el.f = {};
    el.querySelectorAll('[data-f]').forEach(n => el.f[n.dataset.f] = n);
    el.f.arrow = el.querySelector('.arrow');
    el.f.img = el.querySelector('img');
    el.addEventListener('click', e => cardClick(e, p.hex));
    p.el = el;
    renderInfo(p);
    renderPhoto(p);
    return el;
  }

  function renderInfo(p) {
    const el = p.el; if (!el) return;
    const rt = p.info?.route;
    el.f.cs.textContent = p.callsign || p.reg || p.hex.toUpperCase();
    el.f.route.innerHTML = rt?.from && rt?.to
      ? `<b>${esc(rt.from.code)}</b> → <b>${esc(rt.to.code)}</b>`
      : esc(p.reg && p.callsign && p.reg !== p.callsign ? p.reg : '');
    el.f.route.title = rt?.from && rt?.to ? `${rt.from.city || rt.from.name} → ${rt.to.city || rt.to.name}` : '';
    el.f.airline.textContent = airlineOf(p) || CATEGORIES[p.cat] || 'Unknown operator';
    const maker = makerOf(p), model = modelOf(p);
    const bits = [[maker, model].filter(Boolean).join(' ') || CATEGORIES[p.cat] || 'Unknown type'];
    if (p.reg && rt?.from) bits.push(p.reg);
    if (p.year) bits.push(p.year);
    el.f.model.textContent = bits.join(' · ');
  }

  function renderPhoto(p) {
    const el = p.el; if (!el) return;
    const ph = p.info?.photo;
    if (!ph?.src) return;
    const img = el.f.img;
    if (img.dataset.src !== ph.src) {
      img.dataset.src = ph.src;
      img.onload = () => { img.classList.add('ok'); el.querySelector('.sil').hidden = true; };
      img.onerror = () => { if (ph.fallback && img.src !== ph.fallback) img.src = ph.fallback; else img.remove(); };
      img.src = ph.src;
      el.f.credit.textContent = !ph.credit ? '' : ph.credit === 'Wikipedia' ? 'Image: Wikipedia' : `© ${ph.credit}`;
      el.f.credit.href = ph.link || '#';
    }
  }

  function fmtDist(km) {
    const v = km / S.units.km;
    return `${v < 10 ? v.toFixed(2) : v.toFixed(1)}<small>${S.units.dist}</small>`;
  }
  function fmtAlt(p) {
    if (p.onGround) return 'Ground';
    if (p.alt == null) return '—';
    const v = Math.round(p.alt * S.units.ft);
    const trend = Math.abs(p.vrate) > 250 ? `<span class="trend ${p.vrate > 0 ? 'up' : 'down'}">${p.vrate > 0 ? '↑' : '↓'}</span>` : '';
    return `${v.toLocaleString()}<small>${S.units.alt}</small>${trend}`;
  }

  function updateCard(p, m, rank) {
    const f = p.el.f;
    f.rank.textContent = rank === 0 ? 'Closest' : `#${rank + 1}`;
    f.dist.innerHTML = fmtDist(m.km);
    f.spd.innerHTML = p.gs != null ? `${Math.round(p.gs * S.units.kt)}<small>${S.units.spd}</small>` : '—';
    f.alt.innerHTML = fmtAlt(p);
    if (p.track != null) {
      f.hdg.textContent = `${compass(p.track)} ${String(Math.round(p.track) % 360).padStart(3, '0')}°`;
      // keep rotation continuous to avoid spinning the long way round
      const prev = p.rot ?? p.track;
      let d = ((p.track - (prev % 360)) + 540) % 360 - 180;
      p.rot = prev + d;
      f.arrow.style.transform = `rotate(${p.rot}deg)`;
    } else f.hdg.textContent = '—';
    const look = m.elev == null ? `Bearing <b>${compass(m.brg)} ${Math.round(m.brg)}°</b>`
      : m.elev > 75 ? '<b>Directly overhead</b>'
      : `Look <b>${compass(m.brg)}</b>, <b>${Math.max(0, Math.round(m.elev))}°</b> above the horizon`;
    f.look.innerHTML = look;
    const r = m.rate;
    f.trend.innerHTML = p.onGround || Math.abs(r) < 40 ? (p.onGround ? '' : 'Passing by')
      : r < 0 ? '<span class="trend up">Approaching</span>' : '<span class="trend down">Moving away</span>';
    if (p.emergency) f.trend.innerHTML = `<span class="trend down">⚠ ${esc(p.emergency)}</span>`;
  }

  function removePlane(p) {
    S.planes.delete(p.hex);
    if (S.selected === p.hex) S.selected = null;
    if (p.el) { const el = p.el; el.classList.add('leaving'); setTimeout(() => el.remove(), 400); }
  }

  // Put `items` (each {id, el}) into `box` in order. Reorders glide (FLIP); pure reorders at most every 2 s.
  // The card shown in the mobile detail sheet stays there; the list skips it.
  let syncVer = 0;
  const sheet = $('#sheet'), sheetBody = $('#sheetBody');
  function syncCards(box, items, st, now, make) {
    const keys = items.map(x => x.id).join();
    const sameSet = items.length === st.order.length && items.every(x => st.order.includes(x.id));
    if (st.v === syncVer && (keys === st.order.join() || (sameSet && now - st.at < 2000))) return;
    st.at = now; st.v = syncVer;
    const before = new Map(items.filter(x => x.obj.el?.isConnected).map(x => [x.id, x.obj.el.getBoundingClientRect().top]));
    for (const x of items) if (!x.obj.el) { make(x.obj); const el = x.obj.el; el.classList.add('new'); el.addEventListener('animationend', () => el.classList.remove('new'), { once: true }); }
    const vis = items.filter(x => x.obj.el.parentNode !== sheetBody);
    vis.forEach((x, i) => { if (box.children[i] !== x.obj.el) box.insertBefore(x.obj.el, box.children[i] || null); });
    const keep = new Set(vis.map(x => x.obj.el));
    [...box.children].forEach(c => { if (!keep.has(c) && !c.classList.contains('leaving')) c.remove(); });
    items.forEach(x => {
      const t0 = before.get(x.id); if (t0 == null) return;
      const dy = t0 - x.obj.el.getBoundingClientRect().top;
      if (Math.abs(dy) > 1) x.obj.el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 450, easing: 'cubic-bezier(.2,.8,.2,1)' });
    });
    st.order = items.map(x => x.id);
  }

  // ——— Categories: each section collapses to one header line; open, it lists rows nearest first ———
  // A row opens into the full card (desktop) or the bottom detail sheet (mobile).
  const mobileMQ = matchMedia('(max-width: 860px)');
  const isMobile = () => mobileMQ.matches;
  const OPEN = new Set(store.get('openSecs', []));
  let peek = null; // a section opened just to show the selected item (not saved)
  const isOpen = key => OPEN.has(key) || (peek === key && S.selected);
  const kmTxt = km => { const u = km / S.units.km; return `${u < 9.95 ? u.toFixed(1) : Math.round(u)} ${S.units.dist}`; };
  function prepRow(el, color) {
    if (el.row) return;
    el.insertAdjacentHTML('afterbegin', '<div class="row"><i class="dot"></i><span class="rn"></span><span class="rs"></span><span class="rd"></span></div>');
    const r = el.firstElementChild;
    el.row = { n: r.children[1], s: r.children[2], d: r.children[3] };
    if (color) el.style.setProperty('--dc', color);
  }
  const txt = n => n && !n.hidden ? n.textContent.replace(/\s+/g, ' ').trim() : '';
  function fillRow(x) {
    const el = x.obj.el, f = el.f || {};
    el.row.n.textContent = txt(f.cs) || '—';
    const d = x.obj.layer === 'radio' && x.obj.d;
    const sd = (x.obj.layer === 'water' || x.obj.layer === 'sensors') && x.obj.d;
    if (sd) { el.row.s.textContent = [sd.type || SENSOR_KIND[sd.kind]?.label, sensorBrief(sd)].filter(Boolean).join(' · '); el.row.d.textContent = kmTxt(x.m.km); return; }
    el.row.s.textContent = d ? [freqTxt(d.freq), d.city].filter(Boolean).join(' · ') || txt(f.route) : txt(f.airline) || txt(f.model) || txt(f.route);
    const km = x.m?.km ?? x.l?.rangeKm;
    el.row.d.textContent = km == null ? '' : kmTxt(km);
  }
  // Show `arr` (sorted, nearest first) in section `key`. Collapsed: no rows, but the nearest one is named in the
  // header, and the selected item still gets a live card (for the sheet). `sel` = selected item outside `arr`.
  function place(key, arr, st, now, make, upd, color, sel) {
    const open = isOpen(key);
    const mk = o => { make(o); prepRow(o.el, color); };
    syncCards($(`#${key}Cards`), open ? arr : [], st, now, mk);
    sel = sel || arr.find(x => x.id === S.selected);
    const list = open ? [...arr] : [arr[0], sel].filter(Boolean);
    if (sel && !list.includes(sel)) list.push(sel);
    for (const x of list) {
      if (!x.obj.el) mk(x.obj); else prepRow(x.obj.el, color);
      upd(x, arr.indexOf(x)); fillRow(x);
      x.obj.el.classList.toggle('sel', x.id === S.selected);
    }
    const sec = $(`#${key}Sec`);
    sec.classList.toggle('open', !!open);
    sec.querySelector('.sec-h').setAttribute('aria-expanded', !!open);
    const near = arr[0]?.obj.el?.row;
    sec.querySelector('.near').textContent = !open && near ? `${near.n.textContent} · ${near.d.textContent}` : '';
    if (S.scrollTo && open) {
      const t = arr.find(x => x.id === S.scrollTo)?.obj.el;
      if (t?.closest('#list')) { S.scrollTo = null; t.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
    }
  }
  function cardClick(e, id) {
    if (e.target.closest('a, button, video, iframe, input, select')) return;
    if (e.currentTarget.parentNode === sheetBody) return; // the sheet closes with its own controls
    select(S.selected === id ? null : id);
  }
  function keyOf(id) {
    if (!id) return null;
    if (S.planes.has(id)) return 'plane';
    if (id.startsWith('sat:')) return 'sat';
    const layer = id.slice(0, id.indexOf(':')), it = G[layer]?.items.get(id);
    if (!it) return null;
    return layer === 'radio' ? (RADIO_GROUPS.find(g => g.test(it.d))?.key || null) : layer;
  }
  function objOf(id) {
    if (!id) return null;
    return S.planes.get(id) || S.sats.get(id) || G[id.slice(0, id.indexOf(':'))]?.items.get(id) || null;
  }
  // Set up section headers as toggles.
  for (const sec of document.querySelectorAll('#list .sec')) {
    const h = sec.querySelector('h3'), key = sec.id.replace(/Sec$/, '');
    h.innerHTML = `<button type="button" class="sec-h" aria-expanded="false"><svg class="chev" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg><span class="sec-l" id="${h.id}">${h.textContent}</span><span class="near"></span></button>`;
    h.removeAttribute('id');
    h.firstChild.onclick = () => {
      if (isOpen(key)) { OPEN.delete(key); if (peek === key) peek = null; } else OPEN.add(key);
      store.set('openSecs', [...OPEN]); syncVer++; lastList = 0;
    };
  }

  // Mobile detail sheet: holds the selected item's live card.
  function syncSheet() {
    const el = isMobile() && objOf(S.selected)?.el;
    if (el) {
      if (el.parentNode !== sheetBody) { sheetBody.replaceChildren(el); sheetBody.scrollTop = 0; syncVer++; }
      if (sheet.hidden) { sheet.hidden = false; sheet.style.transform = ''; sheet.classList.remove('in'); void sheet.offsetWidth; sheet.classList.add('in'); }
    } else if (!sheet.hidden || sheetBody.firstChild) {
      sheetBody.firstChild?.remove(); sheet.hidden = true; syncVer++;
    }
  }
  $('#sheetClose').onclick = () => select(null);
  { // drag the handle down to dismiss
    const grab = $('#sheetGrab'); let y0 = null, dy = 0;
    grab.addEventListener('pointerdown', e => { y0 = e.clientY; dy = 0; grab.setPointerCapture(e.pointerId); sheet.style.transition = 'none'; });
    grab.addEventListener('pointermove', e => { if (y0 == null) return; dy = Math.max(0, e.clientY - y0); sheet.style.transform = `translateY(${dy}px)`; });
    const end = () => { if (y0 == null) return; y0 = null; sheet.style.transition = ''; if (dy > 70) select(null); else sheet.style.transform = ''; };
    grab.addEventListener('pointerup', end); grab.addEventListener('pointercancel', end);
  }

  const planeList = { order: [], at: 0 };
  let planeCount = 0;
  function layoutList() {
    const now = performance.now();
    $('#planeSec').hidden = !S.showPlanes;
    if (!S.showPlanes) { planeCount = 0; visibleHexes = new Set(); return; }
    const every = [...S.planes.values()].map(p => ({ id: p.hex, obj: p, p, m: metrics(p, now) }));
    const arr = every.filter(x => x.m.km <= viewKm()).sort((a, b) => a.m.km - b.m.km);
    const sel = arr.some(x => x.id === S.selected) ? null : every.find(x => x.id === S.selected);
    place('plane', arr, planeList, now, makeCard, (x, i) => updateCard(x.p, x.m, i), '#8fe3ff', sel);
    planeCount = arr.length;
    $('#planeHead').textContent = `Aircraft · ${planeCount}`;
    $('#planeNone').hidden = planeCount > 0 || !S.lastOk;
    $('#planeNone').textContent = `No aircraft within ${Math.round(viewKm() / S.units.km)} ${S.units.dist} right now.`;
    visibleHexes = new Set(arr.map(x => x.id));
  }
  let visibleHexes = new Set();

  function updateCounts() {
    const bits = [];
    if (S.showPlanes) bits.push(planeCount === 1 ? '1 aircraft' : `${planeCount} aircraft`);
    if (S.showTrains) bits.push(G.trains.count === 1 ? '1 train' : `${G.trains.count} trains`);
    if (S.showBalloons) bits.push(G.balloons.count === 1 ? '1 balloon' : `${G.balloons.count} balloons`);
    if (S.showSats) bits.push(satCount === 1 ? '1 satellite' : `${satCount} satellites`);
    if (!bits.length) for (const [id, noun] of [['radio', 'radio'], ['webcams', 'webcams'], ['cams', 'traffic cams'], ['sensors', 'sensors'], ['water', 'water gauges'], ['alpr', 'plate readers'], ['wildlife', 'wildlife sightings'], ['safety', 'calls & crimes'], ['traffic', 'traffic events'], ['fires', 'fires'], ['hazards', 'hazards'], ['buoys', 'buoys']])
      if (S[LAYER_DEFS[id].key] && !((id === 'safety' || id === 'traffic') && G[id].extra && !G[id].extra.covered)) bits.push(`${G[id].count} ${G[id].count === 1 && !noun.includes('&') ? noun.replace(/s\b(?!.*s\b)/, '').replace(/s$/, '') : noun}`);
    $('#count').textContent = bits.join(' · ') || 'All layers off';
    $('#empty').hidden = Object.values(LAYER_KEYS).some(k => S[k]);
    const counts = { planes: planeCount, trains: G.trains.count, balloons: G.balloons.count, sats: satCount, cams: G.cams.count, webcams: G.webcams.count, alpr: G.alpr.count, sensors: G.sensors.count, water: G.water.count, radio: G.radio.count, wildlife: G.wildlife.count, safety: G.safety.count, traffic: G.traffic.count, fires: G.fires.count, hazards: G.hazards.count, buoys: G.buoys.count };
    for (const k in counts) { const n = document.querySelector(`[data-count="${k}"]`); if (n) n.textContent = counts[k] || ''; }
  }

  function select(id) {
    S.selected = id;
    let target = null;
    for (const p of S.planes.values()) { p.el?.classList.toggle('sel', p.hex === id); if (p.hex === id) target = p.el; }
    for (const s of S.sats.values()) { s.el?.classList.toggle('sel', s.id === id); if (s.id === id) target = s.el; }
    for (const k in G) for (const it of G[k].items.values()) { it.el?.classList.toggle('sel', it.id === id); if (it.id === id) target = it.el; }
    // desktop: open the item's section (just for now) and bring its card into view; mobile: the sheet shows it
    const key = keyOf(id);
    if (key && !isMobile()) { if (!OPEN.has(key)) peek = key; S.scrollTo = id; }
    if (!id) peek = null;
    syncVer++; lastList = 0;
  }

  // ——— Satellites ———
  // Positions come from window.SatLayer (sats.js, SGP4). A full scan every 3 s finds what is above the
  // horizon; the listed ones are re-computed 4× a second for the cards and every frame for the radar.
  let satCount = 0, satTimer = null, satLoading = null;
  const satList = { order: [], at: 0 };
  const SAT_MAX = 30; // cards; the radar shows every one
  const SAT_FILTERS = { all: 'All satellites', bright: 'Bright & space stations', station: 'Space stations', starlink: 'Starlink', oneweb: 'OneWeb',
    nav: 'Navigation (GPS, Galileo…)', weather: 'Weather', other: 'Everything else' };
  const satKeep = sat => S.satFilter === 'all' || (S.satFilter === 'bright' ? sat.bright || sat.cat === 'station' : sat.cat === S.satFilter);
  const notable = sat => sat.cat === 'station' || sat.bright;

  async function startSats() {
    clearTimeout(satTimer);
    if (!S.showSats || !S.me) return;
    if (!window.SatLayer) { S.satState = 'loading'; return; } // sats.js (a module) is still loading; 'satlayer-ready' restarts us
    if (!SatLayer.count) {
      S.satState = 'loading';
      satLoading = satLoading || SatLayer.load().catch(e => { S.satError = 'Satellite orbits unavailable right now; trying again in a minute'; throw e; });
      try { await satLoading; } catch { satLoading = null; S.satState = 'error'; satTimer = setTimeout(startSats, 60000); return; }
    }
    S.satState = 'ok'; S.satError = '';
    if (!['bright', 'station'].includes(S.satFilter)) SatLayer.loadFull();
    scanSats();
  }
  function scanSats() {
    clearTimeout(satTimer);
    if (!S.showSats || !S.me || !SatLayer.count) return;
    const date = new Date();
    S.sunEl = SatLayer.sunElevation(S.me, date);
    const up = S.satView === 'sky' ? SatLayer.scan(S.me, date, S.satMinEl - 2, satKeep) // small margin so rising ones appear smoothly
      : SatLayer.scanOver(S.me, date, viewKm() + 60, satKeep); // low orbits cover ~25 km between scans
    const ids = new Set();
    for (const sat of up) {
      ids.add(sat.id);
      if (!S.sats.has(sat.id)) S.sats.set(sat.id, { id: sat.id, sat, el: null, info: {}, path: null, pathAt: 0 }); // details load when a card is made
    }
    for (const [id, s] of S.sats) if (!ids.has(id)) removeSat(s);
    satTimer = setTimeout(scanSats, 3000);
  }
  function removeSat(s) {
    S.sats.delete(s.id);
    if (S.selected === s.id) S.selected = null;
    if (s.el) { const el = s.el; el.classList.add('leaving'); setTimeout(() => el.remove(), 400); }
  }
  function clearSats() { for (const s of [...S.sats.values()]) removeSat(s); satList.order = []; }
  window.addEventListener('satlayer-ready', () => startSats());
  window.addEventListener('satlayer-updated', () => { if (S.showSats && S.me && SatLayer.count) scanSats(); });

  function queueSatLookup(s) {
    const n = s.sat.norad;
    enqueue(s, async () => {
      if (!S.sats.has(s.id)) return;
      let cat = cacheGet('satcat:' + n, 24 * 30);
      if (cat === undefined) {
        const j = await getJSON(`https://celestrak.org/satcat/records.php?CATNR=${n}&FORMAT=json`).catch(() => undefined);
        if (j === undefined) return;
        const r = Array.isArray(j) ? j[0] : null;
        cat = r ? { type: r.OBJECT_TYPE, owner: r.OWNER, launch: r.LAUNCH_DATE, site: r.LAUNCH_SITE, rcs: r.RCS } : null;
        cacheSet('satcat:' + n, cat);
      }
      s.info.cat = cat;
      renderSatInfo(s);
    });
    const title = satWikiTitle(s.sat.name);
    if (title) enqueue(s, async () => {
      if (!S.sats.has(s.id)) return;
      let w = cacheGet('wiki2:' + title, 24 * 14);
      if (w === undefined) {
        const j = await getJSON(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`).catch(() => undefined);
        if (j === undefined) return;
        const thumb = j?.thumbnail?.source, orig = j?.originalimage;
        // Wikimedia only resizes to fixed widths, so use the original when it's modest and the API thumbnail otherwise.
        const src = orig?.source && orig.width <= 1600 && !/\.(tiff?|svg)(\?|$)/i.test(orig.source) ? orig.source : thumb;
        w = src ? { src, fallback: thumb !== src ? thumb : null, link: j.content_urls?.desktop?.page, credit: 'Wikipedia', desc: j.description } : null;
        cacheSet('wiki2:' + title, w);
      }
      s.info.photo = w;
      renderPhoto(s);
    });
  }

  const SIL_SAT = '<svg viewBox="0 0 64 64" fill="currentColor"><path d="M26 26h12v12H26z"/><path d="M4 28h18v8H4zM42 28h18v8H42z" opacity=".75"/><path d="M30 18h4v8h-4z"/><circle cx="32" cy="15" r="4"/></svg>';

  const SIL_ROCKET = '<svg viewBox="0 0 64 64" fill="currentColor"><path d="M32 4c6 6 8 14 8 22v20H24V26c0-8 2-16 8-22z"/><path d="M24 34l-8 10v8l8-4zM40 34l8 10v8l-8-4z" opacity=".75"/><path d="M27 50h10l-2 8h-6z" opacity=".6"/></svg>';
  // "CSS (WENTIAN)" -> "Wentian", "SHENZHOU-24 (SZ-24)" -> "Shenzhou-24", "SOYUZ-MS 28" -> "Soyuz-MS 28"
  function dockName(n) {
    const m = n.match(/^(?:ISS|CSS) \((.+)\)$/);
    const base = m ? m[1] : n.replace(/\s*\(.*\)\s*/, '');
    return base.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_, a, b) => a + b.toUpperCase()).replace(/\bMs\b/, 'MS');
  }
  function satName(s) { return SAT_NICKNAMES[s.sat.norad] || s.sat.name; }
  function satKind(s) {
    const c = s.info.cat, n = s.sat.name;
    if (s.sat.group === 'stations' && /ISS|CSS|TIANGONG|TIANHE/.test(n)) return 'Space station';
    if (c?.type && SAT_TYPES[c.type]) return SAT_TYPES[c.type];
    return /R\/B/.test(n) ? 'Rocket body' : /DEB/.test(n) ? 'Debris' : 'Satellite';
  }

  function makeSatCard(s) {
    const el = document.createElement('article');
    el.className = 'card sat';
    el.innerHTML = `
      <div class="photo"><div class="sil">${/R\/B/.test(s.sat.name) ? SIL_ROCKET : SIL_SAT}</div><img alt="" referrerpolicy="no-referrer">
        <span class="rank" data-f="rank"></span><a class="credit" data-f="credit" target="_blank" rel="noopener"></a></div>
      <div class="body">
        <div class="title"><span class="cs" data-f="cs"></span><span class="route" data-f="route"></span></div>
        <div class="airline" data-f="airline"></div>
        <div class="model" data-f="model"></div>
        <div class="model docked" data-f="docked" hidden></div>
        <div class="stats">
          <div class="stat"><div class="k">Range</div><div class="v" data-f="dist"></div></div>
          <div class="stat"><div class="k">Speed</div><div class="v" data-f="spd"></div></div>
          <div class="stat"><div class="k">Altitude</div><div class="v" data-f="alt"></div></div>
          <div class="stat"><div class="k">Heading</div><div class="v">${ARROW}<span data-f="hdg"></span></div></div>
        </div>
        <div class="look"><span data-f="look"></span><span data-f="trend"></span></div>
        <div class="look vis" data-f="vis"></div>
      </div>`;
    el.f = {};
    el.querySelectorAll('[data-f]').forEach(n => el.f[n.dataset.f] = n);
    el.f.arrow = el.querySelector('.arrow');
    el.f.img = el.querySelector('img');
    el.addEventListener('click', e => cardClick(e, s.id));
    s.el = el;
    if (!s.lookedUp) { s.lookedUp = true; queueSatLookup(s); }
    renderSatInfo(s);
    renderPhoto(s);
    return el;
  }

  function renderSatInfo(s) {
    const el = s.el; if (!el) return;
    const c = s.info.cat, sat = s.sat;
    el.f.cs.textContent = satName(s);
    el.f.cs.title = sat.name;
    el.f.route.textContent = `#${sat.norad}`;
    el.f.route.title = `NORAD catalog number · international designator ${sat.objectId}`;
    const owner = c?.owner ? (SAT_OWNERS[c.owner] || c.owner) : '';
    el.f.airline.textContent = [satKind(s), owner].filter(Boolean).join(' · ');
    const launched = c?.launch ? new Date(c.launch + 'T00:00:00Z').toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })
      : (sat.objectId || '').slice(0, 4);
    el.f.model.textContent = [launched && `Launched ${launched}`, `Orbits every ${Math.round(sat.period)} min`, `${sat.incl.toFixed(1)}° inclination`]
      .filter(Boolean).join(' · ');
  }

  function updateSatCard(s, l, rank) {
    const f = s.el.f;
    f.rank.textContent = rank === 0 ? 'Highest in the sky' : `#${rank + 1}`;
    f.dist.innerHTML = `${Math.round(l.rangeKm / S.units.km).toLocaleString()}<small>${S.units.dist}</small>`;
    f.spd.innerHTML = `${Math.round(l.speedKms * 3600 / S.units.km).toLocaleString()}<small>${S.units.spd}</small>`;
    f.alt.innerHTML = `${Math.round(l.altKm / S.units.km).toLocaleString()}<small>${S.units.dist}</small>`;
    if (l.track != null) {
      f.hdg.textContent = `${compass(l.track)} ${String(Math.round(l.track) % 360).padStart(3, '0')}°`;
      const prev = s.rot ?? l.track;
      s.rot = prev + (((l.track - (prev % 360)) + 540) % 360 - 180);
      f.arrow.style.transform = `rotate(${s.rot}deg)`;
    }
    f.look.innerHTML = l.el > 80 ? '<b>Directly overhead</b>' : `Look <b>${compass(l.az)}</b>, <b>${Math.round(l.el)}°</b> above the horizon`;
    f.trend.innerHTML = l.rising ? '<span class="trend up">Rising</span>' : '<span class="trend down">Setting</span>';
    const docked = (s.docked || []).map(d => dockName(d.sat.name));
    f.docked.hidden = !docked.length;
    f.docked.textContent = docked.length ? `With ${docked.join(', ')}` : '';
    // Naked-eye visibility: the satellite must be in sunlight while your sky is dark.
    const dark = S.sunEl < -6;
    f.vis.innerHTML = !l.sunlit ? '<span>In Earth’s shadow · not visible</span>'
      : dark ? '<span class="vis-on">● Sunlit against a dark sky · may be visible now</span>'
      : '<span>Sunlit, but your sky is too bright to see it</span>';
  }

  function satLive(s, date) {
    const l = SatLayer.look(s.sat, S.me, date);
    if (!l) return null;
    const ahead = SatLayer.look(s.sat, S.me, new Date(date.getTime() + 10000), false);
    l.rising = ahead ? ahead.el > l.el : false;
    l.track = SatLayer.groundTrack(s.sat, date);
    return l;
  }

  // Over-this-area view: the satellite's ground point is inside the view. Sky view: high enough above the horizon.
  const satShown = l => S.satView === 'sky' ? l.el >= S.satMinEl : l.lat != null && distKm(S.me, l) <= viewKm();
  function layoutSats() {
    $('#satSec').hidden = !S.showSats;
    if (!S.showSats || !window.SatLayer || !SatLayer.count) {
      satCount = 0;
      $('#satNone').hidden = !S.showSats;
      $('#satNone').textContent = S.satError || 'Loading satellite orbits…';
      $('#satHead').textContent = 'Satellites';
      return;
    }
    const date = new Date(), now = performance.now();
    const live = [];
    for (const s of S.sats.values()) {
      const l = satLive(s, date);
      s.live = l; s.dockedTo = null;
      if (l && satShown(l)) live.push({ id: s.id, obj: s, l, docked: [] });
    }
    // Station modules and docked ships fly together: show one card per stack, led by the core module.
    const lead = x => (SAT_NICKNAMES[x.obj.sat.norad] ? 0 : /ZARYA|TIANHE/.test(x.obj.sat.name) ? 1 : x.obj.sat.group === 'stations' ? 2 : 3);
    live.sort((a, b) => lead(a) - lead(b));
    const all = [], hosts = [];
    for (const x of live) {
      // only station stacks dock, so only they are checked
      const host = x.obj.sat.group === 'stations' && hosts.find(y => Math.abs(y.l.rangeKm - x.l.rangeKm) < 15 && Math.abs(y.l.el - x.l.el) < 1
        && Math.abs(((y.l.az - x.l.az + 540) % 360) - 180) < 1);
      if (host) { host.docked.push(x.obj); x.obj.dockedTo = host.id; continue; }
      all.push(x);
      if (x.obj.sat.group === 'stations') hosts.push(x);
    }
    all.sort((a, b) => b.l.el - a.l.el);
    all.forEach(x => { x.obj.docked = x.docked; });
    // cards: every station and bright object, then the highest of the rest
    const pick = new Set(all.filter(x => notable(x.obj.sat)).slice(0, SAT_MAX));
    for (const x of all) { if (pick.size >= SAT_MAX) break; pick.add(x); }
    const sel = all.find(x => x.id === S.selected); if (sel) pick.add(sel);
    const arr = all.filter(x => pick.has(x)).sort((a, b) => a.l.rangeKm - b.l.rangeKm);
    place('sat', arr, satList, now, makeSatCard, x => updateSatCard(x.obj, x.l, all.indexOf(x)), '#c4a5ff');
    satCount = all.length;
    $('#satHead').textContent = `Satellites · ${satCount.toLocaleString()}`;
    const loadingFull = SatLayer.fullState === 'pending', fullErr = SatLayer.fullState === 'error' ? SatLayer.fullError : '';
    const which = S.satFilter === 'all' ? 'tracked satellites' : `satellites in “${SAT_FILTERS[S.satFilter]}”`;
    const notes = [];
    if (!satCount) notes.push(S.satView === 'sky' ? `None of the ${which} is more than ${S.satMinEl}° above your horizon right now.`
      : `None of the ${which} is directly over this area right now. They pass quickly: zoom out, or switch to Whole sky in the radius menu to see every one above your horizon.`);
    else if (all.length > arr.length) notes.push(`Showing ${arr.length} of ${satCount.toLocaleString()}: space stations and bright satellites first, then the highest. Every one is on the radar.`);
    if (loadingFull) notes.push('Loading the full catalog (about 17,000 satellites)…');
    if (fullErr) notes.push(`Full catalog unavailable (${fullErr}); showing bright satellites and stations only.`);
    $('#satNone').hidden = !notes.length;
    $('#satNone').textContent = notes.join(' ');
  }

  // ——— Trains & weather balloons ———
  // Both come through our own /api (Firebase function or server.js), which trims the national feeds to what's near you.
  const API_BASE = API.replace(/\/api\/aircraft$/, '');
  const BALLOON_LIST_KM = 250; // balloons are rare, so list them well beyond the radar radius
  const LAYER_DEFS = {
    trains: { label: 'Trains', key: 'showTrains', color: '#6fe0b0', url: '/api/trains', every: 60000, listKey: 'trains' },
    balloons: { label: 'Weather balloons', key: 'showBalloons', color: '#ffb3d1', url: '/api/balloons', every: 30000, listKey: 'balloons' },
    webcams: { label: 'Webcams', key: 'showWebcams', color: '#ff9f43', url: '/api/webcams', every: 10 * 60000, listKey: 'cams', static: true },
    cams: { label: 'Traffic cams', key: 'showCams', color: '#5fb3ff', url: '/api/cams', every: 15 * 60000, listKey: 'cams', static: true },
    alpr: { label: 'Plate readers', key: 'showAlpr', color: '#ff6b5e', url: '/api/alpr', every: 60 * 60000, listKey: 'sites', static: true },
    sensors: { label: 'Sensors', key: 'showSensors', color: '#9be564', url: '/api/sensors', every: 2 * 60000, listKey: 'sensors', static: true },
    water: { label: 'Water gauges', key: 'showWater', color: '#5fc8e8', url: '/api/water', every: 5 * 60000, listKey: 'sensors', static: true },
    radio: { label: 'Radio', key: 'showRadio', color: '#e879f9', url: '/api/radio', every: 30 * 60000, listKey: 'stations', static: true },
    wildlife: { label: 'Wildlife', key: 'showWildlife', color: '#e8b86d', url: '/api/wildlife', every: 10 * 60000, listKey: 'animals', static: true },
    traffic: { label: 'Traffic events', key: 'showTraffic', color: '#ffa94d', url: '/api/traffic', every: 90000, listKey: 'events', static: true },
    fires: { label: 'Wildfires', key: 'showFires', color: '#ff7043', url: '/api/fires', every: 10 * 60000, listKey: 'fires', static: true, far: true },
    hazards: { label: 'Hazards & warnings', key: 'showHazards', color: '#ffd166', url: '/api/hazards', every: 3 * 60000, listKey: 'events', static: true, far: true },
    buoys: { label: 'Ocean buoys', key: 'showBuoys', color: '#4dd0e1', url: '/api/buoys', every: 10 * 60000, listKey: 'buoys', static: true, far: true },
    safety: { label: 'Public safety', key: 'showSafety', color: '#ff5e7a', url: '/api/safety', every: 3 * 60000, listKey: 'incidents', static: true },
  };
  const G = {};
  for (const id in LAYER_DEFS) G[id] = { items: new Map(), list: { order: [], at: 0 }, lists: {}, timer: null, lastOk: 0, error: '', extra: null, count: 0 };

  async function pollLayer(id) {
    const L = LAYER_DEFS[id], st = G[id];
    clearTimeout(st.timer);
    if (!S.me || !S[L.key]) return;
    if (!document.hidden) {
      const me = S.me, tok = st.tok = (st.tok || 0) + 1, gen = viewGen;
      if (st.gen !== gen) LOADING.add(id); // only the first load after the view changes shows the spinner
      const done = () => { if (st.tok === tok) LOADING.delete(id); };
      try {
        const km = L.static ? staticKm() : null;
        const r = await fetch(`${API_BASE}${L.url}?lat=${me.lat.toFixed(3)}&lon=${me.lon.toFixed(3)}${km ? '&km=' + km : ''}${VIA}`, { cache: 'no-store' });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || r.status);
        if (!S[L.key] || S.me !== me) return done();
        ingestLayer(id, j);
        st.lastOk = Date.now(); st.error = ''; st.km = km;
        if (!j.pending?.length) st.gen = gen;
        if (j.pending?.length) { st.timer = setTimeout(() => pollLayer(id), 12000); return; } // still loading: keep the spinner
        done();
      } catch { st.error = `${L.label} feed unavailable`; done(); }
    }
    st.timer = setTimeout(() => pollLayer(id), L.every);
  }
  function ingestLayer(id, j) {
    const st = G[id], seen = new Set();
    for (const d of j[LAYER_DEFS[id].listKey] || []) {
      if (typeof d.lat !== 'number' || typeof d.lon !== 'number') continue;
      const key = id + ':' + d.id;
      seen.add(key);
      let it = st.items.get(key);
      if (!it) { it = { id: key, layer: id, el: null, info: {}, d }; st.items.set(key, it); if (!LAYER_DEFS[id].static) lookupLayerPhoto(it); }
      it.d = d;
      if (it.el) { if (id === 'radio') renderRadio(it); else if (id === 'sensors' || id === 'water') renderSensor(it); else if (id === 'safety') renderSafety(it); else if (it.el?._render) it.el._render(it); else if (!LAYER_DEFS[id].static) renderLayerInfo(it); }
    }
    for (const [k, it] of st.items) if (!seen.has(k)) removeLayerItem(id, it);
    st.extra = j;
  }
  function removeLayerItem(id, it) {
    G[id].items.delete(it.id);
    if (it.el && (id === 'cams' || id === 'webcams')) camSeen.unobserve(it.el);
    if (S.selected === it.id) S.selected = null;
    if (it.el) { const el = it.el; el.classList.add('leaving'); setTimeout(() => el.remove(), 400); }
  }
  function clearLayer(id) {
    const st = G[id];
    if (id === 'radio' && NP.id && !S.showRadio) stopStream();
    clearTimeout(st.timer);
    for (const it of [...st.items.values()]) removeLayerItem(id, it);
    st.list.order = []; st.lists = {}; st.lastOk = 0; st.tok = (st.tok || 0) + 1; st.gen = null; LOADING.delete(id); st.extra = null; st.error = '';
  }

  // Photos: the train's route (or operator) and, for balloons, the radiosonde article, from Wikipedia.
  async function wikiPhoto(title) {
    let w = cacheGet('wiki2:' + title, 24 * 14);
    if (w !== undefined) return w;
    const j = await getJSON(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`).catch(() => undefined);
    if (j === undefined) return null;
    const thumb = j?.type === 'standard' ? j.thumbnail?.source : null, orig = j?.originalimage;
    const src = !thumb ? null : orig?.source && orig.width <= 1600 && !/\.(tiff?|svg)(\?|$)/i.test(orig.source) ? orig.source : thumb;
    w = src ? { src, fallback: thumb !== src ? thumb : null, link: j.content_urls?.desktop?.page, credit: 'Wikipedia' } : null;
    cacheSet('wiki2:' + title, w);
    return w;
  }
  const PROVIDER_PAGE = { Amtrak: 'Amtrak', Via: 'Via_Rail', Brightline: 'Brightline' };
  function lookupLayerPhoto(it) {
    enqueue(it, async () => {
      if (!G[it.layer].items.has(it.id)) return;
      const d = it.d;
      if (it.layer === 'balloons') it.info.photo = await wikiPhoto('Radiosonde');
      else {
        // "Vermonter" is a person from Vermont; "Vermonter (train)" is the train, so try the "(train)" page first.
        const t = d.route ? d.route.replace(/ /g, '_') : '';
        const own = d.provider === 'Amtrak' && t ? (await wikiPhoto(t + '_(train)')) || await wikiPhoto(t) : null;
        it.info.photo = own || await wikiPhoto(PROVIDER_PAGE[d.provider] || 'Amtrak');
      }
      renderPhoto(it);
    });
  }

  const SIL_TRAIN = '<svg viewBox="0 0 64 64" fill="currentColor"><path d="M20 6h24c5 0 9 4 9 9v27c0 4-3 7-7 7H18c-4 0-7-3-7-7V15c0-5 4-9 9-9zm-1 9v12h26V15zm2 22a3 3 0 1 0 0 6 3 3 0 0 0 0-6zm22 0a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"/><path d="M18 51h6l-5 8h-5zM40 51h6l5 8h-5z" opacity=".7"/></svg>';
  const SIL_BALLOON = '<svg viewBox="0 0 64 64" fill="currentColor"><ellipse cx="32" cy="22" rx="15" ry="17"/><path d="M31 39h2v13h-2z" opacity=".7"/><rect x="27" y="52" width="10" height="7" rx="1.5"/></svg>';
  const PROVIDER_NAME = { Amtrak: 'Amtrak', Via: 'VIA Rail', Brightline: 'Brightline' };

  function makeLayerCard(it) {
    const el = document.createElement('article');
    el.className = 'card ' + it.layer;
    el.innerHTML = `
      <div class="photo"><div class="sil">${it.layer === 'trains' ? SIL_TRAIN : SIL_BALLOON}</div><img alt="" referrerpolicy="no-referrer">
        <span class="rank" data-f="rank"></span><a class="credit" data-f="credit" target="_blank" rel="noopener"></a></div>
      <div class="body">
        <div class="title"><span class="cs" data-f="cs"></span><span class="route" data-f="route"></span></div>
        <div class="airline" data-f="airline"></div>
        <div class="model" data-f="model"></div>
        <div class="stats">
          <div class="stat"><div class="k" data-f="k1"></div><div class="v" data-f="v1"></div></div>
          <div class="stat"><div class="k" data-f="k2"></div><div class="v" data-f="v2"></div></div>
          <div class="stat"><div class="k" data-f="k3"></div><div class="v" data-f="v3"></div></div>
          <div class="stat"><div class="k" data-f="k4"></div><div class="v">${ARROW}<span data-f="hdg"></span></div></div>
        </div>
        <div class="look"><span data-f="look"></span><span data-f="trend"></span></div>
        <div class="look vis" data-f="vis"></div>
      </div>`;
    el.f = {};
    el.querySelectorAll('[data-f]').forEach(n => el.f[n.dataset.f] = n);
    el.f.arrow = el.querySelector('.arrow');
    el.f.img = el.querySelector('img');
    el.addEventListener('click', e => cardClick(e, it.id));
    it.el = el;
    renderLayerInfo(it);
    renderPhoto(it);
    return el;
  }

  const clock = iso => iso ? new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
  const ago = iso => { const m = Math.round((Date.now() - new Date(iso)) / 60000); return !isFinite(m) ? '' : m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; };
  const trainNum = d => String(d.num || '').replace(/^[a-z]/i, '');
  const altFromM = m => S.units.alt === 'm' ? `${Math.round(m).toLocaleString()}<small>m</small>` : `${Math.round(m / M_PER_FT).toLocaleString()}<small>ft</small>`;
  const altTxtM = m => S.units.alt === 'm' ? `${Math.round(m / 100) / 10} km` : `${Math.round(m / M_PER_FT / 1000)}k ft`;
  const spdFromKmh = kmh => `${Math.round(kmh / S.units.km)}<small>${S.units.spd}</small>`;
  function setArrow(it, f, deg) {
    if (deg == null) { f.arrow.style.visibility = 'hidden'; return; }
    f.arrow.style.visibility = '';
    const prev = it.rot ?? deg;
    it.rot = prev + (((deg - (prev % 360)) + 540) % 360 - 180);
    f.arrow.style.transform = `rotate(${it.rot}deg)`;
  }

  function renderLayerInfo(it) {
    const f = it.el?.f; if (!f) return;
    const d = it.d;
    if (it.layer === 'trains') {
      f.cs.textContent = `${d.route} ${trainNum(d)}`;
      f.route.innerHTML = d.from?.code && d.to?.code ? `<b>${esc(d.from.code)}</b> → <b>${esc(d.to.code)}</b>` : '';
      f.route.title = d.from?.name && d.to?.name ? `${d.from.name} → ${d.to.name}` : '';
      f.airline.textContent = `${PROVIDER_NAME[d.provider] || d.provider} · to ${d.to?.name || '—'}`;
      const late = d.delayMin == null ? '' : d.delayMin >= 5 ? `${d.delayMin} min late` : d.delayMin <= -2 ? `${-d.delayMin} min early` : 'on time';
      f.model.textContent = d.next ? [`Next stop ${d.next.name} at ${clock(d.next.arr)}`, late, d.next.platform && `track ${d.next.platform}`].filter(Boolean).join(' · ')
        : (d.status || 'Between stops');
      [f.k1.textContent, f.k2.textContent, f.k3.textContent, f.k4.textContent] = ['Distance', 'Speed', 'Next stop', 'Heading'];
    } else {
      f.cs.textContent = d.type || 'Radiosonde';
      f.route.textContent = `#${d.id}`;
      f.route.title = [d.maker, d.freq && `${(+d.freq).toFixed(2)} MHz`].filter(Boolean).join(' · ');
      const p = d.pred;
      const fresh = Date.now() - new Date(d.time) < 20 * 60e3;
      if (p && fresh && p.landLat != null) {
        const land = { lat: p.landLat, lon: p.landLon }, km = distKm(S.me, land);
        const burst = !p.descending && p.burstAlt ? `Should burst near ${altTxtM(p.burstAlt)} and land` : 'Should land';
        f.model.textContent = `${burst} about ${Math.round(km / S.units.km)} ${S.units.dist} ${compass(bearing(S.me, land))} of you${p.landTime ? ` around ${clock(p.landTime)}` : ''}`;
      } else f.model.textContent = [d.maker, 'radiosonde', d.heard && `· heard by ${d.heard}`].filter(Boolean).join(' ');
      [f.k1.textContent, f.k2.textContent, f.k3.textContent, f.k4.textContent] = ['Distance', 'Altitude', 'Climb', 'Drift'];
    }
  }

  function updateTrainCard(it, m, rank) {
    const f = it.el.f, d = it.d;
    f.rank.textContent = rank === 0 ? 'Closest' : `#${rank + 1}`;
    f.v1.innerHTML = fmtDist(m.km);
    f.v2.innerHTML = d.mph != null ? spdFromKmh(d.mph * KM_PER_MI) : '—';
    const mins = d.next?.arr ? Math.round((new Date(d.next.arr) - Date.now()) / 60000) : null;
    f.v3.innerHTML = mins == null ? '—' : mins <= 0 ? 'Now' : `${mins}<small>min</small>`;
    f.hdg.textContent = d.headingTxt || '—';
    setArrow(it, f, d.heading);
    f.look.innerHTML = `To your <b>${compass(m.brg)}</b>`;
    f.trend.innerHTML = d.delayMin == null ? '' : d.delayMin >= 5 ? `<span class="trend down">${d.delayMin} min late</span>`
      : '<span class="trend up">On time</span>';
    f.vis.textContent = d.updated ? `Position reported ${ago(d.updated)}` : '';
  }

  function updateBalloonCard(it, m, rank) {
    const f = it.el.f, d = it.d;
    f.rank.textContent = rank === 0 ? 'Closest' : `#${rank + 1}`;
    f.v1.innerHTML = fmtDist(m.km);
    f.v2.innerHTML = d.alt != null ? altFromM(d.alt) : '—';
    f.v3.innerHTML = d.vv == null ? '—' : S.units.alt === 'm' ? `${d.vv.toFixed(1)}<small>m/s</small>` : `${Math.round(d.vv * 196.85).toLocaleString()}<small>ft/min</small>`;
    f.hdg.innerHTML = d.vh != null ? spdFromKmh(d.vh * 3.6) : '—';
    setArrow(it, f, d.heading);
    const age = (Date.now() - new Date(d.time)) / 60000;
    const el = d.alt != null ? elevation(m.km, d.alt / M_PER_FT) : null;
    f.look.innerHTML = el == null || age > 20 ? `To your <b>${compass(m.brg)}</b>` : `Look <b>${compass(m.brg)}</b>, <b>${Math.max(0, Math.round(el))}°</b> above the horizon`;
    f.trend.innerHTML = age > 20 ? `Last heard ${ago(d.time)}` : d.vv > 1 ? '<span class="trend up">Climbing</span>'
      : d.vv < -1 ? '<span class="trend down">Falling by parachute</span>' : 'Floating';
    const t = d.temp == null ? null : S.units.key === 'metric' ? `${Math.round(d.temp)} °C` : `${Math.round(d.temp * 9 / 5 + 32)} °F`;
    const air = [t, d.humidity != null && `${Math.round(d.humidity)}% humidity`, d.pressure != null && `${Math.round(d.pressure)} hPa`].filter(Boolean);
    f.vis.textContent = air.length ? `Air at the balloon: ${air.join(' · ')}` : '';
    f.airline.textContent = `Weather balloon · ${age > 20 ? 'signal lost' : d.vv > 1 ? 'rising' : d.vv < -1 ? 'descending' : 'in flight'}`;
  }

  // Launch-site note: radiosondes go up about an hour before 00:00 and 12:00 UTC.
  function launchNote(sites) {
    const s = sites?.[0];
    if (!s) return '';
    const times = (s.times || []).map(x => x.split(':')).filter(p => p.length === 3).map(([, h, m]) => {
      const t = new Date(); t.setUTCHours(+h, +m, 0, 0); t.setTime(t.getTime() - 3600e3);
      return t;
    }).sort((a, b) => (a.getHours() * 60 + a.getMinutes()) - (b.getHours() * 60 + b.getMinutes()))
      .map(t => t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
    const name = s.name.replace(/, ([A-Za-z]{2})\.?$/, (_, st) => ', ' + st.toUpperCase());
    const where = `${esc(name)}, ${Math.round(s.km / S.units.km)} ${S.units.dist} ${compass(bearing(S.me, s))}`;
    return times.length ? `Nearest launch site: <b>${where}</b>. Balloons go up daily around ${times.join(' and ')}.`
      : `Nearest launch site: <b>${where}</b>.`;
  }

  // Balloons still being heard sort ahead of ones whose signal was lost.
  const stale = x => x.obj.layer === 'balloons' && Date.now() - new Date(x.obj.d.time) > 20 * 60e3 ? 1 : 0;
  function layoutLayer(id) {
    const L = LAYER_DEFS[id], st = G[id];
    $(`#${id}Sec`).hidden = !S[L.key];
    if (!S[L.key] || !S.me) { st.count = 0; return; }
    const now = performance.now();
    const all = [...st.items.values()].map(it => {
      const pos = { lat: it.d.lat, lon: it.d.lon };
      return { id: it.id, obj: it, m: { km: distKm(S.me, pos), brg: bearing(S.me, pos) } };
    }).sort((a, b) => stale(a) - stale(b) || a.m.km - b.m.km);
    const limit = id === 'balloons' ? Math.max(viewKm(), BALLOON_LIST_KM) : viewKm();
    const arr = all.filter(x => x.m.km <= limit);
    place(id, arr, st.list, now, makeLayerCard, (x, i) => (id === 'trains' ? updateTrainCard : updateBalloonCard)(x.obj, x.m, i), L.color);
    st.count = arr.length;
    $(`#${id}Head`).textContent = `${L.label} · ${arr.length}`;
    const none = $(`#${id}None`);
    none.hidden = arr.length > 0 || !(st.lastOk || st.error);
    if (!none.hidden) {
      const n = all[0];
      const far = `${Math.round(limit / S.units.km)} ${S.units.dist}`;
      none.innerHTML = st.error ? esc(st.error) : !n ? `None within ${far} right now.`
        : `None within ${far}. Nearest: <b>${esc(id === 'trains' ? `${n.obj.d.route} ${trainNum(n.obj.d)}` : `${n.obj.d.type || 'Radiosonde'} ${n.obj.d.id}`)}</b>, ${Math.round(n.m.km / S.units.km)} ${S.units.dist} ${compass(n.m.brg)}.`;
    }
    if (id === 'balloons') { const note = launchNote(st.extra?.sites); $('#balloonsNote').innerHTML = note; $('#balloonsNote').hidden = !note; }
  }

  // Radar: trains and balloons are placed by ground position, like aircraft.
  function drawTrainGlyph(x, y, deg, color) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(rad(deg || 0));
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(-3.5, -9, 7, 18, 3) : ctx.rect(-3.5, -9, 7, 18); ctx.fill();
    ctx.fillStyle = 'rgba(7,9,13,.75)'; ctx.fillRect(-2, -6.5, 4, 3);
    ctx.restore();
  }
  function drawBalloonGlyph(x, y, color) {
    ctx.fillStyle = color; ctx.strokeStyle = color; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.ellipse(x, y - 3, 5, 6, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.moveTo(x, y + 3); ctx.lineTo(x, y + 9); ctx.stroke();
    ctx.fillRect(x - 2, y + 9, 4, 3);
  }
  function drawLayers(g) {
    for (const id in LAYER_DEFS) {
      if (!S[LAYER_DEFS[id].key] || LAYER_DEFS[id].static) continue;
      for (const it of G[id].items.values()) {
        const d = it.d, pos = { lat: d.lat, lon: d.lon }, km = distKm(S.me, pos);
        const sel = it.id === S.selected;
        const color = sel ? '#ffc861' : LAYER_DEFS[id].color;
        if (km > viewKm()) {
          // balloons beyond the radar: a pointer on the rim showing which way they are
          if (id !== 'balloons' || km > BALLOON_LIST_KM) continue;
          let b = rad(bearing(S.me, pos)), x, y;
          if (g.iso) { const rim = project(S.me, S.radiusKm * 1.05, deg(b)); [x, y] = toXY(rim, g, g.z0); b = dirXY(rim, deg(b), g); }
          else {
            // on the radar's rim, or the full-screen map's edge
            const r = g.full ? Math.min((W / 2 - 16) / Math.abs(Math.sin(b) || 1e-9), (H / 2 - 90) / Math.abs(Math.cos(b) || 1e-9)) : g.R + 10;
            x = g.cx + Math.sin(b) * r; y = g.cy - Math.cos(b) * r;
          }
          ctx.save(); ctx.translate(x, y); ctx.rotate(b);
          ctx.fillStyle = sel ? color : 'rgba(255,179,209,.7)';
          ctx.beginPath(); ctx.moveTo(0, -6); ctx.lineTo(5, 3); ctx.lineTo(-5, 3); ctx.closePath(); ctx.fill();
          ctx.restore();
          hitTargets.push({ x, y, id: it.id, sel, inside: false, size: 6, prio: 2e5 + km, kind: id,
            name: d.type || 'Balloon', sub: `${Math.round(km / S.units.km)} ${S.units.dist}`, detail: '' });
          continue;
        }
        const aloft = g.iso && id === 'balloons' && d.alt > 0; // 3D: balloons at their altitude
        const [x, y] = toXY(pos, g, aloft ? d.alt : undefined);
        if (aloft) dropLine(x, y, toXY(pos, g), sel ? 'rgba(255,200,97,.55)' : 'rgba(255,179,209,.3)');
        if (sel) { ctx.strokeStyle = 'rgba(255,200,97,.5)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(x, y, 17, 0, Math.PI * 2); ctx.stroke(); }
        if (id === 'trains') drawTrainGlyph(x, y, g.iso ? deg(dirXY(pos, d.heading, g)) : d.heading, color); else drawBalloonGlyph(x, y, color);
        hitTargets.push(id === 'trains'
          ? { x, y, id: it.id, sel, inside: true, size: 8, prio: km, kind: id, name: `${d.route.split(' ')[0]} ${trainNum(d)}`,
              sub: d.mph != null ? `${Math.round(d.mph * KM_PER_MI / S.units.km)} ${S.units.spd}` : '', detail: '' }
          : { x, y, id: it.id, sel, inside: true, size: 7, prio: km, kind: id, name: d.type || 'Balloon',
              sub: d.alt != null ? altTxtM(d.alt) + (d.vv > 1 ? ' ↑' : d.vv < -1 ? ' ↓' : '') : '', detail: '' });
      }
    }
  }

  // ——— Cameras & sensors (fixed positions) ———
  // Traffic cams (NYC DOT, Caltrans) show a live still that refreshes while the card is on screen.
  // Webcams (Windy) show their latest still, refreshed every few minutes, plus Windy's day timelapse player.
  // Plate readers come from DeFlock (OpenStreetMap). Sensors: weather stations, river gauges, tides, air quality.
  const STATIC_MAX = { webcams: 30, cams: 30, alpr: 60, sensors: 60, water: 100, radio: 60, wildlife: 60, safety: 60, traffic: 60, fires: 40, hazards: 40, buoys: 40 }; // per category
  const staticKm = () => Math.min(80, Math.max(10, Math.ceil(viewKm() * 1.15)));
  const camSeen = new IntersectionObserver(es => { for (const e of es) e.target._visible = e.isIntersecting; });

  const SIL_CAM = '<svg viewBox="0 0 64 64" fill="currentColor"><rect x="6" y="20" width="38" height="24" rx="4"/><path d="M44 28l14-8v24l-14-8z"/><circle cx="18" cy="32" r="5" fill="#0a0e13"/></svg>';
  const SIL_ALPR = '<svg viewBox="0 0 64 64" fill="currentColor"><path d="M8 18h34l6 8v8H8z"/><circle cx="40" cy="26" r="4" fill="#0a0e13"/><path d="M26 34h4v22h-4z" opacity=".7"/><rect x="40" y="42" width="18" height="9" rx="1.5" opacity=".55"/></svg>';
  const SENSOR_KIND = {
    weather: { label: 'Weather station', color: '#9be564' },
    river: { label: 'River gauge', color: '#5fc8e8' },
    tide: { label: 'Tide station', color: '#6aa8ff' },
    air: { label: 'Air quality sensor', color: '#d6c35a' },
  };

  function camUrl(it) { const u = it.d.img; return u + (u.includes('?') ? '&' : '?') + 't=' + Math.floor(Date.now() / 1000); }
  function makeCamCard(it) {
    const el = document.createElement('article');
    const windy = it.d.src === 'Windy';
    el.className = 'card cams' + (windy ? ' webcam' : '');
    const canHls = it.d.video && document.createElement('video').canPlayType('application/vnd.apple.mpegurl');
    el.innerHTML = `
      <div class="photo cam"><div class="sil">${SIL_CAM}</div><img alt="" referrerpolicy="no-referrer">
        <span class="rank" data-f="rank"></span><span class="live" data-f="live">LIVE</span>
        ${canHls ? '<button class="play" data-f="play" title="Play video">▶ Video</button>' : ''}
        ${windy && it.d.player ? '<button class="play" data-f="tl" title="Play today\'s timelapse">▶ Timelapse</button>' : ''}
        <a class="credit" target="_blank" rel="noopener" data-f="credit"></a></div>
      <div class="body">
        <div class="title"><span class="cs" data-f="cs"></span><span class="route" data-f="route"></span></div>
        <div class="airline" data-f="airline"></div>
        <div class="stats">
          <div class="stat"><div class="k">Distance</div><div class="v" data-f="v1"></div></div>
          <div class="stat"><div class="k">Direction</div><div class="v" data-f="v2"></div></div>
          <div class="stat"><div class="k">${windy ? 'Views' : 'Road'}</div><div class="v" data-f="v3"></div></div>
          <div class="stat"><div class="k">Updated</div><div class="v" data-f="v4"></div></div>
        </div>
      </div>`;
    el.f = {}; el.querySelectorAll('[data-f]').forEach(n => el.f[n.dataset.f] = n);
    el.f.img = el.querySelector('img');
    const d = it.d;
    el.f.cs.textContent = d.name;
    el.f.route.textContent = windy ? '' : d.src;
    el.f.airline.textContent = windy ? ['Webcam', d.area].filter(Boolean).join(' · ')
      : ['Traffic camera', d.area, d.dir && `facing ${d.dir.toLowerCase()}`].filter(Boolean).join(' · ');
    el.f.v3.textContent = windy ? (d.views ? d.views.toLocaleString() : '—') : d.road || '—';
    el.f.credit.textContent = windy ? 'Webcams provided by windy.com' : `Image: ${d.src}`;
    el.f.credit.href = windy ? d.link : d.img;
    if (windy) el.f.live.hidden = true;
    el.f.img.onload = () => { el.f.img.classList.add('ok'); el.querySelector('.sil').hidden = true; it.shotAt = Date.now(); };
    el.f.img.onerror = () => { el.f.live.textContent = 'OFFLINE'; el.f.live.classList.add('off'); };
    if (el.f.play) el.f.play.onclick = e => {
      e.stopPropagation();
      const v = document.createElement('video');
      Object.assign(v, { src: d.video, autoplay: true, muted: true, playsInline: true, controls: true });
      v.className = 'camvid';
      el.querySelector('.photo').append(v); el.f.play.remove(); it.video = true;
    };
    if (el.f.tl) el.f.tl.onclick = e => {
      e.stopPropagation();
      const fr = document.createElement('iframe');
      Object.assign(fr, { src: d.player, title: `${d.name} timelapse`, allow: 'fullscreen; autoplay', loading: 'lazy' });
      fr.className = 'camvid';
      el.querySelector('.photo').append(fr); el.f.tl.remove(); it.video = true;
    };
    el.addEventListener('click', e => cardClick(e, it.id));
    camSeen.observe(el);
    it.el = el;
    refreshCam(it, true);
    return el;
  }
  function refreshCam(it, force) {
    const el = it.el; if (!el || it.video) return;
    const every = (it.d.src === 'Windy' ? 300 : Math.max(3, it.d.every || 5)) * 1000;
    if (!force && (!el._visible || document.hidden || Date.now() - (it.reqAt || 0) < every)) return;
    it.reqAt = Date.now();
    const pre = new Image();
    pre.referrerPolicy = 'no-referrer';
    pre.onload = () => { el.f.img.src = pre.src; };
    pre.onerror = () => { if (!el.f.img.src) el.f.img.onerror(); };
    pre.src = camUrl(it);
  }
  function updateCamCard(it, m, rank) {
    const f = it.el.f;
    f.rank.textContent = rank === 0 ? 'Closest' : `#${rank + 1}`;
    f.v1.innerHTML = fmtDist(m.km);
    f.v2.innerHTML = `${ARROW_SM(m.brg)}${compass(m.brg)}`;
    const s = it.shotAt ? Math.round((Date.now() - it.shotAt) / 1000) : null;
    f.v4.innerHTML = it.d.src === 'Windy' ? (it.video ? 'Timelapse' : it.d.updated ? agoHtml(it.d.updated) : '—')
      : it.video ? 'Video' : s == null ? '—' : s < 2 ? 'Now' : `${s}<small>s ago</small>`;
    refreshCam(it);
  }
  function agoHtml(t) {
    const m = Math.max(0, Math.round((Date.now() - t) / 60000));
    return m < 1 ? 'Now' : m < 60 ? `${m}<small>m ago</small>` : m < 2880 ? `${Math.round(m / 60)}<small>h ago</small>` : `${Math.round(m / 1440)}<small>d ago</small>`;
  }
  const ARROW_SM = deg => `<svg class="arrow" viewBox="0 0 24 24" fill="currentColor" style="transform:rotate(${Math.round(deg)}deg)"><path d="M12 2l6 18-6-4-6 4z"/></svg>`;

  function makeAlprCard(it) {
    const el = document.createElement('article');
    el.className = 'card alpr';
    el.innerHTML = `
      <div class="photo short" ${it.d.photo ? '' : 'hidden'}><div class="sil">${SIL_ALPR}</div><img alt="" referrerpolicy="no-referrer">
        <span class="rank" data-f="rank"></span><a class="credit" data-f="credit" target="_blank" rel="noopener"></a></div>
      <div class="body">
        <div class="title"><span class="cs" data-f="cs"></span><span class="route" data-f="route"></span></div>
        <div class="airline" data-f="airline"></div>
        <div class="model" data-f="model"></div>
        <div class="stats">
          <div class="stat"><div class="k">Distance</div><div class="v" data-f="v1"></div></div>
          <div class="stat"><div class="k">Direction</div><div class="v" data-f="v2"></div></div>
          <div class="stat"><div class="k">Cameras</div><div class="v" data-f="v3"></div></div>
          <div class="stat"><div class="k">Facing</div><div class="v" data-f="v4"></div></div>
        </div>
        <div class="look"><a data-f="osm" target="_blank" rel="noopener">View on OpenStreetMap</a><a href="https://deflock.me" target="_blank" rel="noopener">DeFlock</a></div>
      </div>`;
    el.f = {}; el.querySelectorAll('[data-f]').forEach(n => el.f[n.dataset.f] = n);
    el.f.img = el.querySelector('img');
    const d = it.d;
    el.f.cs.textContent = d.maker ? `${d.maker} reader` : 'Plate reader';
    el.f.route.textContent = 'ALPR';
    el.f.airline.textContent = d.operator || 'Operator not recorded';
    el.f.model.textContent = 'Automated license-plate reader: photographs passing vehicles and logs their plates';
    el.f.v3.textContent = d.count;
    el.f.v4.textContent = d.dirs.length ? d.dirs.slice(0, 3).map(x => compass(x)).join(', ') : '—';
    el.f.osm.href = `https://www.openstreetmap.org/node/${d.id}`;
    if (d.photo) it.info = { photo: { src: `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(d.photo.replace(/^File:/, ''))}?width=640`,
      link: `https://commons.wikimedia.org/wiki/${encodeURIComponent(d.photo)}`, credit: 'Wikimedia Commons' } };
    el.addEventListener('click', e => cardClick(e, it.id));
    it.el = el;
    renderPhoto(it);
    return el;
  }
  function updateAlprCard(it, m, rank) {
    const f = it.el.f;
    f.rank.textContent = rank === 0 ? 'Closest' : `#${rank + 1}`;
    if (!it.d.photo) f.route.textContent = rank === 0 ? 'Closest · ALPR' : `#${rank + 1} · ALPR`;
    f.v1.innerHTML = fmtDist(m.km);
    f.v2.innerHTML = `${ARROW_SM(m.brg)}${compass(m.brg)}`;
  }

  // ——— Wildlife: recent sightings from iNaturalist ———
  const WILD_GROUP = { Aves: 'Bird', Mammalia: 'Mammal', Reptilia: 'Reptile', Amphibia: 'Amphibian', Actinopterygii: 'Fish', Mollusca: 'Mollusk', Arachnida: 'Spider', Insecta: 'Insect' };
  const WILD_FILTERS = { all: 'All animals', birds: 'Birds', mammals: 'Mammals', herps: 'Reptiles & amphibians', water: 'Fish & mollusks', bugs: 'Insects & spiders' };
  const WILD_TAXA = { birds: ['Aves'], mammals: ['Mammalia'], herps: ['Reptilia', 'Amphibia'], water: ['Actinopterygii', 'Mollusca'], bugs: ['Insecta', 'Arachnida'] };
  const wildKeep = d => S.wildFilter === 'all' || (WILD_TAXA[S.wildFilter] || []).includes(d.group);
  const wildAt = d => new Date(d.dateOnly ? d.when + 'T12:00:00' : d.when).getTime();
  const SIL_PAW = '<svg viewBox="0 0 64 64" fill="currentColor"><ellipse cx="32" cy="42" rx="12" ry="10"/><ellipse cx="16" cy="27" rx="5" ry="6.5"/><ellipse cx="26" cy="18" rx="5" ry="6.5"/><ellipse cx="38" cy="18" rx="5" ry="6.5"/><ellipse cx="48" cy="27" rx="5" ry="6.5"/></svg>';
  function makeWildCard(it) {
    const el = document.createElement('article');
    el.className = 'card wildlife';
    el.innerHTML = `
      <div class="photo"><div class="sil">${SIL_PAW}</div><img alt="" referrerpolicy="no-referrer">
        <span class="rank" data-f="rank"></span><a class="credit" data-f="credit" target="_blank" rel="noopener"></a></div>
      <div class="body">
        <div class="title"><span class="cs" data-f="cs"></span><span class="route" data-f="route"></span></div>
        <div class="airline" data-f="airline"></div>
        <div class="model" data-f="model"></div>
        <div class="stats">
          <div class="stat"><div class="k">Distance</div><div class="v" data-f="v1"></div></div>
          <div class="stat"><div class="k">Direction</div><div class="v" data-f="v2"></div></div>
          <div class="stat"><div class="k">Seen</div><div class="v" data-f="v3"></div></div>
          <div class="stat"><div class="k">ID</div><div class="v" data-f="v4"></div></div>
        </div>
        <div class="look"><a data-f="inat" target="_blank" rel="noopener">View on iNaturalist</a><a data-f="wiki" target="_blank" rel="noopener">Wikipedia</a></div>
      </div>`;
    el.f = {}; el.querySelectorAll('[data-f]').forEach(n => el.f[n.dataset.f] = n);
    el.f.img = el.querySelector('img');
    const d = it.d;
    el.f.cs.textContent = titleCase(d.name);
    el.f.route.textContent = WILD_GROUP[d.group] || 'Animal';
    el.f.airline.innerHTML = d.sci && d.sci !== d.name ? `<i>${esc(d.sci)}</i>` : '';
    el.f.model.textContent = [d.place, d.user && `seen by ${d.user}`, d.obscured && 'location blurred to protect the species'].filter(Boolean).join(' · ');
    el.f.v4.textContent = d.grade === 'research' ? 'Confirmed' : 'Unconfirmed';
    el.f.v4.title = d.grade === 'research' ? 'Research grade: the identification is agreed by the iNaturalist community' : 'Needs ID: not yet confirmed by other iNaturalist users';
    el.f.inat.href = d.uri;
    if (d.wiki) el.f.wiki.href = d.wiki.replace(/^http:/, 'https:'); else el.f.wiki.remove();
    if (d.photo) it.info = { photo: { src: d.photo, link: d.uri, credit: d.credit.replace(/^\(c\)\s*/i, '').replace(/,? some rights reserved/i, '') } };
    el.addEventListener('click', e => cardClick(e, it.id));
    it.el = el;
    renderPhoto(it);
    return el;
  }
  function updateWildCard(it, m, rank) {
    const f = it.el.f;
    f.rank.textContent = rank === 0 ? 'Closest' : `#${rank + 1}`;
    f.v1.innerHTML = fmtDist(m.km);
    f.v2.innerHTML = `${ARROW_SM(m.brg)}${compass(m.brg)}`;
    const t = wildAt(it.d);
    f.v3.innerHTML = it.d.dateOnly ? (Date.now() - t < 86400e3 ? 'Today' : `${Math.max(1, Math.round((Date.now() - t) / 86400e3))}<small>d ago</small>`) : agoHtml(t);
  }

  // ——— Public safety: 911 / dispatch calls and reported crimes (city open-data portals) ———
  const SAFETY_CAT = {
    violent: { label: 'Violence & weapons', color: '#ff5e7a' }, property: { label: 'Theft & property', color: '#f2c94c' },
    fire: { label: 'Fire', color: '#ff8a3d' }, medical: { label: 'Medical', color: '#6ec6ff' },
    traffic: { label: 'Traffic', color: '#c9a0ff' }, other: { label: 'Other', color: '#aab6c2' },
  };
  const SAFETY_FILTERS = { all: 'Calls & crimes', calls: '911 calls', crime: 'Reported crimes', violent: 'Violence & weapons', property: 'Theft & property', fire: 'Fire & medical', traffic: 'Traffic' };
  const SAFETY_NOUN = { calls: '911 calls', crime: 'crime reports', violent: 'violent incidents', property: 'theft & property incidents', fire: 'fire & medical calls', traffic: 'traffic incidents' };
  const safetyKeep = d => { const f = S.safetyFilter; return f === 'all' || (f === 'calls' ? d.kind === 'call' : f === 'crime' ? d.kind === 'crime' : f === 'fire' ? d.cat === 'fire' || d.cat === 'medical' : d.cat === f); };
  const safetyWindow = d => d.kind === 'call' ? 24 * 3600e3 : 14 * 86400e3;
  function makeSafetyCard(it) {
    const el = document.createElement('article');
    el.className = 'card sensor safety';
    el.innerHTML = `
      <div class="body">
        <div class="title"><span class="cs" data-f="cs"></span><span class="route kind" data-f="route"></span></div>
        <div class="airline" data-f="airline"></div>
        <div class="stats">
          <div class="stat"><div class="k">Distance</div><div class="v" data-f="v1"></div></div>
          <div class="stat"><div class="k">Direction</div><div class="v" data-f="v2"></div></div>
          <div class="stat"><div class="k" data-f="k3"></div><div class="v" data-f="v3"></div></div>
          <div class="stat"><div class="k" data-f="k4"></div><div class="v" data-f="v4"></div></div>
        </div>
        <div class="look"><span data-f="look"></span><a data-f="link" target="_blank" rel="noopener">Source data</a></div>
        <div class="raw muted" data-f="raw"></div>
      </div>`;
    el.f = {}; el.querySelectorAll('[data-f]').forEach(n => el.f[n.dataset.f] = n);
    el.addEventListener('click', e => cardClick(e, it.id));
    it.el = el;
    renderSafety(it);
    return el;
  }
  function renderSafety(it) {
    const f = it.el?.f; if (!f) return;
    const d = it.d, K = SAFETY_CAT[d.cat] || SAFETY_CAT.other, call = d.kind === 'call';
    it.el.style.setProperty('--kc', K.color);
    f.cs.textContent = d.label;
    f.route.textContent = call ? (/fire/i.test(d.agency) ? 'Fire 911 call' : '911 call') : 'Crime report';
    f.airline.textContent = [d.addr, d.area, d.place, d.city].filter(Boolean).join(' · ');
    f.k3.textContent = call ? 'Received' : 'Occurred';
    f.k4.textContent = call ? (d.status ? 'Status' : 'Priority') : (d.status ? 'Outcome' : 'Case');
    f.v4.textContent = (call ? d.status || d.priority : d.status || d.caseNo) || '—';
    f.v4.title = f.v4.textContent;
    const when = new Date(d.when);
    f.look.textContent = [d.agency, when.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }), d.was && `first reported as “${d.was}”`, d.domestic && 'domestic'].filter(Boolean).join(' · ');
    const src = G.safety.extra?.sources?.find(s => s.key === d.src);
    f.link.href = src?.link || '#';
    f.raw.textContent = d.type && d.type.toLowerCase().replace(/\W/g, '') !== d.label.toLowerCase().replace(/\W/g, '') ? `Code: ${d.type}` : '';
  }
  function updateSafetyCard(it, m) {
    const f = it.el.f;
    f.v1.innerHTML = fmtDist(m.km);
    f.v2.innerHTML = `${ARROW_SM(m.brg)}${compass(m.brg)}`;
    f.v3.innerHTML = agoHtml(new Date(it.d.when).getTime());
  }
  // Calls are dots (ringed while under an hour old); crimes are small squares. Both fade over their window.
  function drawSafety(g) {
    const G2 = G.safety, n = G2.count || 1, now = Date.now();
    const crowd = Math.max(0.35, Math.min(1, 22 / Math.sqrt(n)));
    for (const it of G2.items.values()) {
      const d = it.d, pos = { lat: d.lat, lon: d.lon }, km = distKm(S.me, pos);
      if (km > viewKm() || !safetyKeep(d)) continue;
      const [x, y] = toXY(pos, g), sel = it.id === S.selected, age = Math.max(0, now - new Date(d.when).getTime());
      const fresh = Math.max(0.25, 1 - age / safetyWindow(d) * 0.75);
      const color = sel ? '#ffc861' : (SAFETY_CAT[d.cat] || SAFETY_CAT.other).color, k = sel ? 1.6 : 1;
      ctx.globalAlpha = sel ? 1 : fresh * crowd;
      ctx.fillStyle = color; ctx.strokeStyle = color;
      if (d.kind === 'call') {
        ctx.beginPath(); ctx.arc(x, y, 2.4 * k, 0, Math.PI * 2); ctx.fill();
        if (age < 3600e3) { const p = (performance.now() / 1600) % 1; ctx.lineWidth = 1; ctx.globalAlpha = (sel ? 1 : 0.8) * (1 - p); ctx.beginPath(); ctx.arc(x, y, 3 + p * 9, 0, Math.PI * 2); ctx.stroke(); }
      } else ctx.fillRect(x - 1.9 * k, y - 1.9 * k, 3.8 * k, 3.8 * k);
      ctx.globalAlpha = 1;
      if (sel) { ctx.strokeStyle = 'rgba(255,200,97,.6)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(x, y, 12, 0, Math.PI * 2); ctx.stroke(); }
      hitTargets.push({ x, y, id: it.id, sel, inside: true, size: 5, prio: 1.6e5 + km, kind: 'safety', nolabel: !sel && (n > 30 || age > 6 * 3600e3),
        name: d.label.slice(0, 26), sub: ago(d.when), detail: '' });
    }
  }

  // ——— Event layers: traffic, wildfires, hazards, ocean buoys ———
  // One card shell (sensor style, colored by --kc); each layer fills it with its own render function.
  function makeEvCard(it, render) {
    const el = document.createElement('article');
    el.className = 'card sensor ev ' + it.layer;
    el.innerHTML = `
      <div class="body">
        <div class="title"><span class="cs" data-f="cs"></span><span class="route kind" data-f="route"></span></div>
        <div class="airline" data-f="airline"></div>
        <div class="stats" data-f="stats"></div>
        <div class="evtext muted" data-f="text"></div>
        <div class="look"><span data-f="look"></span><a data-f="link" target="_blank" rel="noopener">Source</a></div>
        <div class="raw muted" data-f="raw"></div>
      </div>`;
    el.f = {}; el.querySelectorAll('[data-f]').forEach(n => el.f[n.dataset.f] = n);
    el.addEventListener('click', e => cardClick(e, it.id));
    el._render = render;
    it.el = el;
    render(it);
    return el;
  }
  function updateEvCard(it, m) {
    it.m = m;
    const f = it.el.f, d = it.d;
    const dist = m.km < 0.05 && d.rings?.length ? 'You are inside this area' : `${fmtDist(m.km).replace(/<\/?small>/g, ' ').trim()} ${compass(m.brg)}`;
    if (f.look._last !== dist) { f.look._last = dist; f.look.textContent = [dist, it.lookExtra].filter(Boolean).join(' · '); }
    const t = it.agoAt; if (t && f.ago) f.ago.innerHTML = agoHtml(t);
  }
  const evStats = (f, pairs) => { f.stats.innerHTML = pairs.filter(Boolean).map(([k, v, ago]) => `<div class="stat"><div class="k">${k}</div><div class="v"${ago ? ' data-ago' : ''}>${v ?? '—'}</div></div>`).join(''); f.ago = f.stats.querySelector('[data-ago]'); };
  const setLink = (f, href, text = 'Source') => { if (href) { f.link.href = href; f.link.textContent = text; f.link.hidden = false; } else f.link.hidden = true; };
  const hhmm = t => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const acresTxt = a => a == null ? '—' : a < 1 ? (S.units.key === 'metric' ? '<1<small>ha</small>' : '<1<small>acre</small>') : S.units.key === 'metric' ? `${(a * 0.404686 >= 100 ? Math.round(a * 0.004047 * 10) / 10 + '<small>km²</small>' : Math.round(a * 0.404686) + '<small>ha</small>')}` : `${Math.round(a).toLocaleString()}<small>acres</small>`;
  function ringsKm(rings, km) { // distance from me to an area: 0 inside, else to its nearest vertex
    if (pointInRingsC(rings, S.me.lat, S.me.lon)) return 0;
    let best = km;
    for (const r of rings) for (let i = 0; i < r.length; i += Math.max(1, r.length >> 6)) { const k = distKm(S.me, { lat: r[i][1], lon: r[i][0] }); if (k < best) best = k; }
    return best;
  }
  function pointInRingsC(rings, lat, lon) {
    for (const r of rings) { let inside = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside; } if (inside) return true; }
    return false;
  }
  function traceRings(g, rings) {
    ctx.beginPath();
    for (const r of rings) r.forEach(([lon, lat], i) => { const [x, y] = toXY({ lat, lon }, g); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.closePath();
  }
  const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
  function evTarget(it, x, y, sel, km, name, sub, prio, nolabel) {
    hitTargets.push({ x, y, id: it.id, sel, inside: true, size: 6, prio: prio + km, kind: it.layer, nolabel: !sel && nolabel, name: String(name || '').slice(0, 28), sub: sub || '', detail: '' });
  }
  const ringMark = (x, y, r, color, w = 1) => { ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke(); };

  // Traffic
  const TRAFFIC_KIND = { crash: { label: 'Crash', color: '#ff6b5e' }, stall: { label: 'Stalled vehicle', color: '#ffd166' }, hazard: { label: 'Hazard', color: '#ffa94d' },
    roadwork: { label: 'Roadwork', color: '#f4a261' }, closure: { label: 'Closure', color: '#ff3b6b' }, other: { label: 'Incident', color: '#c0c8d0' } };
  function renderTraffic(it) {
    const f = it.el.f, d = it.d, K = TRAFFIC_KIND[d.kind] || TRAFFIC_KIND.other;
    it.el.style.setProperty('--kc', K.color);
    f.cs.textContent = d.label; f.route.textContent = d.agency || K.label;
    f.airline.textContent = [d.road, d.where].filter(Boolean).join(' · ');
    it.agoAt = d.when ? new Date(d.when).getTime() : null;
    evStats(f, [['Reported', it.agoAt ? agoHtml(it.agoAt) : '—', true], d.detail && ['Details', esc(d.detail)], d.confirmed != null && ['Status', d.confirmed ? 'Confirmed' : 'Unconfirmed']]);
    f.text.textContent = (d.notes || []).join(' · ');
    const src = G.traffic.extra?.sources?.find(s => s.key === d.src);
    setLink(f, src?.link, src?.name || 'Source');
    f.raw.textContent = d.code ? `Code: ${d.code}` : '';
    it.lookExtra = d.when ? hhmm(d.when) : '';
  }
  function drawTraffic(g) {
    const n = G.traffic.count || 1;
    for (const it of G.traffic.items.values()) {
      const d = it.d, pos = { lat: d.lat, lon: d.lon }, km = distKm(S.me, pos); if (km > viewKm()) continue;
      const [x, y] = toXY(pos, g), sel = it.id === S.selected, k = sel ? 1.5 : 1, c = sel ? '#ffc861' : (TRAFFIC_KIND[d.kind] || TRAFFIC_KIND.other).color;
      ctx.fillStyle = c; ctx.globalAlpha = sel ? 1 : 0.92;
      ctx.beginPath(); ctx.moveTo(x, y - 5 * k); ctx.lineTo(x + 4.6 * k, y + 3.2 * k); ctx.lineTo(x - 4.6 * k, y + 3.2 * k); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#0a0e13'; ctx.fillRect(x - 0.6 * k, y - 2.2 * k, 1.2 * k, 3 * k); ctx.fillRect(x - 0.6 * k, y + 1.4 * k, 1.2 * k, 1.1 * k);
      ctx.globalAlpha = 1;
      if (sel) ringMark(x, y, 12, 'rgba(255,200,97,.6)');
      evTarget(it, x, y, sel, km, d.label, d.road, 1.2e5, n > 25);
    }
  }

  // Wildfires: perimeters where mapped, otherwise a flame at the reported location
  function renderFire(it) {
    const f = it.el.f, d = it.d, rx = d.type === 'Prescribed burn';
    it.el.style.setProperty('--kc', rx ? '#e9a46a' : '#ff7043');
    f.cs.textContent = d.name; f.route.textContent = d.type;
    f.airline.textContent = [d.where, d.rings?.length ? 'perimeter mapped' : ''].filter(Boolean).join(' · ');
    it.agoAt = null;
    evStats(f, [['Size', acresTxt(d.acres)], ['Contained', d.contained != null ? `${Math.round(d.contained)}<small>%</small>` : '—'],
      ['Started', d.started ? agoHtml(new Date(d.started).getTime()) : '—'], d.crew ? ['Personnel', d.crew.toLocaleString()] : d.cause && ['Cause', esc(d.cause)]]);
    f.text.textContent = [d.note, d.behavior && `Fire behavior: ${d.behavior}`].filter(Boolean).join(' · ');
    setLink(f, d.link, d.src === 'WFIGS' ? 'InciWeb' : 'Source');
    f.raw.textContent = d.updated ? `Updated ${hhmm(d.updated)} · ${d.src === 'WFIGS' ? 'NIFC interagency data' : d.src}` : '';
  }
  function drawFires(g) {
    const flame = (x, y, k, c) => { ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(x, y - 6 * k); ctx.quadraticCurveTo(x + 5 * k, y - 1 * k, x + 3 * k, y + 3 * k); ctx.quadraticCurveTo(x, y + 5.5 * k, x - 3 * k, y + 3 * k); ctx.quadraticCurveTo(x - 5 * k, y - 1 * k, x, y - 6 * k); ctx.fill(); };
    for (const it of G.fires.items.values()) {
      const d = it.d; if (S.fireFilter === 'wild' && d.type === 'Prescribed burn') continue;
      const sel = it.id === S.selected, rx = d.type === 'Prescribed burn', c = sel ? '#ffc861' : rx ? '#e9a46a' : '#ff7043';
      if (d.rings?.length) { traceRings(g, d.rings); ctx.fillStyle = rgba(rx ? '#e9a46a' : '#ff5a2a', sel ? 0.32 : 0.2); ctx.fill('evenodd'); ctx.strokeStyle = rgba(rx ? '#e9a46a' : '#ff7043', 0.9); ctx.lineWidth = sel ? 2 : 1.2; ctx.stroke(); }
      const pos = { lat: d.lat, lon: d.lon }, km = distKm(S.me, pos);
      const [x, y] = toXY(pos, g), k = (sel ? 1.5 : 1) * (d.acres > 1000 ? 1.35 : 1);
      flame(x, y, k, c); ctx.fillStyle = '#ffe08a'; ctx.globalAlpha = 0.85; ctx.beginPath(); ctx.arc(x, y + 1.5 * k, 1.3 * k, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
      if (sel) ringMark(x, y, 13, 'rgba(255,200,97,.6)');
      evTarget(it, x, y, sel, km, d.name, d.acres != null ? acresTxt(d.acres).replace(/<\/?small>/g, ' ') : d.type, 0.9e5, false);
    }
  }

  // Hazards: quakes, NWS warning areas, SPC storm reports, GDACS disasters
  const HAZ_COLOR = { tornado: '#ff3b3b', storm: '#ffcc00', flood: '#2fa4ff', tropical: '#ff66cc', winter: '#9fd3ff', fire: '#ff7043', heat: '#ff8c42', wind: '#c3b1ff', hail: '#9be7ff', volcano: '#ff5f40', drought: '#d4a373', other: '#b8c2cc' };
  const HAZ_FILTERS = { all: 'All hazards', quakes: 'Earthquakes', severe: 'Tornado & severe storms', flood: 'Floods & tropical', winter: 'Winter weather', fire: 'Fire weather & heat', alerts: 'All NWS alerts', global: 'Global disasters (GDACS)' };
  const hazKeep = d => { const f = S.hazFilter; return f === 'all' || (f === 'quakes' ? d.kind === 'quake' : f === 'alerts' ? d.kind === 'alert' : f === 'global' ? d.kind === 'gdacs'
    : f === 'severe' ? ['tornado', 'storm', 'wind', 'hail'].includes(d.group) : f === 'flood' ? ['flood', 'tropical'].includes(d.group) : f === 'winter' ? d.group === 'winter' : f === 'fire' ? ['fire', 'heat'].includes(d.group) : true); };
  const GDACS_C = { Green: '#5cd65c', Orange: '#ffa500', Red: '#ff3b3b' };
  const hazColor = d => d.kind === 'quake' ? (d.mag >= 5 ? '#ff5f40' : d.mag >= 3.5 ? '#ffa94d' : '#ffd166') : d.kind === 'gdacs' ? GDACS_C[d.level] || '#b8c2cc' : HAZ_COLOR[d.group] || HAZ_COLOR.other;
  function renderHazard(it) {
    const f = it.el.f, d = it.d;
    it.el.style.setProperty('--kc', hazColor(d));
    it.agoAt = new Date(d.when).getTime();
    f.raw.textContent = '';
    if (d.kind === 'quake') {
      f.cs.textContent = `M${d.mag?.toFixed(1)} earthquake`; f.route.textContent = d.tsunami ? 'Tsunami possible' : d.alert ? `PAGER ${d.alert}` : 'USGS';
      f.airline.textContent = d.title;
      evStats(f, [['When', agoHtml(it.agoAt), true], ['Depth', `${Math.round(d.depth * (S.units.key === 'metric' ? 1 : 0.6214))}<small>${S.units.key === 'metric' ? 'km' : 'mi'}</small>`], ['Felt reports', d.felt ? d.felt.toLocaleString() : '—']]);
      f.text.textContent = d.status === 'automatic' ? 'Automatic solution; magnitude and location may still be revised.' : '';
      setLink(f, d.link, 'USGS event page');
    } else if (d.kind === 'alert') {
      f.cs.textContent = d.event; f.route.textContent = d.here ? 'Your location' : d.severity || 'NWS';
      f.airline.textContent = d.area.length > 140 ? d.area.slice(0, 137) + '…' : d.area;
      evStats(f, [['Issued', agoHtml(it.agoAt), true], ['From', d.onset ? hhmm(d.onset) : '—'], ['Until', d.ends ? hhmm(d.ends) : '—'], ['Severity', esc(d.severity || '—')]]);
      f.text.textContent = [d.text, d.instruction].filter(Boolean).join('\n\n');
      setLink(f, d.link, 'Forecast & warnings'); f.raw.textContent = d.sender || '';
    } else if (d.kind === 'report') {
      f.cs.textContent = d.title; f.route.textContent = 'Storm report';
      f.airline.textContent = d.place;
      const size = d.group === 'hail' && d.size ? `${(d.size / 100).toFixed(2)}<small>in</small>` : d.group === 'wind' && d.size ? ktTxt(d.size / 1.150779) : d.group === 'tornado' && d.size ? esc(d.size) : null;
      evStats(f, [['When', agoHtml(it.agoAt), true], size && [d.group === 'hail' ? 'Hail size' : d.group === 'wind' ? 'Gust' : 'Rating', size]]);
      f.text.textContent = d.text; setLink(f, d.link, 'SPC reports');
    } else {
      f.cs.textContent = d.title; f.route.textContent = `${d.level} alert`;
      f.airline.textContent = [d.event, d.place].filter(Boolean).join(' · ');
      evStats(f, [['Since', agoHtml(it.agoAt), true], d.ends && ['Latest', hhmm(d.ends)]]);
      f.text.textContent = String(d.text).replace(/<[^>]+>/g, ''); setLink(f, d.link, 'GDACS report');
    }
  }
  function drawHazards(g) {
    // warning areas first, so points sit on top
    for (const it of G.hazards.items.values()) {
      const d = it.d; if (!d.rings?.length || !hazKeep(d)) continue;
      const sel = it.id === S.selected, c = hazColor(d);
      traceRings(g, d.rings); // outline only, so the map underneath stays readable
      ctx.strokeStyle = rgba(c, sel ? 1 : d.here ? 0.85 : 0.65); ctx.lineWidth = sel ? 2.4 : d.here ? 1.6 : 1.2; ctx.setLineDash(d.group === 'winter' || /watch/i.test(d.event) ? [5, 4] : []); ctx.stroke(); ctx.setLineDash([]);
    }
    for (const it of G.hazards.items.values()) {
      const d = it.d; if (!hazKeep(d)) continue;
      const pos = { lat: d.lat, lon: d.lon }, km = distKm(S.me, pos), sel = it.id === S.selected, c = sel ? '#ffc861' : hazColor(d);
      const [x, y] = toXY(pos, g);
      if (d.kind === 'quake') {
        const r = Math.max(2.5, (d.mag || 1) * 2.2), age = (Date.now() - new Date(d.when)) / 3600e3;
        ctx.globalAlpha = Math.max(0.35, 1 - age / 168 * 0.65); ctx.fillStyle = rgba(c, 0.35); ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ringMark(x, y, r, c, 1.4);
        if (age < 1) { const p = (performance.now() / 1400) % 1; ctx.globalAlpha = 1 - p; ringMark(x, y, r + p * 16, c); }
        ctx.globalAlpha = 1;
        evTarget(it, x, y, sel, km, `M${d.mag?.toFixed(1)}`, ago(d.when), 0.8e5, (d.mag || 0) < 3);
      } else if (d.kind === 'alert') {
        if (!sel && !d.here) { hitTargets.push({ x, y, id: it.id, sel, inside: true, size: 4, prio: 1.9e5 + km, kind: 'hazards', nolabel: true, name: d.event, sub: '', detail: '' }); continue; }
        ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, y, 3.2, 0, Math.PI * 2); ctx.fill();
        evTarget(it, x, y, sel, km, d.event, d.ends ? 'until ' + new Date(d.ends).toLocaleString([], { weekday: 'short', hour: 'numeric' }) : '', 0.7e5, false);
      } else if (d.kind === 'report') {
        ctx.strokeStyle = c; ctx.lineWidth = 1.8; const k = sel ? 6 : 4;
        if (d.group === 'tornado') { ctx.beginPath(); ctx.moveTo(x - k, y - k); ctx.lineTo(x + k, y - k); ctx.lineTo(x, y + k); ctx.closePath(); ctx.stroke(); }
        else if (d.group === 'hail') { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, y, k * 0.7, 0, Math.PI * 2); ctx.fill(); }
        else { ctx.beginPath(); ctx.moveTo(x - k, y); ctx.lineTo(x + k, y); ctx.moveTo(x + k * 0.3, y - k * 0.6); ctx.lineTo(x + k, y); ctx.lineTo(x + k * 0.3, y + k * 0.6); ctx.stroke(); }
        evTarget(it, x, y, sel, km, d.title.replace(' report', ''), ago(d.when), 1e5, true);
      } else {
        const k = sel ? 1.5 : 1; ctx.fillStyle = c; ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI / 4); ctx.fillRect(-4 * k, -4 * k, 8 * k, 8 * k); ctx.restore();
        evTarget(it, x, y, sel, km, d.title, d.level, 0.8e5, false);
      }
      if (sel) ringMark(x, y, 14, 'rgba(255,200,97,.6)');
    }
  }

  // Ocean buoys and coastal stations (NOAA NDBC)
  const BUOY_TYPE = { buoy: 'Buoy', fixed: 'Coastal station', dart: 'Tsunami buoy', oilrig: 'Offshore platform', usv: 'Ocean drone', other: 'Station', tao: 'Ocean buoy' };
  function renderBuoy(it) {
    const f = it.el.f, d = it.d, r = d.r || {};
    it.el.style.setProperty('--kc', '#4dd0e1');
    f.cs.textContent = d.name.replace(/^\d+\s*-\s*/, ''); f.route.textContent = BUOY_TYPE[d.type] || 'Station';
    f.airline.textContent = [d.id, d.owner].filter(Boolean).join(' · ');
    it.agoAt = new Date(d.when).getTime();
    const ms2kt = v => v == null ? null : v * 1.943844;
    const wave = r.wvht == null ? null : S.units.key === 'metric' ? `${r.wvht.toFixed(1)}<small>m</small>` : `${(r.wvht * 3.28084).toFixed(1)}<small>ft</small>`;
    evStats(f, [r.wspd != null && ['Wind', `${r.wdir != null ? ARROW_SM(r.wdir + 180) : ''}${ktTxt(ms2kt(r.wspd))}${r.gust != null ? `<small> G${Math.round(ms2kt(r.gust) * S.units.kt)}</small>` : ''}`],
      wave && ['Waves', `${wave}${r.dpd != null ? `<small> · ${r.dpd}s</small>` : ''}`], r.wtmp != null && ['Water', tempTxt(r.wtmp)], r.atmp != null && ['Air', tempTxt(r.atmp)],
      r.pres != null && ['Pressure', `${S.units.key === 'metric' ? Math.round(r.pres) + '<small>hPa</small>' : (r.pres * 0.02953).toFixed(2) + '<small>inHg</small>'}${r.ptdy ? `<small> ${r.ptdy > 0 ? '↑' : '↓'}</small>` : ''}`],
      ['Observed', agoHtml(it.agoAt), true]]);
    f.text.textContent = ''; setLink(f, d.link, 'NDBC station page');
    f.raw.textContent = '';
  }
  function drawBuoys(g) {
    for (const it of G.buoys.items.values()) {
      const d = it.d, pos = { lat: d.lat, lon: d.lon }, km = distKm(S.me, pos); if (km > viewKm() * 1.1) continue;
      const [x, y] = toXY(pos, g), sel = it.id === S.selected, c = sel ? '#ffc861' : '#4dd0e1', r = d.r || {};
      ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, y, sel ? 3.4 : 2.4, 0, Math.PI * 2); ctx.fill(); ringMark(x, y, sel ? 7 : 5, rgba(c, 0.8));
      if (r.wdir != null && r.wspd) { const b = dirXY(pos, r.wdir + 180, g), L = 5 + Math.min(12, r.wspd); ctx.strokeStyle = rgba(c, 0.85); ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(x + Math.sin(b) * 5, y - Math.cos(b) * 5); ctx.lineTo(x + Math.sin(b) * (5 + L), y - Math.cos(b) * (5 + L)); ctx.stroke(); }
      const wave = r.wvht != null ? (S.units.key === 'metric' ? `${r.wvht.toFixed(1)} m` : `${(r.wvht * 3.28084).toFixed(1)} ft`) : r.wtmp != null ? tempTxt(r.wtmp).replace(/<\/?small>/g, '') : '';
      evTarget(it, x, y, sel, km, d.name.replace(/^\d+\s*-\s*/, '').split(/ - |,/)[0], wave, 1.3e5, false);
    }
  }
  const EV_DRAW = { traffic: drawTraffic, fires: drawFires, hazards: drawHazards, buoys: drawBuoys };

  // Sensors: readings plus a small chart where there is a series.
  const tempTxt = c => c == null ? '—' : S.units.key === 'metric' ? `${Math.round(c)}<small>°C</small>` : `${Math.round(c * 9 / 5 + 32)}<small>°F</small>`;
  const ktTxt = kt => kt == null ? '—' : `${Math.round(kt * S.units.kt)}<small>${S.units.spd}</small>`;
  const WX = { RA: 'rain', SN: 'snow', DZ: 'drizzle', BR: 'mist', FG: 'fog', HZ: 'haze', TS: 'thunderstorm', SH: 'showers', FZ: 'freezing', PL: 'ice pellets', GR: 'hail', UP: 'precipitation', FU: 'smoke' };
  const COVER = { SKC: 'Clear', CLR: 'Clear', CAVOK: 'Clear', FEW: 'A few clouds', SCT: 'Partly cloudy', BKN: 'Mostly cloudy', OVC: 'Overcast', OVX: 'Sky obscured' };
  const wxTxt = s => s ? s.split(' ').map(w => (w[0] === '-' ? 'light ' : w[0] === '+' ? 'heavy ' : '') + (w.replace(/^[-+]|VC/g, '').match(/../g) || []).map(c => WX[c] || '').filter(Boolean).join(' ')).filter(x => x.trim()).join(', ') : '';
  function pm25Aqi(v) {
    const bp = [[0, 9, 0, 50, 'Good'], [9.1, 35.4, 51, 100, 'Moderate'], [35.5, 55.4, 101, 150, 'Unhealthy for sensitive groups'], [55.5, 125.4, 151, 200, 'Unhealthy'], [125.5, 225.4, 201, 300, 'Very unhealthy'], [225.5, 1e4, 301, 500, 'Hazardous']];
    const b = bp.find(b => v <= b[1]) || bp[bp.length - 1];
    return { aqi: Math.round(b[2] + (v - b[0]) * (b[3] - b[2]) / (b[1] - b[0])), cat: b[4] };
  }
  function sparkSvg(pts, opts = {}) {
    if (!pts || pts.length < 2) return '';
    const W = 300, H = 56, xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), dy = (y1 - y0) || 1;
    const X = t => ((t - x0) / (x1 - x0 || 1)) * W, Y = v => H - 6 - ((v - y0) / dy) * (H - 14);
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join('');
    const now = Date.now(), nx = now > x0 && now < x1 ? X(now) : null;
    const dot = opts.dot ? `<circle cx="${X(opts.dot[0]).toFixed(1)}" cy="${Y(Math.min(y1, Math.max(y0, opts.dot[1]))).toFixed(1)}" r="3.5" class="dot"/>` : '';
    return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><path d="${d}L${W},${H}L0,${H}Z" class="fill"/><path d="${d}" class="line"/>${nx != null ? `<line x1="${nx}" x2="${nx}" y1="0" y2="${H}" class="now"/>` : ''}${dot}</svg>
      <div class="spark-k"><span>${opts.left || ''}</span><span>${opts.right || ''}</span></div>`;
  }
  function makeSensorCard(it) {
    const el = document.createElement('article');
    const K = SENSOR_KIND[it.d.kind] || { label: 'Sensor', color: '#9be564' };
    el.className = 'card sensor ' + it.d.kind;
    el.style.setProperty('--kc', K.color);
    el.innerHTML = `
      <div class="body">
        <div class="title"><span class="cs" data-f="cs"></span><span class="route kind" data-f="route"></span></div>
        <div class="airline" data-f="airline"></div>
        <div class="stats" data-f="stats"></div>
        <div data-f="chart"></div>
        <div class="look"><span data-f="look"></span><a data-f="link" target="_blank" rel="noopener">Source</a></div>
        <div class="raw muted" data-f="raw"></div>
      </div>`;
    el.f = {}; el.querySelectorAll('[data-f]').forEach(n => el.f[n.dataset.f] = n);
    el.addEventListener('click', e => cardClick(e, it.id));
    it.el = el;
    renderSensor(it);
    return el;
  }
  const stat = (k, v) => `<div class="stat"><div class="k">${k}</div><div class="v">${v}</div></div>`;
  function renderSensor(it) {
    const f = it.el?.f; if (!f) return;
    const d = it.d, r = d.r || {}, K = SENSOR_KIND[d.kind] || { label: 'Sensor' };
    f.cs.textContent = d.name;
    f.route.textContent = d.type || K.label;
    f.link.href = d.link || '#';
    let stats = '', chart = '', sub = '', raw = '';
    const hm = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (d.kind === 'weather') {
      const cond = [wxTxt(r.wx), COVER[r.cover]].filter(Boolean).join(' · ');
      sub = `${d.code} · ${cond ? cond[0].toUpperCase() + cond.slice(1) : 'Conditions not reported'}`;
      const vis = r.visib == null ? '—' : String(r.visib).includes('+') || r.visib >= 10 ? '10+<small>mi</small>' : `${r.visib}<small>mi</small>`;
      stats = stat('Temperature', tempTxt(r.temp)) + stat('Wind', r.wspd ? `${typeof r.wdir === 'number' && r.wspd ? compass(r.wdir) + ' ' : r.wdir === 'VRB' ? 'Variable ' : ''}${ktTxt(r.wspd)}` : 'Calm')
        + stat('Gusts', r.wgst ? ktTxt(r.wgst) : '—') + stat('Dew point', tempTxt(r.dewp))
        + stat('Visibility', vis) + stat('Pressure', r.altim ? `${Math.round(r.altim)}<small>hPa</small>` : '—');
      raw = r.raw || '';
    } else if (d.kind === 'river' || (d.kind === 'tide' && !d.hilo)) {
      sub = `${d.src || 'USGS'} ${d.code}`;
      const s = d.series || {}, u = d.u || {};
      const key = s.stage?.length ? 'stage' : s.flow?.length ? 'flow' : s.lake?.length ? 'lake' : s.depthToWater?.length ? 'depthToWater' : null;
      const trend = arr => { if (!arr || arr.length < 3) return ''; const a = arr[Math.max(0, arr.length - 9)][1], b = arr[arr.length - 1][1]; const ch = (b - a) / (Math.abs(a) || 1); return ch > 0.03 ? ' ↑' : ch < -0.03 ? ' ↓' : ''; };
      const num = v => Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : +v.toFixed(2);
      if (d.flood) stats += stat('Flood status', `<span class="${/flooding$/.test(d.flood) && !/^No/.test(d.flood) ? 'trend down' : /Action/.test(d.flood) ? 'trend warn' : ''}">${esc(d.flood)}</span>`);
      if (r.stage != null) stats += stat(d.kind === 'tide' ? 'Tide level' : 'Water level', `${num(r.stage)}<small>${esc(u.stage || 'ft')}${trend(s.stage)}</small>`);
      if (r.lake != null) stats += stat(d.type === 'Lake / reservoir' ? 'Lake level' : 'Water level', `${num(r.lake)}<small>${esc(u.lake || 'ft')}${trend(s.lake)}</small>`);
      if (r.elev != null && r.stage == null) stats += stat('Elevation', `${num(r.elev)}<small>${esc(u.elev || 'ft')}</small>`);
      if (r.flow != null) stats += stat('Flow', `${num(r.flow)}<small>${esc(u.flow || 'ft³/s')}${trend(s.flow)}</small>`);
      if (r.storage != null) stats += stat('Storage', `${num(r.storage)}<small>acre-ft</small>`);
      if (r.depthToWater != null) stats += stat('Depth to water', `${num(r.depthToWater)}<small>ft${trend(s.depthToWater)}</small>`);
      if (r.waterTemp != null) stats += stat('Water temp', tempTxt(r.waterTemp));
      if (d.floodFcst) stats += stat('Forecast', `${num(d.floodFcst.v)}<small>${esc(d.floodFcst.unit || '')}</small>`);
      const lbl = { stage: 'Level', flow: 'Flow', lake: 'Lake level', depthToWater: 'Depth to water' }[key];
      if (key) chart = sparkSvg(s[key], { left: `${lbl}, last ${d.src === 'Water Survey of Canada' ? '3' : '12'} h`, right: 'now' });
      if (d.nwps) raw = 'Flood status from the NOAA National Water Prediction Service.';
    } else if (d.kind === 'tide') {
      sub = `NOAA ${d.code}`;
      const now = Date.now(), hl = d.hilo || [];
      const next = hl.find(h => Date.parse(h.t) > now);
      const pred = d.series?.pred || [];
      let rising = null;
      const i = pred.findIndex(p => p[0] > now);
      if (i > 0) rising = pred[i][1] > pred[i - 1][1];
      stats = stat('Water level', r.level != null ? `${r.level.toFixed(1)}<small>ft</small>` : '—')
        + stat('Tide', rising == null ? '—' : rising ? 'Rising' : 'Falling')
        + stat(next ? (next.type === 'H' ? 'Next high' : 'Next low') : 'Next', next ? `${hm(next.t)}` : '—')
        + stat(next ? 'Height' : '', next ? `${next.v.toFixed(1)}<small>ft</small>` : '');
      if (pred.length) chart = sparkSvg(pred, { left: 'Predicted tide, ±12 h', right: 'line = now', dot: r.level != null && d.updated ? [Date.parse(d.updated), r.level] : null });
      raw = 'Heights above mean lower low water (MLLW).' + (d.flood ? ` Flood status: ${d.flood}.` : '');
    } else if (d.kind === 'air') {
      sub = 'Sensor.Community';
      if (r.pm25 != null) { const a = pm25Aqi(r.pm25); stats += stat('PM2.5', `${r.pm25.toFixed(1)}<small>µg/m³</small>`) + stat('Air quality', `${a.aqi}<small>${a.cat}</small>`); }
      if (r.pm10 != null) stats += stat('PM10', `${r.pm10.toFixed(1)}<small>µg/m³</small>`);
      if (r.temp != null) stats += stat('Temperature', tempTxt(r.temp));
      if (r.humidity != null) stats += stat('Humidity', `${Math.round(r.humidity)}<small>%</small>`);
    }
    f.airline.textContent = sub;
    if (f.stats._h !== stats) { f.stats.innerHTML = stats; f.stats._h = stats; }
    if (f.chart._h !== chart) { f.chart.innerHTML = chart; f.chart._h = chart; }
    f.raw.textContent = raw;
  }
  function updateSensorCard(it, m) {
    const f = it.el.f, d = it.d;
    f.look.innerHTML = `${fmtDist(m.km).replace(/<\/?small>/g, ' ')} ${compass(m.brg)}${d.updated ? ` · updated ${ago(d.updated)}` : ''}`;
  }

  const STATIC = {
    webcams: { make: makeCamCard, update: updateCamCard, noun: 'webcams' },
    cams: { make: makeCamCard, update: updateCamCard, noun: 'cameras' },
    alpr: { make: makeAlprCard, update: updateAlprCard, noun: 'plate-reader sites' },
    sensors: { make: makeSensorCard, update: updateSensorCard, noun: 'sensors' },
    water: { make: makeSensorCard, update: updateSensorCard, noun: 'water gauges' },
    radio: { make: makeRadioCard, update: updateRadioCard, noun: 'radio stations, repeaters and receivers' },
    wildlife: { make: makeWildCard, update: updateWildCard, noun: 'wildlife sightings in the past week' },
    safety: { make: makeSafetyCard, update: updateSafetyCard, noun: '911 calls or crime reports' },
    traffic: { make: it => makeEvCard(it, renderTraffic), update: updateEvCard, noun: 'traffic incidents' },
    fires: { make: it => makeEvCard(it, renderFire), update: updateEvCard, noun: 'active wildfires' },
    hazards: { make: it => makeEvCard(it, renderHazard), update: updateEvCard, noun: 'earthquakes, warnings or storm reports' },
    buoys: { make: it => makeEvCard(it, renderBuoy), update: updateEvCard, noun: 'ocean buoys or coastal stations' },
  };
  // Radio is listed as four categories; the other fixed-position layers are one each.
  const RADIO_GROUPS = [
    { key: 'rstation', label: 'Radio stations', test: d => d.kind === 'broadcast' || d.kind === 'weather', noun: 'stations' },
    { key: 'rstream', label: 'Internet radio', test: d => d.kind === 'stream', noun: 'internet stations' },
    { key: 'rrepeater', label: 'Ham repeaters', test: d => d.kind === 'repeater', noun: 'repeaters' },
    { key: 'ratc', label: 'Air traffic control', test: d => d.kind === 'atc', noun: 'airports' },
    { key: 'rsdr', label: 'Web radio receivers', test: d => d.kind === 'sdr', noun: 'receivers' },
  ];
  function layoutStatic(id) {
    const L = LAYER_DEFS[id], st = G[id];
    const groups = id === 'radio' ? RADIO_GROUPS : [{ key: id, label: L.label, test: () => true, noun: STATIC[id].noun }];
    for (const gr of groups) $(`#${gr.key}Sec`).hidden = !S[L.key];
    if (!S[L.key] || !S.me) { st.count = 0; return; }
    const now = performance.now();
    const buckets = groups.map(() => []);
    for (const it of st.items.values()) {
      if (id === 'radio' && !radioKeep(it.d)) continue;
      if (id === 'wildlife' && !wildKeep(it.d)) continue;
      if (id === 'safety' && !safetyKeep(it.d)) continue;
      if (id === 'fires' && S.fireFilter === 'wild' && it.d.type === 'Prescribed burn') continue;
      if (id === 'hazards' && !hazKeep(it.d)) continue;
      const gi = groups.findIndex(gr => gr.test(it.d)); if (gi < 0) continue;
      const pos = { lat: it.d.lat, lon: it.d.lon }, km = distKm(S.me, pos);
      const ekm = it.d.rings?.length ? ringsKm(it.d.rings, km) : km; // areas: distance to their nearest edge (0 inside)
      if (L.far || ekm <= viewKm()) buckets[gi].push({ id: it.id, obj: it, m: { km: ekm, brg: bearing(S.me, pos) } });
    }
    const shown = new Set();
    let total = 0;
    const parts = buckets.map(all => {
      if (id === 'safety') all.sort((a, b) => b.obj.d.when.localeCompare(a.obj.d.when)); // newest first
      else all.sort((a, b) => a.m.km - b.m.km);
      const arr = all.slice(0, STATIC_MAX[id]);
      const sel = all.find(x => x.id === S.selected);
      if (sel && !arr.includes(sel)) arr.push(sel);
      arr.forEach(x => shown.add(x.obj)); total += all.length;
      return { all, arr };
    });
    // cards beyond the list are dropped so their images stop refreshing
    for (const it of st.items.values()) if (it.el && !shown.has(it) && !it.el.isConnected) { camSeen.unobserve(it.el); it.el = null; it.video = false; }
    const capped = id !== 'radio' && st.extra?.capped && total >= st.items.size * 0.98;
    const loaded = st.lastOk || st.error;
    const far = `${Math.round(viewKm() / S.units.km)} ${S.units.dist}`;
    const extra = id === 'water' && st.extra?.pending?.length ? ' More gauges are still loading.' : '';
    groups.forEach((gr, gi) => {
      const { all, arr } = parts[gi];
      const list = id === 'radio' ? (st.lists[gr.key] ||= { order: [], at: 0 }) : st.list;
      place(gr.key, arr, list, now, STATIC[id].make, (x, i) => STATIC[id].update(x.obj, x.m, i), ['radio', 'sensors', 'water', 'safety', 'traffic', 'fires', 'hazards', 'buoys'].includes(id) ? null : L.color);
      $(`#${gr.key}Head`).textContent = `${gr.label} · ${capped ? all.length + '+' : all.length}`;
      // radio: hide empty categories (all but the first, if everything is empty)
      if (id === 'radio' && loaded && !all.length && (gi > 0 || total)) $(`#${gr.key}Sec`).hidden = true;
      const none = $(`#${gr.key}None`);
      none.hidden = !loaded || (all.length > 0 && all.length <= arr.length && !extra);
      if (!none.hidden) {
        const what = id === 'radio' && S.radioFilter !== 'all' ? RADIO_FILTERS[S.radioFilter].toLowerCase() : id === 'radio' ? 'radio'
          : id === 'wildlife' && S.wildFilter !== 'all' ? `${WILD_FILTERS[S.wildFilter].toLowerCase()} seen in the past week` : gr.noun;
        none.innerHTML = st.error ? esc(st.error) : !all.length ? `No ${esc(what)} within ${far}.${id === 'cams' ? ' Traffic cams are available for New York City and California.' : ''}${extra}`
          : all.length > arr.length ? `Showing the ${id === 'safety' ? 'newest' : 'nearest'} ${STATIC_MAX[id]} of ${all.length}${capped ? '+' : ''} ${gr.noun} within ${far}.${extra}` : extra.trim();
      }
      if (id === 'safety') safetyNote(none, all.length);
      if (id === 'traffic' && st.extra && !st.extra.covered) { $('#trafficSec').hidden = true; }
    });
    st.count = total;
    st.countTxt = capped ? `${total}+` : null;
  }

  // Public safety: say how fresh each city's data is, and where the layer has data at all.
  function safetyNote(none, n) {
    const j = G.safety.extra; if (!j) return;
    if (!j.covered) { $('#safetySec').hidden = true; return; }
    const parts = j.sources.map(s => s.error ? `${s.name}: unavailable` : !s.newest ? '' :
      `${s.kind === 'call' ? `${s.city} 911 calls` : `${s.city} crime reports`} run ${ago(s.newest).replace(' ago', '')} behind`).filter(Boolean);
    const notes = j.sources.map(s => s.note).filter(Boolean);
    const prior = none.hidden ? '' : none.textContent.replace(/911 calls or crime reports/, SAFETY_NOUN[S.safetyFilter] || '911 calls or crime reports');
    none.hidden = false;
    none.textContent = `${prior} ${parts.length ? 'Newest data: ' + parts.join(', ') + '.' : ''} ${notes.join(' ')} Locations are blurred to the block or intersection; sensitive calls are withheld.`.replace(/\s+/g, ' ').trim();
  }

  // Radar glyphs: small and unlabeled unless selected, so they don't crowd out aircraft.
  function drawStatic(g) {
    for (const id of ['hazards', 'fires', 'buoys', 'traffic', 'safety', 'wildlife', 'radio', 'water', 'sensors', 'cams', 'webcams', 'alpr']) {
      if (!S[LAYER_DEFS[id].key]) continue;
      if (id === 'safety') { drawSafety(g); continue; }
      if (EV_DRAW[id]) { EV_DRAW[id](g); continue; }
      if (id === 'wildlife') { drawWildlife(g); continue; }
      for (const it of G[id].items.values()) {
        const d = it.d, pos = { lat: d.lat, lon: d.lon }, km = distKm(S.me, pos);
        if (km > viewKm() || (id === 'radio' && !radioKeep(d))) continue;
        let [x, y] = toXY(pos, g), sel = it.id === S.selected;
        const pole = g.iso && (id === 'cams' || id === 'webcams'); // 3D: cameras sit on short poles above the ground
        const color = sel ? '#ffc861' : id === 'water' && d.flood && !/^No/.test(d.flood) ? (/Action/.test(d.flood) ? '#ffc861' : '#ff6b5e') : id === 'sensors' || id === 'water' ? (SENSOR_KIND[d.kind]?.color || LAYER_DEFS[id].color) : id === 'radio' ? (RADIO_KIND[d.kind]?.color || LAYER_DEFS[id].color) : LAYER_DEFS[id].color;
        // dense layers fade as they get crowded (NYC has thousands of cams and readers)
        const n = G[id].count || 1, dense = id === 'sensors' || (id === 'radio' && (d.stream || d.kind === 'atc' || NP.id === it.id)) || (id === 'water' && d.flood && !/^No/.test(d.flood)) ? 1 : Math.max(0.28, Math.min(0.8, 18 / Math.sqrt(n)));
        ctx.globalAlpha = sel ? 1 : dense;
        ctx.fillStyle = color; ctx.strokeStyle = color;
        if (pole) { const ph = (sel ? 22 : 15) * Math.max(0.35, g.st); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y - ph); ctx.stroke(); y -= ph; }
        if (id === 'cams' || id === 'webcams') { const k = sel ? 1.6 : n > 200 ? 0.7 : 1; ctx.fillRect(x - 2.5 * k, y - 2 * k, 5 * k, 4 * k); ctx.beginPath(); ctx.moveTo(x + 2.5 * k, y); ctx.lineTo(x + 5 * k, y - 2 * k); ctx.lineTo(x + 5 * k, y + 2 * k); ctx.fill(); }
        else if (id === 'alpr') {
          ctx.beginPath(); ctx.arc(x, y, sel ? 3 : n > 200 ? 1.3 : 2, 0, Math.PI * 2); ctx.fill();
          if (sel || n < 150) { ctx.lineWidth = 1; for (const dir of d.dirs.slice(0, 3)) { const b = dirXY(pos, dir, g); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.sin(b) * 7, y - Math.cos(b) * 7); ctx.stroke(); } }
        } else if (id === 'radio' && d.kind === 'atc') { // airport: a ring, filled when towered
          const k = sel ? 1.4 : 1;
          ctx.lineWidth = 1.4; ctx.beginPath(); ctx.arc(x, y, 4 * k, 0, Math.PI * 2); ctx.stroke();
          if (d.towered) { ctx.beginPath(); ctx.arc(x, y, 1.8 * k, 0, Math.PI * 2); ctx.fill(); }
        } else if (id === 'radio') { // a dot with radio waves; streams get both arcs
          const k = sel ? 1.4 : 1;
          ctx.beginPath(); ctx.arc(x, y, 1.8 * k, 0, Math.PI * 2); ctx.fill();
          ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(x, y, 4.5 * k, -Math.PI * 0.8, -Math.PI * 0.2); ctx.stroke();
          if (d.stream || d.kind === 'sdr' || sel) { ctx.beginPath(); ctx.arc(x, y, 7.5 * k, -Math.PI * 0.75, -Math.PI * 0.25); ctx.stroke(); }
          if (NP.id === it.id && NP.state === 'playing') { const p = (performance.now() / 900) % 1; ctx.globalAlpha = 1 - p; ctx.beginPath(); ctx.arc(x, y, 4 + p * 14, 0, Math.PI * 2); ctx.stroke(); }
        } else { ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI / 4); ctx.fillRect(-3, -3, 6, 6); ctx.restore(); }
        ctx.globalAlpha = 1;
        if (sel) { ctx.strokeStyle = 'rgba(255,200,97,.6)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(x, y, 12, 0, Math.PI * 2); ctx.stroke(); }
        const t = { x, y, id: it.id, sel, inside: true, size: 5, prio: 1e5 + km, kind: id, nolabel: (id !== 'sensors' || n > 60) && !sel && !(id === 'radio' && NP.id === it.id), detail: '' };
        if (id === 'cams' || id === 'webcams') { t.name = d.name; t.sub = id === 'cams' ? 'Traffic cam' : 'Webcam'; }
        else if (id === 'alpr') { t.name = d.maker || 'Plate reader'; t.sub = d.operator || 'ALPR'; }
        else if (id === 'radio') { t.name = d.name.slice(0, 24); t.sub = d.kind === 'atc' ? (d.freq ? `${d.towered ? 'TWR' : 'CTAF'} ${+d.freq.v.toFixed(3)}` : 'Airport') : freqTxt(d.freq) || RADIO_KIND[d.kind]?.label || ''; if (d.kind === 'atc' && (d.towered || /large/.test(d.type))) t.nolabel = false; }
        else { t.name = d.kind === 'weather' ? d.code : d.name.split(/ at | near |,/)[0].slice(0, 22); t.sub = sensorBrief(d); }
        hitTargets.push(t);
      }
    }
  }
  // Wildlife: a paw print (a small bird mark for birds), fading over the week since it was seen.
  function drawWildlife(g) {
    const G2 = G.wildlife, n = G2.count || 1, now = Date.now();
    for (const it of G2.items.values()) {
      const d = it.d, pos = { lat: d.lat, lon: d.lon }, km = distKm(S.me, pos);
      if (km > viewKm() || !wildKeep(d)) continue;
      const [x, y] = toXY(pos, g), sel = it.id === S.selected;
      const ageH = Math.max(0, (now - wildAt(d)) / 3600e3);
      ctx.globalAlpha = sel ? 1 : Math.max(0.3, 1 - ageH / 168 * 0.7) * (n > 120 ? 0.75 : 1);
      const color = sel ? '#ffc861' : '#e8b86d', k = sel ? 1.5 : 1;
      ctx.fillStyle = color; ctx.strokeStyle = color;
      if (d.group === 'Aves') {
        ctx.lineWidth = 1.5 * k; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x - 5 * k, y - 1.5 * k); ctx.quadraticCurveTo(x - 2 * k, y - 3.5 * k, x, y + 0.5 * k); ctx.quadraticCurveTo(x + 2 * k, y - 3.5 * k, x + 5 * k, y - 1.5 * k); ctx.stroke();
        ctx.lineCap = 'butt';
      } else {
        ctx.beginPath(); ctx.ellipse(x, y + 1.2 * k, 2.6 * k, 2.1 * k, 0, 0, Math.PI * 2); ctx.fill();
        for (const [dx, dy] of [[-3.2, -1.8], [-1.1, -3.6], [1.1, -3.6], [3.2, -1.8]]) { ctx.beginPath(); ctx.arc(x + dx * k, y + dy * k, 0.95 * k, 0, Math.PI * 2); ctx.fill(); }
      }
      ctx.globalAlpha = 1;
      if (sel) { ctx.strokeStyle = 'rgba(255,200,97,.6)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(x, y, 12, 0, Math.PI * 2); ctx.stroke(); }
      hitTargets.push({ x, y, id: it.id, sel, inside: true, size: 5, prio: 1.5e5 + km, kind: 'wildlife', nolabel: !sel && n > 40,
        name: titleCase(d.name).slice(0, 26), sub: d.dateOnly ? '' : ago(d.when), detail: '' });
    }
  }
  function sensorBrief(d) {
    const r = d.r || {};
    if (d.kind === 'weather') return r.temp != null ? tempTxt(r.temp).replace(/<\/?small>/g, '') : '';
    const u = d.u || {};
    if (d.flood && !/^No/.test(d.flood)) return d.flood;
    if (r.stage != null) return `${+r.stage.toFixed(1)} ${u.stage || 'ft'}`;
    if (r.level != null) return `${r.level.toFixed(1)} ft`;
    if (r.flow != null) return `${Math.round(r.flow).toLocaleString()} ${u.flow || 'ft³/s'}`;
    if (r.lake != null) return `${+r.lake.toFixed(1)} ${u.lake || 'ft'}`;
    if (r.depthToWater != null) return `${+r.depthToWater.toFixed(1)} ft deep`;
    if (d.kind === 'air') return r.pm25 != null ? `AQI ${pm25Aqi(r.pm25).aqi}` : '';
    return '';
  }

  // ——— Radio: broadcast stations (with live streams), NOAA Weather Radio, ham repeaters, web SDR receivers ———
  const RADIO_KIND = {
    broadcast: { label: 'Station', color: '#e879f9' },
    stream: { label: 'Internet radio', color: '#c4a1ff' },
    weather: { label: 'Weather radio', color: '#f9a8d4' },
    repeater: { label: 'Repeater', color: '#fde047' },
    sdr: { label: 'Web SDR', color: '#67e8f9' },
    atc: { label: 'Airport radio', color: '#fdba74' },
  };
  const RADIO_FILTERS = { all: 'All radio', listen: 'Playable streams', broadcast: 'Broadcast stations', weather: 'NOAA Weather Radio', repeater: 'Ham repeaters', sdr: 'Web SDR receivers', atc: 'Air traffic control' };
  const radioKeep = d => S.radioFilter === 'all' || (S.radioFilter === 'listen' ? !!d.stream || d.kind === 'sdr'
    : S.radioFilter === 'broadcast' ? d.kind === 'broadcast' || d.kind === 'stream' : d.kind === S.radioFilter);
  const freqTxt = f => !f ? '' : f.unit === 'kHz' ? `${Math.round(f.v)} AM` : f.band === 'FM' ? `${+f.v.toFixed(1)} FM` : `${+f.v.toFixed(f.v >= 100 ? 3 : 4)} MHz`;
  const freqHtml = f => !f ? '—' : f.unit === 'kHz' ? `${Math.round(f.v)}<small>kHz</small>` : `${+f.v.toFixed(f.band === 'FM' ? 1 : 4)}<small>MHz</small>`;
  // nearest web receiver of a type, for "listen on a web SDR" links
  function nearestSdr(d, type) {
    let best = null, bk = 200;
    for (const it of G.radio.items.values()) {
      const x = it.d;
      if (x.kind !== 'sdr' || x.type !== type) continue;
      const k = distKm(d, x); if (k < bk) { bk = k; best = x; }
    }
    return best;
  }
  function sdrTune(d) { // a web receiver tuned to this frequency, where the band fits
    const f = d.freq; if (!f) return null;
    const hz = f.unit === 'kHz' ? f.v * 1e3 : f.v * 1e6;
    if (hz < 30e6) {
      const k = nearestSdr(d, 'KiwiSDR');
      if (k) return { href: `${k.url.replace(/\/$/, '')}/?f=${(hz / 1e3).toFixed(1)}${f.unit === 'kHz' ? 'am' : /^(DMR|D-STAR|YSF)/i.test(d.mode || '') ? 'usb' : 'nbfm'}`, name: k.name };
    }
    const o = nearestSdr(d, 'OpenWebRX');
    if (o) return { href: `${o.url.replace(/\/?$/, '/')}#freq=${Math.round(hz)},mod=${f.unit === 'kHz' || (hz >= 108e6 && hz <= 137e6) ? 'am' : f.band === 'FM' ? 'wfm' : 'nfm'}`, name: o.name, maybe: true };
    return null;
  }

  // One shared player: only one stream plays at a time, and it keeps playing while you pan around.
  const player = new Audio();
  player.preload = 'none';
  const NP = { id: null, d: null, state: 'idle' };
  const canHlsAudio = !!document.createElement('audio').canPlayType('application/vnd.apple.mpegurl');
  function playStream(it) {
    const d = it.d, s = d.stream; if (!s) return;
    if (NP.id === it.id && NP.state !== 'idle') { stopStream(); return; }
    NP.id = it.id; NP.d = d; NP.state = 'loading'; NP.err = '';
    player.src = s.stream; player.play().catch(e => { if (NP.id === it.id) { NP.state = 'error'; NP.err = e.name === 'NotAllowedError' ? 'Tap play again' : 'This stream won\'t play here'; renderNP(); } });
    if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: s.name || d.name, artist: [freqTxt(d.freq), d.city].filter(Boolean).join(' · ') || 'Live radio', album: 'Overhead',
      artwork: s.logo && /^https:/.test(s.logo) ? [{ src: s.logo }] : [] });
    renderNP();
  }
  function stopStream() { player.pause(); player.removeAttribute('src'); player.load(); NP.id = null; NP.d = null; NP.state = 'idle'; renderNP(); }
  player.addEventListener('playing', () => { if (NP.id) { NP.state = 'playing'; renderNP(); } });
  player.addEventListener('waiting', () => { if (NP.id) { NP.state = 'loading'; renderNP(); } });
  player.addEventListener('error', () => { if (NP.id && player.getAttribute('src')) { NP.state = 'error'; NP.err = 'This stream won\'t play here'; renderNP(); } });
  function renderNP() {
    const bar = $('#nowPlaying'), d = NP.d;
    bar.hidden = !NP.id;
    if (d) {
      bar.querySelector('.np-name').textContent = d.stream?.name || d.name;
      bar.querySelector('.np-sub').textContent = NP.state === 'error' ? NP.err : NP.state === 'loading' ? 'Connecting…' : ['Live', freqTxt(d.freq)].filter(Boolean).join(' · ');
      bar.classList.toggle('err', NP.state === 'error');
      bar.classList.toggle('on', NP.state === 'playing');
    }
    for (const it of G.radio?.items.values() || []) if (it.el?.f.play) renderPlayBtn(it);
  }
  function renderPlayBtn(it) {
    const b = it.el.f.play, me = NP.id === it.id;
    b.classList.toggle('on', me && NP.state === 'playing');
    b.innerHTML = !me || NP.state === 'idle' ? '▶ Listen live' : NP.state === 'loading' ? '<span class="eq"></span>Connecting…' : NP.state === 'error' ? '▶ Try again' : '<span class="eq"><i></i><i></i><i></i></span>Stop';
  }

  function makeRadioCard(it) {
    const el = document.createElement('article');
    const d = it.d, K = RADIO_KIND[d.kind] || RADIO_KIND.broadcast;
    el.className = 'card sensor radio ' + d.kind;
    el.style.setProperty('--kc', K.color);
    el.innerHTML = `
      <div class="body">
        <div class="title"><span class="logo" data-f="logo"></span><span class="cs" data-f="cs"></span><span class="route kind" data-f="route"></span></div>
        <div class="airline" data-f="airline"></div>
        <div class="model" data-f="model"></div>
        <div class="stats" data-f="stats"></div>
        <div class="listen" data-f="listen"></div>
        <div class="raw muted" data-f="raw"></div>
        <div class="look links" data-f="links"></div>
      </div>`;
    el.f = {}; el.querySelectorAll('[data-f]').forEach(n => el.f[n.dataset.f] = n);
    el.addEventListener('click', e => cardClick(e, it.id));
    it.el = el;
    renderRadio(it);
    return el;
  }
  const linkA = (href, txt) => href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(txt)}</a>` : '';
  function renderRadio(it) {
    const f = it.el?.f; if (!f) return;
    const d = it.d, K = RADIO_KIND[d.kind] || RADIO_KIND.broadcast, s = d.stream;
    f.cs.textContent = d.name;
    f.route.textContent = d.kind === 'atc' ? (d.towered ? 'Tower' : d.freq ? 'CTAF' : 'Airport') : d.kind === 'broadcast' || d.kind === 'weather' ? (freqTxt(d.freq) || K.label) : d.kind === 'repeater' ? `${freqTxt(d.freq)}` : K.label;
    if (s?.logo && /^https:/.test(s.logo)) { if (!f.logo.firstChild) { const im = new Image(); im.referrerPolicy = 'no-referrer'; im.alt = ''; im.onerror = () => im.remove(); im.src = s.logo; f.logo.append(im); } }
    let sub = '', model = '', stats = '', raw = '', links = '';
    const tune = d.kind !== 'sdr' && !s ? sdrTune(d) : null;
    if (d.kind === 'broadcast' || d.kind === 'stream' || d.kind === 'weather') {
      sub = [d.title, d.city].filter(Boolean).join(' · ') || (d.kind === 'stream' ? 'Internet radio' : K.label);
      model = d.kind === 'weather' ? 'NOAA Weather Radio: continuous forecasts and alerts from the National Weather Service' : s ? (s.tags.join(', ') || '') : 'No live stream found for this station';
      stats = (d.freq || d.kind !== 'stream' ? stat('Frequency', freqHtml(d.freq)) : '') + (s ? stat('Stream', `${esc(s.codec || 'Audio')}${s.bitrate ? `<small>${s.bitrate} kbps</small>` : ''}`) : '');
      links = linkA(d.web, 'Website') + linkA(d.wiki, 'Wikipedia') + (s ? linkA(`https://www.radio-browser.info/history/${s.rb}`, 'Radio Browser') : '') + (!d.wiki && d.wikidata ? linkA(d.wikidata, 'Wikidata') : '');
    } else if (d.kind === 'repeater') {
      sub = [d.group && d.group !== d.mode ? `${d.group} repeater` : 'Ham repeater', d.city].filter(Boolean).join(' · ');
      model = d.on ? '' : 'Listed as not operational';
      const off = d.offset ? `${d.offset > 0 ? '+' : '−'}${Math.abs(d.offset) >= 1 ? Math.abs(d.offset).toFixed(1) : Math.round(Math.abs(d.offset) * 1000) / 1000}<small>MHz</small>` : 'Simplex';
      stats = stat('Output', freqHtml(d.freq)) + stat('Offset', off) + stat(/^(DMR)/i.test(d.mode) ? 'Color code' : 'Tone', d.tone ? esc(d.tone.replace(/^CC/, '')) + (/^\d/.test(d.tone) && !/^CC/.test(d.tone) ? '<small>Hz</small>' : '') : '—')
        + stat('Mode', esc(d.mode || '—')) + (d.node ? stat(d.group || 'Node', esc(d.node)) : '') + (d.power ? stat('Power', esc(d.power)) : '');
      raw = d.note.replace(/\s*See https?:\S+/g, '').trim();
      const nodeLink = /irlp/i.test(d.group) && d.node ? `https://www.irlp.net/status/index.php?nodeid=${d.node}` : /allstar/i.test(d.group) && d.node ? `https://stats.allstarlink.org/stats/${d.node}` : /dmr/i.test(d.group) && d.node ? `https://brandmeister.network/?page=repeater&id=${d.node}` : '';
      links = linkA(d.link, 'HearHam') + linkA(nodeLink, d.group || 'Node');
    } else if (d.kind === 'atc') {
      sub = [d.title, d.city].filter(Boolean).join(' · ');
      model = [d.type[0].toUpperCase() + d.type.slice(1), d.iata, d.towered ? 'control tower' : d.freq ? 'no tower: pilots talk to each other on the common frequency' : ''].filter(Boolean).join(' · ');
      const seen = new Set();
      stats = (d.freqs || []).filter(x => { const k = x.d + x.f; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 10)
        .map(x => stat(esc((x.d || x.t).replace(/^CLNC DEL$/, 'Clearance').slice(0, 22)), `${+x.f.toFixed(3)}<small>MHz</small>`)).join('') || stat('Frequencies', 'Not listed');
      links = linkA(d.web, 'Website') + linkA(d.wiki, 'Wikipedia') + linkA(d.link, 'OurAirports');
    } else if (d.kind === 'sdr') {
      sub = [d.type, d.city].filter(Boolean).join(' · ');
      model = d.antenna ? `Antenna: ${d.antenna}` : 'A radio receiver you can tune from your browser';
      stats = (d.bands ? stat('Covers', esc(d.bands)) : '') + (d.max ? stat('Listeners', `${d.users}<small>of ${d.max}</small>`) : '');
    }
    f.airline.textContent = sub;
    f.model.textContent = model;
    const h = stats + `<div class="stat"><div class="k">Distance</div><div class="v" data-x="dist"></div></div><div class="stat"><div class="k">Direction</div><div class="v" data-x="dir"></div></div>`;
    if (f.stats._h !== h) { f.stats.innerHTML = h; f.stats._h = h; f.dist = f.stats.querySelector('[data-x=dist]'); f.dir = f.stats.querySelector('[data-x=dir]'); }
    f.raw.textContent = raw;
    let listen = '';
    if (s) listen = `<button class="playbtn" data-f="play"></button>${s.hls && !canHlsAudio ? '' : ''}<a class="alt" href="${esc(s.stream)}" target="_blank" rel="noopener">Open stream</a>`;
    else if (d.kind === 'sdr') listen = `<a class="playbtn" href="${esc(d.url)}" target="_blank" rel="noopener">▶ Open receiver</a>`;
    else if (d.kind === 'atc') listen = `<a class="playbtn" href="${esc(d.liveatc)}" target="_blank" rel="noopener">▶ Live ATC audio</a><span class="alt muted">on LiveATC.net, if it has a feed here</span>`
      + (tune ? `<a class="alt" href="${esc(tune.href)}" target="_blank" rel="noopener" title="${esc(tune.name)}">Tune a nearby web SDR to ${esc(freqTxt(d.freq))}</a>` : '');
    else if (tune) listen = `<a class="playbtn ghost" href="${esc(tune.href)}" target="_blank" rel="noopener" title="${esc(tune.name)}">▶ Tune nearby web SDR</a><span class="alt muted">${esc(tune.name.slice(0, 40))}${tune.maybe ? ' · if it covers this band' : ''}</span>`;
    if (f.listen._h !== listen) {
      f.listen._h = listen; f.listen.innerHTML = listen;
      f.play = f.listen.querySelector('[data-f=play]');
      if (f.play) { f.play.onclick = e => { e.stopPropagation(); playStream(it); }; renderPlayBtn(it); }
    }
    if (f.links._h !== links) { f.links.innerHTML = links; f.links._h = links; }
  }
  function updateRadioCard(it, m) {
    const f = it.el.f;
    if (f.dist) f.dist.innerHTML = fmtDist(m.km);
    if (f.dir) f.dir.innerHTML = `${ARROW_SM(m.brg)}${compass(m.brg)}`;
  }

  // ——— Radar ———
  const cv = $('#radar'), ctx = cv.getContext('2d');
  let W = 0, H = 0, DPR = 1, sweep = 0, lastFrame = performance.now();
  function resize() {
    DPR = Math.min(2, window.devicePixelRatio || 1);
    const r = cv.getBoundingClientRect();
    W = r.width; H = r.height;
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    ISO.cv.width = cv.width; ISO.cv.height = cv.height;
  }
  new ResizeObserver(resize).observe(cv);

  // Desktop: a round radar. Mobile: a full-screen map; the radius fits the short side and the corners show more.
  function geom() {
    if (isMobile()) {
      const R = Math.max(40, Math.min(W, H) / 2 - 20);
      return { cx: W / 2, cy: H / 2, R, scale: R / S.radiusKm, full: true };
    }
    const R = Math.max(40, Math.min(W, H) / 2 - 56);
    if (isoOn()) { // 3D: the ground disc is foreshortened, so it can be wider and sit lower, leaving sky above for aircraft
      const t = rad(S.isoTilt), R3 = Math.max(40, Math.min(W / 2 - 70, (H / 2 - 40) / Math.max(0.45, Math.cos(t))));
      TERR.z = terrZoom(S.radiusKm);
      const z0 = terrainAt(S.me.lat, S.me.lon); if (z0 != null) TERR.z0 = z0;
      return { cx: W / 2, cy: H / 2 + R3 * 0.18, R: R3, scale: R3 / S.radiusKm, iso: true, h: rad(S.isoHead), t, ct: Math.cos(t), st: Math.sin(t), z0: TERR.z0 };
    }
    return { cx: W / 2, cy: H / 2 + 10, R, scale: R / S.radiusKm };
  }
  // How far the view reaches: what's listed and fetched.
  const viewKm = () => isMobile() && W ? Math.hypot(W, H) / 2 / geom().scale : S.radiusKm;
  // altM: height above sea level in meters (3D only); ground level when left out
  function toXY(pos, g, altM) {
    const km = distKm(S.me, pos), b = rad(bearing(S.me, pos));
    if (g.iso) return isoXY(Math.sin(b) * km, Math.cos(b) * km, ((altM ?? terrainAt(pos.lat, pos.lon) ?? g.z0) - g.z0) / 1000, g);
    return [g.cx + Math.sin(b) * km * g.scale, g.cy - Math.cos(b) * km * g.scale];
  }
  // Which way a compass bearing points on screen (radians, clockwise from screen-up)
  function dirXY(pos, brgDeg, g, altM) {
    if (!g.iso) return rad(brgDeg || 0);
    const [x0, y0] = toXY(pos, g, altM ?? g.z0), [x1, y1] = toXY(project(pos, 0.5, brgDeg || 0), g, altM ?? g.z0);
    return Math.atan2(x1 - x0, y0 - y1);
  }

  // ——— Desktop 3D view ———
  // An oblique (orthographic) camera: heading = the compass direction it looks toward, tilt = degrees from straight down.
  // The ground is a WebGL mesh of real terrain heights (AWS Terrain Tiles, Terrarium encoding, keyless with CORS) at
  // true 1:1 vertical scale, hillshaded, with the same OpenStreetMap drawing laid on it as a texture. Everything else is
  // drawn on the 2D canvas above it through the same projection: most layers on the ground, cameras on short poles,
  // aircraft and balloons at their altitude with a line down to the ground. Satellites are left out.
  const isoOn = () => S.iso && S.me && !isMobile() && !!ISO.gl;
  function isoXY(e, n, z, g) { // e/n/z in km from the center (z relative to the center's ground)
    const rx = e * Math.cos(g.h) - n * Math.sin(g.h), ry = e * Math.sin(g.h) + n * Math.cos(g.h);
    return [g.cx + rx * g.scale, g.cy - (ry * g.ct + z * g.st) * g.scale];
  }
  function screenToGround(dx, dy, g) { // screen offset from the center → { km, brg } on the center's ground level
    if (!g.iso) return { km: Math.hypot(dx, dy) / g.scale, brg: deg(Math.atan2(dx, -dy)) };
    const rx = dx / g.scale, ry = -dy / g.scale / Math.max(0.05, g.ct);
    const e = rx * Math.cos(g.h) + ry * Math.sin(g.h), n = -rx * Math.sin(g.h) + ry * Math.cos(g.h);
    return { km: Math.hypot(e, n), brg: deg(Math.atan2(e, n)) };
  }

  const TERR = { tiles: new Map(), z: 10, z0: 0, ver: 0 };
  const TERR_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
  const ISO_N = 128; // mesh cells per side
  // tile pixels about the size of a mesh cell
  const terrZoom = rKm => Math.max(4, Math.min(13, Math.round(Math.log2(40075 * Math.cos(rad(S.me?.lat || 0)) * ISO_N / (2 * rKm * 1.05) / 256) + 0.5)));
  function terrTile(z, x, y, load) {
    const k = `${z}/${x}/${y}`;
    let t = TERR.tiles.get(k);
    if (t || !load) return t?.h || null;
    t = {}; TERR.tiles.set(k, t);
    if (TERR.tiles.size > 300) TERR.tiles.delete(TERR.tiles.keys().next().value);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = c.height = 256;
      const x2 = c.getContext('2d', { willReadFrequently: true }); x2.drawImage(img, 0, 0);
      const px = x2.getImageData(0, 0, 256, 256).data, h = new Float32Array(256 * 256);
      // sea floor is flattened to the water's surface
      for (let i = 0; i < h.length; i++) h[i] = Math.max(0, px[i * 4] * 256 + px[i * 4 + 1] + px[i * 4 + 2] / 256 - 32768);
      t.h = h; TERR.ver++;
    };
    img.onerror = () => { t.h = new Float32Array(256 * 256); TERR.ver++; };
    img.src = TERR_URL.replace('{z}', z).replace('{x}', x).replace('{y}', y);
    return null;
  }
  function terrainAt(lat, lon) { // meters above sea level, or null before any covering tile has loaded
    for (let up = 0; up <= 5; up++) {
      const z = TERR.z - up; if (z < 0) break;
      const n = 2 ** z, fx = mercX(lon, z), fy = mercY(lat, z), tx = Math.floor(fx), ty = Math.floor(fy);
      if (ty < 0 || ty >= n) return null;
      const h = terrTile(z, ((tx % n) + n) % n, ty, up === 0);
      if (!h) continue;
      const px = Math.min(254.999, Math.max(0, (fx - tx) * 256 - 0.5)), py = Math.min(254.999, Math.max(0, (fy - ty) * 256 - 0.5));
      const i = Math.floor(px), j = Math.floor(py), a = px - i, b = py - j, o = j * 256 + i;
      return (h[o] * (1 - a) + h[o + 1] * a) * (1 - b) + (h[o + 256] * (1 - a) + h[o + 257] * a) * b;
    }
    return null;
  }

  const ISO = { cv: $('#iso3d'), gl: null, meshKey: '', texKey: '', texAt: 0, hasTex: false, n: 0 };
  ISO.texCanvas = document.createElement('canvas');
  (function initIso() {
    const gl = ISO.cv.getContext('webgl', { antialias: true, alpha: true, premultipliedAlpha: true });
    if (!gl) return;
    const sh = (type, src) => { const o = gl.createShader(type); gl.shaderSource(o, src); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
    const prog = gl.createProgram();
    try {
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, `
        attribute vec3 aPos; attribute vec2 aUV; attribute float aShade;
        uniform vec2 uView, uC; uniform float uScale, uH, uT, uZ0, uR;
        varying vec2 vUV; varying float vShade, vR, vZ;
        void main() {
          float rx = aPos.x * cos(uH) - aPos.y * sin(uH), ry = aPos.x * sin(uH) + aPos.y * cos(uH), z = aPos.z - uZ0;
          float sx = uC.x + rx * uScale, sy = uC.y - (ry * cos(uT) + z * sin(uT)) * uScale;
          float d = -ry * sin(uT) + z * cos(uT);
          gl_Position = vec4(sx / uView.x * 2.0 - 1.0, 1.0 - sy / uView.y * 2.0, -d / 4000.0, 1.0);
          vUV = aUV; vShade = aShade; vR = length(aPos.xy) / uR; vZ = aPos.z;
        }`));
      gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, `
        precision mediump float;
        uniform sampler2D uTex; uniform float uMap;
        varying vec2 vUV; varying float vShade, vR, vZ;
        void main() {
          if (vR > 1.0) discard;
          float sh = clamp((vShade - 0.72) * 2.6 + 0.45, 0.0, 1.0); // flat ground sits mid-tone; slopes go light or dark
          vec3 base = mix(vec3(0.02, 0.03, 0.045), vec3(0.26, 0.30, 0.36), sh);
          base += vec3(0.035, 0.03, 0.015) * clamp(vZ / 2.5, 0.0, 1.0); // a touch warmer up high
          vec4 m = texture2D(uTex, vUV) * uMap;
          vec3 col = mix(base, m.rgb, m.a);
          float ring = smoothstep(0.982, 0.992, vR) * (1.0 - smoothstep(0.992, 1.0, vR));
          col = mix(col, vec3(0.56, 0.89, 1.0), ring * 0.4);
          float a = 1.0 - smoothstep(0.995, 1.0, vR);
          gl_FragColor = vec4(col * a, a);
        }`));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    } catch (err) { console.warn('3D view unavailable:', err); return; }
    ISO.gl = gl; ISO.prog = prog;
    ISO.loc = {};
    for (const n of ['aPos', 'aUV', 'aShade']) ISO.loc[n] = gl.getAttribLocation(prog, n);
    for (const n of ['uView', 'uC', 'uScale', 'uH', 'uT', 'uZ0', 'uR', 'uTex', 'uMap']) ISO.loc[n] = gl.getUniformLocation(prog, n);
    ISO.vbuf = gl.createBuffer(); ISO.ibuf = gl.createBuffer();
    const idx = new Uint16Array(ISO_N * ISO_N * 6);
    let k = 0;
    for (let j = 0; j < ISO_N; j++) for (let i = 0; i < ISO_N; i++) {
      const a = j * (ISO_N + 1) + i, b = a + 1, c = a + ISO_N + 1, d = c + 1;
      idx.set([a, c, b, b, c, d], k); k += 6;
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ISO.ibuf); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    ISO.n = idx.length;
    ISO.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, ISO.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    for (const [p, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, p, v);
  })();
  const isoRadius = () => S.radiusKm * 1.03; // the terrain reaches a little past the visible radius
  function buildIsoMesh(g) {
    const gl = ISO.gl, N = ISO_N, Rm = isoRadius(), cosL = Math.cos(rad(S.me.lat));
    const hts = new Float32Array((N + 1) ** 2), v = new Float32Array((N + 1) ** 2 * 6), step = 2 * Rm / N;
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
      const e = -Rm + i * step, n = Rm - j * step;
      hts[j * (N + 1) + i] = (terrainAt(S.me.lat + n / 111.32, S.me.lon + e / (111.32 * cosL)) ?? g.z0) / 1000;
    }
    const L = [-0.45, 0.55, 0.7], ll = Math.hypot(...L); // light from the northwest, as on a relief map
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
      const o = j * (N + 1) + i, hl = hts[j * (N + 1) + Math.max(0, i - 1)], hr = hts[j * (N + 1) + Math.min(N, i + 1)];
      const hu = hts[Math.max(0, j - 1) * (N + 1) + i], hd = hts[Math.min(N, j + 1) * (N + 1) + i];
      const dzdx = (hr - hl) / (2 * step), dzdy = (hu - hd) / (2 * step), nl = Math.hypot(dzdx, dzdy, 1);
      const shade = Math.max(0, (-dzdx * L[0] - dzdy * L[1] + L[2]) / nl / ll);
      v.set([-Rm + i * step, Rm - j * step, hts[o], i / N, j / N, shade], o * 6);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, ISO.vbuf); gl.bufferData(gl.ARRAY_BUFFER, v, gl.STATIC_DRAW);
  }
  function renderIsoTexture(g) { // the same map drawing as the flat view, top-down, covering the terrain square
    const Rm = isoRadius(), Rs = Math.min(g.R * 1.03, 2048 / DPR), dpr = Math.min(DPR, 4096 / (2 * Rs));
    renderMap({ cx: Rs, cy: Rs, R: Rs, scale: Rs / Rm, full: true }, ISO.texCanvas, 2 * Rs, 2 * Rs, dpr);
    const gl = ISO.gl;
    gl.bindTexture(gl.TEXTURE_2D, ISO.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, ISO.texCanvas);
    ISO.hasTex = true;
  }
  function drawIso(g, now) {
    const gl = ISO.gl;
    ISO.cv.hidden = false;
    const mk = [S.me.lat.toFixed(5), S.me.lon.toFixed(5), S.radiusKm.toFixed(4), TERR.z, TERR.ver].join();
    if (mk !== ISO.meshKey) { ISO.meshKey = mk; buildIsoMesh(g); }
    if (S.showMap) {
      const tk = [S.me.lat.toFixed(5), S.me.lon.toFixed(5), S.radiusKm.toFixed(4), Math.round(g.R), DPR].join();
      if ((tk !== ISO.texKey || mapDirty) && now - ISO.texAt > 120) { ISO.texKey = tk; mapDirty = false; ISO.texAt = now; renderIsoTexture(g); }
    }
    gl.viewport(0, 0, ISO.cv.width, ISO.cv.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
    gl.useProgram(ISO.prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, ISO.vbuf);
    const L = ISO.loc;
    gl.enableVertexAttribArray(L.aPos); gl.vertexAttribPointer(L.aPos, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(L.aUV); gl.vertexAttribPointer(L.aUV, 2, gl.FLOAT, false, 24, 12);
    gl.enableVertexAttribArray(L.aShade); gl.vertexAttribPointer(L.aShade, 1, gl.FLOAT, false, 24, 20);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ISO.ibuf);
    gl.uniform2f(L.uView, W, H); gl.uniform2f(L.uC, g.cx, g.cy);
    gl.uniform1f(L.uScale, g.scale); gl.uniform1f(L.uH, g.h); gl.uniform1f(L.uT, g.t);
    gl.uniform1f(L.uZ0, g.z0 / 1000); gl.uniform1f(L.uR, isoRadius());
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, ISO.tex); gl.uniform1i(L.uTex, 0);
    gl.uniform1f(L.uMap, S.showMap && ISO.hasTex ? 1 : 0);
    gl.drawElements(gl.TRIANGLES, ISO.n, gl.UNSIGNED_SHORT, 0);
    // compass letters on the ground just past the rim
    ctx.save();
    ctx.fillStyle = 'rgba(200,210,222,.6)'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif';
    for (const [t, b] of [['N', 0], ['E', 90], ['S', 180], ['W', 270]]) { const [x, y] = toXY(project(S.me, S.radiusKm * 1.1, b), g, g.z0); ctx.fillText(t, x, y); }
    if (S.showMap) { ctx.font = '10px ui-sans-serif, system-ui, sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom'; ctx.fillStyle = 'rgba(123,135,150,.6)'; ctx.fillText('© OpenStreetMap · OpenFreeMap · Terrain: AWS Terrain Tiles', W - 10, H - 8); }
    ctx.restore();
  }

  // ——— Map background: OpenStreetMap vector tiles from OpenFreeMap (keyless), drawn as faint thin lines ———
  // Only roads, rail, waterways, water and runways are kept. Tiles sit in Web Mercator around you, scaled to the
  // radar's px per km, which matches the radar's own projection closely at these ranges. The result is cached in
  // an offscreen canvas and redrawn only when you move, zoom, resize or a tile arrives.
  const MAP_TILES = 'https://tiles.openfreemap.org/planet/{v}/{z}/{x}/{y}.pbf';
  let mapVersion = null, mapVersionP = null;
  const mapTiles = new Map();
  const mapCanvas = document.createElement('canvas'), mctx = mapCanvas.getContext('2d');
  let mapKey = '', mapDirty = true;
  const mercX = (lon, z) => (lon + 180) / 360 * 2 ** z;
  const mercY = (lat, z) => { const s = Math.sin(rad(lat)); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2 ** z; };

  // Minimal Mapbox Vector Tile reader (protobuf): layers -> features -> geometry commands.
  function pbf(buf) {
    let pos = 0;
    const varint = () => { let r = 0, m = 1, b; do { b = buf[pos++]; r += (b & 0x7f) * m; m *= 128; } while (b & 0x80); return r; };
    return {
      get pos() { return pos; }, set pos(v) { pos = v; }, varint,
      fields(end, fn) { // fn(tag, type) must consume the value, or return false to skip it
        while (pos < end) {
          const k = varint(), tag = Math.floor(k / 8), type = k & 7;
          if (fn(tag, type) !== false) continue;
          if (type === 0) varint(); else if (type === 1) pos += 8; else if (type === 2) pos += varint() + 0; else if (type === 5) pos += 4;
        }
      },
      bytes() { const n = varint(), a = pos; pos += n; return [a, pos]; },
      str() { const [a, b] = this.bytes(); return new TextDecoder().decode(buf.subarray(a, b)); },
    };
  }
  const MAP_LAYERS = new Set(['water', 'waterway', 'transportation', 'aeroway']);
  function decodeTile(buf) {
    const r = pbf(buf), out = [];
    r.fields(buf.length, (tag, type) => {
      if (tag !== 3 || type !== 2) return false;
      const [a, b] = r.bytes(), save = r.pos;
      const L = { name: '', feats: [], keys: [], vals: [], extent: 4096 };
      r.pos = a;
      r.fields(b, (t, ty) => {
        if (t === 1) L.name = r.str();
        else if (t === 2) L.feats.push(r.bytes());
        else if (t === 3) L.keys.push(r.str());
        else if (t === 4) {
          const [va, vb] = r.bytes(), sv = r.pos; let v = null; r.pos = va;
          r.fields(vb, (vt, vty) => { if (vt === 1) v = r.str(); else if (vt === 4 || vt === 5) v = r.varint(); else if (vt === 7) v = !!r.varint(); else return false; });
          L.vals.push(v); r.pos = sv;
        } else if (t === 5) L.extent = r.varint();
        else return false;
      });
      r.pos = save;
      if (!MAP_LAYERS.has(L.name)) return;
      for (const [fa, fb] of L.feats) {
        const f = { type: 0, props: {}, geom: null }; r.pos = fa;
        r.fields(fb, (t, ty) => {
          if (t === 2) { const [ta, tb] = r.bytes(), sv = r.pos; r.pos = ta; while (r.pos < tb) { const k = r.varint(), v = r.varint(); f.props[L.keys[k]] = L.vals[v]; } r.pos = sv; }
          else if (t === 3) f.type = r.varint();
          else if (t === 4) f.geom = r.bytes();
          else return false;
        });
        if (f.geom) out.push({ layer: L.name, extent: L.extent, ...f, path: geomPath(buf, f.geom, f.type) });
      }
      r.pos = save;
    });
    return out;
  }
  function geomPath(buf, [a, b], type) {
    const r = pbf(buf); r.pos = a;
    const p = new Path2D(); let x = 0, y = 0;
    const zz = n => (n >>> 1) ^ -(n & 1);
    while (r.pos < b) {
      const c = r.varint(), id = c & 7, n = c >> 3;
      if (id === 7) { if (type === 3) p.closePath(); continue; }
      for (let i = 0; i < n; i++) {
        x += zz(r.varint()); y += zz(r.varint());
        if (id === 1) p.moveTo(x, y); else p.lineTo(x, y);
      }
    }
    return p;
  }
  // style: [fill, stroke, width in css px, dash] — deliberately faint
  function mapStyle(f) {
    const c = f.props.class;
    if (f.layer === 'water') return f.type === 3 ? ['rgba(70,120,170,.13)'] : null;
    if (f.layer === 'waterway') return [null, 'rgba(95,160,215,.38)', c === 'river' ? 1 : 0.6];
    if (f.layer === 'aeroway') return f.type === 3 && (c === 'runway' || c === 'taxiway') ? ['rgba(190,205,222,.14)'] : f.type === 2 && c === 'runway' ? [null, 'rgba(190,205,222,.3)', 1.4] : null;
    if (f.layer === 'transportation') {
      if (f.type !== 2 || f.props.brunnel === 'tunnel') return null;
      if (c === 'motorway' || c === 'trunk') return [null, 'rgba(205,214,228,.34)', 1.1];
      if (c === 'primary' || c === 'secondary') return [null, 'rgba(205,214,228,.22)', 0.8];
      if (c === 'tertiary' || c === 'minor') return [null, 'rgba(205,214,228,.12)', 0.5];
      if (c === 'rail' || c === 'transit') return [null, 'rgba(111,224,176,.22)', 0.6, [3, 3]];
      if (c === 'ferry') return [null, 'rgba(95,160,215,.25)', 0.6, [2, 3]];
    }
    return null;
  }
  async function loadTile(z, x, y) {
    const k = `${z}/${x}/${y}`;
    if (mapTiles.has(k)) { const t = mapTiles.get(k); mapTiles.delete(k); mapTiles.set(k, t); return t.feats; }
    const t = { feats: null }; mapTiles.set(k, t);
    if (mapTiles.size > 300) mapTiles.delete(mapTiles.keys().next().value);
    try {
      if (!mapVersion) {
        mapVersionP ||= fetch('https://tiles.openfreemap.org/planet').then(r => r.json()).then(j => j.tiles[0].match(/planet\/([^/]+)\//)[1]);
        mapVersion = await mapVersionP;
      }
      const r = await fetch(MAP_TILES.replace('{v}', mapVersion).replace('{z}', z).replace('{x}', x).replace('{y}', y));
      if (!r.ok) throw new Error(r.status);
      const feats = decodeTile(new Uint8Array(await r.arrayBuffer()));
      t.feats = feats.map(f => ({ ...f, style: mapStyle(f) })).filter(f => f.style)
        .sort((a, b) => (a.style[0] ? 0 : 1) - (b.style[0] ? 0 : 1) || (a.style[2] || 0) - (b.style[2] || 0));
      mapDirty = true;
    } catch { mapVersionP = mapVersion ? mapVersionP : null; setTimeout(() => mapTiles.delete(k), 15000); }
    return null;
  }
  const tileFeats = (z, x, y) => { const t = mapTiles.get(`${z}/${x}/${y}`); if (!t) loadTile(z, x, y); return t?.feats || null; };
  function drawTile(c, feats, x, y, px) {
    const ext = feats[0]?.extent || 4096, k = px / ext;
    c.save(); c.translate(x, y); c.scale(k, k);
    c.beginPath(); c.rect(0, 0, ext, ext); c.clip(); // tiles carry a buffer past their edge; avoid double-drawing it
    for (const f of feats) {
      const [fill, stroke, w, dash] = f.style;
      if (fill) { c.fillStyle = fill; c.fill(f.path); }
      if (stroke) { c.strokeStyle = stroke; c.lineWidth = w / k; c.setLineDash(dash ? dash.map(d => d / k) : []); c.stroke(f.path); }
    }
    c.restore();
  }
  function renderMap(g, cnv = mapCanvas, w = W, h = H, dpr = DPR) {
    const lat = S.me.lat, cosL = Math.cos(rad(lat));
    const z = Math.max(0, Math.min(14, Math.round(Math.log2(g.scale * 40075.017 * cosL / 256))));
    const px = g.scale * 40075.017 * cosL / 2 ** z; // css px per tile
    const mx = mercX(S.me.lon, z), my = mercY(lat, z), n = 2 ** z;
    const [rl, rr, rt, rb] = g.full ? [g.cx, w - g.cx, g.cy, h - g.cy] : Array(4).fill(g.R + 4);
    cnv.width = Math.round(w * dpr); cnv.height = Math.round(h * dpr);
    const c = cnv === mapCanvas ? mctx : cnv.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.lineCap = 'round'; c.lineJoin = 'round';
    if (!g.full) { c.beginPath(); c.arc(g.cx, g.cy, g.R + 2, 0, Math.PI * 2); c.clip(); }
    for (let ty = Math.floor(my - rt / px); ty <= Math.floor(my + rb / px); ty++) {
      if (ty < 0 || ty >= n) continue;
      for (let tx = Math.floor(mx - rl / px); tx <= Math.floor(mx + rr / px); tx++) {
        const x = g.cx + (tx - mx) * px, y = g.cy + (ty - my) * px, wx = ((tx % n) + n) % n;
        const feats = tileFeats(z, wx, ty);
        if (feats) { drawTile(c, feats, x, y, px); continue; }
        // until it loads, draw the loaded parent tile, clipped to this square
        for (let up = 1; up <= 3 && z - up >= 0; up++) {
          const f = 2 ** up, pf = mapTiles.get(`${z - up}/${Math.floor(wx / f)}/${Math.floor(ty / f)}`)?.feats;
          if (!pf) continue;
          c.save(); c.beginPath(); c.rect(x, y, px, px); c.clip();
          drawTile(c, pf, x - (wx % f) * px, y - (ty % f) * px, px * f);
          c.restore(); break;
        }
      }
    }
  }
  function drawMap(g) {
    const key = [S.me.lat.toFixed(5), S.me.lon.toFixed(5), g.scale.toFixed(4), W, H, DPR, !!g.full].join();
    if (key !== mapKey || mapDirty) { mapKey = key; mapDirty = false; renderMap(g); }
    ctx.drawImage(mapCanvas, 0, 0, W, H);
    ctx.save();
    ctx.font = '10px ui-sans-serif, system-ui, sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
    ctx.fillStyle = 'rgba(123,135,150,.6)';
    ctx.fillText('© OpenStreetMap · OpenFreeMap', W - 10, H - 8);
    ctx.restore();
  }

  // Full-screen map: a scale bar and a north mark instead of radar rings.
  function drawScale(g) {
    const maxU = (W * 0.32) / g.scale / S.units.km, step = niceStep(maxU * 3);
    const u = [5, 2.5, 2, 1].map(k => k * 10 ** Math.floor(Math.log10(maxU))).find(v => v <= maxU) || step;
    const len = u * S.units.km * g.scale, x = 16, y = H - 118;
    ctx.save();
    ctx.strokeStyle = 'rgba(200,210,222,.55)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(x, y - 4); ctx.lineTo(x, y); ctx.lineTo(x + len, y); ctx.lineTo(x + len, y - 4); ctx.stroke();
    ctx.fillStyle = 'rgba(200,210,222,.7)'; ctx.font = '11px ui-sans-serif, system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    ctx.fillText(`${+u.toFixed(2)} ${S.units.dist}`, x + 4, y - 4);
    ctx.restore();
  }
  function niceStep(maxUnits) {
    const raw = maxUnits / 3, mag = 10 ** Math.floor(Math.log10(raw));
    return [1, 2, 2.5, 5, 10].map(s => s * mag).find(s => s >= raw) || raw;
  }

  // 3D: a thin line from something in the air down to the ground below it, with a small shadow dot
  function dropLine(x, y, [gx, gy], color) {
    if (gy - y < 2) return;
    ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.setLineDash([1.5, 2.5]);
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(gx, gy); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = color; ctx.beginPath(); ctx.ellipse(gx, gy, 2.2, 2.2 * Math.max(0.3, Math.cos(rad(S.isoTilt))), 0, 0, Math.PI * 2); ctx.fill();
  }
  function drawPlaneGlyph(x, y, trackDeg, size, color, heli) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rad(trackDeg || 0));
    ctx.fillStyle = color;
    ctx.beginPath();
    if (heli) {
      ctx.arc(0, 0, size * .45, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = color; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(-size, -size); ctx.lineTo(size, size); ctx.moveTo(size, -size); ctx.lineTo(-size, size); ctx.stroke();
    } else {
      const s = size;
      ctx.moveTo(0, -s);
      ctx.lineTo(s * .14, -s * .45); ctx.lineTo(s, s * .05); ctx.lineTo(s, s * .22); ctx.lineTo(s * .14, 0);
      ctx.lineTo(s * .12, s * .6); ctx.lineTo(s * .42, s * .85); ctx.lineTo(s * .42, s * .98); ctx.lineTo(0, s * .85);
      ctx.lineTo(-s * .42, s * .98); ctx.lineTo(-s * .42, s * .85); ctx.lineTo(-s * .12, s * .6); ctx.lineTo(-s * .14, 0);
      ctx.lineTo(-s, s * .22); ctx.lineTo(-s, s * .05); ctx.lineTo(-s * .14, -s * .45);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }

  function draw(now) {
    const dt = Math.min(0.1, (now - lastFrame) / 1000); lastFrame = now;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (!S.me) return;
    const g = geom();
    if (g.iso) drawIso(g, now); else { if (ISO.gl) ISO.cv.hidden = true; if (S.showMap) drawMap(g); }

    if (g.full) drawScale(g); else if (!g.iso) {
      // rings: distance when aircraft are shown, elevation (sky view) when only satellites are
      ctx.lineWidth = 1;
      ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      const rings = [];
      if (S.showPlanes || S.satView !== 'sky') {
        const maxU = S.radiusKm / S.units.km, step = niceStep(maxU);
        for (let u = step; u <= maxU + 1e-6; u += step) rings.push([u * S.units.km * g.scale, `${+u.toFixed(1)} ${S.units.dist}`]);
      } else {
        for (const e of [60, 30]) rings.push([(90 - e) / 90 * g.R, `${e}°`]);
        rings.push([g.R, 'horizon']);
      }
      for (const [r, label] of rings) {
        ctx.strokeStyle = 'rgba(120,150,180,.13)';
        ctx.beginPath(); ctx.arc(g.cx, g.cy, r, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = 'rgba(123,135,150,.75)';
        ctx.fillText(label, g.cx + r * Math.SQRT1_2 + 4, g.cy + r * Math.SQRT1_2 + 4);
      }
      // outer boundary = visible radius
      ctx.strokeStyle = 'rgba(143,227,255,.28)'; ctx.setLineDash([2, 5]);
      ctx.beginPath(); ctx.arc(g.cx, g.cy, g.R, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      // crosshair + cardinals
      ctx.strokeStyle = 'rgba(120,150,180,.08)';
      ctx.beginPath(); ctx.moveTo(g.cx - g.R, g.cy); ctx.lineTo(g.cx + g.R, g.cy); ctx.moveTo(g.cx, g.cy - g.R); ctx.lineTo(g.cx, g.cy + g.R); ctx.stroke();
      ctx.fillStyle = 'rgba(200,210,222,.6)'; ctx.textAlign = 'center'; ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif';
      [['N', 0, -1], ['E', 1, 0], ['S', 0, 1], ['W', -1, 0]].forEach(([t, x, y]) => ctx.fillText(t, g.cx + x * (g.R + 16), g.cy + y * (g.R + 16)));

      // sweep
      sweep = (sweep + dt * 0.9) % (Math.PI * 2);
      if (ctx.createConicGradient) {
        const cg = ctx.createConicGradient(sweep - Math.PI / 2 - 0.9, g.cx, g.cy);
        cg.addColorStop(0, 'rgba(143,227,255,0)'); cg.addColorStop(0.143, 'rgba(143,227,255,.07)'); cg.addColorStop(0.1431, 'rgba(143,227,255,0)');
        ctx.fillStyle = cg; ctx.beginPath(); ctx.arc(g.cx, g.cy, g.R, 0, Math.PI * 2); ctx.fill();
      }

    }

    // you
    ctx.fillStyle = '#e9eef4';
    ctx.beginPath(); ctx.arc(g.cx, g.cy, 3.5, 0, Math.PI * 2); ctx.fill();
    if (g.iso) { ctx.save(); ctx.translate(g.cx, g.cy); ctx.scale(1, g.ct); } // the pulse lies flat on the ground
    ctx.strokeStyle = 'rgba(233,238,244,.25)';
    if (g.iso) { ctx.beginPath(); ctx.arc(0, 0, 9 + Math.sin(now / 500) * 2, 0, Math.PI * 2); ctx.restore(); ctx.stroke(); }
    else { ctx.beginPath(); ctx.arc(g.cx, g.cy, 9 + Math.sin(now / 500) * 2, 0, Math.PI * 2); ctx.stroke(); }

    // aircraft
    ctx.save();
    if (!g.full && !g.iso) { ctx.beginPath(); ctx.arc(g.cx, g.cy, g.R + 30, 0, Math.PI * 2); ctx.clip(); }
    hitTargets = [];
    if (S.showPlanes) for (const p of S.planes.values()) {
      const pos = livePos(p, now); if (!pos) continue;
      const sel = p.hex === S.selected;
      const inside = visibleHexes.has(p.hex);
      const color = sel ? '#ffc861' : p.emergency ? '#ff9b8a' : inside ? '#8fe3ff' : 'rgba(143,227,255,.35)';
      // trail (sampled once a second)
      const altM = !g.iso ? undefined : p.onGround || p.alt == null ? terrainAt(pos.lat, pos.lon) ?? g.z0 : p.alt * M_PER_FT;
      if (!p.trail.length || now - p.trail[p.trail.length - 1].t > 1000) { p.trail.push({ ...pos, t: now, altM: p.onGround || p.alt == null ? null : p.alt * M_PER_FT }); if (p.trail.length > 45) p.trail.shift(); }
      if (p.trail.length > 1) {
        for (let i = 1; i < p.trail.length; i++) {
          const a0 = p.trail[i - 1], a1 = p.trail[i];
          const [x0, y0] = toXY(a0, g, g.iso ? a0.altM ?? undefined : undefined), [x1, y1] = toXY(a1, g, g.iso ? a1.altM ?? undefined : undefined);
          ctx.strokeStyle = sel ? `rgba(255,200,97,${i / p.trail.length * .6})` : `rgba(143,227,255,${i / p.trail.length * .35})`;
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
        }
      }
      const [x, y] = toXY(pos, g, altM);
      const size = p.cat === 'A5' ? 11 : p.cat === 'A1' || p.cat === 'A7' ? 7 : 9;
      if (g.iso && !p.onGround) dropLine(x, y, toXY(pos, g), sel ? 'rgba(255,200,97,.55)' : inside ? 'rgba(143,227,255,.3)' : 'rgba(143,227,255,.12)');
      if (sel) { ctx.strokeStyle = 'rgba(255,200,97,.5)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(x, y, size + 9, 0, Math.PI * 2); ctx.stroke(); }
      drawPlaneGlyph(x, y, g.iso ? deg(dirXY(pos, p.track, g, altM)) : p.track, size, color, p.cat === 'A7');
      const altTxt = p.onGround ? 'GND' : p.alt == null ? ''
        : S.units.alt === 'm' ? `${(p.alt * M_PER_FT / 1000).toFixed(1)} km` : `${(p.alt / 1000).toFixed(1)}k ft`;
      hitTargets.push({ x, y, id: p.hex, sel, inside, size, prio: distKm(S.me, pos),
        name: p.callsign || p.reg || p.hex.toUpperCase(), sub: altTxt, detail: p.type, kind: 'plane' });
    }
    drawStatic(g);
    drawLayers(g);
    if (S.showSats && window.SatLayer && !g.iso) drawSats(g, now);
    drawLabels(hitTargets, g);
    ctx.restore();
  }

  // Satellites on the sky plot: center = straight up (90°), outer ring = horizon (0°).
  const skyXY = (az, el, g) => { const r = (90 - Math.max(0, el)) / 90 * g.R, a = rad(az); return [g.cx + Math.sin(a) * r, g.cy - Math.cos(a) * r]; };
  function drawSats(g, now) {
    const date = new Date();
    const many = S.sats.size > 60;
    for (const s of S.sats.values()) {
      if (s.dockedTo) continue; // drawn as part of its station
      const sel = s.id === S.selected, big = sel || notable(s.sat) || !many;
      // minor satellites are recomputed 4× a second (they move well under a pixel in that time)
      const over = S.satView !== 'sky';
      if (big || !s.pos || now - s.posAt > 250) { s.pos = over ? SatLayer.ground(s.sat, date) : SatLayer.look(s.sat, S.me, date, false); s.posAt = now; }
      const l = s.pos;
      if (!l || (over ? distKm(S.me, l) > g.lim * 1.05 : l.el < S.satMinEl)) continue;
      const at = over ? toXY(l, g) : skyXY(l.az, l.el, g);
      const elv = s.live?.el ?? l.el ?? 90;
      if (!big) {
        const [x, y] = at;
        const lit = s.live ? s.live.sunlit : true;
        ctx.fillStyle = lit ? 'rgba(196,165,255,.75)' : 'rgba(196,165,255,.35)';
        ctx.fillRect(x - 1.25, y - 1.25, 2.5, 2.5);
        hitTargets.push({ x, y, id: s.id, sel, inside: true, size: 4, prio: 2e5 + (90 - elv), kind: 'sat', nolabel: true,
          name: s.sat.name, sub: '', detail: `${Math.round(elv)}°` });
        continue;
      }
      // predicted pass: a minute back, five minutes ahead (refreshed every 10 s)
      if (!s.path || now - s.pathAt > 10000 || s.pathOver !== over) { s.path = over ? SatLayer.groundPath(s.sat, date) : SatLayer.path(s.sat, S.me, date); s.pathAt = now; s.pathOver = over; }
      ctx.setLineDash([2, 4]); ctx.lineWidth = sel ? 1.6 : 1.1;
      ctx.strokeStyle = sel ? 'rgba(255,200,97,.65)' : 'rgba(196,165,255,.35)';
      ctx.beginPath();
      let started = false;
      for (const pt of s.path) {
        if (!over && pt.el < 0) { started = false; continue; }
        const [px, py] = over ? toXY(pt, g) : skyXY(pt.az, pt.el, g);
        started ? ctx.lineTo(px, py) : ctx.moveTo(px, py); started = true;
      }
      ctx.stroke(); ctx.setLineDash([]);
      const [x, y] = at;
      const lit = s.live ? s.live.sunlit : true;
      const color = sel ? '#ffc861' : lit ? '#c4a5ff' : 'rgba(196,165,255,.5)';
      if (sel) { ctx.strokeStyle = 'rgba(255,200,97,.5)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(x, y, 15, 0, Math.PI * 2); ctx.stroke(); }
      drawSatGlyph(x, y, color);
      const alt = s.live?.altKm;
      hitTargets.push({ x, y, id: s.id, sel, inside: true, size: 7, prio: 1e5 + (90 - elv), kind: 'sat',
        name: SAT_NICKNAMES[s.sat.norad] ? shortSat(s.sat.name) : s.sat.name,
        sub: alt ? `${Math.round(alt / S.units.km).toLocaleString()} ${S.units.dist} up` : '', detail: `${Math.round(elv)}°` });
    }
  }
  const shortSat = n => n.replace(/\s*\(.*\)\s*/, '');
  function drawSatGlyph(x, y, color) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI / 4);
    ctx.fillStyle = color; ctx.strokeStyle = color; ctx.lineWidth = 1.5;
    ctx.fillRect(-3, -3, 6, 6);
    ctx.beginPath(); ctx.moveTo(-9, 0); ctx.lineTo(-4, 0); ctx.moveTo(4, 0); ctx.lineTo(9, 0); ctx.stroke();
    ctx.fillRect(-11, -3, 3, 6); ctx.fillRect(8, -3, 3, 6);
    ctx.restore();
  }

  // Labels: selected first, then nearest; a label that would overlap one already placed is skipped.
  function drawLabels(items, g) {
    const placed = [];
    const compact = g.R < 230;
    const sorted = [...items].sort((a, b) => (b.sel - a.sel) || (b.inside - a.inside) || a.prio - b.prio);
    const solid = items.filter(o => !o.nolabel);
    for (const t of sorted) {
      if (t.nolabel) continue;
      const { x, y, size, sel, inside, name } = t;
      const sub = [t.sub, compact ? '' : t.detail].filter(Boolean).join(' · ');
      ctx.font = '600 11.5px ui-sans-serif, system-ui, sans-serif';
      const w = Math.max(ctx.measureText(name).width, ctx.measureText(sub).width * .92);
      const lx = x + size + 6, box = { x0: lx - 2, y0: y - 14, x1: lx + w + 2, y1: y + 15 };
      const hit = b => !(box.x1 < b.x0 || box.x0 > b.x1 || box.y1 < b.y0 || box.y0 > b.y1);
      if (!sel && placed.some(hit)) continue;
      if (!sel && solid.some(o => o !== t && o.x > box.x0 && o.x < box.x1 && o.y > box.y0 && o.y < box.y1)) continue; // don't cover other planes
      placed.push(box);
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = sel ? '#ffc861' : !inside ? 'rgba(233,238,244,.45)' : t.kind === 'sat' ? '#dccbff' : t.kind === 'trains' ? '#bff3dd' : t.kind === 'balloons' ? '#ffd9e8' : t.kind === 'sensors' ? '#d4f5b8' : t.kind === 'water' ? '#bfeaf5' : t.kind === 'cams' ? '#bfe0ff' : t.kind === 'webcams' ? '#ffd2a8' : t.kind === 'alpr' ? '#ffc2bc' : t.kind === 'radio' ? '#f5c6fb' : t.kind === 'wildlife' ? '#f5dcae' : t.kind === 'safety' ? '#ffc9d3' : t.kind === 'traffic' ? '#ffd8b0' : t.kind === 'fires' ? '#ffc2ad' : t.kind === 'hazards' ? '#ffe9a8' : t.kind === 'buoys' ? '#c4f1f7' : 'rgba(233,238,244,.92)';
      ctx.fillText(name, lx, y - 2);
      ctx.font = '10.5px ui-sans-serif, system-ui, sans-serif';
      ctx.fillStyle = inside ? 'rgba(123,135,150,.95)' : 'rgba(123,135,150,.4)';
      ctx.fillText(sub, lx, y + 11);
    }
  }
  let hitTargets = [];

  // ——— Pan & zoom ———
  // Drag moves the center (the point everything is measured from); wheel, pinch, double-click and +/- change the radius.
  // Data is re-fetched for the new view once it settles.
  const maxRadiusKm = () => (S.units.dist === 'km' ? 100 : 60) * S.units.km;
  const minRadiusKm = () => 1 * S.units.km;
  const drag = { pts: new Map(), moved: false, start: null };
  function fromXY(x, y, g, me = S.me) { // the place under a screen point
    const o = screenToGround(x - g.cx, y - g.cy, g);
    return project(me, o.km, o.brg);
  }
  function moveCenter(lat, lon) {
    S.me = { lat, lon: ((lon + 540) % 360) - 180, label: S.me.label, moved: true };
    viewChanged(true);
  }
  function zoomAt(x, y, f) {
    if (!S.me) return;
    const g = geom(), p = fromXY(x, y, g);
    const r = Math.min(maxRadiusKm(), Math.max(minRadiusKm(), S.radiusKm * f));
    if (r === S.radiusKm) return;
    S.radiusKm = r; refreshControls();
    // keep the place under the pointer where it is
    const g2 = geom(), dx = g2.cx - x, dy = g2.cy - y;
    if (Math.hypot(dx, dy) > 2) { const o = screenToGround(dx, dy, g2), c = project(p, o.km, o.brg); moveCenter(c.lat, c.lon); }
    else viewChanged(false);
  }
  const ptXY = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  function dragStart() {
    const pts = [...drag.pts.values()];
    const mid = pts.reduce((a, p) => [a[0] + p[0] / pts.length, a[1] + p[1] / pts.length], [0, 0]);
    drag.start = { me: S.me, g: geom(), mid, dist: pts.length > 1 ? Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]) : 0, r: S.radiusKm };
  }
  cv.addEventListener('pointerdown', e => {
    if (!S.me) return;
    if (isoOn() && (e.button === 2 || (e.button === 0 && (e.shiftKey || e.altKey)))) { // 3D: rotate and tilt
      drag.orbit = { x: e.clientX, y: e.clientY, h: S.isoHead, t: S.isoTilt, id: e.pointerId };
      try { cv.setPointerCapture(e.pointerId); } catch {}
      drag.moved = false; cv.classList.add('dragging'); return;
    }
    if (e.button > 0) return;
    drag.pts.set(e.pointerId, ptXY(e));
    try { cv.setPointerCapture(e.pointerId); } catch {}
    drag.moved = false; dragStart();
  });
  cv.addEventListener('pointermove', e => {
    const o = drag.orbit;
    if (o && o.id === e.pointerId) {
      const dx = e.clientX - o.x, dy = e.clientY - o.y;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      drag.moved = true;
      S.isoHead = (((o.h - dx * 0.35) % 360) + 360) % 360;
      S.isoTilt = Math.min(75, Math.max(0, o.t - dy * 0.3));
      syncURL(); return;
    }
    if (!drag.pts.has(e.pointerId) || !drag.start) return;
    drag.pts.set(e.pointerId, ptXY(e));
    const pts = [...drag.pts.values()], st = drag.start;
    const mid = pts.reduce((a, p) => [a[0] + p[0] / pts.length, a[1] + p[1] / pts.length], [0, 0]);
    if (!drag.moved && Math.hypot(mid[0] - st.mid[0], mid[1] - st.mid[1]) < 5 && pts.length < 2) return;
    drag.moved = true; cv.classList.add('dragging');
    if (pts.length > 1 && st.dist) { // pinch
      const d = Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]);
      S.radiusKm = Math.min(maxRadiusKm(), Math.max(minRadiusKm(), st.r * st.dist / d)); refreshControls();
    }
    // the place that was under the fingers at the start stays under them
    const g = geom(), anchor = fromXY(st.mid[0], st.mid[1], st.g, st.me);
    const dx = g.cx - mid[0], dy = g.cy - mid[1];
    const og = screenToGround(dx, dy, g), c = Math.hypot(dx, dy) < 0.5 ? anchor : project(anchor, og.km, og.brg);
    moveCenter(c.lat, c.lon);
  });
  const dragEnd = e => {
    if (drag.orbit?.id === e.pointerId) { drag.orbit = null; cv.classList.remove('dragging'); store.set('isoHead', S.isoHead); store.set('isoTilt', S.isoTilt); return; }
    if (!drag.pts.delete(e.pointerId)) return;
    if (drag.pts.size) dragStart(); else { drag.start = null; cv.classList.remove('dragging'); }
  };
  cv.addEventListener('pointerup', dragEnd);
  cv.addEventListener('pointercancel', dragEnd);
  cv.addEventListener('wheel', e => {
    if (!S.me) return;
    e.preventDefault();
    const [x, y] = ptXY(e);
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    zoomAt(x, y, Math.exp(dy * (e.ctrlKey ? 0.01 : 0.0015))); // ctrlKey = trackpad pinch
  }, { passive: false });
  cv.addEventListener('contextmenu', e => { if (isoOn()) e.preventDefault(); });
  cv.addEventListener('dblclick', e => { const [x, y] = ptXY(e); zoomAt(x, y, e.shiftKey ? 2 : 0.5); });

  // After the view settles: re-fetch what depends on where and how far.
  let viewTimer = null, viewMoved = false;
  function viewChanged(moved) {
    viewMoved ||= moved;
    syncURL();
    clearTimeout(viewTimer);
    LOADING.add('view');
    viewTimer = setTimeout(() => {
      LOADING.delete('view'); viewGen++;
      const m = viewMoved; viewMoved = false;
      store.set('radiusKm', S.radiusKm);
      if (m) { store.set('me', S.me); S.fromLink = false; reverseGeocode(S.me.lat, S.me.lon); }
      poll();
      if ((m || S.satView !== 'sky') && window.SatLayer?.count) scanSats();
      for (const id in LAYER_DEFS) {
        const L = LAYER_DEFS[id];
        if (!S[L.key]) continue;
        if (m || (L.static && (G[id].km || 0) < staticKm())) pollLayer(id);
      }
    }, 450);
  }

  // ——— Shareable URL: location, radius, units, layers and filters ———
  // e.g. ?lat=40.7128&lon=-74.006&r=15&u=mi&on=planes,trains,sats,map&el=10&sats=starlink
  let urlTimer = null;
  function syncURL() {
    clearTimeout(urlTimer);
    urlTimer = setTimeout(() => {
      const q = new URLSearchParams();
      if (S.me) { q.set('lat', S.me.lat.toFixed(4)); q.set('lon', S.me.lon.toFixed(4)); }
      q.set('r', +(S.radiusKm / S.units.km).toFixed(S.radiusKm / S.units.km < 10 ? 1 : 0));
      q.set('u', S.units.dist);
      q.set('on', [...Object.keys(LAYER_KEYS).filter(k => S[LAYER_KEYS[k]]), ...(S.showMap ? ['map'] : [])].join(',') || 'none');
      if (S.showSats && S.satView === 'sky') { q.set('satview', 'sky'); q.set('el', S.satMinEl); }
      if (S.showSats && S.satFilter !== 'bright') q.set('sats', S.satFilter);
      if (S.showRadio && S.radioFilter !== 'all') q.set('radio', S.radioFilter);
      if (S.showWildlife && S.wildFilter !== 'all') q.set('wild', S.wildFilter);
      if (S.showSafety && S.safetyFilter !== 'all') q.set('safety', S.safetyFilter);
      if (S.showFires && S.fireFilter !== 'wild') q.set('fires', S.fireFilter);
      if (S.showHazards && S.hazFilter !== 'all') q.set('haz', S.hazFilter);
      if (S.showGround) q.set('ground', '1');
      if (S.iso) q.set('3d', `${Math.round(S.isoHead)},${Math.round(S.isoTilt)}`);
      const url = `${location.pathname}?${q.toString().replace(/%2C/g, ',')}${location.hash}`;
      if (url !== location.pathname + location.search + location.hash) history.replaceState(null, '', url);
    }, 250);
  }
  function readURL() { // settings in the link win over saved ones, for this visit
    const q = new URLSearchParams(location.search);
    const u = { mi: 'imperial', km: 'metric', nm: 'aviation' }[q.get('u')];
    if (u) S.units = UNITS[u];
    const r = parseFloat(q.get('r'));
    if (r > 0) S.radiusKm = Math.min(maxRadiusKm(), Math.max(minRadiusKm(), r * S.units.km));
    if (q.has('on')) {
      const on = new Set(q.get('on').split(','));
      for (const [k, key] of Object.entries(LAYER_KEYS)) S[key] = on.has(k);
      S.showMap = on.has('map');
    }
    const el = parseFloat(q.get('el'));
    if (isFinite(el)) S.satMinEl = Math.min(60, Math.max(0, Math.round(el)));
    if (SAT_FILTERS[q.get('sats')]) S.satFilter = q.get('sats');
    if (q.has('el') || q.has('satview')) S.satView = q.get('satview') === 'sky' ? 'sky' : 'over';
    if (RADIO_FILTERS[q.get('radio')]) S.radioFilter = q.get('radio');
    if (WILD_FILTERS[q.get('wild')]) S.wildFilter = q.get('wild');
    if (SAFETY_FILTERS[q.get('safety')]) S.safetyFilter = q.get('safety');
    if (q.get('fires') === 'all') S.fireFilter = 'all';
    if (HAZ_FILTERS[q.get('haz')]) S.hazFilter = q.get('haz');
    if (q.has('ground')) S.showGround = q.get('ground') === '1';
    if (q.has('3d')) { const [h, t] = q.get('3d').split(',').map(Number); S.iso = true; if (isFinite(h)) S.isoHead = ((h % 360) + 360) % 360; if (isFinite(t)) S.isoTilt = Math.min(75, Math.max(0, t)); }
    else if (q.has('on')) S.iso = false;
    const lat = parseFloat(q.get('lat')), lon = parseFloat(q.get('lon'));
    return isFinite(lat) && isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
  }

  cv.addEventListener('click', e => {
    if (drag.moved) { drag.moved = false; return; } // that was a drag, not a tap
    const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    let best = null, bd = 28 * 28;
    for (const t of hitTargets) { const d = (t.x - x) ** 2 + (t.y - y) ** 2; if (d < bd) { bd = d; best = t.id; } }
    select(best);
  });

  let lastList = 0;
  function frame(now) {
    if (!(isMobile() && view === 'feed')) draw(now); // the feed covers the map on phones
    if (now - lastList > 250) { lastList = now; if (S.me) { layoutList(); layoutLayer('trains'); layoutLayer('balloons'); layoutSats(); layoutStatic('webcams'); layoutStatic('cams'); layoutStatic('alpr'); layoutStatic('sensors'); layoutStatic('water'); layoutStatic('radio'); layoutStatic('wildlife'); layoutStatic('safety'); for (const k of ['traffic', 'fires', 'hazards', 'buoys']) layoutStatic(k); } syncSheet(); renderBusy(); updateCounts(); updateStatus(); updateLegend(); }
    requestAnimationFrame(frame);
  }

  // ——— Mobile: Map / Feed switch (the map is the default) ———
  let view = 'map';
  function setView(v) {
    view = v;
    document.body.classList.toggle('feed', v === 'feed');
    for (const b of document.querySelectorAll('#viewSwitch button')) b.setAttribute('aria-pressed', b.dataset.view === v);
    lastList = 0;
  }
  for (const b of document.querySelectorAll('#viewSwitch button')) b.onclick = () => setView(b.dataset.view);
  mobileMQ.addEventListener('change', () => { syncVer++; lastList = 0; mapDirty = true; if (S.me) viewChanged(false); });

  // ——— Loading indicator: a spinner in the header while any feed for the current view is still on its way ———
  const LOADING = new Set();
  let viewGen = 0, planeGen = -1; // bumped whenever the place or radius changes
  const LOAD_NAMES = { planes: 'aircraft', trains: 'trains', balloons: 'balloons', webcams: 'webcams', cams: 'traffic cams', alpr: 'plate readers', sensors: 'sensors', water: 'water gauges', radio: 'radio', sats: 'satellites', wildlife: 'wildlife', safety: '911 calls & crimes', traffic: 'traffic', fires: 'wildfires', hazards: 'hazards', buoys: 'buoys' };
  function renderBusy() {
    const on = [...LOADING];
    if (S.showSats && S.satState === 'loading') on.push('sats');
    const el = $('#busy');
    el.hidden = !on.length || !S.me;
    const names = on.map(k => LOAD_NAMES[k]).filter(Boolean);
    el.querySelector('span').textContent = names.length ? `Loading ${names.length > 3 ? names.slice(0, 3).join(', ') + '…' : names.join(', ')}` : 'Loading…';
  }

  // ——— Polling ———
  let pollTimer = null, inflight = false, pollAgain = false;
  async function poll() {
    clearTimeout(pollTimer);
    if (!S.me || !S.showPlanes) { LOADING.delete('planes'); return; }
    if (document.hidden) { pollTimer = setTimeout(poll, POLL_MS); return; }
    if (inflight) pollAgain = true; // the view moved mid-request: ask again as soon as it's back
    else {
      inflight = true; pollAgain = false;
      const gen = viewGen; if (planeGen !== gen) LOADING.add('planes');
      try {
        const nm = Math.ceil(viewKm() / KM_PER_NM * 1.15);
        const r = await fetch(`${API}?lat=${S.me.lat.toFixed(4)}&lon=${S.me.lon.toFixed(4)}&nm=${nm}${VIA}`, { cache: 'no-store' });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || r.status);
        ingest(j.ac || [], j.now);
        S.lastOk = Date.now(); S.source = j.source; S.error = ''; planeGen = gen;
      } catch (e) {
        S.error = 'Live feed unavailable — retrying';
      } finally { inflight = false; }
      if (pollAgain) return poll();
      LOADING.delete('planes');
    }
    pollTimer = setTimeout(poll, POLL_MS);
  }
  function updateStatus() {
    const el = $('#status');
    if (!S.me) { el.textContent = 'Set your location to begin'; return; }
    const bits = [];
    if (S.showPlanes) {
      if (S.error) bits.push(S.error);
      else if (!S.lastOk) bits.push('Scanning for aircraft…');
      else { const s = Math.round((Date.now() - S.lastOk) / 1000); bits.push(`Live · updated ${s < 2 ? 'just now' : s + 's ago'} · ${S.source}`); }
    }
    for (const id in LAYER_DEFS) if (S[LAYER_DEFS[id].key] && G[id].error) bits.push(G[id].error);
    if (S.showSats) bits.push(S.satError || (S.satState === 'ok' ? `Orbits: ${window.SatLayer?.source || 'CelesTrak'} (${(window.SatLayer?.count || 0).toLocaleString()})` : 'Loading orbits…'));
    el.textContent = bits.join(' · ') || (Object.values(LAYER_KEYS).some(k => S[k]) ? 'Live' : 'All layers are off');
  }
  function updateLegend() {
    const lg = $('#legend');
    lg.hidden = !S.showSats || S.satView !== 'sky';
    lg.innerHTML = S.showPlanes
      ? '<span class="sw sat"></span>Satellites are placed by sky position: center = straight up, edge = horizon'
      : '<span class="sw sat"></span>Sky view: center = straight up, edge = horizon';
  }

  // ——— Location ———
  const dlg = $('#locDlg');
  function setMe(lat, lon, label, save = true) {
    S.me = { lat, lon, label: label || `${lat.toFixed(3)}, ${lon.toFixed(3)}` };
    viewGen++;
    if (save) { store.set('me', S.me); S.fromLink = false; }
    syncURL();
    $('#place').textContent = '· ' + S.me.label;
    for (const p of [...S.planes.values()]) removePlane(p);
    planeList.order = [];
    S.lastOk = 0;
    clearSats();
    poll();
    startSats();
    for (const id in LAYER_DEFS) { clearLayer(id); pollLayer(id); }
    reverseGeocode(lat, lon);
    setTimeout(heartbeat, 2500); // after the place name resolves
  }
  async function reverseGeocode(lat, lon) {
    try {
      const j = await getJSON(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`);
      const name = j?.city || j?.locality || j?.principalSubdivision;
      if (name && S.me && S.me.lat === lat) { S.me.label = name; if (!S.fromLink) store.set('me', S.me); $('#place').textContent = '· ' + name; if (presData) heartbeat(); }
    } catch {}
  }
  function locate(fromDialog) {
    if (!navigator.geolocation) { if (fromDialog) $('#locErr').textContent = 'Geolocation is not available here.'; else dlg.showModal(); return; }
    $('#status').textContent = 'Locating…';
    navigator.geolocation.getCurrentPosition(
      pos => { dlg.open && dlg.close(); setMe(pos.coords.latitude, pos.coords.longitude); },
      err => { $('#locErr').textContent = err.code === 1 ? 'Location permission was denied. Enter coordinates instead.' : 'Could not get your location.'; if (!dlg.open) dlg.showModal(); },
      { enableHighAccuracy: false, timeout: 12000, maximumAge: 600000 });
  }
  $('#geoBtn').onclick = () => locate(true);
  $('#coordBtn').onclick = () => {
    const m = $('#coordInput').value.match(/(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)/);
    const lat = m && +m[1], lon = m && +m[2];
    if (!m || Math.abs(lat) > 90 || Math.abs(lon) > 180) { $('#locErr').textContent = 'Enter latitude, longitude — e.g. 40.7128, -74.0060'; return; }
    dlg.close(); setMe(lat, lon);
  };
  $('#locBtn').onclick = () => { $('#locErr').textContent = ''; dlg.showModal(); };

  // ——— Controls ———
  function refreshControls() {
    const ru = S.radiusKm / S.units.km, r = ru < 9.95 ? +ru.toFixed(1) : Math.round(ru);
    $('#unitsBtn').textContent = S.units.dist === 'nm' ? 'kt · nm' : S.units.dist === 'km' ? 'km' : 'mi';
    $('#radiusBtn').textContent = `${r} ${S.units.dist}`;
    $('#radiusVal').textContent = `${r} ${S.units.dist}`;
    $('#radiusRange').max = S.units.dist === 'km' ? 100 : 60;
    $('#radiusRange').value = Math.round(ru);
    $('#satFilter').value = S.satFilter;
    $('#radioFilter').value = S.radioFilter;
    $('#wildFilter').value = S.wildFilter;
    $('#safetyFilter').value = S.safetyFilter;
    $('#fireFilter').value = S.fireFilter;
    $('#hazFilter').value = S.hazFilter;
    $('#groundChk').checked = S.showGround;
    $('#minElRange').value = S.satMinEl;
    $('#satView').value = S.satView;
    $('#minElRow').hidden = S.satView !== 'sky';
    $('#minElVal').textContent = `${S.satMinEl}°`;
    for (const [k, key] of Object.entries(LAYER_KEYS)) { const c = $(`#lyr-${k}`); if (c) c.checked = S[key]; }
    $('#lyr-map').checked = S.showMap;
    $('#isoBtn').setAttribute('aria-pressed', !!S.iso);
    $('#isoBtn').hidden = !ISO.gl;
    const on = Object.values(LAYER_KEYS).filter(k => S[k]).length;
    $('#layersBtn').setAttribute('aria-pressed', on > 0);
    $('#layersBtn span').textContent = `Layers · ${on}`;
    syncURL();
  }
  const LAYER_KEYS = { planes: 'showPlanes', trains: 'showTrains', balloons: 'showBalloons', sats: 'showSats', cams: 'showCams', webcams: 'showWebcams', alpr: 'showAlpr', sensors: 'showSensors', water: 'showWater', radio: 'showRadio', wildlife: 'showWildlife', safety: 'showSafety', traffic: 'showTraffic', fires: 'showFires', hazards: 'showHazards', buoys: 'showBuoys' };
  function setLayer(k, on) {
    const key = LAYER_KEYS[k];
    S[key] = on; store.set(key, on); refreshControls();
    if (k === 'planes') {
      if (on) { S.lastOk = 0; planeGen = -1; poll(); }
      else { clearTimeout(pollTimer); for (const p of [...S.planes.values()]) removePlane(p); planeList.order = []; }
    } else if (k === 'sats') {
      if (on) startSats(); else { clearTimeout(satTimer); clearSats(); }
    } else if (on) pollLayer(k); else clearLayer(k);
  }
  for (const k in LAYER_KEYS) $(`#lyr-${k}`).onchange = e => setLayer(k, e.target.checked);
  $('#isoBtn').onclick = () => { S.iso = !S.iso; store.set('iso', S.iso); mapDirty = true; refreshControls(); };
  $('#lyr-map').onchange = e => { S.showMap = e.target.checked; store.set('showMap', S.showMap); syncURL(); };
  $('#satFilter').onchange = e => {
    S.satFilter = e.target.value; store.set('satFilter2', S.satFilter); refreshControls();
    if (window.SatLayer?.count && !['bright', 'station'].includes(S.satFilter)) SatLayer.loadFull();
    clearSats(); if (window.SatLayer?.count) scanSats();
  };
  $('#radioFilter').onchange = e => { S.radioFilter = e.target.value; store.set('radioFilter', S.radioFilter); refreshControls(); };
  $('#wildFilter').onchange = e => { S.wildFilter = e.target.value; store.set('wildFilter', S.wildFilter); refreshControls(); };
  $('#fireFilter').onchange = e => { S.fireFilter = e.target.value; store.set('fireFilter', S.fireFilter); refreshControls(); };
  $('#hazFilter').onchange = e => { S.hazFilter = e.target.value; store.set('hazFilter', S.hazFilter); refreshControls(); };
  $('#safetyFilter').onchange = e => { S.safetyFilter = e.target.value; store.set('safetyFilter', S.safetyFilter); refreshControls(); };
  $('#npStop').onclick = stopStream;
  $('#nowPlaying').onclick = e => { if (!e.target.closest('button') && NP.id && G.radio.items.has(NP.id)) select(NP.id); };
  $('#layersBtn').onclick = e => { e.stopPropagation(); $('#layersPop').hidden = !$('#layersPop').hidden; $('#radiusPop').hidden = true; };
  document.addEventListener('click', e => { if (!e.target.closest('#layersPop, #layersBtn')) $('#layersPop').hidden = true; });
  $('#satView').onchange = e => {
    S.satView = e.target.value; store.set('satView', S.satView); refreshControls();
    clearSats(); if (window.SatLayer?.count) scanSats();
  };
  $('#minElRange').oninput = e => {
    S.satMinEl = +e.target.value; store.set('satMinEl', S.satMinEl); refreshControls();
    if (window.SatLayer?.count) scanSats();
  };
  $('#unitsBtn').onclick = () => {
    S.units = UNITS[ORDER[(ORDER.indexOf(S.units.key) + 1) % ORDER.length]];
    store.set('units', S.units.key); refreshControls();
  };
  $('#radiusBtn').onclick = e => { e.stopPropagation(); $('#radiusPop').hidden = !$('#radiusPop').hidden; $('#layersPop').hidden = true; };
  document.addEventListener('click', e => { if (!e.target.closest('#radiusPop, #radiusBtn')) $('#radiusPop').hidden = true; });
  $('#radiusRange').oninput = e => {
    S.radiusKm = +e.target.value * S.units.km;
    refreshControls(); viewChanged(false);
  };
  $('#groundChk').onchange = e => {
    S.showGround = e.target.checked; store.set('ground', S.showGround);
    if (!S.showGround) for (const p of [...S.planes.values()]) if (p.onGround) removePlane(p);
    poll();
  };

  // Full screen + keep the screen awake while full screen
  let wakeLock = null;
  $('#fsBtn').onclick = async () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else await document.documentElement.requestFullscreen?.().catch(() => {});
  };
  document.addEventListener('fullscreenchange', async () => {
    if (document.fullscreenElement && navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen').catch(() => null);
    else { wakeLock?.release(); wakeLock = null; }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    poll();
    for (const id in LAYER_DEFS) if (Date.now() - G[id].lastOk > LAYER_DEFS[id].every) pollLayer(id);
  });
  document.addEventListener('keydown', e => {
    if (e.target.closest('input, dialog')) return;
    if (e.key === 'f') $('#fsBtn').click();
    if (isoOn() && (e.key === 'q' || e.key === 'e')) { S.isoHead = (S.isoHead + (e.key === 'q' ? -15 : 15) + 360) % 360; store.set('isoHead', S.isoHead); syncURL(); }
    if (e.key === 'Escape') select(null);
    if ((e.key === '+' || e.key === '=') && S.me) { const g = geom(); zoomAt(g.cx, g.cy, 1 / 1.4); }
    if ((e.key === '-' || e.key === '_') && S.me) { const g = geom(); zoomAt(g.cx, g.cy, 1.4); }
  });

  // ——— Viewers: how many people have the page open right now, and roughly where ———
  // A random per-browser id (so several tabs count once) and the chosen place, rounded server-side to ~10 km.
  const VIEWER_ID = store.get('viewerId', null) || (() => { const v = [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join(''); store.set('viewerId', v); return v; })();
  let presTimer = null, presData = null;
  async function heartbeat(leave = false) {
    clearTimeout(presTimer);
    if (!leave && (document.hidden || !S.me)) { if (!document.hidden) presTimer = setTimeout(heartbeat, 5000); return; }
    if (!S.me) return;
    const q = new URLSearchParams({ id: VIEWER_ID, lat: S.me.lat.toFixed(3), lon: S.me.lon.toFixed(3), label: S.me.label || '' });
    if (leave) q.set('leave', '1');
    try {
      const r = await fetch(`${API_BASE}/api/presence?${q}${VIA}`, { cache: 'no-store', keepalive: leave });
      if (!leave && r.ok) { presData = await r.json(); renderViewers(); }
    } catch {}
    if (!leave) presTimer = setTimeout(heartbeat, 30000);
  }
  function renderViewers() {
    const d = presData, btn = $('#viewers');
    if (!d?.count) { btn.hidden = true; return; }
    btn.hidden = false;
    $('#viewersN').textContent = `${d.count} viewing`;
    btn.setAttribute('aria-label', `${d.count} ${d.count === 1 ? 'person' : 'people'} viewing now`);
    $('#viewersPop').innerHTML = `<div class="vp-h">Viewing now · approximate locations</div><ul>${d.places.map(p =>
      `<li><span>${esc(p.label)}${p.you ? ' <em>you</em>' : ''}</span>${p.n > 1 ? `<b>${p.n}</b>` : ''}</li>`).join('')}</ul>`;
  }
  $('#viewers').onclick = e => { e.stopPropagation(); $('#viewersPop').classList.toggle('open'); };
  document.addEventListener('click', e => { if (!e.target.closest('#viewers, #viewersPop')) $('#viewersPop').classList.remove('open'); });
  document.addEventListener('visibilitychange', () => document.hidden ? heartbeat(true) : heartbeat());
  addEventListener('pagehide', () => heartbeat(true));

  // ——— Start ———
  const linked = readURL();
  refreshControls();
  resize();
  requestAnimationFrame(frame);
  if (linked) { S.fromLink = true; setMe(linked.lat, linked.lon, null, false); }
  else if (S.me) { $('#place').textContent = '· ' + S.me.label; poll(); startSats(); for (const id in LAYER_DEFS) pollLayer(id); }
  else locate(false);
  heartbeat();
})();
