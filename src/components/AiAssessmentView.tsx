import React, { useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Check,
  CheckCircle2,
  Edit3,
  Eye,
  Info,
  Layers,
  Radar,
  Video,
  X,
} from 'lucide-react';
import type { DamageScale, DetectionRecord, MissionDetail, VerificationStatus } from '../types';

interface AiAssessmentViewProps {
  mission: MissionDetail | null;
  onMissionUpdated: (mission: MissionDetail) => void;
}

export const AiAssessmentView: React.FC<AiAssessmentViewProps> = ({
  mission,
  onMissionUpdated,
}) => {
  const [showYoloBoxes, setShowYoloBoxes] = useState(true);
  const [showBuildingBoxes, setShowBuildingBoxes] = useState(true);
  const [viewMode, setViewMode] = useState<'annotated' | 'slider' | 'heatmap' | 'video' | 'sar'>('annotated');
  const [sliderPos, setSliderPos] = useState(50);
  const [editingDet, setEditingDet] = useState<DetectionRecord | null>(null);
  const [editClass, setEditClass] = useState('');
  const [editDamage, setEditDamage] = useState<DamageScale>('none');
  const [editNotes, setEditNotes] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);

  if (!mission) {
    return (
      <div className="bg-dl-panel border border-dl-border rounded-lg p-8 text-center">
        <h2 className="text-lg font-semibold text-dl-text">No Assessment Loaded</h2>
        <p className="text-sm text-dl-muted mt-1">
          Upload an image, before/after pair, drone video, or run the DEMO mission from Command Center.
        </p>
      </div>
    );
  }

  const updateDetectionStatus = async (detId: string, status: VerificationStatus) => {
    setSavingId(detId);
    try {
      const res = await fetch(`/api/missions/${mission.id}/detections/${detId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ verification_status: status }),
      });
      const json = await res.json();
      if (res.ok && json.mission) onMissionUpdated(json.mission);
    } finally {
      setSavingId(null);
    }
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDet) return;
    setSavingId(editingDet.id);
    try {
      const res = await fetch(`/api/missions/${mission.id}/detections/${editingDet.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          object_class: editClass.trim() || editingDet.object_class,
          damage_scale: editDamage,
          notes: editNotes,
          verification_status: 'human-verified',
        }),
      });
      const json = await res.json();
      if (res.ok && json.mission) {
        onMissionUpdated(json.mission);
        setEditingDet(null);
      }
    } finally {
      setSavingId(null);
    }
  };

  const openEditor = (d: DetectionRecord) => {
    setEditingDet(d);
    setEditClass(d.object_class);
    setEditDamage(d.damage_scale);
    setEditNotes(d.notes || '');
  };

  const hasBeforeAfter = Boolean(mission.before_image_url && mission.image_url);
  const hasVideo = Boolean(mission.annotated_video_url);
  const hasSar = Boolean(mission.assessment?.sar_analysis?.mask_image_url);

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-dl-border pb-4">
        <div>
          <h1 className="text-xl font-semibold text-dl-text">
            AI Vision & Multimodal Damage Assessment
          </h1>
          <p className="text-xs text-dl-muted mt-0.5">
            YOLOv8n ONNX object detections are strictly separated from Gemini hazard & building damage reasoning.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 bg-dl-panel border border-dl-border p-1 rounded-lg">
          <button
            type="button"
            onClick={() => setViewMode('annotated')}
            className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
              viewMode === 'annotated'
                ? 'bg-dl-cyan text-[#0B1220] font-semibold'
                : 'text-dl-muted hover:text-dl-text'
            }`}
          >
            <Eye className="w-3.5 h-3.5 inline mr-1" />
            Detection Overlay
          </button>
          {hasBeforeAfter && (
            <>
              <button
                type="button"
                onClick={() => setViewMode('slider')}
                className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
                  viewMode === 'slider'
                    ? 'bg-dl-cyan text-[#0B1220] font-semibold'
                    : 'text-dl-muted hover:text-dl-text'
                }`}
              >
                <Layers className="w-3.5 h-3.5 inline mr-1" />
                Before / After Slider
              </button>
              <button
                type="button"
                onClick={() => setViewMode('heatmap')}
                className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
                  viewMode === 'heatmap'
                    ? 'bg-dl-cyan text-[#0B1220] font-semibold'
                    : 'text-dl-muted hover:text-dl-text'
                }`}
              >
                Pixel Diff Heatmap
              </button>
            </>
          )}
          {hasVideo && (
            <button
              type="button"
              onClick={() => setViewMode('video')}
              className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
                viewMode === 'video'
                  ? 'bg-dl-cyan text-[#0B1220] font-semibold'
                  : 'text-dl-muted hover:text-dl-text'
              }`}
            >
              <Video className="w-3.5 h-3.5 inline mr-1" />
              Tracked MP4
            </button>
          )}
          {hasSar && (
            <button
              type="button"
              onClick={() => setViewMode('sar')}
              className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
                viewMode === 'sar'
                  ? 'bg-dl-cyan text-[#0B1220] font-semibold'
                  : 'text-dl-muted hover:text-dl-text'
              }`}
            >
              <Radar className="w-3.5 h-3.5 inline mr-1" />
              SAR Water Mask
            </button>
          )}
        </div>
      </div>

      {/* Main Visual Stage + Reasoning Summary */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 bg-dl-panel border border-dl-border rounded-lg p-4 space-y-3">
          {viewMode === 'annotated' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-4">
                  <label className="inline-flex items-center gap-1.5 text-dl-text cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showYoloBoxes}
                      onChange={(e) => setShowYoloBoxes(e.target.checked)}
                      className="accent-[#22D3EE]"
                    />
                    YOLO ONNX Boxes ({mission.detections.filter((d) => d.verification_status !== 'rejected').length})
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-dl-text cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showBuildingBoxes}
                      onChange={(e) => setShowBuildingBoxes(e.target.checked)}
                      className="accent-[#60A5FA]"
                    />
                    Gemini Building Damage ({mission.assessment?.building_damages.length || 0})
                  </label>
                </div>
                <span className="text-dl-muted font-mono">
                  Red = Person Alert · Cyan = Vehicle · Dashed = Building Assessment
                </span>
              </div>

              <div className="relative w-full aspect-video bg-dl-bg rounded border border-dl-border overflow-hidden">
                {mission.image_url ? (
                  <img
                    src={mission.image_url}
                    alt={mission.name}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-fill"
                  />
                ) : (
                  <div className="flex items-center justify-center h-full text-sm text-dl-muted">
                    No image frame available
                  </div>
                )}

                <svg
                  viewBox="0 0 1000 1000"
                  preserveAspectRatio="none"
                  className="absolute inset-0 w-full h-full pointer-events-none"
                >
                  {showYoloBoxes &&
                    mission.detections
                      .filter((d) => d.verification_status !== 'rejected')
                      .map((d) => {
                        const x = d.bbox.x1 * 1000;
                        const y = d.bbox.y1 * 1000;
                        const w = Math.max(8, (d.bbox.x2 - d.bbox.x1) * 1000);
                        const h = Math.max(8, (d.bbox.y2 - d.bbox.y1) * 1000);
                        const color =
                          d.object_class === 'person'
                            ? '#F87171'
                            : d.object_class === 'boat'
                              ? '#60A5FA'
                              : '#22D3EE';
                        return (
                          <g key={d.id}>
                            <rect
                              x={x}
                              y={y}
                              width={w}
                              height={h}
                              fill="none"
                              stroke={color}
                              strokeWidth="3"
                            />
                            <rect
                              x={x}
                              y={Math.max(0, y - 24)}
                              width={Math.min(240, (d.object_class.length + 8) * 10)}
                              height="24"
                              fill={color}
                            />
                            <text
                              x={x + 4}
                              y={Math.max(17, y - 7)}
                              fill="#0B1220"
                              fontSize="15"
                              fontWeight="bold"
                              fontFamily="monospace"
                            >
                              {d.object_class} {(d.confidence * 100).toFixed(0)}%
                            </text>
                          </g>
                        );
                      })}

                  {showBuildingBoxes &&
                    mission.assessment?.building_damages.map((b) => {
                      const x = b.bbox.x1 * 1000;
                      const y = b.bbox.y1 * 1000;
                      const w = Math.max(12, (b.bbox.x2 - b.bbox.x1) * 1000);
                      const h = Math.max(12, (b.bbox.y2 - b.bbox.y1) * 1000);
                      const stroke =
                        b.damage_scale === 'destroyed'
                          ? '#F87171'
                          : b.damage_scale === 'major'
                            ? '#FBBF24'
                            : '#60A5FA';
                      return (
                        <g key={b.building_id}>
                          <rect
                            x={x}
                            y={y}
                            width={w}
                            height={h}
                            fill={stroke}
                            fillOpacity="0.12"
                            stroke={stroke}
                            strokeDasharray="8 5"
                            strokeWidth="2.5"
                          />
                          <text
                            x={x + 6}
                            y={y + 20}
                            fill="#E6EDF7"
                            fontSize="15"
                            fontWeight="bold"
                            fontFamily="monospace"
                          >
                            {b.building_id}: {b.damage_scale.toUpperCase()}
                          </text>
                        </g>
                      );
                    })}
                </svg>
              </div>
            </>
          )}

          {viewMode === 'slider' && hasBeforeAfter && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs text-dl-text">
                <span>Before (Left) vs After (Right) Change Comparison</span>
                <span className="font-mono tabular-nums">{sliderPos}% split</span>
              </div>
              <div className="relative w-full aspect-video rounded border border-dl-border overflow-hidden select-none">
                <img
                  src={mission.image_url!}
                  alt="After disaster"
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 w-full h-full object-cover"
                />
                <div
                  className="absolute inset-0 overflow-hidden"
                  style={{ clipPath: `inset(0 ${100 - sliderPos}% 0 0)` }}
                >
                  <img
                    src={mission.before_image_url!}
                    alt="Before disaster"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-dl-cyan"
                  style={{ left: `${sliderPos}%` }}
                />
              </div>
              <input
                type="range"
                min={5}
                max={95}
                value={sliderPos}
                onChange={(e) => setSliderPos(parseInt(e.target.value, 10))}
                className="w-full accent-[#22D3EE]"
              />
            </div>
          )}

          {viewMode === 'heatmap' && mission.assessment?.change_diff?.heatmap_image_url && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between text-xs text-dl-text">
                <span>Pure Image-Processing Pixel Diff ({mission.assessment.change_diff.method})</span>
                <span className="font-mono tabular-nums text-dl-cyan">
                  Changed Area: {mission.assessment.change_diff.changed_area_pct}% · Chromatic Water: {mission.assessment.change_diff.flood_chromatic_pct}%
                </span>
              </div>
              <img
                src={mission.assessment.change_diff.heatmap_image_url}
                alt="Change detection heatmap"
                referrerPolicy="no-referrer"
                className="w-full aspect-video object-cover rounded border border-dl-border"
              />
            </div>
          )}

          {viewMode === 'video' && mission.annotated_video_url && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between text-xs text-dl-text">
                <span>Annotated Output MP4 (IoU Multi-Object Tracker — No Double Counting)</span>
                {mission.video_stats && (
                  <span className="font-mono tabular-nums text-dl-cyan">
                    {mission.video_stats.frames_processed} frames · {mission.video_stats.unique_tracks} unique tracks · {mission.video_stats.fps_processed} fps
                  </span>
                )}
              </div>
              <video
                src={mission.annotated_video_url}
                controls
                className="w-full aspect-video rounded border border-dl-border bg-black"
              />
            </div>
          )}

          {viewMode === 'sar' && mission.assessment?.sar_analysis?.mask_image_url && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between text-xs text-dl-text">
                <span>SAR (Synthetic Aperture Radar) — {mission.assessment.sar_analysis.method}</span>
                <span className="font-mono tabular-nums text-dl-cyan">
                  Water Backscatter: {mission.assessment.sar_analysis.water_backscatter_pct}% (DN ≤ {mission.assessment.sar_analysis.dark_threshold_dn})
                </span>
              </div>
              <img
                src={mission.assessment.sar_analysis.mask_image_url}
                alt="SAR flood backscatter mask"
                referrerPolicy="no-referrer"
                className="w-full aspect-video object-cover rounded border border-dl-border"
              />
            </div>
          )}
        </div>

        {/* Right Panel: Gemini Damage & Hazard Reasoning */}
        <div className="bg-dl-panel border border-dl-border rounded-lg p-5 space-y-4">
          <div className="border-b border-dl-border pb-3">
            <h3 className="text-sm font-semibold text-dl-text">
              Multimodal Damage & Hazard Reasoning
            </h3>
            <p className="text-xs text-dl-muted mt-0.5 font-mono">
              Source: {mission.assessment?.gemini_model || 'Unavailable'}
            </p>
          </div>

          <p className="text-xs text-dl-text leading-relaxed">
            {mission.assessment?.summary || 'No multimodal assessment available.'}
          </p>

          {/* Building Damage Scale */}
          <div className="space-y-2 pt-2 border-t border-dl-border">
            <h4 className="text-xs font-semibold text-dl-text">
              Building Damage Scale (none / minor / major / destroyed)
            </h4>
            {(mission.assessment?.building_damages || []).length === 0 ? (
              <p className="text-xs text-dl-muted">No structural damage polygons returned.</p>
            ) : (
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {mission.assessment!.building_damages.map((b) => (
                  <div
                    key={b.building_id}
                    className="py-2 border-b border-dl-border/70 last:border-0 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-dl-text">
                        {b.building_id} · {b.label}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 font-mono font-semibold ${
                          b.damage_scale === 'destroyed'
                            ? 'text-dl-red'
                            : b.damage_scale === 'major'
                              ? 'text-dl-amber'
                              : b.damage_scale === 'minor'
                                ? 'text-dl-blue'
                                : 'text-dl-green'
                        }`}
                      >
                        {b.damage_scale === 'destroyed' ? (
                          <AlertOctagon className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : b.damage_scale === 'major' ? (
                          <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : b.damage_scale === 'minor' ? (
                          <Info className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        {b.damage_scale.toUpperCase()} ({(b.confidence * 100).toFixed(0)}%)
                      </span>
                    </div>
                    <p className="text-dl-muted mt-0.5">{b.reason}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Active Hazards */}
          <div className="space-y-2 pt-2 border-t border-dl-border">
            <h4 className="text-xs font-semibold text-dl-text">Identified Hazards</h4>
            {(mission.assessment?.hazards || []).length === 0 ? (
              <p className="text-xs text-dl-muted">No active hazards flagged.</p>
            ) : (
              <div className="space-y-2">
                {mission.assessment!.hazards.map((h, i) => (
                  <div key={i} className="text-xs py-1.5 border-b border-dl-border/70 last:border-0">
                    <div className="flex justify-between text-dl-text font-medium">
                      <span>{h.hazard_type}</span>
                      <span
                        className={`inline-flex items-center gap-1 font-mono ${
                          h.severity === 'critical'
                            ? 'text-dl-red'
                            : h.severity === 'high'
                              ? 'text-dl-amber'
                              : 'text-dl-blue'
                        }`}
                      >
                        <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                        {h.severity} · {(h.confidence * 100).toFixed(0)}%
                      </span>
                    </div>
                    <p className="text-dl-muted mt-0.5">{h.description}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Operator Human-in-the-Loop Verification Table */}
      <div className="bg-dl-panel border border-dl-border rounded-lg p-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-4 border-b border-dl-border">
          <div>
            <h3 className="text-sm font-semibold text-dl-text">
              Detection Records — Operator Verification & Editing
            </h3>
            <p className="text-xs text-dl-muted">
              Confirm, reject, or edit any detector box. Every record tracks provenance and verification status.
            </p>
          </div>
          <span className="text-xs font-mono text-dl-muted tabular-nums">
            Total: {mission.detections.length} · Verified:{' '}
            {mission.detections.filter((d) => d.verification_status === 'human-verified' || d.verification_status === 'confirmed').length}
          </span>
        </div>

        <div className="overflow-x-auto mt-3">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-dl-border text-dl-muted">
                <th className="py-2.5 pr-3 font-medium">Object Class</th>
                <th className="py-2.5 pr-3 font-medium">Confidence</th>
                <th className="py-2.5 pr-3 font-medium">Track / Frame</th>
                <th className="py-2.5 pr-3 font-medium">Georef Coordinates</th>
                <th className="py-2.5 pr-3 font-medium">Provenance</th>
                <th className="py-2.5 pr-3 font-medium">Verification Status</th>
                <th className="py-2.5 font-medium text-right">Operator Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-dl-border/70">
              {mission.detections.map((d) => (
                <tr key={d.id} className="hover:bg-dl-bg/50">
                  <td className="py-2.5 pr-3 font-medium text-dl-text">
                    {d.object_class}
                    {d.object_class === 'person' && d.verification_status === 'AI-suggested' && (
                      <span className="ml-2 inline-flex items-center gap-1 text-xs text-dl-red font-semibold">
                        <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                        Verification required
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 pr-3 font-mono tabular-nums text-dl-text">
                    {(d.confidence * 100).toFixed(1)}%
                  </td>
                  <td className="py-2.5 pr-3 font-mono tabular-nums text-dl-muted">
                    {d.track_id ? `#${d.track_id} · ` : ''}
                    {d.source_frame}
                  </td>
                  <td className="py-2.5 pr-3 font-mono tabular-nums text-dl-text">
                    {d.lat !== null && d.lon !== null
                      ? `${d.lat.toFixed(5)}, ${d.lon.toFixed(5)}`
                      : 'Unprojected'}
                    <div className="text-xs text-dl-muted">{d.georef_method}</div>
                  </td>
                  <td className="py-2.5 pr-3 text-dl-muted font-mono">{d.provenance}</td>
                  <td className="py-2.5 pr-3">
                    <span
                      className={`inline-flex items-center gap-1 font-medium ${
                        d.verification_status === 'human-verified'
                          ? 'text-dl-green'
                          : d.verification_status === 'confirmed'
                            ? 'text-dl-blue'
                            : d.verification_status === 'rejected'
                              ? 'text-dl-red line-through'
                              : 'text-dl-amber'
                      }`}
                    >
                      {d.verification_status === 'human-verified' ? (
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : d.verification_status === 'confirmed' ? (
                        <Info className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : d.verification_status === 'rejected' ? (
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      {d.verification_status}
                    </span>
                  </td>
                  <td className="py-2.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={savingId === d.id}
                        onClick={() => updateDetectionStatus(d.id, 'human-verified')}
                        title="Confirm & Mark Human-Verified"
                        className="px-2.5 py-1 rounded bg-dl-green text-[#0B1220] font-semibold hover:bg-dl-green/90 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5 inline mr-0.5" />
                        Verify
                      </button>
                      <button
                        type="button"
                        disabled={savingId === d.id}
                        onClick={() => openEditor(d)}
                        title="Edit Detection"
                        className="px-2 py-1 rounded bg-dl-bg hover:border-dl-cyan text-dl-text border border-dl-border cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5 inline" />
                      </button>
                      <button
                        type="button"
                        disabled={savingId === d.id}
                        onClick={() => updateDetectionStatus(d.id, 'rejected')}
                        title="Reject Detection"
                        className="px-2 py-1 rounded bg-dl-red/15 hover:bg-dl-red/25 text-dl-red border border-dl-red/40 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5 inline" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Detection Modal */}
      {editingDet && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={saveEdit}
            className="w-full max-w-md bg-dl-panel border border-dl-border rounded-lg p-5 space-y-4"
          >
            <h3 className="text-base font-semibold text-dl-text">Edit Detection Record</h3>
            <div>
              <label className="block text-xs text-dl-muted mb-1">Object Class</label>
              <input
                type="text"
                value={editClass}
                onChange={(e) => setEditClass(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-dl-bg border border-dl-border rounded text-dl-text"
              />
            </div>
            <div>
              <label className="block text-xs text-dl-muted mb-1">Damage Scale</label>
              <select
                value={editDamage}
                onChange={(e) => setEditDamage(e.target.value as DamageScale)}
                className="w-full px-3 py-2 text-sm bg-dl-bg border border-dl-border rounded text-dl-text"
              >
                <option value="none">none</option>
                <option value="minor">minor</option>
                <option value="major">major</option>
                <option value="destroyed">destroyed</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-dl-muted mb-1">Operator Notes</label>
              <textarea
                rows={3}
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-dl-bg border border-dl-border rounded text-dl-text"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingDet(null)}
                className="px-3 py-1.5 text-xs bg-dl-bg border border-dl-border text-dl-text rounded cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-semibold bg-dl-cyan text-[#0B1220] hover:bg-dl-cyan/90 rounded cursor-pointer"
              >
                Save & Verify
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
