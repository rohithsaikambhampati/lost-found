import { Router } from 'express';
import db from '../db/database.js';
import { createNotification, notifyAdmin } from '../services/notificationService.js';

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

function publicReportSummary(row) {
  if (!row) return null;
  return {
    id: row.id,
    type: row.type,
    user_name: row.user_name,
    title: row.title,
    location: row.location,
    image_path: row.image_path,
    public_attrs: parseJson(row.public_attrs, {}),
    category: row.category,
    status: row.status,
  };
}

function loadMatchAndParticipants(matchId) {
  const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
  if (!match) return { error: { status: 404, message: 'Match not found.' } };

  const lostReport = db.prepare('SELECT * FROM reports WHERE id = ?').get(match.lost_id);
  const foundReport = db.prepare('SELECT * FROM reports WHERE id = ?').get(match.found_id);
  if (!lostReport || !foundReport) {
    return { error: { status: 404, message: 'Associated reports not found.' } };
  }

  return { match, lostReport, foundReport };
}

function isParticipant(req, lostReport, foundReport) {
  const role = String(req.headers['x-role'] || '').trim().toLowerCase();
  const user = String(req.headers['x-user'] || '').trim().toLowerCase();
  if (role === 'admin') return true;
  if (!user) return false;
  return (
    user === String(lostReport.user_name || '').trim().toLowerCase() ||
    user === String(foundReport.user_name || '').trim().toLowerCase()
  );
}

router.get('/:matchId', (req, res, next) => {
  try {
    const matchId = Number(req.params.matchId);
    if (!Number.isInteger(matchId) || matchId <= 0) {
      return res.status(400).json({ error: 'Invalid matchId.' });
    }

    const { error, match, lostReport, foundReport } = loadMatchAndParticipants(matchId);
    if (error) return res.status(error.status).json({ error: error.message });

    if (!isParticipant(req, lostReport, foundReport)) {
      return res.status(403).json({ error: 'Only the match owner, finder, or Admin can view recovery details.' });
    }

    const record = db.prepare('SELECT * FROM recovery_records WHERE match_id = ?').get(matchId);
    if (!record) {
      return res.status(404).json({ error: 'Recovery record not found for this match.' });
    }

    return res.status(200).json({
      recovery: {
        id: record.id,
        match_id: record.match_id,
        match_status: match.status,
        plan: parseJson(record.plan, {}),
        owner_confirmed: Boolean(record.owner_confirmed),
        finder_confirmed: Boolean(record.finder_confirmed),
        status: record.status,
        created_at: record.created_at,
        completed_at: record.completed_at,
        lost_report: publicReportSummary(lostReport),
        found_report: publicReportSummary(foundReport),
      },
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/:matchId/confirm', (req, res, next) => {
  try {
    const matchId = Number(req.params.matchId);
    if (!Number.isInteger(matchId) || matchId <= 0) {
      return res.status(400).json({ error: 'Invalid matchId.' });
    }

    const confirmRole = String(req.body?.role || '').trim().toLowerCase();
    if (!['owner', 'finder'].includes(confirmRole)) {
      return res.status(400).json({ error: 'role must be "owner" or "finder".' });
    }

    const { error, match, lostReport, foundReport } = loadMatchAndParticipants(matchId);
    if (error) return res.status(error.status).json({ error: error.message });

    const user = String(req.headers['x-user'] || '').trim().toLowerCase();
    const expectedUser =
      confirmRole === 'owner'
        ? String(lostReport.user_name || '').trim().toLowerCase()
        : String(foundReport.user_name || '').trim().toLowerCase();

    if (!user || user !== expectedUser) {
      return res.status(403).json({ error: `Only the ${confirmRole} (${expectedUser}) can confirm for this role.` });
    }

    const record = db.prepare('SELECT * FROM recovery_records WHERE match_id = ?').get(matchId);
    if (!record) {
      return res.status(404).json({ error: 'Recovery record not found.' });
    }

    if (record.status === 'completed') {
      return res.status(400).json({ error: 'Recovery is already completed.' });
    }
    if (confirmRole === 'owner' && record.owner_confirmed) {
      return res.status(400).json({ error: 'Owner has already confirmed handover.' });
    }
    if (confirmRole === 'finder' && record.finder_confirmed) {
      return res.status(400).json({ error: 'Finder has already confirmed handover.' });
    }

    const newOwnerConfirmed = confirmRole === 'owner' ? 1 : record.owner_confirmed;
    const newFinderConfirmed = confirmRole === 'finder' ? 1 : record.finder_confirmed;
    const bothConfirmed = Boolean(newOwnerConfirmed && newFinderConfirmed);
    const nextStatus = bothConfirmed ? 'completed' : 'awaiting_other_party';

    db.transaction(() => {
      if (bothConfirmed) {
        db.prepare(
          "UPDATE recovery_records SET owner_confirmed = ?, finder_confirmed = ?, status = 'completed', completed_at = datetime('now') WHERE id = ?"
        ).run(newOwnerConfirmed, newFinderConfirmed, record.id);
        db.prepare("UPDATE matches SET status = 'recovered' WHERE id = ?").run(matchId);
        db.prepare("UPDATE reports SET status = 'recovered' WHERE id IN (?, ?)").run(
          match.lost_id,
          match.found_id
        );
      } else {
        db.prepare(
          'UPDATE recovery_records SET owner_confirmed = ?, finder_confirmed = ?, status = ? WHERE id = ?'
        ).run(newOwnerConfirmed, newFinderConfirmed, nextStatus, record.id);
      }

      db.prepare(
        'INSERT INTO agent_logs (report_id, agent_name, action, detail) VALUES (?, ?, ?, ?)'
      ).run(
        match.lost_id,
        'RecoveryCoordinator',
        `${confirmRole} confirmed handover`,
        `match_id=${matchId}`
      );

      if (bothConfirmed) {
        db.prepare(
          'INSERT INTO agent_logs (report_id, agent_name, action, detail) VALUES (?, ?, ?, ?)'
        ).run(match.lost_id, 'RecoveryCoordinator', 'item marked recovered', `match_id=${matchId}`);

        createNotification({
          user_name: lostReport.user_name,
          type: 'recovered',
          message: 'Handover confirmed by both parties. Your item is marked recovered.',
          related_match_id: matchId,
        });
        createNotification({
          user_name: foundReport.user_name,
          type: 'recovered',
          message: 'Handover confirmed by both parties. The item is marked recovered.',
          related_match_id: matchId,
        });
      } else {
        const otherUser = confirmRole === 'owner' ? foundReport.user_name : lostReport.user_name;
        createNotification({
          user_name: otherUser,
          type: 'handover_confirmed',
          message: 'The other party confirmed the handover. Please confirm once completed.',
          related_match_id: matchId,
        });
      }
    })();

    return res.status(200).json({
      ok: true,
      match_id: matchId,
      owner_confirmed: Boolean(newOwnerConfirmed),
      finder_confirmed: Boolean(newFinderConfirmed),
      status: nextStatus,
      match_status: bothConfirmed ? 'recovered' : match.status,
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/:matchId/report-problem', (req, res, next) => {
  try {
    const matchId = Number(req.params.matchId);
    if (!Number.isInteger(matchId) || matchId <= 0) {
      return res.status(400).json({ error: 'Invalid matchId.' });
    }

    const { error, match, lostReport, foundReport } = loadMatchAndParticipants(matchId);
    if (error) return res.status(error.status).json({ error: error.message });

    if (!isParticipant(req, lostReport, foundReport)) {
      return res.status(403).json({ error: 'Only participants can report a problem.' });
    }

    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';

    db.transaction(() => {
      db.prepare("UPDATE recovery_records SET status = 'disputed' WHERE match_id = ?").run(matchId);
      db.prepare("UPDATE matches SET status = 'needs_admin', admin_flag = 1, admin_note = ? WHERE id = ?").run(
        reason || 'Handover problem reported',
        matchId
      );
      db.prepare(
        'INSERT INTO agent_logs (report_id, agent_name, action, detail) VALUES (?, ?, ?, ?)'
      ).run(
        match.lost_id,
        'RecoveryCoordinator',
        'handover problem reported',
        `match_id=${matchId}${reason ? `, reason=${reason}` : ''}`
      );
      notifyAdmin({
        type: 'recovery_disputed',
        message: `A handover problem was reported for Match #${matchId} and requires admin review.`,
        related_match_id: matchId,
      });
    })();

    return res.status(200).json({ ok: true, match_id: matchId, status: 'disputed' });
  } catch (err) {
    return next(err);
  }
});

export default router;
