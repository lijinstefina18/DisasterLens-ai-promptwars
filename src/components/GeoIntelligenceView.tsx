import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { AlertTriangle, Compass, Layers, RefreshCw, Satellite } from 'lucide-react';
import type { MissionDetail } from '../types';

interface GeoIntelligenceViewProps {
  mission: MissionDetail | null;
  onMissionUpdated: (mission: MissionDetail) => void;
}

export const GeoIntelligenceView: React.FC<GeoIntelligenceViewProps> = ({
  mission,
  onMissionUpdated,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layersRef = useRef<L.LayerGroup | null>(null);

  const [showDetections, setShowDetections] = useState(true);
  const [showFlood, setShowFlood] = useState(true);
  const [showZones, setShowZones] = useState(true);
  const [showFacilities, setShowFacilities] = useState(true);
  const [showRoutes, setShowRoutes] = useState(true);

  const [lat, setLat] = useState('');
  const [lon, setLon] = useState('');
  const [alt, setAlt] = useState('');
  const [yaw, setYaw] = useState('');
  const [pitch, setPitch] = useState('');
  const [roll, setRoll] = useState('');
  const [focal, setFocal] = useState('');
  const [sensorW, setSensorW] = useState('');
  const [sensorH, setSensorH] = useState('');
  const [reprojecting, setReprojecting] = useState(false);

  useEffect(() => {
    if (!mission) return;
    setLat(String(mission.incident_lat));
    setLon(String(mission.incident_lon));
    setAlt(String(mission.altitude_m));
    setYaw(String(mission.yaw_deg));
    setPitch(String(mission.pitch_deg));
    setRoll(String(mission.roll_deg));
    setFocal(String(mission.focal_length_mm));
    setSensorW(String(mission.sensor_width_mm));
    setSensorH(String(mission.sensor_height_mm));
  }, [mission?.id]);

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [mission?.incident_lat || 10.7654, mission?.incident_lon || 79.8424],
      zoom: 16,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    layersRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = layersRef.current;
    if (!map || !group || !mission) return;

    group.clearLayers();
    map.setView([mission.incident_lat, mission.incident_lon], 16);

    L.circleMarker([mission.incident_lat, mission.incident_lon], {
      radius: 7,
      color: '#E6EDF7',
      fillColor: '#22D3EE',
      fillOpacity: 0.9,
      weight: 2,
    })
      .bindPopup(
        `<strong>Drone / Incident Center</strong><br/>${mission.incident_lat.toFixed(6)}, ${mission.incident_lon.toFixed(6)}<br/>Source: ${mission.georef_source.toUpperCase()}`
      )
      .addTo(group);

    if (showFlood && mission.assessment?.flood_polygon_geojson) {
      const poly = mission.assessment.flood_polygon_geojson;
      if (poly.geometry?.type === 'Polygon') {
        const rings = (poly.geometry.coordinates as number[][][]).map((ring) =>
          ring.map(([lo, la]) => [la, lo] as [number, number])
        );
        L.polygon(rings, {
          color: '#22D3EE',
          weight: 2,
          fillColor: '#60A5FA',
          fillOpacity: 0.28,
        })
          .bindPopup('<strong>Mapped Flood Extent Polygon</strong><br/>Derived from imagery + pinhole projection')
          .addTo(group);
      }
    }

    if (showDetections) {
      mission.detections
        .filter((d) => d.verification_status !== 'rejected' && d.lat !== null && d.lon !== null)
        .forEach((d) => {
          const color =
            d.object_class === 'person'
              ? '#F87171'
              : d.object_class === 'boat'
                ? '#60A5FA'
                : '#22D3EE';
          L.circleMarker([d.lat!, d.lon!], {
            radius: d.object_class === 'person' ? 6 : 5,
            color: '#0B1220',
            fillColor: color,
            fillOpacity: 0.95,
            weight: 1.5,
          })
            .bindPopup(
              `<strong>${d.object_class}</strong> (${(d.confidence * 100).toFixed(0)}%)<br/>Status: ${d.verification_status}<br/>Method: ${d.georef_method}<br/>${d.lat!.toFixed(6)}, ${d.lon!.toFixed(6)}`
            )
            .addTo(group);
        });
    }

    if (showZones && mission.response_plan?.priority_zones) {
      mission.response_plan.priority_zones.forEach((z) => {
        const zoneColor = z.severity === 'Critical' ? '#F87171' : '#FBBF24';
        L.circle([z.lat, z.lon], {
          radius: 55,
          color: zoneColor,
          fillColor: zoneColor,
          fillOpacity: 0.14,
          weight: 2,
          dashArray: '5 4',
        })
          .bindPopup(`<strong>Priority #${z.rank}: ${z.name}</strong><br/>${z.reason}`)
          .addTo(group);
      });
    }

    if (showFacilities && mission.response_plan?.facilities) {
      mission.response_plan.facilities.forEach((f) => {
        const color =
          f.category === 'hospital' ? '#4ADE80' : f.category === 'fire_station' ? '#FBBF24' : '#60A5FA';
        L.circleMarker([f.lat, f.lon], {
          radius: 6,
          color: '#E6EDF7',
          fillColor: color,
          fillOpacity: 0.95,
          weight: 1.5,
        })
          .bindPopup(
            `<strong>${f.name}</strong><br/>Type: ${f.category}<br/>Distance: ${f.distance_km} km<br/>Source: ${f.source}`
          )
          .addTo(group);
      });
    }

    if (showRoutes && mission.response_plan?.routes) {
      mission.response_plan.routes.forEach((r) => {
        if (r.primary_blocked && r.primary_coords.length > 1) {
          L.polyline(r.primary_coords, {
            color: '#F87171',
            weight: 3,
            dashArray: '6 6',
            opacity: 0.85,
          })
            .bindPopup(`<strong>Blocked Primary Route</strong><br/>${r.from_name} → ${r.to_name}`)
            .addTo(group);
        }
        if (r.detour_coords.length > 1) {
          L.polyline(r.detour_coords, {
            color: '#4ADE80',
            weight: 4,
            opacity: 0.95,
          })
            .bindPopup(
              `<strong>Flood-Aware Detour</strong><br/>${r.detour_distance_km} km · ~${r.detour_duration_min} min<br/>Source: ${r.source}`
            )
            .addTo(group);
        }
      });
    }
  }, [mission, showDetections, showFlood, showZones, showFacilities, showRoutes]);

  const handleReproject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mission) return;
    setReprojecting(true);
    try {
      const res = await fetch(`/api/missions/${mission.id}/georef`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          incident_lat: parseFloat(lat),
          incident_lon: parseFloat(lon),
          altitude_m: parseFloat(alt),
          yaw_deg: parseFloat(yaw),
          pitch_deg: parseFloat(pitch),
          roll_deg: parseFloat(roll),
          focal_length_mm: parseFloat(focal),
          sensor_width_mm: parseFloat(sensorW),
          sensor_height_mm: parseFloat(sensorH),
        }),
      });
      const json = await res.json();
      if (res.ok && json.mission) onMissionUpdated(json.mission);
    } finally {
      setReprojecting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-dl-border pb-4">
        <div>
          <h1 className="text-xl font-semibold text-dl-text">
            Geospatial Intelligence & Digital Twin Layers
          </h1>
          <p className="text-xs text-dl-muted mt-0.5">
            Pinhole camera ray-ground projection using OpenStreetMap + Leaflet.
            {mission?.georef_source === 'estimated' && (
              <span className="inline-flex items-center gap-1 text-dl-amber ml-2">
                <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                Coordinates marked ESTIMATED (no EXIF/SRT GNSS lock).
              </span>
            )}
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs text-dl-text bg-dl-panel border border-dl-border px-3 py-2 rounded-lg">
          <Satellite className="w-4 h-4 text-dl-blue" aria-hidden="true" />
          <span>ISRO Bhuvan / EO WMS: Ready to integrate (requires Bhuvan token)</span>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-4 gap-6 items-start">
        <div className="xl:col-span-3 bg-dl-panel border border-dl-border rounded-lg p-3 space-y-3">
          <div className="flex flex-wrap items-center gap-4 px-2 text-xs text-dl-text">
            <span className="inline-flex items-center gap-1.5 font-medium text-dl-text">
              <Layers className="w-3.5 h-3.5 text-dl-cyan" aria-hidden="true" /> Digital Twin Layers:
            </span>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={showDetections} onChange={(e) => setShowDetections(e.target.checked)} className="accent-[#22D3EE]" />
              Detections
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={showFlood} onChange={(e) => setShowFlood(e.target.checked)} className="accent-[#22D3EE]" />
              Flood Polygon
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={showZones} onChange={(e) => setShowZones(e.target.checked)} className="accent-[#22D3EE]" />
              Priority Zones
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={showFacilities} onChange={(e) => setShowFacilities(e.target.checked)} className="accent-[#22D3EE]" />
              Hospitals / Fire / Police
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={showRoutes} onChange={(e) => setShowRoutes(e.target.checked)} className="accent-[#22D3EE]" />
              Flood-Aware Detour Route
            </label>
          </div>

          <div ref={mapContainerRef} className="w-full h-[540px] rounded border border-dl-border z-0" />
        </div>

        {/* Pinhole Camera Model Editor */}
        <div className="bg-dl-panel border border-dl-border rounded-lg p-5">
          <div className="flex items-center gap-2 pb-3 border-b border-dl-border">
            <Compass className="w-4 h-4 text-dl-cyan" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-dl-text">Pinhole Georeferencing</h3>
          </div>

          {!mission ? (
            <p className="text-xs text-dl-muted mt-4">Load a mission to adjust camera telemetry.</p>
          ) : (
            <form onSubmit={handleReproject} className="mt-4 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-dl-muted mb-1">Drone Lat</label>
                  <input
                    type="number"
                    step="0.00001"
                    value={lat}
                    onChange={(e) => setLat(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-dl-bg border border-dl-border rounded font-mono tabular-nums text-dl-text"
                  />
                </div>
                <div>
                  <label className="block text-dl-muted mb-1">Drone Lon</label>
                  <input
                    type="number"
                    step="0.00001"
                    value={lon}
                    onChange={(e) => setLon(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-dl-bg border border-dl-border rounded font-mono tabular-nums text-dl-text"
                  />
                </div>
                <div>
                  <label className="block text-dl-muted mb-1">Altitude (m)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={alt}
                    onChange={(e) => setAlt(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-dl-bg border border-dl-border rounded font-mono tabular-nums text-dl-text"
                  />
                </div>
                <div>
                  <label className="block text-dl-muted mb-1">Yaw (deg)</label>
                  <input
                    type="number"
                    step="1"
                    value={yaw}
                    onChange={(e) => setYaw(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-dl-bg border border-dl-border rounded font-mono tabular-nums text-dl-text"
                  />
                </div>
                <div>
                  <label className="block text-dl-muted mb-1">Pitch (0=nadir)</label>
                  <input
                    type="number"
                    step="1"
                    value={pitch}
                    onChange={(e) => setPitch(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-dl-bg border border-dl-border rounded font-mono tabular-nums text-dl-text"
                  />
                </div>
                <div>
                  <label className="block text-dl-muted mb-1">Roll (deg)</label>
                  <input
                    type="number"
                    step="1"
                    value={roll}
                    onChange={(e) => setRoll(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-dl-bg border border-dl-border rounded font-mono tabular-nums text-dl-text"
                  />
                </div>
                <div>
                  <label className="block text-dl-muted mb-1">Focal (mm)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={focal}
                    onChange={(e) => setFocal(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-dl-bg border border-dl-border rounded font-mono tabular-nums text-dl-text"
                  />
                </div>
                <div>
                  <label className="block text-dl-muted mb-1">Sensor W×H (mm)</label>
                  <div className="flex gap-1">
                    <input
                      type="number"
                      step="0.1"
                      value={sensorW}
                      onChange={(e) => setSensorW(e.target.value)}
                      className="w-1/2 px-2 py-1.5 bg-dl-bg border border-dl-border rounded font-mono tabular-nums text-dl-text"
                    />
                    <input
                      type="number"
                      step="0.1"
                      value={sensorH}
                      onChange={(e) => setSensorH(e.target.value)}
                      className="w-1/2 px-2 py-1.5 bg-dl-bg border border-dl-border rounded font-mono tabular-nums text-dl-text"
                    />
                  </div>
                </div>
              </div>

              <button
                type="submit"
                disabled={reprojecting}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold bg-dl-cyan text-[#0B1220] hover:bg-dl-cyan/90 rounded-md transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${reprojecting ? 'animate-spin' : ''}`} />
                {reprojecting ? 'Re-projecting...' : 'Re-project Coordinates & Agents'}
              </button>

              <p className="text-xs text-dl-muted leading-relaxed pt-1">
                Telemetry source: <span className="font-mono text-dl-text">{mission.georef_source}</span>.
                Accuracy depends on GNSS lock, ground flatness, and gimbal calibration.
              </p>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
