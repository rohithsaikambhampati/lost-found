import { useEffect, useState, useCallback } from 'react';

function ReportDetailCard({ report, label }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          {label} (#{report?.id})
        </span>
        <span className="rounded-full bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-700">
          {report?.category}
        </span>
      </div>
      <h4 className="text-sm font-semibold text-slate-900">
        {report?.title} <span className="font-normal text-slate-500">by {report?.user_name}</span>
      </h4>
      {report?.image_path && (
        <img
          src={report.image_path}
          alt={report.title}
          className="h-36 w-full rounded-md object-cover border border-slate-200"
        />
      )}
      <p className="text-xs text-slate-700">
        <span className="font-semibold">Description:</span> {report?.description || 'None'}
      </p>
      <p className="text-xs text-slate-700">
        <span className="font-semibold">Private attrs:</span>{' '}
        <code className="rounded bg-white px-1 py-0.5 text-[11px]">
          {JSON.stringify(report?.private_attrs || {})}
        </code>
      </p>
    </div>
  );
}

export default function AdminDashboard({ role }) {
  const [reviews, setReviews] = useState([]);
  const [notes, setNotes] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [submittingId, setSubmittingId] = useState(null);

  const loadReviews = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/admin/reviews', {
        headers: { 'x-role': role },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Failed to load reviews (${res.status})`);
      }
      setReviews(Array.isArray(data.reviews) ? data.reviews : []);
    } catch (err) {
      setError(err.message || 'Unable to load admin review queue.');
    } finally {
      setLoading(false);
    }
  }, [role]);

  useEffect(() => {
    loadReviews();
  }, [loadReviews]);

  async function handleDecision(matchId, decision) {
    setSubmittingId(matchId);
    setError('');
    try {
      const res = await fetch(`/api/admin/reviews/${matchId}/decide`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-role': role,
        },
        body: JSON.stringify({
          decision,
          note: notes[matchId] || '',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Decision failed (${res.status})`);
      }
      await loadReviews();
    } catch (err) {
      setError(err.message || 'Failed to submit admin decision.');
    } finally {
      setSubmittingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Admin Review Queue</h1>
          <p className="mt-1 text-sm text-slate-600">
            Review verification Q&amp;A, AI verdicts, and approve or reject ownership claims.
          </p>
        </div>
        <button
          type="button"
          onClick={loadReviews}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          Refresh
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
          {error}
        </div>
      )}

      {loading && (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Loading review queue...
        </div>
      )}

      {!loading && !error && reviews.length === 0 && (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <p className="text-sm font-medium text-slate-700">No matches awaiting admin review.</p>
        </div>
      )}

      {!loading && reviews.length > 0 && (
        <div className="space-y-6">
          {reviews.map((item) => {
            const v = item.verification;
            return (
              <article
                key={item.match_id}
                className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-3">
                    <h2 className="text-lg font-semibold text-slate-900">Match #{item.match_id}</h2>
                    <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                      Status: {item.status}
                    </span>
                    {v && typeof v.confidence === 'number' && (
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                        Verification confidence: {Math.round(v.confidence * 100)}%
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <ReportDetailCard report={item.lost_report} label="Lost Report" />
                  <ReportDetailCard report={item.found_report} label="Found Report" />
                </div>

                {v && (
                  <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Verification Attempt #{v.attempt_no} (by {v.user_name})
                    </h3>
                    <div className="space-y-3">
                      {(v.questions || []).map((q, idx) => {
                        const ans = (v.answers || []).find((a) => a.id === q.id);
                        const verd = (v.verdicts || []).find((vd) => vd.id === q.id);
                        return (
                          <div key={q.id} className="rounded-md border border-slate-200 bg-white p-3 text-xs space-y-1">
                            <p className="font-semibold text-slate-900">
                              Q{idx + 1}: {q.text}
                            </p>
                            <p className="text-slate-700">
                              <span className="font-medium">Answer:</span> {ans?.text || '—'}
                            </p>
                            {verd && (
                              <p className="text-slate-600">
                                <span className="font-medium">AI Verdict:</span>{' '}
                                <span className="font-semibold uppercase">{verd.verdict}</span> — {verd.note}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
                  <input
                    type="text"
                    value={notes[item.match_id] || ''}
                    onChange={(e) => setNotes((prev) => ({ ...prev, [item.match_id]: e.target.value }))}
                    placeholder="Admin decision note (optional)..."
                    className="flex-1 min-w-[220px] rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                  <button
                    type="button"
                    disabled={submittingId === item.match_id}
                    onClick={() => handleDecision(item.match_id, 'approve')}
                    className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    disabled={submittingId === item.match_id}
                    onClick={() => handleDecision(item.match_id, 'reject')}
                    className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                  >
                    Reject
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
