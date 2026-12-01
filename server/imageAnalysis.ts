import sharp from 'sharp';
import fs from 'fs';
import path from 'path';
import type { ChangeDetectionResult, SarAnalysisResult } from '../src/types.ts';

/**
 * Pure image-processing pixel diff between before and after aerial images.
 * Strictly separated from Gemini AI interpretation.
 */
export async function computeBeforeAfterDiff(
  beforeBuf: Buffer,
  afterBuf: Buffer,
  missionId: string
): Promise<ChangeDetectionResult> {
  const W = 640;
  const H = 360;

  const beforeRaw = await sharp(beforeBuf)
    .resize(W, H, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer();

  const afterRaw = await sharp(afterBuf)
    .resize(W, H, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer();

  const heatmapRaw = Buffer.alloc(W * H * 4);
  let totalDelta = 0;
  let changedPixels = 0;
  let floodChromaticPixels = 0;
  const pixelCount = W * H;

  for (let i = 0; i < pixelCount; i++) {
    const r1 = beforeRaw[i * 3];
    const g1 = beforeRaw[i * 3 + 1];
    const b1 = beforeRaw[i * 3 + 2];

    const r2 = afterRaw[i * 3];
    const g2 = afterRaw[i * 3 + 1];
    const b2 = afterRaw[i * 3 + 2];

    const delta = (Math.abs(r2 - r1) + Math.abs(g2 - g1) + Math.abs(b2 - b1)) / 3;
    totalDelta += delta;

    // Muddy floodwater or standing water chromatic change heuristic (brownish/silty or dark blue/gray shift)
    const isSiltyWater = r2 > b2 + 12 && g2 > b2 + 4 && r2 < 175 && delta > 24;
    const isDarkWater = r2 < 95 && g2 < 95 && b2 < 105 && delta > 28;

    if (delta > 34) {
      changedPixels++;
      if (isSiltyWater || isDarkWater) {
        floodChromaticPixels++;
        // Cyan/Blue highlight for water change
        heatmapRaw[i * 4] = 6;
        heatmapRaw[i * 4 + 1] = 182;
        heatmapRaw[i * 4 + 2] = 212;
        heatmapRaw[i * 4 + 3] = Math.min(210, Math.round(delta * 2.2));
      } else {
        // Amber/Red highlight for structural/surface change
        heatmapRaw[i * 4] = 239;
        heatmapRaw[i * 4 + 1] = 68;
        heatmapRaw[i * 4 + 2] = 68;
        heatmapRaw[i * 4 + 3] = Math.min(200, Math.round(delta * 2.0));
      }
    } else {
      heatmapRaw[i * 4] = r2;
      heatmapRaw[i * 4 + 1] = g2;
      heatmapRaw[i * 4 + 2] = b2;
      heatmapRaw[i * 4 + 3] = 55;
    }
  }

  const outDir = path.resolve(process.cwd(), 'uploads/annotated');
  fs.mkdirSync(outDir, { recursive: true });
  const heatmapPath = path.join(outDir, `${missionId}_change_heatmap.png`);

  // Composite heatmap over resized after-image
  const overlayPng = await sharp(heatmapRaw, {
    raw: { width: W, height: H, channels: 4 },
  })
    .png()
    .toBuffer();

  await sharp(afterBuf)
    .resize(W, H, { fit: 'fill' })
    .composite([{ input: overlayPng, top: 0, left: 0 }])
    .png()
    .toFile(heatmapPath);

  return {
    mean_pixel_delta: Number((totalDelta / pixelCount).toFixed(2)),
    changed_area_pct: Number(((changedPixels / pixelCount) * 100).toFixed(1)),
    flood_chromatic_pct: Number(((floodChromaticPixels / pixelCount) * 100).toFixed(1)),
    diff_image_url: `/uploads/annotated/${missionId}_change_heatmap.png`,
    heatmap_image_url: `/uploads/annotated/${missionId}_change_heatmap.png`,
    method: 'Pixel-level RGB L1 Delta + Chromatic Water Mask (640x360)',
  };
}

/**
 * Pure image-processing SAR dark-backscatter water segmentation.
 * Smooth open water reflects radar specularly away from sensor -> low DN backscatter.
 */
export async function analyzeSarBackscatter(
  sarBuf: Buffer,
  missionId: string
): Promise<SarAnalysisResult> {
  const W = 640;
  const H = 360;

  const gray = await sharp(sarBuf)
    .resize(W, H, { fit: 'fill' })
    .grayscale()
    .median(3) // Speckle reduction
    .raw()
    .toBuffer();

  // Compute histogram for simple Otsu-like adaptive threshold on dark specular water
  const hist = new Array<number>(256).fill(0);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;

  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0;
  let wB = 0;
  let maxVar = 0;
  let otsuThresh = 48;
  const total = gray.length;

  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > maxVar) {
      maxVar = between;
      otsuThresh = t;
    }
  }

  // Clamp threshold for SAR specular water (dark backscatter)
  const darkThresh = Math.min(68, Math.max(26, Math.round(otsuThresh * 0.65)));
  const maskRgba = Buffer.alloc(W * H * 4);
  let waterCount = 0;

  for (let i = 0; i < gray.length; i++) {
    const val = gray[i];
    if (val <= darkThresh) {
      waterCount++;
      maskRgba[i * 4] = 14;
      maskRgba[i * 4 + 1] = 165;
      maskRgba[i * 4 + 2] = 233;
      maskRgba[i * 4 + 3] = 165;
    } else {
      maskRgba[i * 4] = val;
      maskRgba[i * 4 + 1] = val;
      maskRgba[i * 4 + 2] = val;
      maskRgba[i * 4 + 3] = 0;
    }
  }

  const outDir = path.resolve(process.cwd(), 'uploads/annotated');
  fs.mkdirSync(outDir, { recursive: true });
  const maskPath = path.join(outDir, `${missionId}_sar_mask.png`);

  const overlay = await sharp(maskRgba, { raw: { width: W, height: H, channels: 4 } })
    .png()
    .toBuffer();

  await sharp(sarBuf)
    .resize(W, H, { fit: 'fill' })
    .composite([{ input: overlay, top: 0, left: 0 }])
    .png()
    .toFile(maskPath);

  return {
    is_sar: true,
    water_backscatter_pct: Number(((waterCount / gray.length) * 100).toFixed(1)),
    dark_threshold_dn: darkThresh,
    mask_image_url: `/uploads/annotated/${missionId}_sar_mask.png`,
    method: '3x3 Median Despeckle + Adaptive Dark-Backscatter Water Threshold',
  };
}
