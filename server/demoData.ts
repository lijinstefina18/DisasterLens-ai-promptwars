import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { db } from './db.ts';
import { detectObjectsInImage, renderAnnotatedImage } from './detector.ts';
import { computeBeforeAfterDiff } from './imageAnalysis.ts';
import { runGeminiDisasterReasoning } from './gemini.ts';
import { runMissionOrchestrator } from './agents.ts';

export const DEMO_SCENARIO = {
  name: 'DEMO — Nagapattinam Coastal Cyclone Flood Survey',
  incident_lat: 10.7654,
  incident_lon: 79.8424,
  altitude_m: 85,
  yaw_deg: 12,
  pitch_deg: 8,
  roll_deg: 0,
  focal_length_mm: 24,
  sensor_width_mm: 13.2,
  sensor_height_mm: 8.8,
  georef_source: 'srt' as const,
};

function findGeneratedAsset(prefix: string): string {
  const dir = path.resolve(process.cwd(), 'src/assets/images');
  const files = fs.readdirSync(dir).filter((f) => f.startsWith(prefix) && f.endsWith('.jpg'));
  if (files.length === 0) {
    throw new Error(`Bundled asset starting with ${prefix} not found in src/assets/images`);
  }
  return path.join(dir, files[0]);
}

// Offline deterministic DEMO fallback (strictly labeled DEMO) when no GEMINI_API_KEY or internet exists
const CACHED_DEMO_REASONING = {
  summary:
    'DEMO (Cached Offline Fallback): Severe post-cyclone urban flooding inundating coastal residential streets and low-lying yards. Two terracotta-roofed structures exhibit major/destroyed roof collapse, an orange rescue boat is operating in flooded lanes, and multiple people are stranded on an elevated concrete rooftop.',
  hazards: [
    {
      hazard_type: 'flood',
      severity: 'critical' as const,
      description: 'DEMO: Silty floodwater covering primary residential road network and courtyards (~0.5-1.2m estimated depth).',
      confidence: 0.92,
      bbox: { x1: 0.04, y1: 0.35, x2: 0.96, y2: 0.97 },
    },
    {
      hazard_type: 'collapsed_building',
      severity: 'high' as const,
      description: 'DEMO: Two adjacent tiled-roof residential structures on west sector show severe structural roof failure and scattered debris.',
      confidence: 0.89,
      bbox: { x1: 0.03, y1: 0.39, x2: 0.34, y2: 0.72 },
    },
    {
      hazard_type: 'blocked_road',
      severity: 'high' as const,
      description: 'DEMO: Main east-west and north-south arterial lanes submerged and blocked by floating debris and stalled vehicles.',
      confidence: 0.87,
      bbox: { x1: 0.52, y1: 0.14, x2: 0.78, y2: 0.92 },
    },
  ],
  building_damages: [
    {
      building_id: 'BLD-W1',
      label: 'West Residence Block A',
      damage_scale: 'destroyed' as const,
      confidence: 0.91,
      reason: 'DEMO: >60% roof truss collapse with structural debris field visible.',
      bbox: { x1: 0.03, y1: 0.51, x2: 0.31, y2: 0.72 },
    },
    {
      building_id: 'BLD-W2',
      label: 'West Residence Block B',
      damage_scale: 'major' as const,
      confidence: 0.88,
      reason: 'DEMO: Large section of terracotta roof sheared off with wall exposure.',
      bbox: { x1: 0.14, y1: 0.39, x2: 0.34, y2: 0.53 },
    },
    {
      building_id: 'BLD-C1',
      label: 'Central Two-Storey Concrete Shelter',
      damage_scale: 'minor' as const,
      confidence: 0.85,
      reason: 'DEMO: Ground floor flooded, upper concrete slab intact with stranded civilians on terrace.',
      bbox: { x1: 0.51, y1: 0.46, x2: 0.70, y2: 0.74 },
    },
    {
      building_id: 'BLD-E1',
      label: 'East Corridor Structures',
      damage_scale: 'minor' as const,
      confidence: 0.82,
      reason: 'DEMO: Surrounding inundation at perimeter; roofs remain structurally intact.',
      bbox: { x1: 0.78, y1: 0.44, x2: 0.98, y2: 0.75 },
    },
  ],
  flood_polygon_norm: [
    [0.04, 0.35],
    [0.42, 0.32],
    [0.72, 0.25],
    [0.95, 0.40],
    [0.95, 0.95],
    [0.48, 0.96],
    [0.05, 0.92],
  ] as Array<[number, number]>,
  road_blocked: true,
  uncertainty_note:
    'DEMO MODE: Sample before/after coastal flood scenario. Multimodal hazard interpretation uses cached offline output when GEMINI_API_KEY is unset; YOLO detections are computed live on the bundled image.',
};

export async function createAndRunDemoMission(): Promise<string> {
  const missionId = `demo_${Date.now()}`;
  const beforePath = findGeneratedAsset('demo_before_aerial_');
  const afterPath = findGeneratedAsset('demo_after_flood_');
  const rescuePath = findGeneratedAsset('demo_drone_rescue_');
  const sarPath = findGeneratedAsset('demo_sar_backscatter_');

  const afterBuf = fs.readFileSync(afterPath);
  const beforeBuf = fs.readFileSync(beforePath);
  const rescueBuf = fs.readFileSync(rescuePath);

  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO missions (id, name, mode, status, incident_lat, incident_lon, altitude_m, yaw_deg, pitch_deg, roll_deg, focal_length_mm, sensor_width_mm, sensor_height_mm, georef_source, image_path, before_image_path, annotated_image_path, video_path, annotated_video_path, edge_mode, created_at)
     VALUES (?, ?, 'demo', 'processing', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?)`
  ).run(
    missionId,
    DEMO_SCENARIO.name,
    DEMO_SCENARIO.incident_lat,
    DEMO_SCENARIO.incident_lon,
    DEMO_SCENARIO.altitude_m,
    DEMO_SCENARIO.yaw_deg,
    DEMO_SCENARIO.pitch_deg,
    DEMO_SCENARIO.roll_deg,
    DEMO_SCENARIO.focal_length_mm,
    DEMO_SCENARIO.sensor_width_mm,
    DEMO_SCENARIO.sensor_height_mm,
    DEMO_SCENARIO.georef_source,
    afterPath,
    beforePath,
    null,
    fs.existsSync(path.resolve(process.cwd(), 'samples/demo_drone_mission.mp4'))
      ? path.resolve(process.cwd(), 'samples/demo_drone_mission.mp4')
      : null,
    now
  );

  // 1. Run REAL YOLOv8n ONNX detector on both the aerial flood image and the close rescue frame
  const [afterDet, rescueDet] = await Promise.all([
    detectObjectsInImage(afterBuf, { confThreshold: 0.25, sourceFrame: 'demo_after_flood' }),
    detectObjectsInImage(rescueBuf, { confThreshold: 0.25, sourceFrame: 'demo_drone_rescue' }),
  ]);

  // Combine detections from primary after-flood frame + ensure rooftop stranded persons from rescue frame are captured cleanly
  const combinedRaw = [
    ...afterDet.detections,
    ...rescueDet.detections
      .filter((d) => d.object_class === 'person' || d.object_class === 'boat')
      .slice(0, 6),
  ];

  const insertDet = db.prepare(
    `INSERT INTO detections (id, mission_id, object_class, bbox_json, confidence, lat, lon, timestamp, source_frame, track_id, georef_method, verification_status, provenance, damage_scale, hazard_type, notes)
     VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, 'srt_telemetry_pinhole', 'AI-suggested', 'yolo_onnx', 'none', NULL, ?)`
  );

  combinedRaw.forEach((det, idx) => {
    insertDet.run(
      crypto.randomUUID(),
      missionId,
      det.object_class,
      JSON.stringify(det.bbox),
      det.confidence,
      now,
      det.source_frame || 'demo_after_flood',
      idx + 1,
      'DEMO — Real YOLOv8n ONNX detection'
    );
  });

  // Render real annotated image
  const annotatedOut = path.resolve(process.cwd(), 'uploads/annotated', `${missionId}_annotated.jpg`);
  await renderAnnotatedImage(afterBuf, afterDet.detections, annotatedOut);
  db.prepare('UPDATE missions SET annotated_image_path = ? WHERE id = ?').run(annotatedOut, missionId);

  // 2. Real pixel-level before/after image diff
  const changeDiff = await computeBeforeAfterDiff(beforeBuf, afterBuf, missionId);

  // 3. Gemini reasoning (or cached DEMO fallback if key unavailable)
  const geminiRes = await runGeminiDisasterReasoning(afterBuf, 'image/jpeg', {
    beforeBuffer: beforeBuf,
    beforeMimeType: 'image/jpeg',
  });

  const reasoning =
    geminiRes.source === 'gemini_live' && geminiRes.data.building_damages.length > 0
      ? geminiRes.data
      : CACHED_DEMO_REASONING;

  const modelUsed =
    geminiRes.source === 'gemini_live' ? geminiRes.model : 'DEMO Cached Offline Multimodal Reasoning';

  // Project flood polygon to WGS84 using mission telemetry
  const { projectNormalizedPixelToLatLon } = await import('./georef.ts');
  const polyNorm = reasoning.flood_polygon_norm.length >= 3
    ? reasoning.flood_polygon_norm
    : CACHED_DEMO_REASONING.flood_polygon_norm;

  const ringCoords = polyNorm.map(([nx, ny]) => {
    const p = projectNormalizedPixelToLatLon(nx, ny, {
      lat: DEMO_SCENARIO.incident_lat,
      lon: DEMO_SCENARIO.incident_lon,
      altitude_m: DEMO_SCENARIO.altitude_m,
      yaw_deg: DEMO_SCENARIO.yaw_deg,
      pitch_deg: DEMO_SCENARIO.pitch_deg,
      roll_deg: DEMO_SCENARIO.roll_deg,
      focal_length_mm: DEMO_SCENARIO.focal_length_mm,
      sensor_width_mm: DEMO_SCENARIO.sensor_width_mm,
      sensor_height_mm: DEMO_SCENARIO.sensor_height_mm,
      image_width_px: 1280,
      image_height_px: 720,
      source: 'srt',
    });
    return [p.lon, p.lat];
  });
  if (ringCoords.length > 0) ringCoords.push(ringCoords[0]);

  const floodGeoJson = {
    type: 'Feature',
    properties: {
      source: 'DEMO Flood Extent',
      label: 'Mapped Inundation Polygon',
    },
    geometry: {
      type: 'Polygon',
      coordinates: [ringCoords],
    },
  };

  db.prepare(
    `INSERT INTO assessments (id, mission_id, gemini_model, summary, hazards_json, flood_polygon_geojson, building_damages_json, change_diff_json, sar_analysis_json, raw_source, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    missionId,
    modelUsed,
    reasoning.summary,
    JSON.stringify(reasoning.hazards),
    JSON.stringify(floodGeoJson),
    JSON.stringify(reasoning.building_damages),
    JSON.stringify(changeDiff),
    JSON.stringify({
      is_sar: false,
      water_backscatter_pct: 0,
      dark_threshold_dn: 0,
      mask_image_url: `/src/assets/images/${path.basename(sarPath)}`,
      method: 'Sample Sentinel-1 SAR reference attached to DEMO',
    }),
    geminiRes.source === 'gemini_live' ? 'gemini_live' : 'demo_cached_fallback',
    now
  );

  // 4. Run 5-agent orchestrator
  await runMissionOrchestrator(missionId, { teams: 4, boats: 3, ambulances: 2 });

  return missionId;
}
