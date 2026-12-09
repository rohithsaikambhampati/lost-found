import { useEffect, useState, useCallback } from 'react';

export default function RecoveryPage({ matchId, role, currentUser, onBack }) {
  const [recovery, setRecovery] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionMsg, setActionMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showProblemForm, setShowProblemForm] = useState(false);
  const [problemReason, setProblemReason] = useState('');

  const loadRecovery = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/recovery/${matchId}`, {
        headers: { 'x-role': role, 'x-user': currentUser },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Failed to load recovery (${res.status})`);
      }
      setRecovery(data.recovery);
    } catch (err) {
      setError(err.message || 'Unable to load recovery details.');
    } finally {
      setLoading(false);
    }
  }, [matchId, role, currentUser]);

  useEffect(() => {
    loadRecovery();
  }, [loadRecovery]);

  async function handleConfirm() {
    const confirmRole = role.toLowerCase() === 'finder' ? 'finder' : 'owner';
    setSubmitting(true);
    setError('');
    setActionMsg('');
    try {
      const res = await fetch(`/api/recovery/${matchId}/confirm`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-role': role,
          'x-user': currentUser,
        },
        body: JSON.stringify({ role: confirmRole }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Confirmation failed (${res.status})`);
      }
      setActionMsg(
        data.status === 'completed'
          ? 'Both parties confirmed! Item marked Recovered.'
          : 'Handover confirmed. Waiting for the other party.'
      );
      await loadRecovery();
    } catch (err) {
      setError(err.message || 'Failed to confirm handover.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReportProblem(e) {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const res = await fetch(`/api/recovery/${matchId}/report-problem`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-role': role,
          'x-user': currentUser,
        },
        body: JSON.stringify({ reason: problemReason.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Failed to report problem (${res.status})`);
      }
      setShowProblemForm(false);
      setActionMsg('Problem reported and escalated to Admin.');
      await loadRecovery();
    } catch (err) {
      setError(err.message || 'Failed to report problem.');
    } finally {
      setSubmitting(false);
    }
  }

  const plan = recovery?.plan || {};
  const isCompleted = recovery?.status === 'completed' || recovery?.match_status === 'recovered';

  const steps = [
    { label: 'Approved', done: Boolean(recovery) },
    { label: 'Plan ready', done: Boolean(plan?.suggested_place) },
    { label: 'Owner confirmed', done: Boolean(recovery?.owner_confirmed) },
    { label: 'Finder confirmed', done: Boolean(recovery?.finder_confirmed) },
    { label: 'Recovered', done: isCompleted },
  ];

  const isOwnerUser =
    currentUser.trim().toLowerCase() === String(recovery?.lost_report?.user_name || '').trim().toLowerCase();
  const isFinderUser =
    currentUser.trim().toLowerCase() === String(recovery?.found_report?.user_name || '').trim().toLowerCase();
  const alreadyConfirmed =
    (role.toLowerCase() === 'owner' && recovery?.owner_confirmed) ||
    (role.toLowerCase() === 'finder' && recovery?.finder_confirmed);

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
            Recovery &amp; Handover — Match #{matchId}
          </h1>
        </div>
        {recovery && (
          <span
            className={`rounded-full px-3 py-1 text-xs font-semibold uppercase ${
              isCompleted
                ? 'bg-emerald-100 text-emerald-800'
                : recovery.status === 'disputed'
                ? 'bg-rose-100 text-rose-800'
                : 'bg-amber-100 text-amber-800'
            }`}
          >
            {isCompleted ? 'Recovered' : recovery.status.replace(/_/g, ' ')}
          </span>
        )}
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
          {error}
        </div>
      )}

      {actionMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-medium text-emerald-800">
          {actionMsg}
        </div>
      )}

      {loading && (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Loading recovery plan...
        </div>
      )}

      {!loading && recovery && (
        <>
          {isCompleted && (
            <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-6 text-center space-y-2">
              <span className="inline-flex rounded-full bg-emerald-600 px-3 py-1 text-xs font-bold uppercase text-white">
                Recovered
              </span>
              <h2 className="text-xl font-semibold text-emerald-900">Item Successfully Recovered!</h2>
              <p className="text-sm text-emerald-800">
                Both the owner and finder have confirmed the handover. This case is now closed.
              </p>
            </div>
          )}

          {/* Step Tracker */}
          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="mb-4 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Recovery Progress
            </h2>
            <div className="grid gap-3 sm:grid-cols-5">
              {steps.map((s, idx) => (
                <div
                  key={s.label}
                  className={`rounded-lg border p-3 text-center text-xs font-medium ${
                    s.done
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-slate-200 bg-slate-50 text-slate-500'
                  }`}
                >
                  <div className="mb-1 text-[11px] font-bold">
                    {s.done ? '✓' : idx + 1}
                  </div>
                  {s.label}
                </div>
              ))}
            </div>
          </section>

          {/* Handover Plan */}
          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-900">Safe Handover Plan</h2>
              {plan.fallback && (
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                  Standard handover plan
                </span>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-lg bg-slate-50 p-4">
                <div className="text-xs font-semibold uppercase text-slate-500">Suggested Place</div>
                <p className="mt-1 text-sm font-medium text-slate-900">{plan.suggested_place}</p>
              </div>
              <div className="rounded-lg bg-slate-50 p-4">
                <div className="text-xs font-semibold uppercase text-slate-500">Suggested Window</div>
                <p className="mt-1 text-sm font-medium text-slate-900">{plan.suggested_window}</p>
              </div>
            </div>

            {plan.message_to_owner && (
              <p className="rounded-lg border border-indigo-100 bg-indigo-50/60 p-4 text-sm text-indigo-900">
                {plan.message_to_owner}
              </p>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <h3 className="text-xs font-semibold uppercase text-slate-500">What to Bring</h3>
                <ul className="mt-2 list-disc space-y-1 pl-4 text-sm text-slate-700">
                  {(plan.what_to_bring || []).map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
              </div>
              <div>
                <h3 className="text-xs font-semibold uppercase text-slate-500">Safety Tips</h3>
                <ul className="mt-2 list-disc space-y-1 pl-4 text-sm text-slate-700">
                  {(plan.safety_tips || []).map((tip, i) => (
                    <li key={i}>{tip}</li>
                  ))}
                </ul>
              </div>
            </div>

            {!isCompleted && recovery.status !== 'disputed' && (
              <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
                {(isOwnerUser || isFinderUser) && (
                  <button
                    type="button"
                    disabled={submitting || alreadyConfirmed}
                    onClick={handleConfirm}
                    className="rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {alreadyConfirmed ? 'Already confirmed' : 'Confirm handover'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setShowProblemForm((v) => !v)}
                  className="rounded-lg border border-rose-300 bg-white px-4 py-2.5 text-sm font-medium text-rose-700 hover:bg-rose-50"
                >
                  Report a problem
                </button>
              </div>
            )}

            {showProblemForm && (
              <form onSubmit={handleReportProblem} className="space-y-3 border-t border-slate-100 pt-4">
                <textarea
                  rows={2}
                  required
                  value={problemReason}
                  onChange={(e) => setProblemReason(e.target.value)}
                  placeholder="Describe the issue with the handover..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-700"
                >
                  Submit Problem Report
                </button>
              </form>
            )}
          </section>
        </>
      )}
    </div>
  );
}
