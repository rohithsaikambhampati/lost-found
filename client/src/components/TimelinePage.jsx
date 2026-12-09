import { useEffect, useState, useCallback } from 'react';

const AGENT_STYLES = {
  IntakeAgent: { icon: '📥', dot: 'bg-emerald-600', pill: 'bg-emerald-50 text-emerald-700' },
  DetectiveAgent: { icon: '🔍', dot: 'bg-indigo-600', pill: 'bg-indigo-50 text-indigo-700' },
  VerificationAgent: { icon: '🛡️', dot: 'bg-amber-600', pill: 'bg-amber-50 text-amber-700' },
  AdminReview: { icon: '⚖️', dot: 'bg-rose-600', pill: 'bg-rose-50 text-rose-700' },
  RecoveryCoordinator: { icon: '🤝', dot: 'bg-teal-600', pill: 'bg-teal-50 text-teal-700' },
};

export default function TimelinePage() {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadLogs = useCallback(async () => {
    try {
      const res = await fetch('/api/logs');
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Failed to load logs (${res.status})`);
      }
      setLogs(Array.isArray(data.logs) ? data.logs : []);
      setError('');
    } catch (err) {
      setError(err.message || 'Unable to fetch timeline logs.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadLogs();
    const interval = setInterval(loadLogs, 3000);
    return () => clearInterval(interval);
  }, [loadLogs]);

  // Group logs by report_id (preserving newest-group-first order)
  const grouped = [];
  const groupMap = new Map();
  for (const log of logs) {
    const key = log.report_id ? `Report #${log.report_id}` : 'System';
    if (!groupMap.has(key)) {
      const entry = { key, items: [] };
      groupMap.set(key, entry);
      grouped.push(entry);
    }
    groupMap.get(key).items.push(log);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Agent Timeline</h1>
        <p className="mt-1 text-sm text-slate-600">
          Live activity grouped by report across all agents (auto-refreshing).
        </p>
      </div>

      {loading && (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Loading timeline...
        </div>
      )}

      {!loading && error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">
          {error}
        </div>
      )}

      {!loading && !error && logs.length === 0 && (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <p className="text-sm font-medium text-slate-700">No agent activity yet.</p>
        </div>
      )}

      {!loading && !error && grouped.length > 0 && (
        <div className="space-y-6">
          {grouped.map((group) => (
            <section
              key={group.key}
              className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
            >
              <h2 className="mb-4 border-b border-slate-100 pb-2 text-sm font-semibold text-slate-900">
                {group.key}
              </h2>
              <ol className="relative space-y-5 border-l border-slate-200 pl-6">
                {group.items.map((log) => {
                  const style = AGENT_STYLES[log.agent_name] || AGENT_STYLES.IntakeAgent;
                  return (
                    <li key={log.id} className="relative">
                      <span
                        className={`absolute -left-[31px] top-1 h-3 w-3 rounded-full border-2 border-white ${style.dot}`}
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${style.pill}`}
                        >
                          <span>{style.icon}</span>
                          {log.agent_name}
                        </span>
                        <time className="text-xs text-slate-400">{log.created_at}</time>
                      </div>
                      <p className="mt-1.5 text-sm font-medium text-slate-900">{log.action}</p>
                      {log.detail && (
                        <p className="mt-0.5 text-xs text-slate-600">{log.detail}</p>
                      )}
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
