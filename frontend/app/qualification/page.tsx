'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiGet } from '../../lib/api';
import type { Contact, IcpProfile } from '../../lib/types';
import StatusBadge from '../../components/StatusBadge';

const CATEGORIES = [
  { key: 'qualified', label: 'Qualified (80-100)' },
  { key: 'needs_review', label: 'Needs review (60-79)' },
  { key: 'pending', label: 'Pending (critical data missing)' },
  { key: 'not_qualified', label: 'Not qualified (0-59)' },
];

export default function QualificationPage() {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [icps, setIcps] = useState<IcpProfile[]>([]);
  const [icpId, setIcpId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async (): Promise<void> => {
    setLoading(true);
    try {
      const query = icpId ? '?icpId=' + encodeURIComponent(icpId) : '';
      const data = await apiGet<{ contacts: Contact[] }>('/api/contacts' + query);
      setContacts(data.contacts.filter((contact) => contact.qualification));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    apiGet<{ icps: IcpProfile[] }>('/api/icps').then((d) => {
      setIcps(d.icps);
      if (d.icps[0]) setIcpId(d.icps[0].id);
    }).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [icpId]);

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-xl font-semibold text-ink-900">ICP qualification</h1>
          <p className="mt-1 text-sm text-ink-500">Deterministic rule scoring plus optional MiniMax qualitative analysis.</p>
        </div>
        <select className="input w-64" value={icpId} onChange={(event) => setIcpId(event.target.value)}>
          {icps.map((icp) => <option key={icp.id} value={icp.id}>{icp.name}</option>)}
        </select>
      </div>

      {error ? <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div> : null}

      {loading ? (
        <div className="card p-8 text-center text-sm text-ink-400">Loading qualification results...</div>
      ) : (
        CATEGORIES.map((category) => {
          const rows = contacts.filter((contact) => contact.qualification?.category === category.key);
          return (
            <div key={category.key} className="card">
              <div className="card-header">
                <h2 className="card-title">{category.label}</h2>
                <span className="text-xs tabular-nums text-ink-500">{rows.length}</span>
              </div>
              {rows.length === 0 ? (
                <p className="px-5 py-5 text-sm text-ink-400">No leads in this band.</p>
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr><th>Contact</th><th>Role</th><th>Company</th><th>Score</th><th>Reasoning</th></tr>
                    </thead>
                    <tbody>
                      {rows.map((contact) => (
                        <tr key={contact.id}>
                          <td>
                            <Link href={'/contacts/' + contact.id} className="font-medium text-ink-900 hover:underline">
                              {contact.fullName}
                            </Link>
                          </td>
                          <td className="text-xs">{contact.jobTitle ?? '-'}</td>
                          <td className="text-xs">{contact.companyName ?? '-'}</td>
                          <td className="text-xs font-medium tabular-nums text-ink-900">{contact.qualification?.score}</td>
                          <td className="max-w-md text-xs text-ink-500">
                            {(contact.qualification?.reasoning ?? '').split('\n').slice(0, 2).join(' ')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}
