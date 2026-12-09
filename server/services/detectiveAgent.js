import { GoogleGenAI } from '@google/genai';
import db from '../db/database.js';
import { config } from './env.js';
import { createNotification } from './notificationService.js';
import {
  THRESHOLDS,
  TOP_K_CANDIDATES,
  TIME_TOLERANCE_HOURS,
} from './matchingConfig.js';
import {
  computeCategoryScore,
  computeDeterministicScore,
  computeDistinctiveness,
  computeFinalScore,
  getConfidenceLabel,
} from './scoring.js';

function parseJson(val, fallback) {
  if (!val) return fallback;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
}

function hydrateReport(row) {
  return {
    id: row.id,
    type: row.type,
    user_name: row.user_name,
    title: row.title,
    description: row.description,
    location: row.location,
    event_time: row.event_time,
    image_path: row.image_path,
    public_attrs: parseJson(row.public_attrs, {}),
    private_attrs: parseJson(row.private_attrs, {}),
    category: row.category,
    status: row.status,
    created_at: row.created_at,
  };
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

function buildRerankPrompt(lostReport, foundReport) {
  const lostPayload = {
    category: lostReport.category,
    public_attrs: lostReport.public_attrs || {},
  };
  const foundPayload = {
    category: foundReport.category,
    public_attrs: foundReport.public_attrs || {},
  };

  return `You are a Detective Agent comparing a LOST item report and a FOUND item report using ONLY public attributes.
LOST REPORT:
${JSON.stringify(lostPayload, null, 2)}

FOUND REPORT:
${JSON.stringify(foundPayload, null, 2)}

Return ONLY valid JSON matching this exact schema:
{
  "similarity": number between 0 and 1,
  "matching_points": string[],
  "conflicts": string[],
  "unverified_details": string[],
  "reasoning": "2-3 concise sentences"
}

Strict rules:
- Never mention scratches, marks, stickers, contents, serial numbers, or any detail not in the public attributes; refer only to colour, type, material, brand, size.
- "conflicts" must contain explicit contradictions ONLY (such as black vs red, Sony vs Apple, leather vs fabric).
- "unverified_details" must list details present in one report and absent/null in the other (not contradictions).
- "reasoning" MUST use the words "possible match", and MUST NEVER use the words "same item" or "definitely".
- Do not invent details that are not present in the JSON above.`;
}

function validateRerank(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Rerank output is not an object');
  }
  const sim = Number(parsed.similarity);
  if (!Number.isFinite(sim)) {
    throw new Error('Missing numeric similarity');
  }
  const reasoning = typeof parsed.reasoning === 'string' ? parsed.reasoning.trim() : '';
  if (!reasoning) {
    throw new Error('Missing reasoning');
  }
  return {
    similarity: Math.max(0, Math.min(1, sim)),
    matching_points: toStringArray(parsed.matching_points),
    conflicts: toStringArray(parsed.conflicts),
    unverified_details: toStringArray(parsed.unverified_details),
    reasoning,
    ai_used: true,
  };
}

const PUBLIC_STOP_WORDS = new Set([
  'small', 'large', 'medium', 'black', 'white', 'blue', 'brown', 'silver', 'gold',
  'leather', 'plastic', 'metal', 'fabric', 'wallet', 'phone', 'card', 'corner',
  'inside', 'with', 'from', 'that', 'this', 'have', 'item', 'items',
]);

function extractPrivateTerms(lostReport, foundReport) {
  const terms = new Set();
  const collect = (report) => {
    const priv = report?.private_attrs || {};
    const arrays = [
      priv.distinctive_marks,
      priv.contents,
      priv.stickers_or_engravings,
      priv.other_unique_details,
    ];
    for (const arr of arrays) {
      if (!Array.isArray(arr)) continue;
      for (const entry of arr) {
        if (typeof entry !== 'string') continue;
        const clean = entry.trim().toLowerCase();
        if (!clean) continue;
        terms.add(clean);
        for (const word of clean.split(/[^a-z0-9]+/)) {
          if (word.length >= 5 && !PUBLIC_STOP_WORDS.has(word)) {
            terms.add(word);
          }
        }
      }
    }
  };
  collect(lostReport);
  collect(foundReport);
  return [...terms];
}

function containsPrivateTerm(text, privateTerms) {
  if (!text || privateTerms.length === 0) return false;
  const lower = text.toLowerCase();
  return privateTerms.some((term) => lower.includes(term));
}

function sanitizeRerankOutput(rerank, lostReport, foundReport) {
  const privateTerms = extractPrivateTerms(lostReport, foundReport);

  const filterList = (list) =>
    (list || []).filter((item) => !containsPrivateTerm(item, privateTerms));

  const matching_points = filterList(rerank.matching_points);
  const conflicts = filterList(rerank.conflicts);
  const unverified_details = filterList(rerank.unverified_details);

  const sentences = String(rerank.reasoning || '')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((s) => !containsPrivateTerm(s, privateTerms))
    .map((s) =>
      /\b(same item|definitely)\b/i.test(s)
        ? 'Based on the available public attributes, this is a possible match.'
        : s
    );

  let reasoning =
    sentences.length > 0
      ? sentences.join(' ')
      : 'These reports represent a possible match based on their shared public attributes.';

  if (!/possible match/i.test(reasoning)) {
    reasoning = `This is a possible match based on public attributes. ${reasoning}`;
  }

  return {
    ...rerank,
    matching_points,
    conflicts,
    unverified_details,
    reasoning,
  };
}

async function rerankWithGemini(lostReport, foundReport, deterministicScore) {
  const fallback = {
    similarity: deterministicScore,
    matching_points: [],
    conflicts: [],
    unverified_details: [],
    reasoning:
      'AI re-ranking was unavailable; this possible match is scored using deterministic attribute, location, time, and category matching.',
    ai_used: false,
  };

  if (!config.geminiApiKey) {
    return fallback;
  }

  const ai = new GoogleGenAI({ apiKey: config.geminiApiKey });
  const prompt = buildRerankPrompt(lostReport, foundReport);

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const response = await ai.models.generateContent({
        model: config.geminiModel,
        contents: [{ text: prompt }],
        config: {
          responseMimeType: 'application/json',
          temperature: 0,
        },
      });
      const cleaned = stripMarkdownFences(response?.text ?? '');
      const parsed = JSON.parse(cleaned);
      const validated = validateRerank(parsed);
      return sanitizeRerankOutput(validated, lostReport, foundReport);
    } catch {
      // Retry once on invalid JSON or API error, then fall back
    }
  }

  return fallback;
}

function isCandidateValid(baseReport, candidate) {
  if (candidate.status !== 'open') return false;

  const baseUser = String(baseReport.user_name || '').trim().toLowerCase();
  const candUser = String(candidate.user_name || '').trim().toLowerCase();
  if (baseUser && candUser && baseUser === candUser) return false;

  if (computeCategoryScore(baseReport.category, candidate.category) <= 0) {
    return false;
  }

  const lost = baseReport.type === 'lost' ? baseReport : candidate;
  const found = baseReport.type === 'found' ? baseReport : candidate;
  if (lost.event_time && found.event_time) {
    const lostMs = Date.parse(lost.event_time);
    const foundMs = Date.parse(found.event_time);
    if (!Number.isNaN(lostMs) && !Number.isNaN(foundMs)) {
      const toleranceMs = TIME_TOLERANCE_HOURS * 60 * 60 * 1000;
      if (foundMs < lostMs - toleranceMs) {
        return false;
      }
    }
  }

  return true;
}

function logDetective(reportId, action, detail = null) {
  db.prepare(
    'INSERT INTO agent_logs (report_id, agent_name, action, detail) VALUES (?, ?, ?, ?)'
  ).run(reportId, 'DetectiveAgent', action, detail);
}

/**
 * Run matching for a given reportId against open reports of the opposite type.
 */
export async function runMatching(reportId) {
  const row = db.prepare('SELECT * FROM reports WHERE id = ?').get(reportId);
  if (!row || row.status !== 'open') {
    return { reportId, candidatesFound: 0, matchesCreated: 0, matches: [] };
  }

  const baseReport = hydrateReport(row);
  const oppositeType = baseReport.type === 'lost' ? 'found' : 'lost';
  const oppositeRows = db
    .prepare("SELECT * FROM reports WHERE type = ? AND status = 'open' ORDER BY id DESC")
    .all(oppositeType);

  const candidates = oppositeRows
    .map(hydrateReport)
    .filter((cand) => isCandidateValid(baseReport, cand));

  logDetective(
    baseReport.id,
    `searching candidates (${candidates.length} found)`,
    `base_type=${baseReport.type}, category=${baseReport.category}`
  );

  if (candidates.length === 0) {
    return { reportId: baseReport.id, candidatesFound: 0, matchesCreated: 0, matches: [] };
  }

  const scoredCandidates = candidates
    .map((cand) => {
      const lost = baseReport.type === 'lost' ? baseReport : cand;
      const found = baseReport.type === 'found' ? baseReport : cand;
      const det = computeDeterministicScore(lost, found);
      return { cand, lost, found, det };
    })
    .sort((a, b) => b.det.deterministic_score - a.det.deterministic_score)
    .slice(0, TOP_K_CANDIDATES);

  const upsertCheck = db.prepare('SELECT id FROM matches WHERE lost_id = ? AND found_id = ?');
  const insertMatch = db.prepare(`
    INSERT INTO matches (
      lost_id, found_id, score, confidence_label, score_breakdown,
      matching_points, conflicts, unverified_details, notes, reasoning
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const updateMatch = db.prepare(`
    UPDATE matches
    SET score = ?, confidence_label = ?, score_breakdown = ?, matching_points = ?,
        conflicts = ?, unverified_details = ?, notes = ?, reasoning = ?
    WHERE id = ?
  `);

  const createdOrUpdated = [];

  for (const item of scoredCandidates) {
    const rerank = await rerankWithGemini(item.lost, item.found, item.det.deterministic_score);

    const finalScore = computeFinalScore({
      attribute_score: item.det.attribute_score,
      description_score: rerank.similarity,
      location_score: item.det.location_score,
      time_score: item.det.time_score,
      category_score: item.det.category_score,
      conflict_count: rerank.conflicts.length,
    });

    const lostDistinct = computeDistinctiveness(item.lost);
    const foundDistinct = computeDistinctiveness(item.found);
    const bothGeneric = lostDistinct === 0 && foundDistinct === 0;

    const { label, note } = getConfidenceLabel(finalScore, {
      location_score: item.det.location_score,
      time_score: item.det.time_score,
      bothGeneric,
    });

    logDetective(
      baseReport.id,
      `scored candidate #${item.cand.id}: ${finalScore}`,
      `label=${label}, ai_used=${rerank.ai_used}`
    );

    if (finalScore >= THRESHOLDS.minMatchScore) {
      const breakdown = {
        attributes: item.det.attribute_score,
        description: rerank.similarity,
        location: item.det.location_score,
        time: item.det.time_score,
        category: item.det.category_score,
        conflict_count: rerank.conflicts.length,
        ai_used: rerank.ai_used,
      };

      const existing = upsertCheck.get(item.lost.id, item.found.id);
      let matchId;
      if (existing) {
        updateMatch.run(
          finalScore,
          label,
          JSON.stringify(breakdown),
          JSON.stringify(rerank.matching_points),
          JSON.stringify(rerank.conflicts),
          JSON.stringify(rerank.unverified_details),
          note,
          rerank.reasoning,
          existing.id
        );
        matchId = existing.id;
      } else {
        const info = insertMatch.run(
          item.lost.id,
          item.found.id,
          finalScore,
          label,
          JSON.stringify(breakdown),
          JSON.stringify(rerank.matching_points),
          JSON.stringify(rerank.conflicts),
          JSON.stringify(rerank.unverified_details),
          note,
          rerank.reasoning
        );
        matchId = info.lastInsertRowid;
      }

      logDetective(
        baseReport.id,
        `match created: ${finalScore}, ${label}`,
        `match_id=${matchId}, lost_id=${item.lost.id}, found_id=${item.found.id}`
      );

      if (label === 'high' || label === 'medium') {
        createNotification({
          user_name: item.lost.user_name,
          type: 'new_match',
          message: 'A possible match was found for your lost item.',
          related_match_id: matchId,
        });
      }

      createdOrUpdated.push({
        id: matchId,
        lost_id: item.lost.id,
        found_id: item.found.id,
        score: finalScore,
        confidence_label: label,
        notes: note,
        score_breakdown: breakdown,
        matching_points: rerank.matching_points,
        conflicts: rerank.conflicts,
        unverified_details: rerank.unverified_details,
        reasoning: rerank.reasoning,
      });
    }
  }

  return {
    reportId: baseReport.id,
    candidatesFound: candidates.length,
    matchesCreated: createdOrUpdated.length,
    matches: createdOrUpdated,
  };
}
