import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs/promises';
import { fileURLToPath } from 'url';
import db from '../db/database.js';
import { analyzeReport } from '../services/intakeAgent.js';
import { runMatching } from '../services/detectiveAgent.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const uploadsDir = path.resolve(__dirname, '../uploads');

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, uploadsDir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
    const unique = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    cb(null, `report-${unique}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_MIME_TYPES.has(file.mimetype) || !ALLOWED_EXTS.has(ext)) {
      const err = new Error('Invalid image type. Only JPG, PNG, and WEBP images are allowed.');
      err.status = 400;
      return cb(err);
    }
    return cb(null, true);
  },
});

function parseJsonColumn(value, fallback) {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function isOwnerOrAdmin(report, req) {
  const role = String(req.headers['x-role'] || '').trim().toLowerCase();
  const user = String(req.headers['x-user'] || '').trim().toLowerCase();
  if (role === 'admin') return true;
  if (user && user === String(report.user_name || '').trim().toLowerCase()) return true;
  return false;
}

function canViewPrivateAttrs(report, req) {
  const role = String(req.headers['x-role'] || '').trim().toLowerCase();
  const user = String(req.headers['x-user'] || '').trim().toLowerCase();

  if (role === 'admin') {
    return true;
  }
  if (report.type === 'found') {
    return false;
  }
  if (role === 'owner' && user && user === String(report.user_name || '').trim().toLowerCase()) {
    return true;
  }
  return false;
}

function formatReport(row, req, { includePrivate = false } = {}) {
  const publicAttrs = parseJsonColumn(row.public_attrs, {});
  const description = isOwnerOrAdmin(row, req)
    ? row.description
    : publicAttrs.summary || row.title;

  const formatted = {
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

  if (includePrivate && canViewPrivateAttrs(row, req)) {
    formatted.private_attrs = parseJsonColumn(row.private_attrs, {});
  }

  return formatted;
}

const router = Router();

router.post('/', upload.single('image'), async (req, res, next) => {
  const uploadedFilePath = req.file ? req.file.path : null;

  try {
    const type = String(req.body.type || '').trim().toLowerCase();
    const userName = String(req.body.user_name || '').trim();
    const title = String(req.body.title || '').trim();
    const description = typeof req.body.description === 'string' ? req.body.description.trim() : '';
    const hiddenDetails = typeof req.body.hidden_details === 'string' ? req.body.hidden_details.trim() : '';
    const location = typeof req.body.location === 'string' ? req.body.location.trim() : '';
    const eventTime = typeof req.body.event_time === 'string' ? req.body.event_time.trim() : '';
    const isDemo = req.body.is_demo === '1' || req.body.is_demo === 'true' ? 1 : 0;

    if (!['lost', 'found'].includes(type)) {
      const err = new Error('type must be either "lost" or "found".');
      err.status = 400;
      throw err;
    }
    if (!userName) {
      const err = new Error('user_name is required.');
      err.status = 400;
      throw err;
    }
    if (!title) {
      const err = new Error('title is required.');
      err.status = 400;
      throw err;
    }
    if (!description) {
      const err = new Error('description is required.');
      err.status = 400;
      throw err;
    }

    const analysis = await analyzeReport({
      imagePath: uploadedFilePath,
      description,
      type,
      hiddenDetails,
    });

    const imageWebPath = req.file ? `/uploads/${req.file.filename}` : null;

    const insertReport = db.prepare(`
      INSERT INTO reports (
        type, user_name, title, description, location, event_time,
        image_path, public_attrs, private_attrs, category, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertLog = db.prepare(`
      INSERT INTO agent_logs (report_id, agent_name, action, detail)
      VALUES (?, ?, ?, ?)
    `);

    const saveTransaction = db.transaction(() => {
      const info = insertReport.run(
        type,
        userName,
        title,
        description || null,
        location || null,
        eventTime || null,
        imageWebPath,
        JSON.stringify(analysis.public_attrs),
        JSON.stringify(analysis.private_attrs),
        analysis.category,
        isDemo
      );

      const reportId = info.lastInsertRowid;

      insertLog.run(
        reportId,
        'IntakeAgent',
        'received report',
        `type=${type}, title="${title}", has_image=${Boolean(imageWebPath)}`
      );
      insertLog.run(
        reportId,
        'IntakeAgent',
        'extracting attributes',
        imageWebPath ? 'Analyzing image and text description' : 'Analyzing text description only'
      );

      const completionDetail = analysis.fallback
        ? `category=${analysis.category}, confidence=${analysis.confidence} (fallback after invalid JSON: ${analysis.error})`
        : `category=${analysis.category}, confidence=${analysis.confidence}`;

      insertLog.run(
        reportId,
        'IntakeAgent',
        `extraction complete (${analysis.category}, ${analysis.confidence})`,
        completionDetail
      );

      return reportId;
    });

    const reportId = saveTransaction();
    const savedRow = db.prepare('SELECT * FROM reports WHERE id = ?').get(reportId);

    res.status(201).json({
      report: formatReport(savedRow, req, { includePrivate: true }),
      analysis: {
        category: analysis.category,
        public_attrs: analysis.public_attrs,
        confidence: analysis.confidence,
        fallback: analysis.fallback,
      },
    });

    setImmediate(() => {
      runMatching(Number(reportId)).catch((err) => {
        console.error(`Async matching failed for report #${reportId}:`, err.message);
      });
    });
  } catch (err) {
    if (uploadedFilePath) {
      await fs.unlink(uploadedFilePath).catch(() => {});
    }
    next(err);
  }
});

router.get('/', (req, res, next) => {
  try {
    const typeFilter = req.query.type ? String(req.query.type).trim().toLowerCase() : null;
    let rows;

    if (typeFilter) {
      if (!['lost', 'found'].includes(typeFilter)) {
        return res.status(400).json({ error: 'type query parameter must be "lost" or "found".' });
      }
      rows = db.prepare('SELECT * FROM reports WHERE type = ? ORDER BY id DESC').all(typeFilter);
    } else {
      rows = db.prepare('SELECT * FROM reports ORDER BY id DESC').all();
    }

    const reports = rows.map((row) => formatReport(row, req, { includePrivate: false }));
    return res.status(200).json({ reports });
  } catch (err) {
    return next(err);
  }
});

router.get('/:id', (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid report id.' });
    }
    const row = db.prepare('SELECT * FROM reports WHERE id = ?').get(id);
    if (!row) {
      return res.status(404).json({ error: 'Report not found.' });
    }
    return res.status(200).json({ report: formatReport(row, req, { includePrivate: true }) });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/rematch', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid report id.' });
    }
    const row = db.prepare('SELECT id FROM reports WHERE id = ?').get(id);
    if (!row) {
      return res.status(404).json({ error: 'Report not found.' });
    }
    const result = await runMatching(id);
    return res.status(200).json({ ok: true, ...result });
  } catch (err) {
    return next(err);
  }
});

export default router;
