'use client';

import { useEffect, useState } from 'react';
import { apiGet, apiSend } from '../lib/api';
import type { CoverageReport, EvaluationReport } from '../lib/types';

/**
 * What the profile actually did to the workspace.
 *
 * The panel shows two things: what every criterion removed, and how many
 * companies could not be judged at all because the data is missing. A
 * criterion that only 77 of 328 companies can be judged on is a criterion
 * that does not work, and the panel says so.
 */
export default function IcpEvaluation({ icpId, icpName }: { icpId: string; icpName: string }) {
  const [report, setReport] = useState<EvaluationReport | null>(null);
  const [coverage, setCoverage] = useState<CoverageReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    apiGet<CoverageReport>('/api/icps/' + icpId + '/coverage')
      .then(setCoverage)
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, [open, icpId]);

  const judge = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const data = await apiSend<EvaluationReport>('/api/icps/' + icpId + '/evaluate', 'POST');
      setReport(data);
      const fresh = await apiGet<CoverageReport>('/api/icps/' + icpId + '/coverage');
      setCoverage(fresh);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const rows = report
    ? report.criteria
    : (coverage?.criteria ?? []).map((criterion) => ({
        key: criterion.key,
        label: criterion.label,
        scope: criterion.scope as 'company' | 'contact',
        configured: true,
        judged: criterion.judged,
        passed: 0,
        failed: 0,
        unknown: criterion.unknown,
        coverage: criterion.judged + criterion.unknown,
        unknownReason: criterion.unknownReason,
      }));

  return (
    <div className="mt-2 border-t border-ink-100 pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <button
          className="text-xs text-ink-700 underline hover:text-ink-900"
          onClick={() => setOpen((value) => !value)}
        >
          {open ? 'Hide what the profile filtered' : 'Show what the profile filtered'}
        </button>
        {open ? (
          <button className="btn-secondary" onClick={judge} disabled={busy}>
            {busy ? 'Judging...' : 'Judge every company'}
          </button>
        ) : null}
      </div>

      {open ? (
        <div className="mt-3 space-y-3">
          {error ? <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div> : null}

          {report ? (
            <p className="text-xs text-ink-700">
              <span className="font-medium text-ink-900">{report.icpName}</span> judged {report.companies} companies:{' '}
              <span className="font-medium text-green-700">{report.matches} match</span>, {report.noMatches} do not match,{' '}
              {report.needsMoreData} need more data. Judged on {(report.evaluatedAt ?? '').slice(0, 16).replace('T', ' ')}.
            </p>
          ) : (
            <p className="text-xs text-ink-500">
              {coverage ? coverage.companies + ' companies and ' + coverage.contacts + ' contacts are in the workspace.' : 'Loading...'}
              {' '}Judge every company to see what each criterion removed.
            </p>
          )}

          {rows.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Criterion</th>
                    <th>Judged</th>
                    <th>Passed</th>
                    <th>Failed</th>
                    <th>Unknown</th>
                    <th>Why it is unknown</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((criterion) => (
                    <tr key={criterion.key}>
                      <td className="text-xs text-ink-800">
                        {criterion.label}
                        <span className="ml-1 text-[10px] uppercase text-ink-400">{criterion.scope}</span>
                      </td>
                      <td className="text-xs tabular-nums text-ink-700">{criterion.judged}</td>
                      <td className="text-xs tabular-nums text-green-700">{criterion.passed}</td>
                      <td className="text-xs tabular-nums text-red-700">{criterion.failed}</td>
                      <td className="text-xs tabular-nums text-amber-700">{criterion.unknown}</td>
                      <td className="max-w-md text-[11px] text-ink-500">{criterion.unknownReason ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
