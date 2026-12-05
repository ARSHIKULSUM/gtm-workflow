'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiGet } from '../lib/api';

interface FunnelSource {
  source: string;
  companies: number;
  saas: number;
  hiring: number;
}

interface FunnelData {
  scraped: number;
  withDomain: number;
  withDescription: number;
  sellsSoftware: number;
  saas: number;
  saasConfirmed: number;
  saasLikely: number;
  needsReview: number;
  notSaas: number;
  hiring: number;
  icp: { evaluated: number; match: number; noMatch: number; needsMoreData: number };
  bySource: FunnelSource[];
}

/**
 * The funnel of the workspace.
 *
 * Every company that was scraped, step by step, so a place where the funnel
 * narrows is visible before the profile is changed.
 */
export default function Funnel() {
  const [data, setData] = useState<FunnelData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiGet<FunnelData>('/api/diagnostics/funnel')
      .then(setData)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  if (error) {
    return (
      <div className="card p-4 text-sm text-red-700">
        <p className="font-medium">The funnel could not be read.</p>
        <p className="mt-1 text-red-600">{error}</p>
      </div>
    );
  }

  if (!data) {
    return <div className="card p-6 text-center text-sm text-ink-400">Reading the funnel...</div>;
  }

  const steps: { label: string; value: number; hint: string; href: string }[] = [
    { label: 'Companies scraped', value: data.scraped, hint: 'every company a source found', href: '/companies' },
    { label: 'With a domain', value: data.withDomain, hint: 'a site that can be read', href: '/companies' },
    { label: 'Say what they do', value: data.withDescription, hint: 'a description to judge', href: '/companies' },
    { label: 'Sell software', value: data.sellsSoftware, hint: 'the classifier says so', href: '/companies?saas=review' },
    { label: 'Are SaaS companies', value: data.saas, hint: data.saasConfirmed + ' confirmed, ' + data.saasLikely + ' likely', href: '/companies?saas=true' },
    { label: 'Need a person to look', value: data.needsReview, hint: 'software, but the model is not stated', href: '/companies?saas=review' },
    { label: 'Are hiring', value: data.hiring, hint: 'a hiring signal in the workspace', href: '/companies?hiring=true' },
    { label: 'Match the profile', value: data.icp.match, hint: data.icp.needsMoreData + ' need more data', href: '/companies' },
  ];
  const top = Math.max(1, data.scraped);

  return (
    <div className="card">
      <div className="card-header">
        <h2 className="card-title">Company funnel</h2>
        <p className="text-xs text-ink-400">Every scraped company, and what is known about it</p>
      </div>
      <div className="space-y-3 px-5 py-4">
        {steps.map((step) => (
          <div key={step.label}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <Link href={step.href} className="font-medium text-ink-800 hover:text-ink-950">
                {step.label}
              </Link>
              <span className="tabular-nums text-ink-600">
                {step.value.toLocaleString()}
                <span className="ml-2 text-xs text-ink-400">{Math.round((step.value / top) * 100)}%</span>
              </span>
            </div>
            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-ink-100">
              <div className="h-full rounded-full bg-ink-700" style={{ width: Math.max(1, Math.round((step.value / top) * 100)) + '%' }} />
            </div>
            <p className="mt-0.5 text-xs text-ink-400">{step.hint}</p>
          </div>
        ))}
      </div>
      <div className="card-header">
        <h3 className="card-title">Where they came from</h3>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr><th>Source</th><th>Companies</th><th>SaaS</th><th>Hiring</th></tr>
          </thead>
          <tbody>
            {data.bySource.map((row) => (
              <tr key={row.source}>
                <td className="font-medium text-ink-800">{row.source}</td>
                <td className="tabular-nums">{row.companies}</td>
                <td className="tabular-nums">{row.saas}</td>
                <td className="tabular-nums">{row.hiring}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
