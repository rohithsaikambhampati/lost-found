import { Router } from 'express';
import db from '../db/database.js';
import { VERIFICATION_RULES } from '../services/verificationConfig.js';
import { generateQuestions, evaluateAnswers } from '../services/verificationAgent.js';
import { notifyAdmin } from '../services/notificationService.js';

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

function logVerification(reportId, action, detail = null) {
  db.prepare(
    'INSERT INTO agent_logs (report_id, agent_name, action, detail) VALUES (?, ?, ?, ?)'
  ).run(reportId, 'VerificationAgent', action, detail);
}

router.post('/matches/:id/verification/start', async (req, res, next) => {
  try {
    const matchId = Number(req.params.id);
    if (!Number.isInteger(matchId) || matchId <= 0) {
      return res.status(400).json({ error: 'Invalid match id.' });
    }

    const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
    if (!match) {
      return res.status(404).json({ error: 'Match not found.' });
    }

    const lostReport = db.prepare('SELECT * FROM reports WHERE id = ?').get(match.lost_id);
    if (!lostReport) {
      return res.status(404).json({ error: 'Lost report not found.' });
    }

    const role = String(req.headers['x-role'] || '').trim().toLowerCase();
    const user = String(req.headers['x-user'] || '').trim();
    if (
      role !== 'owner' ||
      !user ||
      user.toLowerCase() !== String(lostReport.user_name || '').trim().toLowerCase()
    ) {
      return res.status(403).json({ error: 'Only the owner of the lost report can start verification.' });
    }

    if (!VERIFICATION_RULES.allowedLabelsForVerification.includes(String(match.confidence_label || '').toLowerCase())) {
      return res.status(400).json({ error: 'Verification is only allowed for high or medium confidence matches.' });
    }

    if (['approved', 'rejected'].includes(match.status)) {
      return res.status(400).json({ error: `Match is already ${match.status}.` });
    }

    if (match.status === 'locked') {
      return res.status(403).json({ error: 'Locked: contact admin' });
    }

    const priorAttempts = db
      .prepare(
        'SELECT * FROM verification_attempts WHERE match_id = ? AND LOWER(user_name) = LOWER(?) ORDER BY id ASC'
      )
      .all(matchId, user);

    const failedAttempts = priorAttempts.filter((a) => a.result === 'failed');
    if (failedAttempts.length >= VERIFICATION_RULES.maxAttempts) {
      db.prepare("UPDATE matches SET status = 'locked', admin_flag = 1 WHERE id = ?").run(matchId);
      logVerification(match.lost_id, 'escalated to admin', `match_id=${matchId}, reason=max_attempts_reached`);
      return res.status(403).json({ error: 'Locked: contact admin' });
    }

    if (failedAttempts.length > 0) {
      const lastFailed = failedAttempts[failedAttempts.length - 1];
      const lastMs = Date.parse(String(lastFailed.created_at).replace(' ', 'T') + 'Z');
      if (!Number.isNaN(lastMs)) {
        const elapsedSec = Math.floor((Date.now() - lastMs) / 1000);
        if (elapsedSec < VERIFICATION_RULES.cooldownSeconds) {
          const retryAfter = VERIFICATION_RULES.cooldownSeconds - elapsedSec;
          return res.status(429).json({
            error: `Please wait ${retryAfter} seconds before trying again.`,
            retry_after: retryAfter,
          });
        }
      }
    }

    logVerification(match.lost_id, 'generating questions', `match_id=${matchId}, user=${user}`);

    const previousQuestions = priorAttempts.flatMap((a) => parseJson(a.questions, []));
    const generated = await generateQuestions(match, previousQuestions);

    if (generated.needs_admin) {
      db.prepare("UPDATE matches SET status = 'needs_admin', admin_flag = 1 WHERE id = ?").run(matchId);
      logVerification(
        match.lost_id,
        'escalated to admin',
        `match_id=${matchId}, reason=${generated.error || 'no_usable_private_attrs'}`
      );
      notifyAdmin({
        type: 'verification_submitted',
        message: `Match #${matchId} requires admin review.`,
        related_match_id: matchId,
      });
      return res.status(200).json({
        needs_admin: true,
        status: 'needs_admin',
        message: 'Submitted for admin review',
      });
    }

    const attemptNo = priorAttempts.length + 1;
    const info = db
      .prepare(
        `INSERT INTO verification_attempts (match_id, user_name, questions, expected_facts, attempt_no)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        matchId,
        user,
        JSON.stringify(generated.questions),
        JSON.stringify(generated.expected_facts),
        attemptNo
      );

    logVerification(
      match.lost_id,
      'questions issued',
      `match_id=${matchId}, attempt_id=${info.lastInsertRowid}, attempt_no=${attemptNo}`
    );

    return res.status(201).json({
      attempt_id: Number(info.lastInsertRowid),
      attempt_no: attemptNo,
      attempts_left: Math.max(0, VERIFICATION_RULES.maxAttempts - failedAttempts.length),
      questions: generated.questions,
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/verification/:attemptId/answer', async (req, res, next) => {
  try {
    const attemptId = Number(req.params.attemptId);
    if (!Number.isInteger(attemptId) || attemptId <= 0) {
      return res.status(400).json({ error: 'Invalid attemptId.' });
    }

    const attempt = db.prepare('SELECT * FROM verification_attempts WHERE id = ?').get(attemptId);
    if (!attempt) {
      return res.status(404).json({ error: 'Verification attempt not found.' });
    }
    if (attempt.answers) {
      return res.status(400).json({ error: 'Answers have already been submitted for this attempt.' });
    }

    const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(attempt.match_id);
    if (!match) {
      return res.status(404).json({ error: 'Match not found.' });
    }

    const user = String(req.headers['x-user'] || '').trim();
    if (user && attempt.user_name && user.toLowerCase() !== attempt.user_name.toLowerCase()) {
      return res.status(403).json({ error: 'You are not authorized to answer this attempt.' });
    }

    const questions = parseJson(attempt.questions, []);
    const rawAnswers = req.body?.answers;
    if (!Array.isArray(rawAnswers)) {
      return res.status(400).json({ error: 'answers array is required.' });
    }

    const answerMap = new Map();
    for (const item of rawAnswers) {
      const id = String(item?.id || '').trim();
      const text = typeof item?.text === 'string' ? item.text.trim() : '';
      if (!id) {
        return res.status(400).json({ error: 'Each answer must include a question id.' });
      }
      if (!text) {
        return res.status(400).json({ error: `Answer for ${id} cannot be blank.` });
      }
      if (text.length > VERIFICATION_RULES.maxAnswerLength) {
        return res.status(400).json({
          error: `Answer for ${id} exceeds maximum length of ${VERIFICATION_RULES.maxAnswerLength} characters.`,
        });
      }
      answerMap.set(id, { id, text });
    }

    for (const q of questions) {
      if (!answerMap.has(String(q.id))) {
        return res.status(400).json({ error: `All ${questions.length} questions must be answered.` });
      }
    }

    const normalizedAnswers = questions.map((q) => answerMap.get(String(q.id)));

    logVerification(match.lost_id, 'answers received', `match_id=${match.id}, attempt_id=${attemptId}`);

    const evaluation = await evaluateAnswers(attempt, normalizedAnswers);

    logVerification(
      match.lost_id,
      `evaluation complete (${evaluation.result})`,
      `match_id=${match.id}, attempt_id=${attemptId}`
    );

    db.prepare(
      `UPDATE verification_attempts
       SET answers = ?, verdicts = ?, result = ?, confidence = ?, created_at = datetime('now')
       WHERE id = ?`
    ).run(
      JSON.stringify(normalizedAnswers),
      JSON.stringify(evaluation.verdicts),
      evaluation.result,
      evaluation.confidence,
      attemptId
    );

    const failedCount = db
      .prepare(
        "SELECT COUNT(*) as cnt FROM verification_attempts WHERE match_id = ? AND LOWER(user_name) = LOWER(?) AND result = 'failed'"
      )
      .get(match.id, attempt.user_name || '').cnt;

    const attemptsLeft = Math.max(0, VERIFICATION_RULES.maxAttempts - failedCount);

    if (evaluation.result === 'verified_pending_admin' || evaluation.result === 'needs_admin') {
      db.prepare('UPDATE matches SET status = ?, admin_flag = 1 WHERE id = ?').run(
        evaluation.result,
        match.id
      );
      logVerification(
        match.lost_id,
        'escalated to admin',
        `match_id=${match.id}, result=${evaluation.result}`
      );
      notifyAdmin({
        type: 'verification_submitted',
        message: `An ownership verification for Match #${match.id} was submitted for admin review.`,
        related_match_id: match.id,
      });
      return res.status(200).json({
        status: evaluation.result,
        message: 'Submitted for admin review',
        attempts_left: attemptsLeft,
      });
    }

    if (attemptsLeft === 0) {
      db.prepare("UPDATE matches SET status = 'locked', admin_flag = 1 WHERE id = ?").run(match.id);
      logVerification(
        match.lost_id,
        'escalated to admin',
        `match_id=${match.id}, reason=locked_after_3_failed_attempts`
      );
      notifyAdmin({
        type: 'verification_locked',
        message: `Match #${match.id} was locked after 3 failed verification attempts.`,
        related_match_id: match.id,
      });
      return res.status(200).json({
        status: 'locked',
        message: 'Locked: contact admin',
        attempts_left: 0,
      });
    }

    return res.status(200).json({
      status: 'failed',
      message: 'Not verified: try again',
      attempts_left: attemptsLeft,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
