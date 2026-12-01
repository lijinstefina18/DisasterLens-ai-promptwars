import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import sharp from 'sharp';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import { db, getMissionFull } from './server/db.ts';
import {
  detectObjectsInImage,
  processDroneVideo,
  renderAnnotatedImage,
} from './server/detector.ts';
import {
  parseDjiSrtTelemetry,
  parseExifTelemetry,
  projectNormalizedPixelToLatLon,
  type CameraTelemetry,
} from './server/georef.ts';
import { analyzeSarBackscatter, computeBeforeAfterDiff } from './server/imageAnalysis.ts';
import { runGeminiDisasterReasoning } from './server/gemini.ts';
import { runMissionOrchestrator } from './server/agents.ts';
import { createAndRunDemoMission } from './server/demoData.ts';
import { fetchGlobalDisasterEvents } from './server/externalData.ts';
import { runLiveEvaluation } from './server/evaluation.ts';

const PORT = 3000;
const UPLOAD_DIR = path.resolve(process.cwd(), 'uploads');
const SAMPLES_DIR = path.resolve(process.cwd(), 'samples');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(path.join(UPLOAD_DIR, 'annotated'), { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, '');
    cb(null, `${Date.now()}_${crypto.randomBytes(6).toString('hex')}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: 80 * 1024 * 1024, // 80 MB max
  },
});

function validateMagicBytes(filePath: string, kind: 'image' | 'video' | 'srt'): boolean {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, buf, 0, 16, 0);
    if (bytesRead < 4) return false;

    if (kind === 'srt') {
      const text = fs.readFileSync(filePath, 'utf8').slice(0, 500);
      return /\d+\s*\r?\n\d{2}:\d{2}/.test(text) || /latitude|GPS\(/i.test(text);
    }

    if (kind === 'image') {
      const isJpg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
      const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
      const isWebp = buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
      const isTiff =
        (buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a && buf[3] === 0x00) ||
        (buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00 && buf[3] === 0x2a);
      return isJpg || isPng || isWebp || isTiff;
    }

    // Video: MP4/MOV (`ftyp` at offset 4), WebM (`1A 45 DF A3`), AVI (`RIFF....AVI `)
    const ftyp = buf.toString('ascii', 4, 8);
    const isMp4OrMov = ftyp === 'ftyp' || ftyp === 'moov' || ftyp === 'wide';
    const isWebm = buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
    const isAvi = buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 11) === 'AVI';
    return isMp4OrMov || isWebm || isAvi;
  } finally {
    fs.closeSync(fd);
  }
}

function safeUnlink(p?: string) {
  if (!p) return;
  const resolved = path.resolve(p);
  if (resolved.startsWith(UPLOAD_DIR + path.sep) && fs.existsSync(resolved)) {
    fs.unlinkSync(resolved);
  }
}

async function startServer() {
  const app = express();
  app.use(cors({ origin: false }));
  app.use(express.json({ limit: '5mb' }));

  app.use('/uploads', express.static(UPLOAD_DIR));
  app.use('/samples', express.static(SAMPLES_DIR));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      gemini_configured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
      firms_configured: Boolean(process.env.NASA_FIRMS_MAP_KEY),
    });
  });

  app.get('/api/missions', (_req, res) => {
    const rows = db
      .prepare('SELECT id, name, mode, status, incident_lat, incident_lon, georef_source, edge_mode, created_at FROM missions ORDER BY created_at DESC LIMIT 25')
      .all();
    res.json({ missions: rows });
  });

  app.get('/api/missions/:id', (req, res) => {
    const mission = getMissionFull(req.params.id);
    if (!mission) return res.status(404).json({ error: 'Mission not found' });
    res.json({ mission });
  });

  app.post('/api/missions/demo', async (_req, res) => {
    try {
      const missionId = await createAndRunDemoMission();
      const mission = getMissionFull(missionId);
      res.json({ mission });
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Demo mission failed' });
    }
  });

  app.post(
    '/api/missions/upload',
    upload.fields([
      { name: 'image', maxCount: 1 },
      { name: 'beforeImage', maxCount: 1 },
      { name: 'video', maxCount: 1 },
      { name: 'srtFile', maxCount: 1 },
    ]),
    async (req, res) => {
      const files = req.files as Record<string, Express.Multer.File[]> | undefined;
      const imageFile = files?.image?.[0];
      const beforeFile = files?.beforeImage?.[0];
      const videoFile = files?.video?.[0];
      const srtFile = files?.srtFile?.[0];

      try {
        if (!imageFile && !videoFile) {
          return res.status(400).json({
            error: 'Upload an image (JPG, PNG, WEBP, TIFF) or drone video (MP4, MOV, WEBM, AVI).',
          });
        }

        if (imageFile && !validateMagicBytes(imageFile.path, 'image')) {
          safeUnlink(imageFile.path);
          return res.status(400).json({ error: 'Invalid image file signature. Supported: JPG, PNG, WEBP, TIFF.' });
        }
        if (beforeFile && !validateMagicBytes(beforeFile.path, 'image')) {
          safeUnlink(beforeFile.path);
          return res.status(400).json({ error: 'Invalid before-image file signature. Supported: JPG, PNG, WEBP, TIFF.' });
        }
        if (videoFile && !validateMagicBytes(videoFile.path, 'video')) {
          safeUnlink(videoFile.path);
          return res.status(400).json({ error: 'Invalid video file signature. Supported: MP4, MOV, WEBM, AVI.' });
        }
        if (srtFile && !validateMagicBytes(srtFile.path, 'srt')) {
          safeUnlink(srtFile.path);
          return res.status(400).json({ error: 'Invalid SRT telemetry format.' });
        }

        const isSar = req.body.isSar === 'true' || req.body.isSar === true;
        const edgeMode = req.body.edgeMode === 'true' || req.body.edgeMode === true;
        const missionName =
          typeof req.body.missionName === 'string' && req.body.missionName.trim()
            ? req.body.missionName.trim().slice(0, 120)
            : isSar
              ? `SAR Flood Survey — ${new Date().toLocaleTimeString()}`
              : videoFile
                ? `Drone Video Survey — ${new Date().toLocaleTimeString()}`
                : `Aerial Survey — ${new Date().toLocaleTimeString()}`;

        const missionId = `msn_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
        const now = new Date().toISOString();

        // Extract telemetry (EXIF -> SRT -> Operator Input)
        let extractedTel = null;
        if (imageFile) {
          extractedTel = await parseExifTelemetry(fs.readFileSync(imageFile.path));
        }
        if (!extractedTel && srtFile) {
          extractedTel = parseDjiSrtTelemetry(fs.readFileSync(srtFile.path, 'utf8'));
        }

        const parsedLat = parseFloat(req.body.incident_lat);
        const parsedLon = parseFloat(req.body.incident_lon);

        if (!extractedTel && (Number.isNaN(parsedLat) || Number.isNaN(parsedLon))) {
          safeUnlink(imageFile?.path);
          safeUnlink(beforeFile?.path);
          safeUnlink(videoFile?.path);
          safeUnlink(srtFile?.path);
          return res.status(422).json({
            needs_location: true,
            error: 'No GNSS EXIF or SRT telemetry found in uploaded media. Please enter the incident latitude and longitude.',
          });
        }

        const incidentLat = extractedTel?.lat ?? parsedLat;
        const incidentLon = extractedTel?.lon ?? parsedLon;
        const altitudeM =
          extractedTel?.altitude_m ??
          (!Number.isNaN(parseFloat(req.body.altitude_m)) ? parseFloat(req.body.altitude_m) : 85);
        const yawDeg =
          extractedTel?.yaw_deg ??
          (!Number.isNaN(parseFloat(req.body.yaw_deg)) ? parseFloat(req.body.yaw_deg) : 0);
        const pitchDeg =
          extractedTel?.pitch_deg ??
          (!Number.isNaN(parseFloat(req.body.pitch_deg)) ? parseFloat(req.body.pitch_deg) : 0);
        const rollDeg =
          extractedTel?.roll_deg ??
          (!Number.isNaN(parseFloat(req.body.roll_deg)) ? parseFloat(req.body.roll_deg) : 0);
        const focalLengthMm =
          extractedTel?.focal_length_mm ??
          (!Number.isNaN(parseFloat(req.body.focal_length_mm)) ? parseFloat(req.body.focal_length_mm) : 24);
        const sensorWidthMm = !Number.isNaN(parseFloat(req.body.sensor_width_mm))
          ? parseFloat(req.body.sensor_width_mm)
          : 13.2;
        const sensorHeightMm = !Number.isNaN(parseFloat(req.body.sensor_height_mm))
          ? parseFloat(req.body.sensor_height_mm)
          : 8.8;
        const georefSource = extractedTel?.source ?? 'estimated';

        db.prepare(
          `INSERT INTO missions (id, name, mode, status, incident_lat, incident_lon, altitude_m, yaw_deg, pitch_deg, roll_deg, focal_length_mm, sensor_width_mm, sensor_height_mm, georef_source, image_path, before_image_path, annotated_image_path, video_path, annotated_video_path, edge_mode, created_at)
           VALUES (?, ?, ?, 'processing', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, ?, ?)`
        ).run(
          missionId,
          missionName,
          isSar ? 'sar' : 'live',
          incidentLat,
          incidentLon,
          altitudeM,
          yawDeg,
          pitchDeg,
          rollDeg,
          focalLengthMm,
          sensorWidthMm,
          sensorHeightMm,
          georefSource,
          imageFile?.path || null,
          beforeFile?.path || null,
          videoFile?.path || null,
          edgeMode ? 1 : 0,
          now
        );

        let primaryBuffer: Buffer;
        let primaryMime = 'image/jpeg';
        let annotatedImagePath: string | null = null;
        let annotatedVideoPath: string | null = null;
        let videoStats: { frames_processed: number; unique_tracks: number; fps_processed: number } | null = null;

        const insertDet = db.prepare(
          `INSERT INTO detections (id, mission_id, object_class, bbox_json, confidence, lat, lon, timestamp, source_frame, track_id, georef_method, verification_status, provenance, damage_scale, hazard_type, notes)
           VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, 'AI-suggested', ?, 'none', NULL, ?)`
        );

        const georefMethodLabel =
          georefSource === 'exif'
            ? 'exif_telemetry_pinhole'
            : georefSource === 'srt'
              ? 'srt_telemetry_pinhole'
              : 'estimated_pinhole';

        if (videoFile) {
          const vidRes = await processDroneVideo(videoFile.path, missionId, {
            edgeMode,
            confThreshold: 0.28,
          });
          annotatedVideoPath = vidRes.annotatedVideoPath;
          annotatedImagePath = vidRes.previewFramePath;
          primaryBuffer = fs.readFileSync(vidRes.previewFramePath);
          videoStats = {
            frames_processed: vidRes.framesProcessed,
            unique_tracks: vidRes.uniqueTracks,
            fps_processed: vidRes.fpsProcessed,
          };

          for (const det of vidRes.uniqueDetections) {
            insertDet.run(
              crypto.randomUUID(),
              missionId,
              det.object_class,
              JSON.stringify(det.bbox),
              det.confidence,
              now,
              det.source_frame || 'video_track',
              det.track_id ?? null,
              georefMethodLabel,
              'yolo_onnx',
              `Tracked across video (${vidRes.framesProcessed} frames${edgeMode ? ', Edge Mode' : ''})`
            );
          }

          db.prepare(
            'UPDATE missions SET image_path = ?, annotated_image_path = ?, annotated_video_path = ?, video_stats_json = ? WHERE id = ?'
          ).run(
            vidRes.previewFramePath,
            annotatedImagePath,
            annotatedVideoPath,
            JSON.stringify(videoStats),
            missionId
          );
        } else {
          // Convert TIFF or non-JPEG cleanly for Gemini / rendering if needed
          const rawImgBuf = fs.readFileSync(imageFile!.path);
          primaryBuffer = await sharp(rawImgBuf).jpeg({ quality: 90 }).toBuffer();

          if (!isSar) {
            const detRes = await detectObjectsInImage(primaryBuffer, {
              confThreshold: 0.28,
              edgeMode,
              sourceFrame: path.basename(imageFile!.originalname),
            });

            for (const det of detRes.detections) {
              insertDet.run(
                crypto.randomUUID(),
                missionId,
                det.object_class,
                JSON.stringify(det.bbox),
                det.confidence,
                now,
                det.source_frame || 'frame_0001',
                null,
                georefMethodLabel,
                'yolo_onnx',
                `YOLOv8n ONNX inference (${detRes.latencyMs}ms${edgeMode ? ', Edge Mode' : ''})`
              );
            }

            annotatedImagePath = path.resolve(
              process.cwd(),
              'uploads/annotated',
              `${missionId}_annotated.jpg`
            );
            await renderAnnotatedImage(primaryBuffer, detRes.detections, annotatedImagePath);
            db.prepare('UPDATE missions SET annotated_image_path = ? WHERE id = ?').run(
              annotatedImagePath,
              missionId
            );
          }
        }

        // Before/After pixel diff
        let changeDiff = null;
        if (beforeFile) {
          const beforeBuf = await sharp(fs.readFileSync(beforeFile.path)).jpeg({ quality: 90 }).toBuffer();
          changeDiff = await computeBeforeAfterDiff(beforeBuf, primaryBuffer, missionId);
        }

        // SAR backscatter flood mapping
        let sarAnalysis = null;
        if (isSar) {
          sarAnalysis = await analyzeSarBackscatter(primaryBuffer, missionId);
          db.prepare('UPDATE missions SET annotated_image_path = ? WHERE id = ?').run(
            path.resolve(process.cwd(), sarAnalysis.mask_image_url!.replace(/^\//, '')),
            missionId
          );
        }

        // Gemini multimodal disaster reasoning
        const beforeBufForGemini = beforeFile
          ? await sharp(fs.readFileSync(beforeFile.path)).jpeg({ quality: 85 }).toBuffer()
          : undefined;
        const geminiRes = await runGeminiDisasterReasoning(primaryBuffer, primaryMime, {
          beforeBuffer: beforeBufForGemini,
          isSar,
        });

        // Build flood polygon GeoJSON if Gemini identified flood polygon
        let floodGeoJson = null;
        if (geminiRes.data.flood_polygon_norm.length >= 3) {
          const camTel: CameraTelemetry = {
            lat: incidentLat,
            lon: incidentLon,
            altitude_m: altitudeM,
            yaw_deg: yawDeg,
            pitch_deg: pitchDeg,
            roll_deg: rollDeg,
            focal_length_mm: focalLengthMm,
            sensor_width_mm: sensorWidthMm,
            sensor_height_mm: sensorHeightMm,
            image_width_px: 1280,
            image_height_px: 720,
            source: georefSource,
          };
          const ring = geminiRes.data.flood_polygon_norm.map(([nx, ny]) => {
            const p = projectNormalizedPixelToLatLon(nx, ny, camTel);
            return [p.lon, p.lat];
          });
          ring.push(ring[0]);
          floodGeoJson = {
            type: 'Feature',
            properties: {
              source: isSar ? 'SAR + Gemini Flood Extent' : 'Gemini Multimodal Flood Extent',
              georef_method: georefMethodLabel,
            },
            geometry: {
              type: 'Polygon',
              coordinates: [ring],
            },
          };
        }

        db.prepare(
          `INSERT INTO assessments (id, mission_id, gemini_model, summary, hazards_json, flood_polygon_geojson, building_damages_json, change_diff_json, sar_analysis_json, raw_source, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          missionId,
          geminiRes.model,
          geminiRes.data.summary,
          JSON.stringify(geminiRes.data.hazards),
          floodGeoJson ? JSON.stringify(floodGeoJson) : null,
          JSON.stringify(geminiRes.data.building_damages),
          changeDiff ? JSON.stringify(changeDiff) : null,
          sarAnalysis ? JSON.stringify(sarAnalysis) : null,
          geminiRes.source,
          now
        );

        // Run modular 5-agent orchestrator
        const teams = Math.max(1, parseInt(req.body.teams, 10) || 4);
        const boats = Math.max(0, parseInt(req.body.boats, 10) || 3);
        const ambulances = Math.max(0, parseInt(req.body.ambulances, 10) || 2);
        await runMissionOrchestrator(missionId, { teams, boats, ambulances });

        const mission = getMissionFull(missionId);
        res.json({ mission, gemini_error: geminiRes.error || null });
      } catch (err: unknown) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Upload processing failed' });
      }
    }
  );

  // Operator confirm / reject / edit detection
  const DetectionPatchSchema = z.object({
    verification_status: z.enum(['AI-suggested', 'confirmed', 'human-verified', 'rejected']).optional(),
    object_class: z.string().min(1).max(40).optional(),
    damage_scale: z.enum(['none', 'minor', 'major', 'destroyed']).optional(),
    notes: z.string().max(400).optional(),
    bbox: z
      .object({
        x1: z.number().min(0).max(1),
        y1: z.number().min(0).max(1),
        x2: z.number().min(0).max(1),
        y2: z.number().min(0).max(1),
      })
      .optional(),
  });

  app.patch('/api/missions/:missionId/detections/:detId', async (req, res) => {
    const parsed = DetectionPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid detection update payload' });
    }
    const existing = db
      .prepare('SELECT * FROM detections WHERE id = ? AND mission_id = ?')
      .get(req.params.detId, req.params.missionId) as Record<string, any> | undefined;
    if (!existing) return res.status(404).json({ error: 'Detection not found' });

    const data = parsed.data;
    const nextClass = data.object_class ?? existing.object_class;
    const nextStatus = data.verification_status ?? existing.verification_status;
    const nextDamage = data.damage_scale ?? existing.damage_scale;
    const nextNotes = data.notes !== undefined ? data.notes : existing.notes;
    const nextBbox = data.bbox ? JSON.stringify(data.bbox) : existing.bbox_json;
    const nextProv =
      data.object_class || data.bbox ? 'human_edited' : existing.provenance;

    db.prepare(
      `UPDATE detections SET object_class = ?, verification_status = ?, damage_scale = ?, notes = ?, bbox_json = ?, provenance = ?
       WHERE id = ? AND mission_id = ?`
    ).run(nextClass, nextStatus, nextDamage, nextNotes, nextBbox, nextProv, req.params.detId, req.params.missionId);

    // Refresh VerificationAgent audit counts
    const mission = getMissionFull(req.params.missionId);
    res.json({ mission });
  });

  // Update telemetry / incident location and re-run pinhole georeferencing + agents
  const GeorefSchema = z.object({
    incident_lat: z.number().min(-90).max(90),
    incident_lon: z.number().min(-180).max(180),
    altitude_m: z.number().min(2).max(15000),
    yaw_deg: z.number().min(-360).max(360),
    pitch_deg: z.number().min(0).max(85),
    roll_deg: z.number().min(-45).max(45),
    focal_length_mm: z.number().min(2).max(300),
    sensor_width_mm: z.number().min(1).max(60),
    sensor_height_mm: z.number().min(1).max(60),
  });

  app.post('/api/missions/:missionId/georef', async (req, res) => {
    const parsed = GeorefSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid telemetry values' });
    const d = parsed.data;

    db.prepare(
      `UPDATE missions SET incident_lat = ?, incident_lon = ?, altitude_m = ?, yaw_deg = ?, pitch_deg = ?, roll_deg = ?, focal_length_mm = ?, sensor_width_mm = ?, sensor_height_mm = ?
       WHERE id = ?`
    ).run(
      d.incident_lat,
      d.incident_lon,
      d.altitude_m,
      d.yaw_deg,
      d.pitch_deg,
      d.roll_deg,
      d.focal_length_mm,
      d.sensor_width_mm,
      d.sensor_height_mm,
      req.params.missionId
    );

    const planRow = db
      .prepare('SELECT resources_input_json FROM response_plans WHERE mission_id = ?')
      .get(req.params.missionId) as { resources_input_json?: string } | undefined;
    const resources = planRow?.resources_input_json
      ? JSON.parse(planRow.resources_input_json)
      : { teams: 4, boats: 3, ambulances: 2 };

    await runMissionOrchestrator(req.params.missionId, resources);
    const mission = getMissionFull(req.params.missionId);
    res.json({ mission });
  });

  // Re-run agent orchestrator with updated available resources
  const ReplanSchema = z.object({
    teams: z.number().int().min(0).max(500),
    boats: z.number().int().min(0).max(500),
    ambulances: z.number().int().min(0).max(500),
  });

  app.post('/api/missions/:missionId/replan', async (req, res) => {
    const parsed = ReplanSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid resource counts' });
    await runMissionOrchestrator(req.params.missionId, parsed.data);
    const mission = getMissionFull(req.params.missionId);
    res.json({ mission });
  });

  // Operator approve / reject / modify priority zone recommendation
  const ZonePatchSchema = z.object({
    approval_status: z.enum(['pending', 'approved', 'rejected', 'modified']),
    recommended_action: z.string().max(400).optional(),
    operator_notes: z.string().max(400).optional(),
  });

  app.patch('/api/missions/:missionId/plan/zones/:zoneId', (req, res) => {
    const parsed = ZonePatchSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid zone approval payload' });

    const planRow = db
      .prepare('SELECT priority_zones_json FROM response_plans WHERE mission_id = ?')
      .get(req.params.missionId) as { priority_zones_json: string } | undefined;
    if (!planRow) return res.status(404).json({ error: 'Response plan not found' });

    const zones = JSON.parse(planRow.priority_zones_json) as any[];
    const updated = zones.map((z) =>
      z.id === req.params.zoneId
        ? {
            ...z,
            approval_status: parsed.data.approval_status,
            recommended_action: parsed.data.recommended_action ?? z.recommended_action,
            operator_notes: parsed.data.operator_notes ?? z.operator_notes,
          }
        : z
    );

    db.prepare('UPDATE response_plans SET priority_zones_json = ? WHERE mission_id = ?').run(
      JSON.stringify(updated),
      req.params.missionId
    );
    res.json({ mission: getMissionFull(req.params.missionId) });
  });

  // Operator approve/edit bilingual responder alert (never auto-sends)
  const AlertApproveSchema = z.object({
    english: z.string().min(5).max(2000),
    hindi: z.string().min(5).max(2000),
    approved: z.boolean(),
  });

  app.post('/api/missions/:missionId/plan/approve-alert', (req, res) => {
    const parsed = AlertApproveSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid alert payload' });

    db.prepare('UPDATE response_plans SET alerts_json = ? WHERE mission_id = ?').run(
      JSON.stringify({
        english: parsed.data.english,
        hindi: parsed.data.hindi,
        approved: parsed.data.approved,
        approved_at: parsed.data.approved ? new Date().toISOString() : null,
      }),
      req.params.missionId
    );
    res.json({ mission: getMissionFull(req.params.missionId) });
  });

  // Exports: CSV, GeoJSON, JSON
  app.get('/api/missions/:missionId/export/csv', (req, res) => {
    const mission = getMissionFull(req.params.missionId);
    if (!mission) return res.status(404).json({ error: 'Mission not found' });

    const header = [
      'object_class',
      'bbox',
      'lat',
      'lon',
      'timestamp',
      'confidence',
      'source_frame',
      'track_id',
      'georef_method',
      'verification_status',
      'provenance',
      'damage_scale',
    ].join(',');

    const rows = mission.detections.map((d) =>
      [
        csvCell(d.object_class),
        csvCell(`[${d.bbox.x1},${d.bbox.y1},${d.bbox.x2},${d.bbox.y2}]`),
        d.lat ?? '',
        d.lon ?? '',
        csvCell(d.timestamp),
        d.confidence,
        csvCell(d.source_frame),
        d.track_id ?? '',
        csvCell(d.georef_method),
        csvCell(d.verification_status),
        csvCell(d.provenance),
        csvCell(d.damage_scale),
      ].join(',')
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="disasterlens_${mission.id}_detections.csv"`);
    res.send([header, ...rows].join('\n'));
  });

  app.get('/api/missions/:missionId/export/geojson', (req, res) => {
    const mission = getMissionFull(req.params.missionId);
    if (!mission) return res.status(404).json({ error: 'Mission not found' });

    const features: any[] = mission.detections
      .filter((d) => d.lat !== null && d.lon !== null)
      .map((d) => ({
        type: 'Feature',
        properties: {
          id: d.id,
          object_class: d.object_class,
          bbox: d.bbox,
          confidence: d.confidence,
          timestamp: d.timestamp,
          source_frame: d.source_frame,
          track_id: d.track_id,
          georef_method: d.georef_method,
          verification_status: d.verification_status,
          provenance: d.provenance,
          damage_scale: d.damage_scale,
        },
        geometry: {
          type: 'Point',
          coordinates: [d.lon, d.lat],
        },
      }));

    if (mission.assessment?.flood_polygon_geojson) {
      features.push(mission.assessment.flood_polygon_geojson);
    }

    for (const z of mission.response_plan?.priority_zones || []) {
      features.push({
        type: 'Feature',
        properties: {
          feature_type: 'priority_zone',
          rank: z.rank,
          name: z.name,
          severity: z.severity,
          approval_status: z.approval_status,
        },
        geometry: {
          type: 'Point',
          coordinates: [z.lon, z.lat],
        },
      });
    }

    res.setHeader('Content-Type', 'application/geo+json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="disasterlens_${mission.id}.geojson"`);
    res.json({
      type: 'FeatureCollection',
      metadata: {
        mission_id: mission.id,
        mission_name: mission.name,
        exported_at: new Date().toISOString(),
        disclaimer: 'AI assessment outputs require human operator verification.',
      },
      features,
    });
  });

  app.get('/api/missions/:missionId/export/json', (req, res) => {
    const mission = getMissionFull(req.params.missionId);
    if (!mission) return res.status(404).json({ error: 'Mission not found' });

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="disasterlens_${mission.id}_report.json"`);
    res.json({
      exported_at: new Date().toISOString(),
      disclaimer: 'AI recommendations are not official instructions; verify before field dispatch.',
      mission,
    });
  });

  // Global Monitor (live USGS + NASA FIRMS/EONET)
  app.get('/api/global-events', async (req, res) => {
    const tf = (['24h', '7d', '30d', 'year'].includes(String(req.query.timeframe))
      ? req.query.timeframe
      : '7d') as '24h' | '7d' | '30d' | 'year';
    const type = (['all', 'earthquake', 'wildfire', 'flood_storm'].includes(String(req.query.type))
      ? req.query.type
      : 'all') as 'all' | 'earthquake' | 'wildfire' | 'flood_storm';

    const data = await fetchGlobalDisasterEvents(tf, type);
    res.json(data);
  });

  // Evaluation benchmark
  app.get('/api/evaluation', async (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM evaluation_runs ORDER BY created_at DESC LIMIT 6')
      .all() as any[];

    if (rows.length === 0) {
      const initial = await runLiveEvaluation(false);
      return res.json({ latest: initial, history: [initial] });
    }

    const mapped = rows.map((r) => ({
      id: r.id,
      edge_mode: Boolean(r.edge_mode),
      precision: r.precision,
      recall: r.recall,
      f1_score: r.f1_score,
      mean_pos_error_m: r.mean_pos_error_m,
      target_pos_error_m: r.target_pos_error_m,
      fps: r.fps,
      latency_ms: r.latency_ms,
      model_size_mb: r.model_size_mb,
      sample_count: r.sample_count,
      details: JSON.parse(r.details_json),
      created_at: r.created_at,
    }));

    res.json({ latest: mapped[0], history: mapped });
  });

  app.post('/api/evaluation/run', async (req, res) => {
    try {
      const edgeMode = req.body?.edgeMode === true;
      const result = await runLiveEvaluation(edgeMode);
      res.json({ result });
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Evaluation failed' });
    }
  });

  // Vite dev middleware or static production build
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DisasterLens AI server running on http://0.0.0.0:${PORT}`);
  });
}

function csvCell(val: unknown): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

startServer();
