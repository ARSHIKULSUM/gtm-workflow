'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { apiGet, apiSend } from '../../../lib/api';
import type { Company, CompanyEvaluation, FieldEvidence, IcpProfile } from '../../../lib/types';
import StatusBadge from '../../../components/StatusBadge';

interface Technology {
  id: string; name: string; category: string | null; source: string; sourceUrl: string | null; confidence: number; evidence: string | null; detectedAt: string;
}

interface BuyingSignal {
  id: string;
  signalType: string;
  title: string;
  description: string | null;
  evidence: string | null;
  sourceUrl: string | null;
  sourceTitle: string | null;
  publishedAt: string | null;
  discoveredAt: string | null;
  priorityScore: number;
  confidence: number;
  relevanceScore: number;
  recencyScore: number;
  interpretation: string | null;
}

const EDITABLE_FIELDS = ['description', 'industry', 'subIndustry', 'headquarters', 'country', 'employeeCount', 'website', 'careersUrl', 'linkedinUrl', 'fundingStage'];

export default function CompanyDetailPage() {
  const params = useParams<{ id: string }>();
  const companyId = params?.id as string;
  const [company, setCompany] = useState<Company | null>(null);
  const [technologies, setTechnologies] = useState<Technology[]>([]);
  const [evidence, setEvidence] = useState<FieldEvidence[]>([]);
  const [contacts, setContacts] = useState<{ id: string; fullName: string; jobTitle: string | null }[]>([]);
  const [signals, setSignals] = useState<BuyingSignal[]>([]);
  const [evaluations, setEvaluations] = useState<CompanyEvaluation[]>([]);
  const [icps, setIcps] = useState<IcpProfile[]>([]);
  const [selectedIcp, setSelectedIcp] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [correction, setCorrection] = useState({ field: 'description', value: '' });

  const load = async (): Promise<void> => {
    try {
      const data = await apiGet<{
        company: Company;
        technologies: Technology[];
        evidence: FieldEvidence[];
        contacts: { id: string; fullName: string; jobTitle: string | null }[];
        signals: BuyingSignal[];
        evaluations?: CompanyEvaluation[];
      }>('/api/companies/' + companyId);
      setCompany(data.company);
      setTechnologies(data.technologies);
      setEvidence(data.evidence);
      setContacts(data.contacts);
      setSignals(data.signals ?? []);
      setEvaluations(data.evaluations ?? []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
    apiGet<{ icps: IcpProfile[] }>('/api/icps').then((d) => setIcps(d.icps)).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  const run = async (label: string, fn: () => Promise<unknown>): Promise<void> => {
    setBusy(label);
    setMessage(null);
    setError(null);
    try {
      await fn();
      setMessage(label + ' finished.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  if (error && !company) {
    return <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>;
  }
  if (!company) {
    return <div className="card p-8 text-center text-sm text-ink-400">Loading company...</div>;
  }

  const currentByField = new Map<string, FieldEvidence>();
  for (const row of evidence) {
    if (!row.isCurrent) continue;
    const existing = currentByField.get(row.field);
    if (!existing || row.confidence > existing.confidence) currentByField.set(row.field, row);
  }

  // The verdict of the profile that is selected, or the first one that has a
  // verdict for this company.
  const evaluation: CompanyEvaluation | null =
    evaluations.find((item) => item.icpProfileId === selectedIcp) ?? evaluations[0] ?? null;

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between">
        <div>
          <Link href="/companies" className="text-xs text-ink-500 hover:text-ink-800">Back to companies</Link>
          <h1 className="mt-1 text-xl font-semibold text-ink-900">{company.name}</h1>
          <p className="mt-1 text-sm text-ink-500">
            {company.domain ?? 'no domain'} - discovered via {company.discoverySource ?? 'unknown'} on {(company.firstDiscoveredAt ?? '').slice(0, 10)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn-secondary" onClick={() => run('Enrichment', () => apiSend('/api/enrichment/companies/' + companyId, 'POST'))} disabled={busy === 'Enrichment'}>
            {busy === 'Enrichment' ? 'Enriching...' : 'Enrich now'}
          </button>
          <button className="btn-secondary" onClick={() => run('People discovery', () => apiSend('/api/discovery/people', 'POST', { companyId, icpId: selectedIcp || undefined }))} disabled={busy === 'People discovery'}>
            {busy === 'People discovery' ? 'Searching...' : 'Find decision-makers'}
          </button>
        </div>
      </div>

      {message ? <div className="rounded-md border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-700">{message}</div> : null}
      {error ? <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div> : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="card p-4">
          <h2 className="card-title">Company profile</h2>
          <dl className="mt-3 space-y-2 text-sm">
            {['Industry', 'Headquarters', 'Country', 'Employees', 'Technology stack', 'Careers page', 'LinkedIn'].map((label) => {
              const key = label.toLowerCase().replace(/ /g, '');
              const map: Record<string, string> = {
                industry: company.industry ?? '-',
                headquarters: company.headquarters ?? '-',
                country: company.country ?? '-',
                employees: company.employeeCount ? String(company.employeeCount) : '-',
                technologystack: (company.technologies ?? []).join(', ') || '-',
                careerspage: company.careersUrl ?? '-',
                linkedin: company.linkedinUrl ?? '-',
              };
              return (
                <div key={label} className="flex justify-between gap-4">
                  <dt className="text-ink-500">{label}</dt>
                  <dd className="text-right text-ink-800">{map[key]}</dd>
                </div>
              );
            })}
          </dl>
          <p className="mt-3 text-xs text-ink-400">Enrichment status: <StatusBadge status={company.enrichmentStatus} /></p>
        </div>

        <div className="card p-4">
          <h2 className="card-title">Why this company</h2>
          {evaluation ? (
            <>
              <p className="mt-2 text-xs text-ink-600">
                <span
                  className={
                    evaluation.verdict === 'match'
                      ? 'font-medium text-green-700'
                      : evaluation.verdict === 'no_match'
                        ? 'font-medium text-red-700'
                        : 'font-medium text-amber-700'
                  }
                >
                  {evaluation.verdict === 'match'
                    ? 'Matches the profile'
                    : evaluation.verdict === 'no_match'
                      ? 'Does not match the profile'
                      : 'Needs more data to decide'}
                </span>{' '}
                - score {evaluation.score}, {evaluation.passed} passed, {evaluation.failed} failed, {evaluation.unknownCount} unknown
              </p>
              {evaluation.excludedReason ? (
                <p className="mt-1 text-xs text-red-700">{evaluation.excludedReason}</p>
              ) : null}
              <ul className="mt-3 space-y-2 text-xs">
                {evaluation.criteria.map((criterion) => (
                  <li key={criterion.key} className="border-b border-ink-100 pb-2 last:border-0 last:pb-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-ink-800">{criterion.label}</span>
                      <span
                        className={
                          criterion.status === 'pass'
                            ? 'font-medium text-green-700'
                            : criterion.status === 'fail'
                              ? 'font-medium text-red-700'
                              : 'font-medium text-amber-700'
                        }
                      >
                        {criterion.status === 'not_configured' ? 'not set' : criterion.status}
                      </span>
                    </div>
                    <p className="text-[11px] text-ink-500">{criterion.reason}</p>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <p className="mt-2 text-sm text-ink-400">
                Not judged against a profile yet. Judging runs every criterion of the profile and says what it removed.
              </p>
              <button
                className="btn-secondary mt-3"
                onClick={() => run('Judging', () => apiSend('/api/companies/' + companyId + '/evaluate', 'POST', { icpId: selectedIcp || undefined }))}
                disabled={busy === 'Judging' || icps.length === 0}
              >
                {busy === 'Judging' ? 'Judging...' : 'Judge against the profile'}
              </button>
            </>
          )}
        </div>

        <div className="card p-4">
          <h2 className="card-title">Detected technologies</h2>
          {technologies.length === 0 ? (
            <p className="mt-3 text-sm text-ink-400">No technologies detected yet.</p>
          ) : (
            <ul className="mt-3 space-y-2 text-sm">
              {technologies.map((tech) => (
                <li key={tech.id} className="border-b border-ink-100 pb-2 last:border-0">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-ink-800">{tech.name}</span>
                    <span className="text-xs tabular-nums text-ink-500">{tech.confidence}%</span>
                  </div>
                  <p className="text-xs text-ink-400">{tech.category ?? 'Uncategorised'} - via {tech.source}</p>
                  {tech.evidence ? <p className="mt-1 truncate font-mono text-[11px] text-ink-400">{tech.evidence}</p> : null}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-xs text-ink-400">Detection on the public website does not prove internal usage.</p>
        </div>

        <div className="card p-4">
          <h2 className="card-title">Buying signals</h2>
          {signals.length === 0 ? (
            <p className="mt-3 text-sm text-ink-400">
              No signals yet. A company that opens a revenue role gets a hiring signal.
            </p>
          ) : (
            <ul className="mt-3 space-y-3 text-sm">
              {signals.map((signal) => (
                <li key={signal.id} className="border-b border-ink-100 pb-3 last:border-0 last:pb-0">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-medium text-ink-800">{signal.title}</span>
                    <span className="text-xs tabular-nums text-ink-500">priority {signal.priorityScore}</span>
                  </div>
                  {signal.description ? <p className="mt-1 text-xs text-ink-600">{signal.description}</p> : null}
                  {signal.evidence ? <p className="mt-1 text-xs text-ink-500">{signal.evidence}</p> : null}
                  {signal.interpretation ? <p className="mt-1 text-[11px] italic text-ink-400">{signal.interpretation}</p> : null}
                  <p className="mt-1 text-[11px] text-ink-400">
                    {signal.signalType.replace(/_/g, ' ')} - confidence {signal.confidence} - relevance {signal.relevanceScore} - recency {signal.recencyScore}
                    {signal.discoveredAt ? ' - found ' + signal.discoveredAt.slice(0, 10) : ''}
                  </p>
                  {signal.sourceUrl ? (
                    <a href={signal.sourceUrl} target="_blank" rel="noreferrer noopener" className="mt-1 block truncate text-[11px] text-ink-600 underline">
                      {signal.sourceTitle ?? signal.sourceUrl}
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="card p-4">
          <h2 className="card-title">Contacts at this company</h2>
          {contacts.length === 0 ? (
            <p className="mt-3 text-sm text-ink-400">No contacts yet. Run decision-maker discovery.</p>
          ) : (
            <ul className="mt-3 space-y-2 text-sm">
              {contacts.map((contact) => (
                <li key={contact.id}>
                  <Link href={'/contacts/' + contact.id} className="font-medium text-ink-800 hover:underline">
                    {contact.fullName}
                  </Link>
                  <p className="text-xs text-ink-500">{contact.jobTitle ?? 'no title'}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Enrichment inspector - every field with its source</h2>
        </div>
        {evidence.length === 0 ? (
          <p className="px-5 py-6 text-sm text-ink-400">No field evidence yet. Run enrichment to populate it.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Field</th><th>Value</th><th>Source</th><th>Status</th><th>Confidence</th><th>Last checked</th>
                </tr>
              </thead>
              <tbody>
                {evidence.map((row) => (
                  <tr key={row.id}>
                    <td className="text-xs font-medium text-ink-800">
                      {row.field}
                      {!row.isCurrent ? <span className="ml-1 text-xs text-ink-400">(superseded)</span> : null}
                    </td>
                    <td className="max-w-md truncate text-xs text-ink-700">{row.value ?? '-'}</td>
                    <td className="text-xs">
                      {row.sourceUrl ? (
                        <a href={row.sourceUrl} target="_blank" rel="noreferrer noopener" className="text-ink-600 underline">
                          {row.source}
                        </a>
                      ) : <span className="text-ink-600">{row.source}</span>}
                      <p className="text-[11px] text-ink-400">{row.method}</p>
                    </td>
                    <td><StatusBadge status={row.verificationStatus} /></td>
                    <td className="tabular-nums text-xs">{row.confidence}%</td>
                    <td className="text-xs text-ink-400">{(row.lastVerifiedAt ?? row.retrievedAt ?? '').slice(0, 10)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card p-4">
        <h2 className="card-title">Manual correction</h2>
        <p className="mt-1 text-xs text-ink-400">Corrections are stored as a new authoritative source record and never deleted.</p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div className="w-56">
            <label className="label">Field</label>
            <select className="input" value={correction.field} onChange={(event) => setCorrection((c) => ({ ...c, field: event.target.value }))}>
              {EDITABLE_FIELDS.map((field) => <option key={field} value={field}>{field}</option>)}
            </select>
          </div>
          <div className="min-w-[220px] flex-1">
            <label className="label">Value</label>
            <input className="input" value={correction.value} onChange={(event) => setCorrection((c) => ({ ...c, value: event.target.value }))} />
          </div>
          <button
            className="btn-primary"
            onClick={() => run('Correction', async () => {
              await apiSend('/api/companies/' + companyId, 'PATCH', { [correction.field]: correction.value });
              setCorrection((c) => ({ ...c, value: '' }));
            })}
            disabled={busy === 'Correction'}
          >
            {busy === 'Correction' ? 'Saving...' : 'Save correction'}
          </button>
        </div>
      </div>
    </div>
  );
}
