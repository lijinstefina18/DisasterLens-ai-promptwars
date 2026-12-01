import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import { z } from 'zod';

const PRIMARY_MODEL = 'gemini-4-hydrogen';
const FALLBACK_MODEL = 'gemini-3.1-flash-lite';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY' || apiKey.trim().length < 10) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const BBoxSchema = z.object({
  x1: z.number().min(0).max(1),
  y1: z.number().min(0).max(1),
  x2: z.number().min(0).max(1),
  y2: z.number().min(0).max(1),
});

export const GeminiAssessmentSchema = z.object({
  summary: z.string().min(5),
  hazards: z.array(
    z.object({
      hazard_type: z.string(),
      severity: z.enum(['low', 'moderate', 'high', 'critical']),
      description: z.string(),
      confidence: z.number().min(0).max(1),
      bbox: BBoxSchema.optional(),
    })
  ),
  building_damages: z.array(
    z.object({
      building_id: z.string(),
      label: z.string(),
      damage_scale: z.enum(['none', 'minor', 'major', 'destroyed']),
      confidence: z.number().min(0).max(1),
      reason: z.string(),
      bbox: BBoxSchema,
    })
  ),
  flood_polygon_norm: z
    .array(z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]))
    .default([]),
  road_blocked: z.boolean().default(false),
  uncertainty_note: z.string(),
});

export type GeminiAssessmentOutput = z.infer<typeof GeminiAssessmentSchema>;

export async function runGeminiDisasterReasoning(
  imageBuffer: Buffer,
  mimeType: string,
  options: { beforeBuffer?: Buffer; beforeMimeType?: string; isSar?: boolean } = {}
): Promise<{
  data: GeminiAssessmentOutput;
  model: string;
  source: 'gemini_live' | 'unavailable';
  error?: string;
}> {
  const ai = getGeminiClient();
  if (!ai) {
    return {
      data: {
        summary: 'Gemini multimodal reasoning unavailable (GEMINI_API_KEY not configured). Showing YOLO ONNX and image-processing outputs only.',
        hazards: [],
        building_damages: [],
        flood_polygon_norm: [],
        road_blocked: false,
        uncertainty_note: 'GEMINI_API_KEY not set in environment; hazard and building damage interpretation skipped.',
      },
      model: 'none',
      source: 'unavailable',
      error: 'GEMINI_API_KEY not configured in Secrets.',
    };
  }

  const parts: Array<{ inlineData?: { mimeType: string; data: string }; text?: string }> = [];
  if (options.beforeBuffer) {
    parts.push({
      inlineData: {
        mimeType: options.beforeMimeType || 'image/jpeg',
        data: options.beforeBuffer.toString('base64'),
      },
    });
  }
  parts.push({
    inlineData: {
      mimeType: mimeType || 'image/jpeg',
      data: imageBuffer.toString('base64'),
    },
  });

  const promptText = options.isSar
    ? `Analyze this Synthetic Aperture Radar (SAR) satellite/aerial backscatter image for disaster assessment. Identify dark specular water flood zones, likely inundated road corridors, and structural radar backscatter changes. Return normalized coordinates [0..1]. Do NOT invent people or vehicle counts.`
    : options.beforeBuffer
      ? `Compare the BEFORE (first image) and AFTER (second image) disaster aerial images. Provide structured disaster & hazard reasoning ONLY (do not act as an object detector for people/vehicles). Assess:
1. Active hazards (flood, fire, collapsed_building, blocked_road, debris) with normalized [0..1] bbox.
2. Visible buildings with damage_scale strictly one of: none, minor, major, destroyed, and brief evidence reason + normalized [0..1] bbox.
3. Primary flood extent polygon as 5-10 normalized [x, y] points in [0..1] tracing standing floodwater if present (empty array if no flood).
4. Whether road access is blocked (road_blocked boolean).
5. Concise uncertainty_note describing occlusion, angle, or resolution limits.`
      : `Analyze this aerial disaster image for structural damage and environmental hazards ONLY (separate from YOLO object detection). Assess:
1. Active hazards (flood, fire, collapsed_building, blocked_road, debris) with normalized [0..1] bbox.
2. Visible buildings with damage_scale strictly one of: none, minor, major, destroyed, reason, and normalized [0..1] bbox.
3. Flood extent polygon as 5-10 normalized [x, y] points in [0..1] tracing visible floodwater if present (empty array if no flood).
4. road_blocked boolean.
5. Concise uncertainty_note.`;

  parts.push({ text: promptText });

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      summary: { type: Type.STRING },
      hazards: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            hazard_type: { type: Type.STRING },
            severity: { type: Type.STRING },
            description: { type: Type.STRING },
            confidence: { type: Type.NUMBER },
            bbox: {
              type: Type.OBJECT,
              properties: {
                x1: { type: Type.NUMBER },
                y1: { type: Type.NUMBER },
                x2: { type: Type.NUMBER },
                y2: { type: Type.NUMBER },
              },
              required: ['x1', 'y1', 'x2', 'y2'],
            },
          },
          required: ['hazard_type', 'severity', 'description', 'confidence'],
        },
      },
      building_damages: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            building_id: { type: Type.STRING },
            label: { type: Type.STRING },
            damage_scale: { type: Type.STRING },
            confidence: { type: Type.NUMBER },
            reason: { type: Type.STRING },
            bbox: {
              type: Type.OBJECT,
              properties: {
                x1: { type: Type.NUMBER },
                y1: { type: Type.NUMBER },
                x2: { type: Type.NUMBER },
                y2: { type: Type.NUMBER },
              },
              required: ['x1', 'y1', 'x2', 'y2'],
            },
          },
          required: ['building_id', 'label', 'damage_scale', 'confidence', 'reason', 'bbox'],
        },
      },
      flood_polygon_norm: {
        type: Type.ARRAY,
        items: {
          type: Type.ARRAY,
          items: { type: Type.NUMBER },
        },
      },
      road_blocked: { type: Type.BOOLEAN },
      uncertainty_note: { type: Type.STRING },
    },
    required: ['summary', 'hazards', 'building_damages', 'flood_polygon_norm', 'road_blocked', 'uncertainty_note'],
  };

  for (const model of [PRIMARY_MODEL, FALLBACK_MODEL]) {
    try {
      const config: Record<string, unknown> = {
        systemInstruction:
          'You are a geospatial disaster assessment analyst. Return strictly valid JSON matching the schema. Be conservative and transparent about visual uncertainty.',
        responseMimeType: 'application/json',
        responseSchema,
      };
      if (model === PRIMARY_MODEL) {
        config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
      }

      const response = await ai.models.generateContent({
        model,
        contents: { parts },
        config,
      });

      const rawText = (response.text ?? '{}').trim();
      const parsedJson = JSON.parse(rawText);

      // Sanitize polygon tuples and damage scales before Zod check
      if (Array.isArray(parsedJson.flood_polygon_norm)) {
        parsedJson.flood_polygon_norm = parsedJson.flood_polygon_norm
          .filter((pt: unknown) => Array.isArray(pt) && pt.length >= 2)
          .map((pt: number[]) => [
            Math.max(0, Math.min(1, Number(pt[0]) || 0)),
            Math.max(0, Math.min(1, Number(pt[1]) || 0)),
          ]);
      }

      const validated = GeminiAssessmentSchema.parse(parsedJson);
      return {
        data: validated,
        model,
        source: 'gemini_live',
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (model === FALLBACK_MODEL) {
        return {
          data: {
            summary: `Multimodal assessment encountered an upstream error (${msg}).`,
            hazards: [],
            building_damages: [],
            flood_polygon_norm: [],
            road_blocked: false,
            uncertainty_note: `Gemini call failed: ${msg}`,
          },
          model,
          source: 'unavailable',
          error: msg,
        };
      }
    }
  }

  return {
    data: {
      summary: 'Multimodal assessment unavailable.',
      hazards: [],
      building_damages: [],
      flood_polygon_norm: [],
      road_blocked: false,
      uncertainty_note: 'No model response received.',
    },
    model: PRIMARY_MODEL,
    source: 'unavailable',
  };
}

const BilingualAlertSchema = z.object({
  english: z.string().min(10),
  hindi: z.string().min(10),
});

export async function generateBilingualResponderAlert(context: {
  missionName: string;
  lat: number;
  lon: number;
  riskLevel: string;
  humansDetected: number;
  topZone: string;
  hazards: string[];
}): Promise<{ english: string; hindi: string; source: string }> {
  const deterministicFallback = {
    english: `AI RECOMMENDATION (Operator Approval Required) — Incident: ${context.missionName} at ${context.lat.toFixed(4)}°N, ${context.lon.toFixed(4)}°E. Risk Level: ${context.riskLevel}. Priority Zone: ${context.topZone}. Unverified/Detected humans: ${context.humansDetected}. Hazards: ${context.hazards.join(', ') || 'Pending review'}. Requesting NDRF/SDRF ground verification and boat-equipped rescue dispatch.`,
    hindi: `एआई अनुशंसा (ऑपरेटर स्वीकृति आवश्यक) — घटना: ${context.missionName}, स्थान ${context.lat.toFixed(4)}°N, ${context.lon.toFixed(4)}°E। जोखिम स्तर: ${context.riskLevel}। प्राथमिकता क्षेत्र: ${context.topZone}। संभावित फंसे व्यक्ति: ${context.humansDetected}। खतरे: ${context.hazards.join(', ') || 'समीक्षाधीन'}। कृपया क्षेत्रीय सत्यापन और नाव-युक्त बचाव दल भेजने पर विचार करें।`,
    source: 'Deterministic Bilingual Template',
  };

  const ai = getGeminiClient();
  if (!ai) return deterministicFallback;

  try {
    const response = await ai.models.generateContent({
      model: PRIMARY_MODEL,
      contents: `Draft a concise, formal emergency responder dispatch bulletin in both English and Hindi (Devanagari script) for human operator review before sending. Clearly mark it as an AI-drafted recommendation requiring verification.
Context:
- Incident: ${context.missionName}
- Coordinates: ${context.lat.toFixed(5)}, ${context.lon.toFixed(5)}
- Risk Level: ${context.riskLevel}
- Humans detected (verification required): ${context.humansDetected}
- Top Priority Zone: ${context.topZone}
- Hazards: ${context.hazards.join(', ') || 'Assessment ongoing'}`,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            english: { type: Type.STRING },
            hindi: { type: Type.STRING },
          },
          required: ['english', 'hindi'],
        },
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const parsed = BilingualAlertSchema.parse(JSON.parse((response.text ?? '{}').trim()));
    return {
      english: parsed.english,
      hindi: parsed.hindi,
      source: `Gemini (${PRIMARY_MODEL})`,
    };
  } catch {
    return deterministicFallback;
  }
}
