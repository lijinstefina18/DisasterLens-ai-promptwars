export type NavSection =
  | 'command-center'
  | 'global-monitor'
  | 'ai-assessment'
  | 'geo-intelligence'
  | 'agent-control'
  | 'risk'
  | 'response-planner'
  | 'reports'
  | 'evaluation';

export type VerificationStatus = 'AI-suggested' | 'confirmed' | 'human-verified' | 'rejected';
export type DamageScale = 'none' | 'minor' | 'major' | 'destroyed';
export type ProvenanceType = 'yolo_onnx' | 'gemini_multimodal' | 'sar_threshold' | 'human_edited';
export type GeorefMethod = 'exif_telemetry_pinhole' | 'srt_telemetry_pinhole' | 'estimated_pinhole';

export interface BBox {
  x1: number; // normalized [0..1]
  y1: number;
  x2: number;
  y2: number;
  px1?: number;
  py1?: number;
  px2?: number;
  py2?: number;
}

export interface DetectionRecord {
  id: string;
  mission_id: string;
  object_class: string;
  bbox: BBox;
  confidence: number;
  lat: number | null;
  lon: number | null;
  timestamp: string;
  source_frame: string;
  track_id: number | null;
  georef_method: GeorefMethod | string;
  verification_status: VerificationStatus;
  provenance: ProvenanceType;
  damage_scale: DamageScale;
  hazard_type: string | null;
  notes: string | null;
}

export interface BuildingDamageAssessment {
  building_id: string;
  label: string;
  damage_scale: DamageScale;
  confidence: number;
  reason: string;
  bbox: BBox;
  lat?: number | null;
  lon?: number | null;
}

export interface HazardAssessment {
  hazard_type: 'flood' | 'fire' | 'collapsed_building' | 'blocked_road' | 'power_hazard' | 'landslide' | string;
  severity: 'low' | 'moderate' | 'high' | 'critical';
  description: string;
  confidence: number;
  bbox?: BBox;
}

export interface RiskFactorBreakdown {
  factor: string;
  weight: number;
  raw_score: number;
  weighted_contribution: number;
  evidence: string;
}

export interface RiskSummary {
  overall_score: number;
  level: 'Low' | 'Moderate' | 'High' | 'Critical';
  confidence: number;
  uncertainty_note: string;
  factors: RiskFactorBreakdown[];
}

export interface PriorityZone {
  id: string;
  rank: number;
  name: string;
  reason: string;
  evidence: string[];
  lat: number;
  lon: number;
  confidence: number;
  uncertainty: string;
  severity: 'Low' | 'Moderate' | 'High' | 'Critical';
  recommended_action: string;
  approval_status: 'pending' | 'approved' | 'rejected' | 'modified';
  operator_notes?: string;
}

export interface ResourceAllocation {
  zone_id: string;
  zone_name: string;
  teams: number;
  boats: number;
  ambulances: number;
  rationale: string;
  approval_status: 'pending' | 'approved' | 'rejected' | 'modified';
}

export interface EmergencyFacility {
  id: string;
  name: string;
  category: 'hospital' | 'fire_station' | 'police';
  address: string;
  lat: number;
  lon: number;
  distance_km: number;
  source: string;
  last_updated: string;
}

export interface RoutePlan {
  from_name: string;
  to_name: string;
  primary_coords: [number, number][];
  detour_coords: [number, number][];
  primary_blocked: boolean;
  detour_distance_km: number;
  detour_duration_min: number;
  source: string;
  note: string;
}

export interface WeatherSnapshot {
  temperature_c: number | null;
  precipitation_mm: number | null;
  wind_speed_kmh: number | null;
  wind_direction_deg: number | null;
  condition: string;
  source: string;
  last_updated: string;
  available: boolean;
}

export interface PopulationExposure {
  affected_area_km2: number;
  estimated_population: number;
  range_low: number;
  range_high: number;
  density_per_km2: number;
  source: string;
  label: string;
  last_updated: string;
}

export interface AgentRunRecord {
  id: string;
  mission_id: string;
  agent_name: 'VisionAgent' | 'GeospatialAgent' | 'RiskAgent' | 'EmergencyResponseAgent' | 'VerificationAgent';
  status: 'completed' | 'warning' | 'error';
  duration_ms: number;
  inputs: Record<string, unknown>;
  outputs: Record<string, unknown>;
  reasoning_trace: string[];
  created_at: string;
}

export interface ChangeDetectionResult {
  mean_pixel_delta: number;
  changed_area_pct: number;
  flood_chromatic_pct: number;
  diff_image_url: string | null;
  heatmap_image_url: string | null;
  method: string;
}

export interface SarAnalysisResult {
  is_sar: boolean;
  water_backscatter_pct: number;
  dark_threshold_dn: number;
  mask_image_url: string | null;
  method: string;
}

export interface MissionDetail {
  id: string;
  name: string;
  mode: 'live' | 'demo' | 'sar';
  status: string;
  incident_lat: number;
  incident_lon: number;
  altitude_m: number;
  yaw_deg: number;
  pitch_deg: number;
  roll_deg: number;
  focal_length_mm: number;
  sensor_width_mm: number;
  sensor_height_mm: number;
  georef_source: 'exif' | 'srt' | 'estimated';
  image_url: string | null;
  before_image_url: string | null;
  annotated_image_url: string | null;
  video_url: string | null;
  annotated_video_url: string | null;
  edge_mode: boolean;
  created_at: string;
  detections: DetectionRecord[];
  assessment: {
    gemini_model: string;
    summary: string;
    hazards: HazardAssessment[];
    flood_polygon_geojson: GeoJSONFeature | null;
    building_damages: BuildingDamageAssessment[];
    change_diff: ChangeDetectionResult | null;
    sar_analysis: SarAnalysisResult | null;
    weather: WeatherSnapshot | null;
    population_exposure: PopulationExposure | null;
    risk: RiskSummary | null;
    raw_source: string;
  } | null;
  agent_runs: AgentRunRecord[];
  response_plan: {
    priority_zones: PriorityZone[];
    allocations: ResourceAllocation[];
    facilities: EmergencyFacility[];
    routes: RoutePlan[];
    alerts: {
      english: string;
      hindi: string;
      approved: boolean;
      approved_at: string | null;
    };
    resources_input: {
      teams: number;
      boats: number;
      ambulances: number;
    };
  } | null;
  video_stats?: {
    frames_processed: number;
    unique_tracks: number;
    fps_processed: number;
  } | null;
}

export interface GeoJSONFeature {
  type: 'Feature';
  properties: Record<string, unknown>;
  geometry: {
    type: 'Polygon' | 'Point' | 'LineString';
    coordinates: unknown;
  };
}

export interface HumanAlertSettings {
  enabled: boolean;
  volume: number; // 0 to 1
  confidenceThreshold: number; // 0.1 to 0.95
  cooldownSeconds: number; // 2 to 60
}

export interface EvaluationResult {
  id: string;
  edge_mode: boolean;
  precision: number;
  recall: number;
  f1_score: number;
  mean_pos_error_m: number;
  target_pos_error_m: number;
  fps: number;
  latency_ms: number;
  model_size_mb: number;
  sample_count: number;
  details: {
    samples: Array<{
      name: string;
      tp: number;
      fp: number;
      fn: number;
      latency_ms: number;
      pos_errors_m: number[];
    }>;
  };
  created_at: string;
}

export interface GlobalEvent {
  id: string;
  title: string;
  category: 'earthquake' | 'wildfire' | 'flood_storm';
  lat: number;
  lon: number;
  magnitude: number | null;
  severity_label: string;
  country: string;
  place: string;
  timestamp: string;
  source: string;
  url: string | null;
}
