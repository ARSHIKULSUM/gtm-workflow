'use client';

import Link from 'next/link';
import { Fragment } from 'react';
import { useEffect, useState } from 'react';
import { apiGet, apiSend } from '../../lib/api';
import type { ApifyEstimate, IcpProfile } from '../../lib/types';
import { EMPTY_FORM, IcpFormFields, payloadFromForm, type IcpFormState } from '../../components/IcpForm';
import IcpEvaluation from '../../components/IcpEvaluation';

const PAID_PROVIDERS = [
  { id: 'google_maps_apify', label: 'Google Maps', hint: 'Local businesses from Google Maps. Paid per place.' },
  { id: 'linkedin_apify', label: 'LinkedIn', hint: 'LinkedIn profiles and company pages. Opt-in, personal data, paid per profile.' },
] as const;

export default function IcpListPage() {
  const [icps, setIcps] = useState<IcpProfile[]>([]);
  const [form, setForm] = useState<IcpFormState>(EMPTY_FORM);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** Optional paid providers per ICP profile. Empty means "free providers only". */
  const [providerChoice, setProviderChoice] = useState<Record<string, string[]>>({});
  const [estimates, setEstimates] = useState<Record<string, ApifyEstimate[]>>({});
  const [runCost, setRunCost] = useState<Record<string, { estimatedUsd: number; actualUsd: number }>>({});

  const load = async (): Promise<void> => {
    try {
      const data = await apiGet<{ icps: IcpProfile[] }>('/api/icps');
      setIcps(data.icps);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const update = (key: keyof IcpFormState, value: string | string[]): void => {
    setForm((current) => ({ ...current, [key]: value }) as IcpFormState);
  };

  const submit = async (): Promise<void> => {
    setBusy('create');
    setError(null);
    try {
      await apiSend('/api/icps', 'POST', payloadFromForm(form));
      setForm(EMPTY_FORM);
      setShowForm(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const toggleProvider = (icpId: string, provider: string): void => {
    setProviderChoice((current) => {
      const selected = current[icpId] ?? [];
      const next = selected.includes(provider)
        ? selected.filter((item) => item !== provider)
        : [...selected, provider];
      return { ...current, [icpId]: next };
    });
  };

  const estimateCost = async (icpId: string): Promise<void> => {
    setBusy(icpId + 'estimate');
    setError(null);
    try {
      const selected = providerChoice[icpId] ?? [];
      if (!selected.length) {
        setEstimates((current) => ({ ...current, [icpId]: [] }));
        return;
      }
      const results: ApifyEstimate[] = [];
      for (const provider of selected) {
        const data = await apiSend<{ estimate: ApifyEstimate }>('/api/apify/estimate', 'POST', {
          icpId,
          provider,
          count: 20,
        });
        results.push(data.estimate);
      }
      setEstimates((current) => ({ ...current, [icpId]: results }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const [report, setReport] = useState<{
    created: number;
    matched: number;
    skipped: number;
    rawResults: number;
    providers: string[];
    estimatedCostUsd: number;
    actualCostUsd: number;
    skips?: { excludedByRule: number; outsideEmployeeRange: number; withoutDomain: number; alreadyKnown: number };
  } | null>(null);

  const runDiscovery = async (icpId: string, mode: 'job' | 'sync'): Promise<void> => {
    setBusy(icpId + mode);
    setError(null);
    try {
      const providers = providerChoice[icpId] ?? [];
      if (mode === 'job') {
        await apiSend('/api/discovery/companies', 'POST', { icpId, count: 20, providers });
      } else {
        const data = await apiSend<{ report: {
          created: number;
          matched: number;
          skipped: number;
          rawResults: number;
          providers: string[];
          estimatedCostUsd: number;
          actualCostUsd: number;
          skips?: { excludedByRule: number; outsideEmployeeRange: number; withoutDomain: number; alreadyKnown: number };
        } }>(
          '/api/discovery/companies/run',
          'POST',
          { icpId, count: 10, providers },
        );
        setReport(data.report);
        setRunCost((current) => ({
          ...current,
          [icpId]: { estimatedUsd: data.report.estimatedCostUsd, actualUsd: data.report.actualCostUsd },
        }));
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (id: string): Promise<void> => {
    setBusy(id);
    try {
      await apiSend('/api/icps/' + id, 'DELETE');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-xl font-semibold text-ink-900">ICP profiles</h1>
          <p className="mt-1 text-sm text-ink-500">Company, contact and buying signal criteria stored in the database.</p>
        </div>
        <button className="btn-primary" onClick={() => setShowForm((value) => !value)}>
          {showForm ? 'Close form' : 'New ICP profile'}
        </button>
      </div>

      {error ? <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div> : null}

      {showForm ? (
        <div className="card">
          <div className="card-header"><h2 className="card-title">Define an ideal customer profile</h2></div>
          <div className="space-y-6 px-5 py-4">
            <IcpFormFields form={form} onChange={update} />

            <div className="flex justify-end gap-2">
              <button className="btn-secondary" onClick={() => setShowForm(false)}>Cancel</button>
              <button className="btn-primary" onClick={submit} disabled={busy === 'create' || form.name.trim() === ''}>
                {busy === 'create' ? 'Saving...' : 'Save profile'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="card">
        <div className="card-header"><h2 className="card-title">Saved profiles</h2></div>
        {icps.length === 0 ? (
          <p className="px-5 py-6 text-sm text-ink-400">
            No ICP profiles yet. Create one above, or run <code>npm run seed -w backend</code> for the example profile.
          </p>
        ) : (
          <div className="table-wrap">
            {report ? (
            <div className="mb-4 rounded-md border border-ink-200 bg-ink-50 px-4 py-3 text-sm text-ink-700">
              <p className="font-medium text-ink-800">
                {report.created} new companies, {report.matched} already known, {report.skipped} filtered out of {report.rawResults} candidates
                {report.providers.length ? ' (via ' + report.providers.join(', ') + ')' : ''}
              </p>
              {report.skips ? (
                <p className="mt-1 text-xs text-ink-500">
                  The ICP filtered: {report.skips.excludedByRule} by an excluded rule,{' '}
                  {report.skips.outsideEmployeeRange} outside the employee range,{' '}
                  {report.skips.withoutDomain} without a domain, {report.skips.alreadyKnown} already in the workspace.
                </p>
              ) : null}
            </div>
          ) : null}

          <table className="table">
              <thead>
                <tr>
                  <th>Name</th><th>Criteria</th><th>Target roles</th><th>Paid sources</th><th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {icps.map((icp) => (
                  <Fragment key={icp.id}>
                  <tr>
                    <td>
                      <Link href={'/icps/' + icp.id} className="font-medium text-ink-900 hover:underline">{icp.name}</Link>
                      <p className="text-xs text-ink-400">{icp.industry ?? 'any industry'} - {icp.country ?? 'any country'}</p>
                    </td>
                    <td className="text-xs text-ink-600">
                      {icp.employeeMin ?? '?'}-{icp.employeeMax ?? '?'} employees
                      <br />
                      {icp.excludedIndustries?.length ? 'excludes ' + icp.excludedIndustries.join(', ') : 'no exclusions'}
                    </td>
                    <td className="text-xs text-ink-600">{(icp.targetJobTitles ?? []).join(', ') || 'not set'}</td>
                    <td>
                      <div className="space-y-1">
                        {PAID_PROVIDERS.map((provider) => {
                          const selected = (providerChoice[icp.id] ?? []).includes(provider.id);
                          return (
                            <label key={provider.id} className="flex items-center gap-1.5 text-xs text-ink-700" title={provider.hint}>
                              <input
                                type="checkbox"
                                checked={selected}
                                onChange={() => toggleProvider(icp.id, provider.id)}
                                className="h-3.5 w-3.5 rounded border-ink-300"
                              />
                              {provider.label}
                            </label>
                          );
                        })}
                        {(providerChoice[icp.id] ?? []).length ? (
                          <button
                            className="text-xs text-ink-500 underline hover:text-ink-800"
                            onClick={() => estimateCost(icp.id)}
                            disabled={busy === icp.id + 'estimate'}
                          >
                            {busy === icp.id + 'estimate' ? 'Estimating...' : 'Estimate cost'}
                          </button>
                        ) : (
                          <p className="text-xs text-ink-400">free sources only</p>
                        )}
                        {(estimates[icp.id] ?? []).length ? (
                          <p className="text-xs tabular-nums text-ink-600">
                            {(estimates[icp.id]!).map((estimate) => estimate.estimatedUsd.toFixed(4) + ' USD (' + estimate.units + ' ' + estimate.unit + ')').join(', ')}
                          </p>
                        ) : null}
                        {runCost[icp.id] ? (
                          <p className="text-xs tabular-nums text-ink-600">
                            last run: {runCost[icp.id]!.actualUsd.toFixed(4)} USD charged
                          </p>
                        ) : null}
                      </div>
                    </td>
                    <td>
                      <div className="flex flex-wrap gap-2">
                        <button className="btn-secondary" onClick={() => runDiscovery(icp.id, 'job')} disabled={busy === icp.id + 'job'}>
                          {busy === icp.id + 'job' ? 'Queuing...' : 'Discover (background)'}
                        </button>
                        <button className="btn-secondary" onClick={() => runDiscovery(icp.id, 'sync')} disabled={busy === icp.id + 'sync'}>
                          {busy === icp.id + 'sync' ? 'Running...' : 'Discover now'}
                        </button>
                        <Link href={'/icps/' + icp.id} className="btn-secondary">Edit</Link>
                        <button className="btn-danger" onClick={() => remove(icp.id)} disabled={busy === icp.id}>Delete</button>
                      </div>
                    </td>
                  </tr>
                  <tr>
                    <td colSpan={5} className="p-0">
                      <div className="px-5 pb-4">
                        <IcpEvaluation icpId={icp.id} icpName={icp.name} />
                      </div>
                    </td>
                  </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
