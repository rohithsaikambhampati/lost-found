import { Router } from 'express';
import db from '../db/database.js';

const router = Router();

router.get('/', (_req, res, next) => {
  try {
    const logs = db
      .prepare('SELECT * FROM agent_logs ORDER BY id DESC LIMIT 100')
      .all();
    res.status(200).json({ logs });
  } catch (err) {
    next(err);
  }
});

export default router;
