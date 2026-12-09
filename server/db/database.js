import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const dbPath = process.env.DB_PATH
  ? path.resolve(process.env.DB_PATH)
  : path.resolve(__dirname, '../lost_and_found.db');
const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

/**
 * Initialize SQLite schema on startup if tables are missing.
 */
export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL CHECK (type IN ('lost', 'found')),
      user_name TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT,
      location TEXT,
      event_time TEXT,
      image_path TEXT,
      public_attrs JSON,
      private_attrs JSON,
      category TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS matches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lost_id INTEGER NOT NULL,
      found_id INTEGER NOT NULL,
      score REAL,
      confidence_label TEXT,
      score_breakdown JSON,
      matching_points JSON,
      conflicts JSON,
      unverified_details JSON,
      notes TEXT,
      reasoning TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (lost_id) REFERENCES reports(id) ON DELETE CASCADE,
      FOREIGN KEY (found_id) REFERENCES reports(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS verification_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id INTEGER NOT NULL,
      user_name TEXT,
      questions JSON,
      expected_facts JSON,
      answers JSON,
      verdicts JSON,
      result TEXT,
      confidence REAL,
      attempt_no INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS agent_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      report_id INTEGER,
      agent_name TEXT NOT NULL,
      action TEXT NOT NULL,
      detail TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_name TEXT NOT NULL,
      type TEXT NOT NULL,
      message TEXT NOT NULL,
      related_match_id INTEGER,
      read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (related_match_id) REFERENCES matches(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS recovery_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id INTEGER NOT NULL UNIQUE,
      plan JSON,
      owner_confirmed INTEGER NOT NULL DEFAULT 0,
      finder_confirmed INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'awaiting_confirmation',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT,
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
    );
  `);

  const reportCols = db.prepare('PRAGMA table_info(reports)').all().map((c) => c.name);
  if (!reportCols.includes('is_demo')) {
    db.exec('ALTER TABLE reports ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0');
  }

  const matchCols = db.prepare('PRAGMA table_info(matches)').all().map((c) => c.name);
  const missingMatchCols = [
    ['confidence_label', 'TEXT'],
    ['score_breakdown', 'JSON'],
    ['matching_points', 'JSON'],
    ['conflicts', 'JSON'],
    ['unverified_details', 'JSON'],
    ['notes', 'TEXT'],
    ['admin_note', 'TEXT'],
    ['admin_flag', 'INTEGER DEFAULT 0'],
  ];
  for (const [col, type] of missingMatchCols) {
    if (!matchCols.includes(col)) {
      db.exec(`ALTER TABLE matches ADD COLUMN ${col} ${type}`);
    }
  }

  const attemptCols = db.prepare('PRAGMA table_info(verification_attempts)').all().map((c) => c.name);
  const missingAttemptCols = [
    ['user_name', 'TEXT'],
    ['expected_facts', 'JSON'],
    ['verdicts', 'JSON'],
  ];
  for (const [col, type] of missingAttemptCols) {
    if (!attemptCols.includes(col)) {
      db.exec(`ALTER TABLE verification_attempts ADD COLUMN ${col} ${type}`);
    }
  }
}

export default db;
