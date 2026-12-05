'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiGet } from '../lib/api';
import type { DashboardOverview, Job } from '../lib/types';
import StatusBadge from '../components/StatusBadge';
import DataQuality from '../components/DataQuality';
import Funnel from '../components/Funnel';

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
  const [hosted, setHosted] = useState(false);
  const [restore, setRestore] = useState('none');
  const [error, setError] = useState<string | null>(null);

  const load = async (): Promise<void> => {
    try {
      const [o, j, p, h] = await Promise.all([
        apiGet<DashboardOverview>('/api/dashboard/overview'),
        apiGet<{ jobs: Job[] }>('/api/jobs?limit=8'),
        apiGet<{ providers: Record<string, boolean> }>('/api/providers/status'),
        // A missing health endpoint must not break the page.
        apiGet<{ persistence?: { enabled?: boolean; restore?: string } }>('/api/health').catch(
          (): { persistence?: { enabled?: boolean; restore?: string } } => ({
            persistence: { enabled: false },
          }),
        ),
      ]);
      setOverview(o);
      setJobs(j.jobs);
      setProviders(p.providers);
      // Whether the database lives in the hosted store or only on this machine.
      setHosted(Boolean(h.persistence?.enabled));
      // What happened to the stored database when this instance started.
      setRestore(h.persistence?.restore ?? 'none');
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
  // A fresh clone has no database: the file is not part of the repository, so
  // every number is zero until the pipeline has run once.
  const empty = overview.companiesDiscovered === 0 && overview.contactsDiscovered === 0;
  // The stored workspace could not be read, so this instance started empty.
  const restoreBroken = restore === 'timeout' || restore === 'failed';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-ink-900">Lead intelligence overview</h1>
        <p className="mt-1 text-sm text-ink-500">
          Discovery, multi-source enrichment, verification and ICP qualification results stored in the workspace database.
        </p>
      </div>

      {empty ? (
        <div className="card border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-medium">
            {restoreBroken
              ? 'The stored workspace could not be read.'
              : hosted
                ? 'This workspace is empty.'
                : 'This workspace has an empty database.'}
          </p>
          {restoreBroken ? (
            <p className="mt-1 text-amber-800">
              {restore === 'timeout'
                ? 'The hosted store did not answer in time,'
                : 'The hosted store could not be reached,'}{' '}
              so this instance started with an empty database. Nothing was lost: this instance will not overwrite
              what is stored, and the next start reads the stored workspace again.
            </p>
          ) : hosted ? (
            <p className="mt-1 text-amber-800">
              Nothing has been created yet. The database is kept in the hosted store, so everything you add from
              here on is still there after a restart. Create an ICP profile and press{' '}
              <span className="font-medium">Discover</span> to start.
            </p>
          ) : (
            <>
              <p className="mt-1 text-amber-800">
                The SQLite file is not part of the repository, so a fresh clone starts with nothing in it. Run the
                demo once to fill the workspace with real accounts, sources, signals and an approved draft:
              </p>
              <pre className="mt-2 overflow-x-auto rounded bg-amber-100 px-3 py-2 text-xs text-amber-900">npm run demo:loom -w backend</pre>
              <p className="mt-2 text-xs text-amber-700">
                It takes about four minutes because it crawls public pages. To start from scratch instead, create an
                ICP profile and press <span className="font-medium">Discover</span>.
              </p>
            </>
          )}
        </div>
      ) : null}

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

      <Funnel />

      <DataQuality />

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
