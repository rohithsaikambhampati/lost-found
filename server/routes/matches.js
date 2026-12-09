import { Router } from 'express';
import db from '../db/database.js';
import { runMatching } from '../services/detectiveAgent.js';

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

function canViewRawDescription(row, req) {
  const role = String(req.headers['x-role'] || '').trim().toLowerCase();
  const user = String(req.headers['x-user'] || '').trim().toLowerCase();

  if (role === 'admin') return true;
  if (user && user === String(row.user_name || '').trim().toLowerCase()) {
    return true;
  }
  return false;
}

function publicReportView(row, req) {
  if (!row) return null;
  const publicAttrs = parseJson(row.public_attrs, {});
  const description = canViewRawDescription(row, req)
    ? row.description
    : publicAttrs.summary || null;

  return {
    id: row.id,
    type: row.type,
    user_name: row.user_name,
    title: row.title,
    description,
    location: row.location,
    event_time: row.event_time,
    image_path: row.image_path,
    public_attrs: publicAttrs,
    category: row.category,
    status: row.status,
    created_at: row.created_at,
  };
}

function formatMatchRow(row, req) {
  const lostRow = db.prepare('SELECT * FROM reports WHERE id = ?').get(row.lost_id);
  const foundRow = db.prepare('SELECT * FROM reports WHERE id = ?').get(row.found_id);

  return {
    id: row.id,
    lost_id: row.lost_id,
    found_id: row.found_id,
    score: row.score,
    confidence_label: row.confidence_label,
    notes: row.notes || null,
    reasoning: row.reasoning,
    matching_points: parseJson(row.matching_points, []),
    conflicts: parseJson(row.conflicts, []),
    unverified_details: parseJson(row.unverified_details, []),
    score_breakdown: parseJson(row.score_breakdown, {}),
    status: row.status,
    created_at: row.created_at,
    lost_report: publicReportView(lostRow, req),
    found_report: publicReportView(foundRow, req),
  };
}

router.post('/rerun-all', async (req, res, next) => {
  try {
    const role = String(req.headers['x-role'] || '').trim().toLowerCase();
    if (role !== 'admin') {
      return res.status(403).json({ error: 'Admin role is required to rerun all matches.' });
    }

    const openReports = db
      .prepare("SELECT id, type, title FROM reports WHERE status = 'open' ORDER BY id ASC")
      .all();

    const results = [];
    for (const report of openReports) {
      const outcome = await runMatching(report.id);
      results.push({
        report_id: report.id,
        type: report.type,
        title: report.title,
        candidatesFound: outcome.candidatesFound,
        matchesCreated: outcome.matchesCreated,
      });
    }

    return res.status(200).json({ ok: true, processed: openReports.length, results });
  } catch (err) {
    return next(err);
  }
});

router.get('/', (req, res, next) => {
  try {
    const reportIdParam = req.query.report_id;
    let rows;

    if (reportIdParam !== undefined && reportIdParam !== '') {
      const reportId = Number(reportIdParam);
      if (!Number.isInteger(reportId) || reportId <= 0) {
        return res.status(400).json({ error: 'Invalid report_id query parameter.' });
      }
      rows = db
        .prepare('SELECT * FROM matches WHERE lost_id = ? OR found_id = ? ORDER BY score DESC, id DESC')
        .all(reportId, reportId);
    } else {
      rows = db.prepare('SELECT * FROM matches ORDER BY score DESC, id DESC').all();
    }

    const matches = rows.map((row) => formatMatchRow(row, req));
    return res.status(200).json({ matches });
  } catch (err) {
    return next(err);
  }
});

router.get('/:id', (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid match id.' });
    }
    const row = db.prepare('SELECT * FROM matches WHERE id = ?').get(id);
    if (!row) {
      return res.status(404).json({ error: 'Match not found.' });
    }
    return res.status(200).json({ match: formatMatchRow(row, req) });
  } catch (err) {
    return next(err);
  }
});

export default router;
