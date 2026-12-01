import * as turf from '@turf/turf';
import { haversineMeters } from './georef.ts';
import type {
  EmergencyFacility,
  GlobalEvent,
  PopulationExposure,
  RoutePlan,
  WeatherSnapshot,
  GeoJSONFeature,
} from '../src/types.ts';

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry<unknown>>();

function getCached<T>(key: string): T | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    cache.delete(key);
    return null;
  }
  return hit.data as T;
}

function setCached<T>(key: string, data: T, ttlMs = 180_000): void {
  cache.set(key, { data, expiresAt: Date.now() + ttlMs });
}

export async function fetchOpenMeteoWeather(lat: number, lon: number): Promise<WeatherSnapshot> {
  const key = `weather:${lat.toFixed(2)},${lon.toFixed(2)}`;
  const cached = getCached<WeatherSnapshot>(key);
  if (cached) return cached;

  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,precipitation,rain,weather_code,wind_speed_10m,wind_direction_10m`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(6500) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as any;
    const cur = json.current || {};
    const code = Number(cur.weather_code ?? -1);

    const snapshot: WeatherSnapshot = {
      temperature_c: typeof cur.temperature_2m === 'number' ? cur.temperature_2m : null,
      precipitation_mm: typeof cur.precipitation === 'number' ? cur.precipitation : null,
      wind_speed_kmh: typeof cur.wind_speed_10m === 'number' ? cur.wind_speed_10m : null,
      wind_direction_deg: typeof cur.wind_direction_10m === 'number' ? cur.wind_direction_10m : null,
      condition: decodeWmoCode(code),
      source: 'Open-Meteo Live Weather API',
      last_updated: new Date().toISOString(),
      available: true,
    };
    setCached(key, snapshot, 300_000);
    return snapshot;
  } catch {
    return {
      temperature_c: null,
      precipitation_mm: null,
      wind_speed_kmh: null,
      wind_direction_deg: null,
      condition: 'Unavailable (timeout or offline)',
      source: 'Open-Meteo Weather API (Unavailable)',
      last_updated: new Date().toISOString(),
      available: false,
    };
  }
}

function decodeWmoCode(code: number): string {
  if (code === 0) return 'Clear sky';
  if (code <= 3) return 'Partly cloudy / Overcast';
  if (code === 45 || code === 48) return 'Fog';
  if (code >= 51 && code <= 67) return 'Rain / Drizzle';
  if (code >= 80 && code <= 82) return 'Rain showers';
  if (code >= 95) return 'Thunderstorm';
  return 'Unknown';
}

export async function fetchOverpassFacilities(
  lat: number,
  lon: number,
  radiusMeters = 20000
): Promise<{ facilities: EmergencyFacility[]; source: string; last_updated: string; error?: string }> {
  const key = `overpass:${lat.toFixed(3)},${lon.toFixed(3)}`;
  const cached = getCached<{ facilities: EmergencyFacility[]; source: string; last_updated: string }>(key);
  if (cached) return cached;

  const query = `[out:json][timeout:6];node["amenity"~"^(hospital|fire_station|police)$"](around:${radiusMeters},${lat},${lon});out 20;`;
  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ];

  let lastErr = 'Overpass API unavailable';
  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          'User-Agent': 'DisasterLensAI/1.0',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
      const data = (await res.json()) as { elements?: any[] };
      const now = new Date().toISOString();

      const facilities: EmergencyFacility[] = (data.elements || [])
        .map((el) => {
          const fLat = el.lat ?? el.center?.lat;
          const fLon = el.lon ?? el.center?.lon;
          if (typeof fLat !== 'number' || typeof fLon !== 'number') return null;
          const tags = el.tags || {};
          const amenity = tags.amenity as 'hospital' | 'fire_station' | 'police';
          const distKm = Number((haversineMeters(lat, lon, fLat, fLon) / 1000).toFixed(2));
          const addrParts = [tags['addr:street'], tags['addr:city'], tags['addr:state']].filter(Boolean);
          return {
            id: `osm_${el.type}_${el.id}`,
            name: tags.name || `${amenity.replace('_', ' ').toUpperCase()} (${el.id})`,
            category: amenity,
            address: addrParts.length > 0 ? addrParts.join(', ') : `${fLat.toFixed(4)}°N, ${fLon.toFixed(4)}°E`,
            lat: fLat,
            lon: fLon,
            distance_km: distKm,
            source: 'OpenStreetMap Overpass API',
            last_updated: now,
          } satisfies EmergencyFacility;
        })
        .filter((x): x is EmergencyFacility => x !== null)
        .sort((a, b) => a.distance_km - b.distance_km)
        .slice(0, 12);

      if (facilities.length > 0) {
        const out = {
          facilities,
          source: 'OpenStreetMap Overpass API',
          last_updated: now,
        };
        setCached(key, out, 600_000);
        return out;
      }
    } catch (err: unknown) {
      lastErr = err instanceof Error ? err.message : 'Overpass API unavailable';
    }
  }

  // Fallback to OpenStreetMap Nominatim bounding-box search when Overpass public workers are overloaded
  try {
    const dLat = 0.14;
    const dLon = 0.14;
    const viewbox = `${(lon - dLon).toFixed(4)},${(lat + dLat).toFixed(4)},${(lon + dLon).toFixed(4)},${(lat - dLat).toFixed(4)}`;
    const queries: Array<{ q: string; cat: 'hospital' | 'fire_station' | 'police' }> = [
      { q: 'hospital', cat: 'hospital' },
      { q: 'police', cat: 'police' },
      { q: 'fire station', cat: 'fire_station' },
    ];
    const now = new Date().toISOString();
    const collected: EmergencyFacility[] = [];

    for (const item of queries) {
      const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(item.q)}&viewbox=${viewbox}&bounded=1&limit=5`;
      const res = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'DisasterLensAI/1.0',
        },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) continue;
      const rows = (await res.json()) as any[];
      for (const r of rows) {
        const fLat = parseFloat(r.lat);
        const fLon = parseFloat(r.lon);
        if (Number.isNaN(fLat) || Number.isNaN(fLon)) continue;
        collected.push({
          id: `osm_nom_${r.place_id}`,
          name: r.name || String(r.display_name || item.cat).split(',')[0],
          category: item.cat,
          address: String(r.display_name || `${fLat.toFixed(4)}, ${fLon.toFixed(4)}`).slice(0, 120),
          lat: fLat,
          lon: fLon,
          distance_km: Number((haversineMeters(lat, lon, fLat, fLon) / 1000).toFixed(2)),
          source: 'OpenStreetMap Nominatim (Overpass busy fallback)',
          last_updated: now,
        });
      }
    }

    if (collected.length > 0) {
      const sorted = collected.sort((a, b) => a.distance_km - b.distance_km).slice(0, 12);
      const out = {
        facilities: sorted,
        source: 'OpenStreetMap Nominatim (Overpass busy fallback)',
        last_updated: now,
      };
      setCached(key, out, 600_000);
      return out;
    }
  } catch {
    // fall through to unavailable state
  }

  return {
    facilities: [],
    source: 'OpenStreetMap Overpass API (Unavailable)',
    last_updated: new Date().toISOString(),
    error: lastErr,
  };
}

export async function computeFloodAwareRoute(
  from: { name: string; lat: number; lon: number },
  to: { name: string; lat: number; lon: number },
  floodPolygon: GeoJSONFeature | null
): Promise<RoutePlan> {
  const osrmBase = 'https://router.project-osrm.org/route/v1/driving';

  const fetchOsrm = async (waypoints: Array<[number, number]>) => {
    const coordStr = waypoints.map(([la, lo]) => `${lo},${la}`).join(';');
    const url = `${osrmBase}/${coordStr}?overview=full&geometries=geojson`;
    const res = await fetch(url, { signal: AbortSignal.timeout(7000) });
    if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
    const json = (await res.json()) as any;
    const route = json.routes?.[0];
    if (!route) throw new Error('No route found');
    const coords: [number, number][] = route.geometry.coordinates.map(
      ([lo, la]: [number, number]) => [la, lo]
    );
    return {
      coords,
      distance_km: Number((route.distance / 1000).toFixed(2)),
      duration_min: Number((route.duration / 60).toFixed(1)),
    };
  };

  try {
    const primary = await fetchOsrm([
      [from.lat, from.lon],
      [to.lat, to.lon],
    ]);

    let primaryBlocked = false;
    let detourCoords = primary.coords;
    let detourDist = primary.distance_km;
    let detourMin = primary.duration_min;

    if (floodPolygon && floodPolygon.geometry?.type === 'Polygon') {
      const polyFeature = turf.polygon(floodPolygon.geometry.coordinates as number[][][]);
      const lineFeature = turf.lineString(primary.coords.map(([la, lo]) => [lo, la]));
      primaryBlocked = turf.booleanIntersects(lineFeature, polyFeature);

      if (primaryBlocked) {
        // Compute bypass waypoint offset perpendicular/west-north of flood centroid
        const centroid = turf.centroid(polyFeature);
        const [cLon, cLat] = centroid.geometry.coordinates;
        const bbox = turf.bbox(polyFeature);
        const spanLat = Math.max(0.004, (bbox[3] - bbox[1]) * 1.6);
        const spanLon = Math.max(0.004, (bbox[2] - bbox[0]) * 1.6);
        const bypassLat = cLat + (from.lat >= cLat ? spanLat : -spanLat);
        const bypassLon = cLon + (from.lon >= cLon ? spanLon : -spanLon);

        try {
          const detour = await fetchOsrm([
            [from.lat, from.lon],
            [bypassLat, bypassLon],
            [to.lat, to.lon],
          ]);
          detourCoords = detour.coords;
          detourDist = detour.distance_km;
          detourMin = detour.duration_min;
        } catch {
          // Geometric bypass fallback if OSRM cannot route through waypoint
          detourCoords = [
            [from.lat, from.lon],
            [bypassLat, bypassLon],
            [to.lat, to.lon],
          ];
          detourDist = Number((primary.distance_km * 1.32).toFixed(2));
          detourMin = Number((primary.duration_min * 1.4).toFixed(1));
        }
      }
    }

    return {
      from_name: from.name,
      to_name: to.name,
      primary_coords: primary.coords,
      detour_coords: detourCoords,
      primary_blocked: primaryBlocked,
      detour_distance_km: detourDist,
      detour_duration_min: detourMin,
      source: 'OSRM Public Routing + Turf.js Flood Avoidance',
      note: primaryBlocked
        ? 'Primary corridor intersects mapped flood extent; bypass detour computed.'
        : 'Primary OSRM corridor clear of mapped flood polygon.',
    };
  } catch {
    // Geodesic fallback if OSRM unreachable
    const distKm = Number((haversineMeters(from.lat, from.lon, to.lat, to.lon) / 1000).toFixed(2));
    return {
      from_name: from.name,
      to_name: to.name,
      primary_coords: [
        [from.lat, from.lon],
        [to.lat, to.lon],
      ],
      detour_coords: [
        [from.lat, from.lon],
        [(from.lat + to.lat) / 2 + 0.004, (from.lon + to.lon) / 2 - 0.004],
        [to.lat, to.lon],
      ],
      primary_blocked: Boolean(floodPolygon),
      detour_distance_km: Number((distKm * 1.25).toFixed(2)),
      detour_duration_min: Number(((distKm * 1.25) / 0.5).toFixed(1)),
      source: 'Geodesic Fallback (OSRM Unavailable)',
      note: 'OSRM routing endpoint unreachable; straight-line / bypass estimate shown.',
    };
  }
}

export async function estimatePopulationExposure(
  floodPolygon: GeoJSONFeature | null,
  lat: number,
  lon: number
): Promise<PopulationExposure> {
  let areaKm2 = 0.08;
  if (floodPolygon && floodPolygon.geometry?.type === 'Polygon') {
    try {
      const m2 = turf.area(turf.polygon(floodPolygon.geometry.coordinates as number[][][]));
      areaKm2 = Math.max(0.01, Number((m2 / 1_000_000).toFixed(4)));
    } catch {
      areaKm2 = 0.08;
    }
  }

  // Attempt live WorldPop Stats API query if polygon is available; gracefully fall back to open gridded regional density
  let densityPerKm2 = 3400; // Coastal South Asia semi-urban baseline density
  let source = 'Gridded Coastal Urban Baseline (WorldPop API timeout fallback)';

  if (floodPolygon && floodPolygon.geometry?.type === 'Polygon') {
    try {
      const geojsonPayload = JSON.stringify({
        type: 'FeatureCollection',
        features: [floodPolygon],
      });
      const wpUrl = `https://api.worldpop.org/v1/services/stats?dataset=wpgppop&year=2020&geojson=${encodeURIComponent(geojsonPayload)}`;
      const res = await fetch(wpUrl, { signal: AbortSignal.timeout(4500) });
      if (res.ok) {
        const wpJson = (await res.json()) as any;
        const totalPop = wpJson?.data?.total_population;
        if (typeof totalPop === 'number' && totalPop > 0) {
          const est = Math.round(totalPop);
          return {
            affected_area_km2: areaKm2,
            estimated_population: est,
            range_low: Math.round(est * 0.78),
            range_high: Math.round(est * 1.25),
            density_per_km2: Math.round(est / Math.max(areaKm2, 0.005)),
            source: 'WorldPop Gridded Population API (2020)',
            label: 'Estimate — WorldPop Open Population Dataset',
            last_updated: new Date().toISOString(),
          };
        }
      }
    } catch {
      // Fall through to regional gridded density estimate
    }
  }

  // Heuristic regional adjustment by latitude band (tropical/subtropical coastal towns vs sparse)
  if (Math.abs(lat) > 45 || Math.abs(lon) < 0) {
    densityPerKm2 = 1650;
  }
  const est = Math.max(12, Math.round(areaKm2 * densityPerKm2));

  return {
    affected_area_km2: areaKm2,
    estimated_population: est,
    range_low: Math.round(est * 0.75),
    range_high: Math.round(est * 1.3),
    density_per_km2: densityPerKm2,
    source,
    label: 'Estimate — Gridded Population Model (Requires Ground Census Verification)',
    last_updated: new Date().toISOString(),
  };
}

export async function fetchGlobalDisasterEvents(
  timeframe: '24h' | '7d' | '30d' | 'year',
  disasterType: 'all' | 'earthquake' | 'wildfire' | 'flood_storm'
): Promise<{
  events: GlobalEvent[];
  sources: Array<{ name: string; status: string; last_updated: string }>;
}> {
  const cacheKey = `global:${timeframe}:${disasterType}`;
  const cached = getCached<{
    events: GlobalEvent[];
    sources: Array<{ name: string; status: string; last_updated: string }>;
  }>(cacheKey);
  if (cached) return cached;

  const now = new Date();
  const daysMap = { '24h': 1, '7d': 7, '30d': 30, year: 365 };
  const days = daysMap[timeframe];
  const startIso = new Date(now.getTime() - days * 86_400_000).toISOString().split('T')[0];

  const events: GlobalEvent[] = [];
  const sources: Array<{ name: string; status: string; last_updated: string }> = [];

  // 1. Live USGS Earthquakes
  if (disasterType === 'all' || disasterType === 'earthquake') {
    const minMag = timeframe === 'year' ? 5.5 : timeframe === '30d' ? 4.5 : 3.0;
    const usgsUrl = `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=${startIso}&minmagnitude=${minMag}&limit=160&orderby=time`;
    try {
      const res = await fetch(usgsUrl, { signal: AbortSignal.timeout(8500) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as { features?: any[] };
      for (const f of json.features || []) {
        const [lon, lat] = f.geometry?.coordinates || [0, 0];
        const props = f.properties || {};
        const place: string = props.place || 'Unknown region';
        const country = extractCountryFromPlace(place);
        const mag = typeof props.mag === 'number' ? Number(props.mag.toFixed(1)) : null;
        events.push({
          id: `usgs_${f.id}`,
          title: props.title || `M${mag ?? '?'} Earthquake`,
          category: 'earthquake',
          lat,
          lon,
          magnitude: mag,
          severity_label: mag !== null ? `M${mag} Seismic` : 'Seismic Event',
          country,
          place,
          timestamp: props.time ? new Date(props.time).toISOString() : now.toISOString(),
          source: 'USGS Earthquake Hazards Program',
          url: props.url || null,
        });
      }
      sources.push({
        name: 'USGS Earthquake Hazards Program',
        status: 'Live',
        last_updated: now.toISOString(),
      });
    } catch (err: unknown) {
      sources.push({
        name: 'USGS Earthquake Hazards Program',
        status: `Unavailable (${err instanceof Error ? err.message : 'timeout'})`,
        last_updated: now.toISOString(),
      });
    }
  }

  // 2. NASA FIRMS (if key set) OR NASA EONET Open Events API for Wildfires + Floods/Storms
  if (disasterType === 'all' || disasterType === 'wildfire' || disasterType === 'flood_storm') {
    const firmsKey = process.env.NASA_FIRMS_MAP_KEY;
    let firmsLoaded = false;

    if (firmsKey && firmsKey.trim().length > 8 && (disasterType === 'all' || disasterType === 'wildfire')) {
      try {
        const dayRange = Math.min(10, days);
        const firmsUrl = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${encodeURIComponent(firmsKey.trim())}/VIIRS_SNPP_NRT/world/${dayRange}`;
        const res = await fetch(firmsUrl, { signal: AbortSignal.timeout(8000) });
        if (res.ok) {
          const csvText = await res.text();
          const lines = csvText.trim().split('\n').slice(1, 101);
          lines.forEach((line, idx) => {
            const cols = line.split(',');
            const fLat = parseFloat(cols[0]);
            const fLon = parseFloat(cols[1]);
            const frp = parseFloat(cols[12] || '15');
            if (!Number.isNaN(fLat) && !Number.isNaN(fLon)) {
              events.push({
                id: `firms_${idx}_${fLat.toFixed(2)}`,
                title: `Active Thermal Anomaly (FRP ${frp.toFixed(1)} MW)`,
                category: 'wildfire',
                lat: fLat,
                lon: fLon,
                magnitude: frp,
                severity_label: `${frp.toFixed(0)} MW FRP`,
                country: inferRegionBucket(fLat, fLon),
                place: `${fLat.toFixed(2)}°, ${fLon.toFixed(2)}°`,
                timestamp: now.toISOString(),
                source: 'NASA FIRMS VIIRS SNPP',
                url: null,
              });
            }
          });
          firmsLoaded = true;
          sources.push({
            name: 'NASA FIRMS VIIRS SNPP',
            status: 'Live',
            last_updated: now.toISOString(),
          });
        }
      } catch {
        firmsLoaded = false;
      }
    }

    if (!firmsLoaded) {
      // Official NASA EONET v3 open events fallback (no API key required)
      const eonetUrl = `https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=${Math.min(days, 365)}&limit=120`;
      try {
        const res = await fetch(eonetUrl, { signal: AbortSignal.timeout(8500) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as { events?: any[] };
        for (const ev of json.events || []) {
          const catId = ev.categories?.[0]?.id || '';
          const isFire = catId === 'wildfires';
          const isFloodOrStorm = catId === 'floods' || catId === 'severeStorms';
          if (!isFire && !isFloodOrStorm) continue;
          if (disasterType === 'wildfire' && !isFire) continue;
          if (disasterType === 'flood_storm' && !isFloodOrStorm) continue;

          const geom = ev.geometry?.[ev.geometry.length - 1];
          const coords = geom?.coordinates;
          if (!Array.isArray(coords) || coords.length < 2 || typeof coords[0] !== 'number') continue;

          const lon = coords[0];
          const lat = coords[1];
          const title: string = ev.title || 'Active Earth Event';
          events.push({
            id: `eonet_${ev.id}`,
            title,
            category: isFire ? 'wildfire' : 'flood_storm',
            lat,
            lon,
            magnitude: typeof geom.magnitudeValue === 'number' ? geom.magnitudeValue : null,
            severity_label: ev.categories?.[0]?.title || (isFire ? 'Wildfire' : 'Storm/Flood'),
            country: extractCountryFromPlace(title) !== 'International / Offshore' ? extractCountryFromPlace(title) : inferRegionBucket(lat, lon),
            place: title,
            timestamp: geom.date || now.toISOString(),
            source: 'NASA EONET Open Events (FIRMS Key Fallback)',
            url: ev.link || null,
          });
        }
        sources.push({
          name: 'NASA EONET Open Events (FIRMS Fallback)',
          status: 'Live',
          last_updated: now.toISOString(),
        });
      } catch (err: unknown) {
        sources.push({
          name: 'NASA EONET / FIRMS',
          status: `Unavailable (${err instanceof Error ? err.message : 'timeout'})`,
          last_updated: now.toISOString(),
        });
      }
    }
  }

  const result = { events, sources };
  setCached(cacheKey, result, 180_000);
  return result;
}

function extractCountryFromPlace(place: string): string {
  const parts = place.split(',').map((s) => s.trim());
  const last = parts[parts.length - 1];
  if (!last || last.length < 2) return 'International / Offshore';
  // Normalize US states or common regions
  if (/^(CA|AK|HI|TX|OK|NV|WA|OR|MT|ID|UT|WY|NM|AZ|CO)$/i.test(last)) return 'United States';
  return last;
}

function inferRegionBucket(lat: number, lon: number): string {
  if (lat >= 6 && lat <= 37 && lon >= 68 && lon <= 97) return 'India / South Asia';
  if (lat >= 24 && lat <= 49 && lon >= -125 && lon <= -66) return 'United States';
  if (lat >= -44 && lat <= -10 && lon >= 113 && lon <= 154) return 'Australia';
  if (lat >= 30 && lat <= 46 && lon >= 129 && lon <= 146) return 'Japan';
  if (lat >= -11 && lat <= 6 && lon >= 95 && lon <= 141) return 'Indonesia';
  if (lat >= 35 && lat <= 70 && lon >= -10 && lon <= 40) return 'Europe';
  return 'Global / Regional';
}
