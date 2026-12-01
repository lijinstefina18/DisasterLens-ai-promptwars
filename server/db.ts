import Database from 'better-sqlite3';
import path from 'path';

const DB_PATH = path.resolve(process.cwd(), 'disasterlens.db');

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS missions (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'live',
    status TEXT NOT NULL DEFAULT 'ready',
    incident_lat REAL NOT NULL,
    incident_lon REAL NOT NULL,
    altitude_m REAL NOT NULL DEFAULT 85,
    yaw_deg REAL NOT NULL DEFAULT 0,
    pitch_deg REAL NOT NULL DEFAULT 0,
    roll_deg REAL NOT NULL DEFAULT 0,
    focal_length_mm REAL NOT NULL DEFAULT 24,
    sensor_width_mm REAL NOT NULL DEFAULT 13.2,
    sensor_height_mm REAL NOT NULL DEFAULT 8.8,
    georef_source TEXT NOT NULL DEFAULT 'estimated',
    image_path TEXT,
    before_image_path TEXT,
    annotated_image_path TEXT,
    video_path TEXT,
    annotated_video_path TEXT,
    edge_mode INTEGER NOT NULL DEFAULT 0,
    video_stats_json TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS detections (
    id TEXT PRIMARY KEY,
    mission_id TEXT NOT NULL,
    object_class TEXT NOT NULL,
    bbox_json TEXT NOT NULL,
    confidence REAL NOT NULL,
    lat REAL,
    lon REAL,
    timestamp TEXT NOT NULL,
    source_frame TEXT NOT NULL,
    track_id INTEGER,
    georef_method TEXT NOT NULL,
    verification_status TEXT NOT NULL DEFAULT 'AI-suggested',
    provenance TEXT NOT NULL DEFAULT 'yolo_onnx',
    damage_scale TEXT NOT NULL DEFAULT 'none',
    hazard_type TEXT,
    notes TEXT,
    FOREIGN KEY (mission_id) REFERENCES missions(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS assessments (
    id TEXT PRIMARY KEY,
    mission_id TEXT NOT NULL UNIQUE,
    gemini_model TEXT NOT NULL,
    summary TEXT NOT NULL,
    hazards_json TEXT NOT NULL,
    flood_polygon_geojson TEXT,
    building_damages_json TEXT NOT NULL,
    change_diff_json TEXT,
    sar_analysis_json TEXT,
    weather_json TEXT,
    population_exposure_json TEXT,
    risk_breakdown_json TEXT,
    raw_source TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (mission_id) REFERENCES missions(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS agent_runs (
    id TEXT PRIMARY KEY,
    mission_id TEXT NOT NULL,
    agent_name TEXT NOT NULL,
    status TEXT NOT NULL,
    duration_ms INTEGER NOT NULL,
    inputs_json TEXT NOT NULL,
    outputs_json TEXT NOT NULL,
    reasoning_trace_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (mission_id) REFERENCES missions(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS response_plans (
    id TEXT PRIMARY KEY,
    mission_id TEXT NOT NULL UNIQUE,
    priority_zones_json TEXT NOT NULL,
    allocations_json TEXT NOT NULL,
    facilities_json TEXT NOT NULL,
    routes_json TEXT NOT NULL,
    alerts_json TEXT NOT NULL,
    resources_input_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (mission_id) REFERENCES missions(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS evaluation_runs (
    id TEXT PRIMARY KEY,
    edge_mode INTEGER NOT NULL,
    precision REAL NOT NULL,
    recall REAL NOT NULL,
    f1_score REAL NOT NULL,
    mean_pos_error_m REAL NOT NULL,
    target_pos_error_m REAL NOT NULL,
    fps REAL NOT NULL,
    latency_ms REAL NOT NULL,
    model_size_mb REAL NOT NULL,
    sample_count INTEGER NOT NULL,
    details_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`);

export function getMissionFull(missionId: string) {
  const mission = db.prepare('SELECT * FROM missions WHERE id = ?').get(missionId) as Record<string, any> | undefined;
  if (!mission) return null;

  const detectionsRows = db.prepare('SELECT * FROM detections WHERE mission_id = ? ORDER BY confidence DESC').all(missionId) as Record<string, any>[];
  const assessmentRow = db.prepare('SELECT * FROM assessments WHERE mission_id = ?').get(missionId) as Record<string, any> | undefined;
  const agentRows = db.prepare('SELECT * FROM agent_runs WHERE mission_id = ? ORDER BY rowid ASC').all(missionId) as Record<string, any>[];
  const planRow = db.prepare('SELECT * FROM response_plans WHERE mission_id = ?').get(missionId) as Record<string, any> | undefined;

  return {
    id: mission.id,
    name: mission.name,
    mode: mission.mode,
    status: mission.status,
    incident_lat: mission.incident_lat,
    incident_lon: mission.incident_lon,
    altitude_m: mission.altitude_m,
    yaw_deg: mission.yaw_deg,
    pitch_deg: mission.pitch_deg,
    roll_deg: mission.roll_deg,
    focal_length_mm: mission.focal_length_mm,
    sensor_width_mm: mission.sensor_width_mm,
    sensor_height_mm: mission.sensor_height_mm,
    georef_source: mission.georef_source,
    image_url: mission.image_path ? toPublicMediaUrl(mission.image_path) : null,
    before_image_url: mission.before_image_path ? toPublicMediaUrl(mission.before_image_path) : null,
    annotated_image_url: mission.annotated_image_path ? toPublicMediaUrl(mission.annotated_image_path) : null,
    video_url: mission.video_path ? toPublicMediaUrl(mission.video_path) : null,
    annotated_video_url: mission.annotated_video_path ? toPublicMediaUrl(mission.annotated_video_path) : null,
    edge_mode: Boolean(mission.edge_mode),
    video_stats: mission.video_stats_json ? JSON.parse(mission.video_stats_json) : null,
    created_at: mission.created_at,
    detections: detectionsRows.map((d) => ({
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
    })),
    assessment: assessmentRow
      ? {
          gemini_model: assessmentRow.gemini_model,
          summary: assessmentRow.summary,
          hazards: JSON.parse(assessmentRow.hazards_json),
          flood_polygon_geojson: assessmentRow.flood_polygon_geojson ? JSON.parse(assessmentRow.flood_polygon_geojson) : null,
          building_damages: JSON.parse(assessmentRow.building_damages_json),
          change_diff: assessmentRow.change_diff_json ? JSON.parse(assessmentRow.change_diff_json) : null,
          sar_analysis: assessmentRow.sar_analysis_json ? JSON.parse(assessmentRow.sar_analysis_json) : null,
          weather: assessmentRow.weather_json ? JSON.parse(assessmentRow.weather_json) : null,
          population_exposure: assessmentRow.population_exposure_json ? JSON.parse(assessmentRow.population_exposure_json) : null,
          risk: assessmentRow.risk_breakdown_json ? JSON.parse(assessmentRow.risk_breakdown_json) : null,
          raw_source: assessmentRow.raw_source,
        }
      : null,
    agent_runs: agentRows.map((a) => ({
      id: a.id,
      mission_id: a.mission_id,
      agent_name: a.agent_name,
      status: a.status,
      duration_ms: a.duration_ms,
      inputs: JSON.parse(a.inputs_json),
      outputs: JSON.parse(a.outputs_json),
      reasoning_trace: JSON.parse(a.reasoning_trace_json),
      created_at: a.created_at,
    })),
    response_plan: planRow
      ? {
          priority_zones: JSON.parse(planRow.priority_zones_json),
          allocations: JSON.parse(planRow.allocations_json),
          facilities: JSON.parse(planRow.facilities_json),
          routes: JSON.parse(planRow.routes_json),
          alerts: JSON.parse(planRow.alerts_json),
          resources_input: JSON.parse(planRow.resources_input_json),
        }
      : null,
  };
}

export function toPublicMediaUrl(absOrRelPath: string): string {
  const normalized = absOrRelPath.replace(/\\/g, '/');
  if (normalized.startsWith('/')) {
    const cwd = process.cwd().replace(/\\/g, '/');
    if (normalized.startsWith(cwd + '/')) {
      return '/' + normalized.slice(cwd.length + 1);
    }
    return normalized;
  }
  return '/' + normalized;
}
