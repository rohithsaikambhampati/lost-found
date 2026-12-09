import { Router } from 'express';
import db from '../db/database.js';

const router = Router();

router.get('/', (req, res, next) => {
  try {
    const role = String(req.headers['x-role'] || '').trim().toLowerCase();
    const user = String(req.headers['x-user'] || '').trim();

    let rows;
    if (role === 'admin') {
      rows = db
        .prepare("SELECT * FROM notifications WHERE LOWER(user_name) = 'admin' OR (? != '' AND LOWER(user_name) = LOWER(?)) ORDER BY id DESC LIMIT 50")
        .all(user, user);
    } else if (user) {
      rows = db
        .prepare('SELECT * FROM notifications WHERE LOWER(user_name) = LOWER(?) ORDER BY id DESC LIMIT 50')
        .all(user);
    } else {
      rows = [];
    }

    const unread_count = rows.filter((n) => !n.read).length;
    return res.status(200).json({ notifications: rows, unread_count });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/read', (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid notification id.' });
    }
    const existing = db.prepare('SELECT id FROM notifications WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ error: 'Notification not found.' });
    }
    db.prepare('UPDATE notifications SET read = 1 WHERE id = ?').run(id);
    return res.status(200).json({ ok: true, id });
  } catch (err) {
    return next(err);
  }
});

export default router;
