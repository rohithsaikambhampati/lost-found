import { GoogleGenAI } from '@google/genai';
import db from '../db/database.js';
import { config } from './env.js';
import { createNotification } from './notificationService.js';

function parseJson(val, fallback) {
  if (!val) return fallback;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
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

function buildFallbackPlan(category, generalLocation) {
  const loc = generalLocation ? `near ${generalLocation}` : 'on campus';
  return {
    suggested_place: `Campus Security Desk or Main Library Front Desk (${loc}) — Standard handover plan`,
    suggested_window: 'Daytime hours, 10:00 AM – 4:00 PM (Mon–Fri)',
    what_to_bring: [
      'A valid photo ID (student or staff ID)',
      'Your match confirmation screen in the app',
    ],
    safety_tips: [
      'Meet only at a staffed, well-lit public desk during daytime hours.',
      'Do not share personal phone numbers or meet in isolated areas.',
      'Confirm the handover in the app only after the item is inspected and returned.',
    ],
    message_to_owner: `Your ownership claim for this ${category || 'item'} was approved. Please coordinate pickup at a staffed public desk using the Standard handover plan.`,
    fallback: true,
  };
}

function buildPlanPrompt({ category, itemType, generalLocation }) {
  return `You are a Recovery Coordinator for a campus Lost & Found system.
Create a safe, public handover plan using ONLY this general public information:
- Item category: ${category || 'other'}
- General item type: ${itemType || category || 'item'}
- General location where found: ${generalLocation || 'Campus'}

Return ONLY valid JSON matching this exact schema:
{
  "suggested_place": "string",
  "suggested_window": "string",
  "what_to_bring": string[],
  "safety_tips": string[],
  "message_to_owner": "string"
}

Strict rules:
- Suggest ONLY public, well-lit, staffed locations (such as a campus security desk, main library front desk, or student administration office).
- Suggest daytime hours only.
- NEVER ask for or reveal any private item details (no scratches, stickers, card contents, or serial numbers).
- NEVER include or ask for personal phone numbers.`;
}

function validatePlan(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Plan is not an object');
  }
  const suggested_place = typeof parsed.suggested_place === 'string' ? parsed.suggested_place.trim() : '';
  const suggested_window = typeof parsed.suggested_window === 'string' ? parsed.suggested_window.trim() : '';
  const message_to_owner = typeof parsed.message_to_owner === 'string' ? parsed.message_to_owner.trim() : '';
  if (!suggested_place || !suggested_window || !message_to_owner) {
    throw new Error('Missing required plan fields');
  }
  return {
    suggested_place,
    suggested_window,
    what_to_bring: toStringArray(parsed.what_to_bring),
    safety_tips: toStringArray(parsed.safety_tips),
    message_to_owner,
    fallback: false,
  };
}

async function generateHandoverPlan({ category, itemType, generalLocation }) {
  if (!config.geminiApiKey) {
    return buildFallbackPlan(category, generalLocation);
  }

  const ai = new GoogleGenAI({ apiKey: config.geminiApiKey });
  const prompt = buildPlanPrompt({ category, itemType, generalLocation });

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const response = await ai.models.generateContent({
        model: config.geminiModel,
        contents: [{ text: prompt }],
        config: {
          responseMimeType: 'application/json',
          temperature: 0.2,
        },
      });
      const cleaned = stripMarkdownFences(response?.text ?? '');
      const parsed = JSON.parse(cleaned);
      return validatePlan(parsed);
    } catch {
      // Retry once on invalid JSON or API error, then fall back
    }
  }

  return buildFallbackPlan(category, generalLocation);
}

/**
 * Approve a match, supersede competing matches, generate a safe handover plan,
 * create a recovery_records row, and send generic notifications.
 */
export async function initiateRecovery(matchId, adminNote = '') {
  const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
  if (!match) {
    const err = new Error('Match not found.');
    err.status = 404;
    throw err;
  }

  const lostReport = db.prepare('SELECT * FROM reports WHERE id = ?').get(match.lost_id);
  const foundReport = db.prepare('SELECT * FROM reports WHERE id = ?').get(match.found_id);
  if (!lostReport || !foundReport) {
    const err = new Error('Associated lost or found report not found.');
    err.status = 404;
    throw err;
  }

  if (['recovering', 'recovered'].includes(lostReport.status) || ['recovering', 'recovered'].includes(foundReport.status)) {
    const err = new Error('One or both reports are already in recovery or recovered.');
    err.status = 400;
    throw err;
  }

  const foundPublicAttrs = parseJson(foundReport.public_attrs, {});
  const plan = await generateHandoverPlan({
    category: foundReport.category || lostReport.category,
    itemType: foundPublicAttrs.item_type,
    generalLocation: foundReport.location,
  });

  const tx = db.transaction(() => {
    db.prepare("UPDATE matches SET status = 'approved', admin_note = ? WHERE id = ?").run(
      adminNote || null,
      matchId
    );
    db.prepare("UPDATE reports SET status = 'recovering' WHERE id IN (?, ?)").run(
      match.lost_id,
      match.found_id
    );

    const supersedeInfo = db
      .prepare(
        `UPDATE matches
         SET status = 'superseded'
         WHERE id != ?
           AND (lost_id IN (?, ?) OR found_id IN (?, ?))
           AND status NOT IN ('rejected', 'superseded', 'recovered')`
      )
      .run(matchId, match.lost_id, match.found_id, match.lost_id, match.found_id);

    const existingRecovery = db.prepare('SELECT id FROM recovery_records WHERE match_id = ?').get(matchId);
    if (existingRecovery) {
      db.prepare(
        "UPDATE recovery_records SET plan = ?, owner_confirmed = 0, finder_confirmed = 0, status = 'awaiting_confirmation', completed_at = NULL WHERE id = ?"
      ).run(JSON.stringify(plan), existingRecovery.id);
    } else {
      db.prepare(
        "INSERT INTO recovery_records (match_id, plan, status) VALUES (?, ?, 'awaiting_confirmation')"
      ).run(matchId, JSON.stringify(plan));
    }

    db.prepare(
      'INSERT INTO agent_logs (report_id, agent_name, action, detail) VALUES (?, ?, ?, ?)'
    ).run(
      match.lost_id,
      'AdminReview',
      'admin decision',
      `decision=approve, match_id=${matchId}${adminNote ? `, note=${adminNote}` : ''}`
    );

    db.prepare(
      'INSERT INTO agent_logs (report_id, agent_name, action, detail) VALUES (?, ?, ?, ?)'
    ).run(
      match.lost_id,
      'RecoveryCoordinator',
      'handover plan generated',
      `match_id=${matchId}, superseded=${supersedeInfo.changes}, fallback=${plan.fallback}`
    );

    createNotification({
      user_name: lostReport.user_name,
      type: 'claim_approved',
      message: 'Your ownership claim was approved. A handover plan is ready.',
      related_match_id: matchId,
    });
    createNotification({
      user_name: foundReport.user_name,
      type: 'handover_ready',
      message: 'An ownership claim for the item you found was approved. A handover plan is ready.',
      related_match_id: matchId,
    });

    return supersedeInfo.changes;
  });

  const supersededCount = tx();
  return { match_id: matchId, status: 'approved', report_status: 'recovering', superseded_count: supersededCount, plan };
}
