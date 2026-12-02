'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiGet } from '../lib/api';
import type { DashboardOverview, Job } from '../lib/types';
import StatusBadge from '../components/StatusBadge';

function StatCard({ label, value, hint }: { label: string; value: number | string; hint?: string }) {
  return (
    <div className="card p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-ink-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-ink-900">{value}</p>
      {hint ? <p className="mt-1 text-xs text-ink-400">{hint}</p> : null}
    </div>
  );
}

export default function DashboardPage() {
  const [overview, setOverview] = useState<DashboardOverview | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [providers, setProviders] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);

  const load = async (): Promise<void> => {
    try {
      const [o, j, p] = await Promise.all([
        apiGet<DashboardOverview>('/api/dashboard/overview'),
        apiGet<{ jobs: Job[] }>('/api/jobs?limit=8'),
        apiGet<{ providers: Record<string, boolean> }>('/api/providers/status'),
      ]);
      setOverview(o);
      setJobs(j.jobs);
      setProviders(p.providers);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (error) {
    return (
      <div className="card border-red-200 bg-red-50 p-4 text-sm text-red-700">
        <p className="font-medium">Could not reach the OpenGTM API.</p>
        <p className="mt-1 text-red-600">{error}</p>
        <p className="mt-2 text-xs text-red-500">Start the backend with <code>npm run dev:api</code> and reload.</p>
      </div>
    );
  }

  if (!overview) {
    return <div className="card p-8 text-center text-sm text-ink-400">Loading overview...</div>;
  }

  const configured = Object.entries(providers).filter(([, value]) => value).map(([key]) => key);
  const optional = Object.entries(providers).filter(([, value]) => !value).map(([key]) => key);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-ink-900">Lead intelligence overview</h1>
        <p className="mt-1 text-sm text-ink-500">
          Discovery, multi-source enrichment, verification and ICP qualification results stored locally in SQLite.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Companies discovered" value={overview.companiesDiscovered} />
        <StatCard label="Contacts discovered" value={overview.contactsDiscovered} />
        <StatCard label="Enriched contacts" value={overview.enrichedContacts} />
        <StatCard label="Qualified leads" value={overview.qualifiedLeads} />
        <StatCard label="Verified fields" value={overview.verifiedFields} />
        <StatCard label="Unverified fields" value={overview.unverifiedFields} />
        <StatCard label="Pending reviews" value={overview.pendingReviews} />
        <StatCard label="Rejected leads" value={overview.rejectedLeads} />
        <StatCard label="Emails found" value={overview.emailsFound} hint="published or provider verified" />
        <StatCard label="Emails predicted" value={overview.emailsPredicted} hint="inferred, never verified" />
        <StatCard label="Conflicting fields" value={overview.conflicts} />
        <StatCard label="Websites crawled" value={overview.companiesDiscovered - overview.conflicts} hint="companies with enrichment data" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Recent workflow jobs</h2>
            <Link href="/jobs" className="text-xs font-medium text-ink-500 hover:text-ink-800">View all</Link>
          </div>
          {jobs.length === 0 ? (
            <p className="px-5 py-6 text-sm text-ink-400">No jobs yet. Start from the ICP profiles page.</p>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th>Type</th><th>Status</th><th>Attempts</th><th>Created</th></tr>
                </thead>
                <tbody>
                  {jobs.map((job) => (
                    <tr key={job.id}>
                      <td className="font-medium text-ink-800">{job.type}</td>
                      <td><StatusBadge status={job.status} /></td>
                      <td className="tabular-nums">{job.attempts}/{job.maxAttempts}</td>
                      <td className="text-xs text-ink-400">{new Date(job.createdAt).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Integration status</h2>
            <Link href="/settings" className="text-xs font-medium text-ink-500 hover:text-ink-800">Configure</Link>
          </div>
          <div className="space-y-4 px-5 py-4">
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-ink-500">Active</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {configured.map((name) => (
                  <span key={name} className="rounded-full bg-green-50 px-2 py-0.5 text-xs font-medium text-green-700 ring-1 ring-inset ring-green-200">
                    {name}
                  </span>
                ))}
              </div>
            </div>
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-ink-500">Optional, not configured</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {optional.map((name) => (
                  <span key={name} className="rounded-full bg-ink-100 px-2 py-0.5 text-xs font-medium text-ink-600 ring-1 ring-inset ring-ink-200">
                    {name}
                  </span>
                ))}
              </div>
              <p className="mt-2 text-xs text-ink-400">
                These providers stay disabled until a key is added to backend/.env. The pipeline continues without them.
              </p>
            </div>
            {overview.providerUsage.length > 0 ? (
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-ink-500">API calls</p>
                <table className="table mt-2">
                  <thead><tr><th>Provider</th><th>Calls</th><th>Failures</th></tr></thead>
                  <tbody>
                    {overview.providerUsage.map((usage) => (
                      <tr key={usage.provider}>
                        <td>{usage.provider}</td>
                        <td className="tabular-nums">{usage.calls}</td>
                        <td className={usage.failures > 0 ? 'text-red-600 tabular-nums' : 'tabular-nums'}>{usage.failures}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
