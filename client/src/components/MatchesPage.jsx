import { useEffect, useState, useCallback } from 'react';
import VerificationPage from './VerificationPage.jsx';
import RecoveryPage from './RecoveryPage.jsx';

function ConfidenceCircle({ score }) {
  const pct = Math.round((Number(score) || 0) * 100);
  const radius = 24;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (pct / 100) * circumference;

  let strokeClass = 'stroke-amber-500';
  if (pct >= 75) strokeClass = 'stroke-emerald-600';
  else if (pct < 50) strokeClass = 'stroke-rose-500';

  return (
    <div className="relative flex h-16 w-16 items-center justify-center">
      <svg className="h-16 w-16 -rotate-90" viewBox="0 0 60 60">
        <circle
          cx="30"
          cy="30"
          r={radius}
          fill="none"
          strokeWidth="5"
          className="stroke-slate-200"
        />
        <circle
          cx="30"
          cy="30"
          r={radius}
          fill="none"
          strokeWidth="5"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
          className={strokeClass}
        />
      </svg>
      <span className="absolute text-xs font-bold text-slate-900">{pct}%</span>
    </div>
  );
}

function LabelBadge({ label }) {
  const normalized = String(label || 'low').toLowerCase();
  const styles = {
    high: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    medium: 'bg-amber-50 text-amber-700 border-amber-200',
    low: 'bg-rose-50 text-rose-700 border-rose-200',
  };
  const display = normalized.charAt(0).toUpperCase() + normalized.slice(1);
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
        styles[normalized] || styles.low
      }`}
    >
      {display}
    </span>
  );
}

function ItemPhoto({ report, tag }) {
  return (
    <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
      <div className="border-b border-slate-200 bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700">
        {tag}: {report?.title || 'Unknown'}
      </div>
      {report?.image_path ? (
        <img
          src={report.image_path}
          alt={report.title}
          className="h-44 w-full object-cover"
        />
      ) : (
        <div className="flex h-44 w-full items-center justify-center text-xs text-slate-400">
          No photo provided
        </div>
      )}
      <div className="p-3 text-xs text-slate-600">
        <span className="font-medium text-slate-800">Category:</span> {report?.category || 'other'}
        {report?.location ? ` • ${report.location}` : ''}
      </div>
    </div>
  );
}

export default function MatchesPage({ role, currentUser }) {
  const [lostReports, setLostReports] = useState([]);
  const [selectedReportId, setSelectedReportId] = useState('');
  const [matches, setMatches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [investigating, setInvestigating] = useState(false);
  const [error, setError] = useState('');
  const [verifyingMatch, setVerifyingMatch] = useState(null);
  const [recoveryMatchId, setRecoveryMatchId] = useState(null);

  const fetchMatches = useCallback(async (reportId) => {
    const query = reportId ? `?report_id=${encodeURIComponent(reportId)}` : '';
    const res = await fetch(`/api/matches${query}`, {
      headers: { 'x-role': role, 'x-user': currentUser || '' },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Failed to load matches (${res.status})`);
    }
    return Array.isArray(data.matches) ? data.matches : [];
  }, [role]);

  useEffect(() => {
    let ignore = false;
    async function init() {
      setLoading(true);
      setError('');
      try {
        const lostRes = await fetch('/api/reports?type=lost', {
          headers: { 'x-role': role },
        });
        const lostData = await lostRes.json().catch(() => ({}));
        if (!lostRes.ok) {
          throw new Error(lostData.error || 'Failed to load lost reports');
        }
        const lostList = Array.isArray(lostData.reports) ? lostData.reports : [];
        const matchList = await fetchMatches(selectedReportId);
        if (!ignore) {
          setLostReports(lostList);
          setMatches(matchList);
        }
      } catch (err) {
        if (!ignore) setError(err.message || 'Failed to load matches.');
      } finally {
        if (!ignore) setLoading(false);
      }
    }
    init();
    return () => {
      ignore = true;
    };
  }, [role, selectedReportId, fetchMatches]);

  // Poll every 3 seconds while investigating or waiting for async matches
  useEffect(() => {
    const interval = setInterval(async () => {
      try {
        const list = await fetchMatches(selectedReportId);
        setMatches(list);
      } catch {
        // Keep silent during background polling
      }
    }, 3000);
    return () => clearInterval(interval);
  }, [selectedReportId, fetchMatches]);

  async function handleRematch() {
    const targetId = selectedReportId || lostReports[0]?.id;
    if (!targetId) return;
    setInvestigating(true);
    setError('');
    try {
      const res = await fetch(`/api/reports/${targetId}/rematch`, {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Rematch failed');
      }
      const updated = await fetchMatches(selectedReportId);
      setMatches(updated);
    } catch (err) {
      setError(err.message || 'Failed to run Detective Agent.');
    } finally {
      setInvestigating(false);
    }
  }

  if (verifyingMatch) {
    return (
      <VerificationPage
        match={verifyingMatch}
        role={role}
        onBack={() => setVerifyingMatch(null)}
      />
    );
  }

  if (recoveryMatchId) {
    return (
      <RecoveryPage
        matchId={recoveryMatchId}
        role={role}
        currentUser={currentUser}
        onBack={() => setRecoveryMatchId(null)}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Matches</h1>
          <p className="mt-1 text-sm text-slate-600">
            Detective Agent candidate matches for lost item reports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Filter by lost report"
            value={selectedReportId}
            onChange={(e) => setSelectedReportId(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          >
            <option value="">All Lost Reports</option>
            {lostReports.map((r) => (
              <option key={r.id} value={r.id}>
                #{r.id} — {r.title} ({r.user_name})
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={investigating || lostReports.length === 0}
            onClick={handleRematch}
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {investigating ? 'Investigating...' : 'Run Rematch'}
          </button>
        </div>
      </div>

      {investigating && (
        <div className="flex items-center gap-3 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm font-medium text-indigo-700">
          <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent" />
          Detective is investigating...
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-700">
          {error}
        </div>
      )}

      {loading && (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Detective is investigating...
        </div>
      )}

      {!loading && !error && matches.length === 0 && (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <p className="text-sm font-medium text-slate-700">No matches yet</p>
          <p className="mt-1 text-xs text-slate-500">
            Submit both lost and found reports, or click &ldquo;Run Rematch&rdquo; to investigate.
          </p>
        </div>
      )}

      {!loading && !error && matches.length > 0 && (
        <div className="space-y-6">
          {matches.map((match) => (
            <article
              key={match.id}
              className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
                <div className="flex items-center gap-4">
                  <ConfidenceCircle score={match.score} />
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-semibold text-slate-900">
                        Match #{match.id}
                      </h2>
                      <LabelBadge label={match.confidence_label} />
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      Lost #{match.lost_id} &harr; Found #{match.found_id}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {['approved', 'recovered'].includes(match.status) ? (
                    <button
                      type="button"
                      onClick={() => setRecoveryMatchId(match.id)}
                      className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-emerald-700"
                    >
                      {match.status === 'recovered' ? 'Recovered (View)' : 'Open Recovery'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={
                        !['high', 'medium'].includes(String(match.confidence_label || '').toLowerCase()) ||
                        ['rejected', 'locked', 'superseded'].includes(match.status)
                      }
                      onClick={() => setVerifyingMatch(match)}
                      className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-slate-800 disabled:cursor-not-allowed disabled:border disabled:border-slate-300 disabled:bg-slate-100 disabled:text-slate-500"
                    >
                      {match.status === 'locked'
                        ? 'Locked (Contact Admin)'
                        : match.status === 'superseded'
                        ? 'Superseded'
                        : 'Verify ownership'}
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <ItemPhoto report={match.lost_report} tag="Lost" />
                <ItemPhoto report={match.found_report} tag="Found" />
              </div>

              {match.notes && (
                <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-800">
                  {match.notes}
                </div>
              )}

              {match.reasoning && (
                <div className="mt-5 rounded-lg bg-slate-50 p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Detective Reasoning
                  </h3>
                  <p className="mt-1 text-sm text-slate-800">{match.reasoning}</p>
                </div>
              )}

              <div className="mt-4 grid gap-4 sm:grid-cols-3">
                <div className="rounded-lg border border-emerald-100 bg-emerald-50/50 p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-emerald-800">
                    Why we think so
                  </h3>
                  {match.matching_points?.length > 0 ? (
                    <ul className="mt-2 list-disc space-y-1 pl-4 text-sm text-emerald-900">
                      {match.matching_points.map((pt, idx) => (
                        <li key={idx}>{pt}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-xs text-slate-500">No specific points listed.</p>
                  )}
                </div>

                <div className="rounded-lg border border-rose-100 bg-rose-50/50 p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-rose-800">
                    Differences spotted
                  </h3>
                  {match.conflicts?.length > 0 ? (
                    <ul className="mt-2 list-disc space-y-1 pl-4 text-sm text-rose-900">
                      {match.conflicts.map((c, idx) => (
                        <li key={idx}>{c}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-xs text-slate-500">No conflicts spotted.</p>
                  )}
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                    Unverified details
                  </h3>
                  {match.unverified_details?.length > 0 ? (
                    <ul className="mt-2 list-disc space-y-1 pl-4 text-sm text-slate-700">
                      {match.unverified_details.map((u, idx) => (
                        <li key={idx}>{u}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-xs text-slate-500">None.</p>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
