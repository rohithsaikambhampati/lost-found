import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import db, { initDatabase } from '../db/database.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverRoot = path.resolve(__dirname, '..');

export function resetDemoData() {
  initDatabase();

  const demoReports = db.prepare('SELECT id, image_path FROM reports WHERE is_demo = 1').all();
  if (demoReports.length === 0) {
    console.log('No demo reports found to remove.');
    return { removedReports: 0 };
  }

  const demoIds = demoReports.map((r) => r.id);
  const placeholders = demoIds.map(() => '?').join(', ');

  const demoMatches = db
    .prepare(`SELECT id FROM matches WHERE lost_id IN (${placeholders}) OR found_id IN (${placeholders})`)
    .all(...demoIds, ...demoIds)
    .map((m) => m.id);

  db.transaction(() => {
    if (demoMatches.length > 0) {
      const mPlace = demoMatches.map(() => '?').join(', ');
      db.prepare(`DELETE FROM notifications WHERE related_match_id IN (${mPlace})`).run(...demoMatches);
      db.prepare(`DELETE FROM recovery_records WHERE match_id IN (${mPlace})`).run(...demoMatches);
      db.prepare(`DELETE FROM verification_attempts WHERE match_id IN (${mPlace})`).run(...demoMatches);
      db.prepare(`DELETE FROM matches WHERE id IN (${mPlace})`).run(...demoMatches);
    }

    db.prepare(`DELETE FROM agent_logs WHERE report_id IN (${placeholders})`).run(...demoIds);
    db.prepare(`DELETE FROM reports WHERE id IN (${placeholders})`).run(...demoIds);
  })();

  for (const r of demoReports) {
    if (r.image_path && r.image_path.startsWith('/uploads/')) {
      const filePath = path.join(serverRoot, r.image_path.replace(/^\//, ''));
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }
  }

  console.log(`Removed ${demoReports.length} demo report(s) and their related records.`);
  return { removedReports: demoReports.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  resetDemoData();
}
