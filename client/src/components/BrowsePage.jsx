import { useEffect, useState } from 'react';

const FILTERS = [
  { label: 'All', value: '' },
  { label: 'Lost', value: 'lost' },
  { label: 'Found', value: 'found' },
];

export default function BrowsePage({ role }) {
  const [filter, setFilter] = useState('');
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let ignore = false;
    async function loadReports() {
      setLoading(true);
      setError('');
      try {
        const query = filter ? `?type=${encodeURIComponent(filter)}` : '';
        const res = await fetch(`/api/reports${query}`, {
          headers: { 'x-role': role },
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || `Failed to load reports (${res.status})`);
        }
        if (!ignore) {
          setReports(Array.isArray(data.reports) ? data.reports : []);
        }
      } catch (err) {
        if (!ignore) {
          setError(err.message || 'Unable to fetch reports.');
        }
      } finally {
        if (!ignore) {
          setLoading(false);
        }
      }
    }
    loadReports();
    return () => {
      ignore = true;
    };
  }, [filter, role]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Browse Reports</h1>
          <p className="mt-1 text-sm text-slate-600">
            Public item listings extracted by the Intake Agent.
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1 shadow-sm">
          {FILTERS.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => setFilter(item.value)}
              className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                filter === item.value
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {loading && (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Loading reports...
        </div>
      )}

      {!loading && error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">
          {error}
        </div>
      )}

      {!loading && !error && reports.length === 0 && (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <p className="text-sm font-medium text-slate-700">No reports found.</p>
          <p className="mt-1 text-xs text-slate-500">
            Submit a Lost or Found report to see it listed here.
          </p>
        </div>
      )}

      {!loading && !error && reports.length > 0 && (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {reports.map((report) => {
            const attrs = report.public_attrs || {};
            const isLost = report.type === 'lost';
            return (
              <article
                key={report.id}
                className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"
              >
                {report.image_path ? (
                  <img
                    src={report.image_path}
                    alt={report.title}
                    className="h-44 w-full object-cover"
                  />
                ) : (
                  <div className="flex h-44 w-full items-center justify-center bg-slate-100 text-xs font-medium text-slate-400">
                    No photo provided
                  </div>
                )}

                <div className="flex flex-1 flex-col p-5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase ${
                          isLost ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {report.type}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                          report.status === 'recovered'
                            ? 'bg-emerald-100 text-emerald-800'
                            : report.status === 'recovering'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {report.status || 'open'}
                      </span>
                    </div>
                    <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700">
                      {report.category || 'other'}
                    </span>
                  </div>

                  <h2 className="mt-3 text-base font-semibold text-slate-900">{report.title}</h2>
                  {attrs.summary && (
                    <p className="mt-1 text-sm text-slate-600">{attrs.summary}</p>
                  )}

                  <dl className="mt-4 grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 text-xs">
                    {['color', 'brand', 'item_type', 'material', 'size'].map((key) =>
                      attrs[key] ? (
                        <div key={key}>
                          <dt className="text-slate-400 capitalize">{key.replace('_', ' ')}</dt>
                          <dd className="font-medium text-slate-700">{attrs[key]}</dd>
                        </div>
                      ) : null
                    )}
                  </dl>

                  {report.location && (
                    <p className="mt-auto pt-3 text-xs text-slate-500">
                      Location: <span className="font-medium text-slate-700">{report.location}</span>
                    </p>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
