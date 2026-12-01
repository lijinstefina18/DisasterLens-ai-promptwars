import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { MissionDetail } from '../types';

async function urlToDataUrl(url: string): Promise<string | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export async function exportMissionPdfReport(mission: MissionDetail): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  // Header
  doc.setFillColor(7, 11, 20);
  doc.rect(0, 0, 210, 28, 'F');
  doc.setTextColor(248, 250, 252);
  doc.setFontSize(16);
  doc.text('DisasterLens AI — Incident Assessment Report', 14, 13);
  doc.setFontSize(9);
  doc.setTextColor(148, 163, 184);
  doc.text(
    `Mission: ${mission.name} | Generated: ${new Date().toISOString()}`,
    14,
    20
  );
  doc.text(
    'NOTICE: AI recommendations require human operator verification and are not official instructions.',
    14,
    25
  );

  let y = 35;
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(11);
  doc.text('1. Telemetry & Georeferencing Metadata', 14, y);
  y += 5;
  doc.setFontSize(9);
  doc.text(
    `Incident Center: ${mission.incident_lat.toFixed(6)}, ${mission.incident_lon.toFixed(6)} | Source: ${mission.georef_source.toUpperCase()} | Alt: ${mission.altitude_m}m | Y/P/R: ${mission.yaw_deg}/${mission.pitch_deg}/${mission.roll_deg} deg`,
    14,
    y
  );
  y += 7;

  // Embedded Annotated Image if available
  const imgUrl = mission.annotated_image_url || mission.image_url;
  if (imgUrl) {
    const dataUrl = await urlToDataUrl(imgUrl);
    if (dataUrl) {
      doc.addImage(dataUrl, 'JPEG', 14, y, 182, 82);
      y += 88;
    }
  }

  // Assessment Summary & Risk
  if (mission.assessment) {
    doc.setFontSize(11);
    doc.text('2. Multimodal Assessment & Risk Score', 14, y);
    y += 5;
    doc.setFontSize(9);
    const summaryLines = doc.splitTextToSize(
      `Model: ${mission.assessment.gemini_model} | ${mission.assessment.summary}`,
      182
    );
    doc.text(summaryLines, 14, y);
    y += summaryLines.length * 4.2 + 3;

    if (mission.assessment.risk) {
      doc.text(
        `Overall Risk: ${mission.assessment.risk.overall_score}/100 (${mission.assessment.risk.level}) | Confidence: ${(mission.assessment.risk.confidence * 100).toFixed(0)}%`,
        14,
        y
      );
      y += 5;
      doc.text(
        doc.splitTextToSize(`Uncertainty: ${mission.assessment.risk.uncertainty_note}`, 182),
        14,
        y
      );
      y += 8;
    }
  }

  // Detections Table
  autoTable(doc, {
    startY: y,
    head: [['Class', 'Conf', 'Lat / Lon', 'Georef Method', 'Provenance', 'Status']],
    body: mission.detections.slice(0, 35).map((d) => [
      d.object_class + (d.track_id ? ` #${d.track_id}` : ''),
      `${(d.confidence * 100).toFixed(0)}%`,
      d.lat !== null && d.lon !== null ? `${d.lat.toFixed(5)}, ${d.lon.toFixed(5)}` : 'N/A',
      d.georef_method,
      d.provenance,
      d.verification_status,
    ]),
    styles: { fontSize: 7.5 },
    headStyles: { fillColor: [15, 23, 42] },
  });

  // Response Plan Table on next section
  const lastY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || y + 20;
  if (mission.response_plan && mission.response_plan.priority_zones.length > 0) {
    autoTable(doc, {
      startY: lastY + 8,
      head: [['Rank', 'Priority Zone', 'Severity', 'Coordinates', 'Approval Status', 'AI Action (Unverified)']],
      body: mission.response_plan.priority_zones.map((z) => [
        `#${z.rank}`,
        z.name,
        z.severity,
        `${z.lat.toFixed(5)}, ${z.lon.toFixed(5)}`,
        z.approval_status,
        z.recommended_action,
      ]),
      styles: { fontSize: 7.5 },
      headStyles: { fillColor: [8, 145, 178] },
    });
  }

  // Data sources & Disclaimers
  const finalY =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || lastY) + 10;
  doc.setFontSize(8.5);
  const sourcesText = [
    `Data Sources: YOLOv8n ONNX Object Detector | ${mission.assessment?.gemini_model || 'Gemini'} | ${mission.assessment?.weather?.source || 'Open-Meteo'} | ${mission.assessment?.population_exposure?.source || 'Population Model'} | OpenStreetMap Overpass & OSRM`,
    `Population Exposure Estimate: ${mission.assessment?.population_exposure?.estimated_population ?? 'N/A'} (${mission.assessment?.population_exposure?.label ?? ''})`,
  ];
  doc.text(doc.splitTextToSize(sourcesText.join('\n'), 182), 14, Math.min(finalY, 276));

  doc.save(`disasterlens_${mission.id}_report.pdf`);
}
