import React, { useEffect, useMemo, useRef, useState } from 'react';
import Globe from 'globe.gl';
import { AlertTriangle, Flame, Globe2, Info, RefreshCw, Waves } from 'lucide-react';
import type { GlobalEvent } from '../types';

export const GlobalMonitorView: React.FC = () => {
  const globeContainerRef = useRef<HTMLDivElement | null>(null);
  const globeInstanceRef = useRef<any>(null);

  const [timeframe, setTimeframe] = useState<'24h' | '7d' | '30d' | 'year'>('7d');
  const [disasterType, setDisasterType] = useState<'all' | 'earthquake' | 'wildfire' | 'flood_storm'>('all');
  const [events, setEvents] = useState<GlobalEvent[]>([]);
  const [sources, setSources] = useState<Array<{ name: string; status: string; last_updated: string }>>([]);
  const [selectedCountry, setSelectedCountry] = useState<string>('ALL');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fetchEvents = async (tf = timeframe, type = disasterType) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/global-events?timeframe=${tf}&type=${type}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load global feed');
      setEvents(json.events || []);
      setSources(json.sources || []);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to fetch global feeds');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchEvents(timeframe, disasterType);
  }, [timeframe, disasterType]);

  useEffect(() => {
    if (!globeContainerRef.current || globeInstanceRef.current) return;

    const el = globeContainerRef.current;
    const globe = new Globe(el)
      .backgroundColor('#0B1220')
      .showAtmosphere(true)
      .atmosphereColor('#22D3EE')
      .atmosphereAltitude(0.16)
      .globeImageUrl('//unpkg.com/three-globe/example/img/earth-night.jpg')
      .bumpImageUrl('//unpkg.com/three-globe/example/img/earth-topology.png')
      .pointLat((d: any) => d.lat)
      .pointLng((d: any) => d.lon)
      .pointAltitude((d: any) => (d.category === 'earthquake' ? Math.min(0.25, (d.magnitude || 3) * 0.025) : 0.06))
      .pointRadius((d: any) => (d.category === 'earthquake' ? Math.max(0.32, (d.magnitude || 3) * 0.1) : 0.45))
      .pointColor((d: any) =>
        d.category === 'earthquake'
          ? '#22D3EE'
          : d.category === 'wildfire'
            ? '#F87171'
            : '#60A5FA'
      )
      .pointLabel(
        (d: any) =>
          `<div style="background:#111A2E;color:#E6EDF7;padding:8px 10px;border:1px solid #24324D;border-radius:6px;font-family:sans-serif;font-size:12px;">
            <strong>${d.title}</strong><br/>
            <span style="color:#94A3B8">${d.country} · ${d.severity_label}</span><br/>
            <span style="color:#22D3EE">${d.source}</span>
          </div>`
      )
      .onPointClick((d: any) => {
        if (d?.country) setSelectedCountry(d.country);
      });

    globe.controls().autoRotate = true;
    globe.controls().autoRotateSpeed = 0.45;
    globe.pointOfView({ lat: 20, lng: 78, altitude: 2.1 });

    const resize = () => {
      if (!el || !globeInstanceRef.current) return;
      globeInstanceRef.current.width(el.clientWidth);
      globeInstanceRef.current.height(520);
    };
    resize();
    window.addEventListener('resize', resize);
    globeInstanceRef.current = globe;

    return () => {
      window.removeEventListener('resize', resize);
      if (el) el.innerHTML = '';
      globeInstanceRef.current = null;
    };
  }, []);

  const filteredEvents = useMemo(() => {
    if (selectedCountry === 'ALL') return events;
    return events.filter((e) => e.country === selectedCountry);
  }, [events, selectedCountry]);

  useEffect(() => {
    if (!globeInstanceRef.current) return;
    globeInstanceRef.current.pointsData(filteredEvents);
  }, [filteredEvents]);

  const countries = useMemo(() => {
    const map = new Map<string, { count: number; maxMag: number | null }>();
    events.forEach((e) => {
      const prev = map.get(e.country) || { count: 0, maxMag: null };
      const nextMag =
        e.magnitude !== null
          ? prev.maxMag === null
            ? e.magnitude
            : Math.max(prev.maxMag, e.magnitude)
          : prev.maxMag;
      map.set(e.country, { count: prev.count + 1, maxMag: nextMag });
    });
    return Array.from(map.entries())
      .map(([name, info]) => ({ name, ...info }))
      .sort((a, b) => b.count - a.count);
  }, [events]);

  const categoryBreakdown = useMemo(() => {
    const eq = filteredEvents.filter((e) => e.category === 'earthquake').length;
    const wf = filteredEvents.filter((e) => e.category === 'wildfire').length;
    const fs = filteredEvents.filter((e) => e.category === 'flood_storm').length;
    const maxMag = filteredEvents.reduce<number | null>(
      (m, e) => (e.category === 'earthquake' && e.magnitude !== null ? Math.max(m ?? 0, e.magnitude) : m),
      null
    );
    return { eq, wf, fs, maxMag };
  }, [filteredEvents]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-dl-border pb-4">
        <div>
          <h1 className="text-xl font-semibold text-dl-text flex items-center gap-2">
            <Globe2 className="w-5 h-5 text-dl-cyan" aria-hidden="true" />
            Global Hazard Monitor (3D WebGL Earth)
          </h1>
          <p className="text-xs text-dl-muted mt-0.5">
            Live seismic & thermal/storm feeds from USGS Earthquake Hazards Program and NASA FIRMS / EONET.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center p-1 bg-dl-panel border border-dl-border rounded-lg text-xs">
            {(['24h', '7d', '30d', 'year'] as const).map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => setTimeframe(tf)}
                className={`px-2.5 py-1 rounded cursor-pointer ${
                  timeframe === tf
                    ? 'bg-dl-cyan text-[#0B1220] font-semibold'
                    : 'text-dl-muted hover:text-dl-text'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>

          <div className="flex items-center p-1 bg-dl-panel border border-dl-border rounded-lg text-xs">
            {[
              { id: 'all', label: 'All' },
              { id: 'earthquake', label: 'Earthquakes' },
              { id: 'wildfire', label: 'Fires' },
              { id: 'flood_storm', label: 'Floods & Storms' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setDisasterType(t.id as any)}
                className={`px-2.5 py-1 rounded cursor-pointer whitespace-nowrap ${
                  disasterType === t.id
                    ? 'bg-dl-cyan text-[#0B1220] font-semibold'
                    : 'text-dl-muted hover:text-dl-text'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => fetchEvents(timeframe, disasterType)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs bg-dl-panel hover:border-dl-cyan text-dl-text border border-dl-border rounded-lg cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-md bg-dl-red/15 border border-dl-red/50 text-xs text-dl-red flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
        <div className="xl:col-span-2 bg-dl-panel border border-dl-border rounded-lg p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-2 pb-2 text-xs text-dl-text">
            <div className="flex flex-wrap items-center gap-4">
              <span className="inline-flex items-center gap-1 text-dl-cyan">
                <Globe2 className="w-3.5 h-3.5" aria-hidden="true" /> Earthquakes (USGS)
              </span>
              <span className="inline-flex items-center gap-1 text-dl-red">
                <Flame className="w-3.5 h-3.5" aria-hidden="true" /> Wildfires (FIRMS / EONET)
              </span>
              <span className="inline-flex items-center gap-1 text-dl-blue">
                <Waves className="w-3.5 h-3.5" aria-hidden="true" /> Floods & Storms (EONET)
              </span>
            </div>
            <span className="font-mono tabular-nums text-dl-muted">
              Showing {filteredEvents.length} live events
            </span>
          </div>
          <div
            ref={globeContainerRef}
            className="w-full h-[520px] rounded overflow-hidden bg-dl-bg border border-dl-border"
          />
        </div>

        {/* Country Intelligence Panel */}
        <div className="bg-dl-panel border border-dl-border rounded-lg p-5 space-y-4">
          <div className="border-b border-dl-border pb-3">
            <h3 className="text-sm font-semibold text-dl-text">
              Country & Region Event Breakdown
            </h3>
            <select
              aria-label="Filter by country or region"
              value={selectedCountry}
              onChange={(e) => setSelectedCountry(e.target.value)}
              className="mt-2 w-full px-3 py-2 text-xs bg-dl-bg border border-dl-border rounded text-dl-text"
            >
              <option value="ALL">All Countries / Regions ({events.length} events)</option>
              {countries.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name} ({c.count} events{c.maxMag !== null ? ` · max M${c.maxMag}` : ''})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs font-mono tabular-nums">
            <div className="p-2.5 rounded bg-dl-bg border border-dl-border">
              <div className="text-dl-muted font-sans">Event Frequency</div>
              <div className="text-lg font-bold text-dl-text mt-0.5">
                {filteredEvents.length}
              </div>
            </div>
            <div className="p-2.5 rounded bg-dl-bg border border-dl-border">
              <div className="text-dl-muted font-sans">Peak Seismic Severity</div>
              <div className="text-lg font-bold text-dl-cyan mt-0.5">
                {categoryBreakdown.maxMag !== null ? `M${categoryBreakdown.maxMag}` : 'N/A'}
              </div>
            </div>
          </div>

          <div className="text-xs space-y-1 text-dl-text font-mono tabular-nums">
            <div className="flex justify-between">
              <span>Earthquakes:</span>
              <span className="text-dl-cyan">{categoryBreakdown.eq}</span>
            </div>
            <div className="flex justify-between">
              <span>Wildfires / Thermal:</span>
              <span className="text-dl-red">{categoryBreakdown.wf}</span>
            </div>
            <div className="flex justify-between">
              <span>Floods & Storms:</span>
              <span className="text-dl-blue">{categoryBreakdown.fs}</span>
            </div>
          </div>

          <div className="p-3 rounded bg-dl-bg border border-dl-border text-xs text-dl-muted flex gap-2">
            <Info className="w-4 h-4 text-dl-blue shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Event frequency (raw count) is distinct from hazard severity (magnitude, FRP, population impact) and sensor reporting density. Raw counts do not imply a country is "most disaster-prone."
            </span>
          </div>

          <div className="space-y-2 pt-1">
            <div className="text-xs font-medium text-dl-text">Recent Events</div>
            <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
              {filteredEvents.slice(0, 10).map((ev) => (
                <div
                  key={ev.id}
                  className="text-xs py-1.5 border-b border-dl-border/70 last:border-0"
                >
                  <div className="font-medium text-dl-text truncate">{ev.title}</div>
                  <div className="text-xs text-dl-muted font-mono tabular-nums">
                    {ev.country} · {ev.severity_label} · {new Date(ev.timestamp).toLocaleDateString()}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-2 border-t border-dl-border space-y-1 text-xs text-dl-muted font-mono">
            {sources.map((s) => (
              <div key={s.name}>
                {s.name}: {s.status} ({new Date(s.last_updated).toLocaleTimeString()})
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
