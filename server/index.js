import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { config } from './services/env.js';
import { initDatabase } from './db/database.js';
import healthRouter from './routes/health.js';
import reportsRouter from './routes/reports.js';
import logsRouter from './routes/logs.js';
import matchesRouter from './routes/matches.js';
import verificationRouter from './routes/verification.js';
import adminRouter from './routes/admin.js';
import notificationsRouter from './routes/notifications.js';
import recoveryRouter from './routes/recovery.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

initDatabase();

const app = express();

app.use(
  cors({
    origin: config.clientOrigin,
    credentials: true,
  })
);
app.use(express.json());
app.use('/uploads', express.static(path.resolve(__dirname, 'uploads')));

app.get('/', (_req, res) => {
  res.status(200).json({
    ok: true,
    service: 'lost-and-found-detective-server',
    health: '/api/health',
  });
});

app.use('/api', healthRouter);
app.use('/api/reports', reportsRouter);
app.use('/api/logs', logsRouter);
app.use('/api/matches', matchesRouter);
app.use('/api', verificationRouter);
app.use('/api/admin', adminRouter);
app.use('/api/notifications', notificationsRouter);
app.use('/api/recovery', recoveryRouter);

app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.use((err, _req, res, _next) => {
  if (err?.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ error: 'Image file size must be 5MB or less.' });
  }
  const status = err.status || 500;
  return res.status(status).json({ error: err.message || 'Internal server error' });
});

app.listen(config.port, () => {
  console.log(`Server listening on http://localhost:${config.port}`);
});
