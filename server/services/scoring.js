import {
  WEIGHTS,
  THRESHOLDS,
  LABEL_RULES,
  CONFLICT_PENALTY,
  CATEGORY_COMPATIBILITY,
} from './matchingConfig.js';

const ATTR_KEYS = ['color', 'brand', 'item_type', 'material'];
const STOP_WORDS = new Set(['the', 'and', 'for', 'near', 'with', 'from', 'into', 'at', 'in', 'on', 'of', 'to']);

function normalizeText(value) {
  if (typeof value !== 'string') return '';
  return value.trim().toLowerCase();
}

export function computeAttributeScore(attrsA = {}, attrsB = {}) {
  let compared = 0;
  let total = 0;

  for (const key of ATTR_KEYS) {
    const a = normalizeText(attrsA?.[key]);
    const b = normalizeText(attrsB?.[key]);
    if (!a || !b) {
      continue;
    }
    compared += 1;
    if (a === b) {
      total += 1;
    } else if (key === 'item_type' && (a.includes(b) || b.includes(a))) {
      total += 0.8;
    }
  }

  if (compared === 0) {
    return 0.5;
  }
  return Number((total / compared).toFixed(3));
}

export function computeTimeScore(lostTime, foundTime) {
  if (!lostTime || !foundTime) {
    return 0.5;
  }
  const lostMs = Date.parse(lostTime);
  const foundMs = Date.parse(foundTime);
  if (Number.isNaN(lostMs) || Number.isNaN(foundMs)) {
    return 0.5;
  }

  const gapHours = Math.abs(foundMs - lostMs) / (1000 * 60 * 60);
  if (gapHours <= 2) return 1.0;
  if (gapHours >= 72) return 0.0;
  return Number((1 - (gapHours - 2) / 70).toFixed(3));
}

function tokenizeLocation(loc) {
  return normalizeText(loc)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

export function computeLocationScore(locA, locB) {
  const tokensA = tokenizeLocation(locA);
  const tokensB = tokenizeLocation(locB);
  if (tokensA.length === 0 || tokensB.length === 0) {
    return 0.5;
  }

  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let intersection = 0;
  for (const t of setA) {
    if (setB.has(t)) intersection += 1;
  }
  const union = new Set([...setA, ...setB]).size;
  if (union === 0) return 0;
  return Number((intersection / union).toFixed(3));
}

export function computeCategoryScore(catA, catB) {
  const a = normalizeText(catA);
  const b = normalizeText(catB);
  if (!a || !b) return 0;
  if (a === b) return 1.0;
  const compatible = CATEGORY_COMPATIBILITY[a] || [];
  return compatible.includes(b) ? 0.5 : 0;
}

export function computeDeterministicScore(lostReport, foundReport) {
  const attribute_score = computeAttributeScore(lostReport.public_attrs, foundReport.public_attrs);
  const time_score = computeTimeScore(lostReport.event_time, foundReport.event_time);
  const location_score = computeLocationScore(lostReport.location, foundReport.location);
  const category_score = computeCategoryScore(lostReport.category, foundReport.category);

  const detWeightSum = WEIGHTS.attributes + WEIGHTS.time + WEIGHTS.location + WEIGHTS.category;
  const weighted =
    attribute_score * WEIGHTS.attributes +
    time_score * WEIGHTS.time +
    location_score * WEIGHTS.location +
    category_score * WEIGHTS.category;

  const deterministic_score = Number((weighted / detWeightSum).toFixed(3));

  return {
    attribute_score,
    time_score,
    location_score,
    category_score,
    deterministic_score,
  };
}

export function computeFinalScore({
  attribute_score,
  description_score,
  location_score,
  time_score,
  category_score,
  conflict_count = 0,
}) {
  const raw =
    attribute_score * WEIGHTS.attributes +
    description_score * WEIGHTS.description +
    location_score * WEIGHTS.location +
    time_score * WEIGHTS.time +
    category_score * WEIGHTS.category -
    conflict_count * CONFLICT_PENALTY;

  const clamped = Math.max(0, Math.min(1, raw));
  return Number(clamped.toFixed(3));
}

export function computeDistinctiveness(report) {
  const pub = report?.public_attrs || {};
  const priv = report?.private_attrs || {};
  const category = normalizeText(report?.category);
  const itemType = normalizeText(pub.item_type);

  let points = 0;
  if (normalizeText(pub.brand)) points += 1;
  if (itemType && itemType !== category) points += 1;
  if (normalizeText(pub.size)) points += 1;

  const hasPrivate = ['distinctive_marks', 'contents', 'stickers_or_engravings', 'other_unique_details']
    .some((k) => Array.isArray(priv[k]) && priv[k].length > 0);
  if (hasPrivate) points += 1;

  return points;
}

export function getConfidenceLabel(score, { location_score = 0.5, time_score = 0.5, bothGeneric = false } = {}) {
  let label = 'low';
  if (score >= THRESHOLDS.high) label = 'high';
  else if (score >= THRESHOLDS.medium) label = 'medium';

  const notes = [];
  let capped = false;

  if (bothGeneric) {
    capped = true;
    notes.push(LABEL_RULES.genericNote);
  }

  if (location_score <= LABEL_RULES.lowLocationScore && time_score < LABEL_RULES.lowTimeScore) {
    capped = true;
  }

  if (capped && label === 'high') {
    label = 'medium';
  }

  return {
    label,
    capped,
    note: notes.length > 0 ? notes.join(' ') : null,
  };
}
