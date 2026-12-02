'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiGet, apiSend } from '../../lib/api';
import type { ResearchOverview, ResearchedContact } from '../../lib/types';

interface AwaitingContact {
  contactId: string;
  name: string;
  jobTitle: string | null;
  companyName: string | null;
  score: number;
  email: string | null;
}

interface ProviderStatus {
  name: string;
  configured: boolean;
  requiresKey: string | null;
  note: string;
}

export default function ResearchPage() {
  const [overview, setOverview] = useState<ResearchOverview | null>(null);
  const [recent, setRecent] = useState<ResearchedContact[]>([]);
  const [awaiting, setAwaiting] = useState<AwaitingContact[]>([]);
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = async (): Promise<void> => {
    try {
      const data = await apiGet<{
        overview: ResearchOverview;
        awaiting: AwaitingContact[];
        recent: ResearchedContact[];
        providers: ProviderStatus[];
      }>('/api/research/overview');
      setOverview(data.overview);
      setAwaiting(data.awaiting);
      setRecent(data.recent ?? []);
      setProviders(data.providers);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const runResearch = async (contactId: string): Promise<void> => {
    setBusy(contactId);
    setError(null);
    setMessage(null);
    try {
      const result = await apiSend<{ result: { sources: number; signals: number; aiStatus: string } }>(
        '/api/research/' + contactId + '/run',
        'POST',
        {},
      );
      setMessage(
        'Research finished: ' + result.result.sources + ' sources, ' + result.result.signals + ' buying signals (analysis: ' + result.result.aiStatus + ').',
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const metrics = overview
    ? [
        ['Qualified leads awaiting research', overview.qualifiedAwaitingResearch],
        ['Leads researched', overview.leadsResearched],
        ['Buying signals detected', overview.signalsDetected],
        ['High priority signals', overview.highPrioritySignals],
        ['Research failures', overview.researchFailures],
        ['Researched in the last 7 days', overview.freshReports7d],
      ]
    : [];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-ink-900">Research</h1>
        <p className="mt-1 text-sm text-ink-500">
          Company and person level research over public sources. Every source keeps its URL, every signal keeps the evidence that
          produced it.
        </p>
      </div>

      {error ? <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div> : null}
      {message ? <div className="rounded-md border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-700">{message}</div> : null}

      <div className="grid gap-4 md:grid-cols-3 lg:grid-cols-6">
        {metrics.map(([label, value]) => (
          <div key={String(label)} className="card px-4 py-3">
            <p className="text-xs text-ink-500">{label}</p>
            <p className="mt-1 text-xl font-semibold tabular-nums text-ink-900">{value}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="card lg:col-span-2">
          <div className="card-header">
            <h2 className="card-title">Qualified leads awaiting research</h2>
            <span className="text-xs tabular-nums text-ink-500">{awaiting.length}</span>
          </div>
          {awaiting.length === 0 ? (
            <p className="px-5 py-6 text-sm text-ink-400">
              Every qualified lead has been researched. Qualify a contact first, then research it here.
            </p>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th>Contact</th><th>Role</th><th>Company</th><th>Score</th><th>Actions</th></tr>
                </thead>
                <tbody>
                  {awaiting.map((row) => (
                    <tr key={row.contactId}>
                      <td className="text-xs font-medium text-ink-900">{row.name}</td>
                      <td className="text-xs text-ink-600">{row.jobTitle ?? '-'}</td>
                      <td className="text-xs text-ink-600">{row.companyName ?? '-'}</td>
                      <td className="text-xs tabular-nums text-ink-700">{row.score}</td>
                      <td>
                        <div className="flex gap-2">
                          <button className="btn-secondary" onClick={() => runResearch(row.contactId)} disabled={busy === row.contactId}>
                            {busy === row.contactId ? 'Researching...' : 'Run research'}
                          </button>
                          <Link className="btn-secondary" href={'/research/' + row.contactId}>Open</Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card lg:col-span-3">
          <div className="card-header">
            <h2 className="card-title">Recently researched leads</h2>
            <span className="text-xs tabular-nums text-ink-500">{recent.length}</span>
          </div>
          {recent.length === 0 ? (
            <p className="px-5 py-6 text-sm text-ink-400">
              No lead has been researched yet. Research a qualified lead to see its sources and signals here.
            </p>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th>Contact</th><th>Role</th><th>Company</th><th>Sources</th><th>Signals</th><th>Analysis</th><th>Actions</th></tr>
                </thead>
                <tbody>
                  {recent.map((row) => (
                    <tr key={row.contactId}>
                      <td className="text-xs font-medium text-ink-900">{row.name}</td>
                      <td className="text-xs text-ink-600">{row.jobTitle ?? '-'}</td>
                      <td className="text-xs text-ink-600">{row.companyName ?? '-'}</td>
                      <td className="text-xs tabular-nums text-ink-700">{row.sources}</td>
                      <td className="text-xs tabular-nums text-ink-700">{row.signals}</td>
                      <td className="text-xs text-ink-600">{row.aiStatus ?? '-'}</td>
                      <td>
                        <div className="flex gap-2">
                          <Link className="btn-secondary" href={'/research/' + row.contactId}>Open report</Link>
                          <button className="btn-secondary" onClick={() => runResearch(row.contactId)} disabled={busy === row.contactId}>
                            {busy === row.contactId ? 'Researching...' : 'Re-run'}
                          </button>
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
          <div className="card-header"><h2 className="card-title">Research providers</h2></div>
          <table className="table">
            <thead><tr><th>Provider</th><th>Status</th><th>Needs</th></tr></thead>
            <tbody>
              {providers.map((provider) => (
                <tr key={provider.name}>
                  <td className="text-xs font-medium text-ink-800">{provider.name}</td>
                  <td>
                    <span
                      className={
                        'inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ' +
                        (provider.configured
                          ? 'bg-green-50 text-green-700 ring-green-200'
                          : 'bg-ink-100 text-ink-600 ring-ink-200')
                      }
                    >
                      {provider.configured ? 'active' : 'not configured'}
                    </span>
                  </td>
                  <td className="text-xs text-ink-500">{provider.requiresKey ?? 'no key'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {overview && overview.signalsByType.length ? (
            <div className="border-t border-ink-100 px-5 py-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Signals by type</p>
              <ul className="mt-2 space-y-1 text-xs text-ink-600">
                {overview.signalsByType.map((entry) => (
                  <li key={entry.type} className="flex justify-between gap-4">
                    <span>{entry.type.replace(/_/g, ' ')}</span>
                    <span className="tabular-nums text-ink-900">{entry.count}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
