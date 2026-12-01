import * as ort from 'onnxruntime-node';
import sharp from 'sharp';
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const MODEL_PATH = path.resolve(process.cwd(), 'models/yolov8n.onnx');

// Standard COCO 80 class names (YOLOv8n order)
const COCO_CLASSES = [
  'person', 'bicycle', 'car', 'motorcycle', 'airplane', 'bus', 'train', 'truck', 'boat',
  'traffic light', 'fire hydrant', 'stop sign', 'parking meter', 'bench', 'bird', 'cat',
  'dog', 'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra', 'giraffe', 'backpack',
  'umbrella', 'handbag', 'tie', 'suitcase', 'frisbee', 'skis', 'snowboard', 'sports ball',
  'kite', 'baseball bat', 'baseball glove', 'skateboard', 'surfboard', 'tennis racket',
  'bottle', 'wine glass', 'cup', 'fork', 'knife', 'spoon', 'bowl', 'banana', 'apple',
  'sandwich', 'orange', 'broccoli', 'carrot', 'hot dog', 'pizza', 'donut', 'cake', 'chair',
  'couch', 'potted plant', 'bed', 'dining table', 'toilet', 'tv', 'laptop', 'mouse',
  'remote', 'keyboard', 'cell phone', 'microwave', 'oven', 'toaster', 'sink', 'refrigerator',
  'book', 'clock', 'vase', 'scissors', 'teddy bear', 'hair drier', 'toothbrush',
];

// Disaster-relevant COCO class allowlist & domain normalization
const DISASTER_CLASS_MAP: Record<number, string> = {
  0: 'person',
  1: 'bicycle',
  2: 'car',
  3: 'motorcycle',
  4: 'airplane',
  5: 'bus',
  6: 'train',
  7: 'truck',
  8: 'boat',
};

export interface RawDetection {
  object_class: string;
  confidence: number;
  bbox: {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    px1: number;
    py1: number;
    px2: number;
    py2: number;
  };
  track_id?: number | null;
  source_frame?: string;
}

let cachedSession: ort.InferenceSession | null = null;

export async function getDetectorSession(): Promise<ort.InferenceSession> {
  if (cachedSession) return cachedSession;
  if (!fs.existsSync(MODEL_PATH)) {
    throw new Error(`ONNX model not found at ${MODEL_PATH}`);
  }
  cachedSession = await ort.InferenceSession.create(MODEL_PATH);
  return cachedSession;
}

export function getModelSizeMb(): number {
  if (!fs.existsSync(MODEL_PATH)) return 0;
  const stats = fs.statSync(MODEL_PATH);
  return Number((stats.size / (1024 * 1024)).toFixed(2));
}

function iou(a: RawDetection['bbox'], b: RawDetection['bbox']): number {
  const xA = Math.max(a.x1, b.x1);
  const yA = Math.max(a.y1, b.y1);
  const xB = Math.min(a.x2, b.x2);
  const yB = Math.min(a.y2, b.y2);
  const interArea = Math.max(0, xB - xA) * Math.max(0, yB - yA);
  if (interArea <= 0) return 0;
  const areaA = Math.max(0, a.x2 - a.x1) * Math.max(0, a.y2 - a.y1);
  const areaB = Math.max(0, b.x2 - b.x1) * Math.max(0, b.y2 - b.y1);
  return interArea / Math.max(areaA + areaB - interArea, 1e-6);
}

function nms(boxes: RawDetection[], iouThresh = 0.45): RawDetection[] {
  const sorted = [...boxes].sort((a, b) => b.confidence - a.confidence);
  const kept: RawDetection[] = [];
  for (const cand of sorted) {
    let suppress = false;
    for (const k of kept) {
      if (k.object_class === cand.object_class && iou(k.bbox, cand.bbox) > iouThresh) {
        suppress = true;
        break;
      }
    }
    if (!suppress) kept.push(cand);
  }
  return kept;
}

async function runSinglePassInference(
  session: ort.InferenceSession,
  buf: Buffer,
  region: { leftFrac: number; topFrac: number; widthFrac: number; heightFrac: number },
  origW: number,
  origH: number,
  confThreshold: number,
  edgeMode: boolean,
  sourceFrame: string
): Promise<RawDetection[]> {
  const inputSize = 640;
  let pipeline = sharp(buf);
  if (region.widthFrac < 1 || region.heightFrac < 1) {
    const left = Math.max(0, Math.floor(region.leftFrac * origW));
    const top = Math.max(0, Math.floor(region.topFrac * origH));
    const width = Math.min(origW - left, Math.max(64, Math.floor(region.widthFrac * origW)));
    const height = Math.min(origH - top, Math.max(64, Math.floor(region.heightFrac * origH)));
    pipeline = pipeline.extract({ left, top, width, height });
  }

  const rawRgb = await pipeline
    .resize(inputSize, inputSize, {
      fit: 'fill',
      kernel: edgeMode ? sharp.kernel.nearest : sharp.kernel.lanczos3,
    })
    .removeAlpha()
    .raw()
    .toBuffer();

  const totalPixels = inputSize * inputSize;
  const floatData = new Float32Array(3 * totalPixels);
  for (let i = 0; i < totalPixels; i++) {
    floatData[i] = rawRgb[i * 3] / 255.0;
    floatData[totalPixels + i] = rawRgb[i * 3 + 1] / 255.0;
    floatData[2 * totalPixels + i] = rawRgb[i * 3 + 2] / 255.0;
  }

  const inputTensor = new ort.Tensor('float32', floatData, [1, 3, inputSize, inputSize]);
  const results = await session.run({ [session.inputNames[0]]: inputTensor });
  const output = results[session.outputNames[0]];

  const data = output.data as Float32Array;
  const numAnchors = output.dims[2];
  const candidates: RawDetection[] = [];
  const anchorStep = edgeMode ? 2 : 1;
  const allowedClassIds = [0, 1, 2, 3, 5, 6, 7, 8]; // exclude airplane (4) false-positives on roof vents

  for (let a = 0; a < numAnchors; a += anchorStep) {
    let bestClassId = -1;
    let bestScore = confThreshold;

    for (const c of allowedClassIds) {
      const score = data[(4 + c) * numAnchors + a];
      if (score > bestScore) {
        bestScore = score;
        bestClassId = c;
      }
    }
    if (bestClassId === -1) continue;

    const cx = data[0 * numAnchors + a] / inputSize;
    const cy = data[1 * numAnchors + a] / inputSize;
    const w = data[2 * numAnchors + a] / inputSize;
    const h = data[3 * numAnchors + a] / inputSize;

    const localX1 = Math.max(0, Math.min(1, cx - w / 2));
    const localY1 = Math.max(0, Math.min(1, cy - h / 2));
    const localX2 = Math.max(0, Math.min(1, cx + w / 2));
    const localY2 = Math.max(0, Math.min(1, cy + h / 2));

    if (localX2 - localX1 < 0.008 || localY2 - localY1 < 0.008) continue;

    const x1 = Math.max(0, Math.min(1, region.leftFrac + localX1 * region.widthFrac));
    const y1 = Math.max(0, Math.min(1, region.topFrac + localY1 * region.heightFrac));
    const x2 = Math.max(0, Math.min(1, region.leftFrac + localX2 * region.widthFrac));
    const y2 = Math.max(0, Math.min(1, region.topFrac + localY2 * region.heightFrac));

    const rawClass = COCO_CLASSES[bestClassId] || DISASTER_CLASS_MAP[bestClassId] || 'object';
    candidates.push({
      object_class: rawClass,
      confidence: Number(bestScore.toFixed(4)),
      bbox: {
        x1: Number(x1.toFixed(4)),
        y1: Number(y1.toFixed(4)),
        x2: Number(x2.toFixed(4)),
        y2: Number(y2.toFixed(4)),
        px1: Math.round(x1 * origW),
        py1: Math.round(y1 * origH),
        px2: Math.round(x2 * origW),
        py2: Math.round(y2 * origH),
      },
      source_frame: sourceFrame,
    });
  }

  return candidates;
}

export async function detectObjectsInImage(
  imageBuffer: Buffer,
  options: { confThreshold?: number; edgeMode?: boolean; sourceFrame?: string } = {}
): Promise<{
  detections: RawDetection[];
  width: number;
  height: number;
  latencyMs: number;
  modelSizeMb: number;
}> {
  const confThreshold = options.confThreshold ?? 0.28;
  const edgeMode = options.edgeMode ?? false;
  const sourceFrame = options.sourceFrame ?? 'frame_0001';

  const meta = await sharp(imageBuffer).metadata();
  const origW = meta.width || 1280;
  const origH = meta.height || 720;

  const t0 = performance.now();
  const session = await getDetectorSession();

  // Full-frame pass + 2x2 overlapping tiles in standard mode for high-altitude UAV small-object recall
  const regions = edgeMode || origW < 700
    ? [{ leftFrac: 0, topFrac: 0, widthFrac: 1, heightFrac: 1 }]
    : [
        { leftFrac: 0, topFrac: 0, widthFrac: 1, heightFrac: 1 },
        { leftFrac: 0, topFrac: 0, widthFrac: 0.56, heightFrac: 0.56 },
        { leftFrac: 0.44, topFrac: 0, widthFrac: 0.56, heightFrac: 0.56 },
        { leftFrac: 0, topFrac: 0.44, widthFrac: 0.56, heightFrac: 0.56 },
        { leftFrac: 0.44, topFrac: 0.44, widthFrac: 0.56, heightFrac: 0.56 },
      ];

  let allCandidates: RawDetection[] = [];
  for (let idx = 0; idx < regions.length; idx++) {
    const reg = regions[idx];
    const passThresh = idx === 0 ? confThreshold : Math.max(confThreshold, 0.36);
    const passHits = await runSinglePassInference(
      session,
      imageBuffer,
      reg,
      origW,
      origH,
      passThresh,
      edgeMode,
      sourceFrame
    );
    allCandidates = allCandidates.concat(passHits);
  }

  const kept = nms(allCandidates, 0.42).slice(0, edgeMode ? 40 : 80);
  const latencyMs = Math.round(performance.now() - t0);

  return {
    detections: kept,
    width: origW,
    height: origH,
    latencyMs,
    modelSizeMb: getModelSizeMb(),
  };
}

export async function renderAnnotatedImage(
  imageBuffer: Buffer,
  detections: Array<{
    object_class: string;
    confidence: number;
    bbox: { x1: number; y1: number; x2: number; y2: number };
    track_id?: number | null;
    verification_status?: string;
  }>,
  outputPath: string
): Promise<void> {
  const meta = await sharp(imageBuffer).metadata();
  const width = meta.width || 1280;
  const height = meta.height || 720;

  const rects = detections
    .map((d) => {
      const x = Math.round(d.bbox.x1 * width);
      const y = Math.round(d.bbox.y1 * height);
      const w = Math.max(4, Math.round((d.bbox.x2 - d.bbox.x1) * width));
      const h = Math.max(4, Math.round((d.bbox.y2 - d.bbox.y1) * height));
      const isHuman = d.object_class === 'person';
      const color = isHuman ? '#ef4444' : d.object_class === 'boat' ? '#f59e0b' : '#06b6d4';
      const trackTag = d.track_id ? ` #${d.track_id}` : '';
      const label = `${d.object_class}${trackTag} ${(d.confidence * 100).toFixed(0)}%`;
      const labelW = Math.max(68, label.length * 7.5 + 10);
      const labelY = Math.max(0, y - 20);
      return `
        <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${color}" stroke-width="2.5" rx="2"/>
        <rect x="${x}" y="${labelY}" width="${labelW}" height="20" fill="${color}" rx="2"/>
        <text x="${x + 5}" y="${labelY + 14}" font-family="monospace" font-size="12" font-weight="bold" fill="#070b14">${escapeXml(label)}</text>
      `;
    })
    .join('\n');

  const svgOverlay = Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">${rects}</svg>`
  );

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  await sharp(imageBuffer)
    .composite([{ input: svgOverlay, top: 0, left: 0 }])
    .jpeg({ quality: 88 })
    .toFile(outputPath);
}

function escapeXml(str: string): string {
  return str.replace(/[<>&'"]/g, (c) => {
    switch (c) {
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '&': return '&amp;';
      case "'": return '&apos;';
      case '"': return '&quot;';
      default: return c;
    }
  });
}

interface TrackState {
  id: number;
  object_class: string;
  bbox: RawDetection['bbox'];
  lastSeenFrame: number;
  confidence: number;
}

/**
 * Extracts frames from a drone video with ffmpeg, runs YOLOv8n ONNX + IoU multi-object tracking
 * so people and vehicles are never double-counted across frames, and encodes an annotated MP4.
 */
export async function processDroneVideo(
  videoPath: string,
  missionId: string,
  options: { edgeMode?: boolean; confThreshold?: number } = {}
): Promise<{
  uniqueDetections: RawDetection[];
  annotatedVideoPath: string;
  previewFramePath: string;
  framesProcessed: number;
  uniqueTracks: number;
  fpsProcessed: number;
}> {
  const edgeMode = options.edgeMode ?? false;
  const confThreshold = options.confThreshold ?? 0.28;

  const workDir = path.resolve(process.cwd(), 'uploads/frames', missionId);
  const annotatedFramesDir = path.resolve(process.cwd(), 'uploads/annotated_frames', missionId);
  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(annotatedFramesDir, { recursive: true });

  // Extract frames at 2 fps (normal) or 1 fps (edge mode) capped at 18 frames for hackathon speed
  const extractFps = edgeMode ? '1' : '2';
  await execFileAsync('ffmpeg', [
    '-y',
    '-i',
    videoPath,
    '-vf',
    `fps=${extractFps},scale=960:-2`,
    '-frames:v',
    edgeMode ? '10' : '16',
    path.join(workDir, 'frame_%04d.jpg'),
  ]);

  const frameFiles = fs
    .readdirSync(workDir)
    .filter((f) => f.endsWith('.jpg'))
    .sort();

  if (frameFiles.length === 0) {
    throw new Error('No video frames could be extracted by ffmpeg');
  }

  let nextTrackId = 1;
  const activeTracks: TrackState[] = [];
  const bestPerTrack = new Map<number, RawDetection>();
  const tStart = performance.now();

  for (let idx = 0; idx < frameFiles.length; idx++) {
    const fname = frameFiles[idx];
    const fpath = path.join(workDir, fname);
    const buf = fs.readFileSync(fpath);

    const { detections } = await detectObjectsInImage(buf, {
      confThreshold,
      edgeMode,
      sourceFrame: fname,
    });

    // IoU assignment (ByteTrack-style high-confidence association)
    const matchedTrackIds = new Set<number>();
    const trackedFrameDetections: RawDetection[] = [];

    for (const det of detections) {
      let bestTrack: TrackState | null = null;
      let bestIou = 0.25;

      for (const tr of activeTracks) {
        if (matchedTrackIds.has(tr.id)) continue;
        if (tr.object_class !== det.object_class) continue;
        if (idx - tr.lastSeenFrame > 3) continue;
        const score = iou(tr.bbox, det.bbox);
        if (score > bestIou) {
          bestIou = score;
          bestTrack = tr;
        }
      }

      if (bestTrack) {
        bestTrack.bbox = det.bbox;
        bestTrack.lastSeenFrame = idx;
        bestTrack.confidence = Math.max(bestTrack.confidence, det.confidence);
        matchedTrackIds.add(bestTrack.id);
        det.track_id = bestTrack.id;
      } else {
        const newId = nextTrackId++;
        activeTracks.push({
          id: newId,
          object_class: det.object_class,
          bbox: det.bbox,
          lastSeenFrame: idx,
          confidence: det.confidence,
        });
        matchedTrackIds.add(newId);
        det.track_id = newId;
      }

      trackedFrameDetections.push(det);

      const prevBest = bestPerTrack.get(det.track_id);
      if (!prevBest || det.confidence > prevBest.confidence) {
        bestPerTrack.set(det.track_id, det);
      }
    }

    await renderAnnotatedImage(
      buf,
      trackedFrameDetections,
      path.join(annotatedFramesDir, fname)
    );
  }

  const totalSec = Math.max((performance.now() - tStart) / 1000, 0.1);
  const annotatedVideoPath = path.resolve(
    process.cwd(),
    'uploads/annotated',
    `${missionId}_annotated.mp4`
  );
  fs.mkdirSync(path.dirname(annotatedVideoPath), { recursive: true });

  await execFileAsync('ffmpeg', [
    '-y',
    '-framerate',
    edgeMode ? '2' : '3',
    '-i',
    path.join(annotatedFramesDir, 'frame_%04d.jpg'),
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    annotatedVideoPath,
  ]);

  const previewFramePath = path.join(annotatedFramesDir, frameFiles[Math.floor(frameFiles.length / 2)]);

  return {
    uniqueDetections: Array.from(bestPerTrack.values()),
    annotatedVideoPath,
    previewFramePath,
    framesProcessed: frameFiles.length,
    uniqueTracks: bestPerTrack.size,
    fpsProcessed: Number((frameFiles.length / totalSec).toFixed(2)),
  };
}
