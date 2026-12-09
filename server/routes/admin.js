import { Router } from 'express';
import db from '../db/database.js';
import { initiateRecovery } from '../services/recoveryCoordinator.js';
import { createNotification } from '../services/notificationService.js';

const router = Router();

function parseJson(val, fallback) {
  if (!val) return fallback;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
}

function requireAdmin(req, res, next) {
  const role = String(req.headers['x-role'] || '').trim().toLowerCase();
  if (role !== 'admin') {
    return res.status(403).json({ error: 'Admin role is required.' });
  }
  return next();
}

function fullReportView(row) {
  if (!row) return null;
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

router.use(requireAdmin);

router.get('/reviews', (_req, res, next) => {
  try {
    const matchRows = db
      .prepare(
        `SELECT * FROM matches
         WHERE status IN ('verified_pending_admin', 'needs_admin', 'locked')
            OR (admin_flag = 1 AND status NOT IN ('approved', 'rejected'))
         ORDER BY id DESC`
      )
      .all();

    const reviews = matchRows.map((m) => {
      const lostRow = db.prepare('SELECT * FROM reports WHERE id = ?').get(m.lost_id);
      const foundRow = db.prepare('SELECT * FROM reports WHERE id = ?').get(m.found_id);
      const latestAttempt = db
        .prepare('SELECT * FROM verification_attempts WHERE match_id = ? ORDER BY id DESC LIMIT 1')
        .get(m.id);

      return {
        match_id: m.id,
        status: m.status,
        score: m.score,
        confidence_label: m.confidence_label,
        reasoning: m.reasoning,
        notes: m.notes || null,
        lost_report: fullReportView(lostRow),
        found_report: fullReportView(foundRow),
        verification: latestAttempt
          ? {
              attempt_id: latestAttempt.id,
              attempt_no: latestAttempt.attempt_no,
              user_name: latestAttempt.user_name,
              questions: parseJson(latestAttempt.questions, []),
              answers: parseJson(latestAttempt.answers, []),
              verdicts: parseJson(latestAttempt.verdicts, []),
              confidence: latestAttempt.confidence,
              result: latestAttempt.result,
              created_at: latestAttempt.created_at,
            }
          : null,
      };
    });

    return res.status(200).json({ reviews });
  } catch (err) {
    return next(err);
  }
});

router.post('/reviews/:matchId/decide', async (req, res, next) => {
  try {
    const matchId = Number(req.params.matchId);
    if (!Number.isInteger(matchId) || matchId <= 0) {
      return res.status(400).json({ error: 'Invalid matchId.' });
    }

    const decision = String(req.body?.decision || '').trim().toLowerCase();
    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
    if (!['approve', 'reject'].includes(decision)) {
      return res.status(400).json({ error: 'decision must be "approve" or "reject".' });
    }

    if (decision === 'approve') {
      const result = await initiateRecovery(matchId, note);
      return res.status(200).json({ ok: true, ...result });
    }

    const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
    if (!match) {
      return res.status(404).json({ error: 'Match not found.' });
    }
    const lostReport = db.prepare('SELECT user_name FROM reports WHERE id = ?').get(match.lost_id);

    db.transaction(() => {
      db.prepare("UPDATE matches SET status = 'rejected', admin_note = ? WHERE id = ?").run(
        note || null,
        matchId
      );
      db.prepare(
        'INSERT INTO agent_logs (report_id, agent_name, action, detail) VALUES (?, ?, ?, ?)'
      ).run(
        match.lost_id,
        'AdminReview',
        'admin decision',
        `decision=reject, match_id=${matchId}${note ? `, note=${note}` : ''}`
      );
      if (lostReport?.user_name) {
        createNotification({
          user_name: lostReport.user_name,
          type: 'claim_rejected',
          message: 'Your ownership claim was not approved.',
          related_match_id: matchId,
        });
      }
    })();

    return res.status(200).json({
      ok: true,
      match_id: matchId,
      status: 'rejected',
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
