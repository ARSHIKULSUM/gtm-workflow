'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiGet, apiSend } from '../../lib/api';
import type { Contact, EmailDraft, OutreachOverview } from '../../lib/types';

const STATUS_FILTERS = [
  { value: '', label: 'All drafts' },
  { value: 'draft', label: 'Draft' },
  { value: 'needs_review', label: 'Needs review' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
];

export default function OutreachPage() {
  const [overview, setOverview] = useState<OutreachOverview | null>(null);
  const [drafts, setDrafts] = useState<EmailDraft[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [status, setStatus] = useState('');
  const [selected, setSelected] = useState<EmailDraft | null>(null);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async (): Promise<void> => {
    try {
      const query = status ? '?status=' + encodeURIComponent(status) : '';
      const [overviewData, draftData] = await Promise.all([
        apiGet<OutreachOverview>('/api/outreach/overview'),
        apiGet<{ drafts: EmailDraft[] }>('/api/outreach' + query),
      ]);
      setOverview(overviewData);
      setDrafts(draftData.drafts);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  useEffect(() => {
    apiGet<{ contacts: Contact[] }>('/api/contacts?limit=500').then((data) => setContacts(data.contacts)).catch(() => undefined);
  }, []);

  const contactFor = (contactId: string): Contact | undefined => contacts.find((contact) => contact.id === contactId);

  const openDraft = (draft: EmailDraft): void => {
    setSelected(draft);
    setSubject(draft.subject ?? '');
    setBody(draft.body ?? '');
    setMessage(null);
    setError(null);
  };

  const act = async (path: string, method: 'POST' | 'PATCH', payload?: unknown): Promise<void> => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await apiSend(path, method, payload);
      await load();
      if (selected) {
        const refreshed = await apiGet<{ draft: EmailDraft }>('/api/outreach/' + selected.id);
        setSelected(refreshed.draft);
        setSubject(refreshed.draft.subject ?? '');
        setBody(refreshed.draft.body ?? '');
      }
      setMessage('Saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const metrics = overview
    ? [
        ['Total drafts', overview.totalDrafts],
        ['Requiring review', overview.requiringReview],
        ['Approved', overview.approved],
        ['Rejected', overview.rejected],
        ['Evidence backed', overview.withEvidencePersonalization],
        ['Avg quality score', overview.averageQualityScore ?? '-'],
      ]
    : [];

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-xl font-semibold text-ink-900">Outreach</h1>
          <p className="mt-1 text-sm text-ink-500">
            Personalised drafts waiting for a human decision. Nothing is sent automatically - approval and sending stay separate steps.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select className="input w-48" value={status} onChange={(event) => setStatus(event.target.value)}>
            {STATUS_FILTERS.map((filter) => (
              <option key={filter.value} value={filter.value}>{filter.label}</option>
            ))}
          </select>
          <a className="btn-secondary" href="/api/outreach/export.csv">Export approved CSV</a>
        </div>
      </div>

      {error ? <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div> : null}
      {message ? <div className="rounded-md border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-700">{message}</div> : null}

      <div className="grid gap-4 md:grid-cols-3 lg:grid-cols-6">
        {metrics.map(([label, value]) => (
          <div key={String(label)} className="card px-4 py-3">
            <p className="text-xs text-ink-500">{label}</p>
            <p className="mt-1 text-xl font-semibold tabular-nums text-ink-900">{value}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Drafts</h2>
            <span className="text-xs tabular-nums text-ink-500">{drafts.length}</span>
          </div>
          {drafts.length === 0 ? (
            <p className="px-5 py-6 text-sm text-ink-400">
              No drafts yet. Research a qualified lead first, then generate a draft from the research section.
            </p>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th>Contact</th><th>Subject</th><th>Quality</th><th>Status</th><th>Written by</th></tr>
                </thead>
                <tbody>
                  {drafts.map((draft) => {
                    const contact = contactFor(draft.contactId);
                    return (
                      <tr key={draft.id} className={selected?.id === draft.id ? 'bg-ink-50' : ''}>
                        <td className="text-xs">
                          {contact ? (
                            <Link href={'/contacts/' + contact.id} className="font-medium text-ink-900 hover:underline">{contact.fullName}</Link>
                          ) : (
                            <span className="text-ink-700">-</span>
                          )}
                          <p className="text-ink-400">{contact?.companyName ?? ''}</p>
                        </td>
                        <td className="max-w-xs text-xs text-ink-700">
                          <button className="text-left hover:underline" onClick={() => openDraft(draft)}>{draft.subject ?? '(no subject)'}</button>
                        </td>
                        <td className="text-xs tabular-nums text-ink-700">{draft.qualityScore}</td>
                        <td className="text-xs text-ink-600">{draft.status.replace(/_/g, ' ')}</td>
                        <td className="text-xs text-ink-600">
                          {draft.generator}
                          {draft.aiStatus && draft.aiStatus !== 'completed' ? ' (' + draft.aiStatus + ')' : ''}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Review</h2>
            {selected ? <span className="text-xs tabular-nums text-ink-500">quality {selected.qualityScore}/100</span> : null}
          </div>
          {!selected ? (
            <p className="px-5 py-6 text-sm text-ink-400">Select a draft to read, edit, approve or reject it.</p>
          ) : (
            <div className="space-y-3 px-5 py-4">
              <div>
                <label className="label">Subject</label>
                <input className="input" value={subject} onChange={(event) => setSubject(event.target.value)} />
              </div>
              <div>
                <label className="label">Email body</label>
                <textarea className="input h-56" value={body} onChange={(event) => setBody(event.target.value)} />
              </div>
              {selected.personalizationAngle ? (
                <div>
                  <p className="label">Personalisation angle</p>
                  <p className="text-xs text-ink-600">{selected.personalizationAngle}</p>
                </div>
              ) : null}
              {selected.sourceUrls.length ? (
                <div>
                  <p className="label">Source references</p>
                  <ul className="list-inside list-disc text-xs text-ink-600">
                    {selected.sourceUrls.map((url) => (
                      <li key={url}>
                        <a href={url} target="_blank" rel="noreferrer noopener" className="underline">{url}</a>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {selected.qualityChecks.length ? (
                <div>
                  <p className="label">Quality control</p>
                  <ul className="space-y-0.5 text-xs text-ink-600">
                    {selected.qualityChecks.map((check) => (
                      <li key={check}>{check}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <div className="flex flex-wrap gap-2 border-t border-ink-100 pt-3">
                <button className="btn-secondary" onClick={() => act('/api/outreach/' + selected.id, 'PATCH', { subject, body })} disabled={busy}>
                  Save edits
                </button>
                <button className="btn-secondary" onClick={() => act('/api/outreach/' + selected.id + '/regenerate', 'POST', {})} disabled={busy}>
                  Regenerate
                </button>
                <button className="btn-primary" onClick={() => act('/api/outreach/' + selected.id + '/approve', 'POST', {})} disabled={busy}>
                  Approve
                </button>
                <button className="btn-danger" onClick={() => act('/api/outreach/' + selected.id + '/reject', 'POST', { reason: 'rejected from the review panel' })} disabled={busy}>
                  Reject
                </button>
              </div>
              <p className="text-xs text-ink-400">
                Approving marks the draft as ready. Sending is a separate, manual step and is not part of this application.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
