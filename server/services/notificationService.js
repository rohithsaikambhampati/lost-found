import db from '../db/database.js';

/**
 * Create an in-app notification with generic, non-private text.
 */
export function createNotification({ user_name, type, message, related_match_id = null }) {
  if (!user_name || !message) return null;
  const info = db
    .prepare(
      'INSERT INTO notifications (user_name, type, message, related_match_id) VALUES (?, ?, ?, ?)'
    )
    .run(String(user_name).trim(), type || 'info', message, related_match_id);
  return Number(info.lastInsertRowid);
}

export function notifyAdmin({ type, message, related_match_id = null }) {
  return createNotification({
    user_name: 'Admin',
    type,
    message,
    related_match_id,
  });
}
