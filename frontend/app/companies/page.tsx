'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiGet } from '../../lib/api';
import type { Company } from '../../lib/types';
import StatusBadge from '../../components/StatusBadge';

function sizeBucket(count: number | null): string {
  if (!count) return '-';
  if (count < 50) return '1-50';
  if (count < 200) return '50-200';
  if (count < 500) return '200-500';
  if (count < 1000) return '500-1000';
  if (count < 5000) return '1000-5000';
  return '5000+';
}

export default function CompaniesPage() {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState({
    q: '',
    country: '',
    industry: '',
    minEmployees: '',
    maxEmployees: '',
    icpId: '',
    enrichmentStatus: '',
    saas: '',
    hiring: '',
  });

  // A link from the funnel arrives with the filter in the address, so the
  // list starts with the filter that was asked for.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const saas = params.get('saas');
    const hiring = params.get('hiring');
    if (!saas && !hiring) return;
    setFilters((current) => ({
      ...current,
      saas: saas ?? '',
      hiring: hiring ?? '',
    }));
  }, []);

  const load = async (): Promise<void> => {
    setLoading(true);
    try {
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(filters)) {
        if (value) query.set(key, value);
      }
      const data = await apiGet<{ companies: Company[] }>('/api/companies?' + query.toString());
      setCompanies(data.companies);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const input = (key: keyof typeof filters, placeholder: string, type: string = 'text'): React.ReactNode => (
    <input
      className="input"
      type={type}
      placeholder={placeholder}
      value={filters[key]}
      onChange={(event) => setFilters((current) => ({ ...current, [key]: event.target.value }))}
      onKeyDown={(event) => { if (event.key === 'Enter') void load(); }}
    />
  );

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-ink-900">Companies</h1>
        <p className="mt-1 text-sm text-ink-500">Every company keeps its discovery source and per-field evidence.</p>
      </div>

      <div className="card p-4">
        <div className="grid gap-3 md:grid-cols-3 lg:grid-cols-4">
          {input('q', 'Search name or domain')}
          {input('country', 'Country')}
          {input('industry', 'Industry')}
          {input('icpId', 'ICP profile id')}
          {input('minEmployees', 'Min employees', 'number')}
          {input('maxEmployees', 'Max employees', 'number')}
          <select
            className="input"
            value={filters.enrichmentStatus}
            onChange={(event) => setFilters((current) => ({ ...current, enrichmentStatus: event.target.value }))}
          >
            <option value="">Any enrichment status</option>
            <option value="discovered">Discovered</option>
            <option value="needs_enrichment">Needs enrichment</option>
            <option value="partially_enriched">Partially enriched</option>
            <option value="enriched">Enriched</option>
          </select>
          <select
            className="input"
            value={filters.saas}
            onChange={(event) => setFilters((current) => ({ ...current, saas: event.target.value }))}
          >
            <option value="">Any kind of company</option>
            <option value="true">SaaS companies</option>
            <option value="review">Needs a person to look</option>
            <option value="false">Not a SaaS company</option>
          </select>
          <select
            className="input"
            value={filters.hiring}
            onChange={(event) => setFilters((current) => ({ ...current, hiring: event.target.value }))}
          >
            <option value="">Any company</option>
            <option value="true">Hiring only</option>
          </select>
          <button className="btn-primary" onClick={() => void load()}>Apply filters</button>
        </div>
      </div>

      {error ? <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div> : null}

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">{companies.length} companies</h2>
        </div>
        {loading ? (
          <p className="px-5 py-6 text-sm text-ink-400">Loading companies...</p>
        ) : companies.length === 0 ? (
          <p className="px-5 py-6 text-sm text-ink-400">
            No companies match. Run a discovery job from the ICP profiles page.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Company</th><th>Website</th><th>Industry</th><th>Employees</th><th>Size</th>
                  <th>Technology stack</th><th>ICP score</th><th>Enrichment</th>
                </tr>
              </thead>
              <tbody>
                {companies.map((company) => (
                  <tr key={company.id}>
                    <td>
                      <Link href={'/companies/' + company.id} className="font-medium text-ink-900 hover:underline">
                        {company.name}
                      </Link>
                      <p className="text-xs text-ink-400">discovered via {company.discoverySource ?? 'unknown'}</p>
                    </td>
                    <td className="text-xs">
                      {company.website ? (
                        <a href={company.website} target="_blank" rel="noreferrer noopener" className="text-ink-600 underline">
                          {company.domain ?? company.website}
                        </a>
                      ) : <span className="text-ink-400">-</span>}
                    </td>
                    <td className="text-xs">{company.industry ?? <span className="text-ink-400">unknown</span>}</td>
                    <td className="tabular-nums text-xs">{company.employeeCount ?? '-'}</td>
                    <td className="text-xs">{sizeBucket(company.employeeCount)}</td>
                    <td className="text-xs text-ink-500">
                      {(company.technologies ?? []).slice(0, 4).join(', ') || '-'}
                      {(company.technologies ?? []).length > 4 ? ' +' + ((company.technologies ?? []).length - 4) : ''}
                    </td>
                    <td className="text-xs tabular-nums">
                      {company.qualification ? (
                        <span className="font-medium text-ink-900">{company.qualification.score}</span>
                      ) : <span className="text-ink-400">-</span>}
                    </td>
                    <td><StatusBadge status={company.enrichmentStatus} /></td>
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
