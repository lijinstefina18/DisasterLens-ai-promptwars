import exifr from 'exifr';

export interface CameraTelemetry {
  lat: number;
  lon: number;
  altitude_m: number;
  yaw_deg: number; // 0 = North, 90 = East, 180 = South, 270 = West
  pitch_deg: number; // 0 = Nadir straight down, +45 = oblique forward
  roll_deg: number;
  focal_length_mm: number;
  sensor_width_mm: number;
  sensor_height_mm: number;
  image_width_px: number;
  image_height_px: number;
  source: 'exif' | 'srt' | 'estimated';
}

export interface ExtractedTelemetry {
  lat?: number;
  lon?: number;
  altitude_m?: number;
  yaw_deg?: number;
  pitch_deg?: number;
  roll_deg?: number;
  focal_length_mm?: number;
  image_width_px?: number;
  image_height_px?: number;
  source: 'exif' | 'srt' | 'estimated';
}

const EARTH_RADIUS_M = 6378137.0;

/**
 * Pinhole camera ray-to-ground projection.
 * Projects normalized image coordinate (nx, ny) in [0, 1] onto flat ground plane Z = -altitude_m.
 * Camera frame convention:
 *   x_c = right, y_c = down in image, z_c = optical axis (forward/down).
 * When pitch = 0, roll = 0, yaw = 0:
 *   optical axis points straight down (nadir), image top points North, image right points East.
 */
export function projectNormalizedPixelToLatLon(
  nx: number,
  ny: number,
  tel: CameraTelemetry
): { lat: number; lon: number; east_m: number; north_m: number; clamped: boolean } {
  const fx = (tel.focal_length_mm / tel.sensor_width_mm) * tel.image_width_px;
  const fy = (tel.focal_length_mm / tel.sensor_height_mm) * tel.image_height_px;
  const cx = tel.image_width_px * 0.5;
  const cy = tel.image_height_px * 0.5;

  const u = nx * tel.image_width_px;
  const v = ny * tel.image_height_px;

  // Ray in camera coordinates: right (+x), forward-in-image (-y from top), optical axis (+z)
  const rx = (u - cx) / Math.max(fx, 1e-6);
  const ry = (cy - v) / Math.max(fy, 1e-6); // top of image -> +y (North at yaw=0)
  const rz = 1.0;

  // Pitch: tilting optical axis forward toward North (+y) by pitch_deg (0 = nadir, 45 = oblique)
  const pitchRad = (tel.pitch_deg * Math.PI) / 180;
  const rollRad = (tel.roll_deg * Math.PI) / 180;
  const yawRad = (tel.yaw_deg * Math.PI) / 180;

  // Apply roll around optical axis / forward axis
  const x1 = rx * Math.cos(rollRad) - ry * Math.sin(rollRad);
  const y1 = rx * Math.sin(rollRad) + ry * Math.cos(rollRad);
  const z1 = rz;

  // Apply pitch (0 = nadir down (-Z in ENU), +pitch tilts toward +North)
  // In local ENU where +E is x, +N is y, +U is z:
  // At pitch=0: optical axis (0,0,1) maps to (0, 0, -1), image-up (0,1,0) maps to (0, 1, 0)
  const localE = x1;
  const localN = y1 * Math.cos(pitchRad) + z1 * Math.sin(pitchRad);
  const localU = y1 * Math.sin(pitchRad) - z1 * Math.cos(pitchRad);

  // Rotate around Up axis by yaw (clockwise from North)
  const worldE = localE * Math.cos(yawRad) + localN * Math.sin(yawRad);
  const worldN = -localE * Math.sin(yawRad) + localN * Math.cos(yawRad);
  const worldU = localU;

  // Intersect ray origin (0, 0, altitude_m) with ground Z = 0 => t = -altitude_m / worldU
  let clamped = false;
  let effectiveU = worldU;
  if (effectiveU >= -0.08) {
    // Ray is near or above horizon; clamp depression angle to prevent infinite projection
    effectiveU = -0.08;
    clamped = true;
  }

  const t = -Math.max(tel.altitude_m, 2) / effectiveU;
  const east_m = worldE * t;
  const north_m = worldN * t;

  const dLat = (north_m / EARTH_RADIUS_M) * (180 / Math.PI);
  const dLon =
    (east_m / (EARTH_RADIUS_M * Math.cos((tel.lat * Math.PI) / 180))) * (180 / Math.PI);

  return {
    lat: Number((tel.lat + dLat).toFixed(7)),
    lon: Number((tel.lon + dLon).toFixed(7)),
    east_m: Number(east_m.toFixed(2)),
    north_m: Number(north_m.toFixed(2)),
    clamped,
  };
}

export async function parseExifTelemetry(buffer: Buffer): Promise<ExtractedTelemetry | null> {
  try {
    const data = await exifr.parse(buffer, {
      gps: true,
      exif: true,
      xmp: true,
      tiff: true,
    });
    if (!data) return null;

    const lat = typeof data.latitude === 'number' ? data.latitude : undefined;
    const lon = typeof data.longitude === 'number' ? data.longitude : undefined;
    const alt =
      typeof data.GPSAltitude === 'number'
        ? data.GPSAltitude
        : typeof data.RelativeAltitude === 'number'
          ? Number(data.RelativeAltitude)
          : undefined;
    const focal =
      typeof data.FocalLength === 'number'
        ? data.FocalLength
        : typeof data.FocalLengthIn35mmFormat === 'number'
          ? data.FocalLengthIn35mmFormat * (13.2 / 36)
          : undefined;

    const yaw =
      typeof data.GimbalYawDegree === 'number'
        ? Number(data.GimbalYawDegree)
        : typeof data.FlightYawDegree === 'number'
          ? Number(data.FlightYawDegree)
          : undefined;

    const pitchRaw =
      typeof data.GimbalPitchDegree === 'number'
        ? Number(data.GimbalPitchDegree)
        : undefined;
    // DJI XMP GimbalPitchDegree: -90 is nadir, 0 is horizon -> convert to our convention (0 = nadir, +90 = horizon)
    const pitch = pitchRaw !== undefined ? Math.max(0, 90 + pitchRaw) : undefined;

    const roll =
      typeof data.GimbalRollDegree === 'number' ? Number(data.GimbalRollDegree) : undefined;

    if (lat === undefined || lon === undefined) {
      return null;
    }

    return {
      lat,
      lon,
      altitude_m: alt && alt > 1 ? alt : undefined,
      yaw_deg: yaw,
      pitch_deg: pitch,
      roll_deg: roll,
      focal_length_mm: focal,
      image_width_px: data.ExifImageWidth || data.ImageWidth,
      image_height_px: data.ExifImageHeight || data.ImageHeight,
      source: 'exif',
    };
  } catch {
    return null;
  }
}

export function parseDjiSrtTelemetry(srtText: string): ExtractedTelemetry | null {
  if (!srtText || typeof srtText !== 'string') return null;

  // Matches formats like: [latitude: 10.76542] [longitude: 79.84241] [rel_alt: 85.2 abs_alt: 92.4]
  // or GPS(79.8424, 10.7654, 85)
  const latMatch = srtText.match(/\[latitude\s*:\s*([+-]?\d+(?:\.\d+)?)\]/i);
  const lonMatch = srtText.match(/\[longitude\s*:\s*([+-]?\d+(?:\.\d+)?)\]/i);
  const relAltMatch = srtText.match(/rel_alt\s*:\s*([+-]?\d+(?:\.\d+)?)/i);
  const focalMatch = srtText.match(/focal_len\s*:\s*([+-]?\d+(?:\.\d+)?)/i);
  const gpsParenMatch = srtText.match(/GPS\s*\(\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*(?:,\s*([+-]?\d+(?:\.\d+)?))?\s*\)/i);

  let lat: number | undefined;
  let lon: number | undefined;
  let alt: number | undefined;

  if (latMatch && lonMatch) {
    lat = parseFloat(latMatch[1]);
    lon = parseFloat(lonMatch[1]);
    if (relAltMatch) alt = parseFloat(relAltMatch[1]);
  } else if (gpsParenMatch) {
    lon = parseFloat(gpsParenMatch[1]);
    lat = parseFloat(gpsParenMatch[2]);
    if (gpsParenMatch[3]) alt = parseFloat(gpsParenMatch[3]);
  }

  if (lat === undefined || lon === undefined || Number.isNaN(lat) || Number.isNaN(lon)) {
    return null;
  }

  return {
    lat,
    lon,
    altitude_m: alt && !Number.isNaN(alt) ? Math.abs(alt) : undefined,
    focal_length_mm: focalMatch ? parseFloat(focalMatch[1]) : undefined,
    source: 'srt',
  };
}

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
