// Offline fallbacks, used when the online lookups (adsbdb) have no answer.

// ICAO airline designator (first 3 letters of the callsign) -> airline name.
window.AIRLINES = {
  AAL: 'American Airlines', UAL: 'United Airlines', DAL: 'Delta Air Lines', SWA: 'Southwest Airlines', JBU: 'JetBlue',
  ASA: 'Alaska Airlines', HAL: 'Hawaiian Airlines', NKS: 'Spirit Airlines', FFT: 'Frontier Airlines', AAY: 'Allegiant Air',
  SKW: 'SkyWest Airlines', RPA: 'Republic Airways', ENY: 'Envoy Air', EDV: 'Endeavor Air', JIA: 'PSA Airlines',
  ASH: 'Mesa Airlines', PDT: 'Piedmont Airlines', QXE: 'Horizon Air', GJS: 'GoJet Airlines', SCX: 'Sun Country Airlines',
  BRZ: 'Breeze Airways', MXY: 'Breeze Airways', VXP: 'Avelo Airlines', FDX: 'FedEx', UPS: 'UPS Airlines', GTI: 'Atlas Air',
  ABX: 'ABX Air', ATN: 'Air Transport International', CKS: 'Kalitta Air', PAC: 'Polar Air Cargo', AMZ: 'Amazon Air',
  ACA: 'Air Canada', JZA: 'Air Canada Jazz', ROU: 'Air Canada Rouge', WJA: 'WestJet', TSC: 'Air Transat', POE: 'Porter Airlines',
  AMX: 'Aeroméxico', VOI: 'Volaris', VIV: 'VivaAerobús', BAW: 'British Airways', VIR: 'Virgin Atlantic', EZY: 'easyJet',
  RYR: 'Ryanair', AFR: 'Air France', KLM: 'KLM', DLH: 'Lufthansa', SWR: 'Swiss', AUA: 'Austrian Airlines', EIN: 'Aer Lingus',
  IBE: 'Iberia', TAP: 'TAP Air Portugal', SAS: 'SAS', FIN: 'Finnair', ICE: 'Icelandair', THY: 'Turkish Airlines',
  UAE: 'Emirates', ETD: 'Etihad Airways', QTR: 'Qatar Airways', SIA: 'Singapore Airlines', CPA: 'Cathay Pacific',
  JAL: 'Japan Airlines', ANA: 'All Nippon Airways', KAL: 'Korean Air', AAR: 'Asiana Airlines', QFA: 'Qantas', ANZ: 'Air New Zealand',
  CCA: 'Air China', CES: 'China Eastern', CSN: 'China Southern', EVA: 'EVA Air', CAL: 'China Airlines', AIC: 'Air India',
  ELY: 'El Al', SAA: 'South African Airways', ETH: 'Ethiopian Airlines', LAN: 'LATAM', TAM: 'LATAM Brasil', AVA: 'Avianca',
  CMP: 'Copa Airlines', AZU: 'Azul', GLO: 'Gol', WZZ: 'Wizz Air', VLG: 'Vueling', NAX: 'Norwegian', EJA: 'NetJets',
  LXJ: 'Flexjet', XOJ: 'XOJET', JTL: 'Jet Linx', TWY: 'Solairus Aviation', DPJ: 'Delta Private Jets',
  CFS: 'Empire Airlines', MTN: 'Mountain Air Cargo', CPZ: 'Compass Airlines', AWI: 'Air Wisconsin', CJT: 'Cargojet',
  RCH: 'US Air Force (Air Mobility)', CNV: 'US Navy', PAT: 'US Army', CGX: 'US Coast Guard',
};

// ICAO type designator prefix -> manufacturer (longest prefix wins).
window.MAKERS = [
  ['B7', 'Boeing'], ['B3', 'Boeing'], ['A3', 'Airbus'], ['A2', 'Airbus'], ['A1', 'Airbus'], ['BCS', 'Airbus'],
  ['E1', 'Embraer'], ['E2', 'Embraer'], ['E3', 'Embraer'], ['E4', 'Embraer'], ['E5', 'Embraer'], ['E7', 'Embraer'], ['E9', 'Embraer'],
  ['E50', 'Embraer'], ['E55', 'Embraer'], ['CRJ', 'Bombardier'], ['CL', 'Bombardier'], ['GL', 'Bombardier'], ['DH8', 'De Havilland'],
  ['AT4', 'ATR'], ['AT7', 'ATR'], ['C1', 'Cessna'], ['C2', 'Cessna'], ['C5', 'Cessna'], ['C6', 'Cessna'], ['C7', 'Cessna'],
  ['PA', 'Piper'], ['P28', 'Piper'], ['SR2', 'Cirrus'], ['SF50', 'Cirrus'], ['BE', 'Beechcraft'], ['GLF', 'Gulfstream'], ['G28', 'Gulfstream'],
  ['FA', 'Dassault'], ['F2TH', 'Dassault'], ['F900', 'Dassault'], ['LJ', 'Learjet'], ['PC12', 'Pilatus'], ['PC24', 'Pilatus'],
  ['TBM', 'Daher'], ['MD', 'McDonnell Douglas'], ['DC', 'Douglas'], ['H25', 'Hawker'], ['HDJT', 'Honda'],
  ['R44', 'Robinson'], ['R22', 'Robinson'], ['R66', 'Robinson'], ['EC', 'Airbus Helicopters'], ['AS3', 'Airbus Helicopters'],
  ['AS5', 'Airbus Helicopters'], ['H60', 'Sikorsky'], ['S76', 'Sikorsky'], ['S92', 'Sikorsky'], ['B06', 'Bell'], ['B407', 'Bell'],
  ['B412', 'Bell'], ['B429', 'Bell'], ['A109', 'Leonardo'], ['A139', 'Leonardo'], ['C130', 'Lockheed Martin'], ['C17', 'Boeing'],
  ['K35', 'Boeing'], ['DA4', 'Diamond'], ['DA6', 'Diamond'],
];

// Emitter category (ADS-B) -> plain description.
window.CATEGORIES = {
  A1: 'Light aircraft', A2: 'Small aircraft', A3: 'Large aircraft', A4: 'Large aircraft (757)', A5: 'Heavy aircraft',
  A6: 'High performance', A7: 'Helicopter', B1: 'Glider', B2: 'Balloon', B4: 'Ultralight', B6: 'Drone',
};

// CelesTrak SATCAT owner codes -> readable owner.
window.SAT_OWNERS = {
  US: 'United States', CIS: 'Russia / USSR', PRC: 'China', ISS: 'International (ISS partners)', JPN: 'Japan', ESA: 'European Space Agency',
  FR: 'France', IND: 'India', UK: 'United Kingdom', GER: 'Germany', CA: 'Canada', IT: 'Italy', SPN: 'Spain', BRAZ: 'Brazil',
  ISRA: 'Israel', SKOR: 'South Korea', NKOR: 'North Korea', IRAN: 'Iran', UAE: 'United Arab Emirates', EUME: 'EUMETSAT',
  EUTE: 'Eutelsat', ITSO: 'Intelsat', ORB: 'Orbcomm', GLOB: 'Globalstar', SES: 'SES', ARGN: 'Argentina', AUS: 'Australia',
  TBD: 'Unknown', NATO: 'NATO', SAFR: 'South Africa', TURK: 'Turkey', NETH: 'Netherlands', SWED: 'Sweden', NOR: 'Norway',
};
window.SAT_TYPES = { PAY: 'Satellite', 'R/B': 'Rocket body', DEB: 'Debris', UNK: 'Unknown object' };

// Satellite name -> Wikipedia page (for a photo). First match wins; null = no good page.
window.satWikiTitle = name => {
  const n = String(name || '').toUpperCase();
  const rules = [
    [/^ISS\b|ZARYA|ZVEZDA|NAUKA|POISK/, 'International_Space_Station'],
    [/^CSS\b|TIANHE|TIANGONG|WENTIAN|MENGTIAN/, 'Tiangong_space_station'],
    [/^HST$|HUBBLE/, 'Hubble_Space_Telescope'],
    [/CREW DRAGON|DRAGON/, 'SpaceX_Dragon_2'], [/SOYUZ-MS/, 'Soyuz_MS'], [/PROGRESS-MS/, 'Progress_MS'], [/SHENZHOU/, 'Shenzhou_(spacecraft)'],
    [/TIANZHOU/, 'Tianzhou_(spacecraft)'], [/CYGNUS/, 'Cygnus_(spacecraft)'], [/STARLINER/, 'Boeing_Starliner'],
    [/STARLINK/, 'Starlink'], [/ONEWEB/, 'OneWeb'], [/IRIDIUM/, 'Iridium_satellite_constellation'],
    [/SL-16 R\/B/, 'Zenit-2'], [/SL-8 R\/B/, 'Kosmos-3M'], [/SL-14 R\/B/, 'Tsyklon-3'], [/SL-3 R\/B/, 'Vostok-2M'],
    [/SL-6 R\/B|SL-4 R\/B/, 'Soyuz_(rocket_family)'], [/SL-12 R\/B|SL-19 R\/B/, 'Proton_(rocket_family)'],
    [/^CZ-|LONG MARCH/, 'Long_March_(rocket_family)'], [/H-2A R\/B|H-IIA/, 'H-IIA'], [/H-2B R\/B/, 'H-IIB'],
    [/ATLAS/, 'Atlas_(rocket_family)'], [/DELTA/, 'Delta_(rocket_family)'], [/ARIANE/, 'Ariane_(rocket_family)'],
    [/FALCON 9/, 'Falcon_9'], [/TITAN/, 'Titan_(rocket_family)'], [/THOR/, 'Thor_(rocket_family)'], [/PSLV/, 'PSLV'],
    [/^COSMOS|^KOSMOS/, 'Kosmos_(satellite)'], [/^METEOR/, 'Meteor_(satellite)'], [/^OKEAN/, 'Okean_(satellite)'],
    [/^RESURS/, 'Resurs-DK_No.1'], [/^NOAA[ -]?(\d+)/, m => 'NOAA-' + m[1]], [/^LANDSAT[ -]?(\d+)/, m => 'Landsat_' + m[1]],
    [/^ENVISAT/, 'Envisat'], [/^SEASAT/, 'Seasat'], [/^AQUA\b/, 'Aqua_(satellite)'], [/^TERRA\b/, 'Terra_(satellite)'],
    [/^AURA\b/, 'Aura_(satellite)'], [/^ALOS/, 'Advanced_Land_Observing_Satellite'], [/^GOES/, 'Geostationary_Operational_Environmental_Satellite'],
    [/^SUZAKU|ASTRO-E/, 'Suzaku_(satellite)'], [/^CGRO/, 'Compton_Gamma_Ray_Observatory'], [/^UARS/, 'Upper_Atmosphere_Research_Satellite'],
    [/^ERBS/, 'Earth_Radiation_Budget_Satellite'], [/^AKARI|ASTRO-F/, 'Akari_(satellite)'], [/^GENESIS/, 'Genesis_I'],
    [/^LACROSSE/, 'Lacrosse_(satellite)'], [/^USA \d+/, 'National_Reconnaissance_Office'], [/^SERT/, 'Space_Electric_Rocket_Test'],
    [/^OAO/, 'Orbiting_Astronomical_Observatory'], [/^GEMINI/, 'Project_Gemini'], [/^TIROS/, 'Television_Infrared_Observation_Satellite'],
    [/^NIMBUS/, 'Nimbus_program'], [/^ISIS/, 'ISIS_(satellite)'], [/^AJISAI|^EGS/, 'Ajisai_(satellite)'], [/^LAGEOS/, 'LAGEOS'],
    [/^SWIFT/, 'Neil_Gehrels_Swift_Observatory'], [/^FERMI|GLAST/, 'Fermi_Gamma-ray_Space_Telescope'], [/^TESS/, 'Transiting_Exoplanet_Survey_Satellite'],
    [/R\/B/, 'Multistage_rocket'],
  ];
  for (const [re, t] of rules) { const m = n.match(re); if (m) return typeof t === 'function' ? t(m) : t; }
  return null;
};

// Short friendly names for a few famous objects.
window.SAT_NICKNAMES = { 25544: 'International Space Station', 48274: 'Tiangong (Tianhe core)', 20580: 'Hubble Space Telescope' };
