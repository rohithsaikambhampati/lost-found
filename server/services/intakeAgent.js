import fs from 'fs/promises';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import { config } from './env.js';

export const ALLOWED_CATEGORIES = [
  'wallet',
  'phone',
  'id_card',
  'keys',
  'bag',
  'laptop',
  'earphones',
  'book',
  'clothing',
  'other',
];

const MIME_TYPES = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

function buildPrompt({ description, type, hiddenDetails }) {
  const cleanDesc = (description || '').trim();
  const cleanHidden = (hiddenDetails || '').trim();
  return `You are an Intake Agent for a Lost & Found system.
Analyze the provided ${type === 'found' ? 'found' : 'lost'} item${cleanDesc ? ` public description: "${cleanDesc}"` : ' (no text description provided)'}${cleanHidden ? ` and hidden verification details (MUST go ONLY into private_attrs, NEVER into public_attrs): "${cleanHidden}"` : ''} and the attached image (if any).

Return ONLY valid JSON matching this exact schema (no markdown, no explanation):
{
  "category": one of ${JSON.stringify(ALLOWED_CATEGORIES)},
  "public_attrs": {
    "color": string or null,
    "brand": string or null,
    "item_type": string or null,
    "material": string or null,
    "size": string or null,
    "summary": string or null
  },
  "private_attrs": {
    "distinctive_marks": string[],
    "contents": string[],
    "stickers_or_engravings": string[],
    "other_unique_details": string[]
  },
  "confidence": number between 0 and 1
}

Strict rules:
- Only extract what is clearly visible in the image or explicitly stated in the description.
- Use null for unknown scalar fields and [] for empty arrays instead of guessing or inventing details.
- Put anything uniquely identifying (serial numbers, names, card contents, scratches, stickers, engravings, keychains, lock-screen details, etc.) into private_attrs.
- Keep public_attrs generic so they do not reveal secret ownership proof.`;
}

function stripMarkdownFences(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function toStringArray(val) {
  if (!Array.isArray(val)) return [];
  return val.filter((item) => typeof item === 'string' && item.trim() !== '').map((s) => s.trim());
}

function toNullableString(val) {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed === '' ? null : trimmed;
}

function validateAndNormalize(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Model output is not a JSON object');
  }

  if (!ALLOWED_CATEGORIES.includes(parsed.category)) {
    throw new Error(`Invalid category: ${String(parsed.category)}`);
  }

  const pub = parsed.public_attrs && typeof parsed.public_attrs === 'object' ? parsed.public_attrs : {};
  const priv = parsed.private_attrs && typeof parsed.private_attrs === 'object' ? parsed.private_attrs : {};

  let confidence = Number(parsed.confidence);
  if (!Number.isFinite(confidence)) {
    confidence = 0;
  }
  confidence = Math.max(0, Math.min(1, confidence));

  return {
    category: parsed.category,
    public_attrs: {
      color: toNullableString(pub.color),
      brand: toNullableString(pub.brand),
      item_type: toNullableString(pub.item_type),
      material: toNullableString(pub.material),
      size: toNullableString(pub.size),
      summary: toNullableString(pub.summary),
    },
    private_attrs: {
      distinctive_marks: toStringArray(priv.distinctive_marks),
      contents: toStringArray(priv.contents),
      stickers_or_engravings: toStringArray(priv.stickers_or_engravings),
      other_unique_details: toStringArray(priv.other_unique_details),
    },
    confidence,
  };
}

function fallbackResult(reason) {
  return {
    category: 'other',
    public_attrs: {
      color: null,
      brand: null,
      item_type: null,
      material: null,
      size: null,
      summary: null,
    },
    private_attrs: {
      distinctive_marks: [],
      contents: [],
      stickers_or_engravings: [],
      other_unique_details: [],
    },
    confidence: 0,
    fallback: true,
    error: reason,
  };
}

async function callGemini(ai, contents) {
  try {
    const response = await ai.models.generateContent({
      model: config.geminiModel,
      contents,
      config: {
        responseMimeType: 'application/json',
        temperature: 0.1,
      },
    });
    return response?.text ?? '';
  } catch (err) {
    const wrapped = new Error(`Gemini API error: ${err?.message || 'Unknown upstream error'}`);
    wrapped.status = 502;
    wrapped.isGeminiApiError = true;
    throw wrapped;
  }
}

/**
 * Analyze a lost/found report using Gemini (text + optional image).
 * Retries once on invalid JSON/schema; falls back to category "other" if still invalid.
 * Throws a 502 error on Gemini API failures (quota, timeout, network, auth).
 */
export async function analyzeReport({ imagePath, description, type, hiddenDetails }) {
  if (!config.geminiApiKey) {
    const err = new Error('Gemini API error: GEMINI_API_KEY is not configured');
    err.status = 502;
    err.isGeminiApiError = true;
    throw err;
  }

  const ai = new GoogleGenAI({ apiKey: config.geminiApiKey });
  const parts = [{ text: buildPrompt({ description, type, hiddenDetails }) }];

  if (imagePath) {
    const ext = path.extname(imagePath).toLowerCase();
    const mimeType = MIME_TYPES[ext] || 'image/jpeg';
    const fileBuffer = await fs.readFile(imagePath);
    parts.push({
      inlineData: {
        data: fileBuffer.toString('base64'),
        mimeType,
      },
    });
  }

  let lastParseError = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const rawText = await callGemini(ai, parts);
    const cleaned = stripMarkdownFences(rawText);
    try {
      const parsed = JSON.parse(cleaned);
      const normalized = validateAndNormalize(parsed);
      const cleanHidden = (hiddenDetails || '').trim();
      if (cleanHidden) {
        const existing = normalized.private_attrs.other_unique_details;
        if (!existing.some((item) => item.toLowerCase().includes(cleanHidden.toLowerCase()))) {
          existing.push(cleanHidden);
        }
      }
      return { ...normalized, fallback: false };
    } catch (err) {
      lastParseError = err.message;
    }
  }

  return fallbackResult(lastParseError || 'Invalid JSON from model');
}
