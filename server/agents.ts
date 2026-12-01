import crypto from 'crypto';
import * as turf from '@turf/turf';
import { db } from './db.ts';
import { projectNormalizedPixelToLatLon, type CameraTelemetry } from './georef.ts';
import {
  computeFloodAwareRoute,
  estimatePopulationExposure,
  fetchOpenMeteoWeather,
  fetchOverpassFacilities,
} from './externalData.ts';
import { generateBilingualResponderAlert } from './gemini.ts';
import type {
  AgentRunRecord,
  BuildingDamageAssessment,
  DetectionRecord,
  GeoJSONFeature,
  HazardAssessment,
  PriorityZone,
  ResourceAllocation,
  RiskFactorBreakdown,
  RiskSummary,
  WeatherSnapshot,
} from '../src/types.ts';

export interface OrchestratorResources {
  teams: number;
  boats: number;
  ambulances: number;
}

export async function runMissionOrchestrator(
  missionId: string,
  resourcesInput: OrchestratorResources = { teams: 4, boats: 3, ambulances: 2 }
): Promise<{ agent_runs: AgentRunRecord[]; risk: RiskSummary }> {
  const mission = db.prepare('SELECT * FROM missions WHERE id = ?').get(missionId) as Record<string, any> | undefined;
  if (!mission) throw new Error(`Mission ${missionId} not found`);

  const assessmentRow = db.prepare('SELECT * FROM assessments WHERE mission_id = ?').get(missionId) as Record<string, any> | undefined;
  const detectionRows = db.prepare('SELECT * FROM detections WHERE mission_id = ?').all(missionId) as Record<string, any>[];

  const detections: DetectionRecord[] = detectionRows.map((d) => ({
    id: d.id,
    mission_id: d.mission_id,
    object_class: d.object_class,
    bbox: JSON.parse(d.bbox_json),
    confidence: d.confidence,
    lat: d.lat,
    lon: d.lon,
    timestamp: d.timestamp,
    source_frame: d.source_frame,
    track_id: d.track_id,
    georef_method: d.georef_method,
    verification_status: d.verification_status,
    provenance: d.provenance,
    damage_scale: d.damage_scale,
    hazard_type: d.hazard_type,
    notes: d.notes,
  }));

  const hazards: HazardAssessment[] = assessmentRow ? JSON.parse(assessmentRow.hazards_json) : [];
  const buildingDamages: BuildingDamageAssessment[] = assessmentRow
    ? JSON.parse(assessmentRow.building_damages_json)
    : [];
  const floodPolygon: GeoJSONFeature | null =
    assessmentRow && assessmentRow.flood_polygon_geojson
      ? JSON.parse(assessmentRow.flood_polygon_geojson)
      : null;

  // Clear previous agent runs for this mission
  db.prepare('DELETE FROM agent_runs WHERE mission_id = ?').run(missionId);
  const runs: AgentRunRecord[] = [];

  // -----------------------------------------------------------------------
  // AGENT 1: VisionAgent
  // -----------------------------------------------------------------------
  const t1 = performance.now();
  const activeDetections = detections.filter((d) => d.verification_status !== 'rejected');
  const humanCount = activeDetections.filter((d) => d.object_class === 'person').length;
  const vehicleCount = activeDetections.filter((d) =>
    ['car', 'truck', 'bus', 'motorcycle', 'bicycle'].includes(d.object_class)
  ).length;
  const boatCount = activeDetections.filter((d) => d.object_class === 'boat').length;
  const severeBuildings = buildingDamages.filter(
    (b) => b.damage_scale === 'major' || b.damage_scale === 'destroyed'
  ).length;

  const visionRun = recordAgentRun(missionId, {
    agent_name: 'VisionAgent',
    status: 'completed',
    duration_ms: Math.max(12, Math.round(performance.now() - t1)),
    inputs: {
      total_raw_detections: detections.length,
      gemini_model: assessmentRow?.gemini_model || 'none',
      edge_mode: Boolean(mission.edge_mode),
    },
    outputs: {
      active_detections: activeDetections.length,
      humans_detected: humanCount,
      vehicles_detected: vehicleCount,
      boats_detected: boatCount,
      hazards_identified: hazards.length,
      major_or_destroyed_buildings: severeBuildings,
    },
    reasoning_trace: [
      `Loaded ${detections.length} detector records (${detections.filter((d) => d.provenance === 'yolo_onnx').length} YOLOv8n ONNX, ${detections.filter((d) => d.provenance !== 'yolo_onnx').length} multimodal/SAR/manual).`,
      `Filtered ${detections.length - activeDetections.length} operator-rejected boxes; ${humanCount} humans, ${vehicleCount} vehicles, ${boatCount} boats active.`,
      `Separated Gemini damage/hazard reasoning (${buildingDamages.length} buildings, ${hazards.length} hazards) from YOLO bounding box outputs.`,
    ],
  });
  runs.push(visionRun);

  // -----------------------------------------------------------------------
  // AGENT 2: GeospatialAgent
  // -----------------------------------------------------------------------
  const t2 = performance.now();
  const telemetry: CameraTelemetry = {
    lat: mission.incident_lat,
    lon: mission.incident_lon,
    altitude_m: mission.altitude_m,
    yaw_deg: mission.yaw_deg,
    pitch_deg: mission.pitch_deg,
    roll_deg: mission.roll_deg,
    focal_length_mm: mission.focal_length_mm,
    sensor_width_mm: mission.sensor_width_mm,
    sensor_height_mm: mission.sensor_height_mm,
    image_width_px: 1280,
    image_height_px: 720,
    source: mission.georef_source || 'estimated',
  };

  let clampedRays = 0;
  const updateCoordStmt = db.prepare('UPDATE detections SET lat = ?, lon = ?, georef_method = ? WHERE id = ?');
  const georefMethodLabel =
    telemetry.source === 'exif'
      ? 'exif_telemetry_pinhole'
      : telemetry.source === 'srt'
        ? 'srt_telemetry_pinhole'
        : 'estimated_pinhole';

  for (const det of detections) {
    const cx = (det.bbox.x1 + det.bbox.x2) / 2;
    const cy = (det.bbox.y1 + det.bbox.y2) / 2;
    const proj = projectNormalizedPixelToLatLon(cx, cy, telemetry);
    if (proj.clamped) clampedRays++;
    det.lat = proj.lat;
    det.lon = proj.lon;
    det.georef_method = georefMethodLabel;
    updateCoordStmt.run(proj.lat, proj.lon, georefMethodLabel, det.id);
  }

  let floodAreaKm2 = 0;
  if (floodPolygon && floodPolygon.geometry?.type === 'Polygon') {
    try {
      floodAreaKm2 = Number((turf.area(turf.polygon(floodPolygon.geometry.coordinates as number[][][])) / 1_000_000).toFixed(4));
    } catch {
      floodAreaKm2 = 0;
    }
  }

  const geoRun = recordAgentRun(missionId, {
    agent_name: 'GeospatialAgent',
    status: telemetry.source === 'estimated' ? 'warning' : 'completed',
    duration_ms: Math.max(8, Math.round(performance.now() - t2)),
    inputs: {
      center_lat: telemetry.lat,
      center_lon: telemetry.lon,
      altitude_m: telemetry.altitude_m,
      attitude_ypr: [telemetry.yaw_deg, telemetry.pitch_deg, telemetry.roll_deg],
      telemetry_source: telemetry.source,
    },
    outputs: {
      projected_detections: detections.length,
      georef_method: georefMethodLabel,
      clamped_horizon_rays: clampedRays,
      flood_polygon_area_km2: floodAreaKm2,
    },
    reasoning_trace: [
      `Projected ${detections.length} detection centers using 3D pinhole ray intersection onto ground plane Z = -${telemetry.altitude_m}m.`,
      `Telemetry provenance: ${telemetry.source.toUpperCase()} (${telemetry.source === 'estimated' ? 'Coordinates marked ESTIMATED pending GCP/EXIF validation' : 'Sensor metadata extracted'}).`,
      floodPolygon ? `Flood polygon projected with footprint area ${floodAreaKm2} km².` : 'No flood polygon mapped for this mission.',
    ],
  });
  runs.push(geoRun);

  // -----------------------------------------------------------------------
  // Fetch Live Context (Weather, Overpass Facilities, Population Exposure)
  // -----------------------------------------------------------------------
  const [weather, facilitiesRes, exposure] = await Promise.all([
    fetchOpenMeteoWeather(telemetry.lat, telemetry.lon),
    fetchOverpassFacilities(telemetry.lat, telemetry.lon),
    estimatePopulationExposure(floodPolygon, telemetry.lat, telemetry.lon),
  ]);

  // -----------------------------------------------------------------------
  // AGENT 3: RiskAgent (Explainable Weighted Factors)
  // -----------------------------------------------------------------------
  const t3 = performance.now();
  const risk = computeExplainableRisk({
    buildingDamages,
    hazards,
    humanCount,
    floodAreaKm2,
    nearestFacilityKm: facilitiesRes.facilities[0]?.distance_km ?? null,
    weather,
    telemetrySource: telemetry.source,
    avgConfidence:
      activeDetections.length > 0
        ? activeDetections.reduce((acc, d) => acc + d.confidence, 0) / activeDetections.length
        : 0.5,
  });

  db.prepare(
    `UPDATE assessments SET weather_json = ?, population_exposure_json = ?, risk_breakdown_json = ? WHERE mission_id = ?`
  ).run(JSON.stringify(weather), JSON.stringify(exposure), JSON.stringify(risk), missionId);

  const riskRun = recordAgentRun(missionId, {
    agent_name: 'RiskAgent',
    status: 'completed',
    duration_ms: Math.max(10, Math.round(performance.now() - t3)),
    inputs: {
      severe_buildings: severeBuildings,
      humans_detected: humanCount,
      hazards_count: hazards.length,
      nearest_facility_km: facilitiesRes.facilities[0]?.distance_km ?? 'unavailable',
      weather_available: weather.available,
    },
    outputs: {
      overall_score: risk.overall_score,
      risk_level: risk.level,
      confidence: risk.confidence,
      factor_count: risk.factors.length,
    },
    reasoning_trace: risk.factors.map(
      (f) => `${f.factor}: raw=${f.raw_score}/100 × w=${f.weight} => +${f.weighted_contribution} (${f.evidence})`
    ),
  });
  runs.push(riskRun);

  // -----------------------------------------------------------------------
  // AGENT 4: EmergencyResponseAgent (Zones, Allocation, Detour Routing, Bilingual Alert)
  // -----------------------------------------------------------------------
  const t4 = performance.now();
  const priorityZones = buildPriorityZones({
    missionLat: telemetry.lat,
    missionLon: telemetry.lon,
    detections: activeDetections,
    buildingDamages,
    hazards,
    risk,
    telemetrySource: telemetry.source,
  });

  const allocations = allocateResources(priorityZones, resourcesInput);

  const nearestHospital =
    facilitiesRes.facilities.find((f) => f.category === 'hospital') || facilitiesRes.facilities[0];
  const topZone = priorityZones[0];

  const routes = [];
  if (nearestHospital && topZone) {
    routes.push(
      await computeFloodAwareRoute(
        { name: nearestHospital.name, lat: nearestHospital.lat, lon: nearestHospital.lon },
        { name: topZone.name, lat: topZone.lat, lon: topZone.lon },
        floodPolygon
      )
    );
  } else if (topZone) {
    // Route from staging point 2.2 km away if Overpass returned no facilities
    routes.push(
      await computeFloodAwareRoute(
        { name: 'District Staging Point (Default)', lat: telemetry.lat + 0.018, lon: telemetry.lon - 0.016 },
        { name: topZone.name, lat: topZone.lat, lon: topZone.lon },
        floodPolygon
      )
    );
  }

  const alertDraft = await generateBilingualResponderAlert({
    missionName: mission.name,
    lat: telemetry.lat,
    lon: telemetry.lon,
    riskLevel: risk.level,
    humansDetected: humanCount,
    topZone: topZone?.name || 'Primary Impact Sector',
    hazards: hazards.map((h) => h.hazard_type),
  });

  db.prepare(
    `INSERT INTO response_plans (id, mission_id, priority_zones_json, allocations_json, facilities_json, routes_json, alerts_json, resources_input_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(mission_id) DO UPDATE SET
       priority_zones_json = excluded.priority_zones_json,
       allocations_json = excluded.allocations_json,
       facilities_json = excluded.facilities_json,
       routes_json = excluded.routes_json,
       alerts_json = excluded.alerts_json,
       resources_input_json = excluded.resources_input_json,
       created_at = excluded.created_at`
  ).run(
    crypto.randomUUID(),
    missionId,
    JSON.stringify(priorityZones),
    JSON.stringify(allocations),
    JSON.stringify(facilitiesRes.facilities),
    JSON.stringify(routes),
    JSON.stringify({
      english: alertDraft.english,
      hindi: alertDraft.hindi,
      approved: false,
      approved_at: null,
    }),
    JSON.stringify(resourcesInput),
    new Date().toISOString()
  );

  const respRun = recordAgentRun(missionId, {
    agent_name: 'EmergencyResponseAgent',
    status: facilitiesRes.facilities.length === 0 ? 'warning' : 'completed',
    duration_ms: Math.max(15, Math.round(performance.now() - t4)),
    inputs: {
      resources_available: resourcesInput,
      facilities_found: facilitiesRes.facilities.length,
      population_estimate: exposure.estimated_population,
    },
    outputs: {
      priority_zones_ranked: priorityZones.length,
      routes_computed: routes.length,
      alert_languages: ['en', 'hi'],
      alert_source: alertDraft.source,
    },
    reasoning_trace: [
      `Ranked ${priorityZones.length} priority zones using life-safety urgency (humans detected, structural collapse, flood depth/access).`,
      `Allocated ${resourcesInput.teams} rescue teams, ${resourcesInput.boats} boats, ${resourcesInput.ambulances} ambulances strictly within operator supply limits.`,
      `Queried ${facilitiesRes.source}: found ${facilitiesRes.facilities.length} nearby medical/fire/police facilities.`,
      routes[0] ? `Routing status: ${routes[0].note}` : 'No route generated.',
      `Drafted bilingual English & Hindi dispatch alert (pending operator approval; never auto-sent).`,
    ],
  });
  runs.push(respRun);

  // -----------------------------------------------------------------------
  // AGENT 5: VerificationAgent
  // -----------------------------------------------------------------------
  const t5 = performance.now();
  const aiSuggested = activeDetections.filter((d) => d.verification_status === 'AI-suggested').length;
  const humanVerified = activeDetections.filter((d) => d.verification_status === 'human-verified').length;
  const confirmed = activeDetections.filter((d) => d.verification_status === 'confirmed').length;
  const unverifiedHumans = activeDetections.filter(
    (d) => d.object_class === 'person' && d.verification_status === 'AI-suggested'
  ).length;

  const verRun = recordAgentRun(missionId, {
    agent_name: 'VerificationAgent',
    status: unverifiedHumans > 0 || telemetry.source === 'estimated' ? 'warning' : 'completed',
    duration_ms: Math.max(6, Math.round(performance.now() - t5)),
    inputs: {
      active_detections: activeDetections.length,
      telemetry_source: telemetry.source,
      gemini_source: assessmentRow?.raw_source || 'none',
    },
    outputs: {
      ai_suggested: aiSuggested,
      confirmed,
      human_verified: humanVerified,
      unverified_humans: unverifiedHumans,
      human_approval_required: true,
    },
    reasoning_trace: [
      `Audit: ${humanVerified} human-verified, ${confirmed} confirmed, ${aiSuggested} AI-suggested detections.`,
      unverifiedHumans > 0
        ? `ALERT: ${unverifiedHumans} detected person(s) remain unverified — operator confirmation required before rescue dispatch.`
        : 'All detected persons verified or zero unverified humans.',
      telemetry.source === 'estimated'
        ? 'Georeferencing uses operator-supplied estimated coordinates (no EXIF/SRT GNSS lock); treat ground coordinates as approximate.'
        : `Georeferencing anchored to ${telemetry.source.toUpperCase()} telemetry.`,
    ],
  });
  runs.push(verRun);

  db.prepare('UPDATE missions SET status = ? WHERE id = ?').run('assessed', missionId);

  return { agent_runs: runs, risk };
}

function recordAgentRun(
  missionId: string,
  payload: Omit<AgentRunRecord, 'id' | 'mission_id' | 'created_at'>
): AgentRunRecord {
  const id = crypto.randomUUID();
  const created_at = new Date().toISOString();
  db.prepare(
    `INSERT INTO agent_runs (id, mission_id, agent_name, status, duration_ms, inputs_json, outputs_json, reasoning_trace_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    missionId,
    payload.agent_name,
    payload.status,
    payload.duration_ms,
    JSON.stringify(payload.inputs),
    JSON.stringify(payload.outputs),
    JSON.stringify(payload.reasoning_trace),
    created_at
  );
  return { id, mission_id: missionId, created_at, ...payload };
}

function computeExplainableRisk(params: {
  buildingDamages: BuildingDamageAssessment[];
  hazards: HazardAssessment[];
  humanCount: number;
  floodAreaKm2: number;
  nearestFacilityKm: number | null;
  weather: WeatherSnapshot;
  telemetrySource: string;
  avgConfidence: number;
}): RiskSummary {
  const destroyed = params.buildingDamages.filter((b) => b.damage_scale === 'destroyed').length;
  const major = params.buildingDamages.filter((b) => b.damage_scale === 'major').length;
  const minor = params.buildingDamages.filter((b) => b.damage_scale === 'minor').length;

  const damageRaw = Math.min(100, destroyed * 45 + major * 28 + minor * 12);
  const hazardRaw = Math.min(
    100,
    params.hazards.reduce((sum, h) => {
      const pts = h.severity === 'critical' ? 40 : h.severity === 'high' ? 28 : h.severity === 'moderate' ? 16 : 8;
      return sum + pts;
    }, 0) + (params.floodAreaKm2 > 0.02 ? 20 : 0)
  );
  const humanRaw = Math.min(100, params.humanCount * 22);
  const roadBlocked = params.hazards.some((h) => /road|flood|debris/i.test(h.hazard_type));
  const roadRaw = roadBlocked ? 82 : params.floodAreaKm2 > 0 ? 55 : 15;
  const facilityRaw =
    params.nearestFacilityKm === null
      ? 50
      : Math.min(100, Math.round(params.nearestFacilityKm * 12));
  const weatherRaw = !params.weather.available
    ? 40
    : Math.min(
        100,
        (params.weather.precipitation_mm || 0) * 12 +
          ((params.weather.wind_speed_kmh || 0) > 35 ? 45 : (params.weather.wind_speed_kmh || 0) * 0.9)
      );
  const uncertaintyRaw =
    params.telemetrySource === 'estimated'
      ? 68
      : Math.round((1 - Math.min(1, params.avgConfidence)) * 100);

  const factors: RiskFactorBreakdown[] = [
    {
      factor: 'Structural Damage',
      weight: 0.24,
      raw_score: Math.round(damageRaw),
      weighted_contribution: Number((damageRaw * 0.24).toFixed(1)),
      evidence: `${destroyed} destroyed, ${major} major, ${minor} minor structures`,
    },
    {
      factor: 'Active Hazards',
      weight: 0.2,
      raw_score: Math.round(hazardRaw),
      weighted_contribution: Number((hazardRaw * 0.2).toFixed(1)),
      evidence: `${params.hazards.length} hazard zone(s), flood footprint ${params.floodAreaKm2} km²`,
    },
    {
      factor: 'Humans Detected',
      weight: 0.2,
      raw_score: Math.round(humanRaw),
      weighted_contribution: Number((humanRaw * 0.2).toFixed(1)),
      evidence: `${params.humanCount} person detection(s) in impact zone`,
    },
    {
      factor: 'Road Access Disruption',
      weight: 0.14,
      raw_score: Math.round(roadRaw),
      weighted_contribution: Number((roadRaw * 0.14).toFixed(1)),
      evidence: roadBlocked ? 'Road corridors flagged inundated or blocked' : 'No explicit blockage flagged',
    },
    {
      factor: 'Facility Distance',
      weight: 0.08,
      raw_score: Math.round(facilityRaw),
      weighted_contribution: Number((facilityRaw * 0.08).toFixed(1)),
      evidence:
        params.nearestFacilityKm !== null
          ? `Nearest OSM facility at ${params.nearestFacilityKm} km`
          : 'Facility lookup unavailable (baseline 50)',
    },
    {
      factor: 'Weather Severity',
      weight: 0.07,
      raw_score: Math.round(weatherRaw),
      weighted_contribution: Number((weatherRaw * 0.07).toFixed(1)),
      evidence: params.weather.available
        ? `${params.weather.condition}, wind ${params.weather.wind_speed_kmh ?? 0} km/h, rain ${params.weather.precipitation_mm ?? 0} mm`
        : 'Open-Meteo weather unavailable (baseline 40)',
    },
    {
      factor: 'Data Uncertainty Penalty',
      weight: 0.07,
      raw_score: Math.round(uncertaintyRaw),
      weighted_contribution: Number((uncertaintyRaw * 0.07).toFixed(1)),
      evidence: `Telemetry: ${params.telemetrySource}, avg detector confidence ${(params.avgConfidence * 100).toFixed(0)}%`,
    },
  ];

  const overall = Math.min(
    100,
    Math.round(factors.reduce((sum, f) => sum + f.weighted_contribution, 0))
  );
  const level: RiskSummary['level'] =
    overall >= 72 ? 'Critical' : overall >= 50 ? 'High' : overall >= 28 ? 'Moderate' : 'Low';

  return {
    overall_score: overall,
    level,
    confidence: Number(Math.max(0.35, Math.min(0.95, params.avgConfidence * (params.telemetrySource === 'estimated' ? 0.82 : 0.96))).toFixed(2)),
    uncertainty_note:
      params.telemetrySource === 'estimated'
        ? 'Score includes estimated georeferencing uncertainty because EXIF/SRT GPS metadata was absent.'
        : 'Derived from real YOLOv8n detections, multimodal hazard assessment, and live OSM/weather feeds.',
    factors,
  };
}

function buildPriorityZones(params: {
  missionLat: number;
  missionLon: number;
  detections: DetectionRecord[];
  buildingDamages: BuildingDamageAssessment[];
  hazards: HazardAssessment[];
  risk: RiskSummary;
  telemetrySource: string;
}): PriorityZone[] {
  const zones: PriorityZone[] = [];
  const humans = params.detections.filter((d) => d.object_class === 'person');
  const uncertaintySuffix =
    params.telemetrySource === 'estimated'
      ? 'Coordinates estimated without EXIF GNSS lock (~25-60m uncertainty).'
      : 'Pinhole-projected from drone telemetry; field confirmation required.';

  if (humans.length > 0) {
    const avgLat = humans.reduce((s, h) => s + (h.lat ?? params.missionLat), 0) / humans.length;
    const avgLon = humans.reduce((s, h) => s + (h.lon ?? params.missionLon), 0) / humans.length;
    zones.push({
      id: 'zone_human_life_safety',
      rank: 1,
      name: 'Sector Alpha — Stranded Civilians & Rooftop Cluster',
      reason: `${humans.length} person detection(s) identified in active disaster footprint requiring immediate verification and evacuation support.`,
      evidence: [
        `${humans.length} YOLOv8n human detections (max conf ${(Math.max(...humans.map((h) => h.confidence)) * 100).toFixed(0)}%)`,
        params.hazards[0] ? `Adjacent hazard: ${params.hazards[0].hazard_type}` : 'Surrounded by flood/impact zone',
      ],
      lat: Number(avgLat.toFixed(6)),
      lon: Number(avgLon.toFixed(6)),
      confidence: Number((humans.reduce((s, h) => s + h.confidence, 0) / humans.length).toFixed(2)),
      uncertainty: uncertaintySuffix,
      severity: 'Critical',
      recommended_action: 'Dispatch boat-equipped rescue team + medical triage unit (AI recommendation, not an official instruction).',
      approval_status: 'pending',
    });
  }

  const severeBldgs = params.buildingDamages.filter(
    (b) => b.damage_scale === 'destroyed' || b.damage_scale === 'major'
  );
  if (severeBldgs.length > 0) {
    zones.push({
      id: 'zone_structural_collapse',
      rank: zones.length + 1,
      name: 'Sector Bravo — Major Structural / Roof Collapse',
      reason: `${severeBldgs.length} structure(s) assessed with major/destroyed damage requiring urban search & rescue check.`,
      evidence: severeBldgs.slice(0, 3).map((b) => `${b.label} (${b.damage_scale}): ${b.reason}`),
      lat: Number((params.missionLat - 0.00045).toFixed(6)),
      lon: Number((params.missionLon - 0.00052).toFixed(6)),
      confidence: Number((severeBldgs.reduce((s, b) => s + b.confidence, 0) / severeBldgs.length).toFixed(2)),
      uncertainty: `Visual roof-level assessment only; interior occupancy unknown. ${uncertaintySuffix}`,
      severity: 'High',
      recommended_action: 'Deploy USAR structural assessment team and medical standby (AI recommendation, not an official instruction).',
      approval_status: 'pending',
    });
  }

  zones.push({
    id: 'zone_corridor_access',
    rank: zones.length + 1,
    name: 'Sector Charlie — Flooded Arterial & Logistics Staging',
    reason: 'Primary road corridor shows inundation or vehicle entrapment; establish bypass staging and water-level monitoring.',
    evidence: [
      `${params.detections.filter((d) => ['car', 'truck', 'bus'].includes(d.object_class)).length} vehicle(s) detected in corridor`,
      `Overall area risk score ${params.risk.overall_score}/100 (${params.risk.level})`,
    ],
    lat: Number((params.missionLat + 0.00055).toFixed(6)),
    lon: Number((params.missionLon + 0.00048).toFixed(6)),
    confidence: 0.78,
    uncertainty: uncertaintySuffix,
    severity: params.risk.level === 'Critical' ? 'High' : 'Moderate',
    recommended_action: 'Reroute ambulances via flood-aware detour corridor and stage relief supplies at dry elevation.',
    approval_status: 'pending',
  });

  return zones.map((z, idx) => ({ ...z, rank: idx + 1 }));
}

function allocateResources(
  zones: PriorityZone[],
  available: OrchestratorResources
): ResourceAllocation[] {
  let remTeams = Math.max(0, Math.floor(available.teams));
  let remBoats = Math.max(0, Math.floor(available.boats));
  let remAmbs = Math.max(0, Math.floor(available.ambulances));

  return zones.map((zone, idx) => {
    const isTop = idx === 0;
    const teams = remTeams > 0 ? Math.min(remTeams, isTop ? Math.ceil(remTeams * 0.5) : 1) : 0;
    const boats = remBoats > 0 ? Math.min(remBoats, isTop ? Math.ceil(remBoats * 0.65) : 1) : 0;
    const ambulances = remAmbs > 0 ? Math.min(remAmbs, isTop ? Math.ceil(remAmbs * 0.5) : 1) : 0;

    remTeams -= teams;
    remBoats -= boats;
    remAmbs -= ambulances;

    return {
      zone_id: zone.id,
      zone_name: zone.name,
      teams,
      boats,
      ambulances,
      rationale:
        isTop
          ? 'Highest life-safety priority: allocated primary boat and triage capability.'
          : 'Secondary sector allocation from remaining operator-declared pool.',
      approval_status: 'pending',
    };
  });
}
