import { useState, useEffect } from 'react';

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

function formatLabel(key) {
  return key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function ReportForm({ type, role }) {
  const isLost = type === 'lost';
  const [userName, setUserName] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [hiddenDetails, setHiddenDetails] = useState('');
  const [location, setLocation] = useState('');
  const [eventTime, setEventTime] = useState('');
  const [imageFile, setImageFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!imageFile) {
      setPreviewUrl(null);
      return undefined;
    }
    const url = URL.createObjectURL(imageFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [imageFile]);

  function handleFileChange(e) {
    setError('');
    const file = e.target.files?.[0] || null;
    if (!file) {
      setImageFile(null);
      return;
    }
    if (!ALLOWED_TYPES.includes(file.type)) {
      setError('Invalid file type. Please upload a JPG, PNG, or WEBP image.');
      e.target.value = '';
      setImageFile(null);
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      setError('Image is too large. Maximum allowed size is 5MB.');
      e.target.value = '';
      setImageFile(null);
      return;
    }
    setImageFile(file);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setResult(null);

    if (!userName.trim() || !title.trim()) {
      setError('Name and title are required.');
      return;
    }

    const formData = new FormData();
    formData.append('type', type);
    formData.append('user_name', userName.trim());
    formData.append('title', title.trim());
    formData.append('description', description.trim());
    if (!isLost && hiddenDetails.trim()) {
      formData.append('hidden_details', hiddenDetails.trim());
    }
    formData.append('location', location.trim());
    formData.append('event_time', eventTime);
    if (imageFile) {
      formData.append('image', imageFile);
    }

    setLoading(true);
    try {
      const res = await fetch('/api/reports', {
        method: 'POST',
        headers: {
          'x-role': role,
          'x-user': userName.trim(),
        },
        body: formData,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Request failed with status ${res.status}`);
      }
      setResult(data);
    } catch (err) {
      setError(err.message || 'Failed to submit report.');
    } finally {
      setLoading(false);
    }
  }

  const publicAttrs = result?.analysis?.public_attrs || {};
  const category = result?.analysis?.category;
  const confidence = result?.analysis?.confidence;

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-6">
          <span
            className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${
              isLost ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'
            }`}
          >
            {isLost ? 'Lost Item Report' : 'Found Item Report'}
          </span>
          <h1 className="mt-2 text-2xl font-semibold text-slate-900">
            {isLost ? 'Report a Lost Item' : 'Report a Found Item'}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Provide details and an optional photo. Our Intake Agent will extract structured public attributes automatically.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor={`${type}-user-name`} className="block text-sm font-medium text-slate-700">
                Your Name <span className="text-rose-500">*</span>
              </label>
              <input
                id={`${type}-user-name`}
                type="text"
                required
                value={userName}
                onChange={(e) => setUserName(e.target.value)}
                placeholder="e.g. Alice"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label htmlFor={`${type}-title`} className="block text-sm font-medium text-slate-700">
                Item Title <span className="text-rose-500">*</span>
              </label>
              <input
                id={`${type}-title`}
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={isLost ? 'e.g. Black leather wallet' : 'e.g. Found silver keys'}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div>
            <label htmlFor={`${type}-description`} className="block text-sm font-medium text-slate-700">
              Public Description <span className="text-xs font-normal text-slate-500">(what everyone can see)</span>{' '}
              <span className="text-rose-500">*</span>
            </label>
            <textarea
              id={`${type}-description`}
              rows={3}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe visible color, brand, material, and size..."
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
          </div>

          {!isLost && (
            <div>
              <label htmlFor={`${type}-hidden-details`} className="block text-sm font-medium text-slate-700">
                Hidden details <span className="text-xs font-normal text-slate-500">(not shown publicly, used to verify the owner)</span>
              </label>
              <textarea
                id={`${type}-hidden-details`}
                rows={2}
                value={hiddenDetails}
                onChange={(e) => setHiddenDetails(e.target.value)}
                placeholder="e.g. a scratch, a sticker, what is inside"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
          )}

          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor={`${type}-location`} className="block text-sm font-medium text-slate-700">
                Location
              </label>
              <input
                id={`${type}-location`}
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. Main Library 2nd Floor"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label htmlFor={`${type}-event-time`} className="block text-sm font-medium text-slate-700">
                Date &amp; Time
              </label>
              <input
                id={`${type}-event-time`}
                type="datetime-local"
                value={eventTime}
                onChange={(e) => setEventTime(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div>
            <label htmlFor={`${type}-image`} className="block text-sm font-medium text-slate-700">
              Photo (JPG, PNG, WEBP, max 5MB)
            </label>
            <input
              id={`${type}-image`}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleFileChange}
              className="mt-1 block w-full text-sm text-slate-600 file:mr-4 file:rounded-lg file:border-0 file:bg-slate-100 file:px-4 file:py-2 file:text-sm file:font-medium file:text-slate-700 hover:file:bg-slate-200"
            />
            {previewUrl && (
              <div className="mt-3">
                <img
                  src={previewUrl}
                  alt="Selected preview"
                  className="h-40 w-auto rounded-lg border border-slate-200 object-cover"
                />
              </div>
            )}
          </div>

          {error && (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              {error}
            </div>
          )}

          {loading && (
            <div className="flex items-center gap-3 rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm font-medium text-indigo-700">
              <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent" />
              Intake Agent is analysing...
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? 'Submitting...' : `Submit ${isLost ? 'Lost' : 'Found'} Report`}
          </button>
        </form>
      </section>

      {result && (
        <section className="rounded-xl border border-emerald-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Intake Agent Result</h2>
              <p className="text-xs text-slate-500">Report #{result.report?.id} saved</p>
            </div>
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-indigo-100 px-3 py-1 text-xs font-semibold text-indigo-800">
                Category: {category}
              </span>
              {typeof confidence === 'number' && (
                <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700">
                  Confidence: {Math.round(confidence * 100)}%
                </span>
              )}
            </div>
          </div>

          {result.analysis?.fallback && (
            <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
              AI output could not be parsed cleanly; saved with fallback category &ldquo;other&rdquo;.
            </p>
          )}

          <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {Object.entries(publicAttrs).map(([key, value]) => (
              <div key={key} className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                <dt className="text-xs font-medium text-slate-500">{formatLabel(key)}</dt>
                <dd className="mt-1 text-sm font-medium text-slate-900">
                  {value || <span className="text-slate-400">Not specified</span>}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </div>
  );
}
