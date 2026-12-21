# Overhead

A live map of what's around any location: aircraft and satellites overhead, trains and weather balloons, weather and air sensors, water gauges and ocean buoys, wildfires and hazard warnings, traffic incidents, 911 calls and crime (where cities publish them), webcams and traffic cameras, plate readers, radio, and wildlife sightings. Everything comes from free, public data.

- **Live map:** https://overhead-3d550.web.app
- **Layers and data sources:** https://petedykstra.github.io/overhead/ (source in [`docs/`](docs/index.html))

## Layout

| Path | What |
|---|---|
| `public/` | The app: `index.html`, `app.js` (map, layers, cards), `sats.js` (satellites), `data.js`, `style.css`, vendored satellite.js |
| `functions/` | Firebase function `overheadFeeds` / `overheadAircraft`; `feeds.js` holds every server-side feed adapter |
| `server.js` | Zero-dependency local server: serves `public/` and the same `/api/*` routes from `functions/feeds.js` |
| `docs/` | Landing page (GitHub Pages) listing every layer and source |

## Deploy

```bash
firebase deploy --only functions:overhead,hosting:overhead-3d550 --project <your-project>
```

The Windy webcams layer needs a key in the `WINDY_KEY` secret (`firebase functions:secrets:set WINDY_KEY`); every other feed is keyless. The live viewer count uses a Firestore database named `overhead` (closed rules; only the function reads and writes it).

## Run

```bash
node server.js          # http://localhost:5250  (PORT=xxxx to change)
```

Node 18+ and no dependencies. Allow location access, or enter coordinates. You can also open `/?lat=40.70&lon=-73.85` to view any location.

## How it works

| Piece | Source | Notes |
|---|---|---|
| Live positions | [adsb.fi](https://adsb.fi) open data, fallback [adsb.lol](https://adsb.lol) | No key needed. These feeds send no CORS headers, so `server.js` proxies them at `/api/aircraft` with a 2.5 s cache. The page polls every 5 s. |
| Type, maker, owner | [adsbdb](https://www.adsbdb.com) `/v0/aircraft/{hex}` | Called from the browser and cached in localStorage for 7 days. |
| Airline and route | adsbdb `/v0/callsign/{callsign}` | Cached for 12 h. Skipped for private registrations. |
| Photos | [Planespotters.net](https://www.planespotters.net/photo/api) `/pub/photos/hex/{hex}` | Photographer credit and link shown as their terms require. Falls back to airport-data.com, then a silhouette. |
| Place name | BigDataCloud client reverse geocode | Label only. |

Between polls, positions are dead-reckoned from ground speed and track, so planes move smoothly and distances update live. "Look NNW, 12° above the horizon" accounts for Earth's curvature.

**Satellites:** orbital elements for CelesTrak's `stations` and `visual` groups (crewed stations plus the ~150 brightest objects) are cached for 6 hours. Positions are computed in the browser with SGP4, using [satellite.js](https://github.com/shashwatak/satellite-js) 7.2 (MIT, vendored in `public/vendor/satellite-js`, see `sats.js`). Owner and launch date come from CelesTrak's SATCAT, and photos from Wikipedia page summaries (`satWikiTitle` in `data.js`). On the radar, satellites are placed by sky position (center = straight up, edge = horizon) with their predicted path. Station modules and docked ships are merged into one card. "May be visible now" means the satellite is sunlit while the Sun is more than 6° below your horizon.

**Trains:** `/api/trains` (function `overheadFeeds`, `functions/feeds.js`) reads [Amtraker](https://amtraker.com)'s national feed (Amtrak, VIA Rail and Brightline, about 1 MB), caches it for 60 s and returns the 40 nearest active trains within 600 km: route, next stop with ETA, delay, speed and heading. Route photos come from Wikipedia (the "Route (train)" page first). No key needed.

**Weather balloons:** `/api/balloons` reads [SondeHub](https://sondehub.org) radiosondes heard in the last 3 hours within 600 km. It adds SondeHub's burst and landing prediction for balloons still in the air, plus the three nearest launch sites (radiosondes go up about an hour before 00:00 and 12:00 UTC). The list shows balloons up to 250 km away (or the radar radius, if larger); those beyond the radar get a pointer on its rim. No key needed.

**Traffic cams:** `/api/cams` merges NYC DOT's camera list (webcams.nyctmc.org) and Caltrans' 12 district lists (cwwp2.dot.ca.gov), cached for an hour. Each card shows the camera's live still, reloaded every 3–5 s while the card is on screen. Caltrans cards also offer the HLS video stream where the browser can play it (Safari). No key needed. For other states, the 511 systems need free keys (e.g. 511NY).

**Webcams:** `/api/webcams` reads the Windy Webcams API v3 (`nearby=`, paged 50 at a time, up to 300, cached 10 min on a ~5 km grid). The key lives in the Firebase secret `WINDY_KEY` (`firebase functions:secrets:set WINDY_KEY --project apps-3d550`); for the local server, set `WINDY_KEY` in the environment. Cards show Windy's latest still (refreshed every 5 min), last update, views, and the embedded day timelapse player. Windy's free plan requires the "Webcams provided by windy.com" link, which each card shows.

**Plate readers (ALPR):** `/api/alpr` reads [DeFlock](https://deflock.me)'s 20° tiles of OpenStreetMap's ALPR nodes (Flock Safety, Motorola, Genetec and others), cached for 6 hours. Readers within 40 m of each other (one per lane) are merged into one site, with the directions they face. There is no camera feed; the card shows maker, operator, direction and an OSM link.

**Sensors:** `/api/sensors` combines airport weather stations (aviationweather.gov METAR) and Sensor.Community air-quality sensors (PM2.5 with US AQI), each cached separately.

**Water level & flow** (own layer): `/api/water` gathers every live gauge it can find. USGS streams, lakes, estuaries and wells come from the Water Data OGC API (`latest-continuous` + `monitoring-locations` + 12 h `continuous` series, about 1 s); the legacy NWIS service (often 30–45 s) is only a fallback. The rest: NOAA tide stations (all within range, up to 25), NOAA NWPS river forecast gauges with flood category (folded into the matching USGS/NOAA site when within 600 m), the UK Environment Agency (stations near you + the national latest-readings list, England only) and Water Survey of Canada (last 3 h). A slow source is left running and appears on the next poll 12 s later. Gauges in flood draw in red (action stage in amber).

**Air traffic control** (Radio → Air traffic control): airports with radio frequencies (tower, ground, ATIS, approach, CTAF/UNICOM…) from OurAirports' public-domain CSVs, refreshed daily, plus every medium and large airport. There is no free live ATC audio API (LiveATC and Broadcastify don't offer one), so each card links to LiveATC's search for that airport and offers to tune the nearest OpenWebRX receiver to the airport's primary frequency in AM.

**Loading indicator:** after the view moves or zooms (or a layer turns on), the header shows a spinner naming the feeds still loading, until each has answered for the new view. Routine background refreshes don't show it.

**Ships:** not included. There is no free, keyless live AIS feed for US waters: AISStream has closed sign-ups, AISHub requires feeding it from your own receiver, and MarineTraffic, VesselFinder and Spire are paid.

**Map background** (Layers → Map background, on by default): OpenStreetMap vector tiles from OpenFreeMap (keyless, CORS open). `app.js` has a small built-in MVT/protobuf reader and draws only roads, rail, waterways, water and runways as faint lines, cached in an offscreen canvas. CARTO's raster basemaps now watermark tiles without an API key, so they aren't used.

**Pan, zoom & links:** drag the radar to move its center (everything is measured from the center); scroll, pinch, double-click (Shift to zoom out) or +/- to zoom (1 to 60 mi / 100 km). Data re-fetches ~0.5 s after the view settles. The address bar always holds the view: `?lat=&lon=&r=<radius in units>&u=mi|km|nm&on=<layers, incl. map>&el=<sat min elevation>&sats=<filter>&ground=1`. Settings from a link apply to that visit without replacing the saved home location.

**Satellite placement:** by default (Radius menu → Satellites → Over this area) a satellite appears where its ground point is, like aircraft, and only while that point is inside the view, with a dotted ground track a minute back and five ahead. Whole sky (`&satview=sky&el=`) plots every satellite above your horizon instead: center = straight up, edge = the horizon, which can be 2,000+ km away.

**Satellites:** every active satellite (CelesTrak `GROUP=active`, ~17,000, ~11,000 of them Starlink) plus the `stations` and `visual` groups. The small groups load first; the full catalog (~7 MB) is downloaded by the browser and kept 12 h in the Cache API. CelesTrak refuses a second download of a group from one IP within its 2-hour update cycle (HTTP 403) and also refuses Google Cloud, so there's no server proxy; on a 403 the page shows bright satellites and stations and retries every 30 min. Minor satellites draw as small unlabeled dots; cards list stations and bright objects first, then the highest, up to 30. The Layers menu has a satellite filter (Starlink, OneWeb, navigation, weather…).

**List & mobile layout:** the side list is one collapsible category per layer (radio splits into stations, internet radio, ham repeaters and web receivers). A collapsed category shows its count and nearest item; open, it lists compact rows nearest first (satellites by range), and a row opens into the full card. Open categories are remembered (`openSecs` in localStorage); selecting on the radar opens that category for the moment. On screens up to 860 px wide the app is a full-screen map (no radar circle; the radius fits the short side, and what the corners show is listed and fetched too) with a Map / Feed switch at the bottom. Tapping an item, on the map or in the feed, opens its card in a bottom sheet (drag the handle down or ✕ to close).

### Radio

`/api/radio` (on `overheadFeeds`) merges four keyless sources:

- **Broadcast stations**: Wikidata (`wikibase:around` SPARQL query) supplies call signs, frequencies and locations, including NOAA Weather Radio transmitters. Live streams come from Radio Browser and are matched by call sign against its whole US list (about 12,000 stations, cached 12 h). Radio Browser's own geo search adds internet-only stations.
- **Ham repeaters**: HearHam's full list (about 25,000 repeaters, 10 MB, cached 24 h) gives frequency, offset, tone, mode and network (IRLP, AllStar, DMR…).
- **Web SDR receivers**: the KiwiSDR public list (via rx.linkfanel.net) and Receiverbook's OpenWebRX map data, cached 1 h.

Cards with a stream get a **Listen live** button. A single shared `Audio` element plays one stream at a time, with a now-playing bar over the radar and Media Session metadata. Repeaters and stations without streams link to the nearest web receiver, tuned to their frequency (KiwiSDR `?f=`, OpenWebRX `#freq=…,mod=…`). That only works when the receiver covers the band. Scanner and ATC audio (Broadcastify, LiveATC) aren't included because neither has a free public API.

### Event layers

All keyless, served by `overheadFeeds` from `functions/feeds.js`:

- **911 calls & crime** (`/api/safety`): per-city adapters in `SAFETY_SOURCES` (Minneapolis, San Francisco, Seattle, Chicago, Cincinnati, Montgomery County MD). Portals publish local times without offsets, so each source names its time zone. Dispatcher codes are turned into plain labels and a category.
- **Traffic incidents** (`/api/traffic`): MnDOT IRIS (Minnesota), CHP's statewide log (California) and Austin. Most other state 511 systems need keys.
- **Wildfires** (`/api/fires`): NIFC WFIGS current incidents and simplified perimeters (US), NASA EONET elsewhere.
- **Hazards & warnings** (`/api/hazards`): USGS earthquakes, NWS alerts for the surrounding states drawn as their zone outlines (zone shapes fetched per UGC and cached), SPC storm reports, GDACS events.
- **Ocean buoys** (`/api/buoys`): NOAA NDBC latest observations.
- **Viewers** (`/api/presence`): a 30 s heartbeat per open page; only a rounded (~10 km) position and the place name are stored, for about a minute.

Adding a city or state is one entry in the matching sources list.

## License

Code: [MIT](LICENSE). The vendored satellite.js keeps its own MIT license (`public/vendor/satellite-js/LICENSE.md`). The data shown in the app belongs to its publishers and is used under their terms; see the [sources page](https://petedykstra.github.io/overhead/).
