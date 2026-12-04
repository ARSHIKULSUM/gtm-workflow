'use client';

import { useEffect, useState } from 'react';
import { apiGet, apiSend } from '../../lib/api';
import type { Job } from '../../lib/types';
import StatusBadge from '../../components/StatusBadge';

export default function JobsPage() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async (): Promise<void> => {
    try {
      const data = await apiGet<{ jobs: Job[] }>('/api/jobs?limit=100');
      setJobs(data.jobs);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 5000);
    return () => clearInterval(timer);
  }, []);

  const recheck = async (): Promise<void> => {
    try {
      const data = await apiSend<{ staleFields: number; enqueuedJobs: number }>('/api/maintenance/recheck-stale', 'POST');
      setMessage('Queued ' + data.enqueuedJobs + ' re-check job(s) for ' + data.staleFields + ' stale field(s).');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const retry = async (id: string): Promise<void> => {
    try {
      await apiSend('/api/jobs/' + id + '/retry', 'POST');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  // On a deployment the background worker is off, so the jobs that a
  // discovery run queued are run here instead.
  const runQueued = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const data = await apiSend<{ processed: number; queued: number }>('/api/jobs/run', 'POST', {
        maxJobs: 4,
        maxMs: 90_000,
      });
      setMessage('Ran ' + data.processed + ' job(s). ' + data.queued + ' still queued.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-xl font-semibold text-ink-900">Workflow jobs</h1>
          <p className="mt-1 text-sm text-ink-500">Background pipeline runs with status, attempts and manual retry.</p>
        </div>
        <div className="flex gap-2">
          <button className="btn-secondary" onClick={runQueued} disabled={busy}>
            {busy ? 'Running...' : 'Run queued jobs'}
          </button>
          <button className="btn-secondary" onClick={recheck}>Schedule re-check of stale records</button>
        </div>
      </div>
      {message ? <div className="rounded-md border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-700">{message}</div> : null}
      {error ? <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div> : null}
      <div className="card">
        <div className="card-header"><h2 className="card-title">{jobs.length} jobs</h2></div>
        {jobs.length === 0 ? (
          <p className="px-5 py-6 text-sm text-ink-400">No jobs yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Type</th><th>Status</th><th>Attempts</th><th>Created</th><th>Detail</th><th></th></tr>
              </thead>
              <tbody>
                {jobs.map((job) => (
                  <tr key={job.id}>
                    <td className="text-xs font-medium text-ink-800">{job.type}</td>
                    <td><StatusBadge status={job.status} /></td>
                    <td className="text-xs tabular-nums">{job.attempts}/{job.maxAttempts}</td>
                    <td className="text-xs text-ink-400">{new Date(job.createdAt).toLocaleString()}</td>
                    <td className="max-w-sm text-xs text-ink-500">
                      {job.error ?? (job.result && typeof job.result.summary === 'string' ? job.result.summary : '-')}
                    </td>
                    <td>
                      {job.status === 'failed' ? (
                        <button className="btn-secondary" onClick={() => retry(job.id)}>Retry</button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
