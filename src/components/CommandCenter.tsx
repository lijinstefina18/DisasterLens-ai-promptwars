import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  Cpu,
  FileVideo,
  Image as ImageIcon,
  Layers,
  Play,
  Radar,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { HumanAlertSettings, MissionDetail } from '../types';
import { markUserInteractionForAudio, playHumanDetectedBeep } from '../utils/audioAlert';
import { RiskBadge } from './RiskBadge';

interface CommandCenterProps {
  mission: MissionDetail | null;
  alertSettings: HumanAlertSettings;
  onUpdateAlertSettings: (next: HumanAlertSettings) => void;
  onMissionCreated: (mission: MissionDetail) => void;
  onNavigate: (tab: 'ai-assessment' | 'geo-intelligence' | 'agent-control' | 'response-planner') => void;
  onTriggerDemo: () => void;
  demoRunning: boolean;
}

export const CommandCenter: React.FC<CommandCenterProps> = ({
  mission,
  alertSettings,
  onUpdateAlertSettings,
  onMissionCreated,
  onNavigate,
  onTriggerDemo,
  demoRunning,
}) => {
  const [uploadTab, setUploadTab] = useState<'image' | 'pair' | 'video' | 'sar'>('image');
  const [missionName, setMissionName] = useState('');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [beforeFile, setBeforeFile] = useState<File | null>(null);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [srtFile, setSrtFile] = useState<File | null>(null);
  const [edgeMode, setEdgeMode] = useState(false);

  const [latInput, setLatInput] = useState('10.7654');
  const [lonInput, setLonInput] = useState('79.8424');
  const [altitudeM, setAltitudeM] = useState('85');
  const [yawDeg, setYawDeg] = useState('0');
  const [pitchDeg, setPitchDeg] = useState('0');
  const [focalMm, setFocalMm] = useState('24');

  const [uploading, setUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsLocationPrompt, setNeedsLocationPrompt] = useState(false);

  const humansAboveThresh = (mission?.detections || []).filter(
    (d) =>
      d.object_class === 'person' &&
      d.verification_status !== 'rejected' &&
      d.confidence >= alertSettings.confidenceThreshold
  );

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    markUserInteractionForAudio();
    setErrorMsg(null);
    setNeedsLocationPrompt(false);

    if (uploadTab === 'video' && !videoFile) {
      setErrorMsg('Select a drone video file (MP4, MOV, WEBM, or AVI).');
      return;
    }
    if (uploadTab === 'pair' && (!imageFile || !beforeFile)) {
      setErrorMsg('Select both a Before image and an After image.');
      return;
    }
    if ((uploadTab === 'image' || uploadTab === 'sar') && !imageFile) {
      setErrorMsg('Select an aerial or SAR image file to analyze.');
      return;
    }

    const formData = new FormData();
    if (missionName.trim()) formData.append('missionName', missionName.trim());
    if (uploadTab === 'video' && videoFile) {
      formData.append('video', videoFile);
    } else if (imageFile) {
      formData.append('image', imageFile);
    }
    if (uploadTab === 'pair' && beforeFile) {
      formData.append('beforeImage', beforeFile);
    }
    if (srtFile) {
      formData.append('srtFile', srtFile);
    }
    formData.append('isSar', String(uploadTab === 'sar'));
    formData.append('edgeMode', String(edgeMode));
    if (latInput.trim()) formData.append('incident_lat', latInput.trim());
    if (lonInput.trim()) formData.append('incident_lon', lonInput.trim());
    formData.append('altitude_m', altitudeM);
    formData.append('yaw_deg', yawDeg);
    formData.append('pitch_deg', pitchDeg);
    formData.append('focal_length_mm', focalMm);

    setUploading(true);
    try {
      const res = await fetch('/api/missions/upload', {
        method: 'POST',
        body: formData,
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.needs_location) setNeedsLocationPrompt(true);
        setErrorMsg(json.error || 'Upload analysis failed');
        return;
      }
      onMissionCreated(json.mission);
      onNavigate('ai-assessment');
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Network error during upload');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header / Mission Overview Strip */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-dl-border pb-5">
        <div>
          <h1 className="text-2xl font-semibold text-dl-text tracking-tight">
            Disaster Assessment Command Center
          </h1>
          <p className="text-sm text-dl-muted mt-1">
            See the Disaster. Understand the Impact. Coordinate the Response.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => {
              markUserInteractionForAudio();
              onTriggerDemo();
            }}
            disabled={demoRunning}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-dl-cyan text-[#0B1220] hover:bg-dl-cyan/90 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Play className="w-4 h-4" />
            {demoRunning ? 'Running Demo Mission...' : 'Run demo mission'}
          </button>
        </div>
      </div>

      {/* Active Human Detected Alert Banner (only shown when real detections exist) */}
      {humansAboveThresh.length > 0 && (
        <div className="bg-dl-red/10 border border-dl-red/50 rounded-lg p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-dl-red shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-dl-red">
                  HUMAN DETECTED — {humansAboveThresh.length} person(s) above{' '}
                  {(alertSettings.confidenceThreshold * 100).toFixed(0)}% threshold
                </span>
                <span className="text-xs text-dl-text">· Verification required</span>
              </div>
              <p className="text-xs text-dl-text mt-1 font-mono tabular-nums">
                {humansAboveThresh
                  .slice(0, 4)
                  .map(
                    (h) =>
                      `[${h.bbox.x1.toFixed(2)}, ${h.bbox.y1.toFixed(2)}, ${h.bbox.x2.toFixed(2)}, ${h.bbox.y2.toFixed(2)}] (${(h.confidence * 100).toFixed(0)}%)`
                  )
                  .join(' · ')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('ai-assessment')}
            className="px-3.5 py-2 text-xs font-semibold bg-dl-amber text-[#0B1220] hover:bg-dl-amber/90 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Verify Detections
          </button>
        </div>
      )}

      {/* Main Split: Upload Workspace + Human Alert & Mission Status */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
        {/* Upload & Ingestion Pipeline (2 cols) */}
        <div className="xl:col-span-2 bg-dl-panel border border-dl-border rounded-lg p-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-dl-border">
            <div>
              <h2 className="text-base font-semibold text-dl-text">
                Ingest UAV Imagery, Video, or SAR Frame
              </h2>
              <p className="text-xs text-dl-muted mt-0.5">
                Supported formats: Images (JPG, JPEG, PNG, WEBP, TIFF ≤25 MB) · Video (MP4, MOV, WEBM, AVI ≤80 MB) · Telemetry (EXIF or DJI .SRT)
              </p>
            </div>
          </div>

          {/* Mode Tabs */}
          <div className="flex flex-wrap gap-1.5 p-1 bg-dl-bg border border-dl-border rounded-lg mt-4">
            <button
              type="button"
              onClick={() => setUploadTab('image')}
              className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                uploadTab === 'image'
                  ? 'bg-dl-cyan text-[#0B1220] font-semibold'
                  : 'text-dl-muted hover:text-dl-text'
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5" />
              Single Aerial Image
            </button>
            <button
              type="button"
              onClick={() => setUploadTab('pair')}
              className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                uploadTab === 'pair'
                  ? 'bg-dl-cyan text-[#0B1220] font-semibold'
                  : 'text-dl-muted hover:text-dl-text'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Before / After Pair
            </button>
            <button
              type="button"
              onClick={() => setUploadTab('video')}
              className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                uploadTab === 'video'
                  ? 'bg-dl-cyan text-[#0B1220] font-semibold'
                  : 'text-dl-muted hover:text-dl-text'
              }`}
            >
              <FileVideo className="w-3.5 h-3.5" />
              Drone Video (Tracker + MP4)
            </button>
            <button
              type="button"
              onClick={() => setUploadTab('sar')}
              className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                uploadTab === 'sar'
                  ? 'bg-dl-cyan text-[#0B1220] font-semibold'
                  : 'text-dl-muted hover:text-dl-text'
              }`}
            >
              <Radar className="w-3.5 h-3.5" />
              SAR Backscatter Upload
            </button>
          </div>

          <form onSubmit={handleUploadSubmit} className="mt-5 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-dl-text mb-1.5">
                  Mission Name (Optional)
                </label>
                <input
                  type="text"
                  value={missionName}
                  onChange={(e) => setMissionName(e.target.value)}
                  placeholder="e.g. Cuddalore Ward 4 Flood Survey"
                  className="w-full px-3 py-2 text-sm bg-dl-bg border border-dl-border rounded-md text-dl-text placeholder:text-dl-muted focus:border-dl-cyan"
                />
              </div>

              <div className="flex items-end">
                <label className="flex items-center justify-between w-full px-3 py-2 bg-dl-bg border border-dl-border rounded-md cursor-pointer">
                  <span className="flex items-center gap-2 text-xs text-dl-text">
                    <Cpu className="w-4 h-4 text-dl-cyan" />
                    Lightweight Edge Mode (ONNX fast-path / frame skip)
                  </span>
                  <input
                    type="checkbox"
                    checked={edgeMode}
                    onChange={(e) => setEdgeMode(e.target.checked)}
                    className="accent-[#22D3EE] w-4 h-4"
                  />
                </label>
              </div>
            </div>

            {uploadTab === 'pair' && (
              <div>
                <label className="block text-xs font-medium text-dl-text mb-1.5">
                  Before-Disaster Image (JPG, PNG, WEBP, TIFF)
                </label>
                <input
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,.tif,.tiff,image/*"
                  onChange={(e) => setBeforeFile(e.target.files?.[0] || null)}
                  className="block w-full text-xs text-dl-text file:mr-3 file:py-2 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-semibold file:bg-dl-cyan file:text-[#0B1220] hover:file:bg-dl-cyan/90 bg-dl-bg border border-dl-border rounded-md p-1.5"
                />
              </div>
            )}

            {uploadTab !== 'video' ? (
              <div>
                <label className="block text-xs font-medium text-dl-text mb-1.5">
                  {uploadTab === 'pair'
                    ? 'After-Disaster Image (JPG, PNG, WEBP, TIFF)'
                    : uploadTab === 'sar'
                      ? 'Sentinel-1 / SAR Backscatter Image (JPG, PNG, TIFF)'
                      : 'Disaster Aerial / Drone Image (JPG, PNG, WEBP, TIFF)'}
                </label>
                <input
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,.tif,.tiff,image/*"
                  onChange={(e) => setImageFile(e.target.files?.[0] || null)}
                  className="block w-full text-xs text-dl-text file:mr-3 file:py-2 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-semibold file:bg-dl-cyan file:text-[#0B1220] hover:file:bg-dl-cyan/90 bg-dl-bg border border-dl-border rounded-md p-1.5"
                />
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-dl-text mb-1.5">
                    Drone Video (MP4, MOV, WEBM, AVI ≤80 MB)
                  </label>
                  <input
                    type="file"
                    accept=".mp4,.mov,.webm,.avi,video/*"
                    onChange={(e) => setVideoFile(e.target.files?.[0] || null)}
                    className="block w-full text-xs text-dl-text file:mr-3 file:py-2 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-semibold file:bg-dl-cyan file:text-[#0B1220] hover:file:bg-dl-cyan/90 bg-dl-bg border border-dl-border rounded-md p-1.5"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-dl-text mb-1.5">
                    Optional DJI .SRT Telemetry File
                  </label>
                  <input
                    type="file"
                    accept=".srt,text/plain"
                    onChange={(e) => setSrtFile(e.target.files?.[0] || null)}
                    className="block w-full text-xs text-dl-text file:mr-3 file:py-2 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-medium file:bg-dl-panel file:text-dl-text hover:file:bg-dl-border bg-dl-bg border border-dl-border rounded-md p-1.5"
                  />
                </div>
              </div>
            )}

            {/* Georeferencing & Camera Parameters */}
            <div className="pt-3 border-t border-dl-border">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-dl-text flex items-center gap-1.5">
                  <Compass className="w-3.5 h-3.5 text-dl-cyan" />
                  Incident Location & Camera Telemetry (Fallback if EXIF/SRT absent — labeled Estimated)
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
                <div>
                  <label className="block text-xs text-dl-muted mb-1">Latitude</label>
                  <input
                    type="text"
                    value={latInput}
                    onChange={(e) => setLatInput(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-dl-bg border border-dl-border rounded text-dl-text"
                  />
                </div>
                <div>
                  <label className="block text-xs text-dl-muted mb-1">Longitude</label>
                  <input
                    type="text"
                    value={lonInput}
                    onChange={(e) => setLonInput(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-dl-bg border border-dl-border rounded text-dl-text"
                  />
                </div>
                <div>
                  <label className="block text-xs text-dl-muted mb-1">Altitude (m)</label>
                  <input
                    type="number"
                    value={altitudeM}
                    onChange={(e) => setAltitudeM(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-dl-bg border border-dl-border rounded text-dl-text"
                  />
                </div>
                <div>
                  <label className="block text-xs text-dl-muted mb-1">Yaw (deg)</label>
                  <input
                    type="number"
                    value={yawDeg}
                    onChange={(e) => setYawDeg(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-dl-bg border border-dl-border rounded text-dl-text"
                  />
                </div>
                <div>
                  <label className="block text-xs text-dl-muted mb-1">Pitch (0=nadir)</label>
                  <input
                    type="number"
                    value={pitchDeg}
                    onChange={(e) => setPitchDeg(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-dl-bg border border-dl-border rounded text-dl-text"
                  />
                </div>
                <div>
                  <label className="block text-xs text-dl-muted mb-1">Focal (mm)</label>
                  <input
                    type="number"
                    value={focalMm}
                    onChange={(e) => setFocalMm(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-dl-bg border border-dl-border rounded text-dl-text"
                  />
                </div>
              </div>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-md bg-dl-red/15 border border-dl-red/50 text-xs text-dl-red flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  {errorMsg}
                  {needsLocationPrompt && ' Enter latitude and longitude above and resubmit.'}
                </span>
              </div>
            )}

            <div className="flex items-center justify-end pt-2">
              <button
                type="submit"
                disabled={uploading}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-dl-cyan text-[#0B1220] hover:bg-dl-cyan/90 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                {uploading ? 'Running YOLOv8n + Agents...' : 'Upload & Run Assessment'}
              </button>
            </div>
          </form>
        </div>

        {/* Right Column: Human Alert Audio Controls + Active Mission Telemetry */}
        <div className="space-y-6">
          <div className="bg-dl-panel border border-dl-border rounded-lg p-5">
            <div className="flex items-center justify-between pb-3 border-b border-dl-border">
              <h3 className="text-sm font-semibold text-dl-text">
                Human Detection Audio Alert
              </h3>
              <button
                type="button"
                onClick={() => {
                  markUserInteractionForAudio();
                  onUpdateAlertSettings({
                    ...alertSettings,
                    enabled: !alertSettings.enabled,
                  });
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  alertSettings.enabled
                    ? 'bg-dl-cyan text-[#0B1220]'
                    : 'bg-dl-bg border border-dl-border text-dl-muted'
                }`}
              >
                {alertSettings.enabled ? (
                  <>
                    <Volume2 className="w-3.5 h-3.5" /> Alert ON
                  </>
                ) : (
                  <>
                    <VolumeX className="w-3.5 h-3.5" /> Alert OFF
                  </>
                )}
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div>
                <div className="flex justify-between text-dl-text mb-1">
                  <span>Alert Volume</span>
                  <span className="font-mono tabular-nums">{Math.round(alertSettings.volume * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.05}
                  max={1}
                  step={0.05}
                  value={alertSettings.volume}
                  onChange={(e) => {
                    markUserInteractionForAudio();
                    onUpdateAlertSettings({ ...alertSettings, volume: parseFloat(e.target.value) });
                  }}
                  className="w-full accent-[#22D3EE]"
                />
              </div>

              <div>
                <div className="flex justify-between text-dl-text mb-1">
                  <span>Confidence Threshold</span>
                  <span className="font-mono tabular-nums">
                    {(alertSettings.confidenceThreshold * 100).toFixed(0)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.2}
                  max={0.9}
                  step={0.05}
                  value={alertSettings.confidenceThreshold}
                  onChange={(e) =>
                    onUpdateAlertSettings({
                      ...alertSettings,
                      confidenceThreshold: parseFloat(e.target.value),
                    })
                  }
                  className="w-full accent-[#22D3EE]"
                />
              </div>

              <div>
                <div className="flex justify-between text-dl-text mb-1">
                  <span>Alert Cooldown</span>
                  <span className="font-mono tabular-nums">{alertSettings.cooldownSeconds}s</span>
                </div>
                <input
                  type="range"
                  min={3}
                  max={60}
                  step={1}
                  value={alertSettings.cooldownSeconds}
                  onChange={(e) =>
                    onUpdateAlertSettings({
                      ...alertSettings,
                      cooldownSeconds: parseInt(e.target.value, 10),
                    })
                  }
                  className="w-full accent-[#22D3EE]"
                />
              </div>

              <div className="pt-2 flex items-center justify-between gap-2">
                <p className="text-xs text-dl-muted">
                  Beeps only after real YOLOv8n human detections following user interaction.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    markUserInteractionForAudio();
                    playHumanDetectedBeep({
                      enabled: alertSettings.enabled,
                      volume: alertSettings.volume,
                      cooldownSeconds: alertSettings.cooldownSeconds,
                      forceBypassCooldown: true,
                    });
                  }}
                  className="px-2.5 py-1.5 text-xs bg-dl-bg hover:border-dl-cyan text-dl-text rounded border border-dl-border whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Test Tone
                </button>
              </div>
            </div>
          </div>

          {/* Current Mission Summary */}
          <div className="bg-dl-panel border border-dl-border rounded-lg p-5">
            <h3 className="text-sm font-semibold text-dl-text pb-3 border-b border-dl-border">
              Active Mission Snapshot
            </h3>
            {!mission ? (
              <div className="py-6 text-center space-y-3">
                <p className="text-xs text-dl-muted">
                  No mission loaded yet. Upload disaster media or launch the bundled DEMO mission.
                </p>
              </div>
            ) : (
              <div className="mt-3 space-y-3 text-xs">
                <div>
                  <div className="font-medium text-dl-text">{mission.name}</div>
                  <div className="text-dl-muted mt-0.5 font-mono tabular-nums">
                    {mission.incident_lat.toFixed(5)}°N, {mission.incident_lon.toFixed(5)}°E ·{' '}
                    {mission.georef_source.toUpperCase()}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-dl-border">
                  <div>
                    <div className="text-dl-muted">Detections</div>
                    <div className="text-lg font-mono font-semibold text-dl-text tabular-nums">
                      {mission.detections.filter((d) => d.verification_status !== 'rejected').length}
                    </div>
                  </div>
                  <div>
                    <div className="text-dl-muted">Risk Level</div>
                    <div className="mt-1">
                      {mission.assessment?.risk ? (
                        <RiskBadge
                          level={mission.assessment.risk.level}
                          score={mission.assessment.risk.overall_score}
                          className="text-sm font-mono tabular-nums"
                        />
                      ) : (
                        <span className="text-dl-muted">Pending</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="pt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigate('ai-assessment')}
                    className="px-3 py-1.5 bg-dl-bg border border-dl-border hover:border-dl-cyan text-dl-text rounded text-xs cursor-pointer"
                  >
                    Inspect Detections
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('geo-intelligence')}
                    className="px-3 py-1.5 bg-dl-bg border border-dl-border hover:border-dl-cyan text-dl-text rounded text-xs cursor-pointer"
                  >
                    Open Map
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('response-planner')}
                    className="px-3 py-1.5 bg-dl-bg border border-dl-border hover:border-dl-cyan text-dl-text rounded text-xs cursor-pointer"
                  >
                    Response Plan
                  </button>
                </div>

                {mission.mode === 'demo' && (
                  <div className="flex items-center gap-1.5 text-xs text-dl-blue pt-1">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>DEMO MODE active — sample scenario & cached fallback labeled DEMO</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
