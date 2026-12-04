'use client';

import { useEffect, useState } from 'react';
import { apiGet, apiSend } from '../lib/api';

interface QualityField {
  field: string;
  filled: number;
}

interface QualityReport {
  companies: number;
  contacts: number;
  companyFields: QualityField[];
  contactFields: QualityField[];
  careersChecked: number;
  careersGone: number;
}

interface NegativeReport {
  checked: number;
  gone: number;
  alive: number;
  unknown: number;
  signals: { companyId: string; companyName: string; title: string; evidence: string }[];
}

/**
 * How much of the workspace is filled in, and what the careers pages say.
 *
 * A field that is empty for most companies is a field the profile cannot
 * judge. The card says which ones, so the gap is visible instead of hidden
 * behind a score.
 */
export default function DataQuality() {
  const [report, setReport] = useState<QualityReport | null>(null);
  const [negative, setNegative] = useState<NegativeReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiGet<QualityReport>('/api/diagnostics/quality')
      .then(setReport)
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  const checkCareers = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const data = await apiSend<NegativeReport>('/api/signals/negative/run', 'POST', { limit: 40 });
      setNegative(data);
      const fresh = await apiGet<QualityReport>('/api/diagnostics/quality');
      setReport(fresh);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  if (!report) {
    return <div className="card p-4 text-sm text-ink-400">Loading the data quality...</div>;
  }

  const rows = (fields: QualityField[], total: number) =>
    fields.map((field) => ({
      ...field,
      percent: total > 0 ? Math.round((field.filled / total) * 100) : 0,
    }));

  return (
    <div className="card p-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="card-title">Data quality</h2>
          <p className="mt-1 text-xs text-ink-500">
            {report.companies} companies and {report.contacts} contacts. A field that is empty for most companies is a field the
            profile cannot judge.
          </p>
        </div>
        <button className="btn-secondary" onClick={checkCareers} disabled={busy}>
          {busy ? 'Checking...' : 'Check the careers pages'}
        </button>
      </div>

      {error ? <div className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div> : null}

      {negative ? (
        <p className="mt-3 text-xs text-ink-700">
          {negative.checked} careers pages checked: {negative.alive} still there,{' '}
          <span className="font-medium text-red-700">{negative.gone} gone</span>, {negative.unknown} could not be answered.
          {negative.signals.length ? (
            <span className="mt-1 block text-ink-500">
              {negative.signals
                .slice(0, 5)
                .map((signal) => signal.companyName + ' (' + signal.evidence + ')')
                .join('; ')}
            </span>
          ) : null}
        </p>
      ) : null}

      <div className="mt-4 grid gap-6 md:grid-cols-2">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-ink-500">Company fields</p>
          <ul className="mt-2 space-y-1 text-xs">
            {rows(report.companyFields, report.companies).map((field) => (
              <li key={field.field} className="flex items-center justify-between gap-3">
                <span className="text-ink-700">{field.field}</span>
                <span className="flex items-center gap-2">
                  <span className="tabular-nums text-ink-500">
                    {field.filled}/{report.companies}
                  </span>
                  <span className="h-1.5 w-16 overflow-hidden rounded-full bg-ink-100">
                    <span
                      className={field.percent >= 50 ? 'block h-full bg-green-500' : 'block h-full bg-amber-500'}
                      style={{ width: field.percent + '%' }}
                    />
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-ink-500">Contact fields</p>
          <ul className="mt-2 space-y-1 text-xs">
            {rows(report.contactFields, report.contacts).map((field) => (
              <li key={field.field} className="flex items-center justify-between gap-3">
                <span className="text-ink-700">{field.field}</span>
                <span className="flex items-center gap-2">
                  <span className="tabular-nums text-ink-500">
                    {field.filled}/{report.contacts}
                  </span>
                  <span className="h-1.5 w-16 overflow-hidden rounded-full bg-ink-100">
                    <span
                      className={field.percent >= 50 ? 'block h-full bg-green-500' : 'block h-full bg-amber-500'}
                      style={{ width: field.percent + '%' }}
                    />
                  </span>
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[11px] text-ink-400">
            {report.careersChecked} careers pages checked so far, {report.careersGone} of them gone.
          </p>
        </div>
      </div>
    </div>
  );
}
