'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { apiGet, apiSend } from '../../../lib/api';
import type { Contact, EmailRecord, FieldEvidence, IcpProfile, PhoneRecord } from '../../../lib/types';
import StatusBadge from '../../../components/StatusBadge';

const EDITABLE_FIELDS = ['jobTitle', 'department', 'seniority', 'email', 'phone', 'profileUrl', 'location', 'companyId'];

export default function ContactDetailPage() {
  const params = useParams<{ id: string }>();
  const contactId = params?.id as string;
  const [contact, setContact] = useState<Contact | null>(null);
  const [company, setCompany] = useState<{ name: string; domain: string | null; website: string | null } | null>(null);
  const [emails, setEmails] = useState<EmailRecord[]>([]);
  const [phones, setPhones] = useState<PhoneRecord[]>([]);
  const [evidence, setEvidence] = useState<FieldEvidence[]>([]);
  const [qualification, setQualification] = useState<Record<string, unknown> | null>(null);
  const [icps, setIcps] = useState<IcpProfile[]>([]);
  const [selectedIcp, setSelectedIcp] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [correction, setCorrection] = useState({ field: 'jobTitle', value: '' });

  const load = async (): Promise<void> => {
    try {
      const data = await apiGet<{
        contact: Contact; company: { name: string; domain: string | null; website: string | null } | null;
        emails: EmailRecord[]; phones: PhoneRecord[]; evidence: FieldEvidence[]; qualification: Record<string, unknown> | null;
      }>('/api/contacts/' + contactId);
      setContact(data.contact);
      setCompany(data.company);
      setEmails(data.emails);
      setPhones(data.phones);
      setEvidence(data.evidence);
      setQualification(data.qualification);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
    apiGet<{ icps: IcpProfile[] }>('/api/icps').then((d) => {
      setIcps(d.icps);
      if (d.icps[0]) setSelectedIcp(d.icps[0].id);
    }).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contactId]);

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

  if (!contact) {
    return <div className="card p-8 text-center text-sm text-ink-400">{error ?? 'Loading contact...'}</div>;
  }

  const components = (qualification?.components ?? []) as { key: string; label: string; earned: number; weight: number; reason: string }[];

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between">
        <div>
          <Link href="/contacts" className="text-xs text-ink-500 hover:text-ink-800">Back to contacts</Link>
          <h1 className="mt-1 text-xl font-semibold text-ink-900">{contact.fullName}</h1>
          <p className="mt-1 text-sm text-ink-500">
            {contact.jobTitle ?? 'title unknown'}
            {company ? ' at ' + company.name : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <button className="btn-secondary" onClick={() => run('Enrichment', () => apiSend('/api/enrichment/contacts/' + contactId, 'POST'))} disabled={busy === 'Enrichment'}>
            {busy === 'Enrichment' ? 'Enriching...' : 'Enrich now'}
          </button>
          <select className="input w-48" value={selectedIcp} onChange={(event) => setSelectedIcp(event.target.value)}>
            {icps.map((icp) => <option key={icp.id} value={icp.id}>{icp.name}</option>)}
          </select>
          <button className="btn-primary" onClick={() => run('Qualification', () => apiSend('/api/qualification/contacts/' + contactId, 'POST', { icpId: selectedIcp }))} disabled={busy === 'Qualification' || !selectedIcp}>
            {busy === 'Qualification' ? 'Scoring...' : 'Score against ICP'}
          </button>
        </div>
      </div>

      {message ? <div className="rounded-md border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-700">{message}</div> : null}
      {error ? <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div> : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="card p-4">
          <h2 className="card-title">Profile</h2>
          <dl className="mt-3 space-y-2 text-sm">
            {[['Department', contact.department], ['Seniority', contact.seniority], ['Location', contact.location], ['Phone', contact.phone], ['Profile URL', contact.profileUrl], ['Discovered via', contact.discoverySource]].map(([label, value]) => (
              <div key={String(label)} className="flex justify-between gap-4">
                <dt className="text-ink-500">{label}</dt>
                <dd className="max-w-[60%] truncate text-right text-ink-800">{value ?? '-'}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-xs text-ink-400">Enrichment status: <StatusBadge status={contact.enrichmentStatus} /></p>
        </div>

        <div className="card p-4">
          <h2 className="card-title">Email verification</h2>
          {emails.length === 0 ? (
            <p className="mt-3 text-sm text-ink-400">No email record yet.</p>
          ) : (
            <div className="mt-3 space-y-3">
              {emails.map((email) => (
                <div key={email.id} className="rounded-md border border-ink-200 p-3">
                  <p className="font-mono text-xs text-ink-800">{email.email}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <StatusBadge status={email.status} />
                    <span className="text-xs text-ink-500">{email.confidence}% confidence</span>
                  </div>
                  <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-ink-500">
                    {['syntaxStatus', 'domainStatus', 'mxStatus', 'mailboxVerificationStatus', 'disposableStatus', 'roleBasedStatus'].map((key) => (
                      <div key={key}>
                        <dt className="text-ink-400">{key.replace(/([A-Z])/g, ' $1')}</dt>
                        <dd>{(email as unknown as Record<string, string>)[key] ?? '-'}</dd>
                      </div>
                    ))}
                  </dl>
                  <p className="mt-2 text-[11px] text-ink-400">
                    Method: {email.discoveryMethod ?? 'unknown'} - source: {email.discoverySource ?? 'unknown'}
                    {email.verificationProvider ? ' - verified by ' + email.verificationProvider : ''}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card p-4">
          <h2 className="card-title">Qualification</h2>
          {!qualification ? (
            <p className="mt-3 text-sm text-ink-400">Not scored yet.</p>
          ) : (
            <div className="mt-3">
              <div className="flex items-center gap-2">
                <span className="text-2xl font-semibold tabular-nums text-ink-900">{String(qualification.score ?? '-')}</span>
                <span className="text-xs text-ink-400">/ 100</span>
                <StatusBadge status={String(qualification.category ?? '')} />
              </div>
              {components.length > 0 ? (
                <ul className="mt-3 space-y-1.5 text-xs">
                  {components.map((component) => (
                    <li key={component.key} className="flex justify-between gap-3">
                      <span className="text-ink-600">{component.label}</span>
                      <span className="tabular-nums text-ink-800">{component.earned}/{component.weight}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              <p className="mt-3 whitespace-pre-line text-xs text-ink-500">{String(qualification.reasoning ?? '')}</p>
              {qualification.aiStatus ? (
                <p className="mt-2 text-[11px] text-ink-400">AI status: {String(qualification.aiStatus)}</p>
              ) : null}
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-header"><h2 className="card-title">Enrichment inspector</h2></div>
        {evidence.length === 0 ? (
          <p className="px-5 py-6 text-sm text-ink-400">No field evidence yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Field</th><th>Value</th><th>Source</th><th>Status</th><th>Confidence</th><th>Last checked</th></tr>
              </thead>
              <tbody>
                {evidence.map((row) => (
                  <tr key={row.id}>
                    <td className="text-xs font-medium text-ink-800">{row.field}</td>
                    <td className="max-w-md truncate text-xs text-ink-700">{row.value ?? '-'}</td>
                    <td className="text-xs">
                      {row.sourceUrl ? (
                        <a href={row.sourceUrl} target="_blank" rel="noreferrer noopener" className="text-ink-600 underline">{row.source}</a>
                      ) : row.source}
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
        <h2 className="card-title">Phones and manual correction</h2>
        {phones.length > 0 ? (
          <ul className="mt-3 space-y-1 text-xs text-ink-600">
            {phones.map((phone) => (
              <li key={phone.id}>
                {phone.phone} - {phone.phoneType}
                {phone.sourceUrl ? <span className="text-ink-400"> (source: {phone.sourceUrl})</span> : null}
                {phone.notes ? <span className="text-ink-400"> - {phone.notes}</span> : null}
              </li>
            ))}
          </ul>
        ) : <p className="mt-2 text-sm text-ink-400">No phone numbers found.</p>}
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div className="w-52">
            <label className="label">Field</label>
            <select className="input" value={correction.field} onChange={(event) => setCorrection((c) => ({ ...c, field: event.target.value }))}>
              {EDITABLE_FIELDS.map((field) => <option key={field} value={field}>{field}</option>)}
            </select>
          </div>
          <div className="min-w-[220px] flex-1">
            <label className="label">Value</label>
            <input className="input" value={correction.value} onChange={(event) => setCorrection((c) => ({ ...c, value: event.target.value }))} />
          </div>
          <button className="btn-primary" onClick={() => run('Correction', async () => {
            await apiSend('/api/contacts/' + contactId, 'PATCH', { [correction.field]: correction.value });
            setCorrection((c) => ({ ...c, value: '' }));
          })} disabled={busy === 'Correction'}>
            {busy === 'Correction' ? 'Saving...' : 'Save correction'}
          </button>
        </div>
      </div>
    </div>
  );
}
