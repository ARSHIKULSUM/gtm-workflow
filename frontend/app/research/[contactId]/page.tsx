'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { apiGet, apiSend } from '../../../lib/api';
import type { BuyingSignal, ResearchReport, ResearchSource } from '../../../lib/types';

const SIGNAL_LABELS: Record<string, string> = {
  hiring_expansion: 'Hiring expansion',
  funding_announcement: 'Funding announcement',
  new_leadership: 'New leadership',
  market_expansion: 'Market expansion',
  technology_adoption: 'Technology adoption',
};

export default function ResearchReportPage() {
  const params = useParams<{ contactId: string }>();
  const contactId = String(params.contactId ?? '');
  const [report, setReport] = useState<ResearchReport | null>(null);
  const [sources, setSources] = useState<ResearchSource[]>([]);
  const [signals, setSignals] = useState<BuyingSignal[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = async (): Promise<void> => {
    try {
      const data = await apiGet<{ report: ResearchReport; sources: ResearchSource[]; signals: BuyingSignal[] }>(
        '/api/research/' + contactId,
      );
      setReport(data.report);
      setSources(data.sources);
      setSignals(data.signals);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contactId]);

  const rerun = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await apiSend<{ result: { sources: number; signals: number; aiStatus: string } }>(
        '/api/research/' + contactId + '/run',
        'POST',
        {},
      );
      setMessage('Research refreshed: ' + result.result.sources + ' sources, ' + result.result.signals + ' signals.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const generate = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await apiSend('/api/outreach/generate', 'POST', { contactId });
      setMessage('Draft created. Open the Outreach section to review it.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const setSignalStatus = async (id: string, status: string): Promise<void> => {
    try {
      await apiSend('/api/signals/' + id, 'PATCH', { status });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  if (error && !report) {
    return <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>;
  }
  if (!report) {
    return <div className="card p-8 text-center text-sm text-ink-400">Loading research report...</div>;
  }

  const personSources = sources.filter((source) => source.isPersonLevel);

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between">
        <div>
          <Link href="/research" className="text-xs text-ink-500 hover:underline">Back to research</Link>
          <h1 className="mt-1 text-xl font-semibold text-ink-900">Research report</h1>
          <p className="mt-1 text-sm text-ink-500">
            {report.sourcesCount} sources, {report.signalsCount} buying signals, analysed {new Date(report.createdAt).toLocaleString()}
          </p>
        </div>
        <div className="flex gap-2">
          <button className="btn-secondary" onClick={rerun} disabled={busy}>{busy ? 'Working...' : 'Refresh research'}</button>
          <button className="btn-primary" onClick={generate} disabled={busy || report.signalsCount === 0}>Generate draft</button>
        </div>
      </div>

      {error ? <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div> : null}
      {message ? <div className="rounded-md border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-700">{message}</div> : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card">
          <div className="card-header"><h2 className="card-title">Company overview</h2></div>
          <p className="px-5 py-4 text-sm text-ink-700">
            {report.companySummary ?? 'No summary yet. The analysis engine needs MiniMax configured, otherwise the deterministic evidence is used.'}
          </p>
          {report.outreachAngle ? (
            <div className="border-t border-ink-100 px-5 py-3 text-sm">
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Suggested outreach angle</p>
              <p className="mt-1 text-ink-700">{report.outreachAngle}</p>
            </div>
          ) : null}
          {report.missingInformation.length ? (
            <div className="border-t border-ink-100 px-5 py-3 text-sm">
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Missing information</p>
              <ul className="mt-1 list-inside list-disc text-ink-600">
                {report.missingInformation.map((item) => <li key={item}>{item}</li>)}
              </ul>
            </div>
          ) : null}
          <div className="border-t border-ink-100 px-5 py-3 text-xs text-ink-500">
            <p>
              Analysis: {report.aiStatus ?? 'not run'}
              {report.aiModel ? ' (' + report.aiModel + ')' : ''}
              {report.promptTokens ? ' - ' + report.promptTokens + ' prompt / ' + (report.completionTokens ?? 0) + ' completion tokens' : ''}
            </p>
            <p className="mt-1">Providers: {(report.providers ?? []).join(', ') || 'none'}</p>
          </div>
        </div>

        <div className="card">
          <div className="card-header"><h2 className="card-title">Contact overview</h2></div>
          <p className="px-5 py-4 text-sm text-ink-700">
            {report.personSummary ?? 'No person level summary. The system falls back to company level research when public person information is unavailable.'}
          </p>
          <div className="border-t border-ink-100 px-5 py-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Public professional activity</p>
            {personSources.length === 0 ? (
              <p className="mt-1 text-sm text-ink-400">No person level sources were retrieved for this lead.</p>
            ) : (
              <ul className="mt-2 space-y-2">
                {personSources.map((source) => (
                  <li key={source.id} className="text-xs">
                    <a href={source.url} target="_blank" rel="noreferrer noopener" className="text-ink-700 underline">{source.title ?? source.url}</a>
                    <p className="text-ink-400">{source.snippet?.slice(0, 180)}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Buying signals</h2>
          <span className="text-xs tabular-nums text-ink-500">{signals.length}</span>
        </div>
        {signals.length === 0 ? (
          <p className="px-5 py-6 text-sm text-ink-400">
            No buying signals detected. Outreach is not generated from weak signals on purpose.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Signal</th><th>Evidence</th><th>Source</th><th>Scores</th><th>Status</th><th></th></tr>
              </thead>
              <tbody>
                {signals.map((signal) => (
                  <tr key={signal.id}>
                    <td>
                      <p className="text-xs font-medium text-ink-900">{SIGNAL_LABELS[signal.signalType] ?? signal.signalType}</p>
                      <p className="text-xs text-ink-500">{signal.title}</p>
                      <p className="mt-1 text-xs text-ink-600">{signal.interpretation}</p>
                    </td>
                    <td className="max-w-md text-xs text-ink-600">{signal.evidence}</td>
                    <td className="text-xs">
                      {signal.sourceUrl ? (
                        <a href={signal.sourceUrl} target="_blank" rel="noreferrer noopener" className="text-ink-700 underline">
                          {signal.sourceTitle ?? 'source'}
                        </a>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td className="text-xs tabular-nums text-ink-600">
                      rel {signal.relevanceScore} / rec {signal.recencyScore} / ev {signal.evidenceQuality}
                      <br />
                      conf {signal.confidence} / prio {signal.priorityScore}
                    </td>
                    <td className="text-xs text-ink-600">{signal.status}</td>
                    <td>
                      <div className="flex gap-2">
                        <button className="btn-secondary" onClick={() => setSignalStatus(signal.id, 'accepted')}>Accept</button>
                        <button className="btn-secondary" onClick={() => setSignalStatus(signal.id, 'dismissed')}>Dismiss</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Evidence URLs</h2>
          <span className="text-xs tabular-nums text-ink-500">{sources.length}</span>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Title</th><th>Type</th><th>Provider</th><th>Published</th><th>Level</th></tr>
            </thead>
            <tbody>
              {sources.map((source) => (
                <tr key={source.id}>
                  <td className="text-xs">
                    <a href={source.url} target="_blank" rel="noreferrer noopener" className="text-ink-800 underline">
                      {source.title ?? source.url}
                    </a>
                    {source.snippet ? <p className="mt-0.5 max-w-xl text-ink-400">{source.snippet.slice(0, 160)}</p> : null}
                  </td>
                  <td className="text-xs text-ink-600">{source.sourceType}</td>
                  <td className="text-xs text-ink-600">{source.provider}</td>
                  <td className="text-xs text-ink-600">{source.publishedAt ?? '-'}</td>
                  <td className="text-xs text-ink-600">{source.isPersonLevel ? 'person' : 'company'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
