import { useEffect, useState, useCallback } from 'react';

const MAX_LEN = 300;

export default function VerificationPage({ match, role, onBack }) {
  const [attemptId, setAttemptId] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [answers, setAnswers] = useState({});
  const [attemptsLeft, setAttemptsLeft] = useState(null);
  const [cooldown, setCooldown] = useState(0);

  const [loadingQuestions, setLoadingQuestions] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [resultState, setResultState] = useState(null);

  const ownerName = match?.lost_report?.user_name || '';

  const startVerification = useCallback(async () => {
    setLoadingQuestions(true);
    setError('');
    setResultState(null);
    try {
      const res = await fetch(`/api/matches/${match.id}/verification/start`, {
        method: 'POST',
        headers: {
          'x-role': role,
          'x-user': ownerName,
        },
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 429 && data.retry_after) {
        setCooldown(Number(data.retry_after));
        setError(data.error || 'Please wait before trying again.');
        return;
      }
      if (!res.ok) {
        throw new Error(data.error || `Failed to start verification (${res.status})`);
      }
      if (data.needs_admin) {
        setResultState({
          status: 'needs_admin',
          message: data.message || 'Submitted for admin review',
        });
        return;
      }
      setAttemptId(data.attempt_id);
      setQuestions(Array.isArray(data.questions) ? data.questions : []);
      setAttemptsLeft(data.attempts_left);
      const initial = {};
      for (const q of data.questions || []) {
        initial[q.id] = '';
      }
      setAnswers(initial);
    } catch (err) {
      setError(err.message || 'Unable to start verification.');
    } finally {
      setLoadingQuestions(false);
    }
  }, [match.id, role, ownerName]);

  useEffect(() => {
    startVerification();
  }, [startVerification]);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const timer = setInterval(() => {
      setCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');

    const payloadAnswers = questions.map((q) => ({
      id: q.id,
      text: (answers[q.id] || '').trim(),
    }));

    if (payloadAnswers.some((a) => !a.text)) {
      setError('Please answer all 3 questions before submitting.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/verification/${attemptId}/answer`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-role': role,
          'x-user': ownerName,
        },
        body: JSON.stringify({ answers: payloadAnswers }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Submission failed (${res.status})`);
      }
      setResultState(data);
      setAttemptsLeft(data.attempts_left);
      if (data.status === 'failed') {
        setCooldown(60);
      }
    } catch (err) {
      setError(err.message || 'Failed to submit answers.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <button
            type="button"
            onClick={onBack}
            className="text-sm font-medium text-indigo-600 hover:text-indigo-800"
          >
            &larr; Back to Matches
          </button>
          <h1 className="mt-2 text-2xl font-semibold text-slate-900">
            Verify Ownership — Match #{match.id}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Answer these questions based on private details only the true owner would know.
          </p>
        </div>

        {attemptsLeft !== null && (
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
            Attempts left: {attemptsLeft}
          </span>
        )}
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
          {error}
          {cooldown > 0 && (
            <span className="ml-2 font-semibold">Cooldown: {cooldown}s remaining</span>
          )}
        </div>
      )}

      {loadingQuestions && (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
          Verification Agent is preparing your questions...
        </div>
      )}

      {!loadingQuestions && resultState && (
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
          <div
            className={`rounded-lg border p-4 text-sm font-medium ${
              resultState.status === 'verified_pending_admin' || resultState.status === 'needs_admin'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : resultState.status === 'locked'
                ? 'border-rose-200 bg-rose-50 text-rose-800'
                : 'border-amber-200 bg-amber-50 text-amber-800'
            }`}
          >
            {resultState.message}
            {resultState.status === 'failed' && typeof resultState.attempts_left === 'number' && (
              <span className="ml-2 font-normal">
                ({resultState.attempts_left} attempt{resultState.attempts_left === 1 ? '' : 's'} left)
              </span>
            )}
          </div>

          {resultState.status === 'failed' && resultState.attempts_left > 0 && (
            <div className="flex items-center gap-4">
              <button
                type="button"
                disabled={cooldown > 0}
                onClick={startVerification}
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {cooldown > 0 ? `Try again in ${cooldown}s` : 'Try Again with New Questions'}
              </button>
            </div>
          )}
        </section>
      )}

      {!loadingQuestions && !resultState && questions.length > 0 && (
        <form onSubmit={handleSubmit} className="space-y-5 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          {questions.map((q, idx) => {
            const val = answers[q.id] || '';
            return (
              <div key={q.id} className="space-y-1.5">
                <label htmlFor={`q-${q.id}`} className="block text-sm font-medium text-slate-900">
                  {idx + 1}. {q.text}
                </label>
                <textarea
                  id={`q-${q.id}`}
                  rows={3}
                  maxLength={MAX_LEN}
                  required
                  value={val}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                  placeholder="Enter your answer..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
                <div className="text-right text-xs text-slate-400">
                  {val.length} / {MAX_LEN}
                </div>
              </div>
            );
          })}

          {submitting && (
            <div className="flex items-center gap-3 rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm font-medium text-indigo-700">
              <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent" />
              Verification Agent is reviewing your answers...
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? 'Reviewing...' : 'Submit Answers'}
          </button>
        </form>
      )}
    </div>
  );
}
