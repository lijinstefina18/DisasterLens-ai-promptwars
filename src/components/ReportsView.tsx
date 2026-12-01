import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCode,
  FileJson,
  FileSpreadsheet,
  FileText,
} from 'lucide-react';
import type { MissionDetail } from '../types';
import { exportMissionPdfReport } from '../utils/pdfReport';

interface ReportsViewProps {
  mission: MissionDetail | null;
}

export const ReportsView: React.FC<ReportsViewProps> = ({ mission }) => {
  const [generatingPdf, setGeneratingPdf] = useState(false);

  if (!mission) {
    return (
      <div className="bg-dl-panel border border-dl-border rounded-lg p-8 text-center">
        <h2 className="text-lg font-semibold text-dl-text">No Report Data Ready</h2>
        <p className="text-sm text-dl-muted mt-1">
          Run the DEMO mission or upload media to export PDF, CSV, GeoJSON, and JSON reports.
        </p>
      </div>
    );
  }

  const handlePdf = async () => {
    setGeneratingPdf(true);
    try {
      await exportMissionPdfReport(mission);
    } finally {
      setGeneratingPdf(false);
    }
  };

  const verifiedCount = mission.detections.filter(
    (d) => d.verification_status === 'human-verified' || d.verification_status === 'confirmed'
  ).length;
  const unverifiedCount = mission.detections.filter(
    (d) => d.verification_status === 'AI-suggested'
  ).length;

  return (
    <div className="space-y-6">
      <div className="border-b border-dl-border pb-4">
        <h1 className="text-xl font-semibold text-dl-text">
          Mission Reports & Geospatial Exports
        </h1>
        <p className="text-xs text-dl-muted mt-0.5">
          All exports include annotated evidence, detection provenance, risk breakdown, data sources, uncertainties, and verification status.
        </p>
      </div>

      {/* 4 Export Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={handlePdf}
          disabled={generatingPdf}
          className="text-left p-5 bg-dl-panel border border-dl-border hover:border-dl-cyan rounded-lg transition-colors cursor-pointer space-y-2"
        >
          <div className="flex items-center justify-between text-dl-cyan">
            <FileText className="w-5 h-5" aria-hidden="true" />
            <Download className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="text-sm font-semibold text-dl-text">
            {generatingPdf ? 'Building PDF...' : 'Export PDF Report'}
          </div>
          <p className="text-xs text-dl-muted">
            Includes annotated image snapshot, detections table, risk breakdown, priority zones, and uncertainties.
          </p>
        </button>

        <a
          href={`/api/missions/${mission.id}/export/csv`}
          download
          className="block p-5 bg-dl-panel border border-dl-border hover:border-dl-cyan rounded-lg transition-colors space-y-2"
        >
          <div className="flex items-center justify-between text-dl-green">
            <FileSpreadsheet className="w-5 h-5" aria-hidden="true" />
            <Download className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="text-sm font-semibold text-dl-text">Export Detections CSV</div>
          <p className="text-xs text-dl-muted">
            Tabular records: object_class, bbox, lat, lon, timestamp, confidence, source_frame, georef_method, verification_status.
          </p>
        </a>

        <a
          href={`/api/missions/${mission.id}/export/geojson`}
          download
          className="block p-5 bg-dl-panel border border-dl-border hover:border-dl-cyan rounded-lg transition-colors space-y-2"
        >
          <div className="flex items-center justify-between text-dl-blue">
            <FileCode className="w-5 h-5" aria-hidden="true" />
            <Download className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="text-sm font-semibold text-dl-text">Export GeoJSON</div>
          <p className="text-xs text-dl-muted">
            RFC 7946 FeatureCollection with georeferenced detections, flood polygon, and priority zones for QGIS / Bhuvan.
          </p>
        </a>

        <a
          href={`/api/missions/${mission.id}/export/json`}
          download
          className="block p-5 bg-dl-panel border border-dl-border hover:border-dl-cyan rounded-lg transition-colors space-y-2"
        >
          <div className="flex items-center justify-between text-dl-cyan">
            <FileJson className="w-5 h-5" aria-hidden="true" />
            <Download className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="text-sm font-semibold text-dl-text">Export Full JSON</div>
          <p className="text-xs text-dl-muted">
            Complete structured intelligence bundle including agent traces, risk factors, facilities, and routes.
          </p>
        </a>
      </div>

      {/* Report Manifest Preview */}
      <div className="bg-dl-panel border border-dl-border rounded-lg p-5 grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="space-y-3 text-xs">
          <h3 className="text-sm font-semibold text-dl-text border-b border-dl-border pb-2">
            Report Contents & Verification Audit
          </h3>
          <div className="grid grid-cols-2 gap-3 font-mono tabular-nums">
            <div>
              <span className="text-dl-muted">Mission ID:</span>
              <div className="text-dl-text truncate">{mission.id}</div>
            </div>
            <div>
              <span className="text-dl-muted">Georef Source:</span>
              <div className="text-dl-text">{mission.georef_source.toUpperCase()}</div>
            </div>
            <div>
              <span className="text-dl-muted">Human/Confirmed Records:</span>
              <div className="inline-flex items-center gap-1 text-dl-green font-semibold mt-0.5">
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                {verifiedCount}
              </div>
            </div>
            <div>
              <span className="text-dl-muted">AI-Suggested (Pending):</span>
              <div
                className={`inline-flex items-center gap-1 font-semibold mt-0.5 ${
                  unverifiedCount > 0 ? 'text-dl-amber' : 'text-dl-green'
                }`}
              >
                {unverifiedCount > 0 ? (
                  <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {unverifiedCount}
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-dl-border space-y-1 text-dl-text">
            <div className="font-medium text-dl-text">Data Sources Included:</div>
            <div>· Detector: Ultralytics YOLOv8n ONNX</div>
            <div>· Multimodal Reasoning: {mission.assessment?.gemini_model || 'N/A'}</div>
            <div>· Map & Facilities: OpenStreetMap Overpass & OSRM</div>
            <div>· Weather: {mission.assessment?.weather?.source || 'Open-Meteo'}</div>
            <div>· Exposure: {mission.assessment?.population_exposure?.source || 'Gridded Model'}</div>
          </div>

          <div className="pt-2 border-t border-dl-border text-dl-amber flex items-start gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Uncertainty: {mission.assessment?.risk?.uncertainty_note || 'Operator verification required before field execution.'}
            </span>
          </div>
        </div>

        <div>
          <div className="text-xs font-medium text-dl-text mb-2">
            Embedded Annotated Frame Preview
          </div>
          {mission.annotated_image_url || mission.image_url ? (
            <img
              src={mission.annotated_image_url || mission.image_url!}
              alt="Annotated report preview"
              referrerPolicy="no-referrer"
              className="w-full aspect-video object-cover rounded border border-dl-border"
            />
          ) : (
            <div className="h-48 flex items-center justify-center bg-dl-bg border border-dl-border rounded text-xs text-dl-muted">
              No annotated frame generated
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
