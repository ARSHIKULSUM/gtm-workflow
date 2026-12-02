'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiGet } from '../../lib/api';
import type { Contact, IcpProfile } from '../../lib/types';
import StatusBadge from '../../components/StatusBadge';

export default function ContactsPage() {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [icps, setIcps] = useState<IcpProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState({ q: '', icpId: '', jobTitle: '', emailStatus: '', category: '', minScore: '', enrichmentStatus: '' });

  const load = async (): Promise<void> => {
    setLoading(true);
    try {
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(filters)) {
        if (value) query.set(key, value);
      }
      const data = await apiGet<{ contacts: Contact[] }>('/api/contacts?' + query.toString());
      setContacts(data.contacts);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    apiGet<{ icps: IcpProfile[] }>('/api/icps').then((d) => setIcps(d.icps)).catch(() => undefined);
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
        <h1 className="text-xl font-semibold text-ink-900">Contacts</h1>
        <p className="mt-1 text-sm text-ink-500">Decision-makers with email status, phone evidence and ICP scores.</p>
      </div>

      <div className="card p-4">
        <div className="grid gap-3 md:grid-cols-3 lg:grid-cols-4">
          {input('q', 'Search name, email or company')}
          {input('jobTitle', 'Job title')}
          {input('minScore', 'Minimum ICP score', 'number')}
          <select className="input" value={filters.icpId} onChange={(event) => setFilters((c) => ({ ...c, icpId: event.target.value }))}>
            <option value="">Any ICP profile</option>
            {icps.map((icp) => <option key={icp.id} value={icp.id}>{icp.name}</option>)}
          </select>
          <select className="input" value={filters.category} onChange={(event) => setFilters((c) => ({ ...c, category: event.target.value }))}>
            <option value="">Any qualification status</option>
            <option value="qualified">Qualified</option>
            <option value="needs_review">Needs review</option>
            <option value="pending">Pending</option>
            <option value="not_qualified">Not qualified</option>
          </select>
          <select className="input" value={filters.emailStatus} onChange={(event) => setFilters((c) => ({ ...c, emailStatus: event.target.value }))}>
            <option value="">Any email status</option>
            <option value="provider_verified">Provider verified</option>
            <option value="mx_valid">MX valid</option>
            <option value="domain_valid">Domain valid</option>
            <option value="predicted">Predicted</option>
            <option value="unverified">Unverified</option>
            <option value="invalid">Invalid</option>
          </select>
          <select className="input" value={filters.enrichmentStatus} onChange={(event) => setFilters((c) => ({ ...c, enrichmentStatus: event.target.value }))}>
            <option value="">Any enrichment status</option>
            <option value="discovered">Discovered</option>
            <option value="needs_enrichment">Needs enrichment</option>
            <option value="partially_enriched">Partially enriched</option>
            <option value="enriched">Enriched</option>
          </select>
          <button className="btn-primary" onClick={() => void load()}>Apply filters</button>
        </div>
      </div>

      {error ? <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div> : null}

      <div className="card">
        <div className="card-header"><h2 className="card-title">{contacts.length} contacts</h2></div>
        {loading ? (
          <p className="px-5 py-6 text-sm text-ink-400">Loading contacts...</p>
        ) : contacts.length === 0 ? (
          <p className="px-5 py-6 text-sm text-ink-400">No contacts match these filters.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Contact</th><th>Job title</th><th>Company</th><th>Email</th><th>Email status</th>
                  <th>Phone</th><th>ICP score</th><th>Qualification</th>
                </tr>
              </thead>
              <tbody>
                {contacts.map((contact) => (
                  <tr key={contact.id}>
                    <td>
                      <Link href={'/contacts/' + contact.id} className="font-medium text-ink-900 hover:underline">
                        {contact.fullName}
                      </Link>
                      <p className="text-xs text-ink-400">{contact.department ?? contact.seniority ?? 'role unknown'}</p>
                    </td>
                    <td className="text-xs">{contact.jobTitle ?? <span className="text-ink-400">unknown</span>}</td>
                    <td className="text-xs">
                      {contact.companyName ?? '-'}
                      {contact.companyDomain ? <p className="text-[11px] text-ink-400">{contact.companyDomain}</p> : null}
                    </td>
                    <td className="text-xs font-mono text-ink-700">{contact.email ?? '-'}</td>
                    <td><StatusBadge status={contact.emailVerificationStatus} /></td>
                    <td className="text-xs">{contact.phone ?? '-'}</td>
                    <td className="text-xs tabular-nums">
                      {contact.qualification ? <span className="font-medium text-ink-900">{contact.qualification.score}</span> : <span className="text-ink-400">-</span>}
                    </td>
                    <td><StatusBadge status={contact.qualification?.category ?? null} /></td>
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
